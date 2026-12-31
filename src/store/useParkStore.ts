import { create } from 'zustand';
import { TOUR_STATIONS } from '../config/parkConfig';
import { parkSimulationEngine } from '../services/simulationEngine';
import { getCurrentParkHour, startWeatherPolling } from '../services/weatherService';
import type {
  AssetHighlightTarget,
  BuildingId,
  CameraPreset,
  ChargingControlMode,
  EntityId,
  ExternalBaySyncPayload,
  ParkDispatchStrategy,
  ParkTelemetrySnapshot,
  QualityMode,
  RightPanelTab,
  SimulatedAlarmItem,
  SimulatedAlarmKind,
  TimeSpeed,
  VppControlState,
  WeatherCondition,
  WeatherState,
} from '../types/vpp';

/** 左侧栏 Tab（保留 V1 旧值以向后兼容，新增 V2 'pv_forecast'） */
export type LeftPanelTab = 'overview' | 'ranking' | 'pv_forecast' | 'price' | 'vpp' | 'carbon';

export interface ParkStoreState {
  // ===== 面板折叠状态（默认采用 B 极简收起模式） =====
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  demoBarOpen: boolean;
  eventLogOpen: boolean;
  cleanMode: boolean;
  activeLeftTab: LeftPanelTab;
  activeRightTab: RightPanelTab;

  // ===== 3D 场景交互与视角状态 =====
  selectedEntityId: EntityId | null;
  hoveredEntityId: EntityId | null;
  /** V2: 3D 屋顶组件区 / 逆变器 / 液冷舱「指哪亮哪」联动高亮目标 */
  highlightedAsset: AssetHighlightTarget;
  /** V2: 一键「能碳热力着色」开关（默认 false） */
  heatmapEnabled: boolean;
  /** V2: 5 站自动巡航导览状态 */
  tourActive: boolean;
  tourStationIndex: number;
  cameraPreset: CameraPreset;
  /** 每次切换视角或聚焦建筑时递增，通知 3D 相机执行平滑过渡 */
  cameraTransitionToken: number;
  showEnergyFlow: boolean;
  showLabels: boolean;
  qualityMode: QualityMode;

  // ===== 时间与气象控制 =====
  isLiveTime: boolean;
  simulatedHour: number;
  timeSpeed: TimeSpeed;
  isPaused: boolean;
  weatherOverride: WeatherCondition | null;

  // ===== 核心 VPP 实时遥测、控制态与运维告警 =====
  telemetry: ParkTelemetrySnapshot;
  vppControls: VppControlState;
  activeAlarms: SimulatedAlarmItem[];

  // ===== 视角与面板 Actions =====
  selectEntity: (id: EntityId | null, keepRightPanelOpen?: boolean) => void;
  setHoveredEntity: (id: EntityId | null) => void;
  setHighlightedAsset: (asset: AssetHighlightTarget) => void;
  /** 聚焦并高亮指定屋顶光伏组件区、实体逆变器、液冷舱或充电桩 */
  focusAsset: (asset: AssetHighlightTarget) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  toggleLeftPanel: (open?: boolean) => void;
  setActiveLeftTab: (tab: LeftPanelTab) => void;
  toggleRightPanel: (open?: boolean) => void;
  setActiveRightTab: (tab: RightPanelTab) => void;
  toggleDemoBar: (open?: boolean) => void;
  toggleEventLog: (open?: boolean) => void;
  toggleCleanMode: (enabled?: boolean) => void;
  toggleEnergyFlow: (show?: boolean) => void;
  toggleLabels: (show?: boolean) => void;
  toggleHeatmap: (enabled?: boolean) => void;
  setQualityMode: (mode: QualityMode) => void;

  // ===== V2 自动巡航导览 Actions =====
  startTour: (startIndex?: number) => void;
  stopTour: () => void;
  setTourStationIndex: (index: number) => void;
  nextTourStation: () => void;

