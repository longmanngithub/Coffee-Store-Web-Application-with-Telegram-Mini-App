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
    locale?: 'en' | 'kh';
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
    const consented = await createTestOrderFixture({ allowsWriteToPm: true, locale: 'kh', withEmail: true });
    const unconsented = await createTestOrderFixture({ allowsWriteToPm: false, locale: 'kh', withEmail: false });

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
    expect(consentedJobs.every((j) => j.locale === 'kh' && j.status === 'pending')).toBe(true);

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

  it('preserves Telegram receipt ordering across two concurrent workers when older paid pauses while newer ready_for_pickup becomes eligible, while keeping other orders parallel', async () => {
    const f1 = await createTestOrderFixture();
    const f2 = await createTestOrderFixture();

    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f1.order.id,
      status: 'paid',
      dedupeKey: `xworker-paid:${f1.order.id}`
    });

    let paidGateResolve!: () => void;
    const paidGate = new Promise<void>((r) => {
      paidGateResolve = r;
    });
    let paidEnteredResolve!: () => void;
    const paidEntered = new Promise<void>((r) => {
      paidEnteredResolve = r;
    });

    const displayedByOrder = new Map<string, string>();
    const callHistory: Array<{ orderId: string; status: string }> = [];
    let nextMsgId = 91000;

    const raceNotifier: TelegramNotifier = {
      async notifyOrderStatus(payload) {
        if (payload.orderId === f1.order.id && payload.status === 'paid') {
          paidEnteredResolve();
          await paidGate;
        }
        callHistory.push({ orderId: payload.orderId!, status: payload.status });
        displayedByOrder.set(payload.orderId!, payload.status);
        return { messageId: payload.existingMessageId ?? ++nextMsgId };
      },
      async notifyOrderIssueAlert() {}
    };

    // Start Worker 1 -> claims f1 'paid' and pauses inside notifyOrderStatus
    const worker1Promise = processNotificationBatch(
      db,
      { telegramNotifier: raceNotifier },
      { workerId: 'worker-order-1', batchSize: 5, leaseSeconds: 30, lockWaitMaxMs: 5000 }
    );
    await paidEntered;

    // While Worker 1 is paused on f1 'paid', f1 advances to 'ready_for_pickup' AND f2 enqueues 'paid'
    await db
      .update(orders)
      .set({ status: 'ready_for_pickup', version: 2 })
      .where(eq(orders.id, f1.order.id));
    const readyQueued = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f1.order.id,
      status: 'ready_for_pickup',
      dedupeKey: `xworker-ready:${f1.order.id}`
    });
    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f2.order.id,
      status: 'paid',
      dedupeKey: `xworker-other:${f2.order.id}`
    });

    // Worker 2 starts while Worker 1 is STILL paused on f1 'paid'
    const worker2Promise = processNotificationBatch(
      db,
      { telegramNotifier: raceNotifier },
      { workerId: 'worker-order-2', batchSize: 5, leaseSeconds: 30, lockWaitMaxMs: 5000 }
    );

    // f2 must finish in parallel without waiting for Worker 1's lock on f1!
    const deadline = Date.now() + 3000;
    while (!displayedByOrder.has(f2.order.id) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(displayedByOrder.get(f2.order.id)).toBe('paid');

    // Now release Worker 1's slow 'paid' call on f1
    paidGateResolve();
    const [res1, res2] = await Promise.all([worker1Promise, worker2Promise]);
    expect(res1.sentCount + res2.sentCount).toBe(3);

    // Final displayed status and sequence on f1 must be the newer 'ready_for_pickup'
    expect(displayedByOrder.get(f1.order.id)).toBe('ready_for_pickup');
    const f1Calls = callHistory.filter((c) => c.orderId === f1.order.id).map((c) => c.status);
    expect(f1Calls).toEqual(['paid', 'ready_for_pickup']);

    const [finalOrder] = await db
      .select({ seq: orders.telegramReceiptSequence, msgId: orders.telegramMessageId })
      .from(orders)
      .where(eq(orders.id, f1.order.id));
    expect(finalOrder!.seq).toBe(readyQueued.eventSequence);
    expect(finalOrder!.msgId).toBeGreaterThan(91000);
  });

  it('reconciles ambiguous Telegram provider timeouts so a delayed older edit cannot leave the receipt on an older status', async () => {
    const f = await createTestOrderFixture();
    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f.order.id,
      status: 'paid',
      dedupeKey: `ambig-paid:${f.order.id}`
    });

    let displayedStatus = '';
    let latePaidTimer: ReturnType<typeof setTimeout> | null = null;
    const ambigNotifier: TelegramNotifier = {
      async notifyOrderStatus(payload) {
        if (payload.status === 'paid') {
          // Simulate an un-aborted slow HTTP call landing late after worker timeout
          latePaidTimer = setTimeout(() => {
            displayedStatus = 'paid';
          }, 90);
          await new Promise((r) => setTimeout(r, 250));
          return { messageId: 95001 };
        }
        displayedStatus = payload.status;
        return { messageId: payload.existingMessageId ?? 95002 };
      },
      async notifyOrderIssueAlert() {}
    };

    // Attempt 1 hits bounded worker provider timeout (ambiguousTimeout: true)
    const batch1 = await processNotificationBatch(
      db,
      { telegramNotifier: ambigNotifier },
      { workerId: 'worker-ambig-1', leaseSeconds: 2, providerTimeoutMs: 30, retryBaseDelayMs: 120 }
    );
    expect(batch1.retriedCount).toBe(1);

    // Order moves to ready_for_pickup and succeeds BEFORE late paid edit lands
    await db
      .update(orders)
      .set({ status: 'ready_for_pickup', version: 2 })
      .where(eq(orders.id, f.order.id));
    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f.order.id,
      status: 'ready_for_pickup',
      dedupeKey: `ambig-ready:${f.order.id}`
    });
    const batch2 = await processNotificationBatch(
      db,
      { telegramNotifier: ambigNotifier },
      { workerId: 'worker-ambig-2', leaseSeconds: 30 }
    );
    expect(batch2.sentCount).toBe(1);
    expect(displayedStatus).toBe('ready_for_pickup');

    // Wait for late slow HTTP call to corrupt displayedStatus back to 'paid', then let drain recover
    await new Promise((r) => setTimeout(r, 150));
    expect(displayedStatus).toBe('paid');

    // Force retry readiness now -> stale paid sees prior ambiguous_timeout & enqueues reconciliation repair
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.orderId, f.order.id));

    await drainNotificationOutbox(db, { telegramNotifier: ambigNotifier });
    if (latePaidTimer) clearTimeout(latePaidTimer);

    expect(displayedStatus).toBe('ready_for_pickup');
    const deliveries = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, f.order.id));
    expect(deliveries.some((d) => d.status === 'skipped_stale')).toBe(true);
    expect(deliveries.some((d) => d.dedupeKey?.startsWith('reconcile-ambiguous:') && d.status === 'sent')).toBe(true);
  });

  it('prevents expired workers from reverting reclaimed sent jobs, overwriting receipt metadata, or sending queued jobs after claim loss', async () => {
    // Part A: Paused original worker fails late after job was reclaimed & marked sent
    const f1 = await createTestOrderFixture({ withEmail: true });
    const f2 = await createTestOrderFixture({ withEmail: true });

    const q1 = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f1.order.id,
      status: 'paid',
      dedupeKey: `fencing-1:${f1.order.id}`,
      channels: ['telegram']
    });
    const q2 = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f2.order.id,
      status: 'paid',
      dedupeKey: `fencing-2:${f2.order.id}`,
      channels: ['telegram']
    });
    const deliveryId1 = q1.enqueuedIds[0]!;
    const deliveryId2 = q2.enqueuedIds[0]!;

    let releaseWorker1!: () => void;
    let enteredWorker1!: () => void;
    const worker1Gate = new Promise<void>((r) => {
      releaseWorker1 = r;
    });
    const worker1Entered = new Promise<void>((r) => {
      enteredWorker1 = r;
    });

    const sendsByWorker: Array<{ status: string; orderId?: string }> = [];
    const slowFailingWorker1Notifier: TelegramNotifier = {
      async notifyOrderStatus(payload) {
        if (payload.orderId === f1.order.id) {
          enteredWorker1();
          await worker1Gate;
          throw new Error('Late connection error from expired worker-1');
        }
        sendsByWorker.push({ orderId: payload.orderId, status: payload.status });
        return { messageId: 777002 };
      },
      async notifyOrderIssueAlert() {}
    };

    // Force single-slot concurrency so q2 waits behind paused q1 in worker-1's batch
    const worker1Promise = processNotificationBatch(
      db,
      { telegramNotifier: slowFailingWorker1Notifier },
      { workerId: 'worker-expired', batchSize: 10, concurrency: 1, leaseSeconds: 30 }
    );
    await worker1Entered;

    // Expire both leases AND order lock while worker-1 is paused inside provider
    await db
      .update(notificationDeliveries)
      .set({ leaseExpiresAt: new Date(Date.now() - 60_000) })
      .where(inArray(notificationDeliveries.id, [deliveryId1, deliveryId2]));
    await db
      .update(orders)
      .set({ telegramReceiptLockExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, f1.order.id));

    const healthyReclaimerNotifier: TelegramNotifier = {
      async notifyOrderStatus(payload) {
        sendsByWorker.push({ orderId: payload.orderId, status: payload.status });
        return { messageId: payload.orderId === f1.order.id ? 888001 : 888002 };
      },
      async notifyOrderIssueAlert() {}
    };

    // Worker 2 reclaims both expired jobs cleanly and delivers them
    const reclaimerRes = await processNotificationBatch(
      db,
      { telegramNotifier: healthyReclaimerNotifier },
      { workerId: 'worker-reclaimer', batchSize: 10, concurrency: 2, leaseSeconds: 30 }
    );
    expect(reclaimerRes.reclaimedLeaseCount).toBe(2);
    expect(reclaimerRes.sentCount).toBe(2);

    // Release expired worker-1 -> its late failure on q1 AND its queued q2 must BOTH be discarded!
    releaseWorker1();
    const expiredRes = await worker1Promise;
    expect(expiredRes.lostClaimCount).toBe(2);
    expect(expiredRes.retriedCount).toBe(0);
    expect(expiredRes.sentCount).toBe(0);

    // Verify q1 and q2 remain 'sent' (NOT reverted to 'pending') and only reclaimer sent them once each
    const finalRows = await db
      .select()
      .from(notificationDeliveries)
      .where(inArray(notificationDeliveries.id, [deliveryId1, deliveryId2]));
    expect(finalRows.every((r) => r.status === 'sent' && r.claimToken === null)).toBe(true);
    expect(sendsByWorker.filter((s) => s.orderId === f2.order.id)).toHaveLength(1);

    const [ord1After] = await db
      .select({ msgId: orders.telegramMessageId, seq: orders.telegramReceiptSequence })
      .from(orders)
      .where(eq(orders.id, f1.order.id));
    expect(ord1After!.msgId).toBe(888001);
    expect(ord1After!.seq).toBe(q1.eventSequence);

    // Part B: Paused original worker SUCCEEDS late on a reclaimed Telegram job -> must not overwrite order metadata
    const f3 = await createTestOrderFixture();
    const q3 = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: f3.order.id,
      status: 'paid',
      dedupeKey: `fencing-late-success:${f3.order.id}`,
      channels: ['telegram']
    });
    const deliveryId3 = q3.enqueuedIds[0]!;

    let releaseLateResolve!: () => void;
    let enteredLateResolve!: () => void;
    const lateResolveGate = new Promise<void>((r) => {
      releaseLateResolve = r;
    });
    const lateResolveEntered = new Promise<void>((r) => {
      enteredLateResolve = r;
    });

    const workerLateResolve = processNotificationBatch(
      db,
      {
        telegramNotifier: {
          async notifyOrderStatus() {
            enteredLateResolve();
            await lateResolveGate;
            return { messageId: 999999 };
          },
          async notifyOrderIssueAlert() {}
        }
      },
      { workerId: 'worker-late-resolve', batchSize: 1, leaseSeconds: 30 }
    );
    await lateResolveEntered;

    await db
      .update(notificationDeliveries)
      .set({ leaseExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(notificationDeliveries.id, deliveryId3));
    await db
      .update(orders)
      .set({ telegramReceiptLockExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, f3.order.id));

    const reclaimerB = await processNotificationBatch(
      db,
      {
        telegramNotifier: {
          async notifyOrderStatus() {
            return { messageId: 777123 };
          },
          async notifyOrderIssueAlert() {}
        }
      },
      { workerId: 'worker-reclaimer-b', batchSize: 1, leaseSeconds: 30 }
    );
    expect(reclaimerB.sentCount).toBe(1);

    releaseLateResolve();
    const lateResB = await workerLateResolve;
    expect(lateResB.lostClaimCount).toBe(1);
    expect(lateResB.sentCount).toBe(0);

    const [ord3After] = await db
      .select({ msgId: orders.telegramMessageId, seq: orders.telegramReceiptSequence })
      .from(orders)
      .where(eq(orders.id, f3.order.id));
    expect(ord3After!.msgId).toBe(777123);
    expect(ord3After!.seq).toBe(q3.eventSequence);
  });

  it('repairs a late Telegram edit after the original job exhausts its retry budget', async () => {
    const f = await createTestOrderFixture();
    await db.update(orders).set({ telegramMessageId: 12345 }).where(eq(orders.id, f.order.id));
    let releaseOld!: () => void;
    let finishOld!: () => void;
    const holdOld = new Promise<void>((resolve) => { releaseOld = resolve; });
    const oldFinished = new Promise<void>((resolve) => { finishOld = resolve; });
    let displayedStatus = '';
    const notifier: TelegramNotifier = {
      async notifyOrderStatus(payload) {
        if (payload.status === 'paid') {
          await holdOld;
          displayedStatus = payload.status;
          finishOld();
        } else {
          displayedStatus = payload.status;
        }
        return { messageId: 12345 };
      },
      async notifyOrderIssueAlert() {}
    };

    // Test the final allowed send attempt, after earlier attempts have exhausted the retry budget.
    await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID, orderId: f.order.id, status: 'paid',
      dedupeKey: 'audit-last-attempt', maxAttempts: 1
    });
    let expectedSequence = 0;
    try {
      const lastAttempt = await processNotificationBatch(db, { telegramNotifier: notifier }, { providerTimeoutMs: 30 });
      expect(lastAttempt.deadLetterCount).toBe(1);
      await db.update(orders).set({ status: 'ready_for_pickup', version: 2 }).where(eq(orders.id, f.order.id));
      const ready = await enqueueOrderStatusNotifications(db, {
        merchantId: KAMPOT_MERCHANT_ID, orderId: f.order.id, status: 'ready_for_pickup', dedupeKey: 'audit-after-last'
      });
      expectedSequence = ready.eventSequence;
      const newer = await processNotificationBatch(db, { telegramNotifier: notifier });
      expect(newer.sentCount).toBe(1);
      expect(displayedStatus).toBe('ready_for_pickup');
    } finally {
      releaseOld();
    }
    await oldFinished;
    expect(displayedStatus).toBe('paid');

    const jobs = await db.select().from(notificationDeliveries)
      .where(eq(notificationDeliveries.orderId, f.order.id));
    expect(jobs.find((job) => job.targetStatus === 'paid' && job.status === 'dead_letter')?.providerStatus)
      .toBe('ambiguous_timeout_exhausted');
    const recoveries = jobs.filter((job) => job.payloadJson?.terminalReceiptRecovery === true);
    expect(recoveries).toHaveLength(1);
    const [recovery] = recoveries;
    expect(recovery!.availableAt.getTime()).toBeGreaterThan(Date.now());

    // Move the scheduled recovery into its eligibility window without waiting on a timer.
    await db.update(notificationDeliveries).set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, recovery!.id));
    const recovered = await drainNotificationOutbox(db, { telegramNotifier: notifier });
    expect(recovered.sentCount).toBe(1);
    expect(displayedStatus).toBe('ready_for_pickup');
    const [updatedOrder] = await db.select({ sequence: orders.telegramReceiptSequence })
      .from(orders).where(eq(orders.id, f.order.id));
    expect(updatedOrder!.sequence).toBe(expectedSequence);
  });

  it('keeps timeout repair tied to original sequence so subsequent completed status is never skipped, skips stale delayed repairs, and recovers when no newer status exists', async () => {
    // 1) Core bug regression:
    //    paid times out -> ready_for_pickup is sent -> completed is queued (temporarily delayed) ->
    //    repair replays ready_for_pickup -> completed becomes eligible -> completed MUST be sent and advance seq.
    const fMain = await createTestOrderFixture();
    const qPaid = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fMain.order.id,
      status: 'paid',
      dedupeKey: `repair-seq-paid:${fMain.order.id}`,
      channels: ['telegram']
    });

    const displayedByOrder = new Map<string, string>();
    const callsByOrder = new Map<string, string[]>();
    const lateTimers: ReturnType<typeof setTimeout>[] = [];

    const makeNotifier = (timeoutFirstPaidForOrderIds: Set<string>): TelegramNotifier => ({
      async notifyOrderStatus(payload) {
        const orderId = payload.orderId!;
        const list = callsByOrder.get(orderId) ?? [];
        if (payload.status === 'paid' && timeoutFirstPaidForOrderIds.has(orderId)) {
          timeoutFirstPaidForOrderIds.delete(orderId);
          // Simulate slow un-aborted paid edit overwriting receipt later
          lateTimers.push(
            setTimeout(() => {
              displayedByOrder.set(orderId, 'paid');
            }, 70)
          );
          await new Promise((r) => setTimeout(r, 200));
          return { messageId: payload.existingMessageId ?? 96001 };
        }
        list.push(payload.status);
        callsByOrder.set(orderId, list);
        displayedByOrder.set(orderId, payload.status);
        return { messageId: payload.existingMessageId ?? 96002 };
      },
      async notifyOrderIssueAlert() {}
    });

    const timeoutOrders = new Set([fMain.order.id]);
    const notifier = makeNotifier(timeoutOrders);

    // paid hits bounded ambiguous timeout
    const b1 = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-repair-1', leaseSeconds: 3, providerTimeoutMs: 25, retryBaseDelayMs: 5000 }
    );
    expect(b1.retriedCount).toBe(1);

    // ready_for_pickup advances and succeeds
    await db
      .update(orders)
      .set({ status: 'ready_for_pickup', version: 2 })
      .where(eq(orders.id, fMain.order.id));
    const qReady = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fMain.order.id,
      status: 'ready_for_pickup',
      dedupeKey: `repair-seq-ready:${fMain.order.id}`,
      channels: ['telegram']
    });

    const b2 = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-repair-2', leaseSeconds: 30 }
    );
    expect(b2.sentCount).toBe(1);
    expect(displayedByOrder.get(fMain.order.id)).toBe('ready_for_pickup');

    // completed is queued BEFORE repair runs, but temporarily delayed
    await db
      .update(orders)
      .set({ status: 'completed', version: 3 })
      .where(eq(orders.id, fMain.order.id));
    const qCompleted = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fMain.order.id,
      status: 'completed',
      dedupeKey: `repair-seq-completed:${fMain.order.id}`,
      channels: ['telegram']
    });
    const completedId = qCompleted.enqueuedIds[0]!;
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() + 60_000) })
      .where(eq(notificationDeliveries.id, completedId));

    // Wait for late 'paid' edit to corrupt displayed receipt back to 'paid'
    await new Promise((r) => setTimeout(r, 120));
    expect(displayedByOrder.get(fMain.order.id)).toBe('paid');

    // Make retried paid eligible now (completed remains delayed!)
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, qPaid.enqueuedIds[0]!));

    // Step A: paid sees ready_for_pickup (seq_ready) already delivered -> marks skipped_stale & enqueues repair tied to qReady.eventSequence
    const bPaidRetry = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-repair-3', leaseSeconds: 30 }
    );
    expect(bPaidRetry.skippedStaleCount).toBe(1);

    const [repairRow] = await db
      .select()
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.orderId, fMain.order.id),
          sql`${notificationDeliveries.dedupeKey} LIKE 'reconcile-ambiguous:%'`
        )
      );
    expect(repairRow).toBeDefined();
    expect(repairRow!.eventSequence).toBe(qReady.eventSequence);
    expect(repairRow!.eventSequence).toBeLessThan(qCompleted.eventSequence);
    expect(repairRow!.targetStatus).toBe('ready_for_pickup');
    expect(repairRow!.payloadJson?.receiptRepair).toBe(true);
    expect(repairRow!.payloadJson?.targetSequence).toBe(qReady.eventSequence);

    // Step B: worker executes repair while completed is STILL delayed
    const bRepairRun = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-repair-4', leaseSeconds: 30 }
    );
    expect(bRepairRun.sentCount).toBe(1);
    expect(displayedByOrder.get(fMain.order.id)).toBe('ready_for_pickup');

    // Repair must NEVER advance orders.telegramReceiptSequence past qReady.eventSequence
    const [afterRepairOrder] = await db
      .select({ seq: orders.telegramReceiptSequence })
      .from(orders)
      .where(eq(orders.id, fMain.order.id));
    expect(afterRepairOrder!.seq).toBe(qReady.eventSequence);

    // Step C: now completed becomes eligible -> MUST be sent (NOT skipped_stale!)
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, completedId));
    const bCompletedRun = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-repair-5', leaseSeconds: 30 }
    );
    expect(bCompletedRun.sentCount).toBe(1);
    expect(bCompletedRun.skippedStaleCount).toBe(0);
    expect(displayedByOrder.get(fMain.order.id)).toBe('completed');

    const [completedRowAfter] = await db
      .select({ status: notificationDeliveries.status })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.id, completedId));
    expect(completedRowAfter!.status).toBe('sent');

    const [finalMainOrder] = await db
      .select({ seq: orders.telegramReceiptSequence })
      .from(orders)
      .where(eq(orders.id, fMain.order.id));
    expect(finalMainOrder!.seq).toBe(qCompleted.eventSequence);

    // 2) Delayed repair (and already-queued legacy staging repair) CANNOT overwrite an already delivered completed receipt:
    const fDelayed = await createTestOrderFixture();
    timeoutOrders.add(fDelayed.order.id);
    const qDPaid = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fDelayed.order.id,
      status: 'paid',
      dedupeKey: `delayed-repair-paid:${fDelayed.order.id}`,
      channels: ['telegram']
    });
    await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-del-1', leaseSeconds: 3, providerTimeoutMs: 25, retryBaseDelayMs: 5000 }
    );
    await db
      .update(orders)
      .set({ status: 'ready_for_pickup', version: 2 })
      .where(eq(orders.id, fDelayed.order.id));
    const qDReady = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fDelayed.order.id,
      status: 'ready_for_pickup',
      dedupeKey: `delayed-repair-ready:${fDelayed.order.id}`,
      channels: ['telegram']
    });
    await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-del-2', leaseSeconds: 30 }
    );

    // Retry paid -> enqueues repair for ready_for_pickup, then delay the repair
    await new Promise((r) => setTimeout(r, 100));
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, qDPaid.enqueuedIds[0]!));
    await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-del-3', leaseSeconds: 30 }
    );
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() + 60_000) })
      .where(
        and(
          eq(notificationDeliveries.orderId, fDelayed.order.id),
          sql`${notificationDeliveries.dedupeKey} LIKE 'reconcile-ambiguous:%'`
        )
      );

    // completed runs first while the repair is delayed
    await db
      .update(orders)
      .set({ status: 'completed', version: 3 })
      .where(eq(orders.id, fDelayed.order.id));
    const qDCompleted = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fDelayed.order.id,
      status: 'completed',
      dedupeKey: `delayed-repair-completed:${fDelayed.order.id}`,
      channels: ['telegram']
    });
    await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-del-4', leaseSeconds: 30 }
    );
    expect(displayedByOrder.get(fDelayed.order.id)).toBe('completed');

    // Also insert a pre-existing legacy staging repair row (higher allocated eventSequence, no payloadJson.receiptRepair)
    await db.insert(notificationDeliveries).values({
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fDelayed.order.id,
      customerId: fDelayed.customerId,
      channel: 'telegram',
      templateKey: 'order.status_changed',
      locale: 'en',
      recipient: '90000000',
      payloadJson: { orderId: fDelayed.order.id, status: 'ready_for_pickup' },
      dedupeKey: `reconcile-ambiguous:legacy-${fDelayed.order.id}:seq${qDReady.eventSequence}:telegram`,
      jobKind: 'order_status_receipt',
      category: 'transactional',
      eventSequence: qDCompleted.eventSequence + 10,
      targetStatus: 'ready_for_pickup',
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 5,
      availableAt: new Date(Date.now() - 1000)
    });

    // Release delayed repair -> BOTH new & legacy stale repairs must be skipped BEFORE calling Telegram
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.orderId, fDelayed.order.id));
    const callsBeforeDelayedRepair = [...(callsByOrder.get(fDelayed.order.id) ?? [])];
    const bDelayedRepair = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-del-5', leaseSeconds: 30 }
    );
    expect(bDelayedRepair.skippedStaleCount).toBe(2);
    expect(bDelayedRepair.sentCount).toBe(0);
    expect(callsByOrder.get(fDelayed.order.id)).toEqual(callsBeforeDelayedRepair);
    expect(displayedByOrder.get(fDelayed.order.id)).toBe('completed');

    const [finalDelayedOrder] = await db
      .select({ seq: orders.telegramReceiptSequence })
      .from(orders)
      .where(eq(orders.id, fDelayed.order.id));
    expect(finalDelayedOrder!.seq).toBe(qDCompleted.eventSequence);

    // 3) Timeout repair / recovery still works cleanly when no newer status exists:
    const fNoNewer = await createTestOrderFixture();
    timeoutOrders.add(fNoNewer.order.id);
    const qOnlyPaid = await enqueueOrderStatusNotifications(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      orderId: fNoNewer.order.id,
      status: 'paid',
      dedupeKey: `no-newer-paid:${fNoNewer.order.id}`,
      channels: ['telegram']
    });
    const bNoNewer1 = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-nonew-1', leaseSeconds: 3, providerTimeoutMs: 25, retryBaseDelayMs: 5000 }
    );
    expect(bNoNewer1.retriedCount).toBe(1);
    await new Promise((r) => setTimeout(r, 100));
    await db
      .update(notificationDeliveries)
      .set({ availableAt: new Date(Date.now() - 1000) })
      .where(eq(notificationDeliveries.id, qOnlyPaid.enqueuedIds[0]!));
    const bNoNewer2 = await processNotificationBatch(
      db,
      { telegramNotifier: notifier },
      { workerId: 'worker-nonew-2', leaseSeconds: 30 }
    );
    expect(bNoNewer2.sentCount).toBe(1);
    expect(displayedByOrder.get(fNoNewer.order.id)).toBe('paid');
    const [finalNoNewerOrder] = await db
      .select({ seq: orders.telegramReceiptSequence, ambig: orders.telegramReceiptAmbiguousAt })
      .from(orders)
      .where(eq(orders.id, fNoNewer.order.id));
    expect(finalNoNewerOrder!.seq).toBe(qOnlyPaid.eventSequence);
    expect(finalNoNewerOrder!.ambig).toBeNull();

    for (const t of lateTimers) clearTimeout(t);
  });
});
