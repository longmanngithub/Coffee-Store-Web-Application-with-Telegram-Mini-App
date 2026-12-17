import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { noopEmailSender } from '../src/lib/email.js';
import { RedisRateLimitStore } from '../src/lib/rateLimitStore.js';

const execFileAsync = promisify(execFile);
const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const describeIfDb = testDbUrl ? describe : describe.skip;

async function signInWithBetterAuth(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  password: string
): Promise<{ cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
    payload: { email, password }
  });
  const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  if (res.statusCode !== 200 || !cookie) {
    throw new Error(`Sign-in failed (${res.statusCode}): ${res.body}`);
  }
  return { cookie };
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve free TCP port')));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

async function hasRedisBinary(): Promise<boolean> {
  try {
    await execFileAsync('which', ['redis-server']);
    return true;
  } catch {
    return false;
  }
}

async function waitForRedisPing(url: string): Promise<void> {
  const client = new Redis(url, { connectTimeout: 1000, maxRetriesPerRequest: 1 });
  client.on('error', () => {});
  try {
    for (let i = 0; i < 30; i++) {
      try {
        const pong = await client.ping();
        if (pong === 'PONG') return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error('Timed out waiting for local redis-server ping');
  } finally {
    await client.quit().catch(() => client.disconnect());
  }
}

function signTelegramWidgetPayload(
  fields: { id: number; first_name: string; username?: string; auth_date: number },
  botToken: string
) {
  const dataCheckString = Object.entries(fields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  return { ...fields, hash };
}

describeIfDb('Shared Redis Rate-Limit, Lockout & Replay Protection Across Instances', () => {
  let db: AppDb;
  let pool: { end: () => Promise<void> };
  let env: AppEnv;
  let redisProc: ChildProcess | null = null;
  let redisUrl = process.env.REDIS_URL?.trim() || '';
  let storeA: RedisRateLimitStore;
  let storeB: RedisRateLimitStore;
  let appA: Awaited<ReturnType<typeof buildApp>>;
  let appB: Awaited<ReturnType<typeof buildApp>>;
  const keyPrefix = `kampot:test:${Date.now().toString(36)}`;
  const noopTelegramNotifier = {
    async notifyOrderStatus() {
      return { messageId: null };
    },
    async notifyOrderIssueAlert() {}
  };

  beforeAll(async () => {
    await runMigrations(testDbUrl!);
    const conn = createDb(testDbUrl!);
    db = conn.db;
    pool = conn.pool;

    if (!redisUrl) {
      if (!(await hasRedisBinary())) {
        throw new Error('Neither REDIS_URL nor local redis-server binary is available.');
      }
      const port = await findFreePort();
      redisProc = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], {
        stdio: 'ignore'
      });
      redisUrl = `redis://127.0.0.1:${port}`;
      await waitForRedisPing(redisUrl);
    }

    env = parseEnv({
      PORT: '3001',
      NODE_ENV: 'test',
      DATABASE_URL: testDbUrl!,
      TEST_DATABASE_URL: testDbUrl!,
      ACTIVE_MERCHANT_SLUG: 'kampot-coffee',
      FRONTEND_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      STRIPE_SECRET_KEY: 'sk_test_shared_rl',
      STRIPE_WEBHOOK_SECRET: 'whsec_shared_rl',
      TELEGRAM_BOT_TOKEN: '123456:TEST_BOT_TOKEN',
      TELEGRAM_BOT_USERNAME: 'KampotCoffeeTestBot',
      TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_shared_rl_123456',
      BETTER_AUTH_SECRET: 'shared-rl-better-auth-secret-32c',
      BETTER_AUTH_URL: 'http://localhost:5173',
      REDIS_URL: redisUrl,
      REDIS_KEY_PREFIX: keyPrefix,
      SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local',
      SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD ?? 'change-me-admin-123',
      SEED_STAFF_EMAIL: process.env.SEED_STAFF_EMAIL ?? 'barista@coffee.local',
      SEED_STAFF_PASSWORD: process.env.SEED_STAFF_PASSWORD ?? 'change-me-barista-123'
    });
    await seedDatabase(db, env);

    storeA = new RedisRateLimitStore({ redisUrl, keyPrefix });
    storeB = new RedisRateLimitStore({ redisUrl, keyPrefix });

    appA = await buildApp({
      env,
      db,
      rateLimitStore: storeA,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });
    appB = await buildApp({
      env,
      db,
      rateLimitStore: storeB,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });
  }, 30_000);

  afterAll(async () => {
    await appA?.close();
    await appB?.close();
    await storeA?.close();
    await storeB?.close();
    if (redisUrl) {
      const cleanup = new Redis(redisUrl, { connectTimeout: 1000, maxRetriesPerRequest: 1 });
      try {
        const keys = await cleanup.keys(`${keyPrefix}:*`);
        if (keys.length > 0) {
          await cleanup.del(...keys);
        }
      } catch {
        // ignore if already shut down
      } finally {
        await cleanup.quit().catch(() => cleanup.disconnect());
      }
    }
    if (redisProc) {
      redisProc.kill('SIGTERM');
    }
    await pool?.end();
  });

  it('shares email+IP lockout across two API instances without hashing raw secrets into Redis keys', async () => {
    const targetEmail = `lockout-test-${Date.now()}@example.com`;
    const spoofedIp = '203.0.113.41';

    // Alternate 5 failed login attempts between instance A and instance B
    for (let i = 0; i < 5; i++) {
      const targetApp = i % 2 === 0 ? appA : appB;
      const res = await targetApp.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-forwarded-for': spoofedIp
        },
        payload: { email: targetEmail, password: 'WrongPassword#123' }
      });
      expect([401, 403]).toContain(res.statusCode);
    }

    // 6th attempt on instance B must observe lockout accumulated across A + B
    const blockedOnB = await appB.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        host: 'localhost:5173',
        origin: 'http://localhost:5173',
        'x-forwarded-for': spoofedIp
      },
      payload: { email: targetEmail, password: 'WrongPassword#123' }
    });
    expect(blockedOnB.statusCode).toBe(429);
    expect(blockedOnB.json().error.code).toBe('AUTH_RATE_LIMITED');
    expect(Number(blockedOnB.headers['retry-after'])).toBeGreaterThan(0);

    // Different email on the same IP stays independent
    const otherEmailRes = await appA.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        host: 'localhost:5173',
        origin: 'http://localhost:5173',
        'x-forwarded-for': spoofedIp
      },
      payload: { email: `other-${Date.now()}@example.com`, password: 'WrongPassword#123' }
    });
    expect(otherEmailRes.statusCode).not.toBe(429);

    // Inspect Redis keys to verify zero plaintext email or IP appears in key names
    const inspector = new Redis(redisUrl);
    try {
      const keys = await inspector.keys(`${keyPrefix}:*`);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(key).not.toContain(targetEmail);
        expect(key).not.toContain(spoofedIp);
      }
    } finally {
      await inspector.quit();
    }
  });

  it('enforces one-time Telegram widget hash consumption across instances', async () => {
    const payload = signTelegramWidgetPayload(
      {
        id: 887766554,
        first_name: 'MultiInstance',
        username: 'multi_inst',
        auth_date: Math.floor(Date.now() / 1000) - 5
      },
      env.TELEGRAM_BOT_TOKEN!
    );

    const first = await appA.inject({
      method: 'POST',
      url: '/api/auth/telegram/widget',
      headers: {
        host: 'localhost:5173',
        origin: 'http://localhost:5173',
        'x-forwarded-for': '203.0.113.55'
      },
      payload
    });
    expect(first.statusCode).toBe(200);

    // Replaying exact signed payload against instance B must fail
    const replayOnB = await appB.inject({
      method: 'POST',
      url: '/api/auth/telegram/widget',
      headers: {
        host: 'localhost:5173',
        origin: 'http://localhost:5173',
        'x-forwarded-for': '203.0.113.56'
      },
      payload
    });
    expect(replayOnB.statusCode).toBe(401);
    expect(replayOnB.json().error.code).toBe('REPLAYED_TELEGRAM_AUTH');
  });

  it('shares OwnTracks per-device 120 req/min rate limit across two API instances without storing raw secrets', async () => {
    const secret = 'owntracks-raw-secret-token-never-in-redis';
    const basicHeader = `Basic ${Buffer.from(`dev01:${secret}`).toString('base64')}`;

    // Send 120 requests alternating A/B -> unauthorized 401 still counts toward per-device route limit (preHandler runs before auth failure or same route rateLimit hook)
    // Wait: Fastify onRequest rateLimit runs BEFORE route handler, so all 120 requests increment the counter!
    for (let i = 0; i < 120; i++) {
      const target = i % 2 === 0 ? appA : appB;
      const res = await target.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: {
          authorization: basicHeader,
          'x-forwarded-for': `198.51.100.${(i % 200) + 1}`
        },
        payload: { _type: 'waypoint' }
      });
      expect(res.statusCode).not.toBe(429);
    }

    // 121st request on instance B hits 429 regardless of IP because scope is hashed device credential
    const limited = await appB.inject({
      method: 'POST',
      url: '/api/delivery/tracking/owntracks',
      headers: {
        authorization: basicHeader,
        'x-forwarded-for': '198.51.100.250'
      },
      payload: { _type: 'waypoint' }
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('RATE_LIMITED');

    const inspector = new Redis(redisUrl);
    try {
      const keys = await inspector.keys(`${keyPrefix}:*`);
      for (const key of keys) {
        expect(key).not.toContain(secret);
      }
    } finally {
      await inspector.quit();
    }
  });

  it('fails closed on auth routes and fails open on general routes when Redis fails, surfacing errors in diagnostics', async () => {
    const brokenClient = new Redis('redis://127.0.0.1:1', {
      connectTimeout: 200,
      commandTimeout: 200,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      lazyConnect: true
    });
    const brokenStore = new RedisRateLimitStore({
      client: brokenClient,
      keyPrefix: `${keyPrefix}:broken`
    });
    const degradedApp = await buildApp({
      env,
      db,
      rateLimitStore: brokenStore,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });

    try {
      // Sensitive auth endpoint fails closed with 503 (never silently falls back to memory)
      const authRes = await degradedApp.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { email: 'blocked@example.com', password: 'StrongPassword#123' }
      });
      expect(authRes.statusCode).toBe(503);
      expect(authRes.json().error.code).toBe('RATE_LIMIT_STORE_UNAVAILABLE');

      // General storefront read fails open so traffic continues and records store error
      const menuRes = await degradedApp.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { host: 'localhost:5173' }
      });
      expect(menuRes.statusCode).toBe(200);

      const { cookie: adminCookie } = await signInWithBetterAuth(
        appA,
        env.SEED_ADMIN_EMAIL,
        env.SEED_ADMIN_PASSWORD
      );
      expect(adminCookie).toBeTruthy();

      const diag = brokenStore.getDiagnostics();
      expect(diag.backend).toBe('redis');
      expect(diag.storeErrorsTotal).toBeGreaterThanOrEqual(2);
      expect(diag.lastErrorCode).toBeTruthy();

      const diagRoute = await appA.inject({
        method: 'GET',
        url: '/api/staff/ops/diagnostics',
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(diagRoute.statusCode).toBe(200);
      const body = diagRoute.json();
      expect(body.rateLimitStore.backend).toBe('redis');
      expect(body.rateLimitStore.healthy).toBe(true);
      expect(body.notifications).toHaveProperty('pendingCount');
    } finally {
      await degradedApp.close();
      await brokenStore.close();
      brokenClient.disconnect();
    }
  });

  it('handles immediate cold-start requests across two brand-new API instances sharing healthy Redis and fails closed cleanly against unavailable Redis', async () => {
    const coldPrefix = `${keyPrefix}:cold:${Date.now().toString(36)}`;
    const coldEnv: AppEnv = {
      ...env,
      NODE_ENV: 'production',
      COOKIE_SECURE: true,
      REDIS_URL: redisUrl,
      REDIS_KEY_PREFIX: coldPrefix
    };

    // Build two cold instances directly from REDIS_URL with zero pre-connect ping wait
    const coldAppA = await buildApp({
      env: coldEnv,
      db,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });
    const coldAppB = await buildApp({
      env: coldEnv,
      db,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });

    const coldEmail = `cold-lockout-${Date.now()}@example.com`;
    const coldIp = '203.0.113.88';
    const widgetPayload = signTelegramWidgetPayload(
      {
        id: 776655443,
        first_name: 'ColdStart',
        username: 'cold_start_user',
        auth_date: Math.floor(Date.now() / 1000) - 3
      },
      coldEnv.TELEGRAM_BOT_TOKEN!
    );
    const otSecret = 'cold-owntracks-secret-never-plaintext';
    const otHeader = `Basic ${Buffer.from(`cold-dev:${otSecret}`).toString('base64')}`;

    try {
      // Fire immediate concurrent requests on cold Redis clients (same readiness wait shared per store)
      const [warmLoginRes, warmMenuRes, replayFirstRes] = await Promise.all([
        coldAppA.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          headers: {
            host: 'localhost:5173',
            origin: 'http://localhost:5173',
            'x-forwarded-for': coldIp
          },
          payload: { email: coldEmail, password: 'WrongPassword#1' }
        }),
        coldAppB.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { host: 'localhost:5173' }
        }),
        coldAppA.inject({
          method: 'POST',
          url: '/api/auth/telegram/widget',
          headers: {
            host: 'localhost:5173',
            origin: 'http://localhost:5173',
            'x-forwarded-for': '203.0.113.89'
          },
          payload: widgetPayload
        })
      ]);
      expect([401, 403]).toContain(warmLoginRes.statusCode);
      expect(warmMenuRes.statusCode).toBe(200);
      expect(replayFirstRes.statusCode).toBe(200);

      // Replay of same one-time Telegram payload on coldAppB is rejected
      const replaySecondRes = await coldAppB.inject({
        method: 'POST',
        url: '/api/auth/telegram/widget',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-forwarded-for': '203.0.113.90'
        },
        payload: widgetPayload
      });
      expect(replaySecondRes.statusCode).toBe(401);
      expect(replaySecondRes.json().error.code).toBe('REPLAYED_TELEGRAM_AUTH');

      // Complete 4 more failed login attempts alternating B/A -> 6th attempt locked on B
      for (let i = 0; i < 4; i++) {
        const target = i % 2 === 0 ? coldAppB : coldAppA;
        const r = await target.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          headers: {
            host: 'localhost:5173',
            origin: 'http://localhost:5173',
            'x-forwarded-for': coldIp
          },
          payload: { email: coldEmail, password: `WrongPassword#${i + 2}` }
        });
        expect([401, 403]).toContain(r.statusCode);
      }
      const coldLockedRes = await coldAppB.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-forwarded-for': coldIp
        },
        payload: { email: coldEmail, password: 'WrongPassword#6' }
      });
      expect(coldLockedRes.statusCode).toBe(429);
      expect(coldLockedRes.json().error.code).toBe('AUTH_RATE_LIMITED');

      // Verify OwnTracks shared limit across both cold instances
      for (let i = 0; i < 120; i++) {
        const target = i % 2 === 0 ? coldAppA : coldAppB;
        const res = await target.inject({
          method: 'POST',
          url: '/api/delivery/tracking/owntracks',
          headers: {
            authorization: otHeader,
            'x-forwarded-for': `198.51.101.${(i % 200) + 1}`
          },
          payload: { _type: 'waypoint' }
        });
        expect(res.statusCode).not.toBe(429);
      }
      const otBlocked = await coldAppB.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: {
          authorization: otHeader,
          'x-forwarded-for': '198.51.101.240'
        },
        payload: { _type: 'waypoint' }
      });
      expect(otBlocked.statusCode).toBe(429);
      expect(otBlocked.json().error.code).toBe('RATE_LIMITED');
    } finally {
      await coldAppA.close();
      await coldAppB.close();
      const cleanup = new Redis(redisUrl);
      try {
        const keys = await cleanup.keys(`${coldPrefix}:*`);
        if (keys.length > 0) await cleanup.del(...keys);
      } finally {
        await cleanup.quit().catch(() => cleanup.disconnect());
      }
    }

    // Now test concurrent cold-start outage behavior against unavailable Redis
    const unavailableClient = new Redis('redis://127.0.0.1:1', {
      connectTimeout: 250,
      commandTimeout: 250,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      lazyConnect: true
    });
    const unavailableStore = new RedisRateLimitStore({
      client: unavailableClient,
      keyPrefix: `${keyPrefix}:unavail`,
      readyTimeoutMs: 300
    });
    const unavailableApp = await buildApp({
      env: { ...coldEnv, REDIS_KEY_PREFIX: `${keyPrefix}:unavail` },
      db,
      rateLimitStore: unavailableStore,
      emailSender: noopEmailSender,
      telegramNotifier: noopTelegramNotifier,
      enableRateLimit: true,
      logger: false
    });

    try {
      const t0 = performance.now();
      // Launch 4 concurrent sensitive auth requests + 2 general requests sharing the same readiness timeout
      const results = await Promise.all([
        unavailableApp.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
          payload: { email: 'outage@example.com', password: 'StrongPassword#123' }
        }),
        unavailableApp.inject({
          method: 'POST',
          url: '/api/auth/otp/send',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
          payload: { email: 'outage@example.com', purpose: 'login' }
        }),
        unavailableApp.inject({
          method: 'POST',
          url: '/api/auth/telegram/widget',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
          payload: widgetPayload
        }),
        unavailableApp.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { host: 'localhost:5173' }
        })
      ]);
      const elapsedMs = performance.now() - t0;

      // Bounded shared wait: 4 concurrent requests finish around ~1x readyTimeoutMs rather than N*readyTimeoutMs
      expect(elapsedMs).toBeLessThan(2500);
      expect(results[0]!.statusCode).toBe(503);
      expect(results[0]!.json().error.code).toBe('RATE_LIMIT_STORE_UNAVAILABLE');
      expect(results[1]!.statusCode).toBe(503);
      expect(results[1]!.json().error.code).toBe('RATE_LIMIT_STORE_UNAVAILABLE');
      expect(results[2]!.statusCode).toBe(503);
      expect(results[2]!.json().error.code).toBe('RATE_LIMIT_STORE_UNAVAILABLE');
      // General storefront traffic still fails open cleanly
      expect(results[3]!.statusCode).toBe(200);
      expect(unavailableStore.getDiagnostics().storeErrorsTotal).toBeGreaterThanOrEqual(3);
    } finally {
      await unavailableApp.close();
      await unavailableStore.close();
      unavailableClient.disconnect();
    }
  });
});
