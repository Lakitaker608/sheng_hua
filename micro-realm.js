import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/* ========================================================================== *
 * 微观秘境 / MICRO REALM
 * Sound-grown angiosperm: root -> sprout -> leaf -> bloom -> fruit.
 * Geometry + shape keys are authored in Blender (tools/blender_micro_realm.py).
 * ========================================================================== */

const clamp01 = v => Math.max(0, Math.min(1, v));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = n => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

const STAGES = [
  { key: 'root', cn: '生根', en: 'ROOTING', at: 0.00, accent: '#d2b27c', jump: 0.14 },
  { key: 'sprout', cn: '发芽', en: 'SPROUT', at: 0.20, accent: '#b9d18d', jump: 0.30 },
  { key: 'leaf', cn: '抽叶', en: 'LEAFING', at: 0.36, accent: '#b8d685', jump: 0.48 },
  { key: 'bloom', cn: '开花', en: 'BLOOM', at: 0.58, accent: '#ea9a9e', jump: 0.77 },
  { key: 'fruit', cn: '结果', en: 'FRUITING', at: 0.84, accent: '#e3a765', jump: 0.93 },
];

const canvas = document.getElementById('stage');
const stageWrap = canvas.parentElement;
const loadingEl = document.getElementById('loading');
const errorEl = document.getElementById('error');
const levelBarsEl = document.getElementById('levelBars');
const modeChip = document.getElementById('modeChip');
const audioInfo = document.getElementById('audioInfo');
const audioNote = document.getElementById('audioNote');
const energyPct = document.getElementById('energyPct');
const growthPct = document.getElementById('growthPct');
const railProgress = document.getElementById('railProgress');
const stepEls = Array.from(document.querySelectorAll('.step'));

const params = new URLSearchParams(location.search);
const startGrowth = clamp01(parseFloat(params.get('growth') || '0') || 0);

const state = {
  growth: startGrowth,
  energy: 0,
  pulse: 0,
  bars: new Float32Array(13),
  stage: -1,
  complete: false,
  audioMode: 'demo',
  time: 0,
};

// build the small equalizer bars once
const barEls = [];
for (let i = 0; i < 13; i++) {
  const b = document.createElement('i');
  levelBarsEl.appendChild(b);
  barEls.push(b);
}

/* ========================================================================== *
 * renderer + camera
 * ========================================================================== */
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.28;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);

const orbit = {
  theta: 0.42,
  phi: 1.32,
  radius: 15.8,
  target: new THREE.Vector3(0, -0.08, 0),
  userMoved: false,
};

function applyCamera() {
  const sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
  camera.position.set(
    orbit.target.x + orbit.radius * sp * Math.sin(orbit.theta),
    orbit.target.y + orbit.radius * cp,
    orbit.target.z + orbit.radius * sp * Math.cos(orbit.theta)
  );
  camera.lookAt(orbit.target);
}

function resize() {
  const w = stageWrap.clientWidth || 1;
  const h = stageWrap.clientHeight || 1;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (!orbit.userMoved) orbit.radius = w < 700 ? 21.5 : (w < 900 ? 18.5 : 15.8);
  applyCamera();
}

let drag = null;
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  orbit.theta -= dx * 0.005;
  orbit.phi = Math.max(0.62, Math.min(1.42, orbit.phi - dy * 0.004));
  orbit.userMoved = true;
  applyCamera();
});
const endDrag = e => { if (drag && drag.id === e.pointerId) drag = null; };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  orbit.radius = Math.max(8.2, Math.min(32, orbit.radius * (1 + e.deltaY * 0.0011)));
  orbit.userMoved = true;
  applyCamera();
}, { passive: false });
canvas.addEventListener('dblclick', () => {
  orbit.theta = 0.42; orbit.phi = 1.32; orbit.userMoved = false; resize();
});

/* ========================================================================== *
 * lights
 * ========================================================================== */
const hemi = new THREE.HemisphereLight(0xdce8cb, 0x261a12, 4.5);
scene.add(hemi);

