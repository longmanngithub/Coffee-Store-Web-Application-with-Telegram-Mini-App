import crypto from 'node:crypto';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  redeemLinkCodeSchema,
  telegramLoginPollSchema,
  telegramVerifySchema,
  telegramWidgetAuthSchema,
  thirdPartyProfilePictureQuerySchema,
  updateCustomerProfileSchema,
  updateStaffSelfProfileSchema,
  type AuthProvidersDto,
  type CustomerDto,
  type Domain1Permission,
  type Platform,
  type StaffRole,
  type StaffUserDto,
  type TelegramLoginPollResponseDto,
  type TelegramLoginRequestDto,
  type UserRole
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { merchantCustomers, merchantMemberships, userMfaConfigs } from '../../db/platformTenancySchema.js';
import {
  authIdentities,
  authUsers,
  customers,
  sessions,
  telegramLoginTokens
} from '../../db/schema.js';
import { loadCustomerAuthMethods, type BetterAuthInstance } from '../../lib/auth.js';
import { generateSessionToken, hashToken } from '../../lib/crypto.js';
import { badRequest, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import {
  isInlineImageProxyUrl,
  parseImageDataUrl,
  resolveAvatarImagePath,
  toCacheableImageUrl
} from '../../lib/storage.js';
import { parseBody } from '../../lib/validation.js';
import {
  assertAllowedOrigin,
  createAuthMiddleware,
  TELEGRAM_WEB_SESSION_COOKIE,
  type CustomerAuthContext
} from '../../middleware/auth.js';
import {
  listUserMerchantMemberships,
  resolveMerchantAccessForPrincipal
} from '../access/guard.js';
import {
  ensureMerchantCustomerRecord,
  getActiveDeploymentMerchantSlug,
  resolveMerchantFromRequest
} from '../tenancy/resolver.js';
import { verifyTelegramInitData, verifyTelegramWidgetAuth } from '../telegram/verifyInitData.js';
import {
  resolveRuntimeOAuthConfig,
  resolveRuntimeTelegramConfig
} from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';
import {
  generateAccountLinkCode,
  redeemAccountLinkCode,
  unlinkTelegramAccount,
  upsertTelegramCustomer
} from './linking.js';
import type { SharedRateLimitStore } from '../../lib/rateLimitStore.js';
import type { TelegramBotClient } from '../telegram/bot.js';
import {
  persistThirdPartyAvatarIfEmpty,
  queryThirdPartyProfilePicture,
  syncThirdPartyProfilePictureToAccount,
  type ThirdPartyPictureDeps
} from './profilePicture.js';
import {
  AuthRateLimitGuard,
  rateLimitedError,
  validateAndSanitizeEmailAuthBody
} from './security.js';

const TELEGRAM_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TELEGRAM_LOGIN_TOKEN_TTL_MS = 5 * 60 * 1000;
const TELEGRAM_LOGIN_NONCE_COOKIE = 'coffee_tg_login_nonce';

function setNoStoreHeaders(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  reply.header('Pragma', 'no-cache');
}

function setTelegramLoginNonceCookie(reply: FastifyReply, tokenHash: string, env: AppEnv): void {
  reply.setCookie(TELEGRAM_LOGIN_NONCE_COOKIE, tokenHash, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/auth/telegram',
    secure: env.COOKIE_SECURE,
    maxAge: Math.floor(TELEGRAM_LOGIN_TOKEN_TTL_MS / 1000)
  });
}

function clearTelegramLoginNonceCookie(reply: FastifyReply, env: AppEnv): void {
  reply.clearCookie(TELEGRAM_LOGIN_NONCE_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/auth/telegram',
    secure: env.COOKIE_SECURE
  });
}

function matchesExpectedHash(provided: string | undefined, expected: string): boolean {
  if (!provided || provided.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
}

function setTelegramWebSessionCookie(reply: FastifyReply, rawToken: string, env: AppEnv): void {
  reply.setCookie(TELEGRAM_WEB_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: env.COOKIE_SECURE,
    maxAge: Math.floor(TELEGRAM_SESSION_TTL_MS / 1000)
  });
}

function clearTelegramWebSessionCookie(reply: FastifyReply, env: AppEnv): void {
  reply.clearCookie(TELEGRAM_WEB_SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: env.COOKIE_SECURE
  });
}

function toCustomerDto(ctx: CustomerAuthContext): CustomerDto {
  return {
    id: ctx.customerId,
    displayName: ctx.displayName,
    email: ctx.email,
    emailVerified: ctx.emailVerified,
    image: ctx.betterAuthUserId
      ? toCacheableImageUrl(ctx.image, 'staff-avatar', ctx.betterAuthUserId)
      : toCacheableImageUrl(ctx.image, 'customer-avatar', ctx.customerId),
    phone: ctx.phone,
    role: ctx.role,
    platform: ctx.platform,
    hasWebAccount: ctx.hasWebAccount,
    hasTelegramAccount: ctx.hasTelegramAccount,
    authMethods: ctx.authMethods,
    telegramUsername: ctx.telegramUsername,
    allowsWriteToPm: ctx.allowsWriteToPm
  };
}

