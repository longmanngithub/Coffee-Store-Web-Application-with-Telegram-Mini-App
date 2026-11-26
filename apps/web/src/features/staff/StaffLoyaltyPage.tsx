import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Ticket
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatUsdCents, type PassPlanDto } from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { PageTransition } from '../../design-system/MotionPrimitives.js';
import { StaffLoyaltySkeleton } from '../../design-system/PageSkeletons.js';
import {
  StaffMetricCard,
  StaffPageHeader,
  StaffSubTabs
} from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

type TabKey = 'purchases' | 'plans' | 'rules' | 'adjustments';
type PurchaseFilter = 'all' | 'unverified' | 'staff_verified' | 'refunded';

export function StaffLoyaltyPage() {
  const { locale, t } = useI18n();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [tab, setTab] = useState<TabKey>('purchases');
  const [purchaseFilter, setPurchaseFilter] = useState<PurchaseFilter>('all');
  const [showAllBranches, setShowAllBranches] = useState(false);
  const staffBranch = useOptionalStaffBranch();
  const activeBranchId = staffBranch?.activeBranchId ?? '';
  const isBranchLocked = staffBranch?.isLocked ?? false;
  const effectiveBranchScopeId =
    (isBranchLocked || !showAllBranches) && activeBranchId ? activeBranchId : undefined;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifyRefs, setVerifyRefs] = useState<Record<string, string>>({});
  const [selectedBranches, setSelectedBranches] = useState<Record<string, string>>({});
  const [refundReasons, setRefundReasons] = useState<Record<string, string>>({});
  const [refundMethods, setRefundMethods] = useState<Record<string, 'cash' | 'cutluy_khqr'>>({});
  const [refundRefs, setRefundRefs] = useState<Record<string, string>>({});
  const [refundExternalConfirmed, setRefundExternalConfirmed] = useState<Record<string, boolean>>({});
  const [refundIdemKeys, setRefundIdemKeys] = useState<Record<string, string>>({});

  // Plan Studio State (USD inputs instead of raw cents)
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planCode, setPlanCode] = useState('bkk_10_drink_pass');
  const [planName, setPlanName] = useState('Kampot 10-Drink Pass');
  const [planPriceDollars, setPlanPriceDollars] = useState('18.00');
  const [planDrinks, setPlanDrinks] = useState('10');
  const [planValidityDays, setPlanValidityDays] = useState('30');
  const [planCapDollars, setPlanCapDollars] = useState('4.50');
  const [planActive, setPlanActive] = useState(true);

  // Rules & Tiers Editor State
  const [pointsPerDollarInput, setPointsPerDollarInput] = useState('10');
  const [pointValueDollarsInput, setPointValueDollarsInput] = useState('0.01');
  const [stampsPerDrinkInput, setStampsPerDrinkInput] = useState('1');
  const [stampsForRewardInput, setStampsForRewardInput] = useState('10');

  const [tierCode, setTierCode] = useState('');
  const [tierName, setTierName] = useState('');
  const [tierMinPts, setTierMinPts] = useState('500');
  const [tierMultiplier, setTierMultiplier] = useState('1.25');

  // Adjustment & History State (Searchable customer picker)
  const [customerSearch, setCustomerSearch] = useState('');
  const [adjCustomerId, setAdjCustomerId] = useState('');
  const [adjPointsDelta, setAdjPointsDelta] = useState('0');
  const [adjStampsDelta, setAdjStampsDelta] = useState('0');
  const [adjReason, setAdjReason] = useState('');
  const [historySubTab, setHistorySubTab] = useState<'ledger' | 'redemptions'>('ledger');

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
    queryKey: ['staff-loyalty-history', effectiveBranchScopeId ?? 'all'],
    queryFn: () => api.staffLoyalty.history(effectiveBranchScopeId)
  });

  const locationsQuery = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.locations.list()
  });

  const registersQuery = useQuery({
    queryKey: ['staff-registers-sessions'],
    queryFn: () => api.staffRegisters.listSessions().catch(() => ({ sessions: [] })),
    retry: false
  });

  const openRegisterByBranchId = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of registersQuery.data?.sessions ?? []) {
      if (s.status === 'open' && s.branchId && !map.has(s.branchId)) {
        map.set(s.branchId, s.id);
      }
    }
    return map;
  }, [registersQuery.data?.sessions]);

  const customersQuery = useQuery({
    queryKey: ['staff-customers-picker', customerSearch],
    queryFn: () =>
      api.staffCustomers.list({
        search: customerSearch.trim() || undefined,
        limit: 40
      }),
    enabled: tab === 'adjustments'
  });

  const config = configQuery.data?.config;

  useEffect(() => {
    if (!config) return;
    setPointsPerDollarInput(String(config.pointsPerDollar));
    setPointValueDollarsInput((config.pointValueCents / 100).toFixed(2));
    setStampsPerDrinkInput(String(config.stampsPerEligibleDrink));
    setStampsForRewardInput(String(config.stampsForReward));
  }, [config]);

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

  const openRegisterAndVerifyMutation = useMutation({
    mutationFn: async (input: {
      purchaseId: string;
      branchId: string;
      externalReference?: string;
      confirmLegacyPlanTerms?: boolean;
    }) => {
      const opened = await api.staffRegisters.openSession({
        branchId: input.branchId,
        registerCode: 'REG-1',
        openingFloatCents: 0,
        note: 'Opened for counter cash pass verification'
      });
      return api.staffLoyalty.verifyPassPurchase(input.purchaseId, {
        ...(input.externalReference?.trim() ? { externalReference: input.externalReference.trim() } : {}),
        ...(input.confirmLegacyPlanTerms ? { confirmLegacyPlanTerms: true } : {}),
        registerSessionId: opened.session.id
      });
    },
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Branch register opened & pass granted');
      void qc.invalidateQueries({ queryKey: ['staff-registers-sessions'] });
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-purchases'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to open branch register and verify.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    }
  });

  const verifyMutation = useMutation({
    mutationFn: (input: {
      purchaseId: string;
      externalReference?: string;
      registerSessionId?: string;
      confirmLegacyPlanTerms?: boolean;
    }) =>
      api.staffLoyalty.verifyPassPurchase(input.purchaseId, {
        ...(input.externalReference?.trim() ? { externalReference: input.externalReference.trim() } : {}),
        ...(input.registerSessionId ? { registerSessionId: input.registerSessionId } : {}),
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
      refundMethod: 'cash' | 'cutluy_khqr';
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

  const updateConfigMutation = useMutation({
    mutationFn: (patch: Parameters<typeof api.staffLoyalty.updateConfig>[0]) =>
      api.staffLoyalty.updateConfig(patch),
    onSuccess: () => {
      setErrorMsg(null);
      showToast('Loyalty program rules updated');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-config'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to update loyalty rules.');
    }
  });

  const upsertTierMutation = useMutation({
    mutationFn: () =>
      api.staffLoyalty.upsertTier({
        code: tierCode.trim().toLowerCase() || tierName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        name: tierName.trim(),
        minLifetimePoints: Math.max(0, Number.parseInt(tierMinPts || '0', 10) || 0),
        earnMultiplierBps: Math.max(10000, Math.round(Number.parseFloat(tierMultiplier || '1') * 10000)),
        isActive: true
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setTierCode('');
      setTierName('');
      showToast('Membership tier saved');
      void qc.invalidateQueries({ queryKey: ['staff-loyalty-tiers'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : 'Unable to save tier.');
    }
  });

  const savePlanMutation = useMutation({
    mutationFn: () => {
      const priceCents = Math.max(0, Math.round(Number.parseFloat(planPriceDollars || '0') * 100));
      const coveredUnitCapCents = Math.max(0, Math.round(Number.parseFloat(planCapDollars || '0') * 100));
      const payload = {
        code: planCode.trim(),
        name: planName.trim(),
        planType: 'drink_pass' as const,
        priceCents,
        totalDrinks: Number(planDrinks) || 10,
        validityDays: Number(planValidityDays) || 30,
        coveredUnitCapCents,
        isActive: planActive
      };
      return editingPlanId
        ? api.staffLoyalty.updatePlan(editingPlanId, payload)
        : api.staffLoyalty.createPlan(payload);
    },
    onSuccess: () => {
      setErrorMsg(null);
      setEditingPlanId(null);
      showToast(editingPlanId ? 'Pass plan updated' : 'Pass plan created');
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

  const tiers = tiersQuery.data?.tiers ?? [];
  const plans = plansQuery.data?.plans ?? [];
  const purchases = purchasesQuery.data?.purchases ?? [];
  const history = historyQuery.data;
  const branches = locationsQuery.data?.locations ?? [];
  const customerList = customersQuery.data?.users ?? [];

  const scopedPurchases = useMemo(() => {
    if (!effectiveBranchScopeId) return purchases;
    return purchases.filter(
      (p) => p.branchId === null || p.branchId === effectiveBranchScopeId
    );
  }, [purchases, effectiveBranchScopeId]);

  const pendingPurchaseCount = scopedPurchases.filter(
    (p) => p.verificationStatus === 'unverified'
  ).length;
  const verifiedPurchaseCount = scopedPurchases.filter(
    (p) => p.verificationStatus === 'staff_verified'
  ).length;
  const filteredPurchases = useMemo(() => {
    const base =
      purchaseFilter === 'all'
        ? scopedPurchases
        : scopedPurchases.filter((p) => p.verificationStatus === purchaseFilter);
    return [...base].sort((a, b) => {
      if (a.verificationStatus === 'unverified' && b.verificationStatus !== 'unverified') return -1;
      if (a.verificationStatus !== 'unverified' && b.verificationStatus === 'unverified') return 1;
      return 0;
    });
  }, [scopedPurchases, purchaseFilter]);

  function loadPlanForEdit(pl: PassPlanDto) {
    setEditingPlanId(pl.id);
    setPlanCode(pl.code);
    setPlanName(pl.name);
    setPlanPriceDollars((pl.priceCents / 100).toFixed(2));
    setPlanDrinks(String(pl.totalDrinks));
    setPlanValidityDays(String(pl.validityDays));
    setPlanCapDollars((pl.coveredUnitCapCents / 100).toFixed(2));
    setPlanActive(pl.isActive);
  }

  if (configQuery.isLoading && plansQuery.isLoading && purchasesQuery.isLoading) {
    return <StaffLoyaltySkeleton />;
  }

  return (
    <PageTransition className="w-full space-y-6">
      <StaffPageHeader
        title={t('staff.loyalty')}
        subtitle={
          locale === 'kh'
            ? 'គ្រប់គ្រងពិន្ទុរង្វាន់ កម្រិតសមាជិក កញ្ចប់ Pass និងផ្ទៀងផ្ទាត់ការទិញ Pass ដោយប្រាក់ពិត។'
            : 'Verify prepaid pass purchases, manage USD subscription plans, tune earning rules & tiers, and adjust customer balances.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!isBranchLocked && (staffBranch?.branches.length ?? 0) > 1 ? (
              <button
                type="button"
                onClick={() => setShowAllBranches((v) => !v)}
                className="min-h-[34px] rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                style={{
                  borderColor: showAllBranches ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: showAllBranches ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                  color: showAllBranches ? 'var(--accent-primary)' : 'var(--text-secondary)'
                }}
              >
                {showAllBranches ? 'Showing: All Branches' : `Branch: ${staffBranch?.activeBranch?.name ?? 'Active'}`}
              </button>
            ) : null}
            {config ? (
              config.policyApprovalStatus === 'approved_live' ? (
                <span
                  className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--signal-ready-bg)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--signal-ready)'
                  }}
                >
                  Live Approved
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    updateConfigMutation.mutate({ policyApprovalStatus: 'approved_live' })
                  }
                  disabled={updateConfigMutation.isPending}
                  className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    borderColor: 'var(--accent-primary)',
                    color: 'var(--accent-primary)'
                  }}
                  title="Approve loyalty program rules for live customer rewards"
                >
                  Staging Rules · Approve Live
                </button>
              )
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => void purchasesQuery.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StaffMetricCard
          label="Pending Verifications"
          value={String(pendingPurchaseCount)}
          accentColor={pendingPurchaseCount > 0 ? 'var(--signal-preparing)' : undefined}
        />
        <StaffMetricCard label="Verified Passes" value={String(verifiedPurchaseCount)} accentColor="var(--accent-primary)" />
        <StaffMetricCard label="Active Plans" value={String(plans.filter((p) => p.isActive).length)} />
        <StaffMetricCard label="Membership Tiers" value={String(tiers.length)} />
      </div>

      {errorMsg ? <ErrorBanner title="Loyalty management error" message={errorMsg} /> : null}

      <StaffSubTabs
        ariaLabel="Loyalty management sections"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'purchases', label: 'Pass Purchases & Verify', badge: pendingPurchaseCount || undefined },
          { id: 'plans', label: 'Pass Plans (USD)' },
          { id: 'rules', label: 'Rules & Tiers' },
          { id: 'adjustments', label: 'Customers & History' }
        ]}
      />

      {tab === 'purchases' ? (
        <div key="tab-purchases" className="animate-tab-panel space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'unverified', label: `Pending (${pendingPurchaseCount})` },
                { id: 'staff_verified', label: `Verified (${verifiedPurchaseCount})` },
                { id: 'refunded', label: `Refunded (${scopedPurchases.filter((p) => p.verificationStatus === 'refunded').length})` },
                { id: 'all', label: `All (${scopedPurchases.length})` }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPurchaseFilter(f.id)}
                className="min-h-[36px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: purchaseFilter === f.id ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                  color: purchaseFilter === f.id ? 'var(--on-accent)' : 'var(--text-primary)'
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredPurchases.length === 0 ? (
            <div className="space-y-3">
              <EmptyState
                title="No matching pass purchases"
                message={
                  scopedPurchases.length === 0 && purchases.length > 0 && !showAllBranches
                    ? `No pass purchases belong to ${staffBranch?.activeBranch?.name ?? 'this branch'} yet (${purchases.length} found across other branches).`
                    : 'Switch status filters above or adjust the branch toggle to inspect verified or refunded requests.'
                }
              />
              {scopedPurchases.length === 0 && purchases.length > 0 && !showAllBranches ? (
                <div className="flex justify-center">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowAllBranches(true)}
                  >
                    Show All {purchases.length} Pass Purchases Across Branches
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredPurchases.map((p) => (
                <div
                  key={p.id}
                  className="surface-card space-y-3 rounded-3xl border p-4 sm:p-5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-[1rem] font-bold">
                        {p.planName} · {p.customerName ?? p.customerId.slice(0, 8)}
                      </div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {formatUsdCents(p.amountCents)} · {p.paymentMethod} · Evidence: {p.providerEvidenceStatus}
                        {p.branchName ? ` · Branch: ${p.branchName}` : ' · Branch: Unassigned'}
                      </div>
                      {p.termsSnapshot ? (
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {p.termsSnapshot.totalDrinks} drinks · {p.termsSnapshot.validityDays}d · cap{' '}
                          {formatUsdCents(p.termsSnapshot.coveredUnitCapCents)}
                        </div>
                      ) : null}
                    </div>
                    <span
                      className="rounded-full px-3 py-1 text-[0.75rem] font-bold uppercase"
                      style={{
                        backgroundColor:
                          p.verificationStatus === 'staff_verified'
                            ? 'var(--signal-ready-bg)'
                            : p.verificationStatus === 'refunded'
                              ? 'var(--signal-danger-bg)'
                              : 'var(--signal-preparing-bg)',
                        color:
                          p.verificationStatus === 'staff_verified'
                            ? 'var(--signal-ready)'
                            : p.verificationStatus === 'refunded'
                              ? 'var(--signal-danger)'
                              : 'var(--signal-preparing)'
                      }}
                    >
                      {p.verificationStatus.replace(/_/g, ' ')}
                    </span>
                  </div>

                  {p.settlementReviewStatus === 'ambiguous_legacy_review_required' ? (
                    <div
                      className="rounded-2xl border p-3 text-[0.8125rem] font-semibold"
                      style={{
                        backgroundColor: 'var(--signal-danger-bg)',
                        borderColor: 'var(--signal-danger)',
                        color: 'var(--signal-danger)'
                      }}
                    >
                      Legacy settlement review required: {p.settlementReviewReason}
                    </div>
                  ) : null}

                  {p.refundReviewStatus === 'ambiguous_legacy_review_required' ? (
                    <div
                      className="rounded-2xl border p-3 text-[0.8125rem] font-semibold"
                      style={{
                        backgroundColor: 'var(--signal-danger-bg)',
                        borderColor: 'var(--signal-danger)',
                        color: 'var(--signal-danger)'
                      }}
                    >
                      Legacy refund review required: {p.refundReviewReason}
                    </div>
                  ) : null}

                  {p.branchId === null && p.verificationStatus === 'unverified' ? (
                    <div
                      className="flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                      style={{ backgroundColor: 'var(--signal-preparing-bg)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="font-semibold" style={{ color: 'var(--signal-preparing)' }}>
                        {t('loyalty.assign_branch_required')}
                      </span>
                      <div className="min-w-[200px]">
                        <AnimatedSelect
                          size="sm"
                          searchable
                          aria-label={`Assign branch for ${p.id}`}
                          value={selectedBranches[p.id] ?? branches[0]?.id ?? ''}
                          onChange={(val) => setSelectedBranches((prev) => ({ ...prev, [p.id]: val }))}
                          options={branches.map((b) => ({ value: b.id, label: b.name }))}
                        />
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={assignBranchMutation.isPending}
                        onClick={() => {
                          const targetBranch = selectedBranches[p.id] ?? branches[0]?.id;
                          if (targetBranch) assignBranchMutation.mutate({ purchaseId: p.id, branchId: targetBranch });
                        }}
                      >
                        Assign Branch
                      </Button>
                    </div>
                  ) : null}

                  {p.verificationStatus === 'unverified' ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={verifyRefs[p.id] ?? p.externalReference ?? ''}
                          onChange={(e) => {
                            setVerifyRefs((prev) => ({ ...prev, [p.id]: e.target.value }));
                            if (errorMsg) setErrorMsg(null);
                          }}
                          placeholder={
                            p.paymentMethod === 'external_khqr' || p.paymentMethod === 'cutluy_khqr'
                              ? 'Provider transaction ref (required for KHQR)'
                              : 'Counter cash receipt # (required)'
                          }
                          className="min-h-[40px] flex-1 rounded-xl border px-3 text-[0.8125rem]"
                          style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                        />
                        {p.paymentMethod === 'cash' ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const dateCode = new Date()
                                .toISOString()
                                .slice(0, 10)
                                .replace(/-/g, '');
                              const autoRef = `CASH-${dateCode}-${p.id.slice(0, 6).toUpperCase()}`;
                              setVerifyRefs((prev) => ({ ...prev, [p.id]: autoRef }));
                              setErrorMsg(null);
                            }}
                          >
                            Auto-Fill Receipt #
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          loading={verifyMutation.isPending}
                          onClick={() => {
                            const resolvedRef = (
                              verifyRefs[p.id] ??
                              p.externalReference ??
                              ''
                            ).trim();
                            if (!resolvedRef) {
                              setErrorMsg(
                                p.paymentMethod === 'cash'
                                  ? 'Enter your counter cash receipt # or click "Auto-Fill Receipt #" first (and ensure a cash register session is open at POS).'
                                  : 'Enter the verified CutLuy / KHQR transaction reference before granting this pass.'
                              );
                              return;
                            }
                            const openRegId = p.branchId ? openRegisterByBranchId.get(p.branchId) : undefined;
                            verifyMutation.mutate({
                              purchaseId: p.id,
                              externalReference: resolvedRef,
                              ...(openRegId ? { registerSessionId: openRegId } : {}),
                              confirmLegacyPlanTerms: !p.termsSnapshot
                            });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {!p.termsSnapshot
                              ? 'Confirm Legacy Terms & Grant Pass'
                              : 'Verify Payment & Grant Pass'}
                          </span>
                        </Button>
                        {p.paymentMethod === 'cash' &&
                        p.branchId &&
                        !openRegisterByBranchId.has(p.branchId) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={openRegisterAndVerifyMutation.isPending}
                            onClick={() => {
                              const dateCode = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                              const resolvedRef =
                                (verifyRefs[p.id] ?? p.externalReference ?? '').trim() ||
                                `CASH-${dateCode}-${p.id.slice(0, 6).toUpperCase()}`;
                              if (!verifyRefs[p.id] && !p.externalReference) {
                                setVerifyRefs((prev) => ({ ...prev, [p.id]: resolvedRef }));
                              }
                              openRegisterAndVerifyMutation.mutate({
                                purchaseId: p.id,
                                branchId: p.branchId!,
                                externalReference: resolvedRef,
                                confirmLegacyPlanTerms: !p.termsSnapshot
                              });
                            }}
                          >
                            <span>Open Branch Register &amp; Verify</span>
                          </Button>
                        ) : null}
                      </div>
                      {p.paymentMethod === 'cash' ? (
                        <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          Counter cash verification records the payment in the branch open register drawer.
                        </p>
                      ) : null}
                    </div>
                  ) : p.verificationStatus === 'staff_verified' ? (() => {
                    const effectiveMethod: 'cash' | 'cutluy_khqr' =
                      refundMethods[p.id] ?? (p.paymentMethod === 'cash' ? 'cash' : 'cutluy_khqr');
                    const isExternalRefund = effectiveMethod !== 'cash';
                    const refundRefVal = refundRefs[p.id] ?? '';
                    const isExtConfirmed = Boolean(refundExternalConfirmed[p.id]);
                    const canSubmitRefund = !isExternalRefund || (isExtConfirmed && refundRefVal.trim().length > 0);
                    return (
                      <div className="space-y-2.5 rounded-2xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="min-w-[210px]">
                            <AnimatedSelect
                              size="sm"
                              aria-label={`Refund method for ${p.id}`}
                              value={effectiveMethod}
                              onChange={(val) =>
                                setRefundMethods((prev) => ({ ...prev, [p.id]: val as 'cash' | 'cutluy_khqr' }))
                              }
                              options={[
                                { value: 'cash', label: 'Cash (Open Register Drawer)' },
                                { value: 'cutluy_khqr', label: 'CutLuy KHQR Refund' }
                              ]}
                            />
                          </div>
                          <input
                            type="text"
                            value={refundReasons[p.id] ?? ''}
                            onChange={(e) => setRefundReasons((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            placeholder="Refund reason (blocked if drinks already redeemed)"
                            className="min-h-[38px] flex-1 rounded-xl border px-3 text-[0.8125rem]"
                            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                          />
                        </div>
                        {isExternalRefund ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              aria-label={`External refund reference for ${p.id}`}
                              value={refundRefVal}
                              onChange={(e) => setRefundRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              placeholder="External refund transaction ref # (required)"
                              className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                            />
                            <Checkbox
                              checked={isExtConfirmed}
                              onChange={(checked) =>
                                setRefundExternalConfirmed((prev) => ({ ...prev, [p.id]: checked }))
                              }
                              label="I confirm the external CutLuy KHQR refund transfer is completed"
                            />
                          </div>
                        ) : null}
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!canSubmitRefund}
                            loading={refundMutation.isPending}
                            onClick={() => {
                              const existingKey = refundIdemKeys[p.id];
                              const idemKey = existingKey ?? `pass-ref-${p.id}-${Date.now().toString(36)}`;
                              if (!existingKey) setRefundIdemKeys((prev) => ({ ...prev, [p.id]: idemKey }));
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
                  })() : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'plans' ? (
        <div key="tab-plans" className="animate-tab-panel grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-3.5 rounded-3xl border p-5 lg:col-span-5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[1.0625rem] font-bold">
                {editingPlanId ? 'Edit Pass Plan' : 'Create Pass Plan'}
              </h2>
              {editingPlanId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEditingPlanId(null);
                    setPlanCode('');
                    setPlanName('');
                  }}
                >
                  New Plan
                </Button>
              ) : null}
            </div>
            <div className="space-y-3 text-[0.8125rem]">
              <label className="block space-y-1 font-semibold">
                <span>Plan Code</span>
                <input
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="block space-y-1 font-semibold">
                <span>Display Name</span>
                <input
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 font-semibold">
                  <span>Price (USD)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={planPriceDollars}
                    onChange={(e) => setPlanPriceDollars(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
                <label className="block space-y-1 font-semibold">
                  <span>Included Drinks</span>
                  <input
                    type="number"
                    min="1"
                    value={planDrinks}
                    onChange={(e) => setPlanDrinks(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 font-semibold">
                  <span>Validity (Days)</span>
                  <input
                    type="number"
                    min="1"
                    value={planValidityDays}
                    onChange={(e) => setPlanValidityDays(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
                <label className="block space-y-1 font-semibold">
                  <span>Max Drink Cap (USD)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={planCapDollars}
                    onChange={(e) => setPlanCapDollars(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
              </div>
              <Checkbox checked={planActive} onChange={setPlanActive} label="Active in Storefront Wallet" />
              <Button className="w-full rounded-full" loading={savePlanMutation.isPending} onClick={() => savePlanMutation.mutate()}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{editingPlanId ? 'Update Pass Plan' : 'Publish Pass Plan'}</span>
              </Button>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-7">
            {plans.map((pl) => (
              <div
                key={pl.id}
                className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-3xl border p-4 sm:p-5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="flex items-center gap-2 text-[1rem] font-bold">
                    <Ticket className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span>{pl.name}</span>
                  </div>
                  <div className="mt-0.5 text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {pl.code} · {formatUsdCents(pl.priceCents)} · {pl.totalDrinks} drinks · {pl.validityDays}d · cap{' '}
                    {formatUsdCents(pl.coveredUnitCapCents)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: pl.isActive ? 'var(--signal-ready-bg)' : 'var(--bg-subtle)',
                      color: pl.isActive ? 'var(--signal-ready)' : 'var(--text-secondary)'
                    }}
                  >
                    {pl.isActive ? 'Active' : 'Inactive'}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => loadPlanForEdit(pl)}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'rules' && config ? (
        <div key="tab-rules" className="animate-tab-panel grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-4 rounded-3xl border p-5 lg:col-span-6" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[1.0625rem] font-bold">Earning &amp; Redemption Rules</h2>
              <Button
                size="sm"
                variant="secondary"
                loading={updateConfigMutation.isPending}
                onClick={() => updateConfigMutation.mutate({ isEnabled: !config.isEnabled })}
              >
                {config.isEnabled ? 'Pause Program' : 'Enable Program'}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-[0.8125rem]">
              <label className="space-y-1 font-semibold">
                <span>Points Earned / $1 USD</span>
                <input
                  type="number"
                  min="1"
                  value={pointsPerDollarInput}
                  onChange={(e) => setPointsPerDollarInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="space-y-1 font-semibold">
                <span>Value per Point (USD)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={pointValueDollarsInput}
                  onChange={(e) => setPointValueDollarsInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="space-y-1 font-semibold">
                <span>Stamps / Eligible Drink</span>
                <input
                  type="number"
                  min="1"
                  value={stampsPerDrinkInput}
                  onChange={(e) => setStampsPerDrinkInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="space-y-1 font-semibold">
                <span>Stamps Needed for Reward</span>
                <input
                  type="number"
                  min="1"
                  value={stampsForRewardInput}
                  onChange={(e) => setStampsForRewardInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                loading={updateConfigMutation.isPending}
                onClick={() =>
                  updateConfigMutation.mutate({
                    pointsPerDollar: Math.max(1, Number.parseInt(pointsPerDollarInput || '10', 10) || 10),
                    pointValueCents: Math.max(0, Math.round(Number.parseFloat(pointValueDollarsInput || '0.01') * 100)),
                    stampsPerEligibleDrink: Math.max(1, Number.parseInt(stampsPerDrinkInput || '1', 10) || 1),
                    stampsForReward: Math.max(1, Number.parseInt(stampsForRewardInput || '10', 10) || 10)
                  })
                }
              >
                Save Program Rules
              </Button>
            </div>
          </div>

          <div className="surface-card space-y-4 rounded-3xl border p-5 lg:col-span-6" style={{ borderColor: 'var(--border-subtle)' }}>
            <h2 className="text-[1.0625rem] font-bold">Member Tiers</h2>
            <div className="space-y-2">
              {tiers.map((tier) => (
                <div
                  key={tier.id}
                  className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span className="font-bold">{tier.name}</span>
                  </div>
                  <span className="tabular-nums">
                    {tier.minLifetimePoints.toLocaleString()}+ pts · {(tier.earnMultiplierBps / 10000).toFixed(2)}x earn
                  </span>
                </div>
              ))}
            </div>

            <form
              className="grid grid-cols-3 gap-2 border-t pt-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
              onSubmit={(e) => {
                e.preventDefault();
                upsertTierMutation.mutate();
              }}
            >
              <input
                required
                value={tierName}
                onChange={(e) => setTierName(e.target.value)}
                placeholder="Tier name (e.g. Gold)"
                className="min-h-[38px] rounded-xl border px-2.5"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <input
                type="number"
                min="0"
                value={tierMinPts}
                onChange={(e) => setTierMinPts(e.target.value)}
                placeholder="Min pts"
                className="min-h-[38px] rounded-xl border px-2.5 tabular-nums"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
              <Button type="submit" size="sm" loading={upsertTierMutation.isPending}>
                + Upsert Tier
              </Button>
            </form>
          </div>
        </div>
      ) : null}

      {tab === 'adjustments' ? (
        <div key="tab-adjustments" className="animate-tab-panel grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="surface-card space-y-3.5 rounded-3xl border p-5 lg:col-span-5" style={{ borderColor: 'var(--border-subtle)' }}>
            <h2 className="text-[1.0625rem] font-bold">Manual Points / Stamps Adjustment</h2>
            <div className="space-y-3 text-[0.8125rem]">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--text-secondary)' }}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Search customer by name, email, or phone…"
                  className="min-h-[40px] w-full rounded-full border pr-4 pl-10"
                  style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[0.75rem] font-semibold">Select Customer</label>
                <AnimatedSelect
                  searchable
                  size="sm"
                  aria-label="Customer picker for loyalty adjustment"
                  value={adjCustomerId}
                  onChange={setAdjCustomerId}
                  options={customerList.map((u) => ({
                    value: u.id,
                    label: `${u.displayName} (${u.email ?? u.phone ?? u.id.slice(0, 8)})`
                  }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1 font-semibold">
                  <span>Points Delta</span>
                  <input
                    type="number"
                    value={adjPointsDelta}
                    onChange={(e) => setAdjPointsDelta(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
                <label className="space-y-1 font-semibold">
                  <span>Stamps Delta</span>
                  <input
                    type="number"
                    value={adjStampsDelta}
                    onChange={(e) => setAdjStampsDelta(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 tabular-nums"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </label>
              </div>
              <label className="block space-y-1 font-semibold">
                <span>Audit Reason</span>
                <input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Goodwill adjustment or recovery credit"
                  className="min-h-[40px] w-full rounded-xl border px-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <Button
                className="w-full rounded-full"
                loading={adjustMutation.isPending}
                disabled={!adjCustomerId.trim() || adjReason.trim().length < 3}
                onClick={() => adjustMutation.mutate()}
              >
                Apply Adjustment
              </Button>
            </div>
          </div>

          <div className="surface-card space-y-3 rounded-3xl border p-5 lg:col-span-7" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[1.0625rem] font-bold">Audit Trail</h2>
              <div className="flex flex-wrap items-center gap-2">
            {!isBranchLocked && (staffBranch?.branches.length ?? 0) > 1 ? (
              <button
                type="button"
                onClick={() => setShowAllBranches((v) => !v)}
                className="rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold transition-colors cursor-pointer"
                style={{
                  borderColor: showAllBranches ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: showAllBranches ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                  color: showAllBranches ? 'var(--accent-primary)' : 'var(--text-secondary)'
                }}
              >
                {showAllBranches ? 'All Branches' : staffBranch?.activeBranch?.name ?? 'Branch'}
              </button>
            ) : null}
            <div className="inline-flex rounded-full p-1" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                {(
                  [
                    { id: 'ledger', label: 'Points & Stamps' },
                    { id: 'redemptions', label: 'Pass Redemptions' }
                  ] as const
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setHistorySubTab(sub.id)}
                    className="rounded-full px-3 py-1 text-[0.75rem] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: historySubTab === sub.id ? 'var(--bg-surface)' : 'transparent',
                      color: historySubTab === sub.id ? 'var(--text-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>
          </div>
            </div>

            <div className="space-y-2 text-[0.8125rem]">
              {historyQuery.isLoading ? (
                <div className="space-y-2 py-2" aria-busy="true">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-14 animate-pulse rounded-2xl border"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-subtle)'
                      }}
                    />
                  ))}
                </div>
              ) : historySubTab === 'ledger' ? (
                (history?.ledgerEntries ?? []).length === 0 ? (
                  <EmptyState
                    title="No loyalty points or stamps logged"
                    message={
                      effectiveBranchScopeId
                        ? `No ledger entries recorded at ${staffBranch?.activeBranch?.name ?? 'this branch'} yet.`
                        : 'Points earned, birthday rewards, and manual adjustments will appear here.'
                    }
                  />
                ) : (
                  (history?.ledgerEntries ?? []).slice(0, 15).map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{l.reason}</div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {l.entryType} · {new Date(l.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <span className="shrink-0 font-bold tabular-nums">
                        {l.pointsDelta !== 0
                          ? `${l.pointsDelta > 0 ? '+' : ''}${l.pointsDelta} pts`
                          : `${l.stampsDelta > 0 ? '+' : ''}${l.stampsDelta} stp`}
                      </span>
                    </div>
                  ))
                )
              ) : (history?.redemptions ?? []).length === 0 ? (
                <EmptyState
                  title="No pass redemptions logged"
                  message={
                    effectiveBranchScopeId
                      ? `No drink pass redemptions recorded at ${staffBranch?.activeBranch?.name ?? 'this branch'} yet.`
                      : 'Customer prepaid pass redemptions will appear here once redeemed at checkout.'
                  }
                />
              ) : (
                (history?.redemptions ?? []).slice(0, 15).map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <div>
                      <div className="font-semibold">
                        Order {r.orderNumber ?? r.orderId.slice(0, 8)} · {r.drinksCount} drinks
                      </div>
                      <div className="text-[0.75rem] capitalize" style={{ color: 'var(--text-secondary)' }}>
                        {r.status} · Covered {formatUsdCents(r.coveredAmountCents)}
                      </div>
                    </div>
                    <span className="text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {new Date(r.reservedAt).toLocaleDateString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </PageTransition>
  );
}
