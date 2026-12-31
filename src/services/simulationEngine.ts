import {
  BUILDING_CONFIGS,
  CARBON_CONFIG,
  CHARGING_STATION_CONFIG,
  PARK_LAYOUT,
  PARK_LOCATION,
  PARK_TOU_CONFIG,
  PCC_STATION_CONFIG,
  STORAGE_STATION_CONFIG,
  TOTAL_PARK_PV_KWP,
  TOTAL_ROOFTOP_PV_KWP,
  getParkRetailPrice,
  getParkTouPeriod,
} from '../config/parkConfig';
import type {
  BuildingConfig,
  BuildingHourlyPoint,
  BuildingId,
  BuildingPvForecast,
  BuildingPvRankItem,
  BuildingTelemetry,
  ChargingControlMode,
  ChargingHourlyPoint,
  ChargingPileStatus,
  ChargingPileTelemetry,
  ChargingStationTelemetry,
  DemandResponseStage,
  DemandResponseState,
  EnergySourceMixKwh,
  ExternalBaySyncPayload,
  FourLedgerPeriodSnapshot,
  FourLedgerRevenue,
  GridQualityMetrics,
  IParkDataProvider,
  InverterEfficiencyRankItem,
  InverterTelemetry,
  LedgerPeriodKey,
  ParkDispatchStrategy,
  ParkEventCategory,
  ParkEventItem,
  ParkEventLevel,
  ParkHourlyForecastPoint,
  ParkPvForecastSummary,
  ParkTelemetrySnapshot,
  PowerSourceMix,
  PvArrayTelemetry,
  PvForecastHourlyPoint,
  SimulatedAlarmItem,
  SimulatedAlarmKind,
  SimulationStepOptions,
  StorageActionLogItem,
  StorageContainerTelemetry,
  StorageMode,
  StorageScheduleSlot24h,
  StorageStationTelemetry,
  VppControlState,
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
  valley_charge: '低谷市电充电',
  pv_surplus_charge: '余光优先入储',
  peak_discharge: '高峰削峰套利',
  vpp_dr_discharge: 'VPP 需求响应放电',
  standby: '热备用待机',
};

