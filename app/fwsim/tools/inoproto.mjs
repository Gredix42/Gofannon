// Convierte los .ino de un sketch en un único .cpp compilable, como hace el IDE de
// Arduino: concatena los .ino (el principal primero, el resto por orden alfabético),
// añade #include <Arduino.h> y genera prototipos de las funciones definidas para que
// se puedan llamar antes de su definición.
//
// Uso como módulo:  import { inoToCpp } from './inoproto.mjs'
//                   const cpp = inoToCpp([{ name: 'TamaPoke.ino', text }, ...])
// Uso por consola:  node inoproto.mjs <carpeta-del-sketch> > sketch.cpp
import fs from 'node:fs';
import path from 'node:path';

const NOT_FUNC = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'catch', 'else', 'do']);

// Recorre el texto quitando comentarios, cadenas y directivas de preprocesador
// (se sustituyen por espacios para conservar las posiciones y los saltos de línea).
function blank(text) {
  const out = text.split('');
  let i = 0;
  const n = text.length;
  let lineStart = true;
  while (i < n) {
    const c = text[i], d = text[i + 1];
    if (lineStart && /\s/.test(c) && c !== '\n') { i++; continue; }
    if (lineStart && c === '#') {
      // directiva: hasta fin de línea (con continuaciones \)
      while (i < n && text[i] !== '\n') {
        if (text[i] === '\\' && text[i + 1] === '\n') { out[i] = ' '; i += 2; continue; }
        if (text[i] === '/' && text[i + 1] === '*') break;
        out[i] = ' ';
        i++;
      }
      lineStart = false;
      continue;
    }
    lineStart = false;
    if (c === '/' && d === '/') {
      while (i < n && text[i] !== '\n') out[i++] = ' ';
      continue;
    }
    if (c === '/' && d === '*') {
      out[i++] = ' '; out[i++] = ' ';
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] !== '\n') out[i] = ' '; i++; }
      if (i < n) { out[i++] = ' '; out[i++] = ' '; }
      continue;
    }
    if (c === 'R' && d === '"') {  // cadena cruda R"del( ... )del"
      const m = /^R"([^(\s]{0,16})\(/.exec(text.slice(i, i + 20));
      if (m) {
        const end = text.indexOf(')' + m[1] + '"', i);
        const stop = end < 0 ? n : end + m[1].length + 2;
        for (; i < stop; i++) if (text[i] !== '\n') out[i] = ' ';
        continue;
      }
    }
    if (c === '"' || c === "'") {
      out[i++] = ' ';
      while (i < n && text[i] !== c && text[i] !== '\n') {
        if (text[i] === '\\') { out[i++] = ' '; }
        out[i++] = ' ';
      }
      if (i < n && text[i] === c) out[i++] = ' ';
      continue;
    }
    if (c === '\n') lineStart = true;
    i++;
  }
  return out.join('');
}

// Busca definiciones de funciones a nivel global. Devuelve [{proto, start, line}]
function findFunctions(text) {
  const b = blank(text);
  const funcs = [];
  let depth = 0, parens = 0;
  let segStart = 0;  // inicio del texto desde el último ; } { a nivel global
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c === '(') parens++;
    else if (c === ')') parens--;
    else if (c === '{') {
      if (depth === 0 && parens === 0) {
        const seg = b.slice(segStart, i);
        const f = parseHeader(seg);
        if (f) {
          const lead = seg.length - seg.trimStart().length;
          const start = segStart + lead;
          funcs.push({ ...f, start, line: text.slice(0, start).split('\n').length });
        }
      }
      depth++;
      segStart = i + 1;
    } else if (c === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) segStart = i + 1;
    } else if (c === ';' && depth === 0) {
      segStart = i + 1;
    }
  }
  return funcs;
}

function parseHeader(seg) {
  const s = seg.replace(/\s+/g, ' ').trim();
  if (!s || s.includes('=') || /\boperator\b|\btemplate\b|::/.test(s)) return null;
  if (/^(struct|class|union|enum|namespace|extern "C"|typedef)\b/.test(s)) return null;
  const m = /^(.*?)\b([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(const\s*)?$/.exec(s);
  if (!m) return null;
  const [, ret, name, args] = m;
  if (NOT_FUNC.has(name) || !ret.trim()) return null;
  if (!/[A-Za-z_]/.test(ret)) return null;
  return { name, proto: `${ret.trim()} ${name}(${args.trim()});` };
}

export function inoToCpp(files) {
  // el principal (mismo nombre que la carpeta o el primero) va delante
  const parts = [];
  let offset = 0;
  const merged = files.map((f) => {
    const t = f.text.endsWith('\n') ? f.text : f.text + '\n';
    parts.push({ name: f.name, from: offset, lines: t.split('\n').length - 1 });
    offset += t.split('\n').length - 1;
    return t;
  }).join('');

  const funcs = findFunctions(merged);
  const where = (absLine) => {
    for (const p of parts) if (absLine <= p.from + p.lines) return { name: p.name, line: absLine - p.from };
    return { name: parts[parts.length - 1].name, line: absLine };
  };

  // protos de funciones definidas que no estén ya declaradas antes de la primera definición
  const seen = new Set();
  const protos = [];
  for (const f of funcs) {
    if (seen.has(f.proto)) continue;
    seen.add(f.proto);
    if (f.name === 'setup' || f.name === 'loop') continue;
    protos.push(f);
  }

  let out = '#include <Arduino.h>\n';
  const lines = merged.split('\n');
  const first = funcs.length ? funcs[0].line : lines.length + 1;
  // texto anterior a la primera función, con sus #line
  const emit = (fromLine, toLine) => {
    let cur = null;
    for (let l = fromLine; l <= toLine && l <= lines.length; l++) {
      const w = where(l);
      if (!cur || cur.name !== w.name || w.line === 1) {
        out += `#line ${w.line} "${w.name}"\n`;
        cur = w;
      }
      out += lines[l - 1] + '\n';
    }
  };
  emit(1, first - 1);
  for (const p of protos) {
    const w = where(p.line);
    out += `#line ${w.line} "${w.name}"\n${p.proto}\n`;
  }
  emit(first, lines.length);
  return out;
}

export function sketchFiles(dir) {
  const base = path.basename(path.resolve(dir));
  const inos = fs.readdirSync(dir).filter((n) => n.endsWith('.ino')).sort();
  const main = inos.find((n) => n === base + '.ino') ?? inos[0];
  const ordered = [main, ...inos.filter((n) => n !== main)];
  return ordered.map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const dir = process.argv[2];
  if (!dir) { console.error('uso: node inoproto.mjs <carpeta-del-sketch>'); process.exit(1); }
  process.stdout.write(inoToCpp(sketchFiles(dir)));
}
