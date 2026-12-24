import {T,group,mesh,material} from './geometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BASE = new URL('../assets/', import.meta.url).href;

/* 唱片上的『霓虹都市』微缩世界（城市风 · 白昼 / 夜景共用；夜景把 Kenney 摩天楼染成霓虹） */
export async function buildWorld({rotor, score, deckY, revealAt, scene, day}){
  const DAY = !!day;
  const R = 2.42, baseY = deckY + .015;

  /* 盘面：24 扇形，暗金属 + 外缘霓虹圈（硬边色带） */
  const cMetal = new T.Color(0x131a2a), cCyan = new T.Color(0x00d8e8), cPurple = new T.Color(0x241a45);
  const terrMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .55, side: T.DoubleSide });
  const terrainItems = [];
  const SECT = 24, AS = 4;
  for (let s = 0; s < SECT; s++) {
    const sg = group('city sector ' + s, rotor);
    sg.position.y = baseY;
    const bands = [[0, .87, cMetal], [.87, .93, cCyan], [.93, 1, cPurple]];
    for (const [f0, f1, c] of bands) {
      const vv = [], cc = [], ii = [];
      for (let i = 0; i <= 2; i++) for (let j = 0; j <= AS; j++) {
        const rn = f0 + (f1 - f0) * i / 2, ang = (s + j / AS) / SECT * Math.PI * 2;
        vv.push(Math.cos(ang) * R * rn, 0, Math.sin(ang) * R * rn);
        cc.push(c.r, c.g, c.b);
      }
      for (let i = 0; i < 2; i++) for (let j = 0; j < AS; j++) {
        const a0 = i * (AS + 1) + j, b0 = (i + 1) * (AS + 1) + j;
        ii.push(a0, b0, b0 + 1, a0, b0 + 1, a0 + 1);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(vv, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(cc, 3));
      g.setIndex(ii); g.computeVertexNormals();
      const tm = mesh(sg, g, terrMat); tm.receiveShadow = true;
    }
    const mid = (s + .5) / SECT * Math.PI * 2;
    terrainItems.push({ g: sg, x: Math.cos(mid) * 1.3, z: Math.sin(mid) * 1.3, del: 0 });
  }


  /* ---- 霓虹荧光块地面：多色方块，按拍点跳动 ---- */
  const cellCols = [0x00d9ff, 0x00b8e8, 0x2a8cff, 0x5a6bff];
  const cells = [];
  for (let ix = -5; ix <= 5; ix++) for (let iz = -5; iz <= 5; iz++) {
    const x = ix * .42, z = iz * .42;
    if (Math.hypot(x, z) > 2.02) continue;
    const ring = Math.round(Math.hypot(x, z) / .42);
    const m = new T.MeshBasicMaterial({ color: cellCols[Math.min(cellCols.length - 1, ring)], transparent: true, opacity: .7, blending: T.AdditiveBlending, depthWrite: false });
    const kind = (ring % 2 === 0) ? (((ix + iz) & 1) ? 0 : 1) : (3 + (((ix - iz) % 2 + 2) % 2));
    let geo;
    if (kind === 0) geo = new T.PlaneGeometry(.34, .34);
    else if (kind === 1) geo = new T.PlaneGeometry(.20, .50);
    else if (kind === 2) geo = new T.PlaneGeometry(.50, .20);
    else if (kind === 3) geo = new T.CircleGeometry(.21, 4);
    else geo = new T.CircleGeometry(.20, 18);
    const cell = mesh(rotor, geo, m);
    cell.rotation.x = -Math.PI / 2;
    cell.position.set(x, baseY + .012, z);
    cells.push({ m, cell, ph: ix * 1.7 + iz * 2.3 });
  }

  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const items = [];
  const protoCache = new Map();     // 同 glb 只加载一次：夜景环 12 栋 cyberpunk-building 共用一份原型
  async function model(file, x, z, targetH, rotY, del) {
    let g;
    try {
      let p = protoCache.get(file);
      if (!p) { p = loader.loadAsync(BASE + file); protoCache.set(file, p); }
      g = await p;
    } catch (e) { console.error('GLBFAIL', file, e && e.message, e && e.stack); throw e; }
    const root = g.scene.clone(true);
    root.updateMatrixWorld(true);
    const bb = new T.Box3().setFromObject(root);
    const h = Math.max(.0001, bb.max.y - bb.min.y), s = targetH / h;
    const wrap = group('city ' + file, rotor);
    wrap.position.set(x, baseY, z);
    root.scale.setScalar(s);
    root.position.y = -bb.min.y * s;
    root.rotation.y = rotY;
    root.traverse(o => { if (o.isMesh) { o.castShadow = targetH > .3; o.receiveShadow = true; } });
    if (targetH > .3 && !DAY && file.indexOf('cyberpunk') < 0) {
      const neon = [0x35e6ff, 0xff2bd6, 0xffb347, 0x7a5cff];
      const k = Math.floor(Math.abs(x * 7 + z * 13)) % 4;
      root.traverse(o => {
        if (!o.isMesh || !o.material || !o.material.color) return;
        const mt = o.material.clone();
        o.material = mt;
        mt.color.multiplyScalar(.30);
        mt.emissive = new T.Color(neon[k]);
        if (mt.map) {
          // 用自家贴图当发光贴图：窗格细节保留下来，整栋楼不会变成一块发光的纯色
          mt.emissiveMap = mt.map;
          mt.emissiveIntensity = .92;
        } else {
          mt.emissiveIntensity = .30;
        }
        mt.needsUpdate = true;
      });
    }
    if (!DAY && file.indexOf('cyberpunk') >= 0) {
      // 夜景 · 赛博楼：底色压暗成暗色体块，模型自带的 glow 材质加大发光（每个 clone 用独立材质，别改到原型）
      root.traverse(o => {
        if (!o.isMesh || !o.material) return;
        const mt = o.material.clone();
        o.material = mt;
        if (/glow/i.test(mt.name || '')) {
          if (mt.emissiveIntensity !== undefined) mt.emissiveIntensity = 2.2;
        } else if (mt.color) {
          mt.color.multiplyScalar(.60);
        }
      });
    }
    wrap.add(root);
    items.push({ g: wrap, x, z, del });
  }
  async function tile(file, x, z, size, rotY, del) {
    const g = await loader.loadAsync(BASE + file);
    const root = g.scene;
    root.updateMatrixWorld(true);
    const bb = new T.Box3().setFromObject(root);
    const ex = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
    const s = size / ex;
    const wrap = group('city tile ' + file, rotor);
    wrap.position.set(x, baseY, z);
    root.scale.setScalar(s);
    root.position.y = -bb.min.y * s;
    root.rotation.y = rotY;
    root.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true;
      if (o.material) { o.material = o.material.clone();
        o.material.onBeforeCompile = (sh) => {
          sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;');
          sh.fragmentShader = 'varying vec3 vWPos;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (length(vWPos.xz) > 2.36) discard;');
        };
      }
    } });
    wrap.add(root);
    items.push({ g: wrap, x, z, del });
  }

  await Promise.all([
    /* 网格街区：两纵两横直路 + 4 个十字路口 */
  ]);

  /* ---- 一圈楼群（基底控制在唱片半径 2.42 内） ---- */
  // 原先这里引用 assets/cyberpunkbuildings/cyberpunk-building.glb，但仓库里从来没有这份素材，
  // 导致「霓虹之夜」整张唱片构建失败（两个 preload 都 404）。改用仓库自带的 Kenney 摩天楼，
  // 在夜间分支给它们套上霓虹发光贴图；只用细高的 skyscraper，前景（0-5）压矮，高大的放背面（6-11）。
  const ringFiles = [
    'kenney/commercial/building-skyscraper-a.glb',
    'kenney/commercial/building-skyscraper-e.glb',
    'kenney/commercial/building-skyscraper-b.glb',
    'kenney/commercial/building-skyscraper-c.glb',
    'kenney/commercial/building-skyscraper-a.glb',
    'kenney/commercial/building-skyscraper-e.glb',
    'kenney/commercial/building-skyscraper-b.glb',
    'kenney/commercial/building-skyscraper-d.glb',
    'kenney/commercial/building-skyscraper-a.glb',
    'kenney/commercial/building-skyscraper-d.glb',
    'kenney/commercial/building-skyscraper-c.glb',
    'kenney/commercial/building-skyscraper-b.glb'
  ];
  const ringH = [.30, .17, .24, .18, .16, .21, .54, .86, .48, .96, .68, .56];
  const kite = new T.Group(); rotor.add(kite);
  const km = new T.MeshBasicMaterial({ color: 0xff6a3c, side: T.DoubleSide });
  const kp = new T.Mesh(new T.PlaneGeometry(.16, .16), km); kp.rotation.z = Math.PI / 4; kite.add(kp);
  const kt = new T.Mesh(new T.PlaneGeometry(.02, .25), new T.MeshBasicMaterial({ color: 0x33c3ff, side: T.DoubleSide })); kt.position.y = -.2; kite.add(kt);
  const kLineGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, 0), new T.Vector3(0, 0, 0)]);
  const kLine = new T.Line(kLineGeo, new T.LineBasicMaterial({ color: 0x5a4a3a })); rotor.add(kLine);

  if (DAY) {
    /* 白昼照仓库原版：Kenney commercial 楼 + Kenney 街景/自然配景，原色不染色 */
    const dFiles = ['kenney/commercial/building-skyscraper-a.glb', 'kenney/commercial/building-d.glb', 'kenney/commercial/building-skyscraper-c.glb', 'kenney/commercial/building-f.glb', 'kenney/commercial/building-skyscraper-e.glb', 'kenney/commercial/building-h.glb'];
    const dH = [.88, .58, .78, .56, .84, .56];
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + Math.PI / 6; const rr = (i % 2 === 0) ? 1.08 : 1.5; await model(dFiles[i], Math.cos(a) * rr, Math.sin(a) * rr, dH[i], -a, i * .05); }
    const NATP = 'kenney/nature/Models/GLTF format/';
    await Promise.all([
      model(NATP + 'tree_default.glb', .42, .35, .3, .4, .14),
      model(NATP + 'tree_oak.glb', -.42, .35, .28, 1.2, .22),
      model(NATP + 'tree_detailed.glb', -.4, -.4, .26, 2.1, .3),
      model(NATP + 'tree_cone.glb', .42, -.4, .28, .8, .38),
      model(NATP + 'plant_bush.glb', .2, -.55, .12, .6, .44),
      model(NATP + 'plant_bush.glb', -.2, .55, .12, 1.6, .48),
      model(NATP + 'grass.glb', .55, .05, .08, .3, .52),
      model(NATP + 'grass.glb', -.55, -.05, .08, 1.0, .56),
      model(NATP + 'flower_redA.glb', .1, .6, .08, .5, .6),
      model(NATP + 'flower_yellowA.glb', -.1, -.6, .08, 1.4, .64),
      model(NATP + 'flower_purpleB.glb', .3, .45, .14, .4, .3),
      model(NATP + 'flower_yellowB.glb', -.3, .45, .14, .9, .36),
      model('kenney/roads/light-curved.glb', .5, -.4, .42, .2, .42),
      model('kenney/roads/light-square-cross.glb', -.5, -.4, .42, 1, .48),
      model('kenney/roads/light-curved-double.glb', 0, .2, .42, .6, .5),
      model('kenney/cars/Models/GLB format/box.glb', -.55, .6, .2, Math.PI / 2, .6),
      model(NATP + 'flower_redA.glb', .38, .3, .07, .4, .55),
      model(NATP + 'flower_purpleA.glb', -.38, .3, .07, .7, .58),
      model('kenney/roads/electricity-pole-single.glb', .7, .55, .42, .3, .66),
      model('kenney/roads/electricity-pole-single.glb', -.7, -.55, .42, 1.4, .70),
      model('kenney/roads/dumpster.glb', -.65, .15, .16, .6, .74),
      model('kenney/roads/construction-cone.glb', .65, -.2, .1, 0, .78),
      model('kenney/roads/construction-cone.glb', .78, -.3, .1, 0, .82),
      model('kenney/roads/construction-barrier.glb', -.75, -.25, .14, .5, .8)
    ]);
    /* ---- outer decor：外圈 12 件均匀分布 ---- */
    const oFiles = [NATP + 'tree_default.glb', 'kenney/roads/light-square.glb', NATP + 'flower_redA.glb', 'kenney/roads/road-sign-object-stop.glb', NATP + 'tree_oak.glb', 'kenney/roads/construction-fence.glb', NATP + 'flower_yellowA.glb', NATP + 'tree_cone.glb', 'kenney/cars/Models/GLB format/delivery.glb', NATP + 'flower_purpleA.glb', NATP + 'tree_detailed.glb', 'kenney/roads/road-sign-object-stop.glb'];
    const oH = [.4, .5, .12, .4, .35, .3, .12, .4, .22, .12, .4, .32];
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 + Math.PI / 12; const rr = 1.9; await model(oFiles[i], Math.cos(a) * rr, Math.sin(a) * rr, oH[i], -a, .3 + i * .03); }
  }

  if (!DAY) {
    /* ---- 夜景：一圈赛博楼（原来 ringFiles / ringH 定义了却没被用上 → 夜里只有霓虹块，没有楼）---- */
    await Promise.all(ringFiles.map((f, i) => {
      const a = i / 12 * Math.PI * 2 + Math.PI / 12;
      const rr = (i % 2 === 0) ? 1.25 : 1.70;
      return model(f, Math.cos(a) * rr, Math.sin(a) * rr, ringH[i], -a, i * .05);
    }));
  }

  /* ---- 车流：沿网格道路循环行驶 ---- */
  const cars = [];
  const CAR = 'kenney/cars/Models/GLB format/';
  const carDefs = [
    ['sedan.glb', 'x', 1, 1, 0, 1.6, .2],
    ['taxi.glb', 'x', -1, -1, 1.1, 1.2, .4],
    ['police.glb', 'z', 1, 1, .6, 1.4, .6],
    ['suv.glb', 'z', -1, -1, 1.8, 1.1, .7],
    ['sedan.glb', 'x', 1, -1, 2.5, 1.3, .5],
    ['taxi.glb', 'z', -1, 1, 3.4, 1.5, .3]
  ];
  for (const [f, axis, at, dir, off, sp, del] of carDefs) {
    await model(CAR + f, axis === 'x' ? dir * .3 : at, axis === 'x' ? at : dir * .3, .16, axis === 'x' ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : (dir > 0 ? 0 : Math.PI), del);
    cars.push({ it: items[items.length - 1], axis, at, dir, off, sp });
  }

  /* ---- 霓虹光柱（随拍点游走） ---- */
  const pillars = [];
  const pcols = [0x35e6ff, 0xff2bd6, 0x7a5cff, 0x35e6ff, 0xff2bd6, 0x9d6bff];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2 + .4;
    const pm = new T.MeshBasicMaterial({ color: pcols[i], transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false });
    const h = 1.8;
    const m = mesh(rotor, new T.CylinderGeometry(.028, .09, h, 10, 1, true), pm);
    m.position.set(Math.cos(a) * 1.25, baseY + h / 2, Math.sin(a) * 1.25);
    pillars.push({ m, pm, h, i });
  }

  /* ---- 入夜：背景 / 雾 / 霓虹灯 ---- */
  const dayBg = scene && scene.background ? scene.background.clone() : null;
  const nightBg = new T.Color(0x0a0f24);
  const nl1 = new T.PointLight(0x35e6ff, 0, 9); nl1.position.set(1.2, baseY + 1.2, .6); rotor.add(nl1);
  const nl2 = new T.PointLight(0xff2bd6, 0, 9); nl2.position.set(-1.3, baseY + 1.0, -.7); rotor.add(nl2);

  const ringMat = new T.MeshBasicMaterial({ color: 0x35e6ff, transparent: true, opacity: .8 });
  const ring = mesh(rotor, new T.TorusGeometry(2.0, .014, 8, 160), ringMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = baseY + .35;


  /* ---- 赛博元素：飞行机器人 / 音响 / 跳舞的人 / 楼间跳跃的人 ---- */
  const robMat = new T.MeshStandardMaterial({ color: 0x9fb4cc, roughness: .35, metalness: .7, emissive: 0x16324a, emissiveIntensity: .7 });
  const eyeMat = new T.MeshBasicMaterial({ color: 0x00e5ff });
  const drones = [];
  for (let i = 0; i < 3; i++) {
    const d = new T.Group(); rotor.add(d);
    d.add(new T.Mesh(new T.BoxGeometry(.16, .05, .16), robMat));
    const eye = new T.Mesh(new T.SphereGeometry(.03, 8, 6), new T.MeshBasicMaterial({ color: i === 1 ? 0xff2bd6 : 0x00e5ff }));
    eye.position.set(0, -.01, .085); d.add(eye);
    for (const sx of [-1, 1]) { const w = new T.Mesh(new T.BoxGeometry(.1, .012, .05), robMat); w.position.set(sx * .13, .01, 0); d.add(w); }
    drones.push({ d, r: 1.0 + i * .28, sp: .5 + i * .16, ph: i * 2.1 });
  }
  const speakers = [];
  for (let i = 0; i < 2; i++) {
    const a = i * 2.1 + .7, x = Math.cos(a) * 1.35, z = Math.sin(a) * 1.35;
    const sp = new T.Group(); sp.position.set(x, baseY, z); rotor.add(sp);
    const spk = new T.Mesh(new T.BoxGeometry(.22, .3, .18), robMat); spk.position.y = .15; sp.add(spk);
    const cone = new T.Mesh(new T.CircleGeometry(.07, 14), new T.MeshBasicMaterial({ color: 0xff2bd6 }));
    cone.position.set(0, .15, .092); sp.add(cone);
    speakers.push({ sp, cone });
  }
  const ease = T.MathUtils.smootherstep;
  return (t, {rest}) => {
    const back = ease(t, score.duration - 2.4, score.duration - .15);
    for (const it of terrainItems) {
      const a = revealAt(it.x, it.z, t, .22, 0) * (1 - back);
      it.g.visible = a > .002; it.g.scale.y = Math.max(.0001, a);
    }
    for (const it of items) {
      const a = revealAt(it.x, it.z, t, .26, it.del) * (1 - back);
      it.g.visible = a > .002; it.g.scale.setScalar(Math.max(.0001, Math.pow(a, .78)));
    }
    /* 车流动起来 */
    for (const c of cars) {
      const p = ((t * c.sp + c.off) % 4.4) - 2.2;
      if (c.axis === 'x') { c.it.g.position.x = p * c.dir; c.it.g.position.z = c.at; }
      else { c.it.g.position.z = p * c.dir; c.it.g.position.x = c.at; }
      const cg = revealAt(c.it.g.position.x, c.it.g.position.z, t, .30, 0);
      if (cg < .02) c.it.g.visible = false;
    }
    /* 入夜过渡 */
    const n = DAY ? 0 : 1;
    if (dayBg && scene.background) scene.background.copy(dayBg).lerp(nightBg, n);
    if (scene.fog) scene.fog.color.copy(dayBg ? dayBg : nightBg).lerp(nightBg, n);
    nl1.intensity = 22 * n; nl2.intensity = 18 * n;
    /* 拍点能量 */
    let beat = 0;
    for (const ev of score.events) {
      const age = t - ev.t;
      if (age >= 0 && age < .55) beat = Math.max(beat, Math.exp(-6 * age) * (ev.force ?? 1));
    }
    for (const pl of pillars) {
      const e = Math.min(1, beat * (.55 + .45 * Math.abs(Math.sin(t * 3 + pl.i))));
      pl.pm.opacity = (.04 + .8 * e) * (1 - back) * (n > .02 ? 1 : 0);
      pl.m.scale.y = .25 + e * .9;
      pl.m.rotation.z = Math.sin(t * 1.3 + pl.i) * .22;
      pl.m.rotation.x = Math.cos(t * .9 + pl.i * .5) * .22;
    }
    for (const c of cells) {
      const grow = revealAt(c.cell.position.x, c.cell.position.z, t, .14, 0);
      c.cell.visible = grow > .02;
      const pulse = .5 + .5 * Math.sin(t * 4.2 + c.ph);
      c.m.opacity = (.08 + .42 * pulse * pulse + beat * .25) * grow * (1 - back) * (.55 + .45 * n);
      c.cell.scale.setScalar(.88 + .14 * pulse + beat * .12);
    }

    for (const o of drones) { const a = t * o.sp + o.ph; const x = Math.cos(a) * o.r, z = Math.sin(a) * o.r;
      o.d.position.set(x, 1.05 + Math.sin(t * 2 + o.ph) * .12, z); o.d.rotation.y = -a + Math.PI / 2;
      const gd = revealAt(x, z, t, .14, 0) * (1 - back); o.d.visible = gd > .02; o.d.scale.setScalar(Math.max(.001, gd)); }
    for (const sp of speakers) { const k = 1 + beat * .35; sp.cone.scale.setScalar(k); sp.cone.material.color.setHSL(.86, 1, .5 + beat * .2);
      const g = revealAt(sp.sp.position.x, sp.sp.position.z, t, .14, 0) * (1 - back); sp.sp.visible = g > .02; sp.sp.scale.setScalar(Math.max(.001, g)); }
    { const kg = revealAt(.2, -1.1, t, .14, 0) * (1 - back); kite.visible = kg > .02; kite.scale.setScalar(Math.max(.001, kg)); kite.position.set(.2 + Math.sin(t * .8) * .25, baseY + 1.15 + Math.sin(t * 1.3) * .12, -1.1); kite.rotation.z = Math.sin(t * 2.1) * .35; kite.rotation.y = Math.sin(t * 1.6) * .4; kLineGeo.setFromPoints([new T.Vector3(.2, baseY, -1.1), new T.Vector3(kite.position.x, kite.position.y - .12, kite.position.z)]); kLine.visible = kg > .02; }
    ring.rotation.z = t * .25;
    ringMat.opacity = .35 + .45 * n + .15 * Math.sin(t * 3.2);
  };
}
