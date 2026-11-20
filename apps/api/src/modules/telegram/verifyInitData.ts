import crypto from 'node:crypto';
import { unauthorized } from '../../lib/errors.js';

export interface VerifiedTelegramUser {
  telegramUserId: string;
  firstName: string;
  lastName?: string;
  username?: string;
  allowsWriteToPm: boolean;
  displayName: string;
}

/**
 * Verify Telegram WebApp initData HMAC-SHA256 signature and auth_date freshness
 * per https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app.
 */
export function verifyTelegramInitData(
  initDataRaw: string,
  botToken: string,
  maxAgeSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): VerifiedTelegramUser {
  const params = new URLSearchParams(initDataRaw);
  const providedHash = params.get('hash');
  const authDateRaw = params.get('auth_date');
  const userRaw = params.get('user');

  if (!providedHash || !authDateRaw || !userRaw) {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Missing required Telegram authentication fields.');
  }

  if (!/^[0-9a-f]{64}$/i.test(providedHash)) {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Malformed Telegram signature.');
  }

  const authDate = Number(authDateRaw);
  if (!Number.isInteger(authDate) || authDate <= 0) {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Invalid Telegram auth_date.');
  }

  if (nowSeconds - authDate > maxAgeSeconds || authDate - nowSeconds > 60) {
    throw unauthorized('EXPIRED_TELEGRAM_INIT_DATA', 'Telegram session expired. Please reopen the Mini App.');
  }

  const entries: Array<[string, string]> = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      entries.push([key, value]);
    }
  });
  entries.sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHashHex = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const providedBuf = Buffer.from(providedHash, 'hex');
  const computedBuf = Buffer.from(computedHashHex, 'hex');

  if (providedBuf.length !== computedBuf.length || !crypto.timingSafeEqual(providedBuf, computedBuf)) {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Invalid Telegram signature.');
  }

  let parsedUser: unknown;
  try {
    parsedUser = JSON.parse(userRaw);
  } catch {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Malformed Telegram user payload.');
  }

  if (!parsedUser || typeof parsedUser !== 'object') {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Malformed Telegram user payload.');
  }

  const u = parsedUser as Record<string, unknown>;
  if (typeof u.id !== 'number' && typeof u.id !== 'string') {
    throw unauthorized('INVALID_TELEGRAM_INIT_DATA', 'Missing Telegram user identifier.');
  }

  const firstName = typeof u.first_name === 'string' && u.first_name.trim() ? u.first_name.trim() : 'Kampot Coffee Guest';
  const lastName = typeof u.last_name === 'string' && u.last_name.trim() ? u.last_name.trim() : undefined;
  const username = typeof u.username === 'string' && u.username.trim() ? u.username.trim() : undefined;
  const allowsWriteToPm = u.allows_write_to_pm === true;
  const displayName = [firstName, lastName].filter(Boolean).join(' ');

  return {
    telegramUserId: String(u.id),
    firstName,
    lastName,
    username,
    allowsWriteToPm,
    displayName
  };
}
