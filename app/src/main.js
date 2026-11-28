// Gofannon — aplicación principal (visor 3D, edición, simulación, chat).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HOLES, HOLE_AT, P, BB, BB_PRESETS, buildBreadboard, configureBreadboard, worldToGrid, bbRightEdge, normalizeBoards, boardOfHole, boardFootprint, footprintsOverlap, MAX_BOARDS } from './board.js';
import { endpointNet } from './circuit.js';
import { buildPartMesh, applyVisualState, formatOhms } from './parts3d.js';
import { buildNetlist, solve, sensorResistance, setCorePins } from './circuit.js';
import { AVRRunner, FREQ } from './avr.js';
import { pinOffsets, PACKAGES } from '../shared/catalog.js';
import { tickAmoled175, touchAmoled175, releaseAmoled175 } from './boards/amoled175.js';
import { FirmwareController, sabSupported } from './fwrun.js';
import { CORES, CORE_ORDER } from './cores.js';
import { behaviorOf, behaviorDefaults, pressedKeys, hx711Raw, RC522_CARDS, rc522Keys, IR_REMOTES } from './behaviors.js';
import { I2C, slotView, slotParams } from './i2cdev.js';
import { renderSchematic, renderSchematicWires, updateSchematicVolts, netNames } from './schematic.js';
import { datasheetModel, datasheetHTML } from './datasheet.js';
import { renderSchematicClassic } from './schematicClassic.js';
import { buildFat16, readFat16 } from './fat16.js';
import { renderBreadboard2D } from './bb2d.js';
import { isI2CType, usesSlot, UART_TYPES, rc522DefaultMem, PIN_ORDER, usesFb } from './mcudev.js';
import { FB, fbView } from './dispdev.js';
import { CTL, readLedChannel } from '../fwsim/web/fwhost.js';
import { createViewCube } from './viewcube.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- estado
const state = { name: 'sin-titulo', code: CORES.uno.defaultCode, core: 'uno', coreProps: {}, corePos: { dx: 0, dz: 0 }, board: { cols: 30, rails: true }, beginner: true, components: [], wires: [], firmware: null, notes: '' };
let library = new Map();
let mode = 'select';           // select | place | wire
let placing = null;            // { part, rot, props, movingId, ghost }
let wireStart = null;          // endpoint id
const sel = new Set();         // selección: 'c:<id>' / 'w:<id>'
let wireColor = '#e53935';
let runner = null;
let fwCtl = null;               // firmware emulado (WebAssembly) del core ESP32-S3 AMOLED
let net = null;
let nodeCorePin = new Map();   // nodo del circuito → pin del core conectado directamente
let topologyDirty = true;
let guideDirty = true;           // recalcular la señalización del modo principiante
const power = { off: false, cc: false };
let damagedPins = new Set();
let lastResult = null;
let idSeq = 1;
const newId = (p) => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}`;
let core = null;               // { def, group, pins, ud, comp }

// ---------------------------------------------------------------- escena
const viewport = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x20232a);
const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
const HOME = { target: new THREE.Vector3(-50, 0, 0), dir: new THREE.Vector3(0, 0.72, 0.69).normalize(), dist: 265 };
camera.position.copy(HOME.target).addScaledVector(HOME.dir, HOME.dist);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(HOME.target);
controls.enableDamping = true;
// Controles tipo Tinkercad: derecho = girar (Mayús+derecho = desplazar), central = desplazar,
// rueda = zoom; el izquierdo queda libre para seleccionar y mover piezas.
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.screenSpacePanning = true;
controls.minPolarAngle = 0;
controls.maxPolarAngle = Math.PI;      // vista libre, también desde abajo
controls.update();
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-80, 220, 120);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -230, right: 260, top: 160, bottom: -160, near: 10, far: 700 });
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.6);
fill.position.set(60, -120, -80);       // luz desde abajo para la vista inferior
scene.add(fill);

const table = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.9 }));
table.rotation.x = -Math.PI / 2;
table.position.y = -8.51;
table.receiveShadow = true;
scene.add(table);                       // de una sola cara: desde abajo no tapa la vista

let breadboard = buildBreadboard();
scene.add(breadboard);

const compLayer = new THREE.Group(); scene.add(compLayer);
const wireLayer = new THREE.Group(); scene.add(wireLayer);
const selLayer = new THREE.Group(); scene.add(selLayer);
const padLayer = new THREE.Group(); scene.add(padLayer);   // pads ocultos bajo las placas, visibles en modo cable
padLayer.renderOrder = 20;

const marker = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.25, 8, 24), new THREE.MeshBasicMaterial({ color: 0x00e676 }));
marker.rotation.x = Math.PI / 2;
marker.visible = false;
scene.add(marker);
let previewLine = null;

function resize() {
  const r = viewport.getBoundingClientRect();
  renderer.setSize(r.width, r.height);
  camera.aspect = r.width / r.height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);

const viewCube = createViewCube({
  container: $('#center'), camera, controls,
  home: () => { controls.target.copy(HOME.target); viewCube.animateTo(HOME.dir.clone(), HOME.dist); },
});

// ---------------------------------------------------------------- core (placa principal)
function setCore(id) {
  const def = CORES[id] || CORES.uno;
  if (core) {
    scene.remove(core.group);
    core.group.traverse((o) => o.geometry?.dispose());
  }
  stopSim();
  const built = def.build();
  built.group.traverse((o) => { o.userData.coreId = 'core'; o.castShadow = o.castShadow ?? true; });
  scene.add(built.group);
  // copia de los pines: al mover la placa se desplazan sus posiciones sin tocar las de la definición
  const pins = new Map([...built.pins].map(([k, v]) => [k, { ...v, pos: v.pos.clone(), out: v.out ? v.out.clone() : v.out }]));
  core = { def, group: built.group, pins, ud: built.ud, comp: { id: 'core', props: state.coreProps, _buttons: {} }, cc: false, applied: { dx: 0, dz: 0 } };
  state.core = def.id;
  applyCorePos(false);
  setCorePins(core.pins);
  damagedPins = new Set();
  power.off = false; power.cc = false;
  $('#btnCore').textContent = `🧠 ${def.short}`;
  // la vista inicial encuadra el core y la protoboard
  const bb = new THREE.Box3().setFromObject(built.group);
  updateHome(bb.min.x);
  document.body.classList.toggle('no-emulation', !def.emulation);
  document.body.classList.toggle('fw-mode', def.emulation === 'wasm');
  topologyDirty = true;
}

// ---------------------------------------------------------------- mover la placa principal
// state.corePos = desplazamiento en pasos de rejilla (dx, dz) respecto a su sitio de fábrica.
// Se mueve la malla y las posiciones de sus pines; los cables que van a ella la siguen.
function applyCorePos(redraw = true) {
  const want = state.corePos || { dx: 0, dz: 0 };
  const ddx = (want.dx - core.applied.dx) * P, ddz = (want.dz - core.applied.dz) * P;
  if (!ddx && !ddz) return;
  core.group.position.x += ddx; core.group.position.z += ddz;
  core.group.updateMatrixWorld(true);
  for (const p of core.pins.values()) { p.pos.x += ddx; p.pos.z += ddz; }
  core.applied = { dx: want.dx, dz: want.dz };
  coreMinX = new THREE.Box3().setFromObject(core.group).min.x;
  if (!redraw) return;
  for (const w of state.wires) if (w.a.startsWith('core:') || w.b.startsWith('core:')) { removeWireMesh(w.id); addWireMesh(w); }
  if (mode === 'wire') showPadHelpers(true);
  updateSelectionVisuals();
}
// huella del core en la rejilla común si se desplazara (dx, dz) pasos más
function coreFootprint(ddx = 0, ddz = 0) {
  const b = new THREE.Box3().setFromObject(core.group);
  const a = worldToGrid(b.min.x, b.min.z), c = worldToGrid(b.max.x, b.max.z);
  return { x0: a.gx + ddx, x1: c.gx + ddx, z0: a.gz + ddz, z1: c.gz + ddz };
}
// ¿choca el core con alguna protoboard? (solo cuenta si antes no chocaba: no bloquea montajes viejos)
function coreHitsBoards(fp, list = boardsCfg()) {
  return list.some((b) => footprintsOverlap(fp, boardFootprint(b)));
}

let coreMinX = -150;
function updateHome(minX = coreMinX) {
  coreMinX = minX;
  // encuadre: el core y todas las protoboards
  let x1 = bbRightEdge(), z0 = Infinity, z1 = -Infinity, x0 = minX;
  for (const h of HOLES.values()) { x1 = Math.max(x1, h.pos.x + 4); x0 = Math.min(x0, h.pos.x - 4); z0 = Math.min(z0, h.pos.z); z1 = Math.max(z1, h.pos.z); }
  if (!isFinite(z0)) { z0 = -20; z1 = 20; }
  const span = Math.max(x1 - x0, (z1 - z0) * 1.6);
  HOME.target.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  HOME.dist = Math.max(BB.boards > 1 ? 300 : 200, span * (BB.boards > 1 ? 1.55 : 1.45));
}

// ---------------------------------------------------------------- protoboard (tamaño variable)
function bbPresetOf(cfg) {
  return Object.entries(BB_PRESETS).find(([, v]) => v.cols === cfg.cols && v.rails === cfg.rails)?.[0] || 'custom';
}
const sameBoard = (a, b) => a.cols === b.cols && a.rails === b.rails && JSON.stringify(normalizeBoards(a.boards, a.rails)) === JSON.stringify(normalizeBoards(b.boards, b.rails));
// Cambia el tamaño. Lo que quede fuera se quita (con deshacer). Devuelve false si el usuario cancela.
function setBreadboard(cfg, { ask = false, history: hist = true, keepSel = false } = {}) {
  const cols = Math.max(5, Math.min(120, Math.round(cfg.cols))), rails = !!cfg.rails;
  const boards = normalizeBoards(cfg.boards ?? state.board.boards ?? 1, rails);
  const nums = new Set(boards.map((b) => b.n));
  // ¿qué quedaría fuera? (columnas o raíles que desaparecen, protoboards quitadas)
  const fits = (h) => {
    if (!h.startsWith('bb:')) return true;
    const m = h.slice(3).match(/^(?:(\d+)\.)?([a-z]+)(\d+)$/);
    if (!m) return false;
    if (!nums.has(Number(m[1] || 1))) return false;
    const isRail = ['tp', 'tn', 'bp', 'bn'].includes(m[2]);
    return Number(m[3]) <= cols && (rails || !isRail);
  };
  const outComps = state.components.filter((c) => !c.holes.every(fits));
  const outIds = new Set(outComps.map((c) => c.id));
  const outWires = state.wires.filter((w) => !fits(w.a) || !fits(w.b) || [w.a, w.b].some((e) => e.startsWith('pad:') && outIds.has(e.split(':')[1])));
  if (ask && (outComps.length || outWires.length) &&
      !confirm(`Con esta protoboard quedan fuera ${outComps.length} piezas y ${outWires.length} cables, que se quitarán. ¿Continuar? (Ctrl+Z lo deshace)`)) return false;
  if (hist) pushHistory();
  state.components = state.components.filter((c) => !outIds.has(c.id));
  state.wires = state.wires.filter((w) => !outWires.includes(w));
  state.board = { cols, rails, boards };
  configureBreadboard(state.board);
  scene.remove(breadboard);
  breadboard.traverse((o) => o.geometry?.dispose());
  breadboard = buildBreadboard();
  scene.add(breadboard);
  collectBbMats();
  fromBelow = null;
  updateHome();
  if (!keepSel) sel.clear();
  rebuildScene();
  renderProps();
  renderBasePanel();
  return true;
}

// ---------------------------------------------------------------- varias protoboards
// Se mueven por la rejilla (con sus piezas y cables), se giran 90° (vacías) y se añaden o quitan.
function boardsCfg() { return normalizeBoards(state.board.boards, state.board.rails).map((b) => ({ ...b })); }
// ¿alguna protoboard se monta sobre otra? (si se da `onlyN`, solo se mira esa contra las demás)
function boardsFree(list, onlyN) {
  for (const a of list) for (const b of list) {
    if (a.n >= b.n || (onlyN && a.n !== onlyN && b.n !== onlyN)) continue;
    if (footprintsOverlap(boardFootprint(a), boardFootprint(b))) return false;
  }
  return true;
}
// qué hay en una protoboard: piezas con todas sus patas en ella, piezas a caballo y cables
function boardContents(n) {
  const on = (h) => boardOfHole(h) === n;
  const comps = [], straddle = [];
  for (const c of state.components) {
    const k = c.holes.filter(on).length;
    if (k && k === c.holes.length) comps.push(c); else if (k) straddle.push(c);
  }
  const ids = new Set(comps.map((c) => c.id));
  const side = (e) => (on(e) || (e.startsWith('pad:') && ids.has(e.split(':')[1])) ? 'in' : 'out');
  const wires = state.wires.filter((w) => side(w.a) === 'in' || side(w.b) === 'in');
  const wiresIn = wires.filter((w) => side(w.a) === 'in' && side(w.b) === 'in');
  return { comps, straddle, wires, wiresIn };
}
function moveBoard(n, ddx, ddz, { history: hist = true, quiet = false } = {}) {
  if (!ddx && !ddz) return true;
  const list = boardsCfg(), b = list.find((x) => x.n === n);
  if (!b) return false;
  const { comps, straddle, wiresIn } = boardContents(n);
  if (straddle.length) { if (!quiet) toast(`No se puede mover: ${straddle.length === 1 ? 'una pieza está' : `${straddle.length} piezas están`} a caballo entre dos protoboards`, 'warn'); return false; }
  const cfp = coreFootprint(), hit0 = footprintsOverlap(cfp, boardFootprint(b));
  b.dx += ddx; b.dz += ddz;
  if (!boardsFree(list, n)) { if (!quiet) toast('Ahí se montaría sobre otra protoboard', 'warn'); return false; }
  if (!hit0 && footprintsOverlap(cfp, boardFootprint(b))) { if (!quiet) toast(`Ahí se montaría sobre ${core.def.short}`, 'warn'); return false; }
  if (hist) pushHistory();
  for (const c of comps) c.anchor = { ...c.anchor, gx: c.anchor.gx + ddx, gz: c.anchor.gz + ddz };
  for (const w of wiresIn) if (w.via) w.via = w.via.map((v) => ({ ...v, x: v.x + ddx * P, z: v.z + ddz * P }));
  return setBreadboard({ ...state.board, boards: list }, { history: false, keepSel: true });
}
function rotateBoard(n) {
  const list = boardsCfg(), b = list.find((x) => x.n === n);
  if (!b) return;
  const { comps, wires } = boardContents(n);
  if (comps.length || wires.length) { toast('Para girarla, deja vacía esa protoboard (las piezas no se giran con ella)', 'warn'); return; }
  b.rot = b.rot === 90 ? 0 : 90;
  for (let k = 0; k < 120 && !boardsFree(list, n); k++) b.dz += 1;   // si choca, la baja hasta un hueco
  setBreadboard({ ...state.board, boards: list });
}
function addBoard() {
  const list = boardsCfg();
  if (list.length >= MAX_BOARDS) { toast(`Como mucho ${MAX_BOARDS} protoboards`, 'warn'); return; }
  const n = Math.max(...list.map((b) => b.n)) + 1;
  let z1 = -Infinity;
  for (const b of list) z1 = Math.max(z1, boardFootprint(b).z1);
  // debajo de la que está más abajo
  const nb = { n, dx: 0, dz: z1 + (state.board.rails ? 5 : 2), rot: 0 };
  list.push(nb);
  for (let k = 0; k < 200 && !boardsFree(list, n); k++) nb.dz++;
  setBreadboard({ ...state.board, boards: list });
  toast(`Protoboard ${n} añadida: sus agujeros son «${n}.a1», «${n}.tp5»…`, 'info');
}
function removeBoard(n) {
  if (n === 1) { toast('La protoboard 1 es la principal: no se puede quitar', 'warn'); return; }
  setBreadboard({ ...state.board, boards: boardsCfg().filter((b) => b.n !== n) }, { ask: true });
}
// arrastrar una protoboard con el ratón (botón ✥ del panel Base): se va moviendo paso a paso
// por la rejilla y al soltar queda un solo paso en el historial
let boardDrag = null;
function armBoardDrag(n) {
  boardDrag = { n, armed: true };
  document.body.classList.add('bbmove');
  toast(`Pincha y arrastra para mover la protoboard ${n} (Esc cancela)`, 'info');
}
function boardDragPoint(ev) {
  setRay(ev);
  const hit = planeHit(0);
  return hit ? worldToGrid(hit.x, hit.z) : null;
}
function endBoardDrag(cancel = false) {
  const bd = boardDrag;
  boardDrag = null;
  document.body.classList.remove('bbmove');
  controls.enabled = true;
  if (!bd?.start) return;
  if (cancel && (bd.moved.dx || bd.moved.dz)) { moveBoard(bd.n, -bd.moved.dx, -bd.moved.dz, { history: false, quiet: true }); return; }
  if (bd.moved.dx || bd.moved.dz) {
    history.undo.push(bd.before);
    if (history.undo.length > 150) history.undo.shift();
    history.redo = [];
    updateUndoButtons();
  }
}
window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && boardDrag) endBoardDrag(true); });

// ---------------------------------------------------------------- utilidades de geometría
const rotOff = ([dx, dz], rot) => {
  let x = dx, z = dz;
  for (let i = 0; i < rot; i++) [x, z] = [-z, x];
  return [x, z];
};

function holesFor(part, anchor, rot) {
  return pinOffsets(part).map((o) => {
    const [dx, dz] = rotOff(o, rot);
    return HOLE_AT.get(`${anchor.gx + dx},${anchor.gz + dz}`)?.id ?? null;
  });
}

// Agujeros ocupados, excluyendo opcionalmente piezas y cables (para mover selecciones)
function occupancy(exComps = new Set(), exWires = new Set()) {
  const occ = new Map();
  for (const c of state.components) if (!exComps.has(c.id)) for (const h of c.holes) occ.set(h, c.id);
  for (const w of state.wires) if (!exWires.has(w.id)) for (const e of [w.a, w.b]) if (e.startsWith('bb:')) occ.set(e, w.id);
  return occ;
}

// Extremos de cable: "bb:a12" (protoboard), "core:D13" (pin del core) o "pad:<pieza>:<pad>" (pad de soldadura de una pieza)
function padOf(ep) {
  const [, cid, pid] = ep.split(':');
  const c = state.components.find((x) => x.id === cid);
  const part = c && compPart(c);
  const geo = part && PACKAGES[part.package]?.pads?.[pid];
  const info = part?.pads?.find((p) => p.id === pid);
  return geo && info ? { c, part, geo, info } : null;
}
function padWorld(pd) {
  const g = compMeshes.get(pd.c.id);
  const local = new THREE.Vector3(...pd.geo.p);
  const out = new THREE.Vector3(...pd.geo.out);
  if (g) {
    g.updateMatrixWorld();
    return { pos: g.localToWorld(local), out: out.applyQuaternion(g.quaternion) };
  }
  const h0 = HOLES.get(pd.c.holes[0]);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -pd.c.rot * Math.PI / 2);
  return { pos: local.applyQuaternion(q).add(h0.pos), out: out.applyQuaternion(q) };
}
const endpointExists = (ep) => (ep.startsWith('bb:') ? HOLES.has(ep) : ep.startsWith('pad:') ? !!padOf(ep) : core.pins.has(ep));
// Posición, profundidad de inserción y dirección de salida del cable en un extremo
function endpointRoute(ep) {
  if (ep.startsWith('bb:')) return { pos: HOLES.get(ep).pos.clone(), dip: 1.5, out: null };
  if (ep.startsWith('pad:')) { const w = padWorld(padOf(ep)); return { pos: w.pos, dip: 0, out: w.out }; }
  const p = core.pins.get(ep);
  return { pos: p.pos.clone(), dip: p.dip ?? 1.5, out: p.out ? p.out.clone() : null };
}
const endpointPos = (ep) => endpointRoute(ep).pos;
function endpointLabel(ep) {
  if (ep.startsWith('bb:')) return `protoboard ${HOLES.get(ep)?.label}`;
  if (ep.startsWith('pad:')) { const pd = padOf(ep); return pd ? `${pd.part.name} · ${pd.info.name}` : ep; }
  return `${core.def.short} ${core.pins.get(ep)?.label ?? ep}`;
}
const wiresOfComp = (id) => state.wires.filter((w) => w.a.startsWith(`pad:${id}:`) || w.b.startsWith(`pad:${id}:`));

// ---------------------------------------------------------------- piezas en escena
const compMeshes = new Map();
const wireMeshes = new Map();

function compPart(c) { return library.get(c.partId); }

function addCompMesh(c) {
  const part = compPart(c);
  if (!part) return;
  const g = buildPartMesh(part, c.props);
  const h0 = HOLES.get(c.holes[0]);
  g.position.copy(h0.pos);
  g.rotation.y = -c.rot * Math.PI / 2;
  g.traverse((o) => { o.userData.compId = c.id; });
  compLayer.add(g);
  compMeshes.set(c.id, g);
}

function removeCompMesh(id) {
  const g = compMeshes.get(id);
  if (g) { compLayer.remove(g); g.traverse((o) => { o.geometry?.dispose(); }); }
  compMeshes.delete(id);
}

// Altura a la que pasa un cable por sus puntos de control (curvas que pone el usuario)
const WIRE_PT_Y = 5;
function wireCurve(a, b, via = null) {
  const ra = endpointRoute(a), rb = endpointRoute(b);
  // tramo inicial: hacia abajo dentro del agujero/conector, o por debajo de la placa hacia el borde
  const leg = (r) => {
    if (r.out) {
      const p1 = r.pos.clone().add(new THREE.Vector3(0, -1.2, 0));
      const p2 = p1.clone().addScaledVector(r.out, 5).add(new THREE.Vector3(0, -0.5, 0));
      return { pts: [r.pos.clone(), p1, p2], tip: p2 };
    }
    return { pts: [r.pos.clone().setY(r.pos.y - r.dip)], tip: r.pos.clone() };
  };
  const A = leg(ra), B = leg(rb);
  const pa = A.tip, pb = B.tip;
  if (via?.length) {
    // con puntos de control: sube, pasa por cada punto a ras de la protoboard y baja
    const y = Math.max(WIRE_PT_Y, (ra.out || rb.out) ? Math.max(pa.y, pb.y) + 4 : 0);
    const mid = via.map((q) => new THREE.Vector3(q.x, y, q.z));
    return new THREE.CatmullRomCurve3([...A.pts, pa.clone().setY(pa.y + 2.5), ...mid, pb.clone().setY(pb.y + 2.5), ...B.pts.reverse()], false, 'centripetal');
  }
  const dist = pa.distanceTo(pb);
  const h = Math.min(Math.max(dist * 0.18, 3), 22);
  // si sale de un pad bajo una placa, el arco pasa por encima de la placa (no a través)
  const top = Math.max(pa.y, pb.y) + ((ra.out || rb.out) ? Math.max(h, 14) : h);
  const pts = [
    ...A.pts, pa.clone().setY(pa.y + 1.2),
    pa.clone().lerp(pb, 0.2).setY(top * 0.9 + pa.y * 0.1),
    pa.clone().lerp(pb, 0.5).setY(top),
    pa.clone().lerp(pb, 0.8).setY(top * 0.9 + pb.y * 0.1),
    pb.clone().setY(pb.y + 1.2), ...B.pts.reverse(),
  ];
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

function addWireMesh(w) {
  const curve = wireCurve(w.a, w.b, w.via);
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 64 + 16 * (w.via?.length || 0), 0.55, 8, false),
    new THREE.MeshStandardMaterial({ color: w.color, roughness: 0.5 }));
  mesh.castShadow = true;
  mesh.userData.wireId = w.id;
  mesh.userData.mid = curve.getPoint(0.5);
  wireLayer.add(mesh);
  wireMeshes.set(w.id, mesh);
}
function removeWireMesh(id) {
  const m = wireMeshes.get(id);
  if (m) { wireLayer.remove(m); m.geometry.dispose(); }
  wireMeshes.delete(id);
}

function rebuildScene() {
  for (const id of [...compMeshes.keys()]) removeCompMesh(id);
  for (const id of [...wireMeshes.keys()]) removeWireMesh(id);
  for (const c of state.components) addCompMesh(c);
  for (const w of state.wires) addWireMesh(w);
  circuitChanged();
  updateSelectionVisuals();
}

function circuitChanged() {
  topologyDirty = true;
  guideDirty = true;
  if (power.off) { power.off = false; addWarning('fuse-reset', 'info', 'Circuito modificado: la protección de la alimentación se ha rearmado.'); }
}

// ---------------------------------------------------------------- historial (deshacer / rehacer)
const history = { undo: [], redo: [] };
function snapshot() {
  return JSON.stringify({
    core: state.core, coreProps: state.coreProps, corePos: state.corePos || { dx: 0, dz: 0 }, board: state.board,
    components: state.components.map(({ id, partId, anchor, rot, props, holes }) => ({ id, partId, anchor, rot, props, holes })),
    wires: state.wires.map(({ id, a, b, color, via }) => ({ id, a, b, color, ...(via?.length ? { via } : {}) })),
  });
}
function pushHistory() {
  history.undo.push(snapshot());
  if (history.undo.length > 150) history.undo.shift();
  history.redo = [];
  updateUndoButtons();
}
function restoreSnapshot(str) {
  const s = JSON.parse(str);
  state.corePos = s.corePos || { dx: 0, dz: 0 };
  if (s.core !== state.core) { state.coreProps = s.coreProps || {}; setCore(s.core); }
  else { Object.assign(state.coreProps, s.coreProps || {}); applyCorePos(false); }
  const b = s.board || { cols: 30, rails: true };
  if (!sameBoard(b, state.board)) {
    state.board = b; configureBreadboard(b);
    scene.remove(breadboard); breadboard = buildBreadboard(); scene.add(breadboard);
    collectBbMats(); fromBelow = null;
    updateHome();
  }
  state.components = s.components;
  state.wires = s.wires;
  updateHome();
  renderBasePanel();
  sel.clear();
  if (mode !== 'select') setMode('select');
  rebuildScene();
  renderProps();
}
function undo() {
  if (!history.undo.length) return;
  history.redo.push(snapshot());
  restoreSnapshot(history.undo.pop());
  updateUndoButtons();
}
function redo() {
  if (!history.redo.length) return;
  history.undo.push(snapshot());
  restoreSnapshot(history.redo.pop());
  updateUndoButtons();
}
function resetHistory() { history.undo = []; history.redo = []; updateUndoButtons(); }
function updateUndoButtons() {
  $('#btnUndo').disabled = !history.undo.length;
  $('#btnRedo').disabled = !history.redo.length;
}
$('#btnUndo').onclick = undo;
$('#btnRedo').onclick = redo;

// ---------------------------------------------------------------- selección
const selComps = () => state.components.filter((c) => sel.has(`c:${c.id}`));
const selWires = () => state.wires.filter((w) => sel.has(`w:${w.id}`));
function single() {
  if (sel.size !== 1) return null;
  const [k] = sel;
  return { type: k[0] === 'c' ? 'comp' : 'wire', id: k.slice(2) };
}
function setSelection(keys, additive = false) {
  if (!additive) sel.clear();
  for (const k of keys) sel.add(k);
  updateSelectionVisuals();
  renderProps();
}
function toggleSelection(key) {
  if (sel.has(key)) sel.delete(key); else sel.add(key);
  updateSelectionVisuals();
  renderProps();
}
function updateSelectionVisuals() {
  for (const k of [...sel]) {
    const id = k.slice(2);
    if (k[0] === 'c' ? !state.components.some((c) => c.id === id) : !state.wires.some((w) => w.id === id)) sel.delete(k);
  }
  selLayer.clear();
  for (const c of selComps()) {
    const g = compMeshes.get(c.id);
    if (!g) continue;
    const helper = new THREE.BoxHelper(g, 0x4fc3f7);
    helper.userData.target = g;
    selLayer.add(helper);
  }
  for (const [id, m] of wireMeshes) {
    const on = sel.has(`w:${id}`);
    m.material.emissive?.set(on ? 0x4fc3f7 : 0x000000);
    m.material.emissiveIntensity = on ? 0.6 : 0;
  }
  // un solo cable seleccionado: tiradores de sus puntos de control (y «+» para añadir)
  if (sel.size === 1) {
    const k = [...sel][0];
    const w = k[0] === 'w' && state.wires.find((x) => x.id === k.slice(2));
    if (w) addWireHandles(w);
  }
}
const handleGeo = new THREE.SphereGeometry(1.3, 16, 12), addGeo = new THREE.SphereGeometry(0.9, 12, 8), endGeo = new THREE.SphereGeometry(1.7, 16, 12);
const endMat = new THREE.MeshBasicMaterial({ color: 0xffa726, depthTest: false });
const handleMat = new THREE.MeshBasicMaterial({ color: 0x4fc3f7, depthTest: false }), addMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false });
function addWireHandles(w) {
  const via = w.via || [];
  const ra = endpointRoute(w.a), rb = endpointRoute(w.b);
  const y = WIRE_PT_Y;
  const route = [ra.pos.clone().setY(y), ...via.map((q) => new THREE.Vector3(q.x, y, q.z)), rb.pos.clone().setY(y)];
  // los extremos también se arrastran: se sueltan sobre otro agujero o pin
  [['a', ra.pos], ['b', rb.pos]].forEach(([end, pos]) => {
    const h = new THREE.Mesh(endGeo, endMat);
    h.position.copy(pos).setY(Math.max(pos.y, 0) + 3);
    h.renderOrder = 11;
    h.userData.wireHandle = { wireId: w.id, end };
    selLayer.add(h);
  });
  via.forEach((q, i) => {
    const h = new THREE.Mesh(handleGeo, handleMat);
    h.position.set(q.x, y, q.z);
    h.renderOrder = 10;
    h.userData.wireHandle = { wireId: w.id, idx: i };
    selLayer.add(h);
  });
  // un «+» en medio de cada tramo: al arrastrarlo nace un punto nuevo
  for (let i = 0; i < route.length - 1; i++) {
    const h = new THREE.Mesh(addGeo, addMat);
    h.position.copy(route[i]).lerp(route[i + 1], 0.5);
    h.renderOrder = 10;
    h.userData.wireHandle = { wireId: w.id, insert: i };
    selLayer.add(h);
  }
}
function pickWireHandle() {
  const hits = raycaster.intersectObjects(selLayer.children.filter((o) => o.userData.wireHandle), false);
  return hits[0]?.object.userData.wireHandle || null;
}
let handleDrag = null;   // arrastre de un punto de control de un cable
renderer.domElement.addEventListener('dblclick', (ev) => {
  setRay(ev);
  const wh = pickWireHandle();
  if (!wh || wh.idx == null) return;
  const w = state.wires.find((x) => x.id === wh.wireId);
  if (!w?.via) return;
  pushHistory();
  w.via.splice(wh.idx, 1);
  if (!w.via.length) delete w.via;
  removeWireMesh(w.id); addWireMesh(w);
  updateSelectionVisuals(); renderProps();
});

// ---------------------------------------------------------------- picking
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

function setRay(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}

function planeHit(y) {
  const pt = new THREE.Vector3();
  return raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), pt) ? pt : null;
}

function nearestHole(pt, tol = 1.6) {
  if (!pt) return null;
  const { gx, gz } = worldToGrid(pt.x, pt.z);
  const h = HOLE_AT.get(`${gx},${gz}`);
  return h && Math.hypot(h.pos.x - pt.x, h.pos.z - pt.z) < tol ? h : null;
}

function toScreen(v) {
  const p = v.clone().project(camera);
  const r = renderer.domElement.getBoundingClientRect();
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height, behind: p.z > 1 };
}

// Agujero de la protoboard o pin del core más cercano al cursor
function pickEndpoint(ev) {
  let best = null;
  const h = nearestHole(planeHit(0));
  if (h) { const s = toScreen(h.pos); best = { id: h.id, d: Math.hypot(s.x - ev.clientX, s.y - ev.clientY) }; }
  const consider = (id, pos) => {
    const s = toScreen(pos);
    if (s.behind) return;
    const d = Math.hypot(s.x - ev.clientX, s.y - ev.clientY);
    if (d < 14 && (!best || d < best.d)) best = { id, d };
  };
  for (const p of core.pins.values()) consider(p.id, p.pos);
  // pads de soldadura de las piezas colocadas
  for (const c of state.components) {
    const part = compPart(c);
    for (const pd of part?.pads || []) {
      const ep = `pad:${c.id}:${pd.id}`;
      const info = padOf(ep);
      if (info) consider(ep, padWorld(info).pos);
    }
  }
  return best?.id ?? null;
}

function pickObject() {
  const hits = raycaster.intersectObjects([...compLayer.children, ...wireLayer.children, core.group], true);
  for (const h of hits) {
    const u = h.object.userData;
    if (u.compId) return { type: 'comp', id: u.compId, point: h.point, object: h.object, uv: h.uv };
    if (u.wireId) return { type: 'wire', id: u.wireId, point: h.point };
    if (u.coreId) return { type: 'core', point: h.point, object: h.object, uv: h.uv };
  }
  return null;
}

// ---------------------------------------------------------------- modos
function setMode(m) {
  mode = m;
  document.body.dataset.mode = m;
  $('#btnWire').classList.toggle('active', m === 'wire');
  if (m !== 'place' && placing) {
    if (placing.ghost) scene.remove(placing.ghost);
    if (placing.movingId) { // cancelar movimiento: restaurar
      const c = state.components.find((x) => x.id === placing.movingId);
      if (c) addCompMesh(c);
      updateSelectionVisuals();
    }
    placing = null;
  }
  if (m !== 'wire') { wireStart = null; clearPreview(); }
  marker.visible = false;
  showPadHelpers(m === 'wire');
  if (m !== 'wire') { hoverLayer.clear(); hoverRoot = null; }
  updateHint();
}

// Pads de soldadura y conectores que quedan debajo de las placas: en modo cable se dibujan
// "a través" de la placa (sin oclusión) para poder cablearlos desde cualquier vista.
const padSpriteCache = new Map();
function padSprite(text) {
  if (!padSpriteCache.has(text)) {
    const c = document.createElement('canvas'); c.width = 128; c.height = 48;
    const g = c.getContext('2d');
    g.fillStyle = '#0d6e9cdd'; g.beginPath(); g.roundRect(2, 2, 124, 44, 10); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 28px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 64, 25);
    padSpriteCache.set(text, new THREE.CanvasTexture(c));
  }
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: padSpriteCache.get(text), depthTest: false, transparent: true }));
  sp.scale.set(4.2, 1.6, 1);
  sp.renderOrder = 21;
  return sp;
}
function showPadHelpers(on) {
  padLayer.clear();
  if (!on) return;
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xffd54f, depthTest: false, transparent: true });
  const add = (pos, text, i) => {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), dotMat);
    dot.position.copy(pos); dot.renderOrder = 21;
    const sp = padSprite(text);
    sp.position.copy(pos).add(new THREE.Vector3(0, 2.2 + (i % 2) * 1.8, 0));
    padLayer.add(dot, sp);
  };
  let i = 0;
  for (const c of state.components) {
    for (const pd of compPart(c)?.pads || []) {
      const info = padOf(`pad:${c.id}:${pd.id}`);
      if (info) add(padWorld(info).pos, pd.id, i++);
    }
  }
  for (const p of core.pins.values()) if (p.out) add(p.pos, p.pin, i++);
}

function updateHint() {
  const t = {
    select: 'Izquierdo: seleccionar / arrastrar piezas, la protoboard (con lo que lleva) o la placa · Mayús + arrastrar = recuadro de selección · derecho: girar · central o Mayús+derecho: desplazar · rueda: zoom · W = cable · Ctrl+Z / Ctrl+Y',
    place: 'Mueve sobre la protoboard y haz clic (o suelta) para colocar · R = girar · Esc = cancelar',
    wire: wireStart ? `Cable desde ${endpointLabel(wireStart)} → clic en el destino · Esc = cancelar` : `Clic en un agujero o en un pin del ${core?.def.short ?? 'core'} para empezar el cable · Esc = salir`,
  };
  $('#hint').textContent = t[mode];
}

function startPlacing(part, opts = {}) {
  setMode('select');
  const props = opts.props ?? defaultProps(part);
  const ghost = buildPartMesh(part, props);
  ghost.traverse((o) => {
    if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; }
    if (o.isLight) o.intensity = 0;
  });
  ghost.visible = false;
  scene.add(ghost);
  placing = { part, rot: opts.rot ?? 0, props, movingId: opts.movingId ?? null, ghost, anchor: null, valid: false, grab: opts.grab ?? { dx: 0, dz: 0 }, dragY: opts.dragY ?? 0 };
  mode = 'place';
  document.body.dataset.mode = 'place';
  updateHint();
}

function defaultProps(part) {
  const m = part.model || {};
  if (m.type === 'resistor') return { resistance: m.resistance };
  if (m.type === 'pot') return { resistance: m.resistance, position: 0.5 };
  if (m.type === 'ldr') return { lux: 100 };
  if (m.type === 'ntc') return { temp: 25 };
  if (m.type === 'spdt') return { state: 0 };
  if (m.type === 'module') return behaviorDefaults(part);
  return {};
}

function updateGhost(ev) {
  setRay(ev);
  // Se intersecta a la altura por la que se cogió la pieza: así no "salta" por la perspectiva
  const hp = planeHit(placing.dragY);
  const hov = nearestHole(hp && hp.setY(0), P * 0.75);
  const h = hov && HOLE_AT.get(`${hov.gx - placing.grab.dx},${hov.gz - placing.grab.dz}`);
  const g = placing.ghost;
  if (!h) { g.visible = false; placing.anchor = null; placing.valid = false; return; }
  placing.anchor = { gx: h.gx, gz: h.gz };
  const holes = holesFor(placing.part, placing.anchor, placing.rot);
  const occ = occupancy(new Set(placing.movingId ? [placing.movingId] : []));
  placing.valid = holes.every((x) => x && !occ.has(x));
  placing.holes = holes;
  g.visible = true;
  g.position.copy(h.pos);
  g.rotation.y = -placing.rot * Math.PI / 2;
  g.traverse((o) => { if (o.material?.emissive !== undefined) { o.material.emissive.set(placing.valid ? 0x000000 : 0xff0000); o.material.emissiveIntensity = placing.valid ? 0 : 0.6; } });
  $('#hint').textContent = placing.valid
    ? `${placing.part.name}: ${placing.part.pins.map((p, i) => `${p.id}→${HOLES.get(holes[i]).label}`).join(' · ')} · R = girar`
    : 'No cabe aquí: algún pin cae fuera de la protoboard o en un agujero ocupado';
}

function commitPlacing() {
  if (!placing?.valid) return;
  const { part, rot, props, movingId, anchor, holes } = placing;
  scene.remove(placing.ghost);
  pushHistory();
  let c;
  if (movingId) {
    c = state.components.find((x) => x.id === movingId);
    Object.assign(c, { anchor, rot, holes });
    removeCompMesh(c.id);
    addCompMesh(c);
    for (const w of wiresOfComp(c.id)) { removeWireMesh(w.id); addWireMesh(w); }
  } else {
    c = { id: newId('c'), partId: part.id, anchor, rot, props: { ...props }, holes };
    state.components.push(c);
    addCompMesh(c);
  }
  placing = null;
  circuitChanged();
  setMode('select');
  setSelection([`c:${c.id}`]);
}

function clearPreview() { if (previewLine) { scene.remove(previewLine); previewLine.geometry.dispose(); previewLine = null; } }

function wireEndpointValid(ep, excludeStart = null) {
  if (!ep) return false;
  if (ep === excludeStart) return false;
  if (ep.startsWith('bb:') && occupancy().has(ep)) return false;
  return true;
}

// ---------------------------------------------------------------- eventos de ratón (estilo Tinkercad)
let down = null;           // { x, y, shift, hit }
let pressedButton = null;  // pulsador de la protoboard
let pressedBoard = null;   // botón PWR/BOOT (de una pieza o del core)
let touchingBoard = null;  // pantalla táctil bajo el ratón
let drag = null;           // arrastre de una pieza (o grupo)
let marquee = null;        // recuadro de selección
let coreDrag = null;       // arrastre de la placa principal
const simRunning = () => !!(runner || fwCtl);
// protoboard bajo un punto de la rejilla (por su huella)
function boardAtGrid(g) {
  if (!g) return null;
  const b = boardsCfg().find((x) => { const f = boardFootprint(x); return g.gx >= f.x0 + 1 && g.gx <= f.x1 - 1 && g.gz >= f.z0 + 1 && g.gz <= f.z1 - 1; });
  return b ? b.n : null;
}
// empieza a arrastrar la protoboard o el core cuando el ratón se ha movido lo bastante
function startGrabDrag(ev) {
  const gr = down.grab;
  down.grab = null;
  if (pressedBoard) { pressedBoard.c._buttons[pressedBoard.name] = false; pressedBoard = null; }
  marquee = null; marqueeEl.style.display = 'none';
  controls.enabled = false;
  if (gr.type === 'board') {
    boardDrag = { n: gr.n, start: gr.g, moved: { dx: 0, dz: 0 }, before: snapshot() };
    $('#hint').textContent = `Moviendo la protoboard ${gr.n} con todo lo que tiene pinchado (Esc cancela)`;
  } else {
    coreDrag = { start: gr.g, base: { ...(state.corePos || { dx: 0, dz: 0 }) }, before: snapshot(), moved: false, hit0: coreHitsBoards(coreFootprint()) };
    $('#hint').textContent = `Moviendo ${core.def.short}: los cables que van a sus pines la siguen (Esc cancela)`;
  }
}
function updateCoreDrag(ev) {
  const g = boardDragPoint(ev);
  if (!g) return;
  const cd = coreDrag, cur = state.corePos || { dx: 0, dz: 0 };
  const want = { dx: cd.base.dx + g.gx - cd.start.gx, dz: cd.base.dz + g.gz - cd.start.gz };
  if (want.dx === cur.dx && want.dz === cur.dz) return;
  if (!cd.hit0 && coreHitsBoards(coreFootprint(want.dx - cur.dx, want.dz - cur.dz))) { $('#hint').textContent = 'Ahí se montaría sobre una protoboard'; return; }
  state.corePos = want;
  applyCorePos();
  cd.moved = want.dx !== cd.base.dx || want.dz !== cd.base.dz;
}
function endCoreDrag(cancel = false) {
  const cd = coreDrag;
  coreDrag = null;
  controls.enabled = true;
  if (!cd) return;
  if (cancel) { state.corePos = cd.base; applyCorePos(); }
  else if (cd.moved) {
    history.undo.push(cd.before);
    if (history.undo.length > 150) history.undo.shift();
    history.redo = [];
    updateUndoButtons();
    updateHome();
  }
  updateHint();
}
window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && coreDrag) endCoreDrag(true); });

const marqueeEl = $('#marquee');

renderer.domElement.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;          // derecho/central: cámara
  if (boardDrag?.armed) {
    const g = boardDragPoint(ev);
    if (g) { boardDrag = { n: boardDrag.n, start: g, moved: { dx: 0, dz: 0 }, before: snapshot() }; controls.enabled = false; }
    return;
  }
  down = { x: ev.clientX, y: ev.clientY, shift: ev.shiftKey || ev.ctrlKey || ev.metaKey };
  if (mode !== 'select') return;
  setRay(ev);
  const wh = pickWireHandle();
  if (wh?.end) {
    const w = state.wires.find((x) => x.id === wh.wireId);
    if (w) { handleDrag = { w, end: wh.end, orig: w[wh.end], before: snapshot(), moved: false }; controls.enabled = false; return; }
  }
  if (wh) {
    const w = state.wires.find((x) => x.id === wh.wireId);
    if (w) {
      const before = snapshot();   // al historial solo si de verdad se mueve
      w.via = [...(w.via || [])];
      let idx = wh.idx;
      if (wh.insert != null) {
        const hit = planeHit(WIRE_PT_Y) || new THREE.Vector3();
        idx = wh.insert;
        w.via.splice(idx, 0, { x: hit.x, z: hit.z });
      }
      handleDrag = { w, idx, before, inserted: wh.insert != null, moved: false };
      controls.enabled = false;
      return;
    }
  }
  const o = pickObject();
  down.hit = o;
  // agarre del core (si se arrastra, se mueve la placa entera)
  if (o?.type === 'core') down.grab = { type: 'core', g: boardDragPoint(ev) };
  // Botones físicos y pantallas táctiles (en piezas o en el core). Si en vez de pulsar se
  // arrastra, el botón se suelta y se mueve la pieza o la placa.
  const boardTarget = o?.type === 'core' ? core.comp : o?.type === 'comp' ? state.components.find((x) => x.id === o.id) : null;
  const grabComp = () => { if (o?.type === 'comp') drag = { comp: boardTarget, x: ev.clientX, y: ev.clientY, grabY: Math.max(0, o.point.y), grabHole: nearestHole(new THREE.Vector3(o.point.x, 0, o.point.z), P * 3), started: false, quiet: true }; };
  if (boardTarget && o.object?.userData.boardButton) {
    (boardTarget._buttons ||= {})[o.object.userData.boardButton] = true;
    pressedBoard = { c: boardTarget, name: o.object.userData.boardButton };
    grabComp();
    return;
  }
  // pantalla táctil de la AMOLED: con la simulación en marcha se toca; parada, se arrastra
  if (boardTarget && o.object?.userData.boardScreen && simRunning()) {
    touchingBoard = boardTarget;
    touchAmoled175(boardTarget, o.uv);
    down.grab = null;
    return;
  }
  // pantalla táctil de un módulo (XPT2046): solo con la simulación en marcha; si no, se arrastra
  if (boardTarget && o.object?.userData.touchScreen && (runner || fwCtl)) {
    touchingBoard = boardTarget;
    boardTarget._touch = { x: o.uv.x, y: 1 - o.uv.y, down: true };
    down.grab = null;
    return;
  }
  if (o?.type === 'comp') {
    const c = state.components.find((x) => x.id === o.id);
    const grabY = Math.max(0, o.point.y);
    drag = { comp: c, x: ev.clientX, y: ev.clientY, grabY, grabHole: nearestHole(new THREE.Vector3(o.point.x, 0, o.point.z), P * 3), started: false };
    if (compPart(c)?.model?.type === 'button') { c.pressed = true; pressedButton = c; }
    return;
  }
  // protoboard: arrastrarla la mueve con lo que tiene pinchado (Mayús + arrastrar = recuadro)
  if (!o && !down.shift) {
    const g = boardDragPoint(ev), n = boardAtGrid(g);
    if (n) { down.grab = { type: 'board', n, g }; return; }
  }
  if (o?.type === 'core' && !down.shift) return;
  if (!o || o.type === 'core') marquee = { x0: ev.clientX, y0: ev.clientY, active: false };
});

function startDrag(ev) {
  const c = drag.comp;
  drag.started = true;
  if (pressedButton) { pressedButton.pressed = false; pressedButton = null; }
  if (pressedBoard) { pressedBoard.c._buttons[pressedBoard.name] = false; pressedBoard = null; }
  const key = `c:${c.id}`;
  if (!sel.has(key)) setSelection([key]);
  if (sel.size > 1) return startGroupDrag(ev);
  const grab = drag.grabHole ? { dx: drag.grabHole.gx - c.anchor.gx, dz: drag.grabHole.gz - c.anchor.gz } : { dx: 0, dz: 0 };
  removeCompMesh(c.id);
  selLayer.clear();
  startPlacing(compPart(c), { rot: c.rot, props: c.props, movingId: c.id, grab, dragY: drag.grabY });
  updateGhost(ev);
}

// Mover varias piezas y cables a la vez, en pasos de la rejilla
function startGroupDrag() {
  const comps = selComps(), wires = selWires();
  drag.group = {
    comps: comps.map((c) => ({ c, holes: [...c.holes], anchor: { ...c.anchor } })),
    wires: wires.map((w) => ({ w, a: w.a, b: w.b })),
    exComps: new Set(comps.map((c) => c.id)), exWires: new Set(wires.map((w) => w.id)),
    delta: { dx: 0, dz: 0 }, valid: true,
  };
}
const shiftHole = (h, d) => {
  if (!h.startsWith('bb:')) return h;
  const o = HOLES.get(h);
  return HOLE_AT.get(`${o.gx + d.dx},${o.gz + d.dz}`)?.id ?? null;
};
function updateGroupDrag(ev) {
  const G = drag.group;
  setRay(ev);
  const hp = planeHit(drag.grabY);
  const hov = nearestHole(hp && hp.setY(0), P * 0.75);
  if (!hov || !drag.grabHole) return;
  const d = { dx: hov.gx - drag.grabHole.gx, dz: hov.gz - drag.grabHole.gz };
  if (d.dx === G.delta.dx && d.dz === G.delta.dz) return;
  G.delta = d;
  const occ = occupancy(G.exComps, G.exWires);
  let valid = true;
  for (const it of G.comps) {
    const nh = it.holes.map((h) => shiftHole(h, d));
    if (nh.some((h) => !h || occ.has(h))) valid = false;
    const g = compMeshes.get(it.c.id);
    if (g) g.position.copy(HOLES.get(it.holes[0]).pos).add(new THREE.Vector3(d.dx * P, 0, d.dz * P));
  }
  for (const it of G.wires) {
    const na = shiftHole(it.a, d), nb = shiftHole(it.b, d);
    if (!na || !nb || (na.startsWith('bb:') && occ.has(na)) || (nb.startsWith('bb:') && occ.has(nb))) { valid = false; continue; }
    it.w.a = na; it.w.b = nb;
    removeWireMesh(it.w.id); addWireMesh(it.w);
  }
  G.valid = valid;
  updateSelectionVisuals();
  for (const h of selLayer.children) h.material.color.set(valid ? 0x4fc3f7 : 0xff1744);
  $('#hint').textContent = valid ? `Moviendo ${G.comps.length} piezas y ${G.wires.length} cables` : 'No cabe ahí: algún pin cae fuera o en un agujero ocupado';
}
function endGroupDrag() {
  const G = drag.group;
  const moved = G.delta.dx || G.delta.dz;
  // restaurar, y aplicar solo si es válido (así el historial guarda el estado de antes)
  for (const it of G.wires) { it.w.a = it.a; it.w.b = it.b; }
  if (moved && G.valid) {
    pushHistory();
    for (const it of G.comps) {
      it.c.holes = it.holes.map((h) => shiftHole(h, G.delta));
      it.c.anchor = { gx: it.anchor.gx + G.delta.dx, gz: it.anchor.gz + G.delta.dz };
    }
    for (const it of G.wires) {
      it.w.a = shiftHole(it.a, G.delta); it.w.b = shiftHole(it.b, G.delta);
      if (it.w.via) it.w.via = it.w.via.map((q) => ({ x: q.x + G.delta.dx * P, z: q.z + G.delta.dz * P }));
    }
  } else if (moved) toast('No cabe ahí: la selección vuelve a su sitio', 'warn');
  rebuildScene();
  updateHint();
}

window.addEventListener('pointerup', (ev) => {
  if (boardDrag?.start) { endBoardDrag(); down = null; updateHint(); return; }
  if (coreDrag) { endCoreDrag(); down = null; return; }
  if (ev.button !== 0) return;
  if (handleDrag) {
    const h = handleDrag;
    handleDrag = null; controls.enabled = true; down = null;
    if (h.moved) { history.undo.push(h.before); history.redo = []; updateUndoButtons(); if (h.end) { circuitChanged(); toast(`Cable movido a ${endpointLabel(h.w[h.end])}`); } }
    else if (h.inserted) { h.w.via.splice(h.idx, 1); if (!h.w.via.length) delete h.w.via; removeWireMesh(h.w.id); addWireMesh(h.w); }
    updateSelectionVisuals(); renderProps();
    return;
  }
  if (pressedButton) { pressedButton.pressed = false; pressedButton = null; }
  if (pressedBoard || touchingBoard) {
    if (pressedBoard) pressedBoard.c._buttons[pressedBoard.name] = false;
    if (touchingBoard?._touch) touchingBoard._touch.down = false;
    else if (touchingBoard) releaseAmoled175(touchingBoard);
    const c = (pressedBoard || { c: touchingBoard }).c;
    pressedBoard = null; touchingBoard = null; down = null;
    if (c.id !== 'core') setSelection([`c:${c.id}`]);
    return;
  }
  if (drag) {
    const d = drag;
    if (d.started && d.group) { endGroupDrag(); drag = null; down = null; return; }
    drag = null;
    if (d.started) {
      if (placing?.valid) commitPlacing();
      else { setMode('select'); toast('No cabe ahí: la pieza vuelve a su sitio', 'warn'); }
      down = null;
      return;
    }
    // clic sin arrastre: seleccionar (Mayús suma/quita) y conmutar interruptores
    if (compPart(d.comp)?.model?.type === 'spdt') { d.comp.props.state = d.comp.props.state ? 0 : 1; }
    const key = `c:${d.comp.id}`;
    if (down?.shift) toggleSelection(key); else setSelection([key]);
    down = null;
    return;
  }
  if (marquee) {
    const m = marquee;
    marquee = null;
    marqueeEl.style.display = 'none';
    if (m.active) { selectInRect(m, ev, down?.shift); down = null; return; }
  }
  if (!down || ev.target !== renderer.domElement) { down = null; return; }
  const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5;
  const dn = down;
  down = null;
  if (moved) return;
  setRay(ev);
  if (mode === 'place') return commitPlacing();
  if (mode === 'wire') {
    const ep = pickEndpoint(ev);
    if (!wireStart) {
      if (wireEndpointValid(ep)) { wireStart = ep; updateHint(); }
      else toast('Ese punto está ocupado o no es un agujero/pin');
    } else if (wireEndpointValid(ep, wireStart)) {
      pushHistory();
      const w = { id: newId('w'), a: wireStart, b: ep, color: wireColor };
      state.wires.push(w);
      addWireMesh(w);
      wireStart = null;
      clearPreview();
      circuitChanged();
      updateHint();
    }
    return;
  }
  const o = dn.hit;
  if (o?.type === 'wire') { const key = `w:${o.id}`; if (dn.shift) toggleSelection(key); else setSelection([key]); }
  else if (!dn.shift) setSelection([]);
});

function selectInRect(m, ev, additive) {
  const x0 = Math.min(m.x0, ev.clientX), x1 = Math.max(m.x0, ev.clientX);
  const y0 = Math.min(m.y0, ev.clientY), y1 = Math.max(m.y0, ev.clientY);
  const inside = (v) => { const s = toScreen(v); return !s.behind && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1; };
  const keys = [];
  for (const c of state.components) {
    const g = compMeshes.get(c.id);
    if (g && inside(new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3()))) keys.push(`c:${c.id}`);
  }
  for (const w of state.wires) {
    const mesh = wireMeshes.get(w.id);
    if (mesh && inside(mesh.userData.mid)) keys.push(`w:${w.id}`);
  }
  setSelection(keys, additive);
}

renderer.domElement.addEventListener('pointermove', (ev) => {
  if (boardDrag?.start) {
    const g = boardDragPoint(ev);
    if (!g) return;
    const want = { dx: g.gx - boardDrag.start.gx, dz: g.gz - boardDrag.start.gz };
    const ddx = want.dx - boardDrag.moved.dx, ddz = want.dz - boardDrag.moved.dz;
    if ((ddx || ddz) && moveBoard(boardDrag.n, ddx, ddz, { history: false, quiet: true })) boardDrag.moved = want;
    return;
  }
  if (coreDrag) return updateCoreDrag(ev);
  if (down?.grab && (ev.buttons & 1) && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) return startGrabDrag(ev);
  if (handleDrag?.end) {
    // extremo del cable: se engancha al agujero o pin libre más cercano
    setRay(ev);
    const h = handleDrag, other = h.end === 'a' ? h.w.b : h.w.a;
    const ep = pickEndpoint(ev);
    const ok = ep && ep !== other && (ep === h.orig || wireEndpointValid(ep));
    if (ok && ep !== h.w[h.end]) {
      h.w[h.end] = ep;
      h.moved = ep !== h.orig;
      removeWireMesh(h.w.id); addWireMesh(h.w);
      updateSelectionVisuals();
    }
    return;
  }
  if (handleDrag) {
    setRay(ev);
    const hit = planeHit(WIRE_PT_Y);
    if (!hit) return;
    // ajusta a media rejilla para que queden ordenados
    const snap = (v) => Math.round(v / (P / 2)) * (P / 2);
    handleDrag.w.via[handleDrag.idx] = { x: snap(hit.x), z: snap(hit.z) };
    handleDrag.moved = true;
    removeWireMesh(handleDrag.w.id); addWireMesh(handleDrag.w);
    updateSelectionVisuals();
    return;
  }
  if (touchingBoard) {
    setRay(ev);
    const o = pickObject();
    if (o?.object?.userData.boardScreen) touchAmoled175(touchingBoard, o.uv);
    else if (o?.object?.userData.touchScreen && touchingBoard._touch) Object.assign(touchingBoard._touch, { x: o.uv.x, y: 1 - o.uv.y });
    return;
  }
  if (marquee) {
    if (!marquee.active && Math.hypot(ev.clientX - marquee.x0, ev.clientY - marquee.y0) > 5) marquee.active = true;
    if (marquee.active) {
      const r = $('#center').getBoundingClientRect();
      Object.assign(marqueeEl.style, {
        display: 'block',
        left: `${Math.min(marquee.x0, ev.clientX) - r.left}px`, top: `${Math.min(marquee.y0, ev.clientY) - r.top}px`,
        width: `${Math.abs(ev.clientX - marquee.x0)}px`, height: `${Math.abs(ev.clientY - marquee.y0)}px`,
      });
    }
    return;
  }
  if (drag && !drag.started && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 5) return startDrag(ev);
  if (drag?.group) return updateGroupDrag(ev);
  if (mode === 'place' && placing) return updateGhost(ev);
  if (mode === 'wire') {
    setRay(ev);
    const ep = pickEndpoint(ev);
    const ok = wireEndpointValid(ep, wireStart);
    const root = showHoverNet(ep);
    if (ep) {
      marker.position.copy(endpointPos(ep)).add(new THREE.Vector3(0, 0.3, 0));
      marker.material.color.set(ok ? 0x00e676 : 0xff1744);
      marker.visible = true;
      $('#hint').textContent = `${endpointLabel(ep)}${ok ? '' : ' (ocupado)'}${state.beginner && root ? ` — ${netDescription(root)}` : ''}`;
    } else marker.visible = false;
    if (wireStart) {
      clearPreview();
      const a = endpointPos(wireStart);
      const b = ep ? endpointPos(ep) : (planeHit(0) || a);
      const geo = new THREE.BufferGeometry().setFromPoints([a.clone().setY(a.y + 1), a.clone().lerp(b, 0.5).setY(Math.max(a.y, b.y) + 8), b.clone().setY(b.y + 1)]);
      previewLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: wireColor }));
      scene.add(previewLine);
    }
  }
});

window.addEventListener('keydown', (ev) => {
  if (ev.target.closest('textarea, input, select, dialog')) return;
  const k = ev.key.toLowerCase();
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && k === 'z' && !ev.shiftKey) { ev.preventDefault(); undo(); }
  else if (mod && (k === 'y' || (k === 'z' && ev.shiftKey))) { ev.preventDefault(); redo(); }
  else if (mod && k === 'a') { ev.preventDefault(); setSelection([...state.components.map((c) => `c:${c.id}`), ...state.wires.map((w) => `w:${w.id}`)]); }
  else if (k === 'escape') { setMode('select'); setSelection([]); }
  else if (k === 'r' && mode === 'place' && placing) { placing.rot = (placing.rot + 1) % 4; placing.ghost.rotation.y = -placing.rot * Math.PI / 2; }
  else if (k === 'w' && !mod) setMode(mode === 'wire' ? 'select' : 'wire');
  else if ((k === 'delete' || k === 'backspace') && sel.size) deleteSelection();
  else if (k === 'm' && single()?.type === 'comp') moveSelected();
});

function deleteSelection() {
  if (!sel.size) return;
  pushHistory();
  for (const c of selComps()) { for (const w of wiresOfComp(c.id)) sel.add(`w:${w.id}`); removeCompMesh(c.id); }
  for (const w of selWires()) removeWireMesh(w.id);
  state.components = state.components.filter((c) => !sel.has(`c:${c.id}`));
  state.wires = state.wires.filter((w) => !sel.has(`w:${w.id}`));
  sel.clear();
  circuitChanged();
  updateSelectionVisuals();
  renderProps();
}

function moveSelected() {
  const s = single();
  const c = s && state.components.find((x) => x.id === s.id);
  if (!c) return;
  removeCompMesh(c.id);
  selLayer.clear();
  startPlacing(compPart(c), { rot: c.rot, props: c.props, movingId: c.id });
}

// ---------------------------------------------------------------- avisos
const warnings = new Map();
function addWarning(key, level, msg) {
  const w = warnings.get(key);
  if (w && w.msg === msg) { w.count++; w.time = Date.now(); renderWarnings(); return; }
  warnings.set(key, { level, msg, count: 1, time: Date.now() });
  renderWarnings();
  if (level !== 'info') toast(msg, level);
}
let warnRender = 0;
function renderWarnings() {
  if (Date.now() - warnRender < 150) { clearTimeout(renderWarnings.t); renderWarnings.t = setTimeout(renderWarnings, 160); return; }
  warnRender = Date.now();
  const list = [...warnings.values()].sort((a, b) => b.time - a.time);
  $('#warnList').innerHTML = list.map((w) => `<li class="${w.level}"><span>${esc(w.msg)}</span>${w.count > 1 ? `<b>×${w.count}</b>` : ''}</li>`).join('') || '<li class="info">Sin avisos</li>';
  const n = list.filter((w) => w.level !== 'info').length;
  $('#warnBadge').textContent = n || '';
}
function toast(msg, level = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${level}`;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 5000);
}

