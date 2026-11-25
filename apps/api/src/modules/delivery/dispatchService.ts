import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type {
  DeliveryAssignmentDto,
  DeliveryAssignmentStatus,
  OrderStatus
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { merchantMemberships } from '../../db/platformTenancySchema.js';
import { kdsOrderItemTickets } from '../../db/operationsPosSchema.js';
import {
  deliveryAssignmentEvents,
  deliveryAssignments,
  deliveryHandoffCredentials,
  deliveryVehicles,
  driverProfiles
} from '../../db/deliveryLogisticsSchema.js';
import { orders, orderStatusEvents } from '../../db/schema.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { canAccessBranch, type ResolvedMerchantAccess } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  finalizePassAndLoyaltyForOrderMilestone,
  settleOrderLoyaltyAndPassOnCancellation
} from '../loyalty/service.js';
import { ensureOrderReceiptSnapshot } from '../orders/operations.js';
import type { DbOrTx } from '../orders/queries.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { NotifiableOrderStatus, TelegramNotifier } from '../telegram/notifier.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import { evaluateDriverEligibility } from './driverOpsService.js';
import {
  ACTIVE_TRACKABLE_STATUSES,
  deleteLocationsForAssignment,
  selectPrimaryTrackableAssignment
} from './owntracksIngest.js';
import { getOrDefaultMerchantDeliveryDefaults } from './quoteEngine.js';

type LockedAssignmentRow = typeof deliveryAssignments.$inferSelect;

function isTrackableAssignmentForDriver(
  row: LockedAssignmentRow,
  membershipId: string
): boolean {
  return (
    row.assignedMembershipId === membershipId &&
    ACTIVE_TRACKABLE_STATUSES.includes(row.status as (typeof ACTIVE_TRACKABLE_STATUSES)[number])
  );
}

/**
 * Locks candidate assignments across involved drivers in ascending UUID order (`id ASC`),
 * matching `ingestOwnTracksLocation` to keep primary-stop switches deadlock-free under concurrency.
 */
async function lockAssignmentsInCanonicalOrder(
  tx: DbOrTx,
  params: {
    merchantId: string;
    membershipIds: Array<string | null | undefined>;
    extraAssignmentId?: string;
    extraOrderId?: string;
  }
): Promise<LockedAssignmentRow[]> {
  const driverIds = Array.from(
    new Set(params.membershipIds.filter((id): id is string => Boolean(id)))
  );
  const driverActivePredicate =
    driverIds.length > 0
      ? and(
          eq(deliveryAssignments.merchantId, params.merchantId),
          inArray(deliveryAssignments.assignedMembershipId, driverIds),
          inArray(deliveryAssignments.status, [...ACTIVE_TRACKABLE_STATUSES])
        )
      : undefined;

  const extraPredicates = [
    ...(params.extraAssignmentId ? [eq(deliveryAssignments.id, params.extraAssignmentId)] : []),
    ...(params.extraOrderId ? [eq(deliveryAssignments.orderId, params.extraOrderId)] : []),
    ...(driverActivePredicate ? [driverActivePredicate] : [])
  ];
  if (extraPredicates.length === 0) return [];

  return tx
    .select()
    .from(deliveryAssignments)
    .where(and(eq(deliveryAssignments.merchantId, params.merchantId), or(...extraPredicates)))
    .orderBy(asc(deliveryAssignments.id))
    .for('update');
}

/**
 * Synchronizes `primaryTrackingStartedAt` for a driver's active assignments so a stop that
 * becomes (or re-becomes) primary receives a fresh cutoff timestamp and demoted stops reset cleanly.
 */
async function reconcileDriverPrimaryTrackingWindows(
  tx: DbOrTx,
  params: {
    merchantId: string;
    membershipId: string;
    prevPrimaryAssignmentId: string | null;
    forceResetAssignmentId?: string;
    now: Date;
  }
): Promise<void> {
  const activeJobs = await tx
    .select()
    .from(deliveryAssignments)
    .where(
      and(
        eq(deliveryAssignments.merchantId, params.merchantId),
        eq(deliveryAssignments.assignedMembershipId, params.membershipId),
        inArray(deliveryAssignments.status, [...ACTIVE_TRACKABLE_STATUSES])
      )
    )
    .orderBy(asc(deliveryAssignments.id))
    .for('update');

  const cutoffAt = new Date(Math.max(params.now.getTime(), Date.now()));
  const nextPrimary = selectPrimaryTrackableAssignment(activeJobs);
  if (params.prevPrimaryAssignmentId && params.prevPrimaryAssignmentId !== nextPrimary?.id) {
    await deleteLocationsForAssignment(tx, {
      merchantId: params.merchantId,
      assignmentId: params.prevPrimaryAssignmentId,
      membershipId: params.membershipId
    });
  }

  if (nextPrimary) {
    const becamePrimaryOrReset =
      nextPrimary.id !== params.prevPrimaryAssignmentId ||
      nextPrimary.id === params.forceResetAssignmentId;
    if (becamePrimaryOrReset && nextPrimary.primaryTrackingStartedAt?.getTime() !== cutoffAt.getTime()) {
      await tx
        .update(deliveryAssignments)
        .set({ primaryTrackingStartedAt: cutoffAt })
        .where(eq(deliveryAssignments.id, nextPrimary.id));
    }
  }

  const demotedIds = activeJobs
    .filter((a) => a.id !== nextPrimary?.id && a.primaryTrackingStartedAt !== null)
    .map((a) => a.id);
  if (demotedIds.length > 0) {
    await tx
      .update(deliveryAssignments)
      .set({ primaryTrackingStartedAt: null })
      .where(inArray(deliveryAssignments.id, demotedIds));
  }
}

function hashDeliveryPin(pin: string): string {
  return crypto.createHash('sha256').update(pin).digest('hex');
}

