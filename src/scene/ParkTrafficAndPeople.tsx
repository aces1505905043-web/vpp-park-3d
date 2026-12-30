import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { PARK_LAYOUT } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { WeatherCondition } from '../types/vpp';

type SignalLightState = 'green' | 'yellow' | 'red';
type VehicleKind = 'sedan' | 'suv' | 'van';

interface RoadVehicleConfig {
  id: string;
  axis: 'x' | 'z';
  dir: 1 | -1;
  fixedCoord: number;
  startCoord: number;
  minCoord: number;
  maxCoord: number;
  stopLines: number[];
  maxSpeed: number;
  length: number;
  kind: VehicleKind;
  color: string;
}

interface RoadVehicleState {
  pos: number;
  speed: number;
  wheelAngle: number;
  isBraking: boolean;
}

interface Point2D {
  x: number;
  z: number;
}

interface PedestrianConfig {
  id: string;
  loopIndex: number;
  startFraction: number;
  direction: 1 | -1;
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
  dist: number;
  gaitPhase: number;
  umbrellaOpen: number;
  speedMult: number;
  activeScale: number;
  yaw: number;
}

interface ClosedLoopMetrics {
  points: Point2D[];
  segLengths: number[];
  totalLength: number;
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

/** 主十字路口 (44, 0, 88) 四座现代 L 型悬臂信号灯杆（中国标准对向远端布局） */
const TRAFFIC_POLES: Array<{
  id: string;
  position: [number, number, number];
  rotationY: number;
  group: 'ew' | 'ns';
}> = [
  // SW 角：悬臂向东(+X)伸至南行车道上方，灯头朝北(-Z)供南行车辆观看
  {
    id: 'pole-sw',
    position: [PARK_LAYOUT.mainIntersection[0] - 9.2, 0, PARK_LAYOUT.mainIntersection[2] + 10.2],
    rotationY: 0,
    group: 'ns',
  },
  // NE 角：悬臂向西(-X)伸至北行车道上方，灯头朝南(+Z)供北行车辆观看
  {
    id: 'pole-ne',
    position: [PARK_LAYOUT.mainIntersection[0] + 9.2, 0, PARK_LAYOUT.mainIntersection[2] - 10.2],
    rotationY: Math.PI,
    group: 'ns',
  },
  // SE 角：悬臂向北(-Z)伸至东行车道上方，灯头朝西(-X)供东行车辆观看
  {
    id: 'pole-se',
    position: [PARK_LAYOUT.mainIntersection[0] + 9.2, 0, PARK_LAYOUT.mainIntersection[2] + 10.2],
    rotationY: Math.PI / 2,
    group: 'ew',
  },
  // NW 角：悬臂向南(+Z)伸至西行车道上方，灯头朝东(+X)供西行车辆观看
  {
    id: 'pole-nw',
    position: [PARK_LAYOUT.mainIntersection[0] - 9.2, 0, PARK_LAYOUT.mainIntersection[2] - 10.2],
    rotationY: -Math.PI / 2,
    group: 'ew',
  },
];

/** 三面双向市政主路 14 辆写实过路车辆（严格靠右行驶 + 停止线对齐斑马线外缘不压线） */
const ROAD_VEHICLES: RoadVehicleConfig[] = [
  // --- 西南主路 z=+88（东行 +X，靠右南侧车道 z=90.4 / 94.0，斑马线西缘 x=31.8）---
  {
    id: 'sw-e1',
    axis: 'x',
    dir: 1,
    fixedCoord: 90.4,
    startCoord: -16,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [29.0],
    maxSpeed: 12.2,
    length: 4.4,
    kind: 'sedan',
    color: '#f1f5f9',
  },
  {
    id: 'sw-e2',
    axis: 'x',
    dir: 1,
    fixedCoord: 90.4,
    startCoord: -76,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [29.0],
    maxSpeed: 11.5,
    length: 4.5,
    kind: 'suv',
    color: '#0284c7',
  },
  {
    id: 'sw-e3',
    axis: 'x',
    dir: 1,
    fixedCoord: 94.0,
    startCoord: 4,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [29.0],
    maxSpeed: 10.2,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
  },
  // --- 西南主路 z=+88（西行 -X，靠右北侧车道 z=85.6 / 82.0，斑马线东缘 x=56.2）---
  {
    id: 'sw-w1',
    axis: 'x',
    dir: -1,
    fixedCoord: 85.6,
    startCoord: 88,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [59.0],
    maxSpeed: 12.0,
    length: 4.5,
    kind: 'suv',
    color: '#cbd5e1',
  },
  {
    id: 'sw-w2',
    axis: 'x',
    dir: -1,
    fixedCoord: 85.6,
    startCoord: -22,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [59.0],
    maxSpeed: 12.5,
    length: 4.4,
    kind: 'sedan',
    color: '#334155',
  },
  {
    id: 'sw-w3',
    axis: 'x',
    dir: -1,
    fixedCoord: 82.0,
    startCoord: 112,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [59.0],
    maxSpeed: 11.4,
    length: 4.4,
    kind: 'sedan',
    color: '#059669',
  },
  // --- 东南主路 x=+44（南行 +Z，走内道 x=41.6，将外道 x=38.4 留给光储充进出车辆；斑马线北缘 z=74.8）---
  {
    id: 'se-s1',
    axis: 'z',
    dir: 1,
    fixedCoord: 41.6,
    startCoord: 28,
    minCoord: -116,
    maxCoord: 132,
    stopLines: [-100.5, 72.2],
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#94a3b8',
  },
  {
    id: 'se-s2',
    axis: 'z',
    dir: 1,
    fixedCoord: 41.6,
    startCoord: -54,
    minCoord: -116,
    maxCoord: 132,
    stopLines: [-100.5, 72.2],
    maxSpeed: 10.4,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
  },
  // --- 东南主路 x=+44（北行 -Z，靠右东侧车道 x=46.4 / 49.4；斑马线南缘 z=101.2）---
  {
    id: 'se-n1',
    axis: 'z',
    dir: -1,
    fixedCoord: 46.4,
    startCoord: 118,
    minCoord: -116,
    maxCoord: 132,
    stopLines: [103.8, -74.5],
    maxSpeed: 12.1,
    length: 4.5,
    kind: 'suv',
    color: '#f1f5f9',
  },
  {
    id: 'se-n2',
    axis: 'z',
    dir: -1,
    fixedCoord: 46.4,
    startCoord: 12,
    minCoord: -116,
    maxCoord: 132,
    stopLines: [103.8, -74.5],
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#0369a1',
  },
  {
    id: 'se-n3',
    axis: 'z',
    dir: -1,
    fixedCoord: 49.4,
    startCoord: -32,
    minCoord: -116,
    maxCoord: 132,
    stopLines: [103.8, -74.5],
    maxSpeed: 11.2,
    length: 4.5,
    kind: 'suv',
    color: '#475569',
  },
  // --- 东北主路 z=-88（双向车道 z=-85.8 东行 / z=-90.2 西行）---
  {
    id: 'ne-e1',
    axis: 'x',
    dir: 1,
    fixedCoord: -85.8,
    startCoord: -36,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [30.0],
    maxSpeed: 10.6,
    length: 5.2,
    kind: 'van',
    color: '#f8fafc',
  },
  {
    id: 'ne-e2',
    axis: 'x',
    dir: 1,
    fixedCoord: -85.8,
    startCoord: 68,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [30.0],
    maxSpeed: 11.8,
    length: 4.4,
    kind: 'sedan',
    color: '#e2e8f0',
  },
  {
    id: 'ne-w1',
    axis: 'x',
    dir: -1,
    fixedCoord: -90.2,
    startCoord: 82,
    minCoord: -112,
    maxCoord: 126,
    stopLines: [58.0],
    maxSpeed: 12.0,
    length: 4.5,
    kind: 'suv',
    color: '#0ea5e9',
  },
];

/** 5 条经碰撞校验的园区闭合人行步道（精准避开 1#~8# 楼体、草坪岛、树阵、储能站与光储充车棚） */
const RAW_WALK_LOOPS: Point2D[][] = [
  // Loop 0: 1# 西南门户石材广场 & 东侧迎宾步道（5人，精准绕开 [21.5,68.2] 树岛与东侧内部车行道）
  [
    { x: -20.0, z: 75.2 },
    { x: 28.0, z: 75.2 },
    { x: 28.0, z: 52.8 },
    { x: 14.8, z: 52.8 },
    { x: 14.8, z: 73.2 },
    { x: -20.0, z: 73.2 },
  ],
  // Loop 1: 1# / 3# 阳光中庭活力广场环线（4人，精准避开中部车行道与景树）
  [
    { x: -0.8, z: 35.0 },
    { x: 22.2, z: 35.0 },
    { x: 22.2, z: 45.6 },
    { x: -0.8, z: 45.6 },
  ],
  // Loop 2: 2# 综合运维广场西侧庭院环线（4人，环绕 [8.5,-24.5] 与 [8.5,-34] 景观乔木）
  [
    { x: 5.6, z: -22.0 },
    { x: 11.4, z: -22.0 },
    { x: 11.4, z: -48.0 },
    { x: 10.2, z: -48.0 },
    { x: 10.2, z: -39.5 },
    { x: 5.6, z: -39.5 },
  ],
  // Loop 3: 4#～5#～6# 厂房人行通道环线（4人）
  [
    { x: -30.2, z: 4.0 },
    { x: 10.0, z: 4.0 },
    { x: 10.0, z: -19.5 },
    { x: -30.2, z: -19.5 },
  ],
  // Loop 4: 6#～7# 楼间与西侧绿道环线（3人）
  [
    { x: -30.2, z: -19.6 },
    { x: 6.4, z: -19.6 },
    { x: 6.4, z: -40.5 },
    { x: -30.2, z: -40.5 },
  ],
];

const WALK_LOOPS: ClosedLoopMetrics[] = RAW_WALK_LOOPS.map((points) => {
  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    segLengths.push(len);
    totalLength += len;
  }
  return { points, segLengths, totalLength };
});

