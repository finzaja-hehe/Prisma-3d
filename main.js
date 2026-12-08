import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const $ = id => document.getElementById(id);
const canvas = $('view');

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2b2f36);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
camera.position.set(5, 4, 7);

const grid = new THREE.GridHelper(20, 20, 0x666666, 0x444444);
scene.add(grid);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 0.9));

const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(5, 10, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 });
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
  new THREE.ShadowMaterial({ opacity: 0.25 })
);
ground.receiveShadow = true;
scene.add(ground);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- Controls ----------
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;

const tc = new TransformControls(camera, canvas);
tc.setSize(1.2);
scene.add(tc);
tc.addEventListener('dragging-changed', e => (orbit.enabled = !e.value));

let lastTc = 0;
tc.addEventListener('mouseDown', () => (lastTc = performance.now()));
tc.addEventListener('mouseUp', () => (lastTc = performance.now()));

const boxHelper = new THREE.BoxHelper(new THREE.Object3D(), 0xffcc00);
boxHelper.visible = false;
scene.add(boxHelper);

// ---------- State ----------
const objects = [];
let selected = null;
let curMode = 'translate';
let editMode = false;
let handles = [];
let activeHandle = null;

const tl = { time: 0, duration: 5, playing: false };
let recorder = null;

// ---------- Objek ----------
function makeGeometry(type) {
  switch (type) {
    case 'box': return new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
    case 'sphere': return new THREE.SphereGeometry(0.6, 16, 12);
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 2);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 16, 2);
    case 'torus': return new THREE.TorusGeometry(0.5, 0.2, 12, 24);
    case 'plane': return new THREE.PlaneGeometry(1.5, 1.5, 4, 4).rotateX(-Math.PI / 2);
  }
}

function addShape(type) {
  if (editMode) exitEdit();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x4c8dff, roughness: 0.5, metalness: 0.1,
    side: type === 'plane' ? THREE.DoubleSide : THREE.FrontSide
  });
  const m = new THREE.Mesh(makeGeometry(type), mat);
  m.position.set(0, type === 'plane' ? 0.01 : 0.5, 0);
  m.castShadow = m.receiveShadow = true;
  m.userData.keys = [];
  scene.add(m);
  objects.push(m);
  select(m);
}

function select(o) {
  selected = o;
  if (o) {
    tc.attach(o);
    boxHelper.setFromObject(o);
    boxHelper.visible = true;
    $('color').value = '#' + o.material.color.getHexString();
    $('rough').value = o.material.roughness;
    $('metal').value = o.material.metalness;
  } else {
    tc.detach();
    boxHelper.visible = false;
  }
  $('props').classList.toggle('hidden', !o);
}

function deleteSelected() {
  if (!selected) return;
  if (editMode) exitEdit();
  const o = selected;
  select(null);
  scene.remove(o);
  objects.splice(objects.indexOf(o), 1);
  o.geometry.dispose();
  o.material.dispose();
}

function duplicateSelected() {
  if (!selected) return;
  if (editMode) exitEdit();
  const c = new THREE.Mesh(selected.geometry.clone(), selected.material.clone());
  c.position.copy(selected.position).add(new THREE.Vector3(0.6, 0, 0));
  c.quaternion.copy(selected.quaternion);
  c.scale.copy(selected.scale);
  c.castShadow = c.receiveShadow = true;
  c.userData.keys = [];
  scene.add(c);
  objects.push(c);
  select(c);
}

// ---------- Pilih objek / titik (tap) ----------
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let down = null;

canvas.addEventListener('pointerdown', e => {
  down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
});
canvas.addEventListener('pointerup', e => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const dt = performance.now() - down.t;
  down = null;
  if (moved > 8 || dt > 400) return;
  if (performance.now() - lastTc < 250) return;
  pick(e);
});

function pick(e) {
  const r = canvas.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  if (editMode) {
    const hits = ray.intersectObjects(handles, false);
    if (hits.length) selectHandle(hits[0].object);
    return;
  }
  const hits = ray.intersectObjects(objects, false);
  select(hits.length ? hits[0].object : null);
}

