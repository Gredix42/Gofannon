// Imagen FAT16 de una tarjeta microSD para el Uno (la librería SD habla con la tarjeta bloque a
// bloque por SPI). buildFat16() la crea a partir de una lista de ficheros y readFat16() saca los
// ficheros que hay dentro, para guardarlos en la carpeta de la tarjeta del proyecto en el servidor.
// Nombres 8.3 (los que usa la librería SD); los nombres largos se acortan al crear la imagen y se
// recuerda el original para devolver el fichero con su nombre.

const SEC = 512;

// nombre 8.3 a partir de un nombre cualquiera; `used` evita repetidos dentro de una carpeta
export function to83(name, used = new Set()) {
  const clean = (s) => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9!#$%&'()\-@^_`{}~]/g, '');
  const dot = name.lastIndexOf('.');
  let base = clean(dot > 0 ? name.slice(0, dot) : name) || 'FICHERO';
  const ext = clean(dot > 0 ? name.slice(dot + 1) : '').slice(0, 3);
  let b = base.slice(0, 8);
  const fits = base.length <= 8 && clean(name.slice(0, dot > 0 ? dot : name.length)) === name.slice(0, dot > 0 ? dot : name.length).toUpperCase();
  let n = 1;
  const key = () => (ext ? `${b}.${ext}` : b);
  if (!fits || used.has(key())) {
    do { const suf = `~${n++}`; b = base.slice(0, 8 - suf.length) + suf; } while (used.has(key()));
  }
  used.add(key());
  return key();
}
const pad83 = (n) => {
  if (n === '.' || n === '..') return [...n.padEnd(11, ' ')].map((ch) => ch.charCodeAt(0));
  const dot = n.indexOf('.');
  const b = (dot >= 0 ? n.slice(0, dot) : n).padEnd(8, ' ');
  const e = (dot >= 0 ? n.slice(dot + 1) : '').padEnd(3, ' ');
  return [...(b + e)].map((ch) => ch.charCodeAt(0));
};

// tamaño de la imagen: 32 MB como mínimo, el doble de lo que ocupan los ficheros, hasta 256 MB
export function imageSizeFor(bytes) {
  let mb = 32;
  while (mb < 256 && mb * 1024 * 1024 < bytes * 2 + 4 * 1024 * 1024) mb *= 2;
  return mb * 1024 * 1024;
}

/**
 * files: [{ path: '/LOG/DATOS.TXT' o '/carpeta/nombre largo.txt', data: Uint8Array }]
 * Devuelve { img: Uint8Array, names: Map(ruta 8.3 → ruta original) }.
 */
export function buildFat16(files, size = imageSizeFor(files.reduce((a, f) => a + f.data.length, 0))) {
  const img = new Uint8Array(size);
  const dv = new DataView(img.buffer);
  const total = size / SEC, start = 64, partSecs = total - start;
  // MBR con una partición FAT16
  img[0x1be] = 0x00; img[0x1be + 4] = 0x06;
  dv.setUint32(0x1be + 8, start, true); dv.setUint32(0x1be + 12, partSecs, true);
  img[0x1be + 1] = 1; img[0x1be + 2] = 1; img[0x1be + 5] = 0xfe; img[0x1be + 6] = 0xff; img[0x1be + 7] = 0xff;
  img[510] = 0x55; img[511] = 0xaa;
  // sector de arranque
  const spc = size <= 64 * 1048576 ? 4 : size <= 128 * 1048576 ? 4 : 8;
  const rsvd = 4, nfat = 2, rootEnt = 512, rootSecs = (rootEnt * 32) / SEC;
  let fatSz = 1;
  for (let k = 0; k < 4; k++) { const data = partSecs - rsvd - nfat * fatSz - rootSecs; const cl = Math.floor(data / spc); fatSz = Math.ceil(((cl + 2) * 2) / SEC); }
  const dataStart = rsvd + nfat * fatSz + rootSecs;
  const clusters = Math.floor((partSecs - dataStart) / spc);
  const b = start * SEC;
  img.set([0xeb, 0x3c, 0x90, ...[...'MSDOS5.0'].map((c) => c.charCodeAt(0))], b);
  dv.setUint16(b + 11, SEC, true); img[b + 13] = spc; dv.setUint16(b + 14, rsvd, true); img[b + 16] = nfat;
  dv.setUint16(b + 17, rootEnt, true); dv.setUint16(b + 19, partSecs < 65536 ? partSecs : 0, true); img[b + 21] = 0xf8;
  dv.setUint16(b + 22, fatSz, true); dv.setUint16(b + 24, 63, true); dv.setUint16(b + 26, 255, true);
  dv.setUint32(b + 28, start, true); dv.setUint32(b + 32, partSecs < 65536 ? 0 : partSecs, true);
  img[b + 36] = 0x80; img[b + 38] = 0x29; dv.setUint32(b + 39, 0x5eb0a7d1, true);
  img.set([...'SIMULADOR  FAT16   '].map((c) => c.charCodeAt(0)), b + 43);
  img[b + 510] = 0x55; img[b + 511] = 0xaa;
  const fatOff = (b + rsvd * SEC);
  const setFat = (cl, v) => { for (let f = 0; f < nfat; f++) dv.setUint16(fatOff + f * fatSz * SEC + cl * 2, v, true); };
  setFat(0, 0xfff8); setFat(1, 0xffff);
  const rootOff = b + (rsvd + nfat * fatSz) * SEC;
  const clOff = (cl) => b + (dataStart + (cl - 2) * spc) * SEC;
  const clBytes = spc * SEC;
  let next = 2;
  const alloc = (n) => {
    if (next + n > clusters + 2) throw new Error('La tarjeta virtual se ha llenado');
    const first = next;
    for (let i = 0; i < n; i++) setFat(next + i, i === n - 1 ? 0xffff : next + i + 1);
    next += n;
    return first;
  };
  const now = new Date();
  const fdate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const ftime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const entry = (off, name11, attr, cl, sz) => {
    img.set(name11, off); img[off + 11] = attr;
    dv.setUint16(off + 14, ftime, true); dv.setUint16(off + 16, fdate, true); dv.setUint16(off + 18, fdate, true);
    dv.setUint16(off + 22, ftime, true); dv.setUint16(off + 24, fdate, true);
    dv.setUint16(off + 26, cl, true); dv.setUint32(off + 28, sz, true);
  };
  // árbol de carpetas
  const tree = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let node = tree;
    for (const d of parts.slice(0, -1)) { if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: [] }); node = node.dirs.get(d); }
    node.files.push({ name: parts[parts.length - 1], data: f.data, orig: f.path });
  }
  const names = new Map();
  // escribe el contenido de una carpeta en `slots` (función que da el desplazamiento de la entrada i)
  const writeDir = (node, slotOf, maxEntries, parentCl, path83) => {
    const used = new Set();
    let i = 0;
    const put = (...a) => { if (i >= maxEntries) throw new Error('Demasiados ficheros en una carpeta'); entry(slotOf(i++), ...a); };
    if (parentCl === null) put([...'SIMULADOR  '].map((c) => c.charCodeAt(0)), 0x08, 0, 0);
    for (const [dname, sub] of node.dirs) {
      const n83 = to83(dname, used);
      const count = sub.dirs.size + sub.files.length + 2;
      const ncl = Math.max(1, Math.ceil((count * 32) / clBytes));
      const cl = alloc(ncl);
      put(pad83(n83), 0x10, cl, 0);
      const myPath = `${path83}/${n83}`;
      const subSlot = (k) => clOff(cl + Math.floor((k * 32) / clBytes)) + ((k * 32) % clBytes);
      entry(subSlot(0), pad83('.'), 0x10, cl, 0);
      entry(subSlot(1), pad83('..'), 0x10, parentCl || 0, 0);
      writeDir(sub, (k) => subSlot(k + 2), ncl * (clBytes / 32) - 2, cl, myPath);
    }
    for (const f of node.files) {
      const n83 = to83(f.name, used);
      names.set(`${path83}/${n83}`, f.orig);
      const ncl = Math.ceil(f.data.length / clBytes);
      const cl = ncl ? alloc(ncl) : 0;
      if (ncl) img.set(f.data, clOff(cl));
      put(pad83(n83), 0x20, cl, f.data.length);
    }
  };
  writeDir(tree, (k) => rootOff + k * 32, rootEnt, null, '');
  return { img, names };
}

