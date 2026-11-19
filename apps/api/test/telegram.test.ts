import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildOrderNotificationKeyboard,
  formatOrderNotificationHtml
} from '../src/modules/telegram/notifier.js';
import { verifyTelegramInitData } from '../src/modules/telegram/verifyInitData.js';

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

describe('Telegram rich order notifications', () => {
  it('formats itemized order details, progress tracker, and pickup info as escaped HTML', () => {
    const html = formatOrderNotificationHtml({
      telegramUserId: '99887766',
      allowsWriteToPm: true,
      orderId: 'order-123',
      orderNumber: 'CF-1042',
      status: 'preparing',
      pickupName: 'Alex <Roast>',
      storeName: 'Coffee',
      pickupAddress: '42 Artisan Lane, Suite 101',
      pickupInstructions: 'Pick up at the espresso bar',
      operatingHoursText: 'Mon–Sun, 07:00 – 19:00',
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

    expect(html).toContain('Now Preparing Your Drinks');
    expect(html).toContain('<code>CF-1042</code>');
    expect(html).toContain('Alex &lt;Roast&gt;');
    expect(html).toContain('<b>● Confirmed</b> → <b>● Preparing</b> → ○ Ready → ○ Picked Up');
    expect(html).toContain('2× Caffe Latte');
    expect(html).toContain('Iced · Large 16 oz · Oat Milk');
    expect(html).toContain('Less ice &amp; extra foam');
    expect(html).toContain('$10.25 USD');
    expect(html).toContain('42 Artisan Lane, Suite 101');
  });

  it('builds inline web_app keyboard buttons for HTTPS origins and omits them for HTTP', () => {
    const kb = buildOrderNotificationKeyboard(
      {
        telegramUserId: '99887766',
        allowsWriteToPm: true,
        orderId: 'order-123',
        orderNumber: 'CF-1042',
        status: 'paid'
      },
      'https://coffee.example.com/'
    );

    expect(kb?.inline_keyboard).toHaveLength(2);
    expect(kb?.inline_keyboard[0]?.[0]?.web_app?.url).toBe(
      'https://coffee.example.com/orders/order-123'
    );
    expect(kb?.inline_keyboard[0]?.[1]?.web_app?.url).toBe('https://coffee.example.com/orders');
    expect(kb?.inline_keyboard[1]?.[0]?.web_app?.url).toBe('https://coffee.example.com/map');
    expect(kb?.inline_keyboard[1]?.[1]?.web_app?.url).toBe('https://coffee.example.com/');

    const httpKb = buildOrderNotificationKeyboard(
      {
        telegramUserId: '99887766',
        allowsWriteToPm: true,
        orderId: 'order-123',
        orderNumber: 'CF-1042',
        status: 'paid'
      },
      'http://localhost:5173'
    );
    expect(httpKb).toBeUndefined();
  });
});
