import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { PARK_LAYOUT } from '../config/parkConfig';
import {
  MUNICIPAL_ROADS,
  PEDESTRIAN_WALKWAYS,
  buildFilletPolyline,
  parcelToWorld,
  rotateYaw,
  samplePolylineAtS,
  type RoadPolyline,
} from '../config/siteGeometry';
import { useParkStore } from '../store/useParkStore';
import type { WeatherCondition } from '../types/vpp';
import { getHeadlightGlowTexture, getTaillightGlowTexture } from './fxTextures';

type SignalLightState = 'green' | 'yellow' | 'red';
type SignalGroup = 'ew' | 'ns';
type VehicleKind = 'sedan' | 'suv' | 'van';
type RoadKey = keyof typeof MUNICIPAL_ROADS;

interface StopLineSpec {
  s: number;
  group: SignalGroup;
}

interface RoadVehicleConfig {
  id: string;
  roadKey: RoadKey;
  /** +1 沿参考线正向，-1 沿参考线反向 */
  dir: 1 | -1;
  /** 横向车道偏移（m），正向靠右为正值，反向靠右为负值 */
  laneOffset: number;
  /** 初始弧长比例 (0..1) */
  startFrac: number;
  maxSpeed: number;
  length: number;
  kind: VehicleKind;
  color: string;
  stopLines: StopLineSpec[];
}

interface RoadVehicleState {
  s: number;
  speed: number;
  wheelAngle: number;
  isBraking: boolean;
  wx: number;
  wz: number;
  tx: number;
  tz: number;
  yaw: number;
}

interface PedestrianConfig {
  id: string;
  walkwayIndex: number;
  startFraction: number;
  direction: 1 | -1;
  laneOffset: number;
  baseSpeed: number;
  topColor: string;
  pantsColor: string;
  skinColor: string;
  umbrellaColor: string;
  umbrellaRate: number;
  heightScale: number;
  nightActive: boolean;
}