function pinDigestsEqual(candidatePin: string, storedHash: string): boolean {
  const candidateBuf = Buffer.from(hashDeliveryPin(candidatePin), 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (candidateBuf.length !== storedBuf.length || candidateBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

const MAX_PIN_FAILED_ATTEMPTS = 5;

function generateSixDigitPin(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export async function createPendingAssignmentForOrder(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    branchId: string;
    actorUserId?: string | null;
  }
) {
  const [existing] = await tx
    .select()
    .from(deliveryAssignments)
    .where(eq(deliveryAssignments.orderId, params.orderId))
    .orderBy(desc(deliveryAssignments.createdAt))
    .limit(1);

  if (existing) {
    return existing;
  }

  const [created] = await tx
    .insert(deliveryAssignments)
    .values({
      merchantId: params.merchantId,
      orderId: params.orderId,
      branchId: params.branchId,
      status: 'pending_dispatch',
      attemptNumber: 1
    })
    .returning();

  await tx
    .update(orders)
    .set({ deliveryStatus: 'pending_dispatch', updatedAt: new Date() })
    .where(eq(orders.id, params.orderId));

  await tx.insert(deliveryAssignmentEvents).values({
    merchantId: params.merchantId,
    assignmentId: created!.id,
    orderId: params.orderId,
    eventType: 'created',
    fromStatus: null,
    toStatus: 'pending_dispatch',
    actorUserId: params.actorUserId ?? null,
    note: 'Delivery order queued for branch dispatch'
  });

  return created!;
}

export async function issueDeliveryHandoffPin(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    assignmentId?: string | null;
    ttlMinutes?: number;
    supersedeExisting?: boolean;
  }
) {
  const defaults = await getOrDefaultMerchantDeliveryDefaults(tx, params.merchantId);
  const now = new Date();

  const existing = await tx
    .select()
    .from(deliveryHandoffCredentials)
    .where(eq(deliveryHandoffCredentials.orderId, params.orderId))
    .orderBy(desc(deliveryHandoffCredentials.createdAt));

  const active = existing.find((c) => c.status === 'active' && c.expiresAt > now);
  if (active && !params.supersedeExisting) {
    return active;
  }

  if (existing.length > 0) {
    await tx
      .update(deliveryHandoffCredentials)
      .set({ status: 'superseded', updatedAt: now })
      .where(
        and(
          eq(deliveryHandoffCredentials.orderId, params.orderId),
          eq(deliveryHandoffCredentials.status, 'active')
        )
      );
  }

  const pinCode = generateSixDigitPin();
  const expiresAt = new Date(
    now.getTime() + (params.ttlMinutes ?? defaults.pinExpiryMinutes) * 60_000
  );

  const [created] = await tx
    .insert(deliveryHandoffCredentials)
    .values({
      merchantId: params.merchantId,
      orderId: params.orderId,
      assignmentId: params.assignmentId ?? null,
      pinCode,
      pinHash: hashDeliveryPin(pinCode),
      status: 'active',
      expiresAt
    })
    .returning();

  return created!;
}

export async function assignOrReassignDriver(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    targetMembershipId: string;
    vehicleId?: string | null;
    note?: string;
    expectedVersion?: number;
    access: ResolvedMerchantAccess;
    actorUserId: string;
    realtimeHub?: OrderRealtimeHub;
    telegramNotifier?: TelegramNotifier;
    emailSender?: EmailSender;
    appBaseUrl?: string;
  }
) {
  const txResult = await db.transaction(async (tx) => {
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .for('update')
      .limit(1);

    if (!orderRow || !canAccessBranch(params.access, orderRow.pickupLocationId)) {
      throw notFound('ORDER_NOT_FOUND', 'Delivery order not found.');
    }
    if (orderRow.fulfillmentMode !== 'delivery' || !orderRow.pickupLocationId) {
      throw badRequest('NOT_A_DELIVERY_ORDER', 'Order is not a delivery order.');
    }
    if (orderRow.status === 'canceled' || orderRow.status === 'completed') {
      throw conflict('ORDER_CLOSED', `Order ${orderRow.orderNumber} is already ${orderRow.status}.`);
    }
    if (
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus !== 'staff_verified' &&
      !orderRow.isCod
    ) {
      throw conflict(
        'PAYMENT_VERIFICATION_REQUIRED',
        `Order ${orderRow.orderNumber} requires staff payment verification before driver dispatch.`
      );
    }

    const assignment = await createPendingAssignmentForOrder(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.actorUserId
    });

    const lockDriverIds = Array.from(
      new Set(
        [assignment.assignedMembershipId, params.targetMembershipId].filter((id): id is string =>
          Boolean(id)
        )
      )
    ).sort();

    // Lock driver profile row(s) first (canonical order) to serialize concurrent capacity & assignment checks
    if (lockDriverIds.length > 0) {
      await tx
        .select()
        .from(driverProfiles)
        .where(
          and(
            eq(driverProfiles.merchantId, params.merchantId),
            inArray(driverProfiles.membershipId, lockDriverIds)
          )
        )
        .orderBy(asc(driverProfiles.membershipId))
        .for('update');
    }

    const lockedRows = await lockAssignmentsInCanonicalOrder(tx, {
      merchantId: params.merchantId,
      membershipIds: lockDriverIds,
      extraAssignmentId: assignment.id
    });
    const now = new Date();
    const lockedAssignment = lockedRows.find((r) => r.id === assignment.id);

    if (!lockedAssignment) {
      throw notFound('ASSIGNMENT_NOT_FOUND', 'Delivery assignment not found.');
    }
    if (
      lockedAssignment.assignedMembershipId &&
      !lockDriverIds.includes(lockedAssignment.assignedMembershipId)
    ) {
      throw conflict('CONCURRENT_MODIFICATION', 'Dispatch assignment changed concurrently.');
    }
    if (
      params.expectedVersion !== undefined &&
      lockedAssignment.version !== params.expectedVersion
    ) {
      throw conflict('CONCURRENT_MODIFICATION', 'Dispatch assignment changed concurrently.');
    }
    if (
      !['pending_dispatch', 'assigned', 'redelivery_scheduled', 'failed_attempt'].includes(
        lockedAssignment.status
      )
    ) {
      throw conflict(
        'REASSIGNMENT_BLOCKED',
        `Cannot assign or reassign driver while assignment is ${lockedAssignment.status}.`
      );
    }

    const eligibility = await evaluateDriverEligibility(tx, {
      merchantId: params.merchantId,
      membershipId: params.targetMembershipId,
      branchId: orderRow.pickupLocationId,
      now
    });

    const isSameDriver = lockedAssignment.assignedMembershipId === params.targetMembershipId;
    if (!isSameDriver && !eligibility.eligible) {
      throw conflict(
        'DRIVER_INELIGIBLE',
        eligibility.reasons[0] ?? 'Selected driver is unavailable for this branch.',
        { reasons: eligibility.reasons }
      );
    }

    const resolvedVehicleId = params.vehicleId ?? eligibility.defaultVehicleId ?? null;
    const prevDriverId = lockedAssignment.assignedMembershipId;
    const isReassign = Boolean(prevDriverId && prevDriverId !== params.targetMembershipId);
    const prevPrimaryForPrev = prevDriverId
      ? selectPrimaryTrackableAssignment(
          lockedRows.filter((r) => isTrackableAssignmentForDriver(r, prevDriverId))
        )
      : null;
    const prevPrimaryForTarget = selectPrimaryTrackableAssignment(
      lockedRows.filter((r) => isTrackableAssignmentForDriver(r, params.targetMembershipId))
    );

    const [updatedAssignment] = await tx
      .update(deliveryAssignments)
      .set({
        assignedMembershipId: params.targetMembershipId,
        vehicleId: resolvedVehicleId,
        status: 'assigned',
        assignedAt: now,
        assignedByUserId: params.actorUserId,
        version: lockedAssignment.version + 1,
        updatedAt: now
      })
      .where(eq(deliveryAssignments.id, lockedAssignment.id))
      .returning();

    if (isReassign && prevDriverId) {
      await deleteLocationsForAssignment(tx, {
        merchantId: params.merchantId,
        assignmentId: lockedAssignment.id,
        membershipId: prevDriverId
      });
      await reconcileDriverPrimaryTrackingWindows(tx, {
        merchantId: params.merchantId,
        membershipId: prevDriverId,
        prevPrimaryAssignmentId: prevPrimaryForPrev?.id ?? null,
        now
      });
    }

    await reconcileDriverPrimaryTrackingWindows(tx, {
      merchantId: params.merchantId,
      membershipId: params.targetMembershipId,
      prevPrimaryAssignmentId: prevPrimaryForTarget?.id ?? null,
      forceResetAssignmentId: isSameDriver ? lockedAssignment.id : undefined,
      now
    });

    await tx
      .update(orders)
      .set({
        deliveryStatus: 'assigned',
        updatedAt: now
      })
      .where(eq(orders.id, orderRow.id));

    await tx.insert(deliveryAssignmentEvents).values({
      merchantId: params.merchantId,
      assignmentId: lockedAssignment.id,
      orderId: orderRow.id,
      eventType: isReassign ? 'reassigned' : 'assigned',
      fromStatus: lockedAssignment.status,
      toStatus: 'assigned',
      actorUserId: params.actorUserId,
      note: params.note ?? (isReassign ? 'Reassigned driver' : 'Assigned driver')
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: orderRow.status,
      toStatus: orderRow.status,
      actorType: 'staff',
      actorId: params.actorUserId,
      note: isReassign
        ? 'Delivery driver reassigned by branch dispatcher'
        : 'Delivery driver assigned by branch dispatcher'
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: isReassign ? 'delivery.assignment.reassigned' : 'delivery.assignment.assigned',
      targetType: 'delivery_assignment',
      targetId: lockedAssignment.id,
      metadata: {
        orderId: orderRow.id,
        orderNumber: orderRow.orderNumber,
        assignedMembershipId: params.targetMembershipId,
        previousMembershipId: prevDriverId
      }
    });

    return { orderRow, updatedAssignment: updatedAssignment!, updatedAt: now };
  });

  params.realtimeHub?.publishOrderEvent({
    type: 'order.updated',
    merchantId: params.merchantId,
    pickupLocationId: txResult.orderRow.pickupLocationId,
    orderId: txResult.orderRow.id,
    orderNumber: txResult.orderRow.orderNumber,
    customerId: txResult.orderRow.customerId,
    status: txResult.orderRow.status as OrderStatus,
    updatedAt: txResult.updatedAt.toISOString()
  });

  return txResult.updatedAssignment;
}

