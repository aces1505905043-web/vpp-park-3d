import * as THREE from 'three';

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for fx texture.');
  }
  return [canvas, ctx];
}

function finalizeGlowTexture(canvas: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic PRNG for procedural lunar maria & craters */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let headlightGlowCache: THREE.CanvasTexture | null = null;
let taillightGlowCache: THREE.CanvasTexture | null = null;
let moonSurfaceCache: THREE.CanvasTexture | null = null;
let moonHaloCache: THREE.CanvasTexture | null = null;

/**
 * 1. 暖白前照灯柔边径向渐隐光晕贴图（256×256）
 * - 用于车辆地面轻量化投射光晕（AdditiveBlending + depthWrite: false）
 * - 边缘 100% 透明自然渐隐，绝无任何长方形硬边
 * - 纹理 V 轴下方靠车头（发射端较亮、双灯交叠），上方为向前柔和散开的暖白扇形光晕
 */
export function getHeadlightGlowTexture(): THREE.CanvasTexture {
  if (headlightGlowCache) return headlightGlowCache;

  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  // Layer 1: 主柔光椭圆（偏前散射，四周留足 15% 全透明余量确保零硬边）
  ctx.save();
  ctx.translate(S * 0.5, S * 0.56);
  ctx.scale(0.92, 1.0);
  const mainGrad = ctx.createRadialGradient(0, 8, 2, 0, -6, S * 0.42);
  mainGrad.addColorStop(0.0, 'rgba(255, 250, 232, 0.72)');
  mainGrad.addColorStop(0.24, 'rgba(255, 243, 210, 0.44)');
  mainGrad.addColorStop(0.55, 'rgba(255, 234, 186, 0.16)');
  mainGrad.addColorStop(0.82, 'rgba(255, 228, 170, 0.03)');
  mainGrad.addColorStop(1.0, 'rgba(255, 228, 170, 0.0)');
  ctx.fillStyle = mainGrad;
  ctx.beginPath();
  ctx.arc(0, -6, S * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Layer 2: 左右双前大灯柔焦光束叠加（模拟真实双透镜近光灯路面投影）
  const beamOffsets = [-34, 34];
  for (let i = 0; i < beamOffsets.length; i += 1) {
    const ox = beamOffsets[i];
    ctx.save();
    ctx.translate(S * 0.5 + ox, S * 0.64);
    ctx.rotate(ox < 0 ? -0.1 : 0.1);
    ctx.scale(0.62, 1.18);
    const beamGrad = ctx.createRadialGradient(0, 10, 2, 0, -14, S * 0.34);
    beamGrad.addColorStop(0.0, 'rgba(255, 253, 240, 0.68)');
    beamGrad.addColorStop(0.28, 'rgba(255, 246, 218, 0.34)');
    beamGrad.addColorStop(0.62, 'rgba(255, 236, 192, 0.09)');
    beamGrad.addColorStop(1.0, 'rgba(255, 236, 192, 0.0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.arc(0, -14, S * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Layer 3: 安全径向边缘羽化遮罩（保证贴片四边像素 alpha 严格为 0）
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createRadialGradient(S * 0.5, S * 0.52, S * 0.18, S * 0.5, S * 0.52, S * 0.47);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(0.68, 'rgba(255,255,255,0.92)');
  maskGrad.addColorStop(0.9, 'rgba(255,255,255,0.22)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'source-over';

  headlightGlowCache = finalizeGlowTexture(canvas, false);
  return headlightGlowCache;
}

/**
 * 2. 柔和深红尾灯光晕贴图（256×256）
 * - 横向椭圆柔边径向渐隐，贴合贯穿式圆角尾灯与路面泛红倒影
 * - 边缘 100% 透明，刹车时仅需轻调材质 opacity 即可呈现自然制动光晕
 */
export function getTaillightGlowTexture(): THREE.CanvasTexture {
  if (taillightGlowCache) return taillightGlowCache;

  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  // 主深红柔和椭圆泛光
  ctx.save();
  ctx.translate(S * 0.5, S * 0.5);
  ctx.scale(1.12, 0.72);
  const baseGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, S * 0.4);
  baseGrad.addColorStop(0.0, 'rgba(255, 92, 92, 0.76)');
  baseGrad.addColorStop(0.28, 'rgba(239, 68, 68, 0.44)');
  baseGrad.addColorStop(0.62, 'rgba(185, 28, 28, 0.14)');
  baseGrad.addColorStop(0.88, 'rgba(153, 27, 27, 0.02)');
  baseGrad.addColorStop(1.0, 'rgba(153, 27, 27, 0.0)');
  ctx.fillStyle = baseGrad;
  ctx.beginPath();
  ctx.arc(0, 0, S * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 左右尾灯主光源软核
  const tailOffsets = [-46, 46];
  for (let i = 0; i < tailOffsets.length; i += 1) {
    const ox = tailOffsets[i];
    const sideGrad = ctx.createRadialGradient(
      S * 0.5 + ox,
      S * 0.5,
      2,
      S * 0.5 + ox,
      S * 0.5,
      S * 0.22
    );
    sideGrad.addColorStop(0.0, 'rgba(255, 132, 132, 0.62)');
    sideGrad.addColorStop(0.45, 'rgba(220, 38, 38, 0.22)');
    sideGrad.addColorStop(1.0, 'rgba(220, 38, 38, 0.0)');
    ctx.fillStyle = sideGrad;
    ctx.beginPath();
    ctx.arc(S * 0.5 + ox, S * 0.5, S * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  // 边缘严格归零羽化
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createRadialGradient(S * 0.5, S * 0.5, S * 0.14, S * 0.5, S * 0.5, S * 0.47);
  maskGrad.addColorStop(0.0, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(0.7, 'rgba(255,255,255,0.88)');
  maskGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'source-over';

  taillightGlowCache = finalizeGlowTexture(canvas, false);
  return taillightGlowCache;
}

/**
 * 3. 程序化写实月面与月海纹理（512×256 等距圆柱投影，适配 SphereGeometry）
 * - 还原浅银灰月陆、静海/雨海/风暴洋/澄海/危海柔和明暗斑驳质感，以及辐射纹环形山
 */
export function getMoonSurfaceTexture(): THREE.CanvasTexture {
  if (moonSurfaceCache) return moonSurfaceCache;

  const W = 512;
  const H = 256;
  const [canvas, ctx] = createCanvas(W, H);
  const rand = mulberry32(20260815);

  // 月陆基底（带微弱两极渐暗的自然球面调性）
  const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
  baseGrad.addColorStop(0.0, '#c8d1de');
  baseGrad.addColorStop(0.22, '#e2e8f2');
  baseGrad.addColorStop(0.5, '#eaeff7');
  baseGrad.addColorStop(0.78, '#dfe6f1');
  baseGrad.addColorStop(1.0, '#c4cddb');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // 柔和月壤大尺度云状起伏
  for (let i = 0; i < 95; i += 1) {
    const cx = rand() * W;
    const cy = 22 + rand() * (H - 44);
    const r = 14 + rand() * 38;
    const bright = rand() > 0.48;
    const alpha = 0.03 + rand() * 0.05;
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, bright ? `rgba(252,254,255,${alpha})` : `rgba(148,160,180,${alpha})`);
    g.addColorStop(1, 'rgba(180,190,205,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 经典月海分布（围绕正面经度 u≈0.5 居中，潮汐锁定面向园区）
  const maria: Array<[number, number, number, number, number]> = [
    // [uNorm, vNorm, rx, ry, darkness]
    [0.44, 0.38, 42, 30, 0.34], // 雨海 Mare Imbrium
    [0.37, 0.48, 36, 38, 0.30], // 风暴洋 Oceanus Procellarum
    [0.54, 0.40, 28, 22, 0.31], // 澄海 Mare Serenitatis
    [0.57, 0.52, 30, 24, 0.34], // 静海 Mare Tranquillitatis
    [0.62, 0.58, 22, 18, 0.28], // 丰富海 Mare Fecunditatis
    [0.65, 0.44, 15, 13, 0.33], // 危海 Mare Crisium
    [0.46, 0.59, 25, 18, 0.26], // 云海 Mare Nubium
    [0.51, 0.31, 32, 14, 0.24], // 冷海 Mare Frigoris
    // 背面辅助柔和月海斑块
    [0.14, 0.45, 34, 24, 0.22],
    [0.86, 0.50, 32, 26, 0.23],
  ];

  for (let i = 0; i < maria.length; i += 1) {
    const [uNorm, vNorm, rx, ry, dark] = maria[i];
    const mx = uNorm * W;
    const my = vNorm * H;
    // 多团偏心柔和叠加形成自然不规则海岸线
    for (let k = 0; k < 4; k += 1) {
      const ox = (rand() - 0.5) * rx * 0.45;
      const oy = (rand() - 0.5) * ry * 0.45;
      const krx = rx * (0.65 + rand() * 0.45);
      const kry = ry * (0.65 + rand() * 0.45);
      ctx.save();
      ctx.translate(mx + ox, my + oy);
      ctx.scale(1, kry / krx);
      const mg = ctx.createRadialGradient(0, 0, krx * 0.12, 0, 0, krx);
      mg.addColorStop(0.0, `rgba(108, 120, 142, ${(dark * 0.62).toFixed(3)})`);
      mg.addColorStop(0.55, `rgba(124, 136, 158, ${(dark * 0.42).toFixed(3)})`);
      mg.addColorStop(1.0, 'rgba(136, 148, 170, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(0, 0, krx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 柔和环形山与亮陨石坑（第谷坑、哥白尼坑及随机细坑）
  const heroCraters: Array<[number, number, number, number]> = [
    [0.49, 0.74, 9.5, 0.34], // 第谷坑 Tycho（明亮辐射纹）
    [0.43, 0.49, 7.5, 0.28], // 哥白尼坑 Copernicus
    [0.37, 0.51, 5.5, 0.22], // 开普勒坑 Kepler
  ];
  for (let i = 0; i < heroCraters.length; i += 1) {
    const [uN, vN, r, rayAlpha] = heroCraters[i];
    const cx = uN * W;
    const cy = vN * H;
    // 辐射亮纹
    const rays = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 4.4);
    rays.addColorStop(0, `rgba(255, 255, 255, ${rayAlpha})`);
    rays.addColorStop(0.35, `rgba(240, 246, 255, ${(rayAlpha * 0.38).toFixed(3)})`);
    rays.addColorStop(1, 'rgba(240, 246, 255, 0)');
    ctx.fillStyle = rays;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 4.4, 0, Math.PI * 2);
    ctx.fill();

    // 浅暗坑底 + 微亮坑缘
    ctx.fillStyle = 'rgba(128, 140, 160, 0.28)';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(248, 251, 255, 0.48)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.75, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 细腻小环形山纹理
  for (let i = 0; i < 160; i += 1) {
    const cx = rand() * W;
    const cy = 18 + rand() * (H - 36);
    const r = 1.5 + rand() * 4.8;
    ctx.fillStyle = `rgba(116, 128, 148, ${(0.08 + rand() * 0.14).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(248, 250, 255, ${(0.08 + rand() * 0.14).toFixed(3)})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx - r * 0.18, cy - r * 0.18, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  moonSurfaceCache = finalizeGlowTexture(canvas, true);
  return moonSurfaceCache;
}

/**
 * 4. 银白色径向渐隐月晕光圈贴图（256×256）
 * - 搭配面向相机的透明平面 + AdditiveBlending，在晴夜呈现通透银白光华、多云呈现朦胧月晕
 */
export function getMoonHaloTexture(): THREE.CanvasTexture {
  if (moonHaloCache) return moonHaloCache;

  const S = 256;
  const [canvas, ctx] = createCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  const cx = S * 0.5;
  const cy = S * 0.5;

  // 核心银白柔晕
  const inner = ctx.createRadialGradient(cx, cy, 6, cx, cy, S * 0.48);
  inner.addColorStop(0.0, 'rgba(244, 249, 255, 0.88)');
  inner.addColorStop(0.18, 'rgba(224, 238, 255, 0.52)');
  inner.addColorStop(0.38, 'rgba(191, 219, 254, 0.22)');
  inner.addColorStop(0.62, 'rgba(165, 200, 248, 0.08)');
  inner.addColorStop(0.76, 'rgba(186, 216, 255, 0.055)'); // 微妙冰晶大气外晕环
  inner.addColorStop(0.88, 'rgba(165, 200, 248, 0.015)');
  inner.addColorStop(1.0, 'rgba(165, 200, 248, 0.0)');
  ctx.fillStyle = inner;
  ctx.beginPath();
  ctx.arc(cx, cy, S * 0.48, 0, Math.PI * 2);
  ctx.fill();

  moonHaloCache = finalizeGlowTexture(canvas, false);
  return moonHaloCache;
}
