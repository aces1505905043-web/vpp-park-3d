/**
 * 零碳智慧园区 VPP 数字孪生核心强类型共享契约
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
}

export interface BuildingConfig {
  id: BuildingId;
  code: string;
  name: string;
  category: 'office' | 'service' | 'lab' | 'factory';
  shape: 'l_corner' | 'box';
  center: [number, number, number];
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
  curtailedKw: number;
  equipment: BuildingEquipment;
  hourlyCurve: BuildingHourlyPoint[];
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
}

export interface StorageStationTelemetry {
  id: 'storage';
  name: string;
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
  /** 车辆停泊朝向（绕 Y 轴弧度） */
  bayRotationY: number;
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
  todayServiceRevenueYuan: number;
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

export interface PriceForecastData {
  nodeName: string;
  generatedAt: string;
  currentTouPeriod: TouPeriod;
  currentRetailPriceYuanPerKwh: number;
  currentDayAheadPrice: number;
  currentRealTimePrice: number;
  hourly: HourlyPricePoint[];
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
  /** 储能峰谷套利净收益 (元) */
  storageArbitrageYuan: number;
  /** 光储充充电服务收益 (元) */
  chargingServiceYuan: number;
  /** 需求响应 DR 激励收益 (元) */
  drSubsidyYuan: number;
  /** AGC 调频辅助服务预留口径收益 (元) */
  agcReserveReservedYuan: number;
  /** 今日综合总收益 (元) */
  totalTodayYuan: number;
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
  /** 地上储能净功率 (kW)：正=充电，负=放电 */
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
}
