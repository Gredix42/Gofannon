// Ejecuta el firmware compilado (.hex) en un ATmega328P emulado con avr8js.
import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portBConfig, portCConfig, portDConfig, PinState,
  AVRUSART, usart0Config, AVRADC, adcConfig, AVRTWI, twiConfig, AVRSPI, spiConfig,
} from 'avr8js';
import { ARDUINO_PORTS } from './board.js';
import { makeDevices, isI2CType, spiTransfer, usesSlot, usesFb } from './mcudev.js';
import { FB, fbView } from './dispdev.js';
import './commdev.js';   // registra los módulos de comunicaciones
import './sensdev.js';   // y los sensores I2C/SPI
import './powerdev.js';   // y los drivers de motores paso a paso
import { I2C, I2CBus, makeI2CDevice, slotView } from './i2cdev.js';

export const FREQ = 16e6;

export function parseHex(text, target) {
  for (const line of text.split('\n')) {
    if (line[0] !== ':') continue;
    const len = parseInt(line.substr(1, 2), 16);
    const addr = parseInt(line.substr(3, 4), 16);
    const type = parseInt(line.substr(7, 2), 16);
    if (type !== 0) continue;
    for (let i = 0; i < len; i++) target[addr + i] = parseInt(line.substr(9 + i * 2, 2), 16);
  }
}

export class AVRRunner {
  constructor(hex, { onSerial } = {}) {
    const flash = new Uint8Array(0x8000);
    parseHex(hex, flash);
    this.program = new Uint16Array(flash.buffer);
    this.cpu = new CPU(this.program);
    this.timers = [new AVRTimer(this.cpu, timer0Config), new AVRTimer(this.cpu, timer1Config), new AVRTimer(this.cpu, timer2Config)];
    this.ports = { B: new AVRIOPort(this.cpu, portBConfig), C: new AVRIOPort(this.cpu, portCConfig), D: new AVRIOPort(this.cpu, portDConfig) };
    // flancos reales de los pines (también los que pone un temporizador, p. ej. la portadora de 38 kHz
    // de IRremote): los reciben los dispositivos que piden edgePins() (emisor IR)
    this.edgeWatch = new Map();
    const nameOf = {};
    for (const [name, [pl, bit]] of Object.entries(ARDUINO_PORTS)) if (!nameOf[pl + bit]) nameOf[pl + bit] = name;
    for (const pl of ['B', 'C', 'D']) this.ports[pl].addListener((value, old) => {
      if (!this.edgeWatch.size) return;
      const ch = value ^ old;
      for (let bit = 0; bit < 8; bit++) if (ch & (1 << bit)) {
        const ds = this.edgeWatch.get(nameOf[pl + bit]);
        if (ds) for (const d of ds) d.onEdge((value >> bit) & 1);
      }
    });
    this.usart = new AVRUSART(this.cpu, usart0Config, FREQ);
    this.usart.onByteTransmit = (b) => {
      onSerial?.(String.fromCharCode(b));
      // un módulo serie con su RX en D1 (TX del Uno) también lo recibe
      for (const d of this.devices || []) if (d.receive && d.cfg?.rx === 'D1') d.receive([b]);
    };
    this.adc = new AVRADC(this.cpu, adcConfig);
    // I2C (TWI): los dispositivos del circuito (pantallas) contestan a nivel de transacción
    this.twi = new AVRTWI(this.cpu, twiConfig, FREQ);
    this.i2cMem = new ArrayBuffer(I2C.SLOT * I2C.SLOTS);
    this.fbMem = new ArrayBuffer(FB.SLOT * FB.SLOTS);
    this.i2c = new I2CBus();
    this.twi.eventHandler = this.twiHandler();
    // SPI por hardware (D13 SCK, D12 MISO, D11 MOSI): contesta el dispositivo con CS a LOW
    this.spi = new AVRSPI(this.cpu, spiConfig, FREQ);
    this.spi.onTransfer = (v) => spiTransfer(this.devices || [], v);
    this.inputs = {}; // último valor digital forzado por pin
    this.devOwned = new Set();   // pines que ahora mismo controla un sensor (eco, DHT, teclado)
    this.devices = [];
    this.devWatch = new Map();
    const PCFG = { B: portBConfig, C: portCConfig, D: portDConfig };
    // Avisa a los sensores en cuanto el programa cambia un pin (DDR/PORT/PIN), al ciclo exacto
    for (const [pname, cfg] of Object.entries(PCFG)) {
      for (const reg of [cfg.DDR, cfg.PORT, cfg.PIN]) {
        const orig = this.cpu.writeHooks[reg];
        this.cpu.writeHooks[reg] = (...a) => {
          if (!this.devWatch.size) return orig(...a);
          const watched = [...this.devWatch.keys()].filter((p) => ARDUINO_PORTS[p]?.[0] === pname);
          const before = watched.map((p) => this.ports[pname].pinState(ARDUINO_PORTS[p][1]));
          const r = orig(...a);
          watched.forEach((p, k) => {
            if (this.ports[pname].pinState(ARDUINO_PORTS[p][1]) !== before[k]) for (const d of this.devWatch.get(p)) d.onPin(p);
          });
          return r;
        };
      }
    }

    // Seguimiento del ciclo de trabajo (PWM): tiempo en alto de cada pin entre fotogramas
    this.duty = {};
    for (const pin of Object.keys(ARDUINO_PORTS)) this.duty[pin] = { high: 0, last: 0, state: false, edges: 0 };
    this.frameStart = 0;
    for (const [pname, port] of Object.entries(this.ports)) {
      port.addListener(() => {
        const now = this.cpu.cycles;
        for (const [pin, [pp, bit]] of Object.entries(ARDUINO_PORTS)) {
          if (pp !== pname) continue;
          const d = this.duty[pin];
          const st = port.pinState(bit) === PinState.High;
          if (st !== d.state) {
            if (d.state) d.high += now - d.last;
            d.edges++;
            d.state = st;
            d.last = now;
          }
        }
      });
    }
  }

