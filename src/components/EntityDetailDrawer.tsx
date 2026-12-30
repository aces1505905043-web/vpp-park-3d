import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Activity,
  ArrowLeft,
  BatteryCharging,
  Building2,
  Car,
  CheckCircle2,
  Cpu,
  Factory,
  FlaskConical,
  Gauge,
  Leaf,
  PlugZap,
  ShieldCheck,
  Sun,
  Thermometer,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useParkStore } from '../store/useParkStore';
import type {
  BuildingTelemetry,
  ChargingPileStatus,
  ChargingStationTelemetry,
  EnergySourceMixKwh,
  PowerSourceMix,
  StorageMode,
  StorageStationTelemetry,
} from '../types/vpp';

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

    const ro = new ResizeObserver(() => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.resize();
      }
    });
    ro.observe(el);

    const handleWindowResize = () => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.resize();
      }
    };
    window.addEventListener('resize', handleWindowResize);

    return () => {
      window.removeEventListener('resize', handleWindowResize);
      ro.disconnect();
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
      }
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current || chartRef.current.isDisposed()) return;
    chartRef.current.setOption(option, { notMerge: true, lazyUpdate: true });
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

const BUILDING_CATEGORY_LABEL: Record<BuildingTelemetry['category'], string> = {
  office: '办公研发',
  service: '配套运维',
  lab: '科创实验',
  factory: '智能制造厂房',
};

const STORAGE_MODE_STYLE: Record<
  StorageMode,
  { badge: string; dot: string; accent: string }
