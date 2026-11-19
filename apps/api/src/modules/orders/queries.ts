import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type {
  OrderActorType,
  OrderDto,
  OrderItemDto,
  OrderItemOptionDto,
  OrderStatus,
  OrderStatusEventDto,
  PaymentSummaryDto,
  Platform
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import {
  authIdentities,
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
    orderId?: string;
    customerId?: string;
    statuses?: OrderStatus[];
    limit?: number;
    includeEvents?: boolean;
    oldestFirst?: boolean;
  }
): Promise<OrderDto[]> {
  const conditions = [];
  if (filter.orderId) {
    conditions.push(eq(orders.id, filter.orderId));
  }
  if (filter.customerId) {
    conditions.push(eq(orders.customerId, filter.customerId));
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
      priceDeltaCents: opt.priceDeltaCentsSnapshot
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
      options: optionsByItemId.get(item.id) ?? []
    });
    itemsByOrderId.set(item.orderId, list);
  }

  const latestPaymentByOrderId = new Map<string, PaymentSummaryDto>();
  for (const p of paymentRows) {
    if (!latestPaymentByOrderId.has(p.orderId)) {
      latestPaymentByOrderId.set(p.orderId, {
        id: p.id,
        stripePaymentIntentId: p.stripePaymentIntentId,
        amountCents: p.amountCents,
        currency: p.currency.trim(),
        status: p.status as PaymentSummaryDto['status'],
        lastErrorCode: p.lastErrorCode,
        lastErrorMessage: p.lastErrorMessage,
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

  return orderRows.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    customerId: o.customerId,
    sourcePlatform: o.sourcePlatform as Platform,
    pickupName: o.pickupName,
    status: o.status as OrderStatus,
    cancelReason: o.cancelReason,
    subtotalCents: o.subtotalCents,
    totalCents: o.totalCents,
    currency: o.currency.trim(),
    paidAt: o.paidAt ? o.paidAt.toISOString() : null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    items: itemsByOrderId.get(o.id) ?? [],
    latestPayment: latestPaymentByOrderId.get(o.id) ?? null,
    ...(filter.includeEvents ? { statusEvents: eventsByOrderId.get(o.id) ?? [] } : {})
  }));
}

export async function loadOrderDtoById(
  db: DbOrTx,
  orderId: string,
  includeEvents = true
): Promise<OrderDto | null> {
  const rows = await loadOrdersDtos(db, { orderId, includeEvents, limit: 1 });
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
