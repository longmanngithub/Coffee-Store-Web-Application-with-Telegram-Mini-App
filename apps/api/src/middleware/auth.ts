import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AuthMethodType, Platform, StaffRole, UserRole } from '@coffee/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDb } from '../db/client.js';
import { userMfaConfigs } from '../db/platformTenancySchema.js';
import { authIdentities, authSessions, authUsers, customers, sessions } from '../db/schema.js';
import {
  ensureCustomerForBetterAuthUser,
  loadCustomerAuthMethods,
  type BetterAuthInstance
} from '../lib/auth.js';
import { hashToken } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export interface CustomerAuthContext {
  sessionId: string;
  customerId: string;
  betterAuthUserId: string | null;
  platform: Platform;
  displayName: string;
  phone: string | null;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  role: UserRole;
  hasWebAccount: boolean;
  hasTelegramAccount: boolean;
  authMethods: AuthMethodType[];
  telegramUserId: string | null;
  telegramUsername: string | null;
  allowsWriteToPm: boolean;
}

export interface StaffAuthContext {
  sessionId: string;
  staffUserId: string;
  email: string;
  displayName: string;
  role: StaffRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    customerAuth?: CustomerAuthContext;
    staffAuth?: StaffAuthContext;
  }
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
export const TELEGRAM_WEB_SESSION_COOKIE = 'coffee_tg_web_sid';

export function assertAllowedOrigin(request: FastifyRequest, env: AppEnv): void {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return;
  }
  const originHeader = request.headers.origin;
  if (originHeader) {
    if (!env.FRONTEND_ORIGINS.includes(originHeader)) {
      throw forbidden('INVALID_ORIGIN', 'Cross-origin request rejected.');
    }
    return;
  }

  const refererHeader = request.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim().length > 0) {
    let refererOrigin: string;
    try {
      refererOrigin = new URL(refererHeader).origin;
    } catch {
      throw forbidden('INVALID_ORIGIN', 'Cross-origin request rejected.');
    }
    if (!env.FRONTEND_ORIGINS.includes(refererOrigin)) {
      throw forbidden('INVALID_ORIGIN', 'Cross-origin request rejected.');
    }
    return;
  }

  if (env.NODE_ENV === 'production') {
    throw forbidden('INVALID_ORIGIN', 'Origin header is required for browser mutations.');
  }
}

function normalizeUserRole(raw: unknown): UserRole {
  if (raw === 'admin' || raw === 'staff') {
    return raw;
  }
  return 'customer';
}

