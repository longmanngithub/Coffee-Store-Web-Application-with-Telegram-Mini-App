import { useInfiniteQuery } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  Code2,
  Download,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AuditLogEntryDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { UserAvatar } from '../../design-system/MediaPlaceholders.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffAuditLogsSkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { StaffPageHeader } from '../../design-system/StaffLayoutPrimitives.js';
import { InfiniteScrollSentinel } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';

const PAGE_LIMIT = 25;

const ACTOR_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'merchant_staff', label: 'Staff' },
  { value: 'system', label: 'System' },
  { value: 'webhook', label: 'Webhook' },
  { value: 'customer', label: 'Customer' }
];

function getActionTone(action: string): { bg: string; fg: string } {
  const lower = action.toLowerCase();
  if (
    lower.includes('secret') ||
    lower.includes('delete') ||
    lower.includes('reject') ||
    lower.includes('cancel') ||
    lower.includes('revoke')
  ) {
    return { bg: 'var(--signal-danger-bg)', fg: 'var(--signal-danger)' };
  }
  if (
    lower.includes('integration') ||
    lower.includes('role') ||
    lower.includes('auth') ||
    lower.includes('security') ||
    lower.includes('mfa')
  ) {
    return { bg: 'var(--signal-preparing-bg)', fg: 'var(--signal-preparing)' };
  }
  if (
    lower.includes('verify') ||
    lower.includes('approve') ||
    lower.includes('paid') ||
    lower.includes('create')
  ) {
    return { bg: 'var(--signal-ready-bg)', fg: 'var(--signal-ready)' };
  }
  return { bg: 'var(--accent-tint)', fg: 'var(--accent-primary)' };
}

function formatActorTypeLabel(actorType: string): string {
  switch (actorType) {
    case 'merchant_staff':
      return 'Staff';
    case 'platform_operator':
      return 'Platform';
    case 'customer':
      return 'Customer';
    case 'webhook':
      return 'Webhook';
    case 'system':
      return 'System';
    default:
      return actorType;
  }
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function SummaryCard({
  label,
  value,
  sublabel,
  icon: Icon,
  accent
}: {
  label: string;
  value: number;
  sublabel: string;
  icon: typeof ShieldCheck;
  accent?: string;
}) {
  return (
    <div className="surface-card rounded-3xl p-5">
      <div className="flex items-center justify-between">
        <span className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span
          className="flex h-9 w-9 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: accent ?? 'var(--text-primary)'
          }}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <div className="tabular-nums mt-2 text-[1.75rem] font-extrabold tracking-tight">
        {value.toLocaleString()}
      </div>
      <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        {sublabel}
      </div>
    </div>
  );
}

