// API de firmwares emulados (ESP32-S3 AMOLED): subir un proyecto .zip, compilarlo a
// WebAssembly en el servidor, servir el .wasm, la tarjeta SD virtual y el estado (NVS + RTC).
//
// Estructura en DATA_DIR/firmware/<id>/
//   meta.json   nombre, carpeta del sketch, resultado de la última compilación
//   src/        el .zip descomprimido (puedes editar el código desde la web)
//   build/      fw.wasm + build.log
//   sd/         tarjeta SD virtual (se rellena con tools/sdcard del proyecto si existe)
//   state.json  NVS (Preferences) y desfase del RTC: la "memoria" de la placa
//
// Además, el código del editor de la Pico y del ESP32 DevKitC se compila aquí (sk-<hash>,
// con caché) y su memoria se guarda por proyecto (st-<nombre>).
import express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildFirmware, buildSketchCode, findSketchDir, wasiAvailable, buildRuntime, RUNTIME_VERSION, BOARDS } from './tools/build.mjs';

const MAX_ZIP_MB = Number(process.env.MAX_FW_ZIP_MB || 600);
const SD_SEEDS = ['tools/sdcard', 'sdcard', 'SD', 'sd', 'data/sdcard'];
const EDITABLE = /\.(ino|cpp|cc|c|h|hpp|txt|md|json)$/i;
const SKETCH_CACHE = 30;   // compilaciones del editor que se guardan
// core de la web → perfil de placa del simulador
const BOARD_OF_CORE = { 'esp32s3-amoled': 'amoled', 'esp32-devkitc': 'esp32', 'rpi-pico': 'pico' };

function sh(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const ch = spawn(cmd, args, opts);
    let out = '';
    ch.stdout?.on('data', (d) => { out += d; });
    ch.stderr?.on('data', (d) => { out += d; });
    ch.on('error', (e) => resolve({ code: -1, out: out + String(e) }));
    ch.on('close', (code) => resolve({ code, out }));
  });
}

// ruta segura dentro de base (rechaza .. y rutas absolutas raras)
function inside(base, rel) {
  const p = path.resolve(base, '.' + path.sep + String(rel || '').replace(/^[/\\]+/, ''));
  if (p !== base && !p.startsWith(base + path.sep)) return null;
  return p;
}

async function copyDir(from, to) {
  await fsp.mkdir(to, { recursive: true });
  await fsp.cp(from, to, { recursive: true, force: true });
}

