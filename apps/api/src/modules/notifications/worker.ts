import crypto from 'node:crypto';
import os from 'node:os';
import { computeOrderReceiptSummary } from '@coffee/shared';
import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { notificationDeliveries } from '../../db/platformTenancySchema.js';
import { authIdentities, authUsers, customers, orders } from '../../db/schema.js';
import type { EmailSender } from '../../lib/email.js';
import { loadPickupLocationById, loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById } from '../orders/queries.js';
import type { NotifiableOrderStatus, TelegramNotifier } from '../telegram/notifier.js';
import { enqueueTelegramReceiptRepair } from './orderNotificationOutbox.js';
import { classifyProviderError, NotificationProviderError } from './providerErrors.js';

// Let a timed-out Telegram request settle before reasserting the receipt.
const TERMINAL_RECEIPT_REPAIR_DELAY_MS = 15_000;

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
  providerTimeoutMs?: number;
  lockWaitMaxMs?: number;
  now?: Date;
}

export interface ProcessBatchResult {
  claimedCount: number;
  sentCount: number;
  retriedCount: number;
  deadLetterCount: number;
  skippedStaleCount: number;
  reclaimedLeaseCount: number;
  lostClaimCount: number;
}

type DbExecutor = Pick<AppDb, 'select' | 'update' | 'insert' | 'execute'>;

interface OrderMetaSnapshot {
  id: string;
  merchantId: string;
  customerId: string;
  pickupLocationId: string | null;
  telegramChatId: string | null;
  telegramMessageId: number | null;
  telegramReceiptSequence: number;
  telegramReceiptAmbiguousAt: Date | null;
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

function isTelegramReceiptRepairJob(
  job: Pick<ClaimedNotificationJob, 'jobKind' | 'channel' | 'dedupeKey' | 'payloadJson'>
): boolean {
  if (job.channel !== 'telegram') return false;
  if (job.jobKind === 'order_status_receipt_repair') return true;
  if (job.jobKind !== 'order_status_receipt') return false;
  if (job.payloadJson?.receiptRepair === true) return true;
  return typeof job.dedupeKey === 'string' && job.dedupeKey.startsWith('reconcile-ambiguous:');
}

function getReceiptJobSequence(
  job: Pick<ClaimedNotificationJob, 'eventSequence' | 'dedupeKey' | 'payloadJson'>
): number | null {
  if (
    typeof job.payloadJson?.targetSequence === 'number' &&
    Number.isFinite(job.payloadJson.targetSequence)
  ) {
    return job.payloadJson.targetSequence;
  }
  if (typeof job.dedupeKey === 'string' && job.dedupeKey.startsWith('reconcile-ambiguous:')) {
    const match = /:seq(\d+)(?::telegram)?$/.exec(job.dedupeKey);
    if (match?.[1]) {
      return Number(match[1]);
    }
  }
  return typeof job.eventSequence === 'number' ? job.eventSequence : null;
}

function ownedClaimCondition(job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>) {
  return job.claimToken
    ? and(
        eq(notificationDeliveries.id, job.id),
        eq(notificationDeliveries.status, 'processing'),
        eq(notificationDeliveries.claimToken, job.claimToken)
      )
    : and(
        eq(notificationDeliveries.id, job.id),
        eq(notificationDeliveries.status, 'processing'),
        isNull(notificationDeliveries.claimToken)
      );
}

async function verifyClaimStillOwned(
  db: AppDb,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  minRemainingMs = 50
): Promise<{ owned: true; remainingLeaseMs: number } | { owned: false; remainingLeaseMs: 0 }> {
  if (!job.claimToken) {
    return { owned: false, remainingLeaseMs: 0 };
  }
  const [row] = await db
    .select({
      status: notificationDeliveries.status,
      claimToken: notificationDeliveries.claimToken,
      leaseExpiresAt: notificationDeliveries.leaseExpiresAt
    })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.id, job.id))
    .limit(1);

  if (!row || row.status !== 'processing' || row.claimToken !== job.claimToken || !row.leaseExpiresAt) {
    return { owned: false, remainingLeaseMs: 0 };
  }

  const remainingLeaseMs = row.leaseExpiresAt.getTime() - Date.now();
  if (remainingLeaseMs <= minRemainingMs) {
    return { owned: false, remainingLeaseMs: 0 };
  }
  return { owned: true, remainingLeaseMs };
}

