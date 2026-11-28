// Catálogo compartido entre servidor y navegador.
// Define los encapsulados (geometría + posición de pines en la rejilla de 2,54 mm)
// y los modelos eléctricos que el simulador sabe resolver.

// Cada encapsulado: lista de offsets de pin en unidades de rejilla (dx, dz).
// dz = 3 equivale a cruzar el canal central de la protoboard (fila e -> fila f).
export const PACKAGES = {
  axial: {
    label: 'Axial (resistencia, diodo)',
    pins: (p) => [[0, 0], [p.span ?? 4, 0]],
    pinCount: () => 2,
  },
  radial: {
    label: 'Radial de 2 patas (condensador, LDR, NTC, zumbador)',
    pins: (p) => [[0, 0], [p.pitch ?? 1, 0]],
    pinCount: () => 2,
  },
  led5mm: {
    label: 'LED 5 mm THT',
    pins: () => [[0, 0], [1, 0]],
    pinCount: () => 2,
  },
  led3mm: {
    label: 'LED 3 mm THT',
    pins: () => [[0, 0], [1, 0]],
    pinCount: () => 2,
  },
  led_rgb5mm: {
    label: 'LED RGB 5 mm (4 patas en línea)',
    pins: () => [[0, 0], [1, 0], [2, 0], [3, 0]],
    pinCount: () => 4,
  },
  button6: {
    label: 'Pulsador táctil 6x6 mm (4 patas, cruza el canal)',
    pins: () => [[0, 0], [2, 0], [0, 3], [2, 3]],
    pinCount: () => 4,
  },
  pot3: {
    label: 'Potenciómetro / trimmer (3 patas en línea)',
    pins: () => [[0, 0], [1, 0], [2, 0]],
    pinCount: () => 3,
  },
  to92: {
    label: 'TO-92 (transistor, regulador pequeño, sensor)',
    pins: () => [[0, 0], [1, 0], [2, 0]],
    pinCount: () => 3,
  },
  to220: {
    label: 'TO-220 (transistor de potencia, MOSFET, regulador)',
    pins: () => [[0, 0], [1, 0], [2, 0]],
    pinCount: () => 3,
  },
  dip: {
    label: 'DIP (circuito integrado, cruza el canal)',
    // pinCount par: pin 1 abajo a la izquierda, sentido antihorario (numeración estándar DIP).
    // rowSpan = separación entre filas en pasos de 2,54 mm (3 = 0,3", 6 = 0,6")
    pins: (p) => {
      const n = p.pinCount ?? 8;
      const rs = p.rowSpan ?? 3;
      const half = n / 2;
      const out = [];
      for (let i = 0; i < half; i++) out.push([i, rs]);
      for (let i = half - 1; i >= 0; i--) out.push([i, 0]);
      return out;
    },
    pinCount: (p) => p.pinCount ?? 8,
  },
  seg7: {
    label: 'Display de 7 segmentos 0,56" (10 patas, filas a 0,6")',
    pins: () => {
      const out = [];
      for (let i = 0; i < 5; i++) out.push([i, 6]);
      for (let i = 4; i >= 0; i--) out.push([i, 0]);
      return out;
    },
    pinCount: () => 10,
  },
  amoled175: {
    label: 'Placa redonda ESP32-S3 AMOLED 1,75" (cabecera de 8 pines + pads + JST)',
    pins: () => Array.from({ length: 8 }, (_, i) => [i, 0]),
    pinCount: () => 8,
    // Pads de soldadura y conectores fuera de la rejilla (mm, coordenadas locales: pin 1 = origen).
    // p = posición, out = hacia dónde sale el cable (por debajo de la PCB y hacia el borde).
    pads: {
      SDA: { p: [12.9, 7.9, 2.4], out: [0, 0, 1] },
      SCL: { p: [10.6, 7.9, 2.4], out: [0, 0, 1] },
      EX0: { p: [8.3, 7.9, 2.4], out: [0, 0, 1] },
      EX1: { p: [6.15, 7.9, 2.4], out: [0, 0, 1] },
      EX2: { p: [3.9, 7.9, 2.4], out: [0, 0, 1] },
      'SPK+': { p: [16.0, 5.9, -35.1], out: [0, 0, -1] },
      'SPK-': { p: [14.0, 5.9, -35.1], out: [0, 0, -1] },
      'BAT+': { p: [3.9, 5.9, -35.1], out: [0, 0, -1] },
      'BAT-': { p: [1.9, 5.9, -35.1], out: [0, 0, -1] },
    },
  },
  inline: {
    label: 'Módulo con cabecera en línea (sensores, breakout)',
    pins: (p) => Array.from({ length: p.pinCount ?? 3 }, (_, i) => [i, 0]),
    pinCount: (p) => p.pinCount ?? 3,
  },
};

