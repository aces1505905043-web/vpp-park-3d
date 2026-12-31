import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { CHARGING_STATION_CONFIG } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import { getHeadlightGlowTexture, getTaillightGlowTexture } from './fxTextures';
import { createTiledSolarTextures } from './textures';
import type { ChargingPileStatus, ExternalBaySyncPayload } from '../types/vpp';

const STATION_CENTER = CHARGING_STATION_CONFIG.center;
const STATION_YAW = CHARGING_STATION_CONFIG.yawRad;
const STATION_PARCEL_U = CHARGING_STATION_CONFIG.parcelCenter[0]; // 31
const PILES = CHARGING_STATION_CONFIG.piles;

/** 东南主路(u=52, 宽16m)靠园区南行外道 u=46.6 -> 站内局部 u = +15.6；东侧次入口 u=44 -> 局部 u = +13.0 */
const ROAD_LOCAL_U = 46.6 - STATION_PARCEL_U;
const GATE_LOCAL_U = 44.0 - STATION_PARCEL_U;

type EvPhase = 'absent' | 'entering' | 'parking' | 'charging' | 'occupied_idle' | 'exiting';

interface EvFleetPreset {
  plate: string;
  model: string;
  color: string;
  isSuv: boolean;
}

const EV_FLEET_POOL: EvFleetPreset[] = [
  { plate: 'EV·D82916', model: '比亚迪汉 EV', color: '#f1f5f9', isSuv: false },
  { plate: 'EV·F10382', model: '小鹏 G6', color: '#cbd5e1', isSuv: true },
  { plate: 'EV·D65921', model: '蔚来 ET5', color: '#0284c7', isSuv: false },
  { plate: 'EV·D39104', model: '特斯拉 Model Y', color: '#334155', isSuv: true },
  { plate: 'EV·F77219', model: '问界 M7', color: '#059669', isSuv: true },
  { plate: 'EV·D54820', model: '广汽埃安 Y', color: '#e2e8f0', isSuv: true },
  { plate: 'EV·D91245', model: '极氪 001', color: '#0ea5e9', isSuv: false },
  { plate: 'EV·F20468', model: '比亚迪海豹', color: '#10b981', isSuv: false },
  { plate: 'EV·D61833', model: '理想 L7', color: '#475569', isSuv: true },
  { plate: 'EV·D48291', model: '深蓝 SL03', color: '#94a3b8', isSuv: false },
  { plate: 'EV·F88310', model: '吉利银河 E5', color: '#f8fafc', isSuv: true },
  { plate: 'EV·D11907', model: '阿维塔 12', color: '#0369a1', isSuv: false },
];

const LAMP_COLORS: Record<ChargingPileStatus, THREE.Color> = {
  idle: new THREE.Color('#38bdf8'),
  charging: new THREE.Color('#10b981'),
  occupied_idle: new THREE.Color('#8b5cf6'),
  reserved: new THREE.Color('#a78bfa'),
  vpp_throttled: new THREE.Color('#f59e0b'),
};

const COLOR_HIGHLIGHT_GOLD = new THREE.Color('#fbbf24');
const COLOR_EMERALD = new THREE.Color('#10b981');
const COLOR_EMERALD_BRIGHT = new THREE.Color('#34d399');
const COLOR_SKY = new THREE.Color('#38bdf8');
const COLOR_AMBER = new THREE.Color('#f59e0b');
const COLOR_SLATE = new THREE.Color('#64748b');
const COLOR_VIOLET = new THREE.Color('#8b5cf6');

interface Waypoint2D {
  x: number;
  z: number;
}

interface BayVehicleActor {
  bayIndex: number;
  phase: EvPhase;
  phaseTime: number;
  phaseDuration: number;
  colorHex: string;
  isSuv: boolean;
  plate: string;
  model: string;
  soc: number;
  targetSoc: number;
  x: number;
  z: number;
  yaw: number;
  wheelAngle: number;
  waypoints: Waypoint2D[];
  segLengths: number[];
  totalLen: number;
  travelDist: number;
  parkStartX: number;
  parkStartZ: number;
  parkStartYaw: number;
  parkEndX: number;
  parkEndZ: number;
  parkEndYaw: number;
}

interface PendingSyncItem {
  bayIndex: number;
  payload: ExternalBaySyncPayload;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function getLocalBayYaw(bayIndex: number): number {
  return PILES[bayIndex].row === 'north_dc' ? 0 : Math.PI;
}

/** 构造二次贝塞尔采样点以平滑车辆过弯 */
function appendQuadCurve(
  out: Waypoint2D[],
  p0x: number,
  p0z: number,
  p1x: number,
  p1z: number,
  p2x: number,
  p2z: number,
  steps: number
): void {
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const inv = 1 - t;
    out.push({
      x: inv * inv * p0x + 2 * inv * t * p1x + t * t * p2x,
      z: inv * inv * p0z + 2 * inv * t * p1z + t * t * p2z,
    });
  }
}

/** 生成从 28° 东南主路靠园区外道(localU=15.6)经东侧次入口(localU=13.0)驶入中央通道再到目标泊位的局部轨迹 */
function buildEnterWaypoints(bayIndex: number): Waypoint2D[] {
  const pile = PILES[bayIndex];
  const lx = pile.localPosition[0];
  const isNorth = pile.row === 'north_dc';
  const entryAisleZ = isNorth ? -0.9 : -0.6;
  const stageX = lx + 1.5;
  const stageZ = isNorth ? 0.5 : -1.7;

  const pts: Waypoint2D[] = [
    { x: ROAD_LOCAL_U, z: -28 },
    { x: ROAD_LOCAL_U, z: -5.4 },
  ];
  appendQuadCurve(pts, ROAD_LOCAL_U, -5.4, ROAD_LOCAL_U, entryAisleZ, GATE_LOCAL_U - 1.0, entryAisleZ, 6);
  const preStageX = Math.min(GATE_LOCAL_U - 1.8, stageX + 1.6);
  if (stageX < GATE_LOCAL_U - 1.8) {
    pts.push({ x: preStageX, z: entryAisleZ });
  }
  appendQuadCurve(pts, preStageX, entryAisleZ, stageX + 0.6, entryAisleZ, stageX, stageZ, 4);
  return pts;
}

/** 生成车位驶出 → 中央通道东行 → 经东侧次入口(localU=13.0)右转汇入东南主路外道(localU=15.6)的局部轨迹 */
function buildExitWaypoints(bayIndex: number): Waypoint2D[] {
  const pile = PILES[bayIndex];
  const lx = pile.localPosition[0];
  const lz = pile.localPosition[2];
  const isNorth = pile.row === 'north_dc';
  const exitAisleZ = 1.25;

  const pts: Waypoint2D[] = [{ x: lx, z: lz }];
  const pullOutZ = isNorth ? lz + 2.6 : lz - 2.6;
  pts.push({ x: lx, z: pullOutZ });
  const curveEndX = Math.min(GATE_LOCAL_U - 1.6, lx + 3.2);
  appendQuadCurve(pts, lx, pullOutZ, lx + 0.3, exitAisleZ, curveEndX, exitAisleZ, 6);
  pts.push({ x: GATE_LOCAL_U - 0.6, z: exitAisleZ });
  appendQuadCurve(pts, GATE_LOCAL_U - 0.6, exitAisleZ, ROAD_LOCAL_U, exitAisleZ, ROAD_LOCAL_U, 5.6, 6);
  pts.push({ x: ROAD_LOCAL_U, z: 46 });
  return pts;
}

