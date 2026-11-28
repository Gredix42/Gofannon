// Compila un sketch de Arduino (ESP32-S3) a WebAssembly con wasi-sdk para ejecutarlo
// en el simulador del navegador.
//
//   node fwsim/tools/build.mjs --runtime                 precompila el núcleo de todas las placas
//   node fwsim/tools/build.mjs <carpeta-sketch> <salida> [placa]  compila un sketch → <salida>/fw.wasm
//
// Placas: amoled (ESP32-S3-Touch-AMOLED-1.75, por defecto), esp32 (DevKitC), pico (RP2040).
//
// Variable de entorno WASI_SDK: carpeta de wasi-sdk (por defecto /opt/wasi-sdk).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inoToCpp, sketchFiles } from './inoproto.mjs';
import { libIncludeDirs, libSources, libHeaders } from './simlibs.mjs';

// Súbelo cuando cambie el runtime de forma que convenga recompilar los firmwares
export const RUNTIME_VERSION = 14;  // 14 = comunicaciones, sensores I2C/SPI, drivers STEP/DIR y sus librerías reales; 13 = librerías reales (Adafruit GFX/ST7735/ILI9341/SSD1306/SH110X/PCD8544, U8g2, GxEPD2, LiquidCrystal, XPT2046); 2 = hilos + audio; 3 = GPIO acoplados al circuito; 4 = sensores con protocolo + Servo/DHT/Keypad; 5 = 74HC595, paso a paso y Stepper.h; 6 = bus I2C hacia el circuito (OLED, LCD); 7 = tiras WS2812B; 8 = Wire.write(int); 9 = SPI hacia el circuito; 10 = UART hacia el circuito; 11 = SD por SPI; 12 = MIFARE (lectura/escritura de bloques) y receptor IR
export const FWSIM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASI = process.env.WASI_SDK || '/opt/wasi-sdk';
const CLANGXX = path.join(WASI, 'bin', 'clang++');
const CLANG = path.join(WASI, 'bin', 'clang');
const AR = path.join(WASI, 'bin', 'llvm-ar');
const SYSROOT = path.join(WASI, 'share', 'wasi-sysroot');
export const BOARDS = {
  amoled: { define: 'FWSIM_BOARD_AMOLED', sketchDefines: [] },
  esp32: { define: 'FWSIM_BOARD_ESP32', sketchDefines: ['-DESP32=1', '-DCONFIG_IDF_TARGET_ESP32=1'] },
  // las librerías reales se compilan sin ARDUINO_ARCH_RP2040: si no, irían a los registros del RP2040
  pico: { define: 'FWSIM_BOARD_PICO', sketchDefines: ['-DARDUINO_ARCH_RP2040=1'], libDefines: [] },
};
const runtimeLib = (board) => path.join(FWSIM_DIR, 'lib', `libfwsim-${board}.a`);
const simLib = (board) => path.join(FWSIM_DIR, 'lib', `libsimlibs-${board}.a`);
const INCLUDE = path.join(FWSIM_DIR, 'runtime', 'include');
// MD_MAX72XX.h (mayúsculas) es un alias de MD_MAX72xx.h. No va en el repositorio porque en
// Windows/macOS los dos nombres chocan (no distinguen mayúsculas); se crea aquí al compilar.
{
  const alias = path.join(INCLUDE, 'MD_MAX72XX.h');
  const real = fs.readdirSync(INCLUDE).includes('MD_MAX72XX.h');
  if (!real) fs.writeFileSync(alias, '#pragma once\n#include "MD_MAX72xx.h"\n');
}
const JOBS = Math.max(1, Math.min(Number(process.env.FWSIM_JOBS || 2), os.cpus().length));

// wasm32-wasip1-threads: las tareas de FreeRTOS son hilos (pthreads) con memoria compartida
const COMMON = ['--target=wasm32-wasip1-threads', '-pthread', `--sysroot=${SYSROOT}`, '-O2', '-w', '-fno-exceptions', '-DFWSIM=1', '-DARDUINO=10819', '-ffunction-sections', '-fdata-sections', '-ferror-limit=20'];
const CXXFLAGS = [...COMMON, '-std=gnu++17'];
const CFLAGS = [...COMMON, '-std=gnu11'];
const LDFLAGS = ['-mexec-model=reactor', '-Wl,--export=fw_main', '-Wl,--export=wasi_thread_start',
  '-Wl,--import-memory', '-Wl,--export-memory', '-Wl,--shared-memory',
  '-Wl,--initial-memory=33554432', '-Wl,--max-memory=536870912', '-Wl,-z,stack-size=1048576', '-Wl,--gc-sections'];

