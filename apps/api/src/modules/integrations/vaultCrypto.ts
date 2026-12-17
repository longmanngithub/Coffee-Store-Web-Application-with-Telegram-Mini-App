import crypto from 'node:crypto';

const AAD_PREFIX = 'kampot:integrations:v1:';
const DEV_FALLBACK_MASTER_KEY = 'kampot_dev_integrations_master_key_2026_do_not_use_in_prod';
const GCM_NONCE_BYTES = 12;
const GCM_AUTH_TAG_BYTES = 16;

export interface VaultCryptoOptions {
  masterKey?: string;
  fallbackSecret?: string;
  isProduction?: boolean;
}

/**
 * AES-256-GCM envelope encryption for per-merchant, per-provider integration secrets.
 * Completely independent of process.env; callers inject key material explicitly.
 */
export class VaultCrypto {
  private readonly key: Buffer;

  private constructor(key: Buffer) {
    this.key = key;
  }

  static fromSecrets(options: VaultCryptoOptions): VaultCrypto {
    const masterKey = options.masterKey?.trim() ?? '';
    const fallbackSecret = options.fallbackSecret?.trim() ?? '';
    const isProduction = Boolean(options.isProduction);

    if (masterKey.length > 0) {
      if (isProduction && (masterKey.length < 32 || masterKey.startsWith('replace_with_'))) {
        throw new Error('INTEGRATIONS_MASTER_KEY must be at least 32 characters in production.');
      }
      const key = crypto.createHash('sha256').update(masterKey, 'utf8').digest();
      return new VaultCrypto(key);
    }

    if (fallbackSecret.length > 0) {
      const derived = crypto.hkdfSync(
        'sha256',
        Buffer.from(fallbackSecret, 'utf8'),
        Buffer.from('kampot-coffee', 'utf8'),
        Buffer.from('integrations-vault:aes-256-gcm:v1', 'utf8'),
        32
      );
      return new VaultCrypto(Buffer.from(derived));
    }

    if (isProduction) {
      throw new Error(
        'INTEGRATIONS_MASTER_KEY (or BETTER_AUTH_SECRET) must be configured in production.'
      );
    }

    const devKey = crypto.createHash('sha256').update(DEV_FALLBACK_MASTER_KEY, 'utf8').digest();
    return new VaultCrypto(devKey);
  }

  encryptSecrets(
    merchantId: string,
    provider: string,
    secrets: Record<string, string>
  ): { encryptedSecrets: string | null; nonce: string | null } {
    const clean: Record<string, string> = {};
    for (const [k, raw] of Object.entries(secrets)) {
      if (typeof raw === 'string' && raw.trim().length > 0) {
        clean[k] = raw;
      }
    }
    if (Object.keys(clean).length === 0) {
      return { encryptedSecrets: null, nonce: null };
    }

    const plaintext = Buffer.from(JSON.stringify(clean), 'utf8');
    const iv = crypto.randomBytes(GCM_NONCE_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv, {
      authTagLength: GCM_AUTH_TAG_BYTES
    });
    cipher.setAAD(Buffer.from(`${AAD_PREFIX}${merchantId}:${provider}`, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const sealed = Buffer.concat([encrypted, authTag]);

    return {
      encryptedSecrets: sealed.toString('base64'),
      nonce: iv.toString('base64')
    };
  }

  decryptSecrets(
    merchantId: string,
    provider: string,
    encryptedSecrets: string | null | undefined,
    nonce: string | null | undefined
  ): Record<string, string> {
    if (!encryptedSecrets || !nonce) {
      return {};
    }

    const sealed = Buffer.from(encryptedSecrets, 'base64');
    const iv = Buffer.from(nonce, 'base64');
    if (iv.length !== GCM_NONCE_BYTES) {
      throw new Error(`Invalid vault nonce length: ${iv.length}`);
    }
    if (sealed.length < GCM_AUTH_TAG_BYTES) {
      throw new Error('Invalid vault ciphertext length');
    }

    const ciphertext = sealed.subarray(0, sealed.length - GCM_AUTH_TAG_BYTES);
    const authTag = sealed.subarray(sealed.length - GCM_AUTH_TAG_BYTES);

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv, {
      authTagLength: GCM_AUTH_TAG_BYTES
    });
    decipher.setAAD(Buffer.from(`${AAD_PREFIX}${merchantId}:${provider}`, 'utf8'));
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8'
    );
    const parsed = JSON.parse(plaintext) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') {
        out[k] = v;
      }
    }
    return out;
  }
}

/**
 * Redacts a secret value, preserving only a tiny non-reversible hint for longer tokens.
 */
export function maskSecret(val: string | null | undefined): string {
  const trimmed = (val ?? '').trim();
  if (trimmed.length === 0) {
    return '';
  }
  const chars = Array.from(trimmed);
  if (chars.length <= 8) {
    return '••••••••';
  }
  return `${chars.slice(0, 4).join('')}••••••••••••${chars.slice(-4).join('')}`;
}
