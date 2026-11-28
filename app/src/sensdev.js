// Sensores y expansores I2C simulados a nivel de protocolo (con las librerías reales):
//  BH1750 (luz), SHT31, AHT20, HTU21D/Si7021 (temperatura y humedad), BMP180 (presión),
//  INA219 (tensión/corriente medidas en el circuito), ADS1115/ADS1015 (ADC sobre las tensiones del
//  circuito), MCP23017 (16 E/S), PCA9685 (16 PWM), TCS34725 (color), MLX90614 (termómetro IR),
//  QMC5883L/HMC5883L (brújula), VL53L0X (distancia láser, librería de Pololu), SGP30 (calidad del aire),
//  DS1307 (reloj)
//  SPI: MAX6675 (termopar, lectura por software o por hardware)
//
// Cada chip vive en su ranura (I2C.SLOT bytes): cabecera Int32[16] con Float32 en [4..13]
// (magnitudes que fija la página en cada fotograma, en el orden de los mandos; el chip no las
// toca), registros desde +64.

import { I2C, I2C_MAKERS, DS3231Dev } from './i2cdev.js';
import { DEVICE_MAKERS } from './mcudev.js';
import { SpiDev } from './dispdev.js';

const crc8 = (bytes, init = 0xff) => {
  let c = init;
  for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x31) & 255 : (c << 1) & 255; }
  return c;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

class Base {
  constructor(buf, opt = {}) {
    this.opt = opt;
    this.r = new Int32Array(buf.buffer, buf.byteOffset, 16);
    this.f = new Float32Array(buf.buffer, buf.byteOffset + 16, 10);
    this.reg = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 512);
    this.out = [];
    if (!this.r[14]) { this.r[14] = 1; this.init(); }
  }
  init() {}
  read(n) { const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = this.out.length ? this.out.shift() : 0xff; return o; }
}
// banco de registros de 8 bits con puntero (como RegDev de i2cdev.js)
class Reg8 extends Base {
  write(d) {
    if (!d.length) return true;
    this.p = d[0];
    for (let i = 1; i < d.length; i++) { this.onWrite(this.p & 255, d[i]); this.p = this.next(this.p); }
    return true;
  }
  next(p) { return (p + 1) & 255; }
  onWrite(a, v) { this.reg[a] = v; }
  read(n) { this.update(); const o = new Uint8Array(n); for (let i = 0; i < n; i++) { o[i] = this.rd(this.p & 255); this.p = this.next(this.p); } return o; }
  rd(a) { return this.reg[a]; }
  update() {}
}
// registros de 16 bits big-endian (INA219, ADS1115)
class Reg16 extends Base {
  write(d) {
    if (!d.length) return true;
    this.p = d[0];
    if (d.length >= 3) this.set16(this.p, (d[1] << 8) | d[2]);
    return true;
  }
  read(n) { const v = this.get16(this.p); const o = new Uint8Array(n); o[0] = (v >> 8) & 255; if (n > 1) o[1] = v & 255; return o; }
  set16(a, v) { this.reg[a * 2] = v >> 8; this.reg[a * 2 + 1] = v & 255; }
  raw16(a) { return (this.reg[a * 2] << 8) | this.reg[a * 2 + 1]; }
  get16(a) { return this.raw16(a); }
}

