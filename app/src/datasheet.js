// Ficha del proyecto: una página imprimible (Imprimir → Guardar como PDF) con portada, lista de
// materiales, montaje en la protoboard, esquemas, tabla de conexiones, consumos de la simulación,
// avisos, código y notas. También genera la misma ficha en Markdown (para Docs o para guardar).

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mdEsc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

// ---- referencias (R1, C1, LED1…) según el tipo de pieza
const REF = {
  resistor: 'R', ldr: 'R', ntc: 'RT', pot: 'RV', capacitor: 'C', led: 'LED', leds: 'LED', diode: 'D', zener: 'D',
  bjt: 'Q', mosfet: 'Q', button: 'SW', spdt: 'SW', reed: 'SW', battery: 'BT', fuse: 'F', buzzer: 'BZ', power: 'PS',
};
export function assignRefs(components) {
  const count = {}, refs = new Map();
  for (const c of components) {
    const t = c.part?.model?.type;
    let p = REF[t];
    if (/zumbador|buzzer/i.test(c.part?.name || '')) p = 'BZ';
    if (!p) p = /motor/i.test(c.part?.name || '') ? 'M' : 'U';
    count[p] = (count[p] || 0) + 1;
    refs.set(c.id, `${p}${count[p]}`);
  }
  return refs;
}

// ---- límites de la ficha técnica en texto
const LIMIT_NAMES = {
  power_W: 'Potencia máx.', power_free_W: 'Potencia (al aire)', v_max: 'Tensión máx.', vr_max: 'Tensión inversa máx.',
  if_max_mA: 'Corriente directa máx.', vcc_min: 'Vcc mín.', vcc_max: 'Vcc máx.', iout_max_mA: 'Corriente de salida máx.',
  vceo_max: 'Vceo máx.', ic_max_mA: 'Ic máx.', vgs_max: 'Vgs máx.', vds_max: 'Vds máx.', id_max_mA: 'Id máx.',
  icc_mA: 'Consumo típico', i_max_mA: 'Corriente máx.', vin_max: 'Vin máx.', vout_max: 'Vout máx.', vin_vout_max: 'Vin−Vout máx.',
  vbus_min: 'VBUS mín.', vbus_max: 'VBUS máx.', io_vmax: 'E/S máx.', itotal_max_mA: 'Corriente total máx.', contact_A: 'Contactos',
};
function limitText(k, v) {
  if (typeof v !== 'number') return null;
  const unit = /_mA$/.test(k) ? 'mA' : /_W$/i.test(k) ? 'W' : /_A$/.test(k) ? 'A' : /^(v|vr|vcc|vceo|vgs|vds|vin|vout|vbus|io|vin_vout)_/.test(k) || k === 'io_vmax' ? 'V' : '';
  const num = String(v).replace('.', ',');
  return `${LIMIT_NAMES[k] || k}: ${num}${unit ? ` ${unit}` : ''}`;
}
export function limitsText(part) {
  return Object.entries(part?.limits || {}).map(([k, v]) => limitText(k, v)).filter(Boolean).join(' · ');
}

