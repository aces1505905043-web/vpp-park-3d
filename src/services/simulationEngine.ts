import {
  BUILDING_CONFIGS,
  CARBON_CONFIG,
  CHARGING_STATION_CONFIG,
  PARK_TOU_CONFIG,
  PARK_LAYOUT,
  PARK_LOCATION,
  STORAGE_STATION_CONFIG,
  getParkRetailPrice,
  getParkTouPeriod,
} from '../config/parkConfig';
import type {
  BuildingConfig,
  BuildingHourlyPoint,
  BuildingId,
  BuildingTelemetry,
  ChargingHourlyPoint,
  ChargingPileStatus,
  ChargingPileTelemetry,
  ChargingStationTelemetry,
  DemandResponseStage,
  DemandResponseState,
  EnergySourceMixKwh,
  ExternalBaySyncPayload,
  IParkDataProvider,
  ParkEventCategory,
  ParkEventItem,
  ParkEventLevel,
  ParkHourlyForecastPoint,
  ParkTelemetrySnapshot,
  PowerSourceMix,
  SimulationStepOptions,
  StorageContainerTelemetry,
  StorageMode,
  StorageStationTelemetry,
  WeatherCondition,
  WeatherState,
} from '../types/vpp';
import { generatePriceForecast } from './priceForecastEngine';
import {
  calculateSolarPosition,
  createDateAtParkHour,
  createFallbackWeatherState,
  estimateClearSkyRadiation,
  formatDecimalHour,
  getCurrentParkHour,
  resolveEffectiveWeather,
} from './weatherService';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

const STORAGE_MODE_LABELS: Record<StorageMode, string> = {
  valley_charge: '低谷网格充电',
  pv_surplus_charge: '余光优先入储',
  peak_discharge: '高峰削峰套利',
  vpp_dr_discharge: 'VPP 需求响应放电',
  standby: '热备用待机',
};

const DR_STAGE_LABELS: Record<DemandResponseStage, string> = {
  idle: '待命监测',
  invited: '收到电网邀约',
  declared: '容量已申报',
  cleared: '市场已出清',
  executing: '削峰执行中',
  settled: '收益已结算',
};

/** 24h 分业态标准负荷曲线 (0..1) */
const LOAD_PROFILES: Record<BuildingConfig['category'], number[]> = {
  office: [
    0.20, 0.19, 0.18, 0.18, 0.19, 0.22, 0.28, 0.44,
    0.70, 0.84, 0.88, 0.72, 0.48, 0.58, 0.86, 0.90,
    0.86, 0.76, 0.52, 0.36, 0.30, 0.26, 0.23, 0.21,
  ],
  service: [
    0.32, 0.30, 0.29, 0.28, 0.30, 0.36, 0.46, 0.60,
    0.70, 0.74, 0.72, 0.68, 0.62, 0.64, 0.70, 0.72,
    0.75, 0.82, 0.78, 0.64, 0.52, 0.44, 0.38, 0.34,
  ],
  lab: [
    0.28, 0.27, 0.26, 0.26, 0.27, 0.30, 0.36, 0.52,
    0.74, 0.86, 0.88, 0.74, 0.54, 0.64, 0.88, 0.90,
    0.86, 0.78, 0.60, 0.48, 0.40, 0.35, 0.31, 0.29,
  ],
  factory: [
    0.25, 0.24, 0.23, 0.23, 0.24, 0.28, 0.40, 0.64,
    0.82, 0.88, 0.84, 0.56, 0.38, 0.48, 0.84, 0.88,
    0.84, 0.78, 0.74, 0.70, 0.62, 0.48, 0.34, 0.28,
  ],
};

/** 24h 充电站活跃率参考曲线 (0..1) */
const CHARGING_ACTIVITY_PROFILE = [
  0.22, 0.18, 0.15, 0.14, 0.16, 0.20, 0.28, 0.46,
  0.68, 0.76, 0.72, 0.80, 0.86, 0.78, 0.72, 0.70,
  0.76, 0.88, 0.84, 0.70, 0.56, 0.44, 0.34, 0.26,
];

interface EvSeed {
  plate: string;
  model: string;
  color: string;
  batteryKwh: number;
}

const EV_POOL: EvSeed[] = [
  { plate: 'EV·D82916', model: '比亚迪汉 EV', color: '#e2e8f0', batteryKwh: 85 },
  { plate: 'EV·F10382', model: '小鹏 G6', color: '#38bdf8', batteryKwh: 87 },
  { plate: 'EV·D65921', model: '蔚来 ET5', color: '#6366f1', batteryKwh: 75 },
  { plate: 'EV·D39104', model: '特斯拉 Model Y', color: '#f8fafc', batteryKwh: 78 },
  { plate: 'EV·F77219', model: '问界 M7', color: '#475569', batteryKwh: 68 },
  { plate: 'EV·D54820', model: '广汽埃安 Y', color: '#22d3ee', batteryKwh: 64 },
  { plate: 'EV·D91245', model: '极氪 001', color: '#f59e0b', batteryKwh: 95 },
  { plate: 'EV·F20468', model: '五菱缤果', color: '#34d399', batteryKwh: 38 },
  { plate: 'EV·D61833', model: '理想 L7', color: '#94a3b8', batteryKwh: 52 },
  { plate: 'EV·D48291', model: '比亚迪海豹', color: '#0ea5e9', batteryKwh: 82 },
  { plate: 'EV·F88310', model: '深蓝 SL03', color: '#f43f5e', batteryKwh: 66 },
  { plate: 'EV·D11907', model: '吉利银河 E5', color: '#a855f7', batteryKwh: 60 },
];

interface InternalBayState {
  status: ChargingPileStatus;
  vehiclePlate: string | null;
  vehicleColor: string | null;
  vehicleModel: string | null;
  batteryKwh: number;
  vehicleSoc: number | null;
  targetSoc: number | null;
  sessionKwh: number;
  idleHoldSeconds: number;
  externalManaged: boolean;
}

interface CumulativeBuildingState {
  todayPvKwh: number;
  todayLoadKwh: number;
  source: EnergySourceMixKwh;
}

function emptySourceKwh(): EnergySourceMixKwh {
  return {
    pvDirectKwh: 0,
    storageGreenKwh: 0,
    storageGridKwh: 0,
    gridImportKwh: 0,
    totalKwh: 0,
  };
}

function buildSourceMix(
  pvDirectKw: number,
  storageGreenKw: number,
  storageGridKw: number,
  gridImportKw: number
): PowerSourceMix {
  const total = pvDirectKw + storageGreenKw + storageGridKw + gridImportKw;
  if (total <= 0.001) {
    return {
      pvDirectKw: 0,
      storageGreenKw: 0,
      storageGridKw: 0,
      gridImportKw: 0,
      pvRatio: 0,
      storageRatio: 0,
      gridRatio: 0,
      greenRatio: 0,
      dominantSource: 'grid',
    };
  }

  const pvRatio = clamp(pvDirectKw / total, 0, 1);
  const storageRatio = clamp((storageGreenKw + storageGridKw) / total, 0, 1);
  const gridRatio = clamp(1 - pvRatio - storageRatio, 0, 1);
  const greenRatio = clamp((pvDirectKw + storageGreenKw) / total, 0, 1);

  let dominantSource: 'pv' | 'storage' | 'grid' = 'grid';
  if (pvRatio >= storageRatio && pvRatio >= gridRatio) {
    dominantSource = 'pv';
  } else if (storageRatio >= pvRatio && storageRatio >= gridRatio) {
    dominantSource = 'storage';
  }

  return {
    pvDirectKw: round2(pvDirectKw),
    storageGreenKw: round2(storageGreenKw),
    storageGridKw: round2(storageGridKw),
    gridImportKw: round2(gridImportKw),
    pvRatio: round3(pvRatio),
    storageRatio: round3(storageRatio),
    gridRatio: round3(gridRatio),
    greenRatio: round3(greenRatio),
    dominantSource,
  };
}

function interpolateCurve(curve: number[], hour: number): number {
  const norm = ((hour % 24) + 24) % 24;
  const h0 = Math.floor(norm);
  const h1 = (h0 + 1) % 24;
  const frac = norm - h0;
  return curve[h0] + (curve[h1] - curve[h0]) * frac;
}

/** 计算光伏直流-交流出力（含 -0.35%/℃ 温度折减与系统效率） */
function computePvOutputKw(
  capacityKwp: number,
  irradianceWPerM2: number,
  ambientTempC: number,
  healthScore: number
): number {
  if (irradianceWPerM2 <= 2) return 0;
  const cellTempC = ambientTempC + (irradianceWPerM2 / 800) * 24;
  const tempFactor = clamp(1 - 0.0035 * (cellTempC - 25), 0.72, 1.08);
  const systemPr = 0.875 * clamp(healthScore / 100, 0.9, 1.0);
  const kw = capacityKwp * (irradianceWPerM2 / 1000) * tempFactor * systemPr;
  return round2(clamp(kw, 0, capacityKwp * 1.02));
}

