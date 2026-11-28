// Cores (placa principal del proyecto): geometría 3D, pines cableables, alimentación y emulación.
// Cada core se coloca a la izquierda de la protoboard. Sus pines son extremos de cable "core:<id>".
import * as THREE from 'three';
import { P, makeLabel, buildUno, UNO_PINS } from './board.js';
import { buildAmoled175, tickAmoled175 } from './boards/amoled175.js';
import { PACKAGES } from '../shared/catalog.js';

// ---------------------------------------------------------------- utilidades
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: o.rough ?? 0.6, metalness: o.metal ?? 0 });
function box(g, w, h, d, color, x, y, z, o = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, o));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  g.add(m);
  return m;
}
function label(g, text, width, x, y, z, rotZ = 0, color = '#ffffff') {
  const lb = makeLabel(text, width, { fg: color, w: 192, h: 64, font: 'bold 34px system-ui' });
  lb.position.set(x, y, z);
  lb.rotation.z = rotZ;
  g.add(lb);
  return lb;
}
const TABLE = -8.5;

function pinRec(id, lbl, pos, o = {}) {
  const kind = o.kind || (/^GND/.test(id) ? 'gnd' : 'io');
  return { id: `core:${id}`, pin: id, label: lbl, pos, kind, net: o.net || (kind === 'gnd' ? 'core_GND' : `core_${id}`), dip: o.dip ?? 1.5, adc: o.adc, inputOnly: o.inputOnly, out: o.out };
}

// Placa de desarrollo con dos filas de pines (Nano, Pico, ESP32 DevKit) montada en un zócalo con
// conectores hembra a ambos lados: los cables se pinchan en esas filas exteriores.
function dipBoard({ cx, cz, rowSpan, left, right, pcbW, pcbL, pcbColor, extras, labelColor = '#ffffff' }) {
  const g = new THREE.Group();
  const n = left.length;
  const yBase = TABLE + 9;              // altura de la cara superior del zócalo
  const z0 = cz - ((n - 1) * P) / 2;    // primer pin (extremo del USB)
  const xl = cx - (rowSpan * P) / 2, xr = cx + (rowSpan * P) / 2;
  // zócalo: base negra con dos tiras hembra exteriores
  box(g, (rowSpan + 4) * P, 9, n * P + 4, 0x1c1c1c, cx, TABLE + 4.5, cz);
  for (const x of [xl - P, xr + P]) {
    box(g, P, 0.6, n * P, 0x0d0d0d, x, yBase + 0.3, cz);
  }
  // PCB de la placa sobre el zócalo
  const pcb = box(g, pcbW, 1.6, pcbL, pcbColor, cx, yBase + 4, cz);
  pcb.userData.coreBody = true;
  // pines de la placa (dorados) y tiras macho
  const gold = mat(0xd4b04c, { metal: 0.9, rough: 0.3 });
  for (let i = 0; i < n; i++) for (const x of [xl, xr]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 4.5, 0.6), gold);
    p.position.set(x, yBase + 2, z0 + i * P);
    g.add(p);
  }
  box(g, P, 2.5, n * P, 0x111111, xl, yBase + 1.25, cz);
  box(g, P, 2.5, n * P, 0x111111, xr, yBase + 1.25, cz);
  const pins = new Map();
  const add = (spec, x, z, side) => {
    if (!spec) return;
    const [id, lbl, o] = spec;
    // agujero de la tira hembra
    const hole = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    hole.position.set(x, yBase + 0.62, z);
    g.add(hole);
    label(g, lbl, 6.5, x + side * 5.2, yBase + 0.65, z, 0, labelColor);
    const rec = pinRec(id, lbl, new THREE.Vector3(x, yBase + 0.6, z), o);
    pins.set(rec.id, rec);
  };
  left.forEach((s, i) => add(s, xl - P, z0 + i * P, -1));
  right.forEach((s, i) => add(s, xr + P, z0 + i * P, 1));
  extras?.(g, { cx, cz, yTop: yBase + 4.8, z0, xl, xr });
  return { group: g, pins };
}

