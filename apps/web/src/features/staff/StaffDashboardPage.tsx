import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Calculator,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  DollarSign,
  Flame,
  Globe,
  Minus,
  Navigation,
  QrCode,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  TrendingUp,
  Truck
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  formatKhrRiel,
  formatUsdCents,
  type OrderDto,
  type ReportingOverviewDayBucketDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { StaffDashboardSkeleton } from '../../design-system/PageSkeletons.js';
import { OrderStatusBadge, StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';
import {
  canStaffAccessReports,
  canStaffViewReportTab,
  filterAccessibleBranches,
  formatDeltaLabel,
  formatDualAmount,
  getPresetRange,
  hasAnyStaffPermission,
  hasStaffPermission,
  type ReportingPreset
} from './reportingUiHelpers.js';

type DashboardViewMode = 'admin' | 'staff';

export function StaffDashboardPage() {
  const { staff } = useStaffAuth();
  const { t, locale } = useI18n();

  const canViewAdminDashboard = hasAnyStaffPermission(staff, [
    'reports.revenue.read',
    'merchant.settings.write',
    'merchant.roles.manage'
  ]);
  const [selectedViewMode, setSelectedViewMode] = useState<DashboardViewMode | null>(null);
  const effectiveMode: DashboardViewMode = canViewAdminDashboard
    ? (selectedViewMode ?? 'admin')
    : 'staff';

  const [preset, setPreset] = useState<Exclude<ReportingPreset, 'custom'>>('7d');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  const range = useMemo(() => getPresetRange(preset), [preset]);

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    staleTime: 30_000
  });

  const staffBranch = useOptionalStaffBranch();
  const workspaceBranchId = staffBranch?.activeBranchId ?? '';
  const isWorkspaceBranchLocked = staffBranch?.isLocked ?? false;
  const accessibleBranches = useMemo(
    () => filterAccessibleBranches(storeQuery.data?.locations ?? [], staff),
    [storeQuery.data?.locations, staff]
  );

  const effectiveBranchId = useMemo(() => {
    if (isWorkspaceBranchLocked && workspaceBranchId) return workspaceBranchId;
    if (selectedBranchId === '__all__') return undefined;
    if (selectedBranchId) return selectedBranchId;
    if (workspaceBranchId) return workspaceBranchId;
    if (staff?.branchScopeMode === 'selected_branches' && accessibleBranches.length === 1) {
      return accessibleBranches[0]!.id;
    }
    return undefined;
  }, [
    isWorkspaceBranchLocked,
    workspaceBranchId,
    selectedBranchId,
    staff?.branchScopeMode,
    accessibleBranches
  ]);

  const activeBranchObj = useMemo(
    () => accessibleBranches.find((b) => b.id === effectiveBranchId) ?? accessibleBranches[0] ?? null,
    [accessibleBranches, effectiveBranchId]
  );

  const canQueryOverview = hasAnyStaffPermission(staff, [
    'reports.revenue.read',
    'orders.read',
    'catalog.read'
  ]);
  const overviewQuery = useQuery({
    queryKey: ['staff-reports', 'overview', range.fromDate, range.toDate, effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (
        await api.staffReports.overview({
          fromDate: range.fromDate,
          toDate: range.toDate,
          branchId: effectiveBranchId
        })
      ).overview,
    enabled: canQueryOverview
  });

  const cutluyUsageQuery = useQuery({
    queryKey: ['cutluy-usage'],
    queryFn: () => api.payments.cutluyUsage(),
    enabled:
      effectiveMode === 'admin' &&
      hasAnyStaffPermission(staff, ['merchant.settings.read', 'reports.revenue.read']),
    staleTime: 30_000
  });

  const canReadOrders = hasAnyStaffPermission(staff, ['orders.read', 'orders.fulfill']);
  // Keep Admin view strictly on server-side staffReports.overview; only load live queue feed in Staff Floor view.
  const floorOrdersQuery = useQuery({
    queryKey: ['staff-orders', 'floor-dashboard', effectiveBranchId ?? 'all'],
    queryFn: () => api.staffOrders.list('paid,preparing,ready_for_pickup'),
    enabled: effectiveMode === 'staff' && canReadOrders,
    staleTime: 15_000
  });

  const floorCapacityBranchId = effectiveBranchId ?? activeBranchObj?.id;
  const floorCapacityQuery = useQuery({
    queryKey: ['staff-capacity', floorCapacityBranchId ?? 'none'],
    queryFn: () => api.staffCapacity.get(floorCapacityBranchId!),
    enabled: effectiveMode === 'staff' && Boolean(floorCapacityBranchId),
    staleTime: 15_000
  });

  const filteredFloorOrders: OrderDto[] = useMemo(() => {
    const raw = floorOrdersQuery.data?.orders ?? [];
    if (!effectiveBranchId) return raw;
    return raw.filter((o) => o.pickupLocationId === effectiveBranchId);
  }, [floorOrdersQuery.data?.orders, effectiveBranchId]);

  if (effectiveMode === 'admin' && overviewQuery.isLoading) {
    return <StaffDashboardSkeleton />;
  }
  if (effectiveMode === 'staff' && canReadOrders && floorOrdersQuery.isLoading && !overviewQuery.data) {
    return <StaffDashboardSkeleton />;
  }

  const overview = overviewQuery.data;
  const store = storeQuery.data?.store;
  const merchantSlug = getActiveMerchantSlug();
  const canViewFinancials = overview?.canViewFinancials ?? false;
  const netDual = formatDualAmount(overview?.kpis.netSales);
  const grossDual = formatDualAmount(overview?.kpis.verifiedSales);
  const aovDual = formatDualAmount(overview?.kpis.averageOrderValue);
  const pendingDual = formatDualAmount(overview?.kpis.pendingVerificationAmount);
  const sandboxDual = formatDualAmount(overview?.kpis.sandboxAmount);

  const activeChartMetric = canViewFinancials ? chartMetric : 'orders';
  const netDelta = formatDeltaLabel(overview?.deltas.netSalesUsdCents, 'usd');
  const ordersDelta = formatDeltaLabel(overview?.deltas.verifiedOrdersCount, 'count');
  const aovDelta = formatDeltaLabel(overview?.deltas.averageOrderValueUsdCents, 'usd');

  const buckets = overview?.dailyTrend ?? [];
  const totalOrders = overview?.channelSplit.total ?? 0;
  const telegramCount = overview?.channelSplit.telegram ?? 0;
  const webCount = overview?.channelSplit.web ?? 0;
  const posCount = overview?.channelSplit.pos ?? 0;

  const paidOrdersCount = filteredFloorOrders.filter((o) => o.status === 'paid').length;
  const preparingOrdersCount = filteredFloorOrders.filter((o) => o.status === 'preparing').length;
  const readyOrdersCount = filteredFloorOrders.filter((o) => o.status === 'ready_for_pickup').length;

  const floorQuickLinks = [
    canReadOrders
      ? {
          to: buildMerchantPath('/staff/orders', merchantSlug),
          title: 'Live Orders',
          subtitle: 'Verify payments & handoff pickups',
          icon: ClipboardList
        }
      : null,
    canReadOrders
      ? {
          to: buildMerchantPath('/staff/kds', merchantSlug),
          title: 'Barista KDS',
          subtitle: 'Prep queue & item-level stations',
          icon: Flame
        }
      : null,
    canReadOrders
      ? {
          to: buildMerchantPath('/staff/pos', merchantSlug),
          title: 'Counter POS',
          subtitle: 'Walk-in & pass-covered orders',
          icon: Calculator
        }
      : null,
    hasAnyStaffPermission(staff, ['catalog.availability.toggle', 'catalog.read', 'orders.fulfill'])
      ? {
          to: buildMerchantPath('/staff/availability', merchantSlug),
          title: 'Availability',
          subtitle: 'Toggle 86’d drinks & branch stock',
          icon: SlidersHorizontal
        }
      : null,
    hasAnyStaffPermission(staff, [
      'ops.self.access',
      'ops.schedules.manage',
      'ops.checklists.manage'
    ])
      ? {
          to: buildMerchantPath('/staff/operations', merchantSlug),
          title: 'Staff & Daily Ops',
          subtitle: 'Shifts, kiosk clock-in & checklists',
          icon: CalendarClock
        }
      : null,
    hasAnyStaffPermission(staff, ['catalog.read', 'catalog.write', 'merchant.branches.overrides'])
      ? {
          to: buildMerchantPath('/staff/inventory', merchantSlug),
          title: 'Inventory & Stock',
          subtitle: 'FEFO lots, BoM & stock transfers',
          icon: Boxes
        }
      : null,
    hasAnyStaffPermission(staff, ['delivery.dispatch.read', 'delivery.dispatch.manage'])
      ? {
          to: buildMerchantPath('/staff/delivery', merchantSlug),
          title: 'Delivery Dispatch',
          subtitle: 'Assign riders & monitor routes',
          icon: Truck
        }
      : null,
    hasStaffPermission(staff, 'delivery.driver.access')
      ? {
          to: buildMerchantPath('/staff/driver', merchantSlug),
          title: 'Driver Workspace',
          subtitle: 'Active drop-offs & PIN handoffs',
          icon: Navigation
        }
      : null
  ].filter((item): item is NonNullable<typeof item> => item !== null);

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            {locale === 'kh' ? 'ផ្ទាំងគ្រប់គ្រងសង្ខេប' : 'Dashboard'}
            {activeBranchObj && effectiveBranchId ? (
              <span
                className="ml-2.5 inline-block align-middle rounded-full px-3 py-0.5 text-[0.75rem] font-semibold"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                {activeBranchObj.name}
              </span>
            ) : null}
          </h1>
          <p className="mt-0.5 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {effectiveMode === 'admin'
              ? t('reports.dashboard_subtitle')
              : 'Live branch queue, KDS capacity, and daily floor shortcuts'}{' '}
            · {staff?.displayName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Dual-View Role Mode Switcher (Admin / Floor Staff) */}
          {canViewAdminDashboard ? (
            <div
              className="inline-flex rounded-full border p-1"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)'
              }}
              role="group"
              aria-label="Dashboard perspective"
            >
              <button
                type="button"
                aria-pressed={effectiveMode === 'admin'}
                onClick={() => setSelectedViewMode('admin')}
                className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-all"
                style={{
                  backgroundColor: effectiveMode === 'admin' ? 'var(--bg-surface)' : 'transparent',
                  color: effectiveMode === 'admin' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: effectiveMode === 'admin' ? 'var(--shadow-card)' : 'none'
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Executive Admin</span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveMode === 'staff'}
                onClick={() => setSelectedViewMode('staff')}
                className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-all"
                style={{
                  backgroundColor: effectiveMode === 'staff' ? 'var(--bg-surface)' : 'transparent',
                  color: effectiveMode === 'staff' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: effectiveMode === 'staff' ? 'var(--shadow-card)' : 'none'
                }}
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Floor Operations</span>
              </button>
            </div>
          ) : null}

          {store ? <StoreOpenBadge isOpen={store.isOpen} /> : null}
          {effectiveMode === 'admin' && canStaffAccessReports(staff) ? (
            <Link
              to={buildMerchantPath('/staff/reports', merchantSlug)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-4 py-1.5 text-[0.875rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
            >
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
              <span>{t('reports.open_reports')}</span>
            </Link>
          ) : null}
          {canReadOrders ? (
            <Link
              to={buildMerchantPath('/staff/orders', merchantSlug)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-opacity hover:opacity-95"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--on-accent)'
              }}
            >
              <span>{locale === 'kh' ? 'បើកជួរកម្ម៉ង់ផ្ទាល់' : 'Open Live Queue'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>

      {effectiveMode === 'admin' ? (
        <div key="dashboard-admin-view" className="animate-tab-panel space-y-6">
          {/* ICT Date Preset & Branch Filter Strip */}
          <div
            className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
              >
                {t('reports.timezone_badge')}
              </span>
              <div
                className="inline-flex rounded-full p-1"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
                role="group"
                aria-label="Business date range"
              >
                {(
                  [
                    { id: 'today', label: t('reports.filter.preset_today') },
                    { id: '7d', label: t('reports.filter.preset_7d') },
                    { id: '30d', label: t('reports.filter.preset_30d') }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={preset === opt.id}
                    onClick={() => setPreset(opt.id)}
                    className="min-h-[30px] cursor-pointer rounded-full px-3 text-[0.75rem] font-semibold transition-all"
                    style={{
                      backgroundColor: preset === opt.id ? 'var(--bg-surface)' : 'transparent',
                      color: preset === opt.id ? 'var(--text-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {overview ? (
                <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {overview.period.fromDate} → {overview.period.toDate}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="dashboard-branch-select"
                className="text-[0.75rem] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('reports.filter.branch')}
              </label>
              <div className="min-w-[210px]">
                <AnimatedSelect
                  id="dashboard-branch-select"
                  size="sm"
                  searchable
                  disabled={isWorkspaceBranchLocked}
                  aria-label={t('reports.filter.branch')}
                  value={effectiveBranchId ?? '__all__'}
                  onChange={(val) => {
                    setSelectedBranchId(val);
                    if (val !== '__all__' && staffBranch) {
                      staffBranch.setActiveBranchId(val);
                    }
                  }}
                  options={[
                    ...(staff?.branchScopeMode !== 'selected_branches'
                      ? [{ value: '__all__', label: t('reports.filter.all_branches') }]
                      : []),
                    ...accessibleBranches.map((loc) => ({ value: loc.id, label: loc.name }))
                  ]}
                />
              </div>
            </div>
          </div>

          {overviewQuery.isError ? (
            <ErrorBanner
              title="Unable to load dashboard metrics"
              message={
                overviewQuery.error instanceof Error ? overviewQuery.error.message : 'Please retry.'
              }
            />
          ) : null}

          {/* KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              index={0}
              label={t('reports.net_sales')}
              value={canViewFinancials ? netDual.primary : 'Restricted'}
              secondaryValue={canViewFinancials ? netDual.secondary : null}
              sublabel={
                canViewFinancials
                  ? `${t('reports.verified_sales')}: ${grossDual.primary}`
                  : 'Requires reports.revenue.read'
              }
              delta={netDelta}
              icon={DollarSign}
              accent="var(--accent-primary)"
            />
            <KpiCard
              index={1}
              label={t('reports.order_count')}
              value={String(overview?.kpis.verifiedOrdersCount ?? 0)}
              sublabel={`${overview?.kpis.activeQueueBreakdown.paid ?? 0} paid · ${overview?.kpis.activeQueueBreakdown.preparing ?? 0} preparing · ${overview?.kpis.activeQueueBreakdown.readyForPickup ?? 0} ready`}
              delta={ordersDelta}
              icon={ClipboardList}
              accent="var(--price-accent)"
            />
            <KpiCard
              index={2}
              label={locale === 'kh' ? 'បានបញ្ចប់ & បោះបង់' : 'Completed Pickups'}
              value={String(overview?.kpis.completedPickupsCount ?? 0)}
              sublabel={`${overview?.kpis.canceledCount ?? 0} canceled · ${overview?.kpis.noShowCount ?? 0} no-show`}
              icon={CheckCircle2}
              accent="var(--accent-primary)"
            />
            <KpiCard
              index={3}
              label={t('reports.aov')}
              value={canViewFinancials ? aovDual.primary : 'Restricted'}
              secondaryValue={canViewFinancials ? aovDual.secondary : null}
              sublabel={`${overview?.catalogAvailability.totalProducts ?? 0} items · ${overview?.catalogAvailability.soldOutProducts ?? 0} sold out`}
              delta={aovDelta}
              icon={TrendingUp}
            />
          </div>

          {/* Payment Classification Separation Notice (Real vs Evidence Pending vs Sandbox Excluded) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              className="surface-card rounded-2xl border px-4 py-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-semibold">{t('reports.pending_verification')}</div>
              <div className="tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {overview?.kpis.pendingVerificationCount ?? 0} item(s) ·{' '}
                {canViewFinancials
                  ? `${pendingDual.primary}${pendingDual.secondary ? ` (${pendingDual.secondary})` : ''}`
                  : 'Restricted'}{' '}
                — excluded from verified revenue until staff-verified
              </div>
            </div>
            <div
              className="surface-card rounded-2xl border px-4 py-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-semibold">{t('reports.sandbox_excluded')}</div>
              <div className="tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {overview?.kpis.sandboxOrdersCount ?? 0} test order(s) ·{' '}
                {canViewFinancials
                  ? `${sandboxDual.primary}${sandboxDual.secondary ? ` (${sandboxDual.secondary})` : ''}`
                  : 'Restricted'}{' '}
                — permanently excluded from real revenue
              </div>
            </div>
          </div>

          {/* CutLuy KHQR Quota Strip */}
          {cutluyUsageQuery.data?.configured ? (
            <section className="animate-section-reveal surface-card flex flex-wrap items-center justify-between gap-4 rounded-3xl px-5 py-4">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  <QrCode className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="flex items-center gap-2 text-[0.9375rem] font-bold">
                    <span>CutLuy KHQR Quota</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      {cutluyUsageQuery.data.plan ?? 'free'}
                    </span>
                  </div>
                  <p className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {cutluyUsageQuery.data.used ?? 0} of {cutluyUsageQuery.data.limit ?? 50} transactions used ·{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {cutluyUsageQuery.data.remaining ?? 0} remaining
                    </strong>{' '}
                    this 30-day cycle
                  </p>
                </div>
              </div>
              {hasStaffPermission(staff, 'merchant.settings.read') ? (
                <Link
                  to={buildMerchantPath('/staff/settings', merchantSlug)}
                  className="inline-flex min-h-[34px] items-center rounded-full border px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
                >
                  Payment Settings
                </Link>
              ) : null}
            </section>
          ) : null}

          {/* Charts Row: ICT Trend Chart + Order Status / Channel Split */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="animate-section-reveal surface-card flex flex-col justify-between gap-5 rounded-3xl p-5 lg:col-span-8">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[1rem] font-bold tracking-tight">
                      {overview?.period.daysCount ?? 7}-Day ICT Performance
                    </h2>
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {hoveredDayIdx !== null && buckets[hoveredDayIdx]
                        ? `${buckets[hoveredDayIdx]!.localDate}: ${
                            canViewFinancials
                              ? `${formatUsdCents(buckets[hoveredDayIdx]!.netSalesUsdCents ?? 0)} (${formatKhrRiel(buckets[hoveredDayIdx]!.netSalesKhrRiel ?? 0)})`
                              : 'Restricted'
                          } · ${buckets[hoveredDayIdx]!.verifiedOrdersCount} verified`
                        : 'Hover or focus a column to inspect ICT business-day totals'}
                    </p>
                  </div>

                  <div
                    className="inline-flex rounded-full p-1"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                    role="group"
                    aria-label="Chart metric"
                  >
                    <button
                      type="button"
                      aria-pressed={activeChartMetric === 'revenue'}
                      onClick={() => setChartMetric('revenue')}
                      disabled={!canViewFinancials}
                      className="min-h-[30px] cursor-pointer rounded-full px-3 text-[0.75rem] font-semibold transition-all disabled:opacity-50"
                      style={{
                        backgroundColor: activeChartMetric === 'revenue' ? 'var(--bg-surface)' : 'transparent',
                        color: activeChartMetric === 'revenue' ? 'var(--text-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      Net Sales
                    </button>
                    <button
                      type="button"
                      aria-pressed={activeChartMetric === 'orders'}
                      onClick={() => setChartMetric('orders')}
                      className="min-h-[30px] cursor-pointer rounded-full px-3 text-[0.75rem] font-semibold transition-all"
                      style={{
                        backgroundColor: activeChartMetric === 'orders' ? 'var(--bg-surface)' : 'transparent',
                        color: activeChartMetric === 'orders' ? 'var(--text-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      Orders
                    </button>
                  </div>
                </div>

                <PeriodSummaryStrip
                  buckets={buckets}
                  metric={activeChartMetric}
                />
              </div>

              <PeriodBarChart
                buckets={buckets.slice(-14)}
                metric={activeChartMetric}
                hoveredIdx={hoveredDayIdx}
                onHover={setHoveredDayIdx}
              />
            </section>

            {/* Order Status Donut + Channel Split */}
            <section className="animate-section-reveal surface-card flex flex-col justify-between gap-5 rounded-3xl p-5 lg:col-span-4">
              <div className="space-y-4">
                <h2 className="text-[1rem] font-bold tracking-tight">Order Status Mix</h2>
                <StatusDonutChart
                  completed={overview?.kpis.completedPickupsCount ?? 0}
                  active={overview?.kpis.activeQueueCount ?? 0}
                  canceled={overview?.kpis.canceledCount ?? 0}
                />
              </div>

              <div
                className="space-y-2.5 border-t pt-4"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between text-[0.8125rem] font-semibold">
                  <span>Order Channels (Non-Sandbox)</span>
                  <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {totalOrders} total
                  </span>
                </div>
                <div
                  className="flex h-2.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div
                    style={{
                      width: `${totalOrders > 0 ? Math.round((telegramCount / totalOrders) * 100) : 34}%`,
                      backgroundColor: 'var(--accent-primary)'
                    }}
                  />
                  <div
                    style={{
                      width: `${totalOrders > 0 ? Math.round((webCount / totalOrders) * 100) : 33}%`,
                      backgroundColor: 'var(--price-accent)'
                    }}
                  />
                  <div
                    style={{
                      width: `${totalOrders > 0 ? Math.round((posCount / totalOrders) * 100) : 33}%`,
                      backgroundColor: 'var(--text-secondary)'
                    }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Send className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    Telegram ({telegramCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Globe className="h-3 w-3" style={{ color: 'var(--price-accent)' }} aria-hidden="true" />
                    Web ({webCount})
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Store className="h-3 w-3" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                    POS ({posCount})
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* Bottom Row: Top Selling Products + Branch Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="animate-section-reveal surface-card space-y-4 rounded-3xl p-5 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h2 className="text-[1rem] font-bold tracking-tight">Top Selling Items</h2>
                {canStaffViewReportTab(staff, 'sales') ? (
                  <Link
                    to={buildMerchantPath('/staff/reports', merchantSlug)}
                    className="inline-flex min-h-[30px] items-center rounded-full px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Product Breakdown
                  </Link>
                ) : null}
              </div>

              {(overview?.topProducts.length ?? 0) === 0 ? (
                <p className="py-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  Verified product sales will appear here once orders are verified.
                </p>
              ) : (
                <div className="space-y-3.5">
                  {overview!.topProducts.map((prod, idx) => {
                    const maxUnits = overview!.topProducts[0]?.unitsSold ?? 1;
                    const pct = Math.max(8, Math.round((prod.unitsSold / Math.max(1, maxUnits)) * 100));
                    return (
                      <div key={`${prod.productName}-${idx}`} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[0.875rem]">
                          <div className="flex items-center gap-2 font-semibold">
                            <span
                              className="tabular-nums flex h-6 w-6 items-center justify-center rounded-full text-[0.75rem] font-bold"
                              style={{
                                backgroundColor: idx === 0 ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                                color: idx === 0 ? 'var(--accent-primary)' : 'var(--text-secondary)'
                              }}
                            >
                              {idx + 1}
                            </span>
                            <span>{prod.productName}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                              {prod.unitsSold} sold
                            </span>
                            {canViewFinancials && prod.revenue ? (
                              <span className="tabular-nums font-bold" style={{ color: 'var(--price-accent)' }}>
                                {formatUsdCents(prod.revenue.usdCents)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: 'var(--accent-primary)' }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="animate-section-reveal surface-card overflow-hidden rounded-3xl lg:col-span-6">
              <div
                className="flex items-center justify-between border-b px-5 py-4"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <h2 className="text-[1rem] font-bold tracking-tight">Branch Performance Summary</h2>
                {canStaffAccessReports(staff) ? (
                  <Link
                    to={buildMerchantPath('/staff/reports', merchantSlug)}
                    className="inline-flex min-h-[30px] items-center rounded-full px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Drilldown & CSV
                  </Link>
                ) : null}
              </div>

              {!canViewFinancials || (overview?.branchBreakdown.length ?? 0) === 0 ? (
                <div className="p-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {canViewFinancials
                    ? 'No branch activity recorded in this ICT period.'
                    : 'Financial branch totals require reports.revenue.read permission.'}
                </div>
              ) : (
                <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {overview!.branchBreakdown.slice(0, 6).map((b) => (
                    <div
                      key={b.branchId}
                      className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div>
                        <div className="text-[0.875rem] font-semibold">{b.branchName}</div>
                        <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {b.verifiedOrdersCount} verified · {b.activeQueueCount} in queue ·{' '}
                          {b.pendingVerificationCount} pending
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="tabular-nums text-[0.875rem] font-bold" style={{ color: 'var(--price-accent)' }}>
                          {formatUsdCents(b.netSales.usdCents)}
                        </div>
                        <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {formatKhrRiel(b.netSales.khrRiel)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        <div key="dashboard-staff-view" className="animate-tab-panel space-y-6">
          {/* Staff Floor Branch Selector Bar */}
          <div
            className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className="rounded-full px-3 py-1 text-[0.75rem] font-semibold"
                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
              >
                Floor Shift Board
              </span>
              {floorCapacityQuery.data?.capacity ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-semibold"
                  style={{
                    backgroundColor: floorCapacityQuery.data.capacity.isPaused
                      ? 'var(--signal-danger-bg)'
                      : 'var(--bg-subtle)',
                    color: floorCapacityQuery.data.capacity.isPaused
                      ? 'var(--signal-danger)'
                      : 'var(--text-primary)'
                  }}
                >
                  {floorCapacityQuery.data.capacity.isPaused
                    ? 'Branch Ordering Paused'
                    : `Est. Prep ~${floorCapacityQuery.data.capacity.estimatedLeadTimeMinutes}m`}
                </span>
              ) : null}
            </div>

            {accessibleBranches.length > 0 ? (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="floor-branch-select"
                  className="text-[0.75rem] font-semibold"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('reports.filter.branch')}
                </label>
                <div className="min-w-[210px]">
                  <AnimatedSelect
                    id="floor-branch-select"
                    size="sm"
                    searchable
                    disabled={isWorkspaceBranchLocked}
                    aria-label={t('reports.filter.branch')}
                    value={effectiveBranchId ?? '__all__'}
                    onChange={(val) => {
                      setSelectedBranchId(val);
                      if (val !== '__all__' && staffBranch) {
                        staffBranch.setActiveBranchId(val);
                      }
                    }}
                    options={[
                      ...(staff?.branchScopeMode !== 'selected_branches'
                        ? [{ value: '__all__', label: t('reports.filter.all_branches') }]
                        : []),
                      ...accessibleBranches.map((loc) => ({ value: loc.id, label: loc.name }))
                    ]}
                  />
                </div>
              </div>
            ) : null}
          </div>

          {/* Floor Operational KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              index={0}
              label="New / Paid Tickets"
              value={String(paidOrdersCount)}
              sublabel="Waiting for barista acceptance"
              icon={ClipboardList}
              accent="var(--accent-primary)"
            />
            <KpiCard
              index={1}
              label="Brewing / Preparing"
              value={String(preparingOrdersCount)}
              sublabel="In progress on espresso & cold bar"
              icon={Flame}
              accent="var(--price-accent)"
            />
            <KpiCard
              index={2}
              label="Ready for Pickup"
              value={String(readyOrdersCount)}
              sublabel="At counter awaiting handoff PIN/QR"
              icon={CheckCircle2}
              accent="var(--signal-ready)"
            />
            <KpiCard
              index={3}
              label="Branch KDS Load"
              value={
                floorCapacityQuery.data?.capacity
                  ? `${floorCapacityQuery.data.capacity.activeOrdersCount}/${floorCapacityQuery.data.capacity.maxConcurrentOrders}`
                  : `${filteredFloorOrders.length} active`
              }
              sublabel={
                overview
                  ? `${overview.catalogAvailability.soldOutProducts} sold out of ${overview.catalogAvailability.totalProducts} menu items`
                  : 'Real-time station utilization'
              }
              icon={Clock}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Live Branch Queue Stream Feed */}
            <section className="animate-section-reveal surface-card overflow-hidden rounded-3xl lg:col-span-7">
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <h2 className="text-[1rem] font-bold tracking-tight">Live Floor Queue</h2>
                  <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    Streams updates automatically via SSE when new orders arrive or advance.
                  </p>
                </div>
                {canReadOrders ? (
                  <div className="flex items-center gap-2">
                    <Link
                      to={buildMerchantPath('/staff/kds', merchantSlug)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Open KDS</span>
                    </Link>
                    <Link
                      to={buildMerchantPath('/staff/orders', merchantSlug)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold"
                      style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
                    >
                      <span>Manage Queue</span>
                    </Link>
                  </div>
                ) : null}
              </div>

              {!canReadOrders ? (
                <div className="p-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  Live queue access requires `orders.read` permission. Use your authorized station shortcuts on the right.
                </div>
              ) : filteredFloorOrders.length === 0 ? (
                <div className="p-8 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  Queue is clear — no active tickets right now.
                </div>
              ) : (
                <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {filteredFloorOrders.slice(0, 6).map((order) => {
                    const totalItems = order.items.reduce((sum, item) => sum + item.quantity, 0);
                    const waitMinutes = Math.max(
                      0,
                      Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60_000)
                    );
                    return (
                      <div
                        key={order.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums text-[0.9375rem] font-bold">
                              #{order.orderNumber}
                            </span>
                            <OrderStatusBadge status={order.status} />
                            <span
                              className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                            >
                              {order.fulfillmentMode === 'delivery' ? 'Delivery' : 'Pickup'}
                            </span>
                          </div>
                          <div className="truncate text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                            {order.pickupName} · {totalItems} item{totalItems === 1 ? '' : 's'}
                            {order.pickupLocationName ? ` · ${order.pickupLocationName}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className="tabular-nums rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
                            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {waitMinutes}m ago
                          </span>
                          <Link
                            to={buildMerchantPath('/staff/orders', merchantSlug)}
                            className="inline-flex min-h-[32px] items-center rounded-full border px-3 text-[0.75rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
                          >
                            Open
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Floor Station Quick Actions */}
            <section className="animate-section-reveal surface-card space-y-4 rounded-3xl p-5 lg:col-span-5">
              <div>
                <h2 className="text-[1rem] font-bold tracking-tight">Station Shortcuts</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Jump straight into your role-authorized floor tools.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
                {floorQuickLinks.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="flex items-center justify-between gap-3 rounded-full border px-4 py-2.5 transition-all hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                          style={{
                            backgroundColor: 'var(--accent-tint)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[0.875rem] font-semibold">{item.title}</div>
                          <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <ArrowRight
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                    </Link>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function PeriodSummaryStrip({
  buckets,
  metric
}: {
  buckets: ReportingOverviewDayBucketDto[];
  metric: 'revenue' | 'orders';
}) {
  const values = buckets.map((b) =>
    metric === 'revenue' ? (b.netSalesUsdCents ?? 0) : b.verifiedOrdersCount
  );
  const total = values.reduce((sum, v) => sum + v, 0);
  const avg = Math.round(total / Math.max(1, buckets.length));

  let peakIdx = 0;
  for (let i = 1; i < values.length; i++) {
    if ((values[i] ?? 0) > (values[peakIdx] ?? 0)) {
      peakIdx = i;
    }
  }
  const peakVal = values[peakIdx] ?? 0;
  const peakBucket = buckets[peakIdx];
  const formatMetric = (v: number) =>
    metric === 'revenue' ? formatUsdCents(v) : `${v} ${v === 1 ? 'order' : 'orders'}`;

  return (
    <div
      className="grid grid-cols-3 gap-2 rounded-2xl border px-3.5 py-2.5"
      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
    >
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Period Total
        </div>
        <div className="tabular-nums text-[0.9375rem] font-bold">{formatMetric(total)}</div>
      </div>
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Daily Avg
        </div>
        <div className="tabular-nums text-[0.9375rem] font-bold">{formatMetric(avg)}</div>
      </div>
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Peak ICT Day
        </div>
        <div className="tabular-nums truncate text-[0.9375rem] font-bold">
          {peakVal > 0 && peakBucket
            ? `${peakBucket.localDate.slice(5)} (${metric === 'revenue' ? formatUsdCents(peakVal) : peakVal})`
            : '—'}
        </div>
      </div>
    </div>
  );
}

function PeriodBarChart({
  buckets,
  metric,
  hoveredIdx,
  onHover
}: {
  buckets: ReportingOverviewDayBucketDto[];
  metric: 'revenue' | 'orders';
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const values = buckets.map((b) =>
    metric === 'revenue' ? Math.max(0, b.netSalesUsdCents ?? 0) : b.verifiedOrdersCount
  );
  const rawMax = Math.max(0, ...values);
  const maxTick =
    metric === 'orders'
      ? Math.max(4, Math.ceil(rawMax / 4) * 4)
      : Math.max(2000, Math.ceil(rawMax / 100 / 4 / 5) * 5 * 4 * 100);
  const cols = Math.max(1, buckets.length);

  return (
    <div className="pt-1" role="img" aria-label={`ICT ${metric} trend bar chart`}>
      <div
        className="grid h-[210px] gap-1.5"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {buckets.map((bucket, idx) => {
          const val = values[idx] ?? 0;
          const pct = maxTick > 0 && val > 0 ? Math.max(6, Math.round((val / maxTick) * 100)) : 0;
          const isHovered = hoveredIdx === idx;
          const displayVal =
            metric === 'revenue' ? (val > 0 ? formatUsdCents(val) : '$0') : String(val);

          return (
            <button
              key={bucket.localDate}
              type="button"
              onMouseEnter={() => onHover(idx)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(idx)}
              onBlur={() => onHover(null)}
              onClick={() => onHover(isHovered ? null : idx)}
              className="flex h-full cursor-pointer flex-col justify-end rounded-xl px-0.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
              aria-label={`${bucket.localDate}: ${displayVal}`}
            >
              <div className="flex w-full flex-1 flex-col items-center justify-end pt-4">
                <span
                  className="tabular-nums mb-1 truncate text-[0.65rem] font-semibold"
                  style={{ color: val > 0 ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                >
                  {buckets.length <= 10 || isHovered ? displayVal : ''}
                </span>
                <div className="flex w-full flex-1 items-end justify-center">
                  <div
                    className="w-full max-w-[38px] transition-all duration-300"
                    style={{
                      height: pct > 0 ? `${pct}%` : '4px',
                      borderRadius: pct > 0 ? '8px 8px 3px 3px' : '9999px',
                      backgroundColor:
                        val === 0
                          ? 'var(--border-subtle)'
                          : metric === 'revenue'
                            ? 'var(--accent-primary)'
                            : 'var(--price-accent)'
                    }}
                  />
                </div>
              </div>
              <span
                className="mt-1.5 text-[0.6875rem] font-medium"
                style={{ color: isHovered ? 'var(--text-primary)' : 'var(--text-secondary)' }}
              >
                {bucket.localDate.slice(5)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function StatusDonutChart({
  completed,
  active,
  canceled
}: {
  completed: number;
  active: number;
  canceled: number;
}) {
  const total = completed + active + canceled;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const segments = [
    { label: 'Completed', count: completed, color: 'var(--accent-primary)' },
    { label: 'Active', count: active, color: 'var(--price-accent)' },
    { label: 'Canceled', count: canceled, color: 'var(--signal-danger)' }
  ];
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col">
      <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
        <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90" role="img" aria-label="Order status donut chart">
          <circle cx="66" cy="66" r={radius} fill="none" stroke="var(--bg-subtle)" strokeWidth="16" />
          {total > 0
            ? segments.map((seg) => {
                if (seg.count === 0) return null;
                const dash = (seg.count / total) * circumference;
                const currentOffset = offset;
                offset += dash;
                return (
                  <circle
                    key={seg.label}
                    cx="66"
                    cy="66"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="16"
                    strokeDasharray={`${dash} ${circumference - dash}`}
                    strokeDashoffset={-currentOffset}
                  />
                );
              })
            : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="tabular-nums text-[1.375rem] font-extrabold leading-none">{total}</span>
          <span className="mt-0.5 text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Orders
          </span>
        </div>
      </div>

      <div className="w-full space-y-2">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
          return (
            <div key={seg.label} className="flex items-center justify-between text-[0.8125rem]">
              <span className="inline-flex items-center gap-2 font-medium">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: seg.color }} aria-hidden="true" />
                {seg.label}
              </span>
              <span className="tabular-nums font-semibold">
                {seg.count} <span style={{ color: 'var(--text-secondary)' }}>({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function KpiCard({
  index = 0,
  label,
  value,
  secondaryValue,
  sublabel,
  delta,
  icon: Icon,
  accent
}: {
  index?: number;
  label: string;
  value: string;
  secondaryValue?: string | null;
  sublabel: string;
  delta?: { text: string; direction: 'up' | 'down' | 'flat' } | null;
  icon: typeof DollarSign;
  accent?: string;
}) {
  const DeltaIcon =
    delta?.direction === 'up'
      ? ArrowUpRight
      : delta?.direction === 'down'
        ? ArrowDownRight
        : Minus;

  return (
    <div
      className="animate-card-reveal surface-card rounded-3xl p-5 transition-transform duration-200 hover:-translate-y-0.5"
      style={{ animationDelay: `${index * 45}ms` }}
    >
      <div className="flex items-center justify-between">
        <span className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span
          className="flex h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: 'var(--accent-tint)', color: accent ?? 'var(--accent-primary)' }}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <div
        className="tabular-nums mt-3 text-[1.625rem] font-extrabold tracking-tight"
        style={{ color: accent ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
      {secondaryValue ? (
        <div className="tabular-nums text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {secondaryValue}
        </div>
      ) : null}
      <div className="mt-1.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        {sublabel}
      </div>
      {delta ? (
        <div
          className="tabular-nums mt-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
          style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
        >
          <DeltaIcon className="h-3 w-3" aria-hidden="true" />
          <span>{delta.text}</span>
        </div>
      ) : null}
    </div>
  );
}
