// Host del firmware compilado a WebAssembly (wasm32-wasip1-threads). Implementa las
// funciones de fwhost.h (módulo "env"), las de WASI que usa la libc y "wasi.thread-spawn"
// para las tareas de FreeRTOS. Cada hilo del firmware corre en su propio Web Worker con
// la misma memoria compartida; todos usan este host.
//
// Comunicación con la página: un SharedArrayBuffer de control (entradas que la página
// escribe y el firmware lee aunque esté ocupado) y mensajes post() hacia fuera
// (fotogramas, serie, NVS, GPIO, audio...).

import { makeDevices, PinTimeline, readDevices, publishDevice, DEV, isI2CType, spiTransfer, UART_TYPES, SDCardDev, IRRx, usesSlot, usesFb } from '../../src/mcudev.js';
import { FB, fbView } from '../../src/dispdev.js';
import '../../src/commdev.js';   // registra los módulos de comunicaciones
import '../../src/sensdev.js';   // y los sensores I2C/SPI
import { IRTx } from '../../src/powerdev.js';   // y los drivers de motores paso a paso
import { I2C, I2CBus, makeI2CDevice, slotView } from '../../src/i2cdev.js';

// Memoria del firmware: debe coincidir con build.mjs (--initial-memory / --max-memory)
export const MEMORY_PAGES = { initial: 512, maximum: 8192 };
export function createMemory() {
  return new WebAssembly.Memory({ ...MEMORY_PAGES, shared: true });
}

// --- distribución del SharedArrayBuffer de control ---
// Cabecera Int32 de 1024 posiciones; después, una zona Float64 por pin y el anillo serie.
const PINS = 64;
export const CTL = {
  WAKE: 0,        // Atomics.notify aquí despierta un delay()
  STOP: 1,        // 1 = parar el firmware cuanto antes
  TOUCH: 2,       // 1 = dedo apoyado
  TX: 3, TY: 4,   // coordenadas en píxeles de la pantalla
  USB: 6,         // 1 = USB conectado
  BAT: 7,         // 1 = batería conectada
  BAT_MV: 8,      // tensión de la batería en mV
  CHARGING: 9,
  PWR_SEQ: 10,    // se incrementa en cada pulsación corta de PWR
  VBUS_MV: 11,
  FRAMES_PENDING: 12,  // fotogramas enviados que la página aún no ha pintado
  PWR_TAKEN: 14,       // última pulsación de PWR ya leída por el firmware
  RX_HEAD: 16,    // puerto serie hacia el firmware: anillo de bytes
  RX_TAIL: 17,
  // por pin (64 cada bloque)
  GPIO_IN: 64,        // nivel que ve la entrada (lo escribe la página con el circuito)
  OUT_LEVEL: 128,     // nivel que escribe el firmware (digitalWrite)
  OUT_MODE: 192,      // 0 entrada, 1 salida, 2 pull-up, 3 pull-down, 4 drenador abierto
  PWM_DUTY: 256,      // 0..65535, −1 = sin PWM
  PWM_FREQ: 320,
  ADC_MV: 384,        // tensión del pin en mV (la escribe la página)
  IRQ_MODE: 448,      // 0 nada, 1 subida, 2 bajada, 3 ambos (lo fija attachInterrupt)
  IRQ_SEQ: 512,       // flancos detectados (los cuenta la página)
  IRQ_TAKEN: 576,     // flancos ya atendidos por la ISR
  INTS: 1024,
  // zona Float64 (índices de un Float64Array desde F64_BYTES)
  F64_BYTES: 4096,
  LAST_CHANGE: 0,     // ms del último cambio del pin
  ACC_HIGH: 64,       // ms acumulados en alto (para el PWM por software)
  TONE_UNTIL: 128,    // fin de un tone() con duración (0 = sin fin)
  F64_LEN: 192,
  BYTES: 8192,        // el anillo serie empieza aquí (en bytes)
  RX_SIZE: 8192,
  I2C_BYTES: 16384,   // estado de las pantallas I2C (I2C.SLOTS ranuras de I2C.SLOT bytes)
};
// tiras WS2812B: LED.CH canales; cada uno [pin + 1, bytes, generación, 0] (Int32) + LED.MAX bytes
export const LED = { CH: 8, HDR: 16, MAX: 1024 };
CTL.LED_BYTES = CTL.I2C_BYTES + I2C.SLOT * I2C.SLOTS;
// pantallas TFT y de tinta electrónica: FB.SLOTS ranuras grandes (src/dispdev.js)
CTL.FB_BYTES = CTL.LED_BYTES + LED.CH * (LED.HDR + LED.MAX);
export const CTL_SAB_BYTES = CTL.FB_BYTES + FB.SLOT * FB.SLOTS;