// ficheros que hay en la imagen: [{ path: '/LOG/DATOS.TXT', data }]
export function readFat16(img) {
  const dv = new DataView(img.buffer, img.byteOffset, img.byteLength);
  let start = 0;
  const pt = img[0x1be + 4];
  if (img[510] === 0x55 && img[511] === 0xaa && [0x01, 0x04, 0x06, 0x0e].includes(pt)) start = dv.getUint32(0x1be + 8, true);
  const b = start * SEC;
  const bps = dv.getUint16(b + 11, true), spc = img[b + 13], rsvd = dv.getUint16(b + 14, true), nfat = img[b + 16];
  const rootEnt = dv.getUint16(b + 17, true), fatSz = dv.getUint16(b + 22, true);
  if (bps !== SEC || !spc || !fatSz) return [];
  const fatOff = b + rsvd * SEC, rootOff = fatOff + nfat * fatSz * SEC, dataStart = rootOff + rootEnt * 32;
  const clBytes = spc * SEC;
  const clOff = (cl) => dataStart + (cl - 2) * clBytes;
  const chain = (cl) => { const out = []; const seen = new Set(); while (cl >= 2 && cl < 0xfff8 && !seen.has(cl)) { seen.add(cl); out.push(cl); cl = dv.getUint16(fatOff + cl * 2, true); } return out; };
  const files = [];
  const name83 = (off) => {
    const raw = String.fromCharCode(...img.subarray(off, off + 11));
    const base = raw.slice(0, 8).trimEnd(), ext = raw.slice(8).trimEnd();
    return ext ? `${base}.${ext}` : base;
  };
  const walk = (entries, path, depth) => {
    for (const off of entries) {
      const first = img[off];
      if (first === 0) break;
      const attr = img[off + 11];
      if (first === 0xe5 || attr === 0x0f || attr & 0x08 || first === 0x2e) continue;
      const nm = name83(off).replace(/^\x05/, '\xe5');
      if (!nm) continue;
      const cl = dv.getUint16(off + 26, true), sz = dv.getUint32(off + 28, true);
      if (attr & 0x10) {
        if (depth > 8) continue;
        const offs = [];
        for (const c of chain(cl)) for (let k = 0; k < clBytes; k += 32) offs.push(clOff(c) + k);
        walk(offs, `${path}/${nm}`, depth + 1);
      } else {
        const data = new Uint8Array(sz);
        let pos = 0;
        for (const c of chain(cl)) { if (pos >= sz) break; const n = Math.min(clBytes, sz - pos); data.set(img.subarray(clOff(c), clOff(c) + n), pos); pos += n; }
        files.push({ path: `${path}/${nm}`, data });
      }
    }
  };
  const root = [];
  for (let k = 0; k < rootEnt; k++) root.push(rootOff + k * 32);
  walk(root, '', 0);
  return files;
}