// ---------------------------------------------------------------- BH1750 (luz, 0x23 / 0x5C)
// f[0] lux. Órdenes de un byte; la lectura son 2 bytes = lux × 1,2 × (MTreg / 69) (×2 en H-res 2)
export class BH1750Dev extends Base {
  init() { this.r[1] = 0; this.r[2] = 0x10; this.r[3] = 69; }
  write(d) {
    for (const b of d) {
      if (b === 0x00) this.r[1] = 0;
      else if (b === 0x01) this.r[1] = 1;
      else if (b === 0x07) { /* reset del registro de datos */ }
      else if ((b & 0xf8) === 0x40) this.r[3] = (this.r[3] & 0x1f) | ((b & 7) << 5);
      else if ((b & 0xe0) === 0x60) this.r[3] = (this.r[3] & 0xe0) | (b & 0x1f);
      else if ([0x10, 0x11, 0x13, 0x20, 0x21, 0x23].includes(b)) { this.r[2] = b; this.r[1] = 1; }
    }
    return true;
  }
  read(n) {
    const hr2 = (this.r[2] & 3) === 1;
    const raw = clamp(Math.round(this.f[0] * 1.2 * (this.r[3] / 69) * (hr2 ? 2 : 1)), 0, 65535);
    const o = new Uint8Array(n); o[0] = raw >> 8; if (n > 1) o[1] = raw & 255;
    return o;
  }
}

// ---------------------------------------------------------------- SHT31 (0x44 / 0x45)
// f[0] °C, f[1] % HR. Órdenes de 16 bits; las lecturas llevan CRC-8 (0x31, inicial 0xFF)
const w16crc = (v) => [v >> 8, v & 255, crc8([v >> 8, v & 255])];
export class SHT31Dev extends Base {
  write(d) {
    if (d.length < 2) return true;
    const c = (d[0] << 8) | d[1];
    if (c === 0xf32d) this.out = w16crc(0x0000);
    else if (c === 0x3780 || c === 0x3682) this.out = [...w16crc(0x1234), ...w16crc(0x5678)];
    else if ((c >> 8) === 0x24 || (c >> 8) === 0x2c || c === 0xe000) {
      const t = clamp(Math.round((this.f[0] + 45) / 175 * 65535), 0, 65535), h = clamp(Math.round(this.f[1] / 100 * 65535), 0, 65535);
      this.out = [...w16crc(t), ...w16crc(h)];
    }
    return true;
  }
}

// ---------------------------------------------------------------- AHT10 / AHT20 (0x38)
// f[0] °C, f[1] % HR. Estado 0x18 (calibrado, libre); medida de 20 bits + CRC
export class AHTDev extends Base {
  write(d) {
    if (d[0] === 0xac) {
      const h = clamp(Math.round(this.f[1] / 100 * 1048576), 0, 1048575), t = clamp(Math.round((this.f[0] + 50) / 200 * 1048576), 0, 1048575);
      const b = [0x18, h >> 12, (h >> 4) & 255, ((h & 15) << 4) | (t >> 16), (t >> 8) & 255, t & 255];
      this.meas = [...b, crc8(b)];
    }
    return true;
  }
  read(n) {
    const src = n === 1 || !this.meas ? [0x18] : this.meas;
    const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = src[i] ?? 0;
    return o;
  }
}

// ---------------------------------------------------------------- HTU21D / Si7021 (0x40)
// f[0] °C, f[1] % HR. Lecturas de 3 bytes (MSB, LSB con los bits de estado, CRC-8 inicial 0)
export class HTU21Dev extends Base {
  write(d) {
    const c = d[0];
    const word = (v, st) => { const b = [v >> 8, (v & 0xfc) | st]; return [...b, crc8(b, 0)]; };
    if (c === 0xe3 || c === 0xf3) this.out = word(clamp(Math.round((this.f[0] + 46.85) / 175.72 * 65536), 0, 65535), 0);
    else if (c === 0xe5 || c === 0xf5) this.out = word(clamp(Math.round((this.f[1] + 6) / 125 * 65536), 0, 65535), 2);
    else if (c === 0xe0) this.out = word(clamp(Math.round((this.f[0] + 46.85) / 175.72 * 65536), 0, 65535), 0);
    else if (c === 0xe7) this.out = [this.opt.si ? 0x3a : 0x02];
    else if (c === 0xfa && d[1] === 0x0f) this.out = [0x12, 0, 0x34, 0, 0x56, 0, 0x78, 0];
    else if (c === 0xfc && d[1] === 0xc9) this.out = [0x15, 0xff, 0, 0, 0xab, 0, 0xcd, 0];   // Si7021 (SNB_3 = 0x15)
    else if (c === 0x84 && d[1] === 0xb8) this.out = [0x20];
    return true;
  }
}

