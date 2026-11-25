import { parseEnv } from '../config/env.js';
import { createDb } from './client.js';
import { reconcileDomain1State, runDomain1Backfill } from './backfillPlatformTenancy.js';

const env = parseEnv(process.env);
const { db, pool } = createDb(env.DATABASE_URL);

async function main() {
  await runDomain1Backfill(db);
  const report = await reconcileDomain1State(db);
  console.log('Domain 1 backfill & reconciliation complete:', JSON.stringify(report, null, 2));
}

main()
  .catch((err) => {
    console.error('Domain 1 backfill failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
