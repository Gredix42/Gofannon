// Dispositivos que hablan con el micro con un protocolo de tiempos de microsegundos:
// HC-SR04 (eco), DHT11/DHT22 (bus de un hilo) y teclado matricial (barrido rápido).
// El solver del circuito va a ~60 fotogramas por segundo y no puede seguir estos
// tiempos, así que estos dispositivos viven junto al micro emulado:
//   · en el Uno/Nano (avr8js), con eventos de reloj exactos al ciclo;
//   · en las placas WebAssembly, en el host del worker, con una línea de tiempo.
//
// Interfaz que cada adaptador ofrece a los dispositivos (env):
//   now()                    tiempo en µs
//   pinState(pin)            { out: el micro lo controla como salida, level: 0|1 }
//   drive(pin, level, atUs)  el dispositivo pone el pin a 0/1 desde atUs; null = lo suelta
//
// Los pines son claves del adaptador ('D7' en el Uno, número de GPIO en las demás).

export class HCSR04 {
  // cfg: { trig, echo, cm(): distancia }
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.trigUp = null; this.busyUntil = 0; }
  pins() { return [this.cfg.trig]; }
  onPin(pin) {
    if (pin !== this.cfg.trig) return;
    const st = this.env.pinState(pin), t = this.env.now();
    if (st.out && st.level) { if (this.trigUp == null) this.trigUp = t; return; }
    if (this.trigUp == null) return;
    const w = t - this.trigUp;
    this.trigUp = null;
    if (w < 5 || t < this.busyUntil) return;           // pide un pulso de ≥10 µs (se toleran 5)
    const cm = this.cfg.cm();
    const dur = cm < 2 || cm > 400 ? 38000 : cm * 58.0;   // fuera de alcance: ~38 ms
    const start = t + 450;                                 // ráfaga de 8 ciclos a 40 kHz
    this.env.drive(this.cfg.echo, 1, start);
    this.env.drive(this.cfg.echo, null, start + dur);
    this.busyUntil = start + dur + 200;
  }
}

export class DHT {
  // cfg: { data, model: 11|22, temp(), hum() }
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.lowAt = null; this.busyUntil = 0; }
  pins() { return [this.cfg.data]; }
  bytes() {
    const t = this.cfg.temp(), h = this.cfg.hum();
    let b;
    if (this.cfg.model === 11) {
      const hi = Math.max(0, Math.min(99, Math.round(h))), ti = Math.max(0, Math.min(50, Math.round(t)));
      b = [hi, 0, ti, 0];
    } else {
      const hv = Math.round(Math.max(0, Math.min(100, h)) * 10);
      let tv = Math.round(Math.abs(t) * 10);
      if (t < 0) tv |= 0x8000;
      b = [hv >> 8, hv & 255, tv >> 8, tv & 255];
    }
    b.push((b[0] + b[1] + b[2] + b[3]) & 255);
    return b;
  }
  onPin(pin) {
    if (pin !== this.cfg.data) return;
    const st = this.env.pinState(pin), t = this.env.now();
    if (t < this.busyUntil) return;
    if (st.out && !st.level) { if (this.lowAt == null) this.lowAt = t; return; }
    if (this.lowAt == null) return;
    const w = t - this.lowAt;
    this.lowAt = null;
    // señal de inicio: DHT22 ≥ 1 ms (se aceptan 0,5), DHT11 ≥ 18 ms (se aceptan 0,8)
    if (w < (this.cfg.model === 11 ? 800 : 500)) return;
    let at = t + 30;
    const d = (lvl, us) => { this.env.drive(this.cfg.data, lvl, at); at += us; };
    d(0, 80); d(1, 80);
    for (const byte of this.bytes()) {
      for (let k = 7; k >= 0; k--) { d(0, 50); d(1, (byte >> k) & 1 ? 70 : 26); }
    }
    d(0, 50);
    this.env.drive(this.cfg.data, null, at);
    this.busyUntil = at + 100;
  }
}

export class KeypadMatrix {
  // cfg: { rows: [4 pines], cols: [4 pines], mask(): bits de teclas pulsadas (fila*4+col) }
  constructor(env, cfg) { this.env = env; this.cfg = cfg; }
  pins() { return [...this.cfg.rows, ...this.cfg.cols].filter((p) => p != null); }
  onPin() { this.refresh(); }
  // Cada pin de entrada del teclado ve LOW si una tecla pulsada lo une a una salida en LOW;
  // si no, HIGH (el barrido usa INPUT_PULLUP).
  refresh() {
    const { rows, cols } = this.cfg;
    const mask = this.cfg.mask();
    const now = this.env.now();
    const lowOut = (p) => { if (p == null) return false; const s = this.env.pinState(p); return s.out && !s.level; };
    const isIn = (p) => p != null && !this.env.pinState(p).out;
    for (let r = 0; r < rows.length; r++) {
      if (!isIn(rows[r])) continue;
      let low = false;
      for (let c = 0; c < cols.length; c++) if (mask & (1 << (r * 4 + c)) && lowOut(cols[c])) low = true;
      this.env.drive(rows[r], low ? 0 : 1, now);
    }
    for (let c = 0; c < cols.length; c++) {
      if (!isIn(cols[c])) continue;
      let low = false;
      for (let r = 0; r < rows.length; r++) if (mask & (1 << (r * 4 + c)) && lowOut(rows[r])) low = true;
      this.env.drive(cols[c], low ? 0 : 1, now);
    }
  }
}

// 74HC595: registro de desplazamiento (flanco de subida de SRCLK) y latch (RCLK).
// cfg: { ser, srclk, rclk, srclr, serFrom (otro 595 del que llega QH'), index, pub(index, latch, shift) }
export class SR595 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.sr = 0; this.latch = 0; this.lv = {}; this.qhBefore = 0; this.edgeT = -1; }
  pins() { return [this.cfg.ser, this.cfg.srclk, this.cfg.rclk, this.cfg.srclr].filter((p) => p != null); }
  qh() { return (this.sr >> 7) & 1; }
  onPin(pin) {
    const st = this.env.pinState(pin);
    const lvl = st.out ? st.level : 1;
    const prev = this.lv[pin] ?? lvl;
    this.lv[pin] = lvl;
    if (pin === this.cfg.srclr && !lvl) { this.sr = 0; this.publish(); }
    const rising = !prev && lvl;
    if (!rising) return;
    if (pin === this.cfg.srclk) {
      const t = this.env.now();
      let bit = 0;
      if (this.cfg.serFrom) { const src = this.cfg.serFrom(); bit = src ? (src.edgeT === t ? src.qhBefore : src.qh()) : 0; }
      else if (this.cfg.ser != null) { const s = this.env.pinState(this.cfg.ser); bit = s.out ? s.level : 0; }
      this.qhBefore = this.qh();
      this.edgeT = t;
      this.sr = ((this.sr << 1) | bit) & 0xff;
      this.publish();
    }
    if (pin === this.cfg.rclk) { this.latch = this.sr; this.publish(); }
  }
  publish() { this.cfg.pub?.(this.cfg.index, this.latch, this.sr); }
}

// 74HC165: SH/LD a LOW carga A-H (máscara que manda la página); con SH/LD a HIGH, cada
// subida de CLK (con CLK_INH a LOW) desplaza hacia QH metiendo SER (0). QH lo lee el micro.
export class SR165 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.sr = 0; this.lv = {}; }
  pins() { return [this.cfg.shld, this.cfg.clk, this.cfg.inh].filter((p) => p != null); }
  lvl(pin, def) { if (pin == null) return def; const st = this.env.pinState(pin); return st.out ? st.level : def; }
  onPin(pin) {
    const v = this.lvl(pin, 1), prev = this.lv[pin] ?? v;
    this.lv[pin] = v;
    if (!this.lvl(this.cfg.shld, 1)) this.sr = this.cfg.mask() & 0xff;
    else if (pin === this.cfg.clk && v && !prev && !this.lvl(this.cfg.inh, 0)) this.sr = (this.sr << 1) & 0xff;
    if (this.cfg.qh != null) this.env.drive(this.cfg.qh, (this.sr >> 7) & 1, this.env.now());
    this.cfg.pub?.(this.cfg.index, this.sr, 0);
  }
}