function usbMicro(g, x, y, z) { box(g, 7.5, 2.6, 5.5, 0xb9b9b9, x, y + 1.3, z, { metal: 0.85, rough: 0.3 }); }
function usbC(g, x, y, z) { box(g, 9, 3.2, 7.4, 0xb9b9b9, x, y + 1.6, z, { metal: 0.85, rough: 0.3 }); }

// ---------------------------------------------------------------- Arduino Uno (emulado)
const uno = {
  id: 'uno', name: 'Arduino Uno R3', short: 'Uno', mcu: 'ATmega328P · 5 V · 16 MHz',
  description: 'El clásico. Firmware emulado (avr8js) a 16 MHz: digital, analógico, PWM y serie.',
  emulation: 'avr', fqbn: 'uno', logic: 5, ioVmax: 5.5, pinImaxAbs: 0.04, pinImaxRec: 0.02, vendor: 'Arduino',
  aliases: [['SDA', 'A4'], ['SCL', 'A5']],
  sources: [
    { net: 'core_5V', v: 5, r: 0.05, tag: '5V', label: '5 V del USB', trip: 0.5, tripMsg: 'el polifusible de 500 mA del USB ha saltado y la placa se apaga' },
    { net: 'core_IOREF', v: 5, r: 0.05, tag: 'IOREF', label: 'IOREF', trip: 0.5, tripMsg: 'el polifusible de 500 mA del USB ha saltado' },
    { net: 'core_3V3', v: 3.3, r: 0.5, tag: '3V3', label: '3,3 V', warn: 0.15, warnMsg: 'más de los 150 mA del regulador de 3,3 V' },
  ],
  build() {
    const group = buildUno();
    const pins = new Map();
    for (const p of UNO_PINS.values()) {
      const kind = p.pin.startsWith('GND') ? 'gnd' : ['5V', '3V3', 'VIN', 'IOREF'].includes(p.pin) ? 'power' : 'io';
      pins.set(`core:${p.pin}`, { ...p, id: `core:${p.pin}`, kind, net: p.net.replace('uno_', 'core_'), dip: 1.5, adc: /^A[0-5]$/.test(p.pin) ? Number(p.pin[1]) : undefined });
    }
    return { group, pins, ud: group.userData };
  },
  onFrame(core, { pinStates, powered }) {
    const d13 = pinStates.D13;
    core.ud.ledL.material.emissiveIntensity = d13?.mode === 'out' ? 3 * (d13.duty ?? 0) : 0;
    core.ud.ledOn.material.emissiveIntensity = powered ? 1.5 : 0;
  },
  defaultCode: `// Blink: parpadea el LED de la protoboard (pin 13)
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("Hola desde el simulador");
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}
`,
};

