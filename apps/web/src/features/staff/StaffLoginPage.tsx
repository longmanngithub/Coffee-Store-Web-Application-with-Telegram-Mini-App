import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { BrandMark } from '../../design-system/BrandMark.js';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ApiClientError } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

export function StaffLoginPage() {
  const navigate = useNavigate();
  const { staff, isLoading, login } = useStaffAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isLoading && staff) {
    return <Navigate to="/staff/orders" replace />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      navigate('/staff/orders', { replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="animate-card-reveal surface-card w-full max-w-md space-y-5 rounded-2xl p-6">
        <div className="flex items-center justify-between">
          <BrandMark storeName="Kampot Staff" compact />
          <Link
            to="/"
            className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            Customer Store
          </Link>
        </div>

        <div>
          <h1 className="font-display text-[1.5rem] font-semibold">Barista & Admin Sign In</h1>
          <p className="mt-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Manage incoming coffee pickup tickets, sold-out items, and store settings.
          </p>
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="staff-email" className="block text-[0.875rem] font-semibold">
              Staff Email
            </label>
            <input
              id="staff-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="barista@coffee.local"
              className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="staff-password" className="block text-[0.875rem] font-semibold">
                Password
              </label>
              <Link
                to="/auth/forgot-password"
                className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                Forgot password?
              </Link>
            </div>
            <input
              id="staff-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your staff password"
              className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            loading={submitting}
            loadingLabel="Signing In…"
          >
            Sign In to Staff Portal
          </Button>
        </form>
      </div>
    </div>
  );
}