function createInitialDrState(): DemandResponseState {
  const labels = [
    '18:00', '18:15', '18:30', '18:45',
    '19:00', '19:15', '19:30', '19:45',
    '20:00', '20:15', '20:30', '20:45',
  ];
  const baseline = [2320, 2380, 2450, 2510, 2560, 2590, 2540, 2480, 2410, 2340, 2260, 2180];
  return {
    stage: 'idle',
    stageLabel: DR_STAGE_LABELS.idle,
    eventId: 'DR-VPP-2026-0816',
    eventTitle: '电网晚高峰精准削峰需求响应',
    windowLabel: '18:00 - 20:00（2小时削峰窗口）',
    targetReductionKw: 680,
    subsidyPriceYuanPerKwh: 2.8,
    declaredKw: 0,
    clearedKw: 0,
    actualReductionKw: 0,
    achievementPct: 0,
    estimatedRevenueYuan: 0,
    executionProgressPct: 0,
    timeLabels: labels,
    baselineSeries: baseline,
    actualSeries: [...baseline],
    breakdown: {
      storageKw: 0,
      chargingKw: 0,
      buildingsKw: 0,
    },
  };
}

/**
 * 零碳智慧园区 VPP 核心仿真引擎
 * - 严格遵守 OpenEMS 功率守恒
 * - 逐栋楼与充电站精细化三源溯源（光伏直供 / 储能绿电 / 储能市电 / 市电购电）
 * - 支持 DR 五步闭环与 12 桩实时充放电驱动
 */
export class ParkSimulationEngine implements IParkDataProvider {
  readonly name = 'ParkVppSimulationEngine';

  private baseWeather: WeatherState;
  private weatherOverride: WeatherCondition | null = null;
  private simulatedHour: number;
  private tickPhase = 0;

  // 储能状态
  private storageSocPct = 62;
  private storageGreenRatio = 0.58;
  private lastStorageMode: StorageMode = 'standby';

  // 今日累计账本
  private buildingCum: Record<BuildingId, CumulativeBuildingState>;
  private chargingCumSource: EnergySourceMixKwh = emptySourceKwh();
  private chargingTodayKwh = 0;
  private storagePvSurplusChargeKwh = 0;
  private storageGridValleyChargeKwh = 0;
  private storageTotalDischargeKwh = 0;
  private storageTouStats = {
    valleyChargeKwh: 0,
    flatChargeKwh: 0,
    peakDischargeKwh: 0,
    flatDischargeKwh: 0,
    drDischargeKwh: 0,
  };
  private storageChargeCostYuan = 0;
  private storageDischargeRevenueYuan = 0;
  private todayGridImportKwh = 0;
  private todayGridExportKwh = 0;
  private settledDrRevenueYuan = 0;

  // 12 桩状态机
  private bays: InternalBayState[] = [];
  private evSeedCursor = 0;

  // DR 与事件流
  private dr: DemandResponseState = createInitialDrState();
  private events: ParkEventItem[] = [];
  private eventCounter = 1;

  // 缓存的最新快照
  private snapshot: ParkTelemetrySnapshot;

  constructor(initialHour: number = getCurrentParkHour()) {
    this.baseWeather = createFallbackWeatherState(initialHour);
    this.simulatedHour = ((initialHour % 24) + 24) % 24;
    this.buildingCum = this.createEmptyBuildingCum();
    this.initBays(this.simulatedHour);
    this.seedInitialEvents();
    this.rebuildIntradayBaseline(this.simulatedHour);
    this.snapshot = this.computeSnapshot(0);
  }

  private createEmptyBuildingCum(): Record<BuildingId, CumulativeBuildingState> {
    const map = {} as Record<BuildingId, CumulativeBuildingState>;
    for (const b of BUILDING_CONFIGS) {
      map[b.id] = {
        todayPvKwh: 0,
        todayLoadKwh: 0,
        source: emptySourceKwh(),
      };
    }
    return map;
  }

  private initBays(hour: number): void {
    const activity = interpolateCurve(CHARGING_ACTIVITY_PROFILE, hour);
    const activeTarget = Math.max(3, Math.round(activity * 9));
    this.bays = CHARGING_STATION_CONFIG.piles.map((pile, idx) => {
      const isOccupied = idx < activeTarget;
      if (!isOccupied) {
        return {
          status: idx === 11 ? 'reserved' : 'idle',
          vehiclePlate: null,
          vehicleColor: null,
          vehicleModel: null,
          batteryKwh: 75,
          vehicleSoc: null,
          targetSoc: null,
          sessionKwh: 0,
          idleHoldSeconds: 45 + idx * 12,
          externalManaged: false,
        };
      }

      const ev = EV_POOL[idx % EV_POOL.length];
      this.evSeedCursor = Math.max(this.evSeedCursor, idx + 1);
      const soc = Math.round(28 + ((idx * 17 + Math.floor(hour * 5)) % 48));
      const target = pile.type === 'dc_fast' ? 85 : 92;
      return {
        status: 'charging',
        vehiclePlate: ev.plate,
        vehicleColor: ev.color,
        vehicleModel: ev.model,
        batteryKwh: ev.batteryKwh,
        vehicleSoc: soc,
        targetSoc: target,
        sessionKwh: round1(((soc - 20) / 100) * ev.batteryKwh),
        idleHoldSeconds: 0,
        externalManaged: false,
      };
    });
  }

  private seedInitialEvents(): void {
    this.events = [];
    this.pushEvent('info', 'weather', '园区110kV虚拟节点气象与太阳轨迹引擎初始化完成');
    this.pushEvent(
      'success',
      'storage',
      '地上液冷储能站完成低谷满充策略，6台液冷舱均温 28.4℃，SOC 就绪',
      'storage'
    );
    this.pushEvent(
      'info',
      'pv',
      '8栋屋顶3.59MWp光伏与车棚90kWp并网逆变器在线率 100%',
      'b8'
    );
    this.pushEvent(
      'info',
      'charging',
      '光储充一体化广场12台交直流桩纳入分钟级 VPP 柔性聚合池',
      'charging'
    );
    this.pushEvent(
      'success',
      'market',
      '售电侧24h电价曲线及P10/P90置信区间预测已更新'
    );
  }

  private pushEvent(
    level: ParkEventLevel,
    category: ParkEventCategory,
    message: string,
    targetEntityId?: ParkEventItem['targetEntityId']
  ): void {
    const item: ParkEventItem = {
      id: `evt-${this.eventCounter++}`,
      time: formatDecimalHour(this.simulatedHour),
      level,
      category,
      message,
      targetEntityId,
    };
    this.events = [item, ...this.events].slice(0, 40);
  }

  /**
   * 沿 00:00 -> targetHour 逐小时积分重建今日累计发电/用电/储能套利与碳排账本，
   * 保证任意时刻进入或拖动时间滑块时今日累计值严格符合当日物理积分。
   */
  private rebuildIntradayBaseline(targetHour: number): void {
    this.buildingCum = this.createEmptyBuildingCum();
    this.chargingCumSource = emptySourceKwh();
    this.chargingTodayKwh = 0;
    this.storagePvSurplusChargeKwh = 0;
    this.storageGridValleyChargeKwh = 0;
    this.storageTotalDischargeKwh = 0;
    this.storageTouStats = {
      valleyChargeKwh: 0,
      flatChargeKwh: 0,
      peakDischargeKwh: 0,
      flatDischargeKwh: 0,
      drDischargeKwh: 0,
    };
    this.storageChargeCostYuan = 0;
    this.storageDischargeRevenueYuan = 0;
    this.todayGridImportKwh = 0;
    this.todayGridExportKwh = 0;

    // 凌晨 00:00 初始 SOC 约 36%（含昨夜余留 45% 绿电成色）
    let socPct = 36;
    let greenRatio = 0.45;
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const rated = STORAGE_STATION_CONFIG.ratedPowerKw;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);

    const steps = Math.max(0, Math.floor(targetHour * 2)); // 每 0.5 小时积分一步
    const dtHours = 0.5;

