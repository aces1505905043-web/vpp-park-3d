/**
 * 零碳智慧园区 V2 单一空间几何真源（方案 A：整体 28° 斜角圆弧园区）
 *
 * 坐标系约定（严格对齐 Three.js 右手系 group.rotation.y = SITE_YAW_RAD）：
 * - 园区局部坐标系 Parcel Frame (u, y, v)：
 *   +u 指向东南主路方向，-u 指向西北配景方向；
 *   +v 指向西南 1# 门户方向，-v 指向东北 8# 主厂房方向。
 * - 世界坐标系 World Frame (x, y, z)：
 *   x = u * cos(yaw) + v * sin(yaw)
 *   z = -u * sin(yaw) + v * cos(yaw)
 * - 所有建筑、内部双向马路、红线圆弧、独立 PCC、液冷储能、光储充、过路车流均消费本文件纯函数。
 */

export const SITE_YAW_DEG = 28;
export const SITE_YAW_RAD = (SITE_YAW_DEG * Math.PI) / 180;

const COS_SITE = Math.cos(SITE_YAW_RAD);
const SIN_SITE = Math.sin(SITE_YAW_RAD);

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** 园区局部坐标 (u, y, v) → Three.js 世界坐标 [x, y, z] */
export function parcelToWorld(u: number, y: number, v: number): Vec3 {
  const x = u * COS_SITE + v * SIN_SITE;
  const z = -u * SIN_SITE + v * COS_SITE;
  return [round3(x), round3(y), round3(z)];
}

/** Three.js 世界坐标 (x, y, z) → 园区局部坐标 [u, y, v] */
export function worldToParcel(x: number, y: number, z: number): Vec3 {
  const u = x * COS_SITE - z * SIN_SITE;
  const v = x * SIN_SITE + z * COS_SITE;
  return [round3(u), round3(y), round3(v)];
}

/** 园区局部 2D 方向向量 (du, dv) → 世界 2D 方向向量 [dx, dz] */
export function parcelDirToWorld(du: number, dv: number): Vec2 {
  return [
    round3(du * COS_SITE + dv * SIN_SITE),
    round3(-du * SIN_SITE + dv * COS_SITE),
  ];
}

/** 园区局部绕 Y 轴偏航角 → 世界绕 Y 轴偏航角（与 Three.js rotation.y 叠加一致） */
export function rotateYaw(localYawRad: number = 0): number {
  return SITE_YAW_RAD + localYawRad;
}

/** 2D 辅助转换 */
export function parcel2DToWorld2D(pt: Vec2): Vec2 {
  return [
    round3(pt[0] * COS_SITE + pt[1] * SIN_SITE),
    round3(-pt[0] * SIN_SITE + pt[1] * COS_SITE),
  ];
}

// ============================================================================
// 2D OBB 碰撞与精确欧氏净距工具（支持任意旋转角）
// ============================================================================

export interface Obb2D {
  id?: string;
  label?: string;
  cx: number;
  cz: number;
  /** 沿局部 X(u) 轴全宽 */
  width: number;
  /** 沿局部 Z(v) 轴全深 */
  depth: number;
  /** 绕 Y 轴旋转角（弧度），与 Three.js rotation.y 一致 */
  yawRad: number;
}

/** 由园区局部坐标中心与局部偏航构造世界坐标系 OBB */
export function createWorldObbFromParcel(
  cxParcel: number,
  czParcel: number,
  width: number,
  depth: number,
  localYawRad: number = 0,
  id?: string,
  label?: string
): Obb2D {
  const [wx, , wz] = parcelToWorld(cxParcel, 0, czParcel);
  return {
    id,
    label,
    cx: wx,
    cz: wz,
    width,
    depth,
    yawRad: rotateYaw(localYawRad),
  };
}

/** 获取 OBB 的 2 个单位局部轴：axisU = (cos, -sin), axisV = (sin, cos) */
function getObbAxes(obb: Obb2D): { u: Vec2; v: Vec2 } {
  const c = Math.cos(obb.yawRad);
  const s = Math.sin(obb.yawRad);
  return {
    u: [c, -s],
    v: [s, c],
  };
}

