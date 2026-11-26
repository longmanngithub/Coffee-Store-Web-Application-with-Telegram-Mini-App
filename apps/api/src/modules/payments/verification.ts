import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type {
  ManualPaymentMethod,
  PaymentVerificationRecordDto
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { paymentVerifications } from '../../db/platformTenancySchema.js';
import { posCashMovements, posRegisterSessions } from '../../db/operationsPosSchema.js';
import { orderStatusEvents, orders, payments } from '../../db/schema.js';
import { recordAuditLog } from '../audit/logger.js';
import { finalizePassAndLoyaltyForOrderMilestone } from '../loyalty/service.js';
import { ensureOrderOperationalArtifacts, ensureOrderReceiptSnapshot } from '../orders/operations.js';
import { createPendingAssignmentForOrder } from '../delivery/dispatchService.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import {
  claimVerifiedPaymentSettlement,
  normalizeSettlementReference
} from './settlements.js';

export class PaymentVerificationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Guard for customer coffee passes and prepaid memberships (Checkpoints 106–107).
 * Stripe Sandbox and unverified provider events must never grant real-value entitlements.
 */
export function assertRealVerifiedPaymentForEntitlement(input: {
  paymentClassification?: string | null;
  verificationStatus?: string | null;
}): void {
  if (
    input.paymentClassification !== 'real_external' ||
    input.verificationStatus !== 'staff_verified'
  ) {
    throw new PaymentVerificationError(
      409,
      'ENTITLEMENT_REQUIRES_VERIFIED_REAL_PAYMENT',
      'Customer passes and prepaid entitlements require a staff-verified real payment.'
    );
  }
}

/** Determine whether an order qualifies as verified real revenue for KPIs & totals. */
export function isVerifiedRealRevenueOrder(order: {
  status: string;
  paymentClassification: string;
  verificationStatus: string;
}): boolean {
  return (
    order.status !== 'canceled' &&
    order.status !== 'pending_payment' &&
    order.paymentClassification === 'real_external' &&
    order.verificationStatus === 'staff_verified'
  );
}

export async function listOrderPaymentVerifications(
  db: AppDb,
  merchantId: string,
  orderId: string
): Promise<PaymentVerificationRecordDto[]> {
  const rows = await db
    .select()
    .from(paymentVerifications)
    .where(
      and(
        eq(paymentVerifications.merchantId, merchantId),
        eq(paymentVerifications.orderId, orderId)
      )
    )
    .orderBy(desc(paymentVerifications.createdAt));

  return rows.map((row) => ({
    id: row.id,
    merchantId: row.merchantId,
    orderId: row.orderId,
    paymentId: row.paymentId,
    action: row.action as PaymentVerificationRecordDto['action'],
    method: (row.method ?? null) as PaymentVerificationRecordDto['method'],
    classification: row.classification as PaymentVerificationRecordDto['classification'],
    verificationStatus:
      row.verificationStatus as PaymentVerificationRecordDto['verificationStatus'],
    amountCents: row.amountCents,
    currency: row.currency.trim() === 'KHR' ? 'KHR' : 'USD',
    externalReference: row.externalReference,
    note: row.note,
    actorUserId: row.actorUserId,
    createdAt: row.createdAt.toISOString()
  }));
}

