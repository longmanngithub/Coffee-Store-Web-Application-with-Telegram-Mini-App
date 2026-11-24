import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarPlus,
  Edit3,
  KeyRound,
  QrCode,
  RefreshCw,
  Send,
  ShieldOff,
  TabletSmartphone
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  KDS_STATION_CODES,
  type KdsStationCode,
  type SchedulingConflictShiftSummaryDto,
  type StaffShiftDto
} from '@coffee/shared';
import { SectionCard } from '../../../design-system/Feedback.js';
import { ModalDialog } from '../../../design-system/ModalDialog.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { ApiClientError, api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import {
  OpsStatusBadge,
  formatBranchIctTime,
  formatDurationMinutes,
  formatOpsError,
  getTodayIctDate,
  ictLocalInputToIso
} from './opsShared.js';

export const PAIRED_KIOSK_STORAGE_KEY = 'kampot_branch_kiosk_token';

export function SchedulesTab({ activeBranchId }: { activeBranchId: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const today = getTodayIctDate();
  const [membershipId, setMembershipId] = useState('');
  const [title, setTitle] = useState('Morning Barista Shift');
  const [stationCode, setStationCode] = useState<KdsStationCode | ''>('espresso_bar');
  const [startsLocal, setStartsLocal] = useState(`${today}T07:00`);
  const [endsLocal, setEndsLocal] = useState(`${today}T15:00`);
  const [publishNow, setPublishNow] = useState(true);

  const rosterQuery = useQuery({
    queryKey: ['staff-ops-roster', activeBranchId],
    queryFn: () => api.staffOps.listRoster(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const shiftsQuery = useQuery({
    queryKey: ['staff-ops-shifts', activeBranchId],
    queryFn: () => api.staffOps.listShifts({ branchId: activeBranchId }),
    enabled: Boolean(activeBranchId)
  });
  const leaveQuery = useQuery({
    queryKey: ['staff-ops-leave', activeBranchId],
    queryFn: () => api.staffOps.listLeaveRequests(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const swapsQuery = useQuery({
    queryKey: ['staff-ops-swaps', activeBranchId],
    queryFn: () => api.staffOps.listShiftSwaps(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const terminalsQuery = useQuery({
    queryKey: ['staff-ops-kiosk-terminals', activeBranchId],
    queryFn: () => api.staffOps.listKioskTerminals(activeBranchId),
    enabled: Boolean(activeBranchId)
  });

  const roster = rosterQuery.data?.roster ?? [];
  const shifts = shiftsQuery.data?.shifts ?? [];
  const leaveRequests = leaveQuery.data?.leaveRequests ?? [];
  const swaps = swapsQuery.data?.shiftSwaps ?? [];
  const terminals = terminalsQuery.data?.terminals ?? [];

  const effectiveMemberId = membershipId || roster[0]?.membershipId || '';

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-shifts'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-my-schedule'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-leave'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-swaps'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-kiosk-terminals'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-roster'] });
  };

  const createShiftMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createShift({
        branchId: activeBranchId,
        membershipId: effectiveMemberId,
        stationCode: stationCode || null,
        title: title.trim(),
        startsAt: ictLocalInputToIso(startsLocal),
        endsAt: ictLocalInputToIso(endsLocal),
        expectedBreakMinutes: 30,
        publishImmediately: publishNow
      }),
    onSuccess: (res) => {
      showToast(`Created shift "${res.shift.title}" (${res.shift.status}).`);
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const draftShiftIds = shifts.filter((s) => s.status === 'draft').map((s) => s.id);
  const publishDraftsMutation = useMutation({
    mutationFn: () =>
      api.staffOps.publishShifts({ branchId: activeBranchId, shiftIds: draftShiftIds }),
    onSuccess: (res) => {
      showToast(`Published ${res.publishedCount} draft shift(s).`);
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Shift Edit / Reassign / Cancel modal
  const [editingShift, setEditingShift] = useState<StaffShiftDto | null>(null);
  const [editMemberId, setEditMemberId] = useState('');
  const [editStatus, setEditStatus] = useState<'draft' | 'published' | 'canceled'>('published');

  const updateShiftMutation = useMutation({
    mutationFn: () =>
      api.staffOps.updateShift(editingShift!.id, {
        membershipId: editMemberId || editingShift!.membershipId,
        status: editStatus
      }),
    onSuccess: () => {
      showToast('Shift updated cleanly.');
      setEditingShift(null);
      setLeaveConflictShifts([]);
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const [leaveConflictShifts, setLeaveConflictShifts] = useState<
    SchedulingConflictShiftSummaryDto[]
  >([]);

  const decideLeaveMutation = useMutation({
    mutationFn: (p: { id: string; decision: 'approve' | 'reject' }) =>
      api.staffOps.decideLeaveRequest(p.id, { decision: p.decision }),
    onSuccess: (_, p) => {
      setLeaveConflictShifts([]);
      showToast(`Leave request ${p.decision}d.`);
      invalidateAll();
    },
    onError: (err) => {
      if (
        err instanceof ApiClientError &&
        err.code === 'LEAVE_OVERLAP_REQUIRES_SHIFT_RESOLUTION' &&
        Array.isArray(err.details?.affectedShifts)
      ) {
        setLeaveConflictShifts(
          err.details.affectedShifts as SchedulingConflictShiftSummaryDto[]
        );
      }
      showToast(formatOpsError(err), 'error');
    }
  });

  const decideSwapMutation = useMutation({
    mutationFn: (p: { id: string; decision: 'approve' | 'reject' }) =>
      api.staffOps.decideShiftSwap(p.id, { decision: p.decision }),
    onSuccess: (_, p) => {
      showToast(`Shift swap ${p.decision}d.`);
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Kiosk Terminal & Credential Provisioning
  const [termCode, setTermCode] = useState('KSK-BAR-1');
  const [termName, setTermName] = useState('Front Counter Kiosk');
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [credMemberId, setCredMemberId] = useState('');
  const [newPin, setNewPin] = useState('');
  const [shortCodeInput, setShortCodeInput] = useState('');
  const [revealedQr, setRevealedQr] = useState<string | null>(null);

  const createTerminalMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createKioskTerminal({
        branchId: activeBranchId,
        terminalCode: termCode.trim(),
        name: termName.trim()
      }),
    onSuccess: (res) => {
      setRevealedToken(res.terminalToken);
      showToast(`Provisioned kiosk terminal ${res.terminal.terminalCode}.`);
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const rotateTerminalMutation = useMutation({
    mutationFn: (terminalId: string) => api.staffOps.rotateKioskTerminal(terminalId),
    onSuccess: (res) => {
      setRevealedToken(res.terminalToken);
      showToast('Kiosk terminal token rotated; previous token invalidated.');
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const revokeTerminalMutation = useMutation({
    mutationFn: (terminalId: string) => api.staffOps.revokeKioskTerminal(terminalId),
    onSuccess: () => {
      showToast('Kiosk terminal revoked.');
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const saveCredMutation = useMutation({
    mutationFn: (opts?: { revokeQr?: boolean }) =>
      api.staffOps.setKioskCredentials(credMemberId || effectiveMemberId, {
        pin: newPin.trim() || undefined,
        staffShortCode: shortCodeInput.trim() ? shortCodeInput.trim().toUpperCase() : undefined,
        rotateQrBadge: opts?.revokeQr ? false : true,
        revokeQrBadge: Boolean(opts?.revokeQr)
      }),
    onSuccess: (res, opts) => {
      setRevealedQr(res.qrBadgeToken ?? null);
      setNewPin('');
      showToast(
        opts?.revokeQr
          ? 'Revoked staff QR badge credential.'
          : 'Updated staff kiosk PIN, short code & QR badge token.'
      );
      invalidateAll();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const pairCurrentTablet = (token: string) => {
    try {
      window.localStorage.setItem(PAIRED_KIOSK_STORAGE_KEY, token);
      showToast('Paired this browser tablet for shared branch kiosk punches.');
    } catch {
      showToast('Could not save kiosk pairing token in browser storage.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Create & Publish Shift */}
      <SectionCard title="Assign & Publish Branch Shift (Asia/Phnom_Penh)">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createShiftMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="shift-staff-select" className="mb-1 block text-[0.75rem] font-semibold">
                Staff Member
              </label>
              <select
                id="shift-staff-select"
                value={effectiveMemberId}
                onChange={(e) => setMembershipId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {roster.map((m) => (
                  <option key={m.membershipId} value={m.membershipId}>
                    {m.displayName} ({m.roleKey})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="shift-title-input" className="mb-1 block text-[0.75rem] font-semibold">
                Shift Title
              </label>
              <input
                id="shift-title-input"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div>
              <label htmlFor="shift-station-select" className="mb-1 block text-[0.75rem] font-semibold">
                Station
              </label>
              <select
                id="shift-station-select"
                value={stationCode}
                onChange={(e) => setStationCode(e.target.value as KdsStationCode | '')}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <option value="">General Branch Floor</option>
                {KDS_STATION_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="shift-starts-input" className="mb-1 block text-[0.75rem] font-semibold">
                Starts (ICT)
              </label>
              <input
                id="shift-starts-input"
                type="datetime-local"
                required
                value={startsLocal}
                onChange={(e) => setStartsLocal(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div>
              <label htmlFor="shift-ends-input" className="mb-1 block text-[0.75rem] font-semibold">
                Ends (ICT — overnight supported)
              </label>
              <input
                id="shift-ends-input"
                type="datetime-local"
                required
                value={endsLocal}
                onChange={(e) => setEndsLocal(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex min-h-[44px] items-center gap-2 text-[0.875rem] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={publishNow}
                  onChange={(e) => setPublishNow(e.target.checked)}
                />
                <span>Publish immediately</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={createShiftMutation.isPending || !effectiveMemberId}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              <span>Create Shift</span>
            </button>
            <button
              type="button"
              disabled={publishDraftsMutation.isPending || draftShiftIds.length === 0}
              onClick={() => publishDraftsMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>
                {t('ops.publish_shifts')} ({draftShiftIds.length})
              </span>
            </button>
          </div>
        </form>

        {/* Branch Roster Shift List */}
        <div className="space-y-2 pt-2">
          {shifts.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>{s.staffName}</span>
                  <span>· {s.title}</span>
                  {s.isOvernight ? <OpsStatusBadge tone="accent" label="Overnight" /> : null}
                </div>
                <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {formatBranchIctTime(s.startsAt)} – {formatBranchIctTime(s.endsAt)} (
                  {formatDurationMinutes(s.scheduledMinutes)})
                </div>
              </div>
              <div className="flex items-center gap-2">
                <OpsStatusBadge
                  tone={s.status === 'published' ? 'ready' : s.status === 'canceled' ? 'danger' : 'preparing'}
                  label={s.status}
                />
                {s.status !== 'canceled' && s.status !== 'completed' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingShift(s);
                      setEditMemberId(s.membershipId);
                      setEditStatus('published');
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reassign / Edit</span>
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Leave Conflict Warning Banner */}
      {leaveConflictShifts.length > 0 ? (
        <div
          role="alert"
          className="rounded-3xl border p-4 space-y-2 text-[0.8125rem]"
          style={{
            borderColor: 'var(--signal-danger)',
            backgroundColor: 'var(--signal-danger-bg)'
          }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>Leave approval blocked by {leaveConflictShifts.length} conflicting shift(s):</span>
          </div>
          {leaveConflictShifts.map((cs) => (
            <div
              key={cs.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            >
              <span>
                <strong>{cs.title}</strong> ({cs.branchName}) · {cs.localShiftDate}..{cs.endLocalShiftDate} ({cs.status})
              </span>
              <button
                type="button"
                onClick={() => {
                  const full = shifts.find((x) => x.id === cs.id);
                  if (full) {
                    setEditingShift(full);
                    setEditMemberId(full.membershipId);
                    setEditStatus('canceled');
                  }
                }}
                className="min-h-[36px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Resolve Conflict
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Leave & Swap Approvals */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Leave Requests">
          {leaveRequests.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No leave requests for this branch.
            </p>
          ) : (
            <div className="space-y-2.5">
              {leaveRequests.map((lr) => (
                <div
                  key={lr.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-semibold">
                      {lr.staffName} · {lr.leaveType}
                    </div>
                    <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {lr.startDate} → {lr.endDate} · {lr.reason}
                    </div>
                  </div>
                  {lr.status === 'pending' ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => decideLeaveMutation.mutate({ id: lr.id, decision: 'approve' })}
                        className="min-h-[44px] rounded-xl px-3 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => decideLeaveMutation.mutate({ id: lr.id, decision: 'reject' })}
                        className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <OpsStatusBadge
                      tone={lr.status === 'approved' ? 'ready' : 'danger'}
                      label={lr.status}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Shift Swap Requests">
          {swaps.length === 0 ? (
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No shift swap requests yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {swaps.map((sw) => (
                <div
                  key={sw.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-semibold">
                      {sw.requesterName} {sw.targetName ? `→ ${sw.targetName}` : ''} · {sw.shiftTitle}
                    </div>
                    <div style={{ color: 'var(--text-secondary)' }}>{sw.reason}</div>
                  </div>
                  {sw.status === 'pending_manager_approval' ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => decideSwapMutation.mutate({ id: sw.id, decision: 'approve' })}
                        className="min-h-[44px] rounded-xl px-3 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                      >
                        Approve Swap
                      </button>
                      <button
                        type="button"
                        onClick={() => decideSwapMutation.mutate({ id: sw.id, decision: 'reject' })}
                        className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <OpsStatusBadge
                      tone={sw.status === 'approved' ? 'ready' : 'danger'}
                      label={sw.status}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Kiosk Terminals & Staff Credentials */}
      <SectionCard title="Branch Kiosk Terminals & Staff PIN/QR Credentials">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Kiosk Terminal Code"
                value={termCode}
                onChange={(e) => setTermCode(e.target.value)}
                placeholder="KSK-BAR-1"
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <input
                type="text"
                aria-label="Kiosk Terminal Name"
                value={termName}
                onChange={(e) => setTermName(e.target.value)}
                placeholder="Front Counter Kiosk"
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <button
              type="button"
              onClick={() => createTerminalMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              <span>Provision Terminal Token</span>
            </button>
            {revealedToken ? (
              <div
                className="rounded-xl border p-3 text-[0.8125rem] space-y-2"
                style={{
                  borderColor: 'var(--signal-ready)',
                  backgroundColor: 'var(--signal-ready-bg)'
                }}
              >
                <div className="font-semibold">One-Time Kiosk Token (copy or pair tablet once):</div>
                <code className="block break-all font-mono text-[0.75rem]">{revealedToken}</code>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => pairCurrentTablet(revealedToken)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-[0.75rem] font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
                  >
                    <TabletSmartphone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('ops.kiosk.pair_once')}</span>
                  </button>
                  <Link
                    to="/staff/kiosk"
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-[0.75rem] font-semibold"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('ops.kiosk.open_dedicated')}</span>
                  </Link>
                </div>
              </div>
            ) : null}
            <div className="space-y-1.5 text-[0.8125rem]">
              {terminals.map((term) => (
                <div
                  key={term.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span>
                    <strong>{term.terminalCode}</strong> · {term.name}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <OpsStatusBadge
                      tone={term.isActive ? 'ready' : 'danger'}
                      label={term.isActive ? 'Active' : 'Revoked'}
                    />
                    {term.isActive ? (
                      <>
                        <button
                          type="button"
                          onClick={() => rotateTerminalMutation.mutate(term.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2 text-[0.75rem] font-semibold cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          <span>Rotate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => revokeTerminalMutation.mutate(term.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2 text-[0.75rem] font-semibold cursor-pointer"
                          style={{ borderColor: 'var(--signal-danger)', color: 'var(--signal-danger)' }}
                        >
                          <ShieldOff className="h-3 w-3" aria-hidden="true" />
                          <span>Revoke</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <select
              aria-label="Staff member for kiosk PIN or QR"
              value={credMemberId || effectiveMemberId}
              onChange={(e) => setCredMemberId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {roster.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.displayName} {m.staffShortCode ? `[${m.staffShortCode}]` : ''} (PIN:{' '}
                  {m.hasKioskPin ? 'Set' : 'Unset'})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Staff Short Code"
                value={shortCodeInput}
                onChange={(e) => setShortCodeInput(e.target.value)}
                placeholder="Short ID (e.g. KC-01)"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] uppercase"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <input
                type="password"
                inputMode="numeric"
                aria-label="New 4 to 8 digit kiosk PIN"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="4–8 digit PIN"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => saveCredMutation.mutate({ revokeQr: false })}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>Save PIN / Short ID &amp; Issue QR</span>
              </button>
              <button
                type="button"
                onClick={() => saveCredMutation.mutate({ revokeQr: true })}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--signal-danger)', color: 'var(--signal-danger)' }}
              >
                <ShieldOff className="h-4 w-4" aria-hidden="true" />
                <span>Revoke QR Badge</span>
              </button>
            </div>
            {revealedQr ? (
              <div
                className="rounded-xl border p-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="font-semibold">Issued Staff QR Token (copy or encode to badge):</div>
                <code className="break-all font-mono text-[0.75rem]">{revealedQr}</code>
              </div>
            ) : null}
          </div>
        </div>
      </SectionCard>

      {/* Edit / Reassign / Cancel Shift Modal */}
      <ModalDialog
        open={Boolean(editingShift)}
        onOpenChange={(open) => {
          if (!open) setEditingShift(null);
        }}
        title="Reassign or Cancel Shift"
        description={
          editingShift
            ? `${editingShift.title} (${formatBranchIctTime(editingShift.startsAt)})`
            : undefined
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            updateShiftMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="edit-shift-member" className="mb-1 block text-[0.8125rem] font-semibold">
              Assignee
            </label>
            <select
              id="edit-shift-member"
              value={editMemberId}
              onChange={(e) => setEditMemberId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {roster.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.displayName} ({m.roleKey})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="edit-shift-status" className="mb-1 block text-[0.8125rem] font-semibold">
              Shift Status
            </label>
            <select
              id="edit-shift-status"
              value={editStatus}
              onChange={(e) =>
                setEditStatus(e.target.value as 'draft' | 'published' | 'canceled')
              }
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <option value="published">published</option>
              <option value="draft">draft</option>
              <option value="canceled">canceled</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingShift(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={updateShiftMutation.isPending}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Save Shift Changes
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
