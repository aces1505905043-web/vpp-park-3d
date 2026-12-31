import React, { Component, Suspense, useEffect } from 'react';
import { AlertTriangle, Compass, RefreshCw, SkipForward, Square } from 'lucide-react';
import { BottomDock } from './components/BottomDock';
import { EntityDetailDrawer } from './components/EntityDetailDrawer';
import { EventLogPopover } from './components/EventLogPopover';
import { LeftMonitorPanel } from './components/LeftMonitorPanel';
import { RightVppPanel } from './components/RightVppPanel';
import { TopBar } from './components/TopBar';
import { TOUR_STATIONS } from './config/parkConfig';
import { ParkCanvas } from './scene/ParkCanvas';
import { startParkRuntime, useParkStore } from './store/useParkStore';

interface ErrorBoundaryProps {
  isDay: boolean;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryKey: number;
}

class WebGLErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      retryKey: 0,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'WebGL 3D 渲染上下文初始化失败',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('[WebGLErrorBoundary] 3D 场景渲染异常:', error);
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    const { hasError, errorMessage, retryKey } = this.state;
    const { isDay, children } = this.props;

    if (hasError) {
      return (
        <div
          className={`absolute inset-0 flex items-center justify-center p-6 transition-colors duration-500 ${
            isDay
              ? 'bg-gradient-to-br from-sky-100 via-slate-100 to-emerald-50 text-slate-800'
              : 'bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-100'
          }`}
        >
          <div
            className={`max-w-md w-full rounded-2xl p-6 text-center space-y-3 backdrop-blur-xl border ${
              isDay
                ? 'bg-white/80 border-white/70 shadow-xl'
                : 'bg-slate-900/80 border-white/15 shadow-2xl'
            }`}
          >
            <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold">3D 数字孪生视口暂时不可用</h2>
            <p className={`text-xs leading-relaxed ${isDay ? 'text-slate-600' : 'text-slate-400'}`}>
              检测到浏览器 WebGL 渲染上下文异常或被硬件策略受限，两侧 VPP 虚拟电厂监测、电价预测与需求响应演练面板仍可正常交互使用。
            </p>
            {errorMessage && (
              <div
                className={`text-[11px] font-mono px-3 py-2 rounded-lg text-left break-all ${
                  isDay ? 'bg-slate-100 text-slate-600' : 'bg-slate-950/70 text-slate-400'
                }`}
              >
                {errorMessage}
              </div>
            )}
            <div className="pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 shadow-md transition-all"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                重试加载 3D 场景
              </button>
            </div>
          </div>
        </div>
      );
    }

    return <React.Fragment key={retryKey}>{children}</React.Fragment>;
  }
}

function SceneLoadingFallback({ isDay }: { isDay: boolean }) {
  return (
    <div
      className={`absolute inset-0 flex items-center justify-center transition-colors duration-500 ${
        isDay
          ? 'bg-gradient-to-b from-sky-200/80 via-sky-100/70 to-slate-100 text-slate-700'
          : 'bg-gradient-to-b from-[#060b16] via-[#0c162c] to-[#060b16] text-slate-200'
      }`}
    >
      <div
        className={`px-5 py-3 rounded-2xl backdrop-blur-xl border flex items-center gap-3 text-xs font-medium shadow-lg ${
          isDay
            ? 'bg-white/75 border-white/70 text-slate-700'
            : 'bg-slate-900/75 border-white/15 text-slate-200'
        }`}
      >
        <span className="w-4 h-4 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        正在初始化零碳智慧园区三维孪生场景...
      </div>
    </div>
  );
}

