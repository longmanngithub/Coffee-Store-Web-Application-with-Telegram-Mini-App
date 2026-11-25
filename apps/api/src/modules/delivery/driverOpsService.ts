import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import {
  ADMIN_TIER_PERMISSIONS,
  DEFAULT_BRANCH_TIMEZONE,
  toBranchLocalDate,
  type BranchDeliveryConfigDto,
  type BranchDeliveryReadinessRowDto,
  type DeliveryVehicleDto,
  type DriverAvailabilityStatus,
  type DriverAvailabilitySummaryDto,
  type DriverDocumentDto,
  type DriverExpenseDto,
  type DriverOnboardingQrDto,
  type DriverSafetyCheckDto,
  type DriverTrackingDeviceDto
} from '@coffee/shared';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles
} from '../../db/platformTenancySchema.js';
import { mediaAssets } from '../../db/catalogRecipesSchema.js';
import { staffPrivateMediaFiles, staffShifts } from '../../db/staffOpsSchema.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  deliveryAssignments,
  deliveryVehicles,
  driverDocuments,
  driverExpenses,
  driverOnboardingTokens,
  driverProfiles,
  driverSafetyChecks,
  driverTrackingDevices
} from '../../db/deliveryLogisticsSchema.js';
import { authUsers, pickupLocations } from '../../db/schema.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { storePrivateEvidenceImage } from '../../lib/storage.js';
import { canAccessBranch, type ResolvedMerchantAccess } from '../access/guard.js';
import { resolveEffectivePermissionsWithOpa } from '../access/opaEngine.js';
import { recordAuditLog } from '../audit/logger.js';
import type { DbOrTx } from '../orders/queries.js';
import { deleteLocationsForRevokedDevice } from './owntracksIngest.js';
import { getOrDefaultMerchantDeliveryDefaults } from './quoteEngine.js';

const ACTIVE_ASSIGNMENT_STATUSES = [
  'assigned',
  'collected',
  'en_route',
  'arrived',
  'redelivery_scheduled',
  'returning_to_branch'
] as const;

export function hashTrackingDeviceSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

export async function assertCanManageMemberInScope(
  db: DbOrTx,
  access: ResolvedMerchantAccess,
  targetMembershipId: string,
  options?: { branchId?: string; requireActive?: boolean }
) {
  const [member] = await db
    .select()
    .from(merchantMemberships)
    .where(
      and(
        eq(merchantMemberships.id, targetMembershipId),
        eq(merchantMemberships.merchantId, access.merchantId)
      )
    )
    .limit(1);

  if (!member) {
    throw notFound('MEMBER_NOT_FOUND', 'Target staff member was not found.');
  }
  if (options?.requireActive !== false && !member.isActive) {
    throw conflict('MEMBER_INACTIVE', 'Target staff member is inactive.');
  }

  const scopes =
    member.branchScopeMode === 'selected_branches'
      ? await db
          .select({ branchId: membershipBranchScopes.branchId })
          .from(membershipBranchScopes)
          .where(eq(membershipBranchScopes.membershipId, member.id))
      : [];
  const memberBranchIds = scopes.map((s) => s.branchId);

  if (options?.branchId) {
    if (!canAccessBranch(access, options.branchId)) {
      throw forbidden('BRANCH_ACCESS_DENIED', 'Target branch is outside your branch scope.');
    }
    if (
      member.branchScopeMode === 'selected_branches' &&
      !memberBranchIds.includes(options.branchId)
    ) {
      throw conflict(
        'DRIVER_BRANCH_MISMATCH',
        'Target staff member is not assigned to the selected branch.'
      );
    }
  }

  if (access.branchScopeMode === 'selected_branches') {
    if (member.branchScopeMode !== 'selected_branches') {
      throw forbidden(
        'BRANCH_ACCESS_DENIED',
        'Branch-scoped staff cannot manage merchant-wide members.'
      );
    }
    const allowedSet = new Set(access.allowedBranchIds);
    const hasOverlap = memberBranchIds.some((b) => allowedSet.has(b));
    if (!hasOverlap) {
      throw forbidden(
        'BRANCH_ACCESS_DENIED',
        'Target staff member is outside your managed branches.'
      );
    }
  }

  return { member, memberBranchIds };
}

export interface DriverEligibilityEvaluation {
  eligible: boolean;
  reasons: string[];
  hasActiveShift: boolean;
  hasValidSafetyCheck: boolean;
  hasExpiredDocuments: boolean;
  activeJobsCount: number;
  maxActiveJobs: number;
  availabilityStatus: DriverAvailabilityStatus;
  defaultVehicleId: string | null;
  defaultVehicleLabel: string | null;
}

