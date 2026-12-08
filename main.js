import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = id => document.getElementById(id);
const h = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
const KEY = 'prisma3d_project';
const canvas = $('view');

// ================= Scene =================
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
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.25 }));
ground.receiveShadow = true;
scene.add(ground);
const envTex = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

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

// ================= State =================
const objects = [];
let selected = null, curMode = 'translate';
let mode = 'object';        // object | edit | sculpt
let editKind = 'vertex';    // vertex | face
let topo = null, handles = [], activeHandle = null, handleGeo = null;
let faceSel = new Set(), multi = false, hl = null, pivot = null;
const lastPivot = new THREE.Vector3();
let brush = 'push', brushR = 0.5, brushS = 0.5, symX = false, sculpting = false;
let viewMode = 'solid';
const tl = { time: 0, duration: 5, playing: false };
let recorder = null;
const matHandle = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
const matHandleSel = new THREE.MeshBasicMaterial({ color: 0xffcc00, depthTest: false });
const matHL = new THREE.MeshBasicMaterial({ color: 0xff8800, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthTest: false });

// ================= UI dasar =================
const css = h('style');
css.textContent = `
#bl{position:fixed;top:62px;left:8px;width:250px;max-height:64vh;overflow-y:auto;touch-action:pan-y;background:rgba(20,22,27,.96);border-radius:12px;padding:10px;z-index:5;display:flex;flex-direction:column;gap:6px}
#bl.hidden{display:none}
#bl .grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}
#bl h4{margin:8px 0 2px;font-size:12px;color:#9aa4b5;font-weight:600;letter-spacing:.5px}
#bl .row{display:flex;gap:6px;align-items:center;background:#2a2f3a;border-radius:8px;padding:2px 6px}
#bl .row.sel{background:#4c8dff}
#bl .row button{min-height:34px;padding:4px 8px;background:none}
#bl .row span{flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px 0}
#toast{position:fixed;top:62px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.85);color:#fff;padding:8px 14px;border-radius:10px;font-size:13px;z-index:20;display:none;max-width:88%;text-align:center}
`;
document.head.appendChild(css);
const toastEl = h('div');
toastEl.id = 'toast';
document.body.appendChild(toastEl);
let toastT;
function toast(m) {
  toastEl.textContent = m;
  toastEl.style.display = 'block';
  clearTimeout(toastT);
  toastT = setTimeout(() => (toastEl.style.display = 'none'), 2600);
}
const mark = (btns, on) => btns.forEach(x => x.classList.toggle('active', x === on));

// ================= Simpan file (browser & APK) =================
function blobToB64(blob) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result.split(',')[1]);
    fr.readAsDataURL(blob);
  });
}
async function saveBlob(blob, name) {
  const C = window.Capacitor, P = C && C.Plugins;
  if (C && C.isNativePlatform && C.isNativePlatform() && P && P.Filesystem && P.Share) {
    try {
      const data = await blobToB64(blob);
      const r = await P.Filesystem.writeFile({ path: name, data, directory: 'CACHE' });
      await P.Share.share({ title: name, url: r.uri, dialogTitle: 'Simpan / bagikan ' + name });
    } catch (e) {
      toast('Gagal menyimpan: ' + (e.message || e));
    }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ================= Objek =================
function makeGeometry(type) {
  switch (type) {
    case 'box': return new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
    case 'sphere': return new THREE.SphereGeometry(0.6, 16, 12);
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 16, 2);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 16, 2);
    case 'torus': return new THREE.TorusGeometry(0.5, 0.2, 12, 24);
    case 'plane': return new THREE.PlaneGeometry(1.5, 1.5, 4, 4).rotateX(-Math.PI / 2);
    case 'dsphere': return new THREE.SphereGeometry(0.7, 48, 32);
    case 'dbox': return new THREE.BoxGeometry(1, 1, 1, 12, 12, 12);
  }
}

function addShape(type) {
  toObjectMode();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x4c8dff, roughness: 0.5, metalness: 0.1,
    side: type === 'plane' ? THREE.DoubleSide : THREE.FrontSide
  });
  const m = new THREE.Mesh(makeGeometry(type), mat);
  m.position.set(0, type === 'plane' ? 0.01 : 0.6, 0);
  m.castShadow = m.receiveShadow = true;
  m.userData = { keys: [], smooth: /Sphere|Torus/.test(m.geometry.type) };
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
    $('rough').value = o.material.roughness ?? 0.5;
    $('metal').value = o.material.metalness ?? 0;
  } else {
    tc.detach();
    boxHelper.visible = false;
  }
  $('props').classList.toggle('hidden', !o);
}

function deleteSelected() {
  if (!selected) return;
  toObjectMode();
  const o = selected;
  select(null);
  scene.remove(o);
  objects.splice(objects.indexOf(o), 1);
  o.geometry.dispose();
  o.material.dispose();
}

function duplicateSelected() {
  if (!selected) return;
  toObjectMode();
  const s = selected;
  const c = new THREE.Mesh(s.geometry.clone(), s.material.clone());
  c.position.copy(s.position).add(new THREE.Vector3(0.6, 0, 0));
  c.quaternion.copy(s.quaternion);
  c.scale.copy(s.scale);
  c.castShadow = c.receiveShadow = true;
  c.userData = { keys: [], smooth: s.userData.smooth, welded: s.userData.welded, base: s.userData.base };
  scene.add(c);
  objects.push(c);
  select(c);
}