export async function verifyOrderPayment(
  db: AppDb,
  input: {
    merchantId: string;
    orderId: string;
    actorUserId: string;
    externalReference?: string;
    note?: string;
    allowStagingLoyaltyRules?: boolean;
    appBaseUrl?: string;
  }
): Promise<{ verification: PaymentVerificationRecordDto; statusChanged: boolean }> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, input.orderId), eq(orders.merchantId, input.merchantId)))
      .for('update')
      .limit(1);

    if (!order) {
      throw new PaymentVerificationError(404, 'ORDER_NOT_FOUND', 'Order not found for merchant.');
    }

    const [latestPayment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, order.id), eq(payments.merchantId, input.merchantId)))
      .orderBy(desc(payments.createdAt))
      .limit(1);

    if (order.paymentClassification === 'simulated_sandbox') {
      throw new PaymentVerificationError(
        409,
        'SANDBOX_CANNOT_BE_VERIFIED',
        'Simulated sandbox test payments can never be verified as real revenue.'
      );
    }

    if (order.status === 'canceled') {
      throw new PaymentVerificationError(
        409,
        'ORDER_CANCELED',
        'Canceled orders cannot be verified as paid.'
      );
    }

    if (order.verificationStatus === 'staff_verified') {
      throw new PaymentVerificationError(
        409,
        'ALREADY_VERIFIED',
        'Order payment is already staff-verified.'
      );
    }

    const now = new Date();
    const shouldTransitionPaid = order.status === 'pending_payment';
    const nextStatus = shouldTransitionPaid ? 'paid' : order.status;

    await tx
      .update(orders)
      .set({
        status: nextStatus,
        paidAt: order.paidAt ?? now,
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        verifiedByUserId: input.actorUserId,
        verifiedAt: now,
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    if (latestPayment) {
      await tx
        .update(payments)
        .set({
          status: 'succeeded',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          verifiedByUserId: input.actorUserId,
          verifiedAt: now,
          externalReference: input.externalReference ?? latestPayment.externalReference,
          updatedAt: now
        })
        .where(eq(payments.id, latestPayment.id));
    }

    const method = latestPayment?.provider === 'cutluy' ? 'cutluy_khqr' : 'external_khqr';

    const [verification] = await tx
      .insert(paymentVerifications)
      .values({
        merchantId: input.merchantId,
        orderId: order.id,
        paymentId: latestPayment?.id ?? null,
        action: 'verify_real',
        method,
        classification: 'real_external',
        verificationStatus: 'staff_verified',
        amountCents: order.totalCents,
        currency: order.currency,
        externalReference: input.externalReference ?? null,
        note: input.note ?? 'Staff verified external payment.',
        actorUserId: input.actorUserId
      })
      .returning();

    const throwOrderDupError = (code: string, message: string): never => {
      throw new PaymentVerificationError(409, code, message);
    };
    const explicitOrderRef = (
      input.externalReference ??
      latestPayment?.externalReference ??
      ''
    ).trim();
    const cutluyPaymentRef =
      latestPayment?.provider === 'cutluy' ? (latestPayment.cutluyPaymentId ?? '').trim() : '';

    if (explicitOrderRef) {
      await claimVerifiedPaymentSettlement(tx, {
        merchantId: input.merchantId,
        providerOrMethod: method,
        rawReference: explicitOrderRef,
        amountCents: order.totalCents,
        currency: order.currency,
        claimSourceType: 'order_payment',
        orderId: order.id,
        paymentVerificationId: verification?.id ?? null,
        actorUserId: input.actorUserId,
        onDuplicate: throwOrderDupError
      });
    }
    if (
      cutluyPaymentRef &&
      (!explicitOrderRef ||
        normalizeSettlementReference(cutluyPaymentRef) !==
          normalizeSettlementReference(explicitOrderRef))
    ) {
      await claimVerifiedPaymentSettlement(tx, {
        merchantId: input.merchantId,
        providerOrMethod: 'cutluy',
        rawReference: cutluyPaymentRef,
        amountCents: order.totalCents,
        currency: order.currency,
        claimSourceType: 'order_payment',
        orderId: order.id,
        paymentVerificationId: verification?.id ?? null,
        actorUserId: input.actorUserId,
        onDuplicate: throwOrderDupError
      });
    }

    if (shouldTransitionPaid) {
      await tx.insert(orderStatusEvents).values({
        merchantId: input.merchantId,
        orderId: order.id,
        fromStatus: order.status,
        toStatus: 'paid',
        actorType: 'staff',
        actorId: input.actorUserId,
        note: input.note ?? 'Staff verified payment and marked paid.'
      });

      await enqueueOrderStatusNotifications(tx, {
        merchantId: input.merchantId,
        orderId: order.id,
        status: 'paid',
        dedupeKey: `payment-verify:${verification!.id}:paid`,
        appBaseUrl: input.appBaseUrl
      });
    }

    await ensureOrderOperationalArtifacts(tx, {
      merchantId: input.merchantId,
      orderId: order.id
    });

    await ensureOrderReceiptSnapshot(tx, {
      merchantId: input.merchantId,
      orderId: order.id,
      documentType: 'receipt',
      issuedByUserId: input.actorUserId
    });

    if (order.fulfillmentMode === 'delivery' && order.pickupLocationId) {
      await createPendingAssignmentForOrder(tx, {
        merchantId: input.merchantId,
        orderId: order.id,
        branchId: order.pickupLocationId,
        actorUserId: input.actorUserId
      });
    }

    await finalizePassAndLoyaltyForOrderMilestone(tx, {
      merchantId: input.merchantId,
      orderId: order.id,
      milestone: 'paid',
      actorUserId: input.actorUserId,
      allowStagingLoyaltyRules: input.allowStagingLoyaltyRules,
      now
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: input.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: input.actorUserId,
      actorType: 'merchant_staff',
      action: 'payment.verified',
      targetType: 'order',
      targetId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        amountCents: order.totalCents,
        method,
        externalReference: input.externalReference ?? null
      }
    });

    return {
      statusChanged: shouldTransitionPaid,
      verification: {
        id: verification!.id,
        merchantId: verification!.merchantId,
        orderId: verification!.orderId,
        paymentId: verification!.paymentId,
        action: 'verify_real',
        method,
        classification: 'real_external',
        verificationStatus: 'staff_verified',
        amountCents: verification!.amountCents,
        currency: verification!.currency.trim() === 'KHR' ? 'KHR' : 'USD',
        externalReference: verification!.externalReference,
        note: verification!.note,
        actorUserId: verification!.actorUserId,
        createdAt: verification!.createdAt.toISOString()
      }
    };
  });
}