// ---------------------------------------------------------------- límites de la ficha
const mA = (a) => `${(a * 1000).toFixed(1)} mA`;
function formatFarads(f) {
  if (f >= 1e-6) return `${+(f * 1e6).toFixed(2)} µF`;
  if (f >= 1e-9) return `${+(f * 1e9).toFixed(2)} nF`;
  return `${+(f * 1e12).toFixed(1)} pF`;
}
const SUPPLY_PIN = /^(VCC|VDD|VIN|VBUS|\+VS|V\+|3\.3V|\+5V|\+)$/i;
const GROUND_PIN = /^(GND\d*|VSS|-)$/i;
function checkLimits(res, pinStates) {
  for (const c of state.components) {
    if (c.burned) continue;
    const part = compPart(c), m = part?.model || {}, lim = part?.limits || {};
    if (!part || !c._v) continue;
    const where = `${part.name} (${c.holes.map((h) => HOLES.get(h).label).join('-')})`;
    const burn = (msg) => { c.burned = true; addWarning(`burn-${c.id}`, 'error', msg); };
    switch (m.type) {
      case 'led': case 'diode': {
        const imax = (lim.if_max_mA || 30) / 1000;
        if (c._current > imax * 2) burn(`💥 ${where} se ha QUEMADO: ${mA(c._current)} (máximo de la ficha ${lim.if_max_mA} mA). ¿Falta la resistencia limitadora?`);
        else if (c._current > imax) addWarning(`over-${c.id}`, 'warn', `${where}: ${mA(c._current)} supera el máximo de ${lim.if_max_mA} mA. Su vida útil se reduce mucho.`);
        if (lim.vr_max && c._vr > lim.vr_max) addWarning(`vr-${c.id}`, 'warn', `${where}: tensión inversa ${c._vr.toFixed(2)} V > ${lim.vr_max} V máx. ¿Está al revés?`);
        break;
      }
      case 'zener': {
        const imax = (lim.if_max_mA || 100) / 1000, i = Math.abs(c._current);
        if (i > imax * 2) burn(`💥 ${where} se ha QUEMADO: ${mA(i)} (Izm ${lim.if_max_mA} mA). Falta resistencia en serie.`);
        else if (i > imax) addWarning(`over-${c.id}`, 'warn', `${where}: ${mA(i)} supera Izm = ${lim.if_max_mA} mA.`);
        break;
      }
      case 'leds': {
        const imax = (lim.if_max_mA || 30) / 1000;
        const worst = Math.max(0, ...(c._jI || []));
        if (worst > imax * 2) burn(`💥 ${where}: un LED interno se ha QUEMADO con ${mA(worst)} (máximo ${lim.if_max_mA} mA). Pon una resistencia en cada segmento/color.`);
        else if (worst > imax) addWarning(`over-${c.id}`, 'warn', `${where}: ${mA(worst)} en un LED interno (máximo ${lim.if_max_mA} mA).`);
        break;
      }
      case 'resistor': case 'pot': case 'ldr': case 'ntc': {
        const pmax = lim.power_W || 0.25;
        if (c._power > pmax * 2.5) burn(`🔥 ${where} se ha quemado: disipa ${c._power.toFixed(2)} W y su potencia nominal es ${pmax} W.`);
        else if (c._power > pmax) addWarning(`hot-${c.id}`, 'warn', `${where} se calienta: ${c._power.toFixed(2)} W > ${pmax} W nominales.`);
        if (part.params?.sound === 'active') buzzer(c.id, c._current > 0.01);
        else if (part.params?.kind === 'buzzer') {
          // pasivo: suena a la frecuencia con la que lo excitan (tone, PWM)
          // También vale una señal que llega desde un 555 o pasando por un LM386, resistencias
          // y condensadores (en ese caso la corriente continua es 0: el condensador la bloquea)
          const sig = modCtx.signal(c, '+') || modCtx.signal(c, '-');
          let f = sig?.freq || 0;
          let on = c._current > 0.002 && sig && sig.duty > 0.05 && sig.duty < 0.95 && f >= 20 && f <= 20000;
          if (!on) {
            const ni = (id) => c._nodes?.[c.part.pins.findIndex((p) => p.id === id)];
            const src = audioSourceAt(ni('+')) || audioSourceAt(ni('-'));
            if (src && src.via !== 'pin' && src.freq >= 20 && src.freq <= 20000) { on = true; f = src.freq; }
            else if (src && c._current > 0.002) { on = true; f = src.freq; }
          }
          buzzer(c.id, on, f);
        }
        break;
      }
      case 'module': {
        const beh = behaviorOf(part);
        const st = c._bs || {};
        beh?.check?.(c, (msg, level = 'warn') => addWarning(`mod-${c.id}-${msg.slice(0, 24)}`, level, `${where}: ${msg}`), c._vOf || (() => 0), st, modCtx);
        if (part.model.behavior === 'relay' && part.limits?.contact_A && st.ic != null) {
          const ic = st.ic;
          if (ic > part.limits.contact_A) addWarning(`over-${c.id}`, 'warn', `${where}: ${ic.toFixed(1)} A por los contactos (máximo ${part.limits.contact_A} A).`);
        }
        if (part.model.behavior === 'reg' && c._power > (part.limits?.power_free_W ?? 1) * 6) burn(`🔥 ${where} se ha roto: ${c._power.toFixed(1)} W.`);
        break;
      }
      case 'capacitor': {
        const v = c._vcap ?? 0, vmax = lim.v_max || 16;
        if (Math.abs(v) > vmax * 1.5) burn(`💥 ${where} ha REVENTADO: ${Math.abs(v).toFixed(1)} V con un máximo de ${vmax} V.`);
        else if (Math.abs(v) > vmax) addWarning(`ov-${c.id}`, 'warn', `${where}: ${Math.abs(v).toFixed(1)} V supera su tensión máxima de ${vmax} V.`);
        if (m.polarized && v < -3) burn(`💥 ${where} ha REVENTADO: electrolítico con la polaridad invertida (${v.toFixed(1)} V).`);
        else if (m.polarized && v < -0.5) addWarning(`pol-${c.id}`, 'warn', `${where}: polaridad invertida (${v.toFixed(2)} V). El + debe ir a la tensión más alta.`);
        break;
      }
      case 'battery': {
        const imax = (lim.i_max_mA || 1000) / 1000;
        if (c._current > imax * 10) addWarning(`bat-${c.id}`, 'error', `⚡ ${where} en cortocircuito: ${mA(c._current)}. Se calienta y se agota en minutos.`);
        else if (c._current > imax) addWarning(`bat-${c.id}`, 'warn', `${where}: ${mA(c._current)} supera los ${lim.i_max_mA} mA recomendados; la tensión cae y se agota rápido.`);
        break;
      }
      case 'bjt': case 'mosfet': {
        const bjt = m.type === 'bjt';
        const imaxmA = bjt ? lim.ic_max_mA : lim.id_max_mA;
        const i = Math.abs(bjt ? c._ic ?? 0 : c._id ?? 0);
        const v = Math.abs(bjt ? c._vce ?? 0 : c._vds ?? 0);
        const vmax = bjt ? lim.vceo_max : lim.vds_max;
        const name = bjt ? 'colector' : 'drenador';
        // potencia: los TO-220 sin disipador aguantan unos 2 W
        const pfree = lim.power_free_W, pmax = pfree ?? lim.power_W;
        if (imaxmA && i * 1000 > imaxmA * 2) { burn(`💥 ${where} se ha QUEMADO: ${mA(i)} por el ${name} (máximo ${imaxmA} mA).`); break; }
        if (vmax && v > vmax * 1.3) { burn(`💥 ${where} se ha roto por tensión: ${v.toFixed(1)} V entre ${bjt ? 'colector y emisor' : 'drenador y fuente'} (máximo ${vmax} V).`); break; }
        if (!bjt && lim.vgs_max && Math.abs(c._vgs ?? 0) > lim.vgs_max) { burn(`💥 ${where}: la puerta se ha perforado con ${Math.abs(c._vgs).toFixed(1)} V (Vgs máx. ±${lim.vgs_max} V).`); break; }
        if (pmax && c._power > pmax * 3) { burn(`🔥 ${where} se ha quemado: disipa ${c._power.toFixed(2)} W${pfree ? ' sin disipador (unos ' + pfree + ' W como mucho)' : ` (máximo ${pmax} W)`}.`); break; }
        if (pmax && c._power > pmax) addWarning(`hot-${c.id}`, 'warn', `${where} se calienta: ${c._power.toFixed(2)} W${pfree ? `. Sin disipador aguanta unos ${pfree} W; con disipador, hasta ${lim.power_W} W` : ` > ${pmax} W`}.`);
        if (imaxmA && i * 1000 > imaxmA) addWarning(`over-${c.id}`, 'warn', `${where}: ${mA(i)} supera los ${imaxmA} mA de la ficha.`);
        if (vmax && v > vmax) addWarning(`ov-${c.id}`, 'warn', `${where}: ${v.toFixed(1)} V supera los ${vmax} V máximos.`);
        // consejos típicos
        if (bjt && c._region === 'activa' && i > 0.05) addWarning(`lin-${c.id}`, 'warn', `${where} conduce ${mA(i)} sin saturar (Vce = ${Math.abs(c._vce).toFixed(2)} V): disipa ${c._power.toFixed(2)} W. Para conmutar, baja la resistencia de base (Ib ≈ Ic/10).`);
        if (!bjt && c._region === 'saturacion' && i > 0.05) addWarning(`lin-${c.id}`, 'warn', `${where} no está del todo encendido (Vgs = ${Math.abs(c._vgs).toFixed(2)} V, Vds = ${Math.abs(c._vds).toFixed(2)} V): disipa ${c._power.toFixed(2)} W. Necesita más tensión de puerta o un MOSFET de nivel lógico.`);
        break;
      }
      case 'button': case 'spdt':
        if (lim.i_max_mA && c._current * 1000 > lim.i_max_mA) addWarning(`sw-${c.id}`, 'warn', `${where}: ${mA(c._current)} a través del contacto (máx. ${lim.i_max_mA} mA).`);
        break;
      case 'generic': {
        // Tensión de alimentación de módulos, CI y placas según su ficha
        const gi = part.pins.findIndex((p) => GROUND_PIN.test(p.id));
        if (gi < 0) break;
        const vmax = lim.vcc_max ?? lim.vbus_max, vmin = lim.vcc_min ?? lim.vbus_min;
        const si = part.pins.findIndex((p) => SUPPLY_PIN.test(p.id));
        if (vmax && si >= 0) {
          const vcc = c._v[si] - c._v[gi];
          if (vcc > vmax * 1.1) { burn(`💥 ${where} DAÑADO: alimentado a ${vcc.toFixed(2)} V y su máximo es ${vmax} V.`); break; }
          if (vcc > 0.5 && vmin && vcc < vmin * 0.95 && !(m.sources && c.props?.usb !== false)) addWarning(`uv-${c.id}`, 'warn', `${where}: ${vcc.toFixed(2)} V es poca tensión (mínimo ${vmin} V); no funcionará bien.`);
          else if (vcc < -0.5) addWarning(`rev-${c.id}`, 'error', `${where}: ¡alimentación invertida! (${vcc.toFixed(2)} V)`);
        }
        // E/S de 3,3 V que no toleran 5 V (ESP32, módulos de 3,3 V), en pines y en pads
        if (lim.io_vmax) {
          const ios = [...part.pins.map((pin, i) => [pin, c._v[i]]), ...(part.pads || []).map((pd) => [pd, c._padV?.[pd.id] ?? 0])];
          for (const [pin, vAbs] of ios) {
            if (pin.type !== 'io' || c.burned) continue;
            const v = vAbs - c._v[gi];
            if (v > lim.io_vmax + 1) burn(`💥 ${where}: ${pin.id} ha recibido ${v.toFixed(2)} V y solo admite ${lim.io_vmax} V. Usa un divisor de tensión o un adaptador de nivel.`);
            else if (v > lim.io_vmax) addWarning(`io-${c.id}-${pin.id}`, 'warn', `${where}: ${pin.id} a ${v.toFixed(2)} V, por encima de ${lim.io_vmax} V.`);
          }
        }
        // Conector de batería LiPo (1 celda): 3,0-4,2 V
        if (c._padV && 'BAT+' in c._padV) {
          const vb = c._padV['BAT+'] - c._v[gi];
          c._vbat = vb;
          if (vb < -0.3) burn(`💥 ${where}: batería conectada AL REVÉS en el JST BAT (${vb.toFixed(2)} V).`);
          else if (vb > 4.4) addWarning(`bat-${c.id}`, 'warn', `${where}: ${vb.toFixed(2)} V en BAT. Es para una LiPo de 1 celda (máx. 4,2 V).`);
        }
        break;
      }
      default: break;
    }
  }
  checkCoreLimits(res, pinStates);
}