// ================= Mode =================
function toObjectMode() {
  if (mode === 'edit') exitEdit();
  else if (mode === 'sculpt') exitSculpt();
}

// ================= Pointer =================
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let down = null;

function setRay(e) {
  const r = canvas.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
}
function rayMesh(e, o) {
  setRay(e);
  return ray.intersectObject(o, false)[0] || null;
}

canvas.addEventListener('pointerdown', e => {
  down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  if (mode === 'sculpt' && selected && e.isPrimary) {
    const hit = rayMesh(e, selected);
    if (hit) {
      sculpting = true;
      orbit.enabled = false;
      sculptAt(hit);
    }
  }
}, true);

canvas.addEventListener('pointermove', e => {
  if (sculpting && e.isPrimary) {
    const hit = rayMesh(e, selected);
    if (hit) sculptAt(hit);
  }
});

function onUp(e) {
  if (!e.isPrimary) return;
  if (sculpting) {
    sculpting = false;
    orbit.enabled = true;
    down = null;
    setTimeout(commit, 30);
    return;
  }
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const dt = performance.now() - down.t;
  down = null;
  if (moved > 8 || dt > 400) return;
  if (performance.now() - lastTc < 250) return;
  pickTap(e);
}
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);

function pickTap(e) {
  setRay(e);
  if (mode === 'edit') {
    if (editKind === 'vertex') {
      const hit = ray.intersectObjects(handles, false)[0];
      if (hit) selectHandle(hit.object);
    } else {
      const hit = ray.intersectObject(selected, false)[0];
      if (hit) pickFace(hit.faceIndex);
    }
    return;
  }
  if (mode === 'sculpt') return;
  const hit = ray.intersectObjects(objects, false)[0];
  select(hit ? hit.object : null);
}

// ================= Topologi (untuk Edit) =================
const q4 = v => String(Math.round(v * 1e4) / 1e4);

function buildTopo(geo) {
  const pa = geo.attributes.position, n = pa.count;
  const map = new Map(), V = [], attrOf = [], vid = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    const k = q4(x) + ',' + q4(y) + ',' + q4(z);
    let id = map.get(k);
    if (id === undefined) { id = V.length; V.push([x, y, z]); attrOf.push([]); map.set(k, id); }
    vid[i] = id;
    attrOf[id].push(i);
  }
  const idx = geo.index ? geo.index.array : null, cnt = idx ? idx.length : n, T = [];
  for (let i = 0; i < cnt; i += 3) {
    T.push(idx ? [vid[idx[i]], vid[idx[i + 1]], vid[idx[i + 2]]] : [vid[i], vid[i + 1], vid[i + 2]]);
  }
  return { V, T, attrOf };
}

function triNormal(t) {
  const [a, b, c] = t.map(i => topo.V[i]);
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return new THREE.Vector3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]).normalize();
}
const ekey = (a, b) => (a < b ? a + '_' + b : b + '_' + a);

function edgeMap() {
  const m = new Map();
  topo.T.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const key = ekey(t[k], t[(k + 1) % 3]);
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(i);
    }
  });
  return m;
}

function floodRegion(fi) {
  const em = edgeMap(), n0 = triNormal(topo.T[fi]), seen = new Set([fi]), qu = [fi];
  while (qu.length) {
    const t = topo.T[qu.pop()];
    for (let k = 0; k < 3; k++) {
      for (const g of em.get(ekey(t[k], t[(k + 1) % 3]))) {
        if (!seen.has(g) && triNormal(topo.T[g]).dot(n0) > 0.995) { seen.add(g); qu.push(g); }
      }
    }
  }
  return [...seen];
}

function selVerts() {
  const s = new Set();
  faceSel.forEach(f => topo.T[f].forEach(v => s.add(v)));
  return [...s];
}

function writeVerts(ids) {
  const g = selected.geometry, pa = g.attributes.position;
  ids.forEach(id => {
    const v = topo.V[id];
    topo.attrOf[id].forEach(i => pa.setXYZ(i, v[0], v[1], v[2]));
  });
  pa.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
}

// ================= Edit mode =================
function ensureEdit() {
  if (mode === 'edit') return true;
  if (mode === 'sculpt') exitSculpt();
  enterEdit();
  return mode === 'edit';
}

function enterEdit() {
  if (!selected || !selected.isMesh) return toast('Pilih objek dulu.');
  mode = 'edit';
  tc.detach();
  boxHelper.visible = false;
  tc.setMode('translate');
  topo = buildTopo(selected.geometry);
  $('btnEdit').classList.add('active');
  setKind(editKind);
}

function exitEdit() {
  clearEditVisuals();
  mode = 'object';
  topo = null;
  $('btnEdit').classList.remove('active');
  tc.setMode(curMode);
  select(selected);
}