  // ===== 时间与气象 Actions =====
  setLiveTime: (isLive: boolean) => void;
  setSimulatedHour: (hour: number) => void;
  setTimeSpeed: (speed: TimeSpeed) => void;
  togglePaused: (paused?: boolean) => void;
  setWeatherOverride: (override: WeatherCondition | null) => void;
  syncWeatherFromService: (weather: WeatherState) => void;
  tickSimulation: (dtSeconds: number) => void;
  syncExternalChargingBay: (bayIndex: number, update: ExternalBaySyncPayload) => void;

  // ===== V2 四大 VPP 实时遥控 Actions =====
  setDispatchStrategy: (strategy: ParkDispatchStrategy) => void;
  setDemandLimitKw: (limitKw: number) => void;
  setManualPeakShaveKw: (targetKw: number) => void;
  setStorageControl: (mode: 'auto' | 'manual', manualPowerKw?: number) => void;
  setChargingMode: (mode: ChargingControlMode) => void;
  setBuildingFlexCurtail: (buildingId: BuildingId, enabled: boolean) => void;
  resetAllControls: () => void;

  // ===== V2 模拟设备告警处置闭环 Actions =====
  triggerSimulatedAlarm: (kind: SimulatedAlarmKind) => SimulatedAlarmItem;
  isolateAlarm: (alarmId: string) => void;
  resolveAlarm: (alarmId: string) => void;

  // ===== DR 五步闭环操作 =====
  triggerDrInvite: (targetKw?: number) => void;
  submitDrBid: (declaredKw?: number) => void;
  clearDrMarket: () => void;
  startDrExecution: () => void;
  settleDrEvent: () => void;
  resetDr: () => void;
}

const initialSnapshot = parkSimulationEngine.getSnapshot();

function syncDerived(snapshot: ParkTelemetrySnapshot) {
  return {
    telemetry: snapshot,
    vppControls: snapshot.vppControls,
    activeAlarms: snapshot.activeAlarms,
  };
}

