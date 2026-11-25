import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, CheckCircle2, Clock, RefreshCw, ShieldCheck, Ticket } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { formatUsdCents, type CustomerPassDto, type PassPlanDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';

export function LoyaltyPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { locale, t } = useI18n();
  const { customer, isLoading: authLoading } = useCustomerAuth();
  const branchId = useOptionalPickupLocation()?.selectedLocation?.id;
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [paymentMethodByPlan, setPaymentMethodByPlan] = useState<
    Record<string, 'cash' | 'cutluy_khqr'>
  >({});
  const [externalRefByPlan, setExternalRefByPlan] = useState<Record<string, string>>({});
  const [renewPassId, setRenewPassId] = useState<string | null>(null);
  const [guestNameError, setGuestNameError] = useState<string | null>(null);

  const claimStampMutation = useMutation({
    mutationFn: () =>
      api.loyalty.claimStampReward(branchId ? { branchId } : undefined),
    onSuccess: (res) => {
      setGuestNameError(null);
      showToast(
        res.grantedPass
          ? locale === 'km'
            ? 'បានប្តូរត្រាសម្រាប់ភេសជ្ជៈឥតគិតថ្លៃ ១ កែវ!'
            : 'Stamp milestone claimed — 1-drink reward voucher added to My Passes.'
          : locale === 'km'
            ? `បានប្តូរត្រាសម្រាប់ +${res.pointsAwarded} ពិន្ទុ!`
            : `Stamp milestone claimed — +${res.pointsAwarded} bonus points credited.`
      );
      void qc.invalidateQueries({ queryKey: ['loyalty-me'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to claim stamp reward.';
      setGuestNameError(msg);
      showToast(msg, 'error');
    }
  });

  const plansQuery = useQuery({
    queryKey: ['loyalty-plans', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.loyalty.plans(),
    staleTime: 30_000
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
    }) =>
      api.loyalty.createPassPurchase({
        planId: input.planId,
        ...(branchId ? { branchId } : {}),
        ...(input.renewedFromPassId ? { renewedFromPassId: input.renewedFromPassId } : {}),
        paymentMethod: input.paymentMethod,
        ...(input.externalReference?.trim()
          ? { externalReference: input.externalReference.trim() }
          : {})
      }),
    onSuccess: () => {
      setGuestNameError(null);
      setRenewPassId(null);
      showToast(
        locale === 'km'
          ? 'សំណើទិញ Pass ត្រូវបានកត់ត្រា — រង់ចាំបុគ្គលិកផ្ទៀងផ្ទាត់ការទូទាត់។'
          : 'Pass purchase requested — pending counter cash/KHQR verification.'
      );
      void qc.invalidateQueries({ queryKey: ['loyalty-me'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to request pass purchase.';
      setGuestNameError(msg);
      showToast(msg, 'error');
    }
  });

  const summary = meQuery.data;
  const config = summary?.config ?? plansQuery.data?.config;
  const plans = plansQuery.data?.plans ?? [];
  const liveGateBlocked = Boolean(summary?.liveGateBlocked || plansQuery.data?.liveGateBlocked);

  if (authLoading) {
    return (
      <div className="surface-card rounded-2xl p-6 text-center text-[0.9375rem]">
        {locale === 'km' ? 'កំពុងផ្ទុក...' : 'Loading loyalty & passes...'}
      </div>
    );
  }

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

  function renderPlanTitle(plan: PassPlanDto): string {
    return locale === 'km' && plan.nameKm ? plan.nameKm : plan.name;
  }

  function renderPlanDescription(plan: PassPlanDto): string | null {
    if (locale === 'km' && plan.descriptionKm) return plan.descriptionKm;
    return plan.description;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {!embedded ? (
          <div>
            <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
              {t('loyalty.title')}
            </h1>
            <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              {t('loyalty.subtitle')}
            </p>
          </div>
        ) : (
          <div>
            <h2 className="font-display text-[1.25rem] font-semibold tracking-tight">
              {t('loyalty.title')}
            </h2>
            <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              {t('loyalty.subtitle')}
            </p>
          </div>
        )}
        {config ? (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[0.75rem] font-semibold"
            style={{
              backgroundColor: 'var(--accent-tint)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent-primary)'
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {config.policyApprovalStatus === 'approved_live'
                ? locale === 'km'
                  ? 'គោលការណ៍សកម្មផ្លូវការ'
                  : 'Approved Live Policy'
                : t('loyalty.staging_notice')}
            </span>
          </span>
        ) : null}
      </div>

      {guestNameError ? <ErrorBanner title="Pass request issue" message={guestNameError} /> : null}

      {liveGateBlocked ? (
        <div
          role="status"
          className="rounded-2xl border px-4 py-3 text-[0.875rem] font-medium"
          style={{
            backgroundColor: 'var(--signal-preparing-bg)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--signal-preparing)'
          }}
        >
          {t('loyalty.live_gate_blocked')}
        </div>
      ) : null}

      {!customer ? (
        <EmptyState
          title={locale === 'km' ? 'ចូលគណនីដើម្បីមើលពិន្ទុ និង Pass' : 'Sign in to view your rewards & passes'}
          message={
            locale === 'km'
              ? 'សមតុល្យពិន្ទុ ត្រា និងកញ្ចប់ Pass ភេសជ្ជៈរបស់អ្នក ត្រូវបានភ្ជាប់រវាង Web និង Telegram Mini App។'
              : 'Your Kampot Coffee points, drink stamps, and prepaid passes sync across Web and Telegram Mini App.'
          }
          action={
            <Button onClick={() => navigate(toTenant('/auth?redirect=/rewards'))}>
              {t('auth.sign_in')}
            </Button>
          }
        />
      ) : summary ? (
        <>
          {/* Points, Stamps & Tier Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="surface-card rounded-2xl p-4">
              <div className="text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('loyalty.points')}
              </div>
              <div className="mt-1 font-display text-[1.75rem] font-bold tabular-nums">
                {summary.availablePoints.toLocaleString()} pts
              </div>
              <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {locale === 'km'
                  ? `ពិន្ទុសរុប ${summary.pointsBalance.toLocaleString()} (កក់ទុក ${summary.reservedPoints.toLocaleString()})`
                  : `Balance ${summary.pointsBalance.toLocaleString()} (${summary.reservedPoints} reserved)`}
                {summary.config.pointValueCents > 0
                  ? ` · 100 pts = ${formatUsdCents(summary.config.pointValueCents * 100)}`
                  : ''}
              </div>
            </div>

            <div className="surface-card rounded-2xl p-4">
              <div className="text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('loyalty.stamps')}
              </div>
              <div className="mt-1 font-display text-[1.75rem] font-bold tabular-nums">
                {summary.stampsBalance} / {summary.config.stampsForReward}
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((summary.stampsBalance / Math.max(1, summary.config.stampsForReward)) * 100))}%`,
                    backgroundColor: 'var(--accent-primary)'
                  }}
                />
              </div>
              <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {locale === 'km'
                  ? `នៅសល់ ${summary.stampsUntilReward} ត្រាទៀតសម្រាប់រង្វាន់`
                  : `${summary.stampsUntilReward} more eligible drinks to next milestone`}
              </div>
              {summary.stampRewardOffer ? (
                <div className="mt-2 space-y-2 border-t pt-2 text-[0.75rem]" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {locale === 'km' && summary.stampRewardOffer.labelKm
                      ? summary.stampRewardOffer.labelKm
                      : summary.stampRewardOffer.label}
                  </div>
                  {summary.stampRewardOffer.isAvailable && !liveGateBlocked ? (
                    <Button
                      size="sm"
                      loading={claimStampMutation.isPending}
                      onClick={() => claimStampMutation.mutate()}
                    >
                      {t('loyalty.claim_stamp_reward')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="surface-card rounded-2xl p-4">
              <div className="text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('loyalty.tier')}
              </div>
              <div className="mt-1 flex items-center gap-2 font-display text-[1.375rem] font-bold">
                <Award className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <span>
                  {summary.currentTier
                    ? locale === 'km' && summary.currentTier.nameKm
                      ? summary.currentTier.nameKm
                      : summary.currentTier.name
                    : 'Starter'}
                </span>
              </div>
              <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {summary.nextTier
                  ? locale === 'km'
                    ? `ខ្វះ ${summary.pointsToNextTier} ពិន្ទុ ដើម្បីដល់ ${summary.nextTier.nameKm ?? summary.nextTier.name}`
                    : `${summary.pointsToNextTier} lifetime pts to ${summary.nextTier.name}`
                  : locale === 'km'
                    ? 'កម្រិតខ្ពស់បំផុត'
                    : 'Top member tier reached'}
              </div>
            </div>
          </div>

          {/* Pending Pass Purchases */}
          {summary.pendingPurchases.length > 0 ? (
            <div className="surface-card space-y-2 rounded-2xl p-4">
              <div className="flex items-center gap-2 text-[0.9375rem] font-semibold">
                <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <span>{t('loyalty.pending_verify')}</span>
              </div>
              <div className="space-y-2">
                {summary.pendingPurchases.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div>
                      <span className="font-semibold">{p.planName}</span> · {formatUsdCents(p.amountCents)} ·{' '}
                      <span className="uppercase">{p.paymentMethod}</span>
                      {p.externalReference ? ` (${p.externalReference})` : ''}
                      {p.termsSnapshot ? (
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          Locked terms: {p.termsSnapshot.totalDrinks} drinks · {p.termsSnapshot.validityDays}d · cap{' '}
                          {formatUsdCents(p.termsSnapshot.coveredUnitCapCents)}
                        </div>
                      ) : null}
                    </div>
                    <span className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold" style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}>
                      {p.verificationStatus}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* My Passes */}
          <div className="space-y-3">
            <h2 className="font-display text-[1.25rem] font-semibold">{t('loyalty.passes_title')}</h2>
            {summary.passes.length === 0 ? (
              <div className="surface-card rounded-2xl p-4 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                {locale === 'km'
                  ? 'អ្នកមិនទាន់មានកញ្ចប់ Pass សកម្មនៅឡើយទេ។ សូមជ្រើសរើសកញ្ចប់ខាងក្រោម។'
                  : 'You have no prepaid passes yet. Request a drink pass or membership below.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {summary.passes.map((pass: CustomerPassDto) => (
                  <div key={pass.id} className="surface-card space-y-2 rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold">{pass.planName}</div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {pass.termsSnapshot.eligibleCategorySlugs.length > 0
                            ? pass.termsSnapshot.eligibleCategorySlugs.join(', ')
                            : 'All menu items'}{' '}
                          · Cap {formatUsdCents(pass.termsSnapshot.coveredUnitCapCents)}/drink
                        </div>
                      </div>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase"
                        style={{
                          backgroundColor: pass.status === 'active' ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                          color: pass.status === 'active' ? 'var(--accent-primary)' : 'var(--text-secondary)'
                        }}
                      >
                        {pass.status}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between text-[0.875rem]">
                      <span>
                        <strong>{pass.availableDrinks}</strong> / {pass.totalDrinks}{' '}
                        {locale === 'km' ? 'កែវនៅសល់' : 'drinks available'}
                        {pass.reservedDrinks > 0 ? ` (${pass.reservedDrinks} reserved)` : ''}
                      </span>
                      <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Exp {new Date(pass.expiresAt).toLocaleDateString()}
                      </span>
                    </div>
                    {pass.status === 'active' ? (
                      <div className="flex gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setRenewPassId(pass.id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('loyalty.renew_pass')}</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      ) : null}

      {/* Available Prepaid Plans */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-[1.25rem] font-semibold">{t('loyalty.plans_title')}</h2>
          {renewPassId ? (
            <Button size="sm" variant="secondary" onClick={() => setRenewPassId(null)}>
              Cancel renewal mode
            </Button>
          ) : null}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {plans.map((plan) => (
            <div key={plan.id} className="surface-card flex flex-col justify-between gap-3 rounded-2xl p-4">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <Ticket className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span>{renderPlanTitle(plan)}</span>
                  </div>
                  <div className="font-display text-[1.125rem] font-bold tabular-nums">
                    {formatUsdCents(plan.priceCents)}
                  </div>
                </div>
                {renderPlanDescription(plan) ? (
                  <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {renderPlanDescription(plan)}
                  </p>
                ) : null}
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {plan.totalDrinks} drinks · {plan.validityDays} days · max {plan.maxDrinksPerDay ?? '∞'}/day ·
                  covers up to {formatUsdCents(plan.coveredUnitCapCents)}/drink
                </div>
              </div>

              <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap gap-1.5">
                  {(['cash', 'cutluy_khqr'] as const).map((m) => {
                    const active = (paymentMethodByPlan[plan.id] ?? 'cash') === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethodByPlan((prev) => ({ ...prev, [plan.id]: m }))}
                        className="rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold"
                        style={{
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                          color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                        }}
                      >
                        {m === 'cash' ? 'Cash' : 'CutLuy KHQR'}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={externalRefByPlan[plan.id] ?? ''}
                  onChange={(e) =>
                    setExternalRefByPlan((prev) => ({ ...prev, [plan.id]: e.target.value }))
                  }
                  placeholder={locale === 'km' ? 'លេខយោងវិក្កយបត្រ (ស្រេចចិត្ត)' : 'Receipt / KHQR reference (optional)'}
                  className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
                <Button
                  size="sm"
                  className="w-full"
                  loading={requestPurchaseMutation.isPending}
                  onClick={() => handleBuyOrRenew(plan, renewPassId)}
                >
                  {renewPassId ? t('loyalty.renew_pass') : t('loyalty.buy_pass')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Ledger & Pass Redemptions */}
      {summary ? (
        <div className="surface-card space-y-3 rounded-2xl p-4">
          <h2 className="font-display text-[1.125rem] font-semibold">{t('loyalty.history')}</h2>
          {summary.ledgerEntries.length === 0 && summary.redemptions.length === 0 ? (
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              {locale === 'km' ? 'មិនទាន់មានប្រវត្តិពិន្ទុ ឬការប្រើ Pass នៅឡើយទេ។' : 'No points or pass transactions recorded yet.'}
            </p>
          ) : (
            <div className="space-y-2 text-[0.8125rem]">
              {summary.ledgerEntries.slice(0, 10).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="font-medium">{entry.reason}</div>
                    <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {entry.entryType} · {new Date(entry.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="text-right font-semibold tabular-nums">
                    {entry.pointsDelta !== 0 ? `${entry.pointsDelta > 0 ? '+' : ''}${entry.pointsDelta} pts ` : ''}
                    {entry.stampsDelta !== 0 ? `${entry.stampsDelta > 0 ? '+' : ''}${entry.stampsDelta} stamps` : ''}
                  </div>
                </div>
              ))}
              {summary.redemptions.slice(0, 8).map((red) => (
                <div
                  key={red.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <div>
                      <div className="font-medium">
                        Pass {red.drinksCount} drink(s) · Order {red.orderNumber ?? red.orderId.slice(0, 8)}
                      </div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {red.status} · Covered {formatUsdCents(red.coveredAmountCents)}
                        {red.upgradeChargeCents > 0 ? ` · Upgrade ${formatUsdCents(red.upgradeChargeCents)}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className="text-[0.75rem] font-semibold uppercase">{red.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