export async function evaluateDriverEligibility(
  db: DbOrTx,
  params: {
    merchantId: string;
    membershipId: string;
    branchId: string;
    now?: Date;
  }
): Promise<DriverEligibilityEvaluation> {
  const now = params.now ?? new Date();
  const defaults = await getOrDefaultMerchantDeliveryDefaults(db, params.merchantId);
  const localShiftDate = toBranchLocalDate(now, DEFAULT_BRANCH_TIMEZONE);

  const [memberRows, profileRows, scopeRows, shiftRows, activeJobsRows, vehicleRows, docRows, safetyRows] =
    await Promise.all([
      db
        .select({
          membership: merchantMemberships,
          roleKey: merchantRoles.roleKey,
          permissionsJson: merchantRoles.permissionsJson
        })
        .from(merchantMemberships)
        .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
        .where(
          and(
            eq(merchantMemberships.id, params.membershipId),
            eq(merchantMemberships.merchantId, params.merchantId)
          )
        )
        .limit(1),
      db
        .select()
        .from(driverProfiles)
        .where(
          and(
            eq(driverProfiles.merchantId, params.merchantId),
            eq(driverProfiles.membershipId, params.membershipId)
          )
        )
        .limit(1),
      db
        .select()
        .from(membershipBranchScopes)
        .where(eq(membershipBranchScopes.membershipId, params.membershipId)),
      db
        .select()
        .from(staffShifts)
        .where(
          and(
            eq(staffShifts.merchantId, params.merchantId),
            eq(staffShifts.membershipId, params.membershipId),
            eq(staffShifts.branchId, params.branchId),
            eq(staffShifts.status, 'published'),
            lte(staffShifts.startsAt, now),
            gte(staffShifts.endsAt, now)
          )
        )
        .limit(1),
      db
        .select({ id: deliveryAssignments.id })
        .from(deliveryAssignments)
        .where(
          and(
            eq(deliveryAssignments.merchantId, params.merchantId),
            eq(deliveryAssignments.assignedMembershipId, params.membershipId),
            inArray(deliveryAssignments.status, [...ACTIVE_ASSIGNMENT_STATUSES])
          )
        ),
      db
        .select()
        .from(deliveryVehicles)
        .where(
          and(
            eq(deliveryVehicles.merchantId, params.merchantId),
            eq(deliveryVehicles.assignedMembershipId, params.membershipId),
            eq(deliveryVehicles.status, 'active')
          )
        ),
      db
        .select()
        .from(driverDocuments)
        .where(
          and(
            eq(driverDocuments.merchantId, params.merchantId),
            eq(driverDocuments.membershipId, params.membershipId)
          )
        ),
      db
        .select()
        .from(driverSafetyChecks)
        .where(
          and(
            eq(driverSafetyChecks.merchantId, params.merchantId),
            eq(driverSafetyChecks.membershipId, params.membershipId),
            eq(driverSafetyChecks.localShiftDate, localShiftDate)
          )
        )
        .orderBy(desc(driverSafetyChecks.checkedAt))
        .limit(1)
    ]);

  const reasons: string[] = [];
  const member = memberRows[0];
  if (!member || !member.membership.isActive) {
    reasons.push('Driver membership is inactive or not found.');
  } else {
    const perms = resolveEffectivePermissionsWithOpa(
      Array.isArray(member.permissionsJson) ? member.permissionsJson : [],
      member.roleKey ?? undefined,
      { stripPlatform: true }
    );
    if (!perms.has('delivery.driver.access')) {
      reasons.push('Staff role lacks delivery.driver.access permission.');
    }
    if (
      member.membership.branchScopeMode === 'selected_branches' &&
      !scopeRows.some((s) => s.branchId === params.branchId)
    ) {
      reasons.push('Driver is not assigned to this branch.');
    }
  }

  const profile = profileRows[0];
  const availabilityStatus: DriverAvailabilityStatus = profile?.availabilityStatus ?? 'offline';
  const maxActiveJobs = profile?.maxActiveJobs ?? 2;
  const activeJobsCount = activeJobsRows.length;

  if (profile && !profile.isDeliveryEligible) {
    reasons.push('Driver profile is marked ineligible for delivery.');
  }
  if (availabilityStatus !== 'available') {
    reasons.push(`Driver availability is "${availabilityStatus}" (must be available).`);
  }
  if (activeJobsCount >= maxActiveJobs) {
    reasons.push(`Active job capacity reached (${activeJobsCount}/${maxActiveJobs}).`);
  }

  const hasActiveShift = shiftRows.length > 0;
  if (!hasActiveShift) {
    reasons.push('No active published shift at this branch right now.');
  }

  let selectedVehicle =
    (profile?.defaultVehicleId
      ? vehicleRows.find((v) => v.id === profile.defaultVehicleId)
      : undefined) ?? vehicleRows[0];

  if (!selectedVehicle && profile?.defaultVehicleId) {
    const [explicitVeh] = await db
      .select()
      .from(deliveryVehicles)
      .where(
        and(
          eq(deliveryVehicles.id, profile.defaultVehicleId),
          eq(deliveryVehicles.merchantId, params.merchantId),
          eq(deliveryVehicles.status, 'active')
        )
      )
      .limit(1);
    selectedVehicle = explicitVeh;
  }

  if (defaults.requireVehicle && !selectedVehicle) {
    reasons.push('No active assigned vehicle.');
  }

  const hasExpiredDocuments = docRows.some(
    (d) => d.expiresAt !== null && d.expiresAt.getTime() <= now.getTime()
  );
  if (defaults.requireValidDocuments) {
    if (docRows.length === 0) {
      reasons.push('Missing required driver compliance documents.');
    } else if (hasExpiredDocuments) {
      reasons.push('One or more driver compliance documents are expired.');
    }
  }

  const latestSafety = safetyRows[0];
  const hasValidSafetyCheck = Boolean(latestSafety?.passed);
  if (defaults.requirePreshiftSafetyCheck && !hasValidSafetyCheck) {
    reasons.push('Today’s pre-shift safety check has not been passed.');
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    hasActiveShift,
    hasValidSafetyCheck,
    hasExpiredDocuments,
    activeJobsCount,
    maxActiveJobs,
    availabilityStatus,
    defaultVehicleId: selectedVehicle?.id ?? null,
    defaultVehicleLabel: selectedVehicle
      ? `${selectedVehicle.makeModel} (${selectedVehicle.plateNumber})`
      : null
  };
}