// ---------------------------------------------------------------- BMP180 / BMP085 (0x77)
// f[0] °C, f[1] hPa. Calibración fija; UT y UP se calculan al revés con el algoritmo de la ficha
const B180 = { AC1: 408, AC2: -72, AC3: -14383, AC4: 32741, AC5: 32757, AC6: 23153, B1: 6190, B2: 4, MB: -32768, MC: -8711, MD: 2868 };
function b180T(ut) { const c = B180; const x1 = ((ut - c.AC6) * c.AC5) >> 15; const x2 = Math.trunc((c.MC << 11) / (x1 + c.MD)); return { b5: x1 + x2, t: ((x1 + x2 + 8) >> 4) / 10 }; }
function b180P(up, b5, oss) {
  const c = B180;
  const b6 = b5 - 4000;
  let x1 = (c.B2 * ((b6 * b6) >> 12)) >> 11, x2 = (c.AC2 * b6) >> 11, x3 = x1 + x2;
  const b3 = (((c.AC1 * 4 + x3) << oss) + 2) >> 2;
  x1 = (c.AC3 * b6) >> 13; x2 = (c.B1 * ((b6 * b6) >> 12)) >> 16; x3 = ((x1 + x2) + 2) >> 2;
  const b4 = (c.AC4 * ((x3 + 32768) >>> 0)) / 32768;
  const b7 = (up - b3) * (50000 >> oss);
  let p = b7 < 0x80000000 ? Math.trunc((b7 * 2) / b4) : Math.trunc((b7 / b4) * 2);
  x1 = (p >> 8) * (p >> 8); x1 = (x1 * 3038) >> 16; x2 = (-7357 * p) >> 16;
  return p + ((x1 + x2 + 3791) >> 4);
}
export class BMP180Dev extends Reg8 {
  init() {
    const g = this.reg, c = B180;
    ['AC1', 'AC2', 'AC3', 'AC4', 'AC5', 'AC6', 'B1', 'B2', 'MB', 'MC', 'MD'].forEach((k, i) => { const v = c[k] & 0xffff; g[0xaa + i * 2] = v >> 8; g[0xab + i * 2] = v & 255; });
    g[0xd0] = 0x55;
  }
  onWrite(a, v) {
    this.reg[a] = v;
    if (a !== 0xf4) return;
    let ut = 0;
    for (let lo = 0, hi = 65535, k = 0; k < 20; k++) { const m = (lo + hi) >> 1; if (b180T(m).t < this.f[0]) lo = m; else hi = m; ut = hi; }
    if (v === 0x2e) { this.reg[0xf6] = ut >> 8; this.reg[0xf7] = ut & 255; return; }
    const oss = (v >> 6) & 3, b5 = b180T(ut).b5;
    let up = 0;
    for (let lo = 0, hi = (1 << (16 + oss)) - 1, k = 0; k < 24; k++) { const m = (lo + hi) >> 1; if (b180P(m, b5, oss) < this.f[1] * 100) lo = m; else hi = m; up = hi; }
    up <<= 8 - oss;
    this.reg[0xf6] = (up >> 16) & 255; this.reg[0xf7] = (up >> 8) & 255; this.reg[0xf8] = up & 255;
  }
}