const DRIVER_PROGRESS_TRANSITIONS: Record<string, DeliveryAssignmentStatus[]> = {
  assigned: ['collected'],
  collected: ['en_route'],
  en_route: ['arrived']
};

export async function advanceAssignmentByDriver(
  db: AppDb,
  params: {
    merchantId: string;
    assignmentId: string;
    nextStatus: 'collected' | 'en_route' | 'arrived';
    driverMembershipId: string;
    actorUserId: string;
    note?: string;
    expectedVersion?: number;
    realtimeHub?: OrderRealtimeHub;
    telegramNotifier?: TelegramNotifier;
    emailSender?: EmailSender;
    appBaseUrl?: string;
  }
) {
  const txResult = await db.transaction(async (tx) => {
    const [assignmentPreview] = await tx
      .select({
        orderId: deliveryAssignments.orderId,
        assignedMembershipId: deliveryAssignments.assignedMembershipId
      })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.id, params.assignmentId),
          eq(deliveryAssignments.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (!assignmentPreview) {
      throw notFound('ASSIGNMENT_NOT_FOUND', 'Delivery assignment not found.');
    }

    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, assignmentPreview.orderId))
      .for('update')
      .limit(1);

    if (!orderRow || orderRow.status === 'canceled' || orderRow.status === 'completed') {
      throw conflict('ORDER_CLOSED', 'Order is no longer active.');
    }

    const lockedRows = await lockAssignmentsInCanonicalOrder(tx, {
      merchantId: params.merchantId,
      membershipIds: assignmentPreview.assignedMembershipId
        ? [assignmentPreview.assignedMembershipId]
        : [],
      extraAssignmentId: params.assignmentId
    });
    const assignment = lockedRows.find((r) => r.id === params.assignmentId);

    if (!assignment) {
      throw notFound('ASSIGNMENT_NOT_FOUND', 'Delivery assignment not found.');
    }
    if (assignment.assignedMembershipId !== params.driverMembershipId) {
      throw forbidden(
        'DRIVER_ASSIGNMENT_MISMATCH',
        'Only the currently assigned driver may update this delivery.'
      );
    }
    if (assignmentPreview.assignedMembershipId !== assignment.assignedMembershipId) {
      throw conflict('CONCURRENT_MODIFICATION', 'Delivery assignment changed concurrently.');
    }

    if (params.expectedVersion !== undefined && assignment.version !== params.expectedVersion) {
      throw conflict('CONCURRENT_MODIFICATION', 'Delivery assignment changed concurrently.');
    }

    if (assignment.status === params.nextStatus) {
      return { orderRow, assignment, idempotent: true as const };
    }

    const allowed = DRIVER_PROGRESS_TRANSITIONS[assignment.status] ?? [];
    if (!allowed.includes(params.nextStatus)) {
      throw conflict(
        'INVALID_DELIVERY_TRANSITION',
        `Cannot move delivery from ${assignment.status} to ${params.nextStatus}.`
      );
    }

    if (params.nextStatus === 'collected' && orderRow.status !== 'ready_for_pickup') {
      throw conflict(
        'ORDER_NOT_READY_FOR_COLLECTION',
        `Order ${orderRow.orderNumber} is still ${orderRow.status}; kitchen must mark it ready before driver collection.`
      );
    }

    const prevPrimary = selectPrimaryTrackableAssignment(
      lockedRows.filter((r) => isTrackableAssignmentForDriver(r, params.driverMembershipId))
    );
    const now = new Date();

    const timestamps: Partial<typeof deliveryAssignments.$inferInsert> = {};
    if (params.nextStatus === 'collected') timestamps.collectedAt = now;
    if (params.nextStatus === 'en_route') timestamps.enRouteAt = now;
    if (params.nextStatus === 'arrived') timestamps.arrivedAt = now;

    const [updated] = await tx
      .update(deliveryAssignments)
      .set({
        status: params.nextStatus,
        ...timestamps,
        version: assignment.version + 1,
        updatedAt: now
      })
      .where(eq(deliveryAssignments.id, assignment.id))
      .returning();

    await reconcileDriverPrimaryTrackingWindows(tx, {
      merchantId: params.merchantId,
      membershipId: params.driverMembershipId,
      prevPrimaryAssignmentId: prevPrimary?.id ?? null,
      now
    });

    const [reconciledUpdated] = await tx
      .select()
      .from(deliveryAssignments)
      .where(eq(deliveryAssignments.id, assignment.id))
      .limit(1);

    await tx
      .update(orders)
      .set({
        deliveryStatus: params.nextStatus,
        handoffStatus:
          params.nextStatus === 'collected' ? 'awaiting_verification' : orderRow.handoffStatus,
        updatedAt: now
      })
      .where(eq(orders.id, orderRow.id));

    await tx.insert(deliveryAssignmentEvents).values({
      merchantId: params.merchantId,
      assignmentId: assignment.id,
      orderId: orderRow.id,
      eventType: `status_${params.nextStatus}`,
      fromStatus: assignment.status,
      toStatus: params.nextStatus,
      actorUserId: params.actorUserId,
      note: params.note ?? `Driver marked ${params.nextStatus.replace('_', ' ')}`
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: orderRow.status,
      toStatus: orderRow.status,
      actorType: 'staff',
      actorId: params.actorUserId,
      note:
        params.nextStatus === 'collected'
          ? 'Driver collected order from branch'
          : params.nextStatus === 'en_route'
            ? 'Driver is en route to delivery address'
            : 'Driver arrived at delivery address'
    });

    if (params.nextStatus === 'collected') {
      await issueDeliveryHandoffPin(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        assignmentId: assignment.id
      });
    }

    return {
      orderRow,
      assignment: reconciledUpdated ?? updated!,
      idempotent: false as const,
      updatedAt: now
    };
  });

  if (!txResult.idempotent) {
    params.realtimeHub?.publishOrderEvent({
      type: 'order.updated',
      merchantId: params.merchantId,
      pickupLocationId: txResult.orderRow.pickupLocationId,
      orderId: txResult.orderRow.id,
      orderNumber: txResult.orderRow.orderNumber,
      customerId: txResult.orderRow.customerId,
      status: txResult.orderRow.status as OrderStatus,
      updatedAt: txResult.updatedAt.toISOString()
    });
  }

  return txResult.assignment;
}