// ---- valor de las propiedades que cambian el componente (resistencia ajustada, etc.)
function propsText(c) {
  const pr = c.props || {}, out = [];
  const m = c.part?.model || {};
  if (pr.resistance != null && pr.resistance !== m.resistance) out.push(`ajustada a ${fmtOhm(pr.resistance)}`);
  if (pr.capacitance != null && pr.capacitance !== m.capacitance) out.push(`ajustado a ${fmtF(pr.capacitance)}`);
  if (pr.color) out.push(`color ${pr.color}`);
  if (pr.count != null) out.push(`${pr.count} uds.`);
  return out.join(', ');
}
const fmtOhm = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(2)} MΩ` : v >= 1e3 ? `${+(v / 1e3).toFixed(2)} kΩ` : `${+v.toFixed(2)} Ω`).replace('.', ',');
const fmtF = (v) => (v >= 1e-6 ? `${+(v * 1e6).toFixed(2)} µF` : v >= 1e-9 ? `${+(v * 1e9).toFixed(1)} nF` : `${+(v * 1e12).toFixed(0)} pF`).replace('.', ',');
const mA = (a) => `${(a * 1000).toFixed(a * 1000 < 10 ? 2 : 1).replace('.', ',')} mA`;
const W = (p) => (p < 1 ? `${(p * 1000).toFixed(1)} mW` : `${p.toFixed(2)} W`).replace('.', ',');
const V = (v) => `${v.toFixed(2).replace('.', ',')} V`;

/**
 * Reúne todo lo que va en la ficha. `d` lo prepara main.js:
 * { name, date, core: {name, mcu, short}, components (con part, _nodes, _current, _power, holes),
 *   holeLabel(h), wires, endpointLabel(ep), corePins, nodeOf, netNames(), volt(n)|null,
 *   sources [{label, v, i}], pinCurrents [{pin, i}], warnings [{level,msg}], code, firmware,
 *   notes, img3d (dataURL), svgBB, svgWires, svgLabels }
 */
export function datasheetModel(d) {
  const comps = d.components.filter((c) => c.part);
  const refs = assignRefs(comps);
  // lista de materiales agrupada por pieza + propiedades
  const groups = new Map();
  for (const c of comps) {
    const key = `${c.partId}|${JSON.stringify(c.props || {})}`;
    const g = groups.get(key) || { part: c.part, props: propsText(c), refs: [], qty: 0 };
    g.refs.push(refs.get(c.id)); g.qty++;
    groups.set(key, g);
  }
  const bom = [...groups.values()].sort((a, b) => a.refs[0].localeCompare(b.refs[0], 'es', { numeric: true }));

  // redes: terminales de cada nodo
  const { names } = d.netNames;
  const nets = new Map();
  const addT = (n, t) => { if (n === undefined || n === null) return; const e = nets.get(n) || { n, name: names.get(n) ?? `nodo ${n}`, terms: [] }; e.terms.push(t); nets.set(n, e); };
  for (const p of d.corePins) {
    const n = d.nodeOf(p.net);
    if (names.has(n)) addT(n, `${d.core.short} ${p.label || p.pin}`);
  }
  for (const c of comps) {
    (c._nodes || []).forEach((n, i) => {
      const pin = c.part.pins[i];
      const nm = (pin?.name || '').replace(/^\d+ · /, '');
      if (pin) addT(n, `${refs.get(c.id)}.${pin.id}${nm && nm !== pin.id ? ` (${nm})` : ''}`);
    });
  }
  const netList = [...nets.values()].map((e) => ({ ...e, terms: [...new Set(e.terms)], v: d.volt ? d.volt(e.n) : null }))
    .sort((a, b) => {
      const rank = (x) => (x.name === 'GND' ? 0 : /^N\d+$/.test(x.name) ? 2 : 1);
      return rank(a) - rank(b) || a.name.localeCompare(b.name, 'es', { numeric: true });
    });

  // piezas: posición y estado eléctrico
  const parts = comps.map((c) => ({
    ref: refs.get(c.id), name: c.part.name, where: (c.holes || []).map(d.holeLabel).join(' – '),
    i: currentOf(c), p: powerOf(c),
    limits: limitsText(c.part), burned: !!c.burned,
  }));

  const wires = d.wires.map((w, i) => ({ n: i + 1, a: d.endpointLabel(w.a), b: d.endpointLabel(w.b), color: w.color || '#888' }));
  return { ...d, refs, bom, nets: netList, parts, wireList: wires };
}

// potencia: en las piezas de dos terminales se calcula con la corriente y la tensión del momento
// (en las resistencias, la corriente sale de su tensión: así cuadra con las tensiones de red)
function currentOf(c) {
  const R = c.part.model?.type === 'resistor' ? (c.props?.resistance ?? c.part.model.resistance) : null;
  if (R && Array.isArray(c._v)) return Math.abs(c._v[0] - c._v[1]) / R;
  return Number.isFinite(c._current) ? Math.abs(c._current) : null;
}
function powerOf(c) {
  const i = currentOf(c);
  if (c.part.pins.length === 2 && Array.isArray(c._v) && i != null) return Math.abs(i * (c._v[0] - c._v[1]));
  return Number.isFinite(c._power) ? Math.abs(c._power) : null;
}

// ---------------------------------------------------------------- Markdown
export function datasheetMarkdown(m, notes = m.notes || '') {
  const L = [];
  L.push(`# Ficha del proyecto: ${m.name}`, '');
  L.push(`**Placa:** ${m.core.name} (${m.core.mcu})  `, `**Fecha:** ${m.date}  `, `**Piezas:** ${m.parts.length} · **Cables:** ${m.wireList.length} · **Redes:** ${m.nets.length}`, '');
  L.push('## Lista de materiales', '', '| Ref. | Cant. | Pieza | Valor / ajuste | Límites de la ficha |', '|---|---|---|---|---|');
  for (const g of m.bom) L.push(`| ${g.refs.join(', ')} | ${g.qty} | ${mdEsc(g.part.name)} | ${mdEsc(g.props)} | ${mdEsc(limitsText(g.part))} |`);
  L.push('', `Además: ${m.core.name} y protoboard.`, '');
  L.push('## Conexiones por red', '', '| Red | Tensión | Terminales |', '|---|---|---|');
  for (const n of m.nets) L.push(`| ${mdEsc(n.name)} | ${n.v != null ? V(n.v) : '—'} | ${mdEsc(n.terms.join(', '))} |`);
  L.push('', '## Cables', '', '| Nº | Desde | Hasta | Color |', '|---|---|---|---|');
  for (const w of m.wireList) L.push(`| ${w.n} | ${mdEsc(w.a)} | ${mdEsc(w.b)} | ${w.color} |`);
  L.push('', '## Colocación y consumo', '', '| Ref. | Pieza | Posición | Corriente | Potencia |', '|---|---|---|---|---|');
  for (const p of m.parts) L.push(`| ${p.ref} | ${mdEsc(p.name)} | ${mdEsc(p.where)} | ${p.i != null && m.simulated ? mA(p.i) : '—'} | ${p.p != null && m.simulated ? W(p.p) : '—'} |`);
  if (m.sources.length) {
    L.push('', '### Alimentación', '', '| Salida | Tensión | Corriente |', '|---|---|---|');
    for (const s of m.sources) L.push(`| ${mdEsc(s.label)} | ${V(s.v)} | ${mA(s.i)} |`);
  }
  if (m.pinCurrents.length) L.push('', `**Pines de salida:** ${m.pinCurrents.map((p) => `${p.pin} ${mA(p.i)}`).join(' · ')}`);
  L.push('', '## Avisos', '');
  if (m.warnings.length) for (const w of m.warnings) L.push(`- ${w.level === 'error' ? '⛔' : w.level === 'warn' ? '⚠️' : 'ℹ️'} ${w.msg}`);
  else L.push('Sin avisos.');
  if (m.code) L.push('', '## Código', '', '```cpp', m.code.replace(/```/g, '``​`'), '```');
  else if (m.firmware) L.push('', '## Firmware', '', `Firmware subido: ${m.firmware}`);
  L.push('', '## Notas', '', notes.trim() || '—', '');
  return L.join('\n');
}

// ---------------------------------------------------------------- página HTML
const svgImg = (svg, alt) => (svg ? `<img alt="${esc(alt)}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">` : '<p class="muted">Sin datos.</p>');

export function datasheetHTML(m) {
  const sim = m.simulated;
  const totalSrc = m.sources.reduce((a, s) => a + s.i, 0);
  const warnIcon = (l) => (l === 'error' ? '⛔' : l === 'warn' ? '⚠️' : 'ℹ️');
  const md = datasheetMarkdown(m, '@@NOTAS@@');
  const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Ficha · ${esc(m.name)}</title>
<style>
@page{size:A4;margin:14mm 12mm}
*{box-sizing:border-box}
body{font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2327;margin:0;background:#eef1f3}
.page{max-width:900px;margin:0 auto;background:#fff;padding:28px 34px 40px;box-shadow:0 2px 14px #0002}
.bar{position:sticky;top:0;z-index:5;display:flex;gap:8px;align-items:center;justify-content:center;padding:10px;background:#263238;color:#eceff1}
.bar button{font:inherit;padding:6px 12px;border-radius:6px;border:1px solid #546e7a;background:#37474f;color:#fff;cursor:pointer}
.bar button:hover{background:#455a64}.bar span{opacity:.75;font-size:12px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:17px;margin:26px 0 8px;padding-bottom:4px;border-bottom:2px solid #2e7d32;break-after:avoid}
h3{font-size:14px;margin:16px 0 6px;break-after:avoid}
.sub{color:#546e7a;margin-bottom:14px}
.cover{display:grid;grid-template-columns:250px 1fr;gap:18px;align-items:start}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0}.kv dt{color:#607d8b}.kv dd{margin:0;font-weight:600}
.shot{width:100%;border-radius:8px;border:1px solid #cfd8dc;background:#1e272c}
table{border-collapse:collapse;width:100%;font-size:12px;margin:4px 0 8px}
th,td{border:1px solid #d5dde1;padding:4px 7px;text-align:left;vertical-align:top}
th{background:#eceff1;font-weight:600}tr{break-inside:avoid}
td.num{text-align:right;white-space:nowrap}
.sw{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid #0004;vertical-align:-2px;margin-right:5px}
.fig{border:1px solid #cfd8dc;border-radius:8px;padding:8px;break-inside:avoid;margin:6px 0}
.fig img{width:100%;display:block}
.dark{background:#11161a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.wide{overflow-x:auto}.wide img{width:auto;max-width:none;height:auto}
.muted{color:#78909c}.bad{color:#c62828;font-weight:600}
ul.warn{padding-left:18px;margin:4px 0}ul.warn li{margin:2px 0}
pre{background:#f5f7f8;border:1px solid #d5dde1;border-radius:6px;padding:10px;font:11px/1.4 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
#notes{min-height:90px;border:1px dashed #90a4ae;border-radius:6px;padding:10px;white-space:pre-wrap;outline:none}
#notes:empty::before{content:'Escribe aquí tus notas (se imprimen con la ficha).';color:#90a4ae}
.badge{display:inline-block;padding:1px 7px;border-radius:9px;font-size:11px;background:#e8f5e9;color:#2e7d32;font-weight:600}
.badge.off{background:#fff3e0;color:#e65100}
@media print{body{background:#fff}.bar{display:none}.page{box-shadow:none;max-width:none;padding:0}
  .wide{overflow:visible}.wide img{width:100%;max-width:100%}#notes{border-color:transparent}#notes:empty{display:none}
  h2{break-before:auto}.pb{break-before:page}}
</style></head><body>
<div class="bar"><button id="bPrint">🖨️ Imprimir / Guardar PDF</button><button id="bMd">⬇️ Markdown</button><button id="bNotes">💾 Guardar notas en el proyecto</button><span id="msg"></span></div>
<div class="page">
<h1>${esc(m.name)}</h1>
<div class="sub">Ficha del proyecto · ${esc(m.date)} · <span class="badge${m.running ? '' : ' off'}">${m.running ? 'datos con el programa en marcha' : 'programa detenido: tensiones y corrientes del circuito en reposo'}</span></div>
<div class="cover">
  <dl class="kv">
    <dt>Placa</dt><dd>${esc(m.core.name)}</dd>
    <dt>Microcontrolador</dt><dd>${esc(m.core.mcu)}</dd>
    <dt>Piezas</dt><dd>${m.parts.length}</dd>
    <dt>Cables</dt><dd>${m.wireList.length}</dd>
    <dt>Redes</dt><dd>${m.nets.length}</dd>
    ${m.sources.length ? `<dt>Consumo total</dt><dd>${sim ? mA(totalSrc) : '—'}</dd>` : ''}
    <dt>Avisos</dt><dd>${m.warnings.filter((w) => w.level !== 'info').length || 'ninguno'}</dd>
  </dl>
  ${m.img3d ? `<img class="shot" src="${m.img3d}" alt="Vista 3D">` : ''}
</div>

<h2>1 · Lista de materiales</h2>
<table><thead><tr><th>Ref.</th><th>Cant.</th><th>Pieza</th><th>Valor / ajuste</th><th>Límites de la ficha técnica</th></tr></thead><tbody>
${m.bom.map((g) => `<tr><td>${esc(g.refs.join(', '))}</td><td class="num">${g.qty}</td><td>${g.part.datasheet ? `<a href="${esc(g.part.datasheet)}" target="_blank">${esc(g.part.name)}</a>` : esc(g.part.name)}${g.part.notes ? `<div class="muted">${esc(g.part.notes)}</div>` : ''}</td><td>${esc(g.props) || '—'}</td><td>${esc(limitsText(g.part)) || '—'}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Sin piezas.</td></tr>'}
<tr><td>—</td><td class="num">1</td><td>${esc(m.core.name)}</td><td>—</td><td>—</td></tr>
</tbody></table>

<h2 class="pb">2 · Montaje en la protoboard</h2>
<div class="fig">${svgImg(m.svgBB, 'Protoboard')}</div>
<h3>Colocación</h3>
<table><thead><tr><th>Ref.</th><th>Pieza</th><th>Agujeros</th></tr></thead><tbody>
${m.parts.map((p) => `<tr><td>${p.ref}</td><td>${esc(p.name)}${p.burned ? ' <span class="bad">QUEMADA</span>' : ''}</td><td>${esc(p.where)}</td></tr>`).join('')}
</tbody></table>

<h2 class="pb">3 · Esquema</h2>
<div class="fig dark wide">${svgImg(m.svgWires, 'Esquema eléctrico')}</div>
<h3>Con etiquetas de red</h3>
<div class="fig dark">${svgImg(m.svgLabels, 'Esquema con etiquetas')}</div>

<h2>4 · Conexiones</h2>
<h3>Por red</h3>
<table><thead><tr><th>Red</th><th>Tensión</th><th>Terminales unidos</th></tr></thead><tbody>
${m.nets.map((n) => `<tr><td><b>${esc(n.name)}</b></td><td class="num">${n.v != null && sim ? V(n.v) : '—'}</td><td>${esc(n.terms.join(' · '))}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Sin conexiones.</td></tr>'}
</tbody></table>
<h3>Cables</h3>
<table><thead><tr><th>Nº</th><th>Desde</th><th>Hasta</th><th>Color</th></tr></thead><tbody>
${m.wireList.map((w) => `<tr><td class="num">${w.n}</td><td>${esc(w.a)}</td><td>${esc(w.b)}</td><td><span class="sw" style="background:${esc(w.color)}"></span>${esc(w.color)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sin cables.</td></tr>'}
</tbody></table>

<h2>5 · Alimentación y consumo</h2>
${m.running ? '' : '<p class="muted">El programa no estaba en marcha al generar la ficha: los valores son los del circuito con las salidas en reposo. Pulsa ▶ y vuelve a generar la ficha para ver el consumo real.</p>'}
${m.sources.length ? `<table><thead><tr><th>Salida de la placa</th><th>Tensión</th><th>Corriente</th></tr></thead><tbody>
${m.sources.map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${V(s.v)}</td><td class="num">${sim ? mA(s.i) : '—'}</td></tr>`).join('')}</tbody></table>` : ''}
${m.pinCurrents.length ? `<p><b>Pines de salida:</b> ${m.pinCurrents.map((p) => `${esc(p.pin)} ${mA(p.i)}`).join(' · ')}</p>` : ''}
<table><thead><tr><th>Ref.</th><th>Pieza</th><th>Corriente</th><th>Potencia</th><th>Límites</th></tr></thead><tbody>
${m.parts.map((p) => `<tr><td>${p.ref}</td><td>${esc(p.name)}</td><td class="num">${p.i != null && sim ? mA(p.i) : '—'}</td><td class="num">${p.p != null && sim ? W(p.p) : '—'}</td><td>${esc(p.limits) || '—'}</td></tr>`).join('')}
</tbody></table>

<h2>6 · Avisos</h2>
${m.warnings.length ? `<ul class="warn">${m.warnings.map((w) => `<li>${warnIcon(w.level)} ${esc(w.msg)}</li>`).join('')}</ul>` : '<p class="muted">Sin avisos.</p>'}

<h2>7 · ${!m.code && m.firmware ? 'Firmware' : 'Código'}</h2>
${m.code ? `<pre>${esc(m.code)}</pre>` : `<p>${m.firmware ? `Firmware subido: <b>${esc(m.firmware)}</b>` : '<span class="muted">Sin código.</span>'}</p>`}

<h2>8 · Notas</h2>
<div id="notes" contenteditable="true">${esc(m.notes || '')}</div>
</div>
<script>
const MD = ${json(md)}, NAME = ${json(m.name)};
const msg = (t) => { document.getElementById('msg').textContent = t; setTimeout(() => { document.getElementById('msg').textContent = ''; }, 4000); };
const notes = () => document.getElementById('notes').innerText.trim();
document.getElementById('bPrint').onclick = () => window.print();
document.getElementById('bMd').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([MD.replace('@@NOTAS@@', notes() || '—')], { type: 'text/markdown' }));
  a.download = 'ficha-' + NAME.replace(/[^\\w.-]+/g, '_') + '.md';
  a.click();
};
document.getElementById('bNotes').onclick = async () => {
  const app = window.opener && window.opener.__app;
  if (!app || !app.setNotes) { msg('No encuentro la ventana del editor: ábrela desde allí.'); return; }
  const ok = await app.setNotes(notes());
  msg(ok ? 'Notas guardadas en el proyecto' : 'Notas copiadas al editor; guarda el proyecto desde allí');
};
</script>
</body></html>`;
}
