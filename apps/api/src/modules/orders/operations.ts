import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  computeOrderReceiptSummary,
  type BranchCapacityStatusDto,
  type BranchDisruptionMode,
  type KdsStationCode,
  type OrderDto,
  type OrderPackagingItemDto,
  type OrderPickupCredentialDto,
  type OrderPriorityLevel,
  type OrderStatus,
  type PackagingItemStatus
} from '@coffee/shared';
import {
  createPendingAssignmentForOrder,
  issueDeliveryHandoffPin
} from '../delivery/dispatchService.js';
import type { AppDb } from '../../db/client.js';
import {
  branchIngredientStocks
} from '../../db/catalogRecipesSchema.js';
import {
  branchCapacityConfigs,
  kdsOrderItemTickets,
  orderPackagingItems,
  orderPickupCredentials,
  orderReceiptsInvoices
} from '../../db/operationsPosSchema.js';
import { passRedemptions } from '../../db/loyaltyPassesSchema.js';
import {
  categories,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations,
  products
} from '../../db/schema.js';
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import { recordAuditLog } from '../audit/logger.js';
import { finalizePassAndLoyaltyForOrderMilestone } from '../loyalty/service.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import { syncOrderBranchStockLifecycle } from './stockLedger.js';
import type { DbOrTx } from './queries.js';

const FOOD_CATEGORY_SLUGS = new Set([
  'hot-breakfast',
  'bakery-pastries',
  'sandwiches-bistro',
  'sweet-treats-cakes',
  'oatmeal-parfaits',
  'bakery',
  'food',
  'pastries'
]);

const COLD_CATEGORY_SLUGS = new Set([
  'shaken-espresso',
  'cold-craft',
  'glacier-frappes',
  'botanical-coolers'
]);

export function hashPickupQrToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generatePinCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function generateQrToken(orderNumber: string): string {
  const rand = crypto.randomBytes(12).toString('hex');
  return `KC-PICKUP:${orderNumber}:${rand}`;
}

export async function getOrDefaultBranchCapacityConfig(
  db: DbOrTx,
  merchantId: string,
  branchId: string
) {
  const [existing] = await db
    .select()
    .from(branchCapacityConfigs)
    .where(and(eq(branchCapacityConfigs.merchantId, merchantId), eq(branchCapacityConfigs.branchId, branchId)))
    .limit(1);

  if (existing) {
    return existing;
  }

  return {
    id: branchId,
    merchantId,
    branchId,
    maxConcurrentOrders: 15,
    maxActiveCupsPerWindow: 40,
    windowMinutes: 15,
    baseLeadTimeMinutes: 5,
    throttleThresholdPct: 80,
    throttleExtraMinutes: 5,
    isPaused: false,
    pauseReason: null as string | null,
    pausedUntilAt: null as Date | null,
    disruptionMode: 'none' as BranchDisruptionMode,
    updatedByUserId: null as string | null,
    updatedAt: new Date()
  };
}

