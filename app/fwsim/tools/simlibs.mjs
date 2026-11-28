// Librerías de Arduino reales que se compilan a WebAssembly para Pico/ESP32 (las mismas que usa
// el Uno con arduino-cli). Se descargan al construir la imagen (versión fija por commit) en
// fwsim/vendor/libs/<nombre>/src, se parchean lo justo para el simulador y build.mjs las
// compila una vez por placa en lib/libsimlibs-<placa>.a.
// Uso: node fwsim/tools/simlibs.mjs   (descarga las que falten)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const FWSIM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR = process.env.FWSIM_VENDOR || path.join(FWSIM_DIR, 'vendor', 'libs');

// repo + commit; drop = carpetas de src que no hacen falta (ejemplos, paneles exóticos)
export const SIM_VENDOR = [
  { name: 'Adafruit-GFX-Library', repo: 'adafruit/Adafruit-GFX-Library', sha: 'f256ef6b0f248711a0cd354be0da5ccd224808c3' },
  { name: 'Adafruit_BusIO', repo: 'adafruit/Adafruit_BusIO', sha: '3b8364267c3ee6e16bad91bc2101aefbd5b5915f' },
  { name: 'Adafruit_SSD1306', repo: 'adafruit/Adafruit_SSD1306', sha: '3f2cb5f89c8f1b2bbb896fb600ca78cd34987ce4' },
  { name: 'Adafruit_SH110X', repo: 'adafruit/Adafruit_SH110X', sha: 'f29762e0c2de7d31364acb427b3b69efc7b8913e' },
  { name: 'Adafruit-ST7735-Library', repo: 'adafruit/Adafruit-ST7735-Library', sha: 'd568339f957380ceb05dda57f6712c2704a6394f' },
  { name: 'Adafruit_ILI9341', repo: 'adafruit/Adafruit_ILI9341', sha: '1871d9597f0d67cd15e3a331b8952c5dd3d3c418' },
  { name: 'Adafruit-PCD8544-Nokia-5110-LCD-library', repo: 'adafruit/Adafruit-PCD8544-Nokia-5110-LCD-library', sha: '87565cd21a2a79b3db48a851170a24eaadd33c8d' },
  { name: 'XPT2046_Touchscreen', repo: 'PaulStoffregen/XPT2046_Touchscreen', sha: 'f956c5d8ce3bf39169c7378416b89e7cfe70a034' },
  { name: 'LiquidCrystal', repo: 'arduino-libraries/LiquidCrystal', sha: '42022e0bb7e11829317467bab28ed42af23e0ee5' },
  { name: 'U8g2_Arduino', repo: 'olikraus/U8g2_Arduino', sha: 'b3a40de8822187c941b40cbbaaa77604a7ab90c7' },
  { name: 'GxEPD2', repo: 'ZinggJM/GxEPD2', sha: 'de82887e77a78528ea386e68bba2cb0291d2c319', drop: ['bitmaps', 'it8951'] },
  { name: 'RF24', repo: 'nRF24/RF24', sha: '5ab63016c3b0c336004c56b5897df7a87161876e', drop: ['utility', 'cmake', 'datasheets', 'docs', 'examples_linux', 'examples_pico', 'pyRF24', 'images', 'tests', 'examples_uno_q'] },
  { name: 'arduino-LoRa', repo: 'sandeepmistry/arduino-LoRa', sha: 'f7b08b06373880a2a17e55577c0ddb759c608e62' },
  { name: 'DFRobotDFPlayerMini', repo: 'DFRobot/DFRobotDFPlayerMini', sha: '47c014938318f99f5b48194b329ef48931d1d175', drop: ['doc'] },
  { name: 'MCP_CAN_lib', repo: 'coryjfowler/MCP_CAN_lib', sha: '34807287506afc6b4aef7c577392c1c4e32d1b45' },
  { name: 'ModbusMaster', repo: '4-20ma/ModbusMaster', sha: '3a05ff87677a9bdd8e027d6906dc05ca15ca8ade' },
  { name: 'Adafruit-PN532', repo: 'adafruit/Adafruit-PN532', sha: 'bf9f3f31961474fdbca23cb57d604c7f27269baf' },
  { name: 'BH1750', repo: 'claws/BH1750', sha: 'b6986b553faed246ee267801ca23ccaea038d7cc' },
  { name: 'Adafruit_SHT31', repo: 'adafruit/Adafruit_SHT31', sha: '5e34a20df62371150f7cb10330919e9393b884b1' },
  { name: 'Adafruit_AHTX0', repo: 'adafruit/Adafruit_AHTX0', sha: '81dae1433eb0aaf8eafbadbc48669bad104d367c' },
  { name: 'Adafruit_HTU21DF_Library', repo: 'adafruit/Adafruit_HTU21DF_Library', sha: 'ce581ce9d0522fd98e125097585418f197ed8692' },
  { name: 'Adafruit_Si7021', repo: 'adafruit/Adafruit_Si7021', sha: '223a4b93942404bdf68ea8c107e86a1dc5d3c379' },
  { name: 'Adafruit-BMP085-Library', repo: 'adafruit/Adafruit-BMP085-Library', sha: '9d5057fb3e41afe0b4b7d97ceae1a97d53925c15' },
  { name: 'Adafruit_INA219', repo: 'adafruit/Adafruit_INA219', sha: 'ce59837b4a8feccd767c67d26806a0bd89d1d8eb' },
  { name: 'Adafruit_ADS1X15', repo: 'adafruit/Adafruit_ADS1X15', sha: '3d16518ab00f9f2f05473fc46930a312e72af685' },
  { name: 'Adafruit-MCP23017-Arduino-Library', repo: 'adafruit/Adafruit-MCP23017-Arduino-Library', sha: '9e67e3732d1af68d8894b2f98c57bd9efa54027c' },
  { name: 'Adafruit-PWM-Servo-Driver-Library', repo: 'adafruit/Adafruit-PWM-Servo-Driver-Library', sha: 'a98850b815bf9696c8ffdc2a0f89d657c52dd44b' },
  { name: 'Adafruit_TCS34725', repo: 'adafruit/Adafruit_TCS34725', sha: '48d793bf4670f6ee83e15fe488a12d91618e3cce' },
  { name: 'Adafruit-MLX90614-Library', repo: 'adafruit/Adafruit-MLX90614-Library', sha: 'ae7ec6755c8d73433d823324fb5a2c4864af49a4' },
  { name: 'QMC5883LCompass', repo: 'mprograms/QMC5883LCompass', sha: 'fe5d4ceff4e5cf784dd32d21356690afe3ef4b5c' },
  { name: 'Adafruit_HMC5883_Unified', repo: 'adafruit/Adafruit_HMC5883_Unified', sha: 'e18d8707156630b1abb43dd4c1ad6e08e47f9ad7' },
  { name: 'vl53l0x-arduino', repo: 'pololu/vl53l0x-arduino', sha: '9f3773cb48d4e4e844d689cfc529a06f96d1d264' },
  { name: 'Adafruit_SGP30', repo: 'adafruit/Adafruit_SGP30', sha: 'b4a631b1d75996a4dc2b1dda07e02a8529365d33' },
  { name: 'MAX6675-library', repo: 'adafruit/MAX6675-library', sha: '6a7d05d22769d7f48e486ee734e4ed0a4714ab02' },
  { name: 'AccelStepper', repo: 'waspinator/AccelStepper', sha: '1255ab56820746137aba3d5d788f5d0b9baf6d4a' },
];

