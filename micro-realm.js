import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { applySoilStrata } from './micro-soil-strata.js';

/* ========================================================================== *
 * 微观秘境 / MICRO REALM
 * Sound-grown angiosperm: root -> sprout -> leaf -> bloom -> fruit.
 * Geometry + shape keys are authored in Blender (tools/blender_micro_realm.py).
 * Shape keys are max-shape targets; live band energies drive five independent
 * organ channels and four secondary branches. No baked animation timeline.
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

// Manual stage previews set the five physiological channels directly. Growth
// itself never reads a scalar "progress" value.
const STAGE_SNAPSHOTS = [
  { root: .34, stem: 0, leaf: 0, bloom: 0, fruit: 0, branch: [0, 0, 0, 0] },
  { root: .72, stem: .32, leaf: .04, bloom: 0, fruit: 0, branch: [0, 0, 0, 0] },
  { root: .95, stem: .82, leaf: .42, bloom: .02, fruit: 0, branch: [.18, .08, 0, 0] },
  { root: 1, stem: 1, leaf: .92, bloom: .82, fruit: .02, branch: [.72, .58, .44, .22] },
  { root: 1, stem: 1, leaf: 1, bloom: 1, fruit: .58, branch: [1, 1, 1, .88] },
];
const FULL_BIO = { root: 1, stem: 1, leaf: 1, bloom: 1, fruit: 1, branch: [1, 1, 1, 1] };
const BRANCH_KEYS = ['A', 'B', 'C', 'D'];
const FRUIT_NAMES = ['Fruit', 'Fruit_C', 'Fruit_D'];

function freshBio() {
  return { root: 0, stem: 0, leaf: 0, bloom: 0, fruit: 0, branch: [0, 0, 0, 0] };
}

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
const organFills = Array.from(document.querySelectorAll('.step .organ-fill'));
const branchRead = document.getElementById('branchRead');

const params = new URLSearchParams(location.search);
const startGrowth = clamp01(parseFloat(params.get('growth') || '0') || 0);

const state = {
  growth: 0,
  energy: 0,
  pulse: 0,
  bars: new Float32Array(13),
  stage: -1,
  complete: false,
  audioMode: 'demo',
  time: 0,
  bio: freshBio(),
  features: {
    low: 0, mid: 0, high: 0, air: 0,
    lowSlow: 0, midSlow: 0, highSlow: 0, airSlow: 0,
    energySlow: 0, pulseAvg: 0,
  },
  traits: { brightness: 0, busy: 0 },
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
 * soil tile -- sparse_grass PBR on the top skin; forest_ground_06 in the cut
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
  const [soilDiff, soilDisp, topDiff, topDisp, topNormal, topRough, topMask] = await Promise.all([
    loadTexAsync(tl, './texture/textures/forest_ground_06_diff_2k.jpg', true),
    loadTexAsync(tl, './texture/textures/forest_ground_06_disp_2k.png', false),
    loadTexAsync(tl, './texture/textures/textures/sparse_grass_diff_2k.jpg', true),
    loadTexAsync(tl, './texture/textures/textures/sparse_grass_disp_2k.png', false),
    loadTexAsync(tl, './texture/textures/textures/sparse_grass_nor_gl_2k.png', false),
    loadTexAsync(tl, './texture/textures/textures/sparse_grass_rough_2k.png', false),
    loadTexAsync(tl, './texture/textures/textures/sparse_grass_mask_2k.png', true),
  ]);
  soilDiff.repeat.set(2.35, 2.35);
  soilDisp.repeat.set(2.35, 2.35);

  // The sparse-grass reference plane is 2 x 2 m with one tile. Our top skin
  // is 8 x 4.2 m, so keep near-square tiles while allowing a slightly broader
  // patch than the reference to read as ground, not wallpaper.
  const TOP_REPEAT_X = 2.8, TOP_REPEAT_Y = 1.47;
  for (const t of [topDiff, topDisp, topNormal, topRough, topMask]) t.repeat.set(TOP_REPEAT_X, TOP_REPEAT_Y);

  const soilSideMat = new THREE.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.105,
    roughness: 0.94, metalness: 0.0, color: 0xf2e4cb,
  });
  const soilTopMat = new THREE.MeshPhysicalMaterial({
    map: topDiff, bumpMap: topDisp, bumpScale: 0.052,
    normalMap: topNormal, normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: topRough, roughness: 1.0,
    metalness: 0.0, color: 0xffffff,
    // Blender wires the grass mask into subsurface scale. Three's standard
    // material cannot do per-map SSS, so carry that signal as a subtle green
    // grazing sheen on the blades.
    sheen: 0.42, sheenRoughness: 0.82, sheenColor: new THREE.Color(0x8f9f69),
    sheenColorMap: topMask,
  });
  const cutMat = new THREE.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.095,
    roughness: 0.93, metalness: 0.0, color: 0xfbf1dc,
  });
  applySoilStrata(soilSideMat);
  applySoilStrata(cutMat);

  const g = new THREE.Group();
  g.name = 'soilTile';

  // top slab: full square surface
  const slabGeo = new THREE.BoxGeometry(TILE, SLAB, SLAB_DEPTH);
  const slab = new THREE.Mesh(slabGeo, [soilSideMat, soilSideMat, soilTopMat, soilSideMat, soilSideMat, soilSideMat]);
  slab.position.set(0, -SLAB / 2, SLAB_FRONT - SLAB_DEPTH / 2);
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);
  g.userData.topMesh = slab;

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

  // measurement ticks on the cut face; the horizon seams themselves are
  // drawn by the soil-strata material patch so they can follow the texture.
  const tickPts = [];
  const zCut = 0.006;
  for (let i = 0; i <= 10; i++) {
    const y = -0.42 - i * .29;
    tickPts.push(new THREE.Vector3(-TILE / 2 + .04, y, zCut), new THREE.Vector3(-TILE / 2 + (i % 2 ? .25 : .38), y, zCut));
  }
  const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts),
    new THREE.LineBasicMaterial({ color: 0xf1deb8, transparent: true, opacity: 0.34, depthWrite: false }));
  g.add(ticks);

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
 * pollen: runtime particles, emitted only after the bloom opens
 * ========================================================================== */
