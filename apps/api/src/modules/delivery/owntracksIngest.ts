import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import {
  ownTracksPayloadSchema,
  type CustomerDeliveryTrackingDto,
  type TrackingFreshnessState
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { merchantMemberships } from '../../db/platformTenancySchema.js';
import {
  deliveryAssignments,
  deliveryVehicles,
  driverLatestLocations,
  driverTrackingDevices
} from '../../db/deliveryLogisticsSchema.js';
import { orders, pickupLocations } from '../../db/schema.js';
import { notFound, unauthorized } from '../../lib/errors.js';
import { canAccessBranch, type ResolvedMerchantAccess } from '../access/guard.js';
import type { DbOrTx } from '../orders/queries.js';
import { hashTrackingDeviceSecret } from './driverOpsService.js';
import { computeSpeedKmh } from './geo.js';
import { getOrDefaultMerchantDeliveryDefaults } from './quoteEngine.js';

export const ACTIVE_TRACKABLE_STATUSES = ['assigned', 'collected', 'en_route', 'arrived'] as const;
const CUSTOMER_TRACKABLE_STATUSES = ['collected', 'en_route', 'arrived'] as const;
const TRACKABLE_STAGE_PRIORITY: Record<string, number> = {
  arrived: 0,
  en_route: 1,
  collected: 2,
  assigned: 3
};

/**
 * Deterministic primary active delivery job when a driver holds multiple assignments:
 * active at-door/in-transit job (`arrived` > `en_route` > `collected` > `assigned`) comes first,
 * so customers on queued later stops cannot inspect the driver's live location while another
 * customer's delivery is actively being served.
 */
export function selectPrimaryTrackableAssignment<
  T extends {
    id: string;
    status: string;
    arrivedAt?: Date | null;
    enRouteAt?: Date | null;
    collectedAt?: Date | null;
    assignedAt: Date | null;
    createdAt: Date;
  }
>(assignments: T[]): T | null {
  if (assignments.length === 0) return null;
  const sorted = [...assignments].sort((a, b) => {
    const rankA = TRACKABLE_STAGE_PRIORITY[a.status] ?? 99;
    const rankB = TRACKABLE_STAGE_PRIORITY[b.status] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    const anchorA = (
      a.arrivedAt ??
      a.enRouteAt ??
      a.collectedAt ??
      a.assignedAt ??
      a.createdAt
    ).getTime();
    const anchorB = (
      b.arrivedAt ??
      b.enRouteAt ??
      b.collectedAt ??
      b.assignedAt ??
      b.createdAt
    ).getTime();
    if (anchorA !== anchorB) return anchorA - anchorB;
    return a.id.localeCompare(b.id);
  });
  return sorted[0] ?? null;
}
const MAX_PLAUSIBLE_SPEED_KMH = 130;
const MAX_STALE_INGEST_SECONDS = 15 * 60;
const MAX_FUTURE_SKEW_SECONDS = 120;
const MAX_ACCEPTABLE_ACCURACY_M = 250;

export function extractTrackingDeviceSecret(
  authHeader: string | undefined,
  headerDeviceSecret?: string | undefined
): string | null {
  if (headerDeviceSecret && headerDeviceSecret.trim().length > 0) {
    return headerDeviceSecret.trim();
  }
  if (!authHeader) return null;
  const trimmed = authHeader.trim();
  if (trimmed.toLowerCase().startsWith('bearer ')) {
    const token = trimmed.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  if (trimmed.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = Buffer.from(trimmed.slice(6).trim(), 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      if (colonIdx >= 0) {
        const secret = decoded.slice(colonIdx + 1).trim();
        return secret.length > 0 ? secret : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export interface OwnTracksIngestResult {
  accepted: boolean;
  reason: string;
}

export function getAssignmentTrackingWindowStart(assignment: {
  primaryTrackingStartedAt?: Date | null;
  assignedAt: Date | null;
}): Date | null {
  return assignment.primaryTrackingStartedAt ?? assignment.assignedAt;
}

export function isLocationInAssignmentWindow(
  fixTimestamp: Date,
  windowStartedAt: Date | null
): boolean {
  if (!windowStartedAt) return true;
  // OwnTracks `tst` is whole Unix seconds; any fix whose integer second is <= floor(windowStart)
  // could have been captured before the order became the driver's current primary stop.
  const cutoffFloorSec = Math.floor(windowStartedAt.getTime() / 1000);
  const fixSec = Math.floor(fixTimestamp.getTime() / 1000);
  return fixSec > cutoffFloorSec;
}

export async function ingestOwnTracksLocation(
  db: AppDb,
  params: {
    authHeader: string | undefined;
    headerDeviceSecret?: string;
    rawBody: unknown;
    now?: Date;
  }
): Promise<OwnTracksIngestResult> {
  const now = params.now ?? new Date();
  const secret = extractTrackingDeviceSecret(params.authHeader, params.headerDeviceSecret);
  if (!secret) {
    throw unauthorized('TRACKING_CREDENTIAL_REQUIRED', 'Valid device tracking credential required.');
  }

  const tokenHash = hashTrackingDeviceSecret(secret);
  const parsed = ownTracksPayloadSchema.safeParse(params.rawBody);

  return db.transaction(async (tx) => {
    // Lock device row first so concurrent revocations & uploads serialize deterministically
    const [device] = await tx
      .select()
      .from(driverTrackingDevices)
      .where(eq(driverTrackingDevices.tokenHash, tokenHash))
      .for('update')
      .limit(1);

    if (!device || !device.isActive || device.revokedAt !== null) {
      throw unauthorized(
        'TRACKING_CREDENTIAL_REVOKED',
        'Tracking device credential is invalid or revoked.'
      );
    }

    if (!parsed.success) {
      return { accepted: false, reason: 'invalid_payload' };
    }

    const payload = parsed.data;
    if (payload._type !== 'location') {
      await tx
        .update(driverTrackingDevices)
        .set({
          lastSeenAt: now,
          ...(typeof payload.batt === 'number' ? { lastBatteryPct: Math.round(payload.batt) } : {}),
          updatedAt: now
        })
        .where(eq(driverTrackingDevices.id, device.id));
      return { accepted: false, reason: 'ignored_non_location' };
    }

    if (
      typeof payload.lat !== 'number' ||
      typeof payload.lon !== 'number' ||
      typeof payload.tst !== 'number'
    ) {
      return { accepted: false, reason: 'missing_coordinates_or_timestamp' };
    }

    if (typeof payload.acc === 'number' && payload.acc > MAX_ACCEPTABLE_ACCURACY_M) {
      return { accepted: false, reason: 'accuracy_too_low' };
    }

    const fixMs = payload.tst * 1000;
    const fixDate = new Date(fixMs);
    if (fixMs > now.getTime() + MAX_FUTURE_SKEW_SECONDS * 1000) {
      return { accepted: false, reason: 'future_timestamp_rejected' };
    }
    if (now.getTime() - fixMs > MAX_STALE_INGEST_SECONDS * 1000) {
      return { accepted: false, reason: 'stale_update_rejected' };
    }

    // Lock active assignments for this driver in deterministic ID order to serialize with switches/handoff
    const activeAssignments = await tx
      .select()
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.merchantId, device.merchantId),
          eq(deliveryAssignments.assignedMembershipId, device.membershipId),
          inArray(deliveryAssignments.status, [...ACTIVE_TRACKABLE_STATUSES])
        )
      )
      .orderBy(asc(deliveryAssignments.id))
      .for('update');

    const primaryAssignment = selectPrimaryTrackableAssignment(activeAssignments);
    const trackingWindowStart = primaryAssignment
      ? getAssignmentTrackingWindowStart(primaryAssignment)
      : null;
    if (!primaryAssignment || !trackingWindowStart) {
      await tx
        .update(driverTrackingDevices)
        .set({ lastSeenAt: now, updatedAt: now })
        .where(eq(driverTrackingDevices.id, device.id));
      return { accepted: false, reason: 'no_active_assignment' };
    }

    // Prevent buffered/offline points captured before this job became current primary stop from leaking
    if (!isLocationInAssignmentWindow(fixDate, trackingWindowStart)) {
      return { accepted: false, reason: 'outside_assignment_window' };
    }

    // Lock driver's latest location row so monotonic timestamp and speed checks are atomic with upsert
    const [existingLoc] = await tx
      .select()
      .from(driverLatestLocations)
      .where(
        and(
          eq(driverLatestLocations.merchantId, device.merchantId),
          eq(driverLatestLocations.membershipId, device.membershipId)
        )
      )
      .for('update')
      .limit(1);

    const lastDeviceFixMs = device.lastAcceptedFixAt?.getTime() ?? null;
    if (
      (lastDeviceFixMs !== null && fixMs <= lastDeviceFixMs) ||
      (existingLoc && fixMs <= existingLoc.fixTimestamp.getTime())
    ) {
      return { accepted: false, reason: 'duplicate_or_out_of_order_timestamp' };
    }

    if (existingLoc) {
      const deltaSec = (fixMs - existingLoc.fixTimestamp.getTime()) / 1000;
      if (deltaSec >= 5 && existingLoc.assignmentId === primaryAssignment.id) {
        const speedKmh = computeSpeedKmh(
          {
            lat: existingLoc.latitude,
            lng: existingLoc.longitude,
            timestampMs: existingLoc.fixTimestamp.getTime()
          },
          { lat: payload.lat, lng: payload.lon, timestampMs: fixMs }
        );
        if (speedKmh !== null && speedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
          return { accepted: false, reason: 'implausible_speed_jump' };
        }
      }
    }

    const defaults = await getOrDefaultMerchantDeliveryDefaults(tx as unknown as DbOrTx, device.merchantId);
    const expiresAt = new Date(now.getTime() + defaults.locationTtlMinutes * 60_000);

    await tx
      .insert(driverLatestLocations)
      .values({
        merchantId: device.merchantId,
        membershipId: device.membershipId,
        assignmentId: primaryAssignment.id,
        deviceId: device.id,
        latitude: payload.lat,
        longitude: payload.lon,
        accuracyM: payload.acc ?? null,
        velocityKmh: payload.vel ?? null,
        batteryPct: typeof payload.batt === 'number' ? Math.round(payload.batt) : null,
        fixTimestamp: fixDate,
        receivedAt: now,
        expiresAt
      })
      .onConflictDoUpdate({
        target: [driverLatestLocations.merchantId, driverLatestLocations.membershipId],
        set: {
          assignmentId: primaryAssignment.id,
          deviceId: device.id,
          latitude: payload.lat,
          longitude: payload.lon,
          accuracyM: payload.acc ?? null,
          velocityKmh: payload.vel ?? null,
          batteryPct: typeof payload.batt === 'number' ? Math.round(payload.batt) : null,
          fixTimestamp: fixDate,
          receivedAt: now,
          expiresAt
        }
      });

    await tx
      .update(driverTrackingDevices)
      .set({
        lastSeenAt: now,
        lastAcceptedFixAt: fixDate,
        ...(typeof payload.batt === 'number' ? { lastBatteryPct: Math.round(payload.batt) } : {}),
        updatedAt: now
      })
      .where(eq(driverTrackingDevices.id, device.id));

    return { accepted: true, reason: 'stored_latest_position' };
  });
}

/**
 * Deletes precise coordinates for a specific assignment immediately when it ends or is reassigned,
 * without touching rows already bound to a newer active job on the same driver.
 */
export async function deleteLocationsForAssignment(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    assignmentId: string;
    membershipId?: string;
  }
): Promise<number> {
  const deleted = await dbOrTx
    .delete(driverLatestLocations)
    .where(
      and(
        eq(driverLatestLocations.merchantId, params.merchantId),
        eq(driverLatestLocations.assignmentId, params.assignmentId),
        ...(params.membershipId
          ? [eq(driverLatestLocations.membershipId, params.membershipId)]
          : [])
      )
    )
    .returning({ id: driverLatestLocations.id });
  return deleted.length;
}

/**
 * Deletes precise coordinates tied to a revoked OwnTracks device without clearing coordinates
 * uploaded from a replacement device.
 */
export async function deleteLocationsForRevokedDevice(
  dbOrTx: DbOrTx,
  params: {
    merchantId: string;
    deviceId: string;
  }
): Promise<number> {
  const deleted = await dbOrTx
    .delete(driverLatestLocations)
    .where(
      and(
        eq(driverLatestLocations.merchantId, params.merchantId),
        eq(driverLatestLocations.deviceId, params.deviceId)
      )
    )
    .returning({ id: driverLatestLocations.id });
  return deleted.length;
}

/**
 * Bounded, retry-safe purge of TTL-expired driver location rows.
 * Locks bounded expired candidates with FOR UPDATE SKIP LOCKED and re-checks `expires_at <= asOf`
 * on the delete so concurrent valid OwnTracks uploads extending `expires_at` preserve the newer fix.
 */
export async function purgeExpiredDriverLocations(
  db: AppDb,
  params?: {
    merchantId?: string;
    asOf?: Date;
    limit?: number;
    dryRun?: boolean;
  }
): Promise<{
  deletedCount: number;
  eligibleCount: number;
  hasMore: boolean;
}> {
  const asOf = params?.asOf ?? new Date();
  const limit = Math.min(Math.max(1, params?.limit ?? 100), 500);
  const baseWhere = and(
    lte(driverLatestLocations.expiresAt, asOf),
    ...(params?.merchantId ? [eq(driverLatestLocations.merchantId, params.merchantId)] : [])
  );

  if (params?.dryRun) {
    const candidates = await db
      .select({ id: driverLatestLocations.id })
      .from(driverLatestLocations)
      .where(baseWhere)
      .orderBy(asc(driverLatestLocations.expiresAt))
      .limit(limit + 1);
    return {
      deletedCount: 0,
      eligibleCount: Math.min(candidates.length, limit),
      hasMore: candidates.length > limit
    };
  }

  return db.transaction(async (tx) => {
    const lockedCandidates = await tx
      .select({ id: driverLatestLocations.id })
      .from(driverLatestLocations)
      .where(baseWhere)
      .orderBy(asc(driverLatestLocations.expiresAt))
      .limit(limit)
      .for('update', { skipLocked: true });

    let deletedCount = 0;
    if (lockedCandidates.length > 0) {
      const deleted = await tx
        .delete(driverLatestLocations)
        .where(
          and(
            inArray(
              driverLatestLocations.id,
              lockedCandidates.map((c) => c.id)
            ),
            lte(driverLatestLocations.expiresAt, asOf)
          )
        )
        .returning({ id: driverLatestLocations.id });
      deletedCount = deleted.length;
    }

    const remaining = await tx
      .select({ id: driverLatestLocations.id })
      .from(driverLatestLocations)
      .where(baseWhere)
      .limit(1);

    return {
      deletedCount,
      eligibleCount: lockedCandidates.length,
      hasMore: remaining.length > 0
    };
  });
}

export function classifyFreshness(
  fixTimestamp: Date | null,
  staleThresholdSeconds: number,
  now: Date
): TrackingFreshnessState {
  if (!fixTimestamp) return 'offline';
  const ageSec = (now.getTime() - fixTimestamp.getTime()) / 1000;
  if (ageSec <= staleThresholdSeconds) return 'live';
  if (ageSec <= staleThresholdSeconds * 4) return 'stale';
  return 'offline';
}

export async function getCustomerDeliveryTrackingView(
  db: AppDb,
  params: {
    merchantId: string;
    orderId: string;
    customerId: string;
    now?: Date;
  }
): Promise<CustomerDeliveryTrackingDto> {
  const now = params.now ?? new Date();
  const [orderRow] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
    .limit(1);

  if (!orderRow || orderRow.customerId !== params.customerId) {
    throw notFound('ORDER_NOT_FOUND', 'Order not found.');
  }

  const defaults = await getOrDefaultMerchantDeliveryDefaults(db, params.merchantId);

  const [assignment] = await db
    .select()
    .from(deliveryAssignments)
    .where(eq(deliveryAssignments.orderId, orderRow.id))
    .orderBy(desc(deliveryAssignments.createdAt))
    .limit(1);

  const [branchRow, driverMember, vehicleRow] = await Promise.all([
    orderRow.pickupLocationId
      ? db
          .select()
          .from(pickupLocations)
          .where(eq(pickupLocations.id, orderRow.pickupLocationId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    assignment?.assignedMembershipId
      ? db
          .select({ displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.id, assignment.assignedMembershipId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    assignment?.vehicleId
      ? db
          .select({ makeModel: deliveryVehicles.makeModel, vehicleType: deliveryVehicles.vehicleType })
          .from(deliveryVehicles)
          .where(eq(deliveryVehicles.id, assignment.vehicleId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null)
  ]);

  const isTrackingActive = Boolean(
    assignment &&
      CUSTOMER_TRACKABLE_STATUSES.includes(
        assignment.status as (typeof CUSTOMER_TRACKABLE_STATUSES)[number]
      ) &&
      orderRow.status !== 'completed' &&
      orderRow.status !== 'canceled'
  );

  let driverLocation: CustomerDeliveryTrackingDto['driverLocation'] = null;
  let lastUpdatedAt: string | null = null;
  let freshnessState: TrackingFreshnessState = 'offline';
  let effectiveTrackingActive = false;

  if (isTrackingActive && assignment?.assignedMembershipId) {
    // Only expose driver GPS to the customer whose assignment is currently the driver's primary active run
    const driverActiveJobs = await db
      .select()
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.merchantId, params.merchantId),
          eq(deliveryAssignments.assignedMembershipId, assignment.assignedMembershipId),
          inArray(deliveryAssignments.status, [...ACTIVE_TRACKABLE_STATUSES])
        )
      );
    const primaryAssignment = selectPrimaryTrackableAssignment(driverActiveJobs);

    if (primaryAssignment?.id === assignment.id) {
      effectiveTrackingActive = true;
      const [loc] = await db
        .select()
        .from(driverLatestLocations)
        .where(
          and(
            eq(driverLatestLocations.merchantId, params.merchantId),
            eq(driverLatestLocations.membershipId, assignment.assignedMembershipId),
            eq(driverLatestLocations.assignmentId, assignment.id)
          )
        )
        .limit(1);

      if (
        loc &&
        loc.expiresAt > now &&
        isLocationInAssignmentWindow(loc.fixTimestamp, getAssignmentTrackingWindowStart(primaryAssignment))
      ) {
        lastUpdatedAt = loc.fixTimestamp.toISOString();
        freshnessState = classifyFreshness(loc.fixTimestamp, defaults.staleThresholdSeconds, now);
        if (freshnessState !== 'offline') {
          driverLocation = {
            latitude: loc.latitude,
            longitude: loc.longitude,
            accuracyM: loc.accuracyM,
            velocityKmh: loc.velocityKmh,
            fixTimestamp: loc.fixTimestamp.toISOString()
          };
        }
      }
    }
  }

  const snap = orderRow.deliveryAddressSnapshotJson;
  return {
    orderId: orderRow.id,
    orderNumber: orderRow.orderNumber,
    fulfillmentMode: orderRow.fulfillmentMode,
    assignmentStatus: assignment?.status ?? null,
    trackingActive: effectiveTrackingActive,
    freshnessState,
    lastUpdatedAt,
    staleThresholdSeconds: defaults.staleThresholdSeconds,
    driverFirstName:
      effectiveTrackingActive && driverMember
        ? (driverMember.displayName.split(' ')[0] ?? driverMember.displayName)
        : null,
    vehicleLabel: effectiveTrackingActive && vehicleRow ? `${vehicleRow.makeModel}` : null,
    branchLocation: branchRow
      ? {
          name: branchRow.name,
          latitude: branchRow.latitude,
          longitude: branchRow.longitude
        }
      : null,
    destinationLocation: snap
      ? {
          addressLine: snap.addressLine,
          landmark: snap.landmark,
          latitude: snap.latitude,
          longitude: snap.longitude
        }
      : null,
    driverLocation
  };
}

export async function getDispatcherFleetView(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    branchId?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const defaults = await getOrDefaultMerchantDeliveryDefaults(db, params.merchantId);

  const assignments = await db
    .select({
      assignment: deliveryAssignments,
      orderNumber: orders.orderNumber,
      orderStatus: orders.status,
      deliveryAddressSnapshotJson: orders.deliveryAddressSnapshotJson,
      branchName: pickupLocations.name,
      branchLat: pickupLocations.latitude,
      branchLng: pickupLocations.longitude
    })
    .from(deliveryAssignments)
    .innerJoin(orders, eq(orders.id, deliveryAssignments.orderId))
    .innerJoin(pickupLocations, eq(pickupLocations.id, deliveryAssignments.branchId))
    .where(
      and(
        eq(deliveryAssignments.merchantId, params.merchantId),
        inArray(deliveryAssignments.status, [...ACTIVE_TRACKABLE_STATUSES, 'pending_dispatch', 'returning_to_branch']),
        ...(params.branchId ? [eq(deliveryAssignments.branchId, params.branchId)] : [])
      )
    )
    .orderBy(desc(deliveryAssignments.createdAt));

  const scoped = assignments.filter((row) => canAccessBranch(params.access, row.assignment.branchId));
  const driverIds = Array.from(
    new Set(
      scoped
        .map((r) => r.assignment.assignedMembershipId)
        .filter((v): v is string => Boolean(v))
    )
  );

  const [locs, members] = await Promise.all([
    driverIds.length > 0
      ? db
          .select()
          .from(driverLatestLocations)
          .where(
            and(
              eq(driverLatestLocations.merchantId, params.merchantId),
              inArray(driverLatestLocations.membershipId, driverIds)
            )
          )
      : [],
    driverIds.length > 0
      ? db
          .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(inArray(merchantMemberships.id, driverIds))
      : []
  ]);

  const locByMember = new Map(locs.map((l) => [l.membershipId, l]));
  const nameByMember = new Map(members.map((m) => [m.id, m.displayName]));

  return scoped.map((row) => {
    const dId = row.assignment.assignedMembershipId;
    const loc = dId ? locByMember.get(dId) : undefined;
    const validLoc =
      loc &&
      loc.assignmentId === row.assignment.id &&
      loc.expiresAt > now &&
      isLocationInAssignmentWindow(loc.fixTimestamp, getAssignmentTrackingWindowStart(row.assignment))
        ? loc
        : null;
    const freshnessState = classifyFreshness(
      validLoc?.fixTimestamp ?? null,
      defaults.staleThresholdSeconds,
      now
    );

    return {
      assignmentId: row.assignment.id,
      orderId: row.assignment.orderId,
      orderNumber: row.orderNumber,
      orderStatus: row.orderStatus,
      branchId: row.assignment.branchId,
      branchName: row.branchName,
      branchLatitude: row.branchLat,
      branchLongitude: row.branchLng,
      assignmentStatus: row.assignment.status,
      assignedMembershipId: dId,
      driverName: dId ? (nameByMember.get(dId) ?? 'Driver') : null,
      destination: row.deliveryAddressSnapshotJson
        ? {
            addressLine: row.deliveryAddressSnapshotJson.addressLine,
            latitude: row.deliveryAddressSnapshotJson.latitude,
            longitude: row.deliveryAddressSnapshotJson.longitude
          }
        : null,
      freshnessState,
      lastUpdatedAt: validLoc?.fixTimestamp.toISOString() ?? null,
      driverLocation: validLoc
        ? {
            latitude: validLoc.latitude,
            longitude: validLoc.longitude,
            velocityKmh: validLoc.velocityKmh,
            batteryPct: validLoc.batteryPct
          }
        : null
    };
  });
}
