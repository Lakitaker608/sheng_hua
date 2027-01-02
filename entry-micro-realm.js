/* 入口页 · 微观秘境
   第四张小唱片不做黑胶：一片切开的地砖、根系与一株会随着针位生长的被子植物。
   小场景单独建 WebGLRenderer，只有当前展示时才由 entry-records.js 逐帧绘制。 */
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { applySoilStrata } from './micro-soil-strata.js';

const TAU = Math.PI * 2;
const TILE = 8.0;
const SLAB = 0.26;
const SOIL_H = 3.24;
const SOIL_BOTTOM = -SLAB - SOIL_H;
const BLOCK_DEPTH = 4.0;
const SLAB_FRONT = 0.20;
const SLAB_DEPTH = BLOCK_DEPTH + SLAB_FRONT;

const clamp01 = v => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const PART_NAMES = ['Root', 'Stem', 'Leaves_Cotyl', 'Leaves_Low', 'Leaves_Mid', 'Leaves_High', 'Leaves_Top', 'Flower', 'Fruit_C', 'Fruit_D', 'Fruit', 'Seed', 'Branch_A', 'Branch_B', 'Branch_C', 'Branch_D', 'BranchLeaves_A', 'BranchLeaves_B', 'BranchLeaves_C', 'BranchLeaves_D'];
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

function fileTexture(loader, url, srgb, renderer, repeat) {
  return loader.loadAsync(url).then(t => {
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  });
}

function partNameOf(o) {
  let p = o;
  while (p) {
    const n = p.name || '';
    for (const part of PART_NAMES) {
      if (n === part || n.indexOf(part + '_') === 0) return part;
    }
    p = p.parent;
  }
  return '';
}

function buildTile(scene, renderer, soilDiff, soilDisp, topMaps) {
  const soilSideMat = new T.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.105,
    roughness: 0.94, metalness: 0.0, color: 0xf2e4cb,
  });
  const soilTopMat = new T.MeshPhysicalMaterial({
    map: topMaps.diff, bumpMap: topMaps.disp, bumpScale: 0.052,
    normalMap: topMaps.normal, normalScale: new T.Vector2(0.55, 0.55),
    roughnessMap: topMaps.rough, roughness: 1.0,
    metalness: 0.0, color: 0xffffff,
    sheen: 0.42, sheenRoughness: 0.82, sheenColor: new T.Color(0x8f9f69),
    sheenColorMap: topMaps.mask,
  });
  const cutMat = new T.MeshStandardMaterial({
    map: soilDiff, bumpMap: soilDisp, bumpScale: 0.095,
    roughness: 0.93, metalness: 0.0, color: 0xfbf1dc,
  });
  applySoilStrata(soilSideMat);
  applySoilStrata(cutMat);

  const g = new T.Group();
  g.name = 'microRealmTile';

  const slabGeo = new T.BoxGeometry(TILE, SLAB, SLAB_DEPTH);
  const slab = new T.Mesh(slabGeo, [soilSideMat, soilSideMat, soilTopMat, soilSideMat, soilSideMat, soilSideMat]);
  slab.position.set(0, -SLAB / 2, SLAB_FRONT - SLAB_DEPTH / 2);
  slab.castShadow = true; slab.receiveShadow = true;
  g.add(slab);

  const blockGeo = new T.BoxGeometry(TILE, SOIL_H, BLOCK_DEPTH);
  const block = new T.Mesh(blockGeo, [soilSideMat, soilSideMat, soilSideMat, soilSideMat, cutMat, soilSideMat]);
  block.position.set(0, -SLAB - SOIL_H / 2, -BLOCK_DEPTH / 2);
  block.castShadow = true; block.receiveShadow = true;
  g.add(block);

  // top lip / cut line
  const edges = new T.LineSegments(new T.EdgesGeometry(slabGeo, 25),
    new T.LineBasicMaterial({ color: 0xe9d8b3, transparent: true, opacity: 0.24, depthWrite: false }));
  edges.position.copy(slab.position); g.add(edges);

  const strataPts = [], tickPts = [];
  for (const y of [-0.88, -1.48, -2.20, -2.80]) strataPts.push(new T.Vector3(-TILE / 2 + .02, y, .006), new T.Vector3(TILE / 2 - .02, y, .006));
  for (let i = 0; i <= 10; i++) {
    const y = -0.42 - i * .29;
    tickPts.push(new T.Vector3(-TILE / 2 + .04, y, .006), new T.Vector3(-TILE / 2 + (i % 2 ? .25 : .38), y, .006));
  }
  g.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(strataPts),
    new T.LineBasicMaterial({ color: 0xf1deb8, transparent: true, opacity: 0.10, depthWrite: false })));
  g.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(tickPts),
    new T.LineBasicMaterial({ color: 0xf1deb8, transparent: true, opacity: 0.34, depthWrite: false })));

  const brass = new T.MeshStandardMaterial({ color: 0x988563, metalness: 0.55, roughness: 0.46 });
  const postGeo = new T.CylinderGeometry(0.032, 0.032, SOIL_H, 6);
  for (const sx of [-1, 1]) {
    const post = new T.Mesh(postGeo, brass);
    post.position.set(sx * (TILE / 2 - 0.10), -SLAB - SOIL_H / 2, 0.105);
    post.castShadow = true; g.add(post);
  }

  const plinth = new T.Mesh(new T.CylinderGeometry(6.15, 6.34, 0.22, 72),
    new T.MeshStandardMaterial({ color: 0x18251d, roughness: 0.68, metalness: 0.14 }));
  plinth.position.y = SOIL_BOTTOM - 0.11; plinth.receiveShadow = true; plinth.castShadow = true; g.add(plinth);

  const halo = new T.Mesh(new T.RingGeometry(6.38, 6.44, 96),
    new T.MeshBasicMaterial({ color: 0xd3bd8d, transparent: true, opacity: 0.20, side: T.DoubleSide, depthWrite: false }));
  halo.rotation.x = -Math.PI / 2; halo.position.y = SOIL_BOTTOM + 0.011; g.add(halo);

  scene.add(g);
  return g;
}

