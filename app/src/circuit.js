import { behaviorOf } from './behaviors.js';
// Netlist + solver DC por análisis nodal modificado (versión Norton).
// Resistencias, potenciómetros, LDR, NTC, LED (simples, RGB, displays), diodos, zéner,
// pulsadores, conmutadores, pilas, condensadores (abiertos en DC), transistores
// bipolares (Ebers-Moll), MOSFET (modelo de nivel 1 con diodo interno) y los pines del
// micro, con límites de la ficha técnica (corriente máxima, potencia, fusible USB de 500 mA).
//
// Diodos y LED: modelo por tramos (tensión umbral + resistencia) con iteración de estados.
// Transistores: Newton-Raphson con limitación de la tensión de unión (como SPICE).
import { HOLES } from './board.js';

const GMIN = 1e-9;          // fuga a masa en todos los nodos (evita matrices singulares)
const R_PIN = 25;           // resistencia de salida típica de un pin del ATmega328P a 5 V
const R_PULLUP = 35000;     // pull-up interno típico (20-50 kΩ en la ficha)
const VT = 0.025852;        // tensión térmica a 27 °C
const GJ = 1e-12;           // conductancia mínima en paralelo con cada unión

// Pines del core activo: "core:D13" -> {net, ...}
let CORE_PINS = new Map();
export function setCorePins(map) { CORE_PINS = map; }

class UF {
  constructor() { this.p = new Map(); }
  find(x) {
    if (!this.p.has(x)) this.p.set(x, x);
    let r = x;
    while (this.p.get(r) !== r) r = this.p.get(r);
    while (this.p.get(x) !== r) { const n = this.p.get(x); this.p.set(x, r); x = n; }
    return r;
  }
  union(a, b) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
}

export function endpointNet(ep) {
  if (ep.startsWith('bb:')) return HOLES.get(ep)?.strip ?? ep;
  if (ep.startsWith('core:')) return CORE_PINS.get(ep)?.net ?? ep;
  if (ep.startsWith('pad:')) { const [, cid, pid] = ep.split(':'); return `pad_${cid}_${pid}`; }
  return ep;
}

// Construye la topología: a qué nodo pertenece cada cosa.
export function buildNetlist(components, wires, core) {
  const uf = new UF();
  uf.find('core_GND');
  for (const [a, b] of core?.aliases || []) uf.union(`core_${a}`, `core_${b}`);
  for (const p of CORE_PINS.values()) uf.find(p.net);
  for (const w of wires) uf.union(endpointNet(w.a), endpointNet(w.b));
  for (const c of components) for (const h of c.holes) uf.find(endpointNet(h));
  // Pads de soldadura de las piezas: los que van unidos internamente a un pin (p. ej. BAT− = GND)
  for (const c of components) {
    for (const pd of c.part?.pads || []) {
      const key = `pad_${c.id}_${pd.id}`;
      uf.find(key);
      if (pd.link) {
        const i = c.part.pins.findIndex((p) => p.id === pd.link);
        if (i >= 0) uf.union(key, endpointNet(c.holes[i]));
      }
    }
  }

  const roots = new Map(); // root -> índice (-1 = masa)
  roots.set(uf.find('core_GND'), -1);
  let n = 0;
  const nodeOf = (key) => {
    const r = uf.find(key);
    if (!roots.has(r)) roots.set(r, n++);
    return roots.get(r);
  };
  for (const p of CORE_PINS.values()) nodeOf(p.net);
  for (const s of core?.sources || []) nodeOf(s.net);
  for (const r of core?.internal || []) { nodeOf(r.a); nodeOf(r.b); }
  for (const c of components) {
    c._nodes = c.holes.map((h) => nodeOf(endpointNet(h)));
    c._padNodes = Object.fromEntries((c.part?.pads || []).map((pd) => [pd.id, nodeOf(`pad_${c.id}_${pd.id}`)]));
  }
  const pinNode = (pin) => nodeOf(CORE_PINS.get(`core:${pin}`)?.net ?? `core_${pin}`);
  return { get size() { return n; }, nodeOf, pinNode, uf, core, gndKey: uf.find('core_GND'), netKeyOf: (ep) => uf.find(endpointNet(ep)) };
}