> = {
  valley_charge: {
    badge: 'bg-sky-500/20 text-sky-500 border-sky-500/35',
    dot: 'bg-sky-500',
    accent: '#0ea5e9',
  },
  pv_surplus_charge: {
    badge: 'bg-amber-500/20 text-amber-500 border-amber-500/35',
    dot: 'bg-amber-500',
    accent: '#f59e0b',
  },
  peak_discharge: {
    badge: 'bg-emerald-500/20 text-emerald-500 border-emerald-500/35',
    dot: 'bg-emerald-500',
    accent: '#10b981',
  },
  vpp_dr_discharge: {
    badge: 'bg-orange-500/20 text-orange-500 border-orange-500/40',
    dot: 'bg-orange-500',
    accent: '#f97316',
  },
  standby: {
    badge: 'bg-slate-500/15 text-slate-400 border-slate-500/25',
    dot: 'bg-slate-400',
    accent: '#94a3b8',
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
            isDay
              ? 'bg-emerald-500/15 text-emerald-700'
              : 'bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {carbonOffsetPct !== undefined
            ? `绿电碳抵消 ${carbonOffsetPct.toFixed(1)}%`
            : `绿电占比 ${(sourceMix.greenRatio * 100).toFixed(1)}%`}
        </span>
      </div>

      {/* 三色堆叠实时溯源条 */}
      <div
        className={`h-2.5 rounded-full overflow-hidden flex ${
          isDay ? 'bg-slate-200/90' : 'bg-slate-800'
        }`}
      >
        <div
          className="bg-amber-400 transition-all duration-300"
          style={{
            width: `${pvPct}%`,
            backgroundImage: 'linear-gradient(to right, #fbbf24, #eab308)',
          }}
          title={`光伏直供 ${pvPct.toFixed(1)}%`}
        />
        <div
          className="bg-emerald-500 transition-all duration-300"
          style={{
            width: `${storagePct}%`,
            backgroundImage: 'linear-gradient(to right, #34d399, #14b8a6)',
          }}
          title={`地上储能 ${storagePct.toFixed(1)}%`}
        />
        <div
          className="bg-sky-500 transition-all duration-300"
          style={{
            width: `${gridPct}%`,
            backgroundImage: 'linear-gradient(to right, #0ea5e9, #3b82f6)',
          }}
          title={`市电补供 ${gridPct.toFixed(1)}%`}
        />
      </div>

      {/* 实时 kW 三源明细 */}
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
            地上储能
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

      {/* 今日累计 kWh 来源明细 */}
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

/** 形态 ①：单栋建筑详情 */
function BuildingDetailView({
  building,
  simulatedHour,
  isDay,
}: {
  building: BuildingTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleClass = isDay
    ? 'bg-slate-50/80 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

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
      animationDuration: 350,
      animationDurationUpdate: 200,
      grid: { top: 26, right: 10, bottom: 22, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.25)',
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 2,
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
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 18, 0, 0] },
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
              { offset: 0, color: 'rgba(245, 158, 11, 0.30)' },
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
              { offset: 0, color: 'rgba(59, 130, 246, 0.22)' },
              { offset: 1, color: 'rgba(59, 130, 246, 0.02)' },
            ]),
          },
          data: building.hourlyCurve.map((p) => p.loadKw),
        },
      ],
    };
  }, [building.hourlyCurve, isDay, simulatedHour]);

  const CategoryIcon =
    building.category === 'factory'
      ? Factory
      : building.category === 'lab'
      ? FlaskConical
      : Building2;

  return (
    <div className="space-y-3">
      {/* 建筑头部标识卡 */}
      <div className={`rounded-xl p-3 ${cardClass}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={
                isDay
                  ? { backgroundImage: 'linear-gradient(to bottom right, #0ea5e9, #2563eb)' }
                  : { backgroundImage: 'linear-gradient(to bottom right, rgba(14,165,233,0.3), rgba(37,99,235,0.25))' }
              }
              className={`w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-sm shrink-0 ${
                isDay
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-sky-500/25 text-sky-300 border border-sky-400/30'
              }`}
            >
              {building.code}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">{building.name}</h3>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md ${subtleClass} ${secondaryText}`}
                >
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
        </div>

        {building.isPeakShaving && (
          <div className="mt-2 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-orange-500/20 border border-orange-500/35 text-orange-500 text-[10px] font-semibold">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-ping" />
              VPP 协同削峰执行中
            </span>
            <span className="vpp-tabular">已压降 -{fmt(building.curtailedKw, 1)} kW</span>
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

      {/* 本栋用电来源实时溯源条（重点） */}
      <PowerSourceMixBlock
        title="本栋用电来源实时溯源"
        sourceMix={building.sourceMix}
        todaySourceKwh={building.todaySourceKwh}
        carbonOffsetPct={building.carbonOffsetPct}
        isDay={isDay}
      />

      {/* 24h 光伏发电 vs 用电负荷对比曲线 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            本栋 24h 光伏发电 vs 用电负荷
          </span>
          <span className={`text-[9px] ${mutedText}`}>虚线为当前时刻</span>
        </div>
        <DrawerEChart option={curveOption} height={148} />
      </div>

      {/* 分项能耗条 + VPP 可调能力 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold">分项用电负荷拆解</span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>
            VPP 上调 {fmt(building.upRegCapacityKw, 0)} / 下调 {fmt(building.downRegCapacityKw, 0)}{' '}
            kW
          </span>
        </div>

        {[
          {
            label: '暖通空调 HVAC',
            value: building.loadBreakdown.hvacKw,
            color: 'bg-cyan-500',
          },
          {
            label: '生产与工艺动力',
            value: building.loadBreakdown.productionKw,
            color: 'bg-indigo-500',
          },
          {
            label: '照明与办公插座',
            value: building.loadBreakdown.lightingKw,
            color: 'bg-amber-400',
          },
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
              <div
                className={`h-1.5 rounded-full overflow-hidden ${
                  isDay ? 'bg-slate-200' : 'bg-slate-800'
                }`}
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${item.color}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* 精简设备台账 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-sky-500" />
            光伏与配电设备台账
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
            <CheckCircle2 className="w-3 h-3" />
            健康 {building.equipment.healthScore.toFixed(1)}分
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>光伏组件规模</div>
            <div className="font-semibold vpp-tabular mt-0.5">
              {building.equipment.panelCount} 块 × {building.equipment.panelWattPeak}Wp
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>逆变器配置与效率</div>
            <div className="font-semibold vpp-tabular mt-0.5">
              {building.equipment.inverterCount} 台 · {building.inverterEfficiencyPct.toFixed(1)}%
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={mutedText}>逆变器型号</div>
            <div className="font-semibold truncate mt-0.5">
              {building.equipment.inverterModel}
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

/** 形态 ②：地上液冷储能集装箱站详情 */
function StorageDetailView({
  storage,
  isDay,
}: {
  storage: StorageStationTelemetry;
  isDay: boolean;
}) {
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

  // SVG 环形 SOC 仪表盘几何参数
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const clampedSoc = Math.max(0, Math.min(100, storage.socPct));
  const dashOffset = circumference * (1 - clampedSoc / 100);

  const touOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';

    return {
      animationDuration: 350,
      animationDurationUpdate: 200,
      grid: { top: 24, right: 10, bottom: 22, left: 36 },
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
          data: [
            storage.touStats.valleyChargeKwh,
            storage.touStats.flatChargeKwh,
            0,
            0,
          ],
        },
        {
          name: '放电量',
          type: 'bar',
          barWidth: 12,
          itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
          data: [
            0,
            storage.touStats.flatDischargeKwh,
            storage.touStats.peakDischargeKwh,
            storage.touStats.drDischargeKwh,
          ],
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
    <div className="space-y-3">
      {/* 站点头卡 */}
      <div className={`rounded-xl p-3 ${cardClass}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={
                isDay
                  ? { backgroundImage: 'linear-gradient(to bottom right, #10b981, #0d9488)' }
                  : { backgroundImage: 'linear-gradient(to bottom right, rgba(16,185,129,0.3), rgba(20,184,166,0.2))' }
              }
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isDay
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/30'
              }`}
            >
              <BatteryCharging className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">{storage.name}</h3>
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

      {/* SOC 实时环形仪表盘 + 电池绿电占比 */}
      <div className={`rounded-xl p-3 ${cardClass}`}>
        <div className="flex items-center gap-3">
          {/* SVG 环形表 */}
          <div className="relative w-[104px] h-[104px] shrink-0 flex items-center justify-center">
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
              <span className="text-xl font-extrabold vpp-tabular leading-tight">
                {storage.socPct.toFixed(1)}
                <span className="text-[10px] font-semibold">%</span>
              </span>
              <span className={`text-[9px] vpp-tabular ${mutedText}`}>
                {fmt(storage.usableEnergyKwh, 0)} kWh
              </span>
            </div>
          </div>

          {/* 右侧实时充放与绿电占比 */}
          <div className="flex-1 min-w-0 space-y-2">
            <div>
              <div className={`text-[10px] ${mutedText}`}>当前充放功率</div>
              <div
                className="text-sm font-bold vpp-tabular mt-0.5"
                style={{ color: modeStyle.accent }}
              >
                {powerActionLabel}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className={secondaryText}>电池绿电储能占比</span>
                <span className="font-bold vpp-tabular text-emerald-500">{greenPct}%</span>
              </div>
              <div
                className={`h-2 rounded-full overflow-hidden flex ${
                  isDay ? 'bg-slate-200' : 'bg-slate-800'
                }`}
              >
                <div
                  className="bg-emerald-500 transition-all duration-500"
                  style={{
                    width: `${greenPct}%`,
                    backgroundImage: 'linear-gradient(to right, #fbbf24, #10b981)',
                  }}
                />
                <div
                  className="bg-sky-500/80 transition-all duration-500"
                  style={{ width: `${gridPct}%` }}
                />
              </div>
              <div className={`flex justify-between text-[9px] vpp-tabular ${mutedText}`}>
                <span>余光绿电 {greenPct}%</span>
                <span>谷电市电 {gridPct}%</span>
              </div>
            </div>

            <div className={`flex items-center justify-between text-[10px] vpp-tabular ${mutedText}`}>
              <span>综合往返效率</span>
              <span className="font-semibold text-emerald-500">
                {storage.efficiencyPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 今日余光入储 vs 谷电充电 vs 放电量 */}
      <div className="grid grid-cols-3 gap-2">
        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>今日余光入储</div>
          <div className="mt-1 text-sm font-bold vpp-tabular text-amber-500">
            {fmt(storage.pvSurplusChargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>

        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>市电谷电蓄能</div>
          <div className="mt-1 text-sm font-bold vpp-tabular text-sky-500">
            {fmt(storage.gridValleyChargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>

        <div className={`rounded-xl p-2 ${cardClass}`}>
          <div className={`text-[9px] ${mutedText}`}>今日累计放电</div>
          <div className="mt-1 text-sm font-bold vpp-tabular text-emerald-500">
            {fmt(storage.totalDischargeKwh, 0)}
          </div>
          <div className={`text-[9px] ${mutedText}`}>kWh</div>
        </div>
      </div>

      {/* 峰/平/谷分时充放对比 + 今日套利核算 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-emerald-500" />
            峰/平/谷充放与套利核算
          </span>
        </div>

        <DrawerEChart option={touOption} height={132} />

        <div className="grid grid-cols-3 gap-1.5 pt-1">
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={`text-[9px] ${mutedText}`}>今日充电成本</div>
            <div className="text-xs font-bold vpp-tabular text-sky-500 mt-0.5">
              ¥{fmt(storage.todayChargeCostYuan, 1)}
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleClass}`}>
            <div className={`text-[9px] ${mutedText}`}>今日放电收益</div>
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

      {/* 6 台液冷储能舱健康诊断矩阵 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-cyan-500" />
            6 台液冷储能舱健康诊断矩阵
          </span>
          <span className={`text-[10px] vpp-tabular ${mutedText}`}>温差 ≤ 2.5℃</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {storage.containers.map((c) => {
            const isWarn = c.status === 'fault' || c.tempC > 34 || c.sohPct < 96;
            const statusDot =
              c.status === 'fault'
                ? 'bg-rose-500'
                : isWarn
                ? 'bg-amber-400'
                : 'bg-emerald-500';
            const statusText =
              c.status === 'charging'
                ? '充电'
                : c.status === 'discharging'
                ? '放电'
                : c.status === 'fault'
                ? '告警'
                : '待机';

            return (
              <div key={c.id} className={`rounded-lg p-2 space-y-1 ${subtleClass}`}>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold vpp-tabular flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${statusDot}`} />
                    {c.id}
                  </span>
                  <span className={`text-[9px] ${mutedText}`}>{statusText}</span>
                </div>

                {/* SOC 条 */}
                <div
                  className={`h-1.5 rounded-full overflow-hidden ${
                    isDay ? 'bg-slate-200' : 'bg-slate-800'
                  }`}
                >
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
                  <span className="inline-flex items-center gap-0.5 text-amber-500">
                    <Thermometer className="w-2.5 h-2.5" />
                    {c.tempC.toFixed(1)}℃
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* PCS 与储能台账 */}
      <div className={`rounded-xl p-2.5 space-y-1.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            PCS 构网变流与设备台账
          </span>
          <span className="text-[10px] font-semibold text-emerald-500 vpp-tabular">
            健康 {storage.equipment.healthScore.toFixed(1)}分
          </span>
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

/** 形态 ③：光储充一体化广场详情 */
function ChargingDetailView({
  charging,
  simulatedHour,
  isDay,
}: {
  charging: ChargingStationTelemetry;
  simulatedHour: number;
  isDay: boolean;
}) {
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

  const trendOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';
    const currentIdx = Math.min(23, Math.max(0, Math.floor(simulatedHour)));

    return {
      animationDuration: 350,
      animationDurationUpdate: 200,
      grid: { top: 26, right: 10, bottom: 22, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: isDay ? '#cbd5e1' : 'rgba(148,163,184,0.25)',
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 2,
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
    <div className="space-y-3">
      {/* 站点头卡 */}
      <div className={`rounded-xl p-3 ${cardClass}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              style={
                isDay
                  ? { backgroundImage: 'linear-gradient(to bottom right, #06b6d4, #0284c7)' }
                  : { backgroundImage: 'linear-gradient(to bottom right, rgba(6,182,212,0.3), rgba(14,165,233,0.2))' }
              }
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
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
                {charging.dcCount} 直流120kW + {charging.acCount} 交流40kW · 车棚光伏{' '}
                {charging.canopyPvKwp} kWp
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
            {charging.throttledPiles > 0
              ? `其中 ${charging.throttledPiles} 桩有序降载`
              : `有序可调 ${fmt(charging.upRegCapacityKw, 0)} kW`}
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>今日累计充电量</div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-lg font-bold vpp-tabular">
              {fmt(charging.todayChargeKwh, 0)}
            </span>
            <span className={`text-[10px] ${mutedText}`}>kWh</span>
          </div>
          <div className="text-[9px] mt-0.5 vpp-tabular text-amber-500 font-medium">
            光伏直供占比 {(charging.pvDirectRatio * 100).toFixed(1)}%
          </div>
        </div>

        <div className={`rounded-xl p-2.5 ${cardClass}`}>
          <div className={`text-[10px] ${mutedText}`}>今日充电服务收益</div>
          <div className="mt-1 flex items-baseline gap-0.5">
            <span className="text-xs font-semibold text-amber-500">¥</span>
            <span className="text-lg font-bold vpp-tabular text-amber-500">
              {fmt(charging.todayServiceRevenueYuan, 1)}
            </span>
          </div>
          <div className={`text-[9px] mt-0.5 ${mutedText}`}>含绿电优先充电引导</div>
        </div>
      </div>

      {/* 充电用电来源溯源 */}
      <PowerSourceMixBlock
        title="充电用电来源实时溯源"
        sourceMix={charging.sourceMix}
        todaySourceKwh={charging.todaySourceKwh}
        isDay={isDay}
      />

      {/* 12 车位实时矩阵 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-cyan-500" />
            12 车位实时监测矩阵
          </span>
          <div
            className={`inline-flex rounded-lg p-0.5 text-[9px] font-semibold ${
              isDay ? 'bg-slate-200/75' : 'bg-slate-900/70'
            }`}
          >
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

            return (
              <div
                key={pile.id}
                className={`rounded-lg p-2 space-y-1 transition-colors ${subtleClass}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-bold vpp-tabular flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                    {pile.id}
                    <span className={`text-[8px] font-normal ${mutedText}`}>
                      {pile.ratedPowerKw}kW
                    </span>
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

                    {/* 车辆 SOC 进度条 */}
                    <div className="space-y-0.5">
                      <div
                        className={`h-1.5 rounded-full overflow-hidden ${
                          isDay ? 'bg-slate-200' : 'bg-slate-800'
                        }`}
                      >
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
                      <div
                        className={`flex items-center justify-between text-[8px] vpp-tabular ${mutedText}`}
                      >
                        <span>
                          SOC {Math.round(soc)}% → {pile.targetSoc ?? 90}%
                        </span>
                        <span>
                          {pile.remainingMinutes > 0
                            ? `剩 ${pile.remainingMinutes}m`
                            : '已充满'}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className={`text-[9px] py-1.5 ${mutedText}`}>
                    {pile.status === 'reserved'
                      ? '已通过小程序预约锁定'
                      : '车位空闲 · 支持即插即充'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 今日充电功率趋势小图 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-sky-500" />
            今日充电功率趋势
          </span>
          <span className={`text-[9px] ${mutedText}`}>24h 曲线</span>
        </div>
        <DrawerEChart option={trendOption} height={138} />
      </div>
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
      ? '储能资产下钻'
      : selectedEntityId === 'charging'
      ? '光储充站下钻'
      : `${selectedBuilding?.code ?? ''} 楼宇详情`;

  return (
    <aside
      aria-label="实体下钻详情抽屉"
      className={`fixed right-3 top-[68px] bottom-[68px] w-[348px] max-w-[calc(100vw-24px)] z-30 flex flex-col rounded-2xl overflow-hidden transition-colors duration-500 pointer-events-auto ${glassPanelClass}`}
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

        <span
          className={`text-[11px] font-bold tracking-tight ${
            isDay ? 'text-slate-700' : 'text-slate-200'
          }`}
        >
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
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto vpp-scrollbar px-3 py-3"
      >
        {selectedEntityId === 'storage' ? (
          <StorageDetailView storage={telemetry.storage} isDay={isDay} />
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
