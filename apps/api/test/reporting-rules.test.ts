import { describe, expect, it } from 'vitest';
import {
  isValidCalendarDate,
  reportingFilterQuerySchema,
  reportingForecastQuerySchema
} from '@coffee/shared';
import { escapeCsvCell } from '../src/modules/reporting/csv.js';
import {
  buildDemandForecast,
  resolveReportingWindow
} from '../src/modules/reporting/forecast.js';
import {
  classifyOrderForReporting,
  classifyPassPurchaseForReporting,
  evaluateMovementFifoCoverage
} from '../src/modules/reporting/queries.js';

describe('Domain 7 — Reporting Rules & Forecast Unit Tests', () => {
  it('resolves Asia/Phnom_Penh (+07:00) midnight boundaries and equivalent previous period', () => {
    const win = resolveReportingWindow({
      fromDate: '2026-11-20',
      toDate: '2026-11-22'
    });

    // 2026-11-20 00:00:00+07:00 == 2026-11-19T17:00:00.000Z
    expect(win.startUtc.toISOString()).toBe('2026-11-19T17:00:00.000Z');
    // Exclusive end of 2026-11-22 ICT == 2026-11-23 00:00+07:00 == 2026-11-22T17:00:00.000Z
    expect(win.endUtcExclusive.toISOString()).toBe('2026-11-22T17:00:00.000Z');
    expect(win.daysCount).toBe(3);
    expect(win.previousFromDate).toBe('2026-11-17');
    expect(win.previousToDate).toBe('2026-11-19');
    expect(win.localDates).toEqual(['2026-11-20', '2026-11-21', '2026-11-22']);
  });

  it('neutralizes CSV spreadsheet formula injection prefixes and escapes RFC 4180 delimiters', () => {
    expect(escapeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@IMPORTXML')).toBe("'@IMPORTXML");
    expect(escapeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(escapeCsvCell('Iced "Kampot", Latte')).toBe('"Iced ""Kampot"", Latte"');
  });

  it('returns insufficient_history when fewer than 3 active comparable business days exist', () => {
    const forecast = buildDemandForecast({
      branchId: null,
      branchName: 'All Branches',
      observations: [
        { localDate: '2026-11-22', hour: 8, itemCount: 2 },
        { localDate: '2026-11-23', hour: 9, itemCount: 1 }
      ],
      targetStartDate: '2026-11-24',
      horizonDays: 3,
      lookbackDays: 28,
      windowStartDate: '2026-10-27',
      windowEndDate: '2026-11-23'
    });

    expect(forecast.status).toBe('insufficient_history');
    expect(forecast.isAdvisory).toBe(true);
    expect(forecast.sampleDaysCount).toBe(2);
    expect(forecast.minimumRequiredDays).toBe(3);
    expect(forecast.dailyForecasts).toEqual([]);
  });

  it('computes explainable comparable-weekday forecasts when >= 3 active business days exist', () => {
    // 2026-11-09, 2026-11-16, 2026-11-23 are Mondays; 2026-11-30 is next Monday
    const observations = [
      // Mon Nov 9: 2 orders, 4 items
      { localDate: '2026-11-09', hour: 8, itemCount: 2 },
      { localDate: '2026-11-09', hour: 8, itemCount: 2 },
      // Mon Nov 16: 4 orders, 6 items
      { localDate: '2026-11-16', hour: 8, itemCount: 2 },
      { localDate: '2026-11-16', hour: 9, itemCount: 2 },
      { localDate: '2026-11-16', hour: 9, itemCount: 1 },
      { localDate: '2026-11-16', hour: 10, itemCount: 1 },
      // Tue Nov 17: 1 order, 1 item
      { localDate: '2026-11-17', hour: 14, itemCount: 1 }
    ];

    const forecast = buildDemandForecast({
      branchId: 'bkk1-id',
      branchName: 'BKK1 Flagship',
      observations,
      targetStartDate: '2026-11-30', // Monday
      horizonDays: 3,
      lookbackDays: 28,
      windowStartDate: '2026-11-02',
      windowEndDate: '2026-11-29'
    });

    expect(forecast.status).toBe('ready');
    expect(forecast.isAdvisory).toBe(true);
    expect(forecast.sampleDaysCount).toBe(3);
    expect(forecast.dailyForecasts).toHaveLength(3);

    const monday = forecast.dailyForecasts[0]!;
    expect(monday.localDate).toBe('2026-11-30');
    expect(monday.comparableSampleDays).toBe(2);
    expect(monday.usedFallbackAllDays).toBe(false);
    expect(monday.expectedOrders).toBe(3); // mean(2, 4)
    expect(monday.minOrders).toBe(2);
    expect(monday.maxOrders).toBe(4);
    expect(monday.expectedItems).toBe(5); // mean(4, 6)

    // Wednesday (2026-12-02) has 0 prior Wednesday samples -> explicit fallback to all 3 active days
    const wednesday = forecast.dailyForecasts[2]!;
    expect(wednesday.comparableSampleDays).toBe(0);
    expect(wednesday.usedFallbackAllDays).toBe(true);
  });

  it('evaluates FIFO allocation coverage strictly while preserving legitimate zero-cost resolved allocations', () => {
    // 1. Missing allocations -> incomplete
    expect(evaluateMovementFifoCoverage(-18, []).isComplete).toBe(false);
    expect(evaluateMovementFifoCoverage(-18, []).isMissingAllocations).toBe(true);

    // 2. Partial quantity allocation (10 of 18g) -> incomplete
    const partial = evaluateMovementFifoCoverage(-18, [
      {
        movementId: 'm1',
        itemCode: 'espresso_beans',
        quantityConsumed: 10,
        totalCostCents: 90,
        layerCostStatus: 'resolved',
        layerAmbiguous: false
      }
    ]);
    expect(partial.isComplete).toBe(false);
    expect(partial.isPartialAllocation).toBe(true);

    // 3. Unresolved opening layer or ambiguous balance -> incomplete
    const unresolved = evaluateMovementFifoCoverage(-18, [
      {
        movementId: 'm2',
        itemCode: 'espresso_beans',
        quantityConsumed: 18,
        totalCostCents: 0,
        layerCostStatus: 'unresolved_opening_cost',
        layerAmbiguous: false
      }
    ]);
    expect(unresolved.isComplete).toBe(false);
    expect(unresolved.hasUnresolvedOrAmbiguousLayer).toBe(true);

    // 4. Legitimate $0.00 resolved non-ambiguous full allocation -> complete!
    const validZero = evaluateMovementFifoCoverage(-200, [
      {
        movementId: 'm3',
        itemCode: 'filtered_water',
        quantityConsumed: 200,
        totalCostCents: 0,
        layerCostStatus: 'resolved',
        layerAmbiguous: false
      }
    ]);
    expect(validZero.isComplete).toBe(true);
    expect(validZero.fifoCostCents).toBe(0);

    // 5. Complete paid multi-layer allocation -> complete!
    const complete = evaluateMovementFifoCoverage(-18, [
      {
        movementId: 'm4',
        itemCode: 'espresso_beans',
        quantityConsumed: 10,
        totalCostCents: 80,
        layerCostStatus: 'resolved',
        layerAmbiguous: false
      },
      {
        movementId: 'm4',
        itemCode: 'espresso_beans',
        quantityConsumed: 8,
        totalCostCents: 70,
        layerCostStatus: 'resolved',
        layerAmbiguous: false
      }
    ]);
    expect(complete.isComplete).toBe(true);
    expect(complete.fifoCostCents).toBe(150);
  });

  it('classifies order and pass purchase eligibility uniformly', () => {
    const refundedIds = new Set(['o-rev-ok']);
    expect(
      classifyOrderForReporting(
        { id: 'o1', paymentClassification: 'simulated_sandbox', status: 'completed', verificationStatus: 'simulated_not_real' },
        refundedIds
      )
    ).toBe('sandbox');
    expect(
      classifyOrderForReporting(
        { id: 'o2', paymentClassification: 'real_external', status: 'paid', verificationStatus: 'provider_evidence_received' },
        refundedIds
      )
    ).toBe('pending_verification');
    expect(
      classifyOrderForReporting(
        { id: 'o-rev-ok', paymentClassification: 'real_external', status: 'canceled', verificationStatus: 'reversed' },
        refundedIds
      )
    ).toBe('verified');
    expect(
      classifyPassPurchaseForReporting({
        paymentClassification: 'real_external',
        verificationStatus: 'unverified'
      })
    ).toBe('pending_verification');
    expect(
      classifyPassPurchaseForReporting({
        paymentClassification: 'real_external',
        verificationStatus: 'refunded'
      })
    ).toBe('verified');
  });

  it('rejects impossible calendar dates and accepts valid leap and non-leap ICT dates', () => {
    // Invalid months & days
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('2026-00-10')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('2026-01-32')).toBe(false);
    expect(isValidCalendarDate('2026-02-29')).toBe(false); // 2026 is not a leap year

    // Valid leap day & valid range crossing ICT midnight
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2026-11-20')).toBe(true);

    expect(
      reportingFilterQuerySchema.safeParse({ fromDate: '2026-13-01', toDate: '2026-13-02' }).success
    ).toBe(false);
    expect(
      reportingFilterQuerySchema.safeParse({ fromDate: '2026-02-29', toDate: '2026-03-01' }).success
    ).toBe(false);
    expect(
      reportingForecastQuerySchema.safeParse({ targetStartDate: '2026-13-01' }).success
    ).toBe(false);
    expect(
      reportingFilterQuerySchema.safeParse({ fromDate: '2024-02-29', toDate: '2024-03-01' }).success
    ).toBe(true);
  });
});
