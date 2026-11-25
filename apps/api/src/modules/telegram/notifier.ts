import { formatUsdCents } from '@coffee/shared';
import { NotificationProviderError } from '../notifications/providerErrors.js';

export type NotifiableOrderStatus =
  | 'paid'
  | 'preparing'
  | 'ready_for_pickup'
  | 'completed'
  | 'canceled';

export interface OrderNotificationItem {
  productName: string;
  quantity: number;
  lineTotalCents: number;
  modifiers: string[];
  specialInstructions?: string | null;
}

export interface OrderNotificationPayload {
  telegramUserId: string;
  allowsWriteToPm: boolean;
  existingMessageId?: number | null;
  orderId?: string;
  orderNumber: string;
  status: NotifiableOrderStatus;
  pickupName?: string;
  storeName?: string;
  pickupLocationName?: string | null;
  pickupAddress?: string;
  pickupInstructions?: string;
  operatingHoursText?: string;
  subtotalCents?: number;
  discountCents?: number;
  serviceChargeCents?: number;
  exclusiveTaxCents?: number;
  tipCents?: number;
  passCoveredCents?: number;
  loyaltyDiscountCents?: number;
  totalCents?: number;
  currency?: string;
  checkoutCurrency?: string;
  checkoutTotalMinor?: number;
  paymentSummaryLabel?: string;
  createdAt?: string;
  paidAt?: string | null;
  updatedAt?: string | null;
  estimatedPrepMinutes?: number | null;
  estimatedReadyAt?: string | null;
  items?: OrderNotificationItem[];
  cancelReason?: string | null;
  appBaseUrl?: string;
  throwOnError?: boolean;
  signal?: AbortSignal;
}

export interface TelegramNotificationResult {
  messageId: number | null;
}

export interface OrderIssueAlertPayload {
  telegramUserId: string;
  allowsWriteToPm: boolean;
  orderId: string;
  orderNumber: string;
  pickupName: string;
  storeName?: string;
  pickupLocationName?: string | null;
  pickupAddress?: string | null;
  message: string;
  appBaseUrl?: string;
  throwOnError?: boolean;
  signal?: AbortSignal;
}

export interface TelegramNotifier {
  notifyOrderStatus(payload: OrderNotificationPayload): Promise<TelegramNotificationResult>;
  notifyOrderIssueAlert?(payload: OrderIssueAlertPayload): Promise<void>;
}

export interface LoggerLike {
  warn(obj: unknown, msg?: string): void;
}

interface TelegramInlineButton {
  text: string;
  web_app?: { url: string };
  url?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatStatusHeader(status: NotifiableOrderStatus): {
  emoji: string;
  title: string;
  badge: string;
  summary: string;
} {
  switch (status) {
    case 'paid':
      return {
        emoji: '☕',
        title: 'Order Confirmed!',
        badge: 'Confirmed · Paid',
        summary: 'Your payment is verified and your cup ticket has been sent to the Kampot Coffee bar.'
      };
    case 'preparing':
      return {
        emoji: '🔥',
        title: 'Now Preparing Your Drinks',
        badge: 'Preparing at Bar',
        summary: 'Our barista is crafting your order right now.'
      };
    case 'ready_for_pickup':
      return {
        emoji: '✅',
        title: 'Ready for Pickup!',
        badge: 'Ready at Counter',
        summary: 'Your order is waiting at the pickup counter. Show your order number below.'
      };
    case 'completed':
      return {
        emoji: '🎉',
        title: 'Order Picked Up — Enjoy!',
        badge: 'Completed',
        summary: 'Thanks for visiting Kampot Coffee! We hope you enjoy every sip.'
      };
    case 'canceled':
      return {
        emoji: '❌',
        title: 'Order Canceled',
        badge: 'Canceled',
        summary: 'This order has been canceled.'
      };
  }
}

export function formatProgressTracker(status: NotifiableOrderStatus): string | null {
  if (status === 'canceled') return null;

  const steps: Array<{ key: NotifiableOrderStatus; label: string }> = [
    { key: 'paid', label: 'Confirmed' },
    { key: 'preparing', label: 'Preparing' },
    { key: 'ready_for_pickup', label: 'Ready' },
    { key: 'completed', label: 'Picked Up' }
  ];
  const activeIdx = steps.findIndex((s) => s.key === status);

  return steps
    .map((step, idx) => {
      const done = idx <= activeIdx;
      const marker = done ? '●' : '○';
      return done ? `<b>${marker} ${step.label}</b>` : `${marker} ${step.label}`;
    })
    .join(' → ');
}

function formatTimestamp(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return (
    date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Phnom_Penh'
    }) + ' ICT'
  );
}

