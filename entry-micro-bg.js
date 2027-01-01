/* 入口页 04 · 微观秘境 —— 整页暗色流动背景
   一张覆盖全视口的 WebGL 画布：深林绿流体 / 墨色菌丝 / 微光琥珀。
   只在第 4 张激活时渲染；其它页保持归藏入口的纸色。 */
import * as THREE from 'three';

const canvas = document.getElementById('micro-flow');
if (canvas) {
  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: false,
      powerPreference: 'low-power',
      stencil: false,
      depth: false,
    });
  } catch (e) {
    console.warn('[微观秘境] 流动背景启动失败，保留纯色暗底。', e && e.message);
  }

  if (renderer) {
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.Camera();

    const uniforms = {
      uTime: { value: 12.0 },
      uRes: { value: new THREE.Vector2(1, 1) },
      uPointer: { value: new THREE.Vector2(0.5, 0.5) },
    };

    const vertex = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `;

    const fragment = `
      precision highp float;
      varying vec2 vUv;
      uniform vec2 uRes;
      uniform float uTime;
      uniform vec2 uPointer;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.7);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          s += a * noise(p);
          p = p * 2.03 + vec2(11.3, 7.1);
          a *= 0.5;
        }
        return s;
      }

      void main() {
        vec2 uv = vUv;
        float aspect = uRes.x / uRes.y;
        vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
        vec2 ptr = (uPointer - 0.5) * vec2(aspect, 1.0);
        p += ptr * 0.032;

        float t = uTime * 0.052;
        p += vec2(t * 0.034, -t * 0.019);

        vec2 q = vec2(
          fbm(p * 1.42 + vec2(0.0, t)),
          fbm(p * 1.42 + vec2(5.2, -t * 1.1))
        );
        vec2 r = vec2(
          fbm(p * 1.75 + 1.8 * q + vec2(2.7, 8.1) + t * 0.7),
          fbm(p * 1.75 + 1.8 * q + vec2(7.3, 1.8) - t * 0.6)
        );
        float f = fbm(p * 1.04 + 2.15 * r + vec2(0.9, 0.4));
        float f2 = fbm(p * 2.9 + 1.45 * r + vec2(1.6, 5.4) + t * 0.5);

        vec3 c0 = vec3(0.017, 0.032, 0.021);
        vec3 c1 = vec3(0.052, 0.096, 0.060);
        vec3 c2 = vec3(0.170, 0.228, 0.122);
        vec3 col = mix(c0, c1, smoothstep(0.20, 0.78, f));

        float ridge = smoothstep(0.44, 0.86, f2 + 0.20 * q.x);
        col = mix(col, c2, ridge * 0.52);

        // muted rose drift on one flank
        float rose = smoothstep(0.57, 0.92, fbm(p * 1.12 + vec2(4.6, 1.2) + 1.35 * q));
        col = mix(col, vec3(0.36, 0.17, 0.18), rose * 0.40);

        // amber light finding its way through
        float amber = smoothstep(0.59, 0.93, fbm(p * 1.30 + vec2(-3.1, 3.8) - 1.1 * r + t * 0.22));
        col = mix(col, vec3(0.49, 0.33, 0.16), amber * 0.36);

        // thin filaments — the flow reads as living contours, not blur
        float lines = abs(fract(f * 12.5 + f2 * 2.0 - uTime * 0.021) - 0.5);
        float filament = smoothstep(0.072, 0.0, lines);
        col += vec3(0.25, 0.185, 0.097) * filament * (0.17 + 0.27 * ridge);

        // soft key wash from the upper right
        float wash = smoothstep(1.35, 0.15, length(p - vec2(0.40, 0.20)));
        col *= 0.55 + 0.45 * wash;

        // vignette; darker at the corners, but keep text areas in a steady range
        float vig = smoothstep(1.30, 0.22, length(p * vec2(0.78, 1.0)));
        col *= 0.58 + 0.42 * vig;

        // pointer lamp
        float lamp = exp(-dot(p - ptr, p - ptr) * 5.0);
        col += vec3(0.060, 0.048, 0.023) * lamp;

        // fine analog grain
        float grain = hash21(gl_FragCoord.xy + floor(uTime * 9.0) * vec2(1.7, 3.1));
        col += (grain - 0.5) * 0.018;

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader: fragment,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    scene.add(quad);

    const pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
    window.addEventListener('pointermove', e => {
      pointer.tx = e.clientX / Math.max(1, window.innerWidth);
      pointer.ty = 1 - e.clientY / Math.max(1, window.innerHeight);
    }, { passive: true });

    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let active = false;
    let time = 12.0;
    let last = performance.now();
    let quality = 1;

    function resize() {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const dpr = w < 700 ? 0.85 : Math.min(1.25, window.devicePixelRatio || 1);
      quality = dpr;
      renderer.setPixelRatio(1);
      renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false);
      uniforms.uRes.value.set(w * dpr, h * dpr);
      if (active && reduce) {
        uniforms.uTime.value = time;
        renderer.render(scene, camera);
      }
    }
    window.addEventListener('resize', resize);

    function draw(now) {
      const on = document.body.dataset.slide === '3';
      if (on !== active) {
        active = on;
        last = now;
        if (active) {
          // start softly, without jumping from an arbitrary phase
          if (reduce) { uniforms.uTime.value = time; renderer.render(scene, camera); }
        }
      }
      if (!active) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;

      pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 2.2);
      pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 2.2);
      uniforms.uPointer.value.set(pointer.x, pointer.y);

      if (reduce) return;
      time += dt;
      uniforms.uTime.value = time;
      renderer.render(scene, camera);
    }

    function tick(now) {
      draw(now);
      requestAnimationFrame(tick);
    }

    resize();
    // Optional debug hook for design QA.
    window.__microFlow = { uniforms, renderer, scene, camera, resize, material };
    requestAnimationFrame(tick);
  }
}
