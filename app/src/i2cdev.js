// Dispositivos I2C simulados a nivel de bus: pantalla OLED SSD1306 y LCD HD44780 con la
// mochila PCF8574. Reciben los mismos bytes que mandaría el micro real (lo hacen las
// librerías Adafruit_SSD1306 y LiquidCrystal_I2C de verdad o cualquier otra), así que se
// comportan igual en el Uno (avr8js) y en las placas WebAssembly.
//
// Todo su estado vive en una ranura de bytes (I2C.SLOT): en WebAssembly es una zona del
// SharedArrayBuffer de control, de modo que cualquier hilo del firmware puede escribir y la
// página pinta lo que haya sin mensajes.

import { FONT5X7 } from './font5x7.js';

export const I2C = { SLOT: 1280, SLOTS: 8, DATA: 64 };
// cabecera Int32 (16 posiciones) de cada ranura: [15] = generación (cambia con cada
// modificación visible); el resto depende del chip.
const GEN = 15;

const bump = (r) => { r[GEN] = (r[GEN] + 1) | 0; };

// ---------------------------------------------------------------- SSD1306 (128×64 / 128×32)
// regs: [0] encendida, [1] invertida, [2] contraste, [3] modo de direccionamiento
// (0 horizontal, 1 vertical, 2 página), [4] columna, [5] página, [6][7] columnas inicio/fin,
// [8][9] páginas inicio/fin, [10] comando a medias, [11] argumentos que faltan,
// [12] remapeo de segmentos (A1), [13] barrido COM invertido (C8), [14] iniciada
const SSD_ARGS = { 0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x8d: 1, 0xa3: 2, 0xd6: 1, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xad: 1 };

export class SSD1306Dev {
  constructor(buf, height = 64) {
    this.r = new Int32Array(buf.buffer, buf.byteOffset, 16);
    this.ram = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 1024);
    this.args = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA + 1024, 8);
    this.height = height;
    if (!this.r[14]) this.reset();
  }
  reset() {
    const r = this.r;
    r.fill(0, 0, 15);
    r[2] = 0x7f; r[3] = 2; r[7] = 127; r[9] = 7; r[14] = 1;
    this.ram.fill(0);
    bump(r);
  }
  get on() { return !!this.r[0]; }
  write(d) {
    let i = 0;
    while (i < d.length) {
      const ctrl = d[i++];
      const isData = ctrl & 0x40;
      if (ctrl & 0x80) {                // Co = 1: un solo byte y vuelve otro control
        if (i < d.length) isData ? this.data(d[i++]) : this.cmd(d[i++]);
      } else {
        for (; i < d.length; i++) isData ? this.data(d[i]) : this.cmd(d[i]);
      }
    }
    return true;
  }
  read(n) { return new Uint8Array(n).fill(this.r[0] ? 0x00 : 0x40); }
  cmd(b) {
    const r = this.r;
    if (r[11] > 0) {                    // argumento de un comando anterior
      const need = SSD_ARGS[r[10]];
      this.args[need - r[11]] = b;
      if (--r[11] === 0) this.cmdArgs(r[10]);
      return;
    }
    if (SSD_ARGS[b]) { r[10] = b; r[11] = SSD_ARGS[b]; return; }
    if (b === 0xae || b === 0xaf) r[0] = b & 1;
    else if (b === 0xa6 || b === 0xa7) r[1] = b & 1;
    else if (b === 0xa0 || b === 0xa1) r[12] = b & 1;
    else if (b === 0xc0 || b === 0xc8) r[13] = b === 0xc8 ? 1 : 0;
    else if (b >= 0xb0 && b <= 0xb7) r[5] = b & 7;
    else if (b <= 0x0f) r[4] = (r[4] & 0xf0) | b;
    else if (b <= 0x1f) r[4] = (r[4] & 0x0f) | ((b & 0x0f) << 4);
    else return;
    bump(r);
  }
  cmdArgs(c) {
    const r = this.r, a = this.args;
    if (c === 0x20) r[3] = a[0] & 3;
    else if (c === 0x21) { r[6] = a[0] & 127; r[7] = a[1] & 127; r[4] = r[6]; }
    else if (c === 0x22) { r[8] = a[0] & 7; r[9] = a[1] & 7; r[5] = r[8]; }
    else if (c === 0x81) r[2] = a[0];
    else return;
    bump(r);
  }
  data(b) {
    const r = this.r;
    this.ram[(r[5] & 7) * 128 + (r[4] & 127)] = b;
    if (r[3] === 0) {                   // horizontal
      if (++r[4] > r[7]) { r[4] = r[6]; if (++r[5] > r[9]) r[5] = r[8]; }
    } else if (r[3] === 1) {            // vertical
      if (++r[5] > r[9]) { r[5] = r[8]; if (++r[4] > r[7]) r[4] = r[6]; }
    } else if (++r[4] > 127) r[4] = 0;  // modo página
    bump(r);
  }
  // píxel (x, y) tal como se ve en el módulo con el montaje habitual (A1 + C8)
  pixel(x, y) {
    const r = this.r;
    const col = r[12] ? x : 127 - x;
    const row = r[13] ? y : this.height - 1 - y;
    const on = (this.ram[(row >> 3) * 128 + col] >> (row & 7)) & 1;
    return r[1] ? !on : !!on;
  }
}