// ---------------------------------------------------------------- Arduino Nano (emulado)
const NANO_LEFT = [['D1', 'TX 1'], ['D0', 'RX 0'], ['RST1', 'RST', { kind: 'other' }], ['GND1', 'GND'], ['D2', 'D2'], ['D3', '~D3'], ['D4', 'D4'], ['D5', '~D5'], ['D6', '~D6'], ['D7', 'D7'], ['D8', 'D8'], ['D9', '~D9'], ['D10', '~D10'], ['D11', '~D11'], ['D12', 'D12']];
const NANO_RIGHT = [['VIN', 'VIN', { kind: 'power' }], ['GND2', 'GND'], ['RST2', 'RST', { kind: 'other', net: 'core_RST1' }], ['5V', '5V', { kind: 'power' }], ['A7', 'A7', { adc: 7, inputOnly: true }], ['A6', 'A6', { adc: 6, inputOnly: true }], ['A5', 'A5', { adc: 5 }], ['A4', 'A4', { adc: 4 }], ['A3', 'A3', { adc: 3 }], ['A2', 'A2', { adc: 2 }], ['A1', 'A1', { adc: 1 }], ['A0', 'A0', { adc: 0 }], ['AREF', 'AREF', { kind: 'other' }], ['3V3', '3V3', { kind: 'power' }], ['D13', 'D13']];
const nano = {
  ...uno, id: 'nano', name: 'Arduino Nano (ATmega328P)', short: 'Nano', fqbn: 'nano',
  description: 'Mismo micro que el Uno en formato pequeño, con A6/A7 analógicos. Firmware emulado.',
  aliases: [['SDA', 'A4'], ['SCL', 'A5']],
  sources: [
    { net: 'core_5V', v: 5, r: 0.08, tag: '5V', label: '5 V del USB', trip: 0.5, tripMsg: 'el fusible de 500 mA del USB ha saltado y la placa se apaga' },
    { net: 'core_3V3', v: 3.3, r: 1, tag: '3V3', label: '3,3 V', warn: 0.05, warnMsg: 'la salida de 3,3 V del Nano solo da unos 50 mA' },
  ],
  build() {
    const r = dipBoard({
      cx: -95, cz: 0, rowSpan: 6, left: NANO_LEFT, right: NANO_RIGHT, pcbW: 18, pcbL: 45, pcbColor: 0x0b6f8f,
      extras: (g, k) => {
        usbMicro(g, k.cx, k.yTop, k.z0 - 3);
        box(g, 7, 1.2, 7, 0x111111, k.cx, k.yTop + 0.6, k.cz + 4).rotation.y = Math.PI / 4;
        box(g, 3, 1, 1.5, 0xdddddd, k.cx, k.yTop + 0.5, k.cz - 8);
        const l = box(g, 1.2, 0.5, 0.8, 0x553300, k.cx - 4, k.yTop + 0.25, k.cz - 12);
        l.material.emissive = new THREE.Color(0xff9900);
        g.userData.ledL = l;
        const on = box(g, 1.2, 0.5, 0.8, 0x114411, k.cx + 4, k.yTop + 0.25, k.cz - 12);
        on.material.emissive = new THREE.Color(0x22ff44);
        g.userData.ledOn = on;
        label(g, 'NANO', 10, k.cx, k.yTop + 0.02, k.cz + 14, Math.PI / 2);
      },
    });
    return { group: r.group, pins: r.pins, ud: r.group.userData };
  },
};

// ---------------------------------------------------------------- Waveshare ESP32-S3 AMOLED 1,75"
const amoled = {
  id: 'esp32s3-amoled', name: 'Waveshare ESP32-S3-Touch-AMOLED-1.75', short: 'ESP32-S3 AMOLED', mcu: 'ESP32-S3R8 · 3,3 V · pantalla 466×466',
  description: 'Placa redonda con pantalla AMOLED táctil, botones PWR/BOOT y cabecera de 8 pines. Sube tu proyecto de Arduino (.zip) y se emula su firmware real con la pantalla, el táctil, la SD y la memoria.',
  emulation: 'wasm', logic: 3.3, ioVmax: 3.6, pinImaxAbs: 0.04, pinImaxRec: 0.02, vendor: 'Espressif',
  aliases: [],
  // pull-ups de 2,2 kΩ del bus I2C (pads SDA/SCL)
  internal: [{ a: 'core_SDA', b: 'core_3V3', r: 2200 }, { a: 'core_SCL', b: 'core_3V3', r: 2200 }],
  sources: [
    { net: 'core_VBUS', v: 5, r: 0.15, tag: 'VBUS', label: 'VBUS (USB-C)', warn: 0.5, warnMsg: 'más de 500 mA por VBUS desde el USB-C', when: 'usb' },
    { net: 'core_3V3', v: 3.3, r: 0.3, tag: '3V3', label: '3V3 (AXP2101)', warn: 0.6, warnMsg: 'mucha carga en 3V3 (además de la pantalla y el ESP32-S3)', when: 'usb' },
  ],
  build() {
    const g = new THREE.Group();
    const ud = { bodyMats: [] };
    buildAmoled175(g, { pins: [] }, ud);
    // tumbada sobre la mesa con la pantalla hacia arriba y la cabecera mirando a la protoboard
    g.position.set(-112, TABLE + 1.5, 20);
    g.traverse((o) => { o.userData.coreId = 'core'; });
    const ids = [['VBUS', 'VBUS', 'power'], ['GND', 'GND', 'gnd'], ['3V3', '3V3', 'power'], ['TXD', 'TXD (IO43)', 'io'], ['RXD', 'RXD (IO44)', 'io'], ['IO16', 'IO16', 'io'], ['IO17', 'IO17', 'io'], ['IO18', 'IO18', 'io']];
    const pins = new Map();
    ids.forEach(([id, lbl, kind], i) => {
      const rec = pinRec(id, lbl, new THREE.Vector3(g.position.x + i * P, g.position.y - 0.7, g.position.z + 0.2), { kind, dip: 0 });
      pins.set(rec.id, rec);
    });
    // pads de soldadura inferiores y conectores JST (los cables salen por debajo hacia el borde)
    const padKinds = { SDA: 'io', SCL: 'io', EX0: 'io', EX1: 'io', EX2: 'io', 'SPK+': 'other', 'SPK-': 'other', 'BAT+': 'power', 'BAT-': 'gnd' };
    for (const [id, { p, out }] of Object.entries(PACKAGES.amoled175.pads)) {
      const pos = new THREE.Vector3(...p).add(g.position);
      const rec = pinRec(id, `${id} (${id.startsWith('SPK') || id.startsWith('BAT') ? 'JST' : 'pad'})`, pos, { kind: padKinds[id], dip: 0, out: new THREE.Vector3(...out) });
      pins.set(rec.id, rec);
    }
    return { group: g, pins, ud };
  },
  onFrame(core, { dt, nodeVolt }) {
    const c = core.comp;
    c._v = [nodeVolt('VBUS') - nodeVolt('GND'), 0, nodeVolt('3V3') - nodeVolt('GND')];
    c._vbat = nodeVolt('BAT+') - nodeVolt('GND');
    tickAmoled175(c, core.ud, { dt });
  },
  defaultCode: `// ESP32-S3-Touch-AMOLED-1.75
// Con este core, el código se gestiona en el panel de firmware (pestaña Código):
// sube la carpeta de tu proyecto en .zip y se compila en el servidor para emularlo.
void setup() {
  Serial.begin(115200);
}

void loop() {
}
`,
};