// DS18B20 (1-Wire): reset/presencia, ROM (READ/SKIP/MATCH/SEARCH), CONVERT T, lectura y
// escritura del scratchpad. Ranuras de escritura: bajo < 30 µs = 1. En las de lectura el
// sensor mantiene la línea en bajo 30 µs para mandar un 0. La conversión es instantánea.
export const crc8 = (bytes) => {
  let c = 0;
  for (let b of bytes) for (let i = 0; i < 8; i++) { const mix = (c ^ b) & 1; c >>= 1; if (mix) c ^= 0x8c; b >>= 1; }
  return c;
};
export class DS18B20 {
  constructor(env, cfg) {
    this.env = env; this.cfg = cfg; this.low = false; this.tFall = 0;
    const id = [0x28, 0xff, 0x64, 0x1e, 0x1d, 0x30 + (cfg.index & 15), 0x0a];
    this.rom = [...id, crc8(id)];
    this.sp = [0x50, 0x05, 0x4b, 0x46, 0x7f, 0xff, 0x0c, 0x10, 0];
    this.idle();
  }
  pins() { return [this.cfg.dq]; }
  idle() { this.state = 'idle'; this.inBits = 0; this.inByte = 0; this.out = []; this.buf = []; }
  queue(bytes) { for (const b of bytes) for (let i = 0; i < 8; i++) this.out.push((b >> i) & 1); }
  reading() { return this.state === 'send' || (this.state === 'search' && this.sStep < 2); }
  // Mientras dura la conversación el sensor fija la línea (1 = la pull-up, 0 = él tirando a
  // masa) y la suelta 2 ms después de la última actividad: así la lectura no depende de la
  // tensión que vio la página en el fotograma (que puede ser de un instante en bajo).
  onPin(pin) {
    const st = this.env.pinState(pin), t = this.env.now();
    const masterLow = st.out && st.level === 0;
    const drv = (lv, at) => this.env.drive(pin, lv, at);
    if (masterLow && !this.low) {
      this.low = true; this.tFall = t;
      this.readSlot = this.reading();   // se decide al empezar la ranura
      let bit = 1;
      if (this.state === 'send') bit = this.out.length ? this.out.shift() : 1;
      else if (this.state === 'search' && this.sStep < 2) { const b = (this.rom[this.sBit >> 3] >> (this.sBit & 7)) & 1; bit = this.sStep === 0 ? b : b ^ 1; this.sStep++; }
      drv(bit ? 1 : 0, t);
      if (!bit) { drv(1, t + 30); this.lowUntil = t + 30; }
      drv(null, t + 2000);
      return;
    }
    if (masterLow || !this.low) return;
    this.low = false;
    const d = t - this.tFall;
    if (t >= (this.lowUntil || 0)) { drv(1, t); drv(null, t + 2000); }
    if (d >= 400) {   // reset → pulso de presencia
      drv(1, t); drv(0, t + 30); drv(1, t + 150); drv(null, t + 2000);
      this.idle(); this.state = 'rom';
      return;
    }
    if (this.readSlot) return;
    if (this.state === 'search' && this.sStep === 2) {
      const b = (this.rom[this.sBit >> 3] >> (this.sBit & 7)) & 1, dir = d < 30 ? 1 : 0;
      if (dir !== b) { this.state = 'dead'; return; }
      this.sStep = 0;
      if (++this.sBit === 64) this.state = 'func';
      return;
    }
    if (this.state === 'dead' || this.state === 'idle') return;
    this.inByte |= (d < 30 ? 1 : 0) << this.inBits;
    if (++this.inBits === 8) { const b = this.inByte; this.inBits = 0; this.inByte = 0; this.onByte(b); }
  }
  onByte(b) {
    if (this.state === 'rom') {
      if (b === 0x33) { this.state = 'send'; this.queue(this.rom); this.after = 'func'; }
      else if (b === 0xcc) this.state = 'func';
      else if (b === 0x55) { this.state = 'match'; this.buf = []; }
      else if (b === 0xf0) { this.state = 'search'; this.sBit = 0; this.sStep = 0; }
      else this.state = 'dead';
    } else if (this.state === 'match') {
      this.buf.push(b);
      if (this.buf.length === 8) this.state = this.buf.every((x, i) => x === this.rom[i]) ? 'func' : 'dead';
    } else if (this.state === 'func') {
      if (b === 0x44) { this.convert(); this.state = 'send'; this.out = []; }
      else if (b === 0xbe) { this.sp[8] = crc8(this.sp.slice(0, 8)); this.state = 'send'; this.queue(this.sp); }
      else if (b === 0x4e) { this.state = 'wsp'; this.buf = []; }
      else if (b === 0xb4) { this.state = 'send'; this.out = []; }   // alimentación externa: 1
      else this.state = 'dead';
    } else if (this.state === 'wsp') {
      this.buf.push(b);
      this.sp[2 + this.buf.length - 1] = b;
      if (this.buf.length === 3) { this.sp[4] = (this.sp[4] & 0x60) | 0x1f; this.state = 'dead'; }
    }
  }
  convert() {
    const res = 9 + ((this.sp[4] >> 5) & 3);
    let raw = Math.round(Math.max(-55, Math.min(125, this.cfg.temp())) * 16);
    raw &= ~((1 << (12 - res)) - 1);
    this.sp[0] = raw & 255; this.sp[1] = (raw >> 8) & 255;
  }
}

// TM1637 (4 dígitos): protocolo de 2 hilos parecido a I2C sin dirección. START = DIO baja con
// CLK alto; bits LSB primero leídos en la subida de CLK; tras 8 bits el chip da ACK (DIO a 0
// durante el 9.º pulso). Comandos: 0x40/0x44 datos (auto-incremento/fijo), 0xC0+dir y datos,
// 0x80|0x08 encendido + brillo (0-7). Publica: a = dígitos 0-3, b = brillo | encendido << 3.
export class TM1637 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.ram = [0, 0, 0, 0, 0, 0]; this.ctl = 0; this.lv = { clk: 1, dio: 1 }; this.reset(); }
  reset() { this.active = false; this.bits = 0; this.byte = 0; this.nb = 0; this.cmd = 0x40; this.addr = 0; }
  pins() { return [this.cfg.clk, this.cfg.dio]; }
  lvl(p) { const st = this.env.pinState(p); return st.out ? st.level : 1; }   // con pull-up del módulo
  onPin() {
    const clk = this.lvl(this.cfg.clk), dio = this.lvl(this.cfg.dio), t = this.env.now();
    const pc = this.lv.clk, pd = this.lv.dio;
    this.lv = { clk, dio };
    // durante el ACK el chip ya tiene DIO en bajo: que el micro lo baje también no es un START
    if (!this.acked && clk && pc && pd && !dio) { this.reset(); this.active = true; return; }   // START
    if (!this.acked && clk && pc && !pd && dio) { this.active = false; return; }                 // STOP
    if (!this.active) return;
    if (clk && !pc) {                       // subida de CLK
      if (this.bits < 8) { this.byte |= dio << this.bits; this.bits++; }
      else { this.bits = 0; this.byte = 0; }   // 9.º pulso (ACK)
    } else if (!clk && pc && this.bits === 8 && !this.acked) {
      // bajada tras el 8.º bit: byte completo y el chip tira de DIO a 0 durante el ACK
      this.onByte(this.byte);
      this.env.drive(this.cfg.dio, 0, t); this.acked = true;
    } else if (!clk && pc && this.acked && this.bits === 0) {
      this.env.drive(this.cfg.dio, null, t); this.acked = false;
    }
  }
  onByte(b) {
    if (this.nb++ === 0) {
      if ((b & 0xc0) === 0x40) this.cmd = b;
      else if ((b & 0xc0) === 0xc0) this.addr = b & 7;
      else if ((b & 0xc0) === 0x80) this.ctl = b & 0x0f;
      this.publish();
      return;
    }
    if (this.addr < 6) this.ram[this.addr] = b;
    if (!(this.cmd & 4)) this.addr++;
    this.publish();
  }
  publish() { const r = this.ram; this.cfg.pub?.(this.cfg.index, r[0] | (r[1] << 8) | (r[2] << 16) | (r[3] << 24), this.ctl, r[4] | (r[5] << 8), 0); }
}

