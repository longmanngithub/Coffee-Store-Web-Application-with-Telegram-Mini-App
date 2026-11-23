import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { RecipeUnit } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { auditLogs } from '../../db/domain1Schema.js';
import { branchIngredientStocks } from '../../db/domain2Schema.js';
import { orderPackagingItems } from '../../db/domain3Schema.js';
import {
  optionGroups,
  optionValues,
  orderItemOptions,
  orderItems,
  orders,
  pickupLocations,
  productRecipeItems
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound } from '../../lib/errors.js';
import { computeRecipeIngredientRequirements } from '../../lib/pricing.js';
import { parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import type { DbOrTx } from './queries.js';

export type OrderStockSyncPhase =
  | 'reserve'
  | 'consume_ingredients'
  | 'consume_all'
  | 'sync_packaging'
  | 'release_all'
  | 'waste_in_prep';

interface SkuAllocation {
  reserved: number;
  consumed: number;
  kind: 'ingredient' | 'packaging';
}

interface StoredStockDeltaMetadata {
  code?: unknown;
  deltaReserved?: unknown;
  deltaConsumed?: unknown;
  phase?: unknown;
}

function addTargetQty(
  map: Map<string, SkuAllocation>,
  code: string,
  field: 'reserved' | 'consumed',
  qty: number,
  kind: 'ingredient' | 'packaging'
): void {
  if (qty <= 0) return;
  const existing = map.get(code) ?? { reserved: 0, consumed: 0, kind };
  existing[field] += qty;
  map.set(code, existing);
}

/**
 * Reconstruct the order's ingredient BOM requirements (including modifier-bound recipes)
 * and packaging checklist items, then apply idempotent deltas to tracked branch stocks.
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
  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
    .limit(1);

  if (!order || !order.pickupLocationId) {
    return;
  }

  // Acquire deterministic lock order on tracked branch stock rows to prevent deadlocks
  const trackedStocks = await tx
    .select()
    .from(branchIngredientStocks)
    .where(
      and(
        eq(branchIngredientStocks.merchantId, params.merchantId),
        eq(branchIngredientStocks.branchId, order.pickupLocationId),
        eq(branchIngredientStocks.isTrackingEnabled, true)
      )
    )
    .orderBy(asc(branchIngredientStocks.ingredientCode))
    .for('update');

  if (trackedStocks.length === 0) {
    return;
  }

  const stockByCode = new Map(trackedStocks.map((s) => [s.ingredientCode, s]));

  // Reconstruct net already-applied reservations & consumptions for this order from audit_logs
  const priorLogs = await tx
    .select({ action: auditLogs.action, metadataJson: auditLogs.metadataJson })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.merchantId, params.merchantId),
        eq(auditLogs.targetType, 'order_stock_ledger'),
        eq(auditLogs.targetId, order.id)
      )
    );

  const currentByCode = new Map<string, { reserved: number; consumed: number }>();
  const wasteLoggedCodes = new Set<string>();
  for (const log of priorLogs) {
    const meta = (log.metadataJson ?? {}) as StoredStockDeltaMetadata;
    const code = typeof meta.code === 'string' ? meta.code : null;
    if (!code) continue;
    if (log.action === 'inventory.stock.waste') {
      wasteLoggedCodes.add(code);
    }
    const prev = currentByCode.get(code) ?? { reserved: 0, consumed: 0 };
    if (typeof meta.deltaReserved === 'number' && Number.isFinite(meta.deltaReserved)) {
      prev.reserved += meta.deltaReserved;
    }
    if (typeof meta.deltaConsumed === 'number' && Number.isFinite(meta.deltaConsumed)) {
      prev.consumed += meta.deltaConsumed;
    }
    currentByCode.set(code, prev);
  }

  // Load ordered items, selected modifiers, recipe BOM items, and packaging items sequentially on tx
  const itemRows = await tx
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const itemIds = itemRows.map((i) => i.id);
  const optionRows =
    itemIds.length > 0
      ? await tx
          .select()
          .from(orderItemOptions)
          .where(inArray(orderItemOptions.orderItemId, itemIds))
      : [];

  const productIds = Array.from(
    new Set(itemRows.map((i) => i.productId).filter((v): v is string => Boolean(v)))
  );
  const recipeRows =
    productIds.length > 0
      ? await tx
          .select()
          .from(productRecipeItems)
          .where(
            and(
              eq(productRecipeItems.merchantId, params.merchantId),
              inArray(productRecipeItems.productId, productIds)
            )
          )
      : [];

  const modifierOptionIds = Array.from(
    new Set(recipeRows.map((r) => r.optionValueId).filter((v): v is string => Boolean(v)))
  );
  const optionValueKeyToId = new Map<string, string>();
  if (modifierOptionIds.length > 0) {
    const ovRows = await tx
      .select({
        id: optionValues.id,
        label: optionValues.label,
        groupName: optionGroups.name
      })
      .from(optionValues)
      .innerJoin(optionGroups, eq(optionValues.optionGroupId, optionGroups.id))
      .where(inArray(optionValues.id, modifierOptionIds));
    for (const ov of ovRows) {
      optionValueKeyToId.set(`${ov.groupName}::${ov.label}`, ov.id);
    }
  }

  const optionsByItemId = new Map<string, typeof optionRows>();
  for (const opt of optionRows) {
    const arr = optionsByItemId.get(opt.orderItemId) ?? [];
    arr.push(opt);
    optionsByItemId.set(opt.orderItemId, arr);
  }

  const recipesByProductId = new Map<string, typeof recipeRows>();
  for (const r of recipeRows) {
    const arr = recipesByProductId.get(r.productId) ?? [];
    arr.push(r);
    recipesByProductId.set(r.productId, arr);
  }

  const ingredientReqByCode = new Map<string, number>();
  for (const item of itemRows) {
    if (!item.productId) continue;
    const prodRecipes = recipesByProductId.get(item.productId) ?? [];
    if (prodRecipes.length === 0) continue;

    const itemOpts = optionsByItemId.get(item.id) ?? [];
    const optionQuantities: Record<string, number> = {};
    for (const opt of itemOpts) {
      const ovId = optionValueKeyToId.get(`${opt.groupNameSnapshot}::${opt.optionLabelSnapshot}`);
      if (ovId) {
        optionQuantities[ovId] = (optionQuantities[ovId] ?? 0) + opt.quantity;
      }
    }

    const reqs = computeRecipeIngredientRequirements(
      prodRecipes.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        productId: r.productId,
        optionValueId: r.optionValueId,
        ingredientCode: r.ingredientCode,
        ingredientName: r.ingredientName,
        unit: r.unit as RecipeUnit,
        quantityPerUnit: r.quantityPerUnit,
        sortOrder: r.sortOrder
      })),
      optionQuantities,
      item.quantity
    );
    for (const req of reqs) {
      ingredientReqByCode.set(
        req.ingredientCode,
        (ingredientReqByCode.get(req.ingredientCode) ?? 0) + req.requiredQuantity
      );
    }
  }

  const packagingRows = await tx
    .select()
    .from(orderPackagingItems)
    .where(eq(orderPackagingItems.orderId, order.id));

  const isOrderInPrepOrBeyond =
    order.status === 'preparing' ||
    order.status === 'ready_for_pickup' ||
    order.status === 'completed' ||
    order.preparationStatus === 'preparing' ||
    order.preparationStatus === 'ready_for_pickup' ||
    order.preparationStatus === 'completed';

  const desiredByCode = new Map<string, SkuAllocation>();

  // 1. Target ingredient allocations
  for (const [code, qty] of ingredientReqByCode.entries()) {
    if (!stockByCode.has(code)) continue;
    if (params.phase === 'release_all') {
      continue;
    }
    if (
      params.phase === 'consume_ingredients' ||
      params.phase === 'consume_all' ||
      params.phase === 'waste_in_prep' ||
      (params.phase === 'sync_packaging' && isOrderInPrepOrBeyond)
    ) {
      addTargetQty(desiredByCode, code, 'consumed', qty, 'ingredient');
    } else {
      addTargetQty(desiredByCode, code, 'reserved', qty, 'ingredient');
    }
  }

  // 2. Target packaging allocations
  for (const pkg of packagingRows) {
    if (params.phase === 'release_all') {
      continue;
    }
    const effectiveQty = pkg.packedQty > 0 ? pkg.packedQty : pkg.requiredQty;

    if (pkg.status === 'packed') {
      if (stockByCode.has(pkg.packagingCode)) {
        addTargetQty(desiredByCode, pkg.packagingCode, 'consumed', effectiveQty, 'packaging');
      }
      continue;
    }

    if (pkg.status === 'substituted') {
      const subCode = pkg.substitutePackagingCode;
      if (subCode && stockByCode.has(subCode)) {
        addTargetQty(desiredByCode, subCode, 'consumed', effectiveQty, 'packaging');
      }
      continue;
    }

    if (pkg.status === 'shortage') {
      if (pkg.packedQty > 0 && stockByCode.has(pkg.packagingCode)) {
        addTargetQty(desiredByCode, pkg.packagingCode, 'consumed', pkg.packedQty, 'packaging');
      }
      continue;
    }

    // pkg.status === 'pending'
    if (params.phase === 'waste_in_prep') {
      // Unpacked pending packaging is released if order is canceled mid-prep or marked no-show
      continue;
    }
    if (params.phase === 'consume_all') {
      if (stockByCode.has(pkg.packagingCode)) {
        addTargetQty(desiredByCode, pkg.packagingCode, 'consumed', pkg.requiredQty, 'packaging');
      }
    } else if (stockByCode.has(pkg.packagingCode)) {
      addTargetQty(desiredByCode, pkg.packagingCode, 'reserved', pkg.requiredQty, 'packaging');
    }
  }

  // Apply deltas across union of previously touched codes and newly desired codes in sorted order
  const allCodes = Array.from(new Set([...currentByCode.keys(), ...desiredByCode.keys()])).sort();
  const now = new Date();

  for (const code of allCodes) {
    const stock = stockByCode.get(code);
    if (!stock) continue;

    const prev = currentByCode.get(code) ?? { reserved: 0, consumed: 0 };
    const next = desiredByCode.get(code) ?? { reserved: 0, consumed: 0, kind: 'ingredient' as const };

    const deltaReserved = next.reserved - prev.reserved;
    const deltaConsumed = next.consumed - prev.consumed;

    if (Math.abs(deltaReserved) < 1e-6 && Math.abs(deltaConsumed) < 1e-6) {
      if (params.phase === 'waste_in_prep' && next.consumed > 0 && !wasteLoggedCodes.has(code)) {
        await tx.insert(auditLogs).values({
          merchantId: params.merchantId,
          branchId: order.pickupLocationId,
          actorUserId: params.actorUserId ?? null,
          actorType: params.actorUserId ? 'merchant_staff' : 'system',
          action: 'inventory.stock.waste',
          targetType: 'order_stock_ledger',
          targetId: order.id,
          metadataJson: {
            orderNumber: order.orderNumber,
            code,
            kind: next.kind,
            phase: params.phase,
            deltaReserved: 0,
            deltaConsumed: 0,
            wastedConsumedQty: next.consumed,
            resultingOnHand: stock.onHandQuantity,
            resultingReserved: stock.reservedQuantity
          }
        });
        wasteLoggedCodes.add(code);
      }
      continue;
    }

    const nextOnHand = Math.max(0, stock.onHandQuantity - deltaConsumed);
    const nextReserved = Math.max(0, stock.reservedQuantity + deltaReserved);
    const rawOnHand = stock.onHandQuantity - deltaConsumed;
    const rawReserved = stock.reservedQuantity + deltaReserved;

    // Only enforce exhaustion when net stock claim against branch availability increases
    const netAvailableDelta = deltaReserved + deltaConsumed;
    if (netAvailableDelta > 1e-6 && rawOnHand - rawReserved < -1e-6) {
      throw conflict(
        'INGREDIENT_OUT_OF_STOCK',
        `${stock.ingredientName} (${stock.ingredientCode}) has insufficient available stock at this branch.`
      );
    }

    await tx
      .update(branchIngredientStocks)
      .set({
        onHandQuantity: nextOnHand,
        reservedQuantity: nextReserved,
        updatedAt: now
      })
      .where(eq(branchIngredientStocks.id, stock.id));

    stock.onHandQuantity = nextOnHand;
    stock.reservedQuantity = nextReserved;

    let action: string;
    if (params.phase === 'waste_in_prep' && deltaConsumed > 0) {
      action = 'inventory.stock.waste';
    } else if (deltaConsumed > 0) {
      action = 'inventory.stock.consumed';
    } else if (deltaReserved > 0) {
      action = 'inventory.stock.reserved';
    } else {
      action = 'inventory.stock.released';
    }

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: params.actorUserId ?? null,
      actorType: params.actorUserId ? 'merchant_staff' : 'system',
      action,
      targetType: 'order_stock_ledger',
      targetId: order.id,
      metadataJson: {
        orderNumber: order.orderNumber,
        code,
        kind: next.kind,
        phase: params.phase,
        deltaReserved,
        deltaConsumed,
        resultingOnHand: nextOnHand,
        resultingReserved: nextReserved
      }
    });
  }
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
        .select({ id: pickupLocations.id, name: pickupLocations.name })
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

      const stocks = await db
        .select()
        .from(branchIngredientStocks)
        .where(
          and(
            eq(branchIngredientStocks.merchantId, scoped.merchant.merchantId),
            eq(branchIngredientStocks.branchId, branchId)
          )
        )
        .orderBy(asc(branchIngredientStocks.ingredientName));

      const ledgerEntries = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.merchantId, scoped.merchant.merchantId),
            eq(auditLogs.branchId, branchId),
            eq(auditLogs.targetType, 'order_stock_ledger')
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);

      return {
        branch,
        stocks: stocks.map((s) => ({
          id: s.id,
          merchantId: s.merchantId,
          branchId: s.branchId,
          ingredientCode: s.ingredientCode,
          ingredientName: s.ingredientName,
          unit: s.unit,
          onHandQuantity: s.onHandQuantity,
          reservedQuantity: s.reservedQuantity,
          availableQuantity: Math.max(0, s.onHandQuantity - s.reservedQuantity),
          isTrackingEnabled: s.isTrackingEnabled,
          updatedAt: s.updatedAt.toISOString()
        })),
        ledgerEntries: ledgerEntries.map((entry) => ({
          id: entry.id,
          action: entry.action,
          orderId: entry.targetId,
          metadata: entry.metadataJson,
          createdAt: entry.createdAt.toISOString()
        }))
      };
    }
  );
}