/** 获取 OBB 四个世界角点（顺时针） */
export function getObbCorners(obb: Obb2D): [Vec2, Vec2, Vec2, Vec2] {
  const { u, v } = getObbAxes(obb);
  const hw = obb.width * 0.5;
  const hd = obb.depth * 0.5;
  return [
    [obb.cx - u[0] * hw - v[0] * hd, obb.cz - u[1] * hw - v[1] * hd],
    [obb.cx + u[0] * hw - v[0] * hd, obb.cz + u[1] * hw - v[1] * hd],
    [obb.cx + u[0] * hw + v[0] * hd, obb.cz + u[1] * hw + v[1] * hd],
    [obb.cx - u[0] * hw + v[0] * hd, obb.cz - u[1] * hw + v[1] * hd],
  ];
}

function projectCorners(corners: Vec2[], axis: Vec2): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, z] of corners) {
    const p = x * axis[0] + z * axis[1];
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function pointToSegmentDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-12) {
    const dx = p[0] - a[0];
    const dz = p[1] - a[1];
    return dx * dx + dz * dz;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * abz) / lenSq));
  const cx = a[0] + t * abx;
  const cz = a[1] + t * abz;
  const dx = p[0] - cx;
  const dz = p[1] - cz;
  return dx * dx + dz * dz;
}

/**
 * 计算两个 2D OBB 之间的精确最小欧氏净距（单位：米）。
 * - 返回值 > 0：分离，数值为精确最小欧氏边界距离；
 * - 返回值 <= 0：接触或重叠，负值绝对值为最小穿透深度。
 */
export function computeObbClearance(a: Obb2D, b: Obb2D): number {
  const cornersA = getObbCorners(a);
  const cornersB = getObbCorners(b);
  const axesA = getObbAxes(a);
  const axesB = getObbAxes(b);
  const axes: Vec2[] = [axesA.u, axesA.v, axesB.u, axesB.v];

  let separated = false;
  let minOverlap = Infinity;

  for (const axis of axes) {
    const [minA, maxA] = projectCorners(cornersA, axis);
    const [minB, maxB] = projectCorners(cornersB, axis);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap < 0) {
      separated = true;
    } else if (overlap < minOverlap) {
      minOverlap = overlap;
    }
  }

  if (!separated) {
    return -minOverlap;
  }

  // 分离态下，两个凸多边形的精确最小欧氏距离必取于顶点-边对
  let minDistSq = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const pA = cornersA[i];
    for (let j = 0; j < 4; j += 1) {
      const dSq = pointToSegmentDistSq(pA, cornersB[j], cornersB[(j + 1) % 4]);
      if (dSq < minDistSq) minDistSq = dSq;
    }
  }
  for (let i = 0; i < 4; i += 1) {
    const pB = cornersB[i];
    for (let j = 0; j < 4; j += 1) {
      const dSq = pointToSegmentDistSq(pB, cornersA[j], cornersA[(j + 1) % 4]);
      if (dSq < minDistSq) minDistSq = dSq;
    }
  }

  return Math.sqrt(minDistSq);
}

/** 计算点到 OBB 的最小距离（内部返回 0） */
export function pointToObbDistance(px: number, pz: number, obb: Obb2D): number {
  const { u, v } = getObbAxes(obb);
  const dx = px - obb.cx;
  const dz = pz - obb.cz;
  const lu = dx * u[0] + dz * u[1];
  const lv = dx * v[0] + dz * v[1];
  const du = Math.max(0, Math.abs(lu) - obb.width * 0.5);
  const dv = Math.max(0, Math.abs(lv) - obb.depth * 0.5);
  return Math.hypot(du, dv);
}

/**
 * 2D 线段与 OBB 碰撞检测（Slab 裁剪算法，可选外扩安全边距 padding）。
 */
export function segmentIntersectsObb(
  p1: Vec2,
  p2: Vec2,
  obb: Obb2D,
  padding: number = 0
): boolean {
  const { u, v } = getObbAxes(obb);
  const hw = obb.width * 0.5 + padding;
  const hd = obb.depth * 0.5 + padding;

  const d1x = p1[0] - obb.cx;
  const d1z = p1[1] - obb.cz;
  const d2x = p2[0] - obb.cx;
  const d2z = p2[1] - obb.cz;

  const aU = d1x * u[0] + d1z * u[1];
  const aV = d1x * v[0] + d1z * v[1];
  const bU = d2x * u[0] + d2z * u[1];
  const bV = d2x * v[0] + d2z * v[1];

  const dirU = bU - aU;
  const dirV = bV - aV;

  let tMin = 0;
  let tMax = 1;

  const clipAxis = (origin: number, dir: number, halfExtent: number): boolean => {
    if (Math.abs(dir) < 1e-9) {
      return origin >= -halfExtent && origin <= halfExtent;
    }
    let t1 = (-halfExtent - origin) / dir;
    let t2 = (halfExtent - origin) / dir;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax;
  };

  if (!clipAxis(aU, dirU, hw)) return false;
  if (!clipAxis(aV, dirV, hd)) return false;
  return true;
}

