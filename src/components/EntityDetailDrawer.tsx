import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Activity,
  ArrowLeft,
  BatteryCharging,
  Building2,
  Car,
  CheckCircle2,
  Clock,
  Cpu,
  Factory,
  FlaskConical,
  Gauge,
  Leaf,
  PlugZap,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Sun,
  Thermometer,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useParkStore } from '../store/useParkStore';
import type {
  AssetHighlightTarget,
  BuildingTelemetry,
  ChargingControlMode,
  ChargingPileStatus,
  ChargingStationTelemetry,
  EnergySourceMixKwh,
  PowerSourceMix,
  StorageMode,
  StorageStationTelemetry,
} from '../types/vpp';
import { ScrollableTabBar, type ScrollableTabItem } from './ScrollableTabBar';

interface DrawerEChartProps {
  option: echarts.EChartsOption;
  height: number;
  className?: string;
}

function DrawerEChart({ option, height, className }: DrawerEChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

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
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
      }
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current || chartRef.current.isDisposed()) return;
    chartRef.current.setOption(option, { notMerge: false, lazyUpdate: true });
  }, [option]);

  return (
    <div
      ref={containerRef}
      style={{ height: `${height}px` }}
      className={className ?? 'w-full'}
    />
  );
}

function fmt(n: number, digits: number = 1): string {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtKwh(val: number): string {
  if (Math.abs(val) >= 10000) return `${(val / 1000).toFixed(2)} MWh`;
  return `${val.toFixed(0)} kWh`;
}

const BUILDING_CATEGORY_LABEL: Record<BuildingTelemetry['category'], string> = {
  office: '办公研发',
  service: '配套运维',
  lab: '科创实验',
  factory: '智能制造厂房',
};

const STORAGE_MODE_STYLE: Record<
  StorageMode,
  { badge: string; dot: string; accent: string; barBg: string; shortLabel: string }
> = {
  valley_charge: {
    badge: 'bg-sky-500/20 text-sky-500 border-sky-500/35',
    dot: 'bg-sky-500',
    accent: '#0ea5e9',
    barBg: 'bg-sky-500',
    shortLabel: '低谷充',
  },
  pv_surplus_charge: {
    badge: 'bg-amber-500/20 text-amber-500 border-amber-500/35',
    dot: 'bg-amber-500',
    accent: '#f59e0b',
    barBg: 'bg-amber-400',
    shortLabel: '余光充',
  },
  peak_discharge: {
    badge: 'bg-emerald-500/20 text-emerald-500 border-emerald-500/35',
    dot: 'bg-emerald-500',
    accent: '#10b981',
    barBg: 'bg-emerald-500',
    shortLabel: '高峰放',
  },
  vpp_dr_discharge: {
    badge: 'bg-orange-500/20 text-orange-500 border-orange-500/40',
    dot: 'bg-orange-500',
    accent: '#f97316',
    barBg: 'bg-orange-500',
    shortLabel: 'DR放',
  },
  standby: {
    badge: 'bg-slate-500/15 text-slate-400 border-slate-500/25',
    dot: 'bg-slate-400',
    accent: '#94a3b8',
    barBg: 'bg-slate-400/50',
    shortLabel: '待机',
  },
};

const PILE_STATUS_META: Record<
  ChargingPileStatus,
  { label: string; dot: string; badgeDay: string; badgeNight: string }
> = {
  charging: {
    label: '充电中',
    dot: 'bg-emerald-500 animate-pulse',
    badgeDay: 'bg-emerald-500/15 text-emerald-700 border-emerald-300/70',
    badgeNight: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35',
  },
  idle: {
    label: '空闲',
    dot: 'bg-sky-400',
    badgeDay: 'bg-slate-100 text-slate-600 border-slate-200',
    badgeNight: 'bg-slate-800/80 text-slate-400 border-white/10',
  },
  occupied_idle: {
    label: '占用未充',
    dot: 'bg-violet-500',
    badgeDay: 'bg-violet-500/15 text-violet-700 border-violet-300/70',
    badgeNight: 'bg-violet-500/20 text-violet-300 border-violet-400/35',
  },
  reserved: {
    label: '预约锁定',
    dot: 'bg-cyan-500',
    badgeDay: 'bg-cyan-500/15 text-cyan-700 border-cyan-300/70',
    badgeNight: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/35',
  },
  vpp_throttled: {
    label: 'VPP降载',
    dot: 'bg-amber-500 animate-pulse',
    badgeDay: 'bg-amber-500/15 text-amber-700 border-amber-300/80',
    badgeNight: 'bg-amber-500/20 text-amber-300 border-amber-400/35',
  },
};

/** 通用三源用电溯源组件（建筑与光储充站复用） */
function PowerSourceMixBlock({
  title,
  sourceMix,
  todaySourceKwh,
  carbonOffsetPct,
  isDay,
}: {
  title: string;
  sourceMix: PowerSourceMix;
  todaySourceKwh?: EnergySourceMixKwh;
  carbonOffsetPct?: number;
  isDay: boolean;
}) {
  const pvPct = sourceMix.pvRatio * 100;
  const storagePct = sourceMix.storageRatio * 100;
  const gridPct = sourceMix.gridRatio * 100;
  const storageTotalKw = sourceMix.storageGreenKw + sourceMix.storageGridKw;

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold flex items-center gap-1.5">
          <Zap className="w-3.5 h-3.5 text-amber-500" />
          {title}
        </span>
        <span
          className={`text-[10px] px-1.5 py-0.5 rounded-md font-semibold vpp-tabular ${
            isDay ? 'bg-emerald-500/15 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {carbonOffsetPct !== undefined
            ? `绿电碳抵消 ${carbonOffsetPct.toFixed(1)}%`
            : `绿电占比 ${(sourceMix.greenRatio * 100).toFixed(1)}%`}
        </span>
      </div>

      <div className={`h-2.5 rounded-full overflow-hidden flex ${isDay ? 'bg-slate-200/90' : 'bg-slate-800'}`}>
        <div
          className="bg-amber-400 transition-all duration-300"
          style={{ width: `${pvPct}%`, backgroundImage: 'linear-gradient(to right, #fbbf24, #eab308)' }}
          title={`光伏直供 ${pvPct.toFixed(1)}%`}
        />
        <div
          className="bg-emerald-500 transition-all duration-300"
          style={{ width: `${storagePct}%`, backgroundImage: 'linear-gradient(to right, #34d399, #14b8a6)' }}
          title={`液冷储能 ${storagePct.toFixed(1)}%`}
        />
        <div
          className="bg-sky-500 transition-all duration-300"
          style={{ width: `${gridPct}%`, backgroundImage: 'linear-gradient(to right, #0ea5e9, #3b82f6)' }}
          title={`市电补供 ${gridPct.toFixed(1)}%`}
        />
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
          <div className="flex items-center gap-1 text-[9px] font-medium text-amber-500">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            光伏直供
          </div>
          <div className="mt-0.5 text-xs font-bold vpp-tabular">
            {fmt(sourceMix.pvDirectKw, 1)}{' '}
            <span className={`text-[9px] font-normal ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>{pvPct.toFixed(0)}%</div>
        </div>

        <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
          <div className="flex items-center gap-1 text-[9px] font-medium text-emerald-500">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            液冷储能
          </div>
          <div className="mt-0.5 text-xs font-bold vpp-tabular">
            {fmt(storageTotalKw, 1)}{' '}
            <span className={`text-[9px] font-normal ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>
            {storagePct.toFixed(0)}% (绿{fmt(sourceMix.storageGreenKw, 0)})
          </div>
        </div>

        <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
          <div className="flex items-center gap-1 text-[9px] font-medium text-sky-500">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
            市电补供
          </div>
          <div className="mt-0.5 text-xs font-bold vpp-tabular">
            {fmt(sourceMix.gridImportKw, 1)}{' '}
            <span className={`text-[9px] font-normal ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>{gridPct.toFixed(0)}%</div>
        </div>
      </div>

      {todaySourceKwh && (
        <div
          className={`flex items-center justify-between text-[10px] pt-1 border-t vpp-tabular ${
            isDay ? 'border-slate-200/70 text-slate-600' : 'border-white/10 text-slate-300'
          }`}
        >
          <span className={mutedText}>今日累计(kWh)</span>
          <div className="flex items-center gap-2 font-medium">
            <span className="text-amber-500">光 {fmt(todaySourceKwh.pvDirectKwh, 0)}</span>
            <span className="text-emerald-500">
              储 {fmt(todaySourceKwh.storageGreenKwh + todaySourceKwh.storageGridKwh, 0)}
            </span>
            <span className="text-sky-500">网 {fmt(todaySourceKwh.gridImportKwh, 0)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 形态 ①：单栋建筑 1#~8#（楼宇总览 / 光伏预测 / 组件与逆变器）
 * ============================================================================ */

function BuildingOverviewTab({
  building,
  simulatedHour,
  isDay,
}: {
  building: BuildingTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const setBuildingFlexCurtail = useParkStore((s) => s.setBuildingFlexCurtail);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

  const isFactory = building.category === 'factory';
  const flexTitle = isFactory ? '产线错峰限载 · 压降 15%' : '空调升温 +2℃ · 压降 25% HVAC';

  const pvCapRatioPct =
    building.pvCapacityKwp > 0
      ? Math.min(100, (building.pvPowerKw / building.pvCapacityKwp) * 100)
      : 0;

  const breakdownTotal = Math.max(
    0.1,
    building.loadBreakdown.hvacKw +
      building.loadBreakdown.productionKw +
      building.loadBreakdown.lightingKw
  );

  const curveOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';
    const currentIdx = Math.min(23, Math.max(0, Math.floor(simulatedHour)));

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 10, bottom: 20, left: 34 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.25)',
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisLabelColor, fontSize: 10 },
        data: ['屋顶光伏', '建筑负荷'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: building.hourlyCurve.map((p) => `${String(p.hour).padStart(2, '0')}时`),
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: axisLabelColor, fontSize: 9, interval: 3 },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        name: 'kW',
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 16, 0, 0] },
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '屋顶光伏',
          type: 'line',
          smooth: true,
          symbol: 'none',
          itemStyle: { color: '#f59e0b' },
          lineStyle: { width: 2, color: '#f59e0b' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(245, 158, 11, 0.28)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0.02)' },
            ]),
          },
          data: building.hourlyCurve.map((p) => p.pvKw),
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: '#10b981', width: 1.2, type: 'dashed' },
            label: { show: false },
            data: [{ xAxis: currentIdx }],
          },
        },
        {
          name: '建筑负荷',
          type: 'line',
          smooth: true,
          symbol: 'none',
          itemStyle: { color: '#3b82f6' },
          lineStyle: { width: 2, color: '#3b82f6' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(59, 130, 246, 0.20)' },
              { offset: 1, color: 'rgba(59, 130, 246, 0.02)' },
            ]),
          },
          data: building.hourlyCurve.map((p) => p.loadKw),
        },
      ],
    };
  }, [building.hourlyCurve, isDay, simulatedHour]);

  return (
    <div className="space-y-2.5">
      {/* 单栋柔性负荷遥控开关卡 */}
      <div
        className={`rounded-xl p-2.5 border transition-colors ${
          building.isFlexCurtailed
            ? isDay
              ? 'bg-orange-50/90 border-orange-300/80'
              : 'bg-orange-500/15 border-orange-400/40'
            : cardClass
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              <span className="text-[11px] font-bold">单栋柔性负荷调控</span>
              {building.isFlexCurtailed && (
                <span className="px-1.5 py-0.5 rounded bg-orange-500 text-white text-[9px] font-bold leading-none">
                  📉 控荷中
                </span>
              )}
            </div>
            <p className={`text-[10px] mt-0.5 ${secondaryText}`}>{flexTitle}</p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={building.isFlexCurtailed}
            onClick={() => setBuildingFlexCurtail(building.id, !building.isFlexCurtailed)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              building.isFlexCurtailed
                ? 'bg-orange-500 shadow-[0_0_10px_rgba(249,115,22,0.45)]'
                : isDay
                  ? 'bg-slate-300'
                  : 'bg-slate-700'
            }`}
            title={building.isFlexCurtailed ? '点击关闭柔性控荷，恢复常规用电' : `点击启用${flexTitle}`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                building.isFlexCurtailed ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {building.isFlexCurtailed && (
          <div className="mt-1.5 pt-1.5 border-t border-orange-500/20 flex items-center justify-between text-[10px] vpp-tabular text-orange-500 font-semibold">
            <span>柔性控荷已生效</span>
            <span>当前压降 -{fmt(building.curtailedKw, 1)} kW</span>
          </div>
        )}
      </div>

      {/* 4 宫格 KPI */}
      <div className="grid grid-cols-2 gap-2">
        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>实时用电负荷</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular text-sky-500">
              {fmt(building.loadKw, 1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
            今日用电 {fmt(building.todayLoadKwh, 0)} kWh
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className="flex items-center justify-between">
            <span className={`text-[10px] ${mutedText}`}>屋顶光伏出力</span>
            <span className="text-[9px] font-semibold vpp-tabular text-amber-500">
              {pvCapRatioPct.toFixed(0)}%
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular text-amber-500">
              {fmt(building.pvPowerKw, 1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
            装机 {building.pvCapacityKwp} kWp · 日发 {fmt(building.todayPvKwh, 0)} kWh
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>光伏自发自用率</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular text-emerald-500">
              {fmt(building.selfConsumptionPct, 1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>%</span>
          </div>
          <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
            等效满发 {fmt(building.equivalentFullHours, 2)} h
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] flex items-center gap-1 ${mutedText}`}>
            <Leaf className="w-3 h-3 text-emerald-500" />
            实时碳排 / 日减碳
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-base font-bold vpp-tabular">
              {fmt(building.carbonRateKgPerHour, 1)}
            </span>
            <span className={`text-[9px] ${mutedText}`}>kg/h</span>
          </div>
          <div className="text-[9px] mt-0.5 vpp-tabular text-emerald-500 font-medium">
            今日减碳 -{fmt(building.todayGreenReductionTon, 2)} tCO₂
          </div>
        </div>
      </div>

      {/* 本栋用电来源实时溯源 */}
      <PowerSourceMixBlock
        title="本栋用电来源实时溯源"
        sourceMix={building.sourceMix}
        todaySourceKwh={building.todaySourceKwh}
        carbonOffsetPct={building.carbonOffsetPct}
        isDay={isDay}
      />

      {/* 本栋 24h 光伏 vs 负荷 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            本栋 24h 光伏发电 vs 用电负荷
          </span>
          <span className={`text-[9px] ${mutedText}`}>虚线为当前时刻</span>
        </div>
        <DrawerEChart key={`bldg-ov-${building.id}`} option={curveOption} height={140} />
      </div>

      {/* 分项用电负荷拆解 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">分项用电负荷拆解</span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>
            VPP 上调 {fmt(building.upRegCapacityKw, 0)} / 下调 {fmt(building.downRegCapacityKw, 0)} kW
          </span>
        </div>
        {[
          { label: '暖通空调 HVAC', value: building.loadBreakdown.hvacKw, color: 'bg-cyan-500' },
          { label: '生产与工艺动力', value: building.loadBreakdown.productionKw, color: 'bg-indigo-500' },
          { label: '照明与办公插座', value: building.loadBreakdown.lightingKw, color: 'bg-amber-400' },
        ].map((item) => {
          const pct = Math.min(100, (item.value / breakdownTotal) * 100);
          return (
            <div key={item.label} className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className={secondaryText}>{item.label}</span>
                <span className="font-semibold vpp-tabular">
                  {fmt(item.value, 1)} kW ({pct.toFixed(0)}%)
                </span>
              </div>
              <div className={`h-1.5 rounded-full overflow-hidden ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
                <div
                  className={`h-full rounded-full transition-all duration-300 ${item.color}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BuildingPvForecastTab({
  building,
  simulatedHour,
  isDay,
}: {
  building: BuildingTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const [mode, setMode] = useState<'today' | 'yesterday'>('today');
  const fc = building.pvForecast;
  const currentIdx = Math.min(23, Math.max(0, Math.floor(simulatedHour)));

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const todayOption = useMemo<echarts.EChartsOption>(() => {
    const h = fc.hourly;
    const hours = h.map((p) => `${String(p.hour).padStart(2, '0')}h`);
    const p10 = h.map((p) => Number(p.p10Kw.toFixed(1)));
    const band = h.map((p) => Math.max(0, Number((p.p90Kw - p.p10Kw).toFixed(1))));
    const da = h.map((p) => Number(p.dayAheadP50Kw.toFixed(1)));
    const ultra = h.map((p) => Number(p.ultraShortKw.toFixed(1)));
    const act = h.map((p) => (p.actualKw === null ? null : Number(p.actualKw.toFixed(1))));

    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.96)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 280,
      animationDurationUpdate: 180,
      grid: { top: 28, right: 8, bottom: 20, left: 34 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.22)',
        textStyle: { color: tooltipText, fontSize: 10.5 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const pt = h[first?.dataIndex ?? 0];
          if (!pt) return '';
          return [
            `<div style="font-weight:700;margin-bottom:3px">${building.code} ${String(pt.hour).padStart(2, '0')}:00 · 辐射 ${Math.round(pt.irradianceWPerM2)} W/m²</div>`,
            `<div>超短期：<b style="color:#f97316">${pt.ultraShortKw.toFixed(1)} kW</b> · 日前P50：<b>${pt.dayAheadP50Kw.toFixed(1)} kW</b></div>`,
            `<div>P10~P90：${pt.p10Kw.toFixed(0)} ~ ${pt.p90Kw.toFixed(0)} kW</div>`,
            pt.actualKw !== null
              ? `<div>实测：<b style="color:#10b981">${pt.actualKw.toFixed(1)} kW</b> · PR ${pt.prPct.toFixed(1)}%</div>`
              : `<div>预计 PR：${pt.prPct.toFixed(1)}%</div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 8,
        itemHeight: 5,
        textStyle: { color: axisLabelColor, fontSize: 9.5 },
        data: ['日前P50', '超短期', '实测'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: hours,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: 'P10底',
          type: 'line',
          stack: 'b-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { opacity: 0 },
          silent: true,
          data: p10,
        },
        {
          name: 'P10-P90',
          type: 'line',
          stack: 'b-band',
          smooth: true,
          showSymbol: false,
          lineStyle: { opacity: 0 },
          areaStyle: { color: isDay ? 'rgba(245, 158, 11, 0.22)' : 'rgba(251, 191, 36, 0.16)' },
          silent: true,
          data: band,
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
          data: act,
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: '#0ea5e9', width: 1.2, type: 'dashed' },
            label: { show: false },
            data: [{ xAxis: currentIdx }],
          },
        },
      ],
    };
  }, [fc.hourly, building.code, isDay, currentIdx]);

  const prOption = useMemo<echarts.EChartsOption>(() => {
    const daylight = fc.hourly.filter((p) => p.hour >= 6 && p.hour <= 19);
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.20)' : 'rgba(148, 163, 184, 0.12)';

    return {
      animationDuration: 260,
      animationDurationUpdate: 180,
      grid: { top: 14, right: 8, bottom: 18, left: 32 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDay ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
        textStyle: { color: isDay ? '#0f172a' : '#f1f5f9', fontSize: 10 },
        valueFormatter: (v) => `${v}%`,
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: daylight.map((p) => `${String(p.hour).padStart(2, '0')}h`),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 8.5, interval: 2 },
      },
      yAxis: {
        type: 'value',
        min: 60,
        max: 95,
        splitNumber: 2,
        axisLabel: { color: axisLabelColor, fontSize: 8.5, formatter: '{value}%' },
        splitLine: { lineStyle: { color: splitLineColor } },
      },
      series: [
        {
          name: '本栋PR',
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
          data: daylight.map((p) => Number(p.prPct.toFixed(1))),
        },
      ],
    };
  }, [fc.hourly, isDay]);

  const yesterdayOption = useMemo<echarts.EChartsOption>(() => {
    const h = fc.hourly;
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.14)';

    return {
      animationDuration: 280,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 8, bottom: 20, left: 34 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDay ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
        textStyle: { color: isDay ? '#0f172a' : '#f1f5f9', fontSize: 10.5 },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisLabelColor, fontSize: 10 },
        data: ['昨日预测', '昨日实际'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: h.map((p) => `${String(p.hour).padStart(2, '0')}h`),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 9, interval: 5 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '昨日预测',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 1.8, type: 'dashed', color: '#6366f1' },
          itemStyle: { color: '#6366f1' },
          data: h.map((p) => Number(p.yesterdayPredictedKw.toFixed(1))),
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
              { offset: 0, color: 'rgba(245, 158, 11, 0.28)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0.02)' },
            ]),
          },
          data: h.map((p) => Number(p.yesterdayActualKw.toFixed(1))),
        },
      ],
    };
  }, [fc.hourly, isDay]);

  return (
    <div className="space-y-2.5">
      {/* 本栋光伏预测 KPI 四宫格 */}
      <div className="grid grid-cols-2 gap-1.5">
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>今日预计发电</div>
          <div className="text-sm font-bold vpp-tabular text-amber-500 mt-0.5">
            {fmtKwh(fc.todayPredictedKwh)}
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>
            已发 {fmtKwh(fc.todayActualSoFarKwh)}
          </div>
        </div>
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>昨日实际 / MAPE</div>
          <div className="text-sm font-bold vpp-tabular text-emerald-500 mt-0.5">
            {fmtKwh(fc.yesterdayActualKwh)}
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>
            误差 MAPE {fc.yesterdayMapePct.toFixed(1)}%
          </div>
        </div>
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>本月 / 本年预计</div>
          <div className="text-xs font-bold vpp-tabular text-sky-500 mt-0.5">
            {fmtKwh(fc.monthPredictedKwh)}
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>
            年 {fmtKwh(fc.yearPredictedKwh)}
          </div>
        </div>
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>本栋平均能效 PR</div>
          <div className="text-sm font-bold vpp-tabular text-emerald-500 mt-0.5">
            {fc.avgPrPct.toFixed(1)}%
          </div>
          <div className={`text-[9px] vpp-tabular ${mutedText}`}>
            装机 {building.pvCapacityKwp} kWp
          </div>
        </div>
      </div>

      {/* [今日预测 | 昨日复盘] 切换 + 图表 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className={`inline-flex p-0.5 rounded-lg ${isDay ? 'bg-slate-900/[0.06]' : 'bg-white/[0.08]'}`}>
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
                    ? isDay
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-sky-500 text-white'
                    : mutedText
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="text-[10px] font-bold vpp-tabular text-emerald-500">
            MAPE {fc.yesterdayMapePct.toFixed(1)}%
          </span>
        </div>

        {mode === 'today' ? (
          <>
            <DrawerEChart key={`bldg-pv-today-${building.id}`} option={todayOption} height={154} />
            <div className="pt-1 border-t border-slate-500/15">
              <div className={`text-[10px] flex items-center justify-between mb-0.5 ${mutedText}`}>
                <span>本栋逐时 PR 效率趋势 (%)</span>
                <span className="font-semibold text-emerald-500 vpp-tabular">
                  均值 {fc.avgPrPct.toFixed(1)}%
                </span>
              </div>
              <DrawerEChart key={`bldg-pv-pr-${building.id}`} option={prOption} height={96} />
            </div>
          </>
        ) : (
          <DrawerEChart key={`bldg-pv-yest-${building.id}`} option={yesterdayOption} height={164} />
        )}
      </div>

      {/* 本栋峰平谷分时收益拆解 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">本栋峰 / 平 / 谷分时光伏收益</span>
          <span className="text-xs font-extrabold vpp-tabular text-amber-500">
            ¥{fmt(fc.touRevenue.totalYuan, 1)}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className={`rounded-lg p-1.5 ${subtleClass}`}>
            <div className="text-[9px] text-rose-500 font-semibold">高峰时段</div>
            <div className="text-xs font-bold vpp-tabular mt-0.5">
              ¥{fmt(fc.touRevenue.peakYuan, 1)}
            </div>
            <div className={`text-[9px] vpp-tabular ${mutedText}`}>
              {fmt(fc.touRevenue.peakKwh, 0)} kWh
            </div>
          </div>
          <div className={`rounded-lg p-1.5 ${subtleClass}`}>
            <div className="text-[9px] text-sky-500 font-semibold">平段时段</div>
            <div className="text-xs font-bold vpp-tabular mt-0.5">
              ¥{fmt(fc.touRevenue.flatYuan, 1)}
            </div>
            <div className={`text-[9px] vpp-tabular ${mutedText}`}>
              {fmt(fc.touRevenue.flatKwh, 0)} kWh
            </div>
          </div>
          <div className={`rounded-lg p-1.5 ${subtleClass}`}>
            <div className="text-[9px] text-emerald-500 font-semibold">低谷时段</div>
            <div className="text-xs font-bold vpp-tabular mt-0.5">
              ¥{fmt(fc.touRevenue.valleyYuan, 1)}
            </div>
            <div className={`text-[9px] vpp-tabular ${mutedText}`}>
              {fmt(fc.touRevenue.valleyKwh, 0)} kWh
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BuildingAssetsTab({
  building,
  isDay,
}: {
  building: BuildingTelemetry;
  isDay: boolean;
}) {
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);
  const setHighlightedAsset = useParkStore((s) => s.setHighlightedAsset);
  const activeAlarms = useParkStore((s) => s.activeAlarms);
  const isolateAlarm = useParkStore((s) => s.isolateAlarm);
  const resolveAlarm = useParkStore((s) => s.resolveAlarm);

  const [lockedTarget, setLockedTarget] = useState<AssetHighlightTarget>(null);

  useEffect(() => {
    setLockedTarget(null);
  }, [building.id]);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const isTargetMatch = (
    target: AssetHighlightTarget,
    kind: 'pv_array' | 'inverter',
    index: number
  ) =>
    target !== null &&
    'buildingId' in target &&
    target.buildingId === building.id &&
    target.kind === kind &&
    target.index === index;

  const handleHoverEnter = (kind: 'pv_array' | 'inverter', index: number) => {
    setHighlightedAsset({ buildingId: building.id, kind, index });
  };

  const handleHoverLeave = () => {
    setHighlightedAsset(lockedTarget);
  };

  const handleClickRow = (kind: 'pv_array' | 'inverter', index: number) => {
    if (isTargetMatch(lockedTarget, kind, index)) {
      setLockedTarget(null);
      setHighlightedAsset(null);
    } else {
      const next: AssetHighlightTarget = { buildingId: building.id, kind, index };
      setLockedTarget(next);
      setHighlightedAsset(next);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* 3D 指哪亮哪提示条 */}
      <div
        className={`rounded-xl px-2.5 py-1.5 text-[10px] flex items-center justify-between gap-2 border ${
          isDay
            ? 'bg-amber-50/85 border-amber-200/80 text-amber-800'
            : 'bg-amber-500/15 border-amber-400/25 text-amber-200'
        }`}
      >
        <span>悬停或点击下方组件区/逆变器，3D 屋顶实时指哪亮哪</span>
        {lockedTarget && (
          <button
            type="button"
            onClick={() => {
              setLockedTarget(null);
              setHighlightedAsset(null);
            }}
            className="underline font-semibold shrink-0"
          >
            解锁
          </button>
        )}
      </div>

      {/* 光伏组件区列表 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            屋顶光伏组件区 ({building.pvArrays.length} 块)
          </span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>
            合计 {building.pvCapacityKwp} kWp
          </span>
        </div>

        <div className="space-y-1.5">
          {building.pvArrays.map((arr) => {
            const active = isTargetMatch(highlightedAsset, 'pv_array', arr.index);
            const locked = isTargetMatch(lockedTarget, 'pv_array', arr.index);
            const statusCls =
              arr.status === 'fault'
                ? 'bg-rose-500/20 text-rose-500'
                : arr.status === 'derated'
                  ? 'bg-amber-500/20 text-amber-500'
                  : isDay
                    ? 'bg-emerald-500/15 text-emerald-700'
                    : 'bg-emerald-500/20 text-emerald-300';
            const statusLabel =
              arr.status === 'fault' ? '异常' : arr.status === 'derated' ? '限发' : '正常';

            return (
              <div
                key={arr.id}
                role="button"
                tabIndex={0}
                onMouseEnter={() => handleHoverEnter('pv_array', arr.index)}
                onMouseLeave={handleHoverLeave}
                onClick={() => handleClickRow('pv_array', arr.index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleClickRow('pv_array', arr.index);
                  }
                }}
                className={`rounded-lg p-2 border cursor-pointer transition-all ${
                  active
                    ? isDay
                      ? 'bg-amber-50 border-amber-400 shadow-sm'
                      : 'bg-amber-500/20 border-amber-400/70'
                    : `${subtleClass} hover:border-amber-400/60`
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-bold truncate">{arr.name}</span>
                    {locked && (
                      <span className="text-[8px] px-1 py-0.5 rounded bg-amber-500 text-white font-bold leading-none">
                        锁定
                      </span>
                    )}
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold leading-none ${statusCls}`}>
                    {statusLabel}
                  </span>
                </div>
                <div className="mt-1 grid grid-cols-3 gap-1 text-[9px] vpp-tabular">
                  <span className={mutedText}>
                    {arr.capacityKwp}kWp · {arr.panelCount}块
                  </span>
                  <span className="text-center font-bold text-amber-500">
                    {fmt(arr.powerKw, 1)} kW
                  </span>
                  <span className={`text-right ${mutedText}`}>
                    板温 {arr.panelTempC.toFixed(1)}℃
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 屋顶实体组串逆变器列表 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-sky-500" />
            实体组串逆变器 ({building.inverters.length} 台)
          </span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>
            均值 {building.inverterEfficiencyPct.toFixed(1)}%
          </span>
        </div>

        <div className="space-y-1.5">
          {building.inverters.map((inv) => {
            const active = isTargetMatch(highlightedAsset, 'inverter', inv.index);
            const locked = isTargetMatch(lockedTarget, 'inverter', inv.index);
            const alarm = activeAlarms.find(
              (a) =>
                a.status !== 'resolved' &&
                a.assetTarget !== null &&
                'buildingId' in a.assetTarget &&
                a.assetTarget.buildingId === building.id &&
                a.assetTarget.kind === 'inverter' &&
                a.assetTarget.index === inv.index
            );

            const statusCls =
              inv.status === 'warning'
                ? 'bg-rose-500/20 text-rose-500'
                : inv.status === 'isolated'
                  ? 'bg-amber-500/20 text-amber-500'
                  : isDay
                    ? 'bg-emerald-500/15 text-emerald-700'
                    : 'bg-emerald-500/20 text-emerald-300';
            const statusText =
              inv.status === 'warning' ? '效率告警' : inv.status === 'isolated' ? '已隔离' : '并网';

            return (
              <div
                key={inv.id}
                role="button"
                tabIndex={0}
                onMouseEnter={() => handleHoverEnter('inverter', inv.index)}
                onMouseLeave={handleHoverLeave}
                onClick={() => handleClickRow('inverter', inv.index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleClickRow('inverter', inv.index);
                  }
                }}
                className={`rounded-lg p-2 border cursor-pointer transition-all ${
                  alarm
                    ? isDay
                      ? 'bg-rose-50/90 border-rose-400 shadow-sm'
                      : 'bg-rose-500/20 border-rose-400/70'
                    : active
                      ? isDay
                        ? 'bg-sky-50 border-sky-400 shadow-sm'
                        : 'bg-sky-500/20 border-sky-400/70'
                      : `${subtleClass} hover:border-sky-400/60`
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-bold">{inv.name}</span>
                    <span className={`text-[9px] truncate ${mutedText}`}>{inv.model}</span>
                    {locked && (
                      <span className="text-[8px] px-1 py-0.5 rounded bg-sky-500 text-white font-bold leading-none">
                        锁定
                      </span>
                    )}
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold shrink-0 leading-none ${statusCls}`}>
                    {statusText}
                  </span>
                </div>

                <div className="mt-1 grid grid-cols-3 gap-1 text-[9px] vpp-tabular">
                  <span className="font-bold text-sky-500">
                    {fmt(inv.acOutputKw, 1)} / {inv.ratedKw}kW
                  </span>
                  <span
                    className={`text-center font-bold ${
                      inv.efficiencyPct < 90 ? 'text-rose-500' : 'text-emerald-500'
                    }`}
                  >
                    效率 {inv.efficiencyPct.toFixed(1)}%
                  </span>
                  <span className={`text-right ${mutedText}`}>机温 {inv.tempC.toFixed(1)}℃</span>
                </div>

                {alarm && (
                  <div className="mt-1.5 pt-1.5 border-t border-rose-500/20 flex items-center justify-between gap-1">
                    <span className="text-[9px] font-semibold text-rose-500 flex items-center gap-1 truncate">
                      <ShieldAlert className="w-3 h-3 shrink-0" />
                      {alarm.status === 'isolated' ? '已隔离停机' : '活跃故障告警'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {alarm.status === 'active' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            isolateAlarm(alarm.id);
                          }}
                          className="px-1.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-white text-[9px] font-semibold"
                        >
                          一键隔离
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          resolveAlarm(alarm.id);
                        }}
                        className="px-1.5 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-white text-[9px] font-semibold"
                      >
                        消警
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 底部协议与设备台账 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-sky-500" />
            通讯协议与设备台账
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
            <CheckCircle2 className="w-3 h-3" />
            {building.equipment.healthScore.toFixed(1)}分
          </span>
        </div>

        <div
          className={`rounded-lg px-2 py-1.5 flex items-center justify-between text-[10px] border ${
            isDay
              ? 'bg-sky-50/80 border-sky-200/80 text-sky-800'
              : 'bg-sky-500/15 border-sky-400/25 text-sky-200'
          }`}
        >
          <span>采集协议标准</span>
          <span className="font-mono font-bold">Modbus TCP / SunSpec 103+160</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>光伏组件规模</div>
            <div className="font-semibold vpp-tabular mt-0.5">
              {building.equipment.panelCount} 块 × {building.equipment.panelWattPeak}Wp
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>最近巡检 / 等效满发</div>
            <div className="font-semibold vpp-tabular mt-0.5">
              {building.equipment.lastInspection} · {building.equivalentFullHours.toFixed(1)}h
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BuildingDetailView({
  building,
  simulatedHour,
  isDay,
}: {
  building: BuildingTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);
  const cameraTransitionToken = useParkStore((s) => s.cameraTransitionToken);
  const activeAlarms = useParkStore((s) => s.activeAlarms);

  const [tab, setTab] = useState<'overview' | 'pv_forecast' | 'assets'>('overview');

  // 若通过逆变器排名或告警飞镜定位本栋屋顶资产，自动切至「组件与逆变器」Tab
  useEffect(() => {
    if (
      highlightedAsset &&
      'buildingId' in highlightedAsset &&
      highlightedAsset.buildingId === building.id
    ) {
      setTab('assets');
    } else {
      setTab('overview');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building.id, cameraTransitionToken]);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

  const bldgAlarmCount = activeAlarms.filter(
    (a) => a.status !== 'resolved' && a.targetEntityId === building.id
  ).length;

  const buildingTabs: ScrollableTabItem[] = [
    { id: 'overview', label: '楼宇总览' },
    { id: 'pv_forecast', label: '光伏预测' },
    { id: 'assets', label: '组件与逆变器', badge: bldgAlarmCount > 0 ? bldgAlarmCount : undefined },
  ];

  const CategoryIcon =
    building.category === 'factory'
      ? Factory
      : building.category === 'lab'
        ? FlaskConical
        : Building2;

  return (
    <div className="space-y-2.5">
      {/* 建筑头部标识卡 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            style={
              isDay
                ? { backgroundImage: 'linear-gradient(to bottom right, #0ea5e9, #2563eb)' }
                : { backgroundImage: 'linear-gradient(to bottom right, rgba(14,165,233,0.3), rgba(37,99,235,0.25))' }
            }
            className={`w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-sm shrink-0 ${
              isDay
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-sky-500/25 text-sky-300 border border-sky-400/30'
            }`}
          >
            {building.code}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold truncate">{building.name}</h3>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md ${subtleClass} ${secondaryText}`}>
                <CategoryIcon className="w-3 h-3 text-sky-500" />
                {BUILDING_CATEGORY_LABEL[building.category]}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
                  building.responseTier === 'hourly'
                    ? isDay
                      ? 'bg-sky-500/15 text-sky-700'
                      : 'bg-sky-500/20 text-sky-300'
                    : isDay
                      ? 'bg-violet-500/15 text-violet-700'
                      : 'bg-violet-500/20 text-violet-300'
                }`}
              >
                {building.responseTier === 'hourly' ? '小时响应型' : '日前邀约型'}
              </span>
            </div>
          </div>
        </div>

        {building.isPeakShaving && (
          <div className="mt-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-orange-500/20 border border-orange-500/35 text-orange-500 text-[10px] font-semibold">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-ping" />
              VPP 协同削峰执行中
            </span>
            <span className="vpp-tabular">压降 -{fmt(building.curtailedKw, 1)} kW</span>
          </div>
        )}
      </div>

      {/* 单行 < > 翻页 Tab */}
      <ScrollableTabBar
        tabs={buildingTabs}
        activeId={tab}
        onChange={(id) => setTab(id as 'overview' | 'pv_forecast' | 'assets')}
        isDaytime={isDay}
      />

      {tab === 'overview' && (
        <BuildingOverviewTab building={building} simulatedHour={simulatedHour} isDay={isDay} />
      )}
      {tab === 'pv_forecast' && (
        <BuildingPvForecastTab building={building} simulatedHour={simulatedHour} isDay={isDay} />
      )}
      {tab === 'assets' && <BuildingAssetsTab building={building} isDay={isDay} />}
    </div>
  );
}