// ---------------------------------------------------------------- INA219 (0x40-0x45)
// f[0] tensión del bus (V en VIN−), f[1] corriente por la resistencia de 0,1 Ω (A); las pone la página
export class INA219Dev extends Reg16 {
  init() { this.set16(0, 0x399f); }
  set16(a, v) { super.set16(a, v); if (a === 0 && (v & 0x8000)) { super.set16(0, 0x399f); super.set16(5, 0); } }
  get16(a) {
    const vshunt = this.f[1] * 0.1, vbus = this.f[0];
    const cfg = this.raw16(0), mode = cfg & 7;
    if (mode === 0) return a === 0 ? cfg : a === 5 ? this.raw16(5) : 0;
    const pga = [40, 80, 160, 320][(cfg >> 11) & 3] / 1000;
    const shuntRaw = Math.round(clamp(vshunt, -pga, pga) / 10e-6);
    const brng = (cfg >> 13) & 1 ? 32 : 16;
    const busRaw = Math.round(clamp(vbus, 0, brng) / 0.004);
    const cal = this.raw16(5);
    const cur = Math.trunc((shuntRaw * cal) / 4096);
    switch (a) {
      case 0: return cfg;
      case 1: return shuntRaw & 0xffff;
      case 2: return ((busRaw << 3) | 0x02 | (Math.abs(vbus) > brng ? 1 : 0)) & 0xffff;
      case 3: return clamp(Math.trunc((cur * busRaw) / 5000), 0, 65535);
      case 4: return cur & 0xffff;
      case 5: return cal;
      default: return 0;
    }
  }
}

// ---------------------------------------------------------------- ADS1115 / ADS1015 (0x48-0x4B)
// f[0..3] tensión de A0-A3 respecto a GND (la mide el circuito). La conversión está lista al momento.
export class ADS1115Dev extends Reg16 {
  init() { this.set16(1, 0x8583); }
  set16(a, v) {
    if (a === 1) { super.set16(1, v | 0x8000); this.convert(); return; }   // OS = 1: siempre «lista»
    super.set16(a, v);
  }
  convert() {
    const cfg = this.raw16(1);
    const mux = (cfg >> 12) & 7, fsr = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256][(cfg >> 9) & 7];
    const A = (k) => this.f[k];
    const v = mux >= 4 ? A(mux - 4) : [A(0) - A(1), A(0) - A(3), A(1) - A(3), A(2) - A(3)][mux];
    let code = clamp(Math.round((v / fsr) * 32768), -32768, 32767);
    if (this.opt.bits12) code = (code >> 4) << 4;
    super.set16(0, code & 0xffff);
  }
  get16(a) { if (a === 0 && ((this.raw16(1) >> 8) & 1) === 0) this.convert(); return this.raw16(a); }
}

// ---------------------------------------------------------------- MCP23017 (0x20-0x27)
// Registros con IOCON.BANK = 0. r[2] = niveles de los 16 pines (los escribe la página, bit 0 = GPA0,
// bit 8 = GPB0); la página lee IODIR (reg 0/1), OLAT (0x14/0x15) y GPPU (0x0C/0x0D) para mover el circuito.
export class MCP23017Dev extends Reg8 {
  init() { this.reg[0] = 0xff; this.reg[1] = 0xff; }
  onWrite(a, v) {
    if (a === 0x12 || a === 0x13) { this.reg[a + 2] = v; this.r[15]++; return; }   // GPIO → OLAT
    this.reg[a] = v;
    if (a === 0x14 || a === 0x15 || a <= 1 || a === 0x0c || a === 0x0d) this.r[15]++;
  }
  rd(a) {
    if (a === 0x12 || a === 0x13) {
      const port = a - 0x12, lv = (this.r[2] >> (port * 8)) & 255, dir = this.reg[port];
      const v = (lv & dir) | (this.reg[0x14 + port] & ~dir & 255);
      return v ^ (this.reg[2 + port] & dir);   // IPOL
    }
    if (a === 0x10 || a === 0x11) return (this.r[2] >> ((a - 0x10) * 8)) & 255;
    return this.reg[a];
  }
}