const UMBRELLA_PALETTE = [
  '#38bdf8', // 晴空蓝
  '#facc15', // 明黄
  '#2dd4bf', // 薄荷青
  '#f8fafc', // 象牙白
  '#1e3a8a', // 深藏青
];

const TOP_COLORS = [
  '#f8fafc', // 简约白衬衫
  '#1e3a5f', // 商务藏青西装
  '#0f766e', // 青碧休闲夹克
  '#475569', // 都市深灰外套
  '#3b82f6', // 清爽晴蓝针织
  '#d6c7b2', // 浅卡其风衣
  '#e11d48', // 珊瑚红开衫
  '#334155', // 墨灰马甲
];

const PANTS_COLORS = ['#1e293b', '#334155', '#0f172a', '#475569', '#3f3f46'];
const SKIN_COLORS = ['#f3c8a8', '#e8b996', '#f0c4a2'];

/** 20 名园区漫步小人配置（5 + 4 + 4 + 4 + 3 = 20） */
const PEDESTRIAN_CONFIGS: PedestrianConfig[] = (() => {
  const counts = [5, 4, 4, 4, 3];
  const list: PedestrianConfig[] = [];
  let idx = 0;
  for (let loopIndex = 0; loopIndex < counts.length; loopIndex += 1) {
    const count = counts[loopIndex];
    for (let k = 0; k < count; k += 1) {
      list.push({
        id: `ped-${idx + 1}`,
        loopIndex,
        startFraction: (k + 0.25) / count,
        direction: idx % 2 === 0 ? 1 : -1,
        baseSpeed: 1.32 + ((idx * 17) % 10) * 0.04,
        topColor: TOP_COLORS[idx % TOP_COLORS.length],
        pantsColor: PANTS_COLORS[idx % PANTS_COLORS.length],
        skinColor: SKIN_COLORS[idx % SKIN_COLORS.length],
        umbrellaColor: UMBRELLA_PALETTE[idx % UMBRELLA_PALETTE.length],
        umbrellaRate: 2.4 + (idx % 5) * 0.32,
        heightScale: 0.94 + (idx % 5) * 0.035,
        // 夜间 22:00-06:30 仅保留一半（10 名值班/夜归人员）
        nightActive: idx % 2 === 0,
      });
      idx += 1;
    }
  }
  return list;
})();