export async function listBranchDriversWithEligibility(
  db: AppDb,
  params: {
    merchantId: string;
    branchId: string;
    now?: Date;
  }
): Promise<DriverAvailabilitySummaryDto[]> {
  const now = params.now ?? new Date();
  const [members, devices] = await Promise.all([
    db
      .select({
        membership: merchantMemberships,
        roleKey: merchantRoles.roleKey,
        permissionsJson: merchantRoles.permissionsJson
      })
      .from(merchantMemberships)
      .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
      .where(
        and(
          eq(merchantMemberships.merchantId, params.merchantId),
          eq(merchantMemberships.isActive, true)
        )
      )
      .orderBy(asc(merchantMemberships.displayName)),
    db
      .select({
        membershipId: driverTrackingDevices.membershipId,
        id: driverTrackingDevices.id
      })
      .from(driverTrackingDevices)
      .where(
        and(
          eq(driverTrackingDevices.merchantId, params.merchantId),
          eq(driverTrackingDevices.isActive, true),
          isNull(driverTrackingDevices.revokedAt)
        )
      )
  ]);

  const deviceCountByMember = new Map<string, number>();
  for (const d of devices) {
    deviceCountByMember.set(d.membershipId, (deviceCountByMember.get(d.membershipId) ?? 0) + 1);
  }

  const driverCandidates = members.filter((m) => {
    const perms = resolveEffectivePermissionsWithOpa(
      Array.isArray(m.permissionsJson) ? m.permissionsJson : [],
      m.roleKey ?? undefined,
      { stripPlatform: true }
    );
    return m.roleKey === 'driver' || perms.has('delivery.driver.access');
  });

  if (driverCandidates.length === 0) {
    return [];
  }

  const candidateIds = driverCandidates.map((m) => m.membership.id);
  const localShiftDate = toBranchLocalDate(now, DEFAULT_BRANCH_TIMEZONE);

  const [
    defaults,
    profileRows,
    scopeRows,
    shiftRows,
    activeJobsRows,
    vehicleRows,
    docRows,
    safetyRows
  ] = await Promise.all([
    getOrDefaultMerchantDeliveryDefaults(db, params.merchantId),
    db
      .select()
      .from(driverProfiles)
      .where(
        and(
          eq(driverProfiles.merchantId, params.merchantId),
          inArray(driverProfiles.membershipId, candidateIds)
        )
      ),
    db
      .select()
      .from(membershipBranchScopes)
      .where(inArray(membershipBranchScopes.membershipId, candidateIds)),
    db
      .select()
      .from(staffShifts)
      .where(
        and(
          eq(staffShifts.merchantId, params.merchantId),
          inArray(staffShifts.membershipId, candidateIds),
          eq(staffShifts.branchId, params.branchId),
          eq(staffShifts.status, 'published'),
          lte(staffShifts.startsAt, now),
          gte(staffShifts.endsAt, now)
        )
      ),
    db
      .select({ assignedMembershipId: deliveryAssignments.assignedMembershipId })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.merchantId, params.merchantId),
          inArray(deliveryAssignments.assignedMembershipId, candidateIds),
          inArray(deliveryAssignments.status, [...ACTIVE_ASSIGNMENT_STATUSES])
        )
      ),
    db
      .select()
      .from(deliveryVehicles)
      .where(
        and(
          eq(deliveryVehicles.merchantId, params.merchantId),
          eq(deliveryVehicles.status, 'active')
        )
      ),
    db
      .select()
      .from(driverDocuments)
      .where(
        and(
          eq(driverDocuments.merchantId, params.merchantId),
          inArray(driverDocuments.membershipId, candidateIds)
        )
      ),
    db
      .select()
      .from(driverSafetyChecks)
      .where(
        and(
          eq(driverSafetyChecks.merchantId, params.merchantId),
          inArray(driverSafetyChecks.membershipId, candidateIds),
          eq(driverSafetyChecks.localShiftDate, localShiftDate)
        )
      )
      .orderBy(desc(driverSafetyChecks.checkedAt))
  ]);

  const profileByMember = new Map(profileRows.map((p) => [p.membershipId, p]));
  const scopesByMember = new Map<string, Set<string>>();
  for (const s of scopeRows) {
    let set = scopesByMember.get(s.membershipId);
    if (!set) {
      set = new Set<string>();
      scopesByMember.set(s.membershipId, set);
    }
    set.add(s.branchId);
  }
  const activeShiftMembers = new Set(shiftRows.map((s) => s.membershipId));
  const activeJobsCountByMember = new Map<string, number>();
  for (const j of activeJobsRows) {
    if (j.assignedMembershipId) {
      activeJobsCountByMember.set(
        j.assignedMembershipId,
        (activeJobsCountByMember.get(j.assignedMembershipId) ?? 0) + 1
      );
    }
  }
  const vehicleById = new Map(vehicleRows.map((v) => [v.id, v]));
  const vehiclesByMember = new Map<string, Array<typeof deliveryVehicles.$inferSelect>>();
  for (const v of vehicleRows) {
    if (v.assignedMembershipId) {
      const list = vehiclesByMember.get(v.assignedMembershipId) ?? [];
      list.push(v);
      vehiclesByMember.set(v.assignedMembershipId, list);
    }
  }
  const docsByMember = new Map<string, Array<typeof driverDocuments.$inferSelect>>();
  for (const d of docRows) {
    const list = docsByMember.get(d.membershipId) ?? [];
    list.push(d);
    docsByMember.set(d.membershipId, list);
  }
  const latestSafetyByMember = new Map<string, typeof driverSafetyChecks.$inferSelect>();
  for (const s of safetyRows) {
    if (!latestSafetyByMember.has(s.membershipId)) {
      latestSafetyByMember.set(s.membershipId, s);
    }
  }

  return driverCandidates.map((m) => {
    const reasons: string[] = [];
    const memberPerms = resolveEffectivePermissionsWithOpa(
      Array.isArray(m.permissionsJson) ? m.permissionsJson : [],
      m.roleKey ?? undefined,
      { stripPlatform: true }
    );
    if (!memberPerms.has('delivery.driver.access')) {
      reasons.push('Staff role lacks delivery.driver.access permission.');
    }
    if (
      m.membership.branchScopeMode === 'selected_branches' &&
      !scopesByMember.get(m.membership.id)?.has(params.branchId)
    ) {
      reasons.push('Driver is not assigned to this branch.');
    }

    const profile = profileByMember.get(m.membership.id);
    const availabilityStatus: DriverAvailabilityStatus = profile?.availabilityStatus ?? 'offline';
    const maxActiveJobs = profile?.maxActiveJobs ?? 2;
    const activeJobsCount = activeJobsCountByMember.get(m.membership.id) ?? 0;

    if (profile && !profile.isDeliveryEligible) {
      reasons.push('Driver profile is marked ineligible for delivery.');
    }
    if (availabilityStatus !== 'available') {
      reasons.push(`Driver availability is "${availabilityStatus}" (must be available).`);
    }
    if (activeJobsCount >= maxActiveJobs) {
      reasons.push(`Active job capacity reached (${activeJobsCount}/${maxActiveJobs}).`);
    }

    const hasActiveShift = activeShiftMembers.has(m.membership.id);
    if (!hasActiveShift) {
      reasons.push('No active published shift at this branch right now.');
    }

    const memberVehicles = vehiclesByMember.get(m.membership.id) ?? [];
    const selectedVehicle =
      (profile?.defaultVehicleId ? vehicleById.get(profile.defaultVehicleId) : undefined) ??
      memberVehicles[0];
    if (defaults.requireVehicle && !selectedVehicle) {
      reasons.push('No active assigned vehicle.');
    }

    const memberDocs = docsByMember.get(m.membership.id) ?? [];
    const hasExpiredDocuments = memberDocs.some(
      (d) => d.expiresAt !== null && d.expiresAt.getTime() <= now.getTime()
    );
    if (defaults.requireValidDocuments) {
      if (memberDocs.length === 0) {
        reasons.push('Missing required driver compliance documents.');
      } else if (hasExpiredDocuments) {
        reasons.push('One or more driver compliance documents are expired.');
      }
    }

    const latestSafety = latestSafetyByMember.get(m.membership.id);
    const hasValidSafetyCheck = Boolean(latestSafety?.passed);
    if (defaults.requirePreshiftSafetyCheck && !hasValidSafetyCheck) {
      reasons.push('Today’s pre-shift safety check has not been passed.');
    }

    return {
      membershipId: m.membership.id,
      displayName: m.membership.displayName,
      email: m.membership.email,
      availabilityStatus,
      maxActiveJobs,
      activeJobsCount,
      eligible: reasons.length === 0,
      unavailabilityReasons: reasons,
      hasActiveShift,
      hasValidSafetyCheck,
      hasExpiredDocuments,
      defaultVehicleId: selectedVehicle?.id ?? null,
      defaultVehicleLabel: selectedVehicle
        ? `${selectedVehicle.makeModel} (${selectedVehicle.plateNumber})`
        : null,
      pairedDeviceCount: deviceCountByMember.get(m.membership.id) ?? 0
    };
  });
}

