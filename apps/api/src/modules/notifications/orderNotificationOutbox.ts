import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, sql } from 'drizzle-orm';
import type { SupportedLocale } from '@coffee/shared';
import { merchantCustomers, notificationDeliveries } from '../../db/platformTenancySchema.js';
import { authIdentities, authUsers, customers, orders } from '../../db/schema.js';
import type { DbOrTx } from '../orders/queries.js';
import type { NotifiableOrderStatus } from '../telegram/notifier.js';

const notificationContextStorage = new AsyncLocalStorage<{ enqueued: boolean }>();

export function runWithNotificationContext<T>(fn: () => T): T {
  return notificationContextStorage.run({ enqueued: false }, fn);
}

export function hasPendingNotificationContextEnqueue(): boolean {
  return notificationContextStorage.getStore()?.enqueued === true;
}

function markNotificationOutboxEnqueued(): void {
  const store = notificationContextStorage.getStore();
  if (store) {
    store.enqueued = true;
  }
}

export async function nextNotificationSequence(dbOrTx: DbOrTx): Promise<number> {
  const res = await dbOrTx.execute(sql`SELECT nextval('notification_event_seq')::int AS seq`);
  const row = res.rows[0] as { seq?: number | string } | undefined;
  return Number(row?.seq ?? 1);
}

async function resolveOrderNotificationTargets(
  dbOrTx: DbOrTx,
  merchantId: string,
  orderId: string
): Promise<{
  customerId: string;
  locale: SupportedLocale;
  telegramUserId: string | null;
  allowsWriteToPm: boolean;
  email: string | null;
} | null> {
  const [orderRow] = await dbOrTx
    .select({
      customerId: orders.customerId,
      merchantId: orders.merchantId
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
    .limit(1);

  if (!orderRow) {
    return null;
  }

  const [[mc], [custAndUser], [tgIdentity]] = await Promise.all([
    dbOrTx
      .select({ preferredLocale: merchantCustomers.preferredLocale })
      .from(merchantCustomers)
      .where(
        and(
          eq(merchantCustomers.merchantId, merchantId),
          eq(merchantCustomers.customerId, orderRow.customerId)
        )
      )
      .limit(1),
    dbOrTx
      .select({
        customerLocale: customers.preferredLocale,
        email: authUsers.email
      })
      .from(customers)
      .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
      .where(eq(customers.id, orderRow.customerId))
      .limit(1),
    dbOrTx
      .select({
        providerUserId: authIdentities.providerUserId,
        allowsWriteToPm: authIdentities.allowsWriteToPm
      })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.customerId, orderRow.customerId),
          eq(authIdentities.provider, 'telegram')
        )
      )
      .limit(1)
  ]);

  const rawLocale = mc?.preferredLocale ?? custAndUser?.customerLocale ?? 'en';
  const locale: SupportedLocale = rawLocale === 'kh' ? 'kh' : 'en';

  return {
    customerId: orderRow.customerId,
    locale,
    telegramUserId: tgIdentity?.providerUserId ?? null,
    allowsWriteToPm: Boolean(tgIdentity?.allowsWriteToPm),
    email: custAndUser?.email ?? null
  };
}

async function insertTelegramStatusJob(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    customerId: string;
    locale: SupportedLocale;
    telegramUserId: string;
    allowsWriteToPm: boolean;
    status: NotifiableOrderStatus;
    eventSequence: number;
    dedupeKey: string;
    appBaseUrl?: string;
    maxAttempts: number;
    receiptRepair?: boolean;
    terminalReceiptRecovery?: boolean;
    availableAt?: Date;
  }
): Promise<string | null> {
  const payloadJson: Record<string, unknown> = {
    orderId: params.orderId,
    status: params.status,
    ...(params.receiptRepair
      ? { receiptRepair: true, targetSequence: params.eventSequence }
      : {}),
    ...(params.terminalReceiptRecovery ? { terminalReceiptRecovery: true } : {}),
    ...(params.appBaseUrl ? { appBaseUrl: params.appBaseUrl } : {})
  };

  const [inserted] = await dbOrTx
    .insert(notificationDeliveries)
    .values({
      merchantId: params.merchantId,
      orderId: params.orderId,
      customerId: params.customerId,
      channel: 'telegram',
      templateKey: 'order.status_changed',
      locale: params.locale,
      recipient: params.telegramUserId,
      payloadJson,
      dedupeKey: `${params.dedupeKey}:telegram`,
      jobKind: 'order_status_receipt',
      category: 'transactional',
      eventSequence: params.eventSequence,
      targetStatus: params.status,
      status: params.allowsWriteToPm ? 'pending' : 'skipped_consent',
      attemptCount: 0,
      maxAttempts: params.maxAttempts,
      availableAt: params.availableAt ?? new Date(),
      lastError: params.allowsWriteToPm
        ? null
        : 'Telegram allows_write_to_pm permission is false.'
    })
    .onConflictDoNothing({ target: notificationDeliveries.dedupeKey })
    .returning({ id: notificationDeliveries.id });

  return inserted?.id ?? null;
}

