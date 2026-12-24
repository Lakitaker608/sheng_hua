/* 入口页：三张真正的 3D 唱片（Paper Vinyl 形式）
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

const score = await fetch('./vinyl/score.json').then(r => r.json());
const cards = Array.from(document.querySelectorAll('.disc-link'));
const DEFS = [
  { kind: 'city', day: true },   // 城市风 · 白昼
  { kind: 'city', day: false },  // 城市风 · 夜景
  { kind: 'nature' },            // 自然风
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
      animate = (t, opts) => {
        inner(t, opts);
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

/* ---------- 三张并行准备；只有当前展示的那张才逐帧渲染 ---------- */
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
