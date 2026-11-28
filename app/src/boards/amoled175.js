// Waveshare ESP32-S3-Touch-AMOLED-1.75: placa redonda Ø46 mm con pantalla AMOLED de 1,75" (466×466).
// Geometría según el plano de cotas del fabricante y patillaje según su esquema:
//   cabecera H2 (8 pines, 2,54 mm): VBUS, GND, 3V3, TXD(GPIO43), RXD(GPIO44), GPIO16, GPIO17, GPIO18
//   pantalla QSPI: SIO0-3 = GPIO4-7, SCL = GPIO38, CS = GPIO12, TE = GPIO13, RESET = GPIO39
//   táctil I2C: SCL = GPIO14, SDA = GPIO15, INT = GPIO11, RESET = GPIO40
//   BOOT = GPIO0 (pull-up 10 kΩ) · PWR = PWRON del gestor de energía AXP2101
// Vista desde la pantalla: la cabecera queda abajo, el USB-C a la izquierda y PWR/BOOT a la derecha.
import * as THREE from 'three';
import { P, makeLabel } from '../board.js';
import { PACKAGES } from '../../shared/catalog.js';

export const RES = 466;            // píxeles de la pantalla
const R_PCB = 23;                  // Ø46 mm
const R_GLASS = 24.48;             // cristal Ø48,96 mm
const R_ACTIVE = 21.88;            // zona visible Ø43,76 mm
const CX = 8.3, CZ = -18.5;        // centro de la placa respecto al pin 1 (VBUS)
const Y_PCB = 8;                   // altura de la PCB sobre la protoboard (cabecera + separador)