function computePathMetrics(pts: Waypoint2D[]): { segLengths: number[]; totalLen: number } {
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const dx = pts[i + 1].x - pts[i].x;
    const dz = pts[i + 1].z - pts[i].z;
    const len = Math.hypot(dx, dz);
    segLengths.push(len);
    totalLen += len;
  }
  return { segLengths, totalLen };
}

function samplePath(
  pts: Waypoint2D[],
  segLengths: number[],
  dist: number,
  out: { x: number; z: number; yaw: number }
): void {
  let remain = dist;
  for (let i = 0; i < segLengths.length; i += 1) {
    const segLen = segLengths[i];
    if (remain <= segLen || i === segLengths.length - 1) {
      const t = segLen > 0.0001 ? clamp(remain / segLen, 0, 1) : 1;
      const a = pts[i];
      const b = pts[i + 1];
      out.x = a.x + (b.x - a.x) * t;
      out.z = a.z + (b.z - a.z) * t;
      out.yaw = Math.atan2(b.x - a.x, b.z - a.z);
      return;
    }
    remain -= segLen;
  }
}

const SAMPLE_OUT = { x: 0, z: 0, yaw: 0 };

/**
 * 光储充一体化广场 + 28° 斜角动态新能源充电车流
 * - 整体包裹于 CHARGING_STATION_CONFIG.center + yawRad(28°)，与东侧次入口中央通道精准贯通
 * - 双排悬臂钢结构光伏车棚 + 12 台交直流智能桩（VPP 有序降载/DR 时即时全站琥珀色呼吸脉动）
 * - 流线型圆润 LED 前大灯与贯穿式圆角尾灯组 + 贴地柔边径向渐隐光晕贴片（零硬边、白昼自动隐匿）
 */