export async function recordManualOrderPayment(
  db: AppDb,
  input: {
    merchantId: string;
    orderId: string;
    actorUserId: string;
    method: ManualPaymentMethod;
    amountCents?: number;
    externalReference?: string;
    note?: string;
    allowStagingLoyaltyRules?: boolean;
    appBaseUrl?: string;
  }
): Promise<{ verification: PaymentVerificationRecordDto; statusChanged: boolean }> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, input.orderId), eq(orders.merchantId, input.merchantId)))
      .for('update')
      .limit(1);

    if (!order) {
      throw new PaymentVerificationError(404, 'ORDER_NOT_FOUND', 'Order not found for merchant.');
    }

    if (order.paymentClassification === 'simulated_sandbox') {
      throw new PaymentVerificationError(
        409,
        'SANDBOX_CANNOT_BE_CONVERTED',
        'Stripe Sandbox orders cannot be recorded as manual real cash/KHQR payments.'
      );
    }

    if (order.status === 'canceled') {
      throw new PaymentVerificationError(
        409,
        'ORDER_CANCELED',
        'Cannot record manual payment for a canceled order.'
      );
    }

    if (order.verificationStatus === 'staff_verified') {
      throw new PaymentVerificationError(
        409,
        'ALREADY_VERIFIED',
        'Order already has a staff-verified real payment.'
      );
    }

    const amount = input.amountCents ?? order.totalCents;
    if (amount < order.totalCents) {
      throw new PaymentVerificationError(
        400,
        'UNDERPAYMENT_NOT_ALLOWED',
        `Recorded amount (${amount} cents) is below order total (${order.totalCents} cents).`
      );
    }

    const now = new Date();
    const provider = input.method === 'cash' ? 'cash' : 'external_khqr';

    const [createdPayment] = await tx
      .insert(payments)
      .values({
        merchantId: input.merchantId || KAMPOT_MERCHANT_ID,
        orderId: order.id,
        provider,
        idempotencyKey: `manual-${order.id}-${randomUUID()}`,
        amountCents: amount,
        currency: order.currency,
        status: 'succeeded',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        providerEvidenceStatus: 'none',
        verifiedByUserId: input.actorUserId,
        verifiedAt: now,
        externalReference: input.externalReference ?? null
      })
      .returning();

    const shouldTransitionPaid = order.status === 'pending_payment';
    const nextStatus = shouldTransitionPaid ? 'paid' : order.status;

    await tx
      .update(orders)
      .set({
        status: nextStatus,
        paidAt: order.paidAt ?? now,
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        verifiedByUserId: input.actorUserId,
        verifiedAt: now,
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    const [verification] = await tx
      .insert(paymentVerifications)
      .values({
        merchantId: input.merchantId,
        orderId: order.id,
        paymentId: createdPayment!.id,
        action: 'record_manual',
        method: input.method,
        classification: 'real_external',
        verificationStatus: 'staff_verified',
        amountCents: amount,
        currency: order.currency,
        externalReference: input.externalReference ?? null,
        note: input.note ?? `Recorded manual ${input.method} payment.`,
        actorUserId: input.actorUserId
      })
      .returning();

    const manualRef = input.externalReference?.trim();
    if (manualRef) {
      await claimVerifiedPaymentSettlement(tx, {
        merchantId: input.merchantId,
        providerOrMethod: input.method,
        rawReference: manualRef,
        amountCents: amount,
        currency: order.currency,
        claimSourceType: 'order_payment',
        orderId: order.id,
        paymentVerificationId: verification?.id ?? null,
        actorUserId: input.actorUserId,
        onDuplicate: (code, message) => {
          throw new PaymentVerificationError(409, code, message);
        }
      });
    }

    if (shouldTransitionPaid) {
      await tx.insert(orderStatusEvents).values({
        merchantId: input.merchantId,
        orderId: order.id,
        fromStatus: order.status,
        toStatus: 'paid',
        actorType: 'staff',
        actorId: input.actorUserId,
        note: input.note ?? `Manual ${input.method} payment received and verified.`
      });

      await enqueueOrderStatusNotifications(tx, {
        merchantId: input.merchantId,
        orderId: order.id,
        status: 'paid',
        dedupeKey: `payment-manual:${verification!.id}:paid`,
        appBaseUrl: input.appBaseUrl
      });
    }

    if (input.method === 'cash' && order.pickupLocationId && verification) {
      const [openReg] = await tx
        .select()
        .from(posRegisterSessions)
        .where(
          and(
            eq(posRegisterSessions.merchantId, input.merchantId),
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
            merchantId: input.merchantId,
            sessionId: openReg.id,
            branchId: order.pickupLocationId,
            orderId: order.id,
            paymentVerificationId: verification.id,
            movementType: 'cash_sale',
            amountCents: amount,
            currency: order.currency,
            reason: `Cash sale for ${order.orderNumber}`,
            actorUserId: input.actorUserId
          })
          .onConflictDoNothing();
      }
    }

    await ensureOrderOperationalArtifacts(tx, {
      merchantId: input.merchantId,
      orderId: order.id
    });

    await ensureOrderReceiptSnapshot(tx, {
      merchantId: input.merchantId,
      orderId: order.id,
      documentType: 'receipt',
      issuedByUserId: input.actorUserId
    });

    if (order.fulfillmentMode === 'delivery' && order.pickupLocationId) {
      await createPendingAssignmentForOrder(tx, {
        merchantId: input.merchantId,
        orderId: order.id,
        branchId: order.pickupLocationId,
        actorUserId: input.actorUserId
      });
    }

    await finalizePassAndLoyaltyForOrderMilestone(tx, {
      merchantId: input.merchantId,
      orderId: order.id,
      milestone: 'paid',
      actorUserId: input.actorUserId,
      allowStagingLoyaltyRules: input.allowStagingLoyaltyRules,
      now
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: input.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: input.actorUserId,
      actorType: 'merchant_staff',
      action: 'payment.manual_recorded',
      targetType: 'order',
      targetId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        method: input.method,
        amountCents: amount,
        externalReference: input.externalReference ?? null
      }
    });

    return {
      statusChanged: shouldTransitionPaid,
      verification: {
        id: verification!.id,
        merchantId: verification!.merchantId,
        orderId: verification!.orderId,
        paymentId: verification!.paymentId,
        action: 'record_manual',
        method: input.method,
        classification: 'real_external',
        verificationStatus: 'staff_verified',
        amountCents: verification!.amountCents,
        currency: verification!.currency.trim() === 'KHR' ? 'KHR' : 'USD',
        externalReference: verification!.externalReference,
        note: verification!.note,
        actorUserId: verification!.actorUserId,
        createdAt: verification!.createdAt.toISOString()
      }
    };
  });
}