// ---------------------------------------------------------------- SH1106 (OLED 1,3" 128×64)
// Como el SSD1306 pero con RAM de 132 columnas, solo direccionamiento por páginas y el cristal
// de 128 px en las columnas 2-129 (Adafruit_SH1106G y U8g2 ya mandan ese desplazamiento).
export class SH1106Dev extends SSD1306Dev {
  constructor(buf, height = 64) {
    super(buf, height);
    this.ram = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 132 * 8);
    this.args = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA + 132 * 8, 8);
  }
  reset() { super.reset(); this.ram.fill(0); }
  data(b) {
    const r = this.r;
    const col = r[4] & 255;
    if (col < 132) this.ram[(r[5] & 7) * 132 + col] = b;
    if (col < 131) r[4] = col + 1;
    bump(r);
  }
  pixel(x, y) {
    const r = this.r;
    const col = r[12] ? x + 2 : 129 - x;
    const row = r[13] ? y : this.height - 1 - y;
    const on = (this.ram[(row >> 3) * 132 + col] >> (row & 7)) & 1;
    return r[1] ? !on : !!on;
  }
}

// ---------------------------------------------------------------- LCD HD44780 + PCF8574
// Mochila típica: P0 = RS, P1 = RW, P2 = EN, P3 = retroiluminación, P4-P7 = D4-D7.
// regs: [0] último byte del PCF8574, [1] modo 4 bits, [2] medio byte pendiente (1 = falta el
// bajo), [3] nibble alto guardado, [4] contador de direcciones (AC), [5] apuntando a CGRAM,
// [6] display encendido, [7] cursor, [8] parpadeo, [9] incremento (1) / decremento (0),
// [10] desplazamiento automático, [11] desplazamiento de la pantalla, [12] dos líneas,
// [13] retroiluminación, [14] iniciado
export class LCDDev {
  constructor(buf, cols = 16, rows = 2) {
    this.r = new Int32Array(buf.buffer, buf.byteOffset, 16);
    this.dd = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 128);
    this.cg = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA + 128, 64);
    this.cols = cols; this.rows = rows;
    if (!this.r[14]) this.reset();
  }
  reset() {
    const r = this.r;
    r.fill(0, 0, 15);
    r[0] = 0xff; r[13] = 1;       // el PCF8574 arranca con todas las salidas en alto: luz encendida
    r[9] = 1; r[14] = 1;
    this.dd.fill(0x20);
    this.cg.fill(0);
    bump(r);
  }
  write(d) {
    for (const b of d) this.port(b);
    return true;
  }
  read(n) { return new Uint8Array(n).fill(this.r[0] | 0xf0); }
  port(b) {
    const r = this.r;
    const prev = r[0];
    r[0] = b;
    if (((b >> 3) & 1) !== r[13]) { r[13] = (b >> 3) & 1; bump(r); }
    if (!(prev & 4) || (b & 4)) return;   // solo en el flanco de bajada de EN
    if (b & 2) return;                      // lectura (RW = 1): la librería no lee
    const nib = (b >> 4) & 15, rs = b & 1;
    if (!r[1]) { this.exec(nib << 4, rs); return; }
    if (!r[2]) { r[3] = nib; r[2] = 1; return; }
    r[2] = 0;
    this.exec((r[3] << 4) | nib, rs);
  }
  step(dir) {
    const r = this.r;
    let a = r[4] + dir;
    if (r[12]) {
      if (a === 0x28) a = 0x40; else if (a === 0x68) a = 0x00;
      else if (a === -1) a = 0x67; else if (a === 0x3f) a = 0x27;
    } else a = (a + 80) % 80;
    r[4] = a;
  }
  exec(v, rs) {
    const r = this.r;
    if (rs) {
      if (r[5]) { this.cg[r[4] & 63] = v; r[4] = (r[4] + (r[9] ? 1 : -1)) & 63; }
      else {
        this.dd[r[4] & 127] = v;
        this.step(r[9] ? 1 : -1);
        if (r[10]) r[11] += r[9] ? 1 : -1;
      }
    } else if (v & 0x80) { r[4] = v & 0x7f; r[5] = 0; }
    else if (v & 0x40) { r[4] = v & 0x3f; r[5] = 1; }
    else if (v & 0x20) { r[1] = v & 0x10 ? 0 : 1; r[2] = 0; r[12] = (v >> 3) & 1; }
    else if (v & 0x10) {
      const right = v & 4;
      if (v & 8) r[11] += right ? -1 : 1;
      else this.step(right ? 1 : -1);
    } else if (v & 0x08) { r[6] = (v >> 2) & 1; r[7] = (v >> 1) & 1; r[8] = v & 1; }
    else if (v & 0x04) { r[9] = (v >> 1) & 1; r[10] = v & 1; }
    else if (v & 0x02) { r[4] = 0; r[5] = 0; r[11] = 0; }
    else if (v & 0x01) { this.dd.fill(0x20); r[4] = 0; r[5] = 0; r[11] = 0; r[9] = 1; }
    bump(r);
  }
  // dirección DDRAM del carácter que se ve en (col, fila)
  addrAt(c, row) {
    const s = this.r[11];
    if (this.rows === 4) {
      const base = [0x00, 0x40, 0x14, 0x54][row];
      return base + c;
    }
    const lineLen = this.r[12] ? 40 : 80;
    const pos = (((c + s) % lineLen) + lineLen) % lineLen;
    return (row ? 0x40 : 0x00) + pos;
  }
  text() {
    const out = [];
    for (let row = 0; row < this.rows; row++) {
      let s = '';
      for (let c = 0; c < this.cols; c++) {
        const ch = this.dd[this.addrAt(c, row) & 127];
        s += ch >= 0x20 && ch < 0x7f ? String.fromCharCode(ch) : ch === 0xdf ? '°' : ch < 8 ? '▒' : '?';
      }
      out.push(s);
    }
    return out;
  }
  // 8 filas de 5 bits (bit 4 = izquierda) del carácter ch
  glyph(ch) {
    const rows = new Array(8).fill(0);
    if (ch < 16) { for (let y = 0; y < 8; y++) rows[y] = this.cg[(ch & 7) * 8 + y] & 31; return rows; }
    const code = ch === 0xdf ? 0xf8 : ch;       // el «°» del ROM A00 está en otra posición
    for (let x = 0; x < 5; x++) {
      const col = FONT5X7[code * 5 + x];
      for (let y = 0; y < 8; y++) if ((col >> y) & 1) rows[y] |= 16 >> x;
    }
    return rows;
  }
}

