// Cubo de vistas (como el de Bambu Studio / Fusion): gira con la cámara y al hacer clic en una
// cara, arista o esquina lleva la cámara a esa vista. Incluye ejes X/Y/Z y botón de inicio.
// Convención de ejes mostrada: X = derecha, Y = fondo, Z = arriba (en la escena, Z es -z y arriba es +y).
import * as THREE from 'three';

const FACES = [
  // dirección (en coordenadas de escena) y texto
  { dir: [1, 0, 0], text: 'Derecha' },
  { dir: [-1, 0, 0], text: 'Izquierda' },
  { dir: [0, 1, 0], text: 'Superior' },
  { dir: [0, -1, 0], text: 'Inferior' },
  { dir: [0, 0, 1], text: 'Frontal' },
  { dir: [0, 0, -1], text: 'Trasera' },
];

function faceTexture(text, hover = false) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = hover ? '#2f7fb8' : '#3a3f4a';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#8a93a6'; g.lineWidth = 4; g.strokeRect(2, 2, 124, 124);
  g.fillStyle = "#ffffff"; g.font = "bold 26px system-ui"; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function axisLabel(text, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = color; g.font = 'bold 44px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(0.45, 0.45, 1);
  return s;
}

export function createViewCube({ container, camera, controls, home }) {
  const SIZE = 130;
  const wrap = document.createElement('div');
  wrap.id = 'viewcube';
  container.appendChild(wrap);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(SIZE, SIZE);
  wrap.appendChild(renderer.domElement);
  const homeBtn = document.createElement('button');
  homeBtn.id = 'viewHome'; homeBtn.title = 'Vista inicial'; homeBtn.textContent = '⌂';
  wrap.appendChild(homeBtn);

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  scene.add(new THREE.AmbientLight(0xffffff, 2.5));

  // Cubo con una textura por cara (orden de BoxGeometry: +x, -x, +y, -y, +z, -z)
  const mats = FACES.map((f) => new THREE.MeshBasicMaterial({ map: faceTexture(f.text) }));
  const cube = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), mats);
  scene.add(cube);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0xaab2c5 }));
  cube.add(edges);
  // resaltado de arista/esquina bajo el ratón
  const hl = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.85, depthTest: false }));
  hl.visible = false;
  scene.add(hl);

  // Ejes desde la esquina inferior-izquierda-frontal
  const origin = new THREE.Vector3(-0.85, -0.85, 0.85);
  for (const [dir, color, name] of [[[1, 0, 0], 0xe53935, 'X'], [[0, 0, -1], 0x43a047, 'Y'], [[0, 1, 0], 0x1e88e5, 'Z']]) {
    const d = new THREE.Vector3(...dir);
    const arrow = new THREE.ArrowHelper(d, origin, 1.15, color, 0.22, 0.12);
    arrow.line.material.depthTest = false; arrow.cone.material.depthTest = false;
    arrow.renderOrder = 10;
    scene.add(arrow);
    const lb = axisLabel(name, `#${color.toString(16).padStart(6, '0')}`);
    lb.position.copy(origin).addScaledVector(d, 1.4);
    lb.renderOrder = 11;
    scene.add(lb);
  }

  // ---- interacción
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoverFace = -1;

  // A partir del punto de impacto (cubo de -0,7 a 0,7) decide cara, arista o esquina
  function directionAt(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, cam);
    const hit = ray.intersectObject(cube, false)[0];
    if (!hit) return null;
    const p = hit.point.clone().divideScalar(0.7); // -1..1
    const d = new THREE.Vector3(
      Math.abs(p.x) > 0.6 ? Math.sign(p.x) : 0,
      Math.abs(p.y) > 0.6 ? Math.sign(p.y) : 0,
      Math.abs(p.z) > 0.6 ? Math.sign(p.z) : 0,
    );
    return { dir: d, face: hit.face.materialIndex, point: hit.point };
  }

  renderer.domElement.addEventListener('pointermove', (ev) => {
    const a = directionAt(ev);
    const f = a ? a.face : -1;
    if (f !== hoverFace) {
      if (hoverFace >= 0) { mats[hoverFace].map = faceTexture(FACES[hoverFace].text); }
      hoverFace = f;
    }
    const nonZero = a ? [a.dir.x, a.dir.y, a.dir.z].filter(Boolean).length : 0;
    if (a && nonZero >= 2) {
      hl.visible = true;
      hl.position.copy(a.dir).multiplyScalar(0.7);
      if (hoverFace >= 0) mats[hoverFace].map = faceTexture(FACES[hoverFace].text);
    } else {
      hl.visible = false;
      if (hoverFace >= 0) mats[hoverFace].map = faceTexture(FACES[hoverFace].text, true);
    }
    renderer.domElement.style.cursor = a ? 'pointer' : 'default';
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    if (hoverFace >= 0) mats[hoverFace].map = faceTexture(FACES[hoverFace].text);
    hoverFace = -1; hl.visible = false;
  });
  renderer.domElement.addEventListener('click', (ev) => {
    const a = directionAt(ev);
    if (a && a.dir.lengthSq() > 0) animateTo(a.dir.clone().normalize());
  });
  homeBtn.addEventListener('click', () => home?.());

  // ---- animación de cámara alrededor del objetivo actual
  let anim = null;
  function animateTo(dir, dist = null) {
    const target = controls.target.clone();
    const from = camera.position.clone().sub(target);
    const r = dist ?? from.length();
    const to = dir.clone().multiplyScalar(r);
    // vistas superior/inferior exactas: apartarse un pelo para que OrbitControls conserve la orientación
    if (Math.abs(dir.y) > 0.999) to.add(new THREE.Vector3(0, 0, r * 0.0015));
    const qa = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), from.clone().normalize());
    const qb = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), to.clone().normalize());
    anim = { t: 0, qa, qb, ra: from.length(), rb: to.length(), target };
  }
  function step(dt) {
    if (!anim) return;
    anim.t = Math.min(1, anim.t + dt / 0.45);
    const k = anim.t < 0.5 ? 2 * anim.t * anim.t : 1 - (-2 * anim.t + 2) ** 2 / 2;
    const q = anim.qa.clone().slerp(anim.qb, k);
    const v = new THREE.Vector3(0, 0, 1).applyQuaternion(q).multiplyScalar(anim.ra + (anim.rb - anim.ra) * k);
    camera.position.copy(anim.target).add(v);
    camera.lookAt(anim.target);
    controls.update();
    if (anim.t >= 1) anim = null;
  }

  function render(dt = 0) {
    step(dt);
    const dir = camera.position.clone().sub(controls.target).normalize();
    cam.position.copy(dir.multiplyScalar(4.4));
    cam.up.copy(camera.up);
    cam.lookAt(0, 0, 0);
    renderer.render(scene, cam);
  }

  return { render, animateTo, get animating() { return !!anim; } };
}
