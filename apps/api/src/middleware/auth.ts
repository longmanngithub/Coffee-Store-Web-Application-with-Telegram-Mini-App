import { and, eq, gt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Platform, StaffRole } from '@coffee/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDb } from '../db/client.js';
import { authIdentities, customers, sessions, staffUsers } from '../db/schema.js';
import { hashToken } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export const CUSTOMER_COOKIE_NAME = 'coffee_sid';
export const STAFF_COOKIE_NAME = 'coffee_staff_sid';
export const CUSTOMER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const STAFF_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface CustomerAuthContext {
  sessionId: string;
  customerId: string;
  platform: Platform;
  displayName: string;
  phone: string | null;
  email: string | null;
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

export function assertAllowedOrigin(request: FastifyRequest, env: AppEnv): void {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
    return;
  }
  const originHeader = request.headers.origin;
  if (!originHeader) {
    return;
  }
  if (!env.FRONTEND_ORIGINS.includes(originHeader)) {
    throw forbidden('INVALID_ORIGIN', 'Cross-origin request rejected.');
  }
}

export function createAuthMiddleware(db: AppDb, env: AppEnv) {
  async function authenticateCustomer(request: FastifyRequest): Promise<CustomerAuthContext> {
    const authHeader = request.headers.authorization;
    let rawToken: string | undefined;
    let usedCookie = false;

    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else if (request.cookies[CUSTOMER_COOKIE_NAME]) {
      rawToken = request.cookies[CUSTOMER_COOKIE_NAME];
      usedCookie = true;
    }

    if (!rawToken) {
      throw unauthorized('UNAUTHENTICATED', 'Authentication required.');
    }

    if (usedCookie) {
      assertAllowedOrigin(request, env);
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const [sessionRow] = await db
      .select({
        sessionId: sessions.id,
        customerId: sessions.customerId,
        platform: sessions.platform,
        displayName: customers.displayName,
        phone: customers.phone
      })
      .from(sessions)
      .innerJoin(customers, eq(sessions.customerId, customers.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    if (!sessionRow || !sessionRow.customerId) {
      throw unauthorized('SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }

    const provider = sessionRow.platform === 'telegram' ? 'telegram' : 'email_password';
    const [identity] = await db
      .select({
        providerUserId: authIdentities.providerUserId,
        telegramUsername: authIdentities.telegramUsername,
        allowsWriteToPm: authIdentities.allowsWriteToPm
      })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.customerId, sessionRow.customerId),
          eq(authIdentities.provider, provider)
        )
      )
      .limit(1);

    const ctx: CustomerAuthContext = {
      sessionId: sessionRow.sessionId,
      customerId: sessionRow.customerId,
      platform: sessionRow.platform === 'telegram' ? 'telegram' : 'web',
      displayName: sessionRow.displayName,
      phone: sessionRow.phone,
      email: provider === 'email_password' ? (identity?.providerUserId ?? null) : null,
      telegramUserId: provider === 'telegram' ? (identity?.providerUserId ?? null) : null,
      telegramUsername: identity?.telegramUsername ?? null,
      allowsWriteToPm: identity?.allowsWriteToPm ?? false
    };

    request.customerAuth = ctx;
    return ctx;
  }

  async function authenticateStaff(request: FastifyRequest): Promise<StaffAuthContext> {
    const rawToken = request.cookies[STAFF_COOKIE_NAME];
    if (!rawToken) {
      throw unauthorized('STAFF_UNAUTHENTICATED', 'Staff authentication required.');
    }

    assertAllowedOrigin(request, env);

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const [row] = await db
      .select({
        sessionId: sessions.id,
        staffUserId: staffUsers.id,
        email: staffUsers.email,
        displayName: staffUsers.displayName,
        role: staffUsers.role,
        isActive: staffUsers.isActive
      })
      .from(sessions)
      .innerJoin(staffUsers, eq(sessions.staffUserId, staffUsers.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    if (!row) {
      throw unauthorized('STAFF_SESSION_EXPIRED', 'Staff session expired. Please sign in.');
    }

    if (!row.isActive) {
      throw forbidden('STAFF_INACTIVE', 'This staff account is deactivated.');
    }

    const ctx: StaffAuthContext = {
      sessionId: row.sessionId,
      staffUserId: row.staffUserId,
      email: row.email,
      displayName: row.displayName,
      role: row.role as StaffRole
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
