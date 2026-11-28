// Pantallas con bus SPI (o en paralelo) simuladas a nivel de protocolo: reciben exactamente los
// bytes que mandan las librerías reales (Adafruit_ST7735/ST7789/ILI9341, Adafruit_PCD8544,
// Adafruit_SSD1306 por SPI, GxEPD2, U8g2, LiquidCrystal, XPT2046_Touchscreen...). Valen igual
// para el Uno (avr8js) y para las placas WebAssembly.
//
// Bus SPI: por hardware (el bus de la placa llama a spiByte() con CS a LOW) o «por software»
// (la librería mueve SCK/MOSI con digitalWrite: se muestrea MOSI en cada flanco de subida de SCK).
// La línea DC (dato/orden) se lee en el momento de cada byte.
//
// Estado: las pantallas pequeñas viven en una ranura de I2C.SLOT bytes (como las I2C); las TFT
// y las de tinta electrónica, en una ranura grande FB (memoria de imagen de hasta 320×240×16 bits).

import { I2C, SSD1306Dev, LCDDev } from './i2cdev.js';

// ranuras grandes: cabecera Int32[16] ([15] = generación) + datos desde FB.DATA
export const FB = { SLOT: 64 + 320 * 240 * 2, SLOTS: 2, DATA: 64 };
export const fbView = (ab, offset, k) => new Uint8Array(ab, offset + k * FB.SLOT, FB.SLOT);
export const fbGen = (buf) => new Int32Array(buf.buffer, buf.byteOffset, 16)[15];

const hdr = (buf) => new Int32Array(buf.buffer, buf.byteOffset, 16);
const bump = (r) => { r[15] = (r[15] + 1) | 0; };

// ---------------------------------------------------------------- base SPI
export class SpiDev {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.sr = 0; this.nb = 0; this.lv = {}; }
  pins() { const c = this.cfg; return [c.cs, c.sck, c.rst].filter((p) => p != null); }
  lvl(p, idle = 1) { if (p == null) return idle; const st = this.env.pinState(p); return st.out ? st.level : idle; }
  // sin pin CS (ST7789 de 7 pines) escucha siempre que tenga el bus cableado
  selected() { return this.cfg.cs == null ? this.cfg.sck != null && this.cfg.mosi != null : this.lvl(this.cfg.cs) === 0; }
  onPin(pin) {
    const c = this.cfg;
    const v = this.lvl(pin), prev = this.lv[pin] ?? (pin === c.sck ? 0 : 1);
    this.lv[pin] = v;
    if (v === prev) return;
    if (pin === c.rst) { if (!v) this.hwReset(); return; }
    if (pin === c.cs) { this.nb = 0; this.sr = 0; if (v) this.deselect?.(); return; }
    if (pin === c.sck && v && this.selected()) {      // SPI por software: modo 0, MSB primero
      this.sr = ((this.sr << 1) | this.lvl(c.mosi, 0)) & 0xff;
      if (++this.nb === 8) { this.nb = 0; this.byte(this.sr, this.lvl(c.dc, 1)); }
    }
  }
  spiByte(b) { const r = this.byte(b, this.lvl(this.cfg.dc, 1)); return r == null ? 0xff : r; }
  hwReset() { this.reset?.(); }
}