export async function enqueueOrderStatusNotifications(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    status: NotifiableOrderStatus;
    dedupeKey: string;
    channels?: Array<'telegram' | 'email'>;
    appBaseUrl?: string;
    maxAttempts?: number;
  }
): Promise<{ eventSequence: number; enqueuedIds: string[] }> {
  const targets = await resolveOrderNotificationTargets(dbOrTx, params.merchantId, params.orderId);
  if (!targets) {
    return { eventSequence: 0, enqueuedIds: [] };
  }

  const allowedChannels = params.channels ? new Set(params.channels) : null;
  const eventSequence = await nextNotificationSequence(dbOrTx);
  const now = new Date();
  const maxAttempts = Math.min(Math.max(1, params.maxAttempts ?? 5), 10);
  const enqueuedIds: string[] = [];

  if (targets.telegramUserId && (!allowedChannels || allowedChannels.has('telegram'))) {
    const id = await insertTelegramStatusJob(dbOrTx, {
      merchantId: params.merchantId,
      orderId: params.orderId,
      customerId: targets.customerId,
      locale: targets.locale,
      telegramUserId: targets.telegramUserId,
      allowsWriteToPm: targets.allowsWriteToPm,
      status: params.status,
      eventSequence,
      dedupeKey: params.dedupeKey,
      appBaseUrl: params.appBaseUrl,
      maxAttempts
    });
    if (id) enqueuedIds.push(id);
  }

  if (targets.email && (!allowedChannels || allowedChannels.has('email'))) {
    const payloadJson: Record<string, unknown> = {
      orderId: params.orderId,
      status: params.status,
      ...(params.appBaseUrl ? { appBaseUrl: params.appBaseUrl } : {})
    };
    const [inserted] = await dbOrTx
      .insert(notificationDeliveries)
      .values({
        merchantId: params.merchantId,
        orderId: params.orderId,
        customerId: targets.customerId,
        channel: 'email',
        templateKey: 'order.status_changed',
        locale: targets.locale,
        recipient: targets.email,
        payloadJson,
        dedupeKey: `${params.dedupeKey}:email`,
        jobKind: 'order_status_receipt',
        category: 'transactional',
        eventSequence,
        targetStatus: params.status,
        status: 'pending',
        attemptCount: 0,
        maxAttempts,
        availableAt: now
      })
      .onConflictDoNothing({ target: notificationDeliveries.dedupeKey })
      .returning({ id: notificationDeliveries.id });
    if (inserted) {
      enqueuedIds.push(inserted.id);
    }
  }

  if (enqueuedIds.length > 0) {
    markNotificationOutboxEnqueued();
  }

  return { eventSequence, enqueuedIds };
}

/**
 * Enqueues a deduplicated Telegram receipt repair tied strictly to the original
 * `targetSequence` of the status it replays (never allocating a newer sequence).
 */
