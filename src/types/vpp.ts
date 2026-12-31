/**
 * 零碳智慧园区 VPP 数字孪生核心强类型共享契约（V2 Spatial DERMS Digital Twin）
 * 所有百分比字段均以 *Pct 命名（范围 0..100），
 * 所有比例字段均以 *Ratio 命名（范围 0..1）。
 */

export type WeatherCondition =
  | 'sunny'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'light_rain'
  | 'heavy_rain'
  | 'thunderstorm'
  | 'snow';

export type BuildingId = 'b1' | 'b2' | 'b3' | 'b4' | 'b5' | 'b6' | 'b7' | 'b8';
export type EntityId = BuildingId | 'storage' | 'charging';
export type ResponseTier = 'hourly' | 'day_ahead';
export type TouPeriod = 'peak' | 'flat' | 'valley';
export type CameraPreset = 'overview' | 'storage' | 'charging' | 'entrance' | 'entity';
export type QualityMode = 'smooth' | 'high';
export type TimeSpeed = 1 | 60 | 360;

/** 3D 屋顶组件区 / 逆变器 / 液冷舱「指哪亮哪」联动高亮目标 */
export type AssetHighlightTarget =
  | { buildingId: BuildingId; kind: 'pv_array' | 'inverter'; index: number }
  | { entityId: 'storage'; kind: 'container'; index: number }
  | { entityId: 'charging'; kind: 'pile'; index: number }
  | null;

/** 全园 VPP 运行策略 4 选 1 */
export type ParkDispatchStrategy =
  | 'tou_arbitrage'       // 峰谷套利
  | 'zero_carbon_first'   // 零碳绿电优先
  | 'demand_guard'        // 防超需量保护
  | 'manual_coordinated'; // 手动协同调度

/** 光储充有序充电调控 3 选 1 */
export type ChargingControlMode = 'fast_full' | 'pv_surplus_only' | 'vpp_throttled';

/** 模拟设备异常类型 */
export type SimulatedAlarmKind = 'inverter_eff' | 'storage_temp';

/** 右侧总览 Tab */
export type RightPanelTab = 'dispatch' | 'revenue' | 'carbon';

/** 收益明账周期切换 */
export type LedgerPeriodKey = 'today' | 'month' | 'year';

export interface HourlyWeatherPoint {
  hour: number;
  isoTime: string;
  condition: WeatherCondition;
  temperature: number;
  humidity: number;
  cloudCover: number;
  /** 风速 (m/s) */
  windSpeed: number;
  /** 短波太阳辐射 (W/m²) */
  shortwaveRadiation: number;
  weatherCode: number;
}

export interface WeatherState {
  condition: WeatherCondition;
  conditionLabel: string;
  /** 气温 (°C) */
  temperature: number;
  /** 相对湿度 (%) */
  humidity: number;
  /** 总云量 (%) */
  cloudCover: number;
  /** 风速 (m/s) */
  windSpeed: number;
  /** 太阳短波总辐射 (W/m²) */
  shortwaveRadiation: number;
  /** 日出时刻（十进制小时，如 6.45 表示 06:27） */
  sunriseHour: number;
  /** 日落时刻（十进制小时，如 18.75 表示 18:45） */
  sunsetHour: number;
  /** 是否实时对接气象源成功 */
  isLiveSync: boolean;
  lastUpdated: string;
  sourceLabel: string;
  hourlyForecast: HourlyWeatherPoint[];
}

export interface SolarPosition {
  /** 太阳高度角（弧度） */
  altitudeRad: number;
  /** 太阳方位角（弧度，正南为 0，东为负，西为正） */
  azimuthRad: number;
  altitudeDeg: number;
  azimuthDeg: number;
  /** 园区 3D 场景坐标系下的太阳方向单位向量 [x, y, z] */
  sunVector: [number, number, number];
  isDaytime: boolean;
}

export interface PowerSourceMix {
  pvDirectKw: number;
  storageGreenKw: number;
  storageGridKw: number;
  gridImportKw: number;
  /** 光伏直供占比 (0..1) */
  pvRatio: number;
  /** 储能供电占比 (0..1) */
  storageRatio: number;
  /** 市电购电占比 (0..1) */
  gridRatio: number;
  /** 广义绿电占比 (光伏直供 + 储能绿电, 0..1) */
  greenRatio: number;
  dominantSource: 'pv' | 'storage' | 'grid';
}