function box(w, h, d, color, x, y, z, opts = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.6, metalness: opts.metal ?? 0 }));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export function buildAmoled175(g, part, ud) {
  // PCB
  const pcb = new THREE.Mesh(new THREE.CylinderGeometry(R_PCB, R_PCB, 1, 64), new THREE.MeshStandardMaterial({ color: 0x1d4fa8, roughness: 0.55 }));
  pcb.position.set(CX, Y_PCB + 0.5, CZ);
  pcb.castShadow = true;
  g.add(pcb);
  ud.bodyMats.push(pcb.material);

  // Módulo de pantalla (marco) + cristal + superficie activa con textura de canvas
  const frame = new THREE.Mesh(new THREE.CylinderGeometry(23.6, 23.6, 4.6, 64), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.4, metalness: 0.5 }));
  frame.position.set(CX, Y_PCB + 1 + 2.3, CZ);
  g.add(frame);
  const yGlass = Y_PCB + 1 + 4.6;
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(R_GLASS, R_GLASS, 0.6, 96), new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.05, metalness: 0.1, clearcoat: 1 }));
  glass.position.set(CX, yGlass + 0.3, CZ);
  g.add(glass);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = RES;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const screen = new THREE.Mesh(new THREE.CircleGeometry(R_ACTIVE, 96), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  screen.rotation.x = -Math.PI / 2;
  screen.position.set(CX, yGlass + 0.62, CZ);
  screen.userData.boardScreen = true;
  g.add(screen);

  // Componentes de la cara trasera (debajo de la PCB)
  const yBack = Y_PCB;
  g.add(box(9, 3.2, 7.4, 0xb9b9b9, CX - R_PCB + 3.2, yBack - 1.6, CZ, { metal: 0.85, rough: 0.3 }));        // USB-C
  g.add(box(6, 4.2, 4.5, 0xf2efe6, CX + 6.7, yBack - 2.1, CZ - 14.2));                                     // JST SPK
  g.add(box(6, 4.2, 4.5, 0xf2efe6, CX - 5.4, yBack - 2.1, CZ - 14.2));                                     // JST BAT
  g.add(box(8, 1, 8, 0x111111, CX - 4, yBack - 0.5, CZ - 2));                                              // ESP32-S3R8
  g.add(box(5, 0.8, 5, 0x111111, CX + 5, yBack - 0.4, CZ - 2));                                            // AXP2101
  g.add(box(6, 0.8, 5, 0x111111, CX - 1, yBack - 0.4, CZ + 8));                                            // códec

  // Pads de soldadura (cara inferior) y bocas de los JST, con su serigrafía mirando hacia abajo
  const padMat = new THREE.MeshStandardMaterial({ color: 0xd8c27a, metalness: 0.9, roughness: 0.25 });
  let padIdx = 0;
  for (const [id, { p, out }] of Object.entries(PACKAGES.amoled175.pads)) {
    if (out[2] > 0) { // pad redondo bajo la PCB
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.12, 20), padMat);
      pad.position.set(p[0], p[1], p[2]);
      g.add(pad);
      const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.14, 12), new THREE.MeshBasicMaterial({ color: 0x111111 }));
      hole.position.set(p[0], p[1] - 0.01, p[2]);
      g.add(hole);
    } else {          // boca del conector JST PH (2 mm)
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.3), padMat);
      pin.position.set(p[0], p[1], p[2] + 0.2);
      g.add(pin);
    }
    // serigrafía alternada por encima/debajo de la fila, como en la placa
    const lb = makeLabel(id, 2.4, { fg: '#ffffff', w: 128, h: 64, font: 'bold 44px system-ui' });
    lb.rotation.x = Math.PI / 2;           // mira hacia abajo (se lee desde la vista inferior)
    const dz = out[2] > 0 ? (padIdx++ % 2 ? -1.35 : 1.35) : 2.6;
    lb.position.set(p[0], (out[2] > 0 ? p[1] : Y_PCB) - 0.08, p[2] + dz);
    g.add(lb);
  }
  for (const [name, x] of [['SPK', CX + 6.7], ['BAT', CX - 5.4]]) {
    const lb = makeLabel(name, 4, { fg: '#ffffff', w: 128, h: 64, font: 'bold 40px system-ui' });
    lb.rotation.x = Math.PI / 2;
    lb.position.set(x, Y_PCB - 0.05, CZ - 9.5);
    g.add(lb);
  }

  // Botones laterales PWR y BOOT (pulsables)
  ud.boardButtons = {};
  for (const [name, dx, dz] of [['PWR', 17.6, -12], ['BOOT', 17.2, 9.9]]) {
    const body = box(3.5, 2, 4, 0xdcdcdc, CX + dx, yBack - 1, CZ + dz);
    const act = box(1.6, 1.2, 2, 0x222222, CX + dx + 2.4, yBack - 1, CZ + dz);
    act.userData.boardButton = name;
    body.userData.boardButton = name;
    g.add(body, act);
    ud.boardButtons[name] = { act, x0: act.position.x };
    // serigrafía junto al borde, visible desde arriba sobre el cristal
    const lb = makeLabel(name, 6, { fg: '#cfd8e8', w: 192, h: 64, font: 'bold 40px system-ui' });
    lb.position.set(CX + dx + 4.5, yGlass + 0.65, CZ + dz);
    lb.rotation.z = Math.PI / 2;
    g.add(lb);
  }

  // Cabecera macho de 8 pines hacia abajo + separador de plástico
  g.add(box(8 * P, 2.5, P, 0x151515, 3.5 * P, 1.25, 0));
  const metal = new THREE.MeshStandardMaterial({ color: 0xd4b04c, metalness: 0.9, roughness: 0.3 });
  for (let i = 0; i < 8; i++) {
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, Y_PCB + 1.5, 0.64), metal);
    pin.position.set(i * P, (Y_PCB - 1.5) / 2, 0);
    g.add(pin);
  }
  // etiquetas de la cabecera (vista desde arriba, delante de la placa)
  ['VBUS', 'GND', '3V3', 'TXD', 'RXD', 'IO16', 'IO17', 'IO18'].forEach((t, i) => {
    const lb = makeLabel(t, 3.6, { fg: '#ffffff', w: 128, h: 64, font: 'bold 36px system-ui' });
    lb.position.set(i * P, 2.6, 2.6);
    lb.rotation.z = Math.PI / 2;
    g.add(lb);
  });

  ud.screen = { canvas, ctx, tex, mesh: screen };
  ud.board = 'amoled175';
}

