// Esquema clásico («de libro»): cada red es una línea horizontal a su altura, con la
// alimentación arriba y GND abajo. Las piezas de dos terminales van en vertical entre sus dos
// redes (como los peldaños de una escalera), los potenciómetros igual con el cursor por un lado,
// los transistores con su símbolo (base/puerta a la altura de su red) y el resto de integrados y
// módulos son cajas con cada pin a la altura de su red. Los pines de alimentación de las cajas
// salen por arriba y los de GND por abajo.
//
// Orden de las redes: por su «distancia eléctrica» a la alimentación y a GND a través de las
// piezas de dos terminales (no por la tensión del momento, para que el dibujo no salte mientras
// la simulación corre). Orden de las columnas: recorrido desde el core y varias pasadas de
// baricentro para acortar las líneas y que no atraviesen las cajas.

import { netNames, symbol } from './schematic.js';
import { assignRefs } from './datasheet.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const POWER = /^(5V|3V3|3\.3V|VBUS|VSYS|VIN|VCC|BAT|V\+|5V0|3V3_OUT|3V3\(OUT\))/i;
const TWO = new Set(['resistor', 'ldr', 'ntc', 'fuse', 'led', 'diode', 'zener', 'capacitor', 'battery', 'button', 'reed']);
const RUNG_LEN = 70;            // largo del símbolo en vertical
const RUNG_W = 78;              // ancho de la columna de una pieza de dos terminales
const GAP = 34;                 // separación entre columnas
const STUB = 16;                // patilla de las cajas
const STACK = 14;               // separación entre pines de una caja que van a la misma red