export async function pairDriverTrackingDevice(
  db: AppDb,
  params: {
    merchantId: string;
    membershipId: string;
    deviceLabel: string;
    platform: 'ios' | 'android' | 'other';
    pairedByUserId: string;
  }
): Promise<{
  device: DriverTrackingDeviceDto;
  deviceSecret: string;
  owntracksConfig: {
    mode: 'http';
    username: string;
    deviceId: string;
    endpointPath: string;
  };
}> {
  const [member] = await db
    .select()
    .from(merchantMemberships)
    .where(
      and(
        eq(merchantMemberships.id, params.membershipId),
        eq(merchantMemberships.merchantId, params.merchantId)
      )
    )
    .limit(1);

  if (!member) {
    throw notFound('MEMBER_NOT_FOUND', 'Driver membership not found.');
  }

  const deviceCode = `kc-drv-${crypto.randomBytes(4).toString('hex')}`;
  const deviceSecret = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashTrackingDeviceSecret(deviceSecret);

  const [created] = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(driverTrackingDevices)
      .values({
        merchantId: params.merchantId,
        membershipId: params.membershipId,
        deviceCode,
        deviceLabel: params.deviceLabel,
        platform: params.platform,
        tokenHash,
        isActive: true,
        pairedByUserId: params.pairedByUserId
      })
      .returning();

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      actorUserId: params.pairedByUserId,
      actorType: 'merchant_staff',
      action: 'delivery.tracking_device.paired',
      targetType: 'driver_tracking_device',
      targetId: row!.id,
      metadata: {
        membershipId: params.membershipId,
        deviceCode,
        platform: params.platform
      }
    });
    return [row!];
  });

  return {
    device: {
      id: created!.id,
      membershipId: created!.membershipId,
      driverName: member.displayName,
      deviceCode: created!.deviceCode,
      deviceLabel: created!.deviceLabel,
      platform: created!.platform as 'ios' | 'android' | 'other',
      isActive: created!.isActive,
      revokedAt: created!.revokedAt?.toISOString() ?? null,
      revokedReason: created!.revokedReason,
      lastSeenAt: created!.lastSeenAt?.toISOString() ?? null,
      lastBatteryPct: created!.lastBatteryPct,
      createdAt: created!.createdAt.toISOString()
    },
    deviceSecret,
    owntracksConfig: {
      mode: 'http',
      username: deviceCode,
      deviceId: deviceCode.slice(-2),
      endpointPath: '/api/delivery/tracking/owntracks'
    }
  };
}

