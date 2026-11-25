import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  approveInventoryCountSchema,
  createCostAdjustmentSchema,
  createInventoryCountSchema,
  createPreparedBatchSchema,
  recordInventoryWasteSchema,
  type InventoryCostAdjustmentDto,
  type InventoryCostStatus,
  type InventoryCountSessionDto,
  type InventoryWasteReason,
  type InventoryWasteRecordDto,
  type PreparedBatchDto,
  type ProductDirectCostBreakdownDto,
  type RecipeUnit,
  type UsageAndYieldReportDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  inventoryBatches,
  inventoryBatchInputs,
  inventoryCostAdjustments,
  inventoryCostLayers,
  inventoryCountLines,
  inventoryCounts,
  inventoryItems,
  inventoryLocations,
  inventoryLots,
  inventoryWasteRecords,
  orderInventoryAllocations,
  orderInventoryRequirements
} from '../../db/inventoryProcurementSchema.js';
import { categories, productRecipeItems, products } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  computeCostCents,
  consumeFifoCostLayers,
  ensureBranchStockroomLocation,
  ensureCentralWarehouseLocation,
  ensureInventoryItem,
  estimateFifoCostFromLayers,
  getOrCreateInventoryPolicy,
  isLotEligibleForAllocation,
  recomputeItemWeightedAverageCost,
  recordLotMovement,
  roundQty,
  sortLotsFefo,
  syncBranchIngredientStockProjection
} from './ledger.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';

async function resolveTargetLocation(
  tx: Pick<AppDb, 'select' | 'insert' | 'update' | 'delete' | 'execute'>,
  merchantId: string,
  scopedAccess: Parameters<typeof canAccessBranch>[0],
  opts: { branchId?: string; locationId?: string }
) {
  if (opts.locationId) {
    const [loc] = await tx
      .select()
      .from(inventoryLocations)
      .where(and(eq(inventoryLocations.id, opts.locationId), eq(inventoryLocations.merchantId, merchantId)))
      .limit(1);
    if (!loc) throw notFound('LOCATION_NOT_FOUND', 'Inventory location not found.');
    if (loc.branchId && !canAccessBranch(scopedAccess, loc.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }
    return loc;
  }
  if (opts.branchId) {
    if (!canAccessBranch(scopedAccess, opts.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }
    return ensureBranchStockroomLocation(tx, merchantId, opts.branchId);
  }
  return ensureCentralWarehouseLocation(tx, merchantId);
}

async function loadPreparedBatchDto(
  db: Pick<AppDb, 'select'>,
  merchantId: string,
  batchId: string
): Promise<PreparedBatchDto | null> {
  const [batch] = await db
    .select()
    .from(inventoryBatches)
    .where(and(eq(inventoryBatches.id, batchId), eq(inventoryBatches.merchantId, merchantId)))
    .limit(1);
  if (!batch) return null;

  const inputs = await db
    .select()
    .from(inventoryBatchInputs)
    .where(eq(inventoryBatchInputs.batchId, batch.id))
    .orderBy(asc(inventoryBatchInputs.itemCode));

  return {
    id: batch.id,
    merchantId: batch.merchantId,
    batchNumber: batch.batchNumber,
    locationId: batch.locationId,
    branchId: batch.branchId,
    outputItemId: batch.outputItemId,
    outputItemCode: batch.outputItemCode,
    outputItemName: batch.outputItemName,
    outputUnit: batch.outputUnit,
    outputLotId: batch.outputLotId,
    outputLotNumber: batch.outputLotNumber,
    expectedOutputQuantity: batch.expectedOutputQuantity,
    actualOutputQuantity: batch.actualOutputQuantity,
    yieldPct: batch.yieldPct,
    totalInputCostCents: batch.totalInputCostCents,
    outputUnitCostMicroCents: batch.outputUnitCostMicroCents,
    valuationMethod: batch.valuationMethod,
    expiresAt: batch.expiresAt?.toISOString() ?? null,
    notes: batch.notes,
    producedByUserId: batch.producedByUserId,
    producedAt: batch.producedAt.toISOString(),
    inputs: inputs.map((inp) => ({
      id: inp.id,
      batchId: inp.batchId,
      itemId: inp.itemId,
      itemCode: inp.itemCode,
      itemNameSnapshot: inp.itemNameSnapshot,
      lotId: inp.lotId,
      lotNumberSnapshot: inp.lotNumberSnapshot,
      unit: inp.unit,
      quantityUsed: inp.quantityUsed,
      unitCostMicroCentsSnapshot: inp.unitCostMicroCentsSnapshot,
      totalCostCents: inp.totalCostCents
    }))
  };
}

async function loadInventoryCountDto(
  db: Pick<AppDb, 'select'>,
  merchantId: string,
  countId: string
): Promise<InventoryCountSessionDto | null> {
  const [cnt] = await db
    .select()
    .from(inventoryCounts)
    .where(and(eq(inventoryCounts.id, countId), eq(inventoryCounts.merchantId, merchantId)))
    .limit(1);
  if (!cnt) return null;

  const [[loc], lines] = await Promise.all([
    db.select().from(inventoryLocations).where(eq(inventoryLocations.id, cnt.locationId)).limit(1),
    db
      .select()
      .from(inventoryCountLines)
      .where(eq(inventoryCountLines.countId, cnt.id))
      .orderBy(asc(inventoryCountLines.itemCode))
  ]);

  return {
    id: cnt.id,
    merchantId: cnt.merchantId,
    countNumber: cnt.countNumber,
    locationId: cnt.locationId,
    locationName: loc?.name ?? 'Location',
    branchId: cnt.branchId,
    status: cnt.status,
    notes: cnt.notes,
    countedByUserId: cnt.countedByUserId,
    approvedByUserId: cnt.approvedByUserId,
    approvedAt: cnt.approvedAt?.toISOString() ?? null,
    createdAt: cnt.createdAt.toISOString(),
    updatedAt: cnt.updatedAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      countId: l.countId,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemName: l.itemName,
      lotId: l.lotId,
      lotNumber: l.lotNumber,
      unit: l.unit,
      expectedQuantity: l.expectedQuantity,
      countedQuantity: l.countedQuantity,
      varianceQuantity: l.varianceQuantity,
      unitCostMicroCents: l.unitCostMicroCents,
      varianceCostCents: l.varianceCostCents,
      note: l.note
    }))
  };
}

export function registerCostingWasteAndBatchRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub
): void {
  // -------------------------------------------------------------------------
  // 1. Batch Preparation (Inputs, Output Yield, Expiry & Cost Roll-Up)
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; locationId?: string } }>(
    '/api/staff/inventory/batches',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const locationId = request.query.locationId
        ? parseUuid(request.query.locationId, 'locationId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const rows = await db
        .select({ id: inventoryBatches.id, branchId: inventoryBatches.branchId })
        .from(inventoryBatches)
        .where(
          and(
            eq(inventoryBatches.merchantId, scoped.merchant.merchantId),
            ...(branchId ? [eq(inventoryBatches.branchId, branchId)] : []),
            ...(locationId ? [eq(inventoryBatches.locationId, locationId)] : [])
          )
        )
        .orderBy(desc(inventoryBatches.producedAt))
        .limit(50);

      const visibleIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? rows
              .filter((r) => r.branchId === null || scoped.access.allowedBranchIds.includes(r.branchId))
              .map((r) => r.id)
          : rows.map((r) => r.id);

      const batches = await Promise.all(
        visibleIds.map((id) => loadPreparedBatchDto(db, scoped.merchant.merchantId, id))
      );
      return { batches: batches.filter((b): b is PreparedBatchDto => Boolean(b)) };
    }
  );

  fastify.post('/api/staff/inventory/batches', async (request, reply) => {
    const body = parseBody(createPreparedBatchSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'orders.fulfill', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const now = new Date();

    const batchId = await db.transaction(async (tx) => {
      const location = await resolveTargetLocation(tx, merchantId, scoped.access, {
        branchId: body.branchId,
        locationId: body.locationId
      });
      const policy = await getOrCreateInventoryPolicy(tx, merchantId);

      const outputItem = await ensureInventoryItem(tx, merchantId, {
        itemCode: body.outputItemCode,
        itemName: body.outputItemName,
        itemType: 'prepared_item',
        unit: body.outputUnit
      });

      const batchNumber = `BCH-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const [createdBatch] = await tx
        .insert(inventoryBatches)
        .values({
          merchantId,
          batchNumber,
          locationId: location.id,
          branchId: location.branchId,
          outputItemId: outputItem.id,
          outputItemCode: outputItem.itemCode,
          outputItemName: body.outputItemName,
          outputUnit: body.outputUnit,
          outputLotNumber: body.outputLotNumber,
          expectedOutputQuantity: body.expectedOutputQuantity,
          actualOutputQuantity: body.actualOutputQuantity,
          yieldPct: roundQty((body.actualOutputQuantity / body.expectedOutputQuantity) * 100),
          totalInputCostCents: 0,
          outputUnitCostMicroCents: 0,
          valuationMethod: policy.valuationMethod,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          notes: body.notes ?? null,
          producedByUserId: scoped.staff.staffUserId,
          producedAt: now
        })
        .returning();

      let totalInputCostMicro = 0;

      for (const inp of body.inputs) {
        const [itemRow] = await tx
          .select()
          .from(inventoryItems)
          .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, inp.itemCode)))
          .limit(1);
        if (!itemRow) {
          throw notFound('ITEM_NOT_FOUND', `Inventory item ${inp.itemCode} not found.`);
        }

        const candidateLots = await tx
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.merchantId, merchantId),
              eq(inventoryLots.locationId, location.id),
              eq(inventoryLots.itemCode, inp.itemCode),
              ...(inp.lotId ? [eq(inventoryLots.id, inp.lotId)] : [])
            )
          )
          .for('update');

        const eligible = sortLotsFefo(candidateLots.filter((l) => isLotEligibleForAllocation(l, now)));
        let remaining = inp.quantityUsed;

        for (const lot of eligible) {
          if (remaining <= 1e-6) break;
          const avail = roundQty(lot.quantityOnHand - lot.quantityReserved);
          if (avail <= 1e-6) continue;
          const take = roundQty(Math.min(avail, remaining));
          const nextOnHand = roundQty(lot.quantityOnHand - take);
          const nextStatus = nextOnHand <= 1e-6 ? 'depleted' : lot.status;
          const moveIdemKey = `batch-in:${createdBatch!.id}:${lot.id}`;
          const fifoDraw = await consumeFifoCostLayers(tx, {
            merchantId,
            locationId: location.id,
            itemCode: itemRow.itemCode,
            quantity: take,
            fallbackUnitCostMicroCents: itemRow.weightedAvgCostMicroCents || lot.unitCostMicroCents,
            idempotencyKey: `fifo:${moveIdemKey}`,
            now
          });
          const unitCostMicro =
            policy.valuationMethod === 'weighted_average'
              ? itemRow.weightedAvgCostMicroCents || lot.unitCostMicroCents
              : fifoDraw.unitCostMicroCents;

          await tx
            .update(inventoryLots)
            .set({ quantityOnHand: nextOnHand, status: nextStatus, updatedAt: now })
            .where(eq(inventoryLots.id, lot.id));

          const lineCostCents =
            policy.valuationMethod === 'fifo'
              ? fifoDraw.totalCostCents
              : computeCostCents(take, unitCostMicro);
          totalInputCostMicro += take * unitCostMicro;

          await tx.insert(inventoryBatchInputs).values({
            merchantId,
            batchId: createdBatch!.id,
            itemId: itemRow.id,
            itemCode: itemRow.itemCode,
            itemNameSnapshot: itemRow.name,
            lotId: lot.id,
            lotNumberSnapshot: lot.lotNumber,
            unit: itemRow.baseUnit,
            quantityUsed: take,
            unitCostMicroCentsSnapshot: unitCostMicro,
            totalCostCents: lineCostCents
          });

          await recordLotMovement(tx, {
            merchantId,
            locationId: location.id,
            branchId: location.branchId,
            itemId: itemRow.id,
            itemCode: itemRow.itemCode,
            lotId: lot.id,
            movementType: 'batch_consume',
            quantityDelta: -take,
            reservedDelta: 0,
            resultingOnHand: nextOnHand,
            resultingReserved: lot.quantityReserved,
            unitCostMicroCents: unitCostMicro,
            ...(policy.valuationMethod === 'fifo' ? { totalCostCentsOverride: fifoDraw.totalCostCents } : {}),
            valuationMethod: policy.valuationMethod,
            referenceType: 'prepared_batch',
            referenceId: createdBatch!.id,
            idempotencyKey: moveIdemKey,
            costLayerAlreadyPosted: true,
            costLayerConsumptionIds: fifoDraw.consumptionIds,
            reason: `Consumed in batch ${batchNumber} (${body.outputItemName})`,
            actorUserId: scoped.staff.staffUserId
          });

          remaining = roundQty(remaining - take);
        }

        if (remaining > 1e-6) {
          throw conflict(
            'INGREDIENT_OUT_OF_STOCK',
            `Insufficient stock of ${itemRow.name} (${inp.itemCode}) at ${location.name} for batch preparation.`
          );
        }

        if (location.branchId) {
          await syncBranchIngredientStockProjection(tx, {
            merchantId,
            branchId: location.branchId,
            itemCode: inp.itemCode,
            now
          });
        }
      }

      const totalInputCostCents = Math.round(totalInputCostMicro / 10000);
      const outputUnitCostMicroCents = Math.round(totalInputCostMicro / body.actualOutputQuantity);

      const [outputLot] = await tx
        .insert(inventoryLots)
        .values({
          merchantId,
          locationId: location.id,
          branchId: location.branchId,
          itemId: outputItem.id,
          itemCode: outputItem.itemCode,
          lotNumber: body.outputLotNumber,
          sourceType: 'batch_preparation',
          sourceReferenceId: createdBatch!.id,
          receivedAt: now,
          manufacturedAt: now,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          status: 'available',
          initialQuantity: body.actualOutputQuantity,
          quantityOnHand: body.actualOutputQuantity,
          quantityReserved: 0,
          unitCostMicroCents: outputUnitCostMicroCents,
          costStatus: outputUnitCostMicroCents > 0 ? 'resolved' : 'unresolved_opening_cost',
          notes: body.notes ?? null,
          createdByUserId: scoped.staff.staffUserId
        })
        .returning();

      await tx
        .update(inventoryBatches)
        .set({
          outputLotId: outputLot!.id,
          totalInputCostCents,
          outputUnitCostMicroCents
        })
        .where(eq(inventoryBatches.id, createdBatch!.id));

      await recordLotMovement(tx, {
        merchantId,
        locationId: location.id,
        branchId: location.branchId,
        itemId: outputItem.id,
        itemCode: outputItem.itemCode,
        lotId: outputLot!.id,
        movementType: 'batch_produce',
        quantityDelta: body.actualOutputQuantity,
        reservedDelta: 0,
        resultingOnHand: outputLot!.quantityOnHand,
        resultingReserved: 0,
        unitCostMicroCents: outputUnitCostMicroCents,
        valuationMethod: policy.valuationMethod,
        referenceType: 'prepared_batch',
        referenceId: createdBatch!.id,
        idempotencyKey: `batch-out:${createdBatch!.id}`,
        reason: `Produced batch ${batchNumber} (yield ${roundQty((body.actualOutputQuantity / body.expectedOutputQuantity) * 100)}%)`,
        actorUserId: scoped.staff.staffUserId
      });

      await recomputeItemWeightedAverageCost(tx, merchantId, outputItem.id);

      if (location.branchId) {
        await syncBranchIngredientStockProjection(tx, {
          merchantId,
          branchId: location.branchId,
          itemCode: outputItem.itemCode,
          itemName: outputItem.name,
          unit: outputItem.baseUnit,
          forceTrackingEnabled: true,
          now
        });
      }

      return createdBatch!.id;
    });

    const batch = await loadPreparedBatchDto(db, merchantId, batchId);
    if (batch?.branchId) {
      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: batch.branchId,
        reason: 'inventory.batch_created'
      });
    }

    return reply.status(201).send({ batch });
  });

  // -------------------------------------------------------------------------
  // 2. Waste & Spoilage (Prevents Double Deduction for Already-Consumed Stock)
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; locationId?: string } }>(
    '/api/staff/inventory/waste',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const locationId = request.query.locationId
        ? parseUuid(request.query.locationId, 'locationId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const rows = await db
        .select()
        .from(inventoryWasteRecords)
        .where(
          and(
            eq(inventoryWasteRecords.merchantId, scoped.merchant.merchantId),
            ...(branchId ? [eq(inventoryWasteRecords.branchId, branchId)] : []),
            ...(locationId ? [eq(inventoryWasteRecords.locationId, locationId)] : [])
          )
        )
        .orderBy(desc(inventoryWasteRecords.createdAt))
        .limit(100);

      const records: InventoryWasteRecordDto[] = rows
        .filter((r) => {
          if (scoped.access.branchScopeMode === 'selected_branches' && r.branchId) {
            return scoped.access.allowedBranchIds.includes(r.branchId);
          }
          return true;
        })
        .map((r) => ({
          id: r.id,
          merchantId: r.merchantId,
          locationId: r.locationId,
          branchId: r.branchId,
          itemId: r.itemId,
          itemCode: r.itemCode,
          itemName: r.itemName,
          lotId: r.lotId,
          orderId: r.orderId,
          batchId: r.batchId,
          reason: r.reason,
          quantity: r.quantity,
          unit: r.unit,
          unitCostMicroCents: r.unitCostMicroCents,
          totalCostCents: r.totalCostCents,
          alreadyDeductedFromStock: r.alreadyDeductedFromStock,
          notes: r.notes,
          actorUserId: r.actorUserId,
          createdAt: r.createdAt.toISOString()
        }));

      return { wasteRecords: records };
    }
  );

  fastify.post('/api/staff/inventory/waste', async (request, reply) => {
    const body = parseBody(recordInventoryWasteSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'orders.fulfill', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const now = new Date();

    const wasteDto = await db.transaction(async (tx) => {
      const location = await resolveTargetLocation(tx, merchantId, scoped.access, {
        branchId: body.branchId,
        locationId: body.locationId
      });
      const policy = await getOrCreateInventoryPolicy(tx, merchantId);

      const [item] = await tx
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, body.itemCode)))
        .limit(1);
      if (!item) throw notFound('ITEM_NOT_FOUND', `Inventory item ${body.itemCode} not found.`);

      let effectiveUnitCost = item.weightedAvgCostMicroCents || item.defaultUnitCostMicroCents;
      let targetLotId: string | null = body.lotId ?? null;

      if (body.alreadyDeductedFromStock) {
        // Record waste cost/qty WITHOUT deducting physical stock again
        if (body.lotId) {
          const [lot] = await tx
            .select()
            .from(inventoryLots)
            .where(eq(inventoryLots.id, body.lotId))
            .limit(1);
          if (lot && policy.valuationMethod === 'fifo') {
            effectiveUnitCost = lot.unitCostMicroCents;
          }
        }
        const totalCostCents = computeCostCents(body.quantity, effectiveUnitCost);
        const [created] = await tx
          .insert(inventoryWasteRecords)
          .values({
            merchantId,
            locationId: location.id,
            branchId: location.branchId,
            itemId: item.id,
            itemCode: item.itemCode,
            itemName: item.name,
            lotId: targetLotId,
            orderId: body.orderId ?? null,
            batchId: body.batchId ?? null,
            reason: body.reason,
            quantity: body.quantity,
            unit: item.baseUnit,
            unitCostMicroCents: effectiveUnitCost,
            totalCostCents,
            alreadyDeductedFromStock: true,
            notes: body.notes ?? null,
            actorUserId: scoped.staff.staffUserId
          })
          .returning();

        await recordLotMovement(tx, {
          merchantId,
          locationId: location.id,
          branchId: location.branchId,
          itemId: item.id,
          itemCode: item.itemCode,
          lotId: targetLotId,
          orderId: body.orderId ?? null,
          movementType: 'waste_already_consumed_log',
          quantityDelta: 0,
          reservedDelta: 0,
          resultingOnHand: 0,
          resultingReserved: 0,
          unitCostMicroCents: effectiveUnitCost,
          valuationMethod: policy.valuationMethod,
          referenceType: 'waste_record',
          referenceId: created!.id,
          idempotencyKey: `waste-log:${created!.id}`,
          reason: body.notes ?? `Logged already-consumed ${body.reason}`,
          actorUserId: scoped.staff.staffUserId
        });

        return created!;
      }

      // Deduct physical stock from specified lot or eligible/expired lots at this location
      const candidateLots = await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.merchantId, merchantId),
            eq(inventoryLots.locationId, location.id),
            eq(inventoryLots.itemCode, body.itemCode),
            ...(body.lotId ? [eq(inventoryLots.id, body.lotId)] : [])
          )
        )
        .for('update');

      const sortedLots = sortLotsFefo(
        candidateLots.filter((l) => l.quantityOnHand - l.quantityReserved > 1e-6)
      );

      let remaining = body.quantity;
      let weightedCostTotal = 0;

      for (const lot of sortedLots) {
        if (remaining <= 1e-6) break;
        const avail = roundQty(lot.quantityOnHand - lot.quantityReserved);
        if (avail <= 1e-6) continue;
        const take = roundQty(Math.min(avail, remaining));
        const nextOnHand = roundQty(lot.quantityOnHand - take);
        const nextStatus =
          body.reason === 'expired' && nextOnHand <= 1e-6
            ? 'expired'
            : nextOnHand <= 1e-6
              ? 'depleted'
              : lot.status;
        await tx
          .update(inventoryLots)
          .set({ quantityOnHand: nextOnHand, status: nextStatus, updatedAt: now })
          .where(eq(inventoryLots.id, lot.id));

        const moveIdemKey = `waste-deduct:${lot.id}:${now.getTime()}:${Math.random().toString(36).slice(2, 7)}`;
        const fifoDraw = await consumeFifoCostLayers(tx, {
          merchantId,
          locationId: location.id,
          itemCode: item.itemCode,
          quantity: take,
          fallbackUnitCostMicroCents: item.weightedAvgCostMicroCents || lot.unitCostMicroCents,
          idempotencyKey: `fifo:${moveIdemKey}`,
          now
        });
        const unitCost =
          policy.valuationMethod === 'weighted_average'
            ? item.weightedAvgCostMicroCents || lot.unitCostMicroCents
            : fifoDraw.unitCostMicroCents;
        weightedCostTotal += take * unitCost;
        if (!targetLotId) targetLotId = lot.id;

        await recordLotMovement(tx, {
          merchantId,
          locationId: location.id,
          branchId: location.branchId,
          itemId: item.id,
          itemCode: item.itemCode,
          lotId: lot.id,
          orderId: body.orderId ?? null,
          movementType: 'waste_deduction',
          quantityDelta: -take,
          reservedDelta: 0,
          resultingOnHand: nextOnHand,
          resultingReserved: lot.quantityReserved,
          unitCostMicroCents: unitCost,
          ...(policy.valuationMethod === 'fifo' ? { totalCostCentsOverride: fifoDraw.totalCostCents } : {}),
          valuationMethod: policy.valuationMethod,
          referenceType: 'waste_deduction',
          referenceId: `${lot.id}:${now.getTime()}`,
          idempotencyKey: moveIdemKey,
          costLayerAlreadyPosted: true,
          costLayerConsumptionIds: fifoDraw.consumptionIds,
          reason: body.notes ?? `Waste recorded (${body.reason})`,
          actorUserId: scoped.staff.staffUserId
        });

        remaining = roundQty(remaining - take);
      }

      if (remaining > 1e-6) {
        throw conflict(
          'INSUFFICIENT_STOCK_FOR_WASTE',
          `Cannot record ${body.quantity} ${item.baseUnit} waste for ${item.name}; insufficient unreserved stock at ${location.name}.`
        );
      }

      const avgUnitCost = Math.round(weightedCostTotal / body.quantity);
      const [created] = await tx
        .insert(inventoryWasteRecords)
        .values({
          merchantId,
          locationId: location.id,
          branchId: location.branchId,
          itemId: item.id,
          itemCode: item.itemCode,
          itemName: item.name,
          lotId: targetLotId,
          orderId: body.orderId ?? null,
          batchId: body.batchId ?? null,
          reason: body.reason,
          quantity: body.quantity,
          unit: item.baseUnit,
          unitCostMicroCents: avgUnitCost,
          totalCostCents: computeCostCents(body.quantity, avgUnitCost),
          alreadyDeductedFromStock: false,
          notes: body.notes ?? null,
          actorUserId: scoped.staff.staffUserId
        })
        .returning();

      if (location.branchId) {
        await syncBranchIngredientStockProjection(tx, {
          merchantId,
          branchId: location.branchId,
          itemCode: item.itemCode,
          now
        });
      }

      return created!;
    });

    if (wasteDto.branchId) {
      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: wasteDto.branchId,
        reason: 'inventory.waste_recorded'
      });
    }

    return reply.status(201).send({
      wasteRecord: {
        id: wasteDto.id,
        merchantId: wasteDto.merchantId,
        locationId: wasteDto.locationId,
        branchId: wasteDto.branchId,
        itemId: wasteDto.itemId,
        itemCode: wasteDto.itemCode,
        itemName: wasteDto.itemName,
        lotId: wasteDto.lotId,
        orderId: wasteDto.orderId,
        batchId: wasteDto.batchId,
        reason: wasteDto.reason,
        quantity: wasteDto.quantity,
        unit: wasteDto.unit,
        unitCostMicroCents: wasteDto.unitCostMicroCents,
        totalCostCents: wasteDto.totalCostCents,
        alreadyDeductedFromStock: wasteDto.alreadyDeductedFromStock,
        notes: wasteDto.notes,
        actorUserId: wasteDto.actorUserId,
        createdAt: wasteDto.createdAt.toISOString()
      }
    });
  });

  // -------------------------------------------------------------------------
  // 3. Physical Stock Counts & Manager Variance Approval
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; locationId?: string } }>(
    '/api/staff/inventory/counts',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const locationId = request.query.locationId
        ? parseUuid(request.query.locationId, 'locationId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const rows = await db
        .select({ id: inventoryCounts.id, branchId: inventoryCounts.branchId })
        .from(inventoryCounts)
        .where(
          and(
            eq(inventoryCounts.merchantId, scoped.merchant.merchantId),
            ...(branchId ? [eq(inventoryCounts.branchId, branchId)] : []),
            ...(locationId ? [eq(inventoryCounts.locationId, locationId)] : [])
          )
        )
        .orderBy(desc(inventoryCounts.createdAt))
        .limit(50);

      const visibleIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? rows
              .filter((r) => r.branchId === null || scoped.access.allowedBranchIds.includes(r.branchId))
              .map((r) => r.id)
          : rows.map((r) => r.id);

      const counts = await Promise.all(
        visibleIds.map((id) => loadInventoryCountDto(db, scoped.merchant.merchantId, id))
      );
      return { counts: counts.filter((c): c is InventoryCountSessionDto => Boolean(c)) };
    }
  );

  fastify.post('/api/staff/inventory/counts', async (request, reply) => {
    const body = parseBody(createInventoryCountSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'orders.fulfill', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const countId = await db.transaction(async (tx) => {
      const location = await resolveTargetLocation(tx, merchantId, scoped.access, {
        branchId: body.branchId,
        locationId: body.locationId
      });

      const countNumber = `CNT-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const [cnt] = await tx
        .insert(inventoryCounts)
        .values({
          merchantId,
          countNumber,
          locationId: location.id,
          branchId: location.branchId,
          status: 'submitted',
          notes: body.notes ?? null,
          countedByUserId: scoped.staff.staffUserId
        })
        .returning();

      for (const reqLine of body.lines) {
        const [item] = await tx
          .select()
          .from(inventoryItems)
          .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, reqLine.itemCode)))
          .limit(1);
        if (!item) throw notFound('ITEM_NOT_FOUND', `Item ${reqLine.itemCode} not found.`);

        const matchingLots = await tx
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.locationId, location.id),
              eq(inventoryLots.itemCode, reqLine.itemCode),
              ...(reqLine.lotId ? [eq(inventoryLots.id, reqLine.lotId)] : [])
            )
          );

        const targetLot = reqLine.lotId ? matchingLots[0] : matchingLots[0];
        const expectedQty = reqLine.lotId
          ? (targetLot?.quantityOnHand ?? 0)
          : roundQty(matchingLots.reduce((s, l) => s + l.quantityOnHand, 0));
        const varianceQty = roundQty(reqLine.countedQuantity - expectedQty);
        const unitCost = targetLot?.unitCostMicroCents ?? (item.weightedAvgCostMicroCents || item.defaultUnitCostMicroCents);
        const varianceCost = computeCostCents(Math.abs(varianceQty), unitCost) * (varianceQty < 0 ? -1 : 1);

        await tx.insert(inventoryCountLines).values({
          merchantId,
          countId: cnt!.id,
          itemId: item.id,
          itemCode: item.itemCode,
          itemName: item.name,
          lotId: targetLot?.id ?? null,
          lotNumber: targetLot?.lotNumber ?? null,
          unit: item.baseUnit,
          expectedQuantity: expectedQty,
          countedQuantity: reqLine.countedQuantity,
          varianceQuantity: varianceQty,
          unitCostMicroCents: unitCost,
          varianceCostCents: varianceCost,
          note: reqLine.note ?? null
        });
      }

      return cnt!.id;
    });

    return reply.status(201).send({ count: await loadInventoryCountDto(db, merchantId, countId) });
  });

  fastify.post<{ Params: { countId: string } }>(
    '/api/staff/inventory/counts/:countId/approve',
    async (request, reply) => {
      const countId = parseUuid(request.params.countId, 'countId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.write', 'payments.correct']
      });
      if (!scoped) return;
      const body = parseBody(approveInventoryCountSchema, request.body ?? {});
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      await db.transaction(async (tx) => {
        const [cnt] = await tx
          .select()
          .from(inventoryCounts)
          .where(and(eq(inventoryCounts.id, countId), eq(inventoryCounts.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!cnt) throw notFound('COUNT_NOT_FOUND', 'Inventory count session not found.');
        if (cnt.branchId && !canAccessBranch(scoped.access, cnt.branchId)) {
          throw notFound('COUNT_NOT_FOUND', 'Count session is outside your authorized scope.');
        }
        if (cnt.status !== 'submitted' && cnt.status !== 'draft') {
          throw conflict('COUNT_ALREADY_FINALIZED', `Count ${cnt.countNumber} is already ${cnt.status}.`);
        }

        if (body.decision === 'reject') {
          await tx
            .update(inventoryCounts)
            .set({
              status: 'rejected',
              approvedByUserId: scoped.staff.staffUserId,
              approvedAt: now,
              notes: body.note ?? cnt.notes,
              updatedAt: now
            })
            .where(eq(inventoryCounts.id, cnt.id));
          return;
        }

        const lines = await tx
          .select()
          .from(inventoryCountLines)
          .where(eq(inventoryCountLines.countId, cnt.id));
        const policy = await getOrCreateInventoryPolicy(tx, merchantId);

        for (const line of lines) {
          if (Math.abs(line.varianceQuantity) <= 1e-6) continue;

          let targetLot = line.lotId
            ? (
                await tx
                  .select()
                  .from(inventoryLots)
                  .where(eq(inventoryLots.id, line.lotId))
                  .for('update')
                  .limit(1)
              )[0]
            : (
                await tx
                  .select()
                  .from(inventoryLots)
                  .where(
                    and(
                      eq(inventoryLots.locationId, cnt.locationId),
                      eq(inventoryLots.itemCode, line.itemCode)
                    )
                  )
                  .orderBy(asc(inventoryLots.receivedAt))
                  .for('update')
                  .limit(1)
              )[0];

          if (!targetLot && line.varianceQuantity > 0) {
            const [createdLot] = await tx
              .insert(inventoryLots)
              .values({
                merchantId,
                locationId: cnt.locationId,
                branchId: cnt.branchId,
                itemId: line.itemId,
                itemCode: line.itemCode,
                lotNumber: `CNT-${cnt.countNumber}`,
                sourceType: 'count_adjustment',
                sourceReferenceId: cnt.id,
                status: 'available',
                initialQuantity: line.varianceQuantity,
                quantityOnHand: line.varianceQuantity,
                quantityReserved: 0,
                unitCostMicroCents: line.unitCostMicroCents,
                costStatus: line.unitCostMicroCents > 0 ? 'resolved' : 'unresolved_opening_cost',
                createdByUserId: scoped.staff.staffUserId
              })
              .returning();
            targetLot = createdLot!;
          } else if (targetLot) {
            const nextOnHand = roundQty(targetLot.quantityOnHand + line.varianceQuantity);
            if (nextOnHand < targetLot.quantityReserved - 1e-6) {
              throw conflict(
                'COUNT_BELOW_RESERVED',
                `Cannot adjust ${line.itemCode} below active reserved quantity (${targetLot.quantityReserved}).`
              );
            }
            const nextStatus = nextOnHand <= 1e-6 ? 'depleted' : 'available';
            await tx
              .update(inventoryLots)
              .set({ quantityOnHand: Math.max(0, nextOnHand), status: nextStatus, updatedAt: now })
              .where(eq(inventoryLots.id, targetLot.id));
            targetLot.quantityOnHand = Math.max(0, nextOnHand);
          }

          if (targetLot) {
            const cntIdemKey = `cnt-adj:${cnt.id}:${line.id}`;
            if (line.varianceQuantity < 0) {
              const fifoDraw = await consumeFifoCostLayers(tx, {
                merchantId,
                locationId: cnt.locationId,
                itemCode: line.itemCode,
                quantity: Math.abs(line.varianceQuantity),
                fallbackUnitCostMicroCents: line.unitCostMicroCents,
                idempotencyKey: `fifo:${cntIdemKey}`,
                now
              });
              const effectiveUnitCost =
                policy.valuationMethod === 'fifo'
                  ? fifoDraw.unitCostMicroCents
                  : line.unitCostMicroCents;
              await recordLotMovement(tx, {
                merchantId,
                locationId: cnt.locationId,
                branchId: cnt.branchId,
                itemId: line.itemId,
                itemCode: line.itemCode,
                lotId: targetLot.id,
                movementType: 'count_adjustment',
                quantityDelta: line.varianceQuantity,
                reservedDelta: 0,
                resultingOnHand: targetLot.quantityOnHand,
                resultingReserved: targetLot.quantityReserved,
                unitCostMicroCents: effectiveUnitCost,
                ...(policy.valuationMethod === 'fifo'
                  ? { totalCostCentsOverride: fifoDraw.totalCostCents }
                  : {}),
                valuationMethod: policy.valuationMethod,
                referenceType: 'inventory_count',
                referenceId: cnt.id,
                idempotencyKey: cntIdemKey,
                costLayerAlreadyPosted: true,
                costLayerConsumptionIds: fifoDraw.consumptionIds,
                reason: body.note ?? `Approved count ${cnt.countNumber} variance`,
                actorUserId: scoped.staff.staffUserId
              });
            } else {
              await recordLotMovement(tx, {
                merchantId,
                locationId: cnt.locationId,
                branchId: cnt.branchId,
                itemId: line.itemId,
                itemCode: line.itemCode,
                lotId: targetLot.id,
                movementType: 'count_adjustment',
                quantityDelta: line.varianceQuantity,
                reservedDelta: 0,
                resultingOnHand: targetLot.quantityOnHand,
                resultingReserved: targetLot.quantityReserved,
                unitCostMicroCents: line.unitCostMicroCents,
                valuationMethod: policy.valuationMethod,
                referenceType: 'inventory_count',
                referenceId: cnt.id,
                idempotencyKey: cntIdemKey,
                reason: body.note ?? `Approved count ${cnt.countNumber} variance`,
                actorUserId: scoped.staff.staffUserId
              });
            }
          }

          if (line.varianceQuantity < 0) {
            await tx.insert(inventoryWasteRecords).values({
              merchantId,
              locationId: cnt.locationId,
              branchId: cnt.branchId,
              itemId: line.itemId,
              itemCode: line.itemCode,
              itemName: line.itemName,
              lotId: targetLot?.id ?? null,
              reason: 'count_variance',
              quantity: Math.abs(line.varianceQuantity),
              unit: line.unit,
              unitCostMicroCents: line.unitCostMicroCents,
              totalCostCents: Math.abs(line.varianceCostCents),
              alreadyDeductedFromStock: true,
              notes: `Count ${cnt.countNumber} shortage variance approved`,
              actorUserId: scoped.staff.staffUserId
            });
          }

          if (cnt.branchId) {
            await syncBranchIngredientStockProjection(tx, {
              merchantId,
              branchId: cnt.branchId,
              itemCode: line.itemCode,
              now
            });
          }
        }

        await tx
          .update(inventoryCounts)
          .set({
            status: 'approved',
            approvedByUserId: scoped.staff.staffUserId,
            approvedAt: now,
            notes: body.note ?? cnt.notes,
            updatedAt: now
          })
          .where(eq(inventoryCounts.id, cnt.id));

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId,
          branchId: cnt.branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'inventory.count.approved',
          targetType: 'inventory_count',
          targetId: cnt.id,
          metadata: { countNumber: cnt.countNumber }
        });
      });

      const count = await loadInventoryCountDto(db, merchantId, countId);
      if (count?.branchId) {
        realtimeHub?.publishBranchAvailability({
          merchantId,
          branchId: count.branchId,
          reason: 'inventory.count_approved'
        });
      }
      return { count };
    }
  );

  // -------------------------------------------------------------------------
  // 4. Cost Adjustments (Additive Without Rewriting Past Transactions) & Product COGS
  // -------------------------------------------------------------------------
  fastify.get('/api/staff/inventory/cost-adjustments', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'payments.read', 'orders.read']
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(inventoryCostAdjustments)
      .where(eq(inventoryCostAdjustments.merchantId, scoped.merchant.merchantId))
      .orderBy(desc(inventoryCostAdjustments.createdAt))
      .limit(100);

    const adjustments: InventoryCostAdjustmentDto[] = rows.map((a) => ({
      id: a.id,
      merchantId: a.merchantId,
      locationId: a.locationId,
      itemId: a.itemId,
      itemCode: a.itemCode,
      lotId: a.lotId,
      previousUnitCostMicroCents: a.previousUnitCostMicroCents,
      newUnitCostMicroCents: a.newUnitCostMicroCents,
      reason: a.reason,
      actorUserId: a.actorUserId,
      createdAt: a.createdAt.toISOString()
    }));
    return { adjustments };
  });

  fastify.post('/api/staff/inventory/cost-adjustments', async (request, reply) => {
    const body = parseBody(createCostAdjustmentSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.branches.manage', 'catalog.write', 'payments.correct']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const now = new Date();

    const adjustment = await db.transaction(async (tx) => {
      const [item] = await tx
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.merchantId, merchantId), eq(inventoryItems.itemCode, body.itemCode)))
        .limit(1);
      if (!item) throw notFound('ITEM_NOT_FOUND', `Item ${body.itemCode} not found.`);

      const policy = await getOrCreateInventoryPolicy(tx, merchantId);
      let prevCost = item.defaultUnitCostMicroCents;
      let lotLocId = body.locationId ?? (await ensureCentralWarehouseLocation(tx, merchantId)).id;
      let lotBranchId: string | null = null;

      if (body.lotId) {
        const [lot] = await tx
          .select()
          .from(inventoryLots)
          .where(and(eq(inventoryLots.id, body.lotId), eq(inventoryLots.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!lot) throw notFound('LOT_NOT_FOUND', 'Lot not found.');
        prevCost = lot.unitCostMicroCents;
        lotLocId = lot.locationId;
        lotBranchId = lot.branchId;
        await tx
          .update(inventoryLots)
          .set({
            unitCostMicroCents: body.newUnitCostMicroCents,
            costStatus: 'resolved',
            updatedAt: now
          })
          .where(eq(inventoryLots.id, lot.id));
        // Update unconsumed FIFO cost layers for this lot forward without rewriting past movements/consumptions
        await tx
          .update(inventoryCostLayers)
          .set({
            unitCostMicroCents: body.newUnitCostMicroCents,
            costStatus: 'resolved',
            ambiguousOpeningBalance: false,
            updatedAt: now
          })
          .where(
            and(
              eq(inventoryCostLayers.merchantId, merchantId),
              eq(inventoryCostLayers.lotId, lot.id),
              gt(inventoryCostLayers.remainingQuantity, 1e-6)
            )
          );
      } else {
        await tx
          .update(inventoryItems)
          .set({
            defaultUnitCostMicroCents: body.newUnitCostMicroCents,
            costStatus: 'resolved',
            updatedAt: now
          })
          .where(eq(inventoryItems.id, item.id));
        await tx
          .update(inventoryCostLayers)
          .set({
            unitCostMicroCents: body.newUnitCostMicroCents,
            costStatus: 'resolved',
            ambiguousOpeningBalance: false,
            updatedAt: now
          })
          .where(
            and(
              eq(inventoryCostLayers.merchantId, merchantId),
              eq(inventoryCostLayers.itemId, item.id),
              eq(inventoryCostLayers.costStatus, 'unresolved_opening_cost'),
              gt(inventoryCostLayers.remainingQuantity, 1e-6)
            )
          );
      }

      const [created] = await tx
        .insert(inventoryCostAdjustments)
        .values({
          merchantId,
          locationId: lotLocId,
          itemId: item.id,
          itemCode: item.itemCode,
          lotId: body.lotId ?? null,
          previousUnitCostMicroCents: prevCost,
          newUnitCostMicroCents: body.newUnitCostMicroCents,
          reason: body.reason,
          actorUserId: scoped.staff.staffUserId
        })
        .returning();

      await recordLotMovement(tx, {
        merchantId,
        locationId: lotLocId,
        branchId: lotBranchId,
        itemId: item.id,
        itemCode: item.itemCode,
        lotId: body.lotId ?? null,
        movementType: 'cost_correction',
        quantityDelta: 0,
        reservedDelta: 0,
        resultingOnHand: 0,
        resultingReserved: 0,
        unitCostMicroCents: body.newUnitCostMicroCents,
        valuationMethod: policy.valuationMethod,
        referenceType: 'cost_adjustment',
        referenceId: created!.id,
        idempotencyKey: `cost-adj:${created!.id}`,
        reason: body.reason,
        metadata: { previousUnitCostMicroCents: prevCost, newUnitCostMicroCents: body.newUnitCostMicroCents },
        actorUserId: scoped.staff.staffUserId
      });

      await recomputeItemWeightedAverageCost(tx, merchantId, item.id);
      return created!;
    });

    return reply.status(201).send({
      adjustment: {
        id: adjustment.id,
        merchantId: adjustment.merchantId,
        locationId: adjustment.locationId,
        itemId: adjustment.itemId,
        itemCode: adjustment.itemCode,
        lotId: adjustment.lotId,
        previousUnitCostMicroCents: adjustment.previousUnitCostMicroCents,
        newUnitCostMicroCents: adjustment.newUnitCostMicroCents,
        reason: adjustment.reason,
        actorUserId: adjustment.actorUserId,
        createdAt: adjustment.createdAt.toISOString()
      }
    });
  });

  fastify.get<{
    Params: { productId: string };
    Querystring: { branchId?: string; optionValueIds?: string };
  }>('/api/staff/inventory/products/:productId/cost', async (request, reply) => {
    const productId = parseUuid(request.params.productId, 'productId');
    const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'payments.read', 'orders.read'],
      branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [prodRow] = await db
      .select({
        id: products.id,
        name: products.name,
        basePriceCents: products.basePriceCents,
        temperatureMode: products.temperatureMode,
        categorySlug: categories.slug
      })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
      .limit(1);
    if (!prodRow) throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');

    const selectedOptIds = new Set(
      (request.query.optionValueIds ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

    const [policy, recipeRows, itemRows, locRows] = await Promise.all([
      getOrCreateInventoryPolicy(db, merchantId),
      db
        .select()
        .from(productRecipeItems)
        .where(and(eq(productRecipeItems.merchantId, merchantId), eq(productRecipeItems.productId, productId)))
        .orderBy(asc(productRecipeItems.sortOrder)),
      db.select().from(inventoryItems).where(eq(inventoryItems.merchantId, merchantId)),
      branchId
        ? db.select().from(inventoryLocations).where(eq(inventoryLocations.branchId, branchId)).limit(1)
        : Promise.resolve([])
    ]);

    const lotRows = await db
      .select()
      .from(inventoryLots)
      .where(
        and(
          eq(inventoryLots.merchantId, merchantId),
          ...(locRows[0] ? [eq(inventoryLots.locationId, locRows[0].id)] : [])
        )
      )
      .orderBy(asc(inventoryLots.receivedAt));

    const now = new Date();
    const itemByCode = new Map(itemRows.map((i) => [i.itemCode, i]));
    const lotsByCode = new Map<string, Array<typeof lotRows[number]>>();
    for (const l of lotRows) {
      if (
        l.status === 'quarantined' ||
        l.status === 'expired' ||
        (l.expiresAt && l.expiresAt.getTime() <= now.getTime())
      ) {
        continue;
      }
      const arr = lotsByCode.get(l.itemCode) ?? [];
      arr.push(l);
      lotsByCode.set(l.itemCode, arr);
    }

    const resolveUnitCost = async (
      code: string,
      quantity: number
    ): Promise<{ unitCostMicroCents: number; costStatus: InventoryCostStatus }> => {
      const item = itemByCode.get(code);
      const codeLots = lotsByCode.get(code) ?? [];
      const fallbackMicro =
        item?.weightedAvgCostMicroCents ||
        item?.defaultUnitCostMicroCents ||
        codeLots[0]?.unitCostMicroCents ||
        0;
      if (policy.valuationMethod === 'fifo') {
        const res = await estimateFifoCostFromLayers(db, {
          merchantId,
          locationId: locRows[0]?.id,
          itemCode: code,
          quantity,
          fallbackUnitCostMicroCents: fallbackMicro
        });
        return { unitCostMicroCents: res.unitCostMicroCents, costStatus: res.costStatus };
      }
      const wAvg = fallbackMicro;
      const status: InventoryCostStatus =
        item?.costStatus === 'resolved' || wAvg > 0 ? 'resolved' : 'unresolved_opening_cost';
      return { unitCostMicroCents: wAvg, costStatus: status };
    };

    const lines: ProductDirectCostBreakdownDto['lines'] = [];
    const unresolvedItems: string[] = [];

    for (const r of recipeRows) {
      if (r.optionValueId && !selectedOptIds.has(r.optionValueId)) continue;
      const { unitCostMicroCents, costStatus } = await resolveUnitCost(r.ingredientCode, r.quantityPerUnit);
      if (costStatus === 'unresolved_opening_cost') unresolvedItems.push(r.ingredientCode);
      lines.push({
        sourceKind: r.optionValueId ? 'modifier_recipe' : 'base_recipe',
        itemCode: r.ingredientCode,
        itemName: r.ingredientName,
        unit: r.unit as RecipeUnit,
        quantity: r.quantityPerUnit,
        unitCostMicroCents,
        lineCostCents: computeCostCents(r.quantityPerUnit, unitCostMicroCents),
        costStatus
      });
    }

    // Derived packaging cost
    const pkgCode =
      prodRow.categorySlug.includes('bakery') || prodRow.categorySlug.includes('breakfast') || prodRow.categorySlug.includes('sandwich')
        ? 'pastry_bistro_bag'
        : prodRow.temperatureMode === 'iced_only'
          ? 'cold_cup_lid'
          : 'hot_cup_sleeve';
    const pkgItem = itemByCode.get(pkgCode);
    if (pkgItem) {
      const { unitCostMicroCents, costStatus } = await resolveUnitCost(pkgCode, 1);
      if (costStatus === 'unresolved_opening_cost') unresolvedItems.push(pkgCode);
      lines.push({
        sourceKind: 'packaging',
        itemCode: pkgCode,
        itemName: pkgItem.name,
        unit: 'pc',
        quantity: 1,
        unitCostMicroCents,
        lineCostCents: computeCostCents(1, unitCostMicroCents),
        costStatus
      });
    }

    const totalDirectCostCents = lines.reduce((s, l) => s + l.lineCostCents, 0);
    const grossMarginCents = prodRow.basePriceCents - totalDirectCostCents;
    const grossMarginPct =
      prodRow.basePriceCents > 0
        ? Math.round((grossMarginCents / prodRow.basePriceCents) * 1000) / 10
        : null;

    const breakdown: ProductDirectCostBreakdownDto = {
      productId: prodRow.id,
      productName: prodRow.name,
      basePriceCents: prodRow.basePriceCents,
      valuationMethod: policy.valuationMethod,
      valuationPolicyStatus: policy.valuationPolicyStatus,
      totalDirectCostCents,
      grossMarginCents,
      grossMarginPct,
      hasUnresolvedCosts: unresolvedItems.length > 0,
      unresolvedItems: Array.from(new Set(unresolvedItems)),
      costingRelationshipNote:
        'Physical stock is picked by FEFO (earliest eligible expiry first), separate from accounting valuation. Under FIFO, both this estimate and posted consumption draw from the earliest unconsumed receipt layers in arrival order; under Weighted Average, both use the rolling item weighted-average unit cost. Opening costs and final policy remain pending finance signoff.',
      lines
    };
    return { costBreakdown: breakdown };
  });

  // -------------------------------------------------------------------------
  // 5. Expected vs Actual Usage, Batch Yield & Waste Summary Report
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/inventory/reports/usage-and-yield',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.read', 'catalog.read', 'payments.read'],
        branchId
      });
      if (!scoped) return;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }
      const merchantId = scoped.merchant.merchantId;

      const [policy, reqs, allocs, batches, wasteRows] = await Promise.all([
        getOrCreateInventoryPolicy(db, merchantId),
        db
          .select()
          .from(orderInventoryRequirements)
          .where(eq(orderInventoryRequirements.merchantId, merchantId)),
        db
          .select()
          .from(orderInventoryAllocations)
          .where(
            and(
              eq(orderInventoryAllocations.merchantId, merchantId),
              ...(branchId ? [eq(orderInventoryAllocations.branchId, branchId)] : [])
            )
          ),
        db
          .select()
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.merchantId, merchantId),
              ...(branchId ? [eq(inventoryBatches.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(inventoryBatches.producedAt))
          .limit(50),
        db
          .select()
          .from(inventoryWasteRecords)
          .where(
            and(
              eq(inventoryWasteRecords.merchantId, merchantId),
              ...(branchId ? [eq(inventoryWasteRecords.branchId, branchId)] : [])
            )
          )
      ]);

      const orderIdsInScope = new Set(allocs.map((a) => a.orderId));
      const usageMap = new Map<
        string,
        {
          itemCode: string;
          unit: RecipeUnit;
          expectedQuantity: number;
          consumedQuantity: number;
          wastedQuantity: number;
        }
      >();

      for (const r of reqs) {
        if (branchId && !orderIdsInScope.has(r.orderId)) continue;
        const cur = usageMap.get(r.itemCode) ?? {
          itemCode: r.itemCode,
          unit: r.unit,
          expectedQuantity: 0,
          consumedQuantity: 0,
          wastedQuantity: 0
        };
        cur.expectedQuantity = roundQty(cur.expectedQuantity + r.requiredQuantity);
        usageMap.set(r.itemCode, cur);
      }

      for (const a of allocs) {
        const cur = usageMap.get(a.itemCode) ?? {
          itemCode: a.itemCode,
          unit: 'g' as RecipeUnit,
          expectedQuantity: 0,
          consumedQuantity: 0,
          wastedQuantity: 0
        };
        cur.consumedQuantity = roundQty(cur.consumedQuantity + a.consumedQuantity);
        cur.wastedQuantity = roundQty(cur.wastedQuantity + a.wastedQuantity);
        usageMap.set(a.itemCode, cur);
      }

      for (const w of wasteRows) {
        const cur = usageMap.get(w.itemCode);
        if (cur && !w.alreadyDeductedFromStock) {
          cur.wastedQuantity = roundQty(cur.wastedQuantity + w.quantity);
        }
      }

      const wasteSummaryMap = new Map<
        InventoryWasteReason,
        { reason: InventoryWasteReason; recordCount: number; totalQuantity: number; totalCostCents: number }
      >();
      for (const w of wasteRows) {
        const cur = wasteSummaryMap.get(w.reason) ?? {
          reason: w.reason,
          recordCount: 0,
          totalQuantity: 0,
          totalCostCents: 0
        };
        cur.recordCount += 1;
        cur.totalQuantity = roundQty(cur.totalQuantity + w.quantity);
        cur.totalCostCents += w.totalCostCents;
        wasteSummaryMap.set(w.reason, cur);
      }

      const report: UsageAndYieldReportDto = {
        branchId: branchId ?? null,
        valuationMethod: policy.valuationMethod,
        expectedIngredientUsage: Array.from(usageMap.values()).map((u) => ({
          ...u,
          varianceQuantity: roundQty(u.consumedQuantity + u.wastedQuantity - u.expectedQuantity)
        })),
        batchYields: batches.map((b) => ({
          batchNumber: b.batchNumber,
          outputItemCode: b.outputItemCode,
          expectedOutputQuantity: b.expectedOutputQuantity,
          actualOutputQuantity: b.actualOutputQuantity,
          yieldPct: b.yieldPct,
          totalInputCostCents: b.totalInputCostCents
        })),
        wasteSummaryByReason: Array.from(wasteSummaryMap.values())
      };

      return { report };
    }
  );
}