export interface EnergySourceMixKwh {
  pvDirectKwh: number;
  storageGreenKwh: number;
  storageGridKwh: number;
  gridImportKwh: number;
  totalKwh: number;
}

export interface BuildingEquipment {
  panelCount: number;
  panelWattPeak: number;
  inverterCount: number;
  inverterModel: string;
  healthScore: number;
  lastInspection: string;
  protocol?: string;
}

/** 1# 约 130° 钝角折线楼两翼 OBB 真源定义 */
export interface BentWingDef {
  id: string;
  name: string;
  /** 翼中心在园区局部坐标系 (u, 0, v) 的位置 */
  parcelCenter: [number, number, number];
  /** 翼中心在世界坐标系 [x, 0, z] 的位置 */
  worldCenter: [number, number, number];
  /** 沿翼长轴方向全长 (m) */
  width: number;
  /** 沿翼进深方向全宽 (m) */
  depth: number;
  /** 相对园区局部坐标系的偏航角 (rad) */
  localYawRad: number;
  /** 世界坐标系 Y 轴旋转角 (rad) */
  worldYawRad: number;
}

/** 屋顶光伏分块大面片真源配置 */
export interface PvArrayConfig {
  /** 语义 ID，如 "b4:pv:1" */
  id: string;
  index: number;
  name: string;
  /** 相对建筑 parcelCenter 的局部偏移 [du, dv] */
  localOffset: [number, number];
  /** 世界坐标中心 [x, y, z]（y 为屋顶组件面中心高度） */
  worldCenter: [number, number, number];
  width: number;
  depth: number;
  /** 相对建筑局部坐标系的附加偏航角 (rad)，1# 两翼非 0 */
  localYaw?: number;
  /** 世界坐标系 Y 轴旋转角 (rad) */
  worldYawRad: number;
  capacityKwp: number;
  panelCount: number;
  inverterId: string;
}

/** 屋顶实体组串逆变器真源配置 */
export interface InverterConfig {
  /** 语义 ID，如 "b4:inv:1" */
  id: string;
  index: number;
  name: string;
  /** 相对建筑 parcelCenter 的局部偏移 [du, dy, dv] */
  localOffset: [number, number, number];
  /** 世界坐标 [x, y, z]（供 3D 逆变器箱与能量光带直接消费） */
  worldPosition: [number, number, number];
  ratedKw: number;
  arrayIds: string[];
  model: string;
  protocol: 'Modbus TCP / SunSpec 103+160';
}

export interface BuildingConfig {
  id: BuildingId;
  code: string;
  name: string;
  category: 'office' | 'service' | 'lab' | 'factory';
  shape: 'obtuse_bent' | 'l_corner' | 'box';
  /** 园区局部坐标中心 [u, 0, v] */
  parcelCenter: [number, number, number];
  /** 3D 世界坐标中心 [x, 0, z] */
  center: [number, number, number];
  /** 建筑世界坐标系绕 Y 轴偏航角 (rad) */
  yawRad: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  pvCapacityKwp: number;
  peakLoadKw: number;
  baseLoadKw: number;
  responseTier: ResponseTier;
  maxUpRegKw: number;
  maxDownRegKw: number;
  equipment: BuildingEquipment;
  accentColor: string;
  /** 仅 obtuse_bent（1# 钝角折线楼）提供两翼 OBB 真源 */
  bentWings?: BentWingDef[];
  /** 屋顶光伏组件区真源定义（2..6 块） */
  pvArrayDefs: PvArrayConfig[];
  /** 屋顶实体组串式逆变器真源定义（2..4 台） */
  inverterDefs: InverterConfig[];
}

export interface BuildingHourlyPoint {
  hour: number;
  pvKw: number;
  loadKw: number;
}

export interface BuildingLoadBreakdown {
  hvacKw: number;
  productionKw: number;
  lightingKw: number;
}

export interface PvArrayTelemetry {
  id: string;
  index: number;
  name: string;
  inverterId: string;
  capacityKwp: number;
  panelCount: number;
  powerKw: number;
  todayKwh: number;
  panelTempC: number;
  status: 'normal' | 'derated' | 'fault';
}