// Corriente que entraría por el diodo de protección de un pin con sobretensión
const injCache = new Map();
function injectionCurrent(pin, v, pinStates) {
  const c0 = injCache.get(pin);
  if (c0 && Math.abs(c0.v - v) < 0.05 && c0.topo === net) return c0.i;
  const comps = state.components.filter((c) => c.part);
  const pw = { off: power.off, usb: state.coreProps.usb !== false, benchV: state.coreProps.benchV ?? 5, benchI: state.coreProps.benchI ?? 1, cc: power.cc };
  // fotografía de las medidas para no estropear las de este fotograma
  const keep = comps.map((c) => [c._v, c._current, c._jI, c._power]);
  const r = solve(net, comps, { ...pinStates, [pin]: { mode: 'out', v: core.def.ioVmax + 0.3, duty: 1 } }, pw);
  comps.forEach((c, k) => { [c._v, c._current, c._jI, c._power] = keep[k]; });
  const i = Math.abs(r.srcCurrent[pin] ?? 0);
  injCache.set(pin, { v, i, topo: net });
  return i;
}

// Límites del core: corriente por pin, sobretensión en GPIO de 3,3 V, protección de la alimentación
function checkCoreLimits(res, pinStates) {
  const def = core.def;
  for (const [pin, st] of Object.entries(pinStates)) {
    if (st.mode !== 'out') continue;
    const i = Math.abs(res.srcCurrent[pin] ?? 0);
    if (i > def.pinImaxAbs * 2) {
      damagedPins.add(pin);
      addWarning(`pin-${pin}`, 'error', `💥 Pin ${pin} DAÑADO: ${mA(i)} (máximo absoluto ${def.pinImaxAbs * 1000} mA del ${def.mcu.split(' ·')[0]}). Ese pin deja de funcionar hasta que reinicies la placa.`);
    } else if (i > def.pinImaxAbs) addWarning(`pinw-${pin}`, 'warn', `Pin ${pin}: ${mA(i)} supera los ${def.pinImaxAbs * 1000} mA máximos (recomendado ≤ ${def.pinImaxRec * 1000} mA).`);
  }
  if (def.ioVmax) {
    for (const p of core.pins.values()) {
      if (p.kind !== 'io' || damagedPins.has(p.pin)) continue;
      const v = res.pinVolt(p.pin);
      if (v > def.ioVmax + 0.4) {
        // El diodo de protección del pin fija la tensión y deja pasar corriente: lo que
        // rompe el GPIO es esa corriente. Se calcula fijando el pin a VDD+0,3 V.
        const inj = injectionCurrent(p.pin, v, pinStates);
        if (inj < 0.001) {
          addWarning(`gpiow-${p.pin}`, 'warn', `${def.short}: ${p.label} ve ${v.toFixed(2)} V a través de una resistencia alta (${mA(inj)} por el diodo de protección). Aguanta, pero no es buena práctica: usa un divisor o un adaptador de nivel.`);
          continue;
        }
        if (inj < 0.005) {
          addWarning(`gpiow-${p.pin}`, 'warn', `${def.short}: ${p.label} recibe ${v.toFixed(2)} V; entran ${mA(inj)} por el diodo de protección. Al límite: pon una resistencia mayor o un divisor.`);
          continue;
        }
        damagedPins.add(p.pin);
        addWarning(`gpio-${p.pin}`, 'error', `💥 ${def.short}: el pin ${p.label} ha recibido ${v.toFixed(2)} V (entran ${mA(inj)} por el diodo de protección) y sus E/S admiten como mucho ${def.ioVmax} V. Ese GPIO queda DAÑADO. Usa un divisor o un adaptador de nivel.`);
      } else if (v < -0.5) {
        damagedPins.add(p.pin);
        addWarning(`gpio-${p.pin}`, 'error', `💥 ${def.short}: tensión negativa (${v.toFixed(2)} V) en ${p.label}. GPIO DAÑADO.`);
      }
    }
  }
  for (const s of def.sources) {
    const i = res.srcCurrent[s.tag] ?? 0;
    if (s.trip && i > s.trip) {
      power.off = true;
      addWarning(`trip-${s.tag}`, 'error', `⚡ ${def.short}: ${i.toFixed(2)} A en ${s.label}: ¡cortocircuito o sobrecarga! ${s.tripMsg}.`);
      stopSim(true);
    } else if (s.warn && i > s.warn) addWarning(`srcw-${s.tag}`, 'warn', `${def.short}: ${s.label} entrega ${mA(i)}: ${s.warnMsg}.`);
    if (s.bench) {
      const vset = state.coreProps.benchV ?? 5, ilim = state.coreProps.benchI ?? 1;
      const vout = res.netVolt(s.net);
      if (!power.cc && i > ilim) { power.cc = true; core.cc = true; addWarning('bench-cc', 'info', `Fuente en modo CC: limita a ${ilim} A.`); }
      else if (power.cc && vout > vset) { power.cc = false; core.cc = false; }
    }
  }
}


