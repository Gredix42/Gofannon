// Geometría 3D de las piezas, generada a partir del encapsulado de la ficha.
// El pin 0 queda en el origen local; los demás en (dx*P, 0, dz*P).
import * as THREE from 'three';
import { attachKicad } from './kicad3d.js';
import { BEHAVIORS } from './behaviors.js';
import { drawI2CDisplay, slotGen, I2C } from './i2cdev.js';
import { drawTFT, drawEPD, drawPCD8544, fbGen } from './dispdev.js';
import { drawTM1637, drawMAX7219, drawMAX7219Chain } from './leddisp.js';
import { P, makeLabel } from './board.js';
import { pinOffsets } from '../shared/catalog.js';
import { buildAmoled175 } from './boards/amoled175.js';

const metal = new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 0.9, roughness: 0.35 });
const LEAD_R = 0.3;

function cyl(r, h, mat) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat);
  m.castShadow = true;
  return m;
}
function leadVertical(x, z, y0, y1) {
  const l = cyl(LEAD_R, y1 - y0, metal);
  l.position.set(x, (y0 + y1) / 2, z);
  return l;
}
function leadBetween(a, b) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const l = cyl(LEAD_R, dir.length(), metal);
  l.position.copy(a).addScaledVector(dir, 0.5);
  l.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return l;
}

// Código de colores de resistencias (4 bandas)
const BAND = ['#000000', '#8b4513', '#e00000', '#ff7f00', '#ffd700', '#00a000', '#0040ff', '#8a2be2', '#808080', '#ffffff'];
export function resistorBands(ohms) {
  if (!(ohms > 0)) return ['#000', '#000', '#000', '#c9a227'];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let sig = Math.round(ohms / 10 ** exp);
  if (sig >= 100) { sig = Math.round(sig / 10); exp += 1; }
  const d1 = Math.floor(sig / 10), d2 = sig % 10;
  const mult = exp >= 0 ? BAND[exp] : (exp === -1 ? '#c9a227' : '#c0c0c0');
  return [BAND[d1], BAND[d2], mult, '#c9a227'];
}

export function formatOhms(v) {
  if (v >= 1e6) return `${+(v / 1e6).toFixed(2)} MΩ`;
  if (v >= 1e3) return `${+(v / 1e3).toFixed(2)} kΩ`;
  return `${+v.toFixed(1)} Ω`;
}

