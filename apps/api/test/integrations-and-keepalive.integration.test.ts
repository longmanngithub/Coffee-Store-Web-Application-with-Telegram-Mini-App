import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  IntegrationAuditEventDto,
  IntegrationCredentialRowDto,
  IntegrationProviderItemDto,
  PaymentProvidersConfigDto,
  SupabaseKeepAliveResultDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { reconcileDomain1State } from '../src/db/backfillPlatformTenancy.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim();

function isSafeTestDatabase(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const dbName = new URL(url).pathname.replace(/^\/+/, '').toLowerCase();
    return dbName === 'coffee_test' || dbName.endsWith('_test');
  } catch {
    return false;
  }
}

async function signInStaff(
  app: FastifyInstance,
  email: string,
  password: string
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
    payload: { email, password }
  });
  expect(res.statusCode, `Staff sign-in failed for ${email}: ${res.body}`).toBe(200);
  const setCookie = res.headers['set-cookie'];
  const cookieList = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return cookieList.map((c) => c.split(';')[0]).join('; ');
}

const describeWithDb = isSafeTestDatabase(TEST_DATABASE_URL) ? describe : describe.skip;

describeWithDb('Integrations Vault, RBAC, RLS, hot-reload & Supabase Keep-Alive', () => {
  let db: AppDb;
  let pool: ReturnType<typeof createDb>['pool'];
  let env: AppEnv;
  let app: FastifyInstance;

  beforeAll(async () => {
    env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL!,
      APP_BASE_URL: 'http://localhost:5173',
      BETTER_AUTH_SECRET: 'test_better_auth_secret_at_least_32_characters_long_1234',
      INTEGRATIONS_MASTER_KEY: 'test_integrations_master_key_at_least_32_characters_long',
      CRON_SECRET: 'test_cron_keepalive_secret_9876',
      SEED_ADMIN_EMAIL: 'owner@coffee.local',
      SEED_ADMIN_PASSWORD: 'ChangeMeAdmin123!',
      SEED_STAFF_EMAIL: 'barista@coffee.local',
      SEED_STAFF_PASSWORD: 'ChangeMeStaff123!'
    });

    await runMigrations(env.DATABASE_URL);
    const created = createDb(env.DATABASE_URL);
    db = created.db;
    pool = created.pool;

    await db.execute(sql`
      TRUNCATE TABLE
        integration_audit_events,
        integration_provider_configs,
        scheduler_runs,
        audit_logs,
        merchant_memberships,
        merchant_roles,
        auth_verifications,
        auth_accounts,
        auth_sessions,
        auth_users,
        staff_users,
        pickup_locations,
        store_settings
      RESTART IDENTITY CASCADE
    `);
    await seedDatabase(db, env);
    await reconcileDomain1State(db);

    app = await buildApp({
      env,
      db,
      enableRateLimit: false,
      logger: false
    });
  }, 60_000);

  afterAll(async () => {
    if (app) await app.close();
    if (pool) await pool.end();
  });

  it('enforces Postgres RLS and tenant_isolation_policy on integration vault tables', async () => {
    const rlsRes = await db.execute(sql`
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('integration_provider_configs', 'integration_audit_events')
      ORDER BY c.relname
    `);
    const rows = rlsRes.rows as Array<{ relname: string; relrowsecurity: boolean }>;
    expect(rows).toEqual([
      { relname: 'integration_audit_events', relrowsecurity: true },
      { relname: 'integration_provider_configs', relrowsecurity: true }
    ]);

    const policyRes = await db.execute(sql`
      SELECT tablename, policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('integration_provider_configs', 'integration_audit_events')
      ORDER BY tablename
    `);
    expect(policyRes.rows).toEqual([
      { tablename: 'integration_audit_events', policyname: 'tenant_isolation_policy' },
      { tablename: 'integration_provider_configs', policyname: 'tenant_isolation_policy' }
    ]);
  });

  it('supports full owner Vault CRUD, live hot-reload on /api/payments/providers, audited reveal, and RBAC boundaries', async () => {
    const ownerCookie = await signInStaff(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
    const baristaCookie = await signInStaff(app, env.SEED_STAFF_EMAIL, env.SEED_STAFF_PASSWORD);

    // Create a branch_manager user (has merchant.integrations.read, NOT merchant.integrations.manage)
    const createManagerRes = await app.inject({
      method: 'POST',
      url: '/api/staff/users',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie },
      payload: {
        email: 'manager-vault@coffee.local',
        displayName: 'Branch Manager',
        role: 'admin',
        roleKey: 'branch_manager',
        password: 'ChangeMeManager123!'
      }
    });
    expect(createManagerRes.statusCode).toBe(201);
    const managerCookie = await signInStaff(
      app,
      'manager-vault@coffee.local',
      'ChangeMeManager123!'
    );

    // 1. Initially booted without Stripe or CutLuy in .env -> /api/payments/providers shows both false
    const initialProvidersRes = await app.inject({ method: 'GET', url: '/api/payments/providers' });
    expect(initialProvidersRes.statusCode).toBe(200);
    const initialPay = initialProvidersRes.json() as PaymentProvidersConfigDto;
    expect(initialPay.stripeSandbox).toBe(false);
    expect(initialPay.stripePublishableKey).toBeNull();
    expect(initialPay.cutluy).toBe(false);

    // 2. Owner lists all 7 modular providers
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations',
      headers: { cookie: ownerCookie }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers['cache-control']).toBe('private, no-store');
    const items = (listRes.json() as { data: IntegrationProviderItemDto[] }).data;
    expect(items).toHaveLength(7);

    // 3. Owner configures Stripe & CutLuy in Vault -> hot-reloads immediately without restart
    const saveStripeRes = await app.inject({
      method: 'PUT',
      url: '/api/staff/integrations/stripe',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie },
      payload: {
        enabled: true,
        publicConfig: { publishable_key: 'pk_test_vault_live_51abcdef' },
        secrets: {
          secret_key: 'sk_test_vault_live_51secret1234',
          webhook_secret: 'whsec_vault_live_9876543210'
        }
      }
    });
    expect(saveStripeRes.statusCode).toBe(200);

    const saveCutluyRes = await app.inject({
      method: 'PUT',
      url: '/api/staff/integrations/cutluy',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie },
      payload: {
        enabled: true,
        publicConfig: { api_base_url: 'https://api.cutluy.com' },
        secrets: {
          api_key: 'cutluy_vault_key_123456',
          webhook_secret: 'cutluy_whsec_123456'
        }
      }
    });
    expect(saveCutluyRes.statusCode).toBe(200);

    const livePayRes = await app.inject({ method: 'GET', url: '/api/payments/providers' });
    expect(livePayRes.statusCode).toBe(200);
    const livePay = livePayRes.json() as PaymentProvidersConfigDto;
    expect(livePay.stripeSandbox).toBe(true);
    expect(livePay.stripePublishableKey).toBe('pk_test_vault_live_51abcdef');
    expect(livePay.cutluy).toBe(true);

    // 4. Credentials listing masks secrets; owner reveal returns raw value & logs audit event
    const credsRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations/credentials',
      headers: { cookie: ownerCookie }
    });
    expect(credsRes.statusCode).toBe(200);
    const credRows = (credsRes.json() as { data: IntegrationCredentialRowDto[] }).data;
    const stripeSecRow = credRows.find((r) => r.envKey === 'STRIPE_SECRET_KEY');
    expect(stripeSecRow?.source).toBe('vault');
    expect(stripeSecRow?.maskedValue).toBe('sk_t••••••••••••1234');
    expect(stripeSecRow?.maskedValue).not.toContain('51secret');

    const revealRes = await app.inject({
      method: 'POST',
      url: '/api/staff/integrations/reveal',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie },
      payload: { provider: 'stripe', key: 'secret_key' }
    });
    expect(revealRes.statusCode).toBe(200);
    expect(revealRes.json()).toEqual({ value: 'sk_test_vault_live_51secret1234' });

    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations/audit',
      headers: { cookie: ownerCookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const auditEvents = (auditRes.json() as { data: IntegrationAuditEventDto[] }).data;
    expect(auditEvents.some((e) => e.action === 'secret.revealed' && e.provider === 'stripe')).toBe(
      true
    );

    // 4b. System-wide /api/staff/audit-logs supports search, action filter, pagination, and actor enrichment
    const sysAuditRes = await app.inject({
      method: 'GET',
      url: '/api/staff/audit-logs?action=integration.secret.revealed&search=stripe',
      headers: { cookie: ownerCookie }
    });
    expect(sysAuditRes.statusCode).toBe(200);
    expect(sysAuditRes.headers['cache-control']).toBe('private, no-store');
    const sysAuditBody = sysAuditRes.json() as {
      logs: Array<{
        action: string;
        targetId: string | null;
        actorEmail?: string | null;
        actorName?: string | null;
      }>;
      total: number;
      availableActions: string[];
      availableTargetTypes: string[];
    };
    expect(sysAuditBody.total).toBeGreaterThanOrEqual(1);
    expect(sysAuditBody.logs[0]?.action).toBe('integration.secret.revealed');
    expect(sysAuditBody.logs[0]?.targetId).toBe('stripe');
    expect(sysAuditBody.logs[0]?.actorEmail).toBe(env.SEED_ADMIN_EMAIL);
    expect(sysAuditBody.availableActions).toContain('integration.updated');
    expect(sysAuditBody.availableTargetTypes).toContain('integration_provider');

    // 5. RBAC: branch_manager can read (masked) but gets 403 on write/reveal/test/delete
    const mgrListRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations',
      headers: { cookie: managerCookie }
    });
    expect(mgrListRes.statusCode).toBe(200);

    const mgrCredsRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations/credentials',
      headers: { cookie: managerCookie }
    });
    expect(mgrCredsRes.statusCode).toBe(200);

    const mgrRevealRes = await app.inject({
      method: 'POST',
      url: '/api/staff/integrations/reveal',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: managerCookie },
      payload: { provider: 'stripe', key: 'secret_key' }
    });
    expect(mgrRevealRes.statusCode).toBe(403);

    const mgrPutRes = await app.inject({
      method: 'PUT',
      url: '/api/staff/integrations/stripe',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: managerCookie },
      payload: { enabled: false, publicConfig: {} }
    });
    expect(mgrPutRes.statusCode).toBe(403);

    // Barista gets 403 on all endpoints
    const baristaListRes = await app.inject({
      method: 'GET',
      url: '/api/staff/integrations',
      headers: { cookie: baristaCookie }
    });
    expect(baristaListRes.statusCode).toBe(403);

    // 6. Disabling CutLuy & resetting Stripe immediately revert /api/payments/providers
    const disableCutluyRes = await app.inject({
      method: 'PUT',
      url: '/api/staff/integrations/cutluy',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie },
      payload: { enabled: false, publicConfig: { api_base_url: 'https://api.cutluy.com' } }
    });
    expect(disableCutluyRes.statusCode).toBe(200);

    const resetStripeRes = await app.inject({
      method: 'DELETE',
      url: '/api/staff/integrations/stripe',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: ownerCookie }
    });
    expect(resetStripeRes.statusCode).toBe(200);

    const revertedPayRes = await app.inject({ method: 'GET', url: '/api/payments/providers' });
    const revertedPay = revertedPayRes.json() as PaymentProvidersConfigDto;
    expect(revertedPay.stripeSandbox).toBe(false);
    expect(revertedPay.stripePublishableKey).toBeNull();
    expect(revertedPay.cutluy).toBe(false);
  });

  it('enforces CRON_SECRET on /api/internal/cron/keep-alive and records a supabase_keep_alive heartbeat in scheduler_runs', async () => {
    const unauthorizedRes = await app.inject({
      method: 'GET',
      url: '/api/internal/cron/keep-alive'
    });
    expect(unauthorizedRes.statusCode).toBe(401);

    const wrongSecretRes = await app.inject({
      method: 'POST',
      url: '/api/internal/cron/keep-alive',
      headers: { authorization: 'Bearer wrong_secret' }
    });
    expect(wrongSecretRes.statusCode).toBe(401);

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/internal/cron/keep-alive',
      headers: { authorization: `Bearer ${env.CRON_SECRET}` }
    });
    expect(okRes.statusCode).toBe(200);
    const body = okRes.json() as SupabaseKeepAliveResultDto;
    expect(body.ok).toBe(true);
    expect(body.jobName).toBe('supabase_keep_alive');
    expect(body.database).toBe('active');

    const runRes = await db.execute(sql`
      SELECT job_name, last_status
      FROM scheduler_runs
      WHERE job_name = 'supabase_keep_alive'
    `);
    expect(runRes.rows).toEqual([{ job_name: 'supabase_keep_alive', last_status: 'ok' }]);
  });
});
