import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength
} from '@coffee/shared';
import {
  AuthRateLimitGuard,
  validateAndSanitizeEmailAuthBody
} from '../src/modules/auth/security.js';

describe('Email/Password Auth Security', () => {
  it('enforces strong password complexity, blocks common passwords, and blocks email substrings', () => {
    expect(validatePasswordStrength('short1A!').ok).toBe(false);
    expect(validatePasswordStrength('password123').ok).toBe(false);
    expect(validatePasswordStrength('aaaaaaaaaa').ok).toBe(false);
    expect(validatePasswordStrength('alllowercase12').ok).toBe(false);
    expect(validatePasswordStrength('MayaBean123!', { email: 'mayabean@example.com' }).ok).toBe(false);

    const strong = evaluatePasswordStrength('KampotRoast#2026', { email: 'guest@example.com' });
    expect(strong.valid).toBe(true);
    expect(strong.score).toBe(3);
    expect(strong.checks.minLength).toBe(true);
    expect(PASSWORD_MIN_LENGTH).toBe(10);
  });

  it('strips privileged fields and normalizes email on sign-up payload', () => {
    const res = validateAndSanitizeEmailAuthBody(
      '/api/auth/sign-up/email',
      JSON.stringify({
        email: '  Alice@Example.COM  ',
        name: '  Alice  ',
        password: 'StrongCoffee#2026',
        role: 'admin',
        banned: false,
        emailVerified: true
      })
    );

    expect(res.normalizedEmail).toBe('alice@example.com');
    const parsed = JSON.parse(res.sanitizedBody!) as Record<string, unknown>;
    expect(parsed.email).toBe('alice@example.com');
    expect(parsed.name).toBe('Alice');
    expect(parsed.role).toBeUndefined();
    expect(parsed.banned).toBeUndefined();
    expect(parsed.emailVerified).toBeUndefined();
  });

  it('locks out email+IP after 5 consecutive failed logins and clears on success', async () => {
    const guard = new AuthRateLimitGuard({
      maxFailedLogins: 5,
      lockoutWindowMs: 15 * 60_000,
      lockoutDurationMs: 15 * 60_000
    });
    const now = 1_700_000_000_000;

    for (let i = 0; i < 4; i++) {
      await guard.recordLoginFailure('maya@example.com', '1.2.3.4', now + i * 1000);
      expect((await guard.checkLoginLockout('maya@example.com', '1.2.3.4', now + i * 1000)).locked).toBe(false);
    }

    await guard.recordLoginFailure('maya@example.com', '1.2.3.4', now + 5000);
    const locked = await guard.checkLoginLockout('maya@example.com', '1.2.3.4', now + 6000);
    expect(locked.locked).toBe(true);
    if (locked.locked) {
      expect(locked.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Different email on same IP is not locked out
    expect((await guard.checkLoginLockout('other@example.com', '1.2.3.4', now + 6000)).locked).toBe(false);

    // Clearing resets lockout
    await guard.clearLoginFailures('maya@example.com', '1.2.3.4');
    expect((await guard.checkLoginLockout('maya@example.com', '1.2.3.4', now + 7000)).locked).toBe(false);
  });

  it('enforces per-IP burst rate limits on sign-up and sign-in endpoints', async () => {
    const guard = new AuthRateLimitGuard({
      signUpLimitPerWindow: 2,
      signUpWindowMs: 60_000
    });
    const now = 1_700_000_000_000;

    expect((await guard.checkEndpointRateLimit('sign-up', '9.8.7.6', now)).allowed).toBe(true);
    expect((await guard.checkEndpointRateLimit('sign-up', '9.8.7.6', now + 100)).allowed).toBe(true);
    const blocked = await guard.checkEndpointRateLimit('sign-up', '9.8.7.6', now + 200);
    expect(blocked.allowed).toBe(false);

    // Resets after window passes
    expect((await guard.checkEndpointRateLimit('sign-up', '9.8.7.6', now + 61_000)).allowed).toBe(true);
  });

  it('prevents Telegram widget hash replay within TTL and rate limits link redemption', async () => {
    const guard = new AuthRateLimitGuard();
    const now = 1_700_000_000_000;
    const hash = 'a'.repeat(64);

    expect(await guard.consumeOneTimeHash(hash, 300, now)).toBe(true);
    expect(await guard.consumeOneTimeHash(hash, 300, now + 10_000)).toBe(false);
    expect(await guard.consumeOneTimeHash(hash, 300, now + 301_000)).toBe(true);

    for (let i = 0; i < 5; i++) {
      expect((await guard.checkEndpointRateLimit('link-redeem', 'user-1', now + i * 100)).allowed).toBe(true);
    }
    expect((await guard.checkEndpointRateLimit('link-redeem', 'user-1', now + 600)).allowed).toBe(false);
  });
});