const STRATEGY_LABELS: Record<ParkDispatchStrategy, string> = {
  tou_arbitrage: '峰谷套利',
  zero_carbon_first: '零碳绿电优先',
  demand_guard: '防超需量保护',
  manual_coordinated: '手动协同调度',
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
  pvArrayKwh: Record<string, number>;
  inverterKwh: Record<string, number>;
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

function createDefaultFlexMap(): Record<BuildingId, boolean> {
  return {
    b1: false,
    b2: false,
    b3: false,
    b4: false,
    b5: false,
    b6: false,
    b7: false,
    b8: false,
  };
}

function createDefaultControlState(): VppControlState {
  return {
    strategy: 'tou_arbitrage',
    strategyLabel: STRATEGY_LABELS.tou_arbitrage,
    demandLimitKw: PCC_STATION_CONFIG.defaultDemandLimitKw,
    manualPeakShaveKw: 0,
    storageControlMode: 'auto',
    storageManualPowerKw: 0,
    chargingMode: 'fast_full',
    buildingFlexCurtailMap: createDefaultFlexMap(),
    arbitrationPriority: 5,
    arbitrationLabel: '园区经济策略',
    arbitrationReason: '当前由 P5 峰谷套利策略自动统筹光储充运行',
    manualDispatchBreakdown: {
      storageKw: 0,
      chargingKw: 0,
      buildingsKw: 0,
    },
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

function formatHourHm(decimalHour: number): string {
  const norm = ((decimalHour % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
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
    protocol: 'OpenADR 3.0',
    eventId: 'DR-VPP-2026-0816',
    eventTitle: '区域电网晚高峰精准削峰需求响应',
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
 * 零碳智慧园区 V2 DERMS 核心仿真引擎
 * - 严格遵守 OpenEMS 功率守恒（residual < 0.01 kW）
 * - 三层光伏守恒：sum(pvArrays.powerKw) === sum(inverters.acOutputKw) === building.pvPowerKw
 * - Priority-Ordered EMS 5 级仲裁栈（故障限幅 > 人工直控 > 主变需量保护 > DR/手动削峰 > 园区策略）
 * - 四本收益明账 + BAU 反事实基线复盘 + 24h 储能充放时序 + 模拟设备告警处置闭环
 */
export class ParkSimulationEngine implements IParkDataProvider {
  readonly name = 'ParkVppSimulationEngineV2';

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
  private chargingTodayDcKwh = 0;
  private chargingTodayAcKwh = 0;
  private chargingTodaySessions = 0;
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
  private pvSelfUsePeakYuan = 0;
  private pvSelfUseFlatYuan = 0;
  private pvSelfUseValleyYuan = 0;
  private todayGridImportKwh = 0;
  private todayGridExportKwh = 0;
  private settledDrRevenueYuan = 0;

  // 今日主变需量峰值追踪
  private todayMaxDemandKw = 0;
  private todayMaxDemandTime = '00:00';

  // 12 桩状态机
  private bays: InternalBayState[] = [];
  private evSeedCursor = 0;

  // V2 控制态与模拟故障队列
  private controls: VppControlState = createDefaultControlState();
  private alarms: SimulatedAlarmItem[] = [];
  private alarmCounter = 1;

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
      const pvArrayKwh: Record<string, number> = {};
      for (const a of b.pvArrayDefs) pvArrayKwh[a.id] = 0;
      const inverterKwh: Record<string, number> = {};
      for (const inv of b.inverterDefs) inverterKwh[inv.id] = 0;
      map[b.id] = {
        todayPvKwh: 0,
        todayLoadKwh: 0,
        source: emptySourceKwh(),
        pvArrayKwh,
        inverterKwh,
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
      '园区液冷储能电站完成低谷满充策略，6台液冷舱均温 28.4℃，SOC 就绪（IEC 104）',
      'storage'
    );
    this.pushEvent(
      'info',
      'pv',
      '8栋屋顶3.59MWp光伏（27组件区 / 23台组串逆变器）与车棚90kWp在线率 100%',
      'b8'
    );
    this.pushEvent(
      'info',
      'charging',
      '光储充一体化广场12台交直流桩纳入 OCPP 1.6J 分钟级 VPP 柔性聚合池',
      'charging'
    );
    this.pushEvent(
      'success',
      'market',
      '售电侧24h电价预测、晴空指数耦合曲线及昨日 BAU 复盘已就绪'
    );
  }

  private pushEvent(
    level: ParkEventLevel,
    category: ParkEventCategory,
    message: string,
    targetEntityId?: ParkEventItem['targetEntityId'],
    alarmId?: string
  ): void {
    const item: ParkEventItem = {
      id: `evt-${this.eventCounter++}`,
      time: formatDecimalHour(this.simulatedHour),
      level,
      category,
      message,
      targetEntityId,
      alarmId,
    };
    this.events = [item, ...this.events].slice(0, 50);
  }

  private getActiveAlarmByKind(kind: SimulatedAlarmKind): SimulatedAlarmItem | undefined {
    return this.alarms.find((a) => a.kind === kind && a.status !== 'resolved');
  }

  /**
   * 计算单栋建筑各光伏组件区与逆变器的实时出力（严格三层守恒）：
   * sum(pvArrays.powerKw) === sum(inverters.acOutputKw) === buildingPvKw
   */
  private computeBuildingPvDetails(
    b: BuildingConfig,
    effectiveRad: number,
    ambientTemp: number,
    cum: CumulativeBuildingState,
    dtHours: number,
    inverterAlarm: SimulatedAlarmItem | undefined
  ): {
    buildingPvKw: number;
    pvArrays: PvArrayTelemetry[];
    inverters: InverterTelemetry[];
    avgInverterEffPct: number;
  } {
    const cellTempC = round1(ambientTemp + (effectiveRad / 800) * 24);
    const affectedInvId =
      inverterAlarm && inverterAlarm.targetEntityId === b.id
        ? b.inverterDefs[
            inverterAlarm.assetTarget &&
            'buildingId' in inverterAlarm.assetTarget &&
            inverterAlarm.assetTarget.kind === 'inverter'
              ? inverterAlarm.assetTarget.index
              : 1
          ]?.id
        : undefined;

    const pvArrays: PvArrayTelemetry[] = b.pvArrayDefs.map((arrDef, idx) => {
      const isAffected = affectedInvId === arrDef.inverterId;
      const isIsolated = isAffected && inverterAlarm?.status === 'isolated';
      const isWarning = isAffected && inverterAlarm?.status === 'active';

      let powerKw = 0;
      if (effectiveRad > 2 && !isIsolated) {
        const stringHealth = b.equipment.healthScore + ((idx % 3) - 1) * 0.35;
        const baseKw = computePvOutputKw(arrDef.capacityKwp, effectiveRad, ambientTemp, stringHealth);
        powerKw = round2(isWarning ? baseKw * 0.62 : baseKw);
      }

      if (dtHours > 0) {
        cum.pvArrayKwh[arrDef.id] = (cum.pvArrayKwh[arrDef.id] ?? 0) + powerKw * dtHours;
      }

      const status: PvArrayTelemetry['status'] = isIsolated
        ? 'fault'
        : isWarning
          ? 'derated'
          : 'normal';

      return {
        id: arrDef.id,
        index: arrDef.index,
        name: arrDef.name,
        inverterId: arrDef.inverterId,
        capacityKwp: arrDef.capacityKwp,
        panelCount: arrDef.panelCount,
        powerKw,
        todayKwh: round1(cum.pvArrayKwh[arrDef.id] ?? 0),
        panelTempC: round1(cellTempC + ((idx % 3) - 1) * 0.7),
        status,
      };
    });

    const inverters: InverterTelemetry[] = b.inverterDefs.map((invDef, idx) => {
      const ownedArrays = pvArrays.filter((a) => a.inverterId === invDef.id);
      const acOutputKw = round2(ownedArrays.reduce((s, a) => s + a.powerKw, 0));

      const isAffected = affectedInvId === invDef.id;
      const isIsolated = isAffected && inverterAlarm?.status === 'isolated';
      const isWarning = isAffected && inverterAlarm?.status === 'active';

      const status: InverterTelemetry['status'] = isIsolated
        ? 'isolated'
        : isWarning
          ? 'warning'
          : 'online';

      const baseEff = clamp(97.5 + (b.equipment.healthScore - 96) * 0.32 - idx * 0.12, 96.5, 98.8);
      const efficiencyPct = isIsolated
        ? 0
        : isWarning
          ? 81.2
          : acOutputKw > 0.05
            ? round1(baseEff)
            : 0;

      const dcInputKw =
        acOutputKw > 0.01 && efficiencyPct > 1
          ? round2(acOutputKw / (efficiencyPct / 100))
          : 0;

      if (dtHours > 0) {
        cum.inverterKwh[invDef.id] = (cum.inverterKwh[invDef.id] ?? 0) + acOutputKw * dtHours;
      }

      const invTempC = isIsolated
        ? round1(ambientTemp + 2.0)
        : isWarning
          ? round1(ambientTemp + 38.5)
          : round1(ambientTemp + 6.5 + (acOutputKw / Math.max(1, invDef.ratedKw)) * 18.5);

      return {
        id: invDef.id,
        index: invDef.index,
        name: invDef.name,
        model: invDef.model,
        protocol: invDef.protocol,
        ratedKw: invDef.ratedKw,
        dcInputKw,
        acOutputKw,
        efficiencyPct,
        todayKwh: round1(cum.inverterKwh[invDef.id] ?? 0),
        tempC: invTempC,
        status,
        arrayIds: invDef.arrayIds,
        worldPosition: invDef.worldPosition,
      };
    });

    // 严格三层守恒：直接以各逆变器交流输出之和作为该栋光伏总出力
    const buildingPvKw = round2(inverters.reduce((s, inv) => s + inv.acOutputKw, 0));

    const totalDc = inverters.reduce((s, inv) => s + inv.dcInputKw, 0);
    const avgInverterEffPct =
      totalDc > 0.1 ? round1(clamp((buildingPvKw / totalDc) * 100, 0, 99.5)) : 0;

    return {
      buildingPvKw,
      pvArrays,
      inverters,
      avgInverterEffPct,
    };
  }

  /**
   * 沿 00:00 -> targetHour 逐半小时积分重建今日累计账本与主变最大需量峰值，
   * 保证任意时刻进入或拖动时间滑块时今日累计值严格符合当日物理积分。
   */
  private rebuildIntradayBaseline(targetHour: number): void {
    this.buildingCum = this.createEmptyBuildingCum();
    this.chargingCumSource = emptySourceKwh();
    this.chargingTodayKwh = 0;
    this.chargingTodayDcKwh = 0;
    this.chargingTodayAcKwh = 0;
    this.chargingTodaySessions = 0;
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
    this.pvSelfUsePeakYuan = 0;
    this.pvSelfUseFlatYuan = 0;
    this.pvSelfUseValleyYuan = 0;
    this.todayGridImportKwh = 0;
    this.todayGridExportKwh = 0;
    this.todayMaxDemandKw = 0;
    this.todayMaxDemandTime = '00:00';

    let socPct = 36;
    let greenRatio = 0.45;
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const rated = STORAGE_STATION_CONFIG.ratedPowerKw;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);

    const steps = Math.max(0, Math.floor(targetHour * 2));
    const dtHours = 0.5;

    for (let s = 0; s < steps; s += 1) {
      const h = s * dtHours + 0.25;
      const effWeather = resolveEffectiveWeather(this.baseWeather, this.weatherOverride, h);
      const solarDate = createDateAtParkHour(h);
      const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);
      const rad = solar.altitudeRad <= 0 ? 0 : effWeather.shortwaveRadiation;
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

      const storagePower = this.computeScheduledStoragePower(
        h,
        netBefore,
        totalPv,
        totalLoad,
        socPct,
        rated,
        cap,
        rte,
        dtHours
      );

      const storageChargeKw = Math.max(0, storagePower);
      const storageDischargeKw = Math.max(0, -storagePower);

      const alloc = this.allocatePowerSources(
        bPvs,
        bLoads,
        canopyPv,
        chgLoad,
        storageChargeKw,
        storageDischargeKw,
        greenRatio
      );

      if (alloc.gridImportKw > this.todayMaxDemandKw) {
        this.todayMaxDemandKw = round1(alloc.gridImportKw);
        this.todayMaxDemandTime = formatHourHm(h);
      }

      if (storageChargeKw > 0) {
        const oldEnergy = (socPct / 100) * cap;
        const oldGreen = oldEnergy * greenRatio;
        const addedEnergy = storageChargeKw * dtHours * rte;
        const addedPvEnergy = alloc.storageChargeFromPvKw * dtHours * rte;
        const newEnergy = Math.min(
          cap * (STORAGE_STATION_CONFIG.maxSocPct / 100),
          oldEnergy + addedEnergy
        );
        socPct = (newEnergy / cap) * 100;
        greenRatio =
          newEnergy > 1 ? clamp((oldGreen + addedPvEnergy) / newEnergy, 0, 1) : greenRatio;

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

      let stepPvDirectKwh = 0;

      BUILDING_CONFIGS.forEach((b, idx) => {
        const cum = this.buildingCum[b.id];
        const m = alloc.buildingMixes[idx];
        const bPvKwh = bPvs[idx] * dtHours;
        cum.todayPvKwh += bPvKwh;
        cum.todayLoadKwh += bLoads[idx] * dtHours;
        cum.source.pvDirectKwh += m.pvDirectKw * dtHours;
        cum.source.storageGreenKwh += m.storageGreenKw * dtHours;
        cum.source.storageGridKwh += m.storageGridKw * dtHours;
        cum.source.gridImportKwh += m.gridImportKw * dtHours;
        cum.source.totalKwh += bLoads[idx] * dtHours;
        stepPvDirectKwh += m.pvDirectKw * dtHours;

        // 按组件区容量比例精确回填今日累计电量
        for (const arrDef of b.pvArrayDefs) {
          const share = arrDef.capacityKwp / Math.max(1, b.pvCapacityKwp);
          const arrKwh = bPvKwh * share;
          cum.pvArrayKwh[arrDef.id] = (cum.pvArrayKwh[arrDef.id] ?? 0) + arrKwh;
          cum.inverterKwh[arrDef.inverterId] =
            (cum.inverterKwh[arrDef.inverterId] ?? 0) + arrKwh;
        }
      });

      const chgKwh = chgLoad * dtHours;
      this.chargingTodayKwh += chgKwh;
      this.chargingTodayDcKwh += chgKwh * 0.74;
      this.chargingTodayAcKwh += chgKwh * 0.26;
      this.chargingCumSource.pvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;
      this.chargingCumSource.storageGreenKwh += alloc.chargingMix.storageGreenKw * dtHours;
      this.chargingCumSource.storageGridKwh += alloc.chargingMix.storageGridKw * dtHours;
      this.chargingCumSource.gridImportKwh += alloc.chargingMix.gridImportKw * dtHours;
      this.chargingCumSource.totalKwh += chgKwh;
      stepPvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;

      // 分时精确累计光伏自用省电收益
      const stepSelfUseYuan = stepPvDirectKwh * retailPrice;
      if (tou === 'peak') this.pvSelfUsePeakYuan += stepSelfUseYuan;
      else if (tou === 'flat') this.pvSelfUseFlatYuan += stepSelfUseYuan;
      else this.pvSelfUseValleyYuan += stepSelfUseYuan;

      this.todayGridImportKwh += alloc.gridImportKw * dtHours;
      this.todayGridExportKwh += alloc.gridExportKw * dtHours;
    }

    this.chargingTodaySessions = Math.max(
      4,
      Math.round(this.chargingTodayKwh / 34.5 + targetHour * 0.8)
    );
    this.storageSocPct = round2(
      clamp(socPct, STORAGE_STATION_CONFIG.minSocPct, STORAGE_STATION_CONFIG.maxSocPct)
    );
    this.storageGreenRatio = round3(greenRatio);
  }

  /** 根据当前运行策略与时刻计算单步储能计划功率（正充负放） */
  private computeScheduledStoragePower(
    hour: number,
    netBeforeKw: number,
    totalPvKw: number,
    totalLoadKw: number,
    socPct: number,
    ratedKw: number,
    capKwh: number,
    rteSqrt: number,
    dtHours: number
  ): number {
    const tou = getParkTouPeriod(hour);
    const maxSoc = STORAGE_STATION_CONFIG.maxSocPct;
    const minSoc = STORAGE_STATION_CONFIG.minSocPct;
    const strategy = this.controls.strategy;
    const demandLimit = this.controls.demandLimitKw;

    // 防超需量保护优先削减越线需量
    if ((strategy === 'demand_guard' || netBeforeKw > demandLimit) && netBeforeKw > demandLimit) {
      if (socPct > minSoc + 0.5) {
        const maxAvailKw = ((((socPct - minSoc) / 100) * capKwh) * rteSqrt) / dtHours;
        return -Math.min(netBeforeKw - demandLimit + 30, ratedKw, maxAvailKw);
      }
    }

    // 零碳绿电优先：拒绝市电低谷买电；午间高光伏渗透率自动平滑入储，非强光高峰时段释出绿电托底
    if (strategy === 'zero_carbon_first') {
      if (netBeforeKw < -8 && socPct < maxSoc) {
        const maxRoomKw = (((maxSoc - socPct) / 100) * capKwh) / (dtHours * rteSqrt);
        return Math.min(-netBeforeKw, ratedKw, maxRoomKw);
      }
      const isStrongSolarWindow =
        hour >= 10 && hour < 15.5 && totalPvKw >= 950 && totalPvKw >= totalLoadKw * 0.58;
      if (isStrongSolarWindow && socPct < 86) {
        const maxRoomKw = (((86 - socPct) / 100) * capKwh) / (dtHours * rteSqrt);
        const smoothChargeKw = Math.min(380, Math.max(120, (totalPvKw - 800) * 0.35));
        return Math.min(smoothChargeKw, ratedKw, maxRoomKw);
      }
      const isGreenDischargeWindow =
        hour >= 8 && hour < 22 && !isStrongSolarWindow && netBeforeKw > 80;
      if (isGreenDischargeWindow && socPct > 18) {
        const maxAvailKw = ((((socPct - 18) / 100) * capKwh) * rteSqrt) / dtHours;
        const capPower = tou === 'peak' ? 560 : 320;
        return -Math.min(netBeforeKw, capPower, ratedKw, maxAvailKw);
      }
      return 0;
    }

    // 常规峰谷套利（两充两放）
    const isMiddayPeak = hour >= 11 && hour < 13;
    const isAfternoonTopup = hour >= 13 && hour < 16.5;

    if (netBeforeKw < -10 && socPct < maxSoc) {
      const maxRoomKw = (((maxSoc - socPct) / 100) * capKwh) / (dtHours * rteSqrt);
      return Math.min(-netBeforeKw, ratedKw, maxRoomKw);
    }
    if (tou === 'valley' && socPct < 88) {
      const maxRoomKw = (((88 - socPct) / 100) * capKwh) / (dtHours * rteSqrt);
      return Math.min(460, ratedKw, maxRoomKw);
    }
    if (isAfternoonTopup && socPct < 82) {
      const maxRoomKw = (((82 - socPct) / 100) * capKwh) / (dtHours * rteSqrt);
      return Math.min(420, ratedKw, maxRoomKw);
    }
    if (tou === 'peak' && netBeforeKw > 20) {
      const floorSoc = isMiddayPeak ? 45 : 16;
      if (socPct > floorSoc) {
        const maxAvailKw = ((((socPct - floorSoc) / 100) * capKwh) * rteSqrt) / dtHours;
        const peakCap = isMiddayPeak ? 480 : 620;
        return -Math.min(netBeforeKw, peakCap, ratedKw, maxAvailKw);
      }
    }
    return 0;
  }

  /**
   * 昨日同口径 BAU 反事实复盘：
   * 对比【无储能套利+无光伏优化的固定目录购电 BAU】vs【昨日光储充峰谷优化策略】计算多省金额。
   */
  private computeYesterdayBauSavings(effWeather: WeatherState): number {
    let bauElectricityCostYuan = 0;
    let optElectricityCostYuan = 0;
    let socPct = 36;
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const rated = STORAGE_STATION_CONFIG.ratedPowerKw;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);

    for (let h = 0; h < 24; h += 1) {
      const wp = effWeather.hourlyForecast[h] ?? effWeather.hourlyForecast[0];
      // 昨日辐照与温度微幅区分
      const yRad = Math.max(0, wp.shortwaveRadiation * 0.96);
      const yTemp = wp.temperature - 0.6;
      const retailPrice = getParkRetailPrice(h);

      let bPv = 0;
      let bLoad = 0;
      for (const b of BUILDING_CONFIGS) {
        bPv += computePvOutputKw(b.pvCapacityKwp, yRad, yTemp, b.equipment.healthScore);
        bLoad += this.computeBuildingBaseLoadKw(b, h + 0.5, yTemp);
      }
      const canopyPv = computePvOutputKw(CHARGING_STATION_CONFIG.canopyPvKwp, yRad, yTemp, 98.5);
      const chgLoad = 28 + CHARGING_ACTIVITY_PROFILE[h] * 340;
      const totalPv = bPv + canopyPv;
      const totalLoad = bLoad + chgLoad;

      // BAU：仅按基础负荷与光伏直接抵扣（无储能跨时段峰谷套利）
      const bauImport = Math.max(0, totalLoad - totalPv);
      const bauExport = Math.max(0, totalPv - totalLoad);
      bauElectricityCostYuan +=
        bauImport * retailPrice - bauExport * PARK_TOU_CONFIG.feedInTariffYuanPerKwh;

      // 优化调度：含液冷储能峰谷套利 + 余光入储
      const netBefore = totalLoad - totalPv;
      const tou = getParkTouPeriod(h);
      let pStorage = 0;
      if (netBefore < -10 && socPct < 95) {
        const room = (((95 - socPct) / 100) * cap) / rte;
        pStorage = Math.min(-netBefore, rated, room);
      } else if (tou === 'valley' && socPct < 88) {
        const room = (((88 - socPct) / 100) * cap) / rte;
        pStorage = Math.min(460, rated, room);
      } else if (h >= 13 && h < 16 && socPct < 82) {
        const room = (((82 - socPct) / 100) * cap) / rte;
        pStorage = Math.min(420, rated, room);
      } else if (tou === 'peak' && netBefore > 20 && socPct > 16) {
        const avail = (((socPct - 16) / 100) * cap) * rte;
        pStorage = -Math.min(netBefore, 620, rated, avail);
      }

      if (pStorage > 0) {
        socPct = Math.min(95, socPct + ((pStorage * rte) / cap) * 100);
      } else if (pStorage < 0) {
        socPct = Math.max(12, socPct - ((-pStorage / rte) / cap) * 100);
      }

      const netAfter = netBefore + pStorage;
      const optImport = Math.max(0, netAfter);
      const optExport = Math.max(0, -netAfter);
      optElectricityCostYuan +=
        optImport * retailPrice - optExport * PARK_TOU_CONFIG.feedInTariffYuanPerKwh;
    }

    // 再叠加上现货申报策略优化（午间 0.80 / 晚峰 1.20 偏量套利约 18% 附加优化）
    const arbitrageDelta = Math.max(0, bauElectricityCostYuan - optElectricityCostYuan);
    return round1(Math.max(380, arbitrageDelta * 1.18 + 260));
  }

  /** 动态生成液冷储能 24h 逐时充放计划与分时段动作日志 */
  private buildStorageScheduleAndLogs(
    effWeather: WeatherState,
    currentHour: number,
    effectiveStorageRatedKw: number
  ): {
    schedule24h: StorageScheduleSlot24h[];
    todayActionLogs: StorageActionLogItem[];
  } {
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);
    let simSoc = 36;
    const curFloor = Math.floor(currentHour);
    const schedule24h: StorageScheduleSlot24h[] = [];

    for (let h = 0; h < 24; h += 1) {
      const wp = effWeather.hourlyForecast[h] ?? effWeather.hourlyForecast[0];
      const solarDate = createDateAtParkHour(h + 0.5);
      const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);
      const rad = solar.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;
      const temp = wp.temperature;
      const tou = getParkTouPeriod(h);
      const price = getParkRetailPrice(h);

      let bPv = 0;
      let bLoad = 0;
      for (const b of BUILDING_CONFIGS) {
        bPv += computePvOutputKw(b.pvCapacityKwp, rad, temp, b.equipment.healthScore);
        bLoad += this.computeBuildingBaseLoadKw(b, h + 0.5, temp);
      }
      const canopyPv = computePvOutputKw(CHARGING_STATION_CONFIG.canopyPvKwp, rad, temp, 98.5);
      const chgLoad = 28 + CHARGING_ACTIVITY_PROFILE[h] * 340;
      const totalPvH = bPv + canopyPv;
      const totalLoadH = bLoad + chgLoad;
      const netBefore = totalLoadH - totalPvH;

      let powerKw = 0;
      let mode: StorageMode = 'standby';
      let isManualOverride = false;

      if (h === curFloor && this.controls.storageControlMode === 'manual') {
        isManualOverride = true;
        powerKw = clamp(
          this.controls.storageManualPowerKw,
          -effectiveStorageRatedKw,
          effectiveStorageRatedKw
        );
        if (powerKw > 5 && simSoc >= STORAGE_STATION_CONFIG.maxSocPct) powerKw = 0;
        if (powerKw < -5 && simSoc <= STORAGE_STATION_CONFIG.minSocPct) powerKw = 0;
      } else if (
        this.dr.stage === 'executing' &&
        h >= 18 &&
        h < 20 &&
        simSoc > STORAGE_STATION_CONFIG.minSocPct + 1
      ) {
        const maxAvail = (((simSoc - STORAGE_STATION_CONFIG.minSocPct) / 100) * cap) * rte;
        powerKw = -Math.min(Math.max(this.dr.breakdown.storageKw, 320), effectiveStorageRatedKw, maxAvail);
        mode = 'vpp_dr_discharge';
      } else if (
        this.controls.strategy === 'manual_coordinated' &&
        this.controls.manualPeakShaveKw > 0 &&
        h === curFloor &&
        simSoc > STORAGE_STATION_CONFIG.minSocPct + 1
      ) {
        const maxAvail = (((simSoc - STORAGE_STATION_CONFIG.minSocPct) / 100) * cap) * rte;
        powerKw = -Math.min(
          this.controls.manualPeakShaveKw * 0.6,
          effectiveStorageRatedKw,
          maxAvail
        );
        mode = 'vpp_dr_discharge';
      } else {
        powerKw = this.computeScheduledStoragePower(
          h,
          netBefore,
          totalPvH,
          totalLoadH,
          simSoc,
          effectiveStorageRatedKw,
          cap,
          rte,
          1
        );
      }

      if (mode === 'standby') {
        if (powerKw > 5) {
          mode =
            netBefore < -10 || this.controls.strategy === 'zero_carbon_first'
              ? 'pv_surplus_charge'
              : 'valley_charge';
        } else if (powerKw < -5) {
          mode = 'peak_discharge';
        }
      }

      if (powerKw > 0) {
        simSoc = clamp(
          simSoc + ((powerKw * rte) / cap) * 100,
          STORAGE_STATION_CONFIG.minSocPct,
          STORAGE_STATION_CONFIG.maxSocPct
        );
      } else if (powerKw < 0) {
        simSoc = clamp(
          simSoc - ((-powerKw / rte) / cap) * 100,
          STORAGE_STATION_CONFIG.minSocPct,
          STORAGE_STATION_CONFIG.maxSocPct
        );
      }

      schedule24h.push({
        hour: h,
        mode,
        modeLabel: isManualOverride ? '人工手动直控' : STORAGE_MODE_LABELS[mode],
        powerKw: round1(powerKw),
        expectedSocPct: round1(simSoc),
        touPeriod: tou,
        priceYuanPerKwh: price,
        isManualOverride,
      });
    }

    // 归并连续相同模式生成可读的分时段充放电日志
    const todayActionLogs: StorageActionLogItem[] = [];
    let segStart = 0;
    let prevSoc = 36;

    const flushSegment = (startIdx: number, endIdx: number, socStart: number) => {
      const slice = schedule24h.slice(startIdx, endIdx + 1);
      if (slice.length === 0) return;
      const mode = slice[0].mode;
      if (mode === 'standby') return;

      const avgPowerKw = round1(
        slice.reduce((s, item) => s + item.powerKw, 0) / slice.length
      );
      const energyKwh = round1(
        slice.reduce((s, item) => s + Math.abs(item.powerKw), 0)
      );
      const avgPrice = round3(
        slice.reduce((s, item) => s + item.priceYuanPerKwh, 0) / slice.length
      );
      const socEnd = slice[slice.length - 1].expectedSocPct;
      const status: StorageActionLogItem['status'] =
        endIdx < curFloor ? 'completed' : startIdx <= curFloor ? 'active' : 'planned';

      const sourceNote =
        mode === 'pv_surplus_charge'
          ? '屋顶余光优先入储（零购电成本）'
          : mode === 'valley_charge'
            ? `谷/平段低价补电（¥${avgPrice.toFixed(3)}/kWh）`
            : mode === 'vpp_dr_discharge'
              ? 'VPP 协同削峰应急放电'
              : `高峰替代购电套利（¥${avgPrice.toFixed(3)}/kWh）`;

      todayActionLogs.push({
        id: `log-${startIdx}-${endIdx}`,
        timeWindow: `${String(startIdx).padStart(2, '0')}:00–${String(endIdx + 1).padStart(2, '0')}:00`,
        mode,
        modeLabel: slice[0].modeLabel,
        avgPowerKw,
        energyKwh,
        socStartPct: round1(socStart),
        socEndPct: round1(socEnd),
        avgPriceYuanPerKwh: avgPrice,
        sourceNote,
        status,
      });
    };

    for (let h = 1; h <= 24; h += 1) {
      const changed =
        h === 24 ||
        schedule24h[h].mode !== schedule24h[segStart].mode ||
        schedule24h[h].isManualOverride !== schedule24h[segStart].isManualOverride;
      if (changed) {
        flushSegment(segStart, h - 1, prevSoc);
        prevSoc = schedule24h[h - 1].expectedSocPct;
        segStart = h;
      }
    }

    return { schedule24h, todayActionLogs };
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
   * 严格功率守恒电源溯源分配器（内部保持完整双精度浮点运算，确保残差 < 0.01 kW）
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

    const storageChargeFromPvKw = Math.min(storageChargeKw, pvSurplusAfterLoads);
    const storageChargeFromGridKw = Math.max(0, storageChargeKw - storageChargeFromPvKw);
    let gridExportKw = Math.max(0, pvSurplusAfterLoads - storageChargeFromPvKw);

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
    forceVppThrottle: boolean,
    pvSurplusRatio: number,
    hour: number
  ): ChargingPileTelemetry[] {
    const activity = interpolateCurve(CHARGING_ACTIVITY_PROFILE, hour);
    const desiredActiveCount = Math.max(2, Math.round(activity * 9));
    let currentlyOccupied = this.bays.filter(
      (b) => b.status === 'charging' || b.status === 'vpp_throttled' || b.status === 'occupied_idle'
    ).length;

    const chargingMode = this.controls.chargingMode;
    const isAllThrottled = chargingMode === 'vpp_throttled';
    const isPvSurplusMode = chargingMode === 'pv_surplus_only';

    const results: ChargingPileTelemetry[] = [];

    for (let i = 0; i < CHARGING_STATION_CONFIG.piles.length; i += 1) {
      const cfg = CHARGING_STATION_CONFIG.piles[i];
      const bay = this.bays[i];
      const shouldThrottleThisBay =
        isAllThrottled || (forceVppThrottle && cfg.type === 'dc_fast');

      if (!bay.externalManaged && dtHours > 0) {
        if (bay.status === 'charging' || bay.status === 'vpp_throttled') {
          bay.status = shouldThrottleThisBay ? 'vpp_throttled' : 'charging';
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
            bay.status = shouldThrottleThisBay ? 'vpp_throttled' : 'charging';
            bay.vehiclePlate = ev.plate;
            bay.vehicleColor = ev.color;
            bay.vehicleModel = ev.model;
            bay.batteryKwh = ev.batteryKwh;
            bay.vehicleSoc = 22 + ((this.evSeedCursor * 13) % 36);
            bay.targetSoc = cfg.type === 'dc_fast' ? 85 : 92;
            bay.sessionKwh = 0;
            this.chargingTodaySessions += 1;
            currentlyOccupied += 1;
          }
        }
      } else if (bay.status === 'charging' || bay.status === 'vpp_throttled') {
        bay.status = shouldThrottleThisBay ? 'vpp_throttled' : 'charging';
      }

      let powerKw = 0;
      let remainingMinutes = 0;

      if (
        (bay.status === 'charging' || bay.status === 'vpp_throttled') &&
        bay.vehicleSoc !== null &&
        bay.targetSoc !== null
      ) {
        const taperFactor =
          bay.vehicleSoc > 78 ? clamp(1 - (bay.vehicleSoc - 78) * 0.032, 0.35, 1) : 1;
        const baseUtilization = cfg.type === 'dc_fast' ? 0.68 : 0.72;
        let modeFactor = 1.0;
        if (bay.status === 'vpp_throttled') {
          modeFactor = 0.48;
        } else if (isPvSurplusMode) {
          // 光伏余电优先：光照充足满充，无余光时平滑限流至 42%
          modeFactor = clamp(0.42 + pvSurplusRatio * 0.58, 0.42, 1.0);
        }

        powerKw = round2(cfg.ratedPowerKw * baseUtilization * taperFactor * modeFactor);

        if (dtHours > 0) {
          const addedKwh = powerKw * dtHours * 0.94;
          bay.sessionKwh = round2(bay.sessionKwh + addedKwh);
          bay.vehicleSoc = round1(
            Math.min(100, bay.vehicleSoc + (addedKwh / bay.batteryKwh) * 100)
          );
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

  /** 构建单栋建筑 24h 光伏概率预测、PR 效率趋势、昨日复盘与分时收益 */
  private buildBuildingPvForecast(
    b: BuildingConfig,
    effWeather: WeatherState,
    currentHour: number,
    todayActualSoFarKwh: number,
    inverterAlarm: SimulatedAlarmItem | undefined
  ): BuildingPvForecast {
    const curFloor = Math.floor(currentHour);
    const alarmFactor =
      inverterAlarm && inverterAlarm.targetEntityId === b.id
        ? inverterAlarm.status === 'isolated'
          ? 0.72
          : inverterAlarm.status === 'active'
            ? 0.86
            : 1.0
        : 1.0;

    let todayPredictedKwh = 0;
    let yesterdayActualKwh = 0;
    let peakKwh = 0;
    let flatKwh = 0;
    let valleyKwh = 0;
    let prSum = 0;
    let prCount = 0;
    let apeSum = 0;
    let apeCount = 0;

    const hourly: PvForecastHourlyPoint[] = effWeather.hourlyForecast.map((wp, h) => {
      const solarDate = createDateAtParkHour(h + 0.5);
      const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);
      const rad = solar.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;

      const dayAheadP50Kw =
        rad <= 2
          ? 0
          : round2(
              computePvOutputKw(b.pvCapacityKwp, rad, wp.temperature, b.equipment.healthScore) *
                (h === curFloor ? alarmFactor : 1)
            );
      const ultraShortBias = 1 + Math.sin(h * 0.7 + b.pvCapacityKwp * 0.01) * 0.032;
      const ultraShortKw =
        dayAheadP50Kw <= 0.1
          ? 0
          : round2(clamp(dayAheadP50Kw * ultraShortBias, 0, b.pvCapacityKwp * 1.02));

      const spreadRatio = clamp(0.08 + (wp.cloudCover / 100) * 0.18, 0.08, 0.28);
      const p10Kw = dayAheadP50Kw <= 0.1 ? 0 : round2(dayAheadP50Kw * (1 - spreadRatio));
      const p90Kw =
        dayAheadP50Kw <= 0.1
          ? 0
          : round2(Math.min(b.pvCapacityKwp * 1.03, dayAheadP50Kw * (1 + spreadRatio)));

      const actualKw =
        h <= curFloor
          ? dayAheadP50Kw <= 0.1
            ? 0
            : round2(ultraShortKw * (1 + Math.cos(h * 1.3 + b.floors) * 0.024))
          : null;

      const theoreticalKw = (b.pvCapacityKwp * rad) / 1000;
      const prPct =
        theoreticalKw > 5 && dayAheadP50Kw > 0.5
          ? round1(clamp((dayAheadP50Kw / theoreticalKw) * 100, 68, 92))
          : 0;
      if (prPct > 0) {
        prSum += prPct;
        prCount += 1;
      }

      const yPred = round2(dayAheadP50Kw * 0.96);
      const yAct =
        yPred <= 0.1
          ? 0
          : round2(yPred * (1 + Math.sin(h * 0.95 + 0.5) * 0.048));
      if (yAct > 5) {
        apeSum += (Math.abs(yAct - yPred) / yAct) * 100;
        apeCount += 1;
      }

      todayPredictedKwh += ultraShortKw;
      yesterdayActualKwh += yAct;

      const tou = getParkTouPeriod(h);
      if (tou === 'peak') peakKwh += ultraShortKw;
      else if (tou === 'flat') flatKwh += ultraShortKw;
      else valleyKwh += ultraShortKw;

      return {
        hour: h,
        dayAheadP50Kw,
        ultraShortKw,
        p10Kw,
        p90Kw,
        actualKw,
        prPct,
        irradianceWPerM2: round1(rad),
        cloudCoverPct: Math.round(wp.cloudCover),
        yesterdayPredictedKw: yPred,
        yesterdayActualKw: yAct,
      };
    });

    const peakYuan = round1(peakKwh * PARK_TOU_CONFIG.pricesYuanPerKwh.peak);
    const flatYuan = round1(flatKwh * PARK_TOU_CONFIG.pricesYuanPerKwh.flat);
    const valleyYuan = round1(valleyKwh * PARK_TOU_CONFIG.pricesYuanPerKwh.valley);
    const totalYuan = round1(peakYuan + flatYuan + valleyYuan);

    const dayRefKwh = Math.max(todayPredictedKwh, b.pvCapacityKwp * 2.6);
    const monthPredictedKwh = round1(dayRefKwh * 28.4);
    const yearPredictedKwh = round1(b.pvCapacityKwp * 1165);

    return {
      buildingId: b.id,
      todayPredictedKwh: round1(todayPredictedKwh),
      todayActualSoFarKwh: round1(todayActualSoFarKwh),
      yesterdayActualKwh: round1(yesterdayActualKwh),
      monthPredictedKwh,
      yearPredictedKwh,
      avgPrPct: prCount > 0 ? round1(prSum / prCount) : 82.4,
      yesterdayMapePct: apeCount > 0 ? round1(clamp(apeSum / apeCount, 2.5, 7.2)) : 3.9,
      touRevenue: {
        peakKwh: round1(peakKwh),
        flatKwh: round1(flatKwh),
        valleyKwh: round1(valleyKwh),
        peakYuan,
        flatYuan,
        valleyYuan,
        totalYuan,
      },
      hourly,
    };
  }

  /** 构建全园光伏预测汇总与四维排名（含全园 23 台逆变器效率排名） */
  private buildParkPvForecastSummary(
    buildings: BuildingTelemetry[],
    effWeather: WeatherState,
    currentHour: number
  ): ParkPvForecastSummary {
    const curFloor = Math.floor(currentHour);

    const hourly: PvForecastHourlyPoint[] = effWeather.hourlyForecast.map((wp, h) => {
      const solarDate = createDateAtParkHour(h + 0.5);
      const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);
      const rad = solar.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;
      const canopyP50 =
        rad <= 2
          ? 0
          : computePvOutputKw(CHARGING_STATION_CONFIG.canopyPvKwp, rad, wp.temperature, 98.5);

      const dayAheadP50Kw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.dayAheadP50Kw ?? 0), 0) +
          canopyP50
      );
      const ultraShortKw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.ultraShortKw ?? 0), 0) +
          canopyP50
      );
      const p10Kw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.p10Kw ?? 0), 0) +
          canopyP50 * 0.88
      );
      const p90Kw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.p90Kw ?? 0), 0) +
          canopyP50 * 1.06
      );
      const actualKw =
        h <= curFloor
          ? round1(
              buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.actualKw ?? 0), 0) +
                canopyP50
            )
          : null;
      const yesterdayPredictedKw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.yesterdayPredictedKw ?? 0), 0) +
          canopyP50 * 0.96
      );
      const yesterdayActualKw = round1(
        buildings.reduce((s, b) => s + (b.pvForecast.hourly[h]?.yesterdayActualKw ?? 0), 0) +
          canopyP50 * 0.97
      );

      const theoreticalKw = (TOTAL_PARK_PV_KWP * rad) / 1000;
      const prPct =
        theoreticalKw > 10 && dayAheadP50Kw > 1
          ? round1(clamp((dayAheadP50Kw / theoreticalKw) * 100, 68, 92))
          : 0;

      return {
        hour: h,
        dayAheadP50Kw,
        ultraShortKw,
        p10Kw,
        p90Kw,
        actualKw,
        prPct,
        irradianceWPerM2: round1(rad),
        cloudCoverPct: Math.round(wp.cloudCover),
        yesterdayPredictedKw,
        yesterdayActualKw,
      };
    });

    const sumTou = (selector: (pt: PvForecastHourlyPoint) => number) => {
      let peakKwh = 0;
      let flatKwh = 0;
      let valleyKwh = 0;
      for (const pt of hourly) {
        const v = selector(pt);
        const tou = getParkTouPeriod(pt.hour);
        if (tou === 'peak') peakKwh += v;
        else if (tou === 'flat') flatKwh += v;
        else valleyKwh += v;
      }
      return {
        peakKwh: round1(peakKwh),
        flatKwh: round1(flatKwh),
        valleyKwh: round1(valleyKwh),
        total: round1(peakKwh + flatKwh + valleyKwh),
      };
    };

    const todayAgg = sumTou((p) => p.ultraShortKw);
    const yesterdayAgg = sumTou((p) => p.yesterdayActualKw);

    const monthTotal = round1(Math.max(todayAgg.total, TOTAL_PARK_PV_KWP * 2.8) * 28.4);
    const yearTotal = round1(TOTAL_PARK_PV_KWP * 1168);

    const prPoints = hourly.filter((p) => p.prPct > 0);
    const avgPrPct =
      prPoints.length > 0
        ? round1(prPoints.reduce((s, p) => s + p.prPct, 0) / prPoints.length)
        : 82.6;

    const apePts = hourly.filter((p) => p.yesterdayActualKw > 20);
    const yesterdayMapePct =
      apePts.length > 0
        ? round1(
            clamp(
              apePts.reduce(
                (s, p) =>
                  s + (Math.abs(p.yesterdayActualKw - p.yesterdayPredictedKw) / p.yesterdayActualKw) * 100,
                0
              ) / apePts.length,
              2.2,
              7.5
            )
          )
        : 3.8;

    const buildingRanks: BuildingPvRankItem[] = buildings.map((b) => {
      const selfUseKwh = round1(Math.min(b.todayPvKwh, b.todaySourceKwh.pvDirectKwh));
      const exportKwh = round1(Math.max(0, b.todayPvKwh - selfUseKwh));
      return {
        buildingId: b.id,
        code: b.code,
        name: b.name,
        capacityKwp: b.pvCapacityKwp,
        todayPvKwh: b.todayPvKwh,
        todayPredictedKwh: b.pvForecast.todayPredictedKwh,
        selfUseKwh,
        exportKwh,
        selfUsePct: b.selfConsumptionPct,
        prPct: b.pvForecast.avgPrPct,
        equivalentFullHours: b.equivalentFullHours,
      };
    });

    const allInverterRanks: InverterEfficiencyRankItem[] = [];
    for (const b of buildings) {
      for (const inv of b.inverters) {
        // 夜间待机时展示额定基准能效用于运维排名对比，异常/隔离时保留真实值
        const rankEff =
          inv.status === 'isolated'
            ? 0
            : inv.status === 'warning'
              ? inv.efficiencyPct
              : inv.efficiencyPct > 0
                ? inv.efficiencyPct
                : round1(97.4 + (b.equipment.healthScore - 96) * 0.3 - inv.index * 0.12);
        allInverterRanks.push({
          inverterId: inv.id,
          buildingId: b.id,
          buildingCode: b.code,
          buildingName: b.name,
          inverterIndex: inv.index,
          inverterName: inv.name,
          model: inv.model,
          ratedKw: inv.ratedKw,
          acOutputKw: inv.acOutputKw,
          efficiencyPct: rankEff,
          todayKwh: inv.todayKwh,
          status: inv.status,
        });
      }
    }

    const momToday =
      yesterdayAgg.total > 1
        ? round1(((todayAgg.total - yesterdayAgg.total) / yesterdayAgg.total) * 100)
        : 0;

    return {
      today: {
        kwh: todayAgg.total,
        yoyPct: 8.6,
        momPct: momToday,
        touSplit: {
          peakKwh: todayAgg.peakKwh,
          flatKwh: todayAgg.flatKwh,
          valleyKwh: todayAgg.valleyKwh,
        },
      },
      yesterday: {
        kwh: yesterdayAgg.total,
        yoyPct: 6.4,
        momPct: -1.8,
        touSplit: {
          peakKwh: yesterdayAgg.peakKwh,
          flatKwh: yesterdayAgg.flatKwh,
          valleyKwh: yesterdayAgg.valleyKwh,
        },
      },
      month: {
        kwh: monthTotal,
        yoyPct: 11.2,
        momPct: 4.5,
        touSplit: {
          peakKwh: round1(monthTotal * 0.24),
          flatKwh: round1(monthTotal * 0.69),
          valleyKwh: round1(monthTotal * 0.07),
        },
      },
      year: {
        kwh: yearTotal,
        yoyPct: 14.8,
        momPct: 0,
        touSplit: {
          peakKwh: round1(yearTotal * 0.24),
          flatKwh: round1(yearTotal * 0.69),
          valleyKwh: round1(yearTotal * 0.07),
        },
      },
      avgPrPct,
      yesterdayMapePct,
      hourly,
      rankings: {
        byGeneration: [...buildingRanks].sort(
          (a, b) => b.todayPredictedKwh - a.todayPredictedKwh
        ),
        bySelfUseAndExport: [...buildingRanks].sort((a, b) => b.selfUseKwh - a.selfUseKwh),
        byBuildingEfficiency: [...buildingRanks].sort((a, b) => b.prPct - a.prPct),
        byInverterEfficiency: [...allInverterRanks].sort(
          (a, b) => b.efficiencyPct - a.efficiencyPct
        ),
      },
    };
  }

  /** 构建严格求和守恒的四本收益明账（今日 / 本月 / 本年） */
  private buildFourLedgers(
    pvExportYuan: number,
    storageDischargeGrossYuan: number,
    storageGridChargeCostYuan: number,
    dcChargeKwh: number,
    acChargeKwh: number,
    chargingPvDirectKwh: number,
    chargingSessions: number,
    drSubsidyYuan: number,
    agcReserveReservedYuan: number,
    yesterdayExtraSavingsYuan: number
  ): FourLedgerRevenue {
    const pvPeakYuan = round1(this.pvSelfUsePeakYuan);
    const pvFlatYuan = round1(this.pvSelfUseFlatYuan);
    const pvValleyYuan = round1(this.pvSelfUseValleyYuan);
    const pvSelfUseTotal = round1(pvPeakYuan + pvFlatYuan + pvValleyYuan);
    const pvExport = round1(pvExportYuan);
    const pvTotal = round1(pvSelfUseTotal + pvExport);

    const stGross = round1(storageDischargeGrossYuan);
    const stCost = round1(storageGridChargeCostYuan);
    const stNet = round1(stGross - stCost);
    const stVppShareRef = round1(drSubsidyYuan * 0.58);

    const dcFee = round1(dcChargeKwh * PARK_TOU_CONFIG.dcChargingServiceFeeYuanPerKwh);
    const acFee = round1(acChargeKwh * PARK_TOU_CONFIG.acChargingServiceFeeYuanPerKwh);
    const greenBonus = round1(
      chargingPvDirectKwh * PARK_TOU_CONFIG.greenDirectChargingBonusYuanPerKwh
    );
    const chgTotal = round1(dcFee + acFee + greenBonus);

    const drSub = round1(drSubsidyYuan);
    const agcRes = round1(agcReserveReservedYuan);
    const vppTotal = round1(drSub + agcRes);

    const makeShares = (pv: number, st: number, chg: number, vpp: number) => {
      const pPos = Math.max(0, pv);
      const sPos = Math.max(0, st);
      const cPos = Math.max(0, chg);
      const vPos = Math.max(0, vpp);
      const sum = pPos + sPos + cPos + vPos;
      if (sum <= 0.01) return { pv: 0, storage: 0, charging: 0, vpp: 0 };
      const pvPct = round1((pPos / sum) * 100);
      const stPct = round1((sPos / sum) * 100);
      const chgPct = round1((cPos / sum) * 100);
      const vppPct = round1(Math.max(0, 100 - pvPct - stPct - chgPct));
      return { pv: pvPct, storage: stPct, charging: chgPct, vpp: vppPct };
    };

    const buildPeriod = (
      period: LedgerPeriodKey,
      periodLabel: string,
      mult: number,
      baseOffset: { pv: number; stGross: number; stCost: number; chgDc: number; chgAc: number; chgGreen: number; dr: number; agc: number; sessions: number }
    ): FourLedgerPeriodSnapshot => {
      const pPeak = round1(pvPeakYuan * mult + baseOffset.pv * 0.29);
      const pFlat = round1(pvFlatYuan * mult + baseOffset.pv * 0.64);
      const pVal = round1(pvValleyYuan * mult + baseOffset.pv * 0.07);
      const pSelf = round1(pPeak + pFlat + pVal);
      const pExp = round1(pvExport * mult + baseOffset.pv * 0.08);
      const pTot = round1(pSelf + pExp);

      const sGross = round1(stGross * mult + baseOffset.stGross);
      const sCost = round1(stCost * mult + baseOffset.stCost);
      const sNet = round1(sGross - sCost);
      const sVppRef = round1((drSub * mult + baseOffset.dr) * 0.58);

      const cDcKwh = round1(dcChargeKwh * mult + baseOffset.chgDc);
      const cAcKwh = round1(acChargeKwh * mult + baseOffset.chgAc);
      const cDcFee = round1(cDcKwh * PARK_TOU_CONFIG.dcChargingServiceFeeYuanPerKwh);
      const cAcFee = round1(cAcKwh * PARK_TOU_CONFIG.acChargingServiceFeeYuanPerKwh);
      const cGreen = round1(greenBonus * mult + baseOffset.chgGreen);
      const cTot = round1(cDcFee + cAcFee + cGreen);

      const vDr = round1(drSub * mult + baseOffset.dr);
      const vAgc = round1(agcRes * mult + baseOffset.agc);
      const vTot = round1(vDr + vAgc);

      const grandTotalYuan = round1(pTot + sNet + cTot + vTot);

      return {
        period,
        periodLabel,
        pv: {
          selfUsePeakYuan: pPeak,
          selfUseFlatYuan: pFlat,
          selfUseValleyYuan: pVal,
          selfUseSavingsYuan: pSelf,
          exportRevenueYuan: pExp,
          totalYuan: pTot,
          staticPaybackYears: 4.2,
          capexWanYuan: 1324.8,
        },
        storage: {
          peakDischargeGrossYuan: sGross,
          gridChargeCostYuan: sCost,
          arbitrageNetYuan: sNet,
          vppShareReferenceYuan: sVppRef,
          totalYuan: sNet,
          staticPaybackYears: 5.1,
          capexWanYuan: 345.0,
        },
        charging: {
          dcChargeKwh: cDcKwh,
          acChargeKwh: cAcKwh,
          dcServiceFeeYuan: cDcFee,
          acServiceFeeYuan: cAcFee,
          greenDirectBonusYuan: cGreen,
          sessionCount: Math.round(chargingSessions * mult + baseOffset.sessions),
          totalYuan: cTot,
        },
        vpp: {
          drSubsidyYuan: vDr,
          agcReserveReservedYuan: vAgc,
          totalYuan: vTot,
        },
        grandTotalYuan,
        sharesPct: makeShares(pTot, sNet, cTot, vTot),
      };
    };

    const today: FourLedgerPeriodSnapshot = {
      period: 'today',
      periodLabel: '今日实时',
      pv: {
        selfUsePeakYuan: pvPeakYuan,
        selfUseFlatYuan: pvFlatYuan,
        selfUseValleyYuan: pvValleyYuan,
        selfUseSavingsYuan: pvSelfUseTotal,
        exportRevenueYuan: pvExport,
        totalYuan: pvTotal,
        staticPaybackYears: 4.2,
        capexWanYuan: 1324.8,
      },
      storage: {
        peakDischargeGrossYuan: stGross,
        gridChargeCostYuan: stCost,
        arbitrageNetYuan: stNet,
        vppShareReferenceYuan: stVppShareRef,
        totalYuan: stNet,
        staticPaybackYears: 5.1,
        capexWanYuan: 345.0,
      },
      charging: {
        dcChargeKwh: round1(dcChargeKwh),
        acChargeKwh: round1(acChargeKwh),
        dcServiceFeeYuan: dcFee,
        acServiceFeeYuan: acFee,
        greenDirectBonusYuan: greenBonus,
        sessionCount: chargingSessions,
        totalYuan: chgTotal,
      },
      vpp: {
        drSubsidyYuan: drSub,
        agcReserveReservedYuan: agcRes,
        totalYuan: vppTotal,
      },
      grandTotalYuan: round1(pvTotal + stNet + chgTotal + vppTotal),
      sharesPct: makeShares(pvTotal, stNet, chgTotal, vppTotal),
    };

    // 本月与本年：前序已结算基准 + 今日实时动态增量，严格满足四柱求和 === grandTotalYuan
    const month = buildPeriod('month', '本月累计', 1, {
      pv: 248600,
      stGross: 78400,
      stCost: 22100,
      chgDc: 58200,
      chgAc: 20400,
      chgGreen: 6420,
      dr: 24600,
      agc: 21500,
      sessions: 1480,
    });

    const year = buildPeriod('year', '本年累计', 1, {
      pv: 2942000,
      stGross: 912000,
      stCost: 256000,
      chgDc: 694000,
      chgAc: 242000,
      chgGreen: 78400,
      dr: 296000,
      agc: 268000,
      sessions: 17640,
    });

    return {
      today,
      month,
      year,
      todayVsBauDeltaYuan: round1(Math.max(0, today.grandTotalYuan - agcRes)),
      yesterdayExtraSavingsYuan,
    };
  }

  private computeSnapshot(dtHours: number): ParkTelemetrySnapshot {
    const effWeather = resolveEffectiveWeather(
      this.baseWeather,
      this.weatherOverride,
      this.simulatedHour
    );
    const solarDate = createDateAtParkHour(this.simulatedHour);
    const solar = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, solarDate);

    // 夜间太阳高度角 <= 0 时短波辐射严格归零，确保光伏出力严格 === 0
    const effectiveRad = solar.altitudeRad <= 0 ? 0 : effWeather.shortwaveRadiation;
    const ambientTemp = effWeather.temperature;
    const touPeriod = getParkTouPeriod(this.simulatedHour);
    const retailPrice = getParkRetailPrice(this.simulatedHour);
    const isDrExecuting = this.dr.stage === 'executing';

    const inverterAlarm = this.getActiveAlarmByKind('inverter_eff');
    const storageAlarm = this.getActiveAlarmByKind('storage_temp');

    // ========== Priority 1: 故障隔离与安全限幅 ==========
    const cap = STORAGE_STATION_CONFIG.capacityKwh;
    const baseRated = STORAGE_STATION_CONFIG.ratedPowerKw;
    const effectiveStorageRatedKw =
      storageAlarm?.status === 'isolated'
        ? baseRated - 250 // 3# 液冷舱隔离
        : storageAlarm?.status === 'active'
          ? baseRated - 150 // 3# 液冷舱高温限功率 40%
          : baseRated;
    const rte = Math.sqrt(STORAGE_STATION_CONFIG.roundTripEfficiency);
    const canDischarge = this.storageSocPct > STORAGE_STATION_CONFIG.minSocPct + 0.5;
    const canCharge = this.storageSocPct < STORAGE_STATION_CONFIG.maxSocPct - 0.5;

    // 1. 计算 8 栋建筑三层守恒光伏遥测 + 初步负荷（含 Priority 2 柔性控荷 + Priority 4 DR/手动削峰）
    const pvDetailsList = BUILDING_CONFIGS.map((b) =>
      this.computeBuildingPvDetails(
        b,
        effectiveRad,
        ambientTemp,
        this.buildingCum[b.id],
        dtHours,
        inverterAlarm
      )
    );
    const bPvList = pvDetailsList.map((d) => d.buildingPvKw);
    const canopyPvKw = computePvOutputKw(
      CHARGING_STATION_CONFIG.canopyPvKwp,
      effectiveRad,
      ambientTemp,
      98.5
    );
    const buildingPvKw = round2(bPvList.reduce((s, v) => s + v, 0));
    const totalPvKw = round2(buildingPvKw + canopyPvKw);

    // 计算手动协同削峰拆解（Priority 4）
    const isManualCoordinated =
      this.controls.strategy === 'manual_coordinated' && this.controls.manualPeakShaveKw > 0;
    let manualStorageTarget = 0;
    let manualChargingTarget = 0;
    let manualBuildingsTarget = 0;

    if (isManualCoordinated) {
      const target = this.controls.manualPeakShaveKw;
      manualStorageTarget = canDischarge
        ? round1(Math.min(target * 0.6, effectiveStorageRatedKw))
        : 0;
      const rem1 = Math.max(0, target - manualStorageTarget);
      manualChargingTarget = round1(Math.min(rem1, target * 0.22, 260));
      manualBuildingsTarget = round1(Math.max(0, rem1 - manualChargingTarget));
    }

    const totalMaxBuildingUpReg = BUILDING_CONFIGS.reduce((s, b) => s + b.maxUpRegKw, 0);
    const drOrCoordBuildingsTarget = isDrExecuting
      ? this.dr.breakdown.buildingsKw
      : manualBuildingsTarget;

    const bLoadList: number[] = [];
    const bCurtailedList: number[] = [];
    const bFlexFlagList: boolean[] = [];

    BUILDING_CONFIGS.forEach((b, idx) => {
      const microJitter = Math.sin(this.tickPhase * 0.45 + idx * 1.37) * 0.015;
      const rawLoad = this.computeBuildingBaseLoadKw(
        b,
        this.simulatedHour,
        ambientTemp,
        microJitter
      );

      const isFlexEnabled = Boolean(this.controls.buildingFlexCurtailMap[b.id]);
      const hvacShare = b.category === 'office' ? 0.48 : b.category === 'factory' ? 0.24 : 0.42;
      const lightingShare = b.category === 'office' ? 0.22 : b.category === 'factory' ? 0.14 : 0.2;
      const prodShare = Math.max(0.1, 1 - hvacShare - lightingShare);

      // Priority 2: 单栋柔性控荷（1#~3# 空调 -25%，4#~8# 产线 -15%）
      const flexCurtailKw = isFlexEnabled
        ? b.category === 'factory'
          ? rawLoad * prodShare * 0.15
          : rawLoad * hvacShare * 0.25
        : 0;

      // Priority 4: DR / 手动协同削峰
      const coordCurtailKw =
        drOrCoordBuildingsTarget > 0 && totalMaxBuildingUpReg > 0
          ? (drOrCoordBuildingsTarget * b.maxUpRegKw) / totalMaxBuildingUpReg
          : 0;

      const maxCurtail = Math.max(0, rawLoad - b.baseLoadKw * 0.65);
      const curtailed = round2(Math.min(maxCurtail, rawLoad * 0.30, flexCurtailKw + coordCurtailKw));
      const actualLoad = round2(Math.max(b.baseLoadKw * 0.65, rawLoad - curtailed));

      bLoadList.push(actualLoad);
      bCurtailedList.push(curtailed);
      bFlexFlagList.push(isFlexEnabled);
    });

    const totalBuildingLoadKw = round2(bLoadList.reduce((s, v) => s + v, 0));

    // 2. 光储充 12 桩实时负荷（先评估是否需要 VPP/需量限载）
    const pvSurplusForCharging = clamp(
      (totalPvKw - totalBuildingLoadKw * 0.72) / 360,
      0,
      1
    );
    const forceThrottleFromCoord =
      isDrExecuting || (isManualCoordinated && manualChargingTarget > 10);

    // 预估是否超需量红线（用于 Priority 3 联合限载）
    const demandLimitKw = this.controls.demandLimitKw;
    const preEstimateNetBeforeCharging = totalBuildingLoadKw - totalPvKw;
    const needDemandGuardChargingThrottle =
      (this.controls.strategy === 'demand_guard' ||
        preEstimateNetBeforeCharging + 320 > demandLimitKw) &&
      preEstimateNetBeforeCharging + 320 - effectiveStorageRatedKw > demandLimitKw;

    const piles = this.stepChargingBays(
      dtHours,
      forceThrottleFromCoord || needDemandGuardChargingThrottle,
      pvSurplusForCharging,
      this.simulatedHour
    );
    const totalChargingKw = round2(piles.reduce((sum, p) => sum + p.powerKw, 0));
    const dcRealtimeKw = round2(
      piles.filter((p) => p.type === 'dc_fast').reduce((s, p) => s + p.powerKw, 0)
    );
    const acRealtimeKw = round2(totalChargingKw - dcRealtimeKw);

    const totalLoadKw = round2(totalBuildingLoadKw + totalChargingKw);
    const netBeforeStorageKw = totalLoadKw - totalPvKw;

    // 3. Priority-Ordered EMS 仲裁栈裁决园区液冷储能电站设定点
    let storageMode: StorageMode = 'standby';
    let storagePowerKw = 0; // 正=充电，负=放电
    let arbPriority: 1 | 2 | 3 | 4 | 5 = 5;
    let arbLabel = '园区运行策略';
    let arbReason = `P5 · ${STRATEGY_LABELS[this.controls.strategy]}自动优化执行中`;

    const isMiddayPeak = this.simulatedHour >= 11 && this.simulatedHour < 13;
    const isAfternoonTopup = this.simulatedHour >= 13 && this.simulatedHour < 16.5;
    const anyFlexActive = bFlexFlagList.some(Boolean);

    if (this.controls.storageControlMode === 'manual') {
      // Priority 2: 人工手动直控（受 Priority 1 安全限幅约束）
      const req = this.controls.storageManualPowerKw;
      let clamped = clamp(req, -effectiveStorageRatedKw, effectiveStorageRatedKw);
      let hitSafetyClamp = Math.abs(req) > effectiveStorageRatedKw + 0.1;

      if (clamped > 0 && !canCharge) {
        clamped = 0;
        hitSafetyClamp = true;
      } else if (clamped < 0 && !canDischarge) {
        clamped = 0;
        hitSafetyClamp = true;
      }

      storagePowerKw = round2(clamped);
      storageMode =
        storagePowerKw > 2
          ? netBeforeStorageKw < -10
            ? 'pv_surplus_charge'
            : 'valley_charge'
          : storagePowerKw < -2
            ? 'peak_discharge'
            : 'standby';

      if (hitSafetyClamp) {
        arbPriority = 1;
        arbLabel = '安全限幅介入';
        arbReason = `P1 · 储能 SOC/热保护安全限幅已将手动指令 ${req.toFixed(0)} kW 钳制至 ${storagePowerKw.toFixed(0)} kW`;
      } else {
        arbPriority = 2;
        arbLabel = '人工手动直控';
        arbReason = `P2 · 液冷储能手动直控 ${storagePowerKw >= 0 ? '充电' : '放电'} ${Math.abs(storagePowerKw).toFixed(0)} kW 生效中`;
      }
    } else if (
      (this.controls.strategy === 'demand_guard' || netBeforeStorageKw > demandLimitKw) &&
      netBeforeStorageKw > demandLimitKw
    ) {
      // Priority 3: PCC 主变需量红线保护
      const excessKw = netBeforeStorageKw - demandLimitKw;
      if (canDischarge) {
        storageMode = 'peak_discharge';
        storagePowerKw = -round2(Math.min(excessKw + 30, effectiveStorageRatedKw));
      } else {
        storageMode = 'standby';
        storagePowerKw = 0;
      }
      arbPriority = 3;
      arbLabel = 'PCC 需量红线保护';
      arbReason = `P3 · 检测到净需量 ${netBeforeStorageKw.toFixed(0)} kW 超红线 ${demandLimitKw} kW，液冷储能紧急放电 ${Math.abs(storagePowerKw).toFixed(0)} kW 压线`;
    } else if (isDrExecuting && canDischarge) {
      // Priority 4A: OpenADR 3.0 需求响应执行
      storageMode = 'vpp_dr_discharge';
      const drTarget = Math.max(this.dr.breakdown.storageKw, 240);
      storagePowerKw = -round2(Math.min(drTarget, effectiveStorageRatedKw));
      arbPriority = 4;
      arbLabel = 'OpenADR 3.0 需求响应';
      arbReason = `P4 · 需求响应 ${this.dr.eventId} 执行中：储能放电 ${Math.abs(storagePowerKw).toFixed(0)} kW + 充桩/楼宇协同削峰`;
    } else if (isManualCoordinated) {
      // Priority 4B: 手动协同削峰拆解
      if (manualStorageTarget > 1 && canDischarge) {
        storageMode = 'vpp_dr_discharge';
        storagePowerKw = -round2(Math.min(manualStorageTarget, effectiveStorageRatedKw));
      } else {
        storageMode = 'standby';
        storagePowerKw = 0;
      }
      arbPriority = 4;
      arbLabel = '手动协同削峰拆解';
      arbReason = `P4 · 目标削峰 ${this.controls.manualPeakShaveKw} kW 已拆解：储能 ${Math.abs(storagePowerKw).toFixed(0)} + 充桩 ${manualChargingTarget.toFixed(0)} + 楼宇 ${bCurtailedList.reduce((s, v) => s + v, 0).toFixed(0)} kW`;
    } else {
      // Priority 5: 园区经济 / 零碳常规策略
      if (this.controls.strategy === 'zero_carbon_first') {
        const isStrongSolarWindow =
          this.simulatedHour >= 10 &&
          this.simulatedHour < 15.5 &&
          totalPvKw >= 950 &&
          totalPvKw >= totalLoadKw * 0.58;
        if (netBeforeStorageKw < -8 && canCharge) {
          storageMode = 'pv_surplus_charge';
          storagePowerKw = round2(Math.min(-netBeforeStorageKw, effectiveStorageRatedKw));
        } else if (isStrongSolarWindow && this.storageSocPct < 86 && canCharge) {
          storageMode = 'pv_surplus_charge';
          const smoothChargeKw = Math.min(380, Math.max(120, (totalPvKw - 800) * 0.35));
          storagePowerKw = round2(Math.min(smoothChargeKw, effectiveStorageRatedKw));
        } else if (
          this.simulatedHour >= 8 &&
          this.simulatedHour < 22 &&
          !isStrongSolarWindow &&
          netBeforeStorageKw > 80 &&
          canDischarge &&
          this.storageSocPct > 18
        ) {
          storageMode = 'peak_discharge';
          const capPower = touPeriod === 'peak' ? 560 : 320;
          storagePowerKw = -round2(Math.min(netBeforeStorageKw, capPower, effectiveStorageRatedKw));
        } else {
          storageMode = 'standby';
          storagePowerKw = 0;
        }
        arbReason = 'P5 · 零碳绿电优先策略：午间强光平滑入储，拒绝市电谷充并在高峰优先释出绿电';
      } else {
        // tou_arbitrage 或 demand_guard 常态（未越红线）
        if (netBeforeStorageKw < -10 && canCharge) {
          storageMode = 'pv_surplus_charge';
          storagePowerKw = round2(Math.min(-netBeforeStorageKw, effectiveStorageRatedKw));
        } else if (touPeriod === 'valley' && this.storageSocPct < 89 && canCharge) {
          storageMode = 'valley_charge';
          storagePowerKw = round2(Math.min(460, effectiveStorageRatedKw));
        } else if (isAfternoonTopup && this.storageSocPct < 82 && canCharge) {
          storageMode = 'valley_charge';
          storagePowerKw = round2(Math.min(420, effectiveStorageRatedKw));
        } else if (touPeriod === 'peak' && netBeforeStorageKw > 20 && canDischarge) {
          const floorSoc = isMiddayPeak ? 45 : 16;
          if (this.storageSocPct > floorSoc) {
            storageMode = 'peak_discharge';
            const peakCap = isMiddayPeak ? 480 : 620;
            storagePowerKw = -round2(Math.min(netBeforeStorageKw, peakCap, effectiveStorageRatedKw));
          }
        } else {
          storageMode = 'standby';
          storagePowerKw = 0;
        }
        arbReason =
          this.controls.strategy === 'demand_guard'
            ? `P5 · 需量护卫值守（红线 ${demandLimitKw} kW，当前裕度充足），执行常规峰谷优化`
            : `P5 · 峰谷套利策略运行中（当前【${STORAGE_MODE_LABELS[storageMode]}】）`;
      }

      // 若存在其他 P2 人工直控（楼宇柔性控荷或有序充电覆盖），同步提升显示仲裁层级
      if (anyFlexActive || this.controls.chargingMode !== 'fast_full') {
        arbPriority = 2;
        arbLabel = '人工柔性遥控叠加';
        const parts: string[] = [];
        if (anyFlexActive) {
          const cnt = bFlexFlagList.filter(Boolean).length;
          parts.push(`${cnt}栋楼宇柔性控荷`);
        }
        if (this.controls.chargingMode === 'pv_surplus_only') parts.push('充电余光优先');
        if (this.controls.chargingMode === 'vpp_throttled') parts.push('充电VPP有序降载');
        arbReason = `P2 · 已叠加工况遥控（${parts.join(' + ')}），储能按${STRATEGY_LABELS[this.controls.strategy]}协同`;
      }
    }

    // 若存在活跃或已隔离的 P1 设备告警，显著在仲裁说明中标示 Priority 1 保护已生效
    if (inverterAlarm || storageAlarm) {
      arbPriority = 1;
      arbLabel = '故障隔离与安全限幅';
      const notes: string[] = [];
      if (inverterAlarm) {
        notes.push(
          inverterAlarm.status === 'isolated'
            ? '4# 逆变器 2# 已安全隔离'
            : '4# 逆变器 2# 效率降额保护中'
        );
      }
      if (storageAlarm) {
        notes.push(
          storageAlarm.status === 'isolated'
            ? '液冷储能 3# 舱已隔离（额定降至1250kW）'
            : '液冷储能 3# 舱温升限载（额定降至1350kW）'
        );
      }
      arbReason = `P1 · ${notes.join('；')}`;
    }

    // 更新控制状态仲裁遥测
    const actualChargingThrottleKw = round1(
      piles
        .filter((p) => p.status === 'vpp_throttled')
        .reduce((s, p) => s + p.ratedPowerKw * 0.68 * 0.52, 0)
    );
    const actualBuildingsCurtailKw = round1(bCurtailedList.reduce((s, v) => s + v, 0));
    this.controls = {
      ...this.controls,
      strategyLabel: STRATEGY_LABELS[this.controls.strategy],
      arbitrationPriority: arbPriority,
      arbitrationLabel: arbLabel,
      arbitrationReason: arbReason,
      manualDispatchBreakdown: {
        storageKw: isManualCoordinated ? round1(Math.max(0, -storagePowerKw)) : 0,
        chargingKw: isManualCoordinated ? actualChargingThrottleKw : 0,
        buildingsKw: isManualCoordinated ? actualBuildingsCurtailKw : 0,
      },
    };

    if (storageMode !== this.lastStorageMode) {
      this.pushEvent(
        storageMode === 'vpp_dr_discharge' || storageMode === 'pv_surplus_charge'
          ? 'success'
          : 'info',
        'storage',
        `园区液冷储能电站切换至【${STORAGE_MODE_LABELS[storageMode]}】模式（${Math.abs(storagePowerKw).toFixed(0)} kW）`,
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

    // 实时更新今日主变最大需量追踪
    if (alloc.gridImportKw > this.todayMaxDemandKw) {
      this.todayMaxDemandKw = round1(alloc.gridImportKw);
      this.todayMaxDemandTime = formatHourHm(this.simulatedHour);
    }

    // 5. 推进实时电量累计与储能 SOC
    if (dtHours > 0) {
      if (storageChargeKw > 0) {
        const oldEnergy = (this.storageSocPct / 100) * cap;
        const oldGreen = oldEnergy * this.storageGreenRatio;
        const addedEnergy = storageChargeKw * dtHours * rte;
        const addedPvEnergy = alloc.storageChargeFromPvKw * dtHours * rte;
        const newEnergy = Math.min(
          cap * (STORAGE_STATION_CONFIG.maxSocPct / 100),
          oldEnergy + addedEnergy
        );
        this.storageSocPct = round2((newEnergy / cap) * 100);
        this.storageGreenRatio =
          newEnergy > 1
            ? round3(clamp((oldGreen + addedPvEnergy) / newEnergy, 0, 1))
            : this.storageGreenRatio;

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

      let stepPvDirectKwh = 0;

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
        stepPvDirectKwh += m.pvDirectKw * dtHours;
      });

      this.chargingTodayKwh += totalChargingKw * dtHours;
      this.chargingTodayDcKwh += dcRealtimeKw * dtHours;
      this.chargingTodayAcKwh += acRealtimeKw * dtHours;
      this.chargingCumSource.pvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;
      this.chargingCumSource.storageGreenKwh += alloc.chargingMix.storageGreenKw * dtHours;
      this.chargingCumSource.storageGridKwh += alloc.chargingMix.storageGridKw * dtHours;
      this.chargingCumSource.gridImportKwh += alloc.chargingMix.gridImportKw * dtHours;
      this.chargingCumSource.totalKwh += totalChargingKw * dtHours;
      stepPvDirectKwh += alloc.chargingMix.pvDirectKw * dtHours;

      const stepSelfUseYuan = stepPvDirectKwh * retailPrice;
      if (touPeriod === 'peak') this.pvSelfUsePeakYuan += stepSelfUseYuan;
      else if (touPeriod === 'flat') this.pvSelfUseFlatYuan += stepSelfUseYuan;
      else this.pvSelfUseValleyYuan += stepSelfUseYuan;

      this.todayGridImportKwh += alloc.gridImportKw * dtHours;
      this.todayGridExportKwh += alloc.gridExportKw * dtHours;
    }

    // 6. 实时更新 DR 执行遥测
    if (isDrExecuting) {
      const actualStorage = storageDischargeKw;
      const actualTotal = round1(
        actualStorage + actualChargingThrottleKw + actualBuildingsCurtailKw
      );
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
          chargingKw: actualChargingThrottleKw,
          buildingsKw: actualBuildingsCurtailKw,
        },
      };
    }

    // 7. 组装 8 栋建筑完整遥测（含组件区/逆变器三层守恒 + 单栋光伏预测）
    const emissionFactor = CARBON_CONFIG.gridEmissionFactorKgPerKwh;
    const buildings: BuildingTelemetry[] = BUILDING_CONFIGS.map((b, i) => {
      const pvDetail = pvDetailsList[i];
      const pvKw = pvDetail.buildingPvKw;
      const loadKw = bLoadList[i];
      const mix = alloc.buildingMixes[i];
      const cum = this.buildingCum[b.id];

      const hvacShare = b.category === 'office' ? 0.48 : b.category === 'factory' ? 0.24 : 0.42;
      const lightingShare = b.category === 'office' ? 0.22 : b.category === 'factory' ? 0.14 : 0.2;
      const hvacKw = round2(loadKw * hvacShare);
      const lightingKw = round2(loadKw * lightingShare);
      const productionKw = round2(Math.max(0, loadKw - hvacKw - lightingKw));

      const nonGreenKw = mix.gridImportKw + mix.storageGridKw;
      const carbonRateKgPerHour = round2(nonGreenKw * emissionFactor);
      const todayNonGreenKwh = cum.source.gridImportKwh + cum.source.storageGridKwh;
      const todayGreenKwh = cum.source.pvDirectKwh + cum.source.storageGreenKwh;
      const todayCarbonTon = round3((todayNonGreenKwh * emissionFactor) / 1000);
      const todayGreenReductionTon = round3((todayGreenKwh * emissionFactor) / 1000);
      const carbonOffsetPct =
        cum.todayLoadKwh > 0.1
          ? round1(clamp((todayGreenKwh / cum.todayLoadKwh) * 100, 0, 100))
          : 0;

      const selfConsumptionPct =
        cum.todayPvKwh > 0.1
          ? round1(clamp((cum.source.pvDirectKwh / cum.todayPvKwh) * 100, 0, 100))
          : pvKw > 0.1
            ? round1(clamp((mix.pvDirectKw / pvKw) * 100, 0, 100))
            : 100;

      const hourlyCurve: BuildingHourlyPoint[] = effWeather.hourlyForecast.map((wp) => {
        const sDate = createDateAtParkHour(wp.hour + 0.5);
        const sPos = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, sDate);
        const hRad = sPos.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;
        return {
          hour: wp.hour,
          pvKw: computePvOutputKw(b.pvCapacityKwp, hRad, wp.temperature, b.equipment.healthScore),
          loadKw: this.computeBuildingBaseLoadKw(b, wp.hour + 0.5, wp.temperature),
        };
      });

      const pvForecast = this.buildBuildingPvForecast(
        b,
        effWeather,
        this.simulatedHour,
        cum.todayPvKwh,
        inverterAlarm
      );

      const upRegCapacityKw = round1(
        Math.min(b.maxUpRegKw, Math.max(0, loadKw - b.baseLoadKw * 0.72))
      );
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
        inverterEfficiencyPct: pvDetail.avgInverterEffPct,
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
        isFlexCurtailed: bFlexFlagList[i],
        curtailedKw: bCurtailedList[i],
        equipment: b.equipment,
        hourlyCurve,
        pvArrays: pvDetail.pvArrays,
        inverters: pvDetail.inverters,
        pvForecast,
      };
    });

    // 8. 组装园区液冷储能电站 6 舱遥测 + 24h 充放计划与动态日志
    const activeContainerCount =
      storageAlarm?.status === 'isolated'
        ? STORAGE_STATION_CONFIG.containerCount - 1
        : STORAGE_STATION_CONFIG.containerCount;
    const perActivePower = storagePowerKw / Math.max(1, activeContainerCount);

    const containers: StorageContainerTelemetry[] = STORAGE_STATION_CONFIG.containers.map(
      (c, idx) => {
        const isFaultBay = Boolean(storageAlarm) && idx === 2; // ESS-03 3# 舱
        const isIsolatedBay = isFaultBay && storageAlarm?.status === 'isolated';
        const isHotWarning = isFaultBay && storageAlarm?.status === 'active';

        const socOffset = (idx - 2.5) * 0.45;
        const bayPower = isIsolatedBay
          ? 0
          : isHotWarning
            ? round1(perActivePower * 0.55)
            : round1(perActivePower);
        const tempBase = isHotWarning
          ? 46.8
          : isIsolatedBay
            ? 34.2
            : 26.8 + Math.abs(bayPower) * 0.022 + (idx % 3) * 0.4;

        const status: StorageContainerTelemetry['status'] =
          isFaultBay
            ? 'fault'
            : bayPower > 2
              ? 'charging'
              : bayPower < -2
                ? 'discharging'
                : 'standby';

        return {
          id: c.id,
          socPct: round1(clamp(this.storageSocPct + socOffset, 10, 98)),
          sohPct: round1(98.9 - idx * 0.12),
          tempC: round1(tempBase),
          coolantTempC: round1(isHotWarning ? tempBase - 1.4 : tempBase - 3.6),
          powerKw: bayPower,
          status,
        };
      }
    );

    const usableEnergyKwh = round1(
      Math.max(0, ((this.storageSocPct - STORAGE_STATION_CONFIG.minSocPct) / 100) * cap)
    );
    const storageUpRegKw = round1(
      canDischarge
        ? Math.min(
            effectiveStorageRatedKw,
            Math.max(0, effectiveStorageRatedKw - storageDischargeKw) + storageChargeKw
          )
        : 0
    );
    const storageDownRegKw = round1(
      canCharge
        ? Math.min(
            effectiveStorageRatedKw,
            Math.max(0, effectiveStorageRatedKw - storageChargeKw) + storageDischargeKw
          )
        : 0
    );

    const { schedule24h, todayActionLogs } = this.buildStorageScheduleAndLogs(
      effWeather,
      this.simulatedHour,
      effectiveStorageRatedKw
    );

    const storageTelemetry: StorageStationTelemetry = {
      id: 'storage',
      name: STORAGE_STATION_CONFIG.name,
      shortName: STORAGE_STATION_CONFIG.shortName,
      protocol: STORAGE_STATION_CONFIG.protocol,
      ratedPowerKw: effectiveStorageRatedKw,
      capacityKwh: cap,
      socPct: round1(this.storageSocPct),
      usableEnergyKwh,
      powerKw: round2(storagePowerKw),
      mode: storageMode,
      modeLabel:
        this.controls.storageControlMode === 'manual'
          ? '人工手动直控'
          : STORAGE_MODE_LABELS[storageMode],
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
      schedule24h,
      todayActionLogs,
    };

    // 9. 组装光储充一体化广场遥测（含快慢充服务费拆分与绿电增利）
    const activePiles = piles.filter(
      (p) => p.status === 'charging' || p.status === 'vpp_throttled'
    ).length;
    const throttledPiles = piles.filter((p) => p.status === 'vpp_throttled').length;
    const chargingHourlyTrend: ChargingHourlyPoint[] = effWeather.hourlyForecast.map((wp) => {
      const chgP = round1(28 + CHARGING_ACTIVITY_PROFILE[wp.hour] * 340);
      const sDate = createDateAtParkHour(wp.hour + 0.5);
      const sPos = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, sDate);
      const hRad = sPos.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;
      const canopyP = computePvOutputKw(
        CHARGING_STATION_CONFIG.canopyPvKwp,
        hRad,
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
        .filter(
          (p) => p.type === 'dc_fast' && (p.status === 'charging' || p.status === 'vpp_throttled')
        )
        .reduce((s, p) => s + p.powerKw * 0.48, 0)
    );
    const chargingDownRegKw = round1(
      Math.max(0, CHARGING_STATION_CONFIG.ratedPowerKw * 0.55 - totalChargingKw)
    );

    const dcServiceRevenueYuan = round1(
      this.chargingTodayDcKwh * PARK_TOU_CONFIG.dcChargingServiceFeeYuanPerKwh
    );
    const acServiceRevenueYuan = round1(
      this.chargingTodayAcKwh * PARK_TOU_CONFIG.acChargingServiceFeeYuanPerKwh
    );
    const greenDirectBonusYuan = round1(
      this.chargingCumSource.pvDirectKwh * PARK_TOU_CONFIG.greenDirectChargingBonusYuanPerKwh
    );
    const todayChargingTotalYuan = round1(
      dcServiceRevenueYuan + acServiceRevenueYuan + greenDirectBonusYuan
    );

    const chargingTelemetry: ChargingStationTelemetry = {
      id: 'charging',
      name: CHARGING_STATION_CONFIG.name,
      protocol: CHARGING_STATION_CONFIG.protocol,
      controlMode: this.controls.chargingMode,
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
      todayDcChargeKwh: round1(this.chargingTodayDcKwh),
      todayAcChargeKwh: round1(this.chargingTodayAcKwh),
      dcServiceRevenueYuan,
      acServiceRevenueYuan,
      greenDirectBonusYuan,
      todayServiceRevenueYuan: todayChargingTotalYuan,
      todaySessionCount: this.chargingTodaySessions,
      upRegCapacityKw: chargingUpRegKw,
      downRegCapacityKw: chargingDownRegKw,
      isVppThrottled: throttledPiles > 0,
      piles,
      hourlyTrend: chargingHourlyTrend,
    };

    // 10. 全园汇总、功率守恒校验与主变电能质量 3 项指标
    const gridImportKw = round2(alloc.gridImportKw);
    const gridExportKw = round2(alloc.gridExportKw);
    const gridPowerKw = round2(gridImportKw - gridExportKw);
    const expectedGridPower =
      totalBuildingLoadKw + totalChargingKw - totalPvKw + storageChargeKw - storageDischargeKw;
    const powerBalanceResidualKw = round3(Math.abs(gridPowerKw - expectedGridPower));

    const transformerRatedKva = PARK_LAYOUT.transformerRatedKva;
    const loadRatio = clamp(Math.abs(gridPowerKw) / transformerRatedKva, 0, 1.2);
    const powerFactor = round2(
      clamp(0.955 + (totalPvKw > 400 ? 0.012 : 0) + (Math.abs(storagePowerKw) > 100 ? 0.01 : 0) - loadRatio * 0.018, 0.92, 0.99)
    );
    const powerFactorGrade: GridQualityMetrics['powerFactorGrade'] =
      powerFactor >= 0.95 ? '优良' : powerFactor >= 0.9 ? '合格' : '偏低';
    const transformerLoadPct = round1(
      clamp((Math.abs(gridPowerKw) / powerFactor / transformerRatedKva) * 100, 0, 130)
    );

    const maxDemandKw = round1(Math.max(this.todayMaxDemandKw, gridImportKw));
    const demandHeadroomKw = round1(demandLimitKw - Math.max(0, gridPowerKw));
    const antiBackflowMarginKw = round1(Math.max(0, 1200 - gridExportKw));

    const gridQuality: GridQualityMetrics = {
      maxDemandKw,
      maxDemandTime: this.todayMaxDemandTime,
      powerFactor,
      powerFactorGrade,
      demandLimitKw,
      demandHeadroomKw,
      antiBackflowMarginKw,
      isNearDemandLimit: demandHeadroomKw < 300,
    };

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
        : round1(
            todayBuildingPvKwh * (CHARGING_STATION_CONFIG.canopyPvKwp / TOTAL_ROOFTOP_PV_KWP)
          );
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

    // 12. 四本收益明账 + BAU 反事实复盘（与 revenue 严格一致）
    const pvExportRevenueYuan = round1(
      this.todayGridExportKwh * PARK_TOU_CONFIG.feedInTariffYuanPerKwh
    );
    const drSubsidyYuan = round1(
      this.settledDrRevenueYuan +
        (isDrExecuting ? this.dr.estimatedRevenueYuan * (this.dr.executionProgressPct / 100) : 0)
    );
    const agcReserveReservedYuan = round1((this.simulatedHour / 24) * 860);
    const yesterdayExtraSavingsYuan = this.computeYesterdayBauSavings(effWeather);

    const fourLedgers = this.buildFourLedgers(
      pvExportRevenueYuan,
      this.storageDischargeRevenueYuan,
      this.storageChargeCostYuan,
      this.chargingTodayDcKwh,
      this.chargingTodayAcKwh,
      this.chargingCumSource.pvDirectKwh,
      this.chargingTodaySessions,
      drSubsidyYuan,
      agcReserveReservedYuan,
      yesterdayExtraSavingsYuan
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
    const totalUpRegKw = round1(
      storageUpRegKw + chargingUpRegKw + hourlyTierUpKw + dayAheadTierUpKw
    );
    const totalDownRegKw = round1(
      storageDownRegKw +
        chargingDownRegKw +
        buildings.reduce((s, b) => s + b.downRegCapacityKw, 0)
    );

    // 14. 全园 24h 光伏预测汇总与四维排名
    const pvForecastSummary = this.buildParkPvForecastSummary(
      buildings,
      effWeather,
      this.simulatedHour
    );

    const hourlyForecast: ParkHourlyForecastPoint[] = effWeather.hourlyForecast.map((wp, h) => {
      const sDate = createDateAtParkHour(wp.hour + 0.5);
      const sPos = calculateSolarPosition(PARK_LOCATION.lat, PARK_LOCATION.lon, sDate);
      const hRad = sPos.altitudeRad <= 0 ? 0 : wp.shortwaveRadiation;
      const pvH = round1(
        buildings.reduce((s, b) => s + (b.hourlyCurve[h]?.pvKw ?? 0), 0) +
          computePvOutputKw(
            CHARGING_STATION_CONFIG.canopyPvKwp,
            hRad,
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

    // 15. 售电侧电价预测（注入同口径 BAU 昨日多省战绩）
    const priceForecast = generatePriceForecast(
      effWeather,
      this.simulatedHour,
      yesterdayExtraSavingsYuan
    );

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
        pvSelfUseSavingsYuan: fourLedgers.today.pv.selfUseSavingsYuan,
        pvExportRevenueYuan: fourLedgers.today.pv.exportRevenueYuan,
        storageArbitrageYuan: fourLedgers.today.storage.arbitrageNetYuan,
        chargingServiceYuan: fourLedgers.today.charging.totalYuan,
        drSubsidyYuan: fourLedgers.today.vpp.drSubsidyYuan,
        agcReserveReservedYuan: fourLedgers.today.vpp.agcReserveReservedYuan,
        totalTodayYuan: fourLedgers.today.grandTotalYuan,
      },
      vppAggregation: {
        totalUpRegKw,
        totalDownRegKw,
        fastStorageUpKw: storageUpRegKw,
        chargingFlexUpKw: chargingUpRegKw,
        hourlyTierUpKw,
        dayAheadTierUpKw,
        activeResponseKw: isDrExecuting
          ? this.dr.actualReductionKw
          : isManualCoordinated
            ? round1(
                this.controls.manualDispatchBreakdown.storageKw +
                  this.controls.manualDispatchBreakdown.chargingKw +
                  this.controls.manualDispatchBreakdown.buildingsKw
              )
            : 0,
      },
      buildings,
      storage: storageTelemetry,
      charging: chargingTelemetry,
      hourlyForecast,
      priceForecast,
      dr: this.dr,
      events: this.events,
      pvForecastSummary,
      fourLedgers,
      gridQuality,
      vppControls: this.controls,
      activeAlarms: this.alarms.filter((a) => a.status !== 'resolved'),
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
    const label = override
      ? resolveEffectiveWeather(this.baseWeather, override, this.simulatedHour).conditionLabel
      : '园区实况气象';
    this.pushEvent(
      'info',
      'weather',
      `气象仿真源已切换为【${label}】，光伏预测、电价曲线与储能 24h 计划已同步改写`
    );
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

  // ==================== V2 四大 VPP 实时遥控 ====================

  setDispatchStrategy(strategy: ParkDispatchStrategy): void {
    if (this.controls.strategy === strategy) return;
    this.controls = {
      ...this.controls,
      strategy,
      strategyLabel: STRATEGY_LABELS[strategy],
      manualPeakShaveKw:
        strategy === 'manual_coordinated' && this.controls.manualPeakShaveKw <= 0
          ? 520
          : this.controls.manualPeakShaveKw,
    };
    this.pushEvent(
      'info',
      'dispatch',
      `全园 VPP 调度策略已切换为【${STRATEGY_LABELS[strategy]}】`
    );
    this.snapshot = this.computeSnapshot(0);
  }

  setDemandLimitKw(limitKw: number): void {
    const clamped = Math.round(clamp(limitKw, 1200, 3800));
    this.controls = {
      ...this.controls,
      demandLimitKw: clamped,
    };
    this.pushEvent('info', 'dispatch', `PCC 主变防超需量红线已调整为 ${clamped} kW`);
    this.snapshot = this.computeSnapshot(0);
  }

  setManualPeakShaveKw(targetKw: number): void {
    const clamped = Math.round(clamp(targetKw, 0, 1400));
    this.controls = {
      ...this.controls,
      strategy: clamped > 0 ? 'manual_coordinated' : this.controls.strategy,
      strategyLabel:
        clamped > 0 ? STRATEGY_LABELS.manual_coordinated : STRATEGY_LABELS[this.controls.strategy],
      manualPeakShaveKw: clamped,
    };
    this.pushEvent(
      'success',
      'dispatch',
      clamped > 0
        ? `手动协同削峰指令已下发：目标 ${clamped} kW（储能优先 → 快充降载 → 楼宇柔性拆解）`
        : '手动协同削峰目标已清零'
    );
    this.snapshot = this.computeSnapshot(0);
  }

  setStorageControl(mode: 'auto' | 'manual', manualPowerKw?: number): void {
    const nextPower =
      manualPowerKw !== undefined
        ? Math.round(clamp(manualPowerKw, -1500, 1500))
        : this.controls.storageManualPowerKw;
    this.controls = {
      ...this.controls,
      storageControlMode: mode,
      storageManualPowerKw: nextPower,
    };
    this.pushEvent(
      'info',
      'storage',
      mode === 'manual'
        ? `园区液冷储能电站切换至【人工手动直控】：设定 ${nextPower >= 0 ? '+' : ''}${nextPower} kW`
        : '园区液冷储能电站恢复自动策略跟踪',
      'storage'
    );
    this.snapshot = this.computeSnapshot(0);
  }

  setChargingMode(mode: ChargingControlMode): void {
    if (this.controls.chargingMode === mode) return;
    this.controls = {
      ...this.controls,
      chargingMode: mode,
    };
    const labelMap: Record<ChargingControlMode, string> = {
      fast_full: '全速快充',
      pv_surplus_only: '光伏余电优先',
      vpp_throttled: 'VPP 有序降载（桩灯切琥珀色）',
    };
    this.pushEvent(
      mode === 'vpp_throttled' ? 'warning' : 'info',
      'charging',
      `光储充广场有序充电模式切换为【${labelMap[mode]}】（OCPP 1.6J SetChargingProfile）`,
      'charging'
    );
    this.snapshot = this.computeSnapshot(0);
  }

  setBuildingFlexCurtail(buildingId: BuildingId, enabled: boolean): void {
    if (this.controls.buildingFlexCurtailMap[buildingId] === enabled) return;
    const cfg = BUILDING_CONFIGS.find((b) => b.id === buildingId);
    this.controls = {
      ...this.controls,
      buildingFlexCurtailMap: {
        ...this.controls.buildingFlexCurtailMap,
        [buildingId]: enabled,
      },
    };
    const actionText =
      cfg?.category === 'factory' ? '产线错峰限载 (-15%)' : '空调升温 +2℃ (-25% HVAC)';
    this.pushEvent(
      enabled ? 'warning' : 'info',
      'dispatch',
      `${cfg?.code ?? buildingId} ${cfg?.name ?? ''} ${enabled ? `已启用柔性控荷：${actionText}` : '已解除柔性控荷，恢复常规用能'}`,
      buildingId
    );
    this.snapshot = this.computeSnapshot(0);
  }

  resetAllControls(): void {
    this.controls = createDefaultControlState();
    this.pushEvent(
      'success',
      'dispatch',
      '一键恢复自动策略完成：全园切回峰谷套利、储能自动、快充全速、楼宇柔性控荷已复位'
    );
    this.snapshot = this.computeSnapshot(0);
  }

  // ==================== V2 模拟设备异常告警与一键隔离/消警 ====================

  triggerSimulatedAlarm(kind: SimulatedAlarmKind): SimulatedAlarmItem {
    const existing = this.getActiveAlarmByKind(kind);
    if (existing) {
      return existing;
    }

    const id = `alm-${this.alarmCounter++}`;
    const triggeredAt = formatDecimalHour(this.simulatedHour);

    const alarm: SimulatedAlarmItem =
      kind === 'inverter_eff'
        ? {
            id,
            kind,
            title: '4# 智能制造一厂房 · 逆变器 2# 效率异常告警',
            description:
              'Modbus TCP / SunSpec 103 遥测检测到 b4:inv:2 直流侧组串电压失配，转换效率跌至 81.2%，已触发降额保护。',
            severity: 'warning',
            targetEntityId: 'b4',
            assetTarget: { buildingId: 'b4', kind: 'inverter', index: 1 },
            triggeredAt,
            status: 'active',
            impactSummary: 'b4:inv:2 出力降额 38%，建议一键隔离检修或复位消警',
          }
        : {
            id,
            kind,
            title: '园区液冷储能电站 · ESS-03 3# 舱温升预警',
            description:
              'IEC 60870-5-104 遥测检测到 ESS-03 电芯簇最高温度升至 46.8℃，液冷泵已满频运行并对 3# 舱自动限载。',
            severity: 'critical',
            targetEntityId: 'storage',
            assetTarget: { entityId: 'storage', kind: 'container', index: 2 },
            triggeredAt,
            status: 'active',
            impactSummary: '液冷储能额定可用功率临时限幅至 1350 kW，建议隔离或消警',
          };

    this.alarms = [alarm, ...this.alarms];
    const alarmCategory: ParkEventCategory = kind === 'inverter_eff' ? 'pv' : 'storage';
    this.pushEvent(
      'warning',
      alarmCategory,
      `【运维告警】${alarm.title}`,
      alarm.targetEntityId,
      alarm.id
    );
    this.snapshot = this.computeSnapshot(0);
    return alarm;
  }

  isolateAlarm(alarmId: string): void {
    const target = this.alarms.find((a) => a.id === alarmId);
    if (!target || target.status === 'resolved') return;
    target.status = 'isolated';
    target.impactSummary =
      target.kind === 'inverter_eff'
        ? 'b4:inv:2 已执行远程停机隔离（出力 0 kW），其余逆变器正常运行'
        : 'ESS-03 3# 舱已分闸隔离，其余 5 舱正常运行（可用 1250 kW）';
    const alarmCategory: ParkEventCategory = target.kind === 'inverter_eff' ? 'pv' : 'storage';
    this.pushEvent(
      'info',
      alarmCategory,
      `已远程安全隔离故障单元：${target.title}`,
      target.targetEntityId,
      target.id
    );
    this.snapshot = this.computeSnapshot(0);
  }

  resolveAlarm(alarmId: string): void {
    const target = this.alarms.find((a) => a.id === alarmId);
    if (!target) return;
    target.status = 'resolved';
    const alarmCategory: ParkEventCategory = target.kind === 'inverter_eff' ? 'pv' : 'storage';
    this.pushEvent(
      'success',
      alarmCategory,
      `告警已消警复归，设备恢复全额并网运行：${target.title}`,
      target.targetEntityId,
      target.id
    );
    this.snapshot = this.computeSnapshot(0);
  }

  // ==================== DR 需求响应五步闭环 (OpenADR 3.0) ====================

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
      `收到区域电网 OpenADR 3.0 削峰邀约 ${this.dr.eventId}：目标削减 ${clampedTarget} kW，激励单价 ${this.dr.subsidyPriceYuanPerKwh.toFixed(2)} 元/kWh`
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
      `园区已向区域电力交易中心申报削峰容量 ${bidKw} kW（液冷储能 ${storageShare} + 充桩 ${chargingShare} + 楼宇 ${buildingsShare} kW）`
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
      'VPP 一键下发削峰指令：园区液冷储能电站紧急放电、快充桩柔性降载、8栋楼宇空调协同削峰启动',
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
