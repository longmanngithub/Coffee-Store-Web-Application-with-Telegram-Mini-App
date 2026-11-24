import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Download,
  Edit3,
  FileSpreadsheet,
  ShieldAlert
} from 'lucide-react';
import { useState } from 'react';
import {
  TIP_ALLOCATION_METHODS,
  type StaffTimeEntryDto,
  type StaffTimesheetDto,
  type TipAllocationMethod
} from '@coffee/shared';
import { SectionCard } from '../../../design-system/Feedback.js';
import { ModalDialog } from '../../../design-system/ModalDialog.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import {
  OpsStatusBadge,
  formatBranchIctTime,
  formatDurationMinutes,
  formatMoney,
  formatOpsError,
  getTodayIctDate
} from './opsShared.js';

export function TimesheetsAndTipsTab({ activeBranchId }: { activeBranchId: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const today = getTodayIctDate();
  const [periodStart, setPeriodStart] = useState(today);
  const [periodEnd, setPeriodEnd] = useState(today);
  const [tipMethod, setTipMethod] = useState<TipAllocationMethod>('hours_worked');

  const timesheetsQuery = useQuery({
    queryKey: ['staff-ops-timesheets', activeBranchId, periodStart, periodEnd],
    queryFn: () =>
      api.staffOps.listTimesheets({ branchId: activeBranchId, periodStart, periodEnd }),
    enabled: Boolean(activeBranchId)
  });

  const exportBatchesQuery = useQuery({
    queryKey: ['staff-ops-timesheet-exports', activeBranchId],
    queryFn: () =>
      typeof api.staffOps.listTimesheetExports === 'function'
        ? api.staffOps.listTimesheetExports(activeBranchId)
        : Promise.resolve({ exports: [] }),
    enabled: Boolean(activeBranchId)
  });

  const overlapDisputesQuery = useQuery({
    queryKey: ['staff-ops-payroll-overlaps', activeBranchId],
    queryFn: () =>
      typeof api.staffOps.listPayrollOverlapDisputes === 'function'
        ? api.staffOps.listPayrollOverlapDisputes({ branchId: activeBranchId })
        : Promise.resolve({
            branchId: activeBranchId,
            disputedAttendanceEntries: [],
            disputedTipAllocations: []
          }),
    enabled: Boolean(activeBranchId)
  });

  const entriesQuery = useQuery({
    queryKey: ['staff-ops-attendance', activeBranchId, periodStart, periodEnd],
    queryFn: () =>
      api.staffOps.listAttendanceEntries({ branchId: activeBranchId, periodStart, periodEnd }),
    enabled: Boolean(activeBranchId)
  });

  const reconciliationQuery = useQuery({
    queryKey: ['staff-ops-tip-reconcile', activeBranchId, periodStart, periodEnd],
    queryFn: () =>
      api.staffOps.reconcileTips({ branchId: activeBranchId, periodStart, periodEnd }),
    enabled: Boolean(activeBranchId)
  });

  const tipPoolsQuery = useQuery({
    queryKey: ['staff-ops-tip-pools', activeBranchId],
    queryFn: () => api.staffOps.listTipPools(activeBranchId),
    enabled: Boolean(activeBranchId)
  });

  const invalidatePayroll = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-timesheets'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-timesheet-exports'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-payroll-overlaps'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-attendance'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-tip-reconcile'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-tip-pools'] });
  };

  const genTimesheetsMutation = useMutation({
    mutationFn: () =>
      api.staffOps.generateTimesheets({ branchId: activeBranchId, periodStart, periodEnd }),
    onSuccess: (res) => {
      showToast(`Generated ${res.timesheets.length} branch timesheet(s).`);
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const approveTimesheetMutation = useMutation({
    mutationFn: (timesheetId: string) =>
      api.staffOps.approveTimesheet(timesheetId, { note: 'Verified via Daily Ops portal' }),
    onSuccess: () => {
      showToast('Timesheet approved for external payroll export.');
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const [resolvingTs, setResolvingTs] = useState<StaffTimesheetDto | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [attTargets, setAttTargets] = useState<Record<string, string>>({});
  const [attReasons, setAttReasons] = useState<Record<string, string>>({});
  const [tipTargets, setTipTargets] = useState<Record<string, string>>({});
  const [tipReasons, setTipReasons] = useState<Record<string, string>>({});

  const overlapDisputes = overlapDisputesQuery.data;
  const disputedEntriesForModal = (overlapDisputes?.disputedAttendanceEntries ?? []).filter(
    (d) =>
      resolvingTs &&
      d.membershipId === resolvingTs.membershipId &&
      (d.assignedTimesheetId === resolvingTs.id ||
        (resolvingTs.periodStart <= d.localShiftDate && resolvingTs.periodEnd >= d.localShiftDate))
  );
  const disputedTipsForModal = (overlapDisputes?.disputedTipAllocations ?? []).filter(
    (d) =>
      resolvingTs &&
      d.membershipId === resolvingTs.membershipId &&
      (d.assignedTimesheetId === resolvingTs.id ||
        (resolvingTs.periodStart <= d.poolPeriodEnd && resolvingTs.periodEnd >= d.poolPeriodStart))
  );

  const openResolveModal = (ts: StaffTimesheetDto) => {
    setResolvingTs(ts);
    const nextAttTargets: Record<string, string> = {};
    const nextAttReasons: Record<string, string> = {};
    for (const d of overlapDisputes?.disputedAttendanceEntries ?? []) {
      if (d.membershipId !== ts.membershipId) continue;
      nextAttTargets[d.timeEntryId] = d.eligiblePeriods[0]?.timesheetId ?? '__exclude__';
      nextAttReasons[d.timeEntryId] = 'Assigned to canonical accounting period';
    }
    const nextTipTargets: Record<string, string> = {};
    const nextTipReasons: Record<string, string> = {};
    for (const d of overlapDisputes?.disputedTipAllocations ?? []) {
      if (d.membershipId !== ts.membershipId) continue;
      nextTipTargets[d.allocationId] = d.eligiblePeriods[0]?.timesheetId ?? '__exclude__';
      nextTipReasons[d.allocationId] = 'Assigned to primary tip pool period';
    }
    setAttTargets(nextAttTargets);
    setAttReasons(nextAttReasons);
    setTipTargets(nextTipTargets);
    setTipReasons(nextTipReasons);
  };

  const resolveOverlapMutation = useMutation({
    mutationFn: () =>
      api.staffOps.resolveTimesheetOverlap(resolvingTs!.id, {
        note: resolveNote.trim(),
        attendanceDecisions: disputedEntriesForModal.map((d) => {
          const val = attTargets[d.timeEntryId] ?? '';
          return {
            timeEntryId: d.timeEntryId,
            targetTimesheetId: val && val !== '__exclude__' ? val : null,
            reason: (attReasons[d.timeEntryId] ?? '').trim() || 'Resolved by payroll manager'
          };
        }),
        tipAllocationDecisions: disputedTipsForModal.map((d) => {
          const val = tipTargets[d.allocationId] ?? '';
          return {
            allocationId: d.allocationId,
            targetTimesheetId: val && val !== '__exclude__' ? val : null,
            reason: (tipReasons[d.allocationId] ?? '').trim() || 'Resolved by payroll manager'
          };
        })
      }),
    onSuccess: () => {
      showToast('Timesheet overlap ownership assigned and affected sheets recomputed.');
      setResolvingTs(null);
      setResolveNote('');
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const exportCsvMutation = useMutation({
    mutationFn: () =>
      api.staffOps.exportTimesheetsCsv({ branchId: activeBranchId, periodStart, periodEnd }),
    onSuccess: (csvText) => {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kampot-timesheets-${periodStart}-to-${periodEnd}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const isRepeat = csvText.includes('REPEAT_DOWNLOAD');
      showToast(
        isRepeat
          ? 'Re-downloaded existing payroll revision (marked Repeat Download — not a second payout).'
          : 'Exported payroll-ready CSV (external processing only).'
      );
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const detectMissedMutation = useMutation({
    mutationFn: () => api.staffOps.detectMissedClockOuts({ branchId: activeBranchId }),
    onSuccess: (res) => {
      showToast(`Checked missed punches: ${res.flaggedCount} flagged.`);
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Time entry correction dialog
  const [correctingEntry, setCorrectingEntry] = useState<StaffTimeEntryDto | null>(null);
  const [corrOutIso, setCorrOutIso] = useState('');
  const [corrBreakMins, setCorrBreakMins] = useState('30');
  const [corrReason, setCorrReason] = useState('');

  const correctEntryMutation = useMutation({
    mutationFn: () =>
      api.staffOps.correctTimeEntry(correctingEntry!.id, {
        clockOutAt: corrOutIso ? new Date(corrOutIso).toISOString() : null,
        breakMinutes: Number(corrBreakMins) || 0,
        reason: corrReason.trim()
      }),
    onSuccess: () => {
      showToast(
        'Attendance correction logged (original punch preserved; affected timesheets marked needs reapproval).'
      );
      setCorrectingEntry(null);
      setCorrReason('');
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const createPoolMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createTipPool({
        branchId: activeBranchId,
        periodStart,
        periodEnd,
        allocationMethod: tipMethod
      }),
    onSuccess: (res) => {
      showToast(`Tip pool created (${formatMoney(res.tipPool.netDistributableTipCents)} verified).`);
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const approvePoolMutation = useMutation({
    mutationFn: (poolId: string) => api.staffOps.approveTipPool(poolId),
    onSuccess: () => {
      showToast('Tip pool approved for external payroll export.');
      invalidatePayroll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const timesheets = timesheetsQuery.data?.timesheets ?? [];
  const exportBatches = exportBatchesQuery.data?.exports ?? [];
  const entries = entriesQuery.data?.entries ?? [];
  const preview = reconciliationQuery.data?.preview;
  const tipPools = tipPoolsQuery.data?.tipPools ?? [];

  return (
    <div className="space-y-6">
      {/* Period Selector & Actions */}
      <section className="surface-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <div>
              <label htmlFor="payroll-period-start" className="mb-1 block text-[0.75rem] font-semibold">
                Period Start
              </label>
              <input
                id="payroll-period-start"
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div>
              <label htmlFor="payroll-period-end" className="mb-1 block text-[0.75rem] font-semibold">
                Period End
              </label>
              <input
                id="payroll-period-end"
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => detectMissedMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>Detect Missed Clock-Outs</span>
            </button>
            <button
              type="button"
              disabled={!activeBranchId || genTimesheetsMutation.isPending}
              onClick={() => genTimesheetsMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.8125rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              <span>Generate Timesheets</span>
            </button>
            <button
              type="button"
              disabled={!activeBranchId || exportCsvMutation.isPending}
              onClick={() => exportCsvMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{t('ops.export_csv')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Timesheets & Attendance Corrections */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Timesheets (External Payroll Export)">
          {timesheets.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              Click &ldquo;Generate Timesheets&rdquo; to aggregate branch punches and approved tips.
            </p>
          ) : (
            <div className="space-y-3">
              {timesheets.map((ts) => {
                const overlapFlagged =
                  ts.overlapReviewStatus === 'ambiguous_overlap_review_required';
                return (
                  <div
                    key={ts.id}
                    className="rounded-2xl border p-3.5 space-y-2 text-[0.8125rem]"
                    style={{
                      borderColor: overlapFlagged
                        ? 'var(--signal-danger)'
                        : 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-subtle)'
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[0.9375rem]">
                        {ts.staffName} ({ts.roleKey}) · {ts.periodStart}..{ts.periodEnd}
                      </span>
                      <OpsStatusBadge
                        tone={
                          ts.status === 'exported' || ts.status === 'approved'
                            ? 'ready'
                            : ts.status === 'needs_reapproval'
                              ? 'danger'
                              : 'preparing'
                        }
                        label={`${ts.status.replace(/_/g, ' ')} · rev ${ts.revisionNumber}`}
                      />
                    </div>
                    <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      Regular {formatDurationMinutes(ts.regularMinutes)} · OT{' '}
                      {formatDurationMinutes(ts.overtimeMinutes)} · Tips{' '}
                      {formatMoney(ts.approvedTipCents)} · Reg sessions {ts.linkedRegisterSessionsCount}
                      {ts.registerDiscrepancyCount > 0
                        ? ` (${ts.registerDiscrepancyCount} cash discrepancy)`
                        : ''}
                      {ts.exportCount > 0
                        ? ` · Exported ${ts.exportCount}x (Batch ${ts.lastExportBatchId?.slice(0, 8) ?? '—'})`
                        : ''}
                    </div>
                    {overlapFlagged ? (
                      <div
                        className="rounded-xl border p-2.5 text-[0.75rem] space-y-1.5"
                        style={{
                          borderColor: 'var(--signal-danger)',
                          backgroundColor: 'var(--signal-danger-bg)'
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('ops.payroll.overlap_review')}</span>
                        </div>
                        <p>{ts.overlapReviewNote ?? 'Overlapping legacy period needs confirmation.'}</p>
                        <button
                          type="button"
                          onClick={() => openResolveModal(ts)}
                          className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-surface)'
                          }}
                        >
                          Confirm Period Ownership
                        </button>
                      </div>
                    ) : null}
                    {ts.status === 'draft' || ts.status === 'needs_reapproval' ? (
                      <button
                        type="button"
                        disabled={overlapFlagged || approveTimesheetMutation.isPending}
                        onClick={() => approveTimesheetMutation.mutate(ts.id)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-[0.8125rem] font-semibold cursor-pointer disabled:opacity-50"
                        style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>{t('ops.approve_timesheet')}</span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Attendance Entries & Audited Corrections">
          {entries.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No attendance entries for selected dates.
            </p>
          ) : (
            <div className="space-y-2.5">
              {entries.slice(0, 8).map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-semibold">
                      {entry.staffName} · {entry.localShiftDate}
                      {entry.legacyOverlapFlagged ? ' · Overlap Flag' : ''}
                    </div>
                    <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      In {formatBranchIctTime(entry.clockInAt)} → Out {formatBranchIctTime(entry.clockOutAt)}
                      {entry.correctionCount > 0 ? ` · ${entry.correctionCount} correction(s)` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCorrectingEntry(entry);
                      setCorrOutIso(entry.clockOutAt ? entry.clockOutAt.slice(0, 16) : '');
                      setCorrBreakMins(String(entry.breakMinutes));
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <Edit3 className="h-4 w-4" aria-hidden="true" />
                    <span>Correct</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Immutable Export Batch Ledger */}
      {exportBatches.length > 0 ? (
        <SectionCard title="Payroll Export Batch History (Traceable Revisions)">
          <div className="space-y-2 text-[0.8125rem]">
            {exportBatches.slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="tabular-nums">
                  <div className="font-semibold">
                    Batch {b.id.slice(0, 8)} · {b.periodStart ?? 'all'}..{b.periodEnd ?? 'all'} (
                    {b.timesheetCount} sheet(s), {b.format.toUpperCase()})
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    New: {b.initialExportCount ?? b.timesheetCount} · Repeat: {b.repeatExportCount ?? 0} ·{' '}
                    {formatBranchIctTime(b.createdAt)}
                    {b.priorExportId ? ` · Re-download of ${b.priorExportId.slice(0, 8)}` : ''}
                  </div>
                  {b.items && b.items.length > 0 ? (
                    <div className="mt-1 flex flex-wrap gap-1.5 text-[0.75rem]">
                      {b.items.map((it) => (
                        <span
                          key={it.id}
                          className="rounded-lg border px-2 py-0.5"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                        >
                          {it.staffName ?? it.membershipId.slice(0, 6)} rev {it.revisionNumber}:{' '}
                          {it.rowExportStatus}
                          {it.replacesRevisionNumber ? ` (replaces rev ${it.replacesRevisionNumber})` : ''}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <OpsStatusBadge
                  tone={
                    b.batchComposition === 'mixed'
                      ? 'accent'
                      : b.isRepeatExport
                        ? 'preparing'
                        : 'ready'
                  }
                  label={
                    b.batchComposition === 'mixed'
                      ? t('ops.payroll.mixed_export')
                      : b.isRepeatExport
                        ? t('ops.payroll.repeat_export')
                        : 'Initial Export'
                  }
                />
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {/* Tip Reconciliation & Pools (Real vs Sandbox & Service Charge Isolation) */}
      <SectionCard title="Tip Reconciliation & Pools (Verified Real Payments Only)">
        {preview ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div
              className="rounded-2xl border p-3"
              style={{ borderColor: 'var(--signal-ready)', backgroundColor: 'var(--signal-ready-bg)' }}
            >
              <div className="text-[0.75rem] font-semibold">Verified Real Tips</div>
              <div className="mt-1 text-[1.125rem] font-bold tabular-nums">
                {formatMoney(preview.verifiedRealTipCents)}
              </div>
              <div className="text-[0.75rem]">{preview.verifiedRealOrderCount} order(s)</div>
            </div>
            <div
              className="rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="text-[0.75rem] font-semibold">Excluded Service Charges</div>
              <div className="mt-1 text-[1.125rem] font-bold tabular-nums">
                {formatMoney(preview.serviceChargeCentsExcludedFromTips)}
              </div>
              <div className="text-[0.75rem]">Kept separate per policy</div>
            </div>
            <div
              className="rounded-2xl border p-3"
              style={{
                borderColor: 'var(--signal-preparing)',
                backgroundColor: 'var(--signal-preparing-bg)'
              }}
            >
              <div className="text-[0.75rem] font-semibold">Excluded Stripe Sandbox</div>
              <div className="mt-1 text-[1.125rem] font-bold tabular-nums">
                {formatMoney(preview.excludedSandboxTipCents)}
              </div>
              <div className="text-[0.75rem]">{preview.excludedSandboxOrderCount} sandbox order(s)</div>
            </div>
            <div
              className="rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="text-[0.75rem] font-semibold">Excluded Unverified / Refunded</div>
              <div className="mt-1 text-[1.125rem] font-bold tabular-nums">
                {formatMoney(preview.excludedUnverifiedTipCents + preview.excludedRefundedTipCents)}
              </div>
              <div className="text-[0.75rem]">
                {preview.excludedUnverifiedOrderCount + preview.excludedRefundedOrderCount} order(s)
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <select
            aria-label="Tip allocation method"
            value={tipMethod}
            onChange={(e) => setTipMethod(e.target.value as TipAllocationMethod)}
            className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            {TIP_ALLOCATION_METHODS.map((m) => (
              <option key={m} value={m}>
                {m.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!activeBranchId || createPoolMutation.isPending}
            onClick={() => createPoolMutation.mutate()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
            style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
          >
            <Coins className="h-4 w-4" aria-hidden="true" />
            <span>Create Tip Pool from Verified Orders</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {tipPools.map((pool) => (
            <div
              key={pool.id}
              className="rounded-2xl border p-3.5 space-y-2 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  Pool {pool.periodStart}–{pool.periodEnd} · {pool.allocationMethod.replace(/_/g, ' ')} ·{' '}
                  {formatMoney(pool.netDistributableTipCents)}
                </span>
                <OpsStatusBadge
                  tone={pool.status === 'approved' ? 'ready' : pool.status === 'voided' ? 'danger' : 'preparing'}
                  label={pool.status}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {pool.allocations.map((a) => (
                  <span
                    key={a.id}
                    className="rounded-lg px-2 py-1 text-[0.75rem] tabular-nums"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    {a.staffName}: {formatMoney(a.finalAllocatedCents)}
                  </span>
                ))}
              </div>
              {pool.status === 'draft' ? (
                <button
                  type="button"
                  onClick={() => approvePoolMutation.mutate(pool.id)}
                  className="min-h-[44px] rounded-xl px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                >
                  {t('ops.approve_tips')}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Time Entry Correction Modal */}
      <ModalDialog
        open={Boolean(correctingEntry)}
        onOpenChange={(open) => {
          if (!open) setCorrectingEntry(null);
        }}
        title="Audit Time Entry Correction"
        description={
          correctingEntry
            ? `Correcting ${correctingEntry.staffName} (${correctingEntry.localShiftDate}). Original immutable punches are preserved.`
            : undefined
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            correctEntryMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="corr-out-input" className="mb-1 block text-[0.8125rem] font-semibold">
              Corrected Clock-Out (UTC ISO prefix or local date-time)
            </label>
            <input
              id="corr-out-input"
              type="datetime-local"
              value={corrOutIso}
              onChange={(e) => setCorrOutIso(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div>
            <label htmlFor="corr-break-input" className="mb-1 block text-[0.8125rem] font-semibold">
              Break Minutes
            </label>
            <input
              id="corr-break-input"
              type="number"
              min={0}
              max={480}
              value={corrBreakMins}
              onChange={(e) => setCorrBreakMins(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div>
            <label htmlFor="corr-reason-input" className="mb-1 block text-[0.8125rem] font-semibold">
              Mandatory Audit Reason
            </label>
            <input
              id="corr-reason-input"
              type="text"
              required
              minLength={5}
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="Staff missed clock-out at closing"
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCorrectingEntry(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={correctEntryMutation.isPending || corrReason.trim().length < 5}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Save Audited Correction
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Resolve Overlap Ownership Dialog */}
      <ModalDialog
        open={Boolean(resolvingTs)}
        onOpenChange={(open) => {
          if (!open) setResolvingTs(null);
        }}
        title={t('ops.payroll.overlap_review')}
        description={
          resolvingTs
            ? `Confirm single-period payroll ownership for ${resolvingTs.staffName} (${resolvingTs.periodStart}..${resolvingTs.periodEnd}).`
            : undefined
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            resolveOverlapMutation.mutate();
          }}
        >
          {disputedEntriesForModal.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[0.8125rem] font-semibold">
                Disputed Attendance Entries ({disputedEntriesForModal.length})
              </div>
              {disputedEntriesForModal.map((entry) => (
                <div
                  key={entry.timeEntryId}
                  className="space-y-2 rounded-xl border p-3 text-[0.75rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="font-semibold">
                    {entry.localShiftDate} · {formatDurationMinutes(entry.regularMinutes)} reg /{' '}
                    {formatDurationMinutes(entry.overtimeMinutes)} OT
                  </div>
                  <select
                    aria-label={`Target period for attendance ${entry.localShiftDate}`}
                    value={attTargets[entry.timeEntryId] ?? ''}
                    onChange={(e) =>
                      setAttTargets((prev) => ({ ...prev, [entry.timeEntryId]: e.target.value }))
                    }
                    className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    {entry.eligiblePeriods.map((ep) => (
                      <option key={ep.timesheetId} value={ep.timesheetId}>
                        Assign to {ep.periodStart}..{ep.periodEnd} ({ep.status} rev {ep.revisionNumber})
                      </option>
                    ))}
                    <option value="__exclude__">Leave unassigned / exclude from payroll</option>
                  </select>
                  <input
                    type="text"
                    required
                    minLength={3}
                    aria-label={`Reason for attendance ${entry.localShiftDate}`}
                    value={attReasons[entry.timeEntryId] ?? ''}
                    onChange={(e) =>
                      setAttReasons((prev) => ({ ...prev, [entry.timeEntryId]: e.target.value }))
                    }
                    placeholder="Reason for ownership decision"
                    className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                </div>
              ))}
            </div>
          ) : null}

          {disputedTipsForModal.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[0.8125rem] font-semibold">
                Disputed Tip Allocations ({disputedTipsForModal.length})
              </div>
              {disputedTipsForModal.map((alloc) => (
                <div
                  key={alloc.allocationId}
                  className="space-y-2 rounded-xl border p-3 text-[0.75rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="font-semibold">
                    Pool {alloc.poolPeriodStart}..{alloc.poolPeriodEnd} ·{' '}
                    {formatMoney(alloc.finalAllocatedCents)}
                  </div>
                  <select
                    aria-label={`Target period for tip pool ${alloc.poolPeriodStart}..${alloc.poolPeriodEnd}`}
                    value={tipTargets[alloc.allocationId] ?? ''}
                    onChange={(e) =>
                      setTipTargets((prev) => ({ ...prev, [alloc.allocationId]: e.target.value }))
                    }
                    className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    {alloc.eligiblePeriods.map((ep) => (
                      <option key={ep.timesheetId} value={ep.timesheetId}>
                        Assign to {ep.periodStart}..{ep.periodEnd} ({ep.status} rev {ep.revisionNumber})
                      </option>
                    ))}
                    <option value="__exclude__">Leave unassigned / exclude from payroll</option>
                  </select>
                  <input
                    type="text"
                    required
                    minLength={3}
                    aria-label={`Reason for tip pool ${alloc.poolPeriodStart}..${alloc.poolPeriodEnd}`}
                    value={tipReasons[alloc.allocationId] ?? ''}
                    onChange={(e) =>
                      setTipReasons((prev) => ({ ...prev, [alloc.allocationId]: e.target.value }))
                    }
                    placeholder="Reason for tip ownership decision"
                    className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                </div>
              ))}
            </div>
          ) : null}

          <div>
            <label htmlFor="resolve-overlap-note" className="mb-1 block text-[0.8125rem] font-semibold">
              Reconciliation Audit Note
            </label>
            <input
              id="resolve-overlap-note"
              type="text"
              required
              minLength={5}
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="Confirmed period boundaries with branch payroll ledger"
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResolvingTs(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resolveOverlapMutation.isPending || resolveNote.trim().length < 5}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Mark Overlap Resolved
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
