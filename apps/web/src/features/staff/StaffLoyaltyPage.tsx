import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, CheckCircle2, Plus, RefreshCw, ShieldAlert, Ticket } from 'lucide-react';
import { useState } from 'react';
import { formatUsdCents } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';

type TabKey = 'purchases' | 'plans' | 'rules' | 'adjustments';

export function StaffLoyaltyPage() {
  const { locale, t } = useI18n();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [tab, setTab] = useState<TabKey>('purchases');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifyRefs, setVerifyRefs] = useState<Record<string, string>>({});
  const [selectedBranches, setSelectedBranches] = useState<Record<string, string>>({});
  const [refundReasons, setRefundReasons] = useState<Record<string, string>>({});
  const [refundMethods, setRefundMethods] = useState<Record<string, 'cash' | 'external_khqr' | 'cutluy_khqr'>>({});
  const [refundRefs, setRefundRefs] = useState<Record<string, string>>({});
  const [refundExternalConfirmed, setRefundExternalConfirmed] = useState<Record<string, boolean>>({});
  const [refundIdemKeys, setRefundIdemKeys] = useState<Record<string, string>>({});

  // Plan builder state
  const [planCode, setPlanCode] = useState('bkk_10_drink_pass');
  const [planName, setPlanName] = useState('Kampot 10-Drink Pass');
  const [planPriceCents, setPlanPriceCents] = useState('1800');
  const [planDrinks, setPlanDrinks] = useState('10');
  const [planValidityDays, setPlanValidityDays] = useState('30');
  const [planCapCents, setPlanCapCents] = useState('450');

  // Adjustment form state
  const [adjCustomerId, setAdjCustomerId] = useState('');
  const [adjPointsDelta, setAdjPointsDelta] = useState('0');
  const [adjStampsDelta, setAdjStampsDelta] = useState('0');
  const [adjReason, setAdjReason] = useState('');

  const configQuery = useQuery({
    queryKey: ['staff-loyalty-config'],
    queryFn: () => api.staffLoyalty.getConfig()
  });

  const tiersQuery = useQuery({
    queryKey: ['staff-loyalty-tiers'],
    queryFn: () => api.staffLoyalty.listTiers()
  });

  const plansQuery = useQuery({
    queryKey: ['staff-loyalty-plans'],
    queryFn: () => api.staffLoyalty.listPlans()
  });

  const purchasesQuery = useQuery({
    queryKey: ['staff-loyalty-purchases'],
    queryFn: () => api.staffLoyalty.listPassPurchases()
  });

  const historyQuery = useQuery({
    queryKey: ['staff-loyalty-history'],
    queryFn: () => api.staffLoyalty.history()
  });

  const locationsQuery = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.locations.list()
  });

  const assignBranchMutation = useMutation({
    mutationFn: (input: { purchaseId: string; branchId: string }) =>
      api.staffLoyalty.assignPassPurchaseBranch(input.purchaseId, { branchId: input.branchId }),
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Branch assigned to pass purchase');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-purchases'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to assign branch.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    }
  });

  const verifyMutation = useMutation({
    mutationFn: (input: {
      purchaseId: string;
      externalReference?: string;
      confirmLegacyPlanTerms?: boolean;
    }) =>
      api.staffLoyalty.verifyPassPurchase(input.purchaseId, {
        ...(input.externalReference?.trim() ? { externalReference: input.externalReference.trim() } : {}),
        ...(input.confirmLegacyPlanTerms ? { confirmLegacyPlanTerms: true } : {})
      }),
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Pass purchase verified and pass granted');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-purchases'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to verify pass purchase.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    }
  });

  const refundMutation = useMutation({
    mutationFn: (input: {
      purchaseId: string;
      reason: string;
      refundMethod: 'cash' | 'external_khqr' | 'cutluy_khqr';
      externalReference?: string;
      confirmExternalRefundCompleted?: boolean;
      idempotencyKey?: string;
    }) =>
      api.staffLoyalty.refundPassPurchase(input.purchaseId, {
        reason: input.reason,
        refundMethod: input.refundMethod,
        ...(input.externalReference?.trim() ? { externalReference: input.externalReference.trim() } : {}),
        ...(input.confirmExternalRefundCompleted ? { confirmExternalRefundCompleted: true } : {}),
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {})
      }),
    onSuccess: (data, vars) => {
      setErrorMsg(null);
      setRefundIdemKeys((prev) => {
        const next = { ...prev };
        delete next[vars.purchaseId];
        return next;
      });
      showToast(
        data.idempotentReplay
          ? 'Refund retry acknowledged without duplicate revocation'
          : 'Pass purchase refunded and unused pass revoked'
      );
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-purchases'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to refund pass purchase.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    }
  });

  const toggleConfigMutation = useMutation({
    mutationFn: (patch: { isEnabled?: boolean; pointsPerDollar?: number }) =>
      api.staffLoyalty.updateConfig(patch),
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Loyalty configuration updated');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-config'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to update loyalty config.';
      setErrorMsg(msg);
    }
  });

  const savePlanMutation = useMutation({
    mutationFn: () =>
      api.staffLoyalty.createPlan({
        code: planCode.trim(),
        name: planName.trim(),
        planType: 'drink_pass',
        priceCents: Number(planPriceCents) || 1800,
        totalDrinks: Number(planDrinks) || 10,
        validityDays: Number(planValidityDays) || 30,
        coveredUnitCapCents: Number(planCapCents) || 450
      }),
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Pass plan saved');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-plans'] });
      void qc.invalidateQueries({ queryKey: ['loyalty-plans'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to save pass plan.');
    }
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      api.staffLoyalty.adjustCustomer({
        customerId: adjCustomerId.trim(),
        pointsDelta: Number(adjPointsDelta) || 0,
        stampsDelta: Number(adjStampsDelta) || 0,
        reason: adjReason.trim()
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setAdjReason('');
      showToast('Customer loyalty balance adjusted');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-history'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to apply adjustment.');
    }
  });

  const config = configQuery.data?.config;
  const tiers = tiersQuery.data?.tiers ?? [];
  const plans = plansQuery.data?.plans ?? [];
  const purchases = purchasesQuery.data?.purchases ?? [];
  const history = historyQuery.data;
  const branches = locationsQuery.data?.locations ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            {t('staff.loyalty')}
          </h1>
          <p className="mt-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {locale === 'km'
              ? 'គ្រប់គ្រងពិន្ទុរង្វាន់ កម្រិតសមាជិក កញ្ចប់ Pass និងផ្ទៀងផ្ទាត់ការទិញ Pass ដោយប្រាក់ពិត។'
              : 'Configure earning/redemption rules, tiers, prepaid pass plans, verify real pass payments, and review audit history.'}
          </p>
        </div>
        {config ? (
          <div className="flex items-center gap-2">
            <span
              className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold"
              style={{
                backgroundColor: 'var(--accent-tint)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent-primary)'
              }}
            >
              {config.policyApprovalStatus}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void purchasesQuery.refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        ) : null}
      </div>

      {errorMsg ? <ErrorBanner title="Loyalty management error" message={errorMsg} /> : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['purchases', 'Pass Purchases & Verify'],
            ['plans', 'Pass Plans'],
            ['rules', 'Rules & Tiers'],
            ['adjustments', 'Adjustments & History']
          ] as Array<[TabKey, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className="rounded-full border px-3.5 py-1.5 text-[0.8125rem] font-semibold transition-colors"
            style={{
              borderColor: tab === k ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: tab === k ? 'var(--accent-primary)' : 'var(--bg-surface)',
              color: tab === k ? 'var(--on-accent)' : 'var(--text-primary)'
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'purchases' ? (
        <div className="space-y-3">
          {purchases.length === 0 ? (
            <div className="surface-card rounded-2xl p-5 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              No prepaid pass purchase requests found.
            </div>
          ) : (
            purchases.map((p) => (
              <div key={p.id} className="surface-card space-y-3 rounded-2xl p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">
                      {p.planName} · {p.customerName ?? p.customerId.slice(0, 8)}
                    </div>
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {formatUsdCents(p.amountCents)} · {p.paymentMethod} · Evidence: {p.providerEvidenceStatus}
                      {p.branchName ? ` · Branch: ${p.branchName}` : ' · Branch: Unassigned'}
                    </div>
                    {p.settlementReviewStatus === 'ambiguous_legacy_review_required' ? (
                      <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
                        Legacy settlement review required: {p.settlementReviewReason ?? 'Confirm original receipt manually.'}
                      </div>
                    ) : null}
                    {p.refundReviewStatus === 'ambiguous_legacy_review_required' ? (
                      <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
                        Legacy refund review required: {p.refundReviewReason ?? 'Confirm external refund transaction reference manually.'}
                      </div>
                    ) : null}
                    {p.termsSnapshot ? (
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Accepted terms: {p.termsSnapshot.totalDrinks} drinks · {p.termsSnapshot.validityDays}d · cap{' '}
                        {formatUsdCents(p.termsSnapshot.coveredUnitCapCents)}
                      </div>
                    ) : p.verificationStatus === 'unverified' ? (
                      <div className="text-[0.75rem] font-medium" style={{ color: 'var(--signal-preparing)' }}>
                        Legacy request without locked terms snapshot — confirm current plan terms before granting
                      </div>
                    ) : null}
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase"
                    style={{
                      backgroundColor: p.verificationStatus === 'staff_verified' ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                      color: p.verificationStatus === 'staff_verified' ? 'var(--accent-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {p.verificationStatus}
                  </span>
                </div>

                {p.branchId === null && p.verificationStatus === 'unverified' ? (
                  <div
                    className="flex flex-wrap items-center gap-2 rounded-xl border p-2.5 text-[0.8125rem]"
                    style={{
                      backgroundColor: 'var(--signal-preparing-bg)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  >
                    <span className="font-semibold" style={{ color: 'var(--signal-preparing)' }}>
                      {t('loyalty.assign_branch_required')}
                    </span>
                    <select
                      aria-label={`Assign branch for ${p.id}`}
                      value={selectedBranches[p.id] ?? branches[0]?.id ?? ''}
                      onChange={(e) =>
                        setSelectedBranches((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      className="min-h-[34px] rounded-lg border px-2 text-[0.8125rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={assignBranchMutation.isPending}
                      disabled={!(selectedBranches[p.id] ?? branches[0]?.id)}
                      onClick={() => {
                        const targetBranch = selectedBranches[p.id] ?? branches[0]?.id;
                        if (targetBranch) {
                          assignBranchMutation.mutate({ purchaseId: p.id, branchId: targetBranch });
                        }
                      }}
                    >
                      Assign Branch
                    </Button>
                  </div>
                ) : null}

                {p.verificationStatus === 'unverified' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={verifyRefs[p.id] ?? p.externalReference ?? ''}
                      onChange={(e) => setVerifyRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder={
                        p.paymentMethod === 'external_khqr' || p.paymentMethod === 'cutluy_khqr'
                          ? 'Provider transaction ref (required for QR settlement)'
                          : 'Counter cash receipt # (required for cash verification)'
                      }
                      className="min-h-[38px] flex-1 rounded-xl border px-3 text-[0.8125rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                    <Button
                      size="sm"
                      loading={verifyMutation.isPending}
                      onClick={() =>
                        verifyMutation.mutate({
                          purchaseId: p.id,
                          externalReference: verifyRefs[p.id] ?? p.externalReference ?? undefined,
                          confirmLegacyPlanTerms: !p.termsSnapshot
                        })
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {!p.termsSnapshot
                          ? 'Confirm Legacy Terms & Grant Pass'
                          : 'Verify Payment & Grant Pass'}
                      </span>
                    </Button>
                  </div>
                ) : p.verificationStatus === 'staff_verified' ? (() => {
                  const effectiveMethod = refundMethods[p.id] ?? p.paymentMethod;
                  const isExternalRefund = effectiveMethod !== 'cash';
                  const refundRefVal = refundRefs[p.id] ?? '';
                  const isExtConfirmed = Boolean(refundExternalConfirmed[p.id]);
                  const canSubmitRefund = !isExternalRefund || (isExtConfirmed && refundRefVal.trim().length > 0);
                  return (
                    <div className="space-y-2.5 rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Refund method for ${p.id}`}
                          value={effectiveMethod}
                          onChange={(e) =>
                            setRefundMethods((prev) => ({
                              ...prev,
                              [p.id]: e.target.value as 'cash' | 'external_khqr' | 'cutluy_khqr'
                            }))
                          }
                          className="min-h-[38px] rounded-xl border px-2.5 text-[0.8125rem]"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          <option value="cash">Cash (Open Register Drawer)</option>
                          <option value="external_khqr">External KHQR Refund</option>
                          <option value="cutluy_khqr">CutLuy KHQR Refund</option>
                        </select>
                        <input
                          type="text"
                          value={refundReasons[p.id] ?? ''}
                          onChange={(e) => setRefundReasons((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          placeholder="Refund reason (blocked if drinks already redeemed)"
                          className="min-h-[38px] flex-1 rounded-xl border px-3 text-[0.8125rem]"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        />
                      </div>

                      {isExternalRefund ? (
                        <div
                          className="space-y-2 rounded-xl border p-2.5 text-[0.8125rem]"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            borderColor: 'var(--border-subtle)'
                          }}
                        >
                          <input
                            type="text"
                            aria-label={`External refund reference for ${p.id}`}
                            value={refundRefVal}
                            onChange={(e) =>
                              setRefundRefs((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                            placeholder="External refund transaction ref # (required)"
                            className="min-h-[36px] w-full rounded-lg border px-3 text-[0.8125rem]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                          <label className="flex cursor-pointer items-center gap-2 text-[0.8125rem] font-medium">
                            <input
                              type="checkbox"
                              checked={isExtConfirmed}
                              onChange={(e) =>
                                setRefundExternalConfirmed((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.checked
                                }))
                              }
                            />
                            <span>
                              I confirm the external {effectiveMethod === 'cutluy_khqr' ? 'CutLuy KHQR' : 'KHQR'} refund transfer is completed
                            </span>
                          </label>
                          <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            Complete the external refund transfer first, enter its transaction reference, and confirm above before revoking the pass.
                          </p>
                        </div>
                      ) : (
                        <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          Cash refund records a cash payout against the branch&apos;s open register drawer.
                        </p>
                      )}

                      <div className="flex justify-end">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!canSubmitRefund}
                          loading={refundMutation.isPending}
                          onClick={() => {
                            const existingKey = refundIdemKeys[p.id];
                            const idemKey =
                              existingKey ??
                              `pass-ref-${p.id}-${Date.now().toString(36)}`;
                            if (!existingKey) {
                              setRefundIdemKeys((prev) => ({ ...prev, [p.id]: idemKey }));
                            }
                            refundMutation.mutate({
                              purchaseId: p.id,
                              reason: refundReasons[p.id]?.trim() || 'Customer requested unused pass refund',
                              refundMethod: effectiveMethod,
                              externalReference: isExternalRefund ? refundRefVal.trim() : undefined,
                              confirmExternalRefundCompleted: isExternalRefund ? isExtConfirmed : undefined,
                              idempotencyKey: idemKey
                            });
                          }}
                        >
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Refund Pass Purchase</span>
                        </Button>
                      </div>
                    </div>
                  );
                })() : p.verificationStatus === 'refunded' ? (
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Refunded via {p.refundMethod ?? p.paymentMethod}
                    {p.refundExternalReference ? ` · Ref: ${p.refundExternalReference}` : ''}
                    {p.refundReason ? ` · ${p.refundReason}` : ''}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {tab === 'plans' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-3 rounded-2xl p-4 lg:col-span-5">
            <h2 className="font-semibold">Create / Update Pass Plan</h2>
            <div className="space-y-2 text-[0.8125rem]">
              <input
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                placeholder="Plan code"
                className="min-h-[38px] w-full rounded-xl border px-3"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <input
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="Plan name"
                className="min-h-[38px] w-full rounded-xl border px-3"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={planPriceCents}
                  onChange={(e) => setPlanPriceCents(e.target.value)}
                  placeholder="Price cents"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <input
                  value={planDrinks}
                  onChange={(e) => setPlanDrinks(e.target.value)}
                  placeholder="Total drinks"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={planValidityDays}
                  onChange={(e) => setPlanValidityDays(e.target.value)}
                  placeholder="Validity days"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <input
                  value={planCapCents}
                  onChange={(e) => setPlanCapCents(e.target.value)}
                  placeholder="Unit cap cents"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <Button size="sm" loading={savePlanMutation.isPending} onClick={() => savePlanMutation.mutate()}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save Plan</span>
              </Button>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-7">
            {plans.map((pl) => (
              <div key={pl.id} className="surface-card flex items-center justify-between gap-3 rounded-2xl p-4">
                <div>
                  <div className="flex items-center gap-2 font-semibold">
                    <Ticket className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span>{pl.name}</span>
                  </div>
                  <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {pl.code} · {formatUsdCents(pl.priceCents)} · {pl.totalDrinks} drinks · {pl.validityDays}d ·
                    cap {formatUsdCents(pl.coveredUnitCapCents)}
                  </div>
                </div>
                <span className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold">
                  {pl.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'rules' && config ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-3 rounded-2xl p-4 lg:col-span-6">
            <h2 className="font-semibold">Program Rules ({config.policyApprovalStatus})</h2>
            <div className="grid grid-cols-2 gap-2 text-[0.8125rem]">
              <div>Enabled: <strong>{config.isEnabled ? 'Yes' : 'No'}</strong></div>
              <div>Points/$1: <strong>{config.pointsPerDollar}</strong></div>
              <div>Stamps/Drink: <strong>{config.stampsPerEligibleDrink}</strong></div>
              <div>Stamps/Reward: <strong>{config.stampsForReward}</strong></div>
              <div>
                Stamp Reward:{' '}
                <strong>
                  {config.stampRewardType === 'bonus_points'
                    ? `+${config.stampRewardBonusPoints} pts`
                    : `1 drink (${config.stampRewardValidityDays}d, cap ${formatUsdCents(config.stampRewardCapCents)})`}
                </strong>
              </div>
              <div>Earn Milestone: <strong>{config.earnMilestone}</strong></div>
              <div>Pass Finalize: <strong>{config.passFinalizeMilestone}</strong></div>
              <div>No-Show Policy: <strong>{config.noShowPolicy}</strong></div>
              <div>Refund Redeemed Pass: <strong>{config.alreadyRedeemedPassRefundPolicy}</strong></div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={toggleConfigMutation.isPending}
              onClick={() => toggleConfigMutation.mutate({ isEnabled: !config.isEnabled })}
            >
              {config.isEnabled ? 'Pause Loyalty Earning' : 'Enable Loyalty Earning'}
            </Button>
          </div>

          <div className="surface-card space-y-3 rounded-2xl p-4 lg:col-span-6">
            <h2 className="font-semibold">Member Tiers</h2>
            <div className="space-y-2">
              {tiers.map((tier) => (
                <div
                  key={tier.id}
                  className="flex items-center justify-between rounded-xl border px-3 py-2 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span className="font-semibold">{tier.name}</span>
                  </div>
                  <span>
                    {tier.minLifetimePoints}+ pts · {(tier.earnMultiplierBps / 10000).toFixed(2)}x earn
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'adjustments' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-3 rounded-2xl p-4 lg:col-span-5">
            <h2 className="font-semibold">Manual Points / Stamps Adjustment</h2>
            <div className="space-y-2 text-[0.8125rem]">
              <input
                value={adjCustomerId}
                onChange={(e) => setAdjCustomerId(e.target.value)}
                placeholder="Customer UUID"
                className="min-h-[38px] w-full rounded-xl border px-3"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={adjPointsDelta}
                  onChange={(e) => setAdjPointsDelta(e.target.value)}
                  placeholder="Points delta"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <input
                  value={adjStampsDelta}
                  onChange={(e) => setAdjStampsDelta(e.target.value)}
                  placeholder="Stamps delta"
                  className="min-h-[38px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <input
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="Audit reason (required)"
                className="min-h-[38px] w-full rounded-xl border px-3"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <Button
                size="sm"
                loading={adjustMutation.isPending}
                disabled={!adjCustomerId.trim() || adjReason.trim().length < 3}
                onClick={() => adjustMutation.mutate()}
              >
                Apply Adjustment
              </Button>
            </div>
          </div>

          <div className="surface-card space-y-2 rounded-2xl p-4 lg:col-span-7">
            <h2 className="font-semibold">Recent Ledger & Pass Redemptions</h2>
            <div className="space-y-2 text-[0.8125rem]">
              {(history?.ledgerEntries ?? []).slice(0, 12).map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-medium">{l.reason}</div>
                    <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {l.entryType} · customer {l.customerId.slice(0, 8)}
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {l.pointsDelta !== 0 ? `${l.pointsDelta > 0 ? '+' : ''}${l.pointsDelta} pts` : `${l.stampsDelta} stamps`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
