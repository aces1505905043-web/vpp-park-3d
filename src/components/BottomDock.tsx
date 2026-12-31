import {
  AlertTriangle,
  BatteryCharging,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Flame,
  Moon,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Snowflake,
  Sun,
  Umbrella,
  Zap,
} from 'lucide-react';
import { PCC_STATION_CONFIG } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { PowerSourceMix, TimeSpeed, WeatherCondition } from '../types/vpp';

const WEATHER_OPTIONS: {
  id: WeatherCondition;
  label: string;
  title: string;
  isRain: boolean;
  Icon: typeof Sun;
}[] = [
  { id: 'sunny', label: '晴', title: '晴朗：高辐照强光伏出力', isRain: false, Icon: Sun },
  {
    id: 'partly_cloudy',
    label: '少云',
    title: '少云/多云间晴：温和云层漂移',
    isRain: false,
    Icon: CloudSun,
  },
  { id: 'cloudy', label: '阴', title: '阴天：厚云遮光，光伏出力显著下降', isRain: false, Icon: Cloud },
  { id: 'fog', label: '雾', title: '轻雾：园区低空薄雾氛围', isRain: false, Icon: CloudFog },
  {
    id: 'light_rain',
    label: '小雨',
    title: '小雨：触发园区小人自动打伞与路面湿地反光',
    isRain: true,
    Icon: CloudDrizzle,
  },
  {
    id: 'heavy_rain',
    label: '大雨',
    title: '大雨：触发密集雨丝、小人打伞快步走与强湿地反光',
    isRain: true,
    Icon: CloudRain,
  },
  {
    id: 'thunderstorm',
    label: '雷阵雨',
    title: '雷阵雨：触发小人打伞、湿地反光与双脉冲天光闪电',
    isRain: true,
    Icon: CloudLightning,
  },
  { id: 'snow', label: '雪', title: '雨夹雪：飘雪粒子与低温负荷攀升', isRain: false, Icon: Snowflake },
];

const SPEED_OPTIONS: TimeSpeed[] = [1, 60, 360];

function sourceDotColor(source: PowerSourceMix['dominantSource']): string {
  if (source === 'pv') return 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]';
  if (source === 'storage') return 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]';
  return 'bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.85)]';
}

function sourceChineseLabel(source: PowerSourceMix['dominantSource']): string {
  if (source === 'pv') return '光伏直供为主';
  if (source === 'storage') return '液冷储能主供';
  return '市电购电为主';
}

