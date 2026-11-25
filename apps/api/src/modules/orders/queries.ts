import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  estimateOrderPrepMinutes,
  type FulfillmentMode,
  type KdsStationTicketDto,
  type OrderAcceptanceStatus,
  type OrderActorType,
  type OrderDto,
  type OrderExceptionDto,
  type OrderExceptionStatus,
  type OrderHandoffStatus,
  type OrderItemDto,
  type OrderItemOptionDto,
  type OrderPackagingItemDto,
  type OrderPickupCredentialDto,
  type OrderPreparationStatus,
  type OrderPriorityLevel,
  type OrderReceiptInvoiceDto,
  type OrderRefundDto,
  type OrderSourcePlatform,
  type OrderStatus,
  type OrderStatusEventDto,
  type PaymentClassification,
  type PaymentSummaryDto,
  type PaymentVerificationStatus
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { branchIngredientStocks } from '../../db/catalogRecipesSchema.js';
import {
  kdsOrderItemTickets,
  orderExceptions,
  orderPackagingItems,
  orderPickupCredentials,
  orderReceiptsInvoices,
  orderRefunds
} from '../../db/operationsPosSchema.js';
import { deliveryHandoffCredentials } from '../../db/deliveryLogisticsSchema.js';
import { hydrateDeliveryAssignmentsByOrderIds } from '../delivery/dispatchService.js';
import {
  authIdentities,
  authUsers,
  customers,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  payments
} from '../../db/schema.js';