export async function evaluateBranchCapacity(
  db: DbOrTx,
  params: {
    merchantId: string;
    branchId: string;
    lockBranchRow?: boolean;
    excludeOrderId?: string;
    incomingCupCount?: number;
  }
): Promise<BranchCapacityStatusDto> {
  if (params.lockBranchRow) {
    // Use FOR NO KEY UPDATE so concurrent capacity checks still serialize without blocking
    // foreign-key FOR KEY SHARE checks on audit_logs/orders/register operations.
    await db.execute(
      sql`SELECT id FROM pickup_locations WHERE id = ${params.branchId} AND merchant_id = ${params.merchantId} FOR NO KEY UPDATE`
    );
  }

  const [branch] = await db
    .select()
    .from(pickupLocations)
    .where(and(eq(pickupLocations.id, params.branchId), eq(pickupLocations.merchantId, params.merchantId)))
    .limit(1);

  if (!branch) {
    throw notFound('LOCATION_NOT_FOUND', 'Selected pickup location was not found.');
  }

  const config = await getOrDefaultBranchCapacityConfig(db, params.merchantId, params.branchId);
  const now = new Date();
  const isPauseExpired = config.pausedUntilAt !== null && config.pausedUntilAt.getTime() <= now.getTime();
  const effectivePaused = config.isPaused && !isPauseExpired;

  // Active in-flight orders at this branch (excluding pending_payment unaccepted unless already accepted)
  const activeOrders = await db
    .select({
      id: orders.id,
      status: orders.status,
      acceptanceStatus: orders.acceptanceStatus,
      createdAt: orders.createdAt
    })
    .from(orders)
    .where(
      and(
        eq(orders.merchantId, params.merchantId),
        eq(orders.pickupLocationId, params.branchId),
        inArray(orders.status, ['paid', 'preparing', 'pending_payment'])
      )
    );

  const countedOrders = activeOrders.filter((o) => {
    if (params.excludeOrderId && o.id === params.excludeOrderId) return false;
    if (o.status === 'pending_payment') {
      return o.acceptanceStatus === 'accepted';
    }
    return o.status === 'paid' || o.status === 'preparing';
  });

  const countedOrderIds = countedOrders.map((o) => o.id);
  let activeCupsCount = 0;
  if (countedOrderIds.length > 0) {
    const windowStart = new Date(now.getTime() - config.windowMinutes * 60_000);
    const items = await db
      .select({
        orderId: orderItems.orderId,
        quantity: orderItems.quantity
      })
      .from(orderItems)
      .where(inArray(orderItems.orderId, countedOrderIds));

    const recentOrderSet = new Set(
      countedOrders.filter((o) => o.createdAt >= windowStart).map((o) => o.id)
    );
    for (const item of items) {
      if (recentOrderSet.has(item.orderId) || countedOrderIds.includes(item.orderId)) {
        activeCupsCount += item.quantity;
      }
    }
  }

  const incomingCups = params.incomingCupCount ?? 0;
  const activeOrdersCount = countedOrders.length;
  const orderLoadPct = Math.round((activeOrdersCount / Math.max(1, config.maxConcurrentOrders)) * 100);
  const cupLoadPct = Math.round((activeCupsCount / Math.max(1, config.maxActiveCupsPerWindow)) * 100);
  const loadPct = Math.min(100, Math.max(orderLoadPct, cupLoadPct));

  const wouldExceedOrders = activeOrdersCount + 1 > config.maxConcurrentOrders;
  const wouldExceedCups = incomingCups > 0 && activeCupsCount + incomingCups > config.maxActiveCupsPerWindow;

  let throttleStatus: BranchCapacityStatusDto['throttleStatus'] = 'normal';
  let estimatedLeadTimeMinutes = config.baseLeadTimeMinutes + Math.floor(activeOrdersCount * 1.5);
  let customerFeedbackEn = `Ready in ~${estimatedLeadTimeMinutes} mins (ASAP counter pickup).`;
  let customerFeedbackKm = `រួចរាល់ក្នុង ~${estimatedLeadTimeMinutes} នាទី (មកទទួលផ្ទាល់)។`;

  if (!branch.isOpen) {
    throttleStatus = 'closed';
    customerFeedbackEn = `${branch.name} is currently closed for pickup orders.`;
    customerFeedbackKm = `សាខា ${branch.name} បិទទទួលការកម្ម៉ង់បណ្តោះអាសន្ន។`;
  } else if (effectivePaused) {
    throttleStatus = 'paused';
    customerFeedbackEn = config.pauseReason
      ? `${branch.name} ordering paused: ${config.pauseReason}`
      : `${branch.name} is temporarily paused for pickup orders.`;
    customerFeedbackKm = config.pauseReason
      ? `ផ្អាកទទួលការកម្ម៉ង់នៅ ${branch.name}៖ ${config.pauseReason}`
      : `សាខា ${branch.name} ផ្អាកទទួលការកម្ម៉ង់បណ្តោះអាសន្ន។`;
  } else if (
    activeOrdersCount >= config.maxConcurrentOrders ||
    activeCupsCount >= config.maxActiveCupsPerWindow ||
    (incomingCups > 0 && (wouldExceedOrders || wouldExceedCups))
  ) {
    throttleStatus = 'at_capacity';
    estimatedLeadTimeMinutes += config.throttleExtraMinutes;
    customerFeedbackEn = `${branch.name} is currently at full bar capacity (${activeOrdersCount}/${config.maxConcurrentOrders} orders). Please wait briefly or choose a nearby branch.`;
    customerFeedbackKm = `សាខា ${branch.name} កំពុងមមាញឹកខ្លាំងពេញសមត្ថភាព (${activeOrdersCount}/${config.maxConcurrentOrders})។ សូមរង់ចាំបន្តិច ឬជ្រើសរើសសាខាជិតបំផុត។`;
  } else if (loadPct >= config.throttleThresholdPct) {
    throttleStatus = 'throttled';
    estimatedLeadTimeMinutes += config.throttleExtraMinutes;
    customerFeedbackEn = `High rush at ${branch.name} — ASAP prep time extended to ~${estimatedLeadTimeMinutes} mins.`;
    customerFeedbackKm = `សាខា ${branch.name} កំពុងមមាញឹក — ពេលវេលារៀបចំ ~${estimatedLeadTimeMinutes} នាទី។`;
  }

  return {
    branchId: branch.id,
    branchName: branch.name,
    isOpen: branch.isOpen,
    isPaused: effectivePaused,
    pauseReason: effectivePaused ? config.pauseReason : null,
    pausedUntilAt: effectivePaused && config.pausedUntilAt ? config.pausedUntilAt.toISOString() : null,
    disruptionMode: (config.disruptionMode ?? 'none') as BranchDisruptionMode,
    maxConcurrentOrders: config.maxConcurrentOrders,
    maxActiveCupsPerWindow: config.maxActiveCupsPerWindow,
    windowMinutes: config.windowMinutes,
    activeOrdersCount,
    activeCupsCount,
    loadPct,
    throttleStatus,
    baseLeadTimeMinutes: config.baseLeadTimeMinutes,
    throttleThresholdPct: config.throttleThresholdPct,
    throttleExtraMinutes: config.throttleExtraMinutes,
    estimatedLeadTimeMinutes,
    customerFeedbackEn,
    customerFeedbackKm
  };
}

export async function assertBranchCanAcceptOrder(
  db: DbOrTx,
  params: {
    merchantId: string;
    branchId: string;
    excludeOrderId?: string;
    incomingCupCount?: number;
  }
): Promise<BranchCapacityStatusDto> {
  const status = await evaluateBranchCapacity(db, {
    merchantId: params.merchantId,
    branchId: params.branchId,
    lockBranchRow: true,
    excludeOrderId: params.excludeOrderId,
    incomingCupCount: params.incomingCupCount
  });

  if (status.throttleStatus === 'closed') {
    throw conflict('LOCATION_CLOSED', status.customerFeedbackEn, { capacity: status });
  }
  if (status.throttleStatus === 'paused') {
    throw conflict('BRANCH_PAUSED', status.customerFeedbackEn, { capacity: status });
  }
  if (status.throttleStatus === 'at_capacity') {
    throw conflict('BRANCH_AT_CAPACITY', status.customerFeedbackEn, { capacity: status });
  }
  return status;
}

