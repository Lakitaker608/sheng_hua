# hdri/ — 星夜 HDRI 素材

全部来自 [Poly Haven](https://polyhaven.com/hdris/night)，授权 **CC0 1.0**（可商用、无需署名、可修改）。
本目录下是 **2K** 版本（Web 实时场景够用）；需要更高精度可把链接里的 `2k` 换成 `4k` / `8k`。

| 文件 | 画面 | 体积 | 适合 |
|---|---|---|---|
| `kloppenheim_02_puresky_2k.hdr` | 月晕 + 密星 + 银河，**纯天空无地面** | 5.3 MB | 首选默认天空盒；暗部有月光方向感 |
| `satara_night_no_lamps_2k.hdr` | 银河 + 低对比星空，已去掉村灯 | 7.1 MB | 最"纯"的星夜；不会引入杂散暖光 |
| `dikhololo_night_2k.hdr` | 银河 + 草原/树剪影，低对比 | 6.7 MB | Poly Haven 下载量最高（66 万），带地平线 |
| `qwantani_night_puresky_2k.hdr` | 银河 + 低对比，纯天空 | 5.2 MB | 暗色场景打底，环境光最柔和 |

## 直接下载链接（换分辨率只改 `2k`）

```
https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/kloppenheim_02_puresky_2k.hdr
https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/kloppenheim_02_puresky_4k.hdr
```

页面：`https://polyhaven.com/a/kloppenheim_02_puresky`（其余同理）

## three.js 用法

```js
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

// 夜景必须开 ACES，否则月亮和星星会发灰
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();

new RGBELoader().load('hdri/kloppenheim_02_puresky_2k.hdr', (hdr) => {
  const env = pmrem.fromEquirectangular(hdr).texture;

  scene.background = env;            // 当天空盒
  scene.environment = env;           // 当环境光照（PBR 材质会反射星星）

  // 夜景常用：轻微雾 + 压暗
  scene.fog = new THREE.FogExp2(0x05060a, 0.012);

  hdr.dispose();
  pmrem.dispose();
});
```

### 夜景调参建议

| 参数 | 建议值 | 原因 |
|---|---|---|
| `toneMappingExposure` | 0.8–1.2 | 星夜 HDRI 本身很暗，太高会过曝月亮 |
| `scene.environmentIntensity`（r163+） | 1.5–3 | 环境光偏弱，需要提亮才能看清建筑暗部 |
| `fog` 颜色 | 取 HDRI 地平线色 | 天空与雾不接缝 |
| `backgroundBlurriness` | 0–0.1 | 纯天空款不需要模糊；带地面的款可轻微模糊做远景 |

## 其它候选（未下载）

| 名称 | 特点 | 页面 |
|---|---|---|
| `kloppenheim_02` | 带草地地平线版，有月光投影方向 | https://polyhaven.com/a/kloppenheim_02 |
| `satara_night` | 带村灯的星夜，高对比暖光 | https://polyhaven.com/a/satara_night |
| `rogland_clear_night` | 沙漠银河，低对比（34 万下载） | https://polyhaven.com/a/rogland_clear_night |
| `rogland_moonlit_night` | 月光下的沙漠，高对比 | https://polyhaven.com/a/rogland_moonlit_night |
| `clarens_night_02` | 月光山丘 + 星空 | https://polyhaven.com/a/clarens_night_02 |
| `qwantani_moonrise_puresky` | 月出 + 清晰星点 | https://polyhaven.com/a/qwantani_moonrise_puresky |

## 注意

- 本目录约 24 MB。`sky.hdr` / `studio.hdr` 已在版本库里，但若不想再增大仓库，可把 `hdri/` 加入 `.gitignore`。
- 纯天空（`*_puresky`）没有地面，不会贡献地面反射；带地面的款会把地平线一起带进环境贴图。
