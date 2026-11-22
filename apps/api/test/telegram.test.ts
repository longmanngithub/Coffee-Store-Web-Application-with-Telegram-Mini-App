import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildOrderNotificationKeyboard,
  DefaultTelegramNotifier,
  formatOrderNotificationHtml
} from '../src/modules/telegram/notifier.js';
import {
  buildMainReplyKeyboard,
  handleTelegramUpdate,
  REPLY_KEYBOARD_SHORTCUTS,
  type TelegramBotClient
} from '../src/modules/telegram/bot.js';
import { DefaultEmailSender } from '../src/lib/email.js';
import { verifyTelegramInitData, verifyTelegramWidgetAuth } from '../src/modules/telegram/verifyInitData.js';

function signTelegramInitData(
  fields: Record<string, string>,
  botToken: string
): string {
  const entries = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const params = new URLSearchParams();
  for (const [k, v] of entries) {
    params.set(k, v);
  }
  params.set('hash', hash);
  return params.toString();
}

describe('verifyTelegramInitData', () => {
  const botToken = '123456:ABC-DEF-TEST-BOT-TOKEN';
  const nowSec = 1_760_000_000;

  it('verifies valid initData and extracts user profile', () => {
    const raw = signTelegramInitData(
      {
        auth_date: String(nowSec - 30),
        query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
        user: JSON.stringify({
          id: 99887766,
          first_name: 'Alex',
          last_name: 'Roast',
          username: 'alexroast',
          allows_write_to_pm: true
        })
      },
      botToken
    );

    const verified = verifyTelegramInitData(raw, botToken, 900, nowSec);
    expect(verified).toEqual({
      telegramUserId: '99887766',
      firstName: 'Alex',
      lastName: 'Roast',
      username: 'alexroast',
      allowsWriteToPm: true,
      displayName: 'Alex Roast'
    });
  });

  it('rejects tampered initData signature', () => {
    const raw = signTelegramInitData(
      {
        auth_date: String(nowSec - 10),
        user: JSON.stringify({ id: 99887766, first_name: 'Alex' })
      },
      botToken
    );
    const tampered = raw.replace('Alex', 'Mallory');
    expect(() => verifyTelegramInitData(tampered, botToken, 900, nowSec)).toThrow(
      /Invalid Telegram signature/
    );
  });

  it('rejects expired auth_date outside freshness window', () => {
    const raw = signTelegramInitData(
      {
        auth_date: String(nowSec - 901),
        user: JSON.stringify({ id: 99887766, first_name: 'Alex' })
      },
      botToken
    );
    expect(() => verifyTelegramInitData(raw, botToken, 900, nowSec)).toThrow(/expired/);
  });

  it('rejects missing user payload', () => {
    const raw = signTelegramInitData({ auth_date: String(nowSec - 5) }, botToken);
    expect(() => verifyTelegramInitData(raw, botToken, 900, nowSec)).toThrow(
      /Missing required Telegram/
    );
  });
});