// ---------------------------------------------------------------- ESP32 DevKitC V4 (38 pines)
const io = (n, extra = {}) => [`IO${n}`, `IO${n}`, extra];
const DEVKIT_LEFT = [['3V3', '3V3', { kind: 'power' }], ['EN', 'EN', { kind: 'other' }], ['VP', 'VP (36)', { inputOnly: true }], ['VN', 'VN (39)', { inputOnly: true }], io(34, { inputOnly: true }), io(35, { inputOnly: true }), io(32), io(33), io(25), io(26), io(27), io(14), io(12), ['GND1', 'GND'], io(13), ['SD2', 'SD2 (9)', { kind: 'other' }], ['SD3', 'SD3 (10)', { kind: 'other' }], ['CMD', 'CMD (11)', { kind: 'other' }], ['5V', '5V', { kind: 'power' }]];
const DEVKIT_RIGHT = [['GND2', 'GND'], io(23), io(22), ['TX0', 'TX0 (1)'], ['RX0', 'RX0 (3)'], io(21), ['GND3', 'GND'], io(19), io(18), io(5), io(17), io(16), io(4), io(0), io(2), io(15), ['SD1', 'SD1 (8)', { kind: 'other' }], ['SD0', 'SD0 (7)', { kind: 'other' }], ['CLK', 'CLK (6)', { kind: 'other' }]];
const esp32 = {
  id: 'esp32-devkitc', name: 'ESP32 DevKitC V4 (WROOM-32, 38 pines)', short: 'ESP32 DevKitC', mcu: 'ESP32 · 3,3 V · Wi-Fi/BT',
  description: 'Placa ESP32 clásica de 38 pines. Tu código del editor se compila en el servidor y se emula conectado a la protoboard: GPIO, PWM (analogWrite/LEDC), ADC, interrupciones, tone y serie.',
  emulation: 'wasm-gpio', fwBoard: 'esp32', logic: 3.3, ioVmax: 3.6, pinImaxAbs: 0.04, pinImaxRec: 0.02, vendor: 'Espressif',
  aliases: [],
  sources: [
    { net: 'core_5V', v: 4.7, r: 0.2, tag: '5V', label: '5V (USB tras el diodo)', warn: 0.5, warnMsg: 'más de 500 mA desde el USB' },
    { net: 'core_3V3', v: 3.3, r: 0.3, tag: '3V3', label: '3V3 (AMS1117)', warn: 0.5, warnMsg: 'el regulador de 3,3 V también alimenta al ESP32 (picos de 500 mA con Wi-Fi)' },
  ],
  build() {
    const r = dipBoard({
      cx: -100, cz: 0, rowSpan: 10, left: DEVKIT_LEFT, right: DEVKIT_RIGHT, pcbW: 28, pcbL: 54, pcbColor: 0x1a1a1a,
      extras: (g, k) => {
        box(g, 18, 3.1, 25.5, 0xbfbfbf, k.cx, k.yTop + 1.55, k.z0 + 9, { metal: 0.8, rough: 0.35 });
        box(g, 18, 0.8, 6, 0x1d3f8a, k.cx, k.yTop + 0.4, k.z0 - 2);
        label(g, 'ESP32-WROOM-32', 16, k.cx, k.yTop + 3.15, k.z0 + 9, 0, '#333333');
        usbMicro(g, k.cx, k.yTop, k.z0 + 47.5);
        box(g, 3, 1.5, 3, 0xdddddd, k.cx - 8, k.yTop + 0.75, k.z0 + 43);
        box(g, 3, 1.5, 3, 0xdddddd, k.cx + 8, k.yTop + 0.75, k.z0 + 43);
        label(g, 'EN', 4, k.cx - 8, k.yTop + 0.02, k.z0 + 39.5);
        label(g, 'BOOT', 5, k.cx + 8, k.yTop + 0.02, k.z0 + 39.5);
      },
    });
    return { group: r.group, pins: r.pins, ud: r.group.userData };
  },
  // id del pin de la cabecera → número de GPIO
  gpioOf(pin) {
    const m = /^IO(\d+)$/.exec(pin);
    if (m) return Number(m[1]);
    return { VP: 36, VN: 39, TX0: 1, RX0: 3 }[pin] ?? -1;
  },
  defaultCode: `// ESP32 DevKitC: parpadea un LED en IO2 (con una resistencia de 220 Ω a GND)
// y lee un potenciómetro en IO34.
void setup() {
  Serial.begin(115200);
  pinMode(2, OUTPUT);
}

void loop() {
  digitalWrite(2, !digitalRead(2));
  int v = analogRead(34);              // 0..4095 (12 bits, 0-3,3 V)
  Serial.printf("IO34 = %d (%.2f V)\\n", v, v * 3.3 / 4095);
  delay(500);
}
`,
};