// Librerías de Arduino que el simulador ya trae (cabeceras del runtime)
export const SIM_LIBS = ['Arduino.h', 'Wire.h', 'Preferences.h', 'FS.h', 'SD_MMC.h', 'ESP_I2S.h', 'XPowersLib.h',
  'SensorPCF85063.hpp', 'TouchDrvCSTXXX.hpp', 'Arduino_GFX_Library.h', 'freertos/*', 'Servo.h', 'ESP32Servo.h', 'DHT.h', 'Keypad.h', 'Stepper.h',
  'SPI.h', 'Adafruit_GFX.h', 'Adafruit_SSD1306.h', 'LiquidCrystal_I2C.h',
  'Adafruit_NeoPixel.h', 'FastLED.h', 'Adafruit_Sensor.h', 'Adafruit_BME280.h', 'Adafruit_BMP280.h',
  'Adafruit_MPU6050.h', 'MPU6050.h', 'RTClib.h', 'OneWire.h', 'DallasTemperature.h',
  'TM1637Display.h', 'LedControl.h', 'HX711.h', 'SoftwareSerial.h', 'TinyGPSPlus.h', 'TinyGPS++.h',
  'MD_MAX72xx.h', 'MD_MAX72XX.h', 'MD_Parola.h', 'SD.h', 'MFRC522.h', 'IRremote.h', 'IRremote.hpp', ...libHeaders()];

export function wasiAvailable() { return fs.existsSync(CLANGXX); }

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const ch = spawn(cmd, args, { cwd });
    let out = '';
    ch.stdout.on('data', (d) => { out += d; });
    ch.stderr.on('data', (d) => { out += d; });
    ch.on('error', (e) => resolve({ code: -1, out: out + String(e) }));
    ch.on('close', (code) => resolve({ code, out }));
  });
}

async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); }
  }));
  return results;
}

const compileOne = (src, obj, extraInc, defines = []) => {
  const isC = src.endsWith('.c');
  const flags = isC ? CFLAGS : CXXFLAGS;
  return run(isC ? CLANG : CLANGXX, [...flags, ...defines, `-I${INCLUDE}`, ...extraInc.map((d) => `-I${d}`), ...libIncludeDirs().map((d) => `-I${d}`), '-c', src, '-o', obj]);
};

