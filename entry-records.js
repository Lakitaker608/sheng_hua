/* 入口页：四张真正的 3D 唱片（三张 Paper Vinyl + 一张微观秘境剖面）
   复用 vinyl/ 下的 geometry.js / pickup.js / world.js / city-world.js / score.json：
   - 转盘、唱臂、沟槽黑胶来自原 player.js / pickup.js
   - 唱片上的微缩世界来自 world.js（自然风）与 city-world.js（白昼 / 夜景）
   - revealAt 仍按唱针扫过唱盘的方式让世界沿着唱片长出来
   三张唱片各自准备一个小 canvas（scene + camera + renderer）；入口页一次只展示一张，
   只有当前展示的那张才逐帧渲染。 */
import { T, PI, group, mesh, material, cyl, box } from './vinyl/geometry.js';
import { pickup } from './vinyl/pickup.js';
import { buildWorld as buildNatureWorld } from './vinyl/world.js';
import { buildWorld as buildCityWorld } from './vinyl/city-world.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeMicroRealmRecord } from './entry-micro-realm.js';

const score = await fetch('./vinyl/score.json').then(r => r.json());
const cards = Array.from(document.querySelectorAll('.disc-link'));
const DEFS = [
  { kind: 'city', day: true },   // 城市风 · 白昼
  { kind: 'city', day: false },  // 城市风 · 夜景
  { kind: 'nature' },            // 自然风
  { kind: 'micro' },             // 微观秘境
];

/* ---------- 与 vinyl/player.js 同一套转盘时间公式 ---------- */
const cueSeconds = Math.min(.56, score.duration * .14);
const suggestedOpening = Math.min(6, Math.max(2.8, score.duration * .24));
const requestedOpening = Number(score.openingSeconds);
const opening = Math.min(score.duration - cueSeconds,
  Number.isFinite(requestedOpening) && requestedOpening > 0 ? requestedOpening : suggestedOpening);
const braking = opening * .30, cruise = .22;
const fast = (2 * PI + 1.26 - cruise * braking / 2) / (opening - braking / 2);
function angleAt(t) {
  const elapsed = t - cueSeconds, startBrake = opening - braking;
  if (elapsed <= startBrake) return .06 - fast * elapsed;
  const u = Math.min(1, (elapsed - startBrake) / braking);
  const travel = fast * (startBrake + u * braking) + (cruise - fast) * braking * (u ** 3 - .5 * u ** 4);
  return .06 - travel - cruise * Math.max(0, elapsed - opening);
}
const smooth = x => T.MathUtils.smootherstep(x, 0, 1);

/* ---------- 霓虹夜：Quaternius cyberpunk 屋顶 / 街景 / 机器人配件 ----------
   只给夜景唱片加：屋顶天线、电视塔、招牌、空调、路灯、哨兵和飞警。
   原色是 Quaternius 的灰 + 橙；nightTint 把钢件压冷压暗，橙色件 / 眼睛 / 屏幕
   换成夜景的四色霓虹（青 / 品红 / 蓝紫 / 琥珀）并带自发光。 */
const CYBER_DIR = new URL('./assets/quaternius/cyberpunk/', import.meta.url).href;
const cyberLoader = new GLTFLoader();
const cyberCache = new Map();
function cyberGLB(name) {
  let p = cyberCache.get(name);
  if (!p) { p = cyberLoader.loadAsync(CYBER_DIR + encodeURIComponent(name)); cyberCache.set(name, p); }
  return p;
}
const NIGHT_ACCENTS = [0x35e6ff, 0xff2bd6, 0x7a5cff, 0xffb347];