function clearEditVisuals() {
  tc.detach();
  handles.forEach(x => selected.remove(x));
  handles = [];
  activeHandle = null;
  if (handleGeo) { handleGeo.dispose(); handleGeo = null; }
  if (hl) { selected.remove(hl); hl.geometry.dispose(); hl = null; }
  if (pivot) { selected.remove(pivot); pivot = null; }
  faceSel = new Set();
}

function setKind(k) {
  if (mode !== 'edit') return;
  clearEditVisuals();
  editKind = k;
  mark([bK1, bK2], k === 'vertex' ? bK1 : bK2);
  if (k === 'vertex') showHandles();
  else toast('Ketuk permukaan untuk memilih wajah.');
}

function showHandles() {
  if (topo.V.length > 1200) return toast('Titik terlalu banyak (maks 1200). Pakai mode Wajah atau Sculpt.');
  const avg = (Math.abs(selected.scale.x) + Math.abs(selected.scale.y) + Math.abs(selected.scale.z)) / 3 || 1;
  handleGeo = new THREE.SphereGeometry(0.08 / avg, 8, 6);
  topo.V.forEach((v, id) => {
    const m = new THREE.Mesh(handleGeo, matHandle);
    m.renderOrder = 999;
    m.position.set(v[0], v[1], v[2]);
    m.userData.id = id;
    selected.add(m);
    handles.push(m);
  });
}

function selectHandle(hd) {
  handles.forEach(x => (x.material = matHandle));
  hd.material = matHandleSel;
  activeHandle = hd;
  tc.attach(hd);
}

function updateHL() {
  if (hl) { selected.remove(hl); hl.geometry.dispose(); hl = null; }
  if (!faceSel.size) return;
  const pos = [];
  faceSel.forEach(f => topo.T[f].forEach(i => pos.push(...topo.V[i])));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hl = new THREE.Mesh(g, matHL);
  hl.renderOrder = 998;
  selected.add(hl);
}

function placePivot() {
  if (pivot) { tc.detach(); selected.remove(pivot); pivot = null; }
  if (!faceSel.size) return;
  const ids = selVerts(), c = new THREE.Vector3();
  ids.forEach(id => c.add(new THREE.Vector3(...topo.V[id])));
  c.divideScalar(ids.length);
  pivot = new THREE.Object3D();
  pivot.position.copy(c);
  lastPivot.copy(c);
  selected.add(pivot);
  tc.attach(pivot);
}
function refreshFaceUI() { updateHL(); placePivot(); }

function pickFace(fi) {
  const region = floodRegion(fi);
  if (!multi) faceSel = new Set(region);
  else if (region.every(f => faceSel.has(f))) region.forEach(f => faceSel.delete(f));
  else region.forEach(f => faceSel.add(f));
  refreshFaceUI();
}

tc.addEventListener('objectChange', () => {
  if (mode !== 'edit') return;
  if (editKind === 'vertex' && activeHandle) {
    const id = activeHandle.userData.id;
    topo.V[id] = activeHandle.position.toArray();
    writeVerts([id]);
  } else if (editKind === 'face' && pivot) {
    const d = pivot.position.clone().sub(lastPivot);
    lastPivot.copy(pivot.position);
    const ids = selVerts();
    ids.forEach(id => { const v = topo.V[id]; v[0] += d.x; v[1] += d.y; v[2] += d.z; });
    writeVerts(ids);
    updateHL();
  }
});

function extrude(dist, inset) {
  if (mode !== 'edit' || editKind !== 'face' || !faceSel.size) return toast('Mode Wajah: ketuk permukaan dulu untuk memilih.');
  const { V, T } = topo, S = faceSel, em = edgeMap();
  const bound = [];
  S.forEach(f => {
    const t = T[f];
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], l = em.get(ekey(a, b));
      if (l.length === 1 || l.some(x => !S.has(x))) bound.push([a, b]);
    }
  });
  const ids = selVerts(), nrm = new THREE.Vector3(), c = new THREE.Vector3();
  S.forEach(f => nrm.add(triNormal(T[f])));
  nrm.normalize();
  ids.forEach(id => c.add(new THREE.Vector3(...V[id])));
  c.divideScalar(ids.length);
  const nmap = new Map();
  ids.forEach(id => {
    const p = new THREE.Vector3(...V[id]).sub(c).multiplyScalar(inset).add(c).addScaledVector(nrm, dist);
    nmap.set(id, V.length);
    V.push(p.toArray());
  });
  S.forEach(f => { T[f] = T[f].map(v => nmap.get(v)); });
  bound.forEach(([a, b]) => {
    const a2 = nmap.get(a), b2 = nmap.get(b);
    T.push([a, b, b2], [a, b2, a2]);
  });
  const pos = [];
  T.forEach(t => t.forEach(i => pos.push(...V[i])));
  rebuild(selected, pos, isSmooth(selected));
  topo = buildTopo(selected.geometry);
  refreshFaceUI();
}

function deleteFaces() {
  if (mode !== 'edit' || editKind !== 'face' || !faceSel.size) return toast('Pilih wajah dulu.');
  const T = topo.T.filter((_, i) => !faceSel.has(i));
  if (!T.length) return toast('Tidak bisa menghapus semua wajah.');
  const pos = [];
  T.forEach(t => t.forEach(i => pos.push(...topo.V[i])));
  rebuild(selected, pos, isSmooth(selected));
  topo = buildTopo(selected.geometry);
  faceSel = new Set();
  refreshFaceUI();
}