export interface InverterTelemetry {
  id: string;
  index: number;
  name: string;
  model: string;
  protocol: 'Modbus TCP / SunSpec 103+160';
  ratedKw: number;
  dcInputKw: number;
  acOutputKw: number;
  efficiencyPct: number;
  todayKwh: number;
  tempC: number;
  status: 'online' | 'warning' | 'isolated';
  arrayIds: string[];
  worldPosition: [number, number, number];
}

export interface PvForecastHourlyPoint {
  hour: number;
  /** 日前概率预测 P50 (kW) */
  dayAheadP50Kw: number;
  /** 超短期滚动修正预测 (kW) */
  ultraShortKw: number;
  /** 预测下界 P10 (kW) */
  p10Kw: number;
  /** 预测上界 P90 (kW) */
  p90Kw: number;
  /** 今日实测出力 (kW)，未来时刻为 null */
  actualKw: number | null;
  /** 逐时系统能效 PR (%) */
  prPct: number;
  /** 短波太阳辐射 (W/m²) */
  irradianceWPerM2: number;
  /** 总云量 (%) */
  cloudCoverPct: number;
  /** 昨日预测出力 (kW) */
  yesterdayPredictedKw: number;
  /** 昨日实际出力 (kW) */
  yesterdayActualKw: number;
}

export interface PvTouRevenueSplit {
  peakKwh: number;
  flatKwh: number;
  valleyKwh: number;
  peakYuan: number;
  flatYuan: number;
  valleyYuan: number;
  totalYuan: number;
}

export interface BuildingPvForecast {
  buildingId: BuildingId;
  todayPredictedKwh: number;
  todayActualSoFarKwh: number;
  yesterdayActualKwh: number;
  monthPredictedKwh: number;
  yearPredictedKwh: number;
  avgPrPct: number;
  yesterdayMapePct: number;
  touRevenue: PvTouRevenueSplit;
  hourly: PvForecastHourlyPoint[];
}

export interface ParkPvPeriodKpi {
  kwh: number;
  /** 同比 (%) */
  yoyPct: number;
  /** 环比 (%) */
  momPct: number;
  touSplit: {
    peakKwh: number;
    flatKwh: number;
    valleyKwh: number;
  };
}

export interface BuildingPvRankItem {
  buildingId: BuildingId;
  code: string;
  name: string;
  capacityKwp: number;
  todayPvKwh: number;
  todayPredictedKwh: number;
  selfUseKwh: number;
  exportKwh: number;
  selfUsePct: number;
  prPct: number;
  equivalentFullHours: number;
}

export interface InverterEfficiencyRankItem {
  inverterId: string;
  buildingId: BuildingId;
  buildingCode: string;
  buildingName: string;
  inverterIndex: number;
  inverterName: string;
  model: string;
  ratedKw: number;
  acOutputKw: number;
  efficiencyPct: number;
  todayKwh: number;
  status: InverterTelemetry['status'];
}

export interface ParkPvForecastSummary {
  today: ParkPvPeriodKpi;
  yesterday: ParkPvPeriodKpi;
  month: ParkPvPeriodKpi;
  year: ParkPvPeriodKpi;
  avgPrPct: number;
  yesterdayMapePct: number;
  hourly: PvForecastHourlyPoint[];
  rankings: {
    byGeneration: BuildingPvRankItem[];
    bySelfUseAndExport: BuildingPvRankItem[];
    byBuildingEfficiency: BuildingPvRankItem[];
    byInverterEfficiency: InverterEfficiencyRankItem[];
  };
}

export interface BuildingTelemetry {
  id: BuildingId;
  code: string;
  name: string;
  category: BuildingConfig['category'];
  pvCapacityKwp: number;
  pvPowerKw: number;
  todayPvKwh: number;
  selfConsumptionPct: number;
  inverterEfficiencyPct: number;
  equivalentFullHours: number;
  loadKw: number;
  todayLoadKwh: number;
  loadBreakdown: BuildingLoadBreakdown;
  sourceMix: PowerSourceMix;
  todaySourceKwh: EnergySourceMixKwh;
  carbonRateKgPerHour: number;
  todayCarbonTon: number;
  todayGreenReductionTon: number;
  carbonOffsetPct: number;
  responseTier: ResponseTier;
  upRegCapacityKw: number;
  downRegCapacityKw: number;
  isPeakShaving: boolean;
  /** 是否开启了单栋柔性控荷遥控 */
  isFlexCurtailed: boolean;
  curtailedKw: number;
  equipment: BuildingEquipment;
  hourlyCurve: BuildingHourlyPoint[];
  /** V2: 屋顶光伏组件区遥测（之和严格等于 pvPowerKw） */
  pvArrays: PvArrayTelemetry[];
  /** V2: 屋顶实体逆变器遥测（acOutputKw 之和严格等于 pvPowerKw） */
  inverters: InverterTelemetry[];
  /** V2: 本栋专属 24h 光伏概率预测与昨日复盘 */
  pvForecast: BuildingPvForecast;
}

