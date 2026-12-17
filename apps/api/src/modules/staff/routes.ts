import crypto from 'node:crypto';
import { and, asc, desc, eq, ilike, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  ALLOWED_STAFF_ORDER_TRANSITIONS,
  ORDER_STATUSES,
  adminCustomersQuerySchema,
  createStaffUserSchema,
  extendPickupDeadlineSchema,
  markOrderNoShowSchema,
  sendOrderIssueAlertSchema,
  updateOrderStatusSchema,
  updateStaffUserSchema,
  verifyPickupCodeSchema,
  type BranchScopeMode,
  type Domain1Permission,
  type OrderStatus,
  type StaffRole,
  type StaffUserDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  auditLogs,
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles,
  notificationDeliveries
} from '../../db/platformTenancySchema.js';
import {
  kdsOrderItemTickets,
  orderExceptions,
  orderPickupCredentials
} from '../../db/operationsPosSchema.js';
import {
  authAccounts,
  authUsers,
  orders,
  orderStatusEvents,
  pickupLocations
} from '../../db/schema.js';
import {
  deleteBetterAuthSessionsForUser,
  hashBetterAuthPassword,
  type BetterAuthInstance
} from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { MemoryRateLimitStore, type SharedRateLimitStore } from '../../lib/rateLimitStore.js';
import {
  isInlineImageProxyUrl,
  resolveAvatarImagePath,
  toCacheableImageUrl
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import {
  assertActorCanManageMembershipScope,
  assertCanManageRoleAssignment,
  assertValidBranchAssignments,
  canAccessBranch,
  requireScopedStaff
} from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { assertWithinStaffLimit } from '../entitlements/guard.js';
import {
  acceptOrderByStaff,
  ensureOrderOperationalArtifacts,
  ensureOrderReceiptSnapshot,
  issuePickupCredentialForOrder,
  verifyPickupHandoffByStaff
} from '../orders/operations.js';
import { executeStageGatedOrderCancellation } from '../orders/exceptions.js';
import { cancelDeliveryArtifactsForOrder } from '../delivery/dispatchService.js';
import {
  finalizePassAndLoyaltyForOrderMilestone,
  handleNoShowPassAndLoyalty
} from '../loyalty/service.js';
import {
  enqueueOrderIssueAlertNotifications,
  enqueueOrderStatusNotifications
} from '../notifications/orderNotificationOutbox.js';
import { drainNotificationOutbox } from '../notifications/worker.js';
import {
  getOperationalDiagnosticsSummary,
  recordSchedulerRun
} from '../ops/diagnostics.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import { loadOrderDtoById, loadOrdersDtos } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { getAdminCustomerById, listAdminCustomers } from './customers.js';
import { registerStaffRbacRoutes } from './rbacRoutes.js';
import { expireAbandonedUnpaidOrders } from '../inventory/ledger.js';
import { resolveRuntimeAutomationSecrets } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';

const STAFF_USER_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

function parseStaffUserId(value: string): string {
  if (!STAFF_USER_ID_RE.test(value)) {
    throw badRequest('INVALID_USER_ID', 'Invalid staff user ID format.');
  }
  return value;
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
  appBaseUrl?: string,
  rateLimitStore?: SharedRateLimitStore,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  const effectiveRateLimitStore = rateLimitStore ?? new MemoryRateLimitStore();
  fastify.get<{ Querystring: { status?: string } }>(
    '/api/staff/orders',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.read'
      });
      if (!scoped) return;
      await db.transaction(async (sweepTx) => {
        await expireAbandonedUnpaidOrders(sweepTx, {
          merchantId: scoped.merchant.merchantId,
          allowedBranchIds:
            scoped.access.branchScopeMode === 'selected_branches'
              ? scoped.access.allowedBranchIds
              : undefined,
          limit: 25,
          actorUserId: scoped.staff.staffUserId
        });
      });
      const rawStatus = request.query.status?.trim();

      if (rawStatus === 'exceptions') {
        const branchIds =
          scoped.access.branchScopeMode === 'selected_branches'
            ? scoped.access.allowedBranchIds
            : undefined;
        if (branchIds && branchIds.length === 0) {
          return { orders: [] };
        }
        const exceptionOrders = await db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.merchantId, scoped.merchant.merchantId),
              notInArray(orders.exceptionStatus, ['none', 'resolved', 'refunded']),
              ...(branchIds ? [inArray(orders.pickupLocationId, branchIds)] : [])
            )
          )
          .orderBy(desc(orders.updatedAt))
          .limit(100);

        const loaded = await Promise.all(
          exceptionOrders.map((row) =>
            loadOrderDtoById(db, row.id, false, scoped.merchant.merchantId, false)
          )
        );
        return { orders: loaded.filter((o): o is NonNullable<typeof o> => Boolean(o)) };
      }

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
        merchantId: scoped.merchant.merchantId,
        branchIds:
          scoped.access.branchScopeMode === 'selected_branches'
            ? scoped.access.allowedBranchIds
            : undefined,
        statuses,
        limit: 150,
        includeEvents: false,
        includePickupSecret: false,
        oldestFirst
      });

      return { orders: list };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/accept',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;

      const allowedBranchIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null;

      const result = await acceptOrderByStaff(db, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        staffUserId: scoped.staff.staffUserId,
        allowedBranchIds
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      if (!result.alreadyAccepted) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: scoped.merchant.merchantId,
          pickupLocationId: result.pickupLocationId,
          orderId: result.orderId,
          orderNumber: result.orderNumber,
          customerId: result.customerId,
          status: result.status,
          updatedAt: new Date().toISOString()
        });
      }

      return { order: fullOrder, alreadyAccepted: result.alreadyAccepted };
    }
  );

  fastify.patch<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/status',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.fulfill', 'orders.cancel']
      });
      if (!scoped) return;
      const body = parseBody(updateOrderStatusSchema, request.body);

      if (body.status === 'canceled' && !scoped.access.permissions.has('orders.cancel')) {
        throw forbidden('PERMISSION_DENIED', 'Missing required permission: orders.cancel');
      }
      if (body.status !== 'canceled' && !scoped.access.permissions.has('orders.fulfill')) {
        throw forbidden('PERMISSION_DENIED', 'Missing required permission: orders.fulfill');
      }

      if (body.status === 'canceled') {
        if (!body.cancelReason) {
          throw badRequest(
            'CANCEL_REASON_REQUIRED',
            'Please provide a reason when canceling an order.'
          );
        }
        const cancelResult = await executeStageGatedOrderCancellation(db, {
          scoped,
          orderId,
          reason: body.cancelReason,
          expectedVersion: body.expectedVersion,
          realtimeHub,
          telegramNotifier,
          emailSender,
          appBaseUrl
        });
        return { order: cancelResult.order };
      }

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (!canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order is outside your authorized branch scope.');
      }

      const currentStatus = existing.status as OrderStatus;

      // Idempotent / stale optimistic version guard
      if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
        if (currentStatus === body.status && body.expectedVersion < existing.version) {
          const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
          return { order: fullOrder, idempotentReplay: true };
        }
        throw conflict(
          'CONCURRENT_MODIFICATION',
          'Order status was updated by someone else. Please refresh.'
        );
      }

      const allowedTargets =
        currentStatus === 'pending_payment' && existing.acceptanceStatus === 'accepted'
          ? (['preparing', 'canceled'] as const)
          : (ALLOWED_STAFF_ORDER_TRANSITIONS[currentStatus] ?? []);

      if (!allowedTargets.includes(body.status)) {
        throw conflict(
          'INVALID_STATUS_TRANSITION',
          `Cannot transition order ${existing.orderNumber} from ${currentStatus} to ${body.status}.`
        );
      }

      if (body.status === 'completed') {
        if (
          existing.paymentClassification === 'real_external' &&
          existing.verificationStatus !== 'staff_verified'
        ) {
          throw conflict(
            'PAYMENT_VERIFICATION_REQUIRED',
            `Order ${existing.orderNumber} requires staff payment verification before completing pickup handoff.`
          );
        }

        if (body.pickupCode) {
          const allowedBranchIds =
            scoped.access.branchScopeMode === 'selected_branches'
              ? scoped.access.allowedBranchIds
              : null;
          const handoffResult = await verifyPickupHandoffByStaff(db, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            code: body.pickupCode,
            staffUserId: scoped.staff.staffUserId,
            allowedBranchIds,
            allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
            appBaseUrl
          });
          const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
          realtimeHub?.publishOrderEvent({
            type: 'order.updated',
            merchantId: scoped.merchant.merchantId,
            pickupLocationId: handoffResult.pickupLocationId,
            orderId: handoffResult.orderId,
            orderNumber: handoffResult.orderNumber,
            customerId: handoffResult.customerId,
            status: 'completed',
            updatedAt: new Date().toISOString()
          });
          return { order: fullOrder };
        }

        if (existing.paymentClassification === 'real_external') {
          throw conflict(
            'PICKUP_CODE_REQUIRED',
            'Real orders require customer pickup PIN/QR verification via /verify-pickup.'
          );
        }
      }

      const now = new Date();
      const updatedOrder = await db.transaction(async (tx) => {
        const nextPrepStatus =
          body.status === 'preparing'
            ? 'preparing'
            : body.status === 'ready_for_pickup'
              ? 'ready_for_pickup'
              : body.status === 'completed'
                ? 'completed'
                : 'canceled';

        const [updated] = await tx
          .update(orders)
          .set({
            status: body.status,
            acceptanceStatus:
              existing.acceptanceStatus === 'pending_acceptance' && body.status !== 'canceled'
                ? 'accepted'
                : existing.acceptanceStatus,
            acceptedAt:
              existing.acceptedAt ?? (body.status !== 'canceled' ? now : null),
            acceptedByUserId:
              existing.acceptedByUserId ?? (body.status !== 'canceled' ? scoped.staff.staffUserId : null),
            preparationStatus: nextPrepStatus,
            ...(body.status === 'ready_for_pickup' ? { readyAt: now } : {}),
            ...(body.status === 'completed'
              ? {
                  handoffStatus: 'handed_off',
                  handoffCompletedAt: now,
                  handoffVerifiedByUserId: scoped.staff.staffUserId
                }
              : {}),
            ...(body.status === 'canceled' ? { cancelReason: body.cancelReason! } : {}),
            version: existing.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(orders.id, orderId),
              eq(orders.merchantId, scoped.merchant.merchantId),
              eq(orders.status, currentStatus),
              eq(orders.version, existing.version)
            )
          )
          .returning();

        if (!updated) {
          throw conflict(
            'CONCURRENT_MODIFICATION',
            'Order status was updated by someone else. Please refresh.'
          );
        }

        if (body.status === 'preparing' || body.status === 'ready_for_pickup') {
          await ensureOrderOperationalArtifacts(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId
          });
        }

        if (body.status === 'preparing') {
          await tx
            .update(kdsOrderItemTickets)
            .set({ status: 'in_progress', startedAt: now, updatedAt: now })
            .where(and(eq(kdsOrderItemTickets.orderId, orderId), eq(kdsOrderItemTickets.status, 'queued')));
          await syncOrderBranchStockLifecycle(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            phase: 'consume_ingredients',
            actorUserId: scoped.staff.staffUserId
          });
          await finalizePassAndLoyaltyForOrderMilestone(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            milestone: 'preparing',
            actorUserId: scoped.staff.staffUserId,
            allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
            now
          });
        } else if (body.status === 'ready_for_pickup') {
          await tx
            .update(kdsOrderItemTickets)
            .set({ status: 'ready', readyAt: now, updatedAt: now })
            .where(
              and(
                eq(kdsOrderItemTickets.orderId, orderId),
                inArray(kdsOrderItemTickets.status, ['queued', 'in_progress'])
              )
            );
          await issuePickupCredentialForOrder(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId
          });
          await syncOrderBranchStockLifecycle(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            phase: 'consume_all',
            actorUserId: scoped.staff.staffUserId
          });
        } else if (body.status === 'completed') {
          await syncOrderBranchStockLifecycle(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            phase: 'consume_all',
            actorUserId: scoped.staff.staffUserId
          });
          await finalizePassAndLoyaltyForOrderMilestone(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            milestone: 'verified_pickup',
            actorUserId: scoped.staff.staffUserId,
            allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
            now
          });
          if (existing.fulfillmentMode === 'delivery') {
            await cancelDeliveryArtifactsForOrder(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId,
              targetAssignmentStatus: 'delivered',
              now
            });
          }
        } else if (body.status === 'canceled') {
          await tx
            .update(kdsOrderItemTickets)
            .set({ status: 'canceled', updatedAt: now })
            .where(eq(kdsOrderItemTickets.orderId, orderId));
          if (existing.fulfillmentMode === 'delivery') {
            await cancelDeliveryArtifactsForOrder(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId,
              targetAssignmentStatus: 'canceled',
              now
            });
          }
        }

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          fromStatus: currentStatus,
          toStatus: body.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note:
            body.status === 'canceled'
              ? body.cancelReason!
              : `Updated by ${scoped.staff.displayName}`
        });

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: updated.pickupLocationId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'order.status.updated',
          targetType: 'order',
          targetId: orderId,
          metadata: {
            fromStatus: currentStatus,
            toStatus: body.status,
            cancelReason: body.cancelReason ?? null
          }
        });

        if (
          body.status === 'preparing' ||
          body.status === 'ready_for_pickup' ||
          body.status === 'completed' ||
          body.status === 'canceled'
        ) {
          await enqueueOrderStatusNotifications(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId: updated.id,
            status: body.status,
            dedupeKey: `order:${updated.id}:status:${body.status}:v${updated.version}`,
            appBaseUrl
          });
        }

        return updated;
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: updatedOrder.pickupLocationId,
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        customerId: updatedOrder.customerId,
        status: body.status,
        updatedAt: updatedOrder.updatedAt.toISOString()
      });

      return { order: fullOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/verify-pickup',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(verifyPickupCodeSchema, request.body);

      const allowedBranchIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null;

      const result = await verifyPickupHandoffByStaff(db, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        code: body.code,
        staffUserId: scoped.staff.staffUserId,
        staffBranchId: body.branchId,
        allowedBranchIds,
        note: body.note,
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
        appBaseUrl
      });

      await ensureOrderReceiptSnapshot(db, {
        merchantId: scoped.merchant.merchantId,
        orderId: result.orderId,
        documentType: 'receipt',
        issuedByUserId: scoped.staff.staffUserId
      });

      const fullOrder = await loadOrderDtoById(db, result.orderId, true, scoped.merchant.merchantId, false);

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: result.pickupLocationId,
        orderId: result.orderId,
        orderNumber: result.orderNumber,
        customerId: result.customerId,
        status: 'completed',
        updatedAt: new Date().toISOString()
      });

      return { order: fullOrder, isSimulatedHandoff: result.isSimulatedHandoff };
    }
  );

  fastify.post('/api/staff/pickup/verify-code', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'orders.fulfill'
    });
    if (!scoped) return;
    const body = parseBody(verifyPickupCodeSchema, request.body);

    if (body.branchId && !canAccessBranch(scoped.access, body.branchId)) {
      throw forbidden('BRANCH_ACCESS_DENIED', 'You do not have access to this branch.');
    }

    const allowedBranchIds =
      scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds
        : null;

    const result = await verifyPickupHandoffByStaff(db, {
      merchantId: scoped.merchant.merchantId,
      code: body.code,
      staffUserId: scoped.staff.staffUserId,
      staffBranchId: body.branchId,
      allowedBranchIds,
      note: body.note,
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
      appBaseUrl
    });

    const fullOrder = await loadOrderDtoById(db, result.orderId, true, scoped.merchant.merchantId, false);

    realtimeHub?.publishOrderEvent({
      type: 'order.updated',
      merchantId: scoped.merchant.merchantId,
      pickupLocationId: result.pickupLocationId,
      orderId: result.orderId,
      orderNumber: result.orderNumber,
      customerId: result.customerId,
      status: 'completed',
      updatedAt: new Date().toISOString()
    });

    return { order: fullOrder, isSimulatedHandoff: result.isSimulatedHandoff };
  });

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/pickup-reminder',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.issue_alert', 'orders.fulfill']
      });
      if (!scoped) return;

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }
      if (existing.status !== 'ready_for_pickup') {
        throw conflict('ORDER_NOT_READY_FOR_PICKUP', 'Reminders apply only to orders ready for pickup.');
      }

      const now = new Date();
      const channels = await db.transaction(async (tx) => {
        await tx
          .update(orderPickupCredentials)
          .set({ reminderSentAt: now, updatedAt: now })
          .where(
            and(
              eq(orderPickupCredentials.orderId, orderId),
              inArray(orderPickupCredentials.status, ['active', 'acknowledged'])
            )
          );

        const [ev] = await tx
          .insert(orderStatusEvents)
          .values({
            merchantId: scoped.merchant.merchantId,
            orderId,
            fromStatus: 'ready_for_pickup',
            toStatus: 'ready_for_pickup',
            actorType: 'staff',
            actorId: scoped.staff.staffUserId,
            note: `Pickup reminder sent for #${existing.orderNumber}`
          })
          .returning({ id: orderStatusEvents.id });

        const queued = await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: `Reminder: Your Kampot Coffee order #${existing.orderNumber} is waiting at the pickup counter. Please collect it before your pickup code expires.`,
          dedupeKey: `order:${orderId}:pickup-reminder:${ev?.id ?? now.toISOString()}`,
          appBaseUrl
        });

        return {
          telegramSent: queued.telegramQueued,
          emailSent: queued.emailQueued
        };
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      return { ok: true, channels, order: fullOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/extend-pickup',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(extendPickupDeadlineSchema, request.body);

      const now = new Date();
      const { existing, extendedUntil } = await db.transaction(async (tx) => {
        const [lockedOrder] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .for('update')
          .limit(1);

        if (!lockedOrder || !canAccessBranch(scoped.access, lockedOrder.pickupLocationId)) {
          throw notFound('ORDER_NOT_FOUND', 'Order not found.');
        }
        if (lockedOrder.status === 'completed' || lockedOrder.handoffStatus === 'handed_off') {
          throw conflict('ORDER_ALREADY_HANDED_OFF', 'Completed handoffs cannot be extended.');
        }
        if (lockedOrder.handoffStatus === 'no_show') {
          throw conflict('ORDER_MARKED_NO_SHOW', 'Orders marked as no-show cannot be extended.');
        }
        if (lockedOrder.status !== 'ready_for_pickup') {
          throw conflict(
            'ORDER_NOT_READY_FOR_PICKUP',
            'Pickup deadline can only be extended when order is ready for pickup.'
          );
        }

        const creds = await tx
          .select()
          .from(orderPickupCredentials)
          .where(eq(orderPickupCredentials.orderId, orderId))
          .orderBy(desc(orderPickupCredentials.createdAt))
          .for('update');
        const latestCred = creds[0];

        const credExpiryMs = latestCred
          ? (latestCred.extendedUntilAt ?? latestCred.expiresAt).getTime()
          : now.getTime();
        const baseMs = Math.max(
          now.getTime(),
          lockedOrder.pickupDeadlineAt?.getTime() ?? now.getTime(),
          credExpiryMs
        );
        const computedExtendedUntil = new Date(baseMs + body.additionalMinutes * 60_000);

        if (!latestCred || (latestCred.status === 'expired' && body.reissueCode)) {
          const fresh = await issuePickupCredentialForOrder(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId,
            ttlMinutes: body.additionalMinutes,
            supersedeExisting: true
          });
          await tx
            .update(orderPickupCredentials)
            .set({
              extendedUntilAt: computedExtendedUntil,
              extensionReason: body.reason,
              extendedByUserId: scoped.staff.staffUserId,
              updatedAt: now
            })
            .where(eq(orderPickupCredentials.id, fresh.id));
        } else {
          await tx
            .update(orderPickupCredentials)
            .set({
              status: latestCred.status === 'expired' ? 'active' : latestCred.status,
              extendedUntilAt: computedExtendedUntil,
              extensionReason: body.reason,
              extendedByUserId: scoped.staff.staffUserId,
              updatedAt: now
            })
            .where(eq(orderPickupCredentials.id, latestCred.id));
        }

        await tx
          .update(orders)
          .set({
            pickupDeadlineAt: computedExtendedUntil,
            handoffStatus: 'awaiting_verification',
            version: lockedOrder.version + 1,
            updatedAt: now
          })
          .where(eq(orders.id, orderId));

        await tx.insert(orderExceptions).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          branchId: lockedOrder.pickupLocationId,
          exceptionType: 'pickup_extension',
          stageAtException: lockedOrder.status,
          status: 'resolved',
          reason: body.reason,
          detailsJson: {
            additionalMinutes: body.additionalMinutes,
            extendedUntilAt: computedExtendedUntil.toISOString()
          },
          requiresManagerApproval: false,
          requestedByUserId: scoped.staff.staffUserId,
          approvedByUserId: scoped.staff.staffUserId,
          resolvedAt: now,
          customerNotifiedAt: now
        });

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          fromStatus: lockedOrder.status,
          toStatus: lockedOrder.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note: `Pickup deadline extended by ${body.additionalMinutes} min: ${body.reason}`
        });

        await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: `Pickup window for #${lockedOrder.orderNumber} extended by ${body.additionalMinutes} mins (${body.reason}; until ${computedExtendedUntil.toISOString()}).`,
          dedupeKey: `order:${orderId}:extend-pickup:v${lockedOrder.version + 1}`,
          appBaseUrl
        });

        return { existing: lockedOrder, extendedUntil: computedExtendedUntil };
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: existing.pickupLocationId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: new Date().toISOString()
      });

      return { order: fullOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/no-show',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(markOrderNoShowSchema, request.body ?? {});

      const now = new Date();
      const existing = await db.transaction(async (tx) => {
        const [lockedOrder] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .for('update')
          .limit(1);

        if (!lockedOrder || !canAccessBranch(scoped.access, lockedOrder.pickupLocationId)) {
          throw notFound('ORDER_NOT_FOUND', 'Order not found.');
        }
        if (lockedOrder.status === 'completed' || lockedOrder.handoffStatus === 'handed_off') {
          throw conflict(
            'ORDER_ALREADY_HANDED_OFF',
            `Order ${lockedOrder.orderNumber} has already completed pickup handoff.`
          );
        }
        if (lockedOrder.handoffStatus === 'no_show') {
          throw conflict(
            'ORDER_ALREADY_NO_SHOW',
            `Order ${lockedOrder.orderNumber} is already marked as no-show.`
          );
        }
        if (lockedOrder.status !== 'ready_for_pickup') {
          throw conflict(
            'ORDER_NOT_READY_FOR_PICKUP',
            'Only ready-for-pickup orders can be marked as no-show.'
          );
        }

        const creds = await tx
          .select()
          .from(orderPickupCredentials)
          .where(eq(orderPickupCredentials.orderId, orderId))
          .orderBy(desc(orderPickupCredentials.createdAt))
          .for('update');
        const latestCred = creds[0];

        const deadlineCandidates: number[] = [];
        if (lockedOrder.pickupDeadlineAt) {
          deadlineCandidates.push(lockedOrder.pickupDeadlineAt.getTime());
        }
        if (latestCred) {
          deadlineCandidates.push((latestCred.extendedUntilAt ?? latestCred.expiresAt).getTime());
        }
        const effectiveDeadlineMs =
          deadlineCandidates.length > 0 ? Math.max(...deadlineCandidates) : null;

        if (effectiveDeadlineMs !== null && now.getTime() < effectiveDeadlineMs) {
          throw conflict(
            'PICKUP_DEADLINE_NOT_ELAPSED',
            `Order ${lockedOrder.orderNumber} cannot be marked no-show before its effective pickup deadline (${new Date(effectiveDeadlineMs).toISOString()}).`
          );
        }

        await tx
          .update(orders)
          .set({
            handoffStatus: 'no_show',
            exceptionStatus: 'disruption_flagged',
            noShowAt: now,
            version: lockedOrder.version + 1,
            updatedAt: now
          })
          .where(eq(orders.id, orderId));

        await tx
          .update(orderPickupCredentials)
          .set({ status: 'expired', updatedAt: now })
          .where(
            and(
              eq(orderPickupCredentials.orderId, orderId),
              inArray(orderPickupCredentials.status, ['active', 'acknowledged'])
            )
          );

        await tx.insert(orderExceptions).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          branchId: lockedOrder.pickupLocationId,
          exceptionType: 'no_show',
          stageAtException: lockedOrder.status,
          status: 'open',
          reason: body.note,
          detailsJson: { markedAt: now.toISOString() },
          requiresManagerApproval: false,
          requestedByUserId: scoped.staff.staffUserId,
          customerNotifiedAt: now
        });

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          fromStatus: lockedOrder.status,
          toStatus: lockedOrder.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note: `Marked no-show: ${body.note}`
        });

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: lockedOrder.pickupLocationId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'order.pickup.no_show',
          targetType: 'order',
          targetId: orderId,
          metadata: { orderNumber: lockedOrder.orderNumber, note: body.note }
        });

        await syncOrderBranchStockLifecycle(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          phase: 'waste_in_prep',
          actorUserId: scoped.staff.staffUserId
        });

        await handleNoShowPassAndLoyalty(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          actorUserId: scoped.staff.staffUserId,
          now
        });

        await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: `Order #${lockedOrder.orderNumber} was marked as uncollected (no-show). Please contact the store counter if you still need assistance.`,
          dedupeKey: `order:${orderId}:no-show:v${lockedOrder.version + 1}`,
          appBaseUrl
        });

        return lockedOrder;
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: existing.pickupLocationId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: now.toISOString()
      });

      return { order: fullOrder };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/alert',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.issue_alert', 'orders.fulfill']
      });
      if (!scoped) return;
      const body = parseBody(sendOrderIssueAlertSchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const channels = await db.transaction(async (tx) => {
        const [ev] = await tx
          .insert(orderStatusEvents)
          .values({
            merchantId: scoped.merchant.merchantId,
            orderId,
            fromStatus: existing.status,
            toStatus: existing.status,
            actorType: 'staff',
            actorId: scoped.staff.staffUserId,
            note: `Barista Alert: ${body.message}`
          })
          .returning({ id: orderStatusEvents.id });

        const queued = await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: body.message,
          dedupeKey: `order:${orderId}:barista-alert:${ev?.id ?? Date.now()}`,
          appBaseUrl
        });

        return {
          telegramSent: queued.telegramQueued,
          emailSent: queued.emailQueued
        };
      });

      const nowIso = new Date().toISOString();
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: existing.pickupLocationId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: nowIso
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId);
      return {
        ok: true,
        channels,
        order: fullOrder
      };
    }
  );

  registerStaffRbacRoutes(fastify, db, env, betterAuth);

  fastify.get('/api/staff/users', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.team.read', 'merchant.team.manage', 'merchant.roles.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const memberships = await db
      .select({
        membership: merchantMemberships,
        role: merchantRoles,
        authUserImage: authUsers.image,
        authUserUpdatedAt: authUsers.updatedAt
      })
      .from(merchantMemberships)
      .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
      .leftJoin(authUsers, eq(authUsers.id, merchantMemberships.authUserId))
      .where(eq(merchantMemberships.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(merchantMemberships.createdAt));

    const membershipIds = memberships.map((m) => m.membership.id);
    const scopeRows =
      membershipIds.length > 0
        ? await db
            .select()
            .from(membershipBranchScopes)
            .where(inArray(membershipBranchScopes.membershipId, membershipIds))
        : [];

    const users: StaffUserDto[] = memberships.map(
      ({ membership, role, authUserImage, authUserUpdatedAt }) => ({
        id: membership.authUserId ?? membership.id,
        email: membership.email,
        displayName: membership.displayName,
        avatarUrl: toCacheableImageUrl(
          authUserImage ?? null,
          'staff-avatar',
          membership.authUserId ?? membership.id,
          authUserUpdatedAt ?? membership.updatedAt
        ),
      role: (role?.roleKey === 'merchant_owner' || role?.roleKey === 'branch_manager'
        ? 'admin'
        : 'staff') as StaffRole,
      isActive: membership.isActive,
      createdAt: membership.createdAt.toISOString(),
      updatedAt: membership.updatedAt.toISOString(),
      merchantId: membership.merchantId,
      roleKey: role?.roleKey ?? undefined,
      roleName: role?.name ?? undefined,
      branchScopeMode:
        membership.branchScopeMode === 'selected_branches' ? 'selected_branches' : 'all_branches',
      branchIds: scopeRows
        .filter((s) => s.membershipId === membership.id)
        .map((s) => s.branchId),
      permissions: (role && Array.isArray(role.permissionsJson)
        ? role.permissionsJson
        : []) as Domain1Permission[]
    }));

    return { users };
  });

  fastify.post('/api/staff/users', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.team.manage',
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const withinStaffLimit = await assertWithinStaffLimit(db, scoped.merchant.merchantId, reply);
    if (!withinStaffLimit) return;

    const body = parseBody(createStaffUserSchema, request.body);
    const targetRoleKey = body.roleKey ?? (body.role === 'admin' ? 'merchant_owner' : 'barista');
    const branchScopeMode = body.branchScopeMode ?? 'all_branches';

    const [roleRow] = await db
      .select()
      .from(merchantRoles)
      .where(
        and(
          eq(merchantRoles.merchantId, scoped.merchant.merchantId),
          eq(merchantRoles.roleKey, targetRoleKey)
        )
      )
      .limit(1);

    if (!roleRow) {
      throw badRequest('INVALID_MERCHANT_ROLE', `Unknown role "${targetRoleKey}".`);
    }

    assertCanManageRoleAssignment(scoped.access, {
      nextRoleKey: roleRow.roleKey,
      nextRolePermissions: Array.isArray(roleRow.permissionsJson) ? roleRow.permissionsJson : [],
      isSelfTarget: false
    });
    await assertValidBranchAssignments(db, scoped.access, branchScopeMode, body.branchIds);

    const [existingMembership] = await db
      .select({ id: merchantMemberships.id })
      .from(merchantMemberships)
      .where(
        and(
          eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
          eq(merchantMemberships.email, body.email)
        )
      )
      .limit(1);

    if (existingMembership) {
      throw conflict('EMAIL_TAKEN', 'This email already has a membership for this merchant.');
    }

    const [existingUser] = await db
      .select()
      .from(authUsers)
      .where(eq(authUsers.email, body.email))
      .limit(1);

    const passwordHash = await hashBetterAuthPassword(betterAuth, body.password);
    const resolvedAvatarUrl =
      body.avatarUrl !== undefined
        ? await resolveAvatarImagePath(env, {
            userId: existingUser?.id ?? body.email,
            avatarUrl: body.avatarUrl,
            skipUpload: env.NODE_ENV === 'test'
          })
        : undefined;
    const now = new Date();

    const result = await db.transaction(async (tx) => {
      let userId = existingUser?.id;
      if (!userId) {
        userId = crypto.randomBytes(16).toString('hex');
        await tx.insert(authUsers).values({
          id: userId,
          email: body.email,
          name: body.displayName,
          ...(resolvedAvatarUrl !== undefined ? { image: resolvedAvatarUrl } : {}),
          role: body.role,
          emailVerified: true,
          banned: !body.isActive,
          banReason: body.isActive ? null : 'Deactivated by administrator',
          createdAt: now,
          updatedAt: now
        });

        await tx.insert(authAccounts).values({
          id: crypto.randomBytes(16).toString('hex'),
          accountId: userId,
          providerId: 'credential',
          userId,
          password: passwordHash,
          createdAt: now,
          updatedAt: now
        });
      } else if (existingUser?.role === 'customer' || resolvedAvatarUrl !== undefined) {
        await tx
          .update(authUsers)
          .set({
            ...(existingUser?.role === 'customer' ? { role: body.role } : {}),
            ...(resolvedAvatarUrl !== undefined ? { image: resolvedAvatarUrl } : {}),
            updatedAt: now
          })
          .where(eq(authUsers.id, userId));
      }

      const [membership] = await tx
        .insert(merchantMemberships)
        .values({
          merchantId: scoped.merchant.merchantId,
          authUserId: userId,
          email: body.email,
          displayName: body.displayName,
          roleId: roleRow.id,
          branchScopeMode,
          isActive: body.isActive,
          invitedByUserId: scoped.staff.staffUserId
        })
        .returning();

      if (branchScopeMode === 'selected_branches' && body.branchIds && body.branchIds.length > 0) {
        await tx.insert(membershipBranchScopes).values(
          body.branchIds.map((branchId) => ({
            membershipId: membership!.id,
            branchId
          }))
        );
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'merchant.member.added',
        targetType: 'merchant_membership',
        targetId: membership!.id,
        metadata: { email: body.email, roleKey: targetRoleKey, branchScopeMode }
      });

      return { userId, membership: membership! };
    });

    return reply.status(201).send({
      user: {
        id: result.userId,
        email: body.email,
        displayName: body.displayName,
        avatarUrl: toCacheableImageUrl(
          resolvedAvatarUrl ?? existingUser?.image ?? null,
          'staff-avatar',
          result.userId,
          result.membership.updatedAt
        ),
        role: body.role,
        isActive: body.isActive,
        createdAt: result.membership.createdAt.toISOString(),
        updatedAt: result.membership.updatedAt.toISOString(),
        merchantId: scoped.merchant.merchantId,
        roleKey: targetRoleKey,
        branchScopeMode,
        branchIds: body.branchIds ?? [],
        permissions: (Array.isArray(roleRow.permissionsJson)
          ? roleRow.permissionsJson
          : []) as Domain1Permission[]
      }
    });
  });

  fastify.patch<{ Params: { userId: string } }>(
    '/api/staff/users/:userId',
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.team.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      const userId = parseStaffUserId(request.params.userId);
      const body = parseBody(updateStaffUserSchema, request.body);

      if (
        userId === scoped.staff.staffUserId &&
        (body.isActive === false || body.role === 'staff')
      ) {
        throw badRequest(
          'CANNOT_SELF_DEMOTE_OR_DISABLE',
          'You cannot deactivate or demote your own admin account.'
        );
      }

      const [membership] = await db
        .select()
        .from(merchantMemberships)
        .where(
          and(
            eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
            eq(merchantMemberships.authUserId, userId)
          )
        )
        .limit(1);

      if (!membership) {
        throw notFound('STAFF_USER_NOT_FOUND', 'Staff account not found for this merchant.');
      }

      const isSelfTarget = userId === scoped.staff.staffUserId;
      if (!isSelfTarget) {
        await assertActorCanManageMembershipScope(db, scoped.access, membership);
      }

      const [currentRole] = membership.roleId
        ? await db
            .select()
            .from(merchantRoles)
            .where(eq(merchantRoles.id, membership.roleId))
            .limit(1)
        : [undefined];

      let nextRoleId = membership.roleId;
      let nextRoleKey: string | undefined = currentRole?.roleKey;
      let nextRolePermissions: unknown[] | undefined = Array.isArray(currentRole?.permissionsJson)
        ? currentRole.permissionsJson
        : undefined;
      if (body.roleKey || body.role) {
        const keyToFind = body.roleKey ?? (body.role === 'admin' ? 'merchant_owner' : 'barista');
        const [r] = await db
          .select()
          .from(merchantRoles)
          .where(
            and(
              eq(merchantRoles.merchantId, scoped.merchant.merchantId),
              eq(merchantRoles.roleKey, keyToFind)
            )
          )
          .limit(1);
        if (!r) {
          throw badRequest('INVALID_MERCHANT_ROLE', `Unknown role "${keyToFind}".`);
        }
        nextRoleId = r.id;
        nextRoleKey = r.roleKey;
        nextRolePermissions = Array.isArray(r.permissionsJson) ? r.permissionsJson : [];
      }

      const roleChanged = nextRoleId !== membership.roleId;
      const branchScopeExpanding =
        body.branchScopeMode === 'all_branches' &&
        membership.branchScopeMode === 'selected_branches';

      assertCanManageRoleAssignment(scoped.access, {
        targetRoleKey: currentRole?.roleKey,
        targetRolePermissions: Array.isArray(currentRole?.permissionsJson)
          ? currentRole.permissionsJson
          : undefined,
        nextRoleKey,
        nextRolePermissions: nextRolePermissions as string[] | undefined,
        isSelfTarget,
        roleChanged,
        branchScopeExpanding
      });

      const nextScopeMode = (body.branchScopeMode ??
        membership.branchScopeMode) as BranchScopeMode;
      await assertValidBranchAssignments(db, scoped.access, nextScopeMode, body.branchIds);

      if (
        currentRole?.roleKey === 'merchant_owner' &&
        (body.isActive === false || (roleChanged && nextRoleKey !== 'merchant_owner'))
      ) {
        const otherOwners = await db
          .select({ id: merchantMemberships.id })
          .from(merchantMemberships)
          .where(
            and(
              eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
              eq(merchantMemberships.roleId, currentRole.id),
              eq(merchantMemberships.isActive, true),
              ne(merchantMemberships.id, membership.id)
            )
          );
        if (otherOwners.length === 0) {
          throw conflict(
            'LAST_OWNER_REQUIRED',
            'At least one active merchant owner must remain assigned.'
          );
        }
      }

      const passwordHash = body.password
        ? await hashBetterAuthPassword(betterAuth, body.password)
        : undefined;
      const resolvedAvatarUrl =
        body.avatarUrl !== undefined && !isInlineImageProxyUrl(body.avatarUrl)
          ? await resolveAvatarImagePath(env, {
              userId,
              avatarUrl: body.avatarUrl,
              skipUpload: env.NODE_ENV === 'test'
            })
          : undefined;
      const now = new Date();

      const updated = await db.transaction(async (tx) => {
        const [updatedMembership] = await tx
          .update(merchantMemberships)
          .set({
            ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
            roleId: nextRoleId,
            ...(body.branchScopeMode !== undefined
              ? { branchScopeMode: body.branchScopeMode }
              : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            updatedAt: now
          })
          .where(eq(merchantMemberships.id, membership.id))
          .returning();

        if (body.branchIds !== undefined) {
          await tx
            .delete(membershipBranchScopes)
            .where(eq(membershipBranchScopes.membershipId, membership.id));
          if (body.branchIds.length > 0) {
            await tx.insert(membershipBranchScopes).values(
              body.branchIds.map((branchId) => ({
                membershipId: membership.id,
                branchId
              }))
            );
          }
        }

        const [updatedUser] = await tx
          .update(authUsers)
          .set({
            ...(body.displayName !== undefined ? { name: body.displayName } : {}),
            ...(resolvedAvatarUrl !== undefined ? { image: resolvedAvatarUrl } : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
            ...(body.isActive !== undefined
              ? {
                  banned: !body.isActive,
                  banReason: body.isActive ? null : 'Deactivated by administrator'
                }
              : {}),
            updatedAt: now
          })
          .where(eq(authUsers.id, userId))
          .returning();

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

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'merchant.member.updated',
          targetType: 'merchant_membership',
          targetId: membership.id,
          metadata: { userId, roleKey: nextRoleKey, isActive: body.isActive }
        });

        return { updatedMembership: updatedMembership!, updatedUser: updatedUser! };
      });

      if (body.isActive === false || body.password !== undefined || body.role !== undefined) {
        await deleteBetterAuthSessionsForUser(db, userId);
      }

      return {
        user: {
          id: updated.updatedUser.id,
          email: updated.updatedMembership.email,
          displayName: updated.updatedMembership.displayName,
          avatarUrl: toCacheableImageUrl(
            updated.updatedUser.image ?? null,
            'staff-avatar',
            updated.updatedUser.id,
            updated.updatedUser.updatedAt
          ),
          role: updated.updatedUser.role as StaffRole,
          isActive: updated.updatedMembership.isActive,
          createdAt: updated.updatedMembership.createdAt.toISOString(),
          updatedAt: updated.updatedMembership.updatedAt.toISOString(),
          merchantId: scoped.merchant.merchantId,
          roleKey: nextRoleKey
        }
      };
    }
  );

  fastify.get<{
    Querystring: { search?: string; platform?: string; limit?: string; offset?: string };
  }>('/api/staff/customers', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'customers.read'
    });
    if (!scoped) return;
    const query = parseBody(adminCustomersQuerySchema, request.query ?? {});
    return listAdminCustomers(db, {
      ...query,
      merchantId: scoped.merchant.merchantId
    });
  });

  fastify.get<{ Params: { customerId: string } }>(
    '/api/staff/customers/:customerId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'customers.read'
      });
      if (!scoped) return;
      const customerId = parseUuid(request.params.customerId, 'customerId');

      const [user, customerOrders] = await Promise.all([
        getAdminCustomerById(db, customerId, scoped.merchant.merchantId),
        loadOrdersDtos(db, {
          merchantId: scoped.merchant.merchantId,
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

  fastify.get<{
    Querystring: {
      action?: string;
      targetType?: string;
      actorType?: string;
      search?: string;
      page?: string;
      limit?: string;
    };
  }>('/api/staff/audit-logs', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'audit.read',
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    reply.header('Cache-Control', 'private, no-store');

    const branchScopedFilter =
      scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds.length > 0
          ? or(isNull(auditLogs.branchId), inArray(auditLogs.branchId, scoped.access.allowedBranchIds))
          : isNull(auditLogs.branchId)
        : undefined;

    const actionFilter = request.query.action?.trim() || '';
    const targetTypeFilter = request.query.targetType?.trim() || '';
    const actorTypeFilter = request.query.actorType?.trim() || '';
    const searchFilter = request.query.search?.trim() || '';

    const parsedPage = Number.parseInt(request.query.page ?? '1', 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const parsedLimit = Number.parseInt(request.query.limit ?? '30', 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 30;
    const offset = (page - 1) * limit;

    const baseScopeWhere = and(eq(auditLogs.merchantId, scoped.merchant.merchantId), branchScopedFilter);

    const searchPattern = searchFilter ? `%${searchFilter}%` : null;
    const filteredWhere = and(
      baseScopeWhere,
      actionFilter ? eq(auditLogs.action, actionFilter) : undefined,
      targetTypeFilter ? eq(auditLogs.targetType, targetTypeFilter) : undefined,
      actorTypeFilter ? eq(auditLogs.actorType, actorTypeFilter) : undefined,
      searchPattern
        ? or(
            ilike(auditLogs.action, searchPattern),
            ilike(auditLogs.targetType, searchPattern),
            ilike(auditLogs.targetId, searchPattern),
            ilike(authUsers.email, searchPattern),
            ilike(authUsers.name, searchPattern),
            sql`CAST(${auditLogs.metadataJson} AS text) ILIKE ${searchPattern}`
          )
        : undefined
    );

    const [rows, countRows, distinctActionsRows, distinctTargetsRows] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          merchantId: auditLogs.merchantId,
          branchId: auditLogs.branchId,
          branchName: pickupLocations.name,
          actorUserId: auditLogs.actorUserId,
          actorEmail: authUsers.email,
          actorName: authUsers.name,
          actorType: auditLogs.actorType,
          action: auditLogs.action,
          targetType: auditLogs.targetType,
          targetId: auditLogs.targetId,
          metadataJson: auditLogs.metadataJson,
          createdAt: auditLogs.createdAt
        })
        .from(auditLogs)
        .leftJoin(authUsers, eq(auditLogs.actorUserId, authUsers.id))
        .leftJoin(pickupLocations, eq(auditLogs.branchId, pickupLocations.id))
        .where(filteredWhere)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(auditLogs)
        .leftJoin(authUsers, eq(auditLogs.actorUserId, authUsers.id))
        .where(filteredWhere),
      db
        .selectDistinct({ action: auditLogs.action })
        .from(auditLogs)
        .where(baseScopeWhere)
        .orderBy(asc(auditLogs.action))
        .limit(100),
      db
        .selectDistinct({ targetType: auditLogs.targetType })
        .from(auditLogs)
        .where(baseScopeWhere)
        .orderBy(asc(auditLogs.targetType))
        .limit(100)
    ]);

    const total = countRows[0]?.count ?? 0;

    return {
      logs: rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        branchName: r.branchName ?? null,
        actorUserId: r.actorUserId,
        actorEmail: r.actorEmail ?? null,
        actorName: r.actorName ?? null,
        actorType: r.actorType,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: r.metadataJson ?? {},
        createdAt: r.createdAt.toISOString()
      })),
      total,
      page,
      limit,
      hasMore: offset + rows.length < total,
      availableActions: distinctActionsRows.map((r) => r.action),
      availableTargetTypes: distinctTargetsRows.map((r) => r.targetType)
    };
  });

  fastify.get('/api/staff/notifications', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['notifications.read', 'orders.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const rows = await db
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.merchantId, scoped.merchant.merchantId))
      .orderBy(desc(notificationDeliveries.createdAt))
      .limit(100);

    return {
      deliveries: rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        orderId: r.orderId,
        customerId: r.customerId,
        channel: r.channel,
        jobKind: r.jobKind,
        targetStatus: r.targetStatus,
        templateKey: r.templateKey,
        locale: r.locale,
        status: r.status,
        providerStatus: r.providerStatus,
        attemptCount: r.attemptCount,
        maxAttempts: r.maxAttempts,
        lastError: r.lastError,
        availableAt: r.availableAt ? r.availableAt.toISOString() : null,
        sentAt: r.sentAt ? r.sentAt.toISOString() : null,
        failedPermanentlyAt: r.failedPermanentlyAt ? r.failedPermanentlyAt.toISOString() : null,
        createdAt: r.createdAt.toISOString()
      }))
    };
  });

  fastify.post<{ Params: { deliveryId: string } }>(
    '/api/staff/notifications/:deliveryId/retry',
    async (request, reply) => {
      const deliveryId = parseUuid(request.params.deliveryId, 'deliveryId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.cancel', 'merchant.settings.write'],
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const now = new Date();
      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(notificationDeliveries)
          .where(
            and(
              eq(notificationDeliveries.id, deliveryId),
              eq(notificationDeliveries.merchantId, scoped.merchant.merchantId)
            )
          )
          .for('update')
          .limit(1);

        if (!existing) {
          throw notFound('NOTIFICATION_NOT_FOUND', 'Notification delivery record not found.');
        }

        if (
          existing.status !== 'dead_letter' &&
          existing.status !== 'failed' &&
          existing.status !== 'pending'
        ) {
          throw conflict(
            'NOTIFICATION_NOT_RETRYABLE',
            `Notification delivery in status "${existing.status}" cannot be manually requeued.`
          );
        }

        const [requeued] = await tx
          .update(notificationDeliveries)
          .set({
            status: 'pending',
            attemptCount: 0,
            availableAt: now,
            lockedAt: null,
            lockedBy: null,
            leaseExpiresAt: null,
            lastError: null,
            providerStatus: 'operator_requeued',
            failedPermanentlyAt: null,
            updatedAt: now
          })
          .where(eq(notificationDeliveries.id, existing.id))
          .returning();

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'notification.job.requeued',
          targetType: 'notification_delivery',
          targetId: existing.id,
          metadata: {
            channel: existing.channel,
            jobKind: existing.jobKind,
            previousStatus: existing.status
          }
        });

        return requeued!;
      });

      return {
        delivery: {
          id: updated.id,
          orderId: updated.orderId,
          channel: updated.channel,
          jobKind: updated.jobKind,
          status: updated.status,
          attemptCount: updated.attemptCount,
          availableAt: updated.availableAt.toISOString(),
          providerStatus: updated.providerStatus
        }
      };
    }
  );

  fastify.get('/api/staff/ops/diagnostics', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['notifications.read', 'orders.read', 'reports.revenue.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    return getOperationalDiagnosticsSummary(db, {
      merchantId: scoped.merchant.merchantId,
      rateLimitStore: effectiveRateLimitStore
    });
  });

  fastify.post('/api/internal/cron/process-notifications', async (request) => {
    const autoSecrets = await resolveRuntimeAutomationSecrets(integrationResolver, env);
    const expectedSecret = autoSecrets.cronSecret;
    if (!expectedSecret) {
      throw conflict(
        'CRON_SECRET_NOT_CONFIGURED',
        'CRON_SECRET is not configured for notification worker cron execution.'
      );
    }
    const authHeader =
      typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken =
      typeof request.headers['x-cron-secret'] === 'string'
        ? request.headers['x-cron-secret'].trim()
        : '';
    const provided = bearerToken || headerToken;
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      !provided ||
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw unauthorized('INVALID_CRON_SECRET', 'Invalid or missing cron authorization secret.');
    }

    const q = (request.query ?? {}) as { batchSize?: string; maxRounds?: string };
    const b = (request.body ?? {}) as { batchSize?: number; maxRounds?: number };
    const rawBatch = b.batchSize ?? (q.batchSize !== undefined ? Number(q.batchSize) : undefined);
    const rawRounds = b.maxRounds ?? (q.maxRounds !== undefined ? Number(q.maxRounds) : undefined);
    const batchSize = Math.min(Math.max(1, Number.isFinite(rawBatch) ? Number(rawBatch) : 25), 100);
    const maxRounds = Math.min(Math.max(1, Number.isFinite(rawRounds) ? Number(rawRounds) : 5), 20);

    const summary = await recordSchedulerRun(db, 'notification_worker', async () => {
      const drained = await drainNotificationOutbox(
        db,
        {
          telegramNotifier,
          emailSender,
          appBaseUrl,
          logger: fastify.log
        },
        { batchSize, maxRounds }
      );
      return {
        ...drained,
        processedCount: drained.sentCount + drained.skippedStaleCount
      };
    });

    return {
      ok: true,
      ...summary
    };
  });
}