// Nodo de una referencia interna de una pieza: "pin:<id>" o "pad:<id>"
function refNode(c, ref) {
  const [kind, id] = ref.split(':');
  if (kind === 'pad') return c._padNodes?.[id] ?? -1;
  const i = c.part.pins.findIndex((p) => p.id === id);
  return i >= 0 ? c._nodes[i] : -1;
}

// Estampa un dispositivo no lineal linealizado: rows = [[terminal, I0 (entra en el
// dispositivo), {terminal: dI/dV}]], con las tensiones de linealización vlin.
function stampNL(A, b, nodes, vlin, rows) {
  for (const [x, i0, row] of rows) {
    const nx = nodes[x];
    if (nx < 0) continue;
    let rhs = i0;
    for (const [y, g] of Object.entries(row)) {
      rhs -= g * vlin[y];
      const ny = nodes[y];
      if (ny >= 0) A[nx][ny] += g;
    }
    b[nx] -= rhs;
  }
}

function solveLinear(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let piv = c, max = Math.abs(A[c][c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r][c]); if (v > max) { max = v; piv = r; } }
    if (max < 1e-18) continue;
    if (piv !== c) { [A[c], A[piv]] = [A[piv], A[c]]; [b[c], b[piv]] = [b[piv], b[c]]; }
    const inv = 1 / A[c][c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] * inv;
      if (f === 0) continue;
      const Ar = A[r], Ac = A[c];
      for (let k = c; k < n; k++) Ar[k] -= f * Ac[k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = Math.abs(A[r][r]) < 1e-18 ? 0 : s / A[r][r];
  }
  return x;
}

// Resistencia efectiva de los sensores resistivos según las condiciones ajustadas en Propiedades
export function sensorResistance(m, pr) {
  if (m.type === 'ldr') {
    const lux = Math.max(pr.lux ?? 100, 0.01);
    return Math.min(m.r10 * Math.pow(lux / 10, -m.gamma), m.r_dark ?? 1e7);
  }
  if (m.type === 'ntc') {
    const T = (pr.temp ?? 25) + 273.15;
    return m.r25 * Math.exp(m.beta * (1 / T - 1 / 298.15));
  }
  return null;
}

// Uniones PN de cada componente: [{a, k, vf, rs, i (índice)}] en índices de pin
export function junctionsOf(c) {
  const m = c.part.model || {};
  switch (m.type) {
    case 'led': case 'diode': return [{ a: 0, k: 1, vf: m.vf, rs: m.rs }];
    case 'zener': return [{ a: 0, k: 1, vf: m.vf, rs: m.rs }, { a: 1, k: 0, vf: m.vz, rs: m.rz, reverse: true }];
    case 'leds': return (m.diodes || []).map((d) => ({ a: d.a, k: d.k, vf: d.vf, rs: d.rs }));
    case 'mosfet': {
      // diodo interno: de la fuente al drenador en canal N (al revés en canal P)
      const t = termsOf(c);
      if (!t || m.bodyDiode === false) return [];
      const [a, k] = m.channel === 'p' ? [t.D, t.S] : [t.S, t.D];
      return [{ a, k, vf: m.vsd ?? 0.85, rs: m.rbody ?? 0.05, body: true }];
    }
    default: return [];
  }
}

// Índices de los terminales de un transistor según el id de sus pines (B/C/E o G/D/S)
export function termsOf(c) {
  if (c._terms && c._termsPart === c.part) return c._terms;
  const ids = c.part.model?.type === 'bjt' ? ['B', 'C', 'E'] : ['G', 'D', 'S'];
  const t = {};
  for (const id of ids) {
    const i = c.part.pins.findIndex((p) => p.id === id || p.id.toUpperCase() === id);
    if (i < 0) return null;
    t[id] = i;
  }
  c._terms = t;
  c._termsPart = c.part;
  return t;
}

// Limitación de la tensión de una unión PN entre iteraciones (pnjlim de SPICE)
function pnjlim(vnew, vold, vt, vcrit) {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      vnew = arg > 0 ? vold + vt * Math.log(arg) : vcrit;
    } else vnew = vt * Math.log(vnew / vt);
  }
  return vnew;
}