// ---------------------------------------------------------------- TFT (ST7735 / ST7789 / ILI9341)
// Juego de órdenes MIPI DCS. La memoria (GRAM) se guarda tal cual la escribe el micro (RGB565);
// al pintar se aplica cómo está montado el cristal (giros, orden BGR, inversión de los IPS).
//  gw×gh = GRAM, w×h = zona visible, fx/fy = cristal girado respecto a la GRAM,
//  bgr = el cristal es BGR, inv = cristal IPS (se ve invertido sin INVON), white = TN (blanco sin iniciar)
export const TFT_MODELS = {
  1: { name: 'ST7735', gw: 128, gh: 160, w: 128, h: 160, fx: 1, fy: 1, bgr: 0, inv: 0, white: 1 },
  2: { name: 'ST7789', gw: 240, gh: 320, w: 240, h: 240, fx: 1, fy: 1, bgr: 0, inv: 1, white: 0 },
  3: { name: 'ST7789', gw: 240, gh: 320, w: 240, h: 320, fx: 1, fy: 1, bgr: 0, inv: 1, white: 0 },
  4: { name: 'ILI9341', gw: 240, gh: 320, w: 240, h: 320, fx: 1, fy: 0, bgr: 1, inv: 0, white: 1 },
};
// cabecera: [0] MADCTL, [1] bytes por píxel, [2] INVON, [3] DISPON, [4] dormida, [5..8] ventana
// x0 x1 y0 y1, [9] cx, [10] cy, [11] iniciada, [12] modelo, [13] inicio del scroll vertical
const TFT_ARGS = { 0x2a: 4, 0x2b: 4, 0x36: 1, 0x3a: 1, 0x37: 2, 0x33: 6, 0x26: 1, 0x51: 1, 0x53: 1, 0x55: 1, 0x13: 0 };
export class TFTDev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.m = TFT_MODELS[cfg.model] || TFT_MODELS[1];
    this.r = hdr(cfg.fb);
    this.gram = new Uint16Array(cfg.fb.buffer, cfg.fb.byteOffset + FB.DATA, this.m.gw * this.m.gh);
    this.cmd = -1; this.args = []; this.px = []; this.rd = [];
    if (!this.r[11] || this.r[12] !== cfg.model) this.reset(true);
  }
  pins() { return [...super.pins(), this.cfg.dc].filter((p) => p != null); }
  reset(clear) {
    const r = this.r;
    r.fill(0, 0, 15);
    r[1] = 3; r[4] = 1; r[6] = this.m.gw - 1; r[8] = this.m.gh - 1; r[11] = 1; r[12] = this.cfg.model;
    if (clear) this.gram.fill(this.m.white ? 0xffff : 0);
    this.cmd = -1; this.args = []; this.px = []; this.rd = [];
    bump(r);
  }
  hwReset() { this.reset(false); }
  deselect() { this.px = []; bump(this.r); }
  byte(b, dc) {
    const r = this.r;
    if (!dc) {
      this.cmd = b; this.args = []; this.px = [];
      if (this.rd.length) this.rd = [];
      switch (b) {
        case 0x01: this.reset(false); break;             // SWRESET
        case 0x10: r[4] = 1; break;                      // SLPIN
        case 0x11: r[4] = 0; break;                      // SLPOUT
        case 0x20: r[2] = 0; break;                      // INVOFF
        case 0x21: r[2] = 1; break;                      // INVON
        case 0x28: r[3] = 0; break;                      // DISPOFF
        case 0x29: r[3] = 1; break;                      // DISPON
        case 0x2c: r[9] = r[5]; r[10] = r[7]; break;     // RAMWR
        case 0x04: this.rd = [0, 0x7c, 0x89, 0xf0]; break;   // RDDID (con el byte de relleno)
        case 0x09: this.rd = [0, 0x84, 0x53, 0x04, 0x00]; break;
        case 0x0a: this.rd = [r[4] ? 0x08 : 0x9c, r[4] ? 0x08 : 0x9c]; break;   // RDMODE
        case 0x0b: this.rd = [r[0], r[0]]; break;        // RDMADCTL
        case 0x0c: this.rd = [r[1] === 3 ? 0x06 : 0x05, r[1] === 3 ? 0x06 : 0x05]; break;
        case 0x0f: this.rd = [0xc0, 0xc0]; break;        // RDSELFDIAG
        case 0xd3: this.rd = [0, 0, 0x93, 0x41]; break;  // ID4 del ILI9341
        default: return 0;
      }
      bump(r);
      return 0;
    }
    if (this.rd.length) return this.rd.shift();
    const c = this.cmd;
    if (c === 0x2c || c === 0x3c) { this.pixelByte(b); return 0; }
    const need = TFT_ARGS[c];
    if (!need) return 0;
    this.args.push(b);
    if (this.args.length < need) return 0;
    const a = this.args;
    if (c === 0x2a) { r[5] = (a[0] << 8) | a[1]; r[6] = (a[2] << 8) | a[3]; }
    else if (c === 0x2b) { r[7] = (a[0] << 8) | a[1]; r[8] = (a[2] << 8) | a[3]; }
    else if (c === 0x36) r[0] = a[0];
    else if (c === 0x3a) r[1] = (a[0] & 7) === 6 ? 3 : 2;
    else if (c === 0x37) r[13] = (a[0] << 8) | a[1];
    this.args = [];
    if (c !== 0x33) this.cmd = -1;
    bump(r);
    return 0;
  }
  pixelByte(b) {
    const px = this.px;
    px.push(b);
    if (this.r[1] === 3) {
      if (px.length < 3) return;
      this.put(((px[0] & 0xf8) << 8) | ((px[1] & 0xfc) << 3) | (px[2] >> 3));
    } else {
      if (px.length < 2) return;
      this.put((px[0] << 8) | px[1]);
    }
    this.px = [];
  }
  put(col) {
    const r = this.r, m = this.m;
    const cx = r[9], cy = r[10];
    let gx = cx, gy = cy;
    if (r[0] & 0x20) { gx = cy; gy = cx; }            // MV: filas y columnas cambiadas
    if (r[0] & 0x40) gx = m.gw - 1 - gx;              // MX
    if (r[0] & 0x80) gy = m.gh - 1 - gy;              // MY
    if (gx >= 0 && gx < m.gw && gy >= 0 && gy < m.gh) this.gram[gy * m.gw + gx] = col;
    if (++r[9] > r[6]) { r[9] = r[5]; if (++r[10] > r[8]) r[10] = r[7]; }
    if ((++this.pc & 1023) === 0) bump(r);
  }
}
TFTDev.prototype.pc = 0;