export function buildPartMesh(part, props = {}) {
  const g = new THREE.Group();
  const pins = pinOffsets(part);
  const params = { ...part.params, ...props };
  const ud = { bodyMats: [], glow: null, knob: null, cap: null };
  const pinPos = pins.map(([dx, dz]) => new THREE.Vector3(dx * P, 0, dz * P));

  switch (part.package) {
    case 'axial': {
      const span = (params.span ?? 4) * P;
      const kind = params.body === 'glass' ? 'glass' : params.body === 'black' ? 'black' : 'resistor';
      const bodyLen = Math.max(span - 3.2, 3.5);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: kind === 'glass' ? 0xff8c3a : kind === 'black' ? 0x161616 : 0xd9c39a,
        roughness: kind === 'glass' ? 0.15 : 0.6, transparent: kind === 'glass', opacity: kind === 'glass' ? 0.75 : 1,
      });
      ud.bodyMats.push(bodyMat);
      const h = 2.6;
      const rad = kind === 'glass' ? 0.9 : kind === 'black' ? 1.35 : 1.15;
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(rad, bodyLen - 2, 6, 16), bodyMat);
      body.rotation.z = Math.PI / 2;
      body.position.set(span / 2, h, 0);
      body.castShadow = true;
      g.add(body);
      // bandas: código de colores en resistencias; banda de cátodo (pin 1) en diodos
      const bands = kind === 'resistor' ? resistorBands(props.resistance ?? part.model?.resistance) : [kind === 'glass' ? '#111111' : '#cfcfcf'];
      bands.forEach((c, i) => {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(rad + 0.05, rad + 0.05, kind === 'resistor' ? 0.5 : 0.8, 16), new THREE.MeshStandardMaterial({ color: c }));
        b.rotation.z = Math.PI / 2;
        const x = kind !== 'resistor' ? span / 2 + bodyLen / 2 - 1.2 : span / 2 - bodyLen / 2 + 1.3 + i * (i === 3 ? 1.5 : 1.0);
        b.position.set(x, h, 0);
        g.add(b);
        ud.bodyMats.push(b.material);
      });
      g.add(leadVertical(0, 0, -1.5, h), leadVertical(span, 0, -1.5, h));
      g.add(leadBetween(new THREE.Vector3(0, h, 0), new THREE.Vector3(span / 2 - bodyLen / 2, h, 0)));
      g.add(leadBetween(new THREE.Vector3(span / 2 + bodyLen / 2, h, 0), new THREE.Vector3(span, h, 0)));
      break;
    }
    case 'led5mm':
    case 'led3mm': {
      const r = part.package === 'led5mm' ? 2.5 : 1.5;
      const color = new THREE.Color(params.color || '#ff2a2a');
      const mat = new THREE.MeshPhysicalMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.15, transmission: 0.2, transparent: true, opacity: 0.88 });
      ud.bodyMats.push(mat);
      const base = 5, hgt = r * 2.2;
      const flange = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.3, r + 0.3, 1, 24), mat);
      flange.position.set(P / 2, base + 0.5, 0);
      const bodyC = new THREE.Mesh(new THREE.CylinderGeometry(r, r, hgt, 24), mat);
      bodyC.position.set(P / 2, base + 1 + hgt / 2, 0);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat);
      dome.position.set(P / 2, base + 1 + hgt, 0);
      for (const m of [flange, bodyC, dome]) { m.castShadow = true; g.add(m); }
      g.add(leadVertical(0, 0, -1.5, base), leadVertical(P, 0, -1.5, base)); // ánodo (0) y cátodo (1)
      const glow = new THREE.PointLight(color, 0, 40, 2);
      glow.position.set(P / 2, base + hgt, 0);
      g.add(glow);
      ud.glow = glow;
      break;
    }
    case 'button6': {
      const mat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 });
      ud.bodyMats.push(mat);
      const body = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, 6), mat);
      body.position.set(P, 3.5 / 2 + 0.5, 1.5 * P);
      body.castShadow = true;
      const cap = cyl(1.75, 1.6, new THREE.MeshStandardMaterial({ color: 0x3a3a3a }));
      cap.position.set(P, 4.8, 1.5 * P);
      g.add(body, cap);
      ud.cap = cap;
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 1));
      break;
    }
    case 'pot3': {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1f4fbf, roughness: 0.5 });
      ud.bodyMats.push(mat);
      const body = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5, 9.5), mat);
      body.position.set(P, 3, -3.5);
      body.castShadow = true;
      const knob = cyl(3, 2, new THREE.MeshStandardMaterial({ color: 0xeeeeee }));
      knob.position.set(P, 6.5, -3.5);
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 2.6), new THREE.MeshStandardMaterial({ color: 0x222222 }));
      mark.position.set(0, 1.1, -1.2);
      knob.add(mark);
      g.add(body, knob);
      ud.knob = knob;
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 0.6));
      break;
    }
    case 'to92': {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.7 });
      ud.bodyMats.push(mat);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 4.5, 24, 1, false, Math.PI / 2, Math.PI), mat);
      body.position.set(P, 7.5, 0);
      body.castShadow = true;
      g.add(body);
      if (params.label) {
        const lb = makeLabel(params.label, 4.5, { fg: '#ddd', font: 'bold 36px system-ui' });
        lb.rotation.set(0, 0, 0);
        lb.position.set(P, 7.5, 0.02);
        g.add(lb);
      }
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 5.3));
      break;
    }
    case 'dip': {
      const n = params.pinCount ?? 8, half = n / 2, rs = params.rowSpan ?? 3;
      const mat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 });
      ud.bodyMats.push(mat);
      const w = half * P - 0.4, d = rs * P - 1.2;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, 3.3, d), mat);
      body.position.set((half - 1) * P / 2, 2.6, rs * P / 2);
      body.castShadow = true;
      g.add(body);
      const notch = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.2, 16, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({ color: 0x050505 }));
      notch.rotation.y = Math.PI / 2;
      notch.position.set(-P / 2 + 0.2, 4.26, rs * P / 2);
      g.add(notch);
      if (params.label || part.name) {
        const lb = makeLabel(params.label || part.name.slice(0, 14), Math.min(w - 1, 18), { fg: '#cfcfcf', font: 'bold 34px system-ui' });
        lb.position.set((half - 1) * P / 2, 4.27, rs * P / 2);
        lb.userData.keep = true; lb.userData.onTop = true;   // se queda encima del modelo de KiCad
        g.add(lb);
      }
      for (const p of pinPos) {
        g.add(leadVertical(p.x, p.z, -1.5, 1.2));
        const toBody = p.z < rs * P / 2 ? 0.6 : rs * P - 0.6;
        g.add(leadBetween(new THREE.Vector3(p.x, 1.2, p.z), new THREE.Vector3(p.x, 1.6, toBody)));
      }
      break;
    }
    case 'radial': {
      const pitch = (params.pitch ?? 1) * P;
      const cx = pitch / 2;
      const kind = params.kind || 'ceramic';
      if (kind === 'electrolytic') {
        const big = (part.model?.capacitance ?? 0) >= 470e-6;
        const r = big ? 5 : 2.5, h = big ? 16 : 11;
        const mat = new THREE.MeshStandardMaterial({ color: 0x1b2f6b, roughness: 0.4, metalness: 0.2 });
        ud.bodyMats.push(mat);
        const body = cyl(r, h, mat);
        body.position.set(cx, 1 + h / 2, 0);
        const stripe = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.05, r + 0.05, h * 0.96, 24, 1, true, Math.PI * 0.35, Math.PI * 0.45), new THREE.MeshStandardMaterial({ color: 0xd9d9d9 }));
        stripe.position.copy(body.position);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, 0.2, 24), new THREE.MeshStandardMaterial({ color: 0xb8b8b8, metalness: 0.8, roughness: 0.3 }));
        top.position.set(cx, 1 + h + 0.05, 0);
        g.add(body, stripe, top);
        g.add(leadVertical(0, 0, -1.5, 1), leadVertical(pitch, 0, -1.5, 1));
      } else if (kind === 'buzzer') {
        const mat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 });
        ud.bodyMats.push(mat);
        const body = cyl(6, 9, mat);
        body.position.set(cx, 5.5, 0);
        const hole = cyl(1, 0.2, new THREE.MeshBasicMaterial({ color: 0x000000 }));
        hole.position.set(cx, 10.05, 0);
        g.add(body, hole);
        g.add(leadVertical(0, 0, -1.5, 1), leadVertical(pitch, 0, -1.5, 1));
      } else if (kind === 'ldr') {
        const mat = new THREE.MeshStandardMaterial({ color: 0xc9772b, roughness: 0.5 });
        ud.bodyMats.push(mat);
        const disc = cyl(2.5, 1.8, mat);
        disc.rotation.x = Math.PI / 2;
        disc.position.set(cx, 7, 0);
        const zig = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.18, 4, 12, Math.PI * 1.6), new THREE.MeshStandardMaterial({ color: 0x8a2a10 }));
        zig.position.set(cx, 7, 0.95);
        g.add(disc, zig);
        g.add(leadVertical(0, 0, -1.5, 5), leadVertical(pitch, 0, -1.5, 5));
        g.add(leadBetween(new THREE.Vector3(0, 5, 0), new THREE.Vector3(cx - 1, 6, 0)), leadBetween(new THREE.Vector3(pitch, 5, 0), new THREE.Vector3(cx + 1, 6, 0)));
      } else if (kind === 'ntc') {
        const mat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 });
        ud.bodyMats.push(mat);
        const bead = new THREE.Mesh(new THREE.SphereGeometry(1.6, 16, 12), mat);
        bead.position.set(cx, 7, 0);
        g.add(bead);
        g.add(leadVertical(0, 0, -1.5, 5), leadVertical(pitch, 0, -1.5, 5));
        g.add(leadBetween(new THREE.Vector3(0, 5, 0), new THREE.Vector3(cx, 6.2, 0)), leadBetween(new THREE.Vector3(pitch, 5, 0), new THREE.Vector3(cx, 6.2, 0)));
      } else { // cerámico de disco
        const mat = new THREE.MeshStandardMaterial({ color: 0xe0a33a, roughness: 0.6 });
        ud.bodyMats.push(mat);
        const disc = cyl(Math.max(pitch / 2 + 0.6, 2.2), 1.6, mat);
        disc.rotation.x = Math.PI / 2;
        disc.position.set(cx, 5.5, 0);
        g.add(disc);
        g.add(leadVertical(0, 0, -1.5, 4), leadVertical(pitch, 0, -1.5, 4));
      }
      break;
    }
    case 'to220': {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.7 });
      ud.bodyMats.push(mat);
      const body = new THREE.Mesh(new THREE.BoxGeometry(10, 9, 4.5), mat);
      body.position.set(P, 10.5, 0);
      body.castShadow = true;
      const tab = new THREE.Mesh(new THREE.BoxGeometry(10, 6.5, 1.3), new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 0.9, roughness: 0.3 }));
      tab.position.set(P, 18.2, -1.6);
      const hole = cyl(1.8, 1.5, new THREE.MeshBasicMaterial({ color: 0x222222 }));
      hole.rotation.x = Math.PI / 2;
      hole.position.set(P, 18.6, -1.6);
      g.add(body, tab, hole);
      if (params.label) {
        const lb = makeLabel(params.label, 8, { fg: '#e0e0e0', font: 'bold 34px system-ui' });
        lb.rotation.set(0, 0, 0);
        lb.position.set(P, 11, 2.27);
        g.add(lb);
      }
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 6));
      break;
    }
    case 'led_rgb5mm': {
      const mat = new THREE.MeshPhysicalMaterial({ color: 0xf2f2f2, emissive: 0x000000, emissiveIntensity: 1, roughness: 0.3, transmission: 0.3, transparent: true, opacity: 0.85 });
      ud.bodyMats.push(mat);
      ud.rgb = mat;
      const base = 5, r = 2.5, hgt = 5.5, cx = 1.5 * P;
      const bodyC = new THREE.Mesh(new THREE.CylinderGeometry(r, r, hgt, 24), mat);
      bodyC.position.set(cx, base + 1 + hgt / 2, 0);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat);
      dome.position.set(cx, base + 1 + hgt, 0);
      const flange = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.3, r + 0.3, 1, 24), mat);
      flange.position.set(cx, base + 0.5, 0);
      g.add(bodyC, dome, flange);
      pinPos.forEach((p, i) => g.add(leadVertical(p.x, p.z, -1.5, base + (i === 1 ? 0.6 : 0))));
      const glow = new THREE.PointLight(0xffffff, 0, 40, 2);
      glow.position.set(cx, base + hgt, 0);
      g.add(glow);
      ud.glow = glow;
      break;
    }
    case 'seg7': {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 });
      ud.bodyMats.push(mat);
      const w = 12.5, d = 19, cx = 2 * P, cz = 3 * P;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, 8, d), mat);
      body.position.set(cx, 5, cz);
      body.castShadow = true;
      g.add(body);
      // segmentos: posición en el frontal (x, z) y orientación
      const L = 5.2, T = 1.1, top = 9.02;
      const segDefs = {
        a: [0, -6, true], d: [0, 6, true], g: [0, 0, true],
        f: [-3.2, -3, false], b: [3.2, -3, false], e: [-3.2, 3, false], c: [3.2, 3, false],
      };
      const color = new THREE.Color(params.color || '#ff2020');
      ud.segs = {};
      for (const [name, [x, z, horiz]] of Object.entries(segDefs)) {
        const sm = new THREE.MeshStandardMaterial({ color: 0x3a1010, emissive: color, emissiveIntensity: 0 });
        const seg = new THREE.Mesh(new THREE.BoxGeometry(horiz ? L : T, 0.2, horiz ? T : L), sm);
        seg.position.set(cx + x - z * 0.08, top, cz + z);
        g.add(seg);
        ud.segs[name] = sm;
      }
      const dpm = new THREE.MeshStandardMaterial({ color: 0x3a1010, emissive: color, emissiveIntensity: 0 });
      const dp = cyl(0.65, 0.2, dpm);
      dp.position.set(cx + 4.8, top, cz + 6.6);
      g.add(dp);
      ud.segs.dp = dpm;
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 1));
      break;
    }
    case 'amoled175':
      buildAmoled175(g, part, ud);
      break;
    case 'inline':
    default: {
      const n = pins.length || 1;
      const bd = part.model?.board;
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(bd?.color || params.pcbColor || '#2a3f8f'), roughness: 0.6 });
      ud.bodyMats.push(mat);
      const w = bd ? Math.max(bd.w, n * P + 1) : Math.max(n * P + 3, 12), d = bd ? bd.d : 16;
      const pcb = new THREE.Mesh(new THREE.BoxGeometry(w, 1.6, d), mat);
      pcb.position.set((n - 1) * P / 2, 9, -d / 2 + 2);
      // forma del módulo: cajas y cilindros sobre la placa (x desde el centro de los pines, z hacia atrás)
      for (const it of part.model?.decor || []) {
        const dm = new THREE.MeshStandardMaterial({ color: new THREE.Color(it.color || '#888'), metalness: it.metal ? 0.75 : 0.05, roughness: it.metal ? 0.3 : 0.6 });
        const h = it.box ? it.box[1] : it.cyl[1];
        const m = new THREE.Mesh(it.box ? new THREE.BoxGeometry(...it.box) : new THREE.CylinderGeometry(it.cyl[0], it.cyl[0], it.cyl[1], 24), dm);
        m.position.set((n - 1) * P / 2 + it.at[0], 9.8 + h / 2 + (it.at[1] || 0), 2 - it.at[2]);
        if (it.cyl && it.axis) {   // cilindro tumbado (pilas, condensadores en horizontal)
          if (it.axis === 'z') m.rotation.x = Math.PI / 2; else m.rotation.z = Math.PI / 2;
          m.position.y = 9.8 + it.cyl[0] + (it.at[1] || 0);
        }
        m.castShadow = true;
        g.add(m);
      }
      pcb.castShadow = true;
      g.add(pcb);
      const hdr = new THREE.Mesh(new THREE.BoxGeometry(n * P, 2.5, P), new THREE.MeshStandardMaterial({ color: 0x111111 }));
      hdr.position.set((n - 1) * P / 2, 6.95, 0);
      g.add(hdr);
      const lb = makeLabel(params.label || part.name.slice(0, 16), Math.min(w - 2, 22), { fg: '#ffffff', font: 'bold 34px system-ui' });
      lb.position.set((n - 1) * P / 2, 9.85 + (bd ? 0.05 : 0), bd ? -5 : -d / 2);
      g.add(lb);
      part.pins.forEach((pin, i) => {
        const pl = makeLabel(String(pin.id).slice(0, 5), 3.4, { fg: '#fff', w: 96, h: 64, font: 'bold 34px system-ui' });
        pl.position.set(i * P, 9.86, -1.2);
        g.add(pl);
      });
      for (const p of pinPos) g.add(leadVertical(p.x, p.z, -1.5, 8.2));
      // Servo: cuerpo azul y brazo que gira con el ángulo
      const beh = part.model?.type === 'module' ? part.model.behavior : null;
      if (beh === 'servo') {
        const sm = new THREE.MeshStandardMaterial({ color: 0x1f5fbf, roughness: 0.5 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(12, 11, 22.5), sm);
        body.position.set((n - 1) * P / 2, 9.8 + 5.5, -d / 2 + 2);
        body.castShadow = true;
        g.add(body);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 2, 20), new THREE.MeshStandardMaterial({ color: 0xffffff }));
        const horn = new THREE.Group();
        horn.position.set((n - 1) * P / 2, 9.8 + 11 + 1, -d / 2 + 2 - 5.5);
        shaft.position.y = 0;
        horn.add(shaft);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.2, 16), new THREE.MeshStandardMaterial({ color: 0xf5f5f5 }));
        arm.position.set(0, 1.2, -6);
        horn.add(arm);
        g.add(horn);
        ud.horn = horn;
      }
      // Motor paso a paso: cuerpo plateado y una aguja que marca el giro del eje
      if (beh === 'stepper') {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 19, 32), new THREE.MeshStandardMaterial({ color: 0xb0b4bb, metalness: 0.6, roughness: 0.35 }));
        body.position.set((n - 1) * P / 2, 9.8 + 9.5, -d / 2 - 14);
        body.castShadow = true;
        g.add(body);
        const shaft = new THREE.Group();
        shaft.position.set((n - 1) * P / 2, 9.8 + 19 + 0.5, -d / 2 - 14 + 8);
        const axle = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 6, 16), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.7 }));
        axle.position.y = 3;
        shaft.add(axle);
        const needle = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1, 12), new THREE.MeshStandardMaterial({ color: 0xff5252 }));
        needle.position.set(0, 6.2, -5);
        shaft.add(needle);
        g.add(shaft);
        ud.shaft = shaft;
      }
      // Pantallas I2C: placa, marco y una textura que se repinta con el contenido
      if (beh === 'oled' || beh === 'lcd') {
        const m = part.model;
        const lcd = beh === 'lcd';
        const big = lcd && (m.rows || 2) > 2;
        const [bw, bd] = lcd ? (big ? [98, 60] : [80, 36]) : m.h === 32 ? [38, 12] : [27, 27];
        const [vw, vh] = lcd ? (big ? [77, 26] : [64, 15]) : m.h === 32 ? [22.4, 5.6] : [22, 11];
        const cx = (n - 1) * P / 2, cz = -d / 2 - bd / 2 + 4;
        const board = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.6, bd), new THREE.MeshStandardMaterial({ color: lcd ? 0x1f7a3a : 0x1a3c8f, roughness: 0.6 }));
        board.position.set(cx, 11.6, cz);
        board.castShadow = true;
        g.add(board);
        const fh = lcd ? 7 : 1.4;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(vw + (lcd ? 7 : 3), fh, vh + (lcd ? 9 : 4)), new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.4 }));
        frame.position.set(cx, 12.4 + fh / 2, cz);
        g.add(frame);
        const cols = m.cols || 16, rows = m.rows || 2;
        const canvas = document.createElement('canvas');
        if (lcd) { canvas.width = (cols * 6 + 1) * 6; canvas.height = (rows * 9 + 1) * 6; }
        else { canvas.width = 256; canvas.height = (m.h || 64) * 2; }
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(vw, vh), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
        scr.rotation.x = -Math.PI / 2;
        scr.position.set(cx, 12.45 + fh, cz);
        g.add(scr);
        ud.screen = { kind: lcd ? 'lcd' : 'ssd1306', ctx: canvas.getContext('2d'), tex, key: '', opt: { h: m.h || 64, cols, rows } };
        drawI2CDisplay(ud.screen.ctx, ud.screen.kind, new Uint8Array(I2C.SLOT), { ...ud.screen.opt, powered: false });
      }
      // Pantallas SPI / en paralelo (src/dispdev.js): placa, marco y textura con el contenido.
      // La parte de arriba de la imagen queda al fondo (lejos de los pines).
      const SCREEN_KIND = { tft: 'tft', epd: 'epd', nokia5110: 'pcd8544', oledspi: 'ssd1306', oled1106: 'sh1106', lcdpar: 'lcd' };
      if (part.model?.screen && SCREEN_KIND[beh]) {
        const m = part.model, sc = m.screen;
        const cx = (n - 1) * P / 2, cz = -d / 2 - sc.d / 2 + 4;
        const board = new THREE.Mesh(new THREE.BoxGeometry(sc.w, 1.6, sc.d), new THREE.MeshStandardMaterial({ color: new THREE.Color(sc.pcb || '#1a3c8f'), roughness: 0.6 }));
        board.position.set(cx, 11.6, cz);
        board.castShadow = true;
        g.add(board);
        const fh = sc.lcd ? 7 : sc.paper ? 1.2 : 1.6;
        const mx = sc.lcd ? 7 : sc.oled ? 3 : 2, mz = sc.lcd ? 9 : sc.oled ? 4 : 6;
        const frame = new THREE.Mesh(new THREE.BoxGeometry(sc.vw + mx, fh, sc.vh + mz), new THREE.MeshStandardMaterial({ color: sc.paper ? 0xd8d8d0 : 0x0b0b0b, roughness: 0.4 }));
        frame.position.set(cx, 12.4 + fh / 2, cz + (sc.oz || 0));
        g.add(frame);
        const canvas = document.createElement('canvas');
        const cols = m.cols || 16, rows = m.rows || 2;
        if (sc.lcd) { canvas.width = (cols * 6 + 1) * 6; canvas.height = (rows * 9 + 1) * 6; }
        else [canvas.width, canvas.height] = sc.px;
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.LinearFilter;
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(sc.vw, sc.vh), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
        scr.rotation.x = -Math.PI / 2;
        scr.position.set(cx, 12.45 + fh, cz + (sc.oz || 0));
        if (m.touch) scr.userData.touchScreen = true;
        g.add(scr);
        ud.screen = { kind: SCREEN_KIND[beh], ctx: canvas.getContext('2d'), tex, key: '', model: m.variant || 1, opt: { h: m.h || 64, cols, rows } };
        paintScreen(ud.screen, null, false);
      }
      // Displays de LED: TM1637 (4 dígitos) y matriz 8×8 MAX7219
      if (beh === 'tm1637' || beh === 'max7219') {
        const mx = beh === 'max7219';
        const nch = mx ? part.model.count || 1 : 1;
        const cx = (n - 1) * P / 2;
        const [bw, bd] = mx ? [32 * nch, 32] : [42, 24];
        const cz = -d / 2 - bd / 2 + 2;
        const board = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.6, bd), new THREE.MeshStandardMaterial({ color: mx ? 0x1d5c2e : 0x1a3c8f, roughness: 0.6 }));
        board.position.set(cx, 11.6, cz);
        g.add(board);
        const fh = mx ? 6 : 7;
        const [vw, vh] = mx ? [32 * nch, 32] : [38, 13];
        const frame = new THREE.Mesh(new THREE.BoxGeometry(vw, fh, vh), new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.5 }));
        frame.position.set(cx, 12.4 + fh / 2, cz);
        g.add(frame);
        const canvas = document.createElement('canvas');
        canvas.width = mx ? 256 * nch : 384; canvas.height = mx ? 256 : 128;
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const scr = new THREE.Mesh(new THREE.PlaneGeometry(vw - 1, vh - 1), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
        scr.rotation.x = -Math.PI / 2;
        scr.position.set(cx, 12.45 + fh, cz);
        g.add(scr);
        ud.screen = { kind: beh, ctx: canvas.getContext('2d'), tex, key: '', n: nch };
        if (mx) drawMAX7219Chain(ud.screen.ctx, null, nch, false); else drawTM1637(ud.screen.ctx, null, false);
      }
      // Ventilador: marco y aspas que giran; bomba: cuerpo y tubo de salida
      if (beh === 'dcmotor' && part.model.look === 'fan') {
        const L = part.model.size || 40, cx = (n - 1) * P / 2, cz = -d / 2 - L / 2 - 2;
        const fm = new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.6 });
        const frame = new THREE.Mesh(new THREE.BoxGeometry(L, 10, L), fm);
        frame.position.set(cx, 15, cz);
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(L * 0.46, L * 0.46, 10.4, 40), new THREE.MeshStandardMaterial({ color: 0x0a0a0a }));
        hole.position.copy(frame.position);
        g.add(frame, hole);
        const blades = new THREE.Group();
        blades.position.set(cx, 20.4, cz);
        const bm = new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.4 });
        blades.add(new THREE.Mesh(new THREE.CylinderGeometry(L * 0.16, L * 0.16, 1.2, 24), bm));
        for (let k = 0; k < 7; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(L * 0.3, 0.6, L * 0.12), bm); b.position.set(Math.cos((k / 7) * Math.PI * 2) * L * 0.27, 0, Math.sin((k / 7) * Math.PI * 2) * L * 0.27); b.rotation.y = -(k / 7) * Math.PI * 2; b.rotation.x = 0.35; blades.add(b); }
        g.add(blades);
        ud.fanBlades = blades;
      } else if (beh === 'dcmotor' && part.model.look === 'pump') {
        const cx = (n - 1) * P / 2, cz = -d / 2 - 14;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 30, 28), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.5 }));
        body.position.set(cx, 25, cz);
        const out = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 14, 16), new THREE.MeshStandardMaterial({ color: 0x1b1b1b }));
        out.rotation.z = Math.PI / 2; out.position.set(cx + 16, 33, cz);
        g.add(body, out);
      } else
      // Motor DC: cuerpo y un eje con una aleta que gira a la velocidad simulada (a escala)
      if (beh === 'dcmotor') {
        const cx = (n - 1) * P / 2;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 25, 24), new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.7, roughness: 0.35 }));
        body.rotation.z = Math.PI / 2;
        body.position.set(cx, 20, -d / 2 - 12);
        g.add(body);
        const shaft = new THREE.Group();
        shaft.position.set(cx - 15, 20, -d / 2 - 12);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 16, 3), new THREE.MeshStandardMaterial({ color: 0xffcc00 }));
        shaft.add(fin);
        g.add(shaft);
        ud.motorShaft = shaft;
      }
      // Emisor IR: LED de 5 mm que «se ve» violeta al emitir (como por la cámara del móvil)
      if (beh === 'irtx') {
        const cx = (n - 1) * P / 2;
        const mat = new THREE.MeshStandardMaterial({ color: 0x8fa3c8, transparent: true, opacity: 0.85, roughness: 0.2, emissive: 0xb04dff, emissiveIntensity: 0 });
        const led = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 6, 20), mat);
        led.rotation.x = Math.PI / 2;
        led.position.set(cx, 12.5, -d / 2 - 6);
        const dome = new THREE.Mesh(new THREE.SphereGeometry(2.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat);
        dome.rotation.x = -Math.PI / 2;
        dome.position.set(cx, 12.5, -d / 2 - 9);
        g.add(led, dome);
        ud.irLed = mat;
      }
      // NEMA 17: cuerpo de 42 mm con el eje y una marca que gira
      if (beh === 'nema17') {
        const cx = (n - 1) * P / 2, cz = -d / 2 - 24;
        const body = new THREE.Mesh(new THREE.BoxGeometry(42.3, 40, 42.3), new THREE.MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.5, roughness: 0.45 }));
        body.position.set(cx, 9.8 + 20, cz);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(42.4, 8, 42.4), new THREE.MeshStandardMaterial({ color: 0xa8adb3, metalness: 0.7, roughness: 0.3 }));
        cap.position.set(cx, 9.8 + 36, cz);
        g.add(body, cap);
        const shaft = new THREE.Group();
        shaft.position.set(cx, 9.8 + 40, cz);
        const axle = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 22, 16), new THREE.MeshStandardMaterial({ color: 0xd8dde3, metalness: 0.8 }));
        axle.position.y = 11;
        const flag = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 14), new THREE.MeshStandardMaterial({ color: 0xff5252 }));
        flag.position.set(0, 20, -6);
        shaft.add(axle, flag);
        g.add(shaft);
        ud.shaft = shaft;
      }
      // ESC + motor brushless: el motor (campana) gira con el acelerador
      if (beh === 'esc') {
        const cx = (n - 1) * P / 2, cz = -d / 2 - 52;
        const base = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 6, 32), new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.6 }));
        base.position.set(cx, 12.8, cz);
        const bell = new THREE.Group();
        bell.position.set(cx, 16, cz);
        const bm = new THREE.MeshStandardMaterial({ color: 0xc62828, metalness: 0.6, roughness: 0.3 });
        bell.add(new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 18, 32), bm));
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(3, 18.4, 3), new THREE.MeshStandardMaterial({ color: 0xffffff }));
        stripe.position.set(0, 0, 13);
        bell.children[0].position.y = 9; stripe.position.y = 9;
        bell.add(stripe);
        g.add(base, bell);
        ud.bell = bell;
      }
      // Solenoide: cuerpo y vástago que entra al activarse
      if (beh === 'solenoid') {
        const cx = (n - 1) * P / 2, cz = -d / 2 - 12;
        const body = new THREE.Mesh(new THREE.BoxGeometry(20, 16, 30), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.35 }));
        body.position.set(cx, 9.8 + 8, cz);
        g.add(body);
        const plunger = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 22, 16), new THREE.MeshStandardMaterial({ color: 0xd8dde3, metalness: 0.8 }));
        plunger.rotation.x = Math.PI / 2;
        plunger.position.set(cx, 9.8 + 8, cz - 20);
        g.add(plunger);
        ud.plunger = plunger; ud.plungerZ = cz - 20;
      }
      // WS2812B: barra, anillo o tira con un material emisivo por LED
      if (beh === 'ws2812') {
        const m = part.model, cnt = m.count || 8, cx = (n - 1) * P / 2;
        const pcbM = new THREE.MeshStandardMaterial({ color: m.layout === 'strip' ? 0xf2f2f2 : 0x111111, roughness: 0.6 });
        const pos = [];
        if (m.layout === 'ring') {
          const R = 18;
          const ring = new THREE.Mesh(new THREE.CylinderGeometry(R + 4, R + 4, 1.6, 48), pcbM);
          const hole = new THREE.Mesh(new THREE.CylinderGeometry(R - 4, R - 4, 1.8, 48), new THREE.MeshStandardMaterial({ color: 0x2a2018 }));
          ring.position.set(cx, 11.6, -d / 2 - R - 2);
          hole.position.copy(ring.position);
          g.add(ring, hole);
          for (let i = 0; i < cnt; i++) { const a = (i / cnt) * Math.PI * 2; pos.push([cx + Math.sin(a) * R, ring.position.z - Math.cos(a) * R]); }
        } else {
          const pitch = m.layout === 'strip' ? 6 : cnt === 1 ? 0 : 6.4, L = Math.max(10, pitch * cnt + 4);
          const bar = new THREE.Mesh(new THREE.BoxGeometry(L, 1.6, 10), pcbM);
          bar.position.set(cx + (m.layout === 'strip' ? L / 2 - 6 : 0), 11.6, -d / 2 - 6);
          g.add(bar);
          for (let i = 0; i < cnt; i++) pos.push([bar.position.x - (pitch * (cnt - 1)) / 2 + i * pitch, bar.position.z]);
        }
        ud.pix = pos.map(([x, z]) => {
          const lm = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: new THREE.Color(0, 0, 0), emissiveIntensity: 1.6, roughness: 0.3, toneMapped: false });
          const led = new THREE.Mesh(new THREE.BoxGeometry(5, 1.6, 5), lm);
          led.position.set(x, 13.2, z);
          g.add(led);
          return lm;
        });
      }
      // LED indicador de los módulos (detección, relé activado...)
      if (beh && BEHAVIORS[beh]?.indicator) {
        const lm = new THREE.MeshStandardMaterial({ color: 0x401010, emissive: new THREE.Color(beh === 'relay' ? '#ff3030' : '#30ff60'), emissiveIntensity: 0 });
        const led = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1), lm);
        led.position.set((n - 1) * P + 1, 10.2, -d / 2 + 4);
        g.add(led);
        ud.ind = lm;
        if (beh === 'relay') {
          const rb = new THREE.Mesh(new THREE.BoxGeometry(Math.min(15, w - 4), 15, 10), new THREE.MeshStandardMaterial({ color: 0x1e4fd0, roughness: 0.4 }));
          rb.position.set((n - 1) * P / 2 - 1, 9.8 + 7.5, -d / 2 + 0.5);
          rb.castShadow = true;
          g.add(rb);
        }
      }
      if (part.model?.type === 'spdt') {
        const lever = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3, 1.6), new THREE.MeshStandardMaterial({ color: 0xeeeeee }));
        ud.leverX = (n - 1) * P / 2;
        lever.position.set(ud.leverX, 11.2, -d / 2 + 2);
        g.add(lever);
        ud.lever = lever;
      }
      break;
    }
  }
  g.userData = ud;
  attachKicad(g, part, params, pinPos);
  return g;
}

