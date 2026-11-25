import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  computeLocalShiftAttribution,
  createLeaveRequestSchema,
  createShiftSwapRequestSchema,
  createStaffShiftSchema,
  decideLeaveRequestSchema,
  decideShiftSwapRequestSchema,
  publishStaffShiftsSchema,
  toBranchLocalDate,
  updateOpsSignoffSchema,
  updateStaffOpsPolicySchema,
  updateStaffShiftSchema,
  type OpsSignoffDto,
  type SchedulingConflictShiftSummaryDto,
  type StaffLeaveRequestDto,
  type StaffShiftDto,
  type StaffShiftSwapRequestDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { merchants } from '../../db/merchantsSchema.js';
import { merchantMemberships, merchantRoles } from '../../db/platformTenancySchema.js';
import {
  staffLeaveRequests,
  staffOpsPolicyConfigs,
  staffShiftSwapRequests,
  staffShifts
} from '../../db/staffOpsSchema.js';
import { pickupLocations } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { dispatchTrackedNotification } from '../notifications/outbox.js';
import type { DbOrTx } from '../orders/queries.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import {
  assertStaffAuthorizedForBranch,
  assertStagingStaffOpsAllowed,
  canActorAccessBranchOrThrow,
  getMembershipWithBranches,
  getOrCreateStaffOpsPolicy,
  listScopedRosterMembers,
  loadBranchNameMap,
  mapStaffOpsPolicyDto
} from './helpers.js';

async function assertNoShiftSchedulingConflicts(
  tx: DbOrTx,
  params: {
    merchantId: string;
    branchId: string;
    membershipId: string;
    startsAt: Date;
    endsAt: Date;
    startLocalDate: string;
    endLocalDate: string;
    excludeShiftId?: string;
  }
): Promise<void> {
  await assertStaffAuthorizedForBranch(
    tx as unknown as AppDb,
    params.merchantId,
    params.membershipId,
    params.branchId
  );

  const leaveConflicts = await tx
    .select({
      id: staffLeaveRequests.id,
      startDate: staffLeaveRequests.startDate,
      endDate: staffLeaveRequests.endDate
    })
    .from(staffLeaveRequests)
    .where(
      and(
        eq(staffLeaveRequests.merchantId, params.merchantId),
        eq(staffLeaveRequests.membershipId, params.membershipId),
        eq(staffLeaveRequests.status, 'approved'),
        lte(staffLeaveRequests.startDate, params.endLocalDate),
        gte(staffLeaveRequests.endDate, params.startLocalDate)
      )
    )
    .for('update')
    .limit(1);

  if (leaveConflicts.length > 0) {
    throw conflict(
      'LEAVE_CONFLICT',
      `Staff member has approved leave (${leaveConflicts[0]!.startDate}..${leaveConflicts[0]!.endDate}) overlapping this shift window.`
    );
  }

  const overlaps = await tx
    .select({ id: staffShifts.id, title: staffShifts.title })
    .from(staffShifts)
    .where(
      and(
        eq(staffShifts.merchantId, params.merchantId),
        eq(staffShifts.membershipId, params.membershipId),
        ...(params.excludeShiftId ? [ne(staffShifts.id, params.excludeShiftId)] : []),
        ne(staffShifts.status, 'canceled'),
        lt(staffShifts.startsAt, params.endsAt),
        gt(staffShifts.endsAt, params.startsAt)
      )
    )
    .for('update')
    .limit(1);

  if (overlaps.length > 0) {
    throw conflict(
      'SHIFT_OVERLAP_CONFLICT',
      `Overlaps existing shift "${overlaps[0]!.title}" for this staff member.`
    );
  }
}

async function mapShiftDtos(
  db: AppDb,
  merchantId: string,
  rows: Array<typeof staffShifts.$inferSelect>
): Promise<StaffShiftDto[]> {
  if (rows.length === 0) return [];
  const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
  const [branchMap, memberRows] = await Promise.all([
    loadBranchNameMap(db, merchantId),
    db
      .select({
        id: merchantMemberships.id,
        displayName: merchantMemberships.displayName,
        roleKey: merchantRoles.roleKey
      })
      .from(merchantMemberships)
      .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
      .where(inArray(merchantMemberships.id, memberIds))
  ]);
  const memberMap = new Map(memberRows.map((m) => [m.id, m]));

  return rows.map((r) => {
    const member = memberMap.get(r.membershipId);
    const scheduledMinutes = Math.max(
      0,
      Math.round((r.endsAt.getTime() - r.startsAt.getTime()) / 60_000)
    );
    return {
      id: r.id,
      merchantId: r.merchantId,
      branchId: r.branchId,
      branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
      membershipId: r.membershipId,
      staffName: member?.displayName ?? 'Staff Member',
      roleKey: member?.roleKey ?? 'barista',
      stationCode: r.stationCode ?? null,
      title: r.title,
      localShiftDate: r.localShiftDate,
      endLocalShiftDate: r.endLocalShiftDate,
      isOvernight: r.isOvernight,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      scheduledMinutes,
      expectedBreakMinutes: r.expectedBreakMinutes,
      status: r.status,
      notes: r.notes,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      publishedByUserId: r.publishedByUserId,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString()
    };
  });
}

