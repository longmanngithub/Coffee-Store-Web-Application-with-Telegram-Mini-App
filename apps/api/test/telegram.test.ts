import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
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
