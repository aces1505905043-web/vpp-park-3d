import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  BUILDING_CONFIGS,
  CHARGING_STATION_CONFIG,
  PCC_STATION_CONFIG,
  STORAGE_STATION_CONFIG,
} from '../config/parkConfig';
import { parcelToWorld } from '../config/siteGeometry';
import { useParkStore } from '../store/useParkStore';
import type { BuildingConfig, BuildingId, ParkTelemetrySnapshot } from '../types/vpp';

type FlowKind =
  | 'pv_array_to_inv'
  | 'pv_inv_self'
  | 'pv_inv_to_storage'
  | 'pv_inv_to_charging'
  | 'pv_inv_export'
  | 'pv_canopy_self'
  | 'storage_container_bus'
  | 'storage_to_building'
  | 'storage_to_charging'
  | 'grid_to_building'
  | 'grid_to_charging'
  | 'grid_to_storage'
  | 'dr_storage'
  | 'dr_charging'
  | 'dr_building';

interface FlowPalette {
  core: THREE.Color;
  pulse: THREE.Color;
}

const PALETTES = {
  pv: {
    core: new THREE.Color('#f59e0b'),
    pulse: new THREE.Color('#fde047'),
  },
  greenExport: {
    core: new THREE.Color('#10b981'),
    pulse: new THREE.Color('#6ee7b7'),
  },
  storage: {
    core: new THREE.Color('#10b981'),
    pulse: new THREE.Color('#6ee7b7'),
  },
  grid: {
    core: new THREE.Color('#3b82f6'),
    pulse: new THREE.Color('#7dd3fc'),
  },
  dr: {
    core: new THREE.Color('#f97316'),
    pulse: new THREE.Color('#fed7aa'),
  },
  fault: {
    core: new THREE.Color('#ef4444'),
    pulse: new THREE.Color('#fca5a5'),
  },
} as const satisfies Record<string, FlowPalette>;

interface FlowRouteDef {
  id: string;
  kind: FlowKind;
  palette: FlowPalette;
  buildingId?: BuildingId;
  arrayIndex?: number;
  inverterIndex?: number;
  containerIndex?: number;
  radius: number;
  repeat: number;
  maxRefKw: number;
  baseSpeed: number;
  points: [number, number, number][];
}

interface FlowRuntimeItem {
  def: FlowRouteDef;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  phase: number;
  smoothedOpacity: number;
  smoothedIntensity: number;
  smoothedSpeed: number;
}

interface RouteResolution {
  powerKw: number;
  palette: FlowPalette;
  isWarning: boolean;
}

const ROUTE_RES: RouteResolution = {
  powerKw: 0,
  palette: PALETTES.pv,
  isWarning: false,
};

const FLOW_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalDir;
varying vec3 vViewDir;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vNormalDir = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FLOW_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColorCore;
uniform vec3 uColorPulse;
uniform float uPhase;
uniform float uRepeat;
uniform float uOpacity;
uniform float uIntensity;

varying vec2 vUv;
varying vec3 vNormalDir;
varying vec3 vViewDir;