/**
 * Races an async provider operation against an AbortController deadline strictly bounded
 * within the current claim lease so slow responses convert into explicit ambiguous timeouts.
 */
async function runWithProviderDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  providerCode: string
): Promise<T> {
  const boundedTimeoutMs = Math.max(25, Math.floor(timeoutMs));
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      ac.abort();
      reject(
        new NotificationProviderError(
          `Provider request exceeded ${boundedTimeoutMs}ms delivery deadline`,
          {
            transient: true,
            ambiguousTimeout: true,
            providerCode
          }
        )
      );
    }, boundedTimeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });

  try {
    return await Promise.race([operation(ac.signal), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function tryAcquireOrderReceiptLock(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    lockToken: string;
    lockTtlMs: number;
  }
): Promise<OrderMetaSnapshot | null> {
  const safeTtlMs = Math.max(500, Math.floor(params.lockTtlMs));
  const [lockedOrder] = await db
    .update(orders)
    .set({
      telegramReceiptLockToken: params.lockToken,
      telegramReceiptLockExpiresAt: sql`NOW() + (${safeTtlMs} * interval '1 millisecond')`
    })
    .where(
      and(
        eq(orders.id, params.orderId),
        eq(orders.merchantId, params.merchantId),
        or(
          isNull(orders.telegramReceiptLockToken),
          lte(orders.telegramReceiptLockExpiresAt, sql`NOW()`),
          eq(orders.telegramReceiptLockToken, params.lockToken)
        )
      )
    )
    .returning({
      id: orders.id,
      merchantId: orders.merchantId,
      customerId: orders.customerId,
      pickupLocationId: orders.pickupLocationId,
      telegramChatId: orders.telegramChatId,
      telegramMessageId: orders.telegramMessageId,
      telegramReceiptSequence: orders.telegramReceiptSequence,
      telegramReceiptAmbiguousAt: orders.telegramReceiptAmbiguousAt
    });

  return lockedOrder ?? null;
}

async function acquireOrderReceiptLockWithWait(
  db: AppDb,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  params: {
    merchantId: string;
    orderId: string;
    lockToken: string;
    lockTtlMs: number;
    waitBudgetMs: number;
    minRemainingLeaseMs: number;
  }
): Promise<
  | { status: 'acquired'; orderMeta: OrderMetaSnapshot; remainingLeaseMs: number }
  | { status: 'contended' }
  | { status: 'lost_claim' }
> {
  const deadline = Date.now() + Math.max(0, Math.floor(params.waitBudgetMs));

  while (true) {
    const owned = await verifyClaimStillOwned(db, job, params.minRemainingLeaseMs);
    if (!owned.owned) {
      return { status: 'lost_claim' };
    }

    const effectiveLockTtlMs = Math.max(500, Math.min(params.lockTtlMs, owned.remainingLeaseMs));
    const acquired = await tryAcquireOrderReceiptLock(db, {
      merchantId: params.merchantId,
      orderId: params.orderId,
      lockToken: params.lockToken,
      lockTtlMs: effectiveLockTtlMs
    });
    if (acquired) {
      return { status: 'acquired', orderMeta: acquired, remainingLeaseMs: owned.remainingLeaseMs };
    }

    if (Date.now() + 25 >= deadline) {
      return { status: 'contended' };
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function releaseOrderReceiptLock(db: AppDb, orderId: string, lockToken: string): Promise<void> {
  await db
    .update(orders)
    .set({
      telegramReceiptLockToken: null,
      telegramReceiptLockExpiresAt: null
    })
    .where(and(eq(orders.id, orderId), eq(orders.telegramReceiptLockToken, lockToken)))
    .catch(() => {});
}

/**
 * Claims up to `batchSize` pending or lease-expired notification jobs atomically using
 * PostgreSQL `FOR UPDATE SKIP LOCKED`, holding the DB transaction only for the claim update
 * and assigning a unique fencing `claimToken` to every claimed row.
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
  const leaseSeconds = Math.min(Math.max(1, options.leaseSeconds ?? 60), 600);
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
        claimToken: sql`gen_random_uuid()::text`,
        leaseExpiresAt,
        attemptCount: sql`${notificationDeliveries.attemptCount} + 1`,
        updatedAt: now
      })
      .where(inArray(notificationDeliveries.id, ids))
      .returning();

    updated.sort(
      (a, b) =>
        (getReceiptJobSequence(a) ?? Number.MAX_SAFE_INTEGER) -
          (getReceiptJobSequence(b) ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.getTime() - b.createdAt.getTime()
    );

    return { jobs: updated, reclaimedCount };
  });
}

async function markJobSent(
  dbOrTx: DbExecutor,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  params: { providerMessageId?: string | null; providerStatus: string }
): Promise<boolean> {
  const now = new Date();
  const [updated] = await dbOrTx
    .update(notificationDeliveries)
    .set({
      status: 'sent',
      sentAt: now,
      providerMessageId: params.providerMessageId ?? null,
      providerStatus: params.providerStatus,
      lastError: null,
      lockedAt: null,
      lockedBy: null,
      claimToken: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(ownedClaimCondition(job))
    .returning({ id: notificationDeliveries.id });
  return Boolean(updated);
}

async function markJobSkippedStale(
  db: AppDb,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  reason: string,
  providerStatus = 'superseded_stale'
): Promise<boolean> {
  const now = new Date();
  const [updated] = await db
    .update(notificationDeliveries)
    .set({
      status: 'skipped_stale',
      providerStatus,
      lastError: reason.slice(0, 400),
      lockedAt: null,
      lockedBy: null,
      claimToken: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(ownedClaimCondition(job))
    .returning({ id: notificationDeliveries.id });
  return Boolean(updated);
}

async function markJobSkippedConsent(
  db: AppDb,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  reason: string
): Promise<boolean> {
  const now = new Date();
  const [updated] = await db
    .update(notificationDeliveries)
    .set({
      status: 'skipped_consent',
      providerStatus: 'consent_withdrawn',
      lastError: reason.slice(0, 400),
      lockedAt: null,
      lockedBy: null,
      claimToken: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(ownedClaimCondition(job))
    .returning({ id: notificationDeliveries.id });
  return Boolean(updated);
}

async function releaseClaimForLockContention(
  db: AppDb,
  job: Pick<ClaimedNotificationJob, 'id' | 'claimToken'>,
  delayMs = 150
): Promise<'retried' | 'lost_claim'> {
  const now = new Date();
  const [updated] = await db
    .update(notificationDeliveries)
    .set({
      status: 'pending',
      availableAt: new Date(now.getTime() + delayMs),
      attemptCount: sql`GREATEST(${notificationDeliveries.attemptCount} - 1, 0)`,
      providerStatus: 'order_lock_contended',
      lockedAt: null,
      lockedBy: null,
      claimToken: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(ownedClaimCondition(job))
    .returning({ id: notificationDeliveries.id });
  return updated ? 'retried' : 'lost_claim';
}

async function recordJobFailure(
  db: DbExecutor,
  job: ClaimedNotificationJob,
  err: unknown,
  retryBaseDelayMs: number
): Promise<'retried' | 'dead_letter' | 'lost_claim'> {
  const now = new Date();
  const classified = classifyProviderError(err);
  const canRetry = classified.transient && job.attemptCount < job.maxAttempts;
  const truncatedError = `[${classified.code}] ${classified.message}`.slice(0, 400);

  if (canRetry) {
    const delayMs = computeBackoffDelayMs(job.attemptCount, retryBaseDelayMs);
    const nextAvailableAt = new Date(now.getTime() + delayMs);
    const [updated] = await db
      .update(notificationDeliveries)
      .set({
        status: 'pending',
        availableAt: nextAvailableAt,
        providerStatus: classified.ambiguousTimeout ? 'ambiguous_timeout' : 'transient_error',
        lastError: truncatedError,
        lockedAt: null,
        lockedBy: null,
        claimToken: null,
        leaseExpiresAt: null,
        updatedAt: now
      })
      .where(ownedClaimCondition(job))
      .returning({ id: notificationDeliveries.id });
    return updated ? 'retried' : 'lost_claim';
  }

  const [updated] = await db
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
      claimToken: null,
      leaseExpiresAt: null,
      updatedAt: now
    })
    .where(ownedClaimCondition(job))
    .returning({ id: notificationDeliveries.id });
  return updated ? 'dead_letter' : 'lost_claim';
}

async function loadLatestSentTelegramReceipt(db: AppDb, merchantId: string, orderId: string) {
  const [latestJob] = await db
    .select({
      eventSequence: notificationDeliveries.eventSequence,
      targetStatus: notificationDeliveries.targetStatus,
      payloadJson: notificationDeliveries.payloadJson
    })
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.merchantId, merchantId),
        eq(notificationDeliveries.orderId, orderId),
        eq(notificationDeliveries.channel, 'telegram'),
        eq(notificationDeliveries.jobKind, 'order_status_receipt'),
        eq(notificationDeliveries.status, 'sent'),
        sql`coalesce((${notificationDeliveries.payloadJson}->>'receiptRepair')::boolean, false) = false`,
        or(
          isNull(notificationDeliveries.dedupeKey),
          sql`${notificationDeliveries.dedupeKey} NOT LIKE 'reconcile-ambiguous:%'`
        )
      )
    )
    .orderBy(desc(notificationDeliveries.eventSequence), desc(notificationDeliveries.createdAt))
    .limit(1);

  return latestJob;
}

/**
 * Enqueues a single deduplicated reconciliation edit for the order's newest status when an
 * older Telegram receipt attempt previously timed out ambiguously and could have landed late.
 */
async function enqueueLatestTelegramReceiptRepair(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    supersededDeliveryId: string;
    currentReceiptSeq: number;
    appBaseUrl?: string;
  }
): Promise<void> {
  const latestJob = await loadLatestSentTelegramReceipt(db, params.merchantId, params.orderId);

  const repairStatus = (latestJob?.targetStatus ??
    (typeof latestJob?.payloadJson?.status === 'string'
      ? latestJob.payloadJson.status
      : undefined)) as NotifiableOrderStatus | undefined;
  if (!repairStatus) {
    return;
  }

  const targetSequence =
    typeof latestJob?.eventSequence === 'number' ? latestJob.eventSequence : params.currentReceiptSeq;

  await enqueueTelegramReceiptRepair(db, {
    merchantId: params.merchantId,
    orderId: params.orderId,
    status: repairStatus,
    targetSequence,
    dedupeKey: `reconcile-ambiguous:${params.supersededDeliveryId}:seq${targetSequence}`,
    appBaseUrl: params.appBaseUrl
  });
}

async function executeClaimedJob(
  db: AppDb,
  deps: NotificationWorkerDeps,
  job: ClaimedNotificationJob,
  options: {
    retryBaseDelayMs: number;
    leaseSeconds: number;
    providerTimeoutMs?: number;
    lockWaitMaxMs?: number;
  }
): Promise<'sent' | 'retried' | 'dead_letter' | 'skipped_stale' | 'lost_claim'> {
  const leaseMs = options.leaseSeconds * 1000;
  const safetyMarginMs = Math.min(2_000, Math.floor(leaseMs * 0.2));
  const minRemainingLeaseForSendMs = Math.min(250, safetyMarginMs);

  const initialOwned = await verifyClaimStillOwned(db, job, minRemainingLeaseForSendMs);
  if (!initialOwned.owned) {
    return 'lost_claim';
  }

  try {
    if (!job.orderId) {
      throw new NotificationProviderError('Notification job is missing orderId.', {
        transient: false,
        providerCode: 'MISSING_ORDER_ID'
      });
    }

    const payloadAppBaseUrl =
      typeof job.payloadJson?.appBaseUrl === 'string' ? job.payloadJson.appBaseUrl : deps.appBaseUrl;

    if (job.jobKind === 'order_status_receipt' && job.channel === 'telegram') {
      const requestedStatus = (job.targetStatus ?? job.payloadJson?.status) as
        | NotifiableOrderStatus
        | undefined;
      if (!requestedStatus) {
        throw new NotificationProviderError('Notification job is missing target status.', {
          transient: false,
          providerCode: 'MISSING_TARGET_STATUS'
        });
      }

      let targetStatus: NotifiableOrderStatus = requestedStatus;
      const lockToken = crypto.randomUUID();
      const lockWaitBudgetMs = Math.min(
        options.lockWaitMaxMs ?? 10_000,
        Math.max(100, initialOwned.remainingLeaseMs - safetyMarginMs - 100)
      );

      const lockResult = await acquireOrderReceiptLockWithWait(db, job, {
        merchantId: job.merchantId,
        orderId: job.orderId,
        lockToken,
        lockTtlMs: Math.max(1_000, initialOwned.remainingLeaseMs),
        waitBudgetMs: lockWaitBudgetMs,
        minRemainingLeaseMs: minRemainingLeaseForSendMs
      });

      if (lockResult.status === 'lost_claim') {
        return 'lost_claim';
      }
      if (lockResult.status === 'contended') {
        return releaseClaimForLockContention(db, job, 150);
      }

      const orderMeta = lockResult.orderMeta;
      try {
        const isRepair = isTelegramReceiptRepairJob(job);
        let jobSeq = getReceiptJobSequence(job);
        // A terminal recovery reasserts whichever genuine status is on the receipt now.
        // A regular repair stays tied to its original status and skips if superseded.
        if (
          isRepair &&
          job.payloadJson?.terminalReceiptRecovery === true &&
          jobSeq !== null &&
          orderMeta.telegramReceiptSequence > jobSeq
        ) {
          const latest = await loadLatestSentTelegramReceipt(db, job.merchantId, orderMeta.id);
          if (latest?.eventSequence === orderMeta.telegramReceiptSequence && latest.targetStatus) {
            jobSeq = latest.eventSequence;
            targetStatus = latest.targetStatus as NotifiableOrderStatus;
          }
        }

        const wasPreviouslyAmbiguous = job.providerStatus === 'ambiguous_timeout';

        if (jobSeq !== null && orderMeta.telegramReceiptSequence > jobSeq) {
          const updated = await markJobSkippedStale(
            db,
            job,
            isRepair
              ? `Skipped stale receipt repair (target seq ${jobSeq} < current ${orderMeta.telegramReceiptSequence}).`
              : `Skipped stale receipt update (seq ${jobSeq} < current ${orderMeta.telegramReceiptSequence}).`
          );
          if (!updated) {
            return 'lost_claim';
          }
          if (wasPreviouslyAmbiguous) {
            await enqueueLatestTelegramReceiptRepair(db, {
              merchantId: job.merchantId,
              orderId: orderMeta.id,
              supersededDeliveryId: job.id,
              currentReceiptSeq: orderMeta.telegramReceiptSequence,
              appBaseUrl: payloadAppBaseUrl
            });
          }
          return 'skipped_stale';
        }

        const [fullOrder, store, branch, tgIdentityRow] = await Promise.all([
          loadOrderDtoById(db, orderMeta.id, false, orderMeta.merchantId, true, true),
          loadStoreSettings(db, orderMeta.merchantId),
          orderMeta.pickupLocationId
            ? loadPickupLocationById(db, orderMeta.pickupLocationId, orderMeta.merchantId)
            : Promise.resolve(null),
          db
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
            .limit(1)
        ]);

        if (!fullOrder) {
          throw new NotificationProviderError('Order DTO unavailable for notification.', {
            transient: false,
            providerCode: 'ORDER_NOT_FOUND'
          });
        }

        const tgIdentity = tgIdentityRow[0];
        if (!tgIdentity || !tgIdentity.allowsWriteToPm) {
          const updated = await markJobSkippedConsent(
            db,
            job,
            'Customer does not allow Telegram DM messages.'
          );
          return updated ? 'skipped_stale' : 'lost_claim';
        }

        const preSendOwnership = await verifyClaimStillOwned(db, job, minRemainingLeaseForSendMs);
        if (!preSendOwnership.owned) {
          return 'lost_claim';
        }

        const budgetMs = Math.max(50, preSendOwnership.remainingLeaseMs - safetyMarginMs);
        const deadlineMs =
          options.providerTimeoutMs !== undefined
            ? Math.min(options.providerTimeoutMs, budgetMs)
            : Math.min(15_000, budgetMs);

        const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
        const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;
        const pickupInstructions = branch?.pickupInstructions ?? store.pickupInstructions;
        const operatingHoursText = branch?.operatingHoursText ?? store.operatingHoursText;
        const receiptSummary = computeOrderReceiptSummary(fullOrder);

        let tgResult: { messageId: number | null };
        try {
          tgResult = await runWithProviderDeadline(
            (signal) =>
              deps.telegramNotifier.notifyOrderStatus({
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
                throwOnError: true,
                signal
              }),
            deadlineMs,
            'TELEGRAM_TIMEOUT'
          );
        } catch (providerErr) {
          const classified = classifyProviderError(providerErr);
          if (classified.ambiguousTimeout) {
            const postTimeoutOwned = await verifyClaimStillOwned(db, job, 1);
            if (!postTimeoutOwned.owned) {
              return 'lost_claim';
            }

            const [freshOrder] = await db
              .select({ telegramReceiptSequence: orders.telegramReceiptSequence })
              .from(orders)
              .where(eq(orders.id, orderMeta.id))
              .limit(1);

            const freshSeq = freshOrder?.telegramReceiptSequence ?? orderMeta.telegramReceiptSequence;
            if (jobSeq !== null && freshSeq > jobSeq) {
              const skipped = await markJobSkippedStale(
                db,
                job,
                `Ambiguous timeout superseded by sequence ${freshSeq}.`,
                'superseded_after_ambiguous_timeout'
              );
              if (!skipped) {
                return 'lost_claim';
              }
              await enqueueLatestTelegramReceiptRepair(db, {
                merchantId: job.merchantId,
                orderId: orderMeta.id,
                supersededDeliveryId: job.id,
                currentReceiptSeq: freshSeq,
                appBaseUrl: payloadAppBaseUrl
              });
              return 'skipped_stale';
            }

            await db
              .update(orders)
              .set({ telegramReceiptAmbiguousAt: new Date() })
              .where(
                and(
                  eq(orders.id, orderMeta.id),
                  eq(orders.telegramReceiptLockToken, lockToken)
                )
              );
            if (!isRepair && jobSeq !== null && job.attemptCount >= job.maxAttempts) {
              const recoverySequence = jobSeq;
              const recoveryStatus = targetStatus;
              return await db.transaction(async (tx) => {
                const outcome = await recordJobFailure(tx, job, providerErr, options.retryBaseDelayMs);
                if (outcome === 'dead_letter') {
                  await enqueueTelegramReceiptRepair(tx, {
                    merchantId: job.merchantId,
                    orderId: orderMeta.id,
                    status: recoveryStatus,
                    targetSequence: recoverySequence,
                    dedupeKey: `terminal-receipt-recovery:${job.id}`,
                    terminalReceiptRecovery: true,
                    availableAt: new Date(Date.now() + TERMINAL_RECEIPT_REPAIR_DELAY_MS),
                    appBaseUrl: payloadAppBaseUrl
                  });
                }
                return outcome;
              });
            }
          }
          throw providerErr;
        }

        const commitOutcome = await db.transaction(async (tx) => {
          const markedSent = await markJobSent(tx, job, {
            providerMessageId: tgResult.messageId !== null ? String(tgResult.messageId) : null,
            providerStatus: 'delivered'
          });
          if (!markedSent) {
            return 'lost_claim' as const;
          }

          const seq = jobSeq ?? 0;
          await tx
            .update(orders)
            .set({
              ...(tgResult.messageId !== null
                ? {
                    telegramChatId: tgIdentity.telegramUserId,
                    telegramMessageId: tgResult.messageId
                  }
                : {}),
              ...(isRepair
                ? {}
                : {
                    telegramReceiptSequence: sql`GREATEST(${orders.telegramReceiptSequence}, ${seq})`
                  }),
              telegramReceiptAmbiguousAt: null
            })
            .where(
              and(
                eq(orders.id, orderMeta.id),
                lte(orders.telegramReceiptSequence, seq),
                or(
                  isNull(orders.telegramReceiptLockToken),
                  eq(orders.telegramReceiptLockToken, lockToken),
                  lte(orders.telegramReceiptLockExpiresAt, sql`NOW()`)
                )
              )
            );

          return 'sent' as const;
        });

        return commitOutcome;
      } finally {
        await releaseOrderReceiptLock(db, orderMeta.id, lockToken);
      }
    }

    const [orderMeta] = await db
      .select({
        id: orders.id,
        merchantId: orders.merchantId,
        customerId: orders.customerId,
        pickupLocationId: orders.pickupLocationId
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

    if (job.jobKind === 'order_status_receipt' && job.channel === 'email') {
      const targetStatus = (job.targetStatus ?? job.payloadJson?.status) as
        | NotifiableOrderStatus
        | undefined;
      if (!targetStatus) {
        throw new NotificationProviderError('Notification job is missing target status.', {
          transient: false,
          providerCode: 'MISSING_TARGET_STATUS'
        });
      }
      if (!deps.emailSender) {
        throw new NotificationProviderError('Email sender is not configured.', {
          transient: true,
          providerCode: 'EMAIL_SENDER_UNCONFIGURED'
        });
      }

      const [[fullOrder, store, branch], [emailRow]] = await Promise.all([
        Promise.all([
          loadOrderDtoById(db, orderMeta.id, false, orderMeta.merchantId, true, true),
          loadStoreSettings(db, orderMeta.merchantId),
          orderMeta.pickupLocationId
            ? loadPickupLocationById(db, orderMeta.pickupLocationId, orderMeta.merchantId)
            : Promise.resolve(null)
        ]),
        db
          .select({
            email: authUsers.email,
            userName: authUsers.name,
            customerName: customers.displayName
          })
          .from(customers)
          .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
          .where(eq(customers.id, orderMeta.customerId))
          .limit(1)
      ]);

      if (!fullOrder) {
        throw new NotificationProviderError('Order DTO unavailable for notification.', {
          transient: false,
          providerCode: 'ORDER_NOT_FOUND'
        });
      }

      const toEmail = emailRow?.email ?? job.recipient;
      if (!toEmail) {
        throw new NotificationProviderError('Customer email address missing.', {
          transient: false,
          providerCode: 'MISSING_RECIPIENT'
        });
      }

      const preSendOwned = await verifyClaimStillOwned(db, job, minRemainingLeaseForSendMs);
      if (!preSendOwned.owned) {
        return 'lost_claim';
      }

      const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
      const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;
      const pickupInstructions = branch?.pickupInstructions ?? store.pickupInstructions;
      const operatingHoursText = branch?.operatingHoursText ?? store.operatingHoursText;
      const budgetMs = Math.max(50, preSendOwned.remainingLeaseMs - safetyMarginMs);
      const deadlineMs =
        options.providerTimeoutMs !== undefined
          ? Math.min(options.providerTimeoutMs, budgetMs)
          : Math.min(15_000, budgetMs);

      await runWithProviderDeadline(
        (signal) =>
          deps.emailSender!.sendOrderStatusEmail({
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
            throwOnError: true,
            signal
          }),
        deadlineMs,
        'SMTP_TIMEOUT'
      );

      return (await markJobSent(db, job, { providerStatus: 'delivered' })) ? 'sent' : 'lost_claim';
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
          return (await markJobSkippedConsent(db, job, 'Customer Telegram write permission disabled.'))
            ? 'skipped_stale'
            : 'lost_claim';
        }

        const preSendOwned = await verifyClaimStillOwned(db, job, minRemainingLeaseForSendMs);
        if (!preSendOwned.owned) {
          return 'lost_claim';
        }

        if (deps.telegramNotifier.notifyOrderIssueAlert) {
          const budgetMs = Math.max(50, preSendOwned.remainingLeaseMs - safetyMarginMs);
          const deadlineMs =
            options.providerTimeoutMs !== undefined
              ? Math.min(options.providerTimeoutMs, budgetMs)
              : Math.min(15_000, budgetMs);
          await runWithProviderDeadline(
            (signal) =>
              deps.telegramNotifier.notifyOrderIssueAlert!({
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
                throwOnError: true,
                signal
              }),
            deadlineMs,
            'TELEGRAM_TIMEOUT'
          );
        }
        return (await markJobSent(db, job, { providerStatus: 'delivered' })) ? 'sent' : 'lost_claim';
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

        const preSendOwned = await verifyClaimStillOwned(db, job, minRemainingLeaseForSendMs);
        if (!preSendOwned.owned) {
          return 'lost_claim';
        }

        const budgetMs = Math.max(50, preSendOwned.remainingLeaseMs - safetyMarginMs);
        const deadlineMs =
          options.providerTimeoutMs !== undefined
            ? Math.min(options.providerTimeoutMs, budgetMs)
            : Math.min(15_000, budgetMs);

        await runWithProviderDeadline(
          (signal) =>
            deps.emailSender!.sendOrderIssueAlertEmail({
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
              throwOnError: true,
              signal
            }),
          deadlineMs,
          'SMTP_TIMEOUT'
        );
        return (await markJobSent(db, job, { providerStatus: 'delivered' })) ? 'sent' : 'lost_claim';
      }
    }

    throw new NotificationProviderError(`Unsupported notification job: ${job.jobKind}/${job.channel}`, {
      transient: false,
      providerCode: 'UNSUPPORTED_JOB'
    });
  } catch (err) {
    const outcome = await recordJobFailure(db, job, err, options.retryBaseDelayMs);
    deps.logger?.warn?.(
      {
        deliveryId: job.id,
        orderId: job.orderId,
        channel: job.channel,
        attempt: job.attemptCount,
        outcome
      },
      outcome === 'lost_claim'
        ? 'Notification claim lost before recording failure; discarded late result'
        : 'Notification delivery attempt failed'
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
  const leaseSeconds = Math.min(Math.max(1, options.leaseSeconds ?? 60), 600);

  const { jobs, reclaimedCount } = await claimNotificationBatch(db, {
    workerId,
    batchSize: options.batchSize,
    leaseSeconds,
    now: options.now
  });

  if (jobs.length === 0) {
    return {
      claimedCount: 0,
      sentCount: 0,
      retriedCount: 0,
      deadLetterCount: 0,
      skippedStaleCount: 0,
      reclaimedLeaseCount: 0,
      lostClaimCount: 0
    };
  }

  let sentCount = 0;
  let retriedCount = 0;
  let deadLetterCount = 0;
  let skippedStaleCount = 0;
  let lostClaimCount = 0;

  // Group Telegram receipt updates per order within this batch before coordinating cross-worker locks.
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
        const outcome = await executeClaimedJob(db, deps, job, {
          retryBaseDelayMs,
          leaseSeconds,
          providerTimeoutMs: options.providerTimeoutMs,
          lockWaitMaxMs: options.lockWaitMaxMs
        });
        if (outcome === 'sent') sentCount += 1;
        else if (outcome === 'retried') retriedCount += 1;
        else if (outcome === 'dead_letter') deadLetterCount += 1;
        else if (outcome === 'lost_claim') lostClaimCount += 1;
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
    reclaimedLeaseCount: reclaimedCount,
    lostClaimCount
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
    reclaimedLeaseCount: 0,
    lostClaimCount: 0
  };

  for (let i = 0; i < maxRounds; i++) {
    const batch = await processNotificationBatch(db, deps, options);
    totals.claimedCount += batch.claimedCount;
    totals.sentCount += batch.sentCount;
    totals.retriedCount += batch.retriedCount;
    totals.deadLetterCount += batch.deadLetterCount;
    totals.skippedStaleCount += batch.skippedStaleCount;
    totals.reclaimedLeaseCount += batch.reclaimedLeaseCount;
    totals.lostClaimCount += batch.lostClaimCount;
    if (batch.claimedCount === 0) {
      break;
    }
  }

  return totals;
}
