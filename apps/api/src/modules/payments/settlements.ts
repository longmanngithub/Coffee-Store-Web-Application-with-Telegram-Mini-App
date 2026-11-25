import { and, eq } from 'drizzle-orm';
import type { CanonicalSettlementProvider } from '@coffee/shared';
import { passRefundClaims, paymentSettlementClaims } from '../../db/loyaltyPassesSchema.js';
import { badRequest, conflict } from '../../lib/errors.js';
import type { DbOrTx } from '../orders/queries.js';

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === '23505' || e.cause?.code === '23505';
}

export function canonicalizeSettlementProvider(raw: string): CanonicalSettlementProvider {
  const clean = raw.trim().toLowerCase();
  if (clean === 'cutluy' || clean === 'cutluy_khqr') {
    return 'cutluy';
  }
  if (clean === 'stripe') {
    return 'stripe';
  }
  if (clean === 'external_khqr') {
    return 'external_khqr';
  }
  if (clean === 'cash') {
    return 'cash';
  }
  if (clean === 'bank_transfer') {
    return 'bank_transfer';
  }
  return 'external_khqr';
}

export function normalizeSettlementReference(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export interface CanonicalSettlementIdentity {
  canonicalProvider: CanonicalSettlementProvider;
  normalizedReference: string;
  displayReference: string;
  settlementKey: string;
}

export function buildCanonicalSettlementIdentity(
  providerOrMethod: string,
  rawReference: string
): CanonicalSettlementIdentity {
  const displayReference = rawReference.trim();
  const normalizedReference = normalizeSettlementReference(displayReference);
  if (!normalizedReference) {
    throw badRequest(
      'PAYMENT_REFERENCE_REQUIRED',
      'A recorded payment transaction or receipt reference is required.'
    );
  }
  const canonicalProvider = canonicalizeSettlementProvider(providerOrMethod);
  return {
    canonicalProvider,
    normalizedReference,
    displayReference,
    settlementKey: `settlement:${canonicalProvider}:${normalizedReference}`
  };
}

export async function claimVerifiedPaymentSettlement(
  tx: DbOrTx,
  input: {
    merchantId: string;
    providerOrMethod: string;
    rawReference: string;
    amountCents: number;
    currency: string;
    claimSourceType: 'order_payment' | 'pass_purchase';
    orderId?: string | null;
    paymentVerificationId?: string | null;
    passPurchaseId?: string | null;
    actorUserId?: string | null;
    onDuplicate?: (code: string, message: string) => never;
  }
): Promise<CanonicalSettlementIdentity> {
  const identity = buildCanonicalSettlementIdentity(input.providerOrMethod, input.rawReference);
  const throwDuplicate =
    input.onDuplicate ??
    ((code: string, message: string) => {
      throw conflict(code, message);
    });

  const [existing] = await tx
    .select()
    .from(paymentSettlementClaims)
    .where(
      and(
        eq(paymentSettlementClaims.merchantId, input.merchantId),
        eq(paymentSettlementClaims.settlementKey, identity.settlementKey)
      )
    )
    .limit(1);

  if (existing) {
    const ownedBySameOrder = Boolean(input.orderId && existing.orderId === input.orderId);
    const ownedBySamePassPurchase = Boolean(
      input.passPurchaseId && existing.passPurchaseId === input.passPurchaseId
    );
    if (ownedBySameOrder || ownedBySamePassPurchase) {
      return identity;
    }
    const sourceLabel =
      existing.claimSourceType === 'order_payment'
        ? 'an order payment'
        : 'another prepaid pass purchase';
    throwDuplicate(
      'DUPLICATE_PAYMENT_SETTLEMENT',
      `Payment reference ${identity.displayReference} (${identity.canonicalProvider}) has already been claimed by ${sourceLabel}.`
    );
  }

  try {
    await tx.insert(paymentSettlementClaims).values({
      merchantId: input.merchantId,
      settlementKey: identity.settlementKey,
      canonicalProvider: identity.canonicalProvider,
      normalizedReference: identity.normalizedReference,
      displayReference: identity.displayReference,
      amountCents: input.amountCents,
      currency: input.currency.trim().slice(0, 3) || 'USD',
      claimSourceType: input.claimSourceType,
      orderId: input.orderId ?? null,
      paymentVerificationId: input.paymentVerificationId ?? null,
      passPurchaseId: input.passPurchaseId ?? null,
      actorUserId: input.actorUserId ?? null
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throwDuplicate(
        'DUPLICATE_PAYMENT_SETTLEMENT',
        `Payment reference ${identity.displayReference} (${identity.canonicalProvider}) has already been claimed by another verified payment.`
      );
    }
    throw err;
  }

  return identity;
}

export interface CanonicalRefundIdentity {
  canonicalProvider: 'external_khqr' | 'cutluy' | 'bank_transfer';
  normalizedReference: string;
  displayReference: string;
  refundSettlementKey: string;
}

export function buildCanonicalRefundIdentity(
  providerOrMethod: string,
  rawReference: string
): CanonicalRefundIdentity {
  const displayReference = rawReference.trim();
  const normalizedReference = normalizeSettlementReference(displayReference);
  if (!normalizedReference) {
    throw badRequest(
      'PAYMENT_REFERENCE_REQUIRED',
      'Enter the completed external refund transaction reference before revoking this pass.'
    );
  }
  const canonicalProvider = canonicalizeSettlementProvider(providerOrMethod);
  if (canonicalProvider === 'cash' || canonicalProvider === 'stripe') {
    throw badRequest(
      'INVALID_REFUND_CLAIM_PROVIDER',
      'Pass refunds must be settled against external KHQR, CutLuy, or bank transfer references.'
    );
  }
  return {
    canonicalProvider,
    normalizedReference,
    displayReference,
    refundSettlementKey: `refund:${canonicalProvider}:${normalizedReference}`
  };
}

export async function claimExternalPassRefund(
  tx: DbOrTx,
  input: {
    merchantId: string;
    passPurchaseId: string;
    providerOrMethod: string;
    rawReference: string;
    amountCents: number;
    currency: string;
    actorUserId?: string | null;
  }
): Promise<CanonicalRefundIdentity> {
  const identity = buildCanonicalRefundIdentity(input.providerOrMethod, input.rawReference);

  const [existing] = await tx
    .select()
    .from(passRefundClaims)
    .where(
      and(
        eq(passRefundClaims.merchantId, input.merchantId),
        eq(passRefundClaims.canonicalProvider, identity.canonicalProvider),
        eq(passRefundClaims.normalizedReference, identity.normalizedReference)
      )
    )
    .limit(1);

  if (existing) {
    if (existing.passPurchaseId === input.passPurchaseId) {
      return identity;
    }
    throw conflict(
      'DUPLICATE_PAYMENT_SETTLEMENT',
      `External refund reference ${identity.displayReference} (${identity.canonicalProvider}) has already been claimed by another pass refund.`
    );
  }

  try {
    await tx.insert(passRefundClaims).values({
      merchantId: input.merchantId,
      passPurchaseId: input.passPurchaseId,
      canonicalProvider: identity.canonicalProvider,
      normalizedReference: identity.normalizedReference,
      displayReference: identity.displayReference,
      refundSettlementKey: identity.refundSettlementKey,
      amountCents: input.amountCents,
      currency: input.currency.trim().slice(0, 3) || 'USD',
      actorUserId: input.actorUserId ?? null
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw conflict(
        'DUPLICATE_PAYMENT_SETTLEMENT',
        `External refund reference ${identity.displayReference} (${identity.canonicalProvider}) has already been claimed by another pass refund.`
      );
    }
    throw err;
  }

  return identity;
}