// ---------- Mode transformasi ----------
document.querySelectorAll('.mode').forEach(b => {
  b.onclick = () => {
    if (editMode) return;
    curMode = b.dataset.mode;
    tc.setMode(curMode);
    document.querySelectorAll('.mode').forEach(x => x.classList.toggle('active', x === b));
  };
});

// ---------- Edit titik (vertex) ----------
const matHandle = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
const matHandleSel = new THREE.MeshBasicMaterial({ color: 0xffcc00, depthTest: false });

function enterEdit() {
  if (!selected) return alert('Pilih objek dulu');
  editMode = true;
  tc.detach();
  boxHelper.visible = false;
  tc.setMode('translate');

  const pos = selected.geometry.attributes.position;
  const groups = new Map();
  for (let i = 0; i < pos.count; i++) {
    const k = [pos.getX(i), pos.getY(i), pos.getZ(i)].map(v => v.toFixed(4)).join(',');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const avg = (selected.scale.x + selected.scale.y + selected.scale.z) / 3 || 1;
  const geo = new THREE.SphereGeometry(0.08 / avg, 8, 6);
  groups.forEach(idx => {
    const h = new THREE.Mesh(geo, matHandle);
    h.renderOrder = 999;
    h.position.set(pos.getX(idx[0]), pos.getY(idx[0]), pos.getZ(idx[0]));
    h.userData.idx = idx;
    selected.add(h);
    handles.push(h);
  });
  $('btnEdit').classList.add('active');
}

function exitEdit() {
  handles.forEach(h => selected.remove(h));
  handles = [];
  activeHandle = null;
  editMode = false;
  $('btnEdit').classList.remove('active');
  tc.setMode(curMode);
  select(selected);
}

function selectHandle(h) {
  handles.forEach(x => (x.material = matHandle));
  h.material = matHandleSel;
  activeHandle = h;
  tc.attach(h);
}

tc.addEventListener('objectChange', () => {
  if (!editMode || !activeHandle) return;
  const g = selected.geometry;
  const pos = g.attributes.position;
  activeHandle.userData.idx.forEach(i =>
    pos.setXYZ(i, activeHandle.position.x, activeHandle.position.y, activeHandle.position.z));
  pos.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
});

$('btnEdit').onclick = () => (editMode ? exitEdit() : enterEdit());

// ---------- Properti ----------
$('color').oninput = e => selected && selected.material.color.set(e.target.value);
$('rough').oninput = e => selected && (selected.material.roughness = +e.target.value);
$('metal').oninput = e => selected && (selected.material.metalness = +e.target.value);
$('btnDel').onclick = deleteSelected;
$('btnDup').onclick = duplicateSelected;

// ---------- Menu ----------
$('btnAdd').onclick = () => $('addMenu').classList.toggle('hidden');
$('btnMenu').onclick = () => $('sideMenu').classList.toggle('hidden');
document.querySelectorAll('[data-shape]').forEach(b => {
  b.onclick = () => { addShape(b.dataset.shape); $('addMenu').classList.add('hidden'); };
});

let snapOn = false;
$('btnSnap').onclick = () => {
  snapOn = !snapOn;
  tc.setTranslationSnap(snapOn ? 0.25 : null);
  tc.setRotationSnap(snapOn ? Math.PI / 12 : null);
  tc.setScaleSnap(snapOn ? 0.1 : null);
  $('btnSnap').textContent = 'Snap: ' + (snapOn ? 'Nyala' : 'Mati');
};

$('btnClear').onclick = () => {
  if (!confirm('Hapus semua objek?')) return;
  if (editMode) exitEdit();
  select(null);
  objects.forEach(o => { scene.remove(o); o.geometry.dispose(); o.material.dispose(); });
  objects.length = 0;
};

// ---------- Animasi ----------
function lerpKeys(o, t) {
  const k = o.userData.keys;
  if (!k || !k.length) return;
  let a = k[0], b = k[k.length - 1];
  if (t <= a.t) b = a;
  else if (t >= b.t) a = b;
  else {
    for (let i = 0; i < k.length - 1; i++) {
      if (t >= k[i].t && t <= k[i + 1].t) { a = k[i]; b = k[i + 1]; break; }
    }
  }
  const f = a === b || b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  o.position.set(...a.p).lerp(new THREE.Vector3(...b.p), f);
  o.scale.set(...a.s).lerp(new THREE.Vector3(...b.s), f);
  o.quaternion.set(...a.q).slerp(new THREE.Quaternion(...b.q), f);
}

function applyTime() {
  objects.forEach(o => lerpKeys(o, tl.time));
  $('slider').value = tl.time;
  $('tlabel').textContent = tl.time.toFixed(2) + 's';
}

$('btnKey').onclick = () => {
  if (!selected || editMode) return;
  const k = selected.userData.keys;
  const key = {
    t: tl.time,
    p: selected.position.toArray(),
    q: selected.quaternion.toArray(),
    s: selected.scale.toArray()
  };
  const i = k.findIndex(x => Math.abs(x.t - tl.time) < 0.05);
  if (i >= 0) k[i] = key; else k.push(key);
  k.sort((a, b) => a.t - b.t);
};

$('btnDelKey').onclick = () => {
  if (!selected) return;
  const k = selected.userData.keys;
  const i = k.findIndex(x => Math.abs(x.t - tl.time) < 0.05);
  if (i >= 0) k.splice(i, 1);
};

$('slider').oninput = e => { tl.time = +e.target.value; applyTime(); };
$('dur').onchange = e => {
  tl.duration = Math.max(1, +e.target.value || 5);
  $('slider').max = tl.duration;
};
$('btnPlay').onclick = () => {
  tl.playing = !tl.playing;
  $('btnPlay').textContent = tl.playing ? '❚❚' : '▶';
};

// ---------- Render & Export ----------
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function hideHelpers() {
  const v = [tc.visible, grid.visible, boxHelper.visible];
  tc.visible = grid.visible = boxHelper.visible = false;
  return () => { [tc.visible, grid.visible, boxHelper.visible] = v; };
}

$('btnPng').onclick = () => {
  const restore = hideHelpers();
  renderer.render(scene, camera);
  canvas.toBlob(b => download(b, 'render.png'));
  restore();
};

$('btnVideo').onclick = () => {
  if (recorder) return;
  if (editMode) exitEdit();
  const restore = hideHelpers();
  const stream = canvas.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => {
    download(new Blob(chunks, { type: 'video/webm' }), 'animasi.webm');
    restore();
    recorder = null;
  };
  recorder = rec;
  tl.time = 0;
  tl.playing = true;
  $('btnPlay').textContent = '❚❚';
  rec.start();
  $('sideMenu').classList.add('hidden');
};

$('btnGlb').onclick = () => {
  if (!objects.length) return alert('Belum ada objek');
  if (editMode) exitEdit();
  tc.detach();
  boxHelper.visible = false;
  new GLTFExporter().parse(
    objects,
    buf => {
      download(new Blob([buf], { type: 'model/gltf-binary' }), 'model.glb');
      if (selected) select(selected);
    },
    () => alert('Gagal export'),
    { binary: true }
  );
};

// ---------- Loop ----------
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  const dt = clock.getDelta();
  if (tl.playing) {
    tl.time += dt;
    if (tl.time >= tl.duration) {
      if (recorder) {
        tl.time = tl.duration;
        tl.playing = false;
        $('btnPlay').textContent = '▶';
        applyTime();
        recorder.stop();
      } else {
        tl.time = 0;
      }
    }
    applyTime();
  }
  orbit.update();
  if (selected && !editMode) boxHelper.update();
  renderer.render(scene, camera);
}
loop();
addShape('box');