export async function reissueDeliveryHandoffPin(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    reason?: string;
    ttlMinutes?: number;
    access: ResolvedMerchantAccess;
    actorUserId: string;
    realtimeHub?: OrderRealtimeHub;
    telegramNotifier?: TelegramNotifier;
    emailSender?: EmailSender;
    appBaseUrl?: string;
  }
): Promise<{
  orderId: string;
  orderNumber: string;
  credentialId: string;
  status: 'active';
  expiresAt: string;
}> {
  const txResult = await db.transaction(async (tx) => {
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .for('update')
      .limit(1);

    if (!orderRow || !canAccessBranch(params.access, orderRow.pickupLocationId)) {
      throw notFound('ORDER_NOT_FOUND', 'Delivery order not found.');
    }
    if (orderRow.fulfillmentMode !== 'delivery') {
      throw badRequest('NOT_A_DELIVERY_ORDER', 'Order is not a delivery order.');
    }
    if (orderRow.status === 'completed' || orderRow.status === 'canceled') {
      throw conflict('ORDER_CLOSED', `Order ${orderRow.orderNumber} is already ${orderRow.status}.`);
    }
    if (
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus !== 'staff_verified' &&
      !orderRow.isCod
    ) {
      throw conflict(
        'PAYMENT_VERIFICATION_REQUIRED',
        'Staff payment verification is required before reissuing a delivery PIN.'
      );
    }

    const [assignment] = await tx
      .select()
      .from(deliveryAssignments)
      .where(eq(deliveryAssignments.orderId, orderRow.id))
      .orderBy(desc(deliveryAssignments.createdAt))
      .for('update')
      .limit(1);

    // Lock existing credentials and supersede active, locked, or expired credentials
    await tx
      .select()
      .from(deliveryHandoffCredentials)
      .where(eq(deliveryHandoffCredentials.orderId, orderRow.id))
      .for('update');

    const now = new Date();
    await tx
      .update(deliveryHandoffCredentials)
      .set({ status: 'superseded', updatedAt: now })
      .where(
        and(
          eq(deliveryHandoffCredentials.orderId, orderRow.id),
          inArray(deliveryHandoffCredentials.status, ['active', 'locked', 'expired'])
        )
      );

    const defaults = await getOrDefaultMerchantDeliveryDefaults(tx, params.merchantId);
    const pinCode = generateSixDigitPin();
    const expiresAt = new Date(
      now.getTime() + (params.ttlMinutes ?? defaults.pinExpiryMinutes) * 60_000
    );

    const [created] = await tx
      .insert(deliveryHandoffCredentials)
      .values({
        merchantId: params.merchantId,
        orderId: orderRow.id,
        assignmentId: assignment?.id ?? null,
        pinCode,
        pinHash: hashDeliveryPin(pinCode),
        status: 'active',
        failedAttempts: 0,
        expiresAt
      })
      .returning();

    if (assignment) {
      await tx.insert(deliveryAssignmentEvents).values({
        merchantId: params.merchantId,
        assignmentId: assignment.id,
        orderId: orderRow.id,
        eventType: 'pin_reissued',
        fromStatus: assignment.status,
        toStatus: assignment.status,
        actorUserId: params.actorUserId,
        note: params.reason ?? 'Delivery handoff PIN reissued by branch dispatcher'
      });
    }

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: orderRow.status,
      toStatus: orderRow.status,
      actorType: 'staff',
      actorId: params.actorUserId,
      note: 'Delivery handoff PIN reissued to customer'
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'delivery.handoff.pin_reissued',
      targetType: 'order',
      targetId: orderRow.id,
      metadata: {
        orderNumber: orderRow.orderNumber,
        credentialId: created!.id,
        expiresAt: expiresAt.toISOString(),
        reason: params.reason ?? null
      }
    });

    if (orderRow.status !== 'pending_payment') {
      await enqueueOrderStatusNotifications(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        status: orderRow.status as NotifiableOrderStatus,
        dedupeKey: `order:${orderRow.id}:delivery-pin:${created!.id}`,
        appBaseUrl: params.appBaseUrl
      });
    }

    return {
      orderId: orderRow.id,
      orderNumber: orderRow.orderNumber,
      pickupLocationId: orderRow.pickupLocationId,
      customerId: orderRow.customerId,
      status: orderRow.status,
      credentialId: created!.id,
      expiresAt: expiresAt.toISOString(),
      updatedAt: now
    };
  });

  params.realtimeHub?.publishOrderEvent({
    type: 'order.updated',
    merchantId: params.merchantId,
    pickupLocationId: txResult.pickupLocationId,
    orderId: txResult.orderId,
    orderNumber: txResult.orderNumber,
    customerId: txResult.customerId,
    status: txResult.status as OrderStatus,
    updatedAt: txResult.updatedAt.toISOString()
  });

  return {
    orderId: txResult.orderId,
    orderNumber: txResult.orderNumber,
    credentialId: txResult.credentialId,
    status: 'active',
    expiresAt: txResult.expiresAt
  };
}

