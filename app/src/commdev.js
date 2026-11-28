// Módulos de comunicaciones simulados a nivel de protocolo (con las librerías reales):
//  serie (AT): SIM800L (GSM/SMS/llamadas/HTTP), ESP-01 (ESP8266 AT, Wi-Fi/TCP), HC-12 (radio
//  433 MHz transparente + modo AT), DFPlayer Mini (tramas binarias), RS485 (MAX485 + esclavo Modbus RTU)
//  SPI: nRF24L01+ (registros, FIFO, autoACK), LoRa SX1278 (registros, FIFO, DIO0), MCP2515 (CAN)
//  I2C: PN532 (NFC, tramas normales con ACK; tarjetas MIFARE como el RC522)
//
// Cada uno tiene una ranura (I2C.SLOT bytes) compartida con la página:
//  cabecera Int32[16]: [0] bytes escritos por la página, [1] leídos por el módulo, [2] bytes del
//  registro de actividad, [4..13] parámetros de la página (Float32, slotParams; los que no usa
//  pueden servir de estado), [14] iniciado, [15] generación
//  datos (+64): [0..255] buzón página → módulo (líneas de texto), [256..767] registro módulo → página
// «El aire»: los módulos de radio del mismo circuito se oyen entre sí (mismo canal/dirección); lo
// que manda el micro aparece en el registro y lo que escribes en Propiedades llega «desde otro nodo».

import { UartDev, crcA, DEVICE_MAKERS } from './mcudev.js';
import { SpiDev } from './dispdev.js';
import { I2C_MAKERS } from './i2cdev.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const bytesOf = (s) => [...enc.encode(s)];
const hex = (a) => [...a].map((b) => b.toString(16).padStart(2, '0')).join(' ');
const printable = (a) => [...a].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('');

// ---------------------------------------------------------------- buzón y registro de la ranura
export class SlotIO {
  constructor(buf) {
    this.r = buf ? new Int32Array(buf.buffer, buf.byteOffset, 16) : new Int32Array(16);
    this.data = buf ? new Uint8Array(buf.buffer, buf.byteOffset + 64, 1024) : new Uint8Array(1024);
    this.part = [];
  }
  // líneas completas que ha escrito la página
  lines() {
    const r = this.r, out = [];
    while (r[1] < r[0]) {
      const b = this.data[r[1] & 255];
      r[1]++;
      if (b === 10) { out.push(dec.decode(Uint8Array.from(this.part))); this.part = []; } else this.part.push(b);
    }
    return out;
  }
  log(text) {
    const r = this.r;
    for (const b of enc.encode(text + '\n')) { this.data[256 + (r[2] & 511)] = b; r[2]++; }
    r[15] = (r[15] + 1) | 0;
  }
  // lado página
  static push(buf, text) {
    const r = new Int32Array(buf.buffer, buf.byteOffset, 16), data = new Uint8Array(buf.buffer, buf.byteOffset + 64, 256);
    for (const b of enc.encode(text.endsWith('\n') ? text : text + '\n')) { data[r[0] & 255] = b; r[0]++; }
  }
  static readLog(buf, st) {
    const r = new Int32Array(buf.buffer, buf.byteOffset, 16), data = new Uint8Array(buf.buffer, buf.byteOffset + 64 + 256, 512);
    if (st.seen == null || st.seen > r[2]) st.seen = Math.max(0, r[2] - 400);
    const b = [];
    while (st.seen < r[2]) { b.push(data[st.seen & 511]); st.seen++; }
    if (b.length) st.term = ((st.term || '') + dec.decode(Uint8Array.from(b))).slice(-1500);
    return st.term || '';
  }
}

// los módulos de radio de un mismo micro comparten «el aire» (por entorno)
const AIR = new WeakMap();
const airOf = (env) => { let s = AIR.get(env); if (!s) AIR.set(env, (s = new Set())); return s; };

// ---------------------------------------------------------------- base AT (líneas terminadas en CR)
class AtModem extends UartDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.line = []; this.echo = true; this.dataMode = null;
  }
  say(text, delayMs = 0) {
    if (delayMs) this.tNext = Math.max(this.tNext, this.env.now() + delayMs * 1000);
    this.send(bytesOf(text));
  }
  ok(body = '', delayMs = 0) { this.say(`${body ? `\r\n${body}` : ''}\r\n\r\nOK\r\n`.replace(/^\r\n\r\n/, '\r\n'), delayMs); }
  err() { this.say('\r\nERROR\r\n'); }
  receive(bytes) {
    for (const b of bytes) {
      if (b === 10 && this.afterCr) { this.afterCr = false; continue; }   // el LF de «\r\n» va con la orden
      this.afterCr = false;
      if (this.dataMode) { this.dataMode(b); continue; }
      if (this.echo && !this.noEcho) this.send([b]);
      if (b === 13) { const l = dec.decode(Uint8Array.from(this.line)).trim(); this.line = []; this.afterCr = true; if (l) this.cmd(l); }
      else if (b !== 10) { if (b === 8) this.line.pop(); else this.line.push(b); if (this.line.length > 600) this.line = []; }
    }
  }
  tick() { for (const l of this.io.lines()) this.event(l); }
  event() {}
}