function mapStaffDto(row: typeof authUsers.$inferSelect): StaffUserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.name,
    avatarUrl: toCacheableImageUrl(row.image ?? null, 'staff-avatar', row.id, row.updatedAt),
    role: row.role as StaffRole,
    isActive: !row.banned,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

async function loadUnifiedCustomerDto(
  db: AppDb,
  customerId: string,
  platform: Platform
): Promise<CustomerDto> {
  const [customerRow] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);

  if (!customerRow) {
    throw new Error(`Customer ${customerId} not found.`);
  }

  const [[linkedUser], [tgIdentity], authMethods] = await Promise.all([
    customerRow.betterAuthUserId
      ? db
          .select()
          .from(authUsers)
          .where(eq(authUsers.id, customerRow.betterAuthUserId))
          .limit(1)
      : Promise.resolve([undefined]),
    db
      .select()
      .from(authIdentities)
      .where(and(eq(authIdentities.customerId, customerId), eq(authIdentities.provider, 'telegram')))
      .limit(1),
    loadCustomerAuthMethods(db, customerRow.betterAuthUserId, false)
  ]);

  const [[mfaRow], rawMemberships] = await Promise.all([
    customerRow.betterAuthUserId
      ? db
          .select({ enabled: userMfaConfigs.enabled })
          .from(userMfaConfigs)
          .where(eq(userMfaConfigs.authUserId, customerRow.betterAuthUserId))
          .limit(1)
      : Promise.resolve([undefined]),
    listUserMerchantMemberships(db, customerRow.betterAuthUserId, linkedUser?.email ?? null)
  ]);

  const activeSlug = getActiveDeploymentMerchantSlug();
  const memberships = rawMemberships.filter((m) => m.merchantSlug === activeSlug);
  const hasTelegram = Boolean(tgIdentity);
  const fullMethods = hasTelegram
    ? Array.from(new Set([...authMethods, 'telegram' as const]))
    : authMethods;

  const role: UserRole =
    linkedUser?.role === 'admin' || linkedUser?.role === 'staff' ? linkedUser.role : 'customer';

  return {
    id: customerRow.id,
    displayName: linkedUser?.name || customerRow.displayName,
    email: linkedUser?.email ?? null,
    emailVerified: Boolean(linkedUser?.emailVerified),
    image: linkedUser?.image
      ? toCacheableImageUrl(linkedUser.image, 'staff-avatar', linkedUser.id, linkedUser.updatedAt)
      : toCacheableImageUrl(customerRow.avatarUrl ?? null, 'customer-avatar', customerRow.id, customerRow.updatedAt),
    phone: customerRow.phone ?? linkedUser?.phone ?? null,
    role,
    platform,
    hasWebAccount: Boolean(linkedUser),
    hasTelegramAccount: hasTelegram,
    authMethods: fullMethods,
    telegramUsername: tgIdentity?.telegramUsername ?? null,
    allowsWriteToPm: tgIdentity?.allowsWriteToPm ?? false,
    isGuest: customerRow.isGuest,
    preferredLocale: customerRow.preferredLocale === 'kh' ? 'kh' : 'en',
    mfaEnabled: Boolean(mfaRow?.enabled),
    merchantMemberships: memberships,
    platformRole: null
  };
}