// ================= Sculpt =================
const adjCache = new WeakMap();
function adjacency(g) {
  let a = adjCache.get(g);
  if (a) return a;
  const n = g.attributes.position.count, idx = g.index.array;
  a = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < idx.length; i += 3) {
    const x = idx[i], y = idx[i + 1], z = idx[i + 2];
    a[x].add(y); a[x].add(z); a[y].add(x); a[y].add(z); a[z].add(x); a[z].add(y);
  }
  adjCache.set(g, a);
  return a;
}

function enterSculpt() {
  if (!selected || !selected.isMesh) return toast('Pilih objek dulu.');
  mode = 'sculpt';
  tc.detach();
  boxHelper.visible = false;
  if (!selected.userData.welded || !selected.geometry.index) rebuild(selected, triPositions(selected.geometry), true);
  const n = selected.geometry.attributes.position.count;
  if (n < 500) toast('Mesh masih jarang. Pakai Bola Padat atau Subdivide dulu.');
  else if (n > 40000) toast('Mesh sangat rapat, sculpt bisa lambat.');
  $('btnSculpt').classList.add('active');
}

function exitSculpt() {
  mode = 'object';
  sculpting = false;
  orbit.enabled = true;
  $('btnSculpt').classList.remove('active');
  select(selected);
}

function sculptAt(hit) {
  const o = selected, g = o.geometry, pa = g.attributes.position, arr = pa.array;
  const avg = (Math.abs(o.scale.x) + Math.abs(o.scale.y) + Math.abs(o.scale.z)) / 3 || 1;
  const R = brushR / avg, R2 = R * R;
  const p = o.worldToLocal(hit.point.clone());
  const nv = hit.face.normal.clone();
  const pts = [[p, nv]];
  if (symX) pts.push([new THREE.Vector3(-p.x, p.y, p.z), new THREE.Vector3(-nv.x, nv.y, nv.z)]);
  const adj = brush === 'smooth' ? adjacency(g) : null;
  for (const [c, nrm] of pts) {
    const aff = [];
    for (let i = 0; i < arr.length; i += 3) {
      const dx = arr[i] - c.x, dy = arr[i + 1] - c.y, dz = arr[i + 2] - c.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < R2) { const t = 1 - d2 / R2; aff.push([i / 3, t * t]); }
    }
    if (brush === 'smooth') {
      const tg = aff.map(([vi, w]) => {
        const nb = [...adj[vi]];
        if (!nb.length) return null;
        let x = 0, y = 0, z = 0;
        nb.forEach(j => { x += arr[j * 3]; y += arr[j * 3 + 1]; z += arr[j * 3 + 2]; });
        const k = 1 / nb.length, f = Math.min(1, brushS * w * 0.8);
        return [vi, arr[vi * 3] + (x * k - arr[vi * 3]) * f, arr[vi * 3 + 1] + (y * k - arr[vi * 3 + 1]) * f, arr[vi * 3 + 2] + (z * k - arr[vi * 3 + 2]) * f];
      });
      tg.forEach(t => { if (t) { arr[t[0] * 3] = t[1]; arr[t[0] * 3 + 1] = t[2]; arr[t[0] * 3 + 2] = t[3]; } });
    } else {
      const sign = brush === 'push' ? 1 : -1;
      aff.forEach(([vi, w]) => {
        const amt = brushS * R * 0.12 * w * sign;
        arr[vi * 3] += nrm.x * amt;
        arr[vi * 3 + 1] += nrm.y * amt;
        arr[vi * 3 + 2] += nrm.z * amt;
      });
    }
  }
  pa.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
}

// ================= Mesh: rebuild / subdivide / shading / mirror =================
function triPositions(geo) {
  const ng = geo.index ? geo.toNonIndexed() : geo;
  return Array.from(ng.attributes.position.array);
}

function rebuild(o, pos, smooth) {
  let ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (smooth) ng = mergeVertices(ng, 1e-4);
  ng.computeVertexNormals();
  ng.computeBoundingSphere();
  ng.computeBoundingBox();
  const old = o.geometry;
  o.geometry = ng;
  o.userData.smooth = smooth;
  o.userData.welded = smooth;
  old.dispose();
}

const isSmooth = o => o.userData.smooth ?? /Sphere|Torus/.test(o.geometry.type);

function needMesh() {
  const o = selected;
  if (!o || !o.isMesh || mode !== 'object') { toast('Pilih satu objek dulu (mode Objek).'); return null; }
  return o;
}

function subdivide() {
  const o = needMesh();
  if (!o) return;
  const p = triPositions(o.geometry);
  if ((p.length / 9) * 4 > 80000) return toast('Terlalu banyak segitiga.');
  const V = i => [p[i], p[i + 1], p[i + 2]];
  const M = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2];
  const out = [];
  for (let i = 0; i < p.length; i += 9) {
    const a = V(i), b = V(i + 3), c = V(i + 6), ab = M(a, b), bc = M(b, c), ca = M(c, a);
    out.push(...a, ...ab, ...ca, ...ab, ...b, ...bc, ...ca, ...bc, ...c, ...ab, ...bc, ...ca);
  }
  rebuild(o, out, isSmooth(o));
}

