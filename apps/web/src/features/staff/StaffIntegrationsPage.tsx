import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  History,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type {
  IntegrationCredentialRowDto,
  IntegrationProviderItemDto,
  IntegrationSourceType,
  IntegrationStatusType
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { TextInput, ToggleSwitch } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffIntegrationsSkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { StaffPageHeader } from '../../design-system/StaffLayoutPrimitives.js';
import { useOptionalToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { IntegrationBrandLogo } from './IntegrationBrandLogos.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { hasAnyStaffPermission, hasStaffPermission } from './reportingUiHelpers.js';

const REVEAL_AUTO_MASK_MS = 15_000;

function getStatusPillStyle(status: IntegrationStatusType): {
  label: string;
  bg: string;
  fg: string;
} {
  switch (status) {
    case 'active':
      return {
        label: 'Active',
        bg: 'var(--signal-ready-bg)',
        fg: 'var(--signal-ready)'
      };
    case 'error':
      return {
        label: 'Error',
        bg: 'var(--signal-danger-bg)',
        fg: 'var(--signal-danger)'
      };
    case 'standby':
      return {
        label: 'Standby',
        bg: 'var(--signal-preparing-bg)',
        fg: 'var(--signal-preparing)'
      };
    default:
      return {
        label: 'Unconfigured',
        bg: 'var(--bg-subtle)',
        fg: 'var(--text-secondary)'
      };
  }
}

function getSourceBadge(source: IntegrationSourceType): {
  label: string;
  bg: string;
  fg: string;
} {
  switch (source) {
    case 'vault':
      return {
        label: 'VAULT',
        bg: 'var(--accent-tint)',
        fg: 'var(--accent-primary)'
      };
    case 'env':
      return {
        label: 'ENV',
        bg: 'var(--bg-subtle)',
        fg: 'var(--text-primary)'
      };
    default:
      return {
        label: 'UNSET',
        bg: 'var(--bg-subtle)',
        fg: 'var(--text-secondary)'
      };
  }
}

function formatAuditAction(action: string): string {
  switch (action) {
    case 'integration.updated':
      return 'Updated config';
    case 'integration.deleted':
      return 'Reset to .env defaults';
    case 'integration.tested':
      return 'Ran live connection test';
    case 'secret.revealed':
      return 'Revealed credential';
    case 'integration.test_email_sent':
      return 'Sent test email';
    default:
      return action;
  }
}

function formatRelativeTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function StaffIntegrationsPage() {
  const { staff } = useStaffAuth();
  const { t } = useI18n();
  const qc = useQueryClient();
  const toast = useOptionalToast();
  const merchantSlug = getActiveMerchantSlug();

  const canManage = hasStaffPermission(staff, 'merchant.integrations.manage');
  const canReadSystemAudit = hasStaffPermission(staff, 'audit.read');
  const canViewAudit = hasAnyStaffPermission(staff, [
    'merchant.integrations.manage',
    'audit.read'
  ]);

  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);

  // Edit modal state
  const [editingProvider, setEditingProvider] = useState<IntegrationProviderItemDto | null>(null);
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftPublic, setDraftPublic] = useState<Record<string, string>>({});
  const [draftSecrets, setDraftSecrets] = useState<Record<string, string>>({});
  const [clearSecretKeys, setClearSecretKeys] = useState<string[]>([]);
  const [visibleDraftSecrets, setVisibleDraftSecrets] = useState<Record<string, boolean>>({});
  const [modalError, setModalError] = useState<string | null>(null);

  // Inline test email state (inside gmail_smtp edit modal)
  const [testEmailTo, setTestEmailTo] = useState('');
  const [testEmailMessage, setTestEmailMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  // Reset confirmation modal state
  const [resetTarget, setResetTarget] = useState<IntegrationProviderItemDto | null>(null);

  // Credentials reveal state (15s auto-remasking)
  const [revealedValues, setRevealedValues] = useState<Record<string, string>>({});
  const [revealingKey, setRevealingKey] = useState<string | null>(null);
  const revealTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = revealTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const providersQuery = useQuery({
    queryKey: ['staff-integrations', 'providers'],
    queryFn: async () => (await api.staffIntegrations.list()).data
  });

  const credentialsQuery = useQuery({
    queryKey: ['staff-integrations', 'credentials'],
    queryFn: async () => (await api.staffIntegrations.credentials()).data
  });

  const auditQuery = useQuery({
    queryKey: ['staff-integrations', 'audit'],
    queryFn: async () => (await api.staffIntegrations.audit()).data,
    enabled: canViewAudit
  });

  const providers = providersQuery.data ?? [];
  const credentials = credentialsQuery.data ?? [];
  const auditEvents = auditQuery.data ?? [];

  const activeCount = useMemo(
    () => providers.filter((p) => p.status === 'active').length,
    [providers]
  );

  function invalidateVaultQueries() {
    void qc.invalidateQueries({ queryKey: ['staff-integrations'] });
    void qc.invalidateQueries({ queryKey: ['payment-providers'] });
    void qc.invalidateQueries({ queryKey: ['cutluy-usage'] });
  }

  function openEditModal(item: IntegrationProviderItemDto) {
    setEditingProvider(item);
    setDraftEnabled(item.source === 'unset' ? true : item.enabled);
    const pub: Record<string, string> = {};
    for (const f of item.publicFields) {
      pub[f.key] = item.publicConfig[f.key] ?? f.defaultValue ?? '';
    }
    setDraftPublic(pub);
    setDraftSecrets({});
    setClearSecretKeys([]);
    setVisibleDraftSecrets({});
    setModalError(null);
    setTestEmailTo(staff?.email ?? '');
    setTestEmailMessage(null);
  }

  function closeEditModal() {
    setEditingProvider(null);
    setModalError(null);
    setTestEmailMessage(null);
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!editingProvider) throw new Error('No provider selected.');
      const secretsToSend: Record<string, string> = {};
      for (const [key, val] of Object.entries(draftSecrets)) {
        if (val.trim().length > 0) {
          secretsToSend[key] = val.trim();
        }
      }
      return api.staffIntegrations.update(editingProvider.provider, {
        enabled: draftEnabled,
        publicConfig: draftPublic,
        secrets: secretsToSend,
        clearSecrets: clearSecretKeys
      });
    },
    onSuccess: (res) => {
      invalidateVaultQueries();
      const baseMsg = `${editingProvider?.name ?? res.provider} configuration saved and applied immediately.`;
      const fullMsg = res.webhookNote ? `${baseMsg} ${res.webhookNote}` : baseMsg;
      setNotice({ kind: 'success', message: fullMsg });
      toast?.showToast(fullMsg);
      closeEditModal();
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError ? err.message : 'Unable to save integration configuration.';
      setModalError(msg);
    }
  });

  const resetMutation = useMutation({
    mutationFn: (provider: string) => api.staffIntegrations.reset(provider),
    onSuccess: (res) => {
      invalidateVaultQueries();
      const name = resetTarget?.name ?? res.provider;
      const msg = `${name} reset to .env fallback defaults.`;
      setNotice({ kind: 'success', message: msg });
      toast?.showToast(msg);
      setResetTarget(null);
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to reset integration.';
      setNotice({ kind: 'error', message: msg });
      setResetTarget(null);
    }
  });

  const testMutation = useMutation({
    mutationFn: async (provider: string) => {
      setTestingProvider(provider);
      try {
        return {
          provider,
          result: await api.staffIntegrations.test(provider)
        };
      } finally {
        setTestingProvider(null);
      }
    },
    onSuccess: ({ provider, result }) => {
      invalidateVaultQueries();
      const label = providers.find((p) => p.provider === provider)?.name ?? provider;
      const msg = `${label}: ${result.message} (${result.latencyMs}ms)`;
      setNotice({ kind: result.ok ? 'success' : 'error', message: msg });
      toast?.showToast(msg, result.ok ? undefined : 'error');
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError ? err.message : 'Connection test failed unexpectedly.';
      setNotice({ kind: 'error', message: msg });
      toast?.showToast(msg, 'error');
    }
  });

  const sendTestEmailMutation = useMutation({
    mutationFn: (to: string) => api.staffIntegrations.sendTestEmail(to),
    onSuccess: (res) => {
      setTestEmailMessage({ kind: 'success', text: res.message });
      toast?.showToast(res.message);
      void qc.invalidateQueries({ queryKey: ['staff-integrations', 'audit'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Failed to send test email.';
      setTestEmailMessage({ kind: 'error', text: msg });
    }
  });

  async function handleToggleReveal(row: IntegrationCredentialRowDto) {
    const rowId = `${row.provider}:${row.fieldKey}`;
    if (revealedValues[rowId] !== undefined) {
      const existingTimer = revealTimersRef.current.get(rowId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        revealTimersRef.current.delete(rowId);
      }
      setRevealedValues((prev) => {
        const next = { ...prev };
        delete next[rowId];
        return next;
      });
      return;
    }

    setRevealingKey(rowId);
    try {
      const res = await api.staffIntegrations.reveal(row.provider, row.fieldKey);
      setRevealedValues((prev) => ({ ...prev, [rowId]: res.value || '(empty)' }));
      const timer = setTimeout(() => {
        setRevealedValues((prev) => {
          const next = { ...prev };
          delete next[rowId];
          return next;
        });
        revealTimersRef.current.delete(rowId);
      }, REVEAL_AUTO_MASK_MS);
      revealTimersRef.current.set(rowId, timer);
      void qc.invalidateQueries({ queryKey: ['staff-integrations', 'audit'] });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to reveal credential.';
      setNotice({ kind: 'error', message: msg });
      toast?.showToast(msg, 'error');
    } finally {
      setRevealingKey(null);
    }
  }

  function handleSaveSubmit(e: FormEvent) {
    e.preventDefault();
    setModalError(null);
    saveMutation.mutate();
  }

  const isLoadingInitial = providersQuery.isLoading && providers.length === 0;
  if (isLoadingInitial) {
    return <StaffIntegrationsSkeleton />;
  }

  return (
    <div className="w-full space-y-6">
      <StaffPageHeader
        title={t('staff.integrations.title')}
        subtitle={t('staff.integrations.subtitle')}
        actions={
          <>
            <span
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-[0.75rem] font-bold tracking-wide"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: activeCount > 0 ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                color: activeCount > 0 ? 'var(--accent-primary)' : 'var(--text-secondary)'
              }}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {activeCount}/{providers.length} ACTIVE
              </span>
            </span>

            {canManage ? (
              <Button
                size="sm"
                variant="secondary"
                loading={testingProvider === 'automation_security'}
                loadingLabel="Pinging…"
                onClick={() => testMutation.mutate('automation_security')}
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Test Keep-Alive</span>
              </Button>
            ) : null}

            <Button
              size="sm"
              variant="secondary"
              loading={providersQuery.isFetching || credentialsQuery.isFetching}
              onClick={() => {
                void providersQuery.refetch();
                void credentialsQuery.refetch();
                if (canViewAudit) void auditQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh Vault</span>
            </Button>
          </>
        }
      />

      {!canManage ? (
        <div
          className="surface-card flex items-start gap-3 rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: 'var(--accent-primary)' }}
            aria-hidden="true"
          />
          <div>
            <strong style={{ color: 'var(--text-primary)' }}>Read-only access:</strong>{' '}
            <span style={{ color: 'var(--text-secondary)' }}>
              You can inspect integration status and masked credentials, while modifying secrets,
              running live connection tests, or revealing values requires the{' '}
              <code>merchant.integrations.manage</code> permission.
            </span>
          </div>
        </div>
      ) : null}

      {providersQuery.isError ? (
        <ErrorBanner
          title="Unable to load Integrations Vault"
          message={
            providersQuery.error instanceof ApiClientError
              ? providersQuery.error.message
              : 'Please refresh or check API connectivity.'
          }
        />
      ) : null}

      {notice ? (
        notice.kind === 'error' ? (
          <ErrorBanner title="Integration Action Failed" message={notice.message} />
        ) : (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-[0.875rem]"
            style={{
              backgroundColor: 'var(--signal-ready-bg)',
              borderColor: 'var(--signal-ready)',
              color: 'var(--text-primary)'
            }}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--signal-ready)' }}
                aria-hidden="true"
              />
              <span>{notice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[0.75rem] font-semibold underline underline-offset-2 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              Dismiss
            </button>
          </div>
        )
      ) : null}

      {/* Modular Provider Grid */}
      <section aria-label="Integration providers" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {providers.map((item) => {
          const statusStyle = getStatusPillStyle(item.status);
          const sourceBadge = getSourceBadge(item.source);
          const isTesting = testingProvider === item.provider;

          return (
            <article
              key={item.provider}
              data-testid={`integration-card-${item.provider}`}
              className="surface-card flex flex-col justify-between gap-4 rounded-3xl p-5 transition-shadow"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <IntegrationBrandLogo provider={item.provider} />
                    <div className="min-w-0">
                      <h2
                        className="truncate text-[1rem] font-bold tracking-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {item.name}
                      </h2>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-semibold">
                        <span style={{ color: 'var(--text-secondary)' }}>{item.category}</span>
                        <span aria-hidden="true" style={{ color: 'var(--border-subtle)' }}>
                          ·
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 font-mono text-[0.625rem] font-bold tracking-wider"
                          style={{ backgroundColor: sourceBadge.bg, color: sourceBadge.fg }}
                        >
                          SOURCE: {sourceBadge.label}
                        </span>
                      </div>
                    </div>
                  </div>

                  <span
                    className="shrink-0 rounded-full px-2.5 py-1 text-[0.6875rem] font-bold"
                    style={{ backgroundColor: statusStyle.bg, color: statusStyle.fg }}
                  >
                    {statusStyle.label}
                  </span>
                </div>

                <p className="text-[0.8125rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {item.description}
                </p>

                {item.lastTestMessage ? (
                  <div
                    className="flex items-start gap-2 rounded-2xl border px-3 py-2 text-[0.75rem]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-canvas)',
                      color: item.lastTestOk === false ? 'var(--signal-danger)' : 'var(--text-secondary)'
                    }}
                  >
                    {item.lastTestOk === false ? (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--signal-ready)' }}
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium" title={item.lastTestMessage}>
                        {item.lastTestMessage}
                      </div>
                      <div className="mt-0.5 text-[0.6875rem] opacity-80">
                        Tested {formatRelativeTimestamp(item.lastTestedAt)}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-2 border-t pt-3.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {item.secretFields.filter((f) => f.hasValue).length}/{item.secretFields.length}{' '}
                  secrets set
                </span>

                {canManage ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.source === 'vault' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Reset ${item.name}`}
                        onClick={() => setResetTarget(item)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reset</span>
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Edit ${item.name}`}
                      onClick={() => openEditModal(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      aria-label={`Test ${item.name}`}
                      loading={isTesting}
                      loadingLabel="Testing…"
                      onClick={() => testMutation.mutate(item.provider)}
                    >
                      <span>Test</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
      </section>

      {/* Active Credentials Registry (aligned with StaffUsersPage / StaffTeamPage table & mobile cards) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <h2 className="text-[1.0625rem] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Active Credentials Registry
            </h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Live effective values resolved via <code>vault &gt; .env &gt; unset</code>. Revealed values automatically re-mask after 15 seconds and are logged to the audit trail.
            </p>
          </div>
          <span
            className="rounded-full px-2.5 py-1 font-mono text-[0.75rem] font-semibold"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            {credentials.length} keys
          </span>
        </div>

        {/* Desktop Table */}
        <div className="surface-card hidden overflow-hidden rounded-3xl md:block">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[0.875rem]">
              <thead>
                <tr
                  className="border-b text-[0.75rem] font-semibold uppercase tracking-wide"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <th className="px-5 py-3.5">Environment Key</th>
                  <th className="px-4 py-3.5">Provider</th>
                  <th className="px-4 py-3.5">Source</th>
                  <th className="px-4 py-3.5">Effective Value</th>
                  {canManage ? <th className="px-5 py-3.5 text-right">Reveal</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {credentials.map((row) => {
                  const rowId = `${row.provider}:${row.fieldKey}`;
                  const revealed = revealedValues[rowId];
                  const isRevealed = revealed !== undefined;
                  const badge = getSourceBadge(row.source);

                  return (
                    <tr
                      key={rowId}
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-mono text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {row.envKey}
                        </div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {row.label}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-medium" style={{ color: 'var(--text-primary)' }}>
                        <span className="inline-flex items-center gap-2.5">
                          <IntegrationBrandLogo provider={row.provider} size="sm" />
                          <span>{row.providerName}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-flex rounded-full px-2.5 py-0.5 font-mono text-[0.75rem] font-semibold"
                          style={{ backgroundColor: badge.bg, color: badge.fg }}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[0.8125rem]">
                        {row.hasValue ? (
                          <span
                            className="inline-block max-w-[260px] truncate rounded-lg px-2.5 py-1 align-middle"
                            style={{
                              backgroundColor: isRevealed ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                              color: isRevealed ? 'var(--accent-primary)' : 'var(--text-primary)'
                            }}
                            title={isRevealed ? revealed : row.maskedValue}
                          >
                            {isRevealed ? revealed : row.maskedValue}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-secondary)' }}>(not set)</span>
                        )}
                      </td>
                      {canManage ? (
                        <td className="px-5 py-3.5 text-right">
                          {row.hasValue ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={revealingKey === rowId}
                              aria-label={
                                isRevealed ? `Hide ${row.envKey}` : `Reveal ${row.envKey}`
                              }
                              onClick={() => void handleToggleReveal(row)}
                            >
                              {isRevealed ? (
                                <>
                                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Mask</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{revealingKey === rowId ? '…' : 'Reveal'}</span>
                                </>
                              )}
                            </Button>
                          ) : (
                            <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                              —
                            </span>
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Mobile Cards */}
        <div className="space-y-3 md:hidden">
          {credentials.map((row) => {
            const rowId = `${row.provider}:${row.fieldKey}`;
            const revealed = revealedValues[rowId];
            const isRevealed = revealed !== undefined;
            const badge = getSourceBadge(row.source);

            return (
              <div key={rowId} className="surface-card space-y-2.5 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[0.8125rem] font-semibold">
                      {row.envKey}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      <IntegrationBrandLogo provider={row.provider} size="sm" />
                      <span>{row.providerName}</span>
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
                    style={{ backgroundColor: badge.bg, color: badge.fg }}
                  >
                    {badge.label}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {row.hasValue ? (isRevealed ? revealed : row.maskedValue) : '(not set)'}
                  </span>
                  {canManage && row.hasValue ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={revealingKey === rowId}
                      onClick={() => void handleToggleReveal(row)}
                    >
                      {isRevealed ? 'Mask' : 'Reveal'}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Recent Vault Audit Events (aligned with StaffUsersPage / StaffTeamPage table design) */}
      {canViewAudit ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5">
              <History className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <h2 className="text-[1.0625rem] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                  Recent Vault Audit Events
                </h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Every secret write, reveal, reset, and connection check is recorded with actor identity.
                </p>
              </div>
            </div>
            {canReadSystemAudit ? (
              <Link
                to={buildMerchantPath('/staff/audit', merchantSlug)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3.5 text-[0.75rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
              >
                <span>View Full Audit Logs</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          {auditEvents.length === 0 ? (
            <div className="surface-card rounded-3xl p-5">
              <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                No vault audit events recorded yet.
              </p>
            </div>
          ) : (
            <div className="surface-card overflow-hidden rounded-3xl">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.875rem]">
                  <thead>
                    <tr
                      className="border-b text-[0.75rem] font-semibold uppercase tracking-wide"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <th className="px-5 py-3.5">Provider</th>
                      <th className="px-4 py-3.5">Action</th>
                      <th className="px-4 py-3.5">Actor</th>
                      <th className="px-5 py-3.5 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {auditEvents.slice(0, 15).map((ev) => (
                      <tr
                        key={ev.id}
                        className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center gap-2 font-mono text-[0.75rem] font-semibold">
                            <IntegrationBrandLogo provider={ev.provider} size="sm" />
                            <span>{ev.provider}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatAuditAction(ev.action)}
                        </td>
                        <td className="px-4 py-3.5" style={{ color: 'var(--text-secondary)' }}>
                          {ev.actor}
                        </td>
                        <td
                          className="whitespace-nowrap px-5 py-3.5 text-right tabular-nums text-[0.8125rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {formatRelativeTimestamp(ev.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Edit Provider Modal */}
      <ModalDialog
        open={Boolean(editingProvider)}
        onOpenChange={(open) => {
          if (!open) closeEditModal();
        }}
        title={editingProvider ? `Configure ${editingProvider.name}` : 'Configure Integration'}
        description={editingProvider?.description}
        maxWidthClass="max-w-2xl"
      >
        {editingProvider ? (
          <form onSubmit={handleSaveSubmit} className="space-y-5">
            {modalError ? <ErrorBanner title="Validation Error" message={modalError} /> : null}

            <div
              className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <ToggleSwitch
                checked={draftEnabled}
                onChange={setDraftEnabled}
                label="Enable this integration"
                description="Turn off to put this provider in standby without deleting encrypted credentials."
              />
            </div>

            {editingProvider.publicFields.length > 0 ? (
              <div className="space-y-3">
                <h3
                  className="text-[0.75rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Configuration Settings
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {editingProvider.publicFields.map((field) => (
                    <div
                      key={field.key}
                      className={
                        field.inputType === 'url' ? 'space-y-1 sm:col-span-2' : 'space-y-1'
                      }
                    >
                      <label
                        htmlFor={`pub-${field.key}`}
                        className="flex items-center justify-between gap-2 text-[0.8125rem] font-semibold"
                      >
                        <span>
                          {field.label}
                          {field.required ? ' *' : ''}
                        </span>
                        <code
                          className="text-[0.6875rem] font-normal"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {field.envKey}
                        </code>
                      </label>
                      {field.inputType === 'select' && field.options?.length ? (
                        <SelectField
                          id={`pub-${field.key}`}
                          aria-label={field.label}
                          value={draftPublic[field.key] ?? field.defaultValue ?? ''}
                          onChange={(e) =>
                            setDraftPublic((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                        >
                          {field.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </SelectField>
                      ) : (
                        <TextInput
                          id={`pub-${field.key}`}
                          type={
                            field.inputType === 'number'
                              ? 'number'
                              : field.inputType === 'email'
                                ? 'email'
                                : field.inputType === 'url'
                                  ? 'url'
                                  : 'text'
                          }
                          placeholder={field.placeholder}
                          value={draftPublic[field.key] ?? ''}
                          onChange={(e) =>
                            setDraftPublic((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                        />
                      )}
                      {field.helpText ? (
                        <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {field.helpText}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {editingProvider.secretFields.length > 0 ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3
                    className="text-[0.75rem] font-bold uppercase tracking-wider"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Encrypted Secrets (AES-256-GCM)
                  </h3>
                  <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Leave blank to keep existing encrypted value
                  </span>
                </div>
                <div className="space-y-3">
                  {editingProvider.secretFields.map((field) => {
                    const isVisible = Boolean(visibleDraftSecrets[field.key]);
                    const markedForClear = clearSecretKeys.includes(field.key);
                    const sourceBadge = getSourceBadge(field.source);

                    return (
                      <div key={field.key} className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={`sec-${field.key}`}
                            className="text-[0.8125rem] font-semibold"
                          >
                            {field.label}
                            {field.required ? ' *' : ''}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <code
                              className="text-[0.6875rem]"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {field.envKey}
                            </code>
                            {field.hasValue && !markedForClear ? (
                              <span
                                className="rounded-full px-2 py-0.5 font-mono text-[0.625rem] font-bold"
                                style={{ backgroundColor: sourceBadge.bg, color: sourceBadge.fg }}
                              >
                                SAVED ({sourceBadge.label})
                              </span>
                            ) : null}
                            {field.source === 'vault' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setClearSecretKeys((prev) =>
                                    prev.includes(field.key)
                                      ? prev.filter((k) => k !== field.key)
                                      : [...prev, field.key]
                                  )
                                }
                                className="text-[0.6875rem] font-semibold underline cursor-pointer"
                                style={{
                                  color: markedForClear
                                    ? 'var(--signal-danger)'
                                    : 'var(--text-secondary)'
                                }}
                              >
                                {markedForClear ? 'Will clear' : 'Clear'}
                              </button>
                            ) : null}
                          </div>
                        </div>

                        <div className="relative">
                          <TextInput
                            id={`sec-${field.key}`}
                            type={isVisible ? 'text' : 'password'}
                            autoComplete="new-password"
                            disabled={markedForClear}
                            placeholder={
                              field.hasValue
                                ? `Saved: ${field.maskedValue} (leave blank to keep)`
                                : field.placeholder
                            }
                            value={draftSecrets[field.key] ?? ''}
                            onChange={(e) =>
                              setDraftSecrets((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                            className="pr-10 font-mono text-[0.8125rem]"
                          />
                          <button
                            type="button"
                            aria-label={isVisible ? `Hide ${field.label}` : `Show ${field.label}`}
                            onClick={() =>
                              setVisibleDraftSecrets((prev) => ({
                                ...prev,
                                [field.key]: !prev[field.key]
                              }))
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {isVisible ? (
                              <EyeOff className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Inline Send Test Email panel for Gmail SMTP */}
            {editingProvider.provider === 'gmail_smtp' ? (
              <div
                className="space-y-2.5 rounded-2xl border p-4"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)'
                }}
              >
                <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Send Test Email
                </div>
                <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Save your SMTP credentials first, then send a test email to verify live delivery.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <TextInput
                    type="email"
                    aria-label="Test email recipient"
                    placeholder="you@example.com"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!testEmailTo.trim()}
                    loading={sendTestEmailMutation.isPending}
                    loadingLabel="Sending…"
                    onClick={() => {
                      setTestEmailMessage(null);
                      sendTestEmailMutation.mutate(testEmailTo.trim());
                    }}
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Send Test</span>
                  </Button>
                </div>
                {testEmailMessage ? (
                  <p
                    className="text-[0.75rem] font-medium"
                    style={{
                      color:
                        testEmailMessage.kind === 'error'
                          ? 'var(--signal-danger)'
                          : 'var(--signal-ready)'
                    }}
                  >
                    {testEmailMessage.text}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={closeEditModal}>
                Cancel
              </Button>
              <Button type="submit" loading={saveMutation.isPending} loadingLabel="Saving…">
                Save &amp; Apply Live
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      {/* Reset Confirmation Modal */}
      <ModalDialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null);
        }}
        title={resetTarget ? `Reset ${resetTarget.name} to .env defaults?` : 'Reset Integration'}
        description="This deletes the encrypted vault override for this provider. The runtime will immediately fall back to .env variables if present, or mark the provider unconfigured."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={resetMutation.isPending}
            loadingLabel="Resetting…"
            onClick={() => {
              if (resetTarget) resetMutation.mutate(resetTarget.provider);
            }}
          >
            Confirm Reset
          </Button>
        </div>
      </ModalDialog>
    </div>
  );
}