async function mapLeaveRequestDtos(
  db: AppDb,
  merchantId: string,
  rows: Array<typeof staffLeaveRequests.$inferSelect>
): Promise<StaffLeaveRequestDto[]> {
  if (rows.length === 0) return [];
  const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
  const [branchMap, memberRows] = await Promise.all([
    loadBranchNameMap(db, merchantId),
    db
      .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
      .from(merchantMemberships)
      .where(inArray(merchantMemberships.id, memberIds))
  ]);
  const memberMap = new Map(memberRows.map((m) => [m.id, m.displayName]));

  return rows.map((r) => ({
    id: r.id,
    merchantId: r.merchantId,
    membershipId: r.membershipId,
    staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
    branchId: r.branchId,
    branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
    leaveType: r.leaveType,
    startDate: r.startDate,
    endDate: r.endDate,
    reason: r.reason,
    status: r.status,
    reviewedByUserId: r.reviewedByUserId,
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    reviewNote: r.reviewNote,
    createdAt: r.createdAt.toISOString()
  }));
}

async function mapShiftSwapDtos(
  db: AppDb,
  merchantId: string,
  rows: Array<typeof staffShiftSwapRequests.$inferSelect>
): Promise<StaffShiftSwapRequestDto[]> {
  if (rows.length === 0) return [];
  const shiftIds = Array.from(new Set(rows.map((r) => r.shiftId)));
  const memberIds = Array.from(
    new Set(
      rows.flatMap((r) =>
        r.targetMembershipId ? [r.requesterMembershipId, r.targetMembershipId] : [r.requesterMembershipId]
      )
    )
  );
  const [branchMap, shiftRows, memberRows] = await Promise.all([
    loadBranchNameMap(db, merchantId),
    db.select().from(staffShifts).where(inArray(staffShifts.id, shiftIds)),
    db
      .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
      .from(merchantMemberships)
      .where(inArray(merchantMemberships.id, memberIds))
  ]);
  const shiftMap = new Map(shiftRows.map((s) => [s.id, s]));
  const memberMap = new Map(memberRows.map((m) => [m.id, m.displayName]));

  return rows.map((r) => {
    const shift = shiftMap.get(r.shiftId);
    return {
      id: r.id,
      merchantId: r.merchantId,
      branchId: r.branchId,
      branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
      shiftId: r.shiftId,
      shiftTitle: shift?.title ?? 'Shift',
      shiftStartsAt: shift?.startsAt.toISOString() ?? r.createdAt.toISOString(),
      shiftEndsAt: shift?.endsAt.toISOString() ?? r.createdAt.toISOString(),
      requesterMembershipId: r.requesterMembershipId,
      requesterName: memberMap.get(r.requesterMembershipId) ?? 'Staff Member',
      targetMembershipId: r.targetMembershipId,
      targetName: r.targetMembershipId ? (memberMap.get(r.targetMembershipId) ?? 'Staff Member') : null,
      reason: r.reason,
      status: r.status,
      reviewedByUserId: r.reviewedByUserId,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewNote: r.reviewNote,
      createdAt: r.createdAt.toISOString()
    };
  });
}

export function registerStaffOpsSchedulingRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  deps: { emailSender?: EmailSender; telegramNotifier?: TelegramNotifier }
): void {
  fastify.get('/api/staff/ops/signoff', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const [[merchantRow], policy] = await Promise.all([
      db
        .select({
          opsSignoffStatus: merchants.opsSignoffStatus,
          opsSignedOffAt: merchants.opsSignedOffAt,
          opsSignedOffBy: merchants.opsSignedOffBy
        })
        .from(merchants)
        .where(eq(merchants.id, merchantId))
        .limit(1),
      getOrCreateStaffOpsPolicy(db, merchantId)
    ]);
    const isApproved =
      merchantRow?.opsSignoffStatus === 'approved' || policy.policyApprovalStatus === 'approved_live';
    const signoff: OpsSignoffDto = {
      status: isApproved ? 'approved' : 'staging',
      signedOffAt: merchantRow?.opsSignedOffAt?.toISOString() ?? null,
      signedOffBy: merchantRow?.opsSignedOffBy ?? null
    };
    return { signoff };
  });

  fastify.patch('/api/staff/ops/signoff', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['ops.payroll.manage', 'ops.schedules.manage']
    });
    if (!scoped) return;
    const body = parseBody(updateOpsSignoffSchema, request.body);
    const merchantId = scoped.merchant.merchantId;
    const now = new Date();
    const isApproved = body.status === 'approved';
    await getOrCreateStaffOpsPolicy(db, merchantId);

    const [updatedMerchant] = await db.transaction(async (tx) => {
      const mRows = await tx
        .update(merchants)
        .set({
          opsSignoffStatus: body.status,
          opsSignedOffAt: isApproved ? now : null,
          opsSignedOffBy: isApproved ? scoped.staff.displayName : null,
          updatedAt: now
        })
        .where(eq(merchants.id, merchantId))
        .returning({
          opsSignoffStatus: merchants.opsSignoffStatus,
          opsSignedOffAt: merchants.opsSignedOffAt,
          opsSignedOffBy: merchants.opsSignedOffBy
        });

      await tx
        .update(staffOpsPolicyConfigs)
        .set({
          policyApprovalStatus: isApproved
            ? 'approved_live'
            : 'configured_staging_pending_approval',
          updatedByUserId: scoped.staff.staffUserId,
          updatedAt: now
        })
        .where(eq(staffOpsPolicyConfigs.merchantId, merchantId));

      return mRows;
    });

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: isApproved ? 'staff_ops.signoff.approved' : 'staff_ops.signoff.reverted_staging',
      targetType: 'merchants',
      targetId: merchantId,
      metadata: { status: body.status }
    });

    const signoff: OpsSignoffDto = {
      status: updatedMerchant?.opsSignoffStatus === 'approved' ? 'approved' : 'staging',
      signedOffAt: updatedMerchant?.opsSignedOffAt?.toISOString() ?? null,
      signedOffBy: updatedMerchant?.opsSignedOffBy ?? null
    };
    return { signoff };
  });

  fastify.get('/api/staff/ops/policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const policy = await getOrCreateStaffOpsPolicy(db, scoped.merchant.merchantId);
    return {
      policy: mapStaffOpsPolicyDto(policy),
      allowStagingStaffOpsRules: env.ALLOW_STAGING_STAFF_OPS_RULES
    };
  });

  fastify.put('/api/staff/ops/policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['ops.schedules.manage', 'ops.payroll.manage']
    });
    if (!scoped) return;
    const body = parseBody(updateStaffOpsPolicySchema, request.body);
    const merchantId = scoped.merchant.merchantId;
    await getOrCreateStaffOpsPolicy(db, merchantId);

    const [updated] = await db
      .update(staffOpsPolicyConfigs)
      .set({
        ...(body.policyApprovalStatus !== undefined
          ? { policyApprovalStatus: body.policyApprovalStatus }
          : {}),
        ...(body.lateGraceMinutes !== undefined ? { lateGraceMinutes: body.lateGraceMinutes } : {}),
        ...(body.paidBreakThresholdMinutes !== undefined
          ? { paidBreakThresholdMinutes: body.paidBreakThresholdMinutes }
          : {}),
        ...(body.deductUnpaidBreakMinutes !== undefined
          ? { deductUnpaidBreakMinutes: body.deductUnpaidBreakMinutes }
          : {}),
        ...(body.expectedBreakMinutesPerShift !== undefined
          ? { expectedBreakMinutesPerShift: body.expectedBreakMinutesPerShift }
          : {}),
        ...(body.dailyOvertimeThresholdMinutes !== undefined
          ? { dailyOvertimeThresholdMinutes: body.dailyOvertimeThresholdMinutes }
          : {}),
        ...(body.weeklyOvertimeThresholdMinutes !== undefined
          ? { weeklyOvertimeThresholdMinutes: body.weeklyOvertimeThresholdMinutes }
          : {}),
        ...(body.missedPunchAlertAfterMinutes !== undefined
          ? { missedPunchAlertAfterMinutes: body.missedPunchAlertAfterMinutes }
          : {}),
        ...(body.duplicatePunchWindowSeconds !== undefined
          ? { duplicatePunchWindowSeconds: body.duplicatePunchWindowSeconds }
          : {}),
        ...(body.defaultTipAllocationMethod !== undefined
          ? { defaultTipAllocationMethod: body.defaultTipAllocationMethod }
          : {}),
        ...(body.tipEligibleRoleKeys !== undefined
          ? { tipEligibleRoleKeysJson: body.tipEligibleRoleKeys }
          : {}),
        ...(body.certExpiryWarningDays !== undefined
          ? { certExpiryWarningDays: body.certExpiryWarningDays }
          : {}),
        ...(body.mandatoryTrainingGraceDays !== undefined
          ? { mandatoryTrainingGraceDays: body.mandatoryTrainingGraceDays }
          : {}),
        serviceChargeIncludedInTips: false,
        updatedByUserId: scoped.staff.staffUserId,
        updatedAt: new Date()
      })
      .where(eq(staffOpsPolicyConfigs.merchantId, merchantId))
      .returning();

    if (body.policyApprovalStatus !== undefined) {
      const isApproved = body.policyApprovalStatus === 'approved_live';
      await db
        .update(merchants)
        .set({
          opsSignoffStatus: isApproved ? 'approved' : 'staging',
          opsSignedOffAt: isApproved ? new Date() : null,
          opsSignedOffBy: isApproved ? scoped.staff.displayName : null,
          updatedAt: new Date()
        })
        .where(eq(merchants.id, merchantId));
    }

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.policy.updated',
      targetType: 'staff_ops_policy_configs',
      targetId: merchantId,
      metadata: {
        policyApprovalStatus: updated!.policyApprovalStatus,
        defaultTipAllocationMethod: updated!.defaultTipAllocationMethod
      }
    });

    return { policy: mapStaffOpsPolicyDto(updated!) };
  });

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/roster',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: [
          'ops.schedules.manage',
          'ops.payroll.manage',
          'ops.training.manage',
          'ops.checklists.manage'
        ],
        branchId
      });
      if (!scoped) return;
      if (branchId) {
        canActorAccessBranchOrThrow(scoped.access, branchId);
      }
      const roster = await listScopedRosterMembers(
        db,
        scoped.merchant.merchantId,
        branchId ?? null,
        scoped.access
      );
      return { roster };
    }
  );

  fastify.get<{
    Querystring: { branchId?: string; from?: string; to?: string; membershipId?: string };
  }>('/api/staff/ops/shifts', async (request, reply) => {
    const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['ops.schedules.manage', 'ops.payroll.manage', 'ops.checklists.manage'],
      branchId
    });
    if (!scoped) return;

    if (
      !branchId &&
      scoped.access.branchScopeMode === 'selected_branches' &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      return { shifts: [] };
    }

    const conditions = [eq(staffShifts.merchantId, scoped.merchant.merchantId)];
    if (branchId) {
      conditions.push(eq(staffShifts.branchId, branchId));
    } else if (scoped.access.branchScopeMode === 'selected_branches') {
      conditions.push(inArray(staffShifts.branchId, scoped.access.allowedBranchIds));
    }
    if (request.query.membershipId) {
      conditions.push(eq(staffShifts.membershipId, parseUuid(request.query.membershipId, 'membershipId')));
    }
    if (request.query.from) {
      conditions.push(gte(staffShifts.endLocalShiftDate, request.query.from));
    }
    if (request.query.to) {
      conditions.push(lte(staffShifts.localShiftDate, request.query.to));
    }

    const rows = await db
      .select()
      .from(staffShifts)
      .where(and(...conditions))
      .orderBy(asc(staffShifts.startsAt))
      .limit(300);

    return { shifts: await mapShiftDtos(db, scoped.merchant.merchantId, rows) };
  });

  fastify.get('/api/staff/ops/my/schedule', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const myId = scoped.access.membershipId;

    const branchScopeFilter =
      scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds.length > 0
          ? inArray(staffShiftSwapRequests.branchId, scoped.access.allowedBranchIds)
          : eq(staffShiftSwapRequests.requesterMembershipId, myId)
        : undefined;

    const [shiftRows, leaveRows, swapRows] = await Promise.all([
      db
        .select()
        .from(staffShifts)
        .where(
          and(
            eq(staffShifts.merchantId, merchantId),
            eq(staffShifts.membershipId, myId),
            ne(staffShifts.status, 'draft')
          )
        )
        .orderBy(asc(staffShifts.startsAt))
        .limit(150),
      db
        .select()
        .from(staffLeaveRequests)
        .where(
          and(eq(staffLeaveRequests.merchantId, merchantId), eq(staffLeaveRequests.membershipId, myId))
        )
        .orderBy(desc(staffLeaveRequests.createdAt))
        .limit(100),
      db
        .select()
        .from(staffShiftSwapRequests)
        .where(
          and(
            eq(staffShiftSwapRequests.merchantId, merchantId),
            or(
              eq(staffShiftSwapRequests.requesterMembershipId, myId),
              eq(staffShiftSwapRequests.targetMembershipId, myId)
            ),
            ...(branchScopeFilter ? [branchScopeFilter] : [])
          )
        )
        .orderBy(desc(staffShiftSwapRequests.createdAt))
        .limit(100)
    ]);

    const [shifts, leaveRequests, shiftSwaps] = await Promise.all([
      mapShiftDtos(db, merchantId, shiftRows),
      mapLeaveRequestDtos(db, merchantId, leaveRows),
      mapShiftSwapDtos(db, merchantId, swapRows)
    ]);

    return { shifts, leaveRequests, shiftSwaps };
  });

  fastify.post('/api/staff/ops/shifts', async (request, reply) => {
    const body = parseBody(createStaffShiftSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.schedules.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    assertStagingStaffOpsAllowed(env, policy);

    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw badRequest('INVALID_SHIFT_WINDOW', 'Shift end time must be after start time.');
    }

    const [branch] = await db
      .select({ id: pickupLocations.id })
      .from(pickupLocations)
      .where(and(eq(pickupLocations.id, body.branchId), eq(pickupLocations.merchantId, merchantId)))
      .limit(1);
    if (!branch) throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');

    const attr = computeLocalShiftAttribution(startsAt, endsAt, policy.branchTimezone);

    const created = await db.transaction(async (tx) => {
      await tx
        .select({ id: merchantMemberships.id })
        .from(merchantMemberships)
        .where(eq(merchantMemberships.id, body.membershipId))
        .for('update');

      await assertNoShiftSchedulingConflicts(tx, {
        merchantId,
        branchId: body.branchId,
        membershipId: body.membershipId,
        startsAt,
        endsAt,
        startLocalDate: attr.startLocalDate,
        endLocalDate: attr.endLocalDate
      });

      const now = new Date();
      const [inserted] = await tx
        .insert(staffShifts)
        .values({
          merchantId,
          branchId: body.branchId,
          membershipId: body.membershipId,
          stationCode: body.stationCode ?? null,
          title: body.title,
          localShiftDate: attr.startLocalDate,
          endLocalShiftDate: attr.endLocalDate,
          isOvernight: attr.isOvernight,
          startsAt,
          endsAt,
          expectedBreakMinutes: body.expectedBreakMinutes,
          status: body.publishImmediately ? 'published' : 'draft',
          notes: body.notes ?? null,
          publishedAt: body.publishImmediately ? now : null,
          publishedByUserId: body.publishImmediately ? scoped.staff.staffUserId : null,
          createdByUserId: scoped.staff.staffUserId,
          updatedAt: now
        })
        .returning();

      return inserted!;
    });

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: body.publishImmediately ? 'staff_ops.shift.created_published' : 'staff_ops.shift.created',
      targetType: 'staff_shifts',
      targetId: created.id,
      metadata: {
        membershipId: body.membershipId,
        localShiftDate: created.localShiftDate,
        isOvernight: created.isOvernight
      }
    });

    if (body.publishImmediately) {
      const targetInfo = await getMembershipWithBranches(db, merchantId, body.membershipId);
      await dispatchTrackedNotification(db, deps, {
        merchantId,
        channel: 'in_app',
        category: 'transactional',
        templateKey: 'ops.shift_published',
        recipientEmail: targetInfo?.membership.email ?? null,
        payload: {
          messageText: `Shift "${created.title}" published for ${created.localShiftDate}.`
        }
      });
    }

    const [dto] = await mapShiftDtos(db, merchantId, [created]);
    return reply.status(201).send({ shift: dto });
  });

  fastify.patch<{ Params: { shiftId: string } }>(
    '/api/staff/ops/shifts/:shiftId',
    async (request, reply) => {
      const shiftId = parseUuid(request.params.shiftId, 'shiftId');
      const body = parseBody(updateStaffShiftSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [existing] = await db
        .select()
        .from(staffShifts)
        .where(and(eq(staffShifts.id, shiftId), eq(staffShifts.merchantId, merchantId)))
        .limit(1);
      if (!existing) throw notFound('SHIFT_NOT_FOUND', 'Shift not found.');
      canActorAccessBranchOrThrow(scoped.access, existing.branchId);

      const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

      const { updated, publishingNow } = await db.transaction(async (tx) => {
        const [lockedShift] = await tx
          .select()
          .from(staffShifts)
          .where(and(eq(staffShifts.id, shiftId), eq(staffShifts.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!lockedShift) throw notFound('SHIFT_NOT_FOUND', 'Shift not found.');
        canActorAccessBranchOrThrow(scoped.access, lockedShift.branchId);

        const nextMemberId = body.membershipId ?? lockedShift.membershipId;
        const nextStartsAt = body.startsAt ? new Date(body.startsAt) : lockedShift.startsAt;
        const nextEndsAt = body.endsAt ? new Date(body.endsAt) : lockedShift.endsAt;
        if (nextEndsAt.getTime() <= nextStartsAt.getTime()) {
          throw badRequest('INVALID_SHIFT_WINDOW', 'Shift end time must be after start time.');
        }
        const attr = computeLocalShiftAttribution(nextStartsAt, nextEndsAt, policy.branchTimezone);

        const lockIds = Array.from(new Set([lockedShift.membershipId, nextMemberId])).sort();
        for (const id of lockIds) {
          await tx
            .select({ id: merchantMemberships.id })
            .from(merchantMemberships)
            .where(eq(merchantMemberships.id, id))
            .for('update');
        }

        const nextStatus = body.status ?? lockedShift.status;
        if (nextStatus !== 'canceled') {
          await assertNoShiftSchedulingConflicts(tx, {
            merchantId,
            branchId: lockedShift.branchId,
            membershipId: nextMemberId,
            startsAt: nextStartsAt,
            endsAt: nextEndsAt,
            startLocalDate: attr.startLocalDate,
            endLocalDate: attr.endLocalDate,
            excludeShiftId: shiftId
          });
        }

        const now = new Date();
        const isPublishingNow = nextStatus === 'published' && lockedShift.status === 'draft';
        const [saved] = await tx
          .update(staffShifts)
          .set({
            membershipId: nextMemberId,
            stationCode:
              body.stationCode !== undefined ? body.stationCode : lockedShift.stationCode,
            title: body.title ?? lockedShift.title,
            startsAt: nextStartsAt,
            endsAt: nextEndsAt,
            localShiftDate: attr.startLocalDate,
            endLocalShiftDate: attr.endLocalDate,
            isOvernight: attr.isOvernight,
            expectedBreakMinutes:
              body.expectedBreakMinutes ?? lockedShift.expectedBreakMinutes,
            notes: body.notes !== undefined ? body.notes : lockedShift.notes,
            status: nextStatus,
            ...(isPublishingNow
              ? { publishedAt: now, publishedByUserId: scoped.staff.staffUserId }
              : {}),
            updatedAt: now
          })
          .where(eq(staffShifts.id, shiftId))
          .returning();
        return { updated: saved!, publishingNow: isPublishingNow };
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updated.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: publishingNow ? 'staff_ops.shift.updated_published' : 'staff_ops.shift.updated',
        targetType: 'staff_shifts',
        targetId: shiftId,
        metadata: {
          status: updated.status,
          membershipId: updated.membershipId,
          localShiftDate: updated.localShiftDate,
          endLocalShiftDate: updated.endLocalShiftDate
        }
      });

      if (publishingNow) {
        const targetInfo = await getMembershipWithBranches(db, merchantId, updated.membershipId);
        await dispatchTrackedNotification(db, deps, {
          merchantId,
          channel: 'in_app',
          category: 'transactional',
          templateKey: 'ops.shift_published',
          recipientEmail: targetInfo?.membership.email ?? null,
          payload: {
            messageText: `Shift "${updated.title}" on ${updated.localShiftDate} was published.`
          }
        });
      }

      const [dto] = await mapShiftDtos(db, merchantId, [updated]);
      return { shift: dto };
    }
  );

  fastify.post('/api/staff/ops/shifts/publish', async (request, reply) => {
    const body = parseBody(publishStaffShiftsSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.schedules.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    assertStagingStaffOpsAllowed(env, policy);

    const publishedRows = await db.transaction(async (tx) => {
      const candidateDrafts = await tx
        .select()
        .from(staffShifts)
        .where(
          and(
            eq(staffShifts.merchantId, merchantId),
            eq(staffShifts.branchId, body.branchId),
            eq(staffShifts.status, 'draft'),
            inArray(staffShifts.id, body.shiftIds)
          )
        )
        .for('update');

      if (candidateDrafts.length === 0) return [];

      const memberLockIds = Array.from(
        new Set(candidateDrafts.map((s) => s.membershipId))
      ).sort();
      for (const mId of memberLockIds) {
        await tx
          .select({ id: merchantMemberships.id })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.id, mId))
          .for('update');
      }

      for (const shift of candidateDrafts) {
        const attr = computeLocalShiftAttribution(
          shift.startsAt,
          shift.endsAt,
          policy.branchTimezone
        );
        await assertNoShiftSchedulingConflicts(tx, {
          merchantId,
          branchId: shift.branchId,
          membershipId: shift.membershipId,
          startsAt: shift.startsAt,
          endsAt: shift.endsAt,
          startLocalDate: attr.startLocalDate,
          endLocalDate: attr.endLocalDate,
          excludeShiftId: shift.id
        });
      }

      const now = new Date();
      return tx
        .update(staffShifts)
        .set({
          status: 'published',
          publishedAt: now,
          publishedByUserId: scoped.staff.staffUserId,
          updatedAt: now
        })
        .where(inArray(staffShifts.id, candidateDrafts.map((s) => s.id)))
        .returning();
    });

    if (publishedRows.length > 0) {
      await recordAuditLog(db, {
        merchantId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.shifts.published',
        targetType: 'staff_shifts',
        targetId: body.branchId,
        metadata: { count: publishedRows.length, shiftIds: publishedRows.map((s) => s.id) }
      });

      const uniqueMemberIds = Array.from(new Set(publishedRows.map((s) => s.membershipId)));
      const members = await db
        .select({ id: merchantMemberships.id, email: merchantMemberships.email })
        .from(merchantMemberships)
        .where(inArray(merchantMemberships.id, uniqueMemberIds));
      const emailById = new Map(members.map((m) => [m.id, m.email]));
      for (const s of publishedRows) {
        await dispatchTrackedNotification(db, deps, {
          merchantId,
          channel: 'in_app',
          category: 'transactional',
          templateKey: 'ops.shift_published',
          recipientEmail: emailById.get(s.membershipId) ?? null,
          payload: {
            messageText: `Shift "${s.title}" on ${s.localShiftDate} was published.`
          }
        });
      }
    }

    return {
      publishedCount: publishedRows.length,
      shifts: await mapShiftDtos(db, merchantId, publishedRows)
    };
  });

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/leave-requests',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const isManager = scoped.access.permissions.has('ops.schedules.manage');

      if (!isManager) {
        const own = await db
          .select()
          .from(staffLeaveRequests)
          .where(
            and(
              eq(staffLeaveRequests.merchantId, merchantId),
              eq(staffLeaveRequests.membershipId, scoped.access.membershipId),
              ...(branchId ? [eq(staffLeaveRequests.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(staffLeaveRequests.createdAt));
        return { leaveRequests: await mapLeaveRequestDtos(db, merchantId, own) };
      }

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { leaveRequests: [] };
      }

      const rows = await db
        .select()
        .from(staffLeaveRequests)
        .where(
          and(
            eq(staffLeaveRequests.merchantId, merchantId),
            ...(branchId
              ? [eq(staffLeaveRequests.branchId, branchId)]
              : scoped.access.branchScopeMode === 'selected_branches'
                ? [inArray(staffLeaveRequests.branchId, scoped.access.allowedBranchIds)]
                : [])
          )
        )
        .orderBy(desc(staffLeaveRequests.createdAt))
        .limit(200);

      return { leaveRequests: await mapLeaveRequestDtos(db, merchantId, rows) };
    }
  );

  fastify.post('/api/staff/ops/leave-requests', async (request, reply) => {
    const body = parseBody(createLeaveRequestSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access',
      branchId: body.branchId
    });
    if (!scoped) return;
    if (body.endDate < body.startDate) {
      throw badRequest('INVALID_LEAVE_DATES', 'End date cannot precede start date.');
    }

    const [created] = await db
      .insert(staffLeaveRequests)
      .values({
        merchantId: scoped.merchant.merchantId,
        membershipId: scoped.access.membershipId,
        branchId: body.branchId,
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate,
        reason: body.reason,
        status: 'pending'
      })
      .returning();

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.leave.requested',
      targetType: 'staff_leave_requests',
      targetId: created!.id,
      metadata: {
        leaveType: body.leaveType,
        startDate: body.startDate,
        endDate: body.endDate
      }
    });

    const [dto] = await mapLeaveRequestDtos(db, scoped.merchant.merchantId, [created!]);
    return reply.status(201).send({ leaveRequest: dto });
  });

  fastify.post<{ Params: { requestId: string } }>(
    '/api/staff/ops/leave-requests/:requestId/decide',
    async (request, reply) => {
      const requestId = parseUuid(request.params.requestId, 'requestId');
      const body = parseBody(decideLeaveRequestSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(staffLeaveRequests)
          .where(
            and(
              eq(staffLeaveRequests.id, requestId),
              eq(staffLeaveRequests.merchantId, merchantId)
            )
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('LEAVE_REQUEST_NOT_FOUND', 'Leave request not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);
        if (existing.status !== 'pending') {
          throw conflict('LEAVE_ALREADY_DECIDED', `Leave request is already ${existing.status}.`);
        }

        await tx
          .select({ id: merchantMemberships.id })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.id, existing.membershipId))
          .for('update');

        if (body.decision === 'approve') {
          const overlappingShifts = await tx
            .select()
            .from(staffShifts)
            .where(
              and(
                eq(staffShifts.merchantId, merchantId),
                eq(staffShifts.membershipId, existing.membershipId),
                ne(staffShifts.status, 'canceled'),
                lte(staffShifts.localShiftDate, existing.endDate),
                gte(staffShifts.endLocalShiftDate, existing.startDate)
              )
            )
            .orderBy(asc(staffShifts.startsAt))
            .for('update');

          if (overlappingShifts.length > 0) {
            const branchMap = await loadBranchNameMap(tx as unknown as AppDb, merchantId);
            const affectedShifts: SchedulingConflictShiftSummaryDto[] = overlappingShifts.map(
              (s) => ({
                id: s.id,
                title: s.title,
                branchId: s.branchId,
                branchName: branchMap.get(s.branchId) ?? 'Kampot Coffee Branch',
                localShiftDate: s.localShiftDate,
                endLocalShiftDate: s.endLocalShiftDate,
                startsAt: s.startsAt.toISOString(),
                endsAt: s.endsAt.toISOString(),
                status: s.status
              })
            );
            throw conflict(
              'LEAVE_OVERLAP_REQUIRES_SHIFT_RESOLUTION',
              `Cannot approve leave (${existing.startDate} to ${existing.endDate}): ${overlappingShifts.length} assigned shift(s) overlap this period. Reassign or cancel those shifts first.`,
              { affectedShifts }
            );
          }
        }

        const nextStatus = body.decision === 'approve' ? 'approved' : 'rejected';
        const now = new Date();
        const [saved] = await tx
          .update(staffLeaveRequests)
          .set({
            status: nextStatus,
            reviewedByUserId: scoped.staff.staffUserId,
            reviewedAt: now,
            reviewNote: body.reviewNote ?? null,
            updatedAt: now
          })
          .where(eq(staffLeaveRequests.id, requestId))
          .returning();
        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updated.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: `staff_ops.leave.${updated.status}`,
        targetType: 'staff_leave_requests',
        targetId: requestId,
        metadata: { reviewNote: body.reviewNote ?? null }
      });

      const memberInfo = await getMembershipWithBranches(db, merchantId, updated.membershipId);
      await dispatchTrackedNotification(db, deps, {
        merchantId,
        channel: 'in_app',
        category: 'transactional',
        templateKey: 'ops.leave_decided',
        recipientEmail: memberInfo?.membership.email ?? null,
        payload: {
          messageText: `Your leave request (${updated.startDate} to ${updated.endDate}) was ${updated.status}.`
        }
      });

      const [dto] = await mapLeaveRequestDtos(db, merchantId, [updated]);
      return { leaveRequest: dto };
    }
  );

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/shift-swaps',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const isManager = scoped.access.permissions.has('ops.schedules.manage');

      if (!isManager) {
        const rows = await db
          .select()
          .from(staffShiftSwapRequests)
          .where(
            and(
              eq(staffShiftSwapRequests.merchantId, merchantId),
              or(
                eq(staffShiftSwapRequests.requesterMembershipId, scoped.access.membershipId),
                eq(staffShiftSwapRequests.targetMembershipId, scoped.access.membershipId)
              ),
              ...(branchId ? [eq(staffShiftSwapRequests.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(staffShiftSwapRequests.createdAt));
        return { shiftSwaps: await mapShiftSwapDtos(db, merchantId, rows) };
      }

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { shiftSwaps: [] };
      }

      const rows = await db
        .select()
        .from(staffShiftSwapRequests)
        .where(
          and(
            eq(staffShiftSwapRequests.merchantId, merchantId),
            ...(branchId
              ? [eq(staffShiftSwapRequests.branchId, branchId)]
              : scoped.access.branchScopeMode === 'selected_branches'
                ? [inArray(staffShiftSwapRequests.branchId, scoped.access.allowedBranchIds)]
                : [])
          )
        )
        .orderBy(desc(staffShiftSwapRequests.createdAt))
        .limit(200);

      return { shiftSwaps: await mapShiftSwapDtos(db, merchantId, rows) };
    }
  );

  fastify.post('/api/staff/ops/shift-swaps', async (request, reply) => {
    const body = parseBody(createShiftSwapRequestSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [shift] = await db
      .select()
      .from(staffShifts)
      .where(and(eq(staffShifts.id, body.shiftId), eq(staffShifts.merchantId, merchantId)))
      .limit(1);
    if (!shift) throw notFound('SHIFT_NOT_FOUND', 'Shift not found.');
    canActorAccessBranchOrThrow(scoped.access, shift.branchId);

    const isManager = scoped.access.permissions.has('ops.schedules.manage');
    if (shift.membershipId !== scoped.access.membershipId && !isManager) {
      throw forbidden('SHIFT_NOT_OWNED', 'You can only request a swap for your own assigned shift.');
    }
    if (shift.status !== 'published') {
      throw conflict('SHIFT_NOT_SWAPPABLE', 'Only published shifts can be swapped.');
    }

    if (body.targetMembershipId) {
      if (body.targetMembershipId === shift.membershipId) {
        throw badRequest('INVALID_SWAP_TARGET', 'Target staff member cannot be the current assignee.');
      }
      await assertStaffAuthorizedForBranch(db, merchantId, body.targetMembershipId, shift.branchId);
    }

    const [created] = await db
      .insert(staffShiftSwapRequests)
      .values({
        merchantId,
        branchId: shift.branchId,
        shiftId: shift.id,
        requesterMembershipId: shift.membershipId,
        targetMembershipId: body.targetMembershipId ?? null,
        reason: body.reason,
        status: 'pending_manager_approval'
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      branchId: shift.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.shift_swap.requested',
      targetType: 'staff_shift_swap_requests',
      targetId: created!.id,
      metadata: {
        shiftId: shift.id,
        targetMembershipId: body.targetMembershipId ?? null
      }
    });

    const [dto] = await mapShiftSwapDtos(db, merchantId, [created!]);
    return reply.status(201).send({ shiftSwap: dto });
  });

  fastify.post<{ Params: { swapId: string } }>(
    '/api/staff/ops/shift-swaps/:swapId/decide',
    async (request, reply) => {
      const swapId = parseUuid(request.params.swapId, 'swapId');
      const body = parseBody(decideShiftSwapRequestSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updatedSwap = await db.transaction(async (tx) => {
        const [swap] = await tx
          .select()
          .from(staffShiftSwapRequests)
          .where(
            and(
              eq(staffShiftSwapRequests.id, swapId),
              eq(staffShiftSwapRequests.merchantId, merchantId)
            )
          )
          .for('update')
          .limit(1);
        if (!swap) throw notFound('SHIFT_SWAP_NOT_FOUND', 'Shift swap request not found.');
        canActorAccessBranchOrThrow(scoped.access, swap.branchId);
        if (swap.status !== 'pending_manager_approval') {
          throw conflict('SWAP_ALREADY_DECIDED', `Shift swap request is already ${swap.status}.`);
        }

        const [shift] = await tx
          .select()
          .from(staffShifts)
          .where(eq(staffShifts.id, swap.shiftId))
          .for('update')
          .limit(1);
        if (!shift || shift.status !== 'published') {
          throw conflict('SHIFT_NOT_SWAPPABLE', 'Shift is no longer active for swap.');
        }

        if (shift.branchId !== swap.branchId) {
          throw conflict(
            'STALE_SHIFT_SWAP',
            'Swap request is stale because the shift branch changed.'
          );
        }

        if (shift.membershipId !== swap.requesterMembershipId) {
          throw conflict(
            'STALE_SHIFT_SWAP',
            'This shift swap request is stale because the shift assignee changed after submission.'
          );
        }

        const resolvedTargetId = body.targetMembershipId ?? swap.targetMembershipId;
        if (body.decision === 'approve') {
          if (!resolvedTargetId) {
            throw badRequest(
              'SWAP_TARGET_REQUIRED',
              'Select a target staff member before approving this shift swap.'
            );
          }
          if (resolvedTargetId === shift.membershipId) {
            throw badRequest(
              'INVALID_SWAP_TARGET',
              'Replacement staff member cannot be the current assignee.'
            );
          }

          // Deterministic lock ordering by membership UUID ASC prevents deadlocks
          const lockIds = Array.from(new Set([shift.membershipId, resolvedTargetId])).sort();
          for (const id of lockIds) {
            await tx
              .select({ id: merchantMemberships.id })
              .from(merchantMemberships)
              .where(eq(merchantMemberships.id, id))
              .for('update');
          }

          await assertNoShiftSchedulingConflicts(tx, {
            merchantId,
            branchId: shift.branchId,
            membershipId: resolvedTargetId,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
            startLocalDate: shift.localShiftDate,
            endLocalDate: shift.endLocalShiftDate,
            excludeShiftId: shift.id
          });

          await tx
            .update(staffShifts)
            .set({
              membershipId: resolvedTargetId,
              updatedAt: new Date()
            })
            .where(eq(staffShifts.id, shift.id));
        }

        const nextStatus = body.decision === 'approve' ? 'approved' : 'rejected';
        const [savedSwap] = await tx
          .update(staffShiftSwapRequests)
          .set({
            targetMembershipId: resolvedTargetId ?? swap.targetMembershipId,
            status: nextStatus,
            reviewedByUserId: scoped.staff.staffUserId,
            reviewedAt: new Date(),
            reviewNote: body.reviewNote ?? null,
            updatedAt: new Date()
          })
          .where(eq(staffShiftSwapRequests.id, swap.id))
          .returning();

        return savedSwap!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updatedSwap.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: `staff_ops.shift_swap.${updatedSwap.status}`,
        targetType: 'staff_shift_swap_requests',
        targetId: swapId,
        metadata: {
          shiftId: updatedSwap.shiftId,
          targetMembershipId: updatedSwap.targetMembershipId,
          reviewNote: body.reviewNote ?? null
        }
      });

      const requester = await getMembershipWithBranches(
        db,
        merchantId,
        updatedSwap.requesterMembershipId
      );
      await dispatchTrackedNotification(db, deps, {
        merchantId,
        channel: 'in_app',
        category: 'transactional',
        templateKey: 'ops.swap_decided',
        recipientEmail: requester?.membership.email ?? null,
        payload: {
          messageText: `Your shift swap request was ${updatedSwap.status}.`
        }
      });

      const [dto] = await mapShiftSwapDtos(db, merchantId, [updatedSwap]);
      return { shiftSwap: dto };
    }
  );
}
