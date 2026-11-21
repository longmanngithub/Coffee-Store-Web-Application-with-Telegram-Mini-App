import {
  PASSWORD_MAX_LENGTH,
  validatePasswordStrength
} from '@coffee/shared';
import { AppError, badRequest } from '../../lib/errors.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PRIVILEGED_SIGNUP_FIELDS = [
  'role',
  'banned',
  'banReason',
  'banExpires',
  'emailVerified'
] as const;

interface WindowRecord {
  count: number;
  resetAt: number;
}

interface FailureRecord {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number | null;
}

export interface AuthGuardConfig {
  maxFailedLogins?: number;
  lockoutWindowMs?: number;
  lockoutDurationMs?: number;
  signInLimitPerWindow?: number;
  signInWindowMs?: number;
  signUpLimitPerWindow?: number;
  signUpWindowMs?: number;
  resetLimitPerWindow?: number;
  resetWindowMs?: number;
}

export class AuthRateLimitGuard {
  private readonly ipWindows = new Map<string, WindowRecord>();
  private readonly loginFailures = new Map<string, FailureRecord>();
  private readonly consumedHashes = new Map<string, number>();

  private readonly maxFailedLogins: number;
  private readonly lockoutWindowMs: number;
  private readonly lockoutDurationMs: number;
  private readonly signInLimitPerWindow: number;
  private readonly signInWindowMs: number;
  private readonly signUpLimitPerWindow: number;
  private readonly signUpWindowMs: number;
  private readonly resetLimitPerWindow: number;
  private readonly resetWindowMs: number;

  constructor(config: AuthGuardConfig = {}) {
    this.maxFailedLogins = config.maxFailedLogins ?? 5;
    this.lockoutWindowMs = config.lockoutWindowMs ?? 15 * 60_000;
    this.lockoutDurationMs = config.lockoutDurationMs ?? 15 * 60_000;
    this.signInLimitPerWindow = config.signInLimitPerWindow ?? 15;
    this.signInWindowMs = config.signInWindowMs ?? 5 * 60_000;
    this.signUpLimitPerWindow = config.signUpLimitPerWindow ?? 5;
    this.signUpWindowMs = config.signUpWindowMs ?? 15 * 60_000;
    this.resetLimitPerWindow = config.resetLimitPerWindow ?? 5;
    this.resetWindowMs = config.resetWindowMs ?? 15 * 60_000;
  }

  private pruneIfNeeded(now: number): void {
    if (this.ipWindows.size > 5000) {
      for (const [k, v] of this.ipWindows) {
        if (v.resetAt <= now) this.ipWindows.delete(k);
      }
    }
    if (this.loginFailures.size > 5000) {
      for (const [k, v] of this.loginFailures) {
        const expired =
          (v.lockedUntil !== null && v.lockedUntil <= now) ||
          now - v.firstFailureAt > this.lockoutWindowMs;
        if (expired) this.loginFailures.delete(k);
      }
    }
    if (this.consumedHashes.size > 5000) {
      for (const [k, expiresAt] of this.consumedHashes) {
        if (expiresAt <= now) this.consumedHashes.delete(k);
      }
    }
  }

  consumeOneTimeHash(hash: string, ttlSeconds: number, now = Date.now()): boolean {
    this.pruneIfNeeded(now);
    const key = hash.toLowerCase();
    const existingExpiry = this.consumedHashes.get(key);
    if (existingExpiry !== undefined && existingExpiry > now) {
      return false;
    }
    this.consumedHashes.set(key, now + Math.max(60, ttlSeconds) * 1000);
    return true;
  }

