import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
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
  type DeliveryAssignmentStatus,
  type DriverAvailabilityStatus,
  type DriverExpenseCategory
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffDriverWorkspaceSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';

const JOB_STEPS: Array<{ key: 'assigned' | 'collected' | 'en_route' | 'arrived'; label: string }> = [
  { key: 'assigned', label: 'Assigned' },
  { key: 'collected', label: 'Collected' },
  { key: 'en_route', label: 'En Route' },
  { key: 'arrived', label: 'Arrived' }
];

function getStepIndex(status: DeliveryAssignmentStatus): number {
  switch (status) {
    case 'collected':
      return 1;
    case 'en_route':
      return 2;
    case 'arrived':
    case 'delivered':
      return 3;
    default:
      return 0;
  }
}

function getNextPrimaryStep(
  status: DeliveryAssignmentStatus
): { nextStatus: 'collected' | 'en_route' | 'arrived'; label: string } | null {
  switch (status) {
    case 'assigned':
    case 'redelivery_scheduled':
      return { nextStatus: 'collected', label: 'Mark Collected from Branch' };
    case 'collected':
      return { nextStatus: 'en_route', label: 'Start Route · En Route' };
    case 'en_route':
      return { nextStatus: 'arrived', label: 'Mark Arrived at Dropoff' };
    default:
      return null;
  }
}

