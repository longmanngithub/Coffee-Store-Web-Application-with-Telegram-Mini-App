import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createOrderRefundSchema,
  evaluateOrderCancellationPolicy,
  modifyOrderExceptionSchema,
  resolveOrderExceptionSchema,
  stageCancelOrderSchema,
  triggerBranchDisruptionSchema,
  verifyOrderRefundSchema,
  type OrderPreparationStatus,
  type OrderStatus
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { paymentVerifications } from '../../db/platformTenancySchema.js';
import {
  branchCapacityConfigs,
  kdsOrderItemTickets,
  orderExceptions,
  orderPickupCredentials,
  orderRefunds,
  posCashMovements,
  posRegisterSessions
} from '../../db/operationsPosSchema.js';
import {
  orderItems,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff, type ResolvedMerchantAccess } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  clawbackOrderLoyaltyOnRefund,
  settleOrderLoyaltyAndPassOnCancellation
} from '../loyalty/service.js';
import { cancelDeliveryArtifactsForOrder } from '../delivery/dispatchService.js';
import { ensureOrderReceiptSnapshot } from '../orders/operations.js';
import { loadOrderDtoById } from '../orders/queries.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import {
  enqueueOrderIssueAlertNotifications,
  enqueueOrderStatusNotifications
} from '../notifications/orderNotificationOutbox.js';

function isManagerOrCorrectionAuthorized(access: ResolvedMerchantAccess): boolean {
  return evaluateOrderCancellationPolicy({
    status: 'paid',
    roleKey: access.roleKey,
    permissions: access.permissions
  }).isManagerAuthorized;
}

export interface StageGatedCancellationParams {
  scoped: {
    merchant: { merchantId: string };
    staff: { staffUserId: string; displayName: string };
    access: ResolvedMerchantAccess;
  };
  orderId: string;
  reason: string;
  requestApprovalOnly?: boolean;
  expectedVersion?: number;
  realtimeHub?: OrderRealtimeHub;
  telegramNotifier: TelegramNotifier;
  emailSender?: EmailSender;
  appBaseUrl?: string;
}

