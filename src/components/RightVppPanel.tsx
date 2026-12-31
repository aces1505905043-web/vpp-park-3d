import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Award,
  BatteryCharging,
  Building2,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Coins,
  Factory,
  Flame,
  Gauge,
  Leaf,
  Play,
  PlugZap,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Trees,
  X,
  Zap,
} from 'lucide-react';
import {
  CARBON_CONFIG,
  PCC_STATION_CONFIG,
  TOTAL_PARK_PV_KWP,
  TOTAL_ROOFTOP_PV_KWP,
} from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type {
  DemandResponseStage,
  LedgerPeriodKey,
  ParkDispatchStrategy,
  ParkTelemetrySnapshot,
  RightPanelTab,
} from '../types/vpp';
import { ScrollableTabBar, type ScrollableTabItem } from './ScrollableTabBar';

interface MiniEChartProps {
  option: echarts.EChartsOption;
  height: number;
  className?: string;
}

function MiniEChart({ option, height, className }: MiniEChartProps) {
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

const DR_STEPS: { key: DemandResponseStage; stepNo: string; shortLabel: string }[] = [
  { key: 'invited', stepNo: '①', shortLabel: '邀约' },
  { key: 'declared', stepNo: '②', shortLabel: '申报' },
  { key: 'cleared', stepNo: '③', shortLabel: '出清' },
  { key: 'executing', stepNo: '④', shortLabel: '监控' },
  { key: 'settled', stepNo: '⑤', shortLabel: '结算' },
];

const STAGE_ORDER: Record<DemandResponseStage, number> = {
  idle: 0,
  invited: 1,
  declared: 2,
  cleared: 3,
  executing: 4,
  settled: 5,
};

const STRATEGY_OPTIONS: {
  id: ParkDispatchStrategy;
  label: string;
  desc: string;
  accent: string;
}[] = [
  { id: 'tou_arbitrage', label: '峰谷套利', desc: '谷充峰放最大化套利', accent: 'emerald' },
  { id: 'zero_carbon_first', label: '零碳绿电优先', desc: '优先消纳余光减碳', accent: 'amber' },
  { id: 'demand_guard', label: '防超需量保护', desc: '严守主变需量红线', accent: 'sky' },
  { id: 'manual_coordinated', label: '手动协同调度', desc: '按需下发削峰目标', accent: 'orange' },
];

function formatNumber(n: number, digits: number = 1): string {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatYuanSmart(yuan: number, period: LedgerPeriodKey): string {
  if (period === 'year' && Math.abs(yuan) >= 10000) {
    return `${(yuan / 10000).toFixed(2)}万`;
  }
  return formatNumber(yuan, period === 'today' ? 1 : 0);
}

/** ==================== TAB 1: VPP 调度 ==================== */
function DispatchTabContent({
  telemetry,
  isDay,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDay: boolean;
}) {
  const selectEntity = useParkStore((s) => s.selectEntity);
  const vppControls = useParkStore((s) => s.vppControls);
  const setDispatchStrategy = useParkStore((s) => s.setDispatchStrategy);
  const setDemandLimitKw = useParkStore((s) => s.setDemandLimitKw);
  const setManualPeakShaveKw = useParkStore((s) => s.setManualPeakShaveKw);
  const resetAllControls = useParkStore((s) => s.resetAllControls);

  const triggerDrInvite = useParkStore((s) => s.triggerDrInvite);
  const submitDrBid = useParkStore((s) => s.submitDrBid);
  const clearDrMarket = useParkStore((s) => s.clearDrMarket);
  const startDrExecution = useParkStore((s) => s.startDrExecution);
  const settleDrEvent = useParkStore((s) => s.settleDrEvent);
  const resetDr = useParkStore((s) => s.resetDr);

  const [manualDraftKw, setManualDraftKw] = useState<number>(
    vppControls.manualPeakShaveKw > 0 ? vppControls.manualPeakShaveKw : 480
  );

  useEffect(() => {
    if (vppControls.manualPeakShaveKw > 0) {
      setManualDraftKw(vppControls.manualPeakShaveKw);
    }
  }, [vppControls.manualPeakShaveKw]);

  const { dr, vppAggregation, gridQuality } = telemetry;

  const hasManualOverride =
    vppControls.strategy !== 'tou_arbitrage' ||
    vppControls.demandLimitKw !== PCC_STATION_CONFIG.defaultDemandLimitKw ||
    vppControls.storageControlMode === 'manual' ||
    vppControls.chargingMode !== 'fast_full' ||
    Object.values(vppControls.buildingFlexCurtailMap).some(Boolean);

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleCardClass = isDay
    ? 'bg-slate-50/75 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

  const drChartOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipBorder = isDay ? '#cbd5e1' : 'rgba(148, 163, 184, 0.25)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';
    const activeStroke = dr.stage === 'executing' ? '#f97316' : '#10b981';

    return {
      animationDuration: 300,
      animationDurationUpdate: 180,
      grid: { top: 26, right: 10, bottom: 20, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          if (!list.length) return '';
          const first = list[0] as { axisValueLabel?: string; dataIndex?: number };
          const idx = first.dataIndex ?? 0;
          const baseVal = dr.baselineSeries[idx] ?? 0;
          const actVal = dr.actualSeries[idx] ?? baseVal;
          const shaved = Math.max(0, Math.round(baseVal - actVal));
          return [
            `<div style="font-weight:600;margin-bottom:4px;">${first.axisValueLabel ?? ''} 削峰断面</div>`,
            `<div>基线负荷：<b style="font-variant-numeric:tabular-nums">${baseVal.toFixed(0)} kW</b></div>`,
            `<div>实测响应：<b style="color:${activeStroke};font-variant-numeric:tabular-nums">${actVal.toFixed(0)} kW</b></div>`,
            `<div style="margin-top:2px;color:#10b981">削峰差额：<b>-${shaved} kW</b></div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: axisLabelColor, fontSize: 10 },
        data: ['基线负荷', '实测响应负荷'],
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: dr.timeLabels,
        axisLine: { lineStyle: { color: splitLineColor } },
        axisLabel: { color: axisLabelColor, fontSize: 9, interval: 2 },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        name: 'kW',
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 18, 0, 0] },
        min: (val) => Math.max(0, Math.floor((val.min - 180) / 100) * 100),
        splitNumber: 3,
        axisLabel: { color: axisLabelColor, fontSize: 9 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: '基线负荷',
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { width: 1.8, type: 'dashed', color: isDay ? '#64748b' : '#94a3b8' },
          data: dr.baselineSeries,
        },
        {
          name: '实测响应负荷',
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 4,
          itemStyle: { color: activeStroke },
          lineStyle: { width: 2.2, color: activeStroke },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              {
                offset: 0,
                color:
                  dr.stage === 'executing'
                    ? 'rgba(249, 115, 22, 0.28)'
                    : 'rgba(16, 185, 129, 0.24)',
              },
              { offset: 1, color: 'rgba(16, 185, 129, 0.02)' },
            ]),
          },
          data: dr.actualSeries,
        },
      ],
    };
  }, [dr.actualSeries, dr.baselineSeries, dr.stage, dr.timeLabels, isDay]);

  const directControlKw = vppAggregation.fastStorageUpKw + vppAggregation.chargingFlexUpKw;
  const hourlyBuildingsCount = telemetry.buildings.filter((b) => b.responseTier === 'hourly').length;
  const dayAheadBuildingsCount = telemetry.buildings.filter((b) => b.responseTier === 'day_ahead').length;
  const pvUtilizationPct =
    TOTAL_PARK_PV_KWP > 0 ? Math.min(100, (telemetry.totalPvKw / TOTAL_PARK_PV_KWP) * 100) : 0;

  const currentStageIndex = STAGE_ORDER[dr.stage];
  const breakdownTotal = Math.max(
    1,
    dr.breakdown.storageKw + dr.breakdown.chargingKw + dr.breakdown.buildingsKw
  );

  const manualBd = vppControls.manualDispatchBreakdown;
  const manualTotal = Math.max(1, manualBd.storageKw + manualBd.chargingKw + manualBd.buildingsKw);

  const renderDrPrimaryAction = () => {
    switch (dr.stage) {
      case 'idle':
        return (
          <button
            type="button"
            onClick={() => triggerDrInvite(680)}
            style={{ backgroundImage: 'linear-gradient(to right, #f59e0b, #f97316)' }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-amber-500 hover:brightness-110 shadow-md shadow-orange-500/25 transition-all active:scale-[0.98]"
          >
            <Radio className="w-3.5 h-3.5" />
            接收电网削峰邀约
          </button>
        );
      case 'invited':
        return (
          <button
            type="button"
            onClick={() => submitDrBid()}
            style={{ backgroundImage: 'linear-gradient(to right, #0ea5e9, #2563eb)' }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-sky-600 hover:brightness-110 shadow-md shadow-sky-500/25 transition-all active:scale-[0.98]"
          >
            <Send className="w-3.5 h-3.5" />
            聚合一键申报
          </button>
        );
      case 'declared':
        return (
          <button
            type="button"
            onClick={() => clearDrMarket()}
            style={{ backgroundImage: 'linear-gradient(to right, #6366f1, #7c3aed)' }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:brightness-110 shadow-md shadow-indigo-500/25 transition-all active:scale-[0.98]"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            模拟出清中标
          </button>
        );
      case 'cleared':
        return (
          <button
            type="button"
            onClick={() => startDrExecution()}
            style={{ backgroundImage: 'linear-gradient(to right, #f97316, #f43f5e)' }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-orange-500 hover:brightness-110 shadow-md shadow-orange-500/30 transition-all active:scale-[0.98]"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            启动 3D 协同响应
          </button>
        );
      case 'executing':
        return (
          <button
            type="button"
            onClick={() => settleDrEvent()}
            style={{ backgroundImage: 'linear-gradient(to right, #10b981, #0d9488)' }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:brightness-110 shadow-md shadow-emerald-500/30 transition-all active:scale-[0.98]"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            结算本次收益
          </button>
        );
      case 'settled':
        return (
          <button
            type="button"
            onClick={() => resetDr()}
            className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-[0.98] ${
              isDay
                ? 'bg-slate-800 hover:bg-slate-700 text-white shadow-sm'
                : 'bg-slate-700 hover:bg-slate-600 text-white border border-white/10'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            重置演练
          </button>
        );
    }
  };

  return (
    <>
      {/* 顶部紧凑 EMS 优先级仲裁生效说明 + 恢复自动策略 */}
      <div
        className={`rounded-xl p-2.5 space-y-1.5 border ${
          vppControls.arbitrationPriority <= 3
            ? isDay
              ? 'bg-amber-50/85 border-amber-300/80'
              : 'bg-amber-500/15 border-amber-400/35'
            : cardClass
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold vpp-tabular shrink-0 ${
                vppControls.arbitrationPriority <= 2
                  ? 'bg-rose-500 text-white'
                  : vppControls.arbitrationPriority <= 4
                    ? 'bg-amber-500 text-white'
                    : 'bg-emerald-500 text-white'
              }`}
            >
              P{vppControls.arbitrationPriority}
            </span>
            <span className="text-[11px] font-bold truncate">{vppControls.arbitrationLabel}</span>
          </div>

          <button
            type="button"
            onClick={() => resetAllControls()}
            disabled={!hasManualOverride}
            className={`inline-flex items-center gap-1 h-6 px-2 rounded-lg text-[10px] font-semibold shrink-0 transition-all ${
              hasManualOverride
                ? isDay
                  ? 'bg-sky-500 text-white hover:bg-sky-600 shadow-sm'
                  : 'bg-sky-500/90 text-white hover:bg-sky-400 shadow-sm'
                : isDay
                  ? 'bg-slate-200/70 text-slate-400 cursor-not-allowed'
                  : 'bg-white/5 text-slate-500 cursor-not-allowed'
            }`}
            title="清除所有手动覆盖策略，恢复自动经济调度"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            恢复自动策略
          </button>
        </div>
        <p className={`text-[10px] leading-snug ${secondaryText}`}>
          {vppControls.arbitrationReason}
        </p>
      </div>

      {/* 全园运行策略 4 选 1 遥控卡 */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-sky-500" />
            全园运行策略遥控
          </span>
          <span className={`text-[10px] font-medium ${mutedText}`}>
            当前：{vppControls.strategyLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {STRATEGY_OPTIONS.map((opt) => {
            const active = vppControls.strategy === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDispatchStrategy(opt.id)}
                className={`text-left rounded-lg px-2 py-1.5 border transition-all ${
                  active
                    ? isDay
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-sky-500/90 text-white border-sky-400 shadow-sm'
                    : isDay
                      ? 'bg-slate-50/80 text-slate-700 border-slate-200/80 hover:border-sky-300'
                      : 'bg-slate-950/45 text-slate-200 border-white/10 hover:border-sky-400/40'
                }`}
              >
                <div className="text-[11px] font-bold leading-tight">{opt.label}</div>
                <div
                  className={`text-[9px] mt-0.5 truncate ${
                    active ? 'text-white/80' : mutedText
                  }`}
                >
                  {opt.desc}
                </div>
              </button>
            );
          })}
        </div>

        {/* 选中「防超需量保护」时展开主变需量红线滑块 */}
        {vppControls.strategy === 'demand_guard' && (
          <div className={`rounded-lg p-2 space-y-1.5 ${subtleCardClass}`}>
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold flex items-center gap-1 text-sky-500">
                <Gauge className="w-3 h-3" />
                主变需量红线阈值
              </span>
              <span className="font-bold vpp-tabular text-sky-500">
                {vppControls.demandLimitKw} kW
              </span>
            </div>
            <input
              type="range"
              min={1600}
              max={3800}
              step={50}
              value={Math.min(3800, Math.max(1600, vppControls.demandLimitKw))}
              onChange={(e) => setDemandLimitKw(Number(e.target.value))}
              aria-label="主变需量红线滑块"
              className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-sky-500 bg-slate-400/30"
            />
            <div className={`flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
              <span>1600 kW</span>
              <span>
                当前买电 {telemetry.gridImportKw.toFixed(0)} kW · 裕度{' '}
                <b className={gridQuality.demandHeadroomKw < 250 ? 'text-rose-500' : 'text-emerald-500'}>
                  {gridQuality.demandHeadroomKw.toFixed(0)} kW
                </b>
              </span>
              <span>3800 kW</span>
            </div>
          </div>
        )}

        {/* 选中「手动协同调度」时展开目标削峰输入/滑块 + 一键下发 + 三类资源拆解 */}
        {vppControls.strategy === 'manual_coordinated' && (
          <div className={`rounded-lg p-2 space-y-2 ${subtleCardClass}`}>
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-semibold text-orange-500">目标削峰指令 (kW)</span>
              <span className="text-[9px] vpp-tabular text-emerald-500 font-semibold">
                已下发：{vppControls.manualPeakShaveKw} kW
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="range"
                min={0}
                max={1400}
                step={20}
                value={manualDraftKw}
                onChange={(e) => setManualDraftKw(Number(e.target.value))}
                aria-label="手动协同目标削峰滑块"
                className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer accent-orange-500 bg-slate-400/30"
              />
              <input
                type="number"
                min={0}
                max={1400}
                step={20}
                value={manualDraftKw}
                onChange={(e) =>
                  setManualDraftKw(Math.min(1400, Math.max(0, Number(e.target.value) || 0)))
                }
                aria-label="目标削峰数值输入"
                className={`w-14 h-6 px-1.5 rounded-md text-[11px] font-bold vpp-tabular text-right border outline-none ${
                  isDay
                    ? 'bg-white border-slate-300 text-slate-800'
                    : 'bg-slate-900 border-white/15 text-slate-100'
                }`}
              />
              <button
                type="button"
                onClick={() => setManualPeakShaveKw(manualDraftKw)}
                className="h-6 px-2.5 rounded-md text-[10px] font-semibold bg-orange-500 hover:bg-orange-400 text-white shadow-sm whitespace-nowrap shrink-0 transition-colors"
              >
                下发
              </button>
            </div>

            {/* 按优先级实时分配拆解：液冷储能 -> 有序充电 -> 柔性楼宇 */}
            <div className="space-y-1 pt-0.5">
              <div className={`flex items-center justify-between text-[9px] ${mutedText}`}>
                <span>优先级拆解（储能 → 充电 → 楼宇）</span>
                <span className="vpp-tabular">
                  合计 {Math.round(manualBd.storageKw + manualBd.chargingKw + manualBd.buildingsKw)} kW
                </span>
              </div>
              <div className={`h-1.5 rounded-full overflow-hidden flex ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
                <div
                  className="bg-emerald-500 transition-all duration-300"
                  style={{ width: `${(manualBd.storageKw / manualTotal) * 100}%` }}
                />
                <div
                  className="bg-cyan-500 transition-all duration-300"
                  style={{ width: `${(manualBd.chargingKw / manualTotal) * 100}%` }}
                />
                <div
                  className="bg-amber-500 transition-all duration-300"
                  style={{ width: `${(manualBd.buildingsKw / manualTotal) * 100}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-1 text-[9px] vpp-tabular text-center">
                <span className="text-emerald-500 font-semibold">
                  储能 {Math.round(manualBd.storageKw)}kW
                </span>
                <span className="text-cyan-500 font-semibold">
                  充电 {Math.round(manualBd.chargingKw)}kW
                </span>
                <span className="text-amber-500 font-semibold">
                  楼宇 {Math.round(manualBd.buildingsKw)}kW
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 全园上下调可调容量总览条 */}
      <div className={`rounded-xl p-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            全园聚合可调能力
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
              dr.stage === 'executing'
                ? 'bg-orange-500/20 text-orange-500'
                : isDay
                  ? 'bg-emerald-500/15 text-emerald-700'
                  : 'bg-emerald-500/20 text-emerald-300'
            }`}
          >
            {dr.stage === 'executing'
              ? `协同削峰 -${formatNumber(vppAggregation.activeResponseKw, 0)} kW`
              : '聚合在线 · 就绪'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
            <div className={`text-[10px] ${mutedText}`}>可上调（削峰）</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-base font-bold vpp-tabular text-emerald-500">
                {formatNumber(vppAggregation.totalUpRegKw, 0)}
              </span>
              <span className={`text-[10px] ${mutedText}`}>kW</span>
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
            <div className={`text-[10px] ${mutedText}`}>可下调（填谷）</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-base font-bold vpp-tabular text-sky-500">
                {formatNumber(vppAggregation.totalDownRegKw, 0)}
              </span>
              <span className={`text-[10px] ${mutedText}`}>kW</span>
            </div>
          </div>
        </div>
      </div>

      {/* 四级 VPP 聚合资源池 */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => selectEntity('storage')}
          className={`text-left rounded-xl p-2 transition-all hover:scale-[1.01] ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
              <BatteryCharging className="w-3 h-3" />
              直控型
            </span>
            <span className={`text-[9px] px-1 rounded ${isDay ? 'bg-emerald-500/10 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'}`}>
              秒级
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-sm font-bold vpp-tabular">{formatNumber(directControlKw, 0)}</span>
            <span className={`text-[9px] ${mutedText}`}>kW</span>
          </div>
          <p className={`mt-0.5 text-[9px] truncate ${mutedText}`}>
            液冷储能 {Math.round(vppAggregation.fastStorageUpKw)} + 充电 {Math.round(vppAggregation.chargingFlexUpKw)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectEntity('b1')}
          className={`text-left rounded-xl p-2 transition-all hover:scale-[1.01] ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-500">
              <Building2 className="w-3 h-3" />
              小时响应
            </span>
            <span className={`text-[9px] px-1 rounded ${isDay ? 'bg-sky-500/10 text-sky-700' : 'bg-sky-500/20 text-sky-300'}`}>
              {hourlyBuildingsCount}栋
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-sm font-bold vpp-tabular">{formatNumber(vppAggregation.hourlyTierUpKw, 0)}</span>
            <span className={`text-[9px] ${mutedText}`}>kW</span>
          </div>
          <p className={`mt-0.5 text-[9px] truncate ${mutedText}`}>1#～3# 空调柔性负荷</p>
        </button>

        <button
          type="button"
          onClick={() => selectEntity('b8')}
          className={`text-left rounded-xl p-2 transition-all hover:scale-[1.01] ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-violet-500">
              <Factory className="w-3 h-3" />
              日前邀约
            </span>
            <span className={`text-[9px] px-1 rounded ${isDay ? 'bg-violet-500/10 text-violet-700' : 'bg-violet-500/20 text-violet-300'}`}>
              {dayAheadBuildingsCount}厂房
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-sm font-bold vpp-tabular">{formatNumber(vppAggregation.dayAheadTierUpKw, 0)}</span>
            <span className={`text-[9px] ${mutedText}`}>kW</span>
          </div>
          <p className={`mt-0.5 text-[9px] truncate ${mutedText}`}>4#～8# 产线错峰负荷</p>
        </button>

        <button
          type="button"
          onClick={() => selectEntity('charging')}
          className={`text-left rounded-xl p-2 transition-all hover:scale-[1.01] ${cardClass}`}
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-500">
              <Sun className="w-3 h-3" />
              发电光伏
            </span>
            <span className={`text-[9px] px-1 rounded vpp-tabular ${isDay ? 'bg-amber-500/15 text-amber-700' : 'bg-amber-500/20 text-amber-300'}`}>
              {(TOTAL_ROOFTOP_PV_KWP / 1000).toFixed(2)}MWp
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="text-sm font-bold vpp-tabular text-amber-500">
              {formatNumber(telemetry.totalPvKw, 0)}
            </span>
            <span className={`text-[9px] ${mutedText}`}>kW</span>
          </div>
          <p className={`mt-0.5 text-[9px] truncate ${mutedText}`}>
            屋顶 + 车棚 · 出力 {pvUtilizationPct.toFixed(0)}%
          </p>
        </button>
      </div>

      {/* DR 五步全闭环交互演练面板（含 OpenADR 3.0 协议徽标） */}
      <div className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-start justify-between gap-1.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Flame
                className={`w-3.5 h-3.5 shrink-0 ${
                  dr.stage === 'executing' ? 'text-orange-500 animate-pulse' : 'text-amber-500'
                }`}
              />
              <span className="text-xs font-bold">需求响应（DR）五步闭环</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border leading-none ${
                  isDay
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-indigo-500/20 text-indigo-300 border-indigo-400/35'
                }`}
              >
                {dr.protocol}
              </span>
            </div>
            <p className={`text-[10px] mt-0.5 truncate ${mutedText}`}>
              {dr.eventId} · {dr.windowLabel}
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] px-2 py-0.5 rounded-full font-semibold ${
              dr.stage === 'executing'
                ? 'bg-orange-500/20 text-orange-500 border border-orange-500/30'
                : dr.stage === 'settled'
                  ? 'bg-emerald-500/20 text-emerald-500 border border-emerald-500/30'
                  : dr.stage === 'idle'
                    ? isDay
                      ? 'bg-slate-200/80 text-slate-600'
                      : 'bg-slate-700/80 text-slate-300'
                    : 'bg-sky-500/20 text-sky-500 border border-sky-500/30'
            }`}
          >
            {dr.stageLabel}
          </span>
        </div>

        {/* 5 步步骤条 */}
        <div className="grid grid-cols-5 gap-1">
          {DR_STEPS.map((step, idx) => {
            const stepOrder = idx + 1;
            const isDone = currentStageIndex > stepOrder || dr.stage === 'settled';
            const isCurrent = currentStageIndex === stepOrder && dr.stage !== 'settled';
            return (
              <div
                key={step.key}
                className={`flex flex-col items-center py-1 px-1 rounded-lg border text-center transition-all ${
                  isCurrent
                    ? dr.stage === 'executing'
                      ? 'bg-orange-500/20 border-orange-500/60 text-orange-500'
                      : 'bg-sky-500/15 border-sky-500/60 text-sky-500'
                    : isDone
                      ? isDay
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-700'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : isDay
                        ? 'bg-slate-100/80 border-slate-200/80 text-slate-400'
                        : 'bg-slate-900/50 border-white/5 text-slate-500'
                }`}
              >
                <span className="text-[11px] font-bold leading-none">{step.stepNo}</span>
                <span className="text-[9px] font-medium mt-1 leading-none">{step.shortLabel}</span>
              </div>
            );
          })}
        </div>

        {/* 一键推进操作按钮组 */}
        <div className="flex items-center gap-2">
          {renderDrPrimaryAction()}
          {dr.stage !== 'idle' && dr.stage !== 'settled' && (
            <button
              type="button"
              onClick={() => resetDr()}
              title="重置演练"
              className={`p-2 rounded-xl border transition-colors ${
                isDay
                  ? 'bg-white/80 hover:bg-slate-100 border-slate-200 text-slate-600'
                  : 'bg-slate-800/80 hover:bg-slate-700 border-white/10 text-slate-300'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {(dr.stage === 'executing' || dr.stage === 'settled') && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span className={`flex items-center gap-1 ${secondaryText}`}>
                <Clock className="w-3 h-3 text-orange-500" />
                {dr.stage === 'settled' ? '本轮削峰窗口已完成' : '3D 协同削峰执行进度'}
              </span>
              <span className="font-semibold vpp-tabular text-orange-500">
                {dr.executionProgressPct.toFixed(0)}%
              </span>
            </div>
            <div className={`h-1.5 rounded-full overflow-hidden ${isDay ? 'bg-slate-200' : 'bg-slate-700/80'}`}>
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  dr.stage === 'settled' ? 'bg-emerald-500' : 'bg-orange-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(4, dr.executionProgressPct))}%` }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5">
          <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
            <div className={`text-[9px] ${mutedText}`}>{dr.stage === 'idle' ? '参考邀约' : '申报 / 出清'}</div>
            <div className="text-[11px] font-bold vpp-tabular mt-0.5">
              {dr.stage === 'idle'
                ? `${dr.targetReductionKw} kW`
                : `${Math.round(dr.declaredKw)} / ${Math.round(dr.clearedKw)}`}
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
            <div className={`text-[9px] ${mutedText}`}>实测削峰</div>
            <div className="text-[11px] font-bold vpp-tabular mt-0.5 text-orange-500">
              {formatNumber(dr.actualReductionKw, 0)} <span className="text-[9px] font-normal">kW</span>
            </div>
          </div>
          <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
            <div className={`text-[9px] ${mutedText}`}>达成率</div>
            <div className="text-[11px] font-bold vpp-tabular mt-0.5 text-emerald-500">
              {dr.achievementPct > 0 ? `${dr.achievementPct.toFixed(1)}%` : '--'}
            </div>
          </div>
        </div>

        <div
          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 ${
            isDay
              ? 'bg-amber-50/90 border border-amber-200/80'
              : 'bg-amber-500/10 border border-amber-400/20'
          }`}
        >
          <span className={`text-[10px] ${isDay ? 'text-amber-800' : 'text-amber-200'}`}>
            {dr.stage === 'settled' ? '已确认补贴收益' : '预计削峰补贴'}（¥{dr.subsidyPriceYuanPerKwh.toFixed(2)}/kWh）
          </span>
          <span className="text-xs font-bold vpp-tabular text-amber-500">
            ¥{formatNumber(dr.estimatedRevenueYuan, 1)}
          </span>
        </div>

        {/* 资源贡献拆解 */}
        <div className="space-y-1.5">
          <div className={`h-2 rounded-full overflow-hidden flex ${isDay ? 'bg-slate-200/90' : 'bg-slate-800'}`}>
            <div
              className="bg-emerald-500 transition-all duration-300"
              style={{ width: `${dr.stage === 'idle' ? 0 : (dr.breakdown.storageKw / breakdownTotal) * 100}%` }}
            />
            <div
              className="bg-sky-500 transition-all duration-300"
              style={{ width: `${dr.stage === 'idle' ? 0 : (dr.breakdown.chargingKw / breakdownTotal) * 100}%` }}
            />
            <div
              className="bg-amber-500 transition-all duration-300"
              style={{ width: `${dr.stage === 'idle' ? 0 : (dr.breakdown.buildingsKw / breakdownTotal) * 100}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => selectEntity('storage')}
              className={`flex items-center justify-between px-1.5 py-1 rounded-md transition-colors ${subtleCardClass} hover:border-emerald-400/50`}
            >
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                液冷储能
              </span>
              <span className="font-semibold vpp-tabular">{Math.round(dr.breakdown.storageKw)}</span>
            </button>
            <button
              type="button"
              onClick={() => selectEntity('charging')}
              className={`flex items-center justify-between px-1.5 py-1 rounded-md transition-colors ${subtleCardClass} hover:border-sky-400/50`}
            >
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                充桩
              </span>
              <span className="font-semibold vpp-tabular">{Math.round(dr.breakdown.chargingKw)}</span>
            </button>
            <button
              type="button"
              onClick={() => selectEntity('b4')}
              className={`flex items-center justify-between px-1.5 py-1 rounded-md transition-colors ${subtleCardClass} hover:border-amber-400/50`}
            >
              <span className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                8栋楼
              </span>
              <span className="font-semibold vpp-tabular">{Math.round(dr.breakdown.buildingsKw)}</span>
            </button>
          </div>
        </div>

        {/* DR 15min 断面曲线 */}
        <div className={`rounded-lg p-1.5 ${subtleCardClass}`}>
          <div className="flex items-center justify-between px-1 mb-0.5">
            <span className={`text-[10px] font-semibold ${secondaryText}`}>基线负荷 vs 实测响应曲线</span>
            <span className={`text-[9px] ${mutedText}`}>15min 断面</span>
          </div>
          <MiniEChart option={drChartOption} height={134} />
        </div>
      </div>
    </>
  );
}

/** ==================== TAB 2: 收益拆分（四本明账） ==================== */
function RevenueLedgerTabContent({
  telemetry,
  isDay,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDay: boolean;
}) {
  const [period, setPeriod] = useState<LedgerPeriodKey>('today');

  const fl = telemetry.fourLedgers;
  const snap = fl[period];

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleCardClass = isDay
    ? 'bg-slate-50/75 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';

  return (
    <>
      {/* 顶部 今日 | 本月 | 本年 周期切换 */}
      <div className="grid grid-cols-3 gap-1">
        {(
          [
            { id: 'today', label: '今日收益' },
            { id: 'month', label: '本月累计' },
            { id: 'year', label: '本年累计' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setPeriod(item.id)}
            className={`h-7 rounded-xl text-[11px] font-semibold border transition-all ${
              period === item.id
                ? isDay
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-sky-500 text-white border-sky-400 shadow-sm'
                : isDay
                  ? 'bg-white/60 text-slate-600 border-slate-200/80 hover:bg-white'
                  : 'bg-white/[0.05] text-slate-300 border-white/10 hover:bg-white/10'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 总收益头卡 + 相对 BAU 基准增利 + 四柱占比汇总条 */}
      <div
        className={`rounded-xl p-3 space-y-2 border ${
          isDay
            ? 'bg-gradient-to-br from-amber-50/90 via-white/80 to-emerald-50/80 border-amber-200/80'
            : 'bg-gradient-to-br from-amber-500/15 via-slate-900/60 to-emerald-500/15 border-amber-400/25'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className={`text-[10px] font-medium ${mutedText}`}>
              {snap.periodLabel}光储充与 VPP 综合总收益
            </div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-xs font-bold text-amber-500">¥</span>
              <span className="text-2xl font-extrabold vpp-tabular text-amber-500 leading-none">
                {formatYuanSmart(snap.grandTotalYuan, period)}
              </span>
            </div>
          </div>
          <div className="text-right space-y-0.5 shrink-0">
            <div
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold vpp-tabular ${
                isDay
                  ? 'bg-emerald-500/15 text-emerald-700'
                  : 'bg-emerald-500/25 text-emerald-300'
              }`}
            >
              较 BAU 净增 +¥{formatNumber(fl.todayVsBauDeltaYuan, 0)}/日
            </div>
            <div className={`text-[9px] vpp-tabular ${mutedText}`}>
              昨日策略多省 ¥{formatNumber(fl.yesterdayExtraSavingsYuan, 0)}
            </div>
          </div>
        </div>

        {/* 四柱占比汇总条 */}
        <div className="space-y-1">
          <div className="h-2.5 rounded-full overflow-hidden flex bg-slate-500/15 gap-[1px]">
            <div
              className="bg-amber-400 h-full transition-all duration-500"
              style={{ width: `${snap.sharesPct.pv}%` }}
              title={`光伏账 ${snap.sharesPct.pv}%`}
            />
            <div
              className="bg-emerald-500 h-full transition-all duration-500"
              style={{ width: `${snap.sharesPct.storage}%` }}
              title={`液冷储能账 ${snap.sharesPct.storage}%`}
            />
            <div
              className="bg-cyan-500 h-full transition-all duration-500"
              style={{ width: `${snap.sharesPct.charging}%` }}
              title={`充电桩账 ${snap.sharesPct.charging}%`}
            />
            <div
              className="bg-indigo-500 h-full transition-all duration-500"
              style={{ width: `${snap.sharesPct.vpp}%` }}
              title={`VPP与总账 ${snap.sharesPct.vpp}%`}
            />
          </div>
          <div className="grid grid-cols-4 gap-1 text-[9px] vpp-tabular text-center">
            <span className="text-amber-500 font-semibold">光伏 {snap.sharesPct.pv}%</span>
            <span className="text-emerald-500 font-semibold">储能 {snap.sharesPct.storage}%</span>
            <span className="text-cyan-500 font-semibold">充电 {snap.sharesPct.charging}%</span>
            <span className="text-indigo-400 font-semibold">VPP {snap.sharesPct.vpp}%</span>
          </div>
        </div>
      </div>

      {/* 明账 ①：☀️ 光伏账 */}
      <section className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            ☀️ 光伏账
          </span>
          <span className="text-xs font-extrabold vpp-tabular text-amber-500">
            ¥{formatYuanSmart(snap.pv.totalYuan, period)}
          </span>
        </div>

        <div className={`rounded-lg p-2 space-y-1.5 ${subtleCardClass}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className={mutedText}>自发自用省电收益</span>
            <span className="font-bold vpp-tabular">
              ¥{formatYuanSmart(snap.pv.selfUseSavingsYuan, period)}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 text-[9px] vpp-tabular">
            <div className={`rounded px-1.5 py-1 text-center ${isDay ? 'bg-rose-50 text-rose-700' : 'bg-rose-500/15 text-rose-300'}`}>
              峰 ¥{formatYuanSmart(snap.pv.selfUsePeakYuan, period)}
            </div>
            <div className={`rounded px-1.5 py-1 text-center ${isDay ? 'bg-sky-50 text-sky-700' : 'bg-sky-500/15 text-sky-300'}`}>
              平 ¥{formatYuanSmart(snap.pv.selfUseFlatYuan, period)}
            </div>
            <div className={`rounded px-1.5 py-1 text-center ${isDay ? 'bg-emerald-50 text-emerald-700' : 'bg-emerald-500/15 text-emerald-300'}`}>
              谷 ¥{formatYuanSmart(snap.pv.selfUseValleyYuan, period)}
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-500/10">
            <span className={mutedText}>余电上网收入</span>
            <span className="font-semibold vpp-tabular text-amber-500">
              +¥{formatYuanSmart(snap.pv.exportRevenueYuan, period)}
            </span>
          </div>
        </div>

        <div className={`flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
          <span>总投估算 {snap.pv.capexWanYuan} 万元</span>
          <span className="font-semibold text-emerald-500">
            静态回收期参考 {snap.pv.staticPaybackYears.toFixed(1)} 年
          </span>
        </div>
      </section>

      {/* 明账 ②：🔋 液冷储能账 */}
      <section className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <BatteryCharging className="w-3.5 h-3.5 text-emerald-500" />
            🔋 液冷储能账
          </span>
          <span className="text-xs font-extrabold vpp-tabular text-emerald-500">
            ¥{formatYuanSmart(snap.storage.totalYuan, period)}
          </span>
        </div>

        <div className={`rounded-lg p-2 space-y-1 text-[10px] ${subtleCardClass}`}>
          <div className="flex items-center justify-between">
            <span className={mutedText}>高峰放电毛收益（+）</span>
            <span className="font-bold vpp-tabular text-emerald-500">
              +¥{formatYuanSmart(snap.storage.peakDischargeGrossYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={mutedText}>市电谷充成本（-，余光入储 0 成本）</span>
            <span className="font-bold vpp-tabular text-rose-500">
              -¥{formatYuanSmart(snap.storage.gridChargeCostYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-500/10">
            <span className="font-semibold">= 峰谷净套利</span>
            <span className="font-extrabold vpp-tabular text-emerald-500">
              ¥{formatYuanSmart(snap.storage.arbitrageNetYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[9px] pt-0.5">
            <span className={mutedText}>VPP 响应分摊参考（不重复计入总账）</span>
            <span className="font-semibold vpp-tabular text-indigo-400">
              ¥{formatYuanSmart(snap.storage.vppShareReferenceYuan, period)}
            </span>
          </div>
        </div>

        <div className={`flex items-center justify-between text-[9px] vpp-tabular ${mutedText}`}>
          <span>总投估算 {snap.storage.capexWanYuan} 万元</span>
          <span className="font-semibold text-emerald-500">
            静态回收期参考 {snap.storage.staticPaybackYears.toFixed(1)} 年
          </span>
        </div>
      </section>

      {/* 明账 ③：🔌 充电桩账 */}
      <section className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <PlugZap className="w-3.5 h-3.5 text-cyan-500" />
            🔌 充电桩账
          </span>
          <span className="text-xs font-extrabold vpp-tabular text-cyan-500">
            ¥{formatYuanSmart(snap.charging.totalYuan, period)}
          </span>
        </div>

        <div className={`rounded-lg p-2 space-y-1 text-[10px] ${subtleCardClass}`}>
          <div className="flex items-center justify-between">
            <span className={mutedText}>直流快充服务费 (¥0.45/kWh)</span>
            <span className="font-bold vpp-tabular">
              ¥{formatYuanSmart(snap.charging.dcServiceFeeYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={mutedText}>交流慢充服务费 (¥0.30/kWh)</span>
            <span className="font-bold vpp-tabular">
              ¥{formatYuanSmart(snap.charging.acServiceFeeYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={mutedText}>绿电直供度电增利</span>
            <span className="font-bold vpp-tabular text-emerald-500">
              +¥{formatYuanSmart(snap.charging.greenDirectBonusYuan, period)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-500/10 text-[9px] vpp-tabular">
            <span className={mutedText}>
              直流 {formatNumber(snap.charging.dcChargeKwh, 0)} / 交流{' '}
              {formatNumber(snap.charging.acChargeKwh, 0)} kWh
            </span>
            <span className="font-semibold text-cyan-500">
              累计 {snap.charging.sessionCount.toLocaleString('zh-CN')} 车次
            </span>
          </div>
        </div>
      </section>

      {/* 明账 ④：🏛️ VPP 与总账（保留 AGC 二次调频扩展口径） */}
      <section className={`rounded-xl p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-indigo-400" />
            🏛️ VPP 与总账
          </span>
          <span className="text-xs font-extrabold vpp-tabular text-indigo-400">
            ¥{formatYuanSmart(snap.vpp.totalYuan, period)}
          </span>
        </div>

        <div className={`rounded-lg p-2 space-y-1.5 text-[10px] ${subtleCardClass}`}>
          <div className="flex items-center justify-between">
            <span className={mutedText}>需求响应 DR 激励补贴</span>
            <span className="font-bold vpp-tabular text-orange-500">
              ¥{formatYuanSmart(snap.vpp.drSubsidyYuan, period)}
            </span>
          </div>

          <div
            className={`flex items-center justify-between rounded-md px-2 py-1 border border-dashed ${
              isDay
                ? 'bg-sky-50/75 border-sky-300/80 text-sky-900'
                : 'bg-sky-500/10 border-sky-400/30 text-sky-200'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[10px] font-semibold flex items-center gap-1">
                <Radio className="w-3 h-3 text-sky-500 shrink-0" />
                预留：AGC 二次调频扩展口径
              </div>
              <div className={`text-[9px] truncate ${mutedText}`}>
                构网储能 K 值 / 调频里程预留接口
              </div>
            </div>
            <span className="font-bold vpp-tabular text-sky-500 shrink-0 ml-1">
              ¥{formatYuanSmart(snap.vpp.agcReserveReservedYuan, period)}
            </span>
          </div>
        </div>

        <div
          className={`flex items-center justify-between text-[10px] pt-1 border-t vpp-tabular ${
            isDay ? 'border-slate-200 text-slate-700' : 'border-white/10 text-slate-200'
          }`}
        >
          <span className="font-semibold">四本明账守恒总计</span>
          <span className="font-extrabold text-amber-500">
            ¥{formatNumber(snap.grandTotalYuan, period === 'today' ? 1 : 0)}
          </span>
        </div>
      </section>
    </>
  );
}

/** ==================== TAB 3: 双碳账本 ==================== */
function CarbonLedgerTabContent({
  telemetry,
  isDay,
}: {
  telemetry: ParkTelemetrySnapshot;
  isDay: boolean;
}) {
  const { carbon, todaySourceKwh } = telemetry;
  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';
  const subtleCardClass = isDay
    ? 'bg-slate-50/75 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';

  const todayGreenKwh = todaySourceKwh.pvDirectKwh + todaySourceKwh.storageGreenKwh;
  const todayGreenCerts = todayGreenKwh / 1000;
  const annualGreenCerts = Math.round(
    (carbon.annualCarbonAchievedTon * 1000) / (CARBON_CONFIG.gridEmissionFactorKgPerKwh * 1000)
  );
  const gridBaseGPerKwh = CARBON_CONFIG.gridEmissionFactorKgPerKwh * 1000;
  const intensityDropPct = Math.max(
    0,
    Math.min(100, ((gridBaseGPerKwh - carbon.carbonIntensityGPerKwh) / gridBaseGPerKwh) * 100)
  );

  return (
    <>
      <div className={`rounded-xl p-3 space-y-2.5 ${cardClass}`}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold flex items-center gap-1.5">
            <Leaf className="w-3.5 h-3.5 text-emerald-500" />
            全园实时双碳监测
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded-md font-semibold vpp-tabular ${
              carbon.carbonIntensityGPerKwh < 180
                ? 'bg-emerald-500/20 text-emerald-500'
                : carbon.carbonIntensityGPerKwh < 350
                  ? 'bg-teal-500/20 text-teal-500'
                  : 'bg-sky-500/20 text-sky-500'
            }`}
          >
            较网电降碳 -{intensityDropPct.toFixed(0)}%
          </span>
        </div>

        <div
          className={`rounded-xl p-3 ${
            isDay
              ? 'bg-gradient-to-br from-emerald-50/90 via-teal-50/70 to-sky-50/60 border border-emerald-200/80'
              : 'bg-gradient-to-br from-emerald-500/15 via-teal-500/10 to-sky-500/10 border border-emerald-400/25'
          }`}
        >
          <div className="flex items-baseline justify-between">
            <div>
              <div className={`text-[10px] ${secondaryText}`}>园区实时综合碳强度</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-2xl font-extrabold vpp-tabular text-emerald-500">
                  {formatNumber(carbon.carbonIntensityGPerKwh, 1)}
                </span>
                <span className={`text-[11px] font-medium ${mutedText}`}>gCO₂/kWh</span>
              </div>
            </div>
            <div className="text-right">
              <div className={`text-[10px] ${mutedText}`}>电网基准</div>
              <div className={`text-xs font-semibold vpp-tabular ${secondaryText}`}>
                {gridBaseGPerKwh.toFixed(1)} g
              </div>
            </div>
          </div>

          <div className="mt-2 space-y-1">
            <div className="flex justify-between text-[9px]">
              <span className="text-emerald-500 font-semibold">0 零碳</span>
              <span className={mutedText}>
                实时绿电占比 {(telemetry.parkSourceMix.greenRatio * 100).toFixed(1)}%
              </span>
              <span className={mutedText}>537g 网电</span>
            </div>
            <div
              className={`h-2 rounded-full overflow-hidden relative ${
                isDay ? 'bg-white/90 border border-emerald-200/70' : 'bg-slate-900/70'
              }`}
            >
              <div
                className="h-full bg-gradient-to-r from-emerald-400 via-teal-500 to-sky-500 rounded-full transition-all duration-500"
                style={{
                  width: `${Math.min(100, Math.max(4, telemetry.parkSourceMix.greenRatio * 100))}%`,
                }}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className={`rounded-lg p-2 ${subtleCardClass}`}>
            <div className={`text-[10px] ${mutedText}`}>今日净碳排放</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-base font-bold vpp-tabular">
                {formatNumber(carbon.todayCarbonTon, 2)}
              </span>
              <span className={`text-[10px] ${mutedText}`}>tCO₂</span>
            </div>
            <div className={`text-[9px] mt-0.5 vpp-tabular ${mutedText}`}>
              速率 {formatNumber(carbon.carbonRateKgPerHour, 0)} kg/h
            </div>
          </div>

          <div className={`rounded-lg p-2 ${subtleCardClass}`}>
            <div className={`text-[10px] ${mutedText}`}>今日绿电碳减排</div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-base font-bold vpp-tabular text-emerald-500">
                -{formatNumber(carbon.todayGreenReductionTon, 2)}
              </span>
              <span className={`text-[10px] ${mutedText}`}>tCO₂</span>
            </div>
            <div className="text-[9px] mt-0.5 vpp-tabular text-emerald-500 font-medium">
              碳抵消率 {carbon.todayCarbonOffsetPct.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className={`rounded-lg p-2.5 space-y-1.5 ${subtleCardClass}`}>
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-semibold">年度零碳 / 减碳目标达成</span>
            <span className="font-bold vpp-tabular text-emerald-500">
              {carbon.annualTargetProgressPct.toFixed(1)}%
            </span>
          </div>
          <div className={`h-2 rounded-full overflow-hidden ${isDay ? 'bg-slate-200' : 'bg-slate-800'}`}>
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(2, carbon.annualTargetProgressPct))}%` }}
            />
          </div>
          <div className={`flex items-center justify-between text-[10px] vpp-tabular ${mutedText}`}>
            <span>累计减碳 {formatNumber(carbon.annualCarbonAchievedTon, 1)} tCO₂</span>
            <span>目标 {formatNumber(carbon.annualCarbonTargetTon, 0)} tCO₂</span>
          </div>
        </div>
      </div>

      {/* 社会效益三联卡 */}
      <div className="grid grid-cols-3 gap-2">
        <div className={`rounded-xl p-2.5 text-center ${cardClass}`}>
          <div className="mx-auto w-7 h-7 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center mb-1.5">
            <Flame className="w-3.5 h-3.5" />
          </div>
          <div className="text-sm font-bold vpp-tabular">{formatNumber(carbon.coalSavedTon, 2)}</div>
          <div className={`text-[9px] mt-0.5 ${mutedText}`}>节约标煤 (tce)</div>
        </div>

        <div className={`rounded-xl p-2.5 text-center ${cardClass}`}>
          <div className="mx-auto w-7 h-7 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center mb-1.5">
            <Trees className="w-3.5 h-3.5" />
          </div>
          <div className="text-sm font-bold vpp-tabular">
            {carbon.treesPlantedEquivalent.toLocaleString('zh-CN')}
          </div>
          <div className={`text-[9px] mt-0.5 ${mutedText}`}>等效植树 (棵)</div>
        </div>

        <div className={`rounded-xl p-2.5 text-center ${cardClass}`}>
          <div className="mx-auto w-7 h-7 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center mb-1.5">
            <Award className="w-3.5 h-3.5" />
          </div>
          <div className="text-sm font-bold vpp-tabular">{formatNumber(todayGreenCerts, 1)}</div>
          <div className={`text-[9px] mt-0.5 ${mutedText}`}>今日绿证 (年 {annualGreenCerts})</div>
        </div>
      </div>
    </>
  );
}

export function RightVppPanel() {
  const rightPanelOpen = useParkStore((s) => s.rightPanelOpen);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const activeRightTab = useParkStore((s) => s.activeRightTab);
  const setActiveRightTab = useParkStore((s) => s.setActiveRightTab);
  const toggleRightPanel = useParkStore((s) => s.toggleRightPanel);
  const telemetry = useParkStore((s) => s.telemetry);

  // 严格遵守纯净模式 & 右侧单槽互斥：选中任意实体时由 EntityDetailDrawer 接管右侧槽位
  if (cleanMode || selectedEntityId !== null) {
    return null;
  }

  const isDay = telemetry.solar.isDaytime;
  const { dr, vppAggregation } = telemetry;

  const glassPanelClass = isDay
    ? 'bg-white/75 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.18)]'
    : 'bg-slate-900/75 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_18px_48px_-12px_rgba(2,6,23,0.75)]';
  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const dividerClass = isDay ? 'border-slate-200/75' : 'border-white/10';

  // 收起态：首屏 B 极简模式，右侧边缘仅保留一颗精致展开把手
  if (!rightPanelOpen) {
    const isDrLive = dr.stage === 'executing' || dr.stage === 'invited' || dr.stage === 'cleared';
    return (
      <div className="fixed right-3 top-1/2 -translate-y-1/2 z-30 pointer-events-auto">
        <button
          type="button"
          onClick={() => toggleRightPanel(true)}
          title="展开 VPP 调度、四本收益明账与双碳账本面板"
          className={`group flex flex-col items-center gap-2 px-2.5 py-3.5 rounded-2xl transition-all duration-300 hover:-translate-x-0.5 ${
            isDay
              ? 'bg-white/90 hover:bg-white/95 backdrop-blur-xl border border-white/70 text-slate-800 shadow-[0_10px_28px_-6px_rgba(15,23,42,0.18)]'
              : 'bg-slate-900/85 hover:bg-slate-800/95 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_12px_32px_-8px_rgba(2,6,23,0.72)]'
          }`}
        >
          <span className="relative flex h-2 w-2">
            {isDrLive && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-80" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                dr.stage === 'executing'
                  ? 'bg-orange-500'
                  : isDrLive
                    ? 'bg-amber-400'
                    : 'bg-emerald-500'
              }`}
            />
          </span>

          <ChevronLeft
            className={`w-4 h-4 transition-transform duration-200 group-hover:-translate-x-0.5 ${
              isDay ? 'text-emerald-600' : 'text-emerald-400'
            }`}
          />

          <span
            className="text-[11px] font-semibold tracking-wider select-none"
            style={{ writingMode: 'vertical-rl' }}
          >
            VPP 调度与收益
          </span>

          <div
            className={`text-[10px] font-semibold vpp-tabular px-1.5 py-0.5 rounded-md ${
              isDay ? 'bg-emerald-500/15 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'
            }`}
          >
            {Math.round(vppAggregation.totalUpRegKw)}kW
          </div>
        </button>
      </div>
    );
  }

  const rightTabs: ScrollableTabItem[] = [
    { id: 'dispatch', label: 'VPP 调度', badge: dr.stage === 'executing' ? 'DR' : undefined },
    { id: 'revenue', label: '收益拆分' },
    { id: 'carbon', label: '双碳账本' },
  ];

  return (
    <aside
      aria-label="VPP 调度、收益拆分与双碳面板"
      className={`fixed right-3 top-[66px] bottom-[68px] w-[340px] max-w-[calc(100vw-24px)] z-30 flex flex-col rounded-2xl overflow-hidden transition-colors duration-500 pointer-events-auto select-none ${glassPanelClass}`}
    >
      {/* 顶部标题栏 */}
      <div className={`flex items-center justify-between px-3 py-2.5 border-b ${dividerClass}`}>
        <div className="flex items-center gap-2 min-w-0">
          <div
            style={
              isDay
                ? { backgroundImage: 'linear-gradient(to bottom right, #10b981, #0d9488)' }
                : { backgroundImage: 'linear-gradient(to bottom right, rgba(16,185,129,0.3), rgba(20,184,166,0.2))' }
            }
            className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
              isDay
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/30'
            }`}
          >
            <Zap className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13px] font-bold tracking-tight truncate">
              VPP 调度与收益中枢
            </h2>
            <p className={`text-[10px] truncate ${mutedText}`}>
              零碳智慧园区 · 虚拟电厂聚合调控
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleRightPanel(false)}
          title="收起面板 (Esc)"
          className={`p-1.5 rounded-lg transition-colors ${
            isDay
              ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800'
              : 'hover:bg-white/10 text-slate-400 hover:text-white'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 单行 < > 翻页 Tab 条 */}
      <div className={`px-2.5 py-2 border-b ${dividerClass}`}>
        <ScrollableTabBar
          tabs={rightTabs}
          activeId={activeRightTab}
          onChange={(id) => setActiveRightTab(id as RightPanelTab)}
          isDaytime={isDay}
        />
      </div>

      {/* 主滚动内容区：仅挂载当前激活 Tab */}
      <div className="flex-1 overflow-y-auto vpp-scrollbar px-3 py-2.5 space-y-2.5">
        {activeRightTab === 'dispatch' && (
          <DispatchTabContent telemetry={telemetry} isDay={isDay} />
        )}
        {activeRightTab === 'revenue' && (
          <RevenueLedgerTabContent telemetry={telemetry} isDay={isDay} />
        )}
        {activeRightTab === 'carbon' && (
          <CarbonLedgerTabContent telemetry={telemetry} isDay={isDay} />
        )}
      </div>
    </aside>
  );
}

export default RightVppPanel;
