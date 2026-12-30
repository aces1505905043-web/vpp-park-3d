import * as THREE from 'three';

export interface FacadeTextureSet {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface StorageContainerTextureSet {
  sideMap: THREE.CanvasTexture;
  frontMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for procedural texture.');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 8,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic PRNG so procedural architectural details stay visually consistent */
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

/**
 * Clone a cached CanvasTexture with independent UV repeat & optional rotation.
 * Shares the underlying HTMLCanvasElement image data so GPU memory overhead stays minimal.
 */
export function cloneTextureWithRepeat(
  source: THREE.CanvasTexture,
  repeatX: number,
  repeatY: number,
  rotation = 0,
): THREE.CanvasTexture {
  const cloned = source.clone();
  cloned.colorSpace = source.colorSpace;
  cloned.wrapS = THREE.RepeatWrapping;
  cloned.wrapT = THREE.RepeatWrapping;
  cloned.repeat.set(repeatX, repeatY);
  cloned.rotation = rotation;
  cloned.center.set(0.5, 0.5);
  cloned.anisotropy = source.anisotropy;
  cloned.needsUpdate = true;
  return cloned;
}

let officeFacadeCache: FacadeTextureSet | null = null;
let industrialFacadeCache: FacadeTextureSet | null = null;
let solarPanelCache: PbrTextureSet | null = null;
let asphalt4LaneCache: PbrTextureSet | null = null;
let asphalt2LaneCache: PbrTextureSet | null = null;
let crosswalkCache: THREE.CanvasTexture | null = null;
let plazaPaverCache: PbrTextureSet | null = null;
let concreteGroundCache: PbrTextureSet | null = null;
let storageContainerCache: StorageContainerTextureSet | null = null;

/**
 * 1. 现代办公玻璃幕墙竖向灰白格栅纹理（日间立面 + 夜间暖黄亮窗 emissiveMap + roughnessMap）
 * 适用于 1# 西南转角综合楼与 2#/3# 现代办公研发立面。
 */
export function getOfficeFacadeTextures(): FacadeTextureSet {
  if (officeFacadeCache) return officeFacadeCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cEmi, ctxEmi] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(1017);

  // Base light architectural aluminum cladding
  ctxMap.fillStyle = '#dde3ea';
  ctxMap.fillRect(0, 0, W, H);
  ctxEmi.fillStyle = '#000000';
  ctxEmi.fillRect(0, 0, W, H);
  // Roughness base (~0.48 painted aluminum)
  ctxRgh.fillStyle = '#7a7a7a';
  ctxRgh.fillRect(0, 0, W, H);

  const floors = 4;
  const bays = 8;
  const floorH = H / floors;
  const bayW = W / bays;
  const spandrelH = Math.round(floorH * 0.24);
  const glassTopOffset = Math.round(floorH * 0.14);
  const glassH = floorH - spandrelH;

