import type {
  BuildingConfig,
  BuildingId,
  CameraPreset,
  ChargingPileConfig,
  StorageContainerConfig,
  TouPeriod,
  WeatherCondition,
} from '../types/vpp';

/** 园区地理与电网节点默认配置 */
export const PARK_LOCATION = {
  lat: 30.0,
  lon: 120.0,
  name: '零碳示范园区',
  parkName: '零碳智慧工业园区',
  nodeName: '园区110kV虚拟节点',
  timezone: 'Asia/Shanghai',
  utcOffsetHours: 8,
} as const;

/** 园区红线、市政主路与出入口精确空间坐标（单位：米） */
export const PARK_LAYOUT = {
  boundary: {
    minX: -34,
    maxX: 34,
    minZ: -78,
    maxZ: 78,
    width: 68,
    depth: 156,
  },
  roads: {
    southwest: { z: 88, width: 18, label: '园区大道（西南主路）' },
    southeast: { x: 44, width: 16, label: '兴园路（东南主路）' },
    northeast: { z: -88, width: 16, label: '科创北路（东北主路）' },
  },
  mainIntersection: [44, 0, 88] as [number, number, number],
  entrances: {
    southMain: [34, 0, 54] as [number, number, number],
    chargingSecondary: [34, 0, 6] as [number, number, number],
  },
  gridTiePoint: [27, 0, -23] as [number, number, number],
  transformerRatedKva: 4000,
} as const;

