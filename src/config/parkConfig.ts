import type {
  BentWingDef,
  BuildingConfig,
  BuildingId,
  CameraPreset,
  ChargingPileConfig,
  InverterConfig,
  PvArrayConfig,
  StorageContainerConfig,
  TouPeriod,
  TourStationDef,
  WeatherCondition,
} from '../types/vpp';
import {
  INTERNAL_ROADS,
  MUNICIPAL_ROADS,
  PARK_BOUNDARY_POLYLINE,
  PEDESTRIAN_WALKWAYS,
  SITE_YAW_RAD,
  createWorldObbFromParcel,
  parcelToWorld,
  rotateYaw,
  type Obb2D,
} from './siteGeometry';

/** 园区地理与电网节点默认配置（公开仓库全程脱敏口径） */
export const PARK_LOCATION = {
  lat: 30.0,
  lon: 120.0,
  name: '零碳智慧园区',
  parkName: '零碳智慧园区',
  nodeName: '园区110kV虚拟节点',
  gridOperatorName: '区域电网',
  timezone: 'Asia/Shanghai',
  utcOffsetHours: 8,
} as const;

const DEG2RAD = Math.PI / 180;

/** 独立 10kV PCC 并网点配置（迁至 2# 与 8# 之间东南临路绿化带，与四周建筑净距 >= 13.0m） */
const PCC_PARCEL_CENTER: [number, number, number] = [32, 0, -76.5];
const PCC_WORLD_POSITION = parcelToWorld(
  PCC_PARCEL_CENTER[0],
  PCC_PARCEL_CENTER[1],
  PCC_PARCEL_CENTER[2]
);

export const PCC_STATION_CONFIG = {
  id: 'pcc' as const,
  name: '10kV 园区市电入口（独立 PCC）',
  shortName: '10kV 园区市电入口',
  parcelCenter: PCC_PARCEL_CENTER,
  worldPosition: PCC_WORLD_POSITION,
  center: PCC_WORLD_POSITION,
  width: 8,
  depth: 7,
  height: 4.2,
  yawRad: SITE_YAW_RAD,
  transformerRatedKva: 4000,
  defaultDemandLimitKw: 3200,
  protocol: 'IEC 60870-5-104 / DL/T 645' as const,
} as const;

/** 园区红线、市政主路、出入口与 PCC 精确空间真源（保持 V1 字段向后兼容） */
export const PARK_LAYOUT = {
  yawRad: SITE_YAW_RAD,
  boundary: {
    minX: -40,
    maxX: 44,
    minZ: -120,
    maxZ: 116,
    width: 84,
    depth: 236,
  },
  boundaryPolyline: PARK_BOUNDARY_POLYLINE,
  municipalRoads: MUNICIPAL_ROADS,
  internalRoads: INTERNAL_ROADS,
  pedestrianWalkways: PEDESTRIAN_WALKWAYS,
  roads: {
    southwest: { z: 124, width: 18, label: '园区大道（西南主路）' },
    southeast: { x: 52, width: 16, label: '兴园路（东南主路）' },
    northeast: { z: -128, width: 16, label: '科创北路（东北主路）' },
  },
  /** 西南斜路与东南主路主交汇路口（世界坐标） */
  mainIntersection: parcelToWorld(52, 0, 130),
  /** 东北主路与东南主路交汇路口（世界坐标） */
  northeastIntersection: parcelToWorld(52, 0, -128),
  entrances: {
    southMain: parcelToWorld(44, 0, 74),
    chargingSecondary: parcelToWorld(44, 0, 22),
    northLogistics: parcelToWorld(44, 0, -86.5),
  },
  /** 独立 10kV PCC 并网点精确世界坐标（与 PCC_STATION_CONFIG 完全一致） */
  gridTiePoint: PCC_WORLD_POSITION,
  transformerRatedKva: 4000,
} as const;

/** 构造矩形屋顶组件区与逆变器真源的纯辅助函数 */
function buildRoofPvAndInverters(
  buildingId: BuildingId,
  parcelCenter: [number, number, number],
  buildingHeight: number,
  inverterModel: string,
  arraysSpec: Array<{
    du: number;
    dv: number;
    width: number;
    depth: number;
    capacityKwp: number;
    panelCount: number;
    inverterIndex: number;
    localYaw?: number;
  }>,
  invertersSpec: Array<{
    du: number;
    dv: number;
    ratedKw: number;
  }>
): { pvArrayDefs: PvArrayConfig[]; inverterDefs: InverterConfig[] } {
  const [cu, , cv] = parcelCenter;
  const pvY = buildingHeight + 0.85;
  const invY = buildingHeight + 0.55;

  const pvArrayDefs: PvArrayConfig[] = arraysSpec.map((spec, idx) => {
    const id = `${buildingId}:pv:${idx + 1}`;
    const inverterId = `${buildingId}:inv:${spec.inverterIndex + 1}`;
    const localYaw = spec.localYaw ?? 0;
    return {
      id,
      index: idx,
      name: `光伏组件区 ${idx + 1}`,
      localOffset: [spec.du, spec.dv],
      worldCenter: parcelToWorld(cu + spec.du, pvY, cv + spec.dv),
      width: spec.width,
      depth: spec.depth,
      localYaw,
      worldYawRad: rotateYaw(localYaw),
      capacityKwp: spec.capacityKwp,
      panelCount: spec.panelCount,
      inverterId,
    };
  });

  const inverterDefs: InverterConfig[] = invertersSpec.map((spec, idx) => {
    const id = `${buildingId}:inv:${idx + 1}`;
    const arrayIds = pvArrayDefs.filter((a) => a.inverterId === id).map((a) => a.id);
    return {
      id,
      index: idx,
      name: `逆变器 ${idx + 1}`,
      localOffset: [spec.du, invY, spec.dv],
      worldPosition: parcelToWorld(cu + spec.du, invY, cv + spec.dv),
      ratedKw: spec.ratedKw,
      arrayIds,
      model: inverterModel,
      protocol: 'Modbus TCP / SunSpec 103+160',
    };
  });

  return { pvArrayDefs, inverterDefs };
}