// Modelos eléctricos que el solver entiende. "generic" = se coloca y se conecta, pero no se simula.
export const MODEL_TYPES = {
  resistor: { pins: 2, required: ['resistance'] },
  led: { pins: 2, required: ['vf', 'rs'] },          // pin 0 = ánodo, pin 1 = cátodo
  diode: { pins: 2, required: ['vf', 'rs'] },        // pin 0 = ánodo, pin 1 = cátodo
  zener: { pins: 2, required: ['vf', 'rs', 'vz', 'rz'] }, // conduce en directa (vf) y en inversa a vz
  leds: { pins: null, required: [] },                // varios LED en una pieza: model.diodes=[{a,k,vf,rs,color,seg}], model.links=[[i,j]]
  button: { pins: 4, required: [] },                 // 0-2 y 1-3 unidas siempre; pulsado une 0-1
  spdt: { pins: 3, required: [] },                   // conmutador: 0 = A, 1 = común, 2 = B
  pot: { pins: 3, required: ['resistance'] },        // 0 extremo, 1 cursor, 2 extremo
  ldr: { pins: 2, required: ['r10', 'gamma'] },      // fotorresistencia: R = r10·(lux/10)^-gamma
  ntc: { pins: 2, required: ['r25', 'beta'] },       // termistor NTC: R = r25·e^(B(1/T − 1/298,15))
  capacitor: { pins: 2, required: ['capacitance'] }, // en DC es un circuito abierto; se vigilan tensión y polaridad
  bjt: { pins: 3, required: ['beta'] },              // pines con id B, C y E; polarity 'npn' | 'pnp'; is, nf, vaf opcionales
  mosfet: { pins: 3, required: ['vth', 'k'] },       // pines con id G, D y S; channel 'n' | 'p'; k en A/V² (de la Rds(on))
  battery: { pins: 2, required: ['v', 'r_int'] },    // pin 0 = +, pin 1 = −
  module: { pins: null, required: ['behavior'] },    // módulos con comportamiento propio (src/behaviors.js)
  generic: { pins: null, required: [] },
};

// Comportamientos disponibles para el modelo "module" (implementados en src/behaviors.js)
export const BEHAVIOR_NAMES = ['lm35', 'tmp36', 'a3144', 'fc51', 'tcrt5000', 'pir', 'ir1838', 'soil', 'mq2', 'ky038', 'acs712', 'joystick', 'ky040', 'keypad', 'hcsr04', 'dht', 'servo', 'relay', 'reg', 'logic', 'uln2003', 'pc817', 'opamp', 'comparator', 'sr595', 'stepper', 'oled', 'lcd', 'ws2812', 'ne555', 'bme280', 'bmp280', 'mpu6050', 'ds3231', 'cd4017', 'sr165', 'lm386', 'l298n', 'dcmotor', 'ds18b20', 'tm1637', 'max7219', 'hx711', 'l293d', 'cd4051', 'pcf8574', 'mcp3008', 'gps', 'hc05', 'sdcard', 'rc522'];

export const CATEGORIES = ['placas', 'pasivos', 'optoelectronica', 'entrada', 'semiconductores', 'circuitos-integrados', 'sensores', 'modulos', 'actuadores', 'alimentacion', 'otros'];

export function pinOffsets(part) {
  const pkg = PACKAGES[part.package];
  return pkg ? pkg.pins(part.params || {}) : [];
}