// MAX7219: registro de 16 bits (MSB primero) desplazado en la subida de CLK y aplicado en la
// subida de LOAD/CS. 0x01-0x08 filas, 0x09 decodificación BCD, 0x0A brillo, 0x0B límite de
// escaneo, 0x0C apagado, 0x0F test. Encadenables (cfg.count): DOUT = bit que sale por arriba.
// Publica: a = filas 0-3, b = filas 4-7, c = brillo | encendido<<4 | test<<5 | límite<<8 | decod<<12
export class MAX7219 {
  constructor(env, cfg) {
    this.env = env; this.cfg = cfg; this.n = cfg.count || 1;
    this.sr = new Array(this.n).fill(0);
    this.chips = Array.from({ length: this.n }, () => ({ rows: [0, 0, 0, 0, 0, 0, 0, 0], inten: 0, on: 0, test: 0, scan: 7, dec: 0 }));
    this.lv = {};
  }
  pins() { return [this.cfg.din, this.cfg.clk, this.cfg.cs].filter((p) => p != null); }
  lvl(p) { const st = this.env.pinState(p); return st.out ? st.level : 0; }
  onPin(pin) {
    const v = this.lvl(pin), prev = this.lv[pin] ?? v;
    this.lv[pin] = v;
    if (!v || prev) return;
    if (pin === this.cfg.clk) {
      // la palabra de cada chip pasa al siguiente por DOUT
      let carry = this.lvl(this.cfg.din);
      for (let i = 0; i < this.n; i++) { const out = (this.sr[i] >> 15) & 1; this.sr[i] = ((this.sr[i] << 1) | carry) & 0xffff; carry = out; }
    } else if (pin === this.cfg.cs) {
      this.sr.forEach((w, i) => this.apply(this.chips[i], w));
      this.publish();
    }
  }
  apply(c, w) {
    const reg = (w >> 8) & 15, d = w & 255;
    if (reg >= 1 && reg <= 8) c.rows[reg - 1] = d;
    else if (reg === 9) c.dec = d;
    else if (reg === 10) c.inten = d & 15;
    else if (reg === 11) c.scan = d & 7;
    else if (reg === 12) c.on = d & 1;
    else if (reg === 15) c.test = d & 1;
  }
  publish() {
    // todos los chips en la ranura (si la hay): 16 bytes por chip, el 0 = el más cercano a DIN
    if (this.cfg.buf) {
      const d = new Uint8Array(this.cfg.buf.buffer, this.cfg.buf.byteOffset + 64, 256);
      this.chips.forEach((c, i) => { d.set(c.rows, i * 16); d[i * 16 + 8] = c.inten; d[i * 16 + 9] = c.on; d[i * 16 + 10] = c.test; d[i * 16 + 11] = c.scan; d[i * 16 + 12] = c.dec; });
      const r = new Int32Array(this.cfg.buf.buffer, this.cfg.buf.byteOffset, 16);
      r[15] = (r[15] + 1) | 0;
    }
    // el chip más cercano al micro es el último de la cadena: publica el primero (el del módulo)
    const c = this.chips[this.n - 1], r = c.rows;
    this.cfg.pub?.(this.cfg.index, r[0] | (r[1] << 8) | (r[2] << 16) | (r[3] << 24), r[4] | (r[5] << 8) | (r[6] << 16) | (r[7] << 24),
      c.inten | (c.on << 4) | (c.test << 5) | (c.scan << 8) | (c.dec << 12), 0);
  }
}

// HX711: con SCK en bajo y una conversión lista, DOUT baja. Cada pulso de SCK saca un bit
// (24, MSB primero, complemento a 2) en la subida; 1-3 pulsos extra eligen ganancia/canal
// siguiente. SCK alto > 60 µs = apagado. El valor lo calcula la página (cfg.raw()).
export class HX711 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.n = 0; this.lv = 0; this.tUp = 0; this.word = 0; this.ready(); }
  pins() { return [this.cfg.sck]; }
  ready() { this.n = 0; this.word = this.cfg.raw() & 0xffffff; this.env.drive(this.cfg.dout, 0, this.env.now() + 1); }
  onPin() {
    const st = this.env.pinState(this.cfg.sck), v = st.out ? st.level : 0, t = this.env.now();
    if (v && !this.lv) {
      this.tUp = t; this.n++;
      const bit = this.n <= 24 ? (this.word >> (24 - this.n)) & 1 : 1;
      this.env.drive(this.cfg.dout, bit, t + 0.1);
      // mismo nivel 300 µs después: mantiene el reloj virtual de las placas wasm durante la
      // lectura (si no, una pausa del navegador parecería el «SCK alto > 60 µs» de apagado)
      this.env.drive(this.cfg.dout, bit, t + 300);
    }
    if (!v && this.lv) {
      if (t - this.tUp > 60) { this.n = 0; this.env.drive(this.cfg.dout, 1, t); }      // apagado
      else if (this.n >= 25) { this.n = 0; this.word = this.cfg.raw() & 0xffffff; this.env.drive(this.cfg.dout, 0, t + 100); }
    }
    this.lv = v;
  }
}