export function createAuthMiddleware(
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
) {
  async function resolveSessionCustomerContext(
    sessionRow: {
      sessionId: string;
      customerId: string | null;
      displayName: string;
      phone: string | null;
      avatarUrl?: string | null;
      betterAuthUserId: string | null;
    },
    platform: Platform
  ): Promise<CustomerAuthContext> {
    if (!sessionRow.customerId) {
      throw unauthorized('SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }

    const [[identity], [linkedUser], authMethods] = await Promise.all([
      db
        .select({
          providerUserId: authIdentities.providerUserId,
          telegramUsername: authIdentities.telegramUsername,
          allowsWriteToPm: authIdentities.allowsWriteToPm
        })
        .from(authIdentities)
        .where(
          and(
            eq(authIdentities.customerId, sessionRow.customerId),
            eq(authIdentities.provider, 'telegram')
          )
        )
        .limit(1),
      sessionRow.betterAuthUserId
        ? db
            .select({
              id: authUsers.id,
              name: authUsers.name,
              email: authUsers.email,
              emailVerified: authUsers.emailVerified,
              image: authUsers.image,
              phone: authUsers.phone,
              role: authUsers.role,
              banned: authUsers.banned
            })
            .from(authUsers)
            .where(eq(authUsers.id, sessionRow.betterAuthUserId))
            .limit(1)
        : Promise.resolve([undefined]),
      loadCustomerAuthMethods(db, sessionRow.betterAuthUserId, true)
    ]);

    if (linkedUser?.banned) {
      throw forbidden('ACCOUNT_DISABLED', 'This account has been deactivated.');
    }

    const hasTelegram = Boolean(identity);
    const resolvedMethods = hasTelegram
      ? authMethods
      : authMethods.filter((m) => m !== 'telegram');

    return {
      sessionId: sessionRow.sessionId,
      customerId: sessionRow.customerId,
      betterAuthUserId: linkedUser?.id ?? null,
      platform,
      displayName: linkedUser?.name ?? sessionRow.displayName,
      phone: sessionRow.phone ?? linkedUser?.phone ?? null,
      email: linkedUser?.email ?? null,
      emailVerified: linkedUser?.emailVerified ?? false,
      image: linkedUser?.image ?? sessionRow.avatarUrl ?? null,
      role: normalizeUserRole(linkedUser?.role),
      hasWebAccount: Boolean(linkedUser),
      hasTelegramAccount: hasTelegram,
      authMethods: resolvedMethods,
      telegramUserId: identity?.providerUserId ?? null,
      telegramUsername: identity?.telegramUsername ?? null,
      allowsWriteToPm: identity?.allowsWriteToPm ?? false
    };
  }

  async function authenticateCustomer(
    request: FastifyRequest,
    options?: { freshSession?: boolean }
  ): Promise<CustomerAuthContext> {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      const rawToken = authHeader.slice(7).trim();
      if (!rawToken) {
        throw unauthorized('UNAUTHENTICATED', 'Authentication required.');
      }

      const tokenHash = hashToken(rawToken);
      const now = new Date();

      const [sessionRow] = await db
        .select({
          sessionId: sessions.id,
          customerId: sessions.customerId,
          displayName: customers.displayName,
          phone: customers.phone,
          avatarUrl: customers.avatarUrl,
          betterAuthUserId: customers.betterAuthUserId
        })
        .from(sessions)
        .innerJoin(customers, eq(sessions.customerId, customers.id))
        .where(
          and(
            eq(sessions.tokenHash, tokenHash),
            eq(sessions.platform, 'telegram'),
            gt(sessions.expiresAt, now)
          )
        )
        .limit(1);

      if (!sessionRow || !sessionRow.customerId) {
        throw unauthorized('SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
      }

      const ctx = await resolveSessionCustomerContext(sessionRow, 'telegram');
      request.customerAuth = ctx;
      return ctx;
    }

    const disableCache =
      Boolean(options?.freshSession) ||
      (request.method !== 'GET' && request.method !== 'HEAD');
    const session = await betterAuth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      ...(disableCache ? { query: { disableCookieCache: true } } : {})
    });

    if (!session) {
      const tgWebCookie = request.cookies?.[TELEGRAM_WEB_SESSION_COOKIE]?.trim();
      if (tgWebCookie) {
        assertAllowedOrigin(request, env);
        const tokenHash = hashToken(tgWebCookie);
        const now = new Date();

        const [tgWebRow] = await db
          .select({
            sessionId: sessions.id,
            customerId: sessions.customerId,
            displayName: customers.displayName,
            phone: customers.phone,
            avatarUrl: customers.avatarUrl,
            betterAuthUserId: customers.betterAuthUserId
          })
          .from(sessions)
          .innerJoin(customers, eq(sessions.customerId, customers.id))
          .where(
            and(
              eq(sessions.tokenHash, tokenHash),
              eq(sessions.platform, 'web'),
              gt(sessions.expiresAt, now)
            )
          )
          .limit(1);

        if (tgWebRow && tgWebRow.customerId) {
          const ctx = await resolveSessionCustomerContext(tgWebRow, 'web');
          request.customerAuth = ctx;
          return ctx;
        }
      }

      throw unauthorized('UNAUTHENTICATED', 'Authentication required.');
    }

    assertAllowedOrigin(request, env);

    const userRecord = session.user as typeof session.user & {
      role?: string | null;
      banned?: boolean | null;
      phone?: string | null;
    };

    if (userRecord.banned) {
      throw forbidden('ACCOUNT_DISABLED', 'This account has been deactivated.');
    }

    const customer = await ensureCustomerForBetterAuthUser(db, {
      id: userRecord.id,
      name: userRecord.name,
      email: userRecord.email,
      phone: userRecord.phone ?? null,
      image: userRecord.image ?? null
    });

    const [[tgIdentity], authMethods] = await Promise.all([
      db
        .select({
          providerUserId: authIdentities.providerUserId,
          telegramUsername: authIdentities.telegramUsername,
          allowsWriteToPm: authIdentities.allowsWriteToPm
        })
        .from(authIdentities)
        .where(
          and(eq(authIdentities.customerId, customer.id), eq(authIdentities.provider, 'telegram'))
        )
        .limit(1),
      loadCustomerAuthMethods(db, userRecord.id, false)
    ]);

    const hasTelegram = Boolean(tgIdentity);
    const fullMethods = hasTelegram
      ? Array.from(new Set<AuthMethodType>([...authMethods, 'telegram']))
      : authMethods;

    const ctx: CustomerAuthContext = {
      sessionId: session.session.id,
      customerId: customer.id,
      betterAuthUserId: userRecord.id,
      platform: 'web',
      displayName: userRecord.name || customer.displayName,
      phone: customer.phone ?? userRecord.phone ?? null,
      email: userRecord.email,
      emailVerified: Boolean(userRecord.emailVerified),
      image: userRecord.image ?? customer.avatarUrl ?? null,
      role: normalizeUserRole(userRecord.role),
      hasWebAccount: true,
      hasTelegramAccount: hasTelegram,
      authMethods: fullMethods,
      telegramUserId: tgIdentity?.providerUserId ?? null,
      telegramUsername: tgIdentity?.telegramUsername ?? null,
      allowsWriteToPm: tgIdentity?.allowsWriteToPm ?? false
    };

    request.customerAuth = ctx;
    return ctx;
  }

  async function authenticateStaff(request: FastifyRequest): Promise<StaffAuthContext> {
    const session = await betterAuth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      query: { disableCookieCache: true }
    });

    if (!session) {
      throw unauthorized('STAFF_UNAUTHENTICATED', 'Staff authentication required.');
    }

    assertAllowedOrigin(request, env);

    const userRecord = session.user as typeof session.user & {
      role?: string | null;
      banned?: boolean | null;
    };

    if (userRecord.banned) {
      throw forbidden('STAFF_INACTIVE', 'This staff account is deactivated.');
    }

    if (userRecord.role !== 'staff' && userRecord.role !== 'admin') {
      throw forbidden('STAFF_REQUIRED', 'Barista or Administrator permissions are required.');
    }

    const [[mfaCfg], [baSession]] = await Promise.all([
      db
        .select({ enabled: userMfaConfigs.enabled })
        .from(userMfaConfigs)
        .where(eq(userMfaConfigs.authUserId, userRecord.id))
        .limit(1),
      db
        .select({ mfaVerifiedAt: authSessions.mfaVerifiedAt })
        .from(authSessions)
        .where(eq(authSessions.id, session.session.id))
        .limit(1)
    ]);

    if (mfaCfg?.enabled && !baSession?.mfaVerifiedAt) {
      throw forbidden(
        'MFA_REQUIRED',
        'Two-factor authentication verification is required for this session.'
      );
    }

    const ctx: StaffAuthContext = {
      sessionId: session.session.id,
      staffUserId: userRecord.id,
      email: userRecord.email,
      displayName: userRecord.name,
      role: userRecord.role
    };

    request.staffAuth = ctx;
    return ctx;
  }

  async function requireAdmin(request: FastifyRequest): Promise<StaffAuthContext> {
    const ctx = request.staffAuth ?? (await authenticateStaff(request));
    if (ctx.role !== 'admin') {
      throw forbidden('ADMIN_REQUIRED', 'Administrator privileges are required for this action.');
    }
    return ctx;
  }

  return {
    authenticateCustomer,
    authenticateStaff,
    requireAdmin
  };
}
