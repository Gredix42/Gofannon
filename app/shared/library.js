// Biblioteca amplia de piezas con datos de sus fichas técnicas (valores típicos / máximos absolutos).
// Se siembra en /data/parts sin sobrescribir lo que ya tengas. "datasheet" apunta a una búsqueda
// de la referencia en alldatasheet para que puedas abrir la ficha del fabricante.

const DS = (ref) => `https://www.alldatasheet.com/view.jsp?Searchword=${encodeURIComponent(ref)}`;

// Pines con id únicos aunque el nombre se repita (p. ej. dos GND): se añade el número de pin.
function pinsFrom(names, numbered = true) {
  const count = {};
  names.forEach((n) => { count[n] = (count[n] || 0) + 1; });
  return names.map((n, i) => ({ id: count[n] > 1 ? `${n}${i + 1}` : n, name: numbered ? `${i + 1} · ${n}` : n }));
}

// ---------------------------------------------------------------- resistencias (serie E12 habitual)
const OHMS = [10, 22, 47, 100, 150, 220, 330, 470, 680, 1000, 2200, 3300, 4700, 10000, 22000, 47000, 100000, 220000, 470000, 1000000];
const ohmId = (v) => (v >= 1e6 ? `${v / 1e6}m` : v >= 1e3 ? `${String(v / 1e3).replace('.', 'k')}${Number.isInteger(v / 1e3) ? 'k' : ''}` : `${v}`);
const ohmName = (v) => (v >= 1e6 ? `${v / 1e6} MΩ` : v >= 1e3 ? `${String(v / 1e3).replace('.', ',')} kΩ` : `${v} Ω`);
const RESISTORS = OHMS.map((v) => ({
  id: `res-${ohmId(v)}`.replace(/(\d)k(\d)k$/, '$1k$2'),
  name: `Resistencia ${ohmName(v)} 1/4 W`,
  category: 'pasivos', package: 'axial', params: { span: 4 },
  pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
  model: { type: 'resistor', resistance: v },
  limits: { power_W: 0.25, v_max: 250 },
  notes: 'Película de carbono/metal, tolerancia 5 % (1 % en película metálica). 250 V máx. de trabajo.',
}));
RESISTORS.push({
  id: 'res-10-1w', name: 'Resistencia 10 Ω 1 W', category: 'pasivos', package: 'axial', params: { span: 5 },
  pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
  model: { type: 'resistor', resistance: 10 }, limits: { power_W: 1 },
  notes: 'Para limitar corriente de potencia (motores, tiras LED).',
});