function classifyStationForItem(input: {
  categorySlug: string | null;
  temperatureMode: string | null;
  optionLabels: string[];
}): KdsStationCode {
  const slug = (input.categorySlug ?? '').toLowerCase();
  if (FOOD_CATEGORY_SLUGS.has(slug)) {
    return 'bakery_kitchen';
  }
  if (COLD_CATEGORY_SLUGS.has(slug) || input.temperatureMode === 'iced_only') {
    return 'cold_bar';
  }
  const hasIcedOption = input.optionLabels.some((lbl) => /\biced\b/i.test(lbl));
  if (hasIcedOption) {
    return 'cold_bar';
  }
  return 'espresso_bar';
}

export async function ensureOrderOperationalArtifacts(
  db: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    priorityLevel?: OrderPriorityLevel;
  }
): Promise<void> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
    .limit(1);

  if (!order) return;

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.id));

  if (items.length === 0) return;

  const itemIds = items.map((i) => i.id);
  const productIds = Array.from(new Set(items.map((i) => i.productId).filter((v): v is string => Boolean(v))));

  const [optRows, prodRows] = await Promise.all([
    db.select().from(orderItemOptions).where(inArray(orderItemOptions.orderItemId, itemIds)),
    productIds.length > 0
      ? db
          .select({
            id: products.id,
            temperatureMode: products.temperatureMode,
            categorySlug: categories.slug
          })
          .from(products)
          .leftJoin(categories, eq(products.categoryId, categories.id))
          .where(inArray(products.id, productIds))
      : Promise.resolve([])
  ]);

  const prodMap = new Map(prodRows.map((p) => [p.id, p]));
  const optLabelsByItemId = new Map<string, string[]>();
  for (const opt of optRows) {
    const arr = optLabelsByItemId.get(opt.orderItemId) ?? [];
    arr.push(opt.optionLabelSnapshot);
    optLabelsByItemId.set(opt.orderItemId, arr);
  }

  let hotDrinksCount = 0;
  let coldDrinksCount = 0;
  let foodItemsCount = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]!;
    const prod = item.productId ? prodMap.get(item.productId) : undefined;
    const optionLabels = optLabelsByItemId.get(item.id) ?? [];
    const stationCode = classifyStationForItem({
      categorySlug: prod?.categorySlug ?? null,
      temperatureMode: prod?.temperatureMode ?? null,
      optionLabels
    });

    if (stationCode === 'bakery_kitchen') {
      foodItemsCount += item.quantity;
    } else if (stationCode === 'cold_bar') {
      coldDrinksCount += item.quantity;
    } else {
      hotDrinksCount += item.quantity;
    }

    await db
      .insert(kdsOrderItemTickets)
      .values({
        merchantId: params.merchantId,
        orderId: order.id,
        orderItemId: item.id,
        branchId: order.pickupLocationId,
        stationCode,
        status: 'queued',
        priorityLevel: params.priorityLevel ?? (order.priorityLevel as OrderPriorityLevel) ?? 'standard',
        sequenceNum: idx + 1,
        slaTargetSeconds: stationCode === 'bakery_kitchen' ? 300 : 240
      })
      .onConflictDoNothing({ target: kdsOrderItemTickets.orderItemId });
  }

  // Derive packaging checklist items deterministically from ordered items
  const packagingSpecs: Array<{ code: string; name: string; qty: number }> = [];
  if (hotDrinksCount > 0) {
    packagingSpecs.push({
      code: 'hot_cup_sleeve',
      name: 'Hot Cup, Sip Lid & Kraft Sleeve',
      qty: hotDrinksCount
    });
  }
  if (coldDrinksCount > 0) {
    packagingSpecs.push({
      code: 'cold_cup_lid',
      name: 'Recyclable Cold Cup & Lid',
      qty: coldDrinksCount
    });
  }
  if (hotDrinksCount + coldDrinksCount >= 2) {
    packagingSpecs.push({
      code: 'cup_carrier',
      name: 'Molded Fiber 2-Cup Carrier',
      qty: Math.ceil((hotDrinksCount + coldDrinksCount) / 2)
    });
  }
  if (foodItemsCount > 0) {
    packagingSpecs.push({
      code: 'pastry_bistro_bag',
      name: 'Artisan Kraft Bag & Napkin Set',
      qty: foodItemsCount
    });
  }

  for (const spec of packagingSpecs) {
    await db
      .insert(orderPackagingItems)
      .values({
        merchantId: params.merchantId,
        orderId: order.id,
        packagingCode: spec.code,
        packagingName: spec.name,
        requiredQty: spec.qty,
        packedQty: 0,
        status: 'pending'
      })
      .onConflictDoNothing({ target: [orderPackagingItems.orderId, orderPackagingItems.packagingCode] });
  }
}