// MCP3008 (SPI, a nivel de byte): el bus SPI de la placa llama a spiByte() mientras CS está
// a LOW. Bit a bit: espera el bit de inicio, lee SGL/D2/D1/D0, un ciclo de muestreo, el bit
// nulo y saca los 10 bits del resultado (MSB primero). cfg.codes() = 8 lecturas (0-1023).
export class MCP3008 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.reset(); }
  pins() { return [this.cfg.cs]; }
  reset() { this.k = -1; this.conf = 0; this.val = 0; }
  selected() { const st = this.env.pinState(this.cfg.cs); return st.out && st.level === 0; }
  onPin() { if (!this.selected()) this.reset(); }
  spiByte(mosi) {
    let out = 0;
    for (let i = 7; i >= 0; i--) {
      const bin = (mosi >> i) & 1;
      let bout = 0;
      if (this.k < 0) { if (bin) this.k = 0; }
      else {
        this.k++;
        if (this.k <= 4) { this.conf = (this.conf << 1) | bin; if (this.k === 4) this.val = this.cfg.codes()[this.conf & 7] & 1023; }
        else if (this.k >= 7 && this.k <= 16) bout = (this.val >> (16 - this.k)) & 1;
      }
      out = (out << 1) | bout;
    }
    return out;
  }
}
// Módulo microSD: en las placas wasm SD.begin(cs) pregunta si hay un módulo con ese CS y el
// bus SPI cableado; los ficheros van a la tarjeta virtual del proyecto. No se emula el
// protocolo SPI de la tarjeta (en el Uno, SD.begin() fallará).
export class SDCardDev {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; }
  pins() { return [this.cfg.cs]; }
  selected() { const st = this.env.pinState(this.cfg.cs); return st.out && st.level === 0; }
  onPin() {}
  wired() { return this.cfg.sck != null && this.cfg.mosi != null && this.cfg.miso != null; }
  spiByte() { return 0xff; }
}
// Tarjeta microSD a nivel de protocolo SPI (para el Uno, que usa la librería SD real): órdenes
// CMD0/8/9/10/12/13/16/17/18/24/25/55/58/59 y ACMD23/41, tarjeta SDHC (direcciones por bloque)
// sobre una imagen FAT16 en memoria (cfg.disk.img). Las escrituras avisan con cfg.disk.onWrite()
// para que la página guarde los ficheros en el servidor. Sin imagen, la tarjeta no contesta.
export class SDSpiCard {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.out = []; this.cmd = []; this.idle = true; this.app = false; this.st = 'cmd'; this.rdBlock = -1; }
  pins() { return [this.cfg.cs]; }
  selected() { const st = this.env.pinState(this.cfg.cs); return st.out && st.level === 0; }
  onPin() { if (!this.selected()) { this.cmd = []; this.out = []; } }
  wired() { return this.cfg.sck != null && this.cfg.mosi != null && this.cfg.miso != null; }
  get img() { return this.cfg.disk?.img; }
  blocks() { return this.img ? this.img.length >> 9 : 0; }
  block(n) { return this.img.subarray(n * 512, n * 512 + 512); }
  dataPacket(bytes) { this.out.push(0xff, 0xfe, ...bytes, 0xff, 0xff); }
  csd() {
    const c = (this.blocks() >> 10) - 1;   // C_SIZE: bloques de 512 KB − 1
    return [0x40, 0x0e, 0x00, 0x32, 0x5b, 0x59, 0x00, (c >> 16) & 0x3f, (c >> 8) & 255, c & 255, 0x7f, 0x80, 0x0a, 0x40, 0x00, 0x01];
  }
  command(c, arg) {
    const r1 = () => (this.idle ? 0x01 : 0x00);
    const app = this.app;
    this.app = false;
    this.out = [0xff];
    if (app && c === 41) { this.idle = false; this.out.push(0x00); return; }
    if (app && (c === 23 || c === 13 || c === 51)) { this.out.push(r1()); if (c === 13) this.out.push(0x00); return; }
    switch (c) {
      case 0: this.idle = true; this.st = 'cmd'; this.out.push(0x01); return;
      case 8: this.out.push(r1(), 0x00, 0x00, 0x01, arg & 255); return;
      case 55: this.app = true; this.out.push(r1()); return;
      case 58: this.out.push(r1(), 0xc0, 0xff, 0x80, 0x00); return;      // OCR: listo, CCS = SDHC
      case 59: case 16: this.out.push(r1()); return;
      case 9: this.out.push(0x00); this.dataPacket(this.csd()); return;
      case 10: this.out.push(0x00); this.dataPacket([0x03, 0x53, 0x44, 0x53, 0x49, 0x4d, 0x55, 0x4c, 0x10, 0x12, 0x34, 0x56, 0x78, 0x01, 0x6a, 0x01]); return;
      case 13: this.out.push(0x00, 0x00); return;
      case 12: this.st = 'cmd'; this.out.push(0xff, 0x00, 0x00, 0xff); return;
      case 17: case 18:
        if (arg >= this.blocks()) { this.out.push(0x20); return; }
        this.out.push(0x00); this.dataPacket(this.block(arg));
        if (c === 18) { this.st = 'rmulti'; this.rdBlock = arg + 1; }
        return;
      case 24: case 25:
        if (arg >= this.blocks()) { this.out.push(0x20); return; }
        this.out.push(0x00); this.st = c === 24 ? 'wtoken' : 'wmulti'; this.wrBlock = arg; return;
      case 32: case 33: case 38: this.out.push(0x00, 0x00, 0x00, 0xff); return;
      default: this.out.push(r1() | 0x04);   // orden no admitida
    }
  }
  spiByte(b) {
    if (!this.img || !this.wired()) return 0xff;   // sin tarjeta (imagen aún no cargada) o SPI mal cableado
    let ret = this.out.length ? this.out.shift() : 0xff;
    // lectura de varios bloques: cuando se acaba uno, va el siguiente (hasta CMD12)
    if (this.st === 'rmulti' && !this.out.length && (b & 0xc0) !== 0x40) {
      if (this.rdBlock < this.blocks()) { this.dataPacket(this.block(this.rdBlock++)); }
    }
    if (this.st === 'wtoken' || this.st === 'wmulti') {
      if (b === 0xfe || (this.st === 'wmulti' && b === 0xfc)) { this.wbuf = []; this.wst = this.st; this.st = 'wdata'; return ret; }
      if (this.st === 'wmulti' && b === 0xfd) { this.st = 'cmd'; this.out.push(0x00, 0x00, 0xff); return ret; }
      if ((b & 0xc0) === 0x40 && this.cmd.length === 0 && b !== 0xff) this.st = 'cmd';
      else return ret;
    }
    if (this.st === 'wdata') {
      this.wbuf.push(b);
      if (this.wbuf.length === 514) {
        this.img.set(this.wbuf.slice(0, 512), this.wrBlock * 512);
        this.cfg.disk.onWrite?.(this.wrBlock);
        this.out.push(0x05, 0x00, 0x00, 0xff);    // dato aceptado + ocupado un momento
        if (this.wst === 'wmulti') { this.wrBlock++; this.st = 'wmulti'; } else this.st = 'cmd';
      }
      return ret;
    }
    if (this.cmd.length || ((b & 0xc0) === 0x40)) {
      this.cmd.push(b);
      if (this.cmd.length === 6) {
        const [c0, a, bb, cc, d] = this.cmd;
        this.cmd = [];
        if (this.st === 'rmulti' && (c0 & 0x3f) !== 12) return ret;
        this.command(c0 & 0x3f, ((a << 24) | (bb << 16) | (cc << 8) | d) >>> 0);
      }
    }
    return ret;
  }
}
// Receptor IR VS1838B con un mando NEC. La página sube un contador cada vez que se pulsa una
// tecla del mando (mask = contador << 16 | dirección << 8 | orden; hum = 1 mientras se mantiene).
// El receptor pone la trama en su salida (activa a nivel bajo): 9 ms abajo, 4,5 ms arriba,
// 32 bits LSB primero (562 µs abajo + 562 µs arriba = 0, + 1687 µs arriba = 1) y un pulso final;
// mientras se mantiene la tecla, repeticiones (9 ms + 2,25 ms) cada 108 ms. Las tramas
// terminadas también quedan en una cola que lee la cabecera IRremote de las placas wasm.
export class IRRx {
  constructor(env, cfg) {
    this.env = env; this.cfg = cfg; this.seq = null; this.busyUntil = 0; this.nextRepeat = 0; this.frames = [];
    if (env.at) { const loop = () => { if (this.dead) return; this.poll(this.env.now()); this.env.at(this.env.now() + 2000, loop); }; env.at(env.now() + 1000, loop); }
  }
  pins() { return [this.cfg.out]; }
  onPin() {}
  poll(t) {
    const p = this.cfg.p(), m = p.mask >>> 0;
    const seq = m >>> 16, addr = (m >> 8) & 255, cmd = m & 255, held = (p.hum ?? 0) > 0;
    if (this.seq === null) { this.seq = seq; return; }      // lo que ya estaba pulsado al arrancar no cuenta
    if (seq !== this.seq && t >= this.busyUntil) {
      this.seq = seq;
      this.frame(t + 300, addr, cmd);
      return;
    }
    if (!held) { this.nextRepeat = 0; return; }
    if (this.nextRepeat && t >= this.nextRepeat - 1000 && t >= this.busyUntil) this.repeat(this.nextRepeat > t ? this.nextRepeat : t + 300);
  }
  frame(t0, addr, cmd) {
    const out = this.cfg.out, d = this.env.drive;
    const raw = (addr | ((~addr & 255) << 8) | (cmd << 16) | ((~cmd & 255) << 24)) >>> 0;
    let t = t0;
    d(out, 0, t); t += 9000; d(out, 1, t); t += 4500;
    for (let k = 0; k < 32; k++) { d(out, 0, t); t += 562; d(out, 1, t); t += (raw >>> k) & 1 ? 1687 : 562; }
    d(out, 0, t); t += 562; d(out, null, t);
    this.frames.push({ end: t, addr, cmd, raw, rep: 0 });
    if (this.frames.length > 8) this.frames.shift();
    this.busyUntil = t + 2000; this.nextRepeat = t0 + 108000; this.last = { addr, cmd, raw };
  }
  repeat(t0) {
    const out = this.cfg.out, d = this.env.drive;
    let t = t0;
    d(out, 0, t); t += 9000; d(out, 1, t); t += 2250; d(out, 0, t); t += 562; d(out, null, t);
    if (this.last) this.frames.push({ end: t, ...this.last, rep: 1 });
    if (this.frames.length > 8) this.frames.shift();
    this.busyUntil = t + 2000; this.nextRepeat = t0 + 108000;
  }
  // siguiente trama ya recibida entera (para la cabecera IRremote de las placas wasm)
  take(now) {
    this.poll(now);
    if (this.frames.length && this.frames[0].end <= now) return this.frames.shift();
    return null;
  }
}

