// Vista de esquema 2D: cada pieza con su símbolo y, en cada terminal, la etiqueta de su red
// (estilo «etiquetas de red»: dos terminales con la misma etiqueta están unidos). Las redes
// que llegan a un pin del core toman su nombre (GND, 5V, D13…); el resto se numeran N1, N2…
// Con la simulación en marcha, cada etiqueta lleva la tensión de su nodo.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const POWER = /^(GND|5V|3V3|3\.3V|VBUS|VSYS|VIN|VCC|BAT|V\+|5V0|3V3_OUT)/i;

// nombres de red a partir de los pines del core conectados
export function netNames({ components, corePins, nodeOf }) {
  const used = new Map();   // nodo -> veces que lo usa una pieza
  for (const c of components) for (const n of c._nodes || []) used.set(n, (used.get(n) || 0) + 1);
  const names = new Map([[-1, 'GND']]);
  const coreByNode = new Map();
  for (const p of corePins) {
    const n = nodeOf(p.net);
    if (!used.has(n)) continue;
    const list = coreByNode.get(n) || [];
    list.push(p);
    coreByNode.set(n, list);
  }
  for (const [n, list] of coreByNode) {
    if (names.has(n)) continue;
    const pw = list.find((p) => POWER.test(p.pin));
    names.set(n, (pw || list[0]).pin.replace(/^GND\d*$/, 'GND'));
  }
  let k = 1;
  for (const c of components) for (const n of c._nodes || []) if (!names.has(n)) names.set(n, `N${k++}`);
  return { names, coreByNode };
}

// Símbolos: dibujan en (0,0)-(w,h) y devuelven los puntos de conexión de cada pin
export function symbol(c) {
  const m = c.part.model || {}, pins = c.part.pins;
  const t = m.type;
  const two = pins.length === 2;
  if (two && (t === 'resistor' || t === 'ldr' || t === 'ntc' || t === 'fuse')) {
    return { w: 70, h: 24, draw: `<rect x="20" y="6" width="30" height="12" class="sb"/><line x1="0" y1="12" x2="20" y2="12" class="sw"/><line x1="50" y1="12" x2="70" y2="12" class="sw"/>${t === 'ldr' ? '<path d="M24 -2 l6 6 M30 -2 l6 6" class="sa"/>' : ''}${t === 'ntc' ? '<path d="M18 20 L52 4" class="sw"/>' : ''}`, at: [[0, 12], [70, 12]] };
  }
  if (two && (t === 'led' || t === 'diode' || t === 'zener')) {
    // pines: ánodo primero normalmente; busca A/K
    const ai = Math.max(0, pins.findIndex((p) => /^(A|\+|ANODE)$/i.test(p.id)));
    const at = [[0, 12], [70, 12]];
    const pts = ai === 0 ? at : [at[1], at[0]];
    return { w: 70, h: 24, draw: `<line x1="0" y1="12" x2="24" y2="12" class="sw"/><path d="M24 2 L24 22 L44 12 Z" class="sb"/><line x1="44" y1="2" x2="44" y2="22" class="sw"/>${t === 'zener' ? '<path d="M44 2 l-4 -3 M44 22 l4 3" class="sw"/>' : ''}<line x1="44" y1="12" x2="70" y2="12" class="sw"/>${t === 'led' ? '<path d="M34 0 l6 -7 m-3 0 h3 v3 M41 2 l6 -7 m-3 0 h3 v3" class="sa"/>' : ''}`, at: pts };
  }
  if (two && t === 'capacitor') {
    const pol = m.polarized;
    return { w: 70, h: 24, draw: `<line x1="0" y1="12" x2="31" y2="12" class="sw"/><line x1="31" y1="2" x2="31" y2="22" class="sw2"/>${pol ? '<path d="M39 2 Q35 12 39 22" class="sw2" fill="none"/><text x="22" y="6" class="sp">+</text>' : '<line x1="39" y1="2" x2="39" y2="22" class="sw2"/>'}<line x1="39" y1="12" x2="70" y2="12" class="sw"/>`, at: [[0, 12], [70, 12]] };
  }
  if (two && t === 'battery') {
    return { w: 70, h: 24, draw: `<line x1="0" y1="12" x2="31" y2="12" class="sw"/><line x1="31" y1="0" x2="31" y2="24" class="sw2"/><line x1="39" y1="6" x2="39" y2="18" class="sw2"/><line x1="39" y1="12" x2="70" y2="12" class="sw"/><text x="22" y="4" class="sp">+</text>`, at: [[0, 12], [70, 12]] };
  }
  if (two && (t === 'button' || t === 'reed')) {
    return { w: 70, h: 24, draw: `<line x1="0" y1="16" x2="22" y2="16" class="sw"/><circle cx="23" cy="16" r="2" class="sb"/><line x1="25" y1="15" x2="46" y2="8" class="sw"/><circle cx="47" cy="16" r="2" class="sb"/><line x1="49" y1="16" x2="70" y2="16" class="sw"/>`, at: [[0, 16], [70, 16]] };
  }
  // caja genérica: pines repartidos a izquierda y derecha
  const half = Math.ceil(pins.length / 2);
  const rows = Math.max(half, pins.length - half);
  const longest = Math.max(...pins.map((p) => p.id.length));
  const h = Math.max(24, rows * 14 + 10), w = Math.max(92, 40 + 2 * (longest * 6 + 4));
  const at = [];
  let draw = `<rect x="16" y="0" width="${w - 32}" height="${h}" class="sb" rx="3"/>`;
  pins.forEach((p, i) => {
    const left = i < half, row = left ? i : pins.length - 1 - i;   // como un DIP: la derecha sube
    const y = 12 + row * 14;
    if (left) { draw += `<line x1="0" y1="${y}" x2="16" y2="${y}" class="sw"/><text x="19" y="${y + 3.5}" class="pn">${esc(p.id)}</text>`; at.push([0, y]); }
    else { draw += `<line x1="${w - 16}" y1="${y}" x2="${w}" y2="${y}" class="sw"/><text x="${w - 19}" y="${y + 3.5}" class="pn" text-anchor="end">${esc(p.id)}</text>`; at.push([w, y]); }
  });
  return { w, h, draw, at, box: true };
}

