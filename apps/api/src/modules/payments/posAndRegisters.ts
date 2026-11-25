import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  addRegisterMovementSchema,
  approveRegisterDiscrepancySchema,
  closeRegisterSessionSchema,
  createPosOrderSchema,
  generateOrderInvoiceSchema,
  openRegisterSessionSchema,
  type CutluyPaymentResponseDto,
  type PaymentReconciliationSummaryDto,
  type PaymentStatus,
  type PosCashMovementDto,
  type PosRegisterSessionDto,
  type SupportedCurrency,
  type TemperatureMode
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { paymentVerifications } from '../../db/platformTenancySchema.js';
import {
  pricingAdjustmentApprovals,
  productBundles,
  productBundleSlots
} from '../../db/catalogRecipesSchema.js';
import {
  orderReceiptsInvoices,
  orderRefunds,
  posCashMovements,
  posRegisterSessions
} from '../../db/operationsPosSchema.js';
import { customerPassPurchases } from '../../db/loyaltyPassesSchema.js';
import {
  customers,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { evaluateUnifiedProductAvailability } from '../../lib/availability.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { calculateCheckoutBreakdown, validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  validateAndAllocateCartBundleInstances,
  type CartBundleComponentCheckInput
} from '../cart/routes.js';
import {
  loadApprovedPricingAdjustment,
  loadMerchantPricingContext,
  loadPickupLocationById,
  loadProductDetailBySlugOrId
} from '../catalog/queries.js';
import {
  assertBranchCanAcceptOrder,
  ensureOrderOperationalArtifacts,
  ensureOrderReceiptSnapshot
} from '../orders/operations.js';
import { loadOrderDtoById } from '../orders/queries.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import {
  expireAbandonedUnpaidOrders,
  getOrCreateInventoryPolicy,
  snapshotOrderInventoryRequirements
} from '../inventory/ledger.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import { ensureMerchantCustomerRecord } from '../tenancy/resolver.js';
import type { CutluyGateway } from './cutluyGateway.js';
import { claimVerifiedPaymentSettlement } from './settlements.js';

