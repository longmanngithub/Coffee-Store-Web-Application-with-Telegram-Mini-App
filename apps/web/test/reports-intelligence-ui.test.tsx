import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DemandForecastReportDto,
  InventoryMarginReportDto,
  PickupLocationDto,
  ReportingOverviewDto,
  SalesAndPaymentsReportDto,
  StaffUserDto
} from '@coffee/shared';
import * as StaffAuthContextModule from '../src/features/staff/StaffAuthContext.js';
import { StaffDashboardPage } from '../src/features/staff/StaffDashboardPage.js';
import { StaffReportsPage } from '../src/features/staff/StaffReportsPage.js';
import {
  canStaffAccessReports,
  canStaffExportReportTab,
  canStaffViewReportTab
} from '../src/features/staff/reportingUiHelpers.js';
import { StaffShell } from '../src/layouts/StaffShell.js';
import { api } from '../src/lib/apiClient.js';
import { I18nProvider, useI18n } from '../src/lib/i18n.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const branchAId = '11111111-1111-4111-8111-111111111111';
const nowIso = '2026-11-24T01:00:00.000Z';

const branchLocations: PickupLocationDto[] = [
  {
    id: branchAId,
    merchantId: 'merch-1',
    slug: 'bkk1-flagship',
    name: 'Kampot Coffee — BKK1 Flagship',
    district: 'BKK1',
    address: 'St 51, BKK1',
    pickupInstructions: 'Counter pickup',
    operatingHoursText: '06:30–20:30',
    latitude: 11.55,
    longitude: 104.92,
    isOpen: true,
    isDefault: true,
    sortOrder: 0
  }
];

const ownerStaff: StaffUserDto = {
  id: 'owner-u1',
  email: 'admin@coffee.local',
  displayName: 'Kampot Owner',
  role: 'admin',
  roleKey: 'merchant_owner',
  roleName: 'Merchant Owner',
  permissions: [
    'orders.read',
    'orders.export',
    'reports.revenue.read',
    'payments.read',
    'catalog.read',
    'ops.checklists.manage',
    'ops.maintenance.manage',
    'ops.schedules.manage'
  ],
  branchScopeMode: 'all_branches',
  branchIds: [],
  isActive: true,
  createdAt: nowIso,
  updatedAt: nowIso
};

const sampleOverview: ReportingOverviewDto = {
  period: {
    fromDate: '2026-11-18',
    toDate: '2026-11-24',
    previousFromDate: '2026-11-11',
    previousToDate: '2026-11-17',
    daysCount: 7,
    timezone: 'Asia/Phnom_Penh',
    branchId: null,
    branchName: 'All Branches (Business-Wide)',
    branchScopeMode: 'all_branches',
    isBusinessWide: true,
    currency: 'USD',
    exchangeRateKhrPerUsd: 4100,
    roundingStep: 100
  },
  canViewFinancials: true,
  kpis: {
    verifiedSales: { usdCents: 3125, khrRiel: 128100 },
    refunds: { usdCents: 125, khrRiel: 5100 },
    netSales: { usdCents: 3000, khrRiel: 123000 },
    verifiedOrdersCount: 5,
    averageOrderValue: { usdCents: 625, khrRiel: 25600 },
    activeQueueCount: 2,
    activeQueueBreakdown: { paid: 1, preparing: 1, readyForPickup: 0 },
    completedPickupsCount: 4,
    canceledCount: 1,
    noShowCount: 0,
    pendingVerificationCount: 1,
    pendingVerificationAmount: { usdCents: 700, khrRiel: 28700 },
    sandboxOrdersCount: 2,
    sandboxAmount: { usdCents: 1400, khrRiel: 57400 },
    zeroDollarPassOrPointsOrdersCount: 1
  },
  deltas: {
    verifiedOrdersCount: { currentValue: 5, previousValue: 4, deltaValue: 1, deltaPct: 25 },
    verifiedSalesUsdCents: { currentValue: 3125, previousValue: 2500, deltaValue: 625, deltaPct: 25 },
    netSalesUsdCents: { currentValue: 3000, previousValue: 2500, deltaValue: 500, deltaPct: 20 },
    averageOrderValueUsdCents: { currentValue: 625, previousValue: 625, deltaValue: 0, deltaPct: 0 }
  },
  dailyTrend: [
    {
      localDate: '2026-11-24',
      verifiedOrdersCount: 5,
      verifiedSalesUsdCents: 3125,
      verifiedSalesKhrRiel: 128100,
      refundsUsdCents: 125,
      netSalesUsdCents: 3000,
      netSalesKhrRiel: 123000
    }
  ],
  channelSplit: { web: 2, telegram: 2, pos: 1, total: 5 },
  catalogAvailability: { totalProducts: 160, soldOutProducts: 0 },
  topProducts: [
    {
      productId: 'p1',
      productName: 'Kampot Iced Latte',
      unitsSold: 5,
      revenue: { usdCents: 2250, khrRiel: 92300 }
    }
  ],
  branchBreakdown: [
    {
      branchId: branchAId,
      branchName: 'Kampot Coffee — BKK1 Flagship',
      verifiedOrdersCount: 5,
      verifiedSales: { usdCents: 3125, khrRiel: 128100 },
      refunds: { usdCents: 125, khrRiel: 5100 },
      netSales: { usdCents: 3000, khrRiel: 123000 },
      pendingVerificationCount: 1,
      pendingVerificationAmount: { usdCents: 700, khrRiel: 28700 },
      sandboxCount: 2,
      activeQueueCount: 2
    }
  ]
};

