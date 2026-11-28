// Modelos 3D reales de KiCad (kicad-packages3D, CC-BY-SA 4.0 con excepción de uso en diseños)
// convertidos con tools/kicad2mesh.mjs a public/models/kicad/<nombre>.json.
// Cada pieza se dibuja primero con el modelo hecho por código y, cuando llega el de KiCad, se
// cambia por él: se calcula el giro (y espejo si hace falta) que lleva los pines de KiCad a los
// pines de la pieza, y se conservan las etiquetas, las luces y lo que se anima.
import * as THREE from 'three';
import { P } from './board.js';

const cache = new Map();   // nombre → Promise<{ box, parts: [{ geo, mat }] } | null>
const S = 2.54;            // paso en mm

function b64(s, Type) {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Type(u8.buffer);
}

export function loadKicad(name) {
  if (!cache.has(name)) {
    cache.set(name, fetch(`/models/kicad/${encodeURIComponent(name)}.json`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d) return null;
      const [mn, mx] = d.box;
      const span = mx.map((m, a) => m - mn[a]);
      const parts = d.parts.map((pt) => {
        const q = b64(pt.p, Int16Array);
        const pos = new Float32Array(q.length);
        for (let k = 0; k < q.length; k++) { const a = k % 3; pos[k] = mn[a] + ((q[k] + 32767) / 65534) * span[a]; }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(new THREE.BufferAttribute(b64(pt.i, pt.w === 32 ? Uint32Array : Uint16Array), 1));
        geo.computeVertexNormals();
        const m = d.mats[pt.m] || { c: [0.6, 0.6, 0.6], s: [0.2, 0.2, 0.2], sh: 0.2, t: 0 };
        return { geo, m };
      });
      return { box: d.box, parts };
    }).catch(() => null));
  }
  return cache.get(name);
}

// material de three a partir del de VRML: metálico si el brillo especular es alto y el color gris
function makeMat(m) {
  const [r, g, b] = m.c;
  const spec = (m.s[0] + m.s[1] + m.s[2]) / 3;
  const gray = Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
  const metal = spec > 0.35 && gray;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(r, g, b), metalness: metal ? 0.85 : 0.05, roughness: metal ? 0.35 : Math.max(0.25, 0.9 - m.sh),
    flatShading: true, transparent: m.t > 0.01, opacity: 1 - m.t,
  });
  mat.userData.kicadTransparent = m.t > 0.01;
  return mat;
}

// ---------------------------------------------------------------- qué modelo lleva cada pieza
// Devuelve { name, pins: [[x, z] en mm (ejes web) por cada pin de la pieza] } o null.
const dipName = (n, rs) => `DIP-${n}_W${rs === 6 ? '15.24' : '7.62'}mm`;
export function kicadFor(part, params) {
  const pk = part.package, pins = part.pins || [];
  const idx = (re) => pins.findIndex((p) => re.test(p.id));
  if (pk === 'dip') {
    const n = params.pinCount ?? 8, rs = params.rowSpan ?? 3, half = n / 2;
    if (![8, 14, 16, 18, 20, 24, 28, 40].includes(n) || (rs === 6 && ![24, 28, 40].includes(n)) || (rs !== 3 && rs !== 6)) return null;
    const W = rs === 6 ? 15.24 : 7.62;
    const k = [];
    for (let i = 0; i < half; i++) k.push([0, i * S]);
    for (let i = 0; i < half; i++) k.push([W, (half - 1 - i) * S]);
    return { name: dipName(n, rs), pins: k };
  }
  if (pk === 'to92') return { name: 'TO-92_Inline', pins: [[0, 0], [S, 0], [2 * S, 0]] };
  if (pk === 'to220') return { name: 'TO-220-3_Vertical', pins: [[0, 0], [S, 0], [2 * S, 0]] };
  if (pk === 'led5mm' || pk === 'led3mm') {
    // en KiCad el pin 1 es el cátodo; en la pieza, el primero es el ánodo
    return { name: pk === 'led5mm' ? 'LED_D5.0mm' : 'LED_D3.0mm', pins: [[S, 0], [0, 0]], led: true };
  }
  if (pk === 'radial' && part.model?.type === 'capacitor') {
    const kind = params.kind || 'ceramic';
    if (kind === 'electrolytic') {
      const c = part.model.capacitance ?? 10e-6;
      const name = c >= 1000e-6 ? 'CP_Radial_D10.0mm_P5.00mm' : c >= 330e-6 ? 'CP_Radial_D8.0mm_P3.50mm' : c >= 47e-6 ? 'CP_Radial_D6.3mm_P2.50mm' : 'CP_Radial_D5.0mm_P2.00mm';
      const pitch = (params.pitch ?? 1) * S;
      const plus = idx(/^\+$/) >= 0 ? idx(/^\+$/) : 0;
      const k = [[0, 0], [0, 0]];
      k[plus] = [0, 0]; k[1 - plus] = [pitch, 0];
      return { name, pins: k, stretch: true };
    }
    return { name: (part.model.capacitance ?? 0) >= 1e-7 ? 'C_Disc_D3.8mm_W2.6mm_P2.50mm' : 'C_Disc_D3.0mm_W2.0mm_P2.50mm', pins: [[0, 0], [(params.pitch ?? 1) * S, 0]], stretch: true };
  }
  if (pk === 'axial' && part.model?.type && ['diode', 'zener'].includes(part.model.type)) {
    const span = (params.span ?? 4) * S;
    if (span < 7 || span > 11) return null;
    const glass = params.body === 'glass';
    const name = `D_DO-${glass ? '35_SOD27' : '41_SOD81'}_P${span > 9 ? '10.16' : '7.62'}mm_Horizontal`;
    // en KiCad el pin 1 es el cátodo
    const kIdx = idx(/^K$/i) >= 0 ? idx(/^K$/i) : 1;
    const k = [[0, 0], [0, 0]];
    k[kIdx] = [0, 0]; k[1 - kIdx] = [span, 0];
    return { name, pins: k };
  }
  return null;
}