  checkEndpointRateLimit(
    bucket:
      | 'sign-in'
      | 'sign-up'
      | 'reset-request'
      | 'reset-confirm'
      | 'telegram-auth'
      | 'telegram-poll'
      | 'link-redeem',
    clientIp: string,
    now = Date.now()
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    this.pruneIfNeeded(now);

    const limit =
      bucket === 'sign-in'
        ? this.signInLimitPerWindow
        : bucket === 'sign-up'
          ? this.signUpLimitPerWindow
          : bucket === 'telegram-auth'
            ? 20
            : bucket === 'telegram-poll'
              ? 60
              : bucket === 'link-redeem'
                ? 5
                : this.resetLimitPerWindow;
    const windowMs =
      bucket === 'sign-in' || bucket === 'telegram-auth' || bucket === 'telegram-poll'
        ? this.signInWindowMs
        : bucket === 'sign-up' || bucket === 'link-redeem'
          ? this.signUpWindowMs
          : this.resetWindowMs;

    const key = `${bucket}:${clientIp}`;
    const existing = this.ipWindows.get(key);
    if (!existing || existing.resetAt <= now) {
      this.ipWindows.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true };
    }

    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
      };
    }

    existing.count += 1;
    return { allowed: true };
  }

  checkLoginLockout(
    email: string,
    clientIp: string,
    now = Date.now()
  ): { locked: false } | { locked: true; retryAfterSeconds: number } {
    const key = `${email.toLowerCase()}|${clientIp}`;
    const record = this.loginFailures.get(key);
    if (!record) return { locked: false };

    if (record.lockedUntil !== null) {
      if (record.lockedUntil > now) {
        return {
          locked: true,
          retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - now) / 1000))
        };
      }
      this.loginFailures.delete(key);
    }

    return { locked: false };
  }

  recordLoginFailure(email: string, clientIp: string, now = Date.now()): void {
    const key = `${email.toLowerCase()}|${clientIp}`;
    const existing = this.loginFailures.get(key);
    if (!existing || now - existing.firstFailureAt > this.lockoutWindowMs) {
      this.loginFailures.set(key, {
        failures: 1,
        firstFailureAt: now,
        lockedUntil: null
      });
      return;
    }

    existing.failures += 1;
    if (existing.failures >= this.maxFailedLogins) {
      existing.lockedUntil = now + this.lockoutDurationMs;
    }
  }

  clearLoginFailures(email: string, clientIp: string): void {
    const key = `${email.toLowerCase()}|${clientIp}`;
    this.loginFailures.delete(key);
  }
}

export function rateLimitedError(retryAfterSeconds: number, message: string): AppError {
  return new AppError(429, 'AUTH_RATE_LIMITED', message, { retryAfterSeconds });
}

export function validateAndSanitizeEmailAuthBody(
  pathname: string,
  rawBody: string | undefined
): { sanitizedBody: string | undefined; normalizedEmail: string | null } {
  if (!rawBody) {
    return { sanitizedBody: rawBody, normalizedEmail: null };
  }

  const isSignUp = pathname === '/api/auth/sign-up/email';
  const isSignIn = pathname === '/api/auth/sign-in/email';
  const isResetPassword = pathname === '/api/auth/reset-password';
  const isRequestReset = pathname === '/api/auth/request-password-reset';

  if (!isSignUp && !isSignIn && !isResetPassword && !isRequestReset) {
    return { sanitizedBody: rawBody, normalizedEmail: null };
  }

  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(rawBody);
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw badRequest('INVALID_AUTH_PAYLOAD', 'Authentication payload must be a JSON object.');
    }
    parsed = { ...(json as Record<string, unknown>) };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw badRequest('INVALID_JSON', 'Request body must be valid JSON.');
  }

  let normalizedEmail: string | null = null;
  if (typeof parsed.email === 'string') {
    normalizedEmail = parsed.email.trim().toLowerCase();
    parsed.email = normalizedEmail;
  }

  if (isSignUp) {
    for (const field of PRIVILEGED_SIGNUP_FIELDS) {
      if (field in parsed) {
        delete parsed[field];
      }
    }

    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      throw badRequest('INVALID_EMAIL', 'Please enter a valid email address.');
    }

    if (typeof parsed.name !== 'string' || parsed.name.trim().length < 1 || parsed.name.trim().length > 80) {
      throw badRequest('INVALID_NAME', 'Display name must be between 1 and 80 characters.');
    }
    parsed.name = parsed.name.trim();

    if (typeof parsed.password !== 'string') {
      throw badRequest('WEAK_PASSWORD', 'A password is required.');
    }
    const pwCheck = validatePasswordStrength(parsed.password, { email: normalizedEmail });
    if (!pwCheck.ok) {
      throw badRequest('WEAK_PASSWORD', pwCheck.message);
    }
  } else if (isSignIn) {
    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      throw badRequest('INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    if (typeof parsed.password !== 'string' || parsed.password.length === 0 || parsed.password.length > PASSWORD_MAX_LENGTH) {
      throw badRequest('INVALID_CREDENTIALS', 'Invalid email or password.');
    }
  } else if (isResetPassword) {
    if (typeof parsed.newPassword !== 'string') {
      throw badRequest('WEAK_PASSWORD', 'A new password is required.');
    }
    const pwCheck = validatePasswordStrength(parsed.newPassword);
    if (!pwCheck.ok) {
      throw badRequest('WEAK_PASSWORD', pwCheck.message);
    }
  } else if (isRequestReset) {
    if (!normalizedEmail || normalizedEmail.length > 254 || !EMAIL_REGEX.test(normalizedEmail)) {
      throw badRequest('INVALID_EMAIL', 'Please enter a valid email address.');
    }
  }

  return {
    sanitizedBody: JSON.stringify(parsed),
    normalizedEmail
  };
}