let pollen = null;
function buildPollen() {
  const N = 56;
  const pos = new Float32Array(N * 3).fill(-999);
  const vel = new Float32Array(N * 3);
  const life = new Float32Array(N);
  const span = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: .062, map: softDotTexture(), color: 0xf6d9a7, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 5;
  pts.visible = false;
  scene.add(pts);
  pollen = { pts, pos, vel, life, span, next: 0, acc: 0, anchor: new THREE.Vector3(), N };
}

function resetPollen() {
  if (!pollen) return;
  pollen.life.fill(0);
  pollen.pos.fill(-999);
  pollen.pts.geometry.attributes.position.needsUpdate = true;
  pollen.pts.material.opacity = 0;
  pollen.pts.visible = false;
  pollen.next = 0; pollen.acc = 0;
}

function updatePollen(dt, t) {
  if (!pollen) return;
  const bloomK = smoothstep(.06, .66, state.bio.bloom);
  pollen.pts.visible = bloomK > .01;
  if (!pollen.pts.visible) return;

  const fr = parts.Flower.root;
  if (fr) fr.getWorldPosition(pollen.anchor);

  const f = state.features;
  pollen.acc += dt * bloomK * (1.0 + f.high * 12 + state.pulse * 20 + f.air * 5);
  let emit = Math.min(8, Math.floor(pollen.acc));
  pollen.acc -= emit;
  while (emit-- > 0) {
    let k = pollen.next % pollen.N;
    pollen.next = (pollen.next + 1) % pollen.N;
    const j = k * 3;
    const az = Math.random() * Math.PI * 2;
    const rad = Math.random() * .13;
    pollen.pos[j] = pollen.anchor.x + Math.cos(az) * rad;
    pollen.pos[j + 1] = pollen.anchor.y - .01 + Math.random() * .08;
    pollen.pos[j + 2] = pollen.anchor.z + Math.sin(az) * rad;
    pollen.vel[j] = Math.cos(az) * (.03 + Math.random() * .09);
    pollen.vel[j + 1] = .13 + Math.random() * .24;
    pollen.vel[j + 2] = Math.sin(az) * (.03 + Math.random() * .09);
    pollen.span[k] = pollen.life[k] = 2.2 + Math.random() * 2.9;
  }

  for (let i = 0; i < pollen.N; i++) {
    if (pollen.life[i] <= 0) continue;
    pollen.life[i] -= dt;
    const j = i * 3;
    if (pollen.life[i] <= 0) {
      pollen.pos[j + 1] = -999;
      continue;
    }
    pollen.vel[j + 1] -= .008 * dt;
    pollen.pos[j] += (pollen.vel[j] + Math.sin(t * 1.9 + i * 1.31) * .018) * dt;
    pollen.pos[j + 1] += pollen.vel[j + 1] * dt;
    pollen.pos[j + 2] += (pollen.vel[j + 2] + Math.cos(t * 1.5 + i * 2.03) * .018) * dt;
  }
  pollen.pts.geometry.attributes.position.needsUpdate = true;
  pollen.pts.material.opacity = bloomK * (.22 + .20 * clamp01(state.pulse * 2 + f.high * .7));
}

/* ========================================================================== *
 * audio-driven live layer: flutter, tint and slight azimuth variation
 * ========================================================================== */
function updateLeafLife(t) {
  flutter.time.value = t;
  const f = state.features;
  flutter.gust.value = clamp01(.70 * f.mid + .25 * f.midSlow + .55 * state.pulse + .20 * f.air)
    * (.70 + .60 * state.traits.busy);
}

function updateTint() {
  const bright = state.traits.brightness;
  const busy = state.traits.busy;

  for (const e of plantTint.leaves) {
    e.mat.color.copy(e.base).offsetHSL((bright - .15) * .09, (busy - .20) * .20, (bright - .15) * .045);
  }
  for (const e of plantTint.petals) {
    e.mat.color.copy(e.base).offsetHSL((bright - .15) * .13 + (busy - .20) * .045, (busy - .20) * .08, 0);
  }
  for (const e of plantTint.fruits) {
    e.mat.color.copy(e.base).offsetHSL((busy - .20) * .055, (bright - .15) * .07, 0);
  }

  // Same audio signature, slightly different leaf azimuths and branch angles.
  const yaw = (bright - .15) * .32 + (busy - .20) * .12;
  const leafNames = ['Leaves_Cotyl', 'Leaves_Low', 'Leaves_Mid', 'Leaves_High', 'Leaves_Top'];
  leafNames.forEach((n, i) => {
    const r = parts[n].root;
    if (r) r.rotation.y = yaw * [.30, .55, .80, .98, 1.05][i];
  });
  for (let i = 0; i < 4; i++) {
    const y = 0; // 侧花/花梗已烘入 Flower 网格，枝不能再随机 yaw，否则与花错位
    const br = parts['Branch_' + BRANCH_KEYS[i]].root;
    const bl = parts['BranchLeaves_' + BRANCH_KEYS[i]].root;
    if (br) br.rotation.y = y;
    if (bl) bl.rotation.y = y;
  }
}

/* ========================================================================== *
 * load the Blender-authored angiosperm
 * ========================================================================== */
const PART_NAMES = ['Root', 'Stem', 'Leaves_Cotyl', 'Leaves_Low', 'Leaves_Mid', 'Leaves_High', 'Leaves_Top', 'Flower', 'Fruit_C', 'Fruit_D', 'Fruit', 'Seed', 'Branch_A', 'Branch_B', 'Branch_C', 'Branch_D', 'BranchLeaves_A', 'BranchLeaves_B', 'BranchLeaves_C', 'BranchLeaves_D'];
const parts = {};
for (const n of PART_NAMES) parts[n] = { root: null, morphs: [] };

const plantTint = { leaves: [], petals: [], fruits: [] };
const seenPlantMats = new Set();
const flutter = { time: { value: 0 }, gust: { value: 0 } };