/**
 * 1# 综合办公研发中心：约 130° 钝角折线门户楼两翼 OBB 真源
 * - 关节位于 parcel (-4, 99)，外凸朝向西南-东南大圆弧门户广场，内凹面向 3#；
 * - 西翼偏航 -20°、东翼偏航 +30°，两翼内夹角精确 130.0°；
 * - 两翼任意角点最北边界 v >= 83.49（严格满足 v >= 80.5，距 3# >= 16.49m）。
 */
const B1_PARCEL_CENTER: [number, number, number] = [-4, 0, 94];
const B1_WEST_YAW = -20 * DEG2RAD;
const B1_EAST_YAW = 30 * DEG2RAD;
const B1_BENT_WINGS: BentWingDef[] = [
  {
    id: 'b1:wing:west',
    name: '1# 西南折翼',
    parcelCenter: [-12.93, 0, 95.75],
    worldCenter: parcelToWorld(-12.93, 0, 95.75),
    width: 24,
    depth: 11,
    localYawRad: B1_WEST_YAW,
    worldYawRad: rotateYaw(B1_WEST_YAW),
  },
  {
    id: 'b1:wing:east',
    name: '1# 东南折翼',
    parcelCenter: [4.23, 0, 94.25],
    worldCenter: parcelToWorld(4.23, 0, 94.25),
    width: 24,
    depth: 11,
    localYawRad: B1_EAST_YAW,
    worldYawRad: rotateYaw(B1_EAST_YAW),
  },
];

const B1_ROOF = buildRoofPvAndInverters(
  'b1',
  B1_PARCEL_CENTER,
  13.5,
  'SUN2000-150K-MG0',
  [
    {
      du: -8.93,
      dv: 1.75,
      width: 20.6,
      depth: 8.4,
      capacityKwp: 155,
      panelCount: 225,
      inverterIndex: 0,
      localYaw: B1_WEST_YAW,
    },
    {
      du: 8.23,
      dv: 0.25,
      width: 20.6,
      depth: 8.4,
      capacityKwp: 155,
      panelCount: 225,
      inverterIndex: 1,
      localYaw: B1_EAST_YAW,
    },
  ],
  [
    { du: -10.1, dv: -1.6, ratedKw: 160 },
    { du: 8.2, dv: -3.8, ratedKw: 160 },
  ]
);

const B2_PARCEL_CENTER: [number, number, number] = [29, 0, -46];
const B2_ROOF = buildRoofPvAndInverters(
  'b2',
  B2_PARCEL_CENTER,
  8.4,
  'SUN2000-135K-MG0',
  [
    { du: 0, dv: -6.4, width: 9.6, depth: 11.2, capacityKwp: 130, panelCount: 189, inverterIndex: 0 },
    { du: 0, dv: 6.4, width: 9.6, depth: 11.2, capacityKwp: 130, panelCount: 188, inverterIndex: 1 },
  ],
  [
    { du: -5.2, dv: -6.4, ratedKw: 135 },
    { du: -5.2, dv: 6.4, ratedKw: 135 },
  ]
);

const B3_PARCEL_CENTER: [number, number, number] = [-18, 0, 59];
const B3_ROOF = buildRoofPvAndInverters(
  'b3',
  B3_PARCEL_CENTER,
  14.0,
  'SUN2000-125KTL-M2',
  [
    { du: -5.4, dv: 0, width: 9.2, depth: 12.2, capacityKwp: 115, panelCount: 167, inverterIndex: 0 },
    { du: 5.4, dv: 0, width: 9.2, depth: 12.2, capacityKwp: 115, panelCount: 167, inverterIndex: 1 },
  ],
  [
    { du: -5.4, dv: 6.8, ratedKw: 125 },
    { du: 5.4, dv: 6.8, ratedKw: 125 },
  ]
);

