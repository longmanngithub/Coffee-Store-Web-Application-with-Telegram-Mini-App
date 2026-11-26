import crypto from 'node:crypto';
import { unauthorized } from '../../lib/errors.js';

export interface VerifiedTelegramUser {
  telegramUserId: string;
  firstName: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  allowsWriteToPm: boolean;
  displayName: string;
}

function normalizeTelegramPhotoUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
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
  const photoUrl = normalizeTelegramPhotoUrl(u.photo_url);
  const allowsWriteToPm = u.allows_write_to_pm === true;
  const displayName = [firstName, lastName].filter(Boolean).join(' ');

  return {
    telegramUserId: String(u.id),
    firstName,
    lastName,
    username,
    ...(photoUrl ? { photoUrl } : {}),
    allowsWriteToPm,
    displayName
  };
}

export interface TelegramWidgetAuthInput {
  id: number | string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

/**
 * Verify official Telegram Login Widget payload per
 * https://core.telegram.org/widgets/login#checking-authorization.
 */
export function verifyTelegramWidgetAuth(
  payload: TelegramWidgetAuthInput,
  botToken: string,
  maxAgeSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): VerifiedTelegramUser {
  if (!/^[0-9a-f]{64}$/i.test(payload.hash)) {
    throw unauthorized('INVALID_TELEGRAM_AUTH', 'Malformed Telegram signature.');
  }

  const authDate = Number(payload.auth_date);
  if (!Number.isInteger(authDate) || authDate <= 0) {
    throw unauthorized('INVALID_TELEGRAM_AUTH', 'Invalid Telegram auth_date.');
  }

  if (nowSeconds - authDate > maxAgeSeconds || authDate - nowSeconds > 60) {
    throw unauthorized('EXPIRED_TELEGRAM_AUTH', 'Telegram login expired. Please try again.');
  }

  const candidateFields: Record<string, string | undefined> = {
    auth_date: String(authDate),
    first_name: payload.first_name,
    id: String(payload.id),
    last_name: payload.last_name,
    photo_url: payload.photo_url,
    username: payload.username
  };

  const entries = Object.entries(candidateFields)
    .filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1].length > 0)
    .sort(([a], [b]) => a.localeCompare(b));

  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const computedHashHex = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const providedBuf = Buffer.from(payload.hash, 'hex');
  const computedBuf = Buffer.from(computedHashHex, 'hex');

  if (
    providedBuf.length !== computedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, computedBuf)
  ) {
    throw unauthorized('INVALID_TELEGRAM_AUTH', 'Invalid Telegram login signature.');
  }

  const firstName = payload.first_name.trim() || 'Kampot Coffee Guest';
  const lastName = payload.last_name?.trim() ? payload.last_name.trim() : undefined;
  const username = payload.username?.trim() ? payload.username.trim() : undefined;
  const photoUrl = normalizeTelegramPhotoUrl(payload.photo_url);
  const displayName = [firstName, lastName].filter(Boolean).join(' ');

  return {
    telegramUserId: String(payload.id),
    firstName,
    lastName,
    username,
    ...(photoUrl ? { photoUrl } : {}),
    allowsWriteToPm: true,
    displayName
  };
}
