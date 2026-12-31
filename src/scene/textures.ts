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
let industrialGableCache: FacadeTextureSet | null = null;
let solarPanelCache: PbrTextureSet | null = null;
let asphalt4LaneCache: PbrTextureSet | null = null;
let asphalt2LaneCache: PbrTextureSet | null = null;
let crosswalkCache: THREE.CanvasTexture | null = null;
let plazaPaverCache: PbrTextureSet | null = null;
let concreteGroundCache: PbrTextureSet | null = null;
let storageContainerCache: StorageContainerTextureSet | null = null;

/**
 * 1. 现代办公研发立面纹理（3 层竖向浅灰白格栅 + 深蓝灰玻璃幕墙 + 夜间暖黄亮窗）
 * 严格还原原图 1# 钝角折线综合楼与 2#/3# 竖向浅灰白格栅幕墙质感。
 */
export function getOfficeFacadeTextures(): FacadeTextureSet {
  if (officeFacadeCache) return officeFacadeCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cEmi, ctxEmi] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(1017);

  // Light architectural off-white aluminum base
  ctxMap.fillStyle = '#e5ebf2';
  ctxMap.fillRect(0, 0, W, H);
  ctxEmi.fillStyle = '#000000';
  ctxEmi.fillRect(0, 0, W, H);
  // Painted aluminum roughness (~0.46)
  ctxRgh.fillStyle = '#757575';
  ctxRgh.fillRect(0, 0, W, H);

  // 3 distinct floors (top parapet + 3F + 2F + taller 1F lobby plinth)
  const floorSpecs = [
    { y: 42, h: 300, isGround: false },
    { y: 342, h: 308, isGround: false },
    { y: 650, h: 356, isGround: true },
  ];

  // Top crisp aluminum cornice band
  const topGrad = ctxMap.createLinearGradient(0, 0, 0, 42);
  topGrad.addColorStop(0, '#f4f7fb');
  topGrad.addColorStop(0.7, '#e2e8f0');
  topGrad.addColorStop(1, '#b6c2d0');
  ctxMap.fillStyle = topGrad;
  ctxMap.fillRect(0, 0, W, 42);
  ctxMap.fillStyle = '#64748b';
  ctxMap.fillRect(0, 40, W, 3);

  // Ground dark stone base plinth
  ctxMap.fillStyle = '#9aa6b5';
  ctxMap.fillRect(0, H - 18, W, 18);

  const bays = 10; // Dense architectural vertical fin rhythm matching reference aerial
  const bayW = W / bays;

  for (let f = 0; f < floorSpecs.length; f++) {
    const spec = floorSpecs[f];
    const spandrelTop = spec.isGround ? 24 : 36;
    const spandrelBot = spec.isGround ? 14 : 30;
    const gy = spec.y + spandrelTop;
    const gh = spec.h - spandrelTop - spandrelBot;

    // Horizontal aluminum spandrel band
    const spGrad = ctxMap.createLinearGradient(0, spec.y, 0, gy);
    spGrad.addColorStop(0, '#f1f5f9');
    spGrad.addColorStop(0.6, '#dde4ec');
    spGrad.addColorStop(1, '#c3cdd9');
    ctxMap.fillStyle = spGrad;
    ctxMap.fillRect(0, spec.y, W, spandrelTop);
    ctxMap.fillRect(0, gy + gh, W, spandrelBot);

    // Shadow reveal right above glass
    ctxMap.fillStyle = '#7e8c9e';
    ctxMap.fillRect(0, gy - 4, W, 4);

    // Spandrel roughness
    ctxRgh.fillStyle = '#828282';
    ctxRgh.fillRect(0, spec.y, W, spandrelTop);
    ctxRgh.fillRect(0, gy + gh, W, spandrelBot);

    for (let b = 0; b < bays; b++) {
      const bx = b * bayW;
      const finW = 18;
      const gx = bx + finW * 0.5;
      const gw = bayW - finW;

      // Deep blue-slate architectural curtain glass
      const tintShift = (rand() - 0.5) * 12;
      const gGrad = ctxMap.createLinearGradient(gx, gy, gx + gw * 0.4, gy + gh);
      gGrad.addColorStop(
        0,
        `rgb(${Math.round(52 + tintShift)}, ${Math.round(76 + tintShift)}, ${Math.round(104 + tintShift)})`,
      );
      gGrad.addColorStop(
        0.48,
        `rgb(${Math.round(36 + tintShift)}, ${Math.round(54 + tintShift)}, ${Math.round(78 + tintShift)})`,
      );
      gGrad.addColorStop(
        1,
        `rgb(${Math.round(24 + tintShift)}, ${Math.round(38 + tintShift)}, ${Math.round(56 + tintShift)})`,
      );
      ctxMap.fillStyle = gGrad;
      ctxMap.fillRect(gx, gy, gw, gh);

      // Subtle sky reflection diagonal streak
      ctxMap.fillStyle = 'rgba(215, 236, 255, 0.11)';
      ctxMap.beginPath();
      ctxMap.moveTo(gx, gy);
      ctxMap.lineTo(gx + gw * 0.68, gy);
      ctxMap.lineTo(gx + gw * 0.22, gy + gh);
      ctxMap.lineTo(gx, gy + gh);
      ctxMap.closePath();
      ctxMap.fill();

      // Interior slab depth shadow at lower third
      ctxMap.fillStyle = 'rgba(15, 23, 36, 0.30)';
      ctxMap.fillRect(gx + 2, gy + gh * 0.72, gw - 4, gh * 0.28);

      // Secondary fine vertical silver mullion inside bay
      ctxMap.fillStyle = 'rgba(226, 234, 244, 0.48)';
      ctxMap.fillRect(gx + gw * 0.5 - 1.5, gy, 3, gh);

      // Dark thermal gasket border
      ctxMap.strokeStyle = '#1b2430';
      ctxMap.lineWidth = 2;
      ctxMap.strokeRect(gx + 1, gy + 1, gw - 2, gh - 2);

      // Glossy glass roughness (~0.13)
      ctxRgh.fillStyle = '#222222';
      ctxRgh.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);

      // Prominent light-gray vertical louver fin column
      const finGrad = ctxMap.createLinearGradient(bx - finW * 0.5, 0, bx + finW * 0.5, 0);
      finGrad.addColorStop(0, '#bcc7d4');
      finGrad.addColorStop(0.32, '#f8fafc');
      finGrad.addColorStop(0.68, '#e2e8f0');
      finGrad.addColorStop(1, '#94a3b8');
      ctxMap.fillStyle = finGrad;
      ctxMap.fillRect(bx - finW * 0.5, spec.y, finW, spec.h);
      ctxRgh.fillStyle = '#686868';
      ctxRgh.fillRect(bx - finW * 0.5, spec.y, finW, spec.h);

      // Nighttime warm amber-gold lit office windows (~62% natural occupancy)
      const litRoll = rand();
      if (litRoll > 0.38) {
        const brightness = litRoll > 0.74 ? 1.0 : 0.68;
        const warmTint = rand() > 0.3;
        const eGrad = ctxEmi.createLinearGradient(gx, gy, gx, gy + gh);
        if (warmTint) {
          eGrad.addColorStop(0, `rgba(255, 234, 180, ${(0.96 * brightness).toFixed(2)})`);
          eGrad.addColorStop(0.62, `rgba(255, 204, 122, ${(0.84 * brightness).toFixed(2)})`);
          eGrad.addColorStop(1, `rgba(190, 138, 70, ${(0.44 * brightness).toFixed(2)})`);
        } else {
          eGrad.addColorStop(0, `rgba(248, 242, 224, ${(0.92 * brightness).toFixed(2)})`);
          eGrad.addColorStop(0.62, `rgba(225, 214, 188, ${(0.76 * brightness).toFixed(2)})`);
          eGrad.addColorStop(1, `rgba(150, 140, 120, ${(0.38 * brightness).toFixed(2)})`);
        }
        ctxEmi.fillStyle = eGrad;
        ctxEmi.fillRect(gx + 3, gy + 3, gw - 6, gh - 6);

        // Interior blinds & central mullion mask
        ctxEmi.fillStyle = 'rgba(0, 0, 0, 0.24)';
        ctxEmi.fillRect(gx + 3, gy + gh * 0.74, gw - 6, gh * 0.24);
        ctxEmi.fillStyle = '#000000';
        ctxEmi.fillRect(gx + gw * 0.5 - 2, gy, 4, gh);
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
 * 2A. 现代工业厂房长边立面纹理（浅灰白混凝土框架/女儿墙 + 侧面连续大窗带 + 柱网韵律 + 夜间车间暖光）
 * 适用于 4#～8# 厂房与 3# 建筑南北长边立面。
 */
export function getIndustrialFacadeTextures(): FacadeTextureSet {
  if (industrialFacadeCache) return industrialFacadeCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cEmi, ctxEmi] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(2049);

  // Clean light architectural gray-white precast frame base
  ctxMap.fillStyle = '#e7ecf2';
  ctxMap.fillRect(0, 0, W, H);
  ctxEmi.fillStyle = '#000000';
  ctxEmi.fillRect(0, 0, W, H);
  // Matte architectural precast concrete (~0.78)
  ctxRgh.fillStyle = '#c6c6c6';
  ctxRgh.fillRect(0, 0, W, H);

  // Subtle horizontal architectural precast seams
  const panelRows = 16;
  const rowH = H / panelRows;
  for (let r = 0; r < panelRows; r++) {
    const shade = Math.round(230 + (rand() - 0.5) * 7);
    ctxMap.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 8})`;
    ctxMap.fillRect(0, r * rowH, W, rowH - 2);
    ctxMap.fillStyle = '#cfd7e1';
    ctxMap.fillRect(0, (r + 1) * rowH - 2, W, 2);
  }

  // Deep charcoal architectural recess band behind ribbon windows (matching reference aerial contrast)
  ctxMap.fillStyle = '#434f60';
  ctxMap.fillRect(0, 126, W, 262);
  ctxMap.fillRect(0, 504, W, 268);

  // Top parapet cap & fascia trim
  ctxMap.fillStyle = '#3f4c5e';
  ctxMap.fillRect(0, 0, W, 24);
  ctxMap.fillStyle = '#f1f5f9';
  ctxMap.fillRect(0, 24, W, 22);
  ctxMap.fillStyle = '#b4c0ce';
  ctxMap.fillRect(0, 46, W, 5);

  // Mid-height white-gray horizontal concrete floor beam separating upper/lower ribbon windows
  const midBeamGrad = ctxMap.createLinearGradient(0, 388, 0, 504);
  midBeamGrad.addColorStop(0, '#f3f6fa');
  midBeamGrad.addColorStop(0.65, '#e2e8f0');
  midBeamGrad.addColorStop(1, '#c5cfdb');
  ctxMap.fillStyle = midBeamGrad;
  ctxMap.fillRect(0, 388, W, 116);

  // Lower architectural plinth & subtle shadow groove
  ctxMap.fillStyle = '#cfd7e0';
  ctxMap.fillRect(0, 868, W, H - 868);
  ctxMap.fillStyle = '#9aa6b5';
  ctxMap.fillRect(0, 868, W, 5);

  // Structural light-gray concrete pilasters (4 clean structural bays)
  const bays = 4;
  const bayW = W / bays;
  const pilasterW = 30;

  // 2 generous continuous industrial ribbon-window tiers
  const tiers = [
    { y: 146, h: 222 },
    { y: 524, h: 228 },
  ];

  for (let b = 0; b < bays; b++) {
    const bx = b * bayW;

    // Prominent light off-white vertical structural pilaster
    const pGrad = ctxMap.createLinearGradient(bx, 0, bx + pilasterW, 0);
    pGrad.addColorStop(0, '#cfd7e2');
    pGrad.addColorStop(0.35, '#f5f8fc');
    pGrad.addColorStop(0.75, '#e2e8f0');
    pGrad.addColorStop(1, '#b6c2d0');
    ctxMap.fillStyle = pGrad;
    ctxMap.fillRect(bx, 24, pilasterW, H - 24);
    ctxRgh.fillStyle = '#b4b4b4';
    ctxRgh.fillRect(bx, 24, pilasterW, H - 24);

    // Architectural drop shadow beside pilaster
    ctxMap.fillStyle = 'rgba(30, 41, 59, 0.22)';
    ctxMap.fillRect(bx + pilasterW, 46, 7, H - 46);

    for (let t = 0; t < tiers.length; t++) {
      const { y, h } = tiers[t];
      const wx = bx + pilasterW + 10;
      const ww = bayW - pilasterW - 20;

      // Dark anthracite outer aluminum frame
      ctxMap.fillStyle = '#25303f';
      ctxMap.fillRect(wx - 5, y - 5, ww + 10, h + 10);

      // Deep cool-slate industrial glass
      const wGrad = ctxMap.createLinearGradient(wx, y, wx, y + h);
      wGrad.addColorStop(0, '#334457');
      wGrad.addColorStop(0.5, '#243242');
      wGrad.addColorStop(1, '#192432');
      ctxMap.fillStyle = wGrad;
      ctxMap.fillRect(wx, y, ww, h);

      // Glossy glass roughness (~0.16)
      ctxRgh.fillStyle = '#292929';
      ctxRgh.fillRect(wx, y, ww, h);

      // 4 crisp vertical panes per structural bay
      const subPanes = 4;
      const subW = ww / subPanes;
      for (let s = 0; s < subPanes; s++) {
        const sx = wx + s * subW;
        if (s > 0) {
          ctxMap.fillStyle = '#475569';
          ctxMap.fillRect(sx - 2.5, y, 5, h);
          ctxRgh.fillStyle = '#858585';
          ctxRgh.fillRect(sx - 2.5, y, 5, h);
        }

        // Subtle sky reflection band on upper glass
        ctxMap.fillStyle = 'rgba(202, 226, 250, 0.11)';
        ctxMap.fillRect(sx + 3, y + 4, subW - 6, h * 0.34);

        // Nighttime workshop lighting (~52% active shift bays)
        const litChance = t === 1 ? 0.58 : 0.46;
        if (rand() < litChance) {
          const glow = ctxEmi.createLinearGradient(sx, y, sx, y + h);
          glow.addColorStop(0, 'rgba(255, 238, 198, 0.92)');
          glow.addColorStop(0.58, 'rgba(255, 214, 146, 0.74)');
          glow.addColorStop(1, 'rgba(198, 154, 92, 0.36)');
          ctxEmi.fillStyle = glow;
          ctxEmi.fillRect(sx + 3, y + 4, subW - 6, h - 8);
        }
      }

      // Horizontal transom bars
      ctxMap.fillStyle = '#3c4a5c';
      ctxMap.fillRect(wx, y + Math.round(h * 0.32), ww, 5);
      ctxMap.fillRect(wx, y + Math.round(h * 0.68), ww, 4);
      ctxEmi.fillStyle = '#000000';
      ctxEmi.fillRect(wx, y + Math.round(h * 0.32), ww, 6);
      ctxEmi.fillRect(wx, y + Math.round(h * 0.68), ww, 5);

      // Light aluminum sill
      ctxMap.fillStyle = '#eef2f6';
      ctxMap.fillRect(wx - 5, y + h + 5, ww + 10, 6);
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
 * 2B. 现代工业厂房端头山墙纹理（浅灰白混凝土外框/女儿墙 + 深炭灰实墙山墙 + 端头标志性三联窗）
 * 严格还原参考鸟瞰图中 3#～8# 面向主路一侧的深炭灰山墙与居中三联窗特征！
 */
export function getIndustrialGableTextures(): FacadeTextureSet {
  if (industrialGableCache) return industrialGableCache;

  const W = 1024;
  const H = 1024;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cEmi, ctxEmi] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(3088);

  // Deep charcoal architectural gable wall fill
  ctxMap.fillStyle = '#424e5f';
  ctxMap.fillRect(0, 0, W, H);
  ctxEmi.fillStyle = '#000000';
  ctxEmi.fillRect(0, 0, W, H);
  // Matte textured architectural stucco/stone paint (~0.80)
  ctxRgh.fillStyle = '#cccccc';
  ctxRgh.fillRect(0, 0, W, H);

  // Subtle vertical architectural cladding joints on dark charcoal wall
  for (let x = 64; x < W - 64; x += 64) {
    const tone = Math.round(64 + (rand() - 0.5) * 6);
    ctxMap.fillStyle = `rgb(${tone}, ${tone + 11}, ${tone + 24})`;
    ctxMap.fillRect(x, 60, 62, H - 100);
    ctxMap.fillStyle = '#333e4e';
    ctxMap.fillRect(x + 62, 60, 2, H - 100);
  }
  // Subtle horizontal division lines
  for (let y = 128; y < H - 80; y += 128) {
    ctxMap.fillStyle = 'rgba(26, 34, 46, 0.35)';
    ctxMap.fillRect(60, y, W - 120, 3);
  }

  // Outer crisp light gray-white precast concrete portal frame (matching aerial masterplan)
  const frameSide = 74;
  const frameTop = 64;
  const frameBot = 52;
  ctxMap.fillStyle = '#e8edf3';
  ctxMap.fillRect(0, 0, W, frameTop); // top cornice frame
  ctxMap.fillRect(0, 0, frameSide, H); // left concrete frame
  ctxMap.fillRect(W - frameSide, 0, frameSide, H); // right concrete frame
  ctxMap.fillRect(0, H - frameBot, W, frameBot); // lower concrete plinth

  // Subtle inner frame bevel shadow
  ctxMap.strokeStyle = '#9aa6b5';
  ctxMap.lineWidth = 6;
  ctxMap.strokeRect(frameSide + 2, frameTop + 2, W - frameSide * 2 - 4, H - frameTop - frameBot - 4);
  ctxMap.fillStyle = '#475569';
  ctxMap.fillRect(0, 0, W, 18);

  // Signature centered triple-window assembly (端头三联窗, 2 stacked tiers inside white trim frame)
  const winGroupW = 420;
  const winGroupH = 490;
  const gx = Math.round((W - winGroupW) * 0.5);
  const gy = 230;

  // Light off-white recessed surround molding around the triple-window cluster
  ctxMap.fillStyle = '#eef2f6';
  ctxMap.fillRect(gx - 18, gy - 18, winGroupW + 36, winGroupH + 36);
  ctxMap.fillStyle = '#25303f';
  ctxMap.fillRect(gx - 6, gy - 6, winGroupW + 12, winGroupH + 12);

  const cols = 3;
  const colGap = 16;
  const colW = (winGroupW - colGap * (cols - 1)) / cols;
  const rows = 2;
  const rowGap = 24;
  const rowH = (winGroupH - rowGap) / rows;

  for (let r = 0; r < rows; r++) {
    const py = gy + r * (rowH + rowGap);
    if (r === 1) {
      // Horizontal white spandrel divider between upper & lower triple panes
      ctxMap.fillStyle = '#dce3ec';
      ctxMap.fillRect(gx - 6, py - rowGap, winGroupW + 12, rowGap);
    }
    for (let c = 0; c < cols; c++) {
      const px = gx + c * (colW + colGap);
      if (c > 0) {
        ctxMap.fillStyle = '#dce3ec';
        ctxMap.fillRect(px - colGap, py, colGap, rowH);
      }

      const glassGrad = ctxMap.createLinearGradient(px, py, px, py + rowH);
      glassGrad.addColorStop(0, '#384c63');
      glassGrad.addColorStop(0.55, '#253446');
      glassGrad.addColorStop(1, '#1a2634');
      ctxMap.fillStyle = glassGrad;
      ctxMap.fillRect(px, py, colW, rowH);

      // Glossy glass roughness
      ctxRgh.fillStyle = '#262626';
      ctxRgh.fillRect(px, py, colW, rowH);

      // Crisp aluminum muntin cross
      ctxMap.fillStyle = '#64748b';
      ctxMap.fillRect(px, py + rowH * 0.48, colW, 4);
      ctxMap.fillRect(px + colW * 0.5 - 1.5, py, 3, rowH);

      // Subtle glass reflection
      ctxMap.fillStyle = 'rgba(205, 228, 250, 0.12)';
      ctxMap.fillRect(px + 4, py + 4, colW - 8, rowH * 0.32);

      // Nighttime warm glow in gable triple windows
      if (rand() > 0.32) {
        const eGrad = ctxEmi.createLinearGradient(px, py, px, py + rowH);
        eGrad.addColorStop(0, 'rgba(255, 236, 192, 0.88)');
        eGrad.addColorStop(0.65, 'rgba(255, 210, 140, 0.72)');
        eGrad.addColorStop(1, 'rgba(185, 142, 84, 0.35)');
        ctxEmi.fillStyle = eGrad;
        ctxEmi.fillRect(px + 4, py + 4, colW - 8, rowH - 8);
        ctxEmi.fillStyle = '#000000';
        ctxEmi.fillRect(px, py + rowH * 0.48, colW, 5);
        ctxEmi.fillRect(px + colW * 0.5 - 2, py, 4, rowH);
      }
    }
  }

  // Ground-level double industrial service doorway silhouette below triple windows
  const doorW = 240;
  const doorH = 154;
  const dx = Math.round((W - doorW) * 0.5);
  const dy = H - frameBot - doorH;
  ctxMap.fillStyle = '#cbd5e1';
  ctxMap.fillRect(dx - 10, dy - 10, doorW + 20, doorH + 10);
  ctxMap.fillStyle = '#293545';
  ctxMap.fillRect(dx, dy, doorW, doorH);
  ctxMap.fillStyle = '#475569';
  ctxMap.fillRect(dx + doorW * 0.5 - 2, dy, 4, doorH);

  industrialGableCache = {
    map: configureTexture(cMap, true, 1, 1, 8),
    emissiveMap: configureTexture(cEmi, true, 1, 1, 4),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
  return industrialGableCache;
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

          // Octagonal chamfered monocrystalline wafer corners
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
  ctxMap.fillStyle = '#333a44';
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
  const trackPositions = lanes === 4 ? [0.16, 0.36, 0.64, 0.84] : [0.27, 0.73];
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

    // Dashed white lane lines at 26% and 74%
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
    const dashLen = 104;
    const gapLen = 152;
    for (let y = 28; y < H; y += dashLen + gapLen) {
      ctxMap.fillRect(W * 0.5 - 3, y, 6, dashLen);
    }
  }

  return {
    map: configureTexture(cMap, true, 1, 1, 8),
    roughnessMap: configureTexture(cRgh, false, 1, 1, 4),
  };
}

/**
 * 4A. 柏油道路标线贴图（4 车道市政主干道 / 2 车道园区双向内部柏油路）
 * 纹理中道路方向沿 V（纵轴）延伸，支持带状圆弧路面沿弧长 s 连续无缝平铺。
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
 * 4C. 现代广场花岗岩地砖贴图（1# 扇形门户广场 & 光储充一体化广场）
 */
export function getPlazaPaverTextures(): PbrTextureSet {
  if (plazaPaverCache) return plazaPaverCache;

  const W = 512;
  const H = 512;
  const [cMap, ctxMap] = createCanvas(W, H);
  const [cRgh, ctxRgh] = createCanvas(W, H);
  const rand = mulberry32(8812);

  // Clean mortar background
  ctxMap.fillStyle = '#b9c1ca';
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
      const baseVal = Math.round(216 + (rand() - 0.5) * 16);
      const warm = rand() > 0.45 ? 4 : 0;
      ctxMap.fillStyle = `rgb(${baseVal + warm}, ${baseVal + 2}, ${baseVal - 1})`;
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

  ctxMap.fillStyle = '#d1d8e0';
  ctxMap.fillRect(0, 0, W, H);
  ctxRgh.fillStyle = '#d4d4d4';
  ctxRgh.fillRect(0, 0, W, H);

  // Fine subtle noise
  for (let i = 0; i < 3200; i++) {
    const x = Math.floor(rand() * W);
    const y = Math.floor(rand() * H);
    const v = Math.round(200 + rand() * 18);
    ctxMap.fillStyle = `rgb(${v}, ${v + 4}, ${v + 8})`;
    ctxMap.fillRect(x, y, 2, 2);
  }

  // Expansion joint grid (4x4 slabs)
  const step = W / 4;
  ctxMap.strokeStyle = 'rgba(130, 142, 158, 0.34)';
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
 * 5. 园区液冷储能电站液冷舱工业外壳纹理（灰白外壳 + 青蓝新能源饰带 + 金属百叶散热面板 + 柜门缝线）
 */
export function getStorageContainerTextures(): StorageContainerTextureSet {
  if (storageContainerCache) return storageContainerCache;

  const W = 1024;
  const H = 512;
  const [cSide, ctxSide] = createCanvas(W, H);
  const [cFront, ctxFront] = createCanvas(512, 512);
  const [cRgh, ctxRgh] = createCanvas(W, H);

  // --- Side Elevation (long side of 500kWh liquid-cooled BESS cabinet) ---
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