// Valida una pieza propuesta (por el usuario o por Claude). Devuelve lista de errores en castellano.
export function validatePart(part) {
  const errors = [];
  if (!part || typeof part !== 'object') return ['No es un objeto JSON'];
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(part.id || '')) errors.push('id: minúsculas, números y guiones (2-64 caracteres)');
  if (!part.name || typeof part.name !== 'string') errors.push('name: obligatorio');
  if (!CATEGORIES.includes(part.category)) errors.push(`category: una de ${CATEGORIES.join(', ')}`);
  const pkg = PACKAGES[part.package];
  if (!pkg) errors.push(`package: uno de ${Object.keys(PACKAGES).join(', ')}`);
  const params = part.params || {};
  if (part.package === 'dip') {
    if (!Number.isInteger(params.pinCount) || params.pinCount % 2 || params.pinCount < 4 || params.pinCount > 40)
      errors.push('params.pinCount: entero par entre 4 y 40 para DIP');
    if (params.rowSpan !== undefined && ![3, 4, 6].includes(params.rowSpan)) errors.push('params.rowSpan: 3 (0,3"), 4 o 6 (0,6")');
  }
  if (part.package === 'inline' && (!Number.isInteger(params.pinCount) || params.pinCount < 1 || params.pinCount > 20))
    errors.push('params.pinCount: entero entre 1 y 20 para inline');
  if (part.package === 'axial' && params.span !== undefined && (!Number.isInteger(params.span) || params.span < 2 || params.span > 10))
    errors.push('params.span: entero entre 2 y 10');
  if (part.package === 'radial' && params.pitch !== undefined && (!Number.isInteger(params.pitch) || params.pitch < 1 || params.pitch > 4))
    errors.push('params.pitch: entero entre 1 y 4');
  if (!Array.isArray(part.pins)) errors.push('pins: lista obligatoria');
  else {
    if (pkg && part.pins.length !== pkg.pinCount(params)) errors.push(`pins: el encapsulado ${part.package} tiene ${pkg.pinCount(params)} pines y hay ${part.pins.length}`);
    const ids = new Set();
    part.pins.forEach((p, i) => {
      if (!p || !p.id || !p.name) errors.push(`pins[${i}]: necesita id y name`);
      else if (ids.has(p.id)) errors.push(`pins[${i}]: id duplicado ${p.id}`);
      else ids.add(p.id);
    });
  }
  if (part.pads !== undefined) {
    const geo = pkg?.pads || {};
    if (!Array.isArray(part.pads)) errors.push('pads: debe ser una lista');
    else part.pads.forEach((pd, i) => {
      if (!pd?.id || !pd?.name) errors.push(`pads[${i}]: necesita id y name`);
      else if (!geo[pd.id]) errors.push(`pads[${i}]: el encapsulado ${part.package} no tiene el pad ${pd.id}`);
    });
  }
  const model = part.model || {};
  const mt = MODEL_TYPES[model.type];
  const nPins = Array.isArray(part.pins) ? part.pins.length : 0;
  if (!mt) errors.push(`model.type: uno de ${Object.keys(MODEL_TYPES).join(', ')}`);
  else {
    if (mt.pins && nPins !== mt.pins) errors.push(`model ${model.type} necesita ${mt.pins} pines`);
    for (const k of mt.required) if (k !== 'behavior' && (typeof model[k] !== 'number' || !(model[k] > 0))) errors.push(`model.${k}: número > 0 obligatorio`);
    if (model.type === 'leds') {
      if (!Array.isArray(model.diodes) || !model.diodes.length) errors.push('model.diodes: lista de LED {a, k, vf, rs} obligatoria');
      else model.diodes.forEach((d, i) => {
        if (!Number.isInteger(d.a) || !Number.isInteger(d.k) || d.a < 0 || d.k < 0 || d.a >= nPins || d.k >= nPins || d.a === d.k)
          errors.push(`model.diodes[${i}]: a y k deben ser índices de pin distintos`);
        if (!(d.vf > 0) || !(d.rs > 0)) errors.push(`model.diodes[${i}]: vf y rs > 0`);
      });
      for (const l of model.links || []) if (!Array.isArray(l) || l.length !== 2 || l.some((x) => !Number.isInteger(x) || x < 0 || x >= nPins)) errors.push('model.links: pares de índices de pin');
    }
  }
  const lim = part.limits || {};
  for (const [k, v] of Object.entries(lim)) if (typeof v !== 'number' || v <= 0) errors.push(`limits.${k}: número > 0`);
  if (['led', 'diode', 'zener', 'leds'].includes(model.type) && !(lim.if_max_mA > 0)) errors.push('limits.if_max_mA: obligatorio (corriente máxima de la ficha)');
  if (['resistor', 'pot', 'ldr', 'ntc'].includes(model.type) && !(lim.power_W > 0)) errors.push('limits.power_W: obligatorio (potencia nominal)');
  if (model.type === 'capacitor' && !(lim.v_max > 0)) errors.push('limits.v_max: obligatorio (tensión máxima del condensador)');
  if (model.type === 'module' && !BEHAVIOR_NAMES.includes(model.behavior)) errors.push(`model.behavior: uno de ${BEHAVIOR_NAMES.join(', ')} (o usa "generic")`);
  if (model.type === 'bjt' || model.type === 'mosfet') {
    const need = model.type === 'bjt' ? ['B', 'C', 'E'] : ['G', 'D', 'S'];
    const ids = (part.pins || []).map((p) => String(p.id).toUpperCase());
    for (const id of need) if (!ids.includes(id)) errors.push(`pins: falta el pin con id "${id}" (${model.type === 'bjt' ? 'base, colector, emisor' : 'puerta, drenador, fuente'})`);
    if (model.type === 'bjt' && model.polarity && !['npn', 'pnp'].includes(model.polarity)) errors.push("model.polarity: 'npn' o 'pnp'");
    if (model.type === 'mosfet' && model.channel && !['n', 'p'].includes(model.channel)) errors.push("model.channel: 'n' o 'p'");
    if (model.type === 'bjt' && !(lim.ic_max_mA > 0)) errors.push('limits.ic_max_mA: obligatorio (corriente de colector máxima)');
    if (model.type === 'mosfet' && !(lim.id_max_mA > 0)) errors.push('limits.id_max_mA: obligatorio (corriente de drenador máxima)');
  }
  if (part.datasheet && !/^(https?:\/\/|\/datasheets\/[\w.-]+$)/.test(part.datasheet)) errors.push('datasheet: debe ser una URL http(s) o una ficha subida (/datasheets/...)');
  return errors;
}