export async function revokeDriverTrackingDevice(
  db: AppDb,
  params: {
    merchantId: string;
    deviceId: string;
    reason: string;
    actorUserId: string;
    access?: ResolvedMerchantAccess;
  }
) {
  const now = new Date();
  const [updated] = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(driverTrackingDevices)
      .where(
        and(
          eq(driverTrackingDevices.id, params.deviceId),
          eq(driverTrackingDevices.merchantId, params.merchantId)
        )
      )
      .for('update')
      .limit(1);

    if (!existing) {
      throw notFound('DEVICE_NOT_FOUND', 'Tracking device not found.');
    }
    if (params.access) {
      await assertCanManageMemberInScope(tx, params.access, existing.membershipId, {
        requireActive: false
      });
    }

    const [row] = await tx
      .update(driverTrackingDevices)
      .set({
        isActive: false,
        revokedAt: now,
        revokedReason: params.reason,
        updatedAt: now
      })
      .where(eq(driverTrackingDevices.id, existing.id))
      .returning();

    // Immediately delete live location rows attributed to the revoked device
    await deleteLocationsForRevokedDevice(tx, {
      merchantId: params.merchantId,
      deviceId: existing.id
    });

    if (!row) {
      throw notFound('DEVICE_NOT_FOUND', 'Tracking device not found.');
    }

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'delivery.tracking_device.revoked',
      targetType: 'driver_tracking_device',
      targetId: row.id,
      metadata: { deviceCode: row.deviceCode, reason: params.reason }
    });
    return [row];
  });

  return updated!;
}

export async function savePrivateDeliveryMedia(
  db: DbOrTx,
  env: AppEnv,
  params: {
    merchantId: string;
    branchId: string;
    slug: string;
    title: string;
    imageDataUrl: string;
    uploadedByUserId: string;
  },
  storageFetch?: typeof fetch
): Promise<string> {
  const stored = await storePrivateEvidenceImage(
    env,
    {
      merchantId: params.merchantId,
      branchId: params.branchId,
      slug: params.slug,
      imagePath: params.imageDataUrl
    },
    storageFetch
  );

  const assetId = crypto.randomUUID();
  const privateUrl = `/api/staff/delivery/private-media/${assetId}`;

  await db.insert(mediaAssets).values({
    id: assetId,
    merchantId: params.merchantId,
    folder: 'checklists',
    title: params.title,
    altText: params.title,
    tagsJson: ['delivery_private', params.branchId],
    originalUrl: privateUrl,
    variantsJson: { thumb: privateUrl, medium: privateUrl, large: privateUrl },
    mimeType: stored.mimeType,
    width: stored.width,
    height: stored.height,
    byteSize: stored.byteSize,
    uploadedByUserId: params.uploadedByUserId
  });

  const [privRow] = await db
    .insert(staffPrivateMediaFiles)
    .values({
      merchantId: params.merchantId,
      assetId,
      branchId: params.branchId,
      branchOwnershipStatus: 'verified',
      candidateBranchIdsJson: [params.branchId],
      storageMode: stored.storageMode,
      migrationStep: 'complete',
      privateVerifiedAt: new Date(),
      revocationVerifiedAt: new Date(),
      privateBucket: stored.privateBucket,
      privateObjectKey: stored.privateObjectKey,
      sharedReferencesJson: [],
      mimeType: stored.mimeType,
      byteSize: stored.byteSize,
      contentBase64: stored.contentBase64,
      publicAccessRevoked: true,
      revokedAt: new Date()
    })
    .returning({ id: staffPrivateMediaFiles.id });

  return privRow!.id;
}