export async function executeStageGatedOrderCancellation(
  db: AppDb,
  params: StageGatedCancellationParams
) {
  const { scoped, orderId, reason, requestApprovalOnly, expectedVersion } = params;
  const now = new Date();

  const txResult = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
      .for('update')
      .limit(1);

    if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    if (
      expectedVersion !== undefined &&
      expectedVersion !== existing.version &&
      !(existing.status === 'canceled' && expectedVersion < existing.version)
    ) {
      throw conflict(
        'CONCURRENT_MODIFICATION',
        'Order status was updated by someone else. Please refresh.'
      );
    }

    if (existing.status === 'canceled' && expectedVersion !== undefined && expectedVersion < existing.version) {
      return { idempotentReplay: true as const, approvalPending: false, needsRefund: false };
    }

    if (existing.status === 'completed' || existing.status === 'canceled') {
      throw conflict(
        'ORDER_CANNOT_BE_CANCELED',
        `Order ${existing.orderNumber} is already ${existing.status}.`
      );
    }

    const policy = evaluateOrderCancellationPolicy({
      status: existing.status as OrderStatus,
      preparationStatus: existing.preparationStatus as OrderPreparationStatus,
      roleKey: scoped.access.roleKey,
      permissions: scoped.access.permissions
    });

    if (!policy.canCancelDirectly) {
      if (!requestApprovalOnly) {
        throw forbidden(
          'MANAGER_APPROVAL_REQUIRED',
          `Canceling an order in ${existing.status} requires manager approval.`
        );
      }

      await tx
        .update(orders)
        .set({
          exceptionStatus: 'cancel_requested',
          updatedAt: now
        })
        .where(eq(orders.id, orderId));

      await tx.insert(orderExceptions).values({
        merchantId: scoped.merchant.merchantId,
        orderId,
        branchId: existing.pickupLocationId,
        exceptionType: 'cancellation',
        stageAtException: existing.status,
        status: 'open',
        reason,
        detailsJson: { requestedCancel: true },
        requiresManagerApproval: true,
        requestedByUserId: scoped.staff.staffUserId
      });

      await tx.insert(orderStatusEvents).values({
        merchantId: scoped.merchant.merchantId,
        orderId,
        fromStatus: existing.status,
        toStatus: existing.status,
        actorType: 'staff',
        actorId: scoped.staff.staffUserId,
        note: `Cancellation requested (awaiting manager approval): ${reason}`
      });

      return { idempotentReplay: false as const, approvalPending: true, needsRefund: false, existing };
    }

    const priorRefunds = await tx
      .select({ amountCents: orderRefunds.amountCents, status: orderRefunds.status })
      .from(orderRefunds)
      .where(eq(orderRefunds.orderId, orderId));
    const completedRefundCents = priorRefunds
      .filter((r) => r.status === 'completed')
      .reduce((s, r) => s + r.amountCents, 0);
    const remainingVerifiedCents = Math.max(0, existing.totalCents - completedRefundCents);

    const needsRefund =
      existing.paymentClassification === 'real_external' &&
      existing.verificationStatus === 'staff_verified' &&
      remainingVerifiedCents > 0;

    await tx
      .update(orders)
      .set({
        status: 'canceled',
        preparationStatus: 'canceled',
        cancelReason: reason,
        exceptionStatus: needsRefund ? 'refund_pending' : 'resolved',
        version: existing.version + 1,
        updatedAt: now
      })
      .where(eq(orders.id, orderId));

    await tx
      .update(kdsOrderItemTickets)
      .set({ status: 'canceled', updatedAt: now })
      .where(eq(kdsOrderItemTickets.orderId, orderId));

    await tx
      .update(orderPickupCredentials)
      .set({ status: 'expired', updatedAt: now })
      .where(
        and(
          eq(orderPickupCredentials.orderId, orderId),
          inArray(orderPickupCredentials.status, ['active', 'acknowledged'])
        )
      );

    if (existing.fulfillmentMode === 'delivery') {
      await cancelDeliveryArtifactsForOrder(tx, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        targetAssignmentStatus: 'canceled',
        now
      });
    }

    await syncOrderBranchStockLifecycle(tx, {
      merchantId: scoped.merchant.merchantId,
      orderId,
      phase: policy.inPreparationOrReady ? 'waste_in_prep' : 'release_all',
      actorUserId: scoped.staff.staffUserId
    });

    await settleOrderLoyaltyAndPassOnCancellation(tx, {
      merchantId: scoped.merchant.merchantId,
      orderId,
      actorUserId: scoped.staff.staffUserId,
      reason,
      inPreparationOrReady: policy.inPreparationOrReady,
      now
    });

    await tx.insert(orderExceptions).values({
      merchantId: scoped.merchant.merchantId,
      orderId,
      branchId: existing.pickupLocationId,
      exceptionType: 'cancellation',
      stageAtException: existing.status,
      status: needsRefund ? 'open' : 'resolved',
      reason,
      detailsJson: { needsRefund },
      requiresManagerApproval: policy.requiresManagerApproval,
      requestedByUserId: scoped.staff.staffUserId,
      approvedByUserId: scoped.staff.staffUserId,
      resolvedAt: needsRefund ? null : now,
      customerNotifiedAt: now
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: scoped.merchant.merchantId,
      orderId,
      fromStatus: existing.status,
      toStatus: 'canceled',
      actorType: 'staff',
      actorId: scoped.staff.staffUserId,
      note: `Canceled at ${existing.status}: ${reason}`
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: scoped.merchant.merchantId,
      branchId: existing.pickupLocationId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'order.exception.canceled',
      targetType: 'order',
      targetId: orderId,
      metadata: { stage: existing.status, reason, needsRefund }
    });

    await enqueueOrderStatusNotifications(tx, {
      merchantId: scoped.merchant.merchantId,
      orderId,
      status: 'canceled',
      dedupeKey: `order:${orderId}:exception-cancel:v${existing.version + 1}`,
      appBaseUrl: params.appBaseUrl
    });

    return { idempotentReplay: false as const, approvalPending: false, needsRefund, existing };
  });

  if (txResult.idempotentReplay) {
    const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
    return { order: fullOrder, approvalPending: false, needsRefund: false, idempotentReplay: true };
  }

  if (txResult.approvalPending) {
    const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
    return { order: fullOrder, approvalPending: true, needsRefund: false };
  }

  const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
  params.realtimeHub?.publishOrderEvent({
    type: 'order.updated',
    merchantId: scoped.merchant.merchantId,
    pickupLocationId: txResult.existing.pickupLocationId,
    orderId,
    orderNumber: txResult.existing.orderNumber,
    customerId: txResult.existing.customerId,
    status: 'canceled',
    updatedAt: now.toISOString()
  });
  if (txResult.existing.pickupLocationId) {
    params.realtimeHub?.publishBranchAvailability({
      merchantId: scoped.merchant.merchantId,
      branchId: txResult.existing.pickupLocationId,
      reason: 'order.canceled',
      updatedAt: now.toISOString()
    });
  }

  return { order: fullOrder, approvalPending: false, needsRefund: txResult.needsRefund };
}