export async function completeDeliveryWithPin(
  db: AppDb,
  params: {
    merchantId: string;
    assignmentId: string;
    pinCode: string;
    driverMembershipId: string;
    actorUserId: string;
    note?: string;
    codCollectedConfirmed?: boolean;
    codCollectedAmountCents?: number;
    allowStagingLoyaltyRules?: boolean;
    realtimeHub?: OrderRealtimeHub;
    telegramNotifier?: TelegramNotifier;
    emailSender?: EmailSender;
    appBaseUrl?: string;
  }
) {
  const normalizedPin = params.pinCode.trim();

  type PinOutcome =
    | {
        ok: true;
        orderRow: typeof orders.$inferSelect;
        assignment: typeof deliveryAssignments.$inferSelect;
        handoffAt: Date;
      }
    | {
        ok: false;
        statusCode: number;
        code: string;
        message: string;
        details?: Record<string, unknown>;
      };

  const txOutcome: PinOutcome = await db.transaction(async (tx) => {
    const [assignmentPreview] = await tx
      .select({
        orderId: deliveryAssignments.orderId,
        assignedMembershipId: deliveryAssignments.assignedMembershipId
      })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.id, params.assignmentId),
          eq(deliveryAssignments.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (!assignmentPreview) {
      return { ok: false, statusCode: 404, code: 'ASSIGNMENT_NOT_FOUND', message: 'Delivery assignment not found.' };
    }

    // Lock order first -> deliveryAssignments (ORDER BY id ASC) -> deliveryHandoffCredentials to preserve global lock order
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, assignmentPreview.orderId))
      .for('update')
      .limit(1);

    if (!orderRow) {
      return { ok: false, statusCode: 404, code: 'ORDER_NOT_FOUND', message: 'Order not found.' };
    }

    const lockedRows = await lockAssignmentsInCanonicalOrder(tx, {
      merchantId: params.merchantId,
      membershipIds: assignmentPreview.assignedMembershipId
        ? [assignmentPreview.assignedMembershipId]
        : [],
      extraAssignmentId: params.assignmentId
    });
    const assignment = lockedRows.find((r) => r.id === params.assignmentId);

    if (!assignment) {
      return { ok: false, statusCode: 404, code: 'ASSIGNMENT_NOT_FOUND', message: 'Delivery assignment not found.' };
    }
    if (assignment.assignedMembershipId !== params.driverMembershipId) {
      return {
        ok: false,
        statusCode: 403,
        code: 'DRIVER_ASSIGNMENT_MISMATCH',
        message: 'Only the driver with the active assignment can complete delivery handoff.'
      };
    }
    if (assignmentPreview.assignedMembershipId !== assignment.assignedMembershipId) {
      return {
        ok: false,
        statusCode: 409,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Delivery assignment changed concurrently.'
      };
    }
    if (orderRow.status === 'completed' || assignment.status === 'delivered') {
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_PIN_ALREADY_USED',
        message: `Order ${orderRow.orderNumber} has already completed delivery handoff.`
      };
    }
    if (!['collected', 'en_route', 'arrived'].includes(assignment.status)) {
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_NOT_READY_FOR_HANDOFF',
        message: `Order must be collected/en route before PIN handoff (current: ${assignment.status}).`
      };
    }
    if (
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus !== 'staff_verified' &&
      !orderRow.isCod
    ) {
      return {
        ok: false,
        statusCode: 409,
        code: 'PAYMENT_VERIFICATION_REQUIRED',
        message: 'Staff payment verification is required before completing delivery handoff.'
      };
    }

    if (orderRow.isCod && !params.codCollectedConfirmed) {
      return {
        ok: false,
        statusCode: 400,
        code: 'COD_COLLECTION_NOT_CONFIRMED',
        message: `Confirm cash collection of $${((orderRow.codAmountCents || orderRow.totalCents) / 100).toFixed(2)} before completing this COD delivery.`
      };
    }

    const creds = await tx
      .select()
      .from(deliveryHandoffCredentials)
      .where(eq(deliveryHandoffCredentials.orderId, orderRow.id))
      .orderBy(desc(deliveryHandoffCredentials.createdAt))
      .for('update');

    // Capture transition/cutoff clock only AFTER acquiring order, assignments, and credential locks
    const now = new Date();

    const latestCred = creds[0];
    if (!latestCred) {
      return { ok: false, statusCode: 409, code: 'DELIVERY_PIN_MISSING', message: 'No active delivery PIN exists for this order.' };
    }
    if (latestCred.status === 'consumed') {
      return { ok: false, statusCode: 409, code: 'DELIVERY_PIN_ALREADY_USED', message: 'Delivery PIN has already been consumed.' };
    }
    if (latestCred.status === 'locked' || latestCred.failedAttempts >= MAX_PIN_FAILED_ATTEMPTS) {
      if (latestCred.status !== 'locked') {
        await tx
          .update(deliveryHandoffCredentials)
          .set({ status: 'locked', updatedAt: now })
          .where(eq(deliveryHandoffCredentials.id, latestCred.id));
      }
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_PIN_LOCKED',
        message: 'Too many invalid delivery PIN attempts. Dispatcher must reissue a PIN.'
      };
    }
    if (latestCred.status === 'expired' || latestCred.expiresAt <= now) {
      if (latestCred.status !== 'expired') {
        await tx
          .update(deliveryHandoffCredentials)
          .set({ status: 'expired', updatedAt: now })
          .where(eq(deliveryHandoffCredentials.id, latestCred.id));
      }
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_PIN_EXPIRED',
        message: 'Delivery PIN has expired. Dispatcher must reissue a fresh PIN.'
      };
    }
    if (latestCred.status !== 'active') {
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_PIN_MISSING',
        message: 'No active delivery PIN exists for this order.'
      };
    }

    const pinMatches = pinDigestsEqual(normalizedPin, latestCred.pinHash);
    if (!pinMatches) {
      const nextFailed = latestCred.failedAttempts + 1;
      const lockedNow = nextFailed >= MAX_PIN_FAILED_ATTEMPTS;
      await tx
        .update(deliveryHandoffCredentials)
        .set({
          failedAttempts: nextFailed,
          status: lockedNow ? 'locked' : 'active',
          updatedAt: now
        })
        .where(eq(deliveryHandoffCredentials.id, latestCred.id));

      await tx.insert(deliveryAssignmentEvents).values({
        merchantId: params.merchantId,
        assignmentId: assignment.id,
        orderId: orderRow.id,
        eventType: lockedNow ? 'pin_locked' : 'pin_failed_attempt',
        fromStatus: assignment.status,
        toStatus: assignment.status,
        actorUserId: params.actorUserId,
        note: `Invalid delivery PIN attempt (${nextFailed}/${MAX_PIN_FAILED_ATTEMPTS})`
      });

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: params.merchantId,
        branchId: orderRow.pickupLocationId,
        actorUserId: params.actorUserId,
        actorType: 'merchant_staff',
        action: lockedNow ? 'delivery.handoff.pin_locked' : 'delivery.handoff.pin_failed',
        targetType: 'order',
        targetId: orderRow.id,
        metadata: {
          orderNumber: orderRow.orderNumber,
          assignmentId: assignment.id,
          failedAttempts: nextFailed
        }
      });

      // Return error descriptor so transaction commits the incremented counter and lockout state!
      return lockedNow
        ? {
            ok: false,
            statusCode: 409,
            code: 'DELIVERY_PIN_LOCKED',
            message: 'Delivery PIN locked after 5 incorrect attempts. Dispatcher must reissue a fresh PIN.',
            details: { failedAttempts: nextFailed }
          }
        : {
            ok: false,
            statusCode: 400,
            code: 'INVALID_DELIVERY_PIN',
            message: 'The 6-digit delivery PIN does not match.',
            details: {
              failedAttempts: nextFailed,
              attemptsRemaining: MAX_PIN_FAILED_ATTEMPTS - nextFailed
            }
          };
    }

    const [consumedCred] = await tx
      .update(deliveryHandoffCredentials)
      .set({
        status: 'consumed',
        consumedAt: now,
        consumedByUserId: params.actorUserId,
        updatedAt: now
      })
      .where(
        and(
          eq(deliveryHandoffCredentials.id, latestCred.id),
          eq(deliveryHandoffCredentials.status, 'active')
        )
      )
      .returning({ id: deliveryHandoffCredentials.id });

    if (!consumedCred) {
      return {
        ok: false,
        statusCode: 409,
        code: 'DELIVERY_PIN_ALREADY_USED',
        message: 'Delivery PIN has already been consumed.'
      };
    }

    const prevPrimary = selectPrimaryTrackableAssignment(
      lockedRows.filter((r) => isTrackableAssignmentForDriver(r, params.driverMembershipId))
    );

    const codCollectedCents = orderRow.isCod
      ? (params.codCollectedAmountCents ?? (orderRow.codAmountCents || orderRow.totalCents))
      : null;

    const [updatedAssignment] = await tx
      .update(deliveryAssignments)
      .set({
        status: 'delivered',
        deliveredAt: now,
        primaryTrackingStartedAt: null,
        ...(orderRow.isCod
          ? {
              codStatus: 'collected_by_driver' as const,
              codCollectedAmountCents: codCollectedCents,
              codCollectedAt: now,
              codCollectedByMembershipId: params.driverMembershipId
            }
          : {}),
        version: assignment.version + 1,
        updatedAt: now
      })
      .where(eq(deliveryAssignments.id, assignment.id))
      .returning();

    const [updatedOrder] = await tx
      .update(orders)
      .set({
        status: 'completed',
        preparationStatus: 'completed',
        handoffStatus: 'handed_off',
        deliveryStatus: 'delivered',
        handoffCompletedAt: now,
        handoffVerifiedByUserId: params.actorUserId,
        ...(orderRow.isCod
          ? {
              codStatus: 'collected_by_driver',
              codCollectedAt: now,
              codCollectedByMembershipId: params.driverMembershipId,
              codCollectedAmountCents: codCollectedCents
            }
          : {}),
        version: orderRow.version + 1,
        updatedAt: now
      })
      .where(and(eq(orders.id, orderRow.id), sql`${orders.status} <> 'completed'`))
      .returning();

    if (!updatedOrder) {
      return {
        ok: false,
        statusCode: 409,
        code: 'CONCURRENT_MODIFICATION',
        message: 'Order handoff state changed concurrently.'
      };
    }

    await tx
      .update(kdsOrderItemTickets)
      .set({ status: 'packed', packedAt: now, updatedAt: now })
      .where(
        and(
          eq(kdsOrderItemTickets.orderId, orderRow.id),
          inArray(kdsOrderItemTickets.status, ['queued', 'in_progress', 'ready'])
        )
      );

    // Delete driver live location binding for this completed job and promote next stop's tracking window
    await deleteLocationsForAssignment(tx, {
      merchantId: params.merchantId,
      assignmentId: assignment.id
    });
    await reconcileDriverPrimaryTrackingWindows(tx, {
      merchantId: params.merchantId,
      membershipId: params.driverMembershipId,
      prevPrimaryAssignmentId: prevPrimary?.id ?? null,
      now
    });

    await syncOrderBranchStockLifecycle(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      phase: 'consume_all',
      actorUserId: params.actorUserId
    });

    await finalizePassAndLoyaltyForOrderMilestone(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      milestone: 'verified_pickup',
      actorUserId: params.actorUserId,
      allowStagingLoyaltyRules: params.allowStagingLoyaltyRules,
      now
    });

    await ensureOrderReceiptSnapshot(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      issuedByUserId: params.actorUserId
    });

    await tx.insert(deliveryAssignmentEvents).values({
      merchantId: params.merchantId,
      assignmentId: assignment.id,
      orderId: orderRow.id,
      eventType: 'delivered_pin_verified',
      fromStatus: assignment.status,
      toStatus: 'delivered',
      actorUserId: params.actorUserId,
      note: params.note ?? 'Delivery handoff verified via customer 6-digit PIN'
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: orderRow.status,
      toStatus: 'completed',
      actorType: 'staff',
      actorId: params.actorUserId,
      note: `Delivery handoff verified via customer PIN${params.note ? `: ${params.note}` : ''}`
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'delivery.handoff.verified_pin',
      targetType: 'order',
      targetId: orderRow.id,
      metadata: {
        orderNumber: orderRow.orderNumber,
        assignmentId: assignment.id
      }
    });

    await enqueueOrderStatusNotifications(tx, {
      merchantId: params.merchantId,
      orderId: orderRow.id,
      status: 'completed',
      dedupeKey: `order:${orderRow.id}:delivery-handoff:${assignment.id}`,
      appBaseUrl: params.appBaseUrl
    });

    return { ok: true, orderRow: updatedOrder, assignment: updatedAssignment!, handoffAt: now };
  });

  if (!txOutcome.ok) {
    if (txOutcome.statusCode === 404) throw notFound(txOutcome.code, txOutcome.message);
    if (txOutcome.statusCode === 403) throw forbidden(txOutcome.code, txOutcome.message);
    if (txOutcome.statusCode === 409) throw conflict(txOutcome.code, txOutcome.message, txOutcome.details);
    throw badRequest(txOutcome.code, txOutcome.message, txOutcome.details);
  }

  params.realtimeHub?.publishOrderEvent({
    type: 'order.updated',
    merchantId: params.merchantId,
    pickupLocationId: txOutcome.orderRow.pickupLocationId,
    orderId: txOutcome.orderRow.id,
    orderNumber: txOutcome.orderRow.orderNumber,
    customerId: txOutcome.orderRow.customerId,
    status: 'completed',
    updatedAt: txOutcome.handoffAt.toISOString()
  });

  return txOutcome.assignment;
}

export async function recordFailedAttemptOrReturn(
  db: AppDb,
  params: {
    merchantId: string;
    assignmentId: string;
    mode: 'failed_attempt' | 'redelivery_scheduled' | 'returning_to_branch' | 'returned_to_branch';
    reason: string;
    actorMembershipId?: string | null;
    actorUserId: string;
    isDispatcherOrManager: boolean;
    access?: ResolvedMerchantAccess;
    realtimeHub?: OrderRealtimeHub;
    telegramNotifier?: TelegramNotifier;
    emailSender?: EmailSender;
    appBaseUrl?: string;
  }
) {
  const txResult = await db.transaction(async (tx) => {
    const [assignmentPreview] = await tx
      .select({
        orderId: deliveryAssignments.orderId,
        assignedMembershipId: deliveryAssignments.assignedMembershipId
      })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.id, params.assignmentId),
          eq(deliveryAssignments.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (!assignmentPreview) {
      throw notFound('ASSIGNMENT_NOT_FOUND', 'Delivery assignment not found.');
    }

    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, assignmentPreview.orderId))
      .for('update')
      .limit(1);
    if (!orderRow) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    const lockedRows = await lockAssignmentsInCanonicalOrder(tx, {
      merchantId: params.merchantId,
      membershipIds: assignmentPreview.assignedMembershipId
        ? [assignmentPreview.assignedMembershipId]
        : [],
      extraAssignmentId: params.assignmentId
    });
    const assignment = lockedRows.find((r) => r.id === params.assignmentId);

    if (!assignment) {
      throw notFound('ASSIGNMENT_NOT_FOUND', 'Delivery assignment not found.');
    }
    if (assignment.assignedMembershipId !== assignmentPreview.assignedMembershipId) {
      throw conflict('CONCURRENT_MODIFICATION', 'Delivery assignment changed concurrently.');
    }
    if (params.access && !canAccessBranch(params.access, assignment.branchId)) {
      throw forbidden('BRANCH_ACCESS_DENIED', 'Assignment is outside your managed branches.');
    }
    if (
      !params.isDispatcherOrManager &&
      assignment.assignedMembershipId !== params.actorMembershipId
    ) {
      throw forbidden(
        'DRIVER_ASSIGNMENT_MISMATCH',
        'Only the assigned driver or an authorized dispatcher may record this action.'
      );
    }
    if (assignment.status === 'delivered' || assignment.status === 'returned_to_branch') {
      throw conflict('ASSIGNMENT_ALREADY_FINALIZED', `Assignment is already ${assignment.status}.`);
    }

    const prevPrimary = assignment.assignedMembershipId
      ? selectPrimaryTrackableAssignment(
          lockedRows.filter((r) => isTrackableAssignmentForDriver(r, assignment.assignedMembershipId!))
        )
      : null;
    const now = new Date();

    let nextOrderStatus: OrderStatus = orderRow.status as OrderStatus;
    let nextAttemptNumber = assignment.attemptNumber;

    if (params.mode === 'redelivery_scheduled') {
      nextAttemptNumber += 1;
      await issueDeliveryHandoffPin(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        assignmentId: assignment.id,
        supersedeExisting: true
      });
    }

    if (
      params.mode === 'failed_attempt' ||
      params.mode === 'redelivery_scheduled' ||
      params.mode === 'returning_to_branch'
    ) {
      await deleteLocationsForAssignment(tx, {
        merchantId: params.merchantId,
        assignmentId: assignment.id
      });
    }

    if (params.mode === 'returned_to_branch') {
      nextOrderStatus = 'canceled';
      await tx
        .update(deliveryHandoffCredentials)
        .set({ status: 'expired', updatedAt: now })
        .where(
          and(
            eq(deliveryHandoffCredentials.orderId, orderRow.id),
            eq(deliveryHandoffCredentials.status, 'active')
          )
        );
      await deleteLocationsForAssignment(tx, {
        merchantId: params.merchantId,
        assignmentId: assignment.id
      });
      await tx
        .update(kdsOrderItemTickets)
        .set({ status: 'canceled', updatedAt: now })
        .where(eq(kdsOrderItemTickets.orderId, orderRow.id));

      // Prepared returned orders follow existing Domain 4 prep waste rules
      const wasPrepared =
        Boolean(orderRow.readyAt) ||
        ['preparing', 'ready_for_pickup'].includes(orderRow.status) ||
        ['collected', 'en_route', 'arrived', 'failed_attempt', 'returning_to_branch'].includes(
          assignment.status
        );

      await syncOrderBranchStockLifecycle(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        phase: wasPrepared ? 'waste_in_prep' : 'release_all',
        actorUserId: params.actorUserId
      });

      await settleOrderLoyaltyAndPassOnCancellation(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        actorUserId: params.actorUserId,
        reason: `Returned to branch: ${params.reason}`,
        inPreparationOrReady: wasPrepared,
        now
      });
    }

    const [updatedAssignment] = await tx
      .update(deliveryAssignments)
      .set({
        status: params.mode,
        attemptNumber: nextAttemptNumber,
        primaryTrackingStartedAt: null,
        failedAt: params.mode === 'failed_attempt' ? now : assignment.failedAt,
        returnedAt: params.mode === 'returned_to_branch' ? now : assignment.returnedAt,
        failureReason: params.mode === 'failed_attempt' ? params.reason : assignment.failureReason,
        returnNote:
          params.mode === 'returning_to_branch' || params.mode === 'returned_to_branch'
            ? params.reason
            : assignment.returnNote,
        version: assignment.version + 1,
        updatedAt: now
      })
      .where(eq(deliveryAssignments.id, assignment.id))
      .returning();

    if (assignment.assignedMembershipId) {
      await reconcileDriverPrimaryTrackingWindows(tx, {
        merchantId: params.merchantId,
        membershipId: assignment.assignedMembershipId,
        prevPrimaryAssignmentId: prevPrimary?.id ?? null,
        now
      });
    }

    const needsRefund =
      params.mode === 'returned_to_branch' &&
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus === 'staff_verified';

    await tx
      .update(orders)
      .set({
        status: nextOrderStatus,
        preparationStatus: params.mode === 'returned_to_branch' ? 'canceled' : orderRow.preparationStatus,
        cancelReason:
          params.mode === 'returned_to_branch' ? `Returned to branch: ${params.reason}` : orderRow.cancelReason,
        exceptionStatus: needsRefund ? 'refund_pending' : orderRow.exceptionStatus,
        deliveryStatus: params.mode,
        version: orderRow.version + 1,
        updatedAt: now
      })
      .where(eq(orders.id, orderRow.id));

    await tx.insert(deliveryAssignmentEvents).values({
      merchantId: params.merchantId,
      assignmentId: assignment.id,
      orderId: orderRow.id,
      eventType: params.mode,
      fromStatus: assignment.status,
      toStatus: params.mode,
      actorUserId: params.actorUserId,
      note: params.reason
    });

    await tx.insert(orderStatusEvents).values({
      merchantId: params.merchantId,
      orderId: orderRow.id,
      fromStatus: orderRow.status,
      toStatus: nextOrderStatus,
      actorType: 'staff',
      actorId: params.actorUserId,
      note: `Delivery ${params.mode.replaceAll('_', ' ')}: ${params.reason}`
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: orderRow.pickupLocationId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: `delivery.assignment.${params.mode}`,
      targetType: 'delivery_assignment',
      targetId: assignment.id,
      metadata: {
        orderId: orderRow.id,
        orderNumber: orderRow.orderNumber,
        reason: params.reason,
        attemptNumber: nextAttemptNumber
      }
    });

    if (params.mode === 'returned_to_branch') {
      await enqueueOrderStatusNotifications(tx, {
        merchantId: params.merchantId,
        orderId: orderRow.id,
        status: 'canceled',
        dedupeKey: `order:${orderRow.id}:delivery-returned:${assignment.id}`,
        appBaseUrl: params.appBaseUrl
      });
    }

    return { orderRow, updatedAssignment: updatedAssignment!, nextOrderStatus, updatedAt: now };
  });

  params.realtimeHub?.publishOrderEvent({
    type: 'order.updated',
    merchantId: params.merchantId,
    pickupLocationId: txResult.orderRow.pickupLocationId,
    orderId: txResult.orderRow.id,
    orderNumber: txResult.orderRow.orderNumber,
    customerId: txResult.orderRow.customerId,
    status: txResult.nextOrderStatus,
    updatedAt: txResult.updatedAt.toISOString()
  });

  return txResult.updatedAssignment;
}