// ---------------------------------------------------------------- comportamiento
// Estado por componente en c._board: { on, mode, t, touch, img, ... }
// Si c._fw tiene un FirmwareController (firmware emulado), la placa lo arranca al
// encenderse, lo para al apagarse y muestra sus fotogramas en la pantalla.
export function tickAmoled175(c, ud, env) {
  const st = c._board ||= { on: true, mode: 'boot', t: 0, touch: null, lastDraw: 0, img: null, imgSrc: null };
  const btn = c._buttons || {};
  const fw = c._fw || null;
  st.t += env.dt;

  // Alimentación: USB-C (propiedad), VBUS/3V3 desde la protoboard o batería LiPo en BAT
  const vbus = (c._v?.[0] ?? 0) - (c._v?.[1] ?? 0);
  const v33 = (c._v?.[2] ?? 0) - (c._v?.[1] ?? 0);
  const usb = !c.burned && ((c.props?.usb ?? true) || vbus > 4.3);
  const bat = batteryOf(c);
  const powered = !c.burned && (usb || v33 > 3.0 || bat.mv > 3300);
  // El AXP2101 enciende solo al recibir alimentación (como al enchufar el USB-C)
  if (!powered) { st.on = false; st.mode = 'off'; }
  else if (!st.wasPowered) { st.on = true; st.mode = btn.BOOT ? 'download' : 'boot'; st.bootAt = st.t; }
  st.wasPowered = powered;

  // PWR (AXP2101): pulsación corta enciende (o avisa al firmware); mantener 4 s apaga
  if (btn.PWR && st.pwrDown == null) { st.pwrDown = st.t; st.pwrWasOn = st.on; }
  if (btn.PWR && st.pwrDown != null && st.on && !st.pwrLatch && st.t - st.pwrDown > 4) { st.on = false; st.mode = 'off'; st.pwrLatch = true; }
  if (!btn.PWR && st.pwrDown != null) {
    if (!st.on && !st.pwrLatch && powered) { st.on = true; st.mode = btn.BOOT ? 'download' : 'boot'; st.bootAt = st.t; }
    else if (st.on && st.pwrWasOn && !st.pwrLatch && fw) fw.pwrShort();
    st.pwrDown = null; st.pwrLatch = false;
  }
  // con firmware no hay pantalla de bienvenida: arranca directamente
  if (st.on && st.mode === 'boot' && (fw || st.t - (st.bootAt ?? 0) > 1.6)) st.mode = 'app';

  if (fw) {
    fw.power({ usb, bat: bat.connected, batMv: bat.mv, charging: usb && bat.connected && bat.mv < 4150 });
    fw.setGpioIn(0, btn.BOOT ? 0 : 1);   // BOOT = GPIO0 con pull-up
    fw.setSpeaker(c.props?.spk !== false, c.props?.spkVol ?? 0.8);   // altavoz en el JST SPK
    fw.ensure(st.on && st.mode === 'app');
    if (fw.frame && fw.frame.seq !== st.fwSeq) { st.dirty = true; }
  }

  // Botones físicos: hundir el actuador
  for (const [name, b] of Object.entries(ud.boardButtons || {})) b.act.position.x = b.x0 - (btn[name] ? 0.8 : 0);

  // Imagen de pantalla cargada por el usuario
  const src = c.props?.screenImage || null;
  if (src !== st.imgSrc) {
    st.imgSrc = src; st.img = null;
    if (src) { const im = new Image(); im.onload = () => { st.img = im; st.dirty = true; }; im.src = src; }
  }

  // Redibujar a ~20 fps (o en cuanto llegue un fotograma del firmware)
  if (st.t - st.lastDraw < 0.05 && !st.dirty) return;
  const touchFading = st.touch && st.t - st.touch.t < 0.6;
  if (fw && !st.dirty && !touchFading && st.mode === 'app' && st.fwPainted) return;
  st.lastDraw = st.t; st.dirty = false;
  draw(ud.screen, st, btn, c, fw);
}

// Batería: la de la protoboard (BAT+) si hay algo conectado; si no, la LiPo simulada
function batteryOf(c) {
  const v = c._vbat ?? 0;
  if (v > 0.5) return { connected: v > 2.5, mv: v * 1000 };
  if (c.props?.lipo === false) return { connected: false, mv: 0 };
  return { connected: true, mv: (c.props?.lipoV ?? 3.9) * 1000 };
}

