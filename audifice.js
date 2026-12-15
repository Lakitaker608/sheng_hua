    import * as THREE from 'three';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

    (() => {
      'use strict';

      const cvs = document.getElementById('c');
      const errBox = document.getElementById('err');

      function fail(msg) {
        errBox.style.display = 'block';
        errBox.textContent = String(msg);
        console.error(msg);
      }

      /* 1. 配置 */
      // 贴图每米重复次数
      // albedo 提亮

      /* 天空亮度旋钮（网址后可临时覆盖：?sky=0.3&env=0.8）；SKY_BG  : 背景天空亮度（不影响光照） */
      const _Q = new URLSearchParams(location.search);
      const _num = (k, def, lo, hi) => {
        const v = parseFloat(_Q.get(k));
        return (isFinite(v) && v > lo && v <= hi) ? v : def;
      };
      const SKY_BG = _num('sky', 0.45, 0.02, 2.0);

      /* Nature content knobs
         网址参数可临时覆盖，例如：
         ?look=soft                  共有三档整体观感预设
         ?vegsat=0.45&grassd=0.6     单项覆盖
         优先级：显式参数 > look 预设 > 默认值。
         除 vegwind 外都是构建期读取，改完需重载页面。 */
      const _pick = (k, allowed, def) => {
        const v = _Q.get(k);
        return (v && allowed.indexOf(v) >= 0) ? v : def;
      };
      const LOOK = _pick('look', ['soft', 'balanced', 'vivid'], 'balanced');
      const LOOK_DEF = {
        soft: { veghue: 0.230, vegsat: 0.26, vegl: 0.74, grassd: 0.70, godray: 0.80 },
        balanced: { veghue: 0.238, vegsat: 0.34, vegl: 0.82, grassd: 1.00, godray: 1.25 },
        vivid: { veghue: 0.245, vegsat: 0.48, vegl: 0.95, grassd: 1.30, godray: 1.80 },
      }[LOOK];

      /* 单一来源：默认值 / 下限 / 上限；越界输入会被记录，由 __nature() 打印 */
      const PARAM_REJECTED = [];
      const PS = {};
      (function parseNatureParams() {
        const spec = {
          veghue: [LOOK_DEF.veghue, 0.15, 0.32],
          vegsat: [LOOK_DEF.vegsat, 0.05, 0.75],
          vegl: [LOOK_DEF.vegl, 0.50, 1.20],
          grassd: [LOOK_DEF.grassd, 0.10, 2.50],
          grassfar: [88, 20, 110],
          vegwind: [0.95, -0.01, 2.50],
          sun: [0.95, 0.30, 2.50],
          hea: [1.55, 0.60, 3.00],
          godray: [LOOK_DEF.godray, -0.01, 3.00],
          penbig: [1.24, 1.00, 1.60],
          treer: [0.34, 0.20, 0.80],
        };
        for (const k in spec) {
          const def = spec[k][0], lo = spec[k][1], hi = spec[k][2];
          PS[k] = def;
          if (!_Q.has(k)) continue;
          const v = parseFloat(_Q.get(k));
          if (isFinite(v) && v > lo && v <= hi) PS[k] = v;
          else PARAM_REJECTED.push(k + '=' + _Q.get(k));
        }
        if (_Q.has('look') && ['soft', 'balanced', 'vivid'].indexOf(_Q.get('look')) < 0) {
          PARAM_REJECTED.push('look=' + _Q.get('look'));
        }
      })();

      const VEG_HUE_P = PS.veghue;      /* 色相，0.238 ≈ 86° 与地面草色一致 */
      const VEG_SAT_P = PS.vegsat;      /* 饱和度，地面就是 0.34 */
      const VEG_L_MUL_P = PS.vegl;        /* 明度乘数 */
      const GRASS_DENS = PS.grassd;      /* 草丛数量乘数（下限 10 株/种） */
      const GRASS_FAR = PS.grassfar;    /* 最外草丛带半径上限 */
      const VEG_WIND_K = PS.vegwind;     /* 植被摆动风力系数（唯一即时生效项） */
      const SUN_DAY = PS.sun;         /* 城市白昼方向光强度 */
      const HEMI_DAY = PS.hea;         /* 城市白昼天空环境光强度 */
      const GODRAY_MUL = PS.godray;      /* 体积光强度乘数 */
      const PEN_BOOST = PS.penbig;      /* 自然风绘制区模型放大倍数 */
      const TREE_CLEAR = PS.treer;       /* 树木避让建筑/设施的半径 */

      /* ---- 情绪可视化开关 ----
         pencolor: palette（默认，保留 7 色 + 辐射波）| unified（整片统一情绪色）
         glow    : 情绪自发光强度乘数（0 = 关）
         mood    : HUD 情绪读数（on/off）
         与 ?look= 同一套 _Q 机制，改完需重载页面。 */
      /* 这两个包装会在回退时把非法输入记进 PARAM_REJECTED，由 __nature() 的 rejected 行点名 —— 不做静默回退。 */
      const _pickRec = (k, allowed, def) => {
        const v = _Q.get(k);
        if (v === null) return def;
        if (allowed.indexOf(v) >= 0) return v;
        PARAM_REJECTED.push(k + '=' + v);
        return def;
      };
      const _numRec = (k, def, lo, hi) => {
        const raw = _Q.get(k);
        if (raw !== null) {
          const f = parseFloat(raw);
          if (!(isFinite(f) && f > lo && f <= hi)) PARAM_REJECTED.push(k + '=' + raw);
        }
        return _num(k, def, lo, hi);
      };

      const PEN_COLOR_MODE = _pickRec('pencolor', ['palette', 'unified'], 'palette');
      const MOOD_GLOW = Math.max(0, _numRec('glow', 1.0, -0.01, 2.5));
      const MOOD_ON = _pickRec('mood', ['on', 'off'], 'on') === 'on';
      /* 自然风树冠随情绪变色的强度：0 = 关，1 = 默认，2 = 更强 */
      const LEAF_BLEND = Math.max(0, _numRec('leaf', 1.0, -0.01, 2.0));
      /* 季节：auto = 由音乐情绪驱动（重低音→秋红叶，明亮→冬雪），也可强制 */
      const SEASON_MODE = _pickRec('season', ['auto', 'autumn', 'winter', 'off'], 'auto');
      /* 雪地亮度：乘在雪地贴图上。 */
      const SNOW_BRIGHT = _numRec('snowb', 1.0, 0.55, 1.25);
      /* 夜景绘制物发光总闸：0 = 关（回到旧观感），1 = 默认，2 = 更强 */
      const PENG = Math.max(0, _numRec('penglow', 1.0, -0.01, 2.0));
      /* 夜景绘制物轮廓线：off 可整组关闭 */
      const PEN_OUTLINE = _pickRec('penoutline', ['on', 'off'], 'on') === 'on';
      /* 霓虹脉动总开关：off 时亮度固定，色相仍按音乐缓慢呼吸 */
      const NEON_PULSE = _pickRec('neonpulse', ['on', 'off'], 'on') === 'on';
      const NEON_PULSE_BASE = 0.82;   /* 约等于 neonPulse 三档的均值 */
      /* 地面音频驱动总闸：0 = 关（旧观感），1 = 默认，2 = 更强 */
      const GROUND_FX = Math.max(0, _numRec('groundfx', 1.0, -0.01, 2.0));
      /* 夜景地面霓虹网格：off 可单独关掉 */
      const GROUND_GRID = _pickRec('groundgrid', ['on', 'off'], 'on') === 'on';
      /* 每小节拍数：决定"一次起伏"的长度（一小节 = 一次重音 + 若干轻音） */
      const GROUND_BAR = Math.round(_numRec('bar', 4, 1.5, 8.5));
      /* BPM 倍率：2 = 拍长减半（等效 BPM 翻倍），0.5 = 反向。用于纠正八度误判 */
      const BPMMUL = _numRec('bpmmul', 1.0, 0.19, 4.0);
      /* 植被调试：?vedbg=1 强制花期拉满并打印散生统计 */
      const VEG_DEBUG = _pickRec('vedbg', ['0', '1'], '0') === '1';
      /* 旱化时树冠转枯黄的强度：0 = 关，1 = 默认（混入 55%），2 = 更彻底 */
      const DRY_VEG = Math.max(0, _numRec('dryveg', 1.0, -0.01, 2.0));
      /* ?arid= / ?bloom=：直接指定生物群系强度（0~1），不需要播放音频。
         不传时为 -1 = 不干预，仍由音乐的情绪量驱动。 */
      const ARID_FORCE = _numRec('arid', -1, -1.5, 1.001);
      const BLOOM_FORCE = _numRec('bloom', -1, -1.5, 1.001);
      /* 贴图候选集（按优先级）：② tex/       1K WebP 精简版  —— 随仓库分发（约 1 MB），clone 即可用 */
      /* 建筑尺寸（与 SDF 版保持一致） */
      const BW = 0.76;   // 半宽
      const BD = 0.60;   // 半深
      const MV = 0.19;   // 竖挺间距
      const MH = 0.30;   // 层间距

      /* 2. 相机 */
      /* 两种模式的相机预设 —— 都是「侧方位俯视」 */
      const CAM_PRESET = {
        city: { theta: 0.42, phi: 0.22, dist: 26.0, fov: 56, target: [0.0, 2.60, 0.0] },
        nature: { theta: 0.42, phi: 0.17, dist: 19.0, fov: 58, target: [0.0, 1.70, 0.0] },
      };
      const cam = {
        theta: 0.42, phi: 0.38, dist: 6.6,
        target: [0.0, 1.15, 0.0],
        fov: 38 * Math.PI / 180
      };
      const CAM_DEFAULT = { theta: 0.42, phi: 0.38, dist: 6.6 };

      let mode = null;          // 'city' | 'nature' | null(未选择)

      
      let camNightBoost = 0;
      const NIGHT_DIST_MUL = 0.42;   
      const NIGHT_TARGET_UP = 2.30; 

      
      let camTween = null;
      let camFocused = false;
      let camFocusBlend = 0;

      function camSnap() {
        return { theta: cam.theta, phi: cam.phi, dist: cam.dist, target: cam.target.slice() };
      }
      function focusPreset() {
        return { theta: cam.theta, phi: 0.30, dist: 12.0, target: [0, 1.55, 0] };
      }
      function overviewPreset() {
        const pr = CAM_PRESET[mode] || CAM_PRESET.city;
        return { theta: pr.theta, phi: pr.phi, dist: pr.dist, target: pr.target.slice() };
      }
      function startCamTween(to, dur) {
        camTween = { from: camSnap(), to: to, t: 0, dur: dur || 0.75 };
      }
      function cancelCamTween() { camTween = null; }
      function updateCamTween(dt) {
        if (!camTween) return;
        camTween.t += dt;
        const k = Math.min(1, camTween.t / camTween.dur);
        const e = k < 0.5 ? (2 * k * k) : (1 - Math.pow(-2 * k + 2, 2) / 2);
        const A = camTween.from, B = camTween.to;
        cam.theta = A.theta + (B.theta - A.theta) * e;
        cam.phi = A.phi + (B.phi - A.phi) * e;
        cam.dist = A.dist + (B.dist - A.dist) * e;
        cam.target[0] = A.target[0] + (B.target[0] - A.target[0]) * e;
        cam.target[1] = A.target[1] + (B.target[1] - A.target[1]) * e;
        cam.target[2] = A.target[2] + (B.target[2] - A.target[2]) * e;
        if (k >= 1) camTween = null;
      }
      function toggleCamFocus() {
        camFocused = !camFocused;
        startCamTween(camFocused ? focusPreset() : overviewPreset(), 0.75);
        console.info('[cam] ' + (camFocused ? 'focus drawing area (press F to go back)' : 'overview'));
      }

      function camBasis(distMul, targetYAdd) {
        const dm = distMul || 1, tya = targetYAdd || 0;
        const cp = Math.cos(cam.phi), sp = Math.sin(cam.phi);
        const ty = cam.target[1] + tya;
        const d = cam.dist * dm;
        const pos = [
          cam.target[0] + d * cp * Math.sin(cam.theta),
          Math.max(0.30, ty + d * sp),
          cam.target[2] + d * cp * Math.cos(cam.theta)
        ];
        return pos;
      }

      /* 3. 参数 + 音频特征 */
      const P = {
        height: 2.0, kx: 20, ky: 14, disp: 0.05,
        setbackY: 0.72, setback: 0.13,
        voidX: -0.14, voidY: 0.705, voidR: 0.30, voidH: 0.085,
        glass: 0.62, expo: 0.9
      };
      const P_TARGET = Object.assign({}, P);

      let srcMode = 'demo';
      let audioCtx = null, analyser = null, freq = null, timeBuf = null;
      let prevMag = null;

      const FEAT = { cent: 0, loud: 0, pitch: 0, flat: 0, flux: 0, low: 0 };
      const FEAT_T = { cent: 0, loud: 0, pitch: 0, flat: 0, flux: 0, low: 0 };

      /* 已播放音频的累积平均；与 FEAT（瞬时）不同，AVG 是长时间窗口的指数滑动平均，半衰期 1.2 秒 —— 听久了会稳定在整段音频的平均水平。 */
      const AVG = { cent: 0, loud: 0, pitch: 0, flat: 0, flux: 0, low: 0, frames: 0 };
      const AVG_HALF_LIFE = 1.2;      // 秒

      function updateAvg(dt) {
        const k = 1 - Math.pow(0.5, Math.max(1e-4, Math.min(dt, 0.2)) / AVG_HALF_LIFE);
        AVG.cent += (FEAT.cent - AVG.cent) * k;
        AVG.loud += (FEAT.loud - AVG.loud) * k;
        AVG.pitch += (FEAT.pitch - AVG.pitch) * k;
        AVG.flat += (FEAT.flat - AVG.flat) * k;
        AVG.flux += (FEAT.flux - AVG.flux) * k;
        AVG.low += (FEAT.low - AVG.low) * k;
        AVG.frames++;
      }

      function resetAvg() {
        AVG.cent = AVG.loud = AVG.pitch = AVG.flat = AVG.flux = AVG.low = 0;
        AVG.frames = 0;
      }

      /* 平均响度 → 整体绘制比例：0.90（安静）~ 1.80（高潮） */
      function avgScale() {
        return 0.90 + 0.90 * AVG.loud;
      }

      const clamp01 = v => (v < 0 ? 0 : (v > 1 ? 1 : v));
      const follow = (cur, tgt, up, dn) => cur + (tgt - cur) * (tgt > cur ? up : dn);

      const AC = new Float32Array(1024);

      function estimatePitch(buf, sr) {
        const N = Math.min(buf.length, 1024);
        let rms = 0;
        for (let i = 0; i < N; i++) rms += buf[i] * buf[i];
        rms = Math.sqrt(rms / N);
        if (rms < 0.008) return 0;

        const thres = 0.2 * rms;
        let a = 0, b = N - 1;
        for (let i = 0; i < N / 2; i++) if (Math.abs(buf[i]) < thres) { a = i; break; }
        for (let i = 1; i < N / 2; i++) if (Math.abs(buf[N - i]) < thres) { b = N - i; break; }
        const seg = buf.subarray(a, Math.max(a + 128, b));
        const n = seg.length;

        const ac = AC;
        for (let lag = 0; lag < n; lag++) {
          let sum = 0;
          for (let i = 0; i < n - lag; i++) sum += seg[i] * seg[i + lag];
          ac[lag] = sum;
        }
        let d = 0;
        while (d < n - 1 && ac[d] > ac[d + 1]) d++;
        let best = -1, pos = -1;
        for (let i = d; i < n; i++) if (ac[i] > best) { best = ac[i]; pos = i; }
        if (pos <= 0) return 0;

        let T = pos;
        if (pos > 0 && pos < n - 1) {
          const y0 = ac[pos - 1], y1 = ac[pos], y2 = ac[pos + 1];
          const den = y0 + y2 - 2 * y1;
          if (Math.abs(den) > 1e-9) T = pos - (y2 - y0) / (2 * den);
        }
        const f0 = sr / T;
        return (f0 > 60 && f0 < 1500) ? f0 : 0;
      }

      async function startMic() {
        stopFile();
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        const src = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.55;
        src.connect(analyser);
        const mute = audioCtx.createGain();
        mute.gain.value = 0;
        analyser.connect(mute);
        mute.connect(audioCtx.destination);
        freq = new Uint8Array(analyser.frequencyBinCount);
        timeBuf = new Float32Array(analyser.fftSize);
        srcMode = 'mic';
      }

      function readAudio() {
        if (!analyser) return;
        analyser.getByteFrequencyData(freq);
        analyser.getFloatTimeDomainData(timeBuf);

        const sr = audioCtx.sampleRate;
        const binHz = sr / analyser.fftSize;
        const nBin = freq.length;

        let msum = 0, wsum = 0, logSum = 0, linSum = 0, cnt = 0;
        for (let i = 1; i < nBin; i++) {
          const m = freq[i] / 255;
          msum += m;
          wsum += m * i * binHz;
          if (m > 0.012) { logSum += Math.log(m); linSum += m; cnt++; }
        }
        const cent = msum > 1e-6 ? wsum / msum : 300;
        const flat = (cnt > 4 && linSum > 0) ? Math.exp(logSum / cnt) / (linSum / cnt) : 0;

        if (!prevMag) prevMag = new Float32Array(nBin);
        let flux = 0;
        for (let i = 1; i < nBin; i++) {
          const m = freq[i] / 255;
          const d = m - prevMag[i];
          if (d > 0) flux += d;
          prevMag[i] = m;
        }
        flux /= nBin;

        let s2 = 0;
        for (let i = 0; i < timeBuf.length; i++) s2 += timeBuf[i] * timeBuf[i];
        const rms = Math.sqrt(s2 / timeBuf.length);

        const f0 = estimatePitch(timeBuf, sr);

        const k500 = Math.min(nBin - 1, Math.round(500 / binHz));
        let lowE = 0, allE = 0;
        for (let i = 1; i < nBin; i++) {
          const m = freq[i] / 255;
          allE += m;
          if (i <= k500) lowE += m;
        }
        const lowR = allE > 1e-6 ? lowE / allE : 0;

        FEAT_T.cent = clamp01(Math.log2(Math.max(cent, 30) / 30) / Math.log2(12000 / 30));
        FEAT_T.loud = clamp01((20 * Math.log10(rms + 1e-9) + 55) / 50);
        FEAT_T.pitch = clamp01(Math.log2(Math.max(f0, 60) / 60) / Math.log2(1200 / 60));
        FEAT_T.flat = clamp01(flat);
        FEAT_T.flux = clamp01(flux * 12);
        FEAT_T.low = clamp01(lowR);

        FEAT.cent = follow(FEAT.cent, FEAT_T.cent, 0.50, 0.10);
        FEAT.loud = follow(FEAT.loud, FEAT_T.loud, 0.60, 0.08);
        FEAT.pitch = follow(FEAT.pitch, FEAT_T.pitch, 0.35, 0.06);
        FEAT.flat = follow(FEAT.flat, FEAT_T.flat, 0.30, 0.05);
        FEAT.flux = follow(FEAT.flux, FEAT_T.flux, 0.75, 0.20);
        FEAT.low = follow(FEAT.low, FEAT_T.low, 0.25, 0.05);
      }

      function mapFeatures() {
        // 音频映射不要再动
        P_TARGET.glass = 0.35 + 0.45 * FEAT.cent;
        P_TARGET.disp = 0.004 + 0.030 * FEAT.flat;
        P_TARGET.setback = 0.04 + 0.16 * FEAT.flux;
        P_TARGET.height = 1.40 + 0.90 * FEAT.pitch;
        P_TARGET.expo = 0.78 + 0.35 * FEAT.loud;
      }

      function demoAudio(t) {
        FEAT.cent = 0.5 + 0.5 * Math.sin(t * 0.35);
        FEAT.loud = 0.5 + 0.5 * Math.sin(t * 0.23 + 1.1);
        FEAT.pitch = 0.5 + 0.5 * Math.sin(t * 0.17);
        FEAT.flat = 0.5 + 0.5 * Math.sin(t * 0.50);
        FEAT.flux = Math.pow(Math.max(0, Math.sin(t * 2.10)), 3);
        FEAT.low = 0.5 + 0.5 * Math.sin(t * 0.31 + 2.0);
        mapFeatures();
      }

      /* 4. 音频文件导入 */
      let fileBuf = null, fileSrc = null, fileT0 = 0, fileOff = 0;
      let fileRun = false, fileLoop = false, fileUiAcc = 0;

      const elFile = () => document.getElementById('v-file');
      const elFill = () => document.getElementById('f-fill');
      const elFtime = () => document.getElementById('f-time');

      function fmtSec(x) {
        x = Math.max(0, x || 0);
        const m = Math.floor(x / 60), r = Math.floor(x % 60);
        return m + ':' + (r < 10 ? '0' : '') + r;
      }
      function fileTime() {
        if (!fileBuf) return 0;
        const t = fileRun ? (audioCtx.currentTime - fileT0) : fileOff;
        return Math.min(Math.max(t, 0), fileBuf.duration);
      }
      function updateFileProgress() {
        if (!fileBuf) return;
        const cur = fileTime(), dur = fileBuf.duration || 1;
        const f = elFill(); if (f) f.style.width = (cur / dur * 100).toFixed(2) + '%';
        const tm = elFtime(); if (tm) tm.textContent = fmtSec(cur) + ' / ' + fmtSec(dur);
      }
      function syncFileUI() {
        const bar = document.getElementById('fbar');
        if (bar) bar.style.display = fileBuf ? 'flex' : 'none';
        const bf = document.getElementById('b-file');
        if (bf) {
          bf.classList.toggle('on', fileRun);
          bf.textContent = !fileBuf ? '导入音频' : (fileRun ? '暂停' : '播放');
        }
        const lb = document.getElementById('b-loop');
        if (lb) lb.classList.toggle('on', fileLoop);
        updateFileProgress();
      }
      /* 播放结束：把「基调/天气/配色」全部交还给默认状态，避免雨一直下不停 */
      function handlePlaybackEnd() {
        srcMode = 'demo';
        TONE.ready = false;
        TONE.t = 0;
        TONE.ver++;
        LIVE_TONE.bright = LIVE_TONE.tonal = LIVE_TONE.weight = 0.5;
        liveTinted = false;
        penArch = null;
        RIPPLES.length = 0;
        console.info('[结束] 播放结束 · 天气回落');
      }

      function stopFileSrc() {
        if (!fileSrc) return;
        fileSrc.onended = null;
        try { fileSrc.stop(); } catch (e) { }
        try { fileSrc.disconnect(); } catch (e) { }
        fileSrc = null;
      }
      async function ensureCtx() {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        if (!analyser) {
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0.55;
          freq = new Uint8Array(analyser.frequencyBinCount);
          timeBuf = new Float32Array(analyser.fftSize);
        }
        return audioCtx;
      }
      async function playFile() {
        if (!fileBuf) return;
        await ensureCtx();
        if (fileOff >= fileBuf.duration - 0.02) fileOff = 0;
        stopFileSrc();
        fileSrc = audioCtx.createBufferSource();
        fileSrc.buffer = fileBuf;
        fileSrc.loop = fileLoop;
        fileSrc.connect(analyser);
        fileSrc.connect(audioCtx.destination);
        fileSrc.onended = () => {
          if (fileLoop) return;
          fileRun = false;
          fileOff = fileBuf.duration;
          handlePlaybackEnd();
          syncFileUI();
        };
        fileT0 = audioCtx.currentTime - fileOff;
        fileSrc.start(0, fileOff);
        fileRun = true;
        if (srcMode !== 'mic') srcMode = 'file';
        syncFileUI();
      }
      function pauseFile() {
        if (!fileRun) return;
        fileOff = fileTime();
        stopFileSrc();
        fileRun = false;
        syncFileUI();
      }
      async function toggleFile() { if (fileRun) pauseFile(); else await playFile(); }
      function stopFile() { stopFileSrc(); fileRun = false; fileOff = 0; syncFileUI(); }

      async function loadAudioFile(file) {
        if (!file) return;
        const isAudio = /^audio\//.test(file.type) ||
          /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i.test(file.name);
        if (!isAudio) { fail('不是音频文件：' + file.name); return; }
        const e1 = elFile(); if (e1) e1.textContent = '解码中…';
        try {
          const ctx = await ensureCtx();
          fileBuf = await ctx.decodeAudioData(await file.arrayBuffer());
        } catch (e) {
          const e2 = elFile(); if (e2) e2.textContent = '解码失败';
          fail('音频解码失败：' + ((e && e.message) || file.name) +
            '\n\n常见原因：\n  · 浏览器不支持该编码（试试 wav / mp3 / ogg）\n  · 文件损坏');
          return;
        }
        fileOff = 0;
        if (srcMode === 'mic') {
          srcMode = 'demo';
          const mb = document.getElementById('b-mic');
          if (mb) { mb.classList.remove('on'); mb.textContent = '开启麦克风'; }
        }
        const nm = file.name;
        const e3 = elFile();
        if (e3) e3.textContent = nm.length > 16 ? nm.slice(0, 15) + '…' : nm;
        await playFile();
      }

      /* 5. 施工进度 */
      let buildT = 0, buildHoldT = 0;
      const BUILD_DUR = 22, BUILD_HOLD = 6;

      const ramp01 = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
      const easeBar = (t, a, b) => { const x = ramp01(t, a, b); return x * x * (3 - 2 * x); };

      function buildProgress(dtRaw) {
        if (srcMode === 'file' && fileBuf) {
          buildT = Math.min(1, Math.max(0, fileTime() / Math.max(0.1, fileBuf.duration)));
          return buildT;
        }
        if (buildT < 1) {
          buildT = Math.min(1, buildT + dtRaw / BUILD_DUR);
          buildHoldT = 0;
        } else {
          buildHoldT += dtRaw;
          if (buildHoldT > BUILD_HOLD) { buildT = 0; buildHoldT = 0; }
        }
        return buildT;
      }

      /* 6. Three.js 初始化 */
      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas: cvs, antialias: true, alpha: false });
      } catch (e) {
        fail('WebGL 初始化失败：' + e.message);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.localClippingEnabled = true;   // 逐层搭建用的水平裁剪面
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(
        cam.fov * 180 / Math.PI, window.innerWidth / window.innerHeight, 0.05, 320);
      /* far=320：自然风第三层远山在 205~265，原来的 200 会把它裁掉；320 略大于雾的 far(310)，保证雾外没有可见几何 */

      scene.background = new THREE.Color(0x0a1018);
      scene.fog = new THREE.Fog(0x0a1018, 12, 46);

      /* ---- 灯光 ---- */
      const sun = new THREE.DirectionalLight(0xffd9b0, 3.8);
      sun.position.set(-6.2, 8.0, 6.6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -7;
      sun.shadow.camera.right = 7;
      sun.shadow.camera.top = 7;
      sun.shadow.camera.bottom = -7;
      sun.shadow.camera.near = 0.5;
      sun.shadow.camera.far = 32;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.035;
      sun.shadow.radius = 1;
      sun.shadow.blurSamples = 8;
      scene.add(sun);
      scene.add(sun.target); // 光源加进场景

      const fill = new THREE.DirectionalLight(0x6fa0d8, 0.85);

      /* 夜景科技轮廓光：从太阳反方向打一盏冷色光，只勾建筑边缘（rim light）；强度只在夜景生效，颜色跟随音乐色相 -> 科幻霓虹感 */
      const rimLight = new THREE.DirectionalLight(0x00e5ff, 0.0);
      rimLight.position.set(6.4, 4.6, -6.8);
      rimLight.castShadow = false;
      scene.add(rimLight);
      fill.position.set(5.5, 3.2, -7.8);
      scene.add(fill);

      const hemi = new THREE.HemisphereLight(0x9FBCDC, 0x6A6156, 0.55);
      scene.add(hemi);

      /* 7. 贴图与材质 */
      function setModeLabel(txt) {
        const el = document.getElementById('v-tex');
        if (el) el.textContent = txt;
      }

      /* 默认材质（贴图加载失败时的兜底） */
      /* 像素风材质组 —— 平涂、无贴图、flatShading；配色取自 Kenney City Kit Commercial 的调色板 */
      const PIX = {
        concrete: new THREE.MeshStandardMaterial({
          color: 0xE9A97E, roughness: 1.0, metalness: 0.0, flatShading: true
        }),
        metal: new THREE.MeshStandardMaterial({
          color: 0x5B6675, roughness: 0.85, metalness: 0.15, flatShading: true
        }),
        glass: new THREE.MeshStandardMaterial({
          color: 0x8FB8DC, roughness: 0.55, metalness: 0.0,
          transparent: true, opacity: 0.72, flatShading: true,
          side: THREE.DoubleSide, depthWrite: false
        }),
        paving: new THREE.MeshStandardMaterial({
          color: 0xC3CAD2, roughness: 1.0, metalness: 0.0, flatShading: true
        }),
        /* 夜景地面：深色沥青。浅灰地面朝上、吃满半球光，在暗环境里会像"自己在发光" */
        pavingNight: new THREE.MeshStandardMaterial({
          color: 0x1B1F25, roughness: 1.0, metalness: 0.0
        }),
        dark: new THREE.MeshStandardMaterial({
          color: 0x3A4049, roughness: 1.0, metalness: 0.0, flatShading: true
        }),
        /* 窗户：不透明浅蓝，Kenney 楼的主体就是这个颜色 */
        window: new THREE.MeshStandardMaterial({
          color: 0x9FC6E8, roughness: 0.62, metalness: 0.0, flatShading: true
        }),
        canvas: new THREE.MeshStandardMaterial({
          color: 0xF3EDE2, roughness: 0.95, metalness: 0.0
        }),
        /* 夜景画布：科技感深色面板（近黑蓝 + 极淡青色自发光，像工业屏） */
        canvasNight: new THREE.MeshStandardMaterial({
          color: 0x0C141C, roughness: 0.42, metalness: 0.35,
          emissive: 0x001A24, emissiveIntensity: 0.85
        }),
        frame: new THREE.MeshStandardMaterial({
          color: 0x2E333A, roughness: 0.8, metalness: 0.1
        }),
        /* 自然风：草地与泥土 */
        grass: new THREE.MeshStandardMaterial({
          color: 0x7EA24F, roughness: 1.0, metalness: 0.0
        }),
        dirt: new THREE.MeshStandardMaterial({
          color: 0x8A7455, roughness: 1.0, metalness: 0.0
        }),
      };

      /* ---- tech decoration: cyan grid on the night canvas ---- */
      try {
        const GR = 256;
        const gcv = document.createElement('canvas');
        gcv.width = gcv.height = GR;
        const g2 = gcv.getContext('2d');
        if (g2) {
          /* mid-dark base so the grid survives being multiplied in */
          g2.fillStyle = '#1A2632';
          g2.fillRect(0, 0, GR, GR);
          g2.strokeStyle = 'rgba(0,240,255,0.55)';
          g2.lineWidth = 2;
          for (let k = 0; k <= 8; k++) {
            const p = Math.round((k / 8) * GR) + 0.5;
            g2.beginPath(); g2.moveTo(p, 0); g2.lineTo(p, GR); g2.stroke();
            g2.beginPath(); g2.moveTo(0, p); g2.lineTo(GR, p); g2.stroke();
          }
          g2.strokeStyle = 'rgba(0,240,255,0.90)';
          g2.lineWidth = 4;
          g2.strokeRect(2, 2, GR - 4, GR - 4);
          const gtex = new THREE.CanvasTexture(gcv);
          gtex.colorSpace = THREE.SRGBColorSpace;
          if (THREE.RepeatWrapping !== undefined) {
            gtex.wrapS = THREE.RepeatWrapping;
            gtex.wrapT = THREE.RepeatWrapping;
          }
          /* 2x2 tiles, 8 cells each -> 0.30 world units per cell (visible) */
          if (gtex.repeat && gtex.repeat.set) gtex.repeat.set(2, 2);
          PIX.canvasNight.map = gtex;
          PIX.canvasNight.emissiveMap = gtex;
          if (PIX.canvasNight.color && PIX.canvasNight.color.setHex) PIX.canvasNight.color.setHex(0xFFFFFF);
          if (PIX.canvasNight.emissive && PIX.canvasNight.emissive.setHex) PIX.canvasNight.emissive.setHex(0xFFFFFF);
          PIX.canvasNight.emissiveIntensity = 0.52;
          PIX.canvasNight.needsUpdate = true;
        }
      } catch (e) { /* canvas unavailable */ }

      /* 8. HDR 环境（Radiance .hdr 手动解析，不依赖 addon） */
      async function loadHDR(url, maxWidth) {
        const r = await fetch(url);
        if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
        const bytes = new Uint8Array(await r.arrayBuffer());
        let p = 0;
        const readLine = () => {
          let s = '';
          while (p < bytes.length && bytes[p] !== 0x0a) s += String.fromCharCode(bytes[p++]);
          p++;
          return s;
        };
        // Radiance 头：连续若干行，遇到空行结束；空行之后那一行才是分辨率
        let w = 0, h = 0;
        for (; ;) {
          const l = readLine();
          if (p >= bytes.length) break;
          if (l === '') break;                       // 空行 = 头结束
          const m = l.match(/-Y\s+(\d+)\s+\+X\s+(\d+)/);
          if (m) { h = +m[1]; w = +m[2]; }            // 少数文件把分辨率写在头里
        }
        if (!w || !h) {
          const res = readLine();                      // 空行后的分辨率行
          const m = res.match(/-Y\s+(\d+)\s+\+X\s+(\d+)/);
          if (m) { h = +m[1]; w = +m[2]; }
        }
        if (!w || !h) throw new Error('HDR 头解析失败（未找到 -Y/-X 分辨率行）');

        // 4K HDR 全量解析要 134MB Float32，按需降采样
        const step = Math.max(1, Math.ceil(w / (maxWidth || w)));
        const ow = Math.max(1, Math.floor(w / step));
        const oh = Math.max(1, Math.floor(h / step));
        const out = new Float32Array(ow * oh * 4);
        const scan = new Uint8Array(w * 4);
        for (let y = 0; y < h; y++) {
          const b0 = bytes[p++], b1 = bytes[p++], b2 = bytes[p++], b3 = bytes[p++];
          if (b0 === 2 && b1 === 2 && (b2 & 0x80) === 0) {
            const sw = (b2 << 8) | b3;
            for (let c = 0; c < 4; c++) {
              let x = 0;
              while (x < sw && p < bytes.length) {
                let cnt = bytes[p++];
                if (cnt > 128) {
                  cnt -= 128;
                  const v = bytes[p++];
                  for (let i = 0; i < cnt && x + i < w; i++) scan[(x + i) * 4 + c] = v;
                } else {
                  for (let i = 0; i < cnt && x + i < w; i++) scan[(x + i) * 4 + c] = bytes[p++];
                }
                x += cnt;
              }
            }
          } else {
            scan[0] = b0; scan[1] = b1; scan[2] = b2; scan[3] = b3;
            if (w > 1) scan.set(bytes.subarray(p, p + (w - 1) * 4), 4);
            p += (w - 1) * 4;
          }
          if (y % step !== 0) continue;
          const oy = (y / step) | 0;
          for (let ox = 0; ox < ow; ox++) {
            const sx = ox * step;
            const e = scan[sx * 4 + 3];
            const i4 = (oy * ow + ox) * 4;
            if (e === 0) { out[i4] = out[i4 + 1] = out[i4 + 2] = 0; out[i4 + 3] = 1; }
            else {
              const f = Math.pow(2, e - 128) / 255;
              out[i4] = scan[sx * 4] * f;
              out[i4 + 1] = scan[sx * 4 + 1] * f;
              out[i4 + 2] = scan[sx * 4 + 2] * f;
              out[i4 + 3] = 1;
            }
          }
        }
        const tex = new THREE.DataTexture(out, ow, oh, THREE.RGBAFormat, THREE.FloatType);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.LinearSRGBColorSpace;
        tex.needsUpdate = true;
        return tex;
      }

      /* 程序化等距圆柱天空（HDR 都加载失败时的兜底） */
      let procSky = null;
      let skyCached = null, skyName = '';

      /* 只取天空贴图本身（不做 PMREM），给像素风当背景 */
      /* ---- night sky HDR ---- */
      const NIGHT_SKY_URL = 'hdri/kloppenheim_02_puresky_2k.hdr';
      const NIGHT_SKY_GAIN = 0.26;        /* dim the daylight puresky down to night */
      let nightSkyTex = null, nightSkyLoading = false, nightSkyFailed = false;
      let nightSkyApplied = false;
      let daySkyTex = null;

      async function ensureNightSkyTex() {
        if (nightSkyTex || nightSkyLoading || nightSkyFailed) return nightSkyTex;
        nightSkyLoading = true;
        try {
          const t = await loadHDR(NIGHT_SKY_URL, 2048);
          if (t) {
            t.mapping = THREE.EquirectangularReflectionMapping;
            t.colorSpace = THREE.LinearSRGBColorSpace;
            t.needsUpdate = true;
            nightSkyTex = t;
            console.info('[night] night sky HDR loaded: ' + NIGHT_SKY_URL);
          } else {
            nightSkyFailed = true;
          }
        } catch (e) {
          nightSkyFailed = true;
          console.warn('[night] night sky HDR failed', e && e.message);
        }
        nightSkyLoading = false;
        return nightSkyTex;
      }

      async function ensureSkyTex() {
        if (skyCached) return skyCached;
        for (const name of ['hdri/sky.hdr', 'sky.hdr', 'studio.hdr']) {
          try {
            skyCached = await loadHDR(name, 2048);
            skyName = name;
            console.info('[sky] loaded ' + name + ' (' + Math.round(skyCached.image.width) + 'x' +
              Math.round(skyCached.image.height) + ')');
            return skyCached;
          } catch (e) { /* 试下一个 */ }
        }
        return null;
      }

      /* 9. 建筑几何 */
      const root = new THREE.Group();
      scene.add(root);


      /* 建筑工厂 —— 一次可绘制多栋；每栋楼独立一套网格；实例化层板/竖挺各自一份 */

      /* 地面 */
      const groundGeo = new THREE.PlaneGeometry(240, 240);
      const ground = new THREE.Mesh(groundGeo, PIX.paving);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = 0;
      ground.receiveShadow = true;
      root.add(ground);

      /* 像素风：中央画布 + 城市背景 */
      const canvasGroup = new THREE.Group();
      canvasGroup.visible = false;
      root.add(canvasGroup);

      /* 画布尺寸单点定义：原 4.02，适度放大到 4.80（线性 +19%，面积 +43%） */
      const CANVAS_SIZE = 4.80;
      const CANVAS_FRAME = CANVAS_SIZE + 0.28;   // 边框比画面外露 0.14/边

      const canvasFrame = new THREE.Mesh(
        new THREE.BoxGeometry(CANVAS_FRAME, 0.06, CANVAS_FRAME), PIX.frame);
      canvasFrame.position.y = 0.010;
      canvasFrame.receiveShadow = true;
      canvasGroup.add(canvasFrame);

      const canvasTop = new THREE.Mesh(
        new THREE.BoxGeometry(CANVAS_SIZE, 0.02, CANVAS_SIZE), PIX.canvas);
      canvasTop.position.y = 0.048;
      canvasTop.receiveShadow = true;
      canvasGroup.add(canvasTop);

      /* 绘制物「不出画布」约束；可绘制面是 canvasTop 的 CANVAS_SIZE×CANVAS_SIZE（±2.40），留 0.06 边 → ±2.34。 */
      const CANVAS_LIMIT = CANVAS_SIZE / 2 - 0.06;          // 2.34

      function fitToCanvas(px, pz, halfW, cellHalf) {
        /* ① 先按「与相邻个体的最小间距」限制横向半宽 */
        const capHW = Math.min(halfW, cellHalf);

        /* ② 再夹进画布 */
        const reachX = Math.abs(px) + capHW;
        const reachZ = Math.abs(pz) + capHW;
        const fX = reachX > CANVAS_LIMIT ? CANVAS_LIMIT / reachX : 1;
        const fZ = reachZ > CANVAS_LIMIT ? CANVAS_LIMIT / reachZ : 1;
        const f = Math.min(1, fX, fZ);

        const hwFinal = capHW * f;
        const shrink = halfW > 1e-6 ? 1 - hwFinal / halfW : 0;

        return {
          x: px * f,
          z: pz * f,
          hFactor: halfW > 1e-6 ? hwFinal / halfW : 1,   // 横向压缩系数（<=1）
          vBoost: 1 + 0.50 * shrink,                    // 压掉的余量转成高度，最多 +50%
        };
      }

      /* 绘制物尺寸渐变；尺寸目标值来自 avgScale / AVG.pitch / AVG.flat / fitToCanvas，这些量本身是平滑的，但会被量化成 8 档（每档 12.5%） */
      const PEN_SIZE_TAU = 0.45;   /* 尺寸渐变时间常数（秒） */

      function smoothPenScale(p, sxzTarget, syTarget, dt) {
        if (p.sxzCur === undefined || !isFinite(p.sxzCur) || !isFinite(p.syCur)) {
          p.sxzCur = sxzTarget;      /* 第一次出现直接对齐，不从 0 长出来 */
          p.syCur = syTarget;
          return;
        }
        const k = 1 - Math.exp(-Math.max(0, dt) / PEN_SIZE_TAU);
        p.sxzCur += (sxzTarget - p.sxzCur) * k;
        p.syCur  += (syTarget  - p.syCur)  * k;
      }

      /* 绘制个体数：由「已播放音频的平均响度」决定；· 没有真实音频（demo 模式）时完全不绘制；· 有音频后，响度越大 -> 个体越多（smoothstep 映射） */
      /* 基调期：前 8 秒只听不画，累积音色特征，第 8 秒冻结成 TONE；—— 之后建筑「样式」由 TONE 决定并锁定，不再随音乐抖动 */
      const TONE_SEC = 8;
      const TONE = { bright: 0.5, tonal: 0.5, weight: 0.5, energy: 0.5, ready: false, t: 0, ver: 0 };

      function resetTone() {
        TONE.bright = TONE.tonal = TONE.weight = TONE.energy = 0.5;
        TONE.ready = false;
        TONE.t = 0;
        penArch = null;   // 基调重测 -> 建筑原型也重新选
        TONE.ver++;
        liveTinted = false;
        LIVE_TONE.bright = LIVE_TONE.tonal = LIVE_TONE.weight = 0.5;
        /* 注意：这里刻意不调 resetCityTone() —— 保留上一次的配色，等新基调测定完成后再平滑换过去，避免重绘后 8 秒`没颜色` */
        for (const p of PEN) if (p) { p.tinted = false; p.rippled = false; p.palK = 0; }
        RIPPLES.length = 0;
        /* 只还原「白天楼群」，绝不能用 cityGroup.children：cityGroup 是父节点，同时装着 cityDayGroup 与 cityNightGroup */
        traverseDayCity(o => {
          if (o.isMesh && o.userData && o.userData.baseMat) o.material = o.userData.baseMat;
        });
        for (const p of NATURE_PENS) if (p) p.tinted = false;
      }

      function updateTone(dt) {
        if (!audioLive() || TONE.ready) return;
        TONE.t += dt;
        const k = 1 - Math.exp(-dt / 0.8);
        TONE.bright += (FEAT.cent - TONE.bright) * k;   // 明暗
        TONE.tonal += ((1 - FEAT.flat) - TONE.tonal) * k;   // 噪谐
        TONE.weight += (FEAT.low - TONE.weight) * k;   // 轻重
        TONE.energy += (AVG.loud - TONE.energy) * k;   // 能量
        if (TONE.t >= TONE_SEC) {
          TONE.ready = true;
          TONE.ver++;
          console.info('[基调] 已定 明暗=' + TONE.bright.toFixed(2) +
            ' 噪谐=' + TONE.tonal.toFixed(2) +
            ' 轻重=' + TONE.weight.toFixed(2) +
            ' 能量=' + TONE.energy.toFixed(2));
        }
      }

      /* 音色 → 建筑主色（冷 ↔ 暖；亮 ↔ 沉） */
      function toneTint(src) {
        const s = src || TONE;
        const b = s.bright, w = s.weight;
        return [
          0.86 + 0.26 * w + 0.06 * (1 - b),      // R：重低音偏暖
          0.94 + 0.05 * Math.sin(Math.PI * w),
          0.90 + 0.26 * (1 - w) + 0.06 * b,      // B：高频明亮偏冷
        ];
      }

      /* 情绪 → 单一颜色；u = bright - weight ：-1 = 暗·重低音，+1 = 亮·轻高频。 */
      const _emoColor = new THREE.Color();

      /* 典型曲目的 bright - weight 中位约 0.12；减掉它，中性状态落在 u = 0 */
      const EMO_BIAS = 0.12;

      function emotionU() {
        return Math.max(-1, Math.min(1,
          (LIVE_TONE.bright - LIVE_TONE.weight - EMO_BIAS) * 2.2));
      }

      /* 色相管「方向」：u=-1 琥珀 22°，u=+1 蓝紫 238°；饱和度管「强度」：|u| 越大越有色，u≈0 时趋近中性 ——；这样不会出现"中段一片青绿惨白"，也不会出现单调的固定蓝。 */
      function emotionHS(t) {
        const u = emotionU();
        const h = 0.060 + 0.600 * ((u + 1) / 2);
        const s = 0.14 + 0.42 * Math.abs(u);
        const l = 0.22 + 0.10 * AVG.loud;     /* 明度压低：自发光要上色而不是加白 */
        return [h, s, l];
      }

      /* 情绪 → 暖冷色偏（乘性，只改色不改亮度）。用于 palette 模式给绘制物上色。 */
      function emotionCast() {
        const u = emotionU();
        return [1 - 0.14 * u, 1.0, 1 + 0.14 * u];
      }

      /* 返回共享的 Color 实例（不要长期持有，每帧会被覆盖） */
      function emotionColor() {
        const hs = emotionHS(LIVE_TONE);
        _emoColor.setHSL(hs[0], hs[1], hs[2]);
        return _emoColor;
      }

      /* 树冠情绪色（自然风绘制区的树 pen 用）；不直接套 emotionHS：楼体的琥珀↔蓝紫放到叶子上会像塑料。 */
      const _leafColor = new THREE.Color();

      function leafEmotionColor() {
        const u = emotionU();
        const h = 0.26 + 0.14 * u;                        /* 0.12 琥珀 43°  ↔  0.40 青绿 144° */
        const s = 0.52 + 0.14 * Math.abs(u);              /* 0.52 ~ 0.66，别往薄荷荧光走 */
        const l = 0.40 + 0.12 * Math.min(1, 0.35 + AVG.loud);
        _leafColor.setHSL(h, s, l);
        return _leafColor;
      }

      /* ---------- 基调期的烟雾粒子 ---------- */
      /* 背景建筑配色：material.color 乘法；color 默认是 (1,1,1) —— 乘起来等于原色，什么都不改。 */
      /* 1.0 = 与画布绘制区完全同一标准（绘制区直接用 toneTint() 原值）；0.0 = 关闭；一般不建议改小，否则画布内外会不一致 */
      const CITY_TINT = 1.0;
      let cityTintVer = -1;
      let cityTintN = -1;   // 上次上色时的建筑数（异步加载完的要补上色）

      /* ；这里把同一条 tone 曲线铺到整个环境：· 灯光颜色（sun / hemi / fill）：影响场景里的一切，是最强的整体信号；· 地面与道路：乘性色偏，不改变亮度 */
      const ENV_BASE = {};
      const ENV_BASE_NUM = {};

      function ensureEnvBase(key, color) {
        if (!ENV_BASE[key] && color && color.clone) ENV_BASE[key] = color.clone();
        return ENV_BASE[key];
      }

      function ensureEnvBaseNum(key, v) {
        if (ENV_BASE_NUM[key] === undefined) ENV_BASE_NUM[key] = v;
        return ENV_BASE_NUM[key];
      }

      let ENV_ROAD_MATS = null;

      function envRoadMats() {
        /* 道路是异步建立的：只有拿到非空表才缓存，空表就下次再试 */
        if (ENV_ROAD_MATS && ENV_ROAD_MATS.length) return ENV_ROAD_MATS;
        ENV_ROAD_MATS = [];
        if (typeof roadGroup === 'undefined' || !roadGroup) return ENV_ROAD_MATS;
        const seen = new Set();
        roadGroup.traverse(o => {
          if (!o.isMesh || !o.material || !o.material.color) return;
          const m = o.material;
          if (seen.has(m.uuid)) return;
          seen.add(m.uuid);
          if (!m.__roadRGB) m.__roadRGB = [m.color.r, m.color.g, m.color.b];
          ENV_ROAD_MATS.push(m);
        });
        return ENV_ROAD_MATS;
      }

      function applyEnvTone() {
        if (mode !== 'city') return;          /* 自然风由天气系统驱动 */
        if (CITY_TINT <= 0) return;
        const dayK = 1 - NIGHT.t;
        if (dayK <= 0.02) return;             /* 夜景不叠加 */
        const c = toneTint(LIVE_TONE);
        const k = CITY_TINT * dayK;
        const mr = 1 + (c[0] - 1) * k;
        const mg = 1 + (c[1] - 1) * k;
        const mb = 1 + (c[2] - 1) * k;

        /* 灯光：从基色重算，避免逐帧自乘 */
        if (sun && sun.color) {
          const b = ensureEnvBase('sun', sun.color);
          if (b) sun.color.setRGB(b.r * mr, b.g * mg, b.b * mb);
        }
        if (hemi) {
          if (hemi.color) {
            const b = ensureEnvBase('hemi', hemi.color);
            if (b) hemi.color.setRGB(b.r * mr, b.g * mg, b.b * mb);
          }
          if (hemi.groundColor) {
            const bg2 = ensureEnvBase('hemiG', hemi.groundColor);
            if (bg2) hemi.groundColor.setRGB(bg2.r * mr, bg2.g * mg, bg2.b * mb);
          }
        }
        if (fill && fill.color) {
          const b = ensureEnvBase('fill', fill.color);
          if (b) fill.color.setRGB(b.r * mr, b.g * mg, b.b * mb);
        }

        /* 地面不在这里写：它有自己的驱动层 applyGroundDrive()
           （情绪色偏 + 亮度呼吸 + 夜景霓虹网格，三者共用一份基色重算） */

        /* 道路：复用道路夜景用的 __roadRGB 基色，叠加夜间压暗系数 */
        const rm = envRoadMats();
        if (rm.length) {
          const kRoad = roadNightState ? 0.16 : 1;
          for (let i = 0; i < rm.length; i++) {
            const m = rm[i];
            const b = m.__roadRGB;
            if (!b) continue;
            m.color.setRGB(b[0] * kRoad * mr, b[1] * kRoad * mg, b[2] * kRoad * mb);
          }
        }

        /* 雾色与天空亮度必须用【绝对值】重算，绝不能乘在当帧结果上：updateNight 在 NIGHT.t <= 0.015 时 early return，不会重置这两项 */
        if (dayK >= 0.985) {
          if (scene.fog && scene.fog.color && scene.fog.color.setRGB) {
            const fb = ensureEnvBase('fog', scene.fog.color);
            if (fb) scene.fog.color.setRGB(fb.r * mr, fb.g * mg, fb.b * mb);
          }
          if (typeof scene.backgroundIntensity === 'number') {
            const skyBase = ensureEnvBaseNum('skyI', SKY_BG * 2.10);
            const bi = 0.94 + 0.12 * LIVE_TONE.bright;   /* 明亮段天空更亮 */
            scene.backgroundIntensity = skyBase * (1 + (bi - 1) * CITY_TINT);
          }
        }
      }

      /* 只遍历「白天」楼群；cityGroup 是父节点，里面装着 cityDayGroup 与 cityNightGroup。 */
      /* ==========================================================
         地面音频驱动层（城市风，白天 + 夜景都生效）
         三层叠加，共用同一份基色重算，避免多个写入点互相覆盖：
           1) 情绪色偏：与建筑同源（toneTint），但地面幅度更强
           2) 亮度呼吸：整体乘性 ±8%，随响度起伏
           3) 夜景霓虹网格：pavingNight 的 emissiveMap 用程序化网格，
              亮度随响度、色相跟霓虹、并随时间缓慢下滑
         ?groundfx=0 回到旧观感；?groundgrid=off 只关网格。
         ========================================================== */
      function makeGroundGridTexture() {
        try {
          const S = 512;
          const cv = document.createElement('canvas');
          cv.width = cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;
          /* 底色纯黑：emissiveMap 只取 RGB，黑色即"不发光" */
          g.fillStyle = '#000';
          g.fillRect(0, 0, S, S);
          /* 细网格 */
          g.strokeStyle = 'rgba(255,255,255,0.26)';
          g.lineWidth = 1;
          const step = S / 16;
          for (let i = 0; i <= S; i += step) {
            g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke();
            g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke();
          }
          /* 主网格 */
          g.strokeStyle = 'rgba(255,255,255,0.88)';
          g.lineWidth = 3;
          for (let i = 0; i <= S; i += S / 4) {
            g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke();
            g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke();
          }
          const t = new THREE.CanvasTexture(cv);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(24, 24);          /* 240 单位 / 24 = 10 单位一个主格 */
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          return t;
        } catch (e) { return null; }
      }

      /* 地面呼吸用的自适应包络（hi/lo 快落慢回升）+ 暖冷目标色 */
      const GROUND_SMOOTH_TAU = 0.75;                  /* 秒：色相轴的平滑时间常数 */
      const GND = { wS: 0.42, wS2: 0.42, wSlow: 0.42, wInit: false };
      const GROUND_WARM = new THREE.Color(0xDBAF72);   /* 暖：琥珀纸 */
      const GROUND_COOL = new THREE.Color(0x93B4DA);   /* 冷：青灰蓝 */
      const _gndCol = new THREE.Color();

      /* ==========================================================
         节拍跟踪（BPM 与一小节相位）
         目标：不管 BPM 多少，地面都是「一小节一次完整起伏」。
         做法：
           1) 用原始频谱通量 FEAT_T.flux 检测 onset（相对于自适应均值的突增）
           2) 把 onset 间隔压进直方图，取众数当拍长（比自相关便宜且够稳）
           3) 相位 phase ∈ [0,1) 按 拍长×每小节拍数 前进；
              每次 onset 用 PLL 往拍网格上拉，强击往小节起点拉
         静音或检测不到时，相位按上次拍长自由运行（默认 120 BPM）。
         ========================================================== */
      const TEMPO = {
        bins: new Float32Array(72),   /* 0.22 ~ 1.62 秒的拍长直方图 */
        lo: 0.22, hi: 1.62,
        last: -1,                     /* 上次 onset 时间 */
        lastBar: -1,                  /* 上次强击重置小节起点的时间 */
        mean: 0,                      /* flux 慢均值（自适应阈值） */
        period: 0.50,                 /* 拍长（秒），默认 120 BPM */
        conf: 0,                      /* 置信度 0..1 */
        phase: 0,                     /* 小节内相位 0..1，0 = 重音 */
        t: 0,                         /* 累计时间 */
        estT: 0,                      /* 距离上次估计的时间 */
      };

      function tempoBinOf(d) {
        const n = TEMPO.bins.length;
        const u = (d - TEMPO.lo) / (TEMPO.hi - TEMPO.lo);
        return Math.round(u * (n - 1));
      }

      function updateTempo(dt) {
        TEMPO.t += dt;
        const flux = (typeof FEAT_T !== 'undefined' && FEAT_T.flux) || 0;
        const beats = Math.max(1, GROUND_BAR | 0);

        /* 自适应均值：flux 的长期水平 */
        TEMPO.mean += (flux - TEMPO.mean) * (1 - Math.exp(-dt / 1.5));

        /* --- onset 检测：明显突增 + 距上次足够远（>= 0.55 拍） --- */
        const thr = Math.max(0.08, TEMPO.mean * 1.35 + 0.04);
        if (flux > thr && (TEMPO.last < 0 || TEMPO.t - TEMPO.last > TEMPO.period * 0.55)) {
          if (TEMPO.last >= 0) {
            const d = TEMPO.t - TEMPO.last;
            if (d >= TEMPO.lo && d <= TEMPO.hi) {
              /* 高斯撒点：容忍节拍抖动 */
              const c = tempoBinOf(d);
              for (let k = -2; k <= 2; k++) {
                const idx = c + k;
                if (idx < 0 || idx >= TEMPO.bins.length) continue;
                TEMPO.bins[idx] += Math.exp(-(k * k) / 2.0);
              }
            }
          }
          /* --- PLL：把相位拉到拍网格 / 小节起点 ---
             注意：鼓点落在每一拍时，"强击就重置小节"会被每拍触发，
             于是地面变成"每拍一次"。所以强击重置加了限速：
             同一小节内最多重置一次（间隔需 > 0.7 小节）。 */
          const barDurNow = Math.max(0.25, TEMPO.period * beats);
          const beatPos = TEMPO.phase * beats;
          const strong = flux > (TEMPO.mean * 2.0 + 0.10);
          let target = Math.round(beatPos) / beats;        /* 默认：拉到最近拍 */
          let gain = 0.05;
          if (strong && (TEMPO.lastBar < 0 || TEMPO.t - TEMPO.lastBar > barDurNow * 0.7)) {
            target = (TEMPO.phase > 0.5) ? 1 : 0;          /* 强击 -> 小节起点 */
            gain = 0.12;
            TEMPO.lastBar = TEMPO.t;
          }
          TEMPO.phase += (target - TEMPO.phase) * gain;
          TEMPO.last = TEMPO.t;
        }

        /* --- 每 0.5 秒重估一次拍长，并做时间衰减 --- */
        TEMPO.estT += dt;
        if (TEMPO.estT >= 0.5) {
          TEMPO.estT = 0;
          let best = -1, bestV = 0, sum = 0;
          for (let i = 0; i < TEMPO.bins.length; i++) {
            TEMPO.bins[i] *= 0.94;
            sum += TEMPO.bins[i];
            if (TEMPO.bins[i] > bestV) { bestV = TEMPO.bins[i]; best = i; }
          }
          if (best >= 0 && bestV > 0.6) {
            const n = TEMPO.bins.length;
            const d = TEMPO.lo + (best / (n - 1)) * (TEMPO.hi - TEMPO.lo);
            /* 八度纠错：把拍长折叠进 70~160 BPM 的常用区间。
               鼓点/军鼓会让 onset 落在 8 分音符上，检测出"半拍"，
               于是"一小节"被算成 2 拍 —— 折叠后等效于把 BPM 翻倍。 */
            let p = Math.max(0.27, Math.min(1.5, d));
            while (p < 0.375) p *= 2;
            while (p > 0.857) p /= 2;
            /* 手动倍率：?bpmmul=2 让 BPM 再翻倍（拍长减半） */
            p = Math.max(0.12, Math.min(2.4, p / BPMMUL));
            /* 平滑跟随；偏差大时直接跳，避免折叠后要磨很久 */
            const jump = Math.abs(p - TEMPO.period) > 0.25;
            TEMPO.period += (p - TEMPO.period) * (jump ? 0.6 : 0.25);
            TEMPO.conf = Math.min(1, bestV / (sum + 1e-6));
          } else {
            TEMPO.conf *= 0.95;
          }
        }

        /* --- 相位推进：一小节 = 拍长 × 每小节拍数 --- */
        const barDur = Math.max(0.25, TEMPO.period * beats);
        TEMPO.phase += dt / barDur;
        TEMPO.phase -= Math.floor(TEMPO.phase);
      }

      function applyGroundDrive(dt) {
        if (mode !== 'city') return;
        if (CITY_TINT <= 0 && GROUND_FX <= 0) return;
        const dayK = Math.max(0, 1 - NIGHT.t);

        /* --- 1) 一小节一次完整起伏 ---
           相位来自 updateTempo：0 = 重音（峰），半小节 = 谷。
           形状用 1.4 次方的余弦：峰在重音上更尖、谷更平，
           听感上就是"重音亮起来、轻音慢慢退下去"。 */
        updateTempo(dt);
        let br = 1;
        if (GROUND_FX > 0) {
          const w = Math.pow(0.5 + 0.5 * Math.cos(TEMPO.phase * Math.PI * 2), 1.4);
          const amp = GROUND_FX * (0.20 * dayK + 0.12 * NIGHT.t);
          br = 1 + amp * (w * 2 - 1);
        }

        /* --- 2) 情绪色：低频占比决定冷暖 ---
           纯绝对值不行：多数曲子 FEAT.low 就在 0.45~0.55，正好压在中性点。
           所以用「相对本曲慢均值的摆动」为主（保证任何曲子都有变化），
           再混一点绝对值（低音重的曲子整体更暖）。
           色相仍用句子级平滑，不跟着每一拍闪。 */
        const tau = GROUND_SMOOTH_TAU;
        if (!GND.wInit) {
          GND.wS = LIVE_TONE.weight; GND.wS2 = GND.wS;
          GND.wSlow = GND.wS; GND.wInit = true;
        }
        const kW = 1 - Math.exp(-dt / tau);
        GND.wS += (LIVE_TONE.weight - GND.wS) * kW;
        GND.wS2 += (GND.wS - GND.wS2) * kW;
        GND.wSlow += (GND.wS2 - GND.wSlow) * (1 - Math.exp(-dt / 4.0));
        const axisAbs = Math.max(-1, Math.min(1, (GND.wS2 - 0.42) * 3.0));
        const axisRel = Math.max(-1, Math.min(1, (GND.wS2 - GND.wSlow) * 10.0));
        const axis = Math.max(-1, Math.min(1, 0.35 * axisAbs + 0.65 * axisRel));
        const kCol = Math.min(0.72, GROUND_FX * (0.60 * dayK + 0.24 * NIGHT.t));
        const tgt = (axis > 0) ? GROUND_WARM : GROUND_COOL;
        const mix = Math.abs(axis) * kCol;

        if (PIX.paving && PIX.paving.color) {
          const b = ensureEnvBase('paving', PIX.paving.color);
          if (b) {
            _gndCol.copy(b).lerp(tgt, mix);
            PIX.paving.color.setRGB(_gndCol.r * br, _gndCol.g * br, _gndCol.b * br);
          }
        }

        /* --- 夜景地面：同样的色相 + 呼吸，幅度收一半 --- */
        if (PIX.pavingNight && PIX.pavingNight.color && GROUND_FX > 0) {
          const bn = ensureEnvBase('pavingNight', PIX.pavingNight.color);
          if (bn) {
            _gndCol.copy(bn).lerp(tgt, mix * 0.5);
            const brn = 1 + (br - 1) * 0.6 * NIGHT.t;
            PIX.pavingNight.color.setRGB(_gndCol.r * brn, _gndCol.g * brn, _gndCol.b * brn);
          }
        }

        /* --- 3) 夜景霓虹网格 --- */
        if (PIX.pavingNight) {
          const mat = PIX.pavingNight;
          const wantGrid = GROUND_GRID && GROUND_FX > 0 && NIGHT.t > 0.01;
          if (wantGrid) {
            if (!mat.emissiveMap) {
              const tex = makeGroundGridTexture();
              if (tex) { mat.emissiveMap = tex; mat.needsUpdate = true; }
            }
            if (mat.emissiveMap && mat.emissiveMap.offset) {
              /* 缓慢下滑，让网格"活"起来；速度与能量挂钩 */
              mat.emissiveMap.offset.y =
                (mat.emissiveMap.offset.y + dt * (0.006 + 0.020 * AVG.loud)) % 1;
            }
            if (mat.emissive && mat.emissive.setHSL) {
              const hs = neonHSFor(0, NIGHT.time);
              mat.emissive.setHSL(hs[0], Math.min(0.92, hs[1]), Math.max(0.45, hs[2]));
            }
            mat.emissiveIntensity = GROUND_FX * (0.05 + 0.40 * AVG.loud) * NIGHT.t;
          } else if (mat.emissiveIntensity) {
            mat.emissiveIntensity = 0;
          }
        }
      }

      function traverseDayCity(fn) {
        const kids = cityGroup.children;
        for (let i = 0; i < kids.length; i++) {
          const g = kids[i];
          if (!g || g === cityNightGroup) continue;
          g.traverse(fn);
        }
      }

      function applyCityTone() {
        if (CITY_TINT <= 0) return;
        if (!TONE.ready) return;
        if (liveTinted) return;        /* 实时配色已接管，避免互相覆盖 */
        /* 基调没变、建筑数也没变 -> 不用重复上色；（建筑是异步加载的，数量变化说明有新楼进来，需要补色） */
        if (TONE.ver === cityTintVer && cityGroup.children.length === cityTintN) return;
        cityTintVer = TONE.ver;
        cityTintN = cityGroup.children.length;

        const c = toneTint();
        const r = 1 + (c[0] - 1) * CITY_TINT;
        const g = 1 + (c[1] - 1) * CITY_TINT;
        const b = 1 + (c[2] - 1) * CITY_TINT;

        let n = 0;
        if (SHARED_MAT.size > 0) {
          /* 材质已共享：直接改共享材质，一次到位 */
          for (const mm of SHARED_MAT.values()) {
            if (mm.color && mm.color.setRGB) { mm.color.setRGB(r, g, b); n++; }
          }
        } else {
          traverseDayCity(o => {
            if (o.isMesh && o.material && o.material.color && o.material.color.setRGB) {
              o.material.color.setRGB(r, g, b);
              n++;
            }
          });
        }
        console.info('[配色] 背景建筑按基调上色 ' + n + ' 个材质 · ' +
          r.toFixed(3) + '/' + g.toFixed(3) + '/' + b.toFixed(3));
      }

      /* 基调重测时把背景建筑颜色恢复成原色 */
      function resetCityTone() {
        let n = 0;
        if (SHARED_MAT.size > 0) {
          for (const mm of SHARED_MAT.values()) {
            if (mm.color && mm.color.setRGB) { mm.color.setRGB(1, 1, 1); n++; }
          }
        } else {
          traverseDayCity(o => {
            if (o.isMesh && o.material && o.material.color && o.material.color.setRGB) {
              o.material.color.setRGB(1, 1, 1);
              n++;
            }
          });
        }
        cityTintVer = -1;
        cityTintN = -1;
        if (n) console.info('[配色] 背景建筑恢复原色 ' + n + ' 个材质');
      }

      /* ；现在改为每帧用「平滑后的实时音色」驱动 material.color：· 材质已共享（背景 3 份），每帧写入成本可忽略；· 平滑时间常数 0.75s，颜色缓慢流动，不会闪 */
      const LIVE_TONE = { bright: 0.5, tonal: 0.5, weight: 0.5 };
      let liveTinted = false;

      function updateLiveTone(dt) {
        if (CITY_TINT <= 0) return;
        if (!audioLive()) {
          /* 没音频 -> 交回基调配色（applyCityTone 管） */
          return;
        }

        const k = 1 - Math.exp(-dt / 0.75);
        LIVE_TONE.bright += (FEAT.cent - LIVE_TONE.bright) * k;
        LIVE_TONE.tonal += ((1 - FEAT.flat) - LIVE_TONE.tonal) * k;
        LIVE_TONE.weight += (FEAT.low - LIVE_TONE.weight) * k;

        const c = toneTint(LIVE_TONE);
        const r = 1 + (c[0] - 1) * CITY_TINT;
        const g = 1 + (c[1] - 1) * CITY_TINT;
        const b = 1 + (c[2] - 1) * CITY_TINT;

        /* 背景：共享材质，3 次写入覆盖全部 154 栋 */
        /* 色盘跟着实时音色走（冷暖 + 饱和度） */
        updatePalette(LIVE_TONE, dt);

        /* 尚未被辐射到的背景建筑：用整体冷暖色 */
        for (const mm of SHARED_MAT.values()) {
          if (mm.color && mm.color.setRGB) mm.color.setRGB(r, g, b);
        }

        /* 标记，让 applyCityTone 不要和实时配色打架 */
        liveTinted = true;
      }

      let smoke = null, smokeAmt = 0;
      /* 烟雾强制开关：null = 自动（有音频且基调未定才放）；1 = 强制开、0 = 强制关。 */
      let smokeForce = null;

      function makeSmokeTexture() {
        try {
          const S = 128;
          const cv = document.createElement('canvas');
          cv.width = cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;
          const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
          grd.addColorStop(0.00, 'rgba(255,255,255,0.90)');
          grd.addColorStop(0.40, 'rgba(255,255,255,0.32)');
          grd.addColorStop(1.00, 'rgba(255,255,255,0.00)');
          g.fillStyle = grd;
          g.fillRect(0, 0, S, S);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        } catch (e) { return null; }
      }

      const SMOKE_N = 240;
      let smokeSeed = null, smokePos = null;

      function buildSmoke() {
        if (smoke) return;
        const tex = makeSmokeTexture();
        const geo = new THREE.BufferGeometry();
        smokePos = new Float32Array(SMOKE_N * 3);
        smokeSeed = new Float32Array(SMOKE_N);
        for (let i = 0; i < SMOKE_N; i++) {
          const a = h1(i * 1.7) * Math.PI * 2;
          const r = h1(i * 2.3) * 1.9;
          smokePos[i * 3] = Math.cos(a) * r;
          smokePos[i * 3 + 1] = h1(i * 3.1) * 3.0;
          smokePos[i * 3 + 2] = Math.sin(a) * r;
          smokeSeed[i] = h1(i * 4.7);
        }
        geo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
        const mat = new THREE.PointsMaterial({
          size: 0.62, map: tex || null, transparent: true, depthWrite: false,
          opacity: 0, blending: THREE.AdditiveBlending, color: 0xE8E4DC,
        });
        smoke = new THREE.Points(geo, mat);
        smoke.visible = false;
        root.add(smoke);
        console.info('[基调] 烟雾系统就绪 ' + SMOKE_N + ' 粒');
      }

      function updateSmoke(dt, tsec) {
        if (!smoke) return;
        /* 自动：有音频 且 基调还没定 -> 放烟；smokeForce 不为 null 时强制覆盖 */
        const autoWant = (audioLive() && !TONE.ready) ? 1 : 0;
        const want = (smokeForce === null) ? autoWant : smokeForce;
        smokeAmt += (want - smokeAmt) * (1 - Math.exp(-dt * 3));
        smoke.visible = smokeAmt > 0.01;
        smoke.material.opacity = smokeAmt * (0.30 + 0.55 * AVG.loud);
        if (!smoke.visible) return;

        const pos = smoke.geometry.attributes.position.array;
        const speed = 0.35 + 0.85 * AVG.loud;
        for (let i = 0; i < SMOKE_N; i++) {
          const j = i * 3;
          pos[j + 1] += dt * speed * (0.6 + smokeSeed[i] * 0.9);
          pos[j] += dt * Math.sin(tsec * 0.7 + smokeSeed[i] * 6.28) * 0.10;
          pos[j + 2] += dt * Math.cos(tsec * 0.6 + smokeSeed[i] * 6.28) * 0.10;
          if (pos[j + 1] > 3.4) {
            const a = h1(i * 5.3 + Math.floor(tsec * 10)) * Math.PI * 2;
            const r = h1(i * 6.1 + Math.floor(tsec * 10)) * 1.9;
            pos[j] = Math.cos(a) * r;
            pos[j + 1] = 0.02;
            pos[j + 2] = Math.sin(a) * r;
          }
        }
        smoke.geometry.attributes.position.needsUpdate = true;
      }

      const DRAW_CFG = {
        city: { base: 3, max: 9 },     // 楼体量大，9 个已接近画布容量
        nature: { base: 4, max: 11 },    // 树可密一些，房最多 5 栋
      };

      /* 相邻个体允许的最小半宽，防止数量上去后挤在一起 */
      const DRAW_LAYERS = 8;           // 体量量化档数（高度/宽度/位置的档位）
      const LAYER_H = 0.145;       // ★ 每层「世界高度」阈值：所有楼同厚，楼越高层数越多
      const LAYER_SEC = 0.030;       // 每层耗时（搭一层给多久）
      const LAYER_MAX = 40;          // 单栋最多层数（防止极高楼层数爆炸）

      const CITY_CELL_HALF = 0.78;
      const NATURE_CELL_HALF = 0.72;

      /* 给一个绘制物挂上「逐层搭建」用的水平裁剪面（世界坐标，保留 y 以下的几何） */
      function attachLayerClip(m, outMats) {
        const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), -1);
        m.traverse(o => {
          if (!o.isMesh || !o.material) return;
          const src = o.material;
          const mat = (typeof src.clone === 'function') ? src.clone() : src;
          mat.clippingPlanes = [plane];
          mat.clipShadows = true;
          mat.envMapIntensity = 0;
          /* 没有环境贴图时金属度过高会发黑，但不能压成 0 —— 全压平会丢失材质质感。 */
          if (mat.metalness !== undefined && mat.metalness > 0.28) mat.metalness = 0.28;
          if (mat.roughness !== undefined) {
            mat.roughness = Math.min(0.52, Math.max(0.26, mat.roughness));
          }
          o.material = mat;
          if (outMats) outMats.push(mat);
        });
        return plane;
      }

      function audioLive() {
        return srcMode === 'mic' || srcMode === 'file';
      }

      function targetDrawCount(m) {
        const cfg = DRAW_CFG[m] || DRAW_CFG.city;
        const t = Math.max(0, Math.min(1, (AVG.loud - 0.22) / 0.58));  // 0.22~0.80 -> 0~1
        const s = t * t * (3 - 2 * t);                                  // smoothstep
        return cfg.base + Math.round((cfg.max - cfg.base) * s);
      }

      const cityGroup = new THREE.Group();
      cityGroup.visible = false;
      /* 楼群分两组：白天用普通楼，夜景用高楼群，切换时只改 visible（不重建） */
      const cityDayGroup = new THREE.Group();
      const cityNightGroup = new THREE.Group();
      cityNightGroup.visible = false;
      cityGroup.add(cityDayGroup);
      cityGroup.add(cityNightGroup);
      root.add(cityGroup);

      let cityReady = false;

      /* 像素风城市 —— 网格化布局（不再随机散布）
         路网：x / z ∈ {±2.8, ±5.6, ±8.4}，格距 GS = 2.8
         街区：格心在 (i+0.5)·GS，画布占据中心 2×2 格 */
      const KN_COM = 'assets/kenney/commercial/';
      const KN_IND = 'assets/kenney/industrial/';
      const KN_ROAD = 'assets/kenney/roads/';
      const KN_CAR = 'assets/kenney/cars/Models/GLB format/';
      const KN_NAT = 'assets/kenney/nature/Models/GLTF format/';
      const KN_SUB = 'assets/kenney/suburban/Models/GLB format/';
      const KN_SIGN = 'assets/quaternius/';          // Cyberpunk Signs by Quaternius
      const CYB = 'assets/quaternius/cyberpunk/'; // Quaternius Cyberpunk Game Kit

      const GS = 3.2;                                   // 格距
      const GRID_LO = -5, GRID_HI = 4;                  // 10x10 街区（+-1.6 ... +-14.4）
      /* 道路线由 GS 推导：旧值 +-2.8/5.6/8.4 是 GS=2.8 时代，已与街区错位 */
      const ROAD_LINES = [-4, -3, -2, -1, 1, 2, 3, 4].map(k => k * GS);

      /* 建筑池：商业高层 / 工业厂房 */
      const POOL_COM = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e',
        'building-f', 'building-g', 'building-h', 'building-i', 'building-j',
        'building-k', 'building-l', 'building-m', 'building-n',
        'building-skyscraper-a', 'building-skyscraper-b',
        'building-skyscraper-c', 'building-skyscraper-d', 'building-skyscraper-e'];
      const POOL_IND = ['building-a', 'building-b', 'building-c', 'building-d', 'building-e',
        'building-f', 'building-g', 'building-h', 'building-i', 'building-j',
        'building-k', 'building-l', 'building-m', 'building-n', 'building-o',
        'building-p', 'building-q', 'building-r', 'building-s', 'building-t',
        'water-tower', 'detail-tank-large'];

      /* 稳定伪随机 */
      /* 城市分区：按方位角把外围分成 住宅 / 商业 / 工业 扇区；中心一圈固定是商业核心。 */
      const ZONE = {
        core: { base: 'com', sc: [0.92, 1.08], perCell: 1, park: 0.74 },
        commercial: { base: 'com', sc: [0.76, 0.94], perCell: 2, park: 0.76 },
        residential: { base: 'sub', sc: [0.44, 0.60], perCell: 2, park: 0.88 },
        industrial: { base: 'ind', sc: [0.64, 0.84], perCell: 2, park: 0.92 },
      };

      function cityZone(cx, cz) {
        const r = Math.hypot(cx, cz);
        if (r < 6.2) return 'core';
        const a = ((Math.atan2(cx, cz) / (Math.PI * 2)) + 1) % 1;
        if (a < 0.30) return 'residential';   // 住宅扇区 0.30
        if (a < 0.52) return 'commercial';    // 商业扇区 0.22
        if (a < 0.82) return 'industrial';    // 工业扇区 0.30（扩张）
        return 'residential';
      }

      /* 配色变体贴图（colormap.png 经 HSV 重映射生成） */
      const COLORMAPS = { sub: [null, null, null], com: [null, null, null] };
      const CM_NAMES = ['colormap-warm', 'colormap-cool', 'colormap-sage'];

      let _cmPromise = null;

      function loadColormaps() {
        if (_cmPromise) return _cmPromise;
        const TL = new THREE.TextureLoader();
        const SUB = 'assets/kenney/suburban/Models/GLB format/Textures/';
        const COM = 'assets/kenney/commercial/Textures/';
        const jobs = [];
        CM_NAMES.forEach((nm, i) => {
          jobs.push(new Promise(res => TL.load(SUB + nm + '.png',
            t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; COLORMAPS.sub[i] = t; res(t); },
            undefined, () => res(null))));
          jobs.push(new Promise(res => TL.load(COM + nm + '.png',
            t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; COLORMAPS.com[i] = t; res(t); },
            undefined, () => res(null))));
        });
        _cmPromise = Promise.all(jobs).then(() => {
          console.info('[配色] 绘制物变体：住宅 ' + COLORMAPS.sub.filter(Boolean).length +
            ' 套 / 商业 ' + COLORMAPS.com.filter(Boolean).length + ' 套');
          return COLORMAPS;
        });
        return _cmPromise;
      }

      /* 歌曲基调 -> 建筑原型（bright x tonal 四象限）；A 纪念碑：暗 + 谐 -> 矮宽厚重、单一盒体；B 工业棚：暗 + 噪 -> 更矮更宽、大跨度 */
      const ARCH_POOL = {
        A: [[KN_COM, 'building-a'], [KN_COM, 'building-c'], [KN_COM, 'building-e'],
        [KN_COM, 'building-f'], [KN_COM, 'building-h'], [KN_COM, 'building-k']],
        B: [[KN_IND, 'building-c'], [KN_IND, 'building-h'], [KN_IND, 'building-j'],
        [KN_IND, 'building-n'], [KN_IND, 'building-q'], [KN_IND, 'building-t'],
        [KN_IND, 'water-tower']],
        C: [[KN_COM, 'building-skyscraper-a'], [KN_COM, 'building-skyscraper-c'],
        [KN_COM, 'building-skyscraper-e'], [KN_COM, 'building-l'], [KN_COM, 'building-m']],
        D: [[KN_COM, 'low-detail-building-a'], [KN_COM, 'low-detail-building-d'],
        [KN_COM, 'low-detail-building-g'], [KN_COM, 'low-detail-building-j'],
        [KN_COM, 'low-detail-building-m'], [KN_COM, 'low-detail-building-wide-a']],
      };

      const ARCH_SHAPE = {
        A: { h: 0.76, w: 1.30 },
        B: { h: 0.66, w: 1.38 },
        C: { h: 1.36, w: 0.82 },
        D: { h: 1.10, w: 0.94 },
      };

      let penArch = null;
      let penToken = 0;

      function toneArchetype() {
        if (!TONE.ready) return 'C';
        const b = TONE.bright, t = TONE.tonal;
        if (b < 0.5) return (t >= 0.5) ? 'A' : 'B';
        return (t >= 0.5) ? 'C' : 'D';
      }

      /* 调试钩子（控制台可直接调用）：__tone(0.1, 0.1, 0.9)   暗+噪+重 -> 暖色，立刻生效；__tone(0.9, 0.9, 0.1)   亮+谐+轻 -> 冷色 */
      function __tone(b, t, w) {
        TONE.ready = true; TONE.bright = b; TONE.tonal = t; TONE.weight = w; TONE.ver++;
        applyCityTone();
        console.info('[调试] 强制基调 bright=' + b + ' tonal=' + t + ' weight=' + w);
      }
      function __toneOff() { resetCityTone(); console.info('[调试] 背景建筑已恢复原色'); }
      function __toneInfo() {
        console.info('[调试] TONE.ready=' + TONE.ready + ' ver=' + TONE.ver +
          ' bright=' + TONE.bright.toFixed(2) + ' tonal=' + TONE.tonal.toFixed(2) +
          ' weight=' + TONE.weight.toFixed(2) + ' CITY_TINT=' + CITY_TINT +
          ' 实时=' + (liveTinted ? '已接管' : '未') +
          ' 实时明暗=' + LIVE_TONE.bright.toFixed(2) +
          ' 实时轻重=' + LIVE_TONE.weight.toFixed(2) +
          ' 烟雾=' + (smokeForce === null ? '自动' : ('强制' + (smokeForce ? '开' : '关'))) +
          ' 烟雾量=' + smokeAmt.toFixed(2) + ' 可见=' + (smoke && smoke.visible) +
          ' 已上色于 ver=' + cityTintVer);
      }
      /* 烟雾强制开关（调试用，不影响配色）：__smoke(1)     强制开烟；__smoke(0)     强制关烟；__smoke()      恢复自动 */
      function __smoke(on) {
        if (on === undefined || on === null) {
          smokeForce = null;
          console.info('[调试] 烟雾恢复自动');
        } else {
          smokeForce = on ? 1 : 0;
          console.info('[调试] 烟雾强制' + (on ? '开' : '关'));
        }
        return smokeForce;
      }
      globalThis.__smoke = __smoke;

      globalThis.__tone = __tone;
      globalThis.__toneOff = __toneOff;
      globalThis.__toneInfo = __toneInfo;

      /* 自然风内容参数自检（短期收敛用）：__nature()   打印当前生效值、被拒绝的参数、植被改色覆盖情况；除 vegwind 外都是构建期读取，改值后需重载页面才生效。 */
      /* 审计：走一遍自然风三个分组，统计"名字是植被材质、但实例从没被改过色"的数量。 */
      function auditVegColor() {
        let total = 0, missing = 0, metallic = 0, rough = 0;
        const groups = [natureGroup, natureBgGroup, naturePenGroup];
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          if (!g || !g.traverse) continue;
          g.traverse(function (o) {
            if (!o.isMesh || !o.material) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (let i = 0; i < mats.length; i++) {
              const m = mats[i];
              if (!m) continue;
              const vm = m.name || '';
              if (!VEG_MAT_SET[vm] && !MAPLE_MAT[vm]) continue;
              total++;
              if (m.__vegOrig === undefined) missing++;   /* vegRecolor 会给它打标记 */
              /* 金属度残留 = 无环境可反射 -> 发黑，这是公园树变暗的根因 */
              if (m.metalness !== undefined && m.metalness > 0.5) metallic++;
              if (m.roughness !== undefined && m.roughness < 0.9) rough++;
            }
          });
        }
        return { total: total, missing: missing, metallic: metallic, rough: rough };
      }

      function __nature() {
        const join = function (s) { return (s && s.size) ? Array.from(s).join(', ') : '0'; };
        console.info('[nature] look=' + LOOK +
          '  veghue=' + VEG_HUE.toFixed(3) +
          ' vegsat=' + VEG_SAT.toFixed(2) +
          ' vegl=' + VEG_L_MUL.toFixed(2) +
          ' penbig=' + PEN_BOOST.toFixed(2) +
          ' treer=' + TREE_CLEAR.toFixed(2));
        console.info('[grass]  near=' + GRASS_STAT.near + ' bands=' + GRASS_STAT.bands +
          ' total=' + (GRASS_STAT.near + GRASS_STAT.bands) +
          '  grassd=' + GRASS_DENS.toFixed(2) +
          ' grassfar=' + GRASS_FAR.toFixed(0) +
          '  wind=' + VEG_WIND_K.toFixed(2));
        console.info('[light]  sun=' + sun.intensity.toFixed(2) +
          ' hemi=' + hemi.intensity.toFixed(2) +
          ' fill=' + fill.intensity.toFixed(2) +
          '  (live 值；?sun/?hea=' + SUN_DAY.toFixed(2) + '/' + HEMI_DAY.toFixed(2) +
          ' 只作用于城市白昼，自然风用四角天气表)');
        console.info('[godray] n=' + GODRAY_N + ' mul=' + GODRAY_MUL.toFixed(2));
        const av = auditVegColor();
        const vegTotal = Object.keys(VEG_MAT_SET).length + Object.keys(MAPLE_MAT).length;
        console.info('[veg]    recolored=' + VEG_RECOLORED_NAMES.size + '/' + vegTotal + ' (' +
          join(VEG_RECOLORED_NAMES) + ')  skipped=' + join(VEG_SKIP_NAMES) +
          '  unrecolored=' + av.missing + '/' + av.total + ' (0 才算全覆盖)' +
          '  metallic=' + av.metallic + ' rough<0.9=' + av.rough + ' (都应为 0)');
        console.info('[params] rejected: ' +
          (PARAM_REJECTED.length ? PARAM_REJECTED.join(', ') : '(none)'));
        console.info('[stats]  vegSwayMeshes=' + vegSwayCount);
      }
      globalThis.__nature = __nature;

      /* 针叶树旱化自检：__pine() 打印实例间苗、公园克隆树、绘制区 pen 的清除状态 */
      function __pine() {
        let sh = 0, shp = 0, hidP = 0, totP = 0;
        for (let e = 0; e < ARID_SHED.length; e++) {
          const it = ARID_SHED[e];
          sh++;
          if (it.pine) {
            shp++;
            for (let i = 0; i < it.hid.length; i++) { totP++; if (it.hid[i]) hidP++; }
          }
        }
        let pv = 0;
        for (let i = 0; i < PINE_OBJS.length; i++) {
          if (PINE_OBJS[i].obj && PINE_OBJS[i].obj.visible) pv++;
        }
        const pens = [];
        for (let i = 0; i < NATURE_PENS.length; i++) {
          const p = NATURE_PENS[i];
          if (p && p.pine) {
            pens.push(i + ':vis=' + p.wrap.visible + ':thr=' + p.pineThr.toFixed(2));
          }
        }
        console.info('[pine] arid=' + BIO.arid.toFixed(2) + ' dryveg=' + DRY_VEG.toFixed(2) +
          ' cut=' + pineCutValue(BIO.arid, DRY_VEG).toFixed(2) +
          ' shedEntries=' + sh + ' pineEntries=' + shp +
          ' pineInst=' + totP + ' hidden=' + hidP +
          ' clonePines=' + PINE_OBJS.length + ' cloneVisible=' + pv +
          ' penPines=[' + pens.join(' ') + ']');
      }
      globalThis.__pine = __pine;

      /* 夜景自检（排查"切夜景后建筑材质异常"用）：__night()  打印夜城构建状态、材质自发光开启数量、光照与曝光 */
      function __night() {
        const kids = (typeof cityNightGroup !== 'undefined' && cityNightGroup)
          ? cityNightGroup.children.length : -1;
        let emissiveOn = 0, zero = 0, win = 0, withMap = 0, noEmissive = 0;
        if (typeof NIGHT_MAT !== 'undefined' && NIGHT_MAT) {
          for (const m of NIGHT_MAT.values()) {
            if (m.__win) win++;
            if (!m.emissive) noEmissive++;
            if ((m.emissiveIntensity || 0) > 0.001) emissiveOn++;
            else zero++;
            if (m.map) withMap++;
          }
        }
        console.info('[night] mode=' + mode + ' on=' + nightOn +
          ' t=' + NIGHT.t.toFixed(2) + ' started=' + nightCityStarted +
          ' nightKids=' + kids +
          ' nightVisible=' + (cityNightGroup && cityNightGroup.visible) +
          ' dayVisible=' + (cityDayGroup && cityDayGroup.visible));
        console.info('[night] mats=' + (NIGHT_MAT ? NIGHT_MAT.size : -1) +
          ' win=' + win + ' emissiveOn=' + emissiveOn + ' emissiveZero=' + zero +
          ' noEmissive=' + noEmissive + ' withMap=' + withMap);
        console.info('[night] bg=' + (scene.background ? 'tex' : 'none') +
          ' bgI=' + (typeof scene.backgroundIntensity === 'number'
            ? scene.backgroundIntensity.toFixed(2) : 'n/a') +
          ' sun=' + sun.intensity.toFixed(2) +
          ' hemi=' + hemi.intensity.toFixed(2) +
          ' exposure=' + (renderer && renderer.toneMappingExposure
            ? renderer.toneMappingExposure.toFixed(2) : 'n/a'));
        /* 绘制物装饰层：数量应 = pen 数；连点夜景后不应增长 */
        let nPen = 0, nNight = 0, nBody = 0, nEdge = 0, nBeacon = 0;
        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p) continue;
          nPen++;
          if (p.nightPen) nNight++;
          if (p.bodyMats) nBody += p.bodyMats.length;
          if (p.edges) nEdge += p.edges.length;
        }
        if (penBeacon && penBeacon.geometry && penBeacon.geometry.drawRange) {
          nBeacon = penBeacon.geometry.drawRange.count;
        }
        console.info('[night] pens=' + nPen + ' night=' + nNight +
          ' bodyMats=' + nBody + ' edges=' + nEdge + ' beacon=' + nBeacon +
          ' (+' + (penBeacon && penBeacon.visible ? 'on' : 'off') + ')');
      }
      globalThis.__night = __night;

      function h1(i) { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); }

      /* 视线走廊：默认相机方位（theta=0.42）上留一条通向中央画布的空旷主干道，否则前景的高楼会把画布完全遮住。 */
      function inViewCorridor(cx, cz) {
        if (Math.hypot(cx, cz) > 18.0) return false;
        const a = Math.atan2(cx, cz);              // 相对 +z 的方位角
        return Math.abs(a - 0.42) < 0.385;         // ≈ ±22°
      }

      /* 道路单独一组，便于整体显隐 */
      const roadGroup = new THREE.Group();
      roadGroup.visible = false;
      root.add(roadGroup);

      /* 道路细节（路灯 / 红绿灯 / 路牌 / 电线杆）单独一组 */
      const roadDetailGroup = new THREE.Group();
      roadDetailGroup.visible = false;
      root.add(roadDetailGroup);

      /* 车辆单独一组 */
      const carGroup = new THREE.Group();
      carGroup.visible = false;
      root.add(carGroup);

      /* 绿化单独一组 */
      const natureGroup = new THREE.Group();
      natureGroup.visible = false;
      root.add(natureGroup);

      /* ---- 远景城市剪影：两圈纯 unlit 体量，压住地平线 ---- */
      const skylineGroup = new THREE.Group();
      skylineGroup.visible = false;
      root.add(skylineGroup);

      function buildSkyline() {
        const YAXIS = new THREE.Vector3(0, 1, 0);
        const makeLayer = (count, rMin, rMax, hMin, hMax, color, seed, wMin, wMax) => {
          const geo = new THREE.BoxGeometry(1, 1, 1);
          geo.translate(0, 0.5, 0);                       // 底面对齐地面
          const mat = new THREE.MeshBasicMaterial({ color, fog: true });
          const im = new THREE.InstancedMesh(geo, mat, count);
          im.castShadow = false;
          im.receiveShadow = false;
          const m4 = new THREE.Matrix4();
          const q = new THREE.Quaternion();
          const pos = new THREE.Vector3();
          const scl = new THREE.Vector3();
          for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2 + h1(i * 1.7 + seed) * 0.10;
            const r = rMin + h1(i * 2.9 + seed) * (rMax - rMin);
            pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
            q.setFromAxisAngle(YAXIS, h1(i * 3.7 + seed) * Math.PI);
            scl.set(wMin + h1(i * 4.1 + seed) * (wMax - wMin),
              hMin + h1(i * 5.3 + seed) * (hMax - hMin),
              wMin + h1(i * 6.7 + seed) * (wMax - wMin));
            m4.compose(pos, q, scl);
            im.setMatrixAt(i, m4);
          }
          im.instanceMatrix.needsUpdate = true;
          return im;
        };

        /* 近层：深一点、矮一点；远层：浅一点、高一点（大气透视） */
        skylineGroup.add(makeLayer(165, 19, 31, 2.2, 7.0, 0x4C4B45, 0.0, 1.0, 3.2));
        skylineGroup.add(makeLayer(210, 34, 56, 4.0, 13.0, 0x6E6C64, 3.3, 1.4, 4.2));
        console.info('[剪影] 375 个远景体量');
      }

      /* 方案 A：Kenney 整栋绘制；画布上的 4 栋 = 直接取 Kenney 模型，音频驱动体量 + 施工出场；模型原点归到底面中心，scale.y 从 0 开始 = 从地里长出来 */
      const penGroup = new THREE.Group();
      penGroup.visible = false;
      penGroup.position.y = 0.058;          // 抬到画布表面
      root.add(penGroup);

      /* 9 个槽位：按「中心 -> 四角 -> 四边」排列，前 N 个永远是最均衡的一组（N 由响度决定） */
      const PEN_SLOTS = [
        { x: 0.00, z: 0.00, h: 2.40, w: 1.00, seed: 1.3 },   // 1 中心
        { x: -1.55, z: -1.55, h: 2.00, w: 1.05, seed: 2.7 },   // 2 角
        { x: 1.55, z: -1.55, h: 1.72, w: 0.95, seed: 3.9 },   // 3 角
        { x: -1.55, z: 1.55, h: 1.60, w: 1.10, seed: 5.1 },   // 4 角
        { x: 1.55, z: 1.55, h: 1.40, w: 0.90, seed: 6.3 },   // 5 角
        { x: -1.58, z: 0.00, h: 1.90, w: 0.92, seed: 7.5 },   // 6 边
        { x: 1.58, z: 0.00, h: 2.20, w: 1.02, seed: 8.7 },   // 7 边
        { x: 0.00, z: -1.58, h: 1.50, w: 0.98, seed: 9.9 },   // 8 边
        { x: 0.00, z: 1.58, h: 2.10, w: 1.06, seed: 11.1 },  // 9 边
      ];

      /* 画笔库：商业 + 工业混合 */
      const PEN_POOL = [
        [KN_COM, 'building-b'], [KN_COM, 'building-d'],
        [KN_COM, 'building-g'], [KN_COM, 'building-i'],
        [KN_COM, 'building-skyscraper-a'], [KN_COM, 'building-skyscraper-c'],
        [KN_COM, 'building-skyscraper-e'], [KN_COM, 'building-l'],
        [KN_IND, 'building-c'], [KN_IND, 'building-h'],
        [KN_IND, 'building-j'], [KN_IND, 'building-n'],
        [KN_IND, 'building-q'], [KN_IND, 'building-t'],
      ];

      /* 夜景绘制物专用池：只用「自带贴图发光灯牌」的两个 Cyberpunk Platform */
      const PEN_NIGHT_POOL = [
        [CYB, 'Cyberpunk Platform-ctQ5CDmraQ'],
        [CYB, 'Cyberpunk Platform-J3AJSwqmBJ'],
        [CYB, 'Cyberpunk Platform-ctQ5CDmraQ'],
        [CYB, 'Cyberpunk Platform-J3AJSwqmBJ'],
        [CYB, 'Cyberpunk Platform'],
        [CYB, 'Cyberpunk Platform-dHymLbsOMY'],
      ];

      const PEN = [];
      let penReady = false;

      /* ---- robots (small drones): light accents only, never large ---- */
      const CYB_ROBOTS = [
        CYB + 'Robot Enemy Flying.glb',
        CYB + 'Robot Enemy Flying Gun.glb',
      ];
      let ROBOT_PROTOS = null;
      let robotLoading = null;
      function loadRobots(loader) {
        if (ROBOT_PROTOS) return Promise.resolve(ROBOT_PROTOS);
        if (robotLoading) return robotLoading;
        robotLoading = Promise.all(
          CYB_ROBOTS.map(u => loader.loadAsync(u).then(g => g.scene).catch(() => null))
        ).then(list => {
          ROBOT_PROTOS = list.filter(Boolean);
          console.info('[night] robot prototypes: ' + ROBOT_PROTOS.length);
          return ROBOT_PROTOS;
        });
        return robotLoading;
      }

      /* stretch only the lower "support" section vertically (k-times); */
      function stretchSupportSection(root, k, splitRatio) {
        if (!(k > 1)) return;
        root.updateMatrixWorld(true);
        const bb0 = new THREE.Box3().setFromObject(root);
        const yMin = bb0.min.y;
        const hTot = Math.max(0.001, bb0.max.y - bb0.min.y);
        const y0 = yMin + hTot * (splitRatio || 0.36);
        const dy = (k - 1) * (y0 - yMin);

        const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
        const l2r = new THREE.Matrix4();
        const r2l = new THREE.Matrix4();
        const v = new THREE.Vector3();
        const doneGeo = new Set();

        root.traverse(o => {
          if (!o.isMesh || !o.geometry) return;
          const g = o.geometry;
          if (doneGeo.has(g.uuid)) return;
          doneGeo.add(g.uuid);
          const pos = g.attributes && g.attributes.position;
          if (!pos || pos.count === 0) return;

          l2r.multiplyMatrices(invRoot, o.matrixWorld);
          r2l.copy(l2r).invert();
          for (let ci = 0; ci < pos.count; ci++) {
            v.set(pos.getX(ci), pos.getY(ci), pos.getZ(ci)).applyMatrix4(l2r);
            if (v.y < y0) v.y = yMin + (v.y - yMin) * k;
            else v.y = v.y + dy;
            v.applyMatrix4(r2l);
            pos.setXYZ(ci, v.x, v.y, v.z);
          }
          pos.needsUpdate = true;
          g.computeBoundingBox();
          g.computeBoundingSphere();
        });
        root.updateMatrixWorld(true);
      }

      function buildPensForArch(arch) {
        const token = ++penToken;
        /* 清掉上一个原型的绘制物，并释放它们的装饰层资源 */
        for (const p of PEN) {
          if (!p) continue;
          disposePenEdges(p);
          if (p.wrap) penGroup.remove(p.wrap);
        }
        disposePenBeacon();
        PEN.length = 0;

        const loader = new GLTFLoader();
        loadColormaps().then(() => loadRobots(loader)).then(() => {
          if (token !== penToken) return;
          /* night: drawn pens switch to the cyberpunk platforms that carry glowing sign panels */
          const useNightPool = nightOn && mode === 'city' && typeof PEN_NIGHT_POOL !== 'undefined';
          const pool = useNightPool ? PEN_NIGHT_POOL : (ARCH_POOL[arch] || ARCH_POOL.C);

          PEN_SLOTS.forEach((slot, i) => {
            const pick = pool[i % pool.length];
            loader.loadAsync(pick[0] + pick[1] + '.glb').then(g => {
              if (token !== penToken) return;
              const m = g.scene;
              if (useNightPool) { try { stretchSupportSection(m, 1.90, 0.36); } catch (e) { } }
              const bb = new THREE.Box3().setFromObject(m);
              const rawH = Math.max(0.01, bb.max.y - bb.min.y);
              const rawW = Math.max(0.01, Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z));
              m.position.y = -bb.min.y;

              /* 配色变体：商业楼每栋一套墙面色（工业楼保持原色） */
              const variant = (pick[0] === KN_COM) ? COLORMAPS.com[i % 3] : null;
              if (variant) {
                m.traverse(o => {
                  if (o.isMesh && o.material && o.material.map) {
                    o.material = o.material.clone();
                    o.material.map = variant;
                  }
                });
              }

              m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
              const mats = [];
              const clipPlane = attachLayerClip(m, mats);

              /* night pens: 必须在 attachLayerClip 之后取材质 —— 它会 clone 一遍，之前提前取的材质引用会变成没人用的孤儿，灯牌就不会亮 */
              const signMats = [];
              const bodyMats = [];
              if (useNightPool) {
                m.traverse(o => {
                  if (!o.isMesh || !o.material) return;
                  const mt = o.material;
                  const nm = mt.name || '';
                  const isSignTex = /^Texture_Signs$/i.test(nm) && !!mt.map;
                  const isSignFlat = /^Texture_Signs$/i.test(nm) && !mt.map;
                  if (isSignTex || isSignFlat) {
                    if (isSignTex) mt.emissiveMap = mt.map;
                    if (mt.emissive && mt.emissive.setHex) mt.emissive.setHex(0xffffff);
                    mt.emissiveIntensity = 0;
                    mt.needsUpdate = true;
                    signMats.push(mt);
                  } else {
                    /* 结构件：这批模型基色极暗（Black 0.03 / Grey 0.17），
                       且金属度 0.4、场景没有环境贴图 -> 只剩极弱漫反射。
                       不处理就是纯黑体块，远观看不出是"建筑"。 */
                    if (mt.color && mt.color.multiplyScalar) mt.color.multiplyScalar(1.35);
                    if (mt.metalness !== undefined && mt.metalness > 0.10) mt.metalness = 0.10;
                    if (mt.roughness !== undefined) {
                      mt.roughness = Math.min(0.85, Math.max(0.55, mt.roughness));
                    }
                    /* 把基色亮度归一化成自发光权重：保留 Black/Grey/LightGrey 的层次差 */
                    let luma = 0.5;
                    if (mt.color) {
                      luma = mt.color.r * 0.2126 + mt.color.g * 0.7152 + mt.color.b * 0.0722;
                    }
                    mt.__baseLuma = Math.max(0.30, Math.min(1.0, 0.30 + 0.55 * (luma / 0.36)));
                    /* 色相留给 updateNight 每帧写入（跟随霓虹色 + 音乐脉动） */
                    if (mt.emissive && mt.emissive.setRGB) mt.emissive.setRGB(1, 1, 1);
                    mt.emissiveIntensity = 0;
                    mt.needsUpdate = true;
                    bodyMats.push(mt);
                  }
                });
              }
              /* night pens: some rooftops get one small drone (sized in model units so it */
              if (useNightPool && ROBOT_PROTOS && ROBOT_PROTOS.length) {
                if (h1(i * 8.3 + 2.9) < 0.45) {
                  try {
                    const proto = ROBOT_PROTOS[i % ROBOT_PROTOS.length];
                    const d = makeDetail(proto, Math.max(0.8, rawW * 0.40), 0, 0);
                    if (d) {
                      const rw = new THREE.Group();
                      rw.position.set(
                        (h1(i * 3.1) - 0.5) * rawW * 0.35,
                        rawH * 0.92 + d.h * 0.5,
                        (h1(i * 5.7) - 0.5) * rawW * 0.35
                      );
                      rw.rotation.y = h1(i * 2.3) * Math.PI * 2;
                      rw.add(d.wrap);
                      nightify(rw, 'cyb', 0, false);
                      /* robots must respect the layer clip, otherwise they float in early */
                      rw.traverse(o => {
                        if (!o.isMesh || !o.material) return;
                        o.material.clippingPlanes = [clipPlane];
                        o.material.clipShadows = true;
                        mats.push(o.material);
                      });
                      m.add(rw);
                    }
                  } catch (e) { }
                }
              }

              /* 轮廓线：远景靠它读出"是楼不是点"；每 pen 合并成 1 个 draw call */
              let penEdge = null;
              if (useNightPool) {
                try { penEdge = buildPenEdges(m, clipPlane); } catch (e) { penEdge = null; }
              }

              const wrap = new THREE.Group();
              wrap.position.set(slot.x, 0, slot.z);
              wrap.add(m);
              penGroup.add(wrap);
              PEN[i] = {
                wrap, mesh: m, rawH, rawW, slot, build: 0, clipPlane, mats, tinted: false, rippled: false,
                nightPen: useNightPool, signMats: signMats, bodyMats: bodyMats,
                edges: (penEdge ? [penEdge] : null), topY: 0, palK: 0
              };
            }).catch(e => console.warn('[绘制] ' + pick[1], e && e.message));
          });

          /* 信标光点：1 个 Points 承载全部 pen，sizeAttenuation=false 保证远观也亮 */
          if (useNightPool) buildPenBeacon(PEN_SLOTS.length);

          console.info('[绘制] 原型 ' + arch + ' · ' + pool.length + ' 种模型 · ' + PEN_SLOTS.length + ' 槽');
        });
      }

      function buildPens() {
        if (!TONE.ready) return;               // 曲子基调未定先不加载
        const arch = toneArchetype();
        if (penArch === arch) return;
        penArch = arch;
        buildPensForArch(arch);
      }

      /* ==========================================================
         夜景绘制物装饰层
         问题：这几个 Cyberpunk Platform 模型基色极暗（Black 0.03 / Grey 0.17），
         夜间环境光又几乎为 0，整栋体块渲染成近黑，远观只剩一块小招牌。
         这里补两样东西，让"离得远也认得出是一栋发光的建筑"：
           · penBeacon：顶部信标光点，sizeAttenuation=false -> 屏幕像素恒定，
             任何距离都亮（与路灯辉光同一套做法）
           · penEdges ：每个 pen 合并成一条轮廓线（加色），远景靠它读出体块形状
         ========================================================== */
      let penBeacon = null;

      function disposePenBeacon() {
        if (!penBeacon) return;
        if (penBeacon.parent) penBeacon.parent.remove(penBeacon);
        if (penBeacon.geometry) penBeacon.geometry.dispose();
        if (penBeacon.material) penBeacon.material.dispose();
        penBeacon = null;
      }

      function buildPenBeacon(n) {
        disposePenBeacon();
        if (!n) return null;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        /* 顶点色：每个 pen 一个霓虹色，共用 1 个 draw call */
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        const mat = new THREE.PointsMaterial({
          map: makeGlowTexture(),
          size: 12,
          sizeAttenuation: false,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0,
          color: 0xffffff,
          vertexColors: true,
        });
        penBeacon = new THREE.Points(geo, mat);
        penBeacon.frustumCulled = false;
        penBeacon.renderOrder = 4;
        penBeacon.visible = false;
        penGroup.add(penBeacon);
        return penBeacon;
      }

      /* 把一个 pen 内所有 mesh 的棱边合并成一条 LineSegments（每 pen 1 draw call） */
      function buildPenEdges(root, clipPlane) {
        if (!PEN_OUTLINE) return null;
        root.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        const acc = [];
        const v = new THREE.Vector3();
        const mtx = new THREE.Matrix4();
        root.traverse(o => {
          if (!o.isMesh || !o.geometry) return;
          let eg = null;
          try { eg = new THREE.EdgesGeometry(o.geometry, 30); } catch (e) { return; }
          const pos = eg.attributes && eg.attributes.position;
          if (!pos) { eg.dispose(); return; }
          mtx.multiplyMatrices(inv, o.matrixWorld);
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(mtx);
            acc.push(v.x, v.y, v.z);
          }
          eg.dispose();
        });
        if (!acc.length) return null;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(acc), 3));
        const mat = new THREE.LineBasicMaterial({
          transparent: true, opacity: 0, depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        mat.clippingPlanes = [clipPlane];
        const ls = new THREE.LineSegments(geo, mat);
        ls.renderOrder = 3;
        ls.visible = false;
        root.add(ls);
        return { obj: ls, geo: geo, mat: mat };
      }

      function disposePenEdges(p) {
        if (!p || !p.edges) return;
        for (let i = 0; i < p.edges.length; i++) {
          const e = p.edges[i];
          if (!e) continue;
          if (e.obj && e.obj.parent) e.obj.parent.remove(e.obj);
          if (e.geo) e.geo.dispose();
          if (e.mat) e.mat.dispose();
        }
        p.edges = null;
      }

      /* nature mode: draw-area models (trees + houses) 24% larger */
      const NATURE_PEN_BOOST = PEN_BOOST;   /* ?penbig 默认 1.24 */
      /* 绘制区的郊区房屋额外放大 1.5 倍（与背景村屋一致） */
      const NATURE_HOUSE_SCALE = 1.5;

      function rebuildPens() {
        const bH = easeBar(buildT, 0.10, 0.52);
        const k0 = avgScale();

        /* 数量由平均响度决定；基调期（前 8 秒）不绘制 */
        const N = (audioLive() && TONE.ready) ? targetDrawCount('city') : 0;

        const L = DRAW_LAYERS;
        /* 尺寸不量化：8 级量化 = 12.5% 的整档跳变，正是"突然变小"的主因。 */
        const kQ = k0;
        const kPos = Math.round((0.80 + 0.30 * k0) * L) / L;
        const SH = ARCH_SHAPE[penArch] || ARCH_SHAPE.C;
        const denom = Math.max(1, PEN_SLOTS.length - 1);

        /* AVG 本身已是平滑量，直接连续使用即可。 */
        const qH = 0.78 + 0.50 * AVG.pitch;
        const qW = 0.86 + 0.26 * AVG.flat;

        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p) continue;
          const slot = p.slot;

          const t0 = 0.08 + i * (0.54 / denom);
          const want = (i < N && buildT >= t0) ? 1 : 0;

          /* ---- 先算整栋目标尺寸（与建造进度无关） ---- */
          const h0 = slot.h * kQ * qH * SH.h * (0.35 + 0.65 * bH);
          const w0 = slot.w * kQ * qW * SH.w;

          /* nature mode 整体等比放大：把放大后的半宽交给 fitToCanvas，让它自己缩 hFactor 收进画布，避免放大后互相压到 */
          const penBoost = (mode === 'nature') ? NATURE_PEN_BOOST : 1;
          const fit = fitToCanvas(slot.x * kPos, slot.z * kPos, (w0 * penBoost) / 2, CITY_CELL_HALF);
          const sxzT = Math.max(0.001, (w0 * penBoost * fit.hFactor) / p.rawW);
         
          const syT = p.nightPen ? sxzT
            : Math.max(0.001, (h0 * penBoost * fit.vBoost) / p.rawH);
          /* 尺寸渐变兜底：buildT 归零、画布夹取变化、模式切换都只在这里过渡 */
          smoothPenScale(p, sxzT, syT, drawDt);
          const sxz = p.sxzCur;
          const sy  = p.syCur;
          const topY = p.rawH * sy;
          p.topY = topY;                 /* 信标光点用 */

          /* ---- 层数 = 整栋高度 / 每层阈值（楼越高层数越多） ---- */
          /* 层数取整到最近，再把整栋高度等分 —— 避免顶层比其它层薄 */
          const nLay = Math.max(1, Math.min(LAYER_MAX, Math.round(topY / LAYER_H)));
          const thick = topY / nLay;                        // 实际每层厚度（≈ LAYER_H）
          const rate = Math.min(1, drawDt / (LAYER_SEC * nLay));
          p.build = Math.max(0, Math.min(1, p.build + (want ? rate : -rate)));

          const layers = Math.floor(p.build * nLay + 1e-6);
          p.wrap.visible = layers > 0;
          if (!p.wrap.visible) { p.clipPlane.constant = -1; continue; }

          p.wrap.position.set(fit.x, 0, fit.z);
          p.wrap.scale.set(sxz, sy, sxz);

          /* 每栋绘制物分到一个鲜明色，并每帧跟随色盘 */
          if (!p.palK) p.palK = (i % PAL_N) + 1;
          const pk = p.palK - 1;
          const pcol = PAL_RGB[pk] || [1, 1, 1];
          if (p.mats && !p.nightPen) {          /* night pens glow via their sign panels */
            const ec = emotionColor();
            const cast = emotionCast();
            /* 自发光只做极轻的"呼吸"：均匀色会抹平贴图明暗，所以强度压得很低 */
            const glowK = MOOD_GLOW * (0.02 + 0.09 * AVG.loud) * (1 - NIGHT.t);
            for (const mm of p.mats) {
              if (PEN_COLOR_MODE === 'unified') {
                if (mm.color && mm.color.setRGB) mm.color.setRGB(ec.r, ec.g, ec.b);
              } else if (mm.color && mm.color.setRGB) {
                /* 保留 7 色 + 辐射链路，但往自身亮度拉 22%：绘制物贴着色盘本色会显得像塑料霓虹，略收一点更融进城市 */
                const luma = 0.2126 * pcol[0] + 0.7152 * pcol[1] + 0.0722 * pcol[2];
                const DR = pcol[0] + (luma - pcol[0]) * 0.22;
                const DG = pcol[1] + (luma - pcol[1]) * 0.22;
                const DB = pcol[2] + (luma - pcol[2]) * 0.22;
                mm.color.setRGB(DR * cast[0], DG * cast[1], DB * cast[2]);
              }
              /* 让自发光跟着贴图走（而不是一块均匀色），保住窗线等细节 */
              if (mm.map && mm.emissiveMap !== mm.map) {
                mm.emissiveMap = mm.map;
                mm.needsUpdate = true;
              }
              if (mm.emissive) mm.emissive.copy(ec);
              if (mm.emissiveIntensity !== undefined) mm.emissiveIntensity = glowK;
            }
          }

          /* 第一次被画出来时，把周边背景建筑也染成同色 */
          if (!p.rippled) {
            p.rippled = true;
            /* 响度越大 -> 波覆盖越广（0.75~1.30 倍） */
            const rmax = RIPPLE_R * (0.75 + 0.55 * AVG.loud);
            RIPPLES.push({ x: fit.x, z: fit.z, k: pk, r: 0, max: rmax });
            console.info('[辐射] 绘制物 #' + i + ' 发出颜色波（半径 ' + rmax.toFixed(1) + '）');
          }

          /* 裁剪面按「层序号 x 阈值」逐层上抬，每层厚度完全一致 */
          p.clipPlane.constant = layers * thick + 0.002;

          p.wrap.rotation.y = i * 0.72;
        }
      }

      /* 城市绿化：Nature Kit；Nature Kit 的树约 1.7 单位高，和 City Kit 建筑（1.3–2.9）比例一致，不需要缩放（车辆才需要缩到 0.16）。 */
      const NAT_TREES = [
        'tree_default', 'tree_simple', 'tree_thin', 'tree_oak', 'tree_tall',
        'tree_fat', 'tree_detailed', 'tree_blocks', 'tree_cone',
        'tree_pineTallA', 'tree_pineRoundA', 'tree_small',
        /* 秋叶变体：材质是 leafsFall，vegRecolor 会把它压成枫红，当作红叶树 */
        'tree_oak_fall', 'tree_cone_fall', 'tree_default_fall', 'tree_tall_fall',
      ];
      const NAT_BUSH = ['plant_bush', 'plant_bushLarge', 'plant_bushDetailed'];
      const NAT_GRASS = ['grass', 'grass_large', 'grass_leafs', 'grass_leafsLarge', 'plant_flatShort'];
      const NAT_FLOWER = ['flower_purpleA', 'flower_redA', 'flower_yellowA',
        'flower_redB', 'flower_purpleB', 'flower_yellowB'];

      /* 行道树：沿道路两侧等间距排列；路宽 1.0，树心距路中线 0.66 —— 恰好落在路面边缘外，建筑已缩到 0.68~0.84 倍，腾出 0.31 空隙，不会穿模。 */
      /* Vegetation colour unification；The Kenney Nature Kit models carry NO texture at all -- their */
      const VEG_HUE = VEG_HUE_P;
      const VEG_HUE_K = 0.06;        
      const VEG_SAT = VEG_SAT_P;    
      const VEG_SAT_K = 0.12;
      const VEG_L_MUL = VEG_L_MUL_P;  
      const VEG_MAT_SET = { grass: 1, leafsGreen: 1, leafsDark: 1 };
      /* 枫叶：Kenney的leafsFall原色是橙，压成更深的红 */
      const MAPLE_MAT = { leafsFall: 1 };
      const MAPLE_HUE = 0.080;
      const MAPLE_SAT = 0.84;
      const MAPLE_LIG = 0.42;
      /* 改色后的最终基色（冬季发白从这里重算，不会累积） */
      const VEG_TINT_MATS = [];
      /* 旱化实际作用的材质：由场景遍历收集（不依赖 vegRecolor 是否登记过） */
      const VEG_DRY_MATS = [];
      let vegDryT = 0, vegDryLogged = false, vegTintDirty = false, vegCollectLogged = false;
      /* 旱化（生物群系）时树冠转枯黄：只作用于叶材质，树干 / 房屋不动 */
      const DRY_COLOR = new THREE.Color(0x7e682c);      /* 枯黄（偏土褐，和草绿区分更明显） */
      const DRY_K = 0.80;                               /* 最大混入比例（BIO.arid=1 时） */
      /* 仙人掌单独一套旱化色：不跟草木一起变枯黄，而是略鲜艳的绿（混入比例仍用 DRY_K * DRY_VEG） */
      const CACTUS_DRY_COLOR = new THREE.Color(0x4FA85A);
      /* 旱化时转枯黄的材质：树冠 leafs* 与草丛 grass（plant_flat* 用的是 leafsGreen，已覆盖）。
         树干 woodBark / 房屋 / 花朵颜色不受影响。 */
      const VEG_DRY_NAMES = /^(leaf|grass)/i;
      const VEG_MAT_DONE = new Set();
      /* 供 __nature() 打印：真正改到的材质名、以及"像植被但不在白名单"的材质名 */
      const VEG_RECOLORED_NAMES = new Set();
      const VEG_SKIP_NAMES = new Set();
      const VEG_LOOKS_VEG = /grass|leaf|plant|bush|cactus|fern/i;
      /* 草丛实例统计（近景 / 远景带），由 natureVegetation 填写 */
      const GRASS_STAT = { near: 0, bands: 0 };

      function _lin2srgb(c) {
        return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
      }
      function _srgb2lin(c) {
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      }

      function vegRecolor(mat) {
        if (!mat || Array.isArray(mat) || !mat.color) return;
        const nm = mat.name || '';
        const isMaple = !!MAPLE_MAT[nm];
        if (!VEG_MAT_SET[nm] && !isMaple) {
          if (VEG_LOOKS_VEG.test(nm)) VEG_SKIP_NAMES.add(nm);   /* 名字像植被却没改，暴露出来 */
          return;
        }
        if (VEG_MAT_DONE.has(mat.uuid)) return;
        VEG_MAT_DONE.add(mat.uuid);
        /* keep the original so a repeated call cannot stack the shift */
        if (mat.__vegOrig === undefined) mat.__vegOrig = mat.color.clone();
        const o = mat.__vegOrig;

        /* material.color is linear; work in sRGB so HSL feels like what we see */
        const r = _lin2srgb(o.r), g = _lin2srgb(o.g), b = _lin2srgb(o.b);
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const l0 = (mx + mn) / 2;
        const d = mx - mn;
        let h0 = 0, s0 = 0;
        if (d > 1e-6) {
          s0 = l0 < 0.5 ? d / (mx + mn) : d / (2 - mx - mn);
          if (mx === r) h0 = ((g - b) / d + (g < b ? 6 : 0)) / 6;
          else if (mx === g) h0 = ((b - r) / d + 2) / 6;
          else h0 = ((r - g) / d + 4) / 6;
        }
        /* 枫叶直接给红，不套橄榄绿那套映射 */
        const nh = isMaple ? MAPLE_HUE : (VEG_HUE + (h0 - VEG_HUE) * VEG_HUE_K);
        const ns = isMaple ? MAPLE_SAT : (VEG_SAT + s0 * VEG_SAT_K);
        const nl = isMaple ? MAPLE_LIG
          : Math.min(0.72, Math.max(0.18, l0 * VEG_L_MUL));

        /* HSL -> RGB in sRGB */
        const q = nl < 0.5 ? nl * (1 + ns) : nl + ns - nl * ns;
        const p = 2 * nl - q;
        const h2r = (t) => {
          if (t < 0) t += 1;
          if (t > 1) t -= 1;
          if (t < 1 / 6) return p + (q - p) * 6 * t;
          if (t < 1 / 2) return q;
          if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
          return p;
        };
        const rr = ns === 0 ? nl : h2r(nh + 1 / 3);
        const gg = ns === 0 ? nl : h2r(nh);
        const bb = ns === 0 ? nl : h2r(nh - 1 / 3);

        mat.color.setRGB(_srgb2lin(rr), _srgb2lin(gg), _srgb2lin(bb));
        VEG_RECOLORED_NAMES.add(nm);
        /* 记下改色后的最终基色：冬季发白从这里重算，避免逐帧累积 */
        mat.__vegTint = mat.color.clone();
        VEG_TINT_MATS.push(mat);
        mat.needsUpdate = true;
      }

      /* Nature Kit 材质归一化；Kenney 的 glTF 全部写死 metallicFactor = 1.0，而这套场景 */
      function normalizeNatureMat(mat) {
        if (!mat) return;
        if (Array.isArray(mat)) {
          for (let i = 0; i < mat.length; i++) normalizeNatureMat(mat[i]);
          return;
        }
        if (mat.envMapIntensity !== undefined) mat.envMapIntensity = 0;
        if (mat.metalness !== undefined && mat.metalness > 0.5) {
          mat.metalness = 0.0;
          mat.roughness = 1.0;
        }
        /* 植被一律全漫反射：宁可别处粗糙，也不要残留金属高光 */
        if (mat.roughness !== undefined && mat.roughness < 0.9) mat.roughness = 1.0;
        mat.needsUpdate = true;
      }



      /* City-day footprint registry + clearance test；Every building on the grid records a conservative */
      const CITY_BLOCKS = [];

      function cityBlocked(x, z, r) {
        for (let i = 0; i < CITY_BLOCKS.length; i++) {
          const b = CITY_BLOCKS[i];
          if (Math.abs(x - b.x) < b.hx + r && Math.abs(z - b.z) < b.hz + r) return true;
        }
        return false;
      }

      function buildStreetTrees(loader) {
        const LINES = ROAD_LINES;
        const OFF = 0.63;
        const R_TREE = TREE_CLEAR;   /* 避让建筑的半径，?treer 默认 0.34 */
        const pts = [];
        let skipped = 0;

        /* thinned: every other cell, one alternating kerb, and never inside a */
        let ti = 0;
        for (const L of LINES) {
          for (let k = GRID_LO; k <= GRID_HI; k += 2) {
            const t = (k + 0.5) * GS;
            const sd = ((Math.round(L / GS) + k) % 2 === 0) ? 1 : -1;
            /* slide along the kerb: lamps and poles stand exactly at t, so a tree at */
            const off2 = ((ti++ % 2) === 0) ? 0.95 : -0.95;
            const c1 = [L + sd * OFF, t + off2];
            const c2 = [t + off2, L + sd * OFF];
            if (cityBlocked(c1[0], c1[1], R_TREE)) skipped++;
            else pts.push(c1);
            if (cityBlocked(c2[0], c2[1], R_TREE)) skipped++;
            else pts.push(c2);
          }
        }

        const A = [], B = [];
        pts.forEach((p, i) => (i % 2 === 0 ? A : B).push(p));

        const mkGen = (arr, seed) => (i) => {
          const x = arr[i][0], z = arr[i][1];
          const sc = 0.40 + h1(i * 1.7 + seed) * 0.14;
          const pos = new THREE.Vector3(x, 0.013, z);
          const q = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0), h1(i * 2.3 + seed) * Math.PI * 2);
          return new THREE.Matrix4().compose(pos, q, new THREE.Vector3(sc, sc, sc));
        };

        if (A.length) instanceModel(loader, KN_NAT + 'tree_default.glb', A.length,
          mkGen(A, 1.1), natureGroup, { castShadow: true, swing: true });
        if (B.length) instanceModel(loader, KN_NAT + 'tree_simple.glb', B.length,
          mkGen(B, 2.7), natureGroup, { castShadow: true, swing: true });

        console.info('[street] ' + pts.length + ' trees (blocked ' + skipped + ')');
      }

      /* Vegetation wind sway；A vertex-shader bend injected through onBeforeCompile. Works for cloned */
      const VEG_U = { time: { value: 0 }, wind: { value: 0.25 } };

      function vegGeoHeight(geo) {
        if (!geo) return 1;
        try {
          if (!geo.boundingBox && geo.computeBoundingBox) geo.computeBoundingBox();
          const bb = geo.boundingBox;
          if (bb) {
            const h = bb.max.y - bb.min.y;
            if (h > 0.02 && isFinite(h)) return h;
          }
        } catch (e) { }
        return 1;
      }

      function applyVegSway(mat, hLocal) {
        if (!mat || mat.__vegSway) return;
        mat.__vegSway = true;
        const HH = Math.max(0.05, hLocal || 1.0);
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uVegTime = VEG_U.time;
          shader.uniforms.uVegWind = VEG_U.wind;
          shader.uniforms.uVegH = { value: HH };
          shader.vertexShader =
            'uniform float uVegTime;\n' +
            'uniform float uVegWind;\n' +
            'uniform float uVegH;\n' +
            shader.vertexShader;
          shader.vertexShader = shader.vertexShader.replace(
            '#include <begin_vertex>',
            [
              '#include <begin_vertex>',
              '#ifdef USE_INSTANCING',
              '  vec3 vgP = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
              '#else',
              '  vec3 vgP = vec3(0.0);',
              '#endif',
              'float vgPh = vgP.x * 2.13 + vgP.z * 1.71;',
              'float vgSw = sin(uVegTime * 1.55 + vgPh) + 0.42 * sin(uVegTime * 3.10 + vgPh * 1.7);',
              'float vgCo = cos(uVegTime * 1.28 + vgPh * 1.3) + 0.30 * cos(uVegTime * 2.60 + vgPh);',
              'float vgT  = clamp(transformed.y / uVegH, 0.0, 1.0);',
              'float vgB  = vgT * vgT;',
              'float vgAmp = 0.170 - 0.110 * clamp(uVegH / 2.50, 0.0, 1.0);',
              'transformed.x += vgSw * uVegWind * vgB * uVegH * vgAmp;',
              'transformed.z += vgCo * uVegWind * vgB * uVegH * vgAmp * 0.54;',
            ].join('\n')
          );
        };
        mat.customProgramCacheKey = () => 'vegSway1';
        mat.needsUpdate = true;
      }

      /* patch every material of a vegetation mesh */
      function vegSwayMesh(o) {
        if (!o || !o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const h = vegGeoHeight(o.geometry);
        for (let i = 0; i < mats.length; i++) applyVegSway(mats[i], h);
      }

      let vegSwayCount = 0;

      function buildNature(loader, parkCells) {
        const files = NAT_TREES.concat(NAT_BUSH, NAT_GRASS, NAT_FLOWER);
        const protos = {};
        Promise.all(files.map(n =>
          loader.loadAsync(KN_NAT + n + '.glb')
            .then(g => { protos[n] = g.scene; })
            .catch(() => { })
        )).then(() => {
          let cnt = 0;
          const put = (name, x, z, rotY, sc, shadow) => {
            const src = protos[name];
            if (!src) return;
            const m = src.clone();
            m.position.set(x, 0.013, z);
            m.rotation.y = rotY || 0;
            if (sc) m.scale.setScalar(sc);
            /* 材质处理收敛到一处：清零金属度（否则无环境可反射会发黑）→；统一改色 → 挂上摆动。 */
            m.traverse(c => {
              if (!c.isMesh) return;
              c.castShadow = !!shadow;
              c.receiveShadow = true;
              const mats = Array.isArray(c.material) ? c.material : [c.material];
              for (let mi = 0; mi < mats.length; mi++) {
                normalizeNatureMat(mats[mi]);
                vegRecolor(mats[mi]);
              }
              vegSwayMesh(c);
              vegSwayCount++;
            });
            natureGroup.add(m);
            /* 松树：旱化时按 arid/dryveg 清除 */
            if (/pine|cone/i.test(name)) {
              PINE_OBJS.push({ obj: m, thr: h1(cnt * 3.3 + 0.7) });
              aridShedLast = -1;
            }
            cnt++;
          };

          const pick = (arr, k) => arr[Math.floor(h1(k) * arr.length) % arr.length];

          for (const p of parkCells) {
            for (let t = 0; t < 2; t++) {
              const a = h1(p.i * 3.1 + t) * Math.PI * 2;
              const r = 0.22 + h1(p.i * 4.2 + t) * 0.38;
              put(pick(NAT_TREES, p.i * 7 + t),
                p.x + Math.cos(a) * r, p.z + Math.sin(a) * r,
                h1(p.i * 5.5 + t) * Math.PI * 2,
                0.85 + h1(p.i * 6.3 + t) * 0.30, true);
            }
            {
              const a = h1(p.i * 8.1) * Math.PI * 2;
              const r = 0.30 + h1(p.i * 9.4) * 0.34;
              put(pick(NAT_BUSH, p.i * 11),
                p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, h1(p.i) * 6.28, 1.0, true);
            }
            for (let g = 0; g < 2; g++) {
              const a = h1(p.i * 12.7 + g) * Math.PI * 2;
              const r = 0.18 + h1(p.i * 13.9 + g) * 0.42;
              put(pick(g === 0 ? NAT_FLOWER : NAT_GRASS, p.i * 15 + g),
                p.x + Math.cos(a) * r, p.z + Math.sin(a) * r, 0, 1.0, false);
            }
          }

          /*行道树：沿道路两侧等间距*/
          buildStreetTrees(loader);

          natureGroup.visible = (mode === 'city');
          console.info('[绿化] ' + cnt + ' 株（公园 ' + parkCells.length + ' 个）');
        });
      }

      /* 道路细节：路灯 / 红绿灯 / 路牌 / 电线杆*/
      function buildRoadDetails(loader) {
        const FILES = {
          light: 'light-square.glb',
          traffic: 'traffic-light.glb',
          sign: 'road-sign-street.glb',
          pole: 'electricity-pole.glb',
        };
        const protos = {};
        Promise.all(Object.keys(FILES).map(k =>
          loader.loadAsync(KN_ROAD + FILES[k])
            .then(g => { protos[k] = g.scene; })
            .catch(e => console.warn('[街道细节] ' + FILES[k], e && e.message))
        )).then(() => {
          let cnt = 0;
          const put = (key, x, z, rotY, sc) => {
            const src = protos[key];
            if (!src) return;
            const m = src.clone();
            m.position.set(x, 0.014, z);
            m.rotation.y = rotY || 0;
            if (sc) m.scale.setScalar(sc);
            m.traverse(c => {
              if (c.isMesh) {
                c.castShadow = false;
                c.receiveShadow = true;
                if (c.material) c.material.envMapIntensity = 0;
              }
            });
            roadDetailGroup.add(m);
            cnt++;
          };

          const IN = [-GS, GS];
          const MID = [-2 * GS, 2 * GS];
          const OUT = [-4 * GS, -3 * GS, 3 * GS, 4 * GS];
          const HALF = Math.PI / 2;

          /* 路灯：所有道路线 */
          for (const L of ROAD_LINES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              const t = (k + 0.5) * GS;
              put('light', L + 0.78, t, -HALF, 1.15);
              put('light', t, L - 0.78, Math.PI, 1.15);
            }
          }

          /* 红绿灯：内圈十字路口 */
          for (const X of IN) {
            for (const Z of IN.concat(MID)) put('traffic', X + 0.62, Z + 0.62, -HALF, 1.10);
          }
          for (const Z of IN) {
            for (const X of MID) put('traffic', X + 0.62, Z + 0.62, HALF, 1.10);
          }

          /* 路牌：内圈路口角 */
          const SIGNS = [
            [-GS - 0.72, -GS - 0.72], [GS + 0.72, -GS - 0.72],
            [-GS - 0.72, GS + 0.72], [GS + 0.72, GS + 0.72],
            [-2 * GS - 0.72, -2 * GS - 0.72], [2 * GS + 0.72, 2 * GS + 0.72],
          ];
          SIGNS.forEach(([x, z], i) => put('sign', x, z, i * HALF, 1.15));

          /* 电线杆：中圈 + 最外圈 */
          for (const L of MID.concat(OUT)) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              put('pole', L + 0.85, (k + 0.5) * GS, -HALF, 1.0);
            }
          }

          roadDetailGroup.visible = (mode === 'city');
          console.info('[街道细节] ' + cnt + ' 个（路灯/红绿灯/路牌/电线杆）');
        });
      }

      /* 车辆：沿道路两侧摆放
         注意：Kenney Car Kit 的车身长约 2.55 单位，而 City Kit 的路宽只有
         1 单位 —— 直接放会大得离谱。缩到 0.16 倍才和城市比例一致。
         车的长轴是 Z，所以纵向道路 rotY=0，横向道路 rotY=±π/2。 */
      const CAR_SCALE = 0.16;
      const CAR_POOL = [
        'sedan', 'sedan-sports', 'suv', 'suv-luxury', 'hatchback-sports',
        'van', 'taxi', 'truck', 'truck-flat', 'delivery',
      ];

      function buildCars(loader) {
        const protos = [];
        Promise.all(CAR_POOL.map(n =>
          loader.loadAsync(KN_CAR + n + '.glb')
            .then(g => {
              const m = g.scene;
              const bb = new THREE.Box3().setFromObject(m);
              protos.push({ scene: m, minY: bb.min.y });
            })
            .catch(e => console.warn('[车辆] ' + n, e && e.message))
        )).then(() => {
          if (!protos.length) { console.warn('[车辆] 原型全部加载失败'); return; }
          let cnt = 0;
          const put = (x, z, rotY, idx) => {
            const src = protos[idx % protos.length];
            const m = src.scene.clone();
            m.scale.setScalar(CAR_SCALE);
            m.position.set(x, -src.minY * CAR_SCALE + 0.014, z);
            m.rotation.y = rotY;
            m.traverse(c => {
              if (c.isMesh) {
                c.castShadow = false;
                c.receiveShadow = true;
                if (c.material) c.material.envMapIntensity = 0;
              }
            });
            carGroup.add(m);
            cnt++;
          };

          const LANE = 0.24;                      // 车道中心偏移（路宽 1.0，双向各 0.5）
          const LINES = [-2 * GS, -GS, GS, 2 * GS];   // ±5.6 / ±2.8
          let k = 0;
          for (const L of LINES) {
            for (let seg = -3; seg <= 2; seg += 2) {
              const t = (seg + 0.5) * GS;
              /* 纵向道路 x=L：车头沿 ±z */
              if (k % 2 === 0) put(L + LANE, t + 0.32 * GS, 0, k++);
              else put(L - LANE, t - 0.32 * GS, Math.PI, k++);
              /* 横向道路 z=L：车头沿 ±x */
              if (k % 2 === 0) put(t - 0.32 * GS, L + LANE, Math.PI / 2, k++);
              else put(t + 0.32 * GS, L - LANE, -Math.PI / 2, k++);
            }
          }
          /* 画布周边再停几辆，强化"广场"感 */
          const NEAR = [-1.55, 1.55];
          for (const a of NEAR) {
            for (const b of NEAR) put(a * 1.9, b * 1.9, (a * b > 0 ? 0 : Math.PI), k++);
          }

          carGroup.visible = (mode === 'city');
          console.info('[车辆] ' + cnt + ' 辆（缩放 ' + CAR_SCALE + '）');
        });
      }

      /* 自然风：Nature Kit 草地 + 绘制；草地 = ground_grass.glb（1×1 平铺瓦片）实例化铺满；绘制 = 6 棵树从地面长出来，音频驱动高度与朝向 */
      const grassGroup = new THREE.Group();
      grassGroup.visible = false;
      root.add(grassGroup);

      /* 自然风地表草地；Nature Kit 里没有草地贴图（ground_grass 是纯平纯色四边形），纯色大地看起来像塑料 —— 这里用 Canvas 程序化生成一张斑驳草地贴图。 */
      const GRASS_BASE = '#7EA24F';   // Canvas 填充用（CSS 字符串）
      const GRASS_BASE_HEX = 0x7EA24F;    // 同一颜色的数值形式（材质兜底用）
      let grassMat = null;

      function makeGrassTexture() {
        try {
          const S = 256;
          const cv = document.createElement('canvas');
          cv.width = S; cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;

          /* 底色 */
          g.fillStyle = GRASS_BASE;
          g.fillRect(0, 0, S, S);

          /* 大块色斑 —— 低频，让地面有明暗起伏；关键：每个色块在 9 个偏移位置各画一次（±S），否则贴到图边的色块会被切断，平铺时形成肉眼可见的方格接缝（这就是之前地面像棋盘格的原因）。 */
          for (let i = 0; i < 110; i++) {
            const x = Math.random() * S, y = Math.random() * S;
            const w = 16 + Math.random() * 48, h = 16 + Math.random() * 48;
            g.fillStyle = (Math.random() < 0.5)
              ? 'rgba(92,120,56,0.045)'     // 暗斑（对比减半，避免平铺周期显形成方格）
              : 'rgba(156,188,106,0.040)';  // 亮斑
            for (let ox = -1; ox <= 1; ox++) {
              for (let oy = -1; oy <= 1; oy++) {
                g.fillRect(x - w / 2 + ox * S, y - h / 2 + oy * S, w, h);
              }
            }
          }

          /* 细碎草点 —— 高频，近看有质感 */
          for (let i = 0; i < 1900; i++) {
            const x = Math.random() * S, y = Math.random() * S;
            const w = 1 + Math.random() * 2;
            const h = 1 + Math.random() * 3;
            g.fillStyle = (Math.random() < 0.55)
              ? 'rgba(84,112,48,0.17)'
              : 'rgba(166,198,118,0.15)';
            g.fillRect(x, y, w, h);
          }

          const tex = new THREE.CanvasTexture(cv);
          tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(48, 48);                  // 240 / 48 = 每块 5 单位
          tex.colorSpace = THREE.SRGBColorSpace;
          if (tex.anisotropy !== undefined && renderer.capabilities) {
            tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
          }
          return tex;
        } catch (e) {
          /* 2D 上下文不可用（极老浏览器 / 隐私模式）→ 退回纯色，不影响渲染 */
          console.warn('[草地] 贴图生成失败，使用纯色：', e && e.message);
          return null;
        }
      }

      function ensureGrassMat() {
        if (grassMat) return grassMat;
        const tex = makeGrassTexture();
        grassMat = new THREE.MeshStandardMaterial({
          map: tex || null,
          color: tex ? 0xffffff : GRASS_BASE_HEX,
          roughness: 1.0,
          metalness: 0.0,
        });
        return grassMat;
      }

      /* 每个模式的曝光基准；音频只在基准上做 ±6% 的微调，不再整体覆盖 */
      let exposureBase = 1.00;

      /* 上一帧的时间增量，供绘制物的淡入淡出使用 */
      let drawDt = 0.016;

      const naturePenGroup = new THREE.Group();
      naturePenGroup.visible = false;
      root.add(naturePenGroup);

      /* 自然风远景：森林带 + 山峰剪影 */
      const natureBgGroup = new THREE.Group();
      natureBgGroup.visible = false;
      root.add(natureBgGroup);

      const NATURE_PEN_TREES = [
        'tree_default', 'tree_oak', 'tree_tall', 'tree_fat', 'tree_thin',
        'tree_detailed', 'tree_blocks', 'tree_cone', 'tree_simple',
        /* 枫红变体：绘制区里出现红叶树 */
        'tree_oak_fall', 'tree_tall_fall',
      ];
      /* 中央绘制用的郊区房舍（选比例最规整的几种） */
      const NATURE_PEN_HOUSES = [
        'building-type-a', 'building-type-c', 'building-type-e', 'building-type-g',
        'building-type-h', 'building-type-i', 'building-type-l', 'building-type-o',
        'building-type-p', 'building-type-q', 'building-type-r', 'building-type-u',
      ];
      /* base = 期望世界高度（k0=1 时）。房子约 0.58、树约 1.75，保持"树高于屋"的自然比例 */
      const NATURE_PEN_SLOTS = [
        /* 后排：3 栋房整齐一排（同 z、同高度基准，只微调尺度） */
        { x: -1.49, z: -1.37, s: 1.00, base: 0.58, kind: 'house', seed: 1.1 },
        { x: 0.00, z: -1.37, s: 1.06, base: 0.58, kind: 'house', seed: 6.1 },
        { x: 1.49, z: -1.37, s: 1.00, base: 0.58, kind: 'house', seed: 2.3 },
        /* 前排：4 棵树（放大到 1.9~2.05，约房子的 3.4 倍高） */
        { x: -1.43, z: 1.01, s: 1.05, base: 2.05, kind: 'tree', seed: 3.7 },
        { x: 1.43, z: 1.07, s: 1.00, base: 2.05, kind: 'tree', seed: 4.9 },
        { x: 0.00, z: 0.18, s: 0.95, base: 2.00, kind: 'tree', seed: 7.3 },
        { x: -0.54, z: 1.46, s: 0.82, base: 1.90, kind: 'tree', seed: 8.9 },
        /* 8~11：响度更高时才出现的补位树 */
        { x: 1.62, z: 1.52, s: 0.88, base: 1.90, kind: 'tree', seed: 10.1 },
        { x: -1.82, z: 0.34, s: 0.84, base: 1.85, kind: 'tree', seed: 11.3 },
        { x: 1.82, z: 0.34, s: 0.84, base: 1.85, kind: 'tree', seed: 12.5 },
        { x: 0.62, z: 1.62, s: 0.76, base: 1.78, kind: 'tree', seed: 13.7 },
      ];
      const NATURE_PENS = [];
      let natureReady = false;

      /* GLTF 多部件实例化；Nature Kit 的树有 2~3 个 primitive（树干 woodBark / 树冠 leafsGreen），GLTFLoader 会拆成多个 Mesh。 */
      function gltfParts(scene) {
        scene.updateMatrixWorld(true);
        const parts = [];
        let minY = Infinity;
        scene.traverse(o => {
          if (!o.isMesh) return;
          const geo = o.geometry.clone();
          geo.applyMatrix4(o.matrixWorld);     // 烘焙节点变换（含 -0.05 偏移）
          /* Kenney Nature Kit 的 glTF 全部写着 metallicFactor=1 却没有金属度贴图。 */
          if (o.material && o.material.metalness !== undefined && o.material.metalness > 0.5) {
            o.material.metalness = 0.0;
            o.material.roughness = 1.0;
          }
          if (geo.computeBoundingBox) {
            geo.computeBoundingBox();
            const bb = geo.boundingBox;
            if (bb && isFinite(bb.min.y) && bb.min.y < minY) minY = bb.min.y;
          }
          parts.push({ geo, mat: o.material });
        });
        /* 整体底部归零：否则 -0.05 的节点偏移会让树/草陷进地面 */
        if (isFinite(minY) && Math.abs(minY) > 1e-6) {
          for (const p of parts) {
            if (p.geo.translate) p.geo.translate(0, -minY, 0);
          }
        }
        return parts;
      }

      function instanceModel(loader, url, count, matrixGen, parent, opts) {
        const o = opts || {};
        return loader.loadAsync(url).then(g => {
          const parts = gltfParts(g.scene);
          if (!parts.length) { console.warn('[实例化] 无几何体 ' + url); return false; }
          const mats = [];
          for (let i = 0; i < count; i++) mats.push(matrixGen(i));
          for (const p of parts) {
            const im = new THREE.InstancedMesh(p.geo, p.mat, count);
            im.castShadow = !!o.castShadow;
            im.receiveShadow = !!o.receiveShadow;
            for (let i = 0; i < count; i++) im.setMatrixAt(i, mats[i]);
            im.instanceMatrix.needsUpdate = true;
            if (o.shed > 0) {
              /* 旱化间苗：记录原始矩阵 + 每株稳定阈值，
                 旱化时把 thr < frac*arid 的实例缩到 0（不改实例总数，免重建网格） */
              const thr = new Float32Array(count);
              const sd = o.shedSeed || 0;
              for (let i = 0; i < count; i++) thr[i] = h1(i * 2.17 + 0.5 + sd);
              ARID_SHED.push({ im: im, base: mats, thr: thr, hid: new Uint8Array(count), frac: o.shed, pine: !!o.pine });
              /* 异步加载的实例可能在 arid 早已落定后才加入：
                 重置节流值，让下一帧立即按当前 arid 间苗。 */
              aridShedLast = -1;
            }
            if (o.swing) { vegRecolor(p.mat); applyVegSway(p.mat, vegGeoHeight(p.geo)); vegSwayCount++; }
            parent.add(im);
          }
          if (typeof o.onParts === 'function') o.onParts(parts);
          return true;
        }).catch(e => { console.warn('[实例化] ' + url, e && e.message); return false; });
      }

      function buildNatureScene() {
        if (natureReady) return;
        natureReady = true;
        const loader = new GLTFLoader();

        /* ① 地表草地：材质在 applyModeMaterials 里挂上（程序化贴图） */

        /* ② 绘制槽位：郊区房舍 + 树木 */
        loadColormaps().then(() => NATURE_PEN_SLOTS.forEach((slot, i) => {
          const isHouse = (slot.kind === 'house');
          const pool = isHouse ? NATURE_PEN_HOUSES : NATURE_PEN_TREES;
          const name = pool[(i * 3 + Math.floor(h1(slot.seed * 2.1) * 4)) % pool.length];
          loader.loadAsync((isHouse ? KN_SUB : KN_NAT) + name + '.glb').then(g => {
            const m = g.scene;
            const bb = new THREE.Box3().setFromObject(m);
            const rawH = Math.max(0.01, bb.max.y - bb.min.y);
            const rawW = Math.max(0.01, Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z));
            m.position.y = -bb.min.y;
            /* 配色变体：住宅换一套墙面色（树保持原色） */
            const variant = isHouse ? COLORMAPS.sub[i % 3] : null;
            if (variant) {
              m.traverse(o => {
                if (o.isMesh && o.material && o.material.map) {
                  o.material = o.material.clone();
                  o.material.map = variant;
                }
              });
            }
            m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
            const mats = [];
            const clipPlane = attachLayerClip(m, mats);
            /* 绘制区的树 pen 也随风摆动（房屋不摆），必须放在 attachLayerClip 之后，因为它会克隆材质 */
            if (!isHouse) m.traverse(o => { if (o.isMesh) { vegRecolor(o.material); vegSwayMesh(o); } });
            const wrap = new THREE.Group();
            wrap.position.set(slot.x, 0, slot.z);
            wrap.add(m);
            naturePenGroup.add(wrap);
            NATURE_PENS[i] = { wrap, rawH, rawW, slot, build: 0, clipPlane, mats, tinted: false,
              pine: !isHouse && /pine|cone/i.test(name), pineThr: h1(i * 1.9 + 0.4) };
          }).catch(e => console.warn('[自然] ' + name, e && e.message));
        }));

        /* ③ 远景：森林带 + 山峰 + 近景点缀 */
        buildNatureBackdrop(loader);

        /* ④ 草地植被：草丛/野花/灌木大面积散布 */
        natureVegetation(loader);

        /* ⑤ 郊区村庄：4 个互不相连的聚落 */
        buildSuburbanVillages(loader);

        console.info('[自然] 草地材质 + ' + NATURE_PEN_SLOTS.length + ' 个绘制槽位');
      }

      /* 自然风远景：森林带（3 圈实例化）+ 山峰剪影（2 圈）+ 近景点缀；全部用 InstancedMesh / clone，控制 draw call */
      const NATURE_BG_TREES = {
        near: 'tree_oak',
        mid: 'tree_pineTallA',
        far: 'tree_cone',
      };

      function natureTreeRing(loader, model, count, rMin, rMax, sMin, sMax, seed) {
        const GEN = (i) => {
          const a = (i / count) * Math.PI * 2 + h1(i * 1.7 + seed) * 0.22;
          const r = rMin + h1(i * 2.3 + seed) * (rMax - rMin);
          const s0 = sMin + h1(i * 3.1 + seed) * (sMax - sMin);
          const pos = new THREE.Vector3(Math.cos(a) * r, 0.002, Math.sin(a) * r);
          const q = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0), h1(i * 4.7 + seed) * Math.PI * 2);
          const sc = new THREE.Vector3(s0, s0, s0);
          return new THREE.Matrix4().compose(pos, q, sc);
        };
        instanceModel(loader, KN_NAT + model + '.glb', count, GEN, natureBgGroup,
          { swing: true, shed: 0.45, shedSeed: seed, pine: /pine|cone/i.test(model) });
      }

      function natureMountainRing(count, rMin, rMax, hMin, hMax, seed, color) {
        const geo = new THREE.ConeGeometry(1, 1, 5);   // 5 边圆锥 = 低多边形山峰
        geo.translate(0, 0.5, 0);                       // 底面贴地
        const mat = new THREE.MeshStandardMaterial({
          color, roughness: 1.0, metalness: 0.0, flatShading: true,
        });
        const im = new THREE.InstancedMesh(geo, mat, count);
        im.castShadow = false;
        im.receiveShadow = false;
        const m4 = new THREE.Matrix4();
        const pos = new THREE.Vector3();
        const q = new THREE.Quaternion();
        const sc = new THREE.Vector3();
        const Y = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 + h1(i * 1.9 + seed) * 0.30;
          const r = rMin + h1(i * 2.7 + seed) * (rMax - rMin);
          const h = hMin + h1(i * 3.3 + seed) * (hMax - hMin);
          const w = h * (0.75 + h1(i * 4.1 + seed) * 0.85);
          pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
          q.setFromAxisAngle(Y, h1(i * 5.7 + seed) * Math.PI * 2);
          sc.set(w, h, w);
          m4.compose(pos, q, sc);
          im.setMatrixAt(i, m4);
        }
        im.instanceMatrix.needsUpdate = true;
        natureBgGroup.add(im);
      }

      /* 郊区房舍背景：两圈环形排布，正面朝向圆心（即朝向相机）；21 种房屋按模型分组实例化，每栋只占 1 个 draw call 组 */
      const SUBURB_HOUSES = [
        'building-type-a', 'building-type-b', 'building-type-c', 'building-type-d',
        'building-type-e', 'building-type-f', 'building-type-g', 'building-type-h',
        'building-type-i', 'building-type-j', 'building-type-k', 'building-type-l',
        'building-type-m', 'building-type-n', 'building-type-o', 'building-type-p',
        'building-type-q', 'building-type-r', 'building-type-s', 'building-type-t',
        'building-type-u',
      ];

      /* 整齐排布用的"标准屋"子集：footprint 都在 1.0~1.3 宽，风格统一不杂乱 */
      const SUBURB_ROW = [
        'building-type-a', 'building-type-c', 'building-type-e', 'building-type-i',
        'building-type-l', 'building-type-o', 'building-type-p', 'building-type-q',
        'building-type-r',
      ];

      /* 围栏三种轮换 */
      const SUBURB_FENCES = ['fence-1x4', 'fence-1x3', 'fence-low'];

      /* 郊区村庄：4 个互不相连的聚落，每个沿一条小径两侧布置房屋；局部坐标 u = 沿径向（小径方向），v = 横向（房屋左右） */
      const VILLAGES = [
        { a: 0.05, R: 22.0 },    // 村A  正前
        { a: 0.60, R: 27.0 },    // 村B  前右
        { a: 1.18, R: 24.0 },    // 村C  右侧
        { a: 3.50, R: 29.0 },    // 村D  后方
      ];

      const VILLAGE_LANE_U = [-5.4, -3.6, -1.8, 0, 1.8, 3.6, 5.4];  // 小径铺块
      const VILLAGE_HOUSE_U = [-4.5, -1.5, 1.5, 4.5];                 // 房屋位置
      const VILLAGE_FENCE_U = [-3.0, 0, 3.0];                          // 围栏位置
      const VILLAGE_TREE_UV = [[-6.8, 2.0], [-6.8, -2.0], [6.8, 2.0], [6.8, -2.0]];

      function buildSuburbanVillages(loader) {
        const Y = new THREE.Vector3(0, 1, 0);

        /* 局部 (u,v) → 世界 (x,z)。村庄整体等比放大 1.5 倍：
           位置 (u,v) 与模型尺度同时 ×1.5，内部相对关系不变，避免放大后互相穿模。 */
        const VS = 1.5;
        const W = (a, R, u, v) => {
          const rad = R + u * VS;
          return [rad * Math.sin(a) + v * VS * Math.cos(a),
          rad * Math.cos(a) - v * VS * Math.sin(a)];
        };

        const houseBk = new Map();
        const pathBk = new Map();
        const fenceBk = new Map();
        const treeBk = new Map();
        let hIdx = 0, fIdx = 0, tIdx = 0;
        let houseN = 0, fenceN = 0, pathN = 0, treeN = 0;

        const push = (bk, key, item) => {
          if (!bk.has(key)) bk.set(key, []);
          bk.get(key).push(item);
        };

        for (const V of VILLAGES) {
          const a = V.a, R = V.R;

          /* ① 小径：沿径向铺 7 块，长轴指向径向 */
          for (const u of VILLAGE_LANE_U) {
            const w = W(a, R, u, 0);
            push(pathBk, 'path-long', { x: w[0], z: w[1], yaw: a, sc: 4.5 * VS });
            pathN++;
          }

          for (const side of [1, -1]) {
            /* 房屋朝向小径：+v 侧朝 -v，-v 侧朝 +v */
            const houseYaw = side > 0
              ? Math.atan2(-Math.cos(a), Math.sin(a))
              : Math.atan2(Math.cos(a), -Math.sin(a));

            /* ② 房屋（4 栋/侧）+ 门径 */
            for (const u of VILLAGE_HOUSE_U) {
              const hw = W(a, R, u, side * 2.4);
              const hn = SUBURB_ROW[hIdx % SUBURB_ROW.length];
              hIdx++; houseN++;
              push(houseBk, hn, { x: hw[0], z: hw[1], yaw: houseYaw, sc: 1.725 });

              /* 门径：从小径接到门口 */
              const pw = W(a, R, u, side * 1.42);
              push(pathBk, 'path-long', { x: pw[0], z: pw[1], yaw: houseYaw, sc: 3.2 * VS });
              pathN++;
            }

            /* ③ 围栏：落在房屋之间的空档，挡在路肩 */
            for (const u of VILLAGE_FENCE_U) {
              const fw = W(a, R, u, side * 1.15);
              const fn = SUBURB_FENCES[fIdx % SUBURB_FENCES.length];
              fIdx++; fenceN++;
              push(fenceBk, fn, { x: fw[0], z: fw[1], yaw: a, sc: 1.30 * VS });
            }
          }

          /* ④ 村口两端的小树 */
          for (const uv of VILLAGE_TREE_UV) {
            const tw = W(a, R, uv[0], uv[1]);
            const nm = (tIdx % 2 === 0) ? 'tree-large' : 'tree-small';
            tIdx++; treeN++;
            push(treeBk, nm, {
              x: tw[0], z: tw[1],
              yaw: h1(tIdx * 1.7 + a) * Math.PI * 2,
              sc: 2.4 * VS,
            });
          }
        }

        const place = (buckets, lift, opts) => {
          const oo = Object.assign({ receiveShadow: false }, opts || {});
          for (const [name, list] of buckets) {
            instanceModel(loader, KN_SUB + name + '.glb', list.length,
              (k) => {
                const it = list[k];
                const pos = new THREE.Vector3(it.x, lift, it.z);
                const q = new THREE.Quaternion().setFromAxisAngle(Y, it.yaw);
                return new THREE.Matrix4().compose(
                  pos, q, new THREE.Vector3(it.sc, it.sc, it.sc));
              },
              natureBgGroup, oo
            );
          }
        };
        place(houseBk, 0.012);
        place(pathBk, 0.014);
        place(fenceBk, 0.013);
        /* 郊区的树（tree-large / tree-small）是 suburban 套件里唯一的针叶树形模型：
           接入松树旱化清除规则（arid > 0.2 或 dryveg > 1.2 时全清）。 */
        place(treeBk, 0.012, { shed: 0.45, pine: true, shedSeed: 1.7 });

        /* ⑤ 村庄之外的零散小树（避开村庄范围） */
        const inVillage = (x, z) => {
          for (const V of VILLAGES) {
            const vx = V.R * Math.sin(V.a), vz = V.R * Math.cos(V.a);
            if (Math.hypot(x - vx, z - vz) < 12.0) return true;
          }
          return false;
        };
        const scat = [];
        for (let k = 0; k < 900 && scat.length < 44; k++) {
          const a2 = h1(k * 1.3 + 3.1) * Math.PI * 2;
          const r2 = 13.0 + Math.sqrt(h1(k * 2.7 + 5.9)) * 21.0;    // 13–34
          const x = Math.sin(a2) * r2, z = Math.cos(a2) * r2;
          if (inVillage(x, z)) continue;
          scat.push({
            x, z, yaw: h1(k * 3.7) * Math.PI * 2,
            sc: 2.0 + h1(k * 4.3) * 0.8
          });
        }
        const scatBk = new Map();
        scat.forEach((it, i) => push(scatBk, i % 2 === 0 ? 'tree-large' : 'tree-small', it));
        place(scatBk, 0.012, { shed: 0.45, pine: true, shedSeed: 3.1 });

        console.info('[郊区] ' + VILLAGES.length + ' 个村庄：房舍 ' + houseN +
          ' 栋 + 小径 ' + pathN + ' 段 + 围栏 ' + fenceN +
          ' 段 + 小树 ' + (treeN + scat.length) + ' 棵');
      }

      /* 自然风草地植被：草丛 / 野花 / 灌木 大面积散布；全部 InstancedMesh，每个模型 1~2 个 draw call */
      const NATURE_VEG = [
        /* ground cover stays close to the canvas */
        { model: 'grass', count: 150, sMin: 0.9, sMax: 1.9, seed: 1.1, rMin: 3.5, rMax: 11.0 },
        { model: 'grass_large', count: 100, sMin: 0.8, sMax: 1.6, seed: 2.7, rMin: 3.5, rMax: 12.0 },
        { model: 'flower_redA', count: 70, sMin: 0.8, sMax: 1.7, seed: 4.3, rMin: 3.5, rMax: 10.5 },
        { model: 'flower_purpleA', count: 60, sMin: 0.8, sMax: 1.7, seed: 5.9, rMin: 3.5, rMax: 10.5 },
        { model: 'plant_bush', count: 45, sMin: 0.9, sMax: 1.7, seed: 7.1, rMin: 4.5, rMax: 13.0 },
        /* --- lawn enrichment: the Kenney grass models that were going unused --- */
        {
          model: 'grass_leafs', count: 180, sMin: 0.70, sMax: 1.50, seed: 13.1,
          rMin: 3.2, rMax: 11.5, layout: 'forest', patchR: 1.9, perGrove: 9
        },
        {
          model: 'grass_leafsLarge', count: 120, sMin: 0.70, sMax: 1.40, seed: 15.7,
          rMin: 3.4, rMax: 12.5, layout: 'forest', patchR: 2.2, perGrove: 9
        },
        {
          model: 'plant_flatShort', count: 140, sMin: 0.80, sMax: 1.60, seed: 17.3,
          rMin: 3.2, rMax: 11.0, layout: 'forest', patchR: 2.0, perGrove: 10
        },
        {
          model: 'plant_flatTall', count: 100, sMin: 0.80, sMax: 1.50, seed: 19.1,
          rMin: 4.0, rMax: 12.0, layout: 'forest', patchR: 2.4, perGrove: 10
        },
        {
          model: 'mushroom_redGroup', count: 22, sMin: 0.60, sMax: 1.00, seed: 21.3,
          rMin: 4.5, rMax: 11.5, layout: 'forest', patchR: 1.2, perGrove: 4
        },
        {
          model: 'mushroom_tanGroup', count: 18, sMin: 0.60, sMax: 0.95, seed: 23.9,
          rMin: 4.8, rMax: 12.0, layout: 'forest', patchR: 1.2, perGrove: 4
        },
        {
          model: 'flower_redB', count: 46, sMin: 0.75, sMax: 1.50, seed: 25.1,
          rMin: 3.4, rMax: 10.5, layout: 'forest', patchR: 1.6, perGrove: 7
        },
        {
          model: 'flower_yellowB', count: 40, sMin: 0.75, sMax: 1.45, seed: 27.7,
          rMin: 3.6, rMax: 10.5, layout: 'forest', patchR: 1.6, perGrove: 7
        },
        /* extra trees: pushed out to a far belt so they frame the view instead of；crowding the canvas */
        { model: 'tree_default', count: 42, sMin: 1.10, sMax: 1.95, seed: 8.3, rMin: 9.0, rMax: 30.0, layout: 'forest' },
        { model: 'tree_pineTallA', count: 30, sMin: 1.15, sMax: 2.05, seed: 9.7, rMin: 12.0, rMax: 34.0, layout: 'forest' },
        { model: 'tree_oak', count: 36, sMin: 1.10, sMax: 1.90, seed: 11.3, rMin: 10.0, rMax: 32.0, layout: 'forest' },
      ];

      function natureVegetation(loader) {
        const Y = new THREE.Vector3(0, 1, 0);
        /* suburban villages sit at r 13..34 -- keep vegetation out of their footprint */
        const inVillageZone = (x, z) => {
          for (let vi = 0; vi < VILLAGES.length; vi++) {
            const V = VILLAGES[vi];
            const vx = V.R * Math.sin(V.a), vz = V.R * Math.cos(V.a);
            if (Math.sqrt((x - vx) * (x - vx) + (z - vz) * (z - vz)) < 12.75) return true;
          }
          return false;
        };
        /* Natural forest layout；A handful of irregular groves with clearings between them, plus a few */
        const makeForestPoints = (count, seed, rMin, rMax, patchR, perGrove) => {
          const pts = [];
          const groves = Math.max(3, Math.round(count / (perGrove || 11)));
          const gcs = [];
          let totalW = 0;
          for (let g = 0; g < groves; g++) {
            const ga = h1(g * 7.13 + seed) * Math.PI * 2;
            /* stagger the groves from near to far so the forest has depth */
            const gT = Math.min(1, ((g + 0.5) / groves) * (0.55 + h1(g * 3.71 + seed * 1.7) * 0.85));
            const gr = rMin + gT * (rMax - rMin);
            const w = 0.55 + h1(g * 9.31 + seed) * 0.95;
            totalW += w;
            gcs.push({
              x: Math.cos(ga) * gr, z: Math.sin(ga) * gr,
              r: patchR ? (patchR * (0.55 + h1(g * 5.17 + seed) * 0.95))
                : (3.0 + h1(g * 5.17 + seed) * 5.5),
              w: w,
            });
          }
          for (let g = 0; g < groves && pts.length < count; g++) {
            const G = gcs[g];
            const take = (g === groves - 1)
              ? (count - pts.length)
              : Math.min(count - pts.length, Math.round(count * (G.w / totalW)));
            for (let t = 0; t < take && pts.length < count; t++) {
              const ang = h1((g * 31 + t) * 1.91 + seed) * Math.PI * 2;
              const u = 0.0001 + h1((g * 17 + t) * 2.77 + seed);
              const rad = Math.sqrt(-2 * Math.log(u)) * G.r * 0.42;
              let x = G.x + Math.cos(ang) * rad;
              let z = G.z + Math.sin(ang) * rad;
              const rr0 = Math.sqrt(x * x + z * z);
              if (rr0 < rMin) {
                const k2 = rMin / Math.max(0.001, rr0);
                x *= k2; z *= k2;
              }
              for (let tr = 0; tr < 8 && inVillageZone(x, z); tr++) {
                const aa = Math.atan2(z, x) + (tr + 1) * 1.2566;
                const r2 = Math.sqrt(x * x + z * z);
                x = Math.cos(aa) * r2; z = Math.sin(aa) * r2;
              }
              pts.push({ x: x, z: z });
            }
          }
          return pts;
        };

        /* Grass bands covering the whole background；Three extra rings of grass, each with a larger scale */
        const GRASS_BANDS = [
          { rMin: 14.5, rMax: 26.0, sc: 1.45, n: 1.10, seed: 31.1 },   /* 起点避开近景草丛 */
          { rMin: 26.0, rMax: 50.0, sc: 2.20, n: 0.90, seed: 37.7 },
          { rMin: 50.0, rMax: GRASS_FAR, sc: 3.30, n: 0.75, seed: 43.3 },
        ];
        const GRASS_SPREAD = [
          ['grass_leafs', 92, 1.9],
          ['plant_flatShort', 74, 2.0],
          /* 远景补充：草叶更大一档，远看才有"草地"的体量感 */
          ['grass_large', 58, 2.3],
        ];
        const BAND_VEG = [];
        for (const B of GRASS_BANDS) {
          for (const G of GRASS_SPREAD) {
            BAND_VEG.push({
              model: G[0],
              /* 注意：这里【不】乘 GRASS_DENS —— 下面的统一循环会乘一次，两边都乘会让远景草丛的量变成 grassd 的平方 */
              count: Math.max(10, Math.round(G[1] * B.n)),
              sMin: 0.70 * B.sc, sMax: 1.50 * B.sc,
              seed: B.seed + G[1] * 0.37,
              rMin: B.rMin, rMax: B.rMax,
              layout: 'forest',
              patchR: G[2] * B.sc,
              perGrove: 9,
            });
          }
        }

        const ALL_VEG = NATURE_VEG.concat(BAND_VEG);
        GRASS_STAT.near = 0;
        GRASS_STAT.bands = 0;
        for (let vi = 0; vi < ALL_VEG.length; vi++) {
          const it = ALL_VEG[vi];
          const fromBand = vi >= NATURE_VEG.length;
          /* 只有草丛受 ?grassd 影响；树 / 蘑菇 / 花保持原数量 */
          const isGrassItem = /^(grass|plant_flat)/.test(it.model);
          const cnt = isGrassItem ? Math.max(10, Math.round(it.count * GRASS_DENS)) : it.count;
          if (isGrassItem) GRASS_STAT[fromBand ? 'bands' : 'near'] += cnt;
          const rMin = (it.rMin !== undefined) ? it.rMin : 3.5;
          const rMax = (it.rMax !== undefined) ? it.rMax : 14.0;
          const grove = (it.layout === 'forest')
            ? makeForestPoints(cnt, it.seed, rMin, rMax, it.patchR, it.perGrove) : null;
          instanceModel(loader, KN_NAT + it.model + '.glb', cnt,
            (k) => {
              let ax, az;
              if (grove) {
                ax = grove[k].x; az = grove[k].z;
              } else {
                const a = h1(k * 1.7 + it.seed) * Math.PI * 2;
                const r = rMin + Math.sqrt(h1(k * 2.3 + it.seed)) * (rMax - rMin);
                ax = Math.cos(a) * r; az = Math.sin(a) * r;
                for (let tr = 0; tr < 8 && inVillageZone(ax, az); tr++) {
                  const aa = a + (tr + 1) * 1.2566;
                  ax = Math.cos(aa) * r; az = Math.sin(aa) * r;
                }
              }
              const sc = it.sMin + h1(k * 3.1 + it.seed) * (it.sMax - it.sMin);
              const pos = new THREE.Vector3(ax, 0.006, az);
              const q = new THREE.Quaternion().setFromAxisAngle(
                Y, h1(k * 4.7 + it.seed) * Math.PI * 2);
              return new THREE.Matrix4().compose(pos, q, new THREE.Vector3(sc, sc, sc));
            },
            natureBgGroup, {
              receiveShadow: false, swing: true,
              /* 旱化间苗比例：草丛削得最多，树次之，花少量 */
              shed: /^tree/.test(it.model) ? 0.45
                : (/^grass|^plant_flat/.test(it.model) ? 0.62
                  : (/^flower/.test(it.model) ? 0.55 : 0)),
              pine: /pine|cone/i.test(it.model),
              shedSeed: it.seed || 0,
            }
          );
        }
      }

      /* Nature mode: layered mountain-ridge silhouettes；Each layer is a vertical band wrapped around */
      function buildNatureRidge() {
        const layers = [
          { r: 100, hA: 5.5, hB: 11.0, seg: 168, col: 0x46514D, seed: 2.1 },
          { r: 175, hA: 12.0, hB: 20.0, seg: 192, col: 0x7C8784, seed: 5.3 },
        ];
        for (const L of layers) {
          const seg = L.seg;
          const verts = [];
          const idx = [];
          const p1 = L.seed, p2 = L.seed * 1.7 + 2.1, p3 = L.seed * 2.3 + 4.7;
          for (let i = 0; i <= seg; i++) {
            const a = (i / seg) * Math.PI * 2;
            const x = Math.cos(a) * L.r, z = Math.sin(a) * L.r;
            /* smooth ridge: three sine octaves keep it natural and seamless at 2pi */
            const n = 0.50
              + 0.22 * Math.sin(a * 5 + p1)
              + 0.16 * Math.sin(a * 11 + p2)
              + 0.10 * Math.sin(a * 23 + p3);
            const top = L.hA + Math.max(0, Math.min(1, n)) * (L.hB - L.hA);
            verts.push(x, -12, z, x, top, z);   /* bottom dropped below the horizon */
            if (i < seg) {
              const b = i * 2;
              idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
            }
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
          geo.setIndex(idx);
          geo.computeVertexNormals();
          const mat = new THREE.MeshBasicMaterial({
            color: L.col, side: THREE.DoubleSide, fog: true,
          });
          const m = new THREE.Mesh(geo, mat);
          m.frustumCulled = false;
          m.renderOrder = -2;
          natureBgGroup.add(m);
        }
        console.info('[nature] ridge layers: ' + layers.length);
      }

      /* Volumetric light shafts；Additive billboards standing behind the near ridge, clustered around */
      const GODRAY_N = 9;
      let godRayGroup = null, godRayK = 0;

      function makeRayTexture() {
        const W = 64, Hh = 256;
        const c = document.createElement('canvas');
        c.width = W; c.height = Hh;
        const g = c.getContext('2d');
        const gx = g.createLinearGradient(0, 0, W, 0);
        gx.addColorStop(0.00, 'rgba(255,255,255,0)');
        gx.addColorStop(0.40, 'rgba(255,255,255,0.50)');
        gx.addColorStop(0.50, 'rgba(255,255,255,0.95)');
        gx.addColorStop(0.60, 'rgba(255,255,255,0.50)');
        gx.addColorStop(1.00, 'rgba(255,255,255,0)');
        g.fillStyle = gx;
        g.fillRect(0, 0, W, Hh);
        /* vertical falloff: bright at the source (top), gone toward the ground */
        g.globalCompositeOperation = 'destination-in';
        const gy = g.createLinearGradient(0, 0, 0, Hh);
        gy.addColorStop(0.00, 'rgba(255,255,255,0.95)');
        gy.addColorStop(0.55, 'rgba(255,255,255,0.42)');
        gy.addColorStop(1.00, 'rgba(255,255,255,0)');
        g.fillStyle = gy;
        g.fillRect(0, 0, W, Hh);
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        return t;
      }

      function buildGodRays() {
        if (godRayGroup) return;
        const tex = makeRayTexture();
        const grp = new THREE.Group();
        const SUN_AZ = Math.atan2(-6.2, 6.6);      /* matches sun.position */
        for (let i = 0; i < GODRAY_N; i++) {
          const t = GODRAY_N > 1 ? (i / (GODRAY_N - 1) - 0.5) : 0;
          const az = SUN_AZ + t * 0.86 + (h1(i * 3.7) - 0.5) * 0.12;
          const rr = 118 + h1(i * 5.1) * 46;
          const w = 7 + h1(i * 7.3) * 8;
          const hgt = 34 + h1(i * 9.1) * 22;
          const mat = new THREE.MeshBasicMaterial({
            map: tex, transparent: true, opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false, depthTest: true,
            side: THREE.DoubleSide, fog: false,
          });
          const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
          m.position.set(Math.cos(az) * rr, hgt * 0.42, Math.sin(az) * rr);
          m.scale.set(w, hgt, 1);
          m.rotation.z = (h1(i * 11.3) - 0.5) * 0.30;
          m.frustumCulled = false;
          m.renderOrder = -1;
          m.userData.baseOp = Math.min(0.35, (0.090 + h1(i * 13.7) * 0.090) * GODRAY_MUL);
          grp.add(m);
        }
        godRayGroup = grp;
        natureBgGroup.add(grp);
        console.info('[nature] god rays: ' + GODRAY_N);
      }

      function updateGodRays(dt) {
        if (!godRayGroup) return;
        /* strongest in mist, faint when clear, off in a storm */
        let goal;
        if (WX.rain > 0.55) goal = 0;                       /* storm: no shafts */
        else goal = 0.30 + 0.70 * Math.max(0, Math.min(1, (120 - WX.far) / 40));
        godRayK += (goal - godRayK) * (1 - Math.exp(-dt / 0.9));
        const cx = camera.position.x, cz = camera.position.z;
        const kids = godRayGroup.children;
        for (let i = 0; i < kids.length; i++) {
          const m = kids[i];
          /* billboard around Y only, so the shaft never turns edge-on */
          m.rotation.y = Math.atan2(cx - m.position.x, cz - m.position.z);
          m.material.opacity = m.userData.baseOp * godRayK;
          m.visible = m.material.opacity > 0.004;
        }
      }

      /* Large-scale ground mottling；The ground tile repeats every 5 units: fine up close, but far away */
      function makeGrassPatchTexture() {
        const S = 512;
        const cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        const g = cv.getContext('2d');
        if (!g) return null;
        g.clearRect(0, 0, S, S);
        for (let i = 0; i < 120; i++) {
          const x = Math.random() * S, y = Math.random() * S;
          const r = 14 + Math.random() * 74;
          const dry = Math.random() < 0.52;
          const a = 0.03 + Math.random() * 0.06;
          const grd = g.createRadialGradient(x, y, 0, x, y, r);
          grd.addColorStop(0.0, (dry ? 'rgba(196,186,120,' : 'rgba(74,104,54,') + a + ')');
          grd.addColorStop(1.0, (dry ? 'rgba(196,186,120,0)' : 'rgba(74,104,54,0)'));
          g.fillStyle = grd;
          g.beginPath();
          g.arc(x, y, r, 0, Math.PI * 2);
          g.fill();
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 3);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      }

      function buildGrassOverlay() {
        const tex = makeGrassPatchTexture();
        if (!tex) return;
        const mat = new THREE.MeshStandardMaterial({
          map: tex, transparent: true, depthWrite: false,
          roughness: 1.0, metalness: 0.0,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        });
        const m = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), mat);
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.010;
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 1;
        natureBgGroup.add(m);
        console.info('[nature] grass ground overlay');
      }

      /* 雪地覆盖层；冬季只把草材质 color 提亮是不够的 —— 那只是"变亮的绿"。 */
      let snowGround = null;

      function makeSnowGroundTexture() {
        const S = 512;
        const cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        const g = cv.getContext('2d');
        if (!g) return null;
        /* 底：近白雪，略偏冷。 */
        g.fillStyle = '#DEE8F5';
        g.fillRect(0, 0, S, S);
        /* 柔和的雪堆阴影（淡蓝），九宫格重复保证无缝 */
        for (let i = 0; i < 130; i++) {
          const x = Math.random() * S, y = Math.random() * S;
          const r = 18 + Math.random() * 90;
          /* 透明度略提：雪地要有起伏，不能是平白一片 */
          const a = 0.07 + Math.random() * 0.13;
          const cold = Math.random() < 0.62;
          const col = cold ? '186,202,224' : '255,255,255';
          const grd = g.createRadialGradient(x, y, 0, x, y, r);
          grd.addColorStop(0.0, 'rgba(' + col + ',' + a + ')');
          grd.addColorStop(1.0, 'rgba(' + col + ',0)');
          g.fillStyle = grd;
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              g.beginPath();
              g.arc(x + ox * S, y + oy * S, r, 0, Math.PI * 2);
              g.fill();
            }
          }
        }
        /* 细雪粒 / 反光点 */
        for (let i = 0; i < 1400; i++) {
          const x = Math.random() * S, y = Math.random() * S;
          g.fillStyle = (Math.random() < 0.55)
            ? 'rgba(255,255,255,0.75)'
            : 'rgba(186,204,224,0.35)';
          g.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 2);
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(3, 3);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      }

      function buildSnowGroundOverlay() {
        if (snowGround) return;
        const tex = makeSnowGroundTexture();
        if (!tex) return;
        /* 中间挖掉一块略大于画布框的方洞：雪铺满大地，但绘制区保持干净。 */
        const HALF = 120;
        const hole = CANVAS_FRAME * 0.5 + 0.12;
        const shape = new THREE.Shape();
        shape.moveTo(-HALF, -HALF);
        shape.lineTo(HALF, -HALF);
        shape.lineTo(HALF, HALF);
        shape.lineTo(-HALF, HALF);
        shape.lineTo(-HALF, -HALF);
        const hpath = new THREE.Path();
        hpath.moveTo(-hole, -hole);
        hpath.lineTo(-hole, hole);
        hpath.lineTo(hole, hole);
        hpath.lineTo(hole, -hole);
        hpath.lineTo(-hole, -hole);
        shape.holes.push(hpath);
        const geo = new THREE.ShapeGeometry(shape);
        tex.repeat.set(3 / 240, 3 / 240);
        const mat = new THREE.MeshStandardMaterial({
          map: tex, transparent: true, opacity: 0, depthWrite: false,
          roughness: 1.0, metalness: 0.0,
          polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
        });
        /* 亮度微调：乘在贴图上（默认 1.0 等于不改） */
        if (mat.color && mat.color.setScalar) mat.color.setScalar(SNOW_BRIGHT);
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.016;
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 2;
        m.visible = false;
        snowGround = m;
        natureBgGroup.add(m);
        console.info('[nature] snow ground overlay');
      }

      function buildNatureBackdrop(loader) {
        /* 森林带三圈：近 / 中 / 远，越远越高越暗（靠雾做大气透视） */
        /* 树木比例整体放大 30%（1.15→1.50 起），密度提升约 55% */
        natureTreeRing(loader, NATURE_BG_TREES.near, 72, 40.0, 52.0, 1.50, 2.00, 0.0);
        natureTreeRing(loader, NATURE_BG_TREES.mid, 94, 56.0, 70.0, 1.90, 2.50, 2.3);
        natureTreeRing(loader, NATURE_BG_TREES.far, 116, 76.0, 96.0, 2.60, 3.40, 4.7);

        /* 山峰两圈：内圈深、外圈浅 */
        /* 水墨远山：三层，由近及远逐渐变淡、变灰（近深远浅才有空气感） */
        natureMountainRing(18, 105, 140, 8.0, 15.0, 1.1, 0x6C6B62);
        natureMountainRing(22, 150, 195, 14.0, 26.0, 3.9, 0x928E84);
        natureMountainRing(26, 205, 265, 18.0, 34.0, 5.7, 0xB0ABA0);

        /* layered ridge silhouettes + volumetric shafts */
        buildNatureRidge();
        buildGodRays();
        buildGrassOverlay();
        buildSnowGroundOverlay();

        /* 近景点缀：石头 + 草丛 */
        const deco = ['rock_smallA', 'rock_smallFlatA', 'plant_bush', 'grass', 'grass_large'];
        Promise.all(deco.map(n =>
          loader.loadAsync(KN_NAT + n + '.glb')
            .then(g => ({ n, scene: g.scene }))
            .catch(() => null)
        )).then(list => {
          const pool = list.filter(Boolean);
          if (!pool.length) return;
          let cnt = 0;
          for (let i = 0; i < 26; i++) {
            const src = pool[Math.floor(h1(i * 2.9) * pool.length) % pool.length];
            const a = h1(i * 3.7) * Math.PI * 2;
            const r = 2.6 + h1(i * 4.3) * 3.6;          // 环绕中央 2.6–6.2
            const m = src.scene.clone();
            m.position.set(Math.cos(a) * r, 0.008, Math.sin(a) * r);
            m.rotation.y = h1(i * 5.1) * Math.PI * 2;
            m.scale.setScalar(0.85 + h1(i * 6.3) * 0.5);
            m.traverse(o => {
              if (o.isMesh) {
                o.castShadow = false;
                o.receiveShadow = true;
                if (o.material) {
                  o.material.envMapIntensity = 0;
                  /* 这条路径独立加载 GLB，材质是全新实例，必须单独改色，否则这 26 个近景草丛/灌木会保留 Kenney 的青绿原色 */
                  vegRecolor(o.material);
                  if (o.material.metalness !== undefined && o.material.metalness > 0.5) {
                    o.material.metalness = 0.0;
                    o.material.roughness = 1.0;
                  }
                }
              }
            });
            natureBgGroup.add(m);
            cnt++;
          }
          console.info('[自然背景] 森林 72+94+116 棵 + 远山 18+22+26 座 + 点缀 ' + cnt + ' 件');
        });

        natureBgGroup.visible = (mode === 'nature');
      }

      function rebuildNaturePens() {
        const bH = easeBar(buildT, 0.10, 0.52);
        const k0 = avgScale();

        const N = (audioLive() && TONE.ready) ? targetDrawCount('nature') : 0;

        const L = DRAW_LAYERS;
        /* 同城市风：尺寸连续，避免整档跳变 */
        const kQ = k0;
        const kPos = Math.round((0.80 + 0.30 * k0) * L) / L;
        const denom = Math.max(1, NATURE_PEN_SLOTS.length - 1);

        /* 同城市风：连续，不量化 */
        const qH = 0.72 + 0.50 * AVG.pitch;

        for (let i = 0; i < NATURE_PENS.length; i++) {
          const p = NATURE_PENS[i];
          if (!p) continue;
          const sl = p.slot;

          const t0 = 0.06 + i * (0.52 / denom);
          const want = (i < N && buildT >= t0) ? 1 : 0;

          /* ---- 先算整栋目标尺寸 ---- */
          const houseMul = (sl.kind === 'house') ? NATURE_HOUSE_SCALE : 1;
          const h0 = sl.base * houseMul * sl.s * kQ * qH * (0.35 + 0.65 * bH);
          const sy0 = Math.max(0.001, h0 / p.rawH);
          const halfW = (p.rawW || 1) * sy0 * 0.5;

          const fit = fitToCanvas(sl.x * kPos, sl.z * kPos, halfW, NATURE_CELL_HALF);
          const syT = Math.max(0.001, sy0 * fit.vBoost);
          const sxzT = Math.max(0.001, sy0 * fit.hFactor);
          /* 尺寸渐变兜底，同城市风 */
          smoothPenScale(p, sxzT, syT, drawDt);
          const sy = p.syCur;
          const sxz = p.sxzCur;
          const topY = p.rawH * sy;

          /* ---- 层数 = 整栋高度 / 每层阈值 ---- */
          /* 层数取整到最近，再把整栋高度等分 —— 避免顶层比其它层薄 */
          const nLay = Math.max(1, Math.min(LAYER_MAX, Math.round(topY / LAYER_H)));
          const thick = topY / nLay;                        // 实际每层厚度（≈ LAYER_H）
          const rate = Math.min(1, drawDt / (LAYER_SEC * nLay));
          p.build = Math.max(0, Math.min(1, p.build + (want ? rate : -rate)));

          const layers = Math.floor(p.build * nLay + 1e-6);
          p.wrap.visible = layers > 0;
          if (!p.wrap.visible) { p.clipPlane.constant = -1; continue; }

          p.wrap.position.set(fit.x, 0, fit.z);
          p.wrap.scale.set(sxz, sy, sxz);

          /* 针叶树 pen：旱化时与背景树同一规则清除（arid > 0.2 或 dryveg > 0.8 全清） */
          if (p.pine && pineCutValue(BIO.arid, DRY_VEG) > p.pineThr) {
            p.wrap.visible = false;
            p.clipPlane.constant = -1;
            continue;
          }

          /* 自然风：树冠随音乐情绪变色（树干/房屋保持自然本色），再叠一层极轻的自发光做"呼吸"。 */
          if (p.mats) {
            const ec = emotionColor();
            const glowK = MOOD_GLOW * 0.7 * (0.015 + 0.05 * AVG.loud);
            const isTree = !!(sl && sl.kind === 'tree');
            const uL = isTree ? Math.abs(emotionU()) : 0;
            const leafCol = isTree ? leafEmotionColor() : null;
            /* 情绪越极端，树冠越明显地偏向秋色 / 青绿；中性时几乎接近本色 */
            const leafMix = isTree
              ? Math.max(0, Math.min(0.75, LEAF_BLEND * (0.30 + 0.50 * uL)))
              : 0;
            for (const mm of p.mats) {
              const nm = mm.name || '';
              /* 树冠 = leafsGreen / leafsDark / leafsFall；树干是 woodBark，不动 */
              const isCrown = isTree && /^leaf/i.test(nm);
              if (isCrown) {
                if (!mm.__penBase && mm.color && mm.color.clone) mm.__penBase = mm.color.clone();
                if (mm.__penBase) {
                  mm.color.copy(mm.__penBase).lerp(leafCol, leafMix);
                  /* 旱化：与背景树同步转枯黄（顺序在雪白之前） */
                  const dryP = Math.min(1, (BIO.arid || 0) * DRY_K * DRY_VEG);
                  if (dryP > 0.005) mm.color.lerp(DRY_COLOR, dryP);
                  /* 冬季：树冠再向雪白压一层（对应"树冠发白"） */
                  if (SEASON.winter > 0.005) {
                    mm.color.lerp(SNOW_WHITE, Math.min(0.85, SEASON.winter * 0.80));
                  }
                }
              } else if (PEN_COLOR_MODE === 'unified' && mm.color) {
                mm.color.copy(ec);
              }
              if (mm.map && mm.emissiveMap !== mm.map) {
                mm.emissiveMap = mm.map;
                mm.needsUpdate = true;
              }
              if (mm.emissive) mm.emissive.copy(ec);
              if (mm.emissiveIntensity !== undefined) {
                /* 树冠不做均匀自发光，否则又会糊成一块塑料 */
                mm.emissiveIntensity = isCrown ? 0 : glowK;
              }
            }
          }

          p.clipPlane.constant = layers * thick + 0.002;

          p.wrap.rotation.y = i * 0.9;
        }
      }

      /* 工业区设施：烟囱 / 储罐 / 集装箱 / 风车；放在工业厂房旁边（不是每个厂房都放，约一半） */
      const IND_PROPS = [
        ['chimney-large', 0.62], ['chimney-medium', 0.55], ['chimney-basic', 0.60], ['chimney-small', 0.66],
        ['detail-tank-large', 0.55], ['detail-tank', 0.60], ['water-tower', 0.62],
        ['shipping-container-a', 0.60], ['shipping-container-b', 0.60], ['shipping-container-c', 0.60],
        ['windmill', 0.60], ['windmill-low', 0.60],
      ];

      function buildIndustrialProps(loader, spots) {
        if (!spots.length) return;
        let cnt = 0;
        for (const sp of spots) {
          const pick = IND_PROPS[Math.floor(h1(sp.i * 5.1) * IND_PROPS.length) % IND_PROPS.length];
          const a = h1(sp.i * 7.9) * Math.PI * 2;
          const rr = (0.20 + h1(sp.i * 9.1) * 0.26) * GS;
          const px = sp.x + Math.cos(a) * rr;
          const pz = sp.z + Math.sin(a) * rr;
          const sc = pick[1] * (0.85 + h1(sp.i * 11.3) * 0.35);
          loader.loadAsync(KN_IND + pick[0] + '.glb').then(g => {
            const m = g.scene;
            m.position.set(px, 0, pz);
            m.rotation.y = h1(sp.i * 13.7) * Math.PI * 2;
            m.scale.setScalar(sc);
            m.traverse(o => {
              if (o.isMesh) {
                o.castShadow = false;
                o.receiveShadow = true;
              }
            });
            unifyTree(m, 'ind');          /* 材质共享 */
            cityGroup.add(m);
          }).catch(() => { });
          cnt++;
        }
        console.info('[工业设施] ' + cnt + ' 个（烟囱/储罐/集装箱/风车）');
      }

      /* 共享材质：同一个 Kenney 包里「渲染参数相同」的材质只保留一份
         原来每栋楼都是 GLTFLoader 独立加载 -> 每栋都有自己的材质，
         而且 colormap.png 也会被重复解码一份（512x512x4 ≈ 1MB/份），
         154 栋 ≈ 190 份材质 + 190 份贴图 ≈ 近 200MB 显存浪费。
         合并后：每包 1~2 份材质 + 1 份贴图。
         注意：背景建筑的模型 / 位置 / 分区完全不变，只换材质引用。 */
      const SHARED_MAT = new Map();

      function matSignature(pack, m) {
        return pack + '|' + (m.name || '') + '|' + (m.side | 0) + '|' +
          (m.transparent ? 1 : 0) + '|' + (+m.opacity || 1).toFixed(2) + '|' +
          (+m.alphaTest || 0).toFixed(2) + '|' + (m.vertexColors ? 1 : 0) + '|' +
          (m.depthWrite === false ? 0 : 1);
      }

      function unifyMaterial(pack, mat) {
        if (!mat) return mat;
        const key = matSignature(pack, mat);
        const hit = SHARED_MAT.get(key);
        if (hit) return hit;

        /* 首次遇到这个参数组合 -> 收编为共享材质，顺手修正 Kenney 的 metalness=1 问题 */
        mat.envMapIntensity = 0;
        if (mat.metalness !== undefined && mat.metalness > 0.5) {
          mat.metalness = 0.0;
          mat.roughness = 1.0;
        }
        mat.needsUpdate = true;
        SHARED_MAT.set(key, mat);
        return mat;
      }

      function unifyTree(root3d, pack) {
        if (!root3d) return;
        if (!root3d.userData) root3d.userData = {};
        root3d.userData.pack = pack;
        root3d.traverse(o => {
          if (!o.isMesh || !o.material) return;
          if (!o.userData) o.userData = {};
          o.userData.baseMat = o.material;
          o.material = unifyMaterial(pack, o.material);
          o.userData.dayMat = o.material;          /* 白天/共享材质，夜景关闭时还原 */
        });
      }

      /* 鲜明色盘：7 个高饱和色（暖 -> 冷排列）；每绘制一栋新建筑，取色盘一色，并把它辐射给周边背景建筑。 */
      const PAL_N = 7;
      /* palette saturation scale: 1.0 = original, smaller = softer. */
      const PAL_SAT = 0.70;

      const PAL_WARM = [
        [1.50, 0.70, 0.54], [1.52, 0.94, 0.56], [1.42, 1.14, 0.62],
        [1.06, 1.30, 0.68], [0.80, 1.24, 0.94], [0.82, 1.04, 1.30],
        [1.14, 0.76, 1.24],
      ];
      const PAL_COOL = [
        [1.26, 0.84, 0.88], [1.32, 0.96, 0.78], [1.16, 1.12, 0.82],
        [0.78, 1.30, 1.02], [0.66, 1.16, 1.40], [0.74, 0.92, 1.52],
        [0.98, 0.78, 1.44],
      ];

      const PAL_MAT = new Map();
      const PAL_MESH = new Set();   /* per-mesh palette materials (smooth fade) */
      const PAL_RGB = [];
      for (let k = 0; k < PAL_N; k++) PAL_RGB.push([1, 1, 1]);

      function paletteMaterial(pack, baseMat, k) {
        const key = pack + '|' + matSignature(pack, baseMat) + '|' + k;
        const hit = PAL_MAT.get(key);
        if (hit) return hit;
        const m = (baseMat && typeof baseMat.clone === 'function') ? baseMat.clone() : baseMat;
        if (!m) return baseMat;
        m.__palK = k;
        if (m.color && m.color.setRGB) m.color.setRGB(PAL_RGB[k][0], PAL_RGB[k][1], PAL_RGB[k][2]);
        m.envMapIntensity = 0;
        m.needsUpdate = true;
        PAL_MAT.set(key, m);
        return m;
      }

      /* Per-mesh palette material: each mesh keeps its own colour so the ripple can */
      function paletteMaterialForMesh(o, pack, k) {
        let m = o.userData.palMat;
        if (!m) {
          const base = o.userData.baseMat;
          m = (base && typeof base.clone === 'function') ? base.clone() : base;
          if (!m) return base;
          m.envMapIntensity = 0;
          m.needsUpdate = true;
          o.userData.palMat = m;
          PAL_MESH.add(m);
          o.material = m;
        }
        m.__palK = k;
        return m;
      }

      function updatePalette(src, dt) {
        const t = src || { bright: 0.5, tonal: 0.5, weight: 0.5 };
        let warm = 0.55 * t.weight + 0.45 * (1 - t.bright);
        warm = warm < 0 ? 0 : (warm > 1 ? 1 : warm);
        const satMul = 1.0 + 0.85 * (1 - t.tonal);
        for (let k = 0; k < PAL_N; k++) {
          const w = PAL_WARM[k], c = PAL_COOL[k];
          for (let ch = 0; ch < 3; ch++) {
            const v = c[ch] + (w[ch] - c[ch]) * warm;
            PAL_RGB[k][ch] = 1 + (v - 1) * satMul * PAL_SAT;
          }
        }
        /* smooth fade toward the target slot colour (~0.3s time constant) */
        const kmix = 1 - Math.exp(-(dt || 0.016) * 9.0);
        for (const m of PAL_MESH) {
          const cc = PAL_RGB[m.__palK];
          if (!cc || !m.color) continue;
          m.color.r += (cc[0] - m.color.r) * kmix;
          m.color.g += (cc[1] - m.color.g) * kmix;
          m.color.b += (cc[2] - m.color.b) * kmix;
        }
      }
      updatePalette(null);

      const RIPPLE_R = 12.0;    /* 基础辐射半径（约 3.75 个街区） */
      const RIPPLE_SEC = 1.10;    /* 从 0 扩到最大半径所需时间 */

      /* 活跃的颜色波：{ x, z, k, r, max } */
      const RIPPLES = [];

      /* 把环带 [r0, r1] 内的背景建筑染成第 k 色（每帧只处理新扫到的一圈） */
      function rippleRing(px, pz, k, r0, r1) {
        if (NIGHT.t > 0.2) return 0;      /* 夜景模式由霓虹接管材质 */
        const kids = cityGroup.children;
        if (!kids.length) return 0;
        const a0 = r0 * r0, a1 = r1 * r1;
        let n = 0;
        for (const g of kids) {
          if (!g || g === cityNightGroup || !g.position) continue;
          const dx = g.position.x - px, dz = g.position.z - pz;
          const d2 = dx * dx + dz * dz;
          if (d2 < a0 || d2 > a1) continue;
          const pack = (g.userData && g.userData.pack) || 'com';
          g.traverse(o => {
            if (o.isMesh && o.userData && o.userData.baseMat) {
              paletteMaterialForMesh(o, pack, k);   /* 只设目标色，颜色逐帧渐变 */
              n++;
            }
          });
        }
        return n;
      }

      /* 每帧推进所有颜色波 */
      function updateRipples(dt) {
        if (!RIPPLES.length) return;
        const speedMul = 0.80 + 0.60 * AVG.loud;      /* 响度越大扩得越快 */
        for (let i = RIPPLES.length - 1; i >= 0; i--) {
          const rp = RIPPLES[i];
          const r0 = rp.r;
          rp.r += (rp.max / RIPPLE_SEC) * speedMul * dt;
          const r1 = rp.r < rp.max ? rp.r : rp.max;
          if (r1 > r0) rippleRing(rp.x, rp.z, rp.k, r0, r1);
          if (rp.r >= rp.max) RIPPLES.splice(i, 1);
        }
      }

      /* 立即按最大半径染一圈（备用） */
      function rippleBackground(px, pz, k) {
        return rippleRing(px, pz, k, 0, RIPPLE_R);
      }

      function buildCity() {
        if (cityReady) return;
        cityReady = true;
        const loader = new GLTFLoader();

        /* ---------- 1. 分区街区 ---------- */
        let idx = 0;
        const parkCells = [];
        const indSpots = [];
        const zc = { core: 0, commercial: 0, residential: 0, industrial: 0 };

        for (let i = GRID_LO; i <= GRID_HI; i++) {
          for (let j = GRID_LO; j <= GRID_HI; j++) {
            const cx = (i + 0.5) * GS;
            const cz = (j + 0.5) * GS;
            if (Math.abs(cx) < GS && Math.abs(cz) < GS) continue;
            if (inViewCorridor(cx, cz)) continue;

            const zone = cityZone(cx, cz);
            const Z = ZONE[zone];

            if (h1(idx * 9.3) > Z.park) {
              parkCells.push({ x: cx, z: cz, i: idx });
              idx++;
              continue;
            }

            const pool = Z.base === 'com' ? POOL_COM : (Z.base === 'ind' ? POOL_IND : SUBURB_HOUSES);
            const basePath = Z.base === 'com' ? KN_COM : (Z.base === 'ind' ? KN_IND : KN_SUB);
            const perCell = Z.perCell;

            for (let n = 0; n < perCell; n++) {
              let ox = 0, oz = 0;
              if (perCell > 1) {
                const along = h1(idx * 13.7 + n * 7.1) > 0.5;
                const sgn = h1(idx * 17.3 + n * 5.9) > 0.5 ? 1 : -1;
                const off = 0.235 * GS;
                if (along) ox = sgn * off; else oz = sgn * off;
              }
              const bx = cx + ox, bz = cz + oz;

              const name = pool[Math.floor(h1(idx * 7.7 + n * 3.3) * pool.length) % pool.length];
              const rot = (h1(idx * 2.3 + n * 1.9) > 0.5 ? 0 : Math.PI / 2)
                + (h1(idx * 5.9 + n * 1.1) - 0.5) * 0.14;
              const sc = Z.sc[0] + h1(idx * 4.4 + n * 2.7) * (Z.sc[1] - Z.sc[0]);

              /* conservative footprint recorded synchronously so the street trees */
              CITY_BLOCKS.push({ x: bx, z: bz, hx: 0.62 * sc, hz: 0.62 * sc });

              loader.loadAsync(basePath + name + '.glb').then(g => {
                const m = g.scene;
                m.position.set(bx, 0, bz);
                m.rotation.y = rot;
                m.scale.setScalar(sc);
                m.traverse(o => {
                  if (!o.isMesh) return;
                  o.castShadow = false;
                  o.receiveShadow = true;
                });
                unifyTree(m, Z.base);
                m.userData.nightSlot = Math.floor(h1(idx * 31.7 + n * 11.3) * NEON_N);
                cityDayGroup.add(m);
              }).catch(e => console.warn('[建筑] ' + name, e && e.message));

              /* 工业厂房旁边留出设施点位（约一半） */
              if (zone === 'industrial' && h1(idx * 19.3 + n * 3.7) > 0.45) {
                indSpots.push({ x: bx, z: bz, i: idx * 7 + n });
              }
              zc[zone]++;
            }
            idx++;
          }
        }

        /* ---------- 2. 道路网 ---------- */
        const PROTOS = ['road-straight', 'road-crossroad-line', 'road-crossing'];
        const protos = {};
        Promise.all(PROTOS.map(nm =>
          loader.loadAsync(KN_ROAD + nm + '.glb')
            .then(g => { protos[nm] = g.scene; })
            .catch(() => { })
        )).then(() => {
          const straight = protos['road-straight'];
          const cross = protos['road-crossroad-line'];
          const crossing = protos['road-crossing'];
          if (!straight) { console.warn('[道路] 原型加载失败'); return; }

          const prep = (o) => {
            o.traverse(c => {
              if (c.isMesh) {
                c.receiveShadow = true;
                c.castShadow = false;
                if (c.material) c.material.envMapIntensity = 0;
              }
            });
            return o;
          };

          let cnt = 0;
          for (const L of ROAD_LINES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              const t = (k + 0.5) * GS;
              const m1 = prep(straight.clone());
              m1.position.set(L, 0.012, t);
              m1.scale.set(1, 1, GS);
              roadGroup.add(m1); cnt++;
              const m2 = prep(straight.clone());
              m2.position.set(t, 0.012, L);
              m2.scale.set(GS, 1, 1);
              roadGroup.add(m2); cnt++;
            }
          }

          if (cross) {
            for (const X of ROAD_LINES) {
              for (const Z of ROAD_LINES) {
                const m = prep(cross.clone());
                m.position.set(X, 0.013, Z);
                roadGroup.add(m); cnt++;
              }
            }
          }

          if (crossing) {
            const IN = [-GS, GS];
            for (const X of IN) {
              for (const Z of IN) {
                for (const sd of [-1, 1]) {
                  const a = prep(crossing.clone());
                  a.position.set(X, 0.014, Z + sd * 0.80);
                  roadGroup.add(a); cnt++;
                  const b = prep(crossing.clone());
                  b.position.set(X + sd * 0.80, 0.014, Z);
                  b.rotation.y = Math.PI / 2;
                  roadGroup.add(b); cnt++;
                }
              }
            }
          }

          roadGroup.visible = (mode === 'city');
          console.info('[道路] ' + cnt + ' 段 · 道路线 ' + ROAD_LINES.length + ' 条');
        });

        buildSkyline();
        skylineGroup.visible = (mode === 'city');
        buildRoadDetails(loader);
        buildCars(loader);
        /* Street furniture occupies the kerb as well. Register it synchronously (the */
        (function registerRoadFurniture() {
          const R = 0.24;
          for (const L of ROAD_LINES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              const t = (k + 0.5) * GS;
              CITY_BLOCKS.push({ x: L + 0.78, z: t, hx: R, hz: R });   /* street lamp */
              CITY_BLOCKS.push({ x: t, z: L - 0.78, hx: R, hz: R });
            }
          }
          const POLES = [-2 * GS, -3 * GS, -4 * GS, 2 * GS, 3 * GS, 4 * GS];
          for (const L of POLES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              CITY_BLOCKS.push({ x: L + 0.85, z: (k + 0.5) * GS, hx: R, hz: R });
            }
          }
          for (const X of [-GS, GS]) {
            for (const Z of [-GS, GS, -2 * GS, 2 * GS]) {
              CITY_BLOCKS.push({ x: X + 0.62, z: Z + 0.62, hx: R, hz: R }); /* traffic light */
            }
          }
        })();

        buildNature(loader, parkCells);
        buildIndustrialProps(loader, indSpots);

        console.info('[城市] ' + idx + ' 街区 · 核心 ' + zc.core + ' / 商业 ' + zc.commercial +
          ' / 住宅 ' + zc.residential + ' / 工业 ' + zc.industrial);
        setTimeout(() => {
          console.info('[材质] 共享后 ' + SHARED_MAT.size + ' 份材质（原来每栋一份，约 ' +
            (idx + 29) + ' 份）');
        }, 800);
      }


      const _m4 = new THREE.Matrix4();
      const _q = new THREE.Quaternion();
      const _s = new THREE.Vector3();
      const _p = new THREE.Vector3();

      function setInstance(mesh, idx, x, y, z, sx, sy, sz) {
        _p.set(x, y, z);
        _s.set(sx, sy, sz);
        _m4.compose(_p, _q, _s);
        mesh.setMatrixAt(idx, _m4);
      }

      function rebuildBuilding() {
        if (mode === 'city') {
          buildPens();                       // 基调变了就换一套原型
          rebuildPens();
        } else if (mode === 'nature') {
          rebuildNaturePens();
        }
        applyCityTone();          // 基调落定时的一次性上色（无音频时生效）
        updateLiveTone(drawDt);   // 有音频时每帧实时上色（覆盖上面）
        updateRipples(drawDt);
        updateNight(drawDt);
        applyEnvTone();
        applyGroundDrive(drawDt);      // 地面：情绪色偏 + 亮度呼吸 + 夜景网格
        updateNatureWeather(drawDt);   // 自然风：基调驱动天气/环境
        /* 曝光 = 基准 * 音频微调（0.94~1.06）。
           夜景要把这层音频微调淡出：它是全画面乘性亮度，
           在霓虹为主的暗场里会被读成"整块画面随音乐忽明忽暗"，
           而不是"灯牌在跳"。用 NIGHT.t 做平滑过渡，不会硬切。 */
        const expMulRaw = 0.94 + 0.12 * Math.max(0, Math.min(1, (P.expo - 0.78) / 0.35));
        const expMul = expMulRaw + (1 - expMulRaw) * NIGHT.t;
        renderer.toneMappingExposure = exposureBase * expMul;
      }

      /* 10. 交互 */
      const pointers = new Map();
      const pinch = { d: 0, dist: 0 };
      let panMode = false;

      /* 禁用右键菜单，右键拖动用来平移 */
      cvs.addEventListener('contextmenu', e => e.preventDefault());

      /* 平移：把屏幕位移换算成地面上的目标点位移 */
      function panTarget(dx, dy, k) {
        const ct = Math.cos(cam.theta), st = Math.sin(cam.theta);
        cam.target[0] += (-dx * ct - dy * st) * k;
        cam.target[2] += (dx * st - dy * ct) * k;
      }

      cvs.addEventListener('pointerdown', e => {
        cancelCamTween();
        cvs.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        panMode = (e.button === 2 || e.button === 1 || e.shiftKey);
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          pinch.d = Math.hypot(a.x - b.x, a.y - b.y);
          pinch.dist = cam.dist;
        }
      });

      cvs.addEventListener('pointermove', e => {
        const p = pointers.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        p.x = e.clientX;
        p.y = e.clientY;
        if (pointers.size === 1) {
          if (panMode) {
            panTarget(dx, dy, cam.dist * 0.0011);
          } else {
            cam.theta -= dx * 0.006;
            cam.phi = Math.min(1.42, Math.max(-0.30, cam.phi + dy * 0.005));
          }
        } else if (pointers.size === 2 && pinch.d > 0) {
          const [a, b] = [...pointers.values()];
          const d = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1);
          cam.dist = Math.min(70, Math.max(3.0, pinch.dist * (pinch.d / d)));
        }
      });

      function endPointer(e) {
        pointers.delete(e.pointerId);
        if (pointers.size === 0) panMode = false;
        if (pointers.size < 2) pinch.d = 0;
      }
      cvs.addEventListener('pointerup', endPointer);
      cvs.addEventListener('pointercancel', endPointer);

      cvs.addEventListener('dblclick', () => { toggleCamFocus(); });

      cvs.addEventListener('wheel', e => {
        e.preventDefault();
        cancelCamTween();
        cam.dist = Math.min(70, Math.max(3.0, cam.dist * (1 + e.deltaY * 0.0012)));
      }, { passive: false });

      /* ---- 键盘微调：WASD 平移 / QE 俯仰 / +- 缩放 / R 复位 ---- */
      window.addEventListener('keydown', e => {
        const k = e.key.toLowerCase();
        const step = cam.dist * 0.05;
        const ct = Math.cos(cam.theta), st = Math.sin(cam.theta);
        /* right = (ct, -st)   fwd = (-st, -ct) */
        const move = (r, f) => {
          cam.target[0] += r * ct - f * st;
          cam.target[2] += -r * st - f * ct;
        };
        let used = true;
        if (k === 'w' || k === 'arrowup') move(0, step);
        else if (k === 's' || k === 'arrowdown') move(0, -step);
        else if (k === 'a' || k === 'arrowleft') move(-step, 0);
        else if (k === 'd' || k === 'arrowright') move(step, 0);
        else if (k === 'q') cam.phi = Math.min(1.42, cam.phi + 0.035);
        else if (k === 'e') cam.phi = Math.max(-0.30, cam.phi - 0.035);
        else if (k === '=' || k === '+') cam.dist = Math.min(70, cam.dist * 1.06);
        else if (k === '-' || k === '_') cam.dist = Math.max(3.0, cam.dist / 1.06);
        /* 视点升降：[/] 或 PageDown/PageUp */
        else if (k === 'f') toggleCamFocus();
        else if (k === '[' || k === 'pagedown') cam.target[1] = Math.max(-1.0, cam.target[1] - step * 0.5);
        else if (k === ']' || k === 'pageup') cam.target[1] = Math.min(14.0, cam.target[1] + step * 0.5);
        else used = false;
        if (used) e.preventDefault();
      });

      /* 11. 尺寸 */
      let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      let adaptive = true;
      let warmup = 40;
      /* 自适应用指数平滑帧时 + 冷却，避免来回抖动（每次 layout 都会重建帧缓冲 → 闪黑） */
      let emaDt = 0.016;
      let lastResizeAt = 0;

      /* 这些必须在 layout() 之前声明：layout() 会读 composer，而 applyQuality() 在模块顶层就会调 layout()。 */
      let ssaoOn = true, composer = null, ssaoPass = null, outputPass = null;

      function layout() {
        const w = cvs.clientWidth || window.innerWidth;
        const h = cvs.clientHeight || window.innerHeight;
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();

        // 反射目标用半分辨率
        if (composer) { composer.setPixelRatio(pixelRatio); composer.setSize(w, h); }

        /* 反射图已随写实模式停用 */
      }

      let _resizeTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(_resizeTimer);
        _resizeTimer = setTimeout(() => { layout(); warmup = 30; }, 90);
      });

      /* 12. 主循环 */
      const elFps = document.getElementById('v-fps');
      const elMs = document.getElementById('v-ms');
      const elRes = document.getElementById('v-res');
      const elOut = document.getElementById('v-out');
      const elScale = document.getElementById('v-scale');
      const elSharp = document.getElementById('v-sharp');
      const elSrc = document.getElementById('v-src');
      const elFeat = document.getElementById('v-feat');
      const elMoodT = document.getElementById('v-mood-t');
      const elMoodBar = document.getElementById('v-mood-bar');

      /* ---- HUD 情绪读数 ----；两轴各 4 格：亮↔暗 / 重↔轻，末尾给强度词。；词条需要连续保持 0.5s 才替换，避免在阈值附近来回抖动刷屏。 */
      let moodWord = '', moodCand = '', moodCandT = 0, moodBarStr = '';

      function moodLabel(bright, weight, loud) {
        const a = bright >= 0.5 ? '明亮' : '幽暗';
        const b = weight >= 0.5 ? '重' : '轻';
        const p = loud >= 0.66 ? '激烈' : (loud >= 0.33 ? '渐强' : '平静');
        return a + ' · ' + b + '「' + p + '」';
      }

      function moodBar(v) {
        const n = Math.max(0, Math.min(4, Math.round(v * 4)));
        let s = '';
        for (let i = 0; i < 4; i++) s += (i < n ? '▰' : '▱');
        return s;
      }

      function updateMoodHud(dt) {
        if (!MOOD_ON) return;
        const word = moodLabel(LIVE_TONE.bright, LIVE_TONE.weight, AVG.loud);
        if (word === moodCand) moodCandT += dt;
        else { moodCand = word; moodCandT = 0; }
        if (moodCandT >= 0.5 && moodCand !== moodWord) {
          moodWord = moodCand;
          if (elMoodT) elMoodT.textContent = moodWord;
        }
        if (elMoodBar) {
          const bar = moodBar(LIVE_TONE.bright) + ' ' + moodBar(LIVE_TONE.weight);
          if (bar !== moodBarStr) {
            moodBarStr = bar;
            elMoodBar.textContent = bar;
            /* 让读数与场景辉光同色 */
            const hs = emotionHS(LIVE_TONE);
            elMoodBar.style.color = 'hsl(' + (hs[0] * 360).toFixed(0) + ' ' +
              (hs[1] * 100).toFixed(0) + '% ' + (hs[2] * 100).toFixed(0) + '%)';
          }
        }
      }

      let last = performance.now();
      let t0 = performance.now();
      let acc = 0, frames = 0, fps = 0, msAvg = 0;

      /* ratio = 渲染倍率（相对 CSS 像素），可以 >1 做超采样 SSAA：1.0 = 原生；2.0 = 每轴 2 倍 = 4 倍像素，边缘最干净但最吃显卡。 */
      const QUALITY = [
        { ratio: 2.5, shadow: 2048, name: '极致' },
        { ratio: 2.0, shadow: 2048, name: '高' },
        { ratio: 1.5, shadow: 1536, name: '中' },
        { ratio: 1.0, shadow: 1024, name: '低' },
        { ratio: 0.75, shadow: 512, name: '省电' },
      ];
      let qIdx = 1;                     /* 默认「高」= 2.0x 超采样 */
      const RES_MAX = 2.5;              /* 渲染倍率硬上限，防显存爆 */

      function applyQuality() {
        const q = QUALITY[qIdx];
        /* ；新版直接按档位，允许 >1 做超采样。 */
        pixelRatio = Math.min(q.ratio, RES_MAX);
        sun.shadow.mapSize.set(q.shadow, q.shadow);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
        layout();
        emaDt = 0.016;                 /* 重置帧时估值，避免刚切档就被砍分辨率 */
        elSharp.textContent = q.name;
      }

      applyQuality();          /* 启动即套用默认画质档位 */

      function drawScene(now) {
        const dtRaw = (now - last) / 1000;
        last = now;
        const dt = Math.min(dtRaw, 0.1);
        const t = (now - t0) / 1000;

        if (fileBuf && fileRun) {
          fileUiAcc += dtRaw;
          if (fileUiAcc > 0.1) { fileUiAcc = 0; updateFileProgress(); }
        }

        /* 音频 → 目标参数 */
        if (srcMode === 'mic' || srcMode === 'file') { readAudio(); mapFeatures(); }
        else { demoAudio(t); }
        updateAvg(dt);                        // 累积平均（驱动整体比例）

        const k = 1 - Math.exp(-dt * 6);
        for (const key in P) P[key] += (P_TARGET[key] - P[key]) * k;

        buildProgress(dtRaw);
        drawDt = Math.min(dtRaw, 0.1);
        updateTone(drawDt);
        buildSmoke();
        updateSmoke(drawDt, t);
        rebuildBuilding();
        updateMoodHud(drawDt);

        updateCamTween(drawDt);

        /* 相机（夜景自动拉远抬高，让光柱进画） */
        const wantNightCam = (nightOn && mode === 'city') ? 1 : 0;
        camNightBoost += (wantNightCam - camNightBoost) * Math.min(1, drawDt * 1.8);
        if (camNightBoost < 0.0005) camNightBoost = 0;
        /* when focusing the drawing area, suppress most of the night pull-back */
        camFocusBlend += ((camFocused ? 1 : 0) - camFocusBlend) * Math.min(1, drawDt * 3.2);
        const nightK = camNightBoost * (1 - 0.85 * camFocusBlend);
        const distMul = 1 + NIGHT_DIST_MUL * nightK;
        const upAdd = NIGHT_TARGET_UP * nightK;
        const pos = camBasis(distMul, upAdd);
        camera.position.set(pos[0], pos[1], pos[2]);
        camera.lookAt(cam.target[0], cam.target[1] + upAdd, cam.target[2]);
        camera.fov = cam.fov * 180 / Math.PI;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);

        /* ---- 镜像 pass：先渲染地面倒影 ---- */
        /* 平面反射已随写实模式移除 */

        /* 太阳跟随目标，保证阴影贴图覆盖 */
        sun.target.position.set(0, 1.0, 0);
        sun.position.set(-6.2, 8.0, 6.6);

        if (ssaoOn && composer) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        /* 开始页背景切换：本帧画面已画完，正好抓帧做交叉淡化 */
        if (snapPending) {
          const nextMode = snapPending;
          snapPending = null;
          commitPreviewSwap(nextMode);
        }

        /* 统计 */
        acc += dtRaw; frames++;
        if (acc > 0.4) {
          fps = Math.round(frames / acc);
          msAvg = (acc / frames) * 1000;
          elFps.textContent = fps;
          elMs.textContent = msAvg.toFixed(1) + ' ms';
          const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
          elRes.textContent = sz.x + '×' + sz.y;
          elOut.textContent = Math.round(cvs.clientWidth) + '×' + Math.round(cvs.clientHeight);
          elScale.textContent = renderer.getPixelRatio().toFixed(2);
          elSrc.textContent = srcMode;
          elFeat.textContent =
            `质心 ${(FEAT.cent * 100) | 0}　响度 ${(FEAT.loud * 100) | 0}　音高 ${(FEAT.pitch * 100) | 0}` +
            `　噪声 ${(FEAT.flat * 100) | 0}　通量 ${(FEAT.flux * 100) | 0}　低频 ${(FEAT.low * 100) | 0}` +
            `　均响度 ${(AVG.loud * 100) | 0}% · 整体 ${avgScale().toFixed(2)}× · 施工 ${(buildT * 100) | 0}% · 分辨率 ${pixelRatio.toFixed(2)}`;
          acc = 0; frames = 0;
        }

        /* 自适应：帧时间掉到 32ms 以下就降像素比，稳定 17ms 以内再升 */
        emaDt = emaDt * 0.90 + Math.min(dtRaw, 0.05) * 0.10;

        if (adaptive) {
          if (warmup > 0) warmup--;
          else {
            const tSec = now / 1000;
            const since = tSec - lastResizeAt;
            const cap = Math.min(QUALITY[qIdx].ratio, RES_MAX);
            const floorPR = Math.min(1.00, cap);   /* 分辨率下限：不低于 1x 原生 */
            if (emaDt > 0.040 && pixelRatio > floorPR + 1e-6 && since > 1.5) {
              pixelRatio = Math.max(floorPR, pixelRatio * 0.90);
              layout(); warmup = 45; lastResizeAt = tSec;
            } else if (emaDt < 0.0200 && pixelRatio < cap - 1e-6 && since > 1.5) {
              pixelRatio = Math.min(cap, pixelRatio * 1.10);
              layout(); warmup = 120; lastResizeAt = tSec;
            }
          }
        }

        requestAnimationFrame(drawScene);
      }

      /* 12.5 模式切换 */
      function applyModeMaterials() {
        /* 城市风：灰色铺装地表；自然风：与草地瓦片完全相同的材质 */
        if (typeof ground !== 'undefined') {
          if (mode === 'city') {
            ground.material = PIX.paving;
          } else {
            ground.material = ensureGrassMat();
          }
        }
      }

      /* 自然风：基调 -> 天气 / 环境；不改任何模型颜色，只改「天空 / 雾 / 光照 / 雨 / 风」。 */
      const WX_CORNERS = {
        /* bright 低，tonal 低 -> 雷雨 */
        storm: { fog: 0x6B7076, near: 16, far: 105, sun: 0.22, hemi: 0.80, fill: 0.22, expo: 0.82, sky: 1.05, rain: 1.00, wind: 0.95, sunCol: 0xA6B2BE },
        /* bright 低，tonal 高 -> 雾 */
        mist: { fog: 0xCFD3D0, near: 14, far: 95, sun: 0.50, hemi: 1.50, fill: 0.42, expo: 0.94, sky: 1.90, rain: 0.00, wind: 0.10, sunCol: 0xE9EEF3 },
        /* bright 高，tonal 低 -> 大风 */
        windy: { fog: 0xBDC6CA, near: 48, far: 265, sun: 0.78, hemi: 1.45, fill: 0.50, expo: 0.93, sky: 2.35, rain: 0.00, wind: 1.00, sunCol: 0xFFF0D8 },
        /* bright 高，tonal 高 -> 晴 */
        clear: { fog: 0xC6C6BC, near: 62, far: 310, sun: 0.90, hemi: 1.50, fill: 0.55, expo: 0.96, sky: 2.60, rain: 0.00, wind: 0.25, sunCol: 0xFFF4E2 },
      };

      /* 当前环境状态（平滑趋近目标） */
      const WX = {
        near: 62, far: 310, sun: 0.90, hemi: 1.50, fill: 0.55,
        expo: 0.96, sky: 2.60, rain: 0, wind: 0.25, wet: 0,
        fogCol: new THREE.Color(0xC6C6BC),
        sunCol: new THREE.Color(0xFFF4E2),
        ready: false,
      };

      function wxClamp(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
      function wxMix(a, b, t) { return a + (b - a) * t; }

      /* 按 TONE 算出目标环境 */
      function natureWeatherTarget() {
        const b = wxClamp(TONE.bright);
        const t = wxClamp(TONE.tonal);
        const heavy = wxClamp(TONE.weight);      /* 重 -> 雾更厚、天更暗 */
        const power = wxClamp(TONE.energy);      /* 能量 -> 雨风更强 */

        const lo = {}, hi = {};
        for (const key in WX_CORNERS.storm) {
          if (key === 'fog' || key === 'sunCol') continue;
          /* bright 低：storm(tonal低) <-> mist(tonal高) */
          lo[key] = wxMix(WX_CORNERS.storm[key], WX_CORNERS.mist[key], t);
          /* bright 高：windy(tonal低) <-> clear(tonal高) */
          hi[key] = wxMix(WX_CORNERS.windy[key], WX_CORNERS.clear[key], t);
        }
        const out = {};
        for (const key in lo) out[key] = wxMix(lo[key], hi[key], b);

        /* 轻重 / 能量修正 */
        out.near *= (1 - 0.45 * heavy);
        out.far *= (1 - 0.35 * heavy);
        out.sun *= (1 - 0.30 * heavy);
        out.hemi *= (1 - 0.15 * heavy);
        out.rain = wxClamp(out.rain * (0.55 + 0.90 * power));
        out.wind = wxClamp(out.wind * (0.70 + 0.60 * power));

        /* 雾色 / 日光色：同样双线性插值 */
        const fcLo = new THREE.Color(WX_CORNERS.storm.fog).lerp(new THREE.Color(WX_CORNERS.mist.fog), t);
        const fcHi = new THREE.Color(WX_CORNERS.windy.fog).lerp(new THREE.Color(WX_CORNERS.clear.fog), t);
        out.fogCol = fcLo.lerp(fcHi, b);

        const scLo = new THREE.Color(WX_CORNERS.storm.sunCol).lerp(new THREE.Color(WX_CORNERS.mist.sunCol), t);
        const scHi = new THREE.Color(WX_CORNERS.windy.sunCol).lerp(new THREE.Color(WX_CORNERS.clear.sunCol), t);
        out.sunCol = scLo.lerp(scHi, b);

        return out;
      }

      /* ---------- 雨（程序化，无需贴图资源） ---------- */
      let rain = null, rainAmt = 0;
      const RAIN_N = 900, RAIN_R = 16, RAIN_H = 17;

      function makeRainTexture() {
        try {
          const W = 16, HH = 64;
          const cv = document.createElement('canvas');
          cv.width = W; cv.height = HH;
          const g = cv.getContext('2d');
          if (!g) return null;
          const grd = g.createLinearGradient(0, 0, 0, HH);
          grd.addColorStop(0.00, 'rgba(255,255,255,0.00)');
          grd.addColorStop(0.35, 'rgba(214,232,244,0.80)');
          grd.addColorStop(1.00, 'rgba(255,255,255,0.00)');
          g.fillStyle = grd;
          g.fillRect(6, 0, 4, HH);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        } catch (e) { return null; }
      }

      function buildRain() {
        if (rain) return;
        const geo = new THREE.BufferGeometry();
        const arr = new Float32Array(RAIN_N * 3);
        for (let i = 0; i < RAIN_N; i++) {
          arr[i * 3] = (h1(i * 1.3) - 0.5) * RAIN_R * 2;
          arr[i * 3 + 1] = h1(i * 2.7) * RAIN_H;
          arr[i * 3 + 2] = (h1(i * 3.9) - 0.5) * RAIN_R * 2;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = new THREE.PointsMaterial({
          size: 0.95, map: makeRainTexture(), transparent: true, depthWrite: false,
          opacity: 0, color: 0xC8DCEA,
        });
        rain = new THREE.Points(geo, mat);
        rain.visible = false;
        root.add(rain);
        console.info('[天气] 雨系统就绪 ' + RAIN_N + ' 粒');
      }

      function updateRain(dt, amount, wind) {
        if (!rain) return;
        rainAmt += (amount - rainAmt) * (1 - Math.exp(-dt * 2.2));
        rain.visible = rainAmt > 0.02 && mode === 'nature';
        rain.material.opacity = rainAmt * 0.85;
        if (!rain.visible) return;
        const pos = rain.geometry.attributes.position.array;
        const fall = 13 + 13 * wind;
        const drift = wind * 6.5;
        for (let i = 0; i < RAIN_N; i++) {
          const j = i * 3;
          pos[j + 1] -= fall * dt;
          pos[j] += drift * dt;
          if (pos[j + 1] < 0) {
            pos[j + 1] = RAIN_H;
            pos[j] = (h1(i * 5.1 + Math.floor(pos[j + 1] * 7)) - 0.5) * RAIN_R * 2;
          }
          if (pos[j] > RAIN_R) pos[j] -= RAIN_R * 2;
          if (pos[j] < -RAIN_R) pos[j] += RAIN_R * 2;
        }
        rain.geometry.attributes.position.needsUpdate = true;
      }

      /* 冬季飘雪；与雨系统同构，但雪花慢、大、圆，且带横向飘移。 */
      let snow = null, snowAmt = 0;
      const SNOW_N = 700, SNOW_R = 20, SNOW_H = 15;
      const SNOW_PH = new Float32Array(SNOW_N);
      const SEASON = { autumn: 0, winter: 0, time: 0, applied: 0 };
      const SNOW_WHITE = new THREE.Color(0xEAF2FA);

      function makeSnowTexture() {
        try {
          const S = 32;
          const cv = document.createElement('canvas');
          cv.width = S; cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;
          const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
          grd.addColorStop(0.00, 'rgba(255,255,255,1.00)');
          grd.addColorStop(0.45, 'rgba(255,255,255,0.72)');
          grd.addColorStop(1.00, 'rgba(255,255,255,0.00)');
          g.fillStyle = grd;
          g.fillRect(0, 0, S, S);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        } catch (e) { return null; }
      }

      function buildSnow() {
        if (snow) return;
        const geo = new THREE.BufferGeometry();
        const arr = new Float32Array(SNOW_N * 3);
        for (let i = 0; i < SNOW_N; i++) {
          arr[i * 3] = (h1(i * 1.7) - 0.5) * SNOW_R * 2;
          arr[i * 3 + 1] = h1(i * 2.9) * SNOW_H;
          arr[i * 3 + 2] = (h1(i * 4.3) - 0.5) * SNOW_R * 2;
          SNOW_PH[i] = h1(i * 6.1) * Math.PI * 2;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = new THREE.PointsMaterial({
          size: 0.60, map: makeSnowTexture(), transparent: true, depthWrite: false,
          opacity: 0, color: 0xF4FAFF, sizeAttenuation: true,
        });
        snow = new THREE.Points(geo, mat);
        snow.visible = false;
        snow.frustumCulled = false;
        root.add(snow);
        console.info('[天气] 飘雪系统就绪 ' + SNOW_N + ' 片');
      }

      function updateSnow(dt, amount, wind) {
        if (!snow) return;
        snowAmt += (amount - snowAmt) * (1 - Math.exp(-dt * 1.4));
        snow.visible = snowAmt > 0.02 && mode === 'nature';
        snow.material.opacity = snowAmt * 0.92;
        if (!snow.visible) return;
        const pos = snow.geometry.attributes.position.array;
        const tsec = SEASON.time;
        const fall = 0.55 + 0.55 * Math.max(0, Math.min(1, wind));
        const drift = 0.18 + 0.55 * Math.max(0, Math.min(1, wind));
        for (let i = 0; i < SNOW_N; i++) {
          const j = i * 3;
          pos[j + 1] -= fall * dt;
          /* 每片雪花按自己的相位左右摆，整体有风时再统一偏移 */
          pos[j] += (Math.sin(tsec * 0.9 + SNOW_PH[i]) * 0.55 + drift) * dt;
          pos[j + 2] += Math.cos(tsec * 0.7 + SNOW_PH[i] * 1.3) * 0.30 * dt;
          if (pos[j + 1] < 0) {
            pos[j + 1] = SNOW_H;
            pos[j] = (h1(i * 5.7 + Math.floor(tsec * 3)) - 0.5) * SNOW_R * 2;
            pos[j + 2] = (h1(i * 7.9 + Math.floor(tsec * 3)) - 0.5) * SNOW_R * 2;
          }
          if (pos[j] > SNOW_R) pos[j] -= SNOW_R * 2;
          if (pos[j] < -SNOW_R) pos[j] += SNOW_R * 2;
          if (pos[j + 2] > SNOW_R) pos[j + 2] -= SNOW_R * 2;
          if (pos[j + 2] < -SNOW_R) pos[j + 2] += SNOW_R * 2;
        }
        snow.geometry.attributes.position.needsUpdate = true;
      }

      /* 每帧更新自然风环境 */
      /* 无基调时的默认天气（晴） */
      /* ---------- 积水 ---------- */
      let puddles = null;
      const PUD_N = 28;

      function buildPuddles() {
        if (puddles) return;
        const geo = new THREE.CircleGeometry(1, 16);
        if (geo.rotateX) geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshStandardMaterial({
          color: 0x2E3D4A, roughness: 0.08, metalness: 0.60,
          transparent: true, opacity: 0, depthWrite: false,
        });
        puddles = new THREE.InstancedMesh(geo, mat, PUD_N);
        puddles.receiveShadow = false;
        puddles.castShadow = false;
        puddles.visible = false;

        const m4 = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const pos = new THREE.Vector3();
        const scl = new THREE.Vector3();
        const YAXIS = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < PUD_N; i++) {
          const a = h1(i * 1.9) * Math.PI * 2;
          const r = 4.5 + h1(i * 3.3) * 9.5;
          pos.set(Math.cos(a) * r, 0.024, Math.sin(a) * r);
          q.setFromAxisAngle(YAXIS, h1(i * 5.1) * Math.PI * 2);
          const sc = 0.60 + h1(i * 7.7) * 1.00;
          scl.set(sc, 1, sc * (0.65 + h1(i * 9.1) * 0.70));
          m4.compose(pos, q, scl);
          puddles.setMatrixAt(i, m4);
        }
        puddles.instanceMatrix.needsUpdate = true;
        root.add(puddles);
        console.info('[天气] 积水 ' + PUD_N + ' 处');
      }

      /* ---------- 闪电 ---------- */
      let flash = 0, nextFlash = 5;

      function updateLightning(dt, rain) {
        if (mode !== 'nature') { flash = 0; return; }
        if (rain > 0.45) {
          nextFlash -= dt;
          if (nextFlash <= 0) {
            flash = 0.80 + Math.random() * 0.40;
            nextFlash = 1.6 + Math.random() * 4.0;
            console.info('[天气] 闪电');
          }
        } else if (flash < 0.01) {
          nextFlash = 2.5 + Math.random() * 3.0;
        }
        flash *= Math.exp(-dt * 8);
        if (flash > 0.01) {
          sun.intensity += flash * 3.4;
          if (typeof scene.backgroundIntensity === 'number') {
            scene.backgroundIntensity += flash * 2.6;
          }
        }
      }

      function defaultWeatherTarget() {
        const c = WX_CORNERS.clear;
        return {
          near: c.near, far: c.far, sun: c.sun, hemi: c.hemi, fill: c.fill,
          expo: c.expo, sky: c.sky, rain: 0, wind: c.wind,
          fogCol: new THREE.Color(c.fog), sunCol: new THREE.Color(c.sunCol),
        };
      }

      /* 从场景里收集所有"该枯黄"的材质（leafs* / grass），
         并记下基色 __vegTint。这样即使某条构建路径没走 vegRecolor，
         旱化也能生效。 */
      function collectDryMats() {
        const add = (m) => {
          if (!m || Array.isArray(m) || !m.color) return;
          if (!VEG_DRY_NAMES.test(m.name || '')) return;
          if (!m.__vegTint) m.__vegTint = m.color.clone();
          if (VEG_DRY_MATS.indexOf(m) < 0) VEG_DRY_MATS.push(m);
        };
        if (!root) return;
        root.traverse((o) => {
          if (!o.isMesh) return;
          const mt = o.material;
          if (!mt) return;
          if (Array.isArray(mt)) { for (let i = 0; i < mt.length; i++) add(mt[i]); }
          else add(mt);
        });
        if (!vegCollectLogged && VEG_DRY_MATS.length) {
          vegCollectLogged = true;
          console.info('[植被] 可旱化材质 ' + VEG_DRY_MATS.length + ' 份（leafs* / grass）');
        }
      }

      /* 离开自然风时把旱化 / 冬季发白还原，否则城市里会留着黄树白雪 */
      function restoreVegTint() {
        if (!vegTintDirty) return;
        for (let vi = 0; vi < VEG_TINT_MATS.length; vi++) {
          const mm = VEG_TINT_MATS[vi];
          if (mm && mm.color && mm.__vegTint) mm.color.copy(mm.__vegTint);
        }
        for (let vi = 0; vi < VEG_DRY_MATS.length; vi++) {
          const mm = VEG_DRY_MATS[vi];
          if (mm && mm.color && mm.__vegTint) mm.color.copy(mm.__vegTint);
        }
        vegTintDirty = false;
        SEASON.applied = 0;
        SEASON.winter = 0;
        SEASON.autumn = 0;
        if (snow) snow.visible = false;
      }

      function updateNatureWeather(dt) {
        if (mode !== 'nature') {
          updateRain(dt, 0, 0);
          restoreVegTint();
          return;
        }
        buildRain();
        buildPuddles();

        /* 基调未定（含播放结束）-> 平滑回到晴 */
        const T = TONE.ready ? natureWeatherTarget() : defaultWeatherTarget();
        const k = 1 - Math.exp(-dt / 1.6);      /* 1.6s 平滑过渡，天气不会突跳 */

        WX.near += (T.near - WX.near) * k;
        WX.far += (T.far - WX.far) * k;
        WX.sun += (T.sun - WX.sun) * k;
        WX.hemi += (T.hemi - WX.hemi) * k;
        WX.fill += (T.fill - WX.fill) * k;
        WX.expo += (T.expo - WX.expo) * k;
        WX.sky += (T.sky - WX.sky) * k;
        WX.rain += (T.rain - WX.rain) * k;
        WX.wind += (T.wind - WX.wind) * k;
        WX.fogCol.lerp(T.fogCol, k);
        WX.sunCol.lerp(T.sunCol, k);

        if (scene.fog) {
          scene.fog.color.copy(WX.fogCol);
          scene.fog.near = WX.near;
          scene.fog.far = WX.far;
        }
        sun.intensity = WX.sun;
        if (sun.color) sun.color.copy(WX.sunCol);
        hemi.intensity = WX.hemi;
        fill.intensity = WX.fill;
        exposureBase = WX.expo;
        scene.backgroundIntensity = SKY_BG * WX.sky;

        /* ---- 积水：雨越大地面越湿 ---- */
        /* 季节轴；同一条情绪轴分出两个季节：u < 0（重低音 / 暗） -> 秋：红叶；u > 0（明亮 / 轻）   -> 冬：飘雪 + 树冠发白 */
        SEASON.time += dt;
        let tA = 0, tW = 0;
        if (SEASON_MODE === 'autumn') { tA = 1; }
        else if (SEASON_MODE === 'winter') { tW = 1; }
        else if (SEASON_MODE !== 'off') {
          const uS = emotionU();
          tA = Math.max(0, Math.min(1, -uS * 1.3));
          tW = Math.max(0, Math.min(1, uS * 1.3));
        }
        const kS = 1 - Math.exp(-dt / 1.8);
        SEASON.autumn += (tA - SEASON.autumn) * kS;
        SEASON.winter += (tW - SEASON.winter) * kS;

        buildSnow();
        updateSnow(dt, SEASON.winter, WX.wind);

        /* 地面真正变白：雪地贴图渐入（覆盖在以绿色程序化贴图为主的地面上） */
        if (snowGround) {
          const op = Math.min(1, SEASON.winter * 1.15);
          snowGround.visible = op > 0.01;
          snowGround.material.opacity = op * 0.96;
        }

        /* 植被材质颜色（旱化 + 冬季发白）不在这里写：
           统一由 updateBiome() 单点写入，那里能拿到最新的 BIO.arid，
           否则先写雪白再写旱黄会互相覆盖。 */

        /* ---- 降水多了会越来越湿 ---- */
        WX.wet += (WX.rain - WX.wet) * (1 - Math.exp(-dt / 2.2));
        const gm = ensureGrassMat();
        if (gm) {
          if (gm.roughness !== undefined) gm.roughness = 1 - 0.62 * WX.wet;
          if (gm.metalness !== undefined) gm.metalness = 0.0;
          if (gm.color && gm.color.setRGB) {
            /* 湿了变暗，下雪则整体提亮趋白；两者叠加 */
            const sw = SEASON.winter * 0.75;
            gm.color.setRGB(
              (1 - 0.20 * WX.wet) * (1 + 0.55 * sw),
              (1 - 0.18 * WX.wet) * (1 + 0.57 * sw),
              (1 - 0.10 * WX.wet) * (1 + 0.60 * sw));
          }
        }
        if (puddles) {
          puddles.visible = WX.wet > 0.02;
          if (puddles.material) puddles.material.opacity = WX.wet * 0.78;
        }

        updateRain(dt, WX.rain, WX.wind);
        updateLightning(dt, WX.rain);

        /* vegetation sway: gentle always, dramatic in storm */
        VEG_U.time.value += dt;
        VEG_U.wind.value = 0.20 + WX.wind * VEG_WIND_K;
        updateGodRays(dt);
        updateBiome(dt);

        /* 天气切换时打一条日志 */
        const kind = natureWeatherKind();
        if (WX.ready !== kind) {
          WX.ready = kind;
          console.info('[天气] ' + kind + '  雾 ' + WX.near.toFixed(0) + '~' + WX.far.toFixed(0) +
            '  雨 ' + (WX.rain * 100 | 0) + '%  风 ' + (WX.wind * 100 | 0) + '%');
        }
      }

      function natureWeatherKind() {
        if (!TONE.ready) return '默认';
        const b = TONE.bright, t = TONE.tonal;
        if (b < 0.5) return t >= 0.5 ? '雾' : '雷雨';
        return t >= 0.5 ? '晴' : '大风';
      }

      /* 生态转换（自然风）：草地 <-> 沙漠 + 花丛/仙人掌渐生；基调 明亮+谐 -> 繁花盛开；低频重+暗 -> 沙漠化 */
      const BIO = { arid: 0, bloom: 0 };

      function biomeTargets() {
        const b = TONE.bright, t = TONE.tonal, w = TONE.weight;
        const arid = Math.max(0, Math.min(1, 0.65 * w + 0.45 * (1 - b) - 0.30));
        const bloom = Math.max(0, Math.min(1, 0.60 * b + 0.55 * t - 0.22));
        return { arid, bloom };
      }

      /* ---------- 地面双色贴图 ---------- */
      const BIO_S = 256;
      let bioCanvas = null, bioTex = null, bioGrassCv = null, bioSandCv = null, bioMix = -1;

      function bioRand(seed) {
        let x = seed | 0;
        return function () { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
      }

      function makeBioLayer(base, dark, light, seed) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = BIO_S;
        const g = cv.getContext('2d');
        if (!g) return null;
        const rnd = bioRand(seed);
        g.fillStyle = base;
        g.fillRect(0, 0, BIO_S, BIO_S);
        for (let i = 0; i < 110; i++) {
          const x = rnd() * BIO_S, y = rnd() * BIO_S;
          const w = 16 + rnd() * 48, h = 16 + rnd() * 48;
          g.fillStyle = rnd() < 0.5 ? dark : light;
          g.fillRect(x - w / 2, y - h / 2, w, h);
        }
        for (let i = 0; i < 2800; i++) {
          const x = rnd() * BIO_S, y = rnd() * BIO_S;
          const w = 1 + rnd() * 2, h = 1 + rnd() * 3;
          g.fillStyle = rnd() < 0.55 ? dark : light;
          g.fillRect(x, y, w, h);
        }
        return cv;
      }

      function buildBioTextures() {
        if (bioTex) return;
        bioGrassCv = makeBioLayer('#7EA24F', 'rgba(92,120,56,0.30)', 'rgba(166,198,118,0.26)', 1234);
        bioSandCv = makeBioLayer('#C9A46A', 'rgba(168,132,84,0.30)', 'rgba(226,204,158,0.26)', 1234);
        if (!bioGrassCv || !bioSandCv) return;
        bioCanvas = document.createElement('canvas');
        bioCanvas.width = bioCanvas.height = BIO_S;
        const g = bioCanvas.getContext('2d');
        if (!g) return;
        g.drawImage(bioGrassCv, 0, 0);
        bioTex = new THREE.CanvasTexture(bioCanvas);
        bioTex.wrapS = bioTex.wrapT = THREE.RepeatWrapping;
        bioTex.repeat.set(48, 48);
        bioTex.colorSpace = THREE.SRGBColorSpace;
        if (renderer.capabilities) bioTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
        bioMix = 0;
        console.info('[生态] 地面生态贴图就绪（草/沙）');
      }

      function updateBioTexture(arid) {
        if (!bioTex || !bioCanvas) return;
        if (Math.abs(arid - bioMix) < 0.02) return;
        bioMix = arid;
        const g = bioCanvas.getContext('2d');
        if (!g) return;
        g.globalAlpha = 1;
        g.clearRect(0, 0, BIO_S, BIO_S);
        g.drawImage(bioGrassCv, 0, 0);
        g.globalAlpha = arid;
        g.drawImage(bioSandCv, 0, 0);
        g.globalAlpha = 1;
        bioTex.needsUpdate = true;
      }

      /* ---------- 散生对象（花 / 仙人掌） ---------- */
      const SCATTERS = [];

      function buildScatter(loader, cfg) {
        const d = {
          cfg: cfg, meshes: [],
          pos: [], quat: [], scl: [], thr: [],
          /* 旱化时动态调整用：簇中心、未缩放偏移、每簇株数 */
          cx: [], cz: [], ox: [], oz: [],
          cluster: 1, y: cfg.y,
          /* 'bloom' = 随花期生长，'arid' = 随沙化生长 */
          grow: cfg.grow || 'bloom',
        };
        const YAXIS = new THREE.Vector3(0, 1, 0);
        const cluster = Math.max(1, cfg.cluster | 0);      /* 每簇几株 */
        const total = cfg.n * cluster;
        /* 成片：先在环带上选若干"花丛中心"，再在中心附近撒簇。
           也可以由外部传 centers —— 让草和花共用同一批中心，
           花才会真的混在草丛里，而不是单独成一圈。 */
        const gcs = [];
        if (cfg.centers && cfg.centers.length) {
          for (let g = 0; g < cfg.centers.length; g++) gcs.push(cfg.centers[g]);
        } else {
          const G = Math.max(0, cfg.groves | 0);
          if (G > 1) {
            for (let g = 0; g < G; g++) {
              const ga = h1(g * 3.7 + cfg.seed) * Math.PI * 2;
              const gr = cfg.minR + Math.sqrt(h1(g * 5.9 + cfg.seed)) * (cfg.maxR - cfg.minR);
              gcs.push([Math.cos(ga) * gr, Math.sin(ga) * gr]);
            }
          }
        }
        let idx = 0;
        for (let c = 0; c < cfg.n; c++) {
          let cx, cz;
          if (gcs.length) {
            const gi = Math.floor(h1(c * 1.9 + cfg.seed) * gcs.length) % gcs.length;
            const ang = h1(c * 2.3 + cfg.seed) * Math.PI * 2;
            const rad = Math.pow(h1(c * 4.1 + cfg.seed), 0.65) * (cfg.groveR || 6);
            cx = gcs[gi][0] + Math.cos(ang) * rad;
            cz = gcs[gi][1] + Math.sin(ang) * rad;
          } else {
            const a = h1(c * 1.37 + cfg.seed) * Math.PI * 2;
            const r = cfg.minR + Math.sqrt(h1(c * 2.71 + cfg.seed)) * (cfg.maxR - cfg.minR);
            cx = Math.cos(a) * r; cz = Math.sin(a) * r;
          }
          for (let k = 0; k < cluster; k++) {
            const s0 = cfg.scale[0] + h1(idx * 7.7 + cfg.seed) * (cfg.scale[1] - cfg.scale[0]);
            /* 簇内偏移按自身尺度放大 —— 远处的一簇才会读成"一丛花"而不是几个点 */
            const ka = h1(idx * 3.1 + 0.77 + cfg.seed) * Math.PI * 2;
            const u1 = Math.sqrt(h1(idx * 5.3 + 1.31 + cfg.seed));
            const ox = Math.cos(ka) * u1 * (cfg.spread || 0);
            const oz = Math.sin(ka) * u1 * (cfg.spread || 0);
            d.pos.push(new THREE.Vector3(cx + ox * s0, cfg.y, cz + oz * s0));
            d.cx.push(cx); d.cz.push(cz); d.ox.push(ox); d.oz.push(oz);
            const q = new THREE.Quaternion();
            q.setFromAxisAngle(YAXIS, h1(idx * 4.13 + cfg.seed) * Math.PI * 2);
            d.quat.push(q);
            d.scl.push(s0);
            d.thr.push(h1(idx * 9.1 + cfg.seed));
            idx++;
          }
        }
        d.cluster = cluster;
        SCATTERS.push(d);
        loader.loadAsync(KN_NAT + cfg.model + '.glb').then(g => {
          const parts = gltfParts(g.scene);
          for (const p of parts) {
            const im = new THREE.InstancedMesh(p.geo, p.mat, total);
            im.castShadow = false;
            im.receiveShadow = true;
            im.frustumCulled = false;
            im.visible = false;
            vegRecolor(p.mat);
            /* 仙人掌：材质名与树冠同为 leafsGreen，靠打标区分，旱化时用 CACTUS_DRY_COLOR */
            if (/^cactus/i.test(cfg.model)) p.mat.__cactus = true;
            applyVegSway(p.mat, vegGeoHeight(p.geo));
            vegSwayCount++;
            cfg.parent.add(im);
            d.meshes.push(im);
          }
        }).catch(e => console.warn('[生态] ' + cfg.model, e && e.message));
      }

      const _bm4 = new THREE.Matrix4();
      const _bv = new THREE.Vector3();
      const _bp = new THREE.Vector3();
      /* 旱化间苗：instanceModel 建出来的树/草实例，按阈值隐藏一部分 */
      const ARID_SHED = [];
      /* 非实例化的松树（buildNature 里 clone 的公园树） */
      const PINE_OBJS = [];
      /* 针叶树（pine / cone）的旱化清除比例：
         随 arid × dryveg 线性增加；arid > 0.2 或 dryveg > 1.2 时直接全清。 */
      function pineCutValue(arid, dryV) {
        return (arid > 0.2 || dryV > 1.2) ? 1 : Math.max(0, Math.min(1, arid * dryV));
      }
      const _sh4 = new THREE.Matrix4();
      let aridShedLast = -1;

      function updateAridShed(arid, dryveg) {
        if (!ARID_SHED.length && !PINE_OBJS.length) return;
        if (Math.abs(arid - aridShedLast) < 0.012) return;
        aridShedLast = arid;
        const dryV = (dryveg === undefined) ? DRY_VEG : dryveg;
        const pineCut = pineCutValue(arid, dryV);
        for (let e = 0; e < ARID_SHED.length; e++) {
          const it = ARID_SHED[e];
          const base = it.base, thr = it.thr, hid = it.hid, n = base.length;
          const cut = it.pine ? pineCut : it.frac * arid;
          let dirty = false;
          for (let i = 0; i < n; i++) {
            const want = (it.pine ? thr[i] < pineCut : thr[i] < cut) ? 1 : 0;
            if (hid[i] === want) continue;
            hid[i] = want;
            if (want) { _sh4.makeScale(0, 0, 0); it.im.setMatrixAt(i, _sh4); }
            else it.im.setMatrixAt(i, base[i]);
            dirty = true;
          }
          if (dirty) it.im.instanceMatrix.needsUpdate = true;
        }
        /* 非实例化的松树（buildNature 里 clone 出来的公园树）直接按阈值隐藏 */
        for (let pi = 0; pi < PINE_OBJS.length; pi++) {
          const po = PINE_OBJS[pi];
          const vert = po.obj;
          if (!vert) continue;
          const wantVis = po.thr >= pineCut;
          if (vert.visible !== wantVis) vert.visible = wantVis;
        }
      }

      function updateScatter(d, amount, arid) {
        if (!d.meshes.length) return;
        const on = amount > 0.02;
        for (const im of d.meshes) im.visible = on;
        if (!on) { d.lastAmt = 0; return; }
        const ar = arid || 0;
        /* 生长量或旱化程度几乎没变就不重写矩阵：BIO 本身已平滑，
           静态段落里每帧上传十几组实例矩阵纯属浪费。 */
        if (d.lastAmt !== undefined &&
            Math.abs(amount - d.lastAmt) < 0.0025 &&
            Math.abs((d.lastArid || 0) - ar) < 0.004) return;
        d.lastAmt = amount;
        d.lastArid = ar;
        const nClu = d.cluster || 1;
        /* 旱化：每簇留下的株数变少（cluster 收缩），簇内间距摊开（spread 放大） */
        const keepClu = Math.max(1, Math.round(nClu * (1 - 0.55 * ar)));
        const spreadMul = 1 + 0.9 * ar;
        const span = 1 - 0.72;                 /* 阈值范围，越小越齐刷刷 */
        for (let i = 0; i < d.pos.length; i++) {
          const thr = d.thr[i] * 0.72;
          let g = (amount - thr) / 0.30;
          g = g < 0 ? 0 : (g > 1 ? 1 : g);
          if (nClu > 1 && (i % nClu) >= keepClu) g = 0;   /* 簇内被旱化剔除的成员 */
          const sc = d.scl[i] * g;
          _bv.set(sc, sc, sc);
          if (d.cx && d.cx.length > i) {
            _bp.set(d.cx[i] + d.ox[i] * d.scl[i] * spreadMul, d.y || 0,
                    d.cz[i] + d.oz[i] * d.scl[i] * spreadMul);
            _bm4.compose(_bp, d.quat[i], _bv);
          } else {
            _bm4.compose(d.pos[i], d.quat[i], _bv);
          }
          for (const im of d.meshes) im.setMatrixAt(i, _bm4);
        }
        for (const im of d.meshes) im.instanceMatrix.needsUpdate = true;
      }

      let bioBuilt = false;

      function buildBiomeScene() {
        if (bioBuilt) return;
        bioBuilt = true;
        buildBioTextures();
        const loader = new GLTFLoader();
        /* 花：3 种颜色各 80 株（近景） */
        buildScatter(loader, { model: 'flower_redA', n: 80, seed: 1.7, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom' });
        buildScatter(loader, { model: 'flower_yellowA', n: 80, seed: 3.1, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom' });
        buildScatter(loader, { model: 'flower_purpleA', n: 80, seed: 5.3, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom' });
        /* 仙人掌：沙漠化时渐生。旱化程度越高，可见株数越多（受 BIO.arid 驱动），
           所以基础数量给足，且补一组远景仙人掌（远处的株型放大，否则只有几个像素）。 */
        buildScatter(loader, { model: 'cactus_short', n: 70, seed: 2.3, minR: 4.5, maxR: 22.0, y: 0.015, scale: [0.825, 1.425], parent: grassGroup, grow: 'arid' });
        buildScatter(loader, { model: 'cactus_tall', n: 40, seed: 6.1, minR: 5.0, maxR: 22.0, y: 0.015, scale: [0.825, 1.35], parent: grassGroup, grow: 'arid' });
        buildScatter(loader, { model: 'cactus_short', n: 26, seed: 8.9, minR: 22.0, maxR: 48.0, y: 0.015, scale: [2.25, 3.60], parent: grassGroup, grow: 'arid' });

        /* ---- 远景：草与花共用同一批"丛中心" ----
           之前花是自己成片的，和草丛各走各的。现在每圈先定丛中心，
           每个中心先铺一片草，再混入少量花 —— 花才是"长在草里"的。 */
        const FAR_BANDS = [
          { minR: 18.0, maxR: 34.0, nC: 6, groveR: 5.0, seed: 11.0,
            grass: 'grass_leafs', gn: 40, gScale: [1.40, 2.40], gCluster: 3,
            fScale: [1.60, 2.60], fn: 16 },
          { minR: 34.0, maxR: 62.0, nC: 7, groveR: 7.0, seed: 15.0,
            grass: 'grass_large', gn: 36, gScale: [2.00, 3.40], gCluster: 3,
            fScale: [2.20, 3.40], fn: 12 },
          { minR: 62.0, maxR: Math.max(70, GRASS_FAR + 6), nC: 6, groveR: 9.0, seed: 19.0,
            grass: 'grass_large', gn: 28, gScale: [3.00, 4.60], gCluster: 3,
            fScale: [3.20, 4.80], fn: 8 },
        ];
        let farFlowerN = 0;
        for (let bi = 0; bi < FAR_BANDS.length; bi++) {
          const B = FAR_BANDS[bi];
          /* 丛中心（确定性；草和花同源，才会真的长在一起） */
          const cs = [];
          for (let g = 0; g < B.nC; g++) {
            const ga = h1(g * 3.7 + B.seed) * Math.PI * 2;
            const gr = B.minR + Math.sqrt(h1(g * 5.9 + B.seed)) * (B.maxR - B.minR);
            cs.push([Math.cos(ga) * gr, Math.sin(ga) * gr]);
          }
          /* 每个中心先铺草 */
          buildScatter(loader, {
            model: B.grass, n: B.gn, seed: B.seed + 0.5,
            minR: B.minR, maxR: B.maxR, centers: cs, groveR: B.groveR,
            y: 0.014, scale: B.gScale, cluster: B.gCluster, spread: 1.15,
            parent: grassGroup, grow: 'bloom',
          });
          /* 同一批中心里混入少量花 */
          const MODELS = (bi === 0)
            ? ['flower_redA', 'flower_yellowA', 'flower_purpleA']
            : (bi === 1 ? ['flower_redB', 'flower_purpleB', 'flower_yellowB']
                        : ['flower_redB', 'flower_yellowB']);
          for (let ci = 0; ci < MODELS.length; ci++) {
            buildScatter(loader, {
              model: MODELS[ci], n: B.fn, seed: B.seed + 3.3 + ci * 1.7,
              minR: B.minR, maxR: B.maxR, centers: cs, groveR: B.groveR * 0.8,
              y: 0.020, scale: B.fScale, cluster: 2, spread: 0.85,
              parent: grassGroup, grow: 'bloom',
            });
            farFlowerN += B.fn * 2;
          }
        }
        console.info('[生态] 近景花 240 株 + 远景 3 圈草花同丛 + 仙人掌 136 株');
      }

      let VEG_DBG_LOGGED = false;

      function updateBiome(dt) {
        if (mode !== 'nature') return;
        buildBiomeScene();
        if (!TONE.ready) {
          BIO.arid += (0 - BIO.arid) * (1 - Math.exp(-dt / 2.4));
          BIO.bloom += (0 - BIO.bloom) * (1 - Math.exp(-dt / 2.4));
        } else {
          const bt = biomeTargets();
          BIO.arid += (bt.arid - BIO.arid) * (1 - Math.exp(-dt / 2.2));
          BIO.bloom += (bt.bloom - BIO.bloom) * (1 - Math.exp(-dt / 1.8));
        }
        /* ?vedbg=1：强制花期拉满，把所有花强制显形（排查用） */
        if (VEG_DEBUG) {
          BIO.bloom = 1;
          BIO.arid = 0;
          if (!VEG_DBG_LOGGED && SCATTERS.length) {
            VEG_DBG_LOGGED = true;
            let ms = 0, far = 0;
            for (let dj = 0; dj < SCATTERS.length; dj++) {
              ms += SCATTERS[dj].meshes.length;
              if (SCATTERS[dj].cfg && SCATTERS[dj].cfg.maxR > 30) far++;
            }
            console.info('[生态调试] groups=' + SCATTERS.length +
              ' meshes=' + ms + ' farGroups=' + far +
              ' bloom=1(forced)');
          }
        }
        /* ?arid= / ?bloom=：直接指定生物群系（0~1），不需要音频。
           放在 smoothed 之后、其它覆盖之前，保证这里给的值是本帧最终值。 */
        if (ARID_FORCE >= 0) BIO.arid = Math.min(1, ARID_FORCE);
        if (BLOOM_FORCE >= 0) BIO.bloom = Math.min(1, BLOOM_FORCE);
        if (!VEG_DBG_LOGGED && (ARID_FORCE >= 0 || BLOOM_FORCE >= 0)) {
          VEG_DBG_LOGGED = true;
          console.info('[生态] 手动指定 arid=' + BIO.arid.toFixed(2) +
            ' bloom=' + BIO.bloom.toFixed(2) + '（不依赖音频）');
        }
        /* 地面：把生态贴图挂上去 */
        const gm = ensureGrassMat();
        if (gm && bioTex && gm.map !== bioTex) {
          gm.map = bioTex;
          gm.needsUpdate = true;
        }
        updateBioTexture(BIO.arid);

        /* ---- 植被材质：基色 → 旱化枯黄（只改树冠）→ 冬季雪白 ----
           从改色后的基色 __vegTint 重算，逐帧覆盖不会累积。
           顺序很重要：雪要盖在枯草上，反过来会显得"雪被烤黄"。 */
        {
          /* 作用对象 = 从场景里收集的枯黄材质（leafs* / grass）；
             不依赖 vegRecolor 的登记，避免"某条构建路径没登记 -> 不生效"。 */
          vegDryT += dt;
          if (vegDryT > 2.0 || VEG_DRY_MATS.length === 0) { vegDryT = 0; collectDryMats(); }
          const dryK = Math.min(1, BIO.arid * DRY_K * DRY_VEG);
          const wK = Math.min(1, SEASON.winter * 0.85);
          const list = VEG_DRY_MATS.length ? VEG_DRY_MATS : VEG_TINT_MATS;
          for (let vi = 0; vi < list.length; vi++) {
            const mm = list[vi];
            if (!mm || !mm.color || !mm.__vegTint) continue;
            mm.color.copy(mm.__vegTint);
            if (dryK > 0.002) mm.color.lerp(mm.__cactus ? CACTUS_DRY_COLOR : DRY_COLOR, dryK);
            if (wK > 0.002) mm.color.lerp(SNOW_WHITE, wK);
          }
          /* 供 restoreVegTint() 判断是否需要还原 */
          SEASON.applied = Math.max(dryK, wK);
          vegTintDirty = true;
          if (!vegDryLogged && dryK > 0.02) {
            vegDryLogged = true;
            console.info('[植被] 旱化生效：' + list.length + ' 份材质，dryK=' +
              dryK.toFixed(2) + '（arid=' + BIO.arid.toFixed(2) + '）');
          }
        }

        /* 按 grow 标签统一更新：'bloom' 跟花期、'arid' 跟沙化。
           旱化同时压低花期（花变少），并把 arid 传给 updateScatter
           以收缩 cluster、放大 spread。 */
        const bloomAmt = BIO.bloom * (1 - 0.65 * BIO.arid);
        for (let si = 0; si < SCATTERS.length; si++) {
          const sd = SCATTERS[si];
          if (!sd) continue;
          updateScatter(sd, sd.grow === 'arid' ? BIO.arid : bloomAmt, BIO.arid);
        }
        /* 树与草丛的间苗（instanceModel 建的实例） */
        updateAridShed(BIO.arid, DRY_VEG);
      }

      /* 城市夜景：建筑自发光 + 霓虹随情绪变化；· 用 colormap 当 emissiveMap -> 亮的地方（窗户）发光强、暗墙面几乎不亮 */
      let nightOn = false;
      const NIGHT = { t: 0, applied: false, mood: '', time: 0 };

      const NEON_N = 6;
      const NEON = {
        light: [0xFFE3F0, 0xFFF6D8, 0xD8F8E8, 0xCFEAFF, 0xEFD9FF, 0xFFEBD2],
        heavy: [0xFF2D95, 0x00E5FF, 0xB6FF00, 0xFF6A00, 0x8A2BE2, 0x00FF9D],
        sad: [0x2E4C86, 0x1F5C6B, 0x3B3A72, 0x27406B, 0x1B4A5A, 0x2E3A78],
      };

      const NIGHT_MAT = new Map();      /* pack|sig|slot -> 材质 */

      /* Kenney window mask；Kenney's colormap has light-blue windows on grey walls. Build a mask */
      /* Kenney night map；Kenney buildings all share the same rotation, so one model face maps to a */
      const NIGHT_MAP = new Map();
      let nightMapCount = 0;

      function nightMapFor(tex) {
        if (!tex) return null;
        const key = tex.uuid || 'nokey';
        if (NIGHT_MAP.has(key)) return NIGHT_MAP.get(key);
        NIGHT_MAP.set(key, null);
        const img = tex.image;
        if (!img || !img.width || !img.height) return null;
        try {
          const MW = Math.min(512, img.width);
          const MH = Math.min(512, img.height);
          const cv = document.createElement('canvas');
          cv.width = MW; cv.height = MH;
          const g2 = cv.getContext('2d');
          if (!g2) return null;
          g2.drawImage(img, 0, 0, MW, MH);
          const id = g2.getImageData(0, 0, MW, MH);
          const d = id.data;
          let hi = 0;
          for (let p = 0; p < d.length; p += 4) {
            const r = d[p], g = d[p + 1], b = d[p + 2];
            const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
            /* highlight compression: lum<=0.45 keeps f=1, lum=1 -> f=0.20 */
            const f = 1 - 0.80 * Math.max(0, (lum - 0.45) / 0.55);
            if (lum > 0.7) hi++;
            /* slight cool tint so the walls read as night concrete */
            d[p] = Math.round(r * f * 0.98);
            d[p + 1] = Math.round(g * f);
            d[p + 2] = Math.round(b * f * 1.03 > 255 ? 255 : b * f * 1.03);
          }
          g2.putImageData(id, 0, 0);
          const ntex = new THREE.CanvasTexture(cv);
          ntex.colorSpace = THREE.SRGBColorSpace;
          if (tex.repeat && ntex.repeat && ntex.repeat.copy) {
            try { ntex.repeat.copy(tex.repeat); } catch (e) { }
          }
          if (tex.offset && ntex.offset && ntex.offset.copy) {
            try { ntex.offset.copy(tex.offset); } catch (e) { }
          }
          /* glTF textures have flipY = false; a fresh CanvasTexture defaults to true. */
          if (tex.flipY !== undefined) ntex.flipY = tex.flipY;
          if (tex.wrapS !== undefined) ntex.wrapS = tex.wrapS;
          if (tex.wrapT !== undefined) ntex.wrapT = tex.wrapT;
          if (tex.center && ntex.center && ntex.center.copy) { try { ntex.center.copy(tex.center); } catch (e2) { } }
          if (tex.rotation !== undefined) ntex.rotation = tex.rotation;
          ntex.needsUpdate = true;
          NIGHT_MAP.set(key, ntex);
          nightMapCount++;
          console.info('[night] night map ' + MW + 'x' + MH + ' brightpx=' + hi +
            ' (' + nightMapCount + ' total)');
          return ntex;
        } catch (e) {
          return null;
        }
      }

      const WIN_MASK = new Map();
      let winMaskCount = 0;

      function winMaskFor(tex) {
        if (!tex) return null;
        const key = tex.uuid || 'nokey';
        if (WIN_MASK.has(key)) return WIN_MASK.get(key);
        WIN_MASK.set(key, null);              /* reserve: never retry on failure */
        const img = tex.image;
        if (!img || !img.width || !img.height) return null;
        try {
          const MW = Math.min(512, img.width);
          const MH = Math.min(512, img.height);
          const cv = document.createElement('canvas');
          cv.width = MW; cv.height = MH;
          const g2 = cv.getContext('2d');
          if (!g2) return null;
          g2.drawImage(img, 0, 0, MW, MH);
          const id = g2.getImageData(0, 0, MW, MH);
          const d = id.data;
          let lit = 0;
          for (let p = 0; p < d.length; p += 4) {
            const r = d[p], g = d[p + 1], b = d[p + 2];
            const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
            const blue = b - r;
            /* window = bright enough AND bluish (walls are neutral grey/tan) */
            let w = 0;
            if (blue > 4 && lum > 0.30) {
              const a = Math.min(1, (blue - 4) / 30);
              const lb = Math.min(1, (lum - 0.30) / 0.30);
              w = a * lb;
            }
            const v = Math.round(w * 255);
            if (v > 40) lit++;
            d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
          }
          g2.putImageData(id, 0, 0);
          const mk = new THREE.CanvasTexture(cv);
          mk.colorSpace = THREE.SRGBColorSpace;
          if (mk.repeat && tex.repeat && mk.repeat.copy && tex.repeat) {
            try { mk.repeat.copy(tex.repeat); } catch (e) { }
          }
          if (tex.offset && mk.offset && mk.offset.copy) { try { mk.offset.copy(tex.offset); } catch (e) { } }
          /* glTF textures have flipY = false; a fresh CanvasTexture defaults to true. */
          if (tex.flipY !== undefined) mk.flipY = tex.flipY;
          if (tex.wrapS !== undefined) mk.wrapS = tex.wrapS;
          if (tex.wrapT !== undefined) mk.wrapT = tex.wrapT;
          if (tex.center && mk.center && mk.center.copy) { try { mk.center.copy(tex.center); } catch (e2) { } }
          if (tex.rotation !== undefined) mk.rotation = tex.rotation;
          mk.needsUpdate = true;
          WIN_MASK.set(key, mk);
          winMaskCount++;
          console.info('[night] window mask ' + MW + 'x' + MH + ' lit=' + lit +
            '/' + (MW * MH) + '  (' + winMaskCount + ' total)');
          return mk;
        } catch (e) {
          return null;
        }
      }

      function nightMaterial(pack, baseMat, slot) {
        const nm = (baseMat && baseMat.name) ? String(baseMat.name) : '';
        const key = pack + '|' + matSignature(pack, baseMat) + '|' + nm + '|' + slot;
        const hit = NIGHT_MAT.get(key);
        if (hit) return hit;
        const m = (baseMat && typeof baseMat.clone === 'function') ? baseMat.clone() : null;
        if (!m) return baseMat;

        /* ★ 只有「带贴图的招牌面」和「少量高光部件」才自发光。 */
        /* ONLY materials literally named Texture_Signs are sign panels. */
        const isSign = /^Texture_Signs$/i.test(nm);
        /* LightGrey / Grey / DarkGrey / Black 是结构主色（大面积），一律不发光；只有 Orange / MetalLight / Screen / Light */
        const isAccent = !isSign && /^(Orange|MetalLight|Screen|Light)$/i.test(nm);
        const isStruct = !isSign && !isAccent;

        /* 结构件也给自发光：底色 x 音乐霓虹色 -> 楼体整体线性发出彩色光 */
        m.__emisK = isSign ? 1.00 : (isAccent ? 0.48 : (m.map ? 0.12 : 0.28));
        m.__neon = isSign;
        m.__tint = isStruct;
        m.__baseRGB = (m.color && typeof m.color.r === 'number')
          ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1];

        /* 保留一点金属感和高光，否则整栋楼会糊成没有细节的哑光块 */
        if (m.metalness !== undefined && m.metalness > 0.28) m.metalness = 0.28;
        if (m.roughness !== undefined) {
          m.roughness = Math.min(0.52, Math.max(0.26, m.roughness));
        }
        /* 环境光压低后，楼体基色提一点点，避免建筑跟着环境一起变暗 */
        /* 贴图材质（Kenney colormap）的 color 是白色，乘 >1 会把整张贴图推爆成白；非贴图材质（赛博纯色）才需要提亮。 */
        if (m.color && m.color.multiplyScalar) {
          const _hasMap = !!m.map;
          m.color.multiplyScalar(_hasMap ? 0.55 : 1.25);
          const _lim = _hasMap ? 0.75 : 0.55;
          if (m.color.r > _lim) m.color.r = _lim;
          if (m.color.g > _lim) m.color.g = _lim;
          if (m.color.b > _lim) m.color.b = _lim;
          /* tint 自发光要用「调整后的最终底色」，否则 Kenney 的白色会发得很猛 */
          m.__baseRGB = [m.color.r, m.color.g, m.color.b];
        }

        /* Kenney buildings: NO wall emission. Walls stay dark; only the window */
        const isKenney = (pack === 'com' || pack === 'sub' || pack === 'ind');
        if (isKenney && !isSign) {
          m.__tint = false;
          m.__emisK = 0.00;
          m.emissiveIntensity = 0;
          /* 换成压缩过高光的夜景贴图，固定的白面就没了 */
          const _origMap = m.map;
          if (_origMap) {
            const nmap = nightMapFor(_origMap);
            if (nmap) m.map = nmap;
          }
          /* 背景楼改成 matte 消除高光带。 */
          if (m.metalness !== undefined) m.metalness = 0.0;
          if (m.roughness !== undefined) m.roughness = 1.0;
          if (m.envMapIntensity !== undefined) m.envMapIntensity = 0.0;
          /* Kenney colormap 本身是浅粉/白色，再压一半让墙面真的暗下来 */
          if (m.color && m.color.multiplyScalar) m.color.multiplyScalar(0.62);
          if ((m.map || _origMap) && !isAccent) {
            const _wtex = _origMap || m.map;
            const wmask = winMaskFor(_wtex);
            if (wmask) {
              m.emissiveMap = wmask;
              m.__win = true;
              m.__emisK = 1.00;
              if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
            }
          }
        }

        if (isSign && m.map) m.emissiveMap = m.map;
        const _pal = NEON[NIGHT.mood || 'light'] || NEON.light;
        if (m.emissive && m.emissive.setHex) m.emissive.setHex(_pal[slot % NEON_N]);
        m.emissiveIntensity = 0;
        m.needsUpdate = true;
        m.__slot = slot;
        NIGHT_MAT.set(key, m);
        return m;
      }

      function neonMood() {
        if (!TONE.ready) return 'light';
        const b = TONE.bright, t = TONE.tonal, e = TONE.energy;
        if (b > 0.55) return 'light';                 /* 明亮 -> 轻快 */
        if (t < 0.50 && e > 0.50) return 'heavy';     /* 暗+噪+高能 -> 重型电子 */
        return 'sad';                                  /* 暗+谐/低能 -> 伤感 */
      }

      function neonPulse(kind, tt, loud) {
        if (kind === 'heavy') {
          /* 快速闪烁：6.5 倍频 + 高频噪声，响度越高越猛 */
          return 0.50 + 0.50 * Math.abs(Math.sin(tt * 6.5 + Math.sin(tt * 17.0) * 0.6)) * (0.35 + 0.85 * loud);
        }
        if (kind === 'sad') {
          /* 缓慢起伏，几乎不闪 */
          return 0.55 + 0.22 * Math.sin(tt * 0.55);
        }
        /* 轻快：中速轻跳 */
        return 0.74 + 0.26 * Math.sin(tt * 2.2);
      }

      /* continuous neon colour: follows the music instead of snapping between 3 moods. */
      function neonHSFor(slot, tt) {
        const rd = TONE.ready;
        const b = rd ? Math.max(0, Math.min(1, TONE.bright)) : 0.62;
        const tn = rd ? Math.max(0, Math.min(1, TONE.tonal)) : 0.60;
        const en = rd ? Math.max(0, Math.min(1, TONE.energy)) : 0.50;

        /* ---- neon palette discipline: only 3 hues allowed ---- */
        const HUE_CYAN = 0.5000;
        const HUE_MAGENTA = 0.9167;
        const HUE_YELLOW = 0.1444;

        const m6 = ((slot % 6) + 6) % 6;
        let baseH;
        if (m6 === 5) baseH = HUE_YELLOW;
        else if (m6 === 0 || m6 === 2 || m6 === 4) baseH = HUE_CYAN;
        else baseH = HUE_MAGENTA;

        /* music shifts the cyan/magenta balance */
        if (b > 0.70 && m6 === 1) baseH = HUE_CYAN;
        if (b < 0.38 && m6 === 0) baseH = HUE_MAGENTA;

        /* tiny wobble inside the band, no full hue rotation */
        const wob = Math.sin(tt * (0.16 + en * 0.60) + slot * 1.9) * 0.012;
        let h = baseH + wob;
        h = h - Math.floor(h);

        return [h, 0.62 + tn * 0.34, 0.42 + b * 0.30];
      }

      let roadNightState = null;      /* 记录道路是否已按夜景压暗，避免每帧遍历 */

      function updateNightVisibility() {
        const ready = cityNightGroup.children.length > 0;
        const showNight = nightOn && mode === 'city' && ready;
        cityNightGroup.visible = showNight;
        cityDayGroup.visible = !showNight;
        /* 夜景删去树木绿化（街道树/公园都在 natureGroup） */
        if (typeof natureGroup !== 'undefined') natureGroup.visible = mode === 'city' && !showNight;
        /* 地面换深色沥青，否则浅灰地面在夜间看起来像整片发光 */
        if (mode === 'city' && typeof ground !== 'undefined' && PIX.pavingNight) {
          const wantMat = showNight ? PIX.pavingNight : PIX.paving;
          if (ground.material !== wantMat) ground.material = wantMat;
        }
        /* 画布换成科技感深色面板，否则夜景里那块近白板子最亮 */
        if (typeof canvasTop !== 'undefined' && PIX.canvasNight) {
          const wantCv = showNight ? PIX.canvasNight : PIX.canvas;
          if (canvasTop.material !== wantCv) canvasTop.material = wantCv;
        }
        /* 道路（Kenney 浅色路面，且 clone 共享材质）：夜景压暗，否则深色地面上像在发光 */
        if (typeof roadGroup !== 'undefined' && roadNightState !== showNight) {
          roadNightState = showNight;
          const k = showNight ? 0.16 : 1;
          roadGroup.traverse(o => {
            if (!o.isMesh || !o.material || !o.material.color) return;
            const m = o.material;
            if (!m.__roadRGB) m.__roadRGB = [m.color.r, m.color.g, m.color.b];
            if (m.color.setRGB) m.color.setRGB(m.__roadRGB[0] * k, m.__roadRGB[1] * k, m.__roadRGB[2] * k);
          });
        }
        return showNight;
      }

      /* 夜景=重建一套高楼群（只在第一次开夜景时建，之后只切可见性） */
      /* ---- 夜景楼体：赛博平台为主 + 少量 Kenney 摩天楼做远景层次 ---- */
      const NIGHT_BODIES = [
        { u: CYB + 'Cyberpunk Platform.glb', k: 'cyb', hm: [1.05, 1.70], w: [1.95, 2.35] },
        { u: CYB + 'Cyberpunk Platform-dHymLbsOMY.glb', k: 'cyb', hm: [0.90, 1.45], w: [1.90, 2.30] },
        { u: CYB + 'Cyberpunk Platform-ctQ5CDmraQ.glb', k: 'cyb', hm: [0.72, 1.12], w: [1.95, 2.35] },
        { u: CYB + 'Cyberpunk Platform-J3AJSwqmBJ.glb', k: 'cyb', hm: [1.00, 1.55], w: [2.00, 2.40] },
        { u: KN_COM + 'building-skyscraper-a.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
        { u: KN_COM + 'building-skyscraper-c.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
        { u: KN_COM + 'building-skyscraper-e.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
      ];

      /* ---- 楼顶 / 街道配件（Quaternius） ---- */
      const CYB_ROOF = {
        dish: CYB + 'Antenna-OuHQCigiUR.glb',     /* 天线单元 */
        ac: CYB + 'Air Conditioner.glb',        /* 空调机组 */
        acStack: CYB + 'Ac Stacked.glb',             /* 叠置空调 */
        tank: CYB + 'Tank.glb',                   /* 储罐 */
        tv: CYB + 'TV.glb',                     /* 卫星锅 */
        tvTower: CYB + 'TV Tower.glb',               /* 电视塔 */
        comp: CYB + 'Computer Large.glb',         /* 大型机柜 */
        light: CYB + 'Light Square.glb',           /* 方形灯 */
      };
      const CYB_STREET = CYB + 'Streetlight.glb';    /* 路灯（Z 朝上，需立起） */

      /* ---- 精细结构（都放在不穿模的位置） ---- */
      const CYB_DETAIL = {
        cable: CYB + 'Cable Long.glb',   /* 楼间缆线（长 2.51，沿 Z） */
        cableS: CYB + 'Cable.glb',        /* 短缆线（长 0.95） */
        pipe: CYB + 'Pipe.glb',         /* 管道（长 2.44，沿 X） */
        antenna: CYB + 'Antenna.glb',      /* 扁平天线（长 1.66，沿 Z） */
        support: CYB + 'Support Short.glb',/* 支撑梁（长 2.21，沿 Z） */
        door: CYB + 'Door.glb',         /* 舱门（高 1.16，Z 朝上） */
        tank: CYB + 'Tank.glb',
      };

      /* ---- 搭配套件：每栋楼按一种「主题」组合配件，避免乱堆 ---- */
      const ROOF_KITS = [
        ['dish', 'ac', 'acStack'],            /* 通信塔 */
        ['tvTower', 'tv', 'ac'],              /* 电视塔 */
        ['tank', 'tank', 'acStack'],          /* 工业储罐 */
        ['comp', 'ac', 'acStack'],            /* 机房 */
        ['dish', 'tv', 'ac', 'light'],        /* 综合 */
        ['ac', 'acStack'],                    /* 极简 */
      ];
      let nightCityStarted = false;

      /* 赛博朋克招牌（Cyberpunk Signs by Quaternius）；· 13 种招牌模型，随机贴在高楼旁边、离地 0.9~3.4 */
      const nightSpots = [];
      /* 赛博路灯位置（给点光源池用） */
      const NIGHT_LAMP_POS = [];
      /* 地面光斑：径向渐变贴图 + 加法混合。 */
      let lampGlow = null;
      const _ptCol = (typeof THREE !== 'undefined') ? new THREE.Color() : null;
      const _tintCol = (typeof THREE !== 'undefined') ? new THREE.Color() : null;

      /* small concentrated glow texture */
      function makeGlowTexture() {
        try {
          const S = 64;
          const cv = document.createElement('canvas');
          cv.width = cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;
          const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
          grd.addColorStop(0.00, 'rgba(255,255,255,1.00)');
          grd.addColorStop(0.22, 'rgba(255,255,255,0.62)');
          grd.addColorStop(0.55, 'rgba(255,255,255,0.14)');
          grd.addColorStop(1.00, 'rgba(255,255,255,0.00)');
          g.fillStyle = grd;
          g.fillRect(0, 0, S, S);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        } catch (e) { return null; }
      }

      /* lamp-tip glow: Points = always camera-facing, 1 draw call, fixed pixel size */
      function buildNightLampGlow() {
        if (lampGlow || !NIGHT_LAMP_POS.length) return;
        const n = NIGHT_LAMP_POS.length;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          const p = NIGHT_LAMP_POS[i];
          arr[i * 3] = p.x;
          arr[i * 3 + 1] = p.y;
          arr[i * 3 + 2] = p.z;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        const mat = new THREE.PointsMaterial({
          map: makeGlowTexture(),
          size: 7,
          sizeAttenuation: false,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          opacity: 0,
          color: 0xffffff,
        });
        lampGlow = new THREE.Points(geo, mat);
        lampGlow.frustumCulled = false;
        lampGlow.renderOrder = 4;
        lampGlow.visible = false;
        cityNightGroup.add(lampGlow);
        console.info('[night] lamp tip glow: ' + n);
      }
      const SIGN_MATS = [];
      let signsBuilt = false, signsPlaced = 0;

      function signMatFor(slot, base) {
        const i = slot % NEON_N;
        if (SIGN_MATS[i]) return SIGN_MATS[i];
        const m = (base && base.clone) ? base.clone() : base;
        if (!m) return base;
        if (m.metalness !== undefined) m.metalness = 0;
        if (m.roughness !== undefined) m.roughness = 0.55;
        if (m.map) m.emissiveMap = m.map;
        if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
        m.emissiveIntensity = 0;
        m.side = THREE.DoubleSide;
        m.needsUpdate = true;
        SIGN_MATS[i] = m;
        return m;
      }

      /* Night searchlights；Double-layer additive cones on the tallest rooftops. 2 beams sweep at low */
      const BEAM_N = 4;
      const BEAMS = [];
      let beamsBuilt = false;

      function makeBeamTexture() {
        try {
          const cv = document.createElement('canvas');
          cv.width = 8; cv.height = 64;
          const g2 = cv.getContext('2d');
          if (!g2) return null;
          const grd = g2.createLinearGradient(0, 0, 0, 64);
          grd.addColorStop(0.00, 'rgba(255,255,255,0.95)');
          grd.addColorStop(0.22, 'rgba(255,255,255,0.58)');
          grd.addColorStop(0.58, 'rgba(255,255,255,0.22)');
          grd.addColorStop(1.00, 'rgba(255,255,255,0.00)');
          g2.fillStyle = grd;
          g2.fillRect(0, 0, 8, 64);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          if (THREE.RepeatWrapping !== undefined) t.wrapS = THREE.RepeatWrapping;
          t.needsUpdate = true;
          return t;
        } catch (e) { return null; }
      }

      function buildSearchlights() {
        if (beamsBuilt || !nightSpots.length) return;
        beamsBuilt = true;
        const tex = makeBeamTexture();

        /* tallest rooftops */
        const sorted = nightSpots.slice().sort((a, b) =>
          ((b.boxTop || b.top) - (a.boxTop || a.top)));
        const picks = sorted.slice(0, BEAM_N);

        for (let i = 0; i < picks.length; i++) {
          const sp = picks[i];
          const roofY = (typeof sp.boxTop === 'number') ? sp.boxTop : sp.top;
          let itemTop = sp.top + 0.90;
          const items = sp.roofItems || [];
          for (let q = 0; q < items.length; q++) {
            const tq = items[q];
            if (typeof tq.top === 'number' && tq.top > itemTop) itemTop = tq.top;
          }
          const y = Math.max(roofY + 0.45, itemTop + 0.30);

          const pivot = new THREE.Group();
          const side = (i % 2 === 0) ? 1 : -1;
          pivot.position.set(sp.x + side * sp.half * 0.55, y, sp.z);
          const tilt = new THREE.Group();
          tilt.rotation.x = -0.95;
          pivot.add(tilt);

          const mkBeam = (rad) => {
            const geo = new THREE.ConeGeometry(rad, 1, 20, 1, true);
            geo.translate(0, 0.5, 0);                 /* base at origin, tip at +1 */
            const mat = new THREE.MeshBasicMaterial({
              map: tex,
              transparent: true,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              side: THREE.DoubleSide,
              fog: true,
              opacity: 0,
            });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.frustumCulled = false;
            return mesh;
          };
          const outer = mkBeam(1.70);
          const inner = mkBeam(0.45);
          tilt.add(outer);
          tilt.add(inner);

          pivot.userData.isBeam = true;
          cityNightGroup.add(pivot);
          BEAMS.push({
            pivot: pivot, tilt: tilt, outer: outer, inner: inner, sp: sp,
            fade: 0,
            baseAz: h1(i * 7.1 + 2.3) * Math.PI * 2,
            phase: h1(i * 3.3 + 5.7) * Math.PI * 2,
            len: 12.0 + h1(i * 9.1 + 4.4) * 4.0,
          });
        }
        console.info('[night] searchlights ' + BEAMS.length +
          ' (base ' + Math.min(2, BEAMS.length) + ', chorus max ' + BEAMS.length + ')');
      }

      function buildSigns() {
        if (signsBuilt) return;
        signsBuilt = true;
        if (!nightSpots.length) return;

        const loader = new GLTFLoader();
        Promise.all([
          loader.loadAsync(CYB + 'Cyberpunk Signs.glb'),
          loader.loadAsync(CYB + 'Cyberpunk Platform.glb').catch(() => null),
          loader.loadAsync(CYB + 'Support Short.glb').catch(() => null),
        ]).then(([g, gPlat, gSup]) => {
          const holder = g.scene.children[0] || g.scene;
          const signNodes = holder.children.slice();
          if (!signNodes.length) { console.warn('[night] sign model empty'); return; }

          const platProto = gPlat ? (gPlat.scene.children[0] || gPlat.scene) : null;
          const supProto = gSup ? (gSup.scene.children[0] || gSup.scene) : null;

          const spots = nightSpots;
          const sz3 = new THREE.Vector3();
          const ctr3 = new THREE.Vector3();

          const PLAT_W = 1.06;                       /* \u5e95\u5ea7\u5bbd\u5ea6\uff08\u5fc5\u987b < 2*minHalf\uff09 */
          const PLAT_HALF = PLAT_W * 0.5;

          const measure = (o) => {
            o.updateMatrixWorld(true);
            const bb = new THREE.Box3().setFromObject(o);
            bb.getSize(sz3);
            return sz3;
          };
          /* \u5e95\u9762\u4e2d\u5fc3\u5f52\u5230\u539f\u70b9 */
          const groundAndCenter = (o) => {
            o.updateMatrixWorld(true);
            const bb = new THREE.Box3().setFromObject(o);
            bb.getCenter(ctr3);
            o.position.x -= ctr3.x;
            o.position.y -= bb.min.y;
            o.position.z -= ctr3.z;
            return bb;
          };
          /* \u5468\u56f4\u5efa\u7b51\u5bc6\u5ea6\uff08\u534a\u5f84 3.4 */
          const densityOf = (x, z, skip) => {
            let n = 0;
            for (let k = 0; k < spots.length; k++) {
              if (k === skip) continue;
              const dx = spots[k].x - x, dz = spots[k].z - z;
              if (dx * dx + dz * dz <= 3.4 * 3.4) n++;
            }
            return n;
          };
          const darken = (root) => {
            root.traverse(o => {
              if (!o.isMesh || !o.material) return;
              const m = o.material;
              if (m.metalness !== undefined && m.metalness > 0.15) m.metalness = 0.15;
              if (m.roughness !== undefined) m.roughness = Math.min(0.80, Math.max(0.40, m.roughness));
              o.castShadow = false;
              o.receiveShadow = false;
            });
          };

          const SIGN_GAP = 4.00;              /* 相邻灯牌最小间距，直接消除堆叠 */
          const placedPts = [];
          let placed = 0, dense = 0, thinned = 0;

          const placeOne = (sp, i, maxDens, thinMax) => {
            if (h1(i * 7.3 + 1.1) > 0.90) return;

            /* ---- \u53ea\u4fdd\u7559\u5efa\u7b51\u8f83\u5c11\u7684\u533a\u57df ---- */
            if (densityOf(sp.x, sp.z, i) > maxDens) { dense++; return; }
            if (h1(i * 13.1 + 6.7) > thinMax) { thinned++; return; }
            /* 与已放灯牌保持最小间距，避免成片重叠 */
            for (let q = 0; q < placedPts.length; q++) {
              const pp = placedPts[q];
              const ddx = pp.x - sp.x, ddz = pp.z - sp.z;
              if (Math.sqrt(ddx * ddx + ddz * ddz) < SIGN_GAP) { thinned++; return; }
            }

            const si = Math.floor(h1(i * 3.9 + 2.7) * signNodes.length) % signNodes.length;
            let clone;
            try { clone = signNodes[si].clone(true); } catch (e) { return; }
            if (!clone) return;

            /* ---- \u5c3a\u5bf8 ---- */
            let ox = 1, oy = 1, oz = 1;
            try {
              measure(clone);
              ox = Math.max(0.001, sz3.x);
              oy = Math.max(0.001, sz3.y);
              oz = Math.max(0.001, sz3.z);
            } catch (e) { }
            const maxO = Math.max(ox, oy, oz);
            /* \u706f\u724c\u6700\u5927\u5c3a\u5bf8 0.80~1.15\uff1a\u5916\u63a5\u534a\u5f84 <= */
            const target = 0.68 + h1(i * 5.7 + 4.3) * 0.28;
            const f = target / maxO;
            const sw = ox * f, sh = oy * f, sd = oz * f;

            /* ---- \u88c5\u914d\u6302\u5728\u697c\u9876\uff1aplatform -> \u652f\u67b6 -> \u706f\u724c ---- */
            const roofY = (typeof sp.boxTop === 'number') ? sp.boxTop : sp.top;
            const roofItemsTmp = sp.roofItems || [];
            let itemTop = sp.top + 0.90;
            for (let q = 0; q < roofItemsTmp.length; q++) {
              const tq = roofItemsTmp[q];
              if (typeof tq.top === 'number' && tq.top > itemTop) itemTop = tq.top;
            }
            /* 平台底面必须高于楼体最高点和所有屋顶杂物 */
            const platY = Math.max(roofY + 0.02, itemTop + 0.08);

            const items = sp.roofItems || [];
            const mastR = 0.10;
            let mx = sp.x, mz = sp.z, mastOK = true;
            if (items.length) {
              mastOK = false;
              for (let cand = 0; cand < 12 && !mastOK; cand++) {
                const ca = (cand / 12) * Math.PI * 2;
                const cr = (cand === 0) ? 0 : Math.max(0.06, (sp.half - mastR) * 0.80);
                const tx = sp.x + Math.cos(ca) * cr, tz = sp.z + Math.sin(ca) * cr;
                let hit = false;
                for (let q = 0; q < items.length; q++) {
                  const it = items[q];
                  const ddx = it.x - tx, ddz = it.z - tz;
                  if (Math.sqrt(ddx * ddx + ddz * ddz) < it.r + mastR + 0.06) { hit = true; break; }
                }
                if (!hit) { mx = tx; mz = tz; mastOK = true; }
              }
            }
            if (!mastOK) { thinned++; return; }

            const wrap = new THREE.Group();
            wrap.position.set(mx, platY, mz);

            let platTop = 0;
            if (platProto) {
              const pb = platProto.clone(true);
              const bbP = groundAndCenter(pb);
              const sP = new THREE.Vector3(); bbP.getSize(sP);
              const fP = PLAT_W / Math.max(0.001, Math.max(sP.x, sP.z));
              pb.scale.multiplyScalar(fP);
              platTop = sP.y * fP;
              darken(pb);
              wrap.add(pb);
            }

            /* \u652f\u67b6\uff1a\u4ece\u5e95\u5ea7\u9876\u9762\u5411\u4e0a\u5ef6\u4f38 */
            if (supProto) {
              const mb = supProto.clone(true);
              groundAndCenter(mb);
              mb.updateMatrixWorld(true);
              const bbM = new THREE.Box3().setFromObject(mb);
              const sM = new THREE.Vector3(); bbM.getSize(sM);
              const LM = Math.max(0.001, sM.z);
              const needM = Math.max(0.02, platY - roofY);
              const barM = new THREE.Group();
              mb.scale.set(1, 1, needM / LM);
              mb.rotation.x = -Math.PI / 2;
              barM.add(mb);
              barM.position.y = -(needM * 0.5);
              darken(barM);
              wrap.add(barM);
            }
            const strutLen = 0.45 + h1(i * 4.1 + 8.3) * 0.75;
            const signBottom = platTop + strutLen;
            if (supProto) {
              const st = supProto.clone(true);
              groundAndCenter(st);
              st.updateMatrixWorld(true);
              const bbS = new THREE.Box3().setFromObject(st);
              const sS = new THREE.Vector3(); bbS.getSize(sS);
              const L = Math.max(0.001, sS.z);
              const need = Math.max(0.22, signBottom - platTop);
              const bar = new THREE.Group();
              st.scale.set(1, 1, need / L);
              st.rotation.x = -Math.PI / 2;
              bar.add(st);
              bar.position.y = platTop + need * 0.5;
              darken(bar);
              wrap.add(bar);
            }

            /* \u706f\u724c\uff1a\u5750\u5728\u652f\u67b6\u9876\u7aef */
            const signWrap = new THREE.Group();
            signWrap.add(clone);
            clone.updateMatrixWorld(true);
            const bbC = new THREE.Box3().setFromObject(clone);
            const cC = new THREE.Vector3(); bbC.getCenter(cC);
            clone.position.sub(cC);
            signWrap.scale.setScalar(f);
            signWrap.rotation.y = Math.atan2(sp.x, sp.z) + (h1(i * 8.9 + 5.3) - 0.5) * 0.45;
            signWrap.position.y = signBottom + sh * 0.5;
            wrap.add(signWrap);

            const slot = Math.floor(h1(i * 11.7 + 9.1) * NEON_N);
            clone.traverse(o => {
              if (!o.isMesh || !o.material) return;
              o.castShadow = false;
              o.receiveShadow = false;
              if (o.material.map) {
                o.material = signMatFor(slot, o.material);
              } else {
                if (o.material.metalness !== undefined) o.material.metalness = 0;
                if (o.material.roughness !== undefined) o.material.roughness = 1;
              }
            });

            placedPts.push({ x: sp.x, z: sp.z });
            wrap.userData.isSign = true;
            wrap.userData.signBase = platTop > 0;
            cityNightGroup.add(wrap);
            placed++;
          };

          /* \u7b2c\u4e00\u8f6e\uff1a\u4ec5\u5efa\u7b51\u7a00\u758f\u5904\uff08\u5bc6\u5ea6<=2\uff09 + 55% */
          spots.forEach((sp, i) => placeOne(sp, i, 2, 0.62));
          /* \u515c\u5e95\uff1a\u4e00\u5757\u90fd\u6ca1\u653e\u4e0b\u65f6\u653e\u5bbd */
          if (placed === 0) {
            console.warn('[night] signs: strict pass placed 0, relaxing');
            dense = 0; thinned = 0;
            spots.forEach((sp, i) => placeOne(sp, i, 4, 0.78));
          }

          signsPlaced = placed;
          console.info('[night] signs ' + placed + ' (models ' + signNodes.length +
            ', dense ' + dense + ', thinned ' + thinned +
            ', platform ' + (platProto ? 'yes' : 'no') +
            ', strut ' + (supProto ? 'yes' : 'no') + ')');
        }).catch(e => console.warn('[night] sign build failed', e && e.message));
      }

      /* ---------- 几何辅助 ---------- */
      const _m3 = new THREE.Vector3();
      function measureOf(obj) {
        obj.updateMatrixWorld(true);
        const bb = new THREE.Box3().setFromObject(obj);
        const sz = new THREE.Vector3();
        bb.getSize(sz);
        return { bb, sz };
      }

      /* 楼体：按占地归一化到 targetW，底部对齐 y=0；再乘竖向拉伸 hMul */
      function fitBody(protoScene, targetW, hMul) {
        const c = protoScene.clone(true);
        const { bb, sz } = measureOf(c);
        const foot = Math.max(sz.x, sz.z) || 1;
        const f = targetW / foot;
        const fh = f * hMul;
        bb.getCenter(_m3);
        c.position.set(-_m3.x, -bb.min.y, -_m3.z);
        const wrap = new THREE.Group();
        wrap.add(c);
        wrap.scale.set(f, fh, f);
        return { wrap, w: sz.x * f, h: sz.y * fh, d: sz.z * f };
      }

      /* 配件：自动判断 Y-up / Z-up；先摆正再测量，然后居中缩放；（顺序很重要：先居中再旋转会让旋转后的包围盒偏心，导致配件扎进楼里） */
      function fitProp(protoScene, targetH) {
        const c = protoScene.clone(true);
        let m = measureOf(c);
        if (m.sz.z > m.sz.y * 1.6) {
          c.rotation.x = -Math.PI / 2;      /* Z 朝上 -> 立起来 */
          c.updateMatrixWorld(true);
          m = measureOf(c);                 /* 摆正后重新测量 */
        }
        const bb = m.bb, sz = m.sz;
        const maxDim = Math.max(sz.x, sz.y, sz.z) || 1;
        /* 按最大维度归一化：保证任何方向都不超过 target，配件不会互相压叠 */
        const f = targetH / maxDim;
        bb.getCenter(_m3);
        c.position.set(-_m3.x, -_m3.y, -_m3.z);   /* 摆正后居中 */
        const wrap = new THREE.Group();
        wrap.add(c);
        wrap.scale.setScalar(f);
        return { wrap, h: sz.y * f };               /* 摆正后 Y 就是高度 */
      }

      /* 给 wrap 内所有 mesh 换夜景发光材质 */
      function nightify(root, pack, slot, shadow) {
        root.traverse(o => {
          if (!o.isMesh) return;
          o.castShadow = !!shadow;
          o.receiveShadow = true;
          if (!o.userData) o.userData = {};
          if (!o.userData.baseMat) o.userData.baseMat = o.material;
          o.material = nightMaterial(pack, o.material, slot);
        });
      }

      /* ---------- 精细结构：楼间缆线 / 外墙舱门 / 楼顶立管 / 天线 / 支撑梁 ---------- */
      /* 通用：先旋转再测量居中，按最大维度归一化 */
      function makeDetail(protoScene, targetMax, rx, rz) {
        const c = protoScene.clone(true);
        if (rx) c.rotation.x = rx;
        if (rz) c.rotation.z = rz;
        c.updateMatrixWorld(true);
        const { bb, sz } = measureOf(c);
        const maxDim = Math.max(sz.x, sz.y, sz.z) || 1;
        const f = targetMax / maxDim;
        bb.getCenter(_m3);
        c.position.set(-_m3.x, -_m3.y, -_m3.z);
        const wrap = new THREE.Group();
        wrap.add(c);
        wrap.scale.setScalar(f);
        return { wrap, w: sz.x * f, h: sz.y * f, d: sz.z * f };
      }

      /* 兜底：任何精细结构若与某栋楼的 AABB 相交，直接丢弃 */
      function detailBlocked(wrap) {
        try {
          wrap.updateMatrixWorld(true);
          const b = new THREE.Box3().setFromObject(wrap);
          const M = 0.002;
          for (const sp of nightSpots) {
            const a = sp.boxAABB;
            if (!a) continue;
            if (b.min.x < a.x1 - M && a.x0 < b.max.x - M &&
              b.min.y < a.y1 - M && a.y0 < b.max.y - M &&
              b.min.z < a.z1 - M && a.z0 < b.max.z - M) return true;
          }
        } catch (e) { }
        return false;
      }

      /* background: a few small drones hovering above rooftops (0.85~1.40, deliberately small) */
      function buildNightRobots() {
        if (!ROBOT_PROTOS || !ROBOT_PROTOS.length) return 0;
        let n = 0;
        for (let i = 0; i < nightSpots.length; i += 2) {
          if (h1(i * 4.7 + 1.3) > 0.50) continue;
          const sp = nightSpots[i];
          try {
            const proto = ROBOT_PROTOS[Math.floor(h1(i * 9.1) * ROBOT_PROTOS.length) % ROBOT_PROTOS.length];
            const d = makeDetail(proto, 0.85 + h1(i * 6.7) * 0.55, 0, 0);
            if (!d) continue;
            const wrap = new THREE.Group();
            const ro = sp.half * 0.55;
            const ra = h1(i * 2.9) * Math.PI * 2;
            wrap.position.set(
              sp.x + Math.cos(ra) * ro,
              (sp.boxTop || sp.top) + 0.50 + h1(i * 5.1) * 0.95,
              sp.z + Math.sin(ra) * ro
            );
            wrap.rotation.y = h1(i * 7.3) * Math.PI * 2;
            wrap.add(d.wrap);
            wrap.userData.isRobot = true;
            nightify(wrap, 'cyb', 0, false);
            cityNightGroup.add(wrap);
            n++;
          } catch (e) { }
        }
        return n;
      }

      function buildNightDetails(P) {
        const cnt = { cable: 0, door: 0, pipe: 0, ant: 0, beam: 0 };
        let skipped = 0;
        const N = nightSpots.length;
        const YAX = null;

        /* ---------- ① 楼间缆线：连最近邻的楼，端点落在两楼外表面 ---------- */
        const cableProto = P[CYB_DETAIL.cable];
        const cableSProto = P[CYB_DETAIL.cableS];
        if (cableProto) {
          for (let a = 0; a < N; a++) {
            const A = nightSpots[a];
            let best = -1, bestD = 1e18;
            for (let b = 0; b < N; b++) {
              if (b === a) continue;
              const dx = nightSpots[b].x - A.x, dz = nightSpots[b].z - A.z;
              const dd = dx * dx + dz * dz;
              if (dd < bestD) { bestD = dd; best = b; }
            }
            if (best < 0) continue;
            if (h1(a * 5.3 + 2.1) > 0.58) continue;
            const B = nightSpots[best];
            const dist = Math.sqrt(bestD);
            if (dist < 1.6 || dist > 5.4) continue;
            const ux = (B.x - A.x) / dist, uz = (B.z - A.z) / dist;
            /* AABB 支撑函数：沿任意方向的真实外表面距离 */
            const extA = Math.abs(ux) * (A.boxHx || A.half) + Math.abs(uz) * (A.boxHz || A.half);
            const extB = Math.abs(ux) * (B.boxHx || B.half) + Math.abs(uz) * (B.boxHz || B.half);
            const sx = A.x + ux * (extA + 0.14), sz = A.z + uz * (extA + 0.14);
            const ex = B.x - ux * (extB + 0.14), ez = B.z - uz * (extB + 0.14);
            const span = Math.hypot(ex - sx, ez - sz);
            if (span < 0.6) continue;
            const proto = (span < 2.4 && cableSProto) ? cableSProto : cableProto;
            const d = makeDetail(proto, span, 0, 0);
            if (!d) continue;
            const wrap = new THREE.Group();
            /* 高度取两楼较矮者上部，缆线走空中不碰楼 */
            wrap.position.set((sx + ex) / 2, Math.min(A.top, B.top) * 0.80 + 0.22, (sz + ez) / 2);
            wrap.rotation.y = Math.atan2(ux, uz);
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else { cityNightGroup.add(wrap); cnt.cable++; }
          }
        }

        /* ---------- ② 外墙舱门：贴在楼体外侧、地面高度，只占 0.10 厚 ---------- */
        const doorProto = P[CYB_DETAIL.door];
        if (doorProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 7.1 + 3.3) > 0.62) continue;
            const d = makeDetail(doorProto, 1.05 + h1(i * 2.7) * 0.45, -Math.PI / 2, 0);
            if (!d) continue;
            const faceRot = Math.atan2(sp.x, sp.z) + (h1(i * 9.7) - 0.5) * 0.6;
            const ux = Math.sin(faceRot), uz = Math.cos(faceRot);
            const ext = Math.abs(ux) * (sp.boxHx || sp.half) + Math.abs(uz) * (sp.boxHz || sp.half);
            const off = ext + Math.max(d.w, d.d) * 0.5 + 0.06;
            if (off + Math.max(d.w, d.d) * 0.5 > GS * 0.96) continue;
            const wrap = new THREE.Group();
            wrap.position.set(
              sp.x + Math.sin(faceRot) * off,
              d.h * 0.5 + 0.02,
              sp.z + Math.cos(faceRot) * off
            );
            wrap.rotation.y = faceRot;
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else { cityNightGroup.add(wrap); cnt.door++; }
          }
        }

        /* ---------- ③ 楼顶立管：站在屋顶靠内圈，不与配件重叠 ---------- */
        const pipeProto = P[CYB_DETAIL.pipe];
        if (pipeProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 11.9 + 4.1) > 0.55) continue;
            const h = 1.70 + h1(i * 3.7 + 1.1) * 0.95;      /* 1.70 ~ 2.65 */
            const d = makeDetail(pipeProto, h, 0, Math.PI / 2);   /* X 轴立起来 */
            if (!d) continue;
            const rr = (sp.boxHalf || sp.half) * (0.72 + h1(i * 6.3) * 0.18);
            const ang = h1(i * 8.1 + 7.7) * Math.PI * 2;
            const px = sp.x + Math.cos(ang) * rr, pz = sp.z + Math.sin(ang) * rr;
            /* 立管底在屋顶，顶部在楼顶上方 */
            const wrap = new THREE.Group();
            wrap.position.set(px, (sp.boxTop || sp.top) + d.h * 0.5 + 0.01, pz);
            wrap.rotation.y = h1(i * 4.9) * Math.PI * 2;
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else {
              if (sp.roofItems) sp.roofItems.push({
                x: px, z: pz, r: Math.max(d.w, d.d) * 0.5,
                top: (sp.boxTop || sp.top) + d.h
              });
              cityNightGroup.add(wrap); cnt.pipe++;
            }
          }
        }

        /* ---------- ④ 楼顶扁平天线：细高杆 ---------- */
        const antProto = P[CYB_DETAIL.antenna];
        if (antProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 13.7 + 5.5) > 0.45) continue;
            const h = 1.10 + h1(i * 6.9) * 0.90;
            const d = makeDetail(antProto, h, -Math.PI / 2, 0);   /* Z 轴立起来 */
            if (!d) continue;
            const rr = (sp.boxHalf || sp.half) * (0.20 + h1(i * 9.3) * 0.35);
            const ang = h1(i * 2.3 + 8.9) * Math.PI * 2;
            const wrap = new THREE.Group();
            wrap.position.set(sp.x + Math.cos(ang) * rr, (sp.boxTop || sp.top) + d.h * 0.5 + 0.01, sp.z + Math.sin(ang) * rr);
            wrap.rotation.y = h1(i * 3.1) * Math.PI * 2;
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else {
              if (sp.roofItems) sp.roofItems.push({
                x: wrap.position.x, z: wrap.position.z,
                r: Math.max(d.w, d.d) * 0.5,
                top: (sp.boxTop || sp.top) + d.h
              });
              cityNightGroup.add(wrap); cnt.ant++;
            }
          }
        }

        /* ---------- ⑤ 屋顶支撑梁：横铺在楼顶边缘 ---------- */
        const beamProto = P[CYB_DETAIL.support];
        if (beamProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 17.3 + 6.7) > 0.40) continue;
            const len = Math.min(sp.half * 1.7, 2.6);
            const d = makeDetail(beamProto, len, 0, 0);
            if (!d) continue;
            const t = h1(i * 5.7 + 2.3);
            /* 贴着楼顶一侧边缘 */
            const off = (sp.boxHalf || sp.half) * 0.62;
            const ang = (Math.floor(t * 4) / 4) * Math.PI * 2 + Math.PI / 4;
            const wrap = new THREE.Group();
            wrap.position.set(sp.x + Math.cos(ang) * off, (sp.boxTop || sp.top) + d.h * 0.5 + 0.02, sp.z + Math.sin(ang) * off);
            wrap.rotation.y = ang + Math.PI / 2;
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else {
              if (sp.roofItems) sp.roofItems.push({
                x: wrap.position.x, z: wrap.position.z,
                r: Math.max(d.w, d.d) * 0.5,
                top: (sp.boxTop || sp.top) + d.h
              });
              cityNightGroup.add(wrap); cnt.beam++;
            }
          }
        }

        console.info('[夜景] 精细结构 · 缆线 ' + cnt.cable + ' · 舱门 ' + cnt.door +
          ' · 立管 ' + cnt.pipe + ' · 天线 ' + cnt.ant + ' · 支撑梁 ' + cnt.beam +
          (skipped ? ' · 避让丢弃 ' + skipped : ''));
      }

      function buildNightCity() {
        if (nightCityStarted) return;
        nightCityStarted = true;
        const loader = new GLTFLoader();

        loadColormaps().then(() => {
          const urls = [];
          for (const b of NIGHT_BODIES) urls.push(b.u);
          for (const k in CYB_ROOF) urls.push(CYB_ROOF[k]);
          for (const k in CYB_DETAIL) urls.push(CYB_DETAIL[k]);
          urls.push(CYB_STREET);

          Promise.all(urls.map(u => loader.loadAsync(u).then(g => [u, g.scene]).catch(() => [u, null])))
            .then(pairs => {
              const P = {};
              for (const [u, sc] of pairs) if (sc) P[u] = sc;

              /* ---------- 楼体 ---------- */
              for (let i = GRID_LO; i <= GRID_HI; i++) {
                for (let j = GRID_LO; j <= GRID_HI; j++) {
                  const cx = (i + 0.5) * GS, cz = (j + 0.5) * GS;
                  if (Math.abs(cx) < GS && Math.abs(cz) < GS) continue;
                  if (inViewCorridor(cx, cz)) continue;
                  if (h1(i * 13.1 + j * 7.3) > 0.58) continue;   /* 留些空地，楼更疏朗 */

                  const def = NIGHT_BODIES[Math.floor(h1(i * 17.3 + j * 23.9) * NIGHT_BODIES.length) % NIGHT_BODIES.length];
                  const proto = P[def.u];
                  if (!proto) continue;

                  const tW = def.w[0] + h1(i * 4.7 + j * 8.3) * (def.w[1] - def.w[0]);
                  const hMul = def.hm[0] + h1(i * 6.1 + j * 2.9) * (def.hm[1] - def.hm[0]);
                  const rot = (h1(i * 2.9 + j * 1.7) > 0.5 ? 0 : Math.PI / 2)
                    + (h1(i * 5.3 + j * 3.1) - 0.5) * 0.20;

                  const fit = fitBody(proto, tW, hMul);
                  const slot = Math.floor(h1(i * 31.7 + j * 11.3) * NEON_N);
                  nightify(fit.wrap, def.k, slot, true);

                  const wrap = new THREE.Group();
                  wrap.position.set(cx, 0, cz);
                  wrap.rotation.y = rot;
                  wrap.add(fit.wrap);
                  wrap.userData.isBody = true;
                  cityNightGroup.add(wrap);

                  /* 旋转后的真实世界 AABB：精细结构避让必须用它，不能用旋转前的 half */
                  let boxHx = Math.max(fit.w, fit.d) * 0.5;
                  let boxHz = boxHx;
                  let boxTop = fit.h;
                  try {
                    wrap.updateMatrixWorld(true);
                    const wbb = new THREE.Box3().setFromObject(wrap);
                    boxHx = (wbb.max.x - wbb.min.x) * 0.5;
                    boxHz = (wbb.max.z - wbb.min.z) * 0.5;
                    boxTop = wbb.max.y;
                  } catch (e) { }
                  const boxHalf = Math.max(boxHx, boxHz);

                  const spot = {
                    x: cx, z: cz, rot: rot,
                    half: Math.max(fit.w, fit.d) * 0.5,
                    top: fit.h,
                    boxHalf: boxHalf, boxHx: boxHx, boxHz: boxHz, boxTop: boxTop,
                    boxAABB: {
                      x0: cx - boxHx, x1: cx + boxHx, y0: 0, y1: boxTop,
                      z0: cz - boxHz, z1: cz + boxHz
                    },
                    w: fit.w, d: fit.d,
                    slot: slot,
                    roofItems: [],
                  };
                  nightSpots.push(spot);
                }
              }

              /* ---------- 楼顶配件（主题套件） ---------- */
              let propN = 0;
              nightSpots.forEach((sp, idx) => {
                const kit = ROOF_KITS[Math.floor(h1(idx * 3.7 + 5.1) * ROOF_KITS.length) % ROOF_KITS.length];
                const cnt = Math.min(kit.length, 1 + Math.floor(h1(idx * 9.3 + 2.7) * 3));
                for (let t = 0; t < cnt; t++) {
                  const key = kit[t];
                  const proto = P[CYB_ROOF[key]];
                  if (!proto) continue;
                  const targetH = 0.40 + h1(idx * 7.7 + t * 3.1) * 0.45;   /* 0.40~0.85 高（招牌在其上方） */
                  const fit = fitProp(proto, targetH);
                  if (!fit) continue;
                  /* 环形均布：cnt 件配件均匀撒在楼顶一圈，互不重叠 */
                  const a = (t + 0.5) / cnt * Math.PI * 2 + h1(idx * 11.3) * 0.9 + 0.4;
                  const rr = (cnt === 1) ? sp.half * 0.18 : Math.max(0.10, sp.half * 0.52);
                  const wrap = new THREE.Group();
                  wrap.position.set(
                    sp.x + Math.cos(a) * rr,
                    sp.top + fit.h * 0.5,
                    sp.z + Math.sin(a) * rr
                  );
                  if (sp.roofItems) {
                    sp.roofItems.push({
                      x: sp.x + Math.cos(a) * rr, z: sp.z + Math.sin(a) * rr,
                      r: Math.max(fit.w, fit.d) * 0.5, top: sp.top + fit.h
                    });
                  }
                  wrap.rotation.y = h1(idx * 5.9 + t * 8.1) * Math.PI * 2;
                  wrap.add(fit.wrap);
                  wrap.userData.isProp = true;
                  nightify(wrap, 'cyb', sp.slot, false);
                  cityNightGroup.add(wrap);
                  propN++;
                }
              });

              /* ---------- 街道赛博路灯（替代被删掉的绿化） ---------- */
              let lightN = 0;
              const lightProto = P[CYB_STREET];
              if (lightProto) {
                /* 放在道路中心线上：离最近楼中心 1.60，楼半宽 <=1.20，必然不穿模 */
                for (const L of ROAD_LINES) {
                  for (let k = GRID_LO; k <= GRID_HI; k++) {
                    const tt = (k + 0.5) * GS;
                    {
                      for (const pair of [[L, tt], [tt, L]]) {
                        if (h1(pair[0] * 3.1 + pair[1] * 7.7) > 0.50) continue;
                        /* 离任何楼太近就跳过：分轴判定，与 AABB 重叠一致 */
                        let tooClose = false;
                        for (const sp2 of nightSpots) {
                          const need = sp2.half + 0.32;
                          if (Math.abs(pair[0] - sp2.x) < need && Math.abs(pair[1] - sp2.z) < need) {
                            tooClose = true; break;
                          }
                        }
                        if (tooClose) continue;
                        const fit = fitProp(lightProto, 1.20);
                        if (!fit) continue;
                        const wrap = new THREE.Group();
                        wrap.position.set(pair[0], fit.h * 0.5, pair[1]);
                        NIGHT_LAMP_POS.push({ x: pair[0], y: fit.h * 0.95, z: pair[1] });
                        wrap.rotation.y = h1(pair[0] * 1.7 + pair[1] * 4.9) * Math.PI * 2;
                        wrap.add(fit.wrap);
                        wrap.userData.isLamp = true;
                        nightify(wrap, 'cyb', 0, false);
                        cityNightGroup.add(wrap);
                        lightN++;
                      }
                    }
                  }
                }
              }

              console.info('[夜景] 赛博楼群 ' + nightSpots.length + ' 栋（平台+摩天楼）· ' +
                propN + ' 件楼顶配件 · ' + lightN + ' 盏街灯');
              /* 装饰件各自兜底：任何一个抛错都不该拖垮整座夜城 */
              try { buildNightDetails(P); } catch (e) { console.error('[night] details failed', e); }
              loadRobots(new GLTFLoader()).then(() => {
                const rn = buildNightRobots();
                console.info('[night] patrol mechs: ' + rn);
              }).catch(e => console.warn('[night] robots failed', e && e.message));
              try { buildSigns(); } catch (e) { console.error('[night] signs failed', e); }
              try { buildSearchlights(); } catch (e) { console.error('[night] beams failed', e); }
              console.info('[night] ready: bodies=' + cityNightGroup.children.length +
                ' mats=' + NIGHT_MAT.size);
            })
            .catch(e => {
              /* 载入或构建失败：复位守卫，下一次进夜景可以重试 */
              console.error('[night] build failed, will retry on next toggle', e);
              nightCityStarted = false;
            });
        }).catch(e => {
          console.error('[night] colormaps failed', e);
          nightCityStarted = false;
        });
      }

      function updateNight(dt) {
        NIGHT.time += dt;
        const want = nightOn && mode === 'city' ? 1 : 0;
        NIGHT.t += (want - NIGHT.t) * (1 - Math.exp(-dt * 2.2));

        const on = NIGHT.t > 0.015;
        if (nightOn && mode === 'city') { buildNightCity(); ensureNightSkyTex(); }
        const shown = updateNightVisibility();
        if (rimLight) rimLight.intensity = 0;   /* 白天归零，夜景分支里再赋 */
        /* 非夜景：绘制物的体块自发光 / 轮廓 / 信标一律熄灭（否则会残留在场景里） */
        if (penBeacon) penBeacon.visible = false;
        for (let pi = 0; pi < PEN.length; pi++) {
          const pp = PEN[pi];
          if (!pp) continue;
          if (pp.bodyMats) {
            for (let bi = 0; bi < pp.bodyMats.length; bi++) {
              if (pp.bodyMats[bi]) pp.bodyMats[bi].emissiveIntensity = 0;
            }
          }
          if (pp.edges) {
            for (let ei = 0; ei < pp.edges.length; ei++) {
              const e2 = pp.edges[ei];
              if (!e2) continue;
              if (e2.mat) e2.mat.opacity = 0;
              if (e2.obj) e2.obj.visible = false;
            }
          }
        }
        if (!on) return;

        const tt = NIGHT.time;
        /* ?neonpulse=off -> 亮度固定；色相仍由 neonHSFor 按音乐缓慢呼吸 */
        const pulse = NEON_PULSE ? neonPulse(neonMood(), tt, AVG.loud) : NEON_PULSE_BASE;
        const inten = pulse * NIGHT.t * 0.85;

        for (const m of NIGHT_MAT.values()) {
          /* Kenney 窗户：遮罩自发光，颜色/亮度逐帧跟随音乐 */
          if (m.__win) {            
            const wE = TONE.ready ? Math.max(0, Math.min(1, TONE.energy)) : 0.5;
            /* 窗户霓虹色板：青 / 冰蓝 / 紫 / 品红 / 琥珀黄 */
            const WIN_HUES = [0.5000, 0.6200, 0.7500, 0.9167, 0.1444];
            const wslot = ((m.__slot || 0) % WIN_HUES.length + WIN_HUES.length) % WIN_HUES.length;
            let wh = WIN_HUES[wslot] + Math.sin(tt * (0.10 + wE * 0.30) + wslot * 1.7) * 0.020;
            wh = wh - Math.floor(wh);
            /* 同色相的楼也错开饱和度 / 明度 */
            const wsat = Math.min(0.95, 0.80 + (wslot % 3) * 0.05);
            const wlig = Math.min(0.72, 0.56 + (wslot % 2) * 0.07);
            if (m.emissive && m.emissive.setHSL) m.emissive.setHSL(wh, wsat, wlig);
            else if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
            m.emissiveIntensity = (0.45 + 0.75 * pulse) * NIGHT.t * 1.45;
            continue;
          }
          const k = (m.__emisK || 0);
          if (k <= 0) { m.emissiveIntensity = 0; continue; }
          if (m.__neon) {
            const hs = neonHSFor(m.__slot || 0, tt);
            if (m.emissive && m.emissive.setHSL) m.emissive.setHSL(hs[0], hs[1], hs[2]);
            else if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
          } else if (m.__tint && m.__baseRGB && m.emissive && m.emissive.setRGB && _tintCol) {
            /* 楼体线性发出彩色光：底色 x 霓虹色，保留材质之间的明暗层次 */
            const hs = neonHSFor(m.__slot || 0, tt);
            _tintCol.setHSL(hs[0], Math.min(0.90, hs[1] * 1.15), hs[2]);
            m.emissive.setRGB(m.__baseRGB[0] * _tintCol.r,
              m.__baseRGB[1] * _tintCol.g,
              m.__baseRGB[2] * _tintCol.b);
          } else if (m.emissive && m.__baseRGB) {
            if (m.emissive.setRGB) m.emissive.setRGB(m.__baseRGB[0], m.__baseRGB[1], m.__baseRGB[2]);
            else if (m.emissive.set) m.emissive.set(m.__baseRGB[0], m.__baseRGB[1], m.__baseRGB[2]);
          }
          m.emissiveIntensity = inten * k;
        }

        /* mood log only (colour is continuous) */
        const kind = neonMood();
        if (kind !== NIGHT.mood) { NIGHT.mood = kind; console.info('[night] mood=' + kind); }

        /* free-standing signboards */
        const signInten = (0.55 + 0.70 * pulse) * NIGHT.t * 1.75;
        for (let k = 0; k < SIGN_MATS.length; k++) {
          const mm = SIGN_MATS[k];
          if (!mm) continue;
          const hs = neonHSFor(k + 3, tt);
          if (mm.emissive && mm.emissive.setHSL) mm.emissive.setHSL(hs[0], hs[1], hs[2]);
          mm.emissiveIntensity = signInten;
        }

        const penInten = (0.75 + 0.55 * pulse) * NIGHT.t * 1.90;
        /* 结构体块 / 信标 / 轮廓三档强度，统一受 ?penglow 控制 */
        const bodyInten = PENG * (0.20 + 0.12 * pulse) * NIGHT.t;
        const beaconOp = PENG * (0.45 + 0.35 * pulse) * NIGHT.t;
        const outlineOp = PENG * (0.30 + 0.25 * pulse) * NIGHT.t;
        let beaconN = 0;
        if (penBeacon) penBeacon.visible = false;
        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p || !p.nightPen) continue;

          /* 1) 招牌面板：唯一原本就会亮的部分，略提强度 */
          if (p.signMats && p.signMats.length) {
            for (let si = 0; si < p.signMats.length; si++) {
              const mm = p.signMats[si];
              const hs = neonHSFor(si + i, tt);
              if (mm.emissive && mm.emissive.setHSL) mm.emissive.setHSL(hs[0], hs[1], hs[2]);
              mm.emissiveIntensity = penInten;
            }
          }

          /* 2) 结构体块：按本 slot 的霓虹色 + 材质自身亮度权重发光，
                让整栋从"黑块"变成"发光体"，远观才有面积 */
          const hb = neonHSFor(i, tt);
          if (p.bodyMats && p.bodyMats.length) {
            for (let bi = 0; bi < p.bodyMats.length; bi++) {
              const mm = p.bodyMats[bi];
              if (!mm.emissive) continue;
              const k2 = mm.__baseLuma || 0.5;
              if (mm.emissive.setHSL) {
                mm.emissive.setHSL(hb[0], Math.min(0.92, hb[1] * 0.85), Math.min(0.72, hb[2] * 0.85));
                if (mm.emissive.multiplyScalar) mm.emissive.multiplyScalar(k2);
              }
              mm.emissiveIntensity = bodyInten;
            }
          }

          /* 3) 轮廓线：远景的形状信号 */
          if (p.edges && p.edges.length) {
            const vis = outlineOp > 0.01;
            for (let ei = 0; ei < p.edges.length; ei++) {
              const e = p.edges[ei];
              if (!e || !e.mat) continue;
              e.mat.opacity = outlineOp;
              if (e.mat.color && e.mat.color.setHSL) {
                e.mat.color.setHSL(hb[0], Math.min(0.90, hb[1]), Math.max(0.45, hb[2]));
              }
              if (e.obj) e.obj.visible = vis;
            }
          }

          /* 4) 信标：顶部光点，屏幕尺寸恒定。
                共享一份 addPoints 材质，无法逐 pen 设裁剪面，
                所以用建造进度做门限，避免楼还没建起来就先亮一个点。 */
          if (penBeacon && beaconOp > 0.01 && mode === 'city' && p.build > 0.35) {
            const bp = penBeacon.geometry.attributes.position;
            const bc = penBeacon.geometry.attributes.color;
            const j = beaconN * 3;
            if (j + 2 < bp.array.length) {
              bp.array[j] = p.wrap.position.x;
              bp.array[j + 1] = (p.topY || 0) + 0.06;
              bp.array[j + 2] = p.wrap.position.z;
              _ptCol.setHSL(hb[0], Math.min(0.90, hb[1]), Math.max(0.50, hb[2]));
              bc.array[j] = _ptCol.r; bc.array[j + 1] = _ptCol.g; bc.array[j + 2] = _ptCol.b;
              beaconN++;
            }
          }
        }
        if (penBeacon) {
          penBeacon.visible = beaconN > 0;
          penBeacon.material.opacity = beaconOp;
          if (beaconN > 0) {
            penBeacon.geometry.attributes.position.needsUpdate = true;
            penBeacon.geometry.attributes.color.needsUpdate = true;
          }
          penBeacon.geometry.setDrawRange(0, beaconN);
        }

        /* ---- 路灯地面光斑：颜色跟随音乐，亮度克制 ---- */
        if (NIGHT_LAMP_POS.length) {
          if (!lampGlow) buildNightLampGlow();
          if (lampGlow && lampGlow.material) {
            const hs = neonHSFor(0, tt);
            _ptCol.setHSL(hs[0], Math.min(0.85, hs[1]), 0.62);
            if (lampGlow.material.color && lampGlow.material.color.copy) {
              lampGlow.material.color.copy(_ptCol);
            }
            lampGlow.material.opacity = Math.min(0.95, (0.55 + 0.32 * pulse) * NIGHT.t);
            lampGlow.visible = NIGHT.t > 0.02;
          }
        }

        /* ---- 探照灯：2 盏常扫，副歌增到 4 盏 ---- */
        if (BEAMS.length) {
          const eRaw = Math.max(AVG.loud || 0, TONE.ready ? TONE.energy : 0.35);
          /* 能量 <0.45 时 2 盏；0.45~0.75 线性升到 4 盏 */
          const wantN = 2 + Math.min(2, Math.max(0, (eRaw - 0.45) / 0.30) * 2);
          const swing = 0.18 + (TONE.ready ? TONE.energy : 0.4) * 0.78;
          const _bc = _ptCol;
          for (let bi = 0; bi < BEAMS.length; bi++) {
            const b = BEAMS[bi];
            const want = (bi < wantN) ? 1 : 0;
            b.fade += (want - b.fade) * 0.07;
            if (b.fade < 0.01) { b.pivot.visible = false; continue; }
            b.pivot.visible = NIGHT.t > 0.02;
            b.pivot.rotation.y = b.baseAz + Math.sin(tt * swing + b.phase) * 1.05;
            b.tilt.rotation.x = -(0.78 + Math.sin(tt * swing * 0.55 + b.phase) * 0.30);

            const bhs = neonHSFor(bi, tt);
            if (_bc && _bc.setHSL) _bc.setHSL(bhs[0], 0.90, 0.62);
            if (b.outer.material.color && _bc) b.outer.material.color.copy(_bc);
            if (b.inner.material.color && _bc) b.inner.material.color.copy(_bc);

            const blen = b.len * (0.85 + 0.35 * pulse);
            b.outer.scale.set(1, blen, 1);
            b.inner.scale.set(1, blen, 1);
            const bop = b.fade * NIGHT.t * (0.75 + 0.55 * pulse);
            b.outer.material.opacity = 0.095 * bop;
            b.inner.material.opacity = 0.250 * bop;
          }
        }

        /* ---- 科技轮廓光：冷色勾边，颜色跟随音乐色相 ---- */
        if (rimLight) {
          const rhs = neonHSFor(2, tt);
          if (rimLight.color && rimLight.color.setHSL) rimLight.color.setHSL(rhs[0], 0.88, 0.55);
          rimLight.intensity = 0.06 * NIGHT.t;   /* 只做轻微勾边，避免一侧过亮 */
        }

        const t = NIGHT.t;
        const mix = (a, b) => a + (b - a) * t;

        if (scene.fog) {
          scene.fog.near = mix(45, 20);
          scene.fog.far = mix(175, 92);
          if (scene.fog.color && scene.fog.color.setHex) {
            const fc = new THREE.Color(0xA9A9A3).lerp(new THREE.Color(0x0B1220), t);
            scene.fog.color.copy(fc);
          }
        }
        /* day end: less sun, more sky ambient.  hemi's night end is scaled down */
        sun.intensity = mix(SUN_DAY, 0.18);
        hemi.intensity = mix(HEMI_DAY, 0.012);
        fill.intensity = mix(0.60, 0.05);
        exposureBase = mix(0.98, 0.78);
        /* ---- sky: swap to the night HDR once it is loaded ---- */
        const useNightSky = !!(nightSkyTex && t > 0.5);
        if (useNightSky !== nightSkyApplied) {
          nightSkyApplied = useNightSky;
          if (useNightSky) scene.background = nightSkyTex;
          else if (daySkyTex) scene.background = daySkyTex;
        }
        if (typeof scene.backgroundIntensity === 'number') {
          scene.backgroundIntensity = useNightSky
            ? SKY_BG * NIGHT_SKY_GAIN
            : SKY_BG * mix(2.10, 0.05);
        }
      }

      function setMode(m, opts) {
        const keepPicker = !!(opts && opts.keepPicker);
        mode = m;
        const isCity = (m === 'city');
        const isNature = (m === 'nature');
        const pr = CAM_PRESET[m];

        cam.theta = pr.theta; cam.phi = pr.phi; cam.dist = pr.dist;
        cam.target = pr.target.slice();
        if (pr.fov) cam.fov = pr.fov * Math.PI / 180;
        CAM_DEFAULT.theta = pr.theta; CAM_DEFAULT.phi = pr.phi; CAM_DEFAULT.dist = pr.dist;
        CAM_DEFAULT.targetY = pr.target[1];
        if (pr.fov) CAM_DEFAULT.fov = pr.fov * Math.PI / 180;

        applyModeMaterials();

        /* ---- 城市风 ---- */
        canvasGroup.visible = isCity;
        cityGroup.visible = isCity;
        penGroup.visible = isCity;
        if (typeof roadGroup !== 'undefined') roadGroup.visible = isCity;
        if (typeof roadDetailGroup !== 'undefined') roadDetailGroup.visible = isCity;
        if (typeof carGroup !== 'undefined') carGroup.visible = isCity;
        if (typeof natureGroup !== 'undefined') natureGroup.visible = isCity;
        if (typeof skylineGroup !== 'undefined') skylineGroup.visible = isCity;

        /* ---- 自然风 ---- */
        grassGroup.visible = isNature;
        naturePenGroup.visible = isNature;
        natureBgGroup.visible = isNature;

        /* ---- 旧写实资产全部停用 ---- */

        /* ---- 背景天空：两种模式都用 sky.hdr ---- */
        scene.environment = null;
        ensureSkyTex().then(tex => {
          if (!tex || mode !== m) return;
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.colorSpace = THREE.LinearSRGBColorSpace;
          daySkyTex = tex;
          if (!nightSkyApplied) scene.background = tex;
          scene.backgroundIntensity = SKY_BG * (isNature ? 2.60 : 2.10);
        }).catch(() => { });

        if (isCity) {
          scene.fog = new THREE.Fog(0xA9A9A3, 45, 175);   // 和纸暖灰，衔接天际
          sun.intensity = SUN_DAY;
          hemi.intensity = HEMI_DAY;
          fill.intensity = 0.60;
          exposureBase = 0.98;
          buildCity();
          buildPens();
          setModeLabel('城市风');
        } else {
          scene.fog = new THREE.Fog(0xC6C6BC, 62, 310);   // 和纸暖灰，远山如水墨渐隐
          /* 材质改为非金属后漫反射全部生效，按"金属"调的高光强会让地面直接烧白 */
          sun.intensity = 0.90;
          hemi.intensity = 1.50;
          fill.intensity = 0.55;
          exposureBase = 0.96;
          /* 天气状态归位到「晴」，再由基调驱动 */
          WX.near = 62; WX.far = 310; WX.sun = 0.90; WX.hemi = 1.50;
          WX.fill = 0.55; WX.expo = 0.96; WX.sky = 2.60; WX.rain = 0; WX.wind = 0.25;
          WX.fogCol.setHex(0xC6C6BC); WX.sunCol.setHex(0xFFF4E2); WX.ready = false;
          BIO.arid = 0; BIO.bloom = 0; bioMix = -1;
          buildNatureScene();
          setModeLabel('自然风');
        }

        /* ---- 阴影覆盖范围按模式设 ---- */
        {
          const SH = isCity ? 7 : 26;
          sun.shadow.camera.left = -SH;
          sun.shadow.camera.right = SH;
          sun.shadow.camera.top = SH;
          sun.shadow.camera.bottom = -SH;
          sun.shadow.camera.far = isCity ? 32 : 70;   /* 范围放大后近远平面也要跟上 */
          sun.shadow.camera.updateProjectionMatrix();
        }

        if (!keepPicker) {
          const mp = document.getElementById('modepick');
          if (mp) mp.classList.add('hide');
          const bm = document.getElementById('b-mode');
          if (bm) bm.textContent = isCity ? '切换：自然风' : '切换：城市风';
        }
      }

      /* 13. 按钮 */
      /* 阴影模式切换：PCF 软阴影 ↔ VSM 软阴影；VSM 的 radius / blurSamples 才真正控制柔和度 */
      let shadowMode = 0;    // 0 = PCFSoft, 1 = VSM
      let vsmRadius = 3;     // VSM 模糊半径台阶：3 → 8 → 13

      function applyShadowMode() {
        if (shadowMode === 0) {
          renderer.shadowMap.type = THREE.PCFSoftShadowMap;
          sun.shadow.radius = 1;
          sun.shadow.blurSamples = 8;
          sun.shadow.bias = -0.0004;
          sun.shadow.normalBias = 0.035;   // 亮面下加大，抑制阴影边缘漏光白边
        } else {
          renderer.shadowMap.type = THREE.VSMShadowMap;
          sun.shadow.radius = vsmRadius;
          sun.shadow.blurSamples = 12;
          sun.shadow.bias = -0.0002;
          sun.shadow.normalBias = 0.01;
        }
        /* 切换阴影类型必须重建阴影贴图并重编译材质 */
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
        renderer.shadowMap.needsUpdate = true;
        scene.traverse(o => {
          const m = o.material;
          if (!m) return;
          if (Array.isArray(m)) m.forEach(x => { if (x) x.needsUpdate = true; });
          else m.needsUpdate = true;
        });
        console.info('[阴影] ' + (shadowMode === 0 ? 'PCF 软阴影' : 'VSM 软阴影 radius=' + sun.shadow.radius));
      }

      /* SSAO 后处理（EffectComposer + SSAOPass）；动态导入：addon 文件缺失时只打印警告，不影响主程序 */
      /* ssaoOn / composer / ssaoPass / outputPass 已提到 layout() 之前声明 */   // 默认开启

      async function initSSAO() {
        if (composer) return true;
        try {
          const [ecMod, rpMod, ssaoMod, opMod] = await Promise.all([
            import('three/addons/postprocessing/EffectComposer.js'),
            import('three/addons/postprocessing/RenderPass.js'),
            import('three/addons/postprocessing/SSAOPass.js'),
            import('three/addons/postprocessing/OutputPass.js'),
          ]);
          const EffectComposer = ecMod.EffectComposer;
          const RenderPass = rpMod.RenderPass;
          const SSAOPass = ssaoMod.SSAOPass;
          const OutputPass = opMod.OutputPass;

          const w = cvs.clientWidth || window.innerWidth;
          const h = cvs.clientHeight || window.innerHeight;

          composer = new EffectComposer(renderer);
          composer.setPixelRatio(pixelRatio);
          composer.setSize(w, h);
          composer.addPass(new RenderPass(scene, camera));

          ssaoPass = new SSAOPass(scene, camera, w, h);
          ssaoPass.kernelRadius = 0.28;
          /* min/maxDistance 是「归一化深度」比例（相对 near..far 区间）。 */
          ssaoPass.minDistance = 0.00094;
          ssaoPass.maxDistance = 0.044;
          ssaoPass.output = SSAOPass.OUTPUT.Default;
          composer.addPass(ssaoPass);

          outputPass = new OutputPass();
          composer.addPass(outputPass);

          console.info('[SSAO] 后处理链已建立');
          return true;
        } catch (e) {
          console.warn('[SSAO] addon 缺失或加载失败：', e && e.message);
          composer = null;
          return false;
        }
      }

      document.getElementById('b-shadow').addEventListener('click', e => {
        const btn = e.currentTarget;
        if (shadowMode === 0) {
          shadowMode = 1; vsmRadius = 3;          // 进入 VSM 第一档
        } else if (vsmRadius < 13) {
          vsmRadius += 5;                          // 3 → 8 → 13 逐级更柔
        } else {
          shadowMode = 0;                          // 回到 PCF
        }
        applyShadowMode();
        btn.classList.toggle('on', shadowMode === 1);
        btn.textContent = shadowMode === 0 ? '阴影 PCF' : '阴影 VSM ' + vsmRadius;
        btn.title = shadowMode === 0 ? 'PCF 软阴影' : 'VSM 软阴影 radius=' + vsmRadius;
      });

      document.getElementById('b-ssao').addEventListener('click', async e => {
        const btn = e.currentTarget;
        if (!composer) {
          btn.textContent = 'SSAO 加载中…';
          const ok = await initSSAO();
          if (!ok) {
            btn.textContent = 'SSAO 缺失';
            btn.title = '缺少 addon 文件，请查看控制台';
            return;
          }
        }
        ssaoOn = !ssaoOn;
        if (ssaoPass) ssaoPass.enabled = ssaoOn;
        if (outputPass) outputPass.enabled = ssaoOn;
        btn.classList.toggle('on', ssaoOn);
        btn.textContent = ssaoOn ? 'SSAO 开' : 'SSAO';
        console.info('[SSAO] ' + (ssaoOn ? '开启' : '关闭'));
      });
      document.getElementById('b-mic').addEventListener('click', async e => {
        const b = e.currentTarget;
        if (srcMode === 'mic') {
          srcMode = 'demo';
          b.classList.remove('on');
          b.textContent = '开启麦克风';
          return;
        }
        try {
          await startMic();
          b.classList.add('on');
          b.textContent = '麦克风已开';
        } catch (err) {
          fail('麦克风失败：' + err.message);
        }
      });

      document.getElementById('b-auto').addEventListener('click', e => {
        adaptive = !adaptive;
        e.currentTarget.classList.toggle('on', adaptive);
        warmup = 20;
      });

      document.getElementById('b-quality').addEventListener('click', e => {
        qIdx = (qIdx + 1) % QUALITY.length;
        applyQuality();
        e.currentTarget.textContent = '画质 ' + QUALITY[qIdx].name;
        warmup = 20;
      });

      document.getElementById('b-reset').addEventListener('click', () => {
        cam.theta = CAM_DEFAULT.theta;
        cam.phi = CAM_DEFAULT.phi;
        cam.dist = CAM_DEFAULT.dist;
        cam.target = [0, (CAM_DEFAULT.targetY !== undefined) ? CAM_DEFAULT.targetY : 2.00, 0];
        if (CAM_DEFAULT.fov) cam.fov = CAM_DEFAULT.fov;
      });


      /* ---- 重绘 ---- */
      document.getElementById('b-night').addEventListener('click', e => {
        nightOn = !nightOn;
        penArch = null;          /* rebuild drawn pens for night / day */
        penReady = false;
        e.currentTarget.classList.toggle('on', nightOn);
        console.info('[夜景] ' + (nightOn ? '开' : '关') + '（仅城市风生效）');
      });

      document.getElementById('b-build').addEventListener('click', () => {
        resetAvg();                          // 重绘时平均参数归零，重新累计
        resetTone();                         // 基调也重新测定（会再次进入烟雾期）
        if (srcMode === 'file' && fileBuf) {
          fileOff = 0;
          if (fileRun) playFile(); else syncFileUI();
        } else {
          buildT = 0;
          buildHoldT = 0;
        }
      });

      /* ---- 音频文件导入 ---- */
      document.getElementById('b-file').addEventListener('click', () => {
        if (!fileBuf) { document.getElementById('f-input').click(); return; }
        toggleFile();
      });
      document.getElementById('b-pick').addEventListener('click', () => {
        document.getElementById('f-input').click();
      });
      document.getElementById('b-loop').addEventListener('click', () => {
        fileLoop = !fileLoop;
        if (fileSrc) fileSrc.loop = fileLoop;
        syncFileUI();
      });
      document.getElementById('f-input').addEventListener('change', e => {
        const f = e.target.files && e.target.files[0];
        if (f) loadAudioFile(f);
        e.target.value = '';
      });
      document.getElementById('f-track').addEventListener('click', e => {
        if (!fileBuf) return;
        const r = e.currentTarget.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        fileOff = p * fileBuf.duration;
        if (fileRun) playFile(); else syncFileUI();
      });
      cvs.addEventListener('dragover', e => { e.preventDefault(); });
      cvs.addEventListener('drop', e => {
        e.preventDefault();
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) loadAudioFile(f);
      });

      /* 14. 启动 */
      syncFileUI();
      layout();
      applyQuality();
      elSharp.textContent = QUALITY[qIdx].name;

      /* ---- SSAO 默认开启 ----；addon 文件缺失 / 初始化失败时自动降级为关闭，不阻塞主流程 */
      (async () => {
        const btn = document.getElementById('b-ssao');
        const ok = await initSSAO();
        if (!ok) {
          ssaoOn = false;
          if (btn) {
            btn.classList.remove('on');
            btn.textContent = 'SSAO 缺失';
            btn.title = '缺少 addon 文件，详见控制台';
          }
          return;
        }
        ssaoOn = true;
        if (ssaoPass) ssaoPass.enabled = true;
        if (outputPass) outputPass.enabled = true;
        if (btn) {
          btn.classList.add('on');
          btn.textContent = 'SSAO ✓';
          btn.title = '屏幕空间环境光遮蔽（点击关闭）';
        }
        console.info('[SSAO] 默认开启');
      })();

      /* 模式选择：点击卡片进入对应场景 */
      function enterMode(m) {
        if (m !== 'city' && m !== 'nature') return;
        setMode(m);
      }

      /* ---- 开始页背景预览 ----；默认城市风；光标移入哪张卡片，背后虚化的场景就切成哪个模式。 */
      let previewMode = 'city';

      /* 开始页背景交叉淡化；切换场景时硬切会很突兀。 */
      let snapCv = null, snapCtx = null, snapPending = null;

      function ensureSnapLayer() {
        if (snapCv || typeof document.createElement !== 'function' || !document.body) return snapCv;
        snapCv = document.createElement('canvas');
        snapCv.id = 'snap';
        snapCv.style.cssText =
          'position:fixed;inset:0;width:100vw;height:100vh;' +
          'pointer-events:none;z-index:1;opacity:0;transition:opacity .46s ease';
        document.body.appendChild(snapCv);
        snapCtx = snapCv.getContext('2d');
        return snapCv;
      }

      /* 真正的切换动作，在 drawScene 渲染完之后执行 */
      function commitPreviewSwap(m) {
        try {
          const cv = ensureSnapLayer();
          if (!cv || !snapCtx || !cvs || !cvs.width) throw new Error('no snap layer');
          snapCv.width = cvs.width;
          snapCv.height = cvs.height;
          snapCtx.drawImage(cvs, 0, 0);        // 抓当前（旧场景）帧
          cv.style.transition = 'none';
          cv.style.opacity = '1';              // 立刻盖住
          void cv.offsetWidth;                 // 强制样式刷新
          setMode(m, { keepPicker: true });    // 底下换成新场景
          cv.style.transition = 'opacity .46s ease';
          requestAnimationFrame(() => {
            requestAnimationFrame(() => { cv.style.opacity = '0'; });  // 下一帧再开始淡出
          });
        } catch (e) {
          /* 抓帧失败（老浏览器 / 无 2D 上下文）→ 退回直接切换 */
          try { setMode(m, { keepPicker: true }); } catch (e2) { /* 忽略 */ }
        }
      }

      function previewTo(m) {
        if (m !== 'city' && m !== 'nature') return;
        if (previewMode === m) return;
        const mp = document.getElementById('modepick');
        if (!mp || mp.classList.contains('hide')) return;   // 已经进入场景就不再预览
        previewMode = m;
        /* 不在这里直接切 —— 交给下一帧 render 之后做交叉淡化 */
        snapPending = m;
      }

      document.querySelectorAll('.mp-card').forEach(btn => {
        btn.addEventListener('click', () => enterMode(btn.dataset.mode));
        btn.addEventListener('pointerenter', () => previewTo(btn.dataset.mode));
      });

      /* 光标离开卡片区 → 回到默认的城市风背景 */
      const mpModesEl = (typeof document.querySelector === 'function')
        ? document.querySelector('.mp-modes') : null;
      if (mpModesEl) {
        mpModesEl.addEventListener('pointerleave', () => previewTo('city'));
      }

      /* 键盘 1 / 2 快速选择（与选择页提示一致） */
      window.addEventListener('keydown', e => {
        const mp = document.getElementById('modepick');
        if (!mp || mp.classList.contains('hide')) return;
        if (e.key === '1') enterMode('city');
        else if (e.key === '2') enterMode('nature');
      });

      /* 切换风格：回到选择页（当前画面留着当虚化底图） */
      document.getElementById('b-mode').addEventListener('click', () => {
        const mp = document.getElementById('modepick');
        if (mp) mp.classList.remove('hide');
        mode = null;
        /* 回到选择页：背景统一先给城市风 */
        previewMode = 'city';
        try { setMode('city', { keepPicker: true }); } catch (e) { /* 忽略 */ }
      });

      /* 选择页背景：先把像素风城市立起来，遮罩的 backdrop-filter 会把它虚化当底图 */
      try {
        /* 先把两种场景都构建一遍（各自有 Ready 保护），悬停切换时就不会卡在模型加载上；最终停在城市风 */
        previewMode = 'nature';
        setMode('nature', { keepPicker: true });
        previewMode = 'city';
        setMode('city', { keepPicker: true });
      } catch (e) {
        console.warn('[选择页] 背景预建失败：', e && e.message);
      }

      /* 先跑渲染循环（选择页期间画面是空的，但不报错） */
      requestAnimationFrame(drawScene);

    })();