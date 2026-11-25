import { and, asc, desc, eq, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import {
  calculateProductServingAvailability,
  type BranchInventoryLedgerResponseDto,
  type InventoryCostStatus,
  type InventoryItemDto,
  type InventoryItemType,
  type InventoryLocationDto,
  type InventoryLotDto,
  type InventoryLotStatus,
  type InventoryMovementDto,
  type InventoryMovementType,
  type InventoryPolicyDto,
  type InventoryReconciliationReportDto,
  type InventoryValuationMethod,
  type RecipeUnit
} from '@coffee/shared';
import { auditLogs } from '../../db/platformTenancySchema.js';
import { branchIngredientStocks } from '../../db/catalogRecipesSchema.js';
import {
  kdsOrderItemTickets,
  orderPackagingItems
} from '../../db/operationsPosSchema.js';
import {
  inventoryCostLayerConsumptions,
  inventoryCostLayers,
  inventoryItems,
  inventoryLocations,
  inventoryLots,
  inventoryMovements,
  inventoryWasteRecords,
  merchantInventoryPolicies,
  orderInventoryAllocations,
  orderInventoryRequirements
} from '../../db/inventoryProcurementSchema.js';
import { toCacheableImageUrl } from '../../lib/storage.js';
import {
  categories,
  optionGroups,
  optionValues,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations,
  productRecipeItems,
  products
} from '../../db/schema.js';
import { conflict, notFound } from '../../lib/errors.js';
import { computeRecipeIngredientRequirements } from '../../lib/pricing.js';
import { releaseOrderLoyaltyAndPass } from '../loyalty/service.js';
import type { DbOrTx } from '../orders/queries.js';

export type OrderStockSyncPhase =
  | 'reserve'
  | 'consume_ingredients'
  | 'consume_all'
  | 'sync_packaging'
  | 'release_all'
  | 'waste_in_prep';

const PACKAGING_CODES = new Set([
  'hot_cup_sleeve',
  'cold_cup_lid',
  'cup_carrier',
  'pastry_bistro_bag',
  'kraft_tote_2'
]);

export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 10000) / 10000;
  return Math.abs(rounded) < 1e-6 ? 0 : rounded;
}

export function computeCostCents(quantity: number, unitCostMicroCents: number): number {
  if (quantity <= 0 || unitCostMicroCents <= 0) return 0;
  return Math.round((quantity * unitCostMicroCents) / 10000);
}

export function inferItemTypeFromCode(code: string): InventoryItemType {
  return PACKAGING_CODES.has(code) ? 'packaging' : 'ingredient';
}

export function computeEffectiveLotStatus(
  lot: { status: InventoryLotStatus; expiresAt: Date | null; quantityOnHand: number },
  now: Date = new Date()
): InventoryLotStatus {
  if (lot.status === 'quarantined') return 'quarantined';
  if (lot.status === 'expired') return 'expired';
  if (lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (lot.status === 'depleted' || lot.quantityOnHand <= 1e-6) return 'depleted';
  return 'available';
}

export function isLotEligibleForAllocation(
  lot: { status: InventoryLotStatus; expiresAt: Date | null; quantityOnHand: number; quantityReserved: number },
  now: Date = new Date()
): boolean {
  if (lot.status !== 'available') return false;
  if (lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()) return false;
  return lot.quantityOnHand - lot.quantityReserved > 1e-6;
}

/**
 * Revalidates whether an already-reserved lot is still physically eligible for consumption or dispatch.
 */
export function isLotEligibleForUse(
  lot: { status: InventoryLotStatus; expiresAt: Date | null; quantityOnHand: number },
  now: Date = new Date()
): boolean {
  if (lot.status !== 'available') return false;
  if (lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()) return false;
  return lot.quantityOnHand > 1e-6;
}

/**
 * Merge incoming receipt attributes into an existing lot without clearing an existing quarantine
 * or erasing/extending an earlier expiration date.
 */
export function mergeExistingLotOnReceipt(
  existingLot: { status: InventoryLotStatus; expiresAt: Date | null },
  incoming: { status?: 'available' | 'quarantined'; expiresAt: Date | null; now?: Date }
): { status: InventoryLotStatus; expiresAt: Date | null } {
  const now = incoming.now ?? new Date();
  let expiresAt: Date | null;
  if (existingLot.expiresAt && incoming.expiresAt) {
    expiresAt =
      existingLot.expiresAt.getTime() <= incoming.expiresAt.getTime()
        ? existingLot.expiresAt
        : incoming.expiresAt;
  } else {
    expiresAt = existingLot.expiresAt ?? incoming.expiresAt;
  }

  let status: InventoryLotStatus;
  if (existingLot.status === 'quarantined' || incoming.status === 'quarantined') {
    status = 'quarantined';
  } else if (
    existingLot.status === 'expired' ||
    (expiresAt !== null && expiresAt.getTime() <= now.getTime())
  ) {
    status = 'expired';
  } else {
    status = 'available';
  }

  return { status, expiresAt };
}

export async function createInventoryCostLayer(
  tx: DbOrTx,
  params: {
    merchantId: string;
    locationId: string;
    branchId: string | null;
    itemId: string;
    itemCode: string;
    lotId?: string | null;
    sourceMovementId?: string | null;
    sourceType: string;
    receivedAt: Date;
    quantity: number;
    unitCostMicroCents: number;
    costStatus?: InventoryCostStatus;
    ambiguousOpeningBalance?: boolean;
  }
): Promise<void> {
  const qty = roundQty(params.quantity);
  if (qty <= 1e-6) return;
  const costStatus: InventoryCostStatus =
    params.costStatus ??
    (params.ambiguousOpeningBalance || params.unitCostMicroCents <= 0
      ? 'unresolved_opening_cost'
      : 'resolved');

  await tx
    .insert(inventoryCostLayers)
    .values({
      merchantId: params.merchantId,
      locationId: params.locationId,
      branchId: params.branchId,
      itemId: params.itemId,
      itemCode: params.itemCode,
      lotId: params.lotId ?? null,
      sourceMovementId: params.sourceMovementId ?? null,
      sourceType: params.sourceType,
      receivedAt: params.receivedAt,
      initialQuantity: qty,
      remainingQuantity: qty,
      unitCostMicroCents: params.unitCostMicroCents,
      costStatus,
      ambiguousOpeningBalance: Boolean(params.ambiguousOpeningBalance)
    })
    .onConflictDoNothing();
}

/**
 * Transactional, idempotent FIFO accounting layer consumption ordered strictly by receipt arrival
 * (`receivedAt`, `createdAt`, `id`), completely independent of physical lot expiry or quarantine status.
 * On shortages where outbound quantity exceeds open layers, prices the residual shortage using
 * `fallbackUnitCostMicroCents` cleanly without negative layer balances.
 */
export async function consumeFifoCostLayers(
  tx: DbOrTx,
  params: {
    merchantId: string;
    locationId: string;
    itemCode: string;
    quantity: number;
    fallbackUnitCostMicroCents?: number;
    idempotencyKey: string;
    movementId?: string | null;
    now?: Date;
  }
): Promise<{
  unitCostMicroCents: number;
  totalCostCents: number;
  costStatus: InventoryCostStatus;
  shortageQuantity: number;
  consumptionIds: string[];
  replayed: boolean;
}> {
  const targetQty = roundQty(params.quantity);
  if (targetQty <= 1e-6) {
    return {
      unitCostMicroCents: 0,
      totalCostCents: 0,
      costStatus: 'resolved',
      shortageQuantity: 0,
      consumptionIds: [],
      replayed: false
    };
  }

  const existingConsumptions = await tx
    .select()
    .from(inventoryCostLayerConsumptions)
    .where(
      and(
        eq(inventoryCostLayerConsumptions.merchantId, params.merchantId),
        eq(inventoryCostLayerConsumptions.idempotencyKey, params.idempotencyKey)
      )
    );
  const existingExactOrPrefix =
    existingConsumptions.length > 0
      ? existingConsumptions
      : await tx
          .select()
          .from(inventoryCostLayerConsumptions)
          .where(
            and(
              eq(inventoryCostLayerConsumptions.merchantId, params.merchantId),
              sql`${inventoryCostLayerConsumptions.idempotencyKey} LIKE ${params.idempotencyKey + ':%'}`
            )
          );

  if (existingExactOrPrefix.length > 0) {
    let totalQty = 0;
    let totalCostMicro = 0;
    let totalCostCents = 0;
    for (const c of existingExactOrPrefix) {
      totalQty = roundQty(totalQty + c.quantityConsumed);
      totalCostMicro += c.quantityConsumed * c.unitCostMicroCents;
      totalCostCents += c.totalCostCents;
    }
    const shortageQuantity = Math.max(0, roundQty(targetQty - totalQty));
    const fallbackMicro = params.fallbackUnitCostMicroCents ?? 0;
    if (shortageQuantity > 1e-6 && fallbackMicro > 0) {
      totalCostMicro += shortageQuantity * fallbackMicro;
      totalCostCents += computeCostCents(shortageQuantity, fallbackMicro);
      totalQty = roundQty(totalQty + shortageQuantity);
    }
    const unitCostMicroCents = totalQty > 1e-6 ? Math.round(totalCostMicro / totalQty) : fallbackMicro;
    return {
      unitCostMicroCents,
      totalCostCents,
      costStatus: unitCostMicroCents > 0 ? 'resolved' : 'unresolved_opening_cost',
      shortageQuantity,
      consumptionIds: existingExactOrPrefix.map((c) => c.id),
      replayed: true
    };
  }

  const now = params.now ?? new Date();
  const openLayers = await tx
    .select()
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.merchantId, params.merchantId),
        eq(inventoryCostLayers.locationId, params.locationId),
        eq(inventoryCostLayers.itemCode, params.itemCode),
        gt(inventoryCostLayers.remainingQuantity, 1e-6)
      )
    )
    .orderBy(asc(inventoryCostLayers.receivedAt), asc(inventoryCostLayers.createdAt), asc(inventoryCostLayers.id))
    .for('update');

  let remainingToConsume = targetQty;
  let totalCostMicro = 0;
  let allResolved = true;
  const consumptionIds: string[] = [];

  for (const layer of openLayers) {
    if (remainingToConsume <= 1e-6) break;
    const draw = roundQty(Math.min(layer.remainingQuantity, remainingToConsume));
    if (draw <= 1e-6) continue;

    const nextRem = roundQty(Math.max(0, layer.remainingQuantity - draw));
    await tx
      .update(inventoryCostLayers)
      .set({ remainingQuantity: nextRem, updatedAt: now })
      .where(eq(inventoryCostLayers.id, layer.id));

    const sliceCostCents = computeCostCents(draw, layer.unitCostMicroCents);
    const [insertedConsumption] = await tx
      .insert(inventoryCostLayerConsumptions)
      .values({
        merchantId: params.merchantId,
        layerId: layer.id,
        movementId: params.movementId ?? null,
        locationId: params.locationId,
        itemCode: params.itemCode,
        quantityConsumed: draw,
        unitCostMicroCents: layer.unitCostMicroCents,
        totalCostCents: sliceCostCents,
        idempotencyKey: `${params.idempotencyKey}:${layer.id}`
      })
      .onConflictDoNothing({
        target: [inventoryCostLayerConsumptions.merchantId, inventoryCostLayerConsumptions.idempotencyKey]
      })
      .returning({ id: inventoryCostLayerConsumptions.id });

    if (insertedConsumption) {
      consumptionIds.push(insertedConsumption.id);
    }

    totalCostMicro += draw * layer.unitCostMicroCents;
    if (layer.costStatus === 'unresolved_opening_cost' && layer.unitCostMicroCents <= 0) {
      allResolved = false;
    }
    remainingToConsume = roundQty(remainingToConsume - draw);
  }

  const shortageQuantity = Math.max(0, remainingToConsume);
  if (shortageQuantity > 1e-6) {
    const fallbackMicro = params.fallbackUnitCostMicroCents ?? 0;
    totalCostMicro += shortageQuantity * fallbackMicro;
    if (fallbackMicro <= 0) {
      allResolved = false;
    }
  }

  const unitCostMicroCents = targetQty > 1e-6 ? Math.round(totalCostMicro / targetQty) : 0;
  const totalCostCents = Math.round(totalCostMicro / 10000);
  return {
    unitCostMicroCents,
    totalCostCents,
    costStatus: allResolved && unitCostMicroCents > 0 ? 'resolved' : 'unresolved_opening_cost',
    shortageQuantity,
    consumptionIds,
    replayed: false
  };
}