function nightTint(root, accentHex, glows) {
  const accent = new T.Color(accentHex);
  const steel = new T.Color(0x1d2a44);
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const arr = Array.isArray(o.material) ? o.material : [o.material];
    const out = arr.map(src => {
      const mt = src.clone();
      const nm = (mt.name || '').toLowerCase();
      let glow = 0;
      if (/sign/.test(nm)) {
        // 招牌贴图整张当发光贴图，保留原图里的字与色块
        if (mt.map) {
          mt.emissiveMap = mt.map; mt.emissive = new T.Color(0xffffff);
          mt.emissiveIntensity = 1.25; glow = 1.25;
          mt.color.setHex(0xffffff);
        } else {
          // 没有贴图的招牌面（TV Tower / Ac Stacked 上的招牌件）：用霓虹色自发光
          mt.color.copy(accent); mt.emissive = accent.clone();
          mt.emissiveIntensity = 1.05; glow = 1.05;
        }
        mt.side = T.DoubleSide;
      } else if (nm === 'light') {
        mt.color.setHex(0xcdf7ff); mt.emissive = new T.Color(0xa9eeff);
        mt.emissiveIntensity = 2.0; glow = 2.0;
      } else if (nm === 'screen') {
        mt.color.copy(accent); mt.emissive = accent.clone();
        mt.emissiveIntensity = 1.4; glow = 1.4;
      } else if (nm === 'eye' || nm === 'red' || nm === 'material') {
        mt.color.setHex(0xff2bd6); mt.emissive = new T.Color(0xff2bd6);
        mt.emissiveIntensity = 1.6; glow = 1.6;
      } else if (nm === 'lightgreen') {
        mt.color.setHex(0x35e6ff); mt.emissive = new T.Color(0x35e6ff);
        mt.emissiveIntensity = 1.4; glow = 1.4;
      } else if (nm === 'orange' || nm === 'main' || nm === 'material.001') {
        mt.color.copy(accent); mt.emissive = accent.clone();
        mt.emissiveIntensity = 1.15; glow = 1.15;
      } else {
        mt.color.lerp(steel, .50).multiplyScalar(.82);
        if (mt.emissive) { mt.emissive.copy(accent); mt.emissiveIntensity = .055; }
      }
      if (glow > 0) glows.push({ m: mt, base: glow, ph: glows.length * .83 });
      mt.needsUpdate = true;
      return mt;
    });
    o.material = Array.isArray(o.material) ? out : out[0];
  });
}

function nightBBox(root) { root.updateMatrixWorld(true); return new T.Box3().setFromObject(root); }

/* 把道具缩到目标高度（axis='w' 时按水平最大边），底面落到 0，水平居中 */
function nightFit(root, target, axis) {
  root.position.set(0, 0, 0);
  let bb = nightBBox(root);
  const ext = axis === 'w'
    ? Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z)
    : (bb.max.y - bb.min.y);
  root.scale.multiplyScalar(target / Math.max(1e-4, ext));
  bb = nightBBox(root);
  root.position.x -= (bb.min.x + bb.max.x) / 2;
  root.position.z -= (bb.min.z + bb.max.z) / 2;
  root.position.y -= bb.min.y;
  return root;
}

