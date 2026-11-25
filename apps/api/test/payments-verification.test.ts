import { describe, expect, it } from 'vitest';
import {
  decodeBase32,
  encodeBase32,
  generateTotpCode,
  verifyTotpCode
} from '../src/modules/auth/sessionAndMfa.js';
import {
  assertRealVerifiedPaymentForEntitlement,
  isVerifiedRealRevenueOrder,
  PaymentVerificationError
} from '../src/modules/payments/verification.js';
import { OrderRealtimeHub, type OrderRealtimeEvent } from '../src/modules/realtime/hub.js';

describe('Domain 1 payment classification & Checkpoints 106-107 entitlement guard', () => {
  it('excludes Stripe Sandbox and unverified orders from verified real revenue', () => {
    expect(
      isVerifiedRealRevenueOrder({
        status: 'paid',
        paymentClassification: 'simulated_sandbox',
        verificationStatus: 'simulated_not_real'
      })
    ).toBe(false);

    expect(
      isVerifiedRealRevenueOrder({
        status: 'paid',
        paymentClassification: 'real_external',
        verificationStatus: 'provider_evidence_received'
      })
    ).toBe(false);

    expect(
      isVerifiedRealRevenueOrder({
        status: 'canceled',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      })
    ).toBe(false);

    expect(
      isVerifiedRealRevenueOrder({
        status: 'pending_payment',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      })
    ).toBe(false);

    expect(
      isVerifiedRealRevenueOrder({
        status: 'paid',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      })
    ).toBe(true);

    expect(
      isVerifiedRealRevenueOrder({
        status: 'completed',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      })
    ).toBe(true);
  });

  it('rejects simulated_sandbox and unverified payments when granting customer passes or prepaid memberships', () => {
    expect(() =>
      assertRealVerifiedPaymentForEntitlement({
        paymentClassification: 'simulated_sandbox',
        verificationStatus: 'simulated_not_real'
      })
    ).toThrowError(PaymentVerificationError);

    try {
      assertRealVerifiedPaymentForEntitlement({
        paymentClassification: 'real_external',
        verificationStatus: 'provider_evidence_received'
      });
      expect.unreachable('Expected provider_evidence_received to be rejected');
    } catch (err) {
      expect(err).toBeInstanceOf(PaymentVerificationError);
      expect((err as PaymentVerificationError).statusCode).toBe(409);
      expect((err as PaymentVerificationError).code).toBe('ENTITLEMENT_REQUIRES_VERIFIED_REAL_PAYMENT');
    }

    expect(() =>
      assertRealVerifiedPaymentForEntitlement({
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      })
    ).not.toThrow();
  });
});

describe('Domain 1 RFC 6238 TOTP MFA helpers', () => {
  it('roundtrips base32 secrets and validates TOTP codes within +/- 1 step window', () => {
    const raw = Buffer.from('kampot-coffee-mfa-seed');
    const encoded = encodeBase32(raw);
    expect(decodeBase32(encoded).toString()).toBe('kampot-coffee-mfa-seed');

    const nowMs = 1_760_000_000_000;
    const currentCode = generateTotpCode(encoded, 0, nowMs);
    const previousCode = generateTotpCode(encoded, -1, nowMs);
    const expiredCode = generateTotpCode(encoded, -3, nowMs);

    expect(currentCode).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(encoded, currentCode, nowMs)).toBe(true);
    expect(verifyTotpCode(encoded, previousCode, nowMs)).toBe(true);
    expect(verifyTotpCode(encoded, expiredCode, nowMs)).toBe(false);
    expect(verifyTotpCode(encoded, 'abc123', nowMs)).toBe(false);
  });
});

describe('Domain 1 OrderRealtimeHub tenant & branch isolation', () => {
  it('isolates customer and staff realtime events across merchants and allowed branches', () => {
    const hub = new OrderRealtimeHub();
    const custMerchantA: OrderRealtimeEvent[] = [];
    const custMerchantB: OrderRealtimeEvent[] = [];
    const staffBranch1: OrderRealtimeEvent[] = [];
    const staffBranch2: OrderRealtimeEvent[] = [];
    const staffMerchantB: OrderRealtimeEvent[] = [];

    const unsubs = [
      hub.subscribeCustomer('cust-1', 'merchant-a', (e) => custMerchantA.push(e)),
      hub.subscribeCustomer('cust-1', 'merchant-b', (e) => custMerchantB.push(e)),
      hub.subscribeStaff({ merchantId: 'merchant-a', allowedBranchIds: ['branch-1'] }, (e) =>
        staffBranch1.push(e)
      ),
      hub.subscribeStaff({ merchantId: 'merchant-a', allowedBranchIds: ['branch-2'] }, (e) =>
        staffBranch2.push(e)
      ),
      hub.subscribeStaff({ merchantId: 'merchant-b', allowedBranchIds: null }, (e) =>
        staffMerchantB.push(e)
      )
    ];

    const evt: OrderRealtimeEvent = {
      type: 'order.updated',
      merchantId: 'merchant-a',
      pickupLocationId: 'branch-1',
      orderId: 'ord-1',
      orderNumber: 'KC-2001',
      customerId: 'cust-1',
      status: 'paid',
      updatedAt: '2026-11-23T10:00:00.000Z'
    };

    hub.publishOrderEvent(evt);

    expect(custMerchantA).toEqual([evt]);
    expect(custMerchantB).toEqual([]);
    expect(staffBranch1).toEqual([evt]);
    expect(staffBranch2).toEqual([]);
    expect(staffMerchantB).toEqual([]);

    unsubs.forEach((fn) => fn());
  });
});