export type StorageMode =
  | 'valley_charge'
  | 'pv_surplus_charge'
  | 'peak_discharge'
  | 'vpp_dr_discharge'
  | 'standby';

export interface StorageContainerConfig {
  id: string;
  index: number;
  localPosition: [number, number, number];
  worldPosition: [number, number, number];
  width: number;
  depth: number;
  height: number;
  ratedPowerKw: number;
  capacityKwh: number;
  protocol: 'IEC 60870-5-104';
}

export interface StorageContainerTelemetry {
  id: string;
  socPct: number;
  sohPct: number;
  tempC: number;
  coolantTempC: number;
  powerKw: number;
  status: 'charging' | 'discharging' | 'standby' | 'fault';
}

export interface StorageTouStats {
  valleyChargeKwh: number;
  flatChargeKwh: number;
  peakDischargeKwh: number;
  flatDischargeKwh: number;
  drDischargeKwh: number;
}

export interface StorageEquipment {
  cellChemistry: string;
  coolingType: string;
  pcsModel: string;
  cycleCount: number;
  healthScore: number;
  lastInspection: string;
  protocol: 'IEC 60870-5-104';
}

export interface StorageScheduleSlot24h {
  hour: number;
  mode: StorageMode;
  modeLabel: string;
  /** 计划功率 (kW)：正=充电，负=放电 */
  powerKw: number;
  expectedSocPct: number;
  touPeriod: TouPeriod;
  priceYuanPerKwh: number;
  isManualOverride: boolean;
}

export interface StorageActionLogItem {
  id: string;
  timeWindow: string;
  mode: StorageMode;
  modeLabel: string;
  avgPowerKw: number;
  energyKwh: number;
  socStartPct: number;
  socEndPct: number;
  avgPriceYuanPerKwh: number;
  sourceNote: string;
  status: 'completed' | 'active' | 'planned';
}

export interface StorageStationTelemetry {
  id: 'storage';
  name: string;
  shortName: string;
  protocol: 'IEC 60870-5-104';
  ratedPowerKw: number;
  capacityKwh: number;
  socPct: number;
  usableEnergyKwh: number;
  /** 实时功率 kW：正=充电，负=放电 */
  powerKw: number;
  mode: StorageMode;
  modeLabel: string;
  /** 电池当前存电中来自余光入储的比例 (0..1) */
  greenEnergyRatio: number;
  pvSurplusChargeKwh: number;
  gridValleyChargeKwh: number;
  totalChargeKwh: number;
  totalDischargeKwh: number;
  efficiencyPct: number;
  touStats: StorageTouStats;
  todayChargeCostYuan: number;
  todayDischargeRevenueYuan: number;
  arbitrageYuan: number;
  upRegCapacityKw: number;
  downRegCapacityKw: number;
  containers: StorageContainerTelemetry[];
  equipment: StorageEquipment;
  /** V2: 24 小时逐时充放计划（随天气/策略/直控动态重算） */
  schedule24h: StorageScheduleSlot24h[];
  /** V2: 今日动态分时段充放电明细日志 */
  todayActionLogs: StorageActionLogItem[];
}

export type ChargingPileType = 'dc_fast' | 'ac_slow';
export type ChargingPileStatus =
  | 'charging'
  | 'idle'
  | 'occupied_idle'
  | 'reserved'
  | 'vpp_throttled';

export interface ChargingPileConfig {
  id: string;
  index: number;
  type: ChargingPileType;
  ratedPowerKw: number;
  row: 'north_dc' | 'south_ac';
  localPosition: [number, number, number];
  worldPosition: [number, number, number];
  chargerWorldPosition: [number, number, number];
  /** 车辆停泊朝向（绕 Y 轴弧度，已叠加园区 28° 旋转角） */
  bayRotationY: number;
  protocol: 'OCPP 1.6J';
}

