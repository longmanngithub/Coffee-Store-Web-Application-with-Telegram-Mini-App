import { parseEnv } from '../config/env.js';
import { createDb } from '../db/client.js';
import { KAMPOT_MERCHANT_ID } from '../db/merchantsSchema.js';
import {
  countAbandonedUnpaidOrdersDryRun,
  expireAbandonedUnpaidOrders
} from '../modules/inventory/ledger.js';

function parseArgs(argv: string[]) {
  let dryRun = false;
  let limit = 25;
  let branchId: string | undefined;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--limit=')) {
      const val = Number(arg.slice('--limit='.length));
      if (Number.isFinite(val) && val >= 1) {
        limit = Math.min(Math.floor(val), 100);
      }
    } else if (arg.startsWith('--branch-id=')) {
      const val = arg.slice('--branch-id='.length).trim();
      if (val) branchId = val;
    }
  }

  return { dryRun, limit, branchId };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = parseEnv(process.env);
  const { db, pool } = createDb(env.DATABASE_URL);

  try {
    if (args.dryRun) {
      const dry = await countAbandonedUnpaidOrdersDryRun(db, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: args.branchId,
        limit: args.limit
      });
      console.log(
        JSON.stringify({
          ok: true,
          mode: 'dry-run',
          branchId: args.branchId ?? null,
          limit: args.limit,
          eligibleCount: dry.candidateOrderIds.length,
          candidateOrderIds: dry.candidateOrderIds,
          candidateOrderNumbers: dry.candidateOrderNumbers,
          hasMore: dry.hasMore
        })
      );
      return;
    }

    const res = await db.transaction(async (tx) =>
      expireAbandonedUnpaidOrders(tx, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: args.branchId,
        limit: args.limit,
        actorUserId: null
      })
    );
    const remaining = await countAbandonedUnpaidOrdersDryRun(db, {
      merchantId: KAMPOT_MERCHANT_ID,
      branchId: args.branchId,
      limit: 1
    });
    console.log(
      JSON.stringify({
        ok: true,
        mode: 'execute',
        branchId: args.branchId ?? null,
        limit: args.limit,
        expiredCount: res.expiredOrderIds.length,
        expiredOrderIds: res.expiredOrderIds,
        expiredOrderNumbers: res.expiredOrderNumbers,
        hasMore: remaining.candidateOrderIds.length > 0
      })
    );
  } finally {
    await pool.end();
  }
}

void main();