export function SolarChargingStation() {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const setHoveredEntity = useParkStore((s) => s.setHoveredEntity);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const hoveredEntityId = useParkStore((s) => s.hoveredEntityId);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const showLabels = useParkStore((s) => s.showLabels);
  const activePiles = useParkStore((s) => s.telemetry.charging.activePiles);
  const totalPowerKw = useParkStore((s) => s.telemetry.charging.totalPowerKw);
  const isVppThrottled = useParkStore((s) => s.telemetry.charging.isVppThrottled);
  const controlMode = useParkStore((s) => s.telemetry.charging.controlMode);
  const isDaytime = useParkStore((s) => s.telemetry.solar.isDaytime);

  const isSelected = selectedEntityId === 'charging';
  const isHovered = hoveredEntityId === 'charging';
  const showAmberBadge = isVppThrottled || controlMode === 'vpp_throttled';

  // 共享光伏纹理（2 块车棚大面片）
  const solarTex = useMemo(
    () =>
      createTiledSolarTextures(
        CHARGING_STATION_CONFIG.canopyWidth,
        CHARGING_STATION_CONFIG.canopyDepth
      ),
    []
  );

  // 共享几何体与材质（大幅压低 Draw Call 并防止泄漏）
  const assets = useMemo(() => {
    const headlightGlowTex = getHeadlightGlowTexture();
    const taillightGlowTex = getTaillightGlowTexture();

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#2c3543',
      metalness: 0.62,
      roughness: 0.36,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      metalness: 0.55,
      roughness: 0.42,
    });
    const aluFrameMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.72,
      roughness: 0.28,
    });
    const concreteBaseMat = new THREE.MeshStandardMaterial({
      color: '#b8c3cf',
      roughness: 0.84,
      metalness: 0.05,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.72,
      metalness: 0.08,
    });
    const laneLineMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.6,
    });
    const bayAccentDcMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      roughness: 0.55,
    });
    const bayAccentAcMat = new THREE.MeshStandardMaterial({
      color: '#059669',
      roughness: 0.55,
    });
    const wheelStopMat = new THREE.MeshStandardMaterial({
      color: '#eab308',
      roughness: 0.5,
    });
    const chargerHousingMat = new THREE.MeshStandardMaterial({
      color: '#eef2f6',
      roughness: 0.32,
      metalness: 0.25,
    });
    const chargerScreenMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      emissive: new THREE.Color('#0ea5e9'),
      emissiveIntensity: 0.55,
      roughness: 0.2,
    });
    const canopyLedMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: new THREE.Color('#e0f2fe'),
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });
    const fasciaGlowMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: new THREE.Color('#38bdf8'),
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const pvSlabMat = new THREE.MeshStandardMaterial({
      map: solarTex.map,
      roughnessMap: solarTex.roughnessMap,
      roughness: 0.35,
      metalness: 0.35,
    });

    // 车辆共享材质
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#0f172a',
      roughness: 0.12,
      metalness: 0.86,
    });
    const tireMat = new THREE.MeshStandardMaterial({
      color: '#18181b',
      roughness: 0.85,
      metalness: 0.05,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.28,
      metalness: 0.82,
    });
    const greenPlateMat = new THREE.MeshStandardMaterial({
      color: '#4ade80',
      emissive: new THREE.Color('#22c55e'),
      emissiveIntensity: 0.18,
      roughness: 0.4,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: '#fffdf5',
      emissive: new THREE.Color('#fef3c7'),
      emissiveIntensity: 0.75,
      roughness: 0.14,
    });
    const drlMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: new THREE.Color('#e0f2fe'),
      emissiveIntensity: 0.9,
      roughness: 0.18,
    });
    const taillightMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      emissive: new THREE.Color('#ef4444'),
      emissiveIntensity: 0.55,
      roughness: 0.18,
    });

    // 贴地柔边径向渐隐光晕材质（行驶态/泊车态 2 组共享材质，零 PointLight 性能负担）
    const movingHeadGlowMat = new THREE.MeshBasicMaterial({
      map: headlightGlowTex,
      color: '#fffbeb',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const parkedHeadGlowMat = new THREE.MeshBasicMaterial({
      map: headlightGlowTex,
      color: '#fffbeb',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const movingTailGlowMat = new THREE.MeshBasicMaterial({
      map: taillightGlowTex,
      color: '#ff4d4f',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const parkedTailGlowMat = new THREE.MeshBasicMaterial({
      map: taillightGlowTex,
      color: '#ff4d4f',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    // 每台桩独立的状态灯材质与充电线材质（共 12 组，支持单桩独立呼吸/变色）
    const lampMats = PILES.map(
      () =>
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: new THREE.Color('#38bdf8'),
          emissiveIntensity: 1.4,
          roughness: 0.2,
        })
    );
    const cableMats = PILES.map(
      () =>
        new THREE.MeshStandardMaterial({
          color: '#10b981',
          emissive: new THREE.Color('#10b981'),
          emissiveIntensity: 0.9,
          roughness: 0.35,
          metalness: 0.2,
        })
    );

    // 12 辆动态车各自独立的车漆材质（运行时零新建材质即可切换颜色）
    const evBodyMats = PILES.map(
      (_, i) =>
        new THREE.MeshStandardMaterial({
          color: EV_FLEET_POOL[i % EV_FLEET_POOL.length].color,
          metalness: 0.52,
          roughness: 0.24,
        })
    );

    // 共享充电桩曲线电缆几何体
    const cableCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.28, 1.05, 0.12),
      new THREE.Vector3(0.58, 0.42, 0.55),
      new THREE.Vector3(0.52, 0.32, 1.05),
      new THREE.Vector3(0.32, 0.72, 1.42),
    ]);
    const cableGeo = new THREE.TubeGeometry(cableCurve, 14, 0.032, 6, false);

    // 共享车辆几何体 + 圆润流线 LED 车灯组 + 柔边地面光晕平面
    const sedanLowerGeo = new THREE.BoxGeometry(1.84, 0.56, 4.36);
    const sedanCabinGeo = new THREE.BoxGeometry(1.58, 0.48, 2.22);
    const sedanWindshieldGeo = new THREE.BoxGeometry(1.52, 0.42, 2.48);
    const suvLowerGeo = new THREE.BoxGeometry(1.9, 0.66, 4.46);
    const suvCabinGeo = new THREE.BoxGeometry(1.66, 0.58, 2.52);
    const suvWindshieldGeo = new THREE.BoxGeometry(1.6, 0.5, 2.74);
    const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.26, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const plateGeo = new THREE.BoxGeometry(0.46, 0.12, 0.04);

    // 圆润流线前大灯豆 & 贯穿日行灯丝 & 圆角贯穿尾灯
    const headlightPodGeo = new THREE.CapsuleGeometry(0.048, 0.26, 5, 10);
    headlightPodGeo.rotateZ(Math.PI / 2);
    const drlStripGeo = new THREE.CapsuleGeometry(0.018, 1.12, 4, 8);
    drlStripGeo.rotateZ(Math.PI / 2);
    const taillightBarGeo = new THREE.CapsuleGeometry(0.03, 1.44, 5, 10);
    taillightBarGeo.rotateZ(Math.PI / 2);
    const taillightPodGeo = new THREE.SphereGeometry(0.056, 10, 8);
    taillightPodGeo.scale(1.38, 0.72, 0.62);

    // 地面柔边光晕贴片（rotateX(-PI/2) + rotateY(PI) 使贴图光源端贴近车头，扇面顺着 +Z 向前铺开）
    const headGlowGeo = new THREE.PlaneGeometry(2.75, 4.4);
    headGlowGeo.rotateX(-Math.PI / 2);
    headGlowGeo.rotateY(Math.PI);

    const tailGlowGeo = new THREE.PlaneGeometry(2.25, 1.7);
    tailGlowGeo.rotateX(-Math.PI / 2);

    // 共享充电桩几何体
    const dcPlinthGeo = new THREE.BoxGeometry(0.84, 0.16, 0.58);
    const dcBodyGeo = new THREE.BoxGeometry(0.72, 1.92, 0.46);
    const dcScreenGeo = new THREE.BoxGeometry(0.46, 0.62, 0.04);
    const dcLampGeo = new THREE.BoxGeometry(0.68, 0.12, 0.42);

    const acPlinthGeo = new THREE.BoxGeometry(0.5, 0.14, 0.38);
    const acBodyGeo = new THREE.BoxGeometry(0.38, 1.48, 0.28);
    const acScreenGeo = new THREE.BoxGeometry(0.24, 0.38, 0.04);
    const acLampGeo = new THREE.BoxGeometry(0.38, 0.11, 0.28);

    // 车棚结构共享几何体
    const colFootGeo = new THREE.BoxGeometry(0.56, 0.32, 0.56);
    const colPostGeo = new THREE.BoxGeometry(0.28, 3.95, 0.32);
    const rafterBeamGeo = new THREE.BoxGeometry(0.22, 0.24, 6.4);
    const diagBraceGeo = new THREE.BoxGeometry(0.16, 0.18, 2.5);
    const mainGirderGeo = new THREE.BoxGeometry(17.3, 0.24, 0.26);
    const pvSlabGeo = new THREE.BoxGeometry(17.4, 0.08, 6.55);
    const pvFrameGeo = new THREE.BoxGeometry(17.55, 0.13, 6.7);
    const ledStripGeo = new THREE.BoxGeometry(15.6, 0.06, 0.18);

    return {
      steelMat,
      darkTrimMat,
      aluFrameMat,
      concreteBaseMat,
      apronMat,
      laneLineMat,
      bayAccentDcMat,
      bayAccentAcMat,
      wheelStopMat,
      chargerHousingMat,
      chargerScreenMat,
      canopyLedMat,
      fasciaGlowMat,
      pvSlabMat,
      glassMat,
      tireMat,
      rimMat,
      greenPlateMat,
      headlightMat,
      drlMat,
      taillightMat,
      movingHeadGlowMat,
      parkedHeadGlowMat,
      movingTailGlowMat,
      parkedTailGlowMat,
      lampMats,
      cableMats,
      evBodyMats,
      cableGeo,
      sedanLowerGeo,
      sedanCabinGeo,
      sedanWindshieldGeo,
      suvLowerGeo,
      suvCabinGeo,
      suvWindshieldGeo,
      wheelGeo,
      rimGeo,
      plateGeo,
      headlightPodGeo,
      drlStripGeo,
      taillightBarGeo,
      taillightPodGeo,
      headGlowGeo,
      tailGlowGeo,
      dcPlinthGeo,
      dcBodyGeo,
      dcScreenGeo,
      dcLampGeo,
      acPlinthGeo,
      acBodyGeo,
      acScreenGeo,
      acLampGeo,
      colFootGeo,
      colPostGeo,
      rafterBeamGeo,
      diagBraceGeo,
      mainGirderGeo,
      pvSlabGeo,
      pvFrameGeo,
      ledStripGeo,
    };
  }, [solarTex]);

  // 卸载时释放本地创建的纹理、几何体与材质
  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
      solarTex.map.dispose();
      solarTex.roughnessMap.dispose();
      assets.steelMat.dispose();
      assets.darkTrimMat.dispose();
      assets.aluFrameMat.dispose();
      assets.concreteBaseMat.dispose();
      assets.apronMat.dispose();
      assets.laneLineMat.dispose();
      assets.bayAccentDcMat.dispose();
      assets.bayAccentAcMat.dispose();
      assets.wheelStopMat.dispose();
      assets.chargerHousingMat.dispose();
      assets.chargerScreenMat.dispose();
      assets.canopyLedMat.dispose();
      assets.fasciaGlowMat.dispose();
      assets.pvSlabMat.dispose();
      assets.glassMat.dispose();
      assets.tireMat.dispose();
      assets.rimMat.dispose();
      assets.greenPlateMat.dispose();
      assets.headlightMat.dispose();
      assets.drlMat.dispose();
      assets.taillightMat.dispose();
      assets.movingHeadGlowMat.dispose();
      assets.parkedHeadGlowMat.dispose();
      assets.movingTailGlowMat.dispose();
      assets.parkedTailGlowMat.dispose();
      assets.lampMats.forEach((m) => m.dispose());
      assets.cableMats.forEach((m) => m.dispose());
      assets.evBodyMats.forEach((m) => m.dispose());
      assets.cableGeo.dispose();
      assets.sedanLowerGeo.dispose();
      assets.sedanCabinGeo.dispose();
      assets.sedanWindshieldGeo.dispose();
      assets.suvLowerGeo.dispose();
      assets.suvCabinGeo.dispose();
      assets.suvWindshieldGeo.dispose();
      assets.wheelGeo.dispose();
      assets.rimGeo.dispose();
      assets.plateGeo.dispose();
      assets.headlightPodGeo.dispose();
      assets.drlStripGeo.dispose();
      assets.taillightBarGeo.dispose();
      assets.taillightPodGeo.dispose();
      assets.headGlowGeo.dispose();
      assets.tailGlowGeo.dispose();
      assets.dcPlinthGeo.dispose();
      assets.dcBodyGeo.dispose();
      assets.dcScreenGeo.dispose();
      assets.dcLampGeo.dispose();
      assets.acPlinthGeo.dispose();
      assets.acBodyGeo.dispose();
      assets.acScreenGeo.dispose();
      assets.acLampGeo.dispose();
      assets.colFootGeo.dispose();
      assets.colPostGeo.dispose();
      assets.rafterBeamGeo.dispose();
      assets.diagBraceGeo.dispose();
      assets.mainGirderGeo.dispose();
      assets.pvSlabGeo.dispose();
      assets.pvFrameGeo.dispose();
      assets.ledStripGeo.dispose();
    };
  }, [assets, solarTex]);

  // 12 辆车、路面柔边光晕与 12 条充电线的 Three 引用
  const evGroupRefs = useRef<(THREE.Group | null)[]>(Array(12).fill(null));
  const evSedanRefs = useRef<(THREE.Group | null)[]>(Array(12).fill(null));
  const evSuvRefs = useRef<(THREE.Group | null)[]>(Array(12).fill(null));
  const evHeadGlowRefs = useRef<(THREE.Mesh | null)[]>(Array(12).fill(null));
  const evTailGlowRefs = useRef<(THREE.Mesh | null)[]>(Array(12).fill(null));
  const evWheelRefs = useRef<(THREE.Group | null)[][]>(
    Array.from({ length: 12 }, () => [null, null, null, null])
  );
  const cableMeshRefs = useRef<(THREE.Mesh | null)[]>(Array(12).fill(null));
  const northLightRef = useRef<THREE.PointLight | null>(null);
  const southLightRef = useRef<THREE.PointLight | null>(null);

  // 动态车流状态机（纯 ref 维护，绝不在 useFrame 内触发 React setState）
  const actorsRef = useRef<BayVehicleActor[]>([]);
  const fleetCursorRef = useRef<number>(12);
  const spawnTimerRef = useRef<number>(2.4);
  const lastHourRef = useRef<number>(useParkStore.getState().simulatedHour);
  const pendingSyncRef = useRef<PendingSyncItem[]>([]);

  if (actorsRef.current.length === 0) {
    const initialPiles = useParkStore.getState().telemetry.charging.piles;
    actorsRef.current = PILES.map((cfg, idx) => {
      const snap = initialPiles[idx];
      const occupied =
        snap &&
        (snap.status === 'charging' ||
          snap.status === 'vpp_throttled' ||
          snap.status === 'occupied_idle');
      const preset = EV_FLEET_POOL[idx % EV_FLEET_POOL.length];
      const colorHex = snap?.vehicleColor || preset.color;
      const localYaw = getLocalBayYaw(idx);
      return {
        bayIndex: idx,
        phase: occupied
          ? snap.status === 'occupied_idle'
            ? 'occupied_idle'
            : 'charging'
          : 'absent',
        phaseTime: 0,
        phaseDuration:
          snap?.status === 'occupied_idle' ? 5 + (idx % 4) * 2.5 : 14 + ((idx * 11) % 34),
        colorHex,
        isSuv: preset.isSuv,
        plate: snap?.vehiclePlate || preset.plate,
        model: snap?.vehicleModel || preset.model,
        soc: snap?.vehicleSoc ?? 42,
        targetSoc: snap?.targetSoc ?? (cfg.type === 'dc_fast' ? 85 : 92),
        x: cfg.localPosition[0],
        z: cfg.localPosition[2],
        yaw: localYaw,
        wheelAngle: 0,
        waypoints: [],
        segLengths: [],
        totalLen: 0,
        travelDist: 0,
        parkStartX: 0,
        parkStartZ: 0,
        parkStartYaw: 0,
        parkEndX: cfg.localPosition[0],
        parkEndZ: cfg.localPosition[2],
        parkEndYaw: localYaw,
      };
    });
  }

  // 在 useFrame 之外以低频队列安全同步车位变化到 Zustand（避免 useFrame 触发 React setState）
  useEffect(() => {
    const timer = window.setInterval(() => {
      const queue = pendingSyncRef.current;
      if (queue.length === 0) return;
      const batch = queue.splice(0, queue.length);
      const syncFn = useParkStore.getState().syncExternalChargingBay;
      for (let i = 0; i < batch.length; i += 1) {
        syncFn(batch[i].bayIndex, batch[i].payload);
      }
    }, 380);
    return () => window.clearInterval(timer);
  }, []);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.06);
    const store = useParkStore.getState();
    const {
      telemetry,
      isPaused,
      simulatedHour,
      selectedEntityId: selId,
      hoveredEntityId: hovId,
      highlightedAsset,
    } = store;
    const elapsed = state.clock.elapsedTime;
    const chargingSnap = telemetry.charging;
    const pilesSnap = chargingSnap.piles;
    const chgControlMode = chargingSnap.controlMode;
    const isDrExecuting = telemetry.dr.stage === 'executing';
    const isStationThrottled =
      chgControlMode === 'vpp_throttled' || chargingSnap.isVppThrottled || isDrExecuting;

    // 1. 昼夜车棚照明、流线车灯 & 柔边路面光晕平滑调节（白昼自动隐匿，黄昏/夜间自然柔光）
    const altDeg = telemetry.solar.altitudeDeg;
    const nightFactor = clamp((7 - altDeg) / 11, 0, 1);
    const showGlow = nightFactor > 0.05;

    assets.canopyLedMat.emissiveIntensity = lerp(0.18, 2.85, nightFactor);
    assets.headlightMat.emissiveIntensity = lerp(0.42, 2.45, nightFactor);
    assets.drlMat.emissiveIntensity = lerp(0.6, 2.1, nightFactor);
    assets.taillightMat.emissiveIntensity = lerp(0.36, 1.95, nightFactor);

    assets.movingHeadGlowMat.opacity = nightFactor * 0.34;
    assets.parkedHeadGlowMat.opacity = nightFactor * 0.13;
    assets.movingTailGlowMat.opacity = nightFactor * 0.26;
    assets.parkedTailGlowMat.opacity = nightFactor * 0.14;

    const activeHighlight = selId === 'charging' ? 1.85 : hovId === 'charging' ? 1.3 : 0.45;
    assets.fasciaGlowMat.emissiveIntensity = lerp(
      assets.fasciaGlowMat.emissiveIntensity,
      activeHighlight + nightFactor * 0.65 + (isStationThrottled ? 0.55 : 0),
      dt * 6
    );
    const fasciaTargetColor =
      isStationThrottled && selId !== 'charging'
        ? COLOR_AMBER
        : selId === 'charging' || chgControlMode === 'pv_surplus_only'
          ? COLOR_EMERALD_BRIGHT
          : COLOR_SKY;
    assets.fasciaGlowMat.color.lerp(fasciaTargetColor, Math.min(1, dt * 6));
    assets.fasciaGlowMat.emissive.lerp(fasciaTargetColor, Math.min(1, dt * 6));

    const lightIntensity = nightFactor * 54;
    if (northLightRef.current) northLightRef.current.intensity = lightIntensity;
    if (southLightRef.current) southLightRef.current.intensity = lightIntensity;

    // 2. 检测时间轴跳变，对齐新时段车位状态
    const hourDelta = Math.abs(simulatedHour - lastHourRef.current);
    const wrappedDelta = Math.min(hourDelta, 24 - hourDelta);
    lastHourRef.current = simulatedHour;

    const actors = actorsRef.current;
    if (wrappedDelta > 0.4) {
      for (let i = 0; i < actors.length; i += 1) {
        const a = actors[i];
        const cfg = PILES[i];
        const snap = pilesSnap[i];
        const occupied =
          snap &&
          (snap.status === 'charging' ||
            snap.status === 'vpp_throttled' ||
            snap.status === 'occupied_idle');
        if (occupied) {
          a.phase = snap.status === 'occupied_idle' ? 'occupied_idle' : 'charging';
          a.phaseTime = 0;
          a.phaseDuration = 16 + ((i * 9) % 30);
          a.colorHex = snap.vehicleColor || EV_FLEET_POOL[i % EV_FLEET_POOL.length].color;
          a.plate = snap.vehiclePlate || a.plate;
          a.model = snap.vehicleModel || a.model;
          a.x = cfg.localPosition[0];
          a.z = cfg.localPosition[2];
          a.yaw = getLocalBayYaw(i);
        } else {
          a.phase = 'absent';
          a.phaseTime = 0;
        }
      }
      pendingSyncRef.current.length = 0;
      spawnTimerRef.current = 1.8;
    }

    // 3. 推进新能源充电车流状态机
    const motionDt = isPaused ? 0 : dt;
    let someoneInAisle = false;
    let parkedCount = 0;
    for (let i = 0; i < actors.length; i += 1) {
      const ph = actors[i].phase;
      if (ph === 'entering' || ph === 'parking' || ph === 'exiting') {
        someoneInAisle = true;
      }
      if (ph === 'charging' || ph === 'occupied_idle') {
        parkedCount += 1;
      }
    }

    if (motionDt > 0 && !someoneInAisle) {
      spawnTimerRef.current -= motionDt;
      if (spawnTimerRef.current <= 0) {
        let candidateIdx = -1;
        const startOffset = fleetCursorRef.current % 12;
        for (let k = 0; k < 12; k += 1) {
          const idx = (startOffset + k) % 12;
          const a = actors[idx];
          const snapStatus = pilesSnap[idx]?.status;
          if (a.phase === 'absent' && (snapStatus === 'idle' || snapStatus === 'reserved')) {
            candidateIdx = idx;
            break;
          }
        }

        if (candidateIdx >= 0 && parkedCount < 10) {
          const actor = actors[candidateIdx];
          let preset = EV_FLEET_POOL[fleetCursorRef.current % EV_FLEET_POOL.length];
          for (let p = 0; p < EV_FLEET_POOL.length; p += 1) {
            const candidate = EV_FLEET_POOL[(fleetCursorRef.current + p) % EV_FLEET_POOL.length];
            const plateInUse = actors.some(
              (other, idx) =>
                idx !== candidateIdx && other.phase !== 'absent' && other.plate === candidate.plate
            );
            if (!plateInUse) {
              preset = candidate;
              fleetCursorRef.current += p;
              break;
            }
          }
          fleetCursorRef.current += 1;

          const pts = buildEnterWaypoints(candidateIdx);
          const { segLengths, totalLen } = computePathMetrics(pts);
          actor.phase = 'entering';
          actor.phaseTime = 0;
          actor.waypoints = pts;
          actor.segLengths = segLengths;
          actor.totalLen = totalLen;
          actor.travelDist = 0;
          actor.colorHex = preset.color;
          actor.isSuv = preset.isSuv;
          actor.plate = preset.plate;
          actor.model = preset.model;
          actor.soc = 24 + ((fleetCursorRef.current * 13) % 34);
          actor.targetSoc = PILES[candidateIdx].type === 'dc_fast' ? 85 : 92;
          actor.x = pts[0].x;
          actor.z = pts[0].z;
          actor.yaw = 0;

          pendingSyncRef.current.push({
            bayIndex: candidateIdx,
            payload: {
              status: 'reserved',
              vehiclePlate: actor.plate,
              vehicleColor: actor.colorHex,
              vehicleModel: actor.model,
              vehicleSoc: actor.soc,
              targetSoc: actor.targetSoc,
            },
          });
          someoneInAisle = true;
          spawnTimerRef.current = 7.5 + (fleetCursorRef.current % 5) * 1.4;
        } else {
          spawnTimerRef.current = 4.5;
        }
      }
    }

    // 4. 更新全部 12 车位车辆、光晕平面、充电桩指示灯带与充电线
    for (let i = 0; i < 12; i += 1) {
      const a = actors[i];
      const cfg = PILES[i];
      const snap = pilesSnap[i];

      if (motionDt > 0) {
        a.phaseTime += motionDt;

        if (a.phase === 'entering') {
          const remain = a.totalLen - a.travelDist;
          const speed = remain < 7 ? lerp(2.2, 6.4, clamp(remain / 7, 0, 1)) : 6.4;
          a.travelDist = Math.min(a.totalLen, a.travelDist + speed * motionDt);
          samplePath(a.waypoints, a.segLengths, a.travelDist, SAMPLE_OUT);
          a.x = SAMPLE_OUT.x;
          a.z = SAMPLE_OUT.z;
          a.yaw = lerpAngle(a.yaw, SAMPLE_OUT.yaw, Math.min(1, motionDt * 8));
          a.wheelAngle += (speed * motionDt) / 0.33;

          if (a.travelDist >= a.totalLen - 0.05) {
            a.phase = 'parking';
            a.phaseTime = 0;
            a.phaseDuration = 3.1;
            a.parkStartX = a.x;
            a.parkStartZ = a.z;
            a.parkStartYaw = a.yaw;
            a.parkEndX = cfg.localPosition[0];
            a.parkEndZ = cfg.localPosition[2];
            a.parkEndYaw = getLocalBayYaw(i);
          }
        } else if (a.phase === 'parking') {
          const t = smoothstep(a.phaseTime / a.phaseDuration);
          const ctrlX = a.parkEndX + 0.55;
          const ctrlZ = lerp(a.parkStartZ, a.parkEndZ, 0.45);
          const inv = 1 - t;
          const nextX = inv * inv * a.parkStartX + 2 * inv * t * ctrlX + t * t * a.parkEndX;
          const nextZ = inv * inv * a.parkStartZ + 2 * inv * t * ctrlZ + t * t * a.parkEndZ;
          const stepDist = Math.hypot(nextX - a.x, nextZ - a.z);
          a.x = nextX;
          a.z = nextZ;
          a.yaw = lerpAngle(a.parkStartYaw, a.parkEndYaw, t);
          a.wheelAngle -= stepDist / 0.33;

          if (a.phaseTime >= a.phaseDuration) {
            a.phase = 'charging';
            a.phaseTime = 0;
            a.phaseDuration = 22 + ((i * 7 + fleetCursorRef.current * 3) % 24);
            a.x = a.parkEndX;
            a.z = a.parkEndZ;
            a.yaw = a.parkEndYaw;
            pendingSyncRef.current.push({
              bayIndex: i,
              payload: {
                status: isStationThrottled ? 'vpp_throttled' : 'charging',
                vehiclePlate: a.plate,
                vehicleColor: a.colorHex,
                vehicleModel: a.model,
                vehicleSoc: a.soc,
                targetSoc: a.targetSoc,
              },
            });
          }
        } else if (a.phase === 'charging') {
          if (a.phaseTime >= a.phaseDuration) {
            a.phase = 'occupied_idle';
            a.phaseTime = 0;
            a.phaseDuration = 5.5 + (i % 4) * 1.5;
            a.soc = a.targetSoc;
            pendingSyncRef.current.push({
              bayIndex: i,
              payload: {
                status: 'occupied_idle',
                vehicleSoc: a.targetSoc,
              },
            });
          }
        } else if (a.phase === 'occupied_idle') {
          if (a.phaseTime >= a.phaseDuration && !someoneInAisle && parkedCount > 3) {
            const pts = buildExitWaypoints(i);
            const { segLengths, totalLen } = computePathMetrics(pts);
            a.phase = 'exiting';
            a.phaseTime = 0;
            a.waypoints = pts;
            a.segLengths = segLengths;
            a.totalLen = totalLen;
            a.travelDist = 0;
            someoneInAisle = true;
            pendingSyncRef.current.push({
              bayIndex: i,
              payload: {
                status: 'idle',
                vehiclePlate: null,
                vehicleColor: null,
                vehicleModel: null,
                vehicleSoc: null,
                targetSoc: null,
              },
            });
          }
        } else if (a.phase === 'exiting') {
          const speed = a.travelDist < 5 ? lerp(2.2, 6.8, clamp(a.travelDist / 5, 0, 1)) : 6.8;
          a.travelDist = Math.min(a.totalLen, a.travelDist + speed * motionDt);
          samplePath(a.waypoints, a.segLengths, a.travelDist, SAMPLE_OUT);
          a.x = SAMPLE_OUT.x;
          a.z = SAMPLE_OUT.z;
          a.yaw = lerpAngle(a.yaw, SAMPLE_OUT.yaw, Math.min(1, motionDt * 8));
          a.wheelAngle += (speed * motionDt) / 0.33;

          if (a.travelDist >= a.totalLen - 0.1) {
            a.phase = 'absent';
            a.phaseTime = 0;
          }
        }
      }

      // 同步 3D 车辆姿态、车型与贴地柔边光晕
      const group = evGroupRefs.current[i];
      if (group) {
        const visible = a.phase !== 'absent';
        group.visible = visible;
        if (visible) {
          group.position.set(a.x, 0.04, a.z);
          group.rotation.y = a.yaw;
          assets.evBodyMats[i].color.set(a.colorHex);

          const sedanGrp = evSedanRefs.current[i];
          const suvGrp = evSuvRefs.current[i];
          if (sedanGrp) sedanGrp.visible = !a.isSuv;
          if (suvGrp) suvGrp.visible = a.isSuv;

          const isMoving = a.phase === 'entering' || a.phase === 'parking' || a.phase === 'exiting';
          const hGlow = evHeadGlowRefs.current[i];
          if (hGlow) {
            hGlow.visible = showGlow;
            hGlow.material = isMoving ? assets.movingHeadGlowMat : assets.parkedHeadGlowMat;
          }
          const tGlow = evTailGlowRefs.current[i];
          if (tGlow) {
            tGlow.visible = showGlow;
            tGlow.material = isMoving ? assets.movingTailGlowMat : assets.parkedTailGlowMat;
          }

          const wheels = evWheelRefs.current[i];
          for (let w = 0; w < 4; w += 1) {
            const wg = wheels[w];
            if (wg) wg.rotation.x = a.wheelAngle;
          }
        }
      }

      // 同步 12 台充电桩顶部状态指示灯带（VPP 有序降载/DR 降载时即时切为醒目琥珀色 #f59e0b 呼吸脉动）
      const isHighlightedPile =
        highlightedAsset !== null &&
        'entityId' in highlightedAsset &&
        highlightedAsset.entityId === 'charging' &&
        highlightedAsset.kind === 'pile' &&
        highlightedAsset.index === i;

      const isPileThrottled =
        isStationThrottled || snap?.status === 'vpp_throttled';

      const effectiveStatus: ChargingPileStatus = isPileThrottled
        ? 'vpp_throttled'
        : a.phase === 'charging'
          ? 'charging'
          : a.phase === 'occupied_idle'
            ? 'occupied_idle'
            : a.phase === 'entering' || a.phase === 'parking'
              ? 'reserved'
              : snap?.status ?? 'idle';

      const lampMat = assets.lampMats[i];
      const baseColor = isHighlightedPile ? COLOR_HIGHLIGHT_GOLD : LAMP_COLORS[effectiveStatus];
      lampMat.color.copy(baseColor);
      lampMat.emissive.copy(baseColor);

      if (isHighlightedPile) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6.4);
        lampMat.emissiveIntensity = 2.0 + pulse * 2.2;
      } else if (effectiveStatus === 'vpp_throttled') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5.2 + i * 0.55);
        lampMat.emissiveIntensity =
          a.phase === 'charging' ? 1.45 + pulse * 2.15 : 1.05 + pulse * 1.45;
      } else if (effectiveStatus === 'charging') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.4 + i * 0.7);
        lampMat.emissiveIntensity = 1.15 + pulse * 1.65;
      } else if (effectiveStatus === 'occupied_idle' || effectiveStatus === 'reserved') {
        lampMat.emissiveIntensity = 1.25 + 0.25 * Math.sin(elapsed * 1.8 + i);
      } else {
        lampMat.emissiveIntensity = 0.95 + nightFactor * 0.45;
      }

      const cableMesh = cableMeshRefs.current[i];
      if (cableMesh) {
        const plugged = a.phase === 'charging' || a.phase === 'occupied_idle';
        cableMesh.visible = plugged;
        if (plugged) {
          const cMat = assets.cableMats[i];
          if (effectiveStatus === 'vpp_throttled') {
            cMat.color.copy(COLOR_AMBER);
            cMat.emissive.copy(COLOR_AMBER);
            cMat.emissiveIntensity = 0.85 + 0.75 * Math.sin(elapsed * 4.8 + i);
          } else if (effectiveStatus === 'charging') {
            cMat.color.copy(COLOR_EMERALD);
            cMat.emissive.copy(COLOR_EMERALD_BRIGHT);
            cMat.emissiveIntensity = 0.75 + 0.65 * Math.sin(elapsed * 3.2 + i * 0.8);
          } else {
            cMat.color.copy(COLOR_SLATE);
            cMat.emissive.copy(COLOR_VIOLET);
            cMat.emissiveIntensity = 0.22;
          }
        }
      }
    }
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    selectEntity('charging');
  };

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHoveredEntity('charging');
    document.body.style.cursor = 'pointer';
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (useParkStore.getState().hoveredEntityId === 'charging') {
      setHoveredEntity(null);
    }
    document.body.style.cursor = 'auto';
  };

  const columnXs = [-8.2, -2.75, 2.75, 8.2];
  const dividerXs = [-8.4, -5.6, -2.8, 0, 2.8, 5.6, 8.4];

  return (
    <group
      name="solar-charging-station"
      position={STATION_CENTER}
      rotation={[0, STATION_YAW, 0]}
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      {/* 1. 光储充广场环氧硬化场地（东缘与 28° 东侧次入口引道无缝衔接） */}
      <mesh position={[0, 0.03, 0]} material={assets.apronMat} receiveShadow>
        <boxGeometry args={[18.0, 0.06, 23.6]} />
      </mesh>

      {/* 中央行车道引导虚线（直通东侧次入口） */}
      {[-5.5, -1.5, 2.5, 6.5].map((lx) => (
        <mesh key={`aisle-dash-${lx}`} position={[lx, 0.065, 0]} material={assets.laneLineMat}>
          <boxGeometry args={[2.1, 0.01, 0.14]} />
        </mesh>
      ))}

      {/* 12 车位标线、新能源色带与限位器 */}
      {dividerXs.map((dx) => (
        <group key={`bay-div-${dx}`}>
          <mesh position={[dx, 0.065, -6.2]} material={assets.laneLineMat}>
            <boxGeometry args={[0.1, 0.01, 5.4]} />
          </mesh>
          <mesh position={[dx, 0.065, 6.2]} material={assets.laneLineMat}>
            <boxGeometry args={[0.1, 0.01, 5.4]} />
          </mesh>
        </group>
      ))}
      {PILES.map((pile) => {
        const isNorth = pile.row === 'north_dc';
        const lx = pile.localPosition[0];
        const lz = pile.localPosition[2];
        return (
          <group key={`bay-mark-${pile.id}`}>
            <mesh
              position={[lx, 0.064, isNorth ? lz + 2.55 : lz - 2.55]}
              material={isNorth ? assets.bayAccentDcMat : assets.bayAccentAcMat}
            >
              <boxGeometry args={[2.25, 0.01, 0.24]} />
            </mesh>
            <mesh
              position={[lx, 0.1, isNorth ? lz - 2.15 : lz + 2.15]}
              material={assets.wheelStopMat}
              castShadow
            >
              <boxGeometry args={[1.55, 0.11, 0.16]} />
            </mesh>
          </group>
        );
      })}

      {/* 充电设备防护混凝土台座岛 */}
      <mesh position={[0, 0.11, -9.55]} material={assets.concreteBaseMat} receiveShadow castShadow>
        <boxGeometry args={[17.6, 0.16, 1.35]} />
      </mesh>
      <mesh position={[0, 0.11, 9.55]} material={assets.concreteBaseMat} receiveShadow castShadow>
        <boxGeometry args={[17.6, 0.16, 1.35]} />
      </mesh>

      {/* 2. 双排现代深灰悬臂钢结构高架光伏车棚 */}
      {(['north', 'south'] as const).map((side) => {
        const isNorth = side === 'north';
        const canopyZ = isNorth ? -6.8 : 6.8;
        const colZ = isNorth ? -9.8 : 9.8;
        const braceZ = isNorth ? -8.6 : 8.6;
        const braceRotX = isNorth ? -0.58 : 0.58;
        const fasciaZ = isNorth ? -3.45 : 3.45;
        return (
          <group key={`canopy-${side}`}>
            {columnXs.map((cx) => (
              <group key={`col-${side}-${cx}`}>
                <mesh
                  position={[cx, 0.22, colZ]}
                  geometry={assets.colFootGeo}
                  material={assets.concreteBaseMat}
                  castShadow
                  receiveShadow
                />
                <mesh
                  position={[cx, 2.08, colZ]}
                  geometry={assets.colPostGeo}
                  material={assets.steelMat}
                  castShadow
                />
                <mesh
                  position={[cx, 3.88, canopyZ]}
                  rotation={[0.085, 0, 0]}
                  geometry={assets.rafterBeamGeo}
                  material={assets.steelMat}
                  castShadow
                />
                <mesh
                  position={[cx, 3.12, braceZ]}
                  rotation={[braceRotX, 0, 0]}
                  geometry={assets.diagBraceGeo}
                  material={assets.steelMat}
                  castShadow
                />
              </group>
            ))}

            <mesh
              position={[0, 3.92, colZ]}
              geometry={assets.mainGirderGeo}
              material={assets.steelMat}
              castShadow
            />
            <mesh
              position={[0, 3.68, isNorth ? -4.3 : 9.2]}
              geometry={assets.mainGirderGeo}
              material={assets.steelMat}
              castShadow
            />

            {/* 车棚前沿品牌发光装饰条（联动选中/余光优先/VPP 降载状态） */}
            <mesh position={[0, isNorth ? 3.84 : 4.22, fasciaZ]} material={assets.fasciaGlowMat}>
              <boxGeometry args={[17.5, 0.08, 0.08]} />
            </mesh>

            {/* 极简大面片单晶硅光伏板（每排 1 块，全站共 2 块） */}
            <group position={[0, 4.14, canopyZ]} rotation={[0.085, 0, 0]}>
              <mesh
                position={[0, -0.04, 0]}
                geometry={assets.pvFrameGeo}
                material={assets.aluFrameMat}
                castShadow
                receiveShadow
              />
              <mesh
                position={[0, 0.04, 0]}
                geometry={assets.pvSlabGeo}
                material={assets.pvSlabMat}
                castShadow
                receiveShadow
              />
              <mesh
                position={[0, -0.14, -1.6]}
                geometry={assets.ledStripGeo}
                material={assets.canopyLedMat}
              />
              <mesh
                position={[0, -0.14, 1.5]}
                geometry={assets.ledStripGeo}
                material={assets.canopyLedMat}
              />
            </group>
          </group>
        );
      })}

      {/* 夜间车棚下柔和补光（不投射阴影，极低 GPU 开销） */}
      <pointLight
        ref={northLightRef}
        position={[0, 3.4, -6.5]}
        color="#e0f2fe"
        intensity={0}
        distance={26}
        decay={1.3}
      />
      <pointLight
        ref={southLightRef}
        position={[0, 3.4, 6.5]}
        color="#e0f2fe"
        intensity={0}
        distance={26}
        decay={1.3}
      />

      {/* 3. 12 台写实智能充电桩 */}
      {PILES.map((pile, i) => {
        const isDc = pile.type === 'dc_fast';
        const lx = pile.localPosition[0];
        const lz = pile.row === 'north_dc' ? -9.4 : 9.4;
        const rotY = pile.row === 'north_dc' ? 0 : Math.PI;
        return (
          <group key={pile.id} position={[lx, 0.16, lz]} rotation={[0, rotY, 0]}>
            <mesh
              position={[0, isDc ? 0.08 : 0.07, 0]}
              geometry={isDc ? assets.dcPlinthGeo : assets.acPlinthGeo}
              material={assets.darkTrimMat}
              castShadow
            />
            <mesh
              position={[0, isDc ? 1.12 : 0.88, 0]}
              geometry={isDc ? assets.dcBodyGeo : assets.acBodyGeo}
              material={assets.chargerHousingMat}
              castShadow
              receiveShadow
            />
            <mesh
              position={[0, isDc ? 1.38 : 1.12, isDc ? 0.23 : 0.14]}
              geometry={isDc ? assets.dcScreenGeo : assets.acScreenGeo}
              material={assets.chargerScreenMat}
            />
            <mesh
              position={[0, isDc ? 2.13 : 1.67, 0]}
              geometry={isDc ? assets.dcLampGeo : assets.acLampGeo}
              material={assets.lampMats[i]}
            />
            <mesh
              ref={(el) => {
                cableMeshRefs.current[i] = el;
              }}
              geometry={assets.cableGeo}
              material={assets.cableMats[i]}
              visible={false}
            />
          </group>
        );
      })}

      {/* 4. 12 辆动态新能源车体池（圆润流线 LED 前大灯 + 贯穿圆角尾灯 + 柔边径向渐隐光晕） */}
      {PILES.map((pile, i) => (
        <group
          key={`ev-actor-${pile.id}`}
          ref={(el) => {
            evGroupRefs.current[i] = el;
          }}
          visible={false}
        >
          {/* 流线型新能源轿车造型 */}
          <group
            ref={(el) => {
              evSedanRefs.current[i] = el;
            }}
          >
            <mesh
              position={[0, 0.56, 0]}
              geometry={assets.sedanLowerGeo}
              material={assets.evBodyMats[i]}
              castShadow
              receiveShadow
            />
            <mesh
              position={[0, 1.04, -0.18]}
              geometry={assets.sedanCabinGeo}
              material={assets.evBodyMats[i]}
              castShadow
            />
            <mesh
              position={[0, 1.02, -0.14]}
              geometry={assets.sedanWindshieldGeo}
              material={assets.glassMat}
            />
            {/* 圆润流线 LED 前大灯组 (+Z 车头) */}
            <mesh
              position={[-0.64, 0.63, 2.16]}
              rotation={[0, -0.22, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[0.64, 0.63, 2.16]}
              rotation={[0, 0.22, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[0, 0.66, 2.19]}
              geometry={assets.drlStripGeo}
              material={assets.drlMat}
            />
            {/* 贯穿式圆角 LED 尾灯组 (-Z 车尾) */}
            <mesh
              position={[0, 0.67, -2.18]}
              geometry={assets.taillightBarGeo}
              material={assets.taillightMat}
            />
            <mesh
              position={[-0.72, 0.67, -2.17]}
              geometry={assets.taillightPodGeo}
              material={assets.taillightMat}
            />
            <mesh
              position={[0.72, 0.67, -2.17]}
              geometry={assets.taillightPodGeo}
              material={assets.taillightMat}
            />
            {/* 新能源绿牌 */}
            <mesh position={[0, 0.44, 2.19]} geometry={assets.plateGeo} material={assets.greenPlateMat} />
            <mesh position={[0, 0.46, -2.19]} geometry={assets.plateGeo} material={assets.greenPlateMat} />
          </group>

          {/* 现代新能源 SUV 造型 */}
          <group
            ref={(el) => {
              evSuvRefs.current[i] = el;
            }}
            visible={false}
          >
            <mesh
              position={[0, 0.64, 0]}
              geometry={assets.suvLowerGeo}
              material={assets.evBodyMats[i]}
              castShadow
              receiveShadow
            />
            <mesh
              position={[0, 1.2, -0.22]}
              geometry={assets.suvCabinGeo}
              material={assets.evBodyMats[i]}
              castShadow
            />
            <mesh
              position={[0, 1.18, -0.18]}
              geometry={assets.suvWindshieldGeo}
              material={assets.glassMat}
            />
            {/* 圆润流线 LED 前大灯组 */}
            <mesh
              position={[-0.68, 0.73, 2.21]}
              rotation={[0, -0.2, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[0.68, 0.73, 2.21]}
              rotation={[0, 0.2, 0]}
              geometry={assets.headlightPodGeo}
              material={assets.headlightMat}
            />
            <mesh
              position={[0, 0.77, 2.24]}
              geometry={assets.drlStripGeo}
              material={assets.drlMat}
            />
            {/* 贯穿式圆角 LED 尾灯组 */}
            <mesh
              position={[0, 0.77, -2.23]}
              geometry={assets.taillightBarGeo}
              material={assets.taillightMat}
            />
            <mesh
              position={[-0.75, 0.77, -2.22]}
              geometry={assets.taillightPodGeo}
              material={assets.taillightMat}
            />
            <mesh
              position={[0.75, 0.77, -2.22]}
              geometry={assets.taillightPodGeo}
              material={assets.taillightMat}
            />
            <mesh position={[0, 0.48, 2.24]} geometry={assets.plateGeo} material={assets.greenPlateMat} />
            <mesh position={[0, 0.5, -2.24]} geometry={assets.plateGeo} material={assets.greenPlateMat} />
          </group>

          {/* 贴地柔边径向渐隐前大灯/尾灯光晕（AdditiveBlending + depthWrite: false，零硬边） */}
          <mesh
            ref={(el) => {
              evHeadGlowRefs.current[i] = el;
            }}
            position={[0, 0.045, 3.85]}
            geometry={assets.headGlowGeo}
            material={assets.parkedHeadGlowMat}
            visible={false}
            renderOrder={6}
          />
          <mesh
            ref={(el) => {
              evTailGlowRefs.current[i] = el;
            }}
            position={[0, 0.045, -2.75]}
            geometry={assets.tailGlowGeo}
            material={assets.parkedTailGlowMat}
            visible={false}
            renderOrder={6}
          />

          {/* 4 个可旋转车轮 */}
          {[
            [-0.9, 0.33, 1.36],
            [0.9, 0.33, 1.36],
            [-0.9, 0.33, -1.36],
            [0.9, 0.33, -1.36],
          ].map(([wx, wy, wz], wIdx) => (
            <group
              key={`wheel-${wIdx}`}
              position={[wx, wy, wz]}
              ref={(el) => {
                evWheelRefs.current[i][wIdx] = el;
              }}
            >
              <mesh geometry={assets.wheelGeo} material={assets.tireMat} castShadow />
              <mesh geometry={assets.rimGeo} material={assets.rimMat} />
            </group>
          ))}
        </group>
      ))}

      {/* 5. 选中/悬停贴合矩形外框光带 */}
      {(isSelected || isHovered) && (
        <group position={[0, 0.09, 0]}>
          <mesh position={[0, 0, -12.05]}>
            <boxGeometry args={[18.8, 0.04, 0.22]} />
            <meshBasicMaterial
              color={isSelected ? '#10b981' : '#38bdf8'}
              transparent
              opacity={isSelected ? 0.72 : 0.42}
            />
          </mesh>
          <mesh position={[0, 0, 12.05]}>
            <boxGeometry args={[18.8, 0.04, 0.22]} />
            <meshBasicMaterial
              color={isSelected ? '#10b981' : '#38bdf8'}
              transparent
              opacity={isSelected ? 0.72 : 0.42}
            />
          </mesh>
          <mesh position={[-9.3, 0, 0]}>
            <boxGeometry args={[0.22, 0.04, 24.3]} />
            <meshBasicMaterial
              color={isSelected ? '#10b981' : '#38bdf8'}
              transparent
              opacity={isSelected ? 0.72 : 0.42}
            />
          </mesh>
          <mesh position={[9.3, 0, 0]}>
            <boxGeometry args={[0.22, 0.04, 24.3]} />
            <meshBasicMaterial
              color={isSelected ? '#10b981' : '#38bdf8'}
              transparent
              opacity={isSelected ? 0.72 : 0.42}
            />
          </mesh>
        </group>
      )}

      {/* 6. 顶部极简 <Html> 微标 */}
      {!cleanMode && showLabels && (selectedEntityId === null || selectedEntityId === 'charging') && (
        <Html position={[0, 6.2, 5.5]} center zIndexRange={[10, 0]}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              selectEntity('charging');
            }}
            className={`group flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-md backdrop-blur-md transition-all ${
              isSelected
                ? 'border-emerald-400/90 bg-emerald-500/90 text-white shadow-emerald-500/30'
                : isDaytime
                  ? 'border-white/80 bg-white/90 text-slate-800 hover:bg-white/95'
                  : 'border-slate-600/70 bg-slate-900/85 text-slate-100 hover:bg-slate-800/95'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                showAmberBadge
                  ? 'animate-pulse bg-amber-400'
                  : activePiles > 0
                    ? 'animate-pulse bg-emerald-400'
                    : 'bg-sky-400'
              }`}
            />
            <span>光储充广场</span>
            <span className="opacity-50">·</span>
            <span>在充 {activePiles}/12</span>
            <span className="opacity-50">·</span>
            <span className="font-semibold tabular-nums">{Math.round(totalPowerKw)} kW</span>
          </button>
        </Html>
      )}
    </group>
  );
}

export default SolarChargingStation;