export interface ChargingPileTelemetry {
  id: string;
  index: number;
  type: ChargingPileType;
  ratedPowerKw: number;
  status: ChargingPileStatus;
  powerKw: number;
  vehiclePlate: string | null;
  vehicleColor: string | null;
  vehicleModel: string | null;
  vehicleSoc: number | null;
  targetSoc: number | null;
  sessionKwh: number;
  remainingMinutes: number;
  worldPosition: [number, number, number];
  bayRotationY: number;
}

export interface ChargingHourlyPoint {
  hour: number;
  powerKw: number;
  pvDirectKw: number;
}

export interface ChargingStationTelemetry {
  id: 'charging';
  name: string;
  protocol: 'OCPP 1.6J';
  controlMode: ChargingControlMode;
  totalPiles: number;
  dcCount: number;
  acCount: number;
  ratedPowerKw: number;
  canopyPvKwp: number;
  canopyPvPowerKw: number;
  activePiles: number;
  throttledPiles: number;
  totalPowerKw: number;
  /** 光伏直供充电占比 (0..1) */
  pvDirectRatio: number;
  sourceMix: PowerSourceMix;
  todaySourceKwh: EnergySourceMixKwh;
  todayChargeKwh: number;
  todayDcChargeKwh: number;
  todayAcChargeKwh: number;
  dcServiceRevenueYuan: number;
  acServiceRevenueYuan: number;
  greenDirectBonusYuan: number;
  todayServiceRevenueYuan: number;
  todaySessionCount: number;
  upRegCapacityKw: number;
  downRegCapacityKw: number;
  isVppThrottled: boolean;
  piles: ChargingPileTelemetry[];
  hourlyTrend: ChargingHourlyPoint[];
}

export interface HourlyPricePoint {
  hour: number;
  /** 日前电价 (元/MWh) */
  dayAheadPrice: number;
  /** 实时预测电价 (元/MWh) */
  realTimePrice: number;
  /** 预测区间下界 P10 (元/MWh) */
  p10Price: number;
  /** 预测区间上界 P90 (元/MWh) */
  p90Price: number;
  /** 省内现货均价 (元/MWh) */
  provinceAvgPrice: number;
  /** 园区 110kV 节点电价 (元/MWh) */
  nodePrice: number;
  /** 节点价差 = nodePrice - provinceAvgPrice (元/MWh) */
  nodeSpread: number;
  /** 实时-日前价差 = realTimePrice - dayAheadPrice (元/MWh) */
  spreadValue: number;
  spreadDirection: 'rt_higher' | 'da_higher';
  /** 建议日前申报系数（如 1.20 / 1.00 / 0.80） */
  suggestedBidFactor: number;
  touPeriod: TouPeriod;
  /** 工商业分时目录参考价 (元/kWh) */
  touRetailPriceYuanPerKwh: number;
  /** 备用/辅助服务出清参考价 (元/MWh) */
  reserveClearingPrice: number;
}

export interface YesterdayPricePoint {
  hour: number;
  /** 昨日预测现货电价 (元/MWh) */
  predictedPrice: number;
  /** 昨日实际出清现货电价 (元/MWh) */
  actualPrice: number;
  /** 昨日目录分时电价 (元/kWh) */
  touRetailPriceYuanPerKwh: number;
  /** 绝对百分比误差 (%) */
  apePct: number;
}

export interface PriceForecastData {
  nodeName: string;
  generatedAt: string;
  currentTouPeriod: TouPeriod;
  currentRetailPriceYuanPerKwh: number;
  currentDayAheadPrice: number;
  currentRealTimePrice: number;
  /** 日间综合晴空指数 (0..1.15)，与光伏辐照物理耦合 */
  clearSkyIndex: number;
  hourly: HourlyPricePoint[];
  /** V2: 昨日 24h 预测 vs 实际现货电价复盘曲线 */
  yesterdayHourly: YesterdayPricePoint[];
  /** V2: 昨日优化调度较固定目录购电 BAU 多省金额 (元) */
  yesterdayExtraSavingsYuan: number;
  /** 气象综合价格方向评分 (-1..+1，正偏涨价，负偏低价) */
  weatherScore: number;
  strategyTags: string[];
  yesterdayMapePct: number;
  similarLoadDate: string;
  similarPriceDate: string;
  optimalChargeHours: number[];
  optimalDischargeHours: number[];
}