// ---------------------------------------------------------------- sensores por registros
// Banco de 256 registros con puntero autoincremental. La página escribe las magnitudes
// (Float32 en la cabecera, posiciones 4-13) y el chip las convierte a sus registros al leer.
class RegDev {
  constructor(buf) {
    this.r = new Int32Array(buf.buffer, buf.byteOffset, 16);
    this.f = new Float32Array(buf.buffer, buf.byteOffset + 16, 10);
    this.reg = new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 256);
    if (!this.r[14]) { this.r[14] = 1; this.init(); }
  }
  init() {}
  write(d) {
    if (!d.length) return true;
    this.r[0] = d[0];
    for (let i = 1; i < d.length; i++) { this.onWrite(this.r[0] & 255, d[i]); this.r[0] = (this.r[0] + 1) & 255; }
    return true;
  }
  onWrite(a, v) { this.reg[a] = v; }
  read(n) {
    this.update();
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) { out[i] = this.reg[this.r[0] & 255]; this.r[0] = (this.r[0] + 1) & 255; }
    return out;
  }
  update() {}
}
const put16 = (reg, a, v, le = true) => { v &= 0xffff; if (le) { reg[a] = v & 255; reg[a + 1] = v >> 8; } else { reg[a] = v >> 8; reg[a + 1] = v & 255; } };