export const useParkStore = create<ParkStoreState>((set, get) => ({
  // 默认采用 B 极简收起模式：首屏全画幅展示 3D 零碳园区
  leftPanelOpen: false,
  rightPanelOpen: false,
  demoBarOpen: false,
  eventLogOpen: false,
  cleanMode: false,
  activeLeftTab: 'overview',
  activeRightTab: 'dispatch',

  selectedEntityId: null,
  hoveredEntityId: null,
  highlightedAsset: null,
  heatmapEnabled: false,
  tourActive: false,
  tourStationIndex: 0,
  cameraPreset: 'overview',
  cameraTransitionToken: 0,
  showEnergyFlow: true,
  showLabels: true,
  qualityMode: 'smooth',

  isLiveTime: true,
  simulatedHour: initialSnapshot.simulatedHour,
  timeSpeed: 1,
  isPaused: false,
  weatherOverride: null,

  telemetry: initialSnapshot,
  vppControls: initialSnapshot.vppControls,
  activeAlarms: initialSnapshot.activeAlarms,

  selectEntity: (id, keepRightPanelOpen = false) =>
    set((state) => {
      if (id === null) {
        return {
          selectedEntityId: null,
          highlightedAsset: null,
          rightPanelOpen: keepRightPanelOpen ? state.rightPanelOpen : false,
        };
      }
      return {
        selectedEntityId: id,
        rightPanelOpen: true,
        cleanMode: false,
        tourActive: false,
        cameraPreset: id === 'storage' ? 'storage' : id === 'charging' ? 'charging' : 'entity',
        cameraTransitionToken: state.cameraTransitionToken + 1,
      };
    }),

  setHoveredEntity: (id) => set({ hoveredEntityId: id }),

  setHighlightedAsset: (asset) => set({ highlightedAsset: asset }),

  focusAsset: (asset) =>
    set((state) => {
      if (!asset) {
        return { highlightedAsset: null };
      }
      const entityId: EntityId =
        'buildingId' in asset ? asset.buildingId : asset.entityId;
      return {
        selectedEntityId: entityId,
        highlightedAsset: asset,
        rightPanelOpen: true,
        cleanMode: false,
        tourActive: false,
        cameraPreset:
          entityId === 'storage' ? 'storage' : entityId === 'charging' ? 'charging' : 'entity',
        cameraTransitionToken: state.cameraTransitionToken + 1,
      };
    }),

  setCameraPreset: (preset) =>
    set((state) => ({
      cameraPreset: preset,
      tourActive: false,
      cameraTransitionToken: state.cameraTransitionToken + 1,
      selectedEntityId:
        preset === 'overview' || preset === 'entrance' ? null : state.selectedEntityId,
    })),

  toggleLeftPanel: (open) =>
    set((state) => ({
      leftPanelOpen: open ?? !state.leftPanelOpen,
      cleanMode: open ? false : state.cleanMode,
    })),

  setActiveLeftTab: (tab) =>
    set({
      activeLeftTab: tab,
      leftPanelOpen: true,
      cleanMode: false,
    }),

  toggleRightPanel: (open) =>
    set((state) => ({
      rightPanelOpen: open ?? !state.rightPanelOpen,
      cleanMode: open ? false : state.cleanMode,
    })),

  setActiveRightTab: (tab) =>
    set({
      activeRightTab: tab,
      selectedEntityId: null,
      rightPanelOpen: true,
      cleanMode: false,
    }),

  toggleDemoBar: (open) =>
    set((state) => ({
      demoBarOpen: open ?? !state.demoBarOpen,
      cleanMode: open ? false : state.cleanMode,
    })),

  toggleEventLog: (open) =>
    set((state) => ({
      eventLogOpen: open ?? !state.eventLogOpen,
      cleanMode: open ? false : state.cleanMode,
    })),

  toggleCleanMode: (enabled) =>
    set((state) => {
      const next = enabled ?? !state.cleanMode;
      return next
        ? {
            cleanMode: true,
            leftPanelOpen: false,
            rightPanelOpen: false,
            demoBarOpen: false,
            eventLogOpen: false,
          }
        : { cleanMode: false };
    }),

  toggleEnergyFlow: (show) =>
    set((state) => ({ showEnergyFlow: show ?? !state.showEnergyFlow })),

  toggleLabels: (show) =>
    set((state) => ({ showLabels: show ?? !state.showLabels })),

  toggleHeatmap: (enabled) =>
    set((state) => ({ heatmapEnabled: enabled ?? !state.heatmapEnabled })),

  setQualityMode: (mode) => set({ qualityMode: mode }),

  startTour: (startIndex = 0) =>
    set((state) => {
      const safeIdx =
        ((startIndex % TOUR_STATIONS.length) + TOUR_STATIONS.length) % TOUR_STATIONS.length;
      return {
        tourActive: true,
        tourStationIndex: safeIdx,
        demoBarOpen: false,
        eventLogOpen: false,
        cleanMode: false,
        cameraTransitionToken: state.cameraTransitionToken + 1,
      };
    }),

  stopTour: () => set({ tourActive: false }),

  setTourStationIndex: (index) =>
    set((state) => {
      const safeIdx =
        ((index % TOUR_STATIONS.length) + TOUR_STATIONS.length) % TOUR_STATIONS.length;
      return {
        tourStationIndex: safeIdx,
        cameraTransitionToken: state.cameraTransitionToken + 1,
      };
    }),

  nextTourStation: () =>
    set((state) => ({
      tourStationIndex: (state.tourStationIndex + 1) % TOUR_STATIONS.length,
      cameraTransitionToken: state.cameraTransitionToken + 1,
    })),

  setLiveTime: (isLive) => {
    if (isLive) {
      const liveHour = getCurrentParkHour();
      parkSimulationEngine.setSimulatedHour(liveHour);
      set({
        isLiveTime: true,
        timeSpeed: 1,
        simulatedHour: liveHour,
        ...syncDerived(parkSimulationEngine.getSnapshot()),
      });
    } else {
      set({ isLiveTime: false });
    }
  },

  setSimulatedHour: (hour) => {
    const normalized = ((hour % 24) + 24) % 24;
    parkSimulationEngine.setSimulatedHour(normalized);
    set({
      isLiveTime: false,
      simulatedHour: normalized,
      ...syncDerived(parkSimulationEngine.getSnapshot()),
    });
  },

  setTimeSpeed: (speed) =>
    set((state) => ({
      timeSpeed: speed,
      isLiveTime: speed === 1 ? state.isLiveTime : false,
    })),

  togglePaused: (paused) =>
    set((state) => ({ isPaused: paused ?? !state.isPaused })),

  setWeatherOverride: (override) => {
    parkSimulationEngine.setWeatherOverride(override);
    set({
      weatherOverride: override,
      ...syncDerived(parkSimulationEngine.getSnapshot()),
    });
  },

  syncWeatherFromService: (weather) => {
    parkSimulationEngine.setWeather(weather);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  tickSimulation: (dtSeconds) => {
    const state = get();
    if (state.isPaused) return;

    const nextHour = state.isLiveTime
      ? getCurrentParkHour()
      : (((state.simulatedHour + (dtSeconds * state.timeSpeed) / 3600) % 24) + 24) % 24;

    const nextTelemetry = parkSimulationEngine.step(dtSeconds, {
      simulatedHour: nextHour,
      timeSpeed: state.isLiveTime ? 1 : state.timeSpeed,
      weatherOverride: state.weatherOverride,
    });

    set({
      simulatedHour: nextHour,
      ...syncDerived(nextTelemetry),
    });
  },

  syncExternalChargingBay: (bayIndex, update) => {
    parkSimulationEngine.syncExternalChargingBay(bayIndex, update);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  // ===== V2 四大 VPP 实时遥控 =====

  setDispatchStrategy: (strategy) => {
    parkSimulationEngine.setDispatchStrategy(strategy);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  setDemandLimitKw: (limitKw) => {
    parkSimulationEngine.setDemandLimitKw(limitKw);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  setManualPeakShaveKw: (targetKw) => {
    parkSimulationEngine.setManualPeakShaveKw(targetKw);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  setStorageControl: (mode, manualPowerKw) => {
    parkSimulationEngine.setStorageControl(mode, manualPowerKw);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  setChargingMode: (mode) => {
    parkSimulationEngine.setChargingMode(mode);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  setBuildingFlexCurtail: (buildingId, enabled) => {
    parkSimulationEngine.setBuildingFlexCurtail(buildingId, enabled);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  resetAllControls: () => {
    parkSimulationEngine.resetAllControls();
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  // ===== V2 模拟告警处置闭环 =====

  triggerSimulatedAlarm: (kind) => {
    const alarm = parkSimulationEngine.triggerSimulatedAlarm(kind);
    set({
      ...syncDerived(parkSimulationEngine.getSnapshot()),
      highlightedAsset: alarm.assetTarget,
    });
    return alarm;
  },

  isolateAlarm: (alarmId) => {
    parkSimulationEngine.isolateAlarm(alarmId);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  resolveAlarm: (alarmId) => {
    parkSimulationEngine.resolveAlarm(alarmId);
    set({
      ...syncDerived(parkSimulationEngine.getSnapshot()),
      highlightedAsset: null,
    });
  },

  // ===== DR 五步闭环 =====

  triggerDrInvite: (targetKw) => {
    parkSimulationEngine.triggerDrInvite(targetKw);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  submitDrBid: (declaredKw) => {
    parkSimulationEngine.submitDrBid(declaredKw);
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  clearDrMarket: () => {
    parkSimulationEngine.clearDrMarket();
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  startDrExecution: () => {
    parkSimulationEngine.startDrExecution();
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  settleDrEvent: () => {
    parkSimulationEngine.settleDrEvent();
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },

  resetDr: () => {
    parkSimulationEngine.resetDr();
    set(syncDerived(parkSimulationEngine.getSnapshot()));
  },
}));

/**
 * 启动园区后台实时驱动（10 分钟实况天气轮询 + 1 秒 VPP 仿真步进）
 * 建议在 App 根组件 useEffect 中调用一次，并返回卸载清理函数。
 */
export function startParkRuntime(tickIntervalMs: number = 1000): () => void {
  const stopWeather = startWeatherPolling((weather) => {
    useParkStore.getState().syncWeatherFromService(weather);
  });

  let lastTime = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const dtSeconds = Math.min(3, Math.max(0.1, (now - lastTime) / 1000));
    lastTime = now;
    useParkStore.getState().tickSimulation(dtSeconds);
  }, tickIntervalMs);

  return () => {
    stopWeather();
    clearInterval(timer);
  };
}