const sampleSalesReport: SalesAndPaymentsReportDto = {
  period: sampleOverview.period,
  summary: {
    verifiedDrinkSales: { usdCents: 1625, khrRiel: 66600 },
    drinkRefunds: { usdCents: 125, khrRiel: 5100 },
    netDrinkSales: { usdCents: 1500, khrRiel: 61500 },
    verifiedPrepaidPassSales: { usdCents: 1500, khrRiel: 61500 },
    prepaidPassRefunds: { usdCents: 0, khrRiel: 0 },
    netPrepaidPassSales: { usdCents: 1500, khrRiel: 61500 },
    totalVerifiedSales: { usdCents: 3125, khrRiel: 128100 },
    totalRefunds: { usdCents: 125, khrRiel: 5100 },
    totalNetSales: { usdCents: 3000, khrRiel: 123000 },
    verifiedOrderCount: 5,
    paidOrderCountExcludingZeroDue: 4,
    zeroDollarPassOrPointsOrdersCount: 1,
    averageOrderValue: { usdCents: 406, khrRiel: 16600 },
    subtotal: { usdCents: 1400, khrRiel: 57400 },
    discount: { usdCents: 50, khrRiel: 2100 },
    loyaltyDiscount: { usdCents: 50, khrRiel: 2100 },
    passCovered: { usdCents: 400, khrRiel: 16400 },
    serviceCharge: { usdCents: 25, khrRiel: 1000 },
    exclusiveTax: { usdCents: 100, khrRiel: 4100 },
    inclusiveTax: { usdCents: 0, khrRiel: 0 },
    tips: { usdCents: 100, khrRiel: 4100 },
    pendingVerificationOrderCount: 1,
    pendingVerificationOrderAmount: { usdCents: 700, khrRiel: 28700 },
    pendingVerificationPassCount: 0,
    pendingVerificationPassAmount: { usdCents: 0, khrRiel: 0 },
    sandboxOrderCount: 2,
    sandboxOrderAmount: { usdCents: 1400, khrRiel: 57400 },
    duplicateSettlementClaimsPreventedOrFlagged: 0,
    ambiguousLegacyPassSettlementsCount: 0
  },
  previousPeriodComparison: {
    verifiedOrderCount: { currentValue: 5, previousValue: 4, deltaValue: 1, deltaPct: 25 },
    totalVerifiedSalesUsdCents: { currentValue: 3125, previousValue: 2500, deltaValue: 625, deltaPct: 25 },
    totalRefundsUsdCents: { currentValue: 125, previousValue: 0, deltaValue: 125, deltaPct: null },
    totalNetSalesUsdCents: { currentValue: 3000, previousValue: 2500, deltaValue: 500, deltaPct: 20 },
    averageOrderValueUsdCents: { currentValue: 406, previousValue: 400, deltaValue: 6, deltaPct: 1.5 }
  },
  paymentMethodBreakdown: [],
  dailySeries: sampleOverview.dailyTrend,
  productPerformance: [],
  modifierPerformance: [],
  branchBreakdown: sampleOverview.branchBreakdown
};