/**
 * Non-mutating FIFO estimate from persisted accounting layers (`remainingQuantity > 0`),
 * completely decoupled from physical lot expiry/quarantine.
 */
export async function estimateFifoCostFromLayers(
  db: DbOrTx,
  params: {
    merchantId: string;
    locationId?: string | null;
    itemCode: string;
    quantity: number;
    fallbackUnitCostMicroCents?: number;
  }
): Promise<{ unitCostMicroCents: number; totalCostCents: number; costStatus: InventoryCostStatus }> {
  const targetQty = roundQty(params.quantity);
  if (targetQty <= 1e-6) {
    return { unitCostMicroCents: 0, totalCostCents: 0, costStatus: 'resolved' };
  }

  const openLayers = await db
    .select()
    .from(inventoryCostLayers)
    .where(
      and(
        eq(inventoryCostLayers.merchantId, params.merchantId),
        ...(params.locationId ? [eq(inventoryCostLayers.locationId, params.locationId)] : []),
        eq(inventoryCostLayers.itemCode, params.itemCode),
        gt(inventoryCostLayers.remainingQuantity, 1e-6)
      )
    )
    .orderBy(asc(inventoryCostLayers.receivedAt), asc(inventoryCostLayers.createdAt), asc(inventoryCostLayers.id));

  if (openLayers.length === 0) {
    const fallbackMicro = params.fallbackUnitCostMicroCents ?? 0;
    return {
      unitCostMicroCents: fallbackMicro,
      totalCostCents: computeCostCents(targetQty, fallbackMicro),
      costStatus: fallbackMicro > 0 ? 'resolved' : 'unresolved_opening_cost'
    };
  }

  let remaining = targetQty;
  let totalCostMicro = 0;
  let allResolved = true;
  for (const layer of openLayers) {
    if (remaining <= 1e-6) break;
    const draw = roundQty(Math.min(layer.remainingQuantity, remaining));
    totalCostMicro += draw * layer.unitCostMicroCents;
    if (layer.costStatus === 'unresolved_opening_cost' && layer.unitCostMicroCents <= 0) {
      allResolved = false;
    }
    remaining = roundQty(remaining - draw);
  }
  if (remaining > 1e-6) {
    const tailMicro = params.fallbackUnitCostMicroCents ?? openLayers[openLayers.length - 1]!.unitCostMicroCents;
    totalCostMicro += remaining * tailMicro;
    if (tailMicro <= 0) allResolved = false;
  }
  const unitCostMicroCents = Math.round(totalCostMicro / targetQty);
  return {
    unitCostMicroCents,
    totalCostCents: Math.round(totalCostMicro / 10000),
    costStatus: allResolved && unitCostMicroCents > 0 ? 'resolved' : 'unresolved_opening_cost'
  };
}

export function computeEndingFifoLayerValuationCentsFromRows(
  layers: Array<{ remainingQuantity: number; unitCostMicroCents: number }>
): number {
  let totalMicro = 0;
  for (const l of layers) {
    if (l.remainingQuantity > 1e-6 && l.unitCostMicroCents > 0) {
      totalMicro += l.remainingQuantity * l.unitCostMicroCents;
    }
  }
  return Math.round(totalMicro / 10000);
}

/**
 * FEFO physical lot ordering:
 * 1) Lots with an expiry date first, earliest expiry first.
 * 2) Non-expiring lots deterministically after expiring lots, earliest received/created first.
 */
export function sortLotsFefo<
  T extends { id: string; expiresAt: Date | null; receivedAt: Date; createdAt: Date }
>(lots: T[]): T[] {
  return [...lots].sort((a, b) => {
    const aHasExp = a.expiresAt !== null ? 0 : 1;
    const bHasExp = b.expiresAt !== null ? 0 : 1;
    if (aHasExp !== bHasExp) return aHasExp - bHasExp;
    if (a.expiresAt && b.expiresAt) {
      const expDiff = a.expiresAt.getTime() - b.expiresAt.getTime();
      if (expDiff !== 0) return expDiff;
    }
    const recDiff = a.receivedAt.getTime() - b.receivedAt.getTime();
    if (recDiff !== 0) return recDiff;
    const creDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (creDiff !== 0) return creDiff;
    return a.id.localeCompare(b.id);
  });
}

export async function getOrCreateInventoryPolicy(
  tx: DbOrTx,
  merchantId: string
): Promise<InventoryPolicyDto> {
  await tx
    .insert(merchantInventoryPolicies)
    .values({
      merchantId,
      valuationMethod: 'fifo',
      valuationPolicyStatus: 'configured_staging_pending_finance_signoff',
      unpaidOrderExpiryMinutes: 30,
      defaultTelemetryStaleSeconds: 300,
      failClosedOnStaleTelemetry: true
    })
    .onConflictDoNothing({ target: merchantInventoryPolicies.merchantId });

  const [row] = await tx
    .select()
    .from(merchantInventoryPolicies)
    .where(eq(merchantInventoryPolicies.merchantId, merchantId))
    .limit(1);

  return {
    merchantId: row!.merchantId,
    valuationMethod: row!.valuationMethod,
    valuationPolicyStatus: row!.valuationPolicyStatus,
    unpaidOrderExpiryMinutes: row!.unpaidOrderExpiryMinutes,
    defaultTelemetryStaleSeconds: row!.defaultTelemetryStaleSeconds,
    failClosedOnStaleTelemetry: row!.failClosedOnStaleTelemetry,
    updatedByUserId: row!.updatedByUserId,
    updatedAt: row!.updatedAt.toISOString()
  };
}

export async function ensureCentralWarehouseLocation(
  tx: DbOrTx,
  merchantId: string
): Promise<typeof inventoryLocations.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.merchantId, merchantId),
        eq(inventoryLocations.locationType, 'central_warehouse')
      )
    )
    .limit(1);

  if (existing) return existing;

  await tx
    .insert(inventoryLocations)
    .values({
      merchantId,
      branchId: null,
      locationCode: `WH-${merchantId.slice(0, 8)}`,
      name: 'Kampot Coffee Central Warehouse',
      locationType: 'central_warehouse'
    })
    .onConflictDoNothing({ target: [inventoryLocations.merchantId, inventoryLocations.locationCode] });

  const [created] = await tx
    .select()
    .from(inventoryLocations)
    .where(
      and(
        eq(inventoryLocations.merchantId, merchantId),
        eq(inventoryLocations.locationType, 'central_warehouse')
      )
    )
    .limit(1);

  return created!;
}

export async function ensureBranchStockroomLocation(
  tx: DbOrTx,
  merchantId: string,
  branchId: string
): Promise<typeof inventoryLocations.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(inventoryLocations)
    .where(eq(inventoryLocations.branchId, branchId))
    .limit(1);

  if (existing) return existing;

  const [branch] = await tx
    .select({ id: pickupLocations.id, slug: pickupLocations.slug, name: pickupLocations.name })
    .from(pickupLocations)
    .where(and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, merchantId)))
    .limit(1);

  if (!branch) {
    throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
  }

  await tx
    .insert(inventoryLocations)
    .values({
      merchantId,
      branchId: branch.id,
      locationCode: `BRANCH-${branch.slug}-${branch.id.slice(0, 6)}`,
      name: `${branch.name} Stockroom`,
      locationType: 'branch_stockroom'
    })
    .onConflictDoNothing({ target: inventoryLocations.branchId });

  const [created] = await tx
    .select()
    .from(inventoryLocations)
    .where(eq(inventoryLocations.branchId, branchId))
    .limit(1);

  return created!;
}

export async function ensureInventoryItem(
  tx: DbOrTx,
  merchantId: string,
  spec: {
    itemCode: string;
    itemName?: string;
    itemType?: InventoryItemType;
    unit?: RecipeUnit;
    unitCostMicroCents?: number;
  }
): Promise<typeof inventoryItems.$inferSelect> {
  const [existing] = await tx
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, spec.itemCode)))
    .limit(1);

  if (existing) return existing;

  const hasKnownCost = spec.unitCostMicroCents !== undefined && spec.unitCostMicroCents > 0;
  await tx
    .insert(inventoryItems)
    .values({
      merchantId,
      itemCode: spec.itemCode,
      name: spec.itemName ?? spec.itemCode,
      itemType: spec.itemType ?? inferItemTypeFromCode(spec.itemCode),
      baseUnit: spec.unit ?? 'g',
      defaultUnitCostMicroCents: spec.unitCostMicroCents ?? 0,
      weightedAvgCostMicroCents: spec.unitCostMicroCents ?? 0,
      costStatus: hasKnownCost ? 'resolved' : 'unresolved_opening_cost'
    })
    .onConflictDoNothing({ target: [inventoryItems.merchantId, inventoryItems.itemCode] });

  const [created] = await tx
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, spec.itemCode)))
    .limit(1);

  return created!;
}

