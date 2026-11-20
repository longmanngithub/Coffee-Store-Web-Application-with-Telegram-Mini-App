import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { ApiClientError } from '../../lib/apiClient.js';
import { usePlatform } from '../../platform/context.js';
import { useCustomerAuth } from './CustomerAuthContext.js';

function getSafeRedirect(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export function AuthPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isTelegram } = usePlatform();
  const { customer, login, register, logout } = useCustomerAuth();
  const { showToast } = useToast();

  const redirectTo = getSafeRedirect(searchParams.get('redirect'));

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isTelegram) {
    return (
      <div className="surface-card mx-auto max-w-md space-y-3 rounded-2xl p-6">
        <h1 className="font-display text-[1.375rem] font-semibold">Telegram Account</h1>
        <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          Signed in automatically via Telegram as{' '}
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {customer?.displayName ?? 'Guest'}
          </span>
          .
        </p>
        <Button onClick={() => navigate('/')}>Back to Menu</Button>
      </div>
    );
  }

  if (customer) {
    return (
      <div className="surface-card mx-auto max-w-md space-y-5 rounded-2xl p-6">
        <div>
          <h1 className="font-display text-[1.5rem] font-semibold">Account</h1>
          <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
            Signed in on Kampot Coffee Web Store
          </p>
        </div>

        <div
          className="rounded-xl border p-4 space-y-1"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <div className="font-semibold">{customer.displayName}</div>
          <div className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {customer.email}
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Button onClick={() => navigate('/orders')}>View Orders</Button>
          <Button
            variant="secondary"
            onClick={async () => {
              await logout();
              showToast('Signed out');
              navigate('/');
            }}
          >
            Sign Out
          </Button>
        </div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'register' && password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login({ email: email.trim(), password });
      } else {
        await register({
          email: email.trim(),
          password,
          displayName: displayName.trim()
        });
      }
      showToast(mode === 'login' ? 'Signed in' : 'Account created');
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="surface-card mx-auto max-w-md space-y-5 rounded-2xl p-6">
      <div>
        <h1 className="font-display text-[1.5rem] font-semibold">
          {mode === 'login' ? 'Sign In' : 'Create Account'}
        </h1>
        <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          Sign in to save your cart and track coffee pickup orders on the web.
        </p>
      </div>

      <div
        className="grid grid-cols-2 rounded-xl p-1"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
        role="tablist"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className="min-h-[40px] rounded-lg text-[0.875rem] font-semibold cursor-pointer"
          style={{
            backgroundColor: mode === 'login' ? 'var(--bg-surface)' : 'transparent',
            color: 'var(--text-primary)'
          }}
        >
          Sign In
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className="min-h-[40px] rounded-lg text-[0.875rem] font-semibold cursor-pointer"
          style={{
            backgroundColor: mode === 'register' ? 'var(--bg-surface)' : 'transparent',
            color: 'var(--text-primary)'
          }}
        >
          Create Account
        </button>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {mode === 'register' ? (
          <div className="space-y-1.5">
            <label htmlFor="auth-name" className="block text-[0.875rem] font-semibold">
              Display Name
            </label>
            <input
              id="auth-name"
              type="text"
              required
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="auth-email" className="block text-[0.875rem] font-semibold">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.com"
            className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="auth-password" className="block text-[0.875rem] font-semibold">
            Password
          </label>
          <input
            id="auth-password"
            type="password"
            required
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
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
          loadingLabel={mode === 'login' ? 'Signing In…' : 'Creating Account…'}
        >
          {mode === 'login' ? 'Sign In' : 'Create Account'}
        </Button>
      </form>
    </div>
  );
}
