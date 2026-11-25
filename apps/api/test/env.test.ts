import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const baseEnv = {
  PORT: '3001',
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://coffee:coffee@localhost:5432/coffee_dev',
  FRONTEND_ORIGIN: 'http://localhost:5173,https://coffee.example.com',
  COOKIE_SECURE: 'false',
  STRIPE_SECRET_KEY: 'sk_test_123456789',
  STRIPE_WEBHOOK_SECRET: 'whsec_123456789',
  TELEGRAM_BOT_TOKEN: '123456:test-token'
};

describe('parseEnv sandbox guard', () => {
  it('accepts valid Stripe Sandbox sk_test_ and whsec_ keys and parses multiple origins', () => {
    const parsed = parseEnv(baseEnv);
    expect(parsed.STRIPE_SECRET_KEY).toBe('sk_test_123456789');
    expect(parsed.FRONTEND_ORIGINS).toEqual([
      'http://localhost:5173',
      'https://coffee.example.com'
    ]);
  });

  it('rejects live Stripe secret keys (sk_live_)', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        STRIPE_SECRET_KEY: 'sk_live_not_allowed'
      })
    ).toThrow(/sk_test_/);
  });

  it('rejects live restricted keys (rk_live_)', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        STRIPE_SECRET_KEY: 'rk_live_not_allowed'
      })
    ).toThrow(/sk_test_/);
  });

  it('rejects invalid webhook secrets not starting with whsec_', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        STRIPE_WEBHOOK_SECRET: 'invalid_secret'
      })
    ).toThrow(/whsec_/);
  });

  it('automatically appends VERCEL_URL and VERCEL_PROJECT_PRODUCTION_URL to FRONTEND_ORIGINS', () => {
    const parsed = parseEnv({
      ...baseEnv,
      VERCEL_URL: 'coffee-preview-123.vercel.app',
      VERCEL_PROJECT_PRODUCTION_URL: 'coffee-store.vercel.app'
    });
    expect(parsed.FRONTEND_ORIGINS).toContain('https://coffee-preview-123.vercel.app');
    expect(parsed.FRONTEND_ORIGINS).toContain('https://coffee-store.vercel.app');
  });

  it('requires BETTER_AUTH_SECRET in production and allows optional social/email/bot config', () => {
    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production'
      })
    ).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod'
      })
    ).toThrow(/TELEGRAM_WEBHOOK_SECRET/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'replace_with_32_plus_char_random_secret_xyz',
        TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars'
      })
    ).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
        TELEGRAM_WEBHOOK_SECRET: 'replace_with_random_secret_token'
      })
    ).toThrow(/TELEGRAM_WEBHOOK_SECRET/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
        TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars',
        STRIPE_SECRET_KEY: 'sk_test_replace_with_sandbox_secret_key'
      })
    ).toThrow(/placeholder credentials/i);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
        TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars',
        TELEGRAM_BOT_TOKEN: 'replace_with_telegram_bot_token'
      })
    ).toThrow(/placeholder credentials/i);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
        TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars'
      })
    ).toThrow(/REDIS_URL/);

    expect(() =>
      parseEnv({
        ...baseEnv,
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
        TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars',
        REDIS_URL: 'rediss://:secret@valkey.internal:6380'
      })
    ).toThrow(/BETTER_AUTH_URL/);

    const { COOKIE_SECURE: _omittedCookieSecure, ...prodSourceWithoutCookieSecure } = baseEnv;
    const prod = parseEnv({
      ...prodSourceWithoutCookieSecure,
      COOKIE_SECURE: '',
      NODE_ENV: 'production',
      BETTER_AUTH_SECRET: 'a_very_secure_32_plus_char_secret_key_for_prod',
      TELEGRAM_WEBHOOK_SECRET: 'prod_telegram_webhook_secret_32chars',
      REDIS_URL: 'rediss://:secret@valkey.internal:6380',
      BETTER_AUTH_URL: 'https://coffee.example.com',
      TELEGRAM_BOT_USERNAME: '@KampotCoffeeBot',
      GOOGLE_CLIENT_ID: 'google-cid',
      GOOGLE_CLIENT_SECRET: 'google-sec',
      SMTP_USER: 'kampot@gmail.com',
      SMTP_PASS: 'abcd efgh ijkl mnop'
    });

    expect(prod.BETTER_AUTH_SECRET).toBe('a_very_secure_32_plus_char_secret_key_for_prod');
    expect(prod.COOKIE_SECURE).toBe(true);
    expect(prod.TELEGRAM_BOT_USERNAME).toBe('KampotCoffeeBot');
    expect(prod.GOOGLE_CLIENT_ID).toBe('google-cid');
    expect(prod.SMTP_HOST).toBe('smtp.gmail.com');
    expect(prod.SMTP_PORT).toBe(465);
    expect(prod.SMTP_USER).toBe('kampot@gmail.com');
    expect(prod.SMTP_PASS).toBe('abcdefghijklmnop');
    expect(prod.CUTLUY_BASE_URL).toBe('https://cutluy.com');
  });

  it('parses optional CutLuy API key, webhook secret, and custom base URL while keeping Stripe Sandbox guard intact', () => {
    const parsed = parseEnv({
      ...baseEnv,
      CUTLUY_API_KEY: 'ck_live_test_key',
      CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_test',
      CUTLUY_BASE_URL: 'https://cutluy.com'
    });
    expect(parsed.CUTLUY_API_KEY).toBe('ck_live_test_key');
    expect(parsed.CUTLUY_WEBHOOK_SECRET).toBe('cutluy_whsec_test');
    expect(parsed.CUTLUY_BASE_URL).toBe('https://cutluy.com');
  });
});