export function StaffAuditLogsPage() {
  const { t } = useI18n();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [targetTypeFilter, setTargetTypeFilter] = useState('');
  const [actorTypeFilter, setActorTypeFilter] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntryDto | null>(null);
  const [sentinelNode, setSentinelNode] = useState<HTMLDivElement | null>(null);

  const sentinelRef = useCallback((node: HTMLDivElement | null) => {
    setSentinelNode(node);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const auditQuery = useInfiniteQuery({
    queryKey: [
      'staff-audit-logs',
      {
        action: actionFilter,
        targetType: targetTypeFilter,
        actorType: actorTypeFilter,
        search: debouncedSearch
      }
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      api.staffUsers.auditLogs({
        page: pageParam,
        limit: PAGE_LIMIT,
        action: actionFilter || undefined,
        targetType: targetTypeFilter || undefined,
        actorType: actorTypeFilter || undefined,
        search: debouncedSearch || undefined
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined)
  });

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = auditQuery;

  useEffect(() => {
    if (
      !hasNextPage ||
      isFetchingNextPage ||
      !sentinelNode ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: '280px 0px' }
    );
    observer.observe(sentinelNode);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, sentinelNode, fetchNextPage]);

  const firstPage = auditQuery.data?.pages[0];
  const logs = useMemo(() => {
    const seen = new Set<string>();
    const combined: AuditLogEntryDto[] = [];
    for (const page of auditQuery.data?.pages ?? []) {
      for (const item of page.logs) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          combined.push(item);
        }
      }
    }
    return combined;
  }, [auditQuery.data?.pages]);

  const total = firstPage?.total ?? logs.length;
  const remainingCount = Math.max(0, total - logs.length);
  const availableActions = firstPage?.availableActions ?? [];
  const availableTargetTypes = firstPage?.availableTargetTypes ?? [];

  const summary = useMemo(() => {
    let staffCount = 0;
    let securityCount = 0;
    let automatedCount = 0;
    for (const row of logs) {
      if (row.actorType === 'merchant_staff' || row.actorType === 'platform_operator') {
        staffCount += 1;
      }
      if (
        row.action.startsWith('integration.') ||
        row.action.includes('role') ||
        row.action.includes('secret') ||
        row.action.startsWith('auth.')
      ) {
        securityCount += 1;
      }
      if (row.actorType === 'system' || row.actorType === 'webhook') {
        automatedCount += 1;
      }
    }
    return { staffCount, securityCount, automatedCount };
  }, [logs]);

  const hasFilters = Boolean(
    debouncedSearch || actionFilter || targetTypeFilter || actorTypeFilter
  );

  function resetFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setActionFilter('');
    setTargetTypeFilter('');
    setActorTypeFilter('');
  }

  function handleExportCsv() {
    const header = [
      'Timestamp',
      'Action',
      'Actor Type',
      'Actor Name',
      'Actor Email',
      'Target Type',
      'Target ID',
      'Branch',
      'Metadata JSON'
    ];
    const rows = logs.map((entry) => [
      entry.createdAt,
      entry.action,
      entry.actorType,
      entry.actorName ?? '',
      entry.actorEmail ?? '',
      entry.targetType,
      entry.targetId ?? '',
      entry.branchName ?? entry.branchId ?? '',
      JSON.stringify(entry.metadata ?? {})
    ]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kampot-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (auditQuery.isLoading && !auditQuery.data && !hasFilters) {
    return <StaffAuditLogsSkeleton />;
  }

  return (
    <div className="w-full space-y-6">
      <StaffPageHeader
        title={t('staff.audit.title')}
        subtitle={t('staff.audit.subtitle')}
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={logs.length === 0}
              onClick={handleExportCsv}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={auditQuery.isFetching && !isFetchingNextPage}
              onClick={() => void auditQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {/* KPI Summary Cards (aligned with StaffUsersPage) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Total Events"
          value={total}
          sublabel={hasFilters ? 'Matching active filters' : 'Merchant-scoped immutable trail'}
          icon={Activity}
          accent="var(--accent-primary)"
        />
        <SummaryCard
          label="Staff Actions"
          value={summary.staffCount}
          sublabel={`Loaded in ${logs.length} shown events`}
          icon={UserCheck}
          accent="var(--signal-ready)"
        />
        <SummaryCard
          label="Security & Vault"
          value={summary.securityCount}
          sublabel="RBAC, auth & secret reveals"
          icon={ShieldAlert}
          accent="var(--signal-preparing)"
        />
        <SummaryCard
          label="Automated & Webhooks"
          value={summary.automatedCount}
          sublabel="System jobs and provider callbacks"
          icon={Bot}
          accent="var(--price-accent)"
        />
      </div>

      {/* Search & Filters Bar (aligned with StaffUsersPage & StaffTeamPage) */}
      <div className="surface-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search audit logs"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search action, actor email, target ID, or metadata…"
              className="min-h-[42px] w-full rounded-full border pl-10 pr-9 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear audit search"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div
            className="inline-flex flex-wrap rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="group"
            aria-label="Filter by actor type"
          >
            {ACTOR_FILTERS.map((f) => {
              const active = actorTypeFilter === f.value;
              return (
                <button
                  key={f.value || 'all'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActorTypeFilter(f.value)}
                  className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? 'var(--shadow-card)' : 'none'
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-full sm:w-56">
              <SelectField
                size="sm"
                searchable
                aria-label="Filter by action"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
              >
                <option value="">All Actions</option>
                {availableActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </SelectField>
            </div>

            <div className="w-full sm:w-48">
              <SelectField
                size="sm"
                aria-label="Filter by target type"
                value={targetTypeFilter}
                onChange={(e) => setTargetTypeFilter(e.target.value)}
              >
                <option value="">All Targets</option>
                {availableTargetTypes.map((tt) => (
                  <option key={tt} value={tt}>
                    {tt}
                  </option>
                ))}
              </SelectField>
            </div>

            {hasFilters ? (
              <Button size="sm" variant="ghost" onClick={resetFilters}>
                Reset Filters
              </Button>
            ) : null}
          </div>

          <span className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Showing {logs.length} of {total.toLocaleString()} events
          </span>
        </div>
      </div>

      {auditQuery.isError ? (
        <ErrorBanner
          title="Unable to load audit logs"
          message={
            auditQuery.error instanceof ApiClientError
              ? auditQuery.error.message
              : 'Please refresh or verify your audit.read permission.'
          }
        />
      ) : null}

      {auditQuery.isLoading ? (
        <StaffAuditLogsSkeleton showHeader={false} />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No matching audit events"
          message={
            hasFilters
              ? 'Try clearing your search or adjusting the action, target, or actor filter.'
              : 'Security, configuration, payment, and role events will appear here automatically.'
          }
          action={
            hasFilters ? (
              <Button size="sm" variant="secondary" onClick={resetFilters}>
                Clear Filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Desktop Table (exact StaffUsersPage & StaffTeamPage list design) */}
          <div className="surface-card hidden overflow-hidden rounded-3xl md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[0.875rem]">
                <thead>
                  <tr
                    className="border-b text-[0.75rem] font-semibold uppercase tracking-wide"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <th className="px-5 py-3.5">Actor</th>
                    <th className="px-4 py-3.5">Action</th>
                    <th className="px-4 py-3.5">Target</th>
                    <th className="px-4 py-3.5">Branch Scope</th>
                    <th className="px-4 py-3.5">Timestamp</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {logs.map((entry) => {
                    const tone = getActionTone(entry.action);
                    const metaKeys = Object.keys(entry.metadata ?? {});
                    const actorLabel =
                      entry.actorName ||
                      entry.actorEmail ||
                      formatActorTypeLabel(entry.actorType);

                    return (
                      <tr
                        key={entry.id}
                        className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <UserAvatar name={actorLabel} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-semibold">{actorLabel}</span>
                                <span
                                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--bg-subtle)',
                                    color: 'var(--text-secondary)'
                                  }}
                                >
                                  {formatActorTypeLabel(entry.actorType)}
                                </span>
                              </div>
                              {entry.actorEmail ? (
                                <div
                                  className="truncate text-[0.75rem]"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {entry.actorEmail}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className="inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[0.75rem] font-semibold"
                            style={{ backgroundColor: tone.bg, color: tone.fg }}
                          >
                            {entry.action}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-medium">{entry.targetType}</div>
                          {entry.targetId ? (
                            <div
                              className="max-w-[180px] truncate font-mono text-[0.75rem]"
                              style={{ color: 'var(--text-secondary)' }}
                              title={entry.targetId}
                            >
                              {entry.targetId}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                            style={{
                              backgroundColor: entry.branchId
                                ? 'var(--signal-preparing-bg)'
                                : 'var(--accent-tint)',
                              color: entry.branchId
                                ? 'var(--signal-preparing)'
                                : 'var(--accent-primary)'
                            }}
                          >
                            <MapPin className="h-3 w-3" aria-hidden="true" />
                            <span className="max-w-[140px] truncate">
                              {entry.branchName ??
                                (entry.branchId ? entry.branchId.slice(0, 8) : 'All branches')}
                            </span>
                          </span>
                        </td>
                        <td
                          className="whitespace-nowrap px-4 py-3.5 tabular-nums text-[0.8125rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {formatTimestamp(entry.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setSelectedEntry(entry)}
                          >
                            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{metaKeys.length > 0 ? `JSON (${metaKeys.length})` : 'Inspect'}</span>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards (aligned with StaffUsersPage & StaffTeamPage) */}
          <div className="space-y-3 md:hidden">
            {logs.map((entry) => {
              const tone = getActionTone(entry.action);
              const metaKeys = Object.keys(entry.metadata ?? {});
              const actorLabel =
                entry.actorName || entry.actorEmail || formatActorTypeLabel(entry.actorType);

              return (
                <div key={entry.id} className="surface-card space-y-3 rounded-2xl p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={actorLabel} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{actorLabel}</div>
                        <div
                          className="truncate text-[0.75rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {entry.actorEmail ?? formatActorTypeLabel(entry.actorType)}
                        </div>
                      </div>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                      style={{ backgroundColor: tone.bg, color: tone.fg }}
                    >
                      {entry.action}
                    </span>
                  </div>

                  <div
                    className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span className="font-mono">
                      {entry.targetType}
                      {entry.targetId ? `:${entry.targetId}` : ''}
                    </span>
                    <span className="tabular-nums">{formatTimestamp(entry.createdAt)}</span>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelectedEntry(entry)}
                    >
                      <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{metaKeys.length > 0 ? `JSON (${metaKeys.length})` : 'Inspect'}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Infinite Scroll Lazy-Loading Sentinel */}
          {isFetchingNextPage ? (
            <div
              className="flex items-center justify-center gap-2 py-4 text-[0.8125rem]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading older audit events…</span>
            </div>
          ) : (
            <InfiniteScrollSentinel
              hasMore={Boolean(hasNextPage)}
              remainingCount={remainingCount}
              sentinelRef={sentinelRef}
              onLoadMore={() => void fetchNextPage()}
              itemLabel="events"
            />
          )}
        </>
      )}

      {/* Audit Event Metadata Inspector Modal */}
      <ModalDialog
        open={Boolean(selectedEntry)}
        onOpenChange={(open) => {
          if (!open) setSelectedEntry(null);
        }}
        title={selectedEntry ? selectedEntry.action : 'Audit Event Details'}
        description={
          selectedEntry
            ? `Recorded ${formatTimestamp(selectedEntry.createdAt)} · Event ID ${selectedEntry.id}`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {selectedEntry ? (
          <div className="space-y-4">
            <dl
              className="grid grid-cols-1 gap-3 rounded-2xl border p-4 text-[0.8125rem] sm:grid-cols-2"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div>
                <dt
                  className="text-[0.6875rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Actor
                </dt>
                <dd className="mt-0.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {selectedEntry.actorName ||
                    selectedEntry.actorEmail ||
                    selectedEntry.actorUserId ||
                    'System'}
                </dd>
                {selectedEntry.actorEmail ? (
                  <dd className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {selectedEntry.actorEmail}
                  </dd>
                ) : null}
              </div>
              <div>
                <dt
                  className="text-[0.6875rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Actor Type
                </dt>
                <dd className="mt-0.5 font-mono text-[0.75rem]" style={{ color: 'var(--text-primary)' }}>
                  {selectedEntry.actorType}
                </dd>
              </div>
              <div>
                <dt
                  className="text-[0.6875rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Target
                </dt>
                <dd
                  className="mt-0.5 break-all font-mono text-[0.75rem]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {selectedEntry.targetType}
                  {selectedEntry.targetId ? `:${selectedEntry.targetId}` : ''}
                </dd>
              </div>
              <div>
                <dt
                  className="text-[0.6875rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Branch Scope
                </dt>
                <dd className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
                  {selectedEntry.branchName ?? selectedEntry.branchId ?? 'All branches'}
                </dd>
              </div>
            </dl>

            <div className="space-y-1.5">
              <div
                className="text-[0.6875rem] font-bold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                Metadata Payload
              </div>
              <pre
                className="max-h-72 overflow-auto rounded-2xl border p-3.5 font-mono text-[0.75rem] leading-relaxed"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--text-primary)'
                }}
              >
                {JSON.stringify(selectedEntry.metadata ?? {}, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
