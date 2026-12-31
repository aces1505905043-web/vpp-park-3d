import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Crosshair,
  Download,
  Info,
  ShieldAlert,
  ShieldOff,
  X,
} from 'lucide-react';
import { BUILDING_CONFIG_MAP } from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import { downloadDailyCsvReport } from '../utils/exportReport';
import type { EntityId, ParkEventCategory, ParkEventLevel } from '../types/vpp';

type FilterGroup = 'all' | 'dispatch' | 'assets' | 'weather';

const FILTER_OPTIONS: { id: FilterGroup; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'dispatch', label: '调度·市场' },
  { id: 'assets', label: '光储充' },
  { id: 'weather', label: '气象·双碳' },
];

const CATEGORY_META: Record<
  ParkEventCategory,
  { label: string; group: Exclude<FilterGroup, 'all'>; dayCls: string; nightCls: string }
> = {
  dispatch: {
    label: 'VPP调度',
    group: 'dispatch',
    dayCls: 'bg-indigo-500/15 text-indigo-700 border-indigo-500/20',
    nightCls: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/25',
  },
  dr: {
    label: '需求响应',
    group: 'dispatch',
    dayCls: 'bg-purple-500/15 text-purple-700 border-purple-500/20',
    nightCls: 'bg-purple-500/20 text-purple-300 border-purple-400/25',
  },
  market: {
    label: '峰谷市场',
    group: 'dispatch',
    dayCls: 'bg-rose-500/15 text-rose-700 border-rose-500/20',
    nightCls: 'bg-rose-500/20 text-rose-300 border-rose-400/25',
  },
  pv: {
    label: '光伏出力',
    group: 'assets',
    dayCls: 'bg-amber-500/15 text-amber-700 border-amber-500/25',
    nightCls: 'bg-amber-500/20 text-amber-300 border-amber-400/25',
  },
  storage: {
    label: '液冷储能',
    group: 'assets',
    dayCls: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/25',
    nightCls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/25',
  },
  charging: {
    label: '光储充站',
    group: 'assets',
    dayCls: 'bg-cyan-500/15 text-cyan-700 border-cyan-500/25',
    nightCls: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/25',
  },
  weather: {
    label: '气象联动',
    group: 'weather',
    dayCls: 'bg-sky-500/15 text-sky-700 border-sky-500/25',
    nightCls: 'bg-sky-500/20 text-sky-300 border-sky-400/25',
  },
  carbon: {
    label: '零碳双碳',
    group: 'weather',
    dayCls: 'bg-teal-500/15 text-teal-700 border-teal-500/25',
    nightCls: 'bg-teal-500/20 text-teal-300 border-teal-400/25',
  },
};

function getEntityShortLabel(id: EntityId): string {
  if (id === 'storage') return '液冷储能';
  if (id === 'charging') return '光储充站';
  const cfg = BUILDING_CONFIG_MAP[id];
  return cfg ? `${cfg.code}楼` : id;
}

function LevelIcon({ level }: { level: ParkEventLevel }) {
  if (level === 'success') {
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />;
  }
  if (level === 'warning') {
    return <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />;
  }
  return <Info className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />;
}