// ---------------------------------------------------------------- modo principiante: señalización de conexiones
// En cada agujero libre de la protoboard que esté conectado a algo se dibuja un símbolo:
// "+" (positivo), "−" (masa) o un punto de color con el nombre de la señal (RXD, D13, SDA, pata de una pieza).
const guideLayer = new THREE.Group(); scene.add(guideLayer);
const hoverLayer = new THREE.Group(); scene.add(hoverLayer);
const GUIDE_COLORS = { pos: 0xe53935, v33: 0xff9800, neg: 0x1e88e5, sig: 0x8e24aa, part: 0x2e7d32 };
const SIG_PALETTE = [0x8e24aa, 0x00897b, 0x6d4c41, 0xc2185b, 0x5e35b1, 0x00838f, 0x9e9d24, 0xef6c00];
const glyphTex = {};
function glyphTexture(kind) {
  if (glyphTex[kind]) return glyphTex[kind];
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.strokeStyle = '#ffffff'; g.lineCap = 'round';
  if (kind === 'ring') { g.lineWidth = 7; g.beginPath(); g.arc(32, 32, 24, 0, Math.PI * 2); g.stroke(); }
  else {
    g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.globalAlpha = 0.9; g.fill(); g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-out'; g.lineWidth = 9;
    if (kind === 'plus' || kind === 'minus') { g.beginPath(); g.moveTo(16, 32); g.lineTo(48, 32); g.stroke(); }
    if (kind === 'plus') { g.beginPath(); g.moveTo(32, 16); g.lineTo(32, 48); g.stroke(); }
    if (kind === 'dot') { g.beginPath(); g.arc(32, 32, 9, 0, Math.PI * 2); g.fill(); }
  }
  return (glyphTex[kind] = new THREE.CanvasTexture(c));
}
function glyphMesh(kind, count, size = 1.7) {
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: glyphTexture(kind), transparent: true, depthWrite: false, toneMapped: false }), Math.max(1, count));
  m.count = 0;
  m.renderOrder = 5;
  return m;
}
function labelSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 192; c.height = 56;
  const g = c.getContext('2d');
  g.fillStyle = `#${color.toString(16).padStart(6, '0')}e6`;
  g.beginPath(); g.roundRect(2, 2, 188, 52, 14); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 30px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text.length > 11 ? `${text.slice(0, 10)}…` : text, 96, 29);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  sp.scale.set(6.6, 1.95, 1);
  sp.renderOrder = 6;
  return sp;
}
const shortPart = (part) => part.params?.label || part.name.replace(/^(Resistencia|Condensador|Diodo|Transistor|Sensor de|Sensor|Módulo|Pantalla)\s+/i, '').split(/[\s(]/)[0].slice(0, 8);

// Qué hay en cada red: devuelve Map(raíz -> {type, text, color, members[]})
let guideNets = new Map();
function classifyNets() {
  const info = new Map();
  const get = (root) => { if (!info.has(root)) info.set(root, { members: [], power: [], ios: [], wires: 0 }); return info.get(root); };
  for (const p of core.pins.values()) {
    const it = get(net.uf.find(p.net));
    if (p.kind === 'power') it.power.push({ text: p.pin, src: `${core.def.short} ${p.label}` });
    else if (p.kind === 'io') it.ios.push({ text: p.label.replace(/\s*\(.*\)/, ''), src: `${core.def.short} ${p.label}` });
    it.members.push(`${core.def.short} ${p.label}`);
  }
  for (const c of state.components) {
    const part = c.part || compPart(c);
    if (!part) continue;
    part.pins.forEach((pin, i) => {
      const it = get(net.netKeyOf(c.holes[i]));
      it.members.push(`${part.name} · ${pin.id}`);
      if (part.model?.type === 'battery') {
        if (i === 0) it.power.push({ text: `${part.model.v}V`, src: part.name });
        else it.batNeg = true;
      }
      it.partPin ||= { text: `${shortPart(part)}·${pin.id}`, src: part.name };
    });
    for (const pd of part.pads || []) {
      const it = get(net.uf.find(endpointNet(`pad:${c.id}:${pd.id}`)));
      it.members.push(`${part.name} · ${pd.id}`);
      if (pd.type === 'io') it.ios.push({ text: pd.id, src: part.name });
      if (pd.id === 'BAT+') it.power.push({ text: 'BAT+', src: part.name });
    }
  }
  for (const w of state.wires) { get(net.netKeyOf(w.a)).wires++; }
  const out = new Map();
  let sigIdx = 0;
  for (const [root, it] of info) {
    let type, text;
    if (root === net.gndKey) { type = 'neg'; text = 'GND'; }
    else if (it.power.length) { const pw = it.power[0].text; type = /3V3|3\.3/.test(pw) ? 'v33' : 'pos'; text = pw; }
    else if (it.batNeg) { type = 'neg'; text = 'BAT−'; }
    else if (it.ios.length) { type = 'sig'; text = it.ios.map((x) => x.text).slice(0, 2).join('/'); }
    else if (it.partPin) { type = 'part'; text = it.partPin.text; }
    else continue;
    const color = type === 'sig' ? SIG_PALETTE[sigIdx++ % SIG_PALETTE.length] : GUIDE_COLORS[type];
    out.set(root, { type, text, color, members: it.members });
  }
  return out;
}

function buildGuide() {
  guideLayer.clear();
  if (!state.beginner || !net) { guideNets = new Map(); return; }
  guideNets = classifyNets();
  const occ = occupancy();
  const byKind = { plus: [], minus: [], dot: [] };
  const stripLabel = new Map(); // strip -> {holes, info}
  for (const h of HOLES.values()) {
    const root = net.uf.find(h.strip);
    const gi = guideNets.get(root);
    if (!gi) continue;
    // solo se señalizan las redes que llegan a la protoboard a través de algo conectado
    if (!(stripLabel.has(h.strip))) stripLabel.set(h.strip, { holes: [], gi, used: false });
    const sl = stripLabel.get(h.strip);
    if (occ.has(h.id)) { sl.used = true; continue; }
    sl.holes.push(h);
  }
  for (const [strip, sl] of stripLabel) {
    if (!sl.used && !sl.holes.length) continue;
    // una tira sin nada pinchado pero unida por cable a otra tira cuenta como "usada" (el cable ocupa un agujero)
    if (!sl.used) continue;
    const kind = sl.gi.type === 'pos' || sl.gi.type === 'v33' ? 'plus' : sl.gi.type === 'neg' ? 'minus' : 'dot';
    for (const h of sl.holes) byKind[kind].push({ h, color: sl.gi.color });
    // etiqueta: en los raíles cada 10 columnas; en las columnas, sobre la tira
    const hs = sl.holes;
    if (!hs.length) continue;
    const spots = strip.startsWith('rail_') ? hs.filter((h, i) => i === 0 || h.col % 10 === 1) : [hs[Math.floor(hs.length / 2)]];
    for (const h of spots) {
      const sp = labelSprite(sl.gi.type === 'neg' ? `− ${sl.gi.text}` : sl.gi.type === 'pos' || sl.gi.type === 'v33' ? `+ ${sl.gi.text}` : sl.gi.text, sl.gi.color);
      sp.position.copy(h.pos).add(new THREE.Vector3(0, strip.startsWith('rail_') ? 2.2 : 4.5, 0));
      guideLayer.add(sp);
    }
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), one = new THREE.Vector3(1, 1, 1);
  for (const [kind, list] of Object.entries(byKind)) {
    if (!list.length) continue;
    const im = glyphMesh(kind, list.length);
    list.forEach(({ h, color }, i) => {
      m4.compose(h.pos.clone().setY(0.12), q, one);
      im.setMatrixAt(i, m4);
      im.setColorAt(i, new THREE.Color(color));
    });
    im.count = list.length;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    guideLayer.add(im);
  }
  beginnerChecks();
}

// Al pasar con un cable por un agujero o pin: se iluminan todos los puntos donde quedaría conectado
let hoverRoot = null;
function showHoverNet(ep) {
  const root = ep && net ? net.netKeyOf(ep) : null;
  if (root === hoverRoot) return root;
  hoverRoot = root;
  hoverLayer.clear();
  if (!root || !state.beginner) return root;
  const holes = [...HOLES.values()].filter((h) => net.uf.find(h.strip) === root);
  const im = glyphMesh('ring', holes.length, 2.3);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2), one = new THREE.Vector3(1, 1, 1);
  holes.forEach((h, i) => { m4.compose(h.pos.clone().setY(0.2), q, one); im.setMatrixAt(i, m4); im.setColorAt(i, new THREE.Color(0x00e676)); });
  im.count = holes.length;
  if (holes.length) hoverLayer.add(im);
  return root;
}
function netDescription(root) {
  const gi = guideNets.get(root);
  if (!gi) return 'sin conectar todavía';
  const who = [...new Set(gi.members)].slice(0, 4).join(', ');
  const kind = gi.type === 'neg' ? 'masa (−)' : gi.type === 'pos' || gi.type === 'v33' ? `positivo (+${gi.text})` : `señal ${gi.text}`;
  return `${kind} · conectado a: ${who}${gi.members.length > 4 ? '…' : ''}`;
}

// Errores típicos de principiante
function beginnerChecks() {
  if (!state.beginner) return;
  for (const c of state.components) {
    const part = c.part || compPart(c);
    if (!part) continue;
    // la tira física del agujero (un cable puesto a propósito entre dos patas no cuenta)
    const roots = c.holes.map((h) => HOLES.get(h)?.strip ?? net.netKeyOf(h));
    const t = part.model?.type;
    const internal = t === 'button' ? [[0, 2], [1, 3]] : (part.model?.links || []);
    const linked = (i, j) => internal.some(([a, b]) => (a === i && b === j) || (a === j && b === i));
    for (let i = 0; i < roots.length; i++) for (let j = i + 1; j < roots.length; j++) {
      if (roots[i] === roots[j] && !linked(i, j)) {
        addWarning(`same-${c.id}`, 'warn', `💡 ${part.name}: las patas ${part.pins[i].id} y ${part.pins[j].id} están en la misma tira conectada (${HOLES.get(c.holes[i]).label} y ${HOLES.get(c.holes[j]).label}), así que la pieza queda puenteada. Gírala (R) o ponla cruzando el canal central.`);
        i = roots.length; break;
      }
    }
    if (t === 'led') {
      const a = guideNets.get(roots[0]), k = guideNets.get(roots[1]);
      if ((a && a.type === 'neg') || (k && (k.type === 'pos' || k.type === 'v33')))
        addWarning(`ledpol-${c.id}`, 'warn', `💡 ${part.name} parece estar al revés: la pata larga (ánodo, A) va hacia el + y la del lado plano (cátodo, K) hacia GND.`);
    }
    if (t === 'capacitor' && part.model.polarized) {
      const a = guideNets.get(roots[0]), k = guideNets.get(roots[1]);
      if ((a && a.type === 'neg') || (k && (k.type === 'pos' || k.type === 'v33')))
        addWarning(`cappol-${c.id}`, 'warn', `💡 ${part.name}: el + (pata larga) debe ir a la tensión más alta y la franja blanca (−) a GND.`);
    }
  }
}

// ---------------------------------------------------------------- panel «Base del proyecto»
function renderBasePanel() {
  const sc = $('#baseCore');
  if (!sc) return;
  sc.innerHTML = CORE_ORDER.map((id) => `<option value="${id}"${id === state.core ? ' selected' : ''}>${esc(CORES[id].name)}</option>`).join('');
  const preset = bbPresetOf(state.board);
  $('#baseBB').innerHTML = [...Object.entries(BB_PRESETS).map(([k, v]) => `<option value="${k}"${k === preset ? ' selected' : ''}>${esc(v.label)}</option>`),
    `<option value="custom"${preset === 'custom' ? ' selected' : ''}>Personalizada…</option>`].join('');
  $('#baseCustom').hidden = preset !== 'custom';
  $('#baseCols').value = state.board.cols;
  $('#baseRails').checked = state.board.rails;
  $('#baseBeginner').checked = state.beginner;
  const list = normalizeBoards(state.board.boards, state.board.rails);
  $('#baseBoards').innerHTML = `<div class="muted small">Protoboards</div>` + list.map((b) => `<div class="bbrow" data-bn="${b.n}"><b title="${b.rot ? 'Girada 90°' : ''}">${b.n}${b.rot ? '↻' : ''}</b><span style="flex:1"></span>` +
    `<button data-bbm="-1,0" title="Una columna a la izquierda (Mayús: 5)">◀</button><button data-bbm="1,0" title="Una columna a la derecha (Mayús: 5)">▶</button><button data-bbm="0,-1" title="Una fila arriba (Mayús: 5)">▲</button><button data-bbm="0,1" title="Una fila abajo (Mayús: 5)">▼</button>` +
    `<button data-bbdrag title="Arrastrar con el ratón">✥</button><button data-bbrot title="Girar 90° (tiene que estar vacía)">⟳</button>${b.n > 1 ? '<button data-bbdel title="Quitar esta protoboard">✕</button>' : ''}</div>`).join('') +
    `<button id="bbAdd"${list.length >= MAX_BOARDS ? ' disabled' : ''}>＋ Añadir protoboard</button>`;
  $('#baseInfo').textContent = `${list.length > 1 ? `${list.length} protoboards de ` : ''}${state.board.cols} columnas · ${HOLES.size} agujeros${state.board.rails ? ' · con raíles + / −' : ' · sin raíles'}`;
}
$('#baseCore').onchange = (e) => changeCore(e.target.value);
$('#baseBB').onchange = (e) => {
  const v = e.target.value;
  if (v === 'custom') { $('#baseCustom').hidden = false; return; }
  if (!setBreadboard({ ...BB_PRESETS[v], boards: state.board.boards || 1 }, { ask: true })) renderBasePanel();
};
const applyCustom = () => { if (!setBreadboard({ cols: Number($('#baseCols').value) || 30, rails: $('#baseRails').checked, boards: state.board.boards || 1 }, { ask: true })) renderBasePanel(); };
$('#baseCols').onchange = applyCustom;
$('#baseBoards').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.id === 'bbAdd') { addBoard(); return; }
  const n = Number(btn.closest('[data-bn]')?.dataset.bn);
  if (btn.dataset.bbm) { const [dx, dz] = btn.dataset.bbm.split(',').map(Number); const k = e.shiftKey ? 5 : 1; moveBoard(n, dx * k, dz * k); }
  else if ('bbdrag' in btn.dataset) armBoardDrag(n);
  else if ('bbrot' in btn.dataset) rotateBoard(n);
  else if ('bbdel' in btn.dataset) removeBoard(n);
});
$('#baseRails').onchange = applyCustom;
$('#baseBeginner').onchange = (e) => {
  state.beginner = e.target.checked;
  guideDirty = true;
  hoverLayer.clear(); hoverRoot = null;
  if (!state.beginner) for (const k of [...warnings.keys()]) if (/^(same|ledpol|cappol)-/.test(k)) warnings.delete(k);
  renderWarnings();
  toast(state.beginner ? 'Modo principiante activado: + positivo, − masa y señales con su nombre' : 'Modo principiante desactivado');
};

// ---------------------------------------------------------------- sonido (zumbador activo)
let audioCtx = null;
const buzzers = new Map();
function buzzer(id, on, freq = 2300) {
  const cur = buzzers.get(id);
  if (on && !cur) {
    try {
      audioCtx ||= new AudioContext();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = freq; g.gain.value = 0.04;
      o.connect(g).connect(audioCtx.destination);
      o.start();
      buzzers.set(id, o);
    } catch { /* sin audio */ }
  } else if (on && cur) {
    if (Math.abs(cur.frequency.value - freq) > 0.5) cur.frequency.setValueAtTime(freq, audioCtx.currentTime);
  } else if (!on && cur) { cur.stop(); buzzers.delete(id); }
}
// clic corto de un relé
function relayClick() {
  try {
    audioCtx ||= new AudioContext();
    const n = audioCtx.sampleRate * 0.012;
    const buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n / 5)) * 0.5;
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    src.start();
  } catch { /* sin audio */ }
}