// ---------------------------------------------------------------- SIM800L
// Red simulada (cobertura y operador en Propiedades). SMS: AT+CMGF/CMGS/CMGR/CMGL/CMGD/CNMI;
// llamadas: ATD/ATA/ATH, RING y +CLIP; HTTP: SAPBR + HTTPINIT/PARA/ACTION/READ (respuesta fija en JSON).
// Buzón de la página: «S<número>|<texto>» SMS entrante, «C<número>» llamada entrante, «H» cuelga.
export class Sim800Dev extends AtModem {
  constructor(env, cfg) {
    super(env, cfg);
    this.sms = []; this.cmgf = 0; this.cnmi = 0; this.clip = false; this.call = null; this.http = { url: '', len: 0, body: '' };
    this.f0 = this.f;   // f[0] cobertura (0-31), f[1] registrado, f[2] batería %
  }
  net() { return this.f[1] > 0.5; }
  cmd(l) {
    const u = l.toUpperCase();
    if (!u.startsWith('AT')) return this.err();
    const c = u.slice(2);
    let m;
    if (c === '' || c === 'E1' || c === 'E0' || c === 'Z' || c === '&W') { if (c === 'E0') this.echo = false; if (c === 'E1') this.echo = true; return this.ok(); }
    if (c === 'I' || c === '+GMR') return this.ok('SIM800 R14.18');
    if (c === '+CGMI') return this.ok('SIMCOM_Ltd');
    if (c === '+CGMM') return this.ok('SIMCOM_SIM800L');
    if (c === '+GSN' || c === '+CGSN') return this.ok('864321040123456');
    if (c === '+CCID') return this.ok('8934071100273184211');
    if (c === '+CPIN?') return this.ok('+CPIN: READY');
    if (c === '+CSQ') return this.ok(`+CSQ: ${this.net() ? Math.round(this.f[0]) : 99},0`);
    if (c === '+CREG?') return this.ok(`+CREG: 0,${this.net() ? 1 : 2}`);
    if (c === '+CGATT?') return this.ok(`+CGATT: ${this.net() ? 1 : 0}`);
    if (c === '+COPS?') return this.ok(this.net() ? '+COPS: 0,0,"Movistar"' : '+COPS: 0');
    if (c === '+CBC') return this.ok(`+CBC: 0,${Math.round(this.f[2] || 85)},${Math.round(3500 + (this.f[2] || 85) * 7)}`);
    if (c === '+CCLK?') {
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      return this.ok(`+CCLK: "${p(d.getFullYear() % 100)}/${p(d.getMonth() + 1)}/${p(d.getDate())},${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}+04"`);
    }
    if ((m = c.match(/^\+CMGF=(\d)/))) { this.cmgf = +m[1]; return this.ok(); }
    if ((m = c.match(/^\+CNMI=(\d),(\d)/))) { this.cnmi = +m[2]; return this.ok(); }
    if ((m = c.match(/^\+CLIP=(\d)/))) { this.clip = m[1] === '1'; return this.ok(); }
    if ((m = l.match(/^AT\+CMGS="?([^"]*)"?/i))) {
      if (!this.net()) return this.say('\r\n+CMS ERROR: 331\r\n');
      const to = m[1], txt = [];
      this.say('\r\n> ');
      this.dataMode = (b) => {
        if (b === 0x1b) { this.dataMode = null; this.ok(); return; }
        if (b !== 0x1a) { txt.push(b); if (this.echo) this.send([b]); return; }
        this.dataMode = null;
        const t = dec.decode(Uint8Array.from(txt));
        this.io.log(`📤 SMS a ${to}: ${t}`);
        this.say(`\r\n+CMGS: ${++this.mr || (this.mr = 1)}\r\n\r\nOK\r\n`, 1500);
      };
      return;
    }
    if ((m = c.match(/^\+CMGR=(\d+)/))) {
      const s = this.sms[+m[1] - 1];
      if (!s) return this.ok();
      s.read = true;
      return this.ok(`+CMGR: "REC READ","${s.from}","","${s.date}"\r\n${s.text}`);
    }
    if (c.startsWith('+CMGL')) return this.ok(this.sms.map((s, i) => s && `+CMGL: ${i + 1},"REC ${s.read ? 'READ' : 'UNREAD'}","${s.from}","","${s.date}"\r\n${s.text}`).filter(Boolean).join('\r\n'));
    if ((m = c.match(/^\+CMGD=(\d+)(?:,(\d))?/))) { if (m[2] && +m[2] >= 1) this.sms = []; else delete this.sms[+m[1] - 1]; return this.ok(); }
    if ((m = l.match(/^ATD\s*([+\d*#]+)/i))) {
      if (!this.net()) return this.say('\r\nNO CARRIER\r\n');
      this.call = { to: m[1], t: this.env.now() };
      this.io.log(`📞 Llamando a ${m[1]}…`);
      return this.ok();
    }
    if (c === 'A') { if (this.call?.ringing) { this.call.ringing = false; this.io.log(`📞 Llamada de ${this.call.from} contestada`); return this.ok(); } return this.say('\r\nNO CARRIER\r\n'); }
    if (c === 'H' || c === 'H0') { if (this.call) this.io.log('📞 Colgado'); this.call = null; return this.ok(); }
    if (c.startsWith('+CLCC')) return this.ok(this.call ? `+CLCC: 1,${this.call.ringing ? 1 : 0},${this.call.ringing ? 4 : 0},0,0,"${this.call.from || this.call.to}",129` : '');
    // GPRS / HTTP
    if (c.startsWith('+SAPBR=2')) return this.ok(`+SAPBR: 1,${this.net() ? 1 : 3},"${this.net() ? '10.48.12.7' : '0.0.0.0'}"`);
    if (c.startsWith('+SAPBR') || c.startsWith('+CSTT') || c.startsWith('+CIICR') || c === '+HTTPINIT' || c === '+HTTPTERM' || c.startsWith('+CGATT=')) return this.ok();
    if ((m = l.match(/^AT\+HTTPPARA="URL","([^"]*)"/i))) { this.http.url = m[1]; return this.ok(); }
    if (c.startsWith('+HTTPPARA')) return this.ok();
    if ((m = c.match(/^\+HTTPACTION=(\d)/))) {
      if (!this.net()) { this.ok(); return this.say(`\r\n+HTTPACTION: ${m[1]},601,0\r\n`, 1000); }
      const body = JSON.stringify({ ok: true, url: this.http.url, hora: new Date().toISOString(), simulador: 'SIM800L' });
      this.http.body = body;
      this.io.log(`🌐 HTTP ${['GET', 'POST', 'HEAD'][+m[1]] || '?'} ${this.http.url}`);
      this.ok();
      return this.say(`\r\n+HTTPACTION: ${m[1]},200,${body.length}\r\n`, 1200);
    }
    if (c.startsWith('+HTTPREAD')) return this.say(`\r\n+HTTPREAD: ${this.http.body.length}\r\n${this.http.body}\r\nOK\r\n`);
    if (c.startsWith('+HTTPDATA')) {
      const n = +(c.match(/=(\d+)/)?.[1] || 0), got = [];
      this.say('\r\nDOWNLOAD\r\n');
      this.dataMode = (b) => { got.push(b); if (got.length >= n) { this.dataMode = null; this.io.log(`🌐 datos HTTP: ${dec.decode(Uint8Array.from(got))}`); this.ok(); } };
      return;
    }
    if (c.startsWith('+CPOWD')) return this.say('\r\nNORMAL POWER DOWN\r\n');
    return this.ok();   // el resto de órdenes de configuración: OK
  }
  event(l) {
    if (!this.net()) return;
    if (l[0] === 'S') {
      const [from, ...t] = l.slice(1).split('|');
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      const date = `${p(d.getFullYear() % 100)}/${p(d.getMonth() + 1)}/${p(d.getDate())},${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}+04`;
      const s = { from: from || '+34600000000', text: t.join('|'), date, read: false };
      this.io.log(`📥 SMS de ${s.from}: ${s.text}`);
      if (this.cnmi === 2) { s.read = true; this.say(`\r\n+CMT: "${s.from}","","${date}"\r\n${s.text}\r\n`); }
      else { this.sms.push(s); this.say(`\r\n+CMTI: "SM",${this.sms.length}\r\n`); }
    } else if (l[0] === 'C') {
      this.call = { from: l.slice(1) || '+34600000000', ringing: true, rings: 0, next: this.env.now() };
      this.io.log(`📞 Llamada entrante de ${this.call.from}`);
    } else if (l[0] === 'H' && this.call) { this.call = null; this.say('\r\nNO CARRIER\r\n'); this.io.log('📞 El otro lado ha colgado'); }
  }
  tick(now) {
    super.tick(now);
    const c = this.call;
    if (c?.ringing && now >= c.next) {
      if (c.rings++ >= 8) { this.call = null; this.say('\r\nNO CARRIER\r\n'); return; }
      c.next = now + 3e6;
      this.say(`\r\nRING\r\n${this.clip ? `\r\n+CLIP: "${c.from}",145,"",0,"",0\r\n` : ''}`);
    }
  }
}

// ---------------------------------------------------------------- ESP-01 (ESP8266, firmware AT)
// Wi-Fi simulada (redes en Propiedades), cliente TCP (AT+CIPSTART/CIPSEND: a una petición HTTP le
// contesta un servidor de pega) y servidor (AT+CIPSERVER: «Abrir desde el navegador» le manda un GET).
export class Esp01Dev extends AtModem {
  constructor(env, cfg) {
    super(env, cfg);
    this.ap = null; this.mux = 0; this.links = new Map(); this.server = 0;
    this.say('\r\nready\r\n', 300);
  }
  cmd(l) {
    const u = l.toUpperCase();
    if (!u.startsWith('AT')) return this.err();
    const c = u.slice(2);
    let m;
    if (c === '' || c === 'E1' || c === 'E0') { if (c === 'E0') this.echo = false; if (c === 'E1') this.echo = true; return this.ok(); }
    if (c === '+RST') { this.ok(); this.ap = null; this.links.clear(); this.server = 0; return this.say('\r\nets Jan  8 2013,rst cause:2, boot mode:(3,7)\r\n\r\nready\r\n', 500); }
    if (c === '+GMR') return this.ok('AT version:1.7.4.0(May 11 2020 19:13:04)\r\nSDK version:3.0.4(9532ceb)\r\ncompile time:May 27 2020 10:12:17\r\nBin version(Wroom 02):1.7.4');
    if (c.startsWith('+CWMODE?') || c.startsWith('+CWMODE_CUR?')) return this.ok(`+CWMODE:${this.mode || 1}`);
    if ((m = c.match(/^\+CWMODE(?:_CUR|_DEF)?=(\d)/))) { this.mode = +m[1]; return this.ok(); }
    if (c.startsWith('+CWLAP')) return this.ok(['MiCasa', 'Vecino_5G', 'Movistar_1234'].map((n, i) => `+CWLAP:(${i ? 3 : 4},"${n}",${-48 - i * 15},"aa:bb:cc:dd:ee:0${i}",${1 + i * 5})`).join('\r\n'), 1500);
    if ((m = l.match(/^AT\+CWJAP(?:_CUR|_DEF)?="([^"]*)","([^"]*)"/i))) {
      const want = this.cfgSsid();
      if (want && m[1] !== want.ssid) return this.say('\r\n+CWJAP:3\r\n\r\nFAIL\r\n', 3000);
      if (want && want.pass && m[2] !== want.pass) return this.say('\r\n+CWJAP:2\r\n\r\nFAIL\r\n', 3000);
      this.ap = m[1];
      this.io.log(`📶 Conectado a «${m[1]}» (IP 192.168.1.50)`);
      return this.say('\r\nWIFI CONNECTED\r\nWIFI GOT IP\r\n\r\nOK\r\n', 2000);
    }
    if (c.startsWith('+CWJAP?')) return this.ok(this.ap ? `+CWJAP:"${this.ap}","aa:bb:cc:dd:ee:00",6,-52` : 'No AP');
    if (c.startsWith('+CWQAP')) { this.ap = null; return this.ok(); }
    if (c.startsWith('+CIFSR')) return this.ok(`+CIFSR:STAIP,"${this.ap ? '192.168.1.50' : '0.0.0.0'}"\r\n+CIFSR:STAMAC,"5c:cf:7f:12:34:56"`);
    if ((m = c.match(/^\+CIPMUX=(\d)/))) { this.mux = +m[1]; return this.ok(); }
    if ((m = c.match(/^\+CIPSERVER=(\d)(?:,(\d+))?/))) { this.server = +m[1] ? +(m[2] || 333) : 0; if (this.server) this.io.log(`🖥 Servidor en el puerto ${this.server}: pulsa «Abrir desde el navegador»`); return this.ok(); }
    if ((m = l.match(/^AT\+CIPSTART=(?:(\d),)?"(TCP|UDP|SSL)","([^"]+)",(\d+)/i))) {
      if (!this.ap) return this.say('\r\nERROR\r\nCLOSED\r\n');
      const id = m[1] != null ? +m[1] : 0;
      this.links.set(id, { host: m[3], port: +m[4] });
      this.io.log(`🔌 Conexión ${m[2]} a ${m[3]}:${m[4]}`);
      return this.say(`\r\n${this.mux ? `${id},` : ''}CONNECT\r\n\r\nOK\r\n`, 400);
    }
    if ((m = c.match(/^\+CIPSEND=(?:(\d),)?(\d+)/))) {
      const id = m[1] != null ? +m[1] : 0, n = +m[2], got = [];
      if (!this.links.has(id)) return this.say('\r\nlink is not valid\r\n\r\nERROR\r\n');
      this.say('\r\nOK\r\n> ');
      this.dataMode = (b) => {
        got.push(b);
        if (got.length < n) return;
        this.dataMode = null;
        this.say(`\r\nRecv ${n} bytes\r\n\r\nSEND OK\r\n`, 50);
        this.sent(id, dec.decode(Uint8Array.from(got)));
      };
      return;
    }
    if ((m = c.match(/^\+CIPCLOSE(?:=(\d))?/))) { const id = m[1] != null ? +m[1] : 0; this.links.delete(id); return this.say(`\r\n${this.mux ? `${id},` : ''}CLOSED\r\n\r\nOK\r\n`); }
    if (c.startsWith('+CIPSTATUS')) return this.ok(`STATUS:${this.links.size ? 3 : this.ap ? 2 : 5}`);
    return this.ok();
  }
  cfgSsid() { return this.cfg.ssid ? this.cfg.ssid() : null; }
  sent(id, text) {
    const link = this.links.get(id);
    if (link?.server) {
      this.io.log(`🖥 El micro contesta al navegador:\n${text.slice(0, 600)}`);
      return;
    }
    this.io.log(`📤 a ${link?.host}: ${text.slice(0, 300)}`);
    if (/^(GET|POST|PUT|HEAD|DELETE) /.test(text)) {
      const path = text.split(' ')[1];
      const body = JSON.stringify({ ok: true, host: link?.host, ruta: path, hora: new Date().toISOString() });
      const resp = `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`;
      this.say(`\r\n+IPD,${this.mux ? `${id},` : ''}${resp.length}:${resp}`, 300);
      this.links.delete(id);
      this.say(`${this.mux ? `${id},` : ''}CLOSED\r\n`, 50);
    }
  }
  event(l) {
    if (l === 'GET' && this.server) {
      const id = 0, req = `GET / HTTP/1.1\r\nHost: 192.168.1.50\r\nUser-Agent: Simulador\r\n\r\n`;
      this.links.set(id, { server: true });
      this.say(`\r\n${id},CONNECT\r\n\r\n+IPD,${id},${req.length}:${req}`);
      this.io.log('🌍 El navegador pide GET /');
    }
  }
}

// ---------------------------------------------------------------- HC-12 (radio 433 MHz)
// Transparente: lo que manda el micro sale «al aire» (otros HC-12 del circuito en el mismo canal lo
// reciben) y lo que escribes en Propiedades llega como si lo mandara otro HC-12. Con SET a LOW:
// modo AT a 9600 (AT, AT+Bxxxx, AT+Cxxx, AT+FUx, AT+Px, AT+RX, AT+V, AT+DEFAULT, AT+SLEEP).
export class Hc12Dev extends UartDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.ch = 1; this.fu = 3; this.pw = 8; this.baudSet = 9600; this.line = []; this.txBuf = [];
    airOf(env).add(this);
  }
  atMode() { const s = this.cfg.set; if (s == null) return false; const st = this.env.pinState(s); return st.out && st.level === 0; }
  receive(bytes) {
    if (this.atMode()) {
      // el HC-12 no necesita fin de línea: la orden se procesa en cuanto está completa
      for (const b of bytes) {
        if (b === 10 || b === 13) { if (this.line.length) this.at(dec.decode(Uint8Array.from(this.line))); this.line = []; continue; }
        this.line.push(b);
        const l = dec.decode(Uint8Array.from(this.line));
        if (/^AT(\+(B\d{4,6}|C\d{3}|FU\d|P\d|RX|V|DEFAULT|SLEEP))$/.test(l) || (l === 'AT' && false)) { this.at(l); this.line = []; }
      }
      return;
    }
    const pkt = [...bytes];
    if (!pkt.length) return;
    this.io.log(`📡 canal ${String(this.ch).padStart(3, '0')} → ${printable(pkt)}`);
    for (const o of airOf(this.env)) if (o !== this && o instanceof Hc12Dev && !o.dead && o.ch === this.ch && !o.atMode()) o.send(pkt);
  }
  // «AT» a secas: se contesta si no llega nada más en 20 ms
  tick(now) {
    if (this.atMode() && this.line.length === 2 && this.line[0] === 65 && this.line[1] === 84) { this.at('AT'); this.line = []; }
    for (const l of this.io.lines()) { this.io.log(`📡 desde otro HC-12 → ${l}`); this.send(bytesOf(l + '\n')); }
  }
  at(l) {
    let m;
    const r = (s) => this.send(bytesOf(s + '\r\n'));
    if (l === 'AT') return r('OK');
    if ((m = l.match(/^AT\+B(\d+)$/))) { this.baudSet = +m[1]; return r(`OK+B${m[1]}`); }
    if ((m = l.match(/^AT\+C(\d{3})$/))) { this.ch = +m[1]; this.io.r[8] = this.ch; return r(`OK+C${m[1]}`); }
    if ((m = l.match(/^AT\+FU(\d)$/))) { this.fu = +m[1]; return r(`OK+FU${m[1]}`); }
    if ((m = l.match(/^AT\+P(\d)$/))) { this.pw = +m[1]; return r(`OK+P${m[1]}`); }
    if (l === 'AT+RX') return r(`OK+B${this.baudSet}\r\nOK+RC${String(this.ch).padStart(3, '0')}\r\nOK+RP:+${[-1, 2, 5, 8, 11, 14, 17, 20][this.pw - 1] ?? 20}dBm\r\nOK+FU${this.fu}`);
    if (l === 'AT+V') return r('www.hc01.com HC-12_V2.6');
    if (l === 'AT+DEFAULT') { this.ch = 1; this.fu = 3; this.pw = 8; this.baudSet = 9600; return r('OK+DEFAULT'); }
    if (l === 'AT+SLEEP') return r('OK+SLEEP');
    return r('ERROR');
  }
}

// ---------------------------------------------------------------- DFPlayer Mini
// Tramas 7E FF 06 CMD ACK PH PL CSH CSL EF. Reproduce (en la página: pista, volumen, BUSY a LOW),
// contesta las consultas y avisa al acabar una pista (0x3D). cfg.files() = nº de pistas,
// cfg.secs() = duración de cada una. Estado en la ranura: [8] reproduciendo (0 parado, 1 sonando,
// 2 en pausa), [9] pista, [10] volumen, [11] ecualizador, [12] repetir, [13] carpeta
export class DFPlayerDev extends UartDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.r2 = this.io.r;
    this.fr = []; this.endAt = 0;
    if (!this.r2[14]) { this.r2[14] = 1; this.r2[10] = 30; }
  }
  frame(cmd, param, ack) {
    const b = [0xff, 0x06, cmd, ack ? 1 : 0, (param >> 8) & 255, param & 255];
    const sum = -b.reduce((a, x) => a + x, 0) & 0xffff;
    return [0x7e, ...b, sum >> 8, sum & 255, 0xef];
  }
  reply(cmd, param, ack = false, delayMs = 0) {
    if (delayMs) this.tNext = Math.max(this.tNext, this.env.now() + delayMs * 1000);
    this.send(this.frame(cmd, param, ack));
  }
  receive(bytes) {
    for (const b of bytes) {
      if (!this.fr.length && b !== 0x7e) continue;
      this.fr.push(b);
      if (this.fr.length === 10 || (this.fr.length === 8 && this.fr[7] === 0xef)) {   // con o sin suma
        const f = this.fr;
        this.fr = [];
        if (f[f.length - 1] !== 0xef) continue;
        this.exec(f[3], (f[5] << 8) | f[6], f[4]);
      }
    }
  }
  play(track) {
    const r = this.r2, n = Math.max(1, this.cfg.files());
    r[9] = ((track - 1 + n) % n) + 1; r[8] = 1;
    this.endAt = this.env.now() + this.cfg.secs() * 1e6;
    this.io.log(`▶ ${String(r[9]).padStart(4, '0')}.mp3 · volumen ${r[10]}`);
  }
  exec(cmd, p, ack) {
    const r = this.r2, n = this.cfg.files();
    if (cmd === 0x0c) {   // reset: lo que no había salido aún se pierde
      const now = this.env.now();
      this.q = this.q.filter(([t]) => t <= now);
      this.tNext = Math.max(now, this.q.length ? this.q[this.q.length - 1][0] + 10 * this.bitT : now);
    }
    if (ack) this.reply(0x41, 0);
    switch (cmd) {
      case 0x01: this.play((r[9] || 0) + 1); break;
      case 0x02: this.play((r[9] || 2) - 1); break;
      case 0x03: case 0x12: if (p >= 1 && p <= n) this.play(p); else this.reply(0x40, 6); break;
      case 0x0f: r[13] = p >> 8; this.play(p & 255); break;
      case 0x04: r[10] = Math.min(30, r[10] + 1); break;
      case 0x05: r[10] = Math.max(0, r[10] - 1); break;
      case 0x06: r[10] = Math.min(30, p); this.io.log(`🔊 volumen ${r[10]}`); break;
      case 0x07: r[11] = p; break;
      case 0x08: case 0x19: r[12] = 1; if (cmd === 0x08) this.play(p); break;
      case 0x0d: if (r[9]) { r[8] = 1; this.endAt = this.env.now() + this.cfg.secs() * 1e6 / 2; } else this.play(1); break;
      case 0x0e: if (r[8] === 1) { r[8] = 2; this.io.log('⏸ pausa'); } break;
      case 0x16: r[8] = 0; this.io.log('⏹ parado'); break;
      case 0x11: r[12] = 2; this.play(1); break;
      case 0x18: this.play(1 + Math.floor(Math.random() * n)); break;
      case 0x0c: r[8] = 0; r[9] = 0; this.reply(0x3f, 0x02, false, 800); break;   // vuelve a anunciar la tarjeta
      case 0x0a: r[8] = 0; break;
      case 0x42: this.reply(0x42, r[8] === 1 ? 0x0201 : r[8] === 2 ? 0x0202 : 0x0200); break;
      case 0x43: this.reply(0x43, r[10]); break;
      case 0x44: this.reply(0x44, r[11]); break;
      case 0x45: this.reply(0x45, r[12]); break;
      case 0x47: case 0x48: this.reply(cmd, n); break;
      case 0x4b: case 0x4c: this.reply(cmd, r[9]); break;
      case 0x4e: this.reply(0x4e, n); break;
      default: break;
    }
    r[15] = (r[15] + 1) | 0;
  }
  tick(now) {
    const r = this.r2;
    if (r[8] === 1 && now >= this.endAt) {
      const done = r[9];
      this.reply(0x3d, done);
      if (r[12] === 1) this.play(done);
      else if (r[12] === 2) this.play(done + 1);
      else { r[8] = 0; this.io.log(`✓ fin de ${String(done).padStart(4, '0')}.mp3`); }
      r[15] = (r[15] + 1) | 0;
    }
  }
}

// ---------------------------------------------------------------- RS485 (MAX485) + esclavo Modbus RTU
// Los bytes del micro solo salen al bus con DE en alto; RO solo contesta con /RE en bajo. En el bus
// hay un esclavo Modbus (dirección y registros en Propiedades: funciones 01-06, 15 y 16).
const crc16 = (a) => { let c = 0xffff; for (const b of a) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1; } return c; };
export class Rs485Dev extends UartDev {
  constructor(env, cfg) { super(env, cfg); this.io = new SlotIO(cfg.buf); this.rx = []; this.lastT = 0; this.coils = new Array(16).fill(0); }
  lv(p, idle) { if (p == null) return idle; const st = this.env.pinState(p); return st.out ? st.level : idle; }
  receive(bytes) {
    if (!this.lv(this.cfg.de, 1)) return;          // transmisor apagado: no sale nada al bus
    const now = this.env.now();
    if (now - this.lastT > 3.5 * 10 * this.bitT + 2000) this.rx = [];
    this.lastT = now;
    this.rx.push(...bytes);
    this.tryFrame();
  }
  tryFrame() {
    const f = this.rx;
    if (f.length < 8) return;
    const fn = f[1];
    const len = fn === 15 || fn === 16 ? 9 + f[6] : 8;
    if (f.length < len) return;
    const fr = f.splice(0, len);
    const crc = crc16(fr.slice(0, -2));
    this.io.log(`⇄ ${hex(fr)}${crc === (fr[len - 2] | (fr[len - 1] << 8)) ? '' : ' (CRC mal)'}`);
    if (crc !== (fr[len - 2] | (fr[len - 1] << 8))) return;
    const addr = this.cfg.addr();
    if (fr[0] !== addr && fr[0] !== 0) return;
    const reg = (fr[2] << 8) | fr[3], cnt = (fr[4] << 8) | fr[5];
    let resp;
    const regs = this.cfg.regs();
    if (fn === 3 || fn === 4) {
      if (cnt < 1 || cnt > 60) resp = [addr, fn | 0x80, 3];
      else { resp = [addr, fn, cnt * 2]; for (let i = 0; i < cnt; i++) { const v = (regs[reg + i] ?? 0) & 0xffff; resp.push(v >> 8, v & 255); } }
    } else if (fn === 1 || fn === 2) {
      const n = Math.ceil(cnt / 8); resp = [addr, fn, n];
      for (let k = 0; k < n; k++) { let b = 0; for (let i = 0; i < 8; i++) if (this.coils[reg + k * 8 + i]) b |= 1 << i; resp.push(b); }
    } else if (fn === 5) { this.coils[reg] = cnt === 0xff00 ? 1 : 0; resp = fr.slice(0, 6); this.io.log(`  bobina ${reg} = ${this.coils[reg]}`); }
    else if (fn === 6) { this.cfg.write(reg, cnt); resp = fr.slice(0, 6); this.io.log(`  registro ${reg} = ${cnt}`); }
    else if (fn === 16) { for (let i = 0; i < cnt; i++) this.cfg.write(reg + i, (fr[7 + i * 2] << 8) | fr[8 + i * 2]); resp = fr.slice(0, 6); }
    else if (fn === 15) { for (let i = 0; i < cnt; i++) this.coils[reg + i] = (fr[7 + (i >> 3)] >> (i & 7)) & 1; resp = fr.slice(0, 6); }
    else resp = [addr, fn | 0x80, 1];
    if (fr[0] === 0) return;   // difusión: sin respuesta
    const c = crc16(resp);
    resp.push(c & 255, c >> 8);
    // el esclavo contesta tras un silencio (≈ 3,5 caracteres + lo que tarda en procesar)
    this.pend = { t: this.env.now() + 4 * 10 * this.bitT + 1500, resp };
  }
  tick(now) {
    if (!this.pend || now < this.pend.t) return;
    const { resp } = this.pend;
    this.pend = null;
    if (!this.lv(this.cfg.re, 0)) { this.tNext = Math.max(this.tNext, now); this.send(resp); }
    else this.io.log('  (respuesta perdida: /RE seguía en alto: el micro no escucha)');
  }
}

