import { create } from 'zustand';
import { parkSimulationEngine } from '../services/simulationEngine';
import { getCurrentParkHour, startWeatherPolling } from '../services/weatherService';
import type {
  CameraPreset,
  EntityId,
  ExternalBaySyncPayload,
  ParkTelemetrySnapshot,
  QualityMode,
  TimeSpeed,
  WeatherCondition,
  WeatherState,
} from '../types/vpp';

export type LeftPanelTab = 'overview' | 'ranking' | 'price' | 'vpp' | 'carbon';

export interface ParkStoreState {
  // ===== 面板折叠状态（默认采用 B 极简收起模式） =====
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  demoBarOpen: boolean;
  eventLogOpen: boolean;
  cleanMode: boolean;
  activeLeftTab: LeftPanelTab;

  // ===== 3D 场景交互与视角状态 =====
  selectedEntityId: EntityId | null;
  hoveredEntityId: EntityId | null;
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

  // ===== 核心 VPP 实时遥测快照 =====
  telemetry: ParkTelemetrySnapshot;

  // ===== Actions =====
  selectEntity: (id: EntityId | null, keepRightPanelOpen?: boolean) => void;
  setHoveredEntity: (id: EntityId | null) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  toggleLeftPanel: (open?: boolean) => void;
  setActiveLeftTab: (tab: LeftPanelTab) => void;
  toggleRightPanel: (open?: boolean) => void;
  toggleDemoBar: (open?: boolean) => void;
  toggleEventLog: (open?: boolean) => void;
  toggleCleanMode: (enabled?: boolean) => void;
  toggleEnergyFlow: (show?: boolean) => void;
  toggleLabels: (show?: boolean) => void;
  setQualityMode: (mode: QualityMode) => void;
  setLiveTime: (isLive: boolean) => void;
  setSimulatedHour: (hour: number) => void;
  setTimeSpeed: (speed: TimeSpeed) => void;
  togglePaused: (paused?: boolean) => void;
  setWeatherOverride: (override: WeatherCondition | null) => void;
  syncWeatherFromService: (weather: WeatherState) => void;
  tickSimulation: (dtSeconds: number) => void;
  syncExternalChargingBay: (bayIndex: number, update: ExternalBaySyncPayload) => void;

  // ===== DR 五步闭环操作 =====
  triggerDrInvite: (targetKw?: number) => void;
  submitDrBid: (declaredKw?: number) => void;
  clearDrMarket: () => void;
  startDrExecution: () => void;
  settleDrEvent: () => void;
  resetDr: () => void;
}

const initialSnapshot = parkSimulationEngine.getSnapshot();

export const useParkStore = create<ParkStoreState>((set, get) => ({
  // 默认采用 B 极简收起模式：首屏全画幅展示 3D 零碳园区
  leftPanelOpen: false,
  rightPanelOpen: false,
  demoBarOpen: false,
  eventLogOpen: false,
  cleanMode: false,
  activeLeftTab: 'overview',

  selectedEntityId: null,
  hoveredEntityId: null,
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

  selectEntity: (id, keepRightPanelOpen = false) =>
    set((state) => {
      if (id === null) {
        return {
          selectedEntityId: null,
          rightPanelOpen: keepRightPanelOpen ? state.rightPanelOpen : false,
        };
      }
      return {
        selectedEntityId: id,
        rightPanelOpen: true,
        cleanMode: false,
        cameraPreset: id === 'storage' ? 'storage' : id === 'charging' ? 'charging' : 'entity',
        cameraTransitionToken: state.cameraTransitionToken + 1,
      };
    }),

  setHoveredEntity: (id) => set({ hoveredEntityId: id }),

  setCameraPreset: (preset) =>
    set((state) => ({
      cameraPreset: preset,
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

  setQualityMode: (mode) => set({ qualityMode: mode }),

  setLiveTime: (isLive) => {
    if (isLive) {
      const liveHour = getCurrentParkHour();
      parkSimulationEngine.setSimulatedHour(liveHour);
      set({
        isLiveTime: true,
        timeSpeed: 1,
        simulatedHour: liveHour,
        telemetry: parkSimulationEngine.getSnapshot(),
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
      telemetry: parkSimulationEngine.getSnapshot(),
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
      telemetry: parkSimulationEngine.getSnapshot(),
    });
  },

  syncWeatherFromService: (weather) => {
    parkSimulationEngine.setWeather(weather);
    set({
      telemetry: parkSimulationEngine.getSnapshot(),
    });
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
      telemetry: nextTelemetry,
    });
  },

  syncExternalChargingBay: (bayIndex, update) => {
    parkSimulationEngine.syncExternalChargingBay(bayIndex, update);
    set({
      telemetry: parkSimulationEngine.getSnapshot(),
    });
  },

  triggerDrInvite: (targetKw) => {
    parkSimulationEngine.triggerDrInvite(targetKw);
    set({ telemetry: parkSimulationEngine.getSnapshot() });
  },

  submitDrBid: (declaredKw) => {
    parkSimulationEngine.submitDrBid(declaredKw);
    set({ telemetry: parkSimulationEngine.getSnapshot() });
  },

  clearDrMarket: () => {
    parkSimulationEngine.clearDrMarket();
    set({ telemetry: parkSimulationEngine.getSnapshot() });
  },

  startDrExecution: () => {
    parkSimulationEngine.startDrExecution();
    set({ telemetry: parkSimulationEngine.getSnapshot() });
  },

  settleDrEvent: () => {
    parkSimulationEngine.settleDrEvent();
    set({ telemetry: parkSimulationEngine.getSnapshot() });
  },

  resetDr: () => {
    parkSimulationEngine.resetDr();
    set({ telemetry: parkSimulationEngine.getSnapshot() });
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