// Sensores que hablan con el micro por tiempos (HC-SR04, DHT, teclado): se emulan junto
// al micro (mcudev.js). Aquí se averigua a qué pin del micro va cada señal.
let mcuDevKey = '';
function corePinVia(c, pinId) {
  const i = c.part.pins.findIndex((p) => p.id === pinId);
  if (i < 0 || !c._nodes) return null;
  const node = c._nodes[i];
  if (nodeCorePin.has(node)) return nodeCorePin.get(node);
  // a través de una resistencia en serie (p. ej. el divisor del ECHO o la de protección)
  for (const r of state.components) {
    if (r.burned || r.part?.model?.type !== 'resistor' || !r._nodes) continue;
    const R = r.props?.resistance ?? r.part.model.resistance;
    if (R > 22000) continue;
    const k = r._nodes.indexOf(node);
    if (k < 0) continue;
    const other = r._nodes[1 - k];
    if (nodeCorePin.has(other)) return nodeCorePin.get(other);
  }
  return null;
}
// RC522: la memoria de la tarjeta que está sobre el lector vive en su ranura. Se carga de las
// Propiedades (una por tarjeta, en base64) y se guarda en ellas cuando el micro escribe un bloque.
const b64 = (u8) => { let t = ''; for (const b of u8) t += String.fromCharCode(b); return btoa(t); };
const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
function syncRfidCard(c, buf) {
  const hdr = new Int32Array(buf.buffer, buf.byteOffset, 16), data = new Uint8Array(buf.buffer, buf.byteOffset + 64, 1024);
  const card = RC522_CARDS.find(([k]) => k === (c.props.card || 'none'));
  const ck = card?.[2] ? card[0] : 'none';
  const gen = c.props.rfidGen || 0;
  if (hdr[2] !== 1 || c._rfidCard !== ck || c._rfidGen !== gen) {
    const saved = c.props.rfidMem?.[ck];
    data.set(saved ? unb64(saved) : card?.[2] ? rc522DefaultMem(card[2], rc522Keys(card[3])) : new Uint8Array(1024));
    Atomics.store(hdr, 1, 0);
    Atomics.add(hdr, 0, 1);
    hdr[2] = 1;
    c._rfidCard = ck; c._rfidGen = gen; c._rfidW = 0;
  } else if (Atomics.load(hdr, 1) !== c._rfidW) {
    c._rfidW = Atomics.load(hdr, 1);
    if (ck !== 'none') c.props.rfidMem = { ...(c.props.rfidMem || {}), [ck]: b64(data) };
  }
}
function syncMcuDevices() {
  const target = runner || (fwCtl && (core.def.emulation === 'wasm-gpio' || core.def.emulation === 'wasm') ? fwCtl : null);
  if (!target) {
    if (mcuDevKey) for (const c of state.components) if (c._bs) { c._bs.mcu = false; c._bs.disp = null; }
    mcuDevKey = '';
    return;
  }
  if (target !== i2cTarget) { i2cTarget = target; i2cSlotKeys = []; fbSlotKeys = []; }
  const key = (pin) => {
    if (!pin) return null;
    if (runner) return pin;
    const g = core.def.gpioOf?.(pin) ?? -1;
    return g >= 0 ? g : null;
  };
  const list = [];
  let i2cN = 0, fbN = 0;
  for (const c of state.components) {
    const beh = !c.burned && behaviorOf(c.part);
    if (!beh?.mcu || !c._nodes) continue;
    const via = (id) => key(corePinVia(c, id));
    if (beh.mcu !== 'keypad' && beh.mcu !== 'irtx') {   // el teclado y el LED IR no se alimentan
      const vdd = (c._vOf?.('VCC') || c._vOf?.('VDD') || c._vOf?.('VIN') || c._vOf?.('3.3V') || c._vOf?.('+') || c._vOf?.('VMOT') || 0) - (c._vOf?.('GND') || c._vOf?.('VSS') || c._vOf?.('DGND') || c._vOf?.('-') || 0);
      if (vdd < 3) continue;   // sin alimentación no contesta
    }
    if (beh.mcu === 'hcsr04') list.push({ type: 'hcsr04', pins: { trig: via('TRIG'), echo: via('ECHO') }, params: () => ({ cm: c.props.cm ?? 50 }) });
    else if (beh.mcu === 'dht') list.push({ type: 'dht', model: c.part.model.dht || 22, pins: { data: via('DATA') }, params: () => ({ temp: c.props.temp ?? 22, hum: c.props.hum ?? 55 }) });
    else if (beh.mcu === 'sr595') list.push({ type: 'sr595', comp: c, pins: { ser: via('SER'), srclk: via('SRCLK'), rclk: via('RCLK'), srclr: via('SRCLR') }, params: () => ({}) });
    else if (beh.mcu === 'stepper') list.push({ type: 'stepper', comp: c, pins: { ins: ['IN1', 'IN2', 'IN3', 'IN4'].map(via) }, params: () => ({}) });
    else if (beh.mcu === 'keypad') list.push({ type: 'keypad', pins: { rows: ['R1', 'R2', 'R3', 'R4'].map(via), cols: ['C1', 'C2', 'C3', 'C4'].map(via) }, params: () => ({ mask: c.props.keys || 0 }) });
    else if (UART_TYPES.includes(beh.mcu) && i2cN < I2C.SLOTS) {
      const m = c.part.model;
      if (beh.mcuOn && !beh.mcuOn(c)) continue;   // apagado (p. ej. ESP-01 con EN a LOW)
      const [txp, rxp] = m.uart || (beh.mcu === 'gps' ? ['TX', 'RX'] : ['TXD', 'RXD']);
      list.push({ type: beh.mcu, comp: c, pins: { tx: via(txp), rx: via(rxp), a1: m.aux?.[0] ? via(m.aux[0]) : null, a2: m.aux?.[1] ? via(m.aux[1]) : null },
        baud: parseInt(c.props.baud, 10) || m.baud || 9600, slot: i2cN++, params: () => ({}) });
    }
    else if (beh.mcu === 'rc522') list.push({ type: 'rc522', comp: c, pins: { cs: via('SDA'), sck: via('SCK'), mosi: via('MOSI'), miso: via('MISO') }, slot: i2cN < I2C.SLOTS ? i2cN++ : -1, params: () => {
      const uid = RC522_CARDS.find(([k]) => k === (c.props.card || 'none'))?.[2];
      return uid ? { mask: ((uid[0] << 24) | (uid[1] << 16) | (uid[2] << 8) | uid[3]) | 0, hum: 1 } : { mask: 0, hum: 0 };
    } });
    else if (beh.mcu === 'ir') list.push({ type: 'ir', comp: c, pins: { out: via('OUT') }, params: () => {
      const r = IR_REMOTES[c.props.remote || 'kit17'] || IR_REMOTES.kit17;
      return { mask: (((c.props.irSeq || 0) & 0xffff) << 16) | (r.addr << 8) | ((c.props.irLast?.cmd ?? 0) & 255), hum: c.props.irHeld ? 1 : 0 };
    } });
    else if (beh.mcu === 'sdcard') list.push({ type: 'sdcard', comp: c, pins: { cs: via('CS'), sck: via('SCK'), mosi: via('MOSI'), miso: via('MISO') }, disk: runner && unoSd ? unoSd.disk : undefined, params: () => ({}) });
    else if (beh.mcu === 'mcp3008') list.push({ type: 'mcp3008', comp: c, pins: { cs: via('CS'), sck: via('CLK'), mosi: via('DIN'), miso: via('DOUT') }, params: () => ({ codes: c._bs?.codes || [] }) });
    else if (beh.mcu === 'tm1637') list.push({ type: 'tm1637', comp: c, pins: { clk: via('CLK'), dio: via('DIO') }, params: () => ({}) });
    else if (beh.mcu === 'max7219') list.push({ type: 'max7219', comp: c, model: c.part.model.count || 1, pins: { din: via('DIN'), clk: via('CLK'), cs: via('CS') }, slot: i2cN < I2C.SLOTS ? i2cN++ : -1, params: () => ({}) });
    else if (beh.mcu === 'hx711') list.push({ type: 'hx711', comp: c, pins: { sck: via('SCK'), dout: via('DT') }, params: () => ({ mask: hx711Raw(c.props.grams ?? 0) }) });
    else if (beh.mcu === 'ds18b20') list.push({ type: 'ds18b20', comp: c, pins: { dq: via('DQ') }, params: () => ({ temp: c.props.temp ?? 22 }) });
    else if (beh.mcu === 'sr165') list.push({ type: 'sr165', comp: c, pins: { shld: via('SH/LD'), clk: via('CLK'), inh: via('CLK_INH'), qh: via('QH') }, params: () => ({ mask: c._bs?.mask || 0 }) });
    else if (beh.mcu === 'ws2812') list.push({ type: 'ws2812', comp: c, pins: { din: via('DIN') }, count: c.part.model.count || 8, params: () => ({}) });
    else if (PIN_ORDER[beh.mcu]) {
      // pantallas SPI / en paralelo: los pines de cada función los dice el modelo de la pieza
      const m = c.part.model, pm = m.pinmap || {};
      const pins = {};
      for (const role of PIN_ORDER[beh.mcu]) pins[role] = pm[role] ? via(pm[role]) : null;
      const d = { type: beh.mcu, comp: c, model: m.variant || 1, pins, h: m.h || 64, cols: m.cols || 16, rows: m.rows || 2, params: beh.params ? () => beh.params(c) : () => ({}) };
      if (usesFb(beh.mcu)) d.fb = fbN < FB.SLOTS ? fbN++ : -1; else if (usesSlot(beh.mcu)) d.slot = i2cN < I2C.SLOTS ? i2cN++ : -1;
      list.push(d);
      if (m.touch) {
        const tp = {};
        for (const role of PIN_ORDER.xpt2046) tp[role] = m.touch[role] ? via(m.touch[role]) : null;
        list.push({ type: 'xpt2046', comp: c, pins: tp, params: () => ({ mask: touchMask(c) }) });
      }
    }
    else if (isI2CType(beh.mcu) && i2cN < I2C.SLOTS) {
      const m = c.part.model;
      const def = { bh1750: '0x23', sht31: '0x44', aht20: '0x38', htu21: '0x40', si7021: '0x40', bmp180: '0x77', ina219: '0x40', ads1115: '0x48', ads1015: '0x48', mcp23017: '0x20', pca9685: '0x40',
        tcs34725: '0x29', mlx90614: '0x5A', qmc5883: '0x0D', hmc5883: '0x1E', vl53l0x: '0x29', sgp30: '0x58', ds1307: '0x68', lcd: '0x27', ssd1306: '0x3C', sh1106: '0x3C', pn532: '0x24', bme280: '0x76', bmp280: '0x76', mpu6050: '0x68', ds3231: '0x68', pcf8574: '0x' + (c._bs?.addr || 0x20).toString(16) }[beh.mcu];
      list.push({ type: beh.mcu, comp: c, pins: { sda: via('SDA'), scl: via('SCL'), irq: m.irqPin ? via(m.irqPin) : null }, addr: parseInt(beh.mcu === 'pcf8574' ? def : c._bs?.i2cAddr ? c._bs.i2cAddr.toString(16) : c.props.addr || def, 16),
        h: m.h || 64, cols: m.cols || 16, rows: m.rows || 2, slot: i2cN++, params: () => ({}) });
    }
  }
  // pantallas I2C: su estado vive en una ranura; se borra (como al quitarles la corriente)
  // cuando cambia la pantalla de esa ranura o vuelve a recibir alimentación
  const i2cMem = runner ? [runner.i2cMem, 0] : [fwCtl.sab, CTL.I2C_BYTES];
  const seen = new Set();
  for (const d of list) {
    if (!usesSlot(d.type) || d.slot < 0) continue;
    const k = `${d.comp.id}|${d.addr}|${JSON.stringify(d.pins)}`;
    const buf = slotView(i2cMem[0], i2cMem[1], d.slot);
    if (i2cSlotKeys[d.slot] !== k) { buf.fill(0); i2cSlotKeys[d.slot] = k; }
    seen.add(d.slot);
    const onBus = d.pins.sda != null && d.pins.scl != null && (!runner || (/^(A4|SDA)$/.test(d.pins.sda) && /^(A5|SCL)$/.test(d.pins.scl)));
    d.comp._bs = Object.assign(d.comp._bs || {}, { disp: { kind: d.type, buf, onBus, opt: { h: d.h, cols: d.cols, rows: d.rows } } });
    // magnitudes de los sensores (las lee el chip simulado al contestar)
    const pr = d.comp.props || {}, f = slotParams(buf);
    if (d.type === 'bme280' || d.type === 'bmp280') { f[0] = pr.temp ?? 22; f[1] = pr.press ?? 1013.25; f[2] = pr.hum ?? 50; }
    else if (d.type === 'mpu6050') ['ax', 'ay', 'az', 'gx', 'gy', 'gz', 'temp'].forEach((k, i) => { f[i] = pr[k] ?? (k === 'az' ? 1 : k === 'temp' ? 25 : 0); });
    else if (d.type === 'ds3231') f[0] = pr.temp ?? 24;
    else if (d.type === 'rc522' || d.type === 'pn532') { syncRfidCard(d.comp, buf); if (d.type === 'pn532') f[0] = (pr.card || 'none') !== 'none' ? 1 : 0; }
    else if (d.type === 'sim800') { f[0] = pr.csq ?? 20; f[1] = (pr.net ?? true) ? 1 : 0; f[2] = pr.bat ?? 85; }
    else if (d.type === 'dfplayer') { f[0] = pr.files ?? 10; f[1] = pr.secs ?? 8; }
    else if (d.type === 'nrf24') f[0] = (pr.remote ?? true) ? 1 : 0;
    else if (d.type === 'rs485') {
      const key = JSON.stringify([pr.maddr, pr.regs]);
      if (d.comp._rsKey !== key) { d.comp._rsKey = key; f[0] = pr.maddr ?? 1; const regs = String(pr.regs ?? '235, 550, 1013, 0, 0, 0, 0, 0').split(/[ ,;]+/).map(Number); for (let i = 0; i < 8; i++) f[1 + i] = regs[i] || 0; }
    } else if (d.type === 'esp01') {
      const txt = new TextEncoder().encode(`${pr.ssid ?? ''}\u0001${pr.pass ?? ''}`);
      const a = new Uint8Array(buf.buffer, buf.byteOffset + 64 + 768, 256);
      a.fill(0); a.set(txt.subarray(0, 255));
    }
    else if (d.type === 'gps') { f[0] = pr.lat ?? 40.4168; f[1] = pr.lon ?? -3.7038; f[2] = (pr.fix ?? true) ? 1 : 0; f[3] = pr.sats ?? 8; f[4] = pr.alt ?? 650; f[5] = pr.kmh ?? 0; }
  }
  for (let k = 0; k < I2C.SLOTS; k++) if (!seen.has(k)) i2cSlotKeys[k] = null;
  // TFT y tinta electrónica: memoria de imagen en una ranura grande
  const fbMem = runner ? [runner.fbMem, 0] : [fwCtl.sab, CTL.FB_BYTES];
  const seenFb = new Set();
  for (const d of list) {
    if (!usesFb(d.type) || d.fb < 0) continue;
    const k = `${d.comp.id}|${d.model}|${JSON.stringify(d.pins)}`;
    const buf = fbView(fbMem[0], fbMem[1], d.fb);
    if (fbSlotKeys[d.fb] !== k) { buf.fill(0); fbSlotKeys[d.fb] = k; }
    seenFb.add(d.fb);
    d.comp._bs = Object.assign(d.comp._bs || {}, { disp: { kind: d.type, fb: buf, model: d.model } });
  }
  for (let k = 0; k < FB.SLOTS; k++) if (!seenFb.has(k)) fbSlotKeys[k] = null;
  // tiras WS2812B: colores (orden GRB del cable) que les ha mandado el micro
  for (const c of state.components) if (c._bs?.pix && !list.some((d) => d.comp === c)) c._bs.pix = null;
  for (const c of state.components) {
    const b = c._bs?.disp && behaviorOf(c.part);
    if (b && !list.some((d) => d.comp === c)) c._bs.disp = null;
  }
  // 595 encadenados: el SER de uno viene del QH' de otro
  list.forEach((d) => {
    if (d.type !== 'sr595' || d.pins.ser != null) return;
    const i = d.comp.part.pins.findIndex((p) => p.id === 'SER');
    const node = d.comp._nodes?.[i];
    const src = list.findIndex((o) => o !== d && o.type === 'sr595' && o.comp._nodes?.[o.comp.part.pins.findIndex((p) => p.id === "QH'")] === node);
    if (src >= 0) d.serFrom = src;
  });
  // los que lleva el micro dejan de detectar flancos por fotograma; los demás vuelven a hacerlo
  for (const c of state.components) if (c._bs) c._bs.mcu = false;
  list.forEach((d) => { if ((UART_TYPES.includes(d.type) && (d.pins.tx != null || d.pins.rx != null)) || (['tm1637', 'max7219', 'hx711', 'mcp3008', 'sdcard', 'rc522', 'ir', 'pn532'].includes(d.type) && Object.values(d.pins).every((p) => p != null)) || (PIN_ORDER[d.type] && Object.values(d.pins).some((p) => p != null)) || (d.type === 'ds18b20' && d.pins.dq != null) || (d.type === 'sr165' && d.pins.clk != null && d.pins.shld != null) || (d.type === 'sr595' && d.pins.srclk != null) || (d.type === 'stepper' && d.pins.ins.some((p) => p != null))) d.comp._bs = Object.assign(d.comp._bs || {}, { mcu: true }); });
  mcuDevList = list;
  const sig = JSON.stringify(list.map((d) => [d.type, d.model, d.pins, d.serFrom, d.addr, d.slot, d.fb, d.count, d.disk ? 1 : 0])) + (runner ? 'avr' : 'wasm');
  if (unoSd?.dirty && performance.now() - unoSd.lastWrite > 1500) syncUnoSd();
  if (sig !== mcuDevKey) {
    mcuDevKey = sig;
    target.setDevices(list);
  }
  if (!runner) fwCtl.updateDeviceParams();
  list.forEach((d, k) => {
    if (d.type !== 'ws2812') return;
    const st = (d.comp._bs ||= {});
    st.dinHigh = d.pins.din != null ? core.def.logic : null;
    if (d.pins.din == null) { st.pix = null; return; }
    if (runner) { const lb = runner.ledBufs?.[k]; st.pix = lb && lb.gen.v ? lb.data : null; }
    else { const ch = readLedChannel(fwCtl.sab, d.pins.din); st.pix = ch ? ch.data.subarray(0, d.count * 3) : null; }
  });
  // estado que publican (salidas del 595, pasos del motor)
  list.forEach((d, k) => {
    if (d.type === 'tm1637' || d.type === 'max7219') { const st = (d.comp._bs ||= {}); st.dev = runner ? runner.devState?.[k] || [0, 0, 0, 0] : fwCtl.deviceState(k); return; }
    if (d.type !== 'sr595' && d.type !== 'stepper' && d.type !== 'sr165' && d.type !== 'stepdir' && d.type !== 'irtx') return;
    const [a, b] = runner ? runner.devState?.[k] || [0, 0] : fwCtl.deviceState(k);
    const st = (d.comp._bs ||= {});
    if (d.type === 'sr595') { st.latch = a; st.sr = b; } else if (d.type === 'sr165') st.sr = a; else if (d.type === 'irtx') { st.irSent = a; st.irLast = b; } else st.steps = a;
  });
}
let mcuDevList = [];
let subSteps = 40;   // máximo de subpasos por fotograma en la simulación en el tiempo (se adapta al coste)
let i2cTarget = null, i2cSlotKeys = [], fbSlotKeys = [];
// táctil de una pantalla (XPT2046): posición 0-1 sobre la vista vertical y si hay dedo
function touchMask(c) {
  const t = c._touch;
  if (!t) return 0;
  return (Math.round(Math.max(0, Math.min(1, t.x)) * 4095) | (Math.round(Math.max(0, Math.min(1, t.y)) * 4095) << 12) | (t.down ? 1 << 24 : 0)) | 0;
}

const modSignals = new Map();   // nodo → { duty, freq } que publica un módulo (PCA9685)
// Contexto para los módulos: qué señal del micro llega a un pin (servo, zumbador pasivo)
const modCtx = {
  pinStates: {},
  get logic() { return core.def.logic; },
  corePinOf(c, pinId) {
    const i = c.part.pins.findIndex((p) => p.id === pinId);
    if (i < 0 || !c._nodes) return null;
    return nodeCorePin.get(c._nodes[i]) ?? null;
  },
  signal(c, pinId) {
    const pin = this.corePinOf(c, pinId);
    const st = pin && this.pinStates[pin];
    if (st) return st.mode === 'out' ? st : null;
    // señal PWM que da otro módulo (PCA9685) en ese nodo
    const i = c.part.pins.findIndex((p) => p.id === pinId);
    const node = i >= 0 ? c._nodes?.[i] : undefined;
    return node != null ? modSignals.get(node) || null : null;
  },
  // un módulo publica la señal PWM de uno de sus pines (la leen los servos conectados a ese nodo)
  setSignal(c, pinId, sig) {
    const i = c.part.pins.findIndex((p) => p.id === pinId);
    const node = i >= 0 ? c._nodes?.[i] : undefined;
    if (node == null) return;
    if (sig) modSignals.set(node, { mode: 'out', ...sig }); else modSignals.delete(node);
  },
  directTo(c, pinId) { return !!this.corePinOf(c, pinId); },
};
// Rastreo de la señal de audio hasta su origen: un pin del micro con tone/PWM, la salida de un
// 555 que oscila, o la salida de un LM386 (cuya entrada se rastrea a su vez). Atraviesa
// resistencias, condensadores y potenciómetros, pero no los nodos muy concurridos (raíles).
function astable555(u) {
  const nd = (c, id) => c._nodes?.[c.part.pins.findIndex((p) => p.id === id)];
  const thr = nd(u, 'THR'), trg = nd(u, 'TRIG'), dis = nd(u, 'DIS'), vcc = nd(u, 'VCC'), gnd = nd(u, 'GND');
  if (thr == null || thr !== trg || dis == null || dis === thr) return 0;
  const val = (c) => { const m = c.part.model || {}, pr = c.props || {}; return m.type === 'resistor' ? pr.resistance ?? m.resistance : m.type === 'capacitor' ? pr.capacitance ?? m.capacitance : 0; };
  const between = (type, a, b) => state.components.find((c) => !c.burned && c.part.model?.type === type && c._nodes?.length === 2 && ((c._nodes[0] === a && c._nodes[1] === b) || (c._nodes[0] === b && c._nodes[1] === a)));
  const r1 = between('resistor', vcc, dis), r2 = between('resistor', dis, thr), cap = between('capacitor', thr, gnd);
  if (!r1 || !r2 || !cap) return 0;
  const f = 1.44 / ((val(r1) + 2 * val(r2)) * val(cap));
  u._bs && (u._bs.fTheory = f);
  return f;
}
function audioSourceAt(node, seen = new Set(), depth = 0) {
  if (node == null || seen.has(node) || depth > 4) return null;
  seen.add(node);
  const pin = nodeCorePin.get(node);
  const st = pin && modCtx.pinStates[pin];
  if (st && st.mode === 'out' && st.freq >= 20 && st.duty > 0.05 && st.duty < 0.95) return { freq: st.freq, via: depth ? 'chain' : 'pin' };
  const here = state.components.filter((c) => !c.burned && c._nodes?.includes(node));
  if (here.length > 4) return null;
  for (const c of here) {
    const m = c.part.model || {}, idx = c._nodes.indexOf(node), pid = c.part.pins[idx]?.id;
    const nodeOf = (id) => c._nodes[c.part.pins.findIndex((p) => p.id === id)];
    if (m.behavior === 'ne555' && pid === 'OUT') {
      // a frecuencias de audio los subpasos no dan para medirla bien: si el montaje es el
      // astable de libro, se usa la fórmula (1,44 / ((R1 + 2·R2)·C))
      const f = astable555(c) || c._bs?.freq || 0;
      if (f >= 20 && (c._bs?.freq || 0) > 0) return { freq: f, via: '555' };
    }
    if (m.behavior === 'lm386' && pid === 'VOUT' && (c._bs?.vs ?? 0) >= 3) {
      const r = audioSourceAt(nodeOf('IN+'), seen, depth + 1) || audioSourceAt(nodeOf('IN-'), seen, depth + 1);
      if (r) return { ...r, via: 'amp' };
    }
    if (['resistor', 'capacitor', 'pot'].includes(m.type)) {
      for (const other of c._nodes) {
        if (other === node) continue;
        const r = audioSourceAt(other, seen, depth + 1);
        if (r) return r.via === 'pin' ? { ...r, via: 'chain' } : r;
      }
    }
  }
  return null;
}
function silenceAll() { for (const id of [...buzzers.keys()]) buzzer(id, false); }

// ---------------------------------------------------------------- simulación
const IDLE_PINS = {};
function currentPinStates(raw) {
  const out = {};
  for (const [pin, st] of Object.entries(raw)) out[pin] = damagedPins.has(pin) ? { mode: 'in' } : st;
  return out;
}
const adcPinsOf = () => [...core.pins.values()].filter((p) => p.adc !== undefined).map((p) => [p.pin, p.adc]);

function simStep(dt) {
  let pinStates = IDLE_PINS;
  // primer fotograma: se resuelve el circuito y se crean los módulos antes de que arranque la CPU
  // (si no, un setup() rápido habla con pantallas que todavía no existen)
  if (runner && !runner.warm) { runner.warm = true; dt = 0; }
  if (runner && !power.off && dt > 0) {
    const cycles = Math.min(FREQ * dt, FREQ / 15);
    const chunk = 4000;
    try {
      for (let done = 0; done < cycles; done += chunk) { runner.run(Math.min(chunk, cycles - done)); runner.pumpSerial(); }
    } catch (e) {
      addWarning('cpu', 'error', `Error en la CPU emulada: ${e.message}`);
      stopSim();
    }
    pinStates = currentPinStates(runner ? runner.sampleAndReset() : {});
  } else if (fwCtl && core.def.emulation === 'wasm-gpio') {
    pinStates = wasmPinStates();
  }
  if (topologyDirty) {
    for (const c of state.components) { c._j = null; c.part = compPart(c); }
    net = buildNetlist(state.components.filter((c) => c.part), state.wires, core.def);
    nodeCorePin = new Map();
    for (const rec of core.pins.values()) {
      const nd = net.pinNode(rec.pin);
      if (nd >= 0 && !nodeCorePin.has(nd)) nodeCorePin.set(nd, rec.pin);
    }
    topologyDirty = false;
    guideDirty = true;
  }
  if (guideDirty) { guideDirty = false; buildGuide(); }
  const comps = state.components.filter((c) => c.part);
  const pw = { off: power.off, usb: state.coreProps.usb !== false, benchV: state.coreProps.benchV ?? 5, benchI: state.coreProps.benchI ?? 1, cc: power.cc };
  const vh = core.def.logic;
  modCtx.pinStates = pinStates;
  for (const c of comps) {
    const beh = !c.burned && behaviorOf(c.part);
    if (!beh) continue;
    const st = (c._bs ||= {});
    beh.tick?.(c, dt, modCtx, st);
    // clic del relé al cambiar de estado
    if (c.part.model.behavior === 'relay' && st.on !== undefined && st.on !== st.prevOn) { if (st.prevOn !== undefined) relayClick(); st.prevOn = st.on; }
  }
  syncMcuDevices();
  // Pines con PWM: el LED ve pulsos de tensión completa, no la media. Se resuelve el
  // circuito con todos los PWM en bajo y con cada uno en alto por separado: así se
  // comprueban los límites con la corriente de pico y el brillo/corriente media sale de
  // promediar según el ciclo de trabajo de cada pin.
  const pwmPins = Object.entries(pinStates).filter(([, s]) => s.mode === 'out' && s.duty > 0 && s.duty < 1);
  let avg = null;
  if (pwmPins.length && pwmPins.length <= 8) {
    const low = { ...pinStates };
    for (const [p, s] of pwmPins) low[p] = { ...s, v: 0 };
    solve(net, comps, low, pw);
    const base = comps.map((c) => ({ cur: c._current || 0, j: (c._jI || []).slice() }));
    avg = base.map((b) => ({ cur: b.cur, j: b.j.slice() }));
    for (const [p, s] of pwmPins) {
      const one = { ...low, [p]: { ...s, v: vh } };
      checkLimits(solve(net, comps, one, pw), one);
      comps.forEach((c, k) => {
        avg[k].cur += s.duty * ((c._current || 0) - base[k].cur);
        (c._jI || []).forEach((v, i) => { avg[k].j[i] = (avg[k].j[i] ?? 0) + s.duty * (v - (base[k].j[i] ?? 0)); });
      });
    }
  }
  // Media: tensiones medias (ADC y entradas); sin PWM, también los límites.
  // Con condensadores se avanza en el tiempo (dt del fotograma); con un 555 o similar, en
  // subpasos, promediando corrientes para que un LED que parpadea rápido se vea a medio brillo.
  const caps = comps.filter((c) => c.part.model?.type === 'capacitor' && !c.burned);
  const fast = !avg && caps.length && comps.some((c) => !c.burned && behaviorOf(c.part)?.transient);
  // subpasos de ~0,4 ms si da tiempo (subSteps es el máximo que cabe en ~10 ms de cálculo)
  const K = fast ? Math.max(4, Math.min(Math.ceil(dt / 0.0004), Math.round(subSteps))) : 1;
  const t0 = performance.now();
  let res;
  const acc = K > 1 ? comps.map(() => ({ cur: 0, j: [] })) : null;
  for (let k = 0; k < K; k++) {
    res = solve(net, comps, pinStates, { ...pw, dt: caps.length ? dt / K : 0 });
    for (const c of caps) c._vc = c._vcNew;
    if (acc) comps.forEach((c, i) => { acc[i].cur += (c._current || 0) / K; (c._jI || []).forEach((v, j) => { acc[i].j[j] = (acc[i].j[j] || 0) + v / K; }); });
  }
  if (fast) {   // ajusta los subpasos para no pasar de ~10 ms por fotograma
    const ms = performance.now() - t0;
    if (ms > 10) subSteps = Math.max(4, K * 0.8);
    else if (K >= subSteps) subSteps = Math.min(400, subSteps * 1.1);
  }
  if (!avg) checkLimits(res, pinStates);
  else comps.forEach((c, k) => { c._current = avg[k].cur; c._jI = avg[k].j; });
  if (acc) comps.forEach((c, i) => { if (c.part.model?.type !== 'capacitor') { c._current = acc[i].cur; c._jI = acc[i].j; } });
  lastResult = { res, pinStates };
  if (runner) runner.applyInputs(res.pinVolt, pinStates, adcPinsOf());
  if (fwCtl && core.def.emulation === 'wasm-gpio') wasmApplyInputs(res);

  for (const c of comps) {
    const g = compMeshes.get(c.id);
    if (g) applyVisualState(g, c.part, { current: c._current, junctions: c._jI, burned: c.burned, pressed: c.pressed, position: c.props?.position, state: c.props?.state, module: c._bs });
    if (c.burned && c.part.params?.sound) buzzer(c.id, false);
    if (g && c.part.package === 'amoled175') tickAmoled175(c, g.userData, { dt });
  }
  core.def.onFrame?.(core, { dt, pinStates, powered: !power.off, srcCurrent: res.srcCurrent, nodeVolt: (pin) => res.pinVolt(pin) });
}

let liveTimer = 0;
let last = performance.now();
const bbMats = [];
// materiales de la protoboard que se vuelven translúcidos desde abajo (no las etiquetas)
function collectBbMats() {
  bbMats.length = 0;
  breadboard.traverse((o) => { if (o.material && !o.material.map) bbMats.push(o.material); });
}
collectBbMats();
var fromBelow = null;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  // desde abajo, la protoboard se vuelve translúcida para ver los pads de las placas
  const below = camera.position.y < table.position.y;
  if (below !== fromBelow) {
    fromBelow = below;
    for (const m of bbMats) { m.transparent = below; m.opacity = below ? 0.25 : 1; m.depthWrite = !below; m.needsUpdate = true; }
  }
  simStep(dt);
  controls.update();
  for (const h of selLayer.children) h.update?.();
  renderer.render(scene, camera);
  viewCube.render(dt);
  if ((liveTimer += dt) > 0.25) { liveTimer = 0; renderLive(); }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- microSD del Uno
// El Uno usa la librería SD real, que habla con la tarjeta bloque a bloque. Al arrancar se crea
// una imagen FAT16 en memoria con los ficheros de la carpeta de la tarjeta del proyecto en el
// servidor (la misma que usan las otras placas: st-<proyecto>-<placa>/sd) y, cuando el programa
// escribe, se sacan los ficheros de la imagen y se guardan allí (los cambiados y los borrados).
let unoSd = null;
const sdUrl = (id, p, q = '') => `/api/fw/${id}/sd?p=${encodeURIComponent(p)}${q}`;
const sigOf = (u8) => { let h = 2166136261; for (let i = 0; i < u8.length; i++) h = Math.imul(h ^ u8[i], 16777619); return `${u8.length}:${h >>> 0}`; };
async function loadUnoSd() {
  unoSd = null;
  if (!state.components.some((c) => c.part && behaviorOf(c.part)?.mcu === 'sdcard')) return;
  const id = `st-${slugOf(state.name)}-${core.def.id}`.slice(0, 64);
  const files = [];
  let total = 0, skipped = 0;
  const walk = async (dir, depth) => {
    const r = await fetch(sdUrl(id, dir, '&op=list'));
    if (!r.ok) return;
    for (const n of await r.json()) {
      const p = `${dir === '/' ? '' : dir}/${n}`;
      const sz = Number(await (await fetch(sdUrl(id, p, '&op=size'))).text());
      if (sz === -2 && depth < 6) await walk(p, depth + 1);
      else if (sz >= 0) {
        if (total + sz > 100 * 1048576) { skipped++; continue; }
        total += sz;
        files.push({ path: p, data: new Uint8Array(await (await fetch(sdUrl(id, p))).arrayBuffer()) });
      }
    }
  };
  try { await walk('/', 0); } catch { /* sin carpeta todavía: tarjeta vacía */ }
  let built;
  try { built = buildFat16(files); } catch (e) { toast(`microSD: ${e.message}`, 'warn'); built = buildFat16([]); }
  const snap = new Map(files.map((f) => [f.path, sigOf(f.data)]));
  unoSd = { id, names: built.names, snap, dirty: false, lastWrite: 0, syncing: null, disk: null };
  unoSd.disk = { img: built.img, onWrite: () => { unoSd.dirty = true; unoSd.lastWrite = performance.now(); } };
  if (skipped) toast(`microSD: ${skipped} ficheros no caben en la tarjeta virtual del Uno (máx. 100 MB)`, 'warn');
}
function syncUnoSdFinal(sd) { const keep = unoSd; unoSd = sd; syncUnoSd(); unoSd = keep; }
// guarda en el servidor lo que ha cambiado en la tarjeta
async function syncUnoSd() {
  const sd = unoSd;
  if (!sd || sd.syncing) return sd?.syncing;
  sd.dirty = false;
  sd.syncing = (async () => {
    const files = readFat16(sd.disk.img);
    const seen = new Set();
    for (const f of files) {
      const p = sd.names.get(f.path) || f.path;
      seen.add(p);
      const sig = sigOf(f.data);
      if (sd.snap.get(p) === sig) continue;
      const r = await fetch(sdUrl(sd.id, p), { method: 'PUT', body: f.data }).catch(() => null);
      if (r?.ok) sd.snap.set(p, sig);
    }
    for (const p of [...sd.snap.keys()]) if (!seen.has(p)) { await fetch(sdUrl(sd.id, p), { method: 'DELETE' }).catch(() => null); sd.snap.delete(p); }
  })().finally(() => { sd.syncing = null; });
  return sd.syncing;
}