describe('Telegram rich order notifications & single-receipt live edits', () => {
  const silentLogger = { warn: () => {} };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('formats itemized order details, progress tracker, and Kampot Coffee Phnom Penh pickup info as escaped HTML', () => {
    const html = formatOrderNotificationHtml({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      orderId: 'order-123',
      orderNumber: 'KC-1042',
      status: 'preparing',
      pickupName: 'Alex <Roast>',
      storeName: 'Kampot Coffee',
      pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
      pickupAddress: '#28 Street 306, Sangkat Boeung Keng Kang 1, Phnom Penh',
      pickupInstructions: 'Pick up at the espresso bar',
      operatingHoursText: 'Mon–Sun, 06:30 – 20:00',
      estimatedPrepMinutes: 6,
      estimatedReadyAt: '2026-11-20T02:15:00.000Z',
      totalCents: 1025,
      currency: 'USD',
      items: [
        {
          productName: 'Caffe Latte',
          quantity: 2,
          lineTotalCents: 1025,
          modifiers: ['Iced', 'Large 16 oz', 'Oat Milk'],
          specialInstructions: 'Less ice & extra foam'
        }
      ]
    });

    expect(html).toContain('Kampot Coffee — Now Preparing Your Drinks');
    expect(html).toContain('<code>KC-1042</code>');
    expect(html).toContain('Alex &lt;Roast&gt;');
    expect(html).toContain('<b>● Confirmed</b> → <b>● Preparing</b> → ○ Ready → ○ Picked Up');
    expect(html).toContain('2× Caffe Latte');
    expect(html).toContain('Iced · Large 16 oz · Oat Milk');
    expect(html).toContain('Less ice &amp; extra foam');
    expect(html).toContain('$10.25 USD');
    expect(html).toContain('Kampot Coffee — BKK1 Flagship');
    expect(html).toContain('#28 Street 306, Sangkat Boeung Keng Kang 1, Phnom Penh');
    expect(html).toContain('Est. Pickup:');
    expect(html).toContain('~6 min');
  });

  it('builds inline web_app keyboard buttons for HTTPS origins and omits them for HTTP', () => {
    const kb = buildOrderNotificationKeyboard(
      {
        telegramUserId: '99887766',
        allowsWriteToPm: true,
        orderId: 'order-123',
        orderNumber: 'KC-1042',
        status: 'paid'
      },
      'https://kampot.example.com/'
    );

    expect(kb?.inline_keyboard).toHaveLength(2);
    expect(kb?.inline_keyboard[0]?.[0]?.web_app?.url).toBe(
      'https://kampot.example.com/orders/order-123'
    );
    expect(kb?.inline_keyboard[0]?.[1]?.web_app?.url).toBe('https://kampot.example.com/orders');
    expect(kb?.inline_keyboard[1]?.[0]?.web_app?.url).toBe('https://kampot.example.com/map');
    expect(kb?.inline_keyboard[1]?.[1]?.web_app?.url).toBe('https://kampot.example.com/');

    const httpKb = buildOrderNotificationKeyboard(
      {
        telegramUserId: '99887766',
        allowsWriteToPm: true,
        orderId: 'order-123',
        orderNumber: 'KC-1042',
        status: 'paid'
      },
      'http://localhost:5173'
    );
    expect(httpKb).toBeUndefined();
  });

  it('sends a new message once when existingMessageId is absent, then edits the same message on subsequent updates', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 777 } })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 777 } })
      });

    vi.stubGlobal('fetch', fetchMock);
    const notifier = new DefaultTelegramNotifier('bot-token', silentLogger);

    const first = await notifier.notifyOrderStatus({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      existingMessageId: null,
      orderId: 'order-123',
      orderNumber: 'KC-1042',
      status: 'paid'
    });
    expect(first).toEqual({ messageId: 777 });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.telegram.org/botbot-token/sendMessage',
      expect.any(Object)
    );

    const second = await notifier.notifyOrderStatus({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      existingMessageId: first.messageId,
      orderId: 'order-123',
      orderNumber: 'KC-1042',
      status: 'preparing'
    });
    expect(second).toEqual({ messageId: 777 });
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://api.telegram.org/botbot-token/editMessageText',
      expect.objectContaining({
        body: expect.stringContaining('"message_id":777')
      })
    );
  });

  it('does not send a duplicate message when Telegram responds "message is not modified"', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({
        ok: false,
        description: 'Bad Request: message is not modified'
      })
    });

    vi.stubGlobal('fetch', fetchMock);
    const notifier = new DefaultTelegramNotifier('bot-token', silentLogger);

    const res = await notifier.notifyOrderStatus({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      existingMessageId: 777,
      orderId: 'order-123',
      orderNumber: 'KC-1042',
      status: 'preparing'
    });

    expect(res).toEqual({ messageId: 777 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to sendMessage if the original receipt message was deleted by the user', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({
          ok: false,
          description: 'Bad Request: message to edit not found'
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 888 } })
      });

    vi.stubGlobal('fetch', fetchMock);
    const notifier = new DefaultTelegramNotifier('bot-token', silentLogger);

    const res = await notifier.notifyOrderStatus({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      existingMessageId: 777,
      orderId: 'order-123',
      orderNumber: 'KC-1042',
      status: 'ready_for_pickup'
    });

    expect(res).toEqual({ messageId: 888 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/editMessageText');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/sendMessage');
  });
});