// ---------------------------------------------------------------- condensadores
const cap = (id, name, c, vmax, kind, pitch, extra = {}) => ({
  id, name, category: 'pasivos', package: 'radial', params: { kind, pitch, ...extra.params },
  pins: kind === 'electrolytic'
    ? [{ id: '+', name: 'Positivo (pata larga)' }, { id: '-', name: 'Negativo (franja blanca)' }]
    : [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
  model: { type: 'capacitor', capacitance: c, polarized: kind === 'electrolytic' },
  limits: { v_max: vmax },
  notes: extra.notes || (kind === 'electrolytic' ? 'Electrolítico de aluminio: respeta la polaridad y no superes su tensión.' : 'Cerámico multicapa/disco, sin polaridad.'),
});
const CAPACITORS = [
  cap('cap-22pf', 'Condensador cerámico 22 pF (220)', 22e-12, 50, 'ceramic', 2, { notes: 'Típico para cristales de cuarzo (2 por cristal).' }),
  cap('cap-1nf', 'Condensador cerámico 1 nF (102)', 1e-9, 50, 'ceramic', 2),
  cap('cap-10nf', 'Condensador cerámico 10 nF (103)', 10e-9, 50, 'ceramic', 2),
  cap('cap-100nf', 'Condensador cerámico 100 nF (104)', 100e-9, 50, 'ceramic', 2, { notes: 'Desacoplo: uno junto a cada pin de alimentación de cada CI.' }),
  cap('cap-1uf', 'Condensador electrolítico 1 µF 50 V', 1e-6, 50, 'electrolytic', 1),
  cap('cap-10uf', 'Condensador electrolítico 10 µF 25 V', 10e-6, 25, 'electrolytic', 1),
  cap('cap-47uf', 'Condensador electrolítico 47 µF 25 V', 47e-6, 25, 'electrolytic', 1),
  cap('cap-100uf', 'Condensador electrolítico 100 µF 16 V', 100e-6, 16, 'electrolytic', 1),
  cap('cap-470uf', 'Condensador electrolítico 470 µF 16 V', 470e-6, 16, 'electrolytic', 2),
  cap('cap-1000uf', 'Condensador electrolítico 1000 µF 16 V', 1000e-6, 16, 'electrolytic', 2, { notes: 'Útil junto a servos o tiras LED para absorber picos de consumo.' }),
];

// ---------------------------------------------------------------- potenciómetros y sensores resistivos
const POTS = [
  { id: 'pot-1k', name: 'Potenciómetro 1 kΩ lineal', resistance: 1000 },
  { id: 'pot-100k', name: 'Potenciómetro 100 kΩ lineal', resistance: 100000 },
  { id: 'trimmer-10k', name: 'Trimmer 10 kΩ (3362)', resistance: 10000 },
].map((p) => ({
  id: p.id, name: p.name, category: 'entrada', package: 'pot3', params: {},
  pins: [{ id: '1', name: 'Extremo 1' }, { id: 'W', name: 'Cursor' }, { id: '3', name: 'Extremo 3' }],
  model: { type: 'pot', resistance: p.resistance }, limits: { power_W: p.id.startsWith('trimmer') ? 0.5 : 0.1 },
}));

const RESISTIVE_SENSORS = [
  { id: 'ldr-gl5528', name: 'Fotorresistencia LDR GL5528', category: 'sensores', package: 'radial', params: { kind: 'ldr', pitch: 2 },
    pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
    model: { type: 'ldr', r10: 15000, gamma: 0.7, r_dark: 1000000 }, limits: { power_W: 0.1, v_max: 150 },
    datasheet: DS('GL5528'),
    notes: 'R a 10 lux: 10-20 kΩ; en oscuridad ≥ 1 MΩ; γ ≈ 0,7. Úsala en divisor con una resistencia de 10 kΩ hacia A0. Ajusta la luz en Propiedades.' },
  { id: 'ntc-10k', name: 'Termistor NTC 10 kΩ B3950', category: 'sensores', package: 'radial', params: { kind: 'ntc', pitch: 1 },
    pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
    model: { type: 'ntc', r25: 10000, beta: 3950 }, limits: { power_W: 0.05 },
    datasheet: DS('MF52 10K 3950'),
    notes: 'R = 10 kΩ a 25 °C, B = 3950 K. En divisor con 10 kΩ; ajusta la temperatura en Propiedades.' },
];

// ---------------------------------------------------------------- LEDs
const led = (id, name, pkg, color, vf, rs, ifmax, extra = {}) => ({
  id, name, category: 'optoelectronica', package: pkg, params: { color },
  pins: [{ id: 'A', name: 'Ánodo (+, pata larga)' }, { id: 'K', name: 'Cátodo (−, lado plano)' }],
  model: { type: 'led', vf, rs }, limits: { if_max_mA: ifmax, vr_max: 5 }, ...extra,
});
const LEDS = [
  led('led-blanco-5mm', 'LED blanco 5 mm', 'led5mm', '#f4f7ff', 3.0, 20, 30),
  led('led-naranja-5mm', 'LED naranja 5 mm', 'led5mm', '#ff8a1a', 2.0, 14, 30),
  led('led-rojo-3mm', 'LED rojo 3 mm', 'led3mm', '#ff2a2a', 1.9, 15, 30),
  led('led-verde-3mm', 'LED verde 3 mm', 'led3mm', '#2aff4a', 2.1, 18, 25),
  led('led-amarillo-3mm', 'LED amarillo 3 mm', 'led3mm', '#ffd21a', 2.0, 16, 30),
  led('led-azul-3mm', 'LED azul 3 mm', 'led3mm', '#3a7bff', 3.0, 22, 30),
  led('led-blanco-3mm', 'LED blanco 3 mm', 'led3mm', '#f4f7ff', 3.0, 22, 30),
  led('led-ir-940', 'LED infrarrojo 940 nm (5 mm)', 'led5mm', '#5b2a86', 1.2, 2.5, 100,
    { datasheet: DS('TSAL6200'), notes: 'Luz invisible al ojo (aquí se ve morado tenue). Vf ≈ 1,35 V a 100 mA. Para mandos IR con IRremote.' }),
  { id: 'led-rgb-cc', name: 'LED RGB 5 mm cátodo común', category: 'optoelectronica', package: 'led_rgb5mm', params: {},
    pins: [{ id: 'R', name: 'Rojo (ánodo)' }, { id: 'K', name: 'Cátodo común (pata más larga)' }, { id: 'G', name: 'Verde (ánodo)' }, { id: 'B', name: 'Azul (ánodo)' }],
    model: { type: 'leds', diodes: [{ a: 0, k: 1, vf: 2.0, rs: 15, color: '#ff2020' }, { a: 2, k: 1, vf: 3.0, rs: 20, color: '#20ff40' }, { a: 3, k: 1, vf: 3.0, rs: 20, color: '#2060ff' }] },
    limits: { if_max_mA: 30, vr_max: 5 }, notes: 'Una resistencia por color (p. ej. 220 Ω). Usa analogWrite en pines PWM para mezclar colores.' },
  { id: 'led-rgb-ca', name: 'LED RGB 5 mm ánodo común', category: 'optoelectronica', package: 'led_rgb5mm', params: {},
    pins: [{ id: 'R', name: 'Rojo (cátodo)' }, { id: 'A', name: 'Ánodo común a +5 V (pata más larga)' }, { id: 'G', name: 'Verde (cátodo)' }, { id: 'B', name: 'Azul (cátodo)' }],
    model: { type: 'leds', diodes: [{ a: 1, k: 0, vf: 2.0, rs: 15, color: '#ff2020' }, { a: 1, k: 2, vf: 3.0, rs: 20, color: '#20ff40' }, { a: 1, k: 3, vf: 3.0, rs: 20, color: '#2060ff' }] },
    limits: { if_max_mA: 30, vr_max: 5 }, notes: 'Lógica invertida: un color se enciende con el pin en LOW.' },
];

// Display 7 segmentos 0,56" (pinout 5161AS / 5161BS)
const SEG_PINS = ['e', 'd', 'COM', 'c', 'dp', 'b', 'a', 'COM', 'f', 'g'];
const SEG_ORDER = [['a', 6], ['b', 5], ['c', 3], ['d', 1], ['e', 0], ['f', 8], ['g', 9], ['dp', 4]];
const seg7 = (id, name, ref, cathode) => ({
  id, name, category: 'optoelectronica', package: 'seg7', params: { color: '#ff2020' },
  pins: pinsFrom(SEG_PINS),
  model: {
    type: 'leds',
    diodes: SEG_ORDER.map(([seg, pin]) => (cathode ? { a: pin, k: 2, vf: 2.0, rs: 15, seg } : { a: 2, k: pin, vf: 2.0, rs: 15, seg })),
    links: [[2, 7]],
  },
  limits: { if_max_mA: 25, vr_max: 5 }, datasheet: DS(ref),
  notes: cathode ? 'Cátodo común (pines 3 y 8 a GND). Una resistencia de 220-330 Ω por segmento.' : 'Ánodo común (pines 3 y 8 a +5 V). El segmento se enciende con el pin en LOW.',
});
LEDS.push(seg7('display-7seg-cc', 'Display 7 segmentos cátodo común 0,56"', '5161AS', true));
LEDS.push(seg7('display-7seg-ca', 'Display 7 segmentos ánodo común 0,56"', '5161BS', false));

// ---------------------------------------------------------------- diodos
const diode = (id, name, ref, vf, rs, ifmax, vr, extra = {}) => ({
  id, name, category: 'semiconductores', package: 'axial', params: { span: 4, body: extra.body || 'black' },
  pins: [{ id: 'A', name: 'Ánodo' }, { id: 'K', name: 'Cátodo (banda)' }],
  model: { type: 'diode', vf, rs }, limits: { if_max_mA: ifmax, vr_max: vr }, datasheet: DS(ref), notes: extra.notes,
});
const zener = (id, vz, ref, izm, rz) => ({
  id, name: `Diodo zéner ${String(vz).replace('.', ',')} V 1 W (${ref})`, category: 'semiconductores', package: 'axial', params: { span: 4, body: 'glass' },
  pins: [{ id: 'A', name: 'Ánodo' }, { id: 'K', name: 'Cátodo (banda negra)' }],
  model: { type: 'zener', vf: 0.75, rs: 0.6, vz, rz }, limits: { if_max_mA: izm, power_W: 1 }, datasheet: DS(ref),
  notes: `Se usa en inversa (cátodo al +). Vz = ${vz} V, Izm = ${izm} mA. Siempre con resistencia en serie.`,
});
const DIODES = [
  diode('diodo-1n4007', 'Diodo rectificador 1N4007', '1N4007', 0.7, 0.35, 1000, 1000, { notes: '1 A, 1000 V. Protección de polaridad y diodo de rueda libre para relés y motores.' }),
  diode('diodo-1n5819', 'Diodo Schottky 1N5819', '1N5819', 0.3, 0.3, 1000, 40, { notes: 'Caída baja (0,6 V a 1 A). Ideal en alimentaciones.' }),
  diode('diodo-1n5408', 'Diodo rectificador 1N5408 (3 A)', '1N5408', 0.7, 0.13, 3000, 1000),
  zener('zener-3v3', 3.3, '1N4728A', 276, 10),
  zener('zener-5v1', 5.1, '1N4733A', 178, 7),
  zener('zener-12v', 12, '1N4742A', 76, 9),
  zener('zener-15v', 15, '1N4744A', 61, 14),
];

// ---------------------------------------------------------------- TO-92
const to92 = (id, name, ref, pins, limits, notes, category = 'semiconductores') => ({
  id, name, category, package: 'to92', params: { label: ref.slice(0, 7) },
  pins: pins.map(([pid, pname]) => ({ id: pid, name: pname })),
  model: { type: 'generic' }, limits, datasheet: DS(ref), notes,
});
const EBC = [['E', 'Emisor'], ['B', 'Base'], ['C', 'Colector']];
const CBE = [['C', 'Colector'], ['B', 'Base'], ['E', 'Emisor']];
const TO92 = [
  to92('bjt-2n2222a', 'Transistor NPN 2N2222A', '2N2222A', EBC, { ic_max_mA: 600, vceo_max: 40, power_W: 0.625 }, 'Patillaje mirando la cara plana: E-B-C. Hasta 600 mA: relés, LEDs de potencia.'),
  to92('bjt-2n3904', 'Transistor NPN 2N3904', '2N3904', EBC, { ic_max_mA: 200, vceo_max: 40, power_W: 0.625 }, 'Cara plana: E-B-C. Conmutación de señal.'),
  to92('bjt-2n3906', 'Transistor PNP 2N3906', '2N3906', EBC, { ic_max_mA: 200, vceo_max: 40, power_W: 0.625 }, 'Cara plana: E-B-C. Complementario del 2N3904.'),
  to92('bjt-bc547', 'Transistor NPN BC547B', 'BC547B', CBE, { ic_max_mA: 100, vceo_max: 45, power_W: 0.5 }, 'Cara plana: C-B-E (al revés que el 2N2222).'),
  to92('bjt-bc557', 'Transistor PNP BC557B', 'BC557B', CBE, { ic_max_mA: 100, vceo_max: 45, power_W: 0.5 }, 'Cara plana: C-B-E.'),
  to92('bjt-bc337', 'Transistor NPN BC337-40', 'BC337-40', CBE, { ic_max_mA: 800, vceo_max: 45, power_W: 0.625 }, 'Cara plana: C-B-E. Hasta 800 mA.'),
  to92('bjt-s8050', 'Transistor NPN S8050', 'S8050', EBC, { ic_max_mA: 500, vceo_max: 25, power_W: 0.625 }, 'Cara plana: E-B-C (comprueba tu fabricante, hay variantes).'),
  to92('bjt-s8550', 'Transistor PNP S8550', 'S8550', EBC, { ic_max_mA: 500, vceo_max: 25, power_W: 0.625 }, 'Cara plana: E-B-C.'),
  to92('mosfet-2n7000', 'MOSFET canal N 2N7000', '2N7000', [['S', 'Fuente'], ['G', 'Puerta'], ['D', 'Drenador']], { id_max_mA: 200, vds_max: 60, vgs_max: 20, power_W: 0.4 }, 'Cara plana: S-G-D. Vgs(th) 0,8-3 V: válido con 5 V de Arduino para cargas pequeñas.'),
  to92('mosfet-bs170', 'MOSFET canal N BS170', 'BS170', [['D', 'Drenador'], ['G', 'Puerta'], ['S', 'Fuente']], { id_max_mA: 500, vds_max: 60, vgs_max: 20, power_W: 0.83 }, 'Cara plana: D-G-S.'),
  to92('reg-78l05', 'Regulador 5 V 100 mA 78L05', 'LM78L05', [['OUT', 'Salida 5 V'], ['GND', 'Masa'], ['IN', 'Entrada 7-30 V']], { vin_max: 30, iout_max_mA: 100 }, 'Cara plana: OUT-GND-IN. Condensadores de 0,33 µF en la entrada y 0,1 µF en la salida.', 'alimentacion'),
  to92('sensor-ds18b20', 'Sensor de temperatura DS18B20', 'DS18B20', [['GND', 'Masa'], ['DQ', 'Datos 1-Wire'], ['VDD', 'Alimentación 3-5,5 V']], { vcc_min: 3, vcc_max: 5.5 }, 'Cara plana: GND-DQ-VDD. Pull-up de 4,7 kΩ entre DQ y VDD. Librerías OneWire + DallasTemperature. −55…125 °C, ±0,5 °C.', 'sensores'),
  to92('sensor-lm35', 'Sensor de temperatura LM35', 'LM35DZ', [['+VS', 'Alimentación 4-30 V'], ['VOUT', 'Salida 10 mV/°C'], ['GND', 'Masa']], { vcc_min: 4, vcc_max: 30 }, 'Cara plana: +VS-VOUT-GND. 10 mV/°C: T = analogRead·500/1023.', 'sensores'),
  to92('sensor-tmp36', 'Sensor de temperatura TMP36', 'TMP36', [['+VS', 'Alimentación 2,7-5,5 V'], ['VOUT', 'Salida'], ['GND', 'Masa']], { vcc_min: 2.7, vcc_max: 5.5 }, 'Cara plana: +VS-VOUT-GND. T = (V − 0,5)·100.', 'sensores'),
  to92('sensor-vs1838b', 'Receptor infrarrojo VS1838B 38 kHz', 'VS1838B', [['OUT', 'Salida (activa en bajo)'], ['GND', 'Masa'], ['VCC', 'Alimentación 2,7-5,5 V']], { vcc_min: 2.7, vcc_max: 5.5 }, 'Mirando la cúpula: OUT-GND-VCC. Librería IRremote.', 'sensores'),
  to92('sensor-a3144', 'Sensor Hall A3144 (digital)', 'A3144', [['VCC', 'Alimentación 4,5-24 V'], ['GND', 'Masa'], ['OUT', 'Salida colector abierto']], { vcc_min: 4.5, vcc_max: 24, iout_max_mA: 25 }, 'Cara con texto: VCC-GND-OUT. Salida en colector abierto: pull-up de 10 kΩ o INPUT_PULLUP.', 'sensores'),
];

// ---------------------------------------------------------------- TO-220
const to220 = (id, name, ref, pins, limits, notes, category = 'semiconductores') => ({
  id, name, category, package: 'to220', params: { label: ref.slice(0, 8) },
  pins: pins.map(([pid, pname]) => ({ id: pid, name: pname })),
  model: { type: 'generic' }, limits, datasheet: DS(ref), notes,
});
const TO220 = [
  to220('darl-tip120', 'Darlington NPN TIP120', 'TIP120', [['B', 'Base'], ['C', 'Colector'], ['E', 'Emisor']], { ic_max_mA: 5000, vceo_max: 60, power_W: 65 }, 'Vista frontal: B-C-E. 65 W con disipador, unos 2 W sin él. Resistencia de base de 1 kΩ desde el Arduino. Diodo de rueda libre con motores.'),
  to220('bjt-tip31c', 'Transistor NPN TIP31C', 'TIP31C', [['B', 'Base'], ['C', 'Colector'], ['E', 'Emisor']], { ic_max_mA: 3000, vceo_max: 100, power_W: 40 }, 'Vista frontal: B-C-E.'),
  to220('mosfet-irfz44n', 'MOSFET canal N IRFZ44N', 'IRFZ44N', [['G', 'Puerta'], ['D', 'Drenador'], ['S', 'Fuente']], { id_max_mA: 49000, vds_max: 55, vgs_max: 20 }, 'Vista frontal: G-D-S. NO es de nivel lógico (Vgs(th) 2-4 V): con 5 V conduce mal. Mejor el IRLZ44N.'),
  to220('mosfet-irlz44n', 'MOSFET canal N IRLZ44N (nivel lógico)', 'IRLZ44N', [['G', 'Puerta'], ['D', 'Drenador'], ['S', 'Fuente']], { id_max_mA: 47000, vds_max: 55, vgs_max: 16 }, 'Vista frontal: G-D-S. De nivel lógico: conduce bien con 5 V en la puerta. Resistencia de 220 Ω en serie con la puerta y de 10 kΩ de puerta a fuente.'),
  to220('mosfet-irf520', 'MOSFET canal N IRF520', 'IRF520', [['G', 'Puerta'], ['D', 'Drenador'], ['S', 'Fuente']], { id_max_mA: 9200, vds_max: 100, vgs_max: 20 }, 'Vista frontal: G-D-S. Tampoco es de nivel lógico.'),
  to220('mosfet-irf9540', 'MOSFET canal P IRF9540N', 'IRF9540N', [['G', 'Puerta'], ['D', 'Drenador'], ['S', 'Fuente']], { id_max_mA: 23000, vds_max: 100, vgs_max: 20 }, 'Vista frontal: G-D-S. Canal P: conmutación en el lado positivo.'),
  to220('reg-7805', 'Regulador 5 V 1,5 A L7805CV', 'L7805CV', [['IN', 'Entrada 7-35 V'], ['GND', 'Masa'], ['OUT', 'Salida 5 V']], { vin_max: 35, iout_max_mA: 1500 }, 'Vista frontal: IN-GND-OUT. Caída de unos 2 V. Condensadores de 0,33 µF en la entrada y 0,1 µF en la salida. Calienta: P = (Vin − 5)·I.', 'alimentacion'),
  to220('reg-7812', 'Regulador 12 V 1,5 A L7812CV', 'L7812CV', [['IN', 'Entrada 14,5-35 V'], ['GND', 'Masa'], ['OUT', 'Salida 12 V']], { vin_max: 35, iout_max_mA: 1500 }, 'Vista frontal: IN-GND-OUT.', 'alimentacion'),
  to220('reg-lm317', 'Regulador ajustable LM317T', 'LM317T', [['ADJ', 'Ajuste'], ['OUT', 'Salida 1,25-37 V'], ['IN', 'Entrada']], { vin_vout_max: 40, iout_max_mA: 1500 }, 'Vista frontal: ADJ-OUT-IN. Vout = 1,25·(1 + R2/R1), con R1 = 240 Ω.', 'alimentacion'),
];

// ---------------------------------------------------------------- circuitos integrados DIP
const ic = (id, name, ref, names, limits, notes, extraParams = {}) => ({
  id, name, category: 'circuitos-integrados', package: 'dip', params: { pinCount: names.length, label: ref, ...extraParams },
  pins: pinsFrom(names), model: { type: 'generic' }, limits, datasheet: DS(ref), notes,
});
const QUAD_GATE = ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'];
const HEX_INV = ['1A', '1Y', '2A', '2Y', '3A', '3Y', 'GND', '4Y', '4A', '5Y', '5A', '6Y', '6A', 'VCC'];
const DUAL_OPAMP = ['1OUT', '1IN-', '1IN+', 'GND', '2IN+', '2IN-', '2OUT', 'VCC'];
const HC = { vcc_min: 2, vcc_max: 6, iout_max_mA: 25 };
const ICS = [
  ic('ic-ne555', 'Temporizador NE555', 'NE555', ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'], { vcc_min: 4.5, vcc_max: 16, iout_max_mA: 200 }, 'Astable: f = 1,44/((R1+2R2)·C). RESET a VCC si no se usa; 10 nF en CTRL.'),
  ic('ic-lm358', 'Amplificador operacional doble LM358', 'LM358', DUAL_OPAMP, { vcc_min: 3, vcc_max: 32 }, 'Alimentación simple; la entrada llega hasta GND. La salida no llega a VCC (−1,5 V).'),
  ic('ic-lm393', 'Comparador doble LM393', 'LM393', DUAL_OPAMP, { vcc_min: 2, vcc_max: 36, iout_max_mA: 16 }, 'Salida en colector abierto: necesita pull-up.'),
  ic('ic-tl072', 'Amplificador operacional doble TL072 (JFET)', 'TL072', ['1OUT', '1IN-', '1IN+', 'V-', '2IN+', '2IN-', '2OUT', 'V+'], { vcc_max: 36 }, 'Bajo ruido, para audio. Alimentación simétrica (±15 V típica).'),
  ic('ic-ua741', 'Amplificador operacional µA741', 'UA741', ['OFFSET_N1', 'IN-', 'IN+', 'V-', 'OFFSET_N2', 'OUT', 'V+', 'NC'], { vcc_max: 36 }, 'Clásico didáctico; alimentación simétrica ±5…±18 V.'),
  ic('ic-lm386', 'Amplificador de audio LM386', 'LM386N-1', ['GAIN1', 'IN-', 'IN+', 'GND', 'VOUT', 'VS', 'BYPASS', 'GAIN8'], { vcc_min: 4, vcc_max: 12 }, 'Ganancia de 20 (hasta 200 con 10 µF entre los pines 1 y 8). Altavoz de 8 Ω con 250 µF en serie.'),
  ic('ic-74hc595', 'Registro de desplazamiento 74HC595', '74HC595', ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', "QH'", 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC'], { ...HC, itotal_max_mA: 70 }, '8 salidas con 3 pines (shiftOut). SRCLR a VCC y OE a GND. Máximo 70 mA en total por VCC/GND.'),
  ic('ic-74hc165', 'Registro entrada paralela 74HC165', '74HC165', ['SH/LD', 'CLK', 'E', 'F', 'G', 'H', "QH'", 'GND', 'QH', 'SER', 'A', 'B', 'C', 'D', 'CLK_INH', 'VCC'], HC, '8 entradas leídas por 3 pines (shiftIn).'),
  ic('ic-74hc00', 'Cuatro puertas NAND 74HC00', '74HC00', QUAD_GATE, HC, 'Entradas sin usar a GND o VCC, nunca al aire.'),
  ic('ic-74hc08', 'Cuatro puertas AND 74HC08', '74HC08', QUAD_GATE, HC),
  ic('ic-74hc32', 'Cuatro puertas OR 74HC32', '74HC32', QUAD_GATE, HC),
  ic('ic-74hc86', 'Cuatro puertas XOR 74HC86', '74HC86', QUAD_GATE, HC),
  ic('ic-74hc04', 'Seis inversores 74HC04', '74HC04', HEX_INV, HC),
  ic('ic-74hc14', 'Seis inversores Schmitt 74HC14', '74HC14', HEX_INV, HC, 'Para limpiar rebotes de pulsadores y señales lentas.'),
  ic('ic-74hc138', 'Decodificador 3 a 8 74HC138', '74HC138', ['A0', 'A1', 'A2', 'E1', 'E2', 'E3', 'Y7', 'GND', 'Y6', 'Y5', 'Y4', 'Y3', 'Y2', 'Y1', 'Y0', 'VCC'], HC, 'Salidas activas en bajo. E1 y E2 a GND, E3 a VCC.'),
  ic('ic-cd4017', 'Contador décadas CD4017', 'CD4017B', ['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'VSS', 'Q8', 'Q4', 'Q9', 'CO', 'CLK_INH', 'CLK', 'RESET', 'VDD'], { vcc_min: 3, vcc_max: 18, iout_max_mA: 10 }, 'Clásico con el 555 para secuenciadores de LEDs. CLK_INH y RESET a GND.'),
  ic('ic-cd4511', 'Decodificador BCD a 7 segmentos CD4511', 'CD4511B', ['B', 'C', 'LT', 'BL', 'LE', 'D', 'A', 'VSS', 'e', 'd', 'c', 'b', 'a', 'g', 'f', 'VDD'], { vcc_min: 3, vcc_max: 18, iout_max_mA: 25 }, 'Para display de cátodo común. LT y BL a VDD, LE a GND.'),
  ic('ic-cd4051', 'Multiplexor analógico 8 canales CD4051', 'CD4051B', ['Y4', 'Y6', 'Z', 'Y7', 'Y5', 'INH', 'VEE', 'VSS', 'C', 'B', 'A', 'Y3', 'Y0', 'Y1', 'Y2', 'VDD'], { vcc_min: 3, vcc_max: 18 }, 'Amplía entradas analógicas: 8 señales a un solo pin A0. INH y VEE a GND.'),
  ic('ic-uln2003', 'Driver Darlington ULN2003A', 'ULN2003A', ['IN1', 'IN2', 'IN3', 'IN4', 'IN5', 'IN6', 'IN7', 'GND', 'COM', 'OUT7', 'OUT6', 'OUT5', 'OUT4', 'OUT3', 'OUT2', 'OUT1'], { iout_max_mA: 500, vout_max: 50 }, '7 salidas de 500 mA (sumideros). COM al + de la carga para los diodos de protección. Motores paso a paso 28BYJ-48 y relés.'),
  ic('ic-l293d', 'Puente H doble L293D', 'L293D', ['1,2EN', '1A', '1Y', 'GND', 'GND', '2Y', '2A', 'VCC2', '3,4EN', '3A', '3Y', 'GND', 'GND', '4Y', '4A', 'VCC1'], { iout_max_mA: 600, vcc_max: 36 }, '2 motores DC de hasta 600 mA. VCC1 = 5 V lógica, VCC2 = alimentación de motores (4,5-36 V). Los GND centrales disipan calor.'),
  ic('ic-pc817', 'Optoacoplador PC817', 'PC817', ['ANODO', 'CATODO', 'EMISOR', 'COLECTOR'], { if_max_mA: 50, vceo_max: 35 }, 'Aísla dos circuitos. LED de entrada con 220-470 Ω. La parte del LED se simula; la del fototransistor, todavía no.'),
  ic('ic-attiny85', 'Microcontrolador ATtiny85', 'ATTINY85-20PU', ['PB5/RESET', 'PB3', 'PB4', 'GND', 'PB0', 'PB1', 'PB2', 'VCC'], { vcc_min: 2.7, vcc_max: 5.5, iout_max_mA: 40 }, 'Se programa con el Arduino como ISP. Aquí no se emula (de momento solo el Uno).'),
  ic('ic-atmega328p', 'Microcontrolador ATmega328P (DIP-28)', 'ATMEGA328P-PU', ['PC6/RESET', 'PD0/RXD', 'PD1/TXD', 'PD2', 'PD3', 'PD4', 'VCC', 'GND', 'PB6/XTAL1', 'PB7/XTAL2', 'PD5', 'PD6', 'PD7', 'PB0', 'PB1', 'PB2', 'PB3/MOSI', 'PB4/MISO', 'PB5/SCK', 'AVCC', 'AREF', 'GND', 'PC0', 'PC1', 'PC2', 'PC3', 'PC4/SDA', 'PC5/SCL'], { vcc_min: 1.8, vcc_max: 5.5, iout_max_mA: 40 }, 'El chip del Arduino Uno, para montar un «Arduino en protoboard» (cristal de 16 MHz + 2×22 pF).'),
  ic('ic-mcp3008', 'ADC 10 bits 8 canales MCP3008', 'MCP3008', ['CH0', 'CH1', 'CH2', 'CH3', 'CH4', 'CH5', 'CH6', 'CH7', 'DGND', 'CS', 'DIN', 'DOUT', 'CLK', 'AGND', 'VREF', 'VDD'], { vcc_min: 2.7, vcc_max: 5.5 }, 'SPI. Añade 8 entradas analógicas.'),
  ic('ic-pcf8574', 'Expansor de E/S I2C PCF8574', 'PCF8574', ['A0', 'A1', 'A2', 'P0', 'P1', 'P2', 'P3', 'VSS', 'P4', 'P5', 'P6', 'P7', 'INT', 'SCL', 'SDA', 'VDD'], { vcc_min: 2.5, vcc_max: 6, iout_max_mA: 25 }, '8 E/S por I2C (dirección 0x20-0x27). Es el chip de las mochilas I2C de los LCD.'),
  ic('ic-max7219', 'Driver de LED MAX7219', 'MAX7219CNG', ['DIN', 'DIG0', 'DIG4', 'GND', 'DIG6', 'DIG2', 'DIG3', 'DIG7', 'GND', 'DIG5', 'DIG1', 'LOAD', 'CLK', 'SEGA', 'SEGF', 'SEGB', 'SEGG', 'ISET', 'V+', 'SEGC', 'SEGE', 'SEGDP', 'SEGD', 'DOUT'], { vcc_min: 4, vcc_max: 5.5 }, 'Controla 64 LED (matriz 8×8 u 8 dígitos). ISET a V+ con 10 kΩ. Librería LedControl.', { rowSpan: 3 }),
];

// ---------------------------------------------------------------- módulos y sensores (cabecera en línea)
const mod = (id, name, category, label, pins, limits, notes, ref, extra = {}) => ({
  id, name, category, package: 'inline', params: { pinCount: pins.length, label, ...extra.params },
  pins: pins.map(([pid, pname]) => ({ id: pid, name: pname })),
  model: extra.model || { type: 'generic' }, limits, datasheet: ref ? DS(ref) : undefined, notes,
});
const P5 = { vcc_min: 4.5, vcc_max: 5.5 };
const P35 = { vcc_min: 3.3, vcc_max: 5.5 };
const MODULES = [
  // sensores
  mod('sensor-dht22', 'Sensor temp./humedad DHT22 (AM2302)', 'sensores', 'DHT22', [['VDD', 'Alimentación 3,3-6 V'], ['DATA', 'Datos'], ['NC', 'Sin conexión'], ['GND', 'Masa']], { vcc_min: 3.3, vcc_max: 6 }, 'Pull-up de 10 kΩ en DATA. −40…80 °C ±0,5 °C, 0-100 % HR. Una lectura cada 2 s como mínimo. Librería DHT de Adafruit.', 'DHT22'),
  mod('sensor-dht11', 'Sensor temp./humedad DHT11', 'sensores', 'DHT11', [['VDD', 'Alimentación 3,3-5,5 V'], ['DATA', 'Datos'], ['NC', 'Sin conexión'], ['GND', 'Masa']], P35, '0-50 °C ±2 °C, 20-90 % HR. Pull-up de 10 kΩ en DATA.', 'DHT11'),
  mod('sensor-hcsr04', 'Sensor ultrasonidos HC-SR04', 'sensores', 'HC-SR04', [['VCC', '5 V'], ['TRIG', 'Disparo (pulso 10 µs)'], ['ECHO', 'Eco (salida 5 V)'], ['GND', 'Masa']], { ...P5, icc_mA: 15 }, '2-400 cm. Distancia (cm) = duración del eco (µs) / 58. ECHO da 5 V: con una placa de 3,3 V hace falta divisor.', 'HC-SR04'),
  mod('sensor-hcsr501', 'Sensor de movimiento PIR HC-SR501', 'sensores', 'PIR', [['VCC', 'Alimentación 4,5-20 V'], ['OUT', 'Salida 3,3 V'], ['GND', 'Masa']], { vcc_min: 4.5, vcc_max: 20 }, 'Tarda 30-60 s en estabilizarse al encenderse. Potenciómetros de sensibilidad y de tiempo.', 'HC-SR501'),
  mod('sensor-mpu6050', 'Acelerómetro/giroscopio MPU-6050 (GY-521)', 'sensores', 'MPU6050', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['XDA', 'I2C auxiliar datos'], ['XCL', 'I2C auxiliar reloj'], ['AD0', 'Dirección (0x68/0x69)'], ['INT', 'Interrupción']], P35, 'I2C 0x68. En el Uno: SDA = A4, SCL = A5.', 'MPU-6050'),
  mod('sensor-bmp280', 'Sensor de presión BMP280 (6 pines)', 'sensores', 'BMP280', [['VCC', '3,3 V'], ['GND', 'Masa'], ['SCL', 'I2C/SPI reloj'], ['SDA', 'I2C/SPI datos'], ['CSB', 'Selección SPI'], ['SDO', 'Dirección/MISO']], { vcc_min: 1.8, vcc_max: 3.6 }, 'Ojo: muchos módulos BMP280 morados NO llevan regulador y van solo a 3,3 V.', 'BMP280'),
  mod('sensor-bme280', 'Sensor BME280 temp./humedad/presión (I2C, 4 pines)', 'sensores', 'BME280', [['VIN', '3,3-5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos']], P35, 'I2C 0x76/0x77. Con regulador y adaptador de nivel en la placa.', 'BME280'),
  mod('sensor-humedad-suelo', 'Sensor de humedad de suelo capacitivo v1.2', 'sensores', 'SUELO', [['AOUT', 'Salida analógica'], ['VCC', '3,3-5,5 V'], ['GND', 'Masa']], P35, 'Seco ≈ 2,5-3 V; mojado ≈ 1,2 V (calíbralo). No se corroe como el resistivo.'),
  mod('sensor-mq2', 'Sensor de gas MQ-2 (módulo)', 'sensores', 'MQ-2', [['VCC', '5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (umbral)'], ['AO', 'Salida analógica']], { ...P5, icc_mA: 150 }, 'El calentador consume unos 150 mA. Necesita 24-48 h de precalentamiento para medir con precisión.', 'MQ-2'),
  mod('sensor-sonido-ky038', 'Sensor de sonido KY-038', 'sensores', 'KY-038', [['AO', 'Analógica'], ['GND', 'Masa'], ['+', '3,3-5 V'], ['DO', 'Digital (umbral)']], P35, 'Detecta palmadas; no sirve para grabar audio.'),
  mod('sensor-ir-obstaculos', 'Sensor IR de obstáculos FC-51', 'sensores', 'FC-51', [['OUT', 'Salida (LOW = obstáculo)'], ['GND', 'Masa'], ['VCC', '3,3-5 V']], P35, '2-30 cm, ajustable con el potenciómetro.'),
  mod('sensor-tcrt5000', 'Sensor siguelíneas TCRT5000 (módulo)', 'sensores', 'TCRT5000', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Digital'], ['AO', 'Analógica']], P35, 'Distingue superficies blancas y negras a 1-8 mm.', 'TCRT5000'),
  mod('sensor-acs712', 'Sensor de corriente ACS712 5 A', 'sensores', 'ACS712', [['VCC', '5 V'], ['OUT', 'Salida 185 mV/A (2,5 V a 0 A)'], ['GND', 'Masa']], P5, 'La corriente a medir pasa por el borne de tornillo (aislado). I = (V − 2,5)/0,185.', 'ACS712'),
  mod('sensor-hx711', 'Amplificador de báscula HX711', 'sensores', 'HX711', [['GND', 'Masa'], ['DT', 'Datos'], ['SCK', 'Reloj'], ['VCC', '2,6-5,5 V']], { vcc_min: 2.6, vcc_max: 5.5 }, 'Para células de carga. Librería HX711; requiere calibración.', 'HX711'),
  mod('sensor-ky040', 'Encoder rotativo KY-040', 'entrada', 'KY-040', [['CLK', 'Canal A'], ['DT', 'Canal B'], ['SW', 'Pulsador'], ['+', '5 V'], ['GND', 'Masa']], P35, '20 pasos por vuelta. Lee CLK/DT por interrupciones.'),
  mod('joystick-ky023', 'Joystick analógico KY-023', 'entrada', 'JOYSTICK', [['GND', 'Masa'], ['+5V', '5 V'], ['VRX', 'Eje X (analógico)'], ['VRY', 'Eje Y (analógico)'], ['SW', 'Pulsador (a GND)']], P35, 'Centro ≈ 512. SW necesita INPUT_PULLUP.'),
  mod('teclado-4x4', 'Teclado de membrana 4×4', 'entrada', 'TECLADO', [['R1', 'Fila 1'], ['R2', 'Fila 2'], ['R3', 'Fila 3'], ['R4', 'Fila 4'], ['C1', 'Columna 1'], ['C2', 'Columna 2'], ['C3', 'Columna 3'], ['C4', 'Columna 4']], {}, 'Librería Keypad. 8 pines digitales.'),
  mod('rfid-rc522', 'Lector RFID RC522 13,56 MHz', 'modulos', 'RC522', [['SDA', 'SS (SPI)'], ['SCK', 'SPI reloj'], ['MOSI', 'SPI MOSI'], ['MISO', 'SPI MISO'], ['IRQ', 'Interrupción'], ['GND', 'Masa'], ['RST', 'Reset'], ['3.3V', 'Alimentación SOLO 3,3 V']], { vcc_min: 2.5, vcc_max: 3.6 }, 'Se alimenta a 3,3 V: si lo conectas a 5 V se daña. En el Uno: SCK = 13, MISO = 12, MOSI = 11, SS = 10. Librería MFRC522.', 'MFRC522'),
  mod('gps-neo6m', 'GPS NEO-6M (GY-GPS6MV2)', 'modulos', 'NEO-6M', [['VCC', '3,3-5 V'], ['RX', 'Recepción (3,3 V)'], ['TX', 'Transmisión'], ['GND', 'Masa']], P35, '9600 baudios NMEA. Usa SoftwareSerial; el primer fix tarda minutos al aire libre. Librería TinyGPS++.', 'NEO-6M'),
  mod('rtc-ds3231', 'Reloj de tiempo real DS3231', 'modulos', 'DS3231', [['32K', 'Salida 32 kHz'], ['SQW', 'Onda cuadrada / alarma'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['VCC', '3,3-5,5 V'], ['GND', 'Masa']], P35, 'Precisión ±2 ppm, con pila CR2032. I2C 0x68. Librería RTClib.', 'DS3231'),
  mod('microsd-modulo', 'Módulo lector microSD (SPI)', 'modulos', 'microSD', [['GND', 'Masa'], ['VCC', '5 V'], ['MISO', 'SPI MISO'], ['MOSI', 'SPI MOSI'], ['SCK', 'SPI reloj'], ['CS', 'Selección']], P5, 'Lleva regulador y adaptador de nivel. Tarjeta en FAT32. Librería SD.'),
  mod('bt-hc05', 'Bluetooth HC-05', 'modulos', 'HC-05', [['EN', 'Modo AT'], ['VCC', '3,6-6 V'], ['GND', 'Masa'], ['TXD', 'Transmisión'], ['RXD', 'Recepción (3,3 V)'], ['STATE', 'Estado de conexión']], { vcc_min: 3.6, vcc_max: 6 }, 'RXD admite 3,3 V: usa un divisor 1 kΩ/2 kΩ desde el TX del Arduino. 9600 baudios (38400 en modo AT).', 'HC-05'),
  mod('pantalla-lcd1602-i2c', 'Pantalla LCD 16×2 con módulo I2C', 'modulos', 'LCD1602 I2C', [['GND', 'Masa'], ['VCC', '5 V'], ['SDA', 'I2C datos'], ['SCL', 'I2C reloj']], P5, 'Dirección 0x27 o 0x3F. Ajusta el contraste con el potenciómetro azul. Librería LiquidCrystal_I2C.', 'LCD1602'),
  mod('pantalla-oled-ssd1306', 'Pantalla OLED 0,96" 128×64 SSD1306 (I2C)', 'modulos', 'OLED 0.96', [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos']], P35, 'I2C 0x3C. Librerías Adafruit_SSD1306 + GFX (ocupan bastante RAM en el Uno). Algunos módulos traen VCC y GND al revés: míralo en la serigrafía.', 'SSD1306'),
  mod('pantalla-oled-128x32', 'Pantalla OLED 0,91" 128×32 SSD1306 (I2C)', 'modulos', 'OLED 0.91', [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos']], P35, 'I2C 0x3C. Adafruit_SSD1306 con display(128, 32, &Wire, -1).', 'SSD1306'),
  mod('pantalla-lcd2004-i2c', 'Pantalla LCD 20×4 con módulo I2C', 'modulos', 'LCD2004 I2C', [['GND', 'Masa'], ['VCC', '5 V'], ['SDA', 'I2C datos'], ['SCL', 'I2C reloj']], P5, 'Dirección 0x27 o 0x3F. LiquidCrystal_I2C lcd(0x27, 20, 4).', 'LCD2004'),
  mod('display-tm1637', 'Display 4 dígitos TM1637', 'modulos', 'TM1637', [['CLK', 'Reloj'], ['DIO', 'Datos'], ['VCC', '3,3-5 V'], ['GND', 'Masa']], P35, 'Relojes y contadores con solo 2 pines. Librería TM1637Display.', 'TM1637'),
  mod('matriz-max7219', 'Matriz LED 8×8 con MAX7219', 'modulos', 'MAX7219 8x8', [['VCC', '5 V'], ['GND', 'Masa'], ['DIN', 'Datos'], ['CS', 'Carga'], ['CLK', 'Reloj']], { ...P5, icc_mA: 330 }, 'Encadenables. A brillo máximo puede consumir más de 300 mA. Librerías LedControl o MD_Parola.', 'MAX7219'),
  mod('matriz-max7219-4en1', 'Matriz LED 32×8 (4 × 8×8) MAX7219 FC-16', 'modulos', 'MAX7219 4en1', [['VCC', '5 V'], ['GND', 'Masa'], ['DIN', 'Datos'], ['CS', 'Carga'], ['CLK', 'Reloj']], { ...P5, icc_mA: 1000 }, 'Cuatro MAX7219 encadenados (módulo FC-16). Librerías MD_MAX72XX / MD_Parola con FC16_HW. A brillo máximo con todo encendido pasa de 1 A: aliméntalo aparte.', 'MAX7219'),
  mod('led-ws2812b', 'Barra de 8 LED WS2812B (NeoPixel)', 'modulos', 'WS2812B', [['VCC', '5 V'], ['DIN', 'Datos'], ['GND', 'Masa']], { ...P5, ma_por_led: 60 }, 'Hasta 60 mA por LED en blanco a tope. Pon 330 Ω en DIN y 1000 µF entre VCC y GND. Más de unos 8 LED necesitan fuente aparte. Librería Adafruit_NeoPixel / FastLED.', 'WS2812B'),
  mod('anillo-ws2812b-16', 'Anillo de 16 LED WS2812B (NeoPixel)', 'modulos', 'WS2812B x16', [['VCC', '5 V'], ['DIN', 'Datos'], ['GND', 'Masa']], { ...P5, ma_por_led: 60 }, 'Hasta 0,96 A en blanco a tope: con USB baja el brillo (setBrightness). Librería Adafruit_NeoPixel / FastLED.', 'WS2812B'),
  mod('tira-ws2812b-30', 'Tira de 30 LED WS2812B (NeoPixel, 1 m)', 'modulos', 'WS2812B x30', [['VCC', '5 V'], ['DIN', 'Datos'], ['GND', 'Masa']], { ...P5, ma_por_led: 60 }, 'Hasta 1,8 A en blanco: necesita fuente de 5 V aparte con la masa común al micro. 330 Ω en DIN y 1000 µF en la entrada.', 'WS2812B'),
  mod('led-ws2812b-1', 'LED WS2812B suelto (módulo)', 'modulos', 'WS2812B', [['VCC', '5 V'], ['DIN', 'Datos'], ['GND', 'Masa']], { ...P5, ma_por_led: 60 }, 'Un solo píxel RGB direccionable.', 'WS2812B'),
  // actuadores
  mod('servo-sg90', 'Microservo SG90', 'actuadores', 'SG90', [['GND', 'Masa (marrón)'], ['VCC', '4,8-6 V (rojo)'], ['SIG', 'Señal PWM 50 Hz (naranja)']], { vcc_min: 4.8, vcc_max: 6 }, '0-180°, librería Servo. Picos de varios cientos de mA al moverse: con más de uno, usa fuente aparte (GND común).', 'SG90'),
  mod('relay-1ch-5v', 'Módulo relé 1 canal 5 V', 'actuadores', 'RELÉ', [['VCC', '5 V'], ['GND', 'Masa'], ['IN', 'Control']], { ...P5, icc_mA: 75 }, 'La bobina consume unos 70 mA (el módulo ya lleva transistor y diodo). Contactos 10 A 250 V CA: cuidado con la red eléctrica. Muchos se activan con IN en LOW.', 'SRD-05VDC-SL-C'),
  mod('stepper-28byj48', 'Motor paso a paso 28BYJ-48 + driver ULN2003', 'actuadores', '28BYJ-48', [['IN1', 'Bobina 1'], ['IN2', 'Bobina 2'], ['IN3', 'Bobina 3'], ['IN4', 'Bobina 4'], ['-', 'Masa'], ['+', '5-12 V']], { vcc_min: 5, vcc_max: 12 }, '2048 pasos por vuelta (modo completo). Consume unos 240 mA: alimenta el driver aparte del pin 5V si puedes. Librería Stepper o AccelStepper.', '28BYJ-48'),
  mod('driver-l298n', 'Driver de motores L298N (entradas lógicas)', 'actuadores', 'L298N', [['ENA', 'PWM motor A'], ['IN1', 'Dirección A1'], ['IN2', 'Dirección A2'], ['IN3', 'Dirección B1'], ['IN4', 'Dirección B2'], ['ENB', 'PWM motor B']], { iout_max_mA: 2000, vcc_max: 35 }, 'Los bornes de 12 V, GND y motores van aparte. Cae unos 2 V (bipolar): para motores pequeños, mejor el TB6612FNG.', 'L298N'),
  mod('driver-l298n-completo', 'Driver de motores L298N (módulo completo con bornes)', 'actuadores', 'L298N', [['12V', 'Alimentación motores (5-35 V)'], ['GND', 'Masa'], ['5V', 'Salida 5 V (regulador, con el puente puesto)'], ['ENA', 'PWM motor A (puente a 5 V)'], ['IN1', 'Dirección A1'], ['IN2', 'Dirección A2'], ['IN3', 'Dirección B1'], ['IN4', 'Dirección B2'], ['ENB', 'PWM motor B (puente a 5 V)'], ['OUT1', 'Motor A'], ['OUT2', 'Motor A'], ['OUT3', 'Motor B'], ['OUT4', 'Motor B']], { iout_max_mA: 2000, vcc_max: 35 }, 'Puente H doble bipolar: cae ~1,4 V arriba y ~0,9 V abajo. Quita los puentes de ENA/ENB para controlar la velocidad con PWM.', 'L298N'),
  mod('buzzer-activo', 'Zumbador activo 5 V', 'actuadores', 'BUZZER', [['+', 'Positivo (pata larga)'], ['-', 'Negativo']], { power_W: 0.5 }, 'Suena solo con poner HIGH (lleva el oscilador dentro). Unos 30 mA a 5 V. En el simulador suena cuando le llega corriente.', 'TMB12A05',
    { model: { type: 'resistor', resistance: 170 } }),
  mod('buzzer-pasivo', 'Zumbador pasivo (magnético 16 Ω)', 'actuadores', 'PASIVO', [['+', 'Positivo'], ['-', 'Negativo']], { power_W: 0.5 }, 'Necesita tone(pin, frecuencia). Directo a un pin consume más de 40 mA: pon un transistor o una resistencia de 100 Ω en serie.', 'buzzer 16 ohm',
    { model: { type: 'resistor', resistance: 16 } }),
  mod('motor-dc-130', 'Motor DC 130 (3-6 V)', 'actuadores', 'MOTOR DC', [['+', 'Terminal +'], ['-', 'Terminal −']], { power_W: 4 }, 'Arranque de 0,5-1 A: nunca directo a un pin. Transistor (TIP120 o MOSFET IRLZ44N) + diodo 1N4007 en paralelo. Se simula con su fuerza contraelectromotriz: arranca con ~0,8 A y en vacío baja a ~0,15 A.', 'RF-300'),
  mod('interruptor-spdt', 'Interruptor deslizante SPDT SS12D00', 'entrada', 'SPDT', [['A', 'Contacto A'], ['COM', 'Común'], ['B', 'Contacto B']], { i_max_mA: 500 }, 'Haz clic sobre él en 3D para cambiarlo de posición.', 'SS12D00',
    { model: { type: 'spdt' } }),
  // alimentación
  mod('pila-9v', 'Pila 9 V alcalina (6LR61) con clip', 'alimentacion', 'PILA 9V', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { i_max_mA: 100 }, 'Unos 500 mAh y resistencia interna de 1-2 Ω. Por encima de 100 mA se agota muy rápido.', '6LR61',
    { model: { type: 'battery', v: 9, r_int: 1.7 } }),
  mod('portapilas-2aa', 'Portapilas 2×AA (3 V)', 'alimentacion', '2xAA 3V', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { i_max_mA: 1000 }, 'Unos 2500 mAh.', 'LR6',
    { model: { type: 'battery', v: 3, r_int: 0.3 } }),
  mod('portapilas-4aa', 'Portapilas 4×AA (6 V)', 'alimentacion', '4xAA 6V', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { i_max_mA: 1000 }, 'Bueno para servos y motores pequeños.', 'LR6',
    { model: { type: 'battery', v: 6, r_int: 0.6 } }),
  mod('pila-cr2032', 'Pila de botón CR2032 (3 V)', 'alimentacion', 'CR2032', [['+', 'Positivo'], ['-', 'Negativo']], { i_max_mA: 15 }, '220 mAh. Pensada para consumos de µA; con 15 mA cae mucho la tensión.', 'CR2032',
    { model: { type: 'battery', v: 3, r_int: 15 } }),
];

// ---------------------------------------------------------------- pantallas (protocolo completo)
// model.pinmap: qué pin hace cada función; model.screen: medidas del módulo para el 3D
const dispMod = (id, name, label, pins, limits, notes, ref, model) => ({ ...mod(id, name, 'pantallas', label, pins, limits, notes, ref), model: { type: 'module', ...model } });
const P33 = { vcc_min: 3, vcc_max: 3.6 };
const LCD_PAR_PINS = [['VSS', 'Masa'], ['VDD', '5 V'], ['V0', 'Contraste (potenciómetro 10 kΩ o resistencia a masa)'], ['RS', 'Registro: orden (LOW) / dato (HIGH)'], ['RW', 'Lectura/escritura (a masa)'],
  ['E', 'Enable'], ['D0', 'Dato 0 (sin usar en modo 4 bits)'], ['D1', 'Dato 1 (sin usar en modo 4 bits)'], ['D2', 'Dato 2 (sin usar en modo 4 bits)'], ['D3', 'Dato 3 (sin usar en modo 4 bits)'],
  ['D4', 'Dato 4'], ['D5', 'Dato 5'], ['D6', 'Dato 6'], ['D7', 'Dato 7'], ['A', 'Ánodo de la luz (+5 V con 220 Ω)'], ['K', 'Cátodo de la luz (masa)']];
const LCD_PAR_MAP = { rs: 'RS', en: 'E', d4: 'D4', d5: 'D5', d6: 'D6', d7: 'D7' };
const EPD_PINS = [['BUSY', 'Ocupada (salida, HIGH mientras refresca)'], ['RES', 'Reset'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['CS', 'Selección SPI'], ['SCL', 'Reloj SPI'], ['SDA', 'MOSI: datos SPI'], ['GND', 'Masa'], ['VCC', '3,3 V']];
const EPD_MAP = { busy: 'BUSY', rst: 'RES', dc: 'DC', cs: 'CS', sck: 'SCL', mosi: 'SDA' };
const PANTALLAS = [
  dispMod('tft-st7735-18', 'Pantalla TFT 1,8" 128×160 ST7735 (SPI)', 'TFT 1.8 ST7735',
    [['VCC', '3,3-5 V (lleva regulador)'], ['GND', 'Masa'], ['CS', 'Selección SPI'], ['RESET', 'Reset'], ['A0', 'DC: orden (LOW) / dato (HIGH)'], ['SDA', 'MOSI: datos SPI'], ['SCK', 'Reloj SPI'], ['LED', 'Retroiluminación (3,3 V)']],
    P35, 'Librería Adafruit_ST7735: Adafruit_ST7735 tft(CS, A0, RESET); tft.initR(INITR_BLACKTAB). En el Uno: SCK = 13 y SDA = 11 (o SPI por software en otros pines). Entradas de 3,3 V: con el Uno pon divisores o resistencias en serie. LED a 3,3 V.', 'ST7735',
    { behavior: 'tft', variant: 1, vlogic: 3.6, pinmap: { cs: 'CS', dc: 'A0', rst: 'RESET', sck: 'SCK', mosi: 'SDA', bl: 'LED' }, blR: 150,
      screen: { w: 35, d: 57, vw: 28.03, vh: 35.04, oz: -3, pcb: '#b3282d', px: [128, 160] } }),
  dispMod('tft-st7789-154', 'Pantalla IPS 1,54" 240×240 ST7789 (SPI, sin CS)', 'IPS 1.54 ST7789',
    [['GND', 'Masa'], ['VCC', '3,3 V'], ['SCL', 'Reloj SPI'], ['SDA', 'MOSI: datos SPI'], ['RES', 'Reset'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['BLK', 'Retroiluminación (al aire = encendida; LOW = apagada)']],
    P33, 'Sin pin CS: ocupa el bus SPI para ella sola (modo SPI 2/3). Adafruit_ST7789 tft(-1, DC, RES); tft.init(240, 240, SPI_MODE2). Panel IPS (la librería manda INVON). Solo 3,3 V.', 'ST7789',
    { behavior: 'tft', variant: 2, vlogic: 3.6, vmax: 3.6, pinmap: { dc: 'DC', rst: 'RES', sck: 'SCL', mosi: 'SDA', bl: 'BLK' }, blPullup: true, blR: 47000,
      screen: { w: 31, d: 40, vw: 27.7, vh: 27.7, oz: -2, pcb: '#1d2a6b', px: [240, 240] } }),
  dispMod('tft-st7789-20', 'Pantalla IPS 2,0" 240×320 ST7789 (SPI)', 'IPS 2.0 ST7789',
    [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['SCL', 'Reloj SPI'], ['SDA', 'MOSI: datos SPI'], ['RES', 'Reset'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['CS', 'Selección SPI'], ['BL', 'Retroiluminación (al aire = encendida)']],
    P35, 'Adafruit_ST7789 tft(CS, DC, RES); tft.init(240, 320). Panel IPS. Entradas de 3,3 V.', 'ST7789',
    { behavior: 'tft', variant: 3, vlogic: 3.6, pinmap: { cs: 'CS', dc: 'DC', rst: 'RES', sck: 'SCL', mosi: 'SDA', bl: 'BL' }, blPullup: true, blR: 47000,
      screen: { w: 38, d: 60, vw: 30.6, vh: 40.8, oz: -2, pcb: '#1d2a6b', px: [240, 320] } }),
  dispMod('tft-ili9341-28', 'Pantalla TFT 2,8" 240×320 ILI9341 táctil (SPI + XPT2046)', 'TFT 2.8 ILI9341',
    [['VCC', '3,3-5 V (lleva regulador)'], ['GND', 'Masa'], ['CS', 'Selección SPI'], ['RESET', 'Reset'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['SDI', 'MOSI: datos SPI'], ['SCK', 'Reloj SPI'], ['LED', 'Retroiluminación (3,3 V)'],
      ['SDO', 'MISO: lectura SPI'], ['T_CLK', 'Táctil: reloj SPI'], ['T_CS', 'Táctil: selección'], ['T_DIN', 'Táctil: MOSI'], ['T_DO', 'Táctil: MISO'], ['T_IRQ', 'Táctil: LOW con el dedo apoyado']],
    P35, 'Adafruit_ILI9341 tft(CS, DC, RESET) + XPT2046_Touchscreen ts(T_CS, T_IRQ). El táctil comparte el bus SPI (T_CLK con SCK, T_DIN con SDI, T_DO con SDO). Entradas de 3,3 V. En el simulador pulsa sobre la pantalla 3D para tocarla (valores en bruto ≈ 200-3900).', 'ILI9341',
    { behavior: 'tft', variant: 4, vlogic: 3.6, pinmap: { cs: 'CS', dc: 'DC', rst: 'RESET', sck: 'SCK', mosi: 'SDI', miso: 'SDO', bl: 'LED' }, blR: 1000,
      touch: { cs: 'T_CS', sck: 'T_CLK', mosi: 'T_DIN', miso: 'T_DO', irq: 'T_IRQ' },
      screen: { w: 50, d: 86, vw: 43.2, vh: 57.6, oz: -4, pcb: '#b3282d', px: [240, 320] } }),
  dispMod('lcd-nokia5110', 'Pantalla Nokia 5110 84×48 PCD8544 (SPI)', 'NOKIA 5110',
    [['RST', 'Reset'], ['CE', 'Selección (CS)'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['DIN', 'Datos'], ['CLK', 'Reloj'], ['VCC', '3,3 V'], ['BL', 'Luz (3,3 V con 330 Ω)'], ['GND', 'Masa']],
    P33, 'Adafruit_PCD8544 display(CLK, DIN, DC, CE, RST) (SPI por software) o display(DC, CE, RST) por SPI hardware. display.begin(); display.setContrast(50). Solo 3,3 V: con el Uno, resistencias de 10 kΩ en serie en las señales.', 'PCD8544',
    { behavior: 'nokia5110', pinmap: { rst: 'RST', cs: 'CE', dc: 'DC', mosi: 'DIN', sck: 'CLK', bl: 'BL' }, blR: 330,
      screen: { w: 45, d: 45, vw: 35, vh: 20, oz: -2, pcb: '#1f4f9a', px: [336, 192] } }),
  dispMod('oled-ssd1306-spi', 'Pantalla OLED 0,96" 128×64 SSD1306 (SPI, 7 pines)', 'OLED SPI',
    [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['D0', 'Reloj SPI (SCK)'], ['D1', 'Datos SPI (MOSI)'], ['RES', 'Reset'], ['DC', 'Orden (LOW) / dato (HIGH)'], ['CS', 'Selección SPI']],
    P35, 'Adafruit_SSD1306 display(128, 64, &SPI, DC, RES, CS) o por software (128, 64, D1, D0, DC, RES, CS). Más rápida que la versión I2C.', 'SSD1306',
    { behavior: 'oledspi', h: 64, pinmap: { sck: 'D0', mosi: 'D1', rst: 'RES', dc: 'DC', cs: 'CS' },
      screen: { w: 27, d: 27, vw: 22, vh: 11, oz: 0, pcb: '#1a3c8f', px: [256, 128], oled: true } }),
  dispMod('oled-sh1106-13', 'Pantalla OLED 1,3" 128×64 SH1106 (I2C)', 'OLED 1.3 SH1106',
    [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos']],
    P35, 'Ojo: chip SH1106, no SSD1306. Librerías Adafruit_SH110X (Adafruit_SH1106G display(128, 64, &Wire, -1); display.begin(0x3C)) o U8g2 (U8G2_SH1106_128X64_NONAME_F_HW_I2C).', 'SH1106',
    { behavior: 'oled1106', h: 64, screen: { w: 35, d: 33, vw: 29.4, vh: 14.7, oz: -1, pcb: '#1a3c8f', px: [256, 128], oled: true } }),
  dispMod('epd-29-bn', 'Pantalla de tinta electrónica 2,9" 128×296 B/N (SSD1680, SPI)', 'E-PAPER 2.9',
    EPD_PINS, P33, 'GxEPD2: GxEPD2_BW<GxEPD2_290_BS, GxEPD2_290_BS::HEIGHT> display(GxEPD2_290_BS(CS, DC, RES, BUSY)). Refresco completo ≈ 1,5 s (parcial ≈ 0,4 s): BUSY sube mientras tanto. La imagen se queda sin alimentación.', 'SSD1680',
    { behavior: 'epd', variant: 1, vlogic: 3.6, vmax: 3.6, pinmap: EPD_MAP, screen: { w: 36.7, d: 79, vw: 29.1, vh: 66.9, oz: -2, pcb: '#202020', px: [128, 296], paper: true } }),
  dispMod('epd-213-bn', 'Pantalla de tinta electrónica 2,13" 122×250 B/N (SSD1680, SPI)', 'E-PAPER 2.13',
    EPD_PINS, P33, 'GxEPD2: GxEPD2_BW<GxEPD2_213_BN, GxEPD2_213_BN::HEIGHT> display(GxEPD2_213_BN(CS, DC, RES, BUSY)).', 'SSD1680',
    { behavior: 'epd', variant: 2, vlogic: 3.6, vmax: 3.6, pinmap: EPD_MAP, screen: { w: 30, d: 65, vw: 23.7, vh: 48.55, oz: -2, pcb: '#202020', px: [122, 250], paper: true } }),
  dispMod('epd-29-bnr', 'Pantalla de tinta electrónica 2,9" 128×296 B/N/rojo (SSD1680, SPI)', 'E-PAPER 2.9 R',
    EPD_PINS, P33, 'GxEPD2: GxEPD2_3C<GxEPD2_290_C90c, GxEPD2_290_C90c::HEIGHT> display(GxEPD2_290_C90c(CS, DC, RES, BUSY)). Tres colores: refresco lento (≈ 4 s) y sin refresco parcial.', 'SSD1680',
    { behavior: 'epd', variant: 3, vlogic: 3.6, vmax: 3.6, pinmap: EPD_MAP, screen: { w: 36.7, d: 79, vw: 29.1, vh: 66.9, oz: -2, pcb: '#202020', px: [128, 296], paper: true } }),
  dispMod('lcd1602-paralelo', 'Pantalla LCD 16×2 HD44780 (paralelo, 16 pines)', 'LCD1602',
    LCD_PAR_PINS, P5, 'Librería LiquidCrystal (modo 4 bits): LiquidCrystal lcd(RS, E, D4, D5, D6, D7). RW a masa, V0 a un potenciómetro de 10 kΩ (o 1-2 kΩ a masa) y la luz A con 220 Ω a 5 V. El modo de 8 bits no se simula.', 'HD44780',
    { behavior: 'lcdpar', cols: 16, rows: 2, pinmap: LCD_PAR_MAP, screen: { w: 80, d: 36, vw: 64, vh: 15, oz: 0, pcb: '#1f7a3a', lcd: true } }),
  dispMod('lcd2004-paralelo', 'Pantalla LCD 20×4 HD44780 (paralelo, 16 pines)', 'LCD2004',
    LCD_PAR_PINS, P5, 'LiquidCrystal lcd(RS, E, D4, D5, D6, D7); lcd.begin(20, 4). Mismo cableado que el 16×2.', 'HD44780',
    { behavior: 'lcdpar', cols: 20, rows: 4, pinmap: LCD_PAR_MAP, screen: { w: 98, d: 60, vw: 77, vh: 26, oz: 0, pcb: '#1f7a3a', lcd: true } }),
];
MODULES.push(...PANTALLAS);

// ---------------------------------------------------------------- comunicaciones (protocolo completo)
// model.board/decor: forma del módulo en 3D (cajas y cilindros sobre la placa, en mm)
const comMod = (id, name, label, pins, limits, notes, ref, model) => ({ ...mod(id, name, 'comunicaciones', label, pins, limits, notes, ref), model: { type: 'module', ...model } });
const COMUNICACIONES = [
  comMod('gsm-sim800l', 'Módulo GSM/GPRS SIM800L (SMS, llamadas, HTTP)', 'SIM800L',
    [['NET', 'Antena (muelle)'], ['VCC', '3,4-4,4 V (picos de 2 A)'], ['RST', 'Reset (LOW = reinicia)'], ['RXD', 'Recepción (2,8 V)'], ['TXD', 'Transmisión'], ['GND', 'Masa']],
    { vcc_min: 3.4, vcc_max: 4.4, i_peak_mA: 2000 }, 'Órdenes AT por serie (autobaudios: el simulador usa los de Propiedades). SMS (AT+CMGF=1, AT+CMGS), llamadas (ATD, ATA, ATH), HTTP (AT+SAPBR, AT+HTTPACTION). NO va a 5 V: LiPo de 3,7 V o reductor de 2 A. RXD con divisor desde un Arduino de 5 V. Librerías: SoftwareSerial a mano, Adafruit FONA o TinyGSM.', 'SIM800L',
    { behavior: 'sim800', uart: ['TXD', 'RXD'], board: { w: 22, d: 26, color: '#1b4f8c' },
      decor: [{ box: [15.8, 2.4, 17.8], at: [0, 0, 12], color: '#9aa0a6', metal: true }, { box: [12, 1.2, 13], at: [0, 2.4, 12], color: '#2c2c2c' }, { cyl: [2.2, 9], at: [-9.5, 0, 22], color: '#c8a248', metal: true }] }),
  comMod('wifi-esp01', 'Módulo Wi-Fi ESP-01 (ESP8266, firmware AT)', 'ESP-01',
    [['GND', 'Masa'], ['TX', 'Transmisión (3,3 V)'], ['GPIO2', 'GPIO2'], ['EN', 'CH_PD: a 3,3 V para encenderlo'], ['GPIO0', 'GPIO0 (LOW al arrancar = modo programación)'], ['RST', 'Reset'], ['RX', 'Recepción (3,3 V)'], ['VCC', '3,3 V (hasta 300 mA)']],
    { vcc_min: 3, vcc_max: 3.6, i_peak_mA: 300 }, 'Firmware AT a 115200 baudios: AT+CWJAP para conectar, AT+CIPSTART/CIPSEND para TCP, AT+CIPSERVER para servir páginas. Solo 3,3 V y EN a 3,3 V. El pin 3V3 de un Uno no da bastante corriente: usa un regulador AMS1117.', 'ESP8266',
    { behavior: 'esp01', uart: ['TX', 'RX'], baud: 115200, board: { w: 24.8, d: 14.3, color: '#1f2a3a' },
      decor: [{ box: [5, 0.8, 5], at: [3, 0, 7], color: '#151515' }, { box: [12, 0.1, 5], at: [-3, 0, 12], color: '#c8a248', metal: true }, { box: [3, 1, 3], at: [-8, 0, 5], color: '#202020' }] }),
  comMod('radio-hc12', 'Radio HC-12 433 MHz (serie transparente, hasta 1 km)', 'HC-12',
    [['VCC', '3,2-5,5 V'], ['GND', 'Masa'], ['RXD', 'Recepción'], ['TXD', 'Transmisión'], ['SET', 'LOW = modo AT (9600)']],
    { vcc_min: 3.2, vcc_max: 5.5 }, 'Lo que entra por RXD sale por radio a otro HC-12 en el mismo canal. Con SET a LOW acepta AT, AT+B9600, AT+C001 (canal), AT+P8 (potencia), AT+RX. En el simulador, varios HC-12 del circuito se oyen entre sí.', 'HC-12',
    { behavior: 'hc12', uart: ['TXD', 'RXD'], aux: ['SET'], board: { w: 27.4, d: 13.2, color: '#1d5a2c' },
      decor: [{ box: [16, 2.2, 10], at: [-2, 0, 6.6], color: '#b9bec4', metal: true }, { cyl: [2.4, 9], at: [11, 0, 11], color: '#c8a248', metal: true }] }),
  comMod('mp3-dfplayer', 'Reproductor MP3 DFPlayer Mini (microSD)', 'DFPlayer',
    [['VCC', '3,2-5 V'], ['RX', 'Recepción (con 1 kΩ en serie)'], ['TX', 'Transmisión'], ['DAC_R', 'Salida de línea derecha'], ['DAC_L', 'Salida de línea izquierda'], ['SPK_1', 'Altavoz + (hasta 3 W)'], ['GND', 'Masa'], ['SPK_2', 'Altavoz −'], ['BUSY', 'LOW mientras suena']],
    { vcc_min: 3.2, vcc_max: 5.2 }, 'Librería DFRobotDFPlayerMini a 9600 baudios: myDFPlayer.begin(serie), volume(20), play(1)... Pistas 0001.mp3, 0002.mp3... en la raíz de la microSD. Altavoz de 3 W 4-8 Ω directo a SPK_1/SPK_2.', 'DFPlayer Mini',
    { behavior: 'dfplayer', uart: ['TX', 'RX'], board: { w: 22, d: 20.5, color: '#2a3550' },
      decor: [{ box: [14, 1.6, 15], at: [0, 0, 10], color: '#a8adb3', metal: true }, { box: [11, 0.6, 2], at: [0, 1.6, 2.5], color: '#222' }] }),
  comMod('rs485-max485', 'Transceptor RS485 MAX485 (Modbus RTU)', 'MAX485',
    [['RO', 'Salida del receptor → RX del micro'], ['RE', '/RE: LOW = recibir'], ['DE', 'DE: HIGH = transmitir'], ['DI', 'Entrada del transmisor ← TX del micro'], ['VCC', '5 V'], ['B', 'Bus B (−)'], ['A', 'Bus A (+)'], ['GND', 'Masa']],
    P5, 'Une RE y DE a un pin: HIGH para transmitir, LOW para recibir (ModbusMaster: preTransmission/postTransmission). En el bus hay un esclavo Modbus RTU simulado (funciones 3, 4, 6, 16...) con los registros de Propiedades.', 'MAX485',
    { behavior: 'rs485', uart: ['RO', 'DI'], aux: ['DE', 'RE'], board: { w: 44, d: 14, color: '#1b4f8c' },
      decor: [{ box: [5, 1.6, 6], at: [-4, 0, 7], color: '#111' }, { box: [7.6, 7, 7], at: [14, 0, 7], color: '#2f6fd1' }] }),
  comMod('radio-nrf24l01', 'Radio nRF24L01+ 2,4 GHz (SPI)', 'nRF24L01',
    [['GND', 'Masa'], ['VCC', '3,3 V (1,9-3,6 V)'], ['CE', 'Habilita TX/RX'], ['CSN', 'Selección SPI'], ['SCK', 'Reloj SPI'], ['MOSI', 'Datos SPI hacia el módulo'], ['MISO', 'Datos SPI desde el módulo'], ['IRQ', 'Interrupción (LOW)']],
    { vcc_min: 1.9, vcc_max: 3.6 }, 'Librería RF24: RF24 radio(CE, CSN). Solo 3,3 V en VCC (las señales toleran 5 V); pon 10 µF entre VCC y GND. En el Uno: SCK 13, MOSI 11, MISO 12. En el simulador, «otro nodo» contesta los ACK y puedes mandarle paquetes; dos nRF24 del circuito se oyen entre sí.', 'nRF24L01',
    { behavior: 'nrf24', pinmap: { cs: 'CSN', ce: 'CE', sck: 'SCK', mosi: 'MOSI', miso: 'MISO', irq: 'IRQ' }, board: { w: 15, d: 29, color: '#1a5c2a' },
      decor: [{ box: [4, 0.9, 4], at: [0, 0, 6], color: '#111' }, { box: [3, 1, 2], at: [-4, 0, 10], color: '#bbb', metal: true }, { box: [12, 0.05, 9], at: [0, 0, 22], color: '#c8a248', metal: true }] }),
  comMod('lora-ra02', 'Radio LoRa Ra-02 SX1278 433 MHz (SPI)', 'LoRa SX1278',
    [['GND', 'Masa'], ['3.3V', '3,3 V'], ['RST', 'Reset'], ['DIO0', 'Interrupción (TxDone/RxDone)'], ['NSS', 'Selección SPI'], ['SCK', 'Reloj SPI'], ['MOSI', 'Datos SPI hacia el módulo'], ['MISO', 'Datos SPI desde el módulo']],
    { vcc_min: 1.8, vcc_max: 3.7 }, 'Librería LoRa (Sandeep Mistry): LoRa.setPins(NSS, RST, DIO0); LoRa.begin(433E6). Todo a 3,3 V: con el Uno, adaptador de nivel en NSS, SCK, MOSI y RST. Paquetes con LoRa.beginPacket()/endPacket() y LoRa.parsePacket().', 'SX1278',
    { behavior: 'lora', pinmap: { cs: 'NSS', rst: 'RST', sck: 'SCK', mosi: 'MOSI', miso: 'MISO', dio0: 'DIO0' }, board: { w: 22, d: 24, color: '#1b4f8c' },
      decor: [{ box: [17, 2.4, 16], at: [0, 0, 11], color: '#b9bec4', metal: true }, { cyl: [2.2, 10], at: [9, 0, 21], color: '#c8a248', metal: true }] }),
  comMod('can-mcp2515', 'Módulo CAN bus MCP2515 + TJA1050 (SPI)', 'MCP2515 CAN',
    [['INT', 'Interrupción (LOW)'], ['SCK', 'Reloj SPI'], ['SI', 'MOSI'], ['SO', 'MISO'], ['CS', 'Selección SPI'], ['GND', 'Masa'], ['VCC', '5 V']],
    P5, 'Librería mcp_can (coryjfowler): MCP_CAN CAN0(CS); CAN0.begin(MCP_ANY, CAN_500KBPS, MCP_8MHZ); CAN0.setMode(MCP_NORMAL). Cristal de 8 MHz. Bornes CANH/CANL con resistencia de 120 Ω en los extremos del bus.', 'MCP2515',
    { behavior: 'mcp2515', pinmap: { int: 'INT', sck: 'SCK', mosi: 'SI', miso: 'SO', cs: 'CS' }, board: { w: 40, d: 28, color: '#1b4f8c' },
      decor: [{ box: [8, 2, 8], at: [-6, 0, 12], color: '#111' }, { box: [5, 1.6, 6], at: [8, 0, 12], color: '#111' }, { box: [10, 3, 4], at: [-6, 0, 22], color: '#c0c3c8', metal: true }, { box: [10, 9, 8], at: [12, 0, 22], color: '#2f6fd1' }] }),
  comMod('nfc-pn532', 'Lector NFC PN532 V3 (I2C)', 'PN532 NFC',
    [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['SDA', 'I2C datos'], ['SCL', 'I2C reloj'], ['IRQ', 'Respuesta lista (LOW)'], ['RST', 'Reset']],
    P35, 'Pon los interruptores en I2C (1 = ON, 0 = OFF). Librería Adafruit_PN532: Adafruit_PN532 nfc(IRQ, RST); nfc.begin(); nfc.SAMConfig(); nfc.readPassiveTargetID(...). Las tarjetas MIFARE Classic se leen y escriben como en el RC522.', 'PN532',
    { behavior: 'pn532', irqPin: 'IRQ', board: { w: 42.7, d: 40.4, color: '#b3282d' },
      decor: [{ box: [7, 1, 7], at: [0, 0, 14], color: '#111' }, { box: [36, 0.05, 20], at: [0, 0, 28], color: '#c8a248', metal: true }] }),
];
MODULES.push(...COMUNICACIONES);

// ---------------------------------------------------------------- más sensores (protocolo completo o circuito)
const sMod = (id, name, label, pins, limits, notes, ref, model, cat = 'sensores') => ({ ...mod(id, name, cat, label, pins, limits, notes, ref), model: { type: 'module', ...model } });
const I2C4 = (v = 'VIN') => [[v, '3,3-5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos']];
const SENSORES2 = [
  sMod('sensor-bh1750', 'Sensor de luz BH1750 (GY-302, I2C)', 'BH1750', [...I2C4('VCC'), ['ADDR', 'Dirección (GND = 0x23, VCC = 0x5C)']], P35, '1-65535 lux. Librería BH1750 (claws): lightMeter.begin(); lightMeter.readLightLevel().', 'BH1750', { behavior: 'bh1750', board: { w: 18.5, d: 13.9, color: '#1b4f8c' }, decor: [{ box: [3, 1, 3], at: [0, 0, 8], color: '#111' }] }),
  sMod('sensor-sht31', 'Sensor de temperatura y humedad SHT31 (I2C)', 'SHT31', I2C4(), P35, '±0,3 °C, ±2 % HR. I2C 0x44 (0x45 con ADR a VIN). Librería Adafruit_SHT31.', 'SHT31', { behavior: 'sht31', board: { w: 18, d: 16, color: '#1b4f8c' }, decor: [{ box: [2.5, 0.9, 2.5], at: [0, 0, 9], color: '#c8c8c0' }] }),
  sMod('sensor-aht20', 'Sensor de temperatura y humedad AHT20 (I2C)', 'AHT20', I2C4(), P35, 'I2C 0x38. Librería Adafruit_AHTX0 (también para el AHT10).', 'AHT20', { behavior: 'aht20', board: { w: 16, d: 13, color: '#1b4f8c' }, decor: [{ box: [3, 1, 3], at: [0, 0, 8], color: '#111' }] }),
  sMod('sensor-htu21d', 'Sensor de temperatura y humedad HTU21D (GY-21, I2C)', 'HTU21D', I2C4(), P35, 'I2C 0x40. Librería Adafruit_HTU21DF.', 'HTU21D', { behavior: 'htu21', board: { w: 15, d: 15, color: '#6b2d8f' }, decor: [{ box: [3, 1, 3], at: [0, 0, 8], color: '#e8e8e0' }] }),
  sMod('sensor-si7021', 'Sensor de temperatura y humedad Si7021 (GY-21, I2C)', 'Si7021', I2C4(), P35, 'I2C 0x40. Librería Adafruit_Si7021.', 'Si7021', { behavior: 'si7021', board: { w: 15, d: 15, color: '#6b2d8f' }, decor: [{ box: [3, 1, 3], at: [0, 0, 8], color: '#e8e8e0' }] }),
  sMod('sensor-bmp180', 'Sensor de presión BMP180 (GY-68, I2C)', 'BMP180', I2C4(), P35, '300-1100 hPa. I2C 0x77. Librería Adafruit_BMP085 (vale para el BMP180).', 'BMP180', { behavior: 'bmp180', board: { w: 13, d: 11, color: '#6b2d8f' }, decor: [{ box: [3.6, 1, 3.6], at: [0, 0, 6], color: '#c0c3c8', metal: true }] }),
  sMod('sensor-ina219', 'Sensor de corriente y tensión INA219 (I2C)', 'INA219', [[ 'VCC', '3-5,5 V (lógica)'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['VIN-', 'Hacia la carga'], ['VIN+', 'Desde la fuente']], P35,
    'Pon el sensor en serie con la carga (VIN+ a la fuente, VIN− a la carga): mide la corriente real del circuito con su resistencia de 0,1 Ω (hasta ±3,2 A) y la tensión de VIN− (hasta 26 V). Librería Adafruit_INA219.', 'INA219', { behavior: 'ina219', board: { w: 25.5, d: 22.8, color: '#1b4f8c' }, decor: [{ box: [6, 1.4, 3], at: [0, 0, 8], color: '#111' }, { box: [10, 8, 7], at: [0, 0, 17], color: '#2f6fd1' }] }),
  sMod('adc-ads1115', 'Convertidor ADC ADS1115 16 bits 4 canales (I2C)', 'ADS1115', [['VDD', '2-5,5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['ADDR', 'Dirección (GND 0x48, VDD 0x49, SDA 0x4A, SCL 0x4B)'], ['ALRT', 'Alerta / listo'], ['A0', 'Entrada 0'], ['A1', 'Entrada 1'], ['A2', 'Entrada 2'], ['A3', 'Entrada 3']], P35,
    'Mide de verdad las tensiones del circuito en A0-A3 (ganancia de ±6,144 V a ±0,256 V). Librería Adafruit_ADS1X15: ads.begin(); ads.readADC_SingleEnded(0); ads.computeVolts(...).', 'ADS1115', { behavior: 'ads1115', board: { w: 28, d: 17.5, color: '#1b4f8c' }, decor: [{ box: [3, 1, 3], at: [0, 0, 9], color: '#111' }] }),
  sMod('adc-ads1015', 'Convertidor ADC ADS1015 12 bits 4 canales (I2C)', 'ADS1015', [['VDD', '2-5,5 V'], ['GND', 'Masa'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['ADDR', 'Dirección'], ['ALRT', 'Alerta'], ['A0', 'Entrada 0'], ['A1', 'Entrada 1'], ['A2', 'Entrada 2'], ['A3', 'Entrada 3']], P35,
    'Como el ADS1115 pero de 12 bits y más rápido. Librería Adafruit_ADS1X15 (Adafruit_ADS1015).', 'ADS1015', { behavior: 'ads1015', board: { w: 28, d: 17.5, color: '#1b4f8c' }, decor: [{ box: [3, 1, 3], at: [0, 0, 9], color: '#111' }] }),
  sMod('pwm-pca9685', 'Controlador de 16 PWM / servos PCA9685 (I2C)', 'PCA9685', [['GND', 'Masa'], ['OE', 'Salidas: LOW = activas'], ['SCL', 'I2C reloj'], ['SDA', 'I2C datos'], ['VCC', '3-5 V (lógica)'], ['V+', 'Alimentación de los servos'],
    ...Array.from({ length: 16 }, (_, n) => [`PWM${n}`, `Salida ${n} (con 220 Ω)`])], P35,
    '16 salidas PWM de 12 bits (24-1526 Hz). Librería Adafruit_PWMServoDriver: pwm.begin(); pwm.setPWMFreq(50); pwm.setPWM(n, 0, pulso). Los servos conectados a una salida se mueven en el simulador.', 'PCA9685', { behavior: 'pca9685', board: { w: 62.5, d: 25.4, color: '#1b4f8c' },
      decor: [{ box: [8, 1.4, 8], at: [0, 0, 12], color: '#111' }, { box: [40, 8, 7.5], at: [8, 0, 21], color: '#222' }] }, 'modulos'),
  sMod('sensor-tcs34725', 'Sensor de color TCS34725 (I2C)', 'TCS34725', [['LED', 'LED blanco (HIGH o al aire = encendido)'], ['INT', 'Interrupción'], ['SDA', 'I2C datos'], ['SCL', 'I2C reloj'], ['VIN', '3,3-5 V'], ['GND', 'Masa']], P35,
    'I2C 0x29. Librería Adafruit_TCS34725: tcs.getRawData(&r, &g, &b, &c).', 'TCS34725', { behavior: 'tcs34725', board: { w: 20, d: 20, color: '#1b4f8c' }, decor: [{ box: [2, 1, 2], at: [0, 0, 10], color: '#111' }, { box: [3, 1.2, 2.5], at: [-4, 0, 10], color: '#fafafa' }] }),
  sMod('sensor-mlx90614', 'Termómetro infrarrojo MLX90614 (GY-906, I2C)', 'MLX90614', I2C4(), P35, 'Mide sin contacto (−70…380 °C) y la temperatura ambiente. I2C 0x5A. Librería Adafruit_MLX90614.', 'MLX90614', { behavior: 'mlx90614', board: { w: 17, d: 11.5, color: '#1b4f8c' }, decor: [{ cyl: [4.7, 4.3], at: [0, 0, 6], color: '#b9bec4', metal: true }] }),
  sMod('sensor-qmc5883l', 'Brújula QMC5883L (GY-271, I2C)', 'QMC5883L', [...I2C4('VCC'), ['DRDY', 'Dato listo']], P35, 'I2C 0x0D. Librería QMC5883LCompass (compass.getAzimuth()). Lejos de imanes y motores.', 'QMC5883L', { behavior: 'qmc5883', board: { w: 18, d: 14, color: '#1b4f8c' }, decor: [{ box: [3, 0.9, 3], at: [0, 0, 8], color: '#111' }] }),
  sMod('sensor-hmc5883l', 'Brújula HMC5883L (GY-273, I2C)', 'HMC5883L', [...I2C4('VCC'), ['DRDY', 'Dato listo']], P35, 'I2C 0x1E. Librería Adafruit_HMC5883_U.', 'HMC5883L', { behavior: 'hmc5883', board: { w: 18, d: 14, color: '#1b4f8c' }, decor: [{ box: [3, 0.9, 3], at: [0, 0, 8], color: '#111' }] }),
  sMod('sensor-vl53l0x', 'Sensor de distancia láser VL53L0X (ToF, I2C)', 'VL53L0X', [...I2C4(), ['GPIO1', 'Interrupción'], ['XSHUT', 'Apagado (LOW)']], P35, '3-200 cm. I2C 0x29. Librería VL53L0X de Pololu: sensor.init(); sensor.readRangeSingleMillimeters().', 'VL53L0X', { behavior: 'vl53l0x', board: { w: 25, d: 10.7, color: '#6b2d8f' }, decor: [{ box: [4.4, 1, 2.4], at: [0, 0, 6], color: '#111' }] }),
  sMod('sensor-sgp30', 'Sensor de calidad del aire SGP30 (eCO2/TVOC, I2C)', 'SGP30', I2C4(), P35, 'I2C 0x58. Librería Adafruit_SGP30: sgp.begin(); sgp.IAQmeasure(); sgp.eCO2, sgp.TVOC. Necesita 15 s para dar valores reales.', 'SGP30', { behavior: 'sgp30', board: { w: 18, d: 16, color: '#1b4f8c' }, decor: [{ box: [2.5, 0.9, 2.5], at: [0, 0, 9], color: '#c8c8c0' }] }),
  sMod('rtc-ds1307', 'Reloj de tiempo real DS1307 (Tiny RTC, I2C)', 'DS1307', [['GND', 'Masa'], ['VCC', '5 V'], ['SDA', 'I2C datos'], ['SCL', 'I2C reloj'], ['SQ', 'Onda cuadrada']], P5, 'I2C 0x68 con pila CR2032. Menos preciso que el DS3231 (±2 s/día). Librería RTClib (RTC_DS1307).', 'DS1307', { behavior: 'ds1307', board: { w: 27, d: 28, color: '#1b4f8c' }, decor: [{ cyl: [10, 3.2], at: [0, 0, 16], color: '#c0c3c8', metal: true }, { box: [5, 1.6, 6], at: [-9, 0, 6], color: '#111' }] }, 'modulos'),
  sMod('sensor-max6675', 'Termopar tipo K con MAX6675 (SPI)', 'MAX6675', [['GND', 'Masa'], ['VCC', '3-5 V'], ['SCK', 'Reloj'], ['CS', 'Selección'], ['SO', 'Datos (salida)']], P35,
    '0-1024 °C con resolución de 0,25 °C. Librería MAX6675 de Adafruit: MAX6675 termopar(SCK, CS, SO); termopar.readCelsius() (como mucho una lectura cada 250 ms).', 'MAX6675', { behavior: 'max6675', pinmap: { sck: 'SCK', cs: 'CS', miso: 'SO' }, board: { w: 25, d: 15, color: '#b3282d' }, decor: [{ box: [5, 1.6, 4], at: [0, 0, 6], color: '#111' }, { box: [8, 6, 6], at: [0, 0, 12], color: '#2f6fd1' }] }),
  // analógicos / digitales
  sMod('sensor-ldr-modulo', 'Módulo fotorresistencia LDR (LM393, AO + DO)', 'LDR', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (LOW con luz)'], ['AO', 'Salida analógica']], P35, 'AO baja con la luz. DO compara con el potenciómetro.', 'GL5528', { behavior: 'ldr', board: { w: 32, d: 14, color: '#1b4f8c' }, decor: [{ cyl: [2.5, 2], at: [-10, 0, 9], color: '#d9a441' }, { box: [5, 1.6, 4], at: [4, 0, 7], color: '#111' }, { box: [5, 5, 5], at: [11, 0, 8], color: '#2f6fd1' }] }),
  sMod('sensor-llama', 'Sensor de llama IR (KY-026 / LM393)', 'LLAMA', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (LOW con fuego)'], ['AO', 'Salida analógica']], P35, 'Fototransistor IR de 760-1100 nm, unos 60° de ángulo.', 'KY-026', { behavior: 'flame', board: { w: 32, d: 14, color: '#1b4f8c' }, decor: [{ cyl: [2.5, 5], at: [-12, 0, 9], color: '#111' }, { box: [5, 5, 5], at: [8, 0, 8], color: '#2f6fd1' }] }),
  sMod('sensor-lluvia', 'Sensor de lluvia (placa + módulo LM393)', 'LLUVIA', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (LOW mojado)'], ['AO', 'Salida analógica']], P35, 'La placa de pistas se conecta al módulo con dos cables. Seca AO ≈ VCC.', 'YL-83', { behavior: 'rain', board: { w: 30, d: 16, color: '#1b4f8c' }, decor: [{ box: [5, 1.6, 4], at: [0, 0, 7], color: '#111' }, { box: [5, 5, 5], at: [8, 0, 10], color: '#2f6fd1' }] }),
  sMod('sensor-nivel-agua', 'Sensor de nivel de agua (analógico)', 'NIVEL AGUA', [['S', 'Señal analógica'], ['+', '3-5 V'], ['-', 'Masa']], { vcc_min: 3, vcc_max: 5 }, 'Pistas expuestas: S sube con el nivel (0-40 mm).', 'water level', { behavior: 'waterlevel', board: { w: 20, d: 62, color: '#b3282d' }, decor: [{ box: [16, 0.05, 40], at: [0, 0, 38], color: '#c8a248', metal: true }] }),
  sMod('sensor-uv-guva', 'Sensor de luz ultravioleta GUVA-S12SD', 'UV GUVA', [['GND', 'Masa'], ['VCC', '3,3-5 V'], ['OUT', 'Salida analógica (0,1 V por índice UV)']], P35, 'Índice UV ≈ V(OUT) / 0,1 V.', 'GUVA-S12SD', { behavior: 'uv', board: { w: 15, d: 18, color: '#6b2d8f' }, decor: [{ box: [3.5, 1.4, 2.8], at: [0, 0, 10], color: '#e9e9e9' }] }),
  sMod('sensor-ntc-ky013', 'Módulo termistor NTC 10 kΩ (KY-013)', 'NTC', [['S', 'Señal'], ['VCC', '3,3-5 V'], ['GND', 'Masa']], P35, 'Divisor con una NTC de 10 kΩ (B = 3950): calcula la temperatura con la ecuación beta.', 'KY-013', { behavior: 'ntc', board: { w: 18.5, d: 15, color: '#111111' }, decor: [{ cyl: [1.6, 4], at: [0, 0, 10], color: '#1b5e20' }] }),
  sMod('sensor-pulso', 'Sensor de pulso cardíaco (PulseSensor)', 'PULSO', [['S', 'Señal analógica'], ['+', '3-5 V'], ['-', 'Masa']], P35, 'Pon el dedo encima: la señal sube con cada latido. Librería PulseSensor Playground.', 'pulse sensor', { behavior: 'pulse', board: { w: 16, d: 16, color: '#1f1f1f' }, decor: [{ cyl: [7.8, 1], at: [0, 0, 9], color: '#2a6e2a' }, { cyl: [1.2, 1.2], at: [0, 1, 9], color: '#4caf50' }] }),
  sMod('sensor-inclinacion', 'Sensor de inclinación SW-520D (módulo)', 'INCLINACIÓN', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital']], P35, 'Bola metálica dentro de un tubo: cambia DO al inclinarse más de unos 30°.', 'SW-520D', { behavior: 'tilt', board: { w: 32, d: 14, color: '#1b4f8c' }, decor: [{ cyl: [2.8, 10], at: [-10, 0, 8], color: '#c0c3c8', metal: true }] }),
  sMod('sensor-vibracion', 'Sensor de vibración SW-420 (módulo)', 'VIBRACIÓN', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (HIGH al vibrar)']], P35, 'Muelle dentro de un tubo; la sensibilidad se ajusta con el potenciómetro.', 'SW-420', { behavior: 'vibration', board: { w: 32, d: 14, color: '#1b4f8c' }, decor: [{ cyl: [2.8, 10], at: [-10, 0, 8], color: '#c0c3c8', metal: true }] }),
  sMod('sensor-reed', 'Sensor magnético reed (módulo)', 'REED', [['VCC', '3,3-5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (LOW con imán)']], P35, 'Ampolla de vidrio con dos láminas que se cierran con un imán.', 'reed switch', { behavior: 'reed', board: { w: 32, d: 14, color: '#1b4f8c' }, decor: [{ box: [14, 2, 2], at: [-6, 0, 8], color: '#d8e8e0' }] }),
  sMod('sensor-tactil-ttp223', 'Sensor táctil capacitivo TTP223', 'TÁCTIL', [['I/O', 'Salida (HIGH al tocar)'], ['VCC', '2-5,5 V'], ['GND', 'Masa']], { vcc_min: 2, vcc_max: 5.5 }, 'Se toca el círculo de la placa. Puentes A/B: modo enclavado y salida invertida.', 'TTP223', { behavior: 'touch', board: { w: 15, d: 11, color: '#b3282d' }, decor: [{ cyl: [4.5, 0.2], at: [0, 0, 6], color: '#c8a248', metal: true }] }),
  sMod('sensor-mq135', 'Sensor de calidad del aire MQ-135 (módulo)', 'MQ-135', [['VCC', '5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (umbral)'], ['AO', 'Salida analógica']], { ...P5, icc_mA: 150 }, 'NH3, NOx, alcohol, benceno, humo y CO2 (aproximado). Calentador de 150 mA: 24 h de precalentamiento.', 'MQ-135', { behavior: 'mq2', board: { w: 32, d: 22, color: '#1b4f8c' }, decor: [{ cyl: [9.5, 7], at: [-6, 0, 12], color: '#9aa0a6', metal: true }] }),
  sMod('sensor-mq7', 'Sensor de monóxido de carbono MQ-7 (módulo)', 'MQ-7', [['VCC', '5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (umbral)'], ['AO', 'Salida analógica']], { ...P5, icc_mA: 150 }, 'CO de 20 a 2000 ppm. En rigor necesita ciclos de 5 V / 1,4 V en el calentador.', 'MQ-7', { behavior: 'mq2', board: { w: 32, d: 22, color: '#1b4f8c' }, decor: [{ cyl: [9.5, 7], at: [-6, 0, 12], color: '#9aa0a6', metal: true }] }),
  sMod('sensor-mq3', 'Sensor de alcohol MQ-3 (módulo)', 'MQ-3', [['VCC', '5 V'], ['GND', 'Masa'], ['DO', 'Salida digital (umbral)'], ['AO', 'Salida analógica']], { ...P5, icc_mA: 150 }, 'Alcohol en el aliento (0,05-10 mg/L).', 'MQ-3', { behavior: 'mq2', board: { w: 32, d: 22, color: '#1b4f8c' }, decor: [{ cyl: [9.5, 7], at: [-6, 0, 12], color: '#9aa0a6', metal: true }] }),
  sMod('sensor-sonido-ky037', 'Sensor de sonido KY-037 (micrófono grande)', 'KY-037', [['AO', 'Analógica'], ['GND', 'Masa'], ['+', '3,3-5 V'], ['DO', 'Digital (umbral)']], P35, 'Como el KY-038 con un micrófono más sensible.', 'KY-037', { behavior: 'ky038' }),
  sMod('sensor-jsn-sr04t', 'Sensor ultrasonidos estanco JSN-SR04T', 'JSN-SR04T', [['VCC', '5 V'], ['TRIG', 'Disparo'], ['ECHO', 'Eco'], ['GND', 'Masa']], { ...P5, icc_mA: 30 }, '25-450 cm, sonda impermeable con cable. Mismo protocolo que el HC-SR04 (no mide por debajo de unos 25 cm).', 'JSN-SR04T', { behavior: 'hcsr04', board: { w: 41, d: 28, color: '#1b4f8c' }, decor: [{ cyl: [9, 9], at: [0, 0, 15], color: '#222' }] }),
  sMod('sensor-rcwl0516', 'Sensor de movimiento por microondas RCWL-0516', 'RCWL-0516', [['VCC', 'VIN 4-28 V'], ['OUT', 'Salida 3,3 V (HIGH con movimiento)'], ['GND', 'Masa']], { vcc_min: 4, vcc_max: 28 }, 'Radar Doppler de 3,2 GHz: detecta movimiento a 5-7 m incluso a través de plástico o madera.', 'RCWL-0516', { behavior: 'pir', board: { w: 17.3, d: 35.9, color: '#1b4f8c' }, decor: [{ box: [12, 0.05, 20], at: [0, 0, 22], color: '#c8a248', metal: true }] }),
  sMod('sensor-voltaje-25v', 'Sensor de tensión 0-25 V (divisor 30 kΩ / 7,5 kΩ)', 'VOLT 25V', [['VIN', 'Tensión a medir (+)'], ['GND', 'Masa'], ['S', 'Salida = VIN / 5']], { vin_max: 25 }, 'Solo dos resistencias: S = VIN × 7,5 / 37,5. En el Arduino: V = analogRead × 5 / 1023 × 5.', 'voltage sensor', { behavior: 'vdiv', board: { w: 27, d: 14, color: '#b3282d' } }),
];
MODULES.push(...SENSORES2);
ICS.push(ic('ic-mcp23017', 'Expansor de E/S I2C MCP23017 (16 pines)', 'MCP23017', ['GPB0', 'GPB1', 'GPB2', 'GPB3', 'GPB4', 'GPB5', 'GPB6', 'GPB7', 'VDD', 'VSS', 'NC', 'SCL', 'SDA', 'NC', 'A0', 'A1', 'A2', 'RESET', 'INTB', 'INTA', 'GPA0', 'GPA1', 'GPA2', 'GPA3', 'GPA4', 'GPA5', 'GPA6', 'GPA7'],
  { vcc_min: 1.8, vcc_max: 5.5, iout_max_mA: 25 }, '16 E/S por I2C (0x20-0x27 según A0-A2). RESET a VDD. Librería Adafruit_MCP23017 (Adafruit_MCP23X17: mcp.begin_I2C(); mcp.pinMode(0, OUTPUT); mcp.digitalWrite(0, HIGH)). Las salidas mueven el circuito de verdad.'));

// ---------------------------------------------------------------- potencia y motores
const pMod = (id, name, label, pins, limits, notes, ref, model, cat = 'potencia') => ({ ...mod(id, name, cat, label, pins, limits, notes, ref), model: { type: 'module', ...model } });
const STEPDRV_PINS = (drv) => [['ENABLE', drv ? 'EN (LOW = activo)' : 'ENABLE (LOW = activo)'], ['MS1', drv ? 'M0' : 'MS1'], ['MS2', drv ? 'M1' : 'MS2'], ['MS3', drv ? 'M2' : 'MS3'], ['RESET', 'RESET (únelo a SLEEP)'], ['SLEEP', 'SLEEP (únelo a RESET)'], ['STEP', 'Paso (un pulso = un micropaso)'], ['DIR', 'Sentido'],
  ['VMOT', '8-35 V del motor (con 100 µF)'], ['GND', 'Masa del motor'], ['2B', 'Bobina 2'], ['2A', 'Bobina 2'], ['1A', 'Bobina 1'], ['1B', 'Bobina 1'], drv ? ['FAULT', 'FAULT (salida)'] : ['VDD', 'Lógica 3-5,5 V'], ['GND', 'Masa lógica']];
const POTENCIA = [
  pMod('driver-a4988', 'Driver de motor paso a paso A4988 (STEP/DIR)', 'A4988', STEPDRV_PINS(false), { vmot_max: 35, i_max_A: 2 },
    'Hasta 1/16 de paso (MS1-MS3). RESET y SLEEP unidos (si no, no se mueve). Condensador de 100 µF en VMOT. Ajusta la corriente con Vref antes de conectar el motor. Librería AccelStepper o pulsos a mano.', 'A4988',
    { behavior: 'stepdrv', pinmap: { step: 'STEP', dir: 'DIR', en: 'ENABLE' }, ms: ['MS1', 'MS2', 'MS3'], msTable: [1, 2, 4, 8, 1, 1, 1, 16], vmMin: 8, imax: 1.5, board: { w: 20.3, d: 15.2, color: '#2a7a3a' }, decor: [{ box: [5, 1, 5], at: [0, 0, 7], color: '#111' }, { box: [9, 6, 9], at: [0, 1, 7], color: '#c0c3c8', metal: true }] }),
  pMod('driver-drv8825', 'Driver de motor paso a paso DRV8825 (STEP/DIR)', 'DRV8825', STEPDRV_PINS(true), { vmot_max: 45, i_max_A: 2.5 },
    'Hasta 1/32 de paso (M0-M2). Sin pin de lógica (el pin 15 es FAULT). RESET y SLEEP a 3,3-5 V. Condensador de 100 µF en VMOT.', 'DRV8825',
    { behavior: 'stepdrv', pinmap: { step: 'STEP', dir: 'DIR', en: 'ENABLE' }, noVdd: true, ms: ['MS1', 'MS2', 'MS3'], msTable: [1, 2, 4, 8, 16, 32, 32, 32], vmMin: 8.2, imax: 1.5, board: { w: 20.3, d: 15.2, color: '#5b2a8f' }, decor: [{ box: [5, 1, 5], at: [0, 0, 7], color: '#111' }, { box: [9, 6, 9], at: [0, 1, 7], color: '#c0c3c8', metal: true }] }),
  pMod('motor-nema17', 'Motor paso a paso NEMA 17 (1,8°, bipolar)', 'NEMA 17', [['1A', 'Bobina 1 (negro)'], ['1B', 'Bobina 1 (verde)'], ['2A', 'Bobina 2 (rojo)'], ['2B', 'Bobina 2 (azul)']], { i_max_A: 1.7 },
    '200 pasos por vuelta, 1,7 A por fase, 2,8 Ω. Conéctalo a 1A/1B/2A/2B de un A4988 o DRV8825 (nunca directo al micro).', '17HS4401', { behavior: 'nema17' }, 'actuadores'),
  pMod('driver-tb6612', 'Driver de motores TB6612FNG (2 × 1,2 A)', 'TB6612FNG', [['VM', 'Motores 4,5-13,5 V'], ['VCC', 'Lógica 2,7-5,5 V'], ['GND', 'Masa'], ['AO1', 'Motor A'], ['AO2', 'Motor A'], ['BO2', 'Motor B'], ['BO1', 'Motor B'], ['GND', 'Masa'],
    ['PWMA', 'Velocidad A (PWM)'], ['AIN2', 'Sentido A'], ['AIN1', 'Sentido A'], ['STBY', 'HIGH = activo'], ['BIN1', 'Sentido B'], ['BIN2', 'Sentido B'], ['PWMB', 'Velocidad B (PWM)'], ['GND', 'Masa']],
    { vm_max: 13.5, i_max_A: 1.2 }, 'Puente H doble con MOSFET: casi no cae tensión (mejor que el L298N). AIN1/AIN2 = sentido, PWMA = velocidad, STBY a HIGH.', 'TB6612FNG', { behavior: 'tb6612', board: { w: 40.6, d: 20, color: '#b3282d' }, decor: [{ box: [6, 1.2, 4], at: [0, 0, 10], color: '#111' }] }),
  pMod('driver-l9110s', 'Driver de motores L9110S (2 × 800 mA)', 'L9110S', [['B-IA', 'Motor B entrada A'], ['B-IB', 'Motor B entrada B'], ['GND', 'Masa'], ['VCC', '2,5-12 V'], ['A-IA', 'Motor A entrada A'], ['A-IB', 'Motor A entrada B'], ['MA1', 'Motor A'], ['MA2', 'Motor A'], ['MB1', 'Motor B'], ['MB2', 'Motor B']],
    { vcc_max: 12, i_max_A: 0.8 }, 'Barato y pequeño: una entrada en PWM y la otra a LOW (para el otro sentido, al revés).', 'L9110S', { behavior: 'l9110', board: { w: 29, d: 23, color: '#b3282d' }, decor: [{ box: [5, 1.4, 4], at: [-6, 0, 10], color: '#111' }, { box: [5, 1.4, 4], at: [6, 0, 10], color: '#111' }, { box: [24, 8, 7], at: [0, 0, 18], color: '#2f6fd1' }] }),
  pMod('mosfet-irf520-modulo', 'Módulo MOSFET IRF520 (interruptor de potencia)', 'IRF520', [['SIG', 'Señal (puerta)'], ['VCC', 'Sin usar'], ['GND', 'Masa'], ['VIN', 'Alimentación de la carga (+)'], ['GND', 'Masa de la carga'], ['V+', 'Carga + (= VIN)'], ['V-', 'Carga − (al drenador)']],
    { v_max: 24, i_max_A: 5 }, 'Ojo: el IRF520 no es de nivel lógico (necesita ~10 V en la puerta): con 5 V conduce a medias y se calienta; con 3,3 V casi nada. Para Arduino mejor IRLZ44N.', 'IRF520', { behavior: 'irf520', board: { w: 33, d: 24, color: '#b3282d' }, decor: [{ box: [10, 14, 4.5], at: [0, 0, 12], color: '#222' }, { box: [10, 9, 7], at: [0, 0, 20], color: '#2f6fd1' }] }),
  pMod('ssr-g3mb', 'Relé de estado sólido G3MB-202P (módulo, 2 A CA)', 'SSR', [['DC+', '5 V'], ['DC-', 'Masa'], ['CH1', 'Control (LOW = activado)'], ['SW1', 'Contacto (carga CA)'], ['SW2', 'Contacto (carga CA)']],
    { ...P5, i_max_A: 2 }, 'Sin ruido ni desgaste, con paso por cero. Solo para corriente ALTERNA de 100-240 V: con continua se queda cerrado.', 'G3MB-202P', { behavior: 'ssr', board: { w: 25, d: 34, color: '#1b4f8c' }, decor: [{ box: [20, 10, 6], at: [0, 0, 16], color: '#222' }] }),
  pMod('esc-30a-brushless', 'Variador ESC 30 A + motor brushless A2212 1000 KV', 'ESC 30A', [['SIG', 'Señal (pulsos de servo, blanco)'], ['GND', 'Masa (marrón)'], ['5V', 'Salida BEC 5 V (rojo)'], ['BAT+', 'Batería LiPo 2-4 S (+)'], ['BAT-', 'Batería (−)']],
    { vbat_max: 16.8, i_max_A: 30 }, 'Se controla como un servo (Servo.writeMicroseconds: 1000 = parado, 2000 = a tope). Al alimentarlo hay que «armarlo» con 1000 µs. ¡Sin hélice para probar!', 'ESC 30A', { behavior: 'esc', kv: 1000, imax: 25, board: { w: 12, d: 45, color: '#1f4f9a' } }, 'actuadores'),
  pMod('solenoide-12v', 'Solenoide de empuje 12 V (cerradura)', 'SOLENOIDE', [['+', 'Bobina +'], ['-', 'Bobina −']], { v_max: 12, i_max_A: 0.6 }, '12 V, ~400 mA. Con MOSFET y diodo 1N4007 en paralelo.', 'JF-0530B', { behavior: 'solenoid', r: 30, vpull: 8, directWarn: true }, 'actuadores'),
  pMod('bomba-agua-5v', 'Minibomba de agua sumergible 3-6 V', 'BOMBA', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { power_W: 1.5 }, '100-200 mA a 5 V. Nunca la hagas funcionar en seco. Con transistor o MOSFET y diodo.', 'DC water pump', { behavior: 'dcmotor', R: 12, k: 0.003, b: 8e-7, J: 4e-8, look: 'pump' }, 'actuadores'),
  pMod('ventilador-5v', 'Ventilador 5 V 40 mm', 'VENTILADOR 5V', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { power_W: 1 }, 'Unos 100-150 mA. Con transistor o MOSFET (y diodo) para controlarlo con PWM.', '4010 fan', { behavior: 'dcmotor', R: 25, k: 0.003, b: 1.2e-6, J: 2e-8, look: 'fan' }, 'actuadores'),
  pMod('ventilador-12v', 'Ventilador 12 V 60 mm', 'VENTILADOR 12V', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { power_W: 2 }, 'Unos 120 mA a 12 V.', '6025 fan', { behavior: 'dcmotor', R: 60, k: 0.006, b: 1.5e-6, J: 4e-8, look: 'fan', size: 60 }, 'actuadores'),
  pMod('reductor-lm2596', 'Convertidor reductor LM2596 (DC-DC ajustable, 3 A)', 'LM2596', [['IN+', 'Entrada + (4,5-40 V)'], ['IN-', 'Entrada −'], ['OUT+', 'Salida + (1,25-35 V)'], ['OUT-', 'Salida −']], { vin_max: 40, i_max_A: 3 },
    'Conmutado: rendimiento ~88 % (se calienta mucho menos que un 7805). Ajusta la salida con el potenciómetro antes de conectar nada.', 'LM2596', { behavior: 'buck', board: { w: 43, d: 21, color: '#1b4f8c' }, decor: [{ cyl: [6, 8], at: [-12, 0, 11], color: '#222' }, { cyl: [5, 7], at: [14, 0, 11], color: '#222' }, { box: [10, 5, 7], at: [2, 0, 11], color: '#555' }, { box: [9, 9, 4.5], at: [0, 0, 18], color: '#2f6fd1' }] }),
  pMod('elevador-mt3608', 'Convertidor elevador MT3608 (DC-DC ajustable)', 'MT3608', [['IN+', 'Entrada + (2-24 V)'], ['IN-', 'Entrada −'], ['OUT+', 'Salida + (hasta 28 V)'], ['OUT-', 'Salida −']], { vin_max: 24, i_max_A: 2 },
    'Sube la tensión (p. ej. de una LiPo de 3,7 V a 5 o 12 V). Rendimiento ~90 %. Ajusta con el potenciómetro multivuelta.', 'MT3608', { behavior: 'boost', board: { w: 36, d: 17, color: '#1b4f8c' }, decor: [{ box: [7, 4, 7], at: [-5, 0, 9], color: '#333' }, { box: [9, 9, 4.5], at: [9, 0, 9], color: '#2f6fd1' }] }),
  pMod('cargador-tp4056', 'Cargador de baterías Li-ion TP4056 con protección (USB-C)', 'TP4056', [['IN+', 'Entrada 5 V +'], ['IN-', 'Entrada −'], ['B+', 'Batería +'], ['B-', 'Batería −'], ['OUT+', 'Salida protegida +'], ['OUT-', 'Salida protegida −']],
    { vin_max: 6, i_chg_A: 1 }, 'Carga una celda de 3,7 V a 4,2 V con 1 A (RPROG = 1,2 kΩ). LED rojo cargando, azul cargada. Saca la carga por OUT+/OUT− (protección DW01).', 'TP4056', { behavior: 'tp4056', ichg: 1, board: { w: 28, d: 17, color: '#1b4f8c' }, decor: [{ box: [9, 3.2, 7.4], at: [-10, 0, 9], color: '#c0c3c8', metal: true }, { box: [5, 1.2, 4], at: [4, 0, 9], color: '#111' }] }),
  pMod('reg-ams1117-33', 'Regulador AMS1117 3,3 V (módulo)', 'AMS1117 3V3', [['IN', 'Entrada 4,5-15 V'], ['GND', 'Masa'], ['OUT', 'Salida 3,3 V (800 mA)']], { vin_max: 15, iout_max_mA: 800, power_free_W: 0.8 },
    'Lineal con caída de 1,1 V: con 5 V de entrada da 3,3 V. Útil para el ESP-01 o el nRF24L01.', 'AMS1117-3.3', { behavior: 'reg', vout: 3.3, dropout: 1.1, iq: 0.005, board: { w: 15, d: 12, color: '#1b4f8c' }, decor: [{ box: [6.5, 1.8, 7], at: [0, 0, 7], color: '#222' }] }),
  pMod('bateria-18650', 'Batería Li-ion 18650 en portapilas (3,7 V, 2600 mAh)', '18650', [['+', 'Positivo'], ['-', 'Negativo']], { i_max_A: 10 }, '3,0-4,2 V según la carga. Cárgala con un TP4056; nunca la descargues por debajo de 3 V.', 'INR18650', { behavior: 'lipo', mah: 2600, rint: 0.06, cells: 1, imax: 10, board: { w: 22, d: 77, color: '#111111' }, decor: [{ cyl: [9, 65], at: [0, 0, 40], color: '#2e7d32', axis: 'z' }] }, 'alimentacion'),
  pMod('bateria-2x18650', 'Dos baterías 18650 en serie (7,4 V, 2600 mAh)', '2×18650', [['+', 'Positivo'], ['-', 'Negativo']], { i_max_A: 10 }, '6,0-8,4 V. Para motores y ESP32/Arduino a través de un regulador.', 'INR18650', { behavior: 'lipo', mah: 2600, rint: 0.06, cells: 2, imax: 10, board: { w: 42, d: 77, color: '#111111' }, decor: [{ cyl: [9, 65], at: [-10, 0, 40], color: '#2e7d32', axis: 'z' }, { cyl: [9, 65], at: [10, 0, 40], color: '#1565c0', axis: 'z' }] }, 'alimentacion'),
  pMod('bateria-lipo-1000', 'Batería LiPo 1S 3,7 V 1000 mAh (JST)', 'LiPo 1S', [['+', 'Positivo (rojo)'], ['-', 'Negativo (negro)']], { i_max_A: 2 }, 'Plana y ligera. Ideal para el SIM800L (picos de 2 A) o un ESP32 con cargador TP4056.', 'LP503450', { behavior: 'lipo', mah: 1000, rint: 0.12, cells: 1, imax: 2, board: { w: 34, d: 50, color: '#c0c3c8' } }, 'alimentacion'),
];
MODULES.push(...POTENCIA);
MODULES.push(sMod('emisor-ir-ky005', 'Emisor de infrarrojos KY-005 (LED 940 nm)', 'EMISOR IR', [['S', 'Señal (al pin del micro)'], ['VCC', 'Sin usar en muchos módulos'], ['GND', 'Masa']], { if_max_mA: 100 },
  'LED de 940 nm con resistencia de 150 Ω en el módulo (unos 25 mA a 5 V). Manda códigos de mando a distancia: IRremote IrSender.sendNEC(dirección, orden, repeticiones). En el Uno usa el pin 3 (temporizador 2, portadora de 38 kHz). En el simulador lo oyen los receptores VS1838B del circuito.', 'KY-005',
  { behavior: 'irtx', pinmap: { s: 'S' }, board: { w: 18.5, d: 15, color: '#111111' } }, 'comunicaciones'));
MODULES.push(mod('teclado-4x3', 'Teclado de membrana 4×3 (teléfono)', 'entrada', 'TECLADO 4x3', [['R1', 'Fila 1'], ['R2', 'Fila 2'], ['R3', 'Fila 3'], ['R4', 'Fila 4'], ['C1', 'Columna 1'], ['C2', 'Columna 2'], ['C3', 'Columna 3']], {},
  'Librería Keypad con 4 filas y 3 columnas (char teclas[4][3]). 7 pines digitales.', '', { model: { type: 'module', behavior: 'keypad3' } }));
ICS.push(ic('ic-uln2803', 'Driver Darlington ULN2803A (8 canales)', 'ULN2803A', ['IN1', 'IN2', 'IN3', 'IN4', 'IN5', 'IN6', 'IN7', 'IN8', 'GND', 'COM', 'OUT8', 'OUT7', 'OUT6', 'OUT5', 'OUT4', 'OUT3', 'OUT2', 'OUT1'], { iout_max_mA: 500, vout_max: 50 }, '8 salidas de 500 mA (sumideros) con diodos a COM. Para relés, solenoides y tiras de LED de un color.'));

// Relé con los contactos (COM/NO/NC) en la misma tira de pines
MODULES.push(mod('relay-1ch-5v-contactos', 'Módulo relé 1 canal 5 V (con contactos)', 'actuadores', 'RELÉ', [['VCC', '5 V'], ['GND', 'Masa'], ['IN', 'Control'], ['NO', 'Normalmente abierto'], ['COM', 'Común'], ['NC', 'Normalmente cerrado']], { ...P5, icc_mA: 75, contact_A: 10 }, 'Como el de 3 pines, con los contactos accesibles en la protoboard para conmutar una carga de baja tensión (motor, tira LED). Haz clic en él o mira Propiedades para ver si está activado.', 'SRD-05VDC-SL-C'));
// Los zumbadores son cilíndricos de 12 mm con patas a 7,6 mm (3 pasos)
for (const m of MODULES) {
  if (m.id.startsWith('buzzer-')) {
    m.package = 'radial';
    m.params = { kind: 'buzzer', pitch: 3, ...(m.id === 'buzzer-activo' ? { sound: 'active' } : {}) };
  }
}

// ---------------------------------------------------------------- placas de desarrollo
const BOARDS = [{
  id: 'ws-esp32s3-amoled-175', rev: 2,
  name: 'Waveshare ESP32-S3-Touch-AMOLED-1.75',
  category: 'placas', package: 'amoled175', params: { board: 'amoled175' },
  pins: [
    { id: 'VBUS', name: '1 · VBUS (5 V del USB-C, entrada/salida)', type: 'power' },
    { id: 'GND', name: '2 · GND' },
    { id: '3V3', name: '3 · 3V3 (salida del AXP2101)', type: 'power' },
    { id: 'TXD', name: '4 · TXD (U0TXD, GPIO43)', type: 'io' },
    { id: 'RXD', name: '5 · RXD (U0RXD, GPIO44)', type: 'io' },
    { id: 'IO16', name: '6 · GPIO16', type: 'io' },
    { id: 'IO17', name: '7 · GPIO17 (NC/GPS RXD)', type: 'io' },
    { id: 'IO18', name: '8 · GPIO18 (NC/GPS TXD)', type: 'io' },
  ],
  // Pads de soldadura (paso ~2,24 mm, no encajan en la protoboard) y conectores JST de la cara trasera
  pads: [
    { id: 'SDA', name: 'Pad SDA (GPIO15, bus I2C con pull-up de 2,2 kΩ)', type: 'io' },
    { id: 'SCL', name: 'Pad SCL (GPIO14, bus I2C con pull-up de 2,2 kΩ)', type: 'io' },
    { id: 'EX0', name: 'Pad EX0 (EXIO0 del expansor TCA9554, 3,3 V)', type: 'io' },
    { id: 'EX1', name: 'Pad EX1 (EXIO1 del expansor TCA9554, 3,3 V)', type: 'io' },
    { id: 'EX2', name: 'Pad EX2 (EXIO2 del expansor TCA9554, 3,3 V)', type: 'io' },
    { id: 'SPK+', name: 'JST SPK + (salida del amplificador NS4150B, altavoz 8 Ω)', type: 'other' },
    { id: 'SPK-', name: 'JST SPK − (salida del amplificador)', type: 'other' },
    { id: 'BAT+', name: 'JST BAT + (LiPo 3,7 V de 1 celda, carga el AXP2101)', type: 'power' },
    { id: 'BAT-', name: 'JST BAT − (masa)', type: 'gnd', link: 'GND' },
  ],
  // Con el USB-C conectado la placa da 5 V en VBUS y 3,3 V en 3V3 (AXP2101, hasta ~1 A en total)
  model: {
    type: 'generic',
    sources: [{ pin: 0, ref: 1, v: 5, r: 0.15, when: 'usb' }, { pin: 2, ref: 1, v: 3.3, r: 0.3, when: 'usb' }],
    // pull-ups del bus I2C de la placa (R23/R24 de 2,2 kΩ a 3,3 V en el esquema)
    internal: [{ a: 'pad:SDA', b: 'pin:3V3', r: 2200 }, { a: 'pad:SCL', b: 'pin:3V3', r: 2200 }],
  },
  limits: { vbus_min: 4.5, vbus_max: 5.5, io_vmax: 3.6, iout_max_mA: 40 },
  notes: 'Pads inferiores SDA/SCL/EX0/EX1/EX2 y JST SPK/BAT para soldar cables. ESP32-S3R8 (8 MB PSRAM) con AMOLED redonda de 1,75" y 466×466 px. Pantalla por QSPI: SIO0-3 = GPIO4-7, SCL = GPIO38, CS = GPIO12, TE = GPIO13, RESET = GPIO39. Táctil por I2C: SCL = GPIO14, SDA = GPIO15, INT = GPIO11, RESET = GPIO40. BOOT = GPIO0. PWR va al AXP2101 (pulsar = encender, mantener = apagar). Bus I2C compartido con el RTC PCF85063, la IMU QMI8658 y el AXP2101. Las E/S son de 3,3 V y NO toleran 5 V.',
  datasheet: 'https://www.waveshare.com/wiki/ESP32-S3-Touch-AMOLED-1.75',
}];

// ---------------------------------------------------------------- modelos de transistores
// BJT: Ebers-Moll (is = corriente de saturación, beta = hFE típica, nf = emisión: 2 en los
// Darlington para que Vbe ≈ 1,3 V, vaf = tensión Early). MOSFET: nivel 1 (vth = umbral
// típico, k = transconductancia en A/V² sacada de la Rds(on) de la ficha).
// power_free_W = lo que aguanta un TO-220 sin disipador.
const TRANSISTOR_MODELS = {
  'bjt-2n2222a': { type: 'bjt', polarity: 'npn', is: 1.4e-14, beta: 150, vaf: 74 },
  'bjt-2n3904': { type: 'bjt', polarity: 'npn', is: 6.7e-15, beta: 150, vaf: 74 },
  'bjt-2n3906': { type: 'bjt', polarity: 'pnp', is: 1.4e-15, beta: 150, vaf: 18.7 },
  'bjt-bc547': { type: 'bjt', polarity: 'npn', is: 1.8e-14, beta: 290, vaf: 63 },
  'bjt-bc557': { type: 'bjt', polarity: 'pnp', is: 1e-14, beta: 290, vaf: 45 },
  'bjt-bc337': { type: 'bjt', polarity: 'npn', is: 4e-14, beta: 400, vaf: 100 },
  'bjt-s8050': { type: 'bjt', polarity: 'npn', is: 3e-14, beta: 200, vaf: 80 },
  'bjt-s8550': { type: 'bjt', polarity: 'pnp', is: 3e-14, beta: 200, vaf: 80 },
  'darl-tip120': { type: 'bjt', polarity: 'npn', is: 1e-12, nf: 2, beta: 1000, vaf: 100, darlington: true },
  'bjt-tip31c': { type: 'bjt', polarity: 'npn', is: 1e-12, beta: 50, vaf: 100 },
  'mosfet-2n7000': { type: 'mosfet', channel: 'n', vth: 2.1, k: 0.07, lambda: 0.02, rbody: 1 },
  'mosfet-bs170': { type: 'mosfet', channel: 'n', vth: 2.1, k: 0.105, lambda: 0.02, rbody: 0.5 },
  'mosfet-irfz44n': { type: 'mosfet', channel: 'n', vth: 3.5, k: 8.8, lambda: 0.005, rbody: 0.02 },
  'mosfet-irlz44n': { type: 'mosfet', channel: 'n', vth: 1.5, k: 13, lambda: 0.005, rbody: 0.02 },
  'mosfet-irf520': { type: 'mosfet', channel: 'n', vth: 3.2, k: 0.55, lambda: 0.01, rbody: 0.05 },
  'mosfet-irf9540': { type: 'mosfet', channel: 'p', vth: 3, k: 1.2, lambda: 0.01, rbody: 0.03 },
};
const FREE_AIR_W = { 'darl-tip120': 2, 'bjt-tip31c': 2, 'mosfet-irfz44n': 2, 'mosfet-irlz44n': 2, 'mosfet-irf520': 2, 'mosfet-irf9540': 2 };
const POWER_W = { 'mosfet-irfz44n': 94, 'mosfet-irlz44n': 110, 'mosfet-irf520': 60, 'mosfet-irf9540': 140 };
for (const p of [...TO92, ...TO220]) {
  const m = TRANSISTOR_MODELS[p.id];
  if (!m) continue;
  p.model = m;
  p.rev = 2;
  if (FREE_AIR_W[p.id]) p.limits.power_free_W = FREE_AIR_W[p.id];
  if (POWER_W[p.id]) p.limits.power_W = POWER_W[p.id];
}

// ---------------------------------------------------------------- comportamiento de módulos
// (src/behaviors.js): sensores, mandos, relés, servo y reguladores
const MODULE_BEHAVIORS = {
  'sensor-lm35': 'lm35', 'sensor-tmp36': 'tmp36', 'sensor-a3144': 'a3144', 'sensor-ir-obstaculos': 'fc51',
  'sensor-tcrt5000': 'tcrt5000', 'sensor-hcsr501': 'pir', 'sensor-vs1838b': 'ir1838', 'sensor-humedad-suelo': 'soil',
  'sensor-mq2': 'mq2', 'sensor-sonido-ky038': 'ky038', 'sensor-acs712': 'acs712', 'joystick-ky023': 'joystick',
  'sensor-ky040': 'ky040', 'teclado-4x4': 'keypad', 'sensor-hcsr04': 'hcsr04', 'sensor-dht22': 'dht', 'sensor-dht11': 'dht',
  'servo-sg90': 'servo', 'stepper-28byj48': 'stepper', 'relay-1ch-5v': 'relay', 'relay-1ch-5v-contactos': 'relay',
  'pantalla-oled-ssd1306': 'oled', 'pantalla-oled-128x32': 'oled', 'pantalla-lcd1602-i2c': 'lcd', 'pantalla-lcd2004-i2c': 'lcd',
  'sensor-bme280': 'bme280', 'sensor-bmp280': 'bmp280', 'sensor-mpu6050': 'mpu6050', 'rtc-ds3231': 'ds3231',
  'rfid-rc522': 'rc522', 'microsd-modulo': 'sdcard', 'gps-neo6m': 'gps', 'bt-hc05': 'hc05', 'sensor-ds18b20': 'ds18b20', 'display-tm1637': 'tm1637', 'matriz-max7219': 'max7219', 'matriz-max7219-4en1': 'max7219', 'sensor-hx711': 'hx711', 'driver-l298n': 'l298n', 'driver-l298n-completo': 'l298n', 'motor-dc-130': 'dcmotor',
  'led-ws2812b': 'ws2812', 'anillo-ws2812b-16': 'ws2812', 'tira-ws2812b-30': 'ws2812', 'led-ws2812b-1': 'ws2812',
};
const REGULATORS = {
  'reg-78l05': { vout: 5, dropout: 1.7, iq: 0.003, power_free_W: 0.6 },
  'reg-7805': { vout: 5, dropout: 2, iq: 0.005, power_free_W: 2 },
  'reg-7812': { vout: 12, dropout: 2, iq: 0.005, power_free_W: 2 },
  'reg-lm317': { vout: 1.25, dropout: 2.5, iq: 0.005, adjustable: true, power_free_W: 2 },
};
// Integrados: puertas, decodificadores, driver, optoacoplador, operacionales y comparador
const HCL = { behavior: 'logic', vcc: 'VCC', gnd: 'GND', vmin: 2, vmax: 6 };
const IC_MODELS = {
  'ic-74hc00': { ...HCL, kind: 'quad', fn: 'nand' }, 'ic-74hc08': { ...HCL, kind: 'quad', fn: 'and' },
  'ic-74hc32': { ...HCL, kind: 'quad', fn: 'or' }, 'ic-74hc86': { ...HCL, kind: 'quad', fn: 'xor' },
  'ic-74hc04': { ...HCL, kind: 'hex' }, 'ic-74hc14': { ...HCL, kind: 'hex', schmitt: true },
  'ic-74hc138': { ...HCL, kind: '138' },
  'ic-cd4511': { behavior: 'logic', kind: '4511', vcc: 'VDD', gnd: 'VSS', vmin: 3, vmax: 18, rout: 60 },
  'ic-uln2003': { behavior: 'uln2003' },
  'ic-uln2803': { behavior: 'uln2003', channels: 8 },
  'ic-ne555': { behavior: 'ne555', vcc: 'VCC', gnd: 'GND' },
  'ic-cd4017': { behavior: 'cd4017', vcc: 'VDD', gnd: 'VSS' },
  'ic-74hc165': { behavior: 'sr165' },
  'ic-lm386': { behavior: 'lm386', vcc: 'VS', gnd: 'GND' },
  'ic-l293d': { behavior: 'l293d' },
  'ic-cd4051': { behavior: 'cd4051', vcc: 'VDD', gnd: 'VSS' },
  'ic-pcf8574': { behavior: 'pcf8574', vcc: 'VDD', gnd: 'VSS' },
  'ic-mcp23017': { behavior: 'mcp23017', vcc: 'VDD', gnd: 'VSS' },
  'ic-mcp3008': { behavior: 'mcp3008', vcc: 'VDD', gnd: 'DGND' },
  'ic-74hc595': { behavior: 'sr595' },
  'ic-pc817': { behavior: 'pc817' },
  'ic-lm358': { behavior: 'opamp', vpos: 'VCC', vneg: 'GND', swingHi: 1.5, swingLo: 0.02, iq: 0.0007, amps: [{ p: '1IN+', n: '1IN-', out: '1OUT' }, { p: '2IN+', n: '2IN-', out: '2OUT' }] },
  'ic-tl072': { behavior: 'opamp', vpos: 'V+', vneg: 'V-', vmin: 6, swingHi: 1.5, swingLo: 1.5, iq: 0.0028, amps: [{ p: '1IN+', n: '1IN-', out: '1OUT' }, { p: '2IN+', n: '2IN-', out: '2OUT' }] },
  'ic-ua741': { behavior: 'opamp', vpos: 'V+', vneg: 'V-', vmin: 6, swingHi: 2, swingLo: 2, iq: 0.0017, amps: [{ p: 'IN+', n: 'IN-', out: 'OUT' }] },
  'ic-lm393': { behavior: 'comparator', vpos: 'VCC', vneg: 'GND', amps: [{ p: '1IN+', n: '1IN-', out: '1OUT' }, { p: '2IN+', n: '2IN-', out: '2OUT' }] },
};
for (const p of ICS) {
  const m = IC_MODELS[p.id];
  if (!m) continue;
  const ids = p.pins.map((x) => x.id);
  p.model = { type: 'module', ...m };
  p.rev = 2;
  // comprobación: todos los pines que usa el modelo existen
  const need = [m.vcc, m.gnd, m.vpos, m.vneg, ...(m.amps || []).flatMap((a) => [a.p, a.n, a.out])].filter(Boolean);
  for (const id of need) if (!ids.includes(id)) throw new Error(`library: ${p.id} no tiene el pin ${id}`);
}

for (const p of [...TO92, ...TO220, ...MODULES]) {
  const b = MODULE_BEHAVIORS[p.id];
  if (b) {
    const extra = p.id === 'sensor-dht11' ? { dht: 11 } : p.id === 'sensor-dht22' ? { dht: 22 }
      : p.id === 'pantalla-oled-128x32' ? { h: 32 } : p.id === 'pantalla-oled-ssd1306' ? { h: 64 }
      : p.id === 'led-ws2812b' ? { count: 8, layout: 'stick' } : p.id === 'anillo-ws2812b-16' ? { count: 16, layout: 'ring' }
      : p.id === 'tira-ws2812b-30' ? { count: 30, layout: 'strip' } : p.id === 'led-ws2812b-1' ? { count: 1, layout: 'stick' }
      : p.id === 'matriz-max7219-4en1' ? { count: 4 } : p.id === 'matriz-max7219' ? { count: 1 }
      : p.id === 'motor-dc-130' ? { R: 3.75, k: 0.0026, b: 4.1e-7, J: 5.4e-8 } : p.id === 'driver-l298n' ? { logicOnly: true }
      : p.id === 'pantalla-lcd2004-i2c' ? { cols: 20, rows: 4 } : p.id === 'pantalla-lcd1602-i2c' ? { cols: 16, rows: 2 } : {};
    p.model = { type: 'module', behavior: b, ...extra };
    p.rev = 2;
  }
  const r = REGULATORS[p.id];
  if (r) {
    const { power_free_W, ...m } = r;
    p.model = { type: 'module', behavior: 'reg', ...m };
    p.limits = { ...p.limits, power_free_W };
    p.rev = 2;
  }
}

export const LIBRARY = [
  ...BOARDS,
  ...RESISTORS, ...CAPACITORS, ...POTS, ...RESISTIVE_SENSORS, ...LEDS, ...DIODES,
  ...TO92, ...TO220, ...ICS, ...MODULES,
].map((p) => JSON.parse(JSON.stringify({ ...p, builtin: true, rev: p.rev ?? 1 }))); // quita undefined