async function runSim() {
  if (core.def.emulation === 'wasm') return runFirmware();
  if (core.def.emulation === 'wasm-gpio') return runSketchWasm();
  if (core.def.emulation !== 'avr') {
    toast(`${core.def.short}: su firmware aún no se emula. El circuito eléctrico sí está simulado en todo momento (alimentación, límites${core.def.id === 'esp32s3-amoled' ? ', botones y pantalla de prueba' : ''}).`, 'warn');
    return;
  }
  stopSim();
  const btn = $('#btnRun');
  btn.disabled = true;
  btn.textContent = 'Compilando…';
  $('#compileLog').textContent = `Compilando para ${core.def.name} con arduino-cli en el servidor…`;
  try {
    const r = await fetch('/api/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: state.code, board: core.def.fqbn }) }).then((x) => x.json());
    $('#compileLog').textContent = r.log || '';
    if (!r.ok) { toast('Error de compilación (mira la consola)', 'error'); showTab('code'); return; }
    damagedPins = new Set();
    for (const c of state.components) c.burned = false; // placa nueva, piezas nuevas
    power.off = false;
    warnings.clear(); renderWarnings();
    $('#serialOut').textContent = '';
    await loadUnoSd();
    runner = new AVRRunner(r.hex, { onSerial: (ch) => appendSerial(ch) });
    document.body.classList.add('running');
    toast('Simulación en marcha', 'info');
  } catch (e) {
    toast(`No se pudo contactar con el servidor: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ Ejecutar';
  }
}

// ESP32-S3 AMOLED: el firmware (.wasm compilado en el servidor) se "graba" en la placa;
// la placa lo arranca cuando está encendida (USB/batería/PWR) y lo para al apagarse.
async function runFirmware() {
  if (!sabSupported()) {
    showTab('code');
    toast(isolationProblem(), 'error');
    return;
  }
  const id = state.firmware?.id;
  if (!id) {
    showTab('code');
    toast('Primero sube tu proyecto (.zip) en la pestaña Código', 'warn');
    return;
  }
  const info = fwCache.get(id) || await fetchFirmware(id);
  if (!info?.meta?.ok) {
    showTab('code');
    toast('El firmware no está compilado (o falló la compilación): revisa el registro', 'error');
    return;
  }
  stopSim();
  for (const c of state.components) c.burned = false;
  power.off = false;
  warnings.clear(); renderWarnings();
  $('#serialOut').textContent = '';
  fwCtl = new FirmwareController(id, {
    onSerial: (t) => { serialBuf += t; if (serialBuf.length > 4096) flushSerial(); },
    onStatus: (t, lvl) => toast(t, lvl || 'info'),
    onCrash: (msg) => { addWarning('fw-crash', 'error', `El firmware se ha colgado: ${msg}`); toast(`El firmware se ha colgado: ${msg}`, 'error'); },
  }, { ampPin: 46, touchIrqPin: 11 });
  core.comp._fw = fwCtl;
  if (core.comp._board) core.comp._board.fwSeq = -1;
  document.body.classList.add('running');
  toast(`Firmware «${info.meta.name}» cargado en la placa`, 'info');
}

// Pico y ESP32 DevKitC: el código del editor se compila a WebAssembly en el servidor y corre
// en el navegador con sus GPIO conectados a la protoboard.
const slugOf = (t) => String(t || 'proyecto').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'proyecto';
async function runSketchWasm() {
  if (!sabSupported()) {
    showTab('code');
    toast(isolationProblem(), 'error');
    return;
  }
  stopSim();
  const btn = $('#btnRun');
  btn.disabled = true;
  btn.textContent = 'Compilando…';
  $('#compileLog').textContent = `Compilando para ${core.def.name} en el servidor (WebAssembly)…`;
  try {
    const r = await fetch('/api/fw/sketch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ core: core.def.id, code: state.code }) }).then((x) => x.json());
    $('#compileLog').textContent = r.log || '';
    if (!r.ok) { toast('Error de compilación (mira la consola)', 'error'); showTab('code'); return; }
    damagedPins = new Set();
    for (const c of state.components) c.burned = false;
    power.off = false;
    warnings.clear(); renderWarnings();
    $('#serialOut').textContent = '';
    fwCtl = new FirmwareController(r.id, {
      onSerial: (t) => { serialBuf += t; if (serialBuf.length > 4096) flushSerial(); },
      onStatus: (t, lvl) => { if (lvl !== 'info') toast(t, lvl); },
      onCrash: (msg) => { addWarning('fw-crash', 'error', `El programa se ha colgado: ${msg}`); toast(`El programa se ha colgado: ${msg}`, 'error'); },
    }, (() => {
      // la tarjeta del módulo microSD vive en la carpeta de la memoria del proyecto
      const stateId = `st-${slugOf(state.name)}-${core.def.fwBoard}`.slice(0, 64);
      return { stateId, sdId: stateId };
    })());
    document.body.classList.add('running');
    toast('Simulación en marcha', 'info');
  } catch (e) {
    toast(`No se pudo contactar con el servidor: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ Ejecutar';
  }
}

// Pines del core ↔ GPIO del firmware emulado (Pico / DevKitC)
function gpioPins() {
  if (core._gpioPins) return core._gpioPins;
  const list = [];
  for (const rec of core.pins.values()) {
    const g = core.def.gpioOf?.(rec.pin) ?? -1;
    if (g >= 0) list.push({ pin: rec.pin, gpio: g, inputOnly: rec.inputOnly });
  }
  core._gpioPins = list;
  return list;
}

// Salidas del firmware → estados de pin para el solver
function wasmPinStates() {
  fwCtl.ensure(!power.off);
  if (!fwCtl.running) return IDLE_PINS;
  const outs = fwCtl.readOutputs();
  const vh = core.def.logic;
  const st = {};
  for (const { pin, gpio, inputOnly } of gpioPins()) {
    const o = outs[gpio];
    if (!o || damagedPins.has(pin)) { st[pin] = { mode: 'in' }; continue; }
    if (o.mode === 'out' && !inputOnly) st[pin] = { mode: 'out', duty: o.duty, v: vh * o.duty, peakHigh: o.duty > 0, freq: o.freq };
    else if (o.mode === 'od') st[pin] = o.level ? { mode: 'in' } : { mode: 'out', duty: 0, v: 0, peakHigh: false };
    else st[pin] = { mode: o.mode === 'out' ? 'in' : o.mode };
  }
  // pines de la placa sin patilla (LED de la Pico en GP25)
  for (const [g, key] of Object.entries(core.def.onboard || {})) {
    const mesh = core.ud?.[key];
    if (!mesh) continue;
    const o = outs[g];
    const k = o && o.mode === 'out' ? o.duty : 0;
    mesh.material.color.setHex(k > 0.02 ? 0x55ff55 : 0x2a6b2a);
    mesh.material.emissive?.setRGB(0, 0.9 * k, 0);
  }
  return st;
}

// Tensiones del circuito → entradas digitales y ADC del firmware
function wasmApplyInputs(res) {
  for (const { pin, gpio } of gpioPins()) fwCtl.setPinVoltage(gpio, res.pinVolt(pin), core.def.logic);
}

function stopSim() {
  runner = null;
  if (unoSd) { const sd = unoSd; unoSd = null; if (sd.dirty || sd.lastWrite) syncUnoSdFinal(sd); }
  mcuDevKey = '';
  if (fwCtl) { fwCtl.dispose(); fwCtl = null; }
  for (const key of Object.values(core?.def?.onboard || {})) {
    const mesh = core.ud?.[key];
    if (mesh) { mesh.material.color.setHex(0x2a6b2a); mesh.material.emissive?.setRGB(0, 0, 0); }
  }
  if (core?.comp) core.comp._fw = null;
  silenceAll();
  document.body.classList.remove('running');
}

let serialBuf = '';
function appendSerial(ch) {
  serialBuf += ch;
  if (serialBuf.length > 64 || ch === '\n') flushSerial();
}
function flushSerial() {
  if (!serialBuf) return;
  const out = $('#serialOut');
  out.textContent = (out.textContent + serialBuf).slice(-20000);
  out.scrollTop = out.scrollHeight;
  serialBuf = '';
}
setInterval(flushSerial, 200);

// ---------------------------------------------------------------- panel de propiedades
function renderProps() {
  const box = $('#props');
  const s = single();
  if (sel.size > 1) {
    box.innerHTML = `<h3>Selección</h3><p>${selComps().length} piezas y ${selWires().length} cables seleccionados.</p>
      <p class="muted">Arrastra una de las piezas para mover todo el grupo. Mayús+clic añade o quita elementos.</p>
      <div class="row"><button id="pDel" class="danger">Eliminar (Supr)</button></div>`;
    $('#pDel').onclick = deleteSelection;
    return;
  }
  if (!s) return renderCoreProps(box);
  if (s.type === 'wire') {
    const w = state.wires.find((x) => x.id === s.id);
    if (!w) { sel.clear(); return renderProps(); }
    box.innerHTML = `<h3>Cable</h3><p>${esc(endpointLabel(w.a))} → ${esc(endpointLabel(w.b))}</p>
      <label>Color <input type="color" id="pWireColor" value="${w.color}"></label>
      <p class="muted">Arrastra los «+» blancos para doblar el cable; doble clic en un punto azul lo quita.${w.via?.length ? ` Tiene ${w.via.length} punto${w.via.length > 1 ? 's' : ''} de control.` : ''}</p>
      <div id="live"></div>
      <div class="row">${w.via?.length ? '<button id="pStraight">Quitar curvas</button>' : ''}<button id="pDel" class="danger">Eliminar (Supr)</button></div>`;
    $('#pStraight')?.addEventListener('click', () => { pushHistory(); delete w.via; removeWireMesh(w.id); addWireMesh(w); updateSelectionVisuals(); renderProps(); });
    $('#pWireColor').addEventListener('change', (e) => { pushHistory(); w.color = e.target.value; wireMeshes.get(w.id).material.color.set(w.color); });
    $('#pWireColor').oninput = (e) => { wireMeshes.get(w.id).material.color.set(e.target.value); };
    $('#pDel').onclick = deleteSelection;
    return renderLive();
  }
  const c = state.components.find((x) => x.id === s.id);
  if (!c) { sel.clear(); return renderProps(); }
  const part = compPart(c), m = part.model || {};
  let editor = '';
  if (m.type === 'resistor' || m.type === 'pot') editor += `<label>Resistencia (Ω) <input type="number" id="pRes" min="1" step="any" value="${c.props.resistance ?? m.resistance}"></label>`;
  if (m.type === 'pot') editor += `<label>Posición del cursor <input type="range" id="pPos" min="0" max="1" step="0.01" value="${c.props.position ?? 0.5}"></label>`;
  if (m.type === 'button') editor += '<p class="muted">Mantén pulsado el botón en 3D con el ratón para accionarlo.</p>';
  if (m.type === 'spdt') editor += `<p>Posición: <b>${c.props.state ? 'COM–B' : 'COM–A'}</b> <button id="pToggle">Conmutar</button></p>`;
  if (m.type === 'ldr') editor += `<label>Luz: <b id="pLuxV">${Math.round(c.props.lux ?? 100)} lux</b><input type="range" id="pLux" min="-1" max="4" step="0.01" value="${Math.log10(c.props.lux ?? 100)}"></label><p class="muted">0,1 lux noche · 10 lux penumbra · 500 lux oficina · 10 000 lux día nublado</p>`;
  if (m.type === 'ntc') editor += `<label>Temperatura: <b id="pTempV">${(c.props.temp ?? 25).toFixed(1)} °C</b><input type="range" id="pTemp" min="-20" max="100" step="0.5" value="${c.props.temp ?? 25}"></label>`;
  if (m.type === 'capacitor') editor += `<p>Capacidad: <b>${formatFarads(m.capacitance)}</b>${m.polarized ? ' · polarizado' : ''} · máx. ${part.limits?.v_max} V</p><p class="muted">Se carga y se descarga con el tiempo (en régimen permanente, abierto como en DC); se vigilan la tensión máxima y la polaridad.</p>`;
  if (part.package === 'amoled175') editor += amoledEditor(c.props);
  if (m.type === 'battery') editor += `<p>Tensión nominal <b>${m.v} V</b> · resistencia interna ${m.r_int} Ω</p>`;
  if (m.type === 'generic') editor += '<p class="warn-text">Pieza sin modelo eléctrico: se conecta pero aún no se simula.</p>';
  if (m.type === 'module') editor += moduleEditor(c, part);
  const lim = Object.entries(part.limits || {}).map(([k, v]) => `<li>${esc(k)}: <b>${esc(v)}</b></li>`).join('');
  box.innerHTML = `<h3>${esc(part.name)}</h3>
    <p class="muted">${esc(PACKAGES[part.package]?.label || part.package)} · modelo ${esc(m.type)}${c.burned ? ' · <b class="err">QUEMADA</b>' : ''}</p>
    ${editor}
    <h4>Pines</h4><ul class="pins">${part.pins.map((p, i) => `<li><b>${esc(p.id)}</b> ${esc(p.name)} → ${esc(HOLES.get(c.holes[i])?.label)}</li>`).join('')}</ul>
    ${part.pads?.length ? `<h4>Pads y conectores</h4><p class="muted">Se sueldan cables: en modo cable (W) haz clic sobre ellos (están en la cara inferior; usa la vista Inferior del cubo).</p><ul class="pins">${part.pads.map((pd) => { const n = wiresOfComp(c.id).filter((w) => w.a === `pad:${c.id}:${pd.id}` || w.b === `pad:${c.id}:${pd.id}`).length; return `<li><b>${esc(pd.id)}</b> ${esc(pd.name)}${n ? ` · <span class="ok-text">${n} cable${n > 1 ? 's' : ''}</span>` : ''}</li>`; }).join('')}</ul>` : ''}
    ${lim ? `<h4>Límites (ficha)</h4><ul class="pins">${lim}</ul>` : ''}
    ${part.datasheet ? `<p><a href="${esc(part.datasheet)}" target="_blank" rel="noopener">Ficha técnica ↗</a></p>` : ''}
    ${part.notes ? `<p class="muted">${esc(part.notes)}</p>` : ''}
    <div id="live"></div>
    <div class="row"><button id="pMove">Mover (M)</button>${c.burned ? '<button id="pFix">Sustituir pieza</button>' : ''}<button id="pDel" class="danger">Eliminar (Supr)</button></div>`;
  $('#pRes')?.addEventListener('change', (e) => {
    pushHistory();
    c.props.resistance = Math.max(1, Number(e.target.value) || 1);
    removeCompMesh(c.id); addCompMesh(c); circuitChanged(); updateSelectionVisuals(); renderProps();
  });
  $('#pPos')?.addEventListener('input', (e) => { c.props.position = Number(e.target.value); });
  bindAmoledEditor(c.props);
  $('#pToggle')?.addEventListener('click', () => { c.props.state = c.props.state ? 0 : 1; renderProps(); });
  $('#pLux')?.addEventListener('input', (e) => { c.props.lux = 10 ** Number(e.target.value); $('#pLuxV').textContent = `${c.props.lux < 10 ? c.props.lux.toFixed(1) : Math.round(c.props.lux)} lux`; });
  $('#pTemp')?.addEventListener('input', (e) => { c.props.temp = Number(e.target.value); $('#pTempV').textContent = `${c.props.temp.toFixed(1)} °C`; });
  bindModuleEditor(c, part);
  $('#pMove').onclick = moveSelected;
  $('#pDel').onclick = deleteSelection;
  $('#pFix')?.addEventListener('click', () => { c.burned = false; removeCompMesh(c.id); addCompMesh(c); updateSelectionVisuals(); warnings.delete(`burn-${c.id}`); renderWarnings(); renderProps(); });
  renderLive();
}

// Mandos de los módulos (definidos en behaviors.js)
function ctlValueText(ctl, v) {
  if (ctl.type === 'log') return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${ctl.unit}`;
  const dec = ctl.step >= 1 ? 0 : ctl.step >= 0.1 ? 1 : 2;
  return `${Number(v).toFixed(dec)}${ctl.unit ? ' ' + ctl.unit : ''}`;
}
function moduleEditor(c, part) {
  const beh = behaviorOf(part);
  if (!beh) return '';
  let h = '';
  (beh.controls || []).forEach((ctl, i) => {
    const v = c.props[ctl.key] ?? ctl.def;
    if (ctl.type === 'range') h += `<label>${esc(ctl.label)}: <b id="mc${i}v">${ctlValueText(ctl, v)}</b><input type="range" data-mc="${i}" min="${ctl.min}" max="${ctl.max}" step="${ctl.step}" value="${v}"></label>`;
    else if (ctl.type === 'log') h += `<label>${esc(ctl.label)}: <b id="mc${i}v">${ctlValueText(ctl, v)}</b><input type="range" data-mc="${i}" min="${ctl.min}" max="${ctl.max}" step="${ctl.step}" value="${v > 0 ? Math.log10(v) : ctl.min}"></label>`;
    else if (ctl.type === 'check') h += `<label><input type="checkbox" data-mc="${i}" ${v ? 'checked' : ''}> ${esc(ctl.label)}</label>`;
    else if (ctl.type === 'text') h += `<label>${esc(ctl.label)} <input type="text" data-mc="${i}" value="${esc(String(v ?? ''))}"></label>`;
    else if (ctl.type === 'select') h += `<label>${esc(ctl.label)} <select data-mc="${i}">${ctl.options.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    else if (ctl.type === 'hold') h += `<div class="row"><button class="hold" data-mc="${i}">${esc(ctl.label)}</button><span class="muted">mantén pulsado</span></div>`;
    else if (ctl.type === 'actions') h += `<div class="row">${ctl.actions.map((a) => `<button data-act="${esc(a.id)}">${esc(a.label)}</button>`).join('')}</div>`;
    else if (ctl.type === 'send') h += `<div class="row"><input type="text" data-send="${i}" placeholder="${esc(ctl.label)}" style="flex:1"><button data-sendbtn="${i}">Enviar</button></div>`;
    else if (ctl.type === 'remote') {
      const r = IR_REMOTES[c.props.remote || 'kit17'] || IR_REMOTES.kit17;
      h += `<div class="irremote" style="grid-template-columns:repeat(${r.cols},1fr)">${r.keys.map(([lbl, cmd]) => (cmd < 0 ? '<span></span>' : `<button class="hold" data-ir="${cmd}" data-irl="${esc(lbl)}">${esc(lbl)}</button>`)).join('')}</div><p class="muted">Mantén pulsada una tecla para que el mando mande repeticiones.</p>`;
    }
    else if (ctl.type === 'keypad') h += `<div class="keypad">${ctl.keys.map((k, n) => (k ? `<button class="hold" data-key="${n}">${esc(k)}</button>` : '<span></span>')).join('')}</div><p class="muted">Mantén pulsada una tecla (puedes usar el ratón).</p>`;
  });
  return h;
}
function bindModuleEditor(c, part) {
  const beh = behaviorOf(part);
  if (!beh) return;
  const box = $('#props');
  box.querySelectorAll('[data-mc]').forEach((el) => {
    const ctl = beh.controls[Number(el.dataset.mc)];
    if (ctl.type === 'hold') {
      const set = (v) => { c.props[ctl.key] = v; el.classList.toggle('active', v); };
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); set(true); });
      el.addEventListener('pointerup', () => set(false));
      el.addEventListener('pointercancel', () => set(false));
      return;
    }
    el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      let v;
      if (ctl.type === 'check') v = el.checked;
      else if (ctl.type === 'select' || ctl.type === 'text') v = el.value;
      else if (ctl.type === 'log') v = Number(el.value) <= ctl.min ? 0 : 10 ** Number(el.value);
      else v = Number(el.value);
      c.props[ctl.key] = v;
      const out = $(`#mc${el.dataset.mc}v`);
      if (out) out.textContent = ctlValueText(ctl, v);
      if (ctl.rerender || (ctl.key === 'remote' && beh.mcu === 'ir')) renderProps();   // otro mando: otras teclas
    });
  });
  box.querySelectorAll('[data-sendbtn]').forEach((btn) => {
    const inp = box.querySelector(`[data-send="${btn.dataset.sendbtn}"]`);
    const ctl = (beh.controls || [])[+btn.dataset.sendbtn];
    const go = () => { if (!inp.value) return; beh.action?.(c, ctl?.id || 'send', (c._bs ||= {}), inp.value + (ctl?.raw ? '' : '\n')); inp.value = ''; renderLive(); };
    btn.addEventListener('click', go);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
  box.querySelectorAll('[data-act]').forEach((el) => {
    el.addEventListener('click', () => beh.action?.(c, el.dataset.act, (c._bs ||= {})));
  });
  box.querySelectorAll('[data-ir]').forEach((el) => {
    const down = (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); c.props.irLast = { cmd: Number(el.dataset.ir), label: el.dataset.irl }; c.props.irSeq = ((c.props.irSeq || 0) + 1) & 0xffff; c.props.irHeld = true; el.classList.add('active'); };
    const up = () => { c.props.irHeld = false; el.classList.remove('active'); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  box.querySelectorAll('[data-key]').forEach((el) => {
    const bit = 1 << Number(el.dataset.key);
    const set = (v) => { c.props.keys = v ? (c.props.keys || 0) | bit : (c.props.keys || 0) & ~bit; el.classList.toggle('active', v); };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); set(true); });
    el.addEventListener('pointerup', () => set(false));
    el.addEventListener('pointercancel', () => set(false));
  });
}

function amoledEditor(props) {
  const lv = props.lipoV ?? 3.9;
  return `<label><input type="checkbox" id="pUsb" ${props.usb !== false ? 'checked' : ''}> USB-C conectado (alimenta la placa: 5 V en VBUS y 3,3 V en 3V3)</label>
    <label><input type="checkbox" id="pLipo" ${props.lipo !== false ? 'checked' : ''}> Batería LiPo en el conector BAT (simulada, si no cableas nada en BAT+)</label>
    <label>Tensión de la batería: <b id="pLipoVv">${lv.toFixed(2)} V</b><input type="range" id="pLipoV" min="3.0" max="4.2" step="0.01" value="${lv}"></label>
    <label><input type="checkbox" id="pSpk" ${props.spk !== false ? 'checked' : ''}> Altavoz en el conector SPK (oyes el audio del firmware)</label>
    <label>Volumen: <b id="pSpkVolv">${Math.round((props.spkVol ?? 0.8) * 100)} %</b><input type="range" id="pSpkVol" min="0" max="1" step="0.05" value="${props.spkVol ?? 0.8}"></label>
    <p class="muted">Pulsa <b>PWR</b> para encender y mantenlo 4 s para apagar. Si mantienes <b>BOOT</b> al encender, entra en modo descarga. Haz clic o arrastra sobre la pantalla para simular el táctil.</p>
    <label>Vista previa de tu interfaz (PNG/JPG de 466×466): <input type="file" id="pScreenImg" accept="image/*"></label>
    ${props.screenImage ? '<button id="pScreenClr">Quitar imagen</button>' : ''}`;
}
function bindAmoledEditor(props) {
  $('#pUsb')?.addEventListener('change', (e) => { props.usb = e.target.checked; });
  $('#pLipo')?.addEventListener('change', (e) => { props.lipo = e.target.checked; });
  $('#pSpk')?.addEventListener('change', (e) => { props.spk = e.target.checked; });
  $('#pSpkVol')?.addEventListener('input', (e) => { props.spkVol = Number(e.target.value); $('#pSpkVolv').textContent = `${Math.round(props.spkVol * 100)} %`; });
  $('#pLipoV')?.addEventListener('input', (e) => { props.lipoV = Number(e.target.value); $('#pLipoVv').textContent = `${props.lipoV.toFixed(2)} V`; });
  $('#pScreenImg')?.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    // Se reescala a 466×466 para guardarla dentro del proyecto sin que pese demasiado
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 466;
      cv.getContext('2d').drawImage(img, 0, 0, 466, 466);
      props.screenImage = cv.toDataURL('image/png');
      URL.revokeObjectURL(img.src);
      renderProps();
    };
    img.src = URL.createObjectURL(f);
  });
  $('#pScreenClr')?.addEventListener('click', () => { delete props.screenImage; renderProps(); });
}

// Sin selección: información y controles del core
function renderCoreProps(box) {
  const def = core.def;
  let editor = '';
  if (def.id === 'esp32s3-amoled') editor += amoledEditor(state.coreProps);
  if (def.id === 'bench') {
    const v = state.coreProps.benchV ?? 5, i = state.coreProps.benchI ?? 1;
    editor += `<label>Tensión: <b id="pBVv">${v.toFixed(2)} V</b><input type="range" id="pBV" min="0" max="30" step="0.05" value="${v}"></label>
      <label>Límite de corriente: <b id="pBIv">${i.toFixed(2)} A</b><input type="range" id="pBI" min="0.01" max="3" step="0.01" value="${i}"></label>`;
  }
  const dmg = [...damagedPins];
  box.innerHTML = `<h3>🧠 ${esc(def.name)}</h3>
    <p class="muted">${esc(def.mcu)}</p>
    <p>${esc(def.description)}</p>
    <p>${def.emulation ? '<span class="ok-text">✓ Firmware emulado</span>' : '<span class="warn-text">Firmware aún no emulado: el circuito eléctrico sí se simula</span>'}</p>
    ${editor}
    ${dmg.length ? `<p class="err">Pines dañados: ${dmg.map(esc).join(', ')}</p>` : ''}
    <div class="row"><button id="pCore">Cambiar core…</button></div>
    <p class="muted">Selecciona una pieza o un cable para ver sus propiedades.</p>`;
  bindAmoledEditor(state.coreProps);
  $('#pBV')?.addEventListener('input', (e) => { state.coreProps.benchV = Number(e.target.value); power.cc = false; $('#pBVv').textContent = `${state.coreProps.benchV.toFixed(2)} V`; });
  $('#pBI')?.addEventListener('input', (e) => { state.coreProps.benchI = Number(e.target.value); power.cc = false; $('#pBIv').textContent = `${state.coreProps.benchI.toFixed(2)} A`; });
  $('#pCore').onclick = () => openCoreDialog('change');
}

