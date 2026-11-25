import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createPurchaseOrderSchema,
  createStockTransferSchema,
  receivePurchaseOrderSchema,
  receiveStockTransferSchema,
  recordSupplierPriceSchema,
  upsertSupplierSchema,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
  type ReplenishmentSuggestionDto,
  type StockTransferDto,
  type StockTransferStatus,
  type SupplierDto,
  type SupplierPriceHistoryDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  inventoryItems,
  inventoryLocations,
  inventoryLots,
  inventoryMovements,
  inventoryPurchaseOrderLines,
  inventoryPurchaseOrders,
  inventoryPurchaseReceiptLines,
  inventoryPurchaseReceipts,
  inventorySupplierPriceHistory,
  inventorySuppliers,
  inventoryTransferLines,
  inventoryTransfers,
  inventoryWasteRecords
} from '../../db/inventoryProcurementSchema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  computeCostCents,
  computeEffectiveLotStatus,
  consumeFifoCostLayers,
  ensureCentralWarehouseLocation,
  ensureInventoryItem,
  getOrCreateInventoryPolicy,
  mergeExistingLotOnReceipt,
  recomputeItemWeightedAverageCost,
  recordLotMovement,
  roundQty,
  syncBranchIngredientStockProjection
} from './ledger.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';

async function loadPurchaseOrderDto(
  db: Pick<AppDb, 'select'>,
  merchantId: string,
  poId: string
): Promise<PurchaseOrderDto | null> {
  const [po] = await db
    .select()
    .from(inventoryPurchaseOrders)
    .where(and(eq(inventoryPurchaseOrders.id, poId), eq(inventoryPurchaseOrders.merchantId, merchantId)))
    .limit(1);
  if (!po) return null;

  const [[supplier], [loc], lines, receipts] = await Promise.all([
    db.select().from(inventorySuppliers).where(eq(inventorySuppliers.id, po.supplierId)).limit(1),
    db
      .select()
      .from(inventoryLocations)
      .where(eq(inventoryLocations.id, po.destinationLocationId))
      .limit(1),
    db
      .select()
      .from(inventoryPurchaseOrderLines)
      .where(eq(inventoryPurchaseOrderLines.purchaseOrderId, po.id))
      .orderBy(asc(inventoryPurchaseOrderLines.itemCode)),
    db
      .select()
      .from(inventoryPurchaseReceipts)
      .where(eq(inventoryPurchaseReceipts.purchaseOrderId, po.id))
      .orderBy(desc(inventoryPurchaseReceipts.receivedAt))
  ]);

  const receiptIds = receipts.map((r) => r.id);
  const receiptLines =
    receiptIds.length > 0
      ? await db
          .select()
          .from(inventoryPurchaseReceiptLines)
          .where(inArray(inventoryPurchaseReceiptLines.receiptId, receiptIds))
      : [];

  const rLinesByRcpt = new Map<string, typeof receiptLines>();
  for (const rl of receiptLines) {
    const arr = rLinesByRcpt.get(rl.receiptId) ?? [];
    arr.push(rl);
    rLinesByRcpt.set(rl.receiptId, arr);
  }

  return {
    id: po.id,
    merchantId: po.merchantId,
    poNumber: po.poNumber,
    supplierId: po.supplierId,
    supplierName: supplier?.name ?? 'Supplier',
    destinationLocationId: po.destinationLocationId,
    destinationLocationName: loc?.name ?? 'Location',
    branchId: po.branchId,
    status: po.status,
    currency: po.currency.trim() === 'KHR' ? 'KHR' : 'USD',
    subtotalCents: po.subtotalCents,
    notes: po.notes,
    requestedByUserId: po.requestedByUserId,
    approvedByUserId: po.approvedByUserId,
    approvedAt: po.approvedAt?.toISOString() ?? null,
    createdAt: po.createdAt.toISOString(),
    updatedAt: po.updatedAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      purchaseOrderId: l.purchaseOrderId,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemNameSnapshot: l.itemNameSnapshot,
      unit: l.unit,
      orderedQuantity: l.orderedQuantity,
      receivedQuantity: l.receivedQuantity,
      rejectedQuantity: l.rejectedQuantity,
      remainingQuantity: roundQty(Math.max(0, l.orderedQuantity - l.receivedQuantity - l.rejectedQuantity)),
      unitCostMicroCents: l.unitCostMicroCents,
      lineTotalCents: l.lineTotalCents
    })),
    receipts: receipts.map((r) => ({
      id: r.id,
      purchaseOrderId: r.purchaseOrderId,
      receiptNumber: r.receiptNumber,
      idempotencyKey: r.idempotencyKey,
      supplierInvoiceRef: r.supplierInvoiceRef,
      notes: r.notes,
      receivedByUserId: r.receivedByUserId,
      receivedAt: r.receivedAt.toISOString(),
      lines: (rLinesByRcpt.get(r.id) ?? []).map((rl) => ({
        id: rl.id,
        receiptId: rl.receiptId,
        poLineId: rl.poLineId,
        itemCode: rl.itemCode,
        receivedQuantity: rl.receivedQuantity,
        rejectedQuantity: rl.rejectedQuantity,
        qualityStatus: rl.qualityStatus,
        discrepancyReason: rl.discrepancyReason,
        lotNumber: rl.lotNumber,
        lotId: rl.lotId,
        expiresAt: rl.expiresAt?.toISOString() ?? null,
        unitCostMicroCents: rl.unitCostMicroCents
      }))
    }))
  };
}

async function loadStockTransferDto(
  db: Pick<AppDb, 'select'>,
  merchantId: string,
  transferId: string
): Promise<StockTransferDto | null> {
  const [tr] = await db
    .select()
    .from(inventoryTransfers)
    .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.merchantId, merchantId)))
    .limit(1);
  if (!tr) return null;

  const [[srcLoc], [dstLoc], lines] = await Promise.all([
    db.select().from(inventoryLocations).where(eq(inventoryLocations.id, tr.sourceLocationId)).limit(1),
    db
      .select()
      .from(inventoryLocations)
      .where(eq(inventoryLocations.id, tr.destinationLocationId))
      .limit(1),
    db
      .select()
      .from(inventoryTransferLines)
      .where(eq(inventoryTransferLines.transferId, tr.id))
      .orderBy(asc(inventoryTransferLines.itemCode))
  ]);

  return {
    id: tr.id,
    merchantId: tr.merchantId,
    transferNumber: tr.transferNumber,
    sourceLocationId: tr.sourceLocationId,
    sourceLocationName: srcLoc?.name ?? 'Source',
    sourceBranchId: tr.sourceBranchId,
    destinationLocationId: tr.destinationLocationId,
    destinationLocationName: dstLoc?.name ?? 'Destination',
    destinationBranchId: tr.destinationBranchId,
    status: tr.status,
    notes: tr.notes,
    requestedByUserId: tr.requestedByUserId,
    approvedByUserId: tr.approvedByUserId,
    dispatchedByUserId: tr.dispatchedByUserId,
    receivedByUserId: tr.receivedByUserId,
    approvedAt: tr.approvedAt?.toISOString() ?? null,
    dispatchedAt: tr.dispatchedAt?.toISOString() ?? null,
    receivedAt: tr.receivedAt?.toISOString() ?? null,
    createdAt: tr.createdAt.toISOString(),
    updatedAt: tr.updatedAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      transferId: l.transferId,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemNameSnapshot: l.itemNameSnapshot,
      unit: l.unit,
      sourceLotId: l.sourceLotId,
      lotNumberSnapshot: l.lotNumberSnapshot,
      expiresAtSnapshot: l.expiresAtSnapshot?.toISOString() ?? null,
      unitCostMicroCentsSnapshot: l.unitCostMicroCentsSnapshot,
      requestedQuantity: l.requestedQuantity,
      approvedQuantity: l.approvedQuantity,
      dispatchedQuantity: l.dispatchedQuantity,
      inTransitQuantity: l.inTransitQuantity,
      receivedQuantity: l.receivedQuantity,
      discrepancyQuantity: l.discrepancyQuantity,
      discrepancyReason: l.discrepancyReason,
      destinationLotId: l.destinationLotId
    }))
  };
}