/** 检测整条折线是否与 OBB 发生碰撞（可选 padding） */
export function polylineIntersectsObb(
  points: Vec2[],
  obb: Obb2D,
  padding: number = 0
): boolean {
  for (let i = 0; i < points.length - 1; i += 1) {
    if (segmentIntersectsObb(points[i], points[i + 1], obb, padding)) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// 参数化圆弧倒角道路参考线生成器 (buildFilletPolyline & samplePolylineAtS)
// ============================================================================

export interface RoadPolylineSegment {
  start: Vec2;
  end: Vec2;
  length: number;
  cumStart: number;
  cumEnd: number;
  /** 单位切向量 [dx, dz] */
  dir: Vec2;
  /** 右手法线 [-dz, dx]（指向前进方向右侧） */
  normal: Vec2;
}

export interface RoadPolyline {
  id: string;
  label: string;
  width: number;
  closed: boolean;
  /** 世界坐标 2D 采样点 [x, z] */
  points: Vec2[];
  /** 园区局部坐标 2D 采样点 [u, v] */
  parcelPoints: Vec2[];
  segments: RoadPolylineSegment[];
  totalLength: number;
}

export interface PolylineSample {
  /** 世界坐标 [x, y, z] */
  pos: Vec3;
  /** 沿切线前进方向的 Three.js Y 轴偏航角 (rad)，车头局部 +Z 对准前进方向 */
  yaw: number;
  /** 单位切向量 [tx, tz] */
  tangent: Vec2;
  /** 单位法向量 [nx, nz] */
  normal: Vec2;
  /** 归一化后的弧长位置 (m) */
  s: number;
  /** 参考线总长 (m) */
  totalLength: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function buildFilletVertices2D(
  controlPoints: Vec2[],
  radii: number | number[],
  arcSegments: number = 16,
  closed: boolean = false
): Vec2[] {
  const n = controlPoints.length;
  if (n < 2) return [...controlPoints];
  if (n === 2) return [controlPoints[0], controlPoints[1]];

  const getRadius = (idx: number): number =>
    Array.isArray(radii) ? radii[idx] ?? 0 : radii;

  const out: Vec2[] = [];
  const pushUnique = (pt: Vec2) => {
    const prev = out[out.length - 1];
    if (!prev || dist2D(prev, pt) > 1e-4) {
      out.push([round3(pt[0]), round3(pt[1])]);
    }
  };

  for (let i = 0; i < n; i += 1) {
    const isEndpoint = !closed && (i === 0 || i === n - 1);
    const curr = controlPoints[i];
    if (isEndpoint) {
      pushUnique(curr);
      continue;
    }

    const prev = controlPoints[(i - 1 + n) % n];
    const next = controlPoints[(i + 1) % n];
    const radius = getRadius(i);

    const len1 = dist2D(curr, prev);
    const len2 = dist2D(curr, next);
    if (radius <= 0.05 || len1 < 1e-4 || len2 < 1e-4) {
      pushUnique(curr);
      continue;
    }

    const v1: Vec2 = [(prev[0] - curr[0]) / len1, (prev[1] - curr[1]) / len1];
    const v2: Vec2 = [(next[0] - curr[0]) / len2, (next[1] - curr[1]) / len2];
    const dot = clamp(v1[0] * v2[0] + v1[1] * v2[1], -0.9999, 0.9999);
    const alpha = Math.acos(dot);

    if (alpha < 0.05 || Math.PI - alpha < 0.05) {
      pushUnique(curr);
      continue;
    }

    const halfAlpha = alpha * 0.5;
    const tanHalf = Math.tan(halfAlpha);
    const sinHalf = Math.sin(halfAlpha);

    const rawTrim = radius / tanHalf;
    const maxTrim = Math.min(len1, len2) * 0.46;
    const trim = Math.min(rawTrim, maxTrim);
    const effRadius = trim * tanHalf;

    const t1: Vec2 = [curr[0] + v1[0] * trim, curr[1] + v1[1] * trim];
    const t2: Vec2 = [curr[0] + v2[0] * trim, curr[1] + v2[1] * trim];

    const bisX = v1[0] + v2[0];
    const bisZ = v1[1] + v2[1];
    const bisLen = Math.hypot(bisX, bisZ);
    if (bisLen < 1e-6) {
      pushUnique(curr);
      continue;
    }

    const centerDist = effRadius / sinHalf;
    const center: Vec2 = [
      curr[0] + (bisX / bisLen) * centerDist,
      curr[1] + (bisZ / bisLen) * centerDist,
    ];

    const ang1 = Math.atan2(t1[1] - center[1], t1[0] - center[0]);
    const ang2 = Math.atan2(t2[1] - center[1], t2[0] - center[0]);
    let delta = ang2 - ang1;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;

    const segs = Math.max(4, arcSegments);
    for (let s = 0; s <= segs; s += 1) {
      const frac = s / segs;
      const a = ang1 + delta * frac;
      pushUnique([
        center[0] + Math.cos(a) * effRadius,
        center[1] + Math.sin(a) * effRadius,
      ]);
    }
  }

  return out;
}

/**
 * 构建带圆弧倒角的道路参考线（控制点默认在园区局部坐标系 (u, v) 中定义，
 * 自动映射到世界坐标系并预计算逐段切向、法向与累计弧长）。
 */
export function buildFilletPolyline(
  points: Vec2[],
  radii: number | number[],
  arcSegments: number = 16,
  options?: {
    id?: string;
    label?: string;
    width?: number;
    closed?: boolean;
    /** true（默认）表示输入 points 为园区局部坐标 (u,v)，自动旋转至世界坐标 */
    inParcelFrame?: boolean;
  }
): RoadPolyline {
  const closed = options?.closed ?? false;
  const inParcelFrame = options?.inParcelFrame ?? true;
  const id = options?.id ?? 'road';
  const label = options?.label ?? id;
  const width = options?.width ?? 12;

  const rawFilleted = buildFilletVertices2D(points, radii, arcSegments, closed);
  const parcelPoints: Vec2[] = inParcelFrame
    ? rawFilleted
    : rawFilleted.map(([x, z]) => {
        const [u, , v] = worldToParcel(x, 0, z);
        return [u, v];
      });
  const worldPoints: Vec2[] = inParcelFrame
    ? rawFilleted.map((pt) => parcel2DToWorld2D(pt))
    : rawFilleted;

  const segments: RoadPolylineSegment[] = [];
  let totalLength = 0;
  const count = closed ? worldPoints.length : worldPoints.length - 1;

  for (let i = 0; i < count; i += 1) {
    const start = worldPoints[i];
    const end = worldPoints[(i + 1) % worldPoints.length];
    const len = dist2D(start, end);
    if (len < 1e-5) continue;
    const dx = (end[0] - start[0]) / len;
    const dz = (end[1] - start[1]) / len;
    segments.push({
      start,
      end,
      length: len,
      cumStart: totalLength,
      cumEnd: totalLength + len,
      dir: [dx, dz],
      // 右手法线：当朝向 (dx, dz) 时，右侧为 (-dz, dx)
      normal: [-dz, dx],
    });
    totalLength += len;
  }

  return {
    id,
    label,
    width,
    closed,
    points: worldPoints,
    parcelPoints,
    segments,
    totalLength,
  };
}

/**
 * 沿道路参考线按弧长 s 与横向偏移 tOffset 采样世界位置、朝向 yaw 与法向量。
 */
export function samplePolylineAtS(
  poly: RoadPolyline,
  s: number,
  tOffset: number = 0,
  y: number = 0
): PolylineSample {
  if (poly.segments.length === 0 || poly.totalLength <= 1e-6) {
    const fallback = poly.points[0] ?? [0, 0];
    return {
      pos: [fallback[0], y, fallback[1]],
      yaw: SITE_YAW_RAD,
      tangent: [0, 1],
      normal: [-1, 0],
      s: 0,
      totalLength: 0,
    };
  }

  const total = poly.totalLength;
  const clampedS = poly.closed
    ? ((s % total) + total) % total
    : clamp(s, 0, total);

  // 定位当前弧段
  let seg = poly.segments[poly.segments.length - 1];
  for (let i = 0; i < poly.segments.length; i += 1) {
    if (clampedS <= poly.segments[i].cumEnd + 1e-6) {
      seg = poly.segments[i];
      break;
    }
  }

  const localS = clamp(clampedS - seg.cumStart, 0, seg.length);
  const px = seg.start[0] + seg.dir[0] * localS + seg.normal[0] * tOffset;
  const pz = seg.start[1] + seg.dir[1] * localS + seg.normal[1] * tOffset;
  const yaw = Math.atan2(seg.dir[0], seg.dir[1]);

  return {
    pos: [round3(px), round3(y), round3(pz)],
    yaw,
    tangent: seg.dir,
    normal: seg.normal,
    s: clampedS,
    totalLength: total,
  };
}

// ============================================================================
// 园区红线（含大半径圆弧转角）、三面市政主路与内部双向柏油路网定义
// ============================================================================

/**
 * 园区用地红线（闭合圆弧多边形）：
 * - 西南 1# 门户前与东北 8# 东角采用 R = 24m 大半径圆弧红线；
 * - 完整包络 8 栋建筑（u ∈ [-32, +36], v ∈ [-115, +105.5]）、PCC、液冷储能与光储充广场。
 */
export const PARK_BOUNDARY_POLYLINE: RoadPolyline = buildFilletPolyline(
  [
    [-40, -120], // 西北角
    [44, -120],  // 东北大圆弧角（8# 东角外侧）
    [44, 116],   // 东南-西南大圆弧角（1# 门户扇形广场）
    [-40, 108],  // 西南斜切角（顺应西南主路走势）
  ],
  [10, 24, 24, 16],
  18,
  {
    id: 'park_boundary',
    label: '园区用地红线',
    width: 0.6,
    closed: true,
    inParcelFrame: true,
  }
);

/**
 * 三面带大半径圆弧转角（R = 24m）的市政主干道参考线集合：
 * - ringRoad：连续三面环园弧形主干道（西南斜路 → R=24m 圆弧 → 东南主路 u=+52 → R=24m 圆弧 → 东北主路 v=-128）
 * - southwest / southeast / northeast：三条独立延伸市政主路（用于贯通车流与路口红绿灯）
 */
export const MUNICIPAL_ROADS = {
  /** 连续三面带 R=24m 大圆弧转角的环园主干道 */
  ringRoad: buildFilletPolyline(
    [
      [-136, 98],   // 西南斜路西端
      [52, 130],    // 西南主路与东南主路大圆弧拐点（1# 前方）
      [52, -128],   // 东南主路与东北主路大圆弧拐点（8# 东角）
      [-136, -128], // 东北主路西端
    ],
    [0, 24, 24, 0],
    20,
    {
      id: 'municipal_ring',
      label: '园区环绕主干道（三面大圆弧）',
      width: 16,
      closed: false,
      inParcelFrame: true,
    }
  ),
  /** 西南斜向主路（园区大道，宽 18m） */
  southwest: buildFilletPolyline(
    [
      [-142, 97],
      [52, 130],
      [148, 146],
    ],
    [0, 0, 0],
    8,
    {
      id: 'road_southwest',
      label: '园区大道（西南主路）',
      width: 18,
      closed: false,
      inParcelFrame: true,
    }
  ),
  /** 东南主路（兴园路，沿 u = +52，宽 16m） */
  southeast: buildFilletPolyline(
    [
      [52, 224],
      [52, -214],
    ],
    0,
    8,
    {
      id: 'road_southeast',
      label: '兴园路（东南主路）',
      width: 16,
      closed: false,
      inParcelFrame: true,
    }
  ),
  /** 东北主路（科创北路，沿 v = -128，宽 16m） */
  northeast: buildFilletPolyline(
    [
      [-142, -128],
      [52, -128],
      [148, -128],
    ],
    [0, 0, 0],
    8,
    {
      id: 'road_northeast',
      label: '科创北路（东北主路）',
      width: 16,
      closed: false,
      inParcelFrame: true,
    }
  ),
} as const;

export interface InternalRoadDef {
  id: string;
  label: string;
  kind: 'spine' | 'cross' | 'service' | 'fire_lane';
  /** 车行柏油路面宽度 (m) */
  width: number;
  /** 单侧路缘石宽度 (m) */
  curbWidth: number;
  polyline: RoadPolyline;
}

/**
 * 园区内部双向柏油路网（每两栋楼间 8m 双向车行道 + 两侧路缘石，串联 u=+15 内部主纵道）
 * 所有中心线精准落于 13~14m 楼间距中央，保证零碰撞与充足绿化退界。
 */
export const INTERNAL_ROADS: InternalRoadDef[] = [
  {
    id: 'spine_east',
    label: '内部主纵道（u=+15）',
    kind: 'spine',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [15, -86.5],
        [15, 74.0],
      ],
      0,
      8,
      { id: 'spine_east', label: '内部主纵道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b8_b7',
    label: '8# / 7# 与 PCC 间双向主干道',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, -86.5],
        [44, -86.5],
      ],
      0,
      8,
      { id: 'lane_b8_b7', label: '8#-7# 间通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_pcc_b2',
    label: 'PCC 与 2# 间双向支路',
    kind: 'service',
    width: 7.2,
    curbWidth: 0.4,
    polyline: buildFilletPolyline(
      [
        [15, -66.5],
        [44, -66.5],
      ],
      0,
      8,
      { id: 'lane_pcc_b2', label: 'PCC-2# 间支路', width: 7.2, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b7_b6',
    label: '7# / 6# 间双向马路',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, -52.5],
        [15, -52.5],
      ],
      0,
      8,
      { id: 'lane_b7_b6', label: '7#-6# 间通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b2_storage',
    label: '2# 与液冷储能电站间双向支路',
    kind: 'service',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [15, -25.5],
        [44, -25.5],
      ],
      0,
      8,
      { id: 'lane_b2_storage', label: '2#-储能间支路', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b6_b5',
    label: '6# / 5# 间双向马路',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, -21.5],
        [15, -21.5],
      ],
      0,
      8,
      { id: 'lane_b6_b5', label: '6#-5# 间通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_storage_charging',
    label: '液冷储能与光储充广场间双向支路',
    kind: 'service',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [15, 3.5],
        [44, 3.5],
      ],
      0,
      8,
      { id: 'lane_storage_charging', label: '储能-充电间支路', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b5_b4',
    label: '5# / 4# 间双向马路',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, 11.5],
        [15, 11.5],
      ],
      0,
      8,
      { id: 'lane_b5_b4', label: '5#-4# 间通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b4_b3',
    label: '4# / 3# 间双向马路',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, 44.5],
        [44, 44.5],
      ],
      0,
      8,
      { id: 'lane_b4_b3', label: '4#-3# 间通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_b3_b1',
    label: '3# / 1# 间双向门户大道',
    kind: 'cross',
    width: 8.0,
    curbWidth: 0.45,
    polyline: buildFilletPolyline(
      [
        [-36, 74.0],
        [44, 74.0],
      ],
      0,
      8,
      { id: 'lane_b3_b1', label: '3#-1# 间门户通道', width: 8.0, inParcelFrame: true }
    ),
  },
  {
    id: 'lane_west_ring',
    label: '西侧消防环道',
    kind: 'fire_lane',
    width: 5.5,
    curbWidth: 0.35,
    polyline: buildFilletPolyline(
      [
        [-36, -86.5],
        [-36, 74.0],
      ],
      0,
      8,
      { id: 'lane_west_ring', label: '西侧消防环道', width: 5.5, inParcelFrame: true }
    ),
  },
];

/** 园区人行环道参考线（沿 1# 扇形门户广场与东南侧红线内缘，零碰撞） */
export const PEDESTRIAN_WALKWAYS = {
  /** 东南主路内侧林荫步道 */
  southeastPromenade: buildFilletPolyline(
    [
      [42.2, 102],
      [42.2, -108],
    ],
    0,
    8,
    { id: 'walk_se', label: '东南林荫步道', width: 2.6, inParcelFrame: true }
  ),
  /** 1# 门户扇形广场弧形步道 */
  plazaArc: buildFilletPolyline(
    [
      [-32, 105],
      [12, 112],
      [36, 98],
      [42, 74],
    ],
    [0, 18, 16, 0],
    14,
    { id: 'walk_plaza', label: '1# 门户扇形广场步道', width: 3.0, inParcelFrame: true }
  ),
} as const;