// valor corto para la etiqueta de la pieza («1 kΩ», «10 µF», «NPN 2N2222A»…)
function shortValue(c) {
  const n = c.part.name || '';
  const pr = c.props || {};
  if (pr.resistance != null) return fmtOhm(pr.resistance);
  if (pr.capacitance != null) return fmtF(pr.capacitance);
  const m = n.match(/(\d+(?:[.,]\d+)?\s?(?:[kKMmµunp])?\s?(?:Ω|F|V|Hz))/);
  if (m) return m[1].replace(/\s+/g, ' ');
  const w = n.split(/\s+/);
  return (w.length > 1 ? w.slice(1, 3).join(' ') : n).slice(0, 16);
}
const fmtOhm = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(2)} MΩ` : v >= 1e3 ? `${+(v / 1e3).toFixed(2)} kΩ` : `${+v.toFixed(1)} Ω`).replace('.', ',');
const fmtF = (v) => (v >= 1e-6 ? `${+(v * 1e6).toFixed(2)} µF` : v >= 1e-9 ? `${+(v * 1e9).toFixed(1)} nF` : `${+(v * 1e12).toFixed(0)} pF`).replace('.', ',');

export function renderSchematicClassic({ components, corePins, coreName, nodeOf, selected }) {
  const comps = components.filter((c) => c.part && c._nodes);
  const { names, coreByNode } = netNames({ components: comps, corePins, nodeOf });
  const refs = assignRefs(comps);
  const nameOf = (n) => names.get(n) ?? `?${n}`;
  const isGnd = (n) => n === -1 || nameOf(n) === 'GND';
  const isPwr = (n) => !isGnd(n) && POWER.test(nameOf(n));
  const isSig = (n) => !isGnd(n) && !isPwr(n);

  // ---------------------------------------------------------------- elementos
  const els = [];
  const core = { kind: 'box', id: 'core', core: true, name: coreName, pins: [] };
  for (const [n, list] of coreByNode) {
    const lbl = [...new Set(list.map((p) => (p.label || p.pin).replace(/^GND\d*$/i, 'GND')))].join('·');
    core.pins.push({ n, label: lbl.length > 16 ? lbl.slice(0, 15) + '…' : lbl });
  }
  els.push(core);
  for (const c of comps) {
    const t = c.part.model?.type;
    const nodes = c._nodes, pins = c.part.pins;
    const pinN = (re) => { const i = pins.findIndex((p) => re.test(p.id)); return i < 0 ? undefined : nodes[i]; };
    if (pins.length === 2 && c.part.params?.kind === 'buzzer' && nodes[0] !== nodes[1]) {
      els.push({ kind: 'rung', buzzer: true, id: c.id, c, nets: [nodes[0], nodes[1]] });
    } else if (pins.length === 2 && TWO.has(t) && nodes[0] !== nodes[1]) {
      els.push({ kind: 'rung', id: c.id, c, nets: [nodes[0], nodes[1]] });
    } else if (pins.length === 4 && t === 'button' && nodes[0] !== nodes[1]) {
      // pulsador de 4 patas: 1-3 y 2-4 están unidas por dentro
      els.push({ kind: 'rung', id: c.id, c, nets: [nodes[0], nodes[1]], symC: { ...c, part: { ...c.part, pins: pins.slice(0, 2) } } });
    } else if (pins.length === 3 && t === 'pot' && nodes[0] !== nodes[2]) {
      els.push({ kind: 'rung', pot: true, id: c.id, c, nets: [nodes[0], nodes[2]], wiper: nodes[1] });
    } else if (pins.length === 3 && t === 'bjt' && pinN(/^B$/i) !== undefined) {
      els.push({ kind: 'tr', id: c.id, c, p: c.part.model.polarity === 'pnp', mos: false, b: pinN(/^B$/i), cN: pinN(/^C$/i), e: pinN(/^E$/i) });
    } else if (pins.length === 3 && t === 'mosfet' && pinN(/^G$/i) !== undefined) {
      els.push({ kind: 'tr', id: c.id, c, p: c.part.model.channel === 'p', mos: true, b: pinN(/^G$/i), cN: pinN(/^D$/i), e: pinN(/^S$/i) });
    } else {
      els.push({ kind: 'box', id: c.id, c, name: c.part.name, pins: pins.map((p, i) => ({ n: nodes[i], label: p.id })).filter((p) => p.n !== undefined) });
    }
  }
  for (const e of els) {
    e.netsAll = e.kind === 'rung' ? [...e.nets, ...(e.pot ? [e.wiper] : [])] : e.kind === 'tr' ? [e.b, e.cN, e.e].filter((n) => n !== undefined) : e.pins.map((p) => p.n);
  }
  const rungs = els.filter((e) => e.kind === 'rung');
  const trs = els.filter((e) => e.kind === 'tr');
  const boxes = els.filter((e) => e.kind === 'box');

  // ---------------------------------------------------------------- niveles de las redes
  const allNets = new Set(els.flatMap((e) => e.netsAll));
  const pwrNets = [...allNets].filter(isPwr).sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'es', { numeric: true }));
  const gndNets = [...allNets].filter(isGnd);
  const sigNets = [...allNets].filter(isSig);
  // distancias por las piezas de dos terminales (y de colector a emisor en los transistores)
  const adj = new Map();
  const link = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a); };
  for (const r of rungs) link(r.nets[0], r.nets[1]);
  for (const t of trs) if (t.cN !== undefined && t.e !== undefined) link(t.cN, t.e);
  const bfs = (starts) => {
    const d = new Map(starts.map((s) => [s, 0]));
    const q = [...starts];
    while (q.length) { const x = q.shift(); for (const y of adj.get(x) || []) if (!d.has(y)) { d.set(y, d.get(x) + 1); q.push(y); } }
    return d;
  };
  const dP = bfs(pwrNets), dG = bfs(gndNets);
  const score = (n) => {
    const p = dP.get(n), g = dG.get(n);
    if (p != null && g != null) return p / (p + g);
    if (p != null) return Math.min(0.45, 0.1 * p);           // solo llega a la alimentación: arriba
    if (g != null) return Math.max(0.55, 1 - 0.12 * g);      // solo llega a GND: abajo
    return 0.5;
  };
  sigNets.sort((a, b) => score(a) - score(b) || nameOf(a).localeCompare(nameOf(b), 'es', { numeric: true }));
  // la base/puerta de un transistor, por debajo de su colector/drenador
  for (const t of trs) {
    if (!isSig(t.b) || t.cN === undefined || !isSig(t.cN)) continue;
    if (sigNets.indexOf(t.cN) > sigNets.indexOf(t.b)) { sigNets.splice(sigNets.indexOf(t.b), 1); sigNets.splice(sigNets.indexOf(t.cN) + 1, 0, t.b); }
  }
  const levels = [...pwrNets, ...sigNets, ...gndNets];
  const lvl = new Map(levels.map((n, i) => [n, i]));

  // separación entre niveles: lo justo para que quepa cada pieza vertical entre sus redes
  const gaps = levels.map(() => 34);
  const need = (a, b, len) => {
    const i = Math.min(lvl.get(a), lvl.get(b)), j = Math.max(lvl.get(a), lvl.get(b));
    if (i === j) return;
    let sum = 0;
    for (let k = i; k < j; k++) sum += gaps[k];
    if (len > sum) for (let k = i; k < j; k++) gaps[k] += (len - sum) / (j - i);
  };
  [...rungs].sort((a, b) => Math.abs(lvl.get(a.nets[0]) - lvl.get(a.nets[1])) - Math.abs(lvl.get(b.nets[0]) - lvl.get(b.nets[1])))
    .forEach((r) => need(r.nets[0], r.nets[1], RUNG_LEN + 20));
  for (const t of trs) { if (t.cN !== undefined) need(t.b, t.cN, 26); if (t.e !== undefined) need(t.b, t.e, 26); }
  // pines de una caja que van a la misma red: se apilan debajo y necesitan sitio
  for (const b of boxes) {
    const cnt = new Map();
    for (const p of b.pins) if (isSig(p.n)) cnt.set(p.n, (cnt.get(p.n) || 0) + 1);
    for (const [n, k] of cnt) if (k > 1 && lvl.get(n) < levels.length - 1) gaps[lvl.get(n)] = Math.max(gaps[lvl.get(n)], (k - 1) * STACK + 22);
  }
  // aire bajo las líneas de alimentación (títulos de las cajas) y sobre GND
  if (pwrNets.length) gaps[pwrNets.length - 1] += 30;
  if (gndNets.length && levels.length > 1) gaps[levels.length - 1 - gndNets.length] += 14;
  const Y0 = 46;
  const ys = [];
  levels.forEach((_, i) => { ys.push(i === 0 ? Y0 : ys[i - 1] + gaps[i - 1]); });
  const yOf = (n) => ys[lvl.get(n)];
  const sigTop = sigNets.length ? yOf(sigNets[0]) : Y0 + 60, sigBot = sigNets.length ? yOf(sigNets[sigNets.length - 1]) : sigTop;

  // ---------------------------------------------------------------- tamaño de las cajas
  for (const e of boxes) {
    const sig = e.pins.filter((p) => isSig(p.n));
    const top = e.pins.filter((p) => isPwr(p.n)), bot = e.pins.filter((p) => isGnd(p.n));
    const longest = Math.max(4, ...sig.map((p) => p.label.length));
    const tb = Math.max(top.length, bot.length, 1);
    const tbLong = Math.max(3, ...[...top, ...bot].map((p) => p.label.length));
    e.w = Math.max(e.core ? 96 : 76, longest * 6.2 * (e.core ? 1 : 2) + 24, tb * (tbLong * 6 + 12) + 10);
    e.sig = sig; e.top = top; e.bot = bot;
  }

  // ---------------------------------------------------------------- colocación
  // Coloca en x según `order`, decide el lado de cada pin de las cajas y devuelve los puntos de
  // conexión de cada red. `prev` (conexiones de la pasada anterior) orienta los pines.
  const place = (order, prev) => {
    let x = 30;
    for (const e of order) {
      if (e.kind === 'rung') { const extra = e.pot ? 22 : 0; e.x = x + 16 + extra; x += RUNG_W + extra + GAP * 0.4; }
      else if (e.kind === 'tr') { e.x = x + 34; x += 34 + 96; }
      else { e.xl = x + STUB; e.xr = e.xl + e.w; e.x = (e.xl + e.xr) / 2; x = e.xr + STUB + (e.core ? 76 : GAP); }   // tras el core, sitio para los nombres de red
    }
    const conns = new Map();
    const addC = (n, px, o) => (conns.get(n) || conns.set(n, []).get(n)).push({ x: px, ...o });
    const otherX = (n, self) => {
      const xs = prev ? (prev.get(n) || []).filter((c) => c.el !== self).map((c) => c.x) : els.filter((o) => o !== self && o.netsAll.includes(n)).map((o) => o.x);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : self.x + 1;
    };
    for (const e of boxes) {
      e.pinPos = [];
      const groups = new Map();
      for (const p of e.sig) (groups.get(p.n) || groups.set(p.n, []).get(p.n)).push(p);
      const usedSide = new Set();
      for (const [n, list] of groups) {
        let side = e.core ? 1 : (otherX(n, e) < e.x ? -1 : 1);
        const y = yOf(n);
        if (!e.core && usedSide.has(`${side}:${y}`)) side = -side;
        usedSide.add(`${side}:${y}`);
        const px = side < 0 ? e.xl - STUB : e.xr + STUB;
        list.forEach((p, k) => e.pinPos.push({ ...p, side, y: y + k * STACK, base: y, px, stacked: list.length > 1 }));
        addC(n, px, { el: e, leftPin: side < 0 });
      }
      const spread = (list, up) => list.forEach((p, i) => {
        const px = e.xl + (e.w * (i + 1)) / (list.length + 1);
        e.pinPos.push({ ...p, side: 0, up, px });
        addC(p.n, px, { el: e });
      });
      spread(e.top, true);
      spread(e.bot, false);
      const yy = e.pinPos.filter((p) => p.side).map((p) => p.y);
      const mid = (sigTop + sigBot) / 2;
      e.yt = yy.length ? Math.min(...yy) - 24 : mid - 22;
      e.yb = yy.length ? Math.max(...yy) + 20 : mid + 22;
      for (const p of e.pinPos) if (!p.side) p.y = p.up ? e.yt : e.yb;
    }
    for (const r of rungs) {
      for (const n of r.nets) addC(n, r.x, { el: r });
      if (r.pot) addC(r.wiper, r.x - 26, { el: r });
    }
    for (const t of trs) {
      addC(t.b, t.x - 28, { el: t });
      if (t.cN !== undefined) addC(t.cN, t.x + 16, { el: t });
      if (t.e !== undefined) addC(t.e, t.x + 16, { el: t });
    }
    return { conns, W: x + 30 };
  };

  // ---------------------------------------------------------------- orden de las columnas
  const byNet = new Map();
  els.forEach((e) => { for (const n of new Set(e.netsAll)) if (isSig(n)) (byNet.get(n) || byNet.set(n, []).get(n)).push(e); });
  let order = [core];
  const seen = new Set([core]);
  const q = [core];
  while (q.length) {
    const e = q.shift();
    const nets = [...new Set(e.netsAll)].filter((n) => byNet.has(n)).sort((a, b) => lvl.get(a) - lvl.get(b));
    for (const n of nets) for (const o of byNet.get(n)) if (!seen.has(o)) { seen.add(o); order.push(o); q.push(o); }
  }
  for (const e of els) if (!seen.has(e)) order.push(e);
  // baricentro sobre posiciones reales: cada pieza va hacia la media de los puntos de su red
  let res = place(order, null);
  for (let pass = 0; pass < 5; pass++) {
    const tgt = new Map();
    for (const e of order) {
      if (e === core) { tgt.set(e, -1e9); continue; }
      let s = 0, k = 0;
      for (const n of new Set(e.netsAll)) {
        if (!isSig(n)) continue;
        for (const c of res.conns.get(n) || []) if (c.el !== e) { s += c.x; k++; }
      }
      tgt.set(e, k ? (s / k + e.x) / 2 : e.x);
    }
    order = [...order].sort((a, b) => tgt.get(a) - tgt.get(b));
    res = place(order, res.conns);
  }
  // mejora local: intercambia vecinos o mueve una pieza mientras baje el coste (largo de las
  // líneas + mucho por cada línea que tendría que rodear una caja)
  const cost = (r) => {
    let c = 0;
    for (const n of levels) {
      const xs = (r.conns.get(n) || []).map((k) => k.x);
      if (xs.length < 2) continue;
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y = yOf(n);
      c += (x1 - x0) * (isSig(n) ? 1 : 0.15);
      for (const b of boxes) if (x0 < b.xl - STUB + 1 && x1 > b.xr + STUB - 1 && y > b.yt - 2 && y < b.yb + 2) c += 600;
    }
    return c;
  };
  let bestCost = cost(res);
  // con muchas piezas se limita la búsqueda (cerca de su sitio y menos pasadas) para que no tarde
  const big = order.length > 40, reach = big ? 10 : order.length, sweeps = big ? 3 : 6;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    let improved = false;
    for (let i = 1; i < order.length; i++) {
      for (let j = Math.max(1, i - reach); j < Math.min(order.length, i + reach + 1); j++) {
        if (i === j) continue;
        const cand = [...order];
        const [e] = cand.splice(i, 1);
        cand.splice(j, 0, e);
        const r = place(cand, res.conns);
        const c = cost(r);
        if (c < bestCost - 0.5) { order = cand; res = r; bestCost = c; improved = true; }
      }
    }
    if (!improved) break;
  }
  res = place(order, res.conns);
  const { conns, W } = res;

  // ---------------------------------------------------------------- líneas de las redes
  // nº de terminales de la red (dos pines de una caja que van a la misma red cuentan los dos)
  const count = (n) => {
    let k = (conns.get(n) || []).length;
    for (const b of boxes) k += Math.max(0, b.pinPos.filter((p) => p.n === n && p.side).length - 1);
    return k;
  };
  // extremos de la línea de cada red
  const ext = new Map();
  for (const n of levels) { const xs = (conns.get(n) || []).map((c) => c.x); if (new Set(xs).size > 1) ext.set(n, [Math.min(...xs), Math.max(...xs)]); }
  const detourK = new Map();
  const sel = (id) => selected?.has(`c:${id}`);
  let wires = '', out = '', marks = '';
  for (const n of levels) {
    const xs = [...new Set((conns.get(n) || []).map((c) => c.x))].sort((a, b) => a - b);
    if (xs.length < 2) continue;
    const y = yOf(n), nm = nameOf(n), x0 = xs[0], x1 = xs[xs.length - 1];
    let d = `M${x0} ${y}`;
    // rodea por arriba las cajas que la línea atravesaría
    for (const b of boxes) {
      const L = b.xl - STUB, R = b.xr + STUB;
      if (!(x0 < L + 1 && x1 > R - 1) || !(y > b.yt - 2 && y < b.yb + 2)) continue;
      const own = b.pinPos.filter((p) => p.n === n && p.side);
      const k = (detourK.get(b) || 0) + 1;
      detourK.set(b, k);
      const xa = L - 5 * k, xb = R + 5 * k, yt = b.yt - 22 - 6 * k;
      d += ` H${xa} V${yt} H${xb} V${y}`;
      for (const p of own) wires += `<path d="M${p.side < 0 ? xa : p.px} ${y} H${p.side < 0 ? p.px : xb}" class="sw sig" data-net="${esc(nm)}"/>`;
    }
    d += ` H${x1}`;
    const cls = isGnd(n) ? 'sw gnd sig' : isPwr(n) ? 'sw pwr sig' : 'sw sig';
    wires += `<path d="${d}" class="${cls}" data-net="${esc(nm)}"/>`;
    for (const px of xs) if (px > x0 && px < x1) marks += `<circle cx="${px}" cy="${y}" r="2.6" class="jd"/>`;
  }

  // nombre de cada red (con su tensión) al principio de la línea
  for (const n of levels) {
    const cs = conns.get(n) || [];
    const xs = [...new Set(cs.map((c) => c.x))];
    if (xs.length < 2) continue;
    const y = yOf(n), x0 = Math.min(...xs), nm = nameOf(n);
    if (isGnd(n)) {
      marks += `<g class="net ng" data-net="${esc(nm)}" data-node="${n}"><path d="M${x0 - 14} ${y} V${y + 8} M${x0 - 21} ${y + 8} H${x0 - 7} M${x0 - 18} ${y + 12} H${x0 - 10} M${x0 - 15} ${y + 16} H${x0 - 13}" class="gs"/><path d="M${x0 - 14} ${y} H${x0}" class="sw gnd"/><text x="${x0 - 4}" y="${y + 27}" class="gt">GND</text></g>`;
    } else {
      const left = cs.find((c) => c.x === x0)?.leftPin;
      marks += `<g class="net ${isPwr(n) ? 'np' : 'nn'}" data-net="${esc(nm)}" data-node="${n}"><text x="${left ? x0 - 4 : x0 + 4}" y="${y - 5}"${left ? ' text-anchor="end"' : ''} class="${isPwr(n) ? 'pt' : 'tl'}">${esc(nm)}<tspan class="v"></tspan></text></g>`;
    }
  }
  const nc = (x, y) => `<path d="M${x - 3} ${y - 3} l6 6 m0 -6 l-6 6" class="nc"/>`;

  // ---------------------------------------------------------------- piezas verticales
  for (const r of rungs) {
    const [n0, n1] = r.nets;
    const y0 = yOf(n0), y1 = yOf(n1);
    // el cuerpo va en el hueco más grande entre las líneas que cruzan su columna
    const top = Math.min(y0, y1), bot = Math.max(y0, y1);
    const cut = levels.filter((n) => !r.nets.includes(n) && yOf(n) > top && yOf(n) < bot && ext.has(n) && ext.get(n)[0] < r.x - 1 && ext.get(n)[1] > r.x + 1).map(yOf).sort((a, b) => a - b);
    const edges = [top, ...cut, bot];
    let best = [edges[0], edges[1]];
    for (let i = 1; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > best[1] - best[0]) best = [edges[i], edges[i + 1]];
    // el potenciómetro, mejor en el hueco donde está la red de su cursor (así no cruza nada)
    if (r.pot) {
      const wy = yOf(r.wiper);
      for (let i = 0; i < edges.length - 1; i++) if (wy > edges[i] && wy < edges[i + 1] && edges[i + 1] - edges[i] >= RUNG_LEN + 4) best = [edges[i], edges[i + 1]];
    }
    const mid = best[1] - best[0] >= RUNG_LEN + 4 ? (best[0] + best[1]) / 2 : (top + bot) / 2;
    const s = sel(r.id);
    const lx = r.x + (r.c.part.model?.type === 'led' || r.buzzer ? 26 : 20);
    out += `<g class="comp${s ? ' sel' : ''}${r.c.burned ? ' burned' : ''}" data-comp="${esc(r.id)}">`;
    let at;
    if (r.pot) {
      const ys0 = mid - 35;
      out += `<rect x="${r.x - 34}" y="${ys0 - 4}" width="${RUNG_W + 18}" height="78" class="hit"/><line x1="${r.x}" y1="${ys0}" x2="${r.x}" y2="${ys0 + 20}" class="sw"/><rect x="${r.x - 6}" y="${ys0 + 20}" width="12" height="30" class="sb"/><line x1="${r.x}" y1="${ys0 + 50}" x2="${r.x}" y2="${ys0 + 70}" class="sw"/>`;
      out += `<path d="M${r.x - 26} ${mid} H${r.x - 9} M${r.x - 14} ${mid - 4} L${r.x - 8} ${mid} L${r.x - 14} ${mid + 4}" class="sw"/>`;
      at = y0 < y1 ? [[r.x, ys0], [r.x, ys0 + 70]] : [[r.x, ys0 + 70], [r.x, ys0]];
      if (count(r.wiper) < 2) marks += nc(r.x - 26, mid);
      else wires += `<path d="M${r.x - 26} ${mid} V${yOf(r.wiper)}" class="sw sig" data-net="${esc(nameOf(r.wiper))}"/>`;
    } else if (r.buzzer) {
      // zumbador: altavoz pequeño con el + hacia la red de arriba (si va así cableado)
      const ys0 = mid - 35;
      out += `<rect x="${r.x - 14}" y="${ys0 - 4}" width="${RUNG_W - 4}" height="78" class="hit"/><line x1="${r.x}" y1="${ys0}" x2="${r.x}" y2="${mid - 9}" class="sw"/><line x1="${r.x}" y1="${mid + 9}" x2="${r.x}" y2="${ys0 + 70}" class="sw"/>`;
      out += `<rect x="${r.x - 5}" y="${mid - 9}" width="10" height="18" class="sb"/><path d="M${r.x + 5} ${mid - 5} L${r.x + 14} ${mid - 13} V${mid + 13} L${r.x + 5} ${mid + 5}" class="sb"/>`;
      out += `<text x="${r.x - 12}" y="${y0 < y1 ? ys0 + 14 : ys0 + 64}" class="sp">+</text>`;
      at = y0 < y1 ? [[r.x, ys0], [r.x, ys0 + 70]] : [[r.x, ys0 + 70], [r.x, ys0]];
    } else {
      const sym = symbol(r.symC || r.c);
      const ys0 = mid - sym.w / 2;
      const flip = y0 > y1;
      // rotate(90) lleva (px,py) a (tx − py, ty + px); rotate(−90), a (tx + py, ty − px)
      const tr = flip ? `translate(${r.x - sym.h / 2},${ys0 + sym.w}) rotate(-90)` : `translate(${r.x + sym.h / 2},${ys0}) rotate(90)`;
      at = sym.at.map(([px, py]) => (flip ? [r.x - sym.h / 2 + py, ys0 + sym.w - px] : [r.x + sym.h / 2 - py, ys0 + px]));
      out += `<rect x="${r.x - 14}" y="${ys0 - 4}" width="${RUNG_W - 4}" height="${sym.w + 8}" class="hit"/><g transform="${tr}">${sym.draw}</g>`;
    }
    out += `<text x="${lx}" y="${mid - 2}" class="rf">${esc(refs.get(r.id) || '')}</text><text x="${lx}" y="${mid + 11}" class="rv">${esc(shortValue(r.c))}</text></g>`;
    r.nets.forEach((n, i) => {
      const [px, py] = at[i];
      const ny = yOf(n);
      if (count(n) < 2) { wires += `<path d="M${px} ${py} V${py + (ny < py ? -8 : 8)}" class="sw"/>`; marks += nc(px, py + (ny < py ? -8 : 8)); return; }
      wires += `<path d="M${px} ${py} V${ny}${Math.abs(px - r.x) > 0.5 ? ` H${r.x}` : ''}" class="sw sig" data-net="${esc(nameOf(n))}"/>`;
    });
  }

  // ---------------------------------------------------------------- transistores
  for (const t of trs) {
    const yB = yOf(t.b), x = t.x, s = sel(t.id);
    const yC = t.cN !== undefined ? yOf(t.cN) : yB - 30, yE = t.e !== undefined ? yOf(t.e) : yB + 30;
    const sC = yC <= yE ? -1 : 1, sE = -sC;   // el colector/drenador va hacia su red y el emisor/fuente al otro lado
    out += `<g class="comp${s ? ' sel' : ''}${t.c.burned ? ' burned' : ''}" data-comp="${esc(t.id)}"><rect x="${x - 30}" y="${yB - 24}" width="96" height="48" class="hit"/>`;
    if (!t.mos) {
      out += `<line x1="${x}" y1="${yB - 13}" x2="${x}" y2="${yB + 13}" class="sw2"/><path d="M${x - 28} ${yB} H${x}" class="sw"/>`;
      out += `<path d="M${x} ${yB + sC * 6} L${x + 16} ${yB + sC * 16}" class="sw"/><path d="M${x} ${yB + sE * 6} L${x + 16} ${yB + sE * 16}" class="sw"/>`;
      // flecha del emisor: hacia fuera en NPN, hacia dentro en PNP (sobre el tramo inclinado)
      const ux = 16 / Math.hypot(16, 10), uy = (sE * 10) / Math.hypot(16, 10);
      const tip = t.p ? [x + 3 * ux, yB + sE * 6 + 3 * uy] : [x + 14 * ux, yB + sE * 6 + 14 * uy];
      const dir = t.p ? -1 : 1;
      const bx = tip[0] - dir * 7 * ux, by = tip[1] - dir * 7 * uy;
      out += `<path d="M${tip[0]} ${tip[1]} L${bx - 3 * uy} ${by + 3 * ux} L${bx + 3 * uy} ${by - 3 * ux} Z" class="arw"/>`;
    } else {
      out += `<path d="M${x - 28} ${yB} H${x - 7} M${x - 7} ${yB - 12} V${yB + 12}" class="sw"/><line x1="${x}" y1="${yB - 13}" x2="${x}" y2="${yB + 13}" class="sw2"/>`;
      out += `<path d="M${x} ${yB + sC * 9} H${x + 16} V${yB + sC * 16} M${x} ${yB + sE * 9} H${x + 16} V${yB + sE * 16} M${x} ${yB} H${x + 8} V${yB + sE * 9}" class="sw"/>`;
      out += `<path d="M${x + (t.p ? 7 : 1)} ${yB} l${t.p ? -6 : 6} -3 v6 Z" class="arw"/>`;
    }
    out += `<text x="${x + 24}" y="${yB - 2}" class="rf">${esc(refs.get(t.id) || '')}</text><text x="${x + 24}" y="${yB + 11}" class="rv">${esc(shortValue(t.c))}</text></g>`;
    const lead = (n, yEnd, d16) => {
      if (n === undefined) return;
      if (count(n) < 2) { marks += nc(x + 16, yB + d16); return; }
      wires += `<path d="M${x + 16} ${yB + d16} V${yEnd}" class="sw sig" data-net="${esc(nameOf(n))}"/>`;
    };
    lead(t.cN, yC, sC * 16);
    lead(t.e, yE, sE * 16);
    if (count(t.b) < 2) marks += nc(x - 28, yB);
  }

  // ---------------------------------------------------------------- cajas
  for (const e of boxes) {
    const s = !e.core && sel(e.id);
    const ttl = e.core ? e.name : `${refs.get(e.id) || ''} ${e.name}`;
    const maxCh = Math.floor((e.w + 2 * STUB) / 6.2);
    out += `<g class="${e.core ? 'core' : `comp${s ? ' sel' : ''}${e.c?.burned ? ' burned' : ''}`}"${e.core ? '' : ` data-comp="${esc(e.id)}"`}>`;
    out += `<rect x="${e.xl - STUB}" y="${e.yt - 18}" width="${e.w + 2 * STUB}" height="${e.yb - e.yt + 22}" class="hit"/>`;
    out += `<rect x="${e.xl}" y="${e.yt}" width="${e.w}" height="${e.yb - e.yt}" rx="4" class="${e.core ? 'cb' : 'sb'}"/>`;
    out += `<text x="${e.x}" y="${e.yt - 5}" text-anchor="middle" class="${e.core ? 'ct2' : 'cn'}">${esc(ttl.length > maxCh ? ttl.slice(0, maxCh - 1) + '…' : ttl)}</text>`;
    for (const p of e.pinPos) {
      const dn = esc(nameOf(p.n));
      if (p.side) {
        const xe = p.side < 0 ? e.xl : e.xr;
        out += `<line x1="${xe}" y1="${p.y}" x2="${p.px}" y2="${p.y}" class="sw sig" data-net="${dn}"/><text x="${xe - p.side * 4}" y="${p.y + 3.5}" text-anchor="${p.side < 0 ? 'start' : 'end'}" class="pn">${esc(p.label)}</text>`;
        if (p.y !== p.base) { wires += `<path d="M${p.px} ${p.y} V${p.y - STACK}" class="sw sig" data-net="${dn}"/>`; marks += `<circle cx="${p.px}" cy="${p.y - STACK}" r="2.6" class="jd"/>`; }
        if (count(p.n) < 2) marks += nc(p.px, p.y);
      } else {
        out += `<text x="${p.px}" y="${p.up ? p.y + 11 : p.y - 4}" text-anchor="middle" class="pn">${esc(p.label)}</text>`;
        if (count(p.n) < 2) { wires += `<path d="M${p.px} ${p.y} V${p.y + (p.up ? -8 : 8)}" class="sw"/>`; marks += nc(p.px, p.y + (p.up ? -8 : 8)); continue; }
        wires += `<path d="M${p.px} ${p.y} V${yOf(p.n)}" class="sw sig ${isGnd(p.n) ? 'gnd' : 'pwr'}" data-net="${dn}"/>`;
      }
    }
    out += '</g>';
  }

  const H = ys[ys.length - 1] + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" class="schem classic">
<style>
.schem{font:11px system-ui,sans-serif}
.sw{stroke:#cfd8dc;stroke-width:1.4;fill:none}.sw2{stroke:#cfd8dc;stroke-width:3;fill:none}.sa{stroke:#ffb300;stroke-width:1.3;fill:none}
.sw.pwr{stroke:#ef9a9a}.sw.gnd{stroke:#a5d6a7}.arw{fill:#cfd8dc}
.sb{stroke:#cfd8dc;stroke-width:1.6;fill:#263238}.cb{fill:#1b5e20;stroke:#66bb6a;stroke-width:1.5}.ct2{fill:#a5d6a7;font-weight:600;font-size:11px}
.pn{fill:#b0bec5;font-size:9.5px}.cn{fill:#eceff1;font-size:10.5px}.sp{fill:#ffb300;font-size:11px}
.rf{fill:#eceff1;font-size:10.5px;font-weight:600}.rv{fill:#b0bec5;font-size:10px}
.gs{stroke:#66bb6a;stroke-width:1.6;fill:none}.gt{fill:#a5d6a7;font-size:9.5px}.pt{fill:#ef9a9a;font-size:10px;font-weight:600}
.nc{stroke:#ff7043;stroke-width:1.3}.jd{fill:#eceff1}.tl{fill:#90caf9;font-size:10px}.v{fill:#ffd54f;font-weight:400}
.sig.hl{stroke:#ffeb3b;stroke-width:2.4}.net.hl text{fill:#ffeb3b}
.comp .hit,.core .hit{fill:transparent}.comp .hit{cursor:pointer}.comp.sel .hit{fill:rgba(79,195,247,.12);stroke:#4fc3f7}.comp.burned .sb{stroke:#ff5252}
</style>
${wires}${out}${marks}</svg>`;
}
