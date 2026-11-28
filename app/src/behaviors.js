import { LCDDev, SSD1306Dev, SH1106Dev } from './i2cdev.js';
import { TFT_MODELS, EPD_MODELS } from './dispdev.js';
import { SlotIO } from './commdev.js';
import { pca9685Out } from './sensdev.js';
// tarjetas RFID virtuales (UID de 4 bytes) para el RC522
// tarjetas: [clave, nombre, UID, claves A no de fábrica ('ndef' = sector 0 A0A1A2A3A4A5 y el resto D3F7D3F7D3F7)]
export const RC522_CARDS = [['none', 'Ninguna', null], ['blanca', 'Tarjeta blanca', [0xa3, 0x5f, 0x12, 0x9c]], ['llavero', 'Llavero azul', [0x04, 0x7b, 0x33, 0xd1]], ['otra', 'Tarjeta desconocida (formateada NFC)', [0x61, 0x22, 0xe0, 0x1b], 'ndef']];
// mandos IR (NEC). keys: [etiqueta, orden]; cols: columnas del dibujo
export const IR_REMOTES = {
  kit17: { name: 'Mando del kit (17 teclas, flechas)', addr: 0x00, cols: 3, keys: [['1', 0x45], ['2', 0x46], ['3', 0x47], ['4', 0x44], ['5', 0x40], ['6', 0x43], ['7', 0x07], ['8', 0x15], ['9', 0x09], ['*', 0x16], ['0', 0x19], ['#', 0x0d], ['', -1], ['▲', 0x18], ['', -1], ['◀', 0x08], ['OK', 0x1c], ['▶', 0x5a], ['', -1], ['▼', 0x52], ['', -1]] },
  mp3: { name: 'Mando «Car MP3» (21 teclas)', addr: 0x00, cols: 3, keys: [['CH−', 0x45], ['CH', 0x46], ['CH+', 0x47], ['⏮', 0x44], ['⏭', 0x40], ['⏯', 0x43], ['−', 0x07], ['+', 0x15], ['EQ', 0x09], ['0', 0x16], ['100+', 0x19], ['200+', 0x0d], ['1', 0x0c], ['2', 0x18], ['3', 0x5e], ['4', 0x08], ['5', 0x1c], ['6', 0x5a], ['7', 0x42], ['8', 0x52], ['9', 0x4a]] },
};
export function rc522Keys(kind) {
  if (kind !== 'ndef') return {};
  const k = { 0: [0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5] };
  for (let s = 1; s < 16; s++) k[s] = [0xd3, 0xf7, 0xd3, 0xf7, 0xd3, 0xf7];
  return k;
}
// Comportamiento de módulos, sensores y reguladores (modelo "module" de la biblioteca).
//
// Cada comportamiento describe:
//   controls   mandos que aparecen en Propiedades (deslizadores, casillas, botones)
//   elements(c, V, s)  elementos eléctricos para el solver a partir de las tensiones de
//              la iteración anterior: V(idPin) = tensión del pin, s = estado del módulo.
//              Devuelve una lista de:
//                ['R', pinA, pinB, ohmios]          resistencia
//                ['V', pinOut, pinRef, voltios, r]  fuente de tensión con resistencia serie
//                ['I', pinDesde, pinHacia, amperios] corriente que entra por pinDesde y sale por pinHacia
//                ['T', pinIn, pinOut, pinRef, voltios, r] regulador: lleva de IN a OUT la corriente
//                                                   que haga falta para que OUT − ref = voltios
//   tick(c, dt, ctx)   estado interno por fotograma (encoder, servo, PIR...)
//   live(c)    líneas para el panel de medidas
//   check(c, warn)     avisos (alimentación, potencia...)
//   mcu        si el módulo habla con el micro con un protocolo de tiempos (mcudev.js)
//
// Los pines se identifican por su id en la ficha (VCC, GND, OUT...).

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const OPEN = null;

// alimentación entre dos pines y si llega al mínimo
function supply(V, plus, minus, vmin) {
  const vs = V(plus) - V(minus);
  return { vs, ok: vs >= vmin };
}

// salida de comparador con pull-up de 10 kΩ (LM393 de los módulos): LOW fuerte o HIGH débil
const cmpOut = (pin, vcc, gnd, low) => (low ? ['R', pin, gnd, 30] : ['R', pin, vcc, 10000]);