// transformación 2D (giro + espejo) que lleva los pines de KiCad a los de la pieza
function fitPins(kp, wp) {
  // dos pines lo más separados posible para el giro, y un tercero para saber si hay espejo
  let a = 0, b = 1, best = -1;
  for (let i = 0; i < kp.length; i++) for (let j = i + 1; j < kp.length; j++) {
    const d = Math.hypot(wp[j][0] - wp[i][0], wp[j][1] - wp[i][1]);
    if (d > best) { best = d; a = i; b = j; }
  }
  const ang = (v) => Math.atan2(v[1], v[0]);
  const vk = [kp[b][0] - kp[a][0], kp[b][1] - kp[a][1]], vw = [wp[b][0] - wp[a][0], wp[b][1] - wp[a][1]];
  const tryFit = (mirror) => {
    const kk = kp.map(([x, z]) => [mirror ? -x : x, z]);
    const vkk = [kk[b][0] - kk[a][0], kk[b][1] - kk[a][1]];
    const th = ang(vw) - ang(vkk);
    const c = Math.cos(th), s = Math.sin(th);
    const rot = ([x, z]) => [x * c - z * s, x * s + z * c];
    const r0 = rot(kk[a]);
    const t = [wp[a][0] - r0[0], wp[a][1] - r0[1]];
    let err = 0;
    for (let i = 0; i < kk.length; i++) { const r = rot(kk[i]); err += Math.hypot(r[0] + t[0] - wp[i][0], r[1] + t[1] - wp[i][1]); }
    return { mirror, th, t, err };
  };
  const f0 = tryFit(false), f1 = kp.length > 2 ? tryFit(true) : { err: Infinity };
  void vk;
  return f1.err < f0.err - 0.01 ? f1 : f0;
}

/**
 * Cambia el modelo hecho por código por el de KiCad cuando esté cargado.
 * group: el grupo de la pieza; pinPos: posiciones de los pines (Vector3, mm); ud: group.userData
 */
export function attachKicad(group, part, params, pinPos) {
  if (params.noKicad || typeof fetch === 'undefined') return;
  const spec = kicadFor(part, params);
  if (!spec) return;
  loadKicad(spec.name).then((model) => {
    if (!model || group.userData.kicadDone) return;
    group.userData.kicadDone = true;
    const wp = pinPos.map((v) => [v.x, v.z]);
    const fit = fitPins(spec.pins, wp);
    // el giro de three alrededor de Y es al revés que el de (x, z) en el plano
    const holder = new THREE.Group();
    const inner = new THREE.Group();
    if (fit.mirror) inner.scale.x = -1;
    holder.rotation.y = -fit.th;
    holder.position.set(fit.t[0], 0, fit.t[1]);
    holder.add(inner);
    const mats = [];
    for (const { geo, m } of model.parts) {
      const mat = makeMat(m);
      if (fit.mirror) mat.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.userData.kicad = true;
      inner.add(mesh);
      mats.push(mat);
    }
    const ud = group.userData;
    // fuera lo dibujado por código (menos etiquetas, luces y lo que se anima)
    const keep = new Set([ud.glow, ud.knob, ud.cap].filter(Boolean));
    for (const ch of [...group.children]) {
      if (keep.has(ch) || ch.isLight || ch.userData.keep) continue;
      ch.visible = false;
    }
    // LED: la cápsula transparente pasa a ser la que se ilumina, con el color de la pieza
    if (spec.led) {
      const body = mats.find((m) => m.userData.kicadTransparent) || mats[mats.length - 1];
      const col = new THREE.Color(params.color || '#ff2a2a');
      body.color.copy(col);
      body.emissive = col.clone();
      body.emissiveIntensity = ud.bodyMats[0]?.emissiveIntensity ?? 0;
      body.opacity = 0.85; body.transparent = true;
      ud.bodyMats = [body, ...mats.filter((m) => m !== body)];
    } else {
      ud.bodyMats = [...mats, ...(ud.bodyMats || [])];
    }
    // etiquetas encima del cuerpo de KiCad
    const top = model.box[1][1];
    for (const ch of group.children) if (ch.userData.keep && ch.userData.onTop) ch.position.y = top + 0.03;
    group.add(holder);
    ud.onKicad?.();
  });
}