// ---------------------------------------------------------------- nRF24L01+
// Registros, FIFO de 3 niveles en TX y RX, ACK automático (con «nodo remoto» presente en
// Propiedades), reintentos (MAX_RT), cargas dinámicas y payload de ACK. IRQ baja con RX_DR/TX_DS/MAX_RT.
// Buzón: «<tubería>|<texto>» o «<tubería>|hex:0a1b...» llega como paquete recibido.
const NRF_DEF = { 0x00: 0x08, 0x01: 0x3f, 0x02: 0x03, 0x03: 0x03, 0x04: 0x03, 0x05: 0x02, 0x06: 0x0e, 0x07: 0x0e, 0x17: 0x11 };
export class NRF24Dev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.reg = new Uint8Array(0x20);
    for (const [k, v] of Object.entries(NRF_DEF)) this.reg[k] = v;
    this.addr = { 0x0a: [0xe7, 0xe7, 0xe7, 0xe7, 0xe7], 0x0b: [0xc2, 0xc2, 0xc2, 0xc2, 0xc2], 0x10: [0xe7, 0xe7, 0xe7, 0xe7, 0xe7] };
    this.tx = []; this.rx = []; this.ackPl = []; this.cmd = -1; this.buf = []; this.out = []; this.irqLv = 1;
    airOf(env).add(this);
  }
  pins() { return [...super.pins(), this.cfg.ce].filter((p) => p != null); }
  status() {
    const r = this.reg;
    const pipe = this.rx.length ? this.rx[0].pipe : 7;
    return (r[7] & 0x70) | (pipe << 1) | (this.tx.length >= 3 ? 1 : 0);
  }
  fifo() { return (this.tx.length === 0 ? 0x10 : 0) | (this.tx.length >= 3 ? 0x20 : 0) | (this.rx.length === 0 ? 0x01 : 0) | (this.rx.length >= 3 ? 0x02 : 0); }
  updIrq() {
    const r = this.reg, irq = this.cfg.irq;
    const on = ((r[7] & 0x40) && !(r[0] & 0x40)) || ((r[7] & 0x20) && !(r[0] & 0x20)) || ((r[7] & 0x10) && !(r[0] & 0x10));
    const lv = on ? 0 : 1;
    if (irq != null && lv !== this.irqLv) { this.irqLv = lv; this.env.drive(irq, lv ? null : 0, this.env.now()); }
  }
  deselect() { this.cmd = -1; this.buf = []; this.updIrq(); }
  aw() { return Math.max(3, (this.reg[3] & 3) + 2); }
  addrOf(p) {
    if (p <= 1 || p === 0x10) return (this.addr[p === 0x10 ? 0x10 : 0x0a + p] || []).slice(0, this.aw());
    return [this.reg[0x0a + p], ...(this.addr[0x0b] || []).slice(1, this.aw())];
  }
  step(t) { if (this.pend && (t ?? this.env.now()) >= this.pend.t) { const g = this.pend.go; this.pend = null; g(); } }
  byte(b) {
    this.step();
    if (this.cmd < 0) {
      this.cmd = b; this.buf = []; this.idx = 0;
      const st = this.status();
      if (b === 0xe1) { this.tx = []; }
      else if (b === 0xe2) { this.rx = []; }
      else if (b === 0x60) this.out = [this.rx.length ? this.rx[0].data.length : 0];
      else if (b === 0x61) { const p = this.rx.shift(); const w = (this.reg[0x1d] & 4) ? (p?.data.length || 0) : this.reg[0x11 + (p?.pipe || 0)]; this.out = p ? [...p.data, ...new Array(32).fill(0)].slice(0, Math.max(w, p.data.length)) : []; }
      else if ((b & 0xe0) === 0) {
        const a = b & 0x1f;
        if (a === 0x0a || a === 0x0b || a === 0x10) this.out = [...(this.addr[a] || [])].slice(0, a === 0x10 || a <= 0x0b ? this.aw() : 1);
        else if (a === 0x07) this.out = [this.status()];
        else if (a === 0x17) this.out = [this.fifo()];
        else if (a === 0x09) this.out = [this.cfg.rpd?.() ? 1 : 0];
        else this.out = [this.reg[a]];
      } else this.out = [];
      return st;
    }
    const c = this.cmd;
    const r = this.out.length ? this.out.shift() : 0;
    if ((c & 0xe0) === 0x20) {
      const a = c & 0x1f;
      this.buf.push(b);
      if (a === 0x0a || a === 0x0b || a === 0x10) this.addr[a] = this.buf.slice(0, 5);
      else if (a === 0x07) { this.reg[7] &= ~(b & 0x70); this.updIrq(); }
      else if (this.buf.length === 1) { this.reg[a] = b; if (a === 0) this.maybeTx(); }
    } else if (c === 0xa0 || c === 0xb0 || (c & 0xf8) === 0xa8) {
      this.buf.push(b);
      if (this.buf.length === 1) {
        if (c === 0xa0 || c === 0xb0) { if (this.tx.length < 3) this.tx.push({ data: this.buf, noack: c === 0xb0 }); }
        else this.ackPl[c & 7] = this.buf;
      }
    }
    return r;
  }
  onPin(pin) {
    super.onPin(pin);
    if (pin === this.cfg.ce) this.maybeTx();
  }
  ceHigh() { const ce = this.cfg.ce; if (ce == null) return true; const st = this.env.pinState(ce); return st.out && st.level === 1; }
  powered() { return (this.reg[0] & 2) !== 0; }
  maybeTx() {
    if (!this.powered() || (this.reg[0] & 1) || !this.ceHigh() || !this.tx.length || this.sending) return;
    this.sending = true;
    const t0 = this.env.now();
    const go = () => {
      this.sending = false;
      if (this.dead) return;
      while (this.tx.length && this.powered() && !(this.reg[0] & 1)) {
        const p = this.tx.shift();
        const dest = this.addrOf(0x10);
        const pl = p.data.slice(0, 32);
        let e = pl.length; while (e > 1 && pl[e - 1] === 0) e--;
        this.io.log(`📡 canal ${this.reg[5]} → ${dest.map((x) => x.toString(16).padStart(2, '0')).join('')}: ${printable(pl.slice(0, e))}  [${hex(pl.slice(0, e))}${e < pl.length ? ` + ${pl.length - e} ceros` : ''}]`);
        // otros nRF24 del circuito que escuchan esa dirección en ese canal
        let heard = false;
        for (const o of airOf(this.env)) if (o !== this && o instanceof NRF24Dev && !o.dead && o.listen(this.reg[5], dest, pl)) heard = true;
        const needAck = (this.reg[1] & 1) && !p.noack;
        if (!needAck || heard || this.cfg.remote()) {
          this.reg[7] |= 0x20;   // TX_DS
          const ack = this.cfg.remote() && needAck ? null : null;
          if (ack) this.rx.push(ack);
        } else {
          this.reg[7] |= 0x10;   // MAX_RT: nadie contesta
          this.reg[8] = (this.reg[8] & 0xf0) | (this.reg[4] & 15);
          this.reg[8] = ((Math.min(15, (this.reg[8] >> 4) + 1)) << 4) | (this.reg[8] & 15);
          this.tx.unshift(p);
          break;
        }
        if (!this.ceHigh()) break;
      }
      this.updIrq();
    };
    // ~130 µs de arranque + 1 paquete (con reintentos si nadie contesta)
    const retries = (this.reg[4] & 15), delay = 130 + 300 + ((this.reg[1] & 1) && !this.cfg.remote() ? retries * (250 * ((this.reg[4] >> 4) + 1)) : 0);
    if (this.env.at) this.env.at(t0 + delay, go); else this.pend = { t: t0 + delay, go };
  }
  listen(ch, dest, pl) {
    if (!this.powered() || !(this.reg[0] & 1) || !this.ceHigh() || this.reg[5] !== ch) return false;
    for (let p = 0; p < 6; p++) {
      if (!((this.reg[2] >> p) & 1)) continue;
      const a = this.addrOf(p);
      if (a.length === dest.length && a.every((x, i) => x === dest[i])) { this.deliver(p, pl); return true; }
    }
    return false;
  }
  deliver(pipe, data) {
    if (this.rx.length >= 3) return;
    this.rx.push({ pipe, data: [...data] });
    this.reg[7] |= 0x40;   // RX_DR
    this.updIrq();
  }
  poll(t) {
    this.step(t);
    for (const l of this.io.lines()) {
      const [p, ...rest] = l.split('|');
      const s = rest.join('|');
      const data = s.startsWith('hex:') ? (s.slice(4).match(/[0-9a-f]{2}/gi) || []).map((x) => parseInt(x, 16)) : bytesOf(s);
      if (!this.powered() || !(this.reg[0] & 1)) { this.io.log('📡 (paquete perdido: el nRF24 no está escuchando: startListening())'); continue; }
      const pipe = Math.max(0, Math.min(5, +p || 1));
      if (!((this.reg[2] >> pipe) & 1)) { this.io.log(`📡 (paquete perdido: la tubería ${pipe} no está abierta)`); continue; }
      this.io.log(`📡 recibido por la tubería ${pipe}: ${printable(data)}`);
      this.deliver(pipe, data.slice(0, 32));
    }
  }
  tick() { this.poll(); }
}