// BMP280 / BME280: calibración fija (la de un chip típico) y ADC calculado al revés con las
// fórmulas de compensación de la ficha (búsqueda binaria). f: [0] °C, [1] hPa, [2] % HR
const CAL = { T1: 27504, T2: 26435, T3: -1000, P1: 36477, P2: -10685, P3: 3024, P4: 2855, P5: 140, P6: -7, P7: 15500, P8: -14600, P9: 6000,
  H1: 75, H2: 362, H3: 0, H4: 316, H5: 50, H6: 30 };
function bmeTfine(adcT) {
  const v1 = (adcT / 16384 - CAL.T1 / 1024) * CAL.T2;
  const v2 = ((adcT / 131072 - CAL.T1 / 8192) ** 2) * CAL.T3;
  return v1 + v2;
}
function bmeP(adcP, tf) {
  let v1 = tf / 2 - 64000;
  let v2 = (v1 * v1 * CAL.P6) / 32768 + v1 * CAL.P5 * 2;
  v2 = v2 / 4 + CAL.P4 * 65536;
  v1 = ((CAL.P3 * v1 * v1) / 524288 + CAL.P2 * v1) / 524288;
  v1 = (1 + v1 / 32768) * CAL.P1;
  let p = 1048576 - adcP;
  p = ((p - v2 / 4096) * 6250) / v1;
  v1 = (CAL.P9 * p * p) / 2147483648;
  v2 = (p * CAL.P8) / 32768;
  return p + (v1 + v2 + CAL.P7) / 16;   // Pa
}
function bmeH(adcH, tf) {
  let h = tf - 76800;
  h = (adcH - (CAL.H4 * 64 + (CAL.H5 / 16384) * h)) * ((CAL.H2 / 65536) * (1 + (CAL.H6 / 67108864) * h * (1 + (CAL.H3 / 67108864) * h)));
  h *= 1 - (CAL.H1 * h) / 524288;
  return Math.max(0, Math.min(100, h));
}
const solveAdc = (fn, target, lo, hi, inc) => {
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if ((fn(m) < target) === inc) lo = m; else hi = m; }
  return Math.round((lo + hi) / 2);
};
export class BME280Dev extends RegDev {
  constructor(buf, hum = true) { super(buf); this.hum = hum; this.reg[0xd0] = hum ? 0x60 : 0x58; }
  init() {
    const g = this.reg;
    const c = CAL;
    [c.T1, c.T2, c.T3, c.P1, c.P2, c.P3, c.P4, c.P5, c.P6, c.P7, c.P8, c.P9].forEach((v, i) => put16(g, 0x88 + i * 2, v));
    g[0xa1] = c.H1; put16(g, 0xe1, c.H2); g[0xe3] = c.H3;
    g[0xe4] = c.H4 >> 4; g[0xe5] = (c.H4 & 15) | ((c.H5 & 15) << 4); g[0xe6] = c.H5 >> 4; g[0xe7] = c.H6;
    this.f[0] = 22; this.f[1] = 1013.25; this.f[2] = 50;
  }
  onWrite(a, v) {
    if (a === 0xe0 && v === 0xb6) { this.r[14] = 0; return; }   // reinicio por software
    this.reg[a] = v;
  }
  update() {
    const g = this.reg;
    const adcT = solveAdc((x) => bmeTfine(x) / 5120, this.f[0], 0, 1048575, true);
    const tf = bmeTfine(adcT);
    const adcP = solveAdc((x) => bmeP(x, tf), this.f[1] * 100, 0, 1048575, false);
    g[0xf7] = adcP >> 12; g[0xf8] = (adcP >> 4) & 255; g[0xf9] = (adcP & 15) << 4;
    g[0xfa] = adcT >> 12; g[0xfb] = (adcT >> 4) & 255; g[0xfc] = (adcT & 15) << 4;
    if (this.hum) { const adcH = solveAdc((x) => bmeH(x, tf), this.f[2], 0, 65535, true); put16(g, 0xfd, adcH, false); }
    g[0xf3] = 0;   // nunca "midiendo": la medida está lista al momento
  }
}