  // Ejecuta n ciclos de reloj
  run(cycles) {
    const end = this.cpu.cycles + cycles;
    const cpu = this.cpu;
    while (cpu.cycles < end) {
      avrInstruction(cpu);
      cpu.tick();
    }
  }

  // Estado de cada pin tras el fotograma: modo y tensión media (para PWM)
  sampleAndReset() {
    const now = this.cpu.cycles;
    for (const d of this.devices || []) d.tick?.();
    const span = Math.max(now - this.frameStart, 1);
    const out = {};
    for (const [pin, [pp, bit]] of Object.entries(ARDUINO_PORTS)) {
      const ps = this.ports[pp].pinState(bit);
      const d = this.duty[pin];
      let high = d.high;
      if (d.state) high += now - Math.max(d.last, this.frameStart);
      const freq = d.edges / 2 / (span / FREQ);   // frecuencia de la señal (tone, PWM, servo)
      d.high = 0; d.last = now; d.edges = 0;
      if (ps === PinState.High || ps === PinState.Low) {
        const duty = Math.min(1, Math.max(0, high / span));
        out[pin] = { mode: 'out', duty, v: 5 * duty, peakHigh: duty > 0 || ps === PinState.High, freq };
      } else out[pin] = { mode: ps === PinState.InputPullUp ? 'pullup' : 'in' };
    }
    this.frameStart = now;
    return out;
  }

  // Lee tensiones del circuito y las aplica a las entradas digitales y al ADC
  applyInputs(voltOf, pinStates, adcPins = null) {
    // Canales del ADC (A0-A5 en el Uno; A6/A7 solo analógicos en el Nano)
    for (const [pin, ch] of adcPins || [['A0', 0], ['A1', 1], ['A2', 2], ['A3', 3], ['A4', 4], ['A5', 5]]) {
      this.adc.channelValues[ch] = Math.max(0, Math.min(5, voltOf(pin)));
    }
    for (const [pin, [pp, bit]] of Object.entries(ARDUINO_PORTS)) {
      const st = pinStates[pin];
      const v = voltOf(pin);
      if (st && st.mode !== 'out') {
        const prev = this.inputs[pin];
        let val = prev;
        if (v >= 3.0) val = true;          // VIH = 0,6·Vcc
        else if (v <= 1.5) val = false;    // VIL = 0,3·Vcc
        else if (prev === undefined) val = false;
        if (val !== prev) {
          this.inputs[pin] = val;
          if (!this.devOwned.has(pin)) this.ports[pp].setPin(bit, val);   // si lo controla un sensor, manda él
        }
      }
    }
  }

  twiHandler() {
    const twi = this.twi, bus = this.i2c;
    let addr = -1, tx = null;
    const flush = () => { if (tx && tx.length) bus.write(addr, Uint8Array.from(tx)); tx = null; };
    return {
      start() { flush(); twi.completeStart(); },
      stop() { flush(); addr = -1; twi.completeStop(); },
      connectToSlave(a, write) {
        flush();
        const ack = bus.has(a);
        addr = a;
        tx = write && ack ? [] : null;
        twi.completeConnect(ack);
      },
      writeByte(v) { if (tx) tx.push(v); twi.completeWrite(!!tx); },
      readByte() { const d = bus.read(addr, 1); twi.completeRead(d ? d[0] : 0xff); },
    };
  }

