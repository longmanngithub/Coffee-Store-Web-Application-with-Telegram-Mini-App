import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  staffLoginSchema,
  telegramVerifySchema,
  webLoginSchema,
  webRegisterSchema,
  type CustomerDto,
  type StaffRole,
  type StaffUserDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { authIdentities, customers, sessions, staffUsers } from '../../db/schema.js';
import {
  generateSessionToken,
  hashPassword,
  hashToken,
  verifyPassword
} from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, unauthorized } from '../../lib/errors.js';
import { parseBody } from '../../lib/validation.js';
import {
  assertAllowedOrigin,
  CUSTOMER_COOKIE_NAME,
  CUSTOMER_SESSION_TTL_MS,
  STAFF_COOKIE_NAME,
  STAFF_SESSION_TTL_MS,
  createAuthMiddleware
} from '../../middleware/auth.js';
import { verifyTelegramInitData } from '../telegram/verifyInitData.js';

function setSessionCookie(
  reply: FastifyReply,
  cookieName: string,
  token: string,
  ttlMs: number,
  env: AppEnv
): void {
  reply.setCookie(cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    path: '/',
    maxAge: Math.floor(ttlMs / 1000)
  });
}

function clearSessionCookie(reply: FastifyReply, cookieName: string, env: AppEnv): void {
  reply.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    path: '/'
  });
}