// CRC_A de ISO 14443-3 (el que calcula el RC522): [byte bajo, byte alto]
export function crcA(data) {
  let crc = 0x6363;
  for (const b of data) {
    let ch = (b ^ (crc & 0xff)) & 0xff;
    ch = (ch ^ (ch << 4)) & 0xff;
    crc = ((crc >> 8) ^ (ch << 8) ^ (ch << 3) ^ (ch >> 4)) & 0xffff;
  }
  return [crc & 0xff, crc >> 8];
}
// MFRC522 (lector RFID, SPI): registros, FIFO, CalcCRC, Transceive y MFAuthent con una tarjeta
// MIFARE Classic 1K virtual. La memoria de la tarjeta (64 bloques de 16 bytes) vive en la ranura
// del dispositivo (cabecera de 16 enteros + 1024 bytes): la página la carga de las Propiedades
// del lector (una por tarjeta) y la guarda cuando el micro escribe un bloque.
// Cabecera: [0] nº de carga (la página lo sube al cambiar de tarjeta), [1] nº de escrituras.
// Igual que el chip real, el cifrado Crypto1 es transparente para el micro: tras MFAuthent con
// la clave correcta del sector (A o B, sacadas del bloque tráiler) se puede leer y escribir en
// ese sector; con una clave mala la tarjeta no contesta (timeout) y vuelve al estado de reposo.
export class MFRC522 {
  constructor(env, cfg) {
    this.env = env; this.cfg = cfg; this.reset(); this.cardState = 'idle'; this.lastUid = ''; this.authSector = -1; this.pendWrite = -1;
    this.hdr = cfg.buf ? new Int32Array(cfg.buf.buffer, cfg.buf.byteOffset, 16) : new Int32Array(16);
    this.mem = cfg.buf ? new Uint8Array(cfg.buf.buffer, cfg.buf.byteOffset + 64, 1024) : rc522DefaultMem(cfg.card() || [0, 0, 0, 0]);
    this.loadSeq = Atomics.load(this.hdr, 0);
  }
  reset() { this.reg = new Uint8Array(64); this.reg[0x37] = 0x92; this.reg[0x01] = 0x20; this.fifo = []; this.expect = true; }
  pins() { return [this.cfg.cs]; }
  selected() { const st = this.env.pinState(this.cfg.cs); return st.out && st.level === 0; }
  onPin() { if (!this.selected()) this.expect = true; }
  readReg(a) {
    if (a === 0x09) return this.fifo.length ? this.fifo.shift() : 0;
    if (a === 0x0a) return this.fifo.length;
    if (a === 0x01) return this.reg[1] & ~0x10;   // PowerDown ya a 0
    return this.reg[a];
  }
  writeReg(a, v) {
    if (a === 0x09) { if (this.fifo.length < 64) this.fifo.push(v); return; }
    if (a === 0x0a) { if (v & 0x80) this.fifo = []; return; }
    if (a === 0x04 || a === 0x05) { if (v & 0x80) this.reg[a] |= v & 0x7f; else this.reg[a] &= ~v; return; }
    if (a === 0x01) {
      const cmd = v & 0x0f;
      this.reg[1] = v & 0x3f;
      if (cmd === 0x0f) { const ver = this.reg[0x37]; this.reset(); this.reg[0x37] = ver; this.authSector = -1; return; }
      if (cmd === 0x03) { const [l, h] = crcA(this.fifo); this.reg[0x22] = l; this.reg[0x21] = h; this.reg[0x05] |= 0x04; this.reg[1] &= 0xf0; }
      if (cmd === 0x0e) this.mfAuthent();
      return;
    }
    if (a === 0x08) { this.reg[8] = v; if (!(v & 0x08)) this.authSector = -1; return; }   // StopCrypto1
    this.reg[a] = v;
    if (a === 0x0d && (v & 0x80) && (this.reg[1] & 0x0f) === 0x0c) this.transceive();
  }
  // tarjeta presente (y si la página ha cargado otra memoria, se empieza de cero)
  card() {
    const uid = this.cfg.card();
    const key = uid ? uid.join(',') : '';
    const seq = Atomics.load(this.hdr, 0);
    if (key !== this.lastUid || seq !== this.loadSeq) { this.cardState = 'idle'; this.lastUid = key; this.loadSeq = seq; this.authSector = -1; this.reg[8] &= ~0x08; }
    return uid;
  }
  done(resp, bits = 0) {
    this.reg[0x06] = 0; this.reg[0x0c] = (this.reg[0x0c] & ~0x07) | bits;
    if (resp) { this.fifo = resp; this.reg[0x04] |= 0x30; }
    else this.reg[0x04] |= 0x01;   // sin respuesta: salta el temporizador
    this.reg[1] &= 0xf0;
    this.reg[0x0d] &= 0x7f;
  }
  mfAuthent() {
    const tx = this.fifo.slice();
    this.fifo = [];
    const uid = this.card();
    const blk = tx[1] ?? 0, sector = blk >> 2;
    let ok = false;
    if (uid && this.cardState === 'active' && tx.length >= 12 && blk < 64 && uid.every((b, i) => b === tx[8 + i])) {
      const t = (sector * 4 + 3) * 16;
      const key = tx[0] === 0x61 ? this.mem.subarray(t + 10, t + 16) : this.mem.subarray(t, t + 6);
      ok = (tx[0] === 0x60 || tx[0] === 0x61) && key.every((b, i) => b === tx[2 + i]);
    }
    this.reg[0x06] = 0;
    this.reg[1] &= 0xf0;
    if (ok) { this.authSector = sector; this.reg[0x08] |= 0x08; this.reg[0x04] |= 0x10; }
    else { this.authSector = -1; this.reg[0x08] &= ~0x08; this.cardState = 'idle'; this.reg[0x04] |= 0x01; }
  }
  transceive() {
    const tx = this.fifo.slice();
    this.fifo = [];
    const uid = this.card();
    const crypto = (this.reg[0x08] & 0x08) && this.authSector >= 0;
    if (!uid) return this.done(null);
    const c = tx[0];
    // segunda fase de una escritura: 16 bytes + CRC
    if (this.pendWrite >= 0 && crypto && this.cardState === 'active') {
      const blk = this.pendWrite;
      this.pendWrite = -1;
      if (tx.length === 18) {
        this.mem.set(tx.slice(0, 16), blk * 16);
        Atomics.add(this.hdr, 1, 1);
        return this.done([0x0a], 4);
      }
      return this.done([0x04], 4);
    }
    this.pendWrite = -1;
    if ((c === 0x26 || c === 0x52) && tx.length === 1) {
      if (this.cardState !== 'halt' || c === 0x52) { this.cardState = 'ready'; this.authSector = -1; this.reg[8] &= ~0x08; return this.done([0x04, 0x00]); }
      return this.done(null);
    }
    if (c === 0x93 && tx[1] === 0x20 && this.cardState === 'ready') return this.done([...uid, uid[0] ^ uid[1] ^ uid[2] ^ uid[3]]);
    if (c === 0x93 && tx[1] === 0x70 && tx.length >= 7 && this.cardState === 'ready' && uid.every((b, i) => b === tx[2 + i])) {
      this.cardState = 'active';
      return this.done([0x08, ...crcA([0x08])]);
    }
    if (c === 0x50 && tx[1] === 0x00) { this.cardState = 'halt'; this.authSector = -1; return this.done(null); }
    if (this.cardState !== 'active') return this.done(null);
    if (c === 0x30 && tx.length >= 2) {              // READ: 16 bytes + CRC
      const blk = tx[1];
      if (!crypto || blk >= 64 || blk >> 2 !== this.authSector) return this.done([0x04], 4);
      const d = [...this.mem.subarray(blk * 16, blk * 16 + 16)];
      if (blk % 4 === 3) d.fill(0, 0, 6);            // la clave A nunca se puede leer
      return this.done([...d, ...crcA(d)]);
    }
    if (c === 0xa0 && tx.length >= 2) {              // WRITE (fase 1): ACK de 4 bits
      const blk = tx[1];
      if (!crypto || blk === 0 || blk >= 64 || blk >> 2 !== this.authSector) return this.done([0x04], 4);
      this.pendWrite = blk;
      return this.done([0x0a], 4);
    }
    return this.done(null);
  }
  spiByte(b) {
    if (this.expect) {
      this.expect = false;
      this.rd = !!(b & 0x80);
      this.addr = (b >> 1) & 0x3f;
      if (this.rd) this.pend = this.readReg(this.addr);
      return 0;
    }
    if (this.rd) {
      const out = this.pend;
      if (b & 0x80) { this.addr = (b >> 1) & 0x3f; this.pend = this.readReg(this.addr); }
      return out;
    }
    this.writeReg(this.addr, b);
    return 0;
  }
}
// memoria de fábrica de una MIFARE Classic 1K: bloque 0 con el UID, BCC, SAK y ATQA; tráileres
// con clave A = clave B = FF FF FF FF FF FF y bits de acceso FF 07 80 69. `keys` cambia la clave
// A de algunos sectores ({sector: [6 bytes]}) para simular tarjetas ya formateadas.
export function rc522DefaultMem(uid, keys = {}) {
  const m = new Uint8Array(1024);
  m.set([...uid, uid[0] ^ uid[1] ^ uid[2] ^ uid[3], 0x08, 0x04, 0x00, 0x62, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69], 0);
  for (let s = 0; s < 16; s++) {
    const t = (s * 4 + 3) * 16;
    m.set(keys[s] || [0xff, 0xff, 0xff, 0xff, 0xff, 0xff], t);
    m.set([0xff, 0x07, 0x80, 0x69], t + 6);
    m.set([0xff, 0xff, 0xff, 0xff, 0xff, 0xff], t + 10);
  }
  return m;
}
// bus SPI: el dispositivo con CS a LOW contesta; sin ninguno, MISO queda alto (0xFF)
export function spiTransfer(devices, b) {
  for (const d of devices) if (d.spiByte && d.selected()) return d.spiByte(b) & 0xff;
  return 0xff;
}

// ---------------------------------------------------------------- UART hacia módulos
// Base de los módulos serie (GPS, HC-05). cfg.tx = pin del micro que recibe (RX del micro),
// cfg.rx = pin del micro que transmite. Dos modos:
//  - «tirar» (placas wasm): el host pregunta avail()/read() y entrega lo que escribe el micro
//    con receive();
//  - «empujar» (Uno): env.uartPush() programa cada byte (USART en D0 o forma de onda bit a bit
//    para SoftwareSerial) y la línea TX del micro se decodifica por flancos.
export class UartDev {
  constructor(env, cfg) {
    this.env = env; this.cfg = cfg; this.q = []; this.bitT = 1e6 / (cfg.baud || 9600); this.tNext = 0;
    this.r = cfg.buf ? new Int32Array(cfg.buf.buffer, cfg.buf.byteOffset, 16) : new Int32Array(16);
    this.f = cfg.buf ? new Float32Array(cfg.buf.buffer, cfg.buf.byteOffset + 16, 10) : new Float32Array(10);
    this.data = cfg.buf ? new Uint8Array(cfg.buf.buffer, cfg.buf.byteOffset + 64, 1024) : new Uint8Array(1024);
    this.edges = null;
    if (env.at) { const loop = () => { if (this.dead) return; this.tick(this.env.now()); this.env.at(this.env.now() + 10000, loop); }; env.at(env.now() + 1000, loop); }
  }
  pins() { return [this.cfg.rx].filter((p) => p != null); }
  send(bytes) {
    let t = Math.max(this.env.now(), this.tNext);
    for (const b of bytes) {
      if (this.env.uartPush) this.env.uartPush(this, this.cfg.tx, b, t);
      else this.q.push([t, b]);
      t += 10 * this.bitT;
    }
    this.tNext = t;
  }
  avail(now) { this.tick(now); let n = 0; for (const [t] of this.q) { if (t <= now) n++; else break; } return n; }
  read(now) { if (!this.avail(now)) return -1; return this.q.shift()[1]; }
  peek(now) { return this.avail(now) ? this.q[0][1] : -1; }
  tick() {}
  receive() {}
  // TX del micro por software (Uno con SoftwareSerial): decodificación por flancos
  onPin(pin) {
    if (pin !== this.cfg.rx || !this.env.at) return;
    const st = this.env.pinState(pin), lv = st.out ? st.level : 1, t = this.env.now();
    if (!this.edges) {
      if (lv) return;
      this.edges = [[t, 0]];
      this.env.at(t + 9.5 * this.bitT, () => {
        const e = this.edges, t0 = e[0][0];
        this.edges = null;
        const at = (x) => { let v = 1; for (const [te, l] of e) { if (te <= x) v = l; else break; } return v; };
        let b = 0;
        for (let k = 0; k < 8; k++) b |= at(t0 + (1.5 + k) * this.bitT) << k;
        this.receive([b]);
      });
    } else this.edges.push([t, lv]);
  }
}

