// Control desde la página de un firmware emulado (WebAssembly en Web Workers).
// La placa decide cuándo corre (alimentación, PWR) con ensure(true/false); este
// módulo arranca/para los workers (el hilo principal y un grupo de reserva para las
// tareas de FreeRTOS), les pasa táctil, botones, energía, serie y el estado de los pines
// del circuito, recibe los fotogramas, el audio y las salidas de los GPIO, y guarda la
// memoria (NVS + RTC) en el servidor.
import { CTL, createControl, ctlViews, serialPush } from '../fwsim/web/fwhost.js';
import { writeDevices, writeDeviceParams, readDeviceState } from './mcudev.js';

const THREAD_POOL = 4;   // tareas de FreeRTOS que puede crear el firmware
const PINS = 64;
let FRAME_SEQ = 0;       // global: así la placa distingue fotogramas aunque se reinicie el worker

const b64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s || ''), (c) => c.charCodeAt(0));

export function sabSupported() {
  return typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated !== false;
}

export class FirmwareController {
  /**
   * fwId: firmware del servidor (su fw.wasm)
   * hooks: { onSerial(text), onStatus(text, level), onCrash(msg) }
   * opts:  { stateId: dónde se guarda la memoria (por defecto fwId),
   *          ampPin: GPIO del amplificador de audio (−1 = no hay),
   *          touchIrqPin: GPIO de la interrupción del táctil (−1 = no hay),
   *          noSd: true si la placa no tiene tarjeta SD }
   * Créalo dentro de un clic del usuario: así el navegador deja sonar el audio.
   */
  constructor(fwId, hooks = {}, opts = {}) {
    this.fwId = fwId;
    this.stateId = opts.stateId || fwId;
    this.hooks = hooks;
    this.opts = opts;
    this.worker = null;
    this.pool = [];
    this.ampPin = opts.ampPin ?? -1;
    this.touchIrqPin = opts.touchIrqPin ?? -1;
    this.wanted = false;
    this.frame = null;          // { w, h, pixels, seq }
    this.unacked = 0;           // fotogramas recibidos desde el último pintado
    this.brightness = 255;
    this.running = false;
    this.state = null;          // { nvs: Uint8Array, rtcOffset }
    this.saveTimer = 0;
    this.restartTimer = 0;
    this.sab = createControl();
    const v = ctlViews(this.sab);
    this.i32 = v.i32;
    this.f64 = v.f64;
    this.t0 = performance.timeOrigin + performance.now();
    this.touchDown = false;
    this.dec = new TextDecoder();
    this.crashes = 0;
    this.inLevel = new Int8Array(PINS).fill(-1);  // último nivel de entrada aplicado
    this.accPrev = new Float64Array(PINS);
    this.lastPoll = 0;
    this.speaker = true;        // altavoz conectado (lo decide la placa)
    this.volume = 0.8;
    this.audio = null;
    this.audioNext = 0;
    if (this.ampPin >= 0) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.audio = new AC();
        this.gain = this.audio.createGain();
        this.gain.gain.value = this.volume;
        this.gain.connect(this.audio.destination);
        this.audio.resume?.();
      } catch { this.audio = null; }
    }
  }

  now() { return performance.timeOrigin + performance.now() - this.t0; }

  async loadState() {
    if (this.state) return this.state;
    const st = await fetch(`/api/fw/${encodeURIComponent(this.stateId)}/state`).then((r) => r.json()).catch(() => ({}));
    this.state = { nvs: unb64(st.nvs), rtcOffset: Number(st.rtcOffset) || 0 };
    return this.state;
  }

  // La placa pide que el firmware esté (o no) en marcha
  ensure(run) {
    if (run === this.wanted) return;
    this.wanted = run;
    if (run) this.start(); else this.stop();
  }

  resetPins() {
    const i = this.i32, f = this.f64;
    for (let p = 0; p < PINS; p++) {
      Atomics.store(i, CTL.OUT_MODE + p, 0);
      Atomics.store(i, CTL.OUT_LEVEL + p, 0);
      Atomics.store(i, CTL.PWM_DUTY + p, -1);
      Atomics.store(i, CTL.IRQ_MODE + p, 0);
      Atomics.store(i, CTL.IRQ_TAKEN + p, Atomics.load(i, CTL.IRQ_SEQ + p));
      f[CTL.LAST_CHANGE + p] = 0; f[CTL.ACC_HIGH + p] = 0; f[CTL.TONE_UNTIL + p] = 0;
      this.accPrev[p] = 0;
    }
    this.lastPoll = this.now();
  }

  async start() {
    if (this.worker) return;
    clearTimeout(this.restartTimer);
    const st = await this.loadState();
    if (!this.wanted || this.worker) return;
    const i = this.i32;
    Atomics.store(i, CTL.STOP, 0);
    Atomics.store(i, CTL.FRAMES_PENDING, 0);
    this.unacked = 0;
    Atomics.store(i, CTL.RX_HEAD, 0);
    Atomics.store(i, CTL.RX_TAIL, 0);
    Atomics.store(i, CTL.PWR_TAKEN, Atomics.load(i, CTL.PWR_SEQ));
    this.resetPins();
    this.frame = null;
    const base = {
      fwId: this.fwId, sab: this.sab, nvs: st.nvs, rtcOffset: st.rtcOffset, touchIrqPin: this.touchIrqPin, ampPin: this.ampPin,
      t0: this.t0, noSd: !!this.opts.noSd, sdId: this.opts.sdId || null,
    };
    const onerror = (e) => { this.hooks.onCrash?.(e.message || 'error en el worker'); this.kill(); };
    // grupo de reserva para las tareas (tienen que existir antes de que arranque el firmware)
    const ports = [];
    for (let k = 0; k < THREAD_POOL; k++) {
      const ch = new MessageChannel();
      const t = new Worker('/dist/fwworker.js', { type: 'module' });
      t.onmessage = (ev) => this.onMessage(ev.data);
      t.onerror = onerror;
      t.postMessage({ ...base, type: 'pool', port: ch.port2 }, [ch.port2]);
      this.pool.push(t);
      ports.push(ch.port1);
    }
    const w = new Worker('/dist/fwworker.js', { type: 'module' });
    this.worker = w;
    w.onmessage = (ev) => this.onMessage(ev.data);
    w.onerror = onerror;
    w.postMessage({ ...base, type: 'start', threadPorts: ports }, ports);
    this.running = true;
  }

  kill() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    for (const t of this.pool) t.terminate();
    this.pool = [];
    this.running = false;
  }

  stop() {
    clearTimeout(this.restartTimer);
    if (!this.worker) return;
    Atomics.store(this.i32, CTL.STOP, 1);
    Atomics.notify(this.i32, CTL.WAKE);
    this.kill();
    this.frame = null;
    this.resetPins();   // micro sin alimentación: todos los pines sueltos
    this.flushSave();
  }

  dispose() {
    this.wanted = false;
    this.stop();
    this.audio?.close?.().catch(() => {});
    this.audio = null;
  }

  onMessage(m) {
    switch (m.type) {
      case 'frame':
        this.frame = { w: m.w, h: m.h, x: m.x, y: m.y, pixels: m.pixels, seq: ++FRAME_SEQ };
        this.unacked++;
        break;
      case 'brightness': this.brightness = m.level; break;
      case 'serial': this.hooks.onSerial?.(this.dec.decode(m.bytes, { stream: true })); break;
      case 'audio': if (m.amp) this.playAudio(m.samples, m.channels, m.rate); break;
      case 'warn': this.hooks.onStatus?.(m.message, 'warn'); break;
      case 'thread-ended': break;
      case 'nvs': this.state.nvs = m.bytes; this.scheduleSave(); break;
      case 'rtc': this.state.rtcOffset = m.offset; this.scheduleSave(); break;
      case 'started': this.crashes = 0; this.hooks.onStatus?.('Firmware en marcha', 'info'); break;
      case 'ended':
        this.kill();
        this.flushSave();
        if (m.reason === 'restart' && this.wanted) {
          this.hooks.onStatus?.('El firmware se ha reiniciado (ESP.restart)', 'info');
          this.restartTimer = setTimeout(() => { if (this.wanted) this.start(); }, 300);
        } else if (m.reason === 'exit' && this.wanted) {
          this.hooks.onStatus?.('El firmware ha terminado', 'warn');
        }
        break;
      case 'crash':
        this.kill();
        this.flushSave();
        this.hooks.onCrash?.(m.message);
        // como el perro guardián del ESP32: reinicia, pero sin entrar en bucle
        if (this.wanted && ++this.crashes < 3) this.restartTimer = setTimeout(() => { if (this.wanted) this.start(); }, 1500);
        break;
    }
  }

  // ---- pantalla
  // la página ya ha pintado el fotograma: el firmware puede mandar más
  frameDone() {
    if (!this.unacked) return;
    const left = Atomics.sub(this.i32, CTL.FRAMES_PENDING, this.unacked) - this.unacked;
    if (left < 0) Atomics.store(this.i32, CTL.FRAMES_PENDING, 0);
    this.unacked = 0;
  }

  touch(x, y, down) {
    const i = this.i32;
    Atomics.store(i, CTL.TX, Math.round(x));
    Atomics.store(i, CTL.TY, Math.round(y));
    if (down && !this.touchDown && this.touchIrqPin >= 0) Atomics.add(i, CTL.IRQ_SEQ + this.touchIrqPin, 1);
    Atomics.store(i, CTL.TOUCH, down ? 1 : 0);
    this.touchDown = down;
    Atomics.notify(i, CTL.WAKE);
  }

  pwrShort() {
    Atomics.add(this.i32, CTL.PWR_SEQ, 1);
    Atomics.notify(this.i32, CTL.WAKE);
  }

  power({ usb, bat, batMv, charging }) {
    const i = this.i32;
    Atomics.store(i, CTL.USB, usb ? 1 : 0);
    Atomics.store(i, CTL.VBUS_MV, usb ? 5000 : 0);
    Atomics.store(i, CTL.BAT, bat ? 1 : 0);
    Atomics.store(i, CTL.BAT_MV, Math.round(batMv || 0));
    Atomics.store(i, CTL.CHARGING, charging ? 1 : 0);
  }

  // ---- GPIO
  // Nivel lógico de una entrada (con histéresis) y flancos para attachInterrupt
  setGpioIn(pin, level) {
    if (pin < 0 || pin >= PINS) return;
    const i = this.i32;
    const prev = this.inLevel[pin];
    this.inLevel[pin] = level ? 1 : 0;
    Atomics.store(i, CTL.GPIO_IN + pin, level ? 1 : 0);
    if (prev >= 0 && prev !== this.inLevel[pin] && this.running) {
      const mode = Atomics.load(i, CTL.IRQ_MODE + pin);
      if ((level && mode & 1) || (!level && mode & 2)) { Atomics.add(i, CTL.IRQ_SEQ + pin, 1); Atomics.notify(i, CTL.WAKE); }
    }
  }

  // Tensión de un pin vista por el micro: entrada digital (VIH 0,7·V, VIL 0,3·V) y ADC
  setPinVoltage(pin, v, vdd = 3.3) {
    if (pin < 0 || pin >= PINS) return;
    Atomics.store(this.i32, CTL.ADC_MV + pin, Math.round(Math.max(0, v) * 1000));
    const prev = this.inLevel[pin];
    let lvl = prev;
    if (v >= 0.7 * vdd) lvl = 1;
    else if (v <= 0.3 * vdd) lvl = 0;
    else if (prev < 0) lvl = 0;
    if (lvl !== prev) this.setGpioIn(pin, lvl);
  }

  // Estado de salida de los pines desde la última llamada:
  // { gpio: { mode: 'out'|'in'|'pullup'|'pulldown'|'od', level, duty, freq } }
  readOutputs() {
    const i = this.i32, f = this.f64;
    const t = this.now();
    const span = Math.max(t - this.lastPoll, 1e-3);
    this.lastPoll = t;
    const out = {};
    for (let p = 0; p < PINS; p++) {
      const mode = Atomics.load(i, CTL.OUT_MODE + p);
      const level = Atomics.load(i, CTL.OUT_LEVEL + p);
      // tiempo en alto acumulado (para pines que el firmware conmuta deprisa a mano)
      const acc = f[CTL.ACC_HIGH + p] + (level ? t - f[CTL.LAST_CHANGE + p] : 0);
      let soft = (acc - this.accPrev[p]) / span;
      this.accPrev[p] = acc;
      if (!(soft >= 0)) soft = level;
      soft = Math.min(1, Math.max(0, soft));
      let duty = Atomics.load(i, CTL.PWM_DUTY + p);
      let freq = 0;
      const until = f[CTL.TONE_UNTIL + p];
      if (duty >= 0 && until > 0 && t > until) { Atomics.store(i, CTL.PWM_DUTY + p, -1); f[CTL.TONE_UNTIL + p] = 0; duty = -1; }
      if (duty >= 0) { freq = Atomics.load(i, CTL.PWM_FREQ + p); duty /= 65535; } else duty = soft;
      const MODES = ['in', 'out', 'pullup', 'pulldown', 'od'];
      out[p] = { mode: MODES[mode] || 'in', level, duty, freq };
    }
    return out;
  }

  // ---- sensores con protocolo de tiempos (HC-SR04, DHT, teclado): ver mcudev.js
  setDevices(list) {
    this.devList = list;
    writeDevices(this.i32, list);
    this.updateDeviceParams();
  }
  deviceState(k) { return readDeviceState(this.i32, k); }
  updateDeviceParams() {
    (this.devList || []).forEach((d, k) => writeDeviceParams(this.i32, k, d.params()));
  }

  // ---- audio: el I2S del firmware → ES8311 simulado → altavoz del navegador
  setSpeaker(connected, volume) {
    this.speaker = connected;
    if (volume != null && volume !== this.volume) {
      this.volume = volume;
      if (this.gain) this.gain.gain.value = volume;
    }
  }

  playAudio(samples, channels, rate) {
    const ac = this.audio;
    if (!ac || !this.speaker || !this.running) return;
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const frames = samples.length / channels;
    if (!frames) return;
    const buf = ac.createBuffer(Math.min(channels, 2), frames, rate);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const out = buf.getChannelData(c);
      for (let k = 0; k < frames; k++) out[k] = samples[k * channels + c] / 32768;
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain);
    // a continuación de lo anterior; si nos hemos quedado atrás, con un margen pequeño
    const t = Math.max(this.audioNext, ac.currentTime + 0.04);
    src.start(t);
    this.audioNext = t + buf.duration;
  }

  // ---- serie y memoria
  serial(text) {
    if (!this.worker) return false;
    serialPush(this.sab, new TextEncoder().encode(text));
    return true;
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 1000);
  }

  flushSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (!this.state) return;
    const body = JSON.stringify({ nvs: b64(this.state.nvs), rtcOffset: this.state.rtcOffset });
    fetch(`/api/fw/${encodeURIComponent(this.stateId)}/state`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60000 }).catch(() => {});
  }
}