// Pinta la TFT tal como se ve (vista vertical del módulo). opt: { powered, bl (0-1) }
export function drawTFT(ctx, fb, model, opt = {}) {
  const m = TFT_MODELS[model] || TFT_MODELS[1];
  const W = m.w, H = m.h;
  const img = (drawTFT._img?.width === W && drawTFT._img.height === H) ? drawTFT._img : (drawTFT._img = new ImageData(W, H));
  const d = img.data;
  const r = fb ? hdr(fb) : null;
  const bl = opt.powered ? (opt.bl ?? 1) : 0;
  const ready = r && r[11] && r[12] === model;
  const on = ready && r[3] && !r[4];
  const gram = ready ? new Uint16Array(fb.buffer, fb.byteOffset + FB.DATA, m.gw * m.gh) : null;
  const swap = ready ? (((r[0] >> 3) & 1) ^ m.bgr) : 0;
  const inv = ready ? (r[2] ^ m.inv) : 0;
  for (let vy = 0; vy < H; vy++) {
    const gy = m.fy ? H - 1 - vy : vy;
    for (let vx = 0; vx < W; vx++) {
      const k = (vy * W + vx) * 4;
      let R, G, B;
      if (!on) { R = G = B = opt.powered && m.white ? 255 : 0; }
      else {
        const gx = m.fx ? W - 1 - vx : vx;
        let c = gram[gy * m.gw + gx];
        if (inv) c = ~c & 0xffff;
        R = ((c >> 11) & 31) * 255 / 31; G = ((c >> 5) & 63) * 255 / 63; B = (c & 31) * 255 / 31;
        if (swap) { const t = R; R = B; B = t; }
      }
      d[k] = R * bl; d[k + 1] = G * bl; d[k + 2] = B * bl; d[k + 3] = 255;
    }
  }
  blit(ctx, img);
}

function blit(ctx, img) {
  const tmp = (blit._c ||= new OffscreenCanvas(img.width, img.height));
  if (tmp.width !== img.width || tmp.height !== img.height) { tmp.width = img.width; tmp.height = img.height; }
  tmp.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, ctx.canvas.width, ctx.canvas.height);
}