export function registerAuthRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  options: {
    enableRateLimit?: boolean;
    rateLimitStore?: SharedRateLimitStore;
    telegramBotClient?: TelegramBotClient;
    hasCustomTelegramBotClient?: boolean;
    thirdPartyPictureDeps?: ThirdPartyPictureDeps;
    integrationResolver?: IntegrationRuntimeResolver;
  } = {}
): void {
  const { authenticateCustomer, authenticateStaff } = createAuthMiddleware(db, env, betterAuth);
  const pictureDeps: ThirdPartyPictureDeps = {
    ...(options.thirdPartyPictureDeps ?? {}),
    ...(!options.thirdPartyPictureDeps?.getTelegramPhotoDataUrl &&
    options.telegramBotClient?.getUserProfilePhotoDataUrl &&
    (env.NODE_ENV !== 'test' || options.hasCustomTelegramBotClient)
      ? {
          getTelegramPhotoDataUrl: (telegramUserId: string) =>
            options.telegramBotClient!.getUserProfilePhotoDataUrl!(telegramUserId)
        }
      : {})
  };
  const authGuard = new AuthRateLimitGuard({
    store: options.rateLimitStore,
    failClosedOnStoreError:
      env.NODE_ENV === 'production' || options.rateLimitStore?.backend === 'redis'
  });
  const authRateLimitEnabled = options.enableRateLimit !== false;

  fastify.get('/api/auth/providers', async (): Promise<AuthProvidersDto> => {
    const [oauthCfg, tgCfg] = await Promise.all([
      resolveRuntimeOAuthConfig(options.integrationResolver, env),
      resolveRuntimeTelegramConfig(options.integrationResolver, env)
    ]);
    return {
      emailPassword: true,
      google: oauthCfg.google,
      facebook: oauthCfg.facebook,
      telegramBotUsername: tgCfg.botUsername ?? null,
      emailOtp: true,
      apple: false
    };
  });

  fastify.get('/api/auth/me', async (request, reply) => {
    setNoStoreHeaders(reply);
    const auth = await authenticateCustomer(request, { freshSession: true });
    const merchant = await resolveMerchantFromRequest(db, request, {
      allowInactiveForStaffOrPlatform: true
    });
    const baseDto = toCustomerDto(auth);

    const [[custRow], [baUserRow], [mfaRow], [mcRow], rawMemberships] = await Promise.all([
      db
        .select({
          isGuest: customers.isGuest,
          preferredLocale: customers.preferredLocale,
          avatarUrl: customers.avatarUrl,
          updatedAt: customers.updatedAt
        })
        .from(customers)
        .where(eq(customers.id, auth.customerId))
        .limit(1),
      auth.betterAuthUserId
        ? db
            .select({
              image: authUsers.image,
              updatedAt: authUsers.updatedAt
            })
            .from(authUsers)
            .where(eq(authUsers.id, auth.betterAuthUserId))
            .limit(1)
        : Promise.resolve([undefined]),
      auth.betterAuthUserId
        ? db
            .select({ enabled: userMfaConfigs.enabled })
            .from(userMfaConfigs)
            .where(eq(userMfaConfigs.authUserId, auth.betterAuthUserId))
            .limit(1)
        : Promise.resolve([undefined]),
      merchant
        ? db
            .select({ marketingConsentStatus: merchantCustomers.marketingConsentStatus })
            .from(merchantCustomers)
            .where(
              and(
                eq(merchantCustomers.merchantId, merchant.merchantId),
                eq(merchantCustomers.customerId, auth.customerId)
              )
            )
            .limit(1)
        : Promise.resolve([undefined]),
      listUserMerchantMemberships(db, auth.betterAuthUserId, auth.email)
    ]);

    const memberships = rawMemberships.filter((m) => m.merchantSlug === env.ACTIVE_MERCHANT_SLUG);
    const resolvedMeImage = baUserRow?.image
      ? toCacheableImageUrl(baUserRow.image, 'staff-avatar', auth.betterAuthUserId!, baUserRow.updatedAt)
      : toCacheableImageUrl(
          custRow?.avatarUrl ?? null,
          'customer-avatar',
          auth.customerId,
          custRow?.updatedAt
        );

    return {
      customer: {
        ...baseDto,
        image: resolvedMeImage ?? baseDto.image,
        isGuest: Boolean(custRow?.isGuest),
        preferredLocale: custRow?.preferredLocale === 'kh' ? 'kh' : 'en',
        mfaEnabled: Boolean(mfaRow?.enabled),
        marketingConsentStatus:
          (mcRow?.marketingConsentStatus as CustomerDto['marketingConsentStatus']) ?? 'not_asked',
        merchantMemberships: memberships,
        platformRole: null
      }
    };
  });

  fastify.get('/api/auth/staff/me', async (request, reply) => {
    setNoStoreHeaders(reply);
    const staffAuth = await authenticateStaff(request);
    const [row] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.id, staffAuth.staffUserId))
      .limit(1);

    if (!row) {
      throw new Error('Authenticated staff user missing from auth_users.');
    }

    const merchant = await resolveMerchantFromRequest(db, request, {
      allowInactiveForStaffOrPlatform: true
    });
    if (!merchant) {
      return reply.code(404).send({
        error: {
          code: 'MERCHANT_NOT_FOUND_OR_INACTIVE',
          message: 'Storefront merchant not found or currently inactive.'
        }
      });
    }

    const access = await resolveMerchantAccessForPrincipal(db, {
      merchantId: merchant.merchantId,
      authUserId: row.id,
      staffUserId: null,
      email: row.email
    });

    const baseStaff = mapStaffDto(row);
    return {
      staff: {
        ...baseStaff,
        ...(access
          ? {
              merchantId: access.merchantId,
              roleKey: access.roleKey,
              roleName: access.roleName,
              branchScopeMode: access.branchScopeMode,
              branchIds: access.allowedBranchIds,
              permissions: Array.from(access.permissions) as Domain1Permission[]
            }
          : {}),
        platformRole: null
      }
    };
  });

  fastify.patch('/api/auth/staff/me', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    setNoStoreHeaders(reply);
    const staffAuth = await authenticateStaff(request);
    const body = parseBody(updateStaffSelfProfileSchema, request.body);
    const now = new Date();

    const resolvedAvatarUrl =
      body.avatarUrl !== undefined && !isInlineImageProxyUrl(body.avatarUrl)
        ? await resolveAvatarImagePath(env, {
            userId: staffAuth.staffUserId,
            avatarUrl: body.avatarUrl,
            skipUpload: env.NODE_ENV === 'test'
          })
        : undefined;

    await db.transaction(async (tx) => {
      await tx
        .update(authUsers)
        .set({
          ...(body.displayName !== undefined ? { name: body.displayName } : {}),
          ...(resolvedAvatarUrl !== undefined ? { image: resolvedAvatarUrl } : {}),
          updatedAt: now
        })
        .where(eq(authUsers.id, staffAuth.staffUserId));

      if (body.displayName !== undefined) {
        await tx
          .update(merchantMemberships)
          .set({ displayName: body.displayName, updatedAt: now })
          .where(eq(merchantMemberships.authUserId, staffAuth.staffUserId));
      }
    });

    const [row] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.id, staffAuth.staffUserId))
      .limit(1);

    if (!row) {
      throw new Error('Authenticated staff user missing from auth_users.');
    }

    const merchant = await resolveMerchantFromRequest(db, request, {
      allowInactiveForStaffOrPlatform: true
    });
    const access = merchant
      ? await resolveMerchantAccessForPrincipal(db, {
          merchantId: merchant.merchantId,
          authUserId: row.id,
          staffUserId: null,
          email: row.email
        })
      : null;

    return {
      staff: {
        ...mapStaffDto(row),
        ...(access
          ? {
              merchantId: access.merchantId,
              roleKey: access.roleKey,
              roleName: access.roleName,
              branchScopeMode: access.branchScopeMode,
              branchIds: access.allowedBranchIds,
              permissions: Array.from(access.permissions) as Domain1Permission[]
            }
          : {}),
        platformRole: null
      }
    };
  });

  fastify.post('/api/auth/telegram/verify', async (request, reply) => {
    setNoStoreHeaders(reply);
    if (authRateLimitEnabled) {
      const rateCheck = await authGuard.checkEndpointRateLimit('telegram-auth', request.ip || 'unknown');
      if (!rateCheck.allowed) {
        reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
        throw rateLimitedError(
          rateCheck.retryAfterSeconds,
          'Too many Telegram verification attempts. Please wait and try again.'
        );
      }
    }
    const body = parseBody(telegramVerifySchema, request.body);
    const tgCfg = await resolveRuntimeTelegramConfig(options.integrationResolver, env);
    if (!tgCfg.botToken) {
      throw badRequest(
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram Bot token is not configured on this server.'
      );
    }
    const verified = verifyTelegramInitData(
      body.initData,
      tgCfg.botToken,
      tgCfg.initDataMaxAgeSeconds
    );

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + TELEGRAM_SESSION_TTL_MS);

    const customerId = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          identityId: authIdentities.id,
          customerId: customers.id,
          avatarUrl: customers.avatarUrl,
          betterAuthUserId: customers.betterAuthUserId
        })
        .from(authIdentities)
        .innerJoin(customers, eq(authIdentities.customerId, customers.id))
        .where(
          and(
            eq(authIdentities.provider, 'telegram'),
            eq(authIdentities.providerUserId, verified.telegramUserId)
          )
        )
        .limit(1);

      let resolvedCustomerId: string;

      if (existing) {
        resolvedCustomerId = existing.customerId;
        await tx
          .update(authIdentities)
          .set({
            telegramUsername: verified.username ?? null,
            allowsWriteToPm: verified.allowsWriteToPm,
            updatedAt: new Date()
          })
          .where(eq(authIdentities.id, existing.identityId));

        if (!existing.avatarUrl && verified.photoUrl) {
          await tx
            .update(customers)
            .set({ avatarUrl: verified.photoUrl, updatedAt: new Date() })
            .where(eq(customers.id, existing.customerId));
        }
      } else {
        const [created] = await tx
          .insert(customers)
          .values({
            displayName: verified.displayName,
            ...(verified.photoUrl ? { avatarUrl: verified.photoUrl } : {})
          })
          .returning({ id: customers.id });

        if (!created) {
          throw new Error('Failed to create Telegram customer.');
        }

        resolvedCustomerId = created.id;

        await tx.insert(authIdentities).values({
          customerId: resolvedCustomerId,
          provider: 'telegram',
          providerUserId: verified.telegramUserId,
          telegramUsername: verified.username ?? null,
          allowsWriteToPm: verified.allowsWriteToPm
        });
      }

      await tx.insert(sessions).values({
        tokenHash: hashToken(rawToken),
        customerId: resolvedCustomerId,
        platform: 'telegram',
        expiresAt
      });

      return resolvedCustomerId;
    });

    if (verified.photoUrl) {
      await persistThirdPartyAvatarIfEmpty(db, {
        customerId,
        avatarUrl: verified.photoUrl
      });
    } else if (pictureDeps.getTelegramPhotoDataUrl) {
      const botPhoto = await pictureDeps
        .getTelegramPhotoDataUrl(verified.telegramUserId)
        .catch(() => null);
      if (botPhoto) {
        await persistThirdPartyAvatarIfEmpty(db, {
          customerId,
          avatarUrl: botPhoto
        });
      }
    }

    const merchant = await resolveMerchantFromRequest(db, request, {
      allowInactiveForStaffOrPlatform: true
    });
    if (merchant) {
      await ensureMerchantCustomerRecord(db, {
        merchantId: merchant.merchantId,
        customerId
      });
    }

    const customer = await loadUnifiedCustomerDto(db, customerId, 'telegram');
    return {
      sessionToken: rawToken,
      customer
    };
  });

  fastify.post('/api/auth/telegram/write-access', async (request) => {
    const auth = await authenticateCustomer(request);
    if (auth.platform !== 'telegram') {
      throw badRequest('TELEGRAM_REQUIRED', 'Write access is only available in Telegram Mini App.');
    }

    await db
      .update(authIdentities)
      .set({ allowsWriteToPm: true, updatedAt: new Date() })
      .where(
        and(
          eq(authIdentities.customerId, auth.customerId),
          eq(authIdentities.provider, 'telegram')
        )
      );

    return { allowsWriteToPm: true };
  });

  fastify.post('/api/auth/telegram/login-request', async (request, reply): Promise<TelegramLoginRequestDto> => {
    assertAllowedOrigin(request, env);
    setNoStoreHeaders(reply);
    if (authRateLimitEnabled) {
      const rateCheck = await authGuard.checkEndpointRateLimit('telegram-auth', request.ip || 'unknown');
      if (!rateCheck.allowed) {
        reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
        throw rateLimitedError(
          rateCheck.retryAfterSeconds,
          'Too many Telegram login requests. Please wait a few minutes and try again.'
        );
      }
    }
    const tgCfg = await resolveRuntimeTelegramConfig(options.integrationResolver, env);
    const botUsername = tgCfg.botUsername?.replace(/^@/, '').trim();
    if (!botUsername) {
      throw badRequest(
        'TELEGRAM_BOT_USERNAME_MISSING',
        'Telegram Bot login is not configured on this server.'
      );
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TELEGRAM_LOGIN_TOKEN_TTL_MS);

    await db.insert(telegramLoginTokens).values({
      tokenHash,
      expiresAt
    });

    setTelegramLoginNonceCookie(reply, tokenHash, env);

    return {
      loginToken: rawToken,
      deepLinkUrl: `https://t.me/${botUsername}?start=login_${rawToken}`,
      botUsername,
      expiresAt: expiresAt.toISOString()
    };
  });

  fastify.post('/api/auth/telegram/login-poll', async (request, reply): Promise<TelegramLoginPollResponseDto> => {
    assertAllowedOrigin(request, env);
    setNoStoreHeaders(reply);
    if (authRateLimitEnabled) {
      const rateCheck = await authGuard.checkEndpointRateLimit('telegram-poll', request.ip || 'unknown');
      if (!rateCheck.allowed) {
        reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
        throw rateLimitedError(
          rateCheck.retryAfterSeconds,
          'Too many Telegram login poll attempts. Please wait a moment.'
        );
      }
    }
    const body = parseBody(telegramLoginPollSchema, request.body);
    const tokenHash = hashToken(body.loginToken);

    const nonceCookie = request.cookies?.[TELEGRAM_LOGIN_NONCE_COOKIE]?.trim();
    if (!matchesExpectedHash(nonceCookie, tokenHash)) {
      throw forbidden(
        'LOGIN_BROWSER_MISMATCH',
        'Telegram sign-in must be completed in the same browser that started it.'
      );
    }

    const now = new Date();

    const [tokenRow] = await db
      .select()
      .from(telegramLoginTokens)
      .where(eq(telegramLoginTokens.tokenHash, tokenHash))
      .limit(1);

    if (!tokenRow || tokenRow.consumedAt !== null || tokenRow.expiresAt <= now) {
      clearTelegramLoginNonceCookie(reply, env);
      throw badRequest(
        'INVALID_OR_EXPIRED_LOGIN_TOKEN',
        'Telegram sign-in request has expired. Please start again.'
      );
    }

    if (!tokenRow.approvedAt || !tokenRow.customerId) {
      return { status: 'pending' };
    }

    const rawSessionToken = generateSessionToken();
    const sessionExpiresAt = new Date(Date.now() + TELEGRAM_SESSION_TTL_MS);

    const customerId = await db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(telegramLoginTokens)
        .set({ consumedAt: now })
        .where(
          and(
            eq(telegramLoginTokens.id, tokenRow.id),
            isNull(telegramLoginTokens.consumedAt),
            gt(telegramLoginTokens.expiresAt, now)
          )
        )
        .returning({ customerId: telegramLoginTokens.customerId });

      if (!consumed || !consumed.customerId) {
        throw badRequest(
          'INVALID_OR_EXPIRED_LOGIN_TOKEN',
          'Telegram sign-in request was already used or expired.'
        );
      }

      await tx.insert(sessions).values({
        tokenHash: hashToken(rawSessionToken),
        customerId: consumed.customerId,
        platform: 'web',
        expiresAt: sessionExpiresAt
      });

      return consumed.customerId;
    });

    clearTelegramLoginNonceCookie(reply, env);
    setTelegramWebSessionCookie(reply, rawSessionToken, env);
    const customer = await loadUnifiedCustomerDto(db, customerId, 'web');

    return {
      status: 'authenticated',
      customer
    };
  });

  fastify.post('/api/auth/telegram/widget', async (request, reply) => {
    assertAllowedOrigin(request, env);
    setNoStoreHeaders(reply);
    if (authRateLimitEnabled) {
      const rateCheck = await authGuard.checkEndpointRateLimit('telegram-auth', request.ip || 'unknown');
      if (!rateCheck.allowed) {
        reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
        throw rateLimitedError(
          rateCheck.retryAfterSeconds,
          'Too many Telegram login attempts. Please wait and try again.'
        );
      }
    }
    const body = parseBody(telegramWidgetAuthSchema, request.body);
    const tgCfg = await resolveRuntimeTelegramConfig(options.integrationResolver, env);
    if (!tgCfg.botToken) {
      throw badRequest(
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram Bot token is not configured on this server.'
      );
    }
    const verified = verifyTelegramWidgetAuth(
      body,
      tgCfg.botToken,
      tgCfg.initDataMaxAgeSeconds
    );

    if (!(await authGuard.consumeOneTimeHash(body.hash, tgCfg.initDataMaxAgeSeconds))) {
      throw unauthorized(
        'REPLAYED_TELEGRAM_AUTH',
        'This Telegram sign-in payload has already been used. Please sign in again.'
      );
    }

    const { customerId } = await upsertTelegramCustomer(db, {
      telegramUserId: verified.telegramUserId,
      displayName: verified.displayName,
      username: verified.username,
      photoUrl: verified.photoUrl,
      allowsWriteToPm: true
    });

    if (!verified.photoUrl && pictureDeps.getTelegramPhotoDataUrl) {
      const botPhoto = await pictureDeps
        .getTelegramPhotoDataUrl(verified.telegramUserId)
        .catch(() => null);
      if (botPhoto) {
        await persistThirdPartyAvatarIfEmpty(db, {
          customerId,
          avatarUrl: botPhoto
        });
      }
    }

    const rawSessionToken = generateSessionToken();
    const sessionExpiresAt = new Date(Date.now() + TELEGRAM_SESSION_TTL_MS);

    await db.insert(sessions).values({
      tokenHash: hashToken(rawSessionToken),
      customerId,
      platform: 'web',
      expiresAt: sessionExpiresAt
    });

    setTelegramWebSessionCookie(reply, rawSessionToken, env);
    const customer = await loadUnifiedCustomerDto(db, customerId, 'web');

    return { customer };
  });

  fastify.post('/api/auth/telegram/logout', async (request, reply) => {
    assertAllowedOrigin(request, env);
    setNoStoreHeaders(reply);
    const rawCookie = request.cookies?.[TELEGRAM_WEB_SESSION_COOKIE]?.trim();
    if (rawCookie) {
      await db
        .delete(sessions)
        .where(and(eq(sessions.tokenHash, hashToken(rawCookie)), eq(sessions.platform, 'web')));
    }
    clearTelegramWebSessionCookie(reply, env);
    clearTelegramLoginNonceCookie(reply, env);
    return { ok: true };
  });

  fastify.patch('/api/auth/profile', { bodyLimit: 4 * 1024 * 1024 }, async (request) => {
    const auth = await authenticateCustomer(request);
    const body = parseBody(updateCustomerProfileSchema, request.body);
    const now = new Date();

    const resolvedAvatarUrl =
      body.image !== undefined && !isInlineImageProxyUrl(body.image)
        ? await resolveAvatarImagePath(env, {
            userId: auth.customerId,
            avatarUrl: body.image,
            skipUpload: env.NODE_ENV === 'test'
          })
        : undefined;

    const customerPatch: Partial<typeof customers.$inferInsert> = {
      updatedAt: now
    };
    if (body.displayName !== undefined) {
      customerPatch.displayName = body.displayName;
    }
    if (body.phone !== undefined) {
      customerPatch.phone = body.phone;
    }
    if (body.preferredLocale !== undefined) {
      customerPatch.preferredLocale = body.preferredLocale;
    }
    if (resolvedAvatarUrl !== undefined) {
      customerPatch.avatarUrl = resolvedAvatarUrl;
    }

    const merchant = await resolveMerchantFromRequest(db, request, {
      allowInactiveForStaffOrPlatform: true
    });

    await db.transaction(async (tx) => {
      await tx.update(customers).set(customerPatch).where(eq(customers.id, auth.customerId));

      if (body.preferredLocale !== undefined && merchant) {
        await tx
          .update(merchantCustomers)
          .set({ preferredLocale: body.preferredLocale, updatedAt: now })
          .where(
            and(
              eq(merchantCustomers.merchantId, merchant.merchantId),
              eq(merchantCustomers.customerId, auth.customerId)
            )
          );
      }

      if (auth.betterAuthUserId) {
        const userPatch: Partial<typeof authUsers.$inferInsert> = {
          updatedAt: now
        };
        if (body.displayName !== undefined) {
          userPatch.name = body.displayName;
        }
        if (body.phone !== undefined) {
          userPatch.phone = body.phone;
        }
        if (resolvedAvatarUrl !== undefined) {
          userPatch.image = resolvedAvatarUrl;
        }
        await tx
          .update(authUsers)
          .set(userPatch)
          .where(eq(authUsers.id, auth.betterAuthUserId));
      }
    });

    const customer = await loadUnifiedCustomerDto(db, auth.customerId, auth.platform);
    return { customer };
  });

  fastify.get<{ Querystring: { provider?: string } }>(
    '/api/auth/profile/third-party-picture',
    async (request, reply) => {
      setNoStoreHeaders(reply);
      const auth = await authenticateCustomer(request);
      const query = parseBody(thirdPartyProfilePictureQuerySchema, request.query ?? {});
      const result = await queryThirdPartyProfilePicture(
        db,
        env,
        {
          customerId: auth.customerId,
          betterAuthUserId: auth.betterAuthUserId,
          provider: query.provider
        },
        pictureDeps
      );
      return result;
    }
  );

  fastify.post('/api/auth/profile/third-party-picture', async (request, reply) => {
    setNoStoreHeaders(reply);
    const auth = await authenticateCustomer(request);
    const body = parseBody(thirdPartyProfilePictureQuerySchema, request.body ?? {});
    const result = await syncThirdPartyProfilePictureToAccount(
      db,
      env,
      {
        customerId: auth.customerId,
        betterAuthUserId: auth.betterAuthUserId,
        provider: body.provider
      },
      pictureDeps
    );
    const customer = await loadUnifiedCustomerDto(db, auth.customerId, auth.platform);
    return {
      provider: result.provider,
      imageUrl: result.imageUrl,
      customer
    };
  });

  fastify.get('/api/auth/profile/avatar', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const [[custRow], [baUserRow]] = await Promise.all([
      db
        .select({ avatarUrl: customers.avatarUrl })
        .from(customers)
        .where(eq(customers.id, auth.customerId))
        .limit(1),
      auth.betterAuthUserId
        ? db
            .select({ image: authUsers.image })
            .from(authUsers)
            .where(eq(authUsers.id, auth.betterAuthUserId))
            .limit(1)
        : Promise.resolve([undefined])
    ]);

    const rawUrl = baUserRow?.image ?? custRow?.avatarUrl ?? null;
    if (!rawUrl) {
      throw notFound('AVATAR_NOT_FOUND', 'No profile picture found for this account.');
    }

    if (rawUrl.startsWith('data:image/')) {
      const parsed = parseImageDataUrl(rawUrl);
      if (!parsed) {
        throw notFound('AVATAR_NOT_FOUND', 'Profile picture payload is invalid.');
      }
      reply.header('Content-Type', parsed.mimeType);
      reply.header('Cache-Control', 'private, max-age=300');
      reply.header('Cross-Origin-Resource-Policy', 'same-site');
      return reply.send(parsed.buffer);
    }

    if (!rawUrl.startsWith('https://')) {
      throw notFound('AVATAR_NOT_FOUND', 'Profile picture URL is not externally fetchable.');
    }

    const fetchFn = pictureDeps.fetchImpl ?? fetch;
    const upstream = await fetchFn(rawUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(5000)
    }).catch(() => null);

    if (!upstream || !upstream.ok) {
      throw notFound('AVATAR_UNAVAILABLE', 'Unable to fetch third-party profile picture.');
    }

    const contentType = upstream.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!contentType.startsWith('image/')) {
      throw notFound('AVATAR_INVALID', 'Third-party avatar response is not an image.');
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
      throw notFound('AVATAR_UNAVAILABLE', 'Third-party profile picture size is invalid.');
    }

    reply.header('Content-Type', contentType);
    reply.header('Cache-Control', 'private, max-age=300');
    reply.header('Cross-Origin-Resource-Policy', 'same-site');
    return reply.send(buf);
  });

  fastify.post('/api/auth/link/code', async (request, reply) => {
    setNoStoreHeaders(reply);
    const auth = await authenticateCustomer(request);
    const tgCfg = await resolveRuntimeTelegramConfig(options.integrationResolver, env);
    return generateAccountLinkCode(db, {
      customerId: auth.customerId,
      platform: auth.platform,
      botUsername: tgCfg.botUsername
    });
  });

  fastify.post('/api/auth/link/redeem', async (request, reply) => {
    setNoStoreHeaders(reply);
    const auth = await authenticateCustomer(request);
    if (authRateLimitEnabled) {
      const ipCheck = await authGuard.checkEndpointRateLimit('link-redeem', request.ip || 'unknown');
      if (!ipCheck.allowed) {
        reply.header('Retry-After', String(ipCheck.retryAfterSeconds));
        throw rateLimitedError(
          ipCheck.retryAfterSeconds,
          'Too many account link attempts. Please wait and try again.'
        );
      }
      const userCheck = await authGuard.checkEndpointRateLimit('link-redeem', `user:${auth.customerId}`);
      if (!userCheck.allowed) {
        reply.header('Retry-After', String(userCheck.retryAfterSeconds));
        throw rateLimitedError(
          userCheck.retryAfterSeconds,
          'Too many account link attempts. Please wait and try again.'
        );
      }
    }
    const body = parseBody(redeemLinkCodeSchema, request.body);

    const result = await redeemAccountLinkCode(db, {
      rawCode: body.code,
      redeemerCustomerId: auth.customerId,
      redeemerPlatform: auth.platform
    });

    const customer = await loadUnifiedCustomerDto(db, result.targetCustomerId, auth.platform);
    return {
      customer,
      merged: result.merged
    };
  });

  fastify.post('/api/auth/unlink/telegram', async (request, reply) => {
    setNoStoreHeaders(reply);
    const auth = await authenticateCustomer(request);
    if (auth.platform !== 'web') {
      throw badRequest('WEB_SESSION_REQUIRED', 'Unlink your Telegram account from the Web store.');
    }

    const result = await unlinkTelegramAccount(db, {
      customerId: auth.customerId
    });

    const customer = await loadUnifiedCustomerDto(db, result.customerId, 'web');
    return { customer };
  });

  // Encapsulate Better Auth catch-all handler so raw string content-type parsing
  // (required for form-encoded OAuth callbacks and empty-body POSTs like /sign-out)
  // never affects non-auth Fastify routes.
  fastify.register(async (baScope) => {
    baScope.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_req, body, done) => {
        done(null, body);
      }
    );
    baScope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        done(null, body);
      }
    );

    baScope.route({
      method: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      url: '/api/auth/*',
      async handler(request, reply) {
        const rawProto = request.headers['x-forwarded-proto'];
        const proto =
          (Array.isArray(rawProto) ? rawProto[0] : rawProto)?.split(',')[0]?.trim() ||
          (env.COOKIE_SECURE ? 'https' : 'http');
        const host = request.headers.host || 'localhost:5173';
        const url = new URL(request.url, `${proto}://${host}`);
        const headers = fromNodeHeaders(request.headers);

        const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
        let rawBody =
          hasBody && typeof request.body === 'string' && request.body.length > 0
            ? request.body
            : undefined;

        const isEmailSignIn =
          request.method === 'POST' && url.pathname === '/api/auth/sign-in/email';
        const isEmailSignUp =
          request.method === 'POST' && url.pathname === '/api/auth/sign-up/email';
        const isResetRequest =
          request.method === 'POST' && url.pathname === '/api/auth/request-password-reset';
        const isResetConfirm =
          request.method === 'POST' && url.pathname === '/api/auth/reset-password';

        let normalizedEmail: string | null = null;
        if (isEmailSignIn || isEmailSignUp || isResetRequest || isResetConfirm) {
          const clientIp = request.ip || 'unknown';
          if (authRateLimitEnabled) {
            const bucket = isEmailSignIn
              ? 'sign-in'
              : isEmailSignUp
                ? 'sign-up'
                : isResetRequest
                  ? 'reset-request'
                  : 'reset-confirm';
            const rateCheck = await authGuard.checkEndpointRateLimit(bucket, clientIp);
            if (!rateCheck.allowed) {
              reply.header('Retry-After', String(rateCheck.retryAfterSeconds));
              throw rateLimitedError(
                rateCheck.retryAfterSeconds,
                'Too many authentication attempts. Please wait a few minutes and try again.'
              );
            }
          }

          const validated = validateAndSanitizeEmailAuthBody(url.pathname, rawBody);
          rawBody = validated.sanitizedBody;
          normalizedEmail = validated.normalizedEmail;

          if (authRateLimitEnabled && isEmailSignIn && normalizedEmail) {
            const lockout = await authGuard.checkLoginLockout(normalizedEmail, clientIp);
            if (lockout.locked) {
              reply.header('Retry-After', String(lockout.retryAfterSeconds));
              throw rateLimitedError(
                lockout.retryAfterSeconds,
                'Account temporarily locked due to repeated failed sign-in attempts. Please wait or reset your password.'
              );
            }
          }
        }

        const req = new Request(url.toString(), {
          method: request.method,
          headers,
          ...(rawBody !== undefined ? { body: rawBody } : {})
        });

        const response = await betterAuth.handler(req);

        if ((isEmailSignUp || isEmailSignIn) && response.status >= 200 && response.status < 300 && normalizedEmail) {
          const merchant = await resolveMerchantFromRequest(db, request, {
            allowInactiveForStaffOrPlatform: true
          });
          if (merchant) {
            const [cust] = await db
              .select({ id: customers.id })
              .from(authUsers)
              .innerJoin(customers, eq(customers.betterAuthUserId, authUsers.id))
              .where(eq(authUsers.email, normalizedEmail))
              .limit(1);
            if (cust) {
              await ensureMerchantCustomerRecord(db, {
                merchantId: merchant.merchantId,
                customerId: cust.id
              });
            }
          }
        }

        if (authRateLimitEnabled && isEmailSignIn && normalizedEmail) {
          const clientIp = request.ip || 'unknown';
          if (response.status >= 200 && response.status < 300) {
            await authGuard.clearLoginFailures(normalizedEmail, clientIp);
          } else if (response.status === 401 || response.status === 403) {
            await authGuard.recordLoginFailure(normalizedEmail, clientIp);
          }
        }

        reply.status(response.status);
        reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
        reply.header('Pragma', 'no-cache');

        const setCookies =
          typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : [];
        if (setCookies.length > 0) {
          reply.header('set-cookie', setCookies);
        }

        response.headers.forEach((value, key) => {
          if (key.toLowerCase() === 'set-cookie') return;
          reply.header(key, value);
        });

        const payload = response.body ? await response.text() : undefined;
        return reply.send(payload);
      }
    });
  });
}