async function dressNeonNight(rotor, revealAt) {
  const baseY = .489;   // 与 city-world 的 deckY(.474) + .015 同高
  const RING_H = [.30, .17, .24, .18, .16, .21, .54, .86, .48, .96, .68, .56];  // 与 city-world.js ringH 同
  const ringAt = i => {
    const a = i / 12 * Math.PI * 2 + Math.PI / 12;
    const rr = (i % 2 === 0) ? 1.25 : 1.70;
    return { x: Math.cos(a) * rr, z: Math.sin(a) * rr, a };
  };
  const props = [], glows = [], mixers = [];
  const jobs = [];
  const accent = i => NIGHT_ACCENTS[i % NIGHT_ACCENTS.length];
  const fail = tag => e => console.warn('[霓虹夜] ' + tag, e && e.message);

  function mount(root, x, z, y, del, rotY) {
    const g = new T.Group();
    g.position.set(x, y, z); g.rotation.y = rotY || 0;
    g.add(root); rotor.add(g);
    props.push({ g, x, z, del });
    return g;
  }

  function addRoof(file, i, target) {
    jobs.push((async () => {
      const gltf = await cyberGLB(file);
      const root = gltf.scene.clone(true);
      nightTint(root, accent(i), glows);
      nightFit(root, target, 'h');
      const r = ringAt(i);
      mount(root, r.x, r.z, baseY + RING_H[i], i * .05 + .04, -r.a);
    })().catch(fail(file)));
  }

  function addSign(nodeName, i, target) {
    jobs.push((async () => {
      const gltf = await cyberGLB('Cyberpunk Signs.glb');
      const src = gltf.scene.getObjectByName(nodeName);
      if (!src) throw new Error('missing ' + nodeName);
      const root = src.clone(true);
      root.position.set(0, 0, 0);
      nightTint(root, accent(i + 1), glows);
      nightFit(root, target, 'h');
      const r = ringAt(i);
      mount(root, r.x, r.z, baseY + RING_H[i], i * .05 + .05, -r.a);
    })().catch(fail(nodeName)));
  }

  /* 屋顶：高楼的电视塔 / 天线，低楼的空调与招牌 */
  addRoof('TV Tower.glb', 9, .48);
  addRoof('Antenna.glb', 7, .34);
  addRoof('Antenna.glb', 10, .28);
  addRoof('Antenna.glb', 8, .24);
  addRoof('Antenna-OuHQCigiUR.glb', 2, .20);
  addRoof('Air Conditioner.glb', 3, .085);
  addRoof('Ac Stacked.glb', 1, .10);
  addRoof('TV.glb', 0, .15);
  addSign('Sign_Corner_3', 6, .26);
  addSign('Sign_Corner_1', 11, .22);
  addSign('Sign_Corner_Small1', 5, .14);
  addSign('Sign_Corner_Small2', 4, .13);

  /* 外圈路灯：两种灯型交替，沿唱片边缘一圈 */
  for (let i = 0; i < 8; i++) {
    const li = i;
    jobs.push((async () => {
      const a = li / 8 * Math.PI * 2 + Math.PI / 8;
      const file = li % 2 === 0 ? 'Streetlight.glb' : 'Streetlight-Wp6Eh4r9VX.glb';
      const gltf = await cyberGLB(file);
      const root = gltf.scene.clone(true);
      nightTint(root, accent(li + 2), glows);
      nightFit(root, li % 2 === 0 ? .30 : .26, 'h');
      mount(root, Math.cos(a) * 2.10, Math.sin(a) * 2.10, baseY, .15 + li * .02, -a + Math.PI / 2);
    })().catch(fail('路灯' + li)));
  }

  /* 地面小灯：一圈小方灯，补外缘的呼吸点 */
  for (let i = 0; i < 6; i++) {
    const li = i;
    jobs.push((async () => {
      const a = li / 6 * Math.PI * 2 + Math.PI / 3;
      const gltf = await cyberGLB('Light Square.glb');
      const root = gltf.scene.clone(true);
      nightTint(root, accent(li), glows);
      nightFit(root, .085, 'h');
      mount(root, Math.cos(a) * 1.92, Math.sin(a) * 1.92, baseY, .12 + li * .02, -a);
    })().catch(fail('地灯' + li)));
  }

  /* 广场哨兵：Robot Enemy Large，站在中央霓虹格上（带 Idle 骨骼动画） */
  jobs.push((async () => {
    const gltf = await cyberGLB('Robot Enemy Large.glb');
    const root = gltf.scene;
    nightTint(root, 0x35e6ff, glows);
    const bb = nightBBox(root);
    const s = .21 / Math.max(.001, bb.max.y - bb.min.y);
    const holder = new T.Group();
    holder.add(root); holder.scale.setScalar(s);
    holder.position.set(-(bb.min.x + bb.max.x) / 2 * s, -bb.min.y * s, -(bb.min.z + bb.max.z) / 2 * s);
    mount(holder, -.72, .62, baseY, .22, .35);
    const clip = gltf.animations.find(a => /idle/i.test(a.name)) || gltf.animations[0];
    if (clip) { const mixer = new T.AnimationMixer(root); mixer.clipAction(clip).play(); mixers.push(mixer); }
  })().catch(fail('哨兵')));

  /* 另一只哨兵：Robot Enemy Legs，与 Large 左右分站广场 */
  jobs.push((async () => {
    const gltf = await cyberGLB('Robot Enemy Legs.glb');
    const root = gltf.scene;
    nightTint(root, 0xff2bd6, glows);
    const bb = nightBBox(root);
    const s = .18 / Math.max(.001, bb.max.y - bb.min.y);
    const holder = new T.Group();
    holder.add(root); holder.scale.setScalar(s);
    holder.position.set(-(bb.min.x + bb.max.x) / 2 * s, -bb.min.y * s, -(bb.min.z + bb.max.z) / 2 * s);
    mount(holder, .72, .62, baseY, .22, -.35);
    const clip = gltf.animations.find(a => /idle/i.test(a.name)) || gltf.animations[0];
    if (clip) { const mixer = new T.AnimationMixer(root); mixer.clipAction(clip).play(); mixers.push(mixer); }
  })().catch(fail('哨兵2')));

  /* 飞警：Robot Enemy Flying，绕中央上空盘旋（带 Idle 骨骼动画） */
  let flyer = null;
  jobs.push((async () => {
    const gltf = await cyberGLB('Robot Enemy Flying.glb');
    const root = gltf.scene;
    nightTint(root, 0xff2bd6, glows);
    const bb = nightBBox(root);
    const s = .34 / Math.max(.001, Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z));
    const holder = new T.Group();
    holder.add(root); holder.scale.setScalar(s);
    holder.position.set(-(bb.min.x + bb.max.x) / 2 * s, -bb.min.y * s, -(bb.min.z + bb.max.z) / 2 * s);
    const g = new T.Group(); rotor.add(g); g.add(holder);
    flyer = { g, r: 1.02, w: .38, ph: 1.9, y: baseY + .62 };
    props.push({ g, x: Math.cos(flyer.ph) * flyer.r, z: Math.sin(flyer.ph) * flyer.r, del: .20 });
    const clip = gltf.animations.find(a => /idle/i.test(a.name)) || gltf.animations[0];
    if (clip) { const mixer = new T.AnimationMixer(root); mixer.clipAction(clip).play(); mixers.push(mixer); }
  })().catch(fail('飞警')));

  await Promise.all(jobs);
  console.info('[霓虹夜] Quaternius 配件 ' + props.length + ' 件（屋顶/招牌/路灯/哨兵/飞警）');

  return (t) => {
    const back = T.MathUtils.smootherstep(t, score.duration - 2.4, score.duration - .15);
    for (const p of props) {
      const a = revealAt(p.x, p.z, t, .24, p.del) * (1 - back);
      p.g.visible = a > .002;
      if (p.g.visible) p.g.scale.setScalar(Math.max(.0001, Math.pow(a, .78)));
    }
    if (flyer) {
      const a = t * flyer.w + flyer.ph;
      flyer.g.position.set(Math.cos(a) * flyer.r, flyer.y + Math.sin(t * 2.1 + flyer.ph) * .05, Math.sin(a) * flyer.r);
      flyer.g.rotation.y = -a + Math.PI / 2;
    }
    for (const m of mixers) m.setTime(t * .9);
    for (const gl of glows) gl.m.emissiveIntensity = gl.base * (.88 + .14 * Math.sin(t * 2.6 + gl.ph));
  };
}

