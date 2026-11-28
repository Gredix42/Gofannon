// Vista 2D de la protoboard, vista desde arriba (estilo Fritzing): protoboards, core con sus
// pines, piezas simplificadas sobre sus agujeros y cables con su color y sus curvas.
// Unidades del SVG = milímetros del mundo 3D (x → derecha, z → abajo).

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const P = 2.54;
const BAND = ['#000', '#7b4a12', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#9e9e9e', '#fff'];

// bandas de color de una resistencia (3 cifras: dos dígitos + multiplicador)
function bands(ohms) {
  if (!(ohms > 0)) return [];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);
  if (digits >= 100) { digits /= 10; exp++; }
  return [Math.floor(digits / 10), digits % 10, Math.max(0, Math.min(9, exp))].map((d) => BAND[d]);
}
const fmtOhm = (r) => (r >= 1e6 ? `${+(r / 1e6).toFixed(2)}M` : r >= 1e3 ? `${+(r / 1e3).toFixed(2)}k` : `${+r.toFixed(1)}`) + 'Ω';

export function renderBreadboard2D({ holes, corePins, coreName, components, wires, endpointPos, selected }) {
  const H = [...holes.values()];
  const pins = [...corePins];
  const xs = [...H.map((h) => h.pos.x), ...pins.map((p) => p.pos.x)];
  const zs = [...H.map((h) => h.pos.z), ...pins.map((p) => p.pos.z)];
  const minX = Math.min(...xs) - 14, maxX = Math.max(...xs) + 14, minZ = Math.min(...zs) - 14, maxZ = Math.max(...zs) + 14;
  let o = '';

  // protoboards (una por índice de placa)
  const boards = new Map();
  for (const h of H) { const b = boards.get(h.board || 0) || { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }; b.x0 = Math.min(b.x0, h.pos.x); b.x1 = Math.max(b.x1, h.pos.x); b.z0 = Math.min(b.z0, h.pos.z); b.z1 = Math.max(b.z1, h.pos.z); boards.set(h.board || 0, b); }
  for (const b of boards.values()) {
    o += `<rect x="${b.x0 - 4}" y="${b.z0 - 3}" width="${b.x1 - b.x0 + 8}" height="${b.z1 - b.z0 + 6}" rx="1.5" class="bb"/>`;
    const midZ = (b.z0 + b.z1) / 2;
    o += `<rect x="${b.x0 - 3}" y="${midZ - 1.3}" width="${b.x1 - b.x0 + 6}" height="2.6" class="ch"/>`;
  }
  // raíles (líneas de color) y agujeros
  const railLines = new Map();
  for (const h of H) {
    if (!h.rail) continue;
    const k = `${h.board || 0}:${h.row}`;
    const r = railLines.get(k) || { z: h.pos.z, x0: 1e9, x1: -1e9, sign: h.sign };
    r.x0 = Math.min(r.x0, h.pos.x); r.x1 = Math.max(r.x1, h.pos.x);
    railLines.set(k, r);
  }
  for (const r of railLines.values()) {
    const off = r.sign === '+' ? (r.z < 0 ? 1.4 : -1.4) : (r.z < 0 ? -1.4 : 1.4);
    o += `<line x1="${r.x0}" y1="${r.z + off * 0.9}" x2="${r.x1}" y2="${r.z + off * 0.9}" class="${r.sign === '+' ? 'rp' : 'rn'}"/>`;
  }
  o += '<g class="holes">' + H.map((h) => `<rect x="${(h.pos.x - 0.55).toFixed(2)}" y="${(h.pos.z - 0.55).toFixed(2)}" width="1.1" height="1.1"/>`).join('') + '</g>';
  // números de columna cada 5
  for (const h of H) if (!h.rail && (h.row === 'a') && (h.col === 1 || h.col % 5 === 0)) o += `<text x="${h.pos.x}" y="${h.pos.z - 2.6}" class="lb" text-anchor="middle">${h.col}</text>`;

  // core: rectángulo que envuelve sus pines
  if (pins.length) {
    const px = pins.map((p) => p.pos.x), pz = pins.map((p) => p.pos.z);
    const x0 = Math.min(...px) - 6, x1 = Math.max(...px) + 6, z0 = Math.min(...pz) - 6, z1 = Math.max(...pz) + 6;
    o += `<rect x="${x0}" y="${z0}" width="${x1 - x0}" height="${z1 - z0}" rx="3" class="core"/>`;
    // nombre del core, girado si la placa es más alta que ancha y ajustado a su tamaño
    const vert = z1 - z0 > x1 - x0, room = (vert ? z1 - z0 : x1 - x0) - 6;
    const fs = Math.min(4, room / Math.max(1, coreName.length * 0.58));
    o += `<text x="${(x0 + x1) / 2}" y="${(z0 + z1) / 2}" class="cn" text-anchor="middle" dominant-baseline="middle" font-size="${fs.toFixed(2)}"${vert ? ` transform="rotate(-90 ${(x0 + x1) / 2} ${(z0 + z1) / 2})"` : ''}>${esc(coreName)}</text>`;
    const used = new Set(wires.flatMap((w) => [w.a, w.b]));
    for (const p of pins) {
      const on = used.has(p.id);
      o += `<rect x="${p.pos.x - 0.9}" y="${p.pos.z - 0.9}" width="1.8" height="1.8" class="${on ? 'cpu' : 'cp'}"/>`;
      if (on) o += `<text x="${p.pos.x}" y="${p.pos.z + (p.pos.z < (z0 + z1) / 2 ? 3.6 : -2.2)}" class="pl" text-anchor="middle">${esc(p.label || p.pin)}</text>`;
    }
  }

  // piezas
  for (const c of components) {
    const part = c.part;
    if (!part) continue;
    const pts = c.holes.map((id) => holes.get(id)?.pos).filter(Boolean);
    if (!pts.length) continue;
    const m = part.model || {}, sel = selected?.has(`c:${c.id}`);
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
    let g = '';
    const legs = () => pts.map((p) => `<circle cx="${p.x}" cy="${p.z}" r="0.7" class="leg"/>`).join('');
    if (pts.length === 2 && ['axial'].includes(part.package)) {
      const [a, b] = pts;
      const ang = (Math.atan2(b.z - a.z, b.x - a.x) * 180) / Math.PI;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const bl = Math.min(6.5, len - 1.5);
      let body = '';
      if (m.type === 'resistor') {
        const bs = bands(c.props?.resistance ?? m.resistance);
        body = `<rect x="${-bl / 2}" y="-1.2" width="${bl}" height="2.4" rx="1" class="res"/>` + bs.map((col, i) => `<rect x="${-bl / 2 + 1 + i * 1.2}" y="-1.2" width="0.6" height="2.4" fill="${col}"/>`).join('') + `<rect x="${bl / 2 - 1.4}" y="-1.2" width="0.5" height="2.4" fill="#c9a227"/>`;
      } else body = `<rect x="${-bl / 2}" y="-1.1" width="${bl}" height="2.2" rx="1" class="dio"/><rect x="${bl / 2 - 1.2}" y="-1.1" width="0.6" height="2.2" fill="#ccc"/>`;
      g += `<line x1="${a.x}" y1="${a.z}" x2="${b.x}" y2="${b.z}" class="wire-leg"/>`;
      g += `<g transform="translate(${(a.x + b.x) / 2},${(a.z + b.z) / 2}) rotate(${ang})">${body}</g>`;
      if (m.type === 'resistor') g += `<text x="${(a.x + b.x) / 2}" y="${(a.z + b.z) / 2 - 2}" class="vl" text-anchor="middle">${esc(fmtOhm(c.props?.resistance ?? m.resistance))}</text>`;
    } else if (['led5mm', 'led3mm', 'led_rgb5mm'].includes(part.package)) {
      const col = part.params?.color || '#e53935';
      const r = part.package === 'led3mm' ? 1.7 : 2.6;
      const lit = (c._current || 0) > 0.0005;
      g += `<circle cx="${cx}" cy="${cz}" r="${r + 0.3}" fill="${col}" opacity="${lit ? 0.45 : 0}"/><circle cx="${cx}" cy="${cz}" r="${r}" fill="${col}" class="led" opacity="${lit ? 1 : 0.75}"/>`;
      g += `<line x1="${cx + r * 0.55}" y1="${cz - r * 0.8}" x2="${cx + r * 0.55}" y2="${cz + r * 0.8}" stroke="#0006" stroke-width="0.3"/>`;
    } else if (part.package === 'radial') {
      g += `<circle cx="${cx}" cy="${cz}" r="${m.capacitance > 5e-6 ? 2.8 : 1.6}" class="${m.polarized ? 'capE' : 'capC'}"/>`;
    } else {
      // integrados y módulos: caja que cubre sus agujeros
      const xs2 = pts.map((p) => p.x), zs2 = pts.map((p) => p.z);
      const dip = part.package === 'dip';
      const pad = dip ? 0.2 : 1.6;
      const x0 = Math.min(...xs2) - pad - (dip ? 1 : 0), x1 = Math.max(...xs2) + pad + (dip ? 1 : 0);
      const z0 = dip ? Math.min(...zs2) + 1.2 : Math.min(...zs2) - pad - 1.2, z1 = dip ? Math.max(...zs2) - 1.2 : Math.max(...zs2) + pad + 1.2;
      g += `<rect x="${x0}" y="${Math.min(z0, z1)}" width="${x1 - x0}" height="${Math.abs(z1 - z0)}" rx="${dip ? 0.6 : 1}" class="${dip ? 'ic' : 'mod'}"/>`;
      if (dip) g += `<circle cx="${x0 + 1.2}" cy="${(z0 + z1) / 2}" r="0.6" class="notch"/>`;
      const short = (part.short || part.name).slice(0, 18);
      g += `<text x="${(x0 + x1) / 2}" y="${(z0 + z1) / 2 + 0.9}" class="${dip ? 'it' : 'mt'}" text-anchor="middle">${esc(short)}</text>`;
    }
    g += legs();
    o += `<g class="comp${sel ? ' sel' : ''}" data-comp="${esc(c.id)}">${g}</g>`;
  }

  // cables
  for (const w of wires) {
    const a = endpointPos(w.a), b = endpointPos(w.b);
    if (!a || !b) continue;
    const pts = [a, ...(w.via || []).map((q) => ({ x: q.x, z: q.z })), b];
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.z.toFixed(2)}`).join(' ');
    o += `<g class="wire${selected?.has(`w:${w.id}`) ? ' sel' : ''}" data-wire="${esc(w.id)}"><path d="${d}" class="wo"/><path d="${d}" stroke="${esc(w.color || '#43a047')}" class="wi"/><circle cx="${a.x}" cy="${a.z}" r="0.8" class="we"/><circle cx="${b.x}" cy="${b.z}" r="0.8" class="we"/></g>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minZ} ${maxX - minX} ${maxZ - minZ}" class="bb2d">
