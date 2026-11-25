import { describe, expect, it } from 'vitest';
import {
  computeSpeedKmh,
  haversineDistanceKm,
  isPointInPolygon,
  isWithinPhnomPenhHours
} from '../src/modules/delivery/geo.js';
import {
  classifyFreshness,
  extractTrackingDeviceSecret,
  getAssignmentTrackingWindowStart,
  isLocationInAssignmentWindow
} from '../src/modules/delivery/owntracksIngest.js';
import {
  computeDeliveryFeeForDistance,
  selectDeterministicBestBranch,
  type DeliveryBranchCandidate
} from '../src/modules/delivery/quoteEngine.js';

describe('Delivery rules & geometry', () => {
  it('computes straight-line Haversine distance and polygon containment accurately', () => {
    const bkk1 = { lat: 11.5529, lng: 104.9255 };
    const toulKork = { lat: 11.5772, lng: 104.8989 };
    const km = haversineDistanceKm(bkk1, toulKork);
    expect(km).toBeGreaterThan(3.5);
    expect(km).toBeLessThan(4.5);

    const polygon: Array<[number, number]> = [
      [104.91, 11.54],
      [104.94, 11.54],
      [104.94, 11.56],
      [104.91, 11.56]
    ];
    expect(isPointInPolygon(bkk1, polygon)).toBe(true);
    expect(isPointInPolygon(toulKork, polygon)).toBe(false);
  });

  it('evaluates Phnom Penh ICT delivery hours correctly including overnight windows', () => {
    // 07:00-20:00 ICT = 00:00-13:00 UTC
    const daytimeUtc = new Date('2026-11-24T05:00:00Z'); // 12:00 ICT
    const lateNightUtc = new Date('2026-11-24T15:00:00Z'); // 22:00 ICT
    expect(isWithinPhnomPenhHours({ open: '07:00', close: '20:00', enabled: true }, daytimeUtc)).toBe(true);
    expect(isWithinPhnomPenhHours({ open: '07:00', close: '20:00', enabled: true }, lateNightUtc)).toBe(false);
    expect(isWithinPhnomPenhHours({ open: '07:00', close: '20:00', enabled: false }, daytimeUtc)).toBe(false);
  });

  it('evaluates flat fees, straight-line distance tiers, min order, and free-delivery threshold', () => {
    const tooSmall = computeDeliveryFeeForDistance({
      feeType: 'flat',
      flatFeeCents: 150,
      distanceTiers: [],
      minOrderCents: 500,
      freeDeliveryThresholdCents: 1500,
      distanceKm: 2,
      subtotalCents: 400
    });
    expect(tooSmall.eligible).toBe(false);
    expect(tooSmall.reasonCode).toBe('BELOW_MIN_ORDER');

    const tiered = computeDeliveryFeeForDistance({
      feeType: 'distance_tiered',
      flatFeeCents: 150,
      distanceTiers: [
        { upToKm: 2, feeCents: 100 },
        { upToKm: 5, feeCents: 175 },
        { upToKm: 10, feeCents: 300 }
      ],
      minOrderCents: 300,
      freeDeliveryThresholdCents: 1500,
      distanceKm: 3.4,
      subtotalCents: 750
    });
    expect(tiered.eligible).toBe(true);
    expect(tiered.deliveryFeeCents).toBe(175);
    expect(tiered.deliveryFeeWaived).toBe(false);
    expect(tiered.feeRuleDescription).toContain('Straight-line tier');

    const waived = computeDeliveryFeeForDistance({
      feeType: 'distance_tiered',
      flatFeeCents: 150,
      distanceTiers: [{ upToKm: 5, feeCents: 175 }],
      minOrderCents: 300,
      freeDeliveryThresholdCents: 1500,
      distanceKm: 3.4,
      subtotalCents: 1600
    });
    expect(waived.eligible).toBe(true);
    expect(waived.deliveryFeeCents).toBe(0);
    expect(waived.deliveryFeeWaived).toBe(true);
  });

  it('selects preparing branch deterministically: shortest straight-line distance -> lowest fee -> lowest load -> sortOrder', () => {
    const base: DeliveryBranchCandidate = {
      branchId: 'b-1',
      branchName: 'Branch 1',
      branchAddress: 'Addr',
      branchLatitude: 11.55,
      branchLongitude: 104.92,
      sortOrder: 2,
      zoneId: 'z-1',
      zoneName: 'Zone 1',
      distanceKm: 2.5,
      deliveryFeeCents: 150,
      deliveryFeeWaived: false,
      feeRuleDescription: 'Flat',
      minOrderCents: 300,
      freeDeliveryThresholdCents: 1500,
      combinedLoadPct: 40,
      estimatedPrepMinutes: 6
    };

    const cheaperFarther = { ...base, branchId: 'b-2', deliveryFeeCents: 100, distanceKm: 3.8 };
    const sameFeeCloser = { ...base, branchId: 'b-3', deliveryFeeCents: 150, distanceKm: 1.2 };
    const sameFeeSameDistLowerLoad = {
      ...base,
      branchId: 'b-4',
      deliveryFeeCents: 150,
      distanceKm: 2.5,
      combinedLoadPct: 10
    };

    expect(selectDeterministicBestBranch([base, cheaperFarther, sameFeeCloser])?.branchId).toBe('b-3');
    expect(selectDeterministicBestBranch([base, sameFeeCloser])?.branchId).toBe('b-3');
    expect(selectDeterministicBestBranch([base, sameFeeSameDistLowerLoad])?.branchId).toBe('b-4');
  });

  it('extracts OwnTracks Basic/Bearer secrets and classifies GPS freshness & teleport speed', () => {
    const basic = `Basic ${Buffer.from('kc-drv-1234:my-secret-key').toString('base64')}`;
    expect(extractTrackingDeviceSecret(basic)).toBe('my-secret-key');
    expect(extractTrackingDeviceSecret('Bearer token-abc')).toBe('token-abc');
    expect(extractTrackingDeviceSecret(undefined)).toBeNull();

    const now = new Date('2026-11-24T10:00:00Z');
    expect(classifyFreshness(new Date('2026-11-24T09:59:30Z'), 90, now)).toBe('live');
    expect(classifyFreshness(new Date('2026-11-24T09:57:00Z'), 90, now)).toBe('stale');
    expect(classifyFreshness(new Date('2026-11-24T09:40:00Z'), 90, now)).toBe('offline');
    expect(classifyFreshness(null, 90, now)).toBe('offline');

    const speed = computeSpeedKmh(
      { lat: 11.55, lng: 104.92, timestampMs: 1_700_000_000_000 },
      { lat: 11.65, lng: 104.92, timestampMs: 1_700_000_010_000 } // ~11km in 10s = ~4000 km/h
    );
    expect(speed).toBeGreaterThan(1000);
  });

  it('conservatively validates whole-second OwnTracks tst against current primary tracking window', () => {
    const switchAtMs = new Date('2026-11-24T10:04:00.750Z');
    const switchAtExact = new Date('2026-11-24T10:04:00.000Z');
    const sameSecondFix = new Date('2026-11-24T10:04:00.000Z');
    const priorSecondFix = new Date('2026-11-24T10:03:59.000Z');
    const nextSecondFix = new Date('2026-11-24T10:04:01.000Z');

    // Same second as switch (0.750 or 0.000) could have been captured before switch -> rejected
    expect(isLocationInAssignmentWindow(priorSecondFix, switchAtMs)).toBe(false);
    expect(isLocationInAssignmentWindow(sameSecondFix, switchAtMs)).toBe(false);
    expect(isLocationInAssignmentWindow(sameSecondFix, switchAtExact)).toBe(false);
    expect(isLocationInAssignmentWindow(nextSecondFix, switchAtMs)).toBe(true);
    expect(isLocationInAssignmentWindow(nextSecondFix, switchAtExact)).toBe(true);

    const assignedAt = new Date('2026-11-24T10:00:00.200Z');
    const promotedAt = new Date('2026-11-24T10:04:00.750Z');
    expect(
      getAssignmentTrackingWindowStart({ primaryTrackingStartedAt: promotedAt, assignedAt })
    ).toEqual(promotedAt);
    expect(
      getAssignmentTrackingWindowStart({ primaryTrackingStartedAt: null, assignedAt })
    ).toEqual(assignedAt);
  });
});