/* ---------- 转盘：几乎照搬 vinyl/player.js（改成可多次调用） ---------- */
function buildTurntable(scene) {
  const fixed = group('Fixed player', scene), rotor = group('Playing disc', scene);
  const lacquer = material('Cream lacquer', 0xd9cfb8, .34, .16);
  const bronze = material('Machined bronze', 0xc39362, .31, .45);
  const edge = material('Iron', 0x333b3d, .44, .27);
  const vinyl = material('Graphite vinyl', 0x282a2e, .27, .27);

  const casing = new T.Shape();
  casing.moveTo(-2.58, -2.36); casing.quadraticCurveTo(-2.89, -2.36, -2.89, -2.01);
  casing.lineTo(-2.89, 1.64); casing.bezierCurveTo(-2.77, 2.60, 2.82, 2.62, 2.97, 1.67);
  casing.lineTo(2.97, -2.04); casing.quadraticCurveTo(2.97, -2.36, 2.61, -2.36); casing.closePath();
  const body = mesh(fixed, new T.ExtrudeGeometry(casing, { depth: .24, bevelEnabled: true, bevelSegments: 3, bevelSize: .067, bevelThickness: .054 }), lacquer, [0, .093, 0]);
  body.rotation.x = -PI / 2;
  for (const x of [-2.23, 2.23]) for (const z of [-1.65, 1.65]) cyl(fixed, edge, [x, .015, z], .19, .17, .14, 40);
  cyl(rotor, edge, [0, .398, 0], 2.61, 2.60, .14, 160);
  cyl(rotor, vinyl, [0, .454, 0], 2.58, 2.58, .040, 160);

  // 沟槽：与 player.js 同一段着色器（圆盘顶面的细环，随视角淡出防摩尔纹）
  vinyl.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 grooveLocal;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n grooveLocal = position;');
    shader.fragmentShader = 'varying vec3 grooveLocal;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float r = length(grooveLocal.xz);
      float cycles = (r - .49) / .030;
      float footprint = max(fwidth(cycles), .0001);
      float mask = smoothstep(.48, .50, r) * (1.0 - smoothstep(2.49, 2.52, r))
                 * smoothstep(.018, .020, grooveLocal.y);
      diffuseColor.rgb *= 1.0 + .19 * cos(6.2831853 * cycles)
                         * (1.0 - smoothstep(.24, .58, footprint)) * mask;
    `);
  };
  cyl(rotor, bronze, [0, .477, 0], .43, .43, .009, 80);
  cyl(rotor, edge, [0, .499, 0], .026, .026, .046, 24);
  const marker = box(rotor, bronze, [2.34, .476, 0], [.115, .003, .015]);
  marker.name = 'Groove index';

  // 台面：不用原来的绿色地板，改成只落一点阴影（跟纸色背景融在一起）
  const ground = new T.Mesh(new T.PlaneGeometry(100, 100), new T.ShadowMaterial({ opacity: .16 }));
  ground.rotation.x = -PI / 2; ground.position.y = -.057;
  ground.receiveShadow = true; ground.castShadow = false;
  fixed.add(ground);

  const arm = pickup(fixed);
  return { fixed, rotor, arm };
}

/* ---------- 一张唱片 = 一个小场景 ---------- */
async function makeRecord(def, idx) {
  const card = cards[idx];
  if (!card) return null;
  const canvas = card.querySelector('canvas');
  if (!canvas) return null;
  if (def.kind === 'micro') return await makeMicroRealmRecord(canvas, score.duration);

  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  // 入口页的唱片是大画幅：允许 1.5x 像素比（上限）让唱臂和沟槽保持清晰，又不至于拖慢集成显卡。
  renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;

  const scene = new T.Scene();
  scene.background = new T.Color(0xfafaf7);
  scene.fog = new T.FogExp2(0xfafaf7, .012);

  scene.add(new T.HemisphereLight(0xfff7e6, 0x8a877d, 1.9));
  {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, '#f6f8fb'); gr.addColorStop(.5, '#faf7ee');
    gr.addColorStop(.52, '#e6e2d7'); gr.addColorStop(1, '#b4b0a4');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
    const tx = new T.CanvasTexture(c);
    tx.mapping = T.EquirectangularReflectionMapping; tx.colorSpace = T.SRGBColorSpace;
    scene.environment = tx;
  }

  const key = new T.DirectionalLight(0xfff1d0, 3.2);
  key.position.set(-3, 6, 3); key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, far: 18 });
  key.shadow.mapSize.set(1024, 1024); key.shadow.normalBias = .008;
  scene.add(key);
  const rim = new T.DirectionalLight(0xb6d9e1, 2.3);
  rim.position.set(3, 3, -3); scene.add(rim);

  // 正方形小 canvas：沿用原 player.js 的机位方向，整体拉远 1.78 倍让整台唱机进画
  const camera = new T.PerspectiveCamera(25, 1, .1, 120);
  camera.position.set(2.05, 3.9, 8.75).multiplyScalar(1.78).add(new T.Vector3(0, .45, 0));
  camera.lookAt(0, .45, 0);
  camera.updateMatrixWorld(true);

  const { rotor, arm } = buildTurntable(scene);

  // 与 player.js 同式：唱针所在方位角 + angleAt → revealAt
  const tip = arm.userData.contact.getWorldPosition(new T.Vector3());
  const needleBearing = Math.atan2(tip.z, tip.x);
  function revealAt(x, z, time, width = .75, delay = 0) {
    const localBearing = Math.atan2(z, x), landAngle = angleAt(cueSeconds);
    const firstPass = T.MathUtils.euclideanModulo(needleBearing - (localBearing - landAngle), 2 * PI);
    const start = firstPass + delay;
    return T.MathUtils.smootherstep(landAngle - angleAt(time), start, start + width);
  }

  const deckY = .474;
  let animate;
  if (def.kind === 'city') {
    animate = await buildCityWorld({ rotor, score, deckY, revealAt, scene, day: !!def.day });
    if (!def.day) {
      // 夜景：city-world 会把整块画布染成深夜蓝（原本是全屏页面）；这里保持入口页的纸色底：
      // 每帧在它更新完之后，把 background / fog 改回纸色，夜里靠霓虹楼群与灯来读。
      const inner = animate;
      let props = null;
      try { props = await dressNeonNight(rotor, revealAt); }
      catch (e) { console.warn('[霓虹夜] 配件加载失败：', e && e.message); }
      animate = (t, opts) => {
        inner(t, opts);
        if (props) props(t, opts);
        if (scene.background && scene.background.setHex) scene.background.setHex(0xfafaf7);
        if (scene.fog && scene.fog.color) scene.fog.color.setHex(0xfafaf7);
      };
    }
  } else {
    animate = await buildNatureWorld({ rotor, score, deckY, revealAt });
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth || 236);
    const h = Math.max(1, canvas.clientHeight || w);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);

  return { renderer, scene, camera, rotor, arm, animate };
}

/* ---------- 四张并行准备；只有当前展示的那张才逐帧渲染 ---------- */
const records = new Array(DEFS.length).fill(null);
let finished = 0;

function reportState(i, state) {
  const card = cards[i];
  if (card) card.dataset.recordState = state;   // loading -> ready / error（入口页的载入层听这个）
  try {
    window.dispatchEvent(new CustomEvent('records:state', {
      detail: { index: i, state: state, done: finished, total: DEFS.length },
    }));
  } catch (e) { /* 旧浏览器忽略：只影响载入层的隐藏时机 */ }
}

const building = Promise.all(DEFS.map(async (def, i) => {
  try {
    const rec = await makeRecord(def, i);
    if (rec) records[i] = rec;
    finished++;
    reportState(i, rec ? 'ready' : 'error');
  } catch (e) {
    finished++;
    reportState(i, 'error');
    console.warn('[入口唱片] 第 ' + (i + 1) + ' 张失败：', e && e.message);
  }
}));

function activeRecord() {
  const active = cards.findIndex(card => card.classList.contains('is-active'));
  return active >= 0 ? records[active] : null;
}

function draw(t) {
  const rec = activeRecord();
  if (!rec) return;
  if (rec.kind === 'micro') {
    rec.animate(t);
    rec.renderer.render(rec.scene, rec.camera);
    return;
  }
  const angle = angleAt(t);
  rec.rotor.rotation.y = angle;
  rec.arm.rotation.x = -.072 * (1 - smooth(t / cueSeconds));
  rec.animate(t, { angle: angle, angleAt: angleAt, rest: false });
  rec.renderer.render(rec.scene, rec.camera);
}

const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

if (reduce) {
  // 减少动效：给当前这张一张已经长好的静止画面；换页时 UI 派发 records:show 重绘。
  let raf = 0;
  function paintStill() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (activeRecord()) {
      draw(score.duration * .72);
    } else if (finished < DEFS.length) {
      raf = requestAnimationFrame(paintStill);   // 还在准备：下一帧再看
    }
  }
  window.addEventListener('records:show', paintStill);
  paintStill();
} else {
  const t0 = performance.now();
  const tick = now => {
    const t = (((now - t0) / 1000) * .5) % score.duration;   // 与 vinyl 的 audio.playbackRate=.5 同速
    draw(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

await building;
