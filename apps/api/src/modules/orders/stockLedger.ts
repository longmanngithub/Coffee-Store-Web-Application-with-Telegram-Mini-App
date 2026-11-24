import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { pickupLocations } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { notFound } from '../../lib/errors.js';
import { parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import {
  loadBranchInventoryLedgerDto,
  syncOrderInventoryLifecycle,
  type OrderStockSyncPhase
} from '../inventory/ledger.js';
import type { DbOrTx } from './queries.js';

export type { OrderStockSyncPhase };

/**
 * Authoritative order stock lifecycle entry point backed by Domain 4 lot & movement ledger.
 */
export async function syncOrderBranchStockLifecycle(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    phase: OrderStockSyncPhase;
    actorUserId?: string | null;
  }
): Promise<void> {
  await syncOrderInventoryLifecycle(tx, params);
}

export function registerBranchInventoryLedgerRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get<{ Params: { branchId: string } }>(
    '/api/staff/inventory/branches/:branchId/ledger',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;

      if (!canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const [branch] = await db
        .select({ id: pickupLocations.id })
        .from(pickupLocations)
        .where(
          and(
            eq(pickupLocations.id, branchId),
            eq(pickupLocations.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
      }

      return loadBranchInventoryLedgerDto(db, {
        merchantId: scoped.merchant.merchantId,
        branchId
      });
    }
  );
}