export function renderSchematic({ components, corePins, coreName, nodeOf, volt, selected, cols = 2 }) {
  const comps = components.filter((c) => c.part && c._nodes);
  const { names, coreByNode } = netNames({ components: comps, corePins, nodeOf });
  // la tensión va en un <tspan> aparte: se actualiza sin redibujar el esquema (updateSchematicVolts)
  const label = (x, y, n, side) => {
    const name = names.get(n) ?? '?';
    const cls = name === 'GND' ? 'ng' : POWER.test(name) ? 'np' : /^N\d+$/.test(name) ? 'nn' : 'nc';
    const tw = (name.length + (volt ? 7 : 0)) * 6.1 + 8;
    const x0 = side < 0 ? x - 6 - tw : x + 6;
    return `<g class="net ${cls}" data-net="${esc(name)}" data-node="${n}"><line x1="${x}" y1="${y}" x2="${side < 0 ? x - 6 : x + 6}" y2="${y}" class="sw"/><rect x="${x0}" y="${y - 7}" width="${tw}" height="14" rx="7"/><text x="${x0 + tw / 2}" y="${y + 3.5}" text-anchor="middle">${esc(name)}<tspan class="v"></tspan></text></g>`;
  };

  let out = '', y = 20;
  // bloque del core: solo los pines que usa el circuito
  // un renglón por red (los GND repetidos de la placa salen una vez)
  const cpins = [...coreByNode.entries()].map(([n, list]) => {
    const labels = [...new Set(list.map((p) => (p.label || p.pin).replace(/^GND\d*$/i, 'GND')))];
    return { p: { pin: list[0].pin, label: labels.join(' · ') }, n };
  });
  cpins.sort((a, b) => a.p.pin.localeCompare(b.p.pin, 'es', { numeric: true }));
  const coreH = Math.max(40, cpins.length * 16 + 26);
  out += `<g class="core"><rect x="20" y="${y}" width="150" height="${coreH}" rx="6" class="cb"/><text x="95" y="${y + 16}" text-anchor="middle" class="ct">${esc(coreName)}</text>`;
  cpins.forEach(({ p, n }, i) => {
    const py = y + 32 + i * 16;
    out += `<text x="162" y="${py + 3.5}" text-anchor="end" class="pn">${esc(p.label || p.pin)}</text><line x1="170" y1="${py}" x2="182" y2="${py}" class="sw"/>${label(182, py, n, 1)}`;
  });
  out += '</g>';
  // piezas en una rejilla de celdas
  const cellW = 290, x0 = 300;
  let cx = 0, rowH = 0, cy = 20;
  for (const c of comps) {
    const sym = symbol(c);
    const h = sym.h + 34;
    if (cx >= cols) { cx = 0; cy += rowH + 18; rowH = 0; }
    const ox = x0 + cx * cellW + 70, oy = cy + 22;
    const sel = selected?.has(`c:${c.id}`);
    out += `<g class="comp${sel ? ' sel' : ''}${c.burned ? ' burned' : ''}" data-comp="${esc(c.id)}" transform="translate(${ox},${oy})">`;
    out += `<rect x="-68" y="-20" width="${sym.w + 136}" height="${h}" class="hit"/>`;
    out += `<text x="${sym.w / 2}" y="-6" text-anchor="middle" class="cn">${esc(c.part.name.length > 34 ? c.part.name.slice(0, 33) + '…' : c.part.name)}</text>`;
    out += sym.draw;
    sym.at.forEach(([px, py], i) => {
      const n = c._nodes[i];
      if (n === undefined) return;
      out += label(px, py, n, px < sym.w / 2 ? -1 : 1);
    });
    out += '</g>';
    rowH = Math.max(rowH, h);
    cx++;
  }
  const H = Math.max(y + coreH + 20, cy + rowH + 40);
  const W = x0 + cols * cellW;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" class="schem">
<style>
.schem{font:11px system-ui,sans-serif}
.sw{stroke:#cfd8dc;stroke-width:1.6;fill:none}.sw2{stroke:#cfd8dc;stroke-width:3;fill:none}.sa{stroke:#ffb300;stroke-width:1.3;fill:none}
.sb{stroke:#cfd8dc;stroke-width:1.6;fill:#263238}.cb{fill:#1b5e20;stroke:#66bb6a;stroke-width:1.5}.ct{fill:#fff;font-weight:600}
.pn{fill:#b0bec5;font-size:9.5px}.cn{fill:#eceff1;font-size:10.5px}.sp{fill:#ffb300;font-size:11px}
.net rect{fill:#37474f;stroke:#78909c}.net text{fill:#eceff1;font-size:10px}
.net.ng rect{fill:#1b3a1e;stroke:#66bb6a}.net.np rect{fill:#4a1c1c;stroke:#ef5350}.net.nc rect{fill:#1a3550;stroke:#42a5f5}
.net.hl rect{stroke:#ffeb3b;stroke-width:2.5}.net .v{fill:#ffd54f}
.comp .hit{fill:transparent;cursor:pointer}.comp.sel .hit{fill:rgba(79,195,247,.12);stroke:#4fc3f7}.comp.burned .sb{stroke:#ff5252}
</style>
${out}</svg>`;
}

// Pone en cada etiqueta la tensión actual de su nodo
export function updateSchematicVolts(root, volt) {
  for (const g of root.querySelectorAll('.net')) {
    const t = g.querySelector('.v');
    if (!t) continue;
    const v = volt?.(Number(g.dataset.node));
    t.textContent = v == null || !Number.isFinite(v) ? '' : ` ${v.toFixed(2)}V`;
  }
}

// ---------------------------------------------------------------- esquema con cables
// Las piezas van en una fila; cada red de señal tiene su pista horizontal debajo y cada
// terminal baja hasta ella (con un punto de unión). GND y la alimentación se dibujan con sus
// símbolos en cada terminal, como en los esquemas de verdad.
export function renderSchematicWires({ components, corePins, coreName, nodeOf, volt, selected }) {
  const comps = components.filter((c) => c.part && c._nodes);
  const { names, coreByNode } = netNames({ components: comps, corePins, nodeOf });
  const kind = (n) => { const nm = names.get(n) ?? ''; return nm === 'GND' ? 'gnd' : POWER.test(nm) ? 'pwr' : 'sig'; };
  // nodos que usa cada terminal
  const terms = [];   // { x, y, side, n }
  let o = '';
  let x = 20;
  const top = 50;
  // core: un pin por red usada (a la derecha)
  const cnodes = [...coreByNode.keys()].sort((a, b) => (names.get(a) || '').localeCompare(names.get(b) || '', 'es', { numeric: true }));
  const coreH = Math.max(40, cnodes.length * 20 + 26);
  o += `<g class="core"><rect x="${x}" y="${top}" width="110" height="${coreH}" rx="6" class="cb"/><text x="${x + 55}" y="${top + 16}" text-anchor="middle" class="ct">${esc(coreName)}</text>`;
  cnodes.forEach((n, i) => {
    const y = top + 34 + i * 20;
    const lbl = [...new Set(coreByNode.get(n).map((p) => (p.label || p.pin).replace(/^GND\d*$/i, 'GND')))].join('·');
    o += `<text x="${x + 104}" y="${y + 3.5}" text-anchor="end" class="pn">${esc(lbl)}</text>`;
    terms.push({ x: x + 110, y, side: 1, n, g: 'core' });
  });
  o += '</g>';
  x += 110;
  let bottom = top + coreH;
  for (const c of comps) {
    const sym = symbol(c);
    const leftN = sym.at.filter(([px]) => px < sym.w / 2).length, rightN = sym.at.length - leftN;
    const padL = 60 + leftN * 7, padR = 60 + rightN * 7;   // sitio para los nombres de alimentación
    const ox = x + padL + 40, oy = top + 14;
    const sel = selected?.has(`c:${c.id}`);
    o += `<g class="comp${sel ? ' sel' : ''}${c.burned ? ' burned' : ''}" data-comp="${esc(c.id)}" transform="translate(${ox},${oy})"><rect x="-8" y="-20" width="${sym.w + 16}" height="${sym.h + 26}" class="hit"/><text x="${sym.w / 2}" y="-9" text-anchor="middle" class="cn">${esc(c.part.name.length > 26 ? c.part.name.slice(0, 25) + '…' : c.part.name)}</text>${sym.draw}</g>`;
    sym.at.forEach(([px, py], i) => {
      const n = c._nodes[i];
      if (n === undefined) return;
      terms.push({ x: ox + px, y: oy + py, side: px < sym.w / 2 ? -1 : 1, n, g: `${c.id}:${px < sym.w / 2 ? 'L' : 'R'}` });
    });
    bottom = Math.max(bottom, oy + sym.h);
    x = ox + sym.w + padR;
  }
  const W = x + 40;
  // cuántas veces aparece cada red (las de un solo terminal quedan «al aire»)
  const count = new Map();
  for (const t of terms) count.set(t.n, (count.get(t.n) || 0) + 1);
  // pistas para las redes de señal con 2 o más terminales
  const sigNets = [...count.keys()].filter((n) => kind(n) === 'sig' && count.get(n) > 1);
  const trackY0 = bottom + 40;
  const trackY = new Map(sigNets.map((n, i) => [n, trackY0 + i * 14]));
  // Las bajadas de un mismo lado de una pieza no se cruzan: el terminal de más arriba lleva
  // el tramo horizontal más largo (su bajada pasa por fuera de las de debajo).
  const groups = new Map();
  for (const t of terms) { const l = groups.get(t.g) || []; l.push(t); groups.set(t.g, l); }
  for (const l of groups.values()) { l.sort((a, b) => a.y - b.y); l.forEach((t, k) => { t.stub = 8 + (l.length - 1 - k) * 7; }); }
  let wires = '', marks = '';
  const drops = new Map();
  for (const t of terms) {
    const dx = t.x + t.side * t.stub;
    const kd = kind(t.n);
    if (kd === 'gnd') {
      wires += `<path d="M${t.x} ${t.y} H${dx} V${t.y + 10}" class="sw"/>`;
      marks += `<path d="M${dx - 6} ${t.y + 10} H${dx + 6} M${dx - 4} ${t.y + 13} H${dx + 4} M${dx - 2} ${t.y + 16} H${dx + 2}" class="gs"/>`;
    } else if (kd === 'pwr') {
      // alimentación: baja un poco y lleva su nombre hacia fuera de la pieza
      const nm = names.get(t.n);
      wires += `<path d="M${t.x} ${t.y} H${dx} V${t.y + 9}" class="sw"/>`;
      marks += `<g class="net np" data-net="${esc(nm)}" data-node="${t.n}"><path d="M${dx - 5} ${t.y + 9} H${dx + 5}" class="ps"/><text x="${dx + t.side * 3}" y="${t.y + 19}" text-anchor="${t.side < 0 ? 'end' : 'start'}" class="pt">${esc(nm)}<tspan class="v"></tspan></text></g>`;
    } else if (count.get(t.n) === 1) {
      wires += `<path d="M${t.x} ${t.y} H${dx}" class="sw"/>`;
      marks += `<path d="M${dx - 2.5} ${t.y - 2.5} l5 5 m0 -5 l-5 5" class="nc"/>`;
    } else {
      const ty = trackY.get(t.n);
      wires += `<path d="M${t.x} ${t.y} H${dx} V${ty}" class="sw sig" data-net="${esc(names.get(t.n))}"/>`;
      const d = drops.get(t.n) || [];
      d.push(dx);
      drops.set(t.n, d);
    }
  }
  for (const n of sigNets) {
    const d = drops.get(n) || [];
    if (!d.length) continue;
    const ty = trackY.get(n), x0 = Math.min(...d), x1 = Math.max(...d);
    const nm = names.get(n);
    wires += `<path d="M${x0} ${ty} H${x1}" class="sw sig" data-net="${esc(nm)}"/>`;
    for (const dx of d) if (dx > x0 && dx < x1 || d.length > 2) marks += `<circle cx="${dx}" cy="${ty}" r="2.3" class="jd"/>`;
    marks += `<g class="net nn" data-net="${esc(nm)}" data-node="${n}"><text x="${x0 - 4}" y="${ty + 3.5}" text-anchor="end" class="tl">${esc(nm)}<tspan class="v"></tspan></text></g>`;
  }
  const Hh = trackY0 + sigNets.length * 14 + 30;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Hh}" width="${W}" class="schem">
<style>
.schem{font:11px system-ui,sans-serif}
.sw{stroke:#cfd8dc;stroke-width:1.4;fill:none}.sw2{stroke:#cfd8dc;stroke-width:3;fill:none}.sa{stroke:#ffb300;stroke-width:1.3;fill:none}
.sb{stroke:#cfd8dc;stroke-width:1.6;fill:#263238}.cb{fill:#1b5e20;stroke:#66bb6a;stroke-width:1.5}.ct{fill:#fff;font-weight:600}
.pn{fill:#b0bec5;font-size:9.5px}.cn{fill:#eceff1;font-size:10.5px}.sp{fill:#ffb300;font-size:11px}
.gs{stroke:#66bb6a;stroke-width:1.6}.ps{stroke:#ef5350;stroke-width:2}.pt{fill:#ef9a9a;font-size:9.5px}
.nc{stroke:#ff7043;stroke-width:1.3}.jd{fill:#cfd8dc}.tl{fill:#90caf9;font-size:9.5px}.v{fill:#ffd54f}
.sig.hl{stroke:#ffeb3b;stroke-width:2.4}
.comp .hit{fill:transparent;cursor:pointer}.comp.sel .hit{fill:rgba(79,195,247,.12);stroke:#4fc3f7}.comp.burned .sb{stroke:#ff5252}
</style>
${wires}${o}${marks}</svg>`;
}