const keyLight = new THREE.DirectionalLight(0xfff1d5, 8.0);
keyLight.position.set(5.5, 9.5, 6.5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.left = -6;
keyLight.shadow.camera.right = 6;
keyLight.shadow.camera.top = 7;
keyLight.shadow.camera.bottom = -4.8;
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 28;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = 0.018;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xa7c4b2, 1.7);
fillLight.position.set(-6, 5, 2);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xffc49b, 2.2);
rimLight.position.set(-2, 5, -7);
scene.add(rimLight);

/* ========================================================================== *
 * tools for procedural things
 * ========================================================================== */
function softDotTexture() {
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(.22, 'rgba(255,255,255,.62)');
  grd.addColorStop(.58, 'rgba(255,255,255,.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function loadTexAsync(loader, url, srgb) {
  return loader.loadAsync(url).then(t => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  });
}

/* ========================================================================== *
 * soil tile -- forest_ground_06 from D:\声 · 画\texture
 * upper half = air/plant, lower half = exposed cut soil block
 * ========================================================================== */
const TILE = 8.0;
const SLAB = 0.26;
const SOIL_H = 3.24;
const FRONT_Z = 0.0;              // exposed cut face
const BLOCK_DEPTH = 4.0;         // rear soil block: z = -4 .. 0
const SLAB_FRONT = 0.20;          // tiny lip in front of the cut
const SLAB_DEPTH = BLOCK_DEPTH + SLAB_FRONT;
const SOIL_BOTTOM = -SLAB - SOIL_H;

