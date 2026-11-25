import crypto from 'node:crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  emailOtpSendSchema,
  emailOtpVerifySchema,
  guestCheckoutAuthSchema,
  mfaConfirmSchema,
  mfaSetupSchema,
  mfaVerifySchema,
  type MfaSetupDto,
  type UserSessionDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  authRateLimits,
  emailOtpTokens,
  userMfaConfigs
} from '../../db/platformTenancySchema.js';
import { authSessions, authUsers, customers, sessions } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { generateSessionToken, hashToken } from '../../lib/crypto.js';
import { badRequest, forbidden, unauthorized } from '../../lib/errors.js';
import type { SharedRateLimitStore } from '../../lib/rateLimitStore.js';
import { parseBody } from '../../lib/validation.js';
import {
  createAuthMiddleware,
  TELEGRAM_WEB_SESSION_COOKIE
} from '../../middleware/auth.js';
import { listUserMerchantMemberships } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';
import { rateLimitedError, rateLimitStoreUnavailableError } from './security.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secretBase32: string, timeStepOffset = 0, nowMs = Date.now()): string {
  const counter = Math.floor(nowMs / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const key = decodeBase32(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, candidate: string, nowMs = Date.now()): boolean {
  const trimmed = candidate.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secretBase32, offset, nowMs);
    if (crypto.timingSafeEqual(Buffer.from(trimmed), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

function deriveEncryptionKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`mfa:${secret}`).digest();
}

function encryptMfaSecret(plain: string, appSecret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveEncryptionKey(appSecret), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptMfaSecret(ciphertext: string, appSecret: string): string {
  const [ivHex, tagHex, encHex] = ciphertext.split(':');
  if (!ivHex || !tagHex || !encHex) {
    throw new Error('Corrupt MFA secret.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveEncryptionKey(appSecret),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]).toString(
    'utf8'
  );
}

/** Persistent PostgreSQL rate-limiter safe across cold serverless invocations. */
export async function checkDbRateLimit(
  db: AppDb,
  bucketKey: string,
  limit: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const now = new Date();
  const [existing] = await db
    .select()
    .from(authRateLimits)
    .where(eq(authRateLimits.bucketKey, bucketKey))
    .limit(1);

  if (!existing || existing.windowResetAt.getTime() <= now.getTime()) {
    await db
      .insert(authRateLimits)
      .values({
        bucketKey,
        hitCount: 1,
        windowResetAt: new Date(now.getTime() + windowMs),
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: authRateLimits.bucketKey,
        set: {
          hitCount: 1,
          windowResetAt: new Date(now.getTime() + windowMs),
          updatedAt: now
        }
      });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (existing.hitCount >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.windowResetAt.getTime() - now.getTime()) / 1000))
    };
  }

  await db
    .update(authRateLimits)
    .set({ hitCount: existing.hitCount + 1, updatedAt: now })
    .where(eq(authRateLimits.bucketKey, bucketKey));

  return { allowed: true, retryAfterSeconds: 0 };
}

function setCustomerWebCookie(reply: FastifyReply, rawToken: string, maxAgeSeconds: number, env: AppEnv): void {
  reply.setCookie(TELEGRAM_WEB_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: env.COOKIE_SECURE ? 'none' : 'lax',
    secure: env.COOKIE_SECURE,
    path: '/',
    maxAge: maxAgeSeconds
  });
}