// MPU-6050: f [0..2] aceleración en g, [3..5] giro en °/s, [6] °C
export class MPU6050Dev extends RegDev {
  init() { this.reg[0x75] = 0x68; this.reg[0x6b] = 0x40; this.f[2] = 1; this.f[6] = 25; }
  onWrite(a, v) { if (a === 0x6b && v & 0x80) { this.reg.fill(0); this.init(); return; } this.reg[a] = v; }
  update() {
    const g = this.reg, sleep = g[0x6b] & 0x40;
    const as = [16384, 8192, 4096, 2048][(g[0x1c] >> 3) & 3], gs = [131, 65.5, 32.8, 16.4][(g[0x1b] >> 3) & 3];
    const cl = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));
    for (let k = 0; k < 3; k++) {
      put16(g, 0x3b + k * 2, sleep ? 0 : cl(this.f[k] * as), false);
      put16(g, 0x43 + k * 2, sleep ? 0 : cl(this.f[3 + k] * gs), false);
    }
    put16(g, 0x41, sleep ? 0 : cl((this.f[6] - 36.53) * 340), false);
  }
}

// DS3231: hora real del ordenador + un desfase (se ajusta cuando el programa la escribe).
// f[0] °C; r[1] desfase en segundos
const bcd = (v) => ((Math.floor(v / 10) << 4) | (v % 10));
const unbcd = (v) => (v >> 4) * 10 + (v & 15);
export class DS3231Dev extends RegDev {
  init() { this.f[0] = 24; this.reg[0x0e] = 0x1c; this.reg[0x0f] = 0x00; }
  now() { return new Date((Math.floor(Date.now() / 1000) + this.r[1]) * 1000); }
  onWrite(a, v) {
    if (a <= 6) {
      this.update();
      this.reg[a] = v;
      const g = this.reg;
      const t = Date.UTC(2000 + unbcd(g[6]), unbcd(g[5] & 0x1f) - 1, unbcd(g[4] & 0x3f), unbcd(g[2] & 0x3f), unbcd(g[1] & 0x7f), unbcd(g[0] & 0x7f));
      this.r[1] = t / 1000 - Math.floor(Date.now() / 1000) + new Date(t).getTimezoneOffset() * 60;
      return;
    }
    this.reg[a] = v;
  }
  update() {
    const d = this.now(), g = this.reg;
    g[0] = bcd(d.getSeconds()); g[1] = bcd(d.getMinutes()); g[2] = bcd(d.getHours());
    g[3] = d.getDay() || 7; g[4] = bcd(d.getDate()); g[5] = bcd(d.getMonth() + 1); g[6] = bcd(d.getFullYear() % 100);
    const t = Math.round(this.f[0] * 4);
    g[0x11] = (t >> 2) & 255; g[0x12] = (t & 3) << 6;
  }
}

// PCF8574: puerto casi bidireccional. r[1] = latch de salida (lo escribe el micro),
// r[2] = nivel de los pines (lo escribe la página con las tensiones del circuito),
// r[4] = niveles en la última lectura (para la salida INT).
export class PCF8574Dev {
  constructor(buf) {
    this.r = new Int32Array(buf.buffer, buf.byteOffset, 16);
    if (!this.r[14]) { this.r[14] = 1; this.r[1] = 0xff; this.r[2] = 0xff; this.r[4] = 0xff; }
  }
  write(d) { for (const b of d) this.r[1] = b; this.r[15] = (this.r[15] + 1) | 0; return true; }
  read(n) { const v = this.r[2] & 0xff; this.r[4] = v; return new Uint8Array(n).fill(v); }
}

// Crea el modelo de un dispositivo sobre su ranura
export const I2C_MAKERS = {};   // otros ficheros registran aquí sus chips (PN532 en commdev.js)
export function makeI2CDevice(type, buf, opt = {}) {
  if (I2C_MAKERS[type]) return I2C_MAKERS[type](buf, opt);
  if (type === 'ssd1306') return new SSD1306Dev(buf, opt.h || 64);
  if (type === 'sh1106') return new SH1106Dev(buf, opt.h || 64);
  if (type === 'lcd') return new LCDDev(buf, opt.cols || 16, opt.rows || 2);
  if (type === 'bme280') return new BME280Dev(buf, true);
  if (type === 'bmp280') return new BME280Dev(buf, false);
  if (type === 'mpu6050') return new MPU6050Dev(buf);
  if (type === 'ds3231') return new DS3231Dev(buf);
  if (type === 'pcf8574') return new PCF8574Dev(buf);
  return null;
}
export const slotView = (ab, offset, k) => new Uint8Array(ab, offset + k * I2C.SLOT, I2C.SLOT);
// magnitudes que fija la página (Float32 de la cabecera)
export const slotParams = (buf) => new Float32Array(buf.buffer, buf.byteOffset + 16, 10);
export const slotGen = (buf) => new Int32Array(buf.buffer, buf.byteOffset, 16)[GEN];