// cambios mínimos para el simulador (sin ellos usarían registros del micro directamente)
export const PATCHES = [
  {
    file: 'Adafruit_BusIO/src/Adafruit_SPIDevice.h',
    find: '/**! The class which defines how we will talk to this device over SPI **/',
    replace: '#ifdef FWSIM\n#undef BUSIO_USE_FAST_PINIO  // simulador: los pines van por digitalWrite\n#endif\n\n/**! The class which defines how we will talk to this device over SPI **/',
  },
];

export const libSrcDirs = () => (fs.existsSync(VENDOR) ? fs.readdirSync(VENDOR).map((n) => path.join(VENDOR, n, 'src')).filter((d) => fs.existsSync(d)) : []);
// carpetas con cabeceras (src y algunas subcarpetas que se incluyen sin ruta)
export function libIncludeDirs() {
  const out = [];
  for (const d of libSrcDirs()) {
    out.push(d);
    for (const sub of ['clib', 'utility']) if (fs.existsSync(path.join(d, sub))) out.push(path.join(d, sub));
  }
  return out;
}
// cabeceras de primer nivel (para la lista de librerías disponibles)
export function libHeaders() {
  const out = [];
  for (const d of libSrcDirs()) for (const f of fs.readdirSync(d)) if (/\.(h|hpp)$/.test(f)) out.push(f);
  return out;
}
// fuentes a compilar
export function libSources() {
  const out = [];
  const walk = (d) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) { if (!/^(examples?|extras|tests?)$/i.test(n)) walk(p); } else if (/\.(c|cpp)$/.test(n)) out.push(p);
    }
  };
  for (const d of libSrcDirs()) walk(d);
  return out.sort();
}