// ---------------------------------------------------------------- LoRa SX1276/SX1278 (Ra-02)
// Registros en modo LoRa, FIFO de 256 bytes, modos (dormido/espera/TX/RX continuo/RX único),
// IRQ TxDone/RxDone en RegIrqFlags y en DIO0. El tiempo en el aire sale de SF, BW y CR.
// Buzón: texto (o «hex:...») que llega como paquete recibido (RSSI −60, SNR 9).
export class SX1278Dev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.reg = new Uint8Array(0x80);
    this.fifo = new Uint8Array(256);
    this.cmd = -1; this.dioLv = 0;
    this.resetRegs();
    airOf(env).add(this);
  }
  resetRegs() {
    const r = this.reg;
    r.fill(0);
    r[0x01] = 0x09; r[0x06] = 0x6c; r[0x07] = 0x80; r[0x08] = 0x00; r[0x09] = 0x4f; r[0x0e] = 0x80; r[0x0f] = 0x00;
    r[0x1d] = 0x72; r[0x1e] = 0x70; r[0x20] = 0x00; r[0x21] = 0x08; r[0x22] = 0x01; r[0x26] = 0x00; r[0x39] = 0x12; r[0x42] = 0x12;
  }
  hwReset() { this.resetRegs(); this.rxOn = false; }
  pins() { return [...super.pins()]; }
  mode() { return this.reg[0x01] & 7; }
  lora() { return (this.reg[0x01] & 0x80) !== 0; }
  dio() {
    const map = (this.reg[0x40] >> 6) & 3, f = this.reg[0x12];
    const lv = map === 0 ? (f & 0x40 ? 1 : 0) : map === 1 ? (f & 0x08 ? 1 : 0) : 0;
    if (this.cfg.dio0 != null && lv !== this.dioLv) { this.dioLv = lv; this.env.drive(this.cfg.dio0, lv, this.env.now()); }
  }
  freq() { const r = this.reg; return ((r[6] << 16) | (r[7] << 8) | r[8]) * 32e6 / 524288; }
  airTimeMs(n) {
    const sf = this.reg[0x1e] >> 4, bw = [7.8, 10.4, 15.6, 20.8, 31.25, 41.7, 62.5, 125, 250, 500][this.reg[0x1d] >> 4] || 125, cr = ((this.reg[0x1d] >> 1) & 7) + 4;
    const ts = (2 ** sf) / bw;   // ms
    const nPay = 8 + Math.max(Math.ceil((8 * n - 4 * sf + 28 + 16) / (4 * (sf - (sf >= 11 ? 2 : 0)))) * cr, 0);
    return (12.25 + nPay) * ts;
  }
  byte(b) {
    if (this.pendTx && !this.env.at && this.env.now() >= this.pendTx.t) this.finishTx();
    if (this.cmd < 0) { this.cmd = b; this.addr = b & 0x7f; this.wr = (b & 0x80) !== 0; return 0; }
    const a = this.addr;
    let out = 0;
    if (a === 0x00) {
      const p = this.reg[0x0d];
      if (this.wr) this.fifo[p] = b; else out = this.fifo[p];
      this.reg[0x0d] = (p + 1) & 255;
    } else if (this.wr) {
      if (a === 0x12) { this.reg[0x12] &= ~b; this.dio(); }
      else {
        this.reg[a] = b;
        if (a === 0x01) this.setMode();
        if (a === 0x40) this.dio();
      }
      if (a !== 0x00) this.addr = (a + 1) & 0x7f;   // ráfaga
    } else {
      out = a === 0x12 ? this.reg[0x12] : this.reg[a];
      this.addr = (a + 1) & 0x7f;
    }
    return out;
  }
  deselect() { this.cmd = -1; }
  setMode() {
    const m = this.mode();
    if (!this.lora()) return;
    if (m === 3) {   // TX
      const n = this.reg[0x22] || 0, base = this.reg[0x0e];
      const data = [];
      for (let i = 0; i < n; i++) data.push(this.fifo[(base + i) & 255]);
      const ms = this.airTimeMs(n);
      const t = this.env.now() + ms * 1000;
      this.pendTx = { t, data };
      if (this.env.at) this.env.at(t, () => this.finishTx());
    } else if (m === 5 || m === 6) this.rxOn = true;
    else this.rxOn = false;
  }
  finishTx() {
    const p = this.pendTx;
    if (!p || this.dead) return;
    this.pendTx = null;
    this.io.log(`📡 ${(this.freq() / 1e6).toFixed(1)} MHz SF${this.reg[0x1e] >> 4} → ${printable(p.data)}  [${hex(p.data)}]`);
    for (const o of airOf(this.env)) if (o !== this && o instanceof SX1278Dev && !o.dead && Math.abs(o.freq() - this.freq()) < 1e4) o.rxPacket(p.data);
    this.reg[0x12] |= 0x08;   // TxDone
    this.reg[0x01] = (this.reg[0x01] & ~7) | 1;   // vuelve a espera
    this.dio();
  }
  rxPacket(data) {
    if (!this.lora() || !(this.mode() === 5 || this.mode() === 6)) { this.io.log('📡 (paquete perdido: el LoRa no está en recepción)'); return; }
    const base = this.reg[0x0f];
    data.forEach((x, i) => { this.fifo[(base + i) & 255] = x; });
    this.reg[0x10] = base; this.reg[0x13] = data.length;
    const off = this.freq() < 868e6 ? 164 : 157;
    this.reg[0x19] = 9 * 4; this.reg[0x1a] = off - 60;   // SNR 9 dB, RSSI −60 dBm
    this.reg[0x1b] = off - 95;
    this.reg[0x12] |= 0x40;   // RxDone
    if (this.mode() === 6) this.reg[0x01] = (this.reg[0x01] & ~7) | 1;
    this.dio();
  }
  poll(t) {
    if (this.pendTx && !this.env.at && (t ?? this.env.now()) >= this.pendTx.t) this.finishTx();
    for (const l of this.io.lines()) {
      const data = l.startsWith('hex:') ? (l.slice(4).match(/[0-9a-f]{2}/gi) || []).map((x) => parseInt(x, 16)) : bytesOf(l);
      this.io.log(`📡 llega por el aire: ${printable(data)}`);
      this.rxPacket(data);
    }
  }
  tick() { this.poll(); }
}

// ---------------------------------------------------------------- MCP2515 (CAN)
// Órdenes SPI (RESET, READ, WRITE, BIT MODIFY, READ STATUS, RX STATUS, LOAD TX, RTS, READ RX),
// modos (configuración/normal/loopback/escucha), 3 búferes de TX y 2 de RX con INT a LOW.
// Lo que manda el micro sale al registro; el buzón «<id hex>|<bytes hex>» llega como trama
// (id de más de 3 cifras = extendido).
export class MCP2515Dev extends SpiDev {
  constructor(env, cfg) {
    super(env, cfg);
    this.io = new SlotIO(cfg.buf);
    this.reg = new Uint8Array(128);
    this.cmd = -1; this.intLv = 1;
    this.reset();
  }
  reset() { this.reg.fill(0); this.reg[0x0e] = 0x80; this.reg[0x0f] = 0x87; this.updInt(); }
  hwReset() { this.reset(); }
  updInt() {
    const r = this.reg, lv = (r[0x2b] & r[0x2c]) ? 0 : 1;
    if (this.cfg.int != null && lv !== this.intLv) { this.intLv = lv; this.env.drive(this.cfg.int, lv ? null : 0, this.env.now()); }
  }
  write(a, v) {
    const r = this.reg;
    if (a === 0x0f) { r[0x0f] = v; r[0x0e] = (r[0x0e] & 0x1f) | (v & 0xe0); this.io.log(`⚙ modo ${['normal', 'dormido', 'loopback', 'escucha', 'configuración'][v >> 5] || '?'}`); }
    else if (a === 0x0e) return;
    else r[a] = v;
    if ((a & 0x0f) === 0 && a >= 0x30 && a <= 0x50 && (v & 0x08)) this.txBuf((a - 0x30) >> 4);
    if (a === 0x2c || a === 0x2b) this.updInt();
  }
  byte(b) {
    const r = this.reg;
    if (this.cmd < 0) {
      this.cmd = b; this.n = 0;
      if (b === 0xc0) { this.reset(); this.cmd = -2; }
      else if ((b & 0xf8) === 0x80) { for (let k = 0; k < 3; k++) if (b & (1 << k)) this.txBuf(k); this.cmd = -2; }
      else if ((b & 0xf9) === 0x90) { this.ptr = b & 4 ? (b & 2 ? 0x76 : 0x71) : (b & 2 ? 0x66 : 0x61); this.rxb = (b & 4) ? 1 : 0; }
      else if ((b & 0xf8) === 0x40) { const t = (b >> 1) & 3; this.ptr = 0x31 + t * 0x10 + (b & 1 ? 4 : 0); }
      return 0;
    }
    const c = this.cmd;
    let out = 0;
    if (c === 0x03) { if (this.n++ === 0) this.ptr = b; else { out = r[this.ptr & 127]; this.ptr++; } }
    else if (c === 0x02) { if (this.n++ === 0) this.ptr = b; else { this.write(this.ptr & 127, b); this.ptr++; } }
    else if (c === 0x05) { if (this.n === 0) this.ptr = b; else if (this.n === 1) this.mask = b; else this.write(this.ptr, (r[this.ptr] & ~this.mask) | (b & this.mask)); this.n++; }
    else if (c === 0xa0) { const st = (r[0x2c] & 1) | ((r[0x2c] & 2)) | ((r[0x30] & 8) >> 1) | ((r[0x2c] & 4) << 1) | ((r[0x40] & 8) << 1) | ((r[0x2c] & 8) << 2) | ((r[0x50] & 8) << 3) | ((r[0x2c] & 16) << 3); out = st; }
    else if (c === 0xb0) { out = ((r[0x2c] & 3) << 6) | (r[0x61] & 8 ? 0x10 : 0); }
    else if ((c & 0xf9) === 0x90) { out = r[this.ptr & 127]; this.ptr++; }
    else if ((c & 0xf8) === 0x40) { r[this.ptr & 127] = b; this.ptr++; }
    return out;
  }
  deselect() {
    if ((this.cmd & 0xf9) === 0x90) { this.reg[0x2c] &= ~(this.rxb ? 2 : 1); this.updInt(); }
    this.cmd = -1;
  }
  frameOf(base) {
    const r = this.reg;
    const sidh = r[base], sidl = r[base + 1], ext = (sidl & 0x08) !== 0;
    const id = ext ? (((sidh << 3) | (sidl >> 5)) << 18) | ((sidl & 3) << 16) | (r[base + 2] << 8) | r[base + 3] : (sidh << 3) | (sidl >> 5);
    const dlc = r[base + 4] & 15, rtr = (r[base + 4] & 0x40) !== 0;
    return { id, ext, rtr, data: [...r.subarray(base + 5, base + 5 + Math.min(8, dlc))] };
  }
  txBuf(k) {
    const r = this.reg, ctrl = 0x30 + k * 0x10;
    const mode = r[0x0f] >> 5;
    if (mode === 4) return;
    const f = this.frameOf(ctrl + 1);
    r[ctrl] &= ~0x08;
    r[0x2c] |= 4 << k;   // TXnIF
    this.io.log(`🚌 TX ${f.ext ? f.id.toString(16).padStart(8, '0') : f.id.toString(16).padStart(3, '0')} [${f.data.length}] ${hex(f.data)}`);
    if (mode === 2) this.rxFrame(f);
    this.updInt();
  }
  rxFrame(f) {
    const r = this.reg;
    const k = !(r[0x2c] & 1) ? 0 : !(r[0x2c] & 2) ? 1 : -1;
    if (k < 0) { r[0x2d] |= 0x40; return; }   // desbordamiento
    const b = 0x61 + k * 0x10;
    if (f.ext) { r[b] = (f.id >> 21) & 255; r[b + 1] = (((f.id >> 18) & 7) << 5) | 0x08 | ((f.id >> 16) & 3); r[b + 2] = (f.id >> 8) & 255; r[b + 3] = f.id & 255; }
    else { r[b] = (f.id >> 3) & 255; r[b + 1] = (f.id & 7) << 5; r[b + 2] = 0; r[b + 3] = 0; }
    r[b + 4] = (f.rtr ? 0x40 : 0) | f.data.length;
    f.data.forEach((x, i) => { r[b + 5 + i] = x; });
    r[b - 1] = (r[b - 1] & 0xf0) | (f.rtr ? 0x08 : 0);
    r[0x2c] |= 1 << k;
    this.updInt();
  }
  poll() {
    for (const l of this.io.lines()) {
      const [id, d = ''] = l.split('|');
      const data = (d.match(/[0-9a-f]{2}/gi) || []).map((x) => parseInt(x, 16)).slice(0, 8);
      const ids = id.trim();
      const f = { id: parseInt(ids, 16) || 0, ext: ids.length > 3, rtr: false, data };
      if ((this.reg[0x0f] >> 5) === 4) { this.io.log('🚌 (trama perdida: el MCP2515 está en modo configuración)'); continue; }
      this.io.log(`🚌 RX ${ids} [${data.length}] ${hex(data)}`);
      this.rxFrame(f);
    }
  }
  tick() { this.poll(); }
}