export function registerDomain1AuthRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  emailSender?: EmailSender,
  options: { enableRateLimit?: boolean; rateLimitStore?: SharedRateLimitStore } = {}
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);
  const rateLimitStore = options.rateLimitStore;
  const authRateLimitEnabled = options.enableRateLimit !== false;
  const failClosedOnStoreError =
    env.NODE_ENV === 'production' || rateLimitStore?.backend === 'redis';

  // Guest checkout session creation (per-merchant customer link + 24h web cookie)
  fastify.post('/api/auth/guest', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(guestCheckoutAuthSchema, request.body ?? {});

    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const locale = body.preferredLocale ?? merchant.defaultLocale;

    const [createdCustomer] = await db
      .insert(customers)
      .values({
        displayName: body.displayName,
        phone: body.phone ?? null,
        isGuest: true,
        preferredLocale: locale
      })
      .returning();

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: createdCustomer!.id,
      isGuest: true,
      preferredLocale: locale
    });

    await db.insert(sessions).values({
      customerId: createdCustomer!.id,
      platform: 'web',
      tokenHash,
      expiresAt
    });

    setCustomerWebCookie(reply, rawToken, 24 * 60 * 60, env);

    reply.code(201);
    return {
      customer: {
        id: createdCustomer!.id,
        displayName: createdCustomer!.displayName,
        email: null,
        emailVerified: false,
        image: null,
        phone: createdCustomer!.phone,
        role: 'customer',
        platform: 'web',
        hasWebAccount: false,
        hasTelegramAccount: false,
        authMethods: [],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: true,
        preferredLocale: locale,
        marketingConsentStatus: 'not_asked'
      }
    };
  });

  // Email 6-digit OTP send (login / recovery)
  fastify.post('/api/auth/otp/send', async (request, reply) => {
    const body = parseBody(emailOtpSendSchema, request.body);
    if (authRateLimitEnabled) {
      const clientIp = request.ip || 'unknown';
      let rate: { allowed: boolean; retryAfterSeconds: number };
      if (rateLimitStore) {
        try {
          const [emailHit, ipHit] = await Promise.all([
            rateLimitStore.incrementWindow(
              'auth-otp-send',
              body.email.toLowerCase(),
              10 * 60_000
            ),
            rateLimitStore.incrementWindow(
              'auth-otp-send-ip',
              clientIp,
              10 * 60_000
            )
          ]);
          const blocked = emailHit.current > 5 || ipHit.current > 20;
          const maxTtl = Math.max(emailHit.ttlMs, ipHit.ttlMs);
          rate = blocked
            ? { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(maxTtl / 1000)) }
            : { allowed: true, retryAfterSeconds: 0 };
        } catch (err) {
          rateLimitStore.recordStoreError('auth:otp-send', err);
          if (failClosedOnStoreError) {
            throw rateLimitStoreUnavailableError();
          }
          rate = { allowed: true, retryAfterSeconds: 0 };
        }
      } else {
        const [emailRate, ipRate] = await Promise.all([
          checkDbRateLimit(db, `otp-send:${body.email}`, 5, 10 * 60_000),
          checkDbRateLimit(db, `otp-send-ip:${clientIp}`, 20, 10 * 60_000)
        ]);
        rate = !emailRate.allowed
          ? emailRate
          : !ipRate.allowed
            ? ipRate
            : { allowed: true, retryAfterSeconds: 0 };
      }

      if (!rate.allowed) {
        reply.header('Retry-After', String(rate.retryAfterSeconds));
        return reply.code(429).send({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many OTP requests. Please wait before trying again.'
          }
        });
      }
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = hashToken(`${body.email}:${code}`);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.insert(emailOtpTokens).values({
      email: body.email,
      purpose: body.purpose,
      codeHash,
      expiresAt
    });

    if (emailSender) {
      if (emailSender.sendGenericEmail) {
        await emailSender.sendGenericEmail({
          to: body.email,
          subject: 'Your Kampot SaaS verification code',
          text: `Your 6-digit sign-in / recovery code is: ${code} (valid for 10 minutes).`
        });
      } else {
        await emailSender.sendVerificationEmail({
          to: body.email,
          name: body.email,
          verifyUrl: `otp:${code}`
        });
      }
    }

    return { ok: true, expiresAt: expiresAt.toISOString() };
  });

  // Email 6-digit OTP verify & session issuance
  fastify.post('/api/auth/otp/verify', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(emailOtpVerifySchema, request.body);

    if (authRateLimitEnabled && rateLimitStore) {
      const clientIp = request.ip || 'unknown';
      try {
        const hit = await rateLimitStore.incrementWindow(
          'auth-otp-verify',
          `${body.email.toLowerCase()}|${clientIp}`,
          10 * 60_000
        );
        if (hit.current > 15) {
          const retryAfterSeconds = Math.max(1, Math.ceil(hit.ttlMs / 1000));
          reply.header('Retry-After', String(retryAfterSeconds));
          throw rateLimitedError(retryAfterSeconds, 'Too many OTP verification attempts.');
        }
      } catch (err) {
        if (err instanceof Error && 'statusCode' in err) throw err;
        rateLimitStore.recordStoreError('auth:otp-verify', err);
        if (failClosedOnStoreError) {
          throw rateLimitStoreUnavailableError();
        }
      }
    }

    const now = new Date();
    const verification = await db.transaction(async (tx) => {
      const [tokenRow] = await tx
        .select()
        .from(emailOtpTokens)
        .where(
          and(
            eq(emailOtpTokens.email, body.email),
            gt(emailOtpTokens.expiresAt, now),
            isNull(emailOtpTokens.consumedAt)
          )
        )
        .orderBy(desc(emailOtpTokens.createdAt))
        .for('update')
        .limit(1);

      if (!tokenRow || tokenRow.attemptCount >= 5) {
        return { ok: false as const };
      }

      const candidateHash = hashToken(`${body.email}:${body.code}`);
      if (!crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(tokenRow.codeHash))) {
        await tx
          .update(emailOtpTokens)
          .set({ attemptCount: tokenRow.attemptCount + 1 })
          .where(eq(emailOtpTokens.id, tokenRow.id));
        return { ok: false as const };
      }

      const [consumedToken] = await tx
        .update(emailOtpTokens)
        .set({ consumedAt: now })
        .where(and(eq(emailOtpTokens.id, tokenRow.id), isNull(emailOtpTokens.consumedAt)))
        .returning({ id: emailOtpTokens.id });

      return { ok: Boolean(consumedToken) };
    });

    if (!verification.ok) {
      throw unauthorized('OTP_INVALID_OR_EXPIRED', 'Verification code is invalid or has expired.');
    }

    let [user] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.email, body.email))
      .limit(1);

    if (!user) {
      const newUserId = crypto.randomBytes(16).toString('hex');
      const [inserted] = await db
        .insert(authUsers)
        .values({
          id: newUserId,
          email: body.email,
          name: body.email.split('@')[0] || 'Customer',
          role: 'customer',
          emailVerified: true,
          banned: false,
          createdAt: now,
          updatedAt: now
        })
        .returning();
      user = inserted!;
    } else if (!user.emailVerified) {
      await db
        .update(authUsers)
        .set({ emailVerified: true, updatedAt: now })
        .where(eq(authUsers.id, user.id));
    }

    let [customer] = await db
      .select()
      .from(customers)
      .where(eq(customers.betterAuthUserId, user.id))
      .limit(1);

    if (!customer) {
      const [createdCustomer] = await db
        .insert(customers)
        .values({
          betterAuthUserId: user.id,
          displayName: user.name,
          phone: user.phone ?? null,
          isGuest: false
        })
        .returning();
      customer = createdCustomer!;
    }

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: customer.id,
      isGuest: false
    });

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(sessions).values({
      customerId: customer.id,
      platform: 'web',
      tokenHash: hashToken(rawToken),
      expiresAt
    });

    setCustomerWebCookie(reply, rawToken, 7 * 24 * 60 * 60, env);

    await recordAuditLog(db, {
      merchantId: merchant.merchantId,
      actorUserId: user.id,
      actorType: 'customer',
      action: 'auth.otp.verified',
      targetType: 'auth_user',
      targetId: user.id
    });

    return {
      ok: true,
      customer: {
        id: customer.id,
        displayName: user.name || customer.displayName,
        email: user.email,
        emailVerified: true
      }
    };
  });

  // TOTP MFA setup + confirmation + recovery codes
  fastify.post('/api/auth/mfa/setup', async (request) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    if (!auth.betterAuthUserId || !auth.email) {
      throw badRequest('WEB_ACCOUNT_REQUIRED', 'TOTP MFA requires a web email account.');
    }
    const body = parseBody(mfaSetupSchema, request.body ?? {});

    const [existingCfg] = await db
      .select()
      .from(userMfaConfigs)
      .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId))
      .limit(1);

    if (existingCfg?.enabled) {
      const currentCode = body?.currentCode?.trim();
      if (!currentCode) {
        throw forbidden(
          'MFA_ALREADY_ENABLED',
          'Two-factor authentication is already enabled. Provide your current authenticator or recovery code to reconfigure.'
        );
      }
      const existingSecret = decryptMfaSecret(existingCfg.totpSecretEncrypted, env.BETTER_AUTH_SECRET);
      const totpMatched = verifyTotpCode(existingSecret, currentCode);
      const recoveryHash = hashToken(currentCode.toUpperCase());
      const recoveryMatched = (existingCfg.recoveryCodeHashesJson ?? []).includes(recoveryHash);
      if (!totpMatched && !recoveryMatched) {
        throw unauthorized('INVALID_MFA_CODE', 'Current authenticator or recovery code is invalid.');
      }
    }

    const secretBase32 = encodeBase32(crypto.randomBytes(20));
    const recoveryCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
    );
    const recoveryHashes = recoveryCodes.map((c) => hashToken(c));
    const encryptedSecret = encryptMfaSecret(secretBase32, env.BETTER_AUTH_SECRET);

    await db
      .insert(userMfaConfigs)
      .values({
        authUserId: auth.betterAuthUserId,
        totpSecretEncrypted: encryptedSecret,
        enabled: false,
        recoveryCodeHashesJson: recoveryHashes
      })
      .onConflictDoUpdate({
        target: userMfaConfigs.authUserId,
        set: {
          totpSecretEncrypted: encryptedSecret,
          enabled: false,
          recoveryCodeHashesJson: recoveryHashes,
          updatedAt: new Date()
        }
      });

    const issuer = encodeURIComponent('KampotCoffeeSaaS');
    const label = encodeURIComponent(auth.email);
    const setup: MfaSetupDto = {
      secret: secretBase32,
      otpauthUrl: `otpauth://totp/${issuer}:${label}?secret=${secretBase32}&issuer=${issuer}`,
      recoveryCodes
    };
    return setup;
  });

  fastify.post('/api/auth/mfa/confirm', async (request) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    if (!auth.betterAuthUserId) {
      throw badRequest('WEB_ACCOUNT_REQUIRED', 'TOTP MFA requires a web account.');
    }
    const body = parseBody(mfaConfirmSchema, request.body);

    const [cfg] = await db
      .select()
      .from(userMfaConfigs)
      .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId))
      .limit(1);

    if (!cfg) {
      throw badRequest('MFA_NOT_INITIALIZED', 'Call /api/auth/mfa/setup first.');
    }

    const secret = decryptMfaSecret(cfg.totpSecretEncrypted, env.BETTER_AUTH_SECRET);
    if (!verifyTotpCode(secret, body.code)) {
      throw unauthorized('INVALID_TOTP_CODE', 'Authenticator code did not match.');
    }

    const confirmedAt = new Date();
    await db
      .update(userMfaConfigs)
      .set({ enabled: true, verifiedAt: confirmedAt, updatedAt: confirmedAt })
      .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId));

    if (auth.sessionId) {
      await db
        .update(authSessions)
        .set({ mfaVerifiedAt: confirmedAt, updatedAt: confirmedAt })
        .where(eq(authSessions.id, auth.sessionId));
    }

    await recordAuditLog(db, {
      actorUserId: auth.betterAuthUserId,
      actorType: 'customer',
      action: 'auth.mfa.enabled',
      targetType: 'auth_user',
      targetId: auth.betterAuthUserId
    });

    return { ok: true, enabled: true };
  });

  fastify.post('/api/auth/mfa/verify', async (request, reply) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    if (!auth.betterAuthUserId) {
      throw badRequest('WEB_ACCOUNT_REQUIRED', 'TOTP MFA requires a web account.');
    }
    const body = parseBody(mfaVerifySchema, request.body);

    if (authRateLimitEnabled) {
      const clientIp = request.ip || 'unknown';
      if (rateLimitStore) {
        try {
          const [userHit, ipHit] = await Promise.all([
            rateLimitStore.incrementWindow('auth-mfa-verify', auth.betterAuthUserId, 10 * 60_000),
            rateLimitStore.incrementWindow('auth-mfa-verify-ip', clientIp, 10 * 60_000)
          ]);
          if (userHit.current > 10 || ipHit.current > 30) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil(Math.max(userHit.ttlMs, ipHit.ttlMs) / 1000)
            );
            reply.header('Retry-After', String(retryAfterSeconds));
            throw rateLimitedError(retryAfterSeconds, 'Too many MFA verification attempts.');
          }
        } catch (err) {
          if (err instanceof Error && 'statusCode' in err) throw err;
          rateLimitStore.recordStoreError('auth:mfa-verify', err);
          if (failClosedOnStoreError) {
            throw rateLimitStoreUnavailableError();
          }
        }
      } else {
        const rate = await checkDbRateLimit(
          db,
          `mfa-verify:${auth.betterAuthUserId}:${clientIp}`,
          10,
          10 * 60_000
        );
        if (!rate.allowed) {
          reply.header('Retry-After', String(rate.retryAfterSeconds));
          throw rateLimitedError(rate.retryAfterSeconds, 'Too many MFA verification attempts.');
        }
      }
    }

    const [cfg] = await db
      .select()
      .from(userMfaConfigs)
      .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId))
      .limit(1);

    if (!cfg || !cfg.enabled) {
      throw badRequest('MFA_NOT_ENABLED', 'Two-factor authentication is not enabled.');
    }

    const now = new Date();
    const secret = decryptMfaSecret(cfg.totpSecretEncrypted, env.BETTER_AUTH_SECRET);
    if (verifyTotpCode(secret, body.code)) {
      if (auth.sessionId) {
        await db
          .update(authSessions)
          .set({ mfaVerifiedAt: now, updatedAt: now })
          .where(eq(authSessions.id, auth.sessionId));
      }
      return { verified: true, method: 'totp' };
    }

    const candidateRecoveryHash = hashToken(body.code.trim().toUpperCase());
    const remaining = (cfg.recoveryCodeHashesJson ?? []).filter((h) => h !== candidateRecoveryHash);
    if (remaining.length < (cfg.recoveryCodeHashesJson ?? []).length) {
      await db
        .update(userMfaConfigs)
        .set({ recoveryCodeHashesJson: remaining, updatedAt: now })
        .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId));
      if (auth.sessionId) {
        await db
          .update(authSessions)
          .set({ mfaVerifiedAt: now, updatedAt: now })
          .where(eq(authSessions.id, auth.sessionId));
      }
      return { verified: true, method: 'recovery_code', remainingRecoveryCodes: remaining.length };
    }

    throw unauthorized('INVALID_MFA_CODE', 'Invalid authenticator or recovery code.');
  });

  // Active sessions & device management
  fastify.get('/api/auth/sessions', async (request) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    const now = new Date();
    const list: UserSessionDto[] = [];

    if (auth.betterAuthUserId) {
      const baSessions = await db
        .select()
        .from(authSessions)
        .where(and(eq(authSessions.userId, auth.betterAuthUserId), gt(authSessions.expiresAt, now)))
        .orderBy(desc(authSessions.createdAt));

      for (const s of baSessions) {
        list.push({
          id: s.id,
          tokenPrefix: s.token.slice(0, 8),
          userAgent: s.userAgent ?? 'Web Browser',
          ipAddress: s.ipAddress ?? null,
          createdAt: s.createdAt.toISOString(),
          expiresAt: s.expiresAt.toISOString(),
          isCurrent: s.id === auth.sessionId
        });
      }
    }

    const legacySessions = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.customerId, auth.customerId), gt(sessions.expiresAt, now)))
      .orderBy(desc(sessions.createdAt));

    for (const s of legacySessions) {
      list.push({
        id: s.id,
        tokenPrefix: s.tokenHash.slice(0, 8),
        userAgent: s.platform === 'telegram' ? 'Telegram Mini App' : 'Web Session',
        ipAddress: null,
        createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
        isCurrent: s.id === auth.sessionId
      });
    }

    return { sessions: list };
  });

  fastify.delete<{ Params: { sessionId: string } }>(
    '/api/auth/sessions/:sessionId',
    async (request) => {
      const auth = await authenticateCustomer(request, { freshSession: true });
      const { sessionId } = request.params;

      if (auth.betterAuthUserId) {
        await db
          .delete(authSessions)
          .where(
            and(eq(authSessions.id, sessionId), eq(authSessions.userId, auth.betterAuthUserId))
          );
      }

      if (/^[0-9a-f-]{36}$/i.test(sessionId)) {
        await db
          .delete(sessions)
          .where(and(eq(sessions.id, sessionId), eq(sessions.customerId, auth.customerId)));
      }

      return { ok: true };
    }
  );

  fastify.get('/api/auth/businesses', async (request) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    const allMemberships = await listUserMerchantMemberships(db, auth.betterAuthUserId, auth.email);
    const memberships = allMemberships.filter(
      (m) => m.merchantSlug === env.ACTIVE_MERCHANT_SLUG
    );
    return { memberships, platformRole: null };
  });
}