export type DbOrTx = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export async function loadOrdersDtos(
  db: DbOrTx,
  filter: {
    merchantId?: string;
    orderId?: string;
    orderIds?: string[];
    customerId?: string;
    branchIds?: string[];
    statuses?: OrderStatus[];
    fulfillmentMode?: FulfillmentMode;
    limit?: number;
    includeEvents?: boolean;
    includePickupSecret?: boolean;
    includeDeliveryDetails?: boolean;
    oldestFirst?: boolean;
  }
): Promise<OrderDto[]> {
  if (filter.branchIds && filter.branchIds.length === 0) {
    return [];
  }
  if (filter.orderIds && filter.orderIds.length === 0) {
    return [];
  }

  const conditions = [];
  if (filter.merchantId) {
    conditions.push(eq(orders.merchantId, filter.merchantId));
  }
  if (filter.orderId) {
    conditions.push(eq(orders.id, filter.orderId));
  }
  if (filter.orderIds && filter.orderIds.length > 0) {
    conditions.push(inArray(orders.id, filter.orderIds));
  }
  if (filter.customerId) {
    conditions.push(eq(orders.customerId, filter.customerId));
  }
  if (filter.branchIds && filter.branchIds.length > 0) {
    conditions.push(inArray(orders.pickupLocationId, filter.branchIds));
  }
  if (filter.statuses && filter.statuses.length > 0) {
    conditions.push(inArray(orders.status, filter.statuses));
  }
  if (filter.fulfillmentMode) {
    conditions.push(eq(orders.fulfillmentMode, filter.fulfillmentMode));
  }

  const orderRows = await db
    .select()
    .from(orders)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(filter.oldestFirst ? asc(orders.createdAt) : desc(orders.createdAt))
    .limit(filter.limit ?? (filter.orderIds ? Math.max(100, filter.orderIds.length) : 100));

  if (orderRows.length === 0) {
    return [];
  }

  const orderIds = orderRows.map((o) => o.id);
  const merchantIds = Array.from(new Set(orderRows.map((o) => o.merchantId)));
  const customerIds = Array.from(new Set(orderRows.map((o) => o.customerId)));
  const hasDeliveryOrders = orderRows.some((o) => o.fulfillmentMode === 'delivery');
  const deliveryOrderIds = hasDeliveryOrders
    ? orderRows.filter((o) => o.fulfillmentMode === 'delivery').map((o) => o.id)
    : [];
  const needsQueueEta = orderRows.some(
    (o) => o.status === 'pending_payment' || o.status === 'paid' || o.status === 'preparing'
  );
  const branchIdsForEta = Array.from(
    new Set(orderRows.map((o) => o.pickupLocationId).filter((v): v is string => Boolean(v)))
  );
  const allOrdersHaveBranch =
    branchIdsForEta.length > 0 && orderRows.every((o) => Boolean(o.pickupLocationId));

  const [
    itemRows,
    paymentRows,
    eventRows,
    credentialRows,
    ticketRows,
    packagingRows,
    receiptRows,
    exceptionRows,
    refundRows,
    deliveryAssignmentsMap,
    deliveryCredRows,
    customerContactRows,
    tgIdentityRows,
    activeQueueRows
  ] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
    db
      .select()
      .from(payments)
      .where(inArray(payments.orderId, orderIds))
      .orderBy(desc(payments.createdAt)),
    filter.includeEvents
      ? db
          .select()
          .from(orderStatusEvents)
          .where(inArray(orderStatusEvents.orderId, orderIds))
          .orderBy(asc(orderStatusEvents.createdAt))
      : Promise.resolve([]),
    db
      .select()
      .from(orderPickupCredentials)
      .where(inArray(orderPickupCredentials.orderId, orderIds))
      .orderBy(desc(orderPickupCredentials.createdAt)),
    db
      .select()
      .from(kdsOrderItemTickets)
      .where(inArray(kdsOrderItemTickets.orderId, orderIds))
      .orderBy(asc(kdsOrderItemTickets.sequenceNum), asc(kdsOrderItemTickets.createdAt)),
    db
      .select()
      .from(orderPackagingItems)
      .where(inArray(orderPackagingItems.orderId, orderIds))
      .orderBy(asc(orderPackagingItems.createdAt)),
    db
      .select()
      .from(orderReceiptsInvoices)
      .where(inArray(orderReceiptsInvoices.orderId, orderIds))
      .orderBy(desc(orderReceiptsInvoices.issuedAt)),
    db
      .select()
      .from(orderExceptions)
      .where(
        and(inArray(orderExceptions.merchantId, merchantIds), inArray(orderExceptions.orderId, orderIds))
      )
      .orderBy(desc(orderExceptions.createdAt)),
    db
      .select()
      .from(orderRefunds)
      .where(and(inArray(orderRefunds.merchantId, merchantIds), inArray(orderRefunds.orderId, orderIds)))
      .orderBy(desc(orderRefunds.createdAt)),
    deliveryOrderIds.length > 0
      ? hydrateDeliveryAssignmentsByOrderIds(db, deliveryOrderIds)
      : Promise.resolve(new Map()),
    deliveryOrderIds.length > 0
      ? db
          .select()
          .from(deliveryHandoffCredentials)
          .where(inArray(deliveryHandoffCredentials.orderId, deliveryOrderIds))
          .orderBy(desc(deliveryHandoffCredentials.createdAt))
      : Promise.resolve([]),
    customerIds.length > 0
      ? db
          .select({
            customerId: customers.id,
            customerPhone: customers.phone,
            userEmail: authUsers.email,
            userPhone: authUsers.phone
          })
          .from(customers)
          .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
          .where(inArray(customers.id, customerIds))
      : Promise.resolve([]),
    customerIds.length > 0
      ? db
          .select({
            customerId: authIdentities.customerId,
            telegramUsername: authIdentities.telegramUsername,
            allowsWriteToPm: authIdentities.allowsWriteToPm
          })
          .from(authIdentities)
          .where(
            and(
              inArray(authIdentities.customerId, customerIds),
              eq(authIdentities.provider, 'telegram')
            )
          )
      : Promise.resolve([]),
    needsQueueEta && merchantIds.length > 0
      ? db
          .select({
            id: orders.id,
            merchantId: orders.merchantId,
            pickupLocationId: orders.pickupLocationId,
            createdAt: orders.createdAt
          })
          .from(orders)
          .where(
            and(
              inArray(orders.merchantId, merchantIds),
              inArray(orders.status, ['paid', 'preparing']),
              ...(allOrdersHaveBranch ? [inArray(orders.pickupLocationId, branchIdsForEta)] : [])
            )
          )
      : Promise.resolve([])
  ]);

  const itemIds = itemRows.map((i) => i.id);
  const branchIdsForStocks = Array.from(
    new Set(orderRows.map((o) => o.pickupLocationId).filter((v): v is string => Boolean(v)))
  );
  const [optionRows, stockRows] = await Promise.all([
    itemIds.length > 0
      ? db.select().from(orderItemOptions).where(inArray(orderItemOptions.orderItemId, itemIds))
      : Promise.resolve([]),
    branchIdsForStocks.length > 0 && packagingRows.length > 0
      ? db
          .select()
          .from(branchIngredientStocks)
          .where(inArray(branchIngredientStocks.branchId, branchIdsForStocks))
      : Promise.resolve([])
  ]);
  const stockByBranchCode = new Map(
    stockRows.map((s) => [`${s.branchId}:${s.ingredientCode}`, Math.max(0, s.onHandQuantity - s.reservedQuantity)])
  );

  const optionsByItemId = new Map<string, OrderItemOptionDto[]>();
  for (const opt of optionRows) {
    const list = optionsByItemId.get(opt.orderItemId) ?? [];
    list.push({
      id: opt.id,
      groupName: opt.groupNameSnapshot,
      optionLabel: opt.optionLabelSnapshot,
      priceDeltaCents: opt.priceDeltaCentsSnapshot,
      quantity: opt.quantity
    });
    optionsByItemId.set(opt.orderItemId, list);
  }

  const itemsByOrderId = new Map<string, OrderItemDto[]>();
  for (const item of itemRows) {
    const list = itemsByOrderId.get(item.orderId) ?? [];
    list.push({
      id: item.id,
      productId: item.productId,
      productName: item.productNameSnapshot,
      basePriceCents: item.basePriceCentsSnapshot,
      quantity: item.quantity,
      unitTotalCents: item.unitTotalCentsSnapshot,
      lineTotalCents: item.lineTotalCentsSnapshot,
      specialInstructions: item.specialInstructions,
      ...(item.bundleId ? { bundleId: item.bundleId } : {}),
      ...(item.bundleInstanceKey ? { bundleInstanceKey: item.bundleInstanceKey } : {}),
      ...(item.bundleNameSnapshot ? { bundleNameSnapshot: item.bundleNameSnapshot } : {}),
      ...(item.bundleSlotNameSnapshot ? { bundleSlotNameSnapshot: item.bundleSlotNameSnapshot } : {}),
      ...(item.allocatedDiscountCentsSnapshot > 0
        ? { allocatedDiscountCentsSnapshot: item.allocatedDiscountCentsSnapshot }
        : {}),
      options: optionsByItemId.get(item.id) ?? []
    });
    itemsByOrderId.set(item.orderId, list);
  }

  const latestPaymentByOrderId = new Map<string, PaymentSummaryDto>();
  for (const p of paymentRows) {
    if (!latestPaymentByOrderId.has(p.orderId)) {
      latestPaymentByOrderId.set(p.orderId, {
        id: p.id,
        provider: (p.provider ?? 'stripe') as PaymentSummaryDto['provider'],
        stripePaymentIntentId: p.stripePaymentIntentId ?? null,
        cutluyPaymentId: p.cutluyPaymentId ?? null,
        checkoutUrl: p.checkoutUrl ?? null,
        qrString: p.qrString ?? null,
        amountCents: p.amountCents,
        currency: p.currency.trim(),
        status: p.status as PaymentSummaryDto['status'],
        lastErrorCode: p.lastErrorCode,
        lastErrorMessage: p.lastErrorMessage,
        paymentClassification:
          (p.paymentClassification as PaymentSummaryDto['paymentClassification']) ??
          (p.provider === 'stripe' ? 'real_external' : 'real_external'),
        verificationStatus:
          (p.verificationStatus as PaymentSummaryDto['verificationStatus']) ?? 'unverified',
        providerEvidenceStatus:
          (p.providerEvidenceStatus as PaymentSummaryDto['providerEvidenceStatus']) ?? 'none',
        providerEvidenceAt: p.providerEvidenceAt ? p.providerEvidenceAt.toISOString() : null,
        verifiedByUserId: p.verifiedByUserId ?? null,
        verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
        externalReference: p.externalReference ?? null,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString()
      });
    }
  }

  const eventsByOrderId = new Map<string, OrderStatusEventDto[]>();
  for (const ev of eventRows) {
    const list = eventsByOrderId.get(ev.orderId) ?? [];
    list.push({
      id: ev.id,
      fromStatus: (ev.fromStatus as OrderStatus | null) ?? null,
      toStatus: ev.toStatus as OrderStatus,
      actorType: ev.actorType as OrderActorType,
      note: ev.note,
      createdAt: ev.createdAt.toISOString()
    });
    eventsByOrderId.set(ev.orderId, list);
  }

  const contactByCustomerId = new Map(customerContactRows.map((c) => [c.customerId, c]));
  const tgByCustomerId = new Map(tgIdentityRows.map((t) => [t.customerId, t]));

  const orderNumberById = new Map(orderRows.map((o) => [o.id, o.orderNumber]));
  const itemById = new Map(itemRows.map((i) => [i.id, i]));
  const nowMs = Date.now();

  const credentialByOrderId = new Map<string, OrderPickupCredentialDto>();
  for (const cred of credentialRows) {
    if (!credentialByOrderId.has(cred.orderId)) {
      const revealSecret = Boolean(filter.includePickupSecret);
      credentialByOrderId.set(cred.orderId, {
        id: cred.id,
        orderId: cred.orderId,
        branchId: cred.branchId,
        pinCode: revealSecret ? cred.pinCode : null,
        qrToken: revealSecret ? cred.qrToken : null,
        status: cred.status,
        customerAcknowledgedAt: cred.customerAcknowledgedAt?.toISOString() ?? null,
        expiresAt: cred.expiresAt.toISOString(),
        extendedUntilAt: cred.extendedUntilAt?.toISOString() ?? null,
        extensionReason: cred.extensionReason,
        reminderSentAt: cred.reminderSentAt?.toISOString() ?? null,
        consumedAt: cred.consumedAt?.toISOString() ?? null,
        consumedByUserId: cred.consumedByUserId
      });
    }
  }

  const ticketsByOrderId = new Map<string, KdsStationTicketDto[]>();
  for (const t of ticketRows) {
    const item = itemById.get(t.orderItemId);
    const opts = optionsByItemId.get(t.orderItemId) ?? [];
    const elapsedSeconds = Math.max(0, Math.floor((nowMs - t.createdAt.getTime()) / 1000));
    const list = ticketsByOrderId.get(t.orderId) ?? [];
    list.push({
      id: t.id,
      merchantId: t.merchantId,
      orderId: t.orderId,
      orderNumber: orderNumberById.get(t.orderId) ?? '',
      orderItemId: t.orderItemId,
      branchId: t.branchId,
      stationCode: t.stationCode,
      productName: item?.productNameSnapshot ?? 'Item',
      quantity: item?.quantity ?? 1,
      bundleNameSnapshot: item?.bundleNameSnapshot ?? null,
      bundleSlotNameSnapshot: item?.bundleSlotNameSnapshot ?? null,
      modifiers: opts.map((o) => o.optionLabel),
      specialInstructions: item?.specialInstructions ?? null,
      status: t.status,
      priorityLevel: t.priorityLevel,
      version: t.version,
      lastMutationKey: t.lastMutationKey,
      slaTargetSeconds: t.slaTargetSeconds,
      elapsedSeconds,
      isOverdue:
        (t.status === 'queued' || t.status === 'in_progress') && elapsedSeconds > t.slaTargetSeconds,
      startedAt: t.startedAt?.toISOString() ?? null,
      readyAt: t.readyAt?.toISOString() ?? null,
      packedAt: t.packedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString()
    });
    ticketsByOrderId.set(t.orderId, list);
  }

  const orderBranchById = new Map(orderRows.map((o) => [o.id, o.pickupLocationId]));
  const packagingByOrderId = new Map<string, OrderPackagingItemDto[]>();
  for (const p of packagingRows) {
    const bId = orderBranchById.get(p.orderId);
    const stockAvailable = bId ? (stockByBranchCode.get(`${bId}:${p.packagingCode}`) ?? null) : null;
    const list = packagingByOrderId.get(p.orderId) ?? [];
    list.push({
      id: p.id,
      orderId: p.orderId,
      packagingCode: p.packagingCode,
      packagingName: p.packagingName,
      requiredQty: p.requiredQty,
      packedQty: p.packedQty,
      status: p.status,
      substitutePackagingCode: p.substitutePackagingCode,
      substitutePackagingName: p.substitutePackagingName,
      stockAvailable,
      note: p.note,
      verifiedByUserId: p.verifiedByUserId,
      updatedAt: p.updatedAt.toISOString()
    });
    packagingByOrderId.set(p.orderId, list);
  }

  const receiptByOrderId = new Map<string, OrderReceiptInvoiceDto>();
  for (const r of receiptRows) {
    if (!receiptByOrderId.has(r.orderId)) {
      receiptByOrderId.set(r.orderId, {
        id: r.id,
        merchantId: r.merchantId,
        orderId: r.orderId,
        receiptNumber: r.receiptNumber,
        invoiceNumber: r.invoiceNumber,
        documentType: r.documentType,
        customerTaxName: r.customerTaxName,
        customerTaxId: r.customerTaxId,
        paymentClassification: r.paymentClassification as PaymentClassification,
        verificationStatus: r.verificationStatus as PaymentVerificationStatus,
        totalCents: r.totalCents,
        checkoutCurrency: r.checkoutCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
        checkoutTotalMinor: r.checkoutTotalMinor,
        snapshotJson: r.snapshotJson ?? {},
        issuedByUserId: r.issuedByUserId,
        issuedAt: r.issuedAt.toISOString()
      });
    }
  }

  const exceptionsByOrderId = new Map<string, OrderExceptionDto[]>();
  for (const ex of exceptionRows) {
    const list = exceptionsByOrderId.get(ex.orderId) ?? [];
    list.push({
      id: ex.id,
      merchantId: ex.merchantId,
      orderId: ex.orderId,
      branchId: ex.branchId,
      exceptionType: ex.exceptionType,
      stageAtException: ex.stageAtException,
      status: ex.status,
      reason: ex.reason,
      details: ex.detailsJson ?? {},
      requiresManagerApproval: ex.requiresManagerApproval,
      requestedByUserId: ex.requestedByUserId,
      approvedByUserId: ex.approvedByUserId,
      resolvedAt: ex.resolvedAt?.toISOString() ?? null,
      customerNotifiedAt: ex.customerNotifiedAt?.toISOString() ?? null,
      createdAt: ex.createdAt.toISOString()
    });
    exceptionsByOrderId.set(ex.orderId, list);
  }

  const refundsByOrderId = new Map<string, OrderRefundDto[]>();
  for (const rf of refundRows) {
    const list = refundsByOrderId.get(rf.orderId) ?? [];
    list.push({
      id: rf.id,
      merchantId: rf.merchantId,
      orderId: rf.orderId,
      paymentId: rf.paymentId,
      exceptionId: rf.exceptionId,
      refundNumber: rf.refundNumber,
      amountCents: rf.amountCents,
      currency: rf.currency.trim() === 'KHR' ? 'KHR' : 'USD',
      refundMethod: rf.refundMethod,
      classification: rf.classification,
      status: rf.status,
      externalReference: rf.externalReference,
      reason: rf.reason,
      requestedByUserId: rf.requestedByUserId,
      approvedByUserId: rf.approvedByUserId,
      verifiedByUserId: rf.verifiedByUserId,
      completedAt: rf.completedAt?.toISOString() ?? null,
      createdAt: rf.createdAt.toISOString()
    });
    refundsByOrderId.set(rf.orderId, list);
  }

  const deliveryPinByOrderId = new Map<
    string,
    {
      pinCode: string;
      expiresAt: string;
      status: 'active' | 'consumed' | 'expired' | 'superseded' | 'locked';
    }
  >();
  for (const dCred of deliveryCredRows) {
    if (!deliveryPinByOrderId.has(dCred.orderId)) {
      const credStatus = dCred.status as
        | 'active'
        | 'consumed'
        | 'expired'
        | 'superseded'
        | 'locked';
      deliveryPinByOrderId.set(dCred.orderId, {
        pinCode: dCred.pinCode,
        expiresAt: dCred.expiresAt.toISOString(),
        status:
          credStatus === 'active' && dCred.failedAttempts >= 5
            ? 'locked'
            : credStatus
      });
    }
  }

  return orderRows.map((o) => {
    const orderItemsList = itemsByOrderId.get(o.id) ?? [];
    const totalDrinks = orderItemsList.reduce((sum, item) => sum + item.quantity, 0);
    const status = o.status as OrderStatus;
    const customerContact = contactByCustomerId.get(o.customerId);
    const tgContact = tgByCustomerId.get(o.customerId);
    const orderTickets = ticketsByOrderId.get(o.id) ?? [];
    const orderPackaging = packagingByOrderId.get(o.id) ?? [];
    const orderRefundsList = refundsByOrderId.get(o.id) ?? [];
    const refundedAmountCents = orderRefundsList
      .filter((r) => r.status === 'completed')
      .reduce((sum, r) => sum + r.amountCents, 0);
    const remainingVerifiedAmountCents =
      o.paymentClassification === 'real_external' && o.verificationStatus === 'staff_verified'
        ? Math.max(0, o.totalCents - refundedAmountCents)
        : 0;
    const assemblyReady =
      orderTickets.length === 0 ||
      orderTickets.every((t) => t.status === 'ready' || t.status === 'packed');
    const packagingReady =
      orderPackaging.length === 0 ||
      orderPackaging.every((p) => p.status === 'packed' || p.status === 'substituted');

    let estimatedPrepMinutes: number | null = null;
    let estimatedReadyAt: string | null = null;

    if (status === 'pending_payment' || status === 'paid') {
      const aheadCount = activeQueueRows.filter(
        (q) =>
          q.id !== o.id &&
          q.merchantId === o.merchantId &&
          (o.pickupLocationId ? q.pickupLocationId === o.pickupLocationId : true) &&
          q.createdAt.getTime() < o.createdAt.getTime()
      ).length;
      estimatedPrepMinutes = estimateOrderPrepMinutes(totalDrinks, aheadCount);
      const anchorMs = (o.paidAt ?? o.createdAt).getTime();
      estimatedReadyAt = new Date(anchorMs + estimatedPrepMinutes * 60_000).toISOString();
    } else if (status === 'preparing') {
      const base = estimateOrderPrepMinutes(totalDrinks, 0);
      estimatedPrepMinutes = Math.max(2, Math.ceil(base * 0.5));
      estimatedReadyAt = new Date(o.updatedAt.getTime() + estimatedPrepMinutes * 60_000).toISOString();
    } else if (status === 'ready_for_pickup') {
      estimatedPrepMinutes = 0;
      estimatedReadyAt = o.updatedAt.toISOString();
    }

    return {
      id: o.id,
      merchantId: o.merchantId,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      sourcePlatform: o.sourcePlatform as OrderSourcePlatform,
      pickupName: o.pickupName,
      contactPhone: o.contactPhone ?? customerContact?.customerPhone ?? customerContact?.userPhone ?? null,
      customerEmail: customerContact?.userEmail ?? null,
      customerTelegramUsername: tgContact?.telegramUsername ?? null,
      customerAllowsTelegramDm: Boolean(tgContact?.allowsWriteToPm),
      pickupLocationId: o.pickupLocationId,
      pickupLocationName: o.pickupLocationNameSnapshot,
      pickupLocationAddress: o.pickupLocationAddressSnapshot,
      status,
      cancelReason: o.cancelReason,
      subtotalCents: o.subtotalCents,
      totalCents: o.totalCents,
      currency: o.currency.trim(),
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      paymentClassification:
        (o.paymentClassification as OrderDto['paymentClassification']) ?? 'real_external',
      verificationStatus:
        (o.verificationStatus as OrderDto['verificationStatus']) ?? 'unverified',
      providerEvidenceStatus:
        (o.providerEvidenceStatus as OrderDto['providerEvidenceStatus']) ?? 'none',
      providerEvidenceAt: o.providerEvidenceAt ? o.providerEvidenceAt.toISOString() : null,
      verifiedByUserId: o.verifiedByUserId ?? null,
      verifiedAt: o.verifiedAt ? o.verifiedAt.toISOString() : null,
      checkoutCurrency: o.checkoutCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
      checkoutTotalMinor: o.checkoutTotalMinor > 0 ? o.checkoutTotalMinor : o.totalCents,
      exchangeRateKhrPerUsd: o.exchangeRateKhrPerUsd ?? null,
      discountCents: o.discountCents ?? 0,
      serviceChargeCents: o.serviceChargeCents ?? 0,
      exclusiveTaxCents: o.exclusiveTaxCents ?? 0,
      inclusiveTaxCents: o.inclusiveTaxCents ?? 0,
      tipCents: o.tipCents ?? 0,
      passCoveredCents: o.passCoveredCents ?? 0,
      loyaltyDiscountCents: o.loyaltyDiscountCents ?? 0,
      pricingBreakdown: o.pricingBreakdownJson ?? null,
      isGuestOrder: Boolean(o.isGuestOrder),
      acceptanceStatus: (o.acceptanceStatus as OrderAcceptanceStatus) ?? 'accepted',
      preparationStatus: (o.preparationStatus as OrderPreparationStatus) ?? 'queued',
      handoffStatus: (o.handoffStatus as OrderHandoffStatus) ?? 'not_ready',
      exceptionStatus: (o.exceptionStatus as OrderExceptionStatus) ?? 'none',
      priorityLevel: (o.priorityLevel as OrderPriorityLevel) ?? 'standard',
      acceptedAt: o.acceptedAt ? o.acceptedAt.toISOString() : null,
      readyAt: o.readyAt ? o.readyAt.toISOString() : null,
      handoffCompletedAt: o.handoffCompletedAt ? o.handoffCompletedAt.toISOString() : null,
      pickupDeadlineAt: o.pickupDeadlineAt ? o.pickupDeadlineAt.toISOString() : null,
      noShowAt: o.noShowAt ? o.noShowAt.toISOString() : null,
      version: o.version ?? 1,
      pickupCredential: credentialByOrderId.get(o.id) ?? null,
      stationTickets: orderTickets,
      packagingItems: orderPackaging,
      assemblyReady,
      packagingReady,
      receiptInvoice: receiptByOrderId.get(o.id) ?? null,
      exceptions: exceptionsByOrderId.get(o.id) ?? [],
      refunds: orderRefundsList,
      refundedAmountCents,
      remainingVerifiedAmountCents,
      fulfillmentMode: (o.fulfillmentMode as FulfillmentMode) ?? 'pickup',
      deliveryFeeCents: o.deliveryFeeCents ?? 0,
      deliveryDistanceKm: o.deliveryDistanceKm ?? null,
      deliveryZoneNameSnapshot: o.deliveryZoneNameSnapshot ?? null,
      deliveryAddressSnapshot: filter.includeDeliveryDetails
        ? (o.deliveryAddressSnapshotJson ?? null)
        : null,
      deliveryStatus: o.deliveryStatus ?? null,
      deliveryAssignment: deliveryAssignmentsMap.get(o.id) ?? null,
      isCod: Boolean(o.isCod),
      codAmountCents: o.codAmountCents ?? 0,
      codStatus: (o.codStatus as OrderDto['codStatus']) ?? undefined,
      codCollectedAt: o.codCollectedAt ? o.codCollectedAt.toISOString() : null,
      codCollectedAmountCents: o.codCollectedAmountCents ?? null,
      codSettledAt: o.codSettledAt ? o.codSettledAt.toISOString() : null,
      codNotes: o.codNotes ?? null,
      deliveryPinCode:
        filter.includePickupSecret &&
        o.fulfillmentMode === 'delivery' &&
        deliveryPinByOrderId.get(o.id)?.status === 'active'
          ? (deliveryPinByOrderId.get(o.id)?.pinCode ?? null)
          : null,
      deliveryPinExpiresAt:
        filter.includePickupSecret &&
        o.fulfillmentMode === 'delivery' &&
        deliveryPinByOrderId.get(o.id)?.status === 'active'
          ? (deliveryPinByOrderId.get(o.id)?.expiresAt ?? null)
          : null,
      deliveryPinStatus:
        (filter.includePickupSecret || filter.includeDeliveryDetails) &&
        o.fulfillmentMode === 'delivery'
          ? (deliveryPinByOrderId.get(o.id)?.status ?? null)
          : null,
      estimatedPrepMinutes,
      estimatedReadyAt,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      items: orderItemsList,
      latestPayment: latestPaymentByOrderId.get(o.id) ?? null,
      ...(filter.includeEvents ? { statusEvents: eventsByOrderId.get(o.id) ?? [] } : {})
    };
  });
}

export async function loadOrderDtoById(
  db: DbOrTx,
  orderId: string,
  includeEvents = true,
  merchantId?: string,
  includePickupSecret = false,
  includeDeliveryDetails = false
): Promise<OrderDto | null> {
  const rows = await loadOrdersDtos(db, {
    merchantId,
    orderId,
    includeEvents,
    includePickupSecret,
    includeDeliveryDetails,
    limit: 1
  });
  return rows[0] ?? null;
}

export async function loadTelegramRecipient(
  db: AppDb,
  customerId: string
): Promise<{ telegramUserId: string; allowsWriteToPm: boolean } | null> {
  const [row] = await db
    .select({
      providerUserId: authIdentities.providerUserId,
      allowsWriteToPm: authIdentities.allowsWriteToPm
    })
    .from(authIdentities)
    .where(and(eq(authIdentities.customerId, customerId), eq(authIdentities.provider, 'telegram')))
    .limit(1);

  if (!row) {
    return null;
  }
  return {
    telegramUserId: row.providerUserId,
    allowsWriteToPm: row.allowsWriteToPm
  };
}