// ---------------------------------------------------------------- Nokia 5110 (PCD8544, 84×48)
// ranura: [0] H (juego ampliado), [1] V (direccionamiento vertical), [2] PD (apagado),
// [3] modo (0 en blanco, 1 todo negro, 2 normal, 3 invertido), [4] X, [5] banco Y, [6] Vop
// (contraste), [7] bias, [8] iniciada; RAM de 504 bytes en +64
export class PCD8544Dev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.r = hdr(cfg.buf);
    this.ram = new Uint8Array(cfg.buf.buffer, cfg.buf.byteOffset + I2C.DATA, 504);
    if (!this.r[8]) this.reset();
  }
  pins() { return [...super.pins(), this.cfg.dc].filter((p) => p != null); }
  reset() { const r = this.r; r.fill(0, 0, 15); r[2] = 1; r[8] = 1; this.ram.fill(0); bump(r); }
  byte(b, dc) {
    const r = this.r;
    if (dc) {
      this.ram[r[5] * 84 + r[4]] = b;
      if (r[1]) { if (++r[5] > 5) { r[5] = 0; if (++r[4] > 83) r[4] = 0; } }
      else if (++r[4] > 83) { r[4] = 0; if (++r[5] > 5) r[5] = 0; }
    } else if (b & 0x80) { if (r[0]) r[6] = b & 0x7f; else r[4] = Math.min(83, b & 0x7f); }
    else if (b & 0x40) { if (!r[0]) r[5] = Math.min(5, b & 7); }
    else if (b & 0x20) { r[2] = (b >> 2) & 1; r[1] = (b >> 1) & 1; r[0] = b & 1; }
    else if (!r[0] && (b & 0x08)) r[3] = (((b >> 2) & 1) << 1) | (b & 1);
    else if (r[0] && (b & 0x10)) r[7] = b & 7;
    else return 0;
    bump(r);
    return 0;
  }
}
export function drawPCD8544(ctx, buf, opt = {}) {
  const W = 84, H = 48;
  const img = new ImageData(W, H), d = img.data;
  const r = buf ? hdr(buf) : null;
  const lit = opt.powered && opt.bl;
  const bg = lit ? [150, 200, 120] : [150, 165, 140];   // cristal verdoso; con luz, más vivo
  const show = opt.powered && r && r[8] && !r[2];
  // contraste: con Vop bajo apenas se ve; muy alto, el fondo también se oscurece
  const vop = r ? r[6] : 0;
  const ink = Math.max(0, Math.min(1, (vop - 15) / 30)), fog = Math.max(0, Math.min(0.8, (vop - 80) / 40));
  const ram = buf ? new Uint8Array(buf.buffer, buf.byteOffset + I2C.DATA, 504) : null;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let on = false;
    if (show) {
      const mode = r[3];
      const bit = (ram[(y >> 3) * 84 + x] >> (y & 7)) & 1;
      on = mode === 1 ? true : mode === 2 ? !!bit : mode === 3 ? !bit : false;
    }
    const a = show ? Math.max(fog, on ? ink : 0) : 0;
    const k = (y * W + x) * 4;
    d[k] = bg[0] * (1 - a) + 20 * a; d[k + 1] = bg[1] * (1 - a) + 30 * a; d[k + 2] = bg[2] * (1 - a) + 25 * a; d[k + 3] = 255;
  }
  blit(ctx, img);
}

// ---------------------------------------------------------------- OLED SSD1306 por SPI (7 pines)
export class SSD1306SpiDev extends SpiDev {
  constructor(env, cfg) { super(env, cfg); this.dev = new SSD1306Dev(cfg.buf, cfg.h || 64); }
  pins() { return [...super.pins(), this.cfg.dc].filter((p) => p != null); }
  hwReset() { this.dev.reset(); }
  byte(b, dc) { if (dc) this.dev.data(b); else this.dev.cmd(b); return 0; }
}