export async function ensureOrderReceiptSnapshot(
  db: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    documentType?: 'receipt' | 'tax_invoice' | 'credit_note';
    customerTaxName?: string | null;
    customerTaxId?: string | null;
    issuedByUserId?: string | null;
  }
) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
    .limit(1);

  if (!order) {
    throw notFound('ORDER_NOT_FOUND', 'Order not found.');
  }

  const docType = params.documentType ?? 'receipt';
  const invoiceSuffix =
    docType === 'credit_note'
      ? `CN-${order.orderNumber}`
      : docType === 'tax_invoice'
        ? `INV-${order.orderNumber}`
        : `RCP-${order.orderNumber}`;
  const receiptNumber = `RCP-${order.orderNumber}`;

  const [existing] = await db
    .select()
    .from(orderReceiptsInvoices)
    .where(
      and(
        eq(orderReceiptsInvoices.merchantId, params.merchantId),
        eq(orderReceiptsInvoices.invoiceNumber, invoiceSuffix)
      )
    )
    .limit(1);

  if (existing && !params.customerTaxName && !params.customerTaxId) {
    return existing;
  }

  const [items, latestPaymentRows, passRedRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db
      .select({
        provider: payments.provider,
        status: payments.status
      })
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .orderBy(desc(payments.createdAt))
      .limit(1),
    db
      .select({ drinksCount: passRedemptions.drinksCount })
      .from(passRedemptions)
      .where(eq(passRedemptions.orderId, order.id))
      .limit(1)
  ]);
  const itemIds = items.map((i) => i.id);
  const optRows =
    itemIds.length > 0
      ? await db.select().from(orderItemOptions).where(inArray(orderItemOptions.orderItemId, itemIds))
      : [];

  const latestPayment = latestPaymentRows[0] ?? null;
  const receiptSummary = computeOrderReceiptSummary({
    status: order.status as OrderDto['status'],
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents ?? 0,
    deliveryFeeCents: order.deliveryFeeCents ?? 0,
    serviceChargeCents: order.serviceChargeCents ?? 0,
    exclusiveTaxCents: order.exclusiveTaxCents ?? 0,
    inclusiveTaxCents: order.inclusiveTaxCents ?? 0,
    tipCents: order.tipCents ?? 0,
    passCoveredCents: order.passCoveredCents ?? 0,
    loyaltyDiscountCents: order.loyaltyDiscountCents ?? 0,
    totalCents: order.totalCents,
    checkoutCurrency: order.checkoutCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
    checkoutTotalMinor: order.checkoutTotalMinor,
    exchangeRateKhrPerUsd: order.exchangeRateKhrPerUsd,
    paymentClassification: (order.paymentClassification as OrderDto['paymentClassification']) ?? 'real_external',
    verificationStatus: (order.verificationStatus as OrderDto['verificationStatus']) ?? 'unverified',
    latestPayment: latestPayment
      ? ({ provider: latestPayment.provider as NonNullable<OrderDto['latestPayment']>['provider'] } as OrderDto['latestPayment'])
      : null,
    pricingBreakdown: order.pricingBreakdownJson,
    receiptInvoice: null
  });

  const resolvedCheckoutCurrency = receiptSummary.checkoutCurrency;
  const resolvedCheckoutTotalMinor =
    resolvedCheckoutCurrency === 'KHR'
      ? (receiptSummary.khrTotalRiel ?? 0)
      : order.totalCents;

  const snapshotJson: Record<string, unknown> = existing?.snapshotJson
    ? existing.snapshotJson
    : {
        orderNumber: order.orderNumber,
        pickupName: order.pickupName,
        branchName: order.pickupLocationNameSnapshot,
        branchAddress: order.pickupLocationAddressSnapshot,
        subtotalCents: order.subtotalCents,
        discountCents: order.discountCents ?? 0,
        deliveryFeeCents: order.deliveryFeeCents ?? 0,
        fulfillmentMode: order.fulfillmentMode,
        deliveryAddressSnapshot: order.deliveryAddressSnapshotJson ?? null,
        serviceChargeCents: order.serviceChargeCents ?? 0,
        exclusiveTaxCents: order.exclusiveTaxCents ?? 0,
        inclusiveTaxCents: order.inclusiveTaxCents ?? 0,
        tipCents: order.tipCents ?? 0,
        grossTotalCents: receiptSummary.grossTotalCents,
        passCoveredCents: receiptSummary.passCoveredCents,
        passDrinksCovered: receiptSummary.passDrinksCovered ?? passRedRows[0]?.drinksCount ?? null,
        passName: receiptSummary.passName,
        loyaltyDiscountCents: receiptSummary.loyaltyDiscountCents,
        redeemedPoints: receiptSummary.redeemedPoints,
        totalCents: order.totalCents,
        amountDueCents: receiptSummary.amountDueCents,
        checkoutCurrency: resolvedCheckoutCurrency,
        checkoutTotalMinor: resolvedCheckoutTotalMinor,
        exchangeRateKhrPerUsd:
          order.exchangeRateKhrPerUsd ?? order.pricingBreakdownJson?.exchangeRateKhrPerUsd ?? null,
        isZeroBalanceRedemption: receiptSummary.isZeroBalanceRedemption,
        paymentSummaryLabel: receiptSummary.receiptPaymentLabel,
        pricingBreakdown: order.pricingBreakdownJson,
        items: items.map((item) => ({
          productName: item.productNameSnapshot,
          quantity: item.quantity,
          unitTotalCents: item.unitTotalCentsSnapshot,
          lineTotalCents: item.lineTotalCentsSnapshot,
          bundleName: item.bundleNameSnapshot,
          bundleSlotName: item.bundleSlotNameSnapshot,
          options: optRows
            .filter((o) => o.orderItemId === item.id)
            .map((o) => ({
              groupName: o.groupNameSnapshot,
              optionLabel: o.optionLabelSnapshot,
              priceDeltaCents: o.priceDeltaCentsSnapshot,
              quantity: o.quantity
            }))
        }))
      };

  if (existing) {
    const [updated] = await db
      .update(orderReceiptsInvoices)
      .set({
        customerTaxName: params.customerTaxName ?? existing.customerTaxName,
        customerTaxId: params.customerTaxId ?? existing.customerTaxId,
        paymentClassification: order.paymentClassification as 'simulated_sandbox' | 'real_external',
        verificationStatus: order.verificationStatus as OrderDto['verificationStatus'] & string,
        snapshotJson
      })
      .where(eq(orderReceiptsInvoices.id, existing.id))
      .returning();
    return updated!;
  }

  const [created] = await db
    .insert(orderReceiptsInvoices)
    .values({
      merchantId: params.merchantId,
      orderId: order.id,
      receiptNumber,
      invoiceNumber: invoiceSuffix,
      documentType: docType,
      customerTaxName: params.customerTaxName ?? null,
      customerTaxId: params.customerTaxId ?? null,
      paymentClassification: order.paymentClassification as 'simulated_sandbox' | 'real_external',
      verificationStatus: (order.verificationStatus ?? 'unverified') as NonNullable<
        OrderDto['verificationStatus']
      >,
      totalCents: order.totalCents,
      checkoutCurrency: resolvedCheckoutCurrency,
      checkoutTotalMinor: resolvedCheckoutTotalMinor,
      snapshotJson,
      issuedByUserId: params.issuedByUserId ?? null
    })
    .returning();

  return created!;
}

