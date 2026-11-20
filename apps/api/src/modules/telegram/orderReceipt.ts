import { eq } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { orders } from '../../db/schema.js';
import { loadPickupLocationById, loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById, loadTelegramRecipient } from '../orders/queries.js';
import type { NotifiableOrderStatus, TelegramNotifier } from './notifier.js';

export async function notifyAndPersistOrderReceipt(params: {
  db: AppDb;
  telegramNotifier: TelegramNotifier;
  orderId: string;
  status: NotifiableOrderStatus;
}): Promise<void> {
  const { db, telegramNotifier, orderId, status } = params;

  const [orderMeta] = await db
    .select({
      customerId: orders.customerId,
      sourcePlatform: orders.sourcePlatform,
      pickupLocationId: orders.pickupLocationId,
      telegramMessageId: orders.telegramMessageId
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!orderMeta || orderMeta.sourcePlatform !== 'telegram') {
    return;
  }

  const [recipient, fullOrder, store, branch] = await Promise.all([
    loadTelegramRecipient(db, orderMeta.customerId),
    loadOrderDtoById(db, orderId, false),
    loadStoreSettings(db),
    orderMeta.pickupLocationId
      ? loadPickupLocationById(db, orderMeta.pickupLocationId)
      : Promise.resolve(null)
  ]);

  if (!recipient || !fullOrder) {
    return;
  }

  const result = await telegramNotifier.notifyOrderStatus({
    telegramUserId: recipient.telegramUserId,
    allowsWriteToPm: recipient.allowsWriteToPm,
    existingMessageId: orderMeta.telegramMessageId,
    orderId: fullOrder.id,
    orderNumber: fullOrder.orderNumber,
    status,
    pickupName: fullOrder.pickupName,
    storeName: store.storeName,
    pickupLocationName: branch?.name ?? fullOrder.pickupLocationName,
    pickupAddress: branch?.address ?? fullOrder.pickupLocationAddress ?? store.pickupAddress,
    pickupInstructions: branch?.pickupInstructions ?? store.pickupInstructions,
    operatingHoursText: branch?.operatingHoursText ?? store.operatingHoursText,
    subtotalCents: fullOrder.subtotalCents,
    totalCents: fullOrder.totalCents,
    currency: fullOrder.currency,
    createdAt: fullOrder.createdAt,
    paidAt: fullOrder.paidAt,
    updatedAt: fullOrder.updatedAt,
    estimatedPrepMinutes: fullOrder.estimatedPrepMinutes,
    estimatedReadyAt: fullOrder.estimatedReadyAt,
    items: fullOrder.items.map((item) => ({
      productName: item.productName,
      quantity: item.quantity,
      lineTotalCents: item.lineTotalCents,
      modifiers: item.options.map((o) => o.optionLabel),
      specialInstructions: item.specialInstructions
    })),
    cancelReason: fullOrder.cancelReason
  });

  if (result.messageId !== null && result.messageId !== orderMeta.telegramMessageId) {
    await db
      .update(orders)
      .set({
        telegramChatId: recipient.telegramUserId,
        telegramMessageId: result.messageId
      })
      .where(eq(orders.id, orderId));
  }
}