// Últimos datos enviados a una tira por el pin `pin` (lado página); null si nunca
export function readLedChannel(sab, pin) {
  for (let k = 0; k < LED.CH; k++) {
    const o = CTL.LED_BYTES + k * (LED.HDR + LED.MAX);
    const h = new Int32Array(sab, o, 4);
    if (Atomics.load(h, 0) === pin + 1) return { gen: Atomics.load(h, 2), data: new Uint8Array(sab, o + LED.HDR, Math.min(LED.MAX, Atomics.load(h, 1))) };
  }
  return null;
}

export function createControl() {
  const sab = new SharedArrayBuffer(CTL_SAB_BYTES);
  const i32 = new Int32Array(sab, 0, CTL.INTS);
  i32[CTL.USB] = 1; i32[CTL.BAT] = 1; i32[CTL.BAT_MV] = 3900; i32[CTL.VBUS_MV] = 5000;
  for (let p = 0; p < PINS; p++) {
    i32[CTL.GPIO_IN + p] = 1;     // entradas al aire: se leen en alto hasta que el circuito diga otra cosa
    i32[CTL.PWM_DUTY + p] = -1;
    i32[CTL.ADC_MV + p] = -1;
  }
  return sab;
}
export const ctlViews = (sab) => ({
  i32: new Int32Array(sab, 0, CTL.INTS),
  f64: new Float64Array(sab, CTL.F64_BYTES, CTL.F64_LEN),
});

// Escribe bytes en el anillo serie (lado página)
export function serialPush(sab, bytes) {
  const i32 = new Int32Array(sab, 0, CTL.INTS);
  const ring = new Uint8Array(sab, CTL.BYTES, CTL.RX_SIZE);
  let head = Atomics.load(i32, CTL.RX_HEAD);
  const tail = Atomics.load(i32, CTL.RX_TAIL);
  for (const b of bytes) {
    const next = (head + 1) % CTL.RX_SIZE;
    if (next === tail) break;  // lleno
    ring[head] = b;
    head = next;
  }
  Atomics.store(i32, CTL.RX_HEAD, head);
  Atomics.notify(i32, CTL.WAKE);
}

export class FwStop extends Error {
  constructor(reason) { super('fwsim:' + reason); this.reason = reason; }
}

// Toma un evento "secuencial" una sola vez entre todos los hilos (CAS sobre el contador)
function takeSeq(i32, seqIdx, takenIdx) {
  for (;;) {
    const seq = Atomics.load(i32, seqIdx);
    const taken = Atomics.load(i32, takenIdx);
    if (seq === taken) return false;
    if (Atomics.compareExchange(i32, takenIdx, taken, seq) === taken) return true;
  }
}