function signTelegramWidgetPayload(
  fields: Record<string, string | number>,
  botToken: string
): string {
  const entries = Object.entries(fields)
    .map(([k, v]) => [k, String(v)] as [string, string])
    .sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  return crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
}

describe('verifyTelegramWidgetAuth', () => {
  const botToken = '123456:ABC-DEF-TEST-BOT-TOKEN';
  const nowSec = 1_760_000_000;

  it('verifies valid Telegram Login Widget payload', () => {
    const base = {
      id: 99887766,
      first_name: 'Maya',
      last_name: 'Bean',
      username: 'mayabean',
      auth_date: nowSec - 15
    };
    const hash = signTelegramWidgetPayload(base, botToken);

    const verified = verifyTelegramWidgetAuth({ ...base, hash }, botToken, 900, nowSec);
    expect(verified).toEqual({
      telegramUserId: '99887766',
      firstName: 'Maya',
      lastName: 'Bean',
      username: 'mayabean',
      allowsWriteToPm: true,
      displayName: 'Maya Bean'
    });
  });

  it('rejects tampered widget signature and expired auth_date', () => {
    const base = {
      id: 99887766,
      first_name: 'Maya',
      auth_date: nowSec - 15
    };
    const hash = signTelegramWidgetPayload(base, botToken);

    expect(() =>
      verifyTelegramWidgetAuth({ ...base, first_name: 'Mallory', hash }, botToken, 900, nowSec)
    ).toThrow(/Invalid Telegram login signature/);

    const expiredBase = { id: 99887766, first_name: 'Maya', auth_date: nowSec - 901 };
    const expiredHash = signTelegramWidgetPayload(expiredBase, botToken);
    expect(() =>
      verifyTelegramWidgetAuth({ ...expiredBase, hash: expiredHash }, botToken, 900, nowSec)
    ).toThrow(/expired/);
  });
});

describe('DefaultEmailSender order notifications', () => {
  it('logs rich order status and barista issue alert emails in local fallback mode', async () => {
    const logged: Array<{ obj: Record<string, unknown>; msg: string }> = [];
    const sender = new DefaultEmailSender({
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      from: 'Kampot Coffee <noreply@kampotcoffee.local>',
      logger: {
        info(obj, msg) {
          logged.push({ obj, msg });
        },
        warn() {}
      }
    });

    await sender.sendOrderStatusEmail({
      to: 'maya@example.com',
      customerName: 'Maya Bean',
      orderId: 'order-1',
      orderNumber: 'KC-1042',
      status: 'preparing',
      pickupName: 'Maya Bean',
      contactPhone: '+855 12 345 678',
      storeName: 'Kampot Coffee',
      pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
      pickupAddress: '#28 Street 306, Phnom Penh',
      totalCents: 800,
      currency: 'USD',
      estimatedPrepMinutes: 5,
      items: [
        {
          productName: 'Caffe Latte',
          quantity: 1,
          lineTotalCents: 800,
          modifiers: ['Iced', 'Oat Milk']
        }
      ],
      orderUrl: 'http://localhost:5173/orders/order-1'
    });

    await sender.sendOrderIssueAlertEmail({
      to: 'maya@example.com',
      customerName: 'Maya Bean',
      orderId: 'order-1',
      orderNumber: 'KC-1042',
      pickupName: 'Maya Bean',
      storeName: 'Kampot Coffee',
      pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
      message: 'Out of oat milk — would almond milk work?',
      orderUrl: 'http://localhost:5173/orders/order-1'
    });

    expect(logged).toHaveLength(2);
    expect(logged[0]!.obj.subject).toContain('KC-1042');
    expect(logged[0]!.obj.subject).toContain('Preparing Your Drinks');
    expect(logged[1]!.obj.subject).toContain('Action Needed');
    expect(logged[1]!.obj.subject).toContain('KC-1042');
  });
});

