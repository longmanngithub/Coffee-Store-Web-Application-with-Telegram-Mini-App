import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BrandMark } from '../../design-system/BrandMark.js';
import { Button } from '../../design-system/Button.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { useStaffAuth } from './StaffAuthContext.js';

export function StaffDriverOnboardPage() {
  const navigate = useNavigate();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const { refresh } = useStaffAuth();
  const ranRef = useRef(false);

  const [status, setStatus] = useState<'redeeming' | 'success' | 'error'>('redeeming');
  const [message, setMessage] = useState('Verifying your single-use driver onboarding QR…');
  const [driverName, setDriverName] = useState<string | null>(null);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const rawHash = window.location.hash.replace(/^#/, '').trim();
    // Immediately scrub token from browser URL bar / history
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    if (!rawHash || rawHash.length < 16) {
      setStatus('error');
      setMessage('Missing or incomplete QR onboarding credential. Ask your dispatcher to issue a fresh QR.');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await api.staffDriver.redeemOnboardingToken(rawHash);
        if (cancelled) return;
        setDriverName(res.displayName);
        setStatus('success');
        setMessage(`Welcome, ${res.displayName}. Loading your driver workspace…`);
        await refresh();
        if (!cancelled) {
          navigate(toTenant(res.redirectPath || '/staff/driver'), { replace: true });
        }
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        setMessage(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to redeem QR onboarding token. It may have expired or already been used.'
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [navigate, refresh]);

  return (
    <div className="flex min-h-dvh items-center justify-center p-4" style={{ backgroundColor: 'var(--bg-canvas)' }}>
      <div className="surface-card w-full max-w-md space-y-5 rounded-3xl border p-6 text-center" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex justify-center">
          <BrandMark storeName="Kampot Delivery" compact />
        </div>

        {status === 'redeeming' ? (
          <div className="space-y-3 py-2">
            <Loader2 className="mx-auto h-9 w-9 animate-spin" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <h1 className="font-display text-[1.25rem] font-bold">Signing Driver In</h1>
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              {message}
            </p>
          </div>
        ) : status === 'success' ? (
          <div className="space-y-3 py-2">
            <CheckCircle2 className="mx-auto h-10 w-10" style={{ color: 'var(--signal-ready)' }} aria-hidden="true" />
            <h1 className="font-display text-[1.25rem] font-bold">
              {driverName ? `Signed in as ${driverName}` : 'Signed in'}
            </h1>
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              {message}
            </p>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <ShieldAlert className="mx-auto h-10 w-10" style={{ color: 'var(--signal-danger)' }} aria-hidden="true" />
            <h1 className="font-display text-[1.25rem] font-bold">QR Onboarding Failed</h1>
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              {message}
            </p>
            <Link to={toTenant('/staff/login')}>
              <Button className="w-full rounded-full">Go to Staff Sign In</Button>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
