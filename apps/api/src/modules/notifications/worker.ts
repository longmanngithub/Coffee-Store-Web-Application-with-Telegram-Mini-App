import os from 'node:os';
import { computeOrderReceiptSummary } from '@coffee/shared';
import { and, asc, eq, inArray, lte, ne, or, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { notificationDeliveries } from '../../db/platformTenancySchema.js';
import { authIdentities, authUsers, customers, orders } from '../../db/schema.js';
import type { EmailSender } from '../../lib/email.js';
import { loadPickupLocationById, loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById } from '../orders/queries.js';
import type { NotifiableOrderStatus, TelegramNotifier } from '../telegram/notifier.js';
import { classifyProviderError, NotificationProviderError } from './providerErrors.js';

export type ClaimedNotificationJob = typeof notificationDeliveries.$inferSelect;

export interface NotificationWorkerDeps {
  telegramNotifier: TelegramNotifier;
  emailSender?: EmailSender;
  appBaseUrl?: string;
  logger?: {
    info?: (obj: unknown, msg?: string) => void;
    warn?: (obj: unknown, msg?: string) => void;
  };
}

export interface ProcessBatchOptions {
  workerId?: string;
  batchSize?: number;
  concurrency?: number;
  leaseSeconds?: number;
  retryBaseDelayMs?: number;
  now?: Date;
}

export interface ProcessBatchResult {
  claimedCount: number;
  sentCount: number;
  retriedCount: number;
  deadLetterCount: number;
  skippedStaleCount: number;
  reclaimedLeaseCount: number;
}

function defaultWorkerId(): string {
  return `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildOrderUrl(appBaseUrl: string | undefined, orderId: string, merchantSlug?: string): string {
  const cleanBase = (appBaseUrl ?? 'http://localhost:5173').trim().replace(/\/+$/, '');
  if (merchantSlug && merchantSlug !== 'kampot-coffee') {
    return `${cleanBase}/m/${encodeURIComponent(merchantSlug)}/orders/${encodeURIComponent(orderId)}`;
  }
  return `${cleanBase}/orders/${encodeURIComponent(orderId)}`;
}

export function computeBackoffDelayMs(attemptCount: number, baseDelayMs = 2_000): number {
  const capped = Math.min(300_000, baseDelayMs * 2 ** Math.max(0, attemptCount - 1));
  const jitter = Math.floor(Math.random() * Math.min(500, Math.max(50, Math.floor(capped * 0.1))));
  return capped + jitter;
}

/**
 * Claims up to `batchSize` pending or lease-expired notification jobs atomically using
 * PostgreSQL `FOR UPDATE SKIP LOCKED`, holding the DB transaction only for the claim update.
 */
export async function claimNotificationBatch(
  db: AppDb,
  options: {
    workerId: string;
    batchSize?: number;
    leaseSeconds?: number;
    now?: Date;
  }
): Promise<{ jobs: ClaimedNotificationJob[]; reclaimedCount: number }> {
  const now = options.now ?? new Date();
  const batchSize = Math.min(Math.max(1, options.batchSize ?? 25), 100);
  const leaseSeconds = Math.min(Math.max(10, options.leaseSeconds ?? 60), 600);
  const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

  return db.transaction(async (tx) => {
    const lockedCandidates = await tx
      .select({
        id: notificationDeliveries.id,
        priorStatus: notificationDeliveries.status
      })
      .from(notificationDeliveries)
      .where(
        and(
          ne(notificationDeliveries.jobKind, 'tracked_notification'),
          or(
            and(
              eq(notificationDeliveries.status, 'pending'),
              lte(notificationDeliveries.availableAt, now)
            ),
            and(
              eq(notificationDeliveries.status, 'processing'),
              lte(notificationDeliveries.leaseExpiresAt, now)
            )
          )
        )
      )
      .orderBy(asc(notificationDeliveries.availableAt), asc(notificationDeliveries.createdAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    if (lockedCandidates.length === 0) {
      return { jobs: [], reclaimedCount: 0 };
    }

    const reclaimedCount = lockedCandidates.filter((c) => c.priorStatus === 'processing').length;
    const ids = lockedCandidates.map((c) => c.id);

    const updated = await tx
      .update(notificationDeliveries)
      .set({
        status: 'processing',
        lockedAt: now,
        lockedBy: options.workerId,
        leaseExpiresAt,
        attemptCount: sql`${notificationDeliveries.attemptCount} + 1`,
        updatedAt: now
      })
      .where(inArray(notificationDeliveries.id, ids))
      .returning();

    updated.sort(
      (a, b) =>
        (a.eventSequence ?? Number.MAX_SAFE_INTEGER) -
          (b.eventSequence ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.getTime() - b.createdAt.getTime()
    );

    return { jobs: updated, reclaimedCount };
  });
}

async function markJobSent(
  db: AppDb,
  jobId: string,
  params: { providerMessageId?: string | null; providerStatus: string }
): Promise<void> {
  const now = new Date();
  await db
    .update(notificationDeliveries)
    .set({
      status: 'sent',
      sentAt: now,
      providerMessageId: params.providerMessageId ?? null,
      providerStatus: params.providerStatus,
      lastError: null,
      lockedAt: null,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(eq(notificationDeliveries.id, jobId));
}

async function markJobSkippedStale(db: AppDb, jobId: string, reason: string): Promise<void> {
  const now = new Date();
  await db
    .update(notificationDeliveries)
    .set({
      status: 'skipped_stale',
      providerStatus: 'superseded_stale',
      lastError: reason.slice(0, 400),
      lockedAt: null,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(eq(notificationDeliveries.id, jobId));
}

async function recordJobFailure(
  db: AppDb,
  job: ClaimedNotificationJob,
  err: unknown,
  retryBaseDelayMs: number
): Promise<'retried' | 'dead_letter'> {
  const now = new Date();
  const classified = classifyProviderError(err);
  const canRetry = classified.transient && job.attemptCount < job.maxAttempts;
  const truncatedError = `[${classified.code}] ${classified.message}`.slice(0, 400);

  if (canRetry) {
    const delayMs = computeBackoffDelayMs(job.attemptCount, retryBaseDelayMs);
    const nextAvailableAt = new Date(now.getTime() + delayMs);
    await db
      .update(notificationDeliveries)
      .set({
        status: 'pending',
        availableAt: nextAvailableAt,
        providerStatus: classified.ambiguousTimeout ? 'ambiguous_timeout' : 'transient_error',
        lastError: truncatedError,
        lockedAt: null,
        lockedBy: null,
        leaseExpiresAt: null,
        updatedAt: now
      })
      .where(eq(notificationDeliveries.id, job.id));
    return 'retried';
  }

  await db
    .update(notificationDeliveries)
    .set({
      status: 'dead_letter',
      failedPermanentlyAt: now,
      providerStatus: classified.ambiguousTimeout
        ? 'ambiguous_timeout_exhausted'
        : classified.transient
          ? 'retries_exhausted'
          : 'permanent_failure',
      lastError: truncatedError,
      lockedAt: null,
      lockedBy: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(eq(notificationDeliveries.id, job.id));
  return 'dead_letter';
}

async function executeClaimedJob(
  db: AppDb,
  deps: NotificationWorkerDeps,
  job: ClaimedNotificationJob,
  retryBaseDelayMs: number
): Promise<'sent' | 'retried' | 'dead_letter' | 'skipped_stale'> {
  try {
    if (!job.orderId) {
      throw new NotificationProviderError('Notification job is missing orderId.', {
        transient: false,
        providerCode: 'MISSING_ORDER_ID'
      });
    }

    const [orderMeta] = await db
      .select({
        id: orders.id,
        merchantId: orders.merchantId,
        customerId: orders.customerId,
        pickupLocationId: orders.pickupLocationId,
        telegramChatId: orders.telegramChatId,
        telegramMessageId: orders.telegramMessageId,
        telegramReceiptSequence: orders.telegramReceiptSequence
      })
      .from(orders)
      .where(and(eq(orders.id, job.orderId), eq(orders.merchantId, job.merchantId)))
      .limit(1);

    if (!orderMeta) {
      throw new NotificationProviderError('Order no longer exists.', {
        transient: false,
        providerCode: 'ORDER_NOT_FOUND'
      });
    }

    const payloadAppBaseUrl =
      typeof job.payloadJson?.appBaseUrl === 'string' ? job.payloadJson.appBaseUrl : deps.appBaseUrl;

    if (job.jobKind === 'order_status_receipt') {
      const targetStatus = (job.targetStatus ?? job.payloadJson?.status) as
        | NotifiableOrderStatus
        | undefined;
      if (!targetStatus) {
        throw new NotificationProviderError('Notification job is missing target status.', {
          transient: false,
          providerCode: 'MISSING_TARGET_STATUS'
        });
      }

      if (
        job.channel === 'telegram' &&
        typeof job.eventSequence === 'number' &&
        orderMeta.telegramReceiptSequence > job.eventSequence
      ) {
        await markJobSkippedStale(
          db,
          job.id,
          `Skipped stale receipt update (seq ${job.eventSequence} < current ${orderMeta.telegramReceiptSequence}).`
        );
        return 'skipped_stale';
      }

      const [fullOrder, store, branch] = await Promise.all([
        loadOrderDtoById(db, orderMeta.id, false, orderMeta.merchantId, true, true),
        loadStoreSettings(db, orderMeta.merchantId),
        orderMeta.pickupLocationId
          ? loadPickupLocationById(db, orderMeta.pickupLocationId, orderMeta.merchantId)
          : Promise.resolve(null)
      ]);

      if (!fullOrder) {
        throw new NotificationProviderError('Order DTO unavailable for notification.', {
          transient: false,
          providerCode: 'ORDER_NOT_FOUND'
        });
      }

      const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
      const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;
      const pickupInstructions = branch?.pickupInstructions ?? store.pickupInstructions;
      const operatingHoursText = branch?.operatingHoursText ?? store.operatingHoursText;

      if (job.channel === 'telegram') {
        const [tgIdentity] = await db
          .select({
            telegramUserId: authIdentities.providerUserId,
            allowsWriteToPm: authIdentities.allowsWriteToPm
          })
          .from(authIdentities)
          .where(
            and(
              eq(authIdentities.customerId, orderMeta.customerId),
              eq(authIdentities.provider, 'telegram')
            )
          )
          .limit(1);

        if (!tgIdentity || !tgIdentity.allowsWriteToPm) {
          await db
            .update(notificationDeliveries)
            .set({
              status: 'skipped_consent',
              providerStatus: 'consent_withdrawn',
              lastError: 'Customer does not allow Telegram DM messages.',
              lockedAt: null,
              lockedBy: null,
              leaseExpiresAt: null,
              updatedAt: new Date()
            })
            .where(eq(notificationDeliveries.id, job.id));
          return 'skipped_stale';
        }

        const receiptSummary = computeOrderReceiptSummary(fullOrder);
        const tgResult = await deps.telegramNotifier.notifyOrderStatus({
          telegramUserId: tgIdentity.telegramUserId,
          allowsWriteToPm: tgIdentity.allowsWriteToPm,
          existingMessageId: orderMeta.telegramMessageId,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          status: targetStatus,
          pickupName: fullOrder.pickupName,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          pickupInstructions,
          operatingHoursText,
          subtotalCents: fullOrder.subtotalCents,
          discountCents: receiptSummary.discountCents,
          serviceChargeCents: receiptSummary.serviceChargeCents,
          exclusiveTaxCents: receiptSummary.exclusiveTaxCents,
          tipCents: receiptSummary.tipCents,
          passCoveredCents: receiptSummary.passCoveredCents,
          loyaltyDiscountCents: receiptSummary.loyaltyDiscountCents,
          totalCents: fullOrder.totalCents,
          currency: fullOrder.currency,
          checkoutCurrency: receiptSummary.checkoutCurrency,
          checkoutTotalMinor: receiptSummary.khrTotalRiel ?? fullOrder.totalCents,
          paymentSummaryLabel: receiptSummary.receiptPaymentLabel,
          createdAt: fullOrder.createdAt,
          paidAt: fullOrder.paidAt,
          updatedAt: fullOrder.updatedAt,
          estimatedPrepMinutes: fullOrder.estimatedPrepMinutes,
          estimatedReadyAt: fullOrder.estimatedReadyAt,
          items: fullOrder.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            lineTotalCents: item.lineTotalCents,
            modifiers: item.options.map((o) => o.optionLabel),
            specialInstructions: item.specialInstructions
          })),
          cancelReason: fullOrder.cancelReason,
          appBaseUrl: payloadAppBaseUrl,
          throwOnError: true
        });

        await db.transaction(async (tx) => {
          const seq = job.eventSequence ?? 0;
          await tx
            .update(orders)
            .set({
              ...(tgResult.messageId !== null
                ? {
                    telegramChatId: tgIdentity.telegramUserId,
                    telegramMessageId: tgResult.messageId
                  }
                : {}),
              telegramReceiptSequence: sql`GREATEST(${orders.telegramReceiptSequence}, ${seq})`
            })
            .where(eq(orders.id, orderMeta.id));

          await tx
            .update(notificationDeliveries)
            .set({
              status: 'sent',
              sentAt: new Date(),
              providerMessageId:
                tgResult.messageId !== null ? String(tgResult.messageId) : null,
              providerStatus: 'delivered',
              lastError: null,
              lockedAt: null,
              lockedBy: null,
              leaseExpiresAt: null,
              updatedAt: new Date()
            })
            .where(eq(notificationDeliveries.id, job.id));
        });
        return 'sent';
      }

      if (job.channel === 'email') {
        if (!deps.emailSender) {
          throw new NotificationProviderError('Email sender is not configured.', {
            transient: true,
            providerCode: 'EMAIL_SENDER_UNCONFIGURED'
          });
        }
        const [emailRow] = await db
          .select({
            email: authUsers.email,
            userName: authUsers.name,
            customerName: customers.displayName
          })
          .from(customers)
          .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
          .where(eq(customers.id, orderMeta.customerId))
          .limit(1);

        const toEmail = emailRow?.email ?? job.recipient;
        if (!toEmail) {
          throw new NotificationProviderError('Customer email address missing.', {
            transient: false,
            providerCode: 'MISSING_RECIPIENT'
          });
        }

        await deps.emailSender.sendOrderStatusEmail({
          to: toEmail,
          customerName: emailRow?.userName || emailRow?.customerName || fullOrder.pickupName,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          status: targetStatus,
          pickupName: fullOrder.pickupName,
          contactPhone: fullOrder.contactPhone,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          pickupInstructions,
          operatingHoursText,
          totalCents: fullOrder.totalCents,
          currency: fullOrder.currency,
          estimatedPrepMinutes: fullOrder.estimatedPrepMinutes,
          items: fullOrder.items.map((item) => ({
            productName: item.productName,
            quantity: item.quantity,
            lineTotalCents: item.lineTotalCents,
            modifiers: item.options.map((o) => o.optionLabel),
            specialInstructions: item.specialInstructions
          })),
          cancelReason: fullOrder.cancelReason,
          orderUrl: buildOrderUrl(payloadAppBaseUrl, fullOrder.id, store.merchantSlug),
          throwOnError: true
        });

        await markJobSent(db, job.id, { providerStatus: 'delivered' });
        return 'sent';
      }
    }

    if (job.jobKind === 'order_issue_alert') {
      const alertMessage =
        typeof job.payloadJson?.message === 'string' ? job.payloadJson.message : '';
      if (!alertMessage) {
        throw new NotificationProviderError('Issue alert job missing message text.', {
          transient: false,
          providerCode: 'MISSING_ALERT_MESSAGE'
        });
      }

      const [fullOrder, store, branch] = await Promise.all([
        loadOrderDtoById(db, orderMeta.id, false, orderMeta.merchantId, true, true),
        loadStoreSettings(db, orderMeta.merchantId),
        orderMeta.pickupLocationId
          ? loadPickupLocationById(db, orderMeta.pickupLocationId, orderMeta.merchantId)
          : Promise.resolve(null)
      ]);
      if (!fullOrder) {
        throw new NotificationProviderError('Order no longer exists.', {
          transient: false,
          providerCode: 'ORDER_NOT_FOUND'
        });
      }
      const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
      const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;

      if (job.channel === 'telegram') {
        const [tgIdentity] = await db
          .select({
            telegramUserId: authIdentities.providerUserId,
            allowsWriteToPm: authIdentities.allowsWriteToPm
          })
          .from(authIdentities)
          .where(
            and(
              eq(authIdentities.customerId, orderMeta.customerId),
              eq(authIdentities.provider, 'telegram')
            )
          )
          .limit(1);

        if (!tgIdentity || !tgIdentity.allowsWriteToPm) {
          await markJobSkippedStale(db, job.id, 'Customer Telegram write permission disabled.');
          return 'skipped_stale';
        }

        if (deps.telegramNotifier.notifyOrderIssueAlert) {
          await deps.telegramNotifier.notifyOrderIssueAlert({
            telegramUserId: tgIdentity.telegramUserId,
            allowsWriteToPm: tgIdentity.allowsWriteToPm,
            orderId: fullOrder.id,
            orderNumber: fullOrder.orderNumber,
            pickupName: fullOrder.pickupName,
            storeName: store.storeName,
            pickupLocationName,
            pickupAddress,
            message: alertMessage,
            appBaseUrl: payloadAppBaseUrl,
            throwOnError: true
          });
        }
        await markJobSent(db, job.id, { providerStatus: 'delivered' });
        return 'sent';
      }

      if (job.channel === 'email') {
        if (!deps.emailSender) {
          throw new NotificationProviderError('Email sender is not configured.', {
            transient: true,
            providerCode: 'EMAIL_SENDER_UNCONFIGURED'
          });
        }
        const [emailRow] = await db
          .select({
            email: authUsers.email,
            userName: authUsers.name,
            customerName: customers.displayName
          })
          .from(customers)
          .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
          .where(eq(customers.id, orderMeta.customerId))
          .limit(1);
        const toEmail = emailRow?.email ?? job.recipient;
        if (!toEmail) {
          throw new NotificationProviderError('Customer email address missing.', {
            transient: false,
            providerCode: 'MISSING_RECIPIENT'
          });
        }

        await deps.emailSender.sendOrderIssueAlertEmail({
          to: toEmail,
          customerName: emailRow?.userName || emailRow?.customerName || fullOrder.pickupName,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          pickupName: fullOrder.pickupName,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          message: alertMessage,
          orderUrl: buildOrderUrl(payloadAppBaseUrl, fullOrder.id, store.merchantSlug),
          throwOnError: true
        });
        await markJobSent(db, job.id, { providerStatus: 'delivered' });
        return 'sent';
      }
    }

    throw new NotificationProviderError(`Unsupported notification job: ${job.jobKind}/${job.channel}`, {
      transient: false,
      providerCode: 'UNSUPPORTED_JOB'
    });
  } catch (err) {
    const outcome = await recordJobFailure(db, job, err, retryBaseDelayMs);
    deps.logger?.warn?.(
      {
        deliveryId: job.id,
        orderId: job.orderId,
        channel: job.channel,
        attempt: job.attemptCount,
        outcome
      },
      'Notification delivery attempt failed'
    );
    return outcome;
  }
}

export async function processNotificationBatch(
  db: AppDb,
  deps: NotificationWorkerDeps,
  options: ProcessBatchOptions = {}
): Promise<ProcessBatchResult> {
  const workerId = options.workerId ?? defaultWorkerId();
  const concurrency = Math.min(Math.max(1, options.concurrency ?? 5), 20);
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 2_000;

  const { jobs, reclaimedCount } = await claimNotificationBatch(db, {
    workerId,
    batchSize: options.batchSize,
    leaseSeconds: options.leaseSeconds,
    now: options.now
  });

  if (jobs.length === 0) {
    return {
      claimedCount: 0,
      sentCount: 0,
      retriedCount: 0,
      deadLetterCount: 0,
      skippedStaleCount: 0,
      reclaimedLeaseCount: 0
    };
  }

  let sentCount = 0;
  let retriedCount = 0;
  let deadLetterCount = 0;
  let skippedStaleCount = 0;

  // Group Telegram receipt updates per order so earlier status updates execute before newer ones within the batch.
  const orderChains = new Map<string, Promise<void>>();
  const queue = [...jobs];

  const runWorkerSlot = async () => {
    while (queue.length > 0) {
      const job = queue.shift();
      if (!job) return;

      const chainKey =
        job.jobKind === 'order_status_receipt' && job.channel === 'telegram' && job.orderId
          ? `tg-receipt:${job.orderId}`
          : null;

      const execute = async () => {
        const outcome = await executeClaimedJob(db, deps, job, retryBaseDelayMs);
        if (outcome === 'sent') sentCount += 1;
        else if (outcome === 'retried') retriedCount += 1;
        else if (outcome === 'dead_letter') deadLetterCount += 1;
        else skippedStaleCount += 1;
      };

      if (chainKey) {
        const prev = orderChains.get(chainKey) ?? Promise.resolve();
        const next = prev.then(execute, execute);
        orderChains.set(chainKey, next);
        await next;
      } else {
        await execute();
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, () => runWorkerSlot())
  );

  return {
    claimedCount: jobs.length,
    sentCount,
    retriedCount,
    deadLetterCount,
    skippedStaleCount,
    reclaimedLeaseCount: reclaimedCount
  };
}

export async function drainNotificationOutbox(
  db: AppDb,
  deps: NotificationWorkerDeps,
  options: ProcessBatchOptions & { maxRounds?: number } = {}
): Promise<ProcessBatchResult> {
  const maxRounds = options.maxRounds ?? 20;
  const totals: ProcessBatchResult = {
    claimedCount: 0,
    sentCount: 0,
    retriedCount: 0,
    deadLetterCount: 0,
    skippedStaleCount: 0,
    reclaimedLeaseCount: 0
  };

  for (let i = 0; i < maxRounds; i++) {
    const batch = await processNotificationBatch(db, deps, options);
    totals.claimedCount += batch.claimedCount;
    totals.sentCount += batch.sentCount;
    totals.retriedCount += batch.retriedCount;
    totals.deadLetterCount += batch.deadLetterCount;
    totals.skippedStaleCount += batch.skippedStaleCount;
    totals.reclaimedLeaseCount += batch.reclaimedLeaseCount;
    if (batch.claimedCount === 0) {
      break;
    }
  }

  return totals;
}