function renderLive() {
  const el = $('#live');
  const s = single();
  if (!el || !s || !lastResult) return;
  const { res } = lastResult;
  if (s.type === 'comp') {
    const c = state.components.find((x) => x.id === s.id);
    if (!c || !c._v) return;
    const part = compPart(c);
    let html = '<h4>Medidas</h4><ul class="pins">';
    html += part.pins.map((p, i) => `<li>V(${esc(p.id)}) = <b>${(c._v[i] ?? 0).toFixed(3)} V</b></li>`).join('');
    html += Object.entries(c._padV || {}).map(([k, v]) => `<li>V(${esc(k)}) = <b>${v.toFixed(3)} V</b></li>`).join('');
    const t = part.model?.type;
    if (['led', 'diode', 'zener', 'resistor', 'ldr', 'ntc', 'battery'].includes(t)) html += `<li>Corriente = <b>${mA(c._current)}</b></li>`;
    if (t === 'leds') html += (part.model.diodes || []).map((d, i) => `<li>${esc(d.seg || ['R', 'G', 'B'][i] || `LED ${i + 1}`)}: <b>${mA(c._jI?.[i] || 0)}</b></li>`).join('');
    if (['resistor', 'pot', 'ldr', 'ntc', 'zener'].includes(t)) html += `<li>Potencia = <b>${(c._power * 1000).toFixed(1)} mW</b></li>`;
    if (t === 'ldr' || t === 'ntc') html += `<li>Resistencia actual = <b>${formatOhms(sensorResistance(part.model, c.props))}</b></li>`;
    if (t === 'capacitor') html += `<li>Tensión = <b>${(c._vcap ?? 0).toFixed(3)} V</b></li><li>Corriente de carga = <b>${((c._current || 0) * 1000).toFixed(2)} mA</b></li>`;
    if (t === 'resistor') html += `<li>Valor = <b>${formatOhms(c.props.resistance ?? part.model.resistance)}</b></li>`;
    if (t === 'module') for (const line of behaviorOf(part)?.live?.(c, c._bs || {}) || []) html += `<li>${line}</li>`;
    const REG = { corte: 'corte (apagado)', activa: 'activa (amplifica)', saturacion: t === 'bjt' ? 'saturación (interruptor cerrado)' : 'saturación (fuente de corriente)', ohmica: 'óhmica (interruptor cerrado)', diodo: 'conduce el diodo interno' };
    if (t === 'bjt' && c._ic !== undefined) {
      html += `<li>Zona: <b>${REG[c._region] || c._region}</b></li>`;
      html += `<li>Vbe = <b>${c._vbe.toFixed(3)} V</b> · Vce = <b>${c._vce.toFixed(3)} V</b></li>`;
      html += `<li>Ic = <b>${mA(c._ic)}</b> · Ib = <b>${Math.abs(c._ib) < 1e-3 ? (c._ib * 1e6).toFixed(1) + ' µA' : mA(c._ib)}</b>${c._hfe ? ` · Ic/Ib = <b>${c._hfe.toFixed(0)}</b>` : ''}</li>`;
      html += `<li>Potencia = <b>${(c._power * 1000).toFixed(1)} mW</b></li>`;
    }
    if (t === 'mosfet' && c._id !== undefined) {
      html += `<li>Zona: <b>${REG[c._region] || c._region}</b></li>`;
      html += `<li>Vgs = <b>${c._vgs.toFixed(2)} V</b> (umbral ${part.model.vth} V) · Vds = <b>${c._vds.toFixed(3)} V</b></li>`;
      html += `<li>Id = <b>${mA(c._id)}</b>${c._rds ? ` · Rds = <b>${formatOhms(c._rds)}</b>` : ''}</li>`;
      html += `<li>Potencia = <b>${(c._power * 1000).toFixed(1)} mW</b></li>`;
    }
    el.innerHTML = html + '</ul>';
  } else {
    const w = state.wires.find((x) => x.id === s.id);
    if (!w || !net) return;
    const key = net.netKeyOf(w.a);
    const idx = key === net.gndKey ? -1 : net.nodeOf(key);
    el.innerHTML = `<h4>Medidas</h4><p>Tensión del nodo: <b>${(res.volt(idx) ?? 0).toFixed(3)} V</b></p>`;
  }
}

// ---------------------------------------------------------------- biblioteca (paleta)
async function loadLibrary() {
  const parts = await fetch('/api/parts').then((r) => r.json());
  library = new Map(parts.map((p) => [p.id, p]));
  renderPalette();
  topologyDirty = true;
}

const openCats = new Set(['optoelectronica']);
function renderPalette() {
  const q = $('#search').value.trim().toLowerCase();
  const byCat = {};
  for (const p of library.values()) {
    if (q && !`${p.name} ${p.id} ${p.category}`.toLowerCase().includes(q)) continue;
    (byCat[p.category] ||= []).push(p);
  }
  const CAT_NAMES = { placas: 'Placas', pasivos: 'Pasivos', optoelectronica: 'Optoelectrónica', entrada: 'Entrada', semiconductores: 'Semiconductores', 'circuitos-integrados': 'Circuitos integrados', sensores: 'Sensores', modulos: 'Módulos', pantallas: 'Pantallas', comunicaciones: 'Comunicaciones', potencia: 'Potencia y motores', actuadores: 'Actuadores', alimentacion: 'Alimentación', otros: 'Otros' };
  const order = Object.keys(CAT_NAMES);
  const entries = Object.entries(byCat).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  $('#palette').innerHTML = entries.map(([cat, list]) => `<details${q || openCats.has(cat) ? ' open' : ''} data-cat="${esc(cat)}"><summary>${esc(CAT_NAMES[cat] || cat)} <small>(${list.length})</small></summary>${list.map((p) =>
    `<button class="part" data-id="${esc(p.id)}" title="${esc(p.notes || p.name)}"><span>${esc(p.name)}</span><small>${esc(p.package)}${p.model?.type === 'generic' ? ' · sin simular' : ''}</small></button>`).join('')}</details>`).join('')
    || '<p class="muted">Nada coincide.</p>';
  document.querySelectorAll('#palette .part').forEach((b) => { b.onclick = () => startPlacing(library.get(b.dataset.id)); });
  document.querySelectorAll('#palette details').forEach((d) => d.addEventListener('toggle', () => {
    if (q) return;
    if (d.open) openCats.add(d.dataset.cat); else openCats.delete(d.dataset.cat);
  }));
}
$('#search').oninput = renderPalette;

// ---------------------------------------------------------------- proyectos
function serialize() {
  return {
    version: 3, name: state.name, code: state.code, core: state.core, coreProps: state.coreProps, corePos: state.corePos || { dx: 0, dz: 0 }, board: state.board, beginner: state.beginner, firmware: state.firmware, notes: state.notes || '',
    components: state.components.map(({ id, partId, anchor, rot, props, holes }) => ({ id, partId, anchor, rot, props, holes })),
    wires: state.wires.map(({ id, a, b, color, via }) => ({ id, a, b, color, ...(via?.length ? { via } : {}) })),
    parts: Object.fromEntries([...new Set(state.components.map((c) => c.partId))].map((id) => [id, library.get(id)])), // copia por si se borra de la biblioteca
  };
}

function loadProject(p) {
  stopSim();
  for (const [id, part] of Object.entries(p.parts || {})) if (part && !library.has(id)) library.set(id, part);
  state.name = p.name || 'sin-titulo';
  state.coreProps = { ...(p.coreProps || {}) };
  state.corePos = { dx: Math.round(p.corePos?.dx || 0), dz: Math.round(p.corePos?.dz || 0) };
  state.beginner = p.beginner ?? state.beginner;
  state.board = { cols: p.board?.cols ?? 30, rails: p.board?.rails ?? true }; state.board.boards = normalizeBoards(p.board?.boards, state.board.rails);   // proyectos antiguos: 30 columnas
  configureBreadboard(state.board);
  scene.remove(breadboard); breadboard = buildBreadboard(); scene.add(breadboard);
  collectBbMats(); fromBelow = null;
  setCore(p.core || 'uno');                                 // proyectos antiguos: Arduino Uno
  controls.target.copy(HOME.target);
  camera.position.copy(HOME.target).addScaledVector(HOME.dir, HOME.dist);
  controls.update();
  state.code = p.code ?? core.def.defaultCode;
  state.firmware = p.firmware || null;
  state.notes = p.notes || '';
  renderFwPanel();
  state.components = (p.components || []).filter((c) => library.has(c.partId) && c.holes.every((h) => HOLES.has(h))).map((c) => ({ ...c, props: c.props || {} }));
  // compatibilidad: los cables antiguos usaban "uno:D13"
  state.wires = (p.wires || []).map((w) => ({ ...w, a: w.a.replace(/^uno:/, 'core:'), b: w.b.replace(/^uno:/, 'core:') }))
    .filter((w) => endpointExists(w.a) && endpointExists(w.b));
  $('#projName').value = state.name;
  $('#code').value = state.code;
  sel.clear();
  warnings.clear(); renderWarnings();
  rebuildScene();
  renderProps();
  renderPalette();
  renderBasePanel();
  resetHistory();
}

async function saveProject() {
  state.name = $('#projName').value.trim() || 'sin-titulo';
  const r = await fetch(`/api/projects/${encodeURIComponent(state.name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(serialize()) });
  toast(r.ok ? `Guardado en el servidor: ${state.name}` : 'No se pudo guardar', r.ok ? 'info' : 'error');
  refreshProjectList();
}

async function refreshProjectList() {
  const list = await fetch('/api/projects').then((r) => r.json()).catch(() => []);
  $('#projList').innerHTML = '<option value="">Abrir proyecto…</option>' + list.map((p) => `<option>${esc(p.name)}</option>`).join('');
}

// ---- diálogo de nuevo proyecto / cambio de core
let coreDialogMode = 'new';
let chosenCore = 'uno';
function openCoreDialog(modeArg) {
  coreDialogMode = modeArg;
  chosenCore = modeArg === 'change' ? state.core : 'uno';
  const dlg = $('#coreDialog');
  $('#coreDlgTitle').textContent = modeArg === 'change' ? 'Cambiar el core del proyecto' : 'Nuevo proyecto';
  $('#coreDlgName').parentElement.style.display = modeArg === 'change' ? 'none' : '';
  $('#coreDlgName').value = modeArg === 'change' ? state.name : '';
  $('#coreDlgOk').textContent = modeArg === 'change' ? 'Cambiar core' : 'Crear proyecto';
  $('#coreCards').innerHTML = CORE_ORDER.map((id) => {
    const d = CORES[id];
    return `<button type="button" class="core-card${id === chosenCore ? ' chosen' : ''}" data-core="${id}">
      <b>${esc(d.name)}</b><small>${esc(d.mcu)}</small><span>${esc(d.description)}</span>
      <em class="${d.emulation ? 'ok-text' : 'warn-text'}">${d.emulation ? '✓ Firmware emulado' : 'Solo circuito (firmware pendiente)'}</em></button>`;
  }).join('');
  document.querySelectorAll('.core-card').forEach((b) => {
    b.onclick = () => { chosenCore = b.dataset.core; document.querySelectorAll('.core-card').forEach((x) => x.classList.toggle('chosen', x === b)); };
    b.ondblclick = () => confirmCoreDialog();
  });
  dlg.showModal();
}
function confirmCoreDialog() {
  const dlg = $('#coreDialog');
  dlg.close();
  if (coreDialogMode === 'new') {
    const name = $('#coreDlgName').value.trim() || 'sin-titulo';
    loadProject({ name, core: chosenCore, code: CORES[chosenCore].defaultCode, components: [], wires: [] });
    toast(`Proyecto «${name}» con ${CORES[chosenCore].name} y protoboard`);
    return;
  }
  changeCore(chosenCore);
}
function changeCore(id) {
  if (id === state.core) return;
  pushHistory();
  const oldCode = state.code, oldDefault = core.def.defaultCode;
  state.coreProps = {};
  state.corePos = { dx: 0, dz: 0 };
  setCore(id);
  const before = state.wires.length;
  state.wires = state.wires.filter((w) => endpointExists(w.a) && endpointExists(w.b));
  if (oldCode === oldDefault) { state.code = core.def.defaultCode; $('#code').value = state.code; }
  sel.clear();
  rebuildScene();
  renderProps();
  renderBasePanel();
  const removed = before - state.wires.length;
  toast(`Core cambiado a ${core.def.name}${removed ? ` · se han quitado ${removed} cables que iban a pines que ya no existen` : ''} (Ctrl+Z para deshacer)`);
}
$('#coreDlgOk').onclick = (e) => { e.preventDefault(); confirmCoreDialog(); };
$('#coreDlgCancel').onclick = (e) => { e.preventDefault(); $('#coreDialog').close(); };
$('#btnCore').onclick = () => openCoreDialog('change');

$('#projList').onchange = async (e) => {
  if (!e.target.value) return;
  const p = await fetch(`/api/projects/${encodeURIComponent(e.target.value)}`).then((r) => r.json());
  loadProject(p);
  e.target.value = '';
};
$('#btnSave').onclick = saveProject;
$('#btnNew').onclick = () => openCoreDialog('new');
$('#btnExample').onclick = () => loadProject(EXAMPLE);
$('#btnRun').onclick = runSim;
$('#btnStop').onclick = () => { stopSim(); toast('Simulación detenida'); };
$('#btnWire').onclick = () => setMode(mode === 'wire' ? 'select' : 'wire');
$('#wireColor').oninput = (e) => { wireColor = e.target.value; };
$('#code').oninput = (e) => { state.code = e.target.value; };
$('#code').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const t = e.target, s = t.selectionStart;
    t.value = t.value.slice(0, s) + '  ' + t.value.slice(t.selectionEnd);
    t.selectionStart = t.selectionEnd = s + 2;
    state.code = t.value;
  }
});
$('#serialIn').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (runner) { runner.serialWrite(e.target.value + '\n'); e.target.value = ''; }
  else if (fwCtl?.serial(e.target.value + '\n')) { appendSerial(`> ${e.target.value}\n`); e.target.value = ''; }
});
$('#btnLib').onclick = async () => {
  const name = prompt('Nombre de la librería de Arduino a instalar (p. ej. "Servo" o "DHT sensor library")');
  if (!name) return;
  $('#compileLog').textContent = `Instalando ${name}…`;
  const r = await fetch('/api/libraries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).then((x) => x.json());
  $('#compileLog').textContent = r.log;
};

// pestañas
function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${name}`));
  if (name === 'schem') drawSchematic();
}

// ---------------------------------------------------------------- vista de esquema
let v2dMode = 'bb';
const V2D_HELP = {
  bb: 'La protoboard vista desde arriba, con los cables en su color. Clic en una pieza o un cable para seleccionarlo.',
  classic: 'Esquema clásico: alimentación arriba y GND abajo, cada red es una línea horizontal y las piezas van entre sus redes. Pasa el ratón por una línea para resaltar su red; las tensiones son las de la simulación.',
  wires: 'Esquema en fila: cada red de señal tiene su pista; GND (verde) y la alimentación (rojo) van con su símbolo. Las tensiones son las de la simulación.',
  labels: 'Esquema con etiquetas: los terminales con la misma etiqueta están unidos. Pasa el ratón por una etiqueta para ver toda su red.',
};
function svg2d(mode, cols = 2) {
  const volt = lastResult?.res?.volt ? (n) => lastResult.res.volt(n) : null;
  const args = { components: state.components, corePins: [...core.pins.values()], coreName: core.def.name, nodeOf: (k) => net.nodeOf(k), volt: volt || (() => null), selected: sel, cols };
  if (mode === 'bb') return renderBreadboard2D({ holes: HOLES, corePins: [...core.pins.values()], coreName: core.def.name, components: state.components.filter((c) => c.part), wires: state.wires, endpointPos: (ep) => { try { return endpointPos(ep); } catch { return null; } }, selected: sel });
  if (mode === 'wires') return renderSchematicWires(args);
  if (mode === 'classic') return renderSchematicClassic(args);
  return renderSchematic(args);
}
function drawSchematic(box = $('#schem'), cols = 2) {
  if (!box || !net) return;
  const volt = lastResult?.res?.volt ? (n) => lastResult.res.volt(n) : null;
  const svg = svg2d(v2dMode, cols);
  // solo se redibuja si cambia el montaje o la selección; las tensiones se actualizan aparte
  if (svg !== box._key) { box._key = svg; box.innerHTML = svg; }
  updateSchematicVolts(box, volt);
}
setInterval(() => {
  if ($('#tab-schem')?.classList.contains('active')) drawSchematic();
  if ($('#schemDialog')?.open) drawSchematic($('#schemBig'), 4);
}, 500);
for (const id of ['#schem', '#schemBig']) {
  $(id)?.addEventListener('click', (e) => {
    const g = e.target.closest('[data-comp]'), w = e.target.closest('[data-wire]');
    if (g) setSelection([`c:${g.dataset.comp}`]);
    else if (w) setSelection([`w:${w.dataset.wire}`]);
  });
  $(id)?.addEventListener('mouseover', (e) => {
    const n = e.target.closest('[data-net]')?.dataset.net;
    $(id).querySelectorAll('[data-net]').forEach((el) => el.classList.toggle('hl', !!n && el.dataset.net === n));
  });
}
document.querySelectorAll('[data-v2d]').forEach((b) => b.addEventListener('click', () => {
  v2dMode = b.dataset.v2d;
  document.querySelectorAll('[data-v2d]').forEach((x) => x.classList.toggle('active', x === b));
  $('#v2dHelp').textContent = V2D_HELP[v2dMode];
  drawSchematic();
}));
$('#v2dHelp') && ($('#v2dHelp').textContent = V2D_HELP.bb);
$('#schemOpen')?.addEventListener('click', () => { $('#schemDialog').showModal(); $('#schemBig')._key = ''; drawSchematic($('#schemBig'), 4); });
document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

// ---------------------------------------------------------------- ficha del proyecto
// Abre una página aparte con la ficha (imprimible a PDF y descargable en Markdown).
function staticSvg(mode, cols) {
  const div = document.createElement('div');
  div.innerHTML = svg2d(mode, cols);
  const volt = lastResult?.res?.volt ? (n) => lastResult.res.volt(n) : null;
  updateSchematicVolts(div, volt);
  const svg = div.querySelector('svg');
  if (!svg) return '';
  svg.querySelectorAll('.sel').forEach((e) => e.classList.remove('sel'));
  const vb = svg.viewBox.baseVal;
  if (vb && !svg.getAttribute('width')) { svg.setAttribute('width', Math.round(vb.width * (mode === 'bb' ? 4 : 1))); svg.setAttribute('height', Math.round(vb.height * (mode === 'bb' ? 4 : 1))); }
  else if (vb) svg.setAttribute('height', Math.round(vb.height));
  return svg.outerHTML;
}
// ---- exportar la vista 2D: SVG autónomo (con fondo) o PNG a doble resolución
const LIGHT_CSS = `.sw{stroke:#37474f}.sw2{stroke:#37474f}.sw.pwr{stroke:#e53935}.sw.gnd{stroke:#43a047}.arw{fill:#37474f}
.sb{fill:#fff;stroke:#37474f}.cb{fill:#e8f5e9;stroke:#2e7d32}.ct2{fill:#1b5e20}.pn{fill:#455a64}.cn,.rf{fill:#263238}.rv{fill:#546e7a}
.gs{stroke:#2e7d32}.gt{fill:#2e7d32}.pt{fill:#c62828}.tl{fill:#1565c0}.classic .v{fill:#b26a00}.jd{fill:#263238}.nc{stroke:#e64a19}.sp{fill:#e65100}.ct{fill:#1b5e20}`;
function exportSvg(mode, light) {
  let svg = staticSvg(mode, mode === 'labels' ? 3 : undefined);
  if (!svg) return '';
  const vb = svg.match(/viewBox="([\d.\s-]+)"/)?.[1].split(/\s+/).map(Number) || [0, 0, 100, 100];
  const bg = mode === 'bb' ? '' : `<rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="${light ? '#ffffff' : '#11161a'}"/>`;
  const css = light && mode !== 'bb' ? `<style>${LIGHT_CSS}</style>` : '';
  svg = svg.replace(/(<svg[^>]*>)/, `$1${bg}`).replace(/<\/svg>\s*$/, `${css}</svg>`);
  if (!/xmlns=/.test(svg)) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return svg;
}
function v2dFileName(ext) {
  const nm = { bb: 'protoboard', classic: 'esquema', wires: 'esquema-fila', labels: 'etiquetas' }[v2dMode] || 'vista';
  return `${(state.name || 'proyecto').replace(/[^\w.-]+/g, '_')}-${nm}.${ext}`;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('#v2dSvg')?.addEventListener('click', () => {
  const svg = exportSvg(v2dMode, $('#v2dLight').checked);
  if (!svg) { toast('No hay nada que exportar todavía', 'warn'); return; }
  download(new Blob([svg], { type: 'image/svg+xml' }), v2dFileName('svg'));
});
$('#v2dPng')?.addEventListener('click', () => {
  const svg = exportSvg(v2dMode, $('#v2dLight').checked);
  if (!svg) { toast('No hay nada que exportar todavía', 'warn'); return; }
  const img = new Image();
  img.onload = () => {
    const k = v2dMode === 'bb' ? 1 : 2, cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    cv.toBlob((b) => download(b, v2dFileName('png')), 'image/png');
  };
  img.onerror = () => toast('No he podido convertir la vista a PNG', 'error');
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
});
window.__exportSvg = exportSvg;
function capture3D() {
  // se renderiza a 1200×750 (apaisado) con la misma cámara y se vuelve al tamaño de la pantalla
  const size = renderer.getSize(new THREE.Vector2()), ratio = renderer.getPixelRatio();
  try {
    renderer.setPixelRatio(1); renderer.setSize(1200, 750, false);
    // cámara encuadrada en el montaje, desde la misma dirección que la vista actual
    const box = new THREE.Box3().setFromObject(breadboard).union(new THREE.Box3().setFromObject(core.group));
    for (const l of [compLayer, wireLayer]) if (l.children.length) box.union(new THREE.Box3().setFromObject(l));
    const ctr = box.getCenter(new THREE.Vector3()), rad = box.getBoundingSphere(new THREE.Sphere()).radius;
    const cam = camera.clone(); cam.aspect = 1200 / 750;
    const dir = camera.position.clone().sub(controls.target).normalize();
    const fitV = rad / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2)), fitH = fitV / Math.min(1, cam.aspect);
    cam.position.copy(ctr).addScaledVector(dir, Math.min(fitV, fitH) * 0.62);
    cam.lookAt(ctr); cam.near = 1; cam.far = 5000; cam.updateProjectionMatrix();
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL('image/jpeg', 0.88);
  } catch { return null; } finally {
    renderer.setPixelRatio(ratio); renderer.setSize(size.x, size.y, false);
    renderer.render(scene, camera);
  }
}
function openDatasheet() {
  state.name = $('#projName').value.trim() || state.name;
  if (!net || topologyDirty) simStep(1 / 60);     // netlist y solución al día (cada fotograma ya lo mantiene)
  const comps = state.components.filter((c) => c.part);
  const res = lastResult?.res, pins = lastResult?.pinStates || {};
  const corePins = [...core.pins.values()];
  const nodeOf = (k) => net.nodeOf(k);
  const prevSel = [...sel]; sel.clear();
  const m = datasheetModel({
    name: state.name, date: new Date().toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' }),
    core: { name: core.def.name, mcu: core.def.mcu, short: core.def.short },
    components: comps, holeLabel: (h) => HOLES.get(h)?.label ?? h, wires: state.wires, endpointLabel,
    corePins, nodeOf, netNames: netNames({ components: comps, corePins, nodeOf }),
    volt: res?.volt ? (n) => res.volt(n) : null,
    simulated: !!res, running: !!(runner || fwCtl),
    sources: res ? core.def.sources.filter((s) => s.when !== 'usb' || state.coreProps.usb !== false).map((s) => ({ label: s.label, v: res.netVolt?.(s.net) ?? s.v, i: Math.abs(res.srcCurrent?.[s.tag] ?? 0) })) : [],
    pinCurrents: res ? Object.entries(pins).filter(([, st]) => st.mode === 'out').map(([pin]) => ({ pin, i: Math.abs(res.srcCurrent?.[pin] ?? 0) })).filter((p) => p.i > 1e-5) : [],
    warnings: [...warnings.values()].sort((a, b) => ({ error: 0, warn: 1, info: 2 }[a.level] - { error: 0, warn: 1, info: 2 }[b.level])),
    code: core.def.emulation === 'wasm-gpio' && state.firmware ? '' : state.code,
    firmware: state.firmware?.name || state.firmware?.id || '',
    notes: state.notes || '',
    img3d: capture3D(),
    svgBB: staticSvg('bb'), svgWires: staticSvg('classic'), svgLabels: staticSvg('labels', 2),
  });
  for (const k of prevSel) sel.add(k);
  const w = window.open('', '_blank');
  if (!w) { toast('El navegador ha bloqueado la ventana de la ficha: permite las ventanas emergentes para esta web', 'warn'); return; }
  w.document.open(); w.document.write(datasheetHTML(m)); w.document.close();
}
async function setNotes(text) {
  state.notes = text;
  if (!state.name || state.name === 'sin-titulo') { toast('Notas añadidas al proyecto. Ponle nombre y guárdalo para conservarlas.'); return false; }
  await saveProject();
  return true;
}
$('#btnSheet')?.addEventListener('click', openDatasheet);


// ---------------------------------------------------------------- firmwares (ESP32-S3 AMOLED)
// Pestaña Código con el core AMOLED: subir el proyecto (.zip), elegirlo, ver/editar su
// código y recompilar en el servidor. El firmware elegido se guarda en el proyecto.
const fwCache = new Map();     // id → { meta, files, log }
let fwList = [];
let fwFile = null;             // archivo abierto en el editor
let fwDirty = false;

async function fetchFirmware(id) {
  const r = await fetch(`/api/fw/${encodeURIComponent(id)}`);
  if (!r.ok) { fwCache.delete(id); return null; }
  const info = await r.json();
  fwCache.set(id, info);
  return info;
}