// GPS NEO-6M: cada segundo manda $GPRMC y $GPGGA con la posición de Propiedades
// (f[0] lat, f[1] lon, f[2] fix 0/1, f[3] satélites, f[4] altitud m, f[5] velocidad km/h).
const nmeaSum = (body) => { let c = 0; for (const ch of body) c ^= ch.charCodeAt(0); return c.toString(16).toUpperCase().padStart(2, '0'); };
export function nmeaSentences(o, date = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0');
  const hms = `${p2(date.getUTCHours())}${p2(date.getUTCMinutes())}${p2(date.getUTCSeconds())}.00`;
  const dmy = `${p2(date.getUTCDate())}${p2(date.getUTCMonth() + 1)}${p2(date.getUTCFullYear() % 100)}`;
  const coord = (v, degDigits) => { const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; return `${String(d).padStart(degDigits, '0')}${m.toFixed(5).padStart(8, '0')}`; };
  const fix = o.fix ? 1 : 0;
  const lat = fix ? `${coord(o.lat, 2)},${o.lat >= 0 ? 'N' : 'S'}` : ',';
  const lon = fix ? `${coord(o.lon, 3)},${o.lon >= 0 ? 'E' : 'W'}` : ',';
  const knots = (o.kmh || 0) / 1.852;
  const rmc = `GPRMC,${hms},${fix ? 'A' : 'V'},${lat},${lon},${fix ? knots.toFixed(3) : ''},${fix ? '0.00' : ''},${dmy},,,${fix ? 'A' : 'N'}`;
  const gga = `GPGGA,${hms},${lat},${lon},${fix},${p2(fix ? o.sats || 0 : 0)},${fix ? '1.01' : '99.99'},${fix ? (o.alt || 0).toFixed(1) : ''},${fix ? 'M' : ''},${fix ? '51.0' : ''},${fix ? 'M' : ''},,`;
  return `$${rmc}*${nmeaSum(rmc)}\r\n$${gga}*${nmeaSum(gga)}\r\n`;
}
export class GPSDev extends UartDev {
  tick(now) {
    if (now < (this.nextT || 0)) return;
    this.nextT = Math.floor(now / 1e6) * 1e6 + 1e6;
    const f = this.f;
    const txt = nmeaSentences({ lat: f[0], lon: f[1], fix: f[2] > 0.5, sats: Math.round(f[3]), alt: f[4], kmh: f[5] });
    this.send([...txt].map((ch) => ch.charCodeAt(0)));
  }
}

// HC-05: puente transparente con «el móvil» de la página. Ranura: [0..255] lo que manda el
// móvil (r[5] = bytes escritos por la página, r[6] = leídos), [256..767] lo que manda el micro
// (r[7] = bytes escritos).
export class HC05Dev extends UartDev {
  tick() {
    const r = this.r;
    const bytes = [];
    while (r[6] < r[5]) { bytes.push(this.data[r[6] & 255]); r[6]++; }
    if (bytes.length) this.send(bytes);
  }
  receive(bytes) { for (const b of bytes) { this.data[256 + (this.r[7] & 511)] = b; this.r[7]++; } }
}

// Motor paso a paso con driver ULN2003: cuenta medios pasos según el patrón de IN1-IN4
const HALF = [0b1000, 0b1100, 0b0100, 0b0110, 0b0010, 0b0011, 0b0001, 0b1001];
export class Stepper {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.steps = 0; this.phase = -1; }
  pins() { return this.cfg.ins.filter((p) => p != null); }
  onPin() {
    let pat = 0;
    this.cfg.ins.forEach((p, k) => { if (p != null) { const s = this.env.pinState(p); if (s.out && s.level) pat |= 8 >> k; } });
    const ph = HALF.indexOf(pat);
    if (ph < 0) return;
    if (this.phase >= 0) {
      let d = (ph - this.phase + 8) % 8;
      if (d > 4) d -= 8;
      if (d === 4) d = 0;            // salto ambiguo: el motor no sabe hacia dónde ir
      this.steps += d;
    }
    this.phase = ph;
    this.cfg.pub?.(this.cfg.index, this.steps, pat);
  }
}

// Tira WS2812B: decodifica la línea de datos (pulso alto > 0,62 µs = 1; bajo > 50 µs =
// fin de trama) y va guardando los bytes en cfg.buf, en el orden del cable (GRB).
// Lo usa el Uno (avr8js); en las placas WebAssembly show() entrega los bytes directamente.
export class WS2812 {
  constructor(env, cfg) { this.env = env; this.cfg = cfg; this.high = false; this.tRise = 0; this.tFall = -1e9; this.pos = 0; }
  pins() { return [this.cfg.din]; }
  onPin(pin) {
    const st = this.env.pinState(pin), t = this.env.now();
    const lv = st.out && st.level === 1;
    if (lv && !this.high) {
      if (t - this.tFall > 50) this.pos = 0;
      this.tRise = t;
      this.high = true;
    } else if (!lv && this.high) {
      this.high = false;
      this.tFall = t;
      const buf = this.cfg.buf, i = this.pos >> 3, m = 0x80 >> (this.pos & 7);
      if (i < buf.length) { if (t - this.tRise > 0.62) buf[i] |= m; else buf[i] &= ~m; }
      this.pos++;
      if (!(this.pos & 7)) this.cfg.gen.v++;
    }
  }
}

import { TFTDev, EPDDev, PCD8544Dev, SSD1306SpiDev, HD44780ParDev, XPT2046Dev } from './dispdev.js';