    for (let s = 0; s < steps; s += 1) {
      const h = s * dtHours + 0.25;
      const effWeather = resolveEffectiveWeather(this.baseWeather, this.weatherOverride, h);
      const rad = effWeather.shortwaveRadiation;
      const temp = effWeather.temperature;
      const tou = getParkTouPeriod(h);
      const retailPrice = getParkRetailPrice(h);

      const bPvs: number[] = [];
      const bLoads: number[] = [];
      let totalBPv = 0;
      let totalBLoad = 0;

      for (const b of BUILDING_CONFIGS) {
        const pv = computePvOutputKw(b.pvCapacityKwp, rad, temp, b.equipment.healthScore);
        const load = this.computeBuildingBaseLoadKw(b, h, temp);
        bPvs.push(pv);
        bLoads.push(load);
        totalBPv += pv;
        totalBLoad += load;
      }

      const canopyPv = computePvOutputKw(CHARGING_STATION_CONFIG.canopyPvKwp, rad, temp, 98.5);
      const chgActivity = interpolateCurve(CHARGING_ACTIVITY_PROFILE, h);
      const chgLoad = round2(28 + chgActivity * 340);

      const totalPv = totalBPv + canopyPv;
      const totalLoad = totalBLoad + chgLoad;
      const netBefore = totalLoad - totalPv;

      // 储能日内两充两放策略：
      // 1) 余光优先入储；2) 低谷(23-07)满充至88%；3) 午后平段(13-16)补充备战晚峰；
      // 4) 午峰(11-13)适度削峰保底45%，晚峰(17-23)深度削峰套利至16%
      let storagePower = 0; // >0 charge, <0 discharge
      const isMiddayPeak = h >= 11 && h < 13;
      const isAfternoonTopup = h >= 13 && h < 16.5;
      if (netBefore < -10 && socPct < STORAGE_STATION_CONFIG.maxSocPct) {
        const maxRoomKw = (((STORAGE_STATION_CONFIG.maxSocPct - socPct) / 100) * cap) / (dtHours * rte);
        storagePower = Math.min(-netBefore, rated, maxRoomKw);
      } else if (tou === 'valley' && socPct < 88) {
        const maxRoomKw = (((88 - socPct) / 100) * cap) / (dtHours * rte);
        storagePower = Math.min(460, rated, maxRoomKw);
      } else if (isAfternoonTopup && socPct < 82) {
        const maxRoomKw = (((82 - socPct) / 100) * cap) / (dtHours * rte);
        storagePower = Math.min(420, rated, maxRoomKw);
      } else if (tou === 'peak' && netBefore > 20) {
        const floorSoc = isMiddayPeak ? 45 : 16;
        if (socPct > floorSoc) {
          const maxAvailKw = ((((socPct - floorSoc) / 100) * cap) * rte) / dtHours;
          const peakCap = isMiddayPeak ? 480 : 620;
          storagePower = -Math.min(netBefore, peakCap, maxAvailKw);
        }
      }

      const storageChargeKw = Math.max(0, storagePower);
      const storageDischargeKw = Math.max(0, -storagePower);

      // 三源分配（与实时步进严格同口径）
      const alloc = this.allocatePowerSources(
        bPvs,
        bLoads,
        canopyPv,
        chgLoad,
        storageChargeKw,
        storageDischargeKw,
        greenRatio
      );

      // 更新储能 SOC 与绿电成色
      if (storageChargeKw > 0) {
        const oldEnergy = (socPct / 100) * cap;
        const oldGreen = oldEnergy * greenRatio;
        const addedEnergy = storageChargeKw * dtHours * rte;
        const addedPvEnergy = alloc.storageChargeFromPvKw * dtHours * rte;
        const newEnergy = Math.min(cap * (STORAGE_STATION_CONFIG.maxSocPct / 100), oldEnergy + addedEnergy);
        socPct = (newEnergy / cap) * 100;
        greenRatio = newEnergy > 1 ? clamp((oldGreen + addedPvEnergy) / newEnergy, 0, 1) : greenRatio;

        const pvKwh = alloc.storageChargeFromPvKw * dtHours;
        const gridKwh = alloc.storageChargeFromGridKw * dtHours;
        this.storagePvSurplusChargeKwh += pvKwh;
        this.storageGridValleyChargeKwh += gridKwh;
        if (tou === 'valley') this.storageTouStats.valleyChargeKwh += gridKwh + pvKwh;
        else this.storageTouStats.flatChargeKwh += gridKwh + pvKwh;
        this.storageChargeCostYuan += gridKwh * retailPrice;
      } else if (storageDischargeKw > 0) {
        const drawnEnergy = (storageDischargeKw * dtHours) / rte;
        socPct = Math.max(STORAGE_STATION_CONFIG.minSocPct, socPct - (drawnEnergy / cap) * 100);
        const disKwh = storageDischargeKw * dtHours;
        this.storageTotalDischargeKwh += disKwh;
        if (tou === 'peak') this.storageTouStats.peakDischargeKwh += disKwh;
        else this.storageTouStats.flatDischargeKwh += disKwh;
        this.storageDischargeRevenueYuan += disKwh * retailPrice;
      }

      // 累加建筑与充电站电量
      BUILDING_CONFIGS.forEach((b, idx) => {
        const cum = this.buildingCum[b.id];
        const m = alloc.buildingMixes[idx];
        cum.todayPvKwh += bPvs[idx] * dtHours;
        cum.todayLoadKwh += bLoads[idx] * dtHours;
        cum.source.pvDirectKwh += m.pvDirectKw * dtHours;
        cum.source.storageGreenKwh += m.storageGreenKw * dtHours;
        cum.source.storageGridKwh += m.storageGridKw * dtHours;
        cum.source.gridImportKwh += m.gridImportKw * dtHours;
        cum.source.totalKwh += bLoads[idx] * dtHours;
      });

      this.chargingTodayKwh += chgLoad * dtHours;
      this.chargingCumSource.pvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;
      this.chargingCumSource.storageGreenKwh += alloc.chargingMix.storageGreenKw * dtHours;
      this.chargingCumSource.storageGridKwh += alloc.chargingMix.storageGridKw * dtHours;
      this.chargingCumSource.gridImportKwh += alloc.chargingMix.gridImportKw * dtHours;
      this.chargingCumSource.totalKwh += chgLoad * dtHours;

      this.todayGridImportKwh += alloc.gridImportKw * dtHours;
      this.todayGridExportKwh += alloc.gridExportKw * dtHours;
    }

