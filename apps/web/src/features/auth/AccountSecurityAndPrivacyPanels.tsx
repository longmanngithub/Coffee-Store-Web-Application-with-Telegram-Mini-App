import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  Globe,
  KeyRound,
  Laptop,
  Smartphone,
  Terminal,
  Trash2
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { CustomerDto, MarketingConsentStatus, MfaSetupDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

function parseDeviceSummary(userAgent: string | null | undefined): {
  label: string;
  kind: 'mobile' | 'desktop' | 'cli' | 'browser';
} {
  const ua = (userAgent ?? '').trim();
  if (!ua) return { label: 'Unknown Browser', kind: 'browser' };

  if (/^(curl|httpie|postman|insomnia|undici|node-fetch)/i.test(ua)) {
    const client = ua.split(/[\/\s]/)[0] ?? 'CLI';
    return { label: `${client} Client`, kind: 'cli' };
  }

  let os = '';
  let kind: 'mobile' | 'desktop' | 'cli' | 'browser' = 'desktop';
  if (/iPhone/i.test(ua)) {
    os = 'iPhone';
    kind = 'mobile';
  } else if (/iPad/i.test(ua)) {
    os = 'iPad';
    kind = 'mobile';
  } else if (/Android/i.test(ua)) {
    os = 'Android';
    kind = 'mobile';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'Mac';
  } else if (/Windows/i.test(ua)) {
    os = 'Windows';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Browser';
  if (/HeadlessChrome/i.test(ua)) browser = 'Chrome (Headless)';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  else if (/Telegram/i.test(ua)) {
    browser = 'Telegram';
    kind = 'mobile';
  }

  return {
    label: os ? `${browser} on ${os}` : browser,
    kind
  };
}

function SessionDeviceIcon({ kind }: { kind: 'mobile' | 'desktop' | 'cli' | 'browser' }) {
  const Icon =
    kind === 'mobile'
      ? Smartphone
      : kind === 'cli'
        ? Terminal
        : kind === 'desktop'
          ? Laptop
          : Globe;
  return (
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
      style={{
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-secondary)'
      }}
      aria-hidden="true"
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

export function AccountSecurityAndPrivacyPanels({
  customer,
  onRefreshCustomer
}: {
  customer: CustomerDto;
  onRefreshCustomer: () => Promise<void>;
}) {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [mfaSetup, setMfaSetup] = useState<MfaSetupDto | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [exportedPreview, setExportedPreview] = useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions', customer.id],
    queryFn: () => api.auth.listSessions(),
    staleTime: 15_000
  });

  const privacyQuery = useQuery({
    queryKey: ['privacy-overview', customer.id],
    queryFn: () => api.privacy.overview(),
    staleTime: 15_000
  });

  const mfaSetupMutation = useMutation({
    mutationFn: () => api.auth.mfaSetup(),
    onSuccess: (data) => {
      setMfaSetup(data);
      showToast('Scan or copy the authenticator secret and save your recovery codes.', 'neutral');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to start MFA setup.', 'error');
    }
  });

  const mfaConfirmMutation = useMutation({
    mutationFn: () => api.auth.mfaConfirm(totpCode.trim()),
    onSuccess: async () => {
      showToast('Two-factor authentication enabled.', 'neutral');
      setTotpCode('');
      setMfaSetup(null);
      await onRefreshCustomer();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Invalid TOTP code.', 'error');
    }
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: async (sessionIds: string[]) => {
      await Promise.all(sessionIds.map((id) => api.auth.revokeSession(id)));
    },
    onSuccess: (_res, sessionIds) => {
      showToast(sessionIds.length > 1 ? `Revoked ${sessionIds.length} sessions.` : 'Session revoked.', 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to revoke session(s).', 'error');
    }
  });

  const consentMutation = useMutation({
    mutationFn: (marketingConsentStatus: MarketingConsentStatus) =>
      api.privacy.updateConsent({ marketingConsentStatus }),
    onSuccess: async () => {
      showToast('Privacy consent updated.', 'neutral');
      await queryClient.invalidateQueries({ queryKey: ['privacy-overview'] });
      await onRefreshCustomer();
    }
  });

  const exportMutation = useMutation({
    mutationFn: () => api.privacy.exportData(),
    onSuccess: (res) => {
      const jsonText = JSON.stringify(res.export, null, 2);
      setExportedPreview(jsonText);
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `my-data-${res.export.merchantId.slice(0, 8)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      showToast('Personal data export generated.', 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['privacy-overview'] });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.privacy.deleteAccount({ confirmPhrase: 'ANONYMIZE' }),
    onSuccess: async () => {
      showToast('Account PII anonymized while preserving accounting history.', 'neutral');
      setDeleteConfirm('');
      await onRefreshCustomer();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to anonymize account.', 'error');
    }
  });

  const consentStatus = privacyQuery.data?.marketingConsentStatus ?? customer.marketingConsentStatus ?? 'not_asked';

  const groupedSessions = useMemo(() => {
    const raw = sessionsQuery.data?.sessions ?? [];
    const current = raw.filter((s) => s.isCurrent);
    const others = raw.filter((s) => !s.isCurrent);

    const groups = new Map<
      string,
      {
        key: string;
        label: string;
        kind: 'mobile' | 'desktop' | 'cli' | 'browser';
        ipAddress: string | null;
        latestCreatedAt: string;
        sessionIds: string[];
      }
    >();

    for (const s of others) {
      const device = parseDeviceSummary(s.userAgent);
      const groupKey = `${device.label}|${s.ipAddress ?? ''}`;
      const existing = groups.get(groupKey);
      if (existing) {
        existing.sessionIds.push(s.id);
        if (s.createdAt > existing.latestCreatedAt) {
          existing.latestCreatedAt = s.createdAt;
        }
      } else {
        groups.set(groupKey, {
          key: groupKey,
          label: device.label,
          kind: device.kind,
          ipAddress: s.ipAddress,
          latestCreatedAt: s.createdAt,
          sessionIds: [s.id]
        });
      }
    }

    return {
      current,
      otherGroups: Array.from(groups.values()),
      totalOtherCount: others.length
    };
  }, [sessionsQuery.data?.sessions]);

  return (
    <div className="space-y-6">
      {/* Two-Factor Authentication (TOTP MFA) */}
      {customer.hasWebAccount ? (
        <section aria-label="Two-factor authentication" className="space-y-2">
          <div className="px-1 text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Security &amp; 2FA (TOTP)
          </div>
          <div className="surface-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[0.9375rem] font-semibold">
                <KeyRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <span>Authenticator App MFA: {customer.mfaEnabled ? 'Enabled' : 'Not configured'}</span>
              </div>
              {!customer.mfaEnabled && !mfaSetup ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={mfaSetupMutation.isPending}
                  onClick={() => mfaSetupMutation.mutate()}
                >
                  Set up 2FA
                </Button>
              ) : null}
            </div>
            {mfaSetup ? (
              <div className="space-y-3 rounded-xl border p-3.5 text-[0.8125rem]" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
                <div>
                  <div className="font-semibold">TOTP Secret Key</div>
                  <code className="mt-1 block break-all font-mono text-[0.875rem]">{mfaSetup.secret}</code>
                </div>
                {mfaSetup.recoveryCodes ? (
                  <div>
                    <div className="font-semibold">Single-Use Recovery Codes (save offline)</div>
                    <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-[0.75rem]">
                      {mfaSetup.recoveryCodes.map((c) => (
                        <span key={c}>{c}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    mfaConfirmMutation.mutate();
                  }}
                >
                  <input
                    type="text"
                    required
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="6-digit code"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="min-h-[38px] w-36 rounded-xl border px-3 font-mono"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                  <Button type="submit" size="sm" loading={mfaConfirmMutation.isPending}>
                    Verify &amp; Enable
                  </Button>
                </form>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Active Sessions */}
      <section aria-label="Active sessions" className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Active Sessions &amp; Devices
          </div>
          {groupedSessions.totalOtherCount > 1 ? (
            <button
              type="button"
              disabled={revokeSessionsMutation.isPending}
              onClick={() =>
                revokeSessionsMutation.mutate(
                  groupedSessions.otherGroups.flatMap((g) => g.sessionIds)
                )
              }
              className="text-[0.75rem] font-semibold hover:underline cursor-pointer disabled:opacity-50"
              style={{ color: 'var(--signal-danger)' }}
            >
              Sign out other devices ({groupedSessions.totalOtherCount})
            </button>
          ) : null}
        </div>
        <div
          className="surface-card overflow-hidden rounded-2xl divide-y"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {groupedSessions.current.map((s) => {
            const device = parseDeviceSummary(s.userAgent);
            return (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 px-4 py-3.5 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <SessionDeviceIcon kind={device.kind} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold">{device.label}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                        style={{
                          backgroundColor: 'var(--signal-ready-bg)',
                          color: 'var(--signal-ready)'
                        }}
                      >
                        This Device
                      </span>
                    </div>
                    <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Signed in {new Date(s.createdAt).toLocaleDateString()} · {s.ipAddress ?? 'IP private'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {groupedSessions.otherGroups.map((grp) => (
            <div
              key={grp.key}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <SessionDeviceIcon kind={grp.kind} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold">{grp.label}</span>
                    {grp.sessionIds.length > 1 ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold tabular-nums"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        {grp.sessionIds.length} sessions
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Latest {new Date(grp.latestCreatedAt).toLocaleDateString()} · {grp.ipAddress ?? 'IP private'}
                  </div>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={revokeSessionsMutation.isPending}
                onClick={() => revokeSessionsMutation.mutate(grp.sessionIds)}
              >
                {grp.sessionIds.length > 1 ? `Revoke All (${grp.sessionIds.length})` : 'Revoke'}
              </Button>
            </div>
          ))}

          {groupedSessions.current.length === 0 && groupedSessions.otherGroups.length === 0 ? (
            <EmptyState
              title="No active sessions recorded"
              message="Your current signed-in sessions and connected devices will appear here."
            />
          ) : null}
        </div>
      </section>

      {/* Privacy, Consent & Data Controls */}
      <section aria-label="Privacy and data controls" className="space-y-2">
        <div className="px-1 text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          Privacy, Consent &amp; Data
        </div>
        <div className="surface-card rounded-2xl p-4 space-y-4 text-[0.875rem]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">Merchant Marketing Consent</div>
              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Current status: <strong>{consentStatus}</strong> (never inferred for legacy accounts)
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={consentStatus === 'opted_in' ? 'primary' : 'secondary'}
                onClick={() => consentMutation.mutate('opted_in')}
              >
                Opt In
              </Button>
              <Button
                size="sm"
                variant={consentStatus === 'opted_out' ? 'primary' : 'secondary'}
                onClick={() => consentMutation.mutate('opted_out')}
              >
                Opt Out
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-semibold">Export My Personal Data</div>
              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Download your profile, consent log, and order records for this merchant as JSON.
              </div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Export JSON</span>
            </Button>
          </div>
          {exportedPreview ? (
            <pre className="max-h-40 overflow-auto rounded-xl border p-3 font-mono text-[0.75rem]" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
              {exportedPreview}
            </pre>
          ) : null}

          <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="font-semibold" style={{ color: 'var(--signal-danger)' }}>
              Anonymize Account Data
            </div>
            <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Erases your name, phone, and login access while preserving historical accounting snapshots. Type <code>ANONYMIZE</code> to confirm.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Type ANONYMIZE"
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                className="min-h-[38px] w-44 rounded-xl border px-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <Button
                size="sm"
                variant="destructive"
                disabled={deleteConfirm !== 'ANONYMIZE'}
                loading={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate()}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Anonymize Account</span>
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