export async function getBranchDeliveryConfigs(
  db: AppDb,
  params: {
    merchantId: string;
    allowedBranchIds: string[] | null;
  }
): Promise<BranchDeliveryConfigDto[]> {
  const defaults = await getOrDefaultMerchantDeliveryDefaults(db, params.merchantId);
  const [branches, configs, zones] = await Promise.all([
    db
      .select()
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, params.merchantId))
      .orderBy(asc(pickupLocations.sortOrder)),
    db
      .select()
      .from(branchDeliveryConfigs)
      .where(eq(branchDeliveryConfigs.merchantId, params.merchantId)),
    db
      .select()
      .from(branchDeliveryZones)
      .where(eq(branchDeliveryZones.merchantId, params.merchantId))
      .orderBy(asc(branchDeliveryZones.priority), asc(branchDeliveryZones.createdAt))
  ]);

  const cfgMap = new Map(configs.map((c) => [c.branchId, c]));
  const zonesMap = new Map<string, Array<typeof branchDeliveryZones.$inferSelect>>();
  for (const z of zones) {
    const arr = zonesMap.get(z.branchId) ?? [];
    arr.push(z);
    zonesMap.set(z.branchId, arr);
  }

  return branches
    .filter((b) => params.allowedBranchIds === null || params.allowedBranchIds.includes(b.id))
    .map((b) => {
      const cfg = cfgMap.get(b.id);
      const bZones = zonesMap.get(b.id) ?? [];
      return {
        branchId: b.id,
        branchName: b.name,
        district: b.district,
        isOpen: b.isOpen,
        deliveryEnabled: cfg ? cfg.deliveryEnabled : defaults.deliveryEnabledDefault,
        feeTypeOverride: cfg?.feeTypeOverride ?? null,
        flatFeeCentsOverride: cfg?.flatFeeCentsOverride ?? null,
        distanceTiersOverride: cfg?.distanceTiersOverrideJson ?? null,
        minOrderCentsOverride: cfg?.minOrderCentsOverride ?? null,
        freeDeliveryThresholdCentsOverride: cfg?.freeDeliveryThresholdCentsOverride ?? null,
        maxActiveDeliveriesOverride: cfg?.maxActiveDeliveriesOverride ?? null,
        hoursOverride: cfg?.hoursOverrideJson ?? null,
        effectiveFeeType: cfg?.feeTypeOverride ?? defaults.feeType,
        effectiveFlatFeeCents: cfg?.flatFeeCentsOverride ?? defaults.flatFeeCents,
        effectiveMinOrderCents: cfg?.minOrderCentsOverride ?? defaults.minOrderCents,
        effectiveFreeDeliveryThresholdCents:
          cfg?.freeDeliveryThresholdCentsOverride !== undefined
            ? cfg.freeDeliveryThresholdCentsOverride
            : defaults.freeDeliveryThresholdCents,
        effectiveMaxActiveDeliveries:
          cfg?.maxActiveDeliveriesOverride ?? defaults.maxActiveDeliveriesPerBranch,
        effectiveHours: cfg?.hoursOverrideJson ?? defaults.defaultHoursJson,
        zones: bZones.map((z) => ({
          id: z.id,
          merchantId: z.merchantId,
          branchId: z.branchId,
          name: z.name,
          zoneType: z.zoneType,
          radiusKm: z.radiusKm,
          polygon: z.polygonJson ?? null,
          priority: z.priority,
          feeOverrideType: (z.feeOverrideType as BranchDeliveryConfigDto['effectiveFeeType'] | null) ?? null,
          flatFeeCentsOverride: z.flatFeeCentsOverride,
          distanceTiersOverride: z.distanceTiersOverrideJson ?? null,
          minOrderCentsOverride: z.minOrderCentsOverride,
          freeDeliveryThresholdCentsOverride: z.freeDeliveryThresholdCentsOverride,
          isActive: z.isActive,
          createdAt: z.createdAt.toISOString(),
          updatedAt: z.updatedAt.toISOString()
        })),
        readinessHandoffCheckedAt: cfg?.readinessHandoffCheckedAt?.toISOString() ?? null,
        updatedAt: (cfg?.updatedAt ?? b.updatedAt).toISOString()
      };
    });
}

export async function getBranchDeliveryReadiness(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    now?: Date;
  }
): Promise<BranchDeliveryReadinessRowDto[]> {
  const now = params.now ?? new Date();
  const allowedBranchIds =
    params.access.branchScopeMode === 'all_branches' ? null : params.access.allowedBranchIds;
  const configs = await getBranchDeliveryConfigs(db, {
    merchantId: params.merchantId,
    allowedBranchIds
  });

  const [members, scopes, devices, profiles] = await Promise.all([
    db
      .select({
        membership: merchantMemberships,
        roleKey: merchantRoles.roleKey,
        permissionsJson: merchantRoles.permissionsJson
      })
      .from(merchantMemberships)
      .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
      .where(
        and(
          eq(merchantMemberships.merchantId, params.merchantId),
          eq(merchantMemberships.isActive, true)
        )
      ),
    db.select().from(membershipBranchScopes),
    db
      .select()
      .from(driverTrackingDevices)
      .where(
        and(
          eq(driverTrackingDevices.merchantId, params.merchantId),
          eq(driverTrackingDevices.isActive, true),
          isNull(driverTrackingDevices.revokedAt)
        )
      ),
    db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.merchantId, params.merchantId))
  ]);

  const scopesByMember = new Map<string, Set<string>>();
  for (const s of scopes) {
    const set = scopesByMember.get(s.membershipId) ?? new Set<string>();
    set.add(s.branchId);
    scopesByMember.set(s.membershipId, set);
  }
  const devicesByMember = new Map<string, number>();
  for (const d of devices) {
    devicesByMember.set(d.membershipId, (devicesByMember.get(d.membershipId) ?? 0) + 1);
  }
  const profileByMember = new Map(profiles.map((p) => [p.membershipId, p]));

  const driverMembers = members.filter((m) => {
    const perms = resolveEffectivePermissionsWithOpa(
      Array.isArray(m.permissionsJson) ? m.permissionsJson : [],
      m.roleKey ?? undefined,
      { stripPlatform: true }
    );
    return m.roleKey === 'driver' || perms.has('delivery.driver.access');
  });

  return configs.map((c) => {
    const branchDrivers = driverMembers.filter((m) => {
      const prof = profileByMember.get(m.membership.id);
      if (prof && !prof.isDeliveryEligible) return false;
      if (m.membership.branchScopeMode === 'all_branches') return true;
      return scopesByMember.get(m.membership.id)?.has(c.branchId) ?? false;
    });
    const pairedDevicesCount = branchDrivers.reduce(
      (sum, m) => sum + (devicesByMember.get(m.membership.id) ?? 0),
      0
    );
    const zonesConfigured = c.zones.some((z) => z.isActive);
    const feesConfigured = c.effectiveFlatFeeCents >= 0 || c.effectiveFeeType === 'distance_tiered';
    const hoursConfigured = Boolean(c.effectiveHours.open && c.effectiveHours.close);
    const handoffCheckCompleted = Boolean(c.readinessHandoffCheckedAt);

    return {
      branchId: c.branchId,
      branchName: c.branchName,
      district: c.district,
      isOpen: c.isOpen,
      deliveryEnabled: c.deliveryEnabled,
      zonesConfigured,
      zonesCount: c.zones.filter((z) => z.isActive).length,
      feesConfigured,
      hoursConfigured,
      eligibleDriversCount: branchDrivers.length,
      pairedDevicesCount,
      handoffCheckCompleted,
      handoffCheckedAt: c.readinessHandoffCheckedAt,
      readyForActivation:
        c.isOpen &&
        zonesConfigured &&
        feesConfigured &&
        hoursConfigured &&
        branchDrivers.length > 0 &&
        pairedDevicesCount > 0 &&
        handoffCheckCompleted
    };
  });
}