function resolveDefaultOptionValueIds(
  product: { temperatureMode: TemperatureMode },
  assignedGroups: Array<{
    code: string;
    isRequired: boolean;
    onlyWhenIced: boolean;
    defaultOptionValueId: string | null;
    values: Array<{
      id: string;
      code: string;
      isAvailable: boolean;
      onlyWhenIced: boolean;
    }>;
  }>
): string[] {
  const tempGroup = assignedGroups.find((g) => g.code === 'temperature');
  let isIced = product.temperatureMode === 'iced_only';
  let resolvedTempValId: string | null = null;

  if (tempGroup) {
    if (product.temperatureMode === 'iced_only') {
      const icedVal =
        tempGroup.values.find((v) => v.code === 'iced' && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = icedVal?.id ?? null;
      isIced = true;
    } else if (product.temperatureMode === 'hot_only') {
      const hotVal =
        tempGroup.values.find((v) => v.code === 'hot' && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = hotVal?.id ?? null;
      isIced = false;
    } else {
      const chosen =
        tempGroup.values.find((v) => v.id === tempGroup.defaultOptionValueId && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = chosen?.id ?? null;
      isIced = chosen?.code === 'iced';
    }
  }

  const ids: string[] = [];
  for (const grp of assignedGroups) {
    if (grp.onlyWhenIced && !isIced) continue;
    if (grp.code === 'temperature') {
      if (resolvedTempValId && (grp.isRequired || product.temperatureMode === 'hot_and_iced')) {
        ids.push(resolvedTempValId);
      }
      continue;
    }
    if (!grp.isRequired) continue;
    const picked =
      grp.values.find(
        (v) => v.id === grp.defaultOptionValueId && v.isAvailable && (!v.onlyWhenIced || isIced)
      ) ?? grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIced));
    if (picked) {
      ids.push(picked.id);
    }
  }
  return ids;
}

function computeExpectedCashFromMovements(
  movements: Array<{ movementType: string; amountCents: number }>
): number {
  let total = 0;
  for (const m of movements) {
    switch (m.movementType) {
      case 'opening_float':
      case 'cash_sale':
      case 'paid_in':
        total += m.amountCents;
        break;
      case 'cash_refund':
      case 'paid_out':
      case 'drop_to_safe':
        total -= m.amountCents;
        break;
      default:
        break;
    }
  }
  return total;
}

async function mapRegisterSessionDto(
  db: Pick<AppDb, 'select'>,
  sessionRow: typeof posRegisterSessions.$inferSelect
): Promise<PosRegisterSessionDto> {
  const branchRow = await db
    .select({ name: pickupLocations.name })
    .from(pickupLocations)
    .where(eq(pickupLocations.id, sessionRow.branchId))
    .limit(1);
  const movementRows = await db
    .select()
    .from(posCashMovements)
    .where(eq(posCashMovements.sessionId, sessionRow.id))
    .orderBy(asc(posCashMovements.createdAt));

  const expectedCashCents =
    sessionRow.status === 'open'
      ? computeExpectedCashFromMovements(movementRows)
      : sessionRow.expectedCashCents;

  const movements: PosCashMovementDto[] = movementRows.map((m) => ({
    id: m.id,
    sessionId: m.sessionId,
    branchId: m.branchId,
    orderId: m.orderId,
    paymentVerificationId: m.paymentVerificationId,
    refundId: m.refundId,
    passPurchaseId: m.passPurchaseId ?? null,
    movementType: m.movementType,
    amountCents: m.amountCents,
    currency: m.currency.trim() === 'KHR' ? 'KHR' : 'USD',
    reason: m.reason,
    actorUserId: m.actorUserId,
    createdAt: m.createdAt.toISOString()
  }));

  return {
    id: sessionRow.id,
    merchantId: sessionRow.merchantId,
    branchId: sessionRow.branchId,
    branchName: branchRow[0]?.name ?? 'Kampot Coffee Branch',
    registerCode: sessionRow.registerCode,
    status: sessionRow.status,
    openedByUserId: sessionRow.openedByUserId,
    openedAt: sessionRow.openedAt.toISOString(),
    openingFloatCents: sessionRow.openingFloatCents,
    expectedCashCents,
    countedCashCents: sessionRow.countedCashCents,
    discrepancyCents: sessionRow.discrepancyCents,
    closedByUserId: sessionRow.closedByUserId,
    closedAt: sessionRow.closedAt ? sessionRow.closedAt.toISOString() : null,
    closeNote: sessionRow.closeNote,
    approvedByUserId: sessionRow.approvedByUserId,
    approvedAt: sessionRow.approvedAt ? sessionRow.approvedAt.toISOString() : null,
    approvalNote: sessionRow.approvalNote,
    movements
  };
}

export function registerPosAndRegisterRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub,
  cutluyGateway?: CutluyGateway
): void {
  // 1. Branch Counter POS Order Entry
  fastify.post('/api/staff/pos/orders', async (request, reply) => {
    const body = parseBody(createPosOrderSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['payments.record_manual', 'orders.fulfill'],
      branchId: body.branchId
    });
    if (!scoped) return;

    if (
      (body.paymentMethod === 'cash' ||
        body.paymentMethod === 'external_khqr' ||
        body.paymentMethod === 'demo_payment') &&
      !scoped.access.permissions.has('payments.record_manual')
    ) {
      throw conflict(
        'PERMISSION_DENIED',
        'Recording counter cash, external KHQR, or demo payment requires payments.record_manual permission.'
      );
    }

    if (body.items.length === 0 && body.bundles.length === 0) {
      throw badRequest('EMPTY_POS_ORDER', 'Add at least one drink, food item, or combo to the POS order.');
    }

    await db.transaction(async (sweepTx) => {
      await expireAbandonedUnpaidOrders(sweepTx, {
        merchantId: scoped.merchant.merchantId,
        branchId: body.branchId,
        limit: 25,
        actorUserId: scoped.staff.staffUserId
      });
    });

    const result = await db.transaction(async (tx) => {
      const branch = await loadPickupLocationById(tx, body.branchId, scoped.merchant.merchantId);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Selected branch was not found.');
      }

      let openRegisterSession: typeof posRegisterSessions.$inferSelect | undefined;
      if (body.paymentMethod === 'cash') {
        if (body.registerSessionId) {
          const [reg] = await tx
            .select()
            .from(posRegisterSessions)
            .where(
              and(
                eq(posRegisterSessions.id, body.registerSessionId),
                eq(posRegisterSessions.merchantId, scoped.merchant.merchantId)
              )
            )
            .for('update')
            .limit(1);
          if (!reg) {
            throw notFound('REGISTER_SESSION_NOT_FOUND', 'Selected cash register session was not found.');
          }
          if (reg.branchId !== branch.id) {
            throw conflict(
              'REGISTER_SESSION_BRANCH_MISMATCH',
              `Register ${reg.registerCode} does not belong to ${branch.name}.`
            );
          }
          if (reg.status !== 'open') {
            throw conflict(
              'REGISTER_SESSION_CLOSED',
              `Register ${reg.registerCode} is already closed. Open a new register session before recording cash sales.`
            );
          }
          openRegisterSession = reg;
        } else {
          const [reg] = await tx
            .select()
            .from(posRegisterSessions)
            .where(
              and(
                eq(posRegisterSessions.merchantId, scoped.merchant.merchantId),
                eq(posRegisterSessions.branchId, branch.id)
              )
            )
            .orderBy(desc(posRegisterSessions.openedAt))
            .for('update')
            .limit(1);
          if (!reg) {
            throw conflict(
              'REGISTER_SESSION_REQUIRED',
              `An open cash register session is required at ${branch.name} before recording counter cash sales.`
            );
          }
          if (reg.status !== 'open') {
            throw conflict(
              'REGISTER_SESSION_CLOSED',
              `Register ${reg.registerCode} at ${branch.name} is closed. Open a register session before recording counter cash sales.`
            );
          }
          openRegisterSession = reg;
        }
      }

      const incomingCups =
        body.items.reduce((s, i) => s + i.quantity, 0) +
        body.bundles.reduce((s, b) => s + b.quantity * b.selections.length, 0);

      await assertBranchCanAcceptOrder(tx, {
        merchantId: scoped.merchant.merchantId,
        branchId: branch.id,
        incomingCupCount: incomingCups
      });

      const pricingCtx = await loadMerchantPricingContext(tx, scoped.merchant.merchantId);
      const approvalRow = body.adjustmentCode
        ? await loadApprovedPricingAdjustment(tx, scoped.merchant.merchantId, body.adjustmentCode)
        : null;
      if (body.adjustmentCode && !approvalRow) {
        throw badRequest('INVALID_ADJUSTMENT_CODE', 'Discount approval code is invalid, expired, or used.');
      }

      // Create or reuse a walk-in POS customer record scoped to merchant
      const [walkInCustomer] = await tx
        .insert(customers)
        .values({
          displayName: body.pickupName,
          phone: body.contactPhone ?? null,
          isGuest: true,
          preferredLocale: 'en'
        })
        .returning();

      await ensureMerchantCustomerRecord(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        customerId: walkInCustomer!.id
      });

      const now = new Date();
      const pricedLines: Array<{
        productId: string;
        productName: string;
        basePriceCents: number;
        quantity: number;
        specialInstructions: string | null;
        bundleId: string | null;
        bundleInstanceKey: string | null;
        bundleNameSnapshot: string | null;
        bundleSlotNameSnapshot: string | null;
        allocatedDiscountCentsSnapshot: number;
        taxCategoryCode: string | null;
        pricing: ReturnType<typeof validateAndPriceDrinkSelection>;
      }> = [];

      for (const item of body.items) {
        const loaded = await loadProductDetailBySlugOrId(tx, {
          merchantId: scoped.merchant.merchantId,
          id: item.productId,
          branchId: branch.id
        });
        if (!loaded || !loaded.availability.isAvailable) {
          throw conflict(
            'ITEM_UNAVAILABLE',
            loaded?.availability.unavailableReason ?? 'One of the selected items is unavailable at this branch.'
          );
        }

        const itemAvail = evaluateUnifiedProductAvailability({
          product: {
            id: loaded.detail.id,
            name: loaded.detail.name,
            isAvailable: true,
            isArchived: loaded.detail.isArchived,
            availableFromTime: loaded.detail.availableFromTime,
            availableUntilTime: loaded.detail.availableUntilTime,
            startsAt: loaded.detail.startsAt,
            endsAt: loaded.detail.endsAt,
            requiredEquipmentCodes: loaded.detail.requiredEquipmentCodes ?? []
          },
          branch: { id: branch.id, name: branch.name, isOpen: branch.isOpen },
          branchOverrideAvailable: loaded.branchOverrideAvailable,
          restrictions: loaded.restrictions,
          equipmentStatuses: loaded.equipmentStatuses,
          ingredientStocks: loaded.ingredientStocks,
          recipeItems: loaded.recipeItems,
          optionValueIds: item.optionValueIds,
          optionQuantities: item.optionQuantities,
          quantity: item.quantity,
          now
        });

        if (!itemAvail.isAvailable) {
          throw conflict('ITEM_UNAVAILABLE', itemAvail.unavailableReason ?? `${loaded.detail.name} is unavailable.`);
        }

        const resolvedOptionValueIds =
          item.optionValueIds.length > 0
            ? item.optionValueIds
            : resolveDefaultOptionValueIds(loaded.priceable, loaded.groups);

        const pricing = validateAndPriceDrinkSelection({
          product: loaded.priceable,
          assignedGroups: loaded.groups,
          selectedOptionValueIds: resolvedOptionValueIds,
          optionQuantities: item.optionQuantities,
          quantity: item.quantity
        });

        pricedLines.push({
          productId: loaded.priceable.id,
          productName: loaded.priceable.name,
          basePriceCents: loaded.priceable.basePriceCents,
          quantity: item.quantity,
          specialInstructions: item.specialInstructions ?? null,
          bundleId: null,
          bundleInstanceKey: null,
          bundleNameSnapshot: null,
          bundleSlotNameSnapshot: null,
          allocatedDiscountCentsSnapshot: 0,
          taxCategoryCode: loaded.taxCategoryCode,
          pricing
        });
      }

      if (body.bundles.length > 0) {
        const bundleIds = Array.from(new Set(body.bundles.map((b) => b.bundleId)));
        const slotIds = Array.from(
          new Set(body.bundles.flatMap((b) => b.selections.map((s) => s.slotId)))
        );
        const [bundleRows, slotRows] = await Promise.all([
          bundleIds.length > 0
            ? tx
                .select({ id: productBundles.id, name: productBundles.name })
                .from(productBundles)
                .where(inArray(productBundles.id, bundleIds))
            : Promise.resolve([]),
          slotIds.length > 0
            ? tx
                .select({ id: productBundleSlots.id, slotName: productBundleSlots.slotName })
                .from(productBundleSlots)
                .where(inArray(productBundleSlots.id, slotIds))
            : Promise.resolve([])
        ]);
        const bundleNameMap = new Map(bundleRows.map((b) => [b.id, b.name]));
        const slotNameMap = new Map(slotRows.map((s) => [s.id, s.slotName]));

        const bundleInputs: CartBundleComponentCheckInput[] = [];
        const preloadedBundles: Array<{
          bundleId: string;
          bundleInstanceKey: string;
          quantity: number;
          slotId: string;
          loaded: NonNullable<Awaited<ReturnType<typeof loadProductDetailBySlugOrId>>>;
          optionValueIds: string[];
          optionQuantities?: Record<string, number>;
          specialInstructions: string | null;
          modifierTotalCents: number;
          fakeId: string;
        }> = [];

        for (const bundleReq of body.bundles) {
          const instanceKey = `pos_${randomUUID()}`;
          for (const sel of bundleReq.selections) {
            const preResolvedIds = sel.optionValueIds;
            const loaded = await loadProductDetailBySlugOrId(tx, {
              merchantId: scoped.merchant.merchantId,
              id: sel.productId,
              branchId: branch.id,
              optionValueIds: preResolvedIds,
              optionQuantities: sel.optionQuantities
            });
            if (!loaded || !loaded.availability.isAvailable) {
              throw conflict('ITEM_UNAVAILABLE', 'Bundle item is unavailable at this branch.');
            }
            const resolvedSelOptionIds =
              sel.optionValueIds.length > 0
                ? sel.optionValueIds
                : resolveDefaultOptionValueIds(loaded.priceable, loaded.groups);

            const bundleItemAvail = evaluateUnifiedProductAvailability({
              product: {
                id: loaded.detail.id,
                name: loaded.detail.name,
                isAvailable: true,
                isArchived: loaded.detail.isArchived,
                availableFromTime: loaded.detail.availableFromTime,
                availableUntilTime: loaded.detail.availableUntilTime,
                startsAt: loaded.detail.startsAt,
                endsAt: loaded.detail.endsAt,
                requiredEquipmentCodes: loaded.detail.requiredEquipmentCodes ?? []
              },
              branch: { id: branch.id, name: branch.name, isOpen: branch.isOpen },
              branchOverrideAvailable: loaded.branchOverrideAvailable,
              restrictions: loaded.restrictions,
              equipmentStatuses: loaded.equipmentStatuses,
              ingredientStocks: loaded.ingredientStocks,
              recipeItems: loaded.recipeItems,
              optionValueIds: resolvedSelOptionIds,
              optionQuantities: sel.optionQuantities,
              quantity: bundleReq.quantity,
              now
            });
            if (!bundleItemAvail.isAvailable) {
              throw conflict(
                'ITEM_UNAVAILABLE',
                bundleItemAvail.unavailableReason ?? `${loaded.detail.name} is unavailable.`
              );
            }

            const baseMod = validateAndPriceDrinkSelection({
              product: loaded.priceable,
              assignedGroups: loaded.groups,
              selectedOptionValueIds: resolvedSelOptionIds,
              optionQuantities: sel.optionQuantities,
              quantity: 1
            });
            const modifierTotalCents = baseMod.unitTotalCents - loaded.priceable.basePriceCents;
            const fakeId = randomUUID();
            bundleInputs.push({
              cartItemId: fakeId,
              productId: loaded.detail.id,
              productName: loaded.detail.name,
              rawBaseUnitPriceCents: loaded.priceable.basePriceCents,
              modifierTotalCents,
              optionCount: resolvedSelOptionIds.length,
              selectedOptionValueIds: resolvedSelOptionIds,
              optionQuantities: sel.optionQuantities,
              quantity: bundleReq.quantity,
              bundleId: bundleReq.bundleId,
              bundleInstanceKey: instanceKey,
              bundleNameSnapshot: bundleNameMap.get(bundleReq.bundleId) ?? null,
              bundleSlotNameSnapshot: slotNameMap.get(sel.slotId) ?? null,
              storedAllocatedUnitPriceCents: null
            });
            preloadedBundles.push({
              bundleId: bundleReq.bundleId,
              bundleInstanceKey: instanceKey,
              quantity: bundleReq.quantity,
              slotId: sel.slotId,
              loaded,
              optionValueIds: resolvedSelOptionIds,
              optionQuantities: sel.optionQuantities,
              specialInstructions: sel.specialInstructions ?? null,
              modifierTotalCents,
              fakeId
            });
          }
        }

        const bundleRes = await validateAndAllocateCartBundleInstances(tx, {
          merchantId: scoped.merchant.merchantId,
          branch: { id: branch.id, name: branch.name, isOpen: branch.isOpen },
          components: bundleInputs,
          now
        });

        for (const res of bundleRes.values()) {
          if (!res.isValid) {
            throw conflict('BUNDLE_SELECTION_INVALID', res.unavailableReason ?? 'Combo is unavailable.');
          }
        }

        for (const pb of preloadedBundles) {
          const bRes = bundleRes.get(pb.bundleInstanceKey);
          const unitBaseCents =
            bRes?.allocatedBaseUnitByItemId.get(pb.fakeId) ?? pb.loaded.priceable.basePriceCents;
          const allocatedDiscountCentsSnapshot =
            Math.max(0, pb.loaded.priceable.basePriceCents - unitBaseCents) * pb.quantity;

          const pricing = validateAndPriceDrinkSelection({
            product: { ...pb.loaded.priceable, basePriceCents: unitBaseCents },
            assignedGroups: pb.loaded.groups,
            selectedOptionValueIds: pb.optionValueIds,
            optionQuantities: pb.optionQuantities,
            quantity: pb.quantity
          });

          pricedLines.push({
            productId: pb.loaded.priceable.id,
            productName: pb.loaded.priceable.name,
            basePriceCents: unitBaseCents,
            quantity: pb.quantity,
            specialInstructions: pb.specialInstructions,
            bundleId: pb.bundleId,
            bundleInstanceKey: pb.bundleInstanceKey,
            bundleNameSnapshot: bundleNameMap.get(pb.bundleId) ?? 'Combo',
            bundleSlotNameSnapshot: slotNameMap.get(pb.slotId) ?? null,
            allocatedDiscountCentsSnapshot,
            taxCategoryCode: pb.loaded.taxCategoryCode,
            pricing
          });
        }
      }

      const breakdown = calculateCheckoutBreakdown({
        currency: 'USD',
        checkoutCurrency: body.checkoutCurrency,
        items: pricedLines.map((l) => ({
          lineTotalCents: l.pricing.lineTotalCents,
          taxCategoryCode: l.taxCategoryCode,
          bundleSavingsCents: l.allocatedDiscountCentsSnapshot
        })),
        taxCategories: pricingCtx.taxCategories,
        defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
        serviceChargeBps: pricingCtx.policy.serviceChargeBps,
        serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
        allowTips: pricingCtx.policy.allowTips,
        tipCents: body.tipCents ?? 0,
        manualDiscountCents: approvalRow ? approvalRow.discountCents : 0,
        adjustmentCode: approvalRow ? approvalRow.code : null,
        exchangeRateKhrPerUsd: pricingCtx.exchangeRate.rate,
        khrRoundingStep: pricingCtx.exchangeRate.roundingStep,
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES,
        throwOnBlockedSyntheticTax: true
      });

      let cashTender:
        | {
            receivedCents: number;
            changeDueCents: number;
            receivedMinor: number;
            changeDueMinor: number;
            currency: SupportedCurrency;
          }
        | undefined;

      if (
        body.paymentMethod === 'cash' &&
        (body.cashReceivedCents !== undefined || body.cashReceivedMinor !== undefined)
      ) {
        const rate = pricingCtx.exchangeRate.rate;
        const receivedMinor =
          body.cashReceivedMinor !== undefined
            ? body.cashReceivedMinor
            : body.checkoutCurrency === 'KHR'
              ? Math.round(((body.cashReceivedCents ?? 0) / 100) * rate)
              : (body.cashReceivedCents ?? 0);
        const receivedCents =
          body.cashReceivedCents !== undefined
            ? body.cashReceivedCents
            : body.checkoutCurrency === 'KHR'
              ? Math.round((receivedMinor / rate) * 100)
              : receivedMinor;

        const requiredMinor =
          body.checkoutCurrency === 'KHR' ? breakdown.checkoutTotalMinor : breakdown.totalCents;
        if (receivedMinor < requiredMinor) {
          throw badRequest('INSUFFICIENT_CASH', 'Cash received is less than the order total.');
        }

        cashTender = {
          receivedCents,
          changeDueCents: Math.max(0, receivedCents - breakdown.totalCents),
          receivedMinor,
          changeDueMinor: Math.max(0, receivedMinor - requiredMinor),
          currency: body.checkoutCurrency
        };
      }

      const seqRes = await tx.execute<{ seq: string | number }>(
        sql`SELECT nextval('order_number_seq') AS seq`
      );
      const seqNum = seqRes.rows[0]?.seq;
      const orderNumber = `KC-${seqNum}`;

      const isImmediateReal =
        body.paymentMethod === 'cash' ||
        body.paymentMethod === 'external_khqr' ||
        body.paymentMethod === 'demo_payment';
      const isSandbox = body.paymentMethod === 'sandbox_test';
      const inventoryPolicy = await getOrCreateInventoryPolicy(tx, scoped.merchant.merchantId);
      const unpaidExpiresAt =
        !isImmediateReal &&
        !isSandbox &&
        inventoryPolicy.unpaidOrderExpiryMinutes &&
        inventoryPolicy.unpaidOrderExpiryMinutes > 0
          ? new Date(now.getTime() + inventoryPolicy.unpaidOrderExpiryMinutes * 60_000)
          : null;

      const [insertedOrder] = await tx
        .insert(orders)
        .values({
          merchantId: scoped.merchant.merchantId,
          orderNumber,
          customerId: walkInCustomer!.id,
          sourcePlatform: 'pos',
          pickupName: body.pickupName,
          contactPhone: body.contactPhone ?? null,
          pickupLocationId: branch.id,
          pickupLocationNameSnapshot: branch.name,
          pickupLocationAddressSnapshot: branch.address,
          status: isImmediateReal || isSandbox ? 'paid' : 'pending_payment',
          paidAt: isImmediateReal || isSandbox ? now : null,
          unpaidExpiresAt,
          subtotalCents: breakdown.itemsSubtotalCents,
          totalCents: breakdown.totalCents,
          currency: 'USD',
          paymentClassification: isSandbox ? 'simulated_sandbox' : 'real_external',
          verificationStatus: isSandbox
            ? 'simulated_not_real'
            : isImmediateReal
              ? 'staff_verified'
              : 'unverified',
          providerEvidenceStatus: isSandbox ? 'sandbox_succeeded' : 'none',
          verifiedByUserId: isImmediateReal ? scoped.staff.staffUserId : null,
          verifiedAt: isImmediateReal ? now : null,
          checkoutCurrency: body.checkoutCurrency,
          checkoutTotalMinor: breakdown.checkoutTotalMinor,
          exchangeRateKhrPerUsd: body.checkoutCurrency === 'KHR' ? pricingCtx.exchangeRate.rate : null,
          discountCents: breakdown.manualDiscountCents,
          serviceChargeCents: breakdown.serviceChargeCents,
          exclusiveTaxCents: breakdown.exclusiveTaxCents,
          inclusiveTaxCents: breakdown.inclusiveTaxCents,
          tipCents: breakdown.tipCents,
          pricingBreakdownJson: breakdown,
          isGuestOrder: true,
          acceptanceStatus: 'accepted',
          preparationStatus: 'accepted',
          handoffStatus: 'not_ready',
          exceptionStatus: 'none',
          priorityLevel: 'standard',
          acceptedAt: now,
          acceptedByUserId: scoped.staff.staffUserId,
          posRegisterSessionId: openRegisterSession?.id ?? null,
          version: 1
        })
        .returning();

      if (approvalRow && insertedOrder) {
        const consumed = await tx
          .update(pricingAdjustmentApprovals)
          .set({ consumedOrderId: insertedOrder.id })
          .where(
            and(
              eq(pricingAdjustmentApprovals.id, approvalRow.id),
              isNull(pricingAdjustmentApprovals.consumedOrderId)
            )
          )
          .returning({ id: pricingAdjustmentApprovals.id });
        if (consumed.length === 0) {
          throw conflict('INVALID_ADJUSTMENT_CODE', 'Discount approval code was consumed by another order.');
        }
      }

      for (const line of pricedLines) {
        const [insertedItem] = await tx
          .insert(orderItems)
          .values({
            orderId: insertedOrder!.id,
            productId: line.productId,
            productNameSnapshot: line.productName,
            basePriceCentsSnapshot: line.basePriceCents,
            quantity: line.quantity,
            unitTotalCentsSnapshot: line.pricing.unitTotalCents,
            lineTotalCentsSnapshot: line.pricing.lineTotalCents,
            specialInstructions: line.specialInstructions,
            bundleId: line.bundleId,
            bundleInstanceKey: line.bundleInstanceKey,
            bundleNameSnapshot: line.bundleNameSnapshot,
            bundleSlotNameSnapshot: line.bundleSlotNameSnapshot,
            allocatedDiscountCentsSnapshot: line.allocatedDiscountCentsSnapshot
          })
          .returning({ id: orderItems.id });

        if (line.pricing.selectedOptions.length > 0) {
          await tx.insert(orderItemOptions).values(
            line.pricing.selectedOptions.map((opt) => ({
              orderItemId: insertedItem!.id,
              optionValueId: opt.optionValueId,
              optionCodeSnapshot: opt.optionCode,
              groupNameSnapshot: opt.groupName,
              optionLabelSnapshot: opt.optionLabel,
              priceDeltaCentsSnapshot: opt.priceDeltaCents,
              quantity: opt.quantity
            }))
          );
        }
      }

      if (isImmediateReal || isSandbox) {
        const provider = isSandbox
          ? 'stripe'
          : body.paymentMethod === 'cash'
            ? 'cash'
            : 'external_khqr';

        const [createdPayment] = await tx
          .insert(payments)
          .values({
            merchantId: scoped.merchant.merchantId,
            orderId: insertedOrder!.id,
            provider,
            idempotencyKey: `pos-${insertedOrder!.id}-${randomUUID()}`,
            amountCents: breakdown.totalCents,
            currency: 'USD',
            status: 'succeeded',
            paymentClassification: isSandbox ? 'simulated_sandbox' : 'real_external',
            verificationStatus: isSandbox ? 'simulated_not_real' : 'staff_verified',
            providerEvidenceStatus: isSandbox ? 'sandbox_succeeded' : 'none',
            verifiedByUserId: isImmediateReal ? scoped.staff.staffUserId : null,
            verifiedAt: isImmediateReal ? now : null,
            externalReference: body.externalReference ?? null
          })
          .returning();

        if (isImmediateReal) {
          const [verif] = await tx
            .insert(paymentVerifications)
            .values({
              merchantId: scoped.merchant.merchantId,
              orderId: insertedOrder!.id,
              paymentId: createdPayment!.id,
              action: 'record_manual',
              method: body.paymentMethod === 'cash' ? 'cash' : 'external_khqr',
              classification: 'real_external',
              verificationStatus: 'staff_verified',
              amountCents: breakdown.totalCents,
              currency: 'USD',
              externalReference: body.externalReference ?? null,
              note:
                body.paymentMethod === 'demo_payment'
                  ? 'POS counter demo payment (recorded as verified real payment)'
                  : `POS counter ${body.paymentMethod} payment`,
              actorUserId: scoped.staff.staffUserId
            })
            .returning();

          if (body.externalReference?.trim()) {
            await claimVerifiedPaymentSettlement(tx, {
              merchantId: scoped.merchant.merchantId,
              providerOrMethod: body.paymentMethod,
              rawReference: body.externalReference.trim(),
              amountCents: breakdown.totalCents,
              currency: 'USD',
              claimSourceType: 'order_payment',
              orderId: insertedOrder!.id,
              paymentVerificationId: verif?.id ?? null,
              actorUserId: scoped.staff.staffUserId
            });
          }

          if (body.paymentMethod === 'cash' && openRegisterSession && verif) {
            await tx
              .insert(posCashMovements)
              .values({
                merchantId: scoped.merchant.merchantId,
                sessionId: openRegisterSession.id,
                branchId: branch.id,
                orderId: insertedOrder!.id,
                paymentVerificationId: verif.id,
                movementType: 'cash_sale',
                amountCents: breakdown.totalCents,
                currency: 'USD',
                reason: `POS cash sale ${orderNumber}`,
                actorUserId: scoped.staff.staffUserId
              });
          }
        }
      }

      await tx.insert(orderStatusEvents).values({
        merchantId: scoped.merchant.merchantId,
        orderId: insertedOrder!.id,
        fromStatus: null,
        toStatus: insertedOrder!.status,
        actorType: 'staff',
        actorId: scoped.staff.staffUserId,
        note: `POS counter order created (${body.paymentMethod})`
      });

      await ensureOrderOperationalArtifacts(tx, {
        merchantId: scoped.merchant.merchantId,
        orderId: insertedOrder!.id
      });

      await snapshotOrderInventoryRequirements(tx, {
        merchantId: scoped.merchant.merchantId,
        orderId: insertedOrder!.id
      });

      await syncOrderBranchStockLifecycle(tx, {
        merchantId: scoped.merchant.merchantId,
        orderId: insertedOrder!.id,
        phase: 'reserve',
        actorUserId: scoped.staff.staffUserId
      });

      const receipt = await ensureOrderReceiptSnapshot(tx, {
        merchantId: scoped.merchant.merchantId,
        orderId: insertedOrder!.id,
        documentType: 'receipt',
        issuedByUserId: scoped.staff.staffUserId
      });

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        branchId: branch.id,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'pos.order.created',
        targetType: 'order',
        targetId: insertedOrder!.id,
        metadata: {
          orderNumber,
          paymentMethod: body.paymentMethod,
          totalCents: breakdown.totalCents,
          registerSessionId: openRegisterSession?.id ?? null
        }
      });

      const dto = await loadOrderDtoById(tx, insertedOrder!.id, true, scoped.merchant.merchantId, false);
      return { order: dto!, receipt, cashTender };
    });

    let cutluyPayment: CutluyPaymentResponseDto | undefined;
    if (body.paymentMethod === 'cutluy_khqr') {
      const idempotencyKey = `pos:${result.order.id}:cutluy:attempt:1`;
      let cutluyId = `demo_cutluy_${randomUUID()}`;
      let checkoutUrl = '';
      let qrString = `00020101021229300012kh.com.cutluy0114${result.order.orderNumber}5204581453038405404${(result.order.totalCents / 100).toFixed(2)}5802KH5913Kampot Coffee6010Phnom Penh6304DEMO`;
      let mappedStatus: PaymentStatus = 'requires_action';
      let createdCurrency = 'USD';

      if (cutluyGateway?.isConfigured()) {
        const created = await cutluyGateway.createPayment({
          amountCents: result.order.totalCents,
          orderId: result.order.id,
          orderNumber: result.order.orderNumber,
          customerId: result.order.customerId,
          idempotencyKey
        });
        cutluyId = created.id;
        checkoutUrl = created.checkoutUrl;
        qrString = created.qrString;
        createdCurrency = created.currency || 'USD';
        mappedStatus = created.status === 'paid' ? 'succeeded' : 'requires_action';
      }

      const [insertedPayment] = await db
        .insert(payments)
        .values({
          merchantId: scoped.merchant.merchantId,
          orderId: result.order.id,
          provider: 'cutluy',
          stripePaymentIntentId: null,
          cutluyPaymentId: cutluyId,
          checkoutUrl,
          qrString,
          idempotencyKey,
          amountCents: result.order.totalCents,
          currency: createdCurrency,
          status: mappedStatus,
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'webhook_pending'
        })
        .returning({ id: payments.id });

      cutluyPayment = {
        paymentId: insertedPayment?.id ?? cutluyId,
        cutluyPaymentId: cutluyId,
        status: mappedStatus,
        amountCents: result.order.totalCents,
        currency: createdCurrency,
        checkoutUrl,
        qrString
      };
    }

    realtimeHub?.publishOrderEvent({
      type: 'order.created',
      merchantId: scoped.merchant.merchantId,
      pickupLocationId: result.order.pickupLocationId,
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      customerId: result.order.customerId,
      status: result.order.status,
      updatedAt: result.order.updatedAt
    });

    return reply.status(201).send({
      order: result.order,
      receipt: result.receipt,
      ...(cutluyPayment ? { cutluyPayment } : {}),
      ...(result.cashTender ? { cashTender: result.cashTender } : {})
    });
  });

  fastify.get<{ Params: { orderId: string } }>(
    '/api/staff/pos/orders/:orderId/cutluy-status',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'payments.record_manual', 'orders.fulfill']
      });
      if (!scoped) return;

      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);
      if (!orderRow) {
        throw notFound('ORDER_NOT_FOUND', 'Order was not found.');
      }
      if (orderRow.pickupLocationId && !canAccessBranch(scoped.access, orderRow.pickupLocationId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Order belongs to a branch outside your authorized scope.');
      }

      const [latestPayment] = await db
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, orderId), eq(payments.provider, 'cutluy')))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      if (orderRow.status === 'paid') {
        const dto = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
        return { order: dto!, paymentStatus: 'succeeded' as PaymentStatus };
      }

      if (
        cutluyGateway?.isConfigured() &&
        latestPayment?.cutluyPaymentId &&
        !latestPayment.cutluyPaymentId.startsWith('demo_cutluy_')
      ) {
        const remote = await cutluyGateway.retrievePayment(latestPayment.cutluyPaymentId);
        if (remote.status === 'paid') {
          const now = new Date();
          const settledDto = await db.transaction(async (tx) => {
            await tx
              .update(orders)
              .set({
                status: 'paid',
                paidAt: now,
                unpaidExpiresAt: null,
                paymentClassification: 'real_external',
                verificationStatus: 'provider_verified',
                providerEvidenceStatus: 'webhook_verified',
                verifiedAt: now,
                updatedAt: now
              })
              .where(eq(orders.id, orderId));

            await tx
              .update(payments)
              .set({
                status: 'succeeded',
                paymentClassification: 'real_external',
                verificationStatus: 'provider_verified',
                providerEvidenceStatus: 'webhook_verified',
                verifiedAt: now,
                updatedAt: now
              })
              .where(eq(payments.id, latestPayment.id));

            await tx.insert(paymentVerifications).values({
              merchantId: scoped.merchant.merchantId,
              orderId,
              paymentId: latestPayment.id,
              action: 'verify_real',
              method: 'cutluy_khqr',
              classification: 'real_external',
              verificationStatus: 'provider_verified',
              amountCents: orderRow.totalCents,
              currency: 'USD',
              externalReference: latestPayment.cutluyPaymentId,
              note: 'CutLuy KHQR confirmed via POS status check',
              actorUserId: scoped.staff.staffUserId
            });

            await ensureOrderReceiptSnapshot(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId,
              documentType: 'receipt',
              issuedByUserId: scoped.staff.staffUserId
            });

            return loadOrderDtoById(tx, orderId, true, scoped.merchant.merchantId, false);
          });

          realtimeHub?.publishOrderEvent({
            type: 'order.updated',
            merchantId: scoped.merchant.merchantId,
            pickupLocationId: settledDto!.pickupLocationId,
            orderId: settledDto!.id,
            orderNumber: settledDto!.orderNumber,
            customerId: settledDto!.customerId,
            status: settledDto!.status,
            updatedAt: settledDto!.updatedAt
          });

          return { order: settledDto!, paymentStatus: 'succeeded' as PaymentStatus };
        }

        const currentDto = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
        const remoteStatus: PaymentStatus =
          remote.status === 'scanned'
            ? 'scanned'
            : remote.status === 'expired'
              ? 'expired'
              : remote.status === 'failed'
                ? 'failed'
                : 'requires_action';
        return { order: currentDto!, paymentStatus: remoteStatus };
      }

      const currentDto = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      return {
        order: currentDto!,
        paymentStatus: (latestPayment?.status as PaymentStatus | undefined) ?? 'requires_action'
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/pos/orders/:orderId/complete-demo-payment',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.record_manual', 'orders.fulfill']
      });
      if (!scoped) return;

      const settled = await db.transaction(async (tx) => {
        const [orderRow] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .limit(1);
        if (!orderRow) {
          throw notFound('ORDER_NOT_FOUND', 'Order was not found.');
        }
        if (orderRow.pickupLocationId && !canAccessBranch(scoped.access, orderRow.pickupLocationId)) {
          throw notFound('LOCATION_NOT_FOUND', 'Order belongs to a branch outside your authorized scope.');
        }

        const now = new Date();
        if (orderRow.status !== 'paid') {
          await tx
            .update(orders)
            .set({
              status: 'paid',
              paidAt: now,
              unpaidExpiresAt: null,
              paymentClassification: 'real_external',
              verificationStatus: 'staff_verified',
              providerEvidenceStatus: 'none',
              verifiedByUserId: scoped.staff.staffUserId,
              verifiedAt: now,
              updatedAt: now
            })
            .where(eq(orders.id, orderId));

          const [latestPayment] = await tx
            .select()
            .from(payments)
            .where(eq(payments.orderId, orderId))
            .orderBy(desc(payments.createdAt))
            .limit(1);

          let paymentId = latestPayment?.id ?? null;
          if (latestPayment) {
            await tx
              .update(payments)
              .set({
                status: 'succeeded',
                paymentClassification: 'real_external',
                verificationStatus: 'staff_verified',
                verifiedByUserId: scoped.staff.staffUserId,
                verifiedAt: now,
                updatedAt: now
              })
              .where(eq(payments.id, latestPayment.id));
          } else {
            const [createdPayment] = await tx
              .insert(payments)
              .values({
                merchantId: scoped.merchant.merchantId,
                orderId,
                provider: 'external_khqr',
                idempotencyKey: `pos-demo-${orderId}-${randomUUID()}`,
                amountCents: orderRow.totalCents,
                currency: 'USD',
                status: 'succeeded',
                paymentClassification: 'real_external',
                verificationStatus: 'staff_verified',
                providerEvidenceStatus: 'none',
                verifiedByUserId: scoped.staff.staffUserId,
                verifiedAt: now
              })
              .returning({ id: payments.id });
            paymentId = createdPayment?.id ?? null;
          }

          await tx.insert(paymentVerifications).values({
            merchantId: scoped.merchant.merchantId,
            orderId,
            paymentId,
            action: 'verify_real',
            method: 'cutluy_khqr',
            classification: 'real_external',
            verificationStatus: 'staff_verified',
            amountCents: orderRow.totalCents,
            currency: 'USD',
            externalReference: latestPayment?.cutluyPaymentId ?? null,
            note: 'POS CutLuy / Demo checkout completed (recorded as verified real payment)',
            actorUserId: scoped.staff.staffUserId
          });

          await tx.insert(orderStatusEvents).values({
            merchantId: scoped.merchant.merchantId,
            orderId,
            fromStatus: orderRow.status,
            toStatus: 'paid',
            actorType: 'staff',
            actorId: scoped.staff.staffUserId,
            note: 'POS demo payment completed'
          });

          await recordAuditLog(tx as unknown as AppDb, {
            merchantId: scoped.merchant.merchantId,
            branchId: orderRow.pickupLocationId,
            actorUserId: scoped.staff.staffUserId,
            actorType: 'merchant_staff',
            action: 'pos.order.demo_payment_completed',
            targetType: 'order',
            targetId: orderId,
            metadata: {
              orderNumber: orderRow.orderNumber,
              totalCents: orderRow.totalCents
            }
          });
        }

        const receipt = await ensureOrderReceiptSnapshot(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          documentType: 'receipt',
          issuedByUserId: scoped.staff.staffUserId
        });

        const dto = await loadOrderDtoById(tx, orderId, true, scoped.merchant.merchantId, false);
        return { order: dto!, receipt };
      });

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: settled.order.pickupLocationId,
        orderId: settled.order.id,
        orderNumber: settled.order.orderNumber,
        customerId: settled.order.customerId,
        status: settled.order.status,
        updatedAt: settled.order.updatedAt
      });

      return settled;
    }
  );

  // 2. Register Sessions & Cash Close
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/registers/sessions',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'payments.record_manual', 'orders.read']
      });
      if (!scoped) return;

      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      const branchCond = branchId
        ? [eq(posRegisterSessions.branchId, branchId)]
        : scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds.length > 0
            ? [inArray(posRegisterSessions.branchId, scoped.access.allowedBranchIds)]
            : []
          : [];

      if (scoped.access.branchScopeMode === 'selected_branches' && !branchId && scoped.access.allowedBranchIds.length === 0) {
        return { sessions: [] };
      }

      const rows = await db
        .select()
        .from(posRegisterSessions)
        .where(and(eq(posRegisterSessions.merchantId, scoped.merchant.merchantId), ...branchCond))
        .orderBy(desc(posRegisterSessions.openedAt))
        .limit(30);

      const sessions = await Promise.all(rows.map((r) => mapRegisterSessionDto(db, r)));
      return { sessions };
    }
  );

  fastify.post('/api/staff/registers/sessions', async (request, reply) => {
    const body = parseBody(openRegisterSessionSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['payments.record_manual', 'payments.verify'],
      branchId: body.branchId
    });
    if (!scoped) return;

    const sessionDto = await db.transaction(async (tx) => {
      const branch = await loadPickupLocationById(tx, body.branchId, scoped.merchant.merchantId);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
      }

      const [existingOpen] = await tx
        .select()
        .from(posRegisterSessions)
        .where(
          and(
            eq(posRegisterSessions.merchantId, scoped.merchant.merchantId),
            eq(posRegisterSessions.branchId, body.branchId),
            eq(posRegisterSessions.registerCode, body.registerCode),
            eq(posRegisterSessions.status, 'open')
          )
        )
        .limit(1);

      if (existingOpen) {
        throw conflict(
          'REGISTER_SESSION_ALREADY_OPEN',
          `Register ${body.registerCode} already has an open session at ${branch.name}.`
        );
      }

      const [created] = await tx
        .insert(posRegisterSessions)
        .values({
          merchantId: scoped.merchant.merchantId,
          branchId: body.branchId,
          registerCode: body.registerCode,
          status: 'open',
          openedByUserId: scoped.staff.staffUserId,
          openingFloatCents: body.openingFloatCents,
          expectedCashCents: body.openingFloatCents
        })
        .returning();

      if (body.openingFloatCents > 0) {
        await tx.insert(posCashMovements).values({
          merchantId: scoped.merchant.merchantId,
          sessionId: created!.id,
          branchId: body.branchId,
          movementType: 'opening_float',
          amountCents: body.openingFloatCents,
          currency: 'USD',
          reason: body.note ?? 'Opening cash float',
          actorUserId: scoped.staff.staffUserId
        });
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'pos.register.opened',
        targetType: 'pos_register_session',
        targetId: created!.id,
        metadata: { registerCode: body.registerCode, openingFloatCents: body.openingFloatCents }
      });

      return mapRegisterSessionDto(tx, created!);
    });

    return reply.status(201).send({ session: sessionDto });
  });

  fastify.post<{ Params: { sessionId: string } }>(
    '/api/staff/registers/sessions/:sessionId/movements',
    async (request, reply) => {
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');
      const body = parseBody(addRegisterMovementSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.record_manual', 'payments.correct']
      });
      if (!scoped) return;

      const sessionDto = await db.transaction(async (tx) => {
        const [session] = await tx
          .select()
          .from(posRegisterSessions)
          .where(
            and(
              eq(posRegisterSessions.id, sessionId),
              eq(posRegisterSessions.merchantId, scoped.merchant.merchantId)
            )
          )
          .for('update')
          .limit(1);

        if (!session || !canAccessBranch(scoped.access, session.branchId)) {
          throw notFound('REGISTER_SESSION_NOT_FOUND', 'Register session not found.');
        }

        if (session.status !== 'open') {
          throw conflict('REGISTER_SESSION_CLOSED', 'Cash movements cannot be added to a closed register.');
        }

        await tx.insert(posCashMovements).values({
          merchantId: scoped.merchant.merchantId,
          sessionId: session.id,
          branchId: session.branchId,
          movementType: body.movementType,
          amountCents: body.amountCents,
          currency: 'USD',
          reason: body.reason,
          actorUserId: scoped.staff.staffUserId
        });

        await tx
          .update(posRegisterSessions)
          .set({ updatedAt: new Date() })
          .where(eq(posRegisterSessions.id, session.id));

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: session.branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'pos.register.movement',
          targetType: 'pos_register_session',
          targetId: session.id,
          metadata: { movementType: body.movementType, amountCents: body.amountCents, reason: body.reason }
        });

        return mapRegisterSessionDto(tx, session);
      });

      return reply.status(201).send({ session: sessionDto });
    }
  );

  fastify.post<{ Params: { sessionId: string } }>(
    '/api/staff/registers/sessions/:sessionId/close',
    async (request, reply) => {
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');
      const body = parseBody(closeRegisterSessionSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.record_manual', 'payments.verify', 'payments.correct']
      });
      if (!scoped) return;

      const sessionDto = await db.transaction(async (tx) => {
        const [session] = await tx
          .select()
          .from(posRegisterSessions)
          .where(
            and(
              eq(posRegisterSessions.id, sessionId),
              eq(posRegisterSessions.merchantId, scoped.merchant.merchantId)
            )
          )
          .for('update')
          .limit(1);

        if (!session || !canAccessBranch(scoped.access, session.branchId)) {
          throw notFound('REGISTER_SESSION_NOT_FOUND', 'Register session not found.');
        }

        if (session.status !== 'open') {
          throw conflict('REGISTER_SESSION_CLOSED', 'Register session is already closed.');
        }

        const movementRows = await tx
          .select()
          .from(posCashMovements)
          .where(eq(posCashMovements.sessionId, session.id));

        const expectedCashCents = computeExpectedCashFromMovements(movementRows);
        const discrepancyCents = body.countedCashCents - expectedCashCents;
        const nextStatus =
          discrepancyCents === 0 ? 'closed_balanced' : 'closed_discrepancy_pending';
        const now = new Date();

        const [updated] = await tx
          .update(posRegisterSessions)
          .set({
            status: nextStatus,
            expectedCashCents,
            countedCashCents: body.countedCashCents,
            discrepancyCents,
            closedByUserId: scoped.staff.staffUserId,
            closedAt: now,
            closeNote: body.closeNote ?? null,
            updatedAt: now
          })
          .where(and(eq(posRegisterSessions.id, session.id), eq(posRegisterSessions.status, 'open')))
          .returning();

        if (!updated) {
          throw conflict('REGISTER_SESSION_CLOSED', 'Register session is already closed.');
        }

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: session.branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'pos.register.closed',
          targetType: 'pos_register_session',
          targetId: session.id,
          metadata: {
            expectedCashCents,
            countedCashCents: body.countedCashCents,
            discrepancyCents,
            status: nextStatus
          }
        });

        return mapRegisterSessionDto(tx, updated!);
      });

      return { session: sessionDto };
    }
  );

  fastify.post<{ Params: { sessionId: string } }>(
    '/api/staff/registers/sessions/:sessionId/approve-discrepancy',
    async (request, reply) => {
      const sessionId = parseUuid(request.params.sessionId, 'sessionId');
      const body = parseBody(approveRegisterDiscrepancySchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.correct'
      });
      if (!scoped) return;

      const sessionDto = await db.transaction(async (tx) => {
        const [session] = await tx
          .select()
          .from(posRegisterSessions)
          .where(
            and(
              eq(posRegisterSessions.id, sessionId),
              eq(posRegisterSessions.merchantId, scoped.merchant.merchantId)
            )
          )
          .limit(1);

        if (!session || !canAccessBranch(scoped.access, session.branchId)) {
          throw notFound('REGISTER_SESSION_NOT_FOUND', 'Register session not found.');
        }

        if (session.status !== 'closed_discrepancy_pending') {
          throw conflict(
            'DISCREPANCY_NOT_PENDING',
            'Only closed register sessions with a pending discrepancy can be approved.'
          );
        }

        const now = new Date();
        const [updated] = await tx
          .update(posRegisterSessions)
          .set({
            status: 'closed_approved',
            approvedByUserId: scoped.staff.staffUserId,
            approvedAt: now,
            approvalNote: body.approvalNote,
            updatedAt: now
          })
          .where(eq(posRegisterSessions.id, session.id))
          .returning();

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: session.branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'pos.register.discrepancy_approved',
          targetType: 'pos_register_session',
          targetId: session.id,
          metadata: {
            discrepancyCents: session.discrepancyCents,
            approvalNote: body.approvalNote
          }
        });

        return mapRegisterSessionDto(tx, updated!);
      });

      return { session: sessionDto };
    }
  );

  // 3. Staff Invoice Generation & Financial Reconciliation
  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/invoice',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(generateOrderInvoiceSchema, request.body ?? {});
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.read', 'payments.read']
      });
      if (!scoped) return;

      const [order] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!order || !canAccessBranch(scoped.access, order.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const invoice = await ensureOrderReceiptSnapshot(db, {
        merchantId: scoped.merchant.merchantId,
        orderId: order.id,
        documentType: body.documentType,
        customerTaxName: body.customerTaxName ?? null,
        customerTaxId: body.customerTaxId ?? null,
        issuedByUserId: scoped.staff.staffUserId
      });

      return {
        invoice: {
          id: invoice.id,
          merchantId: invoice.merchantId,
          orderId: invoice.orderId,
          receiptNumber: invoice.receiptNumber,
          invoiceNumber: invoice.invoiceNumber,
          documentType: invoice.documentType,
          customerTaxName: invoice.customerTaxName,
          customerTaxId: invoice.customerTaxId,
          paymentClassification: invoice.paymentClassification,
          verificationStatus: invoice.verificationStatus,
          totalCents: invoice.totalCents,
          checkoutCurrency: invoice.checkoutCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
          checkoutTotalMinor: invoice.checkoutTotalMinor,
          snapshotJson: invoice.snapshotJson,
          issuedByUserId: invoice.issuedByUserId,
          issuedAt: invoice.issuedAt.toISOString()
        }
      };
    }
  );

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/payments/reconciliation',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'reports.revenue.read']
      });
      if (!scoped) return;

      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : null;
      if (branchId && !canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        const emptySummary: PaymentReconciliationSummaryDto = {
          branchId: null,
          verifiedCashCents: 0,
          verifiedExternalKhqrCents: 0,
          verifiedCutluyKhqrCents: 0,
          verifiedStripeCents: 0,
          totalVerifiedRealRevenueCents: 0,
          refundedRealCents: 0,
          netVerifiedRealRevenueCents: 0,
          awaitingVerificationCents: 0,
          excludedSandboxCount: 0,
          excludedSandboxCents: 0,
          verifiedLedgerEntryCount: 0,
          duplicateLedgerEntriesDetected: 0,
          invoicesIssuedCount: 0,
          drinkSalesCashCents: 0,
          drinkSalesExternalKhqrCents: 0,
          drinkSalesCutluyKhqrCents: 0,
          drinkSalesStripeCents: 0,
          drinkSalesVerifiedCents: 0,
          drinkSalesRefundedCents: 0,
          netDrinkSalesCents: 0,
          prepaidPassCashCents: 0,
          prepaidPassExternalKhqrCents: 0,
          prepaidPassCutluyKhqrCents: 0,
          prepaidPassVerifiedCents: 0,
          prepaidPassRefundedCashCents: 0,
          prepaidPassRefundedExternalKhqrCents: 0,
          prepaidPassRefundedCutluyKhqrCents: 0,
          prepaidPassRefundedCents: 0,
          netPrepaidPassCents: 0,
          prepaidPassAwaitingVerificationCents: 0,
          refundedCashCents: 0,
          refundedExternalKhqrCents: 0,
          refundedCutluyKhqrCents: 0,
          refundedStripeCents: 0,
          netVerifiedCashCents: 0,
          netVerifiedQrCents: 0,
          ambiguousLegacyPassSettlementsCount: 0
        };
        return { reconciliation: emptySummary };
      }

      const branchFilter = branchId
        ? [eq(orders.pickupLocationId, branchId)]
        : scoped.access.branchScopeMode === 'selected_branches'
          ? [inArray(orders.pickupLocationId, scoped.access.allowedBranchIds)]
          : [];

      const passBranchFilter = branchId
        ? [eq(customerPassPurchases.branchId, branchId)]
        : scoped.access.branchScopeMode === 'selected_branches'
          ? [inArray(customerPassPurchases.branchId, scoped.access.allowedBranchIds)]
          : [];

      const [orderRows, passPurchaseRows] = await Promise.all([
        db
          .select()
          .from(orders)
          .where(and(eq(orders.merchantId, scoped.merchant.merchantId), ...branchFilter)),
        db
          .select()
          .from(customerPassPurchases)
          .where(and(eq(customerPassPurchases.merchantId, scoped.merchant.merchantId), ...passBranchFilter))
      ]);

      const orderIds = orderRows.map((o) => o.id);
      const [paymentRows, verifRows, refundRows, invoiceRows] =
        orderIds.length > 0
          ? await Promise.all([
              db.select().from(payments).where(inArray(payments.orderId, orderIds)).orderBy(desc(payments.createdAt)),
              db
                .select()
                .from(paymentVerifications)
                .where(inArray(paymentVerifications.orderId, orderIds)),
              db
                .select()
                .from(orderRefunds)
                .where(inArray(orderRefunds.orderId, orderIds)),
              db
                .select()
                .from(orderReceiptsInvoices)
                .where(inArray(orderReceiptsInvoices.orderId, orderIds))
            ])
          : [[], [], [], []];

      const latestPaymentByOrderId = new Map<string, typeof payments.$inferSelect>();
      for (const p of paymentRows) {
        if (!latestPaymentByOrderId.has(p.orderId)) {
          latestPaymentByOrderId.set(p.orderId, p);
        }
      }

      const completedRealRefunds = refundRows.filter(
        (r) => r.classification === 'real_external' && r.status === 'completed'
      );
      const refundedOrderIds = new Set(completedRealRefunds.map((r) => r.orderId));

      let drinkSalesCashCents = 0;
      let drinkSalesExternalKhqrCents = 0;
      let drinkSalesCutluyKhqrCents = 0;
      let drinkSalesStripeCents = 0;
      let orderAwaitingCents = 0;
      let excludedSandboxCount = 0;
      let excludedSandboxCents = 0;

      for (const o of orderRows) {
        if (o.paymentClassification === 'simulated_sandbox') {
          excludedSandboxCount += 1;
          if (o.status !== 'canceled' && o.status !== 'pending_payment') {
            excludedSandboxCents += o.totalCents;
          }
          continue;
        }

        if (
          o.verificationStatus === 'staff_verified' ||
          (o.verificationStatus === 'reversed' && refundedOrderIds.has(o.id))
        ) {
          if (o.totalCents <= 0) {
            // Pass-only / points-only $0 orders were prepaid/redeemed separately; do not record a second cash/KHQR sale.
            continue;
          }
          const latestP = latestPaymentByOrderId.get(o.id);
          if (latestP?.provider === 'cash') {
            drinkSalesCashCents += o.totalCents;
          } else if (latestP?.provider === 'cutluy') {
            drinkSalesCutluyKhqrCents += o.totalCents;
          } else if (latestP?.provider === 'stripe') {
            drinkSalesStripeCents += o.totalCents;
          } else {
            drinkSalesExternalKhqrCents += o.totalCents;
          }
        } else if (
          o.status !== 'canceled' &&
          o.verificationStatus !== 'rejected' &&
          o.verificationStatus !== 'reversed'
        ) {
          orderAwaitingCents += o.totalCents;
        }
      }

      let refundedOrderCashCents = 0;
      let refundedOrderExternalKhqrCents = 0;
      let refundedOrderCutluyKhqrCents = 0;
      let refundedOrderStripeCents = 0;
      for (const r of completedRealRefunds) {
        if (r.refundMethod === 'cash') {
          refundedOrderCashCents += r.amountCents;
        } else if (r.refundMethod === 'cutluy_khqr') {
          refundedOrderCutluyKhqrCents += r.amountCents;
        } else if (r.refundMethod === 'stripe') {
          refundedOrderStripeCents += r.amountCents;
        } else {
          refundedOrderExternalKhqrCents += r.amountCents;
        }
      }
      const drinkSalesRefundedCents =
        refundedOrderCashCents +
        refundedOrderExternalKhqrCents +
        refundedOrderCutluyKhqrCents +
        refundedOrderStripeCents;

      let prepaidPassCashCents = 0;
      let prepaidPassExternalKhqrCents = 0;
      let prepaidPassCutluyKhqrCents = 0;
      let prepaidPassRefundedCashCents = 0;
      let prepaidPassRefundedExternalKhqrCents = 0;
      let prepaidPassRefundedCutluyKhqrCents = 0;
      let prepaidPassAwaitingVerificationCents = 0;
      let verifiedPassPurchasesCount = 0;
      let ambiguousLegacyPassSettlementsCount = 0;

      for (const pp of passPurchaseRows) {
        if ((pp.paymentClassification as string) !== 'real_external') {
          continue;
        }
        if (pp.verificationStatus === 'staff_verified' || pp.verificationStatus === 'refunded') {
          verifiedPassPurchasesCount += 1;
          if (
            pp.settlementReviewStatus === 'ambiguous_legacy_review_required' ||
            pp.refundReviewStatus === 'ambiguous_legacy_review_required'
          ) {
            ambiguousLegacyPassSettlementsCount += 1;
          }
          if (pp.paymentMethod === 'cash') {
            prepaidPassCashCents += pp.amountCents;
          } else if (pp.paymentMethod === 'cutluy_khqr') {
            prepaidPassCutluyKhqrCents += pp.amountCents;
          } else {
            prepaidPassExternalKhqrCents += pp.amountCents;
          }

          if (pp.verificationStatus === 'refunded') {
            const rMethod = pp.refundMethod ?? pp.paymentMethod;
            if (rMethod === 'cash') {
              prepaidPassRefundedCashCents += pp.amountCents;
            } else if (rMethod === 'cutluy_khqr') {
              prepaidPassRefundedCutluyKhqrCents += pp.amountCents;
            } else {
              prepaidPassRefundedExternalKhqrCents += pp.amountCents;
            }
          }
        } else if (pp.verificationStatus === 'unverified') {
          // Provider evidence alone (webhook_scanned / webhook_completed) never counts as verified cash or QR revenue.
          prepaidPassAwaitingVerificationCents += pp.amountCents;
        }
      }

      const drinkSalesVerifiedCents =
        drinkSalesCashCents +
        drinkSalesExternalKhqrCents +
        drinkSalesCutluyKhqrCents +
        drinkSalesStripeCents;
      const prepaidPassVerifiedCents =
        prepaidPassCashCents + prepaidPassExternalKhqrCents + prepaidPassCutluyKhqrCents;
      const prepaidPassRefundedCents =
        prepaidPassRefundedCashCents +
        prepaidPassRefundedExternalKhqrCents +
        prepaidPassRefundedCutluyKhqrCents;

      const verifiedCashCents = drinkSalesCashCents + prepaidPassCashCents;
      const verifiedExternalKhqrCents =
        drinkSalesExternalKhqrCents + prepaidPassExternalKhqrCents;
      const verifiedCutluyKhqrCents =
        drinkSalesCutluyKhqrCents + prepaidPassCutluyKhqrCents;
      const verifiedStripeCents = drinkSalesStripeCents;

      const refundedCashCents = refundedOrderCashCents + prepaidPassRefundedCashCents;
      const refundedExternalKhqrCents =
        refundedOrderExternalKhqrCents + prepaidPassRefundedExternalKhqrCents;
      const refundedCutluyKhqrCents =
        refundedOrderCutluyKhqrCents + prepaidPassRefundedCutluyKhqrCents;
      const refundedStripeCents = refundedOrderStripeCents;
      const refundedRealCents = drinkSalesRefundedCents + prepaidPassRefundedCents;

      // Deduplication check: verify no order has multiple active verify_real/record_manual entries
      const seenVerifyOrders = new Set<string>();
      let duplicateLedgerEntriesDetected = 0;
      for (const v of verifRows) {
        if (v.action === 'verify_real' || v.action === 'record_manual') {
          if (seenVerifyOrders.has(v.orderId)) {
            duplicateLedgerEntriesDetected += 1;
          }
          seenVerifyOrders.add(v.orderId);
        }
      }

      const totalVerifiedRealRevenueCents =
        verifiedCashCents + verifiedExternalKhqrCents + verifiedCutluyKhqrCents + verifiedStripeCents;

      const summary: PaymentReconciliationSummaryDto = {
        branchId,
        verifiedCashCents,
        verifiedExternalKhqrCents,
        verifiedCutluyKhqrCents,
        verifiedStripeCents,
        totalVerifiedRealRevenueCents,
        refundedRealCents,
        netVerifiedRealRevenueCents: Math.max(0, totalVerifiedRealRevenueCents - refundedRealCents),
        awaitingVerificationCents: orderAwaitingCents + prepaidPassAwaitingVerificationCents,
        excludedSandboxCount,
        excludedSandboxCents,
        verifiedLedgerEntryCount: verifRows.length + verifiedPassPurchasesCount,
        duplicateLedgerEntriesDetected,
        invoicesIssuedCount: invoiceRows.length,
        drinkSalesCashCents,
        drinkSalesExternalKhqrCents,
        drinkSalesCutluyKhqrCents,
        drinkSalesStripeCents,
        drinkSalesVerifiedCents,
        drinkSalesRefundedCents,
        netDrinkSalesCents: Math.max(0, drinkSalesVerifiedCents - drinkSalesRefundedCents),
        prepaidPassCashCents,
        prepaidPassExternalKhqrCents,
        prepaidPassCutluyKhqrCents,
        prepaidPassVerifiedCents,
        prepaidPassRefundedCashCents,
        prepaidPassRefundedExternalKhqrCents,
        prepaidPassRefundedCutluyKhqrCents,
        prepaidPassRefundedCents,
        netPrepaidPassCents: Math.max(0, prepaidPassVerifiedCents - prepaidPassRefundedCents),
        prepaidPassAwaitingVerificationCents,
        refundedCashCents,
        refundedExternalKhqrCents,
        refundedCutluyKhqrCents,
        refundedStripeCents,
        netVerifiedCashCents: verifiedCashCents - refundedCashCents,
        netVerifiedQrCents:
          verifiedExternalKhqrCents +
          verifiedCutluyKhqrCents -
          (refundedExternalKhqrCents + refundedCutluyKhqrCents),
        ambiguousLegacyPassSettlementsCount
      };

      return { reconciliation: summary };
    }
  );
}