export async function recomputeItemWeightedAverageCost(
  tx: DbOrTx,
  merchantId: string,
  itemId: string
): Promise<number> {
  const lots = await tx
    .select({
      quantityOnHand: inventoryLots.quantityOnHand,
      unitCostMicroCents: inventoryLots.unitCostMicroCents,
      costStatus: inventoryLots.costStatus,
      status: inventoryLots.status,
      expiresAt: inventoryLots.expiresAt
    })
    .from(inventoryLots)
    .where(and(eq(inventoryLots.merchantId, merchantId), eq(inventoryLots.itemId, itemId)));

  const now = new Date();
  let totalQty = 0;
  let totalWeighted = 0;
  let hasResolved = false;

  for (const lot of lots) {
    if (lot.status === 'quarantined' || lot.status === 'expired') continue;
    if (lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()) continue;
    if (lot.quantityOnHand <= 1e-6) continue;
    if (lot.costStatus === 'resolved' || lot.unitCostMicroCents > 0) {
      hasResolved = true;
    }
    totalQty += lot.quantityOnHand;
    totalWeighted += lot.quantityOnHand * lot.unitCostMicroCents;
  }

  if (totalQty <= 1e-6) {
    return 0;
  }

  const avgMicro = Math.round(totalWeighted / totalQty);
  await tx
    .update(inventoryItems)
    .set({
      weightedAvgCostMicroCents: avgMicro,
      ...(hasResolved ? { costStatus: 'resolved' } : {}),
      updatedAt: now
    })
    .where(eq(inventoryItems.id, itemId));

  return avgMicro;
}

/**
 * Recompute branch_ingredient_stocks projection from eligible non-expired, non-quarantined lots.
 */
export async function syncBranchIngredientStockProjection(
  tx: DbOrTx,
  params: {
    merchantId: string;
    branchId: string;
    itemCode: string;
    itemName?: string;
    unit?: string;
    forceTrackingEnabled?: boolean;
    now?: Date;
  }
): Promise<{ onHandQuantity: number; reservedQuantity: number }> {
  const now = params.now ?? new Date();
  const [loc] = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(eq(inventoryLocations.branchId, params.branchId))
    .limit(1);

  const lotRows = loc
    ? await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.merchantId, params.merchantId),
            eq(inventoryLots.locationId, loc.id),
            eq(inventoryLots.itemCode, params.itemCode)
          )
        )
    : [];

  let eligibleOnHand = 0;
  let totalReserved = 0;
  for (const lot of lotRows) {
    const isExpired = lot.expiresAt !== null && lot.expiresAt.getTime() <= now.getTime();
    if (lot.status === 'available' && !isExpired) {
      const lotOnHand = Math.max(0, lot.quantityOnHand);
      const lotReserved = Math.min(lotOnHand, Math.max(0, lot.quantityReserved));
      eligibleOnHand += lotOnHand;
      totalReserved += lotReserved;
    }
  }

  const nextOnHand = roundQty(eligibleOnHand);
  const nextReserved = roundQty(totalReserved);

  const [existingProj] = await tx
    .select()
    .from(branchIngredientStocks)
    .where(
      and(
        eq(branchIngredientStocks.branchId, params.branchId),
        eq(branchIngredientStocks.ingredientCode, params.itemCode)
      )
    )
    .limit(1);

  if (existingProj) {
    await tx
      .update(branchIngredientStocks)
      .set({
        onHandQuantity: nextOnHand,
        reservedQuantity: nextReserved,
        ...(params.itemName ? { ingredientName: params.itemName } : {}),
        ...(params.unit ? { unit: params.unit } : {}),
        ...(params.forceTrackingEnabled !== undefined
          ? { isTrackingEnabled: params.forceTrackingEnabled }
          : {}),
        updatedAt: now
      })
      .where(eq(branchIngredientStocks.id, existingProj.id));
  } else {
    const [item] = await tx
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.merchantId, params.merchantId),
          eq(inventoryItems.itemCode, params.itemCode)
        )
      )
      .limit(1);

    await tx
      .insert(branchIngredientStocks)
      .values({
        merchantId: params.merchantId,
        branchId: params.branchId,
        ingredientCode: params.itemCode,
        ingredientName: params.itemName ?? item?.name ?? params.itemCode,
        unit: params.unit ?? item?.baseUnit ?? 'g',
        onHandQuantity: nextOnHand,
        reservedQuantity: nextReserved,
        isTrackingEnabled: params.forceTrackingEnabled ?? true,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [branchIngredientStocks.branchId, branchIngredientStocks.ingredientCode],
        set: {
          onHandQuantity: nextOnHand,
          reservedQuantity: nextReserved,
          updatedAt: now
        }
      });
  }

  return { onHandQuantity: nextOnHand, reservedQuantity: nextReserved };
}

export async function recordLotMovement(
  tx: DbOrTx,
  params: {
    merchantId: string;
    locationId: string;
    branchId: string | null;
    itemId: string;
    itemCode: string;
    lotId: string | null;
    orderId?: string | null;
    movementType: InventoryMovementType;
    quantityDelta: number;
    reservedDelta: number;
    resultingOnHand: number;
    resultingReserved: number;
    unitCostMicroCents: number;
    totalCostCentsOverride?: number;
    valuationMethod: InventoryValuationMethod;
    referenceType: string;
    referenceId: string;
    idempotencyKey: string;
    reason?: string | null;
    metadata?: Record<string, unknown>;
    actorUserId?: string | null;
    receivedAtOverride?: Date;
    costLayerAlreadyPosted?: boolean;
    costLayerConsumptionIds?: string[];
    ambiguousOpeningBalance?: boolean;
  }
): Promise<boolean> {
  const qtyForCost = Math.abs(params.quantityDelta) > 1e-6 ? Math.abs(params.quantityDelta) : 0;
  const totalCostCents =
    params.totalCostCentsOverride !== undefined
      ? params.totalCostCentsOverride
      : computeCostCents(qtyForCost, params.unitCostMicroCents);
  const inserted = await tx
    .insert(inventoryMovements)
    .values({
      merchantId: params.merchantId,
      locationId: params.locationId,
      branchId: params.branchId,
      itemId: params.itemId,
      itemCode: params.itemCode,
      lotId: params.lotId,
      orderId: params.orderId ?? null,
      movementType: params.movementType,
      quantityDelta: roundQty(params.quantityDelta),
      reservedDelta: roundQty(params.reservedDelta),
      resultingOnHand: roundQty(params.resultingOnHand),
      resultingReserved: roundQty(params.resultingReserved),
      unitCostMicroCents: params.unitCostMicroCents,
      totalCostCents,
      valuationMethod: params.valuationMethod,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      idempotencyKey: params.idempotencyKey,
      reason: params.reason ?? null,
      metadataJson: params.metadata ?? {},
      actorUserId: params.actorUserId ?? null
    })
    .onConflictDoNothing({ target: [inventoryMovements.merchantId, inventoryMovements.idempotencyKey] })
    .returning({ id: inventoryMovements.id, createdAt: inventoryMovements.createdAt });

  if (inserted.length === 0) {
    return false;
  }

  const moveRow = inserted[0]!;
  if (params.quantityDelta > 1e-6 && !params.costLayerAlreadyPosted) {
    let receivedAt = params.receivedAtOverride;
    if (!receivedAt && params.lotId) {
      const [lotRow] = await tx
        .select({ receivedAt: inventoryLots.receivedAt })
        .from(inventoryLots)
        .where(eq(inventoryLots.id, params.lotId))
        .limit(1);
      receivedAt = lotRow?.receivedAt;
    }
    await createInventoryCostLayer(tx, {
      merchantId: params.merchantId,
      locationId: params.locationId,
      branchId: params.branchId,
      itemId: params.itemId,
      itemCode: params.itemCode,
      lotId: params.lotId,
      sourceMovementId: moveRow.id,
      sourceType: params.movementType,
      receivedAt: receivedAt ?? moveRow.createdAt,
      quantity: roundQty(params.quantityDelta),
      unitCostMicroCents: params.unitCostMicroCents,
      ambiguousOpeningBalance:
        params.ambiguousOpeningBalance ?? params.movementType === 'opening_balance_reconciliation'
    });
  } else if (params.quantityDelta < -1e-6) {
    if (params.costLayerConsumptionIds && params.costLayerConsumptionIds.length > 0) {
      await tx
        .update(inventoryCostLayerConsumptions)
        .set({ movementId: moveRow.id })
        .where(inArray(inventoryCostLayerConsumptions.id, params.costLayerConsumptionIds));
    } else if (!params.costLayerAlreadyPosted) {
      await consumeFifoCostLayers(tx, {
        merchantId: params.merchantId,
        locationId: params.locationId,
        itemCode: params.itemCode,
        quantity: Math.abs(params.quantityDelta),
        fallbackUnitCostMicroCents: params.unitCostMicroCents,
        idempotencyKey: `fifo-move:${params.idempotencyKey}`,
        movementId: moveRow.id,
        now: moveRow.createdAt
      });
    }
  }

  return true;
}

/**
 * Snapshot BOM ingredient requirements (matched by stable productId & optionValueId)
 * and derived packaging requirements when an order is created.
 * Never overwrites existing requirements so later recipe edits cannot alter open orders.
 */