    this.storageSocPct = round2(clamp(socPct, STORAGE_STATION_CONFIG.minSocPct, STORAGE_STATION_CONFIG.maxSocPct));
    this.storageGreenRatio = round3(greenRatio);
  }

  private computeBuildingBaseLoadKw(
    b: BuildingConfig,
    hour: number,
    ambientTempC: number,
    jitterFactor: number = 0
  ): number {
    const profile = LOAD_PROFILES[b.category];
    const ratio = interpolateCurve(profile, hour);
    const hvacBoost =
      ambientTempC > 26
        ? 1 + clamp((ambientTempC - 26) * 0.022, 0, 0.22)
        : ambientTempC < 10
          ? 1 + clamp((10 - ambientTempC) * 0.018, 0, 0.16)
          : 1;
    const raw = b.baseLoadKw + (b.peakLoadKw - b.baseLoadKw) * ratio * hvacBoost;
    return round2(Math.max(b.baseLoadKw * 0.75, raw * (1 + jitterFactor)));
  }

  /**
   * 严格功率守恒电源溯源分配器：
   * 1) 屋顶光伏优先供给本栋建筑，车棚光伏优先供给充电站；余光形成园内共享绿电池补给其他负荷
   * 2) 仍余光伏优先存入地上储能，再余则并网上网
   * 3) 负荷缺口优先由储能放电按比例补足（按电池内部绿电成色拆分为储能绿电/储能市电），不足由市电补足
   */
  private allocatePowerSources(
    buildingPvKw: number[],
    buildingLoadKw: number[],
    canopyPvKw: number,
    chargingLoadKw: number,
    storageChargeKw: number,
    storageDischargeKw: number,
    storageGreenRatio: number
  ): {
    buildingMixes: PowerSourceMix[];
    chargingMix: PowerSourceMix;
    storageChargeFromPvKw: number;
    storageChargeFromGridKw: number;
    gridImportKw: number;
    gridExportKw: number;
  } {
    const n = buildingLoadKw.length;
    const bPvDirect = new Array<number>(n).fill(0);
    const bDeficit = new Array<number>(n).fill(0);
    let sharedPvPool = 0;

    for (let i = 0; i < n; i += 1) {
      const ownUsed = Math.min(buildingLoadKw[i], buildingPvKw[i]);
      bPvDirect[i] = ownUsed;
      bDeficit[i] = buildingLoadKw[i] - ownUsed;
      sharedPvPool += Math.max(0, buildingPvKw[i] - ownUsed);
    }

    const canopyUsed = Math.min(chargingLoadKw, canopyPvKw);
    let chgPvDirect = canopyUsed;
    let chgDeficit = chargingLoadKw - canopyUsed;
    sharedPvPool += Math.max(0, canopyPvKw - canopyUsed);

    // 园内余光跨建筑共享池分配
    const totalDeficitBeforePool = bDeficit.reduce((s, d) => s + d, 0) + chgDeficit;
    let pvSurplusAfterLoads = 0;

    if (sharedPvPool > 0 && totalDeficitBeforePool > 0) {
      const poolUsed = Math.min(sharedPvPool, totalDeficitBeforePool);
      const shareRatio = poolUsed / totalDeficitBeforePool;
      for (let i = 0; i < n; i += 1) {
        const extra = bDeficit[i] * shareRatio;
        bPvDirect[i] += extra;
        bDeficit[i] -= extra;
      }
      const chgExtra = chgDeficit * shareRatio;
      chgPvDirect += chgExtra;
      chgDeficit -= chgExtra;
      pvSurplusAfterLoads = sharedPvPool - poolUsed;
    } else {
      pvSurplusAfterLoads = sharedPvPool;
    }

    // 储能充电来源拆分：余光优先入储，不足部分由电网低谷补充
    const storageChargeFromPvKw = Math.min(storageChargeKw, pvSurplusAfterLoads);
    const storageChargeFromGridKw = Math.max(0, storageChargeKw - storageChargeFromPvKw);
    let gridExportKw = Math.max(0, pvSurplusAfterLoads - storageChargeFromPvKw);

    // 储能放电分配至各负荷缺口
    const totalDeficitAfterPv = bDeficit.reduce((s, d) => s + d, 0) + chgDeficit;
    const storageToLoadsKw = Math.min(storageDischargeKw, totalDeficitAfterPv);
    if (storageDischargeKw > totalDeficitAfterPv) {
      gridExportKw += storageDischargeKw - totalDeficitAfterPv;
    }

    const storageShareRatio =
      totalDeficitAfterPv > 0.0001 ? storageToLoadsKw / totalDeficitAfterPv : 0;

    let totalLoadGridImport = 0;
    const buildingMixes: PowerSourceMix[] = [];

    for (let i = 0; i < n; i += 1) {
      const fromStorage = bDeficit[i] * storageShareRatio;
      const fromStorageGreen = fromStorage * storageGreenRatio;
      const fromStorageGrid = fromStorage * (1 - storageGreenRatio);
      const fromGrid = Math.max(0, bDeficit[i] - fromStorage);
      totalLoadGridImport += fromGrid;
      buildingMixes.push(buildSourceMix(bPvDirect[i], fromStorageGreen, fromStorageGrid, fromGrid));
    }

    const chgFromStorage = chgDeficit * storageShareRatio;
    const chgFromStorageGreen = chgFromStorage * storageGreenRatio;
    const chgFromStorageGrid = chgFromStorage * (1 - storageGreenRatio);
    const chgFromGrid = Math.max(0, chgDeficit - chgFromStorage);
    totalLoadGridImport += chgFromGrid;

    const chargingMix = buildSourceMix(
      chgPvDirect,
      chgFromStorageGreen,
      chgFromStorageGrid,
      chgFromGrid
    );

    const gridImportKw = totalLoadGridImport + storageChargeFromGridKw;

    return {
      buildingMixes,
      chargingMix,
      storageChargeFromPvKw,
      storageChargeFromGridKw,
      gridImportKw,
      gridExportKw,
    };
  }

  private stepChargingBays(
    dtHours: number,
    isDrExecuting: boolean,
    hour: number
  ): ChargingPileTelemetry[] {
    const activity = interpolateCurve(CHARGING_ACTIVITY_PROFILE, hour);
    const desiredActiveCount = Math.max(2, Math.round(activity * 9));
    let currentlyOccupied = this.bays.filter(
      (b) => b.status === 'charging' || b.status === 'vpp_throttled' || b.status === 'occupied_idle'
    ).length;

    const results: ChargingPileTelemetry[] = [];

    for (let i = 0; i < CHARGING_STATION_CONFIG.piles.length; i += 1) {
      const cfg = CHARGING_STATION_CONFIG.piles[i];
      const bay = this.bays[i];

      // 非外部 3D 接管时，内部自动推进车辆进出与 SOC 充电
      if (!bay.externalManaged && dtHours > 0) {
        if (bay.status === 'charging' || bay.status === 'vpp_throttled') {
          if (isDrExecuting && cfg.type === 'dc_fast') {
            bay.status = 'vpp_throttled';
          } else if (!isDrExecuting && bay.status === 'vpp_throttled') {
            bay.status = 'charging';
          }
        } else if (bay.status === 'occupied_idle') {
          bay.idleHoldSeconds -= dtHours * 3600;
          if (bay.idleHoldSeconds <= 0) {
            bay.status = 'idle';
            bay.vehiclePlate = null;
            bay.vehicleColor = null;
            bay.vehicleModel = null;
            bay.vehicleSoc = null;
            bay.targetSoc = null;
            bay.sessionKwh = 0;
            bay.idleHoldSeconds = 180 + (i % 4) * 90;
            currentlyOccupied -= 1;
          }
        } else if (bay.status === 'idle') {
          bay.idleHoldSeconds -= dtHours * 3600;
          if (bay.idleHoldSeconds <= 0 && currentlyOccupied < desiredActiveCount) {
            const ev = EV_POOL[this.evSeedCursor % EV_POOL.length];
            this.evSeedCursor += 1;
            bay.status = isDrExecuting && cfg.type === 'dc_fast' ? 'vpp_throttled' : 'charging';
            bay.vehiclePlate = ev.plate;
            bay.vehicleColor = ev.color;
            bay.vehicleModel = ev.model;
            bay.batteryKwh = ev.batteryKwh;
            bay.vehicleSoc = 22 + ((this.evSeedCursor * 13) % 36);
            bay.targetSoc = cfg.type === 'dc_fast' ? 85 : 92;
            bay.sessionKwh = 0;
            currentlyOccupied += 1;
          }
        }
      } else if (bay.externalManaged && (bay.status === 'charging' || bay.status === 'vpp_throttled')) {
        bay.status = isDrExecuting && cfg.type === 'dc_fast' ? 'vpp_throttled' : 'charging';
      }

      // 计算单桩实时充电功率（含高 SOC 恒压降流曲线）
      let powerKw = 0;
      let remainingMinutes = 0;

      if (
        (bay.status === 'charging' || bay.status === 'vpp_throttled') &&
        bay.vehicleSoc !== null &&
        bay.targetSoc !== null
      ) {
        const taperFactor = bay.vehicleSoc > 78 ? clamp(1 - (bay.vehicleSoc - 78) * 0.032, 0.35, 1) : 1;
        const baseUtilization = cfg.type === 'dc_fast' ? 0.68 : 0.72;
        const throttleFactor = bay.status === 'vpp_throttled' ? 0.48 : 1.0;
        powerKw = round2(cfg.ratedPowerKw * baseUtilization * taperFactor * throttleFactor);

        if (dtHours > 0) {
          const addedKwh = powerKw * dtHours * 0.94;
          bay.sessionKwh = round2(bay.sessionKwh + addedKwh);
          bay.vehicleSoc = round1(Math.min(100, bay.vehicleSoc + (addedKwh / bay.batteryKwh) * 100));
          if (bay.vehicleSoc >= bay.targetSoc && !bay.externalManaged) {
            bay.status = 'occupied_idle';
            bay.idleHoldSeconds = 240;
            powerKw = 0;
          }
        }

        if (powerKw > 0.5 && bay.vehicleSoc < bay.targetSoc) {
          const remainKwh = ((bay.targetSoc - bay.vehicleSoc) / 100) * bay.batteryKwh;
          remainingMinutes = Math.max(1, Math.round((remainKwh / powerKw) * 60));
        }
      }

      results.push({
        id: cfg.id,
        index: cfg.index,
        type: cfg.type,
        ratedPowerKw: cfg.ratedPowerKw,
        status: bay.status,
        powerKw,
        vehiclePlate: bay.vehiclePlate,
        vehicleColor: bay.vehicleColor,
        vehicleModel: bay.vehicleModel,
        vehicleSoc: bay.vehicleSoc,
        targetSoc: bay.targetSoc,
        sessionKwh: round1(bay.sessionKwh),
        remainingMinutes,
        worldPosition: cfg.worldPosition,
        bayRotationY: cfg.bayRotationY,
      });
    }

    return results;
  }

  private computeSnapshot(dtHours: number): ParkTelemetrySnapshot {
    const effWeather = resolveEffectiveWeather(
      this.baseWeather,
      this.weatherOverride,
      this.simulatedHour
    );
    const solarDate = createDateAtParkHour(this.simulatedHour);
    const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);

    // 夜间强制短波辐射归零，防止任何残余光伏出力
    const effectiveRad = solar.altitudeRad <= 0 ? 0 : effWeather.shortwaveRadiation;
    const ambientTemp = effWeather.temperature;
    const touPeriod = getParkTouPeriod(this.simulatedHour);
    const retailPrice = getParkRetailPrice(this.simulatedHour);
    const isDrExecuting = this.dr.stage === 'executing';

    // 1. 计算 8 栋建筑实时光伏与负荷（含 DR 削峰）
    const bPvList: number[] = [];
    const bLoadList: number[] = [];
    const bCurtailedList: number[] = [];

    const totalMaxBuildingUpReg = BUILDING_CONFIGS.reduce((s, b) => s + b.maxUpRegKw, 0);
    const drBuildingsTarget = isDrExecuting ? this.dr.breakdown.buildingsKw : 0;

    BUILDING_CONFIGS.forEach((b, idx) => {
      const microJitter = Math.sin(this.tickPhase * 0.45 + idx * 1.37) * 0.015;
      const pv = computePvOutputKw(b.pvCapacityKwp, effectiveRad, ambientTemp, b.equipment.healthScore);
      const rawLoad = this.computeBuildingBaseLoadKw(b, this.simulatedHour, ambientTemp, microJitter);
      const curtailed =
        isDrExecuting && totalMaxBuildingUpReg > 0
          ? round2(
              Math.min(
                rawLoad * 0.28,
                (drBuildingsTarget * b.maxUpRegKw) / totalMaxBuildingUpReg
              )
            )
          : 0;
      const actualLoad = round2(Math.max(b.baseLoadKw * 0.65, rawLoad - curtailed));

      bPvList.push(pv);
      bLoadList.push(actualLoad);
      bCurtailedList.push(curtailed);
    });

    // 2. 光储充车棚光伏 + 12 桩实时负荷
    const canopyPvKw = computePvOutputKw(
      CHARGING_STATION_CONFIG.canopyPvKwp,
      effectiveRad,
      ambientTemp,
      98.5
    );
    const piles = this.stepChargingBays(dtHours, isDrExecuting, this.simulatedHour);
    const totalChargingKw = round2(piles.reduce((sum, p) => sum + p.powerKw, 0));

    const buildingPvKw = round2(bPvList.reduce((s, v) => s + v, 0));
    const totalPvKw = round2(buildingPvKw + canopyPvKw);
    const totalBuildingLoadKw = round2(bLoadList.reduce((s, v) => s + v, 0));
    const totalLoadKw = round2(totalBuildingLoadKw + totalChargingKw);

    // 3. 地上液冷储能站实时调度决策
    const netBeforeStorageKw = totalLoadKw - totalPvKw;
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const rated = STORAGE_STATION_CONFIG.ratedPowerKw;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);

    let storageMode: StorageMode = 'standby';
    let storagePowerKw = 0; // 正=充电，负=放电

    const canDischarge = this.storageSocPct > STORAGE_STATION_CONFIG.minSocPct + 0.5;
    const canCharge = this.storageSocPct < STORAGE_STATION_CONFIG.maxSocPct - 0.5;
    const isMiddayPeak = this.simulatedHour >= 11 && this.simulatedHour < 13;
    const isAfternoonTopup = this.simulatedHour >= 13 && this.simulatedHour < 16.5;

    if (isDrExecuting && canDischarge) {
      storageMode = 'vpp_dr_discharge';
      const drTarget = Math.max(this.dr.breakdown.storageKw, 240);
      storagePowerKw = -round2(Math.min(drTarget, rated));
    } else if (netBeforeStorageKw < -10 && canCharge) {
      storageMode = 'pv_surplus_charge';
      storagePowerKw = round2(Math.min(-netBeforeStorageKw, rated));
    } else if (touPeriod === 'valley' && this.storageSocPct < 89 && canCharge) {
      storageMode = 'valley_charge';
      storagePowerKw = round2(Math.min(460, rated));
    } else if (isAfternoonTopup && this.storageSocPct < 82 && canCharge) {
      storageMode = 'valley_charge';
      storagePowerKw = round2(Math.min(420, rated));
    } else if (touPeriod === 'peak' && netBeforeStorageKw > 20 && canDischarge) {
      const floorSoc = isMiddayPeak ? 45 : 16;
      if (this.storageSocPct > floorSoc) {
        storageMode = 'peak_discharge';
        const peakCap = isMiddayPeak ? 480 : 620;
        storagePowerKw = -round2(Math.min(netBeforeStorageKw, peakCap));
      }
    } else {
      storageMode = 'standby';
      storagePowerKw = 0;
    }

    if (storageMode !== this.lastStorageMode) {
      this.pushEvent(
        storageMode === 'vpp_dr_discharge' || storageMode === 'pv_surplus_charge' ? 'success' : 'info',
        'storage',
        `地上液冷储能站切换至【${STORAGE_MODE_LABELS[storageMode]}】模式（${Math.abs(storagePowerKw).toFixed(0)} kW）`,
        'storage'
      );
      this.lastStorageMode = storageMode;
    }

    const storageChargeKw = Math.max(0, storagePowerKw);
    const storageDischargeKw = Math.max(0, -storagePowerKw);

    // 4. 严格三源溯源分配（数学守恒）
    const alloc = this.allocatePowerSources(
      bPvList,
      bLoadList,
      canopyPvKw,
      totalChargingKw,
      storageChargeKw,
      storageDischargeKw,
      this.storageGreenRatio
    );

    // 5. 推进实时电量累计与储能 SOC
    if (dtHours > 0) {
      if (storageChargeKw > 0) {
        const oldEnergy = (this.storageSocPct / 100) * cap;
        const oldGreen = oldEnergy * this.storageGreenRatio;
        const addedEnergy = storageChargeKw * dtHours * rte;
        const addedPvEnergy = alloc.storageChargeFromPvKw * dtHours * rte;
        const newEnergy = Math.min(cap * (STORAGE_STATION_CONFIG.maxSocPct / 100), oldEnergy + addedEnergy);
        this.storageSocPct = round2((newEnergy / cap) * 100);
        this.storageGreenRatio =
          newEnergy > 1 ? round3(clamp((oldGreen + addedPvEnergy) / newEnergy, 0, 1)) : this.storageGreenRatio;

        const pvKwh = alloc.storageChargeFromPvKw * dtHours;
        const gridKwh = alloc.storageChargeFromGridKw * dtHours;
        this.storagePvSurplusChargeKwh += pvKwh;
        this.storageGridValleyChargeKwh += gridKwh;
        if (touPeriod === 'valley') this.storageTouStats.valleyChargeKwh += pvKwh + gridKwh;
        else this.storageTouStats.flatChargeKwh += pvKwh + gridKwh;
        this.storageChargeCostYuan += gridKwh * retailPrice;
      } else if (storageDischargeKw > 0) {
        const drawnEnergy = (storageDischargeKw * dtHours) / rte;
        this.storageSocPct = round2(
          Math.max(STORAGE_STATION_CONFIG.minSocPct, this.storageSocPct - (drawnEnergy / cap) * 100)
        );
        const disKwh = storageDischargeKw * dtHours;
        this.storageTotalDischargeKwh += disKwh;
        if (isDrExecuting) this.storageTouStats.drDischargeKwh += disKwh;
        else if (touPeriod === 'peak') this.storageTouStats.peakDischargeKwh += disKwh;
        else this.storageTouStats.flatDischargeKwh += disKwh;
        this.storageDischargeRevenueYuan += disKwh * retailPrice;
      }

      BUILDING_CONFIGS.forEach((b, i) => {
        const cum = this.buildingCum[b.id];
        const m = alloc.buildingMixes[i];
        cum.todayPvKwh += bPvList[i] * dtHours;
        cum.todayLoadKwh += bLoadList[i] * dtHours;
        cum.source.pvDirectKwh += m.pvDirectKw * dtHours;
        cum.source.storageGreenKwh += m.storageGreenKw * dtHours;
        cum.source.storageGridKwh += m.storageGridKw * dtHours;
        cum.source.gridImportKwh += m.gridImportKw * dtHours;
        cum.source.totalKwh += bLoadList[i] * dtHours;
      });

      this.chargingTodayKwh += totalChargingKw * dtHours;
      this.chargingCumSource.pvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;
      this.chargingCumSource.storageGreenKwh += alloc.chargingMix.storageGreenKw * dtHours;
      this.chargingCumSource.storageGridKwh += alloc.chargingMix.storageGridKw * dtHours;
      this.chargingCumSource.gridImportKwh += alloc.chargingMix.gridImportKw * dtHours;
      this.chargingCumSource.totalKwh += totalChargingKw * dtHours;

      this.todayGridImportKwh += alloc.gridImportKw * dtHours;
      this.todayGridExportKwh += alloc.gridExportKw * dtHours;
    }

    // 6. 实时更新 DR 执行遥测
    if (isDrExecuting) {
      const actualStorage = storageDischargeKw;
      const actualCharging = round1(
        piles
          .filter((p) => p.status === 'vpp_throttled')
          .reduce((s, p) => s + p.ratedPowerKw * 0.68 * 0.52, 0)
      );
      const actualBuildings = round1(bCurtailedList.reduce((s, v) => s + v, 0));
      const actualTotal = round1(actualStorage + actualCharging + actualBuildings);
      const cleared = Math.max(1, this.dr.clearedKw);
      const achievementPct = round1(clamp((actualTotal / cleared) * 100, 0, 120));
      const progressDelta = dtHours > 0 ? Math.max(0.8, dtHours * 65) : 0;
      const nextProgress = round1(Math.min(100, this.dr.executionProgressPct + progressDelta));
      const estimatedRevenue = round1(
        Math.min(actualTotal, cleared * 1.1) * 2 * this.dr.subsidyPriceYuanPerKwh
      );

      this.dr = {
        ...this.dr,
        actualReductionKw: actualTotal,
        achievementPct,
        executionProgressPct: nextProgress,
        estimatedRevenueYuan: estimatedRevenue,
        actualSeries: this.dr.baselineSeries.map((base, idx) => {
          const factor = idx < 2 ? 0.72 : idx > 9 ? 0.85 : 1.0;
          return Math.round(Math.max(400, base - actualTotal * factor));
        }),
        breakdown: {
          storageKw: round1(actualStorage),
          chargingKw: actualCharging,
          buildingsKw: actualBuildings,
        },
      };
    }

    // 7. 组装 8 栋建筑完整遥测与 24h 预测曲线
    const emissionFactor = CARBON_CONFIG.gridEmissionFactorKgPerKwh;
    const buildings: BuildingTelemetry[] = BUILDING_CONFIGS.map((b, i) => {
      const pvKw = bPvList[i];
      const loadKw = bLoadList[i];
      const mix = alloc.buildingMixes[i];
      const cum = this.buildingCum[b.id];

      const hvacShare = b.category === 'office' ? 0.48 : b.category === 'factory' ? 0.24 : 0.42;
      const lightingShare = b.category === 'office' ? 0.22 : b.category === 'factory' ? 0.14 : 0.2;
      const hvacKw = round2(loadKw * hvacShare);
      const lightingKw = round2(loadKw * lightingShare);
      const productionKw = round2(Math.max(0, loadKw - hvacKw - lightingKw));

      // 实时碳排仅统计非绿电（市电 + 储能市电）
      const nonGreenKw = mix.gridImportKw + mix.storageGridKw;
      const carbonRateKgPerHour = round2(nonGreenKw * emissionFactor);
      const todayNonGreenKwh = cum.source.gridImportKwh + cum.source.storageGridKwh;
      const todayGreenKwh = cum.source.pvDirectKwh + cum.source.storageGreenKwh;
      const todayCarbonTon = round3((todayNonGreenKwh * emissionFactor) / 1000);
      const todayGreenReductionTon = round3((todayGreenKwh * emissionFactor) / 1000);
      const carbonOffsetPct =
        cum.todayLoadKwh > 0.1 ? round1(clamp((todayGreenKwh / cum.todayLoadKwh) * 100, 0, 100)) : 0;

      const selfConsumptionPct =
        cum.todayPvKwh > 0.1
          ? round1(clamp((cum.source.pvDirectKwh / cum.todayPvKwh) * 100, 0, 100))
          : pvKw > 0.1
            ? round1(clamp((mix.pvDirectKw / pvKw) * 100, 0, 100))
            : 100;

      const inverterEfficiencyPct =
        pvKw > 0.5 ? round1(97.6 + (b.equipment.healthScore - 96) * 0.32) : 0;

      const hourlyCurve: BuildingHourlyPoint[] = effWeather.hourlyForecast.map((wp) => ({
        hour: wp.hour,
        pvKw: computePvOutputKw(b.pvCapacityKwp, wp.shortwaveRadiation, wp.temperature, b.equipment.healthScore),
        loadKw: this.computeBuildingBaseLoadKw(b, wp.hour + 0.5, wp.temperature),
      }));

      const upRegCapacityKw = round1(Math.min(b.maxUpRegKw, Math.max(0, loadKw - b.baseLoadKw * 0.72)));
      const downRegCapacityKw = round1(
        Math.min(b.maxDownRegKw, Math.max(0, b.peakLoadKw * 1.05 - loadKw))
      );

      return {
        id: b.id,
        code: b.code,
        name: b.name,
        category: b.category,
        pvCapacityKwp: b.pvCapacityKwp,
        pvPowerKw: pvKw,
        todayPvKwh: round1(cum.todayPvKwh),
        selfConsumptionPct,
        inverterEfficiencyPct,
        equivalentFullHours: round2(cum.todayPvKwh / b.pvCapacityKwp),
        loadKw,
        todayLoadKwh: round1(cum.todayLoadKwh),
        loadBreakdown: {
          hvacKw,
          productionKw,
          lightingKw,
        },
        sourceMix: mix,
        todaySourceKwh: {
          pvDirectKwh: round1(cum.source.pvDirectKwh),
          storageGreenKwh: round1(cum.source.storageGreenKwh),
          storageGridKwh: round1(cum.source.storageGridKwh),
          gridImportKwh: round1(cum.source.gridImportKwh),
          totalKwh: round1(cum.source.totalKwh),
        },
        carbonRateKgPerHour,
        todayCarbonTon,
        todayGreenReductionTon,
        carbonOffsetPct,
        responseTier: b.responseTier,
        upRegCapacityKw,
        downRegCapacityKw,
        isPeakShaving: bCurtailedList[i] > 0.5,
        curtailedKw: bCurtailedList[i],
        equipment: b.equipment,
        hourlyCurve,
      };
    });

    // 8. 组装地上液冷储能站 6 舱遥测
    const perContainerPower = storagePowerKw / STORAGE_STATION_CONFIG.containerCount;
    const containers: StorageContainerTelemetry[] = STORAGE_STATION_CONFIG.containers.map(
      (c, idx) => {
        const socOffset = (idx - 2.5) * 0.45;
        const tempBase = 26.8 + Math.abs(perContainerPower) * 0.022 + (idx % 3) * 0.4;
        const status: StorageContainerTelemetry['status'] =
          storagePowerKw > 2 ? 'charging' : storagePowerKw < -2 ? 'discharging' : 'standby';
        return {
          id: c.id,
          socPct: round1(clamp(this.storageSocPct + socOffset, 10, 98)),
          sohPct: round1(98.9 - idx * 0.12),
          tempC: round1(tempBase),
          coolantTempC: round1(tempBase - 3.6),
          powerKw: round1(perContainerPower),
          status,
        };
      }
    );

    const usableEnergyKwh = round1(
      Math.max(0, ((this.storageSocPct - STORAGE_STATION_CONFIG.minSocPct) / 100) * cap)
    );
    const storageUpRegKw = round1(
      canDischarge ? Math.min(rated, Math.max(0, rated - storageDischargeKw) + storageChargeKw) : 0
    );
    const storageDownRegKw = round1(
      canCharge ? Math.min(rated, Math.max(0, rated - storageChargeKw) + storageDischargeKw) : 0
    );

    const storageTelemetry: StorageStationTelemetry = {
      id: 'storage',
      name: STORAGE_STATION_CONFIG.name,
      ratedPowerKw: rated,
      capacityKwh: cap,
      socPct: round1(this.storageSocPct),
      usableEnergyKwh,
      powerKw: round2(storagePowerKw),
      mode: storageMode,
      modeLabel: STORAGE_MODE_LABELS[storageMode],
      greenEnergyRatio: round3(this.storageGreenRatio),
      pvSurplusChargeKwh: round1(this.storagePvSurplusChargeKwh),
      gridValleyChargeKwh: round1(this.storageGridValleyChargeKwh),
      totalChargeKwh: round1(this.storagePvSurplusChargeKwh + this.storageGridValleyChargeKwh),
      totalDischargeKwh: round1(this.storageTotalDischargeKwh),
      efficiencyPct: round1(STORAGE_STATION_CONFIG.roundTripEfficiency * 100),
      touStats: {
        valleyChargeKwh: round1(this.storageTouStats.valleyChargeKwh),
        flatChargeKwh: round1(this.storageTouStats.flatChargeKwh),
        peakDischargeKwh: round1(this.storageTouStats.peakDischargeKwh),
        flatDischargeKwh: round1(this.storageTouStats.flatDischargeKwh),
        drDischargeKwh: round1(this.storageTouStats.drDischargeKwh),
      },
      todayChargeCostYuan: round1(this.storageChargeCostYuan),
      todayDischargeRevenueYuan: round1(this.storageDischargeRevenueYuan),
      arbitrageYuan: round1(this.storageDischargeRevenueYuan - this.storageChargeCostYuan),
      upRegCapacityKw: storageUpRegKw,
      downRegCapacityKw: storageDownRegKw,
      containers,
      equipment: STORAGE_STATION_CONFIG.equipment,
    };

    // 9. 组装光储充一体化广场遥测
    const activePiles = piles.filter(
      (p) => p.status === 'charging' || p.status === 'vpp_throttled'
    ).length;
    const throttledPiles = piles.filter((p) => p.status === 'vpp_throttled').length;
    const chargingHourlyTrend: ChargingHourlyPoint[] = effWeather.hourlyForecast.map((wp) => {
      const chgP = round1(28 + CHARGING_ACTIVITY_PROFILE[wp.hour] * 340);
      const canopyP = computePvOutputKw(
        CHARGING_STATION_CONFIG.canopyPvKwp,
        wp.shortwaveRadiation,
        wp.temperature,
        98.5
      );
      return {
        hour: wp.hour,
        powerKw: chgP,
        pvDirectKw: round1(Math.min(chgP, canopyP * 2.2)),
      };
    });

    const chargingUpRegKw = round1(
      piles
        .filter((p) => p.type === 'dc_fast' && (p.status === 'charging' || p.status === 'vpp_throttled'))
        .reduce((s, p) => s + p.powerKw * 0.48, 0)
    );
    const chargingDownRegKw = round1(
      Math.max(0, CHARGING_STATION_CONFIG.ratedPowerKw * 0.55 - totalChargingKw)
    );

    const chargingTelemetry: ChargingStationTelemetry = {
      id: 'charging',
      name: CHARGING_STATION_CONFIG.name,
      totalPiles: CHARGING_STATION_CONFIG.totalPiles,
      dcCount: CHARGING_STATION_CONFIG.dcCount,
      acCount: CHARGING_STATION_CONFIG.acCount,
      ratedPowerKw: CHARGING_STATION_CONFIG.ratedPowerKw,
      canopyPvKwp: CHARGING_STATION_CONFIG.canopyPvKwp,
      canopyPvPowerKw: canopyPvKw,
      activePiles,
      throttledPiles,
      totalPowerKw: totalChargingKw,
      pvDirectRatio: alloc.chargingMix.pvRatio,
      sourceMix: alloc.chargingMix,
      todaySourceKwh: {
        pvDirectKwh: round1(this.chargingCumSource.pvDirectKwh),
        storageGreenKwh: round1(this.chargingCumSource.storageGreenKwh),
        storageGridKwh: round1(this.chargingCumSource.storageGridKwh),
        gridImportKwh: round1(this.chargingCumSource.gridImportKwh),
        totalKwh: round1(this.chargingCumSource.totalKwh),
      },
      todayChargeKwh: round1(this.chargingTodayKwh),
      todayServiceRevenueYuan: round1(
        this.chargingTodayKwh * PARK_TOU_CONFIG.chargingServiceFeeYuanPerKwh
      ),
      upRegCapacityKw: chargingUpRegKw,
      downRegCapacityKw: chargingDownRegKw,
      isVppThrottled: throttledPiles > 0,
      piles,
      hourlyTrend: chargingHourlyTrend,
    };

    // 10. 全园汇总与功率守恒校验
    const gridImportKw = round2(alloc.gridImportKw);
    const gridExportKw = round2(alloc.gridExportKw);
    const gridPowerKw = round2(gridImportKw - gridExportKw);
    const expectedGridPower =
      totalBuildingLoadKw + totalChargingKw - totalPvKw + storageChargeKw - storageDischargeKw;
    const powerBalanceResidualKw = round3(Math.abs(gridPowerKw - expectedGridPower));

    const transformerRatedKva = PARK_LAYOUT.transformerRatedKva;
    const transformerLoadPct = round1(
      clamp((Math.abs(gridPowerKw) / 0.95 / transformerRatedKva) * 100, 0, 130)
    );

    // 全园三源汇总
    const sumPvDirect =
      alloc.buildingMixes.reduce((s, m) => s + m.pvDirectKw, 0) + alloc.chargingMix.pvDirectKw;
    const sumStorageGreen =
      alloc.buildingMixes.reduce((s, m) => s + m.storageGreenKw, 0) +
      alloc.chargingMix.storageGreenKw;
    const sumStorageGrid =
      alloc.buildingMixes.reduce((s, m) => s + m.storageGridKw, 0) +
      alloc.chargingMix.storageGridKw;
    const sumLoadGrid =
      alloc.buildingMixes.reduce((s, m) => s + m.gridImportKw, 0) + alloc.chargingMix.gridImportKw;

    const parkSourceMix = buildSourceMix(sumPvDirect, sumStorageGreen, sumStorageGrid, sumLoadGrid);

    const todaySourceKwh: EnergySourceMixKwh = {
      pvDirectKwh: round1(
        BUILDING_CONFIGS.reduce((s, b) => s + this.buildingCum[b.id].source.pvDirectKwh, 0) +
          this.chargingCumSource.pvDirectKwh
      ),
      storageGreenKwh: round1(
        BUILDING_CONFIGS.reduce((s, b) => s + this.buildingCum[b.id].source.storageGreenKwh, 0) +
          this.chargingCumSource.storageGreenKwh
      ),
      storageGridKwh: round1(
        BUILDING_CONFIGS.reduce((s, b) => s + this.buildingCum[b.id].source.storageGridKwh, 0) +
          this.chargingCumSource.storageGridKwh
      ),
      gridImportKwh: round1(
        BUILDING_CONFIGS.reduce((s, b) => s + this.buildingCum[b.id].source.gridImportKwh, 0) +
          this.chargingCumSource.gridImportKwh
      ),
      totalKwh: 0,
    };
    todaySourceKwh.totalKwh = round1(
      todaySourceKwh.pvDirectKwh +
        todaySourceKwh.storageGreenKwh +
        todaySourceKwh.storageGridKwh +
        todaySourceKwh.gridImportKwh
    );

    const todayBuildingPvKwh = BUILDING_CONFIGS.reduce(
      (s, b) => s + this.buildingCum[b.id].todayPvKwh,
      0
    );
    const todayCanopyPvKwh =
      todaySourceKwh.pvDirectKwh > todayBuildingPvKwh
        ? todaySourceKwh.pvDirectKwh - todayBuildingPvKwh
        : round1(todayBuildingPvKwh * (CHARGING_STATION_CONFIG.canopyPvKwp / 3590));
    const todayPvKwh = round1(todayBuildingPvKwh + todayCanopyPvKwh);
    const todayLoadKwh = todaySourceKwh.totalKwh;

    const renewableRatioPct = round1(parkSourceMix.greenRatio * 100);
    const todayGreenTotalKwh = todaySourceKwh.pvDirectKwh + todaySourceKwh.storageGreenKwh;
    const selfSufficiencyPct =
      todayLoadKwh > 0.1 ? round1(clamp((todayGreenTotalKwh / todayLoadKwh) * 100, 0, 100)) : 0;

    // 11. 双碳总账
    const realtimeNonGreenKw = parkSourceMix.gridImportKw + parkSourceMix.storageGridKw;
    const carbonRateKgPerHour = round1(realtimeNonGreenKw * emissionFactor);
    const carbonIntensityGPerKwh =
      totalLoadKw > 0.5 ? round1((carbonRateKgPerHour / totalLoadKw) * 1000) : 0;
    const todayNonGreenKwh = todaySourceKwh.gridImportKwh + todaySourceKwh.storageGridKwh;
    const todayCarbonTon = round3((todayNonGreenKwh * emissionFactor) / 1000);
    const todayGreenReductionTon = round3(
      ((todayGreenTotalKwh + this.todayGridExportKwh) * emissionFactor) / 1000
    );
    const todayCarbonOffsetPct =
      todayLoadKwh > 0.1 ? round1(clamp((todayGreenTotalKwh / todayLoadKwh) * 100, 0, 100)) : 0;
    const annualCarbonAchievedTon = round1(
      CARBON_CONFIG.ytdBaselineAchievedTon + todayGreenReductionTon
    );
    const annualTargetProgressPct = round1(
      clamp((annualCarbonAchievedTon / CARBON_CONFIG.annualCarbonTargetTon) * 100, 0, 100)
    );
    const coalSavedTon = round2(
      ((todayGreenTotalKwh + this.todayGridExportKwh) / 1000) * CARBON_CONFIG.standardCoalTonPerMwh
    );
    const treesPlantedEquivalent = Math.round(
      (todayGreenReductionTon * 1000) / CARBON_CONFIG.kgCo2PerTreeYear
    );

    // 12. 园区三类核心收益 + AGC 调频预留口径
    const avgDayRetail = 0.78;
    const pvSelfUseSavingsYuan = round1(todaySourceKwh.pvDirectKwh * avgDayRetail);
    const pvExportRevenueYuan = round1(
      this.todayGridExportKwh * PARK_TOU_CONFIG.feedInTariffYuanPerKwh
    );
    const storageArbitrageYuan = storageTelemetry.arbitrageYuan;
    const chargingServiceYuan = chargingTelemetry.todayServiceRevenueYuan;
    const drSubsidyYuan = round1(
      this.settledDrRevenueYuan + (isDrExecuting ? this.dr.estimatedRevenueYuan * (this.dr.executionProgressPct / 100) : 0)
    );
    // AGC 调频辅助服务预留口径（基于储能可用备用容量 * 辅助服务模拟出清测算）
    const agcReserveReservedYuan = round1((this.simulatedHour / 24) * 860);
    const totalTodayYuan = round1(
      pvSelfUseSavingsYuan +
        pvExportRevenueYuan +
        storageArbitrageYuan +
        chargingServiceYuan +
        drSubsidyYuan +
        agcReserveReservedYuan
    );

    // 13. VPP 聚合分级汇总
    const hourlyTierUpKw = round1(
      buildings
        .filter((b) => b.responseTier === 'hourly')
        .reduce((s, b) => s + b.upRegCapacityKw, 0)
    );
    const dayAheadTierUpKw = round1(
      buildings
        .filter((b) => b.responseTier === 'day_ahead')
        .reduce((s, b) => s + b.upRegCapacityKw, 0)
    );
    const totalUpRegKw = round1(storageUpRegKw + chargingUpRegKw + hourlyTierUpKw + dayAheadTierUpKw);
    const totalDownRegKw = round1(
      storageDownRegKw +
        chargingDownRegKw +
        buildings.reduce((s, b) => s + b.downRegCapacityKw, 0)
    );

    // 14. 全园 24h 光伏与负荷预测曲线
    const hourlyForecast: ParkHourlyForecastPoint[] = effWeather.hourlyForecast.map((wp, h) => {
      const pvH = round1(
        buildings.reduce((s, b) => s + (b.hourlyCurve[h]?.pvKw ?? 0), 0) +
          computePvOutputKw(
            CHARGING_STATION_CONFIG.canopyPvKwp,
            wp.shortwaveRadiation,
            wp.temperature,
            98.5
          )
      );
      const bLoadH = round1(buildings.reduce((s, b) => s + (b.hourlyCurve[h]?.loadKw ?? 0), 0));
      const chgH = chargingHourlyTrend[h]?.powerKw ?? 0;
      const totalLH = round1(bLoadH + chgH);
      return {
        hour: h,
        pvKw: pvH,
        loadKw: totalLH,
        chargingKw: chgH,
        netLoadKw: round1(totalLH - pvH),
      };
    });

    // 15. 售电侧电价预测
    const priceForecast = generatePriceForecast(effWeather, this.simulatedHour);

    return {
      timestamp: new Date().toISOString(),
      simulatedHour: round3(this.simulatedHour),
      formattedTime: formatDecimalHour(this.simulatedHour),
      weather: effWeather,
      solar,
      totalPvKw,
      buildingPvKw,
      canopyPvKw,
      totalBuildingLoadKw,
      totalChargingKw,
      totalLoadKw,
      storagePowerKw: round2(storagePowerKw),
      storageChargeKw: round2(storageChargeKw),
      storageDischargeKw: round2(storageDischargeKw),
      gridPowerKw,
      gridImportKw,
      gridExportKw,
      transformerRatedKva,
      transformerLoadPct,
      powerBalanceResidualKw,
      parkSourceMix,
      todaySourceKwh,
      todayPvKwh,
      todayLoadKwh,
      todayGridImportKwh: round1(this.todayGridImportKwh),
      todayGridExportKwh: round1(this.todayGridExportKwh),
      renewableRatioPct,
      selfSufficiencyPct,
      carbonIntensityGPerKwh,
      carbon: {
        carbonIntensityGPerKwh,
        carbonRateKgPerHour,
        todayCarbonTon,
        todayGreenReductionTon,
        todayCarbonOffsetPct,
        annualCarbonTargetTon: CARBON_CONFIG.annualCarbonTargetTon,
        annualCarbonAchievedTon,
        annualTargetProgressPct,
        coalSavedTon,
        treesPlantedEquivalent,
      },
      revenue: {
        pvSelfUseSavingsYuan,
        pvExportRevenueYuan,
        storageArbitrageYuan,
        chargingServiceYuan,
        drSubsidyYuan,
        agcReserveReservedYuan,
        totalTodayYuan,
      },
      vppAggregation: {
        totalUpRegKw,
        totalDownRegKw,
        fastStorageUpKw: storageUpRegKw,
        chargingFlexUpKw: chargingUpRegKw,
        hourlyTierUpKw,
        dayAheadTierUpKw,
        activeResponseKw: isDrExecuting ? this.dr.actualReductionKw : 0,
      },
      buildings,
      storage: storageTelemetry,
      charging: chargingTelemetry,
      hourlyForecast,
      priceForecast,
      dr: this.dr,
      events: this.events,
    };
  }

  getSnapshot(): ParkTelemetrySnapshot {
    return this.snapshot;
  }

  step(dtSeconds: number, options: SimulationStepOptions): ParkTelemetrySnapshot {
    const safeDt = clamp(dtSeconds, 0, 5);
    this.tickPhase += safeDt;

    if (options.weatherOverride !== this.weatherOverride) {
      this.weatherOverride = options.weatherOverride;
    }

    const prevHour = this.simulatedHour;
    const nextHour = ((options.simulatedHour % 24) + 24) % 24;
    this.simulatedHour = nextHour;

    // 跨过午夜 00:00 自动重置当日累计账本
    if (prevHour > 23.0 && nextHour < 1.0) {
      this.rebuildIntradayBaseline(nextHour);
      this.pushEvent('info', 'dispatch', '跨日零点自动结转，开启新一轮 24h 零碳调度周期');
    }

    const simDtHours = (safeDt * options.timeSpeed) / 3600;
    this.snapshot = this.computeSnapshot(simDtHours);
    return this.snapshot;
  }

  setWeather(weather: WeatherState): void {
    this.baseWeather = weather;
    this.rebuildIntradayBaseline(this.simulatedHour);
    this.snapshot = this.computeSnapshot(0);
    if (weather.isLiveSync) {
      this.pushEvent(
        'success',
        'weather',
        `已同步园区实况气象：${weather.conditionLabel} ${weather.temperature}℃，辐射 ${weather.shortwaveRadiation} W/m²`
      );
    }
  }

  setWeatherOverride(override: WeatherCondition | null): void {
    if (this.weatherOverride === override) return;
    this.weatherOverride = override;
    this.rebuildIntradayBaseline(this.simulatedHour);
    const label = override ? resolveEffectiveWeather(this.baseWeather, override, this.simulatedHour).conditionLabel : '园区实况气象';
    this.pushEvent('info', 'weather', `气象仿真源已切换为【${label}】，光伏出力与电价预测已同步刷新`);
    this.snapshot = this.computeSnapshot(0);
  }

  setSimulatedHour(hour: number): void {
    const normalized = ((hour % 24) + 24) % 24;
    this.simulatedHour = normalized;
    this.rebuildIntradayBaseline(normalized);
    this.initBays(normalized);
    this.snapshot = this.computeSnapshot(0);
  }

  syncExternalChargingBay(bayIndex: number, update: ExternalBaySyncPayload): void {
    const bay = this.bays[bayIndex];
    if (!bay) return;
    bay.externalManaged = true;
    if (update.status !== undefined) bay.status = update.status;
    if (update.vehiclePlate !== undefined) bay.vehiclePlate = update.vehiclePlate;
    if (update.vehicleColor !== undefined) bay.vehicleColor = update.vehicleColor;
    if (update.vehicleModel !== undefined) bay.vehicleModel = update.vehicleModel;
    if (update.vehicleSoc !== undefined) bay.vehicleSoc = update.vehicleSoc;
    if (update.targetSoc !== undefined) bay.targetSoc = update.targetSoc;
    if (bay.status === 'idle') {
      bay.sessionKwh = 0;
    }
    this.snapshot = this.computeSnapshot(0);
  }

  // ==================== DR 需求响应五步闭环 ====================

  triggerDrInvite(targetKw: number = 680): DemandResponseState {
    const base = createInitialDrState();
    const clampedTarget = round1(clamp(targetKw, 200, 1500));
    this.dr = {
      ...base,
      stage: 'invited',
      stageLabel: DR_STAGE_LABELS.invited,
      targetReductionKw: clampedTarget,
      estimatedRevenueYuan: round1(clampedTarget * 2 * base.subsidyPriceYuanPerKwh),
    };
    this.pushEvent(
      'warning',
      'dr',
      `收到电网削峰邀约 ${this.dr.eventId}：目标削减 ${clampedTarget} kW，激励单价 ${this.dr.subsidyPriceYuanPerKwh.toFixed(2)} 元/kWh`
    );
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }

  submitDrBid(declaredKw?: number): DemandResponseState {
    if (this.dr.stage === 'idle') {
      this.triggerDrInvite();
    }
    const maxAvail = Math.max(300, this.snapshot.vppAggregation.totalUpRegKw);
    const bidKw = round1(
      clamp(declaredKw ?? Math.min(this.dr.targetReductionKw * 1.04, maxAvail), 150, maxAvail)
    );
    const storageShare = round1(Math.min(bidKw * 0.58, 900));
    const chargingShare = round1(Math.min(bidKw * 0.16, 220));
    const buildingsShare = round1(Math.max(0, bidKw - storageShare - chargingShare));

    this.dr = {
      ...this.dr,
      stage: 'declared',
      stageLabel: DR_STAGE_LABELS.declared,
      declaredKw: bidKw,
      breakdown: {
        storageKw: storageShare,
        chargingKw: chargingShare,
        buildingsKw: buildingsShare,
      },
      estimatedRevenueYuan: round1(bidKw * 2 * this.dr.subsidyPriceYuanPerKwh),
    };
    this.pushEvent(
      'info',
      'dr',
      `园区已向电力交易中心申报削峰容量 ${bidKw} kW（储能 ${storageShare} + 充桩 ${chargingShare} + 楼宇 ${buildingsShare} kW）`
    );
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }

  clearDrMarket(): DemandResponseState {
    if (this.dr.stage === 'idle' || this.dr.stage === 'invited') {
      this.submitDrBid();
    }
    const clearedKw = round1(Math.min(this.dr.declaredKw, this.dr.targetReductionKw * 1.0));
    const ratio = this.dr.declaredKw > 0 ? clearedKw / this.dr.declaredKw : 1;
    this.dr = {
      ...this.dr,
      stage: 'cleared',
      stageLabel: DR_STAGE_LABELS.cleared,
      clearedKw,
      breakdown: {
        storageKw: round1(this.dr.breakdown.storageKw * ratio),
        chargingKw: round1(this.dr.breakdown.chargingKw * ratio),
        buildingsKw: round1(this.dr.breakdown.buildingsKw * ratio),
      },
      estimatedRevenueYuan: round1(clearedKw * 2 * this.dr.subsidyPriceYuanPerKwh),
    };
    this.pushEvent(
      'success',
      'dr',
      `市场出清确认：中标削峰容量 ${clearedKw} kW，等待窗口启动指令`
    );
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }

  startDrExecution(): DemandResponseState {
    if (this.dr.stage !== 'cleared' && this.dr.stage !== 'executing') {
      this.clearDrMarket();
    }
    // 若储能 SOC 偏低则自动补足演示余量以保证削峰响应直观可见
    if (this.storageSocPct < 35) {
      this.storageSocPct = 68;
    }
    this.dr = {
      ...this.dr,
      stage: 'executing',
      stageLabel: DR_STAGE_LABELS.executing,
      executionProgressPct: Math.max(12, this.dr.executionProgressPct),
    };
    this.pushEvent(
      'success',
      'dr',
      `VPP 一键下发削峰指令：储能紧急放电、快充桩柔性降载、8栋楼宇空调协同削峰启动`,
      'storage'
    );
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }

  settleDrEvent(): DemandResponseState {
    if (this.dr.stage !== 'executing') {
      this.startDrExecution();
    }
    const finalRevenue = round1(
      Math.max(this.dr.estimatedRevenueYuan, this.dr.clearedKw * 2 * this.dr.subsidyPriceYuanPerKwh)
    );
    this.settledDrRevenueYuan = round1(this.settledDrRevenueYuan + finalRevenue);
    this.dr = {
      ...this.dr,
      stage: 'settled',
      stageLabel: DR_STAGE_LABELS.settled,
      executionProgressPct: 100,
      achievementPct: Math.max(98.4, this.dr.achievementPct),
      estimatedRevenueYuan: finalRevenue,
    };
    this.pushEvent(
      'success',
      'dr',
      `需求响应 ${this.dr.eventId} 结算完成！达成率 ${this.dr.achievementPct}%，确认激励收益 ¥${finalRevenue.toLocaleString()}`
    );
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }

  resetDr(): DemandResponseState {
    this.dr = createInitialDrState();
    this.pushEvent('info', 'dr', '需求响应演示已复位，园区恢复常规经济调度策略');
    this.snapshot = this.computeSnapshot(0);
    return this.dr;
  }
}

/** 导出全站共享的默认仿真引擎实例 */
export const parkSimulationEngine = new ParkSimulationEngine();

export { estimateClearSkyRadiation };