export async function hydrateDeliveryAssignmentsByOrderIds(
  db: DbOrTx,
  orderIds: string[]
): Promise<Map<string, DeliveryAssignmentDto>> {
  if (orderIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select()
    .from(deliveryAssignments)
    .where(inArray(deliveryAssignments.orderId, orderIds))
    .orderBy(desc(deliveryAssignments.createdAt));

  const latestByOrder = new Map<string, typeof deliveryAssignments.$inferSelect>();
  for (const r of rows) {
    if (!latestByOrder.has(r.orderId)) {
      latestByOrder.set(r.orderId, r);
    }
  }

  const membershipIds = Array.from(
    new Set(
      Array.from(latestByOrder.values())
        .map((a) => a.assignedMembershipId)
        .filter((v): v is string => Boolean(v))
    )
  );
  const vehicleIds = Array.from(
    new Set(
      Array.from(latestByOrder.values())
        .map((a) => a.vehicleId)
        .filter((v): v is string => Boolean(v))
    )
  );

  const [members, vehicles] = await Promise.all([
    membershipIds.length > 0
      ? db
          .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(inArray(merchantMemberships.id, membershipIds))
      : [],
    vehicleIds.length > 0
      ? db
          .select({
            id: deliveryVehicles.id,
            makeModel: deliveryVehicles.makeModel,
            plateNumber: deliveryVehicles.plateNumber
          })
          .from(deliveryVehicles)
          .where(inArray(deliveryVehicles.id, vehicleIds))
      : []
  ]);

  const memberNameMap = new Map(members.map((m) => [m.id, m.displayName]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, `${v.makeModel} (${v.plateNumber})`]));

  const result = new Map<string, DeliveryAssignmentDto>();
  for (const [orderId, a] of latestByOrder.entries()) {
    result.set(orderId, {
      id: a.id,
      orderId: a.orderId,
      branchId: a.branchId,
      assignedMembershipId: a.assignedMembershipId,
      driverName: a.assignedMembershipId ? (memberNameMap.get(a.assignedMembershipId) ?? null) : null,
      vehicleId: a.vehicleId,
      vehicleLabel: a.vehicleId ? (vehicleMap.get(a.vehicleId) ?? null) : null,
      status: a.status,
      attemptNumber: a.attemptNumber,
      assignedAt: a.assignedAt?.toISOString() ?? null,
      collectedAt: a.collectedAt?.toISOString() ?? null,
      enRouteAt: a.enRouteAt?.toISOString() ?? null,
      arrivedAt: a.arrivedAt?.toISOString() ?? null,
      deliveredAt: a.deliveredAt?.toISOString() ?? null,
      failedAt: a.failedAt?.toISOString() ?? null,
      returnedAt: a.returnedAt?.toISOString() ?? null,
      failureReason: a.failureReason,
      returnNote: a.returnNote,
      codStatus: a.codStatus ?? 'not_applicable',
      codCollectedAt: a.codCollectedAt?.toISOString() ?? null,
      codCollectedAmountCents: a.codCollectedAmountCents ?? null,
      codSettledAt: a.codSettledAt?.toISOString() ?? null,
      codNotes: a.codNotes ?? null,
      version: a.version,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString()
    });
  }
  return result;
}

