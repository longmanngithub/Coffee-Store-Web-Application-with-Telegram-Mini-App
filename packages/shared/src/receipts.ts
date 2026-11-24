import type { SupportedCurrency } from './enums.js';
import { convertUsdCentsToKhrRiel } from './money.js';
import type { OrderDto } from './types.js';

export type OrderReceiptSummaryInput = Pick<
  OrderDto,
  | 'status'
  | 'subtotalCents'
  | 'discountCents'
  | 'deliveryFeeCents'
  | 'serviceChargeCents'
  | 'exclusiveTaxCents'
  | 'inclusiveTaxCents'
  | 'tipCents'
  | 'passCoveredCents'
  | 'loyaltyDiscountCents'
  | 'totalCents'
  | 'checkoutCurrency'
  | 'checkoutTotalMinor'
  | 'exchangeRateKhrPerUsd'
  | 'paymentClassification'
  | 'verificationStatus'
  | 'latestPayment'
  | 'pricingBreakdown'
  | 'receiptInvoice'
>;

export interface OrderReceiptSummary {
  subtotalCents: number;
  discountCents: number;
  deliveryFeeCents: number;
  serviceChargeCents: number;
  exclusiveTaxCents: number;
  inclusiveTaxCents: number;
  tipCents: number;
  grossTotalCents: number;
  passCoveredCents: number;
  passDrinksCovered: number | null;
  passName: string | null;
  loyaltyDiscountCents: number;
  redeemedPoints: number | null;
  unattributedLegacyBenefitCents: number;
  netTotalCents: number;
  amountDueCents: number;
  checkoutCurrency: SupportedCurrency;
  khrTotalRiel: number | null;
  isZeroBalanceRedemption: boolean;
  receiptPaymentLabel: string;
  orderDetailPaymentStripLabel: string;
  staffBadgeLabel: string | null;
}

