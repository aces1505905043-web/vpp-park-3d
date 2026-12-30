import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Activity,
  Award,
  BatteryCharging,
  Building2,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Coins,
  Factory,
  Flame,
  Leaf,
  Play,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Trees,
  X,
  Zap,
} from 'lucide-react';
import {
  CARBON_CONFIG,
  TOTAL_PARK_PV_KWP,
  TOTAL_ROOFTOP_PV_KWP,
} from '../config/parkConfig';
import { useParkStore } from '../store/useParkStore';
import type { DemandResponseStage } from '../types/vpp';

type RightTab = 'vpp' | 'carbon';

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

const DR_STEPS: {
  key: DemandResponseStage;
  stepNo: string;
  shortLabel: string;
}[] = [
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

function formatNumber(n: number, digits: number = 1): string {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function RightVppPanel() {
  const rightPanelOpen = useParkStore((s) => s.rightPanelOpen);
  const selectedEntityId = useParkStore((s) => s.selectedEntityId);
  const cleanMode = useParkStore((s) => s.cleanMode);
  const telemetry = useParkStore((s) => s.telemetry);
  const toggleRightPanel = useParkStore((s) => s.toggleRightPanel);
  const selectEntity = useParkStore((s) => s.selectEntity);

  const triggerDrInvite = useParkStore((s) => s.triggerDrInvite);
  const submitDrBid = useParkStore((s) => s.submitDrBid);
  const clearDrMarket = useParkStore((s) => s.clearDrMarket);
  const startDrExecution = useParkStore((s) => s.startDrExecution);
  const settleDrEvent = useParkStore((s) => s.settleDrEvent);
  const resetDr = useParkStore((s) => s.resetDr);

  const [activeTab, setActiveTab] = useState<RightTab>('vpp');

  const isDay = telemetry.solar.isDaytime;
  const { dr, vppAggregation, revenue, carbon, todaySourceKwh } = telemetry;

  // 图表配置必须在所有条件返回前调用 useMemo，避免 Hooks 顺序不一致
  const drChartOption = useMemo<echarts.EChartsOption>(() => {
    const axisLabelColor = isDay ? '#64748b' : '#94a3b8';
    const splitLineColor = isDay ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
    const tooltipBg = isDay ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.94)';
    const tooltipBorder = isDay ? '#cbd5e1' : 'rgba(148, 163, 184, 0.25)';
    const tooltipText = isDay ? '#0f172a' : '#f1f5f9';
    const activeStroke = dr.stage === 'executing' ? '#f97316' : '#10b981';

    return {
      animationDuration: 350,
      animationDurationUpdate: 220,
      grid: { top: 28, right: 10, bottom: 22, left: 38 },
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
        top: 2,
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
        nameTextStyle: { color: axisLabelColor, fontSize: 9, padding: [0, 20, 0, 0] },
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
          lineStyle: {
            width: 1.8,
            type: 'dashed',
            color: isDay ? '#64748b' : '#94a3b8',
          },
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

  // 严格遵守纯净模式 & 右侧单槽互斥：选中任意实体时由 EntityDetailDrawer 接管右侧槽位
  if (cleanMode || selectedEntityId !== null) {
    return null;
  }

  // 主题视觉类
  const glassPanelClass = isDay
    ? 'bg-white/75 backdrop-blur-xl border border-white/65 text-slate-800 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.18)]'
    : 'bg-slate-900/75 backdrop-blur-xl border border-white/15 text-slate-100 shadow-[0_18px_48px_-12px_rgba(2,6,23,0.75)]';

  const cardClass = isDay
    ? 'bg-white/65 border border-slate-200/80 shadow-sm'
    : 'bg-slate-800/55 border border-white/10';

  const subtleCardClass = isDay
    ? 'bg-slate-50/75 border border-slate-200/70'
    : 'bg-slate-950/45 border border-white/10';

  const mutedText = isDay ? 'text-slate-500' : 'text-slate-400';
  const secondaryText = isDay ? 'text-slate-600' : 'text-slate-300';
  const dividerClass = isDay ? 'border-slate-200/75' : 'border-white/10';

  // 收起态：首屏 B 极简模式，右侧边缘仅保留一颗精致展开把手
  if (!rightPanelOpen) {
    const isDrLive = dr.stage === 'executing' || dr.stage === 'invited' || dr.stage === 'cleared';
    return (
      <div className="fixed right-3 top-1/2 -translate-y-1/2 z-30 pointer-events-auto">
        <button
          type="button"
          onClick={() => toggleRightPanel(true)}
          title="展开 VPP 调度与双碳面板"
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
            VPP 调度与双碳
          </span>

          <div
            className={`text-[10px] font-semibold vpp-tabular px-1.5 py-0.5 rounded-md ${
              isDay
                ? 'bg-emerald-500/15 text-emerald-700'
                : 'bg-emerald-500/20 text-emerald-300'
            }`}
          >
            {Math.round(vppAggregation.totalUpRegKw)}kW
          </div>
        </button>
      </div>
    );
  }

  // ===== 计算 Tab 1 聚合资源数据 =====
  const directControlKw =
    vppAggregation.fastStorageUpKw + vppAggregation.chargingFlexUpKw;
  const hourlyBuildingsCount = telemetry.buildings.filter(
    (b) => b.responseTier === 'hourly'
  ).length;
  const dayAheadBuildingsCount = telemetry.buildings.filter(
    (b) => b.responseTier === 'day_ahead'
  ).length;
  const pvUtilizationPct =
    TOTAL_PARK_PV_KWP > 0
      ? Math.min(100, (telemetry.totalPvKw / TOTAL_PARK_PV_KWP) * 100)
      : 0;

  const currentStageIndex = STAGE_ORDER[dr.stage];
  const breakdownTotal = Math.max(
    1,
    dr.breakdown.storageKw + dr.breakdown.chargingKw + dr.breakdown.buildingsKw
  );

  // ===== 计算 Tab 2 收益与双碳数据 =====
  const spotArbitrageAndExportYuan =
    revenue.storageArbitrageYuan + revenue.pvExportRevenueYuan;
  const pvAndChargingYuan =
    revenue.pvSelfUseSavingsYuan + revenue.chargingServiceYuan;
  const drRevenueDisplayYuan = revenue.drSubsidyYuan;
  const marketTotalForRatio = Math.max(
    1,
    spotArbitrageAndExportYuan + drRevenueDisplayYuan + pvAndChargingYuan
  );

  // 按年内减碳进度比例联动推算累计参考收益口径（与真数据保持动态联动）
  const annualMultiplier =
    carbon.todayGreenReductionTon > 0.05
      ? Math.min(
          320,
          Math.max(120, carbon.annualCarbonAchievedTon / carbon.todayGreenReductionTon)
        )
      : 218;
  const cumulativeTotalWanYuan =
    (revenue.totalTodayYuan * annualMultiplier) / 10000;

  // 等效绿证（1张中国绿证 GEC = 1,000 kWh 绿电）
  const todayGreenKwh =
    todaySourceKwh.pvDirectKwh + todaySourceKwh.storageGreenKwh;
  const todayGreenCerts = todayGreenKwh / 1000;
  const annualGreenCerts = Math.round(
    (carbon.annualCarbonAchievedTon * 1000) /
      (CARBON_CONFIG.gridEmissionFactorKgPerKwh * 1000)
  );

  // 碳强度较电网基准降幅
  const gridBaseGPerKwh = CARBON_CONFIG.gridEmissionFactorKgPerKwh * 1000;
  const intensityDropPct = Math.max(
    0,
    Math.min(100, ((gridBaseGPerKwh - carbon.carbonIntensityGPerKwh) / gridBaseGPerKwh) * 100)
  );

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
    <aside
      aria-label="VPP 调度与双碳右侧面板"
      className={`fixed right-3 top-[68px] bottom-[68px] w-[348px] max-w-[calc(100vw-24px)] z-30 flex flex-col rounded-2xl overflow-hidden transition-colors duration-500 pointer-events-auto ${glassPanelClass}`}
    >
      {/* 顶部标题栏 */}
      <div className={`flex items-center justify-between px-3.5 py-2.5 border-b ${dividerClass}`}>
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
              VPP 虚拟电厂与双碳账本
            </h2>
            <p className={`text-[10px] truncate ${mutedText}`}>
              零碳智慧园区 · 实时聚合调度中枢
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

      {/* 双 Tab 切换条 */}
      <div className={`px-3 pt-2.5 pb-2 border-b ${dividerClass}`}>
        <div
          className={`grid grid-cols-2 gap-1 p-1 rounded-xl ${
            isDay ? 'bg-slate-200/65' : 'bg-slate-950/55 border border-white/5'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('vpp')}
            className={`relative flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all ${
              activeTab === 'vpp'
                ? isDay
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'bg-slate-800 text-white shadow-sm border border-white/10'
                : isDay
                ? 'text-slate-600 hover:text-slate-900'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-orange-500" />
            VPP 聚合与需求响应
            {dr.stage === 'executing' && (
              <span className="w-1.5 h-1.5 rounded-full bg-orange-500 animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('carbon')}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all ${
              activeTab === 'carbon'
                ? isDay
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'bg-slate-800 text-white shadow-sm border border-white/10'
                : isDay
                ? 'text-slate-600 hover:text-slate-900'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Leaf className="w-3.5 h-3.5 text-emerald-500" />
            收益与双碳账本
          </button>
        </div>
      </div>

      {/* 主滚动内容区 */}
      <div className="flex-1 overflow-y-auto vpp-scrollbar px-3 py-3 space-y-3">
        {activeTab === 'vpp' ? (
          <>
            {/* 全园上下调可调容量总览条 */}
            <div className={`rounded-xl p-2.5 ${cardClass}`}>
              <div className="flex items-center justify-between mb-2">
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

              <div className="grid grid-cols-2 gap-2">
                <div className={`rounded-lg px-2.5 py-2 ${subtleCardClass}`}>
                  <div className={`text-[10px] ${mutedText}`}>全园可上调（削峰）</div>
                  <div className="mt-0.5 flex items-baseline gap-1">
                    <span className="text-lg font-bold vpp-tabular text-emerald-500">
                      {formatNumber(vppAggregation.totalUpRegKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                </div>
                <div className={`rounded-lg px-2.5 py-2 ${subtleCardClass}`}>
                  <div className={`text-[10px] ${mutedText}`}>全园可下调（填谷）</div>
                  <div className="mt-0.5 flex items-baseline gap-1">
                    <span className="text-lg font-bold vpp-tabular text-sky-500">
                      {formatNumber(vppAggregation.totalDownRegKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                </div>
              </div>
            </div>

            {/* 4 级聚合资源卡片 */}
            <div>
              <div className="flex items-center justify-between px-0.5 mb-1.5">
                <span className={`text-[11px] font-semibold ${secondaryText}`}>
                  四级 VPP 聚合资源池
                </span>
                <span className={`text-[10px] ${mutedText}`}>点击可定位核心资产</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {/* 1. 直控型 */}
                <button
                  type="button"
                  onClick={() => selectEntity('storage')}
                  className={`text-left rounded-xl p-2.5 transition-all hover:scale-[1.01] ${cardClass} ${
                    isDay ? 'hover:border-emerald-400/70' : 'hover:border-emerald-400/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-500">
                      <BatteryCharging className="w-3.5 h-3.5" />
                      直控型
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded ${
                        isDay ? 'bg-emerald-500/10 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      秒级
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1">
                    <span className="text-base font-bold vpp-tabular">
                      {formatNumber(directControlKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                  <p className={`mt-1 text-[10px] leading-tight ${mutedText}`}>
                    储能 {Math.round(vppAggregation.fastStorageUpKw)} + 充电{' '}
                    {Math.round(vppAggregation.chargingFlexUpKw)} kW
                  </p>
                </button>

                {/* 2. 小时响应型 */}
                <button
                  type="button"
                  onClick={() => selectEntity('b1')}
                  className={`text-left rounded-xl p-2.5 transition-all hover:scale-[1.01] ${cardClass} ${
                    isDay ? 'hover:border-sky-400/70' : 'hover:border-sky-400/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-500">
                      <Building2 className="w-3.5 h-3.5" />
                      小时响应型
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded ${
                        isDay ? 'bg-sky-500/10 text-sky-700' : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {hourlyBuildingsCount} 栋
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1">
                    <span className="text-base font-bold vpp-tabular">
                      {formatNumber(vppAggregation.hourlyTierUpKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                  <p className={`mt-1 text-[10px] leading-tight ${mutedText}`}>
                    1#～3# 办公实验空调柔性负荷
                  </p>
                </button>

                {/* 3. 日前邀约型 */}
                <button
                  type="button"
                  onClick={() => selectEntity('b8')}
                  className={`text-left rounded-xl p-2.5 transition-all hover:scale-[1.01] ${cardClass} ${
                    isDay ? 'hover:border-violet-400/70' : 'hover:border-violet-400/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-violet-500">
                      <Factory className="w-3.5 h-3.5" />
                      日前邀约型
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded ${
                        isDay ? 'bg-violet-500/10 text-violet-700' : 'bg-violet-500/20 text-violet-300'
                      }`}
                    >
                      {dayAheadBuildingsCount} 厂房
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1">
                    <span className="text-base font-bold vpp-tabular">
                      {formatNumber(vppAggregation.dayAheadTierUpKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                  <p className={`mt-1 text-[10px] leading-tight ${mutedText}`}>
                    4#～8# 厂房可中断错峰负荷
                  </p>
                </button>

                {/* 4. 发电类 */}
                <button
                  type="button"
                  onClick={() => selectEntity('charging')}
                  className={`text-left rounded-xl p-2.5 transition-all hover:scale-[1.01] ${cardClass} ${
                    isDay ? 'hover:border-amber-400/70' : 'hover:border-amber-400/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-500">
                      <Sun className="w-3.5 h-3.5" />
                      发电类光伏
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded vpp-tabular ${
                        isDay ? 'bg-amber-500/15 text-amber-700' : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {(TOTAL_ROOFTOP_PV_KWP / 1000).toFixed(2)}MWp
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-1">
                    <span className="text-base font-bold vpp-tabular text-amber-500">
                      {formatNumber(telemetry.totalPvKw, 0)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>kW</span>
                  </div>
                  <p className={`mt-1 text-[10px] leading-tight ${mutedText}`}>
                    屋顶 3.59MWp + 车棚 · 出力 {pvUtilizationPct.toFixed(0)}%
                  </p>
                </button>
              </div>
            </div>

            {/* DR 五步全闭环交互演练面板 */}
            <div className={`rounded-xl p-3 space-y-2.5 ${cardClass}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Flame
                      className={`w-3.5 h-3.5 shrink-0 ${
                        dr.stage === 'executing'
                          ? 'text-orange-500 animate-pulse'
                          : 'text-amber-500'
                      }`}
                    />
                    <span className="text-xs font-bold truncate">需求响应（DR）五步闭环</span>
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
              <div className="grid grid-cols-5 gap-1 pt-0.5">
                {DR_STEPS.map((step, idx) => {
                  const stepOrder = idx + 1;
                  const isDone = currentStageIndex > stepOrder || dr.stage === 'settled';
                  const isCurrent = currentStageIndex === stepOrder && dr.stage !== 'settled';

                  return (
                    <div
                      key={step.key}
                      className={`flex flex-col items-center py-1.5 px-1 rounded-lg border text-center transition-all ${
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
                      <span className="text-[9px] font-medium mt-1 leading-none">
                        {step.shortLabel}
                      </span>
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

              {/* 执行中进度条 */}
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
                  <div
                    className={`h-1.5 rounded-full overflow-hidden ${
                      isDay ? 'bg-slate-200' : 'bg-slate-700/80'
                    }`}
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        dr.stage === 'settled' ? 'bg-emerald-500' : 'bg-orange-500'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(4, dr.executionProgressPct))}%`,
                        backgroundImage:
                          dr.stage === 'settled'
                            ? 'linear-gradient(to right, #10b981, #2dd4bf)'
                            : 'linear-gradient(to right, #f59e0b, #f97316, #f43f5e)',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* 核心指标 5 项 */}
              <div className="grid grid-cols-3 gap-1.5">
                <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
                  <div className={`text-[9px] ${mutedText}`}>
                    {dr.stage === 'idle' ? '参考邀约' : '申报 / 出清'}
                  </div>
                  <div className="text-[11px] font-bold vpp-tabular mt-0.5">
                    {dr.stage === 'idle'
                      ? `${dr.targetReductionKw} kW`
                      : `${Math.round(dr.declaredKw)} / ${Math.round(dr.clearedKw)}`}
                  </div>
                </div>

                <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
                  <div className={`text-[9px] ${mutedText}`}>实测削峰</div>
                  <div className="text-[11px] font-bold vpp-tabular mt-0.5 text-orange-500">
                    {formatNumber(dr.actualReductionKw, 0)}{' '}
                    <span className="text-[9px] font-normal">kW</span>
                  </div>
                </div>

                <div className={`rounded-lg px-2 py-1.5 ${subtleCardClass}`}>
                  <div className={`text-[9px] ${mutedText}`}>达成率</div>
                  <div className="text-[11px] font-bold vpp-tabular mt-0.5 text-emerald-500">
                    {dr.achievementPct > 0 ? `${dr.achievementPct.toFixed(1)}%` : '--'}
                  </div>
                </div>
              </div>

              {/* 补贴单价 & 预计收益条 */}
              <div
                className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 ${
                  isDay
                    ? 'bg-amber-50/90 border border-amber-200/80'
                    : 'bg-amber-500/10 border border-amber-400/20'
                }`}
              >
                <span className={`text-[10px] ${isDay ? 'text-amber-800' : 'text-amber-200'}`}>
                  {dr.stage === 'settled' ? '已确认补贴收益' : '预计削峰补贴'}（¥
                  {dr.subsidyPriceYuanPerKwh.toFixed(2)}/kWh）
                </span>
                <span className="text-xs font-bold vpp-tabular text-amber-500">
                  ¥{formatNumber(dr.estimatedRevenueYuan, 1)}
                </span>
              </div>

              {/* 各资源贡献拆解 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className={`font-medium ${secondaryText}`}>协同削峰资源贡献拆解</span>
                  <span className={mutedText}>
                    {dr.stage === 'idle' ? '待申报分配' : `合计 ${Math.round(breakdownTotal)} kW`}
                  </span>
                </div>

                {/* 三色堆叠条 */}
                <div
                  className={`h-2 rounded-full overflow-hidden flex ${
                    isDay ? 'bg-slate-200/90' : 'bg-slate-800'
                  }`}
                >
                  <div
                    className="bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${
                        dr.stage === 'idle'
                          ? 0
                          : (dr.breakdown.storageKw / breakdownTotal) * 100
                      }%`,
                    }}
                  />
                  <div
                    className="bg-sky-500 transition-all duration-300"
                    style={{
                      width: `${
                        dr.stage === 'idle'
                          ? 0
                          : (dr.breakdown.chargingKw / breakdownTotal) * 100
                      }%`,
                    }}
                  />
                  <div
                    className="bg-amber-500 transition-all duration-300"
                    style={{
                      width: `${
                        dr.stage === 'idle'
                          ? 0
                          : (dr.breakdown.buildingsKw / breakdownTotal) * 100
                      }%`,
                    }}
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
                      储能
                    </span>
                    <span className="font-semibold vpp-tabular">
                      {Math.round(dr.breakdown.storageKw)}
                    </span>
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
                    <span className="font-semibold vpp-tabular">
                      {Math.round(dr.breakdown.chargingKw)}
                    </span>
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
                    <span className="font-semibold vpp-tabular">
                      {Math.round(dr.breakdown.buildingsKw)}
                    </span>
                  </button>
                </div>
              </div>

              {/* 基线负荷 vs 实测响应负荷 ECharts 对比曲线 */}
              <div className={`rounded-lg p-1.5 ${subtleCardClass}`}>
                <div className="flex items-center justify-between px-1 mb-0.5">
                  <span className={`text-[10px] font-semibold ${secondaryText}`}>
                    基线负荷 vs 实测响应曲线
                  </span>
                  <span className={`text-[9px] ${mutedText}`}>15min 断面</span>
                </div>
                <MiniEChart option={drChartOption} height={138} />
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Tab 2: 三大电力市场今日/累计收益拆解 */}
            <div className={`rounded-xl p-3 space-y-2.5 ${cardClass}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-amber-500" />
                  三大电力市场收益账本
                </span>
                <span className={`text-[10px] ${mutedText}`}>现货市场 & 园区微网</span>
              </div>

              {/* 今日 & 年内累计双口径 */}
              <div className="grid grid-cols-2 gap-2">
                <div
                  className={`rounded-xl p-2.5 ${
                    isDay
                      ? 'bg-gradient-to-br from-amber-50 to-orange-50/80 border border-amber-200/80'
                      : 'bg-gradient-to-br from-amber-500/15 to-orange-500/10 border border-amber-400/25'
                  }`}
                >
                  <div className={`text-[10px] ${isDay ? 'text-amber-800' : 'text-amber-200'}`}>
                    今日综合总收益
                  </div>
                  <div className="mt-1 flex items-baseline gap-0.5">
                    <span className="text-xs font-semibold text-amber-500">¥</span>
                    <span className="text-lg font-bold vpp-tabular text-amber-500">
                      {formatNumber(revenue.totalTodayYuan, 1)}
                    </span>
                  </div>
                </div>

                <div className={`rounded-xl p-2.5 ${subtleCardClass}`}>
                  <div className={`text-[10px] ${mutedText}`}>年内累计参考收益</div>
                  <div className="mt-1 flex items-baseline gap-1">
                    <span className="text-lg font-bold vpp-tabular text-emerald-500">
                      {formatNumber(cumulativeTotalWanYuan, 2)}
                    </span>
                    <span className={`text-[10px] ${mutedText}`}>万元</span>
                  </div>
                </div>
              </div>

              {/* 三大市场分项明细 */}
              <div className="space-y-2">
                {/* 1. 电能量/现货峰谷套利 */}
                <div className={`rounded-lg p-2 ${subtleCardClass}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      电能量 / 现货峰谷套利
                    </span>
                    <span className="font-bold vpp-tabular text-emerald-500">
                      ¥{formatNumber(spotArbitrageAndExportYuan, 1)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px]">
                    <span className={mutedText}>
                      储能套利 ¥{formatNumber(revenue.storageArbitrageYuan, 1)} · 余电上网 ¥
                      {formatNumber(revenue.pvExportRevenueYuan, 1)}
                    </span>
                    <span className={`vpp-tabular ${mutedText}`}>
                      {((spotArbitrageAndExportYuan / marketTotalForRatio) * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div
                    className={`mt-1.5 h-1.5 rounded-full overflow-hidden ${
                      isDay ? 'bg-slate-200' : 'bg-slate-800'
                    }`}
                  >
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          (spotArbitrageAndExportYuan / marketTotalForRatio) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                {/* 2. 市场化需求响应补贴 */}
                <div className={`rounded-lg p-2 ${subtleCardClass}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-orange-500" />
                      市场化需求响应补贴
                    </span>
                    <span className="font-bold vpp-tabular text-orange-500">
                      ¥{formatNumber(drRevenueDisplayYuan, 1)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px]">
                    <span className={mutedText}>
                      {dr.stage === 'executing'
                        ? `本轮在途预计 ¥${formatNumber(dr.estimatedRevenueYuan, 0)}`
                        : dr.stage === 'settled'
                        ? '本轮削峰激励已计入结算账本'
                        : '可切换至左 Tab 发起削峰演练'}
                    </span>
                    <span className={`vpp-tabular ${mutedText}`}>
                      {((drRevenueDisplayYuan / marketTotalForRatio) * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div
                    className={`mt-1.5 h-1.5 rounded-full overflow-hidden ${
                      isDay ? 'bg-slate-200' : 'bg-slate-800'
                    }`}
                  >
                    <div
                      className="h-full bg-orange-500 rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          (drRevenueDisplayYuan / marketTotalForRatio) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                {/* 3. 光伏自发自用与充电服务 */}
                <div className={`rounded-lg p-2 ${subtleCardClass}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      光伏自用节省与充电服务
                    </span>
                    <span className="font-bold vpp-tabular text-amber-500">
                      ¥{formatNumber(pvAndChargingYuan, 1)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px]">
                    <span className={mutedText}>
                      光伏自用 ¥{formatNumber(revenue.pvSelfUseSavingsYuan, 1)} · 充电服务 ¥
                      {formatNumber(revenue.chargingServiceYuan, 1)}
                    </span>
                    <span className={`vpp-tabular ${mutedText}`}>
                      {((pvAndChargingYuan / marketTotalForRatio) * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div
                    className={`mt-1.5 h-1.5 rounded-full overflow-hidden ${
                      isDay ? 'bg-slate-200' : 'bg-slate-800'
                    }`}
                  >
                    <div
                      className="h-full bg-amber-500 rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          (pvAndChargingYuan / marketTotalForRatio) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* 预留 AGC 二次调频辅助服务扩展接口 */}
              <div
                className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 border border-dashed ${
                  isDay
                    ? 'bg-sky-50/70 border-sky-300/80 text-sky-900'
                    : 'bg-sky-500/10 border-sky-400/30 text-sky-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold flex items-center gap-1">
                    <Radio className="w-3 h-3 text-sky-500 shrink-0" />
                    预留：AGC 二次调频辅助服务接口
                  </div>
                  <div className={`text-[9px] truncate ${mutedText}`}>
                    构网型储能 K 值性能指标 / 调频里程结算待接入
                  </div>
                </div>
                <span className="text-[10px] font-semibold vpp-tabular text-sky-500 shrink-0 ml-2">
                  ¥{formatNumber(revenue.agcReserveReservedYuan, 0)}
                </span>
              </div>
            </div>

            {/* 全园双碳核心卡 */}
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

              {/* 实时综合碳强度大卡 */}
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

                {/* 趋零指示进度条 */}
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
                        width: `${Math.min(
                          100,
                          Math.max(4, telemetry.parkSourceMix.greenRatio * 100)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* 今日碳排放 vs 绿电碳减排 */}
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

              {/* 年度零碳/减碳目标达成进度条 */}
              <div className={`rounded-lg p-2.5 space-y-1.5 ${subtleCardClass}`}>
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-semibold">年度零碳 / 减碳目标达成</span>
                  <span className="font-bold vpp-tabular text-emerald-500">
                    {carbon.annualTargetProgressPct.toFixed(1)}%
                  </span>
                </div>
                <div
                  className={`h-2 rounded-full overflow-hidden ${
                    isDay ? 'bg-slate-200' : 'bg-slate-800'
                  }`}
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 transition-all duration-500"
                    style={{
                      width: `${Math.min(100, Math.max(2, carbon.annualTargetProgressPct))}%`,
                    }}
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
                <div className="text-sm font-bold vpp-tabular">
                  {formatNumber(carbon.coalSavedTon, 2)}
                </div>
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
                <div className="text-sm font-bold vpp-tabular">
                  {formatNumber(todayGreenCerts, 1)}
                </div>
                <div className={`text-[9px] mt-0.5 ${mutedText}`}>
                  今日绿证 (年 {annualGreenCerts})
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

export default RightVppPanel;
