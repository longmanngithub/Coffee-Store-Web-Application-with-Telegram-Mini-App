export interface OrderNotificationPayload {
  telegramUserId: string;
  allowsWriteToPm: boolean;
  orderNumber: string;
  status: 'paid' | 'ready_for_pickup' | 'canceled';
  pickupAddress?: string;
  cancelReason?: string | null;
}

export interface TelegramNotifier {
  notifyOrderStatus(payload: OrderNotificationPayload): Promise<void>;
}

export interface LoggerLike {
  warn(obj: unknown, msg?: string): void;
}

/**
 * Best-effort Telegram Bot API DM notifier. Never throws so order and webhook
 * persistence remain authoritative even if Telegram rejects or times out.
 */
export class DefaultTelegramNotifier implements TelegramNotifier {
  private readonly botToken: string;
  private readonly logger: LoggerLike;

  constructor(botToken: string, logger: LoggerLike) {
    this.botToken = botToken;
    this.logger = logger;
  }

  async notifyOrderStatus(payload: OrderNotificationPayload): Promise<void> {
    if (!payload.allowsWriteToPm) {
      return;
    }

    let text: string;
    if (payload.status === 'paid') {
      text = `Order ${payload.orderNumber} is confirmed! We are sending your cup ticket to the espresso bar now.`;
    } else if (payload.status === 'ready_for_pickup') {
      const where = payload.pickupAddress ? ` at ${payload.pickupAddress}` : '';
      text = `Order ${payload.orderNumber} is ready for pickup${where}.`;
    } else {
      const reason = payload.cancelReason ? ` Reason: ${payload.cancelReason}` : '';
      text = `Order ${payload.orderNumber} was canceled.${reason}`;
    }

    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: payload.telegramUserId,
          text
        }),
        signal: AbortSignal.timeout(5000)
      });

      if (!res.ok) {
        this.logger.warn(
          { status: res.status, orderNumber: payload.orderNumber },
          'Telegram sendMessage returned non-OK status'
        );
      }
    } catch (err) {
      this.logger.warn(
        { err, orderNumber: payload.orderNumber },
        'Telegram sendMessage failed (ignored best-effort)'
      );
    }
  }
}