function draw(screen, st, btn, c, fw) {
  const { ctx, tex } = screen;
  const W = RES, cx = W / 2;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, W);
  st.fwPainted = false;
  if (!st.on) { ctx.restore(); tex.needsUpdate = true; return; }
  if (fw && st.mode === 'app') {
    drawFirmware(screen, st, fw);
  } else {
    ctx.beginPath(); ctx.arc(cx, cx, cx, 0, Math.PI * 2); ctx.clip();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (st.mode === 'download') {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, W);
      ctx.fillStyle = '#7fd0ff'; ctx.font = 'bold 30px monospace';
      ctx.fillText('MODO DESCARGA', cx, cx - 30);
      ctx.font = '20px monospace'; ctx.fillStyle = '#aaa';
      ctx.fillText('BOOT (GPIO0) a nivel bajo al arrancar', cx, cx + 10);
      ctx.fillText('esperando esptool por USB…', cx, cx + 40);
      // (en la placa real la pantalla queda apagada; aquí se indica el estado)
    } else if (st.mode === 'boot') {
      const k = Math.min(1, (st.t - (st.bootAt ?? 0)) / 1.2);
      const grad = ctx.createRadialGradient(cx, cx, 10, cx, cx, cx);
      grad.addColorStop(0, `rgba(40,90,200,${k})`); grad.addColorStop(1, '#000');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, W);
      ctx.fillStyle = `rgba(255,255,255,${k})`;
      ctx.font = 'bold 44px system-ui'; ctx.fillText('ESP32-S3', cx, cx - 20);
      ctx.font = '22px system-ui'; ctx.fillText('AMOLED 1,75"  ·  466 × 466', cx, cx + 26);
    } else if (st.img) {
      // Vista previa de una captura/diseño de interfaz (466×466 recomendado)
      ctx.drawImage(st.img, 0, 0, W, W);
    } else {
      drawDemo(ctx, st, btn, c);
    }
  }
  // indicador de toque (táctil I2C)
  if (st.touch && st.t - st.touch.t < 0.6) {
    const a = 1 - (st.t - st.touch.t) / 0.6;
    ctx.strokeStyle = `rgba(255,255,255,${a * (fw ? 0.5 : 1)})`; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(st.touch.x, st.touch.y, 18 + (1 - a) * 30, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
  tex.needsUpdate = true;
}

// Copia el framebuffer RGB565 del firmware a la textura, con el brillo del panel
function drawFirmware(screen, st, fw) {
  const f = fw.frame;
  if (!f) return;   // arrancando: pantalla negra
  if (f.seq !== st.fwSeq) {
    if (!screen.img || screen.img.width !== RES) screen.img = new ImageData(RES, RES);
    const out = screen.img.data;
    const k = Math.max(0, Math.min(255, fw.brightness)) / 255;
    // tabla de conversión 5/6 bits → 8 bits con el brillo aplicado
    if (screen.lutK !== k) {
      screen.lutK = k;
      screen.lut5 = Uint8Array.from({ length: 32 }, (_, i) => Math.round((i * 255 / 31) * k));
      screen.lut6 = Uint8Array.from({ length: 64 }, (_, i) => Math.round((i * 255 / 63) * k));
    }
    const l5 = screen.lut5, l6 = screen.lut6;
    const px = f.pixels;
    const w = Math.min(f.w, RES - f.x), h = Math.min(f.h, RES - f.y);
    for (let y = 0; y < h; y++) {
      let o = ((f.y + y) * RES + f.x) * 4;
      let i = y * f.w;
      for (let x = 0; x < w; x++, i++, o += 4) {
        const c = px[i];
        out[o] = l5[c >> 11]; out[o + 1] = l6[(c >> 5) & 63]; out[o + 2] = l5[c & 31]; out[o + 3] = 255;
      }
    }
    st.fwSeq = f.seq;
    fw.frameDone();
  }
  screen.ctx.putImageData(screen.img, 0, 0);
  st.fwPainted = true;
}

function drawDemo(ctx, st, btn, c) {
  const W = RES, cx = W / 2;
  const bg = ctx.createLinearGradient(0, 0, W, W);
  bg.addColorStop(0, '#0b1d3a'); bg.addColorStop(1, '#1b0b2e');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, W);
  // anillo de segundos
  const now = new Date();
  const sec = now.getSeconds() + now.getMilliseconds() / 1000;
  ctx.lineWidth = 10; ctx.strokeStyle = '#ffffff18';
  ctx.beginPath(); ctx.arc(cx, cx, cx - 18, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#4fc3f7';
  ctx.beginPath(); ctx.arc(cx, cx, cx - 18, -Math.PI / 2, -Math.PI / 2 + (sec / 60) * Math.PI * 2); ctx.stroke();
  // hora
  ctx.fillStyle = '#fff'; ctx.font = 'bold 96px system-ui';
  ctx.fillText(now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }), cx, cx - 30);
  ctx.font = '24px system-ui'; ctx.fillStyle = '#9fb3d1';
  ctx.fillText(now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }), cx, cx + 35);
  // estado de botones y táctil
  ctx.font = 'bold 22px system-ui';
  ctx.fillStyle = btn.BOOT ? '#66ff99' : '#ffffff55';
  ctx.fillText(btn.BOOT ? '● BOOT (GPIO0) pulsado' : '○ BOOT (GPIO0)', cx, cx + 90);
  ctx.fillStyle = '#ffffff99'; ctx.font = '20px system-ui';
  ctx.fillText(st.touch ? `toque: x=${Math.round(st.touch.x)}  y=${Math.round(st.touch.y)}` : 'toca la pantalla con el ratón', cx, cx + 125);
  ctx.fillStyle = '#ffb30099'; ctx.font = '16px system-ui';
  ctx.fillText('pantalla de prueba', cx, cx + 158);
  ctx.fillText(c.id === 'core' ? '(sube tu firmware y pulsa ▶ Ejecutar)' : '(para emular firmware, úsala como core)', cx, cx + 178);
}

// Táctil: down al apoyar/arrastrar, releaseAmoled175 al levantar
export function touchAmoled175(c, uv) {
  const st = c._board;
  if (!st || !st.on || !uv) return;
  st.touch = { x: uv.x * RES, y: (1 - uv.y) * RES, t: st.t };
  st.dirty = true;
  c._fw?.touch(st.touch.x, st.touch.y, true);
}

export function releaseAmoled175(c) {
  const st = c._board;
  if (st?.touch) st.touch.t = st.t;
  c._fw?.touch(st?.touch?.x ?? 0, st?.touch?.y ?? 0, false);
}
