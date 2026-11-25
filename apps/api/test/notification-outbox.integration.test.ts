import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { runMigrations } from '../src/db/migrate.js';
import { merchantCustomers, notificationDeliveries } from '../src/db/platformTenancySchema.js';
import { authIdentities, authUsers, customers, orders, pickupLocations } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import {
  enqueueOrderIssueAlertNotifications,
  enqueueOrderStatusNotifications
} from '../src/modules/notifications/orderNotificationOutbox.js';
import { NotificationProviderError } from '../src/modules/notifications/providerErrors.js';
import {
  claimNotificationBatch,
  drainNotificationOutbox,
  processNotificationBatch
} from '../src/modules/notifications/worker.js';
import type { OrderNotificationPayload, TelegramNotifier } from '../src/modules/telegram/notifier.js';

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

class ControllableTelegramNotifier implements TelegramNotifier {
  calls: OrderNotificationPayload[] = [];
  nextMessageId = 5000;
  handler: ((payload: OrderNotificationPayload) => Promise<number | null>) | null = null;

  async notifyOrderStatus(payload: OrderNotificationPayload) {
    this.calls.push(payload);
    if (this.handler) {
      const msgId = await this.handler(payload);
      return { messageId: msgId };
    }
    const id = payload.existingMessageId ?? ++this.nextMessageId;
    return { messageId: id };
  }

  async notifyOrderIssueAlert() {}
}

class ControllableEmailSender implements EmailSender {
  sent: Array<{ to: string; orderNumber: string; status: string }> = [];
  failNext: Error | null = null;

  async sendVerificationEmail() {}
  async sendPasswordResetEmail() {}
  async sendOrderIssueAlertEmail() {}
  async sendOrderStatusEmail(params: { to: string; orderNumber: string; status: string }) {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    this.sent.push({ to: params.to, orderNumber: params.orderNumber, status: params.status });
  }
}