/** 5 站自动巡航导览悬浮解说字幕条（位于 BottomDock 正上方） */
function TourNarrationBar({ isDay }: { isDay: boolean }) {
  const tourActive = useParkStore((s) => s.tourActive);
  const tourStationIndex = useParkStore((s) => s.tourStationIndex);
  const nextTourStation = useParkStore((s) => s.nextTourStation);
  const stopTour = useParkStore((s) => s.stopTour);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const demoBarOpen = useParkStore((s) => s.demoBarOpen);

  if (!tourActive || cleanMode) {
    return null;
  }

  const station = TOUR_STATIONS[tourStationIndex] ?? TOUR_STATIONS[0];
  const cleanTitle = station.title.replace(/^[①②③④⑤]\s*/, '');

  const glassCls = isDay
    ? 'bg-white/85 backdrop-blur-xl border border-white/70 text-slate-800 shadow-[0_12px_32px_rgba(15,23,42,0.14)]'
    : 'bg-slate-900/85 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_14px_38px_rgba(2,6,23,0.62)]';

  return (
    <div
      className={`fixed left-1/2 -translate-x-1/2 z-30 pointer-events-auto select-none max-w-[min(860px,calc(100vw-32px))] transition-all duration-300 ${
        demoBarOpen ? 'bottom-[156px]' : 'bottom-[68px]'
      }`}
    >
      <div
        className={`rounded-full px-3.5 py-2 flex items-center gap-2.5 ${glassCls}`}
      >
        {/* 站号 + 站名徽章 */}
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 text-[11px] font-bold whitespace-nowrap shrink-0 vpp-tabular">
          <Compass className="w-3.5 h-3.5 shrink-0" />
          <span>
            {tourStationIndex + 1}/{TOUR_STATIONS.length} · {cleanTitle}
          </span>
        </div>

        {/* 单行解说字幕 */}
        <p
          className={`text-xs leading-snug truncate min-w-0 flex-1 ${
            isDay ? 'text-slate-700' : 'text-slate-200'
          }`}
          title={station.narration}
        >
          {station.narration}
        </p>

        {/* 快捷下一站 & 退出巡航 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => nextTourStation()}
            className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors ${
              isDay
                ? 'bg-slate-900 text-white hover:bg-slate-800'
                : 'bg-sky-500 text-white hover:bg-sky-400'
            }`}
          >
            <span>下一站</span>
            <SkipForward className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => stopTour()}
            className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-semibold whitespace-nowrap transition-colors ${
              isDay
                ? 'bg-slate-900/[0.07] text-slate-700 hover:bg-rose-500/15 hover:text-rose-700'
                : 'bg-white/10 text-slate-200 hover:bg-rose-500/20 hover:text-rose-300'
            }`}
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>退出巡航</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const isDay = useParkStore((s) => s.telemetry.solar.isDaytime);

  // 初始化园区实时天气拉取（含 10 分钟轮询）与 1s 心跳 VPP 仿真引擎
  useEffect(() => {
    const stopRuntime = startParkRuntime(1000);
    return () => {
      stopRuntime();
    };
  }, []);

  // 全局 Esc 快捷键：逐层关闭浮层 / 停止巡航 / 取消实体选中 / 收起侧栏 / 退出纯净清屏
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const state = useParkStore.getState();

      if (state.cleanMode) {
        state.toggleCleanMode(false);
        return;
      }
      if (state.tourActive) {
        state.stopTour();
        return;
      }
      if (state.eventLogOpen) {
        state.toggleEventLog(false);
        return;
      }
      if (state.selectedEntityId !== null) {
        state.selectEntity(null, false);
        return;
      }
      if (state.demoBarOpen) {
        state.toggleDemoBar(false);
        return;
      }
      if (state.rightPanelOpen || state.leftPanelOpen) {
        if (state.rightPanelOpen) state.toggleRightPanel(false);
        if (state.leftPanelOpen) state.toggleLeftPanel(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div
      className={`relative w-screen h-screen overflow-hidden select-none transition-colors duration-700 ${
        isDay ? 'bg-[#cfe4f7] text-slate-800' : 'bg-[#060b16] text-slate-100'
      }`}
    >
      {/* 底层全画幅 3D 零碳智慧园区场景 */}
      <div className="absolute inset-0 z-0">
        <WebGLErrorBoundary isDay={isDay}>
          <Suspense fallback={<SceneLoadingFallback isDay={isDay} />}>
            <ParkCanvas />
          </Suspense>
        </WebGLErrorBoundary>
      </div>

      {/* 顶层自适应磨砂玻璃态 HUD（pointer-events-none 外壳防止遮挡 3D 拖拽） */}
      <div className="pointer-events-none fixed inset-0 z-20">
        <TopBar />
        <EventLogPopover />
        <LeftMonitorPanel />
        {/* 右侧总览与实体详情互斥单槽 */}
        <RightVppPanel />
        <EntityDetailDrawer />
        <TourNarrationBar isDay={isDay} />
        <BottomDock />
      </div>
    </div>
  );
}

export default App;