// ---------------------------------------------------------------- PCA9685 (0x40)
// 16 salidas PWM de 12 bits. La página lee MODE1 (dormido), PRE_SCALE y cada canal para poner
// en el circuito la tensión media de cada salida (y para los servos, el ancho de pulso).
export class PCA9685Dev extends Reg8 {
  init() { this.reg[0] = 0x11; this.reg[1] = 0x04; this.reg[0xfe] = 0x1e; for (let n = 0; n < 16; n++) this.reg[6 + n * 4 + 3] = 0x10; }
  next(p) { return this.reg[0] & 0x20 ? (p + 1) & 255 : p; }
  onWrite(a, v) {
    if (a === 0x00) { this.reg[0] = v & ~0x80; this.r[15]++; return; }
    if (a >= 0xfa && a <= 0xfd) { for (let n = 0; n < 16; n++) this.reg[6 + n * 4 + (a - 0xfa)] = v; this.r[15]++; return; }
    if (a === 0xfe && !(this.reg[0] & 0x10)) return;   // PRE_SCALE solo se cambia dormido
    this.reg[a] = v;
    this.r[15]++;
  }
}
// lado página: ciclo de trabajo (0-1) de un canal, frecuencia y si está dormido
export function pca9685Out(buf) {
  const g = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 256);
  const freq = 25e6 / (4096 * (g[0xfe] + 1)), sleep = (g[0] & 0x10) !== 0, inv = (g[1] & 0x10) !== 0;
  const duty = [];
  for (let n = 0; n < 16; n++) {
    const b = 6 + n * 4, on = g[b] | ((g[b + 1] & 15) << 8), off = g[b + 2] | ((g[b + 3] & 15) << 8);
    let d = g[b + 1] & 0x10 ? 1 : g[b + 3] & 0x10 ? 0 : (((off - on) % 4096) + 4096) % 4096 / 4096;
    if (sleep) d = 0;
    duty.push(inv ? 1 - d : d);
  }
  return { freq, sleep, duty };
}

// ---------------------------------------------------------------- TCS34725 (0x29)
// f[0..2] color (0-255) del objeto, f[3] brillo (lux aprox.). Registros con el bit de orden 0x80
export class TCS34725Dev extends Reg8 {
  init() { this.reg[0x12] = 0x44; this.reg[0x01] = 0xff; }
  write(d) {
    if (!d.length) return true;
    this.p = d[0] & 0x1f; this.ai = (d[0] & 0x60) === 0x20;
    for (let i = 1; i < d.length; i++) { this.reg[this.p] = d[i]; this.p = (this.p + 1) & 31; }
    return true;
  }
  next(p) { return (p + 1) & 31; }
  update() {
    const g = this.reg, on = (g[0] & 3) === 3;
    const atime = 256 - g[1], gain = [1, 4, 16, 60][g[0x0f] & 3];
    const max = Math.min(65535, atime * 1024);
    const k = (this.f[3] / 400) * atime * gain * 2.4;
    const cv = (x) => (on ? clamp(Math.round(k * (0.15 + 0.85 * x / 255) * 4), 0, max) : 0);
    const R = cv(this.f[0]), G = cv(this.f[1]), B = cv(this.f[2]), C = Math.min(max, Math.round((R + G + B) * 0.9));
    [C, R, G, B].forEach((v, i) => { g[0x14 + i * 2] = v & 255; g[0x15 + i * 2] = v >> 8; });
    g[0x13] = on ? 0x01 : 0x00;
  }
}

// ---------------------------------------------------------------- MLX90614 (0x5A)
// f[0] temperatura del objeto, f[1] ambiente (°C). Lectura SMBus: palabra + PEC
export class MLX90614Dev extends Base {
  write(d) {
    const c = d[0];
    const raw = (t) => clamp(Math.round((t + 273.15) / 0.02), 0, 0x7fff);
    let v = 0;
    if (c === 0x06) v = raw(this.f[1]); else if (c === 0x07 || c === 0x08) v = raw(this.f[0]); else if (c === 0x2e) v = 0x5a; else if (c === 0x24) v = 0x9993;
    const b = [v & 255, v >> 8];
    // PEC: CRC-8 (polinomio 0x07) de dirección+escritura, orden, dirección+lectura y los datos
    let pec = 0;
    for (const x of [0xb4, c, 0xb5, ...b]) { pec ^= x; for (let i = 0; i < 8; i++) pec = pec & 0x80 ? ((pec << 1) ^ 0x07) & 255 : (pec << 1) & 255; }
    this.out = [...b, pec];
    return true;
  }
}

