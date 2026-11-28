// Convierte modelos 3D de KiCad (.wrl, VRML 2 de «kicad StepUp») a mallas compactas para la web.
// Uso: node tools/kicad2mesh.mjs <carpeta con .wrl (recursiva)> <carpeta de salida>
// Salida por modelo: <nombre>.json con { box, mats: [{ c, s, sh, t }], parts: [{ m, p, i }] }
//   p = posiciones Int16 en base64 (cuantizadas en la caja `box`), i = índices Uint16/Uint32 en base64.
// Ejes: KiCad tiene Z hacia arriba y unidades de 2,54 mm; la web, Y hacia arriba y mm:
//   (x, y, z)_kicad → (2,54·x, 2,54·z, −2,54·y)_web. El origen sigue siendo el pin 1.
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';

const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error('uso: node tools/kicad2mesh.mjs <origen> <destino>'); process.exit(1); }
mkdirSync(out, { recursive: true });

const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) { if (n !== '.git') walk(p); } else if (n.endsWith('.wrl')) files.push(p); } };
walk(src);

function parse(text) {
  const mats = new Map();       // nombre → índice
  const matList = [];
  const shapes = [];
  // cada Shape: material (DEF o USE) + IndexedFaceSet
  const re = /Shape\s*\{([\s\S]*?)\n\}/g;
  const blocks = text.split(/\bShape\s*\{/).slice(1);
  for (const b of blocks) {
    let mi;
    const def = /material\s+DEF\s+(\S+)\s+Material\s*\{([^}]*)\}/.exec(b);
    if (def) {
      const f = def[2];
      const num = (k, d) => { const m = new RegExp(`${k}\\s+([-\\d.eE\\s]+?)(?=\\n|[a-zA-Z])`).exec(f); return m ? m[1].trim().split(/\s+/).map(Number) : d; };
      const mat = { c: num('diffuseColor', [0.6, 0.6, 0.6]), s: num('specularColor', [0.2, 0.2, 0.2]), sh: num('shininess', [0.2])[0], t: num('transparency', [0])[0] };
      mi = matList.length; matList.push(mat); mats.set(def[1], mi);
    } else {
      const use = /material\s+USE\s+(\S+?)\s*\}/.exec(b);
      mi = use && mats.has(use[1]) ? mats.get(use[1]) : (matList.push({ c: [0.6, 0.6, 0.6], s: [0.2, 0.2, 0.2], sh: 0.2, t: 0 }), matList.length - 1);
    }
    const pts = /point\s*\[([\s\S]*?)\]/.exec(b), idx = /coordIndex\s*\[([\s\S]*?)\]/.exec(b);
    if (!pts || !idx) continue;
    const p = pts[1].split(/[\s,]+/).filter(Boolean).map(Number);
    const ix = idx[1].split(/[\s,]+/).filter(Boolean).map(Number);
    // caras (terminadas en −1) → triángulos en abanico
    const tris = [];
    let face = [];
    for (const v of ix) {
      if (v < 0) { for (let k = 1; k + 1 < face.length; k++) tris.push(face[0], face[k], face[k + 1]); face = []; } else face.push(v);
    }
    if (face.length > 2) for (let k = 1; k + 1 < face.length; k++) tris.push(face[0], face[k], face[k + 1]);
    shapes.push({ mi, p, tris });
  }
  return { matList, shapes };
}

const b64 = (ta) => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString('base64');
let totalIn = 0, totalOut = 0;
const index = {};
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  totalIn += text.length;
  const { matList, shapes } = parse(text);
  // agrupa por material y pasa a ejes de la web
  const byMat = new Map();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    const g = byMat.get(s.mi) || byMat.set(s.mi, { pos: [], idx: [] }).get(s.mi);
    const base = g.pos.length / 3;
    for (let k = 0; k < s.p.length; k += 3) {
      const v = [s.p[k] * 2.54, s.p[k + 2] * 2.54, -s.p[k + 1] * 2.54];
      g.pos.push(...v);
      for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], v[a]); max[a] = Math.max(max[a], v[a]); }
    }
    for (const t of s.tris) g.idx.push(base + t);
  }
  if (!byMat.size) continue;
  const span = max.map((m, a) => Math.max(1e-6, m - min[a]));
  const parts = [];
  for (const [mi, g] of byMat) {
    const q = new Int16Array(g.pos.length);
    for (let k = 0; k < g.pos.length; k++) { const a = k % 3; q[k] = Math.round(((g.pos[k] - min[a]) / span[a]) * 65534 - 32767); }
    const n = g.pos.length / 3;
    const ia = n < 65536 ? Uint16Array.from(g.idx) : Uint32Array.from(g.idx);
    parts.push({ m: mi, p: b64(q), i: b64(ia), w: n < 65536 ? 16 : 32 });
  }
  const name = basename(f, '.wrl');
  const json = JSON.stringify({ box: [min.map((x) => +x.toFixed(4)), max.map((x) => +x.toFixed(4))], mats: matList.map((m) => ({ c: m.c.map((x) => +x.toFixed(3)), s: m.s.map((x) => +x.toFixed(3)), sh: +m.sh.toFixed(3), t: +m.t.toFixed(3) })), parts });
  writeFileSync(join(out, `${name}.json`), json);
  totalOut += json.length;
  index[name] = { box: [min.map((x) => +x.toFixed(3)), max.map((x) => +x.toFixed(3))], bytes: json.length };
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index));
console.log(`${files.length} modelos · ${(totalIn / 1048576).toFixed(1)} MB → ${(totalOut / 1048576).toFixed(1)} MB`);
