import {T,group,mesh,material,cyl,rod,ball,box,PI} from './geometry.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BASE = new URL('../assets/kenney/nature/Models/GLTF format/', import.meta.url).href;

/* 唱片上的『青绿草地』微缩世界（仓库 Quaternius Stylized Nature GLB 模型）
   草地地形铺在唱片盘面上，树/灌木/花/石用仓库模型，随唱片第一圈按方位长出，曲末回收。 */
export async function buildWorld({rotor,score,deckY,revealAt}){
  const R = 2.42;
  const baseY = deckY + .015;

  /* ---- 地形：分 24 个扇形块，随唱片转角一块块出现 ---- */
  const hill = (x, z) => .04 + .028 * Math.sin(x * 1.3 + 1) * Math.cos(z * 1.1)
                              + .018 * Math.sin((x + z) * 1.9);
  const cL = new T.Color(0xa8d84a), cM = new T.Color(0x8cc43f), cD = new T.Color(0x5f9a30);
  const cClay = new T.Color(0xc67645), cBed = new T.Color(0x253445);
  function grassNoiseTex() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d'); g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 3000; i++) { const v = 190 + Math.floor(Math.random() * 65); g.fillStyle = `rgba(${v},${v},${v},.55)`; g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5); }
    const t = new T.CanvasTexture(cv); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(10, 10); return t;
  }
  const terrMat = new T.MeshStandardMaterial({ vertexColors: true, map: grassNoiseTex(), roughness: .95, metalness: 0, flatShading: true, side: T.DoubleSide });
  const terrainItems = [];
  const SECT = 24, RINGS = 12, AS = 4;
  for (let s = 0; s < SECT; s++) {
    const sg = group('terrain sector ' + s, rotor);
    sg.position.y = baseY;
    /* 三个硬边带：草皮 / 陶土 / 底壳 —— 各自独立几何，边界不插值模糊 */
    const bands = [[0, .865, 8, true], [.865, .955, 2, false], [.955, 1, 2, false]];
    for (const [f0, f1, nr, grad] of bands) {
      const vv = [], cc = [], ii = [];
      for (let i = 0; i <= nr; i++) {
        const rn = f0 + (f1 - f0) * i / nr, rr = R * rn;
        for (let j = 0; j <= AS; j++) {
          const ang = (s + j / AS) / SECT * Math.PI * 2;
          const x = Math.cos(ang) * rr, z = Math.sin(ang) * rr;
          vv.push(x, hill(x, z) * (1 - Math.pow(rn, 3) * .45), z);
          let c;
          if (grad) { const t = 1 - rn; c = new T.Color().copy(cD).lerp(cM, Math.min(1, t * 2.2)).lerp(cL, Math.max(0, t - .45) * 1.2); }
          else c = (f1 < 1) ? cClay : cBed;
          cc.push(c.r, c.g, c.b);
        }
      }
      for (let i = 0; i < nr; i++) for (let j = 0; j < AS; j++) {
        const a0 = i * (AS + 1) + j, b0 = (i + 1) * (AS + 1) + j;
        ii.push(a0, b0, b0 + 1, a0, b0 + 1, a0 + 1);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(vv, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(cc, 3));
      g.setIndex(ii); g.computeVertexNormals();
      const tm = mesh(sg, g, terrMat);
      tm.castShadow = false; tm.receiveShadow = true;
    }
    const mid = (s + .5) / SECT * Math.PI * 2;
    terrainItems.push({ g: sg, x: Math.cos(mid) * 1.3, z: Math.sin(mid) * 1.3, del: 0 });
  }

  const groundY = (x, z) => baseY + hill(x, z) * (1 - Math.pow(Math.hypot(x, z) / R, 3) * .45);

  /* ---- 仓库 GLB 模型 ---- */
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const items = [];

  async function model(file, x, z, targetH, rotY, del) {
    const g = await loader.loadAsync(BASE + file);
    const root = g.scene;
    const hv = (Math.sin(x * 7.3 + z * 5.1) + 1) / 2;
    root.traverse(o => { if (o.isMesh) { o.castShadow = targetH > .25; o.receiveShadow = true; if (o.material && o.material.color) o.material.color.offsetHSL((hv - .5) * .09, (hv - .5) * .16, (hv - .5) * .14); } });
    root.updateMatrixWorld(true);
    const bb = new T.Box3().setFromObject(root);
    const h = Math.max(.0001, bb.max.y - bb.min.y);
    const s = targetH / h * (0.85 + hv * 0.35);
    const wrap = group('glb ' + file, rotor);
    wrap.position.set(x, groundY(x, z) - .012, z);
    root.scale.setScalar(s);
    root.position.y = -bb.min.y * s;
    root.rotation.y = rotY;
    wrap.add(root);
    items.push({ g: wrap, x, z, del });
  }

  /* 12 棵树：CommonTree（阔叶）/ Pine（松），高度 0.32–0.62 */
  await Promise.all([
    model('tree_default.glb', -.25, .35, .62, .4, .00),
    model('tree_detailed.glb', -.95, -.35, .46, 1.1, .12),
    model('tree_cone.glb', .35, -.15, .52, .2, .18),
    model('tree_blocks.glb', -.15, -.95, .46, 2.0, .25),
    model('tree_oak.glb', .78, .55, .44, .8, .31),
    model('tree_cone.glb', 1.28, -.05, .40, 2.6, .39),
    model('tree_fat.glb', .15, 1.05, .42, .5, .45),
    model('tree_blocks.glb', -1.25, .45, .42, 1.5, .53),
    model('tree_tall.glb', .85, -1.05, .38, 2.2, .60),
    model('tree_cone.glb', -.55, 1.15, .38, .9, .68),
    model('tree_default.glb', 1.42, .85, .32, 1.7, .76),
    model('tree_blocks.glb', -.55, -1.45, .34, .3, .84),

    /* 灌木 / 草丛 / 花 / 岩石 */
    model('plant_bush.glb', -.65, .10, .20, 0, .18),
    model('plant_bush.glb', .55, .30, .17, 1.2, .30),
    model('plant_bush.glb', 1.35, .35, .18, 2.1, .42),
    model('plant_bush.glb', -1.35, -.25, .17, .7, .52),
    model('plant_bush.glb', .15, .60, .16, 1.6, .62),
    model('plant_bush.glb', -.25, -1.30, .17, .4, .70),
    model('plant_bush.glb', 1.0, -.65, .15, 2.4, .80),
    model('plant_bush.glb', -1.05, .85, .15, 1.0, .88),

    model('grass.glb', -.45, .75, .10, .3, .22),
    model('grass.glb', .62, -.15, .09, 1.1, .34),
    model('grass.glb', -.85, -.80, .10, 2.0, .44),
    model('grass.glb', 1.05, .25, .09, .6, .56),
    model('grass.glb', .25, -.70, .10, 1.4, .66),
    model('grass.glb', -1.30, -.55, .09, 2.3, .78),
    model('grass_leafs.glb', .20, .20, .08, .9, .48),
    model('grass_leafs.glb', -.70, -.20, .08, 1.8, .58),
    model('grass_leafs.glb', .90, .90, .08, .2, .72),
    model('grass_leafs.glb', -.30, -1.10, .08, 1.5, .86),

    model('flower_redA.glb', .45, .55, .10, .3, .36),
    model('flower_purpleA.glb', -.55, -.45, .10, 1.2, .50),
    model('flower_redA.glb', 1.15, .55, .09, 2.0, .64),
    model('flower_purpleA.glb', -.25, 1.15, .09, .8, .74),

    model('rock_smallA.glb', .65, .75, .17, .6, .34),
    model('rock_smallA.glb', -.75, -.70, .15, 1.5, .46),
    model('rock_largeA.glb', 1.5, -.45, .12, 2.2, .58),
    model('rock_largeA.glb', -1.5, .05, .12, .4, .66),
    model('rock_smallA.glb', .35, -1.30, .11, 1.1, .74),
    model('rock_largeA.glb', -.30, 1.35, .11, 2.4, .82)
  ]);

  /* 加密地被：更多草丛与花 */
  const extra = [];
  for (let i = 0; i < 30; i++) {
    const a = i * 2.399963, rr = .45 + (i % 7) * .28;
    extra.push(model(i % 2 ? 'grass.glb' : 'grass_leafs.glb', Math.cos(a) * rr, Math.sin(a) * rr, .06 + (i % 3) * .015, i, .12 + (i % 9) * .07));
  }
  for (let i = 0; i < 10; i++) {
    const a = i * 2.399963 + .7, rr = .5 + (i % 5) * .35;
    extra.push(model('flower_redA.glb', Math.cos(a) * rr, Math.sin(a) * rr, .07, i, .2 + (i % 7) * .08));
  }
  await Promise.all(extra);

  /* 再加一层装饰：更多树 / 灌 / 花 / 石，盘面更满 */
  const extra2 = [];
  for (let i = 0; i < 12; i++) {
    const a = i * 2.399963 + 1.3, rr = .55 + (i % 5) * .33;
    extra2.push(model(i % 3 === 0 ? 'tree_oak.glb' : (i % 3 === 1 ? 'tree_cone.glb' : 'tree_detailed.glb'), Math.cos(a) * rr, Math.sin(a) * rr, .30 + (i % 4) * .06, i * 1.3, .15 + (i % 8) * .08));
  }
  for (let i = 0; i < 18; i++) {
    const a = i * 2.399963 + 2.0, rr = .45 + (i % 6) * .3;
    extra2.push(model(i % 2 ? 'flower_redA.glb' : 'flower_yellowA.glb', Math.cos(a) * rr, Math.sin(a) * rr, .08, i * .9, .2 + (i % 7) * .07));
  }
  for (let i = 0; i < 12; i++) {
    const a = i * 2.399963 + 2.7, rr = .6 + (i % 5) * .32;
    extra2.push(model('plant_bush.glb', Math.cos(a) * rr, Math.sin(a) * rr, .17 + (i % 3) * .03, i * .7, .18 + (i % 6) * .09));
  }
  for (let i = 0; i < 8; i++) {
    const a = i * 2.399963 + 3.4, rr = .7 + (i % 4) * .4;
    extra2.push(model(i % 2 ? 'rock_largeA.glb' : 'rock_smallA.glb', Math.cos(a) * rr, Math.sin(a) * rr, .14 + (i % 3) * .03, i, .25 + (i % 5) * .1));
  }
  await Promise.all(extra2);


  /* ---- 蝴蝶 / 小鸟 ---- */
  const butterflies = [];
  for (let i = 0; i < 7; i++) {
    const bg = new T.Group(); rotor.add(bg);
    const bm = new T.MeshStandardMaterial({ color: [0xffd24a, 0xff8a6a, 0x8ad6ff, 0xf5f0e6][i % 4], roughness: .8, side: T.DoubleSide, emissive: 0x332200, emissiveIntensity: .25 });
    const wgeo = new T.CircleGeometry(.085, 3);
    const w1 = new T.Mesh(wgeo, bm); w1.position.x = -.05; w1.rotation.y = Math.PI / 2;
    const w2 = new T.Mesh(wgeo, bm); w2.position.x = .05; w2.rotation.y = -Math.PI / 2;
    bg.add(w1, w2);
    bg.userData = { w1, w2, r: .55 + i * .25, sp: .5 + i * .11, ph: i * 1.7, y: .55 + (i % 4) * .1 };
    butterflies.push(bg);
  }
  const birds = [];
  for (let i = 0; i < 4; i++) {
    const bd = new T.Group(); rotor.add(bd);
    const bmat = new T.MeshStandardMaterial({ color: 0xf7f3e6, roughness: .9, side: T.DoubleSide });
    const ws = new T.Shape(); ws.moveTo(0, 0); ws.lineTo(.30, -.075); ws.lineTo(.30, .05); ws.closePath();
    const wgeo = new T.ShapeGeometry(ws);
    const wl = new T.Mesh(wgeo, bmat); wl.scale.x = -1;
    const wr = new T.Mesh(wgeo, bmat);
    const body = new T.Mesh(new T.SphereGeometry(.035, 8, 6), bmat); body.scale.set(1.6, .6, .8);
    bd.add(wl, wr, body);
    bd.userData = { wl, wr, r: 1.25 + i * .3, sp: .30 - i * .04, ph: i * 2.1, y: .95 + (i % 3) * .08 };
    birds.push(bd);
  }

  const ease = T.MathUtils.smootherstep;
  return (t, {rest}) => {
    const back = ease(t, score.duration - 2.4, score.duration - .15);   // 末尾回收
    for (const it of terrainItems) {
      const grow = revealAt(it.x, it.z, t, .22, 0);
      const a = grow * (1 - back);
      it.g.visible = a > .002;
      it.g.scale.y = Math.max(.0001, a);
    }
    for (const it of items) {
      const grow = revealAt(it.x, it.z, t, .26, it.del);
      const a = grow * (1 - back);
      it.g.visible = a > .002;
      it.g.scale.setScalar(Math.max(.0001, Math.pow(a, .78)));
    }
    let sway = 0;
    if (!rest) for (const {t: on, force} of score.events) {
      const age = t - on;
      if (age < -.2) break;
      if (age > .8) continue;
      if (age >= 0) sway += force * .05 * Math.exp(-5 * age) * Math.sin(18 * age);
    }
    for (let i = 0; i < butterflies.length; i++) {
      const b = butterflies[i], u = b.userData;
      const a = t * u.sp + u.ph;
      b.position.set(Math.cos(a) * u.r, u.y + Math.sin(t * 2.2 + i) * .09, Math.sin(a) * u.r);
      b.rotation.y = -a;
      const gvb = revealAt(Math.cos(u.ph), Math.sin(u.ph), t, .22, 0) * (1 - back);
      b.visible = gvb > .02; b.scale.setScalar(Math.max(.001, gvb));
      const f = Math.sin(t * 15 + i) * .9;
      u.w1.rotation.z = f; u.w2.rotation.z = -f;
    }
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i], u = b.userData;
      const a = t * u.sp + u.ph;
      b.position.set(Math.cos(a) * u.r, u.y + Math.sin(t * 1.3 + i) * .12, Math.sin(a) * u.r);
      b.rotation.y = -a + Math.PI / 2;
      const gvd = revealAt(Math.cos(u.ph), Math.sin(u.ph), t, .22, 0) * (1 - back);
      b.visible = gvd > .02; b.scale.setScalar(Math.max(.001, gvd));
      const f = Math.sin(t * 7 + i * 1.4) * .5;
      u.wl.rotation.z = f; u.wr.rotation.z = -f;
    }
    rotor.rotation.z = sway * .05;
  };
}