export function registerProcurementAndTransferRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub
): void {
  // -------------------------------------------------------------------------
  // 1. Suppliers & Price History
  // -------------------------------------------------------------------------
  fastify.get('/api/staff/inventory/suppliers', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read']
    });
    if (!scoped) return;

    const rows = await db
      .select()
      .from(inventorySuppliers)
      .where(eq(inventorySuppliers.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(inventorySuppliers.name));

    const suppliers: SupplierDto[] = rows.map((s) => ({
      id: s.id,
      merchantId: s.merchantId,
      code: s.code,
      name: s.name,
      contactName: s.contactName,
      email: s.email,
      phone: s.phone,
      address: s.address,
      leadTimeDays: s.leadTimeDays,
      isActive: s.isActive,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString()
    }));
    return { suppliers };
  });

  fastify.post('/api/staff/inventory/suppliers', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.branches.manage', 'catalog.write', 'catalog.availability.toggle']
    });
    if (!scoped) return;
    const body = parseBody(upsertSupplierSchema, request.body);
    const now = new Date();

    const [saved] = await db
      .insert(inventorySuppliers)
      .values({
        merchantId: scoped.merchant.merchantId,
        code: body.code.toUpperCase(),
        name: body.name,
        contactName: body.contactName ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        address: body.address ?? null,
        leadTimeDays: body.leadTimeDays,
        isActive: body.isActive,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [inventorySuppliers.merchantId, inventorySuppliers.code],
        set: {
          name: body.name,
          contactName: body.contactName ?? null,
          email: body.email ?? null,
          phone: body.phone ?? null,
          address: body.address ?? null,
          leadTimeDays: body.leadTimeDays,
          isActive: body.isActive,
          updatedAt: now
        }
      })
      .returning();

    return reply.status(201).send({
      supplier: {
        id: saved!.id,
        merchantId: saved!.merchantId,
        code: saved!.code,
        name: saved!.name,
        contactName: saved!.contactName,
        email: saved!.email,
        phone: saved!.phone,
        address: saved!.address,
        leadTimeDays: saved!.leadTimeDays,
        isActive: saved!.isActive,
        createdAt: saved!.createdAt.toISOString(),
        updatedAt: saved!.updatedAt.toISOString()
      }
    });
  });

  fastify.get<{ Params: { supplierId: string } }>(
    '/api/staff/inventory/suppliers/:supplierId/prices',
    async (request, reply) => {
      const supplierId = parseUuid(request.params.supplierId, 'supplierId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read']
      });
      if (!scoped) return;

      const [supplier] = await db
        .select()
        .from(inventorySuppliers)
        .where(
          and(
            eq(inventorySuppliers.id, supplierId),
            eq(inventorySuppliers.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!supplier) throw notFound('SUPPLIER_NOT_FOUND', 'Supplier not found.');

      const rows = await db
        .select()
        .from(inventorySupplierPriceHistory)
        .where(
          and(
            eq(inventorySupplierPriceHistory.merchantId, scoped.merchant.merchantId),
            eq(inventorySupplierPriceHistory.supplierId, supplierId)
          )
        )
        .orderBy(desc(inventorySupplierPriceHistory.effectiveFrom));

      const items = await db
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.merchantId, scoped.merchant.merchantId));
      const itemMap = new Map(items.map((i) => [i.id, i]));

      const prices: SupplierPriceHistoryDto[] = rows.map((p) => ({
        id: p.id,
        merchantId: p.merchantId,
        supplierId: p.supplierId,
        supplierName: supplier.name,
        itemId: p.itemId,
        itemCode: p.itemCode,
        itemName: itemMap.get(p.itemId)?.name ?? p.itemCode,
        unit: p.unit,
        unitCostMicroCents: p.unitCostMicroCents,
        currency: p.currency.trim() === 'KHR' ? 'KHR' : 'USD',
        minOrderQty: p.minOrderQty,
        effectiveFrom: p.effectiveFrom.toISOString(),
        sourcePoId: p.sourcePoId,
        createdAt: p.createdAt.toISOString()
      }));

      return { supplier, prices };
    }
  );

  fastify.post<{ Params: { supplierId: string } }>(
    '/api/staff/inventory/suppliers/:supplierId/prices',
    async (request, reply) => {
      const supplierId = parseUuid(request.params.supplierId, 'supplierId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.write', 'catalog.availability.toggle']
      });
      if (!scoped) return;
      const body = parseBody(recordSupplierPriceSchema, request.body);
      const merchantId = scoped.merchant.merchantId;

      const [supplier] = await db
        .select()
        .from(inventorySuppliers)
        .where(and(eq(inventorySuppliers.id, supplierId), eq(inventorySuppliers.merchantId, merchantId)))
        .limit(1);
      if (!supplier) throw notFound('SUPPLIER_NOT_FOUND', 'Supplier not found.');

      const item = await ensureInventoryItem(db, merchantId, {
        itemCode: body.itemCode,
        unit: body.unit,
        unitCostMicroCents: body.unitCostMicroCents
      });

      const [created] = await db
        .insert(inventorySupplierPriceHistory)
        .values({
          merchantId,
          supplierId: supplier.id,
          itemId: item.id,
          itemCode: item.itemCode,
          unit: body.unit,
          unitCostMicroCents: body.unitCostMicroCents,
          currency: body.currency,
          minOrderQty: body.minOrderQty,
          recordedByUserId: scoped.staff.staffUserId
        })
        .returning();

      return reply.status(201).send({
        price: {
          id: created!.id,
          merchantId: created!.merchantId,
          supplierId: created!.supplierId,
          supplierName: supplier.name,
          itemId: created!.itemId,
          itemCode: created!.itemCode,
          itemName: item.name,
          unit: created!.unit,
          unitCostMicroCents: created!.unitCostMicroCents,
          currency: created!.currency.trim() === 'KHR' ? 'KHR' : 'USD',
          minOrderQty: created!.minOrderQty,
          effectiveFrom: created!.effectiveFrom.toISOString(),
          sourcePoId: created!.sourcePoId,
          createdAt: created!.createdAt.toISOString()
        }
      });
    }
  );

  // -------------------------------------------------------------------------
  // 2. Low-Stock & Replenishment Suggestions (Staff Review Only — No Auto-Order)
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; locationId?: string } }>(
    '/api/staff/inventory/replenishment-suggestions',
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

      const merchantId = scoped.merchant.merchantId;
      const now = new Date();
      const [locations, items, lots, transfers, transferLines, prices, suppliers] = await Promise.all([
        db.select().from(inventoryLocations).where(eq(inventoryLocations.merchantId, merchantId)),
        db.select().from(inventoryItems).where(eq(inventoryItems.merchantId, merchantId)),
        db.select().from(inventoryLots).where(eq(inventoryLots.merchantId, merchantId)),
        db
          .select()
          .from(inventoryTransfers)
          .where(
            and(
              eq(inventoryTransfers.merchantId, merchantId),
              inArray(inventoryTransfers.status, ['in_transit', 'partially_received'])
            )
          ),
        db.select().from(inventoryTransferLines).where(eq(inventoryTransferLines.merchantId, merchantId)),
        db
          .select()
          .from(inventorySupplierPriceHistory)
          .where(eq(inventorySupplierPriceHistory.merchantId, merchantId))
          .orderBy(desc(inventorySupplierPriceHistory.effectiveFrom)),
        db.select().from(inventorySuppliers).where(eq(inventorySuppliers.merchantId, merchantId))
      ]);

      const supplierNameById = new Map(suppliers.map((s) => [s.id, s.name]));
      const latestPriceByItemId = new Map<string, typeof prices[number]>();
      for (const p of prices) {
        if (!latestPriceByItemId.has(p.itemId)) latestPriceByItemId.set(p.itemId, p);
      }

      const activeTransferDstById = new Map(transfers.map((t) => [t.id, t.destinationLocationId]));
      const inTransitByLocItem = new Map<string, number>();
      for (const tl of transferLines) {
        const dstLocId = activeTransferDstById.get(tl.transferId);
        if (!dstLocId || tl.inTransitQuantity <= 0) continue;
        const key = `${dstLocId}:${tl.itemCode}`;
        inTransitByLocItem.set(key, roundQty((inTransitByLocItem.get(key) ?? 0) + tl.inTransitQuantity));
      }

      const targetLocations = locations.filter((l) => {
        if (locationId && l.id !== locationId) return false;
        if (branchId && l.branchId !== branchId) return false;
        if (
          scoped.access.branchScopeMode === 'selected_branches' &&
          l.branchId &&
          !scoped.access.allowedBranchIds.includes(l.branchId)
        ) {
          return false;
        }
        return l.isActive;
      });

      const suggestions: ReplenishmentSuggestionDto[] = [];
      for (const loc of targetLocations) {
        for (const item of items) {
          if (item.reorderPoint <= 0 && item.parLevel <= 0) continue;
          const locLots = lots.filter((l) => l.locationId === loc.id && l.itemId === item.id);
          let onHand = 0;
          let reserved = 0;
          for (const l of locLots) {
            reserved += l.quantityReserved;
            const expired = l.expiresAt !== null && l.expiresAt.getTime() <= now.getTime();
            if (l.status === 'available' && !expired) {
              onHand += l.quantityOnHand;
            }
          }
          const available = roundQty(Math.max(0, onHand - reserved));
          const inTransit = inTransitByLocItem.get(`${loc.id}:${item.itemCode}`) ?? 0;
          const projected = roundQty(available + inTransit);

          if (projected <= item.reorderPoint) {
            const targetPar = Math.max(item.parLevel, item.reorderPoint);
            const suggestedQty = roundQty(Math.max(0, targetPar - projected));
            if (suggestedQty > 0) {
              const lp = latestPriceByItemId.get(item.id);
              suggestions.push({
                locationId: loc.id,
                branchId: loc.branchId,
                locationName: loc.name,
                itemId: item.id,
                itemCode: item.itemCode,
                itemName: item.name,
                itemType: item.itemType,
                unit: item.baseUnit,
                onHandQuantity: roundQty(onHand),
                reservedQuantity: roundQty(reserved),
                availableQuantity: available,
                inTransitQuantity: inTransit,
                reorderPoint: item.reorderPoint,
                parLevel: item.parLevel,
                suggestedOrderQuantity: suggestedQty,
                preferredSupplierId: lp?.supplierId ?? null,
                preferredSupplierName: lp ? (supplierNameById.get(lp.supplierId) ?? null) : null,
                lastUnitCostMicroCents: lp?.unitCostMicroCents ?? null
              });
            }
          }
        }
      }

      return { suggestions };
    }
  );

  // -------------------------------------------------------------------------
  // 3. Purchase Orders, Approval & Partial Receiving
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; status?: PurchaseOrderStatus } }>(
    '/api/staff/inventory/purchase-orders',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;

      const rows = await db
        .select({ id: inventoryPurchaseOrders.id, branchId: inventoryPurchaseOrders.branchId })
        .from(inventoryPurchaseOrders)
        .where(
          and(
            eq(inventoryPurchaseOrders.merchantId, scoped.merchant.merchantId),
            ...(branchId ? [eq(inventoryPurchaseOrders.branchId, branchId)] : []),
            ...(request.query.status ? [eq(inventoryPurchaseOrders.status, request.query.status)] : [])
          )
        )
        .orderBy(desc(inventoryPurchaseOrders.createdAt))
        .limit(50);

      const visibleIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? rows
              .filter(
                (r) => r.branchId === null || scoped.access.allowedBranchIds.includes(r.branchId)
              )
              .map((r) => r.id)
          : rows.map((r) => r.id);

      const list = await Promise.all(
        visibleIds.map((id) => loadPurchaseOrderDto(db, scoped.merchant.merchantId, id))
      );
      return { purchaseOrders: list.filter((p): p is PurchaseOrderDto => Boolean(p)) };
    }
  );

  fastify.post('/api/staff/inventory/purchase-orders', async (request, reply) => {
    const body = parseBody(createPurchaseOrderSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.manage', 'catalog.write'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (body.branchId && !canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const merchantId = scoped.merchant.merchantId;
    const poId = await db.transaction(async (tx) => {
      const [supplier] = await tx
        .select()
        .from(inventorySuppliers)
        .where(and(eq(inventorySuppliers.id, body.supplierId), eq(inventorySuppliers.merchantId, merchantId)))
        .limit(1);
      if (!supplier) throw notFound('SUPPLIER_NOT_FOUND', 'Supplier not found.');

      let destLoc: typeof inventoryLocations.$inferSelect | undefined;
      if (body.destinationLocationId) {
        const [found] = await tx
          .select()
          .from(inventoryLocations)
          .where(
            and(
              eq(inventoryLocations.id, body.destinationLocationId),
              eq(inventoryLocations.merchantId, merchantId)
            )
          )
          .limit(1);
        destLoc = found;
      } else if (body.branchId) {
        const [found] = await tx
          .select()
          .from(inventoryLocations)
          .where(eq(inventoryLocations.branchId, body.branchId))
          .limit(1);
        destLoc = found;
      } else {
        destLoc = await ensureCentralWarehouseLocation(tx, merchantId);
      }
      if (!destLoc) throw notFound('LOCATION_NOT_FOUND', 'Destination inventory location not found.');
      if (destLoc.branchId && !canAccessBranch(scoped.access, destLoc.branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      let subtotalCents = 0;
      const preparedLines: Array<{
        itemId: string;
        itemCode: string;
        itemName: string;
        unit: typeof inventoryItems.$inferSelect['baseUnit'];
        orderedQuantity: number;
        unitCostMicroCents: number;
        lineTotalCents: number;
      }> = [];

      for (const line of body.lines) {
        const item = await ensureInventoryItem(tx, merchantId, {
          itemCode: line.itemCode,
          itemName: line.itemName,
          itemType: line.itemType,
          unit: line.unit,
          unitCostMicroCents: line.unitCostMicroCents
        });
        const lineTotal = computeCostCents(line.orderedQuantity, line.unitCostMicroCents);
        subtotalCents += lineTotal;
        preparedLines.push({
          itemId: item.id,
          itemCode: item.itemCode,
          itemName: line.itemName ?? item.name,
          unit: line.unit ?? item.baseUnit,
          orderedQuantity: line.orderedQuantity,
          unitCostMicroCents: line.unitCostMicroCents,
          lineTotalCents: lineTotal
        });
      }

      const poNumber = `PO-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const [createdPo] = await tx
        .insert(inventoryPurchaseOrders)
        .values({
          merchantId,
          poNumber,
          supplierId: supplier.id,
          destinationLocationId: destLoc.id,
          branchId: destLoc.branchId,
          status: 'draft',
          currency: body.currency,
          subtotalCents,
          notes: body.notes ?? null,
          requestedByUserId: scoped.staff.staffUserId
        })
        .returning();

      await tx.insert(inventoryPurchaseOrderLines).values(
        preparedLines.map((l) => ({
          merchantId,
          purchaseOrderId: createdPo!.id,
          itemId: l.itemId,
          itemCode: l.itemCode,
          itemNameSnapshot: l.itemName,
          unit: l.unit,
          orderedQuantity: l.orderedQuantity,
          unitCostMicroCents: l.unitCostMicroCents,
          lineTotalCents: l.lineTotalCents
        }))
      );

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId,
        branchId: destLoc.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'inventory.po.created',
        targetType: 'purchase_order',
        targetId: createdPo!.id,
        metadata: { poNumber, subtotalCents }
      });

      return createdPo!.id;
    });

    const purchaseOrder = await loadPurchaseOrderDto(db, merchantId, poId);
    return reply.status(201).send({ purchaseOrder });
  });

  fastify.post<{ Params: { poId: string } }>(
    '/api/staff/inventory/purchase-orders/:poId/submit',
    async (request, reply) => {
      const poId = parseUuid(request.params.poId, 'poId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'merchant.branches.manage', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [po] = await db
        .select()
        .from(inventoryPurchaseOrders)
        .where(and(eq(inventoryPurchaseOrders.id, poId), eq(inventoryPurchaseOrders.merchantId, merchantId)))
        .limit(1);
      if (!po) throw notFound('PO_NOT_FOUND', 'Purchase order not found.');
      if (po.branchId && !canAccessBranch(scoped.access, po.branchId)) {
        throw notFound('PO_NOT_FOUND', 'Purchase order is outside your authorized scope.');
      }
      if (po.status !== 'draft') {
        throw conflict('PO_INVALID_STATE', `Purchase order ${po.poNumber} is already ${po.status}.`);
      }

      await db
        .update(inventoryPurchaseOrders)
        .set({ status: 'submitted', updatedAt: new Date() })
        .where(eq(inventoryPurchaseOrders.id, po.id));

      return { purchaseOrder: await loadPurchaseOrderDto(db, merchantId, po.id) };
    }
  );

  fastify.post<{ Params: { poId: string } }>(
    '/api/staff/inventory/purchase-orders/:poId/approve',
    async (request, reply) => {
      const poId = parseUuid(request.params.poId, 'poId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.write', 'payments.correct']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      const [po] = await db
        .select()
        .from(inventoryPurchaseOrders)
        .where(and(eq(inventoryPurchaseOrders.id, poId), eq(inventoryPurchaseOrders.merchantId, merchantId)))
        .limit(1);
      if (!po) throw notFound('PO_NOT_FOUND', 'Purchase order not found.');
      if (po.branchId && !canAccessBranch(scoped.access, po.branchId)) {
        throw notFound('PO_NOT_FOUND', 'Purchase order is outside your authorized scope.');
      }
      if (po.status !== 'draft' && po.status !== 'submitted') {
        throw conflict('PO_INVALID_STATE', `Purchase order ${po.poNumber} cannot be approved from ${po.status}.`);
      }

      await db
        .update(inventoryPurchaseOrders)
        .set({
          status: 'approved',
          approvedByUserId: scoped.staff.staffUserId,
          approvedAt: now,
          updatedAt: now
        })
        .where(eq(inventoryPurchaseOrders.id, po.id));

      await recordAuditLog(db, {
        merchantId,
        branchId: po.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'inventory.po.approved',
        targetType: 'purchase_order',
        targetId: po.id,
        metadata: { poNumber: po.poNumber }
      });

      return { purchaseOrder: await loadPurchaseOrderDto(db, merchantId, po.id) };
    }
  );

  fastify.post<{ Params: { poId: string } }>(
    '/api/staff/inventory/purchase-orders/:poId/receive',
    async (request, reply) => {
      const poId = parseUuid(request.params.poId, 'poId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'merchant.branches.manage', 'merchant.branches.overrides']
      });
      if (!scoped) return;
      const body = parseBody(receivePurchaseOrderSchema, request.body);
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      const txRes = await db.transaction(async (tx) => {
        const [po] = await tx
          .select()
          .from(inventoryPurchaseOrders)
          .where(and(eq(inventoryPurchaseOrders.id, poId), eq(inventoryPurchaseOrders.merchantId, merchantId)))
          .for('update')
          .limit(1);

        if (!po) throw notFound('PO_NOT_FOUND', 'Purchase order not found.');
        if (po.branchId && !canAccessBranch(scoped.access, po.branchId)) {
          throw notFound('PO_NOT_FOUND', 'Purchase order is outside your authorized branch scope.');
        }

        const [existingRcpt] = await tx
          .select()
          .from(inventoryPurchaseReceipts)
          .where(
            and(
              eq(inventoryPurchaseReceipts.purchaseOrderId, po.id),
              eq(inventoryPurchaseReceipts.idempotencyKey, body.idempotencyKey)
            )
          )
          .limit(1);

        if (existingRcpt) {
          return { idempotentReplay: true, receiptId: existingRcpt.id };
        }

        if (po.status !== 'approved' && po.status !== 'partially_received') {
          throw conflict(
            'PO_NOT_RECEIVABLE',
            `Purchase order ${po.poNumber} must be approved before receiving (currently ${po.status}).`
          );
        }

        const poLines = await tx
          .select()
          .from(inventoryPurchaseOrderLines)
          .where(eq(inventoryPurchaseOrderLines.purchaseOrderId, po.id))
          .for('update');
        const lineById = new Map(poLines.map((l) => [l.id, l]));
        const policy = await getOrCreateInventoryPolicy(tx, merchantId);

        const receiptNumber = `RCV-${po.poNumber}-${Date.now().toString().slice(-5)}`;
        const [receipt] = await tx
          .insert(inventoryPurchaseReceipts)
          .values({
            merchantId,
            purchaseOrderId: po.id,
            receiptNumber,
            idempotencyKey: body.idempotencyKey,
            supplierInvoiceRef: body.supplierInvoiceRef ?? null,
            notes: body.notes ?? null,
            receivedByUserId: scoped.staff.staffUserId,
            receivedAt: now
          })
          .returning();

        for (const reqLine of body.lines) {
          const poLine = lineById.get(reqLine.poLineId);
          if (!poLine) {
            throw badRequest('PO_LINE_NOT_FOUND', `PO line ${reqLine.poLineId} does not belong to this PO.`);
          }
          const alreadyHandled = roundQty(poLine.receivedQuantity + poLine.rejectedQuantity);
          const remaining = roundQty(poLine.orderedQuantity - alreadyHandled);
          const incomingTotal = roundQty(reqLine.receivedQuantity + reqLine.rejectedQuantity);

          if (incomingTotal > remaining + 1e-6) {
            throw conflict(
              'OVER_RECEIVE_NOT_ALLOWED',
              `Cannot receive/reject ${incomingTotal} ${poLine.unit} of ${poLine.itemCode}; only ${remaining} ${poLine.unit} remaining on ${po.poNumber}.`
            );
          }

          const effectiveCost = reqLine.unitCostMicroCents ?? poLine.unitCostMicroCents;
          const expiresAt = reqLine.expiresAt ? new Date(reqLine.expiresAt) : null;
          let createdLotId: string | null = null;

          if (reqLine.receivedQuantity > 1e-6 && reqLine.qualityStatus !== 'rejected') {
            const lotStatus = reqLine.qualityStatus === 'quarantined' ? 'quarantined' : 'available';
            const [existingLot] = await tx
              .select()
              .from(inventoryLots)
              .where(
                and(
                  eq(inventoryLots.locationId, po.destinationLocationId),
                  eq(inventoryLots.itemId, poLine.itemId),
                  eq(inventoryLots.lotNumber, reqLine.lotNumber)
                )
              )
              .for('update')
              .limit(1);

            let lotRow: typeof inventoryLots.$inferSelect;
            if (existingLot) {
              const merged = mergeExistingLotOnReceipt(existingLot, {
                status: lotStatus,
                expiresAt,
                now
              });
              const nextOnHand = roundQty(existingLot.quantityOnHand + reqLine.receivedQuantity);
              const [upd] = await tx
                .update(inventoryLots)
                .set({
                  quantityOnHand: nextOnHand,
                  initialQuantity: roundQty(existingLot.initialQuantity + reqLine.receivedQuantity),
                  status: merged.status,
                  expiresAt: merged.expiresAt,
                  unitCostMicroCents: effectiveCost,
                  costStatus: 'resolved',
                  updatedAt: now
                })
                .where(eq(inventoryLots.id, existingLot.id))
                .returning();
              lotRow = upd!;
            } else {
              const [ins] = await tx
                .insert(inventoryLots)
                .values({
                  merchantId,
                  locationId: po.destinationLocationId,
                  branchId: po.branchId,
                  itemId: poLine.itemId,
                  itemCode: poLine.itemCode,
                  lotNumber: reqLine.lotNumber,
                  sourceType: 'purchase_order',
                  sourceReferenceId: po.id,
                  receivedAt: now,
                  expiresAt,
                  status: lotStatus,
                  initialQuantity: reqLine.receivedQuantity,
                  quantityOnHand: reqLine.receivedQuantity,
                  quantityReserved: 0,
                  unitCostMicroCents: effectiveCost,
                  costStatus: 'resolved',
                  notes: reqLine.discrepancyReason ?? null,
                  createdByUserId: scoped.staff.staffUserId
                })
                .returning();
              lotRow = ins!;
            }
            createdLotId = lotRow.id;

            await recordLotMovement(tx, {
              merchantId,
              locationId: po.destinationLocationId,
              branchId: po.branchId,
              itemId: poLine.itemId,
              itemCode: poLine.itemCode,
              lotId: lotRow.id,
              movementType: 'purchase_receipt',
              quantityDelta: reqLine.receivedQuantity,
              reservedDelta: 0,
              resultingOnHand: lotRow.quantityOnHand,
              resultingReserved: lotRow.quantityReserved,
              unitCostMicroCents: effectiveCost,
              valuationMethod: policy.valuationMethod,
              referenceType: 'purchase_receipt',
              referenceId: receipt!.id,
              idempotencyKey: `po-rcpt:${receipt!.id}:${poLine.id}`,
              reason: `PO ${po.poNumber} receipt (${reqLine.qualityStatus})`,
              actorUserId: scoped.staff.staffUserId
            });

            await recomputeItemWeightedAverageCost(tx, merchantId, poLine.itemId);

            // Append supplier price history
            await tx.insert(inventorySupplierPriceHistory).values({
              merchantId,
              supplierId: po.supplierId,
              itemId: poLine.itemId,
              itemCode: poLine.itemCode,
              unit: poLine.unit,
              unitCostMicroCents: effectiveCost,
              currency: po.currency,
              minOrderQty: 1,
              effectiveFrom: now,
              recordedByUserId: scoped.staff.staffUserId,
              sourcePoId: po.id
            });
          }

          if (reqLine.rejectedQuantity > 1e-6) {
            await tx.insert(inventoryWasteRecords).values({
              merchantId,
              locationId: po.destinationLocationId,
              branchId: po.branchId,
              itemId: poLine.itemId,
              itemCode: poLine.itemCode,
              itemName: poLine.itemNameSnapshot,
              lotId: createdLotId,
              reason: 'damaged',
              quantity: reqLine.rejectedQuantity,
              unit: poLine.unit,
              unitCostMicroCents: effectiveCost,
              totalCostCents: computeCostCents(reqLine.rejectedQuantity, effectiveCost),
              alreadyDeductedFromStock: true,
              notes: reqLine.discrepancyReason ?? `Rejected on PO ${po.poNumber} receipt`,
              actorUserId: scoped.staff.staffUserId
            });
          }

          await tx.insert(inventoryPurchaseReceiptLines).values({
            merchantId,
            receiptId: receipt!.id,
            poLineId: poLine.id,
            itemCode: poLine.itemCode,
            receivedQuantity: reqLine.receivedQuantity,
            rejectedQuantity: reqLine.rejectedQuantity,
            qualityStatus: reqLine.qualityStatus,
            discrepancyReason: reqLine.discrepancyReason ?? null,
            lotNumber: reqLine.lotNumber,
            lotId: createdLotId,
            expiresAt,
            unitCostMicroCents: effectiveCost
          });

          const nextRec = roundQty(poLine.receivedQuantity + reqLine.receivedQuantity);
          const nextRej = roundQty(poLine.rejectedQuantity + reqLine.rejectedQuantity);
          await tx
            .update(inventoryPurchaseOrderLines)
            .set({ receivedQuantity: nextRec, rejectedQuantity: nextRej })
            .where(eq(inventoryPurchaseOrderLines.id, poLine.id));
          poLine.receivedQuantity = nextRec;
          poLine.rejectedQuantity = nextRej;

          if (po.branchId) {
            await syncBranchIngredientStockProjection(tx, {
              merchantId,
              branchId: po.branchId,
              itemCode: poLine.itemCode,
              itemName: poLine.itemNameSnapshot,
              unit: poLine.unit,
              forceTrackingEnabled: true,
              now
            });
          }
        }

        const allFullyHandled = poLines.every(
          (l) => roundQty(l.receivedQuantity + l.rejectedQuantity) >= l.orderedQuantity - 1e-6
        );
        await tx
          .update(inventoryPurchaseOrders)
          .set({
            status: allFullyHandled ? 'received' : 'partially_received',
            updatedAt: now
          })
          .where(eq(inventoryPurchaseOrders.id, po.id));

        return { idempotentReplay: false, receiptId: receipt!.id };
      });

      const purchaseOrder = await loadPurchaseOrderDto(db, merchantId, poId);
      if (!txRes.idempotentReplay && purchaseOrder?.branchId) {
        realtimeHub?.publishBranchAvailability({
          merchantId,
          branchId: purchaseOrder.branchId,
          reason: 'inventory.po_received'
        });
      }
      return reply
        .status(txRes.idempotentReplay ? 200 : 201)
        .send({ purchaseOrder, idempotentReplay: txRes.idempotentReplay });
    }
  );

  // -------------------------------------------------------------------------
  // 4. Warehouse & Branch Transfers (Request, Approve, Dispatch, Partial Receive)
  // -------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string; status?: StockTransferStatus } }>(
    '/api/staff/inventory/transfers',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.read', 'catalog.availability.toggle', 'orders.read'],
        branchId
      });
      if (!scoped) return;

      const rows = await db
        .select()
        .from(inventoryTransfers)
        .where(
          and(
            eq(inventoryTransfers.merchantId, scoped.merchant.merchantId),
            ...(request.query.status ? [eq(inventoryTransfers.status, request.query.status)] : [])
          )
        )
        .orderBy(desc(inventoryTransfers.createdAt))
        .limit(50);

      const visible = rows.filter((r) => {
        if (branchId && r.sourceBranchId !== branchId && r.destinationBranchId !== branchId) {
          return false;
        }
        if (scoped.access.branchScopeMode === 'selected_branches') {
          const srcOk = !r.sourceBranchId || scoped.access.allowedBranchIds.includes(r.sourceBranchId);
          const dstOk =
            !r.destinationBranchId || scoped.access.allowedBranchIds.includes(r.destinationBranchId);
          return srcOk || dstOk;
        }
        return true;
      });

      const list = await Promise.all(
        visible.map((r) => loadStockTransferDto(db, scoped.merchant.merchantId, r.id))
      );
      return { transfers: list.filter((t): t is StockTransferDto => Boolean(t)) };
    }
  );

  fastify.post('/api/staff/inventory/transfers', async (request, reply) => {
    const body = parseBody(createStockTransferSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.manage', 'merchant.branches.overrides']
    });
    if (!scoped) return;
    if (body.sourceLocationId === body.destinationLocationId) {
      throw badRequest('SAME_TRANSFER_LOCATION', 'Source and destination locations must differ.');
    }

    const merchantId = scoped.merchant.merchantId;
    const transferId = await db.transaction(async (tx) => {
      const [srcLoc] = await tx
        .select()
        .from(inventoryLocations)
        .where(and(eq(inventoryLocations.id, body.sourceLocationId), eq(inventoryLocations.merchantId, merchantId)))
        .limit(1);
      const [dstLoc] = await tx
        .select()
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.id, body.destinationLocationId),
            eq(inventoryLocations.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!srcLoc || !dstLoc) {
        throw notFound('LOCATION_NOT_FOUND', 'Transfer source or destination location not found.');
      }

      if (
        dstLoc.branchId &&
        !canAccessBranch(scoped.access, dstLoc.branchId) &&
        (!srcLoc.branchId || !canAccessBranch(scoped.access, srcLoc.branchId))
      ) {
        throw notFound('LOCATION_NOT_FOUND', 'Location is outside your authorized branch scope.');
      }

      const transferNumber = `TRF-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const [created] = await tx
        .insert(inventoryTransfers)
        .values({
          merchantId,
          transferNumber,
          sourceLocationId: srcLoc.id,
          sourceBranchId: srcLoc.branchId,
          destinationLocationId: dstLoc.id,
          destinationBranchId: dstLoc.branchId,
          status: 'requested',
          notes: body.notes ?? null,
          requestedByUserId: scoped.staff.staffUserId
        })
        .returning();

      for (const line of body.lines) {
        const [lot] = await tx
          .select()
          .from(inventoryLots)
          .where(
            and(
              eq(inventoryLots.id, line.sourceLotId),
              eq(inventoryLots.locationId, srcLoc.id),
              eq(inventoryLots.merchantId, merchantId)
            )
          )
          .limit(1);
        if (!lot) {
          throw notFound('LOT_NOT_FOUND', `Source lot ${line.sourceLotId} was not found at ${srcLoc.name}.`);
        }
        const effLotStatus = computeEffectiveLotStatus(lot);
        if (effLotStatus !== 'available') {
          throw conflict(
            'SOURCE_LOT_INELIGIBLE',
            `Source lot ${lot.lotNumber} is ${effLotStatus} and cannot be requested for transfer.`
          );
        }
        const [item] = await tx
          .select()
          .from(inventoryItems)
          .where(eq(inventoryItems.id, lot.itemId))
          .limit(1);

        await tx.insert(inventoryTransferLines).values({
          merchantId,
          transferId: created!.id,
          itemId: lot.itemId,
          itemCode: lot.itemCode,
          itemNameSnapshot: item?.name ?? lot.itemCode,
          unit: item?.baseUnit ?? 'g',
          sourceLotId: lot.id,
          lotNumberSnapshot: lot.lotNumber,
          expiresAtSnapshot: lot.expiresAt,
          unitCostMicroCentsSnapshot: lot.unitCostMicroCents,
          requestedQuantity: line.requestedQuantity,
          approvedQuantity: line.requestedQuantity
        });
      }

      return created!.id;
    });

    return reply.status(201).send({ transfer: await loadStockTransferDto(db, merchantId, transferId) });
  });

  fastify.post<{ Params: { transferId: string } }>(
    '/api/staff/inventory/transfers/:transferId/approve',
    async (request, reply) => {
      const transferId = parseUuid(request.params.transferId, 'transferId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.write', 'payments.correct']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      const [tr] = await db
        .select()
        .from(inventoryTransfers)
        .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.merchantId, merchantId)))
        .limit(1);
      if (!tr) throw notFound('TRANSFER_NOT_FOUND', 'Transfer not found.');
      if (tr.status !== 'requested') {
        throw conflict('TRANSFER_INVALID_STATE', `Transfer ${tr.transferNumber} cannot be approved from ${tr.status}.`);
      }

      await db
        .update(inventoryTransfers)
        .set({
          status: 'approved',
          approvedByUserId: scoped.staff.staffUserId,
          approvedAt: now,
          updatedAt: now
        })
        .where(eq(inventoryTransfers.id, tr.id));

      return { transfer: await loadStockTransferDto(db, merchantId, tr.id) };
    }
  );

  fastify.post<{ Params: { transferId: string } }>(
    '/api/staff/inventory/transfers/:transferId/dispatch',
    async (request, reply) => {
      const transferId = parseUuid(request.params.transferId, 'transferId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'catalog.availability.toggle', 'merchant.branches.overrides']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      await db.transaction(async (tx) => {
        const [tr] = await tx
          .select()
          .from(inventoryTransfers)
          .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!tr) throw notFound('TRANSFER_NOT_FOUND', 'Transfer not found.');
        if (tr.sourceBranchId && !canAccessBranch(scoped.access, tr.sourceBranchId)) {
          throw notFound('TRANSFER_NOT_FOUND', 'Source branch is outside your authorized scope.');
        }
        if (tr.status !== 'approved') {
          throw conflict(
            'TRANSFER_INVALID_STATE',
            `Transfer ${tr.transferNumber} must be approved before dispatch (currently ${tr.status}).`
          );
        }

        const lines = await tx
          .select()
          .from(inventoryTransferLines)
          .where(eq(inventoryTransferLines.transferId, tr.id))
          .orderBy(asc(inventoryTransferLines.itemCode))
          .for('update');
        const policy = await getOrCreateInventoryPolicy(tx, merchantId);

        for (const line of lines) {
          const [srcLot] = await tx
            .select()
            .from(inventoryLots)
            .where(eq(inventoryLots.id, line.sourceLotId))
            .for('update')
            .limit(1);
          if (!srcLot) throw notFound('LOT_NOT_FOUND', 'Source lot not found.');

          const effStatus = computeEffectiveLotStatus(srcLot, now);
          const avail = roundQty(srcLot.quantityOnHand - srcLot.quantityReserved);
          const qtyToDispatch = line.approvedQuantity > 0 ? line.approvedQuantity : line.requestedQuantity;
          if (effStatus !== 'available') {
            throw conflict(
              'SOURCE_LOT_INELIGIBLE',
              `Source lot ${srcLot.lotNumber} is ${effStatus} and cannot be dispatched.`
            );
          }
          if (avail < qtyToDispatch - 1e-6) {
            throw conflict(
              'INSUFFICIENT_SOURCE_STOCK',
              `Source lot ${srcLot.lotNumber} only has ${avail} available for transfer dispatch.`
            );
          }

          const dispatchIdemKey = `trf-dispatch:${tr.id}:${line.id}`;
          const fifoDispatch = await consumeFifoCostLayers(tx, {
            merchantId,
            locationId: tr.sourceLocationId,
            itemCode: line.itemCode,
            quantity: qtyToDispatch,
            fallbackUnitCostMicroCents: srcLot.unitCostMicroCents,
            idempotencyKey: `fifo:${dispatchIdemKey}`,
            now
          });
          const dispatchedUnitCost =
            policy.valuationMethod === 'fifo'
              ? fifoDispatch.unitCostMicroCents
              : srcLot.unitCostMicroCents || fifoDispatch.unitCostMicroCents;

          const nextOnHand = roundQty(srcLot.quantityOnHand - qtyToDispatch);
          await tx
            .update(inventoryLots)
            .set({
              quantityOnHand: nextOnHand,
              status: nextOnHand <= 1e-6 ? 'depleted' : srcLot.status,
              updatedAt: now
            })
            .where(eq(inventoryLots.id, srcLot.id));

          await tx
            .update(inventoryTransferLines)
            .set({
              dispatchedQuantity: qtyToDispatch,
              inTransitQuantity: qtyToDispatch,
              expiresAtSnapshot: srcLot.expiresAt,
              unitCostMicroCentsSnapshot: dispatchedUnitCost
            })
            .where(eq(inventoryTransferLines.id, line.id));

          await recordLotMovement(tx, {
            merchantId,
            locationId: tr.sourceLocationId,
            branchId: tr.sourceBranchId,
            itemId: line.itemId,
            itemCode: line.itemCode,
            lotId: srcLot.id,
            movementType: 'transfer_dispatch',
            quantityDelta: -qtyToDispatch,
            reservedDelta: 0,
            resultingOnHand: nextOnHand,
            resultingReserved: srcLot.quantityReserved,
            unitCostMicroCents: dispatchedUnitCost,
            ...(policy.valuationMethod === 'fifo'
              ? { totalCostCentsOverride: fifoDispatch.totalCostCents }
              : {}),
            valuationMethod: policy.valuationMethod,
            referenceType: 'stock_transfer',
            referenceId: tr.id,
            idempotencyKey: dispatchIdemKey,
            costLayerAlreadyPosted: true,
            costLayerConsumptionIds: fifoDispatch.consumptionIds,
            reason: `Dispatched transfer ${tr.transferNumber} to ${tr.destinationLocationId}`,
            actorUserId: scoped.staff.staffUserId
          });

          if (tr.sourceBranchId) {
            await syncBranchIngredientStockProjection(tx, {
              merchantId,
              branchId: tr.sourceBranchId,
              itemCode: line.itemCode,
              now
            });
          }
        }

        await tx
          .update(inventoryTransfers)
          .set({
            status: 'in_transit',
            dispatchedByUserId: scoped.staff.staffUserId,
            dispatchedAt: now,
            updatedAt: now
          })
          .where(eq(inventoryTransfers.id, tr.id));
      });

      const transfer = await loadStockTransferDto(db, merchantId, transferId);
      if (transfer?.sourceBranchId) {
        realtimeHub?.publishBranchAvailability({
          merchantId,
          branchId: transfer.sourceBranchId,
          reason: 'inventory.transfer_dispatched'
        });
      }
      return { transfer };
    }
  );

  fastify.post<{ Params: { transferId: string } }>(
    '/api/staff/inventory/transfers/:transferId/receive',
    async (request, reply) => {
      const transferId = parseUuid(request.params.transferId, 'transferId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'merchant.branches.overrides', 'merchant.branches.manage', 'orders.fulfill']
      });
      if (!scoped) return;
      const body = parseBody(receiveStockTransferSchema, request.body);
      const merchantId = scoped.merchant.merchantId;
      const now = new Date();

      const txRes = await db.transaction(async (tx) => {
        const [tr] = await tx
          .select()
          .from(inventoryTransfers)
          .where(and(eq(inventoryTransfers.id, transferId), eq(inventoryTransfers.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!tr) throw notFound('TRANSFER_NOT_FOUND', 'Transfer not found.');

        if (tr.destinationBranchId && !canAccessBranch(scoped.access, tr.destinationBranchId)) {
          throw notFound(
            'LOCATION_NOT_FOUND',
            'Destination branch is outside your authorized branch scope.'
          );
        }

        // Check idempotency across transfer receipt movements
        const [priorMove] = await tx
          .select({ id: inventoryMovements.id })
          .from(inventoryMovements)
          .where(
            and(
              eq(inventoryMovements.merchantId, merchantId),
              eq(inventoryMovements.idempotencyKey, `trf-rcpt:${tr.id}:${body.idempotencyKey}:${body.lines[0]!.transferLineId}`)
            )
          )
          .limit(1);
        if (priorMove) {
          return { idempotentReplay: true };
        }

        if (tr.status !== 'in_transit' && tr.status !== 'partially_received') {
          throw conflict(
            'TRANSFER_NOT_RECEIVABLE',
            `Transfer ${tr.transferNumber} is ${tr.status} and cannot receive stock.`
          );
        }

        const lines = await tx
          .select()
          .from(inventoryTransferLines)
          .where(eq(inventoryTransferLines.transferId, tr.id))
          .for('update');
        const lineById = new Map(lines.map((l) => [l.id, l]));
        const policy = await getOrCreateInventoryPolicy(tx, merchantId);

        for (const reqLine of body.lines) {
          const tLine = lineById.get(reqLine.transferLineId);
          if (!tLine) throw badRequest('TRANSFER_LINE_NOT_FOUND', 'Transfer line not found.');
          const totalHandled = roundQty(reqLine.receivedQuantity + reqLine.discrepancyQuantity);
          if (totalHandled > tLine.inTransitQuantity + 1e-6) {
            throw conflict(
              'OVER_RECEIVE_NOT_ALLOWED',
              `Cannot receive/claim ${totalHandled} ${tLine.unit}; only ${tLine.inTransitQuantity} in transit.`
            );
          }

          let destLotId = tLine.destinationLotId;
          if (reqLine.receivedQuantity > 1e-6) {
            const [existingDstLot] = await tx
              .select()
              .from(inventoryLots)
              .where(
                and(
                  eq(inventoryLots.locationId, tr.destinationLocationId),
                  eq(inventoryLots.itemId, tLine.itemId),
                  eq(inventoryLots.lotNumber, tLine.lotNumberSnapshot)
                )
              )
              .for('update')
              .limit(1);

            let dstLot: typeof inventoryLots.$inferSelect;
            if (existingDstLot) {
              const merged = mergeExistingLotOnReceipt(existingDstLot, {
                status: 'available',
                expiresAt: tLine.expiresAtSnapshot,
                now
              });
              const nextOnHand = roundQty(existingDstLot.quantityOnHand + reqLine.receivedQuantity);
              const [upd] = await tx
                .update(inventoryLots)
                .set({
                  quantityOnHand: nextOnHand,
                  initialQuantity: roundQty(existingDstLot.initialQuantity + reqLine.receivedQuantity),
                  status: merged.status,
                  expiresAt: merged.expiresAt,
                  updatedAt: now
                })
                .where(eq(inventoryLots.id, existingDstLot.id))
                .returning();
              dstLot = upd!;
            } else {
              const [ins] = await tx
                .insert(inventoryLots)
                .values({
                  merchantId,
                  locationId: tr.destinationLocationId,
                  branchId: tr.destinationBranchId,
                  itemId: tLine.itemId,
                  itemCode: tLine.itemCode,
                  lotNumber: tLine.lotNumberSnapshot,
                  sourceType: 'transfer',
                  sourceReferenceId: tr.id,
                  receivedAt: now,
                  expiresAt: tLine.expiresAtSnapshot,
                  status: 'available',
                  initialQuantity: reqLine.receivedQuantity,
                  quantityOnHand: reqLine.receivedQuantity,
                  quantityReserved: 0,
                  unitCostMicroCents: tLine.unitCostMicroCentsSnapshot,
                  costStatus: tLine.unitCostMicroCentsSnapshot > 0 ? 'resolved' : 'unresolved_opening_cost',
                  createdByUserId: scoped.staff.staffUserId
                })
                .returning();
              dstLot = ins!;
            }
            destLotId = dstLot.id;

            await recordLotMovement(tx, {
              merchantId,
              locationId: tr.destinationLocationId,
              branchId: tr.destinationBranchId,
              itemId: tLine.itemId,
              itemCode: tLine.itemCode,
              lotId: dstLot.id,
              movementType: 'transfer_receive',
              quantityDelta: reqLine.receivedQuantity,
              reservedDelta: 0,
              resultingOnHand: dstLot.quantityOnHand,
              resultingReserved: dstLot.quantityReserved,
              unitCostMicroCents: tLine.unitCostMicroCentsSnapshot,
              valuationMethod: policy.valuationMethod,
              referenceType: 'stock_transfer',
              referenceId: tr.id,
              idempotencyKey: `trf-rcpt:${tr.id}:${body.idempotencyKey}:${tLine.id}`,
              reason: `Received transfer ${tr.transferNumber} (lot ${tLine.lotNumberSnapshot})`,
              actorUserId: scoped.staff.staffUserId
            });
          }

          if (reqLine.discrepancyQuantity > 1e-6) {
            await tx.insert(inventoryWasteRecords).values({
              merchantId,
              locationId: tr.destinationLocationId,
              branchId: tr.destinationBranchId,
              itemId: tLine.itemId,
              itemCode: tLine.itemCode,
              itemName: tLine.itemNameSnapshot,
              lotId: tLine.sourceLotId,
              reason: 'transit_discrepancy',
              quantity: reqLine.discrepancyQuantity,
              unit: tLine.unit,
              unitCostMicroCents: tLine.unitCostMicroCentsSnapshot,
              totalCostCents: computeCostCents(reqLine.discrepancyQuantity, tLine.unitCostMicroCentsSnapshot),
              alreadyDeductedFromStock: true,
              notes: reqLine.discrepancyReason ?? `Transit discrepancy on ${tr.transferNumber}`,
              actorUserId: scoped.staff.staffUserId
            });
          }

          const nextInTransit = roundQty(tLine.inTransitQuantity - totalHandled);
          const nextRec = roundQty(tLine.receivedQuantity + reqLine.receivedQuantity);
          const nextDisc = roundQty(tLine.discrepancyQuantity + reqLine.discrepancyQuantity);
          await tx
            .update(inventoryTransferLines)
            .set({
              inTransitQuantity: nextInTransit,
              receivedQuantity: nextRec,
              discrepancyQuantity: nextDisc,
              discrepancyReason: reqLine.discrepancyReason ?? tLine.discrepancyReason,
              destinationLotId: destLotId
            })
            .where(eq(inventoryTransferLines.id, tLine.id));
          tLine.inTransitQuantity = nextInTransit;
          tLine.receivedQuantity = nextRec;
          tLine.discrepancyQuantity = nextDisc;

          if (tr.destinationBranchId) {
            await syncBranchIngredientStockProjection(tx, {
              merchantId,
              branchId: tr.destinationBranchId,
              itemCode: tLine.itemCode,
              itemName: tLine.itemNameSnapshot,
              unit: tLine.unit,
              forceTrackingEnabled: true,
              now
            });
          }
        }

        const allArrived = lines.every((l) => l.inTransitQuantity <= 1e-6);
        await tx
          .update(inventoryTransfers)
          .set({
            status: allArrived ? 'received' : 'partially_received',
            receivedByUserId: scoped.staff.staffUserId,
            receivedAt: now,
            updatedAt: now
          })
          .where(eq(inventoryTransfers.id, tr.id));

        return { idempotentReplay: false };
      });

      const transfer = await loadStockTransferDto(db, merchantId, transferId);
      if (!txRes.idempotentReplay && transfer?.destinationBranchId) {
        realtimeHub?.publishBranchAvailability({
          merchantId,
          branchId: transfer.destinationBranchId,
          reason: 'inventory.transfer_received'
        });
      }
      return {
        transfer,
        idempotentReplay: txRes.idempotentReplay
      };
    }
  );
}
