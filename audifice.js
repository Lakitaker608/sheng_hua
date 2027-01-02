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

      /* 配置 */

      // 背景天空亮度，不影响光照；?sky=0.3 可临时覆盖
      const _Q = new URLSearchParams(location.search);
      const _num = (k, def, lo, hi) => {
        const v = parseFloat(_Q.get(k));
        return (isFinite(v) && v > lo && v <= hi) ? v : def;
      };
      const SKY_BG = _num('sky', 0.45, 0.02, 2.0);

      // 自然风参数：look 预设整体观感，其他参数可单项覆盖。
      // 优先级：单项参数 > look 预设 > 默认值。除 vegwind 外都在构建时读取，改后需刷新页面。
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

      // 每个参数依次为默认值、下限、上限；越界值会记下来，由 __nature() 输出。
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

      const VEG_HUE_P = PS.veghue;      // 0.238 约 86°，与地面草色一致
      const VEG_SAT_P = PS.vegsat;      // 饱和度；地面为 0.34
      const VEG_L_MUL_P = PS.vegl;      // 明度乘数
      const GRASS_DENS = PS.grassd;     // 草丛数量乘数，下限 10 株/种
      const GRASS_FAR = PS.grassfar;    // 最外草丛带半径上限
      const VEG_WIND_K = PS.vegwind;    // 植被摆动风力系数，唯一即时生效项
      const SUN_DAY = PS.sun;           // 城市白昼方向光强度
      const HEMI_DAY = PS.hea;          // 城市白昼天空环境光强度
      const GODRAY_MUL = PS.godray;     // 体积光强度乘数
      const PEN_BOOST = PS.penbig;      // 自然风绘制区模型放大倍数
      const TREE_CLEAR = PS.treer;      // 树木避让建筑和设施的半径

      // 情绪与画面参数；非法输入会记入 PARAM_REJECTED，由 __nature() 列出。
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

      const MOOD_ON = _pickRec('mood', ['on', 'off'], 'on') === 'on';
      const LEAF_BLEND = Math.max(0, _numRec('leaf', 1.0, -0.01, 2.0));    // 树冠随情绪变色的强度
      let SEASON_MODE = _pickRec('season', ['auto', 'autumn', 'winter', 'off'], 'auto');
      const SNOW_BRIGHT = _numRec('snowb', 1.0, 0.55, 1.25);               // 雪地贴图亮度
      let PENG = Math.max(0, _numRec('penglow', 1.0, -0.01, 2.0));       // 夜景绘制物自发光
      const PEN_OUTLINE = _pickRec('penoutline', ['on', 'off'], 'on') === 'on';
      let NEON_PULSE = _pickRec('neonpulse', ['on', 'off'], 'on') === 'on'; // 关闭后亮度固定
      const NEON_PULSE_BASE = 0.82;  // neonPulse 三档的均值
      const GROUND_FX = Math.max(0, _numRec('groundfx', 1.0, -0.01, 2.0)); // 地面音频驱动
      const GROUND_GRID = _pickRec('groundgrid', ['on', 'off'], 'on') === 'on';
      const GROUND_BAR = Math.round(_numRec('bar', 4, 1.5, 8.5));          // 每小节拍数
      const BPMMUL = _numRec('bpmmul', 1.0, 0.19, 4.0);                    // 拍长倍率
      const DUSK = Math.max(0, _numRec('dusk', .65, -0.01, 1.01));          // 白昼黄昏暗橙强度（0~1）
      let BAR_FX = Math.max(0, _numRec('barfx', 1.0, -0.01, 2.0));       // 夜景灯光按小节呼吸（0 关）
      let CITY_RAIN_FORCE = _numRec('cityrain', -1, -1.5, 1.001);        // 城市雨量：-1 跟随音乐
      let CITY_WX_FORCE = _pickRec('citywx', ['auto', 'clear', 'wind', 'haze', 'storm'], 'auto'); // 城市白昼天气：auto=跟随基调
      const CITY_WX = { rain: 0, kind: '' };                               // 城市雨的平滑状态
      let NIGHT_GND = Math.max(0, _numRec('nightgnd', 1.0, -0.01, 2.0)); // 夜景地面压暗总控（0~2）
      const VEG_DEBUG = _pickRec('vedbg', ['0', '1'], '0') === '1';
      let DRY_VEG = Math.max(0, _numRec('dryveg', 1.0, -0.01, 2.0));     // 旱化时树冠转枯黄的强度
      // ?arid= / ?bloom= 直接指定生物群系强度（0~1）；-1 表示由音乐驱动
      let ARID_FORCE = _numRec('arid', -1, -1.5, 1.001);
      let BLOOM_FORCE = _numRec('bloom', -1, -1.5, 1.001);
      let LIFE_FORCE = _numRec('growth', -1, -1.5, 1.001);   // ?growth=0~1 直接预览累计生机档位；-1=跟随真实音乐累积
      let BIOME_WX = _pickRec('biomewx', ['on', 'off'], 'on') === 'on';   // 自然风：天气↔生物群系联动
      const FAUNA_ON = _pickRec('fauna', ['on', 'off'], 'on') === 'on';      // 自然风小生物（蝴蝶/萤火虫）
      const ANIMALS_ON = _pickRec('animals', ['on', 'off'], 'on') === 'on';  // 自然风动物（Quaternius 动画模型）
      const SSAO_AUTO = _pickRec('ssaoauto', ['on', 'off'], 'on') === 'on';  // SSAO 帧时过高时自动暂停

      /* 相机 */
      // 城市与自然风的相机预设，均为侧方位俯视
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

      /* 参数与音频特征 */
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

      // 已播放音频的长期平均，半衰期 1.2 秒；FEAT 是瞬时值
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

      // 平均响度映射到绘制比例：0.90 到 1.80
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

      let micSrcNode = null, micStreamObj = null;
      function stopMicInput() {
        try { if (micSrcNode) micSrcNode.disconnect(); } catch (e) { }
        try { if (micStreamObj && micStreamObj.getTracks) micStreamObj.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } }); } catch (e) { }
        micSrcNode = null; micStreamObj = null;
      }
      async function startMic() {
        if (repActive) exitReplayMode();
        stopMicInput();
        await finishRecording('to-mic');
        stopFile();
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') await audioCtx.resume();
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        micStreamObj = stream;
        const src = audioCtx.createMediaStreamSource(stream);
        micSrcNode = src;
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
        resetLife('开启麦克风');
        await beginRecording('麦克风', 'mic');
        if (recState && recDest) { try { src.connect(recDest); } catch (e) { } }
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

      /* 音频文件导入 */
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
        if (repActive) {
          const rpb = document.getElementById('rp-play');
          if (rpb) rpb.textContent = fileRun ? '⏸ 暂停' : '▶ 播放';
        }
        updateFileProgress();
      }
      // 播放结束：重置基调和实时配色，让天气回落
      function handlePlaybackEnd() {
        finishRecording('ended');
        srcMode = 'demo';
        TONE.ready = false;
        TONE.t = 0;
        TONE.ver++;
        LIVE_TONE.bright = LIVE_TONE.tonal = LIVE_TONE.weight = 0.5;
        liveTinted = false;
        penArch = null;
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
        if (recState && recDest) { try { fileSrc.connect(recDest); } catch (e) { } }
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
        resumeRecording();
        syncFileUI();
      }
      function pauseFile() {
        if (!fileRun) return;
        fileOff = fileTime();
        stopFileSrc();
        pauseRecording();
        fileRun = false;
        syncFileUI();
      }
      async function toggleFile() {
        if (fileRun) { pauseFile(); return; }
        if (!repActive && !recState && fileBuf) await beginRecording(lastFileSource || '音频', 'file');
        await playFile();
      }
      function stopFile() { stopFileSrc(); fileRun = false; fileOff = 0; syncFileUI(); }

      /* ================= 实时录音 → 往期绘卷（IndexedDB） ================= */
      const REC_STORE = window.RecordStore || null;
      let recState = null;      // { session, mr, chunks, mime, done }
      let recDest = null;       // MediaStreamAudioDestinationNode
      let repActive = false;    // 正在回放往期记录：不再录新记录
      let repRecord = null;
      let repAudioUrl = null;
      let repStarting = false;
      let lastFileSource = '';

      function recMoodWord(u) {
        if (u >= .45) return '明亮';
        if (u >= .15) return '轻快';
        if (u > -.15) return '平静';
        if (u > -.5) return '沉静';
        return '低回';
      }
      function currentRecordMode() {
        if (mode === 'nature') return 'nature';
        return nightOn ? 'city-night' : 'city-day';
      }
      function recordingMime() {
        if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
        const C = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        for (let i = 0; i < C.length; i++) if (MediaRecorder.isTypeSupported(C[i])) return C[i];
        return '';
      }
      async function beginRecording(source, sourceKind) {
        if (repActive || !REC_STORE || recState) return false;
        if (!window.MediaRecorder) { console.warn('[记录] 此浏览器不支持 MediaRecorder，无法录制回放。'); return false; }
        await ensureCtx();
        if (!recDest) recDest = audioCtx.createMediaStreamDestination();
        const mime = recordingMime();
        let mr;
        try { mr = mime ? new MediaRecorder(recDest.stream, { mimeType: mime }) : new MediaRecorder(recDest.stream); }
        catch (e) { console.warn('[记录] MediaRecorder 初始化失败', e); return false; }
        const session = {
          id: REC_STORE.newId('rec'), startedAt: Date.now(), startedPerf: performance.now(),
          pausedAt: 0, pausedTotal: 0, paused: false, endedPerf: 0,
          source: source || '未命名声音', sourceKind: sourceKind || 'file'
        };
        const st = { session: session, mr: mr, chunks: [], mime: mr.mimeType || mime || 'audio/webm', done: null };
        recState = st;
        mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) st.chunks.push(ev.data); };
        mr.onerror = function (ev) { console.warn('[记录] MediaRecorder error', (ev && ev.error) || ev); };
        mr.onstop = function () {
          if (st.done) { st.done(); return; }
          if (recState === st) finishRecording('mend');   // 非预期停止也存下
        };
        try { mr.start(1000); } catch (e) { recState = null; console.warn('[记录] 开始录音失败', e); return false; }
        console.info('[记录] 开始实时录音 ' + session.id + ' · ' + session.source);
        return true;
      }
      function pauseRecording() {
        const st = recState; if (!st || !st.mr) return;
        if (st.mr.state === 'recording') {
          try { st.mr.pause(); } catch (e) { }
          if (!st.session.paused) { st.session.paused = true; st.session.pausedAt = performance.now(); }
        }
      }
      function resumeRecording() {
        const st = recState; if (!st || !st.mr) return;
        if (st.mr.state === 'paused') {
          try { st.mr.resume(); } catch (e) { }
          if (st.session.paused) { st.session.pausedTotal += performance.now() - st.session.pausedAt; st.session.paused = false; }
        }
      }
      async function saveRecState(st) {
        const s = st.session;
        const endPerf = s.endedPerf || performance.now();
        let elapsed = (endPerf - s.startedPerf - s.pausedTotal - (s.paused ? endPerf - s.pausedAt : 0)) / 1000;
        if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
        const blob = new Blob(st.chunks, { type: st.mime });
        if (!blob.size) { console.warn('[记录] 空录音，跳过保存'); return null; }
        // 录什么就算多长：以录音文件本身解码后的时长为准（录制排队的那一小段空拍不算）
        try {
          if (audioCtx) {
            const db = await audioCtx.decodeAudioData(await blob.arrayBuffer());
            if (db && isFinite(db.duration) && db.duration > 0) elapsed = db.duration;
          }
        } catch (e) { }
        const dt = new Date(s.startedAt);
        const pad = function (n) { return (n < 10 ? '0' : '') + n; };
        const snap = st.snap || {};
        const m = snap.mode || currentRecordMode();
        const place = m === 'nature' ? '原野' : (m === 'city-night' ? '霓虹之夜' : '白昼之城');
        const weatherTxt = snap.weather || '未定';
        const title = place + ' · ' + recMoodWord(snap.mood !== undefined ? snap.mood : emotionU()) + (weatherTxt === '未定' ? '' : ' · ' + weatherTxt);
        const sec = Math.floor(elapsed);
        const meta = {
          id: s.id, createdAt: Date.now(),
          date: dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()),
          time: pad(dt.getHours()) + ':' + pad(dt.getMinutes()),
          mode: m, title: title,
          note: s.sourceKind === 'mic' ? '一次现场的声音，被原样留在了这片风景里。' : '从《' + s.source + '》里录下的这一段聆听。',
          source: s.sourceKind === 'mic' ? '麦克风' : s.source, sourceKind: s.sourceKind,
          duration: Math.floor(sec / 60) + ':' + pad(sec % 60), durationSec: sec,
          mood: snap.mood !== undefined ? snap.mood : +emotionU().toFixed(2), weather: weatherTxt,
          growth: snap.growth !== undefined ? snap.growth : +Math.max(0, Math.min(1, LIFE.growth || 0)).toFixed(3),
          bloom: snap.bloom !== undefined ? snap.bloom : +Math.max(0, Math.min(1, BIO.bloom || 0)).toFixed(3),
          view: snap.view || camSnap(), audioMime: st.mime, audioBytes: blob.size
        };
        await REC_STORE.put(meta, blob);
        console.info('[记录] 已保存回放 ' + meta.id + ' · ' + meta.title + ' · ' + meta.duration);
        return meta;
      }
      function finishRecording(reason) {
        const st = recState;
        if (!st) return Promise.resolve(null);
        recState = null;
        st.session.endedPerf = performance.now();
        const sm = currentRecordMode();
        const sw = sm === 'nature' ? natureWeatherKind() : CITY_DAY.kind;
        st.snap = {
          mode: sm, weather: sw && sw !== '默认' ? sw : '未定', mood: +emotionU().toFixed(2),
          growth: +Math.max(0, Math.min(1, LIFE.growth || 0)).toFixed(3),
          bloom: +Math.max(0, Math.min(1, BIO.bloom || 0)).toFixed(3),
          view: camSnap()
        };
        return new Promise(function (resolve) {
          let settled = false;
          st.done = async function () {
            if (settled) return; settled = true;
            try { await saveRecState(st); } catch (e) { console.warn('[记录] 保存失败', e); }
            resolve(st.session);
          };
          if (st.mr.state === 'inactive') { st.done(); return; }
          try {
            if (st.mr.state === 'paused') { try { st.mr.resume(); } catch (e) { } }
            st.mr.stop();
          } catch (e) { st.done(); }
        });
      }
      function exitReplayMode() {
        if (!repActive && !repRecord) return;
        repActive = false; repRecord = null; repStarting = false;
        const rb = document.getElementById('replaybar'); if (rb) rb.hidden = true;
        if (repAudioUrl) { try { URL.revokeObjectURL(repAudioUrl); } catch (e) { } repAudioUrl = null; }
        // 离开回放（换文件 / 开麦克风）后别让刷新又跳回旧回放
        try {
          const u = new URL(location.href);
          if (u.searchParams.has('replay')) {
            u.searchParams.delete('replay');
            history.replaceState(history.state, '', u.pathname + (u.search || '') + (u.hash || ''));
          }
        } catch (e) { }
        document.title = '声 · 画 · 三维';
      }

      function autoplayReplay() {
        if (!repActive || fileRun || repStarting) return;
        repStarting = true;
        ensureCtx().then(function () {
          if (repActive && !fileRun) return playFile();
        }).catch(function (e) { console.warn('[回放] 播放失败', e); })
          .then(function () { repStarting = false; });
      }

      // 记录回放：带 ?replay=<id> 打开 arch-three，用保存的录音与环境相机状态回放
      function replayUrlFor(rec) {
        const p = new URLSearchParams();
        if (rec && rec.mode) p.set('mode', rec.mode);
        p.set('replay', rec.id);
        return 'arch-three.html?' + p.toString();
      }
      function applyReplayView(v, tween) {
        if (!v) return;
        const th = parseFloat(v.theta), ph = parseFloat(v.phi), di = parseFloat(v.dist);
        if (!isFinite(th) || !isFinite(ph) || !isFinite(di)) return;
        const tg = Array.isArray(v.target) && v.target.length >= 3 ? [Number(v.target[0]) || 0, Number(v.target[1]) || 1.15, Number(v.target[2]) || 0] : [0, 1.15, 0];
        const to = { theta: th, phi: Math.min(1.42, Math.max(-0.30, ph)), dist: Math.max(3.0, Math.min(70, di)), target: tg };
        if (tween) startCamTween(to, 0.55);
        else { cancelCamTween(); cam.theta = to.theta; cam.phi = to.phi; cam.dist = to.dist; cam.target = to.target.slice(); }
        CAM_DEFAULT.theta = to.theta; CAM_DEFAULT.phi = to.phi; CAM_DEFAULT.dist = to.dist; CAM_DEFAULT.targetY = to.target[1];
      }
      function showReplayUI(rec) {
        repActive = true; repRecord = rec;
        const bar = document.getElementById('replaybar');
        if (bar) {
          bar.hidden = false;
          const tt = document.getElementById('rp-title'); if (tt) tt.textContent = rec.title || '回放记录';
          const mm = document.getElementById('rp-meta');
          if (mm) mm.textContent = (rec.date || '') + ' ' + (rec.time || '') + ' · ' + (rec.duration || '') + ' · ' + (rec.source || '');
          const back = document.getElementById('rp-back');
          if (back) back.href = 'past_page.html?record=' + encodeURIComponent(rec.id) + (rec.mode ? '&mode=' + encodeURIComponent(rec.mode) : '');
          const pv = document.getElementById('rp-view');
          if (pv) pv.onclick = function () { if (repRecord && repRecord.view) applyReplayView(repRecord.view, true); };
          const pp = document.getElementById('rp-play');
          if (pp) pp.onclick = function () {
            if (!repActive) return;
            if (fileRun) pauseFile();
            else if (fileBuf) autoplayReplay();
          };
        }
        document.title = '回放 · ' + (rec.title || '往期绘卷') + ' — 声 · 画 · 三维';
      }
      globalThis.__replay = () => ({ active: repActive, id: repRecord && repRecord.id, title: repRecord && repRecord.title, playing: fileRun, time: fileBuf ? fileTime() : 0, dur: fileBuf ? fileBuf.duration : 0, cam: camSnap() });

      async function loadReplayFromUrl() {
        const rid = new URLSearchParams(location.search).get('replay');
        if (!rid) return;
        if (!REC_STORE) { console.warn('[回放] RecordStore 未载入'); return; }
        let rec = null, blob = null;
        try { rec = await REC_STORE.get(rid); blob = rec ? await REC_STORE.getAudio(rid) : null; }
        catch (e) { console.warn('[回放] 读取记录失败', e); }
        if (!rec || !blob) { console.warn('[回放] 找不到记录或音频：' + rid); return; }
        // 以记录自身的 mode / 夜景状态为准（链接里也带了 mode 作首屏兜底）
        const wantMode = rec.mode === 'nature' ? 'nature' : 'city';
        if (mode !== wantMode) enterMode(wantMode);
        applyNightState(rec.mode === 'city-night');
        showReplayUI(rec);
        if (rec.view) applyReplayView(rec.view, false);
        // 解码录音（先不依赖用户手势，若音频上下文被浏览器挂起则等待点击 rp-play）
        try {
          ensureCtx().catch(function () { });
          const buf = await audioCtx.decodeAudioData(await blob.arrayBuffer());
          fileBuf = buf; fileOff = 0; fileLoop = false;
          resetLife('回放记录');
          if (typeof rec.growth === 'number') LIFE.growth = Math.max(0, Math.min(1, rec.growth));
          if (typeof rec.bloom === 'number') BIO.bloom = Math.max(0, Math.min(1, rec.bloom));
          const e3 = elFile(); if (e3) e3.textContent = rec.title || '回放记录';
          syncFileUI();
          autoplayReplay();
        } catch (e) {
          console.warn('[回放] 解码音频失败', e);
          fail('这条记录的录音无法解码：' + ((e && e.message) || rid));
        }
      }

      async function loadAudioFile(file) {
        if (!file) return;
        const isAudio = /^audio\//.test(file.type) ||
          /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i.test(file.name);
        if (!isAudio) { fail('不是音频文件：' + file.name); return; }
        if (repActive) exitReplayMode();
        await finishRecording('switch-file');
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
        resetLife('新曲目：' + file.name);   // 每首新歌从种子开始，走一遍自己的生长年轮
        if (srcMode === 'mic') {
          srcMode = 'demo';
          stopMicInput();
          const mb = document.getElementById('b-mic');
          if (mb) { mb.classList.remove('on'); mb.textContent = '开启麦克风'; }
        }
        const nm = file.name;
        lastFileSource = nm;
        const e3 = elFile();
        if (e3) e3.textContent = nm.length > 16 ? nm.slice(0, 15) + '…' : nm;
        await beginRecording(nm, 'file');
        await playFile();
      }

      /* 施工进度 */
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

      /* Three.js 初始化 */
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
      // far=320：最远山体在 205~265，比雾的 far=310 稍大，雾外不会露出几何

      scene.background = new THREE.Color(0x0a1018);
      scene.fog = new THREE.Fog(0x0a1018, 12, 46);

      /* 灯光 */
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
      scene.add(sun.target);

      const fill = new THREE.DirectionalLight(0x6fa0d8, 0.85);

      // 夜景轮廓光：从太阳反方向勾建筑边缘，只在夜景亮起，颜色跟随音乐色相
      const rimLight = new THREE.DirectionalLight(0x00e5ff, 0.0);
      rimLight.position.set(6.4, 4.6, -6.8);
      rimLight.castShadow = false;
      scene.add(rimLight);
      fill.position.set(5.5, 3.2, -7.8);
      scene.add(fill);

      const hemi = new THREE.HemisphereLight(0x9FBCDC, 0x6A6156, 0.55);
      scene.add(hemi);

      /* 贴图与材质 */
      function setModeLabel(txt) {
        const el = document.getElementById('v-tex');
        if (el) el.textContent = txt;
      }

      // 像素风材质：纯色平涂、flatShading，配色取自 Kenney City Kit Commercial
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
        // 夜景地面：深色沥青，避免浅灰地面在暗环境里像自发光
        pavingNight: new THREE.MeshStandardMaterial({
          color: 0x1B1F25, roughness: 1.0, metalness: 0.0
        }),
        dark: new THREE.MeshStandardMaterial({
          color: 0x3A4049, roughness: 1.0, metalness: 0.0, flatShading: true
        }),
        // 窗户：不透明浅蓝，Kenney 楼的主体颜色
        window: new THREE.MeshStandardMaterial({
          color: 0x9FC6E8, roughness: 0.62, metalness: 0.0, flatShading: true
        }),
        canvas: new THREE.MeshStandardMaterial({
          color: 0xF3EDE2, roughness: 0.95, metalness: 0.0
        }),
        // 夜景画布：深色面板，带极淡青色自发光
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

      // 夜景画布上的青色网格
      try {
        const GR = 256;
        const gcv = document.createElement('canvas');
        gcv.width = gcv.height = GR;
        const g2 = gcv.getContext('2d');
        if (g2) {
          // 底色压暗，让网格叠上去后仍有层次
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
          gtex.wrapS = THREE.RepeatWrapping;
          gtex.wrapT = THREE.RepeatWrapping;
          // 2×2 平铺，每块 8 格，约 0.30 世界单位一格
          gtex.repeat.set(2, 2);
          PIX.canvasNight.map = gtex;
          PIX.canvasNight.emissiveMap = gtex;
          PIX.canvasNight.color.setHex(0xFFFFFF);
          PIX.canvasNight.emissive.setHex(0xFFFFFF);
          PIX.canvasNight.emissiveIntensity = 0.52;
          PIX.canvasNight.needsUpdate = true;
        }
      } catch (e) { /* 无 2D 上下文 */ }

      /* HDR 环境（手动解析 Radiance .hdr） */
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

      // 只取天空贴图本身，不做 PMREM
      let skyCached = null;
      const NIGHT_SKY_URL = 'hdri/kloppenheim_02_puresky_2k.hdr';
      const NIGHT_SKY_GAIN = 0.26;        // 把白天天空压暗到夜间亮度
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
            console.info('[sky] loaded ' + name + ' (' + Math.round(skyCached.image.width) + 'x' +
              Math.round(skyCached.image.height) + ')');
            return skyCached;
          } catch (e) { /* 试下一个 */ }
        }
        return null;
      }

      /* 建筑几何 */
      const root = new THREE.Group();
      scene.add(root);

      /* 地面 */
      const groundGeo = new THREE.PlaneGeometry(240, 240);
      const ground = new THREE.Mesh(groundGeo, PIX.paving);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = 0;
      ground.receiveShadow = true;
      root.add(ground);

      /* 中央画布 */
      const canvasGroup = new THREE.Group();
      canvasGroup.visible = false;
      root.add(canvasGroup);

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

      // 画布可绘制到 ±2.34，边缘留 0.06
      const CANVAS_LIMIT = CANVAS_SIZE / 2 - 0.06;

      // 限制个体半宽，并把位置和尺寸收进画布
      function fitToCanvas(px, pz, halfW, cellHalf) {
        const capHW = Math.min(halfW, cellHalf);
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

      // 绘制物尺寸的过渡时间常数（秒）
      const PEN_SIZE_TAU = 0.45;

      function smoothPenScale(p, sxzTarget, syTarget, dt) {
        if (p.sxzCur === undefined || !isFinite(p.sxzCur) || !isFinite(p.syCur)) {
          p.sxzCur = sxzTarget;      // 首次出现直接对齐
          p.syCur = syTarget;
          return;
        }
        const k = 1 - Math.exp(-Math.max(0, dt) / PEN_SIZE_TAU);
        p.sxzCur += (sxzTarget - p.sxzCur) * k;
        p.syCur  += (syTarget  - p.syCur)  * k;
      }

      // 没有真实音频时完全不绘制；响度越高，绘制个体越多。
      // 前 6 秒只听不画，第 6 秒将音色特征记入 TONE，之后建筑样式不再随音乐抖动。
      const TONE_SEC = 6;
      const TONE = { bright: 0.5, tonal: 0.5, weight: 0.5, energy: 0.5, ready: false, t: 0, ver: 0 };

      function resetTone() {
        TONE.bright = TONE.tonal = TONE.weight = TONE.energy = 0.5;
        TONE.ready = false;
        TONE.t = 0;
        penArch = null;   // 基调重测时重新选建筑原型
        TONE.ver++;
        liveTinted = false;
        LIVE_TONE.bright = LIVE_TONE.tonal = LIVE_TONE.weight = 0.5;
        // 不调用 resetCityTone()：保留上一次配色，等新基调定好后再换，避免重绘后 6 秒没有颜色
        // 只还原白天楼群；cityGroup 同时装着 cityDayGroup 和 cityNightGroup。
        // 正在扫描换型的临时裁剪材质不能被还原掉，否则扫描会停在半截。
        traverseDayCity(o => {
          if (!o.isMesh || !o.userData || !o.userData.baseMat) return;
          const mm = Array.isArray(o.material) ? o.material : [o.material];
          if (mm.some(m => m && m.clippingPlanes && m.clippingPlanes.length)) return;
          o.material = o.userData.baseMat;
        });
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

      /* 音色与建筑主色 */
      function toneTint(src) {
        const s = src || TONE;
        const b = s.bright, w = s.weight;
        return [
          0.86 + 0.26 * w + 0.06 * (1 - b),      // R：重低音偏暖
          0.94 + 0.05 * Math.sin(Math.PI * w),
          0.90 + 0.26 * (1 - w) + 0.06 * b,      // B：高频明亮偏冷
        ];
      }

      // 情绪轴：u = bright - weight，-1 为暗、重，+1 为亮、轻
      // 典型曲目的中位值约 0.12，减掉后中性状态落在 u = 0
      const _emoColor = new THREE.Color();
      const EMO_BIAS = 0.12;

      function emotionU() {
        return Math.max(-1, Math.min(1,
          (LIVE_TONE.bright - LIVE_TONE.weight - EMO_BIAS) * 2.2));
      }

      // 白昼城市情绪色（和情绪天空同向：u>0 joy → 暖，u<0 sad → 冷；只做轻染 ±10% 左右）
      function cityMoodRGB(u) {
        const joy = Math.max(0, u), sad = Math.max(0, -u);
        return [1 + .10 * joy - .12 * sad, 1 + .02 * joy - .03 * sad, 1 - .10 * joy + .10 * sad];
      }

      // 欢快/激烈度 0~1：响度为主（与 HUD「激烈」阈值 .66 对齐）+ 快节奏辅助。
      // auto 季节用它给「明亮·轻」的冬季候选打折：欢快歌不再误触下雪，清冷·轻照常入冬。
      const CHEER_E0 = 0.40, CHEER_E1 = 0.66;
      const CHEER_BPM0 = 112, CHEER_BPM1 = 140;
      function cheerK() {
        const e = Math.max(0, Math.min(1, (AVG.loud - CHEER_E0) / (CHEER_E1 - CHEER_E0)));
        const bpm = 60 / Math.max(0.05, TEMPO.period);
        const f = TEMPO.conf > 0.2
          ? Math.max(0, Math.min(1, (bpm - CHEER_BPM0) / (CHEER_BPM1 - CHEER_BPM0))) : 0;
        return Math.min(1, Math.max(0, Math.max(e, 0.8 * f)));
      }
      const CHEER_BLOOM = 0.80;   // cheer 阀门也挂 bloom：cheer=1 时 bloom ×(1+0.80)=×1.80（欢快 → 花更多）
      function autoSeasonTargets() {
        const uS = emotionU();
        const tA = Math.max(0, Math.min(1, -uS * 1.3));
        let tW = Math.max(0, Math.min(1, uS * 1.3));
        tW *= (1 - cheerK());
        return { tA, tW };
      }

      // u=-1 为暗、重（琥珀），u=+1 为亮、轻（蓝紫）；|u| 控制饱和度，中心接近中性
      function emotionHS() {
        const u = emotionU();
        const h = 0.060 + 0.600 * ((u + 1) / 2);
        const s = 0.14 + 0.42 * Math.abs(u);
        const l = 0.22 + 0.10 * AVG.loud;     // 压低明度，让自发光上色而不是发白
        return [h, s, l];
      }

      // 暖冷色偏，只改色不改亮度；palette 模式下给绘制物上色
      function emotionCast() {
        const u = emotionU();
        return [1 - 0.14 * u, 1.0, 1 + 0.14 * u];
      }

      // 返回共享的 Color 实例，每帧会被覆盖，不要长期保存
      function emotionColor() {
        const hs = emotionHS();
        _emoColor.setHSL(hs[0], hs[1], hs[2]);
        return _emoColor;
      }

      // 树冠情绪色：暖色为琥珀，冷色为青绿；不使用楼体的蓝紫，以免叶子像塑料
      const _leafColor = new THREE.Color();

      function leafEmotionColor() {
        const u = emotionU();
        const h = 0.26 + 0.14 * u;                        // 0.12 琥珀 43° 到 0.40 青绿 144°
        const s = 0.52 + 0.14 * Math.abs(u);              // 饱和度 0.52~0.66
        const l = 0.40 + 0.12 * Math.min(1, 0.35 + AVG.loud);
        _leafColor.setHSL(h, s, l);
        return _leafColor;
      }

      // 背景建筑配色：把 toneTint 直接乘到 material.color。
      // 1 与画布绘制区使用同一标准，0 为关闭；调小会让画布内外配色不一致。
      const CITY_TINT = 1.0;
      let cityTintVer = -1;
      let cityTintN = -1;   // 上次上色时的建筑数（异步加载完的要补上色）

      // 把同一条 tone 曲线应用到灯光、地面和道路；只改色，不改亮度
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
        // 道路异步建立，拿到非空表才缓存
        if (ENV_ROAD_MATS && ENV_ROAD_MATS.length) return ENV_ROAD_MATS;
        ENV_ROAD_MATS = [];
        if (!roadGroup) return ENV_ROAD_MATS;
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

      /* ==== 城市白昼 · 情绪天空（只影响白昼城市，由 LIVE_TONE 驱动） ==== */
      const SKY_MOOD = {
        topCalm: new THREE.Color(0x4a9fe6), horCalm: new THREE.Color(0xdcf3f4),
        topSad: new THREE.Color(0x586c80), horSad: new THREE.Color(0xa3b2bd),
        topJoy: new THREE.Color(0xf3b25a), horJoy: new THREE.Color(0xffb59c),
        duskTop: new THREE.Color(0x5a4b63), duskHor: new THREE.Color(0xc8845c),   // 暗淡橙黄昏
        stormTop: new THREE.Color(0x46515e),                                    // 坏天气的阴云顶
        sunWarm: new THREE.Color(0xffd08a), sunCool: new THREE.Color(0xb9c8d6),
        _top: new THREE.Color(), _hor: new THREE.Color()
      };
      const SKY_NOW = { top: new THREE.Color(), hor: new THREE.Color(), sunny: 1, dim: 1, duskK: 0, rainbowK: 0 };
      const CITY_SKY_GATE = { rain: 0, snow: 0, dry: 1, clear: 1, dusk: 1, rainbow: 1, mode: 'clear' };
      let skyRainbowA = 0;
      const skyMoodDome = (function () {
        const geo = new THREE.SphereGeometry(180, 32, 20);
        const n = geo.attributes.position.count;
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
        const m = new THREE.Mesh(geo, mat);
        m.frustumCulled = false; m.renderOrder = -1000; m.visible = false;
        m.name = 'emotion-sky';
        scene.add(m);
        return m;
      })();
      const _skyY = (function () {
        const pa = skyMoodDome.geometry.attributes.position, a = new Float32Array(pa.count);
        for (let i = 0; i < pa.count; i++) a[i] = pa.getY(i) / 180;
        return a;
      })();
      function makeSkyRainbowTexture() {
        try {
          const W = 3072, H = 1024;
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          const g = cv.getContext('2d');
          if (!g) return null;

          const sunAz = Math.atan2(sun.position.z, sun.position.x);
          const antiAz = sunAz + Math.PI;
          const uC = ((0.5 - antiAz / (Math.PI * 2)) % 1 + 1) % 1;
          const cx = uC * W, by = H * .93;   // 上移
          // 彩虹色序：外红 → 橙 → 黄 → 绿 → 蓝 → 靛 → 内紫
          // 降饱和（约 60% S / 60% L）的真实光谱色：外红→橙→黄→绿→蓝→靛→内紫
          const cols = ['hsl(4,62%,62%)', 'hsl(29,64%,60%)', 'hsl(50,62%,62%)', 'hsl(126,44%,56%)', 'hsl(202,58%,60%)', 'hsl(230,54%,64%)', 'hsl(275,44%,64%)'];
          g.lineCap = 'round';
          for (let ci = 0; ci < cols.length; ci++) {
            const rad = H * (.50 + (cols.length - 1 - ci) * (0.0125 / 3));   // 带宽 = 用户改动后的 1/3
            g.strokeStyle = cols[ci];
            for (let pass = 0; pass < 3; pass++) {
              g.globalAlpha = pass === 0 ? .22 : .08;
              g.lineWidth = H * (.0095 / 3 + pass * .0075 / 3);
              g.beginPath(); g.arc(cx, by, rad, Math.PI * .97, Math.PI * 2.03); g.stroke();   // 色带更长
            }
          }
          g.globalAlpha = 1;
          const tx = new THREE.CanvasTexture(cv);
          tx.colorSpace = THREE.SRGBColorSpace;
          // 宽度变细后高频条纹在斜视角下会走样出“鬼影”，开 mipmap + anisotropy 抗锯齿
          tx.generateMipmaps = true;
          tx.minFilter = THREE.LinearMipmapLinearFilter;
          tx.magFilter = THREE.LinearFilter;
          tx.anisotropy = Math.min(8, (renderer && renderer.capabilities) ? renderer.capabilities.getMaxAnisotropy() : 4);
          return tx;
        } catch (e) { return null; }
      }
      const skyRainbow = (function () {
        const tex = makeSkyRainbowTexture();
        if (!tex) return null;
        // 用不透明 + alphaTest 走 opaque pass（排在楼之前），depthTest 才能让彩虹严格藏在楼后；
        // 透明度不用 blending，靠 alphaTest 从强到弱收边来淡入淡出。
        const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, alphaTest: .36, depthWrite: false, fog: false, toneMapped: false });
        const m = new THREE.Mesh(new THREE.SphereGeometry(176, 48, 24), mat);
        m.frustumCulled = false; m.renderOrder = -999; m.visible = false; m.name = 'joy-rainbow';
        scene.add(m);
        return m;
      })();

      function applyEmotionSky() {
        if (mode !== 'city' || NIGHT.t > .5) {
          skyMoodDome.visible = false;
          if (skyRainbow) skyRainbow.visible = false;
          return;
        }
        skyMoodDome.visible = true;
        const u = emotionU();
        const sstep = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
        // 天气底：sun / sky / fogCol 说话；情绪只在天气允许的范围内染色
        const sunny = Math.max(0, Math.min(1, (CITY_DAY.sun - .26) / (.95 - .26)));
        const rainNow = Math.max(0, Math.min(1, CITY_WX.rain || 0));
        const snowNow = Math.max(0, Math.min(1, CITY_WINTER * Math.max(0, 1 - NIGHT.t)));
        const raining = rainNow > .02;                      // 只要实际有雨，dusk / 彩虹都关
        const clearK = sstep(.50, .72, sunny);              // clear / wind 才够晴朗；haze / storm → 0
        const snowK = sstep(.02, .25, snowNow);
        const gate = CITY_SKY_GATE;
        gate.rain = rainNow; gate.snow = snowNow;
        gate.dry = raining ? 0 : 1;
        gate.clear = clearK;
        gate.dusk = clearK * gate.dry;
        gate.rainbow = clearK * gate.dry;                 // 雪不再关彩虹：joy 会触发 auto 冬季，不能把 joy 的彩虹掐掉
        // 雨（含 ?cityrain / 音频 auto 雨）本身也要把天空压成阴天
        const rainGrey = sstep(.01, .30, rainNow);
        const overcast = Math.max(1 - sunny, rainGrey);
        const dim = Math.max(.20, Math.min(1.10, CITY_DAY.sky / 2.10) * (1 - .55 * rainGrey));
        SKY_NOW.sunny = sunny; SKY_NOW.dim = dim;
        const top = SKY_NOW.top.copy(SKY_MOOD.topCalm).lerp(SKY_MOOD.stormTop, overcast);
        const hor = SKY_NOW.hor.copy(SKY_MOOD.horCalm).lerp(CITY_DAY.fogCol, .8 * overcast);
        // dusk 参数：平静 ↔ 轻度哀伤的窗口里把天空压成暗橙；joy / 深 sad 都淡出
        const duskWin = (1 - sstep(.02, .14, u)) * (1 - sstep(.45, .95, -u));
        const duskK = Math.max(0, Math.min(1, DUSK * duskWin * gate.dusk));
        SKY_NOW.duskK = duskK;
        if (duskK > .001) { top.lerp(SKY_MOOD.duskTop, duskK); hor.lerp(SKY_MOOD.duskHor, duskK); }
        // 只有深度哀伤才转灰蓝（不再一出现负 u 就压掉 dusk）
        const deepSad = sstep(.45, .95, -u);
        if (deepSad > .001) {
          const sk = deepSad * (.40 + .60 * sunny);
          top.lerp(SKY_MOOD.topSad, sk); hor.lerp(SKY_MOOD.horSad, sk);
        }
        top.multiplyScalar(dim); hor.multiplyScalar(dim);
        const attr = skyMoodDome.geometry.attributes.color;
        for (let i = 0; i < attr.count; i++) {
          const y = _skyY[i];
          if (y >= 0) { const k = Math.pow(y, .55); attr.setXYZ(i, hor.r + (top.r - hor.r) * k, hor.g + (top.g - hor.g) * k, hor.b + (top.b - hor.b) * k); }
          else { attr.setXYZ(i, hor.r * .82, hor.g * .82, hor.b * .82); }
        }
        attr.needsUpdate = true;
        // joy → 彩虹贴图壳（慢慢淡入，不跟小节抖）；情绪窗口与 dusk 互斥
        const joyWin = sstep(.14, .42, u);
        const rbGoal = joyWin * gate.rainbow;
        if (skyRainbow) {
          if (rbGoal <= .001) skyRainbowA = 0;            // 天气/情绪不允许 → 立刻收掉，不留尾巴
          else skyRainbowA += (rbGoal - skyRainbowA) * (1 - Math.exp(-drawDt / .6));
          if (skyRainbowA < .004) skyRainbowA = 0;
          skyRainbow.visible = skyRainbowA > .004;
          skyRainbow.material.alphaTest = .34 * (1 - Math.min(1, skyRainbowA)) + .02;
        }
        SKY_NOW.rainbowK = skyRainbowA;
        gate.mode = raining ? 'rain' : (snowK > .5 ? 'snow' : (duskK > .05 ? 'dusk' : (rbGoal > .05 ? 'rainbow' : (deepSad > .5 ? 'sad' : 'clear'))));
        // 雾距 / 光强由 CITY_DAY 天气统一管；情绪只给阳光一点色温（暖色也要天气允许）
        if (sun) sun.color.lerp(SKY_MOOD.sunCool, deepSad * .30).lerp(SKY_MOOD.sunWarm, Math.max(0, u) * .25 * gate.rainbow);
      }
      globalThis.__citysky = () => console.info('[city-sky] u=' + emotionU().toFixed(2) +
        ' sunny=' + SKY_NOW.sunny.toFixed(2) + ' dim=' + SKY_NOW.dim.toFixed(2) +
        ' rain=' + CITY_SKY_GATE.rain.toFixed(2) + ' snow=' + CITY_SKY_GATE.snow.toFixed(2) +
        ' clearK=' + CITY_SKY_GATE.clear.toFixed(2) +
        ' gateDusk=' + CITY_SKY_GATE.dusk.toFixed(2) + ' gateRainbow=' + CITY_SKY_GATE.rainbow.toFixed(2) +
        ' dusk=' + DUSK.toFixed(2) + ' duskK=' + SKY_NOW.duskK.toFixed(2) +
        ' rainbow=' + SKY_NOW.rainbowK.toFixed(2) +
        ' top=#' + SKY_NOW.top.getHexString() + ' hor=#' + SKY_NOW.hor.getHexString() +
        ' mode=' + CITY_SKY_GATE.mode + ' wx=' + CITY_DAY.kind);

      /* ==== 城市白昼 · 立体云（低多边形积云，InstancedMesh） ====
         近 / 远两层球团拼成积云，放世界空间里；随情绪天空和 CITY_DAY 天气染色，
         随 CITY_DAY.wind 绕城缓缓流动（不是屏幕贴图）。?clouds=off 可关。 */
      const CITY_CLOUDS_ON = _pickRec('clouds', ['on', 'off'], 'on') === 'on';
      const CITY_CLOUDS = { built: false, layers: [], t: 0, mat: null, geo: null };
      const cityCloudGroup = new THREE.Group();
      cityCloudGroup.name = 'city-clouds';
      cityCloudGroup.visible = false;
      root.add(cityCloudGroup);

      function buildCityClouds() {
        if (CITY_CLOUDS.built || !CITY_CLOUDS_ON) return;
        CITY_CLOUDS.built = true;

        const geo = new THREE.IcosahedronGeometry(1, 1);
        { // 上白下青灰的顶点色：积云自带「受光顶 / 阴面底」
          const pa = geo.attributes.position;
          const ca = new Float32Array(pa.count * 3);
          for (let i = 0; i < pa.count; i++) {
            const yy = Math.max(0, Math.min(1, pa.getY(i) * .5 + .5));
            const k = yy * yy * (3 - 2 * yy);
            ca[i * 3] = .64 + .36 * k; ca[i * 3 + 1] = .70 + .30 * k; ca[i * 3 + 2] = .80 + .20 * k;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(ca, 3));
        }
        const mat = new THREE.MeshStandardMaterial({
          vertexColors: true, flatShading: true, roughness: 1, metalness: 0, fog: true,
          emissive: new THREE.Color(0x9fc2de), emissiveIntensity: .38,   // 提亮阴面：白昼云应是柔白的
        });
        const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion();
        const _p = new THREE.Vector3(), _sv = new THREE.Vector3(), _c = new THREE.Color();
        const _yAxis = new THREE.Vector3(0, 1, 0);

        function addLayer(cfg) {
          const puffs = [];
          for (let i = 0; i < cfg.n; i++) {
            const th = (i / cfg.n) * Math.PI * 2 + (h1(cfg.seed + i * 1.37) - .5) * .5;
            const rad = cfg.rMin + h1(cfg.seed * 1.7 + i * 2.3) * (cfg.rMax - cfg.rMin);
            const cy = cfg.yMin + h1(cfg.seed * 2.9 + i * 3.7) * (cfg.yMax - cfg.yMin);
            const W = cfg.wMin + h1(cfg.seed * 3.3 + i * 4.1) * (cfg.wMax - cfg.wMin);
            const n = cfg.pBase + Math.floor(h1(cfg.seed * 4.7 + i * 5.3) * cfg.pVar);
            const ax = Math.cos(th), az = Math.sin(th), tx = -az, tz = ax;
            for (let k = 0; k < n; k++) {
              const u = (k + .5) / n * 2 - 1;
              const offT = u * W * .44 + (h1(cfg.seed * 7.1 + i * 1.9 + k * 3.1) - .5) * W * .16;
              const offR = (h1(cfg.seed * 8.3 + i * 2.7 + k * 1.3) - .5) * W * .36;
              const offY = (h1(cfg.seed * 9.7 + i * 4.3 + k * 2.3) - .5) * W * .16;
              const rx = W * (.24 + h1(cfg.seed * 10.9 + i * 3.1 + k * 1.1) * .14);
              const ry = rx * (.55 + h1(cfg.seed * 12.3 + i * 2.9 + k * 2.7) * .20);
              const rz = rx * (.75 + h1(cfg.seed * 13.7 + i * 1.7 + k * 3.3) * .30);
              puffs.push({
                x: ax * rad + tx * offT + ax * offR, y: cy + offY, z: az * rad + tz * offT + az * offR,
                rx, ry, rz, rot: h1(cfg.seed * 15.1 + i * 5.7 + k * 1.7) * Math.PI * 2,
              });
            }
          }
          const mesh = new THREE.InstancedMesh(geo, mat, puffs.length);
          mesh.frustumCulled = false;
          mesh.castShadow = false; mesh.receiveShadow = false;
          for (let i = 0; i < puffs.length; i++) {
            const p = puffs[i];
            _p.set(p.x, p.y, p.z); _q.setFromAxisAngle(_yAxis, p.rot); _sv.set(p.rx, p.ry, p.rz);
            _m4.compose(_p, _q, _sv); mesh.setMatrixAt(i, _m4);
            const v = .86 + h1(cfg.seed * 17.3 + i * .7) * .14;   // 每团云轻微明暗差
            mesh.setColorAt(i, _c.setRGB(v, v, v));
          }
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          const g = new THREE.Group();
          g.add(mesh);
          cityCloudGroup.add(g);
          CITY_CLOUDS.layers.push({ g, mesh, speed: cfg.speed, bob: cfg.bob, ph: cfg.ph });
        }

        // 近层：抬头就有体积；远层：天际背景、吃一点雾
        addLayer({ n: 14, rMin: 36, rMax: 56, yMin: 15, yMax: 24, wMin: 3.2, wMax: 6.0, pBase: 5, pVar: 3, seed: 3.7, speed: 1.0, bob: .45, ph: 0.0 });
        addLayer({ n: 14, rMin: 70, rMax: 118, yMin: 30, yMax: 48, wMin: 6.5, wMax: 11.0, pBase: 4, pVar: 3, seed: 13.9, speed: .5, bob: .25, ph: 2.1 });
        CITY_CLOUDS.mat = mat; CITY_CLOUDS.geo = geo;
        console.info('[city] clouds ' + CITY_CLOUDS.layers.map(L => L.mesh.count).join('+') + ' puffs');
      }

      function updateCityClouds(dt) {
        if (!CITY_CLOUDS_ON) { cityCloudGroup.visible = false; return; }
        if (mode !== 'city') { cityCloudGroup.visible = false; return; }
        if (!CITY_CLOUDS.built) buildCityClouds();
        const show = NIGHT.t < .5;
        cityCloudGroup.visible = show;
        if (!show) return;
        CITY_CLOUDS.t += dt;
        const t = CITY_CLOUDS.t;
        const w = .006 + CITY_DAY.wind * .012;       // 天晴慢，有风快
        for (const L of CITY_CLOUDS.layers) {
          L.g.rotation.y += dt * w * L.speed;
          L.g.position.y = Math.sin(t * .23 + L.ph) * L.bob;
        }
        // 云的颜色跟情绪天空 + 天气（只轻染，主光仍来自太阳 / 半球光）
        const joy = Math.max(0, emotionU()) * CITY_SKY_GATE.rainbow;   // 雨天 / 非 joy 不染暖
        const sunny = SKY_NOW.sunny;
        const c = CITY_CLOUDS.mat.color;
        c.setRGB(1, 1, 1);
        c.lerp(SKY_NOW.hor, .12).lerp(CITY_DAY.fogCol, .08).lerp(SKY_MOOD.sunWarm, .12 * joy);
        c.multiplyScalar(.62 + .38 * sunny);
        CITY_CLOUDS.mat.emissive.copy(SKY_NOW.hor).lerp(SKY_MOOD.sunWarm, .12 * joy);
        CITY_CLOUDS.mat.emissiveIntensity = .22 + .20 * sunny;   // 阴雨/雾霾时云更灰更暗
      }

      function applyEnvTone() {
        if (mode !== 'city') return;          // 自然风由天气系统驱动
        if (CITY_TINT <= 0) return;
        const dayK = 1 - NIGHT.t;
        if (dayK <= 0.02) return;             // 夜景不叠加
        const c = toneTint(LIVE_TONE);
        const k = CITY_TINT * dayK;
        const mr = 1 + (c[0] - 1) * k;
        const mg = 1 + (c[1] - 1) * k;
        const mb = 1 + (c[2] - 1) * k;

        // 灯光每帧从基色重算，避免颜色叠乘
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

        // 地面由 applyGroundDrive() 单独驱动

        // 道路复用 __roadRGB 基色，夜景再压暗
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

        // 雾色和天空亮度以 CITY_DAY 天气为基色再叠着色偏（不再用首次快照 ensureEnvBase，否则天气值会被旧基色盖回）
        if (dayK >= 0.985) {
          if (scene.fog && scene.fog.color && scene.fog.color.setRGB) {
            scene.fog.color.setRGB(CITY_DAY.fogCol.r * mr, CITY_DAY.fogCol.g * mg, CITY_DAY.fogCol.b * mb);
          }
          if (typeof scene.backgroundIntensity === 'number') {
            const bi = 0.94 + 0.12 * LIVE_TONE.bright; // 明亮段天空更亮
            scene.backgroundIntensity = SKY_BG * CITY_DAY.sky * (1 + (bi - 1) * CITY_TINT);
          }
        }
      }

      /* 地面音频驱动 */
      // 情绪色偏、亮度呼吸、夜景霓虹网格叠在同一份基色上；?groundfx=0 / ?groundgrid=off 可关闭。
      function makeGroundGridTexture() {
        try {
          const S = 512;
          const cv = document.createElement('canvas');
          cv.width = cv.height = S;
          const g = cv.getContext('2d');
          if (!g) return null;
          // 黑底不发光
          g.fillStyle = '#000';
          g.fillRect(0, 0, S, S);
          // 细网格
          g.strokeStyle = 'rgba(255,255,255,0.16)';
          g.lineWidth = 1;
          const step = S / 16;
          for (let i = 0; i <= S; i += step) {
            g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke();
            g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke();
          }
          // 主网格
          g.strokeStyle = 'rgba(255,255,255,0.62)';
          g.lineWidth = 2;
          for (let i = 0; i <= S; i += S / 4) {
            g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.stroke();
            g.beginPath(); g.moveTo(0, i); g.lineTo(S, i); g.stroke();
          }
          const t = new THREE.CanvasTexture(cv);
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(24, 24);          // 每 10 单位一个主格
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          return t;
        } catch (e) { return null; }
      }

      // 地面状态：冷暖轴每小节只采一次；呼吸 / 变色共用同一个小节包络
      const GND = { barAxis: 0, barAxisCur: 0, lastPhase: 0, init: false };
      const GROUND_WARM = new THREE.Color(0xDBAF72);   // 暖色
      const GROUND_COOL = new THREE.Color(0x93B4DA);   // 冷色
      const _gndCol = new THREE.Color();

      /* 节拍跟踪 */
      // 用谱通量检测 onset、拍长直方图估周期，再用相位跟随小节。
      const TEMPO = {
        bins: new Float32Array(72),   // 0.22~1.62 秒的拍长直方图
        lo: 0.22, hi: 1.62,
        last: -1,                     // 上次 onset 时间
        lastBar: -1,                  // 上次强击重置小节起点的时间
        mean: 0,                      // flux 慢均值，自适应阈值
        period: 0.50,                 // 拍长，默认 120 BPM
        conf: 0,                      // 置信度 0..1
        phase: 0,                     // 小节内相位，0 为重音
        t: 0,                         // 累计时间
        estT: 0,                      // 距上次重估的时间
        onsetSeq: 0,                  // 检出的 onset 序号：自然风年轮 / 生长波按它触发
      };

      function tempoBinOf(d) {
        const n = TEMPO.bins.length;
        const u = (d - TEMPO.lo) / (TEMPO.hi - TEMPO.lo);
        return Math.round(u * (n - 1));
      }

      function updateTempo(dt) {
        TEMPO.t += dt;
        const flux = FEAT_T.flux || 0;
        const beats = Math.max(1, GROUND_BAR | 0);

        TEMPO.mean += (flux - TEMPO.mean) * (1 - Math.exp(-dt / 1.5));

        // onset：明显突增，且离上次至少 0.55 拍
        const thr = Math.max(0.08, TEMPO.mean * 1.35 + 0.04);
        if (flux > thr && (TEMPO.last < 0 || TEMPO.t - TEMPO.last > TEMPO.period * 0.55)) {
          TEMPO.onsetSeq++;
          if (TEMPO.last >= 0) {
            const d = TEMPO.t - TEMPO.last;
            if (d >= TEMPO.lo && d <= TEMPO.hi) {
              // 高斯撒点，容忍节拍抖动
              const c = tempoBinOf(d);
              for (let k = -2; k <= 2; k++) {
                const idx = c + k;
                if (idx < 0 || idx >= TEMPO.bins.length) continue;
                TEMPO.bins[idx] += Math.exp(-(k * k) / 2.0);
              }
            }
          }
          // 强击拉向小节起点；同一小节最多重置一次，否则鼓点会让地面每拍都起伏
          const barDurNow = Math.max(0.25, TEMPO.period * beats);
          const beatPos = TEMPO.phase * beats;
          const strong = flux > (TEMPO.mean * 2.0 + 0.10);
          let target = Math.round(beatPos) / beats;        // 默认拉到最近拍
          let gain = 0.05;
          if (strong && (TEMPO.lastBar < 0 || TEMPO.t - TEMPO.lastBar > barDurNow * 0.7)) {
            target = (TEMPO.phase > 0.5) ? 1 : 0;          // 强击落到小节起点
            gain = 0.12;
            TEMPO.lastBar = TEMPO.t;
          }
          TEMPO.phase += (target - TEMPO.phase) * gain;
          TEMPO.last = TEMPO.t;
        }

        // 每 0.5 秒重估拍长，旧权重衰减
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
            // 折叠到 70~160 BPM，避免把八分音符当成一拍
            let p = Math.max(0.27, Math.min(1.5, d));
            while (p < 0.375) p *= 2;
            while (p > 0.857) p /= 2;
            // ?bpmmul 再调整倍率
            p = Math.max(0.12, Math.min(2.4, p / BPMMUL));
            // 偏差大时直接跳
            const jump = Math.abs(p - TEMPO.period) > 0.25;
            TEMPO.period += (p - TEMPO.period) * (jump ? 0.6 : 0.25);
            TEMPO.conf = Math.min(1, bestV / (sum + 1e-6));
          } else {
            TEMPO.conf *= 0.95;
          }
        }

        // 推进小节相位
        const barDur = Math.max(0.25, TEMPO.period * beats);
        TEMPO.phase += dt / barDur;
        TEMPO.phase -= Math.floor(TEMPO.phase);
      }

      function applyGroundDrive(dt) {
        if (mode !== 'city') return;
        const wet = Math.min(1, Math.max(0, CITY_WX.rain));
        // 雨天湿地面：粗糙度降低（雨水反光感）；干时回 1.0
        if (PIX.paving && PIX.paving.roughness !== undefined) PIX.paving.roughness = 1.0 - 0.55 * wet;
        if (CITY_TINT <= 0 && GROUND_FX <= 0 && wet <= 0.001) return;
        const dayK = Math.max(0, 1 - NIGHT.t);

        // 一小节一次振动：wBar 是唯一节拍包络（TEMPO.phase 一小节一循环）
        let br = 1;
        let wBar = 1;
        // 冷暖轴也锁到小节线：每个 bar 只在相位回绕时采一次 emotionU，轴不再 0.75s 乱跳
        if (!GND.init) {
          GND.init = true; GND.lastPhase = TEMPO.phase;
          GND.barAxis = Math.max(-1, Math.min(1, emotionU())); GND.barAxisCur = GND.barAxis;
        }
        if (GND.lastPhase > .8 && TEMPO.phase < .2) GND.barAxis = Math.max(-1, Math.min(1, emotionU()));
        GND.lastPhase = TEMPO.phase;
        GND.barAxisCur += (GND.barAxis - GND.barAxisCur) * (1 - Math.exp(-dt / .18));
        const axis = GND.barAxisCur;
        const confK = Math.max(0, Math.min(1, TEMPO.conf / .35));
        if (GROUND_FX > 0) {
          wBar = Math.pow(0.5 + 0.5 * Math.cos(TEMPO.phase * Math.PI * 2), 1.4);
          const amp = GROUND_FX * (0.20 * dayK + 0.12 * NIGHT.t) * (.55 + .45 * confK);
          br = 1 + amp * (wBar * 2 - 1);
        }
        const kCol = Math.min(0.72, GROUND_FX * (0.60 * dayK + 0.24 * NIGHT.t));
        const tgt = (axis > 0) ? GROUND_WARM : GROUND_COOL;
        // 色偏与亮度共用同一个小节波：整个地面一小节只起伏一次
        const mix = Math.abs(axis) * kCol * (0.45 + 0.55 * wBar);

        if (PIX.paving && PIX.paving.color) {
          const b = ensureEnvBase('paving', PIX.paving.color);
          if (b) {
            _gndCol.copy(b).lerp(tgt, mix);
            const brW = br * (1 - 0.22 * wet);
            PIX.paving.color.setRGB(_gndCol.r * brW, _gndCol.g * brW, _gndCol.b * brW);
          }
        }

        // 夜景地面：同亮度色相偏移（不再向亮色 lerp，否则深色沥青会被抬亮数倍）；
        // 节拍只向下呼吸（重音=基线、拍间压暗），下雨时更暗
        if (PIX.pavingNight && PIX.pavingNight.color && (GROUND_FX > 0 || wet > 0.001)) {
          const bn = ensureEnvBase('pavingNight', PIX.pavingNight.color);
          if (bn) {
            const tl = (tgt.r * 0.2126 + tgt.g * 0.7152 + tgt.b * 0.0722) || 1;
            const kk = Math.min(0.5, mix * 0.5) * NIGHT_GND;
            const mr = 1 + (tgt.r / tl - 1) * kk;
            const mg = 1 + (tgt.g / tl - 1) * kk;
            const mb = 1 + (tgt.b / tl - 1) * kk;
            const brn = (1 - NIGHT_GND * GROUND_FX * 0.12 * NIGHT.t * (1 - wBar)) * (1 - 0.15 * wet);
            PIX.pavingNight.color.setRGB(bn.r * mr * brn, bn.g * mg * brn, bn.b * mb * brn);
          }
        }

        // 夜景霓虹网格
        if (PIX.pavingNight) {
          const mat = PIX.pavingNight;
          const wantGrid = GROUND_GRID && GROUND_FX > 0 && NIGHT.t > 0.01;
          if (wantGrid) {
            if (!mat.emissiveMap) {
              const tex = makeGroundGridTexture();
              if (tex) { mat.emissiveMap = tex; mat.needsUpdate = true; }
            }
            if (mat.emissiveMap && mat.emissiveMap.offset) {
              // 网格缓慢下滑，速度随能量变化
              mat.emissiveMap.offset.y =
                (mat.emissiveMap.offset.y + dt * (0.006 + 0.020 * AVG.loud)) % 1;
            }
            if (mat.emissive && mat.emissive.setHSL) {
              const hs = neonHSFor(0, NIGHT.time);
              mat.emissive.setHSL(hs[0], Math.min(0.92, hs[1]), Math.min(0.55, Math.max(0.32, hs[2])));
            }
            // 网格随小节脉冲（把节拍感从地面底色转移到网格线上）
            const gPulse = 1 + 0.35 * TEMPO.conf * (wBar * 2 - 1);
            mat.emissiveIntensity = NIGHT_GND * GROUND_FX * (0.03 + 0.22 * AVG.loud) * NIGHT.t
              * (1 + 0.6 * wet) * gPulse;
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
        if (liveTinted) return;        // 实时配色已接管
        // 基调和楼数都没变就不重复上色；异步加载的新楼会让数量变化
        if (TONE.ver === cityTintVer && cityGroup.children.length === cityTintN) return;
        cityTintVer = TONE.ver;
        cityTintN = cityGroup.children.length;

        const uS = audioLive() ? emotionU() : Math.max(-1, Math.min(1, (TONE.bright - TONE.weight - EMO_BIAS) * 2.2));
        const c = cityMoodRGB(uS);
        const r = 1 + (c[0] - 1) * CITY_TINT;
        const g = 1 + (c[1] - 1) * CITY_TINT;
        const b = 1 + (c[2] - 1) * CITY_TINT;

        let n = 0;
        if (SHARED_MAT.size > 0) {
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

      // 恢复背景建筑原色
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

      // 每帧用平滑后的实时音色驱动材质颜色
      const LIVE_TONE = { bright: 0.5, tonal: 0.5, weight: 0.5 };
      let liveTinted = false;

      function updateLiveTone(dt) {
        if (CITY_TINT <= 0) return;
        if (!audioLive()) {
          // 没音频时交回 applyCityTone
          return;
        }

        const k = 1 - Math.exp(-dt / 0.75);
        LIVE_TONE.bright += (FEAT.cent - LIVE_TONE.bright) * k;
        LIVE_TONE.tonal += ((1 - FEAT.flat) - LIVE_TONE.tonal) * k;
        LIVE_TONE.weight += (FEAT.low - LIVE_TONE.weight) * k;

        const c = cityMoodRGB(emotionU());
        const r = 1 + (c[0] - 1) * CITY_TINT;
        const g = 1 + (c[1] - 1) * CITY_TINT;
        const b = 1 + (c[2] - 1) * CITY_TINT;

        // 未被辐射到的背景建筑用整体冷暖色
        for (const mm of SHARED_MAT.values()) {
          if (mm.color && mm.color.setRGB) mm.color.setRGB(r, g, b);
        }

        // 让 applyCityTone 不再覆盖实时配色
        liveTinted = true;
      }

      let smoke = null, smokeAmt = 0;
      // 烟雾强制开关：null 自动，1 开，0 关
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
        // 有音频且基调未定时自动放烟，smokeForce 可覆盖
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

      // 相邻个体的最小半宽，避免数量增加后挤在一起
      const DRAW_LAYERS = 8;           // 体量量化档数（高度/宽度/位置的档位）
      const LAYER_H = 0.145;       // 每层的世界高度阈值，楼越高层数越多
      const LAYER_SEC = 0.030;       // 每层耗时（搭一层给多久）
      const LAYER_MAX = 40;          // 单栋最多层数（防止极高楼层数爆炸）

      const CITY_CELL_HALF = 0.78;

      // 水平裁剪面，按层显示几何（保留 y 以下部分）
      function attachLayerClip(m, outMats) {
        const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), -1);
        m.traverse(o => {
          if (!o.isMesh || !o.material) return;
          const src = o.material;
          const mat = (typeof src.clone === 'function') ? src.clone() : src;
          mat.clippingPlanes = [plane];
          mat.clipShadows = true;
          mat.envMapIntensity = 0;
          // 没有环境贴图时金属度太高会发黑，压到 0 又会丢失质感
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
      // 白天和夜景各一组，切换只改 visible
      const cityDayGroup = new THREE.Group();
      const cityNightGroup = new THREE.Group();
      cityNightGroup.visible = false;
      cityGroup.add(cityDayGroup);
      cityGroup.add(cityNightGroup);
      root.add(cityGroup);

      let cityReady = false;

      /* 像素风城市 */
      // 街区按网格排布，画布占中心 2×2 格
      const KN_COM = 'assets/kenney/commercial/';
      const KN_IND = 'assets/kenney/industrial/';
      const KN_ROAD = 'assets/kenney/roads/';
      const KN_CAR = 'assets/kenney/cars/Models/GLB format/';
      const KN_NAT = 'assets/kenney/nature/Models/GLTF format/';
      const KN_SUB = 'assets/kenney/suburban/Models/GLB format/';
      const CYB = 'assets/quaternius/cyberpunk/'; // Quaternius 赛博朋克套件

      const GS = 3.2;                                   // 格距
      const GRID_LO = -5, GRID_HI = 4;                  // 10x10 街区（+-1.6 ... +-14.4）
      const ROAD_LINES = [-4, -3, -2, -1, 1, 2, 3, 4].map(k => k * GS);

      // 建筑池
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

      // 建筑模型的真实外框（scale=1）：[中心x偏移, 中心z偏移, 半宽x, 半深z]
      // 由各 glb 的 POSITION 包围盒量出；用于把建筑缩进「格内安全区」，避免压到四周路面
      const CITY_FOOT = {
        com: {
          'building-a':[0,0,0.442,0.47], 'building-b':[0,0,0.485,0.47], 'building-c':[0,0,0.442,0.545],
          'building-d':[0,0,0.42,0.45], 'building-e':[0,0,0.82,0.504], 'building-f':[0,0,0.42,0.515],
          'building-g':[0,0,0.485,0.461], 'building-h':[0,0,0.442,0.504], 'building-i':[0,0,0.62,0.651],
          'building-j':[0,0,1.042,0.67], 'building-k':[0,0,1.042,0.471], 'building-l':[0,0,0.685,0.701],
          'building-m':[0,0,0.62,0.621], 'building-n':[0,0,1.16,0.91], 'building-skyscraper-a':[0,0,0.68,0.68],
          'building-skyscraper-b':[0,0,0.68,0.68], 'building-skyscraper-c':[0,0,0.64,0.694], 'building-skyscraper-d':[0,0,0.64,0.694],
          'building-skyscraper-e':[0,0,0.647,0.621],
        },
        ind: {
          'building-a':[0.001,0,1.042,0.621], 'building-b':[0.001,-0.008,1.042,0.631], 'building-c':[0.096,0.143,0.938,1.054],
          'building-d':[0,-0.09,0.442,0.71], 'building-e':[0,0.249,0.842,0.645], 'building-f':[-0.453,0.254,0.895,0.64],
          'building-g':[0,0,0.839,0.642], 'building-h':[-0.581,0.279,0.661,0.655], 'building-i':[-0.434,0.274,0.514,0.65],
          'building-j':[-0.435,0.274,0.513,0.65], 'building-k':[0,-0.007,0.651,0.457], 'building-l':[-0.422,0.224,1.042,0.935],
          'building-m':[0,0,0.658,0.85], 'building-n':[-0.452,0.56,0.488,0.71], 'building-o':[-0.442,0.62,0.442,0.62],
          'building-p':[0,0,0.842,0.496], 'building-q':[-0.228,0.011,1.07,0.885], 'building-r':[0,0,1.242,0.636],
          'building-s':[-0.01,0,1.06,0.458], 'building-t':[0,0,0.861,0.695], 'water-tower':[0,0,0.453,0.442],
          'detail-tank-large':[0,-0.07,0.754,0.824],
        },
        sub: {
          'building-type-a':[0,0,0.65,0.514], 'building-type-b':[0,0,0.914,0.57], 'building-type-c':[0,0,0.643,0.514],
          'building-type-d':[0,0,0.878,0.514], 'building-type-e':[0,0,0.65,0.514], 'building-type-f':[0,0,0.714,0.703],
          'building-type-g':[0,0,0.725,0.589], 'building-type-h':[0,0,0.65,0.458], 'building-type-i':[0,0,0.643,0.514],
          'building-type-j':[0,0,0.685,0.458], 'building-type-k':[0,0,0.46,0.51], 'building-type-l':[0,0,0.517,0.51],
          'building-type-m':[0,0,0.714,0.714], 'building-type-n':[0,0,0.892,0.689], 'building-type-o':[0,0,0.635,0.514],
          'building-type-p':[0,0,0.62,0.495], 'building-type-q':[0,0,0.62,0.464], 'building-type-r':[0,0,0.514,0.51],
          'building-type-s':[0,0,0.703,0.543], 'building-type-t':[-0.007,0,0.657,0.703], 'building-type-u':[0,0,0.714,0.543],
        },
      };
      // 格内安全区半宽：格半宽 GS/2=1.6 − 路半宽 0.5 − 0.05 余量
      const CITY_SAFE = GS / 2 - 0.55;

      // 旋转后的外框特征（scale=1）：半宽 hw / 半深 hd / bbox 中心相对模型原点的偏移 ccx,ccz
      function cityFootOf(base, name, rot) {
        const ft = (CITY_FOOT[base] || {})[name] || [0, 0, 0.62, 0.47];
        const c = Math.cos(rot), s = Math.sin(rot);
        return {
          hw: Math.abs(c) * ft[2] + Math.abs(s) * ft[3],
          hd: Math.abs(s) * ft[2] + Math.abs(c) * ft[3],
          ccx: c * ft[0] + s * ft[1],
          ccz: -s * ft[0] + c * ft[1],
        };
      }

      // 单栋用：用模型真实外框（含旋转）把建筑缩进安全区，只缩不放，返回新 sc 与实际 AABB
      function cityFitFoot(sc, base, name, rot, bx, bz, cx, cz) {
        const ft = (CITY_FOOT[base] || {})[name];
        if (!ft) return { sc: sc, x: bx, z: bz, hx: 0.62 * sc, hz: 0.62 * sc, clamped: false };
        const f = cityFootOf(base, name, rot);
        const sc0 = sc;
        for (let it = 0; it < 10; it++) {
          const cur = Math.max(
            Math.abs(bx - cx + f.ccx * sc) + f.hw * sc,
            Math.abs(bz - cz + f.ccz * sc) + f.hd * sc);
          if (cur <= CITY_SAFE + 1e-6) break;
          sc *= CITY_SAFE / cur * 0.999;
        }
        return { sc: sc, x: bx + f.ccx * sc, z: bz + f.ccz * sc,
          hx: f.hw * sc, hz: f.hd * sc, clamped: sc < sc0 - 1e-9 };
      }

      // 中心是商业核心，外围按方位角分住宅、商业、工业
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

      // colormap.png 经 HSV 重映射出的配色变体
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

      // 基调对应的建筑原型，按 bright × tonal 分四类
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

      // 调试：__tone(0.1, 0.1, 0.9) 立即应用一组基调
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
      // 调试：__smoke(1) 开烟，__smoke(0) 关烟，__smoke() 恢复自动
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

      // 调试：__nature() 输出当前参数、被拒绝的参数和植被改色统计
      function auditVegColor() {
        let total = 0, missing = 0, metallic = 0, rough = 0;
        const groups = [natureGroup, natureBgGroup];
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
              if (m.__vegOrig === undefined) missing++;   // vegRecolor 改过的材质会带这个标记
              // 没有环境反射时金属度太高会发黑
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

      // 调试：__pine() 输出针叶树的旱化清除状态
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
        console.info('[pine] arid=' + BIO.arid.toFixed(2) + ' dryveg=' + DRY_VEG.toFixed(2) +
          ' cut=' + pineCutValue(BIO.arid, DRY_VEG).toFixed(2) +
          ' shedEntries=' + sh + ' pineEntries=' + shp +
          ' pineInst=' + totP + ' hidden=' + hidP +
          ' clonePines=' + PINE_OBJS.length + ' cloneVisible=' + pv);
      }
      globalThis.__pine = __pine;

      // 调试：__night() 输出夜景材质、灯光和曝光
      function __night() {
        const kids = cityNightGroup.children.length;
        let emissiveOn = 0, zero = 0, win = 0, withMap = 0, noEmissive = 0;
        if (NIGHT_MAT) {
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
        // 绘制物装饰层数量，切夜景后不应增长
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

      // 给中央画布留出视线走廊，否则前景高楼会挡住它
      function inViewCorridor(cx, cz) {
        if (Math.hypot(cx, cz) > 18.0) return false;
        const a = Math.atan2(cx, cz);              // 相对 +z 的方位角
        return Math.abs(a - 0.42) < 0.385;         // ≈ ±22°
      }

      const roadGroup = new THREE.Group();
      roadGroup.visible = false;
      root.add(roadGroup);

      const roadDetailGroup = new THREE.Group();
      roadDetailGroup.visible = false;
      root.add(roadDetailGroup);

      const carGroup = new THREE.Group();
      carGroup.visible = false;
      root.add(carGroup);

      const natureGroup = new THREE.Group();
      natureGroup.visible = false;
      root.add(natureGroup);

      // 两圈纯 unlit 体量，压住地平线
      const skylineGroup = new THREE.Group();
      skylineGroup.visible = false;
      root.add(skylineGroup);

      function buildSkyline() {
        const YAXIS = new THREE.Vector3(0, 1, 0);
        const makeLayer = (count, rMin, rMax, hMin, hMax, color, seed, wMin, wMax) => {
          const geo = new THREE.BoxGeometry(1, 1, 1);
          geo.translate(0, 0.5, 0);                       // 底面对齐地面
          const mat = new THREE.MeshBasicMaterial({ color, fog: true });
          (skylineGroup.userData.skMats || (skylineGroup.userData.skMats = [])).push({ mat, day: mat.color.clone(), night: new THREE.Color(0x1a2233) });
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

        // 近层深而矮，远层浅而高
        skylineGroup.add(makeLayer(165, 19, 31, 2.2, 7.0, 0x4C4B45, 0.0, 1.0, 3.2));
        skylineGroup.add(makeLayer(210, 34, 56, 4.0, 13.0, 0x6E6C64, 3.3, 1.4, 4.2));
        console.info('[剪影] 375 个远景体量');
      }

      // 画布上的绘制物直接用 Kenney 模型，体量随响度变化，按层长出
      const penGroup = new THREE.Group();
      penGroup.visible = false;
      penGroup.position.y = 0.058;          // 抬到画布表面
      root.add(penGroup);

      // 槽位按中心、四角、四边的顺序排，前 N 个最均衡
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

      // 夜景绘制物专用池：带发光招牌的赛博平台
      const PEN_NIGHT_POOL = [
        [CYB, 'Cyberpunk Platform-ctQ5CDmraQ'],
        [CYB, 'Cyberpunk Platform-J3AJSwqmBJ'],
        [CYB, 'Cyberpunk Platform-ctQ5CDmraQ'],
        [CYB, 'Cyberpunk Platform-J3AJSwqmBJ'],
        [CYB, 'Cyberpunk Platform'],
        [CYB, 'Cyberpunk Platform-dHymLbsOMY'],
      ];

      const PEN = [];

      // 无人机只做小点缀，不放大
      const CYB_ROBOTS = [
        CYB + 'Robot Enemy Flying.glb',
        CYB + 'Robot Enemy Flying Gun.glb',
      ];
      let ROBOT_PROTOS = null;
      let robotLoading = null;
      const ROBOTS_ON = _pickRec('bots', ['on', 'off'], 'on') === 'on';
      const NIGHT_BOTS = { pads: [], bots: [], active: null, lastOnset: -1, cooldownT: 0, jumps: 0, padsBuilt: false, linkMat: null, flashMat: null, flashLine: null, fxRings: [], fxRingMats: [], beam0: null, beam1: null, beamMat0: null, beamMat1: null, sparkLine: null, sparkGeo: null, sparkMat: null, sparkCount: 0 };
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

      // 把模型下半部分竖向拉伸，用来拉高夜景平台的支撑段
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

      function clearPenModels() {
        // 清掉上一套 pen 模型，释放夜间装饰层。
        for (const p of PEN) {
          if (!p) continue;
          disposePenEdges(p);
          if (!p.nightPen && p.mats) {
            for (const mm of p.mats) { try { if (mm && mm.dispose) mm.dispose(); } catch (e) { } }
          }
          if (p.wrap) penGroup.remove(p.wrap);
        }
        disposePenBeacon();
        disposeNightHolo();
        PEN.length = 0;
        penGroup.visible = false;
      }

      function buildPensForArch(arch) {
        const token = ++penToken;
        clearPenModels();
        penGroup.visible = true;

        const loader = new GLTFLoader();
        loadColormaps().then(() => loadRobots(loader)).then(() => {
          if (token !== penToken) return;
          // 夜景绘制物改用带发光招牌的赛博平台
          const useNightPool = nightOn && mode === 'city';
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

              // 商业楼用配色变体，工业楼保持原色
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
              if (!useNightPool) addCitySnowHeights(m);   // 白昼 pen 楼：同一套冬季雪顶 / 侧壁去饱和

              // 招牌材质要在 attachLayerClip 之后取；它会克隆材质，提前取到的引用不会生效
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
                    // 这批模型基色很暗、金属度 0.4，场景又没有环境贴图，不处理就是纯黑体块
                    if (mt.color && mt.color.multiplyScalar) mt.color.multiplyScalar(1.35);
                    if (mt.metalness !== undefined && mt.metalness > 0.10) mt.metalness = 0.10;
                    if (mt.roughness !== undefined) {
                      mt.roughness = Math.min(0.85, Math.max(0.55, mt.roughness));
                    }
                    // 把基色亮度归一化成自发光权重，保留几种灰度的层次差
                    let luma = 0.5;
                    if (mt.color) {
                      luma = mt.color.r * 0.2126 + mt.color.g * 0.7152 + mt.color.b * 0.0722;
                    }
                    mt.__baseLuma = Math.max(0.30, Math.min(1.0, 0.30 + 0.55 * (luma / 0.36)));
                    // 色相留给 updateNight 每帧写入
                    if (mt.emissive && mt.emissive.setRGB) mt.emissive.setRGB(1, 1, 1);
                    mt.emissiveIntensity = 0;
                    mt.needsUpdate = true;
                    bodyMats.push(mt);
                  }
                });
              }
              // 部分楼顶放一个小型无人机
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
                      // 无人机也要受裁剪面约束，否则会提前浮出来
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

              // 轮廓线：每个 pen 合并成 1 个 draw call
              let penEdge = null;
              if (useNightPool) {
                try { penEdge = buildPenEdges(m, clipPlane); } catch (e) { penEdge = null; }
              }

              const wrap = new THREE.Group();
              wrap.position.set(slot.x, 0, slot.z);
              wrap.add(m);
              penGroup.add(wrap);
              PEN[i] = {
                wrap, mesh: m, rawH, rawW, slot, build: 0, clipPlane, mats,
                nightPen: useNightPool, signMats: signMats, bodyMats: bodyMats,
                edges: (penEdge ? [penEdge] : null), topY: 0
              };
              if (useNightPool) {
                try { rebuildNightHoloWires(); } catch (e) { }
              }
            }).catch(e => console.warn('[绘制] ' + pick[1], e && e.message));
          });

          // 信标光点：1 个 Points 承载全部 pen，屏幕尺寸恒定
          if (useNightPool) buildPenBeacon(PEN_SLOTS.length);

          console.info('[绘制] 原型 ' + arch + ' · ' + pool.length + ' 种模型 · ' + PEN_SLOTS.length + ' 槽');
        });
      }

      function buildPens() {
        // 城市白昼不再生成九栋 pen 绘制楼：完全移除 / 不加载 / 不显示。
        // 夜景原本的赛博 pen 平台仍保留，不受这次白昼结构改造影响。
        if (!nightOn) {
          if (PEN.length || penGroup.visible || penArch) {
            clearPenModels();
            penArch = null;
          }
          return;
        }
        if (!TONE.ready) return;               // 曲子基调未定先不加载
        const arch = toneArchetype();
        if (penArch === arch) return;
        penArch = arch;
        buildPensForArch(arch);
      }

      /* 夜景绘制物装饰层 */
      // 平台在夜里几乎是黑的，补上顶部信标和轮廓线，远看也能认出体块。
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
        // 每个 pen 一个顶点色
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

      // 把一个 pen 的棱边合并成 LineSegments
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
          try { eg = new THREE.EdgesGeometry(o.geometry, 45); } catch (e) { return; }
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

      /* ---------- 夜景 pen 全息投影：把 pen 线框放大、抬到城市上空 ---------- */
      const NIGHT_HOLO_Y = 11.6;          // 全息体悬浮高度（城市上空）
      const NIGHT_HOLO_W = 2.35;          // 每栋 pen 全息体的目标宽度
      const NIGHT_HOLO_SPREAD = 1.55;     // 与 pen 槽位同比例铺开
      // 每栋 pen 的色相偏移（加到 uHue=0.50 上）：青 → 蓝 → 紫 → 粉 → 品红 → 玫红 → 红 → 橙 → 金
      const NIGHT_HOLO_HUES = [0.0, 0.075, 0.15, 0.225, 0.30, 0.375, 0.45, 0.525, 0.60];
      const HOLO = { group: null, wires: null, mat: null, beam: null, beamMat: null, ring: null, logged: false };

      // 全息线框：逐顶点色相(aHoloHue) → HSV 光谱色，再叠空间/时间起伏 → 青蓝紫粉金流动
      function makeHoloWireMat() {
        return new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 }, uOp: { value: 0 },
            uHue: { value: 0.50 }, uSat: { value: 0.68 },
          },
          vertexShader: [
            'varying vec3 vHW;',
            'attribute float aHoloHue;',
            'varying float vHHue;',
            'void main() {',
            '  vec4 wp = modelMatrix * vec4(position, 1.0);',
            '  vHW = wp.xyz;',
            '  vHHue = aHoloHue;',
            '  gl_Position = projectionMatrix * viewMatrix * wp;',
            '}',
          ].join('\n'),
          fragmentShader: [
            'uniform float uTime;',
            'uniform float uOp;',
            'uniform float uHue;',
            'uniform float uSat;',
            'varying vec3 vHW;',
            'varying float vHHue;',
            'vec3 hsv2rgb(vec3 c) {',
            '  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);',
            '  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);',
            '  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);',
            '}',
            'void main() {',
            '  float band = 0.5 + 0.5 * sin(vHW.y * 1.55 - uTime * 2.3);',
            '  float scan = smoothstep(0.45, 1.0, band);',
            '  float flick = 0.82 + 0.15 * sin(uTime * 26.0);',
            '  float hue = uHue + vHHue',
            '    + 0.055 * sin(vHW.x * 0.55 + vHW.y * 0.35 + uTime * 0.33)',
            '    + 0.045 * sin(vHW.z * 0.80 - uTime * 0.47);',
            '  vec3 col = hsv2rgb(vec3(fract(hue), uSat, 1.0));',
            '  col = mix(col, vec3(1.0), scan * 0.22);',
            '  gl_FragColor = vec4(col * (0.72 + 0.6 * scan), uOp * (0.34 + 0.66 * scan) * flick);',
            '}',
          ].join('\n'),
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        });
      }

      function makeHoloBeamMat() {
        return new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 }, uOp: { value: 0 }, uHue: { value: 0.50 }, uSat: { value: 0.62 } },
          vertexShader: [
            'varying vec2 vUv;',
            'void main() {',
            '  vUv = uv;',
            '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
            '}',
          ].join('\n'),
          fragmentShader: [
            'uniform float uTime;',
            'uniform float uOp;',
            'uniform float uHue;',
            'uniform float uSat;',
            'varying vec2 vUv;',
            'vec3 hsv2rgb(vec3 c) {',
            '  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);',
            '  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);',
            '  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);',
            '}',
            'void main() {',
            '  float streak = 0.55 + 0.45 * sin(vUv.x * 42.0 + uTime * 1.3);',
            '  float fade = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.82, vUv.y);',
            '  float up = 0.30 + 0.70 * (1.0 - vUv.y);',
            '  float hue = uHue + 0.09 * sin(vUv.x * 12.566 + uTime * 0.42) + 0.20 * (1.0 - vUv.y)',
            '    + 0.05 * sin(vUv.x * 31.4 - uTime * 0.7);',
            '  vec3 col = hsv2rgb(vec3(fract(hue), uSat, 1.0));',
            '  gl_FragColor = vec4(col, uOp * (0.06 + 0.16 * streak) * fade * up);',
            '}',
          ].join('\n'),
          transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        });
      }

      function disposeNightHolo() {
        if (!HOLO.group) return;
        root.remove(HOLO.group);
        HOLO.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
        if (HOLO.mat) HOLO.mat.dispose();
        if (HOLO.beamMat) HOLO.beamMat.dispose();
        HOLO.group = null; HOLO.wires = null; HOLO.mat = null;
        HOLO.beam = null; HOLO.beamMat = null; HOLO.ring = null; HOLO.logged = false;
      }

      function ensureNightHolo() {
        if (HOLO.group) return HOLO.group;
        const g = new THREE.Group();
        g.visible = false;
        g.position.set(0, NIGHT_HOLO_Y, 0);
        g.scale.setScalar(1.2);
        root.add(g);
        HOLO.group = g;

        HOLO.mat = makeHoloWireMat();
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
        HOLO.wires = new THREE.LineSegments(wg, HOLO.mat);
        HOLO.wires.frustumCulled = false;
        HOLO.wires.renderOrder = 6;
        g.add(HOLO.wires);

        // 上升的扫描环
        const rp = [], rh = [];
        const RN = 80, RR = 3.3;
        for (let i = 0; i < RN; i++) {
          const a0 = i / RN * Math.PI * 2, a1 = (i + 1) / RN * Math.PI * 2;
          rp.push(Math.cos(a0) * RR, 0, Math.sin(a0) * RR, Math.cos(a1) * RR, 0, Math.sin(a1) * RR);
          rh.push(a0 / (Math.PI * 2) * 0.60, a1 / (Math.PI * 2) * 0.60);
        }
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rp), 3));
        rg.setAttribute('aHoloHue', new THREE.BufferAttribute(new Float32Array(rh), 1));
        HOLO.ring = new THREE.LineSegments(rg, HOLO.mat);
        HOLO.ring.frustumCulled = false;
        HOLO.ring.renderOrder = 6;
        g.add(HOLO.ring);

        // 全息投影光锥：从画布向上张开到全息体
        const bh = NIGHT_HOLO_Y - 0.06;
        const bg = new THREE.CylinderGeometry(4.6, 1.9, bh, 28, 1, true);
        HOLO.beamMat = makeHoloBeamMat();
        HOLO.beam = new THREE.Mesh(bg, HOLO.beamMat);
        HOLO.beam.position.y = -bh / 2;
        HOLO.beam.frustumCulled = false;
        HOLO.beam.renderOrder = 5;
        g.add(HOLO.beam);
        return g;
      }

      // 把当前所有 pen 的棱边放大合并成城市上空的全息线框（每加载一栋 pen 刷新一次）
      function rebuildNightHoloWires() {
        ensureNightHolo();
        const pts = [], hues = [];
        let nPen = 0;
        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p || !p.edges || !p.edges.length) continue;
          const eg = p.edges[0].geo;
          const pa = eg && eg.attributes && eg.attributes.position;
          if (!pa) continue;
          let bb = eg.boundingBox;
          if (!bb) { eg.computeBoundingBox(); bb = eg.boundingBox; }
          if (!bb) continue;
          const w = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, 0.001);
          const s = NIGHT_HOLO_W / w;
          const ox = p.slot.x * NIGHT_HOLO_SPREAD, oz = p.slot.z * NIGHT_HOLO_SPREAD;
          const hueBase = NIGHT_HOLO_HUES[i % NIGHT_HOLO_HUES.length];
          const yh = Math.max(0.001, bb.max.y - bb.min.y);
          for (let k = 0; k < pa.count; k++) {
            const yy = (pa.getY(k) - bb.min.y) / yh;
            pts.push(pa.getX(k) * s + ox, (pa.getY(k) - bb.min.y) * s, pa.getZ(k) * s + oz);
            hues.push(hueBase + yy * 0.05);
          }
          nPen++;
        }
        // 底部全息环 + 刻度 + 内圈虚线（色相随角度走完半圈 → 彩虹环）
        const y0 = -0.02, r0 = 4.9, N = 96;
        for (let i = 0; i < N; i++) {
          const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
          pts.push(Math.cos(a0) * r0, y0, Math.sin(a0) * r0, Math.cos(a1) * r0, y0, Math.sin(a1) * r0);
          hues.push(a0 / (Math.PI * 2) * 0.60, a1 / (Math.PI * 2) * 0.60);
        }
        for (let i = 0; i < 48; i++) {
          const a = i / 48 * Math.PI * 2;
          pts.push(Math.cos(a) * (r0 + 0.16), y0, Math.sin(a) * (r0 + 0.16),
            Math.cos(a) * (r0 + (i % 4 === 0 ? 0.55 : 0.30)), y0, Math.sin(a) * (r0 + (i % 4 === 0 ? 0.55 : 0.30)));
          hues.push(a / (Math.PI * 2) * 0.60, a / (Math.PI * 2) * 0.60);
        }
        for (let i = 0; i < 64; i += 2) {
          const a = i / 64 * Math.PI * 2, b = a + 0.055;
          pts.push(Math.cos(a) * 3.4, y0, Math.sin(a) * 3.4, Math.cos(b) * 3.4, y0, Math.sin(b) * 3.4);
          hues.push(a / (Math.PI * 2) * 0.60, b / (Math.PI * 2) * 0.60);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.length ? pts : [0, 0, 0]), 3));
        geo.setAttribute('aHoloHue', new THREE.BufferAttribute(new Float32Array(hues.length ? hues : [0]), 1));
        HOLO.wires.geometry.dispose();
        HOLO.wires.geometry = geo;
        HOLO.nPen = nPen;
        if (nPen > 0 && !HOLO.logged) {
          HOLO.logged = true;
          console.info('[全息] 城市上空 pen 全息线框 ' + nPen + ' 栋 · ' + ((pts.length / 6) | 0) + ' 线段');
        }
      }


      function rebuildPens() {
        const bH = easeBar(buildT, 0.10, 0.52);
        const k0 = avgScale();

        // 数量由平均响度决定；基调未定时不绘制
        const N = (audioLive() && TONE.ready) ? targetDrawCount('city') : 0;

        const L = DRAW_LAYERS;
        // 尺寸不量化，避免整档跳变
        const kQ = k0;
        const kPos = Math.round((0.80 + 0.30 * k0) * L) / L;
        const SH = ARCH_SHAPE[penArch] || ARCH_SHAPE.C;
        const denom = Math.max(1, PEN_SLOTS.length - 1);


        const qH = 0.78 + 0.50 * AVG.pitch;
        const qW = 0.86 + 0.26 * AVG.flat;

        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p) continue;
          const slot = p.slot;

          const t0 = 0.08 + i * (0.54 / denom);
          const want = (i < N && buildT >= t0) ? 1 : 0;

          // 先算整栋目标尺寸，与建造进度无关
          const h0 = slot.h * kQ * qH * SH.h * (0.35 + 0.65 * bH);
          const w0 = slot.w * kQ * qW * SH.w;

          const fit = fitToCanvas(slot.x * kPos, slot.z * kPos, w0 / 2, CITY_CELL_HALF);
          const sxzT = Math.max(0.001, (w0 * fit.hFactor) / p.rawW);

          const syT = p.nightPen ? sxzT
            : Math.max(0.001, (h0 * fit.vBoost) / p.rawH);
          // 尺寸渐变都从这里过渡
          smoothPenScale(p, sxzT, syT, drawDt);
          const sxz = p.sxzCur;
          const sy  = p.syCur;
          const topY = p.rawH * sy;
          p.topY = topY;                 // 信标光点用

          // 按层高把整栋分成若干层，再等分厚度，避免顶层偏薄
          const nLay = Math.max(1, Math.min(LAYER_MAX, Math.round(topY / LAYER_H)));
          const thick = topY / nLay;                        // 实际每层厚度（≈ LAYER_H）
          const rate = Math.min(1, drawDt / (LAYER_SEC * nLay));
          p.build = Math.max(0, Math.min(1, p.build + (want ? rate : -rate)));

          const layers = Math.floor(p.build * nLay + 1e-6);
          p.wrap.visible = layers > 0;
          if (!p.wrap.visible) { p.clipPlane.constant = -1; continue; }

          p.wrap.position.set(fit.x, 0, fit.z);
          p.wrap.scale.set(sxz, sy, sxz);

          // 颜色与颜色波已移除；白昼 pen 只保留结构、楼层裁剪与材质原色。
          // 裁剪面按层数上抬
          p.clipPlane.constant = layers * thick + 0.002;

          p.wrap.rotation.y = i * 0.72;
        }
      }

      // Nature Kit 树约 1.7 高，和 City Kit 建筑比例接近，不用缩放
      const NAT_TREES = [
        'tree_default', 'tree_simple', 'tree_thin', 'tree_oak', 'tree_tall',
        'tree_fat', 'tree_detailed', 'tree_blocks', 'tree_cone',
        'tree_pineTallA', 'tree_pineRoundA', 'tree_small',
        // 秋叶变体
        'tree_oak_fall', 'tree_cone_fall', 'tree_default_fall', 'tree_tall_fall',
      ];
      const NAT_BUSH = ['plant_bush', 'plant_bushLarge', 'plant_bushDetailed'];
      const NAT_GRASS = ['grass', 'grass_large', 'grass_leafs', 'grass_leafsLarge', 'plant_flatShort'];
      const NAT_FLOWER = ['flower_purpleA', 'flower_redA', 'flower_yellowA',
        'flower_redB', 'flower_purpleB', 'flower_yellowB'];

      // 行道树：沿道路两侧隔一格种一棵，避开建筑和路灯
      // Nature Kit 模型没有贴图，颜色由材质名决定
      const VEG_HUE = VEG_HUE_P;
      const VEG_HUE_K = 0.06;
      const VEG_SAT = VEG_SAT_P;
      const VEG_SAT_K = 0.12;
      const VEG_L_MUL = VEG_L_MUL_P;
      const VEG_MAT_SET = { grass: 1, leafsGreen: 1, leafsDark: 1 };
      // 枫叶原色是橙，压成更深的红
      const MAPLE_MAT = { leafsFall: 1 };
      const MAPLE_HUE = 0.080;
      const MAPLE_SAT = 0.84;
      const MAPLE_LIG = 0.42;
      // 改色后的最终基色，冬季发白从这里重算
      const VEG_TINT_MATS = [];
      // 旱化实际作用的材质，由场景遍历收集
      const VEG_DRY_MATS = [];
      let vegDryT = 0, vegDryLogged = false, vegTintDirty = false, vegCollectLogged = false;
      // 旱化时树冠转枯黄，只作用于叶材质
      const DRY_COLOR = new THREE.Color(0x7e682c);      // 枯黄
      const DRY_K = 0.80;                               // 最大混入比例
      // 秋、冬两季的指标上限：都和旱化（0.64）同一个量级，避免冬季独大 / 秋季空转
      const AUTUMN_COLOR = new THREE.Color(0xB5652A);   // 秋叶赭橙
      const AUTUMN_K = 0.70;                            // 树冠向秋色混合的上限
      const WINTER_VEG = 0.72;                          // 冬季植被覆白上限（原 0.85）
      const WINTER_GROUND = 0.86;                       // 冬季雪地不透明度上限（原 0.96）
      const WINTER_GRASS = 0.55;                        // 冬季草地提亮（原 0.75）
      const WINTER_FALL = 0.85;                         // 冬季飘雪不透明度（原 0.92）
      // 仙人掌单独用一套旱化色，不跟草木一起变枯黄
      const CACTUS_DRY_COLOR = new THREE.Color(0x4FA85A);
      // 旱化时转枯黄的材质；树干和花朵不受影响
      const VEG_DRY_NAMES = /^(leaf|grass)/i;
      const VEG_MAT_DONE = new Set();
      // 调试用：实际改到的材质，以及名字像植被但没改的材质
      const VEG_RECOLORED_NAMES = new Set();
      const VEG_SKIP_NAMES = new Set();
      const VEG_LOOKS_VEG = /grass|leaf|plant|bush|cactus|fern/i;
      // 草丛实例统计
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
          if (VEG_LOOKS_VEG.test(nm)) VEG_SKIP_NAMES.add(nm);   // 记录名字像植被却未改色的材质
          return;
        }
        if (VEG_MAT_DONE.has(mat.uuid)) return;
        VEG_MAT_DONE.add(mat.uuid);
        // 保留原始颜色，避免重复调用叠加改色
        if (mat.__vegOrig === undefined) mat.__vegOrig = mat.color.clone();
        const o = mat.__vegOrig;

        // 在 sRGB 空间做 HSL 调整，更接近看到的颜色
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
        // 枫叶直接给红
        const nh = isMaple ? MAPLE_HUE : (VEG_HUE + (h0 - VEG_HUE) * VEG_HUE_K);
        const ns = isMaple ? MAPLE_SAT : (VEG_SAT + s0 * VEG_SAT_K);
        const nl = isMaple ? MAPLE_LIG
          : Math.min(0.72, Math.max(0.18, l0 * VEG_L_MUL));

        // HSL 转回 RGB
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
        // 记下最终基色，避免逐帧累积
        mat.__vegTint = mat.color.clone();
        VEG_TINT_MATS.push(mat);
        mat.needsUpdate = true;
      }

      // Kenney 的 glTF 金属度写死为 1，场景又没有环境贴图，统一清掉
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
        // 植被全部改成粗糙漫反射，避免金属高光
        if (mat.roughness !== undefined && mat.roughness < 0.9) mat.roughness = 1.0;
        mat.needsUpdate = true;
      }



      // 白天建筑占地，用于给行道树避让
      const CITY_BLOCKS = [];

      // 整个场景的装饰性建筑（中央 pen 画布之外的日间街区楼群）。
      // 音频只改它们的楼高 / 建筑种类；pen 九栋不走这套结构切换。
      const CITY_DECOR = [];
      // 只负责慢速音频特征的公共输入；不再保存“全城改型”的总开关 / 总波次。
      const DECOR_AUDIO = {
        bright: 0.5, tonal: 0.5, low: 0.5, pitch: 0.5, loud: 0.0, ready: false,
      };
      const DECOR_EVENTS = [];                 // 正在进行的局部扫描事件（最多 2 个）
      const DECOR_SCHEDULER = { serial: 0, gap: 0, maxActive: 2 };

      const decorGLTFCache = new Map();
      function decorGLTF(loader, url) {
        let pr = decorGLTFCache.get(url);
        if (!pr) {
          pr = loader.loadAsync(url);
          decorGLTFCache.set(url, pr);
          pr.catch(() => decorGLTFCache.delete(url));
        }
        return pr;
      }

      function decorPoolFor(base) {
        if (base === 'com') return POOL_COM;
        if (base === 'ind') return POOL_IND;
        return SUBURB_HOUSES;
      }

      function decorStyleFromBits(hiB, hiT) { return (hiB ? 2 : 0) + (hiT ? 1 : 0); }

      // Pick a different model from the same zone pool that still fits inside the
      // building's original half-extent (so roads / neighbours are never invaded).
      function decorTargetName(d, style, salt) {
        const pool = decorPoolFor(d.base);
        if (!pool || !pool.length) return null;
        // Keep ordinary buildings from all collapsing into utility tanks when
        // their larger alternatives do not fit the original footprint.
        const valid = [];
        for (const nm of pool) {
          if (nm === d.name || nm === 'water-tower' || nm === 'detail-tank-large') continue;
          const f = cityFootOf(d.base, nm, d.rot);
          if (f.hw * d.sc <= d.hx + .002 && f.hd * d.sc <= d.hz + .002) valid.push(nm);
        }
        if (!valid.length) return null;
        const pick = Math.floor(h1(d.seed * 57.3 + style * 13.7 + (salt || 0) * 7.1 + 3.1) * valid.length) % valid.length;
        return valid[pick];
      }

      function decorLocalStyle(d) {
        const b = clamp01(DECOR_AUDIO.bright + d.brightBias);
        const t = clamp01(DECOR_AUDIO.tonal + d.tonalBias);
        return decorStyleFromBits(b >= .5, t >= .5);
      }

      // --- 局部扫描换型：旧楼与新楼同时存在，用世界空间裁剪面从一侧扫到另一侧。 ---
      // 只为正在换型的那 2–4 栋克隆材质；公共 SHARED_MAT 不能挂单栋的裁剪面。
      function decorClipMaterial(root, plane) {
        const saved = [];
        root.traverse(o => {
          if (!o.isMesh || !o.material) return;
          const orig = o.material;
          const cloneOne = src => {
            const c = src.clone();
            c.clippingPlanes = [plane];
            c.clipShadows = true;
            c.onBeforeCompile = src.onBeforeCompile;
            c.customProgramCacheKey = src.customProgramCacheKey;
            c.needsUpdate = true;
            return c;
          };
          if (Array.isArray(orig)) {
            const copies = orig.map(cloneOne);
            o.material = copies;
            saved.push({ o, orig, copies });
          } else {
            const c = cloneOne(orig);
            o.material = c;
            saved.push({ o, orig, copies: [c] });
          }
        });
        return saved;
      }

      function decorRestoreClip(saved) {
        if (!saved) return;
        for (const s of saved) {
          s.o.material = s.orig;
          for (const c of s.copies) { try { c.dispose(); } catch (e) { } }
        }
      }

      function decorFindNeighbors(seed, serial) {
        const near = [];
        for (const d of CITY_DECOR) {
          if (d === seed || d.event || d.cooldown > 0 || !d.object) continue;
          // 同区优先：一个街区里的翻新不会跨到另一个功能分区。
          if (d.zone !== seed.zone) continue;
          const dist = Math.hypot(d.bcx - seed.bcx, d.bcz - seed.bcz);
          if (dist > 5.4) continue;
          near.push({ d, ord: h1(seed.seed * 73.7 + serial * 5.9 + d.seed * 19.1) });
        }
        near.sort((a, b) => a.ord - b.ord);
        return near.slice(0, 8).map(o => o.d);
      }

      function cancelDecorEvent(ev) {
        if (!ev || ev.cancelled) return;
        ev.cancelled = true;
        // 未完成的成员恢复旧楼；已经完成的成员不再回滚。
        for (const mem of ev.members || []) {
          if (mem.done) continue;
          decorRestoreClip(mem.backupOld);
          decorRestoreClip(mem.backupNew);
          if (mem.newObject && mem.newObject.parent) mem.newObject.parent.remove(mem.newObject);
          const d = mem.d;
          d.event = null; d.eventMember = null; d.charge = 0;
          d.cooldown = 1.2 + 2.4 * h1(d.seed * 57.1 + ev.serial * 3.3);
        }
        for (const p of ev.plans || []) {
          if (p.d.event === ev) {
            p.d.event = null; p.d.charge = 0;
            p.d.cooldown = 1.2 + 2.4 * h1(p.d.seed * 57.1 + ev.serial * 3.3);
          }
        }
        const i = DECOR_EVENTS.indexOf(ev);
        if (i >= 0) DECOR_EVENTS.splice(i, 1);
      }

      function cancelAllDecorEvents() {
        for (let i = DECOR_EVENTS.length - 1; i >= 0; i--) cancelDecorEvent(DECOR_EVENTS[i]);
      }

      function decorPrepareMember(ev, d, nm, gltf) {
        let m2 = null, backupOld = null, backupNew = null;
        try {
          m2 = gltf.scene.clone(true);
          const f = cityFootOf(d.base, nm, d.rot);
          const bx2 = d.bcx - f.ccx * d.sc;
          const bz2 = d.bcz - f.ccz * d.sc;
          m2.position.set(bx2, 0, bz2);
          m2.rotation.y = d.rot;
          m2.scale.setScalar(d.sc);
          m2.scale.y = d.sc * d.k;
          m2.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
          unifyTree(m2, d.base);
          addCitySnowHeights(m2);
          m2.userData.nightSlot = d.nightSlot;
          m2.userData.decor = d;

          const ang = h1(d.seed * 67.3 + ev.serial * 11.7 + 2.9) * Math.PI * 2;
          const ux = Math.cos(ang), uz = Math.sin(ang);
          const reach = Math.abs(ux) * d.hx + Math.abs(uz) * d.hz + .15;
          // Three 裁剪保留 plane.distanceToPoint >= 0 的一侧：
          // 旧楼保留 dot >= cut，新楼保留 dot <= cut。
          const planeOld = new THREE.Plane(new THREE.Vector3(ux, 0, uz), reach);
          const planeNew = new THREE.Plane(new THREE.Vector3(-ux, 0, -uz), -reach);
          backupOld = decorClipMaterial(d.object, planeOld);
          backupNew = decorClipMaterial(m2, planeNew);
          cityDayGroup.add(m2);
          const mem = {
            d, name: nm, newObject: m2, bx2, bz2, backupOld, backupNew,
            planeOld, planeNew, reach,
            delay: .22 * h1(d.seed * 43.7 + ev.serial * 7.9),
            duration: .9 + .5 * h1(d.seed * 53.1 + ev.serial * 5.3),
            done: false,
          };
          d.eventMember = mem;
          return mem;
        } catch (err) {
          if (backupOld) decorRestoreClip(backupOld);
          if (backupNew) decorRestoreClip(backupNew);
          if (m2 && m2.parent) m2.parent.remove(m2);
          console.warn('[装饰结构] 局部扫描准备失败，保留旧楼', err && err.message);
          return null;
        }
      }

      function startDecorLocalEvent(seed) {
        if (DECOR_EVENTS.length >= DECOR_SCHEDULER.maxActive) return false;
        if (!seed || seed.event || seed.cooldown > 0) return false;

        const serial = ++DECOR_SCHEDULER.serial;
        const want = 2 + Math.floor(h1(seed.seed * 41.1 + serial * 13.3) * 3); // 2–4 栋
        const picked = [seed];
        for (const d of decorFindNeighbors(seed, serial)) {
          if (picked.length >= want) break;
          picked.push(d);
        }
        const plans = [];
        for (const d of picked) {
          const nm = decorTargetName(d, decorLocalStyle(d), serial);
          if (nm) plans.push({ d, name: nm });
        }
        if (!plans.some(p => p.d === seed)) return false;

        const ev = {
          serial, phase: 'loading', cancelled: false, elapsed: 0,
          seed, plans, members: [],
        };
        for (const p of plans) { p.d.event = ev; p.d.charge = 0; }
        DECOR_EVENTS.push(ev);
        // 频谱通量高的段落，局部更新间隔更短；仍然只做小批量。
        DECOR_SCHEDULER.gap = .7 + .9 * (1 - clamp01((AVG.flux || 0) * 2.5));

        const loader = new GLTFLoader();
        const jobs = plans.map(p => decorGLTF(loader, p.d.basePath + p.name + '.glb'));
        Promise.allSettled(jobs).then(rs => {
          if (ev.cancelled) return;
          const seedIdx = plans.findIndex(p => p.d === seed);
          if (rs[seedIdx].status !== 'fulfilled') { cancelDecorEvent(ev); return; }
          for (let i = 0; i < plans.length; i++) {
            const p = plans[i];
            if (rs[i].status !== 'fulfilled') {
              if (p.d.event === ev) p.d.event = null;
              p.d.cooldown = 1.2 + 2.4 * h1(p.d.seed * 57.1 + serial * 3.3);
              continue;
            }
            const mem = decorPrepareMember(ev, p.d, p.name, rs[i].value);
            if (mem) ev.members.push(mem);
            else if (p.d.event === ev) p.d.event = null;
          }
          if (!ev.members.length || !ev.members.some(m => m.d === seed)) { cancelDecorEvent(ev); return; }
          ev.phase = 'wipe';
          ev.elapsed = 0;
          console.info('[装饰结构] 局部改型 #' + serial + ' · ' + seed.zone + ' · ' +
            ev.members.length + ' 栋 · ' + ev.members.map(m => m.name).join(', '));
        }).catch(err => {
          console.warn('[装饰结构] 局部改型预取失败，保留旧楼', err && err.message);
          cancelDecorEvent(ev);
        });
        return true;
      }

      function decorFinishMember(ev, mem) {
        const d = mem.d;
        decorRestoreClip(mem.backupOld);
        decorRestoreClip(mem.backupNew);
        if (d.object && d.object !== mem.newObject && d.object.parent) d.object.parent.remove(d.object);
        d.object = mem.newObject;
        d.name = mem.name;
        d.bx = mem.bx2; d.bz = mem.bz2;
        d.event = null; d.eventMember = null; d.charge = 0;
        d.cooldown = 12 + 13 * h1(d.seed * 61.7 + ev.serial * 3.9);
        d.object.scale.y = d.sc * d.k;
        mem.done = true;
      }

      function updateDecorEvents(dt) {
        if (!DECOR_EVENTS.length) return;
        for (let i = DECOR_EVENTS.length - 1; i >= 0; i--) {
          const ev = DECOR_EVENTS[i];
          if (ev.cancelled) { DECOR_EVENTS.splice(i, 1); continue; }
          if (ev.phase !== 'wipe') continue;
          ev.elapsed += dt;
          for (const mem of ev.members) {
            if (mem.done) continue;
            const t = clamp01((ev.elapsed - mem.delay) / mem.duration);
            const e = t * t * (3 - 2 * t);
            const cut = -mem.reach + 2 * mem.reach * e;
            // 旧楼：dot >= cut；新楼：dot <= cut。裁剪线从一侧扫到另一侧。
            mem.planeOld.constant = -cut;
            mem.planeNew.constant = cut;
            if (t >= 1) decorFinishMember(ev, mem);
          }
          if (ev.members.every(m => m.done)) {
            const j = DECOR_EVENTS.indexOf(ev);
            if (j >= 0) DECOR_EVENTS.splice(j, 1);
          }
        }
      }

      function decorTryStartEvent() {
        if (DECOR_EVENTS.length >= DECOR_SCHEDULER.maxActive) return;
        let best = null, bestScore = -1;
        for (const d of CITY_DECOR) {
          if (!d.object || d.event || d.cooldown > 0 || d.charge < d.chargeThreshold) continue;
          const score = d.charge + h1(d.seed * 37.1 + DECOR_SCHEDULER.serial * .37) * .15;
          if (score > bestScore) { bestScore = score; best = d; }
        }
        if (!best) return;
        if (!startDecorLocalEvent(best)) best.cooldown = Math.max(best.cooldown, .8);
      }

      function updateDecorStructure(dt) {
        if (mode !== 'city') return;
        if (nightOn) { cancelAllDecorEvents(); return; }

        if (TONE.ready && !DECOR_AUDIO.ready) {
          DECOR_AUDIO.bright = TONE.bright;
          DECOR_AUDIO.tonal = TONE.tonal;
          DECOR_AUDIO.low = FEAT.low;
          DECOR_AUDIO.pitch = AVG.pitch;
          DECOR_AUDIO.loud = AVG.loud || 0;
          DECOR_AUDIO.ready = true;
        }
        // 没有基调时不再触发新事件，但已经开始的局部扫描仍按自己的时间完成。
        if (!TONE.ready) { updateDecorEvents(dt); return; }

        const kS = 1 - Math.exp(-dt / 2.6);
        DECOR_AUDIO.bright += (FEAT.cent - DECOR_AUDIO.bright) * kS;
        DECOR_AUDIO.tonal += ((1 - FEAT.flat) - DECOR_AUDIO.tonal) * kS;
        DECOR_AUDIO.low += (FEAT.low - DECOR_AUDIO.low) * kS;
        DECOR_AUDIO.pitch += (AVG.pitch - DECOR_AUDIO.pitch) * kS;
        DECOR_AUDIO.loud += (AVG.loud - DECOR_AUDIO.loud) * kS;

        DECOR_SCHEDULER.gap = Math.max(0, DECOR_SCHEDULER.gap - dt);

        // 逐栋蓄力：每栋都有不同阈值、响应系数与初始/事后冷却，不再一起成熟。
        const activity = .09 + .13 * (AVG.loud || 0) +
          .22 * clamp01((AVG.flux || 0) * 2.5);
        for (const d of CITY_DECOR) {
          d.cooldown = Math.max(0, d.cooldown - dt);
          if (!d.event && d.cooldown <= 0) {
            d.charge = Math.min(1.3, d.charge + dt * activity * d.chargeAffinity);
          }
        }

        if (audioLive() && AVG.loud > .16 && NIGHT.t < .10 &&
            DECOR_EVENTS.length < DECOR_SCHEDULER.maxActive && DECOR_SCHEDULER.gap <= 0) {
          decorTryStartEvent();
        }

        // 每栋独立的高度混合与时间常数：没有全城统一的 loudK / crown / zoneGain。
        const loudN = clamp01((DECOR_AUDIO.loud - .10) / .72);
        const lowN = clamp01(DECOR_AUDIO.low);
        const brightN = clamp01(DECOR_AUDIO.bright);
        const pitchN = clamp01(DECOR_AUDIO.pitch);
        const fluxN = clamp01((AVG.flux || 0) * 2.5);
        for (const d of CITY_DECOR) {
          if (!d.object) continue;
          const mx = d.heightMix;
          const drive = clamp01(mx.loud * loudN + mx.low * lowN + mx.pitch * pitchN +
            mx.bright * brightN + mx.flux * fluxN);
          const target = Math.max(.58, Math.min(1.85, .66 + .95 * d.hGain * drive));
          d.targetK = target;
          d.k += (target - d.k) * (1 - Math.exp(-dt / d.hTau));
          d.object.scale.y = d.sc * d.k;
          if (d.eventMember && d.eventMember.newObject) {
            d.eventMember.newObject.scale.y = d.sc * d.k;
          }
        }

        updateDecorEvents(dt);
      }

      globalThis.__decorStructure = () => {
        let minK = Infinity, maxK = -Infinity, busy = 0;
        let minT = Infinity, maxT = -Infinity, clippedMeshes = 0;
        for (const d of CITY_DECOR) {
          if (d.k < minK) minK = d.k;
          if (d.k > maxK) maxK = d.k;
          if (d.targetK < minT) minT = d.targetK;
          if (d.targetK > maxT) maxT = d.targetK;
          if (d.event) busy++;
          if (d.object) d.object.traverse(o => {
            if (!o.isMesh || !o.material) return;
            const mm = Array.isArray(o.material) ? o.material : [o.material];
            if (mm.some(x => x && x.clippingPlanes && x.clippingPlanes.length)) clippedMeshes++;
          });
        }
        return {
          ready: DECOR_AUDIO.ready,
          audio: {
            bright: +DECOR_AUDIO.bright.toFixed(3), tonal: +DECOR_AUDIO.tonal.toFixed(3),
            low: +DECOR_AUDIO.low.toFixed(3), pitch: +DECOR_AUDIO.pitch.toFixed(3),
            loud: +DECOR_AUDIO.loud.toFixed(3),
          },
          activeEvents: DECOR_EVENTS.length,
          activeBuildings: busy,
          clippedMeshes,
          serial: DECOR_SCHEDULER.serial,
          gap: +DECOR_SCHEDULER.gap.toFixed(2),
          buildings: CITY_DECOR.length,
          minK: +minK.toFixed(3), maxK: +maxK.toFixed(3),
          minTarget: +minT.toFixed(3), maxTarget: +maxT.toFixed(3),
          events: DECOR_EVENTS.map(ev => ({
            serial: ev.serial, phase: ev.phase, elapsed: +ev.elapsed.toFixed(2),
            members: (ev.members.length ? ev.members.map(m => m.name) : ev.plans.map(p => p.name)),
          })),
          busy: CITY_DECOR.filter(d => d.event).map(d => ({ name: d.name, event: d.event.serial })),
          sample: CITY_DECOR.slice(0, 4).map(d => ({
            name: d.name, k: +(d.k || 0).toFixed(2), zone: d.zone,
            charge: +(d.charge || 0).toFixed(2), cooldown: +(d.cooldown || 0).toFixed(1),
            event: d.event ? d.event.serial : 0,
          })),
        };
      };

      globalThis.__decorNames = () => CITY_DECOR.map(d => ({
        name: d.name, k: +(d.k || 0).toFixed(2), event: d.event ? d.event.serial : 0,
      }));

      globalThis.__decorParams = () => {
        const fields = ['hGain', 'hTau', 'chargeThreshold', 'chargeAffinity', 'cooldown'];
        const mixKeys = ['loud', 'low', 'pitch', 'bright', 'flux'];
        const stat = (vals) => ({ min: +Math.min(...vals).toFixed(3), max: +Math.max(...vals).toFixed(3),
          avg: +(vals.reduce((a, b) => a + b, 0) / (vals.length || 1)).toFixed(3) });
        const out = {};
        for (const f of fields) out[f] = stat(CITY_DECOR.map(d => d[f]));
        for (const key of mixKeys) out['mix_' + key] = stat(CITY_DECOR.map(d => d.heightMix[key]));
        out.seed = stat(CITY_DECOR.map(d => d.seed));
        out.idx = stat(CITY_DECOR.map(d => d.idx));
        out.uniqueSeeds = new Set(CITY_DECOR.map(d => d.seed.toFixed(6))).size;
        out.sample = CITY_DECOR.slice(0, 3).map(d => ({
          seed: +d.seed.toFixed(3), idx: d.idx, slotN: d.slotN, hGain: +d.hGain.toFixed(2),
          hTau: +d.hTau.toFixed(2), mix: d.heightMix,
        }));
        return out;
      };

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
        const R_TREE = TREE_CLEAR;   // 避让建筑的半径
        const pts = [];
        let skipped = 0;

        // 隔一格取一个，左右路缘交替
        let ti = 0;
        for (const L of LINES) {
          for (let k = GRID_LO; k <= GRID_HI; k += 2) {
            const t = (k + 0.5) * GS;
            const sd = ((Math.round(L / GS) + k) % 2 === 0) ? 1 : -1;
            // 沿路缘错开，路灯和电线杆正好在 t 位置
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

      // 用 onBeforeCompile 给顶点加摆动，实例和克隆的植被共用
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
              'float vgB  = pow(vgT, 2.25);',
              'float vgTall = smoothstep(0.90, 1.40, uVegH);',
              'float vgAmp = mix(0.170 - 0.110 * clamp(uVegH / 2.50, 0.0, 1.0), 0.060 - 0.028 * clamp(uVegH / 2.50, 0.0, 1.0), vgTall);',
              'float vgDx = vgSw * uVegWind * vgB * uVegH * vgAmp;',
              'float vgDz = vgCo * uVegWind * vgB * uVegH * vgAmp * 0.54;',
              'float vgLen = length(vec2(vgDx, vgDz));',
              'float vgMax = uVegH * mix(0.30, 0.045, vgTall);',
              'if (vgLen > vgMax) { float vgS = vgMax / vgLen; vgDx *= vgS; vgDz *= vgS; }',
              'transformed.x += vgDx;',
              'transformed.z += vgDz;',
            ].join('\n')
          );
        };
        mat.customProgramCacheKey = () => 'vegSway1';
        mat.needsUpdate = true;
      }

      // 给植被 mesh 的所有材质挂上摆动
      function vegSwayMesh(o) {
        if (!o || !o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const h = vegGeoHeight(o.geometry);
        for (let i = 0; i < mats.length; i++) applyVegSway(mats[i], h);
      }

      let parkGrassInst = null, parkGrassMat = null;

      // 公园树根部草皮：灰度草纹 + 透明不规则边缘，实际绿色由 material.color 乘出（雪染可以正常把它染白）
      function makeParkGrassTexture() {
        try {
          const S = 256;
          const cv = document.createElement('canvas'); cv.width = cv.height = S;
          const g = cv.getContext('2d'); if (!g) return null;
          g.clearRect(0, 0, S, S);
          g.save();
          g.beginPath();
          for (let i = 0; i <= 48; i++) {
            const a = i / 48 * Math.PI * 2;
            const rr = S * .5 * (.78 + .085 * Math.sin(a * 3 + 1.7) + .045 * Math.sin(a * 7 + 3.1) + .025 * Math.sin(a * 11 + .6));
            const x = S / 2 + Math.cos(a) * rr, y = S / 2 + Math.sin(a) * rr;
            if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          g.closePath(); g.clip();
          g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, S, S);
          for (let i = 0; i < 120; i++) {
            const x = h1(i * 3.31 + .7) * S, y = h1(i * 5.17 + 1.3) * S;
            const r = 8 + h1(i * 7.3) * 40;
            const light = h1(i * 9.1) > .5;
            const grd = g.createRadialGradient(x, y, 0, x, y, r);
            grd.addColorStop(0, light ? 'rgba(255,255,255,.10)' : 'rgba(35,40,25,.10)');
            grd.addColorStop(1, light ? 'rgba(255,255,255,0)' : 'rgba(35,40,25,0)');
            g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
          }
          for (let i = 0; i < 2200; i++) {
            const x = h1(i * 11.17 + .3) * S, y = h1(i * 12.31 + .7) * S;
            const w = 1 + h1(i * 13.9) * 2.2, h = 2 + h1(i * 15.1) * 4.0;
            g.fillStyle = h1(i * 16.1) > .55 ? 'rgba(255,255,255,.12)' : 'rgba(30,35,20,.16)';
            g.fillRect(x, y, w, h);
          }
          g.restore();
          g.globalCompositeOperation = 'destination-in';
          const edge = g.createRadialGradient(S / 2, S / 2, S * .22, S / 2, S / 2, S * .5);
          edge.addColorStop(0, 'rgba(0,0,0,1)');
          edge.addColorStop(.70, 'rgba(0,0,0,.96)');
          edge.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = edge; g.fillRect(0, 0, S, S);
          g.globalCompositeOperation = 'source-over';
          const tex = new THREE.CanvasTexture(cv);
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          if (renderer.capabilities) tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
          return tex;
        } catch (e) {
          console.warn('[公园草皮] 贴图生成失败', e && e.message);
          return null;
        }
      }

      function buildParkGrassPatches(spots) {
        if (!spots || !spots.length || parkGrassInst) return;
        const tex = makeParkGrassTexture();
        if (!tex) return;
        const mat = new THREE.MeshStandardMaterial({
          map: tex, color: 0x94bf5c, roughness: 1.0, metalness: 0.0,
          transparent: true, depthWrite: false, alphaTest: .02,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
          side: THREE.DoubleSide,
        });
        mat.name = 'parkGrassPatch';
        mat.__vegTint = mat.color.clone();
        VEG_TINT_MATS.push(mat);
        const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
        const inst = new THREE.InstancedMesh(geo, mat, spots.length);
        inst.name = 'parkGrassPatches';
        inst.castShadow = false;
        inst.receiveShadow = true;
        inst.frustumCulled = false;
        inst.renderOrder = 1;
        const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), scl = new THREE.Vector3();
        const yax = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < spots.length; i++) {
          const sp = spots[i];
          const w = (1.04 + h1(sp.i * 19.7 + sp.t * 4.1) * .30) * (.92 + .10 * sp.sc);
          const d = w * (.82 + h1(sp.i * 23.1 + sp.t * 5.3) * .22);
          pos.set(sp.x, 0.0155, sp.z);
          q.setFromAxisAngle(yax, sp.rot * .7 + h1(sp.i * 21.3 + sp.t * 3.7) * .8);
          scl.set(w, 1, d);
          m4.compose(pos, q, scl);
          inst.setMatrixAt(i, m4);
        }
        inst.instanceMatrix.needsUpdate = true;
        natureGroup.add(inst);
        parkGrassInst = inst;
        parkGrassMat = mat;
        console.info('[绿化] 公园草皮 ' + spots.length + ' 块');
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
            // 统一处理材质：清金属度、改色、挂摆动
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
            // 针叶树旱化时清除
            if (/pine|cone/i.test(name)) {
              PINE_OBJS.push({ obj: m, thr: h1(cnt * 3.3 + 0.7) });
              aridShedLast = -1;
            }
            cnt++;
          };

          const pick = (arr, k) => arr[Math.floor(h1(k) * arr.length) % arr.length];
          const parkTreeSpots = [];

          for (const p of parkCells) {
            for (let t = 0; t < 2; t++) {
              const a = h1(p.i * 3.1 + t) * Math.PI * 2;
              const r = 0.22 + h1(p.i * 4.2 + t) * 0.38;
              const treeName = pick(NAT_TREES, p.i * 7 + t);
              const treeRot = h1(p.i * 5.5 + t) * Math.PI * 2;
              const treeSc = 0.85 + h1(p.i * 6.3 + t) * 0.30;
              const tx = p.x + Math.cos(a) * r, tz = p.z + Math.sin(a) * r;
              put(treeName, tx, tz, treeRot, treeSc, true);
              if (protos[treeName]) parkTreeSpots.push({ x: tx, z: tz, rot: treeRot, sc: treeSc, i: p.i, t: t });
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


          buildParkGrassPatches(parkTreeSpots);

          buildStreetTrees(loader);

          natureGroup.visible = (mode === 'city');
          console.info('[绿化] ' + cnt + ' 株（公园 ' + parkCells.length + ' 个）');
        });
      }

      // 道路细节：路灯、红绿灯、路牌、电线杆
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

          // 路灯：所有道路线
          for (const L of ROAD_LINES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              const t = (k + 0.5) * GS;
              put('light', L + 0.78, t, -HALF, 1.15);
              put('light', t, L - 0.78, Math.PI, 1.15);
            }
          }

          // 红绿灯：内圈十字路口
          for (const X of IN) {
            for (const Z of IN.concat(MID)) put('traffic', X + 0.62, Z + 0.62, -HALF, 1.10);
          }
          for (const Z of IN) {
            for (const X of MID) put('traffic', X + 0.62, Z + 0.62, HALF, 1.10);
          }

          // 路牌：内圈路口角
          const SIGNS = [
            [-GS - 0.72, -GS - 0.72], [GS + 0.72, -GS - 0.72],
            [-GS - 0.72, GS + 0.72], [GS + 0.72, GS + 0.72],
            [-2 * GS - 0.72, -2 * GS - 0.72], [2 * GS + 0.72, 2 * GS + 0.72],
          ];
          SIGNS.forEach(([x, z], i) => put('sign', x, z, i * HALF, 1.15));

          // 电线杆：中圈 + 最外圈
          for (const L of MID.concat(OUT)) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              put('pole', L + 0.85, (k + 0.5) * GS, -HALF, 1.0);
            }
          }

          roadDetailGroup.visible = (mode === 'city');
          console.info('[街道细节] ' + cnt + ' 个（路灯/红绿灯/路牌/电线杆）');
        });
      }

      // 车身约 2.55 单位、路面只有 1 单位宽，缩到 0.16 才合适；车身长轴沿 Z
      const CAR_SCALE = 0.16;
      const CAR_POOL = [
        'sedan', 'sedan-sports', 'suv', 'suv-luxury', 'hatchback-sports',
        'van', 'taxi', 'truck', 'truck-flat', 'delivery',
      ];
      /* 动态车流：沿道路循环行驶的车 + 夜间车灯 */
      const CARS = [];
      const CAR_LANE_OFF = 0.24;                         // 车道中心偏移
      const CAR_LANES = [-2 * GS, -GS, GS, 2 * GS];      // 四条纵向道路
      const CAR_L = (GRID_HI + 1.2) * GS;                // 循环边界（可视范围之外）
      const CAR_SPEED = 1.6;                             // 基准速度（单位/秒）
      const CAR_LIGHT_Y = 0.075;                         // 车灯高度
      let carLights = null;

      function updateCarLights() {
        if (!carLights) return;
        const arr = carLights.geometry.attributes.position.array;
        for (let i = 0; i < CARS.length; i++) {
          const c = CARS[i];
          const fwd = 0.22 * c.dir;                      // 车头 / 车尾偏移
          const side = 0.06;
          const px = c.axis === 'z' ? c.lane : c.s;
          const pz = c.axis === 'z' ? c.s : c.lane;
          const q = i * 12;
          if (c.axis === 'z') {
            arr[q] = px - side; arr[q + 1] = CAR_LIGHT_Y; arr[q + 2] = pz + fwd;
            arr[q + 3] = px + side; arr[q + 4] = CAR_LIGHT_Y; arr[q + 5] = pz + fwd;
            arr[q + 6] = px - side; arr[q + 7] = CAR_LIGHT_Y; arr[q + 8] = pz - fwd;
            arr[q + 9] = px + side; arr[q + 10] = CAR_LIGHT_Y; arr[q + 11] = pz - fwd;
          } else {
            arr[q] = px + fwd; arr[q + 1] = CAR_LIGHT_Y; arr[q + 2] = pz - side;
            arr[q + 3] = px + fwd; arr[q + 4] = CAR_LIGHT_Y; arr[q + 5] = pz + side;
            arr[q + 6] = px - fwd; arr[q + 7] = CAR_LIGHT_Y; arr[q + 8] = pz - side;
            arr[q + 9] = px - fwd; arr[q + 10] = CAR_LIGHT_Y; arr[q + 11] = pz + side;
          }
        }
        carLights.geometry.attributes.position.needsUpdate = true;
      }

      function updateCars(dt) {
        if (mode !== 'city' || !CARS.length) return;
        // 速度随长期响度小幅变化，不跟拍子抖；雨天略慢
        const sp = CAR_SPEED * (0.75 + 0.6 * Math.min(1, Math.max(0, AVG.loud)))
          * (1 - 0.20 * Math.min(1, Math.max(0, CITY_WX.rain)));
        for (let i = 0; i < CARS.length; i++) {
          const c = CARS[i];
          c.s += c.dir * sp * dt;
          if (c.s > CAR_L) c.s -= 2 * CAR_L;
          else if (c.s < -CAR_L) c.s += 2 * CAR_L;
          if (c.axis === 'z') c.obj.position.z = c.s;
          else c.obj.position.x = c.s;
        }
        if (carLights) {
          const rainOn = CITY_WX.rain > 0.25;
          const on = NIGHT.t > 0.05 || rainOn;
          carLights.visible = on;
          if (on) {
            updateCarLights();
            carLights.material.opacity = Math.max(NIGHT.t * 0.75, Math.min(1, CITY_WX.rain) * 0.55);
          }
        }
      }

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
            return m;
          };

          // 每条车道 2 辆：纵向道路沿 ±z，横向道路沿 ±x
          let k = 0;
          for (const L of CAR_LANES) {
            for (const dir of [1, -1]) {
              const lane = L + dir * CAR_LANE_OFF;
              for (let t = 0; t < 2; t++) {
                const s = -CAR_L + (t + 0.5) * (2 * CAR_L / 2);
                // 纵向道路，车头沿 ±z
                const rotZ = dir > 0 ? 0 : Math.PI;
                CARS.push({ obj: put(lane, s, rotZ, k++), axis: 'z', lane: lane, dir: dir, s: s });
                // 横向道路，车头沿 ±x
                const rotX = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
                CARS.push({ obj: put(s, lane, rotX, k++), axis: 'x', lane: lane, dir: dir, s: s });
              }
            }
          }
          // 画布（pen 绘制区）四角的 4 辆静态车已移除：只保留行驶中的车流

          // 夜间车灯：1 个 Points 承载全部车辆（前白 2 + 尾红 2）
          if (CARS.length) {
            const arr = new Float32Array(CARS.length * 4 * 3);
            const col = new Float32Array(CARS.length * 4 * 3);
            for (let i = 0; i < CARS.length; i++) {
              for (let j = 0; j < 4; j++) {
                const o = (i * 4 + j) * 3;
                if (j < 2) { col[o] = 1.00; col[o + 1] = 0.93; col[o + 2] = 0.80; }   // 前灯暖白
                else { col[o] = 1.00; col[o + 1] = 0.16; col[o + 2] = 0.10; }         // 尾灯红
              }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
            geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
            const mat = new THREE.PointsMaterial({
              map: makeGlowTexture(),
              size: 6,
              sizeAttenuation: false,
              transparent: true,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              vertexColors: true,
              opacity: 0,
            });
            carLights = new THREE.Points(geo, mat);
            carLights.frustumCulled = false;
            carLights.renderOrder = 4;
            carLights.visible = false;
            carGroup.add(carLights);
            updateCarLights();
          }

          carGroup.visible = (mode === 'city');
          console.info('[车辆] ' + cnt + ' 辆（缩放 ' + CAR_SCALE + '；动态 ' + CARS.length + '）');
        });
      }

      // 自然风草地；绘制区是郊区住宅和树
      const grassGroup = new THREE.Group();
      grassGroup.visible = false;
      root.add(grassGroup);

      // Nature Kit 没有草地贴图，用 Canvas 生成一张斑驳的草地贴图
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

          // 底色
          g.fillStyle = GRASS_BASE;
          g.fillRect(0, 0, S, S);

          // 大块低频色斑；九个偏移位置各画一次，平铺时才没有接缝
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

          // 细碎草点，近看有质感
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
          // 拿不到 2D 上下文时退回纯色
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

      // 每个模式的曝光基准，音频只在上面做小幅度微调
      let exposureBase = 1.00;


      let drawDt = 0.016;


      // 自然风远景
      const natureBgGroup = new THREE.Group();
      natureBgGroup.visible = false;
      root.add(natureBgGroup);

      let natureReady = false;

      // Nature Kit 的树有多个 primitive，GLTFLoader 会拆成多个 Mesh，按材质分别实例化
      function gltfParts(scene) {
        scene.updateMatrixWorld(true);
        const parts = [];
        let minY = Infinity;
        scene.traverse(o => {
          if (!o.isMesh) return;
          const geo = o.geometry.clone();
          geo.applyMatrix4(o.matrixWorld);     // 烘焙节点变换（含 -0.05 偏移）
          // Kenney 的 glTF 金属度写死为 1，却没有金属度贴图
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
        // 底部归零，避免节点偏移让树和草陷进地面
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
              // 旱化间苗：记录原始矩阵和每株阈值，按阈值缩到 0
              const thr = new Float32Array(count);
              const sd = o.shedSeed || 0;
              for (let i = 0; i < count; i++) thr[i] = h1(i * 2.17 + 0.5 + sd);
              ARID_SHED.push({ im: im, base: mats, thr: thr, hid: new Uint8Array(count), frac: o.shed, pine: !!o.pine });
              // 实例可能比 arid 晚加载，重置节流让下一帧立刻处理
              aridShedLast = -1;
            }
            if (o.swing) { vegRecolor(p.mat); applyVegSway(p.mat, vegGeoHeight(p.geo)); vegSwayCount++; }
            parent.add(im);
            // flowerGate=true 沿旧规则（冬季全藏）；数值则是最低保留比例（画布花环：季相只收花，不抹掉画框）
            if (o.flowerGate) FLOWER_GATE.push({ im: im, base: mats, count: count, minShow: (typeof o.flowerGate === 'number' ? o.flowerGate : 0) });
          }
          if (typeof o.onParts === 'function') o.onParts(parts);
          return true;
        }).catch(e => { console.warn('[实例化] ' + url, e && e.message); return false; });
      }

      function buildNatureScene() {
        if (natureReady) return;
        natureReady = true;
        const loader = new GLTFLoader();



        // 远景：森林、山峰和近景点缀
        buildNatureBackdrop(loader);

        // 草地植被：草丛、野花、灌木
        natureVegetation(loader);

        // 中央原画布位置：常驻花环 + 画中树 + 树脚花带（不依赖音频，初看就不会空）
        buildCanvasTrace(loader);

        // 郊区村庄
        buildSuburbanVillages(loader);

        console.info('[自然] 草地材质就绪（中央 pen 绘制区已移除，原位留下花环与画中树，全场继续生长）');
      }

      // 自然风远景：三圈森林、两圈山峰和近景点缀，全部实例化或克隆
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

      // 郊区房舍按模型分组实例化，正面朝向圆心
      const SUBURB_HOUSES = [
        'building-type-a', 'building-type-b', 'building-type-c', 'building-type-d',
        'building-type-e', 'building-type-f', 'building-type-g', 'building-type-h',
        'building-type-i', 'building-type-j', 'building-type-k', 'building-type-l',
        'building-type-m', 'building-type-n', 'building-type-o', 'building-type-p',
        'building-type-q', 'building-type-r', 'building-type-s', 'building-type-t',
        'building-type-u',
      ];

      // 标准屋：宽度接近，风格统一
      const SUBURB_ROW = [
        'building-type-a', 'building-type-c', 'building-type-e', 'building-type-i',
        'building-type-l', 'building-type-o', 'building-type-p', 'building-type-q',
        'building-type-r',
      ];

      // 围栏三种轮换
      const SUBURB_FENCES = ['fence-1x4', 'fence-1x3', 'fence-low'];

      // 四个村庄，沿小径两侧布置房屋；u 沿径向，v 为横向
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

      // 郊区村庄避让区：植被与音频树的随机散布共用
      function inVillageZone(x, z) {
        for (let vi = 0; vi < VILLAGES.length; vi++) {
          const V = VILLAGES[vi];
          const vx = V.R * Math.sin(V.a), vz = V.R * Math.cos(V.a);
          if (Math.sqrt((x - vx) * (x - vx) + (z - vz) * (z - vz)) < 12.75) return true;
        }
        return false;
      }

      function buildSuburbanVillages(loader) {
        const Y = new THREE.Vector3(0, 1, 0);

        // 村庄局部坐标到世界坐标；整体放大 1.5 倍，内部关系不变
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

          // 小径
          for (const u of VILLAGE_LANE_U) {
            const w = W(a, R, u, 0);
            push(pathBk, 'path-long', { x: w[0], z: w[1], yaw: a, sc: 4.5 * VS });
            pathN++;
          }

          for (const side of [1, -1]) {
            // 房屋朝向小径
            const houseYaw = side > 0
              ? Math.atan2(-Math.cos(a), Math.sin(a))
              : Math.atan2(Math.cos(a), -Math.sin(a));

            // 房屋和门径
            for (const u of VILLAGE_HOUSE_U) {
              const hw = W(a, R, u, side * 2.4);
              const hn = SUBURB_ROW[hIdx % SUBURB_ROW.length];
              hIdx++; houseN++;
              push(houseBk, hn, { x: hw[0], z: hw[1], yaw: houseYaw, sc: 1.725 });

              // 门径从小径接到门口
              const pw = W(a, R, u, side * 1.42);
              push(pathBk, 'path-long', { x: pw[0], z: pw[1], yaw: houseYaw, sc: 3.2 * VS });
              pathN++;
            }

            // 围栏放在房屋之间
            for (const u of VILLAGE_FENCE_U) {
              const fw = W(a, R, u, side * 1.15);
              const fn = SUBURB_FENCES[fIdx % SUBURB_FENCES.length];
              fIdx++; fenceN++;
              push(fenceBk, fn, { x: fw[0], z: fw[1], yaw: a, sc: 1.30 * VS });
            }
          }

          // 村口两端的小树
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
          const baseO = Object.assign({ receiveShadow: false }, opts || {});
          for (const [name, list] of buckets) {
            const oo = Object.assign({}, baseO);
            if (baseO.snow) {
              // 房屋：按模型高度 + 实例缩放/抬升算出屋顶世界高度，注入冬季积雪 shader
              oo.onParts = (parts) => {
                const sc = (list.length && list[0].sc) ? list[0].sc : 1;
                for (let pi = 0; pi < parts.length; pi++) {
                  const g = parts[pi].geo;
                  const h = (g.boundingBox && isFinite(g.boundingBox.max.y)) ? g.boundingBox.max.y : 1.6;
                  addSnowShader(parts[pi].mat, lift + h * sc, h * sc);
                }
              };
            }
            if (baseO.season) {
              // 树木：colormap 贴图材质 → 枯化 + 顶部覆雪 shader（按几何归一化高度）
              oo.onParts = (parts) => {
                for (let pi = 0; pi < parts.length; pi++) {
                  const g = parts[pi].geo;
                  const h = (g.boundingBox && isFinite(g.boundingBox.max.y)) ? g.boundingBox.max.y : 1.6;
                  addTreeSeasonShader(parts[pi].mat, h);
                }
              };
            }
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
        place(houseBk, 0.012, { snow: true });
        place(pathBk, 0.014);
        place(fenceBk, 0.013);
        // 郊区的树按针叶树规则做旱化清除；并走与其它植被相同的枯化 + 覆雪（colormap 材质用 shader）
        place(treeBk, 0.012, { shed: 0.45, pine: true, shedSeed: 1.7, season: true });

        // 村庄外的零散小树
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
        place(scatBk, 0.012, { shed: 0.45, pine: true, shedSeed: 3.1, season: true });

        console.info('[郊区] ' + VILLAGES.length + ' 个村庄：房舍 ' + houseN +
          ' 栋 + 小径 ' + pathN + ' 段 + 围栏 ' + fenceN +
          ' 段 + 小树 ' + (treeN + scat.length) + ' 棵');
      }

      // 草地植被：草丛、野花、灌木，全部实例化
      const NATURE_VEG = [
        // 近景地被，围在画布周围
        { model: 'grass', count: 150, sMin: 0.9, sMax: 1.9, seed: 1.1, rMin: 3.5, rMax: 11.0 },
        { model: 'grass_large', count: 100, sMin: 0.8, sMax: 1.6, seed: 2.7, rMin: 3.5, rMax: 12.0 },
        { model: 'flower_redA', count: 70, sMin: 0.8, sMax: 1.7, seed: 4.3, rMin: 3.5, rMax: 10.5 },
        { model: 'flower_purpleA', count: 60, sMin: 0.8, sMax: 1.7, seed: 5.9, rMin: 3.5, rMax: 10.5 },
        { model: 'plant_bush', count: 45, sMin: 0.9, sMax: 1.7, seed: 7.1, rMin: 4.5, rMax: 13.0 },
        // 之前没用上的 Kenney 草地模型，补进来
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
        // 额外的树放到远圈，框住画面，不挤在画布周围
        { model: 'tree_default', count: 42, sMin: 1.10, sMax: 1.95, seed: 8.3, rMin: 9.0, rMax: 30.0, layout: 'forest' },
        { model: 'tree_pineTallA', count: 30, sMin: 1.15, sMax: 2.05, seed: 9.7, rMin: 12.0, rMax: 34.0, layout: 'forest' },
        { model: 'tree_oak', count: 36, sMin: 1.10, sMax: 1.90, seed: 11.3, rMin: 10.0, rMax: 32.0, layout: 'forest' },
      ];

      function natureVegetation(loader) {
        const Y = new THREE.Vector3(0, 1, 0);
        // 郊区村庄在半径 13~34，植被要避开（inVillageZone 提到模块级，音频树共用）
        // 森林布局：几片不规则的树丛，中间留空地
        const makeForestPoints = (count, seed, rMin, rMax, patchR, perGrove) => {
          const pts = [];
          const groves = Math.max(3, Math.round(count / (perGrove || 11)));
          const gcs = [];
          let totalW = 0;
          for (let g = 0; g < groves; g++) {
            const ga = h1(g * 7.13 + seed) * Math.PI * 2;
            // 树丛由近到远错开，制造纵深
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

        // 三圈远景草地，越远越大
        const GRASS_BANDS = [
          { rMin: 14.5, rMax: 26.0, sc: 1.45, n: 1.10, seed: 31.1 },   // 从 14.5 开始，避开近景草丛
          { rMin: 26.0, rMax: 50.0, sc: 2.20, n: 0.90, seed: 37.7 },
          { rMin: 50.0, rMax: GRASS_FAR, sc: 3.30, n: 0.75, seed: 43.3 },
        ];
        const GRASS_SPREAD = [
          ['grass_leafs', 92, 1.9],
          ['plant_flatShort', 74, 2.0],
          // 远景补一档更大的草
          ['grass_large', 58, 2.3],
        ];
        const BAND_VEG = [];
        for (const B of GRASS_BANDS) {
          for (const G of GRASS_SPREAD) {
            BAND_VEG.push({
              model: G[0],
              // 这里不乘 GRASS_DENS，下面统一乘，避免变成平方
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
          // 只有草丛受 ?grassd 影响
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
              // 旱化间苗比例：草最多，树次之，花少量
              shed: /^tree/.test(it.model) ? 0.45
                : (/^grass|^plant_flat/.test(it.model) ? 0.62
                  : (/^flower/.test(it.model) ? 0.55 : 0)),
              pine: /pine|cone/i.test(it.model),
              shedSeed: it.seed || 0,
              flowerGate: /^flower/.test(it.model),
            }
          );
        }
      }

      // ---------------------------------------------------------------------------
      // 中央画布记忆（自然风）
      // 城市风的 4.8×4.8 画布是整座城的「纸面」。自然风删去 pen 楼后，这一位置改为一座
      // 方形花园：四边疏密相间的花环、圈内五棵画中树、树脚只留一圈点缀花。刻意压低花量，
      // 让草地和树冠露出来（花不能密成花毯）。矩阵一次算好，全部是常驻实例（不随
      // TONE / BIO / AVG 显隐），所以：
      //   · 没有音乐、基调未定：花环和树照常在场，初始场景不空；
      //   · 有音乐时：照常和全场一起随风摆动、吃旱化/秋/冬染色；花带冬季收缩到最低比例，
      //     不像普通野花那样整圈消失，中央的原画布轮廓一年四季都读得出来。
      // 坐标直接复用 CANVAS_SIZE，自然风的花园与城市风的纸面在同一位置、同一尺度。
      // ---------------------------------------------------------------------------
      function buildCanvasTrace(loader) {
        const H = CANVAS_SIZE * 0.5;          // 2.40：原画布边缘
        const Y = new THREE.Vector3(0, 1, 0);
        const buckets = new Map();
        const put = (model, x, z, s, y, seed) => {
          let b = buckets.get(model);
          if (!b) { b = { mats: [] }; buckets.set(model, b); }
          const q = new THREE.Quaternion().setFromAxisAngle(Y, h1(seed * 4.7 + 0.61) * Math.PI * 2);
          b.mats.push(new THREE.Matrix4().compose(
            new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, s, s)));
        };

        // 三种花色 × 三种花冠（A/B/C）：同一色带里混用不同花形，近看不像复制粘贴
        const BLOOMS = [
          ['flower_redA', 'flower_redB', 'flower_redC'],
          ['flower_yellowA', 'flower_yellowB', 'flower_yellowC'],
          ['flower_purpleA', 'flower_purpleB', 'flower_purpleC'],
        ];
        const FLOWER_Y = 0.020;
        let nFlowers = 0;
        const bloom = (x, z, s, hue, seed) => {
          const set = BLOOMS[((hue % 3) + 3) % 3];
          const model = set[Math.floor(h1(seed * 1.91 + 0.37) * 3) % 3];
          put(model, x, z, s, FLOWER_Y, seed);
          nFlowers++;
        };

        // ---------- 1) 画布四边：疏朗的三排花环 ----------
        // 沿原画布边缘 (±H, ±H) 顺时针一圈。主排留下一道连续的彩线，内外两排只在间隙里
        // 稀疏点几株收边 —— 比早先的三排密植减花约六成，露出草底，轮廓仍然清楚。
        const SIDES = [
          { ax: -H, az: -H, tx: 1, tz: 0, nx: 0, nz: -1 },   // 后边：从左到右
          { ax: H, az: -H, tx: 0, tz: 1, nx: 1, nz: 0 },     // 右边：从后到前
          { ax: H, az: H, tx: -1, tz: 0, nx: 0, nz: 1 },     // 前边：从右到左
          { ax: -H, az: H, tx: 0, tz: -1, nx: -1, nz: 0 },   // 左边：从前到后
        ];
        const ROWS = [
          { out: -0.175, n: 10, s0: 1.06, s1: 1.42 },       // 内排：稀疏的矮花点缀
          { out: 0.040, n: 15, s0: 1.50, s1: 1.98 },        // 主排：一道连贯但不相叠的彩线
          { out: 0.270, n: 8, s0: 1.04, s1: 1.38 },         // 外排：更疏，向外收边
        ];
        let nRing = 0;
        for (let ri = 0; ri < ROWS.length; ri++) {
          const R = ROWS[ri];
          for (let si = 0; si < SIDES.length; si++) {
            const S = SIDES[si];
            for (let k = 0; k < R.n; k++) {
              const seed = 91.7 + ri * 17.3 + si * 37.1 + k * 2.19;
              // 沿边等距（两头留 0.16 给角簇收口），只做很小的抖动，保持「方形」读得住
              const along = 0.16 + ((k + 0.5) / R.n) * (2 * H - 0.32);
              const jt = (h1(seed * 1.11) - 0.5) * 0.075;
              const jn = (h1(seed * 2.37 + 5.3) - 0.5) * 0.085;
              const x = S.ax + S.tx * (along + jt) + S.nx * (R.out + jn);
              const z = S.az + S.tz * (along + jt) + S.nz * (R.out + jn);
              const s = R.s0 + (R.s1 - R.s0) * h1(seed * 3.61 + 1.3);
              // 花色沿周长成大段同色块（约 1.45m 一段），像手编花环的染色线，不是随机彩噪
              const arc = si * 2 * H + along;
              const drift = Math.floor(arc / 1.45 + (ri === 2 ? 0.5 : 0));
              const hue = Math.floor(h1(drift * 5.71 + 13.9) * 3) % 3;
              bloom(x, z, s, hue, seed);
              nRing++;
            }
          }
        }

        // 四角：只留一小簇花（3 株）把三排花带的转角收住，不再堆成花球
        const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        for (let ci = 0; ci < CORNERS.length; ci++) {
          const sx = CORNERS[ci][0], sz = CORNERS[ci][1];
          for (let k = 0; k < 3; k++) {
            const seed = 410.3 + ci * 31.7 + k * 4.13;
            const rr = (k === 0) ? 0 : 0.12 + 0.09 * h1(seed * 1.7);
            const aa = h1(seed * 2.3) * Math.PI * 2;
            const x = sx * (H + 0.045) + Math.cos(aa) * rr;
            const z = sz * (H + 0.045) + Math.sin(aa) * rr;
            const s = (k === 0) ? 1.80 + 0.15 * h1(seed) : 1.30 + 0.30 * h1(seed * 0.77 + 2.2);
            const hue = (ci + k) % 3;
            bloom(x, z, s, hue, seed + 71.3);
            nRing++;
          }
        }

        // ---------- 2) 画布内部：五棵「画中树」 ----------
        // 中央一棵大树作主心骨，四角四棵较矮的小树围合；前排矮、后排高，从既定机位看有层次。
        // 位置全部收在画布内侧 (|x|,|z| ≤ 1.45)，离边缘花环至少 0.5m，不压边。
        const TREES = [
          { model: 'tree_oak',      x:  0.02, z: -0.08, s: 2.25, hue: 1, seed: 21.7 },   // 中央主树
          { model: 'tree_default',  x: -1.42, z: -1.34, s: 1.48, hue: 2, seed: 23.1 },   // 后排左
          { model: 'tree_detailed', x:  1.38, z: -1.32, s: 1.46, hue: 1, seed: 27.3 },   // 后排右
          { model: 'tree_simple',   x: -1.30, z:  1.26, s: 1.34, hue: 0, seed: 31.9 },   // 前排左（矮）
          { model: 'tree_fat',      x:  1.28, z:  1.20, s: 1.30, hue: 2, seed: 35.1 },   // 前排右（矮）
        ];
        for (const T of TREES) put(T.model, T.x, T.z, T.s, 0.012, T.seed + 3.3);

        // ---------- 3) 树脚花点：只留稀疏的一圈，不做密密的花床 ----------
        let nBeds = 0;
        // 主树脚：一圈松散的花（14 株），暖黄为主、夹少量红紫，间距不匀、不排成花环阵
        {
          const T = TREES[0];
          const n = 14;
          const hues = [1, 1, 0, 1, 2, 1, 0, 1, 1, 2, 0, 1, 2, 1];
          for (let k = 0; k < n; k++) {
            const seed = 51.3 + k * 3.17;
            const aa = (k / n) * Math.PI * 2 + (h1(seed * 0.9) - 0.5) * 0.24;
            const rr = 0.80 + 0.28 * h1(seed * 1.3 + 4.1);
            const s = 1.20 + 0.42 * h1(seed * 2.1 + 0.7);
            bloom(T.x + Math.cos(aa) * rr, T.z + Math.sin(aa) * rr, s, hues[k % hues.length], seed);
            nBeds++;
          }
        }
        // 四棵小树脚：每棵只点一圈 5~6 株（原来 22 株/棵），主色跟树位对应，留出大片草底
        for (let ti = 1; ti < TREES.length; ti++) {
          const T = TREES[ti];
          const n = 5 + (ti % 2);
          for (let k = 0; k < n; k++) {
            const seed = 113.9 + ti * 47.3 + k * 3.31;
            const aa = (k / n) * Math.PI * 2 + ti * 0.7 + (h1(seed * 0.8) - 0.5) * 0.5;
            const rr = 0.52 + 0.16 * h1(seed * 1.3 + 2.3);
            const s = 1.18 + 0.38 * h1(seed * 2.1 + 0.7);
            let hue = T.hue;
            if (h1(seed * 5.3 + 0.9) < 0.22) hue = (T.hue + 1) % 3;
            bloom(T.x + Math.cos(aa) * rr, T.z + Math.sin(aa) * rr, s, hue, seed);
            nBeds++;
          }
        }

        // ---------- 4) 一次性建实例：常驻、不音频门控 ----------
        // shed:0 —— 旱化只染枯色，不把中央痕迹间苗间掉；flowerGate 数值 0.56 ——
        // 秋/冬照常按季相收小，但最低保留 56%，不会像普通野花那样整圈归零。
        let nModels = 0;
        buckets.forEach((b, model) => {
          const isTree = /^tree/.test(model);
          instanceModel(loader, KN_NAT + model + '.glb', b.mats.length, k => b.mats[k], natureBgGroup, {
            receiveShadow: false, swing: true, shed: 0,
            flowerGate: isTree ? false : 0.56,
          });
          nModels++;
        });
        console.info('[画布记忆] 原 4.8×4.8 画布 → 疏花环 ' + nRing + ' 株（三排点缀 + 角簇）+ 内部树 ' +
          TREES.length + ' 棵 + 树脚花点 ' + nBeds + ' 株 = 常驻花卉 ' + nFlowers + ' 株 / ' + nModels + ' 个模型（不依赖音频，已减密）');
      }

      // 远山剪影：两层环形山脊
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
            // 三个正弦叠加，保证在 2π 处接得上
            const n = 0.50
              + 0.22 * Math.sin(a * 5 + p1)
              + 0.16 * Math.sin(a * 11 + p2)
              + 0.10 * Math.sin(a * 23 + p3);
            const top = L.hA + Math.max(0, Math.min(1, n)) * (L.hB - L.hA);
            verts.push(x, -12, z, x, top, z);   // 底部压到地平线以下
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

      // 体积光：近山后方的一组加色面片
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
        // 顶部亮，向下渐隐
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
        const SUN_AZ = Math.atan2(-6.2, 6.6);      // 与太阳方向一致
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
        // 雾天最强，晴天很淡，暴雨熄灭
        let goal;
        if (WX.rain > 0.55) goal = 0;                       // 暴雨时关闭
        else goal = 0.30 + 0.70 * Math.max(0, Math.min(1, (120 - WX.far) / 40));
        godRayK += (goal - godRayK) * (1 - Math.exp(-dt / 0.9));
        const cx = camera.position.x, cz = camera.position.z;
        const kids = godRayGroup.children;
        for (let i = 0; i < kids.length; i++) {
          const m = kids[i];
          // 只绕 Y 轴朝向相机，避免光柱侧过来
          m.rotation.y = Math.atan2(cx - m.position.x, cz - m.position.z);
          m.material.opacity = m.userData.baseOp * godRayK;
          m.visible = m.material.opacity > 0.004;
        }
      }

      // 地面大尺度色斑贴图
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

      // 冬季草地只提亮会像"发亮的绿"，所以另铺一层雪地
      let snowGround = null;

      function makeSnowGroundTexture() {
        const S = 512;
        const cv = document.createElement('canvas');
        cv.width = S; cv.height = S;
        const g = cv.getContext('2d');
        if (!g) return null;
        // 雪底略偏冷
        g.fillStyle = '#DEE8F5';
        g.fillRect(0, 0, S, S);
        // 淡蓝雪堆阴影，九宫格重复保证无缝
        for (let i = 0; i < 130; i++) {
          const x = Math.random() * S, y = Math.random() * S;
          const r = 18 + Math.random() * 90;
          // 透明度略高一点，雪地才有起伏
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
        // 细雪粒和反光点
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
        // 冬季全地面一起覆盖（含绘制区）：不再挖出绘制区方洞，雪随 SEASON.winter 渐入
        const HALF = 120;
        const shape = new THREE.Shape();
        shape.moveTo(-HALF, -HALF);
        shape.lineTo(HALF, -HALF);
        shape.lineTo(HALF, HALF);
        shape.lineTo(-HALF, HALF);
        shape.lineTo(-HALF, -HALF);
        const geo = new THREE.ShapeGeometry(shape);
        tex.repeat.set(3 / 240, 3 / 240);
        const mat = new THREE.MeshStandardMaterial({
          map: tex, transparent: true, opacity: 0, depthWrite: false,
          roughness: 1.0, metalness: 0.0,
          polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
        });
        // 雪地亮度微调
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
        // 森林带三圈，越远越大越暗

        natureTreeRing(loader, NATURE_BG_TREES.near, 72, 40.0, 52.0, 1.50, 2.00, 0.0);
        natureTreeRing(loader, NATURE_BG_TREES.mid, 94, 56.0, 70.0, 1.90, 2.50, 2.3);
        natureTreeRing(loader, NATURE_BG_TREES.far, 116, 76.0, 96.0, 2.60, 3.40, 4.7);

        // 远山三圈，由近到远变淡
        natureMountainRing(18, 105, 140, 8.0, 15.0, 1.1, 0x6C6B62);
        natureMountainRing(22, 150, 195, 14.0, 26.0, 3.9, 0x928E84);
        natureMountainRing(26, 205, 265, 18.0, 34.0, 5.7, 0xB0ABA0);


        buildNatureRidge();
        buildGodRays();
        buildGrassOverlay();
        buildSnowGroundOverlay();

        // 近景点缀：石头和草丛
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
                  // 这条路径单独加载 GLB，材质是新的实例，要单独改色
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

      // 工业设施放在厂房旁，约一半厂房有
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
            unifyTree(m, 'ind'); // 材质共享
            addCitySnowHeights(m);  // 同样吃白昼城市覆雪（共享材质 shader + aSnowY）
            cityGroup.add(m);
          }).catch(() => { });
          cnt++;
        }
        console.info('[工业设施] ' + cnt + ' 个（烟囱/储罐/集装箱/风车）');
      }

      // 同一渲染参数的 Kenney 材质只留一份，节省重复贴图和显存
      // 只换材质引用，模型、位置和分区不变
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

        // 首次遇到的材质，顺手修正 Kenney 的金属度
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
          o.userData.dayMat = o.material;          // 夜景关闭时还原
        });
      }

      // 白昼 pen 的调色板 / 颜色波已移除；颜色不再随音频变化。

      function buildCity() {
        if (cityReady) return;
        cityReady = true;
        const loader = new GLTFLoader();


        let idx = 0;
        const parkCells = [];
        const indSpots = [];
        const zc = { core: 0, commercial: 0, residential: 0, industrial: 0 };
        let cityFitN = 0;          // 被缩进「格内安全区」的建筑数（防压路面）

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

            // 先算出这一格 1~2 栋要用的模型 / 朝向 / 初始缩放
            const slots = [];
            for (let n = 0; n < perCell; n++) {
              slots.push({
                n: n,
                name: pool[Math.floor(h1(idx * 7.7 + n * 3.3) * pool.length) % pool.length],
                rot: (h1(idx * 2.3 + n * 1.9) > 0.5 ? 0 : Math.PI / 2)
                  + (h1(idx * 5.9 + n * 1.1) - 0.5) * 0.14,
                sc: Z.sc[0] + h1(idx * 4.4 + n * 2.7) * (Z.sc[1] - Z.sc[0]),
              });
            }

            if (perCell > 1) {
              // 选项 C：并排超预算时不再两栋一起缩，而是只把「更宽的那栋」的 scale 上限单独调低
              // （另一栋保持原尺寸）；并排轴在 x / z 里取更省的一侧。
              const s0 = slots[0], s1 = slots[1];
              const fa = cityFootOf(Z.base, s0.name, s0.rot);
              const fb = cityFootOf(Z.base, s1.name, s1.rot);
              const S = CITY_SAFE - 0.04;
              const firstX = h1(idx * 13.7) > 0.5;
              let best = null;
              for (const alongX of (firstX ? [true, false] : [false, true])) {
                const wa = (alongX ? fa.hw : fa.hd) * s0.sc;
                const wb = (alongX ? fb.hw : fb.hd) * s1.sc;
                const da = (alongX ? fa.hd : fa.hw) * s0.sc;
                const db = (alongX ? fb.hd : fb.hw) * s1.sc;
                const rr = [1, 1];
                if (wa + wb > S) {
                  const iWide = wa >= wb ? 0 : 1;
                  const wWide = iWide === 0 ? wa : wb;
                  const wNarrow = iWide === 0 ? wb : wa;
                  rr[iWide] = (S - wNarrow) / wWide;
                  if (!(rr[iWide] > 0.55)) { rr[0] = rr[1] = S / (wa + wb); }  // 会压得太狠 → 回退两栋等比（下限 ~0.67）
                }
                if (da * rr[0] > CITY_SAFE) rr[0] = CITY_SAFE / da;
                if (db * rr[1] > CITY_SAFE) rr[1] = CITY_SAFE / db;
                const score = Math.min(rr[0], rr[1]) * 100 + rr[0] + rr[1];
                if (!best || score > best.score) best = { alongX, rr, score };
              }
              const alongX = best.alongX, rr = best.rr;
              if (rr[0] < 0.999) cityFitN++;
              if (rr[1] < 0.999) cityFitN++;
              s0.sc *= rr[0]; s1.sc *= rr[1];
              const wa = (alongX ? fa.hw : fa.hd) * s0.sc, wb = (alongX ? fb.hw : fb.hd) * s1.sc;
              const c0 = -CITY_SAFE + wa;      // 第 0 栋 bbox 中心（相对格心，并排轴）
              const c1 =  CITY_SAFE - wb;      // 第 1 栋 bbox 中心
              if (alongX) {
                s0.bx = cx + c0 - fa.ccx * s0.sc; s0.bz = cz - fa.ccz * s0.sc;
                s1.bx = cx + c1 - fb.ccx * s1.sc; s1.bz = cz - fb.ccz * s1.sc;
              } else {
                s0.bx = cx - fa.ccx * s0.sc; s0.bz = cz + c0 - fa.ccz * s0.sc;
                s1.bx = cx - fb.ccx * s1.sc; s1.bz = cz + c1 - fb.ccz * s1.sc;
              }
              s0.hx = fa.hw * s0.sc; s0.hz = fa.hd * s0.sc; s0.bcx = s0.bx + fa.ccx * s0.sc; s0.bcz = s0.bz + fa.ccz * s0.sc;
              s1.hx = fb.hw * s1.sc; s1.hz = fb.hd * s1.sc; s1.bcx = s1.bx + fb.ccx * s1.sc; s1.bcz = s1.bz + fb.ccz * s1.sc;
            } else {
              // 单栋：按真实外框缩进安全区
              const s0 = slots[0];
              const ff = cityFitFoot(s0.sc, Z.base, s0.name, s0.rot, cx, cz, cx, cz);
              if (ff.clamped) cityFitN++;
              s0.sc = ff.sc; s0.bx = cx; s0.bz = cz;
              s0.hx = ff.hx; s0.hz = ff.hz; s0.bcx = ff.x; s0.bcz = ff.z;
            }

            for (const s of slots) {
              const name = s.name, rot = s.rot, sc = s.sc;
              const bx = s.bx, bz = s.bz;
              const slotIdx = idx;   // 异步回调不能捕获循环结束后的 idx，否则所有楼的种子会一样
              // 记录真实 AABB，给行道树避让用
              CITY_BLOCKS.push({ x: s.bcx, z: s.bcz, hx: s.hx, hz: s.hz });

              decorGLTF(loader, basePath + name + '.glb').then(g => {
                const m = g.scene.clone(true);
                m.position.set(bx, 0, bz);
                m.rotation.y = rot;
                m.scale.setScalar(sc);
                m.traverse(o => {
                  if (!o.isMesh) return;
                  o.castShadow = false;
                  o.receiveShadow = true;
                });
                unifyTree(m, Z.base);
                addCitySnowHeights(m);   // 白昼城市覆雪：顶点归一化高度 aSnowY + 共享材质积雪 shader
                const nightSlot = Math.floor(h1(slotIdx * 31.7 + s.n * 11.3) * NEON_N);
                m.userData.nightSlot = nightSlot;
                // 装饰楼记录：整数 idx 与槽位 n 只有静态意义；音频改型时按原半宽/半深
                // 选「不越过原占地」的替代模型，不会挤到邻居或马路。
                const ds = h1(slotIdx * 23.9 + s.n * 7.1);
                const wl = .28 + .28 * h1(ds * 11.3 + 1.1);
                const wlow = .08 + .22 * h1(ds * 17.1 + 2.2);
                const wp = .10 + .22 * h1(ds * 19.7 + 3.3);
                const wc = .08 + .20 * h1(ds * 23.3 + 4.4);
                const wf = .06 + .18 * h1(ds * 29.9 + 5.5);
                const ws = wl + wlow + wp + wc + wf;
                const d = {
                  object: m, name, base: Z.base, basePath, rot, sc, bx, bz,
                  hx: s.hx, hz: s.hz, bcx: s.bcx, bcz: s.bcz, zone, idx: slotIdx, slotN: s.n,
                  seed: ds, nightSlot,
                  rad: clamp01(1 - Math.hypot(s.bcx, s.bcz) / 22),
                  k: 1,
                  // 每栋独立的改型蓄力 / 冷却 / 高度参数，绝不让全城共用同一条时间线。
                  charge: 0,
                  chargeThreshold: .70 + .80 * h1(ds * 43.1 + 6.6),
                  chargeAffinity: .55 + .90 * h1(ds * 47.3 + 7.7),
                  cooldown: 1.5 + 8.5 * h1(ds * 52.9 + 8.8),
                  hGain: .65 + .70 * h1(ds * 53.9 + 9.9),
                  hTau: .28 + .40 * h1(ds * 61.7 + 10.1),
                  brightBias: (h1(ds * 67.3 + 11.1) - .5) * .30,
                  tonalBias: (h1(ds * 71.9 + 12.3) - .5) * .30,
                  heightMix: { loud: wl / ws, low: wlow / ws, pitch: wp / ws, bright: wc / ws, flux: wf / ws },
                  event: null, eventMember: null,
                };
                m.userData.decor = d;
                cityDayGroup.add(m);
                CITY_DECOR.push(d);
              }).catch(e => console.warn('[建筑] ' + name, e && e.message));

              // 工业厂房旁边留出设施点位，约一半
              if (zone === 'industrial' && h1(idx * 19.3 + s.n * 3.7) > 0.45) {
                indSpots.push({ x: bx, z: bz, i: idx * 7 + s.n });
              }
              zc[zone]++;
            }
            idx++;
          }
        }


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
        // 路灯等占着路缘，同样同步登记占地
        (function registerRoadFurniture() {
          const R = 0.24;
          for (const L of ROAD_LINES) {
            for (let k = GRID_LO; k <= GRID_HI; k++) {
              const t = (k + 0.5) * GS;
              CITY_BLOCKS.push({ x: L + 0.78, z: t, hx: R, hz: R });   // 路灯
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
              CITY_BLOCKS.push({ x: X + 0.62, z: Z + 0.62, hx: R, hz: R }); // 红绿灯
            }
          }
        })();

        buildNature(loader, parkCells);
        buildIndustrialProps(loader, indSpots);

        console.info('[城市] ' + idx + ' 街区 · 核心 ' + zc.core + ' / 商业 ' + zc.commercial +
          ' / 住宅 ' + zc.residential + ' / 工业 ' + zc.industrial);
        console.info('[城市] 路面避让：' + cityFitN + ' 栋建筑按真实外框缩进格内安全区');
        setTimeout(() => {
          console.info('[材质] 共享后 ' + SHARED_MAT.size + ' 份材质（原来每栋一份，约 ' +
            (idx + 29) + ' 份）');
        }, 800);
      }


      function rebuildBuilding() {
        if (mode === 'city') {
          updateTempo(drawDt);               // 节拍：地面与夜景灯光共用同一相位
          buildPens();                       // 基调变了就换一套原型
          rebuildPens();
          updateDecorStructure(drawDt);       // 整个场景的装饰性楼群：音频改高度 / 建筑种类
        } else if (mode === 'nature') {
          updateTempo(drawDt);               // 自然风也要听拍：年轮累积、拍点生长波、动物步态都靠 TEMPO
        }
        applyCityTone();          // 基调落定时的一次性上色（无音频时生效）
        updateLiveTone(drawDt);   // 有音频时每帧实时上色（覆盖上面）
        updateNight(drawDt);
        applyEnvTone();
        applyEmotionSky();
        applyGroundDrive(drawDt);      // 地面：情绪色偏 + 亮度呼吸 + 夜景网格
        updateCars(drawDt);            // 车流：沿道路循环行驶 + 夜间车灯
        updateNatureWeather(drawDt);   // 自然风：基调驱动天气/环境
        updateCityClouds(drawDt);      // 城市白昼：立体云流动 + 情绪/天气染色
        // 音频微调曝光；进入夜景时淡出，否则整幅画面会随音乐忽明忽暗
        const expMulRaw = 0.94 + 0.12 * Math.max(0, Math.min(1, (P.expo - 0.78) / 0.35));
        const expMul = expMulRaw + (1 - expMulRaw) * NIGHT.t;
        renderer.toneMappingExposure = exposureBase * expMul;
      }

      /* 交互 */
      const pointers = new Map();
      const pinch = { d: 0, dist: 0 };
      let panMode = false;

      // 右键拖动平移，禁用右键菜单
      cvs.addEventListener('contextmenu', e => e.preventDefault());

      // 把屏幕位移换算成地面上的位移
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

      // 键盘：WASD 平移，QE 俯仰，+- 缩放，F 聚焦
      window.addEventListener('keydown', e => {
        const tEl = e.target;
        if (tEl && tEl.closest && tEl.closest('#demo')) return;   // 面板里的滑块/按钮不抢相机键
        const k = e.key.toLowerCase();
        const step = cam.dist * 0.05;
        const ct = Math.cos(cam.theta), st = Math.sin(cam.theta);
        // right = (ct, -st)，fwd = (-st, -ct)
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
        else if (k === 'f') toggleCamFocus();
        // 视点升降：[/] 或 PageDown/PageUp
        else if (k === '[' || k === 'pagedown') cam.target[1] = Math.max(-1.0, cam.target[1] - step * 0.5);
        else if (k === ']' || k === 'pageup') cam.target[1] = Math.min(14.0, cam.target[1] + step * 0.5);
        else used = false;
        if (used) e.preventDefault();
      });

      /* 尺寸 */
      let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      let adaptive = true;
      let warmup = 40;
      // 自适应平滑帧时并冷却，避免反复重建帧缓冲导致闪黑
      let emaDt = 0.016;
      let lastResizeAt = 0;

      // 这些要在 layout() 之前声明，applyQuality() 会提前调用 layout()
      let ssaoOn = true, composer = null, ssaoPass = null, outputPass = null;
      // SSAO 帧时兜底：自动旁路相关状态（保留 ssaoOn 开关状态，不替用户改设置）
      let ssaoSuspended = false, ssaoSlowT = 0, ssaoFastT = 0, ssaoAutoTries = 0;

      function layout() {
        const w = cvs.clientWidth || window.innerWidth;
        const h = cvs.clientHeight || window.innerHeight;
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();

        if (composer) { composer.setPixelRatio(pixelRatio); composer.setSize(w, h); }
      }

      let _resizeTimer = 0;
      window.addEventListener('resize', () => {
        clearTimeout(_resizeTimer);
        _resizeTimer = setTimeout(() => { layout(); warmup = 30; }, 90);
      });

      /* 主循环 */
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

      // HUD 情绪读数：两轴各 4 格，词条保持 0.5 秒再替换，避免抖动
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
            // 读数与场景辉光同色
            const hs = emotionHS();
            elMoodBar.style.color = 'hsl(' + (hs[0] * 360).toFixed(0) + ' ' +
              (hs[1] * 100).toFixed(0) + '% ' + (hs[2] * 100).toFixed(0) + '%)';
          }
        }
      }

      let last = performance.now();
      let t0 = performance.now();
      let acc = 0, frames = 0, fps = 0, msAvg = 0;

      // 渲染倍率相对 CSS 像素，大于 1 就是超采样
      const QUALITY = [
        { ratio: 2.5, shadow: 2048, name: '极致' },
        { ratio: 2.0, shadow: 2048, name: '高' },
        { ratio: 1.5, shadow: 1536, name: '中' },
        { ratio: 1.0, shadow: 1024, name: '低' },
        { ratio: 0.75, shadow: 512, name: '省电' },
      ];
      let qIdx = 1;                     // 默认「高」
      const RES_MAX = 2.5;              // 渲染倍率上限

      function applyQuality() {
        const q = QUALITY[qIdx];

        pixelRatio = Math.min(q.ratio, RES_MAX);
        sun.shadow.mapSize.set(q.shadow, q.shadow);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
        layout();
        emaDt = 0.016;                 // 重置帧时估值
        elSharp.textContent = q.name;
      }

      applyQuality();          // 启动即套用默认画质

      function drawScene(now) {
        const dtRaw = (now - last) / 1000;
        last = now;
        const dt = Math.min(dtRaw, 0.1);
        const t = (now - t0) / 1000;

        if (fileBuf && fileRun) {
          fileUiAcc += dtRaw;
          if (fileUiAcc > 0.1) { fileUiAcc = 0; updateFileProgress(); }
        }

        // 音频到目标参数
        if (srcMode === 'mic' || srcMode === 'file') { readAudio(); mapFeatures(); }
        else { demoAudio(t); }
        updateAvg(dt);                        // 累积平均，驱动整体比例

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

        // 夜景自动拉远抬高，让光柱进画
        const wantNightCam = (nightOn && mode === 'city') ? 1 : 0;
        camNightBoost += (wantNightCam - camNightBoost) * Math.min(1, drawDt * 1.8);
        if (camNightBoost < 0.0005) camNightBoost = 0;
        // 聚焦画布时取消大部分夜景拉远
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



        // 太阳跟随目标，保证阴影覆盖
        sun.target.position.set(0, 1.0, 0);
        const _emoU = emotionU();
        sun.position.set(-6.2 - 1.2 * Math.max(0, -_emoU), 8.0 - 3.2 * Math.max(0, -_emoU) + 1.0 * Math.max(0, _emoU), 6.6);

        if (ssaoOn && composer && !ssaoSuspended) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        // 统计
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
            `　均响度 ${(AVG.loud * 100) | 0}% · 整体 ${avgScale().toFixed(2)}× · 施工 ${(buildT * 100) | 0}% · 分辨率 ${pixelRatio.toFixed(2)}` +
            (mode === 'nature' ? ` · 生机 ${(LIFE.growth * 100) | 0}%` : '');
          acc = 0; frames = 0;
        }

        // 帧时变化后调整像素比
        emaDt = emaDt * 0.90 + Math.min(dtRaw, 0.05) * 0.10;

        // SSAO 自动旁路：帧时持续偏高 → 临时跳过 composer（保留 ssaoOn 状态，不替用户改设置）；
        // 帧时回落并稳定后再恢复。?ssaoauto=off 可关闭此兜底。
        if (ssaoOn && composer && SSAO_AUTO) {
          if (emaDt > 0.030) { ssaoSlowT += dtRaw; ssaoFastT = 0; }
          else if (emaDt < 0.020) { ssaoFastT += dtRaw; ssaoSlowT = 0; }
          if (!ssaoSuspended && ssaoSlowT > 1.2) {
            ssaoSuspended = true; ssaoSlowT = 0;
            const sb = document.getElementById('b-ssao');
            if (sb) sb.textContent = 'SSAO 自动暂停';
            console.info('[SSAO] 帧时偏高，自动暂停（emaDt=' + (emaDt * 1000).toFixed(1) +
              'ms；?ssaoauto=off 可关）');
          } else if (ssaoSuspended && ssaoFastT > 2.0 && ssaoAutoTries < 1) {
            // 自动恢复只试一次：避免"恢复→又超时→暂停"的反复拉锯
            ssaoSuspended = false; ssaoFastT = 0; ssaoAutoTries++;
            const sb = document.getElementById('b-ssao');
            if (sb) sb.textContent = 'SSAO 开';
            console.info('[SSAO] 帧时恢复，重新启用');
          }
        } else {
          ssaoSuspended = false; ssaoSlowT = 0; ssaoFastT = 0;
        }

        if (adaptive) {
          if (warmup > 0) warmup--;
          else {
            const tSec = now / 1000;
            const since = tSec - lastResizeAt;
            const cap = Math.min(QUALITY[qIdx].ratio, RES_MAX);
            const floorPR = Math.min(1.00, cap);   // 不低于原生分辨率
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

      /* 模式切换 */
      function applyModeMaterials() {
        // 城市用铺装，自然风用草地材质
        if (mode === 'city') {
          ground.material = PIX.paving;
        } else {
          ground.material = ensureGrassMat();
        }
      }

      // 自然风天气：基调驱动天空、雾、光照、雨和风
      const WX_CORNERS = {
        // bright 低、tonal 低：雷雨
        storm: { fog: 0x6B7076, near: 16, far: 105, sun: 0.22, hemi: 0.80, fill: 0.22, expo: 0.82, sky: 1.05, rain: 1.00, wind: 0.95, sunCol: 0xA6B2BE },
        // bright 低、tonal 高：雾
        mist: { fog: 0xCFD3D0, near: 14, far: 95, sun: 0.50, hemi: 1.50, fill: 0.42, expo: 0.94, sky: 1.90, rain: 0.00, wind: 0.10, sunCol: 0xE9EEF3 },
        // bright 高、tonal 低：大风
        windy: { fog: 0xBDC6CA, near: 48, far: 265, sun: 0.78, hemi: 1.45, fill: 0.50, expo: 0.93, sky: 2.35, rain: 0.00, wind: 1.00, sunCol: 0xFFF0D8 },
        // bright 高、tonal 高：晴
        clear: { fog: 0xC6C6BC, near: 62, far: 310, sun: 0.90, hemi: 1.50, fill: 0.55, expo: 0.96, sky: 2.60, rain: 0.00, wind: 0.25, sunCol: 0xFFF4E2 },
      };

      // 当前环境状态
      const WX = {
        near: 62, far: 310, sun: 0.90, hemi: 1.50, fill: 0.55,
        expo: 0.96, sky: 2.60, rain: 0, wind: 0.25, wet: 0,
        fogCol: new THREE.Color(0xC6C6BC),
        sunCol: new THREE.Color(0xFFF4E2),
        ready: false,
      };

      /* ---------- 城市白昼天气：与自然风同用 TONE 四象限，但城市自己的参数表 ---------- */
      const CITY_WX_CORNERS = {
        // bright 低、tonal 低：雷雨
        storm: { sun: 0.26, hemi: 0.75, fill: 0.25, expo: 0.80, sky: 0.70, near: 12, far: 70, fog: 0x5E666E, sunCol: 0x9FAAB4, rain: 0.95, wind: 0.80, haze: 0 },
        // bright 低、tonal 高：雾霾
        haze: { sun: 0.48, hemi: 1.20, fill: 0.44, expo: 0.90, sky: 1.38, near: 15, far: 72, fog: 0xC6B79C, sunCol: 0xEAD2A8, rain: 0.00, wind: 0.10, haze: 1 },
        // bright 高、tonal 低：大风
        wind: { sun: 0.86, hemi: 1.50, fill: 0.58, expo: 0.95, sky: 2.20, near: 62, far: 250, fog: 0xC2BDB1, sunCol: 0xFFF0D2, rain: 0.00, wind: 0.85, haze: 0 },
        // bright 高、tonal 高：晴（= 现有白昼基准，保证无回归）
        clear: { sun: SUN_DAY, hemi: HEMI_DAY, fill: 0.60, expo: 0.98, sky: 2.10, near: 45, far: 175, fog: 0xA9A9A3, sunCol: 0xFFF1DC, rain: 0.00, wind: 0.15, haze: 0 },
      };
      // 白昼城市环境状态（平滑后）；updateNight 用它作「昼夜混合」的白昼端
      const CITY_DAY = {
        sun: SUN_DAY, hemi: HEMI_DAY, fill: 0.60, expo: 0.98, sky: 2.10,
        near: 45, far: 175, rain: 0, wind: 0.15, haze: 0, kind: '晴',
        fogCol: new THREE.Color(0xA9A9A3), sunCol: new THREE.Color(0xFFF1DC),
      };
      const CITY_NIGHT_FOG = new THREE.Color(0x0B1220);
      const CITY_TGT = { sun: 0, hemi: 0, fill: 0, expo: 0, sky: 0, near: 0, far: 0, rain: 0, wind: 0, haze: 0, fogCol: new THREE.Color(), sunCol: new THREE.Color() };
      const CITY_HAZE = { k: 0, day: 0 };
      const _cwT1 = new THREE.Color(), _cwT2 = new THREE.Color();

      function cityWeatherKindName() {
        if (CITY_WX_FORCE !== 'auto') {
          return { clear: '晴', wind: '大风', haze: '雾霾', storm: '雷雨' }[CITY_WX_FORCE] || '晴';
        }
        if (!TONE.ready) return '晴';
        const b = wxClamp(TONE.bright), t = wxClamp(TONE.tonal);
        if (b < 0.5) return t >= 0.5 ? '雾霾' : '雷雨';
        return t < 0.5 ? '大风' : '晴';
      }

      // TONE 四象限 → 城市白昼天气目标（?citywx= 可强制；未就绪 = 晴）
      function cityWeatherTarget() {
        const C = CITY_WX_CORNERS;
        const rd = TONE.ready;
        const forced = CITY_WX_FORCE !== 'auto' ? CITY_WX_FORCE : (!rd ? 'clear' : null);
        if (forced) {
          const c = C[forced];
          CITY_TGT.sun = c.sun; CITY_TGT.hemi = c.hemi; CITY_TGT.fill = c.fill;
          CITY_TGT.expo = c.expo; CITY_TGT.sky = c.sky; CITY_TGT.near = c.near; CITY_TGT.far = c.far;
          CITY_TGT.rain = c.rain; CITY_TGT.wind = c.wind; CITY_TGT.haze = c.haze;
          CITY_TGT.fogCol.setHex(c.fog); CITY_TGT.sunCol.setHex(c.sunCol);
          return CITY_TGT;
        }
        const b = wxClamp(TONE.bright), t = wxClamp(TONE.tonal);
        const heavy = wxClamp(TONE.weight), power = wxClamp(TONE.energy);
        const mix2 = (k) => wxMix(wxMix(C.storm[k], C.haze[k], t), wxMix(C.wind[k], C.clear[k], t), b);
        CITY_TGT.sun = mix2('sun') * (1 - 0.30 * heavy);
        CITY_TGT.hemi = mix2('hemi') * (1 - 0.15 * heavy);
        CITY_TGT.fill = mix2('fill');
        CITY_TGT.expo = mix2('expo');
        CITY_TGT.sky = mix2('sky');
        CITY_TGT.near = mix2('near') * (1 - 0.45 * heavy);
        CITY_TGT.far = mix2('far') * (1 - 0.35 * heavy);
        CITY_TGT.rain = wxClamp(mix2('rain') * (0.55 + 0.90 * power));
        CITY_TGT.wind = wxClamp(mix2('wind') * (0.70 + 0.60 * power));
        CITY_TGT.haze = wxClamp(mix2('haze'));
        CITY_TGT.fogCol.setHex(C.storm.fog).lerp(_cwT1.setHex(C.haze.fog), t);
        _cwT2.setHex(C.wind.fog).lerp(_cwT1.setHex(C.clear.fog), t);
        CITY_TGT.fogCol.lerp(_cwT2, b);
        CITY_TGT.sunCol.setHex(C.storm.sunCol).lerp(_cwT1.setHex(C.haze.sunCol), t);
        _cwT2.setHex(C.wind.sunCol).lerp(_cwT1.setHex(C.clear.sunCol), t);
        CITY_TGT.sunCol.lerp(_cwT2, b);
        return CITY_TGT;
      }
      // 调试：__citywx() 打印白昼城市天气状态
      globalThis.__citywx = () => {
        console.info('[天气·城市] kind=' + CITY_DAY.kind + ' force=' + CITY_WX_FORCE +
          ' sun=' + CITY_DAY.sun.toFixed(2) + ' hemi=' + CITY_DAY.hemi.toFixed(2) +
          ' fill=' + CITY_DAY.fill.toFixed(2) + ' expo=' + CITY_DAY.expo.toFixed(2) +
          ' sky=' + CITY_DAY.sky.toFixed(2) +
          ' fog ' + CITY_DAY.near.toFixed(0) + '~' + CITY_DAY.far.toFixed(0) +
          ' #' + CITY_DAY.fogCol.getHexString() +
          ' rain=' + CITY_WX.rain.toFixed(2) + ' wind=' + CITY_DAY.wind.toFixed(2) +
          ' cityWinter=' + CITY_WINTER.toFixed(2) + ' snowU=' + CITY_SNOW_U.value.toFixed(2) +
          ' haze=' + CITY_DAY.haze.toFixed(2) + ' hazeK=' + CITY_HAZE.k.toFixed(2) +
          ' nightT=' + NIGHT.t.toFixed(2) + ' tone.ready=' + TONE.ready);
      };

      globalThis.__cityhaze = () => {
        const out = { k: +CITY_HAZE.k.toFixed(2), day: +(CITY_HAZE.day || 0).toFixed(2), haze: +CITY_DAY.haze.toFixed(2), layers: [] };
        if (cityHaze) for (let i = 0; i < cityHaze.layers.length; i++) {
          const L = cityHaze.layers[i];
          out.layers.push({ key: L.def.key, count: L.def.n, opacity: +L.mat.opacity.toFixed(3), visible: !!L.pts.visible });
        }
        console.info('[天气·城市·霾] ' + JSON.stringify(out));
        return out;
      };

      /* ---------- 白昼城市覆雪（冬日） ---------- */
      let CITY_WINTER = 0;              // 城市冬日 0~1（season=winter / 冬日预设 → 1；auto → 跟情绪轴）
      const CITY_SNOW_U = { value: 0 }; // 城市建筑积雪 shader 的共享 uniform

      // 城市楼材质经 unifyTree 共享（一份材质挂多栋不同高度的楼）→ 不能用绝对 world-Y 雪线；
      // 改为给每栋楼的顶点写入归一化高度 aSnowY(0 底 → 1 顶)，雪线由 uCitySnow 从屋顶向下推进。
      function addCitySnowShader(mat) {
        if (!mat || !mat.isMaterial || mat.userData.__citySnow) return;
        mat.userData.__citySnow = true;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uCitySnow = CITY_SNOW_U;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float aSnowY;\nvarying float vCitySnowY;\nvarying float vCitySnowNy;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
              vCitySnowY = aSnowY;
              vCitySnowNy = normalize( mat3( modelMatrix ) * objectNormal ).y;
            }`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uCitySnow;\nvarying float vCitySnowY;\nvarying float vCitySnowNy;')
            .replace('#include <color_fragment>', `#include <color_fragment>
            {
              float _w = clamp( uCitySnow, 0.0, 1.0 );
              // 顶端雪帽：按归一化高度在顶部约 15~20% 内包一圈（低机位也能看到），朝上的屋面一并吃雪
              float _line = 1.06 - _w * 0.24;
              float _band = smoothstep( _line - 0.025, _line + 0.025, vCitySnowY );
              float _up = smoothstep( 0.30, 0.65, vCitySnowNy );
              float _cover = max( _band * ( 0.82 + 0.18 * _up ), _up * _w );
              // 侧壁：冬季只轻微去饱和（-14%）
              float _l = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
              diffuseColor.rgb = mix( diffuseColor.rgb, vec3( _l ), 0.14 * _w );
              // 顶端：明显更白的雪层
              diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 0.955, 0.985 ), clamp( _cover, 0.0, 1.0 ) * 0.95 );
            }`);
        };
        mat.needsUpdate = true;
      }

      // 给一栋城市建筑各顶点写 aSnowY（世界 y 归一化 0~1），并给（共享）材质挂积雪 shader
      function addCitySnowHeights(m) {
        m.updateMatrixWorld(true);
        const bbm = new THREE.Box3().setFromObject(m);
        const y0 = bbm.min.y, hh = Math.max(1e-3, bbm.max.y - y0);
        const v = new THREE.Vector3();
        m.traverse(o => {
          if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
          const g = o.geometry;
          if (!g.attributes.aSnowY) {
            const pa = g.attributes.position;
            const arr = new Float32Array(pa.count);
            for (let i = 0; i < pa.count; i++) {
              v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld);
              arr[i] = (v.y - y0) / hh;
            }
            g.setAttribute('aSnowY', new THREE.BufferAttribute(arr, 1));
          }
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (let mi = 0; mi < mats.length; mi++) addCitySnowShader(mats[mi]);
        });
      }

      let citySnowGround = null;
      function buildCitySnowGround() {
        if (citySnowGround) return;
        const tex = makeSnowGroundTexture();
        if (!tex) return;
        const HALF = 120;
        const shape = new THREE.Shape();
        shape.moveTo(-HALF, -HALF); shape.lineTo(HALF, -HALF);
        shape.lineTo(HALF, HALF); shape.lineTo(-HALF, HALF); shape.lineTo(-HALF, -HALF);
        const geo = new THREE.ShapeGeometry(shape);
        tex.repeat.set(3 / 240, 3 / 240);
        const mat = new THREE.MeshStandardMaterial({
          map: tex, transparent: true, opacity: 0, depthWrite: false,
          roughness: 1.0, metalness: 0.0,
          polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
        });
        if (mat.color && mat.color.setScalar) mat.color.setScalar(SNOW_BRIGHT);
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.062;         // 盖过马路(0.012~0.014)与画布台面(0.058)
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 2;
        m.visible = false;
        citySnowGround = m;
        cityGroup.add(m);
        console.info('[city] snow ground overlay');
      }

      function wxClamp(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
      function wxMix(a, b, t) { return a + (b - a) * t; }
      // 旱化时天气的替代色：沙色热霾雾 / 暖阳
      const SAND_FOG = new THREE.Color(0xCFC4A8);
      const WARM_SUN = new THREE.Color(0xFFEFD0);

      // 天气与生物群系共用的有效群系值：与 updateBiome 一致，?arid=/?bloom= 强制优先
      function biomeEff() {
        const rd = TONE.ready;
        // 无音频/前 6 秒：只有在没有手动强制值时才是 0；强制 bloom/arid 也要让天气联动响应
        if (!rd && ARID_FORCE < 0 && BLOOM_FORCE < 0) return { arid: 0, bloom: 0 };
        const bt = rd ? biomeTargets() : { arid: 0, bloom: 0 };
        const bw = Math.max(0, 1 - SEASON.winter);   // 冬季 bloom 归零
        return {
          arid: (ARID_FORCE >= 0) ? Math.min(1, ARID_FORCE) : bt.arid,
          bloom: ((BLOOM_FORCE >= 0) ? Math.min(1, BLOOM_FORCE) : bt.bloom) * bw,
        };
      }


      function natureWeatherTarget() {
        const b = wxClamp(TONE.bright);
        const t = wxClamp(TONE.tonal);
        const heavy = wxClamp(TONE.weight); // 重 -> 雾更厚、天更暗
        const power = wxClamp(TONE.energy); // 能量 -> 雨风更强

        const lo = {}, hi = {};
        for (const key in WX_CORNERS.storm) {
          if (key === 'fog' || key === 'sunCol') continue;
          // bright 低：storm(tonal 低) 到 mist(tonal 高)
          lo[key] = wxMix(WX_CORNERS.storm[key], WX_CORNERS.mist[key], t);
          // bright 高：windy(tonal 低) 到 clear(tonal 高)
          hi[key] = wxMix(WX_CORNERS.windy[key], WX_CORNERS.clear[key], t);
        }
        const out = {};
        for (const key in lo) out[key] = wxMix(lo[key], hi[key], b);

        // 轻重与能量修正
        out.near *= (1 - 0.45 * heavy);
        out.far *= (1 - 0.35 * heavy);
        out.sun *= (1 - 0.30 * heavy);
        out.hemi *= (1 - 0.15 * heavy);
        out.rain = wxClamp(out.rain * (0.55 + 0.90 * power));
        out.wind = wxClamp(out.wind * (0.70 + 0.60 * power));


        const fcLo = new THREE.Color(WX_CORNERS.storm.fog).lerp(new THREE.Color(WX_CORNERS.mist.fog), t);
        const fcHi = new THREE.Color(WX_CORNERS.windy.fog).lerp(new THREE.Color(WX_CORNERS.clear.fog), t);
        out.fogCol = fcLo.lerp(fcHi, b);

        const scLo = new THREE.Color(WX_CORNERS.storm.sunCol).lerp(new THREE.Color(WX_CORNERS.mist.sunCol), t);
        const scHi = new THREE.Color(WX_CORNERS.windy.sunCol).lerp(new THREE.Color(WX_CORNERS.clear.sunCol), t);
        out.sunCol = scLo.lerp(scHi, b);

        // ---- 天气读取生物群系：旱化封雨/加风/减霾/暖光；花期空气更润 ----
        if (BIOME_WX) {
          const be = biomeEff();
          const arid = be.arid, bloom = be.bloom;
          out.rain = wxClamp(out.rain * (1 - 0.85 * arid));
          out.wind = wxClamp(out.wind + 0.30 * arid * (1 - 0.5 * bloom));
          out.near *= (1 + 0.35 * arid);
          out.far *= (1 + 0.25 * arid);
          out.sun *= (1 + 0.18 * arid);
          out.fogCol.lerp(SAND_FOG, 0.45 * arid);
          out.sunCol.lerp(WARM_SUN, 0.25 * arid);
          out.wind *= (1 - 0.25 * bloom);
          out.near *= (1 - 0.10 * bloom);
          out.far *= (1 - 0.08 * bloom);
          out.rain = wxClamp(out.rain + 0.15 * bloom * (1 - arid));
        }

        return out;
      }

      // 雨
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
        rain.visible = rainAmt > 0.02 && (mode === 'nature' || mode === 'city');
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

      // 冬季飘雪：比雨慢，带横向飘移
      let snow = null, snowAmt = 0;
      const SNOW_N = 700, SNOW_R = 20, SNOW_H = 15;
      const SNOW_PH = new Float32Array(SNOW_N);
      const SEASON = { autumn: 0, winter: 0, time: 0, applied: 0 };
      const SNOW_WHITE = new THREE.Color(0xEAF2FA);

      /* 冬季房屋顶部积雪：给材质注入"世界坐标顶部向下渐覆"的雪层。
         uSnow = SEASON.winter(0~1)，uSnowTop = 屋顶世界高度，uSnowH = 房屋世界高度；
         雪线随 winter 从屋顶高度向下推进，只在朝上的面（法线 y 分量）混入雪色，
         且在 diffuseColor 阶段混合以保留受光（避免自发光感）。 */
      const SNOW_MATS = [];
      function addSnowShader(mat, topY, h) {
        if (!mat || !mat.isMaterial || mat.userData.__snowOn) return;
        mat.userData.__snowOn = true;
        const uni = {
          uSnow: { value: 0 },
          uSnowTop: { value: (topY === undefined ? 2.2 : topY) },
          uSnowH: { value: Math.max(0.05, h === undefined ? 2.2 : h) },
          uMute: { value: 0 },          // 冬季褪艳强度：跟 SEASON.winter 同步
        };
        mat.userData.snowUni = uni;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uSnow = uni.uSnow;
          shader.uniforms.uSnowTop = uni.uSnowTop;
          shader.uniforms.uSnowH = uni.uSnowH;
          shader.uniforms.uMute = uni.uMute;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying float vSnowY;\nvarying float vSnowNy;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
              vec4 _swp = vec4( transformed, 1.0 );
              #ifdef USE_INSTANCING
                _swp = instanceMatrix * _swp;
              #endif
              _swp = modelMatrix * _swp;
              vSnowY = _swp.y;
              vSnowNy = normalize( mat3( modelMatrix ) * objectNormal ).y;
            }`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uSnow;\nuniform float uSnowTop;\nuniform float uSnowH;\nuniform float uMute;\nvarying float vSnowY;\nvarying float vSnowNy;')
            .replace('#include <color_fragment>', `#include <color_fragment>
            {
              /* Calm the cottage palette year-round; in winter (uMute -> 1)
                 fade it further toward its own luminance and a snowy-air blue glaze. */
              float _wm = clamp( uMute, 0.0, 1.0 );
              float _wl = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
              vec3 _calm = mix( diffuseColor.rgb, vec3( _wl ), 0.24 + 0.44 * _wm );
              vec3 _snowAir = vec3( 0.58, 0.66, 0.75 );
              diffuseColor.rgb = mix( _calm, _snowAir, _wm * 0.20 );
              float _line = uSnowTop + 0.10 - clamp( uSnow, 0.0, 1.0 ) * ( uSnowH + 0.10 );
              float _cover = smoothstep( _line - 0.08, _line + 0.08, vSnowY );
              _cover *= smoothstep( 0.30, 0.65, vSnowNy );
              diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.90, 0.94 ), clamp( _cover, 0.0, 1.0 ) * 0.92 );
            }`);
        };
        mat.needsUpdate = true;
        SNOW_MATS.push(mat);
      }

      /* 自然风装饰树（郊区村庄 tree-large / tree-small，材质 colormap 带贴图、基色纯白）：
         其它树的枯化/雪白靠颜色 lerp，这两类有贴图 lerp 不出效果 → 走 shader。
         uDry：去饱和压向枯黄（与其它植被同一条 dryK）；uSnow：按归一化高度从树冠顶部向下覆雪。 */
      const TREE_SEASON_MATS = [];
      function addTreeSeasonShader(mat, h) {
        if (!mat || !mat.isMaterial || mat.userData.__treeSeasonOn) return;
        mat.userData.__treeSeasonOn = true;
        const uni = {
          uDry: { value: 0 },
          uSnow: { value: 0 },
          uTreeH: { value: Math.max(0.05, h || 1) },
        };
        mat.userData.seasonUni = uni;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uDry = uni.uDry;
          shader.uniforms.uSnow = uni.uSnow;
          shader.uniforms.uTreeH = uni.uTreeH;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float uTreeH;\nvarying float vTreeY;\nvarying float vTreeNy;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
              vTreeY = position.y / uTreeH;
              vTreeNy = normalize( mat3( modelMatrix ) * objectNormal ).y;
            }`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uDry;\nuniform float uSnow;\nvarying float vTreeY;\nvarying float vTreeNy;')
            .replace('#include <color_fragment>', `#include <color_fragment>
            {
              float _lum = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
              vec3 _dryC = vec3( _lum * 1.20, _lum * 0.98, _lum * 0.52 );
              diffuseColor.rgb = mix( diffuseColor.rgb, _dryC, clamp( uDry, 0.0, 1.0 ) * 0.85 );
              float _line = 1.10 - clamp( uSnow, 0.0, 1.0 ) * 1.20;
              float _cover = smoothstep( _line - 0.12, _line + 0.12, vTreeY );
              /* 这类低模树只有顶面法线朝上（侧面几乎水平）→ 不按法线筛，改为只排除朝下的底面 */
              _cover *= smoothstep( -0.60, 0.05, vTreeNy );
              diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.90, 0.94 ), clamp( _cover, 0.0, 1.0 ) * 0.90 );
            }`);
        };
        mat.needsUpdate = true;
        TREE_SEASON_MATS.push(mat);
      }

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
        snow.visible = snowAmt > 0.02 && (mode === 'nature' || mode === 'city');
        snow.material.opacity = snowAmt * WINTER_FALL;
        if (!snow.visible) return;
        const pos = snow.geometry.attributes.position.array;
        const tsec = SEASON.time;
        const fall = 0.55 + 0.55 * Math.max(0, Math.min(1, wind));
        const drift = 0.18 + 0.55 * Math.max(0, Math.min(1, wind));
        for (let i = 0; i < SNOW_N; i++) {
          const j = i * 3;
          pos[j + 1] -= fall * dt;
          // 每片雪花按自己的相位左右摆，有风时整体偏移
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

      // 积水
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

      // 闪电
      let flash = 0, nextFlash = 5;

      function updateLightning(dt, rain) {
        if (mode !== 'nature' && mode !== 'city') { flash = 0; return; }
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

      // 收集场景里会变枯黄的材质并记下基色；没走 vegRecolor 的路径也能旱化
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

      // 离开自然风时还原植被颜色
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
        for (let ti = 0; ti < TREE_SEASON_MATS.length; ti++) {
          const tu = TREE_SEASON_MATS[ti] && TREE_SEASON_MATS[ti].userData && TREE_SEASON_MATS[ti].userData.seasonUni;
          if (tu) { tu.uDry.value = 0; tu.uSnow.value = 0; }
        }
        vegTintDirty = false;
        SEASON.applied = 0;
        SEASON.winter = 0;
        SEASON.autumn = 0;
        if (snow) snow.visible = false;
      }

      /* ---------- 城市白昼雾霾粒子：细尘 / 霾团 / 远景霾幕 ---------- */
      let cityHaze = null;
      const CITY_HAZE_TINT = new THREE.Color(0xDCCBAE);
      const _cityHazeCol = new THREE.Color();

      function makeHazePuffTexture() {
        try {
          const S = 128;
          const cv = document.createElement('canvas'); cv.width = cv.height = S;
          const g = cv.getContext('2d'); if (!g) return null;
          g.clearRect(0, 0, S, S);
          for (let i = 0; i < 18; i++) {
            const a = h1(i * 7.13 + 2.3) * Math.PI * 2;
            const rr = i === 0 ? 0 : (.08 + .26 * h1(i * 3.71 + 1.1)) * S * .5;
            const px = S / 2 + Math.cos(a) * rr, py = S / 2 + Math.sin(a) * rr;
            const rad = (.18 + .24 * h1(i * 5.37 + .6)) * S;
            const grd = g.createRadialGradient(px, py, 0, px, py, rad);
            const al = .10 + .14 * h1(i * 9.17 + .4);
            grd.addColorStop(0, 'rgba(255,255,255,' + al.toFixed(3) + ')');
            grd.addColorStop(.55, 'rgba(255,255,255,' + (al * .45).toFixed(3) + ')');
            grd.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = grd; g.fillRect(0, 0, S, S);
          }
          const img = g.getImageData(0, 0, S, S), da = img.data;
          for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
            const k = (y * S + x) * 4;
            const n = .82 + .18 * h1(x * .71 + y * 2.37 + 11.3);
            da[k + 3] = Math.min(255, da[k + 3] * n);
          }
          g.putImageData(img, 0, 0);
          g.globalCompositeOperation = 'destination-in';
          const er = g.createRadialGradient(S / 2, S / 2, S * .18, S / 2, S / 2, S * .5);
          er.addColorStop(0, 'rgba(255,255,255,1)');
          er.addColorStop(.72, 'rgba(255,255,255,.82)');
          er.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = er; g.fillRect(0, 0, S, S);
          g.globalCompositeOperation = 'source-over';
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
          t.needsUpdate = true;
          return t;
        } catch (e) { return null; }
      }

      function buildCityHaze() {
        if (cityHaze) return cityHaze;
        const glow = makeGlowTexture();
        const puff = makeHazePuffTexture() || glow;
        const defs = [
          { key: 'motes', n: 110, size: .12, opacity: .34, r0: 2.5, r1: 15, y0: .25, y1: 3.8, v0: .08, vw: .55, sway: .14, bob: .06, fog: true, tex: glow },
          { key: 'puffs', n: 32, size: 2.0, opacity: .14, r0: 5, r1: 20, y0: .5, y1: 5.4, v0: .04, vw: .22, sway: .20, bob: .10, fog: true, tex: puff, exp: 1.5 },
          { key: 'veil', n: 14, size: 6.5, opacity: .065, r0: 18, r1: 28, y0: 1.0, y1: 7.0, v0: .02, vw: .10, sway: .25, bob: .14, fog: false, tex: puff, exp: 1.5 },
        ];
        const grp = new THREE.Group();
        grp.visible = false;
        const layers = [];
        for (let li = 0; li < defs.length; li++) {
          const def = defs[li], n = def.n;
          const pos = new Float32Array(n * 3), xs = new Float32Array(n), zs = new Float32Array(n), ys = new Float32Array(n);
          const ph = new Float32Array(n), spd = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            const a = h1(i * 2.13 + li * 17.7 + .7) * Math.PI * 2;
            const r = def.r0 + Math.sqrt(h1(i * 3.91 + li * 5.71 + 2.1)) * (def.r1 - def.r0);
            xs[i] = Math.cos(a) * r; zs[i] = Math.sin(a) * r;
            ys[i] = def.y0 + h1(i * 7.31 + li * 3.3 + .4) * (def.y1 - def.y0);
            pos[i * 3] = xs[i]; pos[i * 3 + 1] = ys[i]; pos[i * 3 + 2] = zs[i];
            ph[i] = h1(i * 11.37 + li * 4.7 + 1.6) * Math.PI * 2;
            spd[i] = .65 + .70 * h1(i * 13.11 + li * 6.1 + .2);
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          const mat = new THREE.PointsMaterial({
            map: def.tex, size: def.size, color: 0xC6B79C, transparent: true, opacity: 0,
            depthWrite: false, depthTest: true, sizeAttenuation: true, fog: def.fog, toneMapped: false,
          });
          const pts = new THREE.Points(geo, mat);
          pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 3;
          grp.add(pts);
          layers.push({ def: def, pts: pts, mat: mat, pos: pos, xs: xs, zs: zs, ys: ys, ph: ph, spd: spd, bound: def.r1 + 5 });
        }
        cityGroup.add(grp);
        cityHaze = { group: grp, layers: layers };
        console.info('[天气·城市] 雾霾粒子层就绪 motes/puffs/veil 110/32/14');
        return cityHaze;
      }

      function updateCityHaze(dt, hazeDay) {
        if (!cityHaze) return;
        const amt = clamp01(hazeDay);
        if (amt <= .01) {
          if (cityHaze.group.visible) cityHaze.group.visible = false;
          for (let li = 0; li < cityHaze.layers.length; li++) if (cityHaze.layers[li].pts.visible) cityHaze.layers[li].pts.visible = false;
          return;
        }
        cityHaze.group.visible = true;
        const t = SEASON.time;
        _cityHazeCol.copy(CITY_DAY.fogCol).lerp(CITY_HAZE_TINT, .45);
        const wind = clamp01(CITY_DAY.wind);
        for (let li = 0; li < cityHaze.layers.length; li++) {
          const L = cityHaze.layers[li], d = L.def, p = L.pos, xs = L.xs, zs = L.zs, ys = L.ys, ph = L.ph, spd = L.spd;
          L.mat.color.copy(_cityHazeCol);
          L.mat.opacity = d.opacity * (d.exp ? Math.pow(amt, d.exp) : amt);
          L.pts.visible = L.mat.opacity > .002;
          if (!L.pts.visible) continue;
          const vx = d.v0 + d.vw * wind;
          for (let i = 0; i < d.n; i++) {
            const j = i * 3;
            xs[i] += vx * dt * spd[i];
            if (xs[i] > L.bound) xs[i] -= L.bound * 2;
            else if (xs[i] < -L.bound) xs[i] += L.bound * 2;
            p[j] = xs[i];
            p[j + 1] = ys[i] + Math.sin(t * .42 + ph[i] * 1.3) * d.bob;
            p[j + 2] = zs[i] + Math.sin(t * .27 + ph[i]) * d.sway;
          }
          L.pts.geometry.attributes.position.needsUpdate = true;
        }
      }

      function updateNatureWeather(dt) {
        if (mode !== 'nature') {
          if (mode === 'city') {
            buildRain();
            // ---- 白昼城市天气：TONE 四象限 → CITY_DAY（τ1.6s，与自然风同节奏）----
            const T = cityWeatherTarget();
            const k = 1 - Math.exp(-dt / 1.6);
            CITY_DAY.sun += (T.sun - CITY_DAY.sun) * k;
            CITY_DAY.hemi += (T.hemi - CITY_DAY.hemi) * k;
            CITY_DAY.fill += (T.fill - CITY_DAY.fill) * k;
            CITY_DAY.expo += (T.expo - CITY_DAY.expo) * k;
            CITY_DAY.sky += (T.sky - CITY_DAY.sky) * k;
            CITY_DAY.near += (T.near - CITY_DAY.near) * k;
            CITY_DAY.far += (T.far - CITY_DAY.far) * k;
            CITY_DAY.wind += (T.wind - CITY_DAY.wind) * k;
            CITY_DAY.haze = clamp01(CITY_DAY.haze + (T.haze - CITY_DAY.haze) * k);
            CITY_DAY.fogCol.lerp(T.fogCol, k);
            CITY_DAY.sunCol.lerp(T.sunCol, k);
            CITY_DAY.kind = cityWeatherKindName();
            if (CITY_DAY.kind !== CITY_WX.kind) {
              CITY_WX.kind = CITY_DAY.kind;
              console.info('[天气·城市] ' + CITY_DAY.kind + '  sun=' + CITY_DAY.sun.toFixed(2) +
                ' 雾 ' + CITY_DAY.near.toFixed(0) + '~' + CITY_DAY.far.toFixed(0) +
                ' 雨 ' + (CITY_WX.rain * 100 | 0) + '% 风 ' + (CITY_DAY.wind * 100 | 0) + '%');
            }

            // ---- 城市冬日：season=winter → 1；auto → 跟情绪轴（同自然风）；autumn/off → 0 ----
            let tW = 0;
            if (SEASON_MODE === 'winter') tW = 1;
            else if (SEASON_MODE !== 'off' && SEASON_MODE !== 'autumn') {
              tW = autoSeasonTargets().tW;
            }
            CITY_WINTER += (tW - CITY_WINTER) * (1 - Math.exp(-dt / 1.8));
            const wDay = CITY_WINTER * Math.max(0, 1 - NIGHT.t);   // 雪只在白昼；夜城保持雨夜霓虹

            // 城市雨：重低音/暗音色时下雨（原 LIVE_TONE auto 保留）；四象限给下限；?cityrain= 最高优先
            const auto = (audioLive() && TONE.ready)
              ? Math.max(0, Math.min(1,
                  (LIVE_TONE.weight - 0.5) * 2.0 + (0.5 - LIVE_TONE.bright) * 1.6))
              : 0;
            const tgt = CITY_RAIN_FORCE >= 0 ? CITY_RAIN_FORCE
              : (CITY_WX_FORCE === 'auto' ? Math.max(auto, T.rain) : T.rain);   // 强制天气时不让音频 auto 雨盖过
            CITY_WX.rain += (tgt - CITY_WX.rain) * (1 - Math.exp(-dt * 1.2));
            CITY_DAY.rain = CITY_WX.rain;
            // 城市白昼雾霾：慢变量（τ 2.2s 与自然风旱化同一节奏）；只驱动粒子，不接触植物材质
            CITY_HAZE.k = clamp01(CITY_HAZE.k + (CITY_DAY.haze - CITY_HAZE.k) * (1 - Math.exp(-dt / 2.2)));
            const cityHazeDay = clamp01(CITY_HAZE.k * (1 - 0.35 * clamp01(CITY_WX.rain)) * Math.max(0, 1 - NIGHT.t));
            CITY_HAZE.day = cityHazeDay;
            buildCityHaze();
            updateCityHaze(dt, cityHazeDay);
            const cityRainVis = CITY_WX.rain * (1 - wDay);   // 白昼冬季：雨转雪
            updateRain(dt, cityRainVis * 0.85, 0.35 + 0.25 * CITY_WX.rain + CITY_DAY.wind * 0.30);
            if (rain) {
              if (NIGHT.t > 0.05) {            // 雨夜：雨丝染一点霓虹
                const hs = neonHSFor(0, NIGHT.time);
                rain.material.color.setHSL(hs[0], Math.min(0.85, hs[1]), 0.72);
              } else {
                rain.material.color.setHex(0xC8DCEA);
              }
            }
            // 风：街树摆动（VEG_U 与自然风共用；以前只在自然风分支更新 → 白昼城市树不摆）
            VEG_U.time.value += dt;
            VEG_U.wind.value = 0.20 + CITY_DAY.wind * VEG_WIND_K;
            // 城市白天也会打雷（updateLightning 已放宽到 city）
            updateLightning(dt, cityRainVis);
            // 雨天积水（与自然风共用同一片水洼网格）
            buildPuddles();
            if (puddles) {
              puddles.visible = cityRainVis > 0.02;
              if (puddles.material) puddles.material.opacity = cityRainVis * 0.70;
            }
            // ---- 白昼城市覆雪：只在白昼（夜城霓虹保持原样）----
            SEASON.time += dt;                       // 飘雪相位用
            CITY_SNOW_U.value = wDay;
            buildSnow();
            updateSnow(dt, wDay * (0.45 + 0.55 * CITY_WX.rain), CITY_DAY.wind);
            buildCitySnowGround();
            if (citySnowGround) {
              const op = Math.min(1, wDay);
              citySnowGround.visible = op > 0.01;
              citySnowGround.material.opacity = op * WINTER_GROUND;
            }
            // 城市行道树/公园树冠雪白（与自然风同一颜色逻辑；雪停时 copy 回 __vegTint）
            const snowTint = Math.min(WINTER_VEG, wDay * WINTER_VEG);
            for (let vi = 0; vi < VEG_TINT_MATS.length; vi++) {
              const mm = VEG_TINT_MATS[vi];
              if (!mm || !mm.color || !mm.__vegTint) continue;
              mm.color.copy(mm.__vegTint);
              if (snowTint > 0.002) mm.color.lerp(SNOW_WHITE, snowTint);
            }
          } else {
            updateRain(dt, 0, 0);
          }
          restoreVegTint();
          return;
        }
        if (rain) rain.material.color.setHex(0xC8DCEA);   // 回到自然风：雨丝恢复原色
        buildRain();
        buildPuddles();

        // 基调未定时回到晴
        const T = TONE.ready ? natureWeatherTarget() : defaultWeatherTarget();
        const k = 1 - Math.exp(-dt / 1.6);      // 平滑过渡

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

        // 季节轴：u < 0 偏秋，u > 0 偏冬
        SEASON.time += dt;
        let tA = 0, tW = 0;
        if (SEASON_MODE === 'autumn') { tA = 1; }
        else if (SEASON_MODE === 'winter') { tW = 1; }
        else if (SEASON_MODE !== 'off') {
          const st = autoSeasonTargets();
          tA = st.tA; tW = st.tW;
        }
        const kS = 1 - Math.exp(-dt / 1.8);
        SEASON.autumn += (tA - SEASON.autumn) * kS;
        SEASON.winter += (tW - SEASON.winter) * kS;

        buildSnow();
        // 冬季降水：雨转雪。飘雪量 = 季节强度 ×（常雪 0.45 + 雨势 0.55）
        updateSnow(dt, wxClamp(SEASON.winter * (0.45 + 0.55 * WX.rain)), WX.wind);

        // 雪地贴图渐入
        if (snowGround) {
          const op = Math.min(1, SEASON.winter);
          snowGround.visible = op > 0.01;
          snowGround.material.opacity = op * WINTER_GROUND;
        }

        // 植被颜色统一由 updateBiome 写入，避免雪白和旱黄互相覆盖

        // 雨越大地面越湿（冬季降水是雪，不再把地面打湿）
        WX.wet += (WX.rain * (1 - SEASON.winter) - WX.wet) * (1 - Math.exp(-dt / 2.2));
        const gm = ensureGrassMat();
        if (gm) {
          if (gm.roughness !== undefined) gm.roughness = 1 - 0.62 * WX.wet;
          if (gm.metalness !== undefined) gm.metalness = 0.0;
          if (gm.color && gm.color.setRGB) {
            // 湿了变暗，下雪变亮，两者叠加
            const sw = SEASON.winter * WINTER_GRASS;
            gm.color.setRGB(
              (1 - 0.20 * WX.wet) * (1 + 0.55 * sw),
              (1 - 0.18 * WX.wet) * (1 + 0.57 * sw),
              (1 - 0.10 * WX.wet) * (1 + 0.60 * sw));
          }
        }
        if (puddles) {
          const aridP = BIOME_WX ? BIO.arid : 0;      // 沙地少积水
          puddles.visible = WX.wet > 0.02 && aridP < 0.9;
          if (puddles.material) puddles.material.opacity = WX.wet * 0.78 * (1 - 0.6 * aridP);
        }

        updateRain(dt, WX.rain * (1 - SEASON.winter), WX.wind);
        updateLightning(dt, WX.rain);

        // 植被摆动：平时轻，暴雨时明显
        VEG_U.time.value += dt;
        VEG_U.wind.value = 0.20 + WX.wind * VEG_WIND_K;
        updateGodRays(dt);
        updateBiome(dt);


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

      // 生态：草地与沙漠混合，花和仙人掌随基调生长
      const BIO = { arid: 0, bloom: 0 };

      function biomeTargets() {
        const b = TONE.bright, t = TONE.tonal, w = TONE.weight;
        const arid = Math.max(0, Math.min(1, 0.65 * w + 0.45 * (1 - b) - 0.30));
        const cheer = cheerK();                       // 0~1，欢快 / 激烈 / 快
        const bloom = Math.max(0, Math.min(1, 0.60 * b + 0.55 * t - 0.22)) * (1 + CHEER_BLOOM * cheer);
        return { arid, bloom };
      }

      /* ====================================================================== */
      /* 生机年轮：把「此刻多响」变成「听过多久、积累了多少」                    */
      /* ====================================================================== */
      // 只有真实音频（麦克风 / 音频文件）才累积；每帧的响度是水流，growth 是越积越满的水池：
      //   · 有声：每帧 +drive/寿命，检出的每个 onset（拍点）再额外浇一点；稳定中强音乐约 35~45 秒长满。
      //   · 停音/暂停：先保持 1.5 秒，再以 40 秒时间常数极慢地回落；不会一静音就全退回去。
      //   · 换曲、重新开头、开启麦克风：回到种子（0），重新走一遍生长。
      // 各层的时间尺度不同：花/草先响应（秒级，随实时能量与行波开合），树跟着年轮慢慢长（累积+波），
      // 动物按 growth 分阶段出生并从小长到大（更慢），步态再用瞬时节拍与能量加速。
      const LIFE = {
        growth: 0,      // 累积生机 0..1（跨小节保留的「年轮」）
        energy: 0,      // 当前真实音乐的平滑能量 0..1（快起慢落）
        drive: 0,       // 本帧累积速率系数（调试显示）
        pulse: 0,       // 节拍脉冲：onset 时抬起，约 0.23 秒回落
        waves: [],      // 自中央花环向外扩散的生长波 { r, k, age }
        events: 0,      // 已检出的拍点数
        quietT: 0,      // 无声持续秒数
        logTier: 0,     // 已播报的 25% 档位
      };
      const LIFE_FULL_SEC = 46;    // 稳定中强音乐下，加上拍点浇水约 35 秒长满；中等能量约 45 秒
      const LIFE_FADE_SEC = 40;    // 停音后缓慢回落的时间常数（秒）
      const LIFE_HOLD_SEC = 1.5;   // 短暂休止/换气不回落
      let _lifeOnset = 0;

      function resetLife(why) {
        LIFE.growth = 0; LIFE.energy = 0; LIFE.drive = 0; LIFE.pulse = 0;
        LIFE.waves.length = 0; LIFE.events = 0; LIFE.quietT = 0; LIFE.logTier = 0;
        _lifeOnset = TEMPO.onsetSeq;
        if (why) console.info('[年轮] 回到种子，重新生长（' + why + '）');
      }

      function updateLife(dt) {
        // 文件暂停 / 播完 / 关掉麦克风后 audioLive() 仍可能短暂为真；这里以「真的在出声」为准
        const liveSrc = (srcMode === 'mic') || (srcMode === 'file' && fileRun);
        const level = Math.max(FEAT.loud || 0, AVG.loud || 0);
        const on = liveSrc && level > 0.045;
        const eRaw = on ? clamp01((AVG.loud - 0.10) / 0.55) : 0;
        LIFE.energy += (eRaw - LIFE.energy) * (1 - Math.exp(-dt / (eRaw > LIFE.energy ? 0.22 : 0.75)));

        // 新检出的拍点：给年轮浇水、抬起脉冲、从中央花环发出一道向外传播的生长波
        let onset = false;
        if (TEMPO.onsetSeq !== _lifeOnset) {
          const many = TEMPO.onsetSeq - _lifeOnset;
          _lifeOnset = TEMPO.onsetSeq;
          if (on && many > 0) onset = true;
        }
        if (on) {
          LIFE.quietT = 0;
          LIFE.drive = 0.26 + 0.58 * LIFE.energy + 0.16 * Math.min(1, TEMPO.conf / 0.35);
          LIFE.growth = Math.min(1, LIFE.growth + dt * LIFE.drive / LIFE_FULL_SEC);
          if (onset) {
            LIFE.pulse = Math.min(1, LIFE.pulse + 0.60 + 0.28 * LIFE.energy);
            LIFE.events++;
            LIFE.growth = Math.min(1, LIFE.growth + 0.0020 + 0.0025 * LIFE.energy);
            if (LIFE.waves.length >= 14) LIFE.waves.shift();
            LIFE.waves.push({ r: 2.35, k: Math.min(1, 0.55 + 0.35 * LIFE.energy + 0.20 * TEMPO.conf), age: 0 });
          }
        } else {
          LIFE.quietT += dt;
          LIFE.drive += (0 - LIFE.drive) * (1 - Math.exp(-dt / 0.5));
          if (LIFE.quietT > LIFE_HOLD_SEC) {
            LIFE.growth += (0 - LIFE.growth) * (1 - Math.exp(-dt / LIFE_FADE_SEC));
          }
        }
        if (LIFE_FORCE >= 0) LIFE.growth = Math.min(1, LIFE_FORCE);   // 仅调试/截图：锁定累计档位
        if (LIFE.growth < 0.0005 && LIFE.quietT > LIFE_HOLD_SEC) LIFE.growth = 0;

        // 脉冲回落（快起慢落：时间常数约 0.23 秒）
        LIFE.pulse += (0 - LIFE.pulse) * (1 - Math.exp(-dt / 0.23));

        // 生长波推进：波前自花环向外，越快越响的曲子走得略快；无声后自然消散
        const wspeed = 6.2 + 3.4 * LIFE.energy;
        for (let i = LIFE.waves.length - 1; i >= 0; i--) {
          const w = LIFE.waves[i];
          w.r += dt * wspeed;
          w.age += dt;
          w.k *= Math.exp(-dt / 2.6);
          if (w.r > GRASS_FAR + 8 || w.k < 0.025) LIFE.waves.splice(i, 1);
        }

        const tier = Math.min(4, Math.floor(LIFE.growth * 4));
        if (tier > LIFE.logTier) {
          LIFE.logTier = tier;
          console.info('[年轮] 生机 ' + (tier * 25) + '% · 拍点 ' + LIFE.events + ' 次');
        } else if (tier < LIFE.logTier) LIFE.logTier = tier;
      }

      // 调试：__life() 返回年轮状态；?growth=0.6 可直接预览累计档位
      globalThis.__life = () => {
        const awake = ANIMALS.filter(a => a.on);
        return {
          growth: +LIFE.growth.toFixed(4), energy: +LIFE.energy.toFixed(3), pulse: +LIFE.pulse.toFixed(3),
          drive: +LIFE.drive.toFixed(3), events: LIFE.events, waves: LIFE.waves.length,
          animals: awake.length,
          gallop: awake.filter(a => a.gk > 0.5).length,
          walking: awake.filter(a => a.gk <= 0.5 && a.wk > 0.3).length,
          awake: awake.map(a => a.grow[0] + a.thr.toFixed(2) + ':' + a.cur.toFixed(2) + ':' + a.gk.toFixed(2)).join(' '),
          trees: +audioTreeAmt.toFixed(3), tune: +(typeof LIFE_FORCE === 'number' ? LIFE_FORCE : -1),
        };
      };

      // 地面生态贴图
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

      // 散生对象：花和仙人掌
      const SCATTERS = [];
      // 音频驱动树：grow:'audio'，不走 bloom；吃 LIFE.growth 的累计年轮（不再由瞬时响度直接开关），
      // 阈值沿半径排开，所以年轮每长一点，新树就从中央花环外缘往外一轮轮抽出来。
      const AUDIO_TREE_MODELS = ['tree_default', 'tree_oak', 'tree_tall', 'tree_fat', 'tree_thin',
        'tree_detailed', 'tree_blocks', 'tree_cone', 'tree_simple', 'tree_oak_fall', 'tree_tall_fall'];
      let audioTreeAmt = 0;   // 树的平滑生长量（慢跟随年轮，τ≈1.3s，比花慢）
      let flowT = 0;          // 全场流动相位（真实音乐的能量与拍点加速；长满后仍持续推进）

      function buildScatter(loader, cfg) {
        const d = {
          cfg: cfg, meshes: [],
          pos: [], quat: [], scl: [], thr: [],
          // 旱化时调整簇用
          cx: [], cz: [], ox: [], oz: [],
          cluster: 1, y: cfg.y,
          // bloom 跟花期，arid 跟沙化
          grow: cfg.grow || 'bloom',
        };
        const YAXIS = new THREE.Vector3(0, 1, 0);
        const cluster = Math.max(1, cfg.cluster | 0);      // 每簇株数
        const total = cfg.n * cluster;
        // 先在环带上选花丛中心；外部也可传 centers，让草和花共用同一批位置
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
            if (cfg.avoid) {
              // 避开村庄：换角度再试（确定性）
              for (let tr = 1; tr <= 7 && cfg.avoid(cx, cz); tr++) {
                const a2 = a + tr * 0.8976;
                const r2 = cfg.minR + Math.sqrt((h1(c * 2.71 + cfg.seed) + tr * 0.137) % 1) * (cfg.maxR - cfg.minR);
                cx = Math.cos(a2) * r2; cz = Math.sin(a2) * r2;
              }
            }
          }
          for (let k = 0; k < cluster; k++) {
            const s0 = cfg.scale[0] + h1(idx * 7.7 + cfg.seed) * (cfg.scale[1] - cfg.scale[0]);
            // 簇内偏移按尺度放大，远处才像一丛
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
        // 生长波：阈值沿半径重排（中心先长、外圈后长），音频驱动的树从中心向外流动
        if (cfg.wave === 'radial') {
          const span = Math.max(0.001, cfg.maxR - cfg.minR);
          for (let i = 0; i < d.thr.length; i++) {
            const rr = Math.sqrt(d.pos[i].x * d.pos[i].x + d.pos[i].z * d.pos[i].z);
            const rn = Math.max(0, Math.min(1, (rr - cfg.minR) / span));
            d.thr[i] = Math.min(1, rn * 0.78 + d.thr[i] * 0.22);
          }
        } else if (cfg.wave === 'radialAbs') {
          // 全局向外的花浪：离中央花环越近越早开。花和草用同一个绝对半径标尺，
          // 所以 accumulate 的 bloomAmt 每涨一点，花线就从画布外一圈圈推远。
          const r0 = 2.4, r1 = (cfg.waveR1 || 64);
          for (let i = 0; i < d.thr.length; i++) {
            const rr = Math.sqrt(d.pos[i].x * d.pos[i].x + d.pos[i].z * d.pos[i].z);
            const rn = Math.max(0, Math.min(1, (rr - r0) / (r1 - r0)));
            d.thr[i] = Math.min(1, rn * 0.80 + d.thr[i] * 0.20);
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
            // 仙人掌和树冠材质同名，用标记区分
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
      // 旱化间苗：instanceModel 建的树和草实例，按阈值隐藏
      const ARID_SHED = [];
      // 静态野花（NATURE_VEG 里 flower_* 的实例）：冬季藏花、秋季收 40%，和动态花期同一梯度
      const FLOWER_GATE = [];
      let flowerShowLast = -1;
      let flowerGateLast = -1;   // 已套用季相缩放的闸门数：异步晚到的花（画布花环）也要立刻按当前季相落位
      // 非实例化的公园松树
      const PINE_OBJS = [];
      // 针叶树旱化：arid × dryveg 线性增加，超过阈值直接全清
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
        // 公园松树直接按阈值隐藏
        for (let pi = 0; pi < PINE_OBJS.length; pi++) {
          const po = PINE_OBJS[pi];
          const vert = po.obj;
          if (!vert) continue;
          const wantVis = po.thr >= pineCut;
          if (vert.visible !== wantVis) vert.visible = wantVis;
        }
      }

      function updateScatter(d, amount, arid, flowT) {
        if (!d.meshes.length) return;
        const on = amount > 0.02;
        for (const im of d.meshes) im.visible = on;
        if (!on) { d.lastAmt = 0; return; }
        const ar = arid || 0;
        // 无音乐时只留 32% 的环境微风摆；真实音乐的能量 + 脉冲才把流动放大
        const flow = ((d.cfg && d.cfg.flow) || 0) * (0.32 + 0.68 * LIFE.energy);
        const isTree = d.grow === 'audio';
        const flowK = isTree ? flow * 0.5 : flow;       // 整树被 flow 收缩的幅度减半，别像在呼吸
        const waveable = isTree || d.grow === 'bloom';
        const waveAmp = isTree ? 0.05 : (/^flower/.test((d.cfg && d.cfg.model) || '') ? 0.20 : 0.075);
        const waves = LIFE.waves;
        // 生长量或旱化程度几乎没变时跳过矩阵更新（有 flow 时每帧仍推进）
        if (d.lastAmt !== undefined &&
            Math.abs(amount - d.lastAmt) < 0.0025 &&
            Math.abs((d.lastArid || 0) - ar) < 0.004 &&
            (!flowK || Math.abs((d.lastFlow || 0) - flowT) < 0.025)) return;
        d.lastAmt = amount;
        d.lastArid = ar;
        d.lastFlow = flowT;
        const nClu = d.cluster || 1;
        // 旱化时每簇留下的株数变少，间距摊开
        const keepClu = Math.max(1, Math.round(nClu * (1 - 0.55 * ar)));
        const spreadMul = 1 + 0.9 * ar;
        for (let i = 0; i < d.pos.length; i++) {
          const thr = d.thr[i] * 0.72;
          let g = (amount - thr) / 0.30;
          g = g < 0 ? 0 : (g > 1 ? 1 : g);
          if (nClu > 1 && (i % nClu) >= keepClu) g = 0; // 簇内被旱化剔除的成员
          if (flowK && g > 0) {
            // 全场流动：两道交叉行波按位置轻轻推拉已长成的花草/树 —— 后期长满后仍在动
            const wv = Math.sin(d.pos[i].x * .52 + d.pos[i].z * .33 - flowT) * .62
                     + Math.sin(d.pos[i].x * .21 - d.pos[i].z * .37 + flowT * .63 + d.thr[i] * 2.0) * .38;
            g *= 1 - flowK * (.5 + .5 * wv);
          }
          if (waveable && g > 0 && waves.length) {
            // 拍点生长波：从中央花环向外扩散的窄脉冲，扫过的花先开大一点再合回，树则慢慢挺一下。
            // 叶子宽的用更宽的波，草木用窄波；越远越淡。
            const rr = Math.sqrt(d.pos[i].x * d.pos[i].x + d.pos[i].z * d.pos[i].z);
            const sig = isTree ? 2.3 : 1.25;
            let ws = 0;
            for (let wi = 0; wi < waves.length; wi++) {
              const w = waves[wi];
              const dd = rr - w.r;
              if (dd < -sig * 2.5 || dd > sig * 2.5) continue;
              ws += w.k * Math.exp(-(dd * dd) / (2 * sig * sig));
            }
            if (ws > 0.001) g *= 1 + waveAmp * Math.min(1.4, ws / (1 + rr * 0.018));
          }
          const gMax = isTree ? 1.18 : 1.35;
          if (g > gMax) g = gMax;   // 波峰只做短暂舒展，树更克制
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
        // 花：三种颜色各 42 株（原来各 80 株 —— 减密，让花海是点缀而不是花毯）。
        // wave:'radialAbs'：阈值按绝对半径排，累积花期上升时从中央画布向外一圈圈开。
        const ABS_WAVE_R1 = GRASS_FAR + 6;
        buildScatter(loader, { model: 'flower_redA', n: 42, seed: 1.7, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom', flow: .40, wave: 'radialAbs', waveR1: ABS_WAVE_R1 });
        buildScatter(loader, { model: 'flower_yellowA', n: 42, seed: 3.1, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom', flow: .40, wave: 'radialAbs', waveR1: ABS_WAVE_R1 });
        buildScatter(loader, { model: 'flower_purpleA', n: 42, seed: 5.3, minR: 3.6, maxR: 16.0, y: 0.020, scale: [0.85, 1.55], parent: grassGroup, grow: 'bloom', flow: .40, wave: 'radialAbs', waveR1: ABS_WAVE_R1 });
        // 仙人掌随沙化渐生，数量给足，并补一组远景
        buildScatter(loader, { model: 'cactus_short', n: 70, seed: 2.3, minR: 4.5, maxR: 22.0, y: 0.015, scale: [0.825, 1.425], parent: grassGroup, grow: 'arid' });
        buildScatter(loader, { model: 'cactus_tall', n: 40, seed: 6.1, minR: 5.0, maxR: 22.0, y: 0.015, scale: [0.825, 1.35], parent: grassGroup, grow: 'arid' });
        buildScatter(loader, { model: 'cactus_short', n: 26, seed: 8.9, minR: 22.0, maxR: 48.0, y: 0.015, scale: [2.25, 3.60], parent: grassGroup, grow: 'arid' });

        // 远景草和花共用同一批丛中心，花才会混在草里
        const FAR_BANDS = [
          { minR: 18.0, maxR: 34.0, nC: 7, groveR: 5.0, seed: 11.0,
            grass: 'grass_leafs', gn: 44, gScale: [1.40, 2.40], gCluster: 3,
            fScale: [1.60, 2.60], fn: 9 },
          { minR: 34.0, maxR: 62.0, nC: 8, groveR: 7.0, seed: 15.0,
            grass: 'grass_large', gn: 40, gScale: [2.00, 3.40], gCluster: 3,
            fScale: [2.20, 3.40], fn: 7 },
          { minR: 62.0, maxR: Math.max(70, GRASS_FAR + 6), nC: 7, groveR: 9.0, seed: 19.0,
            grass: 'grass_large', gn: 32, gScale: [3.00, 4.60], gCluster: 3,
            fScale: [3.20, 4.80], fn: 5 },
        ];
        for (let bi = 0; bi < FAR_BANDS.length; bi++) {
          const B = FAR_BANDS[bi];
          // 丛中心
          const cs = [];
          for (let g = 0; g < B.nC; g++) {
            const ga = h1(g * 3.7 + B.seed) * Math.PI * 2;
            const gr = B.minR + Math.sqrt(h1(g * 5.9 + B.seed)) * (B.maxR - B.minR);
            cs.push([Math.cos(ga) * gr, Math.sin(ga) * gr]);
          }
          // 每个中心先铺草
          buildScatter(loader, {
            model: B.grass, n: B.gn, seed: B.seed + 0.5,
            minR: B.minR, maxR: B.maxR, centers: cs, groveR: B.groveR,
            y: 0.014, scale: B.gScale, cluster: B.gCluster, spread: 1.15,
            parent: grassGroup, grow: 'bloom', flow: .24, wave: 'radialAbs', waveR1: ABS_WAVE_R1,
          });
          // 再混入少量花
          const MODELS = (bi === 0)
            ? ['flower_redA', 'flower_yellowA', 'flower_purpleA']
            : ['flower_redB', 'flower_purpleB', 'flower_yellowB'];
          for (let ci = 0; ci < MODELS.length; ci++) {
            buildScatter(loader, {
              model: MODELS[ci], n: B.fn, seed: B.seed + 3.3 + ci * 1.7,
              minR: B.minR, maxR: B.maxR, centers: cs, groveR: B.groveR * 0.8,
              y: 0.020, scale: B.fScale, cluster: 2, spread: 0.85,
              parent: grassGroup, grow: 'bloom', flow: .36, wave: 'radialAbs', waveR1: ABS_WAVE_R1,
            });
          }
        }
        // 全场随机散布的音频树（约 99 棵）：不挂 bloom，由响度单独驱动
        for (let ai = 0; ai < AUDIO_TREE_MODELS.length; ai++) {
          buildScatter(loader, {
            model: AUDIO_TREE_MODELS[ai], n: 9, seed: 37.1 + ai * 2.77,
            minR: 2.6, maxR: 44.0, y: 0.012, scale: [0.9, 1.7],
            parent: grassGroup, grow: 'audio', avoid: inVillageZone, wave: 'radial', flow: .24,
          });
        }
        buildFauna();
        buildAnimals();
        console.info('[生态] 近景花 240 株 + 远景 3 圈草花同丛 + 仙人掌 136 株 + 音频树 ' + (AUDIO_TREE_MODELS.length * 9) + ' 棵');
      }

      /* 小生物（纯几何/Points，不需要外部模型）：蝴蝶随花期、萤火虫随暗场 */
      const FAUNA = { built: false, t: 0, waveT: 0, bfly: [], fireData: [], fireAmt: 0 };
      const BFLY_MAX = 36;
      const FIREFLY_N = 56;
      const _faP = new THREE.Vector3();
      const _faS = new THREE.Vector3();
      const _faQ = new THREE.Quaternion();
      const _faQ2 = new THREE.Quaternion();
      const _faM = new THREE.Matrix4();
      const _faZero = new THREE.Matrix4().makeScale(0, 0, 0);
      const _faY = new THREE.Vector3(0, 1, 0);
      const _faZ = new THREE.Vector3(0, 0, 1);

      // 蝴蝶的天气/季节色盘：每个色位固定，只做同色位的环境混色
      const BFLY_PAL = {
        clear:  [0xff9a3c, 0xffd24a, 0xfff1c9, 0xf27ab0, 0x9ad0ff].map(function (h) { return new THREE.Color(h); }),
        wet:    [0x5fd4ff, 0x8fe8e2, 0xf2fbff, 0x9a9cff, 0x5fc2ff].map(function (h) { return new THREE.Color(h); }),
        mist:   [0xd4dee0, 0xeaf1ef, 0xfff8ef, 0xd8c8e2, 0xb9d1df].map(function (h) { return new THREE.Color(h); }),
        autumn: [0xe19747, 0xf0c66b, 0xfff3d4, 0xcc6a4e, 0xa3b274].map(function (h) { return new THREE.Color(h); }),
        winter: [0xdcecff, 0xffffff, 0xf5faff, 0xcbdaf4, 0xbcd7f2].map(function (h) { return new THREE.Color(h); }),
        arid:   [0xe8b35b, 0xf2d58c, 0xfff1c9, 0xd99a72, 0xb5caa6].map(function (h) { return new THREE.Color(h); }),
      };
      const BFLY_WX = { sunN: 1, wetK: 0, mistK: 0, windK: 0, autumnK: 0, winterK: 0, aridK: 0, vis: 1 };
      const bflySstep = (a, b, x) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
      const _bfCol = new THREE.Color();
      function bflyWeatherColor(slot, out) {
        const w = BFLY_WX, P = BFLY_PAL;
        out.copy(P.clear[slot]);
        out.lerp(P.autumn[slot], clamp01(w.autumnK));
        out.lerp(P.winter[slot], clamp01(w.winterK));
        out.lerp(P.wet[slot], clamp01(w.wetK * (1 - .6 * w.winterK)));
        out.lerp(P.mist[slot], clamp01(w.mistK * (1 - .5 * w.wetK)));
        out.lerp(P.arid[slot], clamp01(w.aridK * (1 - .6 * w.winterK)));
        if (w.windK > 0) out.offsetHSL(0, .05 * w.windK, 0);
        out.multiplyScalar(.82 + .18 * clamp01(w.vis));
        return out;
      }

      function buildFauna() {
        if (FAUNA.built) return;
        FAUNA.built = true;
        if (!FAUNA_ON) return;

        // ---------- 蝴蝶：1 个 InstancedMesh（右翅几何 + 身体烘焙成同一几何；每只 2 实例：右 / 镜像左） ----------
        const wpos = [0, 0, 0, 0.075, 0.055, 0, 0.095, 0.005, 0, 0.070, -0.052, 0];
        const widx = [0, 1, 2, 0, 2, 3];
        const bodyGeo = new THREE.BoxGeometry(0.014, 0.016, 0.085);
        const bp = bodyGeo.attributes.position.array;
        const bidx = bodyGeo.index.array;
        const nw = 4, nb = bodyGeo.attributes.position.count;
        const bpos = new Float32Array((nw + nb) * 3);
        bpos.set(wpos, 0);
        for (let i = 0; i < bp.length; i++) bpos[nw * 3 + i] = bp[i];
        const bcol = new Float32Array((nw + nb) * 3);
        for (let i = 0; i < nw; i++) { bcol[i * 3] = 1; bcol[i * 3 + 1] = 1; bcol[i * 3 + 2] = 1; }
        for (let i = 0; i < nb; i++) {
          const o = (nw + i) * 3;
          bcol[o] = 0.22; bcol[o + 1] = 0.16; bcol[o + 2] = 0.10;
        }
        const bidxAll = [];
        for (let i = 0; i < widx.length; i++) bidxAll.push(widx[i]);
        for (let i = 0; i < bidx.length; i++) bidxAll.push(bidx[i] + nw);
        const bflyGeo = new THREE.BufferGeometry();
        bflyGeo.setAttribute('position', new THREE.BufferAttribute(bpos, 3));
        bflyGeo.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
        bflyGeo.setIndex(bidxAll);
        bodyGeo.dispose();
        const bflyMat = new THREE.MeshBasicMaterial({
          vertexColors: true, side: THREE.DoubleSide, fog: true,
        });
        const bflyInst = new THREE.InstancedMesh(bflyGeo, bflyMat, BFLY_MAX * 2);
        bflyInst.castShadow = false;
        bflyInst.receiveShadow = false;
        bflyInst.frustumCulled = false;
        bflyInst.visible = false;
        grassGroup.add(bflyInst);

        const _col = new THREE.Color();
        for (let i = 0; i < BFLY_MAX; i++) {
          const a = h1(i * 1.7 + 0.3) * Math.PI * 2;
          const r = 3.5 + Math.sqrt(h1(i * 2.9 + 0.7)) * 17.0;
          const b = {
            hx: Math.cos(a) * r, hz: Math.sin(a) * r,
            y0: 0.42 + h1(i * 3.3 + 0.1) * 0.9,
            ax: 0.7 + h1(i * 4.1 + 0.5) * 1.3, az: 0.7 + h1(i * 5.3 + 0.9) * 1.3,
            w1: 0.35 + h1(i * 6.1 + 0.2) * 0.35, w2: 0.5 + h1(i * 7.3 + 0.6) * 0.45,
            w3: 0.8 + h1(i * 8.7 + 0.4) * 0.5,
            p1: h1(i * 9.1 + 0.2) * Math.PI * 2, p2: h1(i * 10.3 + 0.8) * Math.PI * 2,
            p3: h1(i * 11.7 + 0.5) * Math.PI * 2,
            thr: h1(i * 12.9 + 0.3) * 0.85,        // 花期阈值：花越旺，出现的蝴蝶越多
            flap: 8.5 + h1(i * 13.7 + 0.6) * 4.5,   // 扇翅速度
            sc: 0.9 + h1(i * 14.3 + 0.2) * 0.7,
            x: 0, z: 0, hide: true, vis: 0,
          };
          FAUNA.bfly.push(b);
          _col.copy(BFLY_PAL.clear[i % BFLY_PAL.clear.length]);
          bflyInst.setColorAt(i * 2, _col);
          bflyInst.setColorAt(i * 2 + 1, _col);
        }
        bflyInst.instanceColor.needsUpdate = true;
        // 初始全部缩到 0：避免未激活的实例以单位矩阵堆在原点
        for (let i = 0; i < BFLY_MAX * 2; i++) bflyInst.setMatrixAt(i, _faZero);
        bflyInst.instanceMatrix.needsUpdate = true;
        FAUNA.bflyInst = bflyInst;

        // ---------- 萤火虫：1 个加性 Points ----------
        const fpos = new Float32Array(FIREFLY_N * 3);
        const fcol = new Float32Array(FIREFLY_N * 3);
        for (let i = 0; i < FIREFLY_N; i++) {
          const a = h1(i * 1.3 + 0.7) * Math.PI * 2;
          const r = 2.5 + Math.sqrt(h1(i * 2.1 + 0.3)) * 20.0;
          const f = {
            hx: Math.cos(a) * r, hy: 0.35 + h1(i * 3.7 + 0.5) * 1.8, hz: Math.sin(a) * r,
            ax: 0.5 + h1(i * 4.3) * 0.9, ay: 0.15 + h1(i * 5.1) * 0.35, az: 0.5 + h1(i * 6.7) * 0.9,
            w: 0.3 + h1(i * 7.9) * 0.4,
            p: h1(i * 8.3) * Math.PI * 2,
            blink: 1.2 + h1(i * 9.7) * 2.2,
          };
          FAUNA.fireData.push(f);
          fpos[i * 3] = f.hx; fpos[i * 3 + 1] = f.hy; fpos[i * 3 + 2] = f.hz;
        }
        const fgeo = new THREE.BufferGeometry();
        fgeo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
        fgeo.setAttribute('color', new THREE.BufferAttribute(fcol, 3));
        const fmat = new THREE.PointsMaterial({
          map: makeGlowTexture(),
          size: 0.16,
          sizeAttenuation: true,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          vertexColors: true,
          opacity: 0,
        });
        const fp = new THREE.Points(fgeo, fmat);
        fp.frustumCulled = false;
        fp.visible = false;
        fp.renderOrder = 4;
        grassGroup.add(fp);
        FAUNA.fire = fp;
      }

      function updateFauna(dt, bloomAmt) {
        if (!FAUNA_ON || !FAUNA.built) return;
        FAUNA.t += dt;
        const t = FAUNA.t;
        const winterK = Math.max(0, 1 - SEASON.winter);
        // 音乐行波虫群：共享相位。无音乐 .18 慢摆；能量让波幅/波速上来，拍点再推一把
        FAUNA.waveT += dt * (0.18 + 0.55 * LIFE.energy + 0.45 * LIFE.energy * LIFE.pulse);
        const waveT = FAUNA.waveT;
        const wE = LIFE.energy, wBeat = LIFE.pulse;
        const wAmp = .45 + .85 * wE + .40 * wBeat;
        // 蝴蝶/萤火虫的天气门：雨天与大风里收起
        const fRain = Math.max(0, Math.min(1, WX.rain || 0));
        const fWind = Math.max(0, Math.min(1, WX.wind || 0));
        const faRainK = clamp01((fRain - .18) / .30);
        const faWindK = clamp01((fWind - .55) / .35);
        const faWeatherVis = clamp01(1 - faRainK) * clamp01(1 - .5 * faWindK);

        // 天气 / 季节 → 色盘权重（缓动，避免天气边界换色跳变）
        const fSunN = clamp01((WX.sun || 0) / .90);
        const tgtWet = bflySstep(.12, .60, clamp01(WX.wet || 0));
        const tgtMist = (1 - bflySstep(.58, .86, fSunN)) * (1 - faRainK);
        const kWx = 1 - Math.exp(-dt / .8);
        BFLY_WX.sunN += (fSunN - BFLY_WX.sunN) * kWx;
        BFLY_WX.wetK += (tgtWet - BFLY_WX.wetK) * kWx;
        BFLY_WX.mistK += (tgtMist - BFLY_WX.mistK) * kWx;
        BFLY_WX.windK += (faWindK - BFLY_WX.windK) * kWx;
        BFLY_WX.autumnK = clamp01(SEASON.autumn || 0);
        BFLY_WX.winterK = clamp01(SEASON.winter || 0);
        BFLY_WX.aridK = clamp01((BIO.arid || 0) * 1.15);
        BFLY_WX.vis = faWeatherVis;

        // ---- 蝴蝶：1 个 InstancedMesh（每只 2 实例：右翅 + 镜像左翅），更新限频 ~30Hz ----
        const bi = FAUNA.bflyInst;
        if (bi) {
          FAUNA.bflyAcc = (FAUNA.bflyAcc || 0) + dt;
          let stillVis = false;
          for (let k = 0; k < FAUNA.bfly.length; k++) if ((FAUNA.bfly[k].vis || 0) > .003) { stillVis = true; break; }
          const skipEmpty = (bloomAmt <= 0.0001 || faWeatherVis <= 0.001) && !FAUNA.bflyAny && !stillVis;
          if (FAUNA.bflyAcc >= 0.033 && !skipEmpty) {
            FAUNA.bflyAcc = 0;
            let any = false, anyCol = false;
            const wV = BFLY_WX;
            for (let i = 0; i < FAUNA.bfly.length; i++) {
              const b = FAUNA.bfly[i];
              const targetVis = (bloomAmt > b.thr && faWeatherVis > 0.001) ? 1 : 0;
              b.vis = (b.vis || 0) + (targetVis - (b.vis || 0)) * (1 - Math.exp(-dt / .28));
              if (b.vis < .006) {
                if (!b.hide) {
                  b.hide = true;
                  b.vis = 0;
                  bi.setMatrixAt(i * 2, _faZero);
                  bi.setMatrixAt(i * 2 + 1, _faZero);
                  any = true;
                }
                continue;
              }
              any = true;
              b.hide = false;
              // 3 条「花浪」：带宽呼吸 + 弧心/半径缓慢漂移 + 个体错位
              const bg = i % 3, bk = Math.floor(i / 3), bs = ((bk + .5) / 12) * 2 - 1;
              const arcW = 1.15 * (0.88 + 0.12 * Math.sin(waveT * .23 + bg * .9));
              const bsJ = bs + .04 * Math.sin(b.p1 + bg * 1.4);
              const bA0 = [0.55, 2.55, 4.55][bg] + .18 * Math.sin(waveT * .11 + bg * 1.7);
              const bA = bA0 + (bg === 1 ? -1 : 1) * waveT * .16 + bsJ * arcW;
              const bR0 = [7.8, 11.4, 15.2][bg] + (wE - .35) * .9 + .45 * Math.sin(waveT * .17 + bg * 1.3);
              const bR = bR0 + wAmp * (0.75 * Math.sin(bsJ * 2.7 - waveT * 1.65 + bg * 1.3) + 0.25 * Math.sin(bsJ * 5.0 - waveT * 2.2));
              const px = Math.cos(bA) * bR + Math.sin(t * b.w1 * 1.7 + b.p1) * 0.16;
              const pz = Math.sin(bA) * bR + Math.cos(t * b.w2 * 1.3 + b.p2) * 0.16;
              const py = 0.72 + 0.33 * Math.sin(bs * 2.2 - waveT * 1.3 + bg)
                + 0.16 * wBeat * Math.sin(bs * 4.6 - waveT * 2.4) + 0.05 * Math.sin(t * 5.1 + b.p1)
                - .22 * wV.windK + .10 * wE;
              const vx = px - b.x, vz = pz - b.z;
              if (vx * vx + vz * vz > 1e-8) b.heading = Math.atan2(vx, vz);
              b.x = px; b.z = pz;
              const hd = b.heading || 0;
              // 响度越高扇翅略快；拍点也跟着推一下；风大时略慢
              const flap = 0.22 + Math.sin(t * b.flap * (1 + 0.35 * AVG.loud + 0.18 * wBeat) * (1 - .25 * wV.windK) + b.p3) * 0.85;
              _faP.set(px, py, pz);
              _faQ.setFromAxisAngle(_faY, hd);
              _faQ2.setFromAxisAngle(_faZ, flap);
              _faQ.multiply(_faQ2);
              const vs = b.sc * b.vis;
              _faS.set(vs, vs, vs);
              _faM.compose(_faP, _faQ, _faS);
              bi.setMatrixAt(i * 2, _faM);
              _faQ.setFromAxisAngle(_faY, hd);
              _faQ2.setFromAxisAngle(_faZ, -flap);
              _faQ.multiply(_faQ2);
              _faS.set(-vs, vs, vs);            // 负 x 缩放 = 镜像左翅
              _faM.compose(_faP, _faQ, _faS);
              bi.setMatrixAt(i * 2 + 1, _faM);
              // 每只只换自己的天气色位；30Hz 重写 72 个 instanced color
              bflyWeatherColor(i % BFLY_PAL.clear.length, _bfCol);
              bi.setColorAt(i * 2, _bfCol);
              bi.setColorAt(i * 2 + 1, _bfCol);
              anyCol = true;
            }
            bi.visible = any;
            FAUNA.bflyAny = any;
            if (any) bi.instanceMatrix.needsUpdate = true;
            if (anyCol) bi.instanceColor.needsUpdate = true;
          }
        }

        // ---- 萤火虫：暗场（实时亮度过低）时出现，缓慢漂移 + 呼吸式明灭；冬季不出现 ----
        const fp = FAUNA.fire;
        const fireTgt = (audioLive() ? Math.max(0, Math.min(1, (0.55 - LIVE_TONE.bright) * 2.4)) : 0) * winterK
          * (1 - faRainK) * (1 - 0.4 * faWindK);
        FAUNA.fireAmt += (fireTgt - FAUNA.fireAmt) * (1 - Math.exp(-dt / 1.6));
        if (fp) {
          const on = FAUNA.fireAmt > 0.02;
          fp.visible = on;
          if (on) {
            fp.material.opacity = FAUNA.fireAmt * 0.9;
            // 位置/颜色 buffer 限频 ~20Hz（漂移与明灭都很慢）
            FAUNA.fireAcc = (FAUNA.fireAcc || 0) + dt;
            if (FAUNA.fireAcc >= 0.05) {
              FAUNA.fireAcc = 0;
              const pos = fp.geometry.attributes.position.array;
              const col = fp.geometry.attributes.color.array;
              const fd = FAUNA.fireData;
              for (let i = 0; i < fd.length; i++) {
                const f = fd[i];
                // 4 条「夜汛」：沿带传播的亮度波 + 同一套波浪相位
                const fg = i % 4, fk = Math.floor(i / 4), fs = ((fk + .5) / 14) * 2 - 1;
                const fA = fg * (Math.PI * 2 / 4) + 0.2 + (fg % 2 ? -1 : 1) * waveT * 0.12 + fs * 1.05;
                const fR = [7, 10, 13, 16][fg] + (0.4 + 0.7 * wE) * Math.sin(fs * 2.4 - waveT * 1.5 + fg)
                  + 0.30 * wBeat * Math.sin(fs * 4.8 - waveT * 2.3);
                pos[i * 3] = Math.cos(fA) * fR + Math.sin(t * f.w * 0.7 + f.p) * 0.12;
                pos[i * 3 + 1] = 0.60 + 0.35 * Math.sin(fs * 2 - waveT * 1.2 + fg * 2)
                  + 0.15 * wBeat * Math.sin(fs * 4.2 - waveT * 2.0);
                pos[i * 3 + 2] = Math.sin(fA) * fR + Math.cos(t * f.w * 0.8 + f.p) * 0.12;
                const fwv = 0.5 + 0.5 * Math.sin(fs * 3.2 - waveT * 2.6 + fg * 1.6);
                const fshim = 0.5 + 0.5 * Math.sin(t * f.blink + f.p * 2.1);
                const bl = (0.08 + 0.92 * Math.pow(fwv, 1.5) * (0.55 + 0.45 * fshim)) * (0.65 + 0.35 * wE);
                col[i * 3] = bl;
                col[i * 3 + 1] = bl * 0.92;
                col[i * 3 + 2] = bl * 0.45;
              }
              fp.geometry.attributes.position.needsUpdate = true;
              fp.geometry.attributes.color.needsUpdate = true;
            }
          }
        }
      }

      /* 动物：Quaternius Ultimate Animated Animals（CC0，带骨骼动画的 glTF；无贴图、纯色材质） */
      const ANIMAL_DIR = 'assets/quaternius/animals/Ultimate Animated Animals - July 2021/glTF/';
      const ANIMAL_DEFS = [
        // grow: bloom=暖季草地 / arid=旱地 / winter=雪地（决定气候资格，不再直接等于出现量）
        // stages: 各只动物随「累计生机 growth」出场的阈值；0 表示无音乐时也有幼崽在吃草。
        // temper: 精力上来后，从散步升级为 Gallop 的倾向（马/鹿/犬 > 牛羊）。
        { file: 'Deer.gltf', count: 2, grow: 'bloom', height: 1.15, seed: 1.31, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.00, 0.045], temper: 1.05 },
        { file: 'Alpaca.gltf', count: 1, grow: 'bloom', height: 1.00, seed: 3.05, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.11], temper: 0.46 },
        { file: 'Stag.gltf', count: 1, grow: 'bloom', height: 1.20, seed: 2.17, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.17], temper: 1.00 },
        { file: 'Cow.gltf', count: 1, grow: 'bloom', height: 1.05, seed: 4.4, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.24], temper: 0.54 },
        { file: 'Bull.gltf', count: 1, grow: 'bloom', height: 1.10, seed: 5.2, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.32], temper: 0.52 },
        { file: 'Donkey.gltf', count: 1, grow: 'bloom', height: 1.05, seed: 8.2, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.40], temper: 0.72 },
        { file: 'ShibaInu.gltf', count: 1, grow: 'bloom', height: 0.55, seed: 9.1, clips: ['Idle', 'Idle_2'], stages: [0.48], temper: 1.20 },
        { file: 'Horse_White.gltf', count: 1, grow: 'bloom', height: 1.20, seed: 7.3, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.57], temper: 1.22 },
        { file: 'Horse.gltf', count: 1, grow: 'bloom', height: 1.20, seed: 6.1, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.67], temper: 1.24 },
        { file: 'Fox.gltf', count: 2, grow: 'arid', height: 0.68, seed: 10.3, clips: ['Idle', 'Idle_2', 'Eating'], stages: [0.00, 0.10], temper: 1.06 },
        { file: 'Wolf.gltf', count: 1, grow: 'arid', height: 0.85, seed: 11.7, clips: ['Idle', 'Idle_2'], stages: [0.26], temper: 1.15 },
        { file: 'Husky.gltf', count: 2, grow: 'winter', height: 0.72, seed: 12.9, clips: ['Idle', 'Idle_2'], stages: [0.00, 0.10], temper: 1.25 },
      ];
      const ANIMALS = [];
      let animalsBuilt = false;
      let animalsLoadedDefs = 0;

      // ---------- 动物寻路：1.5m 粗网格 A*（避开中央花园 / 村庄 / 边界） ----------
      const ANIMAL_NAV = { ready: false, cell: 1.5, half: 30, n: 0, block: null };
      const ANIMAL_WX = { rainOn: false, rainK: 0, windK: 0, snowK: 0, stamp: 0, anchor: {} };

      function animalNavBlocked(x, z) {
        if (Math.abs(x) < 2.9 && Math.abs(z) < 2.9) return true;   // 中央花环/画中树花园
        if (x * x + z * z > 29 * 29) return true;                  // 场地边界
        if (inVillageZone(x, z)) return true;                      // 四个村庄
        return false;
      }
      function animalNavInit() {
        if (ANIMAL_NAV.ready) return;
        ANIMAL_NAV.ready = true;
        const n = Math.round(ANIMAL_NAV.half * 2 / ANIMAL_NAV.cell);
        ANIMAL_NAV.n = n;
        const block = new Uint8Array(n * n);
        for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
          const x = -ANIMAL_NAV.half + (gx + .5) * ANIMAL_NAV.cell;
          const z = -ANIMAL_NAV.half + (gy + .5) * ANIMAL_NAV.cell;
          block[gy * n + gx] = animalNavBlocked(x, z) ? 1 : 0;
        }
        ANIMAL_NAV.block = block;
      }
      function animalNavCellAt(x, z) {
        const n = ANIMAL_NAV.n, c = ANIMAL_NAV.cell, h = ANIMAL_NAV.half;
        const gx = Math.max(0, Math.min(n - 1, Math.floor((x + h) / c)));
        const gy = Math.max(0, Math.min(n - 1, Math.floor((z + h) / c)));
        return gy * n + gx;
      }
      function animalNavSnap(x, z) {
        animalNavInit();
        const n = ANIMAL_NAV.n, c = ANIMAL_NAV.cell, h = ANIMAL_NAV.half;
        const gx0 = Math.max(0, Math.min(n - 1, Math.floor((x + h) / c)));
        const gy0 = Math.max(0, Math.min(n - 1, Math.floor((z + h) / c)));
        let best = -1, bd = 1e9;
        for (let rad = 0; rad <= 6 && best < 0; rad++) {
          for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
            const gx = gx0 + dx, gy = gy0 + dy;
            if (gx < 0 || gy < 0 || gx >= n || gy >= n) continue;
            const i = gy * n + gx;
            if (ANIMAL_NAV.block[i]) continue;
            const px = -h + (gx + .5) * c, pz = -h + (gy + .5) * c;
            const dd = (px - x) * (px - x) + (pz - z) * (pz - z);
            if (dd < bd) { bd = dd; best = i; }
          }
        }
        if (best < 0) return null;
        return { i: best, x: -h + (best % n + .5) * c, z: -h + ((best / n | 0) + .5) * c };
      }
      function animalNavLineClear(ax, az, bx, bz) {
        const d = Math.hypot(bx - ax, bz - az);
        const steps = Math.max(1, Math.ceil(d / .45));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          if (animalNavBlocked(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
        }
        return true;
      }
      function animalNavFindPath(sx, sz, tx, tz) {
        animalNavInit();
        const n = ANIMAL_NAV.n, c = ANIMAL_NAV.cell, h = ANIMAL_NAV.half, block = ANIMAL_NAV.block;
        const snap = animalNavSnap(tx, tz);
        if (!snap) return null;
        const goal = snap.i;
        let start = animalNavCellAt(sx, sz);
        if (block[start]) {
          const st = animalNavSnap(sx, sz);
          if (!st) return null;
          start = st.i;
        }
        const N = n * n;
        const gs = new Float32Array(N); gs.fill(1e9);
        const fs = new Float32Array(N); fs.fill(1e9);
        const from = new Int32Array(N); from.fill(-1);
        const closed = new Uint8Array(N);
        const heap = [];
        const hval = (i) => {
          const ax = i % n, ay = (i / n) | 0, bx = goal % n, by = (goal / n) | 0;
          const dx = Math.abs(ax - bx), dy = Math.abs(ay - by);
          return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
        };
        const hpush = (i) => {
          heap.push(i); let p = heap.length - 1;
          while (p > 0) { const q = (p - 1) >> 1; if (fs[heap[q]] <= fs[heap[p]]) break; const t = heap[q]; heap[q] = heap[p]; heap[p] = t; p = q; }
        };
        const hpop = () => {
          const top = heap[0], last = heap.pop();
          if (heap.length) {
            heap[0] = last; let p = 0;
            for (;;) {
              const l = p * 2 + 1, r = l + 1; let m = p;
              if (l < heap.length && fs[heap[l]] < fs[heap[m]]) m = l;
              if (r < heap.length && fs[heap[r]] < fs[heap[m]]) m = r;
              if (m === p) break;
              const t = heap[p]; heap[p] = heap[m]; heap[m] = t; p = m;
            }
          }
          return top;
        };
        const NX = [-1, 0, 1, -1, 1, -1, 0, 1];
        const NZ = [-1, -1, -1, 0, 0, 1, 1, 1];
        gs[start] = 0; fs[start] = hval(start); hpush(start);
        let found = start === goal;
        while (heap.length) {
          const cur = hpop();
          if (closed[cur]) continue;
          closed[cur] = 1;
          if (cur === goal) { found = true; break; }
          const cx = cur % n, cy = (cur / n) | 0;
          for (let k = 0; k < 8; k++) {
            const nx = cx + NX[k], ny = cy + NZ[k];
            if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
            const ni = ny * n + nx;
            if (block[ni] || closed[ni]) continue;
            if (NX[k] !== 0 && NZ[k] !== 0) {
              if (block[cy * n + nx] || block[ny * n + cx]) continue;
            }
            const ng = gs[cur] + ((NX[k] !== 0 && NZ[k] !== 0) ? Math.SQRT2 : 1);
            if (ng < gs[ni] - 1e-6) { gs[ni] = ng; from[ni] = cur; fs[ni] = ng + hval(ni); hpush(ni); }
          }
        }
        if (!found) return null;
        const cells = [];
        let cur = goal;
        while (cur !== -1) { cells.push(cur); if (cur === start) break; cur = from[cur]; }
        if (cells[cells.length - 1] !== start) return null;
        cells.reverse();
        const pts = [];
        for (let k = 0; k < cells.length; k++) {
          const i = cells[k];
          pts.push({ x: -h + (i % n + .5) * c, z: -h + (((i / n) | 0) + .5) * c });
        }
        pts[0].x = sx; pts[0].z = sz;
        if (pts.length === 1) pts.push({ x: snap.x, z: snap.z });
        const out = [pts[0]];
        let ai = 0;
        while (ai < pts.length - 1) {
          let bi = pts.length - 1;
          while (bi > ai + 1 && !animalNavLineClear(pts[ai].x, pts[ai].z, pts[bi].x, pts[bi].z)) bi--;
          out.push(pts[bi]); ai = bi;
        }
        return out;
      }

      function animalRand(a) {
        a.rngState = (Math.imul(a.rngState, 1664525) + 1013904223) >>> 0;
        return a.rngState / 4294967296;
      }
      function animalPickWander(a) {
        for (let tries = 0; tries < 8; tries++) {
          const aa = animalRand(a) * Math.PI * 2;
          const rr = 2.2 + Math.sqrt(animalRand(a)) * 5.2;
          const tx = a.homeX + Math.cos(aa) * rr;
          const tz = a.homeZ + Math.sin(aa) * rr;
          if (animalNavBlocked(tx, tz)) continue;
          let clash = false;
          for (let j = 0; j < ANIMALS.length; j++) {
            const o = ANIMALS[j];
            if (o !== a && o.on && o.state === 'walk' && Math.hypot(o.targetX - tx, o.targetZ - tz) < 1.1) { clash = true; break; }
          }
          if (clash) continue;
          const pth = animalNavFindPath(a.x, a.z, tx, tz);
          if (!pth || pth.length < 2) continue;
          a.targetX = tx; a.targetZ = tz; a.path = pth; a.pathI = 1;
          return true;
        }
        return false;
      }
      function animalSetSeat(a) {
        let anchor = ANIMAL_WX.anchor[a.herd];
        if (!anchor) {
          let mx = 0, mz = 0, nn = 0;
          for (let i = 0; i < ANIMALS.length; i++) {
            const o = ANIMALS[i];
            if (o.on && o.herd === a.herd) { mx += o.x; mz += o.z; nn++; }
          }
          if (!nn) { mx = a.x; mz = a.z; nn = 1; }
          const sn = animalNavSnap(mx / nn, mz / nn);
          anchor = ANIMAL_WX.anchor[a.herd] = sn ? { x: sn.x, z: sn.z } : { x: mx / nn, z: mz / nn };
        }
        const idx = a.idx || 0;
        const ang = idx * 2.39996 + (a.herd === 'herb' ? .3 : 1.7);
        let rr = .55 + .24 * Math.sqrt(idx);
        let sx = anchor.x + Math.cos(ang) * rr, sz = anchor.z + Math.sin(ang) * rr;
        for (let tr = 0; tr < 5 && animalNavBlocked(sx, sz); tr++) {
          rr *= .72; sx = anchor.x + Math.cos(ang) * rr; sz = anchor.z + Math.sin(ang) * rr;
        }
        if (animalNavBlocked(sx, sz)) { sx = anchor.x; sz = anchor.z; }
        a.seatX = sx; a.seatZ = sz; a.seatStamp = ANIMAL_WX.stamp;
      }
      function animalFollowPath(a, dt, speed) {
        if (!a.path) return true;
        let remain = speed * dt;
        let tx = 0, tz = 0;
        while (remain > 0 && a.pathI < a.path.length) {
          const w = a.path[a.pathI];
          const dx = w.x - a.x, dz = w.z - a.z;
          const d = Math.hypot(dx, dz);
          if (d < 1e-5) { a.pathI++; continue; }
          tx = dx; tz = dz;
          if (d <= remain + .015) { a.x = w.x; a.z = w.z; remain -= d; a.pathI++; }
          else { a.x += dx / d * remain; a.z += dz / d * remain; remain = 0; }
        }
        if (tx !== 0 || tz !== 0) {
          const want = Math.atan2(tx, tz);
          a.heading += Math.atan2(Math.sin(want - a.heading), Math.cos(want - a.heading)) * (1 - Math.exp(-dt * 7));
        }
        if (a.pathI >= a.path.length) { a.path = null; return true; }
        return false;
      }


      // 最小版 SkeletonUtils.clone：深拷贝并重绑 SkinnedMesh 骨骼（three/addons 里没有 SkeletonUtils）
      function cloneSkinned(source) {
        const srcOf = new Map(), cloneOf = new Map();
        const clone = source.clone(true);
        (function walk(a, b) {
          srcOf.set(b, a);
          cloneOf.set(a, b);
          for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i]);
        })(source, clone);
        clone.traverse(o => {
          if (!o.isSkinnedMesh) return;
          const sm = srcOf.get(o);
          if (!sm || !sm.skeleton) return;
          o.skeleton = sm.skeleton.clone();
          o.bindMatrix.copy(sm.bindMatrix);
          o.skeleton.bones = sm.skeleton.bones.map(b => cloneOf.get(b) || b);
          o.bind(o.skeleton, o.bindMatrix);
        });
        return clone;
      }

      // 把一只动物的 N 个材质分片合并成 1 个几何体（材质色烘进顶点色），
      // 每只动物只需 1 个 SkinnedMesh（原来每只 5~8 个 draw call），是帧率优化的关键。
      function mergeAnimalParts(parts) {
        let vCount = 0, iCount = 0;
        for (const p of parts) {
          const g = p.geometry;
          vCount += g.attributes.position.count;
          iCount += g.index ? g.index.count : g.attributes.position.count;
        }
        const pos = new Float32Array(vCount * 3);
        const nor = new Float32Array(vCount * 3);
        const col = new Float32Array(vCount * 3);
        const si = new Uint16Array(vCount * 4);
        const sw = new Float32Array(vCount * 4);
        const idx = new Uint32Array(iCount);
        let vo = 0, io = 0;
        for (const p of parts) {
          const g = p.geometry;
          const mat = Array.isArray(p.material) ? p.material[0] : p.material;
          const mc = mat && mat.color ? mat.color : null;
          const n = g.attributes.position.count;
          const pa = g.attributes.position.array;
          for (let i = 0; i < n * 3; i++) pos[vo * 3 + i] = pa[i];
          if (g.attributes.normal) {
            const na = g.attributes.normal.array;
            for (let i = 0; i < n * 3; i++) nor[vo * 3 + i] = na[i];
          }
          const sa = g.attributes.skinIndex ? g.attributes.skinIndex.array : null;
          const wa = g.attributes.skinWeight ? g.attributes.skinWeight.array : null;
          /* COLOR_0 可能是归一化整数（Deer 是 Uint16 normalized，.array 里是 0~65535），
             必须用 getX/getY/getZ 拿 0~1 的归一化值，否则乘以材质色后会爆成纯白。 */
          const ca = g.attributes.color || null;
          for (let i = 0; i < n; i++) {
            const o = (vo + i) * 4;
            if (sa) {
              si[o] = sa[i * 4]; si[o + 1] = sa[i * 4 + 1];
              si[o + 2] = sa[i * 4 + 2]; si[o + 3] = sa[i * 4 + 3];
            }
            if (wa) {
              sw[o] = wa[i * 4]; sw[o + 1] = wa[i * 4 + 1];
              sw[o + 2] = wa[i * 4 + 2]; sw[o + 3] = wa[i * 4 + 3];
            }
            const k3 = (vo + i) * 3;
            let r = mc ? mc.r : 0.8, gg = mc ? mc.g : 0.8, b = mc ? mc.b : 0.8;
            if (ca) {
              r *= ca.getX(i); gg *= ca.getY(i); b *= ca.getZ(i);
            }
            col[k3] = r; col[k3 + 1] = gg; col[k3 + 2] = b;
          }
          if (g.index) {
            const ia = g.index.array;
            for (let i = 0; i < ia.length; i++) idx[io++] = ia[i] + vo;
          } else {
            for (let i = 0; i < n; i++) idx[io++] = vo + i;
          }
          vo += n;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
        geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        geo.computeBoundingSphere();
        if (geo.boundingSphere) geo.boundingSphere.radius *= 1.6;   // 留一点余量给骨骼摆动
        return geo;
      }

      function buildAnimals() {
        if (animalsBuilt || !ANIMALS_ON) return;
        animalsBuilt = true;
        const loader = new GLTFLoader();
        ANIMAL_DEFS.forEach((def, di) => {
          loader.loadAsync(ANIMAL_DIR + def.file).then(gltf => {
            const src = gltf.scene;
            src.updateMatrixWorld(true);
            const bb = new THREE.Box3().setFromObject(src);
            const rawH = Math.max(0.01, bb.max.y - bb.min.y);
            const sc = def.height / rawH;
            const clips = gltf.animations || [];
            // 把 N 个材质分片合并为 1 个几何体：每只动物 1 个 SkinnedMesh（1 个 draw call）
            const protoParts = [];
            src.traverse(o => { if (o.isSkinnedMesh) protoParts.push(o); });
            const mergedGeo = protoParts.length > 1 ? mergeAnimalParts(protoParts) : null;
            const mergedMat = mergedGeo ? new THREE.MeshStandardMaterial({
              vertexColors: true, roughness: 0.86, metalness: 0, side: THREE.DoubleSide,
            }) : null;
            for (let k = 0; k < def.count; k++) {
              const inst = cloneSkinned(src);
              if (mergedGeo) {
                const cparts = [];
                inst.traverse(o => { if (o.isSkinnedMesh) cparts.push(o); });
                const sk0 = cparts[0];
                if (sk0 && sk0.parent) {
                  const one = new THREE.SkinnedMesh(mergedGeo, mergedMat);
                  one.bind(sk0.skeleton, sk0.bindMatrix);
                  one.castShadow = false;
                  one.receiveShadow = true;
                  one.frustumCulled = true;             // 有包围球，背面/画外自动剔除
                  sk0.parent.add(one);
                  for (let ci = 0; ci < cparts.length; ci++) {
                    if (cparts[ci].parent) cparts[ci].parent.remove(cparts[ci]);
                  }
                }
              } else {
                inst.traverse(o => {
                  if (!o.isMesh) return;
                  o.castShadow = false;
                  o.receiveShadow = true;
                  o.frustumCulled = false;
                  const mats = Array.isArray(o.material) ? o.material : [o.material];
                  for (const mm of mats) {
                    if (!mm) continue;
                    if (mm.metalness !== undefined) mm.metalness = 0;
                    if (mm.roughness !== undefined) mm.roughness = Math.max(0.78, mm.roughness);
                    mm.envMapIntensity = 0;
                    mm.needsUpdate = true;
                  }
                });
              }
              // 落点：r 4~18，避让村庄与画布中央
              let x = 0, z = 0;
              for (let tr = 0; tr < 30; tr++) {
                const a = h1(di * 13.1 + k * 7.7 + def.seed + tr * 3.3) * Math.PI * 2;
                const r = 4.0 + Math.sqrt(h1(di * 5.9 + k * 3.1 + def.seed + tr * 1.7)) * 14.0;
                x = Math.cos(a) * r; z = Math.sin(a) * r;
                let ok = true;
                for (let vi = 0; vi < VILLAGES.length; vi++) {
                  const V = VILLAGES[vi];
                  const vx = V.R * Math.sin(V.a), vz = V.R * Math.cos(V.a);
                  if (Math.hypot(x - vx, z - vz) < 15.5) { ok = false; break; }
                }
                if (ok) break;
              }
              const wrap = new THREE.Group();
              inst.position.y = -bb.min.y;
              wrap.add(inst);
              wrap.position.set(x, 0.02, z);
              wrap.rotation.y = h1(di * 3.7 + k * 5.3 + def.seed) * Math.PI * 2;
              wrap.scale.setScalar(sc);
              wrap.visible = false;
              grassGroup.add(wrap);

              const mixer = new THREE.AnimationMixer(inst);
              const names = def.clips || [];
              const want = names[Math.floor(h1(di * 9.1 + k * 2.3) * names.length) % names.length];
              const clip = clips.find(c => c.name === want)
                || clips.find(c => /^idle/i.test(c.name)) || clips[0];
              let idleA = null, walkA = null;
              if (clip) {
                idleA = mixer.clipAction(clip);
                idleA.play();
                idleA.time = h1(di * 4.3 + k * 1.9) * (clip.duration || 1);
              }
              const walkClip = clips.find(c => /^walk$/i.test(c.name))
                || clips.find(c => /walk/i.test(c.name));
              if (walkClip) {
                walkA = mixer.clipAction(walkClip);
                walkA.play();
                walkA.time = h1(di * 5.7 + k * 3.3) * (walkClip.duration || 1);
                walkA.setEffectiveWeight(0);
              }
              // 精力足 / 长大了就从小跑升级为 Gallop（所有动物都有这段骨骼动画）
              let gallopA = null;
              const gallopClip = clips.find(c => /^gallop$/i.test(c.name))
                || clips.find(c => /^gallop/i.test(c.name));
              if (gallopClip) {
                gallopA = mixer.clipAction(gallopClip);
                gallopA.play();
                gallopA.time = h1(di * 7.7 + k * 4.9) * (gallopClip.duration || 1);
                gallopA.setEffectiveWeight(0);
              }
              ANIMALS.push({
                wrap, mixer, grow: def.grow, baseScale: sc,
                // 累计生机出场阈值：幼崽先到，随 growth 长大成体；不是响度开关
                thr: (def.stages && def.stages[k] !== undefined) ? def.stages[k] : (0.1 + k * 0.12),
                temper: def.temper || 0.8,
                cur: 0, on: false, acc: 0, gk: 0,
                // 寻路状态（替换原地绕圈）：x/z/heading 是真实移动量，home 是出生点
                idx: ANIMALS.length, herd: /ShibaInu|Fox|Wolf|Husky/.test(def.file) ? 'canid' : 'herb',
                x, z, homeX: x, homeZ: z, heading: h1(di * 3.7 + k * 5.3 + def.seed) * Math.PI * 2,
                state: 'graze', stateT: 1.2 + h1(di * 17.3 + k * 4.1 + def.seed) * 3.2,
                path: null, pathI: 0, targetX: x, targetZ: z, seatX: x, seatZ: z, seatStamp: 0,
                rngState: ((di * 7919 + k * 104729 + 12345) >>> 0),
                idleA, walkA, gallopA, wk: 0,
              });
            }
            animalsLoadedDefs++;
            console.info('[动物] ' + def.file + ' ×' + def.count + '（' + def.grow + ' · ' + clips.length + ' 段动画）');
            if (animalsLoadedDefs >= ANIMAL_DEFS.length) {
              console.info('[动物] 全部载入 ' + ANIMALS.length + ' 只（单 mesh 合并；控制台 __animals() 可查状态）');
            }
          }).catch(e => console.warn('[动物] ' + def.file, e && e.message));
        });
      }

      let animalT = 0;
      // 动物 = 累计生机的「年轮刻度」+ 实时音乐的「步态」：
      //   1) 气候资格：暖季草食 / 旱地狐狼 / 雪地哈士奇，各看季节与群系，互不抢戏；
      //   2) 出场与长大：每只动物有独立 stage 阈值，过了阈值先从幼崽（约 0.3~0.5 倍）冒出，
      //      随 growth 累积慢慢长到成体 —— 无音乐时只有几只幼鹿在安安静静吃草；
      //   3) 步态：真实音乐的平均能量抬起「精力」，拍点脉冲再加一把劲。精力低=Idle/Eating，
      //      中=Walk，高且已长大=Gallop（马、鹿、犬先跑，牛羊仍散步），静音即回落吃草。
      function updateAnimals(dt, bloomAmt) {
        if (!ANIMALS_ON || !animalsBuilt || !ANIMALS.length) return;
        animalT += dt;
        const fadeK = 1 - Math.exp(-dt / 0.7);
        // 气候资格（0..1）：暖季草食随冬/旱退出，狐狼只在旱地，哈士奇只在雪季
        const warmElig = clamp01(1 - SEASON.winter * 1.25) * clamp01(1 - BIO.arid * 1.12);
        const aridElig = clamp01((BIO.arid - 0.30) / 0.40);
        const winterElig = clamp01((SEASON.winter - 0.20) / 0.40);
        // 实时精力：只用真实音乐的能量（LIFE.energy）和拍点脉冲；无音乐为 0，动物回吃草
        const liveDrive = Math.min(1, LIFE.energy * 0.90 + LIFE.pulse * 0.34);
        const lively = clamp01((liveDrive - 0.06) / 0.60);

        // ---- 天气（雨/雪带迟滞，大风用强度连续值） ----
        const wxRain = Math.max(0, Math.min(1, WX.rain || 0));
        const wxWind = Math.max(0, Math.min(1, WX.wind || 0));
        const windK = clamp01((wxWind - 0.55) / 0.35);
        const snowK = clamp01((SEASON.winter - 0.5) / 0.4);
        if (!ANIMAL_WX.rainOn && wxRain > 0.30) {
          ANIMAL_WX.rainOn = true; ANIMAL_WX.stamp++;
          ANIMAL_WX.anchor = {};
          for (let h = 0; h < 2; h++) {
            const hd = h === 0 ? 'herb' : 'canid';
            let mx = 0, mz = 0, nn = 0;
            for (let i = 0; i < ANIMALS.length; i++) { const o = ANIMALS[i]; if (o.on && o.herd === hd) { mx += o.x; mz += o.z; nn++; } }
            if (!nn) continue;
            animalNavInit();
            const sn = animalNavSnap(mx / nn, mz / nn);
            if (sn) ANIMAL_WX.anchor[hd] = { x: sn.x, z: sn.z };
          }
          for (let i = 0; i < ANIMALS.length; i++) { const a = ANIMALS[i]; if (a.on) { a.path = null; animalSetSeat(a); } }
        } else if (ANIMAL_WX.rainOn && wxRain < 0.18) {
          ANIMAL_WX.rainOn = false; ANIMAL_WX.anchor = {};
          for (let i = 0; i < ANIMALS.length; i++) {
            const a = ANIMALS[i]; a.seatStamp = 0;
            if (a.state === 'gather' || a.state === 'huddle') { a.state = 'graze'; a.stateT = 0.8 + animalRand(a) * 1.2; a.path = null; }
          }
        }
        ANIMAL_WX.rainK = clamp01((wxRain - 0.18) / 0.30);
        ANIMAL_WX.windK = windK; ANIMAL_WX.snowK = snowK;

        for (let i = 0; i < ANIMALS.length; i++) {
          const a = ANIMALS[i];
          const elig = a.grow === 'arid' ? aridElig : (a.grow === 'winter' ? winterElig : warmElig);
          // 刚过阈值先从幼崽长起，约再积累 0.36 生机长大成体
          const age = clamp01((LIFE.growth - a.thr + 0.10) / 0.36);
          const want = age * elig;
          a.cur += (want - a.cur) * fadeK;
          if (a.cur < 0.012) {
            if (a.on) { a.on = false; a.wrap.visible = false; }
            continue;
          }
          if (!a.on) { a.on = true; a.wrap.visible = true; }
          if (ANIMAL_WX.rainOn && a.seatStamp !== ANIMAL_WX.stamp) animalSetSeat(a);
          // 幼崽 → 成体：scale 随累计 cur 长大，不是简单淡入
          a.wrap.scale.setScalar(a.baseScale * (0.30 + 0.70 * a.cur));

          // ---- 天气切换：雨(雪)时去座位聚集，雨停回散 ----
          if (ANIMAL_WX.rainOn) {
            if (a.state !== 'gather' && a.state !== 'huddle') { a.state = 'gather'; a.path = null; a.pathI = 0; }
          } else if (a.state === 'gather' || a.state === 'huddle') {
            a.state = 'graze'; a.stateT = 0.9 + animalRand(a) * 1.4; a.path = null;
          }

          // ---- 状态机 ----
          if (a.state === 'graze') {
            a.stateT -= dt * (1 + 0.8 * lively);
            if (a.stateT <= 0) {
              if (animalPickWander(a)) { a.state = 'walk'; a.gk = 0; }
              else a.stateT = 1.2;
            }
          }
          if (a.state === 'walk') {
            if (!a.path && !animalPickWander(a)) { a.state = 'graze'; a.stateT = 1.2; }
            if (a.state === 'walk') {
              let galT = 0;
              if (a.gallopA) {
                const force = lively * a.cur * a.temper;
                galT = clamp01((force - 0.52) / 0.24) * (1 - 0.7 * windK);
              }
              a.gk += (galT - a.gk) * (1 - Math.exp(-dt / 0.50));
              const stride = 1 + (1.9 + 0.35 * a.temper) * a.gk;
              const spd = (0.55 + 0.28 * a.temper) * (0.55 + 0.45 * a.cur) *
                          (1 - 0.25 * windK) * (1 + 0.20 * snowK) * stride;
              if (animalFollowPath(a, dt, spd)) {
                a.state = 'graze'; a.stateT = 1.3 + animalRand(a) * 2.6; a.gk = 0;
              }
            }
          } else if (a.state === 'gather') {
            if (!a.path) {
              const pth = animalNavFindPath(a.x, a.z, a.seatX, a.seatZ);
              if (pth && pth.length > 1) { a.path = pth; a.pathI = 1; }
              else { a.state = 'huddle'; a.path = null; }
            }
            if (a.state === 'gather') {
              a.gk += (0 - a.gk) * (1 - Math.exp(-dt / 0.35));
              const spd = (0.55 + 0.28 * a.temper) * (0.55 + 0.45 * a.cur) * 0.72 * (1 - 0.25 * windK);
              if (animalFollowPath(a, dt, spd)) a.state = 'huddle';
            }
          } else if (a.state === 'huddle') {
            a.gk += (0 - a.gk) * (1 - Math.exp(-dt / 0.35));
            const an = ANIMAL_WX.anchor[a.herd];
            if (an) {
              const hx = an.x - a.x, hz = an.z - a.z;
              if (hx * hx + hz * hz > 0.0004) {
                const wantH = Math.atan2(hx, hz);
                a.heading += Math.atan2(Math.sin(wantH - a.heading), Math.cos(wantH - a.heading)) * (1 - Math.exp(-dt * 5));
              }
            }
          }
          if (a.state === 'graze') a.gk += (0 - a.gk) * (1 - Math.exp(-dt / 0.4));

          // ---- 动画权重：状态决定 walk / gallop / idle ----
          if (a.walkA) {
            const moveGoal = (a.state === 'walk' || a.state === 'gather') ? 1 : 0;
            a.wk += (moveGoal - a.wk) * (1 - Math.exp(-dt / 0.32));
            const move = a.wk, gk = a.gk;
            a.walkA.setEffectiveWeight(move * (1 - gk));
            if (a.gallopA) a.gallopA.setEffectiveWeight(move * gk);
            if (a.idleA) a.idleA.setEffectiveWeight(1 - move);
          }
          // 混控器限频：SSAO 开启时 20Hz，否则 30Hz
          a.acc += dt;
          const step = (ssaoOn && composer) ? 0.05 : 0.033;
          if (a.acc >= step) { a.mixer.update(a.acc); a.acc = 0; }
        }

        // ---- 轻推分离：避免多只叠在一点；会推入障碍就不推 ----
        for (let i = 0; i < ANIMALS.length; i++) {
          const a = ANIMALS[i]; if (!a.on) continue;
          for (let j = i + 1; j < ANIMALS.length; j++) {
            const b = ANIMALS[j]; if (!b.on) continue;
            let dx = b.x - a.x, dz = b.z - a.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > 0.000001 && d2 < 0.65 * 0.65) {
              const d = Math.sqrt(d2), push = (0.65 - d) * 0.5;
              dx /= d; dz /= d;
              const ax = a.x - dx * push, az = a.z - dz * push;
              const bx = b.x + dx * push, bz = b.z + dz * push;
              if (!animalNavBlocked(ax, az)) { a.x = ax; a.z = az; }
              if (!animalNavBlocked(bx, bz)) { b.x = bx; b.z = bz; }
            }
          }
        }
        for (let i = 0; i < ANIMALS.length; i++) {
          const a = ANIMALS[i]; if (!a.on) continue;
          a.wrap.position.x = a.x; a.wrap.position.z = a.z;
          a.wrap.rotation.y = a.heading;
        }
      }

      globalThis.__fauna = () => console.info('[fauna] waveT=' + FAUNA.waveT.toFixed(2) + ' energy=' + LIFE.energy.toFixed(2) + ' pulse=' + LIFE.pulse.toFixed(2) + ' bflyAny=' + !!FAUNA.bflyAny + ' fireAmt=' + (FAUNA.fireAmt || 0).toFixed(2));
      globalThis.__bfly = () => {
        const w = BFLY_WX, cs = new THREE.Color(), cols = [];
        for (let i = 0; i < BFLY_PAL.clear.length; i++) { bflyWeatherColor(i, cs); cols.push('#' + cs.getHexString()); }
        const out = { sunN: +w.sunN.toFixed(2), wetK: +w.wetK.toFixed(2), mistK: +w.mistK.toFixed(2), windK: +w.windK.toFixed(2),
          autumnK: +w.autumnK.toFixed(2), winterK: +w.winterK.toFixed(2), aridK: +w.aridK.toFixed(2), vis: +w.vis.toFixed(2), cols: cols };
        console.info('[bfly] ' + JSON.stringify(out));
        return out;
      };

      // 调试：__animals() 打印动物载入/可见状态与当前群系值
      function __animals() {
        const vis = ANIMALS.filter(a => a.on).length;
        console.info('[动物] total=' + ANIMALS.length + ' visible=' + vis +
          ' animalsOn=' + ANIMALS_ON +
          ' growth=' + LIFE.growth.toFixed(2) + ' energy=' + LIFE.energy.toFixed(2) +
          ' pulse=' + LIFE.pulse.toFixed(2) +
          ' bio.arid=' + BIO.arid.toFixed(2) + ' bio.bloom=' + BIO.bloom.toFixed(2) +
          ' winter=' + SEASON.winter.toFixed(2) +
          '  (按累计生机分阶段出场，幼崽随 growth 长大)');
        if (ANIMALS.length) {
          console.info(ANIMALS.map(a => a.grow + ':' + (a.on ? 'on' : '-') + ':' + a.cur.toFixed(2)).join(' '));
          console.info('[动物·状态] ' + ANIMALS.map(a => a.on ? (a.state + '/' + a.herd + '/p' + (a.path ? a.path.length : 0)) : '-').join(' '));
          console.info('[动物·天气] rainOn=' + ANIMAL_WX.rainOn + ' rainK=' + ANIMAL_WX.rainK.toFixed(2) +
            ' windK=' + ANIMAL_WX.windK.toFixed(2) + ' snowK=' + ANIMAL_WX.snowK.toFixed(2));
          let sum = 0, cnt = 0;
          for (let i = 0; i < ANIMALS.length; i++) for (let j = i + 1; j < ANIMALS.length; j++) {
            if (ANIMALS[i].on && ANIMALS[j].on) { sum += Math.hypot(ANIMALS[i].x - ANIMALS[j].x, ANIMALS[i].z - ANIMALS[j].z); cnt++; }
          }
          console.info('[动物·群距] avg=' + (cnt ? (sum / cnt).toFixed(2) : '-') + ' pairs=' + cnt);
        }
      }
      globalThis.__animals = __animals;

      let VEG_DBG_LOGGED = false;

      function updateBiome(dt) {
        if (mode !== 'nature') return;
        buildBiomeScene();
        updateLife(dt);              // 先累积年轮 / 推进拍点生长波，下面的花草木动物都吃它的结果
        if (!TONE.ready) {
          BIO.arid += (0 - BIO.arid) * (1 - Math.exp(-dt / 2.4));
          BIO.bloom += (0 - BIO.bloom) * (1 - Math.exp(-dt / 2.4));
        } else {
          const bt = biomeTargets();
          BIO.arid += (bt.arid - BIO.arid) * (1 - Math.exp(-dt / 2.2));
          BIO.bloom += (bt.bloom - BIO.bloom) * (1 - Math.exp(-dt / 1.8));
        }
        // ?vedbg=1 强制花期拉满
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
        // ?arid= / ?bloom= 直接指定生态强度，放在平滑之后保证本帧最终值
        if (ARID_FORCE >= 0) BIO.arid = Math.min(1, ARID_FORCE);
        if (BLOOM_FORCE >= 0) BIO.bloom = Math.min(1, BLOOM_FORCE);
        if (!VEG_DBG_LOGGED && (ARID_FORCE >= 0 || BLOOM_FORCE >= 0)) {
          VEG_DBG_LOGGED = true;
          console.info('[生态] 手动指定 arid=' + BIO.arid.toFixed(2) +
            ' bloom=' + BIO.bloom.toFixed(2) + '（不依赖音频）');
        }
        // 地面换成生态贴图
        const gm = ensureGrassMat();
        if (gm && bioTex && gm.map !== bioTex) {
          gm.map = bioTex;
          gm.needsUpdate = true;
        }
        // 湿气反哺群系：下雨时有效干旱下降（雨停后 WX.wet 衰减，沙地慢慢返黄）
        const wetK = BIOME_WX ? Math.min(1, WX.wet) : 0;
        const aridEff = BIO.arid * (1 - 0.45 * wetK);
        updateBioTexture(aridEff);

        // 冬季房屋积雪：把 SEASON.winter 写进所有注入过积雪 shader 的房屋材质
        {
          const sw = SEASON.winter;
          for (let sk = 0; sk < SNOW_MATS.length; sk++) {
            const su = SNOW_MATS[sk].userData && SNOW_MATS[sk].userData.snowUni;
            if (su) { su.uSnow.value = sw; su.uMute.value = sw; }
          }
        }

        // 植被颜色从 __vegTint 重算，先旱化再雪白，避免逐帧累积
        {
          // 作用对象由场景遍历收集，不依赖 vegRecolor 的登记
          vegDryT += dt;
          if (vegDryT > 2.0 || VEG_DRY_MATS.length === 0) { vegDryT = 0; collectDryMats(); }
          const dryK = Math.min(1, aridEff * DRY_K * DRY_VEG);
          const autumnK = Math.min(1, SEASON.autumn * AUTUMN_K);
          const wK = Math.min(1, SEASON.winter * WINTER_VEG);
          const list = VEG_DRY_MATS.length ? VEG_DRY_MATS : VEG_TINT_MATS;
          for (let vi = 0; vi < list.length; vi++) {
            const mm = list[vi];
            if (!mm || !mm.color || !mm.__vegTint) continue;
            mm.color.copy(mm.__vegTint);
            if (dryK > 0.002) mm.color.lerp(mm.__cactus ? CACTUS_DRY_COLOR : DRY_COLOR, dryK);
            if (autumnK > 0.002) mm.color.lerp(AUTUMN_COLOR, autumnK);
            if (wK > 0.002) mm.color.lerp(SNOW_WHITE, wK);
          }
          // 有贴图的装饰树（村庄 tree-large / tree-small）：同一 dryK / autumn / winter 走 shader 枯化或染秋 + 覆雪
          for (let ti = 0; ti < TREE_SEASON_MATS.length; ti++) {
            const tu = TREE_SEASON_MATS[ti] && TREE_SEASON_MATS[ti].userData && TREE_SEASON_MATS[ti].userData.seasonUni;
            if (tu) { tu.uDry.value = Math.max(dryK, autumnK * 0.85); tu.uSnow.value = SEASON.winter; }
          }
          // 给 restoreVegTint 判断是否需要还原
          SEASON.applied = Math.max(dryK, wK, autumnK);
          vegTintDirty = true;
          if (!vegDryLogged && dryK > 0.02) {
            vegDryLogged = true;
            console.info('[植被] 旱化生效：' + list.length + ' 份材质，dryK=' +
              dryK.toFixed(2) + '（arid=' + BIO.arid.toFixed(2) + '）');
          }
        }

        // 花和仙人掌按 grow 标签更新；旱化会压低花期、收缩簇
        // 冬季：花期精确归零（?bloom= / ?vedbg= 强制也会归零）；枯草（arid）保留，仙人掌不出现
        const bloomW = Math.max(0, 1 - SEASON.winter);
        const bloomWet = BIOME_WX ? (1 + 0.15 * wetK) : 1;
        const autumnBloom = 1 - 0.60 * SEASON.autumn;      // 秋季花期收 60%，和冬季归零同一梯度
        // 累计生机的缓动曲线：花层只吃「早期 40% → 全盛 100%」的增益；花量本身已整体减密。
        // 手动生态预设（?vedbg/?bloom/?arid）仍按满花显示，方便单独看花，不被年轮扣着。
        const lifeEase = LIFE.growth * LIFE.growth * (3 - 2 * LIFE.growth);
        const debugFlower = VEG_DEBUG || BLOOM_FORCE >= 0 || ARID_FORCE >= 0;
        const flowerLife = debugFlower ? 1 : (0.40 + 0.60 * lifeEase);
        const bloomAmt = Math.min(1, BIO.bloom * bloomW * bloomWet * flowerLife) * (1 - 0.65 * BIO.arid) * autumnBloom;
        const winterK = Math.max(0, 1 - SEASON.winter);
        // 全场流动相位：真实音乐的能量与拍点加速；无音乐时只剩 0.22 的慢风，不再由 demo 响度带动
        flowT += dt * (0.22 + 0.20 * LIFE.energy + 0.80 * LIFE.energy * LIFE.energy + 0.55 * LIFE.pulse * LIFE.energy);
        // 音频驱动树：从「瞬时响度放大器」改为「累计年轮」——树长得比花慢（τ≈1.3s + growth 本身），
        // 越听中心越向外抽出新树，长成后由 flow 行波与拍点生长波让树冠持续呼吸/挺立。
        {
          const treeTarget = Math.min(1, LIFE.growth * (1.0 + 0.04 * LIFE.energy));
          audioTreeAmt += (treeTarget - audioTreeAmt) * (1 - Math.exp(-dt / 1.3));
        }
        // 所有实例化树/草共用的风摆 uniform：真实音乐能量和拍点再推一把（雨风之外的音乐风）
        // 注：VEG_U.wind/time 在本函数前刚被赋值，这里是在其基础上叠加，不会逐帧累积。
        VEG_U.wind.value = Math.min(1.35, VEG_U.wind.value + LIFE.energy * 0.22 + LIFE.pulse * 0.07 * Math.min(1, LIFE.energy * 2));
        VEG_U.time.value += dt * (LIFE.energy * 0.35 + LIFE.pulse * LIFE.energy * 0.16);
        for (let si = 0; si < SCATTERS.length; si++) {
          const sd = SCATTERS[si];
          if (!sd) continue;
          let amt;
          if (sd.grow === 'arid') {
            const isCactus = sd.cfg && /^cactus/i.test(sd.cfg.model || '');
            amt = BIO.arid * (isCactus ? winterK : 1);
          } else if (sd.grow === 'audio') {
            amt = audioTreeAmt;
          } else {
            amt = bloomAmt;
          }
          updateScatter(sd, amt, BIO.arid, flowT);
        }
        // 小生物：蝴蝶随花期（受 bloomAmt 约束，冬季自动为 0）、萤火虫随暗场
        updateFauna(dt, bloomAmt);
        // 动物：按累计生机分阶段出生长大；实时能量/拍点决定 Idle/Eating → Walk → Gallop
        updateAnimals(dt, bloomAmt);
        // 旱化间苗
        updateAridShed(BIO.arid, DRY_VEG);

        // 静态野花（NATURE_VEG 的 flower_*）也跟季节走：冬季藏花、秋季收 40%
        if (FLOWER_GATE.length) {
          const fshow = Math.max(0, 1 - SEASON.winter) * (1 - 0.60 * SEASON.autumn);
          if (Math.abs(fshow - flowerShowLast) > 0.01 || flowerGateLast !== FLOWER_GATE.length) {
            flowerShowLast = fshow;
            flowerGateLast = FLOWER_GATE.length;
            const _fm = new THREE.Matrix4(), _fv = new THREE.Vector3();
            for (let fi = 0; fi < FLOWER_GATE.length; fi++) {
              const fg = FLOWER_GATE[fi];
              _fv.setScalar(Math.max(fshow, fg.minShow || 0));   // 普通野花 minShow=0：冬季仍归零；画布花环保留最低花形
              let sh = null;
              for (let si2 = 0; si2 < ARID_SHED.length; si2++) {
                if (ARID_SHED[si2].im === fg.im) { sh = ARID_SHED[si2]; break; }
              }
              for (let i = 0; i < fg.count; i++) {
                if (sh && sh.hid[i]) _fm.makeScale(0, 0, 0);
                else _fm.copy(fg.base[i]).scale(_fv);
                fg.im.setMatrixAt(i, _fm);
              }
              fg.im.instanceMatrix.needsUpdate = true;
            }
          }
        }
      }

      // 城市夜景：建筑自发光和霓虹随情绪变化
      let nightOn = false;
      const NIGHT = { t: 0, applied: false, mood: '', time: 0 };

      const NEON_N = 6;
      const NEON = {
        light: [0xFFE3F0, 0xFFF6D8, 0xD8F8E8, 0xCFEAFF, 0xEFD9FF, 0xFFEBD2],
        heavy: [0xFF2D95, 0x00E5FF, 0xB6FF00, 0xFF6A00, 0x8A2BE2, 0x00FF9D],
        sad: [0x2E4C86, 0x1F5C6B, 0x3B3A72, 0x27406B, 0x1B4A5A, 0x2E3A78],
      };

      const NIGHT_MAT = new Map();      // pack|sig|slot -> 材质

      // 把 colormap 压暗，生成夜景贴图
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
            // 压高光：亮度 0.45 以下不变，1.0 压到 0.20
            const f = 1 - 0.80 * Math.max(0, (lum - 0.45) / 0.55);
            if (lum > 0.7) hi++;
            // 轻微偏冷，让墙面像夜间混凝土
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
          // glTF 贴图 flipY=false，CanvasTexture 默认 true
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
        WIN_MASK.set(key, null);              // 先占位，失败也不重试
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
            // 窗户：够亮且偏蓝，墙面是中性灰或米色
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
          // glTF 贴图 flipY=false，CanvasTexture 默认 true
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

        // 只有 Texture_Signs 才算招牌面，另有少数高光部件也会发光
        const isSign = /^Texture_Signs$/i.test(nm);
        // 其余结构色不发光
        const isAccent = !isSign && /^(Orange|MetalLight|Screen|Light)$/i.test(nm);
        const isStruct = !isSign && !isAccent;

        // 结构件也发光：底色乘霓虹色
        m.__emisK = isSign ? 1.00 : (isAccent ? 0.48 : (m.map ? 0.12 : 0.28));
        m.__neon = isSign;
        m.__tint = isStruct;
        m.__baseRGB = (m.color && typeof m.color.r === 'number')
          ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1];

        // 保留一点金属感和高光，否则会糊成没有细节的哑光块
        if (m.metalness !== undefined && m.metalness > 0.28) m.metalness = 0.28;
        if (m.roughness !== undefined) {
          m.roughness = Math.min(0.52, Math.max(0.26, m.roughness));
        }
        // 环境光低，楼体基色略微提亮；有贴图的白色材质不能乘太大
        if (m.color && m.color.multiplyScalar) {
          const _hasMap = !!m.map;
          m.color.multiplyScalar(_hasMap ? 0.55 : 1.25);
          const _lim = _hasMap ? 0.75 : 0.55;
          if (m.color.r > _lim) m.color.r = _lim;
          if (m.color.g > _lim) m.color.g = _lim;
          if (m.color.b > _lim) m.color.b = _lim;
          // 自发光用调整后的底色
          m.__baseRGB = [m.color.r, m.color.g, m.color.b];
        }

        // Kenney 建筑不发光，只让窗户亮
        const isKenney = (pack === 'com' || pack === 'sub' || pack === 'ind');
        if (isKenney && !isSign) {
          m.__tint = false;
          m.__emisK = 0.00;
          m.emissiveIntensity = 0;
          // 换成压过高光的夜景贴图
          const _origMap = m.map;
          if (_origMap) {
            const nmap = nightMapFor(_origMap);
            if (nmap) m.map = nmap;
          }
          // 背景楼改成哑光，去掉高光带
          if (m.metalness !== undefined) m.metalness = 0.0;
          if (m.roughness !== undefined) m.roughness = 1.0;
          if (m.envMapIntensity !== undefined) m.envMapIntensity = 0.0;
          // colormap 太亮，再压暗一次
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
        if (b > 0.55) return 'light'; // 明亮 -> 轻快
        if (t < 0.50 && e > 0.50) return 'heavy'; // 暗+噪+高能 -> 重型电子
        return 'sad'; // 暗+谐/低能 -> 伤感
      }

      function neonPulse(kind, tt, loud) {
        if (kind === 'heavy') {
          // 快速闪烁：高频噪声，响度越高越猛
          return 0.50 + 0.50 * Math.abs(Math.sin(tt * 6.5 + Math.sin(tt * 17.0) * 0.6)) * (0.35 + 0.85 * loud);
        }
        if (kind === 'sad') {
          // 缓慢起伏，几乎不闪
          return 0.55 + 0.22 * Math.sin(tt * 0.55);
        }
        // 轻快：中速轻跳
        return 0.74 + 0.26 * Math.sin(tt * 2.2);
      }

      // 霓虹色直接跟着音乐变化，不在三种情绪间硬切；并叠加情绪轴（bright−weight → 冷/暖）
      function neonHSFor(slot, tt) {
        const rd = TONE.ready;
        const b = rd ? Math.max(0, Math.min(1, TONE.bright)) : 0.62;
        const tn = rd ? Math.max(0, Math.min(1, TONE.tonal)) : 0.60;
        const en = rd ? Math.max(0, Math.min(1, TONE.energy)) : 0.50;
        const u = emotionU();                 // −1 幽暗·重（暖） … +1 明亮·轻（冷）

        // 只用青、品红、黄三种色相
        const HUE_CYAN = 0.5000;
        const HUE_MAGENTA = 0.9167;
        const HUE_YELLOW = 0.1444;

        const m6 = ((slot % 6) + 6) % 6;
        let baseH;
        if (m6 === 5) baseH = HUE_YELLOW;
        else if (m6 === 0 || m6 === 2 || m6 === 4) baseH = HUE_CYAN;
        else baseH = HUE_MAGENTA;

        // 音乐改变青和品红的比例
        if (b > 0.70 && m6 === 1) baseH = HUE_CYAN;
        if (b < 0.38 && m6 === 0) baseH = HUE_MAGENTA;

        // 情绪轴：明亮轻快 → 往冷端(青)靠；幽暗沉重 → 往暖端(黄/品红)靠
        // 只在既有三色端点间做最短弧插值，不引入新色相
        const em = Math.min(1, Math.max(0, (Math.abs(u) - 0.08) / 0.72));
        if (em > 0.001) {
          const target = u > 0 ? HUE_CYAN : (m6 === 5 ? HUE_YELLOW : HUE_MAGENTA);
          const d = ((target - baseH + 1.5) % 1) - 0.5;      // 最短方向
          baseH += d * em * 0.60;
          baseH = baseH - Math.floor(baseH);
        }

        // 只在色带内轻微晃动，不做整圈色相旋转
        const wob = Math.sin(tt * (0.16 + en * 0.60) + slot * 1.9) * 0.012;
        let h = baseH + wob;
        h = h - Math.floor(h);

        return [h,
          Math.min(0.95, (0.62 + tn * 0.34) * (0.92 + 0.20 * Math.abs(u))),
          Math.min(0.80, (0.42 + b * 0.30) + 0.04 * u)];
      }

      let roadNightState = null;      // 道路是否已按夜景压暗

      function updateNightVisibility() {
        const ready = cityNightGroup.children.length > 0;
        const showNight = nightOn && mode === 'city' && ready;
        cityNightGroup.visible = showNight;
        cityDayGroup.visible = !showNight;
        // 夜景去掉城市绿化
        natureGroup.visible = mode === 'city' && !showNight;
        // 夜间地面换成深色沥青
        if (mode === 'city' && PIX.pavingNight) {
          const wantMat = showNight ? PIX.pavingNight : PIX.paving;
          if (ground.material !== wantMat) ground.material = wantMat;
        }
        // 画布换成深色面板
        if (PIX.canvasNight) {
          const wantCv = showNight ? PIX.canvasNight : PIX.canvas;
          if (canvasTop.material !== wantCv) canvasTop.material = wantCv;
        }
        // 道路夜景压暗
        if (roadNightState !== showNight) {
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

      // 夜景楼群首次进入时重建，之后只切可见性；赛博平台为主，少量 Kenney 摩天楼做远景
      const NIGHT_BODIES = [
        { u: CYB + 'Cyberpunk Platform.glb', k: 'cyb', hm: [1.05, 1.70], w: [1.95, 2.35] },
        { u: CYB + 'Cyberpunk Platform-dHymLbsOMY.glb', k: 'cyb', hm: [0.90, 1.45], w: [1.90, 2.30] },
        { u: CYB + 'Cyberpunk Platform-ctQ5CDmraQ.glb', k: 'cyb', hm: [0.72, 1.12], w: [1.95, 2.35] },
        { u: CYB + 'Cyberpunk Platform-J3AJSwqmBJ.glb', k: 'cyb', hm: [1.00, 1.55], w: [2.00, 2.40] },
        { u: KN_COM + 'building-skyscraper-a.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
        { u: KN_COM + 'building-skyscraper-c.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
        { u: KN_COM + 'building-skyscraper-e.glb', k: 'com', hm: [1.25, 1.85], w: [1.55, 1.95] },
      ];

      // 3 栋夜景预设楼：固定网格格 / 朝向 / 体量（不参与 hash 抽选）。
      // 三格绕中心约 120° 均布：(-8, 4.8) −59°、(1.6, -11.2) 172°、(8, 4.8) 59°，
      // 都在 hash 原本留空的格子里（加入后夜楼 46 → 49 栋），并且避开了中央视线走廊。
      const NIGHT_PRESETS = [
        { i: -3, j: 1, label: '西塔·D', u: KN_COM + 'building-skyscraper-d.glb', k: 'com', w: 1.90, h: 1.25, rot: 0.04, slot: 5 },
        { i: 0, j: -4, label: '北塔·B', u: KN_COM + 'building-skyscraper-b.glb', k: 'com', w: 1.90, h: 1.35, rot: 0.04, slot: 8 },
        { i: 2, j: 1, label: '东塔·赛博', u: CYB + 'Cyberpunk Platform-J3AJSwqmBJ.glb', k: 'cyb', w: 2.05, h: 1.45, rot: 0.06, slot: 11 },
      ];

      // 楼顶和街道配件
      const CYB_ROOF = {
        dish: CYB + 'Antenna-OuHQCigiUR.glb', // 天线单元
        ac: CYB + 'Air Conditioner.glb', // 空调机组
        acStack: CYB + 'Ac Stacked.glb', // 叠置空调
        tank: CYB + 'Tank.glb', // 储罐
        tv: CYB + 'TV.glb', // 卫星锅
        tvTower: CYB + 'TV Tower.glb', // 电视塔
        comp: CYB + 'Computer Large.glb', // 大型机柜
        light: CYB + 'Light Square.glb', // 方形灯
      };
      const CYB_STREET = CYB + 'Streetlight.glb'; // 路灯（Z 朝上，需立起）

      // 精细结构
      const CYB_DETAIL = {
        cable: CYB + 'Cable Long.glb', // 楼间缆线（长 2.51，沿 Z）
        cableS: CYB + 'Cable.glb', // 短缆线（长 0.95）
        pipe: CYB + 'Pipe.glb', // 管道（长 2.44，沿 X）
        antenna: CYB + 'Antenna.glb', // 扁平天线（长 1.66，沿 Z）
        support: CYB + 'Support Short.glb', // 支撑梁（长 2.21，沿 Z）
        door: CYB + 'Door.glb', // 舱门（高 1.16，Z 朝上）
        tank: CYB + 'Tank.glb',
      };

      // 楼顶配件主题
      const ROOF_KITS = [
        ['dish', 'ac'], // 通信
        ['tvTower', 'ac'], // 电视塔
        ['tank', 'ac'], // 储罐
        ['comp', 'ac'], // 机房
        ['dish', 'light'], // 综合
        ['ac'], // 极简
        ['acStack', 'dish'], // 叠置机组 + 通信
        ['tv', 'light'], // 卫星锅 + 灯
        ['tank', 'tv'], // 储罐 + 卫星锅
      ];
      let nightCityStarted = false;

      // 13 种赛博招牌，随机放在高楼旁
      const nightSpots = [];
      // 赛博路灯位置
      const NIGHT_LAMP_POS = [];
      // 路灯地面光斑
      let lampGlow = null;
      const _ptCol = new THREE.Color();
      const _tintCol = new THREE.Color();

      // 集中一点的光晕贴图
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

      // 灯头光点用 Points，始终朝向相机，固定像素大小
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
      let signsBuilt = false;

      function signMatFor(slot, base) {
        const i = slot % NEON_N;
        if (SIGN_MATS[i]) return SIGN_MATS[i];
        const m = (base && base.clone) ? base.clone() : base;
        if (!m) return base;
        if (m.metalness !== undefined) m.metalness = 0;
        if (m.roughness !== undefined) m.roughness = 0.55;
        if (m.map) m.emissiveMap = m.map;
        if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
        m.emissiveIntensity = 2.6;
        m.side = THREE.DoubleSide;
        m.needsUpdate = true;
        SIGN_MATS[i] = m;
        return m;
      }

      // 探照灯：楼顶的双层加色圆锥，低能量时先开两盏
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
          t.wrapS = THREE.RepeatWrapping;
          t.needsUpdate = true;
          return t;
        } catch (e) { return null; }
      }

      function buildSearchlights() {
        if (beamsBuilt || !nightSpots.length) return;
        beamsBuilt = true;
        const tex = makeBeamTexture();

        // 选最高的几栋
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
            geo.translate(0, 0.5, 0);                 // 底在原点，尖端在 +1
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

          const PLAT_W = 1.06; // 底座宽度，必须小于 2*minHalf

          const measure = (o) => {
            o.updateMatrixWorld(true);
            const bb = new THREE.Box3().setFromObject(o);
            bb.getSize(sz3);
            return sz3;
          };
          // 底面中心归到原点
          const groundAndCenter = (o) => {
            o.updateMatrixWorld(true);
            const bb = new THREE.Box3().setFromObject(o);
            bb.getCenter(ctr3);
            o.position.x -= ctr3.x;
            o.position.y -= bb.min.y;
            o.position.z -= ctr3.z;
            return bb;
          };
          // 周围建筑密度，半径 3.4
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

          const SIGN_GAP = 4.00; // 相邻灯牌最小间距，直接消除堆叠
          const placedPts = [];
          let placed = 0, dense = 0, thinned = 0;

          const placeOne = (sp, i, maxDens, thinMax) => {
            if (h1(i * 7.3 + 1.1) > 0.90) return;

            // 只保留建筑较少的区域
            if (densityOf(sp.x, sp.z, i) > maxDens) { dense++; return; }
            if (h1(i * 13.1 + 6.7) > thinMax) { thinned++; return; }
            // 与已放灯牌保持最小间距
            for (let q = 0; q < placedPts.length; q++) {
              const pp = placedPts[q];
              const ddx = pp.x - sp.x, ddz = pp.z - sp.z;
              if (Math.sqrt(ddx * ddx + ddz * ddz) < SIGN_GAP) { thinned++; return; }
            }

            const si = Math.floor(h1(i * 3.9 + 2.7) * signNodes.length) % signNodes.length;
            let clone;
            try { clone = signNodes[si].clone(true); } catch (e) { return; }
            if (!clone) return;

            // 尺寸
            let ox = 1, oy = 1, oz = 1;
            try {
              measure(clone);
              ox = Math.max(0.001, sz3.x);
              oy = Math.max(0.001, sz3.y);
              oz = Math.max(0.001, sz3.z);
            } catch (e) { }
            const maxO = Math.max(ox, oy, oz);
            // 灯牌尺寸上限
            const target = 0.68 + h1(i * 5.7 + 4.3) * 0.28;
            const f = target / maxO;
            const sh = oy * f;

            // 装配顺序：底座 -> 支架 -> 灯牌
            const roofY = (typeof sp.boxTop === 'number') ? sp.boxTop : sp.top;
            const roofItemsTmp = sp.roofItems || [];
            let itemTop = sp.top + 0.90;
            for (let q = 0; q < roofItemsTmp.length; q++) {
              const tq = roofItemsTmp[q];
              if (typeof tq.top === 'number' && tq.top > itemTop) itemTop = tq.top;
            }
            // 平台底面要高于楼顶和所有屋顶杂物
            const platY = Math.max(roofY + 0.02, itemTop + 0.60);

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
              nightify(pb, 'cyb', sp.slot, false); pb.traverse(function(q){ if (q.isMesh && q.material && q.material.color) q.material.color.multiplyScalar(.35); });
              wrap.add(pb);
            }

            // 支架从底座顶面向上升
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
              nightify(barM, 'cyb', sp.slot, false); barM.traverse(function(q){ if (q.isMesh && q.material && q.material.color) q.material.color.multiplyScalar(.35); });
              wrap.add(barM);
            }
            const strutLen = 0.95 + h1(i * 4.1 + 8.3) * 1.35;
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
              nightify(bar, 'cyb', sp.slot, false); bar.traverse(function(q){ if (q.isMesh && q.material && q.material.color) q.material.color.multiplyScalar(.35); });
              wrap.add(bar);
            }

            // 灯牌坐在支架顶端
            const signWrap = new THREE.Group();
            signWrap.add(clone);
            clone.updateMatrixWorld(true);
            const bbC = new THREE.Box3().setFromObject(clone);
            const cC = new THREE.Vector3(); bbC.getCenter(cC);
            clone.position.sub(cC);
            signWrap.scale.setScalar(f);
            signWrap.rotation.x = -Math.PI / 2;   // 灯牌模型是平躺在 XZ 面的 → 立起来当竖牌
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

            // 背面也挂一块同款灯牌（转向背面，让背面视角也有霓虹）
            try {
              const backSign = signWrap.clone(true);
              backSign.rotation.y += Math.PI;
              backSign.position.z = -0.22;
              wrap.add(backSign);
            } catch (e) {}

            placedPts.push({ x: sp.x, z: sp.z });
            wrap.userData.isSign = true;
            wrap.userData.signBase = platTop > 0;
            cityNightGroup.add(wrap);
            placed++;
          };

          // 第一轮只放建筑稀疏处，密度 <= 2，概率 55%
          spots.forEach((sp, i) => placeOne(sp, i, 2, 0.62));
          // 一块都没放下就放宽条件
          if (placed === 0) {
            console.warn('[night] signs: strict pass placed 0, relaxing');
            dense = 0; thinned = 0;
            spots.forEach((sp, i) => placeOne(sp, i, 4, 0.78));
          }

          console.info('[night] signs ' + placed + ' (models ' + signNodes.length +
            ', dense ' + dense + ', thinned ' + thinned +
            ', platform ' + (platProto ? 'yes' : 'no') +
            ', strut ' + (supProto ? 'yes' : 'no') + ')');
        }).catch(e => console.warn('[night] sign build failed', e && e.message));
      }

      /* 夜景几何辅助 */
      const _m3 = new THREE.Vector3();
      function measureOf(obj) {
        obj.updateMatrixWorld(true);
        const bb = new THREE.Box3().setFromObject(obj);
        const sz = new THREE.Vector3();
        bb.getSize(sz);
        return { bb, sz };
      }

      // 楼体按占地归一化到 targetW，底部对齐 y=0，再乘竖向拉伸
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

      // 配件自动判断 Y-up/Z-up；先摆正再测量居中，顺序不能反
      function fitProp(protoScene, targetH) {
        const c = protoScene.clone(true);
        let m = measureOf(c);
        if (m.sz.z > m.sz.y * 1.6) {
          c.rotation.x = -Math.PI / 2; // Z 朝上 -> 立起来
          c.updateMatrixWorld(true);
          m = measureOf(c); // 摆正后重新测量
        }
        const bb = m.bb, sz = m.sz;
        const maxDim = Math.max(sz.x, sz.y, sz.z) || 1;
        // 按最大维度归一化，保证不超过目标高度
        const f = targetH / maxDim;
        bb.getCenter(_m3);
        c.position.set(-_m3.x, -_m3.y, -_m3.z); // 摆正后居中
        const wrap = new THREE.Group();
        wrap.add(c);
        wrap.scale.setScalar(f);
        return { wrap, h: sz.y * f }; // 摆正后 Y 就是高度
      }

      // 给 wrap 内所有 mesh 换夜景发光材质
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

      /* 夜景精细结构 */
      // 通用：先旋转再测量居中，按最大维度归一化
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

      // 与楼体 AABB 相交的精细结构直接丢弃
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
          // 不再与已放的楼顶配件叠在一起
          const rcx = (b.min.x + b.max.x) / 2, rcz = (b.min.z + b.max.z) / 2;
          const rr0 = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2;
          for (const sp of nightSpots) {
            const arr = sp.roofItems;
            if (!arr) continue;
            for (const it of arr) {
              if (Math.hypot(rcx - it.x, rcz - it.z) < rr0 + it.r + .02) return true;
            }
          }
        } catch (e) { }
        return false;
      }

      /* ================= 夜城楼顶机器人：停机坪 / 全息瞬移 ================= */
      const ROBOT_PAD_MAX = 8;
      const ROBOT_PAD_R = .34;
      const BOT_OUT_T = .70, BOT_GAP_T = .22, BOT_IN_T = .80;

      function makeBotBeamTexture() {
        try {
          const c = document.createElement('canvas'); c.width = 8; c.height = 128;
          const g = c.getContext('2d'); if (!g) return null;
          const grd = g.createLinearGradient(0, 0, 0, 128);
          grd.addColorStop(0, 'rgba(255,255,255,0)');
          grd.addColorStop(.22, 'rgba(255,255,255,.18)');
          grd.addColorStop(.65, 'rgba(255,255,255,.52)');
          grd.addColorStop(1, 'rgba(255,255,255,.92)');
          g.fillStyle = grd; g.fillRect(0, 0, 8, 128);
          const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
          return t;
        } catch (e) { return null; }
      }

      function buildRobotPads() {
        const NB = NIGHT_BOTS;
        if (NB.padsBuilt) return NB.pads.length;
        NB.padsBuilt = true;
        if (!ROBOTS_ON || !nightSpots.length) return 0;
        const spots = nightSpots.slice().sort(function (a, b) { return (b.boxTop || 0) - (a.boxTop || 0); });
        const dbgPads = { cand: 0, small: 0, near: 0, nospot: 0 };
        const freePadSpot = function (sp) {
          const rot = sp.rot || 0, co = Math.cos(rot), si = Math.sin(rot);
          const hw = (sp.w || 1.4) * .5 - ROBOT_PAD_R - .05;
          const hd = (sp.d || 1.4) * .5 - ROBOT_PAD_R - .05;
          if (hw < .06 || hd < .06) return null;
          for (let t = 0; t < 28; t++) {
            const lx = (h1(sp.x * 1.7 + sp.z * 2.3 + t * 3.1 + 1.1) * 2 - 1) * hw;
            const lz = (h1(sp.x * 3.3 + sp.z * 1.9 + t * 1.73 + 4.7) * 2 - 1) * hd;
            const x = sp.x + lx * co + lz * si;
            const z = sp.z - lx * si + lz * co;
            let hit = false;
            const its = sp.roofItems || [];
            for (let q = 0; q < its.length; q++) {
              const it = its[q];
              if (Math.hypot(x - it.x, z - it.z) < (it.r || 0) + ROBOT_PAD_R + .05) { hit = true; break; }
            }
            if (!hit) return { x: x, z: z };
          }
          return null;
        };
        const discGeo = new THREE.CircleGeometry(ROBOT_PAD_R * .92, 32).rotateX(-Math.PI / 2);
        const ringGeo = new THREE.RingGeometry(ROBOT_PAD_R * .78, ROBOT_PAD_R, 40).rotateX(-Math.PI / 2);
        const innerGeo = new THREE.RingGeometry(ROBOT_PAD_R * .24, ROBOT_PAD_R * .30, 24).rotateX(-Math.PI / 2);
        const beamGeo = new THREE.CylinderGeometry(.018, .11, .62, 8, 1, true);
        for (let si = 0; si < spots.length && NB.pads.length < ROBOT_PAD_MAX; si++) {
          const sp = spots[si];
          if ((sp.boxHx || 0) < .5 || (sp.boxHz || 0) < .5) continue;
          dbgPads.cand++;
          let far = true;
          for (let q = 0; q < NB.pads.length; q++) if (Math.hypot(NB.pads[q].x - sp.x, NB.pads[q].z - sp.z) < 4.6) { far = false; break; }
          if (!far) { dbgPads.near++; continue; }
          const ps = freePadSpot(sp);
          if (!ps) { dbgPads.nospot++; continue; }
          const py = (sp.boxTop || sp.top) + .055;
          const grp = new THREE.Group();
          grp.position.set(ps.x, py, ps.z);
          grp.rotation.y = sp.rot || 0;
          const discMat = new THREE.MeshBasicMaterial({ color: 0x4ad8e8, transparent: true, opacity: .14, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
          const ringMat = new THREE.MeshBasicMaterial({ color: 0x6cefff, transparent: true, opacity: .35, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
          const beamMat = new THREE.MeshBasicMaterial({ color: 0x6cefff, transparent: true, opacity: .10, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
          const disc = new THREE.Mesh(discGeo, discMat); disc.renderOrder = 3; grp.add(disc);
          const ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = .003; ring.renderOrder = 4; grp.add(ring);
          const inner = new THREE.Mesh(innerGeo, ringMat); inner.position.y = .004; inner.renderOrder = 4; grp.add(inner);
          const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.y = .32; beam.renderOrder = 4; grp.add(beam);
          cityNightGroup.add(grp);
          NB.pads.push({ x: ps.x, z: ps.z, y: py, r: ROBOT_PAD_R, slot: sp.slot | 0, spot: sp, group: grp, discMat: discMat, ringMat: ringMat, beamMat: beamMat });
          if (sp.roofItems) sp.roofItems.push({ x: ps.x, z: ps.z, r: ROBOT_PAD_R + .04, top: py });
        }
        // 停机坪网络：每点连最近邻，平时只是很淡的数据线路
        if (NB.pads.length >= 2) {
          const pts = [], seen = {};
          for (let i = 0; i < NB.pads.length; i++) {
            let best = -1, bd = 1e9;
            for (let k = 0; k < NB.pads.length; k++) {
              if (k === i) continue;
              const d = Math.hypot(NB.pads[k].x - NB.pads[i].x, NB.pads[k].z - NB.pads[i].z);
              if (d < bd) { bd = d; best = k; }
            }
            if (best >= 0 && bd < 22) {
              const key = Math.min(i, best) + ',' + Math.max(i, best);
              if (!seen[key]) {
                seen[key] = 1;
                pts.push(new THREE.Vector3(NB.pads[i].x, NB.pads[i].y + .2, NB.pads[i].z));
                pts.push(new THREE.Vector3(NB.pads[best].x, NB.pads[best].y + .2, NB.pads[best].z));
              }
            }
          }
          if (pts.length) {
            const lg = new THREE.BufferGeometry().setFromPoints(pts);
            const lm = new THREE.LineBasicMaterial({ color: 0x55e9ff, transparent: true, opacity: .065, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
            const lines = new THREE.LineSegments(lg, lm); lines.frustumCulled = false; lines.renderOrder = 2; cityNightGroup.add(lines);
            NB.linkMat = lm;
          }
          const fg = new THREE.BufferGeometry();
          fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
          const fm = new THREE.LineBasicMaterial({ color: 0x9ff8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
          const fl = new THREE.Line(fg, fm); fl.frustumCulled = false; fl.visible = false; fl.renderOrder = 3; cityNightGroup.add(fl);
          NB.flashLine = fl; NB.flashMat = fm;
        }
        if (NB.pads.length) {
          // 瞬移特效：两根竖直光柱 + 两个扩散冲击环 + 沿路径流动的光点
          const btex = makeBotBeamTexture();
          const bgeo = new THREE.CylinderGeometry(.045, .32, 3.4, 18, 1, true);
          for (let k = 0; k < 2; k++) {
            const bm = new THREE.MeshBasicMaterial({ map: btex, color: 0x66eaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
            const bh = new THREE.Mesh(bgeo, bm);
            bh.visible = false; bh.frustumCulled = false; bh.renderOrder = 5;
            cityNightGroup.add(bh);
            NB['beam' + k] = bh; NB['beamMat' + k] = bm;
          }
          const rgeo = new THREE.RingGeometry(.42, .52, 48).rotateX(-Math.PI / 2);
          for (let k = 0; k < 2; k++) {
            const rm = new THREE.MeshBasicMaterial({ color: 0x88f7ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
            const rh = new THREE.Mesh(rgeo, rm);
            rh.visible = false; rh.frustumCulled = false; rh.renderOrder = 6;
            cityNightGroup.add(rh);
            NB.fxRings.push(rh); NB.fxRingMats.push(rm);
          }
          const SP = 18;
          const sg = new THREE.BufferGeometry();
          sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SP * 3), 3));
          const sm = new THREE.PointsMaterial({ map: makeGlowTexture(), size: .46, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, color: 0xbffcff });
          const sp = new THREE.Points(sg, sm);
          sp.frustumCulled = false; sp.visible = false; sp.renderOrder = 6;
          cityNightGroup.add(sp);
          NB.sparkLine = sp; NB.sparkGeo = sg; NB.sparkMat = sm; NB.sparkCount = SP;
        }
        console.info('[night] robot pads: ' + NB.pads.length + ' ' + JSON.stringify(dbgPads) + ' spots=' + nightSpots.length + ' wh=' + (nightSpots[0] ? (nightSpots[0].w + '/' + nightSpots[0].d + '/' + nightSpots[0].boxHx + '/' + nightSpots[0].boxHz) : '-'));
        return NB.pads.length;
      }

      function makeRobotHoloMaterial() {
        return new THREE.ShaderMaterial({
          uniforms: { uColor: { value: new THREE.Color(0x67eaff) }, uTime: { value: 0 }, uScan: { value: 0 }, uAlpha: { value: 0 }, uY0: { value: 0 }, uY1: { value: 1 } },
          vertexShader: [
            'varying vec3 vHoloN;', 'varying vec3 vHoloV;', 'varying float vHoloY;',
            'void main() {',
            '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
            '  vHoloN = normalize(normalMatrix * normal);',
            '  vHoloV = normalize(-mv.xyz);',
            '  vHoloY = (modelMatrix * vec4(position, 1.0)).y;',
            '  gl_Position = projectionMatrix * mv;',
            '}'
          ].join('\n'),
          fragmentShader: [
            'uniform vec3 uColor; uniform float uTime; uniform float uScan; uniform float uAlpha; uniform float uY0; uniform float uY1;',
            'varying vec3 vHoloN; varying vec3 vHoloV; varying float vHoloY;',
            'void main() {',
            '  float h = clamp((vHoloY - uY0) / max(0.001, uY1 - uY0), 0.0, 1.0);',
            '  if (h > uScan) discard;',
            '  float rim = pow(1.0 - abs(dot(normalize(vHoloN), normalize(vHoloV))), 2.0);',
            '  float line = 0.55 + 0.45 * sin(h * 92.0 - uTime * 9.0);',
            '  float edge = smoothstep(0.08, 0.0, uScan - h);',
            '  float a = clamp(uAlpha * (0.14 + rim * 0.95 + line * 0.26 + edge * 0.8), 0.0, 1.0);',
            '  gl_FragColor = vec4(uColor * (0.62 + 0.55 * rim + 0.35 * line), a);',
            '}'
          ].join('\n'),
          transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
          depthTest: true, side: THREE.DoubleSide, toneMapped: false
        });
      }

      function buildNightRobots() {
        const NB = NIGHT_BOTS;
        NB.bots.length = 0; NB.active = null; NB.jumps = 0; NB.cooldownT = 0;
        if (!ROBOTS_ON || !ROBOT_PROTOS || !ROBOT_PROTOS.length || !NB.pads.length) return 0;
        const count = Math.min(6, Math.max(0, NB.pads.length - 1));
        for (let k = 0; k < count; k++) {
          const pad = NB.pads[k];
          try {
            const proto = ROBOT_PROTOS[k % ROBOT_PROTOS.length];
            const d = makeDetail(proto, .92 + h1(k * 5.7 + 1.3) * .22, 0, 0);
            if (!d) continue;
            const wrap = new THREE.Group();
            wrap.position.set(pad.x, pad.y + d.h * .5, pad.z);
            wrap.rotation.y = Math.atan2(-pad.x, -pad.z) + (h1(k * 5.1) * .7 - .35);
            wrap.add(d.wrap);
            nightify(wrap, 'cyb', pad.slot | 0, false);
            const holo = d.wrap.clone(true);
            const hm = makeRobotHoloMaterial();
            holo.traverse(function (o) { if (o.isMesh) { o.material = hm; o.castShadow = false; o.receiveShadow = false; } });
            holo.visible = false; holo.frustumCulled = false;
            wrap.add(holo);
            cityNightGroup.add(wrap);
            hm.uniforms.uY0.value = pad.y;
            hm.uniforms.uY1.value = pad.y + d.h;
            NB.bots.push({
              wrap: wrap, body: d.wrap, holo: holo, holoMat: hm, holoBase: holo.scale.clone(), pad: pad, fromPad: null, toPad: null,
              h: d.h, slot: pad.slot | 0, state: 'idle', t: 0, jumps: 0,
              charge: h1(k * 7.3 + 1.1) * .62, idx: k
            });
          } catch (e) { console.warn('[night] robot build', e && e.message); }
        }
        NB.lastOnset = TEMPO.onsetSeq;
        console.info('[night] rooftop robots: ' + NB.bots.length + ' / pads ' + NB.pads.length);
        return NB.bots.length;
      }

      function botAudioEnergy() {
        if (TONE.ready) return Math.max(0, Math.min(1, TONE.energy));
        return Math.max(0, Math.min(1, AVG.loud || 0));
      }
      function pickBotTarget(b, e) {
        const NB = NIGHT_BOTS, from = b.pad;
        const free = [], fallback = [];
        for (let i = 0; i < NB.pads.length; i++) {
          const p = NB.pads[i];
          if (p === from) continue;
          let occ = false;
          for (let k = 0; k < NB.bots.length; k++) if (NB.bots[k] !== b && NB.bots[k].pad === p) { occ = true; break; }
          if (occ) fallback.push(p); else free.push(p);
        }
        const cand = free.length ? free : fallback;
        if (!cand.length) return null;
        const preferD = 7 + 12 * e;
        let best = null, bs = -1e9;
        for (let i = 0; i < cand.length; i++) {
          const p = cand[i];
          const d = Math.hypot(p.x - from.x, p.z - from.z);
          if (d < 2.2 || d > 26) continue;
          const dy = Math.abs(p.y - from.y);
          const sc = -Math.abs(d - preferD) * .4 - dy * 1.5 + h1(b.slot * 13.7 + b.jumps * 7.3 + i * 3.1) * 1.3;
          if (sc > bs) { bs = sc; best = p; }
        }
        return best || cand[(b.jumps + b.slot) % cand.length];
      }
      function startBotTeleport(b) {
        const NB = NIGHT_BOTS;
        if (NB.active || !b) return false;
        const e = botAudioEnergy();
        const to = pickBotTarget(b, e);
        if (!to) return false;
        b.fromPad = b.pad; b.toPad = to; b.state = 'out'; b.t = 0; b.charge = 0; NB.active = b;
        b.body.visible = false; b.holo.visible = true;
        b.holo.scale.copy(b.holoBase).multiplyScalar(1.14);
        const hu = b.holoMat.uniforms;
        hu.uScan.value = 0; hu.uAlpha.value = 1.0;
        hu.uY0.value = b.fromPad.y; hu.uY1.value = b.fromPad.y + b.h;
        if (NB.flashLine && NB.flashMat) {
          const pos = NB.flashLine.geometry.attributes.position;
          pos.setXYZ(0, b.fromPad.x, b.fromPad.y + .52, b.fromPad.z);
          pos.setXYZ(1, to.x, to.y + .52, to.z);
          pos.needsUpdate = true; NB.flashLine.visible = true;
        }
        console.info('[夜城·机器人] #' + b.idx + ' → pad ' + NB.pads.indexOf(to) + ' · d=' +
          Math.hypot(to.x - b.fromPad.x, to.z - b.fromPad.z).toFixed(1) + 'm · energy ' + e.toFixed(2));
        return true;
      }
      function abortBotTeleport() {
        const NB = NIGHT_BOTS, b = NB.active;
        if (!b) return;
        const back = b.fromPad || b.pad;
        b.pad = back; b.state = 'idle'; b.t = 0; b.charge = Math.min(b.charge, .4);
        b.wrap.position.set(back.x, back.y + b.h * .5, back.z);
        b.body.visible = true; b.holo.visible = false;
        if (b.holoBase) b.holo.scale.copy(b.holoBase);
        if (NB.flashLine) NB.flashLine.visible = false;
        if (NB.sparkLine) NB.sparkLine.visible = false;
        if (NB.beam0) NB.beam0.visible = false;
        if (NB.beam1) NB.beam1.visible = false;
        for (let i = 0; i < NB.fxRings.length; i++) NB.fxRings[i].visible = false;
        NB.active = null;
      }
      function updateNightBots(dt, tt, pulse) {
        const NB = NIGHT_BOTS;
        if (!ROBOTS_ON || !NB.bots.length) return;
        if (NIGHT.t < .35) return;
        const e = botAudioEnergy();
        const beat = TEMPO.onsetSeq !== NB.lastOnset;
        NB.lastOnset = TEMPO.onsetSeq;
        const beatOK = beat && TEMPO.conf > .15;
        for (let i = 0; i < NB.bots.length; i++) {
          const q = NB.bots[i];
          if (q.state === 'idle') q.charge = Math.min(1.05, q.charge + dt * (0.04 + 0.16 * e) + (beatOK ? .05 + .10 * e : 0));
        }
        let b = NB.active;
        if (!b && tt >= NB.cooldownT) {
          let pick = null;
          for (let i = 0; i < NB.bots.length; i++) {
            const q = NB.bots[i];
            if (q.state === 'idle' && q.charge >= 1 && (!pick || q.charge > pick.charge)) pick = q;
          }
          if (pick) startBotTeleport(pick);
          b = NB.active;
        }
        if (b) {
          b.t += dt;
          const hu = b.holoMat.uniforms;
          hu.uTime.value = tt;
          if (b.state === 'out') {
            const p = Math.min(1, b.t / BOT_OUT_T);
            hu.uScan.value = p;
            if (p >= 1) {
              b.state = 'gap'; b.t = 0;
              b.pad = b.toPad;
              b.wrap.position.set(b.toPad.x, b.toPad.y + b.h * .5, b.toPad.z);
              b.holo.visible = false;
              hu.uY0.value = b.toPad.y; hu.uY1.value = b.toPad.y + b.h;
            }
          } else if (b.state === 'gap') {
            if (b.t >= BOT_GAP_T) {
              b.state = 'in'; b.t = 0; b.holo.visible = true;
              hu.uScan.value = 1; hu.uAlpha.value = 1.0;
            }
          } else if (b.state === 'in') {
            const p = Math.min(1, b.t / BOT_IN_T);
            hu.uScan.value = 1 - p;
            if (p >= .50 && !b.body.visible) b.body.visible = true;
            if (p >= 1) {
              b.body.visible = true; b.holo.visible = false;
              if (b.holoBase) b.holo.scale.copy(b.holoBase);
              b.state = 'idle'; b.t = 0; b.charge = 0; b.jumps++; NB.jumps++;
              NB.cooldownT = tt + .8 + 1.8 * (1 - e);
              NB.active = null;
            }
          }
          if (NB.active === b) {
            const hs = neonHSFor(b.slot, tt);
            b.holoMat.uniforms.uColor.value.setHSL(hs[0], hs[1], Math.min(.9, hs[2] + .20));
          }
        }
        // pad 环呼吸 / 充能 / 被选作起落点
        for (let i = 0; i < NB.pads.length; i++) {
          const p = NB.pads[i];
          const hs = neonHSFor(p.slot, tt);
          let k = .18 + .12 * pulse;
          if (NB.active) {
            if (NB.active.fromPad === p && NB.active.state === 'out') k = .55 + .35 * pulse;
            else if (NB.active.toPad === p && NB.active.state !== 'out') k = .65 + .35 * pulse;
          } else {
            let q = null;
            for (let j = 0; j < NB.bots.length; j++) if (NB.bots[j].pad === p) { q = NB.bots[j]; break; }
            if (q) k += q.charge * .38;
            if (q && q.charge >= 1) k = Math.max(k, .62 + .22 * pulse);
          }
          if (p.ringMat) {
            p.ringMat.color.setHSL(hs[0], Math.min(.95, hs[1]), Math.min(.8, hs[2] + .08));
            p.ringMat.opacity = Math.min(1, k);
          }
          if (p.discMat) p.discMat.opacity = Math.min(.36, .07 + k * .22);
          if (p.beamMat) p.beamMat.opacity = Math.min(.5, k * .30);
        }

        // ---- 瞬移的可视特效：光柱、扩散环、光点路径 ----
        const ab = NB.active;
        let fh = null;
        if (ab) fh = neonHSFor(ab.slot, tt);
        if (NB.fxRings.length === 2) {
          const rs = NB.fxRings[0], rd = NB.fxRings[1];
          if (ab && ab.state === 'out') {
            const p = Math.min(1, ab.t / BOT_OUT_T), fp = ab.fromPad;
            rs.visible = true; rs.position.set(fp.x, fp.y + .065, fp.z); rs.scale.setScalar(.75 + p * 2.6);
            NB.fxRingMats[0].color.setHSL(fh[0], Math.min(.95, fh[1]), Math.min(.88, fh[2] + .18));
            NB.fxRingMats[0].opacity = (1 - p) * (.9 + .15 * pulse);
            if (NB.beam0) {
              NB.beam0.visible = true;
              NB.beam0.position.set(fp.x, fp.y + 1.55, fp.z);
              NB.beamMat0.color.copy(NB.fxRingMats[0].color);
              NB.beamMat0.opacity = Math.max(0, Math.sin(Math.PI * p)) * .62;
            }
          } else {
            rs.visible = false;
            if (NB.beam0) NB.beam0.visible = false;
          }
          if (ab && ab.state !== 'out') {
            const p = ab.state === 'gap' ? Math.min(1, ab.t / BOT_GAP_T) : Math.min(1, ab.t / BOT_IN_T);
            const tp = ab.toPad;
            rd.visible = true; rd.position.set(tp.x, tp.y + .065, tp.z);
            rd.scale.setScalar(ab.state === 'gap' ? .96 + p * .22 : 1.22 + p * 2.5);
            NB.fxRingMats[1].color.setHSL(fh[0], Math.min(.95, fh[1]), Math.min(.88, fh[2] + .18));
            NB.fxRingMats[1].opacity = (ab.state === 'gap' ? .72 + .15 * p : (1 - p) * (.88 + .15 * pulse));
            if (NB.beam1) {
              NB.beam1.visible = true;
              NB.beam1.position.set(tp.x, tp.y + 1.55, tp.z);
              NB.beamMat1.color.copy(NB.fxRingMats[1].color);
              NB.beamMat1.opacity = ab.state === 'gap' ? .20 + .20 * p : Math.max(0, Math.sin(Math.PI * p)) * .68;
            }
          } else {
            rd.visible = false;
            if (NB.beam1) NB.beam1.visible = false;
          }
        }
        if (NB.sparkLine) {
          const show = !!(ab && ab.state !== 'out');
          NB.sparkLine.visible = show;
          if (show) {
            const pos = NB.sparkGeo.attributes.position, n = NB.sparkCount;
            const f = ab.fromPad, t = ab.toPad, base = (tt * .55) % 1;
            for (let i = 0; i < n; i++) {
              const u = (i / n + base) % 1;
              const wob = Math.sin(u * 24.0 + tt * 5.0 + ab.slot) * .07;
              pos.setXYZ(i, f.x + (t.x - f.x) * u, f.y + .55 + (t.y - f.y) * u + wob, f.z + (t.z - f.z) * u);
            }
            pos.needsUpdate = true;
            if (fh) NB.sparkMat.color.setHSL(fh[0], Math.min(.95, fh[1]), Math.min(.9, fh[2] + .22));
            NB.sparkMat.opacity = .55 + .25 * pulse;
          }
        }
        if (NB.linkMat) NB.linkMat.opacity = .055 + .04 * pulse;
        if (NB.flashLine) {
          if (ab && ab.state !== 'out') { NB.flashLine.visible = true; NB.flashMat.opacity = .48 + .25 * pulse; }
          else NB.flashLine.visible = false;
        }
      }
      globalThis.__bots = function () {
        const NB = NIGHT_BOTS;
        const out = {
          pads: NB.pads.length, bots: NB.bots.length, active: NB.active ? NB.active.idx : -1, jumps: NB.jumps,
          padPos: NB.pads.map(function (p) { return [+p.x.toFixed(1), +p.z.toFixed(1), +p.y.toFixed(1)]; }),
          list: NB.bots.map(function (b) {
            return { i: b.idx, state: b.state, charge: +b.charge.toFixed(2), pad: NB.pads.indexOf(b.pad), jumps: b.jumps,
              pos: [+b.wrap.position.x.toFixed(1), +b.wrap.position.y.toFixed(1), +b.wrap.position.z.toFixed(1)] };
          })
        };
        console.info('[night-bots] ' + JSON.stringify(out));
        return out;
      };
      globalThis.__botFocus = function (i) {
        const NB = NIGHT_BOTS;
        const b = NB.bots[((i | 0) % Math.max(1, NB.bots.length) + Math.max(1, NB.bots.length)) % Math.max(1, NB.bots.length)];
        if (!b) return false;
        cancelCamTween();
        cam.target[0] = b.wrap.position.x; cam.target[1] = b.wrap.position.y; cam.target[2] = b.wrap.position.z;
        cam.theta = Math.atan2(b.wrap.position.x, b.wrap.position.z);
        cam.phi = .26;
        cam.dist = Math.max(2.4, Math.min(5.2, b.h * 4.4));
        return true;
      };
      globalThis.__botJump = function (i) {
        const NB = NIGHT_BOTS;
        if (NB.active || !NB.bots.length) return false;
        const b = NB.bots[((i | 0) % NB.bots.length + NB.bots.length) % NB.bots.length];
        b.charge = 1.1;
        return startBotTeleport(b);
      };

      function buildNightDetails(P) {
        const cnt = { cable: 0, door: 0, pipe: 0, ant: 0, beam: 0 };
        let skipped = 0;
        const N = nightSpots.length;
        // 楼间缆线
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
            // AABB 支撑函数：沿任意方向的外表面距离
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
            // 高度取两楼较矮者的上部，缆线不碰楼
            wrap.position.set((sx + ex) / 2, Math.min(A.top, B.top) * 0.80 + 0.22, (sz + ez) / 2);
            wrap.rotation.y = Math.atan2(ux, uz);
            wrap.add(d.wrap);
            wrap.userData.isDetail = true;
            nightify(wrap, 'cyb', 0, false);
            if (detailBlocked(wrap)) { skipped++; }
            else { cityNightGroup.add(wrap); cnt.cable++; }
          }
        }

        // 外墙舱门：贴楼体外侧，地面高度，只占 0.10 厚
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

        // 楼顶立管：站在屋顶靠内圈，避开配件
        const pipeProto = P[CYB_DETAIL.pipe];
        if (pipeProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 11.9 + 4.1) > 0.25) continue;
            const h = 1.70 + h1(i * 3.7 + 1.1) * 0.95; // 1.70 ~ 2.65
            const d = makeDetail(pipeProto, h, 0, Math.PI / 2); // X 轴立起来
            if (!d) continue;
            const rr = (sp.boxHalf || sp.half) * (0.72 + h1(i * 6.3) * 0.18);
            const ang = h1(i * 8.1 + 7.7) * Math.PI * 2;
            const px = sp.x + Math.cos(ang) * rr, pz = sp.z + Math.sin(ang) * rr;
            // 底部落在屋顶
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

        // 楼顶扁平天线
        const antProto = P[CYB_DETAIL.antenna];
        if (antProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 13.7 + 5.5) > 0.22) continue;
            const h = 1.10 + h1(i * 6.9) * 0.90;
            const d = makeDetail(antProto, h, -Math.PI / 2, 0); // Z 轴立起来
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

        // 屋顶支撑梁：横铺在楼顶边缘
        const beamProto = P[CYB_DETAIL.support];
        if (beamProto) {
          for (let i = 0; i < N; i++) {
            const sp = nightSpots[i];
            if (h1(i * 17.3 + 6.7) > 0.18) continue;
            const len = Math.min(sp.half * 1.7, 2.6);
            const d = makeDetail(beamProto, len, 0, 0);
            if (!d) continue;
            const t = h1(i * 5.7 + 2.3);
            // 贴着楼顶一侧边缘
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
          for (const pr of NIGHT_PRESETS) urls.push(pr.u);
          for (const k in CYB_ROOF) urls.push(CYB_ROOF[k]);
          for (const k in CYB_DETAIL) urls.push(CYB_DETAIL[k]);
          urls.push(CYB_STREET);

          Promise.all(urls.map(u => loader.loadAsync(u).then(g => [u, g.scene]).catch(() => [u, null])))
            .then(pairs => {
              const P = {};
              for (const [u, sc] of pairs) if (sc) P[u] = sc;

              // 造一栋夜楼：fitBody → nightify → wrap → 记录 nightSpots（屋顶配件/招牌/精细结构都靠它避让）
              const addNightBody = (cx, cz, def, tW, hMul, rot, slot) => {
                const proto = P[def.u];
                if (!proto) return false;
                const fit = fitBody(proto, tW, hMul);
                nightify(fit.wrap, def.k, slot, true);

                const wrap = new THREE.Group();
                wrap.position.set(cx, 0, cz);
                wrap.rotation.y = rot;
                wrap.add(fit.wrap);
                wrap.userData.isBody = true;
                cityNightGroup.add(wrap);

                // 旋转后的真实世界 AABB，精细结构避让要用它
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
                // 与白天建筑同一条避让规则：旋转后 AABB 超出格内安全区 → 横向缩回（避免压到四周路面）
                if (boxHx > CITY_SAFE || boxHz > CITY_SAFE) {
                  const kFit = Math.min(CITY_SAFE / boxHx, CITY_SAFE / boxHz);
                  fit.wrap.scale.x *= kFit;
                  fit.wrap.scale.z *= kFit;
                  fit.w *= kFit; fit.d *= kFit;
                  wrap.updateMatrixWorld(true);
                  const wbb2 = new THREE.Box3().setFromObject(wrap);
                  boxHx = (wbb2.max.x - wbb2.min.x) * 0.5;
                  boxHz = (wbb2.max.z - wbb2.min.z) * 0.5;
                  boxTop = wbb2.max.y;
                }
                const boxHalf = Math.max(boxHx, boxHz);

                nightSpots.push({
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
                });
                return true;
              };

              // 楼体（hash 抽选；3 个预设格留给下面的 NIGHT_PRESETS）
              const presetCells = new Set(NIGHT_PRESETS.map(p => p.i + ',' + p.j));
              for (let i = GRID_LO; i <= GRID_HI; i++) {
                for (let j = GRID_LO; j <= GRID_HI; j++) {
                  const cx = (i + 0.5) * GS, cz = (j + 0.5) * GS;
                  if (Math.abs(cx) < GS && Math.abs(cz) < GS) continue;
                  if (inViewCorridor(cx, cz)) continue;
                  if (presetCells.has(i + ',' + j)) continue;
                  if (h1(i * 13.1 + j * 7.3) > 0.58) continue; // 留些空地，楼更疏朗

                  const def = NIGHT_BODIES[Math.floor(h1(i * 17.3 + j * 23.9) * NIGHT_BODIES.length) % NIGHT_BODIES.length];
                  const tW = def.w[0] + h1(i * 4.7 + j * 8.3) * (def.w[1] - def.w[0]);
                  const hMul = def.hm[0] + h1(i * 6.1 + j * 2.9) * (def.hm[1] - def.hm[0]);
                  const rot = (h1(i * 2.9 + j * 1.7) > 0.5 ? 0 : Math.PI / 2)
                    + (h1(i * 5.3 + j * 3.1) - 0.5) * 0.20;
                  const slot = Math.floor(h1(i * 31.7 + j * 11.3) * NEON_N);
                  addNightBody(cx, cz, def, tW, hMul, rot, slot);
                }
              }

              // 3 栋预设楼：固定位置/朝向/体量，绕中心约 120° 均布（不参与 hash 抽楼）
              for (const pr of NIGHT_PRESETS) {
                const cx = (pr.i + 0.5) * GS, cz = (pr.j + 0.5) * GS;
                addNightBody(cx, cz, pr, pr.w, pr.h, pr.rot, pr.slot);
              }
              console.info('[夜景] 预设楼 ' + NIGHT_PRESETS.length + ' 栋：' + NIGHT_PRESETS.map(p =>
                p.label + ' @ (' + ((p.i + 0.5) * GS).toFixed(1) + ', ' + ((p.j + 0.5) * GS).toFixed(1) + ')').join(' · '));

              // 楼顶配件：按主题组合
              let propN = 0;
              nightSpots.forEach((sp, idx) => {
                const kit = ROOF_KITS[Math.floor(h1(idx * 3.7 + 5.1) * ROOF_KITS.length) % ROOF_KITS.length];
                const cnt = Math.min(kit.length, 1 + Math.floor(h1(idx * 9.3 + 2.7) * 2));
                for (let t = 0; t < cnt; t++) {
                  const key = kit[t];
                  const proto = P[CYB_ROOF[key]];
                  if (!proto) continue;
                  const targetH = 0.40 + h1(idx * 7.7 + t * 3.1) * 0.45; // 0.40~0.85 高（招牌在其上方）
                  const fit = fitProp(proto, targetH);
                  if (!fit) continue;
                  // 配件均匀撒在楼顶一圈，互不重叠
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

              // 楼顶霓虹描边：沿屋顶一圈细光线（统一屋顶的视觉）
              try {
                for (const sp of nightSpots) {
                  const a = sp.boxAABB;
                  if (!a) continue;
                  const yTop = (typeof sp.boxTop === 'number' ? sp.boxTop : sp.top) + .01;
                  const pts = [
                    new THREE.Vector3(a.x0, yTop, a.z0), new THREE.Vector3(a.x1, yTop, a.z0),
                    new THREE.Vector3(a.x1, yTop, a.z1), new THREE.Vector3(a.x0, yTop, a.z1),
                    new THREE.Vector3(a.x0, yTop, a.z0)
                  ];
                  const eg = new THREE.BufferGeometry().setFromPoints(pts);
                  const em = new THREE.LineBasicMaterial({ color: 0x35e6ff, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
                  cityNightGroup.add(new THREE.Line(eg, em));
                }
                console.info('[夜景] 屋顶霓虹描边已加');
              } catch (e) {}

              // 街道赛博路灯，替掉夜景里的绿化
              let lightN = 0;
              const lightProto = P[CYB_STREET];
              if (lightProto) {
                // 放在道路中心线上，离楼中心有足够距离
                for (const L of ROAD_LINES) {
                  for (let k = GRID_LO; k <= GRID_HI; k++) {
                    const tt = (k + 0.5) * GS;
                    {
                      for (const pair of [[L, tt], [tt, L]]) {
                        if (h1(pair[0] * 3.1 + pair[1] * 7.7) > 0.50) continue;
                        // 离楼太近就跳过，分轴判定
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

              console.info('[夜景] 赛博楼群 ' + nightSpots.length + ' 栋（含预设 ' + NIGHT_PRESETS.length + '，平台+摩天楼）· ' +
                propN + ' 件楼顶配件 · ' + lightN + ' 盏街灯');
              // 装饰件各自兜底，一个失败不影响整座夜城
              try { buildNightDetails(P); } catch (e) { console.error('[night] details failed', e); }
              try { buildRobotPads(); } catch (e) { console.error('[night] pads failed', e); }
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
              // 失败后复位守卫，下次切夜景重试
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
        // 远景剪影在夜里压成深蓝灰（否则背面一大片发白）
        if (skylineGroup && skylineGroup.userData.skMats) {
          for (let i = 0; i < skylineGroup.userData.skMats.length; i++) {
            const o = skylineGroup.userData.skMats[i];
            o.mat.color.copy(o.day).lerp(o.night, NIGHT.t);
          }
        }

        const on = NIGHT.t > 0.015;
        if (nightOn && mode === 'city') { buildNightCity(); ensureNightSkyTex(); }
        updateNightVisibility();
        if (rimLight) rimLight.intensity = 0; // 白天归零，夜景分支里再赋
        // 非夜景：熄灭体块自发光、轮廓和信标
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
        // 白昼天气(CITY_DAY) ↔ 夜景 的环境混合：白昼也要每帧刷新（原来 !on 早退，白昼值来自 setMode 常量）
        const applyNightEnv = () => {
          const nt = NIGHT.t;
          const mx = (a, b) => a + (b - a) * nt;
          if (scene.fog) {
            scene.fog.near = mx(CITY_DAY.near, 20);
            scene.fog.far = mx(CITY_DAY.far, 92);
            if (scene.fog.color && scene.fog.color.setHex) {
              scene.fog.color.copy(CITY_DAY.fogCol).lerp(CITY_NIGHT_FOG, nt);
            }
          }
          sun.intensity = mx(CITY_DAY.sun, 0.14);
          hemi.intensity = mx(CITY_DAY.hemi, 0.008);
          fill.intensity = mx(CITY_DAY.fill, 0.035);
          exposureBase = mx(CITY_DAY.expo, 0.78);
          const useNightSky = !!(nightSkyTex && nt > 0.5);
          if (useNightSky !== nightSkyApplied) {
            nightSkyApplied = useNightSky;
            if (useNightSky) scene.background = nightSkyTex;
            else if (daySkyTex) scene.background = daySkyTex;
          }
          if (typeof scene.backgroundIntensity === 'number') {
            scene.backgroundIntensity = useNightSky
              ? SKY_BG * NIGHT_SKY_GAIN
              : SKY_BG * mx(CITY_DAY.sky, 0.05);
          }
        };
        if (!on) { if (NIGHT_BOTS.active) abortBotTeleport(); if (HOLO.group) HOLO.group.visible = false; applyNightEnv(); return; }

        const tt = NIGHT.time;
        // ?neonpulse=off 时亮度固定，色相仍跟随音乐
        const pulse = NEON_PULSE ? neonPulse(neonMood(), tt, AVG.loud) : NEON_PULSE_BASE;
        // 小节波：与地面呼吸同相位（phase 0 是重音），幅度 × 置信度；无音乐时恒为 1
        const barW = Math.pow(0.5 + 0.5 * Math.cos(TEMPO.phase * Math.PI * 2), 1.4);
        const barK = 1 + BAR_FX * TEMPO.conf * 0.10 * (barW * 2 - 1);
        const inten = pulse * NIGHT.t * 0.85 * barK;
        updateNightBots(dt, tt, pulse);

        for (const m of NIGHT_MAT.values()) {
          // Kenney 窗户：遮罩自发光，逐帧跟随音乐
          if (m.__win) {
            const wE = TONE.ready ? Math.max(0, Math.min(1, TONE.energy)) : 0.5;
            // 窗户霓虹色板
            const WIN_HUES = [0.5000, 0.6200, 0.7500, 0.9167, 0.1444];
            const wslot = ((m.__slot || 0) % WIN_HUES.length + WIN_HUES.length) % WIN_HUES.length;
            let wh = WIN_HUES[wslot] + Math.sin(tt * (0.10 + wE * 0.30) + wslot * 1.7) * 0.020;
            wh = wh - Math.floor(wh);
            // 同色相的楼也错开饱和度和明度
            const wsat = Math.min(0.95, 0.80 + (wslot % 3) * 0.05);
            const wlig = Math.min(0.72, 0.56 + (wslot % 2) * 0.07);
            if (m.emissive && m.emissive.setHSL) m.emissive.setHSL(wh, wsat, wlig);
            else if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
            m.emissiveIntensity = (0.45 + 0.75 * pulse) * NIGHT.t * 1.45 * barK;
            continue;
          }
          const k = (m.__emisK || 0);
          if (k <= 0) { m.emissiveIntensity = 0; continue; }
          if (m.__neon) {
            const hs = neonHSFor(m.__slot || 0, tt);
            if (m.emissive && m.emissive.setHSL) m.emissive.setHSL(hs[0], hs[1], hs[2]);
            else if (m.emissive && m.emissive.setHex) m.emissive.setHex(0xffffff);
          } else if (m.__tint && m.__baseRGB && m.emissive && m.emissive.setRGB && _tintCol) {
            // 楼体线性发出彩色光：底色乘霓虹色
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

        // 只记录情绪，颜色是连续的
        const kind = neonMood();
        if (kind !== NIGHT.mood) { NIGHT.mood = kind; console.info('[night] mood=' + kind); }

        // 独立招牌
        const signInten = (0.55 + 0.70 * pulse) * NIGHT.t * 1.75 * barK;
        for (let k = 0; k < SIGN_MATS.length; k++) {
          const mm = SIGN_MATS[k];
          if (!mm) continue;
          const hs = neonHSFor(k + 3, tt);
          if (mm.emissive && mm.emissive.setHSL) mm.emissive.setHSL(hs[0], hs[1], hs[2]);
          mm.emissiveIntensity = signInten;
        }

        // 当前真正亮着的 pen：数量归一化，pen 越多越"摊薄"，总发光量不随个数线性累加
        let activeN = 0;
        for (let pi = 0; pi < PEN.length; pi++) {
          const pp = PEN[pi];
          if (pp && pp.nightPen && pp.wrap.visible && pp.build > 0.35) activeN++;
        }
        const penGain = Math.min(1, Math.max(0.78, Math.sqrt(4 / Math.max(1, activeN))));
        const emoU = emotionU();               // 夜景 pen 也吃情绪轴：亮轻↔暗重
        const emoK = 1 + 0.35 * Math.abs(emoU); // 情绪越极端，体块发光越明显
        // 招牌、结构体块、信标、轮廓四档强度统一受 ?penglow 控制，并乘数量归一化
        const penInten = PENG * (0.55 + 0.40 * pulse) * NIGHT.t * 1.25 * barK * penGain * (1 + 0.12 * Math.abs(emoU));
        const bodyInten = PENG * (0.16 + 0.12 * pulse) * NIGHT.t * penGain * emoK;
        const beaconOp = PENG * (0.38 + 0.26 * pulse) * NIGHT.t * penGain;
        const outlineOp = PENG * (0.28 + 0.18 * pulse) * NIGHT.t * penGain;
        let beaconN = 0;
        if (penBeacon) penBeacon.visible = false;
        for (let i = 0; i < PEN.length; i++) {
          const p = PEN[i];
          if (!p || !p.nightPen) continue;

          // 招牌面板
          if (p.signMats && p.signMats.length) {
            for (let si = 0; si < p.signMats.length; si++) {
              const mm = p.signMats[si];
              const hs = neonHSFor(si + i, tt);
              if (mm.emissive && mm.emissive.setHSL) mm.emissive.setHSL(hs[0], hs[1], hs[2]);
              mm.emissiveIntensity = penInten;
            }
          }

          // 结构体块：按本 slot 的霓虹色和材质亮度发光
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

          // 轮廓线
          if (p.edges && p.edges.length) {
            const vis = outlineOp > 0.01;
            for (let ei = 0; ei < p.edges.length; ei++) {
              const e = p.edges[ei];
              if (!e || !e.mat) continue;
              e.mat.opacity = outlineOp;
              if (e.mat.color && e.mat.color.setHSL) {
                e.mat.color.setHSL(hb[0], Math.min(0.90, hb[1]), Math.min(0.55, Math.max(0.32, hb[2])));
              }
              if (e.obj) e.obj.visible = vis;
            }
          }

          // 信标：顶部光点；共享材质无法逐 pen 裁剪，用建造进度做门限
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

        // ---------- 夜景 pen 全息投影：城市上空的放大线框 + 投影光锥 ----------
        if (HOLO.group) {
          const hgeo = HOLO.wires && HOLO.wires.geometry.attributes.position;
          const showHolo = mode === 'city' && NIGHT.t > 0.05 && activeN > 0 && (HOLO.nPen | 0) > 0 && hgeo && hgeo.count > 6;
          if (showHolo) {
            HOLO.group.visible = true;
            HOLO.group.position.y = NIGHT_HOLO_Y + Math.sin(tt * 0.55) * 0.22;
            HOLO.group.rotation.y = Math.sin(tt * 0.11) * 0.22 + tt * 0.02;
            const holoOp = (0.35 + 0.22 * pulse) * NIGHT.t * PENG * penGain;
            HOLO.mat.uniforms.uTime.value = tt;
            HOLO.mat.uniforms.uOp.value = holoOp;
            if (HOLO.beamMat) {
              HOLO.beamMat.uniforms.uTime.value = tt;
              HOLO.beamMat.uniforms.uOp.value = holoOp * 0.9;
              HOLO.beamMat.uniforms.uHue.value = HOLO.mat.uniforms.uHue.value;
              HOLO.beamMat.uniforms.uSat.value = HOLO.mat.uniforms.uSat.value;
            }
            if (HOLO.ring) HOLO.ring.position.y = 1.5 + Math.sin(tt * 0.9) * 1.45;
          } else {
            HOLO.group.visible = false;
          }
        }

        // 路灯地面光斑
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

        // 探照灯：2 盏常扫，副歌增到 4 盏
        if (BEAMS.length) {
          const eRaw = Math.max(AVG.loud || 0, TONE.ready ? TONE.energy : 0.35);
          // 能量低于 0.45 时 2 盏，到 0.75 升到 4 盏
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

        // 科技轮廓光
        if (rimLight) {
          const rhs = neonHSFor(2, tt);
          if (rimLight.color && rimLight.color.setHSL) rimLight.color.setHSL(rhs[0], 0.88, 0.55);
          rimLight.intensity = 0.06 * NIGHT.t; // 只做轻微勾边，避免一侧过亮
        }

        // 环境混合收尾（与 !on 早退分支用同一套 applyNightEnv）
        applyNightEnv();
      }

      function setMode(m) {
        if (m !== 'city') cancelAllDecorEvents();     // 离开城市风：恢复正在扫描的旧楼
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

        // 城市风
        canvasGroup.visible = isCity;
        cityGroup.visible = isCity;
        penGroup.visible = isCity && nightOn;
        roadGroup.visible = isCity;
        roadDetailGroup.visible = isCity;
        carGroup.visible = isCity;
        natureGroup.visible = isCity;
        skylineGroup.visible = isCity;
        cityCloudGroup.visible = isCity;   // 夜间由 updateCityClouds 按 NIGHT.t 淡出

        // 自然风
        grassGroup.visible = isNature;
        natureBgGroup.visible = isNature;



        // 背景天空两种模式都用 sky.hdr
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
          scene.fog = new THREE.Fog(0xA9A9A3, 45, 175);   // 暖灰雾色，衔接天际
          sun.intensity = SUN_DAY;
          hemi.intensity = HEMI_DAY;
          fill.intensity = 0.60;
          exposureBase = 0.98;
          buildCity();
          buildPens();
          setModeLabel('城市风');
        } else {
          scene.fog = new THREE.Fog(0xC6C6BC, 62, 310);   // 暖灰雾，远山渐隐
          // 材质改成非金属后漫反射全开，按金属调的高光会让地面过曝
          sun.intensity = 0.90;
          hemi.intensity = 1.50;
          fill.intensity = 0.55;
          exposureBase = 0.96;
          // 天气先回到晴，再由基调驱动
          WX.near = 62; WX.far = 310; WX.sun = 0.90; WX.hemi = 1.50;
          WX.fill = 0.55; WX.expo = 0.96; WX.sky = 2.60; WX.rain = 0; WX.wind = 0.25;
          WX.fogCol.setHex(0xC6C6BC); WX.sunCol.setHex(0xFFF4E2); WX.ready = false;
          BIO.arid = 0; BIO.bloom = 0; bioMix = -1;
          buildNatureScene();
          setModeLabel('自然风');
        }

        // 阴影覆盖范围按模式设置
        {
          const SH = isCity ? 7 : 26;
          sun.shadow.camera.left = -SH;
          sun.shadow.camera.right = SH;
          sun.shadow.camera.top = SH;
          sun.shadow.camera.bottom = -SH;
          sun.shadow.camera.far = isCity ? 32 : 70; // 范围放大后近远平面也要跟上
          sun.shadow.camera.updateProjectionMatrix();
        }

        const bm = document.getElementById('b-mode');
        if (bm) bm.textContent = '返回入口';
      }

      /* 按钮 */
      // 阴影模式：PCF 和 VSM 切换；VSM 的 radius 控制柔和度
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
        // 切换阴影类型后要重建阴影贴图并重编译材质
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

      // SSAO 后处理；动态导入 addon，缺失时只警告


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
          // min/maxDistance 是归一化深度，相对 near..far
          ssaoPass.minDistance = 0.00094;
          ssaoPass.maxDistance = 0.044;
          ssaoPass.output = SSAOPass.OUTPUT.Default;
          // SSAO 的 normal/depth pass 会整场重画一遍：动物(蒙皮)与蝴蝶(实例化)体量小、
          // 对 AO 几乎无贡献，却会在这里再蒙皮/再画一次 → 该 pass 期间临时隐藏它们。
          // 原 overrideVisibility 已把它们写进 _visibilityCache，restoreVisibility() 会自动还原。
          const _ssaoOV = ssaoPass.overrideVisibility.bind(ssaoPass);
          ssaoPass.overrideVisibility = function () {
            _ssaoOV();
            for (let i = 0; i < ANIMALS.length; i++) {
              const w = ANIMALS[i] && ANIMALS[i].wrap;
              if (w) w.visible = false;
            }
            if (FAUNA.bflyInst) FAUNA.bflyInst.visible = false;
          };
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
        ssaoSuspended = false; ssaoSlowT = 0; ssaoFastT = 0; ssaoAutoTries = 0;   // 手动切换优先，清掉自动旁路状态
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
          await finishRecording('mic-off');
          stopMicInput();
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


      // 夜景开关（按钮与 URL 入口共用）
      function applyNightState(on) {
        nightOn = !!on;
        penArch = null;
        const bn = document.getElementById('b-night');
        if (bn) bn.classList.toggle('on', nightOn);
        console.info('[夜景] ' + (nightOn ? '开' : '关') + '（仅城市风生效）');
      }
      document.getElementById('b-night').addEventListener('click', () => {
        applyNightState(!nightOn);
      });

      document.getElementById('b-build').addEventListener('click', () => {
        resetAvg();                          // 重绘时平均参数归零，重新累计
        resetTone();                         // 基调也重新测定（会再次进入烟雾期）
        resetLife('重新开始');                // 年轮与生长波也回到种子
        if (srcMode === 'file' && fileBuf) {
          fileOff = 0;
          if (fileRun) playFile(); else syncFileUI();
        } else {
          buildT = 0;
          buildHoldT = 0;
        }
      });

      // 音频文件导入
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

      /* 启动 */
      syncFileUI();
      layout();
      applyQuality();
      elSharp.textContent = QUALITY[qIdx].name;

      // SSAO 默认开启；addon 缺失时自动降级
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

      // 模式选择
      function enterMode(m) {
        if (m !== 'city' && m !== 'nature') return;
        setMode(m);
      }

      /* ================= 演示参数面板 ================= */
      (function initDemo() {
        const panel = document.getElementById('demo');
        const btn = document.getElementById('b-demo');
        if (!panel || !btn) return;
        const el = id => document.getElementById(id);

        // 可「手动 / 自动」的滑块：自动时跟随音乐（值为 -1）
        const autoSliders = [
          { id: 'bloom', get: () => BLOOM_FORCE, set: v => { BLOOM_FORCE = v; }, live: () => BIO.bloom },
          { id: 'arid', get: () => ARID_FORCE, set: v => { ARID_FORCE = v; }, live: () => BIO.arid },
          { id: 'cityrain', get: () => CITY_RAIN_FORCE, set: v => { CITY_RAIN_FORCE = v; }, live: () => CITY_WX.rain },
        ];
        const plainSliders = [
          { id: 'dryveg', get: () => DRY_VEG, set: v => { DRY_VEG = v; } },
          { id: 'penglow', get: () => PENG, set: v => { PENG = v; } },
          { id: 'barfx', get: () => BAR_FX, set: v => { BAR_FX = v; } },
          { id: 'nightgnd', get: () => NIGHT_GND, set: v => { NIGHT_GND = v; } },
        ];
        const seasonHost = el('d-season');
        const seasonBtns = seasonHost ? Array.from(seasonHost.querySelectorAll('button')) : [];
        const citywxHost = el('d-citywx');
        const citywxBtns = citywxHost ? Array.from(citywxHost.querySelectorAll('button')) : [];

        // 把非默认的手动参数写回 URL（保留其它已有参数；不刷新页面）
        function syncUrl() {
          try {
            const q = new URLSearchParams(location.search);
            const put = (k, v) => { if (v === null) q.delete(k); else q.set(k, v); };
            const num = v => String(Math.round(v * 100) / 100);
            put('bloom', BLOOM_FORCE >= 0 ? num(BLOOM_FORCE) : null);
            put('arid', ARID_FORCE >= 0 ? num(ARID_FORCE) : null);
            put('season', SEASON_MODE === 'auto' ? null : SEASON_MODE);
            put('citywx', CITY_WX_FORCE === 'auto' ? null : CITY_WX_FORCE);
            put('dryveg', Math.abs(DRY_VEG - 1) > 1e-4 ? num(DRY_VEG) : null);
            put('biomewx', BIOME_WX ? null : 'off');
            put('penglow', Math.abs(PENG - 1) > 1e-4 ? num(PENG) : null);
            put('barfx', Math.abs(BAR_FX - 1) > 1e-4 ? num(BAR_FX) : null);
            put('nightgnd', Math.abs(NIGHT_GND - 1) > 1e-4 ? num(NIGHT_GND) : null);
            put('neonpulse', NEON_PULSE ? null : 'off');
            put('cityrain', CITY_RAIN_FORCE >= 0 ? num(CITY_RAIN_FORCE) : null);
            const s = q.toString();
            history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + (location.hash || ''));
          } catch (e) { /* file:// 等环境忽略 */ }
        }
        let urlT = 0;
        function scheduleUrl() { clearTimeout(urlT); urlT = setTimeout(syncUrl, 120); }

        function refreshAuto(a) {
          const sl = el('d-' + a.id), au = el('d-' + a.id + '-auto'), out = el('d-' + a.id + '-v');
          if (!sl || !au || !out) return;
          const v = a.get();
          const auto = v < 0;
          au.classList.toggle('on', auto);
          // 滑块始终可拖：拖动即转「手动」，点「自动」才交还音乐
          if (auto) {
            const lv = Math.max(0, Math.min(1, a.live() || 0));
            sl.value = String(Math.round(lv * 100));
            out.textContent = '自动 ' + lv.toFixed(2);
          } else {
            sl.value = String(Math.round(v * 100));
            out.textContent = '手动 ' + v.toFixed(2);
          }
        }
        function refreshPlain(p) {
          const sl = el('d-' + p.id), out = el('d-' + p.id + '-v');
          if (!sl) return;
          const v = p.get();
          sl.value = String(Math.round(v * 100));
          if (out) out.textContent = v.toFixed(2);
        }
        function refreshSeason() {
          for (const b of seasonBtns) b.classList.toggle('on', b.dataset.season === SEASON_MODE);
        }
        function refreshCitywx() {
          for (const b of citywxBtns) b.classList.toggle('on', b.dataset.citywx === CITY_WX_FORCE);
        }
        function refreshToggles() {
          const bx = el('d-biomewx'), np = el('d-neonpulse');
          if (bx) { bx.classList.toggle('on', BIOME_WX); bx.textContent = BIOME_WX ? '开' : '关'; }
          if (np) { np.classList.toggle('on', NEON_PULSE); np.textContent = NEON_PULSE ? '开' : '关'; }
        }
        function updateStatus() {
          const st = el('d-status');
          if (!st) return;
          const u = emotionU();
          let t = 'BIO bloom ' + (BIO.bloom || 0).toFixed(2) + ' · arid ' + (BIO.arid || 0).toFixed(2) +
            ' · 秋 ' + (SEASON.autumn || 0).toFixed(2) + ' · 冬 ' + (SEASON.winter || 0).toFixed(2) + ' · 情绪 u ' + u.toFixed(2) + ' · 欢快 ' + cheerK().toFixed(2);
          if (mode !== 'nature') t += '\n自然风群系参数需切到自然风才可见';
          else if (SEASON.winter > 0.02 && BLOOM_FORCE >= 0) t += '\n冬季 bloom 恒为 0（雪季）';
          t += '\n天气·城市 ' + CITY_DAY.kind + ' · 雨 ' + ((CITY_WX.rain || 0) * 100 | 0) +
            '% · 风 ' + (CITY_DAY.wind * 100 | 0) + '% · 雪 ' + ((CITY_WINTER || 0) * 100 | 0) + '%';
          st.textContent = t;
          const nat = el('demo-nature');
          if (nat) nat.classList.toggle('dim', mode !== 'nature');
        }
        function refreshAll() {
          for (const a of autoSliders) refreshAuto(a);
          for (const p of plainSliders) refreshPlain(p);
          refreshSeason(); refreshCitywx(); refreshToggles(); updateStatus();
        }
        function changed() { refreshAll(); scheduleUrl(); }

        for (const a of autoSliders) {
          const sl = el('d-' + a.id), au = el('d-' + a.id + '-auto');
          if (!sl || !au) continue;
          sl.addEventListener('input', () => {
            a.set(Math.max(0, Math.min(1, parseFloat(sl.value) / 100)));
            changed();
          });
          au.addEventListener('click', () => { a.set(-1); changed(); });
        }
        for (const p of plainSliders) {
          const sl = el('d-' + p.id);
          if (!sl) continue;
          sl.addEventListener('input', () => {
            p.set(Math.max(0, Math.min(2, parseFloat(sl.value) / 100)));
            changed();
          });
        }
        for (const b of seasonBtns) {
          b.addEventListener('click', () => { SEASON_MODE = b.dataset.season; changed(); });
        }
        for (const b of citywxBtns) {
          b.addEventListener('click', () => { CITY_WX_FORCE = b.dataset.citywx; changed(); });
        }
        const bx = el('d-biomewx'), np = el('d-neonpulse');
        if (bx) bx.addEventListener('click', () => { BIOME_WX = !BIOME_WX; changed(); });
        if (np) np.addEventListener('click', () => { NEON_PULSE = !NEON_PULSE; changed(); });

        // 一键预设
        const onPreset = (id, fn) => { const b = el(id); if (b) b.addEventListener('click', () => { fn(); changed(); }); };
        onPreset('d-preset-spring', () => { BLOOM_FORCE = 1; ARID_FORCE = 0; SEASON_MODE = 'off'; });
        onPreset('d-preset-autumn', () => { SEASON_MODE = 'autumn'; BLOOM_FORCE = -1; ARID_FORCE = -1; });
        onPreset('d-preset-winter', () => { SEASON_MODE = 'winter'; BLOOM_FORCE = -1; ARID_FORCE = -1; });
        onPreset('d-preset-citywinter', () => { SEASON_MODE = 'winter'; CITY_WX_FORCE = 'clear'; });
        onPreset('d-preset-arid', () => { ARID_FORCE = 1; BLOOM_FORCE = 0; SEASON_MODE = 'off'; });
        onPreset('d-preset-reset', () => {
          BLOOM_FORCE = -1; ARID_FORCE = -1; SEASON_MODE = 'auto'; CITY_WX_FORCE = 'auto';
          DRY_VEG = 1; BIOME_WX = true; PENG = 1; BAR_FX = 1; NIGHT_GND = 1;
          NEON_PULSE = true; CITY_RAIN_FORCE = -1;
        });

        function setOpen(open) {
          panel.hidden = !open;
          btn.classList.toggle('on', open);
          if (open) refreshAll();
        }
        btn.addEventListener('click', () => setOpen(panel.hidden));
        const cls = el('b-demo-close');
        if (cls) cls.addEventListener('click', () => setOpen(false));
        const bm = el('b-mode');
        if (bm) bm.addEventListener('click', () => setOpen(false));   // 回到选择页时收起面板
        window.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });
        setOpen(false);

        // 自动滑块与状态行的实时刷新
        setInterval(() => {
          if (panel.hidden) return;
          for (const a of autoSliders) if (a.get() < 0) refreshAuto(a);
          updateStatus();
        }, 300);

        globalThis.__demo = () => {
          console.info('[演示] bloom=' + (BLOOM_FORCE < 0 ? 'auto' : BLOOM_FORCE.toFixed(2)) +
            ' arid=' + (ARID_FORCE < 0 ? 'auto' : ARID_FORCE.toFixed(2)) +
            ' season=' + SEASON_MODE +
            ' | BIO bloom=' + (BIO.bloom || 0).toFixed(2) + ' arid=' + (BIO.arid || 0).toFixed(2) +
            ' winter=' + (SEASON.winter || 0).toFixed(2) + ' autumn=' + (SEASON.autumn || 0).toFixed(2) +
            ' cheer=' + cheerK().toFixed(2) +
            ' | PENG=' + PENG + ' BAR_FX=' + BAR_FX + ' NIGHT_GND=' + NIGHT_GND +
            ' NEON_PULSE=' + NEON_PULSE + ' | DRY_VEG=' + DRY_VEG + ' BIOME_WX=' + BIOME_WX +
            ' CITY_RAIN_FORCE=' + CITY_RAIN_FORCE + ' CITY_WX_FORCE=' + CITY_WX_FORCE +
            ' cityKind=' + CITY_DAY.kind + ' | panel=' + (panel.hidden ? 'closed' : 'open') +
            ' | LIFE growth=' + LIFE.growth.toFixed(3) + ' energy=' + LIFE.energy.toFixed(2) +
            ' pulse=' + LIFE.pulse.toFixed(2) + ' beats=' + LIFE.events + ' trees=' + audioTreeAmt.toFixed(2));
        };
      })();

      // 返回入口页（index.html：三张唱片卡）
      document.getElementById('b-mode').addEventListener('click', async () => {
        await finishRecording('leave');
        location.href = 'index.html';
      });
      // 往期绘卷入口：带上当前风景（与入口页 ?mode= 同词表）
      document.getElementById('b-past').addEventListener('click', async () => {
        await finishRecording('to-archive');
        const pm = mode === 'nature' ? 'nature' : (nightOn ? 'city-night' : 'city-day');
        location.href = 'past_page.html?mode=' + pm;
      });

      // ---- URL 入口：?mode=city-day | city-night | nature（入口页 index.html 三张唱片卡）----
      // 旧的双卡选择页已移除：没有 mode 参数时默认进入城市白昼
      (function enterFromUrl() {
        const raw = new URLSearchParams(location.search).get('mode');
        const v = (raw || 'city-day').toLowerCase().replace(/_/g, '-');
        let m = 'city', night = false;
        if (v === 'nature') m = 'nature';
        else if (v === 'city-night' || v === 'night') { m = 'city'; night = true; }
        else if (v === 'city' || v === 'city-day' || v === 'day') m = 'city';
        else { console.warn('[入口] 未知 mode：' + raw + '，按 city-day 进入'); m = 'city'; }
        if (night) applyNightState(true);
        enterMode(m);
        console.info('[入口] mode=' + v);
      })();

      window.addEventListener('pagehide', function () { if (recState) finishRecording('pagehide'); });
      loadReplayFromUrl().catch(function (e) { console.warn('[回放] 初始化失败', e); });

      requestAnimationFrame(drawScene);

    })();
