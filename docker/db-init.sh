#!/bin/sh
set -eu

echo "[db-init] Running Drizzle database migrations..."
pnpm --filter @coffee/api exec tsx src/db/migrate.ts

if [ "${FORCE_SEED:-0}" = "1" ]; then
  echo "[db-init] FORCE_SEED=1 set — running database seed..."
  pnpm --filter @coffee/api exec tsx src/db/seed.ts
  exit 0
fi

ROW_COUNT=$(pnpm --filter @coffee/api exec node --input-type=module -e "
  import pg from 'pg';
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const res = await client.query('SELECT COUNT(*)::int AS count FROM store_settings');
    console.log(res.rows[0]?.count ?? 0);
  } finally {
    await client.end();
  }
")

if [ "${ROW_COUNT}" = "0" ]; then
  echo "[db-init] Empty database detected — seeding initial Kampot Coffee catalog, branches, and accounts..."
  pnpm --filter @coffee/api exec tsx src/db/seed.ts
else
  echo "[db-init] Database already seeded (store_settings rows: ${ROW_COUNT}); skipping seed."
fi