export async function correctOrderPaymentVerification(
  db: AppDb,
  input: {
    merchantId: string;
    orderId: string;
    actorUserId: string;
    action: 'reject' | 'reverse';
    note: string;
  }
): Promise<PaymentVerificationRecordDto> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, input.orderId), eq(orders.merchantId, input.merchantId)))
      .for('update')
      .limit(1);

    if (!order) {
      throw new PaymentVerificationError(404, 'ORDER_NOT_FOUND', 'Order not found for merchant.');
    }

    if (order.paymentClassification === 'simulated_sandbox') {
      throw new PaymentVerificationError(
        409,
        'SANDBOX_CANNOT_BE_VERIFIED',
        'Stripe Sandbox payments do not create real verification records.'
      );
    }

    const [latestPayment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, order.id), eq(payments.merchantId, input.merchantId)))
      .orderBy(desc(payments.createdAt))
      .limit(1);

    const nextVerificationStatus = input.action === 'reject' ? 'rejected' : 'reversed';
    const now = new Date();

    await tx
      .update(orders)
      .set({
        verificationStatus: nextVerificationStatus,
        verifiedByUserId: input.actorUserId,
        verifiedAt: now,
        updatedAt: now
      })
      .where(eq(orders.id, order.id));

    if (latestPayment) {
      await tx
        .update(payments)
        .set({
          verificationStatus: nextVerificationStatus,
          status: input.action === 'reverse' ? 'canceled' : latestPayment.status,
          verifiedByUserId: input.actorUserId,
          verifiedAt: now,
          updatedAt: now
        })
        .where(eq(payments.id, latestPayment.id));
    }

    const [verification] = await tx
      .insert(paymentVerifications)
      .values({
        merchantId: input.merchantId,
        orderId: order.id,
        paymentId: latestPayment?.id ?? null,
        action: input.action,
        method: latestPayment?.provider === 'cutluy' ? 'cutluy_khqr' : null,
        classification: 'real_external',
        verificationStatus: nextVerificationStatus,
        amountCents: order.totalCents,
        currency: order.currency,
        externalReference: latestPayment?.externalReference ?? null,
        note: input.note,
        actorUserId: input.actorUserId
      })
      .returning();

    await tx.insert(orderStatusEvents).values({
      merchantId: input.merchantId,
      orderId: order.id,
      fromStatus: order.status,
      toStatus: order.status,
      actorType: 'staff',
      actorId: input.actorUserId,
      note: `Payment verification ${nextVerificationStatus}: ${input.note}`
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: input.merchantId,
      branchId: order.pickupLocationId,
      actorUserId: input.actorUserId,
      actorType: 'merchant_staff',
      action: `payment.verification_${input.action}`,
      targetType: 'order',
      targetId: order.id,
      metadata: {
        orderNumber: order.orderNumber,
        note: input.note
      }
    });

    return {
      id: verification!.id,
      merchantId: verification!.merchantId,
      orderId: verification!.orderId,
      paymentId: verification!.paymentId,
      action: input.action,
      method: (verification!.method ?? null) as PaymentVerificationRecordDto['method'],
      classification: 'real_external',
      verificationStatus: nextVerificationStatus,
      amountCents: verification!.amountCents,
      currency: verification!.currency.trim() === 'KHR' ? 'KHR' : 'USD',
      externalReference: verification!.externalReference,
      note: verification!.note,
      actorUserId: verification!.actorUserId,
      createdAt: verification!.createdAt.toISOString()
    };
  });
}