export function registerOrderExceptionRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  telegramNotifier: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub,
  emailSender?: EmailSender,
  appBaseUrl?: string
): void {
  // 1. Order Modification (Manager approval required once preparation starts)
  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/modify',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.fulfill', 'orders.notes.write']
      });
      if (!scoped) return;
      const body = parseBody(modifyOrderExceptionSchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (existing.status === 'completed' || existing.status === 'canceled') {
        throw conflict(
          'ORDER_IMMUTABLE',
          `Order ${existing.orderNumber} is ${existing.status} and can no longer be modified.`
        );
      }

      const inPrepOrReady =
        existing.status === 'preparing' || existing.status === 'ready_for_pickup';
      if (inPrepOrReady && !isManagerOrCorrectionAuthorized(scoped.access)) {
        throw forbidden(
          'MANAGER_APPROVAL_REQUIRED',
          'Modifying an order after preparation has started requires branch manager approval.'
        );
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        if (body.pickupName !== undefined || body.contactPhone !== undefined) {
          await tx
            .update(orders)
            .set({
              ...(body.pickupName !== undefined ? { pickupName: body.pickupName } : {}),
              ...(body.contactPhone !== undefined ? { contactPhone: body.contactPhone } : {}),
              exceptionStatus: 'modified',
              version: existing.version + 1,
              updatedAt: now
            })
            .where(eq(orders.id, orderId));
        } else {
          await tx
            .update(orders)
            .set({
              exceptionStatus: 'modified',
              version: existing.version + 1,
              updatedAt: now
            })
            .where(eq(orders.id, orderId));
        }

        if (body.itemUpdates && body.itemUpdates.length > 0) {
          for (const upd of body.itemUpdates) {
            await tx
              .update(orderItems)
              .set({ specialInstructions: upd.specialInstructions ?? null })
              .where(
                and(eq(orderItems.id, upd.orderItemId), eq(orderItems.orderId, orderId))
              );
          }
        }

        await tx.insert(orderExceptions).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          branchId: existing.pickupLocationId,
          exceptionType: 'modification',
          stageAtException: existing.status,
          status: 'resolved',
          reason: body.reason,
          detailsJson: {
            pickupName: body.pickupName ?? null,
            contactPhone: body.contactPhone ?? null,
            itemUpdatesCount: body.itemUpdates?.length ?? 0
          },
          requiresManagerApproval: inPrepOrReady,
          requestedByUserId: scoped.staff.staffUserId,
          approvedByUserId: inPrepOrReady ? scoped.staff.staffUserId : null,
          resolvedAt: now,
          customerNotifiedAt: now
        });

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          fromStatus: existing.status,
          toStatus: existing.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note: `Order modified (${existing.status}): ${body.reason}`
        });

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: existing.pickupLocationId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'order.exception.modified',
          targetType: 'order',
          targetId: orderId,
          metadata: { reason: body.reason, stage: existing.status }
        });

        await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: `Update on order #${existing.orderNumber}: ${body.reason}`,
          dedupeKey: `order:${orderId}:exception-modified:${now.toISOString()}`,
          appBaseUrl
        });
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: existing.pickupLocationId,
        orderId,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: now.toISOString()
      });

      return { order: fullOrder };
    }
  );

  // 2. Stage-Gated Cancellation & Manager Approval Requests
  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/cancel',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.cancel', 'orders.fulfill']
      });
      if (!scoped) return;
      const body = parseBody(stageCancelOrderSchema, request.body);

      return executeStageGatedOrderCancellation(db, {
        scoped,
        orderId,
        reason: body.reason,
        requestApprovalOnly: body.requestApprovalOnly,
        expectedVersion: body.expectedVersion,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl
      });
    }
  );

  // 3. Verified Refunds & External Reversals
  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/refunds',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.correct', 'orders.cancel']
      });
      if (!scoped) return;
      const body = parseBody(createOrderRefundSchema, request.body);

      if (body.verifyImmediately && !scoped.access.permissions.has('payments.correct')) {
        throw forbidden('PERMISSION_DENIED', 'Verifying refunds requires payments.correct permission.');
      }

      const now = new Date();
      const txResult = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .for('update')
          .limit(1);

        if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
          throw notFound('ORDER_NOT_FOUND', 'Order not found.');
        }

        if (existing.paymentClassification === 'simulated_sandbox') {
          throw conflict(
            'SANDBOX_REFUND_ISOLATED',
            'Internal POS sandbox test orders cannot create real monetary refunds.'
          );
        }

        const existingRefunds = await tx
          .select()
          .from(orderRefunds)
          .where(eq(orderRefunds.orderId, orderId))
          .for('update');

        const deterministicRefundNumber = body.idempotencyKey
          ? `RF-${existing.orderNumber}-${createHash('sha256')
              .update(body.idempotencyKey)
              .digest('hex')
              .slice(0, 8)
              .toUpperCase()}`
          : `RF-${existing.orderNumber}-${randomUUID().slice(0, 6).toUpperCase()}`;

        const idempotentMatch = body.idempotencyKey
          ? existingRefunds.find(
              (r) => r.refundNumber === deterministicRefundNumber && r.status !== 'rejected'
            )
          : undefined;

        const [latestPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.orderId, orderId))
          .orderBy(desc(payments.createdAt))
          .limit(1);

        if (idempotentMatch) {
          if (idempotentMatch.status === 'pending_approval' && body.verifyImmediately) {
            const [completedMatch] = await tx
              .update(orderRefunds)
              .set({
                status: 'completed',
                approvedByUserId: scoped.staff.staffUserId,
                verifiedByUserId: scoped.staff.staffUserId,
                completedAt: now,
                updatedAt: now
              })
              .where(
                and(
                  eq(orderRefunds.id, idempotentMatch.id),
                  eq(orderRefunds.status, 'pending_approval')
                )
              )
              .returning();

            if (completedMatch) {
              await applyVerifiedRefundEffects(tx, {
                merchantId: scoped.merchant.merchantId,
                order: existing,
                latestPaymentId: latestPayment?.id ?? null,
                refund: completedMatch,
                actorUserId: scoped.staff.staffUserId,
                now
              });
              return { refund: completedMatch, idempotentReplay: true, statusCode: 200 as const };
            }
          }
          return { refund: idempotentMatch, idempotentReplay: true, statusCode: 200 as const };
        }

        if (existing.verificationStatus !== 'staff_verified') {
          throw conflict(
            'PAYMENT_NOT_VERIFIED_FOR_REFUND',
            'Only staff-verified real payments with remaining verified balance can be refunded.'
          );
        }

        const committedOrPendingCents = existingRefunds
          .filter((r) => r.status !== 'rejected')
          .reduce((s, r) => s + r.amountCents, 0);
        const remainingRefundableCents = Math.max(0, existing.totalCents - committedOrPendingCents);

        if (body.amountCents > remainingRefundableCents) {
          throw badRequest(
            'REFUND_EXCEEDS_ORDER_TOTAL',
            `Requested refund (${body.amountCents} cents) exceeds remaining refundable verified balance (${remainingRefundableCents} cents).`
          );
        }

        const isCompleted = Boolean(body.verifyImmediately);
        const [rf] = await tx
          .insert(orderRefunds)
          .values({
            merchantId: scoped.merchant.merchantId,
            orderId,
            paymentId: latestPayment?.id ?? null,
            refundNumber: deterministicRefundNumber,
            amountCents: body.amountCents,
            currency: existing.currency,
            refundMethod: body.refundMethod,
            classification: 'real_external',
            status: isCompleted ? 'completed' : 'pending_approval',
            externalReference: body.externalReference ?? null,
            reason: body.reason,
            requestedByUserId: scoped.staff.staffUserId,
            approvedByUserId: isCompleted ? scoped.staff.staffUserId : null,
            verifiedByUserId: isCompleted ? scoped.staff.staffUserId : null,
            completedAt: isCompleted ? now : null
          })
          .returning();

        if (isCompleted) {
          await applyVerifiedRefundEffects(tx, {
            merchantId: scoped.merchant.merchantId,
            order: existing,
            latestPaymentId: latestPayment?.id ?? null,
            refund: rf!,
            actorUserId: scoped.staff.staffUserId,
            now
          });
        } else {
          await tx
            .update(orders)
            .set({ exceptionStatus: 'refund_pending', updatedAt: now })
            .where(eq(orders.id, orderId));
        }

        return { refund: rf!, idempotentReplay: false, statusCode: 201 as const };
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      return reply
        .status(txResult.statusCode)
        .send({ refund: txResult.refund, order: fullOrder, idempotentReplay: txResult.idempotentReplay });
    }
  );

  fastify.post<{ Params: { orderId: string; refundId: string } }>(
    '/api/staff/orders/:orderId/refunds/:refundId/verify',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const refundId = parseUuid(request.params.refundId, 'refundId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.correct'
      });
      if (!scoped) return;
      const body = parseBody(verifyOrderRefundSchema, request.body ?? {});

      const now = new Date();
      const txResult = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .for('update')
          .limit(1);

        if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
          throw notFound('ORDER_NOT_FOUND', 'Order not found.');
        }

        const allOrderRefunds = await tx
          .select()
          .from(orderRefunds)
          .where(eq(orderRefunds.orderId, orderId))
          .for('update');

        const refundRow = allOrderRefunds.find((r) => r.id === refundId);
        if (!refundRow) {
          throw notFound('REFUND_NOT_FOUND', 'Refund record not found.');
        }

        if (refundRow.status === 'completed') {
          return { refund: refundRow, order: existing, idempotentReplay: true as const };
        }

        if (refundRow.status === 'rejected') {
          throw conflict('REFUND_REJECTED', 'Rejected refunds cannot be verified.');
        }

        const otherCompletedCents = allOrderRefunds
          .filter((r) => r.id !== refundRow.id && r.status === 'completed')
          .reduce((s, r) => s + r.amountCents, 0);

        if (otherCompletedCents + refundRow.amountCents > existing.totalCents) {
          throw badRequest(
            'REFUND_EXCEEDS_ORDER_TOTAL',
            `Verifying refund (${refundRow.amountCents} cents) exceeds remaining verified balance (${Math.max(0, existing.totalCents - otherCompletedCents)} cents).`
          );
        }

        const [rf] = await tx
          .update(orderRefunds)
          .set({
            status: 'completed',
            externalReference: body.externalReference ?? refundRow.externalReference,
            approvedByUserId: scoped.staff.staffUserId,
            verifiedByUserId: scoped.staff.staffUserId,
            completedAt: now,
            updatedAt: now
          })
          .where(and(eq(orderRefunds.id, refundRow.id), eq(orderRefunds.status, 'pending_approval')))
          .returning();

        if (!rf) {
          const [latest] = await tx
            .select()
            .from(orderRefunds)
            .where(eq(orderRefunds.id, refundRow.id))
            .limit(1);
          return { refund: latest ?? refundRow, order: existing, idempotentReplay: true as const };
        }

        await applyVerifiedRefundEffects(tx, {
          merchantId: scoped.merchant.merchantId,
          order: existing,
          latestPaymentId: refundRow.paymentId,
          refund: rf,
          actorUserId: scoped.staff.staffUserId,
          note: body.note,
          now
        });

        await enqueueOrderIssueAlertNotifications(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId,
          message: `Refund ${rf.refundNumber} processed for order #${existing.orderNumber}.`,
          dedupeKey: `order:${orderId}:refund:${rf.id}`,
          appBaseUrl
        });

        return { refund: rf, order: existing, idempotentReplay: false as const };
      });

      if (txResult.idempotentReplay) {
        const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
        return { refund: txResult.refund, order: fullOrder, idempotentReplay: true };
      }

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      return { refund: txResult.refund, order: fullOrder, idempotentReplay: false };
    }
  );

  // 4. Branch Disruption & Exception Resolution
  fastify.post<{ Params: { branchId: string } }>(
    '/api/staff/branches/:branchId/disruption',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'orders.cancel', 'orders.issue_alert'],
        branchId
      });
      if (!scoped) return;
      const body = parseBody(triggerBranchDisruptionSchema, request.body);

      const [branch] = await db
        .select()
        .from(pickupLocations)
        .where(
          and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, scoped.merchant.merchantId))
        )
        .limit(1);

      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
      }

      const now = new Date();
      const affectedOrderIds = await db.transaction(async (tx) => {
        await tx
          .insert(branchCapacityConfigs)
          .values({
            merchantId: scoped.merchant.merchantId,
            branchId,
            isPaused: body.pauseOrdering,
            pauseReason: body.reason,
            disruptionMode: body.disruptionMode,
            updatedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: branchCapacityConfigs.branchId,
            set: {
              isPaused: body.pauseOrdering,
              pauseReason: body.reason,
              disruptionMode: body.disruptionMode,
              updatedByUserId: scoped.staff.staffUserId,
              updatedAt: now
            }
          });

        const activeOrders = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.merchantId, scoped.merchant.merchantId),
              eq(orders.pickupLocationId, branchId),
              inArray(orders.status, ['paid', 'preparing', 'ready_for_pickup'])
            )
          );

        for (const ord of activeOrders) {
          await tx
            .update(orders)
            .set({ exceptionStatus: 'disruption_flagged', updatedAt: now })
            .where(eq(orders.id, ord.id));

          await tx.insert(orderExceptions).values({
            merchantId: scoped.merchant.merchantId,
            orderId: ord.id,
            branchId,
            exceptionType: 'branch_disruption',
            stageAtException: ord.status,
            status: 'open',
            reason: body.reason,
            detailsJson: { disruptionMode: body.disruptionMode },
            requiresManagerApproval: false,
            requestedByUserId: scoped.staff.staffUserId,
            customerNotifiedAt: body.notifyActiveCustomers ? now : null
          });

          await tx.insert(orderStatusEvents).values({
            merchantId: scoped.merchant.merchantId,
            orderId: ord.id,
            fromStatus: ord.status,
            toStatus: ord.status,
            actorType: 'staff',
            actorId: scoped.staff.staffUserId,
            note: `Branch disruption (${body.disruptionMode}): ${body.reason}`
          });
        }

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'branch.disruption.triggered',
          targetType: 'pickup_location',
          targetId: branchId,
          metadata: {
            disruptionMode: body.disruptionMode,
            pauseOrdering: body.pauseOrdering,
            reason: body.reason,
            affectedOrdersCount: activeOrders.length
          }
        });

        if (body.notifyActiveCustomers) {
          for (const activeOrd of activeOrders) {
            await enqueueOrderIssueAlertNotifications(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: activeOrd.id,
              message: `Store update for ${branch.name}: ${body.reason}`,
              dedupeKey: `order:${activeOrd.id}:disruption:${now.toISOString()}`,
              appBaseUrl
            });
          }
        }

        return activeOrders.map((o) => o.id);
      });

      return { ok: true, affectedOrdersCount: affectedOrderIds.length };
    }
  );

  fastify.post<{ Params: { orderId: string; exceptionId: string } }>(
    '/api/staff/orders/:orderId/exceptions/:exceptionId/resolve',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const exceptionId = parseUuid(request.params.exceptionId, 'exceptionId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.fulfill', 'orders.cancel', 'payments.correct']
      });
      if (!scoped) return;
      const body = parseBody(resolveOrderExceptionSchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        const [ex] = await tx
          .update(orderExceptions)
          .set({
            status: 'resolved',
            approvedByUserId: scoped.staff.staffUserId,
            resolvedAt: now,
            updatedAt: now
          })
          .where(and(eq(orderExceptions.id, exceptionId), eq(orderExceptions.orderId, orderId)))
          .returning();

        if (!ex) {
          throw notFound('EXCEPTION_NOT_FOUND', 'Order exception record not found.');
        }

        const remainingOpen = await tx
          .select({ id: orderExceptions.id })
          .from(orderExceptions)
          .where(and(eq(orderExceptions.orderId, orderId), eq(orderExceptions.status, 'open')));

        const pendingRefunds = await tx
          .select({ id: orderRefunds.id })
          .from(orderRefunds)
          .where(
            and(eq(orderRefunds.orderId, orderId), eq(orderRefunds.status, 'pending_approval'))
          );

        if (remainingOpen.length === 0 && pendingRefunds.length === 0) {
          await tx
            .update(orders)
            .set({ exceptionStatus: 'resolved', updatedAt: now })
            .where(eq(orders.id, orderId));
        }

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId,
          fromStatus: existing.status,
          toStatus: existing.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note: `Exception resolved: ${body.resolutionNote}`
        });
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      return { order: fullOrder };
    }
  );
}

