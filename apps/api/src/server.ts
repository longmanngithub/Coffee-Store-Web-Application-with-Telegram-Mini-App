import fs from 'node:fs';
import path from 'node:path';
import { parseEnv as parseDotEnv } from 'node:util';
import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDb } from './db/client.js';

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

async function main() {
  reloadLocalEnvInDev();
  const env = parseEnv(process.env);
  const { db, pool } = createDb(env.DATABASE_URL);
  const app = await buildApp({ env, db });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down Kampot Coffee API server');
    const forceTimer = setTimeout(() => {
      app.log.error('Forced API server exit after shutdown timeout');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();
    try {
      await app.close();
      await pool.end();
      clearTimeout(forceTimer);
      process.exit(0);
    } catch (err) {
      app.log.error(err, 'Error during API server shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error('Failed to start Kampot Coffee API server:', err);
  process.exit(1);
});