// ---------------------------------------------------------------- tinta electrónica (SSD1680)
// Módulos de 2,13" (122×250) y 2,9" (128×296), en blanco/negro o con rojo. RAM en bytes de 8
// píxeles por fila (bit 1 = blanco en la RAM negra, bit 1 = rojo en la RAM roja). Al refrescar
// (0x22 + 0x20) la imagen pasa a la «pantalla» y BUSY sube mientras dura (1,5 s completo,
// 0,4 s parcial). Tras 0x10 (dormir) no escucha hasta un reset por el pin RES.
export const EPD_MODELS = {
  1: { name: '2,9" B/N', w: 128, h: 296, red: false },
  2: { name: '2,13" B/N', w: 122, h: 250, red: false },
  3: { name: '2,9" B/N/R', w: 128, h: 296, red: true },
};
// cabecera: [0] modo de entrada de datos, [1..4] ventana X0 X1 (bytes) Y0 Y1, [5] X, [6] Y,
// [7] dormida, [8] ocupada hasta (ms, como entero), [9] refrescos, [10] iniciada, [11] modelo,
// [12] valor de 0x22, [13] 0x21 (opciones de RAM)
// RAM: negra en +64, roja en +64+EPD_RAM, lo que se ve: +64+2·EPD_RAM (negra) y +64+3·EPD_RAM (roja)
const EPD_RAM = 16 * 296;
const EPD_ARGS = { 0x01: 3, 0x03: 1, 0x04: 3, 0x0c: 5, 0x10: 1, 0x11: 1, 0x18: 1, 0x1a: 2, 0x21: 2, 0x22: 1, 0x2c: 1, 0x32: 153, 0x37: 10, 0x3c: 1, 0x3f: 1, 0x44: 2, 0x45: 4, 0x4e: 1, 0x4f: 2 };
export class EPDDev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.m = EPD_MODELS[cfg.model] || EPD_MODELS[1];
    this.r = hdr(cfg.fb);
    const o = cfg.fb.byteOffset + FB.DATA;
    this.bw = new Uint8Array(cfg.fb.buffer, o, EPD_RAM);
    this.red = new Uint8Array(cfg.fb.buffer, o + EPD_RAM, EPD_RAM);
    this.cmd = -1; this.args = [];
    if (!this.r[10] || this.r[11] !== cfg.model) {
      this.r.fill(0, 0, 15); this.r[10] = 1; this.r[11] = cfg.model;
      new Uint8Array(cfg.fb.buffer, o, EPD_RAM * 4).fill(0xff);   // blanco
      new Uint8Array(cfg.fb.buffer, o + EPD_RAM * 3, EPD_RAM).fill(0);
      this.soft();
    }
    this.busy(0);
  }
  pins() { return [...super.pins(), this.cfg.dc, this.cfg.busy].filter((p) => p != null); }
  soft() { const r = this.r; r[0] = 3; r[1] = 0; r[2] = 15; r[3] = 0; r[4] = this.m.h - 1; r[5] = 0; r[6] = 0; r[7] = 0; }
  now() { return this.env.now() / 1000; }
  busy(ms) {
    const b = this.cfg.busy;
    if (b == null) return;
    const t = this.env.now();
    if (ms > 0) {
      this.r[8] = Math.round(this.now() + ms) | 0;
      this.env.drive(b, 1, t);
      if (this.env.at) this.env.at(t + ms * 1000, () => { if (!this.dead) this.env.drive(b, 0, this.env.now()); });
    } else this.env.drive(b, 0, t);
  }
  poll() { if (this.r[8] && this.now() >= this.r[8]) { this.r[8] = 0; this.busy(0); } }
  hwReset() { this.r[7] = 0; this.cmd = -1; this.args = []; this.soft(); this.busy(0); }
  byte(b, dc) {
    this.poll();
    const r = this.r;
    if (!dc) {
      if (r[7] && b !== 0x12) return 0;   // dormida
      this.cmd = b; this.args = [];
      if (b === 0x12) { r[7] = 0; this.soft(); this.busy(10); }
      else if (b === 0x20) this.refresh();
      return 0;
    }
    if (r[7]) return 0;
    const c = this.cmd;
    if (c === 0x24 || c === 0x26) { this.ramByte(c === 0x26 ? this.red : this.bw, b); return 0; }
    const need = EPD_ARGS[c];
    if (!need) return 0;
    this.args.push(b);
    if (this.args.length < need) return 0;
    const a = this.args;
    if (c === 0x11) r[0] = a[0] & 7;
    else if (c === 0x44) { r[1] = a[0] & 0x3f; r[2] = a[1] & 0x3f; }
    else if (c === 0x45) { r[3] = a[0] | ((a[1] & 1) << 8); r[4] = a[2] | ((a[3] & 1) << 8); }
    else if (c === 0x4e) r[5] = a[0] & 0x3f;
    else if (c === 0x4f) r[6] = a[0] | ((a[1] & 1) << 8);
    else if (c === 0x22) r[12] = a[0];
    else if (c === 0x21) r[13] = a[0];
    else if (c === 0x10) { if (a[0] & 3) r[7] = 1; }
    this.cmd = -1; this.args = [];
    return 0;
  }
  ramByte(ram, b) {
    const r = this.r;
    const x = r[5], y = r[6];
    if (x < 16 && y < 296) ram[y * 16 + x] = b;
    const xinc = r[0] & 1, yinc = r[0] & 2;
    const stepX = () => { if (xinc) { if (++r[5] > r[2]) { r[5] = r[1]; return true; } } else if (--r[5] < r[2]) { r[5] = r[1]; return true; } return false; };
    const stepY = () => { if (yinc) { if (++r[6] > r[4]) { r[6] = r[3]; return true; } } else if (--r[6] < r[4]) { r[6] = r[3]; return true; } return false; };
    if (r[0] & 4) { if (stepY()) stepX(); } else if (stepX()) stepY();
  }
  refresh() {
    const r = this.r, base = this.cfg.fb.byteOffset + FB.DATA;
    const shownBw = new Uint8Array(this.cfg.fb.buffer, base + EPD_RAM * 2, EPD_RAM);
    const shownRed = new Uint8Array(this.cfg.fb.buffer, base + EPD_RAM * 3, EPD_RAM);
    shownBw.set(this.bw);
    // 0x21: bit 6/7 de cada RAM = ignorarla («bypass») o invertirla
    const redOpt = (r[13] >> 4) & 0x0f;
    if (this.m.red && !(redOpt & 4)) { shownRed.set(this.red); if (redOpt & 8) for (let i = 0; i < EPD_RAM; i++) shownRed[i] ^= 0xff; }
    else shownRed.fill(0);
    if ((r[13] >> 0) & 8) for (let i = 0; i < EPD_RAM; i++) shownBw[i] ^= 0xff;
    r[9]++;
    bump(r);
    const partial = (r[12] & 0x08) && !this.m.red;
    this.busy(this.m.red ? 4000 : partial ? 400 : 1500);
  }
}
export function drawEPD(ctx, fb, model, opt = {}) {
  const m = EPD_MODELS[model] || EPD_MODELS[1];
  const W = m.w, H = m.h;
  const img = new ImageData(W, H), d = img.data;
  const r = fb ? hdr(fb) : null;
  const ok = r && r[10] && r[11] === model;
  const base = fb ? fb.byteOffset + FB.DATA : 0;
  const bw = ok ? new Uint8Array(fb.buffer, base + EPD_RAM * 2, EPD_RAM) : null;
  const red = ok ? new Uint8Array(fb.buffer, base + EPD_RAM * 3, EPD_RAM) : null;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4;
    let c = [236, 234, 226];   // papel
    if (ok) {
      const i = y * 16 + (x >> 3), bit = 0x80 >> (x & 7);
      if (m.red && (red[i] & bit)) c = [200, 30, 30];
      else if (!(bw[i] & bit)) c = [25, 25, 28];
    }
    d[k] = c[0]; d[k + 1] = c[1]; d[k + 2] = c[2]; d[k + 3] = 255;
  }
  blit(ctx, img);
}