// Crea los dispositivos a partir de su descripción (la calcula la página con la netlist):
//   { type: 'hcsr04'|'dht'|'keypad', pins: {...}, params: () => ({cm, temp, hum, mask, model}) }
export function makeDevices(env, list, pub) {
  const out = [];
  const byIndex = new Map();
  for (const [index, d] of list.entries()) {
    const p = d.params;
    const mk = DEVICE_MAKERS[d.type];
    if (mk) { const dev = mk(env, d, p, index, pub); if (dev) out.push(dev); continue; }
    if (d.type === 'sr595') {
      const dev = new SR595(env, { ...d.pins, index, pub, serFrom: d.serFrom != null ? () => byIndex.get(d.serFrom) : null });
      byIndex.set(index, dev);
      out.push(dev);
      continue;
    }
    if (d.type === 'stepper') { out.push(new Stepper(env, { ins: d.pins.ins, index, pub })); continue; }
    if (d.type === 'gps' || d.type === 'hc05') {
      if (d.pins.tx != null || d.pins.rx != null) out.push(new (d.type === 'gps' ? GPSDev : HC05Dev)(env, { ...d.pins, baud: d.baud || 9600, buf: d.buf }));
      continue;
    }
    if (d.type === 'tft') { if (d.fbuf) out.push(new TFTDev(env, { ...d.pins, model: d.model || 1, fb: d.fbuf })); continue; }
    if (d.type === 'epd') { if (d.fbuf) out.push(new EPDDev(env, { ...d.pins, model: d.model || 1, fb: d.fbuf })); continue; }
    if (d.type === 'pcd8544') { if (d.buf) out.push(new PCD8544Dev(env, { ...d.pins, buf: d.buf })); continue; }
    if (d.type === 'ssd1306s') { if (d.buf) out.push(new SSD1306SpiDev(env, { ...d.pins, buf: d.buf, h: d.h || 64 })); continue; }
    if (d.type === 'lcdpar') { if (d.buf && d.pins.en != null) out.push(new HD44780ParDev(env, { ...d.pins, buf: d.buf, cols: d.cols || 16, rows: d.rows || 2 })); continue; }
    if (d.type === 'xpt2046') {
      if (d.pins.cs != null) out.push(new XPT2046Dev(env, { ...d.pins, touch: () => { const m = p().mask >>> 0; return { x: (m & 4095) / 4095, y: ((m >>> 12) & 4095) / 4095, down: !!(m & (1 << 24)) }; } }));
      continue;
    }
    if (d.type === 'ir') { if (d.pins.out != null) out.push(new IRRx(env, { out: d.pins.out, p })); continue; }
    if (d.type === 'rc522') { if (d.pins.cs != null) out.push(new MFRC522(env, { ...d.pins, buf: d.buf, card: () => { const m = p().mask >>> 0; return p().hum > 0 ? [m >>> 24, (m >>> 16) & 255, (m >>> 8) & 255, m & 255] : null; } })); continue; }
    if (d.type === 'sdcard') { if (d.pins.cs != null) out.push(d.disk ? new SDSpiCard(env, { ...d.pins, disk: d.disk }) : new SDCardDev(env, { ...d.pins })); continue; }
    if (d.type === 'mcp3008') { if (d.pins.cs != null && d.pins.sck != null && d.pins.miso != null) out.push(new MCP3008(env, { ...d.pins, codes: () => p().codes || [] })); continue; }
    if (d.type === 'tm1637') { if (d.pins.clk != null && d.pins.dio != null) out.push(new TM1637(env, { ...d.pins, index, pub })); continue; }
    if (d.type === 'max7219') { if (d.pins.din != null && d.pins.clk != null && d.pins.cs != null) out.push(new MAX7219(env, { ...d.pins, count: d.model || 1, index, pub, buf: d.buf })); continue; }
    if (d.type === 'hx711') { if (d.pins.sck != null && d.pins.dout != null) out.push(new HX711(env, { ...d.pins, raw: () => p().mask })); continue; }
    if (d.type === 'ds18b20') { if (d.pins.dq != null) out.push(new DS18B20(env, { dq: d.pins.dq, index, temp: () => p().temp })); continue; }
    if (d.type === 'sr165') { if (d.pins.clk != null && d.pins.shld != null) out.push(new SR165(env, { ...d.pins, mask: () => p().mask, index, pub })); continue; }
    if (d.type === 'ws2812') { if (d.pins.din != null && d.buf) out.push(new WS2812(env, { din: d.pins.din, buf: d.buf, gen: d.gen })); continue; }
    if (d.type === 'hcsr04' && d.pins.trig != null && d.pins.echo != null) out.push(new HCSR04(env, { trig: d.pins.trig, echo: d.pins.echo, cm: () => p().cm }));
    else if (d.type === 'dht' && d.pins.data != null) out.push(new DHT(env, { data: d.pins.data, model: d.model === 11 ? 11 : 22, temp: () => p().temp, hum: () => p().hum }));
    else if (d.type === 'keypad') out.push(new KeypadMatrix(env, { rows: d.pins.rows, cols: d.pins.cols, mask: () => p().mask }));
  }
  return out;
}

// Línea de tiempo de los pines que mueve un dispositivo (para el host WebAssembly)
export class PinTimeline {
  constructor() { this.ev = new Map(); }   // pin → [[t, level|null], ...] en orden
  drive(pin, level, at) {
    let list = this.ev.get(pin);
    if (!list) this.ev.set(pin, (list = []));
    // un evento anterior en el tiempo invalida lo programado después (respuesta nueva)
    while (list.length && list[list.length - 1][0] > at) list.pop();
    list.push([at, level]);
  }
  // nivel que impone el dispositivo ahora (undefined = no lo controla)
  level(pin, now) {
    const list = this.ev.get(pin);
    if (!list || !list.length) return undefined;
    let k = -1;
    for (let i = 0; i < list.length; i++) { if (list[i][0] <= now) k = i; else break; }
    if (k < 0) return undefined;
    if (k > 0) list.splice(0, k);        // ya pasados
    const v = list[0][1];
    return v === null ? undefined : v;
  }
  // ¿hay algo programado para más adelante? (un sensor está contestando)
  pending(now) {
    for (const list of this.ev.values()) if (list.length && list[list.length - 1][0] > now) return true;
    return false;
  }
  clear() { this.ev.clear(); }
}