export async function snapshotOrderInventoryRequirements(
  tx: DbOrTx,
  params: { merchantId: string; orderId: string }
): Promise<void> {
  const existingReqs = await tx
    .select({ id: orderInventoryRequirements.id })
    .from(orderInventoryRequirements)
    .where(eq(orderInventoryRequirements.orderId, params.orderId))
    .limit(1);

  if (existingReqs.length > 0) {
    return;
  }

  const itemRows = await tx
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, params.orderId));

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

  // Fallback label lookup ONLY for legacy pre-Domain-4 rows missing optionValueId
  const needsLabelFallback = optionRows.some((o) => !o.optionValueId);
  const optionValueKeyToId = new Map<string, string>();
  if (needsLabelFallback) {
    const modifierOptionIds = Array.from(
      new Set(recipeRows.map((r) => r.optionValueId).filter((v): v is string => Boolean(v)))
    );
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

  const ingredientAgg = new Map<
    string,
    {
      itemCode: string;
      itemName: string;
      unit: RecipeUnit;
      requiredQuantity: number;
      orderItemId: string;
      productId: string;
    }
  >();

  for (const item of itemRows) {
    if (!item.productId) continue;
    const prodRecipes = recipesByProductId.get(item.productId) ?? [];
    if (prodRecipes.length === 0) continue;

    const itemOpts = optionsByItemId.get(item.id) ?? [];
    const optionQuantities: Record<string, number> = {};
    for (const opt of itemOpts) {
      const cleanLabel = opt.optionLabelSnapshot.replace(/^\d+×\s+/, '').trim();
      const ovId =
        opt.optionValueId ??
        optionValueKeyToId.get(`${opt.groupNameSnapshot}::${cleanLabel}`) ??
        optionValueKeyToId.get(`${opt.groupNameSnapshot}::${opt.optionLabelSnapshot}`);
      if (ovId) {
        optionQuantities[ovId] = (optionQuantities[ovId] ?? 0) + opt.quantity;
      }
    }

    const reqs = computeRecipeIngredientRequirements(
      prodRecipes.map((r) => ({
        id: r.id,
        productId: r.productId,
        optionValueId: r.optionValueId,
        ingredientCode: r.ingredientCode,
        ingredientName: r.ingredientName,
        unit: r.unit as RecipeUnit,
        quantityPerUnit: r.quantityPerUnit,
        ruleType: r.ruleType,
        ingredientSlot: r.ingredientSlot,
        scaleFactor: r.scaleFactor,
        sortOrder: r.sortOrder
      })),
      optionQuantities,
      item.quantity
    );

    for (const req of reqs) {
      const existing = ingredientAgg.get(req.ingredientCode);
      if (existing) {
        existing.requiredQuantity = roundQty(existing.requiredQuantity + req.requiredQuantity);
      } else {
        ingredientAgg.set(req.ingredientCode, {
          itemCode: req.ingredientCode,
          itemName: req.ingredientName,
          unit: req.unit,
          requiredQuantity: roundQty(req.requiredQuantity),
          orderItemId: item.id,
          productId: item.productId
        });
      }
    }
  }

  const packagingRows = await tx
    .select()
    .from(orderPackagingItems)
    .where(eq(orderPackagingItems.orderId, params.orderId));

  for (const ing of ingredientAgg.values()) {
    const item = await ensureInventoryItem(tx, params.merchantId, {
      itemCode: ing.itemCode,
      itemName: ing.itemName,
      itemType: 'ingredient',
      unit: ing.unit
    });
    await tx
      .insert(orderInventoryRequirements)
      .values({
        merchantId: params.merchantId,
        orderId: params.orderId,
        orderItemId: ing.orderItemId,
        productId: ing.productId,
        itemId: item.id,
        itemCode: ing.itemCode,
        itemNameSnapshot: ing.itemName,
        sourceKind: 'ingredient',
        unit: ing.unit,
        requiredQuantity: ing.requiredQuantity
      })
      .onConflictDoNothing({
        target: [
          orderInventoryRequirements.orderId,
          orderInventoryRequirements.sourceKind,
          orderInventoryRequirements.itemCode
        ]
      });
  }

  for (const pkg of packagingRows) {
    const item = await ensureInventoryItem(tx, params.merchantId, {
      itemCode: pkg.packagingCode,
      itemName: pkg.packagingName,
      itemType: 'packaging',
      unit: 'pc'
    });
    await tx
      .insert(orderInventoryRequirements)
      .values({
        merchantId: params.merchantId,
        orderId: params.orderId,
        itemId: item.id,
        itemCode: pkg.packagingCode,
        itemNameSnapshot: pkg.packagingName,
        sourceKind: 'packaging',
        unit: 'pc',
        requiredQuantity: pkg.requiredQty
      })
      .onConflictDoNothing({
        target: [
          orderInventoryRequirements.orderId,
          orderInventoryRequirements.sourceKind,
          orderInventoryRequirements.itemCode
        ]
      });
  }
}

/**
 * Authoritative Domain 4 order stock lifecycle engine:
 * - Reads immutable order_inventory_requirements (never re-reads live recipes once snapshotted)
 * - Allocates across branch lots using FEFO (earliest eligible expiry first, deterministic FIFO for non-expiring)
 * - Excludes expired and quarantined lots
 * - Releases on cancel-unpaid, abandoned expiry, or pre-prep cancel
 * - Records consumed preparation waste without double-deducting stock
 * - Synchronizes branch_ingredient_stocks projection inside the same transaction
 */
