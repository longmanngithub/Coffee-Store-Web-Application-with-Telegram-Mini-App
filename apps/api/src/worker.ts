import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv as parseDotEnv } from 'node:util';
import { parseEnv } from './config/env.js';
import { createDb } from './db/client.js';
import {
  DynamicEmailSender,
  DynamicTelegramNotifier
} from './modules/integrations/adapters.js';
import {
  IntegrationRuntimeResolver,
  RedisVersionTracker
} from './modules/integrations/runtime.js';
import { PostgresIntegrationStore } from './modules/integrations/store.js';
import { VaultCrypto } from './modules/integrations/vaultCrypto.js';
import { processNotificationBatch } from './modules/notifications/worker.js';
import { recordSchedulerRun } from './modules/ops/diagnostics.js';

function reloadLocalEnvInDev(): void {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.NODE_ENV === 'test' ||
    process.env.IN_DOCKER === '1'
  ) {
    return;
  }
  const envPath = path.resolve(import.meta.dirname, '../../../.env');
  if (!fs.existsSync(envPath)) return;
  const parsed = parseDotEnv(fs.readFileSync(envPath, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) {
      process.env[key] = value;
    }
  }
}

function parseIntEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(min, Math.floor(num)), max);
}

async function main() {
  reloadLocalEnvInDev();
  const env = parseEnv(process.env);
  const { db, pool } = createDb(env.DATABASE_URL);

  const pollMs = parseIntEnv(process.env.NOTIFICATION_WORKER_POLL_MS, 1500, 250, 60_000);
  const batchSize = parseIntEnv(process.env.NOTIFICATION_WORKER_BATCH_SIZE, 25, 1, 100);
  const concurrency = parseIntEnv(process.env.NOTIFICATION_WORKER_CONCURRENCY, 5, 1, 20);
  const leaseSeconds = parseIntEnv(process.env.NOTIFICATION_WORKER_LEASE_SECONDS, 60, 15, 600);

  const telegramAppBaseUrl =
    env.FRONTEND_ORIGINS.find((origin) => origin.startsWith('https://')) ?? env.FRONTEND_ORIGINS[0];
  const logger = {
    info: (obj: unknown, msg?: string) => console.info(JSON.stringify({ level: 'info', msg, obj })),
    warn: (obj: unknown, msg?: string) => console.warn(JSON.stringify({ level: 'warn', msg, obj }))
  };

  const vaultCrypto = VaultCrypto.fromSecrets({
    masterKey: env.INTEGRATIONS_MASTER_KEY,
    fallbackSecret: env.BETTER_AUTH_SECRET,
    isProduction: env.NODE_ENV === 'production'
  });
  const integrationStore = new PostgresIntegrationStore(db, vaultCrypto);
  const integrationResolver = new IntegrationRuntimeResolver({
    store: integrationStore,
    envSource: env as unknown as Record<string, string | number | boolean | undefined>,
    versionTracker: env.REDIS_URL
      ? new RedisVersionTracker(env.REDIS_URL, env.REDIS_KEY_PREFIX)
      : undefined
  });

  const telegramNotifier = new DynamicTelegramNotifier(
    integrationResolver,
    logger,
    telegramAppBaseUrl
  );
  const emailSender = new DynamicEmailSender(integrationResolver, logger);

  let shuttingDown = false;
  let sleepTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveSleep: (() => void) | null = null;
  const shutdown = (signal: string) => {
    shuttingDown = true;
    if (sleepTimer) {
      clearTimeout(sleepTimer);
      sleepTimer = null;
    }
    resolveSleep?.();
    resolveSleep = null;
    logger.info({ signal }, 'Stopping durable notification worker');
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  logger.info(
    { pollMs, batchSize, concurrency, leaseSeconds },
    'Kampot Coffee durable notification worker started'
  );

  try {
    while (!shuttingDown) {
      let claimed = 0;
      try {
        const res = await recordSchedulerRun(db, 'notification_worker', async () => {
          const batch = await processNotificationBatch(
            db,
            {
              telegramNotifier,
              emailSender,
              appBaseUrl: telegramAppBaseUrl,
              logger
            },
            {
              batchSize,
              concurrency,
              leaseSeconds
            }
          );
          return {
            ...batch,
            processedCount: batch.sentCount + batch.skippedStaleCount
          };
        });
        claimed = res.claimedCount;
        if (claimed > 0) {
          logger.info(res, 'Processed notification batch');
        }
      } catch (err) {
        logger.warn(
          { err: err instanceof Error ? err.message : 'Worker batch error' },
          'Notification worker poll error'
        );
      }

      if (shuttingDown) break;
      const sleepMs = claimed >= batchSize ? 100 : pollMs;
      await new Promise<void>((resolve) => {
        resolveSleep = resolve;
        sleepTimer = setTimeout(() => {
          sleepTimer = null;
          resolveSleep = null;
          resolve();
        }, sleepMs);
      });
    }
  } finally {
    emailSender.close();
    await integrationResolver.close();
    await pool.end();
  }
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntry) {
  main().catch((err) => {
    console.error('Notification worker fatal error:', err);
    process.exit(1);
  });
}