// Parámetros por defecto de los modelos
function bjtParams(m) {
  const is = m.is ?? 1e-14, nf = m.nf ?? 1;
  const vt = VT * nf;
  return { pol: m.polarity === 'pnp' ? -1 : 1, is, vt, bf: m.beta ?? 100, br: m.beta_r ?? 2, vaf: m.vaf ?? 100, vcrit: vt * Math.log(vt / (Math.SQRT2 * is)) };
}
function fetParams(m) {
  return { pol: m.channel === 'p' ? -1 : 1, vth: m.vth ?? 2, k: m.k ?? 0.1, lambda: m.lambda ?? 0.01 };
}

// BJT (Ebers-Moll de transporte, con efecto Early). Entrada: vbe, vbc "como NPN".
// Devuelve las corrientes que ENTRAN por C y B (como NPN) y sus derivadas.
function bjtEval(p, vbe, vbc) {
  const ebe = Math.exp(Math.min(vbe / p.vt, 80)), ebc = Math.exp(Math.min(vbc / p.vt, 80));
  const iF = p.is * (ebe - 1), iR = p.is * (ebc - 1);
  const gF = (p.is / p.vt) * ebe, gR = (p.is / p.vt) * ebc;
  const early = 1 - vbc / p.vaf;           // (1 + Vce/VA) aproximado con −Vbc
  const ict = (iF - iR) * Math.max(early, 0.1);
  const ic = ict - iR / p.br - GJ * vbc;
  const ib = iF / p.bf + iR / p.br + GJ * vbe + GJ * vbc;
  const dIc_dvbe = gF * Math.max(early, 0.1);
  const dIc_dvbc = -gR * Math.max(early, 0.1) - (early > 0.1 ? (iF - iR) / p.vaf : 0) - gR / p.br - GJ;
  const dIb_dvbe = gF / p.bf + GJ;
  const dIb_dvbc = gR / p.br + GJ;
  return { ic, ib, dIc_dvbe, dIc_dvbc, dIb_dvbe, dIb_dvbc };
}

// MOSFET de nivel 1 (Shichman-Hodges). Entrada vgs, vds "como canal N" con vds >= 0.
function fetEval(p, vgs, vds) {
  const vov = vgs - p.vth;
  if (vov <= 0) return { id: 0, gm: 0, gds: 0, region: 'corte' };
  const cl = 1 + p.lambda * vds;
  if (vds < vov) {
    const id = p.k * (vov * vds - vds * vds / 2) * cl;
    return { id, gm: p.k * vds * cl, gds: p.k * (vov - vds) * cl + p.k * (vov * vds - vds * vds / 2) * p.lambda, region: 'ohmica' };
  }
  const id = (p.k / 2) * vov * vov * cl;
  return { id, gm: p.k * vov * cl, gds: (p.k / 2) * vov * vov * p.lambda, region: 'saturacion' };
}

/**
 * Resuelve el circuito.
 * @param net     resultado de buildNetlist
 * @param comps   componentes [{part, props, burned, pressed, _nodes}]
 * @param pins    estado de los pines del micro emulado: { D13: {mode:'out'|'in'|'pullup', v} , ... }
 * @param power   { off, usb, benchV, benchI, cc }
 */