export async function syncOrderInventoryLifecycle(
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

  const branchId = order.pickupLocationId;
  const now = new Date();

  // Ensure requirements snapshot exists (no-op if already snapshotted at order creation)
  await snapshotOrderInventoryRequirements(tx, {
    merchantId: params.merchantId,
    orderId: order.id
  });

  // Deterministic lock order: branch_ingredient_stocks first, then inventory_lots
  const stockRows = await tx
    .select()
    .from(branchIngredientStocks)
    .where(
      and(
        eq(branchIngredientStocks.merchantId, params.merchantId),
        eq(branchIngredientStocks.branchId, branchId)
      )
    )
    .orderBy(asc(branchIngredientStocks.ingredientCode))
    .for('update');

  const stockByCode = new Map(stockRows.map((s) => [s.ingredientCode, s]));

  const [branchLoc] = await tx
    .select()
    .from(inventoryLocations)
    .where(eq(inventoryLocations.branchId, branchId))
    .limit(1);

  const locationId =
    branchLoc?.id ??
    (stockRows.some((s) => s.isTrackingEnabled)
      ? (await ensureBranchStockroomLocation(tx, params.merchantId, branchId)).id
      : null);

  const branchLots = locationId
    ? await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.merchantId, params.merchantId),
            eq(inventoryLots.locationId, locationId)
          )
        )
        .orderBy(asc(inventoryLots.itemCode), asc(inventoryLots.id))
        .for('update')
    : [];

  const lotsByCode = new Map<string, Array<typeof inventoryLots.$inferSelect>>();
  for (const lot of branchLots) {
    const arr = lotsByCode.get(lot.itemCode) ?? [];
    arr.push(lot);
    lotsByCode.set(lot.itemCode, arr);
  }

  // Reconcile any legacy branch_ingredient_stocks row with tracking enabled that lacks lots
  for (const s of stockRows) {
    if (s.isTrackingEnabled && (s.onHandQuantity > 0 || s.reservedQuantity > 0)) {
      const existingLots = lotsByCode.get(s.ingredientCode) ?? [];
      if (existingLots.length === 0 && locationId) {
        const item = await ensureInventoryItem(tx, params.merchantId, {
          itemCode: s.ingredientCode,
          itemName: s.ingredientName,
          itemType: inferItemTypeFromCode(s.ingredientCode),
          unit: s.unit as RecipeUnit
        });
        const [createdLot] = await tx
          .insert(inventoryLots)
          .values({
            merchantId: params.merchantId,
            locationId,
            branchId,
            itemId: item.id,
            itemCode: s.ingredientCode,
            lotNumber: 'MANUAL-PILOT',
            sourceType: 'prototype_reconciliation',
            sourceReferenceId: s.id,
            status: 'available',
            initialQuantity: s.onHandQuantity,
            quantityOnHand: s.onHandQuantity,
            quantityReserved: s.reservedQuantity,
            unitCostMicroCents: item.defaultUnitCostMicroCents,
            costStatus: item.costStatus
          })
          .onConflictDoNothing({
            target: [inventoryLots.locationId, inventoryLots.itemId, inventoryLots.lotNumber]
          })
          .returning();
        if (createdLot) {
          lotsByCode.set(s.ingredientCode, [createdLot]);
        }
      }
    }
  }

  const isCodeTracked = (code: string): boolean => {
    const proj = stockByCode.get(code);
    if (proj) return proj.isTrackingEnabled;
    const lots = lotsByCode.get(code);
    return Boolean(lots && lots.length > 0);
  };

  const reqRows = await tx
    .select()
    .from(orderInventoryRequirements)
    .where(eq(orderInventoryRequirements.orderId, order.id));

  const packagingRows = await tx
    .select()
    .from(orderPackagingItems)
    .where(eq(orderPackagingItems.orderId, order.id));

  const existingAllocRows = await tx
    .select()
    .from(orderInventoryAllocations)
    .where(eq(orderInventoryAllocations.orderId, order.id))
    .orderBy(asc(orderInventoryAllocations.itemCode), asc(orderInventoryAllocations.id))
    .for('update');

  const isOrderInPrepOrBeyond =
    order.status === 'preparing' ||
    order.status === 'ready_for_pickup' ||
    order.status === 'completed' ||
    order.preparationStatus === 'preparing' ||
    order.preparationStatus === 'ready_for_pickup' ||
    order.preparationStatus === 'completed';

  // Compute desired (reserved, consumed) per itemCode
  const desiredByCode = new Map<
    string,
    { reserved: number; consumed: number; kind: 'ingredient' | 'packaging' }
  >();
  const addDesired = (
    code: string,
    field: 'reserved' | 'consumed',
    qty: number,
    kind: 'ingredient' | 'packaging'
  ) => {
    if (qty <= 1e-6 || !isCodeTracked(code)) return;
    const cur = desiredByCode.get(code) ?? { reserved: 0, consumed: 0, kind };
    cur[field] = roundQty(cur[field] + qty);
    desiredByCode.set(code, cur);
  };

  for (const req of reqRows) {
    if (req.sourceKind !== 'ingredient') continue;
    if (params.phase === 'release_all') continue;
    if (
      params.phase === 'consume_ingredients' ||
      params.phase === 'consume_all' ||
      params.phase === 'waste_in_prep' ||
      (params.phase === 'sync_packaging' && isOrderInPrepOrBeyond)
    ) {
      addDesired(req.itemCode, 'consumed', req.requiredQuantity, 'ingredient');
    } else {
      addDesired(req.itemCode, 'reserved', req.requiredQuantity, 'ingredient');
    }
  }

  for (const pkg of packagingRows) {
    if (params.phase === 'release_all') continue;
    const effectiveQty = pkg.packedQty > 0 ? pkg.packedQty : pkg.requiredQty;

    if (pkg.status === 'packed') {
      addDesired(pkg.packagingCode, 'consumed', effectiveQty, 'packaging');
      continue;
    }
    if (pkg.status === 'substituted') {
      if (pkg.substitutePackagingCode) {
        addDesired(pkg.substitutePackagingCode, 'consumed', effectiveQty, 'packaging');
      }
      continue;
    }
    if (pkg.status === 'shortage') {
      if (pkg.packedQty > 0) {
        addDesired(pkg.packagingCode, 'consumed', pkg.packedQty, 'packaging');
      }
      continue;
    }
    // pending
    if (params.phase === 'waste_in_prep') continue;
    if (params.phase === 'consume_all') {
      addDesired(pkg.packagingCode, 'consumed', pkg.requiredQty, 'packaging');
    } else {
      addDesired(pkg.packagingCode, 'reserved', pkg.requiredQty, 'packaging');
    }
  }

  const policy = await getOrCreateInventoryPolicy(tx, params.merchantId);
  const valuationMethod = policy.valuationMethod;

  const allocsByCode = new Map<string, Array<typeof orderInventoryAllocations.$inferSelect>>();
  for (const a of existingAllocRows) {
    const arr = allocsByCode.get(a.itemCode) ?? [];
    arr.push(a);
    allocsByCode.set(a.itemCode, arr);
  }

  const reqByCode = new Map(reqRows.map((r) => [r.itemCode, r]));
  const allCodes = Array.from(
    new Set([...allocsByCode.keys(), ...desiredByCode.keys()])
  ).sort();

  const touchedCodes = new Set<string>();

  for (const code of allCodes) {
    if (!isCodeTracked(code) || !locationId) continue;

    const codeAllocs = allocsByCode.get(code) ?? [];
    const prevReserved = roundQty(codeAllocs.reduce((s, a) => s + a.reservedQuantity, 0));
    const prevConsumed = roundQty(codeAllocs.reduce((s, a) => s + a.consumedQuantity, 0));
    const desired = desiredByCode.get(code) ?? {
      reserved: 0,
      consumed: 0,
      kind: (codeAllocs[0]?.sourceKind ?? inferItemTypeFromCode(code) === 'packaging'
        ? 'packaging'
        : 'ingredient') as 'ingredient' | 'packaging'
    };

    const deltaReserved = roundQty(desired.reserved - prevReserved);
    const deltaConsumed = roundQty(desired.consumed - prevConsumed);

    const item = await ensureInventoryItem(tx, params.merchantId, {
      itemCode: code,
      itemName: stockByCode.get(code)?.ingredientName ?? reqByCode.get(code)?.itemNameSnapshot ?? code,
      itemType: desired.kind === 'packaging' ? 'packaging' : 'ingredient',
      unit: (stockByCode.get(code)?.unit ?? reqByCode.get(code)?.unit ?? 'g') as RecipeUnit
    });
    const lotList = lotsByCode.get(code) ?? [];
    const lotById = new Map(lotList.map((l) => [l.id, l]));

    // Handle waste_in_prep logging for already-consumed items (never deduct stock again!)
    if (params.phase === 'waste_in_prep' && prevConsumed > 1e-6 && Math.abs(deltaConsumed) < 1e-6 && Math.abs(deltaReserved) < 1e-6) {
      let newlyWastedQty = 0;
      let newlyWastedCostMicro = 0;
      for (const alloc of codeAllocs) {
        const unloggedConsumed = roundQty(alloc.consumedQuantity - alloc.wastedQuantity);
        if (unloggedConsumed > 1e-6) {
          newlyWastedQty = roundQty(newlyWastedQty + unloggedConsumed);
          newlyWastedCostMicro += unloggedConsumed * alloc.unitCostMicroCentsSnapshot;
          await tx
            .update(orderInventoryAllocations)
            .set({ wastedQuantity: alloc.consumedQuantity, updatedAt: now })
            .where(eq(orderInventoryAllocations.id, alloc.id));
        }
      }
      if (newlyWastedQty > 1e-6) {
        const avgUnitMicro = Math.round(newlyWastedCostMicro / newlyWastedQty);
        await tx.insert(inventoryWasteRecords).values({
          merchantId: params.merchantId,
          locationId,
          branchId,
          itemId: item.id,
          itemCode: code,
          itemName: item.name,
          lotId: codeAllocs[0]?.lotId ?? null,
          orderId: order.id,
          reason: 'preparation_waste',
          quantity: newlyWastedQty,
          unit: item.baseUnit,
          unitCostMicroCents: avgUnitMicro,
          totalCostCents: computeCostCents(newlyWastedQty, avgUnitMicro),
          alreadyDeductedFromStock: true,
          notes: `Order ${order.orderNumber} canceled/no-show after preparation consumed stock`,
          actorUserId: params.actorUserId ?? null
        });
        await recordLotMovement(tx, {
          merchantId: params.merchantId,
          locationId,
          branchId,
          itemId: item.id,
          itemCode: code,
          lotId: codeAllocs[0]?.lotId ?? null,
          orderId: order.id,
          movementType: 'waste_already_consumed_log',
          quantityDelta: 0,
          reservedDelta: 0,
          resultingOnHand: stockByCode.get(code)?.onHandQuantity ?? 0,
          resultingReserved: stockByCode.get(code)?.reservedQuantity ?? 0,
          unitCostMicroCents: avgUnitMicro,
          valuationMethod,
          referenceType: 'order',
          referenceId: order.id,
          idempotencyKey: `order-waste-log:${order.id}:${code}:${now.getTime()}`,
          reason: 'Order preparation waste recorded (stock already consumed)',
          actorUserId: params.actorUserId ?? null
        });
        await tx.insert(auditLogs).values({
          merchantId: params.merchantId,
          branchId,
          actorUserId: params.actorUserId ?? null,
          actorType: params.actorUserId ? 'merchant_staff' : 'system',
          action: 'inventory.stock.waste',
          targetType: 'order_stock_ledger',
          targetId: order.id,
          metadataJson: {
            orderNumber: order.orderNumber,
            code,
            kind: desired.kind,
            phase: params.phase,
            deltaReserved: 0,
            deltaConsumed: 0,
            wastedConsumedQty: newlyWastedQty,
            resultingOnHand: stockByCode.get(code)?.onHandQuantity ?? 0,
            resultingReserved: stockByCode.get(code)?.reservedQuantity ?? 0
          }
        });
      }
      continue;
    }

    if (Math.abs(deltaReserved) < 1e-6 && Math.abs(deltaConsumed) < 1e-6) {
      continue;
    }

    touchedCodes.add(code);
    let remainingToConsume = Math.max(0, deltaConsumed);
    let remainingToRelease = deltaReserved < 0 ? Math.abs(deltaReserved) : 0;
    let remainingToReserve = deltaReserved > 0 ? deltaReserved : 0;

    const ineligibleReservedLots: Array<{ lotNumber: string; reason: string }> = [];

    // 1. Convert existing reserved allocations into consumed first (after revalidating lot eligibility!)
    if (remainingToConsume > 1e-6) {
      for (const alloc of codeAllocs) {
        if (remainingToConsume <= 1e-6) break;
        if (alloc.reservedQuantity <= 1e-6) continue;
        const lot = alloc.lotId ? lotById.get(alloc.lotId) : undefined;
        const lotEligibleForUse = Boolean(lot && isLotEligibleForUse(lot, now));

        if (!lotEligibleForUse) {
          const reason = !lot
            ? 'missing'
            : lot.status === 'quarantined'
              ? 'quarantined'
              : lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()
                ? 'expired'
                : lot.status;
          const releaseQty = roundQty(alloc.reservedQuantity);
          if (lot) {
            const nextRes = roundQty(Math.max(0, lot.quantityReserved - releaseQty));
            const nextStatus =
              lot.status === 'available' && lot.expiresAt && lot.expiresAt.getTime() <= now.getTime()
                ? 'expired'
                : lot.status;
            await tx
              .update(inventoryLots)
              .set({ quantityReserved: nextRes, status: nextStatus, updatedAt: now })
              .where(eq(inventoryLots.id, lot.id));
            lot.quantityReserved = nextRes;
            lot.status = nextStatus;

            await recordLotMovement(tx, {
              merchantId: params.merchantId,
              locationId,
              branchId,
              itemId: item.id,
              itemCode: code,
              lotId: lot.id,
              orderId: order.id,
              movementType: 'order_release',
              quantityDelta: 0,
              reservedDelta: -releaseQty,
              resultingOnHand: lot.quantityOnHand,
              resultingReserved: nextRes,
              unitCostMicroCents: lot.unitCostMicroCents,
              valuationMethod,
              referenceType: 'order',
              referenceId: order.id,
              idempotencyKey: `order-release-inelig:${order.id}:${code}:${lot.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
              reason: `Released ${reason} reserved lot ${lot.lotNumber} prior to reallocation`,
              actorUserId: params.actorUserId ?? null
            });
          }

          await tx
            .update(orderInventoryAllocations)
            .set({ reservedQuantity: 0, updatedAt: now })
            .where(eq(orderInventoryAllocations.id, alloc.id));
          alloc.reservedQuantity = 0;
          remainingToRelease = roundQty(Math.max(0, remainingToRelease - releaseQty));
          ineligibleReservedLots.push({ lotNumber: lot?.lotNumber ?? 'unknown', reason });
          continue;
        }

        const take = roundQty(Math.min(alloc.reservedQuantity, lot!.quantityOnHand, remainingToConsume));
        if (take <= 1e-6) continue;

        const nextOnHand = roundQty(Math.max(0, lot!.quantityOnHand - take));
        const nextRes = roundQty(Math.max(0, lot!.quantityReserved - take));
        const nextStatus =
          lot!.status === 'available' && nextOnHand <= 1e-6 ? 'depleted' : lot!.status;

        const moveIdemKey = `order-consume:${order.id}:${code}:${lot!.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
        const fifoDraw = await consumeFifoCostLayers(tx, {
          merchantId: params.merchantId,
          locationId,
          itemCode: code,
          quantity: take,
          fallbackUnitCostMicroCents: item.weightedAvgCostMicroCents || lot!.unitCostMicroCents,
          idempotencyKey: `fifo:${moveIdemKey}`,
          now
        });
        const unitCost =
          valuationMethod === 'weighted_average'
            ? item.weightedAvgCostMicroCents || lot!.unitCostMicroCents
            : fifoDraw.unitCostMicroCents;

        await tx
          .update(inventoryLots)
          .set({
            quantityOnHand: nextOnHand,
            quantityReserved: nextRes,
            status: nextStatus,
            updatedAt: now
          })
          .where(eq(inventoryLots.id, lot!.id));
        lot!.quantityOnHand = nextOnHand;
        lot!.quantityReserved = nextRes;
        lot!.status = nextStatus;

        await tx
          .update(orderInventoryAllocations)
          .set({
            reservedQuantity: roundQty(alloc.reservedQuantity - take),
            consumedQuantity: roundQty(alloc.consumedQuantity + take),
            unitCostMicroCentsSnapshot: unitCost,
            valuationMethodSnapshot: valuationMethod,
            updatedAt: now
          })
          .where(eq(orderInventoryAllocations.id, alloc.id));
        alloc.reservedQuantity = roundQty(alloc.reservedQuantity - take);
        alloc.consumedQuantity = roundQty(alloc.consumedQuantity + take);

        await recordLotMovement(tx, {
          merchantId: params.merchantId,
          locationId,
          branchId,
          itemId: item.id,
          itemCode: code,
          lotId: lot!.id,
          orderId: order.id,
          movementType: 'order_consume',
          quantityDelta: -take,
          reservedDelta: -take,
          resultingOnHand: nextOnHand,
          resultingReserved: nextRes,
          unitCostMicroCents: unitCost,
          ...(valuationMethod === 'fifo' ? { totalCostCentsOverride: fifoDraw.totalCostCents } : {}),
          valuationMethod,
          referenceType: 'order',
          referenceId: order.id,
          idempotencyKey: moveIdemKey,
          costLayerAlreadyPosted: true,
          costLayerConsumptionIds: fifoDraw.consumptionIds,
          reason: `Order ${order.orderNumber} consumed from lot ${lot!.lotNumber}`,
          actorUserId: params.actorUserId ?? null
        });

        remainingToConsume = roundQty(remainingToConsume - take);
        remainingToRelease = roundQty(Math.max(0, remainingToRelease - take));
      }
    }

    // 2. Release any excess reservations (e.g. cancellation or packaging substitution)
    if (remainingToRelease > 1e-6) {
      for (const alloc of codeAllocs) {
        if (remainingToRelease <= 1e-6) break;
        if (alloc.reservedQuantity <= 1e-6) continue;
        const releaseQty = roundQty(Math.min(alloc.reservedQuantity, remainingToRelease));
        const lot = alloc.lotId ? lotById.get(alloc.lotId) : undefined;
        if (lot) {
          const nextRes = roundQty(Math.max(0, lot.quantityReserved - releaseQty));
          await tx
            .update(inventoryLots)
            .set({ quantityReserved: nextRes, updatedAt: now })
            .where(eq(inventoryLots.id, lot.id));
          lot.quantityReserved = nextRes;

          await recordLotMovement(tx, {
            merchantId: params.merchantId,
            locationId,
            branchId,
            itemId: item.id,
            itemCode: code,
            lotId: lot.id,
            orderId: order.id,
            movementType: 'order_release',
            quantityDelta: 0,
            reservedDelta: -releaseQty,
            resultingOnHand: lot.quantityOnHand,
            resultingReserved: nextRes,
            unitCostMicroCents: lot.unitCostMicroCents,
            valuationMethod,
            referenceType: 'order',
            referenceId: order.id,
            idempotencyKey: `order-release:${order.id}:${code}:${lot.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
            reason: `Order ${order.orderNumber} released reservation from lot ${lot.lotNumber}`,
            actorUserId: params.actorUserId ?? null
          });
        }
        await tx
          .update(orderInventoryAllocations)
          .set({
            reservedQuantity: roundQty(alloc.reservedQuantity - releaseQty),
            updatedAt: now
          })
          .where(eq(orderInventoryAllocations.id, alloc.id));
        alloc.reservedQuantity = roundQty(alloc.reservedQuantity - releaseQty);
        remainingToRelease = roundQty(remainingToRelease - releaseQty);
      }
    }

    // 3. Allocate fresh FEFO lots for any remaining consumption (including reallocation) or new reservations
    const fefoLots = sortLotsFefo(lotList.filter((l) => isLotEligibleForAllocation(l, now)));

    const allocateFromEligibleLots = async (
      neededQty: number,
      mode: 'reserve' | 'consume'
    ): Promise<void> => {
      let remaining = neededQty;
      for (const lot of fefoLots) {
        if (remaining <= 1e-6) break;
        const avail = roundQty(lot.quantityOnHand - lot.quantityReserved);
        if (avail <= 1e-6) continue;
        const take = roundQty(Math.min(avail, remaining));

        if (mode === 'reserve') {
          const reserveEstCost =
            valuationMethod === 'weighted_average'
              ? item.weightedAvgCostMicroCents || lot.unitCostMicroCents
              : (
                  await estimateFifoCostFromLayers(tx, {
                    merchantId: params.merchantId,
                    locationId,
                    itemCode: code,
                    quantity: take,
                    fallbackUnitCostMicroCents: item.weightedAvgCostMicroCents || lot.unitCostMicroCents
                  })
                ).unitCostMicroCents;

          const nextRes = roundQty(lot.quantityReserved + take);
          await tx
            .update(inventoryLots)
            .set({ quantityReserved: nextRes, updatedAt: now })
            .where(eq(inventoryLots.id, lot.id));
          lot.quantityReserved = nextRes;

          await tx.insert(orderInventoryAllocations).values({
            merchantId: params.merchantId,
            orderId: order.id,
            branchId,
            requirementId: reqByCode.get(code)?.id ?? null,
            itemCode: code,
            lotId: lot.id,
            sourceKind: desired.kind,
            reservedQuantity: take,
            consumedQuantity: 0,
            wastedQuantity: 0,
            unitCostMicroCentsSnapshot: reserveEstCost,
            valuationMethodSnapshot: valuationMethod
          });

          await recordLotMovement(tx, {
            merchantId: params.merchantId,
            locationId,
            branchId,
            itemId: item.id,
            itemCode: code,
            lotId: lot.id,
            orderId: order.id,
            movementType: 'order_reserve',
            quantityDelta: 0,
            reservedDelta: take,
            resultingOnHand: lot.quantityOnHand,
            resultingReserved: nextRes,
            unitCostMicroCents: reserveEstCost,
            valuationMethod,
            referenceType: 'order',
            referenceId: order.id,
            idempotencyKey: `order-reserve:${order.id}:${code}:${lot.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
            reason: `Order ${order.orderNumber} reserved FEFO lot ${lot.lotNumber}`,
            actorUserId: params.actorUserId ?? null
          });
        } else {
          const moveIdemKey = `order-consume-direct:${order.id}:${code}:${lot.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
          const fifoDraw = await consumeFifoCostLayers(tx, {
            merchantId: params.merchantId,
            locationId,
            itemCode: code,
            quantity: take,
            fallbackUnitCostMicroCents: item.weightedAvgCostMicroCents || lot.unitCostMicroCents,
            idempotencyKey: `fifo:${moveIdemKey}`,
            now
          });
          const consumeUnitCost =
            valuationMethod === 'weighted_average'
              ? item.weightedAvgCostMicroCents || lot.unitCostMicroCents
              : fifoDraw.unitCostMicroCents;

          const nextOnHand = roundQty(Math.max(0, lot.quantityOnHand - take));
          const nextStatus =
            lot.status === 'available' && nextOnHand <= 1e-6 ? 'depleted' : lot.status;
          await tx
            .update(inventoryLots)
            .set({ quantityOnHand: nextOnHand, status: nextStatus, updatedAt: now })
            .where(eq(inventoryLots.id, lot.id));
          lot.quantityOnHand = nextOnHand;
          lot.status = nextStatus;

          await tx.insert(orderInventoryAllocations).values({
            merchantId: params.merchantId,
            orderId: order.id,
            branchId,
            requirementId: reqByCode.get(code)?.id ?? null,
            itemCode: code,
            lotId: lot.id,
            sourceKind: desired.kind,
            reservedQuantity: 0,
            consumedQuantity: take,
            wastedQuantity: 0,
            unitCostMicroCentsSnapshot: consumeUnitCost,
            valuationMethodSnapshot: valuationMethod
          });

          await recordLotMovement(tx, {
            merchantId: params.merchantId,
            locationId,
            branchId,
            itemId: item.id,
            itemCode: code,
            lotId: lot.id,
            orderId: order.id,
            movementType:
              params.phase === 'sync_packaging' ? 'order_packaging_substitute' : 'order_consume',
            quantityDelta: -take,
            reservedDelta: 0,
            resultingOnHand: nextOnHand,
            resultingReserved: lot.quantityReserved,
            unitCostMicroCents: consumeUnitCost,
            ...(valuationMethod === 'fifo' ? { totalCostCentsOverride: fifoDraw.totalCostCents } : {}),
            valuationMethod,
            referenceType: 'order',
            referenceId: order.id,
            idempotencyKey: moveIdemKey,
            costLayerAlreadyPosted: true,
            costLayerConsumptionIds: fifoDraw.consumptionIds,
            reason: `Order ${order.orderNumber} consumed FEFO lot ${lot.lotNumber}`,
            actorUserId: params.actorUserId ?? null
          });
        }

        remaining = roundQty(remaining - take);
      }

      if (remaining > 1e-6) {
        const displayName = stockByCode.get(code)?.ingredientName ?? item.name;
        if (ineligibleReservedLots.length > 0) {
          const details = ineligibleReservedLots.map((x) => `${x.lotNumber} (${x.reason})`).join(', ');
          throw conflict(
            'INGREDIENT_OUT_OF_STOCK',
            `Cannot prepare order ${order.orderNumber}: reserved lot ${details} for ${displayName} (${code}) is no longer eligible and no sufficient replacement stock is available.`
          );
        }
        throw conflict(
          'INGREDIENT_OUT_OF_STOCK',
          `${displayName} (${code}) has insufficient eligible stock at this branch.`
        );
      }
    };

    if (remainingToConsume > 1e-6) {
      await allocateFromEligibleLots(remainingToConsume, 'consume');
    }
    if (remainingToReserve > 1e-6) {
      await allocateFromEligibleLots(remainingToReserve, 'reserve');
    }

    const synced = await syncBranchIngredientStockProjection(tx, {
      merchantId: params.merchantId,
      branchId,
      itemCode: code,
      now
    });

    if (params.phase === 'waste_in_prep' && desired.consumed > 1e-6) {
      await tx.insert(inventoryWasteRecords).values({
        merchantId: params.merchantId,
        locationId,
        branchId,
        itemId: item.id,
        itemCode: code,
        itemName: item.name,
        lotId: fefoLots[0]?.id ?? null,
        orderId: order.id,
        reason: 'preparation_waste',
        quantity: desired.consumed,
        unit: item.baseUnit,
        unitCostMicroCents: item.weightedAvgCostMicroCents || item.defaultUnitCostMicroCents,
        totalCostCents: computeCostCents(
          desired.consumed,
          item.weightedAvgCostMicroCents || item.defaultUnitCostMicroCents
        ),
        alreadyDeductedFromStock: true,
        notes: `Order ${order.orderNumber} canceled/no-show in prep`,
        actorUserId: params.actorUserId ?? null
      });
    }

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
      branchId,
      actorUserId: params.actorUserId ?? null,
      actorType: params.actorUserId ? 'merchant_staff' : 'system',
      action,
      targetType: 'order_stock_ledger',
      targetId: order.id,
      metadataJson: {
        orderNumber: order.orderNumber,
        code,
        kind: desired.kind,
        phase: params.phase,
        deltaReserved,
        deltaConsumed,
        resultingOnHand: synced.onHandQuantity,
        resultingReserved: synced.reservedQuantity
      }
    });
  }

  for (const code of touchedCodes) {
    await syncBranchIngredientStockProjection(tx, {
      merchantId: params.merchantId,
      branchId,
      itemCode: code,
      now
    });
  }
}

export async function countAbandonedUnpaidOrdersDryRun(
  db: DbOrTx,
  params: {
    merchantId: string;
    branchId?: string;
    limit?: number;
    now?: Date;
  }
): Promise<{ candidateOrderIds: string[]; candidateOrderNumbers: string[]; hasMore: boolean }> {
  const now = params.now ?? new Date();
  const batchLimit = Math.min(Math.max(1, params.limit ?? 25), 100);
  const candidates = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      verificationStatus: orders.verificationStatus,
      providerEvidenceStatus: orders.providerEvidenceStatus
    })
    .from(orders)
    .where(
      and(
        eq(orders.merchantId, params.merchantId),
        eq(orders.status, 'pending_payment'),
        isNotNull(orders.unpaidExpiresAt),
        lte(orders.unpaidExpiresAt, now),
        ...(params.branchId ? [eq(orders.pickupLocationId, params.branchId)] : [])
      )
    )
    .orderBy(asc(orders.unpaidExpiresAt), asc(orders.id))
    .limit(batchLimit + 1);

  const eligible = candidates.filter(
    (ord) =>
      ord.verificationStatus !== 'staff_verified' &&
      ord.providerEvidenceStatus !== 'webhook_completed' &&
      ord.providerEvidenceStatus !== 'sandbox_succeeded'
  );
  const sliced = eligible.slice(0, batchLimit);
  return {
    candidateOrderIds: sliced.map((o) => o.id),
    candidateOrderNumbers: sliced.map((o) => o.orderNumber),
    hasMore: eligible.length > batchLimit
  };
}

/**
 * Cancel abandoned unpaid orders whose explicit unpaid_expires_at has elapsed
 * and release all reserved stock cleanly. Never mutates historical orders where unpaid_expires_at IS NULL.
 */
export async function expireAbandonedUnpaidOrders(
  tx: DbOrTx,
  params: {
    merchantId: string;
    branchId?: string;
    allowedBranchIds?: string[];
    limit?: number;
    now?: Date;
    actorUserId?: string | null;
  }
): Promise<{
  expiredOrderIds: string[];
  expiredOrderNumbers: string[];
  expiredBranchIds: string[];
}> {
  if (params.allowedBranchIds !== undefined && params.allowedBranchIds.length === 0) {
    return { expiredOrderIds: [], expiredOrderNumbers: [], expiredBranchIds: [] };
  }
  const now = params.now ?? new Date();
  const batchLimit = Math.min(Math.max(1, params.limit ?? 25), 100);
  const candidates = await tx
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      pickupLocationId: orders.pickupLocationId,
      verificationStatus: orders.verificationStatus,
      providerEvidenceStatus: orders.providerEvidenceStatus
    })
    .from(orders)
    .where(
      and(
        eq(orders.merchantId, params.merchantId),
        eq(orders.status, 'pending_payment'),
        isNotNull(orders.unpaidExpiresAt),
        lte(orders.unpaidExpiresAt, now),
        ...(params.branchId ? [eq(orders.pickupLocationId, params.branchId)] : []),
        ...(params.allowedBranchIds !== undefined
          ? [inArray(orders.pickupLocationId, params.allowedBranchIds)]
          : [])
      )
    )
    .orderBy(asc(orders.unpaidExpiresAt), asc(orders.id))
    .limit(batchLimit)
    .for('update', { skipLocked: true });

  const expiredOrderIds: string[] = [];
  const expiredOrderNumbers: string[] = [];
  const expiredBranchIdSet = new Set<string>();

  for (const ord of candidates) {
    if (
      ord.verificationStatus === 'staff_verified' ||
      ord.providerEvidenceStatus === 'webhook_completed' ||
      ord.providerEvidenceStatus === 'sandbox_succeeded'
    ) {
      continue;
    }

    const ordPayments = await tx
      .select({ id: payments.id, status: payments.status })
      .from(payments)
      .where(eq(payments.orderId, ord.id))
      .for('update');
    if (ordPayments.some((p) => p.status === 'succeeded')) {
      continue;
    }

    const canceledRows = await tx
      .update(orders)
      .set({
        status: 'canceled',
        preparationStatus: 'canceled',
        cancelReason: 'Abandoned unpaid order expired',
        updatedAt: now
      })
      .where(and(eq(orders.id, ord.id), eq(orders.status, 'pending_payment')))
      .returning({ id: orders.id });
    if (canceledRows.length === 0) {
      continue;
    }

    await tx
      .update(payments)
      .set({ status: 'expired', updatedAt: now })
      .where(
        and(
          eq(payments.orderId, ord.id),
          inArray(payments.status, ['created', 'requires_action', 'processing', 'scanned'])
        )
      );

    await tx
      .update(kdsOrderItemTickets)
      .set({ status: 'canceled', updatedAt: now })
      .where(eq(kdsOrderItemTickets.orderId, ord.id));

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: ord.id,
      fromStatus: 'pending_payment',
      toStatus: 'canceled',
      actorType: 'system',
      actorId: params.actorUserId ?? null,
      note: 'Abandoned unpaid order expired and stock reservation released'
    });

    await syncOrderInventoryLifecycle(tx, {
      merchantId: params.merchantId,
      orderId: ord.id,
      phase: 'release_all',
      actorUserId: params.actorUserId ?? null
    });

    await releaseOrderLoyaltyAndPass(tx, {
      merchantId: params.merchantId,
      orderId: ord.id,
      actorUserId: params.actorUserId ?? null,
      reason: 'Abandoned unpaid order expired',
      now
    });

    expiredOrderIds.push(ord.id);
    expiredOrderNumbers.push(ord.orderNumber);
    if (ord.pickupLocationId) {
      expiredBranchIdSet.add(ord.pickupLocationId);
    }
  }

  return {
    expiredOrderIds,
    expiredOrderNumbers,
    expiredBranchIds: Array.from(expiredBranchIdSet)
  };
}

/**
 * Reconcile movement ledger sums against lot on-hand/reserved quantities, branch projections,
 * and posted valuation cost vs remaining inventory valuation.
 */
export async function reconcileLocationInventory(
  db: DbOrTx,
  params: { merchantId: string; locationId?: string; branchId?: string }
): Promise<InventoryReconciliationReportDto> {
  const now = new Date();
  let targetLocationId = params.locationId;
  if (!targetLocationId && params.branchId) {
    const [loc] = await db
      .select({ id: inventoryLocations.id })
      .from(inventoryLocations)
      .where(eq(inventoryLocations.branchId, params.branchId))
      .limit(1);
    targetLocationId = loc?.id;
  }

  const [policy, itemRows, lotRows, movementRows, costLayerRows] = await Promise.all([
    getOrCreateInventoryPolicy(db, params.merchantId),
    db.select().from(inventoryItems).where(eq(inventoryItems.merchantId, params.merchantId)),
    db
      .select()
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.merchantId, params.merchantId),
          ...(targetLocationId ? [eq(inventoryLots.locationId, targetLocationId)] : [])
        )
      ),
    db
      .select({
        lotId: inventoryMovements.lotId,
        locationId: inventoryMovements.locationId,
        itemCode: inventoryMovements.itemCode,
        movementType: inventoryMovements.movementType,
        quantityDelta: inventoryMovements.quantityDelta,
        reservedDelta: inventoryMovements.reservedDelta,
        totalCostCents: inventoryMovements.totalCostCents
      })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.merchantId, params.merchantId),
          ...(targetLocationId ? [eq(inventoryMovements.locationId, targetLocationId)] : [])
        )
      ),
    db
      .select()
      .from(inventoryCostLayers)
      .where(
        and(
          eq(inventoryCostLayers.merchantId, params.merchantId),
          ...(targetLocationId ? [eq(inventoryCostLayers.locationId, targetLocationId)] : [])
        )
      )
  ]);

  const ledgerByLotId = new Map<string, { onHand: number; reserved: number }>();
  let totalReceiptCostCents = 0;
  let totalConsumedCostCents = 0;
  for (const m of movementRows) {
    if (m.quantityDelta > 1e-6) {
      totalReceiptCostCents += m.totalCostCents;
    } else if (m.quantityDelta < -1e-6) {
      totalConsumedCostCents += m.totalCostCents;
    }
    if (!m.lotId) continue;
    const prev = ledgerByLotId.get(m.lotId) ?? { onHand: 0, reserved: 0 };
    prev.onHand = roundQty(prev.onHand + m.quantityDelta);
    prev.reserved = roundQty(prev.reserved + m.reservedDelta);
    ledgerByLotId.set(m.lotId, prev);
  }

  const discrepancies: InventoryReconciliationReportDto['discrepancies'] = [];
  const itemCodes = new Set<string>();
  const lotsByItemCode = new Map<string, Array<typeof lotRows[number]>>();
  let unresolvedOpeningLotsCount = 0;

  for (const lot of lotRows) {
    itemCodes.add(lot.itemCode);
    const arr = lotsByItemCode.get(lot.itemCode) ?? [];
    arr.push(lot);
    lotsByItemCode.set(lot.itemCode, arr);
    if (lot.costStatus === 'unresolved_opening_cost' && lot.quantityOnHand > 1e-6) {
      unresolvedOpeningLotsCount += 1;
    }
    const expected = ledgerByLotId.get(lot.id);
    if (!expected) continue;
    const onHandDiff = Math.abs(expected.onHand - lot.quantityOnHand);
    const resDiff = Math.abs(expected.reserved - lot.quantityReserved);
    if (onHandDiff > 1e-3 || resDiff > 1e-3) {
      discrepancies.push({
        locationId: lot.locationId,
        itemCode: lot.itemCode,
        lotId: lot.id,
        expectedOnHand: expected.onHand,
        actualOnHand: lot.quantityOnHand,
        expectedReserved: expected.reserved,
        actualReserved: lot.quantityReserved,
        detail: `Lot ${lot.lotNumber} balance differs from movement ledger sum.`
      });
    }
  }

  const layersByItemCode = new Map<string, Array<typeof costLayerRows[number]>>();
  let ambiguousOpeningLayersCount = 0;
  for (const layer of costLayerRows) {
    if (layer.ambiguousOpeningBalance && layer.remainingQuantity > 1e-6) {
      ambiguousOpeningLayersCount += 1;
    }
    const arr = layersByItemCode.get(layer.itemCode) ?? [];
    arr.push(layer);
    layersByItemCode.set(layer.itemCode, arr);
  }

  const itemByCode = new Map(itemRows.map((i) => [i.itemCode, i]));
  let endingValuationCostCents = 0;
  for (const [code, codeLots] of lotsByItemCode.entries()) {
    if (policy.valuationMethod === 'fifo') {
      const codeLayers = layersByItemCode.get(code) ?? [];
      endingValuationCostCents += computeEndingFifoLayerValuationCentsFromRows(codeLayers);
    } else {
      const item = itemByCode.get(code);
      const eligibleOnHand = roundQty(
        codeLots
          .filter((l) => l.status !== 'quarantined' && l.status !== 'expired' && (!l.expiresAt || l.expiresAt.getTime() > now.getTime()))
          .reduce((s, l) => s + Math.max(0, l.quantityOnHand), 0)
      );
      const wAvg = item?.weightedAvgCostMicroCents || item?.defaultUnitCostMicroCents || 0;
      endingValuationCostCents += computeCostCents(eligibleOnHand, wAvg);
    }
  }

  return {
    locationId: targetLocationId ?? null,
    branchId: params.branchId ?? null,
    totalLotsChecked: lotRows.length,
    totalItemsChecked: itemCodes.size,
    discrepanciesCount: discrepancies.length,
    valuationMethod: policy.valuationMethod,
    valuationPolicyStatus: policy.valuationPolicyStatus,
    unresolvedOpeningLotsCount,
    ambiguousOpeningLayersCount,
    totalReceiptCostCents,
    totalConsumedCostCents,
    endingValuationCostCents,
    discrepancies
  };
}

export async function loadBranchInventoryLedgerDto(
  db: DbOrTx,
  params: { merchantId: string; branchId: string }
): Promise<BranchInventoryLedgerResponseDto> {
  const [branch] = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(
      and(
        eq(pickupLocations.id, params.branchId),
        eq(pickupLocations.merchantId, params.merchantId)
      )
    )
    .limit(1);

  if (!branch) {
    throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
  }

  const policy = await getOrCreateInventoryPolicy(db, params.merchantId);
  const locationRow = await ensureBranchStockroomLocation(db, params.merchantId, params.branchId);
  const now = new Date();

  const [stocks, itemRows, lotRows, movementRows, ledgerEntries, reconciliation, activeProducts, allRecipeRows] =
    await Promise.all([
      db
        .select()
        .from(branchIngredientStocks)
        .where(
          and(
            eq(branchIngredientStocks.merchantId, params.merchantId),
            eq(branchIngredientStocks.branchId, params.branchId)
          )
        )
        .orderBy(asc(branchIngredientStocks.ingredientName)),
      db
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.merchantId, params.merchantId))
        .orderBy(asc(inventoryItems.name)),
      db
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.merchantId, params.merchantId),
            eq(inventoryLots.locationId, locationRow.id)
          )
        )
        .orderBy(asc(inventoryLots.itemCode), asc(inventoryLots.expiresAt), asc(inventoryLots.receivedAt)),
      db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.merchantId, params.merchantId),
            eq(inventoryMovements.locationId, locationRow.id)
          )
        )
        .orderBy(desc(inventoryMovements.createdAt))
        .limit(100),
      db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.merchantId, params.merchantId),
            eq(auditLogs.branchId, params.branchId),
            eq(auditLogs.targetType, 'order_stock_ledger')
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(100),
      reconcileLocationInventory(db, {
        merchantId: params.merchantId,
        locationId: locationRow.id,
        branchId: params.branchId
      }),
      db
        .select({
          id: products.id,
          slug: products.slug,
          name: products.name,
          categoryName: categories.name
        })
        .from(products)
        .innerJoin(categories, eq(products.categoryId, categories.id))
        .where(and(eq(products.merchantId, params.merchantId), eq(products.isArchived, false)))
        .orderBy(asc(categories.sortOrder), asc(products.sortOrder), asc(products.name)),
      db
        .select()
        .from(productRecipeItems)
        .where(eq(productRecipeItems.merchantId, params.merchantId))
        .orderBy(asc(productRecipeItems.sortOrder))
    ]);

  const itemById = new Map(itemRows.map((i) => [i.id, i]));
  const itemByCode = new Map(itemRows.map((i) => [i.itemCode, i]));
  const lotNumberById = new Map(lotRows.map((l) => [l.id, l.lotNumber]));

  const liveEligibleAgg = new Map<string, { onHand: number; reserved: number; count: number }>();
  for (const lot of lotRows) {
    const agg = liveEligibleAgg.get(lot.itemCode) ?? { onHand: 0, reserved: 0, count: 0 };
    agg.count += 1;
    const eff = computeEffectiveLotStatus(lot, now);
    if (eff === 'available') {
      const onHand = Math.max(0, lot.quantityOnHand);
      const reserved = Math.min(onHand, Math.max(0, lot.quantityReserved));
      agg.onHand = roundQty(agg.onHand + onHand);
      agg.reserved = roundQty(agg.reserved + reserved);
    }
    liveEligibleAgg.set(lot.itemCode, agg);
  }

  const effectiveStocksDto = stocks.map((s) => {
    const agg = liveEligibleAgg.get(s.ingredientCode);
    const itemMeta = itemByCode.get(s.ingredientCode);
    const onHand = agg && agg.count > 0 ? agg.onHand : s.onHandQuantity;
    const reserved = agg && agg.count > 0 ? agg.reserved : s.reservedQuantity;
    return {
      id: s.id,
      merchantId: s.merchantId,
      branchId: s.branchId,
      ingredientCode: s.ingredientCode,
      ingredientName: s.ingredientName,
      unit: s.unit as RecipeUnit,
      onHandQuantity: onHand,
      reservedQuantity: reserved,
      availableQuantity: roundQty(Math.max(0, onHand - reserved)),
      isTrackingEnabled: s.isTrackingEnabled,
      imagePath: itemMeta
        ? toCacheableImageUrl(itemMeta.imagePath ?? null, 'ingredient', itemMeta.id, itemMeta.updatedAt)
        : null,
      itemType: itemMeta?.itemType,
      reorderPoint: itemMeta?.reorderPoint,
      parLevel: itemMeta?.parLevel,
      defaultUnitCostMicroCents: itemMeta?.defaultUnitCostMicroCents,
      notes: itemMeta?.notes ?? '',
      allergenTags: itemMeta?.allergenTagsJson ?? [],
      updatedAt: s.updatedAt.toISOString()
    };
  });

  const recipesByProductId = new Map<string, typeof allRecipeRows>();
  for (const r of allRecipeRows) {
    const arr = recipesByProductId.get(r.productId) ?? [];
    arr.push(r);
    recipesByProductId.set(r.productId, arr);
  }

  const productServings = activeProducts.map((p) =>
    calculateProductServingAvailability({
      productId: p.id,
      productSlug: p.slug,
      productName: p.name,
      categoryName: p.categoryName,
      recipeItems: (recipesByProductId.get(p.id) ?? []).map((r) => ({
        id: r.id,
        productId: r.productId,
        optionValueId: r.optionValueId,
        ingredientCode: r.ingredientCode,
        ingredientName: r.ingredientName,
        unit: r.unit as RecipeUnit,
        quantityPerUnit: r.quantityPerUnit,
        sortOrder: r.sortOrder
      })),
      ingredientStocks: effectiveStocksDto,
      hasBranchContext: true
    })
  );

  const locationDto: InventoryLocationDto = {
    id: locationRow.id,
    merchantId: locationRow.merchantId,
    branchId: locationRow.branchId,
    locationCode: locationRow.locationCode,
    name: locationRow.name,
    locationType: locationRow.locationType,
    isActive: locationRow.isActive,
    createdAt: locationRow.createdAt.toISOString(),
    updatedAt: locationRow.updatedAt.toISOString()
  };

  const itemsDto: InventoryItemDto[] = itemRows.map((i) => ({
    id: i.id,
    merchantId: i.merchantId,
    itemCode: i.itemCode,
    name: i.name,
    nameKh: i.nameKh,
    itemType: i.itemType,
    baseUnit: i.baseUnit,
    reorderPoint: i.reorderPoint,
    parLevel: i.parLevel,
    defaultUnitCostMicroCents: i.defaultUnitCostMicroCents,
    weightedAvgCostMicroCents: i.weightedAvgCostMicroCents,
    costStatus: i.costStatus as InventoryCostStatus,
    imagePath: toCacheableImageUrl(i.imagePath ?? null, 'ingredient', i.id, i.updatedAt),
    notes: i.notes ?? '',
    allergenTags: i.allergenTagsJson ?? [],
    isLotTracked: i.isLotTracked,
    isActive: i.isActive,
    updatedAt: i.updatedAt.toISOString()
  }));

  const lotsDto: InventoryLotDto[] = lotRows.map((l) => {
    const item = itemById.get(l.itemId);
    const effectiveStatus = computeEffectiveLotStatus(l, now);
    const availableQuantity =
      effectiveStatus === 'available' ? roundQty(Math.max(0, l.quantityOnHand - l.quantityReserved)) : 0;
    return {
      id: l.id,
      merchantId: l.merchantId,
      locationId: l.locationId,
      branchId: l.branchId,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemName: item?.name ?? l.itemCode,
      unit: item?.baseUnit ?? 'g',
      lotNumber: l.lotNumber,
      sourceType: l.sourceType,
      sourceReferenceId: l.sourceReferenceId,
      receivedAt: l.receivedAt.toISOString(),
      manufacturedAt: l.manufacturedAt?.toISOString() ?? null,
      expiresAt: l.expiresAt?.toISOString() ?? null,
      status: l.status,
      effectiveStatus,
      initialQuantity: l.initialQuantity,
      quantityOnHand: l.quantityOnHand,
      quantityReserved: l.quantityReserved,
      availableQuantity,
      unitCostMicroCents: l.unitCostMicroCents,
      costStatus: l.costStatus as InventoryCostStatus,
      notes: l.notes,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString()
    };
  });

  const movementsDto: InventoryMovementDto[] = movementRows.map((m) => ({
    id: m.id,
    merchantId: m.merchantId,
    locationId: m.locationId,
    branchId: m.branchId,
    itemId: m.itemId,
    itemCode: m.itemCode,
    lotId: m.lotId,
    lotNumber: m.lotId ? (lotNumberById.get(m.lotId) ?? null) : null,
    orderId: m.orderId,
    movementType: m.movementType,
    quantityDelta: m.quantityDelta,
    reservedDelta: m.reservedDelta,
    resultingOnHand: m.resultingOnHand,
    resultingReserved: m.resultingReserved,
    unitCostMicroCents: m.unitCostMicroCents,
    totalCostCents: m.totalCostCents,
    valuationMethod: m.valuationMethod,
    referenceType: m.referenceType,
    referenceId: m.referenceId,
    idempotencyKey: m.idempotencyKey,
    reason: m.reason,
    metadata: m.metadataJson ?? {},
    actorUserId: m.actorUserId,
    createdAt: m.createdAt.toISOString()
  }));

  return {
    branch,
    location: locationDto,
    policy,
    stocks: effectiveStocksDto,
    items: itemsDto,
    lots: lotsDto,
    movements: movementsDto,
    ledgerEntries: ledgerEntries.map((entry) => ({
      id: entry.id,
      action: entry.action,
      orderId: entry.targetId,
      metadata: (entry.metadataJson ?? {}) as Record<string, unknown>,
      createdAt: entry.createdAt.toISOString()
    })),
    reconciliation,
    productServings
  };
}