async function buildSoilTile() {
  const tl = new THREE.TextureLoader();
  const soilDiff = await loadTexAsync(tl, './texture/textures/forest_ground_06_diff_2k.jpg', true);
  const soilDisp = await loadTexAsync(tl, './texture/textures/forest_ground_06_disp_2k.png', false);
  soilDiff.repeat.set(2.35, 2.35);
  soilDisp.repeat.set(2.35, 2.35);

  const topDiff = soilDiff.clone(); topDiff.repeat.set(2.0, 2.0); topDiff.needsUpdate = true;
  const topDisp = soilDisp.clone(); topDisp.repeat.set(2.0, 2.0); topDisp.needsUpdate = true;

  const soilSideMat = new THREE.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.105,
    roughness: 0.94, metalness: 0.0, color: 0xf2e4cb,
  });
  const soilTopMat = new THREE.MeshStandardMaterial({
    map: topDiff, bumpMap: topDisp, bumpScale: 0.085,
    roughness: 0.96, metalness: 0.0, color: 0xfff0d6,
  });
  const cutMat = new THREE.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.095,
    roughness: 0.93, metalness: 0.0, color: 0xfbf1dc,
  });

  const g = new THREE.Group();
  g.name = 'soilTile';

  // top slab: full square surface
  const slabGeo = new THREE.BoxGeometry(TILE, SLAB, SLAB_DEPTH);
  const slab = new THREE.Mesh(slabGeo, [soilSideMat, soilSideMat, soilTopMat, soilSideMat, soilSideMat, soilSideMat]);
  slab.position.set(0, -SLAB / 2, SLAB_FRONT - SLAB_DEPTH / 2);
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);

  // cutaway lower block: only the rear part remains; the front is sliced open
  const blockGeo = new THREE.BoxGeometry(TILE, SOIL_H, BLOCK_DEPTH);
  const block = new THREE.Mesh(blockGeo, [soilSideMat, soilSideMat, soilSideMat, soilSideMat, cutMat, soilSideMat]);
  block.position.set(0, -SLAB - SOIL_H / 2, -BLOCK_DEPTH / 2);
  block.castShadow = true;
  block.receiveShadow = true;
  g.add(block);

  // crisp edge of the top slab
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xe9d8b3, transparent: true, opacity: 0.24, depthWrite: false });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(slabGeo, 25), edgeMat);
  edges.position.copy(slab.position);
  edges.renderOrder = 2;
  g.add(edges);

  // hairline strata on the cut face
  const strataPts = [], tickPts = [];
  const zCut = 0.006;
  const strata = [-0.88, -1.48, -2.20, -2.80];
  for (const y of strata) strataPts.push(new THREE.Vector3(-TILE / 2 + .02, y, zCut), new THREE.Vector3(TILE / 2 - .02, y, zCut));
  for (let i = 0; i <= 10; i++) {
    const y = -0.42 - i * .29;
    tickPts.push(new THREE.Vector3(-TILE / 2 + .04, y, zCut), new THREE.Vector3(-TILE / 2 + (i % 2 ? .25 : .38), y, zCut));
  }
  const stratum = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(strataPts),
    new THREE.LineBasicMaterial({ color: 0xf1deb8, transparent: true, opacity: 0.10, depthWrite: false }));
  const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts),
    new THREE.LineBasicMaterial({ color: 0xf1deb8, transparent: true, opacity: 0.34, depthWrite: false }));
  g.add(stratum, ticks);

  // thin display posts that hold the cantilevered white-cut tile
  const brass = new THREE.MeshStandardMaterial({ color: 0x988563, metalness: 0.55, roughness: 0.46 });
  const postGeo = new THREE.CylinderGeometry(0.032, 0.032, SOIL_H, 6);
  for (const sx of [-1, 1]) {
    const post = new THREE.Mesh(postGeo, brass);
    post.position.set(sx * (TILE / 2 - 0.10), -SLAB - SOIL_H / 2, 0.105);
    post.castShadow = true;
    g.add(post);
  }

  // circular plinth / turntable
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x18251d, roughness: 0.68, metalness: 0.14 });
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(6.35, 6.52, 0.22, 72), plinthMat);
  plinth.position.y = SOIL_BOTTOM - 0.11;
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  g.add(plinth);

  const halo = new THREE.Mesh(new THREE.RingGeometry(6.54, 6.60, 96),
    new THREE.MeshBasicMaterial({ color: 0xd3bd8d, transparent: true, opacity: 0.20, side: THREE.DoubleSide, depthWrite: false }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = SOIL_BOTTOM + 0.011;
  g.add(halo);

  const table = new THREE.Mesh(new THREE.CircleGeometry(12, 72),
    new THREE.MeshStandardMaterial({ color: 0x08100c, roughness: 1 }));
  table.rotation.x = -Math.PI / 2;
  table.position.y = SOIL_BOTTOM - 0.235;
  table.receiveShadow = true;
  g.add(table);

  scene.add(g);
  return g;
}

/* ========================================================================== *
 * dust motes in the air
 * ========================================================================== */
let motes = null;
function buildMotes() {
  const N = 78, pos = new Float32Array(N * 3), base = [];
  for (let i = 0; i < N; i++) {
    const a = hash(i * 1.7) * Math.PI * 2;
    const r = 1.2 + Math.sqrt(hash(i * 2.9 + .4)) * 4.0;
    base.push({ x: Math.cos(a) * r * .85, y: .55 + hash(i * 4.1 + .2) * 4.2, z: Math.sin(a) * r * .55, ph: hash(i * 6.1) * 6.28, sp: .4 + hash(i * 7.3) * .6 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: .065, map: softDotTexture(), color: 0xf1dfb5, transparent: true, opacity: .34,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 4;
  scene.add(pts);
  motes = { pts, base, pos };
}
function updateMotes(t, bloomK, dt) {
  if (!motes) return;
  motes.pts.material.opacity = .18 + .22 * bloomK;
  const p = motes.pos;
  for (let i = 0; i < motes.base.length; i++) {
    const b = motes.base[i], j = i * 3;
    p[j] = b.x + Math.sin(t * .16 * b.sp + b.ph) * .42;
    p[j + 1] = b.y + Math.sin(t * .22 * b.sp + b.ph * 1.7) * .22;
    p[j + 2] = b.z + Math.cos(t * .13 * b.sp + b.ph) * .35;
  }
  motes.pts.geometry.attributes.position.needsUpdate = true;
}

/* ========================================================================== *
 * load the Blender-authored angiosperm
 * ========================================================================== */
const PART_NAMES = ['Root', 'Stem', 'Leaves_Cotyl', 'Leaves_Low', 'Leaves_Mid', 'Leaves_High', 'Leaves_Top', 'Flower', 'Fruit', 'Seed'];
const parts = {};
for (const n of PART_NAMES) parts[n] = { root: null, morphs: [] };

function partNameOf(p) {
  let o = p;
  while (o && o !== scene) {
    if (o.name) {
      for (const n of PART_NAMES) if (o.name === n || o.name.startsWith(n + '_')) return n;
    }
    o = o.parent;
  }
  return '';
}

async function loadPlant() {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync('./assets/micro-realm/angiosperm.glb');
  const plant = gltf.scene;
  plant.name = 'angiosperm';
  plant.position.z = 0.055;
  scene.add(plant);

  plant.traverse(o => {
    if (o.name) {
      for (const n of PART_NAMES) if (o.name === n) parts[n].root = o;
    }
  });

  plant.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    o.castShadow = true;
    o.receiveShadow = true;
    const pn = partNameOf(o);
    if (!pn) return;
    // Remember a root for scaling the bud/fruit/seed even if the node hierarchy differs.
    if (!parts[pn].root) {
      let r = o;
      while (r.parent && r.parent !== plant && !PART_NAMES.includes(r.parent.name)) r = r.parent;
      parts[pn].root = r;
    }
    if (o.morphTargetDictionary && o.morphTargetInfluences) {
      const entry = { dict: o.morphTargetDictionary, infl: o.morphTargetInfluences };
      parts[pn].morphs.push(entry);
      // pre-bind the key we will actually drive for this part
      if (pn === 'Flower') entry.bloom = o.morphTargetDictionary.Bloom;
      else entry.grow = o.morphTargetDictionary.Grow;
    }
    // Colors / gloss come from Blender; make the leaf blades a little softer,
    // keep the petals and fruit glossy enough to read the light.
    const m = o.material;
    if (m && !Array.isArray(m)) {
      if (m.name && m.name.indexOf('petal') >= 0) { m.roughness = Math.min(m.roughness, .74); }
      if (m.name && m.name.indexOf('fruit') >= 0) { m.roughness = Math.min(m.roughness, .27); m.envMapIntensity = 1.0; }
      if (m.name && m.name.indexOf('root') >= 0) { m.roughness = .92; }
      m.needsUpdate = true;
    }
  });

  // Some GLTFLoader builds share morph influence arrays between primitives?
  // Each primitive is its own Mesh here; we simply update whatever arrays exist.
  for (const n of PART_NAMES) {
    if (!parts[n].root) console.warn('[micro-realm] missing part', n);
  }
  return plant;
}

const GATES = {
  Root: [0.00, 0.27],
  Stem: [0.085, 0.40],
  Leaves_Cotyl: [0.17, 0.33],
  Leaves_Low: [0.30, 0.46],
  Leaves_Mid: [0.39, 0.56],
  Leaves_High: [0.49, 0.65],
  Leaves_Top: [0.56, 0.71],
  Bloom: [0.70, 0.86],
  Fruit: [0.82, 0.976],
};

function setGrow(part, value) {
  const p = parts[part];
  if (!p) return;
  for (const m of p.morphs) if (m.grow !== undefined) m.infl[m.grow] = value;
}

function applyGrowth(g) {
  g = clamp01(g);
  setGrow('Root', smoothstep(...GATES.Root, g));
  setGrow('Stem', smoothstep(...GATES.Stem, g));
  setGrow('Leaves_Cotyl', smoothstep(...GATES.Leaves_Cotyl, g));
  setGrow('Leaves_Low', smoothstep(...GATES.Leaves_Low, g));
  setGrow('Leaves_Mid', smoothstep(...GATES.Leaves_Mid, g));
  setGrow('Leaves_High', smoothstep(...GATES.Leaves_High, g));
  setGrow('Leaves_Top', smoothstep(...GATES.Leaves_Top, g));

  const bloom = smoothstep(...GATES.Bloom, g);
  for (const m of parts.Flower.morphs) if (m.bloom !== undefined) m.infl[m.bloom] = bloom;
  setGrow('Fruit', smoothstep(...GATES.Fruit, g));

  // flower bud appears, opens, then shrinks away behind the swelling fruit
  const fr = parts.Flower.root;
  if (fr) {
    const inK = smoothstep(0.605, 0.725, g);
    const outK = 1 - 0.80 * smoothstep(0.885, 0.992, g);
    const s = inK * outK;
    fr.scale.setScalar(s);
    fr.visible = s > 0.001;
  }
  const fruitRoot = parts.Fruit.root;
  if (fruitRoot) fruitRoot.visible = g > 0.785;

  // seed coat: stays until the sprout shoulders in
  const sr = parts.Seed.root;
  if (sr) {
    const ss = 1 - smoothstep(0.055, 0.205, g);
    sr.scale.setScalar(ss);
    sr.visible = ss > 0.001;
  }
}

/* ========================================================================== *
 * audio: microphone / local file / built-in demo rhythm
 * ========================================================================== */
const audio = {
  mode: 'demo',
  ctx: null,
  analyser: null,
  data: null,
  prev: null,
  stream: null,
  el: null,
  url: null,
  name: '',
};

function stopAudioSources() {
  if (audio.stream) { audio.stream.getTracks().forEach(t => t.stop()); audio.stream = null; }
  if (audio.el) {
    try { audio.el.pause(); } catch (e) {}
    audio.el.removeAttribute('src');
    audio.el.load && audio.el.load();
    audio.el = null;
  }
  if (audio.url) { URL.revokeObjectURL(audio.url); audio.url = null; }
  if (audio.ctx) { try { audio.ctx.close(); } catch (e) {} }
  audio.ctx = null; audio.analyser = null; audio.data = null; audio.prev = null;
}

function setAudioMode(mode, name) {
  state.audioMode = mode;
  audio.mode = mode;
  audio.name = name || '';
  modeChip.textContent = mode === 'demo' ? 'DEMO' : mode === 'mic' ? 'MIC' : 'FILE';
  audioInfo.textContent = mode === 'demo' ? '演示律动 · 无需麦克风' : mode === 'mic' ? '麦克风 · 正在聆听' : (name || '音频文件');
  document.getElementById('demoBtn').classList.toggle('on', mode === 'demo');
  document.getElementById('micBtn').classList.toggle('on', mode === 'mic');
  document.getElementById('fileBtn').classList.toggle('on', mode === 'file');
  audioNote.textContent = mode === 'demo'
    ? '声音越饱满，生长越快；安静时植物会停一停。'
    : mode === 'mic'
      ? '对着麦克风哼唱、拍手或播放音乐。安静会让生长暂停。'
      : '正在用这个音频的响度与节拍驱动植物。';
}

function startDemo() {
  stopAudioSources();
  setAudioMode('demo');
}

async function startMic() {
  if (state.audioMode === 'mic') { startDemo(); return; }
  audioNote.textContent = '正在请求麦克风权限…';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    stopAudioSources();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.72;
    src.connect(an);
    audio.ctx = ctx; audio.analyser = an; audio.data = new Uint8Array(an.frequencyBinCount);
    audio.prev = new Uint8Array(an.frequencyBinCount); audio.stream = stream;
    setAudioMode('mic');
    state.energy = 0; state.pulse = 0;
  } catch (e) {
    console.warn('[micro-realm] microphone unavailable', e);
    setAudioMode('demo');
    audioNote.textContent = '麦克风不可用或未授权，继续演示律动。';
  }
}

async function startFile(file) {
  if (!file) return;
  audioNote.textContent = '正在准备音频…';
  try {
    stopAudioSources();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    await ctx.resume();
    const url = URL.createObjectURL(file);
    const el = new Audio(url);
    el.loop = true;
    el.preload = 'auto';
    const src = ctx.createMediaElementSource(el);
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.70;
    src.connect(an);
    an.connect(ctx.destination);
    await el.play();
    audio.ctx = ctx; audio.analyser = an; audio.data = new Uint8Array(an.frequencyBinCount);
    audio.prev = new Uint8Array(an.frequencyBinCount); audio.el = el; audio.url = url;
    setAudioMode('file', file.name);
    state.energy = 0; state.pulse = 0;
  } catch (e) {
    console.warn('[micro-realm] file audio failed', e);
    setAudioMode('demo');
    audioNote.textContent = '这个音频没能播放，回到演示律动。';
  }
}

function demoSignal(t) {
  const period = 2.65;
  const p = (t % period) / period;
  const pulse = Math.pow(Math.max(0, 1 - p / 0.17), 1.5);
  const breath = .5 + .5 * Math.sin(t * .41 - 1.1);
  const e = clamp01(.31 + .26 * breath + .16 * pulse);
  const bars = [];
  for (let i = 0; i < 13; i++) {
    const low = i < 4 ? 1 : .62;
    bars.push(clamp01((.14 + .28 * breath) * low + .32 * pulse * Math.pow(.5 + .5 * Math.sin(i * .71 + t * 1.7), 2)));
  }
  return { e, pulse, bars };
}

function readAudio(dt, t) {
  if (state.audioMode === 'demo') {
    const s = demoSignal(t);
    const k = 1 - Math.exp(-dt / .18);
    state.energy += (s.e - state.energy) * k;
    state.pulse = Math.max(s.pulse, state.pulse * Math.exp(-dt * 7.0));
    state.bars.set(s.bars);
    return;
  }
  if (!audio.analyser) {
    state.energy *= Math.exp(-dt * 2.2);
    state.pulse *= Math.exp(-dt * 7);
    state.bars.fill(0);
    return;
  }
  const an = audio.analyser, arr = audio.data, prev = audio.prev, N = an.frequencyBinCount;
  an.getByteFrequencyData(arr);
  let sum = 0, low = 0, flux = 0;
  const lowEnd = Math.floor(N * .16);
  for (let i = 2; i < N; i++) {
    const v = arr[i] / 255;
    sum += v;
    if (i < lowEnd) low += v;
    const d = (arr[i] - prev[i]) / 255;
    if (d > 0) flux += d;
    prev[i] = arr[i];
  }
  const mean = sum / Math.max(1, N - 2);
  const lowMean = low / Math.max(1, lowEnd - 2);
  const targetE = clamp01(mean * 2.15 + lowMean * .58);
  state.energy += (targetE - state.energy) * (1 - Math.exp(-dt / (targetE > state.energy ? .20 : .55)));
  const onset = clamp01((flux / (N - 2)) * 8.8 - .012);
  state.pulse = Math.max(onset, state.pulse * Math.exp(-dt * 6.2));
  for (let i = 0; i < 13; i++) {
    const a = Math.floor(i / 13 * N * .65) + 2;
    const b = Math.max(a + 1, Math.floor((i + 1) / 13 * N * .65) + 2);
    let s = 0;
    for (let j = a; j < b; j++) s += arr[j] / 255;
    state.bars[i] = clamp01(s / Math.max(1, b - a) * 1.6);
  }
}

/* ========================================================================== *
 * UI + growth
 * ========================================================================== */
function stageIndexFor(g) {
  let idx = 0;
  for (let i = 0; i < STAGES.length; i++) if (g >= STAGES[i].at) idx = i;
  return idx;
}

function updateStageUI(force) {
  const idx = stageIndexFor(state.growth);
  if (force || idx !== state.stage) {
    state.stage = idx;
    const st = STAGES[idx];
    document.documentElement.style.setProperty('--accent', st.accent);
    stepEls.forEach((el, i) => {
      el.classList.toggle('on', i === idx);
      el.classList.toggle('done', i < idx);
    });
  }
  const pct = Math.round(state.growth * 100);
  growthPct.textContent = pct + '%';
  railProgress.style.width = (state.growth * 100).toFixed(2) + '%';
}

function updateAudioUI() {
  energyPct.textContent = Math.round(state.energy * 100) + '%';
  for (let i = 0; i < barEls.length; i++) {
    const v = state.bars[i] || 0;
    barEls[i].style.height = (4 + v * 96).toFixed(0) + '%';
    barEls[i].style.opacity = (0.40 + v * .55).toFixed(2);
  }
}

/* ========================================================================== *
 * boot
 * ========================================================================== */
let soilTile = null;

async function boot() {
  const plant = await loadPlant();
  soilTile = await buildSoilTile();
  buildMotes();

  resize();
  applyGrowth(state.growth);
  updateStageUI(true);
  updateAudioUI();

  // debug / sharing hook: __micro.setGrowth(0.77) and __micro.stage('bloom')
  window.__micro = {
    state,
    setGrowth(v) { state.growth = clamp01(Number(v) || 0); applyGrowth(state.growth); updateStageUI(true); },
    stage(name) {
      const st = STAGES.find(s => s.key === name || s.cn === name);
      if (st) this.setGrowth(st.jump);
      return st ? st.jump : null;
    },
    applyGrowth,
    view: orbit,
    lights: { hemi, key: keyLight, fill: fillLight, rim: rimLight },
    renderer, camera, scene,
    setView(theta, phi, radius) {
      if (theta !== undefined) orbit.theta = theta;
      if (phi !== undefined) orbit.phi = phi;
      if (radius !== undefined) orbit.radius = radius;
      orbit.userMoved = true;
      applyCamera();
    },
  };

  setAudioMode('demo');
  resize();

  // stage buttons are also a gentle manual scrub
  stepEls.forEach((el, i) => el.addEventListener('click', () => {
    window.__micro.setGrowth(STAGES[i].jump);
  }));

  document.getElementById('resetBtn').addEventListener('click', () => {
    state.growth = 0; state.pulse = 0; state.energy = 0;
    applyGrowth(0); updateStageUI(true);
  });
  document.getElementById('demoBtn').addEventListener('click', startDemo);
  document.getElementById('micBtn').addEventListener('click', startMic);
  const fileInput = document.getElementById('fileInput');
  document.getElementById('fileBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files && fileInput.files[0]) startFile(fileInput.files[0]); });

  loadingEl.classList.add('hidden');

  // first frame before revealing: avoids a flash of unlit room
  applyGrowth(state.growth);
  renderer.render(scene, camera);
  reveal();

  let prev = performance.now();
  let uiAcc = 0;

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
    prev = now;
    state.time += dt;
    const t = state.time;

    readAudio(dt, t);

    if (state.growth < 1 && state.energy > 0.04) {
      const rate = 0.0022 + state.energy * 0.043 + state.pulse * 0.022;
      state.growth = Math.min(1, state.growth + dt * rate);
    }
    state.complete = state.growth >= 1 - 1e-5;

    applyGrowth(state.growth);
    updateMotes(t, smoothstep(0.62, 0.9, state.growth), dt);

    // Keep the plant mostly still; this tiny drift is camera breathing, not growth.
    orbit.theta += dt * 0.015;

    applyCamera();
    renderer.render(scene, camera);

    uiAcc += dt;
    if (uiAcc >= 0.09) {
      uiAcc = 0;
      updateStageUI(false);
      updateAudioUI();
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // tiny hint on first interaction with the audio dock
  document.querySelector('.audio-card').addEventListener('pointerenter', () => {
    if (state.audioMode === 'demo') audioNote.textContent = '演示律动在驱动它；换麦克风或文件，它就会听你的。';
  }, { once: true });
}

function reveal() {
  document.documentElement.classList.add('ready');
}

function fail(err) {
  console.error(err);
  loadingEl.classList.add('hidden');
  errorEl.hidden = false;
  errorEl.innerHTML = '<div><strong>秘境没有打开</strong><br>请检查 assets/micro-realm/angiosperm.glb 与 texture/textures 是否存在。<br><small>' +
    String(err && err.message || err).replace(/[<>&]/g, '') + '</small></div>';
}

window.addEventListener('resize', resize);
resize();
boot().catch(fail);