export function applyPatches() {
  for (const p of PATCHES) {
    const f = path.join(VENDOR, p.file);
    if (!fs.existsSync(f)) continue;
    const s = fs.readFileSync(f, 'utf8');
    if (s.includes(p.replace)) continue;
    if (!s.includes(p.find)) { console.warn(`parche sin aplicar: ${p.file}`); continue; }
    fs.writeFileSync(f, s.replace(p.find, p.replace));
  }
}

export async function fetchLibs() {
  await fsp.mkdir(VENDOR, { recursive: true });
  for (const lib of SIM_VENDOR) {
    const dst = path.join(VENDOR, lib.name);
    const stamp = path.join(dst, '.sha');
    if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === lib.sha) continue;
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'simlib-'));
    try {
      const url = `https://codeload.github.com/${lib.repo}/tar.gz/${lib.sha}`;
      let ok = false;
      for (let i = 0; i < 5 && !ok; i++) {
        ok = spawnSync('curl', ['-fsSL', '--retry', '3', '-o', path.join(tmp, 'l.tgz'), url], { stdio: 'inherit' }).status === 0;
        if (!ok) await new Promise((r) => setTimeout(r, 3000));
      }
      if (!ok) throw new Error(`no se pudo descargar ${lib.repo}`);
      spawnSync('tar', ['xzf', path.join(tmp, 'l.tgz'), '-C', tmp], { stdio: 'inherit' });
      const root = fs.readdirSync(tmp).map((n) => path.join(tmp, n)).find((p) => fs.statSync(p).isDirectory());
      await fsp.rm(dst, { recursive: true, force: true });
      await fsp.mkdir(path.join(dst, 'src'), { recursive: true });
      if (fs.existsSync(path.join(root, 'src'))) await fsp.cp(path.join(root, 'src'), path.join(dst, 'src'), { recursive: true });
      else {
        // librerías sin src/ (formato antiguo): ficheros de la raíz y subcarpetas de código (Fonts, utility...)
        for (const f of fs.readdirSync(root)) {
          const pth = path.join(root, f);
          if (fs.statSync(pth).isDirectory()) { if (!/^(examples|extras|docs?|tests?|\..*|fontconvert)$/i.test(f)) await fsp.cp(pth, path.join(dst, 'src', f), { recursive: true }); }
          else if (/\.(h|hpp|c|cpp)$/.test(f)) await fsp.copyFile(pth, path.join(dst, 'src', f));
        }
      }
      for (const f of fs.readdirSync(root)) if (/^(licen[sc]e|readme)/i.test(f)) await fsp.copyFile(path.join(root, f), path.join(dst, f));
      for (const d of lib.drop || []) await fsp.rm(path.join(dst, 'src', d), { recursive: true, force: true });
      fs.writeFileSync(stamp, lib.sha);
      console.log(`✓ ${lib.name}`);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  }
  applyPatches();
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  await fetchLibs();
}