function addLeafFlutter(m) {
  m.onBeforeCompile = shader => {
    shader.uniforms.uMrTime = flutter.time;
    shader.uniforms.uMrGust = flutter.gust;
    shader.vertexShader = 'uniform float uMrTime;\nuniform float uMrGust;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float mrPhase = position.x * 2.1 + position.z * 2.7 + position.y * 1.6;
      float mrAmp = uMrGust * (0.020 + 0.032 * smoothstep(0.5, 3.2, position.y));
      transformed.x += sin(uMrTime * 2.05 + mrPhase) * mrAmp;
      transformed.z += cos(uMrTime * 1.73 + mrPhase * 1.3) * mrAmp * .65;
    `);
  };
  m.needsUpdate = true;
}

function collectPlantMaterial(m) {
  if (!m || seenPlantMats.has(m)) return;
  seenPlantMats.add(m);
  const name = m.name || '';
  const entry = { mat: m, base: m.color.clone() };
  if (name.startsWith('mr_leaf') || name === 'mr_vein') {
    plantTint.leaves.push(entry);
    addLeafFlutter(m);
  } else if (name.startsWith('mr_petal')) {
    plantTint.petals.push(entry);
  } else if (name.startsWith('mr_fruit')) {
    plantTint.fruits.push(entry);
  }
}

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

  // 枝 B / C / D 的侧花花瓣材质（mr_petal2/3/4）：果实接管这三个花位时
  // 让花瓣分别淡出；顶部主花保持开放，不再为主干顶端的果实让位。
  window.__fruitPetals = [];
  plant.traverse(o => {
    if (!o.isMesh || !o.material) return;
    if (/^mr_petal[234]$/i.test(o.material.name || '') && !window.__fruitPetals.includes(o.material)) {
      window.__fruitPetals.push(o.material);
    }
  });

  // 柿子果皮：仿 hero 的蜡质 / 透肉感（降低粗糙度 + 微弱暖橙自发光）
  plant.traverse(o => {
    if (!o.isMesh || !o.material) return;
    if (/mr_fruit/i.test(o.material.name || '')) {
      o.material.roughness = 0.24;
      o.material.metalness = 0;
      if (o.material.emissive) {
        o.material.emissive.setHex(0xff7b22);
        o.material.emissiveIntensity = 0.12;
      }
      o.material.needsUpdate = true;
    }
  });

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
      collectPlantMaterial(m);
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

/* ========================================================================== *
 * ground dressing: fallen leaves, stones, mushrooms, grass and moss
 * Built only after the soil tile exists; every footprint is a circle on the
 * top face, so unlike the old timed placement a slow texture load can never
 * leave the ground half-populated. The full yellow surface is sampled, not a
 * small ellipse around the plant, and every category shares one occupancy
 * list to keep their footprints disjoint.
 * ========================================================================== */
function buildGroundDetails(plant) {
  const topMesh = soilTile && soilTile.userData.topMesh;
  if (!topMesh) { console.warn('[ground details] soil top is not ready'); return; }
  topMesh.updateMatrixWorld(true);

  // Deterministic dressing keeps the layout stable across reloads and lets
  // the geometry audit below reproduce exactly the same packing every time.
  let seed = 0x5eedc0de;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = arr => arr[Math.floor(rnd() * arr.length)];

  const litter = new THREE.Group();
  litter.name = 'fallenLeaves';
  const details = new THREE.Group();
  details.name = 'groundDetails';
  const stonesGroup = new THREE.Group();
  stonesGroup.name = 'groundStones';
  const fungiGroup = new THREE.Group();
  fungiGroup.name = 'groundMushrooms';
  const grassGroup = new THREE.Group();
  grassGroup.name = 'groundGrassTufts';
  const mossGroup = new THREE.Group();
  mossGroup.name = 'groundMoss';
  details.add(stonesGroup, fungiGroup, grassGroup, mossGroup);

  // Read the colour that the top material actually shows. Sampling the
  // repeated texture (not raw BoxGeometry UVs) keeps placement on the yellow
  // earth and off the green flecks across the whole 8 x 4.2 m top.
  const topMap = topMesh.material[2].map;
  const S = 512;
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sampleCanvas.height = S;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  sampleCtx.drawImage(topMap.image, 0, 0, S, S);
  const texels = sampleCtx.getImageData(0, 0, S, S).data;
  const yellow = new Uint8Array(S * S);
  let yellowCount = 0;
  for (let i = 0; i < S * S; i++) {
    const k = i * 4;
    if (texels[k] > texels[k + 1] && texels[k + 1] > texels[k + 2] && texels[k] - texels[k + 2] > 25) {
      yellow[i] = 1;
      yellowCount++;
    }
  }

  const ray = new THREE.Raycaster();
  const rayFrom = new THREE.Vector3();
  const rayDown = new THREE.Vector3(0, -1, 0);
  function groundPoint(x, z) {
    rayFrom.set(x, 6, z);
    ray.set(rayFrom, rayDown);
    const hits = ray.intersectObject(topMesh, false);
    for (const h of hits) {
      if (!h.uv || !h.face) continue;
      const normal = h.face.normal.clone().transformDirection(topMesh.matrixWorld);
      if (normal.y < .93) continue;
      const u = h.uv.x * topMap.repeat.x + topMap.offset.x;
      const v = h.uv.y * topMap.repeat.y + topMap.offset.y;
      const uu = ((u % 1) + 1) % 1;
      const vv = ((v % 1) + 1) % 1;
      const ix = Math.min(S - 1, Math.floor(uu * S));
      const iy = Math.min(S - 1, Math.floor((1 - vv) * S));
      if (!yellow[iy * S + ix]) continue;
      return h.point;
    }
    return null;
  }

  // One shared occupancy list for leaves, stones, mushrooms, grass and moss.
  // `radius` is a conservative world-space footprint; `ITEM_GAP` leaves a
  // visible sliver of earth between neighbours instead of touching edges.
  const placed = [];
  const ITEM_GAP = .012;
  const EDGE = .055;
  const PLANT_CLEAR = .16;
  const X0 = -TILE / 2, X1 = TILE / 2;
  const Z0 = -BLOCK_DEPTH, Z1 = SLAB_FRONT;
  const PLANT_Z = .055;

  function clearance(x, z, r) {
    let gap = Math.min(
      x - r - (X0 + EDGE), (X1 - EDGE) - x - r,
      z - r - (Z0 + EDGE), (Z1 - EDGE) - z - r
    );
    gap = Math.min(gap, Math.hypot(x, z - PLANT_Z) - r - PLANT_CLEAR);
    for (const it of placed) {
      gap = Math.min(gap, Math.hypot(x - it.x, z - it.z) - r - it.radius - ITEM_GAP);
    }
    return gap;
  }

  // Best-candidate sprinkling: draw several legal spots on the whole surface
  // and keep the one with the largest free margin. It produces an even,
  // blue-noise-like scatter instead of clumping beside the plant.
  function placeItem(kind, radius, tries = 28) {
    let best = null, bestGap = -Infinity;
    const xa = X0 + EDGE + radius, xb = X1 - EDGE - radius;
    const za = Z0 + EDGE + radius, zb = Z1 - EDGE - radius;
    if (xb <= xa || zb <= za) return null;
    for (let i = 0; i < tries; i++) {
      const x = xa + rnd() * (xb - xa);
      const z = za + rnd() * (zb - za);
      const gap = clearance(x, z, radius);
      if (gap < 0) continue;
      const hit = groundPoint(x, z);
      if (!hit) continue;
      if (gap > bestGap) {
        bestGap = gap;
        best = { kind, radius, x, z, y: hit.y, gap };
      }
    }
    if (!best) return null;
    placed.push(best);
    return best;
  }

  // ---- fallen leaves: an autumn palette and a larger, surface-wide drift ----
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(.05, .105, .22, 0);
  leafShape.quadraticCurveTo(.05, -.105, 0, 0);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 9);
  leafGeo.rotateX(-Math.PI / 2);
  const leafMats = [0x6f4022, 0x844a25, 0x995b2c, 0x79632d, 0x5e5428, 0xa66b36, 0x75422c]
    .map(hex => new THREE.MeshStandardMaterial({ color: hex, roughness: .92, side: THREE.DoubleSide }));
  const LEAF_HALF_LENGTH = .11;
  const LEAF_HALF_WIDTH = .0525;
  const leafBoundingRadius = Math.hypot(LEAF_HALF_LENGTH, LEAF_HALF_WIDTH);

  // ---- stones: cool slate/limestone tones, larger heroes and clear contact
  // shadows. Their scale is baked into the shared unit icosahedron.
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const stoneMats = [0x687170, 0x898c85, 0x9d9280, 0xb8af9d, 0x5f6461]
    .map(hex => new THREE.MeshStandardMaterial({ color: hex, roughness: .86, metalness: .02, flatShading: true }));
  let stonesMade = 0;
  function addStones(count, rMin, rMax) {
    let made = 0;
    for (let attempt = 0; attempt < count * 12 && made < count; attempt++) {
      const rr = rMin + rnd() * (rMax - rMin);
      const sx = .96 + rnd() * .28;
      const sy = .62 + rnd() * .16;
      const sz = .93 + rnd() * .20;
      const radius = rr * Math.max(sx, sy, sz) + .008;
      const site = placeItem('stone', radius, 26);
      if (!site) continue;
      const rock = new THREE.Mesh(rockGeo, pick(stoneMats));
      rock.position.set(site.x, site.y + rr * sy * .58, site.z);
      rock.scale.set(rr * sx, rr * sy, rr * sz);
      rock.rotation.set((rnd() - .5) * .8, rnd() * Math.PI * 2, (rnd() - .5) * .8);
      rock.castShadow = true;
      rock.receiveShadow = true;
      rock.userData.kind = 'stone';
      stonesGroup.add(rock);
      made++;
      stonesMade++;
    }
    return made;
  }
  addStones(6, .17, .225);   // boulders: ~0.36–0.58 m across after facet/scale variation
  addStones(14, .08, .125);  // medium pebbles
  addStones(32, .035, .06);  // small chips

  // ---- mushrooms: enlarged, saturated terracotta caps + cream spots so they
  // do not disappear into the yellow-brown ground like the old beige domes.
  const stemGeo = new THREE.CylinderGeometry(.012, .016, .09, 8);
  const gillGeo = new THREE.CylinderGeometry(.047, .037, .012, 14);
  const capGeo = new THREE.SphereGeometry(.05, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const spotGeo = new THREE.SphereGeometry(.009, 6, 4);
  const stemMat = new THREE.MeshStandardMaterial({ color: 0xf0e1c2, roughness: .78 });
  const gillMat = new THREE.MeshStandardMaterial({ color: 0xc4a178, roughness: .86 });
  const spotMat = new THREE.MeshStandardMaterial({ color: 0xf8e8c5, roughness: .82 });
  const capMats = [0xb74931, 0xd36d3e, 0x9c3d33, 0xc75b2e].map((hex, i) =>
    new THREE.MeshStandardMaterial({ color: hex, roughness: .66, emissive: 0x37120b, emissiveIntensity: .14 + i * .015 }));

  function addMushroom(site, scale, mat) {
    const g = new THREE.Group();
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.position.y = .045;
    const gills = new THREE.Mesh(gillGeo, gillMat);
    gills.position.y = .086;
    const cap = new THREE.Mesh(capGeo, mat);
    cap.position.y = .09;
    cap.scale.y = .58;
    const spots = 4 + Math.floor(rnd() * 4);
    for (let j = 0; j < spots; j++) {
      const theta = .18 + rnd() * 1.04;
      const phi = rnd() * Math.PI * 2;
      const sr = Math.sin(theta);
      const spot = new THREE.Mesh(spotGeo, spotMat);
      spot.position.set(sr * Math.cos(phi) * .0495, Math.cos(theta) * .0505, sr * Math.sin(phi) * .0495);
      cap.add(spot);
    }
    g.add(stem, gills, cap);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.position.set(site.x, site.y, site.z);
    g.scale.setScalar(scale);
    g.rotation.y = rnd() * Math.PI * 2;
    g.userData.kind = 'mushroom';
    g.userData.baseScale = scale;
    fungiGroup.add(g);
  }
  let mushroomsMade = 0;
  for (let attempt = 0; attempt < 16 * 14 && mushroomsMade < 16; attempt++) {
    const scale = 2.35 + rnd() * 1.25;
    // The cream spots protrude a little past the cap surface, so include
    // that ring in the reserved footprint as well.
    const site = placeItem('mushroom', .061 * scale + .008, 28);
    if (!site) continue;
    addMushroom(site, scale, pick(capMats));
    mushroomsMade++;
  }

  // ---- grass: real fan-shaped tufts (a ring of curved blades plus a shorter
  // upright centre), much larger and more legible than the old single sprout.
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-.022, 0);
  bladeShape.quadraticCurveTo(-.020, .52, .012, 1);
  bladeShape.quadraticCurveTo(.014, .45, .022, 0);
  bladeShape.closePath();
  const bladeGeo = new THREE.ShapeGeometry(bladeShape, 5);
  const grassMats = [0x3f682d, 0x527f35, 0x67913e, 0x7da244, 0x4a7536].map(hex =>
    new THREE.MeshStandardMaterial({ color: hex, roughness: .84, side: THREE.DoubleSide }));
  let grassMade = 0;
  for (let attempt = 0; attempt < 28 * 14 && grassMade < 28; attempt++) {
    const bladeCount = 6 + Math.floor(rnd() * 5);
    const specs = [];
    let footprint = 0;
    for (let j = 0; j < bladeCount; j++) {
      const yaw = (j / bladeCount) * Math.PI * 2 + (rnd() - .5) * .55;
      const baseOff = j === 0 ? .003 : .005 + rnd() * .022;
      const height = j === 0 ? .19 + rnd() * .10 : .13 + rnd() * .16;
      const lean = j === 0 ? .05 : .16 + rnd() * .36;
      const width = .85 + rnd() * .55;
      footprint = Math.max(footprint, baseOff + height * Math.sin(lean) + .024 * width + .006);
      specs.push({ yaw, baseOff, height, lean, width, mat: pick(grassMats) });
    }
    const site = placeItem('grass', footprint, 30);
    if (!site) continue;
    const g = new THREE.Group();
    for (const b of specs) {
      const pivot = new THREE.Group();
      pivot.position.set(Math.cos(b.yaw) * b.baseOff, 0, -Math.sin(b.yaw) * b.baseOff);
      pivot.rotation.y = b.yaw;
      const blade = new THREE.Mesh(bladeGeo, b.mat);
      blade.rotation.z = -b.lean;
      blade.scale.set(b.width, b.height, 1);
      blade.castShadow = true;
      blade.receiveShadow = true;
      pivot.add(blade);
      g.add(pivot);
    }
    g.position.set(site.x, site.y, site.z);
    g.userData.kind = 'grass';
    g.userData.baseScale = 1;
    grassGroup.add(g);
    grassMade++;
  }

  // ---- soft moss rosettes: low-growing vegetation also respects the same
  // footprint registry instead of painting over nearby stones or leaves.
  const mossGeo = new THREE.CircleGeometry(1, 10);
  const mossMats = [0x405a2a, 0x536b30, 0x667a38, 0x3b4f2c].map(hex =>
    new THREE.MeshStandardMaterial({ color: hex, roughness: .95, side: THREE.DoubleSide }));
  let mossMade = 0;
  for (let attempt = 0; attempt < 7 * 18 && mossMade < 7; attempt++) {
    const patchR = .105 + rnd() * .06;
    const site = placeItem('moss', patchR + .008, 26);
    if (!site) continue;
    const patch = new THREE.Group();
    patch.position.set(site.x, site.y, site.z);
    patch.userData.kind = 'moss';
    patch.userData.baseScale = 1;
    for (let j = 0; j < 7; j++) {
      const ang = rnd() * Math.PI * 2;
      const off = rnd() * Math.max(0, patchR - .04);
      const discR = Math.min(.028 + rnd() * .03, Math.max(.016, patchR - off - .008));
      const disc = new THREE.Mesh(mossGeo, pick(mossMats));
      disc.position.set(Math.cos(ang) * off, .003 + j * .0007, Math.sin(ang) * off);
      disc.rotation.x = -Math.PI / 2;
      disc.scale.setScalar(discR);
      disc.receiveShadow = true;
      patch.add(disc);
    }
    mossGroup.add(patch);
    mossMade++;
  }

  // Fill all the gaps left by the larger features with a generous drift of
  // leaves. Placing them last is deliberate: there are many of them, so if
  // they went first their bounding circles would crowd out mushrooms/grass.
  const LEAF_TARGET = 150;
  let leavesMade = 0;
  for (let attempt = 0; attempt < LEAF_TARGET * 20 && leavesMade < LEAF_TARGET; attempt++) {
    const scale = .88 + rnd() * .66;
    const radius = leafBoundingRadius * scale + .007;
    const site = placeItem('leaf', radius, 36);
    if (!site) continue;
    const angle = rnd() * Math.PI * 2;
    const dx = Math.cos(angle), dz = -Math.sin(angle);
    const leaf = new THREE.Mesh(leafGeo, pick(leafMats));
    // The shape starts at its stem end; offset it so `site` is the centre of
    // the same bounding circle that the occupancy list reserved.
    leaf.position.set(site.x - LEAF_HALF_LENGTH * scale * dx, site.y + .004, site.z - LEAF_HALF_LENGTH * scale * dz);
    leaf.rotation.y = angle;
    leaf.scale.setScalar(scale);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    leaf.userData.kind = 'leaf';
    litter.add(leaf);
    leavesMade++;
  }

  litter.visible = false;
  details.visible = true;
  fungiGroup.visible = false;
  grassGroup.visible = false;
  mossGroup.visible = false;
  window.__used = placed.map(p => [p.x, p.z]);
  window.__groundItems = placed;
  window.__litter = litter;
  window.__ground = details;
  window.__groundLife = {
    stones: stonesGroup,
    fungi: fungiGroup,
    grass: grassGroup,
    moss: mossGroup,
    progress: 0,
  };
  scene.add(litter, details);

  // Geometry audit for quick verification: no overlapping footprints, every
  // centre is on the sampled yellow texture, and placements span the tile.
  const counts = {};
  for (const it of placed) counts[it.kind] = (counts[it.kind] || 0) + 1;
  let minPairGap = Infinity, overlappingPairs = 0;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i], b = placed[j];
      const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.radius - b.radius;
      if (gap < minPairGap) minPairGap = gap;
      if (gap < -.0001) overlappingPairs++;
    }
  }
  const audit = {
    seed: '0x5eedc0de',
    counts,
    total: placed.length,
    minPairGap: Number(minPairGap.toFixed(4)),
    overlappingPairs,
    yellowPixelFraction: Number((yellowCount / (S * S)).toFixed(3)),
    extent: {
      x: [Number(Math.min(...placed.map(p => p.x - p.radius)).toFixed(2)), Number(Math.max(...placed.map(p => p.x + p.radius)).toFixed(2))],
      z: [Number(Math.min(...placed.map(p => p.z - p.radius)).toFixed(2)), Number(Math.max(...placed.map(p => p.z + p.radius)).toFixed(2))],
    },
  };
  window.__groundAudit = audit;
  console.log('[ground details]', JSON.stringify(audit));
}

// Stones are permanent fixtures. Mushrooms, grass and moss stay dormant through
// the root stage, then scale up continuously from the first sprout frame. The
// square-root age curve spans sprout -> fruit: already visible as small young
// growth in the sprout stage, then steadily larger without finishing too early.
function updateGroundLife(b) {
  const life = window.__groundLife;
  if (!life) return;
  const age = clamp01((bioProgress(b) - .055) / .945);
  const growth = b.stem > .10 ? Math.sqrt(age) : 0;
  life.progress = growth;
  life.fungi.visible = growth > .001;
  life.grass.visible = growth > .001;
  life.moss.visible = growth > .001;
  for (const g of life.fungi.children) g.scale.setScalar(g.userData.baseScale * growth);
  for (const g of life.grass.children) g.scale.setScalar(g.userData.baseScale * growth);
  for (const g of life.moss.children) g.scale.setScalar(g.userData.baseScale * growth);
}

function setGrow(part, value) {
  const p = parts[part];
  if (!p) return;
  for (const m of p.morphs) if (m.grow !== undefined) m.infl[m.grow] = value;
}

function bioProgress(b) {
  return clamp01(.10 * b.root + .15 * b.stem + .22 * b.leaf + .25 * b.bloom + .28 * b.fruit);
}

function bioStage(b) {
  if (b.fruit > .04) return 4;
  if (b.bloom > .10) return 3;
  if (b.leaf > .18) return 2;
  if (b.stem > .10) return 1;
  return 0;
}

function applyPhysiology() {
  if (!window.__dbgT || performance.now() - window.__dbgT > 1500) {
    window.__dbgT = performance.now();
    const _ba = parts.Branch_A && parts.Branch_A.morphs && parts.Branch_A.morphs[0];
    console.log('[mr] bloom', state.bio.bloom, 'branch', state.bio.branch.map(v => v.toFixed(2)).join(','),
      'Branch_A grow infl', _ba ? _ba.infl[_ba.grow] : 'n/a');
  }

  const b = state.bio, f = state.features;
  setGrow('Root', smoothstep(0, .96, b.root));
  setGrow('Stem', smoothstep(.015, .95, b.stem));
  setGrow('Leaves_Cotyl', smoothstep(.02, .24, b.leaf));
  setGrow('Leaves_Low', smoothstep(.06, .42, b.leaf));
  setGrow('Leaves_Mid', smoothstep(.26, .64, b.leaf));
  setGrow('Leaves_High', smoothstep(.49, .82, b.leaf));
  setGrow('Leaves_Top', smoothstep(.64, .96, b.leaf));

  for (let i = 0; i < 4; i++) {
    // 开花时侧枝必须已经长到位，否则花梗还停在半空（枝未展开）
    const bb = Math.max(b.branch[i], b.bloom > 0.02 ? 1 : 0);
    setGrow('Branch_' + BRANCH_KEYS[i], smoothstep(.02, .92, bb));
    setGrow('BranchLeaves_' + BRANCH_KEYS[i], smoothstep(.08, .86, bb));
  }

  // The blossom opens fully on bright, high-frequency material and eases
  // slightly closed when the room gets dark again.
  const bloom = smoothstep(.03, .88, b.bloom) * (.88 + .12 * clamp01(f.highSlow));
  for (const m of parts.Flower.morphs) if (m.bloom !== undefined) m.infl[m.bloom] = bloom;
  // 三颗果实从枝 B / C / D 的侧花位置长出：只让这三朵侧花的花瓣淡出，
  // 顶部主花保留。三颗果子共用生长通道，但模型里已做成不同大小。
  const _op = 1 - smoothstep(.02, .20, b.fruit);
  for (const _fp of window.__fruitPetals || []) {
    _fp.transparent = true; _fp.opacity = _op; _fp.depthWrite = _op > .5;
    _fp.needsUpdate = true;
  }
  const fruitGrow = smoothstep(.02, .90, b.fruit);
  for (const _fn of FRUIT_NAMES) setGrow(_fn, fruitGrow);
  // 落叶仍在结果期铺开；石子从一开始就在原位，蘑菇、草和苔藓从发芽阶段
  // 起随茎的发育缓慢长大，不再等到结果期才整批出现。
  if (window.__litter) window.__litter.visible = b.fruit > .05;
  if (window.__ground) window.__ground.visible = true;
  updateGroundLife(b);

  // flower bud appears, opens, then shrinks away behind the swelling fruit
  const fr = parts.Flower.root;
  if (fr) {
    const inK = smoothstep(.015, .11, b.bloom);
    // 侧花/花梗和主花同在一个 Flower 网格：outK 会按顶部原点整体缩小 → 侧花滑离枝梢显得悬空
    // 改为花开后保持原尺寸，果实长大到一定阶段直接隐藏
    const s = inK;
    fr.scale.setScalar(s);
    fr.visible = s > .001 && b.fruit < .85;
  }
  const fruitSwell = 1 + (.007 + .018 * f.lowSlow + .010 * state.pulse) * b.fruit;
  for (const _fn of FRUIT_NAMES) {
    const _fr = parts[_fn].root;
    if (!_fr) continue;
    _fr.visible = b.fruit > .035;
    _fr.scale.setScalar(fruitSwell);
  }

  // seed coat: stays until the taproot shoulders in
  const sr = parts.Seed.root;
  if (sr) {
    const ss = 1 - smoothstep(.015, .22, Math.max(b.root, b.stem));
    sr.scale.setScalar(ss);
    sr.visible = ss > .001;
  }
}

function updateBio(dt) {
  const b = state.bio, f = state.features;
  // Fast envelope for the "is there sound right now?" gate; the slow envelopes
  // feed the organ-specific drives and the colour/signature layer.
  const P = smoothstep(.03, .15, state.energy);
  if (P > 0) {
    const low = f.lowSlow, mid = f.midSlow, high = f.highSlow, air = f.airSlow;
    const E = f.energySlow, pa = f.pulseAvg;

    b.root = Math.min(1, b.root + dt * P * .030 * (.30 + 1.10 * low));
    b.stem = Math.min(1, b.stem + dt * P * .025
      * (.40 + .80 * E + .50 * low + .60 * pa) * smoothstep(.18, .62, b.root));
    b.leaf = Math.min(1, b.leaf + dt * P * .022
      * (.30 + .90 * mid + .40 * high) * smoothstep(.25, .68, b.stem));
    b.bloom = Math.min(1, b.bloom + dt * P * .028
      * (.20 + 1.40 * high + .40 * air) * smoothstep(.45, .86, b.leaf));
    b.fruit = Math.min(1, b.fruit + dt * P * .020
      * (.35 + .80 * E + .30 * low) * smoothstep(.50, .92, b.bloom));

    // Four side shoots, staggered up the stem. Each waits for the leaf layer
    // below its node, so they emerge one after another instead of in a row.
    for (let i = 0; i < 4; i++) {
      const stemGate = smoothstep(.15 + i * .08, .38 + i * .08, b.stem);
      const leafGate = smoothstep(.10 + i * .12, .30 + i * .12, b.leaf);
      b.branch[i] = Math.min(1, b.branch[i] + dt * P * .016
        * (.25 + .80 * mid + .50 * pa) * stemGate * leafGate);
    }
  }
  state.growth = bioProgress(b);
}

/* Manual previews / old ?growth= links. A scalar only chooses a snapshot of
   the five channels; it is never read by the normal growth simulation. */
function snapshotFromGrowth(v) {
  v = clamp01(v);
  const xs = [0, .14, .30, .48, .77, .93, 1];
  const ys = [{ root: 0, stem: 0, leaf: 0, bloom: 0, fruit: 0, branch: [0, 0, 0, 0] },
    ...STAGE_SNAPSHOTS, FULL_BIO];
  let k = 0;
  while (k < xs.length - 2 && v > xs[k + 1]) k++;
  const t = clamp01((v - xs[k]) / Math.max(.0001, xs[k + 1] - xs[k]));
  const a = ys[k], c = ys[k + 1];
  return {
    root: a.root + (c.root - a.root) * t,
    stem: a.stem + (c.stem - a.stem) * t,
    leaf: a.leaf + (c.leaf - a.leaf) * t,
    bloom: a.bloom + (c.bloom - a.bloom) * t,
    fruit: a.fruit + (c.fruit - a.fruit) * t,
    branch: a.branch.map((x, i) => x + (c.branch[i] - x) * t),
  };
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
    ? '声音是养分：低频养根，中频长侧枝与叶，高频催花；停下就暂停生长。'
    : mode === 'mic'
      ? '对着麦克风哼唱、拍手或播放音乐：让低、中、高频各喂它一口。'
      : '正在用这个音频的频段、节拍与呼吸驱动这株植物。';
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

const BAND_GAIN = { low: 1.85, mid: 2.35, high: 3.05, air: 3.75 };

function bandLevel(arr, sr, lo, hi) {
  const nyq = Math.max(1, (sr || 48000) * .5);
  const n = arr.length;
  const a = Math.max(1, Math.floor(lo / nyq * (n - 1)));
  const b = Math.max(a + 1, Math.min(n, Math.ceil(hi / nyq * (n - 1)) + 1));
  let s = 0;
  for (let i = a; i < b; i++) s += arr[i];
  return s / Math.max(1, b - a) / 255;
}

function demoSignal(t) {
  const period = 2.65;
  const p = (t % period) / period;
  const pulse = Math.pow(Math.max(0, 1 - p / 0.17), 1.5);
  const breath = .5 + .5 * Math.sin(t * .41 - 1.1);
  const e = clamp01(.31 + .26 * breath + .16 * pulse);

  // The demo is not a metronome: lows stay steady, mids swell with the breath,
  // highs get small sparkles around the beats.
  const low = clamp01(.50 + .15 * breath + .10 * pulse);
  const mid = clamp01(.30 + .12 * breath + .06 * (1 + Math.sin(t * .57 + .5)) + .08 * pulse);
  const high = clamp01(.12 + .04 * (1 + Math.sin(t * .87 + 1.3)) + .16 * pulse);
  const air = clamp01(.06 + .04 * breath + .12 * pulse);

  const bars = [];
  for (let i = 0; i < 13; i++) {
    const lowWeight = i < 4 ? 1 : .62;
    bars.push(clamp01((.14 + .28 * breath) * lowWeight + .32 * pulse * Math.pow(.5 + .5 * Math.sin(i * .71 + t * 1.7), 2)));
  }
  return { e, pulse, bars, low, mid, high, air };
}

function updateFeatures(target, dt) {
  const f = state.features;
  const kFast = 1 - Math.exp(-dt / .14);
  const kSlow = 1 - Math.exp(-dt / 1.8);
  for (const name of ['low', 'mid', 'high', 'air']) {
    f[name] += (target[name] - f[name]) * kFast;
    f[name + 'Slow'] += (f[name] - f[name + 'Slow']) * kSlow;
  }
  f.energySlow += (state.energy - f.energySlow) * kSlow;
  f.pulseAvg += (state.pulse - f.pulseAvg) * (1 - Math.exp(-dt / 2.2));

  const brightness = clamp01(f.highSlow / (f.lowSlow + f.midSlow + f.highSlow + .001));
  state.traits.brightness += (brightness - state.traits.brightness) * kSlow;
  state.traits.busy += (clamp01(f.pulseAvg * 6.0) - state.traits.busy) * kSlow;
}

function readAudio(dt, t) {
  if (state.audioMode === 'demo') {
    const s = demoSignal(t);
    const k = 1 - Math.exp(-dt / .18);
    state.energy += (s.e - state.energy) * k;
    state.pulse = Math.max(s.pulse, state.pulse * Math.exp(-dt * 7.0));
    state.bars.set(s.bars);
    updateFeatures(s, dt);
    return;
  }
  if (!audio.analyser) {
    state.energy *= Math.exp(-dt * 8.0);
    state.pulse *= Math.exp(-dt * 12);
    state.bars.fill(0);
    updateFeatures({ low: 0, mid: 0, high: 0, air: 0 }, dt);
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

  const sr = (audio.ctx && audio.ctx.sampleRate) || 48000;
  updateFeatures({
    low: clamp01(bandLevel(arr, sr, 40, 220) * BAND_GAIN.low),
    mid: clamp01(bandLevel(arr, sr, 300, 1800) * BAND_GAIN.mid),
    high: clamp01(bandLevel(arr, sr, 1800, 6000) * BAND_GAIN.high),
    air: clamp01(bandLevel(arr, sr, 6000, 12000) * BAND_GAIN.air),
  }, dt);
}

/* ========================================================================== *
 * UI + growth
 * ========================================================================== */
function updateStageUI(force) {
  const b = state.bio;
  const idx = bioStage(b);
  if (force || idx !== state.stage) {
    state.stage = idx;
    const st = STAGES[idx];
    document.documentElement.style.setProperty('--accent', st.accent);
    stepEls.forEach((el, i) => {
      el.classList.toggle('on', i === idx);
      el.classList.toggle('done', i < idx);
    });
  }

  const channel = [b.root, b.stem, b.leaf, b.bloom, b.fruit];
  stepEls.forEach((el, i) => {
    el.style.setProperty('--organ', clamp01(channel[i]).toFixed(3));
  });

  const pct = Math.round(state.growth * 100);
  growthPct.textContent = pct + '%';
  railProgress.style.width = (state.growth * 100).toFixed(2) + '%';
  if (branchRead) branchRead.textContent = b.branch.filter(v => v > .70).length;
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
  buildGroundDetails(plant);
  buildMotes();
  buildPollen();

  if (startGrowth > .0001) state.bio = snapshotFromGrowth(startGrowth);
  state.growth = bioProgress(state.bio);
  resize();
  applyPhysiology();
  updateStageUI(true);
  updateAudioUI();
  updateTint();

  function applySnapshot(snapshot) {
    state.bio = {
      root: snapshot.root, stem: snapshot.stem, leaf: snapshot.leaf,
      bloom: snapshot.bloom, fruit: snapshot.fruit,
      branch: snapshot.branch.slice(),
    };
    state.growth = bioProgress(state.bio);
    state.complete = state.bio.fruit >= .995;
    applyPhysiology();
    updateStageUI(true);
  }
  function jumpToStage(i) {
    if (STAGE_SNAPSHOTS[i]) applySnapshot(STAGE_SNAPSHOTS[i]);
  }

  // debug / sharing hook: __micro.bio(), __micro.setGrowth(0.77), __micro.stage('bloom')
  window.__micro = {
    state,
    setGrowth(v) { applySnapshot(snapshotFromGrowth(Number(v) || 0)); },
    stage(name) {
      const i = STAGES.findIndex(s => s.key === name || s.cn === name);
      if (i >= 0) jumpToStage(i);
      return i >= 0 ? i : null;
    },
    bio() { return { ...state.bio, branch: state.bio.branch.slice() }; },
    features() { return { ...state.features }; },
    jumpStage: jumpToStage,
    applyPhysiology,
    advance(seconds) {
      // Demo-mode debug helper for tuning the 2–3 minute timeline without waiting.
      if (state.audioMode !== 'demo') return;
      const n = Math.max(1, Math.round(seconds / .05));
      for (let i = 0; i < n; i++) {
        state.time += .05;
        readAudio(.05, state.time);
        updateBio(.05);
      }
      state.complete = state.bio.fruit >= .995;
      applyPhysiology(); updateStageUI(true);
    },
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

  // stage buttons set a full five-channel snapshot for preview; growth then
  // continues from those channels with whatever is coming into the microphone.
  stepEls.forEach((el, i) => el.addEventListener('click', () => jumpToStage(i)));

  document.getElementById('resetBtn').addEventListener('click', () => {
    state.bio = freshBio();
    state.growth = 0;
    state.complete = false;
    state.pulse = 0; state.energy = 0;
    for (const k of Object.keys(state.features)) state.features[k] = 0;
    state.traits.brightness = 0; state.traits.busy = 0;
    resetPollen();
    applyPhysiology(); updateStageUI(true);
  });
  document.getElementById('demoBtn').addEventListener('click', startDemo);
  document.getElementById('micBtn').addEventListener('click', startMic);
  const fileInput = document.getElementById('fileInput');
  document.getElementById('fileBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files && fileInput.files[0]) startFile(fileInput.files[0]); });

  loadingEl.classList.add('hidden');

  // first frame before revealing: avoids a flash of unlit room
  applyPhysiology();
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
    updateBio(dt);
    state.complete = state.bio.fruit >= .995;

    applyPhysiology();
    updateMotes(t, smoothstep(.05, .70, state.bio.bloom), dt);
    updatePollen(dt, t);
    updateLeafLife(t);

    // 整株轻微摇曳（随风/音量的 gust 放大）
    if (typeof plant !== 'undefined' && plant) {
      const _sw = (.4 + .6 * flutter.gust.value);
      plant.rotation.z = Math.sin(t * .82) * .008 * _sw;
      plant.rotation.x = Math.sin(t * .63 + 1.1) * .005 * _sw;
    }

    // Keep the camera mostly still; this tiny drift is breathing, not growth.
    orbit.theta += dt * 0.015;

    applyCamera();
    renderer.render(scene, camera);

    uiAcc += dt;
    if (uiAcc >= 0.09) {
      uiAcc = 0;
      updateStageUI(false);
      updateAudioUI();
      updateTint();
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // tiny hint on first interaction with the audio dock
  document.querySelector('.audio-card').addEventListener('pointerenter', () => {
    if (state.audioMode === 'demo') audioNote.textContent = '演示律动在驱动它；换麦克风或文件，看它被你的频率长成另一株。';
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