void main() {
  float endFade = smoothstep(0.0, 0.055, vUv.x) * smoothstep(1.0, 0.945, vUv.x);

  // Traveling comet-like pulse strictly along vUv.x: 0 -> 1
  float t = fract(vUv.x * uRepeat - uPhase);
  float head = smoothstep(0.76, 0.96, t) * smoothstep(1.0, 0.96, t);
  float tail = pow(smoothstep(0.16, 0.96, t), 2.7) * 0.85;
  float echo = pow(smoothstep(0.45, 0.78, fract(t + 0.5)), 4.2) * 0.25;
  float pulse = clamp(head * 1.45 + tail + echo, 0.0, 1.45);

  float fresnel = pow(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 1.4);
  float tubeShade = 0.74 + 0.26 * (1.0 - fresnel);

  vec3 col = mix(uColorCore * tubeShade, uColorPulse, clamp(pulse * 0.78, 0.0, 1.0));
  col += vec3(1.0, 0.98, 0.92) * head * 0.55 * uIntensity;

  float alpha = endFade * uOpacity * (0.26 + 0.74 * clamp(pulse, 0.0, 1.0));
  if (alpha < 0.012) discard;

  gl_FragColor = vec4(col * (0.95 + 0.35 * uIntensity), clamp(alpha, 0.0, 0.96));
}
`;

// V2 真源微网三大物理枢纽：液冷储能中心、光储充广场中心、2#与8#间绿化带独立 10kV PCC
const STORAGE_HUB: [number, number, number] = [
  STORAGE_STATION_CONFIG.center[0],
  4.2,
  STORAGE_STATION_CONFIG.center[2],
];
const CHARGING_HUB: [number, number, number] = [
  CHARGING_STATION_CONFIG.center[0],
  5.0,
  CHARGING_STATION_CONFIG.center[2],
];
const PCC_HUB: [number, number, number] = [
  PCC_STATION_CONFIG.worldPosition[0],
  4.1,
  PCC_STATION_CONFIG.worldPosition[2],
];

const STORAGE_PARCEL_U = STORAGE_STATION_CONFIG.parcelCenter[0];
const STORAGE_PARCEL_V = STORAGE_STATION_CONFIG.parcelCenter[2];
const CHARGING_PARCEL_U = CHARGING_STATION_CONFIG.parcelCenter[0];
const CHARGING_PARCEL_V = CHARGING_STATION_CONFIG.parcelCenter[2];
const PCC_PARCEL_U = PCC_STATION_CONFIG.parcelCenter[0];
const PCC_PARCEL_V = PCC_STATION_CONFIG.parcelCenter[2];

/** 计算每栋楼沿 28° 园区内部主纵道侧的配电接入点（局部 parcel 映射至世界坐标） */
function getBuildingLoadParcelAndWorld(b: BuildingConfig): {
  parcel: [number, number, number];
  world: [number, number, number];
} {
  const [cu, , cv] = b.parcelCenter;
  let pu = cu + b.width * 0.5 + 0.6;
  let pv = cv;
  const py = b.height * 0.54;

  if (b.id === 'b1') {
    pu = cu + 4.0;
    pv = cv - 8.2;
  } else if (b.id === 'b2') {
    pu = cu - b.width * 0.5 - 0.6;
    pv = cv;
  } else if (b.id === 'b8') {
    pu = 15.0;
    pv = cv + b.depth * 0.5 + 0.6;
  }

  return {
    parcel: [pu, py, pv],
    world: parcelToWorld(pu, py, pv),
  };
}

/** 挑选每栋楼距离指定目标世界点最近的实体逆变器（确保所有外送光带均严格出自实体逆变器！） */
function pickNearestInverterIndex(
  b: BuildingConfig,
  targetWorld: [number, number, number]
): number {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < b.inverterDefs.length; i += 1) {
    const p = b.inverterDefs[i].worldPosition;
    const dx = p[0] - targetWorld[0];
    const dz = p[2] - targetWorld[2];
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function buildRouteDefinitions(): FlowRouteDef[] {
  const routes: FlowRouteDef[] = [];

  for (const b of BUILDING_CONFIGS) {
    const loadInfo = getBuildingLoadParcelAndWorld(b);
    const load = loadInfo.world;
    const [loadU, loadY, loadV] = loadInfo.parcel;
    const isEastBuilding = b.id === 'b2';

    // 1. 屋顶光伏组件区 -> 归属实体逆变器（精致金黄汇流细线）
    for (let aIdx = 0; aIdx < b.pvArrayDefs.length; aIdx += 1) {
      const arr = b.pvArrayDefs[aIdx];
      const inv = b.inverterDefs.find((item) => item.id === arr.inverterId) ?? b.inverterDefs[0];
      const pStart: [number, number, number] = [
        arr.worldCenter[0],
        arr.worldCenter[1] + 0.35,
        arr.worldCenter[2],
      ];
      const pEnd: [number, number, number] = [
        inv.worldPosition[0],
        inv.worldPosition[1] + 0.45,
        inv.worldPosition[2],
      ];
      const span = Math.hypot(pEnd[0] - pStart[0], pEnd[2] - pStart[2]);
      const midY = Math.max(pStart[1], pEnd[1]) + 0.8 + Math.min(1.6, span * 0.06);

      routes.push({
        id: `pv-arr-inv-${arr.id}`,
        kind: 'pv_array_to_inv',
        palette: PALETTES.pv,
        buildingId: b.id,
        arrayIndex: aIdx,
        inverterIndex: inv.index,
        radius: 0.11,
        repeat: Math.max(1.4, span * 0.12),
        maxRefKw: Math.max(60, arr.capacityKwp * 0.72),
        baseSpeed: 0.65,
        points: [
          pStart,
          [(pStart[0] + pEnd[0]) * 0.5, midY, (pStart[2] + pEnd[2]) * 0.5],
          pEnd,
        ],
      });
    }

    // 2. 每台实体逆变器 -> 本栋楼宇负荷配电口（严格从 inv.worldPosition 出发的金黄光带）
    for (let invIdx = 0; invIdx < b.inverterDefs.length; invIdx += 1) {
      const inv = b.inverterDefs[invIdx];
      const invPos: [number, number, number] = [
        inv.worldPosition[0],
        inv.worldPosition[1] + 0.5,
        inv.worldPosition[2],
      ];
      const fanOffset = (invIdx - (b.inverterDefs.length - 1) * 0.5) * 0.65;
      const loadPort = parcelToWorld(loadU, loadY + fanOffset * 0.35, loadV + fanOffset);
      const midApex: [number, number, number] = [
        invPos[0] * 0.45 + loadPort[0] * 0.55,
        Math.max(invPos[1], b.height + 2.4) + 1.1 + invIdx * 0.25,
        invPos[2] * 0.45 + loadPort[2] * 0.55,
      ];

      routes.push({
        id: `pv-inv-self-${inv.id}`,
        kind: 'pv_inv_self',
        palette: PALETTES.pv,
        buildingId: b.id,
        inverterIndex: invIdx,
        radius: 0.18,
        repeat: 2.0,
        maxRefKw: Math.max(70, inv.ratedKw * 0.7),
        baseSpeed: 0.58,
        points: [invPos, midApex, loadPort],
      });
    }

    // 3. 该栋主实体逆变器 -> 园区液冷储能电站（余光入储，严格从实体逆变器出发）
    const stInvIdx = pickNearestInverterIndex(b, STORAGE_HUB);
    const stInv = b.inverterDefs[stInvIdx];
    const stInvPos: [number, number, number] = [
      stInv.worldPosition[0],
      stInv.worldPosition[1] + 0.55,
      stInv.worldPosition[2],
    ];
    const stDist = Math.hypot(stInvPos[0] - STORAGE_HUB[0], stInvPos[2] - STORAGE_HUB[2]);
    const pvStArchY = Math.max(stInvPos[1] + 4.4, 20.2) + Math.min(8.5, stDist * 0.055);
    const stSpineMid = parcelToWorld(15.5, pvStArchY, (b.parcelCenter[2] + STORAGE_PARCEL_V) * 0.5);
    const stApproach = parcelToWorld(
      STORAGE_PARCEL_U - 3.6,
      10.8,
      STORAGE_PARCEL_V + (b.parcelCenter[2] > STORAGE_PARCEL_V ? 2.8 : -2.8)
    );

    routes.push({
      id: `pv-inv-storage-${b.id}`,
      kind: 'pv_inv_to_storage',
      palette: PALETTES.pv,
      buildingId: b.id,
      inverterIndex: stInvIdx,
      radius: 0.21,
      repeat: Math.max(2.4, stDist * 0.048),
      maxRefKw: Math.max(100, b.pvCapacityKwp * 0.42),
      baseSpeed: 0.54,
      points: [stInvPos, stSpineMid, stApproach, [STORAGE_HUB[0], STORAGE_HUB[1] + 0.35, STORAGE_HUB[2]]],
    });

    // 4. 液冷储能电站放电 -> 本栋楼宇负荷（翠绿色，严格从 STORAGE_STATION_CONFIG.center 出发）
    const distStLoad = Math.hypot(load[0] - STORAGE_HUB[0], load[2] - STORAGE_HUB[2]);
    const stApexY = 10.2 + Math.min(11.0, distStLoad * 0.095);
    const stCorridorMid = parcelToWorld(16.8, stApexY, (STORAGE_PARCEL_V + loadV) * 0.5 + 1.0);
    const stLoadApproach = parcelToWorld(
      loadU + (isEastBuilding ? -2.2 : 2.6),
      Math.max(loadY + 2.8, 10.4),
      loadV + 0.8
    );

    routes.push({
      id: `storage-b-${b.id}`,
      kind: 'storage_to_building',
      palette: PALETTES.storage,
      buildingId: b.id,
      radius: 0.23,
      repeat: Math.max(2.2, distStLoad * 0.05),
      maxRefKw: Math.max(95, b.peakLoadKw * 0.55),
      baseSpeed: 0.58,
      points: [STORAGE_HUB, stCorridorMid, stLoadApproach, [load[0], load[1] + 0.5, load[2]]],
    });

    // 5. 独立 10kV PCC 市电购电 -> 本栋楼宇负荷（科技蓝，严格从 PCC_STATION_CONFIG.worldPosition 出发）
    const distPccLoad = Math.hypot(load[0] - PCC_HUB[0], load[2] - PCC_HUB[2]);
    const pccApexY = 12.6 + Math.min(12.5, distPccLoad * 0.095);
    const pccCorridorMid = parcelToWorld(19.2, pccApexY, (PCC_PARCEL_V + loadV) * 0.5 - 1.0);
    const pccLoadApproach = parcelToWorld(
      loadU + (isEastBuilding ? -2.6 : 3.2),
      Math.max(loadY + 4.4, 12.2),
      loadV - 0.9
    );

    routes.push({
      id: `grid-b-${b.id}`,
      kind: 'grid_to_building',
      palette: PALETTES.grid,
      buildingId: b.id,
      radius: 0.21,
      repeat: Math.max(2.4, distPccLoad * 0.048),
      maxRefKw: Math.max(110, b.peakLoadKw * 0.65),
      baseSpeed: 0.54,
      points: [PCC_HUB, pccCorridorMid, pccLoadApproach, [load[0], load[1] - 0.4, load[2]]],
    });

    // 6. VPP DR 执行中楼宇削峰响应 -> 独立 10kV PCC（醒目橙红）
    const drMid = parcelToWorld(17.5, pccApexY + 3.4, (PCC_PARCEL_V + loadV) * 0.5);
    routes.push({
      id: `dr-b-${b.id}`,
      kind: 'dr_building',
      palette: PALETTES.dr,
      buildingId: b.id,
      radius: 0.27,
      repeat: Math.max(2.8, distPccLoad * 0.055),
      maxRefKw: Math.max(40, b.maxUpRegKw),
      baseSpeed: 0.95,
      points: [
        [load[0], load[1] + 1.4, load[2]],
        drMid,
        [PCC_HUB[0], PCC_HUB[1] + 0.5, PCC_HUB[2]],
      ],
    });
  }

  // ===== 光伏实体逆变器 -> 光储充广场（严格从 4# / 3# 实体逆变器出发，绝无空中悬浮假节点） =====
  const pvToChargingSources: BuildingId[] = ['b4', 'b3'];
  for (let sIdx = 0; sIdx < pvToChargingSources.length; sIdx += 1) {
    const b = BUILDING_CONFIGS.find((item) => item.id === pvToChargingSources[sIdx]);
    if (!b) continue;
    const invIdx = pickNearestInverterIndex(b, CHARGING_HUB);
    const inv = b.inverterDefs[invIdx];
    const startPos: [number, number, number] = [
      inv.worldPosition[0],
      inv.worldPosition[1] + 0.55,
      inv.worldPosition[2],
    ];
    const midPt = parcelToWorld(
      (b.parcelCenter[0] + CHARGING_PARCEL_U) * 0.52,
      19.5 + sIdx * 1.4,
      (b.parcelCenter[2] + CHARGING_PARCEL_V) * 0.5
    );
    routes.push({
      id: `pv-inv-charging-${b.id}`,
      kind: 'pv_inv_to_charging',
      palette: PALETTES.pv,
      buildingId: b.id,
      inverterIndex: invIdx,
      radius: 0.25,
      repeat: 2.6,
      maxRefKw: 180,
      baseSpeed: 0.62,
      points: [startPos, midPt, [CHARGING_HUB[0], CHARGING_HUB[1] + 0.2, CHARGING_HUB[2]]],
    });
  }

  // ===== 屋顶实体逆变器 -> 独立 10kV PCC 余电上网（翠绿色，严格从实体逆变器流回 PCC_STATION_CONFIG.worldPosition） =====
  const exportSourceBuildings: BuildingId[] = ['b8', 'b7', 'b2'];
  for (let eIdx = 0; eIdx < exportSourceBuildings.length; eIdx += 1) {
    const b = BUILDING_CONFIGS.find((item) => item.id === exportSourceBuildings[eIdx]);
    if (!b) continue;
    const invIdx = pickNearestInverterIndex(b, PCC_HUB);
    const inv = b.inverterDefs[invIdx];
    const startPos: [number, number, number] = [
      inv.worldPosition[0],
      inv.worldPosition[1] + 0.6,
      inv.worldPosition[2],
    ];
    const distPcc = Math.hypot(startPos[0] - PCC_HUB[0], startPos[2] - PCC_HUB[2]);
    const archPt = parcelToWorld(
      (b.parcelCenter[0] + PCC_PARCEL_U) * 0.54,
      Math.max(startPos[1] + 3.2, 16.5) + eIdx * 1.1,
      (b.parcelCenter[2] + PCC_PARCEL_V) * 0.5
    );
    routes.push({
      id: `pv-export-pcc-${b.id}`,
      kind: 'pv_inv_export',
      palette: PALETTES.greenExport,
      buildingId: b.id,
      inverterIndex: invIdx,
      radius: 0.28,
      repeat: Math.max(2.4, distPcc * 0.055),
      maxRefKw: 260,
      baseSpeed: 0.72,
      points: [startPos, archPt, [PCC_HUB[0], PCC_HUB[1] + 0.35, PCC_HUB[2]]],
    });
  }

  // ===== 园区液冷储能电站 6 台液冷舱独立内部支路（支持单舱温升故障警示 / 隔离熄灭） =====
  for (let cIdx = 0; cIdx < STORAGE_STATION_CONFIG.containers.length; cIdx += 1) {
    const cont = STORAGE_STATION_CONFIG.containers[cIdx];
    const pStart: [number, number, number] = [
      cont.worldPosition[0],
      cont.height + 0.18,
      cont.worldPosition[2],
    ];
    const pMid: [number, number, number] = [
      (pStart[0] + STORAGE_HUB[0]) * 0.5,
      STORAGE_HUB[1] + 1.15,
      (pStart[2] + STORAGE_HUB[2]) * 0.5,
    ];
    routes.push({
      id: `storage-container-bus-${cont.id}`,
      kind: 'storage_container_bus',
      palette: PALETTES.storage,
      containerIndex: cIdx,
      radius: 0.14,
      repeat: 1.5,
      maxRefKw: cont.ratedPowerKw,
      baseSpeed: 0.68,
      points: [pStart, pMid, STORAGE_HUB],
    });
  }

  // ===== 车棚光伏 -> 光储充汇流母线（金黄色） =====
  routes.push({
    id: 'pv-canopy-north',
    kind: 'pv_canopy_self',
    palette: PALETTES.pv,
    radius: 0.2,
    repeat: 1.8,
    maxRefKw: 55,
    baseSpeed: 0.6,
    points: [
      [
        CHARGING_STATION_CONFIG.northCanopyCenter[0],
        5.2,
        CHARGING_STATION_CONFIG.northCanopyCenter[2],
      ],
      parcelToWorld(CHARGING_PARCEL_U, 6.9, CHARGING_PARCEL_V - 3.2),
      [CHARGING_HUB[0], 2.5, CHARGING_HUB[2]],
    ],
  });
  routes.push({
    id: 'pv-canopy-south',
    kind: 'pv_canopy_self',
    palette: PALETTES.pv,
    radius: 0.2,
    repeat: 1.8,
    maxRefKw: 55,
    baseSpeed: 0.6,
    points: [
      [
        CHARGING_STATION_CONFIG.southCanopyCenter[0],
        5.2,
        CHARGING_STATION_CONFIG.southCanopyCenter[2],
      ],
      parcelToWorld(CHARGING_PARCEL_U, 6.9, CHARGING_PARCEL_V + 3.2),
      [CHARGING_HUB[0], 2.5, CHARGING_HUB[2]],
    ],
  });

  // ===== 站间主干光带（全部沿 28° 园区走廊优雅走线，严格锚定 PCC_HUB / STORAGE_HUB / CHARGING_HUB） =====

  // 液冷储能放电 -> 光储充广场（翠绿色）
  routes.push({
    id: 'storage-to-charging',
    kind: 'storage_to_charging',
    palette: PALETTES.storage,
    radius: 0.31,
    repeat: 2.6,
    maxRefKw: 360,
    baseSpeed: 0.68,
    points: [
      STORAGE_HUB,
      parcelToWorld(29.5, 11.4, (STORAGE_PARCEL_V + CHARGING_PARCEL_V) * 0.5),
      CHARGING_HUB,
    ],
  });

  // 独立 10kV PCC 市电购电 -> 光储充广场（科技蓝）
  routes.push({
    id: 'grid-to-charging',
    kind: 'grid_to_charging',
    palette: PALETTES.grid,
    radius: 0.29,
    repeat: 3.4,
    maxRefKw: 380,
    baseSpeed: 0.62,
    points: [
      PCC_HUB,
      parcelToWorld(38.0, 14.2, -32),
      parcelToWorld(37.5, 12.6, 2),
      CHARGING_HUB,
    ],
  });

  // 独立 10kV PCC 谷电充电 -> 液冷储能电站（科技蓝）
  routes.push({
    id: 'grid-to-storage',
    kind: 'grid_to_storage',
    palette: PALETTES.grid,
    radius: 0.33,
    repeat: 2.8,
    maxRefKw: 800,
    baseSpeed: 0.68,
    points: [
      PCC_HUB,
      parcelToWorld(37.2, 13.4, (PCC_PARCEL_V + STORAGE_PARCEL_V) * 0.5),
      STORAGE_HUB,
    ],
  });

  // VPP DR 执行中：液冷储能电站 -> 独立 10kV PCC（醒目橙红）
  routes.push({
    id: 'dr-storage-pcc',
    kind: 'dr_storage',
    palette: PALETTES.dr,
    radius: 0.37,
    repeat: 3.0,
    maxRefKw: 450,
    baseSpeed: 1.1,
    points: [
      [STORAGE_HUB[0], STORAGE_HUB[1] + 0.5, STORAGE_HUB[2]],
      parcelToWorld(22.0, 15.6, (PCC_PARCEL_V + STORAGE_PARCEL_V) * 0.5),
      [PCC_HUB[0], PCC_HUB[1] + 0.6, PCC_HUB[2]],
    ],
  });

  // VPP DR 执行中：光储充有序降载 -> 独立 10kV PCC（醒目橙红）
  routes.push({
    id: 'dr-charging-pcc',
    kind: 'dr_charging',
    palette: PALETTES.dr,
    radius: 0.31,
    repeat: 3.8,
    maxRefKw: 180,
    baseSpeed: 1.05,
    points: [
      [CHARGING_HUB[0], CHARGING_HUB[1] + 0.5, CHARGING_HUB[2]],
      parcelToWorld(21.5, 17.8, -22),
      [PCC_HUB[0], PCC_HUB[1] + 0.6, PCC_HUB[2]],
    ],
  });

  return routes;
}

function resolveRouteState(
  def: FlowRouteDef,
  snap: ParkTelemetrySnapshot,
  buildingMap: Map<BuildingId, ParkTelemetrySnapshot['buildings'][number]>,
  out: RouteResolution
): void {
  const b = def.buildingId ? buildingMap.get(def.buildingId) : undefined;
  const drExecuting = snap.dr.stage === 'executing';

  out.powerKw = 0;
  out.palette = def.palette;
  out.isWarning = false;

  switch (def.kind) {
    case 'pv_array_to_inv': {
      if (!b || def.arrayIndex === undefined) return;
      const arr = b.pvArrays[def.arrayIndex];
      const inv = def.inverterIndex !== undefined ? b.inverters[def.inverterIndex] : undefined;
      if (!arr) return;
      if (inv?.status === 'isolated' || arr.status === 'fault') {
        out.powerKw = 0;
        return;
      }
      if (inv?.status === 'warning' || arr.status === 'derated') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
      }
      out.powerKw = arr.powerKw;
      return;
    }

    case 'pv_inv_self': {
      if (!b || def.inverterIndex === undefined) return;
      const inv = b.inverters[def.inverterIndex];
      if (!inv || inv.status === 'isolated') return;
      if (inv.status === 'warning') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
        out.powerKw = Math.max(inv.acOutputKw, 18);
        return;
      }
      const share = b.pvPowerKw > 1 ? inv.acOutputKw / b.pvPowerKw : 0;
      out.powerKw = Math.max(b.sourceMix.pvDirectKw * share, inv.acOutputKw * 0.35);
      return;
    }

    case 'pv_inv_to_storage': {
      if (!b || def.inverterIndex === undefined || snap.storageChargeKw <= 2) return;
      const inv = b.inverters[def.inverterIndex];
      if (!inv || inv.status === 'isolated') return;
      const surplus = Math.max(0, b.pvPowerKw - b.sourceMix.pvDirectKw);
      if (surplus <= 2) return;
      const isPvCharging =
        snap.storage.mode === 'pv_surplus_charge' || snap.totalPvKw > snap.totalLoadKw * 0.55;
      if (!isPvCharging) return;
      if (inv.status === 'warning') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
      }
      out.powerKw = Math.min(surplus, snap.storageChargeKw * 0.5);
      return;
    }

    case 'pv_inv_to_charging': {
      if (!b || def.inverterIndex === undefined) return;
      const inv = b.inverters[def.inverterIndex];
      if (!inv || inv.status === 'isolated') return;
      const extraPvToCharge = Math.max(
        0,
        snap.charging.sourceMix.pvDirectKw - snap.charging.canopyPvPowerKw
      );
      if (extraPvToCharge <= 2) return;
      if (inv.status === 'warning') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
      }
      out.powerKw = extraPvToCharge * 0.55;
      return;
    }

    case 'pv_inv_export': {
      if (!b || def.inverterIndex === undefined || snap.gridExportKw <= 2) return;
      const inv = b.inverters[def.inverterIndex];
      if (!inv || inv.status === 'isolated') return;
      if (inv.status === 'warning') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
      }
      out.powerKw = snap.gridExportKw * 0.42;
      return;
    }

    case 'pv_canopy_self':
      out.powerKw = snap.charging.canopyPvPowerKw;
      return;

    case 'storage_container_bus': {
      if (def.containerIndex === undefined) return;
      const cont = snap.storage.containers[def.containerIndex];
      if (!cont) return;
      const containerAlarm = snap.activeAlarms.find(
        (al) =>
          al.assetTarget !== null &&
          'entityId' in al.assetTarget &&
          al.assetTarget.entityId === 'storage' &&
          al.assetTarget.kind === 'container' &&
          al.assetTarget.index === def.containerIndex
      );
      if (containerAlarm?.status === 'isolated') {
        out.powerKw = 0;
        return;
      }
      if (cont.status === 'fault' || containerAlarm?.status === 'active') {
        out.palette = PALETTES.fault;
        out.isWarning = true;
        out.powerKw = Math.max(45, Math.abs(cont.powerKw));
        return;
      }
      const absKw = Math.abs(cont.powerKw);
      if (absKw <= 1.5) return;
      out.palette = drExecuting
        ? PALETTES.dr
        : cont.powerKw < 0
          ? PALETTES.storage
          : snap.storage.mode === 'pv_surplus_charge'
            ? PALETTES.pv
            : PALETTES.grid;
      out.powerKw = absKw;
      return;
    }

    case 'storage_to_building': {
      if (!b || snap.storageDischargeKw <= 2) return;
      out.powerKw = b.sourceMix.storageGreenKw + b.sourceMix.storageGridKw;
      return;
    }

    case 'storage_to_charging': {
      if (snap.storageDischargeKw <= 2) return;
      out.powerKw =
        snap.charging.sourceMix.storageGreenKw + snap.charging.sourceMix.storageGridKw;
      return;
    }

    case 'grid_to_building': {
      if (!b || snap.gridImportKw <= 2) return;
      out.powerKw = b.sourceMix.gridImportKw;
      return;
    }

    case 'grid_to_charging': {
      if (snap.gridImportKw <= 2) return;
      out.powerKw = snap.charging.sourceMix.gridImportKw;
      return;
    }

    case 'grid_to_storage': {
      if (snap.storageChargeKw <= 2 || snap.gridImportKw <= 2) return;
      if (snap.storage.mode === 'valley_charge') {
        out.powerKw = snap.storageChargeKw;
        return;
      }
      const pvSurplusTotal = Math.max(0, snap.totalPvKw - snap.totalLoadKw);
      out.powerKw = Math.max(0, snap.storageChargeKw - pvSurplusTotal);
      return;
    }

    case 'dr_storage':
      out.powerKw = drExecuting ? Math.max(120, snap.dr.breakdown.storageKw) : 0;
      return;

    case 'dr_charging':
      out.powerKw = drExecuting ? Math.max(40, snap.dr.breakdown.chargingKw) : 0;
      return;

    case 'dr_building': {
      if (!drExecuting || !b) return;
      if (b.isPeakShaving || b.curtailedKw > 2) {
        out.powerKw = Math.max(25, b.curtailedKw);
        return;
      }
      out.powerKw = snap.dr.breakdown.buildingsKw > 10 ? b.upRegCapacityKw * 0.35 : 0;
      return;
    }

    default:
      return;
  }
}

export function EnergyFlowLines() {
  const groupRef = useRef<THREE.Group>(null);
  const meshRefs = useRef<(THREE.Mesh | null)[]>([]);
  const storageRingRef = useRef<THREE.Mesh>(null);
  const chargingRingRef = useRef<THREE.Mesh>(null);
  const pccRingRef = useRef<THREE.Mesh>(null);

  const globalOpacityRef = useRef(1);
  const buildingLookupRef = useRef(
    new Map<BuildingId, ParkTelemetrySnapshot['buildings'][number]>()
  );

  const routes = useMemo<FlowRuntimeItem[]>(() => {
    const defs = buildRouteDefinitions();
    return defs.map((def, idx) => {
      const curve = new THREE.CatmullRomCurve3(
        def.points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        false,
        'catmullrom',
        0.45
      );
      const segments = def.points.length >= 4 ? 32 : def.kind === 'pv_array_to_inv' ? 16 : 24;
      const geometry = new THREE.TubeGeometry(curve, segments, def.radius, 6, false);
      const material = new THREE.ShaderMaterial({
        vertexShader: FLOW_VERTEX_SHADER,
        fragmentShader: FLOW_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        uniforms: {
          uColorCore: { value: def.palette.core.clone() },
          uColorPulse: { value: def.palette.pulse.clone() },
          uPhase: { value: (idx * 0.17) % 1.0 },
          uRepeat: { value: def.repeat },
          uOpacity: { value: 0 },
          uIntensity: { value: 0.7 },
        },
      });
      return {
        def,
        geometry,
        material,
        phase: (idx * 0.17) % 1.0,
        smoothedOpacity: 0,
        smoothedIntensity: 0.7,
        smoothedSpeed: def.baseSpeed,
      };
    });
  }, []);

  const ringGeo = useMemo(() => new THREE.RingGeometry(1.15, 1.62, 28), []);
  const storageRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#10b981',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );
  const chargingRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#f59e0b',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );
  const pccRingMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#3b82f6',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    []
  );

  useEffect(() => {
    return () => {
      routes.forEach((r) => {
        r.geometry.dispose();
        r.material.dispose();
      });
      ringGeo.dispose();
      storageRingMat.dispose();
      chargingRingMat.dispose();
      pccRingMat.dispose();
    };
  }, [routes, ringGeo, storageRingMat, chargingRingMat, pccRingMat]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.08);
    const { showEnergyFlow, telemetry } = useParkStore.getState();

    const targetGlobal = showEnergyFlow ? 1.0 : 0.0;
    globalOpacityRef.current +=
      (targetGlobal - globalOpacityRef.current) * (1 - Math.exp(-dt * 7.5));

    if (groupRef.current) {
      groupRef.current.visible = globalOpacityRef.current > 0.008;
    }
    if (globalOpacityRef.current <= 0.008) {
      return;
    }

    const bMap = buildingLookupRef.current;
    bMap.clear();
    for (let i = 0; i < telemetry.buildings.length; i += 1) {
      const b = telemetry.buildings[i];
      bMap.set(b.id, b);
    }

    const smoothK = 1 - Math.exp(-dt * 4.5);
    const colorLerpK = 1 - Math.exp(-dt * 6.0);
    const t = state.clock.elapsedTime;

    for (let i = 0; i < routes.length; i += 1) {
      const item = routes[i];
      resolveRouteState(item.def, telemetry, bMap, ROUTE_RES);

      const powerKw = ROUTE_RES.powerKw;
      const norm = powerKw > 1.5 ? Math.min(1.0, Math.sqrt(powerKw / item.def.maxRefKw)) : 0.0;
      const isDr = item.def.kind.startsWith('dr_');
      const isFineBus =
        item.def.kind === 'pv_array_to_inv' || item.def.kind === 'storage_container_bus';

      let targetOpacity = 0.0;
      if (norm > 0) {
        if (ROUTE_RES.isWarning) {
          const warnPulse = 0.55 + 0.45 * Math.sin(t * 7.5 + i);
          targetOpacity = (0.45 + 0.45 * warnPulse) * globalOpacityRef.current;
        } else if (isDr) {
          targetOpacity = (0.62 + norm * 0.34) * globalOpacityRef.current;
        } else if (isFineBus) {
          targetOpacity = (0.36 + norm * 0.5) * globalOpacityRef.current;
        } else {
          targetOpacity = (0.32 + norm * 0.58) * globalOpacityRef.current;
        }
      }

      const targetSpeed = ROUTE_RES.isWarning
        ? item.def.baseSpeed * 1.35
        : item.def.baseSpeed * (0.55 + norm * 1.15);
      const targetIntensity = ROUTE_RES.isWarning
        ? 1.25
        : isDr
          ? 1.15
          : 0.68 + norm * 0.52;

      item.smoothedOpacity += (targetOpacity - item.smoothedOpacity) * smoothK;
      item.smoothedSpeed += (targetSpeed - item.smoothedSpeed) * smoothK;
      item.smoothedIntensity += (targetIntensity - item.smoothedIntensity) * smoothK;

      const mesh = meshRefs.current[i];
      const isVisible = item.smoothedOpacity > 0.015;
      if (mesh) {
        mesh.visible = isVisible;
      }

      if (isVisible) {
        item.phase = (item.phase + dt * item.smoothedSpeed) % 1.0;
        const u = item.material.uniforms;
        u.uPhase.value = item.phase;
        u.uOpacity.value = item.smoothedOpacity;
        u.uIntensity.value = item.smoothedIntensity;
        u.uColorCore.value.lerp(ROUTE_RES.palette.core, colorLerpK);
        u.uColorPulse.value.lerp(ROUTE_RES.palette.pulse, colorLerpK);
      }
    }

    // 终端微网枢纽脉动光环（严格锚定液冷储能、光储充与独立 10kV PCC）
    const pulseScale = 1.0 + Math.sin(t * 2.8) * 0.12;
    const isDr = telemetry.dr.stage === 'executing';

    if (storageRingRef.current) {
      storageRingRef.current.scale.setScalar(pulseScale);
      const activeStorage = Math.abs(telemetry.storagePowerKw) > 2 || isDr;
      storageRingMat.opacity = (activeStorage ? 0.65 : 0.2) * globalOpacityRef.current;
      storageRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : telemetry.storageDischargeKw > 2
            ? PALETTES.storage.core
            : telemetry.storage.mode === 'pv_surplus_charge'
              ? PALETTES.pv.core
              : PALETTES.grid.core
      );
    }

    if (chargingRingRef.current) {
      chargingRingRef.current.scale.setScalar(1.0 + Math.sin(t * 2.8 + 1.1) * 0.12);
      const activeCharge = telemetry.totalChargingKw > 2 || telemetry.canopyPvKw > 2 || isDr;
      chargingRingMat.opacity = (activeCharge ? 0.62 : 0.2) * globalOpacityRef.current;
      const dom = telemetry.charging.sourceMix.dominantSource;
      chargingRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : dom === 'pv'
            ? PALETTES.pv.core
            : dom === 'storage'
              ? PALETTES.storage.core
              : PALETTES.grid.core
      );
    }

    if (pccRingRef.current) {
      pccRingRef.current.scale.setScalar(1.0 + Math.sin(t * 2.8 + 2.2) * 0.12);
      const activeGrid = telemetry.gridImportKw > 2 || telemetry.gridExportKw > 2 || isDr;
      pccRingMat.opacity = (activeGrid ? 0.68 : 0.22) * globalOpacityRef.current;
      pccRingMat.color.copy(
        isDr
          ? PALETTES.dr.core
          : telemetry.gridExportKw > 2
            ? PALETTES.greenExport.core
            : PALETTES.grid.core
      );
    }
  });

  return (
    <group ref={groupRef} name="energy-flow-lines">
      {routes.map((item, index) => (
        <mesh
          key={item.def.id}
          ref={(el) => {
            meshRefs.current[index] = el;
          }}
          geometry={item.geometry}
          material={item.material}
          visible={false}
          frustumCulled={false}
          renderOrder={12}
        />
      ))}

      {/* Glowing Terminal Halo Rings at Storage, Charging, and Independent 10kV PCC Hubs */}
      <mesh
        ref={storageRingRef}
        position={[STORAGE_HUB[0], STORAGE_HUB[1] - 0.1, STORAGE_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={storageRingMat}
        renderOrder={11}
      />
      <mesh
        ref={chargingRingRef}
        position={[CHARGING_HUB[0], CHARGING_HUB[1] - 0.1, CHARGING_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={chargingRingMat}
        renderOrder={11}
      />
      <mesh
        ref={pccRingRef}
        position={[PCC_HUB[0], PCC_HUB[1] - 0.1, PCC_HUB[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={ringGeo}
        material={pccRingMat}
        renderOrder={11}
      />
    </group>
  );
}

export default EnergyFlowLines;
