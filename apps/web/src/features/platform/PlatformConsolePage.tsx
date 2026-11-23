import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, ClipboardCheck, Layers, ShieldAlert, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents } from '@coffee/shared';
import { BrandMark } from '../../design-system/BrandMark.js';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner, SectionCard } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api } from '../../lib/apiClient.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

type Tab = 'applications' | 'merchants' | 'plans' | 'audit' | 'apply';

export function PlatformConsolePage() {
  const { customer } = useCustomerAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('applications');

  // Application submission form (open onboarding intake)
  const [bizName, setBizName] = useState('');
  const [requestedSlug, setRequestedSlug] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [baseCurrency, setBaseCurrency] = useState<'USD' | 'KHR'>('USD');
  const [notes, setNotes] = useState('');
  const [provisionedSecret, setProvisionedSecret] = useState<string | null>(null);

  const isPlatformOperator = Boolean(customer?.platformRole);

  const plansQuery = useQuery({
    queryKey: ['platform-plans'],
    queryFn: () => api.platform.listPlans()
  });

  const appsQuery = useQuery({
    queryKey: ['platform-applications'],
    queryFn: () => api.platform.listApplications(),
    enabled: isPlatformOperator
  });

  const merchantsQuery = useQuery({
    queryKey: ['platform-merchants'],
    queryFn: () => api.platform.listMerchants(),
    enabled: isPlatformOperator
  });

  const auditQuery = useQuery({
    queryKey: ['platform-audit'],
    queryFn: () => api.platform.auditLogs(),
    enabled: isPlatformOperator && tab === 'audit'
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      api.platform.submitApplication({
        businessName: bizName.trim(),
        requestedSlug: requestedSlug.trim().toLowerCase(),
        ownerName: ownerName.trim(),
        ownerEmail: ownerEmail.trim(),
        baseCurrency,
        notes: notes.trim() || undefined
      }),
    onSuccess: () => {
      showToast('Merchant application submitted for platform operator review.', 'neutral');
      setBizName('');
      setRequestedSlug('');
      setOwnerName('');
      setOwnerEmail('');
      setNotes('');
      void queryClient.invalidateQueries({ queryKey: ['platform-applications'] });
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : 'Unable to submit application.', 'error');
    }
  });

  const reviewMutation = useMutation({
    mutationFn: ({
      id,
      decision,
      planCode
    }: {
      id: string;
      decision: 'approve' | 'reject';
      planCode?: string;
    }) =>
      api.platform.reviewApplication(id, {
        decision,
        planCode: planCode ?? 'growth',
        activateImmediately: decision === 'approve'
      }),
    onSuccess: (res) => {
      if (res.ownerTemporaryPassword) {
        setProvisionedSecret(
          `Owner temporary password for ${res.application.ownerEmail}: ${res.ownerTemporaryPassword}`
        );
      }
      showToast(`Application ${res.application.status}.`, 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['platform-applications'] });
      void queryClient.invalidateQueries({ queryKey: ['platform-merchants'] });
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : 'Review action failed.', 'error');
    }
  });

  const statusMutation = useMutation({
    mutationFn: ({ merchantId, status }: { merchantId: string; status: string }) =>
      api.platform.updateMerchantStatus(merchantId, { status }),
    onSuccess: () => {
      showToast('Merchant status updated.', 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['platform-merchants'] });
    }
  });

  const assignPlanMutation = useMutation({
    mutationFn: ({
      merchantId,
      planId,
      status
    }: {
      merchantId: string;
      planId: string;
      status: string;
    }) =>
      api.platform.assignSubscription(merchantId, {
        planId,
        status,
        note: 'Manually assigned from Platform Console'
      }),
    onSuccess: () => {
      showToast('SaaS subscription manually updated (no auto-charging).', 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['platform-merchants'] });
    }
  });

  return (
    <div className="min-h-dvh" style={{ backgroundColor: 'var(--bg-canvas)' }}>
      <header
        className="border-b px-6 py-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link to="/">
              <BrandMark storeName="Kampot SaaS Platform" compact />
            </Link>
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
              style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
            >
              {customer?.platformRole ?? 'Merchant Onboarding Portal'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/">
              <Button variant="secondary" size="sm">
                Kampot Coffee Storefront
              </Button>
            </Link>
            <Link to="/auth">
              <Button variant="secondary" size="sm">
                Account
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap gap-2">
          {isPlatformOperator ? (
            <>
              <TabButton
                active={tab === 'applications'}
                icon={ClipboardCheck}
                label="Applications"
                onClick={() => setTab('applications')}
              />
              <TabButton
                active={tab === 'merchants'}
                icon={Building2}
                label="Merchants & Plans"
                onClick={() => setTab('merchants')}
              />
              <TabButton
                active={tab === 'plans'}
                icon={Layers}
                label="SaaS Plans"
                onClick={() => setTab('plans')}
              />
              <TabButton
                active={tab === 'audit'}
                icon={ShieldAlert}
                label="Audit Log"
                onClick={() => setTab('audit')}
              />
            </>
          ) : null}
          <TabButton
            active={tab === 'apply'}
            icon={Building2}
            label="Apply as Merchant"
            onClick={() => setTab('apply')}
          />
        </div>

        {!isPlatformOperator && tab !== 'apply' ? (
          <ErrorBanner
            title="Platform Operator Access Required"
            message="Store administrators and merchant staff cannot access cross-merchant platform controls. Sign in with an authorized platform operator account, or submit a new merchant application below."
            action={
              <Button size="sm" onClick={() => setTab('apply')}>
                Apply as a Merchant
              </Button>
            }
          />
        ) : null}

        {provisionedSecret ? (
          <div
            className="rounded-2xl border p-4 text-[0.875rem] font-medium"
            style={{
              backgroundColor: 'var(--signal-ready-bg)',
              borderColor: 'var(--signal-ready)',
              color: 'var(--text-primary)'
            }}
          >
            {provisionedSecret}
          </div>
        ) : null}

        {isPlatformOperator && tab === 'applications' ? (
          <SectionCard title="Merchant Onboarding Applications">
            <div className="space-y-3">
              {(appsQuery.data?.applications ?? []).length === 0 ? (
                <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  No merchant applications yet.
                </p>
              ) : (
                (appsQuery.data?.applications ?? []).map((app) => (
                  <div
                    key={app.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div>
                      <div className="text-[1rem] font-semibold">
                        {app.businessName}{' '}
                        <span className="font-mono text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                          /m/{app.requestedSlug}
                        </span>
                      </div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        Owner: {app.ownerName} ({app.ownerEmail}) · Base {app.baseCurrency} · Status:{' '}
                        <strong>{app.status}</strong>
                      </div>
                    </div>
                    {app.status === 'pending' ? (
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          onClick={() =>
                            reviewMutation.mutate({
                              id: app.id,
                              decision: 'approve',
                              planCode: 'growth'
                            })
                          }
                          loading={reviewMutation.isPending}
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>Approve &amp; Activate (Growth)</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            reviewMutation.mutate({ id: app.id, decision: 'reject' })
                          }
                        >
                          <XCircle className="h-4 w-4" aria-hidden="true" />
                          <span>Reject</span>
                        </Button>
                      </div>
                    ) : app.createdMerchantId ? (
                      <Link to={`/m/${app.requestedSlug}`}>
                        <Button size="sm" variant="secondary">
                          Open Storefront
                        </Button>
                      </Link>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </SectionCard>
        ) : null}

        {isPlatformOperator && tab === 'merchants' ? (
          <SectionCard title="Provisioned Merchants & Manual SaaS Subscriptions">
            <div className="space-y-3">
              {(merchantsQuery.data?.merchants ?? []).map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div>
                    <div className="text-[1rem] font-semibold">
                      {m.name}{' '}
                      <span className="font-mono text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        /m/{m.slug}
                      </span>
                    </div>
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Status: <strong>{m.status}</strong> · Branches: {m.branchCount} · Plan:{' '}
                      <strong>{m.subscription?.planName ?? 'None'}</strong> (
                      {m.subscription?.status ?? 'expired'})
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/m/${m.slug}`}>
                      <Button size="sm" variant="secondary">
                        Storefront
                      </Button>
                    </Link>
                    <select
                      aria-label={`Assign plan for ${m.name}`}
                      value={m.subscription?.planId ?? ''}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        assignPlanMutation.mutate({
                          merchantId: m.id,
                          planId: e.target.value,
                          status: 'active'
                        });
                      }}
                      className="min-h-[36px] rounded-xl border px-3 text-[0.8125rem]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      <option value="">Assign plan manually…</option>
                      {(plansQuery.data?.plans ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatUsdCents(p.monthlyPriceUsdCents)}/mo)
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant={m.status === 'active' ? 'secondary' : 'primary'}
                      onClick={() =>
                        statusMutation.mutate({
                          merchantId: m.id,
                          status: m.status === 'active' ? 'suspended' : 'active'
                        })
                      }
                    >
                      {m.status === 'active' ? 'Suspend' : 'Activate'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {isPlatformOperator && tab === 'plans' ? (
          <SectionCard title="SaaS Subscription Plans (Manual Assignment — No Auto Billing)">
            <div className="grid gap-4 md:grid-cols-3">
              {(plansQuery.data?.plans ?? []).map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border p-4"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="text-[1rem] font-bold">{p.name}</div>
                  <div className="tabular-nums text-[1.25rem] font-extrabold" style={{ color: 'var(--accent-primary)' }}>
                    {formatUsdCents(p.monthlyPriceUsdCents)}/mo
                  </div>
                  <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {p.description}
                  </p>
                  <div className="mt-3 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Max branches: {p.maxBranches ?? 'Unlimited'} · Max staff: {p.maxStaff ?? 'Unlimited'}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {isPlatformOperator && tab === 'audit' ? (
          <SectionCard title="Platform Security & Administration Audit Log">
            <div className="space-y-2">
              {(auditQuery.data?.logs ?? []).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <span className="font-mono font-semibold">{log.action}</span>{' '}
                    <span style={{ color: 'var(--text-secondary)' }}>
                      ({log.actorType} → {log.targetType})
                    </span>
                  </div>
                  <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}

        {(tab === 'apply' || (!isPlatformOperator && !appsQuery.isFetching)) ? (
          <SectionCard title="Submit a New Merchant Application">
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                applyMutation.mutate();
              }}
            >
              <label className="block text-[0.8125rem] font-semibold">
                Business Name
                <input
                  required
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="Toul Sleng Roastery"
                  className="mt-1 w-full rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
              <label className="block text-[0.8125rem] font-semibold">
                Storefront URL Slug (/m/slug)
                <input
                  required
                  pattern="[a-z0-9-]+"
                  value={requestedSlug}
                  onChange={(e) => setRequestedSlug(e.target.value)}
                  placeholder="toul-roastery"
                  className="mt-1 w-full rounded-xl border px-3 py-2 font-mono"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
              <label className="block text-[0.8125rem] font-semibold">
                Owner Full Name
                <input
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Sokha Chan"
                  className="mt-1 w-full rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
              <label className="block text-[0.8125rem] font-semibold">
                Owner Email
                <input
                  required
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@roastery.kh"
                  className="mt-1 w-full rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
              <label className="block text-[0.8125rem] font-semibold">
                Base Currency
                <select
                  value={baseCurrency}
                  onChange={(e) => setBaseCurrency(e.target.value === 'KHR' ? 'KHR' : 'USD')}
                  className="mt-1 w-full rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <option value="USD">USD ($) — Base</option>
                  <option value="KHR">KHR (៛) — Base</option>
                </select>
              </label>
              <label className="block text-[0.8125rem] font-semibold">
                Notes
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Number of branches in Phnom Penh"
                  className="mt-1 w-full rounded-xl border px-3 py-2"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
              <div className="sm:col-span-2">
                <Button type="submit" loading={applyMutation.isPending}>
                  Submit Application for Review
                </Button>
              </div>
            </form>
          </SectionCard>
        ) : null}
      </main>
    </div>
  );
}

function TabButton({
  active,
  icon: Icon,
  label,
  onClick
}: {
  active: boolean;
  icon: typeof Building2;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-[38px] items-center gap-2 rounded-full border px-4 py-1.5 text-[0.875rem] font-semibold transition-colors"
      style={{
        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
      }}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
