import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import {
  CHARGING_STATION_CONFIG,
  PCC_STATION_CONFIG,
  getSiteEntityObbs,
} from '../config/parkConfig';
import {
  INTERNAL_ROADS,
  MUNICIPAL_ROADS,
  PARK_BOUNDARY_POLYLINE,
  PEDESTRIAN_WALKWAYS,
  SITE_YAW_RAD,
  parcelToWorld,
  pointToObbDistance,
  type RoadPolyline,
  type Vec2,
} from '../config/siteGeometry';
import { useParkStore } from '../store/useParkStore';
import type { WeatherCondition } from '../types/vpp';
import {
  cloneTextureWithRepeat,
  getAsphaltRoadTextures,
  getConcreteGroundTextures,
  getCrosswalkTexture,
  getPlazaPaverTextures,
} from './textures';

export interface ParkEnvironmentProps {
  /** 可选外部降雨湿润系数 (0..1)；未传时自动依据 useParkStore 天气状态平滑插值 */
  wetness?: number;
}

function getTargetWetness(condition: WeatherCondition): number {
  switch (condition) {
    case 'thunderstorm':
    case 'heavy_rain':
      return 1.0;
    case 'light_rain':
      return 0.72;
    case 'snow':
      return 0.45;
    case 'fog':
      return 0.28;
    default:
      return 0.0;
  }
}

interface TreePlacement {
  u: number;
  v: number;
  scale: number;
  rotY: number;
  tint: number;
}

interface StreetLightPlacement {
  u: number;
  v: number;
  rotY: number;
}

interface ContextBuildingSpec {
  u: number;
  v: number;
  w: number;
  d: number;
  h: number;
  shade: number;
  rotY?: number;
}

interface LawnPatchSpec {
  u: number;
  v: number;
  w: number;
  d: number;
  tint: number;
}

