// Drivers de motor paso a paso con STEP/DIR (A4988, DRV8825, TMC2208...): cuentan los pulsos de
// STEP (flanco de subida) con el sentido de DIR mientras el driver está habilitado (EN a LOW o al
// aire, y RESET/SLEEP en alto: eso lo decide la página con las tensiones y llega en params().mask).
// Publica los micropasos acumulados; la página los convierte en ángulo según MS1-MS3.

import { DEVICE_MAKERS, IRRx } from './mcudev.js';

export class StepDirDev {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.steps = 0; this.lv = 0; }
  pins() { return [this.cfg.step].filter((p) => p != null); }
  level(p, idle) { if (p == null) return idle; const st = this.env.pinState(p); return st.out ? st.level : idle; }
  onPin() {
    const v = this.level(this.cfg.step, 0);
    if (v === this.lv) return;
    this.lv = v;
    if (!v) return;
    if (this.level(this.cfg.en, 0)) return;          // EN en alto: deshabilitado
    if (!(this.cfg.params().mask & 1)) return;       // RESET o SLEEP a LOW (o sin alimentación)
    this.steps += this.level(this.cfg.dir, 0) ? 1 : -1;
    this.cfg.pub?.(this.cfg.index, this.steps, 0);
  }
}
DEVICE_MAKERS.stepdir = (env, d, p, index, pub) => d.pins.step != null && new StepDirDev(env, { ...d.pins, params: p, index, pub });

// ---------------------------------------------------------------- emisor IR (KY-005 / LED de 940 nm)
// Decodifica lo que sale por el pin S (portadora de 38 kHz o nivel sin modular): marcas y espacios
// → tramas NEC (cabecera 9 ms + 4,5 ms, 32 bits, repetición 9 ms + 2,25 ms). Cada trama la reciben
// los receptores IR (IRRx) del mismo micro y se publica (nº de tramas, dirección << 8 | orden).
// En el Uno las flancos llegan del puerto (también los del temporizador); en las placas wasm,
// IrSender.sendNEC() la entrega entera con host_ir_send.
export class IRTx {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.sent = 0; this.markStart = -1; this.lastOff = -1e9; this.bits = null; this.lv = 0; }
  pins() { return []; }
  edgePins() { return [this.cfg.s]; }
  onEdge(level) {
    const t = this.env.now();
    if (level === this.lv) return;
    this.lv = level;
    if (level) {
      if (t - this.lastOff > 120) {   // empieza una marca nueva
        if (this.markStart >= 0) this.seg(this.lastOff - this.markStart, t - this.lastOff);
        this.markStart = t;
      }
    } else this.lastOff = t;
  }
  near(x, v, tol = 0.3) { return Math.abs(x - v) < v * tol; }
  seg(mark, space) {
    if (this.near(mark, 9000, 0.2) && this.near(space, 4500, 0.25)) { this.bits = []; return; }
    if (this.near(mark, 9000, 0.2) && this.near(space, 2250, 0.3)) { if (this.lastCode) this.emit(this.lastCode[0], this.lastCode[1], true); this.bits = null; return; }
    if (!this.bits || !this.near(mark, 562, 0.45)) { this.bits = null; return; }
    this.bits.push(space > 1100 ? 1 : 0);
    if (this.bits.length === 32) {
      let raw = 0;
      this.bits.forEach((b, k) => { if (b) raw |= 1 << k; });
      this.bits = null;
      this.emit(raw & 0xffff, (raw >>> 16) & 255, false);
    }
  }
  emit(addr, cmd, rep) {
    this.lastCode = [addr, cmd];
    this.sent++;
    this.cfg.pub?.(this.cfg.index, this.sent, ((addr & 255) << 8) | cmd);
    for (const r of this.cfg.receivers()) { if (rep) r.repeat(this.env.now() + 200); else r.frame(this.env.now() + 200, addr & 255, cmd); }
  }
}
DEVICE_MAKERS.irtx = (env, d, p, index, pub) => d.pins.s != null && new IRTx(env, { ...d.pins, index, pub, receivers: () => (env.devices?.() || []).filter((x) => x instanceof IRRx && !x.dead) });
