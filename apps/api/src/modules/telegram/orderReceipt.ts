import { computeOrderReceiptSummary } from '@coffee/shared';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../../db/client.js';
import { authUsers, customers, orders } from '../../db/schema.js';
import type { EmailSender } from '../../lib/email.js';
import { loadPickupLocationById, loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById, loadTelegramRecipient } from '../orders/queries.js';
import type { NotifiableOrderStatus, TelegramNotifier } from './notifier.js';

async function loadCustomerEmailRecipient(
  db: AppDb,
  customerId: string
): Promise<{ email: string; displayName: string } | null> {
  const [row] = await db
    .select({
      email: authUsers.email,
      userName: authUsers.name,
      customerName: customers.displayName
    })
    .from(customers)
    .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
    .where(eq(customers.id, customerId))
    .limit(1);

  if (!row || !row.email) {
    return null;
  }

  return {
    email: row.email,
    displayName: row.userName || row.customerName
  };
}

function buildOrderUrl(
  appBaseUrl: string | undefined,
  orderId: string,
  merchantSlug?: string
): string {
  const cleanBase = (appBaseUrl ?? 'http://localhost:5173').trim().replace(/\/+$/, '');
  if (merchantSlug && merchantSlug !== 'kampot-coffee') {
    return `${cleanBase}/m/${encodeURIComponent(merchantSlug)}/orders/${encodeURIComponent(orderId)}`;
  }
  return `${cleanBase}/orders/${encodeURIComponent(orderId)}`;
}