export async function issuePickupCredentialForOrder(
  db: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    ttlMinutes?: number;
    supersedeExisting?: boolean;
  }
): Promise<OrderPickupCredentialDto> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
    .limit(1);

  if (!order) {
    throw notFound('ORDER_NOT_FOUND', 'Order not found.');
  }

  if (order.fulfillmentMode === 'delivery') {
    const now = new Date();
    const assignment = order.pickupLocationId
      ? await createPendingAssignmentForOrder(db, {
          merchantId: params.merchantId,
          orderId: order.id,
          branchId: order.pickupLocationId
        })
      : null;
    const pinCred = await issueDeliveryHandoffPin(db, {
      merchantId: params.merchantId,
      orderId: order.id,
      assignmentId: assignment?.id ?? null,
      supersedeExisting: params.supersedeExisting
    });
    await db
      .update(orders)
      .set({
        handoffStatus: 'awaiting_verification',
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    return {
      id: pinCred.id,
      orderId: pinCred.orderId,
      branchId: order.pickupLocationId,
      pinCode: pinCred.pinCode,
      qrToken: null,
      status: pinCred.status as OrderPickupCredentialDto['status'],
      customerAcknowledgedAt: null,
      expiresAt: pinCred.expiresAt.toISOString(),
      extendedUntilAt: null,
      extensionReason: null,
      reminderSentAt: null,
      consumedAt: pinCred.consumedAt?.toISOString() ?? null,
      consumedByUserId: pinCred.consumedByUserId
    };
  }

  const existingRows = await db
    .select()
    .from(orderPickupCredentials)
    .where(eq(orderPickupCredentials.orderId, order.id))
    .orderBy(desc(orderPickupCredentials.createdAt));

  const now = new Date();
  const activeExisting = existingRows.find(
    (c) => (c.status === 'active' || c.status === 'acknowledged') && (c.extendedUntilAt ?? c.expiresAt) > now
  );

  if (activeExisting && !params.supersedeExisting) {
    return {
      id: activeExisting.id,
      orderId: activeExisting.orderId,
      branchId: activeExisting.branchId,
      pinCode: activeExisting.pinCode,
      qrToken: activeExisting.qrToken,
      status: activeExisting.status,
      customerAcknowledgedAt: activeExisting.customerAcknowledgedAt?.toISOString() ?? null,
      expiresAt: activeExisting.expiresAt.toISOString(),
      extendedUntilAt: activeExisting.extendedUntilAt?.toISOString() ?? null,
      extensionReason: activeExisting.extensionReason,
      reminderSentAt: activeExisting.reminderSentAt?.toISOString() ?? null,
      consumedAt: activeExisting.consumedAt?.toISOString() ?? null,
      consumedByUserId: activeExisting.consumedByUserId
    };
  }

  if (existingRows.length > 0) {
    await db
      .update(orderPickupCredentials)
      .set({ status: 'superseded', updatedAt: now })
      .where(
        and(
          eq(orderPickupCredentials.orderId, order.id),
          inArray(orderPickupCredentials.status, ['active', 'acknowledged'])
        )
      );
  }

  const ttlMs = (params.ttlMinutes ?? 45) * 60_000;
  const expiresAt = new Date(now.getTime() + ttlMs);
  const pinCode = generatePinCode();
  const qrToken = generateQrToken(order.orderNumber);
  const tokenHash = hashPickupQrToken(qrToken);

  const [created] = await db
    .insert(orderPickupCredentials)
    .values({
      merchantId: params.merchantId,
      orderId: order.id,
      branchId: order.pickupLocationId,
      pinCode,
      qrToken,
      tokenHash,
      status: 'active',
      expiresAt
    })
    .returning();

  await db
    .update(orders)
    .set({
      pickupDeadlineAt: order.pickupDeadlineAt ?? expiresAt,
      handoffStatus: order.handoffStatus === 'customer_acknowledged' ? 'customer_acknowledged' : 'awaiting_verification',
      updatedAt: now
    })
    .where(eq(orders.id, order.id));

  return {
    id: created!.id,
    orderId: created!.orderId,
    branchId: created!.branchId,
    pinCode: created!.pinCode,
    qrToken: created!.qrToken,
    status: created!.status,
    customerAcknowledgedAt: created!.customerAcknowledgedAt?.toISOString() ?? null,
    expiresAt: created!.expiresAt.toISOString(),
    extendedUntilAt: created!.extendedUntilAt?.toISOString() ?? null,
    extensionReason: created!.extensionReason,
    reminderSentAt: created!.reminderSentAt?.toISOString() ?? null,
    consumedAt: created!.consumedAt?.toISOString() ?? null,
    consumedByUserId: created!.consumedByUserId
  };
}

export async function acknowledgePickupByCustomer(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    customerId: string;
  }
) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .limit(1);

    if (!order || order.customerId !== params.customerId) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    if (order.status !== 'ready_for_pickup') {
      throw conflict(
        'ORDER_NOT_READY_FOR_PICKUP',
        `Order ${order.orderNumber} is currently ${order.status} and is not ready for pickup yet.`
      );
    }

    const credential = await issuePickupCredentialForOrder(tx, {
      merchantId: params.merchantId,
      orderId: order.id
    });

    const now = new Date();
    await tx
      .update(orderPickupCredentials)
      .set({
        status: 'acknowledged',
        customerAcknowledgedAt: now,
        updatedAt: now
      })
      .where(eq(orderPickupCredentials.id, credential.id));

    await tx
      .update(orders)
      .set({
        handoffStatus: 'customer_acknowledged',
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: order.id,
      fromStatus: 'ready_for_pickup',
      toStatus: 'ready_for_pickup',
      actorType: 'customer',
      actorId: params.customerId,
      note: 'Customer acknowledged pickup readiness and presented pickup code'
    });

    return { credentialId: credential.id };
  });
}

