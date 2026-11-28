// Pintado de las pantallas de LED que manda el micro (TM1637 y matriz MAX7219) en un canvas.
// st = estado publicado por el dispositivo: [a, b, c, d] (ver src/mcudev.js).

// segmentos en orden a..g + punto/dos puntos, coordenadas en una celda de 10×16
const SEG = [[2, 1, 6, 1.4], [8.2, 2, 1.4, 5.6], [8.2, 9, 1.4, 5.6], [2, 14.4, 6, 1.4], [0.4, 9, 1.4, 5.6], [0.4, 2, 1.4, 5.6], [2, 7.7, 6, 1.4]];

export function drawTM1637(ctx, st, powered) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#0b0b0b';
  ctx.fillRect(0, 0, W, H);
  const [a = 0, b = 0] = st || [];
  const on = powered && (b & 8);
  const bright = 0.35 + 0.65 * ((b & 7) / 7);
  const cw = W / 4.6, sc = Math.min(cw / 10.5, H / 17);
  for (let k = 0; k < 4; k++) {
    const segs = (a >>> (k * 8)) & 0xff;
    const x0 = 0.3 * cw + k * cw * 1.07, y0 = (H - 16 * sc) / 2;
    SEG.forEach(([x, y, w, h], i) => {
      ctx.fillStyle = on && (segs >> i) & 1 ? `rgba(255,40,30,${bright})` : 'rgba(255,40,30,0.07)';
      ctx.fillRect(x0 + x * sc, y0 + y * sc, w * sc, h * sc);
    });
    // los «:» del módulo de reloj van en el bit 7 del segundo dígito
    if (k === 1) {
      ctx.fillStyle = on && (segs >> 7) & 1 ? `rgba(255,40,30,${bright})` : 'rgba(255,40,30,0.07)';
      ctx.fillRect(x0 + 10.6 * sc, y0 + 4.5 * sc, 1.4 * sc, 1.4 * sc);
      ctx.fillRect(x0 + 10.6 * sc, y0 + 10.5 * sc, 1.4 * sc, 1.4 * sc);
    }
  }
}

export function drawMAX7219(ctx, st, powered) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, W, H);
  const [a = 0, b = 0, c = 0] = st || [];
  const inten = c & 15, on = powered && ((c >> 4) & 1), test = (c >> 5) & 1, scan = (c >> 8) & 7;
  const rows = [a & 255, (a >>> 8) & 255, (a >>> 16) & 255, (a >>> 24) & 255, b & 255, (b >>> 8) & 255, (b >>> 16) & 255, (b >>> 24) & 255];
  const alpha = 0.3 + 0.7 * ((inten + 1) / 16);
  const p = W / 8;
  for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) {
    const lit = powered && (test || (on && r <= scan && (rows[r] >> (7 - col)) & 1));
    ctx.fillStyle = lit ? `rgba(255,30,20,${test ? 1 : alpha})` : 'rgba(255,30,20,0.08)';
    ctx.beginPath();
    ctx.arc(col * p + p / 2, r * p + p / 2, p * 0.38, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Cadena de MAX7219 desde la ranura de memoria (16 bytes por chip). El chip 0 (el más cercano
// a DIN) se pinta a la derecha, como en los módulos FC-16.
export function drawMAX7219Chain(ctx, buf, n, powered) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, W, H);
  const d = buf ? new Uint8Array(buf.buffer, buf.byteOffset + 64, 256) : null;
  const p = W / (8 * n);
  for (let i = 0; i < n; i++) {
    const o = i * 16, x0 = (n - 1 - i) * 8 * p;
    const inten = d ? d[o + 8] : 0, on = powered && d && d[o + 9], test = d && d[o + 10], scan = d ? d[o + 11] : 7;
    const alpha = 0.3 + 0.7 * ((inten + 1) / 16);
    for (let r = 0; r < 8; r++) for (let col = 0; col < 8; col++) {
      const lit = powered && d && (test || (on && r <= scan && (d[o + r] >> (7 - col)) & 1));
      ctx.fillStyle = lit ? `rgba(255,30,20,${test ? 1 : alpha})` : 'rgba(255,30,20,0.08)';
      ctx.beginPath();
      ctx.arc(x0 + col * p + p / 2, r * p + p / 2, p * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
