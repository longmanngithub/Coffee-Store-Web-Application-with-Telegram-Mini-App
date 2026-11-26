import {
  PASSWORD_MAX_LENGTH,
  validatePasswordStrength
} from '@coffee/shared';
import { AppError, badRequest } from '../../lib/errors.js';
import {
  MemoryRateLimitStore,
  type SharedRateLimitStore
} from '../../lib/rateLimitStore.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PRIVILEGED_SIGNUP_FIELDS = [
  'role',
  'banned',
  'banReason',
  'banExpires',
  'emailVerified',
  'image'
] as const;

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
  store?: SharedRateLimitStore;
  failClosedOnStoreError?: boolean;
}

export function rateLimitStoreUnavailableError(): AppError {
  return new AppError(
    503,
    'RATE_LIMIT_STORE_UNAVAILABLE',
    'Authentication protection service is temporarily unavailable. Please retry shortly.'
  );
}

export class AuthRateLimitGuard {
  private readonly store: SharedRateLimitStore;
  private readonly failClosedOnStoreError: boolean;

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
    this.store = config.store ?? new MemoryRateLimitStore();
    this.failClosedOnStoreError =
      config.failClosedOnStoreError ?? this.store.backend === 'redis';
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

  private async runGuarded<T>(scope: string, fn: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      this.store.recordStoreError(scope, err);
      if (this.failClosedOnStoreError) {
        throw rateLimitStoreUnavailableError();
      }
      return fallback;
    }
  }

  async consumeOneTimeHash(
    hash: string,
    ttlSeconds: number,
    now = Date.now()
  ): Promise<boolean> {
    const key = hash.toLowerCase();
    const ttlMs = Math.max(60, ttlSeconds) * 1000;
    return this.runGuarded(
      'auth:one-time-hash',
      () => this.store.consumeOneTime('tg-widget-hash', key, ttlMs, { nowMs: now }),
      false
    );
  }

  async checkEndpointRateLimit(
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
  ): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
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

    const result = await this.runGuarded(
      `auth:${bucket}`,
      () => this.store.incrementWindow(`auth:${bucket}`, clientIp, windowMs, { nowMs: now }),
      { current: 1, ttlMs: windowMs }
    );

    if (result.current > limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(result.ttlMs / 1000))
      };
    }
    return { allowed: true };
  }

  async checkLoginLockout(
    email: string,
    clientIp: string,
    now = Date.now()
  ): Promise<{ locked: false } | { locked: true; retryAfterSeconds: number }> {
    const key = `${email.toLowerCase()}|${clientIp}`;
    return this.runGuarded(
      'auth:login-lockout',
      () => this.store.checkLockout('auth-login', key, { nowMs: now }),
      { locked: false }
    );
  }

  async recordLoginFailure(email: string, clientIp: string, now = Date.now()): Promise<void> {
    const key = `${email.toLowerCase()}|${clientIp}`;
    await this.runGuarded(
      'auth:login-failure',
      () =>
        this.store.recordFailure(
          'auth-login',
          key,
          {
            maxFailures: this.maxFailedLogins,
            windowMs: this.lockoutWindowMs,
            lockoutDurationMs: this.lockoutDurationMs
          },
          { nowMs: now }
        ),
      { locked: false, failures: 0, retryAfterSeconds: 0 }
    );
  }

  async clearLoginFailures(email: string, clientIp: string): Promise<void> {
    const key = `${email.toLowerCase()}|${clientIp}`;
    await this.runGuarded(
      'auth:login-clear',
      () => this.store.clearFailures('auth-login', key),
      undefined
    );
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
