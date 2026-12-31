import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsOption } from 'echarts';
import {
  Activity,
  BarChart3,
  BatteryCharging,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crosshair,
  Flame,
  Gauge,
  Leaf,
  ShieldCheck,
  Sun,
  Table2,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useParkStore } from '../store/useParkStore';
import type { LeftPanelTab } from '../store/useParkStore';
import type { ParkTelemetrySnapshot, PowerSourceMix, TouPeriod } from '../types/vpp';
import { ScrollableTabBar, type ScrollableTabItem } from './ScrollableTabBar';

type DisplayTab = 'overview' | 'ranking' | 'pv_forecast' | 'price';
type RankingMetric = 'pv' | 'load' | 'carbon';
type PriceViewMode = 'chart' | 'table';
type ForecastPeriodMode = 'today' | 'yesterday';
type PvRankDimension = 'gen' | 'selfuse' | 'bldg_eff' | 'inverter';

const LEFT_TABS: ScrollableTabItem[] = [
  { id: 'overview', label: '微网溯源' },
  { id: 'ranking', label: '楼栋排行' },
  { id: 'pv_forecast', label: '光伏预测' },
  { id: 'price', label: '电价预测' },
];

function formatKwh(val: number): string {
  if (Math.abs(val) >= 100000) return `${(val / 1000).toFixed(1)} MWh`;
  if (Math.abs(val) >= 10000) return `${(val / 1000).toFixed(2)} MWh`;
  return `${val.toFixed(0)} kWh`;
}

function formatHourRanges(hours: number[]): string {
  if (hours.length === 0) return '--';
  const sorted = [...hours].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(
        start === prev
          ? `${String(start).padStart(2, '0')}h`
          : `${String(start).padStart(2, '0')}-${String((prev + 1) % 24).padStart(2, '0')}h`
      );
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(
    start === prev
      ? `${String(start).padStart(2, '0')}h`
      : `${String(start).padStart(2, '0')}-${String((prev + 1) % 24).padStart(2, '0')}h`
  );
  return ranges.join(' / ');
}

function touLabel(period: TouPeriod): string {
  if (period === 'peak') return '高峰';
  if (period === 'flat') return '平段';
  return '低谷';
}

function sourceBadgeMeta(source: PowerSourceMix['dominantSource'], isDaytime: boolean) {
  if (source === 'pv') {
    return {
      text: '☀️ 光伏',
      cls: isDaytime
        ? 'bg-amber-500/15 text-amber-700 border-amber-500/25'
        : 'bg-amber-500/20 text-amber-300 border-amber-400/25',
    };
  }
  if (source === 'storage') {
    return {
      text: '🔋 储能',
      cls: isDaytime
        ? 'bg-emerald-500/15 text-emerald-700 border-emerald-500/25'
        : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/25',
    };
  }
  return {
    text: '⚡ 市电',
    cls: isDaytime
      ? 'bg-sky-500/15 text-sky-700 border-sky-500/25'
      : 'bg-sky-500/20 text-sky-300 border-sky-400/25',
  };
}

/** 轻量无泄漏 ECharts 封装组件（仅挂载在当前激活 Tab 内，切走自动 dispose） */
function EChartCanvas({ option, height }: { option: EChartsOption; height: number }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    let rafId = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (chartRef.current && !chartRef.current.isDisposed()) {
          chartRef.current.resize();
        }
      });
    });
    ro.observe(el);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (!instance.isDisposed()) {
        instance.dispose();
      }
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chartRef.current;
    if (instance && !instance.isDisposed()) {
      instance.setOption(option, { notMerge: false, lazyUpdate: true });
    }
  }, [option]);

  return <div ref={containerRef} style={{ width: '100%', height }} />;
}