/**
 * Build the miniature micro-realm scene used by the fourth entry card.
 * Returns the same shape as makeRecord's result, plus kind:'micro'.
 */
export async function makeMicroRealmRecord(canvas, duration) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(30, 1, 0.1, 100);
  const targetY = -0.12;
  {
    const theta = 0.43, phi = 1.30, radius = 17.2;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    camera.position.set(radius * sp * Math.sin(theta), targetY + radius * cp, radius * sp * Math.cos(theta));
    camera.lookAt(0, targetY, 0);
  }

  const hemi = new T.HemisphereLight(0xdce8cb, 0x261a12, 4.5);
  scene.add(hemi);
  const key = new T.DirectionalLight(0xfff1d5, 8.0);
  key.position.set(5.5, 9.5, 6.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 7, bottom: -4.8, near: 1, far: 28 });
  key.shadow.bias = -0.0005; key.shadow.normalBias = 0.018;
  scene.add(key);
  const fill = new T.DirectionalLight(0xa7c4b2, 1.7); fill.position.set(-6, 5, 2); scene.add(fill);
  const rim = new T.DirectionalLight(0xffc49b, 2.2); rim.position.set(-2, 5, -7); scene.add(rim);

  const loader = new T.TextureLoader();
  const [soilDiff, soilDisp, topDiff, topDisp, topNormal, topRough, topMask] = await Promise.all([
    fileTexture(loader, './texture/textures/forest_ground_06_diff_2k.jpg', true, renderer, 2.35),
    fileTexture(loader, './texture/textures/forest_ground_06_disp_2k.png', false, renderer, 2.35),
    fileTexture(loader, './texture/textures/textures/sparse_grass_diff_2k.jpg', true, renderer, 2.8),
    fileTexture(loader, './texture/textures/textures/sparse_grass_disp_2k.png', false, renderer, 2.8),
    fileTexture(loader, './texture/textures/textures/sparse_grass_nor_gl_2k.png', false, renderer, 2.8),
    fileTexture(loader, './texture/textures/textures/sparse_grass_rough_2k.png', false, renderer, 2.8),
    fileTexture(loader, './texture/textures/textures/sparse_grass_mask_2k.png', true, renderer, 2.8),
  ]);
  const topMaps = { diff: topDiff, disp: topDisp, normal: topNormal, rough: topRough, mask: topMask };
  for (const t of Object.values(topMaps)) t.repeat.set(2.8, 1.47);

  const diorama = new T.Group();
  scene.add(diorama);
  buildTile(diorama, renderer, soilDiff, soilDisp, topMaps);

  const gltf = await new GLTFLoader().loadAsync('./assets/micro-realm/angiosperm.glb');
  const plant = gltf.scene;
  plant.name = 'microRealmPreviewPlant';
  plant.position.z = 0.055;
  diorama.add(plant);

  const parts = {};
  for (const n of PART_NAMES) parts[n] = { root: null, morphs: [] };
  plant.traverse(o => {
    if (o.name) for (const n of PART_NAMES) if (o.name === n) parts[n].root = o;
  });
  plant.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    o.castShadow = true; o.receiveShadow = true;
    const pn = partNameOf(o);
    if (!pn) return;
    if (!parts[pn].root) {
      let r = o;
      while (r.parent && r.parent !== plant && !PART_NAMES.includes(r.parent.name)) r = r.parent;
      parts[pn].root = r;
    }
    if (o.morphTargetDictionary && o.morphTargetInfluences) {
      const e = { dict: o.morphTargetDictionary, infl: o.morphTargetInfluences };
      if (pn === 'Flower') e.bloom = o.morphTargetDictionary.Bloom;
      else e.grow = o.morphTargetDictionary.Grow;
      parts[pn].morphs.push(e);
    }
  });

  function setGrow(part, v) {
    const p = parts[part];
    if (!p) return;
    for (const m of p.morphs) if (m.grow !== undefined) m.infl[m.grow] = v;
  }

  function applyGrowth(g) {
    g = clamp01(g);
    setGrow('Root', smooth(GATES.Root[0], GATES.Root[1], g));
    setGrow('Stem', smooth(GATES.Stem[0], GATES.Stem[1], g));
    setGrow('Leaves_Cotyl', smooth(GATES.Leaves_Cotyl[0], GATES.Leaves_Cotyl[1], g));
    setGrow('Leaves_Low', smooth(GATES.Leaves_Low[0], GATES.Leaves_Low[1], g));
    setGrow('Leaves_Mid', smooth(GATES.Leaves_Mid[0], GATES.Leaves_Mid[1], g));
    setGrow('Leaves_High', smooth(GATES.Leaves_High[0], GATES.Leaves_High[1], g));
    setGrow('Leaves_Top', smooth(GATES.Leaves_Top[0], GATES.Leaves_Top[1], g));
    ['A', 'B', 'C', 'D'].forEach((key, i) => {
      setGrow('Branch_' + key, smooth(.42 + i * .035, .64 + i * .035, g));
      setGrow('BranchLeaves_' + key, smooth(.48 + i * .035, .70 + i * .035, g));
    });
    for (const m of parts.Flower.morphs) if (m.bloom !== undefined) m.infl[m.bloom] = smooth(GATES.Bloom[0], GATES.Bloom[1], g);
    for (const n of ['Fruit', 'Fruit_C', 'Fruit_D']) setGrow(n, smooth(GATES.Fruit[0], GATES.Fruit[1], g));

    const fr = parts.Flower.root;
    if (fr) {
      const inK = smooth(0.605, 0.725, g);
      const outK = 1 - 0.80 * smooth(0.885, 0.992, g);
      const s = inK * outK;
      fr.scale.setScalar(s);
      fr.visible = s > 0.001;
    }
    for (const n of ['Fruit', 'Fruit_C', 'Fruit_D']) if (parts[n].root) parts[n].root.visible = g > 0.785;
    const sr = parts.Seed.root;
    if (sr) {
      const ss = 1 - smooth(0.055, 0.205, g);
      sr.scale.setScalar(ss);
      sr.visible = ss > 0.001;
    }
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth || 600);
    const h = Math.max(1, canvas.clientHeight || w);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);

  const DUR = duration || 6;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function animate(t) {
    if (reduced) {
      applyGrowth(0.95);
      diorama.rotation.y = 0.05;
      return;
    }
    // one 12-second real loop: slow root → bloom → fruit → ease back to seed
    const phase = (t / DUR) % 1;
    const bell = 0.5 - 0.5 * Math.cos(phase * TAU);
    applyGrowth(0.05 + 0.93 * bell);
    diorama.rotation.y = Math.sin(phase * TAU) * 0.16;
  }

  // first pose so a still frame / error fallback isn't an empty heap
  applyGrowth(0.95);
  animate(0);

  return { kind: 'micro', renderer, scene, camera, animate };
}