// ---------------------------------------------------------------- PN532 (NFC por I2C, 0x24)
// Tramas normales (00 00 FF LEN LCS TFI ... DCS 00), ACK, byte de estado al leer (0x01 = listo) e
// IRQ a LOW con respuesta pendiente. Órdenes: GetFirmwareVersion, SAMConfiguration,
// InListPassiveTarget (tarjeta sobre el lector en Propiedades), InDataExchange (MIFARE: auth A/B,
// leer y escribir bloques sobre la memoria de la tarjeta, como el RC522), RFConfiguration, ReadGPIO.
export class PN532Dev {
  constructor(buf, opt) {
    this.opt = opt; this.queue = []; this.authSector = -1;
    this.hdr = new Int32Array(buf.buffer, buf.byteOffset, 16);
    this.prm = new Float32Array(buf.buffer, buf.byteOffset + 16, 10);
    this.mem = new Uint8Array(buf.buffer, buf.byteOffset + 64, 1024);
    this.irqLv = -1; this.setIrq(false);
  }
  setIrq(on) {
    const e = this.opt.env, p = this.opt.pins?.irq;
    const lv = on ? 0 : 1;
    if (!e || p == null || lv === this.irqLv) return;
    this.irqLv = lv;
    e.drive(p, lv ? 1 : 0, e.now());
  }
  card() { return this.prm[0] > 0.5 ? [...this.mem.subarray(0, 4)] : null; }
  ack() { return [0x00, 0x00, 0xff, 0x00, 0xff, 0x00]; }
  frame(data) {
    const d = [0xd5, ...data];
    const len = d.length, sum = -d.reduce((a, x) => a + x, 0) & 255;
    return [0x00, 0x00, 0xff, len, (-len) & 255, ...d, sum, 0x00];
  }
  write(bytes) {
    const b = [...bytes];
    const i = b.findIndex((x, k) => x === 0x00 && b[k + 1] === 0xff);
    if (i < 0 || b.length < i + 5) return true;
    const len = b[i + 2], body = b.slice(i + 4, i + 4 + len);
    if (body[0] !== 0xd4) return true;
    const resp = this.exec(body[1], body.slice(2));
    this.queue = [this.ack(), resp ? this.frame(resp) : null].filter(Boolean);
    this.setIrq(true);
    return true;
  }
  read(n) {
    const f = this.queue.length ? this.queue[0] : null;
    const out = new Uint8Array(n);
    if (!f) return out;               // estado 0x00: ocupado / nada que leer
    out[0] = 0x01;
    if (n === 1) return out;          // solo pregunta si está listo
    for (let k = 1; k < n; k++) out[k] = f[k - 1] ?? 0;
    this.queue.shift();
    this.setIrq(this.queue.length > 0);
    return out;
  }
  exec(cmd, a) {
    if (cmd === 0x02) return [0x03, 0x32, 0x01, 0x06, 0x07];
    if (cmd === 0x14) return [0x15];
    if (cmd === 0x32) return [0x33];
    if (cmd === 0x0c) return [0x0d, 0xff, 0x00, 0x00];
    if (cmd === 0x4a) {
      const uid = this.card();
      if (!uid) return [0x4b, 0x00];
      this.authSector = -1;
      return [0x4b, 0x01, 0x01, 0x00, 0x04, 0x08, uid.length, ...uid];
    }
    if (cmd === 0x40) {
      const uid = this.card();
      if (!uid) return [0x41, 0x01];
      const op = a[1], blk = a[2];
      if (op === 0x60 || op === 0x61) {
        const t = ((blk >> 2) * 4 + 3) * 16, key = a.slice(3, 9);
        const ref = op === 0x60 ? this.mem.subarray(t, t + 6) : this.mem.subarray(t + 10, t + 16);
        const ok = key.length === 6 && key.every((x, i) => x === ref[i]);
        this.authSector = ok ? blk >> 2 : -1;
        return [0x41, ok ? 0x00 : 0x14];
      }
      if (op === 0x30) { if (this.authSector !== blk >> 2) return [0x41, 0x14]; return [0x41, 0x00, ...this.mem.subarray(blk * 16, blk * 16 + 16)]; }
      if (op === 0xa0) {
        if (this.authSector !== blk >> 2 || blk === 0) return [0x41, 0x14];
        this.mem.set(a.slice(3, 19), blk * 16);
        Atomics.add(this.hdr, 1, 1);
        return [0x41, 0x00];
      }
      return [0x41, 0x27];
    }
    if (cmd === 0x52) return [0x53, 0x00];   // InRelease
    if (cmd === 0x44) return [0x45, 0x00];   // InDeselect
    return [cmd + 1];
  }
}
export { crcA };