export function formatOrderNotificationHtml(payload: OrderNotificationPayload): string {
  const header = formatStatusHeader(payload.status);
  const brandTitle = payload.storeName ?? 'Kampot Coffee';
  const lines: string[] = [];

  lines.push(`${header.emoji} <b>${escapeHtml(brandTitle)} — ${header.title}</b>`);
  lines.push(header.summary);
  lines.push('');

  // Order metadata block
  lines.push(`<b>Order:</b> <code>${escapeHtml(payload.orderNumber)}</code>`);
  lines.push(`<b>Status:</b> ${header.badge}`);
  if (payload.pickupName) {
    lines.push(`<b>Pickup Name:</b> ${escapeHtml(payload.pickupName)}`);
  }
  const timeLabel = formatTimestamp(payload.paidAt ?? payload.createdAt);
  if (timeLabel) {
    lines.push(`<b>Placed:</b> ${escapeHtml(timeLabel)}`);
  }
  const updatedLabel = formatTimestamp(payload.updatedAt);
  if (updatedLabel && payload.status !== 'paid') {
    lines.push(`<b>Last Updated:</b> ${escapeHtml(updatedLabel)}`);
  }
  if (
    (payload.status === 'paid' || payload.status === 'preparing') &&
    payload.estimatedReadyAt
  ) {
    const estReadyLabel = formatTimestamp(payload.estimatedReadyAt);
    if (estReadyLabel) {
      const mins = payload.estimatedPrepMinutes ?? 5;
      lines.push(`⏱️ <b>Est. Pickup:</b> ~${mins} min (by ${escapeHtml(estReadyLabel)})`);
    }
  }

  // Progress bar
  const tracker = formatProgressTracker(payload.status);
  if (tracker) {
    lines.push('');
    lines.push(`<b>Live Progress:</b>\n${tracker}`);
  }

  // Cancellation reason
  if (payload.status === 'canceled' && payload.cancelReason) {
    lines.push('');
    lines.push(`⚠️ <b>Reason:</b> ${escapeHtml(payload.cancelReason)}`);
  }

  // Itemized receipt
  if (payload.items && payload.items.length > 0) {
    const totalDrinks = payload.items.reduce((sum, item) => sum + item.quantity, 0);
    lines.push('');
    lines.push(
      `🧾 <b>Order Receipt</b> (${totalDrinks} ${totalDrinks === 1 ? 'item' : 'items'})`
    );
    for (const item of payload.items) {
      const itemPrice = formatUsdCents(item.lineTotalCents);
      lines.push(
        `• <b>${item.quantity}× ${escapeHtml(item.productName)}</b> — ${escapeHtml(itemPrice)}`
      );
      if (item.modifiers.length > 0) {
        lines.push(`   └ ${escapeHtml(item.modifiers.join(' · '))}`);
      }
      if (item.specialInstructions) {
        lines.push(`   📝 <i>Note: ${escapeHtml(item.specialInstructions)}</i>`);
      }
    }
  }

  // Totals
  if (payload.totalCents !== undefined) {
    const currency = (payload.currency ?? 'USD').trim();
    const khrSuffix =
      payload.checkoutCurrency === 'KHR' && payload.checkoutTotalMinor !== undefined
        ? ` (${payload.checkoutTotalMinor.toLocaleString('en-US')} ៛)`
        : '';
    lines.push('');
    if ((payload.passCoveredCents ?? 0) > 0) {
      lines.push(
        `🎫 <b>Pass Coverage:</b> -${escapeHtml(formatUsdCents(payload.passCoveredCents!))}`
      );
    }
    if ((payload.loyaltyDiscountCents ?? 0) > 0) {
      lines.push(
        `✨ <b>Loyalty Points Discount:</b> -${escapeHtml(formatUsdCents(payload.loyaltyDiscountCents!))}`
      );
    }
    if (payload.paymentSummaryLabel) {
      lines.push(`<b>Payment:</b> ${escapeHtml(payload.paymentSummaryLabel)}`);
    }
    lines.push(
      `💳 <b>Total:</b> ${escapeHtml(formatUsdCents(payload.totalCents))} ${escapeHtml(currency)}${escapeHtml(khrSuffix)}`
    );
  }

  // Store & Pickup location details
  if (
    payload.pickupLocationName ||
    payload.storeName ||
    payload.pickupAddress ||
    payload.operatingHoursText
  ) {
    lines.push('');
    lines.push(`📍 <b>Pickup Location</b>`);
    const branchLabel = payload.pickupLocationName ?? payload.storeName;
    if (branchLabel) {
      lines.push(`<b>${escapeHtml(branchLabel)}</b>`);
    }
    if (payload.pickupAddress) {
      lines.push(escapeHtml(payload.pickupAddress));
    }
    if (payload.pickupInstructions) {
      lines.push(`<i>${escapeHtml(payload.pickupInstructions)}</i>`);
    }
    if (payload.operatingHoursText) {
      lines.push(`🕒 ${escapeHtml(payload.operatingHoursText)}`);
    }
  }

  return lines.join('\n');
}