export function solve(net, comps, pins, power = {}) {
  const sources = []; // fuentes Norton a masa: {node, v, g, tag, i?}
  const core = net.core;
  if (!power.off) {
    for (const s of core?.sources || []) {
      if (s.when === 'usb' && power.usb === false) continue;
      if (s.bench) {
        if (power.cc) sources.push({ node: net.nodeOf(s.net), v: 0, g: GMIN, i: power.benchI, tag: s.tag });
        else sources.push({ node: net.nodeOf(s.net), v: power.benchV ?? s.v, g: 1 / s.r, tag: s.tag });
      } else sources.push({ node: net.nodeOf(s.net), v: s.v, g: 1 / s.r, tag: s.tag });
    }
    const vh = core?.logic ?? 5;
    for (const [pin, st] of Object.entries(pins)) {
      if (st.mode === 'out') sources.push({ node: net.pinNode(pin), v: st.v, g: 1 / R_PIN, tag: pin });
      else if (st.mode === 'pullup') sources.push({ node: net.pinNode(pin), v: vh, g: 1 / R_PULLUP, tag: pin });
      else if (st.mode === 'pulldown') sources.push({ node: net.pinNode(pin), v: 0, g: 1 / R_PULLUP, tag: pin });
    }
  }
  // Transistores: cada uno es una o dos instancias (Darlington) con su estado de
  // Newton-Raphson guardado en el componente (arranque en caliente entre fotogramas).
  // Los Darlington usan un nodo interno (emisor de Q1 = base de Q2) y sus resistencias.
  let n = net.size;
  const nl = [];
  const extraR = [];  // resistencias internas [a, b, ohmios]
  for (const c of comps) {
    const t = c.part.model?.type;
    if (c.burned || (t !== 'bjt' && t !== 'mosfet')) { c._dev = null; continue; }
    const terms = termsOf(c);
    if (!terms) { c._dev = null; continue; }
    const nd = c._nodes, m = c.part.model;
    if (!c._nr || c._nr.type !== t) c._nr = { type: t, st: [] };
    const st = (k) => (c._nr.st[k] ||= { vbe: 0, vbc: 0, vgs: 0, vds: 0 });
    if (t === 'bjt') {
      const B = nd[terms.B], C = nd[terms.C], E = nd[terms.E];
      if (m.darlington) {
        const X = n++;
        const b1 = Math.round(Math.sqrt(m.beta)), b2 = Math.round(m.beta / b1);
        const p1 = bjtParams({ ...m, beta: b1, nf: 1, is: (m.is ?? 1e-12) / 50 }), p2 = bjtParams({ ...m, beta: b2, nf: 1 });
        const d1 = { c, kind: 'bjt', p: p1, nodes: { B, C, E: X }, st: st(0) };
        const d2 = { c, kind: 'bjt', p: p2, nodes: { B: X, C, E }, st: st(1) };
        nl.push(d1, d2);
        extraR.push([B, X, m.r1 ?? 8000], [X, E, m.r2 ?? 120]);
        c._dev = { darl: true, d1, d2, X, r1: m.r1 ?? 8000 };
      } else {
        const d = { c, kind: 'bjt', p: bjtParams(m), nodes: { B, C, E }, st: st(0) };
        nl.push(d);
        c._dev = { d };
      }
    } else {
      const d = { c, kind: 'fet', p: fetParams(m), nodes: { G: nd[terms.G], D: nd[terms.D], S: nd[terms.S] }, st: st(0) };
      nl.push(d);
      c._dev = { d };
    }
  }

  // Uniones (diodos/LED) con su estado de conducción
  const junctions = [];
  for (const c of comps) {
    if (c.burned) { c._j = []; continue; }
    if (!c._j || c._j.length !== junctionsOf(c).length) c._j = junctionsOf(c).map((j) => ({ ...j, on: false }));
    for (const j of c._j) junctions.push({ c, j });
  }

  let V = net._V && net._V.length === n ? net._V.slice() : new Array(n).fill(0);
  const vOf = (i) => (i >= 0 ? V[i] : 0);

  // Módulos con comportamiento
  const modules = [];
  for (const c of comps) {
    const beh = !c.burned && behaviorOf(c.part);
    if (!beh) continue;
    const idx = {}, dups = [];
    // pines repetidos (los GND del L293D...): manda el primero y van unidos por dentro
    c.part.pins.forEach((p, i) => { if (idx[p.id] === undefined) idx[p.id] = i; else dups.push([idx[p.id], i]); });
    const node = (id) => (idx[id] === undefined ? undefined : c._nodes[idx[id]]);
    const s = (c._bs ||= {});
    modules.push({ c, beh, s, node, dups, key: null, changed: false, Vprev: (id) => vOf(node(id) ?? -1) });
  }
  const maxIter = nl.length || modules.length ? 200 : 60;
  let converged = false;
  for (let iter = 0; iter < maxIter; iter++) {
    const A = Array.from({ length: n }, () => new Float64Array(n));
    const b = new Float64Array(n);
    const G = (i, j, g) => {
      if (i >= 0) A[i][i] += g;
      if (j >= 0) A[j][j] += g;
      if (i >= 0 && j >= 0) { A[i][j] -= g; A[j][i] -= g; }
    };
    const I = (i, cur) => { if (i >= 0) b[i] += cur; }; // corriente inyectada en el nodo i
    for (let i = 0; i < n; i++) A[i][i] += GMIN;
    for (const s of sources) { G(s.node, -1, s.g); I(s.node, s.i ?? s.v * s.g); }
    for (const r of core?.internal || []) G(net.nodeOf(r.a), net.nodeOf(r.b), 1 / r.r);

    for (const c of comps) {
      if (c.burned) continue;
      const nd = c._nodes, m = c.part.model || {}, pr = c.props || {};
      switch (m.type) {
        case 'resistor': G(nd[0], nd[1], 1 / Math.max(pr.resistance ?? m.resistance, 1e-3)); break;
        case 'ldr': case 'ntc': G(nd[0], nd[1], 1 / sensorResistance(m, pr)); break;
        case 'pot': {
          const R = Math.max(pr.resistance ?? m.resistance, 1);
          const pos = pr.position ?? 0.5;
          G(nd[0], nd[1], 1 / Math.max(R * pos, 0.5));
          G(nd[1], nd[2], 1 / Math.max(R * (1 - pos), 0.5));
          break;
        }
        case 'button': {
          G(nd[0], nd[2], 100); G(nd[1], nd[3], 100);
          if (c.pressed) G(nd[0], nd[1], 20);
          break;
        }
        case 'spdt': G(nd[1], pr.state ? nd[2] : nd[0], 20); break;
        case 'battery': {
          const g = 1 / m.r_int;
          G(nd[0], nd[1], g);
          I(nd[0], m.v * g); I(nd[1], -m.v * g);
          break;
        }
        case 'leds': for (const [x, y] of m.links || []) G(nd[x], nd[y], 100); break;
        case 'generic':
          // Placas con regulador propio (p. ej. alimentadas por su USB-C): fuentes entre pin y referencia
          for (const src of m.sources || []) {
            if (src.when === 'usb' && pr.usb === false) continue;
            const g = 1 / src.r;
            G(nd[src.pin], nd[src.ref], g);
            I(nd[src.pin], src.v * g); I(nd[src.ref], -src.v * g);
          }
          // Resistencias internas de la placa (pull-ups, etc.): "pad:SDA" / "pin:3V3"
          for (const r of m.internal || []) G(refNode(c, r.a), refNode(c, r.b), 1 / r.r);
          break;
        case 'capacitor': {
          // Transitorio (Euler implícito): C/dt en paralelo con la carga del paso anterior.
          // Sin dt (cálculo puntual), circuito abierto como en DC.
          if (power.dt > 0 && nd[0] !== nd[1]) {
            const g = (pr.capacitance ?? m.capacitance) / power.dt;
            const vc = c._vc ?? 0;
            G(nd[0], nd[1], g);
            I(nd[0], g * vc); I(nd[1], -g * vc);
          }
          break;
        }
        default: break; // generic
      }
      for (const j of c._j || []) {
        const a = nd[j.a], k = nd[j.k];
        if (j.on) {
          const g = 1 / j.rs;
          G(a, k, g);
          I(a, g * j.vf); I(k, -g * j.vf);
        } else G(a, k, GMIN);
      }
    }
    for (const [a, bb, r] of extraR) G(a, bb, 1 / r);
    // Módulos con comportamiento (sensores, relés, reguladores...): elementos calculados
    // con las tensiones de la iteración anterior
    for (const mo of modules) {
      for (const [i, j] of mo.dups) { const a = mo.c._nodes[i], b = mo.c._nodes[j]; if (a !== b && a !== undefined && b !== undefined) G(a, b, 100); }
      const els = mo.beh.elements(mo.c, mo.Vprev, mo.s) || [];
      const sig = [];
      for (const el of els) {
        if (el[0] === 'T') {
          // regulador: corriente de IN a OUT = g·(vset − (V(OUT) − V(ref)))
          const [, pin, pout, pref, vset, r] = el;
          const ni = mo.node(pin), no = mo.node(pout), nr = mo.node(pref);
          if (ni === undefined || no === undefined || nr === undefined) continue;
          const g = 1 / Math.max(r, 1e-4);
          const add = (i, j, v) => { if (i >= 0 && j >= 0) A[i][j] += v; };
          add(no, no, g); add(no, nr, -g); I(no, g * vset);
          add(ni, no, -g); add(ni, nr, g); I(ni, -g * vset);
          sig.push('T' + Math.round(vset * 2000));
          continue;
        }
        if (el[0] === 'E') {
          // amplificador lineal: fuente de OUT respecto a ref = offset + ganancia·(V(p) − V(n)), con r de salida
          const [, pout, pref, pp, pn, gain, off, r] = el;
          const no = mo.node(pout), nr = mo.node(pref), np = mo.node(pp), nn = mo.node(pn);
          if ([no, nr, np, nn].includes(undefined)) continue;
          const g = 1 / Math.max(r, 1e-3);
          const add = (i, j, v) => { if (i >= 0 && j >= 0) A[i][j] += v; };
          add(no, no, g); add(no, nr, -g); add(no, np, -g * gain); add(no, nn, g * gain); I(no, g * off);
          add(nr, no, -g); add(nr, nr, g); add(nr, np, g * gain); add(nr, nn, -g * gain); I(nr, -g * off);
          sig.push('E' + pout + Math.round(off * 2000));
          continue;
        }
        const [k, pa, pb, x, r] = el;
        const na = mo.node(pa), nb = mo.node(pb);
        if (na === undefined || nb === undefined || !Number.isFinite(x)) continue;
        if (k === 'R') G(na, nb, 1 / Math.max(x, 1e-3));
        else if (k === 'V') { const g = 1 / Math.max(r, 1e-3); G(na, nb, g); I(na, x * g); I(nb, -x * g); }
        else if (k === 'I') { I(na, -x); I(nb, x); }
        sig.push(k + pa + pb + Math.round(x * 2000));
      }
      const key = sig.join('|');
      if (key !== mo.key) { mo.key = key; mo.changed = true; }
    }
    // Transistores linealizados alrededor de su punto de trabajo actual
    for (const d of nl) {
      const st = d.st, pol = d.p.pol;
      if (d.kind === 'bjt') {
        const { B: nB, C: nC, E: nE } = d.nodes;
        const e = bjtEval(d.p, st.vbe, st.vbc);
        // tensiones de linealización coherentes con vbe/vbc (referidas al emisor)
        const vE = vOf(nE), vB = vE + pol * st.vbe, vC = vB - pol * st.vbc;
        const IC = pol * e.ic, IB = pol * e.ib;
        // d(I)/d(Vterminal): vbe = pol(Vb−Ve), vbc = pol(Vb−Vc) → el signo pol se cancela
        const rowC = { B: e.dIc_dvbe + e.dIc_dvbc, C: -e.dIc_dvbc, E: -e.dIc_dvbe };
        const rowB = { B: e.dIb_dvbe + e.dIb_dvbc, C: -e.dIb_dvbc, E: -e.dIb_dvbe };
        const rowE = { B: -(rowC.B + rowB.B), C: -(rowC.C + rowB.C), E: -(rowC.E + rowB.E) };
        stampNL(A, b, d.nodes, { B: vB, C: vC, E: vE }, [['C', IC, rowC], ['B', IB, rowB], ['E', -(IC + IB), rowE]]);
      } else {
        const { G: nG, D: nD, S: nS } = d.nodes;
        // el MOSFET es simétrico: si vds < 0 (como canal N) se intercambian D y S
        const rev = st.vds < 0;
        const vgs = rev ? st.vgs - st.vds : st.vgs, vds = Math.abs(st.vds);
        const f = fetEval(d.p, vgs, vds);
        const nDd = rev ? nS : nD, nSs = rev ? nD : nS;
        const vS = vOf(nSs), vG = vS + pol * vgs, vDd = vS + pol * vds;
        const ID = pol * (f.id + GJ * vds);  // entra por el drenador efectivo
        const rowD = { G: f.gm, D: f.gds + GJ, S: -(f.gm + f.gds + GJ) };
        const rowS = { G: -f.gm, D: -(f.gds + GJ), S: f.gm + f.gds + GJ };
        stampNL(A, b, { G: nG, D: nDd, S: nSs }, { G: vG, D: vDd, S: vS }, [['D', ID, rowD], ['S', -ID, rowS]]);
      }
    }
    V = solveLinear(A.map((r) => Array.from(r)), Array.from(b));
    let changed = false;
    for (const { c, j } of junctions) {
      const va = c._nodes[j.a] >= 0 ? V[c._nodes[j.a]] : 0, vk = c._nodes[j.k] >= 0 ? V[c._nodes[j.k]] : 0;
      const vd = va - vk;
      if (j.on && (vd - j.vf) / j.rs < 0) { j.on = false; changed = true; }
      else if (!j.on && vd > j.vf + 1e-6) { j.on = true; changed = true; }
    }
    // nuevo punto de trabajo de los transistores (con limitación) y prueba de convergencia
    let delta = 0;
    for (const d of nl) {
      const st = d.st, pol = d.p.pol;
      if (d.kind === 'bjt') {
        const vb = vOf(d.nodes.B), vc = vOf(d.nodes.C), ve = vOf(d.nodes.E);
        const vbe = pnjlim(pol * (vb - ve), st.vbe, d.p.vt, d.p.vcrit);
        const vbc = pnjlim(pol * (vb - vc), st.vbc, d.p.vt, d.p.vcrit);
        delta = Math.max(delta, Math.abs(vbe - st.vbe), Math.abs(vbc - st.vbc));
        st.vbe = vbe; st.vbc = vbc;
      } else {
        const vg = vOf(d.nodes.G), vdd = vOf(d.nodes.D), vs = vOf(d.nodes.S);
        const lim = (nv, ov, step) => ov + Math.max(-step, Math.min(step, nv - ov));
        const vgs = lim(pol * (vg - vs), st.vgs, 1.0), vds = lim(pol * (vdd - vs), st.vds, 3.0);
        delta = Math.max(delta, Math.abs(vgs - st.vgs), Math.abs(vds - st.vds));
        st.vgs = vgs; st.vds = vds;
      }
    }
    for (const mo of modules) { if (mo.changed) changed = true; mo.changed = false; }
    if (!changed && delta < 1e-6) { converged = true; net._iters = iter + 1; break; }
  }
  net._converged = converged;
  net._V = V.slice();
  if (!converged && nl.length) { for (const d of nl) d.c._nr = null; net._V = null; }
  const vAt = (i) => (i >= 0 ? V[i] : 0);
  // corrientes de una instancia BJT en la solución (entran por C y B)
  const bjtI = (d) => {
    const pol = d.p.pol, vb = vAt(d.nodes.B);
    const e = bjtEval(d.p, pol * (vb - vAt(d.nodes.E)), pol * (vb - vAt(d.nodes.C)));
    return { ic: pol * e.ic, ib: pol * e.ib };
  };

  const volt = (i) => (i >= 0 ? V[i] : 0);
  // Resultados por componente
  for (const c of comps) {
    const nd = c._nodes || [], m = c.part.model || {}, pr = c.props || {};
    c._v = nd.map(volt);
    c._padV = c._padNodes ? Object.fromEntries(Object.entries(c._padNodes).map(([k, i]) => [k, volt(i)])) : null;
    c._current = 0; c._power = 0; c._jI = [];
    if (c.burned) continue;
    for (const j of c._j || []) {
      const vd = c._v[j.a] - c._v[j.k];
      j.i = j.on ? (vd - j.vf) / j.rs : 0;
      c._jI.push(j.i);
    }
    const dv = (c._v[0] ?? 0) - (c._v[1] ?? 0);
    switch (m.type) {
      case 'resistor': { const R = pr.resistance ?? m.resistance; c._current = dv / R; c._power = dv * dv / R; break; }
      case 'ldr': case 'ntc': { const R = sensorResistance(m, pr); c._r = R; c._current = dv / R; c._power = dv * dv / R; break; }
      case 'led': case 'diode':
        c._current = c._jI[0]; c._power = c._current * dv; c._vr = -dv; break;
      case 'zener': {
        c._current = c._jI[0] - c._jI[1]; // positivo en directa
        c._power = Math.abs(c._current * dv);
        break;
      }
      case 'leds': c._current = Math.max(0, ...c._jI); break;
      case 'pot': {
        const R = pr.resistance ?? m.resistance, pos = pr.position ?? 0.5;
        c._power = (c._v[0] - c._v[1]) ** 2 / Math.max(R * pos, 0.5) + (c._v[1] - c._v[2]) ** 2 / Math.max(R * (1 - pos), 0.5);
        break;
      }
      case 'button': if (c.pressed) c._current = Math.abs(c._v[0] - c._v[1]) * 20; break;
      case 'spdt': c._current = Math.abs(c._v[1] - c._v[pr.state ? 2 : 0]) * 20; break;
      case 'battery': c._current = (m.v - dv) / m.r_int; c._power = c._current * dv; break;
      case 'capacitor': {
        c._vcap = dv;
        c._vcNew = dv;     // la página lo confirma (c._vc) al acabar cada paso de tiempo
        if (power.dt > 0) { c._current = ((pr.capacitance ?? m.capacitance) * (dv - (c._vc ?? 0))) / power.dt; c._power = Math.abs(c._current * dv); }
        break;
      }
      case 'bjt': {
        const t = termsOf(c), dev = c._dev;
        if (!t || !dev) break;
        let ic, ib;
        if (dev.darl) {
          const q1 = bjtI(dev.d1), q2 = bjtI(dev.d2);
          ic = q1.ic + q2.ic;
          ib = q1.ib + (vAt(dev.d1.nodes.B) - vAt(dev.X)) / dev.r1;
        } else ({ ic, ib } = bjtI(dev.d));
        const pol = m.polarity === 'pnp' ? -1 : 1, nf = dev.darl ? 2 : (m.nf ?? 1);
        c._ic = ic; c._ib = ib; c._ie = -(ic + ib);
        c._vbe = c._v[t.B] - c._v[t.E]; c._vce = c._v[t.C] - c._v[t.E];
        c._power = Math.abs(ic * c._vce) + Math.abs(ib * c._vbe);
        c._current = Math.abs(ic);
        const vbeN = pol * c._vbe, vceN = pol * c._vce;
        c._region = vbeN < 0.45 * nf || Math.abs(ic) < 1e-7 ? 'corte' : vceN < (dev.darl ? 1.0 : 0.3) ? 'saturacion' : 'activa';
        c._hfe = Math.abs(ib) > 1e-12 ? Math.abs(ic / ib) : 0;
        break;
      }
      case 'mosfet': {
        const t = termsOf(c);
        if (!t) break;
        const p = fetParams(m), pol = p.pol;
        let vgs = pol * (c._v[t.G] - c._v[t.S]), vds = pol * (c._v[t.D] - c._v[t.S]);
        const rev = vds < 0;
        if (rev) { vgs -= vds; vds = -vds; }
        const f = fetEval(p, vgs, vds);
        const body = c._jI?.[0] || 0;  // diodo interno (fuente → drenador en canal N)
        c._id = pol * (rev ? -f.id : f.id) - pol * body;
        c._vgs = c._v[t.G] - c._v[t.S]; c._vds = c._v[t.D] - c._v[t.S];
        c._power = Math.abs(c._id * c._vds);
        c._current = Math.abs(c._id);
        c._region = body > 1e-6 ? 'diodo' : f.region;
        c._rds = f.region === 'ohmica' && f.id > 1e-9 ? vds / f.id : null;
        break;
      }
      default: break;
    }
  }
  // medidas de los módulos (después de calcular las tensiones finales)
  for (const mo of modules) {
    const c = mo.c;
    const idx = {};
    c.part.pins.forEach((p, i) => { idx[p.id] = i; });
    c._vOf = (id) => (idx[id] === undefined ? 0 : c._v[idx[id]]);
    mo.beh.after?.(c, c._vOf, mo.s);
  }
  const srcCurrent = {};
  for (const s of sources) srcCurrent[s.tag] = s.i ?? (s.v - volt(s.node)) * s.g;
  return { V, volt, srcCurrent, pinVolt: (pin) => volt(net.pinNode(pin)), netVolt: (key) => volt(net.nodeOf(key)) };
}