const B4_PARCEL_CENTER: [number, number, number] = [-12, 0, 28];
const B4_ROOF = buildRoofPvAndInverters(
  'b4',
  B4_PARCEL_CENTER,
  15.0,
  'SG185CX-CN',
  [
    { du: -9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 175, panelCount: 254, inverterIndex: 0 },
    { du: 9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 180, panelCount: 261, inverterIndex: 1 },
    { du: -9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 88, panelCount: 127, inverterIndex: 2 },
    { du: 9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 87, panelCount: 126, inverterIndex: 2 },
  ],
  [
    { du: -10.5, dv: -8.6, ratedKw: 185 },
    { du: 10.5, dv: -8.6, ratedKw: 185 },
    { du: 14.5, dv: 8.6, ratedKw: 185 },
  ]
);

const B5_PARCEL_CENTER: [number, number, number] = [-12, 0, -5];
const B5_ROOF = buildRoofPvAndInverters(
  'b5',
  B5_PARCEL_CENTER,
  15.0,
  'SG185CX-CN',
  [
    { du: -9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 175, panelCount: 254, inverterIndex: 0 },
    { du: 9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 180, panelCount: 261, inverterIndex: 1 },
    { du: -9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 88, panelCount: 127, inverterIndex: 2 },
    { du: 9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 87, panelCount: 126, inverterIndex: 2 },
  ],
  [
    { du: -10.5, dv: -8.6, ratedKw: 185 },
    { du: 10.5, dv: -8.6, ratedKw: 185 },
    { du: 14.5, dv: 8.6, ratedKw: 185 },
  ]
);

const B6_PARCEL_CENTER: [number, number, number] = [-16, 0, -37];
const B6_ROOF = buildRoofPvAndInverters(
  'b6',
  B6_PARCEL_CENTER,
  14.5,
  'SG150CX-CN',
  [
    { du: -9.6, dv: 0, width: 8.2, depth: 14.0, capacityKwp: 135, panelCount: 196, inverterIndex: 0 },
    { du: 0, dv: 0, width: 8.2, depth: 14.0, capacityKwp: 130, panelCount: 188, inverterIndex: 1 },
    { du: 9.6, dv: 0, width: 8.2, depth: 14.0, capacityKwp: 135, panelCount: 196, inverterIndex: 2 },
  ],
  [
    { du: -9.6, dv: 7.8, ratedKw: 150 },
    { du: 0, dv: 7.8, ratedKw: 150 },
    { du: 9.6, dv: 7.8, ratedKw: 150 },
  ]
);

const B7_PARCEL_CENTER: [number, number, number] = [-12, 0, -69];
const B7_ROOF = buildRoofPvAndInverters(
  'b7',
  B7_PARCEL_CENTER,
  15.0,
  'SUN2000-150K-MG0',
  [
    { du: -9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 145, panelCount: 210, inverterIndex: 0 },
    { du: 9.2, dv: -4.3, width: 16.8, depth: 7.0, capacityKwp: 140, panelCount: 203, inverterIndex: 1 },
    { du: -9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 145, panelCount: 210, inverterIndex: 2 },
    { du: 9.2, dv: 4.3, width: 16.8, depth: 7.0, capacityKwp: 140, panelCount: 203, inverterIndex: 3 },
  ],
  [
    { du: -10.5, dv: -8.6, ratedKw: 150 },
    { du: 10.5, dv: -8.6, ratedKw: 150 },
    { du: -10.5, dv: 8.6, ratedKw: 150 },
    { du: 10.5, dv: 8.6, ratedKw: 150 },
  ]
);

const B8_PARCEL_CENTER: [number, number, number] = [4, 0, -104];
const B8_ROOF = buildRoofPvAndInverters(
  'b8',
  B8_PARCEL_CENTER,
  16.0,
  'SUN2000-200K-MG0',
  [
    { du: -20.0, dv: -4.8, width: 18.0, depth: 7.6, capacityKwp: 100, panelCount: 145, inverterIndex: 0 },
    { du: 0.0, dv: -4.8, width: 18.0, depth: 7.6, capacityKwp: 100, panelCount: 145, inverterIndex: 0 },
    { du: 20.0, dv: -4.8, width: 18.0, depth: 7.6, capacityKwp: 180, panelCount: 261, inverterIndex: 1 },
    { du: -20.0, dv: 4.8, width: 18.0, depth: 7.6, capacityKwp: 100, panelCount: 145, inverterIndex: 2 },
    { du: 0.0, dv: 4.8, width: 18.0, depth: 7.6, capacityKwp: 100, panelCount: 145, inverterIndex: 2 },
    { du: 20.0, dv: 4.8, width: 18.0, depth: 7.6, capacityKwp: 180, panelCount: 261, inverterIndex: 3 },
  ],
  [
    { du: -10.0, dv: -9.5, ratedKw: 200 },
    { du: 20.0, dv: -9.5, ratedKw: 185 },
    { du: -10.0, dv: 9.5, ratedKw: 200 },
    { du: 20.0, dv: 9.5, ratedKw: 185 },
  ]
);

/**
 * 8 栋园区建筑精确坐标、体量与光伏/负荷工程台账
 * - 屋顶装机合计严格等于 3590 kWp (690Wp 高效单晶硅组件，27 个组件区，23 台实体逆变器)
 * - 任意两栋及 PCC/储能/充电站之间最小净距严格 >= 13.0m
 */