// Piezas básicas (se siembran en /data/parts la primera vez). La biblioteca amplia está en library.js.
export const SEED_PARTS = [
  { id: 'res-220', name: 'Resistencia 220 Ω 1/4 W', category: 'pasivos', package: 'axial', params: { span: 4 },
    pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
    model: { type: 'resistor', resistance: 220 }, limits: { power_W: 0.25 } },
  { id: 'res-1k', name: 'Resistencia 1 kΩ 1/4 W', category: 'pasivos', package: 'axial', params: { span: 4 },
    pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
    model: { type: 'resistor', resistance: 1000 }, limits: { power_W: 0.25 } },
  { id: 'res-10k', name: 'Resistencia 10 kΩ 1/4 W', category: 'pasivos', package: 'axial', params: { span: 4 },
    pins: [{ id: '1', name: 'Terminal 1' }, { id: '2', name: 'Terminal 2' }],
    model: { type: 'resistor', resistance: 10000 }, limits: { power_W: 0.25 } },
  { id: 'led-rojo-5mm', name: 'LED rojo 5 mm', category: 'optoelectronica', package: 'led5mm', params: { color: '#ff2a2a' },
    pins: [{ id: 'A', name: 'Ánodo (+, pata larga)' }, { id: 'K', name: 'Cátodo (−, lado plano)' }],
    model: { type: 'led', vf: 1.9, rs: 12 }, limits: { if_max_mA: 30, vr_max: 5 } },
  { id: 'led-verde-5mm', name: 'LED verde 5 mm', category: 'optoelectronica', package: 'led5mm', params: { color: '#2aff4a' },
    pins: [{ id: 'A', name: 'Ánodo (+, pata larga)' }, { id: 'K', name: 'Cátodo (−, lado plano)' }],
    model: { type: 'led', vf: 2.1, rs: 15 }, limits: { if_max_mA: 25, vr_max: 5 } },
  { id: 'led-amarillo-5mm', name: 'LED amarillo 5 mm', category: 'optoelectronica', package: 'led5mm', params: { color: '#ffd21a' },
    pins: [{ id: 'A', name: 'Ánodo (+, pata larga)' }, { id: 'K', name: 'Cátodo (−, lado plano)' }],
    model: { type: 'led', vf: 2.0, rs: 14 }, limits: { if_max_mA: 30, vr_max: 5 } },
  { id: 'led-azul-5mm', name: 'LED azul 5 mm', category: 'optoelectronica', package: 'led5mm', params: { color: '#3a7bff' },
    pins: [{ id: 'A', name: 'Ánodo (+, pata larga)' }, { id: 'K', name: 'Cátodo (−, lado plano)' }],
    model: { type: 'led', vf: 3.0, rs: 18 }, limits: { if_max_mA: 30, vr_max: 5 } },
  { id: 'diodo-1n4148', name: 'Diodo 1N4148', category: 'semiconductores', package: 'axial', params: { span: 3, body: 'glass' },
    pins: [{ id: 'A', name: 'Ánodo' }, { id: 'K', name: 'Cátodo (banda negra)' }],
    model: { type: 'diode', vf: 0.65, rs: 3 }, limits: { if_max_mA: 300, vr_max: 75 },
    datasheet: 'https://www.vishay.com/docs/81857/1n4148.pdf' },
  { id: 'pulsador-6x6', name: 'Pulsador táctil 6×6 mm', category: 'entrada', package: 'button6', params: {},
    pins: [{ id: '1', name: 'Pata 1' }, { id: '2', name: 'Pata 2' }, { id: '3', name: 'Pata 3 (unida a 1)' }, { id: '4', name: 'Pata 4 (unida a 2)' }],
    model: { type: 'button' }, limits: { i_max_mA: 50 } },
  { id: 'pot-10k', name: 'Potenciómetro 10 kΩ lineal', category: 'entrada', package: 'pot3', params: {},
    pins: [{ id: '1', name: 'Extremo 1' }, { id: 'W', name: 'Cursor' }, { id: '3', name: 'Extremo 3' }],
    model: { type: 'pot', resistance: 10000 }, limits: { power_W: 0.1 } },
];
