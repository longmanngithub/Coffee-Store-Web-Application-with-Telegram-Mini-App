import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_KEY_LENGTH = 64;

/** Hash password using Node built-in scrypt with a 16-byte random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = (await scryptAsync(password, salt, SCRYPT_KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

/** Constant-time password verification against a stored scrypt hash. */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) {
    return false;
  }

  const expected = Buffer.from(hashHex, 'hex');
  const derivedKey = (await scryptAsync(password, salt, expected.length)) as Buffer;
  if (derivedKey.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedKey, expected);
}

/** Generate a cryptographically random opaque session token. */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** Hash an opaque session token with SHA-256 before persistence or lookup. */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