function toggleShade() {
  const o = needMesh();
  if (o) rebuild(o, triPositions(o.geometry), !isSmooth(o));
}

function mirrorX() {
  const o = needMesh();
  if (!o) return;
  const c = new THREE.Mesh(o.geometry.clone(), o.material.clone());
  c.position.set(-o.position.x, o.position.y, o.position.z);
  c.quaternion.set(o.quaternion.x, -o.quaternion.y, -o.quaternion.z, o.quaternion.w);
  c.scale.set(-o.scale.x, o.scale.y, o.scale.z);
  c.castShadow = c.receiveShadow = true;
  c.userData = { keys: [], smooth: o.userData.smooth, welded: o.userData.welded, base: o.userData.base };
  scene.add(c);
  objects.push(c);
  select(c);
}

function addLamp() {
  toObjectMode();
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffee88 }));
  m.add(new THREE.PointLight(0xffffff, 60, 0, 2));
  m.position.set(2, 3, 2);
  m.userData = { keys: [], base: 'Lampu' };
  scene.add(m);
  objects.push(m);
  select(m);
}

// ================= Import =================
const fileIn = h('input');
fileIn.type = 'file';
fileIn.accept = '.glb,.gltf,.obj,.json';
fileIn.style.display = 'none';
document.body.appendChild(fileIn);

fileIn.onchange = async () => {
  const f = fileIn.files[0];
  fileIn.value = '';
  if (!f) return;
  const ext = f.name.split('.').pop().toLowerCase();
  try {
    if (ext === 'json') return loadList(JSON.parse(await f.text()));
    const root = ext === 'obj'
      ? new OBJLoader().parse(await f.text())
      : (await new GLTFLoader().parseAsync(await f.arrayBuffer(), '')).scene;
    addImported(root, f.name);
  } catch (e) {
    toast('Gagal import: ' + e.message);
  }
};

function addImported(root, fname) {
  toObjectMode();
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse(c => { if (c.isMesh) meshes.push(c); });
  if (!meshes.length) return toast('Tidak ada mesh di file ini.');
  const box = new THREE.Box3().setFromObject(root);
  const sz = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const mx = Math.max(sz.x, sz.y, sz.z) || 1;
  const f = mx > 8 || mx < 0.2 ? 3 / mx : 1;
  const off = new THREE.Vector3(ctr.x, box.min.y, ctr.z);
  const base = fname.replace(/\.[^.]+$/, '');
  meshes.forEach(m => {
    m.matrixWorld.decompose(m.position, m.quaternion, m.scale);
    m.position.sub(off).multiplyScalar(f);
    m.scale.multiplyScalar(f);
    const old = Array.isArray(m.material) ? m.material[0] : m.material;
    m.material = old.isMeshStandardMaterial
      ? old.clone()
      : new THREE.MeshStandardMaterial({ color: old.color ? old.color.clone() : 0xcccccc, roughness: 0.6 });
    m.castShadow = m.receiveShadow = true;
    m.userData = { keys: [], base };
    scene.add(m);
    objects.push(m);
  });
  select(meshes[meshes.length - 1]);
}

// ================= Tampilan =================
function applyView() {
  const w = viewMode === 'wire';
  objects.forEach(o => { if (o.material.wireframe !== w) o.material.wireframe = w; });
  const env = viewMode === 'preview' ? envTex : null;
  if (scene.environment !== env) {
    scene.environment = env;
    objects.forEach(o => (o.material.needsUpdate = true));
  }
}

function setView(n) {
  const t = orbit.target, d = camera.position.distanceTo(t);
  const dir = { front: [0, 0, 1], side: [1, 0, 0], top: [0, 1, 0.001], persp: [0.55, 0.45, 0.7] }[n];
  camera.position.copy(t).add(new THREE.Vector3(...dir).normalize().multiplyScalar(d));
  camera.lookAt(t);
}

function focusSel() {
  if (!selected) return toast('Pilih objek dulu.');
  const b = new THREE.Box3().setFromObject(selected), c = b.getCenter(new THREE.Vector3());
  const r = b.getSize(new THREE.Vector3()).length();
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(c);
  camera.position.copy(c).addScaledVector(dir, Math.max(r * 1.8, 1.5));
}

// ================= Nama & Outliner =================
const NAMES = { BoxGeometry: 'Kotak', SphereGeometry: 'Bola', CylinderGeometry: 'Silinder', ConeGeometry: 'Kerucut', TorusGeometry: 'Torus', PlaneGeometry: 'Bidang' };
let lastOut = '';

function ensureNames() {
  const used = new Set(objects.map(o => o.name).filter(Boolean));
  objects.forEach(o => {
    if (o.name) return;
    const base = o.userData.base || NAMES[o.geometry.type] || 'Objek';
    let n = 0, nm = base;
    while (used.has(nm)) { n++; nm = base + '.' + String(n).padStart(3, '0'); }
    o.name = nm;
    used.add(nm);
  });
}

