import crypto from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  ALLOWED_STAFF_ORDER_TRANSITIONS,
  ORDER_STATUSES,
  adminCustomersQuerySchema,
  createStaffUserSchema,
  sendOrderIssueAlertSchema,
  updateOrderStatusSchema,
  updateStaffUserSchema,
  type OrderStatus,
  type StaffRole,
  type StaffUserDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  authAccounts,
  authUsers,
  orders,
  orderStatusEvents
} from '../../db/schema.js';
import {
  deleteBetterAuthSessionsForUser,
  hashBetterAuthPassword,
  type BetterAuthInstance
} from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { loadOrderDtoById, loadOrdersDtos } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import {
  notifyAndPersistOrderReceipt,
  notifyOrderIssueChannels
} from '../telegram/orderReceipt.js';
import { getAdminCustomerById, listAdminCustomers } from './customers.js';

const STAFF_USER_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

function parseStaffUserId(value: string): string {
  if (!STAFF_USER_ID_RE.test(value)) {
    throw badRequest('INVALID_USER_ID', 'Invalid staff user ID format.');
  }
  return value;
}

function mapStaffDto(row: typeof authUsers.$inferSelect): StaffUserDto {
  return {
    id: row.id,
    email: row.email,
    displayName: row.name,
    role: row.role as StaffRole,
    isActive: !row.banned,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

const VALID_STATUS_SET = new Set<string>(ORDER_STATUSES);

export function registerStaffRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  telegramNotifier: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub,
  emailSender?: EmailSender,
  appBaseUrl?: string
): void {
  const { authenticateStaff, requireAdmin } = createAuthMiddleware(db, env, betterAuth);

  fastify.get<{ Querystring: { status?: string } }>(
    '/api/staff/orders',
    async (request) => {
      await authenticateStaff(request);
      const rawStatus = request.query.status?.trim();

      let statuses: OrderStatus[] | undefined;
      let oldestFirst = true;

      if (!rawStatus) {
        statuses = ['paid', 'preparing', 'ready_for_pickup'];
      } else if (rawStatus === 'all') {
        statuses = undefined;
        oldestFirst = false;
      } else {
        const requested = rawStatus
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const s of requested) {
          if (!VALID_STATUS_SET.has(s)) {
            throw badRequest('INVALID_STATUS_FILTER', `Unknown status filter "${s}".`);
          }
        }
        statuses = requested as OrderStatus[];
        if (statuses.includes('completed') || statuses.includes('canceled')) {
          oldestFirst = false;
        }
      }

      const list = await loadOrdersDtos(db, {
        statuses,
        limit: 150,
        includeEvents: false,
        oldestFirst
      });

      return { orders: list };
    }
  );

  fastify.patch<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/status',
    async (request) => {
      const staffAuth = await authenticateStaff(request);
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(updateOrderStatusSchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      if (!existing) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const currentStatus = existing.status as OrderStatus;
      const allowedTargets = ALLOWED_STAFF_ORDER_TRANSITIONS[currentStatus] ?? [];
      if (!allowedTargets.includes(body.status)) {
        throw conflict(
          'INVALID_STATUS_TRANSITION',
          `Cannot transition order ${existing.orderNumber} from ${currentStatus} to ${body.status}.`
        );
      }

      if (body.status === 'canceled' && !body.cancelReason) {
        throw badRequest(
          'CANCEL_REASON_REQUIRED',
          'Please provide a reason when canceling an order.'
        );
      }

      const updatedOrder = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(orders)
          .set({
            status: body.status,
            ...(body.status === 'canceled' ? { cancelReason: body.cancelReason! } : {}),
            updatedAt: new Date()
          })
          .where(and(eq(orders.id, orderId), eq(orders.status, currentStatus)))
          .returning();

        if (!updated) {
          throw conflict(
            'CONCURRENT_MODIFICATION',
            'Order status was updated by someone else. Please refresh.'
          );
        }

        await tx.insert(orderStatusEvents).values({
          orderId,
          fromStatus: currentStatus,
          toStatus: body.status,
          actorType: 'staff',
          actorId: staffAuth.staffUserId,
          note:
            body.status === 'canceled'
              ? body.cancelReason!
              : `Updated by ${staffAuth.displayName}`
        });

        return updated;
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true);

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        customerId: updatedOrder.customerId,
        status: body.status,
        updatedAt: updatedOrder.updatedAt.toISOString()
      });

      if (
        body.status === 'preparing' ||
        body.status === 'ready_for_pickup' ||
        body.status === 'completed' ||
        body.status === 'canceled'
      ) {
        await notifyAndPersistOrderReceipt({
          db,
          telegramNotifier,
          emailSender,
          appBaseUrl,
          orderId: updatedOrder.id,
          status: body.status
        });
      }

      return { order: fullOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/alert',
    async (request) => {
      const staffAuth = await authenticateStaff(request);
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(sendOrderIssueAlertSchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, orderId))
        .limit(1);

      if (!existing) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      await db.insert(orderStatusEvents).values({
        orderId,
        fromStatus: existing.status,
        toStatus: existing.status,
        actorType: 'staff',
        actorId: staffAuth.staffUserId,
        note: `Barista Alert: ${body.message}`
      });

      const channels = await notifyOrderIssueChannels({
        db,
        telegramNotifier,
        emailSender,
        appBaseUrl,
        orderId,
        message: body.message
      });

      const nowIso = new Date().toISOString();
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: nowIso
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true);
      return {
        ok: true,
        channels,
        order: fullOrder
      };
    }
  );

  fastify.get('/api/staff/users', async (request) => {
    await requireAdmin(request);
    const rows = await db
      .select()
      .from(authUsers)
      .where(inArray(authUsers.role, ['staff', 'admin']))
      .orderBy(asc(authUsers.createdAt));

    return { users: rows.map(mapStaffDto) };
  });

  fastify.post('/api/staff/users', async (request, reply) => {
    await requireAdmin(request);
    const body = parseBody(createStaffUserSchema, request.body);

    const [existing] = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.email, body.email))
      .limit(1);

    if (existing) {
      throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }

    const passwordHash = await hashBetterAuthPassword(betterAuth, body.password);
    const userId = crypto.randomBytes(16).toString('hex');
    const now = new Date();

    const created = await db.transaction(async (tx) => {
      const [insertedUser] = await tx
        .insert(authUsers)
        .values({
          id: userId,
          email: body.email,
          name: body.displayName,
          role: body.role,
          emailVerified: true,
          banned: !body.isActive,
          banReason: body.isActive ? null : 'Deactivated by administrator',
          createdAt: now,
          updatedAt: now
        })
        .returning();

      if (!insertedUser) {
        throw new Error('Failed to insert staff user.');
      }

      await tx.insert(authAccounts).values({
        id: crypto.randomBytes(16).toString('hex'),
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now
      });

      return insertedUser;
    });

    return reply.status(201).send({ user: mapStaffDto(created) });
  });

  fastify.patch<{ Params: { userId: string } }>(
    '/api/staff/users/:userId',
    async (request) => {
      const adminAuth = await requireAdmin(request);
      const userId = parseStaffUserId(request.params.userId);
      const body = parseBody(updateStaffUserSchema, request.body);

      if (userId === adminAuth.staffUserId && (body.isActive === false || body.role === 'staff')) {
        throw badRequest(
          'CANNOT_SELF_DEMOTE_OR_DISABLE',
          'You cannot deactivate or demote your own admin account.'
        );
      }

      const passwordHash = body.password
        ? await hashBetterAuthPassword(betterAuth, body.password)
        : undefined;
      const now = new Date();

      const updated = await db.transaction(async (tx) => {
        const [updatedUser] = await tx
          .update(authUsers)
          .set({
            ...(body.displayName !== undefined ? { name: body.displayName } : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
            ...(body.isActive !== undefined
              ? {
                  banned: !body.isActive,
                  banReason: body.isActive ? null : 'Deactivated by administrator'
                }
              : {}),
            updatedAt: now
          })
          .where(and(eq(authUsers.id, userId), inArray(authUsers.role, ['staff', 'admin'])))
          .returning();

        if (!updatedUser) {
          throw notFound('STAFF_USER_NOT_FOUND', 'Staff account not found.');
        }

        if (passwordHash !== undefined) {
          const [existingCred] = await tx
            .select({ id: authAccounts.id })
            .from(authAccounts)
            .where(and(eq(authAccounts.userId, userId), eq(authAccounts.providerId, 'credential')))
            .limit(1);

          if (existingCred) {
            await tx
              .update(authAccounts)
              .set({ password: passwordHash, updatedAt: now })
              .where(eq(authAccounts.id, existingCred.id));
          } else {
            await tx.insert(authAccounts).values({
              id: crypto.randomBytes(16).toString('hex'),
              accountId: userId,
              providerId: 'credential',
              userId,
              password: passwordHash,
              createdAt: now,
              updatedAt: now
            });
          }
        }

        return updatedUser;
      });

      if (body.isActive === false || body.password !== undefined || body.role !== undefined) {
        await deleteBetterAuthSessionsForUser(db, userId);
      }

      return { user: mapStaffDto(updated) };
    }
  );

  fastify.get<{
    Querystring: { search?: string; platform?: string; limit?: string; offset?: string };
  }>('/api/staff/customers', async (request) => {
    await requireAdmin(request);
    const query = parseBody(adminCustomersQuerySchema, request.query ?? {});
    return listAdminCustomers(db, query);
  });

  fastify.get<{ Params: { customerId: string } }>(
    '/api/staff/customers/:customerId',
    async (request) => {
      await requireAdmin(request);
      const customerId = parseUuid(request.params.customerId, 'customerId');

      const [user, customerOrders] = await Promise.all([
        getAdminCustomerById(db, customerId),
        loadOrdersDtos(db, {
          customerId,
          includeEvents: false,
          limit: 50
        })
      ]);

      if (!user) {
        throw notFound('CUSTOMER_NOT_FOUND', 'Customer account not found.');
      }

      return {
        user,
        orders: customerOrders
      };
    }
  );
}