// Bus: dirección → dispositivo (lo usan los adaptadores de avr8js y del host WebAssembly)
export class I2CBus {
  constructor() { this.map = new Map(); }
  set(list) { this.map = new Map(list.filter((d) => d.dev).map((d) => [d.addr, d.dev])); }
  has(addr) { return this.map.has(addr); }
  write(addr, bytes) { const d = this.map.get(addr); return d ? d.write(bytes) : false; }
  read(addr, n) { const d = this.map.get(addr); return d ? d.read(n) : null; }
}

// ---------------------------------------------------------------- pintado
// Dibuja la pantalla en un canvas 2D. kind: 'ssd1306' | 'lcd'.
export function drawI2CDisplay(ctx, kind, buf, opt = {}) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.globalAlpha = 1;
  if (kind === 'ssd1306' || kind === 'sh1106') {
    const h = opt.h || 64;
    const d = kind === 'sh1106' ? new SH1106Dev(buf, h) : new SSD1306Dev(buf, h);
    ctx.fillStyle = '#05070a';
    ctx.fillRect(0, 0, W, H);
    if (!opt.powered || !d.on) return;
    const img = ctx.createImageData(128, h);
    const bright = 0.45 + 0.55 * (d.r[2] / 255);
    const [cr, cg, cb] = opt.color || [120, 200, 255];
    for (let y = 0; y < h; y++) for (let x = 0; x < 128; x++) {
      const k = (y * 128 + x) * 4;
      if (d.pixel(x, y)) { img.data[k] = cr * bright; img.data[k + 1] = cg * bright; img.data[k + 2] = cb * bright; }
      else { img.data[k] = 5; img.data[k + 1] = 7; img.data[k + 2] = 10; }
      img.data[k + 3] = 255;
    }
    // escala entera sin suavizado
    const tmp = (drawI2CDisplay._tmp ||= new OffscreenCanvas(128, 64));
    tmp.width = 128; tmp.height = h;
    tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, W, H);
    return;
  }
  if (kind === 'lcd') {
    const cols = opt.cols || 16, rows = opt.rows || 2;
    const d = new LCDDev(buf, cols, rows);
    const lit = opt.powered && (opt.bl ?? d.r[13]);
    ctx.fillStyle = !opt.powered ? '#2a3a2a' : lit ? '#2f5fff' : '#14244f';
    ctx.fillRect(0, 0, W, H);
    if (!opt.powered) return;
    // contraste (LCD en paralelo): con V0 cerca de VDD no se ve nada; a masa, al máximo
    if (opt.contrast != null) ctx.globalAlpha = Math.max(0, Math.min(1, (opt.contrast - 2.6) / 1.4));
    const cw = W / (cols * 6 + 1), ch = H / (rows * 9 + 1);
    if (opt.uninit || (!d.r[6] && !d.r[1])) {
      // sin iniciar: la primera fila sale en cuadros (lo típico al alimentarlo sin firmware)
      ctx.fillStyle = lit ? 'rgba(234,242,255,0.9)' : '#5b6fa8';
      for (let c = 0; c < cols; c++) for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++)
        ctx.fillRect((1 + c * 6 + x) * cw, (1 + y) * ch, cw * 0.88, ch * 0.88);
      return;
    }
    const on = lit ? '#eaf2ff' : '#5b6fa8';
    const off = lit ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.04)';
    const blinkOn = Math.floor(performance.now() / 500) % 2 === 0;
    for (let row = 0; row < rows; row++) for (let c = 0; c < cols; c++) {
      const addr = d.addrAt(c, row);
      const g = d.r[6] ? d.glyph(d.dd[addr & 127]) : new Array(8).fill(0);
      const isCur = d.r[6] && !d.r[5] && (d.r[4] & 127) === addr;
      if (isCur && d.r[7]) g[7] = 31;
      const fill = isCur && d.r[8] && blinkOn;
      const x0 = (1 + c * 6) * cw, y0 = (1 + row * 9) * ch;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) {
        ctx.fillStyle = fill || ((g[y] >> (4 - x)) & 1) ? on : off;
        ctx.fillRect(x0 + x * cw, y0 + y * ch, cw * 0.88, ch * 0.88);
      }
    }
  }
}