export const BEHAVIORS = {
  // ------------------------------------------------------------ temperatura
  lm35: {
    controls: [{ key: 'temp', type: 'range', label: 'Temperatura', min: -55, max: 150, step: 0.5, unit: '°C', def: 25 }],
    elements(c, V) {
      const { vs, ok } = supply(V, '+VS', 'GND', 4);
      const el = [['R', '+VS', 'GND', 80000]];  // ~60 µA de consumo
      if (ok) el.push(['V', 'VOUT', 'GND', clamp(0.01 * (c.props.temp ?? 25), 0, vs - 1.5), 1]);
      return el;
    },
    live: (c) => [`Salida esperada: <b>${(10 * (c.props.temp ?? 25)).toFixed(0)} mV</b> (10 mV/°C)`],
    check(c, warn, V) { if (V('+VS') - V('GND') < 4) warn('El LM35 necesita al menos 4 V en +VS (con 3,3 V no mide bien): usa el TMP36.'); },
  },
  tmp36: {
    controls: [{ key: 'temp', type: 'range', label: 'Temperatura', min: -40, max: 125, step: 0.5, unit: '°C', def: 25 }],
    elements(c, V) {
      const { vs, ok } = supply(V, '+VS', 'GND', 2.7);
      const el = [['R', '+VS', 'GND', 100000]];
      if (ok) el.push(['V', 'VOUT', 'GND', clamp(0.5 + 0.01 * (c.props.temp ?? 25), 0.1, vs - 0.3), 1]);
      return el;
    },
    live: (c) => [`Salida esperada: <b>${(500 + 10 * (c.props.temp ?? 25)).toFixed(0)} mV</b> (500 mV + 10 mV/°C)`],
  },

  // ------------------------------------------------------------ digitales sencillos
  a3144: {
    controls: [{ key: 'magnet', type: 'check', label: 'Imán cerca (polo sur hacia la cara marcada)', def: false }],
    elements(c, V) {
      const { ok } = supply(V, 'VCC', 'GND', 3.8);
      const el = [['R', 'VCC', 'GND', 1100]];
      if (ok && c.props.magnet) el.push(['R', 'OUT', 'GND', 15]);  // colector abierto: hace falta pull-up
      return el;
    },
    live: (c) => [`Salida: <b>${c.props.magnet ? 'LOW (imán)' : 'abierta (sin imán)'}</b> · colector abierto, usa INPUT_PULLUP o 10 kΩ`],
    check(c, warn, V) { if (V('VCC') - V('GND') < 3.8) warn('El A3144 necesita 4,5-24 V: con 3,3 V no funciona (el A3141/AH3144 de 3 V sí).'); },
  },
  fc51: {
    indicator: true,
    controls: [
      { key: 'dist', type: 'range', label: 'Obstáculo a', min: 0, max: 40, step: 0.5, unit: 'cm', def: 30 },
      { key: 'thr', type: 'range', label: 'Alcance (potenciómetro)', min: 2, max: 30, step: 0.5, unit: 'cm', def: 10 },
    ],
    elements(c, V, s) {
      const { ok } = supply(V, 'VCC', 'GND', 3.0);
      s.on = ok && (c.props.dist ?? 30) <= (c.props.thr ?? 10);
      const el = [['R', 'VCC', 'GND', 250]];  // LED IR + LED de alimentación ≈ 20 mA
      if (ok) el.push(cmpOut('OUT', 'VCC', 'GND', s.on));
      return el;
    },
    live: (c, s) => [`OUT: <b>${s.on ? 'LOW (obstáculo)' : 'HIGH (libre)'}</b>`],
  },
  tcrt5000: {
    indicator: true,
    controls: [
      { key: 'refl', type: 'range', label: 'Superficie (0 negra · 1 blanca)', min: 0, max: 1, step: 0.01, unit: '', def: 1 },
      { key: 'thr', type: 'range', label: 'Umbral DO (fracción de VCC)', min: 0.05, max: 0.95, step: 0.01, unit: '', def: 0.5 },
    ],
    elements(c, V, s) {
      const { vs, ok } = supply(V, 'VCC', 'GND', 3.0);
      const el = [['R', 'VCC', 'GND', 250]];
      if (!ok) return el;
      const ao = vs * (0.95 - 0.85 * (c.props.refl ?? 1));  // más reflejo → el fototransistor conduce → AO baja
      s.on = ao < (c.props.thr ?? 0.5) * vs;
      el.push(['V', 'AO', 'GND', ao, 10000], cmpOut('DO', 'VCC', 'GND', s.on));
      return el;
    },
    live: (c, s) => [`DO: <b>${s.on ? 'LOW (blanco/reflejo)' : 'HIGH (negro/lejos)'}</b>`],
  },
  pir: {
    indicator: true,
    controls: [
      { key: 'motion', type: 'hold', label: 'Moverse delante' },
      { key: 'hold', type: 'range', label: 'Tiempo encendido (potenciómetro)', min: 1, max: 30, step: 1, unit: 's', def: 3 },
    ],
    tick(c, dt, ctx, s) {
      s.t = (s.t || 0) + dt;
      if (c.props.motion) s.until = s.t + (c.props.hold ?? 3);
      s.on = s.t < (s.until || 0);
    },
    elements(c, V, s) {
      const { ok } = supply(V, 'VCC', 'GND', 4.5);
      const el = [['R', 'VCC', 'GND', 100000]];
      if (ok) el.push(['V', 'OUT', 'GND', s.on ? 3.3 : 0, 100]);
      return el;
    },
    live: (c, s) => [`OUT: <b>${s.on ? 'HIGH 3,3 V (movimiento)' : 'LOW'}</b>`],
    check(c, warn, V) { const v = V('VCC') - V('GND'); if (v > 0.5 && v < 4.5) warn(`El ${c.part.label || 'HC-SR501'} necesita ${c.part.limits?.vcc_min ?? 4.5} V o más en VCC.`); },
  },
  ir1838: {
    mcu: 'ir',
    controls: [
      { key: 'remote', type: 'select', label: 'Mando', options: Object.entries(IR_REMOTES).map(([k, r]) => [k, r.name]), def: 'kit17' },
      { type: 'remote' },
    ],
    elements(c, V) {
      const { ok } = supply(V, 'VCC', 'GND', 2.5);
      const el = [['R', 'VCC', 'GND', 3000]];
      if (ok) el.push(['R', 'OUT', 'VCC', 50000]);  // en reposo la salida está en alto (activa en bajo)
      return el;
    },
    live: (c, s) => {
      const r = IR_REMOTES[c.props.remote || 'kit17'] || IR_REMOTES.kit17;
      const last = c.props.irLast;
      return [last ? `Última tecla: <b>${last.label}</b> (NEC, dirección 0x${r.addr.toString(16).toUpperCase().padStart(2, '0')}, orden 0x${last.cmd.toString(16).toUpperCase().padStart(2, '0')})${c.props.irHeld ? ' · mantenida (repeticiones cada 108 ms)' : ''}` : 'Pulsa una tecla del mando: el receptor manda la trama NEC por OUT (activa en bajo).',
        s.mcu ? 'Conectado a un pin del micro. Librería: IRremote' : 'Conecta OUT a un pin del micro para leer el mando'];
    },
  },

  // ------------------------------------------------------------ analógicos
  soil: {
    controls: [{ key: 'hum', type: 'range', label: 'Humedad de la tierra', min: 0, max: 100, step: 1, unit: '%', def: 40 }],
    elements(c, V) {
      const { vs, ok } = supply(V, 'VCC', 'GND', 3.0);
      const el = [['R', 'VCC', 'GND', 1000]];
      if (ok) el.push(['V', 'AOUT', 'GND', Math.min(vs - 0.1, 2.95 - 1.75 * (c.props.hum ?? 40) / 100), 1000]);
      return el;
    },
    live: (c) => ['Seco ≈ 2,9 V · mojado ≈ 1,2 V (lleva regulador de 3,3 V)'],
  },
  mq2: {
    indicator: true,
    controls: [
      { key: 'ppm', type: 'log', label: 'Gas/humo', min: 0, max: 4, step: 0.01, unit: 'ppm', def: 0 },
      { key: 'thr', type: 'range', label: 'Umbral DO (potenciómetro)', min: 0.2, max: 4.8, step: 0.05, unit: 'V', def: 2 },
    ],
    elements(c, V, s) {
      const { vs, ok } = supply(V, 'VCC', 'GND', 4.0);
      const el = [['R', 'VCC', 'GND', 33]];  // calentador ≈ 150 mA
      if (!ok) return el;
      const ppm = c.props.ppm ?? 0;
      const ratio = ppm < 1 ? 9.8 : Math.min(9.8, 1.6 * (ppm / 200) ** -0.42);  // Rs/R0 (curva de GLP)
      const rs = 10000 * ratio, rl = 10000;
      const ao = vs * rl / (rl + rs);
      s.on = ao > (c.props.thr ?? 2);
      el.push(['V', 'AO', 'GND', ao, (rs * rl) / (rs + rl)], cmpOut('DO', 'VCC', 'GND', s.on));
      return el;
    },
    live: (c, s) => [`DO: <b>${s.on ? 'LOW (gas)' : 'HIGH'}</b>`],
    check(c, warn, V) { const v = V('VCC') - V('GND'); if (v > 0.5 && v < 4.5) warn(`El ${c.part.label || 'MQ-2'} necesita 5 V para calentar el sensor.`); },
  },
  ky038: {
    indicator: true,
    controls: [
      { key: 'level', type: 'range', label: 'Ruido ambiente', min: 0, max: 100, step: 1, unit: '%', def: 10 },
      { key: 'clap', type: 'hold', label: 'Dar una palmada' },
      { key: 'thr', type: 'range', label: 'Umbral DO (fracción de VCC)', min: 0.5, max: 0.95, step: 0.01, unit: '', def: 0.6 },
    ],
    elements(c, V, s) {
      const { vs, ok } = supply(V, '+', 'GND', 3.0);
      const el = [['R', '+', 'GND', 1000]];
      if (!ok) return el;
      const lvl = c.props.clap ? 100 : (c.props.level ?? 10);
      const ao = vs * (0.5 + 0.45 * lvl / 100);
      s.on = ao > (c.props.thr ?? 0.6) * vs;
      el.push(['V', 'AO', 'GND', ao, 1000], s.on ? ['R', 'DO', '+', 100] : ['R', 'DO', 'GND', 100]);
      return el;
    },
    live: (c, s) => [`DO: <b>${s.on ? 'HIGH (sonido)' : 'LOW'}</b>`],
  },
  acs712: {
    controls: [{ key: 'amps', type: 'range', label: 'Corriente por el borne', min: -5, max: 5, step: 0.01, unit: 'A', def: 0 }],
    elements(c, V) {
      const { vs, ok } = supply(V, 'VCC', 'GND', 4.5);
      const el = [['R', 'VCC', 'GND', 500]];
      if (ok) el.push(['V', 'OUT', 'GND', (vs / 5) * (2.5 + 0.185 * (c.props.amps ?? 0)), 2]);
      return el;
    },
    live: (c) => [`OUT ≈ <b>${(2.5 + 0.185 * (c.props.amps ?? 0)).toFixed(3)} V</b> a 5 V (185 mV/A)`],
  },

  // ------------------------------------------------------------ mandos
  joystick: {
    controls: [
      { key: 'x', type: 'range', label: 'Eje X', min: 0, max: 1, step: 0.01, unit: '', def: 0.5 },
      { key: 'y', type: 'range', label: 'Eje Y', min: 0, max: 1, step: 0.01, unit: '', def: 0.5 },
      { key: 'sw', type: 'hold', label: 'Pulsar el joystick (SW)' },
    ],
    elements(c) {
      const x = clamp(c.props.x ?? 0.5, 0, 1), y = clamp(c.props.y ?? 0.5, 0, 1);
      const el = [
        ['R', '+5V', 'VRX', 10 + (1 - x) * 10000], ['R', 'VRX', 'GND', 10 + x * 10000],
        ['R', '+5V', 'VRY', 10 + (1 - y) * 10000], ['R', 'VRY', 'GND', 10 + y * 10000],
      ];
      if (c.props.sw) el.push(['R', 'SW', 'GND', 0.5]);
      return el;
    },
    live: (c) => ['SW va a GND al pulsar: usa INPUT_PULLUP.'],
  },
  ky040: {
    controls: [
      { type: 'actions', actions: [{ id: 'ccw', label: '⟲ Girar a la izquierda' }, { id: 'cw', label: 'Girar a la derecha ⟳' }] },
      { key: 'sw', type: 'hold', label: 'Pulsar el eje (SW)' },
    ],
    action(c, id, s) { (s.queue ||= []).push(id); },
    // cada paso recorre los 4 estados del código Gray (25 ms cada uno)
    tick(c, dt, ctx, s) {
      s.phaseT = (s.phaseT || 0) + dt;
      if (!s.cur && s.queue?.length) { s.cur = s.queue.shift(); s.phase = 0; s.phaseT = 0; }
      if (s.cur && s.phaseT > 0.025) {
        s.phaseT = 0;
        s.phase++;
        if (s.phase >= 4) { s.pos = (s.pos || 0) + (s.cur === 'cw' ? 1 : -1); s.cur = null; s.phase = 0; }
      }
      const CW = [[0, 1], [0, 0], [1, 0], [1, 1]], CCW = [[1, 0], [0, 0], [0, 1], [1, 1]];
      const [clk, dt2] = s.cur ? (s.cur === 'cw' ? CW : CCW)[s.phase] : [1, 1];
      s.clk = clk; s.dt = dt2;
    },
    elements(c, V, s) {
      const el = [['R', 'CLK', '+', 10000], ['R', 'DT', '+', 10000]];  // pull-ups de la placa
      if (s.clk === 0) el.push(['R', 'CLK', 'GND', 1]);
      if (s.dt === 0) el.push(['R', 'DT', 'GND', 1]);
      if (c.props.sw) el.push(['R', 'SW', 'GND', 1]);
      return el;
    },
    live: (c, s) => [`Pasos dados: <b>${s.pos || 0}</b> · CLK/DT con pull-up de 10 kΩ; SW necesita INPUT_PULLUP`],
  },
  keypad: {
    mcu: 'keypad',
    controls: [{ type: 'keypad', keys: ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'] }],
    elements(c) {
      const el = [];
      const m = c.props.keys || 0;
      for (let k = 0; k < 16; k++) if (m & (1 << k)) el.push(['R', `R${(k >> 2) + 1}`, `C${(k & 3) + 1}`, 100]);
      return el;
    },
    live: (c) => [`Teclas pulsadas: <b>${pressedKeys(c) || 'ninguna'}</b>`],
  },

  // ------------------------------------------------------------ con protocolo de tiempos (mcudev.js)
  hcsr04: {
    mcu: 'hcsr04',
    controls: [{ key: 'cm', type: 'range', label: 'Distancia al objeto', min: 1, max: 450, step: 1, unit: 'cm', def: 50 }],
    elements(c, V) {
      const { ok } = supply(V, 'VCC', 'GND', 4.5);
      const el = [['R', 'VCC', 'GND', 330], ['R', 'TRIG', 'GND', 10000]];
      if (ok) el.push(['V', 'ECHO', 'GND', 0, 100]);  // en reposo ECHO está en LOW
      return el;
    },
    live: (c) => {
      const cm = c.props.cm ?? 50;
      return [cm < 2 || cm > 400 ? '<b>Fuera de alcance</b> (2-400 cm): el eco dura unos 38 ms' : `Eco esperado: <b>${Math.round(cm * 58)} µs</b> (${cm} cm × 58)`];
    },
    check(c, warn, V, s, ctx) {
      const vcc = V('VCC') - V('GND');
      if (vcc > 0.5 && vcc < 4.5) warn(`El ${c.part.label || 'HC-SR04'} necesita 5 V en VCC.`);
      if (ctx?.logic && ctx.logic < 4 && ctx.directTo?.(c, 'ECHO')) warn('ECHO saca 5 V y va directo a un pin de 3,3 V: pon un divisor (1 kΩ / 2 kΩ) o un HC-SR04P de 3,3 V.');
    },
  },
  dht: {
    mcu: 'dht',
    controls: [
      { key: 'temp', type: 'range', label: 'Temperatura', min: -40, max: 80, step: 0.1, unit: '°C', def: 22 },
      { key: 'hum', type: 'range', label: 'Humedad relativa', min: 0, max: 100, step: 0.1, unit: '%', def: 55 },
    ],
    elements(c, V) {
      return [['R', 'VDD', 'GND', 3300]];  // ~1,5 mA midiendo
    },
    live: (c) => [`Responde con ${(c.props.temp ?? 22).toFixed(1)} °C y ${(c.props.hum ?? 55).toFixed(1)} %. DATA necesita pull-up (10 kΩ o INPUT_PULLUP en el micro).`],
    check(c, warn, V) { if (V('VDD') - V('GND') < 3) warn('El sensor DHT necesita 3,3-5 V en VDD.'); },
  },

  // ------------------------------------------------------------ actuadores
  servo: {
    controls: [],
    tick(c, dt, ctx, s) {
      const sig = ctx.signal(c, 'SIG');
      const vs = (c._vOf?.('VCC') ?? 0) - (c._vOf?.('GND') ?? 0);
      s.powered = vs >= 4;
      s.pulse = 0;
      if (sig && sig.duty > 0.001 && sig.duty < 0.5) {
        const period = sig.freq > 0 ? 1 / sig.freq : 0.02;   // sin dato, 50 Hz (librería Servo)
        s.pulse = sig.duty * period * 1e6;                    // µs
      }
      if (s.angle == null) s.angle = 90;
      s.moving = false;
      if (s.powered && s.pulse > 400 && s.pulse < 2800) {
        s.target = clamp((s.pulse - 544) / (2400 - 544) * 180, 0, 180);
        const step = 600 * dt;                                // 0,1 s / 60° a 5 V
        const d = s.target - s.angle;
        if (Math.abs(d) > 0.5) { s.angle += clamp(d, -step, step); s.moving = true; }
      }
    },
    elements(c, V, s) {
      return [['R', 'VCC', 'GND', s.moving ? 25 : 500], ['R', 'SIG', 'GND', 100000]];  // ~200 mA moviéndose
    },
    live: (c, s) => [
      `Ángulo: <b>${Math.round(s.angle ?? 90)}°</b>${s.moving ? ' (moviéndose)' : ''}`,
      `Pulso: <b>${s.pulse ? Math.round(s.pulse) + ' µs' : 'sin señal'}</b> (544 µs = 0°, 2400 µs = 180°)`,
    ],
    check(c, warn, V, s) {
      if (!s.powered) warn('El servo necesita 4,8-6 V en VCC (rojo).');
      else if (s.moving) warn('Al moverse el servo pide unos 200 mA: alimentarlo del pin de 5 V de la placa por USB es justo; con varios, usa fuente aparte.', 'info');
    },
  },
  relay: {
    indicator: true,
    controls: [{ key: 'trigger', type: 'select', label: 'Se activa con', options: [['low', 'IN a LOW (la mayoría)'], ['high', 'IN a HIGH']], def: 'low' }],
    elements(c, V, s) {
      const vs = V('VCC') - V('GND');
      const low = (c.props.trigger ?? 'low') === 'low';
      // entrada: optoacoplador (LED + 1 kΩ hacia VCC) o transistor (1 kΩ + base hacia GND)
      const drive = low ? vs - (V('IN') - V('GND')) > 2.5 : V('IN') - V('GND') > 1.5;
      s.on = drive && vs >= 3.75;
      s.drive = drive;
      const el = [low ? ['R', 'VCC', 'IN', 2200] : ['R', 'IN', 'GND', 4700]];
      if (s.on) el.push(['R', 'VCC', 'GND', 70]);  // bobina ≈ 71 mA
      if (c.part.pins.some((p) => p.id === 'COM')) el.push(['R', 'COM', s.on ? 'NO' : 'NC', 0.05]);
      return el;
    },
    after(c, V, s) {
      if (c.part.pins.some((p) => p.id === 'COM')) s.ic = Math.abs(V('COM') - V(s.on ? 'NO' : 'NC')) / 0.05;
    },
    live: (c, s) => [`Relé: <b>${s.on ? 'ACTIVADO (COM–NO)' : 'en reposo (COM–NC)'}</b>${s.ic != null ? ` · por los contactos: <b>${(s.ic * 1000).toFixed(0)} mA</b>` : ''}`],
    check(c, warn, V, s) {
      if (s.drive && !s.on) warn('Le llega la orden pero la bobina no tiene tensión suficiente (necesita unos 5 V en VCC).');
    },
  },

  // ------------------------------------------------------------ pantallas I2C
  // El micro les habla por I2C (src/i2cdev.js simula el chip a nivel de bus). Aquí solo el
  // consumo y las resistencias de pull-up de 4,7 kΩ que traen los módulos en SDA y SCL.
  oled: {
    mcu: 'ssd1306',
    controls: [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: [['0x3C', '0x3C (la habitual)'], ['0x3D', '0x3D (puente soldado)']], def: '0x3C' }],
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      const lit = s.disp ? new SSD1306Dev(s.disp.buf, s.disp.opt.h).on : false;
      const el = [['R', 'VCC', 'GND', vcc > 1 ? vcc / (lit ? 0.012 : 0.0005) : 1e6]];
      el.push(['R', 'SDA', 'VCC', 4700], ['R', 'SCL', 'VCC', 4700]);
      return el;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 1.65) return ['<b>Sin alimentación</b>'];
      if (!s.disp) return ['Encendida pero sin datos: conecta SDA y SCL al bus I2C del micro'];
      const d = new SSD1306Dev(s.disp.buf, s.disp.opt.h);
      let px = 0;
      for (let y = 0; y < d.height; y++) for (let x = 0; x < 128; x++) if (d.pixel(x, y)) px++;
      return [d.on ? `Pantalla <b>encendida</b> · ${px} píxeles iluminados${d.r[1] ? ' · invertida' : ''}` : 'Pantalla apagada (el firmware aún no la ha iniciado)',
        `Dirección ${c.props.addr || '0x3C'}${s.disp.onBus ? '' : ' · <b>SDA/SCL no están en los pines I2C del micro</b>'}`];
    },
    check(c, warn, V, s) {
      if (s.vcc > 5.6) warn('Más de 5,5 V en VCC: el regulador del módulo no lo aguanta.');
    },
  },
  lcd: {
    mcu: 'lcd',
    controls: [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: [['0x27', '0x27 (PCF8574T)'], ['0x3F', '0x3F (PCF8574AT)']], def: '0x27' }],
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      const bl = s.disp ? new LCDDev(s.disp.buf).r[13] : 1;
      const el = [['R', 'VCC', 'GND', vcc > 1 ? vcc / (bl ? 0.025 : 0.0015) : 1e6]];
      el.push(['R', 'SDA', 'VCC', 4700], ['R', 'SCL', 'VCC', 4700]);
      return el;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.5) return ['<b>Sin alimentación</b>'];
      if (!s.disp) return ['Encendido sin iniciar (una fila de cuadros): conecta SDA y SCL al micro'];
      const d = new LCDDev(s.disp.buf, s.disp.opt.cols, s.disp.opt.rows);
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/ /g, '&nbsp;');
      return [...d.text().map((t) => `<code>${esc(t)}</code>`),
        `Dirección ${c.props.addr || '0x27'} · luz ${d.r[13] ? 'encendida' : 'apagada'}${s.disp.onBus ? '' : ' · <b>SDA/SCL no están en los pines I2C del micro</b>'}`];
    },
    check(c, warn, V, s) {
      if (s.vcc >= 2.5 && s.vcc < 4.5) warn('El LCD necesita unos 5 V: a 3,3 V apenas se ven los caracteres (alimenta VCC a 5 V; las pull-ups a 5 V suelen tolerarse, pero mejor con adaptador de nivel en placas de 3,3 V).');
    },
  },

  // ------------------------------------------------------------ pantallas SPI / en paralelo
  // El chip se simula en src/dispdev.js con los bytes reales; aquí, consumo, retroiluminación,
  // contraste y avisos de niveles lógicos.
  tft: spiDisplay('tft', {
    current: 0.025,
    status(c, s) {
      const d = s.disp, m = TFT_MODELS[c.part.model.variant || 1];
      if (!d?.fb) return 'Encendida sin datos: conecta el bus SPI (SCK, MOSI), CS y DC al micro';
      const r = new Int32Array(d.fb.buffer, d.fb.byteOffset, 16);
      if (!r[3] || r[4]) return `${m.name} ${m.w}×${m.h}: ${r[4] ? 'dormida (falta SLPOUT)' : 'sin encender (falta DISPON)'}${m.white ? ' · se ve en blanco' : ''}`;
      const rot = { 0x00: 'sin girar', 0x20: 'MV', 0x40: 'MX', 0x80: 'MY' };
      return `${m.name} ${m.w}×${m.h} <b>encendida</b> · ${r[1] === 3 ? '18' : '16'} bits/píxel · MADCTL 0x${(r[0] & 0xff).toString(16).padStart(2, '0')}${r[2] ? ' · INVON' : ''}${rot[r[0] & 0xe0] ? '' : ''}`;
    },
  }),
  epd: spiDisplay('epd', {
    current: 0.008, keepsImage: true,
    status(c, s) {
      const d = s.disp, m = EPD_MODELS[c.part.model.variant || 1];
      if (!d?.fb) return 'Sin datos: conecta SCK, MOSI, CS, DC, RES y BUSY al micro';
      const r = new Int32Array(d.fb.buffer, d.fb.byteOffset, 16);
      return `Tinta electrónica ${m.name} · ${r[9]} refresco(s)${r[7] ? ' · dormida (despierta con un reset por RES)' : ''} · la imagen se queda aunque quites la alimentación`;
    },
  }),
  nokia5110: spiDisplay('pcd8544', {
    current: 0.0003, blActiveHigh: true, vmax: 3.6, vlogic: 3.6,
    status(c, s) {
      const d = s.disp;
      if (!d?.buf) return 'Sin datos: conecta CLK, DIN, DC, CE y RST al micro';
      const r = new Int32Array(d.buf.buffer, d.buf.byteOffset, 16);
      const modes = ['en blanco', 'todo negro', 'normal', 'invertida'];
      return `PCD8544 84×48 · ${r[2] ? 'apagada (power-down)' : `modo ${modes[r[3]]}`} · contraste Vop ${r[6]}${r[6] < 30 ? ' (muy bajo: casi no se ve)' : r[6] > 85 ? ' (muy alto: fondo oscuro)' : ''}`;
    },
  }),
  oledspi: spiDisplay('ssd1306s', {
    current: 0.012,
    status(c, s) {
      const d = s.disp;
      if (!d?.buf) return 'Sin datos: conecta D0 (SCK), D1 (MOSI), DC, CS y RES al micro';
      const o = new SSD1306Dev(d.buf, c.part.model.h || 64);
      return o.on ? `SSD1306 por SPI <b>encendida</b>${o.r[1] ? ' · invertida' : ''}` : 'Apagada (el firmware aún no la ha iniciado)';
    },
  }),
  oled1106: {
    mcu: 'sh1106',
    controls: [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: [['0x3C', '0x3C (la habitual)'], ['0x3D', '0x3D']], def: '0x3C' }],
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      const lit = s.disp ? new SH1106Dev(s.disp.buf, 64).on : false;
      return [['R', 'VCC', 'GND', vcc > 1 ? vcc / (lit ? 0.015 : 0.0005) : 1e6], ['R', 'SDA', 'VCC', 4700], ['R', 'SCL', 'VCC', 4700]];
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 1.65) return ['<b>Sin alimentación</b>'];
      if (!s.disp) return ['Encendida pero sin datos: conecta SDA y SCL al bus I2C del micro'];
      const d = new SH1106Dev(s.disp.buf, 64);
      return [d.on ? 'SH1106 128×64 <b>encendida</b> (usa Adafruit_SH1106G o U8g2 SH1106; con la librería del SSD1306 sale desplazada 2 píxeles y con basura en el borde)' : 'Apagada (el firmware aún no la ha iniciado)',
        `Dirección ${c.props.addr || '0x3C'}${s.disp.onBus ? '' : ' · <b>SDA/SCL no están en los pines I2C del micro</b>'}`];
    },
    check(c, warn, V, s) { if (s.vcc > 5.6) warn('Más de 5,5 V en VCC: el regulador del módulo no lo aguanta.'); },
  },
  lcdpar: {
    mcu: 'lcdpar',
    elements(c, V, s) {
      const vdd = V('VDD') - V('VSS');
      s.vcc = vdd;
      // V0: contraste (lo que cuenta es VDD − V0); A/K: LED de la retroiluminación (~3 V, ~20 mA)
      s.contrast = vdd - (V('V0') - V('VSS'));
      const vb = V('A') - V('K');
      s.bl = vb > 2.4 ? Math.min(1, (vb - 2.4) / 0.8) : 0;
      return [['R', 'VDD', 'VSS', vdd > 1 ? vdd / 0.0015 : 1e6], vb > 2.6 ? ['V', 'A', 'K', 2.9, 15] : ['R', 'A', 'K', 1e6], ['R', 'V0', 'VSS', 1e7]];
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.5) return ['<b>Sin alimentación</b> (VDD-VSS)'];
      if (!s.disp?.buf) return ['Encendido sin iniciar (una fila de cuadros): conecta RS, E y D4-D7 al micro'];
      const d = new LCDDev(s.disp.buf, s.disp.opt.cols, s.disp.opt.rows);
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/ /g, '&nbsp;');
      const ct = s.contrast ?? 5;
      return [...d.text().map((t) => `<code>${esc(t)}</code>`),
        `Contraste (VDD−V0): ${ct.toFixed(2)} V${ct < 3 ? ' · <b>no se ve nada: baja V0 (potenciómetro de 10 kΩ o una resistencia a masa)</b>' : ''} · luz ${s.bl ? 'encendida' : 'apagada (A a 5 V con 220 Ω, K a masa)'}`];
    },
    check(c, warn, V, s) {
      if (s.vcc >= 2.5 && s.vcc < 4.5) warn('El HD44780 necesita unos 5 V en VDD: a 3,3 V apenas se ven los caracteres.');
      if (V('A') - V('K') > 4.2) warn('La retroiluminación (A-K) sin resistencia: pon unos 220 Ω en serie con A.');
    },
  },

  // ------------------------------------------------------------ sensores I2C (por registros)
  // El chip se simula en src/i2cdev.js; aquí los mandos (magnitudes que «mide»), el consumo
  // y las pull-ups de 10 kΩ de los módulos.
  bme280: i2cSensor('bme280', 'VIN', [['temp', 'Temperatura', -40, 85, 0.1, '°C', 22], ['press', 'Presión', 300, 1100, 0.5, 'hPa', 1013.25], ['hum', 'Humedad', 0, 100, 1, '%', 50]], ['0x76', '0x77']),
  bmp280: i2cSensor('bmp280', 'VCC', [['temp', 'Temperatura', -40, 85, 0.1, '°C', 22], ['press', 'Presión', 300, 1100, 0.5, 'hPa', 1013.25]], ['0x76', '0x77'], 3.6),
  mpu6050: i2cSensor('mpu6050', 'VCC', [['ax', 'Aceleración X', -2, 2, 0.01, 'g', 0], ['ay', 'Aceleración Y', -2, 2, 0.01, 'g', 0], ['az', 'Aceleración Z', -2, 2, 0.01, 'g', 1],
    ['gx', 'Giro X', -250, 250, 1, '°/s', 0], ['gy', 'Giro Y', -250, 250, 1, '°/s', 0], ['gz', 'Giro Z', -250, 250, 1, '°/s', 0], ['temp', 'Temperatura', -40, 85, 0.5, '°C', 25]], ['0x68', '0x69']),
  ds3231: i2cSensor('ds3231', 'VCC', [['temp', 'Temperatura', -40, 85, 0.25, '°C', 24]], ['0x68']),

  // ------------------------------------------------------------ DS18B20 (1-Wire)
  // El protocolo lo lleva mcudev.js junto al micro; aquí, la temperatura y el consumo.
  ds18b20: {
    mcu: 'ds18b20',
    controls: [{ key: 'temp', type: 'range', label: 'Temperatura', min: -55, max: 125, step: 0.5, unit: '°C', def: 22 }],
    elements(c, V, s) {
      const v = V('VDD') - V('GND');
      s.vdd = v;
      return [['R', 'VDD', 'GND', v > 1 ? v / 0.001 : 1e6]];
    },
    live: (c, s) => [(s.vdd ?? 0) < 3 ? '<b>Sin alimentación</b> (3-5,5 V; el modo parásito no se simula)' : `Mide ${c.props.temp ?? 22} °C${s.mcu ? ' · conectado al micro' : ' · conecta DQ a un pin del micro (con 4,7 kΩ a VDD)'}`],
    // sin la pull-up la línea no sube y OneWire.reset() no encuentra el sensor, como en la realidad
    check(c, warn, V, s) {
      // durante una lectura la línea baja muchas veces: solo avisa si sigue baja ~1 s seguido
      s.lowN = (s.vdd ?? 0) >= 3 && V('DQ') - V('GND') < 0.3 * s.vdd ? (s.lowN || 0) + 1 : 0;
      if (s.lowN > 60) warn('DQ está en bajo en reposo: ¿falta la pull-up de 4,7 kΩ entre DQ y VDD?');
    },
  },

  // ------------------------------------------------------------ pantallas de LED con protocolo propio
  tm1637: {
    mcu: 'tm1637',
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      const lit = s.dev ? [0, 8, 16, 24].reduce((n, sh) => n + popc((s.dev[0] >>> sh) & 0xff), 0) : 0;
      const on = s.dev && s.dev[1] & 8;
      return [['R', 'VCC', 'GND', v > 1 ? v / (0.003 + (on ? lit * 0.0025 * (0.3 + (s.dev[1] & 7) / 10) : 0)) : 1e6], ['R', 'CLK', 'VCC', 10000], ['R', 'DIO', 'VCC', 10000]];
    },
    live: (c, s) => (s.vcc ?? 0) < 2.5 ? ['<b>Sin alimentación</b>'] : [s.dev ? `Dígitos (segmentos): ${[0, 8, 16, 24].map((sh) => ((s.dev[0] >>> sh) & 0xff).toString(16).padStart(2, '0')).join(' ')} · brillo ${s.dev[1] & 7}${s.dev[1] & 8 ? '' : ' · apagado'}` : 'Conecta CLK y DIO a dos pines del micro'],
  },
  max7219: {
    mcu: 'max7219',
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      let lit = 0;
      const on = s.dev && (s.dev[2] >> 4) & 1;
      if (on) lit = popc(s.dev[0] >>> 0) + popc(s.dev[1] >>> 0);
      if (s.dev && (s.dev[2] >> 5) & 1) lit = 64;
      const mA = 8 + lit * 5 * (((s.dev?.[2] ?? 0) & 15) + 1) / 16;   // ≈ 40 mA por fila a tope / 8 LED
      return [['R', 'VCC', 'GND', v > 1 ? v / (mA / 1000) : 1e6], ['R', 'DIN', 'GND', 1e6]];
    },
    live: (c, s) => (s.vcc ?? 0) < 4 ? ['<b>Sin alimentación</b> (4-5,5 V)'] : [s.dev ? `${(s.dev[2] >> 4) & 1 ? 'Encendida' : 'En apagado (shutdown): falta lc.shutdown(0, false)'} · brillo ${s.dev[2] & 15}/15${(s.dev[2] >> 5) & 1 ? ' · modo test' : ''}` : 'Conecta DIN, CS y CLK a tres pines del micro'],
  },
  hx711: {
    mcu: 'hx711',
    controls: [{ key: 'grams', type: 'range', label: 'Peso en la célula', min: -1000, max: 5000, step: 1, unit: 'g', def: 0 }],
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      return [['R', 'VCC', 'GND', v > 1 ? v / 0.0015 : 1e6]];
    },
    live: (c, s) => (s.vcc ?? 0) < 2.6 ? ['<b>Sin alimentación</b>'] : [`Lectura bruta ≈ <b>${hx711Raw(c.props.grams ?? 0)}</b> (tara ≈ 84000, ≈ 420 cuentas por gramo; calibra con set_scale())`],
  },

  // ------------------------------------------------------------ módulos serie (UART)
  // GPS: manda $GPRMC/$GPGGA cada segundo por TX con la posición de Propiedades.
  gps: {
    mcu: 'gps',
    controls: [
      { key: 'fix', type: 'check', label: 'Con cobertura (fix)', def: true },
      { key: 'lat', type: 'range', label: 'Latitud', min: -90, max: 90, step: 0.0001, unit: '°', def: 40.4168 },
      { key: 'lon', type: 'range', label: 'Longitud', min: -180, max: 180, step: 0.0001, unit: '°', def: -3.7038 },
      { key: 'sats', type: 'range', label: 'Satélites', min: 0, max: 12, step: 1, def: 8 },
      { key: 'alt', type: 'range', label: 'Altitud', min: -100, max: 3000, step: 1, unit: 'm', def: 650 },
      { key: 'kmh', type: 'range', label: 'Velocidad', min: 0, max: 200, step: 1, unit: 'km/h', def: 0 },
    ],
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      const el = [['R', 'VCC', 'GND', v > 1 ? v / 0.045 : 1e6]];
      if (v >= 2.7) el.push(['V', 'TX', 'GND', 3.3, 300]);   // reposo de la línea (alto)
      return el;
    },
    live: (c, s) => (s.vcc ?? 0) < 2.7 ? ['<b>Sin alimentación</b>'] : [s.mcu ? `Mandando NMEA a 9600 baudios${(c.props.fix ?? true) ? ` · ${(c.props.lat ?? 40.4168).toFixed(4)}, ${(c.props.lon ?? -3.7038).toFixed(4)}` : ' · sin cobertura (la vida real: minutos al aire libre)'}` : 'Conecta TX del GPS al RX del micro (SoftwareSerial, Serial1/Serial2)'],
  },
  // HC-05: puente serie con un «móvil» simulado. Lo que escribe el micro aparece aquí y lo que
  // escribes en Propiedades le llega al micro.
  hc05: {
    mcu: 'hc05',
    controls: [{ key: 'msg', type: 'send', label: 'Enviar desde el móvil' }],
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      const el = [['R', 'VCC', 'GND', v > 1 ? v / 0.03 : 1e6]];
      if (v >= 3.6) { el.push(['V', 'TXD', 'GND', 3.3, 300]); el.push(['V', 'STATE', 'GND', 3.3, 1000]); }
      return el;
    },
    action(c, id, s, text) {
      if (id !== 'send' || !s.disp || text == null) return;
      const r = new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16);
      const data = new Uint8Array(s.disp.buf.buffer, s.disp.buf.byteOffset + 64, 256);
      for (const ch of new TextEncoder().encode(text)) { data[r[5] & 255] = ch; r[5]++; }
      s.term = (s.term || '') + `→ ${text}\n`;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 3.6) return ['<b>Sin alimentación</b> (3,6-6 V)'];
      if (s.disp) {
        const r = new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16);
        const data = new Uint8Array(s.disp.buf.buffer, s.disp.buf.byteOffset + 64 + 256, 512);
        s.seen ??= r[7];
        let txt = '';
        while (s.seen < r[7]) { txt += String.fromCharCode(data[s.seen & 511]); s.seen++; }
        if (txt) s.term = ((s.term || '') + txt).slice(-400);
      }
      const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      return [s.mcu ? 'Emparejado con el móvil (STATE en alto)' : 'Conecta TXD al RX del micro y RXD a su TX', `<pre class="term">${esc(s.term || '(sin datos)')}</pre>`];
    },
    check(c, warn, V, s) { if (V('RXD') - V('GND') > 3.6) warn('RXD del HC-05 recibe más de 3,3 V: usa un divisor 1 kΩ/2 kΩ desde el TX de un Arduino de 5 V.'); },
  },

  // ------------------------------------------------------------ potencia y motores
  // Driver paso a paso STEP/DIR (A4988, DRV8825): el micro da los pulsos (src/powerdev.js); aquí
  // el micropaso (MS1-3 / M0-2), la habilitación, el consumo y el giro del motor conectado a 1A/1B/2A/2B
  stepdrv: {
    mcu: 'stepdir',
    params: (c) => ({ mask: c._bs?.enabled ? 1 : 0 }),
    elements(c, V, s) {
      const m = c.part.model, g = V('GND');
      const vm = V('VMOT') - g, vdd = m.noVdd ? (vm > 8 ? 5 : 0) : V('VDD') - g;
      s.vcc = vdd; s.vm = vm;
      const hi = (p) => V(p) - g > Math.min(2.2, vdd * 0.6);
      const pins = m.ms || ['MS1', 'MS2', 'MS3'];
      const code = (hi(pins[0]) ? 1 : 0) | (hi(pins[1]) ? 2 : 0) | (hi(pins[2]) ? 4 : 0);
      s.micro = (m.msTable || [1, 2, 4, 8, 1, 1, 1, 16])[code] || 1;
      s.enabled = vdd > 2.5 && vm > (m.vmMin || 8) && hi('RESET') && hi('SLEEP');
      const el = [m.noVdd ? ['R', 'FAULT', 'VMOT', 1e6] : ['R', 'VDD', 'GND', vdd > 1 ? vdd / 0.005 : 1e6], ['R', pins[0], 'GND', 100000], ['R', pins[1], 'GND', 100000], ['R', pins[2], 'GND', 100000]];
      if (m.sleepPullup) el.push(['R', 'SLEEP', 'VDD', 10000]);
      if (s.enabled && !hi('ENABLE')) el.push(['R', 'VMOT', 'GND', Math.max(1, vm / (c.props.ilim ?? 1))]);
      return el;
    },
    controls: [{ key: 'ilim', type: 'range', label: 'Límite de corriente (potenciómetro Vref)', min: 0.1, max: 2.2, step: 0.05, unit: 'A', def: 1 }],
    tick(c, dt, ctx, s) {
      s.angle = ((s.steps || 0) / (200 * (s.micro || 1))) * 360;
      ctx.setSignal(c, '1A', { stepAngle: s.angle, on: !!s.enabled });
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.5) return ['<b>Sin alimentación lógica</b> (VDD 3-5,5 V)'];
      if ((s.vm ?? 0) < (c.part.model.vmMin || 8)) return [`<b>Sin tensión de motor</b> (VMOT ${c.part.model.vmMin || 8}-35 V con 100 µF)`];
      if (!s.enabled) return ['<b>Deshabilitado</b>: RESET y SLEEP tienen que estar en alto (suelen unirse entre sí)'];
      return [`Pasos: <b>${s.steps || 0}</b> (1/${s.micro} de paso) → eje a <b>${(((s.angle || 0) % 360) + 360) % 360 | 0}°</b>`, `Límite de corriente ${c.props.ilim ?? 1} A por bobina (ajústalo con el potenciómetro: Vref)`];
    },
    check(c, warn, V, s) { if ((s.vm ?? 0) > 35.5) warn('Más de 35 V en VMOT: el driver se rompe.'); if ((c.props.ilim ?? 1) > (c.part.model.imax || 1.5)) warn(`Sin disipador, el driver no da más de ${c.part.model.imax || 1.5} A por bobina: se calienta y se apaga.`); },
  },
  nema17: {
    tick(c, dt, ctx, s) {
      const sig = ctx.signal(c, '1A');
      s.on = !!sig?.on;
      if (sig?.stepAngle != null) s.angle = sig.stepAngle;
    },
    elements: () => [['R', '1A', '1B', 2.8], ['R', '2A', '2B', 2.8]],
    live: (c, s) => [`Eje: <b>${(((s.angle || 0) % 360) + 360) % 360 | 0}°</b>${s.on ? ' (con par: el driver lo sujeta)' : ' (sin corriente: gira libre)'}`, '200 pasos por vuelta (1,8°). Las bobinas son 1A-1B y 2A-2B: si van mal emparejadas vibra sin girar.'],
  },
  tb6612: hbridge({ vm: 'VM', vcc: 'VCC', drop: 0.15, stby: 'STBY', ch: [['PWMA', 'AIN1', 'AIN2', 'AO1', 'AO2'], ['PWMB', 'BIN1', 'BIN2', 'BO1', 'BO2']], info: 'TB6612FNG: MOSFET, 1,2 A por canal (3,2 A de pico). STBY a HIGH para activarlo; la velocidad va por PWM en PWMA/PWMB.' }),
  l9110: hbridge({ vm: 'VCC', vcc: 'VCC', drop: 0.3, ch: [[null, 'A-IA', 'A-IB', 'MA1', 'MA2'], [null, 'B-IA', 'B-IB', 'MB1', 'MB2']], pwmIn: true, info: 'L9110S: 800 mA por canal. La velocidad se da con PWM en una entrada y la otra a LOW.' }),
  irf520: {
    indicator: true,
    elements(c, V, s) {
      const vg = V('SIG') - V('GND');
      s.vg = vg;
      // IRF520 (no es de nivel lógico): con 5 V conduce a medias; con 3,3 V casi nada
      const rds = vg >= 9 ? 0.27 : vg >= 4.5 ? 1.2 + (9 - vg) * 0.8 : vg >= 3.6 ? 20 : vg >= 3 ? 300 : 1e7;
      s.on = rds < 10;
      return [['R', 'SIG', 'GND', 10000], ['R', 'V-', 'GND', rds], ['R', 'VIN', 'V+', 0.01]];
    },
    after(c, V, s) { s.i = (V('V+') - V('V-')) > 0 ? (V('V-') - V('GND')) / Math.max(0.27, 1) : 0; },
    live: (c, s) => [`Puerta a ${(s.vg ?? 0).toFixed(1)} V → ${s.on ? '<b>conduce</b>' : '<b>cortado</b>'}`, 'El IRF520 necesita unos 10 V en la puerta para conducir del todo: con 5 V se calienta con cargas de más de 1 A y con 3,3 V apenas conduce. Para Arduino es mejor un IRLZ44N o un módulo con MOSFET de nivel lógico.'],
  },
  ssr: {
    indicator: true,
    elements(c, V, s) {
      const vin = V('DC+') - V('DC-'), ch = V('CH1') - V('DC-');
      s.on = vin > 4 && ch < 1.5;   // el módulo se activa con CH1 a LOW
      return [['R', 'DC+', 'DC-', vin > 1 ? vin / 0.01 : 1e6], ['R', 'CH1', 'DC+', 10000], ['R', 'SW1', 'SW2', s.on ? 0.5 : 1e7]];
    },
    live: (c, s) => [`Relé de estado sólido: <b>${s.on ? 'cerrado' : 'abierto'}</b> (CH1 a LOW = activado)`, 'G3MB-202P: solo para corriente ALTERNA (100-240 V, 2 A). Con continua no se vuelve a abrir.'],
  },
  esc: {
    tick(c, dt, ctx, s) {
      const sig = ctx.signal(c, 'SIG');
      let us = 0;
      if (sig && sig.duty > 0.001 && sig.duty < 0.5) us = sig.duty * (sig.freq > 0 ? 1 / sig.freq : 0.02) * 1e6;
      s.us = us;
      const vb = s.vb || 0;
      if (vb < 6 || !us) { s.armed = false; s.armT = 0; s.thr = 0; }
      else if (!s.armed) { if (us < 1100) { s.armT = (s.armT || 0) + dt; if (s.armT > 1.5) s.armed = true; } else s.armT = 0; }
      const thr = s.armed ? clamp((us - 1100) / 800, 0, 1) : 0;
      s.thr = (s.thr || 0) + (thr - (s.thr || 0)) * Math.min(1, dt * 4);
      s.rpm = s.thr * (c.part.model.kv || 1000) * vb;
      s.angle = ((s.angle || 0) + (s.rpm / 60) * 360 * dt / 60) % 360;
    },
    elements(c, V, s) {
      const vb = V('BAT+') - V('BAT-');
      s.vb = vb;
      const iMot = (s.thr || 0) ** 2 * (c.part.model.imax || 20);
      s.i = iMot;
      const el = [['R', 'SIG', 'GND', 50000], ['R', 'BAT+', 'BAT-', vb > 1 ? vb / Math.max(0.05, iMot) : 1e6]];
      if (vb >= 6) el.push(['V', '5V', 'GND', 5, 0.1]);
      return el;
    },
    live: (c, s) => {
      if ((s.vb ?? 0) < 6) return ['<b>Sin batería</b> (BAT+/BAT− 2-4 S LiPo, 7,4-16,8 V)'];
      if (!s.us) return ['Sin señal en SIG: manda pulsos de servo (librería Servo: writeMicroseconds)'];
      if (!s.armed) return [`Armando: deja 1000 µs al menos 1,5 s (ahora ${Math.round(s.us)} µs)`];
      return [`Pulso ${Math.round(s.us)} µs → acelerador <b>${Math.round((s.thr || 0) * 100)} %</b> · ${Math.round(s.rpm || 0)} rpm · ${(s.i || 0).toFixed(1)} A`, 'El BEC da 5 V (hasta 2 A) por el cable rojo del conector de señal. ¡Quita la hélice para probar!'];
    },
    check(c, warn, V, s) { if ((s.i || 0) > (c.part.model.imax || 20) * 0.9) warn('El ESC va al límite de corriente: el motor y el ESC se calientan.'); },
  },
  solenoid: {
    elements(c, V, s) { return [['R', '+', '-', c.part.model.r || 30]]; },
    after(c, V, s) { s.v = V('+') - V('-'); s.i = s.v / (c.part.model.r || 30); s.on = Math.abs(s.v) > (c.part.model.vpull || 8); },
    live: (c, s) => [`${s.on ? '<b>Activado</b> (vástago dentro)' : 'En reposo'} · ${((s.i || 0) * 1000).toFixed(0)} mA`, 'Bobina: pon un diodo 1N4007 en paralelo (al revés) y actívala con un MOSFET o un relé.'],
    check(c, warn, V, s) { if (s.on && c.part.model.directWarn) warn('El solenoide pide unos 400 mA: nunca directo a un pin del micro.'); },
  },
  buck: dcdc({ boost: false, min: 1.25, max: 35, def: 5, eff: 0.88, imax: 3, info: 'LM2596: reductor de 3 A. Gira el potenciómetro para ajustar la salida (mide antes de conectar la carga). Entrada al menos 1,5 V por encima de la salida.' }),
  boost: dcdc({ boost: true, min: 5, max: 28, def: 12, eff: 0.9, imax: 1, info: 'MT3608: elevador de 2 A de pico. La salida nunca baja de la entrada (si la carga pide mucho, cae).' }),
  tp4056: {
    indicator: false,
    elements(c, V, s) {
      const vin = V('IN+') - V('IN-'), vb = V('B+') - V('B-');
      s.vin = vin; s.vb = vb;
      const el = [['R', 'OUT+', 'B+', 0.05], ['R', 'OUT-', 'B-', 0.05], ['R', 'IN+', 'IN-', vin > 1 ? vin / 0.002 : 1e6]];
      s.charging = false; s.done = false;
      if (vin >= 4.4 && vb > 0.5) {
        if (vb < 4.15) { const i = vb < 2.9 ? 0.13 : (c.part.model.ichg || 1); el.push(['I', 'B-', 'B+', i], ['I', 'IN+', 'IN-', i * vb / (0.85 * vin)]); s.charging = true; s.ichg = i; }
        else { el.push(['V', 'B+', 'B-', 4.2, 0.5]); s.done = true; }
      }
      return el;
    },
    live: (c, s) => [(s.vin ?? 0) < 4.4 ? 'Sin entrada de 5 V (USB o IN+/IN−)' : (s.vb ?? 0) < 0.5 ? 'Sin batería en B+/B−' : s.charging ? `<b>Cargando</b> a ${((s.ichg || 0) * 1000).toFixed(0)} mA (LED rojo) · batería ${(s.vb ?? 0).toFixed(2)} V` : '<b>Cargada</b> (LED azul) · 4,2 V',
      'Corriente de carga fijada por RPROG (1,2 kΩ = 1 A). OUT+/OUT− llevan la protección DW01 (sobredescarga a 2,5 V).'],
  },
  lipo: {
    controls: [{ key: 'soc', type: 'range', label: 'Carga inicial', min: 0, max: 100, step: 1, unit: '%', def: 80, rerender: false }],
    elements(c, V, s) {
      const m = c.part.model;
      if (s.socNow == null || s.socKey !== c.props.soc) { s.socNow = (c.props.soc ?? 80) / 100; s.socKey = c.props.soc; }
      const x = clamp(s.socNow, 0, 1);
      const ocv = (3.0 + 1.2 * x - 0.35 * (1 - x) ** 4 + 0.08 * Math.sin(x * Math.PI)) * (m.cells || 1);
      s.ocv = ocv;
      return [['V', '+', '-', ocv, (m.rint || 0.08) * (m.cells || 1)]];
    },
    after(c, V, s) { s.i = (s.ocv - (V('+') - V('-'))) / ((c.part.model.rint || 0.08) * (c.part.model.cells || 1)); c._current = Math.abs(s.i); },
    tick(c, dt, ctx, s) { s.socNow = clamp((s.socNow ?? 0.8) - ((s.i || 0) * dt) / 3600 / (c.part.model.mah / 1000), 0, 1); },
    live: (c, s) => [`Carga: <b>${Math.round((s.socNow ?? 0.8) * 100)} %</b> · ${(s.ocv ?? 0).toFixed(2)} V en vacío · ${(s.i ?? 0) >= 0 ? 'da' : 'recibe'} ${Math.abs((s.i ?? 0) * 1000).toFixed(0)} mA`, `${c.part.model.mah} mAh (el tiempo de la simulación es el real: una batería tarda horas en vaciarse)`],
    check(c, warn, V, s) { if ((s.socNow ?? 1) < 0.05) warn('La batería está casi vacía: por debajo de 3 V por celda se estropea.'); if ((s.i ?? 0) > (c.part.model.imax || 3)) warn(`Le piden más de ${c.part.model.imax || 3} A a la batería.`); },
  },

  // emisor IR KY-005: LED de 940 nm; las tramas NEC las decodifica src/powerdev.js (IRTx)
  irtx: {
    mcu: 'irtx',
    elements(c, V, s) { const v = V('S') - V('GND'); return [v > 1.25 ? ['V', 'S', 'GND', 1.2, 150] : ['R', 'S', 'GND', 1e6]]; },   // LED + 150 Ω del módulo
    after(c, V, s) { s.i = Math.max(0, (V('S') - V('GND') - 1.2) / 150); },
    tick(c, dt, ctx, s) {
      if ((s.irSent || 0) !== (s.seen || 0)) { s.seen = s.irSent; s.flash = 0.2; }
      else s.flash = Math.max(0, (s.flash || 0) - dt);
    },
    live: (c, s) => [`Tramas NEC enviadas: <b>${s.irSent || 0}</b>${s.irSent ? ` · última: dirección 0x${((s.irLast >> 8) & 255).toString(16).padStart(2, '0')}, orden 0x${(s.irLast & 255).toString(16).padStart(2, '0')}` : ''}`,
      'IRremote: IrSender.begin(pin); IrSender.sendNEC(0x00, 0x45, 0). Los receptores IR (VS1838B) del circuito reciben lo que envía. La luz es invisible: en el 3D se ve como la vería la cámara de un móvil.'],
  },

  // ------------------------------------------------------------ módulos analógicos/digitales (LM393)
  // AO: tensión según la magnitud; DO: salida del comparador (LOW al pasar el umbral del potenciómetro)
  ldr: anaMod({ key: 'lux', label: 'Luz', type: 'log', min: -1, max: 5, step: 0.01, unit: 'lx', def: 300,
    ao: (x, vs) => { const r = 10000 * Math.pow(Math.max(x, 0.1) / 10, -0.7); return vs * r / (r + 10000); }, doLowWhen: 'below', thrDef: 2.5,
    note: 'Con más luz baja AO (LDR a GND). DO pasa a LOW cuando hay luz de sobra.' }),
  flame: anaMod({ key: 'fire', label: 'Llama (infrarrojo)', min: 0, max: 100, step: 1, unit: '%', def: 0,
    ao: (x, vs) => vs * (0.98 - 0.9 * x / 100), doLowWhen: 'below', thrDef: 2.5, note: 'Detecta la luz IR de una llama a 20-80 cm (760-1100 nm). DO a LOW con fuego.' }),
  rain: anaMod({ key: 'wet', label: 'Agua en la placa', min: 0, max: 100, step: 1, unit: '%', def: 0,
    ao: (x, vs) => vs * (0.98 - 0.75 * x / 100), doLowWhen: 'below', thrDef: 3, note: 'Seca ≈ VCC; mojada baja. Aliméntalo solo al medir para que no se corroa.' }),
  waterlevel: anaMod({ key: 'mm', label: 'Nivel de agua', min: 0, max: 40, step: 0.5, unit: 'mm', def: 0, aoPin: 'S', noDo: true, vcc: '+', gnd: '-',
    ao: (x, vs) => vs * 0.68 * Math.min(1, x / 40) ** 0.8, note: 'S sube con el nivel (0-40 mm). Aliméntalo solo al medir (corrosión).' }),
  uv: anaMod({ key: 'uvi', label: 'Índice UV', min: 0, max: 11, step: 0.1, unit: '', def: 0, aoPin: 'OUT', noDo: true,
    ao: (x, vs) => Math.min(vs - 0.2, x * 0.1), note: 'GUVA-S12SD: índice UV ≈ V(OUT) / 0,1 V.' }),
  ntc: anaMod({ key: 'temp', label: 'Temperatura', min: -40, max: 125, step: 0.5, unit: '°C', def: 22, aoPin: 'S', noDo: true, vcc: 'VCC', gnd: 'GND',
    ao: (t, vs) => { const r = 10000 * Math.exp(3950 * (1 / (t + 273.15) - 1 / 298.15)); return vs * 10000 / (r + 10000); }, rOut: 5000,
    note: 'NTC de 10 kΩ (B = 3950) con 10 kΩ fija: T = 1/(ln(R/10k)/3950 + 1/298,15) − 273,15.' }),
  pulse: {
    controls: [{ key: 'bpm', type: 'range', label: 'Pulso', min: 0, max: 200, step: 1, unit: 'lpm', def: 72 }],
    tick(c, dt, ctx, s) { s.ph = ((s.ph || 0) + dt * (c.props.bpm ?? 72) / 60) % 1; },
    elements(c, V, s) {
      const { vs, ok } = supply(V, '+', '-', 3);
      const p = s.ph || 0;
      const beat = (c.props.bpm ?? 72) > 0 ? Math.exp(-((p - 0.1) ** 2) / 0.002) * 0.9 + Math.exp(-((p - 0.3) ** 2) / 0.004) * 0.25 : 0;
      return [['R', '+', '-', 1500], ...(ok ? [['V', 'S', '-', vs * (0.5 + 0.25 * beat), 1000]] : [])];
    },
    live: (c) => [`Sensor de pulso: ${c.props.bpm ?? 72} latidos por minuto (señal en S alrededor de VCC/2). Librería PulseSensor Playground.`],
  },
  tilt: digMod({ key: 'tilt', label: 'Inclinado', lowWhen: false, note: 'SW-520D: bola metálica; DO cambia al inclinarlo.' }),
  vibration: digMod({ key: 'vib', label: 'Vibración', hold: true, lowWhen: false, note: 'SW-420: DO pasa a HIGH mientras vibra.' }),
  reed: digMod({ key: 'mag', label: 'Imán cerca', lowWhen: true, note: 'Reed: con el imán cerca DO baja (y se enciende el LED).' }),
  touch: digMod({ key: 'touch', label: 'Tocar', hold: true, lowWhen: false, outPin: 'I/O', activeHigh: true, note: 'TTP223: I/O a HIGH mientras lo tocas (modo por defecto, sin enclavar).' }),

  vdiv: {
    elements: () => [['R', 'VIN', 'S', 30000], ['R', 'S', 'GND', 7500]],
    live: (c, s) => ['S = VIN / 5 (divisor de 30 kΩ y 7,5 kΩ). Con un micro de 3,3 V mide hasta 16,5 V.'],
  },
  // ------------------------------------------------------------ sensores I2C (src/sensdev.js)
  bh1750: i2cSensor2('bh1750', 'VCC', [['lux', 'Luz', 0, 65000, 1, 'lx', 300]], { addr: (V) => (V('ADDR') - V('GND') > 1.4 ? 0x5c : 0x23), info: 'ADDR a GND = 0x23, a VCC = 0x5C. Librería BH1750 (claws).' }),
  sht31: i2cSensor2('sht31', 'VIN', [['temp', 'Temperatura', -40, 125, 0.1, '°C', 22], ['hum', 'Humedad', 0, 100, 0.5, '%', 50]], { addrs: ['0x44', '0x45'], info: 'Librería Adafruit_SHT31: sht31.begin(0x44).' }),
  aht20: i2cSensor2('aht20', 'VIN', [['temp', 'Temperatura', -40, 85, 0.1, '°C', 22], ['hum', 'Humedad', 0, 100, 0.5, '%', 50]], { info: 'I2C 0x38. Librería Adafruit_AHTX0 (vale para AHT10 y AHT20).' }),
  htu21: i2cSensor2('htu21', 'VIN', [['temp', 'Temperatura', -40, 125, 0.1, '°C', 22], ['hum', 'Humedad', 0, 100, 0.5, '%', 50]], { info: 'I2C 0x40. Librería Adafruit_HTU21DF.' }),
  si7021: i2cSensor2('si7021', 'VIN', [['temp', 'Temperatura', -40, 125, 0.1, '°C', 22], ['hum', 'Humedad', 0, 100, 0.5, '%', 50]], { info: 'I2C 0x40. Librería Adafruit_Si7021.' }),
  bmp180: i2cSensor2('bmp180', 'VIN', [['temp', 'Temperatura', -40, 85, 0.1, '°C', 22], ['press', 'Presión', 300, 1100, 0.5, 'hPa', 1013.25]], { info: 'I2C 0x77. Librería Adafruit_BMP085 (vale para BMP180).' }),
  tcs34725: i2cSensor2('tcs34725', 'VIN', [['r', 'Rojo del objeto', 0, 255, 1, '', 200], ['g', 'Verde', 0, 255, 1, '', 60], ['b', 'Azul', 0, 255, 1, '', 40], ['lux', 'Luz', 0, 2000, 1, 'lx', 400]],
    { info: 'I2C 0x29. Librería Adafruit_TCS34725 (getRawData, calculateColorTemperature).', extra: () => [['R', 'LED', 'GND', 220]] }),
  mlx90614: i2cSensor2('mlx90614', 'VIN', [['obj', 'Objeto', -70, 380, 0.1, '°C', 36.5], ['amb', 'Ambiente', -40, 125, 0.1, '°C', 23]], { info: 'I2C 0x5A. Librería Adafruit_MLX90614 (readObjectTempC, readAmbientTempC).' }),
  qmc5883: i2cSensor2('qmc5883', 'VCC', [['heading', 'Rumbo (0 = norte)', 0, 359, 1, '°', 0], ['bz', 'Campo vertical', -60, 60, 1, 'µT', 40]], { info: 'GY-271 con QMC5883L (0x0D, librería QMC5883LCompass). Los antiguos con HMC5883L van en 0x1E.' }),
  hmc5883: i2cSensor2('hmc5883', 'VCC', [['heading', 'Rumbo (0 = norte)', 0, 359, 1, '°', 0], ['bz', 'Campo vertical', -60, 60, 1, 'µT', 40]], { info: 'I2C 0x1E. Librería Adafruit_HMC5883_U.' }),
  vl53l0x: i2cSensor2('vl53l0x', 'VIN', [['mm', 'Distancia', 30, 2000, 1, 'mm', 250]], { info: 'I2C 0x29. Librería VL53L0X de Pololu (sensor.init(); sensor.readRangeSingleMillimeters()). XSHUT a LOW lo apaga.' }),
  sgp30: i2cSensor2('sgp30', 'VIN', [['eco2', 'eCO2', 400, 8000, 10, 'ppm', 400], ['tvoc', 'TVOC', 0, 2000, 5, 'ppb', 0]], { info: 'I2C 0x58. Librería Adafruit_SGP30 (begin, IAQinit, IAQmeasure).' }),
  ds1307: i2cSensor2('ds1307', 'VCC', [], { info: 'Reloj DS1307 (0x68) con pila: librería RTClib (RTC_DS1307). Va con la hora del ordenador.' }),
  ina219: {
    mcu: 'ina219',
    controls: [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: [['0x40', '0x40'], ['0x41', '0x41 (A0)'], ['0x44', '0x44 (A1)'], ['0x45', '0x45 (A0+A1)']], def: '0x40' }],
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      s.vbus = V('VIN-') - V('GND'); s.amps = (V('VIN+') - V('VIN-')) / 0.1;
      writeF(s, [s.vbus, s.amps]);
      return [['R', 'VCC', 'GND', vcc > 1 ? vcc / 0.001 : 1e6], ['R', 'VIN+', 'VIN-', 0.1], ['R', 'SDA', 'VCC', 10000], ['R', 'SCL', 'VCC', 10000]];
    },
    live: (c, s) => [(s.vcc ?? 0) < 2.9 ? '<b>Sin alimentación</b>' : `Mide en el circuito: bus <b>${(s.vbus ?? 0).toFixed(2)} V</b> · corriente <b>${((s.amps ?? 0) * 1000).toFixed(1)} mA</b> (resistencia de 0,1 Ω entre VIN+ y VIN−)`],
    check(c, warn, V, s) { if (Math.abs(s.amps ?? 0) > 3.2) warn('Más de 3,2 A por la resistencia de 0,1 Ω del INA219: se sale del rango y se calienta.'); if ((s.vbus ?? 0) > 26) warn('Más de 26 V en VIN−: el INA219 no lo aguanta.'); },
  },
  ads1115: adsBehavior('ads1115'),
  ads1015: adsBehavior('ads1015'),
  mcp23017: {
    mcu: 'mcp23017',
    elements(c, V, s) {
      const vdd = V('VDD') - V('VSS');
      s.vcc = vdd;
      s.i2cAddr = 0x20 | ((V('A0') - V('VSS') > vdd / 2 ? 1 : 0) | (V('A1') - V('VSS') > vdd / 2 ? 2 : 0) | (V('A2') - V('VSS') > vdd / 2 ? 4 : 0));
      const el = [['R', 'VDD', 'VSS', vdd > 1 ? vdd / 0.001 : 1e6]];
      const b = s.disp?.buf;
      if (!b || vdd < 1.8) return el;
      const r = new Int32Array(b.buffer, b.byteOffset, 16), g = new Uint8Array(b.buffer, b.byteOffset + 64, 32);
      let lv = 0;
      for (let k = 0; k < 16; k++) {
        const port = k >> 3, bit = k & 7, pin = `GP${port ? 'B' : 'A'}${bit}`;
        const isOut = !((g[port] >> bit) & 1);
        if (isOut) el.push(['V', pin, 'VSS', (g[0x14 + port] >> bit) & 1 ? vdd : 0, 30]);
        else if ((g[0x0c + port] >> bit) & 1) el.push(['R', pin, 'VDD', 100000]);
        if (V(pin) - V('VSS') > vdd / 2) lv |= 1 << k;
      }
      r[2] = lv;
      return el;
    },
    live: (c, s) => {
      const b = s.disp?.buf;
      if ((s.vcc ?? 0) < 1.8) return ['<b>Sin alimentación</b> (VDD-VSS)'];
      if (!b) return ['Conecta SDA (pin 13) y SCL (pin 12) al bus I2C del micro'];
      const g = new Uint8Array(b.buffer, b.byteOffset + 64, 32), r = new Int32Array(b.buffer, b.byteOffset, 16);
      const port = (p) => [...Array(8)].map((_, i) => ((g[p] >> i) & 1 ? (((r[2] >> (p * 8 + i)) & 1) ? 'h' : 'l') : (((g[0x14 + p] >> i) & 1) ? 'H' : 'L'))).join('');
      return [`Dirección 0x${(s.i2cAddr ?? 0x20).toString(16)} · GPA0-7 <code>${port(0)}</code> · GPB0-7 <code>${port(1)}</code>`, 'H/L = salida a nivel alto/bajo; h/l = entrada que lee alto/bajo. RESET (pin 18) a VDD.'];
    },
    check(c, warn, V, s) { if ((s.vcc ?? 0) > 1.8 && V('RESET') - V('VSS') < (s.vcc ?? 5) / 2) warn('El RESET del MCP23017 (pin 18) está a LOW o al aire: llévalo a VDD.'); },
  },
  pca9685: {
    mcu: 'pca9685',
    controls: [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: [['0x40', '0x40'], ['0x41', '0x41 (A0)']], def: '0x40' }],
    tick(c, dt, ctx, s) {
      const b = s.disp?.buf;
      const o = b && (s.vcc ?? 0) > 2.3 && !s.oe ? pca9685Out(b) : null;
      s.pwm = o;
      for (let n = 0; n < 16; n++) ctx.setSignal(c, `PWM${n}`, o && o.duty[n] > 0 && o.duty[n] < 1 ? { duty: o.duty[n], freq: o.freq } : null);
    },
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      s.oe = V('OE') - V('GND') > vcc / 2;
      const el = [['R', 'VCC', 'GND', vcc > 1 ? vcc / 0.01 : 1e6], ['R', 'SDA', 'VCC', 10000], ['R', 'SCL', 'VCC', 10000], ['R', 'OE', 'GND', 10000]];
      const o = s.pwm;
      for (let n = 0; n < 16; n++) el.push(o ? ['V', `PWM${n}`, 'GND', o.duty[n] * vcc, 220] : ['R', `PWM${n}`, 'GND', 1e6]);
      return el;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.3) return ['<b>Sin alimentación</b> (VCC = lógica; V+ = alimentación de los servos)'];
      const o = s.pwm;
      if (!o) return [s.oe ? 'Salidas apagadas: OE está en alto' : 'Conecta SDA y SCL al bus I2C del micro'];
      return [`${o.sleep ? 'Dormido (aún sin setPWMFreq)' : `${o.freq.toFixed(0)} Hz`} · ${o.duty.map((d, n) => (d > 0 ? `${n}: ${o.freq > 30 && o.freq < 400 && d < 0.2 ? `${Math.round(d / o.freq * 1e6)} µs` : `${Math.round(d * 100)} %`}` : '')).filter(Boolean).join(' · ') || 'todas las salidas a 0'}`,
        'Cada salida lleva 220 Ω en serie; los servos van a V+ (aliméntalo aparte).'];
    },
  },
  max6675: {
    mcu: 'max6675',
    params: (c) => ({ temp: c.props.temp ?? 25, mask: c.props.open ? 1 : 0 }),
    controls: [{ key: 'temp', type: 'range', label: 'Temperatura del termopar', min: 0, max: 1023, step: 1, unit: '°C', def: 25 }, { key: 'open', type: 'check', label: 'Termopar desconectado', def: false }],
    elements(c, V, s) { const v = V('VCC') - V('GND'); s.vcc = v; return [['R', 'VCC', 'GND', v > 1 ? v / 0.0015 : 1e6]]; },
    live: (c, s) => [(s.vcc ?? 0) < 3 ? '<b>Sin alimentación</b>' : `Termopar tipo K a <b>${c.props.temp ?? 25} °C</b>${c.props.open ? ' · <b>desconectado</b> (bit D2 = 1: la librería da NAN)' : ''} · lee cada 250 ms como mínimo`],
  },

  // ------------------------------------------------------------ comunicaciones (src/commdev.js)
  sim800: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 3.4, vmax: 4.4, idle: [['TXD', 2.8]], amps: 0.08,
    controls: [
      { key: 'net', type: 'check', label: 'Con cobertura (SIM registrada)', def: true },
      { key: 'csq', type: 'range', label: 'Cobertura (AT+CSQ)', min: 0, max: 31, step: 1, def: 20 },
      { id: 'sms', type: 'send', label: 'SMS entrante: +34600111222|texto' },
      { type: 'actions', actions: [{ id: 'call', label: 'Llamada entrante' }, { id: 'hang', label: 'Colgar' }] },
    ],
    action(c, id, s, text) {
      if (id === 'sms') { const t = text.trim(); push(s, `S${t.includes('|') ? t : `+34600111222|${t}`}`); }
      else if (id === 'call') push(s, 'C+34600111222');
      else if (id === 'hang') push(s, 'H');
    },
    status: (c, s) => `GSM ${(c.props.net ?? true) ? `registrado (Movistar, CSQ ${c.props.csq ?? 20})` : 'sin red'} · ${c.props.baud || 9600} baudios · el LED NET parpadea ${(c.props.net ?? true) ? 'cada 3 s' : 'cada segundo'}`,
    check(c, warn, V, s) {
      if (s.vcc > 4.5) warn('El SIM800L va a 3,4-4,4 V: a 5 V se estropea. Usa una LiPo de 3,7 V o un convertidor reductor (pide picos de 2 A).');
      else if (s.vcc > 0.5 && s.vcc < 3.4) warn('Por debajo de 3,4 V el SIM800L se reinicia al transmitir (picos de 2 A): alimenta con una LiPo o una fuente de 4 V y 2 A.');
      if (V('RXD') - V('GND') > 3.1) warn('RXD del SIM800L recibe más de 2,8 V: con un Arduino de 5 V usa un divisor (10 kΩ + 20 kΩ).');
    },
  }),
  esp01: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 3, vmax: 3.6, idle: [['TX', 3.3]], amps: 0.08,
    on: (c) => (c._vOf?.('EN') ?? 0) - (c._vOf?.('GND') ?? 0) > 2.4,
    controls: [
      { key: 'baud', type: 'select', label: 'Baudios del firmware AT', options: [['115200', '115200 (de fábrica)'], ['9600', '9600 (AT+UART_DEF)']], def: '115200' },
      { key: 'ssid', type: 'text', label: 'Red Wi-Fi que existe (vacío = cualquiera)', def: '' },
      { key: 'pass', type: 'text', label: 'Contraseña', def: '' },
      { type: 'actions', actions: [{ id: 'get', label: 'Abrir desde el navegador (GET /)' }] },
    ],
    action(c, id, s) { if (id === 'get') push(s, 'GET'); },
    status: (c, s) => (s.enOff ? '<b>Apagado</b>: EN (CH_PD) tiene que estar a 3,3 V' : `ESP8266 firmware AT · ${c.props.baud || 115200} baudios`),
    check(c, warn, V, s) {
      if (s.vcc > 3.7) warn('El ESP-01 va a 3,3 V: a 5 V se estropea.');
      if (V('RX') - V('GND') > 3.7) warn('RX del ESP-01 recibe 5 V: usa un divisor (1 kΩ + 2 kΩ) desde el TX del Arduino.');
      if (s.vcc > 3 && V('EN') - V('GND') < 2.4) { s.enOff = true; warn('EN (CH_PD) está a LOW o al aire: el ESP-01 está apagado. Llévalo a 3,3 V.'); } else s.enOff = false;
    },
  }),
  hc12: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 3.2, vmax: 5.5, idle: [['TXD', 3.3]], amps: 0.016,
    controls: [{ id: 'msg', type: 'send', label: 'Desde otro HC-12' }],
    action(c, id, s, text) { if (id === 'msg') push(s, text.replace(/\n$/, '')); },
    status: (c, s) => `Radio 433 MHz transparente · ${c.props.baud || 9600} baudios${s.disp?.buf && new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16)[8] ? ` · canal ${new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16)[8]}` : ''} · SET a LOW = modo AT (a 9600)`,
  }),
  dfplayer: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 3.2, vmax: 5.2, idle: [['TX', 3.3]], amps: 0.02,
    extra(c, V, s) {
      const r = s.disp?.buf ? new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16) : null;
      s.playing = r ? r[8] === 1 : false;
      s.track = r ? r[9] : 0; s.vol = r ? r[10] : 0;
      return [['V', 'BUSY', 'GND', s.playing ? 0 : 3.3, 1000], ['R', 'SPK_1', 'SPK_2', 8]];
    },
    controls: [
      { key: 'files', type: 'range', label: 'Pistas en la microSD', min: 1, max: 255, step: 1, def: 10 },
      { key: 'secs', type: 'range', label: 'Duración de cada pista', min: 1, max: 120, step: 1, unit: 's', def: 8 },
    ],
    status: (c, s) => (s.playing ? `▶ <b>${String(s.track).padStart(4, '0')}.mp3</b> · volumen ${s.vol}/30 · BUSY a LOW` : `En espera · ${c.props.files ?? 10} pistas en la tarjeta · volumen ${s.vol ?? 30}/30`),
    check(c, warn, V, s) { if (V('RX') - V('GND') > 3.6) warn('Pon una resistencia de 1 kΩ en serie con RX: a 5 V mete ruido en el altavoz.'); },
  }),
  rs485: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 4.5, vmax: 5.5, idle: [['RO', 4.8]], amps: 0.002,
    controls: [
      { key: 'maddr', type: 'range', label: 'Dirección del esclavo Modbus', min: 1, max: 247, step: 1, def: 1 },
      { key: 'regs', type: 'text', label: 'Registros 0-7 (p. ej. temperatura×10, humedad×10, presión)', def: '235, 550, 1013, 0, 0, 0, 0, 0' },
    ],
    status: (c, s) => {
      const f = s.disp?.buf ? new Float32Array(s.disp.buf.buffer, s.disp.buf.byteOffset + 16, 10) : null;
      return `Bus RS485 con un esclavo Modbus RTU (dirección ${c.props.maddr ?? 1})${f ? ` · registros: ${[...f.subarray(1, 9)].map((v) => Math.round(v)).join(', ')}` : ''} · DE alto para transmitir, /RE bajo para recibir`;
    },
  }),
  nrf24: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 1.9, vmax: 3.6, amps: 0.012,
    extra: (c, V, s) => [['R', 'IRQ', 'VCC', 10000]],
    controls: [
      { key: 'remote', type: 'check', label: 'Hay otro nodo que contesta (ACK)', def: true },
      { id: 'pkt', type: 'send', label: 'Paquete recibido: 1|texto (tubería|datos)' },
    ],
    action(c, id, s, text) { if (id === 'pkt') { const t = text.replace(/\n$/, ''); push(s, /^\d\|/.test(t) ? t : `1|${t}`); } },
    status: () => 'nRF24L01+ 2,4 GHz (librería RF24) · otros nRF24 del circuito en el mismo canal y dirección se oyen entre sí',
    check(c, warn, V, s) { if (s.vcc > 3.7) warn('El nRF24L01 va a 3,3 V (VCC 1,9-3,6 V): a 5 V se estropea. Las señales sí toleran 5 V.'); },
  }),
  lora: commModule({
    vcc: '3.3V', gnd: 'GND', vmin: 1.8, vmax: 3.7, amps: 0.012, vlogic: 3.6, logicPins: ['NSS', 'SCK', 'MOSI', 'RST'],
    controls: [{ id: 'pkt', type: 'send', label: 'Paquete LoRa que llega' }],
    action(c, id, s, text) { if (id === 'pkt') push(s, text.replace(/\n$/, '')); },
    status: () => 'SX1278 433 MHz (librería LoRa de Sandeep Mistry o RadioHead) · RSSI simulado −60 dBm',
  }),
  mcp2515: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 4.5, vmax: 5.5, amps: 0.05,
    extra: (c, V, s) => [['R', 'INT', 'VCC', 10000]],
    controls: [{ id: 'frame', type: 'send', label: 'Trama CAN que llega: 123|01 02 03' }],
    action(c, id, s, text) { if (id === 'frame') push(s, text.replace(/\n$/, '')); },
    status: () => 'MCP2515 + TJA1050 (librería mcp_can) · cristal de 8 MHz (MCP_8MHZ)',
  }),
  pn532: commModule({
    vcc: 'VCC', gnd: 'GND', vmin: 3.3, vmax: 5.5, amps: 0.1,
    extra: (c, V, s) => [['R', 'SDA', 'VCC', 10000], ['R', 'SCL', 'VCC', 10000]],
    controls: [{ key: 'card', type: 'select', label: 'Tarjeta sobre el lector', options: RC522_CARDS.map(([k, label]) => [k, label]), def: 'none' }],
    status: (c, s) => `PN532 por I2C (0x24, librería Adafruit_PN532) · ${(c.props.card || 'none') === 'none' ? 'sin tarjeta' : 'tarjeta encima'} · interruptores en I2C (1 = ON, 0 = OFF)`,
  }),

  // ------------------------------------------------------------ tiras WS2812B (NeoPixel)
  // El micro manda los colores por DIN (src/mcudev.js los decodifica en el Uno; en las placas
  // WebAssembly los entrega show()). Consumo: ≈ 1 mA por LED en reposo + hasta 20 mA por canal.
  ws2812: {
    mcu: 'ws2812',
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      const n = c.part.model.count || 8;
      let sum = 0;
      const px = vcc >= 3.5 ? s.pix : null;
      if (px) for (let i = 0; i < Math.min(px.length, n * 3); i++) sum += px[i];
      s.mA = n * 1 + (sum / 255) * 20;
      const el = [['R', 'VCC', 'GND', vcc > 1 ? vcc / (s.mA / 1000) : 1e6]];
      el.push(['R', 'DIN', 'GND', 1e6]);
      return el;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 3.5) return ['<b>Sin alimentación suficiente</b> (necesita 3,5-5,3 V)'];
      const n = c.part.model.count || 8;
      const px = s.pix;
      let lit = 0;
      if (px) for (let i = 0; i < n; i++) if (px[i * 3] || px[i * 3 + 1] || px[i * 3 + 2]) lit++;
      const first = px ? [...Array(Math.min(n, 4)).keys()].map((i) => `#${[px[i * 3 + 1], px[i * 3], px[i * 3 + 2]].map((v) => (v || 0).toString(16).padStart(2, '0')).join('')}`).join(' ') : '';
      return [px ? `${lit} de ${n} LED encendidos · ${first}${n > 4 ? '…' : ''}` : `${n} LED apagados: aún no les ha llegado ninguna trama por DIN`,
        `Consumo ≈ <b>${(s.mA ?? 0).toFixed(0)} mA</b> (a tope en blanco serían ${n * 61} mA)`];
    },
    check(c, warn, V, s) {
      const vcc = V('VCC') - V('GND');
      if (vcc > 5.6) warn('Más de 5,3 V en VCC: los WS2812B se dañan.');
      if (s.pix && vcc >= 4.5 && s.dinHigh != null && s.dinHigh < 0.7 * vcc) warn(`DIN llega con ${s.dinHigh.toFixed(1)} V y la tira pide 0,7·VCC = ${(0.7 * vcc).toFixed(1)} V: suele funcionar, pero está fuera de la ficha (usa un adaptador de nivel o alimenta el primer LED a algo menos).`);
    },
  },

  // ------------------------------------------------------------ contador de décadas CD4017
  // Una salida Q0-Q9 en alto según la cuenta; avanza con cada subida de CLK si CLK_INH está a
  // LOW; RESET a HIGH vuelve a Q0. CO en alto durante Q0-Q4. Salidas CMOS débiles (≈ 4 kΩ/VDD).
  cd4017: {
    elements(c, V, s) {
      const vdd = V('VDD') - V('VSS');
      s.vdd = vdd;
      const el = [['R', 'VDD', 'VSS', 100000]];
      s.off = vdd < 3;
      if (s.off) return el;
      const n = s.n || 0, rout = 4000 / vdd;
      for (let k = 0; k < 10; k++) el.push(['V', `Q${k}`, 'VSS', k === n ? vdd : 0, rout]);
      el.push(['V', 'CO', 'VSS', n < 5 ? vdd : 0, rout]);
      return el;
    },
    after(c, V, s) {
      if (s.off) return;
      // umbral típico de CMOS (≈ VDD/2 con algo de histéresis); la ficha solo garantiza 0,7/0,3·VDD
      const vdd = s.vdd, lv = (id, prev) => { const v = V(id) - V('VSS'); return v > 0.55 * vdd ? 1 : v < 0.45 * vdd ? 0 : prev ?? 0; };
      const clk = lv('CLK', s.clk), inh = lv('CLK_INH', s.inh), rst = lv('RESET', s.rst);
      if (rst) s.n = 0;
      else if (clk && s.clk === 0 && !inh) s.n = ((s.n || 0) + 1) % 10;
      s.clk = clk; s.inh = inh; s.rst = rst;
    },
    live: (c, s) => s.off ? ['<b>Sin alimentación</b> (3-18 V)'] : [`Salida activa: <b>Q${s.n || 0}</b>${s.rst ? ' · RESET a HIGH' : ''}${s.inh ? ' · reloj inhibido (CLK_INH a HIGH)' : ''}`],
    check(c, warn, V, s) {
      if (!s.off && V('RESET') - V('VSS') > 0.3 * s.vdd && V('RESET') - V('VSS') < 0.7 * s.vdd) warn('RESET está a media tensión (¿al aire?): conéctalo a VSS si no lo usas.');
    },
  },

  // ------------------------------------------------------------ amplificador de audio LM386
  // Salida polarizada a VS/2 y ganancia 20 (200 con un condensador entre GAIN1 y GAIN8, que
  // aquí se detecta como cualquier conexión entre esos pines). Etapa de salida ≈ 1 Ω,
  // saturación a ~0,5 V de los raíles. Entradas referidas a masa (≈ 50 kΩ). La ganancia se
  // elige en Propiedades según lo que pongas entre GAIN1 y GAIN8.
  lm386: {
    controls: [{ key: 'gain', type: 'select', label: 'Ganancia', options: [['20', '20 (pines 1 y 8 al aire)'], ['50', '50 (1,2 kΩ + 10 µF entre 1 y 8)'], ['200', '200 (10 µF entre 1 y 8)']], def: '20' }],
    elements(c, V, s) {
      const vs = V('VS') - V('GND');
      s.vs = vs;
      const el = [['R', 'VS', 'GND', vs > 0.5 ? vs / 0.004 : 1e6], ['R', 'IN+', 'GND', 50000], ['R', 'IN-', 'GND', 50000],
        ['R', 'GAIN1', 'GAIN8', 15000], ['R', 'BYPASS', 'GND', 15000]];
      if (vs < 3) return el;
      s.gain = +(c.props.gain || 20);
      const vin = V('IN+') - V('IN-');
      const vo = Math.max(0.5, Math.min(vs - 0.5, vs / 2 + s.gain * vin));
      s.vo = vo;
      el.push(['V', 'VOUT', 'GND', vo, 1]);
      return el;
    },
    live: (c, s) => (s.vs ?? 0) < 3 ? ['<b>Sin alimentación</b> (4-12 V)'] : [`Salida en reposo ≈ VS/2 = ${(s.vs / 2).toFixed(2)} V · ganancia ${s.gain}`, `VOUT = <b>${(s.vo ?? 0).toFixed(2)} V</b> en continua · el tono que entra (de un pin o un 555) suena en el zumbador o altavoz de la salida`],
    check(c, warn, V, s) { if ((s.vs ?? 0) > 12.5) warn('Más de 12 V en VS: el LM386N-1 admite hasta 12 V.'); },
  },

  // ------------------------------------------------------------ puente H L298N
  // Por canal: EN alto → OUTx = INx ? VS − 1,4 V : 0,9 V (bipolar); EN bajo → salidas al aire.
  // Los módulos traen puente en ENA/ENB (a 5 V); el «completo» tiene bornes y regulador de 5 V.
  l298n: {
    controls: [{ key: 'jumpers', type: 'check', label: 'Puentes ENA/ENB puestos', def: true }],
    elements(c, V, s) {
      const m = c.part.model;
      if (m.logicOnly) return [];
      const el = [];
      const g = V('GND');
      const vs = V('12V') - g;
      s.vs = vs;
      ['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'].forEach((p) => el.push(['R', p, 'GND', 100000]));
      el.push(['R', '12V', 'GND', vs > 1 ? vs / 0.036 : 1e6]);
      if (vs >= 7) el.push(['V', '5V', 'GND', 5, 1]);
      const hi = (p) => V(p) - g > 2.3;
      const jump = c.props.jumpers ?? true;
      s.ch = [['ENA', 'IN1', 'IN2', 'OUT1', 'OUT2'], ['ENB', 'IN3', 'IN4', 'OUT3', 'OUT4']].map(([en, a, b, oa, ob]) => {
        const on = jump || hi(en);
        if (!on || vs < 4) return { on: false };
        const ia = hi(a), ib = hi(b);
        el.push(['V', oa, 'GND', ia ? vs - 1.4 : 0.9, 0.5], ['V', ob, 'GND', ib ? vs - 1.4 : 0.9, 0.5]);
        return { on: true, dir: ia === ib ? 0 : ia ? 1 : -1, brake: ia === ib };
      });
      return el;
    },
    live: (c, s) => {
      if (c.part.model.logicOnly) return ['Solo entradas lógicas: usa «L298N (módulo completo con bornes)» para mover motores'];
      if ((s.vs ?? 0) < 4) return ['<b>Sin alimentación en 12V</b>'];
      const txt = (k, n) => { const ch = s.ch?.[k]; return !ch?.on ? `${n}: libre (EN a LOW)` : ch.brake ? `${n}: frenado (IN iguales)` : `${n}: ${ch.dir > 0 ? 'adelante' : 'atrás'}`; };
      return [`${txt(0, 'Motor A')} · ${txt(1, 'Motor B')}`, `VS = ${s.vs.toFixed(1)} V · salida en alto ≈ ${(s.vs - 1.4).toFixed(1)} V`];
    },
  },

  // ------------------------------------------------------------ motor DC con fuerza contraelectromotriz
  // V = E + I·R con E = k·ω; ω sigue a la tensión con la constante mecánica J/(k²/R + b).
  dcmotor: {
    indicator: false,
    elements(c, V, s) {
      const m = c.part.model;
      return [['V', '+', '-', m.k * (s.w || 0), m.R]];
    },
    after(c, V, s) { s.v = V('+') - V('-'); },
    tick(c, dt, ctx, s) {
      const m = c.part.model, v = s.v || 0;
      const a = m.k * m.k / m.R + m.b;
      const wInf = (m.k * v / m.R) / a, tau = m.J / a;
      s.w = wInf + ((s.w || 0) - wInf) * Math.exp(-dt / tau);
      s.angle = ((s.angle || 0) + (s.w * dt * 180) / Math.PI / 60) % 360;   // para el 3D, 60 veces más lento
      s.i = (v - m.k * s.w) / m.R;
    },
    live: (c, s) => [`Velocidad: <b>${Math.round(((s.w || 0) * 60) / (2 * Math.PI))} rpm</b>`, `Corriente: ${((s.i || 0) * 1000).toFixed(0)} mA${Math.abs(s.w || 0) < 50 && Math.abs(s.i || 0) > 0.3 ? ' (arranque / bloqueado)' : ''}`],
  },

  // ------------------------------------------------------------ puente H L293D
  // Darlington: salida alta ≈ VCC2 − 1,4 V y baja ≈ 1,2 V a 600 mA; EN a LOW = salidas al aire.
  l293d: {
    // los cuatro GND centrales (pines 4, 5, 12 y 13) van unidos por dentro
    elements(c, V, s) {
      const g = V('GND4'), v1 = V('VCC1') - g, v2 = V('VCC2') - g;
      s.v1 = v1; s.v2 = v2;
      const el = [['R', 'GND4', 'GND5', 0.01], ['R', 'GND4', 'GND12', 0.01], ['R', 'GND4', 'GND13', 0.01],
        ['R', 'VCC1', 'GND4', v1 > 1 ? v1 / 0.024 : 1e6], ['R', 'VCC2', 'GND4', v2 > 1 ? v2 / 0.008 : 1e6]];
      if (v1 < 4.5 || v2 < 4.5) { s.ch = null; return el; }
      const hi = (p) => V(p) - g > 2.3;
      s.ch = [['1,2EN', [['1A', '1Y'], ['2A', '2Y']]], ['3,4EN', [['3A', '3Y'], ['4A', '4Y']]]].map(([en, outs]) => {
        const on = hi(en);
        if (on) for (const [a, y] of outs) el.push(['V', y, 'GND4', hi(a) ? v2 - 1.0 : 0.5, 0.7]);
        return on;
      });
      return el;
    },
    live: (c, s) => !s.ch ? ['<b>Sin alimentación</b> (VCC1 = 5 V lógica y VCC2 = 4,5-36 V motores)'] : [`Canales 1-2 ${s.ch[0] ? 'activos' : 'al aire (1,2EN a LOW)'} · canales 3-4 ${s.ch[1] ? 'activos' : 'al aire (3,4EN a LOW)'}`, `Salida en alto ≈ ${(s.v2 - 1.4).toFixed(1)} V con carga`],
  },

  // ------------------------------------------------------------ multiplexor analógico CD4051
  // Z se une al canal Y que marcan C-B-A (umbral ~VDD/2) con unos 120 Ω; INH a HIGH lo abre todo.
  cd4051: {
    elements(c, V, s) {
      const g = V('VSS'), vdd = V('VDD') - g;
      s.vdd = vdd;
      const el = [['R', 'VDD', 'VSS', 1e6]];
      if (vdd < 3) { s.sel = null; return el; }
      const b = (p) => (V(p) - g > vdd / 2 ? 1 : 0);
      s.inh = b('INH');
      s.sel = (b('C') << 2) | (b('B') << 1) | b('A');
      if (!s.inh) el.push(['R', 'Z', `Y${s.sel}`, Math.max(60, 1200 / vdd)]);
      return el;
    },
    live: (c, s) => s.sel == null ? ['<b>Sin alimentación</b> (3-18 V)'] : [s.inh ? 'INH a HIGH: todos los canales abiertos' : `Z conectado a <b>Y${s.sel}</b> (C B A = ${s.sel.toString(2).padStart(3, '0')})`],
  },

  // ------------------------------------------------------------ ADC SPI MCP3008
  // 8 canales de 10 bits respecto a VREF. El protocolo lo atiende el bus SPI de la placa.
  mcp3008: {
    mcu: 'mcp3008',
    elements(c, V, s) {
      const g = V('AGND'), vdd = V('VDD') - V('DGND'), vref = V('VREF') - g;
      s.vdd = vdd; s.vref = vref;
      s.codes = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => vref > 0.25 ? Math.max(0, Math.min(1023, Math.round(((V(`CH${k}`) - g) / vref) * 1024))) : 0);
      return [['R', 'VDD', 'DGND', vdd > 1 ? vdd / 0.0005 : 1e6], ['R', 'VREF', 'AGND', 100000], ['R', 'DGND', 'AGND', 0.01]];
    },
    live: (c, s) => (s.vdd ?? 0) < 2.7 ? ['<b>Sin alimentación</b> (2,7-5,5 V)'] : [`VREF = ${(s.vref ?? 0).toFixed(2)} V · lecturas: ${(s.codes || []).join(' ')}`, s.mcu ? 'En el bus SPI del micro' : 'Conecta CS, CLK, DIN y DOUT al SPI del micro (Uno: D10-D13; Pico: GP17/18/19/16; ESP32: 5/18/23/19)'],
  },

  // ------------------------------------------------------------ lector RFID RC522 (SPI)
  rc522: {
    mcu: 'rc522',
    controls: [
      { key: 'card', type: 'select', label: 'Tarjeta sobre el lector', options: RC522_CARDS.map(([k, t]) => [k, t]), def: 'none' },
      { type: 'actions', actions: [{ id: 'wipe', label: 'Dejar esta tarjeta de fábrica' }] },
    ],
    action(c, act) {
      if (act !== 'wipe') return;
      const k = c.props.card || 'none';
      if (c.props.rfidMem) { const m = { ...c.props.rfidMem }; delete m[k]; c.props.rfidMem = m; }
      c.props.rfidGen = (c.props.rfidGen || 0) + 1;
    },
    elements(c, V, s) {
      const v = V('3.3V') - V('GND');
      s.vcc = v;
      return [['R', '3.3V', 'GND', v > 1 ? v / 0.013 : 1e6], ['R', 'IRQ', '3.3V', 10000]];
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.5) return ['<b>Sin alimentación</b> (3,3 V)'];
      const card = RC522_CARDS.find(([k]) => k === (c.props.card || 'none'));
      const written = card && card[2] && c.props.rfidMem?.[card[0]];
      return [card && card[2] ? `Tarjeta presente: UID <b>${card[2].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')}</b> (MIFARE Classic 1K, 16 sectores × 4 bloques)` : 'Sin tarjeta',
        card && card[2] ? (card[3] === 'ndef' ? 'Claves A: sector 0 <code>A0 A1 A2 A3 A4 A5</code>, resto <code>D3 F7 D3 F7 D3 F7</code>; claves B <code>FF…FF</code>' : 'Claves A y B de fábrica: <code>FF FF FF FF FF FF</code>') + (written ? ' · tiene datos escritos (se guardan con el proyecto)' : '') : '', s.mcu ? 'En el bus SPI del micro' : 'Conecta SDA (SS), SCK, MOSI y MISO al SPI del micro; RST a un pin'];
    },
    check(c, warn, V, s) { if ((s.vcc ?? 0) > 3.7) warn('El RC522 es de 3,3 V: a 5 V se estropea. Aliméntalo desde 3,3 V.'); },
  },

  // ------------------------------------------------------------ módulo microSD (SPI)
  sdcard: {
    mcu: 'sdcard',
    elements(c, V, s) {
      const v = V('VCC') - V('GND');
      s.vcc = v;
      // el módulo lleva regulador y adaptador de nivel: MISO sale a 3,3 V
      return [['R', 'VCC', 'GND', v > 1 ? v / 0.02 : 1e6], ...(v >= 4.5 ? [['V', 'MISO', 'GND', 3.3, 10000]] : [])];
    },
    live: (c, s) => (s.vcc ?? 0) < 4.5 ? ['<b>Sin alimentación suficiente</b> (el módulo lleva regulador: 5 V)'] : [s.mcu ? 'Tarjeta lista. Los ficheros se guardan en el servidor, en la carpeta de la tarjeta del proyecto.' : 'Conecta CS, SCK, MOSI y MISO al SPI del micro (en el Uno: D13, D12 y D11; CS en cualquier pin)', 'Pico y ESP32: tarjeta de 16 GB (FAT32) con los ficheros del servidor. Uno/Nano: tarjeta SDHC con FAT16 (nombres 8.3, hasta 100 MB de ficheros) creada al arrancar con los mismos ficheros.'],
  },

  // ------------------------------------------------------------ expansor I2C PCF8574
  // Escribir un 1 deja el pin con una pull-up débil (≈ 100 µA): sirve de entrada; un 0 lo baja
  // con fuerza (25 mA). La dirección sale de A2-A1-A0 (0x20-0x27). INT baja si cambian las
  // entradas desde la última lectura.
  pcf8574: {
    mcu: 'pcf8574',
    elements(c, V, s) {
      const g = V('VSS'), vdd = V('VDD') - g;
      s.vdd = vdd;
      const el = [['R', 'VDD', 'VSS', vdd > 1 ? vdd / 0.0001 : 1e6]];
      s.addr = 0x20 | ((V('A2') - g > vdd / 2) << 2) | ((V('A1') - g > vdd / 2) << 1) | (V('A0') - g > vdd / 2 ? 1 : 0);
      if (vdd < 2.5) return el;
      const r = s.disp ? new Int32Array(s.disp.buf.buffer, s.disp.buf.byteOffset, 16) : null;
      const latch = r ? r[1] & 0xff : 0xff;
      let inMask = 0;
      for (let k = 0; k < 8; k++) {
        el.push((latch >> k) & 1 ? ['R', `P${k}`, 'VDD', 33000] : ['R', `P${k}`, 'VSS', 25]);
        if (V(`P${k}`) - g > vdd / 2) inMask |= 1 << k;
      }
      s.latch = latch; s.inMask = inMask;
      if (r) r[2] = inMask;
      if (r && inMask !== (r[4] & 0xff)) el.push(['R', 'INT', 'VSS', 50]);
      return el;
    },
    live: (c, s) => (s.vdd ?? 0) < 2.5 ? ['<b>Sin alimentación</b>'] : [`Dirección 0x${(s.addr || 0x20).toString(16)} · salidas P7…P0: <b>${(s.latch ?? 255).toString(2).padStart(8, '0')}</b>`, `Niveles leídos: ${(s.inMask ?? 255).toString(2).padStart(8, '0')}${s.disp ? '' : ' · conecta SDA y SCL al micro'}`],
  },

  // ------------------------------------------------------------ temporizador NE555
  // Divisor interno 5k-5k-5k (CTRL = 2/3·VCC), dos comparadores y un biestable: TRIG por debajo
  // de CTRL/2 pone la salida en alto; THR por encima de CTRL la pone en bajo y activa DIS;
  // RESET a LOW manda sobre todo. Salida bipolar: ≈ VCC − 1,3 V en vacío (−1,7 V a 100 mA) en alto, ≈ 0,1 V en bajo.
  // Necesita la simulación en el tiempo (condensadores), que la página hace en subpasos.
  ne555: {
    transient: true,
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      if (vcc < 2) { s.off = true; s.q = undefined; return [['R', 'VCC', 'GND', 100000]]; }
      s.off = false;
      if (s.q === undefined) s.q = V('TRIG') - V('GND') < vcc / 3 ? 1 : 0;
      const el = [['R', 'VCC', 'CTRL', 5000], ['R', 'CTRL', 'GND', 10000], ['R', 'VCC', 'GND', vcc / 0.003]];
      el.push(['V', 'OUT', 'GND', s.q ? Math.max(0, vcc - 1.3) : 0.1, 7]);   // ≈ VCC − 1,6 V a 50 mA
      if (!s.q) el.push(['R', 'DIS', 'GND', 15]);
      return el;
    },
    after(c, V, s) {
      if (s.off) return;
      const g = V('GND'), cv = V('CTRL') - g;
      const was = s.q;
      if (V('RESET') - g < 0.7) s.q = 0;
      else if (V('TRIG') - g < cv / 2) s.q = 1;
      else if (V('THR') - g > cv) s.q = 0;
      if (s.q && !was) s.rises = (s.rises || 0) + 1;
    },
    tick(c, dt, ctx, s) {
      s.win = (s.win || 0) + dt;
      if (s.win >= 1) { s.freq = (s.rises || 0) / s.win; s.rises = 0; s.win = 0; }
    },
    live: (c, s) => s.off ? ['<b>Sin alimentación</b> (4,5-16 V)'] : [
      `Salida: <b>${s.q ? 'ALTA' : 'BAJA'}</b>${s.q ? '' : ' · DIS descargando'}`,
      s.freq ? `Oscila a <b>${s.freq < 10 ? s.freq.toFixed(2) : s.freq.toFixed(0)} Hz</b> (medido en el último segundo)${s.fTheory && s.fTheory > 100 ? ` · por fórmula ${s.fTheory.toFixed(0)} Hz (a esta frecuencia la medida es aproximada)` : ''}` : 'Sin oscilar en el último segundo',
    ],
    check(c, warn, V, s) {
      if (!s.off && V('RESET') - V('GND') < 0.7) warn('RESET está a LOW (o al aire hacia masa): la salida se queda en bajo. Conéctalo a VCC si no lo usas.');
    },
  },

  // ------------------------------------------------------------ integrados lógicos (74HC, CD4000)
  // Entradas: umbrales VIH = 0,7·VCC y VIL = 0,3·VCC (en medio se queda el valor anterior;
  // el 74HC14 tiene histéresis Schmitt). Salidas push-pull con unos 50 Ω.
  logic: {
    elements(c, V, s) {
      const m = c.part.model;
      const vcc = V(m.vcc) - V(m.gnd);
      const el = [['R', m.vcc, m.gnd, 50000]];
      if (vcc < (m.vmin ?? 2)) { s.off = true; return el; }
      s.off = false;
      s.in ||= {};
      const [hi, lo] = m.schmitt ? [0.6, 0.35] : [0.7, 0.3];
      const rd = (pin) => {
        const v = V(pin) - V(m.gnd);
        if (v >= hi * vcc) s.in[pin] = 1;
        else if (v <= lo * vcc) s.in[pin] = 0;
        else if (s.in[pin] === undefined) s.in[pin] = 0;
        return s.in[pin];
      };
      s.out = {};
      for (const [pins, fn] of logicFunctions(m)) {
        const outs = fn(pins.in.map(rd));
        pins.out.forEach((op, k) => {
          const o = outs[k];
          s.out[op] = o;
          if (o === null) return;                       // salida en alta impedancia
          el.push(['V', op, m.gnd, o ? vcc : 0, m.rout ?? 50]);
        });
      }
      return el;
    },
    live(c, s) {
      if (s.off) return ['<b>Sin alimentación</b> (VCC−GND insuficiente)'];
      return [`Salidas: <b>${Object.entries(s.out || {}).map(([k, v]) => `${k}=${v === null ? 'Z' : v}`).join(' ')}</b>`];
    },
    check(c, warn, V, s) {
      const m = c.part.model;
      const vcc = V(m.vcc) - V(m.gnd);
      if (vcc > (m.vmax ?? 6) + 0.5) warn(`Alimentación de ${vcc.toFixed(1)} V: la familia 74HC admite como mucho ${m.vmax ?? 6} V.`, 'error');
      else if (vcc > 0.5 && vcc < (m.vmin ?? 2)) warn(`Necesita al menos ${m.vmin ?? 2} V entre ${m.vcc} y ${m.gnd}.`);
    },
  },

  // ULN2003: siete Darlington con salida a colector abierto (unos 0,9 V en conducción)
  uln2003: {
    elements(c, V, s) {
      const el = [];
      s.on = [];
      for (let k = 1; k <= (c.part.model.channels || 7); k++) {
        const vin = V(`IN${k}`) - V('GND');
        el.push(['R', `IN${k}`, 'GND', 3500]);          // 2,7 kΩ + las dos uniones base-emisor
        const on = vin > 1.6;
        s.on.push(on ? 1 : 0);
        if (on) el.push(['V', `OUT${k}`, 'GND', 0.9, 1.5]);
      }
      return el;
    },
    live: (c, s) => [`Canales activos: <b>${(s.on || []).map((v, i) => (v ? `OUT${i + 1}` : '')).filter(Boolean).join(' ') || 'ninguno'}</b> (salidas a colector abierto: la carga va de +V a OUT)`],
  },

  // PC817: LED de entrada y fototransistor con relación de transferencia (CTR) ≈ 100 %
  pc817: {
    elements(c, V, s) {
      const vd = V('ANODO') - V('CATODO');
      const el = [];
      s.if = 0;
      if (vd > 1.1 || (s.ledOn && vd > 1.0)) {
        el.push(['V', 'ANODO', 'CATODO', 1.15, 5]);
        s.ledOn = true;
        s.if = Math.max(0, (vd - 1.15) / 5);
      } else s.ledOn = false;
      if (s.if > 1e-5) el.push(['R', 'COLECTOR', 'EMISOR', Math.max(15, 0.15 / (1.0 * s.if))]);
      return el;
    },
    live: (c, s) => [`LED: <b>${((s.if || 0) * 1000).toFixed(1)} mA</b> · fototransistor ${s.if > 1e-4 ? 'conduce' : 'cortado'} (CTR ≈ 100 %)`],
    check(c, warn, V, s) { if ((s.if || 0) * 1000 > (c.part.limits?.if_max_mA ?? 50)) warn(`${(s.if * 1000).toFixed(0)} mA por el LED: pon una resistencia (220-470 Ω).`, 'error'); },
  },

  // ------------------------------------------------------------ amplificadores operacionales
  // Ganancia 10⁵ con la salida limitada a los márgenes de cada modelo (LM358 llega a V−
  // pero no a V+; TL072 y 741 se quedan a 1,5-2 V de cada raíl). Por tramos: lineal,
  // saturado arriba o saturado abajo.
  opamp: {
    elements(c, V, s) {
      const m = c.part.model;
      const vp = V(m.vpos), vn = V(m.vneg), vs = vp - vn;
      const el = [['R', m.vpos, m.vneg, vs > 0 ? vs / (m.iq ?? 0.0007) : 1e6]];
      if (vs < (m.vmin ?? 3)) { s.off = true; return el; }
      s.off = false;
      const hiV = vp - (m.swingHi ?? 1.5), loV = vn + (m.swingLo ?? 0.02);
      s.st ||= {};
      s.vout = {};
      for (const a of m.amps) {
        const diff = V(a.p) - V(a.n);
        const lin = (hiV + loV) / 2 + 1e5 * diff;
        let st = s.st[a.out] || 'lin';
        if (st === 'lin') st = lin > hiV ? 'hi' : lin < loV ? 'lo' : 'lin';
        else if (st === 'hi' && diff < 0) st = 'lin';
        else if (st === 'lo' && diff > 0) st = 'lin';
        s.st[a.out] = st;
        if (st === 'hi') el.push(['V', a.out, m.vneg, hiV - vn, 1]);
        else if (st === 'lo') el.push(['V', a.out, m.vneg, loV - vn, 1]);
        else el.push(['E', a.out, m.vneg, a.p, a.n, 1e5, (hiV + loV) / 2 - vn, 1]);
      }
      return el;
    },
    after(c, V, s) {
      for (const a of c.part.model.amps) s.vout[a.out] = V(a.out) - V(c.part.model.vneg);
    },
    live(c, s) {
      if (s.off) return ['<b>Sin alimentación</b>'];
      const N = { lin: 'lineal', hi: 'saturada arriba', lo: 'saturada abajo' };
      return c.part.model.amps.map((a) => `${a.out}: <b>${(s.vout?.[a.out] ?? 0).toFixed(3)} V</b> (${N[s.st?.[a.out]] || '—'})`);
    },
  },
  // LM393: comparador con salida a colector abierto (necesita pull-up)
  comparator: {
    elements(c, V, s) {
      const m = c.part.model;
      const vs = V(m.vpos) - V(m.vneg);
      const el = [['R', m.vpos, m.vneg, vs > 0 ? vs / 0.0004 : 1e6]];
      if (vs < 2) { s.off = true; return el; }
      s.off = false;
      s.low = {};
      for (const a of m.amps) {
        const low = V(a.p) < V(a.n);
        s.low[a.out] = low;
        if (low) el.push(['R', a.out, m.vneg, 25]);
      }
      return el;
    },
    live: (c, s) => (s.off ? ['<b>Sin alimentación</b>'] : Object.entries(s.low || {}).map(([k, v]) => `${k}: <b>${v ? 'LOW (IN+ < IN−)' : 'abierta (IN+ > IN−)'}</b>`)),
  },

  // ------------------------------------------------------------ con reloj (se emulan junto al micro)
  // 74HC595: si SER/SRCLK/RCLK vienen del micro, el registro lo lleva mcudev.js al ciclo;
  // si los mueves a mano (pulsadores), se detectan los flancos fotograma a fotograma.
  sr595: {
    mcu: 'sr595',
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      const el = [['R', 'VCC', 'GND', 100000]];
      s.off = vcc < 2;
      if (s.off) return el;
      s.oe = V('OE') - V('GND') < 0.5 * vcc;    // OE activo a nivel bajo
      const Q = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
      if (s.oe) Q.forEach((q, k) => el.push(['V', q, 'GND', (s.latch >> k) & 1 ? vcc : 0, 50]));
      el.push(['V', "QH'", 'GND', (s.sr >> 7) & 1 ? vcc : 0, 50]);
      return el;
    },
    after(c, V, s) {
      if (s.mcu) return;
      const vcc = V('VCC') - V('GND');
      const lv = (id) => V(id) - V('GND') > 0.5 * vcc;
      s.lv ||= {};
      const rise = (id) => { const now = lv(id), was = s.lv[id]; s.lv[id] = now; return now && was === false; };
      if (!lv('SRCLR')) s.sr = 0;
      if (rise('SRCLK')) s.sr = (((s.sr || 0) << 1) | (lv('SER') ? 1 : 0)) & 0xff;
      if (rise('RCLK')) s.latch = s.sr || 0;
    },
    live: (c, s) => [
      s.off ? '<b>Sin alimentación</b>' : `Salidas QH…QA: <b>${((s.latch || 0) >>> 0).toString(2).padStart(8, '0')}</b>${s.oe ? '' : ' (OE a HIGH: apagadas)'}`,
      `Registro interno: ${((s.sr || 0) >>> 0).toString(2).padStart(8, '0')}${s.mcu ? ' · lo mueve el micro' : ''}`,
    ],
  },
  // 74HC165 (entrada paralela → serie). Con el micro, el registro lo lleva mcudev.js al ciclo
  // y aquí solo se leen A-H para dárselos; a mano, flancos fotograma a fotograma.
  sr165: {
    mcu: 'sr165',
    elements(c, V, s) {
      const vcc = V('VCC') - V('GND');
      const el = [['R', 'VCC', 'GND', 100000]];
      s.off = vcc < 2;
      if (s.off) return el;
      let m = 0;
      ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach((x, k) => { if (V(x) - V('GND') > 0.5 * vcc) m |= 1 << k; });
      s.mask = m;   // A = bit 0 … H = bit 7 (H sale el primero por QH)
      const q = ((s.sr || 0) >> 7) & 1;
      el.push(['V', 'QH', 'GND', q ? vcc : 0, 50], ['V', "QH'", 'GND', q ? 0 : vcc, 50]);
      return el;
    },
    after(c, V, s) {
      if (s.mcu || s.off) return;
      const vcc = V('VCC') - V('GND');
      const lv = (id) => V(id) - V('GND') > 0.5 * vcc;
      s.lv ||= {};
      const clk = lv('CLK'), was = s.lv.CLK;
      s.lv.CLK = clk;
      if (!lv('SH/LD')) s.sr = s.mask || 0;
      else if (clk && was === false && !lv('CLK_INH')) s.sr = (((s.sr || 0) << 1) | (lv('SER') ? 1 : 0)) & 0xff;
    },
    live: (c, s) => s.off ? ['<b>Sin alimentación</b>'] : [
      `Entradas H…A: <b>${(s.mask || 0).toString(2).padStart(8, "0")}</b>`,
      `Registro: ${((s.sr || 0) >>> 0).toString(2).padStart(8, '0')} · QH = ${((s.sr || 0) >> 7) & 1}${s.mcu ? ' · lo lee el micro' : ''}`,
    ],
  },
  stepper: {
    mcu: 'stepper',
    indicator: false,
    elements(c, V, s) {
      const vs = V('+') - V('-');
      const el = [];
      s.coils = 0;
      for (let k = 1; k <= 4; k++) {
        el.push(['R', `IN${k}`, '-', 3500]);
        if (V(`IN${k}`) - V('-') > 1.6) { s.coils++; if (vs > 3) el.push(['R', '+', '-', 50]); }
      }
      return el;
    },
    after(c, V, s) {
      if (s.mcu) return;
      let pat = 0;
      for (let k = 1; k <= 4; k++) if (V(`IN${k}`) - V('-') > 1.6) pat |= 8 >> (k - 1);
      const HALF = [8, 12, 4, 6, 2, 3, 1, 9];
      const ph = HALF.indexOf(pat);
      if (ph >= 0 && s.phase != null && s.phase >= 0) { let d = (ph - s.phase + 8) % 8; if (d > 4) d -= 8; if (d === 4) d = 0; s.steps = (s.steps || 0) + d; }
      if (ph >= 0) s.phase = ph;
    },
    tick(c, dt, ctx, s) {
      s.angle = ((s.steps || 0) * 360) / 4096;   // 4096 medios pasos por vuelta
    },
    live: (c, s) => [`Posición: <b>${(s.angle ?? 0).toFixed(1)}°</b> (${s.steps || 0} medios pasos; 4096 por vuelta)`, `Bobinas activas: ${s.coils || 0} (≈ 100 mA cada una a 5 V)`],
    check(c, warn, V, s) { if (s.coils && V('+') - V('-') < 4.5) warn('El 28BYJ-48 necesita 5 V en + (y GND común con la placa).'); },
  },

  // ------------------------------------------------------------ reguladores
  // OUT = tensión fija respecto a GND (o a ADJ en el LM317), con caída mínima y protección
  // térmica: si se pasa de potencia, se apaga (como los de verdad) en vez de quemarse.
  reg: {
    elements(c, V, s) {
      const m = c.part.model;
      const ref = m.adjustable ? 'ADJ' : 'GND';
      const vin = V('IN') - V(ref);
      const vset = s.tsd ? 0 : clamp(Math.min(m.vout, vin - m.dropout), 0, m.vout);
      s.vset = vset;
      s.ref = ref;
      const el = [['T', 'IN', 'OUT', ref, vset, 0.02], ['I', 'IN', 'GND', m.iq ?? 0.005]];
      if (m.adjustable) el.push(['R', 'OUT', 'ADJ', 1e7]);
      return el;
    },
    after(c, V, s) {
      const ref = s.ref || 'GND';
      s.iout = Math.max(0, ((s.vset ?? 0) - (V('OUT') - V(ref))) / 0.02);
      s.vout = V('OUT') - V('GND');
      s.drop = V('IN') - V('OUT');
      s.power = Math.max(0, s.drop * s.iout);
      c._power = s.power;
      c._current = s.iout;
    },
    tick(c, dt, ctx, s) {
      const pmax = c.part.limits?.power_free_W ?? 1;
      // calentamiento con unos segundos de inercia térmica
      s.heat = (s.heat || 0) + (((s.power || 0) / pmax) - (s.heat || 0)) * Math.min(1, dt / 3);
      if (s.heat > 1.15) s.tsd = true;
      else if (s.tsd && s.heat < 0.8) s.tsd = false;
    },
    live: (c, s) => [
      `Salida: <b>${(s.vout ?? 0).toFixed(2)} V</b> · corriente <b>${((s.iout ?? 0) * 1000).toFixed(1)} mA</b>`,
      `Caída IN−OUT: <b>${(s.drop ?? 0).toFixed(2)} V</b> · disipa <b>${(s.power ?? 0).toFixed(2)} W</b>`,
    ],
    check(c, warn, V, s) {
      const m = c.part.model, lim = c.part.limits || {};
      if (s.tsd) warn(`Protección térmica: se ha apagado porque disipa demasiado (${(s.power ?? 0).toFixed(2)} W). Baja la tensión de entrada, el consumo o ponle disipador.`, 'error');
      else if (s.heat > 0.7) warn(`Se está calentando: ${(s.power ?? 0).toFixed(2)} W (sin disipador aguanta unos ${lim.power_free_W ?? 1} W).`);
      if (!m.adjustable && V('IN') - V('GND') > 0.5 && V('IN') - V('GND') < m.vout + m.dropout) warn(`La entrada (${(V('IN') - V('GND')).toFixed(2)} V) es menor que ${m.vout} V + ${m.dropout} V de caída: no regula.`);
      if (lim.vin_max && V('IN') - V('GND') > lim.vin_max) warn(`Entrada por encima de ${lim.vin_max} V: se puede romper.`, 'error');
      if (lim.iout_max_mA && (s.iout ?? 0) * 1000 > lim.iout_max_mA) warn(`Piden ${((s.iout ?? 0) * 1000).toFixed(0)} mA y el máximo es ${lim.iout_max_mA} mA.`);
    },
  },
};