function setVisible(o, v) {
  o.visible = v;
  o.layers.set(v ? 0 : 1);
  if (!v && selected === o && mode === 'object') select(null);
}

function refreshOutliner() {
  ensureNames();
  const sel = selected;
  const s = objects.map(o => o.uuid + o.name + o.visible + (o === sel)).join('|');
  if (s === lastOut) return;
  lastOut = s;
  list.innerHTML = '';
  objects.forEach(o => {
    const r = h('div');
    r.className = 'row' + (o === sel ? ' sel' : '');
    const eye = h('button', o.visible ? '👁' : '🚫');
    eye.onclick = e => { e.stopPropagation(); setVisible(o, !o.visible); };
    const nm = h('span', o.name);
    nm.onclick = () => { if (mode === 'object') select(o); };
    r.append(eye, nm);
    list.appendChild(r);
  });
}

// ================= Panel Blender =================
const panel = h('div');
panel.id = 'bl';
panel.className = 'hidden';
document.body.appendChild(panel);

const bBlender = h('button', '🧊 Blender');
const bSculpt = h('button', 'Sculpt');
bSculpt.id = 'btnSculpt';
$('topbar').insertBefore(bSculpt, $('btnMenu'));
$('topbar').appendChild(bBlender);
$('btnEdit').textContent = 'Edit';

bBlender.onclick = () => {
  panel.classList.toggle('hidden');
  $('addMenu').classList.add('hidden');
  $('sideMenu').classList.add('hidden');
};
$('btnAdd').addEventListener('click', () => panel.classList.add('hidden'));
$('btnMenu').addEventListener('click', () => panel.classList.add('hidden'));

function section(title) {
  panel.appendChild(h('h4', title));
  const g = h('div');
  g.className = 'grid';
  panel.appendChild(g);
  return g;
}
function btn(g, label, fn) {
  const b = h('button', label);
  b.onclick = fn;
  g.appendChild(b);
  return b;
}
function slider(g, label, min, max, step, val, fn) {
  const l = h('label', label + ' ');
  l.style.gridColumn = '1 / -1';
  const i = h('input');
  i.type = 'range'; i.min = min; i.max = max; i.step = step; i.value = val;
  i.style.flex = '1';
  i.oninput = () => fn(+i.value);
  l.appendChild(i);
  g.appendChild(l);
}

let sec = section('RIWAYAT');
btn(sec, '↶ Undo', undo);
btn(sec, '↷ Redo', redo);

sec = section('TAMPILAN');
const bView = btn(sec, 'Mode: Solid', () => {
  viewMode = { solid: 'wire', wire: 'preview', preview: 'solid' }[viewMode];
  bView.textContent = 'Mode: ' + { solid: 'Solid', wire: 'Wireframe', preview: 'Preview' }[viewMode];
  applyView();
});
btn(sec, 'Fokus objek', focusSel);
btn(sec, 'Depan', () => setView('front'));
btn(sec, 'Samping', () => setView('side'));
btn(sec, 'Atas', () => setView('top'));
btn(sec, 'Perspektif', () => setView('persp'));

sec = section('MESH (MODE OBJEK)');
btn(sec, 'Subdivide', subdivide);
btn(sec, 'Flat/Smooth', toggleShade);
btn(sec, 'Mirror X', mirrorX);

sec = section('EDIT');
const bK1 = btn(sec, 'Titik', () => { if (ensureEdit()) setKind('vertex'); });
const bK2 = btn(sec, 'Wajah', () => { if (ensureEdit()) setKind('face'); });
btn(sec, 'Extrude', () => extrude(0.3, 1));
btn(sec, 'Inset', () => extrude(0.002, 0.7));
btn(sec, 'Hapus Wajah', deleteFaces);
const bMulti = btn(sec, 'Pilih banyak: Mati', () => {
  multi = !multi;
  bMulti.textContent = 'Pilih banyak: ' + (multi ? 'Nyala' : 'Mati');
});

sec = section('SCULPT');
const bPush = btn(sec, 'Naik', () => { brush = 'push'; mark(bBr, bPush); });
const bPull = btn(sec, 'Turun', () => { brush = 'pull'; mark(bBr, bPull); });
const bSm = btn(sec, 'Haluskan', () => { brush = 'smooth'; mark(bBr, bSm); });
const bBr = [bPush, bPull, bSm];
mark(bBr, bPush);
const bSym = btn(sec, 'Simetri X: Mati', () => {
  symX = !symX;
  bSym.textContent = 'Simetri X: ' + (symX ? 'Nyala' : 'Mati');
});
slider(sec, 'Radius', 0.1, 2, 0.05, brushR, v => (brushR = v));
slider(sec, 'Kuat', 0.1, 1, 0.05, brushS, v => (brushS = v));

sec = section('TAMBAH');
btn(sec, '💡 Lampu', addLamp);
btn(sec, '📥 Import', () => fileIn.click());