export const BUILDING_CONFIGS: BuildingConfig[] = [
  {
    id: 'b1',
    code: '1#',
    name: '综合办公研发中心',
    category: 'office',
    shape: 'obtuse_bent',
    parcelCenter: B1_PARCEL_CENTER,
    center: parcelToWorld(B1_PARCEL_CENTER[0], B1_PARCEL_CENTER[1], B1_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 42,
    depth: 20,
    height: 13.5,
    floors: 3,
    pvCapacityKwp: 310,
    peakLoadKw: 260,
    baseLoadKw: 58,
    responseTier: 'hourly',
    maxUpRegKw: 75,
    maxDownRegKw: 40,
    accentColor: '#38bdf8',
    bentWings: B1_BENT_WINGS,
    pvArrayDefs: B1_ROOF.pvArrayDefs,
    inverterDefs: B1_ROOF.inverterDefs,
    equipment: {
      panelCount: 450,
      panelWattPeak: 690,
      inverterCount: 2,
      inverterModel: 'SUN2000-150K-MG0',
      healthScore: 98.4,
      lastInspection: '2026-12-18',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b2',
    code: '2#',
    name: '综合配套运维中心',
    category: 'service',
    shape: 'box',
    parcelCenter: B2_PARCEL_CENTER,
    center: parcelToWorld(B2_PARCEL_CENTER[0], B2_PARCEL_CENTER[1], B2_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 13,
    depth: 28,
    height: 8.4,
    floors: 2,
    pvCapacityKwp: 260,
    peakLoadKw: 140,
    baseLoadKw: 38,
    responseTier: 'hourly',
    maxUpRegKw: 42,
    maxDownRegKw: 25,
    accentColor: '#22d3ee',
    pvArrayDefs: B2_ROOF.pvArrayDefs,
    inverterDefs: B2_ROOF.inverterDefs,
    equipment: {
      panelCount: 377,
      panelWattPeak: 690,
      inverterCount: 2,
      inverterModel: 'SUN2000-135K-MG0',
      healthScore: 97.9,
      lastInspection: '2026-12-20',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b3',
    code: '3#',
    name: '科创实验楼',
    category: 'lab',
    shape: 'box',
    parcelCenter: B3_PARCEL_CENTER,
    center: parcelToWorld(B3_PARCEL_CENTER[0], B3_PARCEL_CENTER[1], B3_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 24,
    depth: 16,
    height: 14.0,
    floors: 4,
    pvCapacityKwp: 230,
    peakLoadKw: 210,
    baseLoadKw: 62,
    responseTier: 'hourly',
    maxUpRegKw: 55,
    maxDownRegKw: 32,
    accentColor: '#60a5fa',
    pvArrayDefs: B3_ROOF.pvArrayDefs,
    inverterDefs: B3_ROOF.inverterDefs,
    equipment: {
      panelCount: 334,
      panelWattPeak: 690,
      inverterCount: 2,
      inverterModel: 'SUN2000-125KTL-M2',
      healthScore: 98.1,
      lastInspection: '2026-12-15',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b4',
    code: '4#',
    name: '智能制造一厂房',
    category: 'factory',
    shape: 'box',
    parcelCenter: B4_PARCEL_CENTER,
    center: parcelToWorld(B4_PARCEL_CENTER[0], B4_PARCEL_CENTER[1], B4_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 40,
    depth: 20,
    height: 15.0,
    floors: 2,
    pvCapacityKwp: 530,
    peakLoadKw: 460,
    baseLoadKw: 115,
    responseTier: 'day_ahead',
    maxUpRegKw: 120,
    maxDownRegKw: 70,
    accentColor: '#f59e0b',
    pvArrayDefs: B4_ROOF.pvArrayDefs,
    inverterDefs: B4_ROOF.inverterDefs,
    equipment: {
      panelCount: 768,
      panelWattPeak: 690,
      inverterCount: 3,
      inverterModel: 'SG185CX-CN',
      healthScore: 96.8,
      lastInspection: '2026-12-12',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b5',
    code: '5#',
    name: '智能制造二厂房',
    category: 'factory',
    shape: 'box',
    parcelCenter: B5_PARCEL_CENTER,
    center: parcelToWorld(B5_PARCEL_CENTER[0], B5_PARCEL_CENTER[1], B5_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 40,
    depth: 20,
    height: 15.0,
    floors: 2,
    pvCapacityKwp: 530,
    peakLoadKw: 480,
    baseLoadKw: 120,
    responseTier: 'day_ahead',
    maxUpRegKw: 125,
    maxDownRegKw: 75,
    accentColor: '#fbbf24',
    pvArrayDefs: B5_ROOF.pvArrayDefs,
    inverterDefs: B5_ROOF.inverterDefs,
    equipment: {
      panelCount: 768,
      panelWattPeak: 690,
      inverterCount: 3,
      inverterModel: 'SG185CX-CN',
      healthScore: 97.2,
      lastInspection: '2026-12-14',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b6',
    code: '6#',
    name: '精密加工厂房',
    category: 'factory',
    shape: 'box',
    parcelCenter: B6_PARCEL_CENTER,
    center: parcelToWorld(B6_PARCEL_CENTER[0], B6_PARCEL_CENTER[1], B6_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 32,
    depth: 18,
    height: 14.5,
    floors: 2,
    pvCapacityKwp: 400,
    peakLoadKw: 350,
    baseLoadKw: 88,
    responseTier: 'day_ahead',
    maxUpRegKw: 90,
    maxDownRegKw: 55,
    accentColor: '#34d399',
    pvArrayDefs: B6_ROOF.pvArrayDefs,
    inverterDefs: B6_ROOF.inverterDefs,
    equipment: {
      panelCount: 580,
      panelWattPeak: 690,
      inverterCount: 3,
      inverterModel: 'SG150CX-CN',
      healthScore: 97.6,
      lastInspection: '2026-12-19',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b7',
    code: '7#',
    name: '装配物流厂房',
    category: 'factory',
    shape: 'box',
    parcelCenter: B7_PARCEL_CENTER,
    center: parcelToWorld(B7_PARCEL_CENTER[0], B7_PARCEL_CENTER[1], B7_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 40,
    depth: 20,
    height: 15.0,
    floors: 2,
    pvCapacityKwp: 570,
    peakLoadKw: 420,
    baseLoadKw: 98,
    responseTier: 'day_ahead',
    maxUpRegKw: 110,
    maxDownRegKw: 65,
    accentColor: '#a78bfa',
    pvArrayDefs: B7_ROOF.pvArrayDefs,
    inverterDefs: B7_ROOF.inverterDefs,
    equipment: {
      panelCount: 826,
      panelWattPeak: 690,
      inverterCount: 4,
      inverterModel: 'SUN2000-150K-MG0',
      healthScore: 96.5,
      lastInspection: '2026-12-10',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
  {
    id: 'b8',
    code: '8#',
    name: '核心总装主厂房',
    category: 'factory',
    shape: 'box',
    parcelCenter: B8_PARCEL_CENTER,
    center: parcelToWorld(B8_PARCEL_CENTER[0], B8_PARCEL_CENTER[1], B8_PARCEL_CENTER[2]),
    yawRad: SITE_YAW_RAD,
    width: 64,
    depth: 22,
    height: 16.0,
    floors: 2,
    pvCapacityKwp: 760,
    peakLoadKw: 620,
    baseLoadKw: 155,
    responseTier: 'day_ahead',
    maxUpRegKw: 165,
    maxDownRegKw: 95,
    accentColor: '#fb923c',
    pvArrayDefs: B8_ROOF.pvArrayDefs,
    inverterDefs: B8_ROOF.inverterDefs,
    equipment: {
      panelCount: 1102,
      panelWattPeak: 690,
      inverterCount: 4,
      inverterModel: 'SUN2000-200K-MG0',
      healthScore: 98.0,
      lastInspection: '2026-12-22',
      protocol: 'Modbus TCP / SunSpec 103+160',
    },
  },
];

export const BUILDING_CONFIG_MAP: Record<BuildingId, BuildingConfig> = BUILDING_CONFIGS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<BuildingId, BuildingConfig>
);

/** 8 栋屋顶光伏装机合计：严格等于 3590 kWp (3.59 MWp) */
export const TOTAL_ROOFTOP_PV_KWP = BUILDING_CONFIGS.reduce(
  (sum, b) => sum + b.pvCapacityKwp,
  0
);

/** 园区液冷储能电站配置（1.5 MW / 3.0 MWh，6 台 250kW/500kWh 液冷舱，距四周建筑 >= 13.0m） */
const STORAGE_PARCEL_CENTER: [number, number, number] = [30, 0, -11];
const STORAGE_CENTER = parcelToWorld(
  STORAGE_PARCEL_CENTER[0],
  STORAGE_PARCEL_CENTER[1],
  STORAGE_PARCEL_CENTER[2]
);

const STORAGE_CONTAINERS: StorageContainerConfig[] = (() => {
  const cols = [-4.6, 0, 4.6];
  const rows = [-3.4, 3.4];
  const list: StorageContainerConfig[] = [];
  let idx = 0;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < cols.length; c += 1) {
      const lu = cols[c];
      const lv = rows[r];
      list.push({
        id: `ESS-0${idx + 1}`,
        index: idx,
        localPosition: [lu, 0, lv],
        worldPosition: parcelToWorld(
          STORAGE_PARCEL_CENTER[0] + lu,
          0,
          STORAGE_PARCEL_CENTER[2] + lv
        ),
        width: 3.6,
        depth: 2.4,
        height: 2.9,
        ratedPowerKw: 250,
        capacityKwh: 500,
        protocol: 'IEC 60870-5-104',
      });
      idx += 1;
    }
  }
  return list;
})();

export const STORAGE_STATION_CONFIG = {
  id: 'storage' as const,
  name: '园区液冷储能电站',
  shortName: '液冷储能',
  protocol: 'IEC 60870-5-104' as const,
  parcelCenter: STORAGE_PARCEL_CENTER,
  center: STORAGE_CENTER,
  yawRad: SITE_YAW_RAD,
  width: 16,
  depth: 16,
  ratedPowerKw: 1500,
  capacityKwh: 3000,
  containerCount: 6,
  minSocPct: 12,
  maxSocPct: 95,
  roundTripEfficiency: 0.912,
  containers: STORAGE_CONTAINERS,
  equipment: {
    cellChemistry: '磷酸铁锂 LFP 314Ah',
    coolingType: '智能变流全液冷（温差≤2.5℃）',
    pcsModel: 'PCS-250K-L × 6 并联构网型',
    cycleCount: 418,
    healthScore: 98.7,
    lastInspection: '2026-12-24',
    protocol: 'IEC 60870-5-104' as const,
  },
};

/**
 * 光储充一体化广场配置（parcelCenter [31, 0, 22], 18m × 24m, yawRad = SITE_YAW_RAD）
 * 中央留出宽 6m 的双向通道（v = 22），与东侧次入口 parcel(44, 0, 22) 直线贯通：
 * - 北排 6 台直流快充 DC-01..DC-06 (120 kW)
 * - 南排 6 台交流慢充 AC-01..AC-06 (40 kW)
 */
const CHARGING_PARCEL_CENTER: [number, number, number] = [31, 0, 22];
const CHARGING_CENTER = parcelToWorld(
  CHARGING_PARCEL_CENTER[0],
  CHARGING_PARCEL_CENTER[1],
  CHARGING_PARCEL_CENTER[2]
);

const CHARGING_PILES: ChargingPileConfig[] = (() => {
  const uSlots = [-7.0, -4.2, -1.4, 1.4, 4.2, 7.0];
  const piles: ChargingPileConfig[] = [];

  // 北排 6 台 120 kW 直流快充（车头朝 +v 面向中央通道，充电桩位于北侧 lv = -9.4）
  uSlots.forEach((lu, i) => {
    const lv = -6.2;
    piles.push({
      id: `DC-0${i + 1}`,
      index: i,
      type: 'dc_fast',
      ratedPowerKw: 120,
      row: 'north_dc',
      localPosition: [lu, 0, lv],
      worldPosition: parcelToWorld(
        CHARGING_PARCEL_CENTER[0] + lu,
        0,
        CHARGING_PARCEL_CENTER[2] + lv
      ),
      chargerWorldPosition: parcelToWorld(
        CHARGING_PARCEL_CENTER[0] + lu,
        0,
        CHARGING_PARCEL_CENTER[2] - 9.4
      ),
      bayRotationY: rotateYaw(0),
      protocol: 'OCPP 1.6J',
    });
  });

  // 南排 6 台 40 kW 交流慢充（车头朝 -v 面向中央通道，充电桩位于南侧 lv = +9.4）
  uSlots.forEach((lu, i) => {
    const lv = 6.2;
    piles.push({
      id: `AC-0${i + 1}`,
      index: i + 6,
      type: 'ac_slow',
      ratedPowerKw: 40,
      row: 'south_ac',
      localPosition: [lu, 0, lv],
      worldPosition: parcelToWorld(
        CHARGING_PARCEL_CENTER[0] + lu,
        0,
        CHARGING_PARCEL_CENTER[2] + lv
      ),
      chargerWorldPosition: parcelToWorld(
        CHARGING_PARCEL_CENTER[0] + lu,
        0,
        CHARGING_PARCEL_CENTER[2] + 9.4
      ),
      bayRotationY: rotateYaw(Math.PI),
      protocol: 'OCPP 1.6J',
    });
  });

  return piles;
})();

export const CHARGING_STATION_CONFIG = {
  id: 'charging' as const,
  name: '光储充一体化广场',
  protocol: 'OCPP 1.6J' as const,
  parcelCenter: CHARGING_PARCEL_CENTER,
  center: CHARGING_CENTER,
  yawRad: SITE_YAW_RAD,
  width: 18,
  depth: 24,
  totalPiles: 12,
  dcCount: 6,
  acCount: 6,
  ratedPowerKw: 960,
  canopyPvKwp: 90,
  /** 向后兼容局部通道坐标 V；新组件优先消费 aisleWorldStart / aisleWorldEnd */
  aisleCenterZ: CHARGING_PARCEL_CENTER[2],
  aisleWidth: 6,
  aisleWorldStart: parcelToWorld(CHARGING_PARCEL_CENTER[0] - 9, 0, CHARGING_PARCEL_CENTER[2]),
  aisleWorldEnd: parcelToWorld(44, 0, CHARGING_PARCEL_CENTER[2]),
  northCanopyCenter: parcelToWorld(
    CHARGING_PARCEL_CENTER[0],
    0,
    CHARGING_PARCEL_CENTER[2] - 6.8
  ),
  southCanopyCenter: parcelToWorld(
    CHARGING_PARCEL_CENTER[0],
    0,
    CHARGING_PARCEL_CENTER[2] + 6.8
  ),
  canopyWidth: 17.2,
  canopyDepth: 6.4,
  piles: CHARGING_PILES,
};

/** 全园总光伏装机（8 栋屋顶 3590 kWp + 车棚 90 kWp = 3680 kWp） */
export const TOTAL_PARK_PV_KWP = TOTAL_ROOFTOP_PV_KWP + CHARGING_STATION_CONFIG.canopyPvKwp;

/** 工商业分时电价与现货基准配置 */
export const PARK_TOU_CONFIG = {
  /** 低谷：23:00-07:00；平段：07:00-11:00, 13:00-17:00；高峰：11:00-13:00, 17:00-23:00 */
  pricesYuanPerKwh: {
    valley: 0.342,
    flat: 0.684,
    peak: 1.095,
  },
  /** 余电上网标杆参考电价 (元/kWh) */
  feedInTariffYuanPerKwh: 0.4207,
  /** 直流超快充服务费 (元/kWh) */
  dcChargingServiceFeeYuanPerKwh: 0.45,
  /** 交流慢充服务费 (元/kWh) */
  acChargingServiceFeeYuanPerKwh: 0.30,
  /** 绿电直供充电相对购电的度电增利 (元/kWh) */
  greenDirectChargingBonusYuanPerKwh: 0.16,
  /** 兼容旧字段：默认充电服务费均值 (元/kWh) */
  chargingServiceFeeYuanPerKwh: 0.45,
  /** 日前现货基础参考曲线 (元/MWh, 0..23时) */
  baseDayAheadMwh: [
    288, 274, 265, 258, 262, 276, 305, 428,
    475, 492, 515, 645, 620, 445, 430, 452,
    498, 675, 742, 785, 756, 695, 612, 318,
  ],
} as const;

export function getParkTouPeriod(hour: number): TouPeriod {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 23 || h < 7) return 'valley';
  if ((h >= 11 && h < 13) || (h >= 17 && h < 23)) return 'peak';
  return 'flat';
}

export function getParkRetailPrice(hour: number): number {
  const period = getParkTouPeriod(hour);
  return PARK_TOU_CONFIG.pricesYuanPerKwh[period];
}

/** 碳排放与节能折算常量 */
export const CARBON_CONFIG = {
  /** 电网综合排放因子 (kgCO2/kWh) */
  gridEmissionFactorKgPerKwh: 0.5366,
  /** 标煤折算系数 (t标煤 / MWh) */
  standardCoalTonPerMwh: 0.305,
  /** 单棵成年乔木年固碳量 (kgCO2 / 棵) */
  kgCo2PerTreeYear: 18.3,
  /** 园区年度绿电减碳目标 (tCO2) */
  annualCarbonTargetTon: 2450,
  /** 截至今日前的年内累计基础减碳 (tCO2) */
  ytdBaselineAchievedTon: 1968.4,
} as const;

/** 天气中文标签映射 */
export const WEATHER_LABELS: Record<WeatherCondition, string> = {
  sunny: '晴朗',
  partly_cloudy: '多云间晴',
  cloudy: '阴天',
  fog: '轻雾',
  light_rain: '小雨',
  heavy_rain: '中到大雨',
  thunderstorm: '雷阵雨',
  snow: '雨夹雪',
};

/** 3D 场景预设机位（等比外扩适配 28° 斜角圆弧大园区） */
export const CAMERA_PRESETS: Record<
  Exclude<CameraPreset, 'entity'>,
  { position: [number, number, number]; target: [number, number, number]; label: string }
> = {
  overview: {
    position: parcelToWorld(150, 116, 156),
    target: parcelToWorld(0, 4, 4),
    label: '园区全景',
  },
  storage: {
    position: parcelToWorld(60, 22, 12),
    target: parcelToWorld(30, 2.5, -11),
    label: '液冷储能',
  },
  charging: {
    position: parcelToWorld(64, 22, 46),
    target: parcelToWorld(31, 1.8, 22),
    label: '光储充广场',
  },
  entrance: {
    position: parcelToWorld(74, 22, 152),
    target: parcelToWorld(4, 4, 94),
    label: '南门户广场',
  },
};

/** V2 5 站自动巡航导览路线 */
export const TOUR_STATIONS: TourStationDef[] = [
  {
    id: 'tour_overview',
    index: 0,
    title: '① 斜角全景鸟瞰',
    subtitle: '28° 零碳智慧园区总览',
    narration: '28° 斜角圆弧零碳园区全景：8 栋厂房与办公楼呈阶梯排布，全园 3.68 MWp 光伏与光储充微网一体协同。',
    position: CAMERA_PRESETS.overview.position,
    target: CAMERA_PRESETS.overview.target,
    durationSeconds: 5.5,
    focusEntityId: null,
  },
  {
    id: 'tour_rooftop_pv',
    index: 1,
    title: '② 屋顶光伏与逆变器',
    subtitle: '1# 折线门户与 4# 智造厂房光伏阵列',
    narration: '屋顶 690Wp 单晶硅分块阵列汇入 23 台组串式逆变器（Modbus TCP/SunSpec），金黄光带直观呈现绿电外送路径。',
    position: parcelToWorld(34, 38, 66),
    target: parcelToWorld(-12, 14, 28),
    durationSeconds: 5.5,
    focusEntityId: 'b4',
  },
  {
    id: 'tour_storage',
    index: 2,
    title: '③ 园区液冷储能电站',
    subtitle: '1.5 MW / 3.0 MWh 6 舱液冷集群',
    narration: '园区液冷储能电站采用 6 台 500kWh 液冷舱并联（IEC 104），支持谷电满充、余光入储、峰段套利与毫秒级 VPP 削峰。',
    position: CAMERA_PRESETS.storage.position,
    target: CAMERA_PRESETS.storage.target,
    durationSeconds: 5.5,
    focusEntityId: 'storage',
  },
  {
    id: 'tour_charging',
    index: 3,
    title: '④ 光储充动态车流',
    subtitle: '12 桩交直流有序充电与 90 kWp 车棚',
    narration: '光储充一体化广场配置 6 台 120kW 直流快充与 6 台 40kW 交流慢充（OCPP 1.6J），支持余光优先与 VPP 有序降载。',
    position: CAMERA_PRESETS.charging.position,
    target: CAMERA_PRESETS.charging.target,
    durationSeconds: 5.5,
    focusEntityId: 'charging',
  },
  {
    id: 'tour_pcc_gateway',
    index: 4,
    title: '⑤ 独立 10kV PCC 并网点',
    subtitle: '2# 与 8# 间临路绿化带高压进线站',
    narration: '独立 10kV 市电入口迁至 2# 与 8# 间东南绿化带，实现 4000 kVA 主变防超需量红线守护与防逆流双向计量。',
    position: parcelToWorld(64, 24, -52),
    target: PCC_WORLD_POSITION,
    durationSeconds: 5.5,
    focusEntityId: null,
  },
];

/** 获取任意实体（建筑 / 储能 / 充电）适配 28° 斜角园区的平滑聚焦机位 */
export function getEntityCameraPose(entityId: string): {
  position: [number, number, number];
  target: [number, number, number];
} {
  if (entityId === 'storage') {
    return {
      position: CAMERA_PRESETS.storage.position,
      target: CAMERA_PRESETS.storage.target,
    };
  }
  if (entityId === 'charging') {
    return {
      position: CAMERA_PRESETS.charging.position,
      target: CAMERA_PRESETS.charging.target,
    };
  }
  const b = BUILDING_CONFIGS.find((item) => item.id === entityId);
  if (!b) {
    return {
      position: CAMERA_PRESETS.overview.position,
      target: CAMERA_PRESETS.overview.target,
    };
  }
  const [cu, , cv] = b.parcelCenter;
  const span = Math.max(b.width, b.depth);
  const dist = span * 0.82 + 18;
  return {
    position: parcelToWorld(cu + dist * 0.74, b.height + 18, cv + dist * 0.78),
    target: parcelToWorld(cu, b.height * 0.48, cv),
  };
}

/** 导出全园实体 2D OBB 列表（含 1# 两翼、PCC、液冷储能、光储充），供碰撞与净距校验直接消费 */
export function getSiteEntityObbs(): {
  buildingObbs: Array<{ entityId: string; obb: Obb2D }>;
  pccObb: Obb2D;
  storageObb: Obb2D;
  chargingObb: Obb2D;
} {
  const buildingObbs: Array<{ entityId: string; obb: Obb2D }> = [];

  for (const b of BUILDING_CONFIGS) {
    if (b.bentWings && b.bentWings.length > 0) {
      for (const wing of b.bentWings) {
        buildingObbs.push({
          entityId: b.id,
          obb: createWorldObbFromParcel(
            wing.parcelCenter[0],
            wing.parcelCenter[2],
            wing.width,
            wing.depth,
            wing.localYawRad,
            wing.id,
            wing.name
          ),
        });
      }
    } else {
      buildingObbs.push({
        entityId: b.id,
        obb: createWorldObbFromParcel(
          b.parcelCenter[0],
          b.parcelCenter[2],
          b.width,
          b.depth,
          0,
          b.id,
          `${b.code} ${b.name}`
        ),
      });
    }
  }

  const pccObb = createWorldObbFromParcel(
    PCC_STATION_CONFIG.parcelCenter[0],
    PCC_STATION_CONFIG.parcelCenter[2],
    PCC_STATION_CONFIG.width,
    PCC_STATION_CONFIG.depth,
    0,
    'pcc',
    PCC_STATION_CONFIG.name
  );

  const storageObb = createWorldObbFromParcel(
    STORAGE_STATION_CONFIG.parcelCenter[0],
    STORAGE_STATION_CONFIG.parcelCenter[2],
    STORAGE_STATION_CONFIG.width,
    STORAGE_STATION_CONFIG.depth,
    0,
    'storage',
    STORAGE_STATION_CONFIG.name
  );

  const chargingObb = createWorldObbFromParcel(
    CHARGING_STATION_CONFIG.parcelCenter[0],
    CHARGING_STATION_CONFIG.parcelCenter[2],
    CHARGING_STATION_CONFIG.width,
    CHARGING_STATION_CONFIG.depth,
    0,
    'charging',
    CHARGING_STATION_CONFIG.name
  );

  return { buildingObbs, pccObb, storageObb, chargingObb };
}