export async function notifyAndPersistOrderReceipt(params: {
  db: AppDb;
  telegramNotifier: TelegramNotifier;
  emailSender?: EmailSender;
  appBaseUrl?: string;
  orderId: string;
  status: NotifiableOrderStatus;
}): Promise<void> {
  const { db, telegramNotifier, emailSender, appBaseUrl, orderId, status } = params;

  const [orderMeta] = await db
    .select({
      merchantId: orders.merchantId,
      customerId: orders.customerId,
      sourcePlatform: orders.sourcePlatform,
      pickupLocationId: orders.pickupLocationId,
      telegramMessageId: orders.telegramMessageId
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!orderMeta) {
    return;
  }

  const [tgRecipient, emailRecipient, fullOrder, store, branch] = await Promise.all([
    loadTelegramRecipient(db, orderMeta.customerId),
    emailSender ? loadCustomerEmailRecipient(db, orderMeta.customerId) : Promise.resolve(null),
    loadOrderDtoById(db, orderId, false, orderMeta.merchantId, true, true),
    loadStoreSettings(db, orderMeta.merchantId),
    orderMeta.pickupLocationId
      ? loadPickupLocationById(db, orderMeta.pickupLocationId, orderMeta.merchantId)
      : Promise.resolve(null)
  ]);

  if (!fullOrder) {
    return;
  }

  const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
  const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;
  const pickupInstructions = branch?.pickupInstructions ?? store.pickupInstructions;
  const operatingHoursText = branch?.operatingHoursText ?? store.operatingHoursText;

  const receiptSummary = computeOrderReceiptSummary(fullOrder);

  const telegramTask = tgRecipient
    ? telegramNotifier
        .notifyOrderStatus({
          telegramUserId: tgRecipient.telegramUserId,
          allowsWriteToPm: tgRecipient.allowsWriteToPm,
          existingMessageId: orderMeta.telegramMessageId,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          status,
          pickupName: fullOrder.pickupName,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          pickupInstructions,
          operatingHoursText,
          subtotalCents: fullOrder.subtotalCents,
          discountCents: receiptSummary.discountCents,
          serviceChargeCents: receiptSummary.serviceChargeCents,
          exclusiveTaxCents: receiptSummary.exclusiveTaxCents,
          tipCents: receiptSummary.tipCents,
          passCoveredCents: receiptSummary.passCoveredCents,
          loyaltyDiscountCents: receiptSummary.loyaltyDiscountCents,
          totalCents: fullOrder.totalCents,
          currency: fullOrder.currency,
          checkoutCurrency: receiptSummary.checkoutCurrency,
          checkoutTotalMinor: receiptSummary.khrTotalRiel ?? fullOrder.totalCents,
          paymentSummaryLabel: receiptSummary.receiptPaymentLabel,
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
          cancelReason: fullOrder.cancelReason,
          appBaseUrl
        })
        .catch(() => ({ messageId: null }))
    : Promise.resolve({ messageId: null });

  const emailTask =
    emailSender && emailRecipient
      ? emailSender
          .sendOrderStatusEmail({
            to: emailRecipient.email,
            customerName: emailRecipient.displayName,
            orderId: fullOrder.id,
            orderNumber: fullOrder.orderNumber,
            status,
            pickupName: fullOrder.pickupName,
            contactPhone: fullOrder.contactPhone,
            storeName: store.storeName,
            pickupLocationName,
            pickupAddress,
            pickupInstructions,
            operatingHoursText,
            totalCents: fullOrder.totalCents,
            currency: fullOrder.currency,
            estimatedPrepMinutes: fullOrder.estimatedPrepMinutes,
            items: fullOrder.items.map((item) => ({
              productName: item.productName,
              quantity: item.quantity,
              lineTotalCents: item.lineTotalCents,
              modifiers: item.options.map((o) => o.optionLabel),
              specialInstructions: item.specialInstructions
            })),
            cancelReason: fullOrder.cancelReason,
            orderUrl: buildOrderUrl(appBaseUrl, fullOrder.id, store.merchantSlug)
          })
          .catch(() => {})
      : Promise.resolve();

  const [tgResult] = await Promise.all([telegramTask, emailTask]);

  if (
    tgRecipient &&
    tgResult.messageId !== null &&
    tgResult.messageId !== orderMeta.telegramMessageId
  ) {
    await db
      .update(orders)
      .set({
        telegramChatId: tgRecipient.telegramUserId,
        telegramMessageId: tgResult.messageId
      })
      .where(eq(orders.id, orderId));
  }
}

export async function notifyOrderIssueChannels(params: {
  db: AppDb;
  telegramNotifier: TelegramNotifier;
  emailSender?: EmailSender;
  appBaseUrl?: string;
  orderId: string;
  message: string;
}): Promise<{ telegramSent: boolean; emailSent: boolean }> {
  const { db, telegramNotifier, emailSender, appBaseUrl, orderId, message } = params;

  const fullOrder = await loadOrderDtoById(db, orderId, false);
  if (!fullOrder) {
    return { telegramSent: false, emailSent: false };
  }

  const [tgRecipient, emailRecipient, store, branch] = await Promise.all([
    loadTelegramRecipient(db, fullOrder.customerId),
    emailSender ? loadCustomerEmailRecipient(db, fullOrder.customerId) : Promise.resolve(null),
    loadStoreSettings(db, fullOrder.merchantId),
    fullOrder.pickupLocationId
      ? loadPickupLocationById(db, fullOrder.pickupLocationId, fullOrder.merchantId)
      : Promise.resolve(null)
  ]);

  const pickupLocationName = fullOrder.pickupLocationName ?? branch?.name;
  const pickupAddress = fullOrder.pickupLocationAddress ?? branch?.address ?? store.pickupAddress;

  const canSendTelegram = Boolean(
    tgRecipient && tgRecipient.allowsWriteToPm && telegramNotifier.notifyOrderIssueAlert
  );
  const canSendEmail = Boolean(emailSender && emailRecipient);

  const tasks: Promise<void>[] = [];
  if (canSendTelegram && tgRecipient && telegramNotifier.notifyOrderIssueAlert) {
    tasks.push(
      telegramNotifier
        .notifyOrderIssueAlert({
          telegramUserId: tgRecipient.telegramUserId,
          allowsWriteToPm: tgRecipient.allowsWriteToPm,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          pickupName: fullOrder.pickupName,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          message,
          appBaseUrl
        })
        .catch(() => {})
    );
  }

  if (canSendEmail && emailSender && emailRecipient) {
    tasks.push(
      emailSender
        .sendOrderIssueAlertEmail({
          to: emailRecipient.email,
          customerName: emailRecipient.displayName,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          pickupName: fullOrder.pickupName,
          storeName: store.storeName,
          pickupLocationName,
          pickupAddress,
          message,
          orderUrl: buildOrderUrl(appBaseUrl, fullOrder.id, store.merchantSlug)
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);

  return {
    telegramSent: canSendTelegram,
    emailSent: canSendEmail
  };
}
