import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  estimateOrderPrepMinutes,
  type OrderActorType,
  type OrderDto,
  type OrderItemDto,
  type OrderItemOptionDto,
  type OrderStatus,
  type OrderStatusEventDto,
  type PaymentSummaryDto,
  type Platform
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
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
    customerId?: string;
    branchIds?: string[];
    statuses?: OrderStatus[];
    limit?: number;
    includeEvents?: boolean;
    oldestFirst?: boolean;
  }
): Promise<OrderDto[]> {
  if (filter.branchIds && filter.branchIds.length === 0) {
    return [];
  }

  const conditions = [];
  if (filter.merchantId) {
    conditions.push(eq(orders.merchantId, filter.merchantId));
  }
  if (filter.orderId) {
    conditions.push(eq(orders.id, filter.orderId));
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

  const orderRows = await db
    .select()
    .from(orders)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(filter.oldestFirst ? asc(orders.createdAt) : desc(orders.createdAt))
    .limit(filter.limit ?? 100);

  if (orderRows.length === 0) {
    return [];
  }

  const orderIds = orderRows.map((o) => o.id);

  const itemRows = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));

  const itemIds = itemRows.map((i) => i.id);
  const optionRows =
    itemIds.length > 0
      ? await db
          .select()
          .from(orderItemOptions)
          .where(inArray(orderItemOptions.orderItemId, itemIds))
      : [];

  const paymentRows = await db
    .select()
    .from(payments)
    .where(inArray(payments.orderId, orderIds))
    .orderBy(desc(payments.createdAt));

  const eventRows = filter.includeEvents
    ? await db
        .select()
        .from(orderStatusEvents)
        .where(inArray(orderStatusEvents.orderId, orderIds))
        .orderBy(asc(orderStatusEvents.createdAt))
    : [];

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
          (p.provider === 'stripe' ? 'simulated_sandbox' : 'real_external'),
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

  const customerIds = Array.from(new Set(orderRows.map((o) => o.customerId)));
  const [customerContactRows, tgIdentityRows] =
    customerIds.length > 0
      ? await Promise.all([
          db
            .select({
              customerId: customers.id,
              customerPhone: customers.phone,
              userEmail: authUsers.email,
              userPhone: authUsers.phone
            })
            .from(customers)
            .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
            .where(inArray(customers.id, customerIds)),
          db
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
        ])
      : [[], []];

  const contactByCustomerId = new Map(customerContactRows.map((c) => [c.customerId, c]));
  const tgByCustomerId = new Map(tgIdentityRows.map((t) => [t.customerId, t]));

  const needsQueueEta = orderRows.some(
    (o) => o.status === 'pending_payment' || o.status === 'paid' || o.status === 'preparing'
  );

  const merchantIds = Array.from(new Set(orderRows.map((o) => o.merchantId)));
  const activeQueueRows =
    needsQueueEta && merchantIds.length > 0
      ? await db
          .select({
            id: orders.id,
            merchantId: orders.merchantId,
            pickupLocationId: orders.pickupLocationId,
            createdAt: orders.createdAt
          })
          .from(orders)
          .where(
            and(inArray(orders.merchantId, merchantIds), inArray(orders.status, ['paid', 'preparing']))
          )
      : [];

  return orderRows.map((o) => {
    const orderItemsList = itemsByOrderId.get(o.id) ?? [];
    const totalDrinks = orderItemsList.reduce((sum, item) => sum + item.quantity, 0);
    const status = o.status as OrderStatus;
    const customerContact = contactByCustomerId.get(o.customerId);
    const tgContact = tgByCustomerId.get(o.customerId);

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
      sourcePlatform: o.sourcePlatform as Platform,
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
      pricingBreakdown: o.pricingBreakdownJson ?? null,
      isGuestOrder: Boolean(o.isGuestOrder),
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
  merchantId?: string
): Promise<OrderDto | null> {
  const rows = await loadOrdersDtos(db, { merchantId, orderId, includeEvents, limit: 1 });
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