// Librerías reales (vendor/libs) de una placa: se compilan una vez y se enlazan con cada firmware
export async function buildSimLibs({ force = false, board = 'amoled' } = {}) {
  const LIB = simLib(board);
  const def = BOARDS[board];
  if (!force && fs.existsSync(LIB)) return { ok: true, log: 'librerías ya compiladas' };
  const srcs = libSources();
  if (!srcs.length) return { ok: true, log: 'sin librerías externas' };
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fwlib-'));
  try {
    const objs = srcs.map((s, i) => path.join(tmp, `${i}-${path.basename(s)}.o`));
    const rs = await pool(srcs, JOBS, (s, i) => compileOne(s, objs[i], [], [`-D${def.define}=1`, '-DFWSIM_LIB=1', ...(def.libDefines || def.sketchDefines)]));
    const bad = rs.map((r, i) => (r.code !== 0 ? `${path.relative(FWSIM_DIR, srcs[i])}\n${r.out}` : '')).filter(Boolean);
    // una librería que no compila no tumba las demás: se avisa y se sigue sin ella
    const good = objs.filter((o, i) => rs[i].code === 0);
    await fsp.mkdir(path.dirname(LIB), { recursive: true });
    await fsp.rm(LIB, { force: true });
    for (let k = 0; k < good.length; k += 200) {
      const a = await run(AR, ['rcs', LIB, ...good.slice(k, k + 200)]);
      if (a.code !== 0) return { ok: false, log: a.out };
    }
    return { ok: true, log: `librerías de ${board}: ${good.length}/${srcs.length} ficheros${bad.length ? `\nNo compilan:\n${bad.join('\n').slice(0, 4000)}` : ''}` };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// Núcleo Arduino + Arduino_GFX de una placa; se compila una vez y se reutiliza
export async function buildRuntime({ force = false, board = 'amoled' } = {}) {
  const RUNTIME_LIB = runtimeLib(board);
  const def = BOARDS[board];
  if (!def) return { ok: false, log: `Placa desconocida: ${board}` };
  if (!force && fs.existsSync(RUNTIME_LIB)) return { ok: true, log: 'runtime ya compilado' };
  if (!wasiAvailable()) return { ok: false, log: `No se encuentra wasi-sdk en ${WASI}` };
  const srcs = [
    path.join(FWSIM_DIR, 'runtime', 'src', 'runtime.cpp'),
    ...['Arduino_G.cpp', 'Arduino_GFX.cpp', 'Arduino_DataBus.cpp', 'canvas/Arduino_Canvas.cpp']
      .map((f) => path.join(FWSIM_DIR, 'vendor', 'Arduino_GFX', 'src', f)),
  ];
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fwrt-'));
  try {
    const objs = srcs.map((s, i) => path.join(tmp, `${i}-${path.basename(s)}.o`));
    const rs = await pool(srcs, JOBS, (s, i) => compileOne(s, objs[i], [], [`-D${def.define}=1`]));
    const bad = rs.find((r) => r.code !== 0);
    if (bad) return { ok: false, log: bad.out };
    await fsp.mkdir(path.dirname(RUNTIME_LIB), { recursive: true });
    await fsp.rm(RUNTIME_LIB, { force: true });
    const a = await run(AR, ['rcs', RUNTIME_LIB, ...objs]);
    return { ok: a.code === 0, log: a.out || `runtime de ${board} compilado` };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// Carpetas que nunca forman parte del sketch
const SKIP_DIR = /^(\.|_|node_modules$|build$|tools$|web$|docs?$|backup|copia|old$|test)/i;

// Busca la carpeta del sketch dentro de lo descomprimido: la que contiene <carpeta>.ino,
// la menos profunda; si no hay, la menos profunda con algún .ino.
export function findSketchDir(root) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const inos = entries.filter((e) => e.isFile() && e.name.endsWith('.ino')).map((e) => e.name);
    if (inos.length) found.push({ dir, depth, named: inos.includes(path.basename(dir) + '.ino') });
    for (const e of entries) if (e.isDirectory() && !SKIP_DIR.test(e.name)) walk(path.join(dir, e.name), depth + 1);
  };
  walk(root, 0);
  found.sort((a, b) => (b.named - a.named) || (a.depth - b.depth));
  return found[0]?.dir ?? null;
}

function sourcesOf(sketchDir) {
  const out = [];
  for (const e of fs.readdirSync(sketchDir, { withFileTypes: true })) {
    if (e.isFile() && /\.(cpp|cc|c)$/i.test(e.name)) out.push(path.join(sketchDir, e.name));
  }
  // convención de Arduino: la carpeta src/ se compila entera
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(cpp|cc|c)$/i.test(e.name)) out.push(p);
    }
  };
  const src = path.join(sketchDir, 'src');
  if (fs.existsSync(src)) walk(src);
  return out;
}

// Mensajes más claros para los errores típicos
function explain(log, sketchDir) {
  let t = log.replaceAll(sketchDir + path.sep, '').replaceAll(INCLUDE + path.sep, '[simulador] ');
  const missing = [...t.matchAll(/fatal error: '([^']+)' file not found/g)].map((m) => m[1]);
  if (missing.length) {
    t += `\n\n⚠ El simulador no tiene ${[...new Set(missing)].join(', ')}.` +
      `\nLibrerías disponibles: ${SIM_LIBS.join(', ')}.` +
      '\nSi tu proyecto la necesita, pídemela y la añado al simulador.';
  }
  return t;
}

/**
 * Compila el sketch de sketchDir → outDir/fw.wasm
 * Devuelve { ok, log, ms }
 */