export type DemandResponseStage =
  | 'idle'
  | 'invited'
  | 'declared'
  | 'cleared'
  | 'executing'
  | 'settled';

export interface DemandResponseBreakdown {
  storageKw: number;
  chargingKw: number;
  buildingsKw: number;
}

export interface DemandResponseState {
  stage: DemandResponseStage;
  stageLabel: string;
  protocol: 'OpenADR 3.0';
  eventId: string;
  eventTitle: string;
  windowLabel: string;
  targetReductionKw: number;
  subsidyPriceYuanPerKwh: number;
  declaredKw: number;
  clearedKw: number;
  actualReductionKw: number;
  achievementPct: number;
  estimatedRevenueYuan: number;
  executionProgressPct: number;
  timeLabels: string[];
  baselineSeries: number[];
  actualSeries: number[];
  breakdown: DemandResponseBreakdown;
}

export type ParkEventLevel = 'info' | 'success' | 'warning';
export type ParkEventCategory =
  | 'dispatch'
  | 'pv'
  | 'storage'
  | 'charging'
  | 'dr'
  | 'market'
  | 'weather'
  | 'carbon';

export interface ParkEventItem {
  id: string;
  time: string;
  level: ParkEventLevel;
  category: ParkEventCategory;
  message: string;
  targetEntityId?: EntityId;
  alarmId?: string;
}

export interface ParkHourlyForecastPoint {
  hour: number;
  pvKw: number;
  loadKw: number;
  chargingKw: number;
  netLoadKw: number;
}

export interface ParkCarbonSummary {
  carbonIntensityGPerKwh: number;
  carbonRateKgPerHour: number;
  todayCarbonTon: number;
  todayGreenReductionTon: number;
  todayCarbonOffsetPct: number;
  annualCarbonTargetTon: number;
  annualCarbonAchievedTon: number;
  annualTargetProgressPct: number;
  coalSavedTon: number;
  treesPlantedEquivalent: number;
}

export interface ParkRevenueSummary {
  /** 光伏自发自用节省电费 (元) */
  pvSelfUseSavingsYuan: number;
  /** 余电上网收入 (元) */
  pvExportRevenueYuan: number;
  /** 液冷储能峰谷套利净收益 (元) */
  storageArbitrageYuan: number;
  /** 光储充充电服务与绿电增利 (元) */
  chargingServiceYuan: number;
  /** 需求响应 DR 激励收益 (元) */
  drSubsidyYuan: number;
  /** AGC 调频辅助服务预留口径收益 (元) */
  agcReserveReservedYuan: number;
  /** 今日综合总收益 (元) */
  totalTodayYuan: number;
}

// ============================================================================
// V2: 四本收益明账、主变电能质量、EMS 优先级仲裁控制与模拟告警
// ============================================================================

export interface PvLedgerDetail {
  selfUsePeakYuan: number;
  selfUseFlatYuan: number;
  selfUseValleyYuan: number;
  selfUseSavingsYuan: number;
  exportRevenueYuan: number;
  totalYuan: number;
  staticPaybackYears: number;
  capexWanYuan: number;
}

export interface StorageLedgerDetail {
  peakDischargeGrossYuan: number;
  gridChargeCostYuan: number;
  arbitrageNetYuan: number;
  /** 储能参与 VPP 响应归因参考值（展示分摊贡献，不重复计入 grandTotalYuan） */
  vppShareReferenceYuan: number;
  totalYuan: number;
  staticPaybackYears: number;
  capexWanYuan: number;
}

export interface ChargingLedgerDetail {
  dcChargeKwh: number;
  acChargeKwh: number;
  dcServiceFeeYuan: number;
  acServiceFeeYuan: number;
  greenDirectBonusYuan: number;
  sessionCount: number;
  totalYuan: number;
}

export interface VppTotalLedgerDetail {
  drSubsidyYuan: number;
  agcReserveReservedYuan: number;
  totalYuan: number;
}