// Aplica el estado de simulación a la malla
export function applyVisualState(group, part, st) {
  const ud = group.userData;
  if (st.burned) {
    for (const m of ud.bodyMats) {
      m.color?.set(0x2a1a10);
      if (m.emissive) m.emissiveIntensity = 0;
    }
    if (ud.glow) ud.glow.intensity = 0;
    return;
  }
  if (part.model?.type === 'led' && ud.bodyMats[0]) {
    const ifNom = 0.02; // brillo pleno a 20 mA
    const b = Math.max(0, Math.min(1.6, (st.current || 0) / ifNom));
    ud.bodyMats[0].emissiveIntensity = b * 4;
    if (ud.glow) ud.glow.intensity = b * 1500;
  }
  if (part.model?.type === 'leds') {
    const ds = part.model.diodes || [];
    const I = st.junctions || [];
    if (ud.segs) {
      ds.forEach((d, i) => { const sm = ud.segs[d.seg]; if (sm) sm.emissiveIntensity = Math.min(1.6, (I[i] || 0) / 0.015) * 3; });
    } else if (ud.rgb) {
      const c = new THREE.Color(0, 0, 0);
      let tot = 0;
      ds.forEach((d, i) => { const b = Math.min(1.5, (I[i] || 0) / 0.02); tot += b; c.add(new THREE.Color(d.color || '#ffffff').multiplyScalar(b)); });
      ud.rgb.emissive.copy(c);
      ud.rgb.emissiveIntensity = 2.5;
      if (ud.glow) { ud.glow.color.copy(tot ? c.clone().multiplyScalar(1 / tot) : c); ud.glow.intensity = Math.min(tot, 1.6) * 1500; }
    } else if (ud.bodyMats[0]?.emissive) {
      ud.bodyMats[0].emissiveIntensity = Math.min(1.6, Math.max(0, ...I, 0) / 0.02) * 2;
    }
  }
  if (ud.cap) ud.cap.position.y = st.pressed ? 4.2 : 4.8;
  if (ud.lever) ud.lever.position.x = ud.leverX + (st.state ? 1.2 : -1.2);
  if (ud.knob) ud.knob.rotation.y = -(st.position ?? 0.5) * Math.PI * 1.5 + Math.PI * 0.75;
  if (ud.horn) ud.horn.rotation.y = ((st.module?.angle ?? 90) - 90) * Math.PI / 180;
  if (ud.ind) ud.ind.emissiveIntensity = st.module?.on ? 3 : 0;
  if (ud.shaft) ud.shaft.rotation.y = -((st.module?.angle ?? 0) * Math.PI) / 180;
  // a escala: el giro real (miles de rpm) se vería quieto; aquí va 60 veces más lento
  if (ud.motorShaft) ud.motorShaft.rotation.x = ((st.module?.angle ?? 0) * Math.PI) / 180;
  if (ud.irLed) ud.irLed.emissiveIntensity = (st.module?.flash || 0) > 0 ? 2 : 0;
  if (ud.fanBlades) ud.fanBlades.rotation.y = -((st.module?.angle ?? 0) * Math.PI) / 180;
  if (ud.bell) ud.bell.rotation.y = -((st.module?.angle ?? 0) * Math.PI) / 180;
  if (ud.plunger) ud.plunger.position.z = ud.plungerZ + (st.module?.on ? 7 : 0);
  if (ud.pix) {
    const px = (st.module?.vcc ?? 0) >= 3.5 ? st.module?.pix : null;
    ud.pix.forEach((lm, i) => {
      if (!px || i * 3 + 2 >= px.length) { lm.emissive.setRGB(0, 0, 0); return; }
      // bytes en orden GRB; un poco de curva para que los valores bajos se vean
      const f = (v) => Math.pow(v / 255, 0.6);
      lm.emissive.setRGB(f(px[i * 3 + 1]), f(px[i * 3]), f(px[i * 3 + 2]));
    });
  }
  if (ud.screen && (ud.screen.kind === 'tm1637' || ud.screen.kind === 'max7219')) {
    const sc = ud.screen, mod = st.module || {};
    const powered = (mod.vcc ?? 0) >= (sc.kind === 'max7219' ? 4 : 2.5);
    const buf = sc.kind === 'max7219' ? mod.disp?.buf : null;
    const key = `${powered}|${(mod.dev || []).join(',')}|${buf ? slotGen(buf) : ''}`;
    if (key !== sc.key) {
      sc.key = key;
      if (sc.kind === 'max7219' && buf) drawMAX7219Chain(sc.ctx, buf, sc.n, powered);
      else (sc.kind === 'max7219' ? drawMAX7219 : drawTM1637)(sc.ctx, mod.dev, powered);
      sc.tex.needsUpdate = true;
    }
  } else if (ud.screen && (ud.screen.kind === 'tft' || ud.screen.kind === 'epd' || ud.screen.kind === 'pcd8544')) {
    const sc = ud.screen, mod = st.module || {};
    const powered = (mod.vcc ?? 0) >= 2.7;
    const disp = mod.disp;
    const src = disp?.fb || disp?.buf;
    const key = `${powered}|${src ? (disp.fb ? fbGen(src) : slotGen(src)) : 'x'}|${(mod.bl ?? 1).toFixed(2)}`;
    if (key !== sc.key) {
      sc.key = key;
      paintScreen(sc, disp, powered, mod.bl);
      sc.tex.needsUpdate = true;
    }
  } else if (ud.screen) {
    const sc = ud.screen, mod = st.module || {};
    const powered = (mod.vcc ?? 0) >= (sc.kind === 'lcd' ? 2.5 : 1.65);
    const disp = mod.disp;
    // el LCD repinta cada medio segundo por el parpadeo del cursor
    const key = `${powered}|${disp ? slotGen(disp.buf) : 'x'}|${disp ? 1 : 0}|${sc.kind === 'lcd' ? Math.floor(performance.now() / 500) : 0}`;
    if (key !== sc.key) {
      sc.key = key;
      drawI2CDisplay(sc.ctx, sc.kind, disp ? disp.buf : new Uint8Array(I2C.SLOT), { ...sc.opt, powered, uninit: !disp, bl: mod.bl, contrast: mod.contrast });
      sc.tex.needsUpdate = true;
    }
  }
}

// Pinta una pantalla SPI con lo que haya en su memoria (o apagada / sin datos)
function paintScreen(sc, disp, powered, bl = 1) {
  if (sc.kind === 'tft') drawTFT(sc.ctx, disp?.fb || null, sc.model, { powered, bl });
  else if (sc.kind === 'epd') drawEPD(sc.ctx, disp?.fb || null, sc.model);
  else if (sc.kind === 'pcd8544') drawPCD8544(sc.ctx, disp?.buf || null, { powered, bl: bl > 0.3 });
  else drawI2CDisplay(sc.ctx, sc.kind, new Uint8Array(I2C.SLOT), { ...sc.opt, powered: false });
}
