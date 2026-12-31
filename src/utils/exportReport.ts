import type { ParkTelemetrySnapshot } from '../types/vpp';

function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function row(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map(csvEscape).join(',');
}

/**
 * 构建带 UTF-8 BOM 的今日能碳与收益运行日报 CSV 字符串（纯函数，便于测试与复核）
 */
export function buildDailyCsvContent(snapshot: ParkTelemetrySnapshot): string {
  const lines: string[] = [];
  const todayLedger = snapshot.fourLedgers.today;

  lines.push(row(['零碳智慧园区 VPP 能碳与收益运行日报']));
  lines.push(
    row([
      '导出时间',
      snapshot.timestamp,
      '仿真时刻',
      snapshot.formattedTime,
      '气象状态',
      `${snapshot.weather.conditionLabel} ${snapshot.weather.temperature}℃ / 辐射 ${snapshot.weather.shortwaveRadiation} W/m²`,
    ])
  );
  lines.push(
    row([
      '当前调度策略',
      snapshot.vppControls.strategyLabel,
      'EMS仲裁层级',
      `P${snapshot.vppControls.arbitrationPriority} · ${snapshot.vppControls.arbitrationLabel}`,
      '仲裁说明',
      snapshot.vppControls.arbitrationReason,
    ])
  );
  lines.push('');

  // 一、全园核心运行总览
  lines.push(row(['【一、全园实时与今日运行总览】']));
  lines.push(
    row([
      '全园光伏(kW)',
      '全园负荷(kW)',
      '液冷储能功率(kW)',
      '储能SOC(%)',
      'PCC并网功率(kW)',
      '今日最大需量(kW)',
      '最大需量时刻',
      '综合功率因数',
      '今日光伏(kWh)',
      '今日用电(kWh)',
      '绿电自给率(%)',
      '今日减碳(tCO2)',
    ])
  );
  lines.push(
    row([
      snapshot.totalPvKw,
      snapshot.totalLoadKw,
      snapshot.storagePowerKw,
      snapshot.storage.socPct,
      snapshot.gridPowerKw,
      snapshot.gridQuality.maxDemandKw,
      snapshot.gridQuality.maxDemandTime,
      `${snapshot.gridQuality.powerFactor} (${snapshot.gridQuality.powerFactorGrade})`,
      snapshot.todayPvKwh,
      snapshot.todayLoadKwh,
      snapshot.selfSufficiencyPct,
      snapshot.carbon.todayGreenReductionTon,
    ])
  );
  lines.push('');

  // 二、光储充与 VPP 四本收益明账
  lines.push(row(['【二、四本收益明账（今日 / 本月 / 本年，单位：元）】']));
  lines.push(
    row([
      '账本科目',
      '今日收益(元)',
      '本月累计(元)',
      '本年累计(元)',
      '今日占比(%)',
      '明细说明',
    ])
  );
  const { month, year } = snapshot.fourLedgers;
  lines.push(
    row([
      '光伏收益账',
      todayLedger.pv.totalYuan,
      month.pv.totalYuan,
      year.pv.totalYuan,
      todayLedger.sharesPct.pv,
      `自用省电 ¥${todayLedger.pv.selfUseSavingsYuan}（峰¥${todayLedger.pv.selfUsePeakYuan}/平¥${todayLedger.pv.selfUseFlatYuan}/谷¥${todayLedger.pv.selfUseValleyYuan}）+ 上网 ¥${todayLedger.pv.exportRevenueYuan} · 静态回收期 ${todayLedger.pv.staticPaybackYears}年`,
    ])
  );
  lines.push(
    row([
      '园区液冷储能电站账',
      todayLedger.storage.totalYuan,
      month.storage.totalYuan,
      year.storage.totalYuan,
      todayLedger.sharesPct.storage,
      `高峰放电毛收益 ¥${todayLedger.storage.peakDischargeGrossYuan} - 市电充电成本 ¥${todayLedger.storage.gridChargeCostYuan}（VPP分摊参考 ¥${todayLedger.storage.vppShareReferenceYuan}）`,
    ])
  );
  lines.push(
    row([
      '光储充广场账',
      todayLedger.charging.totalYuan,
      month.charging.totalYuan,
      year.charging.totalYuan,
      todayLedger.sharesPct.charging,
      `直流服务费 ¥${todayLedger.charging.dcServiceFeeYuan} + 交流服务费 ¥${todayLedger.charging.acServiceFeeYuan} + 绿电直供增利 ¥${todayLedger.charging.greenDirectBonusYuan} · 今日 ${todayLedger.charging.sessionCount} 车次`,
    ])
  );
  lines.push(
    row([
      'VPP 响应与辅助服务账',
      todayLedger.vpp.totalYuan,
      month.vpp.totalYuan,
      year.vpp.totalYuan,
      todayLedger.sharesPct.vpp,
      `DR 激励 ¥${todayLedger.vpp.drSubsidyYuan} + AGC 调频预留口径 ¥${todayLedger.vpp.agcReserveReservedYuan}`,
    ])
  );
  lines.push(
    row([
      '四本账合计',
      todayLedger.grandTotalYuan,
      month.grandTotalYuan,
      year.grandTotalYuan,
      100,
      `较 BAU 基线今日净增 ¥${snapshot.fourLedgers.todayVsBauDeltaYuan} · 昨日策略多省 ¥${snapshot.fourLedgers.yesterdayExtraSavingsYuan}`,
    ])
  );
  lines.push('');

  // 三、8 栋建筑光伏、负荷、柔性控荷与双碳明细
  lines.push(row(['【三、8 栋建筑实时与今日能碳明细】']));
  lines.push(
    row([
      '楼号',
      '建筑名称',
      '屋顶装机(kWp)',
      '逆变器数',
      '实时光伏(kW)',
      '今日光伏(kWh)',
      '实时负荷(kW)',
      '今日负荷(kWh)',
      '柔性控荷',
      '绿电自给率(%)',
      '今日碳排(tCO2)',
      '今日减碳(tCO2)',
    ])
  );
  for (const b of snapshot.buildings) {
    lines.push(
      row([
        b.code,
        b.name,
        b.pvCapacityKwp,
        b.inverters.length,
        b.pvPowerKw,
        b.todayPvKwh,
        b.loadKw,
        b.todayLoadKwh,
        b.isFlexCurtailed ? `控荷中(-${b.curtailedKw}kW)` : '常规',
        b.carbonOffsetPct,
        b.todayCarbonTon,
        b.todayGreenReductionTon,
      ])
    );
  }
  lines.push('');

  // 四、24 小时分时电价、光伏预测与液冷储能计划
  lines.push(row(['【四、24 小时分时电价、光伏预测与液冷储能充放时序】']));
  lines.push(
    row([
      '时段',
      '分时属性',
      '目录电价(元/kWh)',
      '日前现货(元/MWh)',
      '实时现货(元/MWh)',
      '全园光伏P50(kW)',
      '全园负荷预测(kW)',
      '液冷储能模式',
      '计划功率(kW)',
      '预计SOC(%)',
    ])
  );
  for (let h = 0; h < 24; h += 1) {
    const price = snapshot.priceForecast.hourly[h];
    const pv = snapshot.pvForecastSummary.hourly[h];
    const loadPt = snapshot.hourlyForecast[h];
    const slot = snapshot.storage.schedule24h[h];
    lines.push(
      row([
        `${String(h).padStart(2, '0')}:00`,
        price?.touPeriod ?? '',
        price?.touRetailPriceYuanPerKwh ?? '',
        price?.dayAheadPrice ?? '',
        price?.realTimePrice ?? '',
        pv?.dayAheadP50Kw ?? '',
        loadPt?.loadKw ?? '',
        slot?.modeLabel ?? '',
        slot?.powerKw ?? '',
        slot?.expectedSocPct ?? '',
      ])
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * 触发浏览器下载带 UTF-8 BOM 的今日能碳与收益运行日报 CSV
 */
export function downloadDailyCsvReport(snapshot: ParkTelemetrySnapshot): void {
  const csv = buildDailyCsvContent(snapshot);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateTag = snapshot.timestamp.slice(0, 10);
  const timeTag = snapshot.formattedTime.replace(/:/g, '').slice(0, 4);
  const filename = `零碳智慧园区_VPP运行日报_${dateTag}_${timeTag}.csv`;

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