export function buildOrderNotificationKeyboard(
  payload: OrderNotificationPayload,
  defaultAppBaseUrl?: string
): { inline_keyboard: TelegramInlineButton[][] } | undefined {
  const rawBase = (payload.appBaseUrl ?? defaultAppBaseUrl ?? '').trim().replace(/\/+$/, '');
  // Telegram Bot API only permits https:// URLs in web_app inline keyboard buttons.
  if (!rawBase.startsWith('https://')) {
    return undefined;
  }

  const row1: TelegramInlineButton[] = [];
  if (payload.orderId) {
    row1.push({
      text: '🧾 View Receipt & Status',
      web_app: { url: `${rawBase}/orders/${encodeURIComponent(payload.orderId)}` }
    });
  }
  row1.push({
    text: '📋 My Orders',
    web_app: { url: `${rawBase}/orders` }
  });

  const row2: TelegramInlineButton[] = [
    {
      text: '🗺️ Phnom Penh Map',
      web_app: { url: `${rawBase}/map` }
    },
    {
      text: '☕ Order Again',
      web_app: { url: `${rawBase}/` }
    }
  ];

  return {
    inline_keyboard: [row1, row2]
  };
}

interface TelegramApiResponse {
  ok?: boolean;
  description?: string;
  result?: {
    message_id?: number;
  };
}

/**
 * Best-effort Telegram Bot API DM notifier that updates a single receipt
 * message in place via editMessageText whenever an existing message_id exists,
 * falling back to sendMessage only on first delivery or if the original
 * message can no longer be edited.
 */
export class DefaultTelegramNotifier implements TelegramNotifier {
  private readonly botToken: string;
  private readonly logger: LoggerLike;
  private readonly appBaseUrl?: string;

  constructor(botToken: string, logger: LoggerLike, appBaseUrl?: string) {
    this.botToken = botToken;
    this.logger = logger;
    this.appBaseUrl = appBaseUrl;
  }