export function mountFirmware(app, { dataDir, enqueue }) {
  const FW_DIR = path.join(dataDir, 'firmware');
  fs.mkdirSync(FW_DIR, { recursive: true });
  const dirOf = (id) => (/^[a-z0-9-]{3,64}$/.test(id) ? path.join(FW_DIR, id) : null);
  const readMeta = async (id) => {
    const d = dirOf(id);
    if (!d) return null;
    try { return JSON.parse(await fsp.readFile(path.join(d, 'meta.json'), 'utf8')); } catch { return null; }
  };
  const writeMeta = async (meta) => {
    const f = path.join(FW_DIR, meta.id, 'meta.json');
    await fsp.writeFile(f + '.tmp', JSON.stringify(meta, null, 2));
    await fsp.rename(f + '.tmp', f);
  };

  // Precompila el núcleo en segundo plano al arrancar (si wasi-sdk está instalado)
  if (wasiAvailable()) {
    (async () => {
      for (const board of Object.keys(BOARDS)) {
        const r = await buildRuntime({ board });
        if (!r.ok) console.error(`fwsim runtime ${board}:`, r.log);
      }
    })();
  }

  async function build(meta) {
    const d = path.join(FW_DIR, meta.id);
    const sketchDir = path.join(d, 'src', meta.sketch);
    const r = await enqueue(() => buildFirmware(sketchDir, path.join(d, 'build'), BOARD_OF_CORE[meta.board] || 'amoled'));
    meta.ok = r.ok;
    meta.runtime = RUNTIME_VERSION;
    meta.builtAt = new Date().toISOString();
    meta.buildMs = r.ms;
    await fsp.writeFile(path.join(d, 'build', 'build.log'), r.log).catch(() => {});
    await writeMeta(meta);
    return r;
  }

  async function seedSd(meta) {
    const d = path.join(FW_DIR, meta.id);
    const sd = path.join(d, 'sd');
    await fsp.rm(sd, { recursive: true, force: true });
    await fsp.mkdir(sd, { recursive: true });
    const sk = path.join(d, 'src', meta.sketch);
    for (const s of SD_SEEDS) {
      const from = path.join(sk, s);
      if (fs.existsSync(from) && fs.statSync(from).isDirectory()) {
        await copyDir(from, sd);
        meta.sdFrom = s;
        return;
      }
    }
    meta.sdFrom = null;
  }

  async function sdSize(dir) {
    let total = 0;
    const walk = async (p) => {
      for (const e of await fsp.readdir(p, { withFileTypes: true })) {
        const q = path.join(p, e.name);
        if (e.isDirectory()) await walk(q);
        else total += (await fsp.stat(q)).size;
      }
    };
    await walk(dir).catch(() => {});
    return total;
  }

  const r = express.Router();

  r.get('/', async (_req, res) => {
    const ids = (await fsp.readdir(FW_DIR)).filter((x) => dirOf(x) && !/^(sk|st)-/.test(x));
    const list = (await Promise.all(ids.map(readMeta))).filter(Boolean);
    list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json({ list, compiler: wasiAvailable(), runtime: RUNTIME_VERSION });
  });

  // Subir un proyecto: cuerpo = el .zip tal cual; ?name=Nombre
  r.post('/', express.raw({ type: () => true, limit: `${MAX_ZIP_MB}mb` }), async (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
      return res.status(400).json({ error: 'El archivo no es un .zip válido' });
    }
    const name = String(req.query.name || 'firmware').replace(/\.zip$/i, '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 60) || 'firmware';
    const slug = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'fw';
    const id = `${slug}-${crypto.randomBytes(3).toString('hex')}`;
    const d = path.join(FW_DIR, id);
    const tmpZip = path.join(os.tmpdir(), `${id}.zip`);
    try {
      await fsp.mkdir(path.join(d, 'build'), { recursive: true });
      await fsp.writeFile(tmpZip, buf);
      // unzip ya impide escribir fuera de la carpeta destino (../)
      const u = await sh('unzip', ['-q', '-o', tmpZip, '-d', path.join(d, 'src')]);
      if (u.code > 1) throw new Error(`No se pudo descomprimir: ${u.out.slice(0, 500)}`);
      const sketchAbs = findSketchDir(path.join(d, 'src'));
      if (!sketchAbs) throw new Error('No hay ningún sketch (.ino) dentro del .zip');
      const meta = { id, name, sketch: path.relative(path.join(d, 'src'), sketchAbs), createdAt: new Date().toISOString(), board: 'esp32s3-amoled', zipBytes: buf.length };
      await seedSd(meta);
      meta.sdBytes = await sdSize(path.join(d, 'sd'));
      await writeMeta(meta);
      const b = await build(meta);
      res.json({ meta, log: b.log });
    } catch (e) {
      await fsp.rm(d, { recursive: true, force: true });
      res.status(400).json({ error: e.message });
    } finally {
      fsp.rm(tmpZip, { force: true });
    }
  });

  // Código del editor (Pico, ESP32 DevKitC): { core, code } → firmware en caché por contenido
  r.post('/sketch', express.json({ limit: '2mb' }), async (req, res) => {
    const board = BOARD_OF_CORE[req.body?.core];
    const code = String(req.body?.code ?? '');
    if (!board || board === 'amoled') return res.status(400).json({ ok: false, log: 'Placa no válida para compilar desde el editor' });
    if (!wasiAvailable()) return res.status(500).json({ ok: false, log: 'El servidor no tiene el compilador (wasi-sdk): reconstruye la imagen.' });
    const id = 'sk-' + crypto.createHash('sha1').update(`${RUNTIME_VERSION}\n${board}\n${code}`).digest('hex').slice(0, 20);
    const d = path.join(FW_DIR, id);
    const wasm = path.join(d, 'build', 'fw.wasm');
    if (fs.existsSync(wasm)) {
      await fsp.utimes(d, new Date(), new Date()).catch(() => {});
      return res.json({ ok: true, id, cached: true, log: '✓ Sin cambios desde la última compilación' });
    }
    await fsp.mkdir(path.join(d, 'build'), { recursive: true });
    const r2 = await enqueue(() => buildSketchCode(code, board, path.join(d, 'build')));
    if (!r2.ok) await fsp.rm(d, { recursive: true, force: true });
    // limpia las compilaciones antiguas del editor
    const sks = [];
    for (const x of await fsp.readdir(FW_DIR)) if (x.startsWith('sk-')) sks.push({ x, t: (await fsp.stat(path.join(FW_DIR, x))).mtimeMs });
    sks.sort((a, b) => b.t - a.t);
    for (const { x } of sks.slice(SKETCH_CACHE)) await fsp.rm(path.join(FW_DIR, x), { recursive: true, force: true });
    res.json({ ok: r2.ok, id: r2.ok ? id : null, log: r2.log.replaceAll('sketch.ino', 'tu código') });
  });

  r.get('/:id', async (req, res) => {
    const meta = await readMeta(req.params.id);
    if (!meta) return res.status(404).json({ error: 'Firmware no encontrado' });
    const sk = path.join(FW_DIR, meta.id, 'src', meta.sketch);
    const files = [];
    const walk = async (p, rel, depth) => {
      for (const e of await fsp.readdir(p, { withFileTypes: true })) {
        const q = path.join(rel, e.name);
        if (e.isDirectory()) { if (depth === 0 && e.name === 'src') await walk(path.join(p, e.name), q, 1); }
        else if (EDITABLE.test(e.name) && !/[ ]/.test(e.name)) files.push(q);
      }
    };
    await walk(sk, '', 0).catch(() => {});
    const log = await fsp.readFile(path.join(FW_DIR, meta.id, 'build', 'build.log'), 'utf8').catch(() => '');
    files.sort((a, b) => (b.endsWith('.ino') - a.endsWith('.ino')) || a.localeCompare(b));
    res.json({ meta, files, log, runtime: RUNTIME_VERSION });
  });

  r.delete('/:id', async (req, res) => {
    const d = dirOf(req.params.id);
    if (!d || !fs.existsSync(d)) return res.status(404).json({ error: 'Firmware no encontrado' });
    await fsp.rm(d, { recursive: true, force: true });
    res.json({ ok: true });
  });

  r.post('/:id/build', async (req, res) => {
    const meta = await readMeta(req.params.id);
    if (!meta) return res.status(404).json({ error: 'Firmware no encontrado' });
    const b = await build(meta);
    res.json({ meta, ok: b.ok, log: b.log });
  });

  r.get('/:id/fw.wasm', async (req, res) => {
    const d = dirOf(req.params.id);
    const f = d && path.join(d, 'build', 'fw.wasm');
    if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'Sin compilar' });
    res.type('application/wasm').set('Cache-Control', 'no-cache').sendFile(f);
  });

  // código fuente (ver y editar desde la pestaña Código)
  r.get('/:id/file', async (req, res) => {
    const meta = await readMeta(req.params.id);
    const sk = meta && path.join(FW_DIR, meta.id, 'src', meta.sketch);
    const f = sk && inside(sk, req.query.p);
    if (!f || !EDITABLE.test(f)) return res.status(400).send('Ruta no válida');
    try { res.type('text/plain; charset=utf-8').send(await fsp.readFile(f, 'utf8')); } catch { res.status(404).send('No existe'); }
  });
  r.put('/:id/file', express.text({ type: () => true, limit: '5mb' }), async (req, res) => {
    const meta = await readMeta(req.params.id);
    const sk = meta && path.join(FW_DIR, meta.id, 'src', meta.sketch);
    const f = sk && inside(sk, req.query.p);
    if (!f || !EDITABLE.test(f) || !fs.existsSync(f)) return res.status(400).json({ error: 'Ruta no válida' });
    await fsp.writeFile(f + '.tmp', String(req.body ?? ''));
    await fsp.rename(f + '.tmp', f);
    res.json({ ok: true });
  });

  // memoria de la placa (NVS + RTC)
  r.get('/:id/state', async (req, res) => {
    const d = dirOf(req.params.id);
    if (!d) return res.status(404).json({});
    try { res.json(JSON.parse(await fsp.readFile(path.join(d, 'state.json'), 'utf8'))); } catch { res.json({}); }
  });
  r.put('/:id/state', express.json({ limit: '2mb' }), async (req, res) => {
    const d = dirOf(req.params.id);
    // st-<proyecto>: memoria de una placa programada desde el editor (se crea al guardar)
    if (d && req.params.id.startsWith('st-')) await fsp.mkdir(d, { recursive: true });
    if (!d || !fs.existsSync(d)) return res.status(404).json({ error: 'Firmware no encontrado' });
    const st = { nvs: String(req.body.nvs || ''), rtcOffset: Number(req.body.rtcOffset) || 0, savedAt: new Date().toISOString() };
    const f = path.join(d, 'state.json');
    await fsp.writeFile(f + '.tmp', JSON.stringify(st));
    await fsp.rename(f + '.tmp', f);
    res.json({ ok: true });
  });
  r.delete('/:id/state', async (req, res) => {
    const d = dirOf(req.params.id);
    if (d) await fsp.rm(path.join(d, 'state.json'), { force: true });
    res.json({ ok: true });
  });

  // tarjeta SD virtual (la usa el worker con XHR síncrono)
  const sdPath = (id, p) => {
    const d = dirOf(id);
    return d ? inside(path.join(d, 'sd'), p) : null;
  };
  r.get('/:id/sd', async (req, res) => {
    const f = sdPath(req.params.id, req.query.p);
    if (!f) return res.status(400).send('-1');
    let st;
    try { st = await fsp.stat(f); } catch { st = null; }
    const op = req.query.op;
    res.set('Cache-Control', 'no-store');
    if (op === 'size') return res.type('text/plain').send(String(!st ? -1 : st.isDirectory() ? -2 : st.size));
    if (op === 'list') {
      if (!st?.isDirectory()) return res.status(404).json(null);
      return res.json((await fsp.readdir(f)).filter((n) => !n.startsWith('.')));
    }
    if (!st?.isFile()) return res.status(404).send('');
    res.type('application/octet-stream').sendFile(f);
  });
  r.put('/:id/sd', express.raw({ type: () => true, limit: '64mb' }), async (req, res) => {
    const f = sdPath(req.params.id, req.query.p);
    if (!f) return res.status(400).json({ ok: false });
    await fsp.mkdir(path.dirname(f), { recursive: true });
    await fsp.writeFile(f, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    res.json({ ok: true });
  });
  r.post('/:id/sd', async (req, res) => {
    const f = sdPath(req.params.id, req.query.p);
    if (!f || req.query.op !== 'mkdir') return res.status(400).json({ ok: false });
    await fsp.mkdir(f, { recursive: true });
    res.json({ ok: true });
  });
  r.delete('/:id/sd', async (req, res) => {
    const f = sdPath(req.params.id, req.query.p);
    if (!f || f === path.join(dirOf(req.params.id), 'sd')) return res.status(400).json({ ok: false });
    try { await fsp.rm(f, { recursive: false }); res.json({ ok: true }); } catch { res.status(404).json({ ok: false }); }
  });
  // vuelve a dejar la SD como venía en el proyecto
  r.post('/:id/sd-reset', async (req, res) => {
    const meta = await readMeta(req.params.id);
    if (!meta) return res.status(404).json({ error: 'Firmware no encontrado' });
    await seedSd(meta);
    meta.sdBytes = await sdSize(path.join(FW_DIR, meta.id, 'sd'));
    await writeMeta(meta);
    res.json({ ok: true, meta });
  });

  app.use('/api/fw', r);
}
