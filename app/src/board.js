// Protoboard y Arduino Uno: geometría 3D, agujeros, pines y conexiones internas.
// Unidades: milímetros. Paso estándar 2,54 mm. Superficie de la protoboard en y = 0.
import * as THREE from 'three';

export const P = 2.54;

// Configuración de la protoboard. La columna 1 se queda siempre en el mismo sitio (junto al core)
// y la protoboard crece o encoge hacia la derecha: los montajes existentes no se mueven.
// Puede haber varias protoboards (BB.list): cada una con su número n (1 = la principal, que no
// lleva prefijo en los ids), su desplazamiento en la rejilla (dx columnas, dz filas) y su giro
// (0 o 90°). Al estar siempre sobre la rejilla, las piezas y los cables se colocan igual en todas.
export const BB = { cols: 30, rails: true, boards: 1, list: [{ n: 1, dx: 0, dz: 0, rot: 0 }], X0: -(29 / 2) * P };
export const MAX_BOARDS = 6;
// desplazamiento de la segunda protoboard de los proyectos antiguos (debajo de la primera)
export const bbOffset = (b) => (b === 0 ? 0 : BB.rails ? 21 : 15);
// lista de protoboards a partir de lo guardado (número 1|2 de las versiones anteriores o lista)
export function normalizeBoards(boards, rails = true) {
  if (Array.isArray(boards) && boards.length) {
    const used = new Set();
    const out = [];
    for (const b of boards.slice(0, MAX_BOARDS)) {
      let n = Math.max(1, Math.round(Number(b.n) || 1));
      while (used.has(n)) n++;
      used.add(n);
      out.push({ n, dx: Math.round(Number(b.dx) || 0), dz: Math.round(Number(b.dz) || 0), rot: Number(b.rot) === 90 ? 90 : 0 });
    }
    if (!out.some((b) => b.n === 1)) out[0].n = 1;
    return out.sort((a, b) => a.n - b.n);
  }
  const list = [{ n: 1, dx: 0, dz: 0, rot: 0 }];
  if (boards === 2) list.push({ n: 2, dx: 0, dz: rails ? 21 : 15, rot: 0 });
  return list;
}
// de la rejilla propia de una protoboard (lx = columna − 1, lz = fila) a la rejilla común
export function boardToGrid(b, lx, lz) {
  return b.rot === 90 ? { gx: b.dx - lz, gz: b.dz + lx } : { gx: b.dx + lx, gz: b.dz + lz };
}
export const BB_PRESETS = {
  mini: { cols: 17, rails: false, label: 'Mini · 17 columnas, sin raíles (170 puntos)' },
  media: { cols: 30, rails: true, label: 'Media · 30 columnas con raíles' },
  completa: { cols: 63, rails: true, label: 'Completa · 63 columnas con raíles' },
};

// Filas: gz en unidades de rejilla. El canal central separa e (4) de f (7) = 0,3".
const RAIL_ROWS = [
  { key: 'tn', gz: -3, rail: true, sign: '-' },
  { key: 'tp', gz: -2, rail: true, sign: '+' },
  { key: 'bp', gz: 13, rail: true, sign: '+' },
  { key: 'bn', gz: 14, rail: true, sign: '-' },
];
const MAIN_ROWS = [
  { key: 'a', gz: 0 }, { key: 'b', gz: 1 }, { key: 'c', gz: 2 }, { key: 'd', gz: 3 }, { key: 'e', gz: 4 },
  { key: 'f', gz: 7 }, { key: 'g', gz: 8 }, { key: 'h', gz: 9 }, { key: 'i', gz: 10 }, { key: 'j', gz: 11 },
];
export let ROWS = [];

export const gridToWorld = (gx, gz) => new THREE.Vector3(BB.X0 + gx * P, 0, (gz - 5.5) * P);
export const worldToGrid = (x, z) => ({ gx: Math.round((x - BB.X0) / P), gz: Math.round(z / P + 5.5) });
export const bbRightEdge = () => BB.X0 + (BB.cols - 1) * P + 4;

