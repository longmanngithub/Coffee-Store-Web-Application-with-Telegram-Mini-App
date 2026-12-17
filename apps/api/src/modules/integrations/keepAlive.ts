import { eq, sql } from 'drizzle-orm';
import type { SupabaseKeepAliveResultDto } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { KAMPOT_MERCHANT_ID, merchants } from '../../db/merchantsSchema.js';
import { schedulerRuns } from '../../db/platformTenancySchema.js';
import { storeSettings } from '../../db/schema.js';
import { recordSchedulerRun } from '../ops/diagnostics.js';
import type { IntegrationRuntimeResolver } from './runtime.js';

const KEEP_ALIVE_COOLDOWN_MS = 60_000;
let lastKeepAliveRunAtMs = 0;

export function resetKeepAliveCooldownForTests(): void {
  lastKeepAliveRunAtMs = 0;
}

export async function runSupabaseKeepAlive(
  db: AppDb,
  resolver: IntegrationRuntimeResolver,
  options: {
    merchantId?: string;
    force?: boolean;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<SupabaseKeepAliveResultDto> {
  const start = Date.now();
  const merchantId = options.merchantId ?? KAMPOT_MERCHANT_ID;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const autoCfg = await resolver.resolveProvider('automation_security', merchantId);
  if (
    !options.force &&
    autoCfg.source === 'vault' &&
    (!autoCfg.enabled || autoCfg.publicConfig.keep_alive_enabled === 'false')
  ) {
    return {
      ok: true,
      skipped: true,
      reason: 'disabled_in_vault',
      jobName: 'supabase_keep_alive',
      database: 'active',
      storage: 'skipped',
      latencyMs: Math.max(1, Date.now() - start),
      recordedAt: new Date().toISOString()
    };
  }

  const nowMs = Date.now();
  if (!options.force && nowMs - lastKeepAliveRunAtMs < KEEP_ALIVE_COOLDOWN_MS) {
    return {
      ok: true,
      skipped: true,
      reason: 'cooldown_active',
      jobName: 'supabase_keep_alive',
      database: 'active',
      storage: 'skipped',
      latencyMs: Math.max(1, Date.now() - start),
      recordedAt: new Date(lastKeepAliveRunAtMs).toISOString()
    };
  }

  let storageStatus: 'active' | 'skipped' | 'degraded' = 'skipped';

  await recordSchedulerRun(db, 'supabase_keep_alive', async () => {
    // Perform real user-table reads (not only SELECT 1) so Supabase registers user DB activity.
    await db.select({ count: sql<number>`count(*)::int` }).from(merchants);
    await db
      .select({ id: storeSettings.id, updatedAt: storeSettings.updatedAt })
      .from(storeSettings)
      .where(eq(storeSettings.merchantId, merchantId))
      .limit(1);

    const storageCfg = await resolver.resolveProvider('supabase_storage', merchantId);
    const supabaseUrl = storageCfg.publicConfig.url?.trim().replace(/\/+$/, '');
    const serviceRoleKey = storageCfg.secrets.service_role_key?.trim();

    if (storageCfg.enabled && supabaseUrl && serviceRoleKey) {
      try {
        const res = await fetchFn(`${supabaseUrl}/storage/v1/bucket`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${serviceRoleKey}`,
            apikey: serviceRoleKey
          },
          signal: AbortSignal.timeout(5_000)
        });
        storageStatus = res.ok ? 'active' : 'degraded';
      } catch {
        storageStatus = 'degraded';
      }
    }

    return { processedCount: 1 };
  });

  lastKeepAliveRunAtMs = Date.now();

  const [runRow] = await db
    .select({ lastFinishedAt: schedulerRuns.lastFinishedAt })
    .from(schedulerRuns)
    .where(eq(schedulerRuns.jobName, 'supabase_keep_alive'))
    .limit(1);

  return {
    ok: true,
    jobName: 'supabase_keep_alive',
    database: 'active',
    storage: storageStatus,
    latencyMs: Math.max(1, Date.now() - start),
    recordedAt: (runRow?.lastFinishedAt ?? new Date()).toISOString()
  };
}
