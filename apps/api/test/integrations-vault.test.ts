import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import {
  IntegrationRuntimeResolver,
  MemoryVersionTracker
} from '../src/modules/integrations/runtime.js';
import { MemoryIntegrationStore } from '../src/modules/integrations/store.js';
import { maskSecret, VaultCrypto } from '../src/modules/integrations/vaultCrypto.js';

describe('Integrations Vault crypto, env decoupling, and runtime resolver', () => {
  it('encrypts and decrypts secrets with AES-256-GCM and rejects cross-merchant or cross-provider AAD tampering', () => {
    const cryptoEngine = VaultCrypto.fromSecrets({
      masterKey: 'test_master_key_with_more_than_32_characters_for_vault_gcm',
      isProduction: true
    });

    const sealed = cryptoEngine.encryptSecrets(KAMPOT_MERCHANT_ID, 'stripe', {
      secret_key: 'sk_test_super_secret_1234',
      webhook_secret: 'whsec_test_5678'
    });
    expect(sealed.encryptedSecrets).toBeTruthy();
    expect(sealed.nonce).toBeTruthy();

    const restored = cryptoEngine.decryptSecrets(
      KAMPOT_MERCHANT_ID,
      'stripe',
      sealed.encryptedSecrets,
      sealed.nonce
    );
    expect(restored).toEqual({
      secret_key: 'sk_test_super_secret_1234',
      webhook_secret: 'whsec_test_5678'
    });

    // Wrong provider AAD must fail authentication
    expect(() =>
      cryptoEngine.decryptSecrets(
        KAMPOT_MERCHANT_ID,
        'cutluy',
        sealed.encryptedSecrets,
        sealed.nonce
      )
    ).toThrow();

    // Wrong merchant AAD must fail authentication
    expect(() =>
      cryptoEngine.decryptSecrets(
        '00000000-0000-4000-8000-000000000099',
        'stripe',
        sealed.encryptedSecrets,
        sealed.nonce
      )
    ).toThrow();
  });

  it('derives deterministic HKDF-SHA256 key from BETTER_AUTH_SECRET fallback and masks secrets safely', () => {
    const fallback = 'better_auth_secret_for_hkdf_derivation_at_least_32_chars';
    const vaultA = VaultCrypto.fromSecrets({ fallbackSecret: fallback, isProduction: true });
    const vaultB = VaultCrypto.fromSecrets({ fallbackSecret: fallback, isProduction: true });

    const sealed = vaultA.encryptSecrets(KAMPOT_MERCHANT_ID, 'telegram', {
      bot_token: '123456:ABCDEF_secret_token_9999'
    });
    expect(
      vaultB.decryptSecrets(KAMPOT_MERCHANT_ID, 'telegram', sealed.encryptedSecrets, sealed.nonce)
    ).toEqual({ bot_token: '123456:ABCDEF_secret_token_9999' });

    expect(maskSecret('')).toBe('');
    expect(maskSecret('short')).toBe('••••••••');
    expect(maskSecret('sk_test_51ABC1234567890wxyz')).toBe('sk_t••••••••••••wxyz');
  });

  it('boots cleanly without third-party .env secrets in dev, test, and production while still blocking live Stripe keys', () => {
    const devEnv = parseEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://coffee:coffee@localhost:5432/coffee_dev'
    });
    expect(devEnv.STRIPE_SECRET_KEY).toBeUndefined();
    expect(devEnv.TELEGRAM_BOT_TOKEN).toBeUndefined();

    const prodEnv = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://coffee:coffee@db.example.com:5432/coffee_prod',
      BETTER_AUTH_SECRET: 'production_secret_with_at_least_32_random_characters_xyz',
      BETTER_AUTH_URL: 'https://kampot-coffee.vercel.app',
      REDIS_URL: 'redis://redis.example.com:6379',
      TRUST_PROXY: '1'
    });
    expect(prodEnv.STRIPE_SECRET_KEY).toBeUndefined();
    expect(prodEnv.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    expect(prodEnv.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(prodEnv.CUTLUY_API_KEY).toBeUndefined();

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        DATABASE_URL: 'postgresql://coffee:coffee@localhost:5432/coffee_dev',
        STRIPE_SECRET_KEY: 'sk_live_not_allowed'
      })
    ).toThrow(/Live Stripe keys are strictly forbidden/i);
  });

  it('resolves modular config precedence cleanly: unset -> .env fallback -> vault override -> standby -> reset to .env', async () => {
    const store = new MemoryIntegrationStore();
    const resolver = new IntegrationRuntimeResolver({
      store,
      envSource: {
        STRIPE_PUBLISHABLE_KEY: 'pk_test_from_env_1111',
        STRIPE_SECRET_KEY: 'sk_test_from_env_1111',
        STRIPE_WEBHOOK_SECRET: 'whsec_from_env_1111'
      },
      versionTracker: new MemoryVersionTracker()
    });

    // 1. Unconfigured provider with no env and no vault row
    const initialCutluy = await resolver.resolveProvider('cutluy', KAMPOT_MERCHANT_ID);
    expect(initialCutluy.source).toBe('unset');
    expect(initialCutluy.status).toBe('unconfigured');

    // 2. Provider with .env fallback
    const envStripe = await resolver.resolveProvider('stripe', KAMPOT_MERCHANT_ID);
    expect(envStripe.source).toBe('env');
    expect(envStripe.status).toBe('active');
    expect(envStripe.publicConfig.publishable_key).toBe('pk_test_from_env_1111');
    expect(envStripe.secrets.secret_key).toBe('sk_test_from_env_1111');

    // 3. Vault override takes precedence over .env immediately after invalidate
    await store.upsertProvider({
      merchantId: KAMPOT_MERCHANT_ID,
      provider: 'stripe',
      enabled: true,
      publicConfig: { publishable_key: 'pk_test_from_vault_2222' },
      secrets: {
        secret_key: 'sk_test_from_vault_2222',
        webhook_secret: 'whsec_from_vault_2222'
      },
      actor: 'owner@coffee.local'
    });
    await resolver.invalidate(KAMPOT_MERCHANT_ID, 'stripe');

    const vaultStripe = await resolver.resolveProvider('stripe', KAMPOT_MERCHANT_ID);
    expect(vaultStripe.source).toBe('vault');
    expect(vaultStripe.status).toBe('active');
    expect(vaultStripe.publicConfig.publishable_key).toBe('pk_test_from_vault_2222');
    expect(vaultStripe.secrets.secret_key).toBe('sk_test_from_vault_2222');

    // 4. Disabling puts provider in standby without losing secrets
    await store.upsertProvider({
      merchantId: KAMPOT_MERCHANT_ID,
      provider: 'stripe',
      enabled: false,
      publicConfig: { publishable_key: 'pk_test_from_vault_2222' },
      secrets: {
        secret_key: 'sk_test_from_vault_2222',
        webhook_secret: 'whsec_from_vault_2222'
      },
      actor: 'owner@coffee.local'
    });
    await resolver.invalidate(KAMPOT_MERCHANT_ID, 'stripe');

    const standbyStripe = await resolver.resolveProvider('stripe', KAMPOT_MERCHANT_ID);
    expect(standbyStripe.status).toBe('standby');
    expect(standbyStripe.enabled).toBe(false);

    // 5. Deleting vault override resets cleanly back to .env fallback
    await store.deleteProvider(KAMPOT_MERCHANT_ID, 'stripe', 'owner@coffee.local');
    await resolver.invalidate(KAMPOT_MERCHANT_ID, 'stripe');

    const resetStripe = await resolver.resolveProvider('stripe', KAMPOT_MERCHANT_ID);
    expect(resetStripe.source).toBe('env');
    expect(resetStripe.status).toBe('active');
    expect(resetStripe.publicConfig.publishable_key).toBe('pk_test_from_env_1111');
    expect(resetStripe.secrets.secret_key).toBe('sk_test_from_env_1111');
  });
});