/** 8 栋园区建筑精确坐标、体量与光伏/负荷工程台账（屋顶装机合计 3590 kWp） */
export const BUILDING_CONFIGS: BuildingConfig[] = [
  {
    id: 'b1',
    code: '1#',
    name: '综合办公研发中心',
    category: 'office',
    shape: 'l_corner',
    center: [-6, 0, 60],
    width: 38,
    depth: 24,
    height: 14,
    floors: 4,
    pvCapacityKwp: 310,
    peakLoadKw: 260,
    baseLoadKw: 58,
    responseTier: 'hourly',
    maxUpRegKw: 75,
    maxDownRegKw: 40,
    accentColor: '#38bdf8',
    equipment: {
      panelCount: 534,
      panelWattPeak: 580,
      inverterCount: 3,
      inverterModel: 'SUN2000-110KTL-M2',
      healthScore: 98.4,
      lastInspection: '2026-12-18',
    },
  },
  {
    id: 'b2',
    code: '2#',
    name: '综合配套运维中心',
    category: 'service',
    shape: 'box',
    center: [20, 0, -36],
    width: 14,
    depth: 26,
    height: 10.5,
    floors: 3,
    pvCapacityKwp: 260,
    peakLoadKw: 140,
    baseLoadKw: 38,
    responseTier: 'hourly',
    maxUpRegKw: 42,
    maxDownRegKw: 25,
    accentColor: '#22d3ee',
    equipment: {
      panelCount: 448,
      panelWattPeak: 580,
      inverterCount: 3,
      inverterModel: 'SUN2000-100KTL-M2',
      healthScore: 97.9,
      lastInspection: '2026-12-20',
    },
  },
  {
    id: 'b3',
    code: '3#',
    name: '科创实验楼',
    category: 'lab',
    shape: 'box',
    center: [-14, 0, 42],
    width: 22,
    depth: 16,
    height: 14,
    floors: 4,
    pvCapacityKwp: 230,
    peakLoadKw: 210,
    baseLoadKw: 62,
    responseTier: 'hourly',
    maxUpRegKw: 55,
    maxDownRegKw: 32,
    accentColor: '#60a5fa',
    equipment: {
      panelCount: 396,
      panelWattPeak: 580,
      inverterCount: 2,
      inverterModel: 'SUN2000-115KTL-M2',
      healthScore: 98.1,
      lastInspection: '2026-12-15',
    },
  },
  {
    id: 'b4',
    code: '4#',
    name: '智能制造一厂房',
    category: 'factory',
    shape: 'box',
    center: [-10, 0, 16],
    width: 38,
    depth: 20,
    height: 15,
    floors: 2,
    pvCapacityKwp: 530,
    peakLoadKw: 460,
    baseLoadKw: 115,
    responseTier: 'day_ahead',
    maxUpRegKw: 120,
    maxDownRegKw: 70,
    accentColor: '#f59e0b',
    equipment: {
      panelCount: 914,
      panelWattPeak: 580,
      inverterCount: 5,
      inverterModel: 'SG110CX-CN',
      healthScore: 96.8,
      lastInspection: '2026-12-12',
    },
  },
  {
    id: 'b5',
    code: '5#',
    name: '智能制造二厂房',
    category: 'factory',
    shape: 'box',
    center: [-10, 0, -8],
    width: 38,
    depth: 20,
    height: 15,
    floors: 2,
    pvCapacityKwp: 530,
    peakLoadKw: 480,
    baseLoadKw: 120,
    responseTier: 'day_ahead',
    maxUpRegKw: 125,
    maxDownRegKw: 75,
    accentColor: '#fbbf24',
    equipment: {
      panelCount: 914,
      panelWattPeak: 580,
      inverterCount: 5,
      inverterModel: 'SG110CX-CN',
      healthScore: 97.2,
      lastInspection: '2026-12-14',
    },
  },
  {
    id: 'b6',
    code: '6#',
    name: '精密加工厂房',
    category: 'factory',
    shape: 'box',
    center: [-12, 0, -30],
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
    equipment: {
      panelCount: 690,
      panelWattPeak: 580,
      inverterCount: 4,
      inverterModel: 'SG110CX-CN',
      healthScore: 97.6,
      lastInspection: '2026-12-19',
    },
  },
  {
    id: 'b7',
    code: '7#',
    name: '装配物流厂房',
    category: 'factory',
    shape: 'box',
    center: [-10, 0, -52],
    width: 38,
    depth: 20,
    height: 15,
    floors: 2,
    pvCapacityKwp: 570,
    peakLoadKw: 420,
    baseLoadKw: 98,
    responseTier: 'day_ahead',
    maxUpRegKw: 110,
    maxDownRegKw: 65,
    accentColor: '#a78bfa',
    equipment: {
      panelCount: 982,
      panelWattPeak: 580,
      inverterCount: 5,
      inverterModel: 'SUN2000-115KTL-M2',
      healthScore: 96.5,
      lastInspection: '2026-12-10',
    },
  },
  {
    id: 'b8',
    code: '8#',
    name: '核心总装主厂房',
    category: 'factory',
    shape: 'box',
    center: [2, 0, -70],
    width: 54,
    depth: 20,
    height: 15.5,
    floors: 2,
    pvCapacityKwp: 760,
    peakLoadKw: 620,
    baseLoadKw: 155,
    responseTier: 'day_ahead',
    maxUpRegKw: 165,
    maxDownRegKw: 95,
    accentColor: '#fb923c',
    equipment: {
      panelCount: 1310,
      panelWattPeak: 580,
      inverterCount: 7,
      inverterModel: 'SUN2000-115KTL-M2',
      healthScore: 98.0,
      lastInspection: '2026-12-22',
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

/** 8 栋屋顶光伏装机合计：3590 kWp (3.59 MWp) */
export const TOTAL_ROOFTOP_PV_KWP = BUILDING_CONFIGS.reduce(
  (sum, b) => sum + b.pvCapacityKwp,
  0
);

/** 地上液冷储能站配置（1500 kW / 3000 kWh，6 台 250kW/500kWh 液冷舱） */
const STORAGE_CENTER: [number, number, number] = [20, 0, -14];

const STORAGE_CONTAINERS: StorageContainerConfig[] = (() => {
  const cols = [-4.6, 0, 4.6];
  const rows = [-3.0, 3.0];
  const list: StorageContainerConfig[] = [];
  let idx = 0;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < cols.length; c += 1) {
      const lx = cols[c];
      const lz = rows[r];
      list.push({
        id: `ESS-0${idx + 1}`,
        index: idx,
        localPosition: [lx, 0, lz],
        worldPosition: [STORAGE_CENTER[0] + lx, 0, STORAGE_CENTER[2] + lz],
        width: 3.6,
        depth: 2.4,
        height: 2.9,
        ratedPowerKw: 250,
        capacityKwh: 500,
      });
      idx += 1;
    }
  }
  return list;
})();

export const STORAGE_STATION_CONFIG = {
  id: 'storage' as const,
  name: '地上液冷储能站',
  center: STORAGE_CENTER,
  width: 16,
  depth: 14,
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
  },
};