export async function reviewDriverExpense(
  db: AppDb,
  params: {
    merchantId: string;
    expenseId: string;
    decision: 'approved' | 'rejected';
    reviewNote?: string;
    externalPayoutReference?: string;
    access: ResolvedMerchantAccess;
    actorUserId: string;
  }
): Promise<DriverExpenseDto> {
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(driverExpenses)
      .where(
        and(eq(driverExpenses.id, params.expenseId), eq(driverExpenses.merchantId, params.merchantId))
      )
      .for('update')
      .limit(1);

    if (!existing) {
      throw notFound('EXPENSE_NOT_FOUND', 'Expense request not found.');
    }
    if (!canAccessBranch(params.access, existing.branchId)) {
      throw notFound('EXPENSE_NOT_FOUND', 'Expense is outside your branch scope.');
    }
    if (existing.status !== 'pending') {
      throw conflict('EXPENSE_ALREADY_REVIEWED', `Expense is already ${existing.status}.`);
    }

    const [saved] = await tx
      .update(driverExpenses)
      .set({
        status: params.decision,
        reviewedByUserId: params.actorUserId,
        reviewedAt: now,
        reviewNote: params.reviewNote ?? null,
        externalPayoutReference:
          params.decision === 'approved' ? (params.externalPayoutReference ?? null) : null,
        updatedAt: now
      })
      .where(eq(driverExpenses.id, existing.id))
      .returning();

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: existing.branchId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: `delivery.expense.${params.decision}`,
      targetType: 'driver_expense',
      targetId: existing.id,
      metadata: {
        amountCents: existing.amountCents,
        currency: existing.currency,
        externalPayoutReference: params.externalPayoutReference ?? null
      }
    });
    return saved!;
  });

  const [member, branch] = await Promise.all([
    db
      .select({ displayName: merchantMemberships.displayName })
      .from(merchantMemberships)
      .where(eq(merchantMemberships.id, updated.membershipId))
      .limit(1),
    db
      .select({ name: pickupLocations.name })
      .from(pickupLocations)
      .where(eq(pickupLocations.id, updated.branchId))
      .limit(1)
  ]);

  return {
    id: updated.id,
    membershipId: updated.membershipId,
    driverName: member[0]?.displayName ?? 'Driver',
    branchId: updated.branchId,
    branchName: branch[0]?.name ?? 'Branch',
    vehicleId: updated.vehicleId,
    category: updated.category,
    amountCents: updated.amountCents,
    currency: updated.currency,
    expenseDate: updated.expenseDate,
    description: updated.description,
    receiptPrivateMediaId: updated.receiptPrivateMediaId,
    status: updated.status,
    reviewedByUserId: updated.reviewedByUserId,
    reviewedAt: updated.reviewedAt?.toISOString() ?? null,
    reviewNote: updated.reviewNote,
    externalPayoutReference: updated.externalPayoutReference,
    createdAt: updated.createdAt.toISOString()
  };
}

async function assertEligibleDriverTargetForOnboarding(
  db: DbOrTx,
  merchantId: string,
  membershipId: string,
  roleId: string | null,
  actorAccess?: ResolvedMerchantAccess
): Promise<void> {
  const [targetRole] = roleId
    ? await db
        .select({
          roleKey: merchantRoles.roleKey,
          permissionsJson: merchantRoles.permissionsJson
        })
        .from(merchantRoles)
        .where(eq(merchantRoles.id, roleId))
        .limit(1)
    : [undefined];

  if (
    targetRole &&
    (targetRole.roleKey === 'merchant_owner' || targetRole.roleKey === 'branch_manager')
  ) {
    throw forbidden(
      'DRIVER_ONBOARD_ROLE_FORBIDDEN',
      'Driver onboarding QR cannot be used for owner or manager accounts.'
    );
  }

  const targetEffectivePerms = resolveEffectivePermissionsWithOpa(
    Array.isArray(targetRole?.permissionsJson) ? targetRole.permissionsJson : [],
    targetRole?.roleKey,
    { stripPlatform: true }
  );

  for (const adminPerm of ADMIN_TIER_PERMISSIONS) {
    if (targetEffectivePerms.has(adminPerm)) {
      throw forbidden(
        'DRIVER_ONBOARD_ROLE_FORBIDDEN',
        'Driver onboarding QR cannot be used for accounts with admin-tier permissions.'
      );
    }
  }

  if (actorAccess && actorAccess.roleKey !== 'merchant_owner') {
    for (const perm of targetEffectivePerms) {
      if (!actorAccess.permissions.has(perm)) {
        throw forbidden(
          'ROLE_HIERARCHY_DENIED',
          'You cannot issue a driver onboarding QR for a role with permissions exceeding your own.'
        );
      }
    }
  }

  const [driverProfile] = await db
    .select({ id: driverProfiles.id, isDeliveryEligible: driverProfiles.isDeliveryEligible })
    .from(driverProfiles)
    .where(
      and(
        eq(driverProfiles.merchantId, merchantId),
        eq(driverProfiles.membershipId, membershipId)
      )
    )
    .limit(1);

  if (driverProfile && !driverProfile.isDeliveryEligible) {
    throw forbidden(
      'DRIVER_PROFILE_REQUIRED',
      'Onboarding QR codes cannot be issued for delivery-ineligible driver profiles.'
    );
  }

  if (targetRole?.roleKey !== 'driver' && !driverProfile?.isDeliveryEligible) {
    throw forbidden(
      'DRIVER_PROFILE_REQUIRED',
      'Onboarding QR codes can only be issued for driver role accounts or active driver profiles.'
    );
  }
}