/** Deterministic PRNG for landscape greenery & surrounding context massing */
function createRng(seed: number): () => number {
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
 * 合并多个拥有相同顶点属性（position / normal / uv）的 BufferGeometry，
 * 用于将多段道路、人行道或路缘石合批为单次 Draw Call。
 */
function mergeSimpleGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;

  for (const g of geoms) {
    const pos = g.getAttribute('position');
    if (!pos) continue;
    totalVerts += pos.count;
    const idx = g.getIndex();
    totalIndices += idx ? idx.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of geoms) {
    const pos = g.getAttribute('position');
    if (!pos) continue;
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const idx = g.getIndex();
    const count = pos.count;

    positions.set(pos.array as Float32Array, vOffset * 3);
    if (norm) {
      normals.set(norm.array as Float32Array, vOffset * 3);
    } else {
      for (let k = 0; k < count; k += 1) {
        normals[(vOffset + k) * 3 + 1] = 1;
      }
    }
    if (uv) {
      uvs.set(uv.array as Float32Array, vOffset * 2);
    }

    if (idx) {
      const arr = idx.array;
      for (let k = 0; k < arr.length; k += 1) {
        indices[iOffset + k] = arr[k] + vOffset;
      }
      iOffset += arr.length;
    } else {
      for (let k = 0; k < count; k += 1) {
        indices[iOffset + k] = vOffset + k;
      }
      iOffset += count;
    }

    vOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 沿园区局部坐标 2D 折线 (u, v) 生成平滑连续的带状水平路面网格（圆弧转角丝滑无断裂）。
 * UV 约定：u 方向 0..1 横跨路面宽，v 方向按弧长 s / tileMeters 连续推进。
 */
function buildFlatRibbonGeometry(
  pts: Vec2[],
  width: number,
  y: number,
  tileMeters = 18,
  tOffset = 0,
  closed = false,
): THREE.BufferGeometry {
  const n = pts.length;
  if (n < 2) return new THREE.BufferGeometry();

  const workPts: Vec2[] = closed ? [...pts, pts[0]] : pts;
  const count = workPts.length;
  const halfW = width * 0.5;

  const positions = new Float32Array(count * 2 * 3);
  const normals = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  let cumS = 0;

  for (let i = 0; i < count; i += 1) {
    const curr = workPts[i];
    if (i > 0) {
      cumS += Math.hypot(curr[0] - workPts[i - 1][0], curr[1] - workPts[i - 1][1]);
    }

    // 计算平滑切向与右手法向 (-dv, du)
    let nx = 0;
    let nz = 0;
    let miterScale = 1;

    const prevIdx = i === 0 ? (closed ? count - 2 : 0) : i - 1;
    const nextIdx = i === count - 1 ? (closed ? 1 : count - 1) : i + 1;

    const hasPrev = i > 0 || closed;
    const hasNext = i < count - 1 || closed;

    let n1x = 0;
    let n1z = 0;
    if (hasPrev) {
      const du = curr[0] - workPts[prevIdx][0];
      const dv = curr[1] - workPts[prevIdx][1];
      const l = Math.hypot(du, dv) || 1;
      n1x = -dv / l;
      n1z = du / l;
    }

    let n2x = 0;
    let n2z = 0;
    if (hasNext) {
      const du = workPts[nextIdx][0] - curr[0];
      const dv = workPts[nextIdx][1] - curr[1];
      const l = Math.hypot(du, dv) || 1;
      n2x = -dv / l;
      n2z = du / l;
    }

    if (hasPrev && hasNext) {
      const bx = n1x + n2x;
      const bz = n1z + n2z;
      const bl = Math.hypot(bx, bz);
      if (bl > 1e-4) {
        nx = bx / bl;
        nz = bz / bl;
        const dot = Math.max(0.45, nx * n1x + nz * n1z);
        miterScale = Math.min(1.6, 1 / dot);
      } else {
        nx = n1x;
        nz = n1z;
      }
    } else if (hasNext) {
      nx = n2x;
      nz = n2z;
    } else {
      nx = n1x;
      nz = n1z;
    }

    const leftOff = (tOffset - halfW) * miterScale;
    const rightOff = (tOffset + halfW) * miterScale;

    const lu = curr[0] + nx * leftOff;
    const lv = curr[1] + nz * leftOff;
    const ru = curr[0] + nx * rightOff;
    const rv = curr[1] + nz * rightOff;

    const vBase = i * 2;
    positions[vBase * 3] = lu;
    positions[vBase * 3 + 1] = y;
    positions[vBase * 3 + 2] = lv;

    positions[(vBase + 1) * 3] = ru;
    positions[(vBase + 1) * 3 + 1] = y;
    positions[(vBase + 1) * 3 + 2] = rv;

    normals[vBase * 3 + 1] = 1;
    normals[(vBase + 1) * 3 + 1] = 1;

    const uvV = cumS / tileMeters;
    uvs[vBase * 2] = 0;
    uvs[vBase * 2 + 1] = uvV;
    uvs[(vBase + 1) * 2] = 1;
    uvs[(vBase + 1) * 2 + 1] = uvV;

    if (i < count - 1) {
      const a = vBase;
      const b = vBase + 1;
      const c = vBase + 2;
      const d = vBase + 3;
      // 严格右手系 +Y 朝上逆时针绕序：(b-a)×(c-a) 指向 +Y
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * 沿园区局部坐标 2D 折线生成带立体高度的实体石材路缘石条带（顶面 + 两侧立面，用于大圆弧红线与内部路缘）
 */
function buildRaisedCurbGeometry(
  pts: Vec2[],
  width: number,
  height: number,
  yBase: number,
  tOffset = 0,
  closed = false,
): THREE.BufferGeometry {
  const rawPts: Vec2[] = closed ? [...pts, pts[0]] : pts;
  const workPts: Vec2[] = [];
  if (closed) {
    // 细分超过 4m 的直线边界段，以便在东侧 3 处出入口精准留出开口
    for (let i = 0; i < rawPts.length - 1; i += 1) {
      const a = rawPts[i];
      const b = rawPts[i + 1];
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(segL / 4));
      for (let s = 0; s < steps; s += 1) {
        const t = s / steps;
        workPts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    workPts.push(rawPts[rawPts.length - 1]);
  } else {
    workPts.push(...rawPts);
  }
  const n = workPts.length;
  if (n < 2) return new THREE.BufferGeometry();

  const halfW = width * 0.5;
  const topY = yBase + height;

  const leftPts: Vec2[] = [];
  const rightPts: Vec2[] = [];

  for (let i = 0; i < n; i += 1) {
    const curr = workPts[i];
    const hasPrev = i > 0 || closed;
    const hasNext = i < n - 1 || closed;
    const prevIdx = i === 0 ? (closed ? n - 2 : 0) : i - 1;
    const nextIdx = i === n - 1 ? (closed ? 1 : n - 1) : i + 1;

    let n1x = 0;
    let n1z = 0;
    if (hasPrev) {
      const du = curr[0] - workPts[prevIdx][0];
      const dv = curr[1] - workPts[prevIdx][1];
      const l = Math.hypot(du, dv) || 1;
      n1x = -dv / l;
      n1z = du / l;
    }

    let n2x = 0;
    let n2z = 0;
    if (hasNext) {
      const du = workPts[nextIdx][0] - curr[0];
      const dv = workPts[nextIdx][1] - curr[1];
      const l = Math.hypot(du, dv) || 1;
      n2x = -dv / l;
      n2z = du / l;
    }

    let nx = n1x;
    let nz = n1z;
    let miter = 1;
    if (hasPrev && hasNext) {
      const bx = n1x + n2x;
      const bz = n1z + n2z;
      const bl = Math.hypot(bx, bz);
      if (bl > 1e-4) {
        nx = bx / bl;
        nz = bz / bl;
        miter = Math.min(1.5, 1 / Math.max(0.45, nx * n1x + nz * n1z));
      }
    } else if (hasNext) {
      nx = n2x;
      nz = n2z;
    }

    leftPts.push([curr[0] + nx * (tOffset - halfW) * miter, curr[1] + nz * (tOffset - halfW) * miter]);
    rightPts.push([curr[0] + nx * (tOffset + halfW) * miter, curr[1] + nz * (tOffset + halfW) * miter]);
  }

  const posArr: number[] = [];
  const normArr: number[] = [];
  const uvArr: number[] = [];
  const idxArr: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    normal: [number, number, number],
  ) => {
    const base = posArr.length / 3;
    posArr.push(...p0, ...p1, ...p2, ...p3);
    normArr.push(...normal, ...normal, ...normal, ...normal);
    uvArr.push(0, 0, 1, 0, 1, 1, 0, 1);
    idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < n - 1; i += 1) {
    const l0 = leftPts[i];
    const r0 = rightPts[i];
    const l1 = leftPts[i + 1];
    const r1 = rightPts[i + 1];

    // 东侧 3 处出入口处跳过高路缘石，避免车辆进出压石（仅外圈红线闭合围边生效）
    if (closed) {
      const midU = (workPts[i][0] + workPts[i + 1][0]) * 0.5;
      const midV = (workPts[i][1] + workPts[i + 1][1]) * 0.5;
      const inEastGate =
        midU > 41.5 &&
        (Math.abs(midV - 74.0) < 5.5 ||
          Math.abs(midV - 22.0) < 4.5 ||
          Math.abs(midV + 86.5) < 5.5);
      if (inEastGate) continue;
    }

    // Top face (+Y 朝上正面)
    pushQuad(
      [l0[0], topY, l0[1]],
      [r0[0], topY, r0[1]],
      [r1[0], topY, r1[1]],
      [l1[0], topY, l1[1]],
      [0, 1, 0],
    );

    const du = r1[0] - r0[0];
    const dv = r1[1] - r0[1];
    const len = Math.hypot(du, dv) || 1;
    const outX = -dv / len;
    const outZ = du / len;

    // Right vertical face (外法线指向 outX, outZ)
    pushQuad(
      [r0[0], yBase, r0[1]],
      [r1[0], yBase, r1[1]],
      [r1[0], topY, r1[1]],
      [r0[0], topY, r0[1]],
      [outX, 0, outZ],
    );

    // Left vertical face (外法线指向 -outX, -outZ)
    pushQuad(
      [l1[0], yBase, l1[1]],
      [l0[0], yBase, l0[1]],
      [l0[0], topY, l0[1]],
      [l1[0], topY, l1[1]],
      [-outX, 0, -outZ],
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
  geom.setIndex(idxArr);
  geom.computeBoundingSphere();
  return geom;
}

/** 构造矩形水平平面用于合批 */
function buildParcelRectGeometry(
  uCenter: number,
  vCenter: number,
  widthU: number,
  depthV: number,
  y: number,
): THREE.BufferGeometry {
  const hw = widthU * 0.5;
  const hd = depthV * 0.5;
  const positions = new Float32Array([
    uCenter - hw, y, vCenter - hd,
    uCenter + hw, y, vCenter - hd,
    uCenter + hw, y, vCenter + hd,
    uCenter - hw, y, vCenter + hd,
  ]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const indices = [0, 3, 2, 0, 2, 1];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom;
}

/** 沿园区局部坐标折线每隔 spacingMeters 采样位置与右手法向（用于路灯与行道树排布） */
function sampleParcelPolylineAlongS(
  poly: RoadPolyline,
  spacingMeters: number,
  startMargin = 8,
  endMargin = 8,
): Array<{ u: number; v: number; du: number; dv: number; nu: number; nv: number }> {
  const pts = poly.parcelPoints;
  if (pts.length < 2) return [];

  const segLens: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segLens.push(l);
    total += l;
  }

  const samples: Array<{ u: number; v: number; du: number; dv: number; nu: number; nv: number }> = [];
  for (let s = startMargin; s <= total - endMargin; s += spacingMeters) {
    let acc = 0;
    for (let i = 0; i < segLens.length; i += 1) {
      const len = segLens[i];
      if (s <= acc + len + 1e-4 && len > 1e-5) {
        const frac = Math.min(1, Math.max(0, (s - acc) / len));
        const du = (pts[i + 1][0] - pts[i][0]) / len;
        const dv = (pts[i + 1][1] - pts[i][1]) / len;
        samples.push({
          u: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * frac,
          v: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * frac,
          du,
          dv,
          nu: -dv,
          nv: du,
        });
        break;
      }
      acc += len;
    }
  }
  return samples;
}

export function ParkEnvironment({ wetness }: ParkEnvironmentProps = {}) {
  const selectEntity = useParkStore((s) => s.selectEntity);

  // Refs to all wettable materials (direct mutation in useFrame, zero setState)
  const asphaltMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const internalRoadMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const intersectionMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const plazaMatRefs = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const concreteMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const lampHeadMatRef = useRef<THREE.MeshStandardMaterial>(null);

  // InstancedMesh refs
  const lawnInstRef = useRef<THREE.InstancedMesh>(null);
  const trunkInstRef = useRef<THREE.InstancedMesh>(null);
  const foliageLowInstRef = useRef<THREE.InstancedMesh>(null);
  const foliageTopInstRef = useRef<THREE.InstancedMesh>(null);
  const poleInstRef = useRef<THREE.InstancedMesh>(null);
  const armInstRef = useRef<THREE.InstancedMesh>(null);
  const lampInstRef = useRef<THREE.InstancedMesh>(null);
  const contextBodyInstRef = useRef<THREE.InstancedMesh>(null);
  const contextRoofInstRef = useRef<THREE.InstancedMesh>(null);

  const smoothWetnessRef = useRef<number>(wetness ?? 0);
  const smoothLampGlowRef = useRef<number>(0);

  // Cloned textures calibrated to metric UV coordinates
  const textures = useMemo(() => {
    const concreteBase = getConcreteGroundTextures();
    const plazaBase = getPlazaPaverTextures();
    const road4Base = getAsphaltRoadTextures(4);
    const road2Base = getAsphaltRoadTextures(2);
    const crosswalk = getCrosswalkTexture();

    return {
      // ShapeGeometry / ExtrudeGeometry uses meter-space UVs directly -> repeat 1/12 = 12m per tile
      concreteMap: cloneTextureWithRepeat(concreteBase.map, 1 / 12, 1 / 12),
      concreteRgh: cloneTextureWithRepeat(concreteBase.roughnessMap, 1 / 12, 1 / 12),
      plazaShapeMap: cloneTextureWithRepeat(plazaBase.map, 1 / 5.5, 1 / 5.5),
      plazaShapeRgh: cloneTextureWithRepeat(plazaBase.roughnessMap, 1 / 5.5, 1 / 5.5),
      plazaChargingMap: cloneTextureWithRepeat(plazaBase.map, 4, 5),
      plazaChargingRgh: cloneTextureWithRepeat(plazaBase.roughnessMap, 4, 5),
      // Ribbon UVs already encode world-length repeat directly in vertex UVs -> keep 1x1 repeat
      road4Map: cloneTextureWithRepeat(road4Base.map, 1, 1),
      road4Rgh: cloneTextureWithRepeat(road4Base.roughnessMap, 1, 1),
      road2Map: cloneTextureWithRepeat(road2Base.map, 1, 1),
      road2Rgh: cloneTextureWithRepeat(road2Base.roughnessMap, 1, 1),
      crosswalk,
    };
  }, []);

  useEffect(() => {
    return () => {
      textures.concreteMap.dispose();
      textures.concreteRgh.dispose();
      textures.plazaShapeMap.dispose();
      textures.plazaShapeRgh.dispose();
      textures.plazaChargingMap.dispose();
      textures.plazaChargingRgh.dispose();
      textures.road4Map.dispose();
      textures.road4Rgh.dispose();
      textures.road2Map.dispose();
      textures.road2Rgh.dispose();
    };
  }, [textures]);

  // Pre-build all curved parcel geometries & merged road meshes (minimal Draw Calls!)
  const geometries = useMemo(() => {
    // 1. 园区圆弧红线硬化基底（ExtrudeGeometry，y ∈ [-0.14, 0.00]）
    const boundaryPts = PARK_BOUNDARY_POLYLINE.parcelPoints;
    const baseShape = new THREE.Shape();
    boundaryPts.forEach(([u, v], i) => {
      // Shape (sx, sy) 经 rotation.x = -PI/2 后映射至 (u, 0, v) => sy = -v
      if (i === 0) baseShape.moveTo(u, -v);
      else baseShape.lineTo(u, -v);
    });
    baseShape.closePath();
    const parkBaseGeom = new THREE.ExtrudeGeometry(baseShape, {
      depth: 0.14,
      bevelEnabled: false,
      curveSegments: 1,
    });
    parkBaseGeom.rotateX(-Math.PI / 2);
    parkBaseGeom.translate(0, -0.14, 0);

    // 2. 1# 扇形花岗岩门户广场（严格沿红线原始弧序裁剪 v >= 78.4，零自交贴合大圆弧）
    const clipV = 78.4;
    const clippedSouthPts: Vec2[] = [];
    const bLen = boundaryPts.length;
    for (let i = 0; i < bLen; i += 1) {
      const a = boundaryPts[i];
      const b = boundaryPts[(i + 1) % bLen];
      const aIn = a[1] >= clipV;
      const bIn = b[1] >= clipV;
      if (aIn) clippedSouthPts.push([a[0] * 0.988, a[1] - 0.35]);
      if (aIn !== bIn) {
        const t = (clipV - a[1]) / (b[1] - a[1]);
        const iu = a[0] + (b[0] - a[0]) * t;
        clippedSouthPts.push([iu * 0.988, clipV]);
      }
    }
    const plazaShape = new THREE.Shape();
    clippedSouthPts.forEach(([u, v], idx) => {
      if (idx === 0) plazaShape.moveTo(u, -v);
      else plazaShape.lineTo(u, -v);
    });
    plazaShape.closePath();
    const gatewayPlazaGeom = new THREE.ShapeGeometry(plazaShape);
    gatewayPlazaGeom.rotateX(-Math.PI / 2);

    // 3. 三面大半径圆弧四车道市政主路（MUNICIPAL_ROADS.ringRoad 连续平滑圆弧带）
    const ringRoadGeom = buildFlatRibbonGeometry(
      MUNICIPAL_ROADS.ringRoad.parcelPoints,
      MUNICIPAL_ROADS.ringRoad.width,
      0.026,
      18,
      0,
      false,
    );

    // 4. 路口向外延伸的市政四车道直道段（合并为 1 个 Mesh，与 ringRoad 零闪烁）
    const extRoadGeoms: THREE.BufferGeometry[] = [
      // 西南斜路向东南延伸段
      buildFlatRibbonGeometry(
        [
          [52, 130],
          [156, 147.6],
        ],
        16,
        0.018,
        18,
      ),
      // 东南主路向南延伸段
      buildFlatRibbonGeometry(
        [
          [52, 130],
          [52, 224],
        ],
        16,
        0.018,
        18,
      ),
      // 东南主路向北延伸段
      buildFlatRibbonGeometry(
        [
          [52, -128],
          [52, -214],
        ],
        16,
        0.018,
        18,
      ),
      // 东北主路向东延伸段
      buildFlatRibbonGeometry(
        [
          [52, -128],
          [156, -128],
        ],
        16,
        0.018,
        18,
      ),
    ];
    const extMunicipalRoadsGeom = mergeSimpleGeometries(extRoadGeoms);

    // 5. 两大市政主路口 & 园区内部交叉口净面沥青衔接垫块（合批为 1 个 Mesh）
    const junctionPatches: THREE.BufferGeometry[] = [
      // 西南主交汇路口 (52, 130) + 东北交汇路口 (52, -128)
      buildParcelRectGeometry(52, 130, 22, 22, 0.021),
      buildParcelRectGeometry(52, -128, 22, 22, 0.021),
      // 东侧 3 座出入口引道连接内部路与东南主路 (u=44 处无缝衔接)
      buildParcelRectGeometry(43.2, 74.0, 5.6, 8.2, 0.032),
      buildParcelRectGeometry(42.2, 22.0, 5.8, 6.2, 0.032),
      buildParcelRectGeometry(43.2, -86.5, 5.6, 8.2, 0.032),
      // 内部主纵道 u=+15 与横向双向路的平滑路口衔接（遮盖双黄/虚线重影）
      buildParcelRectGeometry(15, -86.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, -66.5, 8.2, 7.4, 0.033),
      buildParcelRectGeometry(15, -52.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, -25.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, -21.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, 3.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, 11.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, 44.5, 8.2, 8.2, 0.033),
      buildParcelRectGeometry(15, 74.0, 8.2, 8.2, 0.033),
      // 西侧消防环道 u=-36 衔接点
      buildParcelRectGeometry(-36, -86.5, 5.8, 8.2, 0.033),
      buildParcelRectGeometry(-36, -52.5, 5.8, 8.2, 0.033),
      buildParcelRectGeometry(-36, -21.5, 5.8, 8.2, 0.033),
      buildParcelRectGeometry(-36, 11.5, 5.8, 8.2, 0.033),
      buildParcelRectGeometry(-36, 44.5, 5.8, 8.2, 0.033),
      buildParcelRectGeometry(-36, 74.0, 5.8, 8.2, 0.033),
    ];
    const junctionsGeom = mergeSimpleGeometries(junctionPatches);

    // 6. 园区内部 11 条双向柏油路网（合批为 1 个 Mesh）
    const internalRoadGeoms: THREE.BufferGeometry[] = INTERNAL_ROADS.map((road) => {
      const yOff = road.kind === 'spine' ? 0.030 : road.kind === 'fire_lane' ? 0.027 : 0.0285;
      return buildFlatRibbonGeometry(road.polyline.parcelPoints, road.width, yOff, 11, 0, false);
    });
    const internalRoadsGeom = mergeSimpleGeometries(internalRoadGeoms);

    // 7. 园区大圆弧红线路缘石 + 内部双向路两侧路缘石（合批为 1 个 Mesh）
    const curbGeoms: THREE.BufferGeometry[] = [];
    // 外圈大圆弧红线石材围边（自动避让东侧 3 个出入口）
    curbGeoms.push(
      buildRaisedCurbGeometry(PARK_BOUNDARY_POLYLINE.parcelPoints, 0.46, 0.11, 0.0, 0.2, true),
    );
    for (const road of INTERNAL_ROADS) {
      const hw = road.width * 0.5 + road.curbWidth * 0.5;
      curbGeoms.push(
        buildRaisedCurbGeometry(road.polyline.parcelPoints, road.curbWidth, 0.09, 0.0, hw, false),
      );
      curbGeoms.push(
        buildRaisedCurbGeometry(road.polyline.parcelPoints, road.curbWidth, 0.09, 0.0, -hw, false),
      );
    }
    const curbsGeom = mergeSimpleGeometries(curbGeoms);

    // 8. 市政路两侧人行道 + 园区东南林荫步道 + 1# 扇形弧形步道（合批为 1 个 Mesh）
    const walkwayGeoms: THREE.BufferGeometry[] = [
      buildFlatRibbonGeometry(
        MUNICIPAL_ROADS.ringRoad.parcelPoints,
        2.6,
        0.042,
        10,
        MUNICIPAL_ROADS.ringRoad.width * 0.5 + 1.4,
        false,
      ),
      buildFlatRibbonGeometry(
        MUNICIPAL_ROADS.ringRoad.parcelPoints,
        2.6,
        0.042,
        10,
        -(MUNICIPAL_ROADS.ringRoad.width * 0.5 + 1.4),
        false,
      ),
      buildFlatRibbonGeometry(
        PEDESTRIAN_WALKWAYS.southeastPromenade.parcelPoints,
        PEDESTRIAN_WALKWAYS.southeastPromenade.width,
        0.036,
        8,
      ),
      buildFlatRibbonGeometry(
        PEDESTRIAN_WALKWAYS.plazaArc.parcelPoints,
        PEDESTRIAN_WALKWAYS.plazaArc.width,
        0.038,
        8,
      ),
    ];
    const walkwaysGeom = mergeSimpleGeometries(walkwayGeoms);

    return {
      parkBaseGeom,
      gatewayPlazaGeom,
      ringRoadGeom,
      extMunicipalRoadsGeom,
      junctionsGeom,
      internalRoadsGeom,
      curbsGeom,
      walkwaysGeom,
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(geometries).forEach((g) => g.dispose());
    };
  }, [geometries]);

  // Curated park interior lawns & greenbelts (strictly placed in setback corridors with zero overlap)
  const lawnPatches = useMemo<LawnPatchSpec[]>(() => {
    return [
      // 2# 与 8# 之间东南临路绿化带（环绕独立 10kV PCC 场站，留足安全退界）
      { u: 23.8, v: -76.5, w: 7.4, d: 11.2, tint: 0.45 },
      { u: 38.8, v: -76.5, w: 4.8, d: 11.2, tint: 0.55 },
      // 2# 西侧绿化退界带
      { u: 20.5, v: -46.0, w: 2.4, d: 28.0, tint: 0.38 },
      // 2# 东侧临路绿化带
      { u: 38.8, v: -46.0, w: 4.4, d: 28.0, tint: 0.52 },
      // 液冷储能东侧与西侧绿篱
      { u: 20.3, v: -11.0, w: 2.1, d: 15.6, tint: 0.42 },
      { u: 39.8, v: -11.0, w: 2.4, d: 15.6, tint: 0.58 },
      // 光储充广场南侧宽阔绿化带 (v ∈ [34.5, 40.0])
      { u: 30.8, v: 37.2, w: 19.8, d: 5.0, tint: 0.62 },
      // 3# 东侧与内部主纵道间精致庭院绿地 (u ∈ [-5, 10], v ∈ [51, 67])
      { u: 2.5, v: 59.0, w: 13.8, d: 16.0, tint: 0.5 },
      // 3# 东侧东南主路旁绿地 (u ∈ [21, 40], v ∈ [51, 68])
      { u: 30.4, v: 59.5, w: 18.8, d: 17.5, tint: 0.48 },
      // 1# 北侧与门户大道 (v=74) 间庭院绿带
      { u: -15.0, v: 80.6, w: 24.0, d: 3.4, tint: 0.52 },
      { u: 26.0, v: 81.8, w: 14.0, d: 5.0, tint: 0.58 },
      // 1# 扇形广场景观树池绿岛
      { u: -28.0, v: 99.5, w: 9.0, d: 4.2, tint: 0.64 },
      { u: 24.5, v: 94.5, w: 9.6, d: 4.4, tint: 0.56 },
      // 园区西侧红线外侧宽阔生态防护林绿带（衔接西北 E/C 配景楼）
      { u: -48.0, v: -6.0, w: 13.0, d: 220.0, tint: 0.35 },
      // 东南主路东侧宽阔行道树绿化隔离带 (u ∈ [62, 69])
      { u: 65.5, v: -2.0, w: 7.2, d: 220.0, tint: 0.4 },
      // 东北主路北侧绿化隔离带
      { u: -20.0, v: -141.0, w: 160.0, d: 7.5, tint: 0.44 },
    ];
  }, []);

  // Surrounding context buildings faithfully reproducing aerial reference 01_park_aerial.png
  const contextBuildings = useMemo<ContextBuildingSpec[]>(() => {
    const rand = createRng(7788);
    const list: ContextBuildingSpec[] = [];
    const push = (u: number, v: number, w: number, d: number, h: number, rotY = 0) => {
      list.push({ u, v, w, d, h, shade: rand(), rotY });
    };

    // 1. 西北侧标志性南 E 形灰体配景楼（正对 3#/4# 左上方，三翼朝向园区）
    push(-82, 42, 10, 48, 13.8); // 主脊
    push(-67, 23, 22, 10, 13.8); // 北翼
    push(-69, 42, 18, 9.5, 13.8); // 中翼
    push(-67, 61, 22, 10, 13.8); // 南翼

    // 2. 西北侧标志性北 E/C 形灰体配景楼（正对 5#/6# 左上方，三翼轮廓）
    push(-82, -19, 10, 46, 13.8); // 主脊
    push(-67, -37, 22, 10, 13.8); // 北翼
    push(-70, -19, 16, 9.5, 13.8); // 中翼
    push(-67, -1, 22, 10, 13.8); // 南翼

    // 3. 西北后排与北侧灰体配景厂房群（图 1 上方中左区域）
    push(-74, -84, 28, 18, 13.5);
    push(-78, -108, 34, 16, 14.5);
    push(-114, -76, 32, 22, 14.0);
    push(-114, -36, 30, 36, 15.0);
    push(-114, 16, 30, 40, 15.5);
    push(-114, 68, 28, 28, 14.0);

    // 4. 东南主路对面斜向工业配景厂房群（图 1 右下方大片整齐斜向厂房）
    push(86, 86, 22, 34, 13.5);
    push(86, 40, 22, 36, 14.5);
    push(86, -6, 22, 36, 14.0);
    push(86, -52, 22, 34, 13.5);
    push(86, -96, 24, 28, 14.0);

    push(122, 74, 24, 40, 15.0);
    push(122, 22, 24, 42, 16.0);
    push(122, -32, 24, 40, 15.5);
    push(122, -84, 26, 34, 14.5);

    // 5. 西南大道对面与东北路北侧远景工业体块
    push(-36, 158, 36, 22, 16.0);
    push(16, 166, 34, 22, 17.5);
    push(84, 172, 36, 24, 16.0);
    push(-14, -162, 42, 22, 15.0);
    push(42, -162, 34, 22, 14.5);
    push(96, -162, 36, 24, 15.5);

    return list;
  }, []);

  // Curated dense trees with strict OBB & road clearance checks (zero overlap!)
  const treePlacements = useMemo<TreePlacement[]>(() => {
    const rand = createRng(31415);
    const { buildingObbs, pccObb, storageObb, chargingObb } = getSiteEntityObbs();
    const allObbs = [...buildingObbs.map((b) => b.obb), pccObb, storageObb, chargingObb];

    const isClear = (u: number, v: number, margin = 2.6): boolean => {
      // 1. 检查所有实体世界 OBB 净距
      const [wx, , wz] = parcelToWorld(u, 0, v);
      for (const obb of allObbs) {
        if (pointToObbDistance(wx, wz, obb) < margin) return false;
      }
      // 2. 避开市政主路带（东南 u=52±10，东北 v=-128±10，西南斜路及延伸）
      if (Math.abs(u - 52) < 10.2 && v > -138 && v < 142) return false;
      if (Math.abs(v + 128) < 10.2) return false;
      // 西南斜路中心线近似 v = 97 + (u + 142) * (33 / 194)
      const swRoadV = 97 + ((u + 142) * 33) / 194;
      if (Math.abs(v - swRoadV) < 11.2) return false;

      // 3. 园区内部严格避开所有内部双向柏油路与出入口
      if (u > -41 && u < 45 && v > -121 && v < 116) {
        if (Math.abs(u - 15) < 5.6 && v > -91 && v < 79) return false;
        if (Math.abs(u + 36) < 4.2 && v > -91 && v < 79) return false;
        const crossVs = [-86.5, -52.5, -21.5, 11.5, 44.5, 74.0];
        for (const cv of crossVs) {
          if (Math.abs(v - cv) < 5.6) return false;
        }
        if (u > 11 && (Math.abs(v + 66.5) < 5.2 || Math.abs(v + 25.5) < 5.6 || Math.abs(v - 3.5) < 5.6)) {
          return false;
        }
        // 光储充次入口通道净空
        if (u > 36 && Math.abs(v - 22) < 5.0) return false;
      }
      return true;
    };

    const list: TreePlacement[] = [];
    const tryAdd = (u: number, v: number, baseScale = 1.0, jitter = 0.7) => {
      const pu = u + (rand() - 0.5) * jitter;
      const pv = v + (rand() - 0.5) * jitter;
      if (!isClear(pu, pv)) return;
      list.push({
        u: pu,
        v: pv,
        scale: baseScale * (0.84 + rand() * 0.36),
        rotY: rand() * Math.PI * 2,
        tint: rand(),
      });
    };

    // 1. 沿环园市政主干道两侧连续行道树
    const ringSamples = sampleParcelPolylineAlongS(MUNICIPAL_ROADS.ringRoad, 11.5, 6, 6);
    for (const s of ringSamples) {
      tryAdd(s.u + s.nu * 10.6, s.v + s.nv * 10.6, 0.96, 0.5);
      tryAdd(s.u - s.nu * 11.0, s.v - s.nv * 11.0, 1.05, 0.6);
    }

    // 2. 西北侧 E/C 配景楼与园区红线之间的茂密乔木林带（图 1 左中非常丰富）
    for (let v = -114; v <= 92; v += 8.2) {
      tryAdd(-44.5, v, 1.12, 2.2);
      tryAdd(-50.5, v + 3.8, 1.18, 2.6);
    }
    // E/C 配景楼翼间与后侧点景乔木林
    for (let v = -64; v <= 86; v += 9.5) {
      tryAdd(-57.5, v, 1.06, 2.4);
      tryAdd(-96.0, v, 1.18, 3.0);
    }

    // 3. 东南主路对面斜向工业厂房群之间的茂密生态林带（图 1 右下方）
    for (let v = -112; v <= 112; v += 8.6) {
      tryAdd(65.5, v, 1.12, 2.2);
      tryAdd(71.5, v + 4.0, 1.08, 2.4);
      tryAdd(104.0, v + 2.0, 1.16, 3.0);
    }
    for (const gapV of [62, 17, -29, -74]) {
      for (let u = 74; u <= 112; u += 8.0) {
        tryAdd(u, gapV, 1.05, 2.2);
      }
    }

    // 4. 东北主路北侧林带 & 西南大道南侧林带
    for (let u = -124; u <= 120; u += 10.5) {
      tryAdd(u, -141.5, 1.12, 2.2);
      const swV = 97 + ((u + 142) * 33) / 194;
      tryAdd(u, swV + 13.5, 1.10, 2.0);
    }

    // 5. 园区内部绿化带点景乔木（2#/8# 间 PCC 绿化带、3# 旁庭院、1# 门户广场树池、光储充南侧）
    const interiorTrees: [number, number, number][] = [
      // 2# 与 8# 间围绕独立 10kV PCC 的绿化树群
      [22.5, -79.2, 0.88],
      [23.2, -73.6, 0.90],
      [39.5, -79.2, 0.86],
      [39.5, -73.4, 0.88],
      // 2# 东侧临路绿化带
      [39.2, -55.0, 0.86],
      [39.2, -46.0, 0.90],
      [39.2, -37.0, 0.86],
      // 3# 东侧庭院绿地 (u ∈ [-5, 10], v ∈ [51, 67])
      [-1.5, 55.0, 0.86],
      [5.5, 55.5, 0.92],
      [-1.0, 63.0, 0.88],
      [6.0, 63.2, 0.90],
      // 3# 东侧近东南主路大片草坪公园 (u ∈ [21, 40], v ∈ [51, 68])
      [24.0, 54.0, 0.92],
      [32.5, 54.5, 0.96],
      [37.8, 56.5, 0.88],
      [24.5, 63.5, 0.90],
      [33.0, 64.5, 0.94],
      // 光储充南侧绿化隔离带 (v ≈ 37.2)
      [23.0, 37.2, 0.86],
      [30.5, 37.2, 0.90],
      [38.0, 37.2, 0.86],
      // 1# 北侧庭院与门户广场点景树池
      [-22.0, 80.6, 0.82],
      [-12.0, 80.6, 0.86],
      [22.5, 81.8, 0.88],
      [31.5, 82.0, 0.90],
      [-29.5, 99.5, 0.90],
      [-24.5, 100.5, 0.86],
      [22.5, 94.5, 0.92],
      [28.5, 94.8, 0.88],
      [36.5, 91.0, 0.86],
      // 8# 东北大圆弧角外缘点景树
      [39.8, -104.0, 0.88],
      [39.2, -112.0, 0.86],
    ];
    for (const [u, v, sc] of interiorTrees) {
      tryAdd(u, v, sc, 0.3);
    }

    return list;
  }, []);

  // Streetlight placements along curved municipal boulevards + internal main spine
  const streetLightPlacements = useMemo<StreetLightPlacement[]>(() => {
    const list: StreetLightPlacement[] = [];

    // 1. 沿环园市政大圆弧四车道两侧布灯（自动贴合 R=24m 圆弧切向）
    const ringSamples = sampleParcelPolylineAlongS(MUNICIPAL_ROADS.ringRoad, 24, 14, 14);
    for (const s of ringSamples) {
      const roadHalf = MUNICIPAL_ROADS.ringRoad.width * 0.5 + 1.0;
      // 外侧灯杆朝向路心 (-nu, -nv)
      const uOut = s.u + s.nu * roadHalf;
      const vOut = s.v + s.nv * roadHalf;
      // 避开东侧 3 个出入口
      const nearGate =
        Math.abs(uOut - 43) < 4 &&
        (Math.abs(vOut - 74) < 8 || Math.abs(vOut - 22) < 8 || Math.abs(vOut + 86.5) < 8);
      if (!nearGate) {
        list.push({ u: uOut, v: vOut, rotY: Math.atan2(-s.nu, -s.nv) });
      }

      // 另一侧灯杆朝向路心 (+nu, +nv)
      const uIn = s.u - s.nu * roadHalf;
      const vIn = s.v - s.nv * roadHalf;
      const nearGateIn =
        Math.abs(uIn - 43) < 4 &&
        (Math.abs(vIn - 74) < 8 || Math.abs(vIn - 22) < 8 || Math.abs(vIn + 86.5) < 8);
      if (!nearGateIn) {
        list.push({ u: uIn, v: vIn, rotY: Math.atan2(s.nu, s.nv) });
      }
    }

    // 2. 园区内部主纵道 u=+15 沿线景观路灯
    const internalVs = [-76, -42, -12, 24, 58];
    for (const v of internalVs) {
      list.push({ u: 10.2, v, rotY: Math.PI * 0.5 });
    }

    return list;
  }, []);

  // Populate all InstancedMeshes once on mount
  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // 0. Lawn patches
    if (lawnInstRef.current) {
      lawnPatches.forEach((p, i) => {
        dummy.position.set(p.u, 0.022, p.v);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(p.w, 0.044, p.d);
        dummy.updateMatrix();
        lawnInstRef.current!.setMatrixAt(i, dummy.matrix);
        color.setHSL(0.31 + (p.tint - 0.5) * 0.03, 0.30, 0.42 + (p.tint - 0.5) * 0.06);
        lawnInstRef.current!.setColorAt(i, color);
      });
      lawnInstRef.current.instanceMatrix.needsUpdate = true;
      if (lawnInstRef.current.instanceColor) lawnInstRef.current.instanceColor.needsUpdate = true;
    }

    // 1. Trees (trunk + 2-tier natural canopy)
    if (trunkInstRef.current && foliageLowInstRef.current && foliageTopInstRef.current) {
      treePlacements.forEach((t, i) => {
        const s = t.scale;
        dummy.position.set(t.u, 1.35 * s, t.v);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        trunkInstRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.u, 3.15 * s, t.v);
        dummy.rotation.set(0.12, t.rotY, 0.08);
        dummy.scale.set(1.58 * s, 1.30 * s, 1.58 * s);
        dummy.updateMatrix();
        foliageLowInstRef.current!.setMatrixAt(i, dummy.matrix);
        color.setHSL(0.31 + (t.tint - 0.5) * 0.045, 0.35, 0.30 + t.tint * 0.07);
        foliageLowInstRef.current!.setColorAt(i, color);

        dummy.position.set(
          t.u + Math.cos(t.rotY) * 0.28 * s,
          4.2 * s,
          t.v + Math.sin(t.rotY) * 0.28 * s,
        );
        dummy.rotation.set(-0.1, t.rotY + 1.1, 0.14);
        dummy.scale.set(1.14 * s, 1.0 * s, 1.14 * s);
        dummy.updateMatrix();
        foliageTopInstRef.current!.setMatrixAt(i, dummy.matrix);
        color.setHSL(0.29 + (t.tint - 0.5) * 0.04, 0.39, 0.38 + t.tint * 0.08);
        foliageTopInstRef.current!.setColorAt(i, color);
      });
      trunkInstRef.current.instanceMatrix.needsUpdate = true;
      foliageLowInstRef.current.instanceMatrix.needsUpdate = true;
      foliageTopInstRef.current.instanceMatrix.needsUpdate = true;
      if (foliageLowInstRef.current.instanceColor) {
        foliageLowInstRef.current.instanceColor.needsUpdate = true;
      }
      if (foliageTopInstRef.current.instanceColor) {
        foliageTopInstRef.current.instanceColor.needsUpdate = true;
      }
    }

    // 2. Streetlights
    if (poleInstRef.current && armInstRef.current && lampInstRef.current) {
      streetLightPlacements.forEach((l, i) => {
        const dirU = Math.sin(l.rotY);
        const dirV = Math.cos(l.rotY);

        dummy.position.set(l.u, 3.6, l.v);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInstRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.u + dirU * 0.85, 7.1, l.v + dirV * 0.85);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        armInstRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.u + dirU * 1.55, 7.0, l.v + dirV * 1.55);
        dummy.rotation.set(0, l.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      poleInstRef.current.instanceMatrix.needsUpdate = true;
      armInstRef.current.instanceMatrix.needsUpdate = true;
      lampInstRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3. Surrounding low-saturation architectural gray context blocks (incl. E/C buildings)
    if (contextBodyInstRef.current && contextRoofInstRef.current) {
      contextBuildings.forEach((b, i) => {
        dummy.position.set(b.u, b.h * 0.5, b.v);
        dummy.rotation.set(0, b.rotY ?? 0, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        contextBodyInstRef.current!.setMatrixAt(i, dummy.matrix);
        const lightness = 0.74 + b.shade * 0.08;
        color.setHSL(0.59, 0.07, lightness);
        contextBodyInstRef.current!.setColorAt(i, color);

        dummy.position.set(b.u, b.h + 0.18, b.v);
        dummy.rotation.set(0, b.rotY ?? 0, 0);
        dummy.scale.set(b.w - 0.6, 0.36, b.d - 0.6);
        dummy.updateMatrix();
        contextRoofInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      contextBodyInstRef.current.instanceMatrix.needsUpdate = true;
      contextRoofInstRef.current.instanceMatrix.needsUpdate = true;
      if (contextBodyInstRef.current.instanceColor) {
        contextBodyInstRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [lawnPatches, treePlacements, streetLightPlacements, contextBuildings]);

  // Smooth per-frame rain wetness reflection & night streetlight glow (zero setState)
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const { telemetry } = useParkStore.getState();

    const targetWet =
      typeof wetness === 'number'
        ? THREE.MathUtils.clamp(wetness, 0, 1)
        : getTargetWetness(telemetry.weather.condition);
    smoothWetnessRef.current = THREE.MathUtils.lerp(
      smoothWetnessRef.current,
      targetWet,
      1 - Math.exp(-dt * 2.2),
    );
    const w = smoothWetnessRef.current;

    const roadRgh = THREE.MathUtils.lerp(0.84, 0.16, w);
    const roadMet = THREE.MathUtils.lerp(0.04, 0.24, w);
    for (const mat of asphaltMatRefs.current) {
      if (mat) {
        mat.roughness = roadRgh;
        mat.metalness = roadMet;
      }
    }

    if (internalRoadMatRef.current) {
      internalRoadMatRef.current.roughness = THREE.MathUtils.lerp(0.82, 0.18, w);
      internalRoadMatRef.current.metalness = THREE.MathUtils.lerp(0.04, 0.22, w);
    }

    if (intersectionMatRef.current) {
      intersectionMatRef.current.roughness = THREE.MathUtils.lerp(0.84, 0.16, w);
      intersectionMatRef.current.metalness = THREE.MathUtils.lerp(0.05, 0.22, w);
    }

    const plzRgh = THREE.MathUtils.lerp(0.74, 0.20, w);
    const plzMet = THREE.MathUtils.lerp(0.04, 0.18, w);
    for (const mat of plazaMatRefs.current) {
      if (mat) {
        mat.roughness = plzRgh;
        mat.metalness = plzMet;
      }
    }

    if (concreteMatRef.current) {
      concreteMatRef.current.roughness = THREE.MathUtils.lerp(0.86, 0.34, w);
      concreteMatRef.current.metalness = THREE.MathUtils.lerp(0.02, 0.12, w);
    }

    const altDeg = telemetry.solar.altitudeDeg;
    const targetLamp = THREE.MathUtils.clamp((5 - altDeg) / 8, 0, 1);
    smoothLampGlowRef.current = THREE.MathUtils.lerp(
      smoothLampGlowRef.current,
      targetLamp,
      1 - Math.exp(-dt * 2.5),
    );
    if (lampHeadMatRef.current) {
      lampHeadMatRef.current.emissiveIntensity = 0.06 + smoothLampGlowRef.current * 2.7;
    }
  });

  const handleGroundClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta <= 4) {
      selectEntity(null);
    }
  };

  // 西南斜路方向偏角，供西南路口斑马线精确正交对齐
  const swYawOffset = Math.atan2(33, 194);
  const [chgU, , chgV] = CHARGING_STATION_CONFIG.parcelCenter;
  const [pccU, , pccV] = PCC_STATION_CONFIG.parcelCenter;

  return (
    <group name="park-environment">
      {/* 1. 外围城市基底大地面（世界坐标铺满远景） */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.16, 0]}
        receiveShadow
        onClick={handleGroundClick}
      >
        <planeGeometry args={[760, 760]} />
        <meshStandardMaterial color="#cbd4cd" roughness={0.95} metalness={0.0} />
      </mesh>

      {/* === 28° 斜角圆弧园区空间真源坐标系（与 parcelToWorld 数学 100% 一致） === */}
      <group rotation={[0, SITE_YAW_RAD, 0]} name="parcel-frame-environment">
        {/* 2. 大半径圆弧红线园区硬化地面基底 */}
        <mesh
          geometry={geometries.parkBaseGeom}
          receiveShadow
          onClick={handleGroundClick}
        >
          <meshStandardMaterial
            ref={concreteMatRef}
            map={textures.concreteMap}
            roughnessMap={textures.concreteRgh}
            color="#e5eaf0"
            roughness={0.86}
            metalness={0.02}
          />
        </mesh>

        {/* 3. 1# 扇形花岗岩门户广场 + 光储充花岗岩广场 */}
        <mesh
          geometry={geometries.gatewayPlazaGeom}
          position={[0, 0.022, 0]}
          receiveShadow
          onClick={handleGroundClick}
        >
          <meshStandardMaterial
            ref={(el) => {
              plazaMatRefs.current[0] = el;
            }}
            map={textures.plazaShapeMap}
            roughnessMap={textures.plazaShapeRgh}
            color="#efeae1"
            roughness={0.74}
            metalness={0.04}
          />
        </mesh>

        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[chgU, 0.022, chgV]}
          receiveShadow
          onClick={handleGroundClick}
        >
          <planeGeometry args={[CHARGING_STATION_CONFIG.width + 0.8, CHARGING_STATION_CONFIG.depth + 0.8]} />
          <meshStandardMaterial
            ref={(el) => {
              plazaMatRefs.current[1] = el;
            }}
            map={textures.plazaChargingMap}
            roughnessMap={textures.plazaChargingRgh}
            color="#e4e9ef"
            roughness={0.74}
            metalness={0.04}
          />
        </mesh>

        {/* 4. 三面带 R=24m 大圆弧转角的市政四车道大马路 + 外延支路 */}
        <mesh
          geometry={geometries.ringRoadGeom}
          receiveShadow
          onClick={handleGroundClick}
        >
          <meshStandardMaterial
            ref={(el) => {
              asphaltMatRefs.current[0] = el;
            }}
            map={textures.road4Map}
            roughnessMap={textures.road4Rgh}
            color="#dbe1e9"
            roughness={0.84}
            metalness={0.04}
          />
        </mesh>

        <mesh
          geometry={geometries.extMunicipalRoadsGeom}
          receiveShadow
          onClick={handleGroundClick}
        >
          <meshStandardMaterial
            ref={(el) => {
              asphaltMatRefs.current[1] = el;
            }}
            map={textures.road4Map}
            roughnessMap={textures.road4Rgh}
            color="#dbe1e9"
            roughness={0.84}
            metalness={0.04}
          />
        </mesh>

        {/* 5. 11 条 ≥12m 楼间通道内的 8m 双向内部柏油路网（合批单 Draw Call） */}
        <mesh
          geometry={geometries.internalRoadsGeom}
          receiveShadow
          onClick={handleGroundClick}
        >
          <meshStandardMaterial
            ref={internalRoadMatRef}
            map={textures.road2Map}
            roughnessMap={textures.road2Rgh}
            color="#dfe5ed"
            roughness={0.82}
            metalness={0.04}
          />
        </mesh>

        {/* 6. 市政主路口 + 内部路口 + 出入口引道净面柏油衔接垫块 */}
        <mesh geometry={geometries.junctionsGeom} receiveShadow>
          <meshStandardMaterial
            ref={intersectionMatRef}
            color="#363d47"
            roughness={0.84}
            metalness={0.05}
          />
        </mesh>

        {/* 7. 大圆弧红线路缘石 + 内部双向路两侧石材路缘石（合批单 Draw Call） */}
        <mesh geometry={geometries.curbsGeom} receiveShadow>
          <meshStandardMaterial color="#b6c0cb" roughness={0.82} metalness={0.04} />
        </mesh>

        {/* 8. 市政路人行道 + 东南林荫步道 + 1# 扇形弧形步道（合批单 Draw Call） */}
        <mesh geometry={geometries.walkwaysGeom} receiveShadow>
          <meshStandardMaterial color="#cdd5de" roughness={0.84} metalness={0.03} />
        </mesh>

        {/* 9. 西南主路口 (52, 130) & 东北路口 (52, -128) 白色人行斑马线 */}
        <group name="municipal-crosswalks">
          {/* 西南主路口：横跨东南主路（南北两侧） */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[52, 0.036, 117.6]}>
            <planeGeometry args={[14.4, 3.6]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[52, 0.036, 142.4]}>
            <planeGeometry args={[14.4, 3.6]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
          </mesh>
          {/* 西南主路口：横跨西南斜路（东西两侧） */}
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2 - swYawOffset]} position={[39.2, 0.036, 127.8]}>
            <planeGeometry args={[15.0, 3.6]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2 - swYawOffset]} position={[64.8, 0.036, 132.2]}>
            <planeGeometry args={[15.0, 3.6]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.92} roughness={0.7} depthWrite={false} />
          </mesh>

          {/* 东北主路口 (52, -128)：横跨兴园路与科创北路 */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[52, 0.036, -116.2]}>
            <planeGeometry args={[14.4, 3.4]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.9} roughness={0.7} depthWrite={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[39.8, 0.036, -128]}>
            <planeGeometry args={[14.4, 3.4]} />
            <meshStandardMaterial map={textures.crosswalk} transparent opacity={0.9} roughness={0.7} depthWrite={false} />
          </mesh>
        </group>

        {/* 10. 园区东侧 3 座出入口门岗与智能道闸（精准锚定 parcel u = 43.2） */}
        {/* 10A. 南主入口门亭 (u=43.2, v=74) */}
        <group position={[43.2, 0, 74.0]} name="south-main-gatehouse">
          <mesh position={[0, 4.4, 0]} castShadow receiveShadow>
            <boxGeometry args={[3.4, 0.42, 11.4]} />
            <meshStandardMaterial color="#eef2f6" roughness={0.38} metalness={0.25} />
          </mesh>
          <mesh position={[1.72, 4.4, 0]}>
            <boxGeometry args={[0.06, 0.14, 10.8]} />
            <meshStandardMaterial color="#0ea5e9" emissive="#38bdf8" emissiveIntensity={0.8} />
          </mesh>
          <mesh position={[0, 2.15, -5.2]} castShadow>
            <boxGeometry args={[0.55, 4.3, 0.55]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
          </mesh>
          <mesh position={[0, 2.15, 5.2]} castShadow>
            <boxGeometry args={[0.55, 4.3, 0.55]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
          </mesh>
          {/* 现代化玻璃岗亭 */}
          <group position={[-0.2, 0, -3.5]}>
            <mesh position={[0, 1.45, 0]} castShadow receiveShadow>
              <boxGeometry args={[2.1, 2.9, 2.6]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.42} metalness={0.2} />
            </mesh>
            <mesh position={[0, 1.75, 0]}>
              <boxGeometry args={[2.16, 1.25, 2.66]} />
              <meshStandardMaterial color="#1e293b" roughness={0.18} metalness={0.45} />
            </mesh>
          </group>
          {/* 智能道闸 */}
          <mesh position={[0.4, 0.55, -0.4]} castShadow>
            <boxGeometry args={[0.38, 1.1, 0.36]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0.4, 1.0, 1.5]} castShadow>
            <boxGeometry args={[0.08, 0.1, 3.6]} />
            <meshStandardMaterial color="#ef4444" roughness={0.4} />
          </mesh>
          <mesh position={[0.4, 0.55, 4.2]} castShadow>
            <boxGeometry args={[0.38, 1.1, 0.36]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0.4, 2.4, 3.7]} rotation={[-1.15, 0, 0]} castShadow>
            <boxGeometry args={[0.08, 0.1, 3.4]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.4} />
          </mesh>
          {/* 园区形象标识景墙 */}
          <group position={[-0.2, 0, 8.4]}>
            <mesh position={[0, 1.6, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.6, 3.2, 4.0]} />
              <meshStandardMaterial color="#e6ebf0" roughness={0.5} />
            </mesh>
            <mesh position={[0.32, 2.2, 0]}>
              <boxGeometry args={[0.06, 0.22, 3.4]} />
              <meshStandardMaterial color="#10b981" emissive="#10b981" emissiveIntensity={0.65} />
            </mesh>
          </group>
        </group>

        {/* 10B. 光储充次入口智能识别柱 (u=43.2, v=22，保持 6m 通道净空) */}
        <group position={[43.2, 0, 22.0]} name="charging-secondary-entrance">
          <mesh position={[0, 0.85, -3.5]} castShadow>
            <boxGeometry args={[0.45, 1.7, 0.45]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0.24, 1.35, -3.5]}>
            <boxGeometry args={[0.06, 0.32, 0.32]} />
            <meshStandardMaterial color="#10b981" emissive="#10b981" emissiveIntensity={1.1} />
          </mesh>
          <mesh position={[0, 0.85, 3.5]} castShadow>
            <boxGeometry args={[0.45, 1.7, 0.45]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0.24, 1.35, 3.5]}>
            <boxGeometry args={[0.06, 0.32, 0.32]} />
            <meshStandardMaterial color="#0ea5e9" emissive="#38bdf8" emissiveIntensity={1.1} />
          </mesh>
        </group>

        {/* 10C. 北侧物流通道入口标识柱 (u=43.2, v=-86.5，临近 PCC 与 8#) */}
        <group position={[43.2, 0, -86.5]} name="north-logistics-entrance">
          <mesh position={[0, 0.9, -4.4]} castShadow>
            <boxGeometry args={[0.45, 1.8, 0.45]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
          </mesh>
          <mesh position={[0, 0.9, 4.4]} castShadow>
            <boxGeometry args={[0.45, 1.8, 0.45]} />
            <meshStandardMaterial color="#334155" roughness={0.45} metalness={0.5} />
          </mesh>
        </group>

        {/* PCC 区域底层精致绿化底座提示（位于 2# 与 8# 间东南绿化带） */}
        <mesh position={[pccU, 0.015, pccV]} receiveShadow>
          <boxGeometry args={[12.8, 0.03, 10.6]} />
          <meshStandardMaterial color="#679161" roughness={0.92} metalness={0.0} />
        </mesh>

        {/* 11. InstancedMesh 批量园区绿化带与景观草坪岛（1 Draw Call） */}
        <instancedMesh
          ref={lawnInstRef}
          args={[undefined, undefined, lawnPatches.length]}
          receiveShadow
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.92} metalness={0.0} />
        </instancedMesh>

        {/* 12. InstancedMesh 批量写实绿化乔木（多层次树冠+树干，3 Draw Calls） */}
        <instancedMesh
          ref={trunkInstRef}
          args={[undefined, undefined, treePlacements.length]}
          castShadow
          receiveShadow
        >
          <cylinderGeometry args={[0.16, 0.25, 2.7, 7]} />
          <meshStandardMaterial color="#6e5747" roughness={0.92} />
        </instancedMesh>
        <instancedMesh
          ref={foliageLowInstRef}
          args={[undefined, undefined, treePlacements.length]}
          castShadow
          receiveShadow
        >
          <icosahedronGeometry args={[1.3, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.86} metalness={0.0} />
        </instancedMesh>
        <instancedMesh
          ref={foliageTopInstRef}
          args={[undefined, undefined, treePlacements.length]}
          castShadow
        >
          <icosahedronGeometry args={[1.05, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.82} metalness={0.0} />
        </instancedMesh>

        {/* 13. InstancedMesh 批量现代悬臂路灯杆（3 Draw Calls，入夜柔亮） */}
        <instancedMesh
          ref={poleInstRef}
          args={[undefined, undefined, streetLightPlacements.length]}
          castShadow
        >
          <cylinderGeometry args={[0.08, 0.14, 7.2, 7]} />
          <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.6} />
        </instancedMesh>
        <instancedMesh
          ref={armInstRef}
          args={[undefined, undefined, streetLightPlacements.length]}
        >
          <boxGeometry args={[0.12, 0.12, 1.75]} />
          <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.6} />
        </instancedMesh>
        <instancedMesh
          ref={lampInstRef}
          args={[undefined, undefined, streetLightPlacements.length]}
        >
          <boxGeometry args={[0.38, 0.12, 0.65]} />
          <meshStandardMaterial
            ref={lampHeadMatRef}
            color="#fff4db"
            emissive="#ffcf7d"
            emissiveIntensity={0.08}
            roughness={0.3}
          />
        </instancedMesh>

        {/* 14. InstancedMesh 周边低饱和灰体配景建筑群（含西北 2 栋标志性 E/C 形楼 + 东南斜向厂房群，2 Draw Calls） */}
        <instancedMesh
          ref={contextBodyInstRef}
          args={[undefined, undefined, contextBuildings.length]}
          receiveShadow
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#ffffff" roughness={0.88} metalness={0.05} />
        </instancedMesh>
        <instancedMesh
          ref={contextRoofInstRef}
          args={[undefined, undefined, contextBuildings.length]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#aeb8c4" roughness={0.9} metalness={0.05} />
        </instancedMesh>
      </group>
    </group>
  );
}

export default ParkEnvironment;