export function StaffDriverWorkspacePage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();

  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [codConfirmedByAssignment, setCodConfirmedByAssignment] = useState<Record<string, boolean>>({});
  const [safetyBranchId, setSafetyBranchId] = useState('');
  const [brakesOk, setBrakesOk] = useState(true);
  const [lightsOk, setLightsOk] = useState(true);
  const [helmetOk, setHelmetOk] = useState(true);

  const [expCategory, setExpCategory] = useState<DriverExpenseCategory>('fuel');
  const [expAmountUsd, setExpAmountUsd] = useState('3.50');
  const [expDesc, setExpDesc] = useState('');
  const [expBranchId, setExpBranchId] = useState('');

  const [reasonModal, setReasonModal] = useState<{
    mode: 'failed' | 'return';
    assignmentId: string;
    orderNumber: string;
    reason: string;
    scheduleRedelivery: boolean;
  } | null>(null);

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
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update availability',
        'error'
      );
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
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to save safety check',
        'error'
      );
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
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update status', 'error');
    }
  });

  const verifyPinMutation = useMutation({
    mutationFn: ({
      assignmentId,
      pinCode,
      codCollectedConfirmed,
      codCollectedAmountCents
    }: {
      assignmentId: string;
      pinCode: string;
      codCollectedConfirmed?: boolean;
      codCollectedAmountCents?: number;
    }) =>
      api.staffDriver.verifyPin(
        assignmentId,
        pinCode,
        undefined,
        codCollectedConfirmed,
        codCollectedAmountCents
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['driver-me'] });
      showToast('Delivery completed with customer PIN!');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'PIN verification failed',
        'error'
      );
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
      setReasonModal(null);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to log attempt', 'error');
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
      showToast('Order marked returned to branch');
      setReasonModal(null);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to return order', 'error');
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
      showToast('Expense reimbursement submitted');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to submit expense', 'error');
    }
  });

  if (meQuery.isLoading) {
    return <StaffDriverWorkspaceSkeleton />;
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
    <div className="w-full space-y-6">
      {/* Top Status Bar & Availability Segmented Control */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            {t('driver.workspace_title')} · {me.displayName}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
              style={{
                backgroundColor: me.pairedDeviceCount > 0 ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                color: me.pairedDeviceCount > 0 ? 'var(--accent-primary)' : 'var(--text-secondary)'
              }}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {me.pairedDeviceCount} GPS {me.pairedDeviceCount === 1 ? 'device' : 'devices'}
              </span>
            </span>
            <span>·</span>
            <span>Max concurrent jobs: {me.maxActiveJobs}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="radiogroup"
            aria-label={t('driver.availability_title')}
            className="grid grid-cols-3 rounded-full border p-1"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            {(['available', 'busy', 'offline'] as const).map((st) => {
              const active = me.availabilityStatus === st;
              return (
                <button
                  key={st}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => availabilityMutation.mutate(st)}
                  className="min-h-[38px] rounded-full px-4 text-[0.8125rem] font-bold capitalize transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                    color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  {st}
                </button>
              );
            })}
          </div>

          <Button size="sm" variant="secondary" className="min-h-[46px]" onClick={() => void meQuery.refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {/* Main Responsive Workspace Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Primary Column: Active Delivery Runs */}
        <section className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[1.1875rem] font-bold">
              {t('driver.jobs_title')} ({me.jobs.length})
            </h2>
          </div>

          {me.jobs.length === 0 ? (
            <div
              className="surface-card flex flex-col items-center justify-center gap-2 rounded-3xl border p-10 text-center"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <Truck className="h-8 w-8 opacity-60" aria-hidden="true" />
              <p className="text-[0.9375rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                No active deliveries right now
              </p>
              <p className="text-[0.8125rem]">
                Set your status to Available and complete your safety check to receive runs.
              </p>
            </div>
          ) : (
            me.jobs.map(({ assignment, order }) => {
              if (!assignment || !order) return null;
              const pinValue = pinInputs[assignment.id] ?? '';
              const isTerminal =
                assignment.status === 'delivered' || assignment.status === 'returned_to_branch';
              const stepIdx = getStepIndex(assignment.status);
              const nextPrimary = getNextPrimaryStep(assignment.status);
              const dropoff = order.deliveryAddressSnapshot;
              const mapsUrl =
                dropoff?.latitude != null && dropoff?.longitude != null
                  ? `https://www.google.com/maps/search/?api=1&query=${dropoff.latitude},${dropoff.longitude}`
                  : dropoff?.addressLine
                    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dropoff.addressLine)}`
                    : null;

              return (
                <article
                  key={assignment.id}
                  className="surface-card space-y-4 rounded-3xl border p-5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {/* Order Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-ticket text-[1.125rem] font-extrabold">
                        #{order.orderNumber}
                      </span>
                      <span
                        className="rounded-full px-3 py-0.5 text-[0.75rem] font-bold uppercase tracking-wide"
                        style={{
                          backgroundColor: 'var(--accent-tint)',
                          color: 'var(--accent-primary)'
                        }}
                      >
                        {assignment.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <span
                      className="tabular-nums text-[1rem] font-extrabold"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(order.totalCents)}
                    </span>
                  </div>

                  {/* 4-Step Visual Progress Stepper */}
                  <div className="grid grid-cols-4 gap-1.5" aria-label="Delivery progress">
                    {JOB_STEPS.map((st, idx) => {
                      const reached = idx <= stepIdx;
                      return (
                        <div key={st.key} className="space-y-1">
                          <div
                            className="h-1.5 w-full rounded-full transition-colors"
                            style={{
                              backgroundColor: reached
                                ? 'var(--accent-primary)'
                                : 'var(--bg-subtle)'
                            }}
                          />
                          <div
                            className="truncate text-[0.6875rem] font-semibold"
                            style={{
                              color: reached ? 'var(--accent-primary)' : 'var(--text-secondary)'
                            }}
                          >
                            {st.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Route Card */}
                  <div
                    className="space-y-2 rounded-2xl border p-3.5 text-[0.875rem]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  >
                    <div className="flex items-start gap-2.5">
                      <MapPin
                        className="mt-0.5 h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-primary)' }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                          From {order.pickupLocationName ?? 'Branch'}
                        </div>
                        <div className="font-bold">
                          {dropoff?.addressLine ?? 'Dropoff Address'}
                        </div>
                        {dropoff?.landmark ? (
                          <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                            Landmark: {dropoff.landmark}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {dropoff?.deliveryInstructions ? (
                      <div
                        className="rounded-xl px-3 py-2 text-[0.8125rem] font-medium"
                        style={{
                          backgroundColor: 'var(--signal-preparing-bg)',
                          color: 'var(--signal-preparing)'
                        }}
                      >
                        Note: {dropoff.deliveryInstructions}
                      </div>
                    ) : null}

                    {/* Quick Customer Call + Maps Action Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[0.8125rem] font-semibold">
                        {order.pickupName}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {order.contactPhone ? (
                          <a
                            href={`tel:${order.contactPhone}`}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] font-bold"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--accent-primary)'
                            }}
                          >
                            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Call Customer</span>
                          </a>
                        ) : null}
                        {mapsUrl ? (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] font-bold"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Navigate</span>
                            <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {!isTerminal ? (
                    <div className="space-y-3 pt-1">
                      {/* Bold Touch-First Next Step CTA */}
                      {nextPrimary ? (
                        <Button
                          className="min-h-[52px] w-full rounded-2xl text-[0.9375rem] font-bold"
                          loading={advanceMutation.isPending}
                          onClick={() =>
                            advanceMutation.mutate({
                              assignmentId: assignment.id,
                              status: nextPrimary.nextStatus
                            })
                          }
                        >
                          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                          <span>{nextPrimary.label}</span>
                        </Button>
                      ) : null}

                      {/* Manual Status Pills (fallback jump) */}
                      <div className="grid grid-cols-3 gap-2">
                        {(['collected', 'en_route', 'arrived'] as const).map((st) => (
                          <Button
                            key={st}
                            size="sm"
                            variant="secondary"
                            className="min-h-[40px] capitalize"
                            onClick={() =>
                              advanceMutation.mutate({ assignmentId: assignment.id, status: st })
                            }
                          >
                            {st.replace(/_/g, ' ')}
                          </Button>
                        ))}
                      </div>

                      {/* Tactile 6-Digit PIN Handoff */}
                      <div
                        className="rounded-2xl border-2 p-4 space-y-2.5"
                        style={{
                          borderColor: 'var(--accent-primary)',
                          backgroundColor: 'var(--bg-canvas)'
                        }}
                      >
                        <label
                          htmlFor={`pin-${assignment.id}`}
                          className="flex items-center gap-1.5 text-[0.8125rem] font-bold"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <KeyRound className="h-4 w-4" aria-hidden="true" />
                          <span>{t('driver.verify_pin_title')}</span>
                        </label>
                        {order.isCod ? (
                          <div
                            className="space-y-2 rounded-xl border p-3"
                            style={{
                              borderColor: 'var(--signal-preparing)',
                              backgroundColor: 'var(--signal-preparing-bg)'
                            }}
                          >
                            <div className="text-[0.8125rem] font-bold">
                              Cash on Delivery: Collect {formatUsdCents(order.totalCents)} from customer
                            </div>
                            <Checkbox
                              checked={Boolean(codConfirmedByAssignment[assignment.id])}
                              onChange={(checked) =>
                                setCodConfirmedByAssignment((prev) => ({
                                  ...prev,
                                  [assignment.id]: checked
                                }))
                              }
                              label={`I have collected ${formatUsdCents(order.totalCents)} cash from the customer`}
                            />
                          </div>
                        ) : null}

                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            id={`pin-${assignment.id}`}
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
                            placeholder="000000"
                            className="font-mono-ticket min-h-[48px] flex-1 rounded-xl border px-3 text-center text-[1.25rem] font-extrabold tracking-[0.35em]"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-surface)'
                            }}
                          />
                          <Button
                            className="min-h-[48px] px-5"
                            disabled={
                              pinValue.length !== 6 ||
                              (Boolean(order.isCod) && !codConfirmedByAssignment[assignment.id])
                            }
                            loading={verifyPinMutation.isPending}
                            onClick={() =>
                              verifyPinMutation.mutate({
                                assignmentId: assignment.id,
                                pinCode: pinValue,
                                ...(order.isCod
                                  ? {
                                      codCollectedConfirmed: true,
                                      codCollectedAmountCents: order.totalCents
                                    }
                                  : {})
                              })
                            }
                          >
                            {t('driver.verify_pin_btn')}
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-[40px]"
                          onClick={() =>
                            setReasonModal({
                              mode: 'failed',
                              assignmentId: assignment.id,
                              orderNumber: order.orderNumber,
                              reason: 'Customer not answering phone',
                              scheduleRedelivery: true
                            })
                          }
                        >
                          Failed Attempt
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="min-h-[40px]"
                          onClick={() =>
                            setReasonModal({
                              mode: 'return',
                              assignmentId: assignment.id,
                              orderNumber: order.orderNumber,
                              reason: 'Customer unreachable',
                              scheduleRedelivery: false
                            })
                          }
                        >
                          Return to Branch
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </section>

        {/* Secondary Rail: Safety Check, Expense Claims & Privacy Note */}
        <aside className="space-y-5 lg:col-span-5">
          {/* Pre-Shift Safety Check */}
          <section
            className="surface-card space-y-3.5 rounded-3xl border p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                <ShieldCheck className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <span>{t('driver.safety_title')}</span>
              </div>
              {me.latestSafetyCheck ? (
                <span
                  className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                  style={{
                    backgroundColor: me.latestSafetyCheck.passed
                      ? 'var(--signal-ready-bg)'
                      : 'var(--signal-danger-bg)',
                    color: me.latestSafetyCheck.passed
                      ? 'var(--signal-ready)'
                      : 'var(--signal-danger)'
                  }}
                >
                  {me.latestSafetyCheck.passed ? 'Passed Today' : 'Failed Today'}
                </span>
              ) : null}
            </div>
            {branches.length > 0 ? (
              <AnimatedSelect
                searchable
                aria-label="Select branch for safety check"
                value={safetyBranchId || branches[0]?.id || ''}
                onChange={setSafetyBranchId}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
              />
            ) : null}
            <div className="space-y-2.5 text-[0.875rem]">
              <Checkbox checked={brakesOk} onChange={setBrakesOk} label="Brakes & Tires OK" />
              <Checkbox checked={lightsOk} onChange={setLightsOk} label="Headlight & Signals OK" />
              <Checkbox checked={helmetOk} onChange={setHelmetOk} label="Helmet & Insulated Bag Ready" />
            </div>
            <Button
              className="w-full min-h-[44px]"
              loading={safetyMutation.isPending}
              onClick={() => safetyMutation.mutate()}
            >
              Submit Pre-Shift Check
            </Button>
          </section>

          {/* Expense Reimbursement Request */}
          <section
            className="surface-card space-y-3.5 rounded-3xl border p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2 font-bold">
              <Wallet className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <span>{t('driver.expense_title')}</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <AnimatedSelect
                aria-label="Expense category"
                value={expCategory}
                onChange={(v) => setExpCategory(v as DriverExpenseCategory)}
                options={DRIVER_EXPENSE_CATEGORIES.map((c) => ({
                  value: c,
                  label: c.replace(/_/g, ' ')
                }))}
              />
              <input
                type="number"
                step="0.25"
                value={expAmountUsd}
                onChange={(e) => setExpAmountUsd(e.target.value)}
                placeholder="Amount USD"
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <AnimatedSelect
              searchable
              aria-label="Select branch for expense"
              value={expBranchId || branches[0]?.id || ''}
              onChange={setExpBranchId}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
            <input
              type="text"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              placeholder="Description (e.g. Gasoline refill at PTT Toul Kork)"
              className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <Button
              className="w-full min-h-[44px]"
              disabled={expDesc.trim().length < 3}
              loading={expenseMutation.isPending}
              onClick={() => expenseMutation.mutate()}
            >
              Submit Expense for Review
            </Button>
          </section>

          {/* Compact Privacy & Offline Handoff Notice */}
          <section
            className="rounded-2xl border p-4 text-[0.8125rem] space-y-1.5"
            style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2 font-bold" style={{ color: 'var(--accent-primary)' }}>
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              <span>OwnTracks GPS Privacy &amp; Offline Handoff</span>
            </div>
            <p style={{ color: 'var(--text-secondary)' }}>
              Enable OwnTracks HTTP reporting on active runs and pause it off-duty. If GPS drops, update status manually and complete dropoff with the 6-digit customer PIN.
            </p>
          </section>
        </aside>
      </div>

      {/* Reason Sheet Modal replacing window.prompt */}
      <ModalDialog
        open={Boolean(reasonModal)}
        onOpenChange={(open) => {
          if (!open) setReasonModal(null);
        }}
        title={
          reasonModal
            ? reasonModal.mode === 'return'
              ? `Return #${reasonModal.orderNumber} to Branch`
              : `Failed Attempt · #${reasonModal.orderNumber}`
            : 'Delivery Exception'
        }
        description="Log a reason for the dispatcher and branch team."
        maxWidthClass="max-w-md"
      >
        {reasonModal ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="driver-exception-reason" className="block text-[0.8125rem] font-semibold">
                Reason
              </label>
              <input
                id="driver-exception-reason"
                type="text"
                value={reasonModal.reason}
                onChange={(e) =>
                  setReasonModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                }
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            {reasonModal.mode === 'failed' ? (
              <Checkbox
                checked={reasonModal.scheduleRedelivery}
                onChange={(next) =>
                  setReasonModal((prev) => (prev ? { ...prev, scheduleRedelivery: next } : null))
                }
                label="Schedule redelivery attempt"
              />
            ) : null}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReasonModal(null)}>
                Cancel
              </Button>
              <Button
                variant={reasonModal.mode === 'return' ? 'destructive' : 'primary'}
                disabled={!reasonModal.reason.trim()}
                loading={failedAttemptMutation.isPending || returnMutation.isPending}
                onClick={() => {
                  const trimmed = reasonModal.reason.trim();
                  if (!trimmed) return;
                  if (reasonModal.mode === 'return') {
                    returnMutation.mutate({
                      assignmentId: reasonModal.assignmentId,
                      reason: trimmed
                    });
                  } else {
                    failedAttemptMutation.mutate({
                      assignmentId: reasonModal.assignmentId,
                      reason: trimmed,
                      scheduleRedelivery: reasonModal.scheduleRedelivery
                    });
                  }
                }}
              >
                {reasonModal.mode === 'return' ? 'Confirm Return' : 'Save Failed Attempt'}
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