export async function buildFirmware(sketchDir, outDir, board = 'amoled') {
  const t0 = Date.now();
  const def = BOARDS[board];
  if (!def) return { ok: false, log: `Placa desconocida: ${board}`, ms: 0 };
  const rt = await buildRuntime({ board });
  if (!rt.ok) return { ok: false, log: `No se pudo preparar el runtime del simulador:\n${rt.log}`, ms: 0 };
  const sl = await buildSimLibs({ board });
  if (!sl.ok) return { ok: false, log: `No se pudieron preparar las librerías del simulador:\n${sl.log}`, ms: 0 };
  await fsp.mkdir(outDir, { recursive: true });
  const work = path.join(outDir, 'obj');
  await fsp.rm(work, { recursive: true, force: true });
  await fsp.mkdir(work, { recursive: true });
  try {
    const inos = sketchFiles(sketchDir);
    if (!inos.length) return { ok: false, log: 'No hay ningún archivo .ino en el proyecto', ms: 0 };
    const sketchCpp = path.join(work, `${path.basename(sketchDir)}.ino.cpp`);
    await fsp.writeFile(sketchCpp, inoToCpp(inos));
    const srcs = [sketchCpp, ...sourcesOf(sketchDir)];
    const inc = [sketchDir, path.join(sketchDir, 'src')];
    const objs = srcs.map((s, i) => path.join(work, `${i}-${path.basename(s)}.o`));
    let log = `Compilando ${srcs.length} archivos para el simulador (WebAssembly)…\n` +
      srcs.map((s) => '  ' + (s === sketchCpp ? inos.map((f) => f.name).join(' + ') : path.relative(sketchDir, s))).join('\n') + '\n';
    const defs = [`-D${def.define}=1`, ...def.sketchDefines];
    const rs = await pool(srcs, JOBS, (s, i) => compileOne(s, objs[i], inc, defs));
    const errs = rs.filter((r) => r.code !== 0).map((r) => r.out).join('\n');
    if (errs) return { ok: false, log: explain(log + '\n' + errs, sketchDir), ms: Date.now() - t0 };
    const wasm = path.join(outDir, 'fw.wasm');
    const l = await run(CLANGXX, [...CXXFLAGS, ...LDFLAGS, ...objs, runtimeLib(board), ...(fs.existsSync(simLib(board)) ? [simLib(board)] : []), '-o', wasm + '.tmp']);
    if (l.code !== 0) return { ok: false, log: explain(log + '\nError al enlazar:\n' + l.out, sketchDir), ms: Date.now() - t0 };
    await fsp.rename(wasm + '.tmp', wasm);
    const kb = Math.round(fs.statSync(wasm).size / 1024);
    log += `\n✓ Listo: fw.wasm (${kb} KB) en ${((Date.now() - t0) / 1000).toFixed(1)} s`;
    return { ok: true, log, ms: Date.now() - t0 };
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
  }
}

// Compila el código del editor (un único .ino) → outDir/fw.wasm
export async function buildSketchCode(code, board, outDir) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'fwsk-'));
  try {
    const dir = path.join(tmp, 'sketch');
    await fsp.mkdir(dir);
    await fsp.writeFile(path.join(dir, 'sketch.ino'), code);
    return await buildFirmware(dir, outDir, board);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const [a, b, board = 'amoled'] = process.argv.slice(2);
  if (a === '--runtime') {
    let ok = true;
    for (const bd of Object.keys(BOARDS)) {
      const r = await buildRuntime({ force: true, board: bd });
      console.log(r.log);
      ok &&= r.ok;
      const l = await buildSimLibs({ force: true, board: bd });
      console.log(l.log);
      ok &&= l.ok;
    }
    process.exit(ok ? 0 : 1);
  } else if (a && b) {
    const dir = fs.existsSync(path.join(a)) && !a.endsWith('.ino') ? (findSketchDir(a) || a) : a;
    const r = await buildFirmware(dir, b, board);
    console.log(r.log);
    process.exit(r.ok ? 0 : 1);
  } else {
    console.error('uso: build.mjs --runtime | build.mjs <carpeta-sketch> <salida>');
    process.exit(1);
  }
}