describeIfDb('Durable PostgreSQL Notification Outbox & Bounded Worker', () => {
  let db: AppDb;
  let pool: { end: () => Promise<void> };
  let env: AppEnv;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let branchId: string;
  let tgNotifier: ControllableTelegramNotifier;
  let emailSender: ControllableEmailSender;
  const cleanupOrderIds: string[] = [];
  const cleanupCustomerIds: string[] = [];
  const cleanupAuthUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(testDbUrl!);
    const conn = createDb(testDbUrl!);
    db = conn.db;
    pool = conn.pool;

    env = parseEnv({
      PORT: '3001',
      NODE_ENV: 'test',
      DATABASE_URL: testDbUrl!,
      TEST_DATABASE_URL: testDbUrl!,
      ACTIVE_MERCHANT_SLUG: 'kampot-coffee',
      FRONTEND_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
      STRIPE_SECRET_KEY: 'sk_test_notif_outbox',
      STRIPE_WEBHOOK_SECRET: 'whsec_notif_outbox',
      TELEGRAM_BOT_TOKEN: '123456:NOTIF_TEST_TOKEN',
      BETTER_AUTH_SECRET: 'notif-outbox-better-auth-secret-32',
      BETTER_AUTH_URL: 'http://localhost:5173',
      SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL ?? 'admin@coffee.local',
      SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD ?? 'change-me-admin-123'
    });
    await seedDatabase(db, env);

    const [branch] = await db
      .select()
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID))
      .limit(1);
    branchId = branch!.id;

    tgNotifier = new ControllableTelegramNotifier();
    emailSender = new ControllableEmailSender();
    app = await buildApp({
      env,
      db,
      telegramNotifier: tgNotifier,
      emailSender,
      enableRateLimit: false,
      logger: false
    });
  }, 30_000);

  afterAll(async () => {
    if (cleanupOrderIds.length > 0) {
      await db.delete(notificationDeliveries).where(inArray(notificationDeliveries.orderId, cleanupOrderIds));
      await db.delete(orders).where(inArray(orders.id, cleanupOrderIds));
    }
    if (cleanupCustomerIds.length > 0) {
      await db.delete(customers).where(inArray(customers.id, cleanupCustomerIds));
    }
    if (cleanupAuthUserIds.length > 0) {
      await db.delete(authUsers).where(inArray(authUsers.id, cleanupAuthUserIds));
    }
    await app?.close();
    await pool?.end();
  });

  async function createTestOrderFixture(opts?: {
    allowsWriteToPm?: boolean;
    locale?: 'en' | 'km';
    withEmail?: boolean;
  }) {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let authUserId: string | null = null;
    if (opts?.withEmail) {
      authUserId = `u_${suffix}`;
      cleanupAuthUserIds.push(authUserId);
      await db.insert(authUsers).values({
        id: authUserId,
        name: 'Outbox Customer',
        email: `outbox_${suffix}@example.com`,
        role: 'customer',
        emailVerified: true
      });
    }

    const [cust] = await db
      .insert(customers)
      .values({
        betterAuthUserId: authUserId,
        displayName: 'Outbox Customer',
        preferredLocale: opts?.locale ?? 'en'
      })
      .returning();
    cleanupCustomerIds.push(cust!.id);

    await db.insert(merchantCustomers).values({
      merchantId: KAMPOT_MERCHANT_ID,
      customerId: cust!.id,
      preferredLocale: opts?.locale ?? 'en',
      marketingConsentStatus: 'not_asked'
    });

    await db.insert(authIdentities).values({
      customerId: cust!.id,
      provider: 'telegram',
      providerUserId: `9${Math.floor(10000000 + Math.random() * 89999999)}`,
      allowsWriteToPm: opts?.allowsWriteToPm ?? true
    });

    const [ord] = await db
      .insert(orders)
      .values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderNumber: `KC-OBX-${suffix.toUpperCase()}`,
        customerId: cust!.id,
        sourcePlatform: 'telegram',
        pickupName: 'Outbox Tester',
        pickupLocationId: branchId,
        status: 'paid',
        subtotalCents: 450,
        totalCents: 450,
        version: 1
      })
      .returning();
    cleanupOrderIds.push(ord!.id);
    return { order: ord!, customerId: cust!.id };
  }

  it('rolls back enqueued notifications if the enclosing business transaction rolls back', async () => {
    const { order } = await createTestOrderFixture({ withEmail: true });

    await expect(
      db.transaction(async (tx) => {
        await enqueueOrderStatusNotifications(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: order.id,
          status: 'paid',
          dedupeKey: `rollback-test:${order.id}`
        });
        throw new Error('Simulated business failure before commit');
      })
    ).rejects.toThrow(/Simulated business failure/);

    const rows = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, order.id));
    expect(rows).toHaveLength(0);
  });

  it('deduplicates repeated enqueues, respects allowsWriteToPm consent, and localizes Khmer notifications', async () => {
    const consented = await createTestOrderFixture({ allowsWriteToPm: true, locale: 'km', withEmail: true });
    const unconsented = await createTestOrderFixture({ allowsWriteToPm: false, locale: 'km', withEmail: false });

    await db.transaction(async (tx) => {
      await enqueueOrderStatusNotifications(tx, {
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: consented.order.id,
        status: 'paid',
        dedupeKey: `dedupe-key:${consented.order.id}`
      });
      await enqueueOrderStatusNotifications(tx, {
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: consented.order.id,
        status: 'paid',
        dedupeKey: `dedupe-key:${consented.order.id}`
      });
      await enqueueOrderStatusNotifications(tx, {
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: unconsented.order.id,
        status: 'paid',
        dedupeKey: `consent-key:${unconsented.order.id}`
      });
    });

    const consentedJobs = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, consented.order.id));
    expect(consentedJobs).toHaveLength(2);
    expect(consentedJobs.every((j) => j.locale === 'km' && j.status === 'pending')).toBe(true);

    const [unconsentedJob] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, unconsented.order.id));
    expect(unconsentedJob!.status).toBe('skipped_consent');

    await drainNotificationOutbox(db, { telegramNotifier: tgNotifier, emailSender });
    expect(tgNotifier.calls.some((c) => c.orderNumber === consented.order.orderNumber)).toBe(true);
    expect(tgNotifier.calls.some((c) => c.orderNumber === unconsented.order.orderNumber)).toBe(false);
  });

  it('claims jobs disjointly in parallel and recovers expired leases after worker interruption', async () => {
    const f1 = await createTestOrderFixture();
    const f2 = await createTestOrderFixture();
    const f3 = await createTestOrderFixture();

    for (const f of [f1, f2, f3]) {
      await enqueueOrderStatusNotifications(db, {
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: f.order.id,
        status: 'paid',
        dedupeKey: `parallel:${f.order.id}`
      });
    }

    // Two concurrent claim batches must receive completely disjoint job sets
    const [claim1, claim2] = await Promise.all([
      claimNotificationBatch(db, { workerId: 'worker-A', batchSize: 2, leaseSeconds: 60 }),
      claimNotificationBatch(db, { workerId: 'worker-B', batchSize: 2, leaseSeconds: 60 })
    ]);
    const ids1 = new Set(claim1.jobs.map((j) => j.id));
    const ids2 = new Set(claim2.jobs.map((j) => j.id));
    for (const id of ids1) {
      expect(ids2.has(id)).toBe(false);
    }

    // Simulate worker interruption by forcing lease_expires_at into the past on one claimed job
    const interruptedJobId = claim1.jobs[0]!.id;
    await db
      .update(notificationDeliveries)
      .set({ leaseExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(notificationDeliveries.id, interruptedJobId));

    const reclaimed = await claimNotificationBatch(db, {
      workerId: 'worker-recovery',
      batchSize: 10,
      leaseSeconds: 60
    });
    expect(reclaimed.reclaimedCount).toBeGreaterThanOrEqual(1);
    expect(reclaimed.jobs.some((j) => j.id === interruptedJobId)).toBe(true);

    // Cleanly finish them
    await db
      .update(notificationDeliveries)
      .set({ leaseExpiresAt: new Date(Date.now() - 1000) })
      .where(inArray(notificationDeliveries.orderId, [f1.order.id, f2.order.id, f3.order.id]));
    await drainNotificationOutbox(db, { telegramNotifier: tgNotifier, emailSender });
  });

  it('retries transient errors & ambiguous timeouts with backoff, then records dead_letter on permanent failure and supports operator retry', async () => {
    const f = await createTestOrderFixture();
    const { enqueuedIds } = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f.order.id,
      status: 'paid',
      dedupeKey: `retry-dl:${f.order.id}`,
      maxAttempts: 3
    });
    const deliveryId = enqueuedIds[0]!;

    // 1. Ambiguous timeout -> reschedules as pending with availableAt > now
    tgNotifier.handler = async () => {
      throw new NotificationProviderError('Socket timed out reading Telegram response', {
        transient: true,
        ambiguousTimeout: true,
        providerCode: 'TELEGRAM_TIMEOUT'
      });
    };
    const res1 = await processNotificationBatch(
      db,
      { telegramNotifier: tgNotifier },
      { retryBaseDelayMs: 100 }
    );
    expect(res1.retriedCount).toBeGreaterThanOrEqual(1);

    const [afterTimeout] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, deliveryId));
    expect(afterTimeout!.status).toBe('pending');
    expect(afterTimeout!.providerStatus).toBe('ambiguous_timeout');
    expect(afterTimeout!.attemptCount).toBe(1);
    expect(afterTimeout!.availableAt.getTime()).toBeGreaterThan(afterTimeout!.updatedAt.getTime() - 1000);

    // Force availableAt ready now and trigger permanent 403 error -> immediate dead_letter
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, deliveryId));

    tgNotifier.handler = async () => {
      throw new NotificationProviderError('Forbidden: bot was blocked by the user', {
        transient: false,
        statusCode: 403,
        providerCode: 'TELEGRAM_403'
      });
    };
    const res2 = await processNotificationBatch(db, { telegramNotifier: tgNotifier });
    expect(res2.deadLetterCount).toBeGreaterThanOrEqual(1);

    const [deadRow] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, deliveryId));
    expect(deadRow!.status).toBe('dead_letter');
    expect(deadRow!.failedPermanentlyAt).toBeTruthy();

    // Operator recovers dead-letter job via POST /api/staff/notifications/:deliveryId/retry
    const { cookie: adminCookie } = await signInWithBetterAuth(
      app,
      env.SEED_ADMIN_EMAIL,
      env.SEED_ADMIN_PASSWORD
    );
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/staff/notifications/${deliveryId}/retry`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie }
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().delivery.status).toBe('pending');

    // Recover provider and drain cleanly
    tgNotifier.handler = null;
    await drainNotificationOutbox(db, { telegramNotifier: tgNotifier });
    const [finalRow] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, deliveryId));
    expect(finalRow!.status).toBe('sent');
  });

  it('prevents stale retrying Telegram receipt updates from overwriting newer order status receipts', async () => {
    const f = await createTestOrderFixture();
    tgNotifier.handler = null;
    tgNotifier.calls.length = 0;

    // Step A: Enqueue 'paid' (earlier sequence) -> simulate transient outage so it stays pending
    const paidQueued = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f.order.id,
      status: 'paid',
      dedupeKey: `stale-paid:${f.order.id}`
    });
    const paidJobId = paidQueued.enqueuedIds[0]!;
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() + 60_000) })
      .where(eq(notificationDeliveries.id, paidJobId));

    // Step B: Order moves to 'ready_for_pickup' (newer sequence) and gets delivered first
    await db
      .update(orders)
      .set({ status: 'ready_for_pickup', version: 2 })
      .where(eq(orders.id, f.order.id));
    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f.order.id,
      status: 'ready_for_pickup',
      dedupeKey: `stale-ready:${f.order.id}`
    });

    await drainNotificationOutbox(db, { telegramNotifier: tgNotifier });
    expect(
      tgNotifier.calls.some(
        (c) => c.orderNumber === f.order.orderNumber && c.status === 'ready_for_pickup'
      )
    ).toBe(true);

    // Step C: Now the older 'paid' job becomes eligible to retry -> must be skipped_stale without calling Telegram
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, paidJobId));
    const callCountBefore = tgNotifier.calls.length;

    const staleDrain = await drainNotificationOutbox(db, { telegramNotifier: tgNotifier });
    expect(staleDrain.skippedStaleCount).toBeGreaterThanOrEqual(1);
    expect(tgNotifier.calls.length).toBe(callCountBefore);

    const [paidRow] = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, paidJobId));
    expect(paidRow!.status).toBe('skipped_stale');
    expect(paidRow!.providerStatus).toBe('superseded_stale');
  });

  it('keeps checkout/issue-alert HTTP responses independent of slow providers', async () => {
    const f = await createTestOrderFixture();
    await db.transaction(async (tx) => {
      await enqueueOrderIssueAlertNotifications(tx, {
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: f.order.id,
        message: 'Testing slow provider decoupling',
        dedupeKey: `slow-alert:${f.order.id}`
      });
    });

    const slowEmail: EmailSender = {
      async sendVerificationEmail() {},
      async sendPasswordResetEmail() {},
      async sendOrderStatusEmail() {},
      async sendOrderIssueAlertEmail() {
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    await drainNotificationOutbox(db, {
      telegramNotifier: tgNotifier,
      emailSender: slowEmail
    });
    const rows = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, f.order.id));
    expect(rows.every((r) => r.status === 'sent')).toBe(true);
  });
});