describe('Telegram Bot persistent reply keyboard shortcuts', () => {
  function createMockBotClient() {
    const sentMessages: Array<Parameters<TelegramBotClient['sendMessage']>[0]> = [];
    const client: TelegramBotClient = {
      async sendMessage(params) {
        sentMessages.push(params);
      },
      async answerCallbackQuery() {},
      async setMyCommands() {},
      async setWebhook() {},
      async setChatMenuButton() {}
    };
    return { client, sentMessages };
  }

  it('builds a persistent resized reply keyboard with web_app links for HTTPS origins', () => {
    const markup = buildMainReplyKeyboard('https://kampot.example.com/');
    expect(markup.resize_keyboard).toBe(true);
    expect(markup.is_persistent).toBe(true);
    expect(markup.input_field_placeholder).toBeTruthy();

    const buttons = markup.keyboard.flat();
    expect(buttons.map((b) => b.text)).toEqual([
      '🧾 Menu',
      '📋 My Orders',
      '🔍 Track Order',
      '📍 Locations',
      '🕒 Hours',
      '📱 Share Phone',
      '❓ Help'
    ]);

    expect(buttons[0]?.web_app).toEqual({ url: 'https://kampot.example.com/' });
    expect(buttons[1]?.web_app).toEqual({ url: 'https://kampot.example.com/orders' });
    expect(buttons[2]?.web_app).toEqual({ url: 'https://kampot.example.com/orders' });
    expect(buttons[3]?.web_app).toEqual({ url: 'https://kampot.example.com/map' });
    expect(buttons[4]?.web_app).toEqual({ url: 'https://kampot.example.com/map' });
    expect(buttons[5]?.request_contact).toBe(true);
    expect(buttons[6]?.web_app).toBeUndefined();
    expect(Object.keys(REPLY_KEYBOARD_SHORTCUTS)).toEqual(buttons.map((b) => b.text));

    const httpFallback = buildMainReplyKeyboard('http://localhost:5173');
    expect(httpFallback.keyboard.flat().some((b) => b.web_app !== undefined)).toBe(false);
  });

  it('dispatches reply keyboard shortcut taps to matching bot command handlers', async () => {
    const { client, sentMessages } = createMockBotClient();
    const deps = {
      db: {} as never,
      botClient: client,
      appBaseUrl: 'https://kampot.example.com',
      logger: { warn: () => {} }
    };

    await handleTelegramUpdate(
      { message: { message_id: 1, chat: { id: 42, type: 'private' }, text: '❓ Help' } },
      deps
    );
    await handleTelegramUpdate(
      { message: { message_id: 2, chat: { id: 42, type: 'private' }, text: '📱 Share Phone' } },
      deps
    );
    await handleTelegramUpdate(
      { message: { message_id: 3, chat: { id: 42, type: 'private' }, text: '📋 My Orders' } },
      deps
    );
    await handleTelegramUpdate(
      { message: { message_id: 4, chat: { id: 42, type: 'private' }, text: '🔍 Track Order' } },
      deps
    );
    await handleTelegramUpdate(
      { message: { message_id: 5, chat: { id: 42, type: 'private' }, text: 'hello' } },
      deps
    );

    expect(sentMessages).toHaveLength(5);
    expect(sentMessages[0]!.text).toContain('Kampot Coffee Bot Commands');
    expect(sentMessages[1]!.text).toContain('Share Your Contact Phone Number');
    expect(sentMessages[1]!.replyMarkup).toMatchObject({ one_time_keyboard: true });
    expect(sentMessages[2]!.text).toContain('open the Kampot Coffee Mini App');
    expect(sentMessages[3]!.text).toContain('check your live order status');
    expect(sentMessages[4]!.text).toContain('Tap a shortcut below');
    expect(sentMessages[4]!.replyMarkup).toEqual(buildMainReplyKeyboard('https://kampot.example.com'));
  });
});
