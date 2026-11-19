import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  ALLOWED_STAFF_ORDER_TRANSITIONS,
  ORDER_STATUSES,
  createStaffUserSchema,
  updateOrderStatusSchema,
  updateStaffUserSchema,
  type OrderStatus,
  type StaffRole,
  type StaffUserDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { orders, orderStatusEvents, staffUsers } from '../../db/schema.js';
import { hashPassword } from '../../lib/crypto.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { loadStoreSettings } from '../catalog/queries.js';
import { loadOrderDtoById, loadOrdersDtos, loadTelegramRecipient } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';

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

const VALID_STATUS_SET = new Set<string>(ORDER_STATUSES);

export function registerStaffRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  telegramNotifier: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub
): void {
  const { authenticateStaff, requireAdmin } = createAuthMiddleware(db, env);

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
        updatedOrder.sourcePlatform === 'telegram' &&
        (body.status === 'preparing' ||
          body.status === 'ready_for_pickup' ||
          body.status === 'completed' ||
          body.status === 'canceled')
      ) {
        const [recipient, store] = await Promise.all([
          loadTelegramRecipient(db, updatedOrder.customerId),
          loadStoreSettings(db)
        ]);
        if (recipient) {
          await telegramNotifier.notifyOrderStatus({
            telegramUserId: recipient.telegramUserId,
            allowsWriteToPm: recipient.allowsWriteToPm,
            orderId: updatedOrder.id,
            orderNumber: updatedOrder.orderNumber,
            status: body.status,
            pickupName: fullOrder?.pickupName ?? updatedOrder.pickupName,
            storeName: store.storeName,
            pickupAddress: store.pickupAddress,
            pickupInstructions: store.pickupInstructions,
            operatingHoursText: store.operatingHoursText,
            subtotalCents: fullOrder?.subtotalCents ?? updatedOrder.subtotalCents,
            totalCents: fullOrder?.totalCents ?? updatedOrder.totalCents,
            currency: fullOrder?.currency ?? updatedOrder.currency.trim(),
            createdAt: fullOrder?.createdAt ?? updatedOrder.createdAt.toISOString(),
            paidAt: fullOrder?.paidAt ?? updatedOrder.paidAt?.toISOString() ?? null,
            items: fullOrder?.items.map((item) => ({
              productName: item.productName,
              quantity: item.quantity,
              lineTotalCents: item.lineTotalCents,
              modifiers: item.options.map((o) => o.optionLabel),
              specialInstructions: item.specialInstructions
            })),
            cancelReason: updatedOrder.cancelReason
          });
        }
      }

      return { order: fullOrder };
    }
  );

  fastify.get('/api/staff/users', async (request) => {
    await requireAdmin(request);
    const rows = await db
      .select()
      .from(staffUsers)
      .orderBy(asc(staffUsers.createdAt));

    return { users: rows.map(mapStaffDto) };
  });

  fastify.post('/api/staff/users', async (request, reply) => {
    await requireAdmin(request);
    const body = parseBody(createStaffUserSchema, request.body);

    const [existing] = await db
      .select({ id: staffUsers.id })
      .from(staffUsers)
      .where(eq(staffUsers.email, body.email))
      .limit(1);

    if (existing) {
      throw conflict('EMAIL_TAKEN', 'A staff account with this email already exists.');
    }

    const passwordHash = await hashPassword(body.password);
    const [created] = await db
      .insert(staffUsers)
      .values({
        email: body.email,
        displayName: body.displayName,
        role: body.role,
        passwordHash,
        isActive: body.isActive
      })
      .returning();

    if (!created) {
      throw new Error('Failed to insert staff user.');
    }

    return reply.status(201).send({ user: mapStaffDto(created) });
  });

  fastify.patch<{ Params: { userId: string } }>(
    '/api/staff/users/:userId',
    async (request) => {
      const adminAuth = await requireAdmin(request);
      const userId = parseUuid(request.params.userId, 'userId');
      const body = parseBody(updateStaffUserSchema, request.body);

      if (userId === adminAuth.staffUserId && (body.isActive === false || body.role === 'staff')) {
        throw badRequest(
          'CANNOT_SELF_DEMOTE_OR_DISABLE',
          'You cannot deactivate or demote your own admin account.'
        );
      }

      const passwordHash = body.password ? await hashPassword(body.password) : undefined;

      const [updated] = await db
        .update(staffUsers)
        .set({
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(passwordHash !== undefined ? { passwordHash } : {}),
          updatedAt: new Date()
        })
        .where(eq(staffUsers.id, userId))
        .returning();

      if (!updated) {
        throw notFound('STAFF_USER_NOT_FOUND', 'Staff account not found.');
      }

      return { user: mapStaffDto(updated) };
    }
  );
}