export async function generateDriverOnboardingQr(
  db: AppDb,
  params: {
    merchantId: string;
    membershipId: string;
    access: ResolvedMerchantAccess;
    actorUserId: string;
    originBaseUrl: string;
  }
): Promise<DriverOnboardingQrDto> {
  const { member } = await assertCanManageMemberInScope(db, params.access, params.membershipId, {
    requireActive: true
  });

  if (!member.authUserId) {
    throw conflict('DRIVER_ACCOUNT_DISABLED', 'Driver membership does not have a linked login account.');
  }

  await assertEligibleDriverTargetForOnboarding(
    db,
    params.merchantId,
    member.id,
    member.roleId,
    params.access
  );

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

  await db.transaction(async (tx) => {
    await tx
      .update(driverOnboardingTokens)
      .set({ consumedAt: now })
      .where(
        and(
          eq(driverOnboardingTokens.membershipId, member.id),
          isNull(driverOnboardingTokens.consumedAt)
        )
      );

    await tx.insert(driverOnboardingTokens).values({
      merchantId: params.merchantId,
      membershipId: member.id,
      userId: member.authUserId!,
      issuedByUserId: params.actorUserId,
      tokenHash,
      expiresAt
    });

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'driver.onboarding_qr.issued',
      targetType: 'merchant_membership',
      targetId: member.id,
      metadata: { expiresAt: expiresAt.toISOString() }
    });
  });

  const baseUrl = params.originBaseUrl.replace(/\/$/, '');
  return {
    membershipId: member.id,
    driverName: member.displayName,
    onboardingUrl: `${baseUrl}/staff/driver-onboard#${rawToken}`,
    expiresAt: expiresAt.toISOString()
  };
}

export async function redeemDriverOnboardingToken(
  db: AppDb,
  betterAuth: BetterAuthInstance,
  params: {
    rawToken: string;
  }
) {
  const trimmed = params.rawToken.trim();
  if (trimmed.length < 16) {
    throw unauthorized('ONBOARDING_TOKEN_INVALID', 'Onboarding QR token is invalid or expired.');
  }
  const tokenHash = crypto.createHash('sha256').update(trimmed).digest('hex');
  const now = new Date();

  const redeemed = await db.transaction(async (tx) => {
    const [tokenRow] = await tx
      .select()
      .from(driverOnboardingTokens)
      .where(eq(driverOnboardingTokens.tokenHash, tokenHash))
      .for('update')
      .limit(1);

    if (!tokenRow || tokenRow.consumedAt || tokenRow.expiresAt <= now) {
      throw unauthorized(
        'ONBOARDING_TOKEN_INVALID',
        'Onboarding QR link has expired or already been used. Ask your branch manager for a new QR code.'
      );
    }

    const [[member], [user]] = await Promise.all([
      tx
        .select()
        .from(merchantMemberships)
        .where(eq(merchantMemberships.id, tokenRow.membershipId))
        .limit(1),
      tx.select().from(authUsers).where(eq(authUsers.id, tokenRow.userId)).limit(1)
    ]);

    if (!member || !member.isActive || !user || user.banned) {
      throw unauthorized(
        'DRIVER_ACCOUNT_DISABLED',
        'Driver membership or account is inactive.'
      );
    }

    await assertEligibleDriverTargetForOnboarding(
      tx,
      tokenRow.merchantId,
      member.id,
      member.roleId
    );

    await tx
      .update(driverOnboardingTokens)
      .set({ consumedAt: now })
      .where(eq(driverOnboardingTokens.id, tokenRow.id));

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: tokenRow.merchantId,
      actorUserId: user.id,
      actorType: 'merchant_staff',
      action: 'driver.onboarding_qr.redeemed',
      targetType: 'merchant_membership',
      targetId: member.id
    });

    return { member, user };
  });

  const ctx = await betterAuth.$context;
  const session = await ctx.internalAdapter.createSession(redeemed.user.id);
  const signature = crypto.createHmac('sha256', ctx.secret).update(session.token).digest('base64');

  return {
    cookieName: ctx.authCookies.sessionToken.name,
    signedCookieValue: `${session.token}.${signature}`,
    cookieAttributes: ctx.authCookies.sessionToken.attributes,
    displayName: redeemed.member.displayName,
    membershipId: redeemed.member.id,
    redirectPath: '/staff/driver'
  };
}