export interface FourLedgerPeriodSnapshot {
  period: LedgerPeriodKey;
  periodLabel: string;
  pv: PvLedgerDetail;
  storage: StorageLedgerDetail;
  charging: ChargingLedgerDetail;
  vpp: VppTotalLedgerDetail;
  /** 严格守恒：pv.totalYuan + storage.totalYuan + charging.totalYuan + vpp.totalYuan */
  grandTotalYuan: number;
  sharesPct: {
    pv: number;
    storage: number;
    charging: number;
    vpp: number;
  };
}

export interface FourLedgerRevenue {
  today: FourLedgerPeriodSnapshot;
  month: FourLedgerPeriodSnapshot;
  year: FourLedgerPeriodSnapshot;
  /** 对比无光储充协同 BAU 基线的今日净增收益 (元) */
  todayVsBauDeltaYuan: number;
  /** 昨日优化策略对比固定目录购电多省金额 (元) */
  yesterdayExtraSavingsYuan: number;
}

export interface GridQualityMetrics {
  /** 今日 PCC 最高需量 (kW) */
  maxDemandKw: number;
  /** 今日最高需量发生时刻 (HH:mm) */
  maxDemandTime: string;
  /** 园区综合功率因数 (0.85..0.99) */
  powerFactor: number;
  powerFactorGrade: '优良' | '合格' | '偏低';
  /** 当前主变需量保护红线 (kW) */
  demandLimitKw: number;
  /** 距离需量红线裕度 (kW) */
  demandHeadroomKw: number;
  /** 防逆流裕度 (kW) */
  antiBackflowMarginKw: number;
  isNearDemandLimit: boolean;
}

export interface VppControlState {
  strategy: ParkDispatchStrategy;
  strategyLabel: string;
  /** 主变需量红线阈值 (kW)，默认 3200 kW */
  demandLimitKw: number;
  /** 手动协同削峰目标 (kW) */
  manualPeakShaveKw: number;
  /** 液冷储能控制模式 */
  storageControlMode: 'auto' | 'manual';
  /** 储能手动直控设定功率 (kW)：-1500(满放)..+1500(满充) */
  storageManualPowerKw: number;
  /** 光储充有序充电模式 */
  chargingMode: ChargingControlMode;
  /** 8 栋建筑柔性控荷开关（1#～3# HVAC -25% / 4#～8# 产线 -15%） */
  buildingFlexCurtailMap: Record<BuildingId, boolean>;
  /** Priority-Ordered EMS 仲裁栈当前生效层级 (1..5) */
  arbitrationPriority: 1 | 2 | 3 | 4 | 5;
  arbitrationLabel: string;
  arbitrationReason: string;
  /** 手动协同削峰实时拆解 */
  manualDispatchBreakdown: DemandResponseBreakdown;
}

export interface SimulatedAlarmItem {
  id: string;
  kind: SimulatedAlarmKind;
  title: string;
  description: string;
  severity: 'warning' | 'critical';
  targetEntityId: EntityId;
  assetTarget: AssetHighlightTarget;
  triggeredAt: string;
  status: 'active' | 'isolated' | 'resolved';
  impactSummary: string;
}

export interface TourStationDef {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  narration: string;
  position: [number, number, number];
  target: [number, number, number];
  durationSeconds: number;
  focusEntityId?: EntityId | null;
}

export interface VppAggregationSummary {
  totalUpRegKw: number;
  totalDownRegKw: number;
  /** 秒级/快速调节（储能为主） */
  fastStorageUpKw: number;
  /** 分钟级调节（有序充电为主） */
  chargingFlexUpKw: number;
  /** 小时级建筑柔性负荷 */
  hourlyTierUpKw: number;
  /** 日前计划型工业厂房负荷 */
  dayAheadTierUpKw: number;
  activeResponseKw: number;
}