// ---------------------------------------------------------------- Raspberry Pi Pico
const gp = (n, extra = {}) => [`GP${n}`, `GP${n}`, extra];
const PICO_LEFT = [gp(0), gp(1), ['GND1', 'GND'], gp(2), gp(3), gp(4), gp(5), ['GND2', 'GND'], gp(6), gp(7), gp(8), gp(9), ['GND3', 'GND'], gp(10), gp(11), gp(12), gp(13), ['GND4', 'GND'], gp(14), gp(15)];
const PICO_RIGHT = [['VBUS', 'VBUS', { kind: 'power' }], ['VSYS', 'VSYS', { kind: 'power' }], ['GND8', 'GND'], ['3V3_EN', '3V3_EN', { kind: 'other' }], ['3V3', '3V3(OUT)', { kind: 'power' }], ['ADC_VREF', 'ADC_VREF', { kind: 'other' }], gp(28, { adc: 2 }), ['GND7', 'AGND'], gp(27, { adc: 1 }), gp(26, { adc: 0 }), ['RUN', 'RUN', { kind: 'other' }], gp(22), ['GND6', 'GND'], gp(21), gp(20), gp(19), gp(18), ['GND5', 'GND'], gp(17), gp(16)];
const pico = {
  id: 'rpi-pico', name: 'Raspberry Pi Pico (RP2040)', short: 'Pi Pico', mcu: 'RP2040 · 3,3 V · 133 MHz',
  description: 'Microcontrolador RP2040. Tu código del editor (Arduino-Pico) se compila en el servidor y se emula conectado a la protoboard: GPIO, PWM, ADC (GP26-28), interrupciones, tone, serie y el LED de la placa (GP25).',
  emulation: 'wasm-gpio', fwBoard: 'pico', logic: 3.3, ioVmax: 3.6, pinImaxAbs: 0.05, pinImaxRec: 0.012, vendor: 'Raspberry Pi',
  aliases: [],
  sources: [
    { net: 'core_VBUS', v: 5, r: 0.1, tag: 'VBUS', label: 'VBUS (USB)', warn: 0.5, warnMsg: 'más de 500 mA desde el USB' },
    { net: 'core_VSYS', v: 4.7, r: 0.3, tag: 'VSYS', label: 'VSYS', warn: 0.5, warnMsg: 'mucha carga en VSYS' },
    { net: 'core_3V3', v: 3.3, r: 0.2, tag: '3V3', label: '3V3(OUT)', warn: 0.3, warnMsg: 'más de los 300 mA recomendados en 3V3(OUT)' },
  ],
  build() {
    const r = dipBoard({
      cx: -95, cz: 0, rowSpan: 7, left: PICO_LEFT, right: PICO_RIGHT, pcbW: 21, pcbL: 51, pcbColor: 0x1f6b3a,
      extras: (g, k) => {
        usbMicro(g, k.cx, k.yTop, k.z0 - 2);
        box(g, 7, 1, 7, 0x161616, k.cx, k.yTop + 0.5, k.cz + 2).rotation.y = Math.PI / 4;
        label(g, 'RP2040', 6, k.cx, k.yTop + 1.02, k.cz + 2, 0, '#bbbbbb');
        box(g, 5, 0.9, 6, 0x161616, k.cx, k.yTop + 0.45, k.cz - 12);
        box(g, 3, 1.4, 4, 0xeeeeee, k.cx - 4, k.yTop + 0.7, k.z0 + 6);
        label(g, 'BOOTSEL', 7, k.cx - 4, k.yTop + 0.02, k.z0 + 10);
        label(g, 'Pico', 8, k.cx, k.yTop + 0.02, k.cz + 16, Math.PI / 2);
        // LED de la placa (GP25), junto al USB
        const led = box(g, 1.6, 0.8, 1, 0x2a6b2a, k.cx + 6, k.yTop + 0.4, k.z0 + 4);
        led.material = led.material.clone();
        g.userData.onboardLed = led;
      },
    });
    return { group: r.group, pins: r.pins, ud: r.group.userData };
  },
  gpioOf(pin) {
    const m = /^GP(\d+)$/.exec(pin);
    return m ? Number(m[1]) : -1;
  },
  // pines sin patilla en la placa que el firmware también usa
  onboard: { 25: 'onboardLed' },
  defaultCode: `// Raspberry Pi Pico (Arduino-Pico): parpadea el LED de la placa (GP25)
void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`,
};