panel.appendChild(h('h4', 'TRANSFORM (ANGKA)'));
const nIn = {};
const nGrid = h('div');
nGrid.style.cssText = 'display:grid;grid-template-columns:34px 1fr 1fr 1fr;gap:4px;align-items:center;font-size:11px;color:#9aa4b5';
[['pos', 'Pos'], ['rot', 'Rot'], ['scl', 'Skala']].forEach(([k, label]) => {
  nGrid.appendChild(h('span', label));
  nIn[k] = [];
  for (let i = 0; i < 3; i++) {
    const inp = h('input');
    inp.type = 'number';
    inp.step = k === 'rot' ? '5' : '0.1';
    inp.style.cssText = 'width:100%;min-height:32px;border-radius:6px;border:0;padding:0 3px;font-size:12px';
    inp.onchange = applyN;
    nIn[k].push(inp);
    nGrid.appendChild(inp);
  }
});
panel.appendChild(nGrid);

sec = section('PROYEK');
btn(sec, 'Proyek Baru', newProject);
btn(sec, 'Export Proyek', () => {
  toObjectMode();
  saveBlob(new Blob([JSON.stringify(serialize())], { type: 'application/json' }), 'proyek.json');
});

panel.appendChild(h('h4', 'OUTLINER'));
const list = h('div');
list.style.cssText = 'display:flex;flex-direction:column;gap:4px';
panel.appendChild(list);

function applyN() {
  const o = selected;
  if (!o || mode !== 'object') return;
  const v = k => nIn[k].map(i => parseFloat(i.value) || 0);
  const p = v('pos'), r = v('rot').map(THREE.MathUtils.degToRad), s = nIn.scl.map(i => parseFloat(i.value) || 0.001);
  o.position.set(p[0], p[1], p[2]);
  o.rotation.set(r[0], r[1], r[2]);
  o.scale.set(s[0], s[1], s[2]);
}

function syncN() {
  const o = mode === 'object' ? selected : null;
  const vals = o ? {
    pos: o.position.toArray(),
    rot: [o.rotation.x, o.rotation.y, o.rotation.z].map(THREE.MathUtils.radToDeg),
    scl: o.scale.toArray()
  } : null;
  for (const k in nIn) {
    nIn[k].forEach((inp, i) => {
      if (document.activeElement === inp) return;
      inp.value = vals ? Math.round(vals[k][i] * 100) / 100 : '';
    });
  }
}

// ================= Menu atas =================
['dsphere:Bola Padat', 'dbox:Kotak Padat'].forEach(s => {
  const [k, label] = s.split(':');
  const b = h('button', label);
  b.dataset.shape = k;
  $('addMenu').appendChild(b);
});
document.querySelectorAll('[data-shape]').forEach(b => {
  b.onclick = () => { addShape(b.dataset.shape); $('addMenu').classList.add('hidden'); };
});
$('btnAdd').onclick = () => $('addMenu').classList.toggle('hidden');
$('btnMenu').onclick = () => $('sideMenu').classList.toggle('hidden');

document.querySelectorAll('.mode').forEach(b => {
  b.onclick = () => {
    if (mode !== 'object') return;
    curMode = b.dataset.mode;
    tc.setMode(curMode);
    document.querySelectorAll('.mode').forEach(x => x.classList.toggle('active', x === b));
  };
});

$('btnEdit').onclick = () => (mode === 'edit' ? exitEdit() : ensureEdit());
bSculpt.onclick = () => {
  if (mode === 'sculpt') return exitSculpt();
  toObjectMode();
  enterSculpt();
};

$('color').oninput = e => selected && selected.material.color.set(e.target.value);
$('rough').oninput = e => selected && selected.material.roughness !== undefined && (selected.material.roughness = +e.target.value);
$('metal').oninput = e => selected && selected.material.metalness !== undefined && (selected.material.metalness = +e.target.value);
$('btnDel').onclick = deleteSelected;
$('btnDup').onclick = duplicateSelected;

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
  toObjectMode();
  select(null);
  objects.forEach(o => { scene.remove(o); o.geometry.dispose(); o.material.dispose(); });
  objects.length = 0;
};

// ================= Animasi =================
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
  if (!selected || mode !== 'object') return;
  const k = selected.userData.keys;
  const key = { t: tl.time, p: selected.position.toArray(), q: selected.quaternion.toArray(), s: selected.scale.toArray() };
  const i = k.findIndex(x => Math.abs(x.t - tl.time) < 0.05);
  if (i >= 0) k[i] = key; else k.push(key);
  k.sort((a, b) => a.t - b.t);
  toast('Keyframe disimpan di ' + tl.time.toFixed(2) + 's');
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

// ================= Render & Export =================
function hideHelpers() {
  const v = [tc.visible, grid.visible, boxHelper.visible];
  tc.visible = grid.visible = boxHelper.visible = false;
  return () => { [tc.visible, grid.visible, boxHelper.visible] = v; };
}

$('btnPng').onclick = () => {
  toObjectMode();
  const restore = hideHelpers();
  renderer.render(scene, camera);
  canvas.toBlob(b => saveBlob(b, 'render.png'));
  restore();
};