// ---------------------------------------------------------------- registro de fábricas
// parámetros de la página en la ranura: Float32 en +16 (slotParams); texto de configuración en +768
const prm = (d) => new Float32Array(d.buf.buffer, d.buf.byteOffset + 16, 10);
const cfgText = (d) => { const a = new Uint8Array(d.buf.buffer, d.buf.byteOffset + 64 + 768, 256); const e = a.indexOf(0); return dec.decode(a.slice(0, e < 0 ? 256 : e)).split('\u0001'); };
const uart = (d) => ({ tx: d.pins.tx, rx: d.pins.rx, baud: d.baud || 9600, buf: d.buf });
const hasUart = (d) => d.buf && (d.pins.tx != null || d.pins.rx != null);
Object.assign(DEVICE_MAKERS, {
  sim800: (env, d) => hasUart(d) && new Sim800Dev(env, uart(d)),
  esp01: (env, d) => hasUart(d) && new Esp01Dev(env, { ...uart(d), ssid: () => { const [ssid, pass] = cfgText(d); return ssid ? { ssid, pass } : null; } }),
  hc12: (env, d) => hasUart(d) && new Hc12Dev(env, { ...uart(d), set: d.pins.a1 }),
  dfplayer: (env, d) => hasUart(d) && new DFPlayerDev(env, { ...uart(d), files: () => Math.max(1, Math.round(prm(d)[0] || 10)), secs: () => Math.max(1, prm(d)[1] || 8) }),
  rs485: (env, d) => hasUart(d) && new Rs485Dev(env, { ...uart(d), de: d.pins.a1, re: d.pins.a2, addr: () => Math.round(prm(d)[0] || 1),
    regs: () => [...prm(d).subarray(1, 9)].map((v) => Math.round(v)), write: (r, v) => { if (r < 8) prm(d)[1 + r] = v; } }),
  nrf24: (env, d) => d.buf && d.pins.cs != null && new NRF24Dev(env, { ...d.pins, buf: d.buf, remote: () => prm(d)[0] > 0.5 }),
  lora: (env, d) => d.buf && d.pins.cs != null && new SX1278Dev(env, { ...d.pins, buf: d.buf }),
  mcp2515: (env, d) => d.buf && d.pins.cs != null && new MCP2515Dev(env, { ...d.pins, buf: d.buf }),
});
I2C_MAKERS.pn532 = (buf, opt) => new PN532Dev(buf, opt);