async function refreshFirmwareList() {
  const r = await fetch('/api/fw').then((x) => x.json()).catch(() => ({ list: [] }));
  fwList = r.list || [];
  const warn = [];
  if (r.compiler === false) warn.push('⚠ El servidor no tiene el compilador (wasi-sdk): reconstruye la imagen.');
  if (!sabSupported()) {
    warn.push(window.isSecureContext ? `⚠ ${isolationProblem()}`
      : `⚠ Para ejecutar el firmware, el navegador exige HTTPS. Ahora entras por ${location.origin} (HTTP). ` +
        'Entra por una dirección https:// (proxy inverso con certificado o Tailscale) o, en Chrome, abre chrome://flags/#unsafely-treat-insecure-origin-as-secure, ' +
        `añade ${location.origin}, actívalo y reinicia Chrome. Subir y compilar sí funciona ya.`);
  }
  $('#fwCompiler').textContent = warn.join(' ');
  renderFwPanel();
}

// Por qué el navegador no permite SharedArrayBuffer (la emulación lo necesita)
function isolationProblem() {
  if (!window.isSecureContext) {
    return `La emulación necesita HTTPS (o localhost) y estás entrando por ${location.origin}. ` +
      'Entra por una dirección https:// o activa la excepción de Chrome (mira el panel Código).';
  }
  return 'El servidor no envía las cabeceras de aislamiento (COOP/COEP). Reconstruye la imagen Docker y recarga con Ctrl+F5.';
}

function fmtMB(b) { return b ? `${(b / 1048576).toFixed(b > 10485760 ? 0 : 1)} MB` : '0 MB'; }

async function renderFwPanel() {
  const sel = $('#fwSel');
  if (!sel) return;
  const cur = state.firmware?.id || '';
  sel.innerHTML = '<option value="">— elige un firmware —</option>' + fwList.map((m) =>
    `<option value="${esc(m.id)}"${m.id === cur ? ' selected' : ''}>${esc(m.name)}${m.ok ? '' : ' (sin compilar)'}</option>`).join('');
  if (cur && !fwList.some((m) => m.id === cur)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur)}" selected>${esc(state.firmware.name || cur)} (no está en el servidor)</option>`);
  const info = cur ? (fwCache.get(cur) || await fetchFirmware(cur)) : null;
  const has = !!info;
  for (const b of ['#fwBuild', '#fwDel', '#fwSdReset', '#fwNvsReset', '#fwFile', '#fwCode', '#fwSave']) $(b).disabled = !has;
  if (!info) {
    $('#fwInfo').innerHTML = cur ? '<span class="err">Ese firmware ya no existe en el servidor.</span>' : 'Sube la carpeta de tu proyecto comprimida en .zip (con el .ino y, si la tiene, tools/sdcard para la tarjeta SD).';
    $('#fwFile').innerHTML = '';
    $('#fwCode').value = '';
    fwFile = null;
    return;
  }
  const m = info.meta;
  const stale = m.ok && (m.runtime ?? 1) < (info.runtime ?? 1);
  $('#fwInfo').innerHTML = `<b>${esc(m.sketch || m.name)}</b> · ${m.ok ? '<span class="ok-text">✓ compilado</span>' : '<span class="err">✗ sin compilar</span>'}` +
    ` · SD: ${m.sdFrom ? `${esc(m.sdFrom)} (${fmtMB(m.sdBytes)})` : 'vacía'}` +
    (stale ? '<br><span class="err">Compilado con un simulador anterior: pulsa ⚙ Compilar para activar las tareas y el sonido.</span>' : '');
  $('#fwFile').innerHTML = info.files.map((f) => `<option${f === fwFile ? ' selected' : ''}>${esc(f)}</option>`).join('');
  if (!fwFile || !info.files.includes(fwFile)) { fwFile = info.files[0] || null; await loadFwFile(); }
  if (info.log && !$('#compileLog').dataset.fw) { $('#compileLog').textContent = info.log; $('#compileLog').dataset.fw = '1'; }
}

async function loadFwFile() {
  const id = state.firmware?.id;
  if (!id || !fwFile) { $('#fwCode').value = ''; return; }
  const t = await fetch(`/api/fw/${encodeURIComponent(id)}/file?p=${encodeURIComponent(fwFile)}`).then((r) => (r.ok ? r.text() : ''));
  $('#fwCode').value = t;
  fwDirty = false;
}

function chooseFirmware(id) {
  const m = fwList.find((x) => x.id === id);
  state.firmware = id ? { id, name: m?.name || id } : null;
  fwFile = null;
  $('#compileLog').dataset.fw = '';
  if (fwCtl) stopSim();
  renderFwPanel();
}

function uploadFirmware(file) {
  if (!/\.zip$/i.test(file.name)) { toast('Tiene que ser un archivo .zip', 'error'); return; }
  const log = $('#compileLog');
  log.dataset.fw = '1';
  const x = new XMLHttpRequest();
  x.open('POST', `/api/fw?name=${encodeURIComponent(file.name.replace(/\.zip$/i, ''))}`);
  x.setRequestHeader('Content-Type', 'application/zip');
  x.upload.onprogress = (e) => {
    if (e.lengthComputable) log.textContent = `Subiendo ${file.name}: ${Math.round((e.loaded / e.total) * 100)} % de ${fmtMB(e.total)}…`;
    if (e.loaded === e.total) log.textContent = `Subido. Descomprimiendo y compilando en el servidor (puede tardar un poco)…`;
  };
  x.onload = async () => {
    $('#fwUpload').disabled = false;
    let r = {};
    try { r = JSON.parse(x.responseText); } catch { /* */ }
    if (x.status !== 200) { log.textContent = r.error || `Error ${x.status}`; toast(r.error || 'No se pudo subir el proyecto', 'error'); return; }
    log.textContent = r.log || '';
    await refreshFirmwareList();
    chooseFirmware(r.meta.id);
    toast(r.meta.ok ? `«${r.meta.name}» compilado. Pulsa ▶ Ejecutar` : 'Proyecto subido, pero no compila: mira el registro', r.meta.ok ? 'info' : 'error');
  };
  x.onerror = () => { $('#fwUpload').disabled = false; log.textContent = 'Error de red al subir'; };
  $('#fwUpload').disabled = true;
  x.send(file);
}

async function buildFirmwareNow() {
  const id = state.firmware?.id;
  if (!id) return;
  if (fwDirty && fwFile) await saveFwFile();
  const btn = $('#fwBuild');
  btn.disabled = true;
  $('#compileLog').textContent = 'Compilando en el servidor…';
  const wasRunning = !!fwCtl;
  if (wasRunning) stopSim();
  try {
    const r = await fetch(`/api/fw/${encodeURIComponent(id)}/build`, { method: 'POST' }).then((x) => x.json());
    $('#compileLog').textContent = r.log || '';
    fwCache.delete(id);
    await refreshFirmwareList();
    if (r.ok) { toast('Compilado'); if (wasRunning) runFirmware(); } else toast('Error de compilación (mira el registro)', 'error');
  } finally { btn.disabled = false; }
}

async function saveFwFile() {
  const id = state.firmware?.id;
  if (!id || !fwFile) return;
  const r = await fetch(`/api/fw/${encodeURIComponent(id)}/file?p=${encodeURIComponent(fwFile)}`, { method: 'PUT', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: $('#fwCode').value });
  if (r.ok) fwDirty = false; else toast('No se pudo guardar el archivo', 'error');
}

$('#fwSel').onchange = (e) => chooseFirmware(e.target.value);
$('#fwUpload').onclick = () => $('#fwZip').click();
$('#fwZip').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadFirmware(f); };
$('#fwBuild').onclick = buildFirmwareNow;
$('#fwSave').onclick = async () => { await saveFwFile(); toast(`Guardado ${fwFile}`); };
$('#fwFile').onchange = async (e) => { if (fwDirty) await saveFwFile(); fwFile = e.target.value; loadFwFile(); };
$('#fwCode').oninput = () => { fwDirty = true; };
$('#fwCode').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    e.preventDefault();
    const t = e.target, s0 = t.selectionStart;
    t.value = t.value.slice(0, s0) + '  ' + t.value.slice(t.selectionEnd);
    t.selectionStart = t.selectionEnd = s0 + 2;
    fwDirty = true;
  }
  if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveFwFile().then(() => toast(`Guardado ${fwFile}`)); }
});
$('#fwDel').onclick = async () => {
  const id = state.firmware?.id;
  if (!id || !confirm('¿Borrar este firmware del servidor (código, SD y memoria)?')) return;
  stopSim();
  await fetch(`/api/fw/${encodeURIComponent(id)}`, { method: 'DELETE' });
  fwCache.delete(id);
  state.firmware = null;
  await refreshFirmwareList();
};
$('#fwSdReset').onclick = async () => {
  const id = state.firmware?.id;
  if (!id || !confirm('¿Dejar la tarjeta SD como venía en el proyecto? Se pierde lo que haya escrito el firmware.')) return;
  const wasRunning = !!fwCtl;
  stopSim();
  await fetch(`/api/fw/${encodeURIComponent(id)}/sd-reset`, { method: 'POST' });
  fwCache.delete(id);
  await refreshFirmwareList();
  toast('Tarjeta SD restaurada');
  if (wasRunning) runFirmware();
};
$('#fwNvsReset').onclick = async () => {
  const id = state.firmware?.id;
  if (!id || !confirm('¿Borrar la memoria de la placa (NVS/Preferences y hora del RTC)? Es como un borrado de fábrica.')) return;
  const wasRunning = !!fwCtl;
  stopSim();
  await fetch(`/api/fw/${encodeURIComponent(id)}/state`, { method: 'DELETE' });
  toast('Memoria de la placa borrada');
  if (wasRunning) runFirmware();
};

// ---------------------------------------------------------------- chat con Claude
let chatSession = localStorage.getItem('chatSession') || null;
function chatMsg(role, html) {
  const d = document.createElement('div');
  d.className = `msg ${role}`;
  d.innerHTML = html;
  $('#chatLog').appendChild(d);
  $('#chatLog').scrollTop = $('#chatLog').scrollHeight;
  return d;
}
function mdLite(text) {
  const parts = text.split(/```([\w+-]*)\n([\s\S]*?)```/g);
  let html = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) html += esc(parts[i]).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
    else if (i % 3 === 1) { /* etiqueta */ } else if (!/^part-json$/.test(parts[i - 1])) html += `<pre>${esc(parts[i])}</pre>`;
  }
  return html;
}
// ---- adjuntos del chat (fichas técnicas)
const MAX_FILE_MB = 25;
const OK_TYPES = /^(application\/pdf|image\/(png|jpeg|webp|gif)|text\/(plain|csv|markdown))$/;
let pendingFiles = [];
function guessType(f) {
  if (f.type) return f.type;
  const ext = f.name.split('.').pop().toLowerCase();
  return { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown' }[ext] || '';
}
function addFiles(list) {
  for (const f of list) {
    const type = guessType(f);
    if (!OK_TYPES.test(type)) { toast(`${f.name}: solo PDF, imágenes o texto`, 'warn'); continue; }
    if (f.size > MAX_FILE_MB * 1024 * 1024) { toast(`${f.name} supera ${MAX_FILE_MB} MB`, 'warn'); continue; }
    if (pendingFiles.length >= 4) { toast('Máximo 4 archivos por mensaje', 'warn'); break; }
    pendingFiles.push({ file: f, type, name: f.name || `imagen-pegada.${type.split('/')[1]}` });
  }
  renderChips();
}
function renderChips() {
  $('#chatFiles').innerHTML = pendingFiles.map((f, i) => `<span class="chip">${f.type === 'application/pdf' ? '📄' : f.type.startsWith('image') ? '🖼️' : '📝'}<span>${esc(f.name)}</span><small class="muted">${(f.file.size / 1048576).toFixed(1)} MB</small><button data-i="${i}" title="Quitar">✕</button></span>`).join('');
  document.querySelectorAll('#chatFiles button').forEach((b) => { b.onclick = () => { pendingFiles.splice(Number(b.dataset.i), 1); renderChips(); }; });
}
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});
$('#chatAttach').onclick = () => $('#chatFileIn').click();
$('#chatFileIn').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
const chatTab = $('#tab-chat');
let dragDepth = 0;
chatTab.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); dragDepth++; chatTab.classList.add('dragging'); } });
chatTab.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; chatTab.classList.remove('dragging'); } });
chatTab.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
chatTab.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; chatTab.classList.remove('dragging'); addFiles(e.dataTransfer.files); });
$('#chatIn').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.items || [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter(Boolean);
  if (files.length) { e.preventDefault(); addFiles(files); }
});

async function sendChat() {
  const input = $('#chatIn');
  const message = input.value.trim();
  if (!message && !pendingFiles.length) return;
  const sending = pendingFiles;
  pendingFiles = [];
  renderChips();
  input.value = '';
  const userBubble = chatMsg('user', esc(message || '(ficha adjunta)') + sending.map((f) => `<span class="att">📎 ${esc(f.name)}</span>`).join(''));
  const wait = chatMsg('assistant', `<i>${sending.length ? 'Subiendo la ficha y leyéndola… (un PDF largo puede tardar un par de minutos)' : 'Claude está pensando (puede tardar si busca fichas técnicas)…'}</i>`);
  $('#chatSend').disabled = true;
  try {
    const files = await Promise.all(sending.map(async (f) => ({ name: f.name, type: f.type, data: await toBase64(f.file) })));
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, files, sessionId: chatSession }) });
    const data = await r.json().catch(() => ({ error: `Error ${r.status}${r.status === 413 ? ': archivo demasiado grande' : ''}` }));
    if (data.uploads?.length) {
      userBubble.querySelectorAll('.att').forEach((el, i) => {
        const u = data.uploads[i];
        if (u) el.innerHTML = `📎 <a href="${esc(u.url)}" target="_blank" rel="noopener">${esc(u.name)}</a> <small>(guardada en el servidor)</small>`;
      });
    }
    if (data.needLogin) { refreshClaudeAccount(); $('#claudeAcct').scrollIntoView({ behavior: 'smooth' }); }
    if (!r.ok) { wait.innerHTML = `<span class="err">${esc(data.error || 'Error')}</span>`; return; }
    chatSession = data.sessionId; localStorage.setItem('chatSession', chatSession || '');
    wait.innerHTML = mdLite(data.text);
    for (const pr of data.proposals || []) wait.appendChild(proposalCard(pr));
    for (const code of data.code || []) {
      const b = document.createElement('button');
      b.textContent = 'Usar este código en el editor';
      b.onclick = () => { state.code = code; $('#code').value = code; showTab('code'); toast('Código cargado en el editor'); };
      wait.appendChild(b);
    }
  } catch (e) {
    wait.innerHTML = `<span class="err">No se pudo contactar con el servidor: ${esc(e.message)}</span>`;
  } finally {
    $('#chatSend').disabled = false;
  }
}
// línea de estado de la cabecera (versión, compiladores, cuenta de Claude)
async function refreshHealthLine() {
  try {
    const [h, c] = await Promise.all([fetch('/api/health').then((r) => r.json()), refreshClaudeAccount()]);
    if (h.version) { $('#appVer').textContent = `v${h.version}`; document.title = `Gofannon v${h.version}`; }
    const cl = !h.claude ? '✗ (no instalado)' : c?.connected ? '✓' : '— sin cuenta';
    $('#health').textContent = `arduino-cli ${h.arduino ? '✓' : '✗'} · ESP32 (wasm) ${h.wasm ? '✓' : '✗'} · Claude ${cl}`;
    $('#health').title = c?.connected ? '' : 'Conecta tu cuenta en la pestaña Claude para usar el chat';
  } catch { /* sin conexión */ }
}
// ---------------------------------------------------------------- cuenta de Claude
// Cada instalación conecta su propia cuenta. El token se queda en el servidor; aquí solo
// se ve si hay una cuenta conectada y de dónde viene.
let claudeStatus = null;
const SOURCE_TXT = { web: 'conectada desde esta web', env: 'conectada con el archivo .env del servidor', login: 'sesión iniciada dentro del contenedor' };
async function refreshClaudeAccount() {
  try { claudeStatus = await (await fetch('/api/claude/status')).json(); } catch { claudeStatus = null; }
  renderClaudeAccount();
  return claudeStatus;
}
function acctMsg(text, kind = '') { const el = $('#acctMsg'); if (el) { el.className = `msg ${kind}`; el.textContent = text; } }
async function postJson(url, body, method = 'POST') {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({ error: `Error ${r.status}` }));
  return { ok: r.ok, ...d };
}
function renderClaudeAccount() {
  const box = $('#claudeAcct');
  const st = claudeStatus;
  if (!st) { box.className = 'acct'; box.innerHTML = '<small class="err">No se pudo comprobar la cuenta de Claude.</small>'; return; }
  if (!st.installed) {
    box.className = 'acct off';
    box.innerHTML = '<small class="err">Claude Code no está instalado en el servidor. Reconstruye la imagen Docker (ver la documentación).</small>';
    return;
  }
  if (st.connected) {
    const chk = st.lastCheck;
    box.className = 'acct ok';
    box.innerHTML = `<div class="head"><b>✓ Cuenta de Claude ${esc(SOURCE_TXT[st.source] || 'conectada')}</b>
      <button id="acctTest" title="Hace una pregunta mínima a Claude para comprobar que la cuenta funciona">Probar</button>
      ${st.source === 'web' ? '<button id="acctOff" class="danger" title="Borra el token guardado en el servidor">Desconectar</button>' : ''}</div>
      <span id="acctMsg" class="msg ${chk ? (chk.ok ? 'ok' : 'err') : ''}">${chk ? (chk.ok ? '✓ Última prueba correcta' : `✗ ${esc(chk.error || 'La prueba falló')}`) : ''}</span>
      ${st.source === 'env' ? '<small class="muted">Para cambiarla, borra CLAUDE_CODE_OAUTH_TOKEN del archivo .env y reinicia, o pega aquí otro token: el de la web tiene prioridad.</small>' : ''}
      ${st.envAlso ? '<small class="muted">También hay un token en el .env; se usa el de la web.</small>' : ''}`;
    $('#acctTest').onclick = testClaudeAccount;
    if ($('#acctOff')) $('#acctOff').onclick = async () => {
      if (!confirm('¿Desconectar la cuenta de Claude de esta web? El chat dejará de funcionar hasta que vuelvas a conectarla.')) return;
      await postJson('/api/claude/token', null, 'DELETE');
      toast('Cuenta de Claude desconectada');
      refreshClaudeAccount();
    };
    return;
  }
  box.className = 'acct off';
  box.innerHTML = `<div class="head"><b>Conecta tu cuenta de Claude para usar el chat</b></div>
    <small class="muted help">El simulador funciona sin cuenta. El chat (crear piezas a partir de fichas técnicas, ideas, código) usa tu suscripción de Claude (Pro, Max, Team o Enterprise) a través de Claude Code. La cuenta se guarda solo en tu servidor.</small>
    <ol>
      <li>Pulsa el botón: se abre claude.ai en otra pestaña. Inicia sesión y autoriza el acceso.
        <div><button id="acctStart" class="primary">Conectar mi cuenta</button></div>
        <div id="acctLink"></div></li>
      <li>claude.ai te mostrará un <b>código</b>. Cópialo, pégalo aquí y pulsa «Terminar».
        <div><input id="acctCode" placeholder="Pega aquí el código" autocomplete="off" spellcheck="false" disabled><button id="acctFinish" disabled>Terminar</button></div></li>
    </ol>
    <span id="acctMsg" class="msg"></span>
    <details><summary>Ya tengo un token (generado con «claude setup-token» en otro equipo)</summary>
      <div><input id="acctToken" type="password" placeholder="sk-ant-oat01-…" autocomplete="off" spellcheck="false"><button id="acctSave">Guardar</button></div></details>`;
  const start = $('#acctStart'), code = $('#acctCode'), fin = $('#acctFinish');
  start.onclick = async () => {
    const win = window.open('', '_blank');   // se abre ya (si no, el navegador lo bloquea) y luego se le pone la URL
    start.disabled = true; start.textContent = 'Preparando…';
    acctMsg('Iniciando Claude Code en el servidor…');
    const d = await postJson('/api/claude/login/start');
    start.disabled = false; start.textContent = 'Volver a empezar';
    if (!d.ok) { win?.close(); acctMsg(d.error || 'No se pudo iniciar', 'err'); return; }
    if (win) win.location.href = d.url;
    $('#acctLink').innerHTML = `<small>¿No se ha abierto? <a href="${esc(d.url)}" target="_blank" rel="noopener">Abre este enlace</a>.</small>`;
    code.disabled = false; fin.disabled = false; code.focus();
    acctMsg('Esperando el código de claude.ai (tienes 10 minutos)…');
  };
  const finish = async () => {
    const v = code.value.trim();
    if (!v) { code.focus(); return; }
    fin.disabled = true; acctMsg('Comprobando el código…');
    const d = await postJson('/api/claude/login/code', { code: v });
    fin.disabled = false;
    if (!d.ok) {
      acctMsg(d.error || 'No se pudo conectar', 'err');
      if (d.restart) { code.disabled = true; fin.disabled = true; }
      return;
    }
    toast('Cuenta de Claude conectada');
    await refreshClaudeAccount();
    testClaudeAccount();
  };
  fin.onclick = finish;
  code.onkeydown = (e) => { if (e.key === 'Enter') finish(); };
  $('#acctSave').onclick = async () => {
    const d = await postJson('/api/claude/token', { token: $('#acctToken').value.trim() });
    if (!d.ok) { acctMsg(d.error || 'Token no válido', 'err'); return; }
    toast('Token guardado');
    await refreshClaudeAccount();
    testClaudeAccount();
  };
}
async function testClaudeAccount() {
  acctMsg('Preguntando a Claude… (puede tardar unos segundos)');
  const b = $('#acctTest'); if (b) b.disabled = true;
  const d = await postJson('/api/claude/test');
  if (claudeStatus) claudeStatus.lastCheck = d;
  if (b) b.disabled = false;
  acctMsg(d.ok ? '✓ Claude responde: la cuenta funciona' : `✗ ${d.error || 'La prueba falló'}`, d.ok ? 'ok' : 'err');
  refreshHealthLine();
}

function proposalCard({ part, errors, raw }) {
  const d = document.createElement('div');
  d.className = 'proposal';
  if (!part) { d.innerHTML = `<b class="err">Propuesta no válida</b><pre>${esc(raw || '')}</pre>${errors.map(esc).join('<br>')}`; return d; }
  const exists = library.has(part.id);
  d.innerHTML = `<b>${esc(part.name)}</b> <small>(${esc(part.id)})</small><br>
    <small>${esc(part.package)} · ${part.pins?.length ?? 0} pines · modelo ${esc(part.model?.type)}</small>
    <ul>${(part.pins || []).map((p) => `<li>${esc(p.id)}: ${esc(p.name)}</li>`).join('')}</ul>
    <small>Límites: ${esc(JSON.stringify(part.limits || {}))}</small>
    ${part.datasheet ? `<br><a href="${esc(part.datasheet)}" target="_blank" rel="noopener">${part.datasheet.startsWith('/datasheets/') ? 'Ficha subida (servidor)' : 'Ficha técnica'} ↗</a>` : ''}
    ${errors.length ? `<div class="err">${errors.map(esc).join('<br>')}</div>` : ''}`;
  if (!errors.length) {
    const b = document.createElement('button');
    b.textContent = exists ? 'Reemplazar en la biblioteca' : 'Añadir a la biblioteca';
    b.onclick = async () => {
      const r = await fetch(`/api/parts${exists ? '?overwrite=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) });
      const j = await r.json();
      if (r.ok) { toast(`${part.name} añadida a la biblioteca`); b.disabled = true; b.textContent = 'Añadida ✓'; loadLibrary(); }
      else toast((j.errors || ['Error']).join(' · '), 'error');
    };
    d.appendChild(b);
  }
  return d;
}
$('#chatSend').onclick = sendChat;
$('#chatIn').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
$('#chatNew').onclick = () => { chatSession = null; localStorage.removeItem('chatSession'); $('#chatLog').innerHTML = ''; toast('Conversación nueva'); };

// ---------------------------------------------------------------- ejemplo
const EXAMPLE = {
  name: 'ejemplo-blink-protoboard',
  core: 'uno',
  code: CORES.uno.defaultCode,
  components: [
    { id: 'c1', partId: 'res-220', anchor: { gx: 4, gz: 2 }, rot: 0, props: { resistance: 220 }, holes: ['bb:c5', 'bb:c9'] },
    { id: 'c2', partId: 'led-rojo-5mm', anchor: { gx: 8, gz: 3 }, rot: 0, props: {}, holes: ['bb:d9', 'bb:d10'] },
  ],
  wires: [
    { id: 'w1', a: 'core:D13', b: 'bb:a5', color: '#43a047' },
    { id: 'w2', a: 'bb:a10', b: 'bb:tn10', color: '#212121' },
    { id: 'w3', a: 'bb:tn2', b: 'core:GND1', color: '#212121' },
  ],
};

// ---------------------------------------------------------------- arranque
(async function init() {
  setCore('uno');
  setMode('select');
  renderWarnings();
  updateUndoButtons();
  $('#code').value = state.code;
  try {
    await loadLibrary();
    loadProject(EXAMPLE);
    refreshProjectList();
    refreshFirmwareList();
    refreshHealthLine();
  } catch (e) {
    toast(`No se pudo cargar la biblioteca: ${e.message}`, 'error');
  }
  resize();
  requestAnimationFrame(frame);
})();

// Acceso de depuración desde la consola del navegador
window.__app = { selLayer, compLayer, act(id, a, text) { const c = state.components.find((x) => x.id === id); behaviorOf(c.part)?.action?.(c, a, (c._bs ||= {}), text); }, get runner() { return runner; }, get mcuDevs() { return mcuDevList.map((d) => ({ type: d.type, pins: d.pins, slot: d.slot, fb: d.fb })); }, get buzzers() { return [...buzzers.entries()].map(([k, v]) => [k, Math.round(v.frequency.value)]); }, state, camera, controls, renderer, HOLES, sel, warnings, get core() { return core; }, get fw() { return fwCtl; }, get lastResult() { return lastResult; }, undo, redo, setSelection, loadProject, openCoreDialog, runSim, stopSim, simStep, get subSteps() { return subSteps; }, openDatasheet, setNotes };