const sampleInvReport: InventoryMarginReportDto = {
  period: sampleOverview.period,
  canViewFinancials: true,
  valuationPolicyStatus: 'configured_staging_pending_finance_signoff',
  marginSummary: {
    status: 'partial_missing_costs',
    marginBasis: 'costed_subset_only',
    netVerifiedDrinkRevenue: { usdCents: 1500, khrRiel: 61500 },
    costedOrdersNetRevenue: { usdCents: 600, khrRiel: 24600 },
    costedOrdersFifoCogs: { usdCents: 300, khrRiel: 12300 },
    recordedFifoCogs: { usdCents: 300, khrRiel: 12300 },
    grossMargin: { usdCents: 300, khrRiel: 12300 },
    grossMarginPct: 50,
    verifiedDrinkOrdersCount: 4,
    costedVerifiedDrinkOrdersCount: 2,
    uncostedVerifiedDrinkOrdersCount: 2,
    costCoveragePct: 50,
    partialCoverageBreakdown: {
      missingMovementsCount: 1,
      missingAllocationsCount: 1,
      partialAllocationsCount: 0,
      unresolvedLayerOrdersCount: 0,
      zeroCostCompleteOrdersCount: 0
    },
    unresolvedOpeningCostItemsCount: 3,
    unresolvedOpeningCostLayersCount: 2,
    unresolvedOpeningCostInventoryQuantity: 100,
    warningMessageEn: 'Partial cost coverage (50%): 2 verified orders lack complete FIFO costs.',
    warningMessageKh: 'ថ្លៃដើមគ្របដណ្តប់ 50% នៃការកម្ម៉ង់។'
  },
  ingredientUsage: [],
  wasteByReason: [],
  totalWasteCost: { usdCents: 80, khrRiel: 3300 },
  stockAlerts: [],
  loyaltyAndPasses: {
    pointsEarned: 62,
    pointsRedeemed: 50,
    pointsReversed: 0,
    stampsEarned: 1,
    stampsRedeemed: 0,
    loyaltyDiscountGranted: { usdCents: 50, khrRiel: 2100 },
    passDrinksReservedOrFinalized: 1,
    passDrinksFinalized: 1,
    passDrinksForfeited: 0,
    passDrinksReversedOrReleased: 0,
    passCoveredValue: { usdCents: 400, khrRiel: 16400 },
    passUpgradeCharges: { usdCents: 50, khrRiel: 2100 },
    verifiedPassPurchasesCount: 1,
    verifiedPassPurchasesAmount: { usdCents: 1500, khrRiel: 61500 }
  }
};

const sampleInsufficientForecast: DemandForecastReportDto = {
  status: 'insufficient_history',
  isAdvisory: true,
  timezone: 'Asia/Phnom_Penh',
  branchId: null,
  branchName: 'All Branches (Business-Wide)',
  horizonDays: 7,
  lookbackDays: 28,
  windowStartDate: '2026-10-27',
  windowEndDate: '2026-11-23',
  sampleDaysCount: 1,
  totalSampleOrdersCount: 2,
  minimumRequiredDays: 3,
  methodSummaryEn: 'Comparable-weekday mean across trailing 28 ICT days.',
  methodSummaryKh: 'មធ្យមភាគតាមថ្ងៃប្រហាក់ប្រហែល ២៨ ថ្ងៃ (ICT)។',
  dailyForecasts: [],
  hourlyDistribution: [],
  advisoryNotesEn: 'Advisory only: found 1 active business day; at least 3 comparable days required.',
  advisoryNotesKh: 'សម្រាប់តែការណែនាំ៖ មានទិន្នន័យសកម្មតែ ១ ថ្ងៃប៉ុណ្ណោះ។'
};

function LocaleSwitchHelper() {
  const { locale, toggleLocale } = useI18n();
  return (
    <button type="button" onClick={toggleLocale}>
      SwitchLocale:{locale}
    </button>
  );
}

function renderWithApp(ui: React.ReactElement, initialPath = '/staff/reports') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <PlatformProvider overrideAdapter={createWebAdapter()}>
      <QueryClientProvider client={qc}>
        <I18nProvider>
          <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
              <Route
                path="/staff/*"
                element={
                  <>
                    <LocaleSwitchHelper />
                    {ui}
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>
    </PlatformProvider>
  );
}