// ---------------------------------------------------------------- brújulas QMC5883L (0x0D) y HMC5883L (0x1E)
// f[0] rumbo en grados (0 = norte), f[1] inclinación del campo (componente Z, µT)
export class QMC5883Dev extends Reg8 {
  init() { this.reg[0x0d] = 0xff; }
  update() {
    const g = this.reg, h = (this.f[0] * Math.PI) / 180, B = 0.25 * 12000;   // ~25 µT horizontales, rango 2 G
    const put = (a, v) => { v = clamp(Math.round(v), -32768, 32767) & 0xffff; g[a] = v & 255; g[a + 1] = v >> 8; };
    put(0, B * Math.cos(h)); put(2, B * Math.sin(h)); put(4, (this.f[1] / 100) * 12000);
    g[6] = (g[9] & 3) ? 0x01 : 0x00;
  }
  onWrite(a, v) { if (a === 0x0a && v & 0x80) { this.reg.fill(0, 0, 0x0c); this.reg[0x0d] = 0xff; return; } this.reg[a] = v; }
}
export class HMC5883Dev extends Reg8 {
  init() { const g = this.reg; g[0] = 0x10; g[1] = 0x20; g[2] = 0x01; g[0x0a] = 0x48; g[0x0b] = 0x34; g[0x0c] = 0x33; }
  update() {
    const g = this.reg, gain = [1370, 1090, 820, 660, 440, 390, 330, 230][g[1] >> 5];
    const h = (this.f[0] * Math.PI) / 180, B = 0.25 * gain;
    const put = (a, v) => { v = clamp(Math.round(v), -2048, 2047) & 0xffff; g[a] = v >> 8; g[a + 1] = v & 255; };
    put(3, B * Math.cos(h)); put(5, (this.f[1] / 100) * gain); put(7, B * Math.sin(h));   // X, Z, Y
    g[9] = 0x01;
  }
  next(p) { return p >= 0x0c ? 0x03 : p + 1; }
}

// ---------------------------------------------------------------- VL53L0X (0x29, librería de Pololu)
// f[0] distancia (mm). Identificación 0xC0 = 0xEE; la medida está siempre lista (0x13 & 7)
export class VL53L0XDev extends Reg8 {
  init() { const g = this.reg; g[0xc0] = 0xee; g[0xc1] = 0xaa; g[0xc2] = 0x10; g[0x83] = 0x10; g[0x92] = 0x8c; g[0x13] = 0x07; }
  onWrite(a, v) { if (a === 0x00) { this.reg[0] = v & ~1; return; } if (a === 0x0b) { return; } this.reg[a] = v; }
  rd(a) {
    if (a === 0x83) return this.reg[0x83] || 0x10;   // «listo» en la lectura de SPAD
    if (a === 0x13) return 0x07;
    if (a === 0x14) return 0x5e;   // estado del rango: válido
    const mm = clamp(Math.round(this.f[0]), 0, 8190);
    if (a === 0x1e) return mm >> 8;
    if (a === 0x1f) return mm & 255;
    return this.reg[a];
  }
}

