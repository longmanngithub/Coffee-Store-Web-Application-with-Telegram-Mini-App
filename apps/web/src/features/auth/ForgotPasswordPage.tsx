import { ArrowLeft, MailCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { authClient, toApiClientError } from '../../lib/authClient.js';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}/auth/reset-password`
          : '/auth/reset-password';

      const res = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo
      });
      if (res.error) {
        throw toApiClientError(res.error, 'Unable to send reset email.');
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="surface-card mx-auto max-w-md space-y-5 rounded-2xl p-6">
      <Link
        to="/auth"
        className="inline-flex min-h-[36px] items-center gap-1.5 text-[0.875rem] font-medium hover:underline"
        style={{ color: 'var(--text-secondary)' }}
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Back to Sign In</span>
      </Link>

      {sent ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2.5">
            <MailCheck
              className="h-6 w-6 shrink-0"
              style={{ color: 'var(--signal-ready)' }}
              aria-hidden="true"
            />
            <h1 className="font-display text-[1.375rem] font-semibold">Check Your Email</h1>
          </div>
          <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
            If an account exists for <span className="font-semibold">{email.trim()}</span>, we sent a
            password reset link. Open the link in your email to choose a new password.
          </p>
          <Button variant="secondary" className="w-full" onClick={() => setSent(false)}>
            Send Another Link
          </Button>
        </div>
      ) : (
        <>
          <div>
            <h1 className="font-display text-[1.5rem] font-semibold">Forgot Password</h1>
            <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              Enter your email address and we will send you a link to reset your password.
            </p>
          </div>

          {error ? <ErrorBanner message={error} /> : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="forgot-email" className="block text-[0.875rem] font-semibold">
                Email
              </label>
              <input
                id="forgot-email"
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

            <Button
              type="submit"
              className="w-full"
              loading={submitting}
              loadingLabel="Sending Reset Link…"
            >
              Send Reset Link
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