/** 迷你动态三源微网拓扑流向图：三源 -> 园区母线 -> 建筑/充电/蓄能上网 */
function MiniTopologyDiagram({
  isDaytime,
  pvKw,
  storageDischargeKw,
  storageChargeKw,
  gridImportKw,
  gridExportKw,
  buildingLoadKw,
  chargingLoadKw,
}: {
  isDaytime: boolean;
  pvKw: number;
  storageDischargeKw: number;
  storageChargeKw: number;
  gridImportKw: number;
  gridExportKw: number;
  buildingLoadKw: number;
  chargingLoadKw: number;
}) {
  const sinkExcessKw = storageChargeKw + gridExportKw;
  const nodeFill = isDaytime ? 'rgba(255,255,255,0.88)' : 'rgba(15,23,42,0.86)';
  const nodeStroke = isDaytime ? 'rgba(148,163,184,0.45)' : 'rgba(148,163,184,0.28)';
  const textPrimary = isDaytime ? '#1e293b' : '#f1f5f9';
  const textMuted = isDaytime ? '#64748b' : '#94a3b8';
  const idleStroke = isDaytime ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.2)';

  const flowStrokeWidth = (kw: number) => (kw > 1 ? Math.min(3.2, 1.4 + Math.sqrt(kw) * 0.055) : 1.1);
  const flowDur = (kw: number) => `${Math.max(0.75, 2.2 - Math.min(1.3, kw / 1400)).toFixed(2)}s`;

  const leftFlows = [
    { id: 'pv-in', d: 'M 72 22 C 102 22, 102 57, 119 57', kw: pvKw, color: '#f59e0b' },
    { id: 'ess-in', d: 'M 72 57 L 119 57', kw: storageDischargeKw, color: '#10b981' },
    { id: 'grid-in', d: 'M 72 92 C 102 92, 102 57, 119 57', kw: gridImportKw, color: '#38bdf8' },
  ];

  const rightFlows = [
    {
      id: 'bldg-out',
      d: 'M 165 57 C 182 57, 182 22, 212 22',
      kw: buildingLoadKw,
      color:
        pvKw >= gridImportKw && pvKw > 10
          ? '#f59e0b'
          : storageDischargeKw > gridImportKw
            ? '#10b981'
            : '#38bdf8',
    },
    { id: 'chg-out', d: 'M 165 57 L 212 57', kw: chargingLoadKw, color: '#06b6d4' },
    {
      id: 'excess-out',
      d: 'M 165 57 C 182 57, 182 92, 212 92',
      kw: sinkExcessKw,
      color: storageChargeKw >= gridExportKw ? '#10b981' : '#f59e0b',
    },
  ];

  return (
    <div
      className={`rounded-xl px-2 py-1.5 border ${
        isDaytime ? 'bg-slate-50/70 border-slate-200/75' : 'bg-slate-950/45 border-white/10'
      }`}
    >
      <div className="flex items-center justify-between text-[10px] mb-0.5 px-0.5">
        <span className={isDaytime ? 'text-slate-500 font-medium' : 'text-slate-400 font-medium'}>
          三源 → 园区母线 → 实时去向
        </span>
        <span className="text-[9px] text-emerald-500 font-medium">动态功率流</span>
      </div>
      <svg viewBox="0 0 284 114" className="w-full h-[102px] overflow-visible">
        {[...leftFlows, ...rightFlows].map((f) => (
          <path
            key={`${f.id}-bg`}
            d={f.d}
            fill="none"
            stroke={idleStroke}
            strokeWidth={1.25}
            strokeLinecap="round"
          />
        ))}
        {[...leftFlows, ...rightFlows].map((f) =>
          f.kw > 0.5 ? (
            <path
              key={`${f.id}-flow`}
              d={f.d}
              fill="none"
              stroke={f.color}
              strokeWidth={flowStrokeWidth(f.kw)}
              strokeLinecap="round"
              strokeDasharray="5 5"
              strokeOpacity={0.92}
            >
              <animate
                attributeName="stroke-dashoffset"
                from="20"
                to="0"
                dur={flowDur(f.kw)}
                repeatCount="indefinite"
              />
            </path>
          ) : null
        )}

        {[
          { y: 9, title: '☀️ 光伏', val: `${pvKw.toFixed(0)}kW`, accent: '#f59e0b', active: pvKw > 0.5 },
          {
            y: 44,
            title: '🔋 储能放',
            val: `${storageDischargeKw.toFixed(0)}kW`,
            accent: '#10b981',
            active: storageDischargeKw > 0.5,
          },
          {
            y: 79,
            title: '⚡ 市电购',
            val: `${gridImportKw.toFixed(0)}kW`,
            accent: '#38bdf8',
            active: gridImportKw > 0.5,
          },
        ].map((n) => (
          <g key={n.title} transform={`translate(2, ${n.y})`}>
            <rect
              width="70"
              height="26"
              rx="7"
              fill={nodeFill}
              stroke={n.active ? n.accent : nodeStroke}
              strokeWidth={n.active ? 1.25 : 0.9}
            />
            <text x="7" y="11" fontSize="8.5" fill={textMuted} fontWeight="600">
              {n.title}
            </text>
            <text
              x="7"
              y="21.5"
              fontSize="9.5"
              fill={n.active ? textPrimary : textMuted}
              fontWeight="700"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {n.val}
            </text>
          </g>
        ))}

        <g transform="translate(119, 36)">
          <rect
            width="46"
            height="42"
            rx="10"
            fill={isDaytime ? 'rgba(15,23,42,0.88)' : 'rgba(56,189,248,0.18)'}
            stroke={isDaytime ? 'rgba(56,189,248,0.75)' : 'rgba(56,189,248,0.65)'}
            strokeWidth="1.3"
          />
          <text x="23" y="18" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#f8fafc">
            园区
          </text>
          <text x="23" y="30" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#38bdf8">
            母线
          </text>
        </g>

        {[
          {
            y: 9,
            title: '🏢 建筑负荷',
            val: `${buildingLoadKw.toFixed(0)}kW`,
            accent: '#6366f1',
            active: buildingLoadKw > 0.5,
          },
          {
            y: 44,
            title: '🔌 光储充',
            val: `${chargingLoadKw.toFixed(0)}kW`,
            accent: '#06b6d4',
            active: chargingLoadKw > 0.5,
          },
          {
            y: 79,
            title: storageChargeKw >= gridExportKw ? '🔋 储能蓄能' : '↗ 余电上网',
            val: `${sinkExcessKw.toFixed(0)}kW`,
            accent: storageChargeKw >= gridExportKw ? '#10b981' : '#f59e0b',
            active: sinkExcessKw > 0.5,
          },
        ].map((n) => (
          <g key={n.title} transform={`translate(212, ${n.y})`}>
            <rect
              width="70"
              height="26"
              rx="7"
              fill={nodeFill}
              stroke={n.active ? n.accent : nodeStroke}
              strokeWidth={n.active ? 1.25 : 0.9}
            />
            <text x="6" y="11" fontSize="8.5" fill={textMuted} fontWeight="600">
              {n.title}
            </text>
            <text
              x="6"
              y="21.5"
              fontSize="9.5"
              fill={n.active ? textPrimary : textMuted}
              fontWeight="700"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {n.val}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** ==================== TAB 1: 微网溯源 ==================== */
function OverviewTabContent({
  telemetry,
  isDaytime,
  currentHourIdx,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDaytime: boolean;
  currentHourIdx: number;
}) {
  const subCardCls = isDaytime
    ? 'bg-white/65 border border-slate-200/75'
    : 'bg-slate-800/50 border border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  const pvLoadOption = useMemo<EChartsOption>(() => {
    const hours = telemetry.hourlyForecast.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const pvData = telemetry.hourlyForecast.map((p) => Math.round(p.pvKw));
    const loadData = telemetry.hourlyForecast.map((p) => Math.round(p.loadKw));
    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.95)' : 'rgba(15,23,42,0.95)';
    const tooltipBorder = isDaytime ? 'rgba(148,163,184,0.3)' : 'rgba(148,163,184,0.22)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 8, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: tooltipText, fontSize: 11 },
        axisPointer: {
          type: 'line',
          lineStyle: { color: '#38bdf8', width: 1, type: 'dashed' },
        },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: textColor, fontSize: 10 },
        data: ['光伏预测', '园区负荷'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: '光伏预测',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(245, 158, 11, 0.34)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0.02)' },
            ]),
          },
          data: pvData,
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: '#0ea5e9', type: 'dashed', width: 1.2 },
            data: [{ xAxis: currentHourIdx }],
          },
        },
        {
          name: '园区负荷',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(56, 189, 248, 0.24)' },
              { offset: 1, color: 'rgba(56, 189, 248, 0.01)' },
            ]),
          },
          data: loadData,
        },
      ],
    };
  }, [telemetry.hourlyForecast, isDaytime, currentHourIdx]);

  const mix = telemetry.parkSourceMix;
  const storageSupplyKw = mix.storageGreenKw + mix.storageGridKw;
  const todayKwh = telemetry.todaySourceKwh;
  const todayStorageKwh = todayKwh.storageGreenKwh + todayKwh.storageGridKwh;
  const gq = telemetry.gridQuality;

  const pfGradeCls =
    gq.powerFactorGrade === '优良'
      ? isDaytime
        ? 'bg-emerald-500/15 text-emerald-700'
        : 'bg-emerald-500/20 text-emerald-300'
      : gq.powerFactorGrade === '合格'
        ? isDaytime
          ? 'bg-sky-500/15 text-sky-700'
          : 'bg-sky-500/20 text-sky-300'
        : isDaytime
          ? 'bg-rose-500/15 text-rose-700'
          : 'bg-rose-500/20 text-rose-300';

  return (
    <>
      {/* 源-网-荷-储-充 4 宫格实时功率 */}
      <div className="grid grid-cols-2 gap-2">
        <div className={`rounded-xl p-2.5 ${subCardCls}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className={mutedText}>源 · 光伏总出力</span>
            <Sun className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-base font-bold vpp-tabular text-amber-500">
              {telemetry.totalPvKw.toFixed(1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kW</span>
          </div>
          <div className={`mt-0.5 text-[10px] vpp-tabular truncate ${mutedText}`}>
            屋顶 {telemetry.buildingPvKw.toFixed(0)} · 车棚 {telemetry.canopyPvKw.toFixed(0)}
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${subCardCls}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className={mutedText}>荷+充 · 总负荷</span>
            <Zap className="w-3.5 h-3.5 text-indigo-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-base font-bold vpp-tabular">
              {telemetry.totalLoadKw.toFixed(1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kW</span>
          </div>
          <div className={`mt-0.5 text-[10px] vpp-tabular truncate ${mutedText}`}>
            楼宇 {telemetry.totalBuildingLoadKw.toFixed(0)} · 充电 {telemetry.totalChargingKw.toFixed(0)}
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${subCardCls}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className={mutedText}>储 · 液冷储能</span>
            <BatteryCharging className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-base font-bold vpp-tabular text-emerald-500">
              {telemetry.storagePowerKw > 0.5
                ? `+${telemetry.storagePowerKw.toFixed(0)}`
                : telemetry.storagePowerKw < -0.5
                  ? `${Math.abs(telemetry.storagePowerKw).toFixed(0)}`
                  : '0.0'}
            </span>
            <span className={`text-[10px] ${mutedText}`}>
              kW {telemetry.storagePowerKw > 0.5 ? '充' : telemetry.storagePowerKw < -0.5 ? '放' : '待'}
            </span>
          </div>
          <div className={`mt-0.5 text-[10px] vpp-tabular truncate ${mutedText}`}>
            SOC {telemetry.storage.socPct.toFixed(1)}% · 绿电 {(telemetry.storage.greenEnergyRatio * 100).toFixed(0)}%
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${subCardCls}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className={mutedText}>网 · 联络线交换</span>
            <Gauge className="w-3.5 h-3.5 text-sky-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span
              className={`text-base font-bold vpp-tabular ${
                telemetry.gridExportKw > 0.5 ? 'text-emerald-500' : 'text-sky-500'
              }`}
            >
              {telemetry.gridImportKw > 0.5
                ? telemetry.gridImportKw.toFixed(0)
                : telemetry.gridExportKw > 0.5
                  ? telemetry.gridExportKw.toFixed(0)
                  : '0.0'}
            </span>
            <span className={`text-[10px] ${mutedText}`}>
              kW {telemetry.gridExportKw > 0.5 ? '上网' : '购电'}
            </span>
          </div>
          <div className={`mt-0.5 text-[10px] vpp-tabular truncate ${mutedText}`}>
            主变 {telemetry.transformerLoadPct.toFixed(1)}% / {telemetry.transformerRatedKva}kVA
          </div>
        </div>
      </div>

      {/* 主变安全与电能质量 3 项指标卡 */}
      <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold flex items-center gap-1.5">
            <ShieldCheck
              className={`w-3.5 h-3.5 ${gq.isNearDemandLimit ? 'text-amber-500' : 'text-emerald-500'}`}
            />
            <span>主变安全与电能质量</span>
          </h3>
          <span className={`text-[9px] vpp-tabular ${mutedText}`}>
            红线 {gq.demandLimitKw} kW
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div
            className={`rounded-lg p-1.5 border ${
              gq.isNearDemandLimit
                ? isDaytime
                  ? 'bg-amber-50/90 border-amber-300/80'
                  : 'bg-amber-500/15 border-amber-400/35'
                : isDaytime
                  ? 'bg-slate-50/80 border-slate-200/70'
                  : 'bg-slate-950/45 border-white/10'
            }`}
          >
            <div className={`text-[9px] ${mutedText}`}>今日最大需量</div>
            <div
              className={`mt-0.5 text-xs font-bold vpp-tabular ${
                gq.isNearDemandLimit ? 'text-amber-500' : ''
              }`}
            >
              {gq.maxDemandKw.toFixed(0)} <span className="text-[8px] font-normal">kW</span>
            </div>
            <div className={`text-[9px] vpp-tabular ${mutedText}`}>@ {gq.maxDemandTime}</div>
          </div>

          <div
            className={`rounded-lg p-1.5 border ${
              isDaytime
                ? 'bg-slate-50/80 border-slate-200/70'
                : 'bg-slate-950/45 border-white/10'
            }`}
          >
            <div className={`text-[9px] ${mutedText}`}>综合功率因数</div>
            <div className="mt-0.5 flex items-center gap-1">
              <span className="text-xs font-bold vpp-tabular">{gq.powerFactor.toFixed(2)}</span>
              <span className={`px-1 py-0.5 rounded text-[8px] font-bold leading-none ${pfGradeCls}`}>
                {gq.powerFactorGrade}
              </span>
            </div>
            <div className={`text-[9px] ${mutedText}`}>10kV PCC 计量</div>
          </div>

          <div
            className={`rounded-lg p-1.5 border ${
              isDaytime
                ? 'bg-slate-50/80 border-slate-200/70'
                : 'bg-slate-950/45 border-white/10'
            }`}
          >
            <div className={`text-[9px] ${mutedText}`}>需量 / 防逆流</div>
            <div className="mt-0.5 text-[11px] font-bold vpp-tabular text-sky-500">
              +{gq.demandHeadroomKw.toFixed(0)} <span className="text-[8px] font-normal">kW</span>
            </div>
            <div className={`text-[9px] vpp-tabular truncate ${mutedText}`}>
              逆流裕度 {gq.antiBackflowMarginKw.toFixed(0)}
            </div>
          </div>
        </div>
      </section>

      {/* 今日绿电占比 + 主变负载率双进度条 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="flex items-center gap-1 font-medium">
              <Leaf className="w-3.5 h-3.5 text-emerald-500" />
              <span>今日绿电占比</span>
            </span>
            <span className="font-bold vpp-tabular text-emerald-500">
              {telemetry.selfSufficiencyPct.toFixed(1)}%
              <span className={`ml-1 font-normal text-[10px] ${mutedText}`}>
                (此刻 {telemetry.renewableRatioPct.toFixed(0)}%)
              </span>
            </span>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden bg-slate-500/15">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(100, Math.max(0, telemetry.selfSufficiencyPct))}%`,
                background: 'linear-gradient(90deg, #10b981 0%, #f59e0b 100%)',
              }}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className={`font-medium ${mutedText}`}>主变实时负载率</span>
            <span
              className={`font-bold vpp-tabular ${
                telemetry.transformerLoadPct > 80
                  ? 'text-rose-500'
                  : telemetry.transformerLoadPct > 60
                    ? 'text-amber-500'
                    : 'text-sky-500'
              }`}
            >
              {telemetry.transformerLoadPct.toFixed(1)}%
            </span>
          </div>
          <div className="h-1.5 rounded-full overflow-hidden bg-slate-500/15">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                telemetry.transformerLoadPct > 80
                  ? 'bg-rose-500'
                  : telemetry.transformerLoadPct > 60
                    ? 'bg-amber-500'
                    : 'bg-sky-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(2, telemetry.transformerLoadPct))}%` }}
            />
          </div>
        </div>
      </div>

      {/* 全园用电来源实时溯源卡 */}
      <section className={`rounded-xl p-2.5 space-y-2.5 ${subCardCls}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold flex items-center gap-1.5">
            <span
              className="w-1.5 h-3.5 rounded-full bg-emerald-400 shrink-0"
              style={{
                backgroundImage: 'linear-gradient(180deg, #fbbf24 0%, #34d399 50%, #38bdf8 100%)',
              }}
            />
            <span>全园用电来源实时溯源</span>
          </h3>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>
            总计 {telemetry.totalLoadKw.toFixed(0)} kW
          </span>
        </div>

        <div className="h-3 rounded-full overflow-hidden flex bg-slate-500/15 p-[1px] gap-[1px]">
          <div
            className="h-full bg-amber-400 rounded-l-full transition-all duration-500"
            style={{ width: `${Math.max(0, mix.pvRatio * 100)}%` }}
            title={`光伏直供：${mix.pvDirectKw.toFixed(1)} kW (${(mix.pvRatio * 100).toFixed(1)}%)`}
          />
          <div
            className="h-full bg-emerald-400 transition-all duration-500"
            style={{ width: `${Math.max(0, mix.storageRatio * 100)}%` }}
            title={`液冷储能：${storageSupplyKw.toFixed(1)} kW (${(mix.storageRatio * 100).toFixed(1)}%)`}
          />
          <div
            className="h-full bg-sky-400 rounded-r-full transition-all duration-500"
            style={{ width: `${Math.max(0, mix.gridRatio * 100)}%` }}
            title={`市电购电：${mix.gridImportKw.toFixed(1)} kW (${(mix.gridRatio * 100).toFixed(1)}%)`}
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div
            className={`rounded-lg p-1.5 border ${
              isDaytime ? 'bg-amber-50/75 border-amber-200/70' : 'bg-amber-500/10 border-amber-400/20'
            }`}
          >
            <div className={`text-[10px] font-medium ${isDaytime ? 'text-amber-700' : 'text-amber-300'}`}>
              ☀️ 光伏直供
            </div>
            <div className="mt-0.5 text-xs font-bold vpp-tabular">
              {mix.pvDirectKw.toFixed(0)} <span className="text-[9px] font-normal">kW</span>
            </div>
            <div className="text-[10px] font-semibold vpp-tabular text-amber-500">
              {(mix.pvRatio * 100).toFixed(1)}%
            </div>
            <div className={`mt-0.5 pt-0.5 border-t border-amber-500/15 text-[9px] vpp-tabular ${mutedText}`}>
              今 {formatKwh(todayKwh.pvDirectKwh)}
            </div>
          </div>

          <div
            className={`rounded-lg p-1.5 border ${
              isDaytime
                ? 'bg-emerald-50/75 border-emerald-200/70'
                : 'bg-emerald-500/10 border-emerald-400/20'
            }`}
          >
            <div className={`text-[10px] font-medium ${isDaytime ? 'text-emerald-700' : 'text-emerald-300'}`}>
              🔋 液冷储能
            </div>
            <div className="mt-0.5 text-xs font-bold vpp-tabular">
              {storageSupplyKw.toFixed(0)} <span className="text-[9px] font-normal">kW</span>
            </div>
            <div className="text-[10px] font-semibold vpp-tabular text-emerald-500">
              {(mix.storageRatio * 100).toFixed(1)}%
            </div>
            <div className={`mt-0.5 pt-0.5 border-t border-emerald-500/15 text-[9px] vpp-tabular ${mutedText}`}>
              今 {formatKwh(todayStorageKwh)}
            </div>
          </div>

          <div
            className={`rounded-lg p-1.5 border ${
              isDaytime ? 'bg-sky-50/75 border-sky-200/70' : 'bg-sky-500/10 border-sky-400/20'
            }`}
          >
            <div className={`text-[10px] font-medium ${isDaytime ? 'text-sky-700' : 'text-sky-300'}`}>
              ⚡ 市电购电
            </div>
            <div className="mt-0.5 text-xs font-bold vpp-tabular">
              {mix.gridImportKw.toFixed(0)} <span className="text-[9px] font-normal">kW</span>
            </div>
            <div className="text-[10px] font-semibold vpp-tabular text-sky-500">
              {(mix.gridRatio * 100).toFixed(1)}%
            </div>
            <div className={`mt-0.5 pt-0.5 border-t border-sky-500/15 text-[9px] vpp-tabular ${mutedText}`}>
              今 {formatKwh(todayKwh.gridImportKwh)}
            </div>
          </div>
        </div>

        <MiniTopologyDiagram
          isDaytime={isDaytime}
          pvKw={telemetry.totalPvKw}
          storageDischargeKw={telemetry.storageDischargeKw}
          storageChargeKw={telemetry.storageChargeKw}
          gridImportKw={telemetry.gridImportKw}
          gridExportKw={telemetry.gridExportKw}
          buildingLoadKw={telemetry.totalBuildingLoadKw}
          chargingLoadKw={telemetry.totalChargingKw}
        />
      </section>

      {/* ECharts 未来 24h 光伏出力预测 vs 园区负荷预测 */}
      <section className={`rounded-xl p-2.5 ${subCardCls}`}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-xs font-semibold">24h 光伏出力 vs 负荷预测</h3>
          <span className={`text-[10px] ${mutedText}`}>单位：kW</span>
        </div>
        <EChartCanvas option={pvLoadOption} height={148} />
      </section>
    </>
  );
}

/** ==================== TAB 2: 楼栋排行 ==================== */
function RankingTabContent({
  telemetry,
  isDaytime,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDaytime: boolean;
}) {
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const selectEntity = useParkStore((s) => s.selectEntity);
  const [rankingMetric, setRankingMetric] = useState<RankingMetric>('pv');

  const subCardCls = isDaytime
    ? 'bg-white/65 border border-slate-200/75'
    : 'bg-slate-800/50 border border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  const rankedBuildings = useMemo(() => {
    const list = [...telemetry.buildings];
    list.sort((a, b) => {
      if (rankingMetric === 'pv') return b.todayPvKwh - a.todayPvKwh;
      if (rankingMetric === 'load') return b.todayLoadKwh - a.todayLoadKwh;
      return b.todayCarbonTon - a.todayCarbonTon;
    });
    return list;
  }, [telemetry.buildings, rankingMetric]);

  return (
    <>
      <div className="grid grid-cols-3 gap-1">
        {(
          [
            { id: 'pv', label: '发电量', Icon: Sun },
            { id: 'load', label: '用电能耗', Icon: Zap },
            { id: 'carbon', label: '碳排放', Icon: Flame },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = rankingMetric === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setRankingMetric(id)}
              className={`flex items-center justify-center gap-1 h-7 rounded-lg text-[11px] font-semibold border transition-all ${
                active
                  ? id === 'pv'
                    ? 'bg-amber-500/15 text-amber-600 border-amber-500/35'
                    : id === 'load'
                      ? 'bg-sky-500/15 text-sky-600 border-sky-500/35'
                      : 'bg-rose-500/15 text-rose-600 border-rose-500/35'
                  : isDaytime
                    ? 'bg-white/50 text-slate-600 border-slate-200/70 hover:bg-white/80'
                    : 'bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/10'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      <div className={`rounded-xl px-3 py-2 flex items-center justify-between text-[11px] ${subCardCls}`}>
        <span className={mutedText}>
          {rankingMetric === 'pv'
            ? '8 栋屋顶今日累计发电'
            : rankingMetric === 'load'
              ? '8 栋建筑今日累计用电'
              : '8 栋建筑今日碳排 / 减碳'}
        </span>
        <span className="font-bold vpp-tabular">
          {rankingMetric === 'pv'
            ? formatKwh(telemetry.buildings.reduce((s, b) => s + b.todayPvKwh, 0))
            : rankingMetric === 'load'
              ? formatKwh(telemetry.buildings.reduce((s, b) => s + b.todayLoadKwh, 0))
              : `${telemetry.buildings.reduce((s, b) => s + b.todayCarbonTon, 0).toFixed(2)} tCO₂`}
        </span>
      </div>

      <div className="space-y-1.5">
        {rankedBuildings.map((b, idx) => {
          const maxVal = Math.max(
            0.001,
            rankingMetric === 'pv'
              ? rankedBuildings[0].todayPvKwh
              : rankingMetric === 'load'
                ? rankedBuildings[0].todayLoadKwh
                : rankedBuildings[0].todayCarbonTon
          );
          const val =
            rankingMetric === 'pv'
              ? b.todayPvKwh
              : rankingMetric === 'load'
                ? b.todayLoadKwh
                : b.todayCarbonTon;
          const pct = Math.min(100, Math.max(4, (val / maxVal) * 100));
          const isSelected = selectedEntityId === b.id;
          const badge = sourceBadgeMeta(b.sourceMix.dominantSource, isDaytime);

          const rankCls =
            idx === 0
              ? 'bg-amber-500 text-white'
              : idx === 1
                ? 'bg-slate-400 text-white'
                : idx === 2
                  ? 'bg-orange-400 text-white'
                  : isDaytime
                    ? 'bg-slate-200/80 text-slate-600'
                    : 'bg-white/10 text-slate-300';

          const barFallback =
            rankingMetric === 'pv'
              ? 'bg-amber-400'
              : rankingMetric === 'load'
                ? 'bg-sky-400'
                : 'bg-rose-400';

          const barGradient =
            rankingMetric === 'pv'
              ? 'linear-gradient(90deg, #fbbf24 0%, #fb923c 100%)'
              : rankingMetric === 'load'
                ? 'linear-gradient(90deg, #38bdf8 0%, #818cf8 100%)'
                : 'linear-gradient(90deg, #fb7185 0%, #fbbf24 100%)';

          return (
            <button
              key={b.id}
              type="button"
              onClick={() => selectEntity(b.id)}
              className={`group w-full text-left rounded-xl p-2.5 border transition-all duration-200 ${
                isSelected
                  ? isDaytime
                    ? 'bg-sky-50/90 border-sky-400 shadow-sm'
                    : 'bg-sky-500/20 border-sky-400/70 shadow-sm'
                  : isDaytime
                    ? 'bg-white/65 border-slate-200/75 hover:bg-white/95 hover:border-sky-300'
                    : 'bg-slate-800/50 border-white/10 hover:bg-slate-800/80 hover:border-sky-400/40'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-4 h-4 rounded-md text-[10px] font-bold flex items-center justify-center shrink-0 vpp-tabular ${rankCls}`}
                  >
                    {idx + 1}
                  </span>
                  <span className="text-xs font-bold shrink-0">{b.code}</span>
                  <span className="text-[11px] truncate opacity-90">{b.name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {b.isFlexCurtailed && (
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-bold leading-none ${
                        isDaytime
                          ? 'bg-orange-500/15 text-orange-700 border-orange-400/40'
                          : 'bg-orange-500/25 text-orange-300 border-orange-400/40'
                      }`}
                    >
                      📉 控荷中
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9px] font-medium leading-none ${badge.cls}`}
                  >
                    {badge.text}
                  </span>
                </div>
              </div>

              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-slate-500/15">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${barFallback}`}
                    style={{ width: `${pct}%`, backgroundImage: barGradient }}
                  />
                </div>
                <span className="text-[11px] font-bold vpp-tabular shrink-0">
                  {rankingMetric === 'pv'
                    ? `${b.todayPvKwh.toFixed(0)} kWh`
                    : rankingMetric === 'load'
                      ? `${b.todayLoadKwh.toFixed(0)} kWh`
                      : `${b.todayCarbonTon.toFixed(2)} t`}
                </span>
              </div>

              <div className={`mt-1 flex items-center justify-between text-[10px] vpp-tabular ${mutedText}`}>
                <span>
                  {rankingMetric === 'pv'
                    ? `实时 ${b.pvPowerKw.toFixed(1)} kW / 装机 ${b.pvCapacityKwp} kWp`
                    : rankingMetric === 'load'
                      ? `实时负荷 ${b.loadKw.toFixed(1)} kW · 绿电 ${(b.sourceMix.greenRatio * 100).toFixed(0)}%`
                      : `速率 ${b.carbonRateKgPerHour.toFixed(1)} kg/h · 绿电抵消 ${b.carbonOffsetPct.toFixed(0)}%`}
                </span>
                <span className="inline-flex items-center gap-0.5 text-sky-500 opacity-80 group-hover:opacity-100 font-medium">
                  <Crosshair className="w-2.5 h-2.5" />
                  <span>聚焦</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** ==================== TAB 3: 光伏预测（vpp1 风格） ==================== */
function PvForecastTabContent({
  telemetry,
  isDaytime,
  currentHourIdx,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDaytime: boolean;
  currentHourIdx: number;
}) {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const focusAsset = useParkStore((s) => s.focusAsset);
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);

  const [mode, setMode] = useState<ForecastPeriodMode>('today');
  const [rankDim, setRankDim] = useState<PvRankDimension>('gen');

  const summary = telemetry.pvForecastSummary;

  const subCardCls = isDaytime
    ? 'bg-white/65 border border-slate-200/75'
    : 'bg-slate-800/50 border border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  // 今日 24h 光伏概率预测 + 辐射/云量叠加 ECharts
  const pvTodayOption = useMemo<EChartsOption>(() => {
    const hourly = summary.hourly;
    const hours = hourly.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const p10 = hourly.map((p) => Math.round(p.p10Kw));
    const band = hourly.map((p) => Math.max(0, Math.round(p.p90Kw - p.p10Kw)));
    const da = hourly.map((p) => Math.round(p.dayAheadP50Kw));
    const ultra = hourly.map((p) => Math.round(p.ultraShortKw));
    const actual = hourly.map((p) => (p.actualKw === null ? null : Math.round(p.actualKw)));
    const irr = hourly.map((p) => Math.round(p.irradianceWPerM2));

    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)';
    const tooltipBorder = isDaytime ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.22)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 30, right: 32, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: tooltipText, fontSize: 10.5 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const pt = hourly[first?.dataIndex ?? 0];
          if (!pt) return '';
          return [
            `<div style="font-weight:700;margin-bottom:3px">${String(pt.hour).padStart(2, '0')}:00 · 辐射 ${Math.round(pt.irradianceWPerM2)} W/m² · 云量 ${Math.round(pt.cloudCoverPct)}%</div>`,
            `<div>超短期修正：<b style="color:#f97316">${pt.ultraShortKw.toFixed(0)} kW</b></div>`,
            `<div>日前 P50：<b>${pt.dayAheadP50Kw.toFixed(0)} kW</b></div>`,
            `<div>P10~P90：${pt.p10Kw.toFixed(0)} ~ ${pt.p90Kw.toFixed(0)} kW</div>`,
            pt.actualKw !== null
              ? `<div>今日实测：<b style="color:#10b981">${pt.actualKw.toFixed(0)} kW</b> · PR ${pt.prPct.toFixed(1)}%</div>`
              : `<div style="opacity:0.75">预计 PR：${pt.prPct.toFixed(1)}%</div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 8,
        itemHeight: 5,
        itemGap: 6,
        textStyle: { color: textColor, fontSize: 9 },
        data: ['日前P50', '超短期', '实测', '辐射'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9, interval: 5 },
      },
      yAxis: [
        {
          type: 'value',
          splitNumber: 3,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: textColor, fontSize: 9 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        {
          type: 'value',
          splitNumber: 3,
          max: 1100,
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: textColor, fontSize: 8, formatter: '{value}' },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'P10底',
          type: 'line',
          stack: 'pv-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { opacity: 0 },
          silent: true,
          data: p10,
        },
        {
          name: 'P10-P90带',
          type: 'line',
          stack: 'pv-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: {
            color: isDaytime ? 'rgba(245, 158, 11, 0.20)' : 'rgba(251, 191, 36, 0.16)',
          },
          silent: true,
          data: band,
        },
        {
          name: '辐射',
          type: 'bar',
          yAxisIndex: 1,
          barWidth: 5,
          itemStyle: {
            color: isDaytime ? 'rgba(56, 189, 248, 0.22)' : 'rgba(56, 189, 248, 0.18)',
            borderRadius: [2, 2, 0, 0],
          },
          data: irr,
        },
        {
          name: '日前P50',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          data: da,
        },
        {
          name: '超短期',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#f97316' },
          itemStyle: { color: '#f97316' },
          data: ultra,
        },
        {
          name: '实测',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          data: actual,
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: '#0ea5e9', type: 'dashed', width: 1.2 },
            data: [{ xAxis: currentHourIdx }],
          },
        },
      ],
    };
  }, [summary.hourly, isDaytime, currentHourIdx]);

  // 逐时 PR 效率趋势 (%)
  const prChartOption = useMemo<EChartsOption>(() => {
    const daylight = summary.hourly.filter((p) => p.hour >= 6 && p.hour <= 19);
    const hours = daylight.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const prData = daylight.map((p) => Number(p.prPct.toFixed(1)));
    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 280,
      animationDurationUpdate: 180,
      grid: { top: 18, right: 8, bottom: 18, left: 32 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDaytime ? '#cbd5e1' : 'rgba(148,163,184,0.22)',
        textStyle: { color: tooltipText, fontSize: 10.5 },
        valueFormatter: (v) => `${v}%`,
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 8.5, interval: 2 },
      },
      yAxis: {
        type: 'value',
        min: 60,
        max: 95,
        splitNumber: 2,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 8.5, formatter: '{value}%' },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: '逐时PR',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(16, 185, 129, 0.30)' },
              { offset: 1, color: 'rgba(16, 185, 129, 0.02)' },
            ]),
          },
          data: prData,
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: '#f59e0b', type: 'dashed', width: 1 },
            data: [{ yAxis: Number(summary.avgPrPct.toFixed(1)) }],
          },
        },
      ],
    };
  }, [summary.hourly, summary.avgPrPct, isDaytime]);

  // 昨日复盘：昨日预测 vs 昨日实际
  const pvYesterdayOption = useMemo<EChartsOption>(() => {
    const hourly = summary.hourly;
    const hours = hourly.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const pred = hourly.map((p) => Math.round(p.yesterdayPredictedKw));
    const act = hourly.map((p) => Math.round(p.yesterdayActualKw));
    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 28, right: 8, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDaytime ? '#cbd5e1' : 'rgba(148,163,184,0.22)',
        textStyle: { color: tooltipText, fontSize: 10.5 },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: textColor, fontSize: 10 },
        data: ['昨日预测', '昨日实际'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: '昨日预测',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1.8, type: 'dashed', color: '#6366f1' },
          itemStyle: { color: '#6366f1' },
          data: pred,
        },
        {
          name: '昨日实际',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(245, 158, 11, 0.30)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0.02)' },
            ]),
          },
          data: act,
        },
      ],
    };
  }, [summary.hourly, isDaytime]);

  const tou = summary.today.touSplit;
  const touTotal = Math.max(1, tou.peakKwh + tou.flatKwh + tou.valleyKwh);

  const periodCards = [
    { label: '今日预计', data: summary.today, accent: 'text-amber-500' },
    { label: '昨日实际', data: summary.yesterday, accent: 'text-emerald-500' },
    { label: '本月累计', data: summary.month, accent: 'text-sky-500' },
    { label: '本年累计', data: summary.year, accent: 'text-indigo-400' },
  ];

  return (
    <>
      {/* 顶部 4 周期统计卡：今日预计 / 昨日 / 本月 / 本年 + 同比环比 */}
      <div className="grid grid-cols-2 gap-1.5">
        {periodCards.map(({ label, data, accent }) => (
          <div key={label} className={`rounded-xl p-2 ${subCardCls}`}>
            <div className={`text-[10px] ${mutedText}`}>{label}</div>
            <div className={`mt-0.5 text-sm font-bold vpp-tabular ${accent}`}>
              {formatKwh(data.kwh)}
            </div>
            <div className={`mt-0.5 flex items-center gap-1.5 text-[9px] vpp-tabular ${mutedText}`}>
              <span>
                同比{' '}
                <b className={data.yoyPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                  {data.yoyPct >= 0 ? '+' : ''}
                  {data.yoyPct.toFixed(1)}%
                </b>
              </span>
              <span>
                环比{' '}
                <b className={data.momPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                  {data.momPct >= 0 ? '+' : ''}
                  {data.momPct.toFixed(1)}%
                </b>
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* 峰平谷发电量拆解条 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${subCardCls}`}>
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-semibold">今日预计峰 / 平 / 谷拆解</span>
          <span className="vpp-tabular text-emerald-500 font-semibold">
            平均 PR {summary.avgPrPct.toFixed(1)}%
          </span>
        </div>
        <div className="h-2 rounded-full overflow-hidden flex bg-slate-500/15 gap-[1px]">
          <div
            className="h-full bg-rose-400"
            style={{ width: `${(tou.peakKwh / touTotal) * 100}%` }}
          />
          <div
            className="h-full bg-sky-400"
            style={{ width: `${(tou.flatKwh / touTotal) * 100}%` }}
          />
          <div
            className="h-full bg-emerald-400"
            style={{ width: `${(tou.valleyKwh / touTotal) * 100}%` }}
          />
        </div>
        <div className="grid grid-cols-3 gap-1 text-[9px] vpp-tabular text-center">
          <span className="text-rose-500 font-medium">峰 {formatKwh(tou.peakKwh)}</span>
          <span className="text-sky-500 font-medium">平 {formatKwh(tou.flatKwh)}</span>
          <span className="text-emerald-500 font-medium">谷 {formatKwh(tou.valleyKwh)}</span>
        </div>
      </div>

      {/* [今日预测 | 昨日复盘] 曲线区 */}
      <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
        <div className="flex items-center justify-between gap-2">
          <div
            className={`inline-flex p-0.5 rounded-lg ${
              isDaytime ? 'bg-slate-900/[0.06]' : 'bg-white/[0.08]'
            }`}
          >
            {(
              [
                { id: 'today', label: '今日预测' },
                { id: 'yesterday', label: '昨日复盘' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all ${
                  mode === opt.id
                    ? isDaytime
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-sky-500 text-white'
                    : mutedText
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <span
            className={`text-[10px] font-bold vpp-tabular px-1.5 py-0.5 rounded-md ${
              isDaytime
                ? 'bg-emerald-500/15 text-emerald-700'
                : 'bg-emerald-500/20 text-emerald-300'
            }`}
          >
            昨日 MAPE {summary.yesterdayMapePct.toFixed(1)}%
          </span>
        </div>

        {mode === 'today' ? (
          <>
            <div className={`text-[10px] flex items-center justify-between ${mutedText}`}>
              <span>24h 概率预测 (P10~P90) + 辐射/云量</span>
              <span>kW / W·m⁻²</span>
            </div>
            <EChartCanvas key="pv-park-today" option={pvTodayOption} height={164} />

            <div className="pt-1 border-t border-slate-500/15">
              <div className={`text-[10px] flex items-center justify-between mb-0.5 ${mutedText}`}>
                <span>逐时系统能效 PR 趋势（日间 06~19h）</span>
                <span className="text-emerald-500 font-semibold vpp-tabular">
                  均值 {summary.avgPrPct.toFixed(1)}%
                </span>
              </div>
              <EChartCanvas key="pv-park-pr" option={prChartOption} height={100} />
            </div>
          </>
        ) : (
          <>
            <div className={`text-[10px] flex items-center justify-between ${mutedText}`}>
              <span>昨日预测 vs 昨日实测发电曲线</span>
              <span>单位：kW</span>
            </div>
            <EChartCanvas key="pv-park-yesterday" option={pvYesterdayOption} height={172} />
            <div
              className={`rounded-lg px-2.5 py-1.5 text-[10px] flex items-center justify-between ${
                isDaytime ? 'bg-slate-900/[0.04]' : 'bg-white/[0.05]'
              }`}
            >
              <span className={mutedText}>昨日实际发电 / 误差评估</span>
              <span className="font-bold vpp-tabular text-emerald-500">
                {formatKwh(summary.yesterday.kwh)} · MAPE {summary.yesterdayMapePct.toFixed(1)}%
              </span>
            </div>
          </>
        )}
      </section>

      {/* 底部四维紧凑排名切换（含 23 台实体逆变器直飞高亮） */}
      <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'gen', label: '发电量' },
              { id: 'selfuse', label: '自用上网' },
              { id: 'bldg_eff', label: '楼宇效率' },
              { id: 'inverter', label: '逆变器(23)' },
            ] as const
          ).map((dim) => (
            <button
              key={dim.id}
              type="button"
              onClick={() => setRankDim(dim.id)}
              className={`h-6 px-1 rounded-lg text-[10px] font-semibold whitespace-nowrap transition-all ${
                rankDim === dim.id
                  ? isDaytime
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-sky-500 text-white shadow-sm'
                  : isDaytime
                    ? 'bg-slate-900/[0.05] text-slate-600 hover:bg-slate-900/10'
                    : 'bg-white/[0.06] text-slate-300 hover:bg-white/15'
              }`}
            >
              {dim.label}
            </button>
          ))}
        </div>

        {rankDim === 'inverter' ? (
          <div className="space-y-1">
            <div className={`text-[9px] flex items-center justify-between px-0.5 ${mutedText}`}>
              <span className="inline-flex items-center gap-1">
                <Cpu className="w-3 h-3 text-amber-500" />
                全园 {summary.rankings.byInverterEfficiency.length} 台实体逆变器效率排行
              </span>
              <span className="text-sky-500">点击直飞屋顶高亮</span>
            </div>
            <div className="max-h-[250px] overflow-y-auto vpp-scrollbar space-y-1 pr-0.5">
              {summary.rankings.byInverterEfficiency.map((inv, idx) => {
                const isHl =
                  highlightedAsset !== null &&
                  'buildingId' in highlightedAsset &&
                  highlightedAsset.buildingId === inv.buildingId &&
                  highlightedAsset.kind === 'inverter' &&
                  highlightedAsset.index === inv.inverterIndex;
                const statusDot =
                  inv.status === 'warning'
                    ? 'bg-rose-500 animate-ping'
                    : inv.status === 'isolated'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                return (
                  <button
                    key={inv.inverterId}
                    type="button"
                    onClick={() =>
                      focusAsset({
                        buildingId: inv.buildingId,
                        kind: 'inverter',
                        index: inv.inverterIndex,
                      })
                    }
                    className={`w-full text-left rounded-lg px-2 py-1.5 border transition-all ${
                      isHl
                        ? isDaytime
                          ? 'bg-amber-50 border-amber-400 shadow-sm'
                          : 'bg-amber-500/20 border-amber-400/70'
                        : inv.status === 'warning'
                          ? isDaytime
                            ? 'bg-rose-50/90 border-rose-300'
                            : 'bg-rose-500/15 border-rose-400/50'
                          : isDaytime
                            ? 'bg-slate-50/80 border-slate-200/70 hover:border-sky-300'
                            : 'bg-slate-950/45 border-white/10 hover:border-sky-400/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`text-[9px] font-bold vpp-tabular w-4 shrink-0 ${mutedText}`}>
                          #{idx + 1}
                        </span>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} />
                        <span className="text-[11px] font-bold shrink-0">{inv.buildingCode}</span>
                        <span className="text-[10px] truncate">{inv.inverterName}</span>
                      </div>
                      <span
                        className={`text-[11px] font-bold vpp-tabular shrink-0 ${
                          inv.status === 'warning'
                            ? 'text-rose-500'
                            : inv.status === 'isolated'
                              ? 'text-amber-500'
                              : 'text-emerald-500'
                        }`}
                      >
                        {inv.efficiencyPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className={`mt-0.5 pl-5 flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
                      <span className="truncate">
                        {inv.acOutputKw.toFixed(1)}/{inv.ratedKw}kW · 日{inv.todayKwh.toFixed(0)}kWh
                      </span>
                      <span className="text-sky-500 shrink-0 ml-1">飞镜↗</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {(rankDim === 'gen'
              ? summary.rankings.byGeneration
              : rankDim === 'selfuse'
                ? summary.rankings.bySelfUseAndExport
                : summary.rankings.byBuildingEfficiency
            ).map((item, idx) => (
              <button
                key={item.buildingId}
                type="button"
                onClick={() => selectEntity(item.buildingId)}
                className={`w-full text-left rounded-lg px-2 py-1.5 border transition-colors ${
                  isDaytime
                    ? 'bg-slate-50/80 border-slate-200/70 hover:border-sky-300'
                    : 'bg-slate-950/45 border-white/10 hover:border-sky-400/40'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold truncate">
                    <span className={`mr-1 text-[10px] vpp-tabular ${mutedText}`}>{idx + 1}.</span>
                    {item.code} {item.name}
                  </span>
                  <span className="font-bold vpp-tabular shrink-0 ml-1 text-amber-500">
                    {rankDim === 'gen'
                      ? `${item.todayPvKwh.toFixed(0)} kWh`
                      : rankDim === 'selfuse'
                        ? `自用 ${item.selfUsePct.toFixed(0)}%`
                        : `PR ${item.prPct.toFixed(1)}%`}
                  </span>
                </div>
                <div className={`mt-0.5 flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
                  {rankDim === 'gen' ? (
                    <>
                      <span>预计 {item.todayPredictedKwh.toFixed(0)} kWh</span>
                      <span>装机 {item.capacityKwp} kWp</span>
                    </>
                  ) : rankDim === 'selfuse' ? (
                    <>
                      <span>自用 {item.selfUseKwh.toFixed(0)} kWh</span>
                      <span>上网 {item.exportKwh.toFixed(0)} kWh</span>
                    </>
                  ) : (
                    <>
                      <span>等效满发 {item.equivalentFullHours.toFixed(2)} h</span>
                      <span>日发 {item.todayPvKwh.toFixed(0)} kWh</span>
                    </>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/** ==================== TAB 4: 电价预测（vpp2 风格） ==================== */
function PriceForecastTabContent({
  telemetry,
  isDaytime,
  currentHourIdx,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDaytime: boolean;
  currentHourIdx: number;
}) {
  const [pricePeriodMode, setPricePeriodMode] = useState<ForecastPeriodMode>('today');
  const [priceViewMode, setPriceViewMode] = useState<PriceViewMode>('chart');

  const pf = telemetry.priceForecast;
  const subCardCls = isDaytime
    ? 'bg-white/65 border border-slate-200/75'
    : 'bg-slate-800/50 border border-white/10';
  const borderSubtle = isDaytime ? 'border-slate-900/10' : 'border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  const priceChartOption = useMemo<EChartsOption>(() => {
    const hourly = pf.hourly;
    const hours = hourly.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const p10 = hourly.map((p) => p.p10Price);
    const bandWidth = hourly.map((p) => Number((p.p90Price - p.p10Price).toFixed(1)));
    const daData = hourly.map((p) => p.dayAheadPrice);
    const rtData = hourly.map((p) => p.realTimePrice);

    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)';
    const tooltipBorder = isDaytime ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.22)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 28, right: 8, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: tooltipText, fontSize: 11 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const pt = hourly[first?.dataIndex ?? 0];
          if (!pt) return '';
          const spreadSign = pt.spreadValue >= 0 ? '+' : '';
          const dirText = pt.spreadDirection === 'rt_higher' ? '实时高' : '日前高';
          return [
            `<div style="font-weight:600;margin-bottom:4px">${String(pt.hour).padStart(2, '0')}:00 · 分时${touLabel(pt.touPeriod)}</div>`,
            `<div>实时预测：<b>${pt.realTimePrice.toFixed(1)}</b> 元/MWh</div>`,
            `<div>日前参考：<b>${pt.dayAheadPrice.toFixed(1)}</b> 元/MWh</div>`,
            `<div>P10~P90：${pt.p10Price.toFixed(0)} ~ ${pt.p90Price.toFixed(0)} 元/MWh</div>`,
            `<div>分时价差：<b>${spreadSign}${pt.spreadValue.toFixed(1)}</b> (${dirText}) · 申报系数 <b>${pt.suggestedBidFactor.toFixed(2)}</b></div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: textColor, fontSize: 10 },
        data: ['实时预测', '日前价格', 'P10-P90区间'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: 'P10基线',
          type: 'line',
          stack: 'confidence-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { opacity: 0 },
          tooltip: { show: false },
          silent: true,
          data: p10,
        },
        {
          name: 'P10-P90区间',
          type: 'line',
          stack: 'confidence-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          itemStyle: { color: isDaytime ? 'rgba(56,189,248,0.32)' : 'rgba(56,189,248,0.28)' },
          areaStyle: {
            color: isDaytime ? 'rgba(56, 189, 248, 0.22)' : 'rgba(56, 189, 248, 0.18)',
          },
          data: bandWidth,
        },
        {
          name: '日前价格',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1.75, type: 'dashed', color: isDaytime ? '#6366f1' : '#818cf8' },
          itemStyle: { color: isDaytime ? '#6366f1' : '#818cf8' },
          data: daData,
        },
        {
          name: '实时预测',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#f97316' },
          itemStyle: { color: '#f97316' },
          data: rtData,
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: '#10b981', type: 'dashed', width: 1.2 },
            data: [{ xAxis: currentHourIdx }],
          },
        },
      ],
    };
  }, [pf.hourly, isDaytime, currentHourIdx]);

  const yesterdayPriceChartOption = useMemo<EChartsOption>(() => {
    const yh = pf.yesterdayHourly;
    const hours = yh.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const pred = yh.map((p) => p.predictedPrice);
    const act = yh.map((p) => p.actualPrice);

    const textColor = isDaytime ? '#475569' : '#94a3b8';
    const splitColor = isDaytime ? 'rgba(15,23,42,0.07)' : 'rgba(255,255,255,0.08)';
    const tooltipBg = isDaytime ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)';
    const tooltipText = isDaytime ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 28, right: 8, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDaytime ? '#cbd5e1' : 'rgba(148,163,184,0.22)',
        textStyle: { color: tooltipText, fontSize: 10.5 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const pt = yh[first?.dataIndex ?? 0];
          if (!pt) return '';
          return [
            `<div style="font-weight:700;margin-bottom:3px">${String(pt.hour).padStart(2, '0')}:00 昨日现货复盘</div>`,
            `<div>昨日预测：<b>${pt.predictedPrice.toFixed(1)}</b> 元/MWh</div>`,
            `<div>实际出清：<b style="color:#f97316">${pt.actualPrice.toFixed(1)}</b> 元/MWh</div>`,
            `<div>时段误差：<b style="color:#10b981">${pt.apePct.toFixed(1)}%</b> · 目录 ¥${pt.touRetailPriceYuanPerKwh.toFixed(3)}</div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: textColor, fontSize: 10 },
        data: ['昨日预测电价', '昨日实际现货'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: textColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: '昨日预测电价',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1.8, type: 'dashed', color: '#6366f1' },
          itemStyle: { color: '#6366f1' },
          data: pred,
        },
        {
          name: '昨日实际现货',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.2, color: '#f97316' },
          itemStyle: { color: '#f97316' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(249, 115, 22, 0.25)' },
              { offset: 1, color: 'rgba(249, 115, 22, 0.02)' },
            ]),
          },
          data: act,
        },
      ],
    };
  }, [pf.yesterdayHourly, isDaytime]);

  const priceNodeStats = useMemo(() => {
    const hourly = pf.hourly;
    const count = Math.max(1, hourly.length);
    const avgNode = hourly.reduce((s, p) => s + p.nodePrice, 0) / count;
    const avgProvince = hourly.reduce((s, p) => s + p.provinceAvgPrice, 0) / count;
    const avgSpread = hourly.reduce((s, p) => s + p.nodeSpread, 0) / count;
    const curPt = hourly[currentHourIdx] ?? hourly[0];
    return { avgNode, avgProvince, avgSpread, curNodeSpread: curPt?.nodeSpread ?? 0 };
  }, [pf.hourly, currentHourIdx]);

  const scorePct = Math.round(((pf.weatherScore + 1) / 2) * 100);
  const scoreLabel =
    pf.weatherScore >= 0.3
      ? '看涨 · 峰段释能'
      : pf.weatherScore <= -0.25
        ? '偏松 · 午间蓄能'
        : '平稳 · 滚动报量';

  const optimalChargeSet = new Set(pf.optimalChargeHours);
  const optimalDischargeSet = new Set(pf.optimalDischargeHours);

  return (
    <>
      {/* 顶部 [今日预测 | 昨日复盘] 一级切换 */}
      <div className="grid grid-cols-2 gap-1.5">
        {(
          [
            { id: 'today', label: '今日电价预测' },
            { id: 'yesterday', label: '昨日复盘与战绩' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setPricePeriodMode(item.id)}
            className={`h-7 rounded-xl text-[11px] font-semibold border transition-all ${
              pricePeriodMode === item.id
                ? isDaytime
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-sky-500 text-white border-sky-400 shadow-sm'
                : isDaytime
                  ? 'bg-white/60 text-slate-600 border-slate-200/80 hover:bg-white'
                  : 'bg-white/[0.05] text-slate-300 border-white/10 hover:bg-white/10'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {pricePeriodMode === 'today' ? (
        <>
          {/* 气象侧综合方向评分 + 昨日 MAPE 复盘 */}
          <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className={`text-[10px] font-medium ${mutedText}`}>气象侧综合价格方向评分</div>
                <div className="mt-0.5 flex items-center flex-wrap gap-1.5">
                  {pf.weatherScore >= 0 ? (
                    <TrendingUp className="w-4 h-4 text-rose-500 shrink-0" />
                  ) : (
                    <TrendingDown className="w-4 h-4 text-emerald-500 shrink-0" />
                  )}
                  <span
                    className={`text-lg font-bold vpp-tabular leading-none whitespace-nowrap ${
                      pf.weatherScore >= 0.25
                        ? 'text-rose-500'
                        : pf.weatherScore <= -0.2
                          ? 'text-emerald-500'
                          : 'text-sky-500'
                    }`}
                  >
                    {pf.weatherScore >= 0 ? '+' : ''}
                    {pf.weatherScore.toFixed(2)}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                      pf.weatherScore >= 0.25
                        ? isDaytime
                          ? 'bg-rose-500/15 text-rose-700'
                          : 'bg-rose-500/20 text-rose-300'
                        : pf.weatherScore <= -0.2
                          ? isDaytime
                            ? 'bg-emerald-500/15 text-emerald-700'
                            : 'bg-emerald-500/20 text-emerald-300'
                          : isDaytime
                            ? 'bg-sky-500/15 text-sky-700'
                            : 'bg-sky-500/20 text-sky-300'
                    }`}
                  >
                    {scoreLabel}
                  </span>
                </div>
              </div>

              <div
                className={`rounded-lg px-2 py-1 text-right shrink-0 border ${
                  isDaytime
                    ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-700'
                    : 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                }`}
              >
                <div className="text-[9px] font-medium">昨日 MAPE</div>
                <div className="text-xs font-bold vpp-tabular">
                  {pf.yesterdayMapePct.toFixed(1)}%
                </div>
              </div>
            </div>

            <div>
              <div
                className="relative h-2 rounded-full bg-slate-400/40 overflow-visible"
                style={{
                  backgroundImage:
                    'linear-gradient(90deg, rgba(52,211,153,0.75) 0%, rgba(203,213,225,0.65) 50%, rgba(251,113,133,0.85) 100%)',
                }}
              >
                <span className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-600/40" />
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white border-2 border-slate-900 shadow transition-all duration-500"
                  style={{ left: `${Math.min(96, Math.max(4, scorePct))}%` }}
                />
              </div>
              <div className={`mt-1 flex justify-between text-[9px] vpp-tabular ${mutedText}`}>
                <span>-1.0 偏低蓄能</span>
                <span>0.0 中性</span>
                <span>+1.0 偏涨释能</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1 pt-0.5">
              {pf.strategyTags.map((tag) => (
                <span
                  key={tag}
                  className={`inline-block px-2 py-0.5 rounded-md text-[10px] leading-snug ${
                    isDaytime
                      ? 'bg-slate-900/[0.05] text-slate-700'
                      : 'bg-white/[0.08] text-slate-200'
                  }`}
                >
                  {tag}
                </span>
              ))}
            </div>
          </section>

          {/* 园区110kV虚拟节点均价 vs 区域现货均价 */}
          <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold truncate">{pf.nodeName}</span>
              <span className={`text-[9px] ${mutedText}`}>元/MWh</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className={`rounded-lg py-1.5 px-1 ${isDaytime ? 'bg-slate-900/[0.04]' : 'bg-white/[0.05]'}`}>
                <div className={`text-[9px] ${mutedText}`}>园区节点均价</div>
                <div className="mt-0.5 text-xs font-bold vpp-tabular">
                  {priceNodeStats.avgNode.toFixed(1)}
                </div>
              </div>
              <div className={`rounded-lg py-1.5 px-1 ${isDaytime ? 'bg-slate-900/[0.04]' : 'bg-white/[0.05]'}`}>
                <div className={`text-[9px] ${mutedText}`}>区域现货均价</div>
                <div className="mt-0.5 text-xs font-bold vpp-tabular">
                  {priceNodeStats.avgProvince.toFixed(1)}
                </div>
              </div>
              <div
                className={`rounded-lg py-1.5 px-1 ${
                  priceNodeStats.avgSpread >= 0
                    ? isDaytime
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-rose-500/15 text-rose-300'
                    : isDaytime
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                <div className="text-[9px] opacity-80">均/现节点价差</div>
                <div className="mt-0.5 text-xs font-bold vpp-tabular">
                  {priceNodeStats.avgSpread >= 0 ? '+' : ''}
                  {priceNodeStats.avgSpread.toFixed(1)}
                  <span className="text-[9px] font-medium opacity-80 ml-0.5">
                    ({priceNodeStats.curNodeSpread >= 0 ? '+' : ''}
                    {priceNodeStats.curNodeSpread.toFixed(0)})
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <div
                className={`rounded-lg px-2 py-1 flex items-center justify-between ${
                  isDaytime ? 'bg-emerald-50/90 text-emerald-700' : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                <span>最优蓄能</span>
                <span className="font-bold vpp-tabular">{formatHourRanges(pf.optimalChargeHours)}</span>
              </div>
              <div
                className={`rounded-lg px-2 py-1 flex items-center justify-between ${
                  isDaytime ? 'bg-rose-50/90 text-rose-700' : 'bg-rose-500/15 text-rose-300'
                }`}
              >
                <span>最优放电</span>
                <span className="font-bold vpp-tabular">{formatHourRanges(pf.optimalDischargeHours)}</span>
              </div>
            </div>
          </section>

          {/* 图表 / 明细表 一键切换 */}
          <section className={`rounded-xl p-2.5 space-y-2 ${subCardCls}`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold truncate min-w-0">
                {priceViewMode === 'chart' ? '现货点预测与 P10~P90 区间' : '24h 日前/实时价差明细'}
              </h3>
              <div
                className={`flex items-center p-0.5 rounded-lg shrink-0 ${
                  isDaytime ? 'bg-slate-900/[0.06]' : 'bg-white/[0.08]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setPriceViewMode('chart')}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shrink-0 transition-all ${
                    priceViewMode === 'chart'
                      ? isDaytime
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'bg-sky-500 text-white'
                      : mutedText
                  }`}
                >
                  <BarChart3 className="w-3 h-3 shrink-0" />
                  <span>图表</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPriceViewMode('table')}
                  className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold whitespace-nowrap shrink-0 transition-all ${
                    priceViewMode === 'table'
                      ? isDaytime
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'bg-sky-500 text-white'
                      : mutedText
                  }`}
                >
                  <Table2 className="w-3 h-3 shrink-0" />
                  <span>明细表</span>
                </button>
              </div>
            </div>

            {priceViewMode === 'chart' ? (
              <>
                <EChartCanvas key="price-today" option={priceChartOption} height={172} />
                <div className={`pt-1 border-t ${borderSubtle} space-y-0.5 text-[10px] ${mutedText}`}>
                  <div className="truncate">相似负荷日：{pf.similarLoadDate}</div>
                  <div className="truncate">相似电价日：{pf.similarPriceDate}</div>
                </div>
              </>
            ) : (
              <div className="max-h-[245px] overflow-y-auto vpp-scrollbar rounded-lg border border-slate-500/15">
                <table className="w-full text-[10px] border-collapse">
                  <thead
                    className={`sticky top-0 z-10 ${
                      isDaytime ? 'bg-slate-100/95 text-slate-600' : 'bg-slate-900/95 text-slate-300'
                    }`}
                  >
                    <tr>
                      <th className="py-1.5 pl-2 text-left font-semibold">时间</th>
                      <th className="py-1.5 px-1 text-center font-semibold">方向</th>
                      <th className="py-1.5 px-1 text-right font-semibold">价差</th>
                      <th className="py-1.5 pr-2 text-right font-semibold">申报系数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-500/10 vpp-tabular">
                    {pf.hourly.map((pt) => {
                      const isNow = pt.hour === currentHourIdx;
                      const isChargeOpt = optimalChargeSet.has(pt.hour);
                      const isDischargeOpt = optimalDischargeSet.has(pt.hour);
                      const isRtHigher = pt.spreadDirection === 'rt_higher';
                      return (
                        <tr
                          key={pt.hour}
                          className={
                            isNow
                              ? isDaytime
                                ? 'bg-sky-500/15 font-semibold'
                                : 'bg-sky-500/25 font-semibold'
                              : ''
                          }
                        >
                          <td className="py-1 pl-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <span>{String(pt.hour).padStart(2, '0')}:00</span>
                              {isChargeOpt && (
                                <span
                                  className={`px-1 rounded text-[9px] font-bold ${
                                    isDaytime
                                      ? 'bg-emerald-500/20 text-emerald-700'
                                      : 'bg-emerald-500/25 text-emerald-300'
                                  }`}
                                >
                                  充
                                </span>
                              )}
                              {isDischargeOpt && (
                                <span
                                  className={`px-1 rounded text-[9px] font-bold ${
                                    isDaytime
                                      ? 'bg-rose-500/20 text-rose-700'
                                      : 'bg-rose-500/25 text-rose-300'
                                  }`}
                                >
                                  放
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1 px-1 text-center whitespace-nowrap">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                                isRtHigher
                                  ? isDaytime
                                    ? 'bg-rose-500/15 text-rose-700'
                                    : 'bg-rose-500/20 text-rose-300'
                                  : isDaytime
                                    ? 'bg-emerald-500/15 text-emerald-700'
                                    : 'bg-emerald-500/20 text-emerald-300'
                              }`}
                            >
                              {isRtHigher ? '实时高' : '日前高'}
                            </span>
                          </td>
                          <td
                            className={`py-1 px-1 text-right font-semibold whitespace-nowrap ${
                              pt.spreadValue >= 0 ? 'text-rose-500' : 'text-emerald-500'
                            }`}
                          >
                            {pt.spreadValue >= 0 ? '+' : ''}
                            {pt.spreadValue.toFixed(1)}
                          </td>
                          <td className="py-1 pr-2 text-right whitespace-nowrap">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded font-bold ${
                                pt.suggestedBidFactor > 1.05
                                  ? isDaytime
                                    ? 'bg-rose-500/15 text-rose-700'
                                    : 'bg-rose-500/25 text-rose-300'
                                  : pt.suggestedBidFactor < 0.95
                                    ? isDaytime
                                      ? 'bg-emerald-500/15 text-emerald-700'
                                      : 'bg-emerald-500/25 text-emerald-300'
                                    : isDaytime
                                      ? 'bg-slate-900/[0.06] text-slate-600'
                                      : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {pt.suggestedBidFactor.toFixed(2)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          {/* 昨日复盘战绩卡：昨日策略较固定购电多省 ¥X */}
          <section
            className={`rounded-xl p-3 border ${
              isDaytime
                ? 'bg-gradient-to-br from-emerald-50 via-teal-50/70 to-amber-50/60 border-emerald-300/80'
                : 'bg-gradient-to-br from-emerald-500/20 via-teal-500/10 to-amber-500/10 border-emerald-400/35'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className={`text-[10px] font-semibold ${isDaytime ? 'text-emerald-800' : 'text-emerald-200'}`}>
                  昨日策略较固定购电多省
                </div>
                <div className="mt-1 flex items-baseline gap-1">
                  <span className="text-xs font-bold text-emerald-500">¥</span>
                  <span className="text-2xl font-extrabold vpp-tabular text-emerald-500 leading-none">
                    {pf.yesterdayExtraSavingsYuan.toLocaleString('zh-CN', {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}
                  </span>
                </div>
              </div>
              <div
                className={`rounded-lg px-2 py-1 text-right border shrink-0 ${
                  isDaytime
                    ? 'bg-white/80 border-emerald-200 text-emerald-700'
                    : 'bg-slate-900/60 border-emerald-400/30 text-emerald-300'
                }`}
              >
                <div className="text-[9px]">昨日复盘 MAPE</div>
                <div className="text-xs font-bold vpp-tabular">{pf.yesterdayMapePct.toFixed(1)}%</div>
              </div>
            </div>
            <p className={`mt-1.5 text-[10px] leading-snug ${mutedText}`}>
              基于分时电价预测指导液冷储能低谷蓄能、峰段释能及日前报量优化实测核算。
            </p>
          </section>

          {/* 昨日预测电价 vs 昨日实际现货电价 ECharts */}
          <section className={`rounded-xl p-2.5 space-y-1.5 ${subCardCls}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold">昨日预测 vs 昨日实际现货</h3>
              <span className={`text-[9px] ${mutedText}`}>元/MWh</span>
            </div>
            <EChartCanvas key="price-yesterday" option={yesterdayPriceChartOption} height={192} />
          </section>

          {/* 昨日 24h 逐时误差复盘表 */}
          <section className={`rounded-xl p-2.5 space-y-1.5 ${subCardCls}`}>
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span>昨日 24h 出清复盘明细</span>
              <span className={`text-[9px] font-normal ${mutedText}`}>预测 / 实际 / 误差</span>
            </div>
            <div className="max-h-[190px] overflow-y-auto vpp-scrollbar rounded-lg border border-slate-500/15">
              <table className="w-full text-[10px] border-collapse">
                <thead
                  className={`sticky top-0 z-10 ${
                    isDaytime ? 'bg-slate-100/95 text-slate-600' : 'bg-slate-900/95 text-slate-300'
                  }`}
                >
                  <tr>
                    <th className="py-1 pl-2 text-left font-semibold">时段</th>
                    <th className="py-1 px-1 text-right font-semibold">预测</th>
                    <th className="py-1 px-1 text-right font-semibold">实际</th>
                    <th className="py-1 pr-2 text-right font-semibold">误差%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/10 vpp-tabular">
                  {pf.yesterdayHourly.map((pt) => (
                    <tr key={pt.hour}>
                      <td className="py-1 pl-2">{String(pt.hour).padStart(2, '0')}:00</td>
                      <td className="py-1 px-1 text-right">{pt.predictedPrice.toFixed(0)}</td>
                      <td className="py-1 px-1 text-right font-semibold text-orange-500">
                        {pt.actualPrice.toFixed(0)}
                      </td>
                      <td
                        className={`py-1 pr-2 text-right font-semibold ${
                          pt.apePct <= 4 ? 'text-emerald-500' : pt.apePct <= 7 ? 'text-sky-500' : 'text-amber-500'
                        }`}
                      >
                        {pt.apePct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

export function LeftMonitorPanel() {
  const cleanMode = useParkStore((s) => s.cleanMode);
  const leftPanelOpen = useParkStore((s) => s.leftPanelOpen);
  const toggleLeftPanel = useParkStore((s) => s.toggleLeftPanel);
  const activeLeftTab = useParkStore((s) => s.activeLeftTab);
  const setActiveLeftTab = useParkStore((s) => s.setActiveLeftTab);
  const telemetry = useParkStore((s) => s.telemetry);

  const isDaytime = telemetry.solar.isDaytime;
  const currentTab: DisplayTab =
    activeLeftTab === 'ranking' || activeLeftTab === 'pv_forecast' || activeLeftTab === 'price'
      ? activeLeftTab
      : 'overview';

  const currentHourIdx = ((Math.floor(telemetry.simulatedHour) % 24) + 24) % 24;

  if (cleanMode) {
    return null;
  }

  const glassCls = isDaytime
    ? 'bg-white/75 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_12px_36px_rgba(15,23,42,0.12)]'
    : 'bg-slate-900/75 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_16px_42px_rgba(2,6,23,0.62)]';

  const borderSubtle = isDaytime ? 'border-slate-900/10' : 'border-white/10';
  const mutedText = isDaytime ? 'text-slate-500' : 'text-slate-400';

  // 首屏极简 B 模式：左侧收起时仅在屏幕左中部边缘留一颗精致展开胶囊按钮
  if (!leftPanelOpen) {
    return (
      <div className="fixed left-3 top-1/2 -translate-y-1/2 z-20 pointer-events-auto select-none">
        <button
          type="button"
          onClick={() => toggleLeftPanel(true)}
          className={`group flex items-center gap-2 pl-2.5 pr-2 py-2.5 rounded-2xl transition-all duration-300 hover:translate-x-0.5 active:scale-[0.98] ${glassCls}`}
          title="展开左侧微网溯源、光伏预测与电价预测面板"
        >
          <div className="flex flex-col items-start gap-1.5 text-left">
            <div className="flex items-center gap-1 text-[10px] font-medium">
              <Sun className="w-3 h-3 text-amber-500 shrink-0" />
              <span className={mutedText}>发电</span>
              <span className="font-bold vpp-tabular text-amber-500">
                {telemetry.totalPvKw.toFixed(0)}
              </span>
              <span className={`text-[9px] ${mutedText}`}>kW</span>
            </div>
            <div className="flex items-center gap-1 text-[10px] font-medium">
              <Zap className="w-3 h-3 text-sky-500 shrink-0" />
              <span className={mutedText}>负荷</span>
              <span className="font-bold vpp-tabular text-sky-500">
                {telemetry.totalLoadKw.toFixed(0)}
              </span>
              <span className={`text-[9px] ${mutedText}`}>kW</span>
            </div>
          </div>
          <div
            className={`w-5 h-8 rounded-lg flex items-center justify-center transition-colors ${
              isDaytime
                ? 'bg-slate-900/[0.06] group-hover:bg-slate-900/15 text-slate-600'
                : 'bg-white/[0.08] group-hover:bg-white/15 text-slate-300'
            }`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </div>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="园区监测与预测分析面板"
      className={`fixed left-3 top-[66px] bottom-[68px] z-20 w-[316px] max-w-[calc(100vw-24px)] rounded-2xl overflow-hidden flex flex-col pointer-events-auto transition-all duration-500 select-none ${glassCls}`}
    >
      {/* 顶栏 + 收起按钮 */}
      <div className={`px-3 py-2.5 flex items-center justify-between border-b ${borderSubtle}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <h2 className="text-[13px] font-semibold tracking-tight truncate">
            园区监测与预测中心
          </h2>
        </div>
        <button
          type="button"
          onClick={() => toggleLeftPanel(false)}
          className={`flex items-center gap-0.5 h-6 px-2 rounded-full text-[11px] font-medium transition-colors ${
            isDaytime
              ? 'text-slate-500 hover:bg-slate-900/[0.06] hover:text-slate-800'
              : 'text-slate-400 hover:bg-white/10 hover:text-white'
          }`}
          title="收起左侧面板"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>收起</span>
        </button>
      </div>

      {/* 单行 < > 翻页 Tab 条 */}
      <div className={`px-2.5 py-2 border-b ${borderSubtle}`}>
        <ScrollableTabBar
          tabs={LEFT_TABS}
          activeId={currentTab}
          onChange={(id) => setActiveLeftTab(id as LeftPanelTab)}
          isDaytime={isDaytime}
        />
      </div>

      {/* 滚动内容区：仅条件挂载当前激活 Tab，切走自动销毁 ECharts 实例 */}
      <div className="flex-1 overflow-y-auto vpp-scrollbar px-3 py-2.5 space-y-2.5">
        {currentTab === 'overview' && (
          <OverviewTabContent
            telemetry={telemetry}
            isDaytime={isDaytime}
            currentHourIdx={currentHourIdx}
          />
        )}
        {currentTab === 'ranking' && (
          <RankingTabContent telemetry={telemetry} isDaytime={isDaytime} />
        )}
        {currentTab === 'pv_forecast' && (
          <PvForecastTabContent
            telemetry={telemetry}
            isDaytime={isDaytime}
            currentHourIdx={currentHourIdx}
          />
        )}
        {currentTab === 'price' && (
          <PriceForecastTabContent
            telemetry={telemetry}
            isDaytime={isDaytime}
            currentHourIdx={currentHourIdx}
          />
        )}
      </div>
    </aside>
  );
}

export default LeftMonitorPanel;