  private async sendNewReceipt(
    payload: OrderNotificationPayload,
    text: string,
    replyMarkup?: { inline_keyboard: TelegramInlineButton[][] }
  ): Promise<TelegramNotificationResult> {
    try {
      const timeoutSignal = AbortSignal.timeout(5000);
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: payload.telegramUserId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {})
        }),
        signal: payload.signal ? AbortSignal.any([timeoutSignal, payload.signal]) : timeoutSignal
      });

      const body = (await res.json().catch(() => null)) as TelegramApiResponse | null;
      if (!res.ok || !body?.ok) {
        this.logger.warn(
          { status: res.status, description: body?.description, orderNumber: payload.orderNumber },
          'Telegram sendMessage returned non-OK status'
        );
        if (payload.throwOnError) {
          const isTransient = res.status === 429 || res.status >= 500;
          throw new NotificationProviderError(
            body?.description || `Telegram sendMessage failed (${res.status})`,
            {
              transient: isTransient,
              statusCode: res.status,
              providerCode: `TELEGRAM_${res.status}`
            }
          );
        }
        return { messageId: null };
      }

      const messageId = typeof body.result?.message_id === 'number' ? body.result.message_id : null;
      return { messageId };
    } catch (err) {
      if (err instanceof NotificationProviderError) {
        throw err;
      }
      this.logger.warn(
        { err, orderNumber: payload.orderNumber },
        'Telegram sendMessage failed (ignored best-effort)'
      );
      if (payload.throwOnError) {
        const isTimeout =
          err instanceof Error &&
          (err.name === 'AbortError' || err.name === 'TimeoutError' || /timeout|aborted/i.test(err.message));
        throw new NotificationProviderError(
          err instanceof Error ? err.message : 'Telegram sendMessage network error',
          {
            transient: true,
            ambiguousTimeout: isTimeout,
            providerCode: isTimeout ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK'
          }
        );
      }
      return { messageId: null };
    }
  }

  async notifyOrderStatus(payload: OrderNotificationPayload): Promise<TelegramNotificationResult> {
    if (!payload.allowsWriteToPm) {
      return { messageId: payload.existingMessageId ?? null };
    }

    const text = formatOrderNotificationHtml(payload);
    const replyMarkup = buildOrderNotificationKeyboard(payload, this.appBaseUrl);

    if (typeof payload.existingMessageId === 'number' && payload.existingMessageId > 0) {
      try {
        const timeoutSignal = AbortSignal.timeout(5000);
        const res = await fetch(`https://api.telegram.org/bot${this.botToken}/editMessageText`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: payload.telegramUserId,
            message_id: payload.existingMessageId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            ...(replyMarkup ? { reply_markup: replyMarkup } : {})
          }),
          signal: payload.signal ? AbortSignal.any([timeoutSignal, payload.signal]) : timeoutSignal
        });

        const body = (await res.json().catch(() => null)) as TelegramApiResponse | null;
        if (res.ok && body?.ok) {
          return {
            messageId:
              typeof body.result?.message_id === 'number'
                ? body.result.message_id
                : payload.existingMessageId
          };
        }

        const description = body?.description ?? '';
        if (/message is not modified/i.test(description)) {
          return { messageId: payload.existingMessageId };
        }

        if (/message to edit not found|message_id_invalid|message can't be edited/i.test(description)) {
          this.logger.warn(
            {
              status: res.status,
              description,
              orderNumber: payload.orderNumber,
              existingMessageId: payload.existingMessageId
            },
            'Original Telegram receipt could not be edited; sending a fresh receipt message'
          );
          return this.sendNewReceipt(payload, text, replyMarkup);
        }

        this.logger.warn(
          {
            status: res.status,
            description,
            orderNumber: payload.orderNumber,
            existingMessageId: payload.existingMessageId
          },
          'Telegram editMessageText returned non-OK status'
        );
        if (payload.throwOnError) {
          const isTransient = res.status === 429 || res.status >= 500;
          throw new NotificationProviderError(
            description || `Telegram editMessageText failed (${res.status})`,
            {
              transient: isTransient,
              statusCode: res.status,
              providerCode: `TELEGRAM_${res.status}`
            }
          );
        }
        return { messageId: payload.existingMessageId };
      } catch (err) {
        if (err instanceof NotificationProviderError) {
          throw err;
        }
        this.logger.warn(
          { err, orderNumber: payload.orderNumber, existingMessageId: payload.existingMessageId },
          'Telegram editMessageText failed (ignored best-effort)'
        );
        if (payload.throwOnError) {
          const isTimeout =
            err instanceof Error &&
            (err.name === 'AbortError' || err.name === 'TimeoutError' || /timeout|aborted/i.test(err.message));
          throw new NotificationProviderError(
            err instanceof Error ? err.message : 'Telegram editMessageText network error',
            {
              transient: true,
              ambiguousTimeout: isTimeout,
              providerCode: isTimeout ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK'
            }
          );
        }
        return { messageId: payload.existingMessageId };
      }
    }

    return this.sendNewReceipt(payload, text, replyMarkup);
  }

  async notifyOrderIssueAlert(payload: OrderIssueAlertPayload): Promise<void> {
    if (!payload.allowsWriteToPm) {
      return;
    }

    const brandTitle = payload.storeName ?? 'Kampot Coffee';
    const branchLabel = payload.pickupLocationName ?? brandTitle;
    const lines = [
      `⚠️ <b>${escapeHtml(brandTitle)} — Barista Message</b>`,
      `<b>Order:</b> <code>${escapeHtml(payload.orderNumber)}</code> · ${escapeHtml(payload.pickupName)}`,
      '',
      escapeHtml(payload.message),
      '',
      `📍 <b>${escapeHtml(branchLabel)}</b>`
    ];
    if (payload.pickupAddress) {
      lines.push(escapeHtml(payload.pickupAddress));
    }

    const rawBase = (payload.appBaseUrl ?? this.appBaseUrl ?? '').trim().replace(/\/+$/, '');
    const replyMarkup = rawBase.startsWith('https://')
      ? {
          inline_keyboard: [
            [
              {
                text: `🧾 Open Order #${payload.orderNumber}`,
                web_app: { url: `${rawBase}/orders/${encodeURIComponent(payload.orderId)}` }
              }
            ]
          ]
        }
      : undefined;

    await this.sendNewReceipt(
      {
        telegramUserId: payload.telegramUserId,
        allowsWriteToPm: payload.allowsWriteToPm,
        orderNumber: payload.orderNumber,
        status: 'paid',
        throwOnError: payload.throwOnError,
        signal: payload.signal
      },
      lines.join('\n'),
      replyMarkup
    );
  }
}