describe('Domain 7 Reporting & Intelligence UI', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    window.localStorage.clear();
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it('StaffDashboardPage uses server-side staffReports.overview instead of staffOrders.list(all)', async () => {
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: ownerStaff,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    const listAllSpy = vi.spyOn(api.staffOrders, 'list');
    const overviewSpy = vi
      .spyOn(api.staffReports, 'overview')
      .mockResolvedValue({ overview: sampleOverview });
    spies.push(listAllSpy, overviewSpy);
    spies.push(
      vi.spyOn(api.store, 'get').mockResolvedValue({
        store: {
          storeName: 'Kampot Coffee',
          tagline: 'Specialty Pickup',
          pickupAddress: '#28 Street 306, Phnom Penh',
          isOpen: true,
          pickupInstructions: '',
          operatingHoursText: '',
          currency: 'USD',
          updatedAt: nowIso
        },
        locations: branchLocations
      })
    );
    spies.push(
      vi.spyOn(api.payments, 'cutluyUsage').mockResolvedValue({
        configured: false,
        plan: null,
        limit: null,
        used: null,
        remaining: null,
        periodStart: null,
        periodEnd: null
      })
    );

    renderWithApp(<StaffDashboardPage />, '/staff/dashboard');

    await waitFor(
      () => expect(screen.getAllByText('$30.00').length).toBeGreaterThanOrEqual(1),
      { timeout: 5000 }
    );
    expect(overviewSpy).toHaveBeenCalled();
    expect(listAllSpy).not.toHaveBeenCalled();
    expect(screen.getAllByText('123,000 ៛').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Open Full Reports')).toBeInTheDocument();
  });

  it('StaffReportsPage renders tabs, incomplete-cost warning, insufficient-history forecast, and Khmer toggle', async () => {
    const user = userEvent.setup();
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: ownerStaff,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(
      vi.spyOn(api.store, 'get').mockResolvedValue({
        store: {
          storeName: 'Kampot Coffee',
          tagline: 'Specialty Pickup',
          pickupAddress: '#28 Street 306, Phnom Penh',
          isOpen: true,
          pickupInstructions: '',
          operatingHoursText: '',
          currency: 'USD',
          updatedAt: nowIso
        },
        locations: branchLocations
      })
    );
    spies.push(
      vi.spyOn(api.staffReports, 'sales').mockResolvedValue({ report: sampleSalesReport })
    );
    spies.push(
      vi.spyOn(api.staffReports, 'inventoryMargin').mockResolvedValue({ report: sampleInvReport })
    );
    spies.push(
      vi.spyOn(api.staffReports, 'forecast').mockResolvedValue({
        forecast: sampleInsufficientForecast
      })
    );

    renderWithApp(<StaffReportsPage />, '/staff/reports');

    await waitFor(
      () => expect(screen.getAllByText('$31.25').length).toBeGreaterThanOrEqual(1),
      { timeout: 5000 }
    );
    expect(screen.getAllByText('$30.00').length).toBeGreaterThanOrEqual(1);

    // Switch to Inventory, Margin & Loyalty tab -> incomplete cost warning + costed subset label visible
    await user.click(screen.getByRole('tab', { name: 'Inventory, Margin & Loyalty' }));
    await waitFor(
      () =>
        expect(
          screen.getByText('Incomplete Cost Coverage — Advisory Margin Only')
        ).toBeInTheDocument(),
      { timeout: 5000 }
    );
    expect(screen.getByText('Partial Margin (Costed Orders Subset Only)')).toBeInTheDocument();
    expect(screen.getByText('$6.00')).toBeInTheDocument();

    // Switch to Demand Forecast tab -> insufficient history visible
    await user.click(screen.getByRole('tab', { name: 'Demand Forecast' }));
    await waitFor(
      () =>
        expect(
          screen.getByText('Insufficient Historical Data for Demand Forecast')
        ).toBeInTheDocument(),
      { timeout: 5000 }
    );

    // Toggle Khmer locale
    await user.click(screen.getByText('SwitchLocale:en'));
    expect(
      screen.getByText('ទិន្នន័យប្រវត្តិមិនគ្រប់គ្រាន់សម្រាប់ការព្យាករណ៍')
    ).toBeInTheDocument();
  });

  it('hides Sales & Export for barista without reports.revenue.read and paginates drilldowns with filter resets', async () => {
    const user = userEvent.setup();
    const baristaStaff: StaffUserDto = {
      ...ownerStaff,
      id: 'barista-u1',
      email: 'barista@coffee.local',
      displayName: 'Sok Barista',
      role: 'staff',
      roleKey: 'barista',
      roleName: 'Barista',
      permissions: ['orders.read', 'payments.read', 'catalog.read'],
      branchScopeMode: 'selected_branches',
      branchIds: [branchAId]
    };

    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: baristaStaff,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(
      vi.spyOn(api.store, 'get').mockResolvedValue({
        store: {
          storeName: 'Kampot Coffee',
          tagline: 'Specialty Pickup',
          pickupAddress: '#28 Street 306, Phnom Penh',
          isOpen: true,
          pickupInstructions: '',
          operatingHoursText: '',
          currency: 'USD',
          updatedAt: nowIso
        },
        locations: branchLocations
      })
    );
    spies.push(
      vi.spyOn(api.staffReports, 'operations').mockResolvedValue({
        report: {
          period: { ...sampleOverview.period, branchId: branchAId, branchName: 'BKK1 Flagship', branchScopeMode: 'selected_branches', isBusinessWide: false },
          canViewFinancials: false,
          privacyNotice: 'Payroll excluded.',
          hourlyVolume: [{ hour: 8, label: '08:00', totalOrders: 3, verifiedOrders: 2, webOrders: 2, telegramOrders: 1, posOrders: 0 }],
          channelVolume: { web: 2, telegram: 1, pos: 0, total: 3 },
          timingMetrics: { prepSampleCount: 2, avgPrepMinutes: 4, medianPrepMinutes: 4, p90PrepMinutes: 5, pickupWaitSampleCount: 2, avgPickupWaitMinutes: 2, medianPickupWaitMinutes: 2 },
          exceptionsAndCancellations: { totalOrdersInPeriod: 3, completedCount: 2, canceledCount: 1, cancellationRatePct: 33.3, noShowCount: 0, noShowRatePct: 0, exceptionsCount: 0, topCancelReasons: [] },
          registerDiscrepancies: { sessionsClosedCount: 1, sessionsPendingApprovalCount: 0, sessionsWithDiscrepancyCount: 1, totalAbsDiscrepancy: null, netDiscrepancy: null },
          checklistCompliance: { totalRunsCount: 1, completedOrApprovedCount: 1, missedCount: 0, overdueOpenCount: 0, completionRatePct: 100 },
          equipmentDowntime: { ticketsOpenedCount: 0, ticketsClosedCount: 0, openOutOfServiceTicketsCount: 0, currentlyOutOfServiceUnitsCount: 0, recordedDowntimeMinutes: 0, telemetryNote: 'Simulated only.' },
          previousPeriodComparison: {
            totalOrders: { currentValue: 3, previousValue: 2, deltaValue: 1, deltaPct: 50 },
            canceledCount: { currentValue: 1, previousValue: 0, deltaValue: 1, deltaPct: null },
            noShowCount: { currentValue: 0, previousValue: 0, deltaValue: 0, deltaPct: 0 },
            missedChecklistsCount: { currentValue: 0, previousValue: 0, deltaValue: 0, deltaPct: 0 }
          }
        }
      })
    );
    spies.push(
      vi.spyOn(api.staffReports, 'inventoryMargin').mockResolvedValue({
        report: {
          ...sampleInvReport,
          canViewFinancials: false,
          marginSummary: {
            ...sampleInvReport.marginSummary,
            status: 'unavailable',
            marginBasis: 'unavailable',
            netVerifiedDrinkRevenue: null,
            costedOrdersNetRevenue: null,
            costedOrdersFifoCogs: null,
            recordedFifoCogs: null,
            grossMargin: null,
            grossMarginPct: null,
            costedVerifiedDrinkOrdersCount: 0,
            uncostedVerifiedDrinkOrdersCount: 4,
            costCoveragePct: 0
          },
          totalWasteCost: null
        }
      })
    );
    const drilldownSpy = vi
      .spyOn(api.staffReports, 'drilldown')
      .mockImplementation(async (params) => {
        const offset = params.offset ?? 0;
        const limit = params.limit ?? 25;
        const rows =
          offset === 0
            ? Array.from({ length: 25 }, (_, i) => ({ runId: `r-${i}`, localRunDate: '2026-11-24', branchName: 'BKK1 Flagship', status: 'completed', dueAt: nowIso }))
            : [{ runId: 'r-25', localRunDate: '2026-11-23', branchName: 'BKK1 Flagship', status: 'completed', dueAt: nowIso }];
        return {
          drilldown: {
            kind: params.kind,
            period: sampleOverview.period,
            totalCount: 26,
            limit,
            offset,
            piiRedacted: true,
            columns: [
              { key: 'localRunDate', labelEn: 'Run Date (ICT)', labelKh: 'ថ្ងៃអនុវត្ត' },
              { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' }
            ],
            rows
          }
        };
      });
    spies.push(drilldownSpy);

    renderWithApp(<StaffReportsPage />, '/staff/reports');

    await waitFor(
      () => expect(screen.getByText('Requires reports.revenue.read')).toBeInTheDocument(),
      { timeout: 5000 }
    );
    expect(screen.queryByRole('tab', { name: 'Sales & Payments' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();

    // Open Checklists drilldown -> page 1 (offset 0), then advance to page 2 (offset 25)
    await user.click(screen.getByRole('button', { name: 'Checklists' }));
    await waitFor(() => expect(screen.getByText('Page 1 of 2')).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText(/Showing 1–25 of 26 records/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next Page' }));
    await waitFor(() => expect(screen.getByText('Page 2 of 2')).toBeInTheDocument(), { timeout: 5000 });
    expect(drilldownSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'checklists', branchId: branchAId, limit: 25, offset: 25 })
    );
    expect(screen.getByText(/Showing 26–26 of 26 records/)).toBeInTheDocument();

    // Changing date preset while modal or afterwards resets page back to page 1 (offset 0)
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await user.click(screen.getByRole('button', { name: 'Checklists' }));
    await waitFor(() => expect(screen.getByText('Page 1 of 2')).toBeInTheDocument(), { timeout: 5000 });
    expect(drilldownSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'checklists', offset: 0 })
    );
  });

  it('matches report tabs, export CTA, and nav controls strictly to effective permissions even when role is legacy admin', async () => {
    // 1. Custom role classified as legacy 'admin' (e.g. payments.verify / ops.training.manage) WITHOUT reporting permissions
    const customAdminNoReporting: StaffUserDto = {
      ...ownerStaff,
      id: 'custom-adm-none',
      email: 'custom.admin.none@coffee.local',
      displayName: 'Custom Admin No Reports',
      role: 'admin',
      roleKey: 'custom_hr_trainer',
      roleName: 'Training Coordinator',
      permissions: ['ops.training.manage', 'payments.verify'],
      branchScopeMode: 'selected_branches',
      branchIds: [branchAId]
    };

    expect(canStaffAccessReports(customAdminNoReporting)).toBe(false);
    expect(canStaffViewReportTab(customAdminNoReporting, 'sales')).toBe(false);
    expect(canStaffViewReportTab(customAdminNoReporting, 'operations')).toBe(false);
    expect(canStaffViewReportTab(customAdminNoReporting, 'inventory_margin')).toBe(false);
    expect(canStaffViewReportTab(customAdminNoReporting, 'forecast')).toBe(false);
    expect(canStaffExportReportTab(customAdminNoReporting, 'sales')).toBe(false);
    expect(canStaffExportReportTab(customAdminNoReporting, 'operations')).toBe(false);

    // 2. Custom role classified as 'admin' (orders.read + catalog.availability.toggle) without reports.revenue.read or orders.export
    const customAdminOpsOnly: StaffUserDto = {
      ...customAdminNoReporting,
      roleKey: 'custom_ops_supervisor',
      permissions: ['orders.read', 'catalog.availability.toggle']
    };
    expect(canStaffAccessReports(customAdminOpsOnly)).toBe(true);
    expect(canStaffViewReportTab(customAdminOpsOnly, 'sales')).toBe(false);
    expect(canStaffViewReportTab(customAdminOpsOnly, 'operations')).toBe(true);
    expect(canStaffExportReportTab(customAdminOpsOnly, 'operations')).toBe(false);

    // 3. Authorized finance role (Accountant)
    const accountantStaff: StaffUserDto = {
      ...ownerStaff,
      role: 'admin',
      roleKey: 'accountant',
      permissions: ['orders.read', 'orders.export', 'reports.revenue.read', 'payments.read']
    };
    expect(canStaffAccessReports(accountantStaff)).toBe(true);
    expect(canStaffViewReportTab(accountantStaff, 'sales')).toBe(true);
    expect(canStaffExportReportTab(accountantStaff, 'sales')).toBe(true);

    // 4. Merchant Owner resolves via roleKey === 'merchant_owner' in permission resolver even when granted array is empty
    const resolvedOwner: StaffUserDto = {
      ...ownerStaff,
      role: 'admin',
      roleKey: 'merchant_owner',
      permissions: []
    };
    expect(canStaffAccessReports(resolvedOwner)).toBe(true);
    expect(canStaffViewReportTab(resolvedOwner, 'sales')).toBe(true);
    expect(canStaffExportReportTab(resolvedOwner, 'sales')).toBe(true);

    // Render StaffShell & StaffReportsPage for customAdminNoReporting -> nav hides Reports, page shows restriction notice without querying sales
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: customAdminNoReporting,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    const salesSpy = vi.spyOn(api.staffReports, 'sales');
    spies.push(salesSpy);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    render(
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <QueryClientProvider client={qc}>
          <I18nProvider>
            <MemoryRouter initialEntries={['/staff/reports']}>
              <Routes>
                <Route path="/staff/*" element={<StaffShell />}>
                  <Route path="reports" element={<StaffReportsPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </I18nProvider>
        </QueryClientProvider>
      </PlatformProvider>
    );

    expect(await screen.findByText('Reporting access restricted')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(salesSpy).not.toHaveBeenCalled();
  });

  it('StaffDashboardPage renders Executive Admin & Floor Operations views plus SSE status, defaulting Baristas to Floor Operations', async () => {
    const user = userEvent.setup();
    const baristaStaff: StaffUserDto = {
      ...ownerStaff,
      id: 'barista-1',
      displayName: 'Sokha Barista',
      role: 'staff',
      roleKey: 'barista',
      roleName: 'Barista',
      permissions: ['orders.read', 'orders.fulfill', 'catalog.availability.toggle']
    };

    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: baristaStaff,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(
      vi.spyOn(api.store, 'get').mockResolvedValue({
        store: {
          storeName: 'Kampot Coffee',
          tagline: 'Specialty Pickup',
          pickupAddress: '#28 Street 306, Phnom Penh',
          isOpen: true,
          pickupInstructions: '',
          operatingHoursText: '',
          currency: 'USD',
          updatedAt: nowIso
        },
        locations: branchLocations
      })
    );
    const overviewSpy = vi
      .spyOn(api.staffReports, 'overview')
      .mockResolvedValue({ overview: { ...sampleOverview, canViewFinancials: false } });
    const floorOrdersSpy = vi.spyOn(api.staffOrders, 'list').mockResolvedValue({ orders: [] });
    const cutluySpy = vi.spyOn(api.payments, 'cutluyUsage');
    spies.push(overviewSpy, floorOrdersSpy, cutluySpy);

    const { unmount } = renderWithApp(<StaffDashboardPage />, '/staff/dashboard');

    // Barista sees Floor Operations directly without Executive Admin toggle or CutLuy API call
    expect(await screen.findByText('Floor Shift Board')).toBeInTheDocument();
    expect(screen.getByText('Live Floor Queue')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Executive Admin' })).toBeNull();
    expect(cutluySpy).not.toHaveBeenCalled();
    expect(floorOrdersSpy).toHaveBeenCalled();
    unmount();

    // Owner sees both Executive Admin & Floor Operations toggle + SSE status pill
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: ownerStaff,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    overviewSpy.mockResolvedValue({ overview: sampleOverview });
    cutluySpy.mockResolvedValue({
      configured: false,
      plan: null,
      limit: null,
      used: null,
      remaining: null,
      periodStart: null,
      periodEnd: null
    });

    renderWithApp(<StaffDashboardPage />, '/staff/dashboard');
    expect(await screen.findByRole('button', { name: 'Executive Admin' })).toBeInTheDocument();
    const floorBtn = screen.getByRole('button', { name: 'Floor Operations' });
    await user.click(floorBtn);
    expect(await screen.findByText('Floor Shift Board')).toBeInTheDocument();
  });
});