// Codificación de los dispositivos en el SharedArrayBuffer (para pasar la configuración al
// worker sin mensajes): 16 ranuras de 24 enteros desde DEV_BASE.
export const DEV = { BASE: 640, SLOTS: 16, SIZE: 24, GEN: 18 };
const TYPE_CODE = { hcsr04: 1, dht: 2, keypad: 3, sr595: 4, stepper: 5, ssd1306: 6, lcd: 7, ws2812: 8, bme280: 9, bmp280: 10, mpu6050: 11, ds3231: 12, sr165: 13, ds18b20: 14, tm1637: 15, max7219: 16, hx711: 17, pcf8574: 18, mcp3008: 19, gps: 20, hc05: 21, sdcard: 22, rc522: 23, ir: 24, tft: 25, epd: 26, pcd8544: 27, ssd1306s: 28, xpt2046: 29, lcdpar: 30, sh1106: 31, sim800: 32, esp01: 33, hc12: 34, dfplayer: 35, rs485: 36, nrf24: 37, lora: 38, mcp2515: 39, pn532: 40, bh1750: 41, sht31: 42, aht20: 43, htu21: 44, si7021: 45, bmp180: 46, ina219: 47, ads1115: 48, ads1015: 49, mcp23017: 50, pca9685: 51, tcs34725: 52, mlx90614: 53, qmc5883: 54, hmc5883: 55, vl53l0x: 56, sgp30: 57, ds1307: 58, max6675: 59, stepdir: 60, irtx: 61 };
const TYPE_NAME = ['', 'hcsr04', 'dht', 'keypad', 'sr595', 'stepper', 'ssd1306', 'lcd', 'ws2812', 'bme280', 'bmp280', 'mpu6050', 'ds3231', 'sr165', 'ds18b20', 'tm1637', 'max7219', 'hx711', 'pcf8574', 'mcp3008', 'gps', 'hc05', 'sdcard', 'rc522', 'ir', 'tft', 'epd', 'pcd8544', 'ssd1306s', 'xpt2046', 'lcdpar', 'sh1106', 'sim800', 'esp01', 'hc12', 'dfplayer', 'rs485', 'nrf24', 'lora', 'mcp2515', 'pn532', 'bh1750', 'sht31', 'aht20', 'htu21', 'si7021', 'bmp180', 'ina219', 'ads1115', 'ads1015', 'mcp23017', 'pca9685', 'tcs34725', 'mlx90614', 'qmc5883', 'hmc5883', 'vl53l0x', 'sgp30', 'ds1307', 'max6675', 'stepdir', 'irtx'];
export const UART_TYPES = ['gps', 'hc05', 'sim800', 'esp01', 'hc12', 'dfplayer', 'rs485'];
// pantallas SPI/paralelo (src/dispdev.js): pines en este orden; ranura pequeña o grande (FB)
export const PIN_ORDER = {
  tft: ['cs', 'dc', 'rst', 'sck', 'mosi', 'miso'], epd: ['cs', 'dc', 'rst', 'sck', 'mosi', 'busy'],
  pcd8544: ['cs', 'dc', 'rst', 'sck', 'mosi'], ssd1306s: ['cs', 'dc', 'rst', 'sck', 'mosi'],
  xpt2046: ['cs', 'sck', 'mosi', 'miso', 'irq'], lcdpar: ['rs', 'en', 'd4', 'd5', 'd6', 'd7'],
  nrf24: ['cs', 'ce', 'sck', 'mosi', 'miso', 'irq'], lora: ['cs', 'rst', 'sck', 'mosi', 'miso', 'dio0'], mcp2515: ['cs', 'sck', 'mosi', 'miso', 'int'], max6675: ['cs', 'sck', 'miso'], stepdir: ['step', 'dir', 'en'], irtx: ['s'],
};
// fábricas de dispositivos que viven en otros ficheros (src/commdev.js se registra aquí)
export const DEVICE_MAKERS = {};
export const FB_TYPES = ['tft', 'epd'];
export const usesFb = (t) => FB_TYPES.includes(t);
export const usesSlot = (t) => isI2CType(t) || UART_TYPES.includes(t) || t === 'max7219' || t === 'rc522' || t === 'pcd8544' || t === 'ssd1306s' || t === 'lcdpar' || t === 'nrf24' || t === 'lora' || t === 'mcp2515';
export const I2C_TYPES = ['ssd1306', 'sh1106', 'pn532', 'bh1750', 'sht31', 'aht20', 'htu21', 'si7021', 'bmp180', 'ina219', 'ads1115', 'ads1015', 'mcp23017', 'pca9685', 'tcs34725', 'mlx90614', 'qmc5883', 'hmc5883', 'vl53l0x', 'sgp30', 'ds1307', 'lcd', 'bme280', 'bmp280', 'mpu6050', 'ds3231', 'pcf8574'];
export const isI2CType = (t) => I2C_TYPES.includes(t);
// ranura: [0] tipo, [1] modelo DHT o 595 de origen + 1, [2..9] pines (−1 = sin conectar),
// [10] cm×10, [11] temp×10, [12] hum×10, [13] máscara, [14][15] estado publicado (595, motor),
// pantallas I2C: [16] dirección, [17] alto (OLED) o columnas (LCD), [18] filas, [19] ranura I2C
export function writeDevices(i32, list) {
  for (let k = 0; k < DEV.SLOTS; k++) {
    const o = DEV.BASE + k * DEV.SIZE;
    const d = list[k];
    if (!d) { Atomics.store(i32, o, 0); continue; }
    Atomics.store(i32, o, TYPE_CODE[d.type] || 0);
    Atomics.store(i32, o + 1, d.type === 'sr595' ? (d.serFrom != null ? d.serFrom + 1 : 0) : d.model || 0);
    if (PIN_ORDER[d.type]) {
      Atomics.store(i32, o + 16, d.fb ?? -1);
      Atomics.store(i32, o + 17, d.h || d.cols || 0);
      Atomics.store(i32, o + 18, d.rows || 0);
      Atomics.store(i32, o + 19, d.slot ?? -1);
      Atomics.store(i32, o + 14, 0); Atomics.store(i32, o + 15, 0);
      const ord = PIN_ORDER[d.type];
      for (let j = 0; j < 8; j++) Atomics.store(i32, o + 2 + j, d.pins[ord[j]] ?? -1);
      continue;
    }
    const pins = d.type === 'keypad' ? [...d.pins.rows, ...d.pins.cols] : d.type === 'hcsr04' ? [d.pins.trig, d.pins.echo]
      : d.type === 'sr595' ? [d.pins.ser, d.pins.srclk, d.pins.rclk, d.pins.srclr] : d.type === 'stepper' ? d.pins.ins
      : d.type === 'sr165' ? [d.pins.shld, d.pins.clk, d.pins.inh, d.pins.qh] : d.type === 'ds18b20' ? [d.pins.dq]
      : d.type === 'tm1637' ? [d.pins.clk, d.pins.dio] : d.type === 'max7219' ? [d.pins.din, d.pins.clk, d.pins.cs] : d.type === 'hx711' ? [d.pins.sck, d.pins.dout]
      : d.type === 'mcp3008' || d.type === 'sdcard' || d.type === 'rc522' ? [d.pins.cs, d.pins.sck, d.pins.mosi, d.pins.miso] : UART_TYPES.includes(d.type) ? [d.pins.tx, d.pins.rx, d.pins.a1, d.pins.a2]
      : isI2CType(d.type) ? [d.pins.sda, d.pins.scl, d.pins.irq] : d.type === 'ws2812' ? [d.pins.din] : d.type === 'ir' ? [d.pins.out] : [d.pins.data];
    if (UART_TYPES.includes(d.type)) { Atomics.store(i32, o + 16, d.baud || 9600); Atomics.store(i32, o + 19, d.slot); }
    if (d.type === 'max7219' || d.type === 'rc522') Atomics.store(i32, o + 19, d.slot ?? -1);
    if (isI2CType(d.type)) {
      Atomics.store(i32, o + 16, d.addr);
      Atomics.store(i32, o + 17, d.type === 'lcd' ? d.cols : d.h);
      Atomics.store(i32, o + 18, d.rows || 0);
      Atomics.store(i32, o + 19, d.slot);
    }
    Atomics.store(i32, o + 14, 0);
    Atomics.store(i32, o + 15, 0);
    for (let j = 0; j < 8; j++) Atomics.store(i32, o + 2 + j, pins[j] ?? -1);
  }
  Atomics.add(i32, DEV.GEN, 1);
}
export function writeDeviceParams(i32, k, prm) {
  const o = DEV.BASE + k * DEV.SIZE;
  if (prm.codes) {   // 8 lecturas de 10 bits empaquetadas de 3 en 3 en [10]-[12]
    const c = prm.codes;
    for (let j = 0; j < 3; j++) Atomics.store(i32, o + 10 + j, (c[j * 3] & 1023) | ((c[j * 3 + 1] & 1023) << 10) | ((c[j * 3 + 2] & 1023) << 20));
    return;
  }
  Atomics.store(i32, o + 10, Math.round((prm.cm ?? 0) * 10));
  Atomics.store(i32, o + 11, Math.round((prm.temp ?? 0) * 10));
  Atomics.store(i32, o + 12, Math.round((prm.hum ?? 0) * 10));
  Atomics.store(i32, o + 13, prm.mask ?? 0);
}
// estado que publican los dispositivos (lo lee la página)
// [14][15] y, para pantallas de LED, [20][21] (las pantallas I2C usan [16]-[19])
export function publishDevice(i32, k, a, b, c = 0, d = 0) {
  const o = DEV.BASE + k * DEV.SIZE;
  Atomics.store(i32, o + 14, a);
  Atomics.store(i32, o + 15, b);
  Atomics.store(i32, o + 20, c);
  Atomics.store(i32, o + 21, d);
}
export function readDeviceState(i32, k) {
  const o = DEV.BASE + k * DEV.SIZE;
  return [Atomics.load(i32, o + 14), Atomics.load(i32, o + 15), Atomics.load(i32, o + 20), Atomics.load(i32, o + 21)];
}

export function readDevices(i32) {
  const list = [];
  for (let k = 0; k < DEV.SLOTS; k++) {
    const o = DEV.BASE + k * DEV.SIZE;
    const type = TYPE_NAME[Atomics.load(i32, o)];
    if (!type) continue;
    const pin = (j) => { const v = Atomics.load(i32, o + 2 + j); return v < 0 ? null : v; };
    const params = () => ({
      cm: Atomics.load(i32, o + 10) / 10, temp: Atomics.load(i32, o + 11) / 10,
      hum: Atomics.load(i32, o + 12) / 10, mask: Atomics.load(i32, o + 13),
      codes: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => (Atomics.load(i32, o + 10 + Math.floor(n / 3)) >> ((n % 3) * 10)) & 1023),
    });
    let pins, serFrom;
    if (PIN_ORDER[type]) {
      const p = {};
      PIN_ORDER[type].forEach((n, j) => { p[n] = pin(j); });
      const x = Atomics.load(i32, o + 17);
      list.push({ type, model: Atomics.load(i32, o + 1), pins: p, params, fb: Atomics.load(i32, o + 16), h: x, cols: x, rows: Atomics.load(i32, o + 18), slot: Atomics.load(i32, o + 19) });
      continue;
    }
    if (type === 'sr595') { pins = { ser: pin(0), srclk: pin(1), rclk: pin(2), srclr: pin(3) }; const f = Atomics.load(i32, o + 1); serFrom = f ? f - 1 : null; }
    else if (type === 'stepper') pins = { ins: [pin(0), pin(1), pin(2), pin(3)] };
    else if (type === 'keypad') pins = { rows: [pin(0), pin(1), pin(2), pin(3)], cols: [pin(4), pin(5), pin(6), pin(7)] };
    else if (type === 'hcsr04') pins = { trig: pin(0), echo: pin(1) };
    else if (type === 'ds18b20') pins = { dq: pin(0) };
    else if (type === 'tm1637') pins = { clk: pin(0), dio: pin(1) };
    else if (type === 'ir') pins = { out: pin(0) };
    else if (type === 'max7219') { pins = { din: pin(0), clk: pin(1), cs: pin(2) }; list.push({ type, model: Atomics.load(i32, o + 1), pins, params, slot: Atomics.load(i32, o + 19) }); continue; }
    else if (type === 'hx711') pins = { sck: pin(0), dout: pin(1) };
    else if (UART_TYPES.includes(type)) { list.push({ type, pins: { tx: pin(0), rx: pin(1), a1: pin(2), a2: pin(3) }, baud: Atomics.load(i32, o + 16), slot: Atomics.load(i32, o + 19), params }); continue; }
    else if (type === 'rc522') { list.push({ type, pins: { cs: pin(0), sck: pin(1), mosi: pin(2), miso: pin(3) }, params, slot: Atomics.load(i32, o + 19) }); continue; }
    else if (type === 'mcp3008' || type === 'sdcard') pins = { cs: pin(0), sck: pin(1), mosi: pin(2), miso: pin(3) };
    else if (type === 'sr165') pins = { shld: pin(0), clk: pin(1), inh: pin(2), qh: pin(3) };
    else if (isI2CType(type)) {
      const x = Atomics.load(i32, o + 17);
      list.push({ type, pins: { sda: pin(0), scl: pin(1), irq: pin(2) }, addr: Atomics.load(i32, o + 16), h: x, cols: x,
        rows: Atomics.load(i32, o + 18), slot: Atomics.load(i32, o + 19), params });
      continue;
    }
    else if (type === 'ws2812') pins = { din: pin(0) };
    else pins = { data: pin(0) };
    list.push({ type, model: Atomics.load(i32, o + 1), pins, params, serFrom });
  }
  return list;
}