  for (let f = 0; f < floors; f++) {
    const fy = f * floorH;

    // Horizontal aluminum spandrel band with subtle vertical highlight gradient
    const spGrad = ctxMap.createLinearGradient(0, fy, 0, fy + spandrelH);
    spGrad.addColorStop(0, '#eef2f6');
    spGrad.addColorStop(0.55, '#dde3ea');
    spGrad.addColorStop(1, '#c7d0db');
    ctxMap.fillStyle = spGrad;
    ctxMap.fillRect(0, fy, W, glassTopOffset);
    ctxMap.fillRect(0, fy + glassTopOffset + glassH, W, floorH - glassTopOffset - glassH);

    // Subtle recessed shadow line under floor slab
    ctxMap.fillStyle = '#9aa6b5';
    ctxMap.fillRect(0, fy + glassTopOffset - 3, W, 3);

    // Spandrel roughness (~0.52)
    ctxRgh.fillStyle = '#858585';
    ctxRgh.fillRect(0, fy, W, glassTopOffset);
    ctxRgh.fillRect(0, fy + glassTopOffset + glassH, W, floorH - glassTopOffset - glassH);

    for (let b = 0; b < bays; b++) {
      const bx = b * bayW;
      const mullionW = 14;
      const gx = bx + mullionW * 0.5;
      const gw = bayW - mullionW;
      const gy = fy + glassTopOffset;

      // Subtle glass reflection gradient (sky blue-slate)
      const tintShift = (rand() - 0.5) * 14;
      const gGrad = ctxMap.createLinearGradient(gx, gy, gx + gw * 0.35, gy + glassH);
      gGrad.addColorStop(0, `rgb(${Math.round(62 + tintShift)}, ${Math.round(86 + tintShift)}, ${Math.round(112 + tintShift)})`);
      gGrad.addColorStop(0.45, `rgb(${Math.round(45 + tintShift)}, ${Math.round(64 + tintShift)}, ${Math.round(86 + tintShift)})`);
      gGrad.addColorStop(1, `rgb(${Math.round(32 + tintShift)}, ${Math.round(46 + tintShift)}, ${Math.round(65 + tintShift)})`);
      ctxMap.fillStyle = gGrad;
      ctxMap.fillRect(gx, gy, gw, glassH);

      // Subtle diagonal architectural reflection streak on glass
      ctxMap.fillStyle = 'rgba(215, 234, 252, 0.08)';
      ctxMap.beginPath();
      ctxMap.moveTo(gx, gy);
      ctxMap.lineTo(gx + gw * 0.65, gy);
      ctxMap.lineTo(gx + gw * 0.25, gy + glassH);
      ctxMap.lineTo(gx, gy + glassH);
      ctxMap.closePath();
      ctxMap.fill();

      // Subtle interior floor ceiling silhouette hint behind glass
      ctxMap.fillStyle = 'rgba(18, 26, 38, 0.28)';
      ctxMap.fillRect(gx + 2, gy + glassH * 0.72, gw - 4, glassH * 0.28);

      // Fine vertical silver architectural louver fin inside each bay
      ctxMap.fillStyle = 'rgba(226, 232, 240, 0.42)';
      ctxMap.fillRect(gx + gw * 0.5 - 1.5, gy, 3, glassH);

      // Thin dark gasket border around glass
      ctxMap.strokeStyle = '#202a36';
      ctxMap.lineWidth = 2;
      ctxMap.strokeRect(gx + 1, gy + 1, gw - 2, glassH - 2);

      // Glass roughness (~0.14 glossy)
      ctxRgh.fillStyle = '#242424';
      ctxRgh.fillRect(gx + 2, gy + 2, gw - 4, glassH - 4);

      // Vertical prominent white-gray fin mullion between bays
      const finGrad = ctxMap.createLinearGradient(bx, 0, bx + mullionW, 0);
      finGrad.addColorStop(0, '#c2cbd6');
      finGrad.addColorStop(0.35, '#f2f5f9');
      finGrad.addColorStop(0.7, '#dce3ec');
      finGrad.addColorStop(1, '#9ca8b8');
      ctxMap.fillStyle = finGrad;
      ctxMap.fillRect(bx - mullionW * 0.5, fy, mullionW, floorH);
      ctxRgh.fillStyle = '#686868';
      ctxRgh.fillRect(bx - mullionW * 0.5, fy, mullionW, floorH);

      // Nighttime warm lit office windows (natural occupancy ~58%)
      const litRoll = rand();
      if (litRoll > 0.42) {
        const brightness = litRoll > 0.72 ? 1.0 : 0.62;
        const warmTint = rand() > 0.35;
        const eGrad = ctxEmi.createLinearGradient(gx, gy, gx, gy + glassH);
        if (warmTint) {
          eGrad.addColorStop(0, `rgba(255, 232, 178, ${(0.95 * brightness).toFixed(2)})`);
          eGrad.addColorStop(0.65, `rgba(255, 206, 128, ${(0.82 * brightness).toFixed(2)})`);
          eGrad.addColorStop(1, `rgba(184, 134, 72, ${(0.45 * brightness).toFixed(2)})`);
        } else {
          eGrad.addColorStop(0, `rgba(246, 240, 220, ${(0.9 * brightness).toFixed(2)})`);
          eGrad.addColorStop(0.65, `rgba(222, 212, 185, ${(0.74 * brightness).toFixed(2)})`);
          eGrad.addColorStop(1, `rgba(145, 136, 118, ${(0.38 * brightness).toFixed(2)})`);
        }
        ctxEmi.fillStyle = eGrad;
        ctxEmi.fillRect(gx + 3, gy + 3, gw - 6, glassH - 6);

        // Soft interior ceiling light bars & blinds silhouette
        ctxEmi.fillStyle = 'rgba(0, 0, 0, 0.25)';
        ctxEmi.fillRect(gx + 3, gy + glassH * 0.74, gw - 6, glassH * 0.24);
        ctxEmi.fillStyle = '#000000';
        ctxEmi.fillRect(gx + gw * 0.5 - 2, gy, 4, glassH);
      }
    }
  }

