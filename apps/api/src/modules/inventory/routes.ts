import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  expireAbandonedUnpaidOrdersSchema,
  receiveManualInventoryLotSchema,
  updateInventoryLotStatusSchema,
  updateInventoryPolicySchema,
  upsertInventoryItemSchema
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  inventoryItems,
  inventoryLocations,
  inventoryLots,
  merchantInventoryPolicies
} from '../../db/inventoryProcurementSchema.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { pickupLocations } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound, unauthorized } from '../../lib/errors.js';
import {
  isInlineImageProxyUrl,
  resolveIngredientImagePath,
  toCacheableImageUrl
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { recordSchedulerRun } from '../ops/diagnostics.js';
import {
  computeEffectiveLotStatus,
  consumeFifoCostLayers,
  countAbandonedUnpaidOrdersDryRun,
  ensureBranchStockroomLocation,
  ensureCentralWarehouseLocation,
  ensureInventoryItem,
  expireAbandonedUnpaidOrders,
  getOrCreateInventoryPolicy,
  mergeExistingLotOnReceipt,
  reconcileLocationInventory,
  recomputeItemWeightedAverageCost,
  recordLotMovement,
  roundQty,
  syncBranchIngredientStockProjection
} from './ledger.js';
import { registerProcurementAndTransferRoutes } from './procurement.js';
import { registerCostingWasteAndBatchRoutes } from './costingAndBatch.js';
import { registerEquipmentTelemetryRoutes } from './equipment.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import { resolveRuntimeAutomationSecrets } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';

export function registerDomain4InventoryRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  // 1. Merchant Inventory & Telemetry Policy
  fastify.get('/api/staff/inventory/policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'catalog.read', 'orders.read']
    });
    if (!scoped) return;
    const policy = await getOrCreateInventoryPolicy(db, scoped.merchant.merchantId);
    return { policy };
  });

  fastify.put('/api/staff/inventory/policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.branches.manage', 'merchant.settings.write', 'catalog.write']
    });
    if (!scoped) return;
    const body = parseBody(updateInventoryPolicySchema, request.body);
    const now = new Date();
    const merchantId = scoped.merchant.merchantId;

    await getOrCreateInventoryPolicy(db, merchantId);
    await db
      .update(merchantInventoryPolicies)
      .set({
        ...(body.valuationMethod !== undefined ? { valuationMethod: body.valuationMethod } : {}),
        ...(body.valuationPolicyStatus !== undefined
          ? { valuationPolicyStatus: body.valuationPolicyStatus }
          : {}),
        ...(body.unpaidOrderExpiryMinutes !== undefined
          ? { unpaidOrderExpiryMinutes: body.unpaidOrderExpiryMinutes }
          : {}),
        ...(body.defaultTelemetryStaleSeconds !== undefined
          ? { defaultTelemetryStaleSeconds: body.defaultTelemetryStaleSeconds }
          : {}),
        ...(body.failClosedOnStaleTelemetry !== undefined
          ? { failClosedOnStaleTelemetry: body.failClosedOnStaleTelemetry }
          : {}),
        updatedByUserId: scoped.staff.staffUserId,
        updatedAt: now
      })
      .where(eq(merchantInventoryPolicies.merchantId, merchantId));

    const policy = await getOrCreateInventoryPolicy(db, merchantId);
    return { policy };
  });

  // 2. Locations (Central Warehouse + Branch Stockrooms) & Items
  fastify.get('/api/staff/inventory/locations', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'catalog.read', 'orders.read']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    await ensureCentralWarehouseLocation(db, merchantId);
    const branchRows = await db
      .select({ id: pickupLocations.id })
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, merchantId));
    for (const b of branchRows) {
      if (scoped.access.branchScopeMode !== 'selected_branches' || scoped.access.allowedBranchIds.includes(b.id)) {
        await ensureBranchStockroomLocation(db, merchantId, b.id);
      }
    }
    const rows = await db
      .select()
      .from(inventoryLocations)
      .where(eq(inventoryLocations.merchantId, merchantId))
      .orderBy(asc(inventoryLocations.locationType), asc(inventoryLocations.name));

    const filtered =
      scoped.access.branchScopeMode === 'selected_branches'
        ? rows.filter(
            (r) =>
              r.locationType === 'central_warehouse' ||
              (r.branchId !== null && scoped.access.allowedBranchIds.includes(r.branchId))
          )
        : rows;

    return {
      locations: filtered.map((l) => ({
        id: l.id,
        merchantId: l.merchantId,
        branchId: l.branchId,
        locationCode: l.locationCode,
        name: l.name,
        locationType: l.locationType,
        isActive: l.isActive,
        createdAt: l.createdAt.toISOString(),
        updatedAt: l.updatedAt.toISOString()
      }))
    };
  });

  fastify.get<{ Params: { locationId: string } }>(
    '/api/staff/inventory/locations/:locationId/lots',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'catalog.read', 'orders.read']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const locationId = parseUuid(request.params.locationId, 'locationId');

      const [loc] = await db
        .select()
        .from(inventoryLocations)
        .where(and(eq(inventoryLocations.id, locationId), eq(inventoryLocations.merchantId, merchantId)))
        .limit(1);
      if (!loc) {
        throw notFound('INVENTORY_LOCATION_NOT_FOUND', 'Inventory location not found.');
      }
      if (loc.branchId !== null && !canAccessBranch(scoped.access, loc.branchId)) {
        throw unauthorized('BRANCH_SCOPE_FORBIDDEN', 'Staff member cannot view lots for this branch.');
      }

      const [items, lots] = await Promise.all([
        db
          .select()
          .from(inventoryItems)
          .where(eq(inventoryItems.merchantId, merchantId)),
        db
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.merchantId, merchantId),
              eq(inventoryLots.locationId, locationId)
            )
          )
          .orderBy(asc(inventoryLots.expiresAt), asc(inventoryLots.receivedAt))
      ]);

      const itemById = new Map(items.map((i) => [i.id, i]));
      const now = new Date();
      return {
        location: {
          id: loc.id,
          merchantId: loc.merchantId,
          branchId: loc.branchId,
          locationCode: loc.locationCode,
          name: loc.name,
          locationType: loc.locationType,
          isActive: loc.isActive,
          createdAt: loc.createdAt.toISOString(),
          updatedAt: loc.updatedAt.toISOString()
        },
        lots: lots.map((l) => {
          const item = itemById.get(l.itemId);
          const effectiveStatus = computeEffectiveLotStatus(l, now);
          const availableQuantity =
            effectiveStatus === 'available'
              ? roundQty(Math.max(0, l.quantityOnHand - l.quantityReserved))
              : 0;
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
            costStatus: l.costStatus,
            notes: l.notes,
            createdAt: l.createdAt.toISOString(),
            updatedAt: l.updatedAt.toISOString()
          };
        })
      };
    }
  );

  fastify.get('/api/staff/inventory/items', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'catalog.read', 'orders.read']
    });
    if (!scoped) return;

    const rows = await db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(inventoryItems.itemType), asc(inventoryItems.name));

    return {
      items: rows.map((i) => ({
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
        costStatus: i.costStatus,
        imagePath: toCacheableImageUrl(i.imagePath ?? null, 'ingredient', i.id, i.updatedAt),
        notes: i.notes ?? '',
        allergenTags: i.allergenTagsJson ?? [],
        isLotTracked: i.isLotTracked,
        isActive: i.isActive,
        updatedAt: i.updatedAt.toISOString()
      }))
    };
  });

  fastify.put('/api/staff/inventory/items', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'catalog.availability.toggle', 'merchant.branches.manage']
    });
    if (!scoped) return;
    const body = parseBody(upsertInventoryItemSchema, request.body);
    const now = new Date();
    const merchantId = scoped.merchant.merchantId;
    const resolvedImagePath =
      body.imagePath !== undefined && !isInlineImageProxyUrl(body.imagePath)
        ? await resolveIngredientImagePath(env, {
            merchantId,
            itemCode: body.itemCode,
            imagePath: body.imagePath,
            skipUpload: env.NODE_ENV === 'test'
          })
        : undefined;

    const [saved] = await db
      .insert(inventoryItems)
      .values({
        merchantId,
        itemCode: body.itemCode,
        name: body.name,
        nameKh: body.nameKh ?? null,
        itemType: body.itemType,
        baseUnit: body.baseUnit,
        reorderPoint: body.reorderPoint,
        parLevel: body.parLevel,
        defaultUnitCostMicroCents: body.defaultUnitCostMicroCents ?? 0,
        weightedAvgCostMicroCents: body.defaultUnitCostMicroCents ?? 0,
        costStatus:
          body.defaultUnitCostMicroCents && body.defaultUnitCostMicroCents > 0
            ? 'resolved'
            : 'unresolved_opening_cost',
        ...(resolvedImagePath !== undefined ? { imagePath: resolvedImagePath } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.allergenTags !== undefined ? { allergenTagsJson: body.allergenTags } : {}),
        isLotTracked: body.isLotTracked,
        isActive: body.isActive,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [inventoryItems.merchantId, inventoryItems.itemCode],
        set: {
          name: body.name,
          nameKh: body.nameKh ?? null,
          itemType: body.itemType,
          baseUnit: body.baseUnit,
          reorderPoint: body.reorderPoint,
          parLevel: body.parLevel,
          ...(body.defaultUnitCostMicroCents !== undefined
            ? {
                defaultUnitCostMicroCents: body.defaultUnitCostMicroCents,
                ...(body.defaultUnitCostMicroCents > 0 ? { costStatus: 'resolved' } : {})
              }
            : {}),
          ...(resolvedImagePath !== undefined ? { imagePath: resolvedImagePath } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.allergenTags !== undefined ? { allergenTagsJson: body.allergenTags } : {}),
          isLotTracked: body.isLotTracked,
          isActive: body.isActive,
          updatedAt: now
        }
      })
      .returning();

    return {
      item: {
        id: saved!.id,
        merchantId: saved!.merchantId,
        itemCode: saved!.itemCode,
        name: saved!.name,
        nameKh: saved!.nameKh,
        itemType: saved!.itemType,
        baseUnit: saved!.baseUnit,
        reorderPoint: saved!.reorderPoint,
        parLevel: saved!.parLevel,
        defaultUnitCostMicroCents: saved!.defaultUnitCostMicroCents,
        weightedAvgCostMicroCents: saved!.weightedAvgCostMicroCents,
        costStatus: saved!.costStatus,
        imagePath: toCacheableImageUrl(saved!.imagePath ?? null, 'ingredient', saved!.id, saved!.updatedAt),
        notes: saved!.notes ?? '',
        allergenTags: saved!.allergenTagsJson ?? [],
        isLotTracked: saved!.isLotTracked,
        isActive: saved!.isActive,
        updatedAt: saved!.updatedAt.toISOString()
      }
    };
  });

  // 3. Lots Receipt & Status / Quarantine / Authorized Adjustment
  fastify.post('/api/staff/inventory/lots/receive', async (request, reply) => {
    const body = parseBody(receiveManualInventoryLotSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (body.branchId && !canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const merchantId = scoped.merchant.merchantId;
    const now = new Date();
    const policy = await getOrCreateInventoryPolicy(db, merchantId);

    const lotResult = await db.transaction(async (tx) => {
      let location;
      if (body.locationId) {
        const [found] = await tx
          .select()
          .from(inventoryLocations)
          .where(
            and(
              eq(inventoryLocations.id, body.locationId),
              eq(inventoryLocations.merchantId, merchantId)
            )
          )
          .limit(1);
        if (!found) throw notFound('LOCATION_NOT_FOUND', 'Inventory location not found.');
        if (found.branchId && !canAccessBranch(scoped.access, found.branchId)) {
          throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
        }
        location = found;
      } else if (body.branchId) {
        location = await ensureBranchStockroomLocation(tx, merchantId, body.branchId);
      } else {
        location = await ensureCentralWarehouseLocation(tx, merchantId);
      }

      const item = await ensureInventoryItem(tx, merchantId, {
        itemCode: body.itemCode,
        itemName: body.itemName,
        itemType: body.itemType,
        unit: body.unit,
        unitCostMicroCents: body.unitCostMicroCents
      });

      const unitCost = body.unitCostMicroCents ?? item.defaultUnitCostMicroCents;
      const costStatus =
        body.unitCostMicroCents !== undefined || unitCost > 0
          ? 'resolved'
          : 'unresolved_opening_cost';

      const [existingLot] = await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.locationId, location.id),
            eq(inventoryLots.itemId, item.id),
            eq(inventoryLots.lotNumber, body.lotNumber)
          )
        )
        .for('update')
        .limit(1);

      const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
      const manufacturedAt = body.manufacturedAt ? new Date(body.manufacturedAt) : null;
      const idemKey =
        body.idempotencyKey ??
        `manual-lot:${location.id}:${item.id}:${body.lotNumber}:${now.getTime()}`;

      let lotRow: typeof inventoryLots.$inferSelect;
      if (existingLot) {
        const merged = mergeExistingLotOnReceipt(existingLot, {
          status: body.status,
          expiresAt,
          now
        });
        const nextOnHand = roundQty(existingLot.quantityOnHand + body.quantity);
        const [updated] = await tx
          .update(inventoryLots)
          .set({
            quantityOnHand: nextOnHand,
            initialQuantity: roundQty(existingLot.initialQuantity + body.quantity),
            status: merged.status,
            expiresAt: merged.expiresAt,
            ...(unitCost > 0 ? { unitCostMicroCents: unitCost, costStatus } : {}),
            notes: body.notes ?? existingLot.notes,
            updatedAt: now
          })
          .where(eq(inventoryLots.id, existingLot.id))
          .returning();
        lotRow = updated!;
      } else {
        const [created] = await tx
          .insert(inventoryLots)
          .values({
            merchantId,
            locationId: location.id,
            branchId: location.branchId,
            itemId: item.id,
            itemCode: item.itemCode,
            lotNumber: body.lotNumber,
            sourceType: 'manual_receipt',
            receivedAt: now,
            manufacturedAt,
            expiresAt,
            status: body.status,
            initialQuantity: body.quantity,
            quantityOnHand: body.quantity,
            quantityReserved: 0,
            unitCostMicroCents: unitCost,
            costStatus,
            notes: body.notes ?? null,
            createdByUserId: scoped.staff.staffUserId
          })
          .returning();
        lotRow = created!;
      }

      const insertedMove = await recordLotMovement(tx, {
        merchantId,
        locationId: location.id,
        branchId: location.branchId,
        itemId: item.id,
        itemCode: item.itemCode,
        lotId: lotRow.id,
        movementType: 'purchase_receipt',
        quantityDelta: body.quantity,
        reservedDelta: 0,
        resultingOnHand: lotRow.quantityOnHand,
        resultingReserved: lotRow.quantityReserved,
        unitCostMicroCents: lotRow.unitCostMicroCents,
        valuationMethod: policy.valuationMethod,
        referenceType: 'manual_lot_receipt',
        referenceId: lotRow.id,
        idempotencyKey: idemKey,
        reason: body.notes ?? `Received lot ${body.lotNumber}`,
        actorUserId: scoped.staff.staffUserId
      });

      if (!insertedMove && existingLot) {
        // Idempotent replay: rollback additive change if same idempotencyKey already applied
        throw conflict('DUPLICATE_RECEIPT_REQUEST', 'Lot receipt with this idempotencyKey was already recorded.');
      }

      await recomputeItemWeightedAverageCost(tx, merchantId, item.id);

      if (location.branchId) {
        await syncBranchIngredientStockProjection(tx, {
          merchantId,
          branchId: location.branchId,
          itemCode: item.itemCode,
          itemName: item.name,
          unit: item.baseUnit,
          forceTrackingEnabled: true,
          now
        });
      }

      return { lotRow, item };
    });

    if (lotResult.lotRow.branchId) {
      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: lotResult.lotRow.branchId,
        reason: 'inventory.lot_received',
        updatedAt: lotResult.lotRow.updatedAt.toISOString()
      });
    }

    const eff = computeEffectiveLotStatus(lotResult.lotRow, now);
    return reply.status(201).send({
      lot: {
        id: lotResult.lotRow.id,
        merchantId: lotResult.lotRow.merchantId,
        locationId: lotResult.lotRow.locationId,
        branchId: lotResult.lotRow.branchId,
        itemId: lotResult.lotRow.itemId,
        itemCode: lotResult.lotRow.itemCode,
        itemName: lotResult.item.name,
        unit: lotResult.item.baseUnit,
        lotNumber: lotResult.lotRow.lotNumber,
        sourceType: lotResult.lotRow.sourceType,
        sourceReferenceId: lotResult.lotRow.sourceReferenceId,
        receivedAt: lotResult.lotRow.receivedAt.toISOString(),
        manufacturedAt: lotResult.lotRow.manufacturedAt?.toISOString() ?? null,
        expiresAt: lotResult.lotRow.expiresAt?.toISOString() ?? null,
        status: lotResult.lotRow.status,
        effectiveStatus: eff,
        initialQuantity: lotResult.lotRow.initialQuantity,
        quantityOnHand: lotResult.lotRow.quantityOnHand,
        quantityReserved: lotResult.lotRow.quantityReserved,
        availableQuantity:
          eff === 'available'
            ? roundQty(Math.max(0, lotResult.lotRow.quantityOnHand - lotResult.lotRow.quantityReserved))
            : 0,
        unitCostMicroCents: lotResult.lotRow.unitCostMicroCents,
        costStatus: lotResult.lotRow.costStatus,
        notes: lotResult.lotRow.notes,
        createdAt: lotResult.lotRow.createdAt.toISOString(),
        updatedAt: lotResult.lotRow.updatedAt.toISOString()
      }
    });
  });

  fastify.patch<{ Params: { lotId: string } }>(
    '/api/staff/inventory/lots/:lotId/status',
    async (request, reply) => {
      const lotId = parseUuid(request.params.lotId, 'lotId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.availability.toggle', 'payments.correct']
      });
      if (!scoped) return;
      const body = parseBody(updateInventoryLotStatusSchema, request.body);
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();
      const policy = await getOrCreateInventoryPolicy(db, merchantId);

      const updated = await db.transaction(async (tx) => {
        const [lot] = await tx
          .select()
          .from(inventoryLots)
          .where(and(eq(inventoryLots.id, lotId), eq(inventoryLots.merchantId, merchantId)))
          .for('update')
          .limit(1);

        if (!lot) throw notFound('LOT_NOT_FOUND', 'Inventory lot not found.');
        if (lot.branchId && !canAccessBranch(scoped.access, lot.branchId)) {
          throw notFound('LOT_NOT_FOUND', 'Lot is outside your authorized branch scope.');
        }

        const adj = body.quantityAdjustment ?? 0;
        const nextOnHand = roundQty(lot.quantityOnHand + adj);
        if (nextOnHand < lot.quantityReserved - 1e-6) {
          throw conflict(
            'LOT_RESERVED_CONFLICT',
            `Cannot reduce lot ${lot.lotNumber} below reserved quantity (${lot.quantityReserved}).`
          );
        }

        const [saved] = await tx
          .update(inventoryLots)
          .set({
            status: body.status,
            quantityOnHand: Math.max(0, nextOnHand),
            notes: body.reason,
            updatedAt: now
          })
          .where(eq(inventoryLots.id, lot.id))
          .returning();

        if (Math.abs(adj) > 1e-6) {
          const adjIdemKey = `lot-adj:${lot.id}:${now.getTime()}`;
          let movementUnitCost = saved!.unitCostMicroCents;
          let totalCostCentsOverride: number | undefined;
          let costLayerConsumptionIds: string[] | undefined;
          let costLayerAlreadyPosted = false;

          if (adj < -1e-6) {
            const fifoDraw = await consumeFifoCostLayers(tx, {
              merchantId,
              locationId: lot.locationId,
              itemCode: lot.itemCode,
              quantity: Math.abs(adj),
              fallbackUnitCostMicroCents: saved!.unitCostMicroCents,
              idempotencyKey: `fifo:${adjIdemKey}`,
              now
            });
            costLayerConsumptionIds = fifoDraw.consumptionIds;
            costLayerAlreadyPosted = true;
            if (policy.valuationMethod === 'fifo') {
              movementUnitCost = fifoDraw.unitCostMicroCents;
              totalCostCentsOverride = fifoDraw.totalCostCents;
            }
          }

          await recordLotMovement(tx, {
            merchantId,
            locationId: lot.locationId,
            branchId: lot.branchId,
            itemId: lot.itemId,
            itemCode: lot.itemCode,
            lotId: lot.id,
            movementType: 'manual_adjustment',
            quantityDelta: adj,
            reservedDelta: 0,
            resultingOnHand: saved!.quantityOnHand,
            resultingReserved: saved!.quantityReserved,
            unitCostMicroCents: movementUnitCost,
            ...(totalCostCentsOverride !== undefined ? { totalCostCentsOverride } : {}),
            valuationMethod: policy.valuationMethod,
            referenceType: 'lot_status_adjustment',
            referenceId: lot.id,
            idempotencyKey: adjIdemKey,
            ...(costLayerAlreadyPosted ? { costLayerAlreadyPosted: true, costLayerConsumptionIds } : {}),
            reason: body.reason,
            actorUserId: scoped.staff.staffUserId
          });
        }

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId,
          branchId: lot.branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'inventory.lot.status_updated',
          targetType: 'inventory_lot',
          targetId: lot.id,
          metadata: { status: body.status, quantityAdjustment: adj, reason: body.reason }
        });

        if (lot.branchId) {
          await syncBranchIngredientStockProjection(tx, {
            merchantId,
            branchId: lot.branchId,
            itemCode: lot.itemCode,
            now
          });
        }

        return saved!;
      });

      if (updated.branchId) {
        realtimeHub?.publishBranchAvailability({
          merchantId,
          branchId: updated.branchId,
          reason: 'inventory.lot_status_updated',
          updatedAt: updated.updatedAt.toISOString()
        });
      }

      const eff = computeEffectiveLotStatus(updated, now);
      return {
        lot: {
          id: updated.id,
          merchantId: updated.merchantId,
          locationId: updated.locationId,
          branchId: updated.branchId,
          itemId: updated.itemId,
          itemCode: updated.itemCode,
          lotNumber: updated.lotNumber,
          status: updated.status,
          effectiveStatus: eff,
          quantityOnHand: updated.quantityOnHand,
          quantityReserved: updated.quantityReserved,
          availableQuantity:
            eff === 'available'
              ? roundQty(Math.max(0, updated.quantityOnHand - updated.quantityReserved))
              : 0,
          expiresAt: updated.expiresAt?.toISOString() ?? null,
          updatedAt: updated.updatedAt.toISOString()
        }
      };
    }
  );

  // 4. Expire Abandoned Unpaid Orders & Release Reserved Stock
  fastify.post('/api/staff/orders/expire-abandoned-unpaid', async (request, reply) => {
    const body = parseBody(expireAbandonedUnpaidOrdersSchema, request.body ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['orders.cancel', 'orders.fulfill', 'catalog.availability.toggle'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (body.branchId && !canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const allowedBranchIds =
      scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds
        : undefined;

    const res = await db.transaction(async (tx) =>
      expireAbandonedUnpaidOrders(tx, {
        merchantId: scoped.merchant.merchantId,
        branchId: body.branchId,
        allowedBranchIds,
        limit: body.limit,
        actorUserId: scoped.staff.staffUserId
      })
    );

    for (const sweptBranchId of res.expiredBranchIds) {
      realtimeHub?.publishBranchAvailability({
        merchantId: scoped.merchant.merchantId,
        branchId: sweptBranchId,
        reason: 'order.unpaid_expired'
      });
    }

    return {
      expiredCount: res.expiredOrderIds.length,
      expiredOrderIds: res.expiredOrderIds,
      expiredOrderNumbers: res.expiredOrderNumbers
    };
  });

  // 4b. Scheduled / Idle-Branch Bounded Unpaid-Order Expiry Cron Endpoint (CRON_SECRET authenticated)
  const handleScheduledUnpaidExpiry = async (request: {
    headers: Record<string, string | string[] | undefined>;
    query?: unknown;
    body?: unknown;
  }) => {
    const autoSecrets = await resolveRuntimeAutomationSecrets(integrationResolver, env);
    const expectedSecret = autoSecrets.cronSecret;
    if (!expectedSecret) {
      throw conflict('CRON_SECRET_NOT_CONFIGURED', 'CRON_SECRET is not configured for scheduled unpaid-order cleanup.');
    }
    const authHeader =
      typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken =
      typeof request.headers['x-cron-secret'] === 'string' ? request.headers['x-cron-secret'].trim() : '';
    const provided = bearerToken || headerToken;
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      !provided ||
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw unauthorized('INVALID_CRON_SECRET', 'Invalid or missing cron authorization secret.');
    }

    const q = (request.query ?? {}) as { branchId?: string; limit?: string; dryRun?: string };
    const b = (request.body ?? {}) as { branchId?: string; limit?: number; dryRun?: boolean };
    const rawBranchId = b.branchId ?? q.branchId;
    const branchId = rawBranchId ? parseUuid(rawBranchId, 'branchId') : undefined;
    const rawLimit = b.limit ?? (q.limit !== undefined ? Number(q.limit) : undefined);
    const limit = Math.min(Math.max(1, Number.isFinite(rawLimit) ? Number(rawLimit) : 25), 100);
    const dryRun = b.dryRun ?? (q.dryRun === 'true' || q.dryRun === '1');

    if (dryRun) {
      const dry = await countAbandonedUnpaidOrdersDryRun(db, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId,
        limit
      });
      return {
        ok: true,
        dryRun: true,
        eligibleCount: dry.candidateOrderIds.length,
        expiredCount: 0,
        candidateOrderIds: dry.candidateOrderIds,
        candidateOrderNumbers: dry.candidateOrderNumbers,
        hasMore: dry.hasMore
      };
    }

    const runSummary = await recordSchedulerRun(db, 'expire_unpaid_orders', async () => {
      const res = await db.transaction(async (tx) =>
        expireAbandonedUnpaidOrders(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          branchId,
          limit,
          actorUserId: null
        })
      );
      const remaining = await countAbandonedUnpaidOrdersDryRun(db, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId,
        limit: 1
      });
      return {
        res,
        remaining,
        processedCount: res.expiredOrderIds.length
      };
    });

    for (const sweptBranchId of runSummary.res.expiredBranchIds) {
      realtimeHub?.publishBranchAvailability({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: sweptBranchId,
        reason: 'order.unpaid_expired'
      });
    }

    return {
      ok: true,
      dryRun: false,
      expiredCount: runSummary.res.expiredOrderIds.length,
      expiredOrderIds: runSummary.res.expiredOrderIds,
      expiredOrderNumbers: runSummary.res.expiredOrderNumbers,
      hasMore: runSummary.remaining.candidateOrderIds.length > 0
    };
  };

  fastify.post('/api/internal/cron/expire-unpaid-orders', async (request) =>
    handleScheduledUnpaidExpiry(request)
  );
  fastify.get('/api/internal/cron/expire-unpaid-orders', async (request) =>
    handleScheduledUnpaidExpiry(request)
  );

  // 5. Ledger vs Balance Reconciliation
  fastify.get<{ Querystring: { branchId?: string; locationId?: string } }>(
    '/api/staff/inventory/reports/reconciliation',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const locationId = request.query.locationId
        ? parseUuid(request.query.locationId, 'locationId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.read', 'catalog.availability.toggle', 'payments.read'],
        branchId
      });
      if (!scoped) return;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const report = await reconcileLocationInventory(db, {
        merchantId: scoped.merchant.merchantId,
        branchId,
        locationId
      });
      return { reconciliation: report };
    }
  );

  registerProcurementAndTransferRoutes(fastify, db, env, betterAuth, realtimeHub);
  registerCostingWasteAndBatchRoutes(fastify, db, env, betterAuth, realtimeHub);
  registerEquipmentTelemetryRoutes(fastify, db, env, betterAuth, integrationResolver);
}