  // Sensores con protocolo de tiempos (src/mcudev.js); pines = 'D7', 'A0'...
  setDevices(list) {
    for (const p of this.devOwned) this.release(p);
    this.devOwned.clear();
    const env = {
      now: () => this.cpu.cycles / (FREQ / 1e6),
      devices: () => this.devices || [],
      pinState: (pin) => {
        const [pp, bit] = ARDUINO_PORTS[pin] || [];
        const ps = pp ? this.ports[pp].pinState(bit) : PinState.Input;
        return { out: ps === PinState.High || ps === PinState.Low, level: ps === PinState.High ? 1 : 0 };
      },
      // tarea programada en tiempo de simulación (µs)
      at: (t, fn) => this.cpu.addClockEvent(fn, Math.max(1, Math.round((t - env.now()) * (FREQ / 1e6)))),
      // byte de un módulo serie hacia el Uno: por la USART si va a D0, o bit a bit (SoftwareSerial)
      uartPush: (dev, pin, b, t) => {
        if (pin == null) return;
        if (pin === 'D0') { env.at(t, () => { this.rx = (this.rx || []).concat([b]); }); return; }
        const bt = dev.bitT;
        env.drive(pin, 0, t);
        for (let k = 0; k < 8; k++) env.drive(pin, (b >> k) & 1, t + (1 + k) * bt);
        env.drive(pin, 1, t + 9 * bt);
      },
      drive: (pin, level, at) => {
        const [pp, bit] = ARDUINO_PORTS[pin] || [];
        if (!pp) return;
        const apply = () => {
          if (level === null) this.release(pin);
          else { this.devOwned.add(pin); this.ports[pp].setPin(bit, !!level); }
        };
        const delay = Math.round((at - env.now()) * (FREQ / 1e6));
        if (delay <= 0) apply();
        else this.cpu.addClockEvent(apply, delay);
      },
    };
    for (const d of this.devices || []) d.dead = true;   // sus tareas programadas se paran
    // los pines SDA/SCL de la cabecera del Uno son A4/A5
    const alias = (p) => (p === 'SDA' ? 'A4' : p === 'SCL' ? 'A5' : p);
    list = list.map((d) => ({ ...d, pins: Object.fromEntries(Object.entries(d.pins || {}).map(([k, v]) => [k, Array.isArray(v) ? v.map(alias) : alias(v)])) }));
    this.devState = list.map(() => [0, 0, 0, 0]);
    // tiras WS2812B: búfer propio por tira (lo lee la página)
    this.ledBufs = list.map((d) => (d.type === 'ws2812' ? { data: new Uint8Array(Math.min(1024, (d.count || 8) * 3)), gen: { v: 0 } } : null));
    list = list.map((d, k) => (this.ledBufs[k] ? { ...d, buf: this.ledBufs[k].data, gen: this.ledBufs[k].gen } : d));
    // el SPI del ATmega328P solo sale por D13/D12/D11
    list = list.map((d) => (usesSlot(d.type) && !isI2CType(d.type) && d.slot >= 0 ? { ...d, buf: slotView(this.i2cMem, 0, d.slot) } : d));
    list = list.map((d) => (usesFb(d.type) && d.fb >= 0 && d.fb < FB.SLOTS ? { ...d, fbuf: fbView(this.fbMem, 0, d.fb) } : d));
    list = list.map((d) => ((d.type === 'mcp3008' || d.type === 'rc522' || d.type === 'sdcard') && !(d.pins.sck === 'D13' && d.pins.miso === 'D12' && d.pins.mosi === 'D11') ? { ...d, pins: { ...d.pins, sck: null } } : d));
    this.devices = makeDevices(env, list, (k, a, b, c = 0, d = 0) => { this.devState[k] = [a, b, c, d]; });
    this.edgeWatch = new Map();
    const alias2 = (p) => (p === 'SDA' ? 'A4' : p === 'SCL' ? 'A5' : p);
    for (const d of this.devices) for (const p of d.edgePins?.() || []) { const k = alias2(p); if (!this.edgeWatch.has(k)) this.edgeWatch.set(k, []); this.edgeWatch.get(k).push(d); }
    // el TWI del ATmega328P solo sale por A4 (SDA) y A5 (SCL), duplicados en los pines SDA/SCL
    const okSda = (p) => p === 'A4' || p === 'SDA', okScl = (p) => p === 'A5' || p === 'SCL';
    this.i2c.set(list.filter((d) => isI2CType(d.type) && okSda(d.pins.sda) && okScl(d.pins.scl))
      .map((d) => ({ addr: d.addr, dev: makeI2CDevice(d.type, slotView(this.i2cMem, 0, d.slot), { ...d, env }) })));
    this.devWatch = new Map();
    for (const d of this.devices) for (const p of d.pins()) { if (!this.devWatch.has(p)) this.devWatch.set(p, []); this.devWatch.get(p).push(d); }
    for (const d of this.devices) d.refresh?.();
  }

  // el sensor suelta el pin: vuelve a mandar lo que diga el circuito
  release(pin) {
    this.devOwned.delete(pin);
    const [pp, bit] = ARDUINO_PORTS[pin] || [];
    if (pp) this.ports[pp].setPin(bit, !!this.inputs[pin]);
  }

  // Entrada serie: cola que se va entregando a la USART cuando acepta bytes
  serialWrite(text) {
    this.rx = (this.rx || []).concat([...text].map((c) => c.charCodeAt(0) & 0xff));
  }

  pumpSerial() {
    if (this.rx?.length && this.usart.writeByte(this.rx[0])) this.rx.shift();
  }
}
