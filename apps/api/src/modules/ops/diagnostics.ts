import { and, eq, sql } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { notificationDeliveries, schedulerRuns } from '../../db/platformTenancySchema.js';
import type { SharedRateLimitStore } from '../../lib/rateLimitStore.js';

export type SchedulerJobName =
  | 'cleanup_delivery_locations'
  | 'expire_unpaid_orders'
  | 'staff_ops_checklists'
  | 'notification_worker'
  | 'supabase_keep_alive';

function extractSanitizedErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0 && code.length <= 48) {
      return code;
    }
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string' && name.length > 0 && name.length <= 48) {
      return name;
    }
  }
  return 'SCHEDULER_ERROR';
}

export async function recordSchedulerRun<T extends { processedCount?: number }>(
  db: AppDb,
  jobName: SchedulerJobName,
  runner: () => Promise<T>
): Promise<T> {
  const startedAt = new Date();
  await db
    .insert(schedulerRuns)
    .values({
      jobName,
      lastStartedAt: startedAt,
      lastStatus: 'running',
      updatedAt: startedAt
    })
    .onConflictDoUpdate({
      target: schedulerRuns.jobName,
      set: {
        lastStartedAt: startedAt,
        lastStatus: 'running',
        updatedAt: startedAt
      }
    });

  try {
    const result = await runner();
    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    await db
      .insert(schedulerRuns)
      .values({
        jobName,
        lastStartedAt: startedAt,
        lastFinishedAt: finishedAt,
        lastStatus: 'ok',
        lastDurationMs: durationMs,
        lastProcessedCount: result.processedCount ?? 0,
        lastErrorCode: null,
        updatedAt: finishedAt
      })
      .onConflictDoUpdate({
        target: schedulerRuns.jobName,
        set: {
          lastFinishedAt: finishedAt,
          lastStatus: 'ok',
          lastDurationMs: durationMs,
          lastProcessedCount: result.processedCount ?? 0,
          lastErrorCode: null,
          updatedAt: finishedAt
        }
      });
    return result;
  } catch (err) {
    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    const errorCode = extractSanitizedErrorCode(err);
    await db
      .insert(schedulerRuns)
      .values({
        jobName,
        lastStartedAt: startedAt,
        lastFinishedAt: finishedAt,
        lastStatus: 'failed',
        lastDurationMs: durationMs,
        lastProcessedCount: 0,
        lastErrorCode: errorCode,
        updatedAt: finishedAt
      })
      .onConflictDoUpdate({
        target: schedulerRuns.jobName,
        set: {
          lastFinishedAt: finishedAt,
          lastStatus: 'failed',
          lastDurationMs: durationMs,
          lastErrorCode: errorCode,
          updatedAt: finishedAt
        }
      })
      .catch(() => {});
    throw err;
  }
}

export async function getOperationalDiagnosticsSummary(
  db: AppDb,
  params: {
    merchantId: string;
    rateLimitStore: SharedRateLimitStore;
  }
) {
  const now = new Date();
  const since24h = new Date(now.getTime() - 24 * 60 * 60_000);

  const [[notifCounts], storePing, schedulerRows] = await Promise.all([
    db
      .select({
        pendingCount: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'pending')::int`,
        processingCount: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'processing')::int`,
        deadLetterCount: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'dead_letter')::int`,
        failedCount: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'failed')::int`,
        skippedStaleCount: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'skipped_stale')::int`,
        sentLast24h: sql<number>`COUNT(*) FILTER (WHERE ${notificationDeliveries.status} = 'sent' AND ${notificationDeliveries.sentAt} >= ${since24h})::int`,
        totalRetries: sql<number>`COALESCE(SUM(GREATEST(${notificationDeliveries.attemptCount} - 1, 0)) FILTER (WHERE ${notificationDeliveries.createdAt} >= ${since24h}), 0)::int`,
        oldestPendingAgeSeconds: sql<number | null>`CASE WHEN MIN(${notificationDeliveries.createdAt}) FILTER (WHERE ${notificationDeliveries.status} IN ('pending', 'processing')) IS NULL THEN NULL ELSE EXTRACT(EPOCH FROM (NOW() - MIN(${notificationDeliveries.createdAt}) FILTER (WHERE ${notificationDeliveries.status} IN ('pending', 'processing'))))::int END`
      })
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.merchantId, params.merchantId)),
    params.rateLimitStore.ping(),
    db.select().from(schedulerRuns)
  ]);

  const storeDiag = params.rateLimitStore.getDiagnostics();

  return {
    generatedAt: now.toISOString(),
    notifications: {
      pendingCount: Number(notifCounts?.pendingCount ?? 0),
      processingCount: Number(notifCounts?.processingCount ?? 0),
      deadLetterCount: Number(notifCounts?.deadLetterCount ?? 0),
      failedCount: Number(notifCounts?.failedCount ?? 0),
      skippedStaleCount: Number(notifCounts?.skippedStaleCount ?? 0),
      sentLast24h: Number(notifCounts?.sentLast24h ?? 0),
      totalRetriesLast24h: Number(notifCounts?.totalRetries ?? 0),
      oldestPendingAgeSeconds:
        notifCounts?.oldestPendingAgeSeconds === null || notifCounts?.oldestPendingAgeSeconds === undefined
          ? null
          : Number(notifCounts.oldestPendingAgeSeconds)
    },
    rateLimitStore: {
      backend: storeDiag.backend,
      healthy: storePing.ok,
      pingLatencyMs: storePing.latencyMs,
      pingErrorCode: storePing.errorCode ?? null,
      storeErrorsTotal: storeDiag.storeErrorsTotal,
      lastErrorAt: storeDiag.lastErrorAt,
      lastErrorCode: storeDiag.lastErrorCode,
      lastErrorScope: storeDiag.lastErrorScope
    },
    schedulers: schedulerRows.map((row) => ({
      jobName: row.jobName,
      lastStartedAt: row.lastStartedAt?.toISOString() ?? null,
      lastFinishedAt: row.lastFinishedAt?.toISOString() ?? null,
      lastStatus: row.lastStatus,
      lastDurationMs: row.lastDurationMs,
      lastProcessedCount: row.lastProcessedCount,
      lastErrorCode: row.lastErrorCode
    }))
  };
}