function readSnapshotNumber(
  snapshot: Record<string, unknown> | undefined,
  key: string
): number | null {
  if (!snapshot) return null;
  const val = snapshot[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readSnapshotString(
  snapshot: Record<string, unknown> | undefined,
  key: string
): string | null {
  if (!snapshot) return null;
  const val = snapshot[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

/**
 * Single authoritative receipt calculation for Web customer views, Staff Operations,
 * Thermal Receipts, and Backend receipt snapshots, handling both new Domain 5 orders
 * and legacy pre-0016 orders/receipts safely.
 */
export function computeOrderReceiptSummary(order: OrderReceiptSummaryInput): OrderReceiptSummary {
  const snapshot = order.receiptInvoice?.snapshotJson;
  const breakdown = order.pricingBreakdown ?? null;

  const subtotalCents = order.subtotalCents ?? 0;
  const discountCents = order.discountCents ?? breakdown?.manualDiscountCents ?? 0;
  const deliveryFeeCents =
    order.deliveryFeeCents ??
    breakdown?.deliveryFeeCents ??
    readSnapshotNumber(snapshot, 'deliveryFeeCents') ??
    0;
  const serviceChargeCents = order.serviceChargeCents ?? breakdown?.serviceChargeCents ?? 0;
  const exclusiveTaxCents = order.exclusiveTaxCents ?? breakdown?.exclusiveTaxCents ?? 0;
  const inclusiveTaxCents = order.inclusiveTaxCents ?? breakdown?.inclusiveTaxCents ?? 0;
  const tipCents = order.tipCents ?? breakdown?.tipCents ?? 0;

  const computedGrossTotalCents = Math.max(
    0,
    subtotalCents - discountCents + deliveryFeeCents + serviceChargeCents + exclusiveTaxCents + tipCents
  );
  const grossTotalCents =
    breakdown?.grossTotalCents ??
    readSnapshotNumber(snapshot, 'grossTotalCents') ??
    computedGrossTotalCents;

  const passCoveredCents = Math.max(
    0,
    order.passCoveredCents ??
      breakdown?.passCoveredCents ??
      readSnapshotNumber(snapshot, 'passCoveredCents') ??
      0
  );
  const passDrinksCovered =
    breakdown?.passDrinksCovered ?? readSnapshotNumber(snapshot, 'passDrinksCovered');
  const passName = breakdown?.passName ?? readSnapshotString(snapshot, 'passName');

  const loyaltyDiscountCents = Math.max(
    0,
    order.loyaltyDiscountCents ??
      breakdown?.loyaltyDiscountCents ??
      readSnapshotNumber(snapshot, 'loyaltyDiscountCents') ??
      0
  );
  const redeemedPoints =
    breakdown?.redeemedPoints ?? readSnapshotNumber(snapshot, 'redeemedPoints');

  const netTotalCents = Math.max(0, order.totalCents ?? 0);
  const explicitBenefits = passCoveredCents + loyaltyDiscountCents;
  const unattributedLegacyBenefitCents =
    explicitBenefits === 0 && grossTotalCents > netTotalCents
      ? grossTotalCents - netTotalCents
      : 0;

  const amountDueCents = order.status === 'pending_payment' ? netTotalCents : 0;

  const rawCurrency =
    order.checkoutCurrency ??
    order.receiptInvoice?.checkoutCurrency ??
    breakdown?.checkoutCurrency ??
    'USD';
  const checkoutCurrency: SupportedCurrency = rawCurrency.toUpperCase() === 'KHR' ? 'KHR' : 'USD';

  const khrTotalRiel =
    checkoutCurrency === 'KHR'
      ? netTotalCents === 0
        ? 0
        : typeof order.checkoutTotalMinor === 'number' && order.checkoutTotalMinor > 0
          ? order.checkoutTotalMinor
          : convertUsdCentsToKhrRiel(
              netTotalCents,
              order.exchangeRateKhrPerUsd ?? breakdown?.exchangeRateKhrPerUsd ?? 4100,
              breakdown?.khrRoundingStep ?? 100
            )
      : null;

  const isZeroBalanceRedemption =
    netTotalCents === 0 &&
    !order.latestPayment &&
    order.paymentClassification !== 'simulated_sandbox' &&
    (passCoveredCents > 0 || loyaltyDiscountCents > 0 || unattributedLegacyBenefitCents > 0);

  let receiptPaymentLabel: string;
  if (order.status === 'pending_payment') {
    receiptPaymentLabel = 'Pending';
  } else if (order.status === 'canceled') {
    receiptPaymentLabel = 'Canceled';
  } else if (isZeroBalanceRedemption) {
    if (passCoveredCents > 0 && loyaltyDiscountCents > 0) {
      receiptPaymentLabel = 'Drink Pass + Points · $0.00 Due';
    } else if (passCoveredCents > 0) {
      receiptPaymentLabel = 'Prepaid Drink Pass · $0.00 Due';
    } else if (loyaltyDiscountCents > 0) {
      receiptPaymentLabel = 'Loyalty Points · $0.00 Due';
    } else {
      receiptPaymentLabel = 'Reward / Pass Redemption · $0.00 Due';
    }
  } else if (
    order.paymentClassification === 'simulated_sandbox' ||
    order.latestPayment?.provider === 'stripe'
  ) {
    receiptPaymentLabel = 'Stripe Sandbox · Test Only';
  } else if (order.verificationStatus === 'staff_verified') {
    receiptPaymentLabel =
      order.latestPayment?.provider === 'cash' ? 'Cash · Staff Verified' : 'KHQR · Staff Verified';
  } else if (order.verificationStatus === 'rejected') {
    receiptPaymentLabel = 'Verification Rejected';
  } else if (order.verificationStatus === 'reversed') {
    receiptPaymentLabel = 'Reversed / Refunded';
  } else {
    receiptPaymentLabel = 'CutLuy KHQR · Evidence Received';
  }

  let orderDetailPaymentStripLabel: string;
  if (isZeroBalanceRedemption) {
    if (order.status === 'canceled') {
      orderDetailPaymentStripLabel = 'Prepaid Pass / Points · Canceled';
    } else if (passCoveredCents > 0 && loyaltyDiscountCents > 0) {
      orderDetailPaymentStripLabel = 'Covered by Drink Pass & Loyalty Points · $0.00 Due';
    } else if (passCoveredCents > 0) {
      orderDetailPaymentStripLabel = 'Covered by Prepaid Drink Pass · $0.00 Due';
    } else if (loyaltyDiscountCents > 0) {
      orderDetailPaymentStripLabel = 'Covered by Loyalty Points · $0.00 Due';
    } else {
      orderDetailPaymentStripLabel = 'Covered by Reward / Pass Redemption · $0.00 Due';
    }
  } else {
    const providerLabel =
      order.latestPayment?.provider === 'cutluy'
        ? 'CutLuy KHQR'
        : order.latestPayment?.provider === 'cash'
          ? 'Counter Cash'
          : order.latestPayment?.provider === 'external_khqr'
            ? 'External KHQR'
            : order.paymentClassification === 'simulated_sandbox' ||
                order.latestPayment?.provider === 'stripe'
              ? 'Stripe Sandbox'
              : 'Counter / KHQR';
    if (order.status === 'pending_payment') {
      orderDetailPaymentStripLabel = `Payment pending · ${providerLabel}`;
    } else if (order.status === 'canceled') {
      orderDetailPaymentStripLabel =
        order.latestPayment?.status === 'succeeded' || order.verificationStatus === 'staff_verified'
          ? `Paid with ${providerLabel} · Canceled`
          : 'Unpaid · Order canceled';
    } else {
      orderDetailPaymentStripLabel = `Paid with ${providerLabel}`;
    }
  }

  const staffBadgeLabel = isZeroBalanceRedemption
    ? passCoveredCents > 0 && loyaltyDiscountCents > 0
      ? 'Pass + Points · $0.00 Due'
      : passCoveredCents > 0
        ? 'Prepaid Pass · $0.00 Due'
        : loyaltyDiscountCents > 0
          ? 'Loyalty Points · $0.00 Due'
          : 'Reward Redemption · $0.00 Due'
    : null;

  return {
    subtotalCents,
    discountCents,
    deliveryFeeCents,
    serviceChargeCents,
    exclusiveTaxCents,
    inclusiveTaxCents,
    tipCents,
    grossTotalCents,
    passCoveredCents,
    passDrinksCovered,
    passName,
    loyaltyDiscountCents,
    redeemedPoints,
    unattributedLegacyBenefitCents,
    netTotalCents,
    amountDueCents,
    checkoutCurrency,
    khrTotalRiel,
    isZeroBalanceRedemption,
    receiptPaymentLabel,
    orderDetailPaymentStripLabel,
    staffBadgeLabel
  };
}
