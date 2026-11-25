import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  Clock,
  Coffee,
  Gift,
  History,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Ticket
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { formatUsdCents, type CustomerPassDto, type PassPlanDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../design-system/InfiniteScrollList.js';
import { LoyaltyPageSkeleton } from '../../design-system/PageSkeletons.js';
import {
  AnimatedCounter,
  AnimatedProgressBar,
  PageTransition,
  StaggerItem,
  StaggerList
} from '../../design-system/MotionPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';

export function LoyaltyPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const { t, locale } = useI18n();
  const { customer } = useCustomerAuth();
  const selectedLocation = useOptionalPickupLocation()?.selectedLocation;
  const branchId = selectedLocation?.id;

  const [paymentMethodByPlan, setPaymentMethodByPlan] = useState<
    Record<string, 'cash' | 'cutluy_khqr'>
  >({});
  const [externalRefByPlan, setExternalRefByPlan] = useState<Record<string, string>>({});
  const [renewPassId, setRenewPassId] = useState<string | null>(null);
  const [purchasingPlanId, setPurchasingPlanId] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<'points' | 'passes'>('points');

  const claimStampMutation = useMutation({
    mutationFn: () =>
      api.loyalty.claimStampReward(branchId ? { branchId } : undefined),
    onSuccess: (res) => {
      showToast(
        res.grantedPass
          ? locale === 'kh'
            ? 'ទទួលបានសំបុត្រភេសជ្ជៈឥតគិតថ្លៃ!'
            : `Stamp reward claimed: ${res.grantedPass.planName}`
          : locale === 'kh'
            ? `ទទួលបាន +${res.pointsAwarded} ពិន្ទុ!`
            : `Stamp reward claimed (+${res.pointsAwarded} pts)`
      );
      void qc.invalidateQueries({ queryKey: ['loyalty-me'] });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError ? err.message : 'Failed to claim stamp reward.';
      showToast(msg, 'error');
    }
  });

  const plansQuery = useQuery({
    queryKey: ['loyalty-plans', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.loyalty.plans()
  });

  const meQuery = useQuery({
    queryKey: ['loyalty-me', customer?.id ?? 'anon'],
    queryFn: () => api.loyalty.me(),
    enabled: Boolean(customer)
  });

  const requestPurchaseMutation = useMutation({
    mutationFn: (input: {
      planId: string;
      renewedFromPassId?: string;
      paymentMethod: 'cash' | 'cutluy_khqr';
      externalReference?: string;
    }) => {
      setPurchasingPlanId(input.planId);
      return api.loyalty.createPassPurchase({
        planId: input.planId,
        ...(branchId ? { branchId } : {}),
        ...(input.renewedFromPassId ? { renewedFromPassId: input.renewedFromPassId } : {}),
        paymentMethod: input.paymentMethod,
        ...(input.externalReference?.trim()
          ? { externalReference: input.externalReference.trim() }
          : {})
      });
    },
    onSettled: () => {
      setPurchasingPlanId(null);
    },
    onSuccess: () => {
      showToast(
        locale === 'kh'
          ? 'សំណើទិញ Pass ត្រូវបានបញ្ជូន — កំពុងរង់ចាំការផ្ទៀងផ្ទាត់ពីបុគ្គលិក។'
          : 'Pass purchase request submitted for barista cash verification.'
      );
      setRenewPassId(null);
      void qc.invalidateQueries({ queryKey: ['loyalty-me'] });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError ? err.message : 'Failed to submit pass request.';
      showToast(msg, 'error');
    }
  });

  const config = meQuery.data?.config ?? plansQuery.data?.config;
  const plans = plansQuery.data?.plans ?? [];
  const summary = meQuery.data;
  const liveGateBlocked = Boolean(meQuery.data?.liveGateBlocked ?? plansQuery.data?.liveGateBlocked);
  const stampOffer = summary?.stampRewardOffer ?? null;

  function handleBuyOrRenew(plan: PassPlanDto, renewTarget?: string | null) {
    if (!customer) {
      navigate(toTenant('/auth?redirect=/rewards'));
      return;
    }
    const method = paymentMethodByPlan[plan.id] ?? 'cash';
    const ref = externalRefByPlan[plan.id];
    requestPurchaseMutation.mutate({
      planId: plan.id,
      renewedFromPassId: renewTarget ?? undefined,
      paymentMethod: method,
      externalReference: ref
    });
  }

  function localizedPlanName(plan: PassPlanDto): string {
    return locale === 'kh' && plan.nameKh ? plan.nameKh : plan.name;
  }

  function localizedPlanDesc(plan: PassPlanDto): string | null {
    if (locale === 'kh' && plan.descriptionKh) return plan.descriptionKh;
    return plan.description;
  }

  const stampPercent = summary
    ? Math.min(100, Math.round((summary.stampsBalance / Math.max(1, config?.stampsForReward ?? 10)) * 100))
    : 0;

  const ledgerScroll = useInfiniteScroll(summary?.ledgerEntries ?? [], {
    initialCount: 15,
    step: 15,
    resetKey: historyTab
  });
  const redemptionsScroll = useInfiniteScroll(summary?.redemptions ?? [], {
    initialCount: 15,
    step: 15,
    resetKey: historyTab
  });

  if (plansQuery.isLoading || (Boolean(customer) && meQuery.isLoading && !summary)) {
    return <LoyaltyPageSkeleton />;
  }

  return (
    <PageTransition className={embedded ? 'w-full space-y-6' : 'mx-auto w-full max-w-5xl space-y-8'}>
      {!embedded ? (
        <header className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-[1.875rem] font-bold tracking-tight">
                {t('loyalty.title')}
              </h1>
              <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
                {t('loyalty.subtitle')}
              </p>
            </div>
            {summary?.currentTier ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[0.75rem] font-bold"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                <Award className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{summary.currentTier.name} Member</span>
              </span>
            ) : null}
          </div>
        </header>
      ) : (
        <div className="space-y-1">
          <h2 className="font-display text-[1.25rem] font-semibold tracking-tight">
            {t('loyalty.title')}
          </h2>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {t('loyalty.subtitle')}
          </p>
        </div>
      )}

      {config && config.policyApprovalStatus !== 'approved_live' ? (
        <div
          className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-[0.8125rem]"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-secondary)'
          }}
        >
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: 'var(--accent-primary)' }}
            aria-hidden="true"
          />
          <div>
            {locale === 'kh'
              ? 'កម្មវិធីសន្សំពិន្ទុ និងកាតកំពុងដំណើរការកំណត់រចនាសម្ព័ន្ធមុនពេលបើកដំណើរការពេញលេញ។'
              : t('loyalty.staging_notice')}
          </div>
        </div>
      ) : null}

      {liveGateBlocked ? (
        <ErrorBanner
          title="Rewards Temporarily Paused in Live Environment"
          message={t('loyalty.live_gate_blocked')}
        />
      ) : null}

      {!customer ? (
        <EmptyState
          title="Sign in to track Points, Stamps & Drink Passes"
          message="Your Kampot Coffee rewards wallet stays synced across web ordering and the Telegram Mini App."
          action={
            <Button className="rounded-full" onClick={() => navigate(toTenant('/auth?redirect=/rewards'))}>
              {t('auth.sign_in')}
            </Button>
          }
        />
      ) : summary ? (
        <>
          {/* Apple Wallet Hero Cards */}
          <StaggerList className="grid gap-4 md:grid-cols-3">
            {/* Card 1: Points Balance */}
            <StaggerItem>
              <div
                className="relative flex h-full flex-col justify-between overflow-hidden rounded-[24px] p-5 text-white shadow-md"
                style={{
                  background: 'linear-gradient(135deg, #0D2E1F 0%, #155336 60%, #1E7149 100%)'
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider backdrop-blur-sm">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>{t('loyalty.points')}</span>
                  </span>
                  <span className="text-[0.75rem] text-white/75 tabular-nums">
                    Lifetime {summary.lifetimePointsEarned.toLocaleString()}
                  </span>
                </div>
                <div className="my-4">
                  <div className="font-display text-[2.25rem] font-extrabold leading-none tracking-tight tabular-nums">
                    <AnimatedCounter
                      value={summary.availablePoints}
                      format={(n) => `${n.toLocaleString()} pts`}
                    />
                  </div>
                  <p className="mt-1.5 text-[0.75rem] text-white/80">
                    {summary.reservedPoints > 0
                      ? `${summary.reservedPoints} pts reserved in open checkout · `
                      : ''}
                    {summary.config.pointValueCents > 0
                      ? `100 pts = ${formatUsdCents(summary.config.pointValueCents * 100)} discount`
                      : 'Points active'}
                  </p>
                </div>
                <div className="text-[0.75rem] font-medium text-white/80">
                  {summary.pointsExpiresAt
                    ? `Expires ${new Date(summary.pointsExpiresAt).toLocaleDateString()}`
                    : 'No immediate point expiry'}
                </div>
              </div>
            </StaggerItem>

            {/* Card 2: Interactive Stamp Card */}
            <StaggerItem>
              <div
                className="surface-card flex h-full flex-col justify-between rounded-[24px] border p-5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="inline-flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Coffee className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span>{t('loyalty.stamps')}</span>
                  </span>
                  <span className="tabular-nums text-[0.875rem] font-extrabold" style={{ color: 'var(--accent-primary)' }}>
                    {summary.stampsBalance} / {config?.stampsForReward ?? 10}
                  </span>
                </div>

                <div className="my-3 space-y-2.5">
                  <AnimatedProgressBar percent={stampPercent} />
                  <div className="grid grid-cols-5 gap-1.5">
                    {Array.from({ length: Math.min(10, Math.max(5, config?.stampsForReward ?? 10)) }).map(
                      (_, idx) => {
                        const filled = idx < summary.stampsBalance;
                        return (
                          <div
                            key={idx}
                            className="flex h-7 items-center justify-center rounded-lg border text-[0.6875rem] font-bold transition-colors"
                            style={{
                              borderColor: filled ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              backgroundColor: filled ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                              color: filled ? 'var(--accent-primary)' : 'var(--text-secondary)'
                            }}
                          >
                            {filled ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : idx + 1}
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>

                <div>
                  {stampOffer?.isAvailable ? (
                    <Button
                      size="sm"
                      className="w-full rounded-full"
                      loading={claimStampMutation.isPending}
                      onClick={() => claimStampMutation.mutate()}
                    >
                      <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t('loyalty.claim_stamp_reward')}</span>
                    </Button>
                  ) : (
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {summary.stampsUntilReward === 0
                        ? 'Reward threshold reached!'
                        : `${summary.stampsUntilReward} more verified drink(s) until your next reward`}
                    </p>
                  )}
                </div>
              </div>
            </StaggerItem>

            {/* Card 3: Membership Tier */}
            <StaggerItem>
              <div
                className="relative flex h-full flex-col justify-between overflow-hidden rounded-[24px] p-5 text-white shadow-md"
                style={{
                  background: 'linear-gradient(135deg, #241914 0%, #4E3426 60%, #7C523B 100%)'
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider backdrop-blur-sm">
                    <Award className="h-3 w-3" aria-hidden="true" />
                    <span>{t('loyalty.tier')}</span>
                  </span>
                  {summary.currentTier ? (
                    <span className="text-[0.75rem] font-bold text-amber-200 tabular-nums">
                      {summary.currentTier.earnMultiplierBps / 100}% rate
                    </span>
                  ) : null}
                </div>
                <div className="my-4">
                  <div className="font-display text-[1.625rem] font-extrabold tracking-tight">
                    {summary.currentTier ? summary.currentTier.name : 'Starter'}
                  </div>
                  <p className="mt-1 text-[0.75rem] text-white/80">
                    {summary.nextTier
                      ? `${summary.pointsToNextTier.toLocaleString()} more lifetime pts to ${summary.nextTier.name}`
                      : 'Top membership tier unlocked'}
                  </p>
                </div>
                {summary.nextTier ? (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                      <div
                        className="h-full rounded-full bg-amber-300 transition-all duration-500"
                        style={{
                          width: `${Math.min(100, Math.round((summary.lifetimePointsEarned / Math.max(1, summary.nextTier.minLifetimePoints)) * 100))}%`
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="text-[0.75rem] text-amber-200 font-semibold">Maximum perks active</div>
                )}
              </div>
            </StaggerItem>
          </StaggerList>

          {/* Pending Pass Purchase Requests */}
          {summary.pendingPurchases.length > 0 ? (
            <section
              className="rounded-2xl border p-4 space-y-2.5"
              style={{
                borderColor: 'var(--signal-preparing)',
                backgroundColor: 'var(--signal-preparing-bg)'
              }}
            >
              <div className="flex items-center gap-2 text-[0.875rem] font-bold">
                <Clock className="h-4 w-4" aria-hidden="true" />
                <span>{t('loyalty.pending_verify')}</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {summary.pendingPurchases.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-[0.8125rem]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)'
                    }}
                  >
                    <div>
                      <div className="font-semibold">{p.planName}</div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {formatUsdCents(p.amountCents)} · {p.paymentMethod === 'cash' ? 'Cash at Counter' : 'External KHQR'}
                        {p.externalReference ? ` (${p.externalReference})` : ''}
                      </div>
                    </div>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold"
                      style={{ backgroundColor: 'var(--signal-preparing-bg)', color: 'var(--signal-preparing)' }}
                    >
                      {p.verificationStatus.replace(/_/g, ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {/* Apple Wallet Pass Cards */}
          <section className="space-y-3.5">
            <h2 className="font-display text-[1.25rem] font-bold tracking-tight">
              {t('loyalty.passes_title')}
            </h2>
            {summary.passes.length === 0 ? (
              <EmptyState
                title="No drink passes in your wallet yet"
                message="Select any Pass Plan below and verify cash or KHQR payment at the bar counter."
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {summary.passes.map((pass: CustomerPassDto) => {
                  const pct = Math.min(100, Math.round((pass.availableDrinks / Math.max(1, pass.totalDrinks)) * 100));
                  const isActive = pass.status === 'active';
                  return (
                    <div
                      key={pass.id}
                      className="surface-card flex flex-col justify-between gap-4 rounded-[24px] border p-5"
                      style={{
                        borderColor: isActive ? 'var(--accent-primary)' : 'var(--border-subtle)'
                      }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                            style={{
                              backgroundColor: isActive ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                              color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)'
                            }}
                          >
                            <Ticket className="h-5 w-5" aria-hidden="true" />
                          </div>
                          <div>
                            <h3 className="font-bold text-[1rem]">{pass.planName}</h3>
                            <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                              {pass.termsSnapshot.eligibleCategorySlugs.length > 0
                                ? pass.termsSnapshot.eligibleCategorySlugs.join(', ')
                                : 'All Drinks'}{' '}
                              · Cap {formatUsdCents(pass.termsSnapshot.coveredUnitCapCents)}/drink
                            </p>
                          </div>
                        </div>
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
                          style={{
                            backgroundColor: isActive ? 'var(--signal-ready-bg)' : 'var(--bg-subtle)',
                            color: isActive ? 'var(--signal-ready)' : 'var(--text-secondary)'
                          }}
                        >
                          {pass.status}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-baseline justify-between text-[0.8125rem]">
                          <span>
                            {pass.availableDrinks} / {pass.totalDrinks} drinks available
                            {pass.reservedDrinks > 0 ? (
                              <span className="ml-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                ({pass.reservedDrinks} reserved)
                              </span>
                            ) : null}
                          </span>
                          <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            Exp {new Date(pass.expiresAt).toLocaleDateString()}
                          </span>
                        </div>
                        <AnimatedProgressBar percent={pct} />
                      </div>

                      {isActive ? (
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant={renewPassId === pass.id ? 'primary' : 'secondary'}
                            className="rounded-full"
                            onClick={() => setRenewPassId(renewPassId === pass.id ? null : pass.id)}
                          >
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{renewPassId === pass.id ? 'Renewing Selected' : t('loyalty.renew_pass')}</span>
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Pass Plans Catalog */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[1.25rem] font-bold tracking-tight">
              {t('loyalty.plans_title')}
            </h2>
            {renewPassId ? (
              <p className="text-[0.8125rem] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                Renewal mode active — unused carryover drinks roll forward when staff approves.
              </p>
            ) : null}
          </div>
          {renewPassId ? (
            <Button size="sm" variant="secondary" className="rounded-full" onClick={() => setRenewPassId(null)}>
              Cancel Renewal Mode
            </Button>
          ) : null}
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => {
            const method = paymentMethodByPlan[plan.id] ?? 'cash';
            const isBusy = purchasingPlanId === plan.id && requestPurchaseMutation.isPending;
            return (
              <div
                key={plan.id}
                className="surface-card flex flex-col justify-between gap-4 rounded-[24px] border p-5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[1.0625rem] font-bold leading-snug">
                        {localizedPlanName(plan)}
                      </h3>
                      <span className="text-[0.75rem] capitalize" style={{ color: 'var(--text-secondary)' }}>
                        {plan.planType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <span
                      className="rounded-full px-3 py-1 tabular-nums text-[0.9375rem] font-extrabold"
                      style={{
                        backgroundColor: 'var(--accent-tint)',
                        color: 'var(--price-accent)'
                      }}
                    >
                      {formatUsdCents(plan.priceCents)}
                    </span>
                  </div>

                  {localizedPlanDesc(plan) ? (
                    <p className="text-[0.8125rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {localizedPlanDesc(plan)}
                    </p>
                  ) : null}

                  <div
                    className="rounded-xl px-3 py-2 text-[0.75rem] font-medium"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {plan.totalDrinks} drinks · {plan.validityDays} days · max{' '}
                    {plan.maxDrinksPerDay ?? 'unlimited'}/day · covers up to{' '}
                    {formatUsdCents(plan.coveredUnitCapCents)}/drink
                  </div>
                </div>

                <div className="space-y-2.5 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['cash', 'cutluy_khqr'] as const).map((m) => {
                      const active = method === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            setPaymentMethodByPlan((prev) => ({ ...prev, [plan.id]: m }))
                          }
                          className="min-h-[34px] rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                            color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                          }}
                        >
                          {m === 'cash' ? 'Pay Cash' : 'CutLuy KHQR'}
                        </button>
                      );
                    })}
                  </div>

                  {method === 'cutluy_khqr' ? (
                    <input
                      type="text"
                      placeholder="Receipt / KHQR reference"
                      value={externalRefByPlan[plan.id] ?? ''}
                      onChange={(e) =>
                        setExternalRefByPlan((prev) => ({ ...prev, [plan.id]: e.target.value }))
                      }
                      className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  ) : null}

                  <Button
                    size="sm"
                    className="w-full rounded-full"
                    loading={isBusy}
                    loadingLabel="Submitting…"
                    disabled={liveGateBlocked || (requestPurchaseMutation.isPending && !isBusy)}
                    onClick={() => handleBuyOrRenew(plan, renewPassId)}
                  >
                    {renewPassId ? t('loyalty.renew_pass') : t('loyalty.buy_pass')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Tabbed Wallet History */}
      {summary ? (
        <section className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-[1.125rem] font-bold">
              <History className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <span>{t('loyalty.history')}</span>
            </h2>
            <div
              className="inline-flex rounded-full p-1"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
              role="tablist"
            >
              {(
                [
                  { id: 'points', label: `Points (${summary.ledgerEntries.length})` },
                  { id: 'passes', label: `Pass Uses (${summary.redemptions.length})` }
                ] as const
              ).map((tab) => {
                const active = historyTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setHistoryTab(tab.id)}
                    className="rounded-full px-3.5 py-1 text-[0.75rem] font-semibold transition-all cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="surface-card rounded-[24px] border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
            {historyTab === 'points' ? (
              summary.ledgerEntries.length === 0 ? (
                <EmptyState
                  title="No points activity yet"
                  message="Points and Kampot coffee stamps earned from orders will appear here."
                />
              ) : (
                <>
                  <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {ledgerScroll.visibleItems.map((entry) => (
                      <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5 text-[0.8125rem]">
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{entry.reason}</div>
                          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums font-bold">
                          {entry.pointsDelta !== 0 ? (
                            <span
                              style={{
                                color:
                                  entry.pointsDelta > 0
                                    ? 'var(--signal-ready)'
                                    : 'var(--signal-danger)'
                              }}
                            >
                              {entry.pointsDelta > 0 ? `+${entry.pointsDelta}` : entry.pointsDelta} pts
                            </span>
                          ) : null}
                          {entry.stampsDelta !== 0 ? (
                            <span className="ml-2" style={{ color: 'var(--accent-primary)' }}>
                              {entry.stampsDelta > 0 ? `+${entry.stampsDelta}` : entry.stampsDelta} stp
                            </span>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <InfiniteScrollSentinel
                    hasMore={ledgerScroll.hasMore}
                    remainingCount={ledgerScroll.remainingCount}
                    sentinelRef={ledgerScroll.sentinelRef}
                    onLoadMore={ledgerScroll.loadMore}
                    itemLabel="entries"
                  />
                </>
              )
            ) : summary.redemptions.length === 0 ? (
              <EmptyState
                title="No drink pass redemptions yet"
                message="Redeem a drink pass at checkout to see covered cup history here."
              />
            ) : (
              <>
                <ul className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {redemptionsScroll.visibleItems.map((red) => (
                    <li key={red.id} className="flex items-center justify-between gap-3 py-2.5 text-[0.8125rem]">
                      <div className="min-w-0">
                        <div className="font-semibold">
                          Order {red.orderNumber ?? red.orderId.slice(0, 8)} · {red.drinksCount}{' '}
                          {red.drinksCount === 1 ? 'drink' : 'drinks'}
                        </div>
                        <div className="text-[0.75rem] capitalize" style={{ color: 'var(--text-secondary)' }}>
                          {red.status} · Covered {formatUsdCents(red.coveredAmountCents)}
                          {red.upgradeChargeCents > 0
                            ? ` · Upgrade ${formatUsdCents(red.upgradeChargeCents)}`
                            : ''}
                        </div>
                      </div>
                      <span className="shrink-0 text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {new Date(red.reservedAt).toLocaleDateString()}
                      </span>
                    </li>
                  ))}
                </ul>
                <InfiniteScrollSentinel
                  hasMore={redemptionsScroll.hasMore}
                  remainingCount={redemptionsScroll.remainingCount}
                  sentinelRef={redemptionsScroll.sentinelRef}
                  onLoadMore={redemptionsScroll.loadMore}
                  itemLabel="redemptions"
                />
              </>
            )}
          </div>
        </section>
      ) : null}
    </PageTransition>
  );
}