// Mapa de agujeros: id "bb:a12" -> {id, gx, gz, pos, strip}. Los Map se reutilizan (mismas referencias).
export const HOLES = new Map();
export const HOLE_AT = new Map(); // "gx,gz" -> hole
// Ids: "bb:a12" en la protoboard 1 y "bb:2.a12", "bb:3.a12"… en las demás (sus tiras no se tocan).
export function configureBreadboard({ cols = 30, rails = true, boards = 1 } = {}) {
  BB.cols = Math.max(5, Math.min(120, Math.round(cols)));
  BB.rails = !!rails;
  BB.list = normalizeBoards(boards, BB.rails);
  BB.boards = BB.list.length;
  ROWS = BB.rails ? [RAIL_ROWS[0], RAIL_ROWS[1], ...MAIN_ROWS, RAIL_ROWS[2], RAIL_ROWS[3]] : [...MAIN_ROWS];
  HOLES.clear(); HOLE_AT.clear();
  BB.list.forEach((bd, b) => {
    const pre = bd.n > 1 ? `${bd.n}.` : '', spre = bd.n > 1 ? `b${bd.n}_` : '';
    for (const row of ROWS) {
      for (let c = 1; c <= BB.cols; c++) {
        const { gx, gz } = boardToGrid(bd, c - 1, row.gz);
        const id = `${row.key}${c}`;
        const strip = spre + (row.rail ? `rail_${row.key}` : `col${c}_${row.gz <= 4 ? 'top' : 'bot'}`);
        const h = { id: `bb:${pre}${id}`, label: bd.n > 1 ? `${bd.n}·${id}` : id, gx, gz, pos: gridToWorld(gx, gz), strip, row: row.key, col: c, rail: !!row.rail, sign: row.sign, board: b, boardN: bd.n };
        HOLES.set(h.id, h);
        HOLE_AT.set(`${gx},${gz}`, h);
      }
    }
  });
}
// número de protoboard de un id de agujero ("bb:3.a12" → 3, "bb:a12" → 1; null si no es de protoboard)
export const boardOfHole = (id) => { const m = /^bb:(?:(\d+)\.)?[a-z]+\d+$/.exec(id); return m ? Number(m[1] || 1) : null; };
// huella de una protoboard en la rejilla común (con margen), para no montarlas unas sobre otras
export function boardFootprint(bd, cols = BB.cols, rails = BB.rails) {
  const lz0 = rails ? -3 : 0, lz1 = rails ? 14 : 11;
  const a = boardToGrid(bd, -2, lz0 - 1), b = boardToGrid(bd, cols + 1, lz1 + 1);
  return { x0: Math.min(a.gx, b.gx), x1: Math.max(a.gx, b.gx), z0: Math.min(a.gz, b.gz), z1: Math.max(a.gz, b.gz) };
}
export const footprintsOverlap = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.z0 <= b.z1 && b.z0 <= a.z1;
configureBreadboard();

// ---------- Arduino Uno ----------
// Posición aproximada fiel a la placa real (68,6 x 53,3 mm), a la izquierda de la protoboard.
export const UNO_ORIGIN = new THREE.Vector3(-118, -8.5, 0); // centro de la PCB, apoyada en la mesa
const UNO_W = 68.6, UNO_D = 53.3, HEADER_H = 8.5, PCB_T = 1.6;
const PIN_Y = UNO_ORIGIN.y + PCB_T + HEADER_H; // altura de la boca del conector

// Pines del Uno: [id, etiqueta, x relativo (mm desde el borde izquierdo), lado]
const UNO_TOP = [ // cabecera digital, borde superior (z negativo), de izquierda a derecha con el USB a la izquierda
  ['SCL', 'SCL'], ['SDA', 'SDA'], ['AREF', 'AREF'], ['GND3', 'GND'], ['D13', '13'], ['D12', '12'], ['D11', '~11'], ['D10', '~10'], ['D9', '~9'], ['D8', '8'],
  null,
  ['D7', '7'], ['D6', '~6'], ['D5', '~5'], ['D4', '4'], ['D3', '~3'], ['D2', '2'], ['D1', 'TX 1'], ['D0', 'RX 0'],
];
const UNO_BOTTOM = [ // cabecera de alimentación y analógica, borde inferior
  ['IOREF', 'IOREF'], ['RESET', 'RESET'], ['3V3', '3.3V'], ['5V', '5V'], ['GND1', 'GND'], ['GND2', 'GND'], ['VIN', 'Vin'],
  null,
  ['A0', 'A0'], ['A1', 'A1'], ['A2', 'A2'], ['A3', 'A3'], ['A4', 'A4'], ['A5', 'A5'],
];