async function applyVerifiedRefundEffects(
  tx: Pick<AppDb, 'select' | 'insert' | 'update' | 'delete' | 'execute'>,
  params: {
    merchantId: string;
    order: typeof orders.$inferSelect;
    latestPaymentId: string | null;
    refund: typeof orderRefunds.$inferSelect;
    actorUserId: string;
    note?: string;
    now: Date;
  }
) {
  const { merchantId, order, latestPaymentId, refund, actorUserId, note, now } = params;

  const allRefunds = await tx
    .select({
      id: orderRefunds.id,
      amountCents: orderRefunds.amountCents,
      status: orderRefunds.status
    })
    .from(orderRefunds)
    .where(eq(orderRefunds.orderId, order.id));

  const totalCompletedRefundsCents = allRefunds
    .filter((r) => r.status === 'completed' || r.id === refund.id)
    .reduce((sum, r) => sum + r.amountCents, 0);
  const hasPendingRefunds = allRefunds.some(
    (r) => r.id !== refund.id && r.status === 'pending_approval'
  );
  const isFullyRefunded = totalCompletedRefundsCents >= order.totalCents;

  await tx
    .update(orders)
    .set({
      // Preserve staff_verified on partial refunds so the remaining verified balance stays refundable
      verificationStatus: isFullyRefunded ? 'reversed' : 'staff_verified',
      exceptionStatus: hasPendingRefunds ? 'refund_pending' : 'refunded',
      verifiedByUserId: actorUserId,
      verifiedAt: now,
      updatedAt: now
    })
    .where(eq(orders.id, order.id));

  if (latestPaymentId) {
    await tx
      .update(payments)
      .set({
        verificationStatus: isFullyRefunded ? 'reversed' : 'staff_verified',
        status: isFullyRefunded ? 'canceled' : 'succeeded',
        verifiedByUserId: actorUserId,
        verifiedAt: now,
        updatedAt: now
      })
      .where(eq(payments.id, latestPaymentId));
  }

  await tx.insert(paymentVerifications).values({
    merchantId,
    orderId: order.id,
    paymentId: latestPaymentId,
    action: 'reverse',
    method:
      refund.refundMethod === 'cash'
        ? 'cash'
        : refund.refundMethod === 'cutluy_khqr'
          ? 'cutluy_khqr'
          : refund.refundMethod === 'stripe'
            ? 'stripe'
            : 'external_khqr',
    classification: 'real_external',
    verificationStatus: isFullyRefunded ? 'reversed' : 'staff_verified',
    amountCents: refund.amountCents,
    currency: refund.currency,
    externalReference: refund.externalReference ?? refund.refundNumber,
    note:
      note ??
      `${isFullyRefunded ? 'Verified full refund' : 'Verified partial refund'} ${refund.refundNumber}: ${refund.reason}`,
    actorUserId
  });

  if (refund.refundMethod === 'cash' && order.pickupLocationId) {
    const [existingCashMovement] = await tx
      .select({ id: posCashMovements.id })
      .from(posCashMovements)
      .where(eq(posCashMovements.refundId, refund.id))
      .limit(1);

    if (!existingCashMovement) {
      const [openReg] = await tx
        .select()
        .from(posRegisterSessions)
        .where(
          and(
            eq(posRegisterSessions.merchantId, merchantId),
            eq(posRegisterSessions.branchId, order.pickupLocationId),
            eq(posRegisterSessions.status, 'open')
          )
        )
        .orderBy(desc(posRegisterSessions.openedAt))
        .for('update')
        .limit(1);

      if (openReg) {
        await tx
          .insert(posCashMovements)
          .values({
            merchantId,
            sessionId: openReg.id,
            branchId: order.pickupLocationId,
            orderId: order.id,
            refundId: refund.id,
            movementType: 'cash_refund',
            amountCents: refund.amountCents,
            currency: refund.currency,
            reason: `Cash refund ${refund.refundNumber} (${order.orderNumber})`,
            actorUserId
          })
          .onConflictDoNothing();
      }
    }
  }

  await ensureOrderReceiptSnapshot(tx, {
    merchantId,
    orderId: order.id,
    documentType: 'credit_note',
    issuedByUserId: actorUserId
  });

  await clawbackOrderLoyaltyOnRefund(tx, {
    merchantId,
    order,
    refund,
    actorUserId,
    now
  });

  await tx
    .update(orderExceptions)
    .set({ status: 'resolved', approvedByUserId: actorUserId, resolvedAt: now, updatedAt: now })
    .where(and(eq(orderExceptions.orderId, order.id), eq(orderExceptions.status, 'open')));

  await tx.insert(orderStatusEvents).values({
    merchantId,
    orderId: order.id,
    fromStatus: order.status,
    toStatus: order.status,
    actorType: 'staff',
    actorId: actorUserId,
    note: `Verified refund ${refund.refundNumber} (${refund.refundMethod}, ${refund.amountCents} cents): ${refund.reason}`
  });

  await recordAuditLog(tx as unknown as AppDb, {
    merchantId,
    branchId: order.pickupLocationId,
    actorUserId,
    actorType: 'merchant_staff',
    action: 'order.refund.verified',
    targetType: 'order_refund',
    targetId: refund.id,
    metadata: {
      orderId: order.id,
      orderNumber: order.orderNumber,
      refundNumber: refund.refundNumber,
      amountCents: refund.amountCents,
      isFullyRefunded,
      totalCompletedRefundsCents,
      refundMethod: refund.refundMethod
    }
  });
}