// Funciones lógicas de cada integrado: lista de [{in:[pines], out:[pines]}, f(entradas) → salidas]
const G2 = (f) => (x) => [f(x[0], x[1]) ? 1 : 0];
const GATES = {
  nand: G2((a, b) => !(a && b)), and: G2((a, b) => a && b), or: G2((a, b) => a || b), xor: G2((a, b) => a !== b),
  not: (x) => [x[0] ? 0 : 1],
};
const SEG7 = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];  // gfedcba
function logicFunctions(m) {
  if (m.kind === 'quad') return [1, 2, 3, 4].map((n) => [{ in: [`${n}A`, `${n}B`], out: [`${n}Y`] }, GATES[m.fn]]);
  if (m.kind === 'hex') return [1, 2, 3, 4, 5, 6].map((n) => [{ in: [`${n}A`], out: [`${n}Y`] }, GATES.not]);
  if (m.kind === '138') {
    return [[{ in: ['A0', 'A1', 'A2', 'E1', 'E2', 'E3'], out: ['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'] }, (x) => {
      const en = !x[3] && !x[4] && x[5];
      const sel = x[0] | (x[1] << 1) | (x[2] << 2);
      return [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (en && k === sel ? 0 : 1));
    }]];
  }
  if (m.kind === '4511') {
    return [[{ in: ['A', 'B', 'C', 'D', 'LT', 'BL'], out: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, (x) => {
      if (!x[4]) return [1, 1, 1, 1, 1, 1, 1];          // LT a LOW: prueba de segmentos
      const n = x[0] | (x[1] << 1) | (x[2] << 2) | (x[3] << 3);
      if (!x[5] || n > 9) return [0, 0, 0, 0, 0, 0, 0];  // BL a LOW o código > 9: apagado
      return [0, 1, 2, 3, 4, 5, 6].map((k) => (SEG7[n] >> k) & 1);
    }]];
  }
  return [];
}

export function pressedKeys(c) {
  const K = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'];
  const m = c.props?.keys || 0;
  return K.filter((_, i) => m & (1 << i)).join(' ');
}

export function behaviorOf(part) {
  return part?.model?.type === 'module' ? BEHAVIORS[part.model.behavior] || null : null;
}

// Valores por defecto de los mandos
const popc = (x) => { let n = 0; while (x) { n += x & 1; x >>>= 1; } return n; };
export const hx711Raw = (g) => Math.round(84000 + g * 420);

// Módulo de comunicaciones: consumo, reposo de su TX, registro de actividad y avisos
const push = (s, text) => { if (s.disp?.buf) SlotIO.push(s.disp.buf, text); };
function commModule(o) {
  return {
    mcu: undefined,
    controls: o.controls,
    mcuOn: o.on,
    elements(c, V, s) {
      const v = V(o.vcc) - V(o.gnd);
      s.vcc = v;
      const el = [['R', o.vcc, o.gnd, v > 1 ? v / o.amps : 1e6]];
      if (v >= o.vmin) for (const [pin, lv] of o.idle || []) el.push(['V', pin, o.gnd, Math.min(lv, v), 300]);
      if (o.extra) el.push(...o.extra(c, V, s));
      return el;
    },
    action: o.action,
    live: (c, s) => {
      if ((s.vcc ?? 0) < o.vmin) return [`<b>Sin alimentación</b> (${o.vmin}-${o.vmax} V)`];
      const out = [o.status(c, s)];
      if (s.disp?.buf) {
        const t = SlotIO.readLog(s.disp.buf, s);
        const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        out.push(`<pre class="term">${esc(t.slice(-900) || '(sin actividad)')}</pre>`);
      } else out.push('Conecta sus señales al micro para que hable con él');
      return out;
    },
    check(c, warn, V, s) {
      if (o.check) o.check(c, warn, V, s);
      else if (s.vcc > o.vmax + 0.2) warn(`Más de ${o.vmax} V en ${o.vcc}: el módulo no lo aguanta.`);
      if (o.vlogic) for (const p of o.logicPins || []) if (V(p) - V(o.gnd) > o.vlogic + 0.3) { warn(`El pin ${p} recibe ${(V(p) - V(o.gnd)).toFixed(1)} V y el módulo es de 3,3 V: usa un adaptador de nivel.`); break; }
    },
  };
}

// Pantalla SPI: VCC/GND, retroiluminación (pinmap.bl) y niveles lógicos
function spiDisplay(mcu, o) {
  const roles = ['cs', 'dc', 'rst', 'sck', 'mosi', 'busy'];
  return {
    mcu,
    elements(c, V, s) {
      const m = c.part.model, pm = m.pinmap || {};
      const vcc = V('VCC') - V('GND');
      s.vcc = vcc;
      const el = [['R', 'VCC', 'GND', vcc > 1 ? vcc / o.current : 1e6]];
      if (pm.bl) {
        // BLK con pull-up en el módulo (al aire = luz); LED directo con resistencia, o base de un transistor
        if (m.blPullup) el.push(['R', pm.bl, 'VCC', 10000]);
        el.push(['R', pm.bl, 'GND', m.blR || 1000]);
        const vb = V(pm.bl) - V('GND');
        s.bl = Math.max(0, Math.min(1, (vb - 1.2) / 1.6));
      } else s.bl = 1;
      // táctil: T_IRQ con pull-up interna; el dedo la lleva a masa
      if (m.touch?.irq) el.push(['R', m.touch.irq, 'VCC', 50000], ['R', m.touch.irq, 'GND', c._touch?.down ? 200 : 1e9]);
      return el;
    },
    live: (c, s) => {
      if ((s.vcc ?? 0) < 2.7 && !o.keepsImage) return ['<b>Sin alimentación</b>'];
      const out = [o.status(c, s)];
      if (c.part.model.pinmap?.bl && s.bl < 0.05 && (s.vcc ?? 0) >= 2.7) out.push('Retroiluminación <b>apagada</b>: lleva el pin de luz a 3,3 V');
      if (c.part.model.touch) out.push('Táctil XPT2046: con la simulación en marcha, pulsa sobre la pantalla 3D');
      return out;
    },
    check(c, warn, V, s) {
      const m = c.part.model, pm = m.pinmap || {};
      if (s.vcc > (o.vmax || m.vmax || 5.6)) warn(`Más de ${o.vmax || m.vmax || 5.5} V en VCC: el módulo no lo aguanta.`);
      const vl = o.vlogic || m.vlogic;
      if (vl) for (const r of roles) if (pm[r] && V(pm[r]) - V('GND') > vl + 0.3) {
        warn(`El pin ${pm[r]} recibe ${(V(pm[r]) - V('GND')).toFixed(1)} V y sus entradas son de 3,3 V: pon divisores (p. ej. 1 kΩ + 2 kΩ) o un adaptador de nivel.`);
        break;
      }
    },
  };
}

// Puente H con MOSFET (TB6612) o integrado (L9110S): salida = VM × ciclo de trabajo de la entrada PWM
function hbridge(o) {
  return {
    elements(c, V, s) {
      const g = V('GND'), vm = V(o.vm) - g, vcc = V(o.vcc) - g;
      s.vm = vm;
      const el = [['R', o.vm, 'GND', vm > 1 ? vm / 0.002 : 1e6]];
      const duty = (p) => clamp((V(p) - g) / Math.max(2.5, vcc), 0, 1);
      const awake = !o.stby || V(o.stby) - g > 2;
      s.ch = o.ch.map(([pwm, a, b, oa, ob]) => {
        for (const p of [pwm, a, b]) if (p) el.push(['R', p, 'GND', 100000]);
        if (!awake || vm < 2.5) return { on: false };
        if (o.pwmIn) {
          const da = duty(a), db = duty(b);
          el.push(['V', oa, 'GND', da * (vm - o.drop), 0.5], ['V', ob, 'GND', db * (vm - o.drop), 0.5]);
          return { on: da > 0.05 || db > 0.05, dir: da > db ? 1 : da < db ? -1 : 0, d: Math.abs(da - db), brake: da > 0.5 && db > 0.5 };
        }
        const ia = V(a) - g > 2, ib = V(b) - g > 2, d = duty(pwm);
        if (!ia && !ib) return { on: false };   // parada libre
        el.push(['V', oa, 'GND', ia && !ib ? d * (vm - o.drop) : 0, 0.5], ['V', ob, 'GND', ib && !ia ? d * (vm - o.drop) : 0, 0.5]);
        return { on: true, dir: ia === ib ? 0 : ia ? 1 : -1, d, brake: ia === ib };
      });
      return el;
    },
    live: (c, s) => {
      if ((s.vm ?? 0) < 2.5) return ['<b>Sin alimentación de motores</b>'];
      const t = (k, n) => { const x = s.ch?.[k]; return !x?.on ? `${n}: libre` : x.brake ? `${n}: frenado` : `${n}: ${x.dir > 0 ? 'adelante' : 'atrás'} ${Math.round((x.d ?? 1) * 100)} %`; };
      return [`${t(0, 'Motor A')} · ${t(1, 'Motor B')}`, o.info];
    },
  };
}
// Convertidor CC-CC con potenciómetro: salida regulada; la entrada pide la potencia / rendimiento
function dcdc(o) {
  return {
    controls: [{ key: 'vout', type: 'range', label: 'Salida (potenciómetro)', min: o.min, max: o.max, step: 0.05, unit: 'V', def: o.def }],
    elements(c, V, s) {
      const vin = V('IN+') - V('IN-');
      s.vin = vin;
      const want = c.props.vout ?? o.def;
      let vset = 0;
      if (vin > (o.boost ? 2 : 3.2)) vset = o.boost ? Math.max(want, vin - 0.4) : Math.min(want, vin - 1.5);
      s.vset = vset;
      const pout = Math.max(0, (s.iout || 0) * vset);
      const el = [['R', 'IN+', 'IN-', vin > 1 ? vin / 0.005 : 1e6]];
      if (vset > 0.5) el.push(['V', 'OUT+', 'OUT-', vset, 0.05], ['I', 'IN+', 'IN-', pout / o.eff / Math.max(1, vin)]);
      return el;
    },
    after(c, V, s) { s.vout = V('OUT+') - V('OUT-'); s.iout = Math.max(0, ((s.vset || 0) - s.vout) / 0.05); },
    live: (c, s) => [(s.vin ?? 0) < 2 ? '<b>Sin entrada</b>' : `Entrada ${(s.vin ?? 0).toFixed(2)} V → salida <b>${(s.vout ?? 0).toFixed(2)} V</b> · ${((s.iout || 0) * 1000).toFixed(0)} mA`, o.info],
    check(c, warn, V, s) { if ((s.iout || 0) > o.imax) warn(`Piden ${(s.iout || 0).toFixed(1)} A y el módulo da como mucho ${o.imax} A.`); if (!o.boost && (s.vin ?? 0) > 2 && (c.props.vout ?? o.def) > (s.vin ?? 0) - 1.5) warn('La salida pedida es mayor que la entrada menos 1,5 V: no puede regular (es un reductor).'); },
  };
}

// Módulo con salida analógica (y comparador LM393 en DO)
function anaMod(o) {
  const vcc = o.vcc || 'VCC', gnd = o.gnd || 'GND', aoPin = o.aoPin || 'AO';
  const ctl = { key: o.key, type: o.type || 'range', label: o.label, min: o.min, max: o.max, step: o.step, unit: o.unit, def: o.def };
  return {
    indicator: !o.noDo,
    controls: [ctl, ...(o.noDo ? [] : [{ key: 'thr', type: 'range', label: 'Umbral DO (potenciómetro)', min: 0.2, max: 4.8, step: 0.05, unit: 'V', def: o.thrDef ?? 2.5 }])],
    elements(c, V, s) {
      const { vs, ok } = supply(V, vcc, gnd, 2.8);
      const el = [['R', vcc, gnd, o.noDo ? 20000 : 1500]];
      if (!ok) return el;
      const x = c.props[o.key] ?? o.def;
      const ao = Math.max(0, Math.min(vs, o.ao(x, vs)));
      s.ao = ao;
      el.push(['V', aoPin, gnd, ao, o.rOut || 1000]);
      if (!o.noDo) {
        const thr = (c.props.thr ?? o.thrDef ?? 2.5) * vs / 5;
        s.on = o.doLowWhen === 'below' ? ao < thr : ao > thr;
        el.push(cmpOut('DO', vcc, gnd, s.on));
      }
      return el;
    },
    live: (c, s) => [`${aoPin}: <b>${(s.ao ?? 0).toFixed(2)} V</b>${o.noDo ? '' : ` · DO: <b>${s.on ? 'LOW (activado)' : 'HIGH'}</b>`}`, o.note],
  };
}
// Módulo de interruptor (bola, vibración, reed, táctil): salida digital
function digMod(o) {
  const out = o.outPin || 'DO';
  return {
    indicator: true,
    controls: [o.hold ? { key: o.key, type: 'hold', label: o.label } : { key: o.key, type: 'check', label: o.label, def: false }],
    elements(c, V, s) {
      const { ok } = supply(V, 'VCC', 'GND', 2.5);
      const act = !!c.props[o.key];
      s.on = act;
      const el = [['R', 'VCC', 'GND', 2000]];
      if (ok) el.push(o.activeHigh ? (act ? ['V', out, 'GND', V('VCC') - V('GND'), 100] : ['R', out, 'GND', 100]) : cmpOut(out, 'VCC', 'GND', act === o.lowWhen));
      return el;
    },
    live: (c, s) => [`${out}: <b>${(o.activeHigh ? s.on : s.on !== o.lowWhen) ? 'HIGH' : 'LOW'}</b>`, o.note],
  };
}

const writeF = (s, vals) => { if (!s.disp?.buf) return; const f = new Float32Array(s.disp.buf.buffer, s.disp.buf.byteOffset + 16, 10); vals.forEach((v, i) => { f[i] = v; }); };
// Sensor I2C de src/sensdev.js: las magnitudes de los mandos van a la ranura en ese orden
function i2cSensor2(type, vpin, ranges, o = {}) {
  const addrs = o.addrs || [];
  return {
    mcu: type,
    controls: [
      ...ranges.map(([key, label, min, max, step, unit, def]) => ({ key, type: 'range', label, min, max, step, unit, def })),
      ...(addrs.length > 1 ? [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: addrs.map((a) => [a, a]), def: addrs[0] }] : []),
    ],
    elements(c, V, s) {
      const vcc = V(vpin) - V('GND');
      s.vcc = vcc;
      if (o.addr) s.i2cAddr = o.addr(V);
      writeF(s, ranges.map(([key, , , , , , def]) => c.props[key] ?? def));
      return [['R', vpin, 'GND', vcc > 1 ? vcc / 0.002 : 1e6], ['R', 'SDA', vpin, 10000], ['R', 'SCL', vpin, 10000], ...(o.extra ? o.extra(c, V, s) : [])];
    },
    live: (c, s) => [(s.vcc ?? 0) < 1.7 ? '<b>Sin alimentación</b>'
      : s.disp ? `En el bus I2C${s.i2cAddr ? ` (0x${s.i2cAddr.toString(16)})` : c.props.addr ? ` (${c.props.addr})` : ''}${s.disp.onBus ? '' : ' · <b>SDA/SCL no están en los pines I2C del micro</b>'}` : 'Alimentado: conecta SDA y SCL al micro', ...(o.info ? [o.info] : [])],
    check(c, warn, V, s) { if ((s.vcc ?? 0) > (o.vmax || 5.5) + 0.1) warn(`Más de ${o.vmax || 5.5} V en ${vpin}: este módulo no lo aguanta.`); },
  };
}
// ADS1115 / ADS1015: convierte las tensiones reales de A0-A3; la dirección sale del pin ADDR
function adsBehavior(type) {
  return {
    mcu: type,
    elements(c, V, s) {
      const vdd = V('VDD') - V('GND');
      s.vcc = vdd;
      const a = V('ADDR');
      const near = (x) => Math.abs(a - x) < 0.3;
      s.i2cAddr = near(V('GND')) ? 0x48 : near(V('VDD')) ? 0x49 : near(V('SDA')) ? 0x4a : near(V('SCL')) ? 0x4b : 0x48;
      s.ain = ['A0', 'A1', 'A2', 'A3'].map((p) => V(p) - V('GND'));
      writeF(s, s.ain);
      return [['R', 'VDD', 'GND', vdd > 1 ? vdd / 0.0003 : 1e6], ['R', 'SDA', 'VDD', 10000], ['R', 'SCL', 'VDD', 10000], ['R', 'ADDR', 'GND', 10000]];
    },
    live: (c, s) => [(s.vcc ?? 0) < 2 ? '<b>Sin alimentación</b>' : `Dirección 0x${(s.i2cAddr ?? 0x48).toString(16)} (ADDR) · A0-A3: ${(s.ain || []).map((v) => `${v.toFixed(3)} V`).join(' · ')}`,
      `Librería Adafruit_ADS1X15 (${type === 'ads1115' ? 'Adafruit_ADS1115, 16 bits' : 'Adafruit_ADS1015, 12 bits'}). Ninguna entrada puede pasar de VDD.`],
    check(c, warn, V, s) { if ((s.ain || []).some((v) => v > (s.vcc ?? 5) + 0.3 || v < -0.3)) warn('Una entrada del ADS1x15 está fuera de GND…VDD: se dañan los diodos de protección.'); },
  };
}

