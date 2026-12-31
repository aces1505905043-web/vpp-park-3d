import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Compass,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Navigation,
  Play,
  Snowflake,
  Sparkles,
  Square,
  Sun,
  Zap,
} from 'lucide-react';
import { useParkStore } from '../store/useParkStore';
import { downloadDailyCsvReport } from '../utils/exportReport';
import type { CameraPreset, TouPeriod, WeatherCondition } from '../types/vpp';

function WeatherGlyph({ condition, isDaytime }: { condition: WeatherCondition; isDaytime: boolean }) {
  const cls = 'w-4 h-4 shrink-0';
  switch (condition) {
    case 'sunny':
      return <Sun className={`${cls} text-amber-500`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${cls} ${isDaytime ? 'text-amber-500' : 'text-sky-300'}`} />;
    case 'cloudy':
      return <Cloud className={`${cls} ${isDaytime ? 'text-slate-500' : 'text-slate-300'}`} />;
    case 'fog':
      return <CloudFog className={`${cls} ${isDaytime ? 'text-slate-500' : 'text-slate-300'}`} />;
    case 'light_rain':
      return <CloudDrizzle className={`${cls} text-sky-500`} />;
    case 'heavy_rain':
      return <CloudRain className={`${cls} text-blue-500`} />;
    case 'thunderstorm':
      return <CloudLightning className={`${cls} text-indigo-400`} />;
    case 'snow':
      return <Snowflake className={`${cls} text-cyan-400`} />;
  }
}

const CAMERA_TABS: {
  id: Exclude<CameraPreset, 'entity'>;
  label: string;
  Icon: typeof Compass;
}[] = [
  { id: 'overview', label: '全园鸟瞰', Icon: Compass },
  { id: 'storage', label: '液冷储能', Icon: BatteryCharging },
  { id: 'charging', label: '光储充', Icon: Zap },
  { id: 'entrance', label: '门户路口', Icon: Navigation },
];

const TOU_STYLE: Record<
  TouPeriod,
  { label: string; dayCls: string; nightCls: string }
> = {
  peak: {
    label: '高峰',
    dayCls: 'bg-rose-500/15 text-rose-700 border-rose-500/25',
    nightCls: 'bg-rose-500/20 text-rose-300 border-rose-400/30',
  },
  flat: {
    label: '平段',
    dayCls: 'bg-sky-500/15 text-sky-700 border-sky-500/25',
    nightCls: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
  },
  valley: {
    label: '低谷',
    dayCls: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/25',
    nightCls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
  },
};

export function TopBar() {
  const cleanMode = useParkStore((s) => s.cleanMode);
  const toggleCleanMode = useParkStore((s) => s.toggleCleanMode);
  const cameraPreset = useParkStore((s) => s.cameraPreset);
  const setCameraPreset = useParkStore((s) => s.setCameraPreset);
  const eventLogOpen = useParkStore((s) => s.eventLogOpen);
  const toggleEventLog = useParkStore((s) => s.toggleEventLog);
  const qualityMode = useParkStore((s) => s.qualityMode);
  const setQualityMode = useParkStore((s) => s.setQualityMode);
  const toggleDemoBar = useParkStore((s) => s.toggleDemoBar);
  const setActiveLeftTab = useParkStore((s) => s.setActiveLeftTab);
  const tourActive = useParkStore((s) => s.tourActive);
  const startTour = useParkStore((s) => s.startTour);
  const stopTour = useParkStore((s) => s.stopTour);
  const isLiveTime = useParkStore((s) => s.isLiveTime);
  const weatherOverride = useParkStore((s) => s.weatherOverride);
  const activeAlarms = useParkStore((s) => s.activeAlarms);
  const telemetry = useParkStore((s) => s.telemetry);

  const isDaytime = telemetry.solar.isDaytime;
  const isSimulating = !isLiveTime || weatherOverride !== null;

  // 活跃故障告警计数（非 resolved 状态）
  const activeAlarmCount = useMemo(
    () => activeAlarms.filter((a) => a.status !== 'resolved').length,
    [activeAlarms]
  );

  // 未读告警/调度事件计数（打开 EventLogPopover 自动已读清零）
  const seenIdsRef = useRef<Set<string>>(new Set());
  const [seenVersion, setSeenVersion] = useState(0);

  useEffect(() => {
    if (eventLogOpen) {
      let changed = false;
      for (const ev of telemetry.events) {
        if (!seenIdsRef.current.has(ev.id)) {
          seenIdsRef.current.add(ev.id);
          changed = true;
        }
      }
      if (changed) {
        setSeenVersion((v) => v + 1);
      }
    }
  }, [eventLogOpen, telemetry.events]);

  const unreadCount = useMemo(() => {
    if (eventLogOpen) return 0;
    let count = 0;
    for (const ev of telemetry.events) {
      if (!seenIdsRef.current.has(ev.id)) {
        count += 1;
      }
    }
    return count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventLogOpen, telemetry.events, seenVersion]);

  const glassCls = isDaytime
    ? 'bg-white/75 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_8px_28px_rgba(15,23,42,0.10)]'
    : 'bg-slate-900/75 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_12px_32px_rgba(2,6,23,0.52)]';

  const dividerCls = isDaytime ? 'bg-slate-900/15' : 'bg-white/15';
  const mutedTextCls = isDaytime ? 'text-slate-500' : 'text-slate-400';

  // 纯净清屏模式：仅在右上角保留一颗极简恢复胶囊
  if (cleanMode) {
    return (
      <div className="fixed top-3.5 right-4 z-40 pointer-events-auto">
        <button
          type="button"
          onClick={() => toggleCleanMode(false)}
          className={`flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-medium transition-all duration-300 hover:scale-[1.03] active:scale-[0.98] ${glassCls}`}
          title="恢复园区监控界面"
        >
          <Eye className="w-3.5 h-3.5 text-sky-500" />
          <span>恢复界面</span>
        </button>
      </div>
    );
  }

  const touMeta = TOU_STYLE[telemetry.priceForecast.currentTouPeriod];
  const shortTime = telemetry.formattedTime.slice(0, 5);
  const weather = telemetry.weather;

  return (
    <header className="fixed top-3 left-3 right-3 z-30 pointer-events-none flex items-center justify-between gap-2 select-none">
      {/* 左胶囊：园区标题 + 实况天气微胶囊 + 当前峰平谷电价徽章 */}
      <div
        className={`pointer-events-auto h-11 px-3 rounded-full flex items-center gap-2 min-w-0 transition-all duration-500 ${glassCls}`}
      >
        {/* 园区标识与名称 */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shadow-sm"
            style={{
              background: 'linear-gradient(135deg, #f59e0b 0%, #10b981 55%, #0ea5e9 100%)',
            }}
          >
            <Zap className="w-3.5 h-3.5 text-white fill-white/90" />
          </span>
          <span className="text-[13px] font-semibold tracking-tight whitespace-nowrap">
            零碳智慧园区 · 光储充虚拟电厂
          </span>
        </div>

        <span className={`w-px h-4 shrink-0 ${dividerCls}`} />

        {/* 园区实时天气微胶囊（点击快速展开/收起演练控制条） */}
        <button
          type="button"
          onClick={() => toggleDemoBar()}
          className={`flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs transition-colors shrink-0 ${
            isDaytime
              ? 'bg-slate-900/[0.045] hover:bg-slate-900/[0.09]'
              : 'bg-white/[0.07] hover:bg-white/[0.13]'
          }`}
          title={`${weather.sourceLabel} · 更新 ${weather.lastUpdated} · 点击切换气象与时间演练`}
        >
          <WeatherGlyph condition={weather.condition} isDaytime={isDaytime} />
          <span className="font-medium whitespace-nowrap hidden xl:inline">
            {weather.conditionLabel}
          </span>
          <span className="font-semibold vpp-tabular whitespace-nowrap">
            {weather.temperature.toFixed(1)}°C
          </span>
          <span className={`text-[11px] vpp-tabular whitespace-nowrap hidden 2xl:inline ${mutedTextCls}`}>
            {Math.round(weather.shortwaveRadiation)} W/m²
          </span>
          <span className={`text-[11px] vpp-tabular whitespace-nowrap hidden 2xl:inline ${mutedTextCls}`}>
            {shortTime}
          </span>
          <span
            className={`inline-flex items-center gap-1 pl-0.5 text-[10px] font-medium whitespace-nowrap ${
              isSimulating
                ? isDaytime
                  ? 'text-amber-600'
                  : 'text-amber-400'
                : isDaytime
                  ? 'text-emerald-600'
                  : 'text-emerald-400'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                isSimulating ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
            {isSimulating ? '演练中' : '实时同步'}
          </span>
        </button>

        {/* 当前峰/平/谷电价徽章（点击直达左侧电价预测面板） */}
        <button
          type="button"
          onClick={() => setActiveLeftTab('price')}
          className={`hidden md:inline-flex items-center gap-1 h-6 px-2 rounded-full border text-[11px] font-medium vpp-tabular whitespace-nowrap transition-transform hover:scale-[1.03] active:scale-[0.98] shrink-0 ${
            isDaytime ? touMeta.dayCls : touMeta.nightCls
          }`}
          title="分时电价（点击查看 24h 现货电价预测与复盘）"
        >
          <span>{touMeta.label}</span>
          <span className="font-semibold">
            ¥{telemetry.priceForecast.currentRetailPriceYuanPerKwh.toFixed(3)}
          </span>
        </button>
      </div>

      {/* 中胶囊：快捷视角切换 */}
      <nav
        aria-label="快捷视角切换"
        className={`pointer-events-auto h-11 p-1 rounded-full flex items-center gap-0.5 shrink-0 transition-all duration-500 ${glassCls}`}
      >
        {CAMERA_TABS.map(({ id, label, Icon }) => {
          const active = !tourActive && cameraPreset === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setCameraPreset(id)}
              className={`flex items-center gap-1.5 h-9 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 ${
                active
                  ? isDaytime
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-sky-500/90 text-white shadow-[0_0_16px_rgba(56,189,248,0.35)]'
                  : isDaytime
                    ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06]'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* 右胶囊：巡航导览 + CSV 日报 + 告警事件日志 + 画质 + 纯净清屏 */}
      <div
        className={`pointer-events-auto h-11 p-1 rounded-full flex items-center gap-0.5 shrink-0 transition-all duration-500 ${glassCls}`}
      >
        {/* 巡航导览 / 停止巡航 */}
        <button
          type="button"
          onClick={() => (tourActive ? stopTour() : startTour(0))}
          className={`flex items-center gap-1.5 h-9 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 ${
            tourActive
              ? 'bg-emerald-500 text-white shadow-[0_0_16px_rgba(16,185,129,0.45)]'
              : isDaytime
                ? 'text-slate-700 hover:bg-emerald-500/10 hover:text-emerald-700'
                : 'text-slate-200 hover:bg-emerald-500/20 hover:text-emerald-300'
          }`}
          title={tourActive ? '点击停止 5 站自动巡航导览' : '启动 5 站 3D 自动巡航导览'}
        >
          {tourActive ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
              </span>
              <Square className="w-3 h-3 fill-current shrink-0" />
              <span>停止巡航</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3 fill-current text-emerald-500 shrink-0" />
              <span>巡航导览</span>
            </>
          )}
        </button>

        {/* ⬇ 日报（一键下载今日 CSV 日报） */}
        <button
          type="button"
          onClick={() => downloadDailyCsvReport(telemetry)}
          className={`flex items-center gap-1 h-9 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
            isDaytime
              ? 'text-slate-700 hover:bg-slate-900/[0.06]'
              : 'text-slate-200 hover:bg-white/10'
          }`}
          title="导出今日零碳智慧园区 VPP 能碳与收益运行日报（CSV）"
        >
          <Download className="w-3.5 h-3.5 text-sky-500 shrink-0" />
          <span>日报</span>
        </button>

        <span className={`w-px h-4 mx-0.5 shrink-0 ${dividerCls}`} />

        {/* 告警与事件日志按钮（活跃故障告警时脉冲红点 + 告警数） */}
        <button
          type="button"
          data-eventlog-trigger="true"
          onClick={() => toggleEventLog()}
          className={`relative flex items-center gap-1.5 h-9 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-all duration-200 ${
            eventLogOpen
              ? isDaytime
                ? 'bg-sky-500 text-white shadow-sm'
                : 'bg-sky-500/90 text-white shadow-[0_0_14px_rgba(56,189,248,0.35)]'
              : activeAlarmCount > 0
                ? isDaytime
                  ? 'bg-rose-500/15 text-rose-700 ring-1 ring-rose-500/35 hover:bg-rose-500/20'
                  : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40 hover:bg-rose-500/30'
                : isDaytime
                  ? 'text-slate-700 hover:bg-slate-900/[0.06]'
                  : 'text-slate-200 hover:bg-white/10'
          }`}
          title={
            activeAlarmCount > 0
              ? `当前有 ${activeAlarmCount} 条活跃故障告警，点击立即飞镜定位与消警处置`
              : '查看实时告警、气象联动与 VPP 调度事件日志'
          }
        >
          <span className="relative inline-flex">
            <Bell
              className={`w-3.5 h-3.5 shrink-0 ${
                activeAlarmCount > 0 && !eventLogOpen ? 'text-rose-500 animate-pulse' : ''
              }`}
            />
            {activeAlarmCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-80" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500" />
              </span>
            )}
          </span>
          <span className="hidden 2xl:inline">告警日志</span>
          {activeAlarmCount > 0 ? (
            <span className="inline-flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold vpp-tabular leading-none shadow-sm animate-pulse">
              {activeAlarmCount}
            </span>
          ) : (
            unreadCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-sky-500 text-white text-[10px] font-bold vpp-tabular leading-none shadow-sm">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )
          )}
        </button>

        <span className={`w-px h-4 mx-0.5 shrink-0 ${dividerCls}`} />

        {/* 画质切换：流畅 / 高清 */}
        <button
          type="button"
          onClick={() => setQualityMode(qualityMode === 'smooth' ? 'high' : 'smooth')}
          className={`flex items-center gap-1 h-9 px-2 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
            isDaytime
              ? 'text-slate-700 hover:bg-slate-900/[0.06]'
              : 'text-slate-200 hover:bg-white/10'
          }`}
          title={
            qualityMode === 'smooth'
              ? '当前为核显轻薄本流畅模式（DPR ≤ 1.35），点击切换高清画质'
              : '当前为高清渲染模式（DPR ≤ 2.0），点击切回轻薄本流畅模式'
          }
        >
          {qualityMode === 'high' ? (
            <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          ) : (
            <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}
          <span className="hidden xl:inline">{qualityMode === 'smooth' ? '流畅' : '高清'}</span>
        </button>

        {/* 纯净清屏 */}
        <button
          type="button"
          onClick={() => toggleCleanMode(true)}
          className={`flex items-center gap-1 h-9 px-2.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
            isDaytime
              ? 'text-slate-700 hover:bg-slate-900/[0.06]'
              : 'text-slate-200 hover:bg-white/10'
          }`}
          title="一键隐藏全部界面，全屏欣赏 3D 零碳园区"
        >
          <EyeOff className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline">清屏</span>
        </button>
      </div>
    </header>
  );
}

export default TopBar;
