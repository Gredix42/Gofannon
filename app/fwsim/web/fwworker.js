// Web Worker del firmware (WebAssembly con hilos). Hace dos papeles:
//
//  · 'start'  → hilo principal: compila el .wasm, crea la memoria compartida y ejecuta
//               setup() + loop(). Trae threadPorts: un MessagePort por cada worker del
//               grupo de hilos que la página ha creado de antemano.
//  · 'pool'   → worker de reserva para una tarea de FreeRTOS: espera por su puerto la
//               orden 'run' (módulo + memoria + tid) y entra por wasi_thread_start.
//
// Los workers de hilos se crean por adelantado desde la página porque un worker que
// está ejecutando wasm no vuelve a su bucle de eventos y no podría arrancar otro.
// Mientras el firmware corre, el worker está ocupado: las entradas llegan por el
// SharedArrayBuffer y la SD se lee con XHR síncrono (permitido dentro de un worker).
import { createHost, createMemory, runFirmware, runThread } from './fwhost.js';

function xhr(method, url, { body, binary } = {}) {
  const x = new XMLHttpRequest();
  x.open(method, url, false);
  if (binary) x.responseType = 'arraybuffer';
  try { x.send(body ?? null); } catch { return { status: 0, response: null }; }
  return { status: x.status, response: binary ? x.response : x.responseText };
}

function sdApi(fwId) {
  const base = `/api/fw/${encodeURIComponent(fwId)}/sd`;
  const q = (p, op) => `${base}?p=${encodeURIComponent(p)}${op ? `&op=${op}` : ''}`;
  return {
    size(p) {
      const r = xhr('GET', q(p, 'size'));
      return r.status === 200 ? Number(r.response) : -1;
    },
    read(p) {
      const r = xhr('GET', q(p, 'read'), { binary: true });
      return r.status === 200 && r.response ? new Uint8Array(r.response) : null;
    },
    write(p, bytes) { return xhr('PUT', q(p), { body: bytes }).status === 200; },
    mkdir(p) { return xhr('POST', q(p, 'mkdir')).status === 200; },
    remove(p) { return xhr('DELETE', q(p)).status === 200; },
    list(p) {
      const r = xhr('GET', q(p, 'list'));
      if (r.status !== 200) return null;
      try { return JSON.parse(r.response); } catch { return null; }
    },
  };
}

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

function hostFor(m, extra = {}) {
  return createHost({
    sab: m.sab, post, sd: m.noSd ? null : sdApi(m.sdId || m.fwId), nvs: m.nvs, rtcOffset: m.rtcOffset,
    touchIrqPin: m.touchIrqPin, ampPin: m.ampPin ?? -1, t0: m.t0, ...extra,
  });
}

async function startMain(m) {
  try {
    const resp = await fetch(`/api/fw/${encodeURIComponent(m.fwId)}/fw.wasm`, { cache: 'no-cache' });
    if (!resp.ok) throw new Error('El firmware no está compilado');
    const module = await WebAssembly.compile(await resp.arrayBuffer());
    const memory = createMemory();
    const ports = m.threadPorts || [];
    let nextTid = 1;
    const host = hostFor(m, {
      memory,
      spawnThread(arg) {
        if (nextTid > ports.length) {
          post({ type: 'warn', message: `El firmware crea más de ${ports.length} tareas; las sobrantes no arrancan` });
          return -6;  // EAGAIN
        }
        const tid = nextTid++;
        ports[tid - 1].postMessage({ type: 'run', module, memory, tid, arg });
        return tid;
      },
    });
    post({ type: 'started' });
    const reason = await runFirmware(module, host, memory);
    post({ type: 'ended', reason });
  } catch (e) {
    post({ type: 'crash', message: e?.message || String(e), stack: String(e?.stack || '').slice(0, 2000) });
  }
}

function startPool(m) {
  m.port.onmessage = async (ev) => {
    const r = ev.data;
    if (r.type !== 'run') return;
    try {
      const host = hostFor(m, { memory: r.memory });
      const reason = await runThread(r.module, host, r.memory, r.tid, r.arg);
      post({ type: 'thread-ended', tid: r.tid, reason });
    } catch (e) {
      post({ type: 'crash', message: `tarea ${r.tid}: ${e?.message || String(e)}`, stack: String(e?.stack || '').slice(0, 2000) });
    }
  };
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'start') startMain(m);
  else if (m.type === 'pool') startPool(m);
};
