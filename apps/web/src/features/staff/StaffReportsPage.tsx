import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Boxes,
  Compass,
  DollarSign,
  Download,
  Eye,
  Lock,
  Truck
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatKhrRiel,
  formatUsdCents,
  type BranchOperationsReportDto,
  type DeliveryReportDto,
  type DemandForecastReportDto,
  type InventoryMarginReportDto,
  type ReportingCsvType,
  type ReportingDrilldownKind,
  type ReportingTabKey,
  type SalesAndPaymentsReportDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { CustomDatePicker } from '../../design-system/DateTimeField.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../design-system/InfiniteScrollList.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { InlineListSkeleton, StaffReportsSkeleton } from '../../design-system/PageSkeletons.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';
import {
  canStaffExportReportTab,
  canStaffViewReportTab,
  filterAccessibleBranches,
  formatDeltaLabel,
  formatDualAmount,
  getPresetRange,
  type CurrencyDisplayMode,
  type ReportingPreset
} from './reportingUiHelpers.js';

const DRILLDOWN_PAGE_SIZE = 25;

export function StaffReportsPage() {
  const { staff } = useStaffAuth();
  const { t, locale } = useI18n();

  const availableTabs = useMemo(() => {
    const tabs: Array<{ key: ReportingTabKey; label: string; icon: typeof DollarSign }> = [];
    if (canStaffViewReportTab(staff, 'sales')) {
      tabs.push({ key: 'sales', label: t('reports.tab.sales'), icon: DollarSign });
    }
    if (canStaffViewReportTab(staff, 'operations')) {
      tabs.push({ key: 'operations', label: t('reports.tab.operations'), icon: Activity });
    }
    if (canStaffViewReportTab(staff, 'inventory_margin')) {
      tabs.push({
        key: 'inventory_margin',
        label: t('reports.tab.inventory_margin'),
        icon: Boxes
      });
    }
    if (canStaffViewReportTab(staff, 'forecast')) {
      tabs.push({ key: 'forecast', label: t('reports.tab.forecast'), icon: Compass });
    }
    if (canStaffViewReportTab(staff, 'delivery')) {
      tabs.push({ key: 'delivery', label: t('reports.tab.delivery'), icon: Truck });
    }
    return tabs;
  }, [staff, t]);

  const [activeTab, setActiveTab] = useState<ReportingTabKey>(
    () => availableTabs[0]?.key ?? 'sales'
  );
  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((tb) => tb.key === activeTab)) {
      setActiveTab(availableTabs[0]!.key);
    }
  }, [availableTabs, activeTab]);

  const [preset, setPreset] = useState<ReportingPreset>('7d');
  const initialRange = useMemo(() => getPresetRange('7d'), []);
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [currencyMode, setCurrencyMode] = useState<CurrencyDisplayMode>('both');
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const blobCleanupsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const cleanups = blobCleanupsRef.current;
    return () => {
      for (const [url, timer] of cleanups) {
        window.clearTimeout(timer);
        URL.revokeObjectURL(url);
      }
      cleanups.clear();
    };
  }, []);

  const [definitionsOpen, setDefinitionsOpen] = useState(false);
  const [drilldownKind, setDrilldownKind] = useState<ReportingDrilldownKind | null>(null);
  const [drilldownPage, setDrilldownPage] = useState(0);

  const openDrilldown = (kind: ReportingDrilldownKind) => {
    setDrilldownPage(0);
    setDrilldownKind(kind);
  };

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

  const applyPreset = (next: Exclude<ReportingPreset, 'custom'>) => {
    setPreset(next);
    const r = getPresetRange(next);
    setFromDate(r.fromDate);
    setToDate(r.toDate);
    setDrilldownPage(0);
  };

  useEffect(() => {
    setDrilldownPage(0);
  }, [drilldownKind, fromDate, toDate, effectiveBranchId]);

  const salesQuery = useQuery({
    queryKey: ['staff-reports', 'sales', fromDate, toDate, effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (await api.staffReports.sales({ fromDate, toDate, branchId: effectiveBranchId })).report,
    enabled: activeTab === 'sales' && canStaffViewReportTab(staff, 'sales')
  });

  const opsQuery = useQuery({
    queryKey: ['staff-reports', 'operations', fromDate, toDate, effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (await api.staffReports.operations({ fromDate, toDate, branchId: effectiveBranchId })).report,
    enabled: activeTab === 'operations' && canStaffViewReportTab(staff, 'operations')
  });

  const invQuery = useQuery({
    queryKey: ['staff-reports', 'inventory-margin', fromDate, toDate, effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (await api.staffReports.inventoryMargin({ fromDate, toDate, branchId: effectiveBranchId }))
        .report,
    enabled: activeTab === 'inventory_margin' && canStaffViewReportTab(staff, 'inventory_margin')
  });

  const forecastQuery = useQuery({
    queryKey: ['staff-reports', 'forecast', effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (await api.staffReports.forecast({ branchId: effectiveBranchId, horizonDays: 7, lookbackDays: 28 }))
        .forecast,
    enabled: activeTab === 'forecast' && canStaffViewReportTab(staff, 'forecast')
  });

  const deliveryReportQuery = useQuery({
    queryKey: ['staff-reports', 'delivery', fromDate, toDate, effectiveBranchId ?? 'all'],
    queryFn: async () =>
      (await api.staffReports.delivery({ fromDate, toDate, branchId: effectiveBranchId })).report,
    enabled: activeTab === 'delivery' && canStaffViewReportTab(staff, 'delivery')
  });

  const definitionsQuery = useQuery({
    queryKey: ['staff-reports', 'definitions'],
    queryFn: () => api.staffReports.definitions(),
    enabled: definitionsOpen && availableTabs.length > 0,
    staleTime: 5 * 60_000
  });

  const drilldownOffset = drilldownPage * DRILLDOWN_PAGE_SIZE;
  const drilldownQuery = useQuery({
    queryKey: [
      'staff-reports',
      'drilldown',
      drilldownKind,
      fromDate,
      toDate,
      effectiveBranchId ?? 'all',
      DRILLDOWN_PAGE_SIZE,
      drilldownOffset
    ],
    queryFn: async () =>
      (
        await api.staffReports.drilldown({
          kind: drilldownKind!,
          fromDate,
          toDate,
          branchId: effectiveBranchId,
          limit: DRILLDOWN_PAGE_SIZE,
          offset: drilldownOffset
        })
      ).drilldown,
    enabled: Boolean(drilldownKind)
  });

  const canExport = availableTabs.length > 0 && canStaffExportReportTab(staff, activeTab);

  if (availableTabs.length === 0) {
    return (
      <div className="w-full space-y-6">
        <ErrorBanner
          title="Reporting access restricted"
          message="Your role lacks reporting permissions (reports.revenue.read, orders.read, catalog.read, or operational permissions)."
        />
      </div>
    );
  }

  const handleExportCsv = async () => {
    setExportError(null);
    setIsExporting(true);
    try {
      const reportType: ReportingCsvType = activeTab;
      const { blobUrl, filename } = await api.staffReports.downloadCsv({
        reportType,
        fromDate,
        toDate,
        branchId: effectiveBranchId
      });
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      const timer = window.setTimeout(() => {
        blobCleanupsRef.current.delete(blobUrl);
        URL.revokeObjectURL(blobUrl);
      }, 5000);
      blobCleanupsRef.current.set(blobUrl, timer);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export CSV.');
    } finally {
      setIsExporting(false);
    }
  };

  const activeError =
    (activeTab === 'sales' && salesQuery.error) ||
    (activeTab === 'operations' && opsQuery.error) ||
    (activeTab === 'inventory_margin' && invQuery.error) ||
    (activeTab === 'forecast' && forecastQuery.error) ||
    (activeTab === 'delivery' && deliveryReportQuery.error) ||
    null;

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
              {t('reports.title')}
            </h1>
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold"
              style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
            >
              {t('reports.timezone_badge')}
            </span>
          </div>
          <p className="mt-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setDefinitionsOpen(true)}>
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            <span>{t('reports.metric_definitions')}</span>
          </Button>
          {canExport ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleExportCsv()}
              disabled={isExporting}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{isExporting ? 'Exporting…' : t('reports.export_csv')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Persistent Filter Bar */}
      <section
        className="surface-card flex flex-wrap items-end gap-3 rounded-2xl border p-4"
        style={{ borderColor: 'var(--border-subtle)' }}
        aria-label="Report filters"
      >
        <div className="flex flex-wrap items-center gap-1.5">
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
              onClick={() => applyPreset(opt.id)}
              className="min-h-[36px] cursor-pointer rounded-full border px-3.5 text-[0.8125rem] font-semibold transition-colors"
              style={{
                backgroundColor: preset === opt.id ? 'var(--accent-primary)' : 'var(--bg-surface)',
                borderColor: preset === opt.id ? 'var(--accent-primary)' : 'var(--border-subtle)',
                color: preset === opt.id ? 'var(--on-accent)' : 'var(--text-primary)'
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="reports-from-date"
            className="text-[0.6875rem] font-semibold"
            style={{ color: 'var(--text-secondary)' }}
          >
            {t('reports.filter.from_date')}
          </label>
          <CustomDatePicker
            id="reports-from-date"
            aria-label={t('reports.filter.from_date')}
            value={fromDate}
            onChange={(val) => {
              setPreset('custom');
              setFromDate(val);
            }}
            clearable={false}
            className="min-w-[165px]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="reports-to-date"
            className="text-[0.6875rem] font-semibold"
            style={{ color: 'var(--text-secondary)' }}
          >
            {t('reports.filter.to_date')}
          </label>
          <CustomDatePicker
            id="reports-to-date"
            aria-label={t('reports.filter.to_date')}
            value={toDate}
            onChange={(val) => {
              setPreset('custom');
              setToDate(val);
            }}
            clearable={false}
            className="min-w-[165px]"
          />
        </div>

        <div className="flex min-w-[200px] flex-1 flex-col gap-1">
          <label
            htmlFor="reports-branch-select"
            className="text-[0.6875rem] font-semibold"
            style={{ color: 'var(--text-secondary)' }}
          >
            {t('reports.filter.branch')}
          </label>
          <AnimatedSelect
            id="reports-branch-select"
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

        <div className="flex flex-col gap-1">
          <span className="text-[0.6875rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.filter.currency')}
          </span>
          <div
            className="inline-flex rounded-full border p-1"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
            role="group"
            aria-label={t('reports.filter.currency')}
          >
            {(
              [
                { id: 'both', label: 'USD + KHR' },
                { id: 'usd', label: 'USD' },
                { id: 'khr', label: 'KHR' }
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={currencyMode === c.id}
                onClick={() => setCurrencyMode(c.id)}
                className="min-h-[30px] cursor-pointer rounded-full px-3 text-[0.75rem] font-semibold transition-colors"
                style={{
                  backgroundColor: currencyMode === c.id ? 'var(--bg-surface)' : 'transparent',
                  color: currencyMode === c.id ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Accessible Tabs */}
      <div
        role="tablist"
        aria-label="Report domains"
        className="flex flex-wrap gap-2 border-b pb-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {availableTabs.map((tab) => {
          const Icon = tab.icon;
          const isSelected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              role="tab"
              type="button"
              aria-selected={isSelected}
              onClick={() => setActiveTab(tab.key)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-[0.875rem] font-semibold transition-all"
              style={{
                backgroundColor: isSelected ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                color: isSelected ? 'var(--on-accent)' : 'var(--text-primary)'
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {exportError ? <ErrorBanner title="CSV export failed" message={exportError} /> : null}
      {activeError ? (
        <ErrorBanner
          title="Unable to load report"
          message={activeError instanceof Error ? activeError.message : 'Please try again.'}
        />
      ) : null}

      {/* Tab Panels */}
      {activeTab === 'sales' ? (
        salesQuery.isLoading ? (
          <StaffReportsSkeleton showHeader={false} />
        ) : salesQuery.data ? (
          <SalesReportView
            report={salesQuery.data}
            currencyMode={currencyMode}
            locale={locale}
            onInspect={openDrilldown}
            t={t}
          />
        ) : null
      ) : null}

      {activeTab === 'operations' ? (
        opsQuery.isLoading ? (
          <StaffReportsSkeleton showHeader={false} />
        ) : opsQuery.data ? (
          <OperationsReportView
            report={opsQuery.data}
            currencyMode={currencyMode}
            onInspect={openDrilldown}
            t={t}
          />
        ) : null
      ) : null}

      {activeTab === 'inventory_margin' ? (
        invQuery.isLoading ? (
          <StaffReportsSkeleton showHeader={false} />
        ) : invQuery.data ? (
          <InventoryMarginView
            report={invQuery.data}
            currencyMode={currencyMode}
            locale={locale}
            onInspect={openDrilldown}
            t={t}
          />
        ) : null
      ) : null}

      {activeTab === 'forecast' ? (
        forecastQuery.isLoading ? (
          <StaffReportsSkeleton showHeader={false} />
        ) : forecastQuery.data ? (
          <DemandForecastView forecast={forecastQuery.data} locale={locale} t={t} />
        ) : null
      ) : null}

      {activeTab === 'delivery' ? (
        deliveryReportQuery.isLoading ? (
          <StaffReportsSkeleton showHeader={false} />
        ) : deliveryReportQuery.data ? (
          <DeliveryReportView
            report={deliveryReportQuery.data}
            currencyMode={currencyMode}
            onInspect={openDrilldown}
          />
        ) : null
      ) : null}

      {/* Metric Definitions Modal */}
      <ModalDialog
        open={definitionsOpen}
        onOpenChange={setDefinitionsOpen}
        title={t('reports.metric_definitions')}
        description="Canonical source tables, Asia/Phnom_Penh date basis, formulas, and exclusions."
        maxWidthClass="max-w-3xl"
      >
        <div className="max-h-[65dvh] space-y-3 overflow-y-auto pr-1">
          {definitionsQuery.isLoading ? (
            <InlineListSkeleton rows={4} rowHeightClass="h-24" label="Loading definitions" />
          ) : (
            (definitionsQuery.data?.definitions ?? []).map((def) => (
              <div
                key={def.key}
                className="rounded-2xl border p-3.5 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    {locale === 'kh' ? def.labelKh : def.labelEn}
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {def.domain} · {def.unitOrCurrency}
                  </span>
                </div>
                <div className="mt-1.5 space-y-1" style={{ color: 'var(--text-secondary)' }}>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Sources:</strong>{' '}
                    <code>{def.sourceTables.join(', ')}</code>
                  </div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Date basis:</strong>{' '}
                    {def.dateBasis}
                  </div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Formula:</strong>{' '}
                    {def.formula}
                  </div>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>Exclusions:</strong>{' '}
                    {def.exclusions}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </ModalDialog>

      {/* Traceable Source Drilldown Modal */}
      <ModalDialog
        open={Boolean(drilldownKind)}
        onOpenChange={(open) => {
          if (!open) {
            setDrilldownKind(null);
            setDrilldownPage(0);
          }
        }}
        title={`${t('reports.inspect_records')}${drilldownKind ? `: ${drilldownKind.replace(/_/g, ' ')}` : ''}`}
        description="Traceable underlying records matching the active branch and ICT period filters (PII redacted)."
        maxWidthClass="max-w-4xl"
      >
        {drilldownQuery.isLoading ? (
          <InlineListSkeleton rows={4} rowHeightClass="h-14" label="Loading source records" />
        ) : drilldownQuery.isError ? (
          <ErrorBanner
            title="Unable to load drilldown"
            message={
              drilldownQuery.error instanceof Error ? drilldownQuery.error.message : 'Retry.'
            }
          />
        ) : drilldownQuery.data ? (
          <div className="space-y-3">
            <div
              className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>
                {(() => {
                  const total = drilldownQuery.data.totalCount;
                  const startNum = total === 0 ? 0 : drilldownQuery.data.offset + 1;
                  const endNum = drilldownQuery.data.offset + drilldownQuery.data.rows.length;
                  return `Showing ${startNum}–${endNum} of ${total} records · ${drilldownQuery.data.period.branchName}`;
                })()}
              </span>
              <span className="inline-flex items-center gap-1 font-semibold">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Customer/staff PII redacted
              </span>
            </div>
            {drilldownQuery.data.rows.length === 0 ? (
              <EmptyState
                title="No matching records"
                message="Adjust your date range or selected branch filter to inspect report rows."
              />
            ) : (
              <div className="max-h-[55dvh] overflow-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                <table className="w-full border-collapse text-left text-[0.8125rem]">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-subtle)' }}>
                      {drilldownQuery.data.columns.map((col) => (
                        <th key={col.key} className="whitespace-nowrap px-3 py-2 font-semibold">
                          {locale === 'kh' ? col.labelKh : col.labelEn}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {drilldownQuery.data.rows.map((row, idx) => (
                      <tr key={String(row.orderId ?? row.refundId ?? row.recordId ?? row.sessionId ?? row.runId ?? row.ticketId ?? row.wasteId ?? row.layerId ?? row.entryId ?? row.redemptionId ?? row.movementId ?? idx)}>
                        {drilldownQuery.data!.columns.map((col) => (
                          <td key={col.key} className="tabular-nums whitespace-nowrap px-3 py-2">
                            {String(row[col.key] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(() => {
              const total = drilldownQuery.data.totalCount;
              const pageSize = Math.max(1, drilldownQuery.data.limit);
              const totalPages = Math.max(1, Math.ceil(total / pageSize));
              const hasPrev = drilldownPage > 0;
              const hasNext = drilldownQuery.data.offset + drilldownQuery.data.rows.length < total;
              return (
                <nav
                  aria-label="Drilldown pagination"
                  className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {t('reports.pagination.page_of')
                      .replace('{page}', String(drilldownPage + 1))
                      .replace('{totalPages}', String(totalPages))}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!hasPrev || drilldownQuery.isFetching}
                      onClick={() => setDrilldownPage((p) => Math.max(0, p - 1))}
                    >
                      {t('reports.pagination.previous')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!hasNext || drilldownQuery.isFetching}
                      onClick={() => setDrilldownPage((p) => p + 1)}
                    >
                      {t('reports.pagination.next')}
                    </Button>
                  </div>
                </nav>
              );
            })()}
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}

function DualValue({
  amount,
  mode,
  unavailableText = '—'
}: {
  amount: { usdCents: number; khrRiel: number } | null | undefined;
  mode: CurrencyDisplayMode;
  unavailableText?: string;
}) {
  const { primary, secondary } = formatDualAmount(amount, mode, unavailableText);
  return (
    <div>
      <div className="tabular-nums font-bold">{primary}</div>
      {secondary ? (
        <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
          {secondary}
        </div>
      ) : null}
    </div>
  );
}

function SalesReportView({
  report,
  currencyMode,
  locale,
  onInspect,
  t
}: {
  report: SalesAndPaymentsReportDto;
  currencyMode: CurrencyDisplayMode;
  locale: string;
  onInspect: (kind: ReportingDrilldownKind) => void;
  t: (k: string) => string;
}) {
  const s = report.summary;
  const netDelta = formatDeltaLabel(report.previousPeriodComparison.totalNetSalesUsdCents, 'usd');
  const ordersDelta = formatDeltaLabel(report.previousPeriodComparison.verifiedOrderCount, 'count');

  return (
    <div className="space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.verified_sales')}
          </div>
          <div className="mt-2 text-[1.5rem]" style={{ color: 'var(--accent-primary)' }}>
            <DualValue amount={s.totalVerifiedSales} mode={currencyMode} />
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Drinks {formatUsdCents(s.verifiedDrinkSales.usdCents)} · Passes{' '}
            {formatUsdCents(s.verifiedPrepaidPassSales.usdCents)}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.refunds')}
          </div>
          <div className="mt-2 text-[1.5rem]" style={{ color: 'var(--signal-danger)' }}>
            <DualValue amount={s.totalRefunds} mode={currencyMode} />
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Drinks {formatUsdCents(s.drinkRefunds.usdCents)} · Passes{' '}
            {formatUsdCents(s.prepaidPassRefunds.usdCents)}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.net_sales')}
          </div>
          <div className="mt-2 text-[1.5rem]">
            <DualValue amount={s.totalNetSales} mode={currencyMode} />
          </div>
          {netDelta ? (
            <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {netDelta.text}
            </div>
          ) : null}
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {t('reports.order_count')} · {t('reports.aov')}
          </div>
          <div className="tabular-nums mt-2 text-[1.5rem] font-extrabold">
            {s.verifiedOrderCount}
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            AOV: {formatDualAmount(s.averageOrderValue, currencyMode).primary}
            {ordersDelta ? ` · ${ordersDelta.text}` : ''}
          </div>
        </div>
      </div>

      {/* Explicit Tax, Discount, Service Charge, Tips & Reconciliation Separation */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="surface-card space-y-3 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[1rem] font-bold">Taxes, Discounts, Service Charges & Tips</h2>
            <Button variant="secondary" size="sm" onClick={() => onInspect('verified_orders')}>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('reports.inspect_records')}</span>
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[0.8125rem] sm:grid-cols-3">
            {[
              { label: 'Order Subtotal', val: s.subtotal },
              { label: 'Promo / Manual Discounts', val: s.discount },
              { label: 'Loyalty Discounts', val: s.loyaltyDiscount },
              { label: 'Pass Covered Value', val: s.passCovered },
              { label: 'Service Charge', val: s.serviceCharge },
              { label: 'Exclusive Tax', val: s.exclusiveTax },
              { label: 'Inclusive Tax', val: s.inclusiveTax },
              { label: 'Verified Tips', val: s.tips }
            ].map((row) => (
              <div
                key={row.label}
                className="rounded-2xl border p-3"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {row.label}
                </div>
                <div className="mt-1">
                  <DualValue amount={row.val} mode={currencyMode} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="surface-card space-y-3 rounded-3xl p-5">
          <h2 className="text-[1rem] font-bold">Excluded & Pending Reconciliation</h2>
          <div className="space-y-2.5 text-[0.8125rem]">
            <div
              className="flex items-center justify-between gap-2 rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div>
                <div className="font-semibold">{t('reports.pending_verification')} (Orders & Passes)</div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  {s.pendingVerificationOrderCount} order(s) · {s.pendingVerificationPassCount} pass(es) — requires staff verification
                </div>
              </div>
              <div className="flex items-center gap-2">
                <DualValue
                  amount={{
                    usdCents: s.pendingVerificationOrderAmount.usdCents + s.pendingVerificationPassAmount.usdCents,
                    khrRiel: s.pendingVerificationOrderAmount.khrRiel + s.pendingVerificationPassAmount.khrRiel
                  }}
                  mode={currencyMode}
                />
                <Button variant="secondary" size="sm" onClick={() => onInspect('pending_verification')}>
                  Inspect
                </Button>
              </div>
            </div>

            <div
              className="flex items-center justify-between gap-2 rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div>
                <div className="font-semibold">{t('reports.sandbox_excluded')}</div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  {s.sandboxOrderCount} simulated test order(s) — never counted in sales
                </div>
              </div>
              <div className="flex items-center gap-2">
                <DualValue amount={s.sandboxOrderAmount} mode={currencyMode} />
                <Button variant="secondary" size="sm" onClick={() => onInspect('sandbox_orders')}>
                  Inspect
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              <span>Duplicate settlement flags: {s.duplicateSettlementClaimsPreventedOrFlagged}</span>
              <span>Ambiguous legacy passes: {s.ambiguousLegacyPassSettlementsCount}</span>
              <Button variant="secondary" size="sm" onClick={() => onInspect('refunds')}>
                Inspect Refunds
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* Payment Method Breakdown */}
      <section className="surface-card space-y-3 rounded-3xl p-5">
        <h2 className="text-[1rem] font-bold">Payment Method Breakdown (Canonical Single-Counted)</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                <th className="py-2 pr-4 font-semibold">Method</th>
                <th className="py-2 pr-4 font-semibold">Count</th>
                <th className="py-2 pr-4 font-semibold">Gross Verified</th>
                <th className="py-2 pr-4 font-semibold">Refunded</th>
                <th className="py-2 font-semibold">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {report.paymentMethodBreakdown.map((row) => (
                <tr key={row.method}>
                  <td className="py-2.5 pr-4 font-semibold">
                    {locale === 'kh' ? row.labelKh : row.labelEn}
                  </td>
                  <td className="tabular-nums py-2.5 pr-4">{row.orderOrPurchaseCount}</td>
                  <td className="py-2.5 pr-4">
                    <DualValue amount={row.grossAmount} mode={currencyMode} />
                  </td>
                  <td className="py-2.5 pr-4">
                    <DualValue amount={row.refundedAmount} mode={currencyMode} />
                  </td>
                  <td className="py-2.5">
                    <DualValue amount={row.netAmount} mode={currencyMode} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Product & Modifier Performance */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="surface-card space-y-3 rounded-3xl p-5">
          <h2 className="text-[1rem] font-bold">Product Performance (Verified Orders)</h2>
          {report.productPerformance.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No verified product sales in this window.
            </p>
          ) : (
            <div className="max-h-72 overflow-auto">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                    <th className="py-2 pr-3 font-semibold">Product</th>
                    <th className="py-2 pr-3 font-semibold">Qty</th>
                    <th className="py-2 font-semibold">Net Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {report.productPerformance.slice(0, 15).map((p, idx) => (
                    <tr key={`${p.productName}-${idx}`}>
                      <td className="py-2 pr-3 font-medium">{p.productName}</td>
                      <td className="tabular-nums py-2 pr-3">{p.quantitySold}</td>
                      <td className="py-2">
                        <DualValue amount={p.netItemRevenue} mode={currencyMode} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="surface-card space-y-3 rounded-3xl p-5">
          <h2 className="text-[1rem] font-bold">Modifier Performance</h2>
          {report.modifierPerformance.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No modifier selections on verified orders in this window.
            </p>
          ) : (
            <div className="max-h-72 overflow-auto">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                    <th className="py-2 pr-3 font-semibold">Modifier</th>
                    <th className="py-2 pr-3 font-semibold">Qty</th>
                    <th className="py-2 font-semibold">Delta Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {report.modifierPerformance.slice(0, 15).map((m, idx) => (
                    <tr key={`${m.groupName}-${m.optionLabel}-${idx}`}>
                      <td className="py-2 pr-3">
                        <span className="font-medium">{m.optionLabel}</span>{' '}
                        <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          ({m.groupName})
                        </span>
                      </td>
                      <td className="tabular-nums py-2 pr-3">{m.totalQuantity}</td>
                      <td className="py-2">
                        <DualValue amount={m.deltaRevenue} mode={currencyMode} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function OperationsReportView({
  report,
  currencyMode,
  onInspect,
  t
}: {
  report: BranchOperationsReportDto;
  currencyMode: CurrencyDisplayMode;
  onInspect: (kind: ReportingDrilldownKind) => void;
  t: (k: string) => string;
}) {
  const maxHourOrders = Math.max(1, ...report.hourlyVolume.map((h) => h.totalOrders));

  return (
    <div className="space-y-6">
      <div
        className="flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-[0.8125rem]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
      >
        <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('reports.privacy_notice')}</span>
      </div>

      {/* Ops Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Avg Prep Time (ICT)
          </div>
          <div className="tabular-nums mt-2 text-[1.5rem] font-extrabold">
            {report.timingMetrics.avgPrepMinutes !== null
              ? `${report.timingMetrics.avgPrepMinutes} min`
              : '—'}
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Median: {report.timingMetrics.medianPrepMinutes ?? '—'}m · P90:{' '}
            {report.timingMetrics.p90PrepMinutes ?? '—'}m (n={report.timingMetrics.prepSampleCount})
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Cancellations & No-Shows
          </div>
          <div className="tabular-nums mt-2 text-[1.5rem] font-extrabold">
            {report.exceptionsAndCancellations.canceledCount} /{' '}
            {report.exceptionsAndCancellations.noShowCount}
          </div>
          <div className="mt-1 flex items-center justify-between text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            <span>
              Cancel {report.exceptionsAndCancellations.cancellationRatePct}% · No-show{' '}
              {report.exceptionsAndCancellations.noShowRatePct}%
            </span>
            <button
              type="button"
              onClick={() => onInspect('cancellations_noshows')}
              className="cursor-pointer font-semibold underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              Inspect
            </button>
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Register Discrepancies
          </div>
          <div className="mt-2 text-[1.5rem]">
            <DualValue
              amount={report.registerDiscrepancies.totalAbsDiscrepancy}
              mode={currencyMode}
              unavailableText={report.canViewFinancials ? '—' : 'Restricted'}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            <span>
              {report.registerDiscrepancies.sessionsWithDiscrepancyCount}/
              {report.registerDiscrepancies.sessionsClosedCount} closed sessions
            </span>
            {report.canViewFinancials ? (
              <button
                type="button"
                onClick={() => onInspect('register_discrepancies')}
                className="cursor-pointer font-semibold underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                Inspect
              </button>
            ) : (
              <span>Requires reports.revenue.read</span>
            )}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Checklists & Equipment
          </div>
          <div className="tabular-nums mt-2 text-[1.5rem] font-extrabold">
            {report.checklistCompliance.completionRatePct !== null
              ? `${report.checklistCompliance.completionRatePct}%`
              : '—'}
          </div>
          <div className="mt-1 flex items-center justify-between text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            <span>
              {report.checklistCompliance.missedCount} missed ·{' '}
              {report.equipmentDowntime.recordedDowntimeMinutes}m downtime
            </span>
            <button
              type="button"
              onClick={() => onInspect('checklists')}
              className="cursor-pointer font-semibold underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              Checklists
            </button>
          </div>
        </div>
      </div>

      {/* Hourly Order Volume (00-23 ICT) */}
      <section className="surface-card space-y-4 rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[1rem] font-bold">Order Volume by Hour (Asia/Phnom_Penh ICT)</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Channels: Web {report.channelVolume.web} · Telegram {report.channelVolume.telegram} · POS{' '}
              {report.channelVolume.pos}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onInspect('equipment_downtime')}>
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Equipment Tickets ({report.equipmentDowntime.ticketsOpenedCount})</span>
          </Button>
        </div>

        <div className="grid grid-cols-12 gap-1.5 sm:grid-cols-24">
          {report.hourlyVolume.map((h) => {
            const pct = h.totalOrders > 0 ? Math.max(8, Math.round((h.totalOrders / maxHourOrders) * 100)) : 4;
            return (
              <div key={h.hour} className="flex flex-col items-center gap-1" title={`${h.label}: ${h.totalOrders} orders`}>
                <span className="tabular-nums text-[0.65rem]" style={{ color: 'var(--text-secondary)' }}>
                  {h.totalOrders > 0 ? h.totalOrders : ''}
                </span>
                <div className="flex h-24 w-full items-end justify-center">
                  <div
                    className="w-full max-w-[16px] rounded-t"
                    style={{
                      height: `${pct}%`,
                      backgroundColor:
                        h.totalOrders > 0 ? 'var(--accent-primary)' : 'var(--border-subtle)'
                    }}
                  />
                </div>
                <span className="tabular-nums text-[0.625rem]" style={{ color: 'var(--text-secondary)' }}>
                  {String(h.hour).padStart(2, '0')}
                </span>
              </div>
            );
          })}
        </div>
        <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
          {report.equipmentDowntime.telemetryNote}
        </p>
      </section>
    </div>
  );
}

function InventoryMarginView({
  report,
  currencyMode,
  locale,
  onInspect,
  t
}: {
  report: InventoryMarginReportDto;
  currencyMode: CurrencyDisplayMode;
  locale: string;
  onInspect: (kind: ReportingDrilldownKind) => void;
  t: (k: string) => string;
}) {
  const m = report.marginSummary;
  const lp = report.loyaltyAndPasses;

  return (
    <div className="space-y-6">
      {/* Incomplete Cost / Unresolved Opening Cost Banner */}
      {m.status !== 'complete' ? (
        <div
          role="status"
          className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-4"
          style={{
            borderColor: 'var(--signal-warning, #D97706)',
            backgroundColor: 'var(--bg-surface)'
          }}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <div className="text-[0.875rem] font-bold">{t('reports.margin_incomplete_title')}</div>
              <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {locale === 'kh' ? m.warningMessageKh : m.warningMessageEn}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onInspect('unresolved_cost_layers')}>
            Inspect Unresolved Cost Layers ({m.unresolvedOpeningCostLayersCount})
          </Button>
        </div>
      ) : null}

      {/* Margin & Cost Coverage KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {m.marginBasis === 'costed_subset_only'
              ? 'Costed Orders Net Revenue'
              : 'Net Verified Drink Revenue'}
          </div>
          <div className="mt-2 text-[1.5rem]">
            <DualValue
              amount={
                m.marginBasis === 'costed_subset_only'
                  ? m.costedOrdersNetRevenue
                  : m.netVerifiedDrinkRevenue
              }
              mode={currencyMode}
              unavailableText={
                !report.canViewFinancials ? 'Restricted' : t('reports.margin_unavailable')
              }
            />
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {m.marginBasis === 'costed_subset_only'
              ? `${m.costedVerifiedDrinkOrdersCount} of ${m.verifiedDrinkOrdersCount} costed · All period: ${
                  report.canViewFinancials && m.netVerifiedDrinkRevenue
                    ? formatUsdCents(m.netVerifiedDrinkRevenue.usdCents)
                    : '—'
                }`
              : `${m.verifiedDrinkOrdersCount} verified drink orders`}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {m.marginBasis === 'costed_subset_only' ? 'Costed Orders FIFO COGS' : 'Recorded FIFO COGS'}
          </div>
          <div className="mt-2 text-[1.5rem]">
            <DualValue
              amount={
                m.marginBasis === 'costed_subset_only'
                  ? m.costedOrdersFifoCogs
                  : m.recordedFifoCogs
              }
              mode={currencyMode}
              unavailableText={
                !report.canViewFinancials ? 'Restricted' : t('reports.margin_unavailable')
              }
            />
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Policy: {report.valuationPolicyStatus}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            {m.marginBasis === 'costed_subset_only'
              ? t('reports.margin_partial_subset')
              : 'Estimated Gross Margin'}
          </div>
          <div className="mt-2 text-[1.5rem]" style={{ color: 'var(--accent-primary)' }}>
            {!report.canViewFinancials ? (
              <span className="tabular-nums font-bold">Restricted</span>
            ) : m.status === 'unavailable' || !m.grossMargin ? (
              <span className="tabular-nums font-bold">{t('reports.margin_unavailable')}</span>
            ) : (
              <DualValue amount={m.grossMargin} mode={currencyMode} />
            )}
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {!report.canViewFinancials
              ? 'Requires reports.revenue.read'
              : m.status === 'unavailable'
                ? `0 of ${m.verifiedDrinkOrdersCount} verified orders costed · ${m.status}`
                : m.grossMarginPct !== null
                  ? `${m.grossMarginPct}% margin · ${m.status}`
                  : m.status}
          </div>
        </div>

        <div className="surface-card rounded-3xl p-5">
          <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Cost Coverage & Waste
          </div>
          <div className="tabular-nums mt-2 text-[1.5rem] font-extrabold">
            {m.costCoveragePct !== null ? `${m.costCoveragePct}%` : '—'}
          </div>
          <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {m.uncostedVerifiedDrinkOrdersCount} uncosted orders · Waste{' '}
            {report.totalWasteCost
              ? formatUsdCents(report.totalWasteCost.usdCents)
              : report.canViewFinancials
                ? '—'
                : 'Restricted'}
          </div>
        </div>
      </div>

      {/* Loyalty & Drink Pass Usage Summary */}
      <section className="surface-card space-y-3 rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[1rem] font-bold">Loyalty Points & Prepaid Drink Pass Ledger</h2>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => onInspect('loyalty_ledger')}>
              Inspect Loyalty Ledger
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onInspect('pass_redemptions')}>
              Inspect Pass Redemptions
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 text-[0.8125rem] sm:grid-cols-4">
          <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div style={{ color: 'var(--text-secondary)' }}>Points Earned / Redeemed</div>
            <div className="tabular-nums mt-1 font-bold">
              +{lp.pointsEarned} pts / -{lp.pointsRedeemed} pts
            </div>
            <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Reversed: {lp.pointsReversed} pts · Stamps: +{lp.stampsEarned} / -{lp.stampsRedeemed}
            </div>
          </div>

          <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div style={{ color: 'var(--text-secondary)' }}>Loyalty Discount Value</div>
            <div className="mt-1">
              <DualValue amount={lp.loyaltyDiscountGranted} mode={currencyMode} />
            </div>
          </div>

          <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div style={{ color: 'var(--text-secondary)' }}>Drink Pass Usage (drinks)</div>
            <div className="tabular-nums mt-1 font-bold">
              {lp.passDrinksFinalized} finalized · {lp.passDrinksForfeited} forfeited
            </div>
            <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Covered: {lp.passCoveredValue ? formatUsdCents(lp.passCoveredValue.usdCents) : '—'}
            </div>
          </div>

          <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div style={{ color: 'var(--text-secondary)' }}>Verified Pass Sales</div>
            <div className="mt-1">
              <DualValue amount={lp.verifiedPassPurchasesAmount} mode={currencyMode} />
            </div>
            <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {lp.verifiedPassPurchasesCount} pass purchase(s)
            </div>
          </div>
        </div>
      </section>

      {/* Ingredient Usage + Stockouts + Waste */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="surface-card space-y-3 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[1rem] font-bold">Ingredient Usage & FIFO Cost</h2>
            <Button variant="secondary" size="sm" onClick={() => onInspect('inventory_movements')}>
              Inspect Movements
            </Button>
          </div>
          {report.ingredientUsage.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No ingredient consumption recorded in this window.
            </p>
          ) : (
            <div className="max-h-72 overflow-auto">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                    <th className="py-2 pr-2 font-semibold">Item</th>
                    <th className="py-2 pr-2 font-semibold">Consumed</th>
                    <th className="py-2 pr-2 font-semibold">Wasted</th>
                    <th className="py-2 font-semibold">FIFO Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {report.ingredientUsage.map((u) => (
                    <tr key={u.itemCode}>
                      <td className="py-2 pr-2">
                        <div className="font-medium">{u.itemName}</div>
                        {u.hasUnresolvedOpeningCost ? (
                          <span className="text-[0.6875rem] font-semibold text-amber-600">
                            unresolved_opening_cost
                          </span>
                        ) : null}
                      </td>
                      <td className="tabular-nums py-2 pr-2">
                        {u.consumedQuantity} {u.unit}
                      </td>
                      <td className="tabular-nums py-2 pr-2">
                        {u.wastedQuantity} {u.unit}
                      </td>
                      <td className="py-2">
                        <DualValue
                          amount={u.recordedFifoCost}
                          mode={currencyMode}
                          unavailableText={report.canViewFinancials ? '—' : 'Restricted'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="surface-card space-y-3 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[1rem] font-bold">Stockouts, Low Stock & Waste</h2>
            <Button variant="secondary" size="sm" onClick={() => onInspect('waste_records')}>
              Inspect Waste
            </Button>
          </div>
          <div className="space-y-2 text-[0.8125rem]">
            {report.stockAlerts.slice(0, 8).map((a) => (
              <div
                key={`${a.branchId}-${a.itemCode}`}
                className="flex items-center justify-between rounded-xl border px-3 py-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <span className="font-semibold">{a.itemName}</span> ·{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>{a.branchName}</span>
                </div>
                <span className="tabular-nums font-bold">
                  {a.status === 'stockout' ? 'STOCKOUT' : 'LOW'} ({a.availableQuantity} {a.unit})
                </span>
              </div>
            ))}
            {report.stockAlerts.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)' }}>No active stockouts or low-stock items.</p>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function DemandForecastView({
  forecast,
  locale,
  t
}: {
  forecast: DemandForecastReportDto;
  locale: string;
  t: (k: string) => string;
}) {
  return (
    <div className="space-y-6">
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
              style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
            >
              {t('reports.forecast_advisory_badge')}
            </span>
            <span className="text-[0.875rem] font-semibold">
              {forecast.branchName} · Window {forecast.windowStartDate} → {forecast.windowEndDate}
            </span>
          </div>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {locale === 'kh' ? forecast.methodSummaryKh : forecast.methodSummaryEn}
          </p>
          <p className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Sample size: {forecast.sampleDaysCount} active ICT business day(s) ({forecast.totalSampleOrdersCount} non-sandbox orders; minimum required: {forecast.minimumRequiredDays})
          </p>
        </div>
      </div>

      {forecast.status === 'insufficient_history' ? (
        <section
          className="surface-card flex flex-col items-center gap-2 rounded-3xl border p-8 text-center"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <BarChart3 className="h-8 w-8" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
          <h2 className="text-[1.0625rem] font-bold">{t('reports.forecast_insufficient_title')}</h2>
          <p className="max-w-xl text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {locale === 'kh' ? forecast.advisoryNotesKh : forecast.advisoryNotesEn}
          </p>
        </section>
      ) : (
        <section className="surface-card space-y-4 rounded-3xl p-5">
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {locale === 'kh' ? forecast.advisoryNotesKh : forecast.advisoryNotesEn}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[0.8125rem]">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="py-2 pr-4 font-semibold">Target Date (ICT)</th>
                  <th className="py-2 pr-4 font-semibold">Comparable Days</th>
                  <th className="py-2 pr-4 font-semibold">Expected Orders (Range)</th>
                  <th className="py-2 pr-4 font-semibold">Expected Items</th>
                  <th className="py-2 pr-4 font-semibold">Suggested Baristas</th>
                  <th className="py-2 font-semibold">Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {forecast.dailyForecasts.map((day) => (
                  <tr key={day.localDate}>
                    <td className="tabular-nums py-2.5 pr-4 font-semibold">
                      {day.localDate} ({locale === 'kh' ? day.weekdayLabelKh : day.weekdayLabelEn})
                    </td>
                    <td className="tabular-nums py-2.5 pr-4">{day.comparableSampleDays}</td>
                    <td className="tabular-nums py-2.5 pr-4 font-bold">
                      {day.expectedOrders} ({day.minOrders}–{day.maxOrders})
                    </td>
                    <td className="tabular-nums py-2.5 pr-4">{day.expectedItems}</td>
                    <td className="tabular-nums py-2.5 pr-4">{day.suggestedBaristas}</td>
                    <td className="py-2.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {locale === 'kh' ? day.confidenceNoteKh : day.confidenceNoteEn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function DeliveryReportView({
  report,
  currencyMode,
  onInspect
}: {
  report: DeliveryReportDto;
  currencyMode: CurrencyDisplayMode;
  onInspect: (kind: ReportingDrilldownKind) => void;
}) {
  const feeRev = formatDualAmount(report.summary.verifiedDeliveryFeeRevenue, currencyMode, 'Restricted');

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card rounded-2xl p-4 space-y-1">
          <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Delivery vs. Pickup Orders
          </div>
          <div className="tabular-nums text-[1.5rem] font-extrabold">
            {report.summary.deliveryOrdersCount} / {report.summary.pickupOrdersCount}
          </div>
          <div className="text-[0.75rem]" style={{ color: 'var(--accent-primary)' }}>
            {report.summary.deliverySharePct.toFixed(1)}% delivery share · {report.summary.sandboxDeliveryOrdersCount} sandbox excluded
          </div>
        </div>

        <div className="surface-card rounded-2xl p-4 space-y-1">
          <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Verified Delivery Fee Revenue
          </div>
          <div className="tabular-nums text-[1.5rem] font-extrabold">{feeRev.primary}</div>
          {feeRev.secondary ? (
            <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {feeRev.secondary}
            </div>
          ) : null}
        </div>

        <div className="surface-card rounded-2xl p-4 space-y-1">
          <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Avg Dispatch / Transit / Total
          </div>
          <div className="tabular-nums text-[1.25rem] font-extrabold">
            {report.summary.avgDispatchWaitMinutes ?? '—'}m · {report.summary.avgTransitMinutes ?? '—'}m ·{' '}
            {report.summary.avgTotalDeliveryMinutes ?? '—'}m
          </div>
          <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            p90 total: {report.summary.p90TotalDeliveryMinutes ?? '—'} min
          </div>
        </div>

        <div className="surface-card rounded-2xl p-4 space-y-1">
          <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Delivered / Failed / Returned
          </div>
          <div className="tabular-nums text-[1.5rem] font-extrabold">
            {report.summary.deliveredCount} / {report.summary.failedAttemptsCount} /{' '}
            {report.summary.returnedToBranchCount}
          </div>
          <button
            type="button"
            onClick={() => onInspect('delivery_orders')}
            className="text-[0.75rem] font-bold underline cursor-pointer"
            style={{ color: 'var(--accent-primary)' }}
          >
            Drilldown Delivery Orders
          </button>
        </div>
      </div>

      {/* Order Channel x Fulfillment Matrix (Web / Telegram / POS vs Pickup / Delivery) */}
      <section className="surface-card rounded-3xl p-5 space-y-3">
        <h2 className="font-display text-[1.0625rem] font-bold">
          Channel &times; Fulfillment Mode (Web vs. Telegram Mini App Comparable)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                <th className="py-2 pr-4">Channel (`sourcePlatform`)</th>
                <th className="py-2 pr-4">Pickup Orders</th>
                <th className="py-2 pr-4">Delivery Orders</th>
                <th className="py-2">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {report.channelByFulfillment.map((row) => (
                <tr key={row.sourcePlatform}>
                  <td className="py-2 pr-4 font-semibold uppercase">{row.sourcePlatform}</td>
                  <td className="py-2 pr-4 tabular-nums">{row.pickupCount}</td>
                  <td className="py-2 pr-4 tabular-nums">{row.deliveryCount}</td>
                  <td className="py-2 tabular-nums font-bold">{row.pickupCount + row.deliveryCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Driver Workload */}
      <section className="surface-card rounded-3xl p-5 space-y-3">
        <h2 className="font-display text-[1.0625rem] font-bold">Driver Workload</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                <th className="py-2 pr-4">Driver</th>
                <th className="py-2 pr-4">Assigned</th>
                <th className="py-2 pr-4">Delivered</th>
                <th className="py-2 pr-4">Failed Attempts</th>
                <th className="py-2 pr-4">Returned</th>
                <th className="py-2">Avg Transit (min)</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {report.driverWorkload.map((d) => (
                <tr key={d.membershipId}>
                  <td className="py-2 pr-4 font-semibold">{d.driverName}</td>
                  <td className="py-2 pr-4 tabular-nums">{d.assignedCount}</td>
                  <td className="py-2 pr-4 tabular-nums">{d.deliveredCount}</td>
                  <td className="py-2 pr-4 tabular-nums">{d.failedAttemptsCount}</td>
                  <td className="py-2 pr-4 tabular-nums">{d.returnedCount}</td>
                  <td className="py-2 tabular-nums">{d.avgTransitMinutes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Branch Breakdown */}
      <section className="surface-card rounded-3xl p-5 space-y-3">
        <h2 className="font-display text-[1.0625rem] font-bold">Branch Fulfillment Breakdown</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                <th className="py-2 pr-4">Branch</th>
                <th className="py-2 pr-4">Pickup</th>
                <th className="py-2 pr-4">Delivery</th>
                <th className="py-2 pr-4">Delivered</th>
                <th className="py-2 pr-4">Failed</th>
                <th className="py-2">Verified Fees</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {report.branchBreakdown.map((b) => {
                const fees = formatDualAmount(b.verifiedDeliveryFees, currencyMode, 'Restricted');
                return (
                  <tr key={b.branchId}>
                    <td className="py-2 pr-4 font-semibold">{b.branchName}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.pickupCount}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.deliveryCount}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.deliveredCount}</td>
                    <td className="py-2 pr-4 tabular-nums">{b.failedAttemptsCount}</td>
                    <td className="py-2 tabular-nums">{fees.primary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