export async function verifyPickupHandoffByStaff(
  db: AppDb,
  params: {
    merchantId: string;
    orderId?: string;
    code: string;
    staffUserId: string;
    staffBranchId?: string;
    allowedBranchIds: string[] | null;
    note?: string;
    allowStagingLoyaltyRules?: boolean;
    appBaseUrl?: string;
  }
): Promise<{
  orderId: string;
  pickupLocationId: string | null;
  orderNumber: string;
  customerId: string;
  isSimulatedHandoff: boolean;
}> {
  const txOutcome = await db.transaction(async (tx) => {
    const normalizedCode = params.code.trim();
    const tokenHash = hashPickupQrToken(normalizedCode);

    let targetOrderId = params.orderId ?? null;
    if (!targetOrderId) {
      const [credMatch] = await tx
        .select({ orderId: orderPickupCredentials.orderId })
        .from(orderPickupCredentials)
        .where(
          and(
            eq(orderPickupCredentials.merchantId, params.merchantId),
            sql`(${orderPickupCredentials.tokenHash} = ${tokenHash} OR ${orderPickupCredentials.pinCode} = ${normalizedCode})`
          )
        )
        .orderBy(desc(orderPickupCredentials.createdAt))
        .limit(1);
      targetOrderId = credMatch?.orderId ?? null;
    }

    if (!targetOrderId) {
      throw notFound('ORDER_NOT_FOUND', 'No matching order or pickup code was found.');
    }

    // Always lock orders row before order_pickup_credentials to prevent deadlocks
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, targetOrderId), eq(orders.merchantId, params.merchantId)))
      .for('update')
      .limit(1);

    if (!orderRow) {
      throw notFound('ORDER_NOT_FOUND', 'No matching order or pickup code was found.');
    }

    if (orderRow.fulfillmentMode === 'delivery') {
      throw conflict(
        'DELIVERY_USE_DRIVER_HANDOFF',
        `Order ${orderRow.orderNumber} is a delivery order and must be handed off by the assigned driver with the customer delivery PIN.`
      );
    }

    if (
      params.allowedBranchIds !== null &&
      (!orderRow.pickupLocationId || !params.allowedBranchIds.includes(orderRow.pickupLocationId))
    ) {
      throw conflict(
        'WRONG_PICKUP_BRANCH',
        `Order ${orderRow.orderNumber} belongs to ${orderRow.pickupLocationNameSnapshot ?? 'another branch'}, outside your authorized branch scope.`
      );
    }

    if (
      params.staffBranchId &&
      orderRow.pickupLocationId &&
      params.staffBranchId !== orderRow.pickupLocationId
    ) {
      throw conflict(
        'WRONG_PICKUP_BRANCH',
        `Order ${orderRow.orderNumber} must be collected at ${orderRow.pickupLocationNameSnapshot ?? 'its assigned branch'}, not this counter.`
      );
    }

    if (orderRow.status === 'completed' || orderRow.handoffStatus === 'handed_off') {
      throw conflict(
        'PICKUP_CODE_ALREADY_USED',
        `Order ${orderRow.orderNumber} has already completed pickup handoff.`
      );
    }

    if (orderRow.handoffStatus === 'no_show') {
      throw conflict(
        'ORDER_MARKED_NO_SHOW',
        `Order ${orderRow.orderNumber} was marked no-show and cannot complete pickup handoff.`
      );
    }

    if (orderRow.status !== 'ready_for_pickup') {
      throw conflict(
        'ORDER_NOT_READY_FOR_PICKUP',
        `Order ${orderRow.orderNumber} is currently ${orderRow.status} and cannot complete handoff.`
      );
    }

    const credentials = await tx
      .select()
      .from(orderPickupCredentials)
      .where(eq(orderPickupCredentials.orderId, orderRow.id))
      .orderBy(desc(orderPickupCredentials.createdAt))
      .for('update');

    const latestCred = credentials[0];
    if (!latestCred) {
      throw conflict(
        'PICKUP_CREDENTIAL_MISSING',
        'No active pickup verification code exists for this order.'
      );
    }

    if (latestCred.status === 'consumed') {
      throw conflict(
        'PICKUP_CODE_ALREADY_USED',
        'This pickup verification code has already been used.'
      );
    }

    const effectiveExpiry = latestCred.extendedUntilAt ?? latestCred.expiresAt;
    const now = new Date();
    if (latestCred.status === 'expired' || now.getTime() > effectiveExpiry.getTime()) {
      await tx
        .update(orderPickupCredentials)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(orderPickupCredentials.id, latestCred.id));
      await tx
        .update(orders)
        .set({ handoffStatus: 'expired', updatedAt: now })
        .where(eq(orders.id, orderRow.id));
      return { expired: true as const };
    }

    const pinMatches = latestCred.pinCode === normalizedCode;
    const qrMatches = latestCred.tokenHash === tokenHash || latestCred.qrToken === normalizedCode;
    if (!pinMatches && !qrMatches) {
      throw badRequest('INVALID_PICKUP_CODE', 'Pickup PIN or QR code does not match this order.');
    }

    // Real cash / external QR / CutLuy orders require manual staff payment verification prior to handoff
    if (
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus !== 'staff_verified'
    ) {
      throw conflict(
        'PAYMENT_VERIFICATION_REQUIRED',
        `Order ${orderRow.orderNumber} requires staff payment verification before completing pickup handoff.`
      );
    }

    const [consumedCred] = await tx
      .update(orderPickupCredentials)
      .set({
        status: 'consumed',
        consumedAt: now,
        consumedByUserId: params.staffUserId,
        consumedBranchId: params.staffBranchId ?? orderRow.pickupLocationId,
        updatedAt: now
      })
      .where(
        and(
          eq(orderPickupCredentials.id, latestCred.id),
          inArray(orderPickupCredentials.status, ['active', 'acknowledged'])
        )
      )
      .returning({ id: orderPickupCredentials.id });

    if (!consumedCred) {
      throw conflict(
        'PICKUP_CODE_ALREADY_USED',
        'This pickup verification code has already been used.'
      );
    }

    const [updatedOrder] = await tx
      .update(orders)
      .set({
        status: 'completed',
        preparationStatus: 'completed',
        handoffStatus: 'handed_off',
        handoffCompletedAt: now,
        handoffVerifiedByUserId: params.staffUserId,
        version: orderRow.version + 1,
        updatedAt: now
      })
      .where(
        and(
          eq(orders.id, orderRow.id),
          eq(orders.status, 'ready_for_pickup'),
          sql`${orders.handoffStatus} NOT IN ('handed_off', 'no_show')`
        )
      )
      .returning();

    if (!updatedOrder) {
      throw conflict('CONCURRENT_MODIFICATION', 'Order pickup state changed concurrently.');
    }

    await tx
      .update(kdsOrderItemTickets)
      .set({
        status: 'packed',
        packedAt: now,
        updatedAt: now
      })
      .where(
        and(
          eq(kdsOrderItemTickets.orderId, orderRow.id),
          inArray(kdsOrderItemTickets.status, ['queued', 'in_progress', 'ready'])
        )
      );

    await syncOrderBranchStockLifecycle(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      phase: 'consume_all',
      actorUserId: params.staffUserId
    });

    await finalizePassAndLoyaltyForOrderMilestone(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      milestone: 'verified_pickup',
      actorUserId: params.staffUserId,
      allowStagingLoyaltyRules: params.allowStagingLoyaltyRules,
      now
    });

    const isSimulatedHandoff = orderRow.paymentClassification === 'simulated_sandbox';

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: 'ready_for_pickup',
      toStatus: 'completed',
      actorType: 'staff',
      actorId: params.staffUserId,
      note: isSimulatedHandoff
        ? `Simulated Sandbox handoff verified (${params.note ?? 'PIN/QR verified'})`
        : `Pickup handoff verified via ${pinMatches ? 'PIN' : 'QR'}${params.note ? `: ${params.note}` : ''}`
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.staffUserId,
      actorType: 'merchant_staff',
      action: 'order.pickup.verified_handoff',
      targetType: 'order',
      targetId: orderRow.id,
      metadata: {
        orderNumber: orderRow.orderNumber,
        method: pinMatches ? 'pin' : 'qr',
        isSimulatedHandoff
      }
    });

    await enqueueOrderStatusNotifications(tx, {
      merchantId: params.merchantId,
      orderId: updatedOrder.id,
      status: 'completed',
      dedupeKey: `order:${updatedOrder.id}:pickup-handoff:v${updatedOrder.version}`,
      appBaseUrl: params.appBaseUrl
    });

    return {
      expired: false as const,
      result: {
        orderId: updatedOrder.id,
        pickupLocationId: updatedOrder.pickupLocationId,
        orderNumber: updatedOrder.orderNumber,
        customerId: updatedOrder.customerId,
        isSimulatedHandoff
      }
    };
  });

  if (txOutcome.expired) {
    throw conflict(
      'PICKUP_CODE_EXPIRED',
      'Pickup code has expired. Staff must extend the pickup window or reissue a fresh code.'
    );
  }

  return txOutcome.result;
}