<style>
.bb2d{font-family:system-ui,sans-serif}
.bb{fill:#f2f0ea;stroke:#cfcabd;stroke-width:.3}.ch{fill:#ddd9cf}
.holes rect{fill:#3a3a3a}.rp{stroke:#d62020;stroke-width:.35}.rn{stroke:#1f5fd6;stroke-width:.35}
.lb{font-size:1.6px;fill:#777}
.core{fill:#1f6f3f;stroke:#0f3d22;stroke-width:.4}.cn{fill:#fff;font-weight:600;opacity:.85}
.cp{fill:#222}.cpu{fill:#ffd54f;stroke:#222;stroke-width:.2}.pl{font-size:1.7px;fill:#fff}
.leg{fill:#9e9e9e}.wire-leg{stroke:#b0b0b0;stroke-width:.5}
.res{fill:#d8c39a;stroke:#8d7a55;stroke-width:.2}.dio{fill:#222}.vl{font-size:1.7px;fill:#333}
.led{stroke:#0005;stroke-width:.3}.capE{fill:#1e3a8a;stroke:#0d1b4a;stroke-width:.3}.capC{fill:#e3a21a;stroke:#8a5d0b;stroke-width:.3}
.ic{fill:#222;stroke:#000;stroke-width:.2}.notch{fill:#555}.it{font-size:1.8px;fill:#eee}
.mod{fill:#1a3c8f;fill-opacity:.85;stroke:#0d1f4a;stroke-width:.3}.mt{font-size:1.8px;fill:#fff}
.wo{stroke:#0007;stroke-width:1.5;fill:none;stroke-linecap:round;stroke-linejoin:round}.wi{stroke-width:1.05;fill:none;stroke-linecap:round;stroke-linejoin:round}
.we{fill:#ccc;stroke:#555;stroke-width:.2}
.comp,.wire{cursor:pointer}.comp.sel>*:first-child,.wire.sel .wo{stroke:#4fc3f7;stroke-width:1.8}
</style>${o}</svg>`;
}
