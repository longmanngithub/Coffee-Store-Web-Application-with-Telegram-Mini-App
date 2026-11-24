import type {
  BranchOperationsReportDto,
  DeliveryReportDto,
  DemandForecastReportDto,
  InventoryMarginReportDto,
  ReportingCsvType,
  ReportingOverviewDto,
  SalesAndPaymentsReportDto
} from '@coffee/shared';

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function rowLine(cells: unknown[]): string {
  return cells.map((c) => escapeCsvCell(c)).join(',');
}

function formatCentsUsd(cents: number): string {
  return (cents / 100).toFixed(2);
}

export type ReportCsvPayload =
  | { type: 'overview'; data: ReportingOverviewDto }
  | { type: 'sales'; data: SalesAndPaymentsReportDto }
  | { type: 'operations'; data: BranchOperationsReportDto }
  | { type: 'inventory_margin'; data: InventoryMarginReportDto }
  | { type: 'forecast'; data: DemandForecastReportDto }
  | { type: 'delivery'; data: DeliveryReportDto };

export function buildReportCsv(payload: ReportCsvPayload): { csv: string; rowCount: number } {
  const lines: string[] = [];
  const generatedAt = new Date().toISOString();

  if (payload.type === 'forecast') {
    const d = payload.data;
    lines.push(rowLine(['Report Type', 'Demand Forecast (Advisory)']));
    lines.push(rowLine(['Timezone', d.timezone]));
    lines.push(rowLine(['Branch Scope', d.branchName]));
    lines.push(rowLine(['Historical Window (ICT)', `${d.windowStartDate} to ${d.windowEndDate}`]));
    lines.push(rowLine(['Active Sample Days', d.sampleDaysCount]));
    lines.push(rowLine(['Status', d.status]));
    lines.push(rowLine(['Generated At (UTC)', generatedAt]));
    lines.push('');
    lines.push(
      rowLine([
        'Target Date (ICT)',
        'Weekday',
        'Comparable Sample Days',
        'Fallback All Days',
        'Expected Orders',
        'Min Orders',
        'Max Orders',
        'Expected Items',
        'Suggested Baristas',
        'Confidence Note'
      ])
    );
    for (const day of d.dailyForecasts) {
      lines.push(
        rowLine([
          day.localDate,
          day.weekdayLabelEn,
          day.comparableSampleDays,
          day.usedFallbackAllDays ? 'yes' : 'no',
          day.expectedOrders,
          day.minOrders,
          day.maxOrders,
          day.expectedItems,
          day.suggestedBaristas,
          day.confidenceNoteEn
        ])
      );
    }
    return { csv: `${lines.join('\r\n')}\r\n`, rowCount: d.dailyForecasts.length };
  }

  const p = payload.data.period;
  lines.push(rowLine(['Report Type', payload.type]));
  lines.push(rowLine(['From Date (ICT)', p.fromDate]));
  lines.push(rowLine(['To Date (ICT)', p.toDate]));
  lines.push(rowLine(['Timezone', p.timezone]));
  lines.push(rowLine(['Branch Scope', p.branchName]));
  lines.push(rowLine(['Branch Scope Mode', p.branchScopeMode]));
  lines.push(rowLine(['Base Currency', p.currency]));
  lines.push(rowLine(['Active Exchange Rate (KHR/USD)', p.exchangeRateKhrPerUsd]));
  lines.push(rowLine(['PII Excluded', 'yes']));
  lines.push(rowLine(['Generated At (UTC)', generatedAt]));
  lines.push('');

  let dataRows = 0;

  if (payload.type === 'overview') {
    const d = payload.data;
    lines.push(
      rowLine([
        'Metric',
        'USD',
        'KHR',
        'Count'
      ])
    );
    lines.push(
      rowLine([
        'Verified Real Sales',
        d.kpis.verifiedSales ? formatCentsUsd(d.kpis.verifiedSales.usdCents) : 'REDACTED',
        d.kpis.verifiedSales ? d.kpis.verifiedSales.khrRiel : 'REDACTED',
        d.kpis.verifiedOrdersCount
      ])
    );
    lines.push(
      rowLine([
        'Completed Refunds',
        d.kpis.refunds ? formatCentsUsd(d.kpis.refunds.usdCents) : 'REDACTED',
        d.kpis.refunds ? d.kpis.refunds.khrRiel : 'REDACTED',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Net Verified Sales',
        d.kpis.netSales ? formatCentsUsd(d.kpis.netSales.usdCents) : 'REDACTED',
        d.kpis.netSales ? d.kpis.netSales.khrRiel : 'REDACTED',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Average Verified Order',
        d.kpis.averageOrderValue ? formatCentsUsd(d.kpis.averageOrderValue.usdCents) : 'REDACTED',
        d.kpis.averageOrderValue ? d.kpis.averageOrderValue.khrRiel : 'REDACTED',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Pending Verification (Excluded)',
        d.kpis.pendingVerificationAmount
          ? formatCentsUsd(d.kpis.pendingVerificationAmount.usdCents)
          : 'REDACTED',
        d.kpis.pendingVerificationAmount ? d.kpis.pendingVerificationAmount.khrRiel : 'REDACTED',
        d.kpis.pendingVerificationCount
      ])
    );
    lines.push(
      rowLine([
        'Stripe Sandbox (Excluded)',
        d.kpis.sandboxAmount ? formatCentsUsd(d.kpis.sandboxAmount.usdCents) : 'REDACTED',
        d.kpis.sandboxAmount ? d.kpis.sandboxAmount.khrRiel : 'REDACTED',
        d.kpis.sandboxOrdersCount
      ])
    );
    lines.push(rowLine(['Active Queue (Non-Sandbox)', '', '', d.kpis.activeQueueCount]));
    lines.push(rowLine(['Completed Pickups (Non-Sandbox)', '', '', d.kpis.completedPickupsCount]));
    lines.push(rowLine(['Canceled Orders (Non-Sandbox)', '', '', d.kpis.canceledCount]));
    lines.push(rowLine(['No-Show Orders (Non-Sandbox)', '', '', d.kpis.noShowCount]));
    dataRows = 10 + d.dailyTrend.length;
    lines.push('');
    lines.push(rowLine(['Date (ICT)', 'Verified Orders', 'Verified Sales (USD)', 'Verified Sales (KHR)', 'Refunds (USD)', 'Net Sales (USD)', 'Net Sales (KHR)']));
    for (const day of d.dailyTrend) {
      lines.push(
        rowLine([
          day.localDate,
          day.verifiedOrdersCount,
          day.verifiedSalesUsdCents !== null ? formatCentsUsd(day.verifiedSalesUsdCents) : 'REDACTED',
          day.verifiedSalesKhrRiel !== null ? day.verifiedSalesKhrRiel : 'REDACTED',
          day.refundsUsdCents !== null ? formatCentsUsd(day.refundsUsdCents) : 'REDACTED',
          day.netSalesUsdCents !== null ? formatCentsUsd(day.netSalesUsdCents) : 'REDACTED',
          day.netSalesKhrRiel !== null ? day.netSalesKhrRiel : 'REDACTED'
        ])
      );
    }
  } else if (payload.type === 'sales') {
    const d = payload.data;
    const s = d.summary;
    lines.push(rowLine(['Section', 'Label', 'Count', 'Gross (USD)', 'Gross (KHR)', 'Refunded (USD)', 'Net (USD)', 'Net (KHR)']));
    lines.push(
      rowLine([
        'Summary',
        'Verified Drink Sales',
        s.verifiedOrderCount,
        formatCentsUsd(s.verifiedDrinkSales.usdCents),
        s.verifiedDrinkSales.khrRiel,
        formatCentsUsd(s.drinkRefunds.usdCents),
        formatCentsUsd(s.netDrinkSales.usdCents),
        s.netDrinkSales.khrRiel
      ])
    );
    lines.push(
      rowLine([
        'Summary',
        'Verified Prepaid Pass Sales',
        '',
        formatCentsUsd(s.verifiedPrepaidPassSales.usdCents),
        s.verifiedPrepaidPassSales.khrRiel,
        formatCentsUsd(s.prepaidPassRefunds.usdCents),
        formatCentsUsd(s.netPrepaidPassSales.usdCents),
        s.netPrepaidPassSales.khrRiel
      ])
    );
    lines.push(
      rowLine([
        'Summary',
        'Total Verified Sales',
        s.verifiedOrderCount,
        formatCentsUsd(s.totalVerifiedSales.usdCents),
        s.totalVerifiedSales.khrRiel,
        formatCentsUsd(s.totalRefunds.usdCents),
        formatCentsUsd(s.totalNetSales.usdCents),
        s.totalNetSales.khrRiel
      ])
    );
    lines.push(rowLine(['Component', 'Subtotal', '', formatCentsUsd(s.subtotal.usdCents), s.subtotal.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Promo/Manual Discounts', '', formatCentsUsd(s.discount.usdCents), s.discount.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Loyalty Points Discounts', '', formatCentsUsd(s.loyaltyDiscount.usdCents), s.loyaltyDiscount.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Prepaid Pass Covered', '', formatCentsUsd(s.passCovered.usdCents), s.passCovered.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Service Charge', '', formatCentsUsd(s.serviceCharge.usdCents), s.serviceCharge.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Exclusive Tax', '', formatCentsUsd(s.exclusiveTax.usdCents), s.exclusiveTax.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Inclusive Tax', '', formatCentsUsd(s.inclusiveTax.usdCents), s.inclusiveTax.khrRiel, '', '', '']));
    lines.push(rowLine(['Component', 'Tips', '', formatCentsUsd(s.tips.usdCents), s.tips.khrRiel, '', '', '']));
    lines.push(
      rowLine([
        'Excluded',
        'Awaiting Staff Verification (Orders)',
        s.pendingVerificationOrderCount,
        formatCentsUsd(s.pendingVerificationOrderAmount.usdCents),
        s.pendingVerificationOrderAmount.khrRiel,
        '',
        '',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Excluded',
        'Awaiting Staff Verification (Passes)',
        s.pendingVerificationPassCount,
        formatCentsUsd(s.pendingVerificationPassAmount.usdCents),
        s.pendingVerificationPassAmount.khrRiel,
        '',
        '',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Excluded',
        'Stripe Sandbox Test Orders',
        s.sandboxOrderCount,
        formatCentsUsd(s.sandboxOrderAmount.usdCents),
        s.sandboxOrderAmount.khrRiel,
        '',
        '',
        ''
      ])
    );
    for (const pm of d.paymentMethodBreakdown) {
      lines.push(
        rowLine([
          'Payment Method',
          pm.labelEn,
          pm.orderOrPurchaseCount,
          formatCentsUsd(pm.grossAmount.usdCents),
          pm.grossAmount.khrRiel,
          formatCentsUsd(pm.refundedAmount.usdCents),
          formatCentsUsd(pm.netAmount.usdCents),
          pm.netAmount.khrRiel
        ])
      );
    }
    lines.push('');
    lines.push(rowLine(['Product', 'Qty Sold', 'Orders', 'Gross (USD)', 'Discount (USD)', 'Net (USD)', 'Net (KHR)']));
    for (const prod of d.productPerformance) {
      lines.push(
        rowLine([
          prod.productName,
          prod.quantitySold,
          prod.orderCount,
          formatCentsUsd(prod.grossItemRevenue.usdCents),
          formatCentsUsd(prod.allocatedDiscountCents),
          formatCentsUsd(prod.netItemRevenue.usdCents),
          prod.netItemRevenue.khrRiel
        ])
      );
    }
    dataRows = 14 + d.paymentMethodBreakdown.length + d.productPerformance.length;
  } else if (payload.type === 'operations') {
    const d = payload.data;
    lines.push(rowLine(['Metric', 'Value', 'Notes']));
    lines.push(rowLine(['Total Non-Sandbox Orders', d.exceptionsAndCancellations.totalOrdersInPeriod, '']));
    lines.push(rowLine(['Web Orders', d.channelVolume.web, '']));
    lines.push(rowLine(['Telegram Orders', d.channelVolume.telegram, '']));
    lines.push(rowLine(['POS Orders', d.channelVolume.pos, '']));
    lines.push(rowLine(['Avg Prep Minutes', d.timingMetrics.avgPrepMinutes ?? 'N/A', `n=${d.timingMetrics.prepSampleCount}`]));
    lines.push(rowLine(['Avg Pickup Wait Minutes', d.timingMetrics.avgPickupWaitMinutes ?? 'N/A', `n=${d.timingMetrics.pickupWaitSampleCount}`]));
    lines.push(rowLine(['Canceled Orders', d.exceptionsAndCancellations.canceledCount, `${d.exceptionsAndCancellations.cancellationRatePct}%`]));
    lines.push(rowLine(['No-Show Orders', d.exceptionsAndCancellations.noShowCount, `${d.exceptionsAndCancellations.noShowRatePct}%`]));
    lines.push(rowLine(['Closed Register Sessions', d.registerDiscrepancies.sessionsClosedCount, `Discrepancy count: ${d.registerDiscrepancies.sessionsWithDiscrepancyCount}`]));
    lines.push(
      rowLine([
        'Total Abs Register Discrepancy (USD)',
        d.registerDiscrepancies.totalAbsDiscrepancy
          ? formatCentsUsd(d.registerDiscrepancies.totalAbsDiscrepancy.usdCents)
          : 'REDACTED',
        d.registerDiscrepancies.totalAbsDiscrepancy
          ? `${d.registerDiscrepancies.totalAbsDiscrepancy.khrRiel} KHR`
          : 'Requires reports.revenue.read'
      ])
    );
    lines.push(rowLine(['Checklist Completion Rate (%)', d.checklistCompliance.completionRatePct ?? 'N/A', `Completed ${d.checklistCompliance.completedOrApprovedCount}/${d.checklistCompliance.totalRunsCount}, Missed ${d.checklistCompliance.missedCount}`]));
    lines.push(rowLine(['Equipment Downtime Minutes', d.equipmentDowntime.recordedDowntimeMinutes, d.equipmentDowntime.telemetryNote]));
    lines.push('');
    lines.push(rowLine(['ICT Hour', 'Total Orders', 'Verified Orders', 'Web', 'Telegram', 'POS']));
    for (const h of d.hourlyVolume) {
      lines.push(rowLine([h.label, h.totalOrders, h.verifiedOrders, h.webOrders, h.telegramOrders, h.posOrders]));
    }
    dataRows = 12 + d.hourlyVolume.length;
  } else if (payload.type === 'inventory_margin') {
    const d = payload.data;
    const m = d.marginSummary;
    lines.push(rowLine(['Margin Status', m.status, m.warningMessageEn ?? 'Complete']));
    lines.push(rowLine(['Margin Basis', m.marginBasis, m.marginBasis === 'costed_subset_only' ? 'Matched fully costed verified orders only' : '']));
    lines.push(
      rowLine([
        'Net Verified Drink Revenue (All Period USD)',
        m.netVerifiedDrinkRevenue ? formatCentsUsd(m.netVerifiedDrinkRevenue.usdCents) : 'REDACTED',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Costed Orders Net Revenue (USD)',
        !d.canViewFinancials
          ? 'REDACTED'
          : m.costedOrdersNetRevenue
            ? formatCentsUsd(m.costedOrdersNetRevenue.usdCents)
            : 'Unavailable',
        ''
      ])
    );
    lines.push(
      rowLine([
        'Costed Orders FIFO COGS (USD)',
        !d.canViewFinancials
          ? 'REDACTED'
          : m.costedOrdersFifoCogs
            ? formatCentsUsd(m.costedOrdersFifoCogs.usdCents)
            : 'Unavailable',
        ''
      ])
    );
    lines.push(rowLine(['Recorded FIFO COGS (All Consumptions USD)', m.recordedFifoCogs ? formatCentsUsd(m.recordedFifoCogs.usdCents) : 'REDACTED', '']));
    lines.push(
      rowLine([
        m.status === 'partial_missing_costs' ? 'Partial Gross Margin — Costed Subset (USD)' : 'Gross Margin (USD)',
        !d.canViewFinancials
          ? 'REDACTED'
          : m.grossMargin
            ? formatCentsUsd(m.grossMargin.usdCents)
            : 'Unavailable',
        m.grossMarginPct !== null ? `${m.grossMarginPct}%` : 'N/A'
      ])
    );
    lines.push(rowLine(['Cost Coverage (%)', m.costCoveragePct ?? 'N/A', `Costed ${m.costedVerifiedDrinkOrdersCount}/${m.verifiedDrinkOrdersCount}`]));
    lines.push(rowLine(['Unresolved Opening Cost Items', m.unresolvedOpeningCostItemsCount, `Unresolved layers: ${m.unresolvedOpeningCostLayersCount}`]));
    lines.push(rowLine(['Points Earned / Redeemed / Reversed (pts)', `${d.loyaltyAndPasses.pointsEarned} / ${d.loyaltyAndPasses.pointsRedeemed} / ${d.loyaltyAndPasses.pointsReversed}`, '']));
    lines.push(rowLine(['Pass Drinks Finalized / Forfeited / Reversed (drinks)', `${d.loyaltyAndPasses.passDrinksFinalized} / ${d.loyaltyAndPasses.passDrinksForfeited} / ${d.loyaltyAndPasses.passDrinksReversedOrReleased}`, '']));
    lines.push('');
    lines.push(rowLine(['Item Code', 'Item Name', 'Unit', 'Consumed Qty', 'Wasted Qty', 'Recorded FIFO Cost (USD)', 'Unresolved / Incomplete Cost']));
    for (const item of d.ingredientUsage) {
      lines.push(
        rowLine([
          item.itemCode,
          item.itemName,
          item.unit,
          item.consumedQuantity,
          item.wastedQuantity,
          item.recordedFifoCost ? formatCentsUsd(item.recordedFifoCost.usdCents) : 'REDACTED',
          item.hasUnresolvedOpeningCost ? 'yes' : 'no'
        ])
      );
    }
    dataRows = 11 + d.ingredientUsage.length;
  } else if (payload.type === 'delivery') {
    const d = payload.data;
    lines.push(rowLine(['Summary Metric', 'Value', 'Notes']));
    lines.push(rowLine(['Pickup Orders (Non-Sandbox)', d.summary.pickupOrdersCount, '']));
    lines.push(rowLine(['Delivery Orders (Non-Sandbox)', d.summary.deliveryOrdersCount, `${d.summary.deliverySharePct}%`]));
    lines.push(rowLine(['Delivered Orders', d.summary.deliveredCount, '']));
    lines.push(rowLine(['Failed Attempts', d.summary.failedAttemptsCount, '']));
    lines.push(rowLine(['Returned to Branch', d.summary.returnedToBranchCount, '']));
    lines.push(
      rowLine([
        'Verified Delivery Fee Revenue (USD)',
        d.summary.verifiedDeliveryFeeRevenue
          ? formatCentsUsd(d.summary.verifiedDeliveryFeeRevenue.usdCents)
          : 'REDACTED',
        d.summary.verifiedDeliveryFeeRevenue
          ? `${d.summary.verifiedDeliveryFeeRevenue.khrRiel} KHR`
          : 'REDACTED'
      ])
    );
    lines.push(rowLine(['Avg Dispatch Wait (min)', d.summary.avgDispatchWaitMinutes ?? 'N/A', '']));
    lines.push(rowLine(['Avg Transit Time (min)', d.summary.avgTransitMinutes ?? 'N/A', '']));
    lines.push(rowLine(['Avg Total Delivery Time (min)', d.summary.avgTotalDeliveryMinutes ?? 'N/A', `p90: ${d.summary.p90TotalDeliveryMinutes ?? 'N/A'}`]));
    lines.push('');
    lines.push(rowLine(['Channel (Source Platform)', 'Pickup Orders', 'Delivery Orders']));
    for (const ch of d.channelByFulfillment) {
      lines.push(rowLine([ch.sourcePlatform, ch.pickupCount, ch.deliveryCount]));
    }
    lines.push('');
    lines.push(rowLine(['Driver', 'Assigned', 'Delivered', 'Failed Attempts', 'Returned', 'Avg Transit (min)']));
    for (const w of d.driverWorkload) {
      lines.push(
        rowLine([
          w.driverName,
          w.assignedCount,
          w.deliveredCount,
          w.failedAttemptsCount,
          w.returnedCount,
          w.avgTransitMinutes ?? 'N/A'
        ])
      );
    }
    lines.push('');
    lines.push(rowLine(['Branch', 'Pickup Orders', 'Delivery Orders', 'Delivered', 'Failed Attempts', 'Verified Delivery Fees (USD)']));
    for (const b of d.branchBreakdown) {
      lines.push(
        rowLine([
          b.branchName,
          b.pickupCount,
          b.deliveryCount,
          b.deliveredCount,
          b.failedAttemptsCount,
          b.verifiedDeliveryFees ? formatCentsUsd(b.verifiedDeliveryFees.usdCents) : 'REDACTED'
        ])
      );
    }
    dataRows = 9 + d.channelByFulfillment.length + d.driverWorkload.length + d.branchBreakdown.length;
  }

  return { csv: `${lines.join('\r\n')}\r\n`, rowCount: dataRows };
}

export function buildCsvFilename(
  reportType: ReportingCsvType,
  fromDate: string,
  toDate: string
): string {
  return `kampot-report-${reportType}-${fromDate}-to-${toDate}.csv`;
}