export async function acceptOrderByStaff(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    staffUserId: string;
    allowedBranchIds: string[] | null;
  }
) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .limit(1);

    if (!order) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    if (
      params.allowedBranchIds !== null &&
      (!order.pickupLocationId || !params.allowedBranchIds.includes(order.pickupLocationId))
    ) {
      throw notFound('ORDER_NOT_FOUND', 'Order is outside your authorized branch scope.');
    }

    if (order.status === 'canceled' || order.status === 'completed') {
      throw conflict('ORDER_NOT_ACCEPTABLE', `Order ${order.orderNumber} is already ${order.status}.`);
    }

    if (order.acceptanceStatus === 'accepted') {
      await ensureOrderOperationalArtifacts(tx, {
        merchantId: params.merchantId,
        orderId: order.id
      });
      return { orderId: order.id, alreadyAccepted: true, pickupLocationId: order.pickupLocationId, orderNumber: order.orderNumber, customerId: order.customerId, status: order.status as OrderStatus };
    }

    const items = await tx
      .select({ quantity: orderItems.quantity })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    const cupCount = items.reduce((s, i) => s + i.quantity, 0);

    if (order.pickupLocationId) {
      await assertBranchCanAcceptOrder(tx, {
        merchantId: params.merchantId,
        branchId: order.pickupLocationId,
        excludeOrderId: order.id,
        incomingCupCount: cupCount
      });
    }

    const now = new Date();
    const [updated] = await tx
      .update(orders)
      .set({
        acceptanceStatus: 'accepted',
        preparationStatus: order.preparationStatus === 'queued' ? 'accepted' : order.preparationStatus,
        acceptedAt: now,
        acceptedByUserId: params.staffUserId,
        version: order.version + 1,
        updatedAt: now
      })
      .where(eq(orders.id, order.id))
      .returning();

    await ensureOrderOperationalArtifacts(tx, {
      merchantId: params.merchantId,
      orderId: order.id
    });

    await syncOrderBranchStockLifecycle(tx, {
      merchantId: params.merchantId,
      orderId: order.id,
      phase: 'reserve',
      actorUserId: params.staffUserId
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: order.id,
      fromStatus: order.status,
      toStatus: order.status,
      actorType: 'staff',
      actorId: params.staffUserId,
      note: 'Order accepted for preparation at branch counter'
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: params.staffUserId,
      actorType: 'merchant_staff',
      action: 'order.accepted',
      targetType: 'order',
      targetId: order.id,
      metadata: { orderNumber: order.orderNumber }
    });

    return {
      orderId: updated!.id,
      alreadyAccepted: false,
      pickupLocationId: updated!.pickupLocationId,
      orderNumber: updated!.orderNumber,
      customerId: updated!.customerId,
      status: updated!.status as OrderStatus
    };
  });
}

