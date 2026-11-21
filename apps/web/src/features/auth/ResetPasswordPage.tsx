import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { useToast } from '../../design-system/ToastContext.js';
import { authClient, toApiClientError } from '../../lib/authClient.js';
import { PasswordStrengthMeter } from './PasswordStrengthMeter.js';

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();

  const token = searchParams.get('token');
  const tokenError = searchParams.get('error');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (tokenError || !token) {
    return (
      <div className="surface-card mx-auto max-w-md space-y-5 rounded-2xl p-6">
        <ErrorBanner
          title="Reset Link Invalid or Expired"
          message="This password reset link is no longer valid. Request a fresh link to continue."
        />
        <Link
          to="/auth/forgot-password"
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-5 text-[0.9375rem] font-semibold"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--on-accent)'
          }}
        >
          Request New Reset Link
        </Link>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const strength = validatePasswordStrength(newPassword);
    if (!strength.ok) {
      setError(strength.message);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authClient.resetPassword({
        newPassword,
        token: token ?? undefined
      });
      if (res.error) {
        throw toApiClientError(res.error, 'Unable to reset password.');
      }
      showToast('Password updated. Sign in with your new password.');
      navigate('/auth', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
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

      <div>
        <h1 className="font-display text-[1.5rem] font-semibold">Set New Password</h1>
        <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          Choose a new password for your Kampot Coffee account.
        </p>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="reset-password" className="block text-[0.875rem] font-semibold">
            New Password
          </label>
          <div className="relative">
            <input
              id="reset-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
              className="min-h-[44px] w-full rounded-xl border pl-3.5 pr-11 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <PasswordStrengthMeter password={newPassword} />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="reset-confirm" className="block text-[0.875rem] font-semibold">
            Confirm Password
          </label>
          <input
            id="reset-confirm"
            type={showPassword ? 'text' : 'password'}
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your new password"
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
          loadingLabel="Updating Password…"
        >
          Update Password
        </Button>
      </form>
    </div>
  );
}