export const UNO_PINS = new Map(); // "uno:D13" -> {id, label, pos, net}
function layoutHeader(list, startX, z) {
  let x = startX;
  for (const item of list) {
    if (!item) { x += P * 0.6; continue; }
    const [pid, label] = item;
    const pos = new THREE.Vector3(UNO_ORIGIN.x - UNO_W / 2 + x, PIN_Y, UNO_ORIGIN.z + z);
    const net = pid.startsWith('GND') ? 'uno_GND' : `uno_${pid}`;
    UNO_PINS.set(`uno:${pid}`, { id: `uno:${pid}`, pin: pid, label, pos, net });
    x += P;
  }
}
layoutHeader(UNO_TOP, 17.5, -UNO_D / 2 + 2.5);
layoutHeader(UNO_BOTTOM, 26.5, UNO_D / 2 - 2.5);

// Mapa pin Arduino -> puerto AVR
export const ARDUINO_PORTS = {};
for (let i = 0; i <= 7; i++) ARDUINO_PORTS[`D${i}`] = ['D', i];
for (let i = 8; i <= 13; i++) ARDUINO_PORTS[`D${i}`] = ['B', i - 8];
for (let i = 0; i <= 5; i++) ARDUINO_PORTS[`A${i}`] = ['C', i];
export const PWM_PINS = new Set(['D3', 'D5', 'D6', 'D9', 'D10', 'D11']);

// ---------- geometría ----------
function labelTexture(text, { w = 256, h = 64, bg = null, fg = '#fff', font = 'bold 40px system-ui' } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

export function makeLabel(text, widthMm, opts = {}) {
  const tex = labelTexture(text, opts);
  const aspect = (opts.h || 64) / (opts.w || 256);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(widthMm, widthMm * aspect),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

export function buildBreadboard() {
  const group = new THREE.Group();
  group.name = 'breadboard';
  BB.list.forEach((bd, b) => {
    // cada protoboard se construye en su rejilla propia y luego se coloca (y se gira)
    const g = buildOneBreadboard(0, b, bd.n);
    if (bd.rot === 90) { g.rotation.y = -Math.PI / 2; g.position.set(BB.X0 + bd.dx * P - 5.5 * P, 0, bd.dz * P - BB.X0 - 5.5 * P); }
    else g.position.set(bd.dx * P, 0, bd.dz * P);
    g.userData.boardIndex = b;
    group.add(g);
  });
  // agujeros (instanciados, de todas las protoboards)
  const holeGeo = new THREE.BoxGeometry(1.0, 0.2, 1.0);
  const holeMat = new THREE.MeshStandardMaterial({ color: 0x2b2b2b });
  const inst = new THREE.InstancedMesh(holeGeo, holeMat, HOLES.size);
  const m = new THREE.Matrix4();
  let i = 0;
  for (const h of HOLES.values()) { m.makeTranslation(h.pos.x, 0.0, h.pos.z); inst.setMatrixAt(i++, m); }
  group.add(inst);
  return group;
}

function buildOneBreadboard(off, b, n = b + 1) {
  const group = new THREE.Group();
  const G = (gx, gz) => gridToWorld(gx, gz + off);
  const cx = BB.X0 + ((BB.cols - 1) * P) / 2;
  const w = BB.cols * P + 8, d = (BB.rails ? 18 : 12) * P + 4;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, 8.5, d), new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.85 }));
  body.position.set(cx, -4.25, G(0, 5.5).z);
  body.userData.bbBody = n;
  body.receiveShadow = true;
  group.add(body);

  // canal central
  const ch = new THREE.Mesh(new THREE.BoxGeometry(w - 2, 0.6, P * 1.2), new THREE.MeshStandardMaterial({ color: 0xd9d6cc }));
  ch.position.set(cx, -0.25, G(0, 5.5).z);
  group.add(ch);

  // líneas de los raíles
  if (BB.rails) {
    const lineGeo = new THREE.BoxGeometry(BB.cols * P, 0.05, 0.4);
    for (const [gz, color] of [[-3.6, 0x1f5fd6], [-1.4, 0xd62020], [12.4, 0xd62020], [14.6, 0x1f5fd6]]) {
      const l = new THREE.Mesh(lineGeo, new THREE.MeshBasicMaterial({ color }));
      l.position.set(cx, 0.03, G(0, gz).z);
      group.add(l);
    }
  }
  // letras de filas y números de columnas
  for (const row of ROWS) {
    if (row.rail) continue;
    const lb = makeLabel(row.key, 3, { fg: '#555', w: 64, h: 64, font: 'bold 44px system-ui' });
    lb.position.copy(G(-1.3, row.gz)).setY(0.04);
    group.add(lb);
  }
  for (let c = 1; c <= BB.cols; c += (c === 1 ? 4 : 5)) {
    for (const gz of [-0.9, 11.9]) {
      const lb = makeLabel(String(c), 3, { fg: '#555', w: 64, h: 64, font: 'bold 40px system-ui' });
      lb.position.copy(G(c - 1, gz)).setY(0.04);
      group.add(lb);
    }
  }
  if (BB.rails) {
    for (const [gz, sgn] of [[-3, '−'], [-2, '+'], [13, '+'], [14, '−']]) {
      const lb = makeLabel(sgn, 3, { fg: sgn === '+' ? '#d62020' : '#1f5fd6', w: 64, h: 64, font: 'bold 54px system-ui' });
      lb.position.copy(G(-1.3, gz)).setY(0.04);
      group.add(lb);
    }
  }
  if (n > 1) {
    const lb = makeLabel(`Protoboard ${n}`, 22, { fg: '#888', w: 384, h: 64, font: 'bold 40px system-ui' });
    lb.position.copy(G(-7, 5.5)).setY(0.04);
    lb.rotation.z = Math.PI / 2;
    group.add(lb);
  }
  return group;
}