/**
 * opts:
 *  sab        SharedArrayBuffer de control
 *  post(msg, transfer?)  envía mensajes a la página
 *  sd         { size(p), read(p) -> Uint8Array|null, write(p, bytes), mkdir(p), remove(p), list(p) -> string[] } o null
 *  nvs        Uint8Array inicial (o null)
 *  rtcOffset  segundos a sumar a la hora real para el RTC
 *  touchIrqPin GPIO de la interrupción del táctil (11 en la AMOLED 1.75)
 *  ampPin     GPIO que enciende el amplificador de audio (46 en la AMOLED 1.75; −1 = siempre)
 *  spawnThread(arg) → tid > 0 (o < 0 si no se puede): crea un hilo nuevo
 *  maxPendingFrames  si la página va atrasada se descartan fotogramas
 */
export function createHost(opts) {
  const { i32, f64 } = ctlViews(opts.sab);
  const ring = new Uint8Array(opts.sab, CTL.BYTES, CTL.RX_SIZE);
  const t0 = opts.t0 ?? (performance.timeOrigin + performance.now());
  let rtcOffset = opts.rtcOffset ?? 0;
  let nvs = opts.nvs ?? new Uint8Array(0);
  let mem = opts.memory ?? null;
  const touchIrqPin = opts.touchIrqPin ?? -1;   // pin INT del táctil (11 en la AMOLED); −1 = no hay
  const maxPending = opts.maxPendingFrames ?? 3;
  let serialOut = [];
  let audioEnd = 0;
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  const sdCache = new Map();

  const u8 = () => new Uint8Array(mem.buffer);
  const dv = () => new DataView(mem.buffer);
  // copia (no vista) para poder decodificar/enviar: la memoria es compartida
  const copy = (p, n) => u8().slice(p, p + n);
  const cstr = (p) => {
    const m = u8();
    let e = p;
    while (m[e]) e++;
    return dec.decode(m.slice(p, e));
  };
  const check = () => {
    if (Atomics.load(i32, CTL.STOP)) throw new FwStop('stop');
  };
  const flushSerial = () => {
    if (!serialOut.length) return;
    const total = serialOut.reduce((a, b) => a + b.length, 0);
    const all = new Uint8Array(total);
    let o = 0;
    for (const b of serialOut) { all.set(b, o); o += b.length; }
    serialOut = [];
    opts.post({ type: 'serial', bytes: all }, [all.buffer]);
  };
  // Reloj: el mismo origen de tiempo en todos los hilos. Mientras un sensor está
  // contestando con pulsos de µs (DHT, eco del HC-SR04), el reloj del firmware avanza como
  // mucho 2 µs por consulta: así una pausa del navegador (recolector de basura, otra
  // pestaña) no rompe la medida, igual que si el mundo se hubiera parado un instante.
  const realNow = () => performance.timeOrigin + performance.now() - t0;
  let vt = realNow(), lastReal = vt;
  let tl = null;   // línea de tiempo de los sensores (más abajo)
  const now = () => {
    const r = realNow();
    let d = r - lastReal;
    lastReal = r;
    if (d > 0.002 && tl && tl.pending(vt * 1000)) d = 0.002;
    if (d > 0) vt += d;
    return vt;
  };

  // Dispositivos con protocolo de tiempos (HC-SR04, DHT, teclado): ver src/mcudev.js
  tl = new PinTimeline();
  let devGen = -1, devices = [], watch = new Map();
  const i2c = new I2CBus();
  const devEnv = {
    now: () => now() * 1000,
    devices: () => devices,
    pinState(pin) {
      const m = Atomics.load(i32, CTL.OUT_MODE + pin), lv = Atomics.load(i32, CTL.OUT_LEVEL + pin);
      return { out: m === 1 || (m === 4 && lv === 0), level: lv };
    },
    // un módulo mueve un pin: si es ahora mismo y hay attachInterrupt en ese pin, cuenta el flanco
    drive: (pin, level, at) => {
      const t = now() * 1000;
      const before = at <= t + 1 ? (tl.level(pin, t) ?? Atomics.load(i32, CTL.GPIO_IN + pin)) : null;
      tl.drive(pin, level, at);
      if (before == null) return;
      const after = tl.level(pin, t) ?? Atomics.load(i32, CTL.GPIO_IN + pin);
      const mode = Atomics.load(i32, CTL.IRQ_MODE + pin);
      if (after !== before && ((after && mode & 1) || (!after && mode & 2))) { Atomics.add(i32, CTL.IRQ_SEQ + pin, 1); Atomics.notify(i32, CTL.WAKE); }
    },
  };
  // módulos que hacen cosas solos (radios que reciben, fin de una transmisión): se les da paso
  // cada vez que el firmware duerme o mira la hora (como mucho cada milisegundo)
  let lastPoll = 0;
  const pollAll = () => {
    const r = realNow();
    if (r - lastPoll < 1) return;
    lastPoll = r;
    syncDevices();
    const t = now() * 1000;
    for (const d of devices) if (d.tick && d.cfg?.buf) d.poll?.(t);
  };
  const syncDevices = () => {
    const g = Atomics.load(i32, DEV.GEN);
    if (g === devGen) return;
    devGen = g;
    tl.clear();
    const all = readDevices(i32);
    for (const d of all) {
      if (usesSlot(d.type) && !isI2CType(d.type) && d.slot >= 0) d.buf = slotView(opts.sab, CTL.I2C_BYTES, d.slot);
      if (usesFb(d.type) && d.fb >= 0 && d.fb < FB.SLOTS) d.fbuf = fbView(opts.sab, CTL.FB_BYTES, d.fb);
    }
    devices = makeDevices(devEnv, all, (k, a, b, c, d) => publishDevice(i32, k, a, b, c, d));
    i2c.set(all.filter((d) => isI2CType(d.type) && d.pins.sda != null && d.pins.scl != null)
      .map((d) => ({ addr: d.addr, dev: makeI2CDevice(d.type, slotView(opts.sab, CTL.I2C_BYTES, d.slot), { ...d, env: devEnv }) })));
    watch = new Map();
    for (const d of devices) for (const p of d.pins()) { if (!watch.has(p)) watch.set(p, []); watch.get(p).push(d); }
  };
  const pinChanged = (pin) => {
    syncDevices();
    const ds = watch.get(pin);
    if (ds) for (const d of ds) d.onPin(pin);
  };
  const sleep = (ms) => {
    const until = realNow() + ms;
    for (;;) {
      const left = until - realNow();
      if (left <= 0) break;
      const v = Atomics.load(i32, CTL.WAKE);
      Atomics.wait(i32, CTL.WAKE, v, Math.min(left, 50));
      check();
    }
    // el tiempo dormido sí pasa entero
    const r = realNow();
    vt += r - lastReal;
    lastReal = r;
  };

  const env = {
    host_now_ms() { check(); pollAll(); return now(); },
    host_sleep_ms(ms) {
      check();
      pollAll();
      if (serialOut.length) flushSerial();
      if (ms > 0) sleep(ms);
    },
    host_epoch() { return Date.now() / 1000 + rtcOffset; },
    host_set_epoch(s) {
      rtcOffset = s - Date.now() / 1000;
      opts.post({ type: 'rtc', offset: rtcOffset });
    },

    host_serial_write(p, len) {
      serialOut.push(copy(p, len));
      if (serialOut.length > 256) flushSerial();
    },
    host_serial_read(p, max) {
      // el anillo lo consume cualquier hilo: reserva con CAS sobre la cola
      const m = u8();
      for (;;) {
        const tail = Atomics.load(i32, CTL.RX_TAIL);
        const head = Atomics.load(i32, CTL.RX_HEAD);
        let n = 0, t = tail;
        while (t !== head && n < max) { m[p + n++] = ring[t]; t = (t + 1) % CTL.RX_SIZE; }
        if (!n) return 0;
        if (Atomics.compareExchange(i32, CTL.RX_TAIL, tail, t) === tail) return n;
      }
    },

    host_fb_flush(p, x, y, w, h) {
      check();
      if (serialOut.length) flushSerial();
      if (Atomics.load(i32, CTL.FRAMES_PENDING) >= maxPending) return;  // la página va atrasada
      const px = new Uint16Array(w * h);
      new Uint8Array(px.buffer).set(u8().subarray(p, p + w * h * 2));
      Atomics.add(i32, CTL.FRAMES_PENDING, 1);
      opts.post({ type: 'frame', x, y, w, h, pixels: px }, [px.buffer]);
    },
    host_set_brightness(level) { opts.post({ type: 'brightness', level }); },

    host_touch(px, py) {
      const d = dv();
      d.setInt16(px, Atomics.load(i32, CTL.TX), true);
      d.setInt16(py, Atomics.load(i32, CTL.TY), true);
      return Atomics.load(i32, CTL.TOUCH) ? 1 : 0;
    },
    host_gpio_read(pin) {
      if (pin === touchIrqPin) return Atomics.load(i32, CTL.TOUCH) ? 0 : 1;
      if (pin < 0 || pin >= PINS) return 0;
      // una salida se lee a sí misma (salvo en drenador abierto, que lee el bus)
      if (Atomics.load(i32, CTL.OUT_MODE + pin) === 1) return Atomics.load(i32, CTL.OUT_LEVEL + pin);
      syncDevices();
      for (const d of watch.get(pin) || []) d.poll?.(now() * 1000);   // receptor IR: ¿tecla nueva del mando?
      const dv = tl.level(pin, now() * 1000);   // lo que impone un sensor (eco, DHT, teclado)
      if (dv !== undefined) return dv;
      return Atomics.load(i32, CTL.GPIO_IN + pin);
    },
    host_gpio_write(pin, value) {
      if (pin < 0 || pin >= PINS) return;
      const v = value ? 1 : 0, t = now();
      const old = Atomics.load(i32, CTL.OUT_LEVEL + pin);
      if (old) f64[CTL.ACC_HIGH + pin] += t - f64[CTL.LAST_CHANGE + pin];
      f64[CTL.LAST_CHANGE + pin] = t;
      Atomics.store(i32, CTL.OUT_LEVEL + pin, v);
      Atomics.store(i32, CTL.PWM_DUTY + pin, -1);   // digitalWrite quita el PWM / tone
      f64[CTL.TONE_UNTIL + pin] = 0;
      if (old !== v) pinChanged(pin);
    },
    host_pin_mode(pin, mode) {
      if (pin < 0 || pin >= PINS) return;
      const old = Atomics.load(i32, CTL.OUT_MODE + pin);
      Atomics.store(i32, CTL.OUT_MODE + pin, mode);
      if (old !== mode) pinChanged(pin);
    },
    // bus I2C hacia los dispositivos del circuito (pantallas): 0 = ACK, 2 = NACK de dirección
    host_i2c_write(addr, p, n) {
      syncDevices();
      if (!i2c.has(addr)) return 2;
      i2c.write(addr, u8().slice(p, p + n));
      return 0;
    },
    host_i2c_read(addr, p, n) {
      syncDevices();
      const d = i2c.read(addr, n);
      if (!d) return 0;
      u8().set(d.subarray(0, n), p);
      return n;
    },
    // show() de una tira WS2812B: guarda los bytes (en el orden del cable) del canal de ese pin
    // UART hacia módulos (GPS, HC-05): pin = RX del micro (lee) o TX del micro (escribe)
    host_uart_avail(pin) { syncDevices(); const d = devices.find((x) => x.avail && x.cfg.tx === pin); return d ? d.avail(now() * 1000) : 0; },
    host_uart_read(pin) { syncDevices(); const d = devices.find((x) => x.avail && x.cfg.tx === pin); return d ? d.read(now() * 1000) : -1; },
    host_uart_peek(pin) { syncDevices(); const d = devices.find((x) => x.avail && x.cfg.tx === pin); return d ? d.peek(now() * 1000) : -1; },
    host_uart_write(pin, p, n) { syncDevices(); const d = devices.find((x) => x.avail && x.cfg.rx === pin); if (d) d.receive([...u8().subarray(p, p + n)]); },
    // SD.begin(cs): ¿hay un módulo microSD con ese CS y el SPI cableado?
    // IrSender.sendNEC(): la trama sale por el emisor IR conectado a ese pin
    host_ir_send(pin, addr, cmd, reps) {
      syncDevices();
      const tx = devices.find((d) => d instanceof IRTx && d.cfg.s === pin);
      if (!tx) return 0;
      tx.emit(addr, cmd, false);
      for (let k = 0; k < reps; k++) tx.emit(addr, cmd, true);
      return 1;
    },
    host_ir_read(pin, ptr) {
      syncDevices();
      const ir = devices.find((d) => d instanceof IRRx && d.cfg.out === pin);
      const f = ir && ir.take(now() * 1000);
      if (!f) return 0;
      const d = dv();
      d.setInt32(ptr, f.addr, true); d.setInt32(ptr + 4, f.cmd, true); d.setInt32(ptr + 8, f.rep, true); d.setInt32(ptr + 12, f.raw | 0, true);
      return 1;
    },
    host_sd_present(cs) {
      syncDevices();
      const ok = devices.some((d) => d instanceof SDCardDev && d.cfg.cs === cs && d.wired());
      if (ok && opts.sd && opts.sd.size('/') !== -2) opts.sd.mkdir('/');
      return ok ? 1 : 0;
    },
    // SPI.transfer(): un byte hacia el dispositivo SPI del circuito con CS a LOW
    host_spi_transfer(b) { syncDevices(); return spiTransfer(devices, b); },
    host_spi_block(ptr, n, keep) {
      syncDevices();
      const u8 = new Uint8Array(mem.buffer, ptr, n);
      for (let i = 0; i < n; i++) { const r = spiTransfer(devices, u8[i]); if (keep) u8[i] = r; }
    },
    host_neopixel(pin, p, n) {
      // los canales se ocupan en orden, así que el de este pin nunca está detrás de uno libre
      for (let k = 0; k < LED.CH; k++) {
        const o = CTL.LED_BYTES + k * (LED.HDR + LED.MAX);
        const h = new Int32Array(opts.sab, o, 4);
        const v = Atomics.load(h, 0);
        if (v === pin + 1 || (v === 0 && Atomics.compareExchange(h, 0, 0, pin + 1) === 0)) {
          const len = Math.min(n, LED.MAX);
          new Uint8Array(opts.sab, o + LED.HDR, LED.MAX).set(u8().subarray(p, p + len));
          Atomics.store(h, 1, len);
          Atomics.add(h, 2, 1);
          return;
        }
      }
    },
    host_pwm(pin, duty16, freq) {
      if (pin < 0 || pin >= PINS) return;
      Atomics.store(i32, CTL.PWM_FREQ + pin, Math.round(freq || 0));
      Atomics.store(i32, CTL.PWM_DUTY + pin, duty16 < 0 ? -1 : Math.min(65535, duty16));
      f64[CTL.TONE_UNTIL + pin] = 0;
    },
    host_tone(pin, freq, ms) {
      if (pin < 0 || pin >= PINS) return;
      if (!(freq > 0)) { Atomics.store(i32, CTL.PWM_DUTY + pin, -1); f64[CTL.TONE_UNTIL + pin] = 0; return; }
      Atomics.store(i32, CTL.PWM_FREQ + pin, Math.round(freq));
      Atomics.store(i32, CTL.PWM_DUTY + pin, 32768);
      f64[CTL.TONE_UNTIL + pin] = ms > 0 ? now() + ms : 0;
    },
    host_analog_read(pin) {
      return pin >= 0 && pin < PINS ? Atomics.load(i32, CTL.ADC_MV + pin) : -1;
    },
    host_irq_config(pin, mode) {
      if (pin >= 0 && pin < PINS) Atomics.store(i32, CTL.IRQ_MODE + pin, mode);
    },
    host_irq_take(pin) {
      if (pin < 0 || pin >= PINS) return 0;
      return takeSeq(i32, CTL.IRQ_SEQ + pin, CTL.IRQ_TAKEN + pin) ? 1 : 0;
    },
    host_power(what) {
      switch (what) {
        case 0: return Atomics.load(i32, CTL.USB);
        case 1: return Atomics.load(i32, CTL.BAT);
        case 2: return Atomics.load(i32, CTL.BAT_MV);
        case 3: return Atomics.load(i32, CTL.CHARGING);
        case 4: return takeSeq(i32, CTL.PWR_SEQ, CTL.PWR_TAKEN) ? 1 : 0;
        case 5: return Atomics.load(i32, CTL.VBUS_MV);
      }
      return 0;
    },

    host_file_size(p) {
      if (!opts.sd) return -1;
      const path = cstr(p);
      const c = sdCache.get(path);
      if (c) return c.length;
      return opts.sd.size(path);
    },
    host_file_read(p, buf, max) {
      if (!opts.sd) return -1;
      const path = cstr(p);
      let data = sdCache.get(path);
      if (!data) {
        data = opts.sd.read(path);
        if (!data) return -1;
        if (data.length <= 4 * 1024 * 1024) sdCache.set(path, data);
      }
      const n = Math.min(max, data.length);
      u8().set(data.subarray(0, n), buf);
      return n;
    },
    host_file_write(p, buf, len) {
      if (!opts.sd) return -1;
      const path = cstr(p);
      const data = copy(buf, len);
      sdCache.set(path, data);
      return opts.sd.write(path, data) ? len : -1;
    },
    host_file_mkdir(p) { return opts.sd && opts.sd.mkdir(cstr(p)) ? 0 : -1; },
    host_file_remove(p) {
      if (!opts.sd) return -1;
      const path = cstr(p);
      sdCache.delete(path);
      return opts.sd.remove(path) ? 0 : -1;
    },
    host_file_list(p, out, max) {
      if (!opts.sd) return -1;
      const names = opts.sd.list(cstr(p));
      if (!names) return -1;
      const bytes = enc.encode(names.join('\n'));
      const n = Math.min(max, bytes.length);
      u8().set(bytes.subarray(0, n), out);
      return n;
    },

    host_nvs_load(buf, max) {
      const n = Math.min(max, nvs.length);
      u8().set(nvs.subarray(0, n), buf);
      return n;
    },
    host_nvs_save(buf, len) {
      nvs = copy(buf, len);
      const c = nvs.slice();
      opts.post({ type: 'nvs', bytes: c }, [c.buffer]);
    },

    // Audio del I2S: se envía a la página y se bloquea si vamos más de 150 ms por
    // delante del reloj real (como el DMA del ESP32 cuando su búfer está lleno).
    host_audio(p, frames, channels, rate) {
      check();
      if (frames <= 0 || rate <= 0) return;
      const s = new Int16Array(frames * channels);
      new Uint8Array(s.buffer).set(u8().subarray(p, p + s.byteLength));
      // el amplificador se mira al producir las muestras (no al llegar a la página)
      const amp = opts.ampPin >= 0 ? Atomics.load(i32, CTL.OUT_LEVEL + opts.ampPin) : 1;
      opts.post({ type: 'audio', samples: s, channels, rate, amp }, [s.buffer]);
      const t = now();
      if (audioEnd < t) audioEnd = t;
      audioEnd += (frames / rate) * 1000;
      const ahead = audioEnd - t - 150;
      if (ahead > 0) sleep(ahead);
    },
    host_restart() {
      flushSerial();
      throw new FwStop('restart');
    },
  };

  // WASI mínimo: la libc solo lo usa para stdout/stderr (printf directo, abort...)
  const wasi = {
    fd_write(fd, iovs, iovsLen, nwritten) {
      const d = dv();
      let total = 0;
      for (let i = 0; i < iovsLen; i++) {
        const ptr = d.getUint32(iovs + i * 8, true);
        const len = d.getUint32(iovs + i * 8 + 4, true);
        if (fd === 1 || fd === 2) env.host_serial_write(ptr, len);
        total += len;
      }
      d.setUint32(nwritten, total, true);
      return 0;
    },
    fd_close() { return 0; },
    fd_seek() { return 70; },        // ESPIPE
    fd_fdstat_get(fd, out) {
      const d = dv();
      for (let i = 0; i < 24; i++) d.setUint8(out + i, 0);
      d.setUint8(out, 2);            // carácter
      return 0;
    },
    proc_exit() { throw new FwStop('exit'); },
    sched_yield() { check(); return 0; },
    clock_time_get(id, prec, out) {
      dv().setBigUint64(out, BigInt(Math.round((id === 0 ? Date.now() : now()) * 1e6)), true);
      return 0;
    },
    random_get(p, len) { const m = u8(); for (let i = 0; i < len; i++) m[p + i] = (Math.random() * 256) | 0; return 0; },
    environ_sizes_get(a, b) { const d = dv(); d.setUint32(a, 0, true); d.setUint32(b, 0, true); return 0; },
    environ_get() { return 0; },
    args_sizes_get(a, b) { const d = dv(); d.setUint32(a, 0, true); d.setUint32(b, 0, true); return 0; },
    args_get() { return 0; },
  };

  const threads = {
    'thread-spawn'(arg) {
      if (!opts.spawnThread) return -6;  // EAGAIN
      return opts.spawnThread(arg);
    },
  };

  return {
    imports: { env, wasi_snapshot_preview1: wasi, wasi: threads },
    setMemory(m) { mem = m; },
    flushSerial,
    get rtcOffset() { return rtcOffset; },
  };
}