/**
 * 光储充一体化广场配置（center [20, 0, 6], 18m × 24m）
 * 中央留出 z = 6 (localZ = -3..+3) 宽 6m 的双向通道，与东侧次入口 (34, 0, 6) 直线贯通：
 * - 北排 6 台直流快充 DC-01..DC-06 (120 kW)
 * - 南排 6 台交流慢充 AC-01..AC-06 (40 kW)
 */
const CHARGING_CENTER: [number, number, number] = [20, 0, 6];

const CHARGING_PILES: ChargingPileConfig[] = (() => {
  const xSlots = [-7.0, -4.2, -1.4, 1.4, 4.2, 7.0];
  const piles: ChargingPileConfig[] = [];

  // 北排 6 台 120 kW 直流快充（车头朝南 +Z 面向中央通道，充电桩位于北侧 localZ = -9.4）
  xSlots.forEach((lx, i) => {
    const lz = -6.2;
    piles.push({
      id: `DC-0${i + 1}`,
      index: i,
      type: 'dc_fast',
      ratedPowerKw: 120,
      row: 'north_dc',
      localPosition: [lx, 0, lz],
      worldPosition: [CHARGING_CENTER[0] + lx, 0, CHARGING_CENTER[2] + lz],
      chargerWorldPosition: [CHARGING_CENTER[0] + lx, 0, CHARGING_CENTER[2] - 9.4],
      bayRotationY: 0,
    });
  });

  // 南排 6 台 40 kW 交流慢充（车头朝北 -Z 面向中央通道，充电桩位于南侧 localZ = +9.4）
  xSlots.forEach((lx, i) => {
    const lz = 6.2;
    piles.push({
      id: `AC-0${i + 1}`,
      index: i + 6,
      type: 'ac_slow',
      ratedPowerKw: 40,
      row: 'south_ac',
      localPosition: [lx, 0, lz],
      worldPosition: [CHARGING_CENTER[0] + lx, 0, CHARGING_CENTER[2] + lz],
      chargerWorldPosition: [CHARGING_CENTER[0] + lx, 0, CHARGING_CENTER[2] + 9.4],
      bayRotationY: Math.PI,
    });
  });

  return piles;
})();

export const CHARGING_STATION_CONFIG = {
  id: 'charging' as const,
  name: '光储充一体化广场',
  center: CHARGING_CENTER,
  width: 18,
  depth: 24,
  totalPiles: 12,
  dcCount: 6,
  acCount: 6,
  ratedPowerKw: 960,
  canopyPvKwp: 90,
  /** 中央车道世界坐标 Z（与次入口 (34, 0, 6) 精准对齐） */
  aisleCenterZ: 6,
  aisleWidth: 6,
  northCanopyCenter: [CHARGING_CENTER[0], 0, CHARGING_CENTER[2] - 6.8] as [number, number, number],
  southCanopyCenter: [CHARGING_CENTER[0], 0, CHARGING_CENTER[2] + 6.8] as [number, number, number],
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
  /** 充电服务费均值 (元/kWh) */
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
  /** 截至今日前的年内累计基础减碳 (tCO2，使演示直观呈现年内进度) */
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

/** 3D 场景预设机位（位置与焦点坐标） */
export const CAMERA_PRESETS: Record<
  Exclude<CameraPreset, 'entity'>,
  { position: [number, number, number]; target: [number, number, number]; label: string }
> = {
  overview: {
    position: [78, 66, 98],
    target: [0, 4, -4],
    label: '园区全景',
  },
  storage: {
    position: [42, 18, 4],
    target: [20, 2, -14],
    label: '液冷储能站',
  },
  charging: {
    position: [46, 17, 24],
    target: [20, 1.5, 6],
    label: '光储充广场',
  },
  entrance: {
    position: [64, 16, 92],
    target: [22, 3, 52],
    label: '南主入口',
  },
};

/** 获取任意实体聚焦机位 */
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
  const [cx, , cz] = b.center;
  const dist = Math.max(b.width, b.depth) * 0.85 + 14;
  return {
    position: [cx + dist * 0.72, b.height + 16, cz + dist * 0.76],
    target: [cx, b.height * 0.42, cz],
  };
}