export interface ParkTelemetrySnapshot {
  timestamp: string;
  simulatedHour: number;
  formattedTime: string;
  weather: WeatherState;
  solar: SolarPosition;
  /** 全园总光伏出力 (kW) = buildingPvKw + canopyPvKw */
  totalPvKw: number;
  buildingPvKw: number;
  canopyPvKw: number;
  /** 8 栋建筑总实时负荷 (kW) */
  totalBuildingLoadKw: number;
  /** 光储充站总充电负荷 (kW) */
  totalChargingKw: number;
  /** 全园总用电负荷 (kW) = totalBuildingLoadKw + totalChargingKw */
  totalLoadKw: number;
  /** 园区液冷储能电站净功率 (kW)：正=充电，负=放电 */
  storagePowerKw: number;
  storageChargeKw: number;
  storageDischargeKw: number;
  /**
   * 并网联络线功率 (kW)：正=向电网购电，负=余电上网
   * 严格功率守恒：gridPowerKw === totalBuildingLoadKw + totalChargingKw - totalPvKw + storageChargeKw - storageDischargeKw
   */
  gridPowerKw: number;
  gridImportKw: number;
  gridExportKw: number;
  /** 主变额定容量 4000 kVA */
  transformerRatedKva: number;
  /** 主变负载率 (%) */
  transformerLoadPct: number;
  /** 功率守恒校验残差 (kW)，应始终接近 0 */
  powerBalanceResidualKw: number;
  parkSourceMix: PowerSourceMix;
  todaySourceKwh: EnergySourceMixKwh;
  todayPvKwh: number;
  todayLoadKwh: number;
  todayGridImportKwh: number;
  todayGridExportKwh: number;
  /** 实时新能源占比 (%) */
  renewableRatioPct: number;
  /** 今日绿电自给率 (%) */
  selfSufficiencyPct: number;
  carbonIntensityGPerKwh: number;
  carbon: ParkCarbonSummary;
  revenue: ParkRevenueSummary;
  vppAggregation: VppAggregationSummary;
  buildings: BuildingTelemetry[];
  storage: StorageStationTelemetry;
  charging: ChargingStationTelemetry;
  hourlyForecast: ParkHourlyForecastPoint[];
  priceForecast: PriceForecastData;
  dr: DemandResponseState;
  events: ParkEventItem[];
  /** V2: 全园光伏概率预测、PR 趋势与 23 台逆变器效率排名 */
  pvForecastSummary: ParkPvForecastSummary;
  /** V2: 光/储/充/VPP 四本收益明账（今日/本月/本年） */
  fourLedgers: FourLedgerRevenue;
  /** V2: 主变安全与电能质量 3 项核心指标 */
  gridQuality: GridQualityMetrics;
  /** V2: Priority-Ordered EMS 控制器仲裁状态与四大遥控设定 */
  vppControls: VppControlState;
  /** V2: 模拟运维告警列表 */
  activeAlarms: SimulatedAlarmItem[];
}

export interface SimulationStepOptions {
  simulatedHour: number;
  timeSpeed: TimeSpeed;
  weatherOverride: WeatherCondition | null;
}

export interface ExternalBaySyncPayload {
  status?: ChargingPileStatus;
  vehiclePlate?: string | null;
  vehicleColor?: string | null;
  vehicleModel?: string | null;
  vehicleSoc?: number | null;
  targetSoc?: number | null;
}

/**
 * 统一园区数据适配接口（当前由 SimulationEngine 实现，未来可无缝替换为真实 IoT / SCADA 网关适配器）
 */
export interface IParkDataProvider {
  readonly name: string;
  getSnapshot(): ParkTelemetrySnapshot;
  step(dtSeconds: number, options: SimulationStepOptions): ParkTelemetrySnapshot;
  setWeather(weather: WeatherState): void;
  setWeatherOverride(override: WeatherCondition | null): void;
  setSimulatedHour(hour: number): void;
  syncExternalChargingBay?(bayIndex: number, update: ExternalBaySyncPayload): void;
  triggerDrInvite(targetKw?: number): DemandResponseState;
  submitDrBid(declaredKw?: number): DemandResponseState;
  clearDrMarket(): DemandResponseState;
  startDrExecution(): DemandResponseState;
  settleDrEvent(): DemandResponseState;
  resetDr(): DemandResponseState;
  // V2 DERMS 实时遥控与模拟告警
  setDispatchStrategy?(strategy: ParkDispatchStrategy): void;
  setDemandLimitKw?(limitKw: number): void;
  setManualPeakShaveKw?(targetKw: number): void;
  setStorageControl?(mode: 'auto' | 'manual', manualPowerKw?: number): void;
  setChargingMode?(mode: ChargingControlMode): void;
  setBuildingFlexCurtail?(buildingId: BuildingId, enabled: boolean): void;
  resetAllControls?(): void;
  triggerSimulatedAlarm?(kind: SimulatedAlarmKind): SimulatedAlarmItem;
  isolateAlarm?(alarmId: string): void;
  resolveAlarm?(alarmId: string): void;
}
