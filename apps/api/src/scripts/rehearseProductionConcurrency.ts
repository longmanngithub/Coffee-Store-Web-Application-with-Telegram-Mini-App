import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { buildApp } from '../app.js';
import { parseEnv } from '../config/env.js';
import { createDb } from '../db/client.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  deliveryAssignments,
  driverLatestLocations,
  driverProfiles,
  driverTrackingDevices
} from '../db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../db/merchantsSchema.js';
import {
  merchantMemberships,
  merchantRoles,
  notificationDeliveries
} from '../db/platformTenancySchema.js';
import { authIdentities, customers, orders, payments, pickupLocations, products } from '../db/schema.js';
import { hashTrackingDeviceSecret } from '../modules/delivery/driverOpsService.js';
import { NotificationProviderError } from '../modules/notifications/providerErrors.js';
import { drainNotificationOutbox, processNotificationBatch } from '../modules/notifications/worker.js';
import { RedisRateLimitStore } from '../lib/rateLimitStore.js';
import { isSafeTestDatabase } from './rehearseDeliveryLoad.js';

const execFileAsync = promisify(execFile);

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1);
  return Number(sorted[idx]!.toFixed(2));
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

async function waitForRedisPing(url: string): Promise<void> {
  const client = new Redis(url, { connectTimeout: 1000, maxRetriesPerRequest: 1 });
  client.on('error', () => {});
  try {
    for (let i = 0; i < 30; i++) {
      try {
        if ((await client.ping()) === 'PONG') return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    throw new Error('Redis server did not respond to PING');
  } finally {
    await client.quit().catch(() => client.disconnect());
  }
}

export interface ProductionConcurrencyRehearsalSummary {
  runId: string;
  apiInstances: number;
  redisShared: boolean;
  branchesCount: number;
  activeDriversSimulated: number;
  checkoutOrdersCreated: number;
  latenciesMs: {
    checkoutP50: number;
    checkoutP95: number;
    checkoutMax: number;
    kdsP50: number;
    kdsP95: number;
    kdsMax: number;
    owntracksIngestP50: number;
    owntracksIngestP95: number;
    owntracksIngestMax: number;
    customerTrackingP50: number;
    customerTrackingP95: number;
    dispatcherPollP50: number;
    dispatcherPollP95: number;
  };
  sharedRateLimitChecks: {
    crossInstanceBurstLimitTriggered: number;
    rateLimitStoreErrors: number;
  };
  notificationOutbox: {
    enqueuedDuringOutage: number;
    retriedDuringOutage: number;
    backlogBeforeRecovery: number;
    sentAfterRecovery: number;
    backlogAfterDrain: number;
    deadLetterAfterDrain: number;
    drainedCleanly: boolean;
  };
  databaseUsage: {
    poolTotalCount: number;
    poolIdleCount: number;
    poolWaitingCount: number;
    pgStatActivityTotal: number;
    pgStatActivityActive: number;
    pgStatActivityWaitingLocks: number;
    pgLocksWaitingCount: number;
  };
}

export async function runProductionConcurrencyRehearsal(
  explicitDbUrl = process.env.TEST_DATABASE_URL?.trim()
): Promise<ProductionConcurrencyRehearsalSummary> {
  if (!isSafeTestDatabase(explicitDbUrl)) {
    throw new Error(
      'Explicit disposable TEST_DATABASE_URL ending in _test (or coffee_test) is required.'
    );
  }

  let redisProc: ChildProcess | null = null;
  let redisUrl = process.env.REDIS_URL?.trim() || '';
  if (!redisUrl) {
    await execFileAsync('which', ['redis-server']);
    const port = await findFreePort();
    redisProc = spawn(
      'redis-server',
      ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'],
      { stdio: 'ignore' }
    );
    redisUrl = `redis://127.0.0.1:${port}`;
    await waitForRedisPing(redisUrl);
  }

  const runId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const keyPrefix = `kampot:rehearsal:${runId}`;

  const env = parseEnv({
    STRIPE_SECRET_KEY: 'sk_test_prod_rehearsal',
    STRIPE_WEBHOOK_SECRET: 'whsec_prod_rehearsal',
    TELEGRAM_BOT_TOKEN: '123456:rehearsal_bot',
    TELEGRAM_BOT_USERNAME: 'KampotCoffeeRehearsalBot',
    TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_prod_rehearsal_1234567',
    BETTER_AUTH_SECRET: 'prod-rehearsal-better-auth-secret-32c',
    BETTER_AUTH_URL: 'http://localhost:5173',
    REDIS_URL: redisUrl,
    REDIS_KEY_PREFIX: keyPrefix,
    SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local',
    SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD ?? 'change-me-admin-123',
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: explicitDbUrl,
    ACTIVE_MERCHANT_SLUG: 'kampot-coffee'
  });

  const { db, pool } = createDb(explicitDbUrl);
  const storeA = new RedisRateLimitStore({ redisUrl, keyPrefix });
  const storeB = new RedisRateLimitStore({ redisUrl, keyPrefix });

  let providerOutage = true;
  let tgNextMsgId = 80000;
  const fakeTelegram = {
    async notifyOrderStatus(payload: { existingMessageId?: number | null }) {
      if (providerOutage) {
        throw new NotificationProviderError('Simulated upstream Telegram 503 outage', {
          transient: true,
          statusCode: 503,
          providerCode: 'TELEGRAM_503'
        });
      }
      return { messageId: payload.existingMessageId ?? ++tgNextMsgId };
    },
    async notifyOrderIssueAlert() {}
  };
  const fakeEmail = {
    async sendVerificationEmail() {},
    async sendPasswordResetEmail() {},
    async sendOrderStatusEmail() {
      if (providerOutage) {
        throw new NotificationProviderError('Simulated SMTP temporary timeout', {
          transient: true,
          ambiguousTimeout: true,
          providerCode: 'SMTP_TIMEOUT'
        });
      }
    },
    async sendOrderIssueAlertEmail() {}
  };

  const appA = await buildApp({
    env,
    db,
    rateLimitStore: storeA,
    telegramNotifier: fakeTelegram,
    emailSender: fakeEmail,
    enableRateLimit: true,
    logger: false
  });
  const appB = await buildApp({
    env,
    db,
    rateLimitStore: storeB,
    telegramNotifier: fakeTelegram,
    emailSender: fakeEmail,
    enableRateLimit: true,
    logger: false
  });

  const createdBranchConfigIds: string[] = [];
  const createdZoneIds: string[] = [];
  const createdDriverMembershipIds: string[] = [];
  const createdDeviceIds: string[] = [];
  const createdOrderIds: string[] = [];
  let createdCustomerId: string | null = null;

  try {
    const branches = await db
      .select()
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
    const [driverRole] = await db
      .select()
      .from(merchantRoles)
      .where(eq(merchantRoles.roleKey, 'driver'))
      .limit(1);
    const [sampleProduct] = await db
      .select()
      .from(products)
      .where(eq(products.merchantId, KAMPOT_MERCHANT_ID))
      .limit(1);

    if (branches.length === 0 || !driverRole || !sampleProduct) {
      throw new Error('Test DB must be seeded before running production concurrency rehearsal.');
    }

    for (const b of branches) {
      const [insertedCfg] = await db
        .insert(branchDeliveryConfigs)
        .values({ merchantId: KAMPOT_MERCHANT_ID, branchId: b.id, deliveryEnabled: true })
        .onConflictDoNothing({ target: branchDeliveryConfigs.branchId })
        .returning({ id: branchDeliveryConfigs.id });
      if (insertedCfg) createdBranchConfigIds.push(insertedCfg.id);

      const existingZone = await db
        .select({ id: branchDeliveryZones.id })
        .from(branchDeliveryZones)
        .where(eq(branchDeliveryZones.branchId, b.id))
        .limit(1);
      if (existingZone.length === 0) {
        const [insertedZone] = await db
          .insert(branchDeliveryZones)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            branchId: b.id,
            name: `${b.district} 5km (${runId})`,
            zoneType: 'radius_km',
            radiusKm: 5,
            priority: 1,
            isActive: true
          })
          .returning({ id: branchDeliveryZones.id });
        if (insertedZone) createdZoneIds.push(insertedZone.id);
      }
    }

    const guestRes = await appA.inject({
      method: 'POST',
      url: '/api/auth/guest',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { displayName: `Rehearsal Customer ${runId}` }
    });
    const custCookie = guestRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    createdCustomerId = (guestRes.json() as { customer: { id: string } }).customer.id;

    // Attach Telegram identity so durable Telegram notifications are exercised too
    await db.insert(authIdentities).values({
      customerId: createdCustomerId,
      provider: 'telegram',
      providerUserId: `8${Math.floor(10000000 + Math.random() * 89999999)}`,
      allowsWriteToPm: true
    });

    let adminCookie = '';
    for (const candidatePassword of [
      env.SEED_ADMIN_PASSWORD,
      'KampotAdmin#2026!',
      'change-me-admin-123'
    ]) {
      const staffLoginRes = await appB.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { email: env.SEED_ADMIN_EMAIL, password: candidatePassword }
      });
      if (staffLoginRes.statusCode === 200) {
        adminCookie = staffLoginRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
        break;
      }
    }
    if (!adminCookie) {
      throw new Error('Could not sign in as seeded admin during production concurrency rehearsal.');
    }

    const menuRes = await appA.inject({
      method: 'GET',
      url: '/api/menu',
      headers: { host: 'localhost:5173' }
    });
    const menuBody = menuRes.json() as {
      products?: Array<{ id: string; isAvailable?: boolean; slug?: string }>;
    };
    const chosenProduct =
      menuBody.products?.find((it) => it.isAvailable !== false && Boolean(it.slug)) ?? {
        id: sampleProduct.id,
        slug: sampleProduct.slug
      };
    const chosenProductId = chosenProduct.id;
    const detailRes = await appA.inject({
      method: 'GET',
      url: `/api/menu/${encodeURIComponent(chosenProduct.slug!)}`,
      headers: { host: 'localhost:5173' }
    });
    const detailBody = detailRes.json() as {
      product?: {
        optionGroups?: Array<{
          code?: string;
          isRequired?: boolean;
          onlyWhenIced?: boolean;
          defaultOptionValueId?: string | null;
          values?: Array<{ id: string; code?: string; isAvailable?: boolean; onlyWhenIced?: boolean }>;
        }>;
      };
    };
    const groups = detailBody.product?.optionGroups ?? [];
    const tempGroup = groups.find((g) => g.code === 'temperature');
    const chosenTempVal = tempGroup
      ? (tempGroup.values?.find((v) => v.id === tempGroup.defaultOptionValueId) ??
        tempGroup.values?.find((v) => v.isAvailable !== false))
      : undefined;
    const isIcedDrink = chosenTempVal?.code?.includes('iced') ?? true;
    const defaultOptionIds = groups
      .filter((g) => g.isRequired && (!g.onlyWhenIced || isIcedDrink))
      .map((g) => {
        if (g.code === 'temperature' && chosenTempVal) return chosenTempVal.id;
        const def = g.values?.find((v) => v.id === g.defaultOptionValueId && (!v.onlyWhenIced || isIcedDrink));
        return (
          def?.id ??
          g.values?.find((v) => v.isAvailable !== false && (!v.onlyWhenIced || isIcedDrink))?.id
        );
      })
      .filter((id): id is string => Boolean(id));

    const checkoutLatencies: number[] = [];
    const kdsLatencies: number[] = [];
    const ingestLatencies: number[] = [];
    const customerPollLatencies: number[] = [];
    const dispatcherPollLatencies: number[] = [];

    // 1. Representative checkout + KDS preparation traffic alternating across appA & appB while provider is down
    const checkoutCount = 15;
    for (let i = 0; i < checkoutCount; i++) {
      const api = i % 2 === 0 ? appA : appB;
      const otherApi = i % 2 === 0 ? appB : appA;
      const branch = branches[i % branches.length]!;

      const cartAddRes = await api.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
        payload: { productId: chosenProductId, quantity: 1, optionValueIds: defaultOptionIds }
      });
      if (cartAddRes.statusCode >= 400) {
        throw new Error(`Rehearsal cart add failed: ${cartAddRes.statusCode} ${cartAddRes.body}`);
      }

      const t0 = performance.now();
      const orderRes = await api.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
        payload: {
          pickupName: `Rehearsal ${i + 1}`,
          contactPhone: '+855 12 333 444',
          pickupLocationId: branch.id
        }
      });
      checkoutLatencies.push(performance.now() - t0);
      if (orderRes.statusCode !== 201) {
        throw new Error(`Rehearsal order create failed: ${orderRes.statusCode} ${orderRes.body}`);
      }
      const order = (orderRes.json() as { order: { id: string } }).order;
      createdOrderIds.push(order.id);

      // Verify manual/cash payment on the opposite API instance -> enqueues durable 'paid' job
      const tk0 = performance.now();
      const payRes = await otherApi.inject({
        method: 'POST',
        url: `/api/staff/orders/${order.id}/record-manual-payment`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { method: 'cash', note: 'Multi-instance rehearsal cash verification' }
      });
      if (payRes.statusCode >= 300) {
        throw new Error(`Payment verification failed: ${payRes.statusCode} ${payRes.body}`);
      }

      // Advance paid -> preparing on instance A/B -> enqueues durable 'preparing' job
      const prepRes = await api.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${order.id}/status`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { status: 'preparing' }
      });
      kdsLatencies.push(performance.now() - tk0);
      if (prepRes.statusCode !== 200) {
        throw new Error(`KDS preparing transition failed: ${prepRes.statusCode} ${prepRes.body}`);
      }
    }

    // Attempt one worker batch during outage so transient backoff retries exercise immediately
    const outageBatch = await processNotificationBatch(
      db,
      { telegramNotifier: fakeTelegram, emailSender: fakeEmail },
      { batchSize: 50, concurrency: 5, retryBaseDelayMs: 50 }
    );

    // 2. 55-branch x 2 drivers = 110 drivers OwnTracks ingest + customer & dispatcher polling across appA & appB
    const simOrders: Array<{
      orderId: string;
      assignmentId: string;
      membershipId: string;
      deviceId: string;
      branchLat: number;
      branchLng: number;
      secret: string;
      deviceCode: string;
    }> = [];
    const now = new Date();
    const assignedAt = new Date(now.getTime() - 120_000);

    for (let i = 0; i < branches.length; i++) {
      const branch = branches[i]!;
      for (let dIdx = 0; dIdx < 2; dIdx++) {
        const slot = i * 2 + dIdx;
        const [member] = await db
          .insert(merchantMemberships)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            email: `rehearsal-driver-${runId}-${slot}@kampot.local`,
            displayName: `Rehearsal Driver ${slot + 1}`,
            roleId: driverRole.id,
            branchScopeMode: 'selected_branches',
            isActive: true
          })
          .returning();
        createdDriverMembershipIds.push(member!.id);

        await db.insert(driverProfiles).values({
          merchantId: KAMPOT_MERCHANT_ID,
          membershipId: member!.id,
          availabilityStatus: 'available',
          maxActiveJobs: 3
        });

        const secret = `reh-sec-${runId}-${slot}`;
        const deviceCode = `reh-dev-${runId}-${slot}`;
        const [device] = await db
          .insert(driverTrackingDevices)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            membershipId: member!.id,
            deviceCode,
            deviceLabel: `Rehearsal Phone ${slot}`,
            platform: 'android',
            tokenHash: hashTrackingDeviceSecret(secret),
            isActive: true
          })
          .returning();
        createdDeviceIds.push(device!.id);

        const [ord] = await db
          .insert(orders)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: `KC-REH-${runId}-${90000 + slot}`,
            customerId: createdCustomerId,
            sourcePlatform: 'web',
            pickupName: 'Rehearsal Delivery',
            pickupLocationId: branch.id,
            status: 'ready_for_pickup',
            subtotalCents: 500,
            totalCents: 650,
            fulfillmentMode: 'delivery',
            deliveryFeeCents: 150,
            deliveryStatus: 'en_route'
          })
          .returning();
        createdOrderIds.push(ord!.id);

        const [assignment] = await db
          .insert(deliveryAssignments)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            orderId: ord!.id,
            branchId: branch.id,
            assignedMembershipId: member!.id,
            status: 'en_route',
            assignedAt,
            primaryTrackingStartedAt: assignedAt,
            collectedAt: assignedAt,
            enRouteAt: assignedAt
          })
          .returning();

        simOrders.push({
          orderId: ord!.id,
          assignmentId: assignment!.id,
          membershipId: member!.id,
          deviceId: device!.id,
          branchLat: branch.latitude,
          branchLng: branch.longitude,
          secret,
          deviceCode
        });
      }
    }

    const baseTst = Math.floor(Date.now() / 1000) - 40;
    for (let r = 0; r < 2; r++) {
      const tst = baseTst + r * 10;
      for (let start = 0; start < simOrders.length; start += 22) {
        const batch = simOrders.slice(start, start + 22);
        await Promise.all(
          batch.map(async (sim, idx) => {
            const api = (start + idx + r) % 2 === 0 ? appA : appB;
            const t0 = performance.now();
            const basicAuth = `Basic ${Buffer.from(`${sim.deviceCode}:${sim.secret}`).toString('base64')}`;
            await api.inject({
              method: 'POST',
              url: '/api/delivery/tracking/owntracks',
              headers: { authorization: basicAuth },
              payload: {
                _type: 'location',
                lat: sim.branchLat + 0.002 + r * 0.0005,
                lon: sim.branchLng + 0.002,
                tst,
                acc: 15,
                vel: 22,
                batt: 88
              }
            });
            ingestLatencies.push(performance.now() - t0);
          })
        );
      }

      const custSample = simOrders.filter((_, idx) => idx % 4 === 0);
      await Promise.all(
        custSample.map(async (sim, idx) => {
          const api = (idx + r) % 2 === 0 ? appA : appB;
          const t0 = performance.now();
          await api.inject({
            method: 'GET',
            url: `/api/orders/${sim.orderId}/delivery-tracking`,
            headers: { cookie: custCookie }
          });
          customerPollLatencies.push(performance.now() - t0);
        })
      );

      const td0 = performance.now();
      await (r % 2 === 0 ? appA : appB).inject({
        method: 'GET',
        url: '/api/staff/delivery/dispatch',
        headers: { cookie: adminCookie }
      });
      dispatcherPollLatencies.push(performance.now() - td0);
    }

    // Exercise cross-instance OwnTracks burst rate limit across appA & appB
    const burstDev = simOrders[0]!;
    const burstAuth = `Basic ${Buffer.from(`${burstDev.deviceCode}:${burstDev.secret}`).toString('base64')}`;
    let crossInstanceBurstLimitTriggered = 0;
    for (let b = 0; b < 130; b++) {
      const api = b % 2 === 0 ? appA : appB;
      const bRes = await api.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: burstAuth, 'x-forwarded-for': `198.51.100.${(b % 100) + 1}` },
        payload: {
          _type: 'location',
          lat: burstDev.branchLat + 0.003,
          lon: burstDev.branchLng + 0.003,
          tst: baseTst + 25,
          acc: 15
        }
      });
      if (bRes.statusCode === 429) {
        crossInstanceBurstLimitTriggered += 1;
      }
    }

    // Query DB connection & lock wait stats during active workload
    const [pgActivityRes, pgLocksRes] = await Promise.all([
      db.execute(sql`
        SELECT
          COUNT(*)::int AS total_connections,
          COUNT(*) FILTER (WHERE state = 'active')::int AS active_connections,
          COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_waiting_sessions
        FROM pg_stat_activity
        WHERE datname = current_database()
      `),
      db.execute(sql`
        SELECT COUNT(*)::int AS ungranted_locks
        FROM pg_locks
        WHERE NOT granted
      `)
    ]);
    const pgAct = pgActivityRes.rows[0] as Record<string, unknown>;
    const pgLck = pgLocksRes.rows[0] as Record<string, unknown>;

    // 3. Recover provider outage and verify worker drains the entire backlog cleanly
    const [backlogBefore] = await db
      .select({
        cnt: sql<number>`COUNT(*)::int`
      })
      .from(notificationDeliveries)
      .where(
        and(
          inArray(notificationDeliveries.orderId, createdOrderIds),
          inArray(notificationDeliveries.status, ['pending', 'processing'])
        )
      );

    // Make retried jobs immediately eligible so recovery drain completes without multi-second sleep
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(
        and(
          inArray(notificationDeliveries.orderId, createdOrderIds),
          eq(notificationDeliveries.status, 'pending')
        )
      );

    providerOutage = false;
    const drainRes = await drainNotificationOutbox(db, {
      telegramNotifier: fakeTelegram,
      emailSender: fakeEmail
    });

    const [backlogAfter] = await db
      .select({
        pendingOrProcessing: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} IN ('pending', 'processing'))::int`,
        deadLetter: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'dead_letter')::int`,
        totalForRun: sql<number>`COUNT(*)::int`
      })
      .from(notificationDeliveries)
      .where(inArray(notificationDeliveries.orderId, createdOrderIds));

    return {
      runId,
      apiInstances: 2,
      redisShared: true,
      branchesCount: branches.length,
      activeDriversSimulated: simOrders.length,
      checkoutOrdersCreated: checkoutCount,
      latenciesMs: {
        checkoutP50: percentile(checkoutLatencies, 0.5),
        checkoutP95: percentile(checkoutLatencies, 0.95),
        checkoutMax: percentile(checkoutLatencies, 1),
        kdsP50: percentile(kdsLatencies, 0.5),
        kdsP95: percentile(kdsLatencies, 0.95),
        kdsMax: percentile(kdsLatencies, 1),
        owntracksIngestP50: percentile(ingestLatencies, 0.5),
        owntracksIngestP95: percentile(ingestLatencies, 0.95),
        owntracksIngestMax: percentile(ingestLatencies, 1),
        customerTrackingP50: percentile(customerPollLatencies, 0.5),
        customerTrackingP95: percentile(customerPollLatencies, 0.95),
        dispatcherPollP50: percentile(dispatcherPollLatencies, 0.5),
        dispatcherPollP95: percentile(dispatcherPollLatencies, 0.95)
      },
      sharedRateLimitChecks: {
        crossInstanceBurstLimitTriggered,
        rateLimitStoreErrors:
          storeA.getDiagnostics().storeErrorsTotal + storeB.getDiagnostics().storeErrorsTotal
      },
      notificationOutbox: {
        enqueuedDuringOutage: Number(backlogAfter?.totalForRun ?? 0),
        retriedDuringOutage: outageBatch.retriedCount,
        backlogBeforeRecovery: Number(backlogBefore?.cnt ?? 0),
        sentAfterRecovery: drainRes.sentCount,
        backlogAfterDrain: Number(backlogAfter?.pendingOrProcessing ?? 0),
        deadLetterAfterDrain: Number(backlogAfter?.deadLetter ?? 0),
        drainedCleanly:
          Number(backlogAfter?.pendingOrProcessing ?? 0) === 0 &&
          Number(backlogAfter?.deadLetter ?? 0) === 0
      },
      databaseUsage: {
        poolTotalCount: pool.totalCount,
        poolIdleCount: pool.idleCount,
        poolWaitingCount: pool.waitingCount,
        pgStatActivityTotal: Number(pgAct?.total_connections ?? 0),
        pgStatActivityActive: Number(pgAct?.active_connections ?? 0),
        pgStatActivityWaitingLocks: Number(pgAct?.lock_waiting_sessions ?? 0),
        pgLocksWaitingCount: Number(pgLck?.ungranted_locks ?? 0)
      }
    };
  } finally {
    try {
      if (createdOrderIds.length > 0) {
        await db
          .delete(notificationDeliveries)
          .where(inArray(notificationDeliveries.orderId, createdOrderIds));
        await db
          .delete(payments)
          .where(inArray(payments.orderId, createdOrderIds));
      }
      if (createdDriverMembershipIds.length > 0) {
        await db
          .delete(driverLatestLocations)
          .where(inArray(driverLatestLocations.membershipId, createdDriverMembershipIds));
      }
      if (createdDeviceIds.length > 0) {
        await db
          .delete(driverTrackingDevices)
          .where(inArray(driverTrackingDevices.id, createdDeviceIds));
      }
      if (createdOrderIds.length > 0) {
        await db.delete(orders).where(inArray(orders.id, createdOrderIds));
      }
      if (createdDriverMembershipIds.length > 0) {
        await db
          .delete(merchantMemberships)
          .where(inArray(merchantMemberships.id, createdDriverMembershipIds));
      }
      if (createdZoneIds.length > 0) {
        await db.delete(branchDeliveryZones).where(inArray(branchDeliveryZones.id, createdZoneIds));
      }
      if (createdBranchConfigIds.length > 0) {
        await db
          .delete(branchDeliveryConfigs)
          .where(inArray(branchDeliveryConfigs.id, createdBranchConfigIds));
      }
      if (createdCustomerId) {
        await db.delete(customers).where(eq(customers.id, createdCustomerId));
      }
    } catch (err) {
      console.error('Production concurrency rehearsal cleanup warning:', err);
    }

    await appA.close();
    await appB.close();
    await storeA.close();
    await storeB.close();
    const cleanupRedis = new Redis(redisUrl, { connectTimeout: 1000, maxRetriesPerRequest: 1 });
    try {
      const keys = await cleanupRedis.keys(`${keyPrefix}:*`);
      if (keys.length > 0) await cleanupRedis.del(...keys);
    } catch {
      // ignore
    } finally {
      await cleanupRedis.quit().catch(() => cleanupRedis.disconnect());
    }
    if (redisProc) {
      redisProc.kill('SIGTERM');
    }
    await pool.end();
  }
}

const isCliEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  pathToFileURL(process.argv[1]!).href === import.meta.url;

if (isCliEntrypoint) {
  runProductionConcurrencyRehearsal()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error('Production concurrency rehearsal failed:', err);
      process.exitCode = 1;
    });
}