function formatHourMin(decimalHour: number): string {
  const totalMins = Math.floor((((decimalHour % 24) + 24) % 24) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function BottomDock() {
  const cleanMode = useParkStore((s) => s.cleanMode);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const selectEntity = useParkStore((s) => s.selectEntity);
  const showEnergyFlow = useParkStore((s) => s.showEnergyFlow);
  const toggleEnergyFlow = useParkStore((s) => s.toggleEnergyFlow);
  const heatmapEnabled = useParkStore((s) => s.heatmapEnabled);
  const toggleHeatmap = useParkStore((s) => s.toggleHeatmap);
  const demoBarOpen = useParkStore((s) => s.demoBarOpen);
  const toggleDemoBar = useParkStore((s) => s.toggleDemoBar);
  const isLiveTime = useParkStore((s) => s.isLiveTime);
  const setLiveTime = useParkStore((s) => s.setLiveTime);
  const simulatedHour = useParkStore((s) => s.simulatedHour);
  const setSimulatedHour = useParkStore((s) => s.setSimulatedHour);
  const timeSpeed = useParkStore((s) => s.timeSpeed);
  const setTimeSpeed = useParkStore((s) => s.setTimeSpeed);
  const isPaused = useParkStore((s) => s.isPaused);
  const togglePaused = useParkStore((s) => s.togglePaused);
  const weatherOverride = useParkStore((s) => s.weatherOverride);
  const setWeatherOverride = useParkStore((s) => s.setWeatherOverride);
  const triggerSimulatedAlarm = useParkStore((s) => s.triggerSimulatedAlarm);
  const resetAllControls = useParkStore((s) => s.resetAllControls);
  const vppControls = useParkStore((s) => s.vppControls);
  const activeAlarms = useParkStore((s) => s.activeAlarms);
  const telemetry = useParkStore((s) => s.telemetry);

  if (cleanMode) {
    return null;
  }

  const isDaytime = telemetry.solar.isDaytime;
  const isFullLive = isLiveTime && weatherOverride === null;
  const isRainActive =
    telemetry.weather.condition === 'light_rain' ||
    telemetry.weather.condition === 'heavy_rain' ||
    telemetry.weather.condition === 'thunderstorm';

  const hasManualOverride =
    vppControls.strategy !== 'tou_arbitrage' ||
    vppControls.demandLimitKw !== PCC_STATION_CONFIG.defaultDemandLimitKw ||
    vppControls.storageControlMode === 'manual' ||
    vppControls.chargingMode !== 'fast_full' ||
    Object.values(vppControls.buildingFlexCurtailMap).some(Boolean);

  const hasInverterAlarm = activeAlarms.some(
    (a) => a.kind === 'inverter_eff' && a.status !== 'resolved'
  );
  const hasStorageAlarm = activeAlarms.some(
    (a) => a.kind === 'storage_temp' && a.status !== 'resolved'
  );

  const glassCls = isDaytime
    ? 'bg-white/80 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_10px_32px_rgba(15,23,42,0.12)]'
    : 'bg-slate-900/80 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_14px_38px_rgba(2,6,23,0.58)]';

  const dividerCls = isDaytime ? 'bg-slate-900/15' : 'bg-white/15';
  const sliderMinutes = Math.min(
    1439,
    Math.max(0, Math.round((((simulatedHour % 24) + 24) % 24) * 60))
  );

  const handleRestoreLiveSync = () => {
    if (isFullLive) {
      setLiveTime(false);
    } else {
      setWeatherOverride(null);
      setLiveTime(true);
      togglePaused(false);
    }
  };

  return (
    <div className="fixed bottom-3.5 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-2 max-w-[calc(100vw-24px)] pointer-events-none select-none">
      {/* 上浮演练控制条（默认收起，点击 演练 展开） */}
      {demoBarOpen && (
        <div
          className={`pointer-events-auto rounded-2xl px-3 py-2 flex flex-col gap-2 transition-all duration-300 ${glassCls}`}
        >
          {/* 第一行：实时同步 + 8 种天气 + 24h 时间轴与倍速 */}
          <div className="flex flex-wrap xl:flex-nowrap items-center justify-center gap-2">
            {/* 恢复实时同步开关 */}
            <button
              type="button"
              onClick={handleRestoreLiveSync}
              className={`flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-all border ${
                isFullLive
                  ? isDaytime
                    ? 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35'
                  : isDaytime
                    ? 'bg-amber-500/15 text-amber-700 border-amber-500/30 hover:bg-amber-500/20'
                    : 'bg-amber-500/20 text-amber-300 border-amber-400/35 hover:bg-amber-500/30'
              }`}
              title={
                isFullLive
                  ? '当前与真实时间及气象同步，点击可切入自由演练'
                  : '一键恢复真实时间与实况气象同步'
              }
            >
              {isFullLive ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>实时同步中</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-3 h-3" />
                  <span>恢复实时同步</span>
                </>
              )}
            </button>

            <span className={`w-px h-4 hidden xl:block ${dividerCls}`} />

            {/* 8 种天气一键切换按钮 */}
            <div className="flex items-center gap-0.5 flex-nowrap overflow-x-auto max-w-full">
              {WEATHER_OPTIONS.map(({ id, label, title, isRain, Icon }) => {
                const isSelected = weatherOverride === id;
                const isLiveCurrent = weatherOverride === null && telemetry.weather.condition === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setWeatherOverride(isSelected ? null : id)}
                    title={title}
                    className={`relative flex items-center gap-1 h-7 px-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-all ${
                      isSelected
                        ? isRain
                          ? 'bg-sky-500 text-white shadow-[0_0_12px_rgba(14,165,233,0.4)]'
                          : isDaytime
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-sky-500/90 text-white shadow-sm'
                        : isLiveCurrent
                          ? isDaytime
                            ? 'bg-sky-500/15 text-sky-700 ring-1 ring-sky-500/35'
                            : 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                          : isDaytime
                            ? 'text-slate-600 hover:bg-slate-900/[0.06]'
                            : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                    {isRain && (
                      <Umbrella
                        className={`w-2.5 h-2.5 shrink-0 ${
                          isSelected ? 'text-white/95' : 'text-sky-500'
                        }`}
                      />
                    )}
                  </button>
                );
              })}

              <span
                className={`hidden 2xl:inline-flex items-center gap-1 h-6 px-2 rounded-full text-[10px] font-medium whitespace-nowrap transition-colors ${
                  isRainActive
                    ? isDaytime
                      ? 'bg-sky-500/15 text-sky-700'
                      : 'bg-sky-500/25 text-sky-300'
                    : isDaytime
                      ? 'bg-slate-900/[0.04] text-slate-500'
                      : 'bg-white/[0.06] text-slate-400'
                }`}
                title="切换小雨/大雨/雷阵雨后，园区漫步小人将自动撑开雨伞，路面同步呈现湿地反光"
              >
                <Umbrella className="w-3 h-3 text-sky-500" />
                <span>{isRainActive ? '打伞·湿地反光已触发' : '雨天触发打伞与湿地反光'}</span>
              </span>
            </div>

            <span className={`w-px h-4 hidden xl:block ${dividerCls}`} />

            {/* 24 小时时间滑块 + 播放/暂停 + 1x / 60x / 360x 倍速 */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 text-xs font-semibold vpp-tabular whitespace-nowrap min-w-[56px]">
                {isDaytime ? (
                  <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                )}
                <span>{formatHourMin(simulatedHour)}</span>
              </div>

              <input
                type="range"
                min={0}
                max={1439}
                step={1}
                value={sliderMinutes}
                onChange={(e) => setSimulatedHour(Number(e.target.value) / 60)}
                aria-label="24小时昼夜时间滑块"
                className="w-24 sm:w-28 h-1.5 rounded-full appearance-none cursor-pointer accent-sky-500 bg-slate-400/30"
              />

              <button
                type="button"
                onClick={() => togglePaused()}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                  isPaused
                    ? 'bg-amber-500 text-white shadow-sm'
                    : isDaytime
                      ? 'bg-slate-900/[0.06] text-slate-700 hover:bg-slate-900/15'
                      : 'bg-white/10 text-slate-200 hover:bg-white/20'
                }`}
                title={isPaused ? '继续时间推进' : '暂停仿真时钟'}
              >
                {isPaused ? (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>

              <div
                className={`flex items-center p-0.5 rounded-full ${
                  isDaytime ? 'bg-slate-900/[0.06]' : 'bg-white/[0.08]'
                }`}
              >
                {SPEED_OPTIONS.map((sp) => {
                  const active = timeSpeed === sp;
                  return (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => {
                        setTimeSpeed(sp);
                        if (isPaused) togglePaused(false);
                      }}
                      className={`h-6 px-2 rounded-full text-[11px] font-semibold vpp-tabular transition-all ${
                        active
                          ? 'bg-sky-500 text-white shadow-sm'
                          : isDaytime
                            ? 'text-slate-600 hover:text-slate-900'
                            : 'text-slate-300 hover:text-white'
                      }`}
                      title={`以 ${sp}x 速度推进 24h 光储充与昼夜仿真`}
                    >
                      {sp}x
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 第二行：轻量模拟异常触发组 + 手动覆盖策略一键复归 */}
          <div
            className={`pt-1.5 border-t flex flex-wrap items-center justify-between gap-2 text-[11px] ${
              isDaytime ? 'border-slate-900/10' : 'border-white/10'
            }`}
          >
            <div className="flex items-center flex-wrap gap-1.5">
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  isDaytime ? 'text-rose-700' : 'text-rose-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span>模拟异常：</span>
              </span>

              <button
                type="button"
                onClick={() => triggerSimulatedAlarm('inverter_eff')}
                className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-all whitespace-nowrap ${
                  hasInverterAlarm
                    ? 'bg-rose-500 text-white border-rose-500 shadow-sm'
                    : isDaytime
                      ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                      : 'bg-rose-500/15 text-rose-300 border-rose-400/30 hover:bg-rose-500/25'
                }`}
                title="触发 4# 屋顶 2 号逆变器效率骤降告警，并联动顶栏铃铛与 3D 告警高亮"
              >
                4# 逆变器告警{hasInverterAlarm ? ' · 活跃' : ''}
              </button>

              <button
                type="button"
                onClick={() => triggerSimulatedAlarm('storage_temp')}
                className={`h-6 px-2.5 rounded-full text-[11px] font-medium border transition-all whitespace-nowrap ${
                  hasStorageAlarm
                    ? 'bg-rose-500 text-white border-rose-500 shadow-sm'
                    : isDaytime
                      ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                      : 'bg-amber-500/15 text-amber-300 border-amber-400/30 hover:bg-amber-500/25'
                }`}
                title="触发园区液冷储能电站 3# 舱液冷温升告警，并联动顶栏铃铛与 3D 告警高亮"
              >
                储能3#舱温升{hasStorageAlarm ? ' · 活跃' : ''}
              </button>
            </div>

            {hasManualOverride && (
              <button
                type="button"
                onClick={() => resetAllControls()}
                className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-semibold border transition-all whitespace-nowrap ${
                  isDaytime
                    ? 'bg-sky-500/15 text-sky-700 border-sky-400/40 hover:bg-sky-500/25'
                    : 'bg-sky-500/20 text-sky-300 border-sky-400/40 hover:bg-sky-500/30'
                }`}
                title="清除所有手动 VPP 策略覆盖、储能直控、有序充电限制与单栋控荷，恢复自动经济调度"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>恢复自动策略</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 底部主悬浮操作坞（高 ~44px） */}
      <div
        className={`pointer-events-auto h-11 px-2 rounded-full flex items-center gap-1 transition-all duration-500 ${glassCls}`}
      >
        {/* 1# ~ 8# 快捷定位按钮（带选中态与供电来源小圆点） */}
        <div className="flex items-center gap-0.5">
          {telemetry.buildings.map((b) => {
            const active = selectedEntityId === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => selectEntity(b.id)}
                title={`${b.code} ${b.name} · 光伏 ${b.pvPowerKw.toFixed(0)}kW / 负荷 ${b.loadKw.toFixed(0)}kW · ${sourceChineseLabel(b.sourceMix.dominantSource)}`}
                className={`relative flex items-center gap-1 h-8 px-2 rounded-full text-xs font-semibold vpp-tabular transition-all duration-200 ${
                  active
                    ? isDaytime
                      ? 'bg-slate-900 text-white shadow-sm scale-[1.04]'
                      : 'bg-sky-500 text-white shadow-[0_0_14px_rgba(56,189,248,0.45)] scale-[1.04]'
                    : isDaytime
                      ? 'text-slate-700 hover:bg-slate-900/[0.07]'
                      : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${sourceDotColor(
                    b.sourceMix.dominantSource
                  )}`}
                />
                <span>{b.code}</span>
              </button>
            );
          })}
        </div>

        <span className={`w-px h-4 mx-0.5 shrink-0 ${dividerCls}`} />

        {/* 液冷储能 */}
        <button
          type="button"
          onClick={() => selectEntity('storage')}
          title={`园区液冷储能电站 · SOC ${telemetry.storage.socPct.toFixed(0)}% · ${telemetry.storage.modeLabel}`}
          className={`flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
            selectedEntityId === 'storage'
              ? 'bg-emerald-500 text-white shadow-[0_0_14px_rgba(16,185,129,0.4)]'
              : isDaytime
                ? 'text-slate-700 hover:bg-emerald-500/10 hover:text-emerald-700'
                : 'text-slate-200 hover:bg-emerald-500/20 hover:text-emerald-300'
          }`}
        >
          <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
          <span>液冷储能</span>
        </button>

        {/* 充电 */}
        <button
          type="button"
          onClick={() => selectEntity('charging')}
          title={`光储充一体化广场 · 在充 ${telemetry.charging.activePiles}/${telemetry.charging.totalPiles} · ${telemetry.charging.totalPowerKw.toFixed(0)} kW`}
          className={`flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
            selectedEntityId === 'charging'
              ? 'bg-cyan-500 text-white shadow-[0_0_14px_rgba(6,182,212,0.4)]'
              : isDaytime
                ? 'text-slate-700 hover:bg-cyan-500/10 hover:text-cyan-700'
                : 'text-slate-200 hover:bg-cyan-500/20 hover:text-cyan-300'
          }`}
        >
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>充电</span>
        </button>

        <span className={`w-px h-4 mx-0.5 shrink-0 ${dividerCls}`} />

        {/* ⚡能量流 开关 */}
        <button
          type="button"
          onClick={() => toggleEnergyFlow()}
          title="显示或隐藏 3D 三源分色能量流动光带（金黄光伏 / 翡翠绿储能 / 科技蓝市电）"
          className={`flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
            showEnergyFlow
              ? isDaytime
                ? 'bg-amber-500/15 text-amber-700 ring-1 ring-amber-500/35'
                : 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
              : isDaytime
                ? 'text-slate-500 hover:bg-slate-900/[0.06]'
                : 'text-slate-400 hover:bg-white/10'
          }`}
        >
          <Zap
            className={`w-3.5 h-3.5 shrink-0 ${showEnergyFlow ? 'fill-amber-400 text-amber-500' : ''}`}
          />
          <span>能量流</span>
        </button>

        {/* 🗺 能碳热力 开关（默认关） */}
        <button
          type="button"
          onClick={() => toggleHeatmap()}
          title="开启或关闭全园建筑能碳负荷热力着色视图"
          className={`flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
            heatmapEnabled
              ? isDaytime
                ? 'bg-rose-500/15 text-rose-700 ring-1 ring-rose-500/35'
                : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40'
              : isDaytime
                ? 'text-slate-600 hover:bg-slate-900/[0.06]'
                : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          <Flame className={`w-3.5 h-3.5 shrink-0 ${heatmapEnabled ? 'text-rose-500' : ''}`} />
          <span>能碳热力</span>
        </button>

        {/* 🎛演练 开关 */}
        <button
          type="button"
          onClick={() => toggleDemoBar()}
          title="展开或收起气象切换、24h 时间轴与模拟异常演练条"
          className={`relative flex items-center gap-1 h-8 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all ${
            demoBarOpen
              ? isDaytime
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-sky-500 text-white shadow-[0_0_14px_rgba(56,189,248,0.4)]'
              : isDaytime
                ? 'text-slate-700 hover:bg-slate-900/[0.06]'
                : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>演练</span>
          {(!isFullLive || hasManualOverride) && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
          )}
        </button>
      </div>
    </div>
  );
}

export default BottomDock;