export function buildUno() {
  const group = new THREE.Group();
  group.name = 'uno';
  const pcb = new THREE.Mesh(new THREE.BoxGeometry(UNO_W, PCB_T, UNO_D), new THREE.MeshStandardMaterial({ color: 0x0b6f8f, roughness: 0.6 }));
  pcb.position.copy(UNO_ORIGIN).add(new THREE.Vector3(0, PCB_T / 2, 0));
  pcb.castShadow = pcb.receiveShadow = true;
  group.add(pcb);
  const top = UNO_ORIGIN.y + PCB_T;
  const add = (geo, color, x, y, z, metal = false) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, metalness: metal ? 0.8 : 0.1, roughness: metal ? 0.3 : 0.7 }));
    mesh.position.set(UNO_ORIGIN.x + x, top + y, UNO_ORIGIN.z + z);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(new THREE.BoxGeometry(16, 11, 12), 0xc0c0c0, -UNO_W / 2 + 6, 5.5, -UNO_D / 2 + 16, true); // USB-B
  add(new THREE.BoxGeometry(14, 11, 9), 0x111111, -UNO_W / 2 + 5, 5.5, UNO_D / 2 - 8);          // jack
  add(new THREE.BoxGeometry(35, 3.5, 7.5), 0x1a1a1a, 9, 1.75, 6);                                  // ATmega328P DIP
  add(new THREE.BoxGeometry(5, 1.5, 3), 0xdddddd, -10, 0.75, -10, true);                           // cristal
  add(new THREE.BoxGeometry(6, 4, 6), 0x222222, -UNO_W / 2 + 8, 2, -UNO_D / 2 + 3.5);              // reset

  // conectores hembra
  const hdrMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.8 });
  for (const pin of UNO_PINS.values()) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(P, HEADER_H, P), hdrMat);
    h.position.set(pin.pos.x, top + HEADER_H / 2, pin.pos.z);
    group.add(h);
    const hole = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    hole.position.set(pin.pos.x, pin.pos.y + 0.02, pin.pos.z);
    group.add(hole);
    const lb = makeLabel(pin.label, 6, { fg: '#ffffff', w: 192, h: 64, font: 'bold 34px system-ui' });
    lb.rotation.z = Math.PI / 2;
    const dz = pin.pos.z < UNO_ORIGIN.z ? 5.5 : -5.5;
    lb.position.set(pin.pos.x, top + 0.05, pin.pos.z + dz);
    group.add(lb);
  }
  const logo = makeLabel('UNO', 18, { fg: '#ffffff', font: 'bold 56px system-ui' });
  logo.position.set(UNO_ORIGIN.x + 14, top + 0.05, UNO_ORIGIN.z - 6);
  group.add(logo);

  // LED "L" (D13) y LED ON
  const ledL = add(new THREE.BoxGeometry(1.6, 0.6, 0.8), 0x553300, -6, 0.3, -12);
  ledL.material.emissive = new THREE.Color(0xff9900);
  ledL.material.emissiveIntensity = 0;
  const ledOn = add(new THREE.BoxGeometry(1.6, 0.6, 0.8), 0x114411, 20, 0.3, 14);
  ledOn.material.emissive = new THREE.Color(0x22ff44);
  ledOn.material.emissiveIntensity = 1.5;
  group.userData = { ledL, ledOn };
  return group;
}