// ---------------------------------------------------------------- táctil resistivo XPT2046
// Cada orden (bit 7 = inicio) elige canal: X (0xD0), Y (0x90), Z1 (0xB0), Z2 (0xC0); el resultado
// de 12 bits sale en los dos bytes siguientes (MSB primero, desplazado 3 bits). T_IRQ (LOW con el
// dedo apoyado) lo pone el circuito (behaviors.js), así también dispara interrupciones.
// cfg.touch() = { x, y (0-1 sobre la pantalla vertical), down }
export class XPT2046Dev extends SpiDev {
  constructor(env, cfg) { super(env, cfg); this.q = []; }
  deselect() { this.q = []; }
  byte(b) {
    const out = this.q.length ? this.q.shift() : 0;
    if (b & 0x80) {
      const t = this.cfg.touch();
      const ch = (b >> 4) & 7;
      // valores en bruto típicos de un 2,8": X e Y van de ~200 a ~3900
      const raw = (f) => Math.round(200 + Math.max(0, Math.min(1, f)) * 3700);
      let v = 0;
      // como en XPT2046_Touchscreen: el canal 001 (0x91) es la X y el 101 (0xD1) la Y
      if (ch === 1) v = t.down ? raw(t.x) : 0;
      else if (ch === 5) v = t.down ? raw(t.y) : 0;
      else if (ch === 3) v = t.down ? 900 : 0;          // Z1
      else if (ch === 4) v = t.down ? 2900 : 4095;      // Z2: presión = Z1 + 4095 − Z2
      else if (ch === 2) v = 2000;                      // batería
      this.q = [(v >> 5) & 0x7f, (v << 3) & 0xff];
    }
    return out;
  }
}

// ---------------------------------------------------------------- LCD HD44780 en paralelo (4 bits)
// LiquidCrystal lcd(RS, E, D4, D5, D6, D7): en cada cambio de E se monta el mismo byte que daría
// la mochila PCF8574 (P0 RS, P2 E, P3 luz, P4-P7 D4-D7) y lo procesa LCDDev.
export class HD44780ParDev {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.lcd = new LCDDev(cfg.buf, cfg.cols || 16, cfg.rows || 2); this.last = -1; }
  pins() { return [this.cfg.en].filter((p) => p != null); }
  lvl(p) { if (p == null) return 0; const st = this.env.pinState(p); return st.out ? st.level : 0; }
  onPin() {
    const c = this.cfg;
    const e = this.lvl(c.en);
    if (e === this.last) return;
    this.last = e;
    const b = this.lvl(c.rs) | (e << 2) | 8 | (this.lvl(c.d4) << 4) | (this.lvl(c.d5) << 5) | (this.lvl(c.d6) << 6) | (this.lvl(c.d7) << 7);
    this.lcd.port(b);
  }
}