function sampleClosedLoop(
  loop: ClosedLoopMetrics,
  dist: number,
  direction: 1 | -1,
  out: { x: number; z: number; yaw: number }
): void {
  const total = loop.totalLength;
  const wrapped = ((dist % total) + total) % total;
  let remain = wrapped;
  const count = loop.points.length;
  for (let i = 0; i < count; i += 1) {
    const segLen = loop.segLengths[i];
    if (remain <= segLen || i === count - 1) {
      const t = segLen > 0.0001 ? clamp(remain / segLen, 0, 1) : 0;
      const a = loop.points[i];
      const b = loop.points[(i + 1) % count];
      out.x = a.x + (b.x - a.x) * t;
      out.z = a.z + (b.z - a.z) * t;
      const dx = (b.x - a.x) * direction;
      const dz = (b.z - a.z) * direction;
      out.yaw = Math.atan2(dx, dz);
      return;
    }
    remain -= segLen;
  }
}

const PED_SAMPLE = { x: 0, z: 0, yaw: 0 };

/**
 * 市政红绿灯过路车流 + 园区漫步打伞小人系统
 * - 主十字路口 (44, 0, 88) 4 座 L 型悬臂信号灯（16s绿 → 3s黄 → 红 东西/南北互斥）
 * - 14 辆写实轿车/SUV/小型物流厢货在三面市政主路双向行驶，遇红灯平滑减速刹停排队，入夜亮大灯/尾灯
 * - 20 名现代立体漫步小人沿 5 条园区步道自然摆臂迈腿；雨天抬手平滑撑开彩色小雨伞且步速提至 1.25x；深夜人数柔和减半
 */