// ---------------------------------------------------------------- Raspberry Pi 4/5 (cabecera de 40 pines)
const PI_HEADER = ['3V3', '5V', 'GPIO2 SDA', '5V', 'GPIO3 SCL', 'GND', 'GPIO4', 'GPIO14 TXD', 'GND', 'GPIO15 RXD', 'GPIO17', 'GPIO18', 'GPIO27', 'GND', 'GPIO22', 'GPIO23', '3V3', 'GPIO24', 'GPIO10 MOSI', 'GND', 'GPIO9 MISO', 'GPIO25', 'GPIO11 SCLK', 'GPIO8 CE0', 'GND', 'GPIO7 CE1', 'ID_SD', 'ID_SC', 'GPIO5', 'GND', 'GPIO6', 'GPIO12', 'GPIO13', 'GND', 'GPIO19', 'GPIO16', 'GPIO26', 'GPIO20', 'GND', 'GPIO21'];
const rpi = {
  id: 'rpi', name: 'Raspberry Pi 4 / 5 (cabecera GPIO de 40 pines)', short: 'Raspberry Pi', mcu: 'Linux · GPIO 3,3 V',
  description: 'Ordenador de placa única. Se simula la cabecera GPIO: 5 V, 3,3 V, masas, pull-ups de 1,8 kΩ en GPIO2/3 y límites de 3,3 V.',
  emulation: null, logic: 3.3, ioVmax: 3.6, pinImaxAbs: 0.016, pinImaxRec: 0.008, vendor: 'Raspberry Pi',
  aliases: [],
  sources: [
    { net: 'core_5V', v: 5.1, r: 0.05, tag: '5V', label: '5V (fuente USB-C)', warn: 1.2, warnMsg: 'más de 1,2 A en los pines de 5 V: la Pi se queda sin margen con una fuente de 3 A' },
    { net: 'core_3V3', v: 3.3, r: 0.3, tag: '3V3', label: '3V3', warn: 0.5, warnMsg: 'demasiada carga en los pines de 3,3 V' },
  ],
  // Resistencias de pull-up físicas de la placa (I2C1)
  internal: [{ a: 'core_3', b: 'core_3V3', r: 1800 }, { a: 'core_5', b: 'core_3V3', r: 1800 }],
  build() {
    const g = new THREE.Group();
    const cx = -120, cz = 0, yTop = TABLE + 4 + 1.4;
    box(g, 85, 1.4, 56, 0x2a7a3a, cx, TABLE + 4 + 0.7, cz).userData.coreBody = true;
    for (const [x, z] of [[-39, -24.5], [-39, 24.5], [19, -24.5], [19, 24.5]]) box(g, 5, 4, 5, 0x888888, cx + x, TABLE + 2, cz + z, { metal: 0.6 });
    box(g, 15, 2.6, 15, 0xb0b0b0, cx - 10, yTop + 1.3, cz - 2, { metal: 0.8, rough: 0.3 });             // SoC con disipador
    label(g, 'Raspberry Pi', 18, cx - 14, yTop + 0.02, cz + 18, 0, '#e8f5e9');
    box(g, 21, 13.5, 16, 0xc0c0c0, cx + 33, yTop + 6.75, cz - 19, { metal: 0.8 });                      // Ethernet
    box(g, 17.5, 15.5, 13, 0xc0c0c0, cx + 34, yTop + 7.75, cz + 0, { metal: 0.8 });                      // USB
    box(g, 17.5, 15.5, 13, 0xc0c0c0, cx + 34, yTop + 7.75, cz + 18, { metal: 0.8 });                     // USB
    box(g, 9, 3.2, 7.4, 0xb9b9b9, cx - 30, yTop + 1.6, cz + 26, { metal: 0.85 });                        // USB-C
    // cabecera de 40 pines a lo largo del borde superior (−z): impares en la fila interior
    const x0 = cx - 39 + 7.1, zOdd = cz - 28 + 3.5 + P, zEven = cz - 28 + 3.5;
    box(g, 20 * P, 2.5, 2 * P, 0x111111, x0 + 9.5 * P, yTop + 1.25, (zOdd + zEven) / 2);
    const gold = mat(0xd4b04c, { metal: 0.9, rough: 0.3 });
    const pins = new Map();
    PI_HEADER.forEach((fn, i) => {
      const n = i + 1, col = Math.floor(i / 2), odd = n % 2 === 1;
      const x = x0 + col * P, z = odd ? zOdd : zEven;
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, 6, 0.64), gold);
      pin.position.set(x, yTop + 3, z);
      g.add(pin);
      const kind = fn === 'GND' ? 'gnd' : fn === '3V3' || fn === '5V' ? 'power' : fn.startsWith('ID_') ? 'other' : 'io';
      const netName = kind === 'gnd' ? 'core_GND' : kind === 'power' ? `core_${fn}` : `core_${n}`;
      const rec = pinRec(String(n), `${n} · ${fn}`, new THREE.Vector3(x, yTop + 6, z), { kind, net: netName, dip: 1.5 });
      pins.set(rec.id, rec);
      if (n <= 2 || n >= 39) label(g, String(n), 3, x, yTop + 0.02, odd ? z + 2.8 : z - 2.8);
    });
    label(g, 'GPIO', 8, x0 + 9.5 * P, yTop + 0.02, zOdd + 3.2);
    return { group: g, pins, ud: g.userData };
  },
  defaultCode: `# Raspberry Pi (Python con gpiozero) — la ejecución aún no está disponible.
from gpiozero import LED
from time import sleep

led = LED(17)
while True:
    led.toggle()
    sleep(0.5)
`,
};