function buildImports(module, host, memory) {
  const imports = {
    env: { ...host.imports.env, memory },
    wasi_snapshot_preview1: { ...host.imports.wasi_snapshot_preview1 },
    wasi: { ...host.imports.wasi },
  };
  // los imports que falten se rellenan para no fallar al instanciar
  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind !== 'function') continue;
    const ns = (imports[imp.module] ??= {});
    if (!ns[imp.name]) ns[imp.name] = () => 0;
  }
  return imports;
}

async function guarded(host, fn) {
  try {
    fn();
    return 'exit';
  } catch (e) {
    host.flushSerial();
    if (e instanceof FwStop) return e.reason;
    throw e;
  }
}

// Hilo principal: inicializa la memoria y ejecuta setup() + loop(). Devuelve el motivo
// de parada ('stop', 'restart', 'exit').
export async function runFirmware(module, host, memory) {
  // compatibilidad: firmwares compilados antes de los hilos traen su propia memoria
  const importsMemory = WebAssembly.Module.imports(module).some((i) => i.kind === 'memory');
  host.setMemory(memory);
  const inst = await WebAssembly.instantiate(module, buildImports(module, host, memory));
  if (!importsMemory) host.setMemory(inst.exports.memory);
  return guarded(host, () => {
    inst.exports._initialize?.();
    inst.exports.fw_main();
  });
}

// Hilo secundario (tarea de FreeRTOS): misma memoria, entra por wasi_thread_start
export async function runThread(module, host, memory, tid, arg) {
  host.setMemory(memory);
  const inst = await WebAssembly.instantiate(module, buildImports(module, host, memory));
  return guarded(host, () => inst.exports.wasi_thread_start(tid, arg));
}