export function ParkTrafficAndPeople() {
  const assets = useMemo(() => {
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
      color: '#fffbeb',
      emissive: new THREE.Color('#fef3c7'),
      emissiveIntensity: 0.5,
      roughness: 0.15,
    });
    const headlightBeamMat = new THREE.MeshBasicMaterial({
      color: '#fef9c3',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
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
          roughness: 0.2,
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
    const lightBarGeo = new THREE.BoxGeometry(1.54, 0.11, 0.08);
    const beamConeGeo = new THREE.PlaneGeometry(2.8, 6.2);
    beamConeGeo.rotateX(-Math.PI / 2);

    // 3. 20 名漫步小人 + 雨伞共享几何体与材质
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
      headlightBeamMat,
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
      lightBarGeo,
      beamConeGeo,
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
      assets.headlightBeamMat.dispose();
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
      assets.lightBarGeo.dispose();
      assets.beamConeGeo.dispose();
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

  // 交通灯仿真时钟 & 车流状态
  const signalClockRef = useRef<number>(4.5);
  const vehicleStatesRef = useRef<RoadVehicleState[]>([]);
  if (vehicleStatesRef.current.length === 0) {
    vehicleStatesRef.current = ROAD_VEHICLES.map((cfg) => ({
      pos: cfg.startCoord,
      speed: cfg.maxSpeed * 0.72,
      wheelAngle: 0,
      isBraking: false,
    }));
  }

  const vehicleGroupRefs = useRef<(THREE.Group | null)[]>(Array(ROAD_VEHICLES.length).fill(null));
  const vehicleWheelRefs = useRef<(THREE.Group | null)[][]>(
    Array.from({ length: ROAD_VEHICLES.length }, () => [null, null, null, null])
  );
  const vehicleBeamRefs = useRef<(THREE.Mesh | null)[]>(Array(ROAD_VEHICLES.length).fill(null));

  // 20 名漫步小人运行时状态与骨骼节点引用
  const pedStatesRef = useRef<PedestrianRuntime[]>([]);
  if (pedStatesRef.current.length === 0) {
    const initRain = isRainyCondition(useParkStore.getState().telemetry.weather.condition);
    const initHour = useParkStore.getState().simulatedHour;
    const initLateNight = initHour >= 22 || initHour < 6.5;
    pedStatesRef.current = PEDESTRIAN_CONFIGS.map((cfg, i) => {
      const loop = WALK_LOOPS[cfg.loopIndex];
      const startDist = cfg.startFraction * loop.totalLength;
      sampleClosedLoop(loop, startDist, cfg.direction, PED_SAMPLE);
      return {
        dist: startDist,
        gaitPhase: i * 1.15,
        umbrellaOpen: initRain ? 1 : 0,
        speedMult: initRain ? 1.25 : 1.0,
        activeScale: initLateNight && !cfg.nightActive ? 0 : 1,
        yaw: PED_SAMPLE.yaw,
      };
    });
  }

  const pedRootRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedBodyRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedLeftArmRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedRightArmRefs = useRef<(THREE.Group | null)[]>(
    Array(PEDESTRIAN_CONFIGS.length).fill(null)
  );
  const pedLeftLegRefs = useRef<(THREE.Group | null)[]>(Array(PEDESTRIAN_CONFIGS.length).fill(null));
  const pedRightLegRefs = useRef<(THREE.Group | null)[]>(
    Array(PEDESTRIAN_CONFIGS.length).fill(null)
  );
  const pedUmbrellaRefs = useRef<(THREE.Group | null)[]>(
    Array(PEDESTRIAN_CONFIGS.length).fill(null)
  );

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.06);
    const store = useParkStore.getState();
    const { telemetry, isPaused, simulatedHour } = store;
    const motionDt = isPaused ? 0 : dt;
    const elapsed = state.clock.elapsedTime;

    const altDeg = telemetry.solar.altitudeDeg;
    const nightFactor = clamp((7 - altDeg) / 11, 0, 1);

    // ==================== 1. 主十字路口红绿灯相位更新 ====================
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

    // 车辆共享大灯 & 夜间路面光束
    assets.headlightMat.emissiveIntensity = lerp(0.35, 3.0, nightFactor);
    assets.headlightBeamMat.opacity = nightFactor * 0.22;

    // ==================== 2. 14 辆市政过路车流（红绿灯刹停排队 + 车距跟随） ====================
    const vStates = vehicleStatesRef.current;
    for (let i = 0; i < ROAD_VEHICLES.length; i += 1) {
      const cfg = ROAD_VEHICLES[i];
      const st = vStates[i];
      const span = cfg.maxCoord - cfg.minCoord;
      const mySignal = cfg.axis === 'x' ? phase.ew : phase.ns;

      let targetSpeed = cfg.maxSpeed;

      // 2A. 路口停止线红灯/黄灯检测
      for (let s = 0; s < cfg.stopLines.length; s += 1) {
        const stopLine = cfg.stopLines[s];
        const distToStop = (stopLine - st.pos) * cfg.dir;
        if (distToStop > 0 && distToStop < 28) {
          const mustStop = mySignal === 'red' || (mySignal === 'yellow' && distToStop > 5.5);
          if (mustStop) {
            const stopDist = Math.max(0, distToStop - 1.1);
            const vStop = stopDist <= 0.15 ? 0 : Math.sqrt(stopDist * 2 * 3.4);
            if (vStop < targetSpeed) targetSpeed = vStop;
          }
        }
      }

      // 2B. 同车道前车间距检测（自动排队不追尾）
      let minGap = 999;
      let leadLength = 4.5;
      for (let j = 0; j < ROAD_VEHICLES.length; j += 1) {
        if (i === j) continue;
        const otherCfg = ROAD_VEHICLES[j];
        if (
          otherCfg.axis !== cfg.axis ||
          otherCfg.dir !== cfg.dir ||
          Math.abs(otherCfg.fixedCoord - cfg.fixedCoord) > 0.5
        ) {
          continue;
        }
        let rawDelta = (vStates[j].pos - st.pos) * cfg.dir;
        if (rawDelta <= 0) rawDelta += span;
        if (rawDelta < minGap) {
          minGap = rawDelta;
          leadLength = otherCfg.length;
        }
      }

      const safeGap = (cfg.length + leadLength) * 0.5 + 3.8;
      if (minGap < 24) {
        const vFollow =
          minGap <= safeGap
            ? 0
            : cfg.maxSpeed * clamp((minGap - safeGap) / (24 - safeGap), 0, 1);
        if (vFollow < targetSpeed) targetSpeed = vFollow;
      }

      if (motionDt > 0) {
        if (st.speed < targetSpeed) {
          st.speed = Math.min(targetSpeed, st.speed + 5.6 * motionDt);
          st.isBraking = false;
        } else if (st.speed > targetSpeed) {
          const decel = st.speed - targetSpeed > 2 ? 9.0 : 6.2;
          st.speed = Math.max(targetSpeed, st.speed - decel * motionDt);
          st.isBraking = true;
        } else {
          st.isBraking = st.speed < 0.35;
        }

        st.pos += st.speed * cfg.dir * motionDt;
        if (cfg.dir === 1 && st.pos > cfg.maxCoord) {
          st.pos = cfg.minCoord + (st.pos - cfg.maxCoord);
        } else if (cfg.dir === -1 && st.pos < cfg.minCoord) {
          st.pos = cfg.maxCoord - (cfg.minCoord - st.pos);
        }
        st.wheelAngle += (st.speed * motionDt) / 0.33;
      }

      // 刹车灯与夜间尾灯强度
      const baseTail = lerp(0.28, 1.65, nightFactor);
      assets.vehicleTailMats[i].emissiveIntensity = st.isBraking ? Math.max(baseTail, 2.75) : baseTail;

      const grp = vehicleGroupRefs.current[i];
      if (grp) {
        if (cfg.axis === 'x') {
          grp.position.set(st.pos, 0.04, cfg.fixedCoord);
          grp.rotation.y = cfg.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
        } else {
          grp.position.set(cfg.fixedCoord, 0.04, st.pos);
          grp.rotation.y = cfg.dir === 1 ? 0 : Math.PI;
        }
      }

      const wheels = vehicleWheelRefs.current[i];
      for (let w = 0; w < 4; w += 1) {
        const wg = wheels[w];
        if (wg) wg.rotation.x = st.wheelAngle;
      }

      const beam = vehicleBeamRefs.current[i];
      if (beam) {
        beam.visible = nightFactor > 0.08;
      }
    }

    // ==================== 3. 20 名园区漫步小人 + 雨天自动撑小雨伞 ====================
    const isRainy = isRainyCondition(telemetry.weather.condition);
    const isLateNight = simulatedHour >= 22 || simulatedHour < 6.5;
    const pedStates = pedStatesRef.current;

    for (let i = 0; i < PEDESTRIAN_CONFIGS.length; i += 1) {
      const cfg = PEDESTRIAN_CONFIGS[i];
      const st = pedStates[i];
      const loop = WALK_LOOPS[cfg.loopIndex];

      // 深夜 22:00-06:30 活跃人数柔和减半
      const targetActive = isLateNight && !cfg.nightActive ? 0 : 1;
      st.activeScale = lerp(st.activeScale, targetActive, Math.min(1, dt * 2.5));

      const root = pedRootRefs.current[i];
      if (!root) continue;

      if (st.activeScale < 0.02) {
        root.visible = false;
        continue;
      }
      root.visible = true;

      // 雨伞平滑展开/收起（0 -> 1）与雨天步速微增 1.25x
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
        st.dist += walkSpeed * cfg.direction * motionDt;
        st.gaitPhase += motionDt * walkSpeed * 4.4;
      }

      sampleClosedLoop(loop, st.dist, cfg.direction, PED_SAMPLE);
      st.yaw = lerpAngle(st.yaw, PED_SAMPLE.yaw, Math.min(1, dt * 9));

      const finalScale = cfg.heightScale * st.activeScale;
      root.position.set(PED_SAMPLE.x, 0.04, PED_SAMPLE.z);
      root.rotation.y = st.yaw;
      root.scale.setScalar(finalScale);

      // 自然摆臂与迈腿正弦步态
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

      // 右臂在撑伞时平滑抬起前伸稳稳握持伞柄，收伞后恢复自然摆臂
      const rightArm = pedRightArmRefs.current[i];
      const uSmooth = st.umbrellaOpen * st.umbrellaOpen * (3 - 2 * st.umbrellaOpen);
      if (rightArm) {
        const drySwing = swing * 0.38;
        rightArm.rotation.x = lerp(drySwing, -1.48, uSmooth);
        rightArm.rotation.z = lerp(0, -0.08, uSmooth);
      }

      // 头顶现代小雨伞平滑缩放展开（与伞柄严格共轴，自然向头顶中心微倾并随微风轻晃）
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
      {/* ==================== 1. 主十字路口 (44, 0, 88) 四座 L 型悬臂红绿灯 ==================== */}
      {TRAFFIC_POLES.map((pole) => {
        const rMat = pole.group === 'ew' ? assets.ewRedMat : assets.nsRedMat;
        const yMat = pole.group === 'ew' ? assets.ewYellowMat : assets.nsYellowMat;
        const gMat = pole.group === 'ew' ? assets.ewGreenMat : assets.nsGreenMat;
        return (
          <group
            key={pole.id}
            position={pole.position}
            rotation={[0, pole.rotationY, 0]}
          >
            {/* 基座与立杆 */}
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
            {/* 水平悬臂横杆（向局部 +X 延伸） */}
            <mesh
              position={[2.95, 6.22, 0]}
              geometry={assets.poleArmGeo}
              material={assets.poleSteelMat}
              castShadow
            />
            {/* 红黄绿三色悬臂灯箱 */}
            <group position={[4.15, 6.18, 0]}>
              <mesh
                geometry={assets.signalHousingGeo}
                material={assets.signalBoxMat}
                castShadow
              />
              {/* 红灯 */}
              <mesh position={[-0.5, 0, 0]} geometry={assets.signalLensGeo} material={rMat} />
              <mesh
                position={[-0.5, 0.21, -0.22]}
                geometry={assets.signalVisorGeo}
                material={assets.signalBoxMat}
              />
              {/* 黄灯 */}
              <mesh position={[0, 0, 0]} geometry={assets.signalLensGeo} material={yMat} />
              <mesh
                position={[0, 0.21, -0.22]}
                geometry={assets.signalVisorGeo}
                material={assets.signalBoxMat}
              />
              {/* 绿灯 */}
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

      {/* ==================== 2. 三面市政主路 14 辆写实过路车辆 ==================== */}
      {ROAD_VEHICLES.map((cfg, i) => {
        const isVan = cfg.kind === 'van';
        const isSuv = cfg.kind === 'suv';
        const wheelZ = isVan ? 1.56 : 1.36;
        const wheelX = isVan ? 0.96 : 0.9;
        const frontZ = isVan ? 2.48 : isSuv ? 2.25 : 2.18;
        const rearZ = isVan ? -2.46 : isSuv ? -2.25 : -2.18;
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
                {/* 小型纯电物流厢货驾驶室 + 货厢 + 新能源青蓝条纹 */}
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

            {/* 前大灯 (+Z) 与后尾灯/刹车灯 (-Z) */}
            <mesh
              position={[0, isVan ? 0.68 : isSuv ? 0.72 : 0.62, frontZ]}
              geometry={assets.lightBarGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[0, isVan ? 0.68 : isSuv ? 0.76 : 0.66, rearZ]}
              geometry={assets.lightBarGeo}
              material={assets.vehicleTailMats[i]}
            />

            {/* 夜间前大灯轻柔路面光束 */}
            <mesh
              ref={(el) => {
                vehicleBeamRefs.current[i] = el;
              }}
              position={[0, 0.08, frontZ + 3.1]}
              geometry={assets.beamConeGeo}
              material={assets.headlightBeamMat}
              visible={false}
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

      {/* ==================== 3. 20 名园区漫步立体小人 + 雨天自动撑小雨伞 ==================== */}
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
            {/* 躯干与头部（随步态微幅上下起伏） */}
            <group
              ref={(el) => {
                pedBodyRefs.current[i] = el;
              }}
            >
              {/* 胶囊身体 */}
              <mesh
                position={[0, 1.04, 0]}
                geometry={assets.torsoGeo}
                material={topMat}
                castShadow
              />
              {/* 圆头 + 发冠 */}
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

              {/* 左臂（肩关节枢轴 y=1.24） */}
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

              {/* 右臂（肩关节枢轴 y=1.24，雨天平滑抬起持伞） */}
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

              {/* 内置现代小雨伞（握把精准落在抬起的右手中，伞柄与伞面共轴微倾遮护头顶） */}
              <group
                position={[-0.19, 1.21, 0.34]}
                ref={(el) => {
                  pedUmbrellaRefs.current[i] = el;
                }}
                visible={false}
              >
                {/* 伞把 */}
                <mesh
                  position={[0, -0.02, 0]}
                  geometry={assets.umbrellaHandleGeo}
                  material={assets.umbrellaHandleMat}
                />
                {/* 细长金属伞柄 */}
                <mesh
                  position={[0, 0.44, 0]}
                  geometry={assets.umbrellaShaftGeo}
                  material={assets.umbrellaShaftMat}
                  castShadow
                />
                {/* 彩色圆锥伞面（与伞柄严格共轴） */}
                <mesh
                  position={[0, 0.85, 0]}
                  geometry={assets.umbrellaCanopyGeo}
                  material={canopyMat}
                  castShadow
                />
                {/* 金属伞尖 */}
                <mesh
                  position={[0, 1.0, 0]}
                  geometry={assets.umbrellaTipGeo}
                  material={assets.umbrellaShaftMat}
                />
              </group>
            </group>

            {/* 左腿（髋关节枢轴 y=0.74） */}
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

            {/* 右腿（髋关节枢轴 y=0.74） */}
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