interface PedestrianRuntime {
  s: number;
  dir: 1 | -1;
  gaitPhase: number;
  umbrellaOpen: number;
  speedMult: number;
  activeScale: number;
  yaw: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function isRainyCondition(c: WeatherCondition): boolean {
  return c === 'light_rain' || c === 'heavy_rain' || c === 'thunderstorm';
}

/** 求解世界空间交汇路口中心在指定道路参考线上的最近弧长 s（初始化时计算一次） */
function findClosestSOnPolyline(poly: RoadPolyline, worldTarget: [number, number, number]): number {
  const tx = worldTarget[0];
  const tz = worldTarget[2];
  let bestDistSq = Infinity;
  let bestS = 0;

  for (let i = 0; i < poly.segments.length; i += 1) {
    const seg = poly.segments[i];
    const ax = seg.start[0];
    const az = seg.start[1];
    const proj = clamp((tx - ax) * seg.dir[0] + (tz - az) * seg.dir[1], 0, seg.length);
    const px = ax + seg.dir[0] * proj;
    const pz = az + seg.dir[1] * proj;
    const dSq = (px - tx) * (px - tx) + (pz - tz) * (pz - tz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = seg.cumStart + proj;
    }
  }
  return bestS;
}

/** 东西 / 南北互斥信号周期：16s 绿 → 3s 黄 → 0.8s 全红清空 → 对向绿 */
const GREEN_SEC = 16;
const YELLOW_SEC = 3;
const CLEAR_SEC = 0.8;
const HALF_CYCLE = GREEN_SEC + YELLOW_SEC + CLEAR_SEC; // 19.8s
const FULL_CYCLE = HALF_CYCLE * 2; // 39.6s

function getTrafficPhase(clockSec: number): { ew: SignalLightState; ns: SignalLightState } {
  const t = ((clockSec % FULL_CYCLE) + FULL_CYCLE) % FULL_CYCLE;
  if (t < GREEN_SEC) return { ew: 'green', ns: 'red' };
  if (t < GREEN_SEC + YELLOW_SEC) return { ew: 'yellow', ns: 'red' };
  if (t < HALF_CYCLE) return { ew: 'red', ns: 'red' };
  const t2 = t - HALF_CYCLE;
  if (t2 < GREEN_SEC) return { ew: 'red', ns: 'green' };
  if (t2 < GREEN_SEC + YELLOW_SEC) return { ew: 'red', ns: 'yellow' };
  return { ew: 'red', ns: 'red' };
}

/**
 * 28° 斜角主交汇路口 parcel(52, 0, 130) 四座现代 L 型悬臂红绿灯杆
 * 精准落位于斜角路口停止线外侧，零占用机动车道
 */
const TRAFFIC_POLES: Array<{
  id: string;
  position: [number, number, number];
  rotationY: number;
  group: SignalGroup;
}> = [
  // SW 角：悬臂向 +u 伸至南行车道上方，灯头朝 -v 供南行车辆观看
  {
    id: 'pole-sw',
    position: parcelToWorld(52 - 11.4, 0, 130 + 11.6),
    rotationY: rotateYaw(0),
    group: 'ns',
  },
  // NE 角：悬臂向 -u 伸至北行车道上方，灯头朝 +v 供北行车辆观看
  {
    id: 'pole-ne',
    position: parcelToWorld(52 + 11.4, 0, 130 - 11.6),
    rotationY: rotateYaw(Math.PI),
    group: 'ns',
  },
  // SE 角：悬臂向 -v 伸至东行车道上方，灯头朝 -u 供西南路东行车辆观看
  {
    id: 'pole-se',
    position: parcelToWorld(52 + 11.4, 0, 130 + 12.2),
    rotationY: rotateYaw(Math.PI / 2),
    group: 'ew',
  },
  // NW 角：悬臂向 +v 伸至西行车道上方，灯头朝 +u 供西南路西行车辆观看
  {
    id: 'pole-nw',
    position: parcelToWorld(52 - 11.4, 0, 130 - 11.2),
    rotationY: rotateYaw(-Math.PI / 2),
    group: 'ew',
  },
];

// 预先计算各条斜角/圆弧市政主路在主路口与东北路口的精确停止线弧长
const MAIN_INTER_WORLD = PARK_LAYOUT.mainIntersection;
const NE_INTER_WORLD = PARK_LAYOUT.northeastIntersection;

const S_MAIN_SW = findClosestSOnPolyline(MUNICIPAL_ROADS.southwest, MAIN_INTER_WORLD);
const S_MAIN_SE = findClosestSOnPolyline(MUNICIPAL_ROADS.southeast, MAIN_INTER_WORLD);
const S_NE_SE = findClosestSOnPolyline(MUNICIPAL_ROADS.southeast, NE_INTER_WORLD);
const S_NE_NE = findClosestSOnPolyline(MUNICIPAL_ROADS.northeast, NE_INTER_WORLD);
const S_MAIN_RING = findClosestSOnPolyline(MUNICIPAL_ROADS.ringRoad, MAIN_INTER_WORLD);
const S_NE_RING = findClosestSOnPolyline(MUNICIPAL_ROADS.ringRoad, NE_INTER_WORLD);

/**
 * 16 辆沿 28° 斜角与 R=24m 大圆弧市政主路行驶的过路车流：
 * - ringRoad（4 辆）：沿西南与东北 R=24m 圆弧弯道丝滑过弯（内/外圈各 2 辆）
 * - southwest（5 辆）：西南斜向大道双向贯通车流
 * - southeast（4 辆）：东南兴园路双向车流（南行让出 u=46.6 外道给光储充进出车辆）
 * - northeast（3 辆）：东北科创北路双向车流
 */
const ROAD_VEHICLES: RoadVehicleConfig[] = [
  // === 1. 三面大圆弧环园主干道 ringRoad（过 R=24m 西南/东北双圆弧弯道） ===
  {
    id: 'ring-cw-1',
    roadKey: 'ringRoad',
    dir: 1,
    laneOffset: 2.5,
    startFrac: 0.14,
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#f1f5f9',
    stopLines: [
      { s: S_MAIN_RING - 24, group: 'ew' },
      { s: S_NE_RING - 24, group: 'ns' },
    ],
  },
  {
    id: 'ring-cw-2',
    roadKey: 'ringRoad',
    dir: 1,
    laneOffset: 2.5,
    startFrac: 0.62,
    maxSpeed: 11.2,
    length: 4.5,
    kind: 'suv',
    color: '#0284c7',
    stopLines: [
      { s: S_MAIN_RING - 24, group: 'ew' },
      { s: S_NE_RING - 24, group: 'ns' },
    ],
  },
  {
    id: 'ring-ccw-1',
    roadKey: 'ringRoad',
    dir: -1,
    laneOffset: -2.5,
    startFrac: 0.86,
    maxSpeed: 11.6,
    length: 4.4,
    kind: 'sedan',
    color: '#10b981',
    stopLines: [
      { s: S_NE_RING + 24, group: 'ew' },
      { s: S_MAIN_RING + 24, group: 'ns' },
    ],
  },
  {
    id: 'ring-ccw-2',
    roadKey: 'ringRoad',
    dir: -1,
    laneOffset: -2.5,
    startFrac: 0.42,
    maxSpeed: 10.6,
    length: 5.1,
    kind: 'van',
    color: '#f8fafc',
    stopLines: [
      { s: S_NE_RING + 24, group: 'ew' },
      { s: S_MAIN_RING + 24, group: 'ns' },
    ],
  },

  // === 2. 西南斜向大道 southwest（宽 18m，双向外道 ±5.8m，与 ringRoad 错车道并行） ===
  {
    id: 'sw-e1',
    roadKey: 'southwest',
    dir: 1,
    laneOffset: 5.8,
    startFrac: 0.22,
    maxSpeed: 12.4,
    length: 4.4,
    kind: 'sedan',
    color: '#e2e8f0',
    stopLines: [{ s: S_MAIN_SW - 16.5, group: 'ew' }],
  },
  {
    id: 'sw-e2',
    roadKey: 'southwest',
    dir: 1,
    laneOffset: 5.8,
    startFrac: 0.5,
    maxSpeed: 11.5,
    length: 4.5,
    kind: 'suv',
    color: '#334155',
    stopLines: [{ s: S_MAIN_SW - 16.5, group: 'ew' }],
  },
  {
    id: 'sw-e3',
    roadKey: 'southwest',
    dir: 1,
    laneOffset: 5.8,
    startFrac: 0.8,
    maxSpeed: 10.4,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
    stopLines: [{ s: S_MAIN_SW - 16.5, group: 'ew' }],
  },
  {
    id: 'sw-w1',
    roadKey: 'southwest',
    dir: -1,
    laneOffset: -5.8,
    startFrac: 0.84,
    maxSpeed: 12.0,
    length: 4.5,
    kind: 'suv',
    color: '#cbd5e1',
    stopLines: [{ s: S_MAIN_SW + 16.5, group: 'ew' }],
  },
  {
    id: 'sw-w2',
    roadKey: 'southwest',
    dir: -1,
    laneOffset: -5.8,
    startFrac: 0.34,
    maxSpeed: 12.2,
    length: 4.4,
    kind: 'sedan',
    color: '#059669',
    stopLines: [{ s: S_MAIN_SW + 16.5, group: 'ew' }],
  },

  // === 3. 东南主路 southeast（北行外道 +5.4m，南行内道 -2.5m 避让光储充 u=46.6 外道） ===
  {
    id: 'se-n1',
    roadKey: 'southeast',
    dir: 1,
    laneOffset: 5.4,
    startFrac: 0.12,
    maxSpeed: 12.2,
    length: 4.5,
    kind: 'suv',
    color: '#f1f5f9',
    stopLines: [
      { s: S_MAIN_SE - 16.5, group: 'ns' },
      { s: S_NE_SE - 16.5, group: 'ns' },
    ],
  },
  {
    id: 'se-n2',
    roadKey: 'southeast',
    dir: 1,
    laneOffset: 5.4,
    startFrac: 0.56,
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#0369a1',
    stopLines: [
      { s: S_MAIN_SE - 16.5, group: 'ns' },
      { s: S_NE_SE - 16.5, group: 'ns' },
    ],
  },
  {
    id: 'se-s1',
    roadKey: 'southeast',
    dir: -1,
    laneOffset: -2.5,
    startFrac: 0.88,
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#94a3b8',
    stopLines: [
      { s: S_NE_SE + 16.5, group: 'ns' },
      { s: S_MAIN_SE + 16.5, group: 'ns' },
    ],
  },
  {
    id: 'se-s2',
    roadKey: 'southeast',
    dir: -1,
    laneOffset: -2.5,
    startFrac: 0.44,
    maxSpeed: 10.6,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
    stopLines: [
      { s: S_NE_SE + 16.5, group: 'ns' },
      { s: S_MAIN_SE + 16.5, group: 'ns' },
    ],
  },

  // === 4. 东北主路 northeast（双向外道 ±5.2m） ===
  {
    id: 'ne-e1',
    roadKey: 'northeast',
    dir: 1,
    laneOffset: 5.2,
    startFrac: 0.2,
    maxSpeed: 11.6,
    length: 4.4,
    kind: 'sedan',
    color: '#e2e8f0',
    stopLines: [{ s: S_NE_NE - 16.5, group: 'ew' }],
  },
  {
    id: 'ne-e2',
    roadKey: 'northeast',
    dir: 1,
    laneOffset: 5.2,
    startFrac: 0.72,
    maxSpeed: 10.5,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
    stopLines: [{ s: S_NE_NE - 16.5, group: 'ew' }],
  },
  {
    id: 'ne-w1',
    roadKey: 'northeast',
    dir: -1,
    laneOffset: -5.2,
    startFrac: 0.78,
    maxSpeed: 12.0,
    length: 4.5,
    kind: 'suv',
    color: '#0ea5e9',
    stopLines: [{ s: S_NE_NE + 16.5, group: 'ew' }],
  },
];

/**
 * 5 条 28° 零穿模园区人行步道：
 * - 直接消费 siteGeometry.ts 的 PEDESTRIAN_WALKWAYS.southeastPromenade 与 plazaArc
 * - 补充 3 条贴合内部路缘石退界的林荫人行道（经 OBB 退界校验，距全部建筑/车行道留足安全裕度）
 */
const PARK_WALKWAYS: RoadPolyline[] = [
  // 0: 东南红线内侧林荫步道（外扩于 u=42.2，零碰撞）
  PEDESTRIAN_WALKWAYS.southeastPromenade,
  // 1: 1# 门户扇形圆弧广场步道
  PEDESTRIAN_WALKWAYS.plazaArc,
  // 2: 园区内部主纵道东侧林荫人行道（位于 u=15 车行道东缘与东排建筑西缘之间安全带 u=20.4）
  buildFilletPolyline(
    [
      [20.4, -62],
      [20.4, 68],
    ],
    0,
    8,
    { id: 'walk_spine_east', label: '内部主纵道人行道', width: 2.0, inParcelFrame: true }
  ),
  // 3: 3# / 1# 门户大道南缘人行道（位于 v=74 车行道南缘与 1# 北缘 v>=83.5 之间安全带 v=79.2）
  buildFilletPolyline(
    [
      [-26, 79.2],
      [36, 79.2],
    ],
    0,
    8,
    { id: 'walk_gateway', label: '1# 门户大道人行道', width: 2.0, inParcelFrame: true }
  ),
  // 4: 4# / 5# 厂房间路缘人行道（位于 v=11.5 车行道北缘与 5# 南缘 v=5.0 之间安全带 v=6.4）
  buildFilletPolyline(
    [
      [-28, 6.4],
      [9.5, 6.4],
    ],
    0,
    8,
    { id: 'walk_factory_b5', label: '4#-5# 厂区路缘步道', width: 1.8, inParcelFrame: true }
  ),
];

const UMBRELLA_PALETTE = ['#38bdf8', '#facc15', '#2dd4bf', '#f8fafc', '#1e3a8a'];
const TOP_COLORS = [
  '#f8fafc',
  '#1e3a5f',
  '#0f766e',
  '#475569',
  '#3b82f6',
  '#d6c7b2',
  '#e11d48',
  '#334155',
];
const PANTS_COLORS = ['#1e293b', '#334155', '#0f172a', '#475569', '#3f3f46'];
const SKIN_COLORS = ['#f3c8a8', '#e8b996', '#f0c4a2'];

/** 22 名园区漫步打伞小人配置（6 + 6 + 4 + 3 + 3 = 22） */
const PEDESTRIAN_CONFIGS: PedestrianConfig[] = (() => {
  const counts = [6, 6, 4, 3, 3];
  const list: PedestrianConfig[] = [];
  let idx = 0;
  for (let wIdx = 0; wIdx < counts.length; wIdx += 1) {
    const count = counts[wIdx];
    for (let k = 0; k < count; k += 1) {
      const dir: 1 | -1 = idx % 2 === 0 ? 1 : -1;
      list.push({
        id: `ped-${idx + 1}`,
        walkwayIndex: wIdx,
        startFraction: (k + 0.5) / count,
        direction: dir,
        laneOffset: dir * (0.42 + (k % 2) * 0.24),
        baseSpeed: 1.3 + ((idx * 17) % 10) * 0.04,
        topColor: TOP_COLORS[idx % TOP_COLORS.length],
        pantsColor: PANTS_COLORS[idx % PANTS_COLORS.length],
        skinColor: SKIN_COLORS[idx % SKIN_COLORS.length],
        umbrellaColor: UMBRELLA_PALETTE[idx % UMBRELLA_PALETTE.length],
        umbrellaRate: 2.4 + (idx % 5) * 0.32,
        heightScale: 0.94 + (idx % 5) * 0.035,
        nightActive: idx % 2 === 0,
      });
      idx += 1;
    }
  }
  return list;
})();

const SMOOTH_OUT = { wx: 0, wz: 0, tx: 0, tz: 1, yaw: 0 };

/** 沿道路参考线平滑采样世界坐标与圆弧中心差分切向航向（过 R=24m 圆弧弯道零抖动、零漂移） */
function sampleSmoothRoadPose(
  poly: RoadPolyline,
  s: number,
  laneOffset: number,
  dir: 1 | -1,
  out: typeof SMOOTH_OUT
): void {
  const total = poly.totalLength;
  const center = samplePolylineAtS(poly, s, laneOffset, 0.04);
  const eps = 0.85;
  const sPrev = clamp(s - eps, 0, total);
  const sNext = clamp(s + eps, 0, total);
  const pPrev = samplePolylineAtS(poly, sPrev, laneOffset, 0.04);
  const pNext = samplePolylineAtS(poly, sNext, laneOffset, 0.04);

  let dx = (pNext.pos[0] - pPrev.pos[0]) * dir;
  let dz = (pNext.pos[2] - pPrev.pos[2]) * dir;
  const len = Math.hypot(dx, dz);
  if (len > 1e-4) {
    dx /= len;
    dz /= len;
  } else {
    dx = center.tangent[0] * dir;
    dz = center.tangent[1] * dir;
  }

  out.wx = center.pos[0];
  out.wz = center.pos[2];
  out.tx = dx;
  out.tz = dz;
  out.yaw = Math.atan2(dx, dz);
}

/**
 * 28° 斜角与圆弧市政红绿灯车流 + 外扩零穿模打伞行人系统
 * - 全部 16 辆过路车沿 siteGeometry.ts 的 MUNICIPAL_ROADS（ringRoad / southwest / southeast / northeast）丝滑行驶
 * - 过西南角与东北角 R=24m 圆弧弯道自然转向、零漂移、零穿模；保留路口红绿灯排队与跟车防追尾
 * - 车辆换装圆润流线 LED 前大灯 + 贯穿圆角尾灯 + 柔边径向渐隐地面光晕（零硬边色块）
 * - 22 名漫步小人消费外扩后的 PEDESTRIAN_WALKWAYS 与园区路缘步道，雨天自动撑伞、夜间活跃度柔和减半
 */
export function ParkTrafficAndPeople() {
  const assets = useMemo(() => {
    const headlightGlowTex = getHeadlightGlowTexture();
    const taillightGlowTex = getTaillightGlowTexture();

    // 1. 交通信号灯共享材质与几何体
    const poleSteelMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      metalness: 0.65,
      roughness: 0.35,
    });
    const signalBoxMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      metalness: 0.4,
      roughness: 0.5,
    });
    const makeLensMat = (hex: string) =>
      new THREE.MeshStandardMaterial({
        color: hex,
        emissive: new THREE.Color(hex),
        emissiveIntensity: 0.12,
        roughness: 0.2,
      });
    const ewRedMat = makeLensMat('#ef4444');
    const ewYellowMat = makeLensMat('#f59e0b');
    const ewGreenMat = makeLensMat('#10b981');
    const nsRedMat = makeLensMat('#ef4444');
    const nsYellowMat = makeLensMat('#f59e0b');
    const nsGreenMat = makeLensMat('#10b981');

    const poleBaseGeo = new THREE.CylinderGeometry(0.32, 0.38, 0.36, 12);
    const poleMastGeo = new THREE.CylinderGeometry(0.13, 0.18, 6.4, 12);
    const poleArmGeo = new THREE.CylinderGeometry(0.09, 0.12, 5.9, 10);
    poleArmGeo.rotateZ(Math.PI / 2);
    const signalHousingGeo = new THREE.BoxGeometry(1.75, 0.56, 0.32);
    const signalLensGeo = new THREE.CylinderGeometry(0.17, 0.17, 0.36, 14);
    signalLensGeo.rotateX(Math.PI / 2);
    const signalVisorGeo = new THREE.BoxGeometry(0.36, 0.06, 0.28);

    // 2. 过路车流共享几何体与材质
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.12,
      metalness: 0.85,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: '#18181b',
      roughness: 0.86,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.78,
      roughness: 0.3,
    });
    const vanStripeMat = new THREE.MeshStandardMaterial({
      color: '#0ea5e9',
      roughness: 0.4,
      metalness: 0.25,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: '#fffdf5',
      emissive: new THREE.Color('#fef3c7'),
      emissiveIntensity: 0.5,
      roughness: 0.14,
    });
    const drlMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: new THREE.Color('#e0f2fe'),
      emissiveIntensity: 0.7,
      roughness: 0.18,
    });

    // 柔边径向渐隐路面光晕共享材质（绝无长方硬边，零 PointLight 负担）
    const headlightGlowMat = new THREE.MeshBasicMaterial({
      map: headlightGlowTex,
      color: '#fffbeb',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const taillightGlowCruiseMat = new THREE.MeshBasicMaterial({
      map: taillightGlowTex,
      color: '#ef4444',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const taillightGlowBrakeMat = new THREE.MeshBasicMaterial({
      map: taillightGlowTex,
      color: '#ff4d4f',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    const vehicleBodyMats = ROAD_VEHICLES.map(
      (v) =>
        new THREE.MeshStandardMaterial({
          color: v.color,
          metalness: v.kind === 'van' ? 0.22 : 0.52,
          roughness: v.kind === 'van' ? 0.42 : 0.26,
        })
    );
    const vehicleTailMats = ROAD_VEHICLES.map(
      () =>
        new THREE.MeshStandardMaterial({
          color: '#dc2626',
          emissive: new THREE.Color('#ef4444'),
          emissiveIntensity: 0.4,
          roughness: 0.18,
        })
    );

    const sedanLowerGeo = new THREE.BoxGeometry(1.82, 0.56, 4.35);
    const sedanCabinGeo = new THREE.BoxGeometry(1.56, 0.48, 2.2);
    const sedanGlassGeo = new THREE.BoxGeometry(1.5, 0.42, 2.46);
    const suvLowerGeo = new THREE.BoxGeometry(1.9, 0.68, 4.48);
    const suvCabinGeo = new THREE.BoxGeometry(1.66, 0.58, 2.55);
    const suvGlassGeo = new THREE.BoxGeometry(1.6, 0.5, 2.75);
    const vanCabGeo = new THREE.BoxGeometry(1.92, 1.38, 1.48);
    const vanWindshieldGeo = new THREE.BoxGeometry(1.8, 0.66, 0.14);
    const vanCargoGeo = new THREE.BoxGeometry(2.02, 1.72, 3.45);
    const vanStripeGeo = new THREE.BoxGeometry(2.05, 0.2, 3.46);
    const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.26, 8);
    rimGeo.rotateZ(Math.PI / 2);

    // 圆润流线 LED 前大灯与贯穿式圆角尾灯几何体
    const headlightPodGeo = new THREE.CapsuleGeometry(0.048, 0.26, 5, 10);
    headlightPodGeo.rotateZ(Math.PI / 2);
    const drlStripGeo = new THREE.CapsuleGeometry(0.018, 1.1, 4, 8);
    drlStripGeo.rotateZ(Math.PI / 2);
    const taillightBarGeo = new THREE.CapsuleGeometry(0.03, 1.44, 5, 10);
    taillightBarGeo.rotateZ(Math.PI / 2);
    const taillightPodGeo = new THREE.SphereGeometry(0.056, 10, 8);
    taillightPodGeo.scale(1.38, 0.72, 0.62);

    // 贴地柔边光晕平面（rotateX(-PI/2) + rotateY(PI) 使暖白光束从车头沿 +Z 柔和铺开）
    const headGlowGeo = new THREE.PlaneGeometry(3.0, 5.1);
    headGlowGeo.rotateX(-Math.PI / 2);
    headGlowGeo.rotateY(Math.PI);

    const tailGlowGeo = new THREE.PlaneGeometry(2.35, 1.85);
    tailGlowGeo.rotateX(-Math.PI / 2);

    // 3. 22 名漫步打伞小人共享几何体与材质
    const hairMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.78,
    });
    const shoeMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.7,
    });
    const umbrellaShaftMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.75,
      roughness: 0.28,
    });
    const umbrellaHandleMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.55,
    });

    const pedTopMats = TOP_COLORS.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.68, metalness: 0.04 })
    );
    const pedPantsMats = PANTS_COLORS.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.76 })
    );
    const pedSkinMats = SKIN_COLORS.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.62 })
    );
    const umbrellaCanopyMats = UMBRELLA_PALETTE.map(
      (c) =>
        new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.38,
          metalness: 0.08,
          side: THREE.DoubleSide,
        })
    );

    const headGeo = new THREE.SphereGeometry(0.165, 12, 10);
    const hairCapGeo = new THREE.SphereGeometry(0.172, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
    const torsoGeo = new THREE.CapsuleGeometry(0.17, 0.34, 6, 10);
    const armGeo = new THREE.CapsuleGeometry(0.056, 0.38, 4, 8);
    const legGeo = new THREE.CapsuleGeometry(0.068, 0.52, 4, 8);
    const shoeGeo = new THREE.BoxGeometry(0.12, 0.08, 0.22);
    const umbrellaShaftGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.92, 6);
    const umbrellaHandleGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.14, 6);
    const umbrellaCanopyGeo = new THREE.ConeGeometry(0.68, 0.24, 8, 1, true);
    const umbrellaTipGeo = new THREE.ConeGeometry(0.028, 0.11, 6);

    return {
      poleSteelMat,
      signalBoxMat,
      ewRedMat,
      ewYellowMat,
      ewGreenMat,
      nsRedMat,
      nsYellowMat,
      nsGreenMat,
      poleBaseGeo,
      poleMastGeo,
      poleArmGeo,
      signalHousingGeo,
      signalLensGeo,
      signalVisorGeo,
      glassMat,
      tireMat,
      rimMat,
      vanStripeMat,
      headlightMat,
      drlMat,
      headlightGlowMat,
      taillightGlowCruiseMat,
      taillightGlowBrakeMat,
      vehicleBodyMats,
      vehicleTailMats,
      sedanLowerGeo,
      sedanCabinGeo,
      sedanGlassGeo,
      suvLowerGeo,
      suvCabinGeo,
      suvGlassGeo,
      vanCabGeo,
      vanWindshieldGeo,
      vanCargoGeo,
      vanStripeGeo,
      wheelGeo,
      rimGeo,
      headlightPodGeo,
      drlStripGeo,
      taillightBarGeo,
      taillightPodGeo,
      headGlowGeo,
      tailGlowGeo,
      hairMat,
      shoeMat,
      umbrellaShaftMat,
      umbrellaHandleMat,
      pedTopMats,
      pedPantsMats,
      pedSkinMats,
      umbrellaCanopyMats,
      headGeo,
      hairCapGeo,
      torsoGeo,
      armGeo,
      legGeo,
      shoeGeo,
      umbrellaShaftGeo,
      umbrellaHandleGeo,
      umbrellaCanopyGeo,
      umbrellaTipGeo,
    };
  }, []);

  useEffect(() => {
    return () => {
      assets.poleSteelMat.dispose();
      assets.signalBoxMat.dispose();
      assets.ewRedMat.dispose();
      assets.ewYellowMat.dispose();
      assets.ewGreenMat.dispose();
      assets.nsRedMat.dispose();
      assets.nsYellowMat.dispose();
      assets.nsGreenMat.dispose();
      assets.poleBaseGeo.dispose();
      assets.poleMastGeo.dispose();
      assets.poleArmGeo.dispose();
      assets.signalHousingGeo.dispose();
      assets.signalLensGeo.dispose();
      assets.signalVisorGeo.dispose();
      assets.glassMat.dispose();
      assets.tireMat.dispose();
      assets.rimMat.dispose();
      assets.vanStripeMat.dispose();
      assets.headlightMat.dispose();
      assets.drlMat.dispose();
      assets.headlightGlowMat.dispose();
      assets.taillightGlowCruiseMat.dispose();
      assets.taillightGlowBrakeMat.dispose();
      assets.vehicleBodyMats.forEach((m) => m.dispose());
      assets.vehicleTailMats.forEach((m) => m.dispose());
      assets.sedanLowerGeo.dispose();
      assets.sedanCabinGeo.dispose();
      assets.sedanGlassGeo.dispose();
      assets.suvLowerGeo.dispose();
      assets.suvCabinGeo.dispose();
      assets.suvGlassGeo.dispose();
      assets.vanCabGeo.dispose();
      assets.vanWindshieldGeo.dispose();
      assets.vanCargoGeo.dispose();
      assets.vanStripeGeo.dispose();
      assets.wheelGeo.dispose();
      assets.rimGeo.dispose();
      assets.headlightPodGeo.dispose();
      assets.drlStripGeo.dispose();
      assets.taillightBarGeo.dispose();
      assets.taillightPodGeo.dispose();
      assets.headGlowGeo.dispose();
      assets.tailGlowGeo.dispose();
      assets.hairMat.dispose();
      assets.shoeMat.dispose();
      assets.umbrellaShaftMat.dispose();
      assets.umbrellaHandleMat.dispose();
      assets.pedTopMats.forEach((m) => m.dispose());
      assets.pedPantsMats.forEach((m) => m.dispose());
      assets.pedSkinMats.forEach((m) => m.dispose());
      assets.umbrellaCanopyMats.forEach((m) => m.dispose());
      assets.headGeo.dispose();
      assets.hairCapGeo.dispose();
      assets.torsoGeo.dispose();
      assets.armGeo.dispose();
      assets.legGeo.dispose();
      assets.shoeGeo.dispose();
      assets.umbrellaShaftGeo.dispose();
      assets.umbrellaHandleGeo.dispose();
      assets.umbrellaCanopyGeo.dispose();
      assets.umbrellaTipGeo.dispose();
    };
  }, [assets]);

  // 交通灯仿真时钟 & 16 辆车状态初始化
  const signalClockRef = useRef<number>(4.5);
  const vehicleStatesRef = useRef<RoadVehicleState[]>([]);
  if (vehicleStatesRef.current.length === 0) {
    vehicleStatesRef.current = ROAD_VEHICLES.map((cfg) => {
      const poly = MUNICIPAL_ROADS[cfg.roadKey];
      const s = cfg.startFrac * poly.totalLength;
      sampleSmoothRoadPose(poly, s, cfg.laneOffset, cfg.dir, SMOOTH_OUT);
      return {
        s,
        speed: cfg.maxSpeed * 0.72,
        wheelAngle: 0,
        isBraking: false,
        wx: SMOOTH_OUT.wx,
        wz: SMOOTH_OUT.wz,
        tx: SMOOTH_OUT.tx,
        tz: SMOOTH_OUT.tz,
        yaw: SMOOTH_OUT.yaw,
      };
    });
  }

  const vehicleGroupRefs = useRef<(THREE.Group | null)[]>(Array(ROAD_VEHICLES.length).fill(null));
  const vehicleWheelRefs = useRef<(THREE.Group | null)[][]>(
    Array.from({ length: ROAD_VEHICLES.length }, () => [null, null, null, null])
  );
  const vehicleHeadGlowRefs = useRef<(THREE.Mesh | null)[]>(Array(ROAD_VEHICLES.length).fill(null));
  const vehicleTailGlowRefs = useRef<(THREE.Mesh | null)[]>(Array(ROAD_VEHICLES.length).fill(null));

  // 22 名漫步小人运行时状态与骨骼节点引用
  const pedStatesRef = useRef<PedestrianRuntime[]>([]);
  if (pedStatesRef.current.length === 0) {
    const initRain = isRainyCondition(useParkStore.getState().telemetry.weather.condition);
    const initHour = useParkStore.getState().simulatedHour;
    const initLateNight = initHour >= 22 || initHour < 6.5;
    pedStatesRef.current = PEDESTRIAN_CONFIGS.map((cfg, i) => {
      const walkway = PARK_WALKWAYS[cfg.walkwayIndex];
      const startS = clamp(cfg.startFraction * walkway.totalLength, 1, walkway.totalLength - 1);
      sampleSmoothRoadPose(walkway, startS, cfg.laneOffset, cfg.direction, SMOOTH_OUT);
      return {
        s: startS,
        dir: cfg.direction,
        gaitPhase: i * 1.15,
        umbrellaOpen: initRain ? 1 : 0,
        speedMult: initRain ? 1.25 : 1.0,
        activeScale: initLateNight && !cfg.nightActive ? 0 : 1,
        yaw: SMOOTH_OUT.yaw,
      };
    });
  }

  const pedRootRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedBodyRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedLeftArmRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedRightArmRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedLeftLegRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedRightLegRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedUmbrellaRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.06);
    const store = useParkStore.getState();
    const { telemetry, isPaused, simulatedHour } = store;
    const motionDt = isPaused ? 0 : dt;
    const elapsed = state.clock.elapsedTime;

    const altDeg = telemetry.solar.altitudeDeg;
    const nightFactor = clamp((7 - altDeg) / 11, 0, 1);
    const showRoadGlow = nightFactor > 0.06;

    // ==================== 1. 28° 斜角主路口红绿灯相位更新 ====================
    signalClockRef.current = (signalClockRef.current + motionDt) % FULL_CYCLE;
    const phase = getTrafficPhase(signalClockRef.current);
    const onGlow = lerp(2.2, 3.6, nightFactor);
    const offGlow = 0.06;

    assets.ewRedMat.emissiveIntensity = phase.ew === 'red' ? onGlow : offGlow;
    assets.ewYellowMat.emissiveIntensity = phase.ew === 'yellow' ? onGlow : offGlow;
    assets.ewGreenMat.emissiveIntensity = phase.ew === 'green' ? onGlow : offGlow;
    assets.nsRedMat.emissiveIntensity = phase.ns === 'red' ? onGlow : offGlow;
    assets.nsYellowMat.emissiveIntensity = phase.ns === 'yellow' ? onGlow : offGlow;
    assets.nsGreenMat.emissiveIntensity = phase.ns === 'green' ? onGlow : offGlow;

    // 车辆共享流线大灯 & 柔边路面光晕（白昼自动隐匿，黄昏/夜间柔和渐亮）
    assets.headlightMat.emissiveIntensity = lerp(0.35, 2.75, nightFactor);
    assets.drlMat.emissiveIntensity = lerp(0.55, 2.1, nightFactor);
    assets.headlightGlowMat.opacity = nightFactor * 0.34;
    assets.taillightGlowCruiseMat.opacity = nightFactor * 0.24;
    assets.taillightGlowBrakeMat.opacity = nightFactor * 0.44;

    // ==================== 2. 16 辆斜角与 R=24m 圆弧过路车流 ====================
    const vStates = vehicleStatesRef.current;
    for (let i = 0; i < ROAD_VEHICLES.length; i += 1) {
      const cfg = ROAD_VEHICLES[i];
      const st = vStates[i];
      const poly = MUNICIPAL_ROADS[cfg.roadKey];
      const totalLen = poly.totalLength;

      let targetSpeed = cfg.maxSpeed;

      // 2A. 路口停止线红灯/黄灯精确检测
      for (let k = 0; k < cfg.stopLines.length; k += 1) {
        const stopSpec = cfg.stopLines[k];
        const sig = stopSpec.group === 'ew' ? phase.ew : phase.ns;
        const distToStop = (stopSpec.s - st.s) * cfg.dir;
        if (distToStop > 0 && distToStop < 30) {
          const mustStop = sig === 'red' || (sig === 'yellow' && distToStop > 6.0);
          if (mustStop) {
            const stopDist = Math.max(0, distToStop - 1.2);
            const vStop = stopDist <= 0.18 ? 0 : Math.sqrt(stopDist * 2 * 3.4);
            if (vStop < targetSpeed) targetSpeed = vStop;
          }
        }
      }

      // 2B. 全局 3D 世界坐标前向视野跟车防撞（同时涵盖同线排队与跨线共道礼让）
      let minForwardGap = 999;
      let leadLen = 4.5;
      for (let j = 0; j < ROAD_VEHICLES.length; j += 1) {
        if (i === j) continue;
        const other = vStates[j];
        const dx = other.wx - st.wx;
        const dz = other.wz - st.wz;
        const distSq = dx * dx + dz * dz;
        if (distSq > 26 * 26) continue;

        const headingDot = st.tx * other.tx + st.tz * other.tz;
        if (headingDot < 0.65) continue;

        const forwardDist = dx * st.tx + dz * st.tz;
        if (forwardDist <= 0.2) continue;

        const lateralDist = Math.abs(-dx * st.tz + dz * st.tx);
        if (lateralDist < 2.25 && forwardDist < minForwardGap) {
          minForwardGap = forwardDist;
          leadLen = ROAD_VEHICLES[j].length;
        }
      }

      const safeGap = (cfg.length + leadLen) * 0.5 + 4.2;
      if (minForwardGap < 25) {
        const vFollow =
          minForwardGap <= safeGap
            ? 0
            : cfg.maxSpeed * clamp((minForwardGap - safeGap) / (25 - safeGap), 0, 1);
        if (vFollow < targetSpeed) targetSpeed = vFollow;
      }

      if (motionDt > 0) {
        if (st.speed < targetSpeed) {
          st.speed = Math.min(targetSpeed, st.speed + 5.6 * motionDt);
          st.isBraking = false;
        } else if (st.speed > targetSpeed) {
          const decel = st.speed - targetSpeed > 2 ? 9.2 : 6.4;
          st.speed = Math.max(targetSpeed, st.speed - decel * motionDt);
          st.isBraking = true;
        } else {
          st.isBraking = st.speed < 0.35;
        }

        let wrapped = false;
        st.s += st.speed * cfg.dir * motionDt;
        if (cfg.dir === 1 && st.s > totalLen) {
          st.s -= totalLen;
          wrapped = true;
        } else if (cfg.dir === -1 && st.s < 0) {
          st.s += totalLen;
          wrapped = true;
        }
        st.wheelAngle += (st.speed * motionDt) / 0.33;

        sampleSmoothRoadPose(poly, st.s, cfg.laneOffset, cfg.dir, SMOOTH_OUT);
        st.wx = SMOOTH_OUT.wx;
        st.wz = SMOOTH_OUT.wz;
        st.tx = SMOOTH_OUT.tx;
        st.tz = SMOOTH_OUT.tz;
        st.yaw = wrapped
          ? SMOOTH_OUT.yaw
          : lerpAngle(st.yaw, SMOOTH_OUT.yaw, Math.min(1, motionDt * 11));
      }

      // 刹车灯与夜间尾灯柔边光晕联动
      const baseTail = lerp(0.28, 1.65, nightFactor);
      assets.vehicleTailMats[i].emissiveIntensity = st.isBraking
        ? Math.max(baseTail, 2.75)
        : baseTail;

      const grp = vehicleGroupRefs.current[i];
      if (grp) {
        grp.position.set(st.wx, 0.04, st.wz);
        grp.rotation.y = st.yaw;
      }

      const wheels = vehicleWheelRefs.current[i];
      for (let w = 0; w < 4; w += 1) {
        const wg = wheels[w];
        if (wg) wg.rotation.x = st.wheelAngle;
      }

      const hGlow = vehicleHeadGlowRefs.current[i];
      if (hGlow) {
        hGlow.visible = showRoadGlow;
      }
      const tGlow = vehicleTailGlowRefs.current[i];
      if (tGlow) {
        tGlow.visible = showRoadGlow;
        tGlow.material = st.isBraking
          ? assets.taillightGlowBrakeMat
          : assets.taillightGlowCruiseMat;
      }
    }

    // ==================== 3. 22 名园区漫步打伞小人（消费 PEDESTRIAN_WALKWAYS） ====================
    const isRainy = isRainyCondition(telemetry.weather.condition);
    const isLateNight = simulatedHour >= 22 || simulatedHour < 6.5;
    const pedStates = pedStatesRef.current;

    for (let i = 0; i < PEDESTRIAN_CONFIGS.length; i += 1) {
      const cfg = PEDESTRIAN_CONFIGS[i];
      const st = pedStates[i];
      const walkway = PARK_WALKWAYS[cfg.walkwayIndex];

      const targetActive = isLateNight && !cfg.nightActive ? 0 : 1;
      st.activeScale = lerp(st.activeScale, targetActive, Math.min(1, dt * 2.5));

      const root = pedRootRefs.current[i];
      if (!root) continue;

      if (st.activeScale < 0.02) {
        root.visible = false;
        continue;
      }
      root.visible = true;

      const targetUmbrella = isRainy ? 1 : 0;
      const deltaUmb = targetUmbrella - st.umbrellaOpen;
      if (Math.abs(deltaUmb) > 0.001) {
        const step = Math.sign(deltaUmb) * Math.min(Math.abs(deltaUmb), dt * cfg.umbrellaRate);
        st.umbrellaOpen = clamp(st.umbrellaOpen + step, 0, 1);
      }

      const targetSpeedMult = isRainy ? 1.25 : 1.0;
      st.speedMult = lerp(st.speedMult, targetSpeedMult, Math.min(1, dt * 3.0));

      const walkSpeed = cfg.baseSpeed * st.speedMult;
      if (motionDt > 0) {
        st.s += walkSpeed * st.dir * motionDt;
        const margin = 1.2;
        if (st.s >= walkway.totalLength - margin) {
          st.s = walkway.totalLength - margin;
          st.dir = -1;
        } else if (st.s <= margin) {
          st.s = margin;
          st.dir = 1;
        }
        st.gaitPhase += motionDt * walkSpeed * 4.4;
      }

      sampleSmoothRoadPose(walkway, st.s, cfg.laneOffset, st.dir, SMOOTH_OUT);
      st.yaw = lerpAngle(st.yaw, SMOOTH_OUT.yaw, Math.min(1, dt * 9));

      const finalScale = cfg.heightScale * st.activeScale;
      root.position.set(SMOOTH_OUT.wx, 0.04, SMOOTH_OUT.wz);
      root.rotation.y = st.yaw;
      root.scale.setScalar(finalScale);

      const swing = Math.sin(st.gaitPhase);
      const bob = Math.abs(Math.sin(st.gaitPhase)) * 0.045;

      const bodyGrp = pedBodyRefs.current[i];
      if (bodyGrp) {
        bodyGrp.position.y = bob;
        bodyGrp.rotation.z = swing * 0.035;
      }

      const leftLeg = pedLeftLegRefs.current[i];
      const rightLeg = pedRightLegRefs.current[i];
      if (leftLeg) leftLeg.rotation.x = swing * 0.48;
      if (rightLeg) rightLeg.rotation.x = -swing * 0.48;

      const leftArm = pedLeftArmRefs.current[i];
      if (leftArm) leftArm.rotation.x = -swing * 0.38;

      const rightArm = pedRightArmRefs.current[i];
      const uSmooth = st.umbrellaOpen * st.umbrellaOpen * (3 - 2 * st.umbrellaOpen);
      if (rightArm) {
        const drySwing = swing * 0.38;
        rightArm.rotation.x = lerp(drySwing, -1.48, uSmooth);
        rightArm.rotation.z = lerp(0, -0.08, uSmooth);
      }

      const umbGrp = pedUmbrellaRefs.current[i];
      if (umbGrp) {
        const showUmb = uSmooth > 0.015;
        umbGrp.visible = showUmb;
        if (showUmb) {
          umbGrp.scale.setScalar(uSmooth);
          umbGrp.rotation.x = -0.22 + Math.cos(elapsed * 1.9 + i * 0.7) * 0.025;
          umbGrp.rotation.z = -0.18 + Math.sin(elapsed * 2.1 + i * 0.85) * 0.04;
        }
      }
    }
  });

  return (
    <group name="park-traffic-and-people">
      {/* ==================== 1. 28° 斜角主路口四座 L 型悬臂红绿灯 ==================== */}
      {TRAFFIC_POLES.map((pole) => {
        const rMat = pole.group === 'ew' ? assets.ewRedMat : assets.nsRedMat;
        const yMat = pole.group === 'ew' ? assets.ewYellowMat : assets.nsYellowMat;
        const gMat = pole.group === 'ew' ? assets.ewGreenMat : assets.nsGreenMat;
        return (
          <group key={pole.id} position={pole.position} rotation={[0, pole.rotationY, 0]}>
            <mesh
              position={[0, 0.18, 0]}
              geometry={assets.poleBaseGeo}
              material={assets.poleSteelMat}
              castShadow
            />
            <mesh
              position={[0, 3.2, 0]}
              geometry={assets.poleMastGeo}
              material={assets.poleSteelMat}
              castShadow
            />
            <mesh
              position={[2.95, 6.22, 0]}
              geometry={assets.poleArmGeo}
              material={assets.poleSteelMat}
              castShadow
            />
            <group position={[4.15, 6.18, 0]}>
              <mesh
                geometry={assets.signalHousingGeo}
                material={assets.signalBoxMat}
                castShadow
              />
              <mesh position={[-0.5, 0, 0]} geometry={assets.signalLensGeo} material={rMat} />
              <mesh
                position={[-0.5, 0.21, -0.22]}
                geometry={assets.signalVisorGeo}
                material={assets.signalBoxMat}
              />
              <mesh position={[0, 0, 0]} geometry={assets.signalLensGeo} material={yMat} />
              <mesh
                position={[0, 0.21, -0.22]}
                geometry={assets.signalVisorGeo}
                material={assets.signalBoxMat}
              />
              <mesh position={[0.5, 0, 0]} geometry={assets.signalLensGeo} material={gMat} />
              <mesh
                position={[0.5, 0.21, -0.22]}
                geometry={assets.signalVisorGeo}
                material={assets.signalBoxMat}
              />
            </group>
          </group>
        );
      })}

      {/* ==================== 2. 16 辆斜角/圆弧市政过路车辆（流线车灯 + 柔边光晕） ==================== */}
      {ROAD_VEHICLES.map((cfg, i) => {
        const isVan = cfg.kind === 'van';
        const isSuv = cfg.kind === 'suv';
        const wheelZ = isVan ? 1.56 : 1.36;
        const wheelX = isVan ? 0.96 : 0.9;
        const frontZ = isVan ? 2.46 : isSuv ? 2.23 : 2.16;
        const rearZ = isVan ? -2.45 : isSuv ? -2.23 : -2.16;
        const headY = isVan ? 0.68 : isSuv ? 0.73 : 0.63;
        const tailY = isVan ? 0.7 : isSuv ? 0.77 : 0.67;
        const podX = isVan ? 0.72 : isSuv ? 0.68 : 0.64;

        return (
          <group
            key={cfg.id}
            ref={(el) => {
              vehicleGroupRefs.current[i] = el;
            }}
          >
            {cfg.kind === 'sedan' && (
              <>
                <mesh
                  position={[0, 0.56, 0]}
                  geometry={assets.sedanLowerGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                  receiveShadow
                />
                <mesh
                  position={[0, 1.04, -0.18]}
                  geometry={assets.sedanCabinGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                />
                <mesh
                  position={[0, 1.02, -0.14]}
                  geometry={assets.sedanGlassGeo}
                  material={assets.glassMat}
                />
              </>
            )}

            {cfg.kind === 'suv' && (
              <>
                <mesh
                  position={[0, 0.64, 0]}
                  geometry={assets.suvLowerGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                  receiveShadow
                />
                <mesh
                  position={[0, 1.2, -0.22]}
                  geometry={assets.suvCabinGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                />
                <mesh
                  position={[0, 1.18, -0.18]}
                  geometry={assets.suvGlassGeo}
                  material={assets.glassMat}
                />
              </>
            )}

            {cfg.kind === 'van' && (
              <>
                <mesh
                  position={[0, 1.02, 1.72]}
                  geometry={assets.vanCabGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                  receiveShadow
                />
                <mesh
                  position={[0, 1.28, 2.44]}
                  geometry={assets.vanWindshieldGeo}
                  material={assets.glassMat}
                />
                <mesh
                  position={[0, 1.24, -0.72]}
                  geometry={assets.vanCargoGeo}
                  material={assets.vehicleBodyMats[i]}
                  castShadow
                  receiveShadow
                />
                <mesh
                  position={[0, 1.05, -0.72]}
                  geometry={assets.vanStripeGeo}
                  material={assets.vanStripeMat}
                />
              </>
            )}

            {/* 圆润流线 LED 前大灯组 (+Z) */}
            <mesh
              position={[-podX, headY, frontZ]}
              rotation={[0, -0.22, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[podX, headY, frontZ]}
              rotation={[0, 0.22, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            {!isVan && (
              <mesh
                position={[0, headY + 0.03, frontZ + 0.03]}
                geometry={assets.drlStripGeo}
                material={assets.drlMat}
              />
            )}

            {/* 贯穿式圆角 LED 尾灯/刹车灯组 (-Z) */}
            <mesh
              position={[0, tailY, rearZ]}
              geometry={assets.taillightBarGeo}
              material={assets.vehicleTailMats[i]}
            />
            <mesh
              position={[-podX - 0.08, tailY, rearZ + 0.01]}
              geometry={assets.taillightPodGeo}
              material={assets.vehicleTailMats[i]}
            />
            <mesh
              position={[podX + 0.08, tailY, rearZ + 0.01]}
              geometry={assets.taillightPodGeo}
              material={assets.vehicleTailMats[i]}
            />

            {/* 夜间前照灯与尾灯贴地柔边径向渐隐光晕（彻底消除长方形硬边） */}
            <mesh
              ref={(el) => {
                vehicleHeadGlowRefs.current[i] = el;
              }}
              position={[0, 0.05, frontZ + 2.0]}
              geometry={assets.headGlowGeo}
              material={assets.headlightGlowMat}
              visible={false}
              renderOrder={6}
            />
            <mesh
              ref={(el) => {
                vehicleTailGlowRefs.current[i] = el;
              }}
              position={[0, 0.05, rearZ - 0.65]}
              geometry={assets.tailGlowGeo}
              material={assets.taillightGlowCruiseMat}
              visible={false}
              renderOrder={6}
            />

            {/* 4 个可旋转车轮 */}
            {[
              [-wheelX, 0.33, wheelZ],
              [wheelX, 0.33, wheelZ],
              [-wheelX, 0.33, -wheelZ],
              [wheelX, 0.33, -wheelZ],
            ].map(([wx, wy, wz], wIdx) => (
              <group
                key={`vwheel-${wIdx}`}
                position={[wx, wy, wz]}
                ref={(el) => {
                  vehicleWheelRefs.current[i][wIdx] = el;
                }}
              >
                <mesh geometry={assets.wheelGeo} material={assets.tireMat} castShadow />
                <mesh geometry={assets.rimGeo} material={assets.rimMat} />
              </group>
            ))}
          </group>
        );
      })}

      {/* ==================== 3. 22 名外扩零穿模漫步立体小人 + 雨天自动撑小雨伞 ==================== */}
      {PEDESTRIAN_CONFIGS.map((cfg, i) => {
        const topMat = assets.pedTopMats[i % assets.pedTopMats.length];
        const pantsMat = assets.pedPantsMats[i % assets.pedPantsMats.length];
        const skinMat = assets.pedSkinMats[i % assets.pedSkinMats.length];
        const canopyMat = assets.umbrellaCanopyMats[i % assets.umbrellaCanopyMats.length];
        return (
          <group
            key={cfg.id}
            ref={(el) => {
              pedRootRefs.current[i] = el;
            }}
          >
            <group
              ref={(el) => {
                pedBodyRefs.current[i] = el;
              }}
            >
              <mesh
                position={[0, 1.04, 0]}
                geometry={assets.torsoGeo}
                material={topMat}
                castShadow
              />
              <mesh
                position={[0, 1.54, 0]}
                geometry={assets.headGeo}
                material={skinMat}
                castShadow
              />
              <mesh
                position={[0, 1.555, -0.01]}
                geometry={assets.hairCapGeo}
                material={assets.hairMat}
              />

              <group
                position={[0.23, 1.24, 0]}
                ref={(el) => {
                  pedLeftArmRefs.current[i] = el;
                }}
              >
                <mesh
                  position={[0, -0.21, 0]}
                  geometry={assets.armGeo}
                  material={topMat}
                  castShadow
                />
              </group>

              <group
                position={[-0.23, 1.24, 0]}
                ref={(el) => {
                  pedRightArmRefs.current[i] = el;
                }}
              >
                <mesh
                  position={[0, -0.21, 0]}
                  geometry={assets.armGeo}
                  material={topMat}
                  castShadow
                />
              </group>

              <group
                position={[-0.19, 1.21, 0.34]}
                ref={(el) => {
                  pedUmbrellaRefs.current[i] = el;
                }}
                visible={false}
              >
                <mesh
                  position={[0, -0.02, 0]}
                  geometry={assets.umbrellaHandleGeo}
                  material={assets.umbrellaHandleMat}
                />
                <mesh
                  position={[0, 0.44, 0]}
                  geometry={assets.umbrellaShaftGeo}
                  material={assets.umbrellaShaftMat}
                  castShadow
                />
                <mesh
                  position={[0, 0.85, 0]}
                  geometry={assets.umbrellaCanopyGeo}
                  material={canopyMat}
                  castShadow
                />
                <mesh
                  position={[0, 1.0, 0]}
                  geometry={assets.umbrellaTipGeo}
                  material={assets.umbrellaShaftMat}
                />
              </group>
            </group>

            <group
              position={[0.1, 0.74, 0]}
              ref={(el) => {
                pedLeftLegRefs.current[i] = el;
              }}
            >
              <mesh
                position={[0, -0.32, 0]}
                geometry={assets.legGeo}
                material={pantsMat}
                castShadow
              />
              <mesh
                position={[0, -0.68, 0.04]}
                geometry={assets.shoeGeo}
                material={assets.shoeMat}
              />
            </group>

            <group
              position={[-0.1, 0.74, 0]}
              ref={(el) => {
                pedRightLegRefs.current[i] = el;
              }}
            >
              <mesh
                position={[0, -0.32, 0]}
                geometry={assets.legGeo}
                material={pantsMat}
                castShadow
              />
              <mesh
                position={[0, -0.68, 0.04]}
                geometry={assets.shoeGeo}
                material={assets.shoeMat}
              />
            </group>
          </group>
        );
      })}
    </group>
  );
}

export default ParkTrafficAndPeople;