export async function enqueueTelegramReceiptRepair(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    status: NotifiableOrderStatus;
    targetSequence: number;
    dedupeKey: string;
    appBaseUrl?: string;
    maxAttempts?: number;
    terminalReceiptRecovery?: boolean;
    availableAt?: Date;
  }
): Promise<{ eventSequence: number; enqueuedIds: string[] }> {
  const targets = await resolveOrderNotificationTargets(dbOrTx, params.merchantId, params.orderId);
  if (!targets || !targets.telegramUserId) {
    return { eventSequence: params.targetSequence, enqueuedIds: [] };
  }

  const id = await insertTelegramStatusJob(dbOrTx, {
    merchantId: params.merchantId,
    orderId: params.orderId,
    customerId: targets.customerId,
    locale: targets.locale,
    telegramUserId: targets.telegramUserId,
    allowsWriteToPm: targets.allowsWriteToPm,
    status: params.status,
    eventSequence: params.targetSequence,
    dedupeKey: params.dedupeKey,
    appBaseUrl: params.appBaseUrl,
    maxAttempts: Math.min(Math.max(1, params.maxAttempts ?? 5), 10),
    receiptRepair: true,
    terminalReceiptRecovery: params.terminalReceiptRecovery,
    availableAt: params.availableAt
  });

  if (id) {
    markNotificationOutboxEnqueued();
  }

  return {
    eventSequence: params.targetSequence,
    enqueuedIds: id ? [id] : []
  };
}

export async function enqueueOrderIssueAlertNotifications(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    message: string;
    dedupeKey: string;
    appBaseUrl?: string;
    maxAttempts?: number;
  }
): Promise<{ telegramQueued: boolean; emailQueued: boolean; enqueuedIds: string[] }> {
  const targets = await resolveOrderNotificationTargets(dbOrTx, params.merchantId, params.orderId);
  if (!targets) {
    return { telegramQueued: false, emailQueued: false, enqueuedIds: [] };
  }

  const eventSequence = await nextNotificationSequence(dbOrTx);
  const now = new Date();
  const maxAttempts = Math.min(Math.max(1, params.maxAttempts ?? 5), 10);
  const enqueuedIds: string[] = [];
  let telegramQueued = false;
  let emailQueued = false;

  const payloadJson: Record<string, unknown> = {
    orderId: params.orderId,
    message: params.message,
    ...(params.appBaseUrl ? { appBaseUrl: params.appBaseUrl } : {})
  };

  if (targets.telegramUserId) {
    const canSend = targets.allowsWriteToPm;
    const [inserted] = await dbOrTx
      .insert(notificationDeliveries)
      .values({
        merchantId: params.merchantId,
        orderId: params.orderId,
        customerId: targets.customerId,
        channel: 'telegram',
        templateKey: 'order.issue_alert',
        locale: targets.locale,
        recipient: targets.telegramUserId,
        payloadJson,
        dedupeKey: `${params.dedupeKey}:telegram`,
        jobKind: 'order_issue_alert',
        category: 'transactional',
        eventSequence,
        targetStatus: null,
        status: canSend ? 'pending' : 'skipped_consent',
        attemptCount: 0,
        maxAttempts,
        availableAt: now,
        lastError: canSend ? null : 'Telegram allows_write_to_pm permission is false.'
      })
      .onConflictDoNothing({ target: notificationDeliveries.dedupeKey })
      .returning({ id: notificationDeliveries.id });
    if (inserted) {
      enqueuedIds.push(inserted.id);
    }
    telegramQueued = canSend;
  }

  if (targets.email) {
    const [inserted] = await dbOrTx
      .insert(notificationDeliveries)
      .values({
        merchantId: params.merchantId,
        orderId: params.orderId,
        customerId: targets.customerId,
        channel: 'email',
        templateKey: 'order.issue_alert',
        locale: targets.locale,
        recipient: targets.email,
        payloadJson,
        dedupeKey: `${params.dedupeKey}:email`,
        jobKind: 'order_issue_alert',
        category: 'transactional',
        eventSequence,
        targetStatus: null,
        status: 'pending',
        attemptCount: 0,
        maxAttempts,
        availableAt: now
      })
      .onConflictDoNothing({ target: notificationDeliveries.dedupeKey })
      .returning({ id: notificationDeliveries.id });
    if (inserted) {
      enqueuedIds.push(inserted.id);
    }
    emailQueued = true;
  }

  if (enqueuedIds.length > 0) {
    markNotificationOutboxEnqueued();
  }

  return { telegramQueued, emailQueued, enqueuedIds };
}