// ---------------------------------------------------------------- Fuente de laboratorio
const bench = {
  id: 'bench', name: 'Fuente de alimentación de laboratorio', short: 'Fuente lab.', mcu: '0-30 V · 0-3 A',
  description: 'Sin microcontrolador: una fuente regulable con límite de corriente (modo CV/CC), para circuitos analógicos.',
  emulation: null, logic: 5, ioVmax: null, vendor: '',
  aliases: [],
  sources: [{ net: 'core_V+', v: 5, r: 0.01, tag: 'V+', label: 'Salida', bench: true }],
  build() {
    const g = new THREE.Group();
    const cx = -105, cz = 5, w = 64, h = 40, d = 50;
    box(g, w, h, d, 0x2b2f36, cx, TABLE + h / 2, cz).userData.coreBody = true;
    box(g, w - 4, h - 4, 0.6, 0x1b1e23, cx, TABLE + h / 2, cz + d / 2 + 0.3);
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 128;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(36, 18), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    scr.position.set(cx - 6, TABLE + h - 13, cz + d / 2 + 0.65);
    g.add(scr);
    for (const [x, y] of [[cx + 20, TABLE + h - 10], [cx + 20, TABLE + h - 22]]) {
      const k = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 4, 24), mat(0x999999, { metal: 0.6 }));
      k.rotation.x = Math.PI / 2; k.position.set(x, y, cz + d / 2 + 2);
      g.add(k);
    }
    const pins = new Map();
    for (const [id, lbl, color, x] of [['V+', '+', 0xd32f2f, cx - 12], ['GND', '−', 0x212121, cx]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 6, 20), mat(color));
      post.rotation.x = Math.PI / 2; post.position.set(x, TABLE + 8, cz + d / 2 + 3);
      g.add(post);
      const rec = pinRec(id, `Salida ${lbl}`, new THREE.Vector3(x, TABLE + 8, cz + d / 2 + 6.2), { kind: id === 'GND' ? 'gnd' : 'power', dip: 0 });
      pins.set(rec.id, rec);
    }
    label(g, 'V  ·  A', 12, cx + 20, TABLE + h + 0.02, cz + d / 2 - 6);
    return { group: g, pins, ud: { canvas, tex } };
  },
  onFrame(core, { srcCurrent, nodeVolt }) {
    const { canvas, tex } = core.ud;
    const ctx = canvas.getContext('2d');
    const v = nodeVolt('V+') - nodeVolt('GND'), i = Math.max(0, srcCurrent['V+'] ?? 0);
    ctx.fillStyle = '#0a1a0a'; ctx.fillRect(0, 0, 256, 128);
    ctx.font = 'bold 44px monospace'; ctx.textAlign = 'right';
    ctx.fillStyle = '#5cff7a'; ctx.fillText(`${v.toFixed(2)}V`, 240, 52);
    ctx.fillStyle = '#ffcc33'; ctx.fillText(`${i.toFixed(3)}A`, 240, 110);
    ctx.font = 'bold 22px monospace'; ctx.textAlign = 'left';
    ctx.fillStyle = core.cc ? '#ff5050' : '#5cff7a'; ctx.fillText(core.cc ? 'CC' : 'CV', 10, 30);
    tex.needsUpdate = true;
  },
  defaultCode: '// Fuente de laboratorio: no hay microcontrolador que programar.\n',
};

export const CORES = { uno, nano, 'esp32s3-amoled': amoled, 'esp32-devkitc': esp32, 'rpi-pico': pico, rpi, bench };
export const CORE_ORDER = ['uno', 'nano', 'esp32s3-amoled', 'esp32-devkitc', 'rpi-pico', 'rpi', 'bench'];