function i2cSensor(type, vpin, ranges, addrs, vmax = 5.5) {
  return {
    mcu: type,
    controls: [
      ...ranges.map(([key, label, min, max, step, unit, def]) => ({ key, type: 'range', label, min, max, step, unit, def })),
      ...(addrs.length > 1 ? [{ key: 'addr', type: 'select', label: 'Dirección I2C', options: addrs.map((a) => [a, a]), def: addrs[0] }] : []),
    ],
    elements(c, V, s) {
      const vcc = V(vpin) - V('GND');
      s.vcc = vcc;
      return [['R', vpin, 'GND', vcc > 1 ? vcc / 0.0015 : 1e6], ['R', 'SDA', vpin, 10000], ['R', 'SCL', vpin, 10000]];
    },
    live: (c, s) => [(s.vcc ?? 0) < 1.7 ? '<b>Sin alimentación</b>'
      : s.disp ? `En el bus I2C (${c.props.addr || addrs[0]})${s.disp.onBus ? '' : ' · <b>SDA/SCL no están en los pines I2C del micro</b>'}` : 'Alimentado: conecta SDA y SCL al micro'],
    check(c, warn, V, s) { if ((s.vcc ?? 0) > vmax + 0.1) warn(`Más de ${vmax} V en ${vpin}: este módulo no lo aguanta.`); },
  };
}

export function behaviorDefaults(part) {
  const b = behaviorOf(part);
  const p = {};
  for (const ctl of b?.controls || []) if (ctl.key && ctl.def !== undefined) p[ctl.key] = ctl.def;
  return p;
}

export { OPEN };

// los módulos de comunicaciones hablan con el micro con su propio tipo de dispositivo
for (const k of ['sim800', 'esp01', 'hc12', 'dfplayer', 'rs485', 'nrf24', 'lora', 'mcp2515', 'pn532']) BEHAVIORS[k].mcu = k;
// teclado 4×3: el mismo que el 4×4 sin la columna de las letras (C4)
BEHAVIORS.keypad3 = { ...BEHAVIORS.keypad, controls: [{ type: 'keypad', keys: ['1', '2', '3', '', '4', '5', '6', '', '7', '8', '9', '', '*', '0', '#', ''] }] };