/* ============================================================================
 * 形态 ②：园区液冷储能电站（储能总览 / 今日充放时序 / 6舱诊断）
 * ============================================================================ */

function StorageOverviewTab({
  storage,
  isDay,
}: {
  storage: StorageStationTelemetry;
  isDay: boolean;
}) {
  const vppControls = useParkStore((s) => s.vppControls);
  const setStorageControl = useParkStore((s) => s.setStorageControl);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

  const modeStyle = STORAGE_MODE_STYLE[storage.mode];
  const greenPct = Math.round(storage.greenEnergyRatio * 100);
  const gridPct = 100 - greenPct;

  const isManual = vppControls.storageControlMode === 'manual';
  const sliderVal = isManual ? vppControls.storageManualPowerKw : Math.round(storage.powerKw);

  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const clampedSoc = Math.max(0, Math.min(100, storage.socPct));
  const dashOffset = circumference * (1 - clampedSoc / 100);

  const touOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 24, right: 10, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.25)',
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisLabelColor, fontSize: 10 },
        data: ['充电量', '放电量'],
      },
      xAxis: {
        type: 'category',
        data: ['低谷', '平段', '高峰', 'DR削峰'],
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: axisLabelColor, fontSize: 10 },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        name: 'kWh',
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 16, 0, 0] },
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '充电量',
          type: 'bar',
          barWidth: 12,
          itemStyle: { color: '#38bdf8', borderRadius: [4, 4, 0, 0] },
          data: [storage.touStats.valleyChargeKwh, storage.touStats.flatChargeKwh, 0, 0],
        },
        {
          name: '放电量',
          type: 'bar',
          barWidth: 12,
          itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
          data: [0, storage.touStats.flatDischargeKwh, storage.touStats.peakDischargeKwh, storage.touStats.drDischargeKwh],
        },
      ],
    };
  }, [isDay, storage.touStats]);

  const powerActionLabel =
    storage.powerKw > 1
      ? `充电 +${fmt(storage.powerKw, 1)} kW`
      : storage.powerKw < -1
        ? `放电 ${fmt(Math.abs(storage.powerKw), 1)} kW`
        : '热备用 0.0 kW';

  return (
    <div className="space-y-2.5">
      {/* 自动 / 手动直控 + -1500kW~+1500kW 双向滑块 + 快捷按钮 */}
      <div
        className={`rounded-xl p-2.5 space-y-2 border ${
          isManual
            ? isDay
              ? 'bg-emerald-50/90 border-emerald-300/85'
              : 'bg-emerald-500/15 border-emerald-400/35'
            : cardClass
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-emerald-500" />
            储能功率直控遥控
          </span>

          <div className={`inline-flex p-0.5 rounded-lg ${isDay ? 'bg-slate-900/[0.06]' : 'bg-white/[0.08]'}`}>
            <button
              type="button"
              onClick={() => setStorageControl('auto', 0)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all ${
                !isManual
                  ? isDay
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'bg-emerald-500 text-white'
                  : mutedText
              }`}
            >
              自动
            </button>
            <button
              type="button"
              onClick={() => setStorageControl('manual', vppControls.storageManualPowerKw)}
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition-all ${
                isManual
                  ? isDay
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-sky-500 text-white'
                  : mutedText
              }`}
            >
              手动直控
            </button>
          </div>
        </div>

        {/* 双向功率滑块：-1500(满放) ~ +1500(满充) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] vpp-tabular">
            <span className="text-emerald-500 font-semibold">-1500 满放</span>
            <span className="font-bold">
              {isManual
                ? sliderVal > 0
                  ? `手动充电 +${sliderVal} kW`
                  : sliderVal < 0
                    ? `手动放电 ${sliderVal} kW`
                    : '手动待机 0 kW'
                : `自动调度 ${storage.powerKw > 0 ? '+' : ''}${Math.round(storage.powerKw)} kW`}
            </span>
            <span className="text-sky-500 font-semibold">+1500 满充</span>
          </div>
          <input
            type="range"
            min={-1500}
            max={1500}
            step={50}
            value={Math.min(1500, Math.max(-1500, sliderVal))}
            onChange={(e) => setStorageControl('manual', Number(e.target.value))}
            aria-label="液冷储能双向功率滑块"
            className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-emerald-500 bg-slate-400/30"
          />
        </div>

        {/* 快捷满放 / 待机 / 满充 / 恢复自动 */}
        <div className="grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => setStorageControl('manual', -1500)}
            className={`h-6 rounded-lg text-[10px] font-semibold border transition-colors ${
              isManual && vppControls.storageManualPowerKw <= -1400
                ? 'bg-emerald-500 text-white border-emerald-500'
                : isDay
                  ? 'bg-white/80 text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30 hover:bg-emerald-500/25'
            }`}
          >
            满放
          </button>
          <button
            type="button"
            onClick={() => setStorageControl('manual', 0)}
            className={`h-6 rounded-lg text-[10px] font-semibold border transition-colors ${
              isManual && vppControls.storageManualPowerKw === 0
                ? 'bg-slate-700 text-white border-slate-700'
                : isDay
                  ? 'bg-white/80 text-slate-700 border-slate-200 hover:bg-slate-100'
                  : 'bg-white/10 text-slate-200 border-white/10 hover:bg-white/20'
            }`}
          >
            待机
          </button>
          <button
            type="button"
            onClick={() => setStorageControl('manual', 1500)}
            className={`h-6 rounded-lg text-[10px] font-semibold border transition-colors ${
              isManual && vppControls.storageManualPowerKw >= 1400
                ? 'bg-sky-500 text-white border-sky-500'
                : isDay
                  ? 'bg-white/80 text-sky-700 border-sky-200 hover:bg-sky-50'
                  : 'bg-sky-500/15 text-sky-300 border-sky-400/30 hover:bg-sky-500/25'
            }`}
          >
            满充
          </button>
          <button
            type="button"
            onClick={() => setStorageControl('auto', 0)}
            className={`h-6 rounded-lg text-[10px] font-semibold border inline-flex items-center justify-center gap-0.5 transition-colors ${
              !isManual
                ? isDay
                  ? 'bg-slate-200/70 text-slate-400 border-slate-200'
                  : 'bg-white/5 text-slate-500 border-white/5'
                : isDay
                  ? 'bg-amber-500 text-white border-amber-500 hover:bg-amber-400'
                  : 'bg-amber-500/90 text-white border-amber-400 hover:bg-amber-400'
            }`}
          >
            <RotateCcw className="w-2.5 h-2.5" />
            恢复自动
          </button>
        </div>
      </div>

      {/* SOC 实时环形仪表盘 + 电池绿电占比 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center gap-3">
          <div className="relative w-[96px] h-[96px] shrink-0 flex items-center justify-center">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
              <circle
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke={isDay ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.16)'}
                strokeWidth="8"
              />
              <circle
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke={modeStyle.accent}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: 'stroke-dashoffset 0.5s ease, stroke 0.35s ease' }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className={`text-[9px] font-medium ${mutedText}`}>实时 SOC</span>
              <span className="text-lg font-extrabold vpp-tabular leading-tight">
                {storage.socPct.toFixed(1)}
                <span className="text-[10px] font-semibold">%</span>
              </span>
              <span className={`text-[9px] vpp-tabular ${mutedText}`}>
                {fmt(storage.usableEnergyKwh, 0)} kWh
              </span>
            </div>
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div>
              <div className={`text-[10px] ${mutedText}`}>当前充放功率</div>
              <div className="text-sm font-bold vpp-tabular mt-0.5" style={{ color: modeStyle.accent }}>
                {powerActionLabel}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className={secondaryText}>电池绿电储能占比</span>
                <span className="font-bold vpp-tabular text-emerald-500">{greenPct}%</span>
              </div>
              <div className={`h-2 rounded-full overflow-hidden flex ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
                <div
                  className="bg-emerald-500 transition-all duration-500"
                  style={{ width: `${greenPct}%`, backgroundImage: 'linear-gradient(to right, #fbbf24, #10b981)' }}
                />
                <div className="bg-sky-500/80 transition-all duration-500" style={{ width: `${gridPct}%` }} />
              </div>
              <div className={`flex justify-between text-[9px] vpp-tabular ${mutedText}`}>
                <span>余光绿电 {greenPct}%</span>
                <span>谷电市电 {gridPct}%</span>
              </div>
            </div>

            <div className={`flex items-center justify-between text-[10px] vpp-tabular ${mutedText}`}>
              <span>综合往返效率</span>
              <span className="font-semibold text-emerald-500">{storage.efficiencyPct.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      </div>

      {/* 三指标卡 */}
      <div className="grid grid-cols-3 gap-1.5">
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>余光入储</div>
          <div className="mt-0.5 text-sm font-bold vpp-tabular text-amber-500">
            {fmt(storage.pvSurplusChargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>谷电蓄能</div>
          <div className="mt-0.5 text-sm font-bold vpp-tabular text-sky-500">
            {fmt(storage.gridValleyChargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>累计放电</div>
          <div className="mt-0.5 text-sm font-bold vpp-tabular text-emerald-500">
            {fmt(storage.totalDischargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>
      </div>

      {/* 峰/平/谷充放对比 + 套利核算 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-emerald-500" />
            峰/平/谷充放与套利核算
          </span>
        </div>
        <DrawerEChart key="ess-tou-bar" option={touOption} height={126} />
        <div className="grid grid-cols-3 gap-1.5 pt-0.5">
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={`text-[9px] ${mutedText}`}>充电成本</div>
            <div className="text-xs font-bold vpp-tabular text-sky-500 mt-0.5">
              ¥{fmt(storage.todayChargeCostYuan, 1)}
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={`text-[9px] ${mutedText}`}>放电收益</div>
            <div className="text-xs font-bold vpp-tabular text-emerald-500 mt-0.5">
              ¥{fmt(storage.todayDischargeRevenueYuan, 1)}
            </div>
          </div>
          <div
            className={`rounded-lg px-2 py-1.5 ${
              isDay
                ? 'bg-emerald-50/90 border border-emerald-200'
                : 'bg-emerald-500/15 border border-emerald-400/25'
            }`}
          >
            <div className={`text-[9px] ${isDay ? 'text-emerald-800' : 'text-emerald-200'}`}>
              今日净套利
            </div>
            <div className="text-xs font-extrabold vpp-tabular text-emerald-500 mt-0.5">
              ¥{fmt(storage.arbitrageYuan, 1)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function StorageScheduleTab({
  storage,
  simulatedHour,
  isDay,
}: {
  storage: StorageStationTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const currentHour = Math.min(23, Math.max(0, Math.floor(simulatedHour)));
  const [selectedHour, setSelectedHour] = useState<number>(currentHour);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const inspectedSlot = storage.schedule24h[selectedHour] ?? storage.schedule24h[currentHour];

  const scheduleChartOption = useMemo<echarts.EChartsOption>(() => {
    const slots = storage.schedule24h;
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.14)';

    return {
      animationDuration: 280,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 30, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDay ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.96)',
        textStyle: { color: isDay ? '#0f172a' : '#f1f5f9', fontSize: 10.5 },
      },
      legend: {
        top: 0,
        right: 2,
        itemWidth: 8,
        itemHeight: 5,
        textStyle: { color: axisLabelColor, fontSize: 9.5 },
        data: ['充放功率(kW)', '预计SOC(%)'],
      },
      xAxis: {
        type: 'category',
        data: slots.map((s) => `${String(s.hour).padStart(2, '0')}h`),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 8.5, interval: 5 },
      },
      yAxis: [
        {
          type: 'value',
          min: -1600,
          max: 1600,
          splitNumber: 4,
          axisLabel: { color: axisLabelColor, fontSize: 8.5 },
          splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
        },
        {
          type: 'value',
          min: 0,
          max: 100,
          splitNumber: 4,
          axisLabel: { color: axisLabelColor, fontSize: 8.5, formatter: '{value}%' },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '充放功率(kW)',
          type: 'bar',
          barWidth: 6,
          data: slots.map((s) => ({
            value: Math.round(s.powerKw),
            itemStyle: {
              color: STORAGE_MODE_STYLE[s.mode].accent,
              borderRadius: s.powerKw >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
            },
          })),
        },
        {
          name: '预计SOC(%)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2, color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          data: slots.map((s) => Number(s.expectedSocPct.toFixed(1))),
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: '#0ea5e9', width: 1.2, type: 'dashed' },
            label: { show: false },
            data: [{ xAxis: currentHour }],
          },
        },
      ],
    };
  }, [storage.schedule24h, isDay, currentHour]);

  return (
    <div className="space-y-2.5">
      {/* 24 小时紧凑彩色时序条 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-emerald-500" />
            24h 充放策略彩色时序条
          </span>
          <span className={`text-[9px] ${mutedText}`}>点击时段核查</span>
        </div>

        {/* 24 格色块条 */}
        <div className="grid grid-cols-12 gap-1">
          {storage.schedule24h.map((slot) => {
            const st = STORAGE_MODE_STYLE[slot.mode];
            const isNow = slot.hour === currentHour;
            const isSel = slot.hour === selectedHour;
            return (
              <button
                key={slot.hour}
                type="button"
                onClick={() => setSelectedHour(slot.hour)}
                onMouseEnter={() => setSelectedHour(slot.hour)}
                title={`${String(slot.hour).padStart(2, '0')}:00 · ${slot.modeLabel} · ${slot.powerKw > 0 ? '+' : ''}${Math.round(slot.powerKw)}kW · SOC ${slot.expectedSocPct.toFixed(0)}%`}
                className={`h-7 rounded-md flex flex-col items-center justify-center text-[8.5px] font-bold vpp-tabular transition-all ${st.barBg} ${
                  slot.mode === 'standby'
                    ? isDay
                      ? 'text-slate-700'
                      : 'text-slate-200'
                    : 'text-white'
                } ${
                  isNow
                    ? 'ring-2 ring-white shadow-md scale-[1.06]'
                    : isSel
                      ? 'ring-2 ring-sky-400'
                      : 'opacity-90 hover:opacity-100'
                }`}
              >
                <span>{String(slot.hour).padStart(2, '0')}</span>
              </button>
            );
          })}
        </div>

        {/* 图例 */}
        <div className="flex flex-wrap items-center justify-between gap-1 text-[9px]">
          {(
            [
              { mode: 'valley_charge', label: '低谷充' },
              { mode: 'pv_surplus_charge', label: '余光入储' },
              { mode: 'peak_discharge', label: '高峰放' },
              { mode: 'vpp_dr_discharge', label: 'DR放' },
              { mode: 'standby', label: '待机' },
            ] as const
          ).map((item) => (
            <span key={item.mode} className={`inline-flex items-center gap-1 ${mutedText}`}>
              <span className={`w-2 h-2 rounded-sm ${STORAGE_MODE_STYLE[item.mode].barBg}`} />
              {item.label}
            </span>
          ))}
        </div>

        {/* 当前悬停/选中时段微明细 */}
        {inspectedSlot && (
          <div className={`rounded-lg px-2 py-1.5 text-[10px] space-y-0.5 ${subtleClass}`}>
            <div className="flex items-center justify-between">
              <span className="font-bold vpp-tabular">
                {String(inspectedSlot.hour).padStart(2, '0')}:00 · {inspectedSlot.modeLabel}
              </span>
              <span className="font-bold vpp-tabular" style={{ color: STORAGE_MODE_STYLE[inspectedSlot.mode].accent }}>
                {inspectedSlot.powerKw > 0 ? '+' : ''}
                {Math.round(inspectedSlot.powerKw)} kW
              </span>
            </div>
            <div className={`flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
              <span>预计 SOC {inspectedSlot.expectedSocPct.toFixed(1)}%</span>
              <span>电价 ¥{inspectedSlot.priceYuanPerKwh.toFixed(3)}/kWh</span>
              <span>{inspectedSlot.isManualOverride ? '手动覆盖' : '策略计划'}</span>
            </div>
          </div>
        )}

        {/* 24h 功率与 SOC 曲线 */}
        <DrawerEChart key="ess-24h-curve" option={scheduleChartOption} height={130} />
      </div>

      {/* 动态 todayActionLogs 几点充几点放明细表 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">今日充放电执行与计划明细</span>
          <span className={`text-[9px] vpp-tabular ${mutedText}`}>
            共 {storage.todayActionLogs.length} 段
          </span>
        </div>

        <div className="space-y-1.5">
          {storage.todayActionLogs.map((log) => {
            const st = STORAGE_MODE_STYLE[log.mode];
            const statusTag =
              log.status === 'active'
                ? { text: '执行中', cls: 'bg-orange-500/20 text-orange-500' }
                : log.status === 'completed'
                  ? {
                      text: '已完成',
                      cls: isDay ? 'bg-emerald-500/15 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300',
                    }
                  : {
                      text: '计划中',
                      cls: isDay ? 'bg-slate-200 text-slate-600' : 'bg-white/10 text-slate-300',
                    };

            return (
              <div key={log.id} className={`rounded-lg p-2 space-y-1 ${subtleClass}`}>
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                    <span className="text-[10px] font-bold vpp-tabular shrink-0">{log.timeWindow}</span>
                    <span className="text-[10px] font-semibold truncate">{log.modeLabel}</span>
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-semibold shrink-0 leading-none ${statusTag.cls}`}>
                    {statusTag.text}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1 text-[9px] vpp-tabular">
                  <span className="font-semibold" style={{ color: st.accent }}>
                    {fmt(log.energyKwh, 0)} kWh
                  </span>
                  <span className={`text-center ${mutedText}`}>
                    SOC {log.socStartPct.toFixed(0)}%→{log.socEndPct.toFixed(0)}%
                  </span>
                  <span className={`text-right ${mutedText}`}>
                    ¥{log.avgPriceYuanPerKwh.toFixed(3)}/度
                  </span>
                </div>

                <div className={`text-[9px] truncate ${mutedText}`}>{log.sourceNote}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StorageContainersTab({
  storage,
  isDay,
}: {
  storage: StorageStationTelemetry;
  isDay: boolean;
}) {
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);
  const setHighlightedAsset = useParkStore((s) => s.setHighlightedAsset);
  const activeAlarms = useParkStore((s) => s.activeAlarms);
  const isolateAlarm = useParkStore((s) => s.isolateAlarm);
  const resolveAlarm = useParkStore((s) => s.resolveAlarm);

  const [lockedIdx, setLockedIdx] = useState<number | null>(null);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className="space-y-2.5">
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-cyan-500" />
            6 台液冷舱实时诊断（悬停高亮 3D 舱体）
          </span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>温差 ≤ 2.5℃</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {storage.containers.map((c, idx) => {
            const isHighlighted =
              highlightedAsset !== null &&
              'entityId' in highlightedAsset &&
              highlightedAsset.entityId === 'storage' &&
              highlightedAsset.kind === 'container' &&
              highlightedAsset.index === idx;

            const alarm = activeAlarms.find(
              (a) =>
                a.status !== 'resolved' &&
                a.assetTarget !== null &&
                'entityId' in a.assetTarget &&
                a.assetTarget.entityId === 'storage' &&
                a.assetTarget.kind === 'container' &&
                a.assetTarget.index === idx
            );

            const isWarn = c.status === 'fault' || c.tempC > 34 || c.sohPct < 96 || Boolean(alarm);
            const statusDot =
              c.status === 'fault' || alarm
                ? 'bg-rose-500 animate-ping'
                : isWarn
                  ? 'bg-amber-400'
                  : 'bg-emerald-500';
            const statusText =
              alarm?.status === 'isolated'
                ? '已隔离'
                : c.status === 'fault' || alarm
                  ? '温升告警'
                  : c.status === 'charging'
                    ? '充电'
                    : c.status === 'discharging'
                      ? '放电'
                      : '待机';

            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onMouseEnter={() =>
                  setHighlightedAsset({ entityId: 'storage', kind: 'container', index: idx })
                }
                onMouseLeave={() =>
                  setHighlightedAsset(
                    lockedIdx !== null
                      ? { entityId: 'storage', kind: 'container', index: lockedIdx }
                      : null
                  )
                }
                onClick={() => {
                  if (lockedIdx === idx) {
                    setLockedIdx(null);
                    setHighlightedAsset(null);
                  } else {
                    setLockedIdx(idx);
                    setHighlightedAsset({ entityId: 'storage', kind: 'container', index: idx });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const next = lockedIdx === idx ? null : idx;
                    setLockedIdx(next);
                    setHighlightedAsset(
                      next !== null ? { entityId: 'storage', kind: 'container', index: next } : null
                    );
                  }
                }}
                className={`rounded-lg p-2 space-y-1 border cursor-pointer transition-all ${
                  alarm
                    ? isDay
                      ? 'bg-rose-50/95 border-rose-400 shadow-sm'
                      : 'bg-rose-500/20 border-rose-400/70'
                    : isHighlighted
                      ? isDay
                        ? 'bg-emerald-50 border-emerald-400 shadow-sm'
                        : 'bg-emerald-500/20 border-emerald-400/70'
                      : `${subtleClass} hover:border-emerald-400/50`
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold vpp-tabular flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${statusDot}`} />
                    {c.id}
                  </span>
                  <span
                    className={`text-[9px] font-semibold ${
                      alarm ? 'text-rose-500' : mutedText
                    }`}
                  >
                    {statusText}
                  </span>
                </div>

                <div className={`h-1.5 rounded-full overflow-hidden ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.max(2, c.socPct))}%`,
                      backgroundImage: 'linear-gradient(to right, #10b981, #22d3ee)',
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-[9px] vpp-tabular">
                  <span>SOC {c.socPct.toFixed(0)}%</span>
                  <span className="text-emerald-500">SOH {c.sohPct.toFixed(1)}%</span>
                  <span
                    className={`inline-flex items-center gap-0.5 ${
                      c.tempC > 36 ? 'text-rose-500 font-bold' : 'text-amber-500'
                    }`}
                  >
                    <Thermometer className="w-2.5 h-2.5" />
                    {c.tempC.toFixed(1)}℃
                  </span>
                </div>

                <div className={`flex items-center justify-between text-[8.5px] vpp-tabular ${mutedText}`}>
                  <span>液冷 {c.coolantTempC.toFixed(1)}℃</span>
                  <span>{c.powerKw > 0 ? `+${c.powerKw.toFixed(0)}` : c.powerKw.toFixed(0)} kW</span>
                </div>

                {alarm && (
                  <div className="pt-1 mt-1 border-t border-rose-500/20 flex items-center gap-1">
                    {alarm.status === 'active' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          isolateAlarm(alarm.id);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-0.5 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-white text-[9px] font-semibold"
                      >
                        <ShieldOff className="w-2.5 h-2.5" />
                        隔离
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        resolveAlarm(alarm.id);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-0.5 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-white text-[9px] font-semibold"
                    >
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      消警
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* IEC 60870-5-104 协议与 PCS 台账 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            PCS 构网变流与协议台账
          </span>
          <span className="text-[10px] font-semibold text-emerald-500 vpp-tabular">
            健康 {storage.equipment.healthScore.toFixed(1)}分
          </span>
        </div>

        <div
          className={`rounded-lg px-2 py-1.5 flex items-center justify-between text-[10px] border ${
            isDay
              ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-800'
              : 'bg-emerald-500/15 border-emerald-400/25 text-emerald-200'
          }`}
        >
          <span>远动规约标准</span>
          <span className="font-mono font-bold">{storage.protocol}</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>电芯体系</div>
            <div className="font-semibold mt-0.5">{storage.equipment.cellChemistry}</div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>PCS 型号</div>
            <div className="font-semibold truncate mt-0.5">{storage.equipment.pcsModel}</div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>热管理方式</div>
            <div className="font-semibold truncate mt-0.5">{storage.equipment.coolingType}</div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>循环次数 / 巡检</div>
            <div className="font-semibold vpp-tabular mt-0.5">
              {storage.equipment.cycleCount} 次 · {storage.equipment.lastInspection}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function StorageDetailView({
  storage,
  simulatedHour,
  isDay,
}: {
  storage: StorageStationTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);
  const cameraTransitionToken = useParkStore((s) => s.cameraTransitionToken);
  const activeAlarms = useParkStore((s) => s.activeAlarms);

  const [tab, setTab] = useState<'overview' | 'schedule' | 'containers'>('overview');

  useEffect(() => {
    if (
      highlightedAsset &&
      'entityId' in highlightedAsset &&
      highlightedAsset.entityId === 'storage' &&
      highlightedAsset.kind === 'container'
    ) {
      setTab('containers');
    } else {
      setTab('overview');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraTransitionToken]);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const modeStyle = STORAGE_MODE_STYLE[storage.mode];

  const storageAlarmCount = activeAlarms.filter(
    (a) => a.status !== 'resolved' && a.targetEntityId === 'storage'
  ).length;

  const storageTabs: ScrollableTabItem[] = [
    { id: 'overview', label: '储能总览' },
    { id: 'schedule', label: '今日充放时序' },
    { id: 'containers', label: '6舱诊断', badge: storageAlarmCount > 0 ? storageAlarmCount : undefined },
  ];

  return (
    <div className="space-y-2.5">
      {/* 站点头卡：全称 园区液冷储能电站 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={
                isDay
                  ? { backgroundImage: 'linear-gradient(to bottom right, #10b981, #0d9488)' }
                  : { backgroundImage: 'linear-gradient(to bottom right, rgba(16,185,129,0.3), rgba(20,184,166,0.2))' }
              }
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isDay
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/30'
              }`}
            >
              <BatteryCharging className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">园区液冷储能电站</h3>
              <p className={`text-[10px] vpp-tabular mt-0.5 ${mutedText}`}>
                {storage.ratedPowerKw} kW / {storage.capacityKwh} kWh · 6台全液冷舱
              </p>
            </div>
          </div>
          <span
            className={`shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${modeStyle.badge}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${modeStyle.dot}`} />
            {storage.modeLabel}
          </span>
        </div>
      </div>

      {/* 单行 < > 翻页 Tab */}
      <ScrollableTabBar
        tabs={storageTabs}
        activeId={tab}
        onChange={(id) => setTab(id as 'overview' | 'schedule' | 'containers')}
        isDaytime={isDay}
      />

      {tab === 'overview' && <StorageOverviewTab storage={storage} isDay={isDay} />}
      {tab === 'schedule' && (
        <StorageScheduleTab storage={storage} simulatedHour={simulatedHour} isDay={isDay} />
      )}
      {tab === 'containers' && <StorageContainersTab storage={storage} isDay={isDay} />}
    </div>
  );
}

/* ============================================================================
 * 形态 ③：光储充一体化广场（场站与收益 / 12车位矩阵）
 * ============================================================================ */

const CHARGING_MODE_OPTIONS: {
  id: ChargingControlMode;
  label: string;
  hint: string;
}[] = [
  { id: 'fast_full', label: '全速快充', hint: '不限功全速充电' },
  { id: 'pv_surplus_only', label: '光伏余电优先', hint: '优先消纳屋顶/车棚绿电' },
  { id: 'vpp_throttled', label: 'VPP 有序降载', hint: '柔性降载参与削峰' },
];

function ChargingOverviewTab({
  charging,
  simulatedHour,
  isDay,
}: {
  charging: ChargingStationTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const vppControls = useParkStore((s) => s.vppControls);
  const setChargingMode = useParkStore((s) => s.setChargingMode);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const trendOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';
    const currentIdx = Math.min(23, Math.max(0, Math.floor(simulatedHour)));

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 10, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.25)',
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisLabelColor, fontSize: 10 },
        data: ['总充电功率', '光伏直供'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: charging.hourlyTrend.map((p) => `${String(p.hour).padStart(2, '0')}时`),
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: axisLabelColor, fontSize: 9, interval: 3 },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        name: 'kW',
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 16, 0, 0] },
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '总充电功率',
          type: 'line',
          smooth: true,
          symbol: 'none',
          itemStyle: { color: '#0ea5e9' },
          lineStyle: { width: 2, color: '#0ea5e9' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(14, 165, 233, 0.28)' },
              { offset: 1, color: 'rgba(14, 165, 233, 0.02)' },
            ]),
          },
          data: charging.hourlyTrend.map((p) => p.powerKw),
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: '#10b981', width: 1.2, type: 'dashed' },
            label: { show: false },
            data: [{ xAxis: currentIdx }],
          },
        },
        {
          name: '光伏直供',
          type: 'line',
          smooth: true,
          symbol: 'none',
          itemStyle: { color: '#f59e0b' },
          lineStyle: { width: 1.8, color: '#f59e0b' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(245, 158, 11, 0.28)' },
              { offset: 1, color: 'rgba(245, 158, 11, 0.02)' },
            ]),
          },
          data: charging.hourlyTrend.map((p) => p.pvDirectKw),
        },
      ],
    };
  }, [charging.hourlyTrend, isDay, simulatedHour]);

  return (
    <div className="space-y-2.5">
      {/* 有序充电 3 选 1 遥控 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-cyan-500" />
            有序充电策略遥控
          </span>
          <span className={`text-[9px] font-mono ${mutedText}`}>{charging.protocol}</span>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {CHARGING_MODE_OPTIONS.map((opt) => {
            const active = vppControls.chargingMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setChargingMode(opt.id)}
                title={opt.hint}
                className={`py-1.5 px-1 rounded-lg text-[10px] font-semibold border transition-all whitespace-nowrap ${
                  active
                    ? opt.id === 'vpp_throttled'
                      ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                      : opt.id === 'pv_surplus_only'
                        ? 'bg-emerald-500 text-white border-emerald-500 shadow-sm'
                        : isDay
                          ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                          : 'bg-cyan-500 text-white border-cyan-400 shadow-sm'
                    : isDay
                      ? 'bg-slate-50/90 text-slate-600 border-slate-200 hover:border-cyan-300'
                      : 'bg-slate-950/45 text-slate-300 border-white/10 hover:border-cyan-400/40'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4 宫格 KPI */}
      <div className="grid grid-cols-2 gap-2">
        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>实时总充电功率</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular text-sky-500">
              {fmt(charging.totalPowerKw, 1)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kW</span>
          </div>
          <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
            车棚光伏实时 {fmt(charging.canopyPvPowerKw, 1)} kW
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>在充车辆 / 总车位</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular text-emerald-500">
              {charging.activePiles}
            </span>
            <span className={`text-xs font-semibold vpp-tabular ${mutedText}`}>
              / {charging.totalPiles} 位
            </span>
          </div>
          <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
            今日累计 {charging.todaySessionCount} 车次
          </div>
        </div>
      </div>

      {/* 交直流服务费 + 绿电直供度电增利拆分卡 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">今日充电服务与绿电增利拆分</span>
          <span className="text-xs font-extrabold vpp-tabular text-amber-500">
            ¥{fmt(charging.todayServiceRevenueYuan, 1)}
          </span>
        </div>

        <div className={`rounded-lg p-2 space-y-1 text-[10px] ${subtleClass}`}>
          <div className="flex items-center justify-between">
            <span className={mutedText}>
              直流快充服务费 (¥0.45/kWh · {fmt(charging.todayDcChargeKwh, 0)}kWh)
            </span>
            <span className="font-bold vpp-tabular">¥{fmt(charging.dcServiceRevenueYuan, 1)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className={mutedText}>
              交流慢充服务费 (¥0.30/kWh · {fmt(charging.todayAcChargeKwh, 0)}kWh)
            </span>
            <span className="font-bold vpp-tabular">¥{fmt(charging.acServiceRevenueYuan, 1)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className={mutedText}>绿电直供度电增利</span>
            <span className="font-bold vpp-tabular text-emerald-500">
              +¥{fmt(charging.greenDirectBonusYuan, 1)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-500/10 text-[9px] vpp-tabular">
            <span className={mutedText}>
              今日总充 {fmt(charging.todayChargeKwh, 0)} kWh · 光伏直供 {(charging.pvDirectRatio * 100).toFixed(1)}%
            </span>
            <span className="font-semibold text-cyan-500">今日 {charging.todaySessionCount} 车次</span>
          </div>
        </div>
      </div>

      {/* 充电用电来源实时溯源 */}
      <PowerSourceMixBlock
        title="充电用电来源实时溯源"
        sourceMix={charging.sourceMix}
        todaySourceKwh={charging.todaySourceKwh}
        isDay={isDay}
      />

      {/* 今日充电功率趋势 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-sky-500" />
            今日充电功率趋势
          </span>
          <span className={`text-[9px] ${mutedText}`}>24h 曲线</span>
        </div>
        <DrawerEChart key="chg-24h-trend" option={trendOption} height={134} />
      </div>
    </div>
  );
}

function ChargingPilesTab({
  charging,
  isDay,
}: {
  charging: ChargingStationTelemetry;
  isDay: boolean;
}) {
  const highlightedAsset = useParkStore((s) => s.highlightedAsset);
  const setHighlightedAsset = useParkStore((s) => s.setHighlightedAsset);
  const [pileFilter, setPileFilter] = useState<'all' | 'dc' | 'ac'>('all');

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const filteredPiles = useMemo(() => {
    if (pileFilter === 'dc') return charging.piles.filter((p) => p.type === 'dc_fast');
    if (pileFilter === 'ac') return charging.piles.filter((p) => p.type === 'ac_slow');
    return charging.piles;
  }, [charging.piles, pileFilter]);

  return (
    <div className="space-y-2.5">
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-cyan-500" />
            12 车位实时监测矩阵
          </span>
          <div className={`inline-flex rounded-lg p-0.5 text-[9px] font-semibold ${isDay ? 'bg-slate-200/75' : 'bg-slate-900/70'}`}>
            {(
              [
                { id: 'all', label: '全部12' },
                { id: 'dc', label: '直流6' },
                { id: 'ac', label: '交流6' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPileFilter(f.id)}
                className={`px-1.5 py-0.5 rounded-md transition-colors ${
                  pileFilter === f.id
                    ? isDay
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-slate-700 text-white'
                    : mutedText
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {filteredPiles.map((pile) => {
            const meta = PILE_STATUS_META[pile.status];
            const isActiveCar =
              pile.status === 'charging' ||
              pile.status === 'vpp_throttled' ||
              pile.status === 'occupied_idle';
            const soc = pile.vehicleSoc ?? 0;
            const isHl =
              highlightedAsset !== null &&
              'entityId' in highlightedAsset &&
              highlightedAsset.entityId === 'charging' &&
              highlightedAsset.kind === 'pile' &&
              highlightedAsset.index === pile.index;

            return (
              <div
                key={pile.id}
                onMouseEnter={() =>
                  setHighlightedAsset({ entityId: 'charging', kind: 'pile', index: pile.index })
                }
                onMouseLeave={() => setHighlightedAsset(null)}
                className={`rounded-lg p-2 space-y-1 border transition-colors ${
                  isHl
                    ? isDay
                      ? 'bg-cyan-50 border-cyan-400 shadow-sm'
                      : 'bg-cyan-500/20 border-cyan-400/70'
                    : subtleClass
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold vpp-tabular flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                    {pile.id}
                    <span className={`text-[8px] font-normal ${mutedText}`}>{pile.ratedPowerKw}kW</span>
                  </span>
                  <span
                    className={`text-[8px] px-1.5 py-0.5 rounded border font-medium leading-none ${
                      isDay ? meta.badgeDay : meta.badgeNight
                    }`}
                  >
                    {meta.label}
                  </span>
                </div>

                {isActiveCar && pile.vehiclePlate ? (
                  <>
                    <div className="flex items-center justify-between text-[9px]">
                      <span className="font-semibold truncate">{pile.vehiclePlate}</span>
                      <span
                        className={`font-bold vpp-tabular ${
                          pile.status === 'vpp_throttled'
                            ? 'text-amber-500'
                            : pile.status === 'charging'
                              ? 'text-emerald-500'
                              : mutedText
                        }`}
                      >
                        {fmt(pile.powerKw, 0)} kW
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className={`h-1.5 rounded-full overflow-hidden ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            pile.status === 'vpp_throttled'
                              ? 'bg-amber-500'
                              : pile.status === 'occupied_idle'
                                ? 'bg-violet-500'
                                : 'bg-emerald-500'
                          }`}
                          style={{
                            width: `${Math.min(100, Math.max(4, soc))}%`,
                            backgroundImage:
                              pile.status === 'vpp_throttled' || pile.status === 'occupied_idle'
                                ? undefined
                                : 'linear-gradient(to right, #10b981, #22d3ee)',
                          }}
                        />
                      </div>
                      <div className={`flex items-center justify-between text-[8px] vpp-tabular ${mutedText}`}>
                        <span>
                          SOC {Math.round(soc)}% → {pile.targetSoc ?? 90}%
                        </span>
                        <span>{pile.remainingMinutes > 0 ? `剩 ${pile.remainingMinutes}m` : '已充满'}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className={`text-[9px] py-1.5 ${mutedText}`}>
                    {pile.status === 'reserved' ? '已预约锁定' : '车位空闲 · 支持即插即充'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* OCPP 1.6J 协议台账 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-500" />
            充电桩通信协议与场站台账
          </span>
        </div>
        <div
          className={`rounded-lg px-2 py-1.5 flex items-center justify-between text-[10px] border ${
            isDay
              ? 'bg-cyan-50/80 border-cyan-200/80 text-cyan-800'
              : 'bg-cyan-500/15 border-cyan-400/25 text-cyan-200'
          }`}
        >
          <span>桩群通信协议</span>
          <span className="font-mono font-bold">{charging.protocol}</span>
        </div>
        <div className={`flex items-center justify-between text-[10px] vpp-tabular ${mutedText}`}>
          <span>总装机功率 {charging.ratedPowerKw} kW</span>
          <span>车棚光伏 {charging.canopyPvKwp} kWp</span>
        </div>
      </div>
    </div>
  );
}

function ChargingDetailView({
  charging,
  simulatedHour,
  isDay,
}: {
  charging: ChargingStationTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const [tab, setTab] = useState<'overview' | 'piles'>('overview');

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  const chargingTabs: ScrollableTabItem[] = [
    { id: 'overview', label: '场站与收益' },
    { id: 'piles', label: '12车位矩阵', badge: `${charging.activePiles}/${charging.totalPiles}` },
  ];

  return (
    <div className="space-y-2.5">
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={
                isDay
                  ? { backgroundImage: 'linear-gradient(to bottom right, #06b6d4, #0284c7)' }
                  : { backgroundImage: 'linear-gradient(to bottom right, rgba(6,182,212,0.3), rgba(14,165,233,0.2))' }
              }
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isDay
                  ? 'bg-cyan-600 text-white shadow-sm'
                  : 'bg-cyan-500/25 text-cyan-300 border border-cyan-400/30'
              }`}
            >
              <PlugZap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">{charging.name}</h3>
              <p className={`text-[10px] vpp-tabular mt-0.5 ${mutedText}`}>
                {charging.dcCount} 直流120kW + {charging.acCount} 交流40kW · 车棚 {charging.canopyPvKwp} kWp
              </p>
            </div>
          </div>
          {charging.isVppThrottled && (
            <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 border border-amber-500/35">
              VPP降载中
            </span>
          )}
        </div>
      </div>

      <ScrollableTabBar
        tabs={chargingTabs}
        activeId={tab}
        onChange={(id) => setTab(id as 'overview' | 'piles')}
        isDaytime={isDay}
      />

      {tab === 'overview' && (
        <ChargingOverviewTab charging={charging} simulatedHour={simulatedHour} isDay={isDay} />
      )}
      {tab === 'piles' && <ChargingPilesTab charging={charging} isDay={isDay} />}
    </div>
  );
}

export function EntityDetailDrawer() {
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const rightPanelOpen = useParkStore((s) => s.rightPanelOpen);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const telemetry = useParkStore((s) => s.telemetry);
  const selectEntity = useParkStore((s) => s.selectEntity);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedEntityId !== null && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [selectedEntityId]);

  // 严格执行互斥单槽机制与纯净清屏规则
  if (cleanMode || selectedEntityId === null || !rightPanelOpen) {
    return null;
  }

  const isDay = telemetry.solar.isDaytime;
  const glassPanelClass = isDay
    ? 'bg-white/75 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.18)]'
    : 'bg-slate-900/75 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_18px_48px_-12px_rgba(2,6,23,0.75)]';
  const dividerClass = isDay ? 'border-slate-200/75' : 'border-white/10';

  const selectedBuilding =
    selectedEntityId !== 'storage' && selectedEntityId !== 'charging'
      ? telemetry.buildings.find((b) => b.id === selectedEntityId) ?? null
      : null;

  const entityBadge =
    selectedEntityId === 'storage'
      ? '液冷储能下钻'
      : selectedEntityId === 'charging'
        ? '光储充站下钻'
        : `${selectedBuilding?.code ?? ''} 楼宇详情`;

  return (
    <aside
      aria-label="实体下钻详情抽屉"
      className={`fixed right-3 top-[66px] bottom-[68px] w-[340px] max-w-[calc(100vw-24px)] z-30 flex flex-col rounded-2xl overflow-hidden transition-colors duration-500 pointer-events-auto select-none ${glassPanelClass}`}
    >
      {/* 顶部返回总览与关闭栏 */}
      <div className={`flex items-center justify-between px-3 py-2.5 border-b ${dividerClass}`}>
        <button
          type="button"
          onClick={() => selectEntity(null, true)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
            isDay
              ? 'bg-slate-100/90 hover:bg-slate-200/90 text-slate-700'
              : 'bg-white/10 hover:bg-white/15 text-slate-200'
          }`}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          返回总览
        </button>

        <span className={`text-[11px] font-bold tracking-tight ${isDay ? 'text-slate-700' : 'text-slate-200'}`}>
          {entityBadge}
        </span>

        <button
          type="button"
          onClick={() => selectEntity(null, false)}
          title="取消选中并收回 (Esc)"
          className={`p-1.5 rounded-lg transition-colors ${
            isDay
              ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800'
              : 'hover:bg-white/10 text-slate-400 hover:text-white'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 实体专属详情滚动区 */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto vpp-scrollbar px-3 py-2.5">
        {selectedEntityId === 'storage' ? (
          <StorageDetailView
            storage={telemetry.storage}
            simulatedHour={telemetry.simulatedHour}
            isDay={isDay}
          />
        ) : selectedEntityId === 'charging' ? (
          <ChargingDetailView
            charging={telemetry.charging}
            simulatedHour={telemetry.simulatedHour}
            isDay={isDay}
          />
        ) : selectedBuilding ? (
          <BuildingDetailView
            building={selectedBuilding}
            simulatedHour={telemetry.simulatedHour}
            isDay={isDay}
          />
        ) : null}
      </div>
    </aside>
  );
}

export default EntityDetailDrawer;
