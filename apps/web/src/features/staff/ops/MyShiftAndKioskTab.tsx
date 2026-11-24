import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Coffee,
  LogIn,
  LogOut,
  QrCode,
  TabletSmartphone
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  LEAVE_TYPES,
  type LeaveType,
  type StaffLeaveRequestDto,
  type StaffShiftDto,
  type TimePunchType
} from '@coffee/shared';
import { EmptyState, SectionCard } from '../../../design-system/Feedback.js';
import { ModalDialog } from '../../../design-system/ModalDialog.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import { BranchKioskPunchPanel } from './BranchKioskPunchPanel.js';
import {
  OpsStatusBadge,
  formatBranchIctTime,
  formatDurationMinutes,
  formatMoney,
  formatOpsError,
  getTodayIctDate
} from './opsShared.js';

export function MyShiftAndKioskTab({ activeBranchId }: { activeBranchId: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const myScheduleQuery = useQuery({
    queryKey: ['staff-ops-my-schedule'],
    queryFn: () => api.staffOps.getMySchedule()
  });
  const myAttendanceQuery = useQuery({
    queryKey: ['staff-ops-my-attendance'],
    queryFn: () => api.staffOps.getMyAttendance()
  });
  const myTimesheetsQuery = useQuery({
    queryKey: ['staff-ops-my-timesheets'],
    queryFn: () => api.staffOps.getMyTimesheets()
  });
  const myTipsQuery = useQuery({
    queryKey: ['staff-ops-my-tips'],
    queryFn: () => api.staffOps.getMyTips()
  });
  const myTrainingQuery = useQuery({
    queryKey: ['staff-ops-my-training'],
    queryFn: () => api.staffOps.getMyTrainingPerformance()
  });

  const invalidateSelf = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-my-schedule'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-my-attendance'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-attendance'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-my-training'] });
  };

  const shifts = myScheduleQuery.data?.shifts ?? [];
  const entries = myAttendanceQuery.data?.entries ?? [];
  const openEntry = useMemo(
    () => entries.find((e) => e.status === 'clocked_in' || e.status === 'on_break') ?? null,
    [entries]
  );

  const upcomingPublishedShift = useMemo(
    () =>
      shifts.find(
        (s) => s.status === 'published' && (!activeBranchId || s.branchId === activeBranchId)
      ) ??
      shifts.find((s) => s.status === 'published') ??
      null,
    [shifts, activeBranchId]
  );

  // Normal personal staff punch form (NO terminal credentials mixed into personal clock-in)
  const punchMutation = useMutation({
    mutationFn: (punchType: TimePunchType) => {
      const targetBranchId =
        openEntry?.branchId ?? upcomingPublishedShift?.branchId ?? activeBranchId;
      return api.staffOps.punchAttendance({
        branchId: targetBranchId,
        shiftId: openEntry?.shiftId ?? upcomingPublishedShift?.id ?? null,
        punchType,
        punchSource: 'staff_portal',
        idempotencyKey: `ui-${punchType}-${Date.now()}`
      });
    },
    onSuccess: (res, punchType) => {
      showToast(
        res.idempotentReplay
          ? 'Duplicate punch safely deduplicated.'
          : `Recorded ${punchType.replace(/_/g, ' ')} at ${formatBranchIctTime(res.entry.updatedAt)}.`
      );
      invalidateSelf();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Leave request form
  const [leaveType, setLeaveType] = useState<LeaveType>('annual');
  const [leaveStart, setLeaveStart] = useState(getTodayIctDate());
  const [leaveEnd, setLeaveEnd] = useState(getTodayIctDate());
  const [leaveReason, setLeaveReason] = useState('');

  const createLeaveMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createLeaveRequest({
        branchId: activeBranchId,
        leaveType,
        startDate: leaveStart,
        endDate: leaveEnd,
        reason: leaveReason.trim()
      }),
    onSuccess: () => {
      showToast('Leave request submitted for manager review.');
      setLeaveReason('');
      void qc.invalidateQueries({ queryKey: ['staff-ops-my-schedule'] });
      void qc.invalidateQueries({ queryKey: ['staff-ops-leave'] });
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Shift swap modal
  const [swapShift, setSwapShift] = useState<StaffShiftDto | null>(null);
  const [swapReason, setSwapReason] = useState('');
  const createSwapMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createShiftSwap({
        shiftId: swapShift!.id,
        reason: swapReason.trim()
      }),
    onSuccess: () => {
      showToast('Shift swap request submitted for manager approval.');
      setSwapShift(null);
      setSwapReason('');
      void qc.invalidateQueries({ queryKey: ['staff-ops-my-schedule'] });
      void qc.invalidateQueries({ queryKey: ['staff-ops-swaps'] });
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Shared Paired Branch Tablet Kiosk Modal State
  const [kioskOpen, setKioskOpen] = useState(false);

  const ackReviewMutation = useMutation({
    mutationFn: (reviewId: string) => api.staffOps.acknowledgeSharedReview(reviewId),
    onSuccess: () => {
      showToast('Coaching feedback acknowledged.');
      void qc.invalidateQueries({ queryKey: ['staff-ops-my-training'] });
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const myLeaveRequests = (myScheduleQuery.data?.leaveRequests ?? []) as StaffLeaveRequestDto[];
  const myTimesheets = myTimesheetsQuery.data?.timesheets ?? [];
  const myTips = myTipsQuery.data?.tipPools ?? [];
  const myTraining = myTrainingQuery.data;

  return (
    <div className="space-y-6">
      {/* Attendance Hero Card (Personal Portal Punch ONLY — zero terminal credentials here) */}
      <section className="surface-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div
              className="text-[0.75rem] font-bold uppercase tracking-wider"
              style={{ color: 'var(--text-secondary)' }}
            >
              Asia/Phnom_Penh (ICT)
            </div>
            <h2 className="mt-1 font-display text-[1.25rem] font-semibold">
              {openEntry
                ? openEntry.status === 'on_break'
                  ? 'On Break'
                  : 'Currently Clocked In'
                : upcomingPublishedShift
                  ? `Next Shift: ${upcomingPublishedShift.title}`
                  : 'Ready for Shift'}
            </h2>
            {openEntry ? (
              <p className="mt-1 text-[0.875rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {openEntry.branchName} · Clocked in {formatBranchIctTime(openEntry.clockInAt)} · Break{' '}
                {openEntry.breakMinutes}m
                {openEntry.isOvernight ? ' · Overnight shift' : ''}
              </p>
            ) : upcomingPublishedShift ? (
              <p className="mt-1 text-[0.875rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {upcomingPublishedShift.branchName} ·{' '}
                {formatBranchIctTime(upcomingPublishedShift.startsAt)} –{' '}
                {formatBranchIctTime(upcomingPublishedShift.endsAt)}
              </p>
            ) : (
              <p className="mt-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                Punch in for your branch shift or switch to the paired shared branch tablet kiosk.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <OpsStatusBadge
              tone={
                openEntry?.status === 'clocked_in'
                  ? 'ready'
                  : openEntry?.status === 'on_break'
                    ? 'preparing'
                    : 'neutral'
              }
              label={
                openEntry?.status === 'clocked_in'
                  ? 'Clocked In'
                  : openEntry?.status === 'on_break'
                    ? 'On Break'
                    : 'Off Duty'
              }
            />
            <Link
              to="/staff/kiosk"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-3.5 text-[0.8125rem] font-semibold"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <TabletSmartphone className="h-4 w-4" aria-hidden="true" />
              <span>{t('ops.kiosk.open_dedicated')}</span>
            </Link>
            <button
              type="button"
              onClick={() => setKioskOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              <span>{t('ops.kiosk_punch')}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5 pt-1">
          {!openEntry ? (
            <button
              type="button"
              disabled={punchMutation.isPending || (!activeBranchId && !upcomingPublishedShift)}
              onClick={() => punchMutation.mutate('clock_in')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl px-5 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>{t('ops.clock_in')}</span>
            </button>
          ) : (
            <>
              {openEntry.status === 'clocked_in' ? (
                <button
                  type="button"
                  disabled={punchMutation.isPending}
                  onClick={() => punchMutation.mutate('break_start')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
                  style={{
                    borderColor: 'var(--signal-preparing)',
                    backgroundColor: 'var(--signal-preparing-bg)',
                    color: 'var(--signal-preparing)'
                  }}
                >
                  <Coffee className="h-4 w-4" aria-hidden="true" />
                  <span>{t('ops.start_break')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={punchMutation.isPending}
                  onClick={() => punchMutation.mutate('break_end')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl px-4 text-[0.875rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                >
                  <Coffee className="h-4 w-4" aria-hidden="true" />
                  <span>{t('ops.end_break')}</span>
                </button>
              )}

              <button
                type="button"
                disabled={punchMutation.isPending || openEntry.status === 'on_break'}
                onClick={() => punchMutation.mutate('clock_out')}
                title={openEntry.status === 'on_break' ? 'End break before clocking out' : undefined}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl px-5 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{t('ops.clock_out')}</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Two-Column My Schedule & Leave Requests */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="My Published Shifts">
          {shifts.length === 0 ? (
            <EmptyState
              title="No Shifts Scheduled"
              message="Published shifts assigned to you will appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {shifts.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-[0.9375rem]">
                      <span>{s.title}</span>
                      {s.isOvernight ? <OpsStatusBadge tone="accent" label="Overnight ICT" /> : null}
                      <OpsStatusBadge
                        tone={s.status === 'published' ? 'ready' : 'neutral'}
                        label={s.status}
                      />
                    </div>
                    <div
                      className="text-[0.8125rem] tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {s.branchName} · {formatBranchIctTime(s.startsAt)} – {formatBranchIctTime(s.endsAt)}{' '}
                      ({formatDurationMinutes(s.scheduledMinutes)})
                    </div>
                  </div>
                  {s.status === 'published' ? (
                    <button
                      type="button"
                      onClick={() => setSwapShift(s)}
                      className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-surface)'
                      }}
                    >
                      Request Swap
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Request Leave">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              createLeaveMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="leave-type-select" className="mb-1 block text-[0.75rem] font-semibold">
                  Leave Type
                </label>
                <select
                  id="leave-type-select"
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  {LEAVE_TYPES.map((lt) => (
                    <option key={lt} value={lt}>
                      {lt.charAt(0).toUpperCase() + lt.slice(1)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="leave-start-date" className="mb-1 block text-[0.75rem] font-semibold">
                  From (ICT)
                </label>
                <input
                  id="leave-start-date"
                  type="date"
                  required
                  value={leaveStart}
                  onChange={(e) => setLeaveStart(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
              <div>
                <label htmlFor="leave-end-date" className="mb-1 block text-[0.75rem] font-semibold">
                  To (ICT)
                </label>
                <input
                  id="leave-end-date"
                  type="date"
                  required
                  value={leaveEnd}
                  onChange={(e) => setLeaveEnd(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
            </div>
            <div>
              <label htmlFor="leave-reason-input" className="mb-1 block text-[0.75rem] font-semibold">
                Reason
              </label>
              <input
                id="leave-reason-input"
                type="text"
                required
                minLength={3}
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                placeholder="Family travel or medical appointment"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <button
              type="submit"
              disabled={!activeBranchId || createLeaveMutation.isPending || leaveReason.trim().length < 3}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              <span>Submit Leave Request</span>
            </button>
          </form>

          {myLeaveRequests.length > 0 ? (
            <div className="mt-4 space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              {myLeaveRequests.slice(0, 4).map((lr) => (
                <div key={lr.id} className="flex items-center justify-between gap-2 text-[0.8125rem]">
                  <span className="tabular-nums">
                    {lr.leaveType} · {lr.startDate} → {lr.endDate}
                  </span>
                  <OpsStatusBadge
                    tone={
                      lr.status === 'approved' ? 'ready' : lr.status === 'rejected' ? 'danger' : 'preparing'
                    }
                    label={lr.status}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </SectionCard>
      </div>

      {/* Personal Attendance Log, Approved Timesheets, Tips & Shared Feedback */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="My Recent Attendance & Timesheets">
          {entries.length === 0 && myTimesheets.length === 0 ? (
            <EmptyState
              title="No Attendance Recorded Yet"
              message="Clock-ins and approved payroll-ready timesheets appear here."
            />
          ) : (
            <div className="space-y-3 text-[0.8125rem]">
              {entries.slice(0, 5).map((e) => (
                <div
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-semibold">
                      {e.branchName} · {e.localShiftDate}
                      {e.isOvernight ? ' (Overnight)' : ''}
                    </div>
                    <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      In {formatBranchIctTime(e.clockInAt)} · Out {formatBranchIctTime(e.clockOutAt)} ·{' '}
                      {formatDurationMinutes(e.totalWorkedMinutes)}
                    </div>
                  </div>
                  <OpsStatusBadge
                    tone={e.missedClockOutFlag ? 'danger' : e.status === 'clocked_out' ? 'ready' : 'preparing'}
                    label={e.missedClockOutFlag ? 'Missed Out' : e.status.replace(/_/g, ' ')}
                  />
                </div>
              ))}
              {myTimesheets.slice(0, 3).map((ts) => (
                <div
                  key={ts.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="tabular-nums">
                    <div className="font-semibold">
                      Timesheet {ts.periodStart}–{ts.periodEnd} (rev {ts.revisionNumber})
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>
                      Regular {formatDurationMinutes(ts.regularMinutes)} · OT{' '}
                      {formatDurationMinutes(ts.overtimeMinutes)} · Tips {formatMoney(ts.approvedTipCents)}
                    </div>
                  </div>
                  <OpsStatusBadge
                    tone={ts.status === 'exported' || ts.status === 'approved' ? 'ready' : 'preparing'}
                    label={ts.status.replace(/_/g, ' ')}
                  />
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="My Tips, Training & Shared Coaching">
          <div className="space-y-3 text-[0.8125rem]">
            {myTips.map((pool) => (
              <div
                key={pool.id}
                className="flex items-center justify-between rounded-xl border p-3"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="tabular-nums">
                  <div className="font-semibold">
                    {pool.branchName} · {pool.periodStart}–{pool.periodEnd}
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    Your Share: {formatMoney(pool.allocations[0]?.finalAllocatedCents ?? 0)} ({pool.status})
                  </div>
                </div>
                <OpsStatusBadge tone={pool.status === 'approved' ? 'ready' : 'preparing'} label={pool.status} />
              </div>
            ))}

            {(myTraining?.assignments ?? []).map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between gap-2 rounded-xl border p-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="font-semibold">{a.moduleTitle}</div>
                  <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {a.expiresAt ? `Expires ${a.expiresAt.slice(0, 10)}` : a.status}
                  </div>
                </div>
                {a.isExpired ? (
                  <OpsStatusBadge tone="danger" label="Expired" />
                ) : a.isExpiringSoon ? (
                  <OpsStatusBadge tone="preparing" label="Expiring Soon" />
                ) : (
                  <OpsStatusBadge tone={a.status === 'completed' ? 'ready' : 'neutral'} label={a.status} />
                )}
              </div>
            ))}

            {(myTraining?.sharedReviews ?? []).map((rev) => (
              <div
                key={rev.id}
                className="rounded-xl border p-3 space-y-2"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">Shared Coaching Note</span>
                  <OpsStatusBadge
                    tone={rev.acknowledgedByStaffAt ? 'ready' : 'accent'}
                    label={rev.acknowledgedByStaffAt ? 'Acknowledged' : 'New Feedback'}
                  />
                </div>
                <p>{rev.summary}</p>
                {!rev.acknowledgedByStaffAt ? (
                  <button
                    type="button"
                    onClick={() => ackReviewMutation.mutate(rev.id)}
                    className="min-h-[38px] rounded-xl px-3 text-[0.8125rem] font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
                  >
                    Acknowledge Coaching Feedback
                  </button>
                ) : null}
              </div>
            ))}

            {myTips.length === 0 &&
            (myTraining?.assignments.length ?? 0) === 0 &&
            (myTraining?.sharedReviews.length ?? 0) === 0 ? (
              <p style={{ color: 'var(--text-secondary)' }}>
                No personal tip pools, training assignments, or shared coaching notes yet.
              </p>
            ) : null}
          </div>
        </SectionCard>
      </div>

      {/* Shift Swap Dialog */}
      <ModalDialog
        open={Boolean(swapShift)}
        onOpenChange={(open) => {
          if (!open) setSwapShift(null);
        }}
        title="Request Shift Swap"
        description={
          swapShift
            ? `${swapShift.title} (${formatBranchIctTime(swapShift.startsAt)}) — Manager approval required.`
            : undefined
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createSwapMutation.mutate();
          }}
        >
          <div>
            <label
              htmlFor="swap-reason-input"
              className="mb-1 block text-[0.8125rem] font-semibold"
            >
              Reason for swap request
            </label>
            <input
              id="swap-reason-input"
              type="text"
              required
              minLength={3}
              value={swapReason}
              onChange={(e) => setSwapReason(e.target.value)}
              placeholder="Explain schedule conflict..."
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSwapShift(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createSwapMutation.isPending || swapReason.trim().length < 3}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Submit Request
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Paired Shared Branch Tablet Kiosk Dialog */}
      <ModalDialog
        open={kioskOpen}
        onOpenChange={setKioskOpen}
        title={t('ops.kiosk.paired_tablet')}
        description="Paired branch tablet kiosk: select staff or enter Short ID + masked PIN, or scan QR badge."
      >
        <BranchKioskPunchPanel
          active={kioskOpen}
          onSuccessComplete={() => {
            setKioskOpen(false);
            invalidateSelf();
          }}
          onCancel={() => setKioskOpen(false)}
        />
      </ModalDialog>
    </div>
  );
}
