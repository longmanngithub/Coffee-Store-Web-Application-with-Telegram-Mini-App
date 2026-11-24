import {
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  MapPin,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Truck,
  Wallet
} from 'lucide-react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DRIVER_EXPENSE_CATEGORIES,
  formatUsdCents,
  type DriverAvailabilityStatus,
  type DriverExpenseCategory
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { StaffDashboardSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';

export function StaffDriverWorkspacePage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();

  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [safetyBranchId, setSafetyBranchId] = useState('');
  const [brakesOk, setBrakesOk] = useState(true);
  const [lightsOk, setLightsOk] = useState(true);
  const [helmetOk, setHelmetOk] = useState(true);

  const [expCategory, setExpCategory] = useState<DriverExpenseCategory>('fuel');
  const [expAmountUsd, setExpAmountUsd] = useState('3.50');
  const [expDesc, setExpDesc] = useState('');
  const [expBranchId, setExpBranchId] = useState('');

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get()
  });

  const meQuery = useQuery({
    queryKey: ['driver-me'],
    queryFn: () => api.staffDriver.me(),
    staleTime: 0,
    refetchInterval: 20_000
  });

  const availabilityMutation = useMutation({
    mutationFn: (status: DriverAvailabilityStatus) => api.staffDriver.setAvailability(status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Availability updated');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update availability', 'error');
    }
  });

  const safetyMutation = useMutation({
    mutationFn: () => {
      const targetBranch =
        safetyBranchId ||
        meQuery.data?.vehicles[0]?.branchId ||
        storeQuery.data?.locations[0]?.id ||
        '';
      return api.staffDriver.submitSafetyCheck({
        branchId: targetBranch,
        vehicleId: meQuery.data?.vehicles[0]?.id ?? null,
        passed: brakesOk && lightsOk && helmetOk,
        checklist: { brakes: brakesOk, lights: lightsOk, helmet: helmetOk }
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Pre-shift safety check logged');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to log safety check', 'error');
    }
  });

  const advanceMutation = useMutation({
    mutationFn: ({
      assignmentId,
      status
    }: {
      assignmentId: string;
      status: 'collected' | 'en_route' | 'arrived';
    }) => api.staffDriver.updateJobStatus(assignmentId, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Job status updated');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update job status', 'error');
    }
  });

  const verifyPinMutation = useMutation({
    mutationFn: ({ assignmentId, pinCode }: { assignmentId: string; pinCode: string }) =>
      api.staffDriver.verifyPin(assignmentId, pinCode),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Delivery completed with customer PIN!');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Invalid or expired delivery PIN', 'error');
    }
  });

  const failedAttemptMutation = useMutation({
    mutationFn: ({
      assignmentId,
      reason,
      scheduleRedelivery
    }: {
      assignmentId: string;
      reason: string;
      scheduleRedelivery: boolean;
    }) => api.staffDriver.failedAttempt(assignmentId, { reason, scheduleRedelivery }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Failed attempt recorded');
    }
  });

  const returnMutation = useMutation({
    mutationFn: ({ assignmentId, reason }: { assignmentId: string; reason: string }) =>
      api.staffDriver.returnToBranch(assignmentId, {
        action: 'returned_to_branch',
        reason
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Returned to branch');
    }
  });

  const expenseMutation = useMutation({
    mutationFn: () => {
      const branchId =
        expBranchId ||
        meQuery.data?.vehicles[0]?.branchId ||
        storeQuery.data?.locations[0]?.id ||
        '';
      return api.staffDriver.submitExpense({
        branchId,
        vehicleId: meQuery.data?.vehicles[0]?.id ?? null,
        category: expCategory,
        amountCents: Math.max(1, Math.round(Number(expAmountUsd || '1') * 100)),
        currency: 'USD',
        expenseDate: new Date().toISOString().slice(0, 10),
        description: expDesc.trim()
      });
    },
    onSuccess: () => {
      setExpDesc('');
      showToast('Expense claim submitted for manager approval');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to submit expense', 'error');
    }
  });

  if (meQuery.isLoading) {
    return <StaffDashboardSkeleton />;
  }

  if (meQuery.error || !meQuery.data) {
    return (
      <ErrorBanner
        title="Driver Workspace Unavailable"
        message="You need an active Driver role membership (delivery.driver.access) to view your jobs."
      />
    );
  }

  const me = meQuery.data;
  const branches = storeQuery.data?.locations ?? [];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-[1.5rem] font-extrabold tracking-tight">
            {t('driver.workspace_title')} · {me.displayName}
          </h1>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Paired OwnTracks devices: {me.pairedDeviceCount} · Max concurrent jobs: {me.maxActiveJobs}
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void meQuery.refetch()}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Availability Switch */}
      <section className="surface-card rounded-2xl p-4 space-y-2.5">
        <div className="text-[0.8125rem] font-bold">{t('driver.availability_title')}</div>
        <div className="grid grid-cols-3 gap-2">
          {(['available', 'busy', 'offline'] as const).map((st) => {
            const active = me.availabilityStatus === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => availabilityMutation.mutate(st)}
                className="min-h-[44px] rounded-xl border text-[0.875rem] font-bold capitalize cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                }}
              >
                {st}
              </button>
            );
          })}
        </div>
      </section>

      {/* OwnTracks On-Duty Privacy & Offline PIN Reminder */}
      <section
        className="rounded-2xl border p-4 text-[0.8125rem] space-y-1.5"
        style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--accent-primary)' }}>
          <Smartphone className="h-4 w-4" aria-hidden="true" />
          <span>OwnTracks GPS Privacy &amp; Offline Handoff Guide</span>
        </div>
        <p style={{ color: 'var(--text-secondary)' }}>
          Enable OwnTracks HTTP reporting when starting active delivery runs, and pause monitoring as soon as your shift ends. If mobile GPS drops out, you can still update statuses and complete delivery using the customer&apos;s 6-digit PIN below.
        </p>
      </section>

      {/* Active Jobs */}
      <section className="space-y-3">
        <h2 className="font-display text-[1.125rem] font-bold">
          {t('driver.jobs_title')} ({me.jobs.length})
        </h2>

        {me.jobs.length === 0 ? (
          <div className="surface-card rounded-2xl p-5 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            No delivery jobs currently assigned to you.
          </div>
        ) : (
          me.jobs.map(({ assignment, order }) => {
            if (!assignment || !order) return null;
            const pinValue = pinInputs[assignment.id] ?? '';
            const isTerminal =
              assignment.status === 'delivered' || assignment.status === 'returned_to_branch';

            return (
              <div
                key={assignment.id}
                className="surface-card rounded-2xl border p-4 space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-ticket text-[1rem] font-extrabold">
                    #{order.orderNumber}
                  </span>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-bold uppercase"
                    style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                  >
                    {assignment.status.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="space-y-1 text-[0.875rem]">
                  <div className="font-semibold">
                    From {order.pickupLocationName ?? 'Branch'} →{' '}
                    {order.deliveryAddressSnapshot?.addressLine ?? 'Dropoff'}
                  </div>
                  {order.deliveryAddressSnapshot?.landmark ? (
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Landmark: {order.deliveryAddressSnapshot.landmark}
                    </div>
                  ) : null}
                  {order.deliveryAddressSnapshot?.deliveryInstructions ? (
                    <div className="text-[0.8125rem]" style={{ color: 'var(--signal-preparing)' }}>
                      Note: {order.deliveryAddressSnapshot.deliveryInstructions}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[0.8125rem]">
                    <span>
                      {order.pickupName} ({formatUsdCents(order.totalCents)})
                    </span>
                    {order.contactPhone ? (
                      <a
                        href={`tel:${order.contactPhone}`}
                        className="inline-flex items-center gap-1 font-bold underline"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{order.contactPhone}</span>
                      </a>
                    ) : null}
                  </div>
                </div>

                {!isTerminal ? (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-3 gap-2">
                      {(['collected', 'en_route', 'arrived'] as const).map((st) => (
                        <Button
                          key={st}
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            advanceMutation.mutate({ assignmentId: assignment.id, status: st })
                          }
                        >
                          {st.replace(/_/g, ' ')}
                        </Button>
                      ))}
                    </div>

                    {/* Customer 6-digit PIN Handoff */}
                    <div
                      className="rounded-xl border p-3 space-y-2"
                      style={{ borderColor: 'var(--accent-primary)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      <label className="flex items-center gap-1.5 text-[0.75rem] font-bold" style={{ color: 'var(--accent-primary)' }}>
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('driver.verify_pin_title')}</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={pinValue}
                          onChange={(e) =>
                            setPinInputs((prev) => ({
                              ...prev,
                              [assignment.id]: e.target.value.replace(/\D/g, '').slice(0, 6)
                            }))
                          }
                          placeholder="6-digit PIN"
                          className="font-mono-ticket min-h-[44px] flex-1 rounded-xl border px-3 text-[1rem] tracking-widest"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                        />
                        <Button
                          disabled={pinValue.length !== 6}
                          loading={verifyPinMutation.isPending}
                          onClick={() =>
                            verifyPinMutation.mutate({
                              assignmentId: assignment.id,
                              pinCode: pinValue
                            })
                          }
                        >
                          {t('driver.verify_pin_btn')}
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const reason = window.prompt('Failed delivery attempt reason:', 'Customer not answering phone');
                          if (reason) {
                            failedAttemptMutation.mutate({
                              assignmentId: assignment.id,
                              reason,
                              scheduleRedelivery: true
                            });
                          }
                        }}
                      >
                        Failed Attempt
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          const reason = window.prompt('Return-to-branch reason:', 'Customer unreachable');
                          if (reason) {
                            returnMutation.mutate({ assignmentId: assignment.id, reason });
                          }
                        }}
                      >
                        Return to Branch
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </section>

      {/* Pre-Shift Safety Check */}
      <section className="surface-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            <ShieldCheck className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <span>{t('driver.safety_title')}</span>
          </div>
          {me.latestSafetyCheck ? (
            <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--accent-primary)' }}>
              {me.latestSafetyCheck.passed ? 'Passed Today' : 'Failed Today'}
            </span>
          ) : null}
        </div>
        {branches.length > 0 ? (
          <select
            value={safetyBranchId || branches[0]?.id || ''}
            onChange={(e) => setSafetyBranchId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : null}
        <div className="flex flex-wrap gap-4 text-[0.875rem]">
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={brakesOk} onChange={(e) => setBrakesOk(e.target.checked)} />
            <span>Brakes &amp; Tires OK</span>
          </label>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={lightsOk} onChange={(e) => setLightsOk(e.target.checked)} />
            <span>Headlight &amp; Signals OK</span>
          </label>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={helmetOk} onChange={(e) => setHelmetOk(e.target.checked)} />
            <span>Helmet &amp; Insulated Bag Ready</span>
          </label>
        </div>
        <Button loading={safetyMutation.isPending} onClick={() => safetyMutation.mutate()}>
          Submit Pre-Shift Check
        </Button>
      </section>

      {/* Expense Reimbursement Request */}
      <section className="surface-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 font-bold">
          <Wallet className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <span>{t('driver.expense_title')}</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            value={expCategory}
            onChange={(e) => setExpCategory(e.target.value as DriverExpenseCategory)}
            className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            {DRIVER_EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <input
            type="number"
            step="0.25"
            value={expAmountUsd}
            onChange={(e) => setExpAmountUsd(e.target.value)}
            placeholder="Amount USD"
            className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          />
          <select
            value={expBranchId || branches[0]?.id || ''}
            onChange={(e) => setExpBranchId(e.target.value)}
            className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <input
          type="text"
          value={expDesc}
          onChange={(e) => setExpDesc(e.target.value)}
          placeholder="Description (e.g. Gasoline refill at PTT Toul Kork)"
          className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        />
        <Button
          disabled={expDesc.trim().length < 3}
          loading={expenseMutation.isPending}
          onClick={() => expenseMutation.mutate()}
        >
          Submit Expense for Review
        </Button>
      </section>
    </div>
  );
}
