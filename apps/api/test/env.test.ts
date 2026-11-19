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
});