$('btnVideo').onclick = () => {
  if (recorder) return;
  toObjectMode();
  const restore = hideHelpers();
  const stream = canvas.captureStream(30);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
  const rec = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => {
    saveBlob(new Blob(chunks, { type: 'video/webm' }), 'animasi.webm');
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
  if (!objects.length) return toast('Belum ada objek.');
  toObjectMode();
  tc.detach();
  boxHelper.visible = false;
  new GLTFExporter().parse(
    objects,
    buf => {
      saveBlob(new Blob([buf], { type: 'model/gltf-binary' }), 'model.glb');
      if (selected) select(selected);
    },
    () => toast('Gagal export'),
    { binary: true }
  );
};

// ================= Undo / Redo =================
let hist = [], hi = -1, lastSig = '', busy = false, saveT = null;
const playing = () => $('btnPlay').textContent !== '▶';

function hashArr(a) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * ((i % 7) + 1);
  return s;
}
function sig() {
  return objects.map(o => {
    const m = o.material, p = o.geometry.attributes.position;
    return [o.uuid, o.name, o.visible, o.geometry.uuid, p.count, hashArr(p.array),
      ...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray(),
      m.color.getHex(), m.roughness, m.metalness].join(',');
  }).join('|');
}
function snap() {
  return objects.map(o => ({
    o, name: o.name, vis: o.visible, sm: o.userData.smooth, we: o.userData.welded,
    p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(),
    c: o.material.color.getHex(), r: o.material.roughness, m: o.material.metalness,
    geo: o.geometry, pos: o.geometry.attributes.position.array.slice()
  }));
}
function resetHistory() { hist = [snap()]; hi = 0; lastSig = sig(); }

function commit() {
  if (busy || playing()) return;
  const s = sig();
  if (s === lastSig) return;
  lastSig = s;
  hist.splice(hi + 1);
  hist.push(snap());
  if (hist.length > 40) hist.shift();
  hi = hist.length - 1;
  autosave();
}

function restore(stt) {
  busy = true;
  toObjectMode();
  select(null);
  const keep = new Set(stt.map(x => x.o));
  objects.forEach(o => { if (!keep.has(o)) scene.remove(o); });
  objects.length = 0;
  stt.forEach(x => {
    const o = x.o, geo = x.geo, pa = geo.attributes.position;
    let diff = false;
    for (let i = 0; i < x.pos.length; i++) { if (pa.array[i] !== x.pos[i]) { diff = true; break; } }
    o.geometry = geo;
    if (diff) {
      pa.array.set(x.pos);
      pa.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
    }
    o.name = x.name;
    o.visible = x.vis;
    o.layers.set(x.vis ? 0 : 1);
    o.userData.smooth = x.sm;
    o.userData.welded = x.we;
    o.position.fromArray(x.p);
    o.quaternion.fromArray(x.q);
    o.scale.fromArray(x.s);
    o.material.color.setHex(x.c);
    if (x.r !== undefined) o.material.roughness = x.r;
    if (x.m !== undefined) o.material.metalness = x.m;
    if (!o.parent) scene.add(o);
    objects.push(o);
  });
  lastSig = sig();
  lastOut = '';
  busy = false;
}

function undo() { commit(); if (hi > 0) { hi--; restore(hist[hi]); } }
function redo() { if (hi < hist.length - 1) { hi++; restore(hist[hi]); } }

// ================= Simpan otomatis =================
function plain(o) {
  const geo = o.geometry;
  if (geo.type !== 'BufferGeometry') {
    o.userData.base = o.userData.base || NAMES[geo.type];
    if (o.userData.smooth === undefined) o.userData.smooth = /Sphere|Torus/.test(geo.type);
    geo.parameters = undefined;
    geo.type = 'BufferGeometry';
  }
}
function serialize() {
  ensureNames();
  return objects.map(o => { plain(o); return o.toJSON(); });
}
function autosave() {
  if (mode !== 'object') return;
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(serialize())); }
    catch (e) { console.warn('Autosave gagal', e); }
  }, 600);
}
function loadList(items) {
  busy = true;
  try {
    toObjectMode();
    select(null);
    objects.forEach(o => scene.remove(o));
    objects.length = 0;
    const loader = new THREE.ObjectLoader();
    items.forEach(j => {
      const o = loader.parse(j);
      o.userData.keys = o.userData.keys || [];
      scene.add(o);
      objects.push(o);
    });
  } finally {
    busy = false;
    lastOut = '';
    resetHistory();
  }
}
function newProject() {
  if (!confirm('Hapus semua objek dan mulai proyek baru?')) return;
  loadList([]);
  try { localStorage.removeItem(KEY); } catch (e) {}
}

canvas.addEventListener('pointerup', () => setTimeout(commit, 30));
document.addEventListener('click', () => setTimeout(commit, 30));
document.addEventListener('change', e => { if (e.target.id !== 'slider') setTimeout(commit, 30); });

// ================= Loop =================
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
  if (selected && mode === 'object') boxHelper.update();
  renderer.render(scene, camera);
}
loop();

// ================= Mulai =================
let loaded = false;
try {
  const saved = localStorage.getItem(KEY);
  if (saved) { loadList(JSON.parse(saved)); loaded = true; }
} catch (e) {
  console.warn('Gagal membuka proyek tersimpan', e);
}
if (!loaded) addShape('box');
resetHistory();
setInterval(() => { applyView(); refreshOutliner(); syncN(); }, 250);
