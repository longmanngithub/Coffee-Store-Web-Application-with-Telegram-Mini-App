import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Download, KeyRound, Monitor, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { CustomerDto, MarketingConsentStatus, MfaSetupDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

export function Domain1AccountPanels({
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

  const revokeSessionMutation = useMutation({
    mutationFn: (sessionId: string) => api.auth.revokeSession(sessionId),
    onSuccess: () => {
      showToast('Session revoked.', 'neutral');
      void queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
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

  return (
    <div className="space-y-6">
      {/* Multi-Business & Platform Memberships */}
      {(customer.merchantMemberships && customer.merchantMemberships.length > 0) || customer.platformRole ? (
        <section aria-label="Business memberships" className="space-y-2">
          <div className="px-1 text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Businesses &amp; Operator Access
          </div>
          <div className="surface-card rounded-2xl p-4 space-y-2.5">
            {customer.platformRole ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center gap-2 text-[0.875rem] font-semibold">
                  <ShieldCheck className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  <span>Platform Operator ({customer.platformRole})</span>
                </div>
                <Link to="/platform">
                  <Button size="sm" variant="secondary">Open Platform Console</Button>
                </Link>
              </div>
            ) : null}
            {(customer.merchantMemberships ?? []).map((m) => (
              <div
                key={m.membershipId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="flex items-center gap-1.5 text-[0.875rem] font-semibold">
                    <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                    <span>{m.merchantName}</span>
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Role: {m.roleName} · Scope: {m.branchScopeMode === 'all_branches' ? 'All branches' : `${m.branchIds.length} branch(es)`}
                  </div>
                </div>
                <Link
                  to={m.merchantSlug === 'kampot-coffee' ? '/staff/orders' : `/m/${m.merchantSlug}/staff/orders`}
                >
                  <Button size="sm" variant="secondary">Staff Portal</Button>
                </Link>
              </div>
            ))}
          </div>
        </section>
      ) : null}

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
        <div className="px-1 text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          Active Sessions &amp; Devices
        </div>
        <div className="surface-card rounded-2xl p-4 space-y-2">
          {(sessionsQuery.data?.sessions ?? []).map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                <div>
                  <div className="font-semibold">
                    {s.userAgent || 'Browser'} {s.isCurrent ? '(Current)' : ''}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Created {new Date(s.createdAt).toLocaleDateString()} · {s.ipAddress ?? 'IP private'}
                  </div>
                </div>
              </div>
              {!s.isCurrent ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => revokeSessionMutation.mutate(s.id)}
                >
                  Revoke
                </Button>
              ) : null}
            </div>
          ))}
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