/**
 * Cancels or terminates active delivery assignments, expires active delivery PINs,
 * and deletes scoped driver location coordinates when a delivery order is canceled or closed.
 */
export async function cancelDeliveryArtifactsForOrder(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    targetAssignmentStatus?: 'canceled' | 'delivered';
    now: Date;
  }
): Promise<void> {
  const nextStatus = params.targetAssignmentStatus ?? 'canceled';
  const activeStatuses = [
    'pending_dispatch',
    'assigned',
    'collected',
    'en_route',
    'arrived',
    'redelivery_scheduled',
    'returning_to_branch'
  ] as const;

  const previewRows = await tx
    .select({ assignedMembershipId: deliveryAssignments.assignedMembershipId })
    .from(deliveryAssignments)
    .where(
      and(
        eq(deliveryAssignments.merchantId, params.merchantId),
        eq(deliveryAssignments.orderId, params.orderId),
        inArray(deliveryAssignments.status, [...activeStatuses])
      )
    );

  const previewDriverIds = Array.from(
    new Set(previewRows.map((r) => r.assignedMembershipId).filter((id): id is string => Boolean(id)))
  );
  const lockedRows = await lockAssignmentsInCanonicalOrder(tx, {
    merchantId: params.merchantId,
    membershipIds: previewDriverIds,
    extraOrderId: params.orderId
  });
  const cutoffNow = new Date(Math.max(params.now.getTime(), Date.now()));

  const targetAssignments = lockedRows.filter(
    (r) =>
      r.orderId === params.orderId &&
      activeStatuses.includes(r.status as (typeof activeStatuses)[number])
  );
  const affectedDriverIds = Array.from(
    new Set(
      targetAssignments
        .map((r) => r.assignedMembershipId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const prevPrimaryByDriver = new Map<string, string | null>(
    affectedDriverIds.map((driverId) => [
      driverId,
      selectPrimaryTrackableAssignment(
        lockedRows.filter((r) => isTrackableAssignmentForDriver(r, driverId))
      )?.id ?? null
    ])
  );

  if (targetAssignments.length > 0) {
    await tx
      .update(deliveryAssignments)
      .set({
        status: nextStatus,
        primaryTrackingStartedAt: null,
        ...(nextStatus === 'delivered' ? { deliveredAt: cutoffNow } : {}),
        updatedAt: cutoffNow
      })
      .where(
        inArray(
          deliveryAssignments.id,
          targetAssignments.map((a) => a.id)
        )
      );
  }

  await tx
    .update(deliveryHandoffCredentials)
    .set({
      status: nextStatus === 'delivered' ? 'consumed' : 'expired',
      updatedAt: cutoffNow
    })
    .where(
      and(
        eq(deliveryHandoffCredentials.merchantId, params.merchantId),
        eq(deliveryHandoffCredentials.orderId, params.orderId),
        eq(deliveryHandoffCredentials.status, 'active')
      )
    );

  for (const a of targetAssignments) {
    await deleteLocationsForAssignment(tx, {
      merchantId: params.merchantId,
      assignmentId: a.id
    });
  }

  for (const driverId of affectedDriverIds) {
    await reconcileDriverPrimaryTrackingWindows(tx, {
      merchantId: params.merchantId,
      membershipId: driverId,
      prevPrimaryAssignmentId: prevPrimaryByDriver.get(driverId) ?? null,
      now: cutoffNow
    });
  }
}