  officeFacadeCache = {
    map: configureTexture(cMap, true, 1, 1, 8),
    emissiveMap: configureTexture(cEmi, true, 1, 1, 4),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return officeFacadeCache;
}

/**
 * 2. 现代工业厂房灰白混凝土 + 深灰大窗立面纹理（日间 + 夜间亮窗 emissiveMap + roughnessMap）
 * 适用于 4#～8# 标准智能制造厂房与 2#/3# 建筑实墙面。
 */
export function getIndustrialFacadeTextures(): FacadeTextureSet {
  if (industrialFacadeCache) return industrialFacadeCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cEmi, ctxEmi] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(2049);

  // Clean light off-white architectural precast panel base
  ctxMap.fillStyle = '#e6ebf0';
  ctxMap.fillRect(0, 0, W, H);
  ctxEmi.fillStyle = '#000000';
  ctxEmi.fillRect(0, 0, W, H);
  // Concrete matte roughness (~0.76)
  ctxRgh.fillStyle = '#c2c2c2';
  ctxRgh.fillRect(0, 0, W, H);

  // Subtle precast concrete panel horizontal seams & subtle tonal texture
  const panelRows = 16;
  const rowH = H / panelRows;
  for (let r = 0; r < panelRows; r++) {
    const shade = Math.round(228 + (rand() - 0.5) * 8);
    ctxMap.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 8})`;
    ctxMap.fillRect(0, r * rowH, W, rowH - 2);
    ctxMap.fillStyle = '#cbd3dd';
    ctxMap.fillRect(0, (r + 1) * rowH - 2, W, 2);
  }

  // Lower dark-gray concrete architectural plinth (bottom 14%)
  const plinthY = Math.round(H * 0.86);
  ctxMap.fillStyle = '#bfc8d3';
  ctxMap.fillRect(0, plinthY, W, H - plinthY);
  ctxMap.fillStyle = '#9aa6b4';
  ctxMap.fillRect(0, plinthY, W, 4);

  // Top parapet accent trim band
  ctxMap.fillStyle = '#475569';
  ctxMap.fillRect(0, 0, W, 26);
  ctxMap.fillStyle = '#94a3b8';
  ctxMap.fillRect(0, 26, W, 5);

  // Structural vertical pilasters (4 structural bays)
  const bays = 4;
  const bayW = W / bays;
  const pilasterW = 24;

  // 3 horizontal industrial ribbon-window tiers
  const tiers = [
    { y: 112, h: 175 },
    { y: 392, h: 175 },
    { y: 668, h: 150 },
  ];

  for (let b = 0; b < bays; b++) {
    const bx = b * bayW;

    // Pilaster column
    const pGrad = ctxMap.createLinearGradient(bx, 0, bx + pilasterW, 0);
    pGrad.addColorStop(0, '#cfd7e0');
    pGrad.addColorStop(0.4, '#eef2f6');
    pGrad.addColorStop(1, '#bcc6d2');
    ctxMap.fillStyle = pGrad;
    ctxMap.fillRect(bx, 31, pilasterW, H - 31);

    // Subtle dark architectural vertical shadow frame beside pilaster
    ctxMap.fillStyle = 'rgba(71, 85, 105, 0.16)';
    ctxMap.fillRect(bx + pilasterW, 31, 6, H - 31);

    for (let t = 0; t < tiers.length; t++) {
      const { y, h } = tiers[t];
      const wx = bx + pilasterW + 16;
      const ww = bayW - pilasterW - 32;

      // Dark anthracite outer window frame
      ctxMap.fillStyle = '#2d3748';
      ctxMap.fillRect(wx - 5, y - 5, ww + 10, h + 10);

      // Deep cool-slate industrial glass pane
      const wGrad = ctxMap.createLinearGradient(wx, y, wx, y + h);
      wGrad.addColorStop(0, '#364659');
      wGrad.addColorStop(0.5, '#273545');
      wGrad.addColorStop(1, '#1d2836');
      ctxMap.fillStyle = wGrad;
      ctxMap.fillRect(wx, y, ww, h);

      // Glossy window roughness (~0.18)
      ctxRgh.fillStyle = '#2e2e2e';
      ctxRgh.fillRect(wx, y, ww, h);

      // 3 sub-panes per bay with dark aluminum mullions
      const subPanes = 3;
      const subW = ww / subPanes;
      for (let s = 0; s < subPanes; s++) {
        const sx = wx + s * subW;
        if (s > 0) {
          ctxMap.fillStyle = '#3f4c5e';
          ctxMap.fillRect(sx - 3, y, 6, h);
          ctxRgh.fillStyle = '#808080';
          ctxRgh.fillRect(sx - 3, y, 6, h);
        }

        // Subtle sky reflection band on upper glass
        ctxMap.fillStyle = 'rgba(195, 220, 245, 0.09)';
        ctxMap.fillRect(sx + 4, y + 4, subW - 8, h * 0.32);

        // Nighttime workshop lighting (~50% shift bays active)
        const litChance = t === 2 ? 0.56 : 0.44;
        if (rand() < litChance) {
          const glow = ctxEmi.createLinearGradient(sx, y, sx, y + h);
          glow.addColorStop(0, 'rgba(255, 238, 196, 0.92)');
          glow.addColorStop(0.6, 'rgba(255, 214, 145, 0.72)');
          glow.addColorStop(1, 'rgba(196, 152, 92, 0.35)');
          ctxEmi.fillStyle = glow;
          ctxEmi.fillRect(sx + 4, y + 4, subW - 8, h - 8);
        }
      }

      // Horizontal transom mullion
      ctxMap.fillStyle = '#384556';
      ctxMap.fillRect(wx, y + Math.round(h * 0.34), ww, 5);
      ctxEmi.fillStyle = '#000000';
      ctxEmi.fillRect(wx, y + Math.round(h * 0.34), ww, 6);

      // Aluminum windowsill highlight
      ctxMap.fillStyle = '#eef2f6';
      ctxMap.fillRect(wx - 6, y + h + 5, ww + 12, 5);
    }
  }

  industrialFacadeCache = {
    map: configureTexture(cMap, true, 1, 1, 8),
    emissiveMap: configureTexture(cEmi, true, 1, 1, 4),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return industrialFacadeCache;
}

/**
 * 3. 高清单晶硅光伏板平铺贴图（深蓝黑电池片阵格 + 精细白色汇流栅线 + 铝合金框架缝 + 配套 roughnessMap）
 * 单个纹理瓦片代表 2 列 × 4 行共 8 块 690Wp 半片单晶硅光伏组件（对应现实尺寸约 4.6m × 4.6m）。
 * 可被楼顶大面片阳光棚及 SolarChargingStation 车棚直接复用！
 */
export function getSolarPanelTextures(): PbrTextureSet {
  if (solarPanelCache) return solarPanelCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(6900);

  // Dark inter-panel mounting gap
  ctxMap.fillStyle = '#090e17';
  ctxMap.fillRect(0, 0, W, H);
  // Gap is very matte (~0.88)
  ctxRgh.fillStyle = '#e0e0e0';
  ctxRgh.fillRect(0, 0, W, H);

  const modCols = 2;
  const modRows = 4;
  const modW = W / modCols;
  const modH = H / modRows;
  const gap = 8;
  const frameW = 7;

  for (let mr = 0; mr < modRows; mr++) {
    for (let mc = 0; mc < modCols; mc++) {
      const mx = mc * modW + gap * 0.5;
      const my = mr * modH + gap * 0.5;
      const mw = modW - gap;
      const mh = modH - gap;

      // Anodized silver-gray aluminum module frame
      const fGrad = ctxMap.createLinearGradient(mx, my, mx + mw, my + mh);
      fGrad.addColorStop(0, '#b5c1ce');
      fGrad.addColorStop(0.5, '#96a5b5');
      fGrad.addColorStop(1, '#7c8b9c');
      ctxMap.fillStyle = fGrad;
      ctxMap.fillRect(mx, my, mw, mh);

      // Aluminum frame roughness (~0.52)
      ctxRgh.fillStyle = '#858585';
      ctxRgh.fillRect(mx, my, mw, mh);

      // Inner tempered glass silicon area
      const ix = mx + frameW;
      const iy = my + frameW;
      const iw = mw - frameW * 2;
      const ih = mh - frameW * 2;

      // White backsheet shows cleanly through fine cell spacing
      ctxMap.fillStyle = '#d9e3ee';
      ctxMap.fillRect(ix, iy, iw, ih);

      // Glass wafer surface is glossy (~0.16) so sunny sky reflects nicely
      ctxRgh.fillStyle = '#282828';
      ctxRgh.fillRect(ix, iy, iw, ih);

      // Half-cut monocrystalline cells: 12 cols × 6 rows per module
      const cellCols = 12;
      const cellRows = 6;
      const cellW = iw / cellCols;
      const cellH = ih / cellRows;

      for (let cr = 0; cr < cellRows; cr++) {
        for (let cc = 0; cc < cellCols; cc++) {
          const cx = ix + cc * cellW + 1.2;
          const cy = iy + cr * cellH + 1.2;
          const cw = cellW - 2.4;
          const ch = cellH - 2.4;

          // Subtle monocrystalline deep sapphire-navy tonal variation
          const shift = Math.round((rand() - 0.5) * 10);
          const cellGrad = ctxMap.createLinearGradient(cx, cy, cx + cw, cy + ch);
          cellGrad.addColorStop(0, `rgb(${13 + shift}, ${28 + shift}, ${56 + shift})`);
          cellGrad.addColorStop(0.5, `rgb(${10 + shift}, ${22 + shift}, ${46 + shift})`);
          cellGrad.addColorStop(1, `rgb(${16 + shift}, ${33 + shift}, ${64 + shift})`);
          ctxMap.fillStyle = cellGrad;

          // Octagonal chamfered monocrystalline wafer corners (subtle white diamonds)
          const cut = 2.6;
          ctxMap.beginPath();
          ctxMap.moveTo(cx + cut, cy);
          ctxMap.lineTo(cx + cw - cut, cy);
          ctxMap.lineTo(cx + cw, cy + cut);
          ctxMap.lineTo(cx + cw, cy + ch - cut);
          ctxMap.lineTo(cx + cw - cut, cy + ch);
          ctxMap.lineTo(cx + cut, cy + ch);
          ctxMap.lineTo(cx, cy + ch - cut);
          ctxMap.lineTo(cx, cy + cut);
          ctxMap.closePath();
          ctxMap.fill();

          // Fine multi-busbar silver lines across each silicon cell
          ctxMap.fillStyle = 'rgba(205, 224, 245, 0.36)';
          ctxMap.fillRect(cx + cw * 0.25, cy, 0.8, ch);
          ctxMap.fillRect(cx + cw * 0.5, cy, 0.8, ch);
          ctxMap.fillRect(cx + cw * 0.75, cy, 0.8, ch);
        }
      }

      // Half-cut center horizontal collector busbar strip
      ctxMap.fillStyle = 'rgba(220, 232, 245, 0.65)';
      ctxMap.fillRect(ix, iy + ih * 0.5 - 1.5, iw, 3);

      // Subtle glass sheen diagonal across the module
      const sheen = ctxMap.createLinearGradient(ix, iy, ix + iw, iy + ih);
      sheen.addColorStop(0, 'rgba(180, 215, 255, 0.11)');
      sheen.addColorStop(0.42, 'rgba(180, 215, 255, 0.0)');
      sheen.addColorStop(1, 'rgba(120, 175, 245, 0.07)');
      ctxMap.fillStyle = sheen;
      ctxMap.fillRect(ix, iy, iw, ih);
    }
  }

  solarPanelCache = {
    map: configureTexture(cMap, true, 1, 1, 12),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 8),
  };
  return solarPanelCache;
}

/**
 * 按光伏大面片实际尺寸（米）创建独立 repeat 的单晶硅光伏纹理对。
 * 每个基础瓦片覆盖约 4.6m × 4.6m（2×4 块 690Wp 组件），让任意尺寸屋顶/车棚面片均呈清晰规整晶格。
 */
export function createTiledSolarTextures(widthMeters: number, depthMeters: number): PbrTextureSet {
  const base = getSolarPanelTextures();
  const tileMeters = 4.6;
  const rx = Math.max(1, Math.round((widthMeters / tileMeters) * 2) / 2);
  const ry = Math.max(1, Math.round((depthMeters / tileMeters) * 2) / 2);
  return {
    map: cloneTextureWithRepeat(base.map, rx, ry),
    roughnessMap: cloneTextureWithRepeat(base.roughnessMap, rx, ry),
  };
}

function buildAsphaltTexture(lanes: 4 | 2): PbrTextureSet {
  const W = 512;
  const H = 512;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(lanes === 4 ? 4404 : 2202);

  // Dark refined charcoal asphalt base
  ctxMap.fillStyle = '#333942';
  ctxMap.fillRect(0, 0, W, H);
  // Asphalt roughness base (~0.80)
  ctxRgh.fillStyle = '#cccccc';
  ctxRgh.fillRect(0, 0, W, H);

  // Subtle mineral aggregate speckle
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(rand() * W);
    const y = Math.floor(rand() * H);
    const s = rand() > 0.85 ? 2 : 1;
    const v = Math.round(42 + rand() * 30);
    ctxMap.fillStyle = `rgb(${v}, ${v + 4}, ${v + 9})`;
    ctxMap.fillRect(x, y, s, s);

    const rv = Math.round(175 + rand() * 55);
    ctxRgh.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
    ctxRgh.fillRect(x, y, s, s);
  }

  // Subtle tire-wear tracks (slightly smoother roughness so rain gleams realistically along lanes)
  const trackPositions =
    lanes === 4 ? [0.16, 0.36, 0.64, 0.84] : [0.28, 0.72];
  for (const pos of trackPositions) {
    const tx = W * pos;
    const tGrad = ctxMap.createLinearGradient(tx - 26, 0, tx + 26, 0);
    tGrad.addColorStop(0, 'rgba(25, 30, 36, 0)');
    tGrad.addColorStop(0.5, 'rgba(22, 26, 32, 0.24)');
    tGrad.addColorStop(1, 'rgba(25, 30, 36, 0)');
    ctxMap.fillStyle = tGrad;
    ctxMap.fillRect(tx - 26, 0, 52, H);

    const rGrad = ctxRgh.createLinearGradient(tx - 26, 0, tx + 26, 0);
    rGrad.addColorStop(0, 'rgba(120, 120, 120, 0)');
    rGrad.addColorStop(0.5, 'rgba(115, 115, 115, 0.45)');
    rGrad.addColorStop(1, 'rgba(120, 120, 120, 0)');
    ctxRgh.fillStyle = rGrad;
    ctxRgh.fillRect(tx - 26, 0, 52, H);
  }

  // Outer solid white shoulder lines
  ctxMap.fillStyle = '#e7edf5';
  const edgeOffset = lanes === 4 ? 18 : 16;
  ctxMap.fillRect(edgeOffset, 0, 6, H);
  ctxMap.fillRect(W - edgeOffset - 6, 0, 6, H);

  if (lanes === 4) {
    // Double yellow municipal center divider
    ctxMap.fillStyle = '#eab308';
    ctxMap.fillRect(W * 0.5 - 8, 0, 5, H);
    ctxMap.fillRect(W * 0.5 + 3, 0, 5, H);

    // Dashed white lane lines at 25% and 75%
    ctxMap.fillStyle = '#eef3f9';
    const dashLen = 112;
    const gapLen = 144;
    for (let y = 24; y < H; y += dashLen + gapLen) {
      ctxMap.fillRect(W * 0.26 - 3, y, 6, dashLen);
      ctxMap.fillRect(W * 0.74 - 3, y, 6, dashLen);
    }
  } else {
    // Internal 2-lane park road: dashed white center line
    ctxMap.fillStyle = '#e2e8f0';
    const dashLen = 100;
    const gapLen = 156;
    for (let y = 30; y < H; y += dashLen + gapLen) {
      ctxMap.fillRect(W * 0.5 - 3, y, 6, dashLen);
    }
  }

  return {
    map: configureTexture(cMap, true, 1, 1, 8),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
}

/**
 * 4A. 柏油市政四车道标线贴图（双黄中心线 + 双向虚白车道线 + 边缘白实线 + 轮胎磨光粗糙度图）
 * 纹理中道路方向沿 V（纵轴）延伸，放置于水平 Plane 时可按道路朝向旋转并设置 repeatY。
 */
export function getAsphaltRoadTextures(lanes: 4 | 2 = 4): PbrTextureSet {
  if (lanes === 4) {
    if (!asphalt4LaneCache) asphalt4LaneCache = buildAsphaltTexture(4);
    return asphalt4LaneCache;
  }
  if (!asphalt2LaneCache) asphalt2LaneCache = buildAsphaltTexture(2);
  return asphalt2LaneCache;
}

/**
 * 4B. 市政路口白色斑马线透明贴图（直接叠贴在路口沥青之上，零穿模闪烁）
 */
export function getCrosswalkTexture(): THREE.CanvasTexture {
  if (crosswalkCache) return crosswalkCache;

  const W = 512;
  const H = 256;
  const [canvas, ctx] = createCanvas(W, H);
  ctx.clearRect(0, 0, W, H);

  const stripes = 8;
  const step = W / stripes;
  const barW = step * 0.52;

  for (let i = 0; i < stripes; i++) {
    const x = i * step + (step - barW) * 0.5;
    ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
    ctx.fillRect(x, 22, barW, H - 44);
  }

  const tex = configureTexture(canvas, true, 1, 1, 8);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  crosswalkCache = tex;
  return crosswalkCache;
}

/**
 * 4C. 现代广场花岗岩地砖贴图（1# 西南门户广场 & 2# 光储充广场）
 */
export function getPlazaPaverTextures(): PbrTextureSet {
  if (plazaPaverCache) return plazaPaverCache;

  const W = 512;
  const H = 512;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(8812);

  // Clean mortar background
  ctxMap.fillStyle = '#b4bec9';
  ctxMap.fillRect(0, 0, W, H);
  ctxRgh.fillStyle = '#d8d8d8';
  ctxRgh.fillRect(0, 0, W, H);

  const rows = 8;
  const cols = 4;
  const tileW = W / cols;
  const tileH = H / rows;
  const joint = 3;

  for (let r = 0; r < rows; r++) {
    const stagger = (r % 2) * (tileW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const tx = c * tileW + stagger;
      const ty = r * tileH;
      const baseVal = Math.round(212 + (rand() - 0.5) * 18);
      const warm = rand() > 0.5 ? 2 : -1;
      ctxMap.fillStyle = `rgb(${baseVal + warm}, ${baseVal + 3}, ${baseVal + 6})`;
      ctxMap.fillRect(tx + joint * 0.5, ty + joint * 0.5, tileW - joint, tileH - joint);

      // Stone roughness variation (~0.62..0.74)
      const rv = Math.round(158 + rand() * 34);
      ctxRgh.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      ctxRgh.fillRect(tx + joint * 0.5, ty + joint * 0.5, tileW - joint, tileH - joint);
    }
  }

  plazaPaverCache = {
    map: configureTexture(cMap, true, 1, 1, 8),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return plazaPaverCache;
}

/**
 * 4D. 园区硬化浅灰混凝土地面贴图（伸缩缝格网，柔和耐看）
 */
export function getConcreteGroundTextures(): PbrTextureSet {
  if (concreteGroundCache) return concreteGroundCache;

  const W = 512;
  const H = 512;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(9901);

  ctxMap.fillStyle = '#cfd6de';
  ctxMap.fillRect(0, 0, W, H);
  ctxRgh.fillStyle = '#d4d4d4';
  ctxRgh.fillRect(0, 0, W, H);

  // Fine subtle noise
  for (let i = 0; i < 3200; i++) {
    const x = Math.floor(rand() * W);
    const y = Math.floor(rand() * H);
    const v = Math.round(198 + rand() * 20);
    ctxMap.fillStyle = `rgb(${v}, ${v + 4}, ${v + 8})`;
    ctxMap.fillRect(x, y, 2, 2);
  }

  // Expansion joint grid (4x4 slabs)
  const step = W / 4;
  ctxMap.strokeStyle = 'rgba(130, 142, 158, 0.36)';
  ctxMap.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctxMap.beginPath();
    ctxMap.moveTo(i * step, 0);
    ctxMap.lineTo(i * step, H);
    ctxMap.stroke();

    ctxMap.beginPath();
    ctxMap.moveTo(0, i * step);
    ctxMap.lineTo(W, i * step);
    ctxMap.stroke();
  }

  concreteGroundCache = {
    map: configureTexture(cMap, true, 1, 1, 8),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return concreteGroundCache;
}

/**
 * 5. 地上液冷储能集装箱纹理（工业灰白外壳 + 青蓝新能源装饰条 + 金属百叶散热面板 + 柜门缝线）
 */
export function getStorageContainerTextures(): StorageContainerTextureSet {
  if (storageContainerCache) return storageContainerCache;

  const W = 1024;
  const H = 512;
  const [cSide, ctxSide] = createCanvas(W, H);
  const [cFront, ctxFront] = createCanvas(512, 512);
  const [cRgh, ctxRgh] = createCanvas(W, H);

  // --- Side Elevation (long side of 20ft liquid-cooled BESS container) ---
  const bodyGrad = ctxSide.createLinearGradient(0, 0, 0, H);
  bodyGrad.addColorStop(0, '#f3f6fa');
  bodyGrad.addColorStop(0.75, '#e5ebf2');
  bodyGrad.addColorStop(1, '#d3dce6');
  ctxSide.fillStyle = bodyGrad;
  ctxSide.fillRect(0, 0, W, H);

  // Painted industrial steel roughness (~0.42)
  ctxRgh.fillStyle = '#6c6c6c';
  ctxRgh.fillRect(0, 0, W, H);

  // Dark anthracite structural base & top frame rail
  ctxSide.fillStyle = '#334155';
  ctxSide.fillRect(0, 0, W, 24);
  ctxSide.fillRect(0, H - 30, W, 30);
  ctxRgh.fillStyle = '#909090';
  ctxRgh.fillRect(0, 0, W, 24);
  ctxRgh.fillRect(0, H - 30, W, 30);

  // Signature cyan-blue + emerald energy fascia stripes along upper panel
  ctxSide.fillStyle = '#0ea5e9';
  ctxSide.fillRect(28, 46, W - 56, 22);
  ctxSide.fillStyle = '#10b981';
  ctxSide.fillRect(28, 72, (W - 56) * 0.42, 8);
  ctxRgh.fillStyle = '#484848';
  ctxRgh.fillRect(28, 46, W - 56, 34);

  // 4 segmented liquid-cooling battery bay doors with vertical seams & recessed handles
  const doors = 4;
  const doorMargin = 32;
  const doorAreaW = W - doorMargin * 2;
  const doorW = doorAreaW / doors;

  for (let d = 0; d < doors; d++) {
    const dx = doorMargin + d * doorW + 6;
    const dy = 104;
    const dw = doorW - 12;
    const dh = H - 156;

    // Subtle inset panel border
    ctxSide.strokeStyle = '#94a3b8';
    ctxSide.lineWidth = 3;
    ctxSide.strokeRect(dx, dy, dw, dh);

    // Subtle vertical ribbing inside upper door
    ctxSide.fillStyle = 'rgba(148, 163, 184, 0.16)';
    for (let rx = dx + 14; rx < dx + dw - 14; rx += 18) {
      ctxSide.fillRect(rx, dy + 12, 4, dh * 0.42);
    }

    // Metallic dark louvered ventilation grille (百叶散热面板) on lower portion
    const lx = dx + 16;
    const ly = dy + Math.round(dh * 0.56);
    const lw = dw - 32;
    const lh = Math.round(dh * 0.34);

    ctxSide.fillStyle = '#1e293b';
    ctxSide.fillRect(lx, ly, lw, lh);
    ctxRgh.fillStyle = '#c8c8c8';
    ctxRgh.fillRect(lx, ly, lw, lh);

    // Horizontal louver slats
    for (let sy = ly + 6; sy < ly + lh - 4; sy += 9) {
      ctxSide.fillStyle = '#64748b';
      ctxSide.fillRect(lx + 4, sy, lw - 8, 3);
      ctxSide.fillStyle = '#0f172a';
      ctxSide.fillRect(lx + 4, sy + 3, lw - 8, 2);
    }

    // Vertical stainless door lock handle
    ctxSide.fillStyle = '#475569';
    ctxSide.fillRect(dx + dw - 20, dy + dh * 0.36, 7, 36);
  }

  // Subtle high-voltage safety badge on right end
  ctxSide.fillStyle = '#f59e0b';
  ctxSide.beginPath();
  ctxSide.moveTo(W - 86, 122);
  ctxSide.lineTo(W - 66, 156);
  ctxSide.lineTo(W - 106, 156);
  ctxSide.closePath();
  ctxSide.fill();
  ctxSide.strokeStyle = '#1e293b';
  ctxSide.lineWidth = 2.5;
  ctxSide.stroke();

  // --- Front Elevation (control cabinet + ventilation grille, leaves room for 3D glowing SOC bar) ---
  const fGrad = ctxFront.createLinearGradient(0, 0, 0, 512);
  fGrad.addColorStop(0, '#f3f6fa');
  fGrad.addColorStop(1, '#dce4ee');
  ctxFront.fillStyle = fGrad;
  ctxFront.fillRect(0, 0, 512, 512);

  ctxFront.fillStyle = '#334155';
  ctxFront.fillRect(0, 0, 512, 26);
  ctxFront.fillRect(0, 480, 512, 32);

  // Cyan/emerald header accent bar
  ctxFront.fillStyle = '#0ea5e9';
  ctxFront.fillRect(26, 46, 460, 22);
  ctxFront.fillStyle = '#10b981';
  ctxFront.fillRect(26, 72, 230, 8);

  // Dark control recess frame (left side) & liquid-cooling louver grille (right side)
  ctxFront.fillStyle = '#1e293b';
  ctxFront.fillRect(42, 118, 176, 260);
  ctxFront.strokeStyle = '#94a3b8';
  ctxFront.lineWidth = 4;
  ctxFront.strokeRect(42, 118, 176, 260);

  // Louver panel on right
  ctxFront.fillStyle = '#1e293b';
  ctxFront.fillRect(248, 118, 222, 310);
  for (let sy = 128; sy < 420; sy += 11) {
    ctxFront.fillStyle = '#64748b';
    ctxFront.fillRect(256, sy, 206, 4);
  }

  storageContainerCache = {
    sideMap: configureTexture(cSide, true, 1, 1, 8),
    frontMap: configureTexture(cFront, true, 1, 1, 8),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return storageContainerCache;
}