// ---------------------------------------------------------------- SGP30 (0x58)
// f[0] eCO2 (ppm), f[1] TVOC (ppb). Órdenes de 16 bits, palabras con CRC-8
export class SGP30Dev extends Base {
  write(d) {
    if (d.length < 2) return true;
    const c = (d[0] << 8) | d[1];
    if (c === 0x3682) this.out = [...w16crc(0x0000), ...w16crc(0x0123), ...w16crc(0x4567)];
    else if (c === 0x202f) this.out = w16crc(0x0022);
    else if (c === 0x2032) this.out = w16crc(0xd400);
    else if (c === 0x2008) this.out = [...w16crc(clamp(Math.round(this.f[0]), 400, 60000)), ...w16crc(clamp(Math.round(this.f[1]), 0, 60000))];
    else if (c === 0x2050) this.out = [...w16crc(13000), ...w16crc(18000)];
    else if (c === 0x2015) this.out = [...w16crc(0x8973), ...w16crc(0x8aae)];
    return true;
  }
}

// ---------------------------------------------------------------- MAX6675 (termopar tipo K, SPI)
// Solo lectura: 16 bits, D14-D3 = temperatura × 4, D2 = termopar abierto. Funciona por SPI hardware
// y por software (la librería mueve SCK y lee SO bit a bit: el bit sale en cada bajada de SCK).
export class MAX6675Dev extends SpiDev {
  constructor(env, cfg) { super(env, cfg); this.word = 0; this.k = 0; this.lvSo = -1; }
  pins() { return [this.cfg.cs, this.cfg.sck].filter((p) => p != null); }
  load() {
    const t = this.cfg.temp(), open = this.cfg.open();
    this.word = open ? 0x0004 : (clamp(Math.round(t * 4), 0, 4095) << 3);
    this.k = 0;
  }
  so(bit) { const p = this.cfg.miso; if (p == null || bit === this.lvSo) return; this.lvSo = bit; this.env.drive(p, bit, this.env.now()); }
  onPin(pin) {
    const v = this.lvl(pin), prev = this.lv[pin] ?? (pin === this.cfg.sck ? 0 : 1);
    this.lv[pin] = v;
    if (v === prev) return;
    if (pin === this.cfg.cs) { if (!v) { this.load(); this.so((this.word >> 15) & 1); } else { this.lvSo = -1; this.env.drive(this.cfg.miso, null, this.env.now()); } return; }
    if (pin === this.cfg.sck && !this.lvl(this.cfg.cs, 1)) {
      if (!v) { this.k++; this.so((this.word >> (15 - Math.min(15, this.k))) & 1); }
    }
  }
  spiByte() {
    if (this.k === 0 && !this.hw) { this.load(); }
    this.hw = true;
    const b = this.k < 8 ? this.word >> 8 : this.word & 255;
    this.k += 8;
    return b & 255;
  }
  deselect() { this.hw = false; this.k = 0; }
}

// ---------------------------------------------------------------- registro
Object.assign(I2C_MAKERS, {
  bh1750: (b, o) => new BH1750Dev(b, o), sht31: (b, o) => new SHT31Dev(b, o), aht20: (b, o) => new AHTDev(b, o),
  htu21: (b, o) => new HTU21Dev(b, o), si7021: (b, o) => new HTU21Dev(b, { ...o, si: true }), bmp180: (b, o) => new BMP180Dev(b, o),
  ina219: (b, o) => new INA219Dev(b, o), ads1115: (b, o) => new ADS1115Dev(b, o), ads1015: (b, o) => new ADS1115Dev(b, { ...o, bits12: true }),
  mcp23017: (b, o) => new MCP23017Dev(b, o), pca9685: (b, o) => new PCA9685Dev(b, o), tcs34725: (b, o) => new TCS34725Dev(b, o),
  mlx90614: (b, o) => new MLX90614Dev(b, o), qmc5883: (b, o) => new QMC5883Dev(b, o), hmc5883: (b, o) => new HMC5883Dev(b, o),
  vl53l0x: (b, o) => new VL53L0XDev(b, o), sgp30: (b, o) => new SGP30Dev(b, o), ds1307: (b) => new DS3231Dev(b),
});
DEVICE_MAKERS.max6675 = (env, d, p) => d.pins.cs != null && new MAX6675Dev(env, { ...d.pins, temp: () => p().temp, open: () => p().mask === 1 });