export function EventLogPopover() {
  const eventLogOpen = useParkStore((s) => s.eventLogOpen);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const toggleEventLog = useParkStore((s) => s.toggleEventLog);
  const selectEntity = useParkStore((s) => s.selectEntity);
  const focusAsset = useParkStore((s) => s.focusAsset);
  const isolateAlarm = useParkStore((s) => s.isolateAlarm);
  const resolveAlarm = useParkStore((s) => s.resolveAlarm);
  const activeAlarms = useParkStore((s) => s.activeAlarms);
  const telemetry = useParkStore((s) => s.telemetry);

  const [filter, setFilter] = useState<FilterGroup>('all');
  const panelRef = useRef<HTMLDivElement | null>(null);

  const isDaytime = telemetry.solar.isDaytime;

  // 点击浮层外部自动收起（忽略顶栏铃铛按钮触发器，避免二次反转）
  useEffect(() => {
    if (!eventLogOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('[data-eventlog-trigger="true"]')) return;
      toggleEventLog(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [eventLogOpen, toggleEventLog]);

  const unresolvedAlarms = useMemo(
    () => activeAlarms.filter((a) => a.status !== 'resolved'),
    [activeAlarms]
  );

  const filteredEvents = useMemo(() => {
    if (filter === 'all') return telemetry.events;
    return telemetry.events.filter((ev) => CATEGORY_META[ev.category].group === filter);
  }, [telemetry.events, filter]);

  if (!eventLogOpen || cleanMode) {
    return null;
  }

  const glassCls = isDaytime
    ? 'bg-white/90 backdrop-blur-xl border border-white/70 text-slate-800 shadow-[0_18px_44px_rgba(15,23,42,0.16)]'
    : 'bg-slate-900/90 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_20px_48px_rgba(2,6,23,0.65)]';

  const borderSubtle = isDaytime ? 'border-slate-900/10' : 'border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  return (
    <aside
      ref={panelRef}
      aria-label="实时告警与调度事件日志"
      className={`fixed top-[64px] right-3 z-40 w-[356px] max-w-[calc(100vw-24px)] rounded-2xl overflow-hidden flex flex-col pointer-events-auto transition-all duration-300 select-none ${glassCls}`}
    >
      {/* 头部 */}
      <div className={`px-3.5 py-2.5 flex items-center justify-between gap-2 border-b ${borderSubtle}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Bell className={`w-4 h-4 shrink-0 ${unresolvedAlarms.length > 0 ? 'text-rose-500' : 'text-sky-500'}`} />
          <span className="text-[13px] font-semibold truncate">实时告警与事件流</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold vpp-tabular shrink-0 ${
              unresolvedAlarms.length > 0
                ? 'bg-rose-500/20 text-rose-500'
                : isDaytime
                  ? 'bg-slate-900/10 text-slate-600'
                  : 'bg-white/10 text-slate-300'
            }`}
          >
            {unresolvedAlarms.length > 0 ? `${unresolvedAlarms.length} 告警` : telemetry.events.length}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => downloadDailyCsvReport(telemetry)}
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[10px] font-semibold transition-colors ${
              isDaytime
                ? 'bg-sky-500/10 text-sky-700 hover:bg-sky-500/20'
                : 'bg-sky-500/20 text-sky-300 hover:bg-sky-500/30'
            }`}
            title="导出今日零碳智慧园区 VPP 运行日报 CSV"
          >
            <Download className="w-3 h-3" />
            <span>导出 CSV 日报</span>
          </button>
          <button
            type="button"
            onClick={() => toggleEventLog(false)}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
              isDaytime ? 'hover:bg-slate-900/10 text-slate-500' : 'hover:bg-white/10 text-slate-400'
            }`}
            title="关闭事件日志"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 置顶活跃故障告警处置区 */}
      {unresolvedAlarms.length > 0 && (
        <div
          className={`px-3 py-2.5 space-y-2 border-b ${
            isDaytime
              ? 'bg-rose-50/75 border-rose-200/80'
              : 'bg-rose-950/35 border-rose-500/25'
          }`}
        >
          <div className="flex items-center justify-between text-[10px] font-bold text-rose-500">
            <span className="flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5 animate-pulse" />
              活跃设备故障告警（点击卡片飞镜定位）
            </span>
            <span className="vpp-tabular">{unresolvedAlarms.length} 条待闭环</span>
          </div>

          {unresolvedAlarms.map((alarm) => {
            const isIsolated = alarm.status === 'isolated';
            return (
              <div
                key={alarm.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  focusAsset(alarm.assetTarget);
                  toggleEventLog(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    focusAsset(alarm.assetTarget);
                    toggleEventLog(false);
                  }
                }}
                className={`rounded-xl p-2.5 border cursor-pointer transition-all ${
                  isIsolated
                    ? isDaytime
                      ? 'bg-amber-50/90 border-amber-400/70 hover:bg-amber-50'
                      : 'bg-amber-500/15 border-amber-400/45 hover:bg-amber-500/20'
                    : isDaytime
                      ? 'bg-white/95 border-rose-400/80 hover:border-rose-500 shadow-sm'
                      : 'bg-rose-950/55 border-rose-500/60 hover:border-rose-400'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isIsolated ? 'bg-amber-500' : 'bg-rose-500 animate-ping'
                        }`}
                      />
                      <span className="text-xs font-bold truncate">{alarm.title}</span>
                    </div>
                    <p className={`text-[10px] leading-snug mt-1 ${isDaytime ? 'text-slate-600' : 'text-slate-300'}`}>
                      {alarm.description}
                    </p>
                    <p
                      className={`text-[10px] mt-1 font-medium ${
                        isIsolated
                          ? isDaytime
                            ? 'text-amber-700'
                            : 'text-amber-300'
                          : isDaytime
                            ? 'text-rose-700'
                            : 'text-rose-300'
                      }`}
                    >
                      {alarm.impactSummary}
                    </p>
                  </div>
                  <span className={`text-[10px] vpp-tabular shrink-0 ${mutedText}`}>
                    {alarm.triggeredAt}
                  </span>
                </div>

                {/* 操作按钮：一键隔离 / 消警恢复 */}
                <div className="mt-2 pt-2 border-t border-rose-500/15 flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-500">
                    <Crosshair className="w-3 h-3" />
                    飞镜高亮 {getEntityShortLabel(alarm.targetEntityId)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {!isIsolated ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          isolateAlarm(alarm.id);
                        }}
                        className="inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[10px] font-semibold bg-amber-500 hover:bg-amber-400 text-white shadow-sm transition-colors"
                      >
                        <ShieldOff className="w-3 h-3" />
                        一键隔离
                      </button>
                    ) : (
                      <span
                        className={`inline-flex items-center px-2 h-6 rounded-lg text-[10px] font-semibold ${
                          isDaytime
                            ? 'bg-amber-500/15 text-amber-700'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        已安全隔离
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resolveAlarm(alarm.id);
                      }}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[10px] font-semibold bg-emerald-500 hover:bg-emerald-400 text-white shadow-sm transition-colors"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      消警恢复
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 分类筛选 */}
      <div className={`px-3 py-2 flex items-center gap-1 border-b ${borderSubtle}`}>
        {FILTER_OPTIONS.map((opt) => {
          const active = filter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                active
                  ? isDaytime
                    ? 'bg-slate-900 text-white'
                    : 'bg-sky-500/85 text-white'
                  : isDaytime
                    ? 'text-slate-600 hover:bg-slate-900/5'
                    : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* 事件列表 */}
      <div className="max-h-[340px] overflow-y-auto vpp-scrollbar divide-y divide-slate-500/10">
        {filteredEvents.length === 0 ? (
          <div className={`py-10 text-center text-xs ${mutedText}`}>
            当前分类下暂无调度或联动事件
          </div>
        ) : (
          filteredEvents.map((ev) => {
            const cat = CATEGORY_META[ev.category];
            const clickable = Boolean(ev.targetEntityId);

            return (
              <div
                key={ev.id}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : undefined}
                onClick={() => {
                  if (ev.targetEntityId) {
                    selectEntity(ev.targetEntityId);
                    toggleEventLog(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    if (ev.targetEntityId) {
                      selectEntity(ev.targetEntityId);
                      toggleEventLog(false);
                    }
                  }
                }}
                className={`px-3.5 py-2.5 flex items-start gap-2.5 transition-colors ${
                  clickable
                    ? isDaytime
                      ? 'cursor-pointer hover:bg-sky-500/[0.08]'
                      : 'cursor-pointer hover:bg-sky-500/[0.12]'
                    : ''
                }`}
              >
                <LevelIcon level={ev.level} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium leading-none ${
                        isDaytime ? cat.dayCls : cat.nightCls
                      }`}
                    >
                      {cat.label}
                    </span>
                    <span className={`text-[10px] vpp-tabular ${mutedText}`}>{ev.time}</span>
                  </div>
                  <p className="text-xs leading-relaxed break-words">{ev.message}</p>
                  {ev.targetEntityId && (
                    <div className="mt-1.5 flex items-center">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium ${
                          isDaytime
                            ? 'bg-sky-500/15 text-sky-700'
                            : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        <Crosshair className="w-3 h-3" />
                        <span>飞镜聚焦 {getEntityShortLabel(ev.targetEntityId)}</span>
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 底部提示 */}
      <div
        className={`px-3.5 py-1.5 border-t text-[10px] flex items-center justify-between ${borderSubtle} ${mutedText}`}
      >
        <span>点击故障或定位事件可直飞 3D 资产高亮</span>
        <span className="vpp-tabular">园区 {telemetry.formattedTime}</span>
      </div>
    </aside>
  );
}

export default EventLogPopover;