export async function updateOrderPackagingChecklist(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    staffUserId: string;
    allowedBranchIds: string[] | null;
    items: Array<{
      packagingCode: string;
      status: PackagingItemStatus;
      packedQty: number;
      substitutePackagingCode?: string | null;
      substitutePackagingName?: string | null;
      note?: string | null;
    }>;
  }
): Promise<OrderPackagingItemDto[]> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .limit(1);

    if (!order) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    if (
      params.allowedBranchIds !== null &&
      (!order.pickupLocationId || !params.allowedBranchIds.includes(order.pickupLocationId))
    ) {
      throw notFound('ORDER_NOT_FOUND', 'Order is outside your authorized branch scope.');
    }

    await ensureOrderOperationalArtifacts(tx, {
      merchantId: params.merchantId,
      orderId: order.id
    });

    const now = new Date();
    for (const entry of params.items) {
      if (entry.status === 'substituted' && !entry.substitutePackagingCode && !entry.substitutePackagingName) {
        throw badRequest(
          'SUBSTITUTE_PACKAGING_REQUIRED',
          `Provide substitute packaging details for ${entry.packagingCode}.`
        );
      }

      const [existingPkg] = await tx
        .select()
        .from(orderPackagingItems)
        .where(
          and(
            eq(orderPackagingItems.orderId, order.id),
            eq(orderPackagingItems.packagingCode, entry.packagingCode)
          )
        )
        .limit(1);

      if (!existingPkg) {
        throw notFound(
          'PACKAGING_ITEM_NOT_FOUND',
          `Packaging item "${entry.packagingCode}" is not on this order.`
        );
      }

      await tx
        .update(orderPackagingItems)
        .set({
          status: entry.status,
          packedQty: entry.packedQty,
          substitutePackagingCode: entry.substitutePackagingCode ?? null,
          substitutePackagingName: entry.substitutePackagingName ?? null,
          note: entry.note ?? existingPkg.note,
          verifiedByUserId: params.staffUserId,
          updatedAt: now
        })
        .where(eq(orderPackagingItems.id, existingPkg.id));
    }

    const updatedRows = await tx
      .select()
      .from(orderPackagingItems)
      .where(eq(orderPackagingItems.orderId, order.id))
      .orderBy(asc(orderPackagingItems.createdAt));

    const allSatisfied =
      updatedRows.length > 0 &&
      updatedRows.every((r) => r.status === 'packed' || r.status === 'substituted');

    await tx
      .update(orders)
      .set({
        packagingCompletedAt: allSatisfied ? now : null,
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    await syncOrderBranchStockLifecycle(tx, {
      merchantId: params.merchantId,
      orderId: order.id,
      phase: 'sync_packaging',
      actorUserId: params.staffUserId
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: params.staffUserId,
      actorType: 'merchant_staff',
      action: 'order.packaging.updated',
      targetType: 'order',
      targetId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        allSatisfied,
        updates: params.items.map((i) => ({ code: i.packagingCode, status: i.status }))
      }
    });

    const stocks = order.pickupLocationId
      ? await tx
          .select()
          .from(branchIngredientStocks)
          .where(
            and(
              eq(branchIngredientStocks.merchantId, params.merchantId),
              eq(branchIngredientStocks.branchId, order.pickupLocationId)
            )
          )
      : [];
    const stockMap = new Map(stocks.map((s) => [s.ingredientCode, s]));

    return updatedRows.map((r) => {
      const stockRow = stockMap.get(r.packagingCode);
      const stockAvailable = stockRow
        ? Math.max(0, stockRow.onHandQuantity - stockRow.reservedQuantity)
        : null;
      return {
        id: r.id,
        orderId: r.orderId,
        packagingCode: r.packagingCode,
        packagingName: r.packagingName,
        requiredQty: r.requiredQty,
        packedQty: r.packedQty,
        status: r.status,
        substitutePackagingCode: r.substitutePackagingCode,
        substitutePackagingName: r.substitutePackagingName,
        stockAvailable,
        note: r.note,
        verifiedByUserId: r.verifiedByUserId,
        updatedAt: r.updatedAt.toISOString()
      };
    });
  });
}