function mapStaffDto(row: typeof staffUsers.$inferSelect): StaffUserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role as StaffRole,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function registerAuthRoutes(fastify: FastifyInstance, db: AppDb, env: AppEnv): void {
  const { authenticateCustomer, authenticateStaff } = createAuthMiddleware(db, env);

  fastify.post('/api/auth/web/register', async (request, reply) => {
    assertAllowedOrigin(request, env);
    const body = parseBody(webRegisterSchema, request.body);

    const [existing] = await db
      .select({ id: authIdentities.id })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.provider, 'email_password'),
          eq(authIdentities.providerUserId, body.email)
        )
      )
      .limit(1);

    if (existing) {
      throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(body.password);
    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_TTL_MS);

    const createdCustomer = await db.transaction(async (tx) => {
      const [customer] = await tx
        .insert(customers)
        .values({
          displayName: body.displayName,
          phone: body.phone ?? null
        })
        .returning();

      if (!customer) {
        throw new Error('Failed to insert customer.');
      }

      await tx.insert(authIdentities).values({
        customerId: customer.id,
        provider: 'email_password',
        providerUserId: body.email,
        passwordHash,
        allowsWriteToPm: false
      });

      await tx.insert(sessions).values({
        tokenHash: hashToken(rawToken),
        customerId: customer.id,
        platform: 'web',
        expiresAt
      });

      return customer;
    });

    setSessionCookie(reply, CUSTOMER_COOKIE_NAME, rawToken, CUSTOMER_SESSION_TTL_MS, env);

    const dto: CustomerDto = {
      id: createdCustomer.id,
      displayName: createdCustomer.displayName,
      email: body.email,
      phone: createdCustomer.phone,
      platform: 'web',
      telegramUsername: null,
      allowsWriteToPm: false
    };

    return reply.status(201).send({ customer: dto });
  });

  fastify.post('/api/auth/web/login', async (request, reply) => {
    assertAllowedOrigin(request, env);
    const body = parseBody(webLoginSchema, request.body);

    const [row] = await db
      .select({
        customerId: customers.id,
        displayName: customers.displayName,
        phone: customers.phone,
        passwordHash: authIdentities.passwordHash,
        email: authIdentities.providerUserId
      })
      .from(authIdentities)
      .innerJoin(customers, eq(authIdentities.customerId, customers.id))
      .where(
        and(
          eq(authIdentities.provider, 'email_password'),
          eq(authIdentities.providerUserId, body.email)
        )
      )
      .limit(1);

    if (!row || !row.passwordHash) {
      throw unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password.');
    }

    const valid = await verifyPassword(body.password, row.passwordHash);
    if (!valid) {
      throw unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password.');
    }

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_TTL_MS);

    await db.insert(sessions).values({
      tokenHash: hashToken(rawToken),
      customerId: row.customerId,
      platform: 'web',
      expiresAt
    });

    setSessionCookie(reply, CUSTOMER_COOKIE_NAME, rawToken, CUSTOMER_SESSION_TTL_MS, env);

    const dto: CustomerDto = {
      id: row.customerId,
      displayName: row.displayName,
      email: row.email,
      phone: row.phone,
      platform: 'web',
      telegramUsername: null,
      allowsWriteToPm: false
    };

    return { customer: dto };
  });

  fastify.post('/api/auth/web/logout', async (request, reply) => {
    assertAllowedOrigin(request, env);
    const rawToken = request.cookies[CUSTOMER_COOKIE_NAME];
    if (rawToken) {
      await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawToken)));
    }
    clearSessionCookie(reply, CUSTOMER_COOKIE_NAME, env);
    return { ok: true };
  });

  fastify.post('/api/auth/telegram/verify', async (request) => {
    const body = parseBody(telegramVerifySchema, request.body);
    const verified = verifyTelegramInitData(
      body.initData,
      env.TELEGRAM_BOT_TOKEN,
      env.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS
    );

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_TTL_MS);

    const customerDto = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          identityId: authIdentities.id,
          customerId: customers.id,
          displayName: customers.displayName,
          phone: customers.phone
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

      let customerId: string;
      let displayName: string;
      let phone: string | null;

      if (existing) {
        customerId = existing.customerId;
        displayName = existing.displayName;
        phone = existing.phone;

        await tx
          .update(authIdentities)
          .set({
            telegramUsername: verified.username ?? null,
            allowsWriteToPm: verified.allowsWriteToPm,
            updatedAt: new Date()
          })
          .where(eq(authIdentities.id, existing.identityId));
      } else {
        const [created] = await tx
          .insert(customers)
          .values({
            displayName: verified.displayName
          })
          .returning();

        if (!created) {
          throw new Error('Failed to create Telegram customer.');
        }

        customerId = created.id;
        displayName = created.displayName;
        phone = created.phone;

        await tx.insert(authIdentities).values({
          customerId,
          provider: 'telegram',
          providerUserId: verified.telegramUserId,
          telegramUsername: verified.username ?? null,
          allowsWriteToPm: verified.allowsWriteToPm
        });
      }

      await tx.insert(sessions).values({
        tokenHash: hashToken(rawToken),
        customerId,
        platform: 'telegram',
        expiresAt
      });

      const dto: CustomerDto = {
        id: customerId,
        displayName,
        email: null,
        phone,
        platform: 'telegram',
        telegramUsername: verified.username ?? null,
        allowsWriteToPm: verified.allowsWriteToPm
      };
      return dto;
    });

    return {
      sessionToken: rawToken,
      customer: customerDto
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

  fastify.get('/api/auth/me', async (request) => {
    const auth = await authenticateCustomer(request);
    const dto: CustomerDto = {
      id: auth.customerId,
      displayName: auth.displayName,
      email: auth.email,
      phone: auth.phone,
      platform: auth.platform,
      telegramUsername: auth.telegramUsername,
      allowsWriteToPm: auth.allowsWriteToPm
    };
    return { customer: dto };
  });

  fastify.post('/api/auth/staff/login', async (request, reply) => {
    assertAllowedOrigin(request, env);
    const body = parseBody(staffLoginSchema, request.body);

    const [staffRow] = await db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.email, body.email))
      .limit(1);

    if (!staffRow) {
      throw unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password.');
    }

    const valid = await verifyPassword(body.password, staffRow.passwordHash);
    if (!valid) {
      throw unauthorized('INVALID_CREDENTIALS', 'Incorrect email or password.');
    }

    if (!staffRow.isActive) {
      throw forbidden('STAFF_INACTIVE', 'This staff account is deactivated.');
    }

    const rawToken = generateSessionToken();
    const expiresAt = new Date(Date.now() + STAFF_SESSION_TTL_MS);

    await db.insert(sessions).values({
      tokenHash: hashToken(rawToken),
      staffUserId: staffRow.id,
      platform: 'staff_web',
      expiresAt
    });

    setSessionCookie(reply, STAFF_COOKIE_NAME, rawToken, STAFF_SESSION_TTL_MS, env);

    return { staff: mapStaffDto(staffRow) };
  });

  fastify.post('/api/auth/staff/logout', async (request, reply) => {
    assertAllowedOrigin(request, env);
    const rawToken = request.cookies[STAFF_COOKIE_NAME];
    if (rawToken) {
      await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawToken)));
    }
    clearSessionCookie(reply, STAFF_COOKIE_NAME, env);
    return { ok: true };
  });

  fastify.get('/api/auth/staff/me', async (request) => {
    const staffAuth = await authenticateStaff(request);
    const [row] = await db
      .select()
      .from(staffUsers)
      .where(eq(staffUsers.id, staffAuth.staffUserId))
      .limit(1);

    if (!row) {
      throw unauthorized('STAFF_SESSION_EXPIRED', 'Staff session not found.');
    }

    return { staff: mapStaffDto(row) };
  });
}
