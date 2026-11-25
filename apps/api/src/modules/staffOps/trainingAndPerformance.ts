import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignTrainingSchema,
  createPerformanceReviewSchema,
  toBranchLocalDate,
  updateTrainingAssignmentSchema,
  upsertStaffGoalSchema,
  upsertStaffSkillSchema,
  upsertTrainingModuleSchema,
  type StaffGoalDto,
  type StaffOperationalContextDto,
  type StaffPerformanceReviewDto,
  type StaffSkillDto,
  type StaffTrainingAssignmentDto,
  type TrainingModuleDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { membershipBranchScopes, merchantMemberships } from '../../db/platformTenancySchema.js';
import { kdsOrderItemTickets } from '../../db/operationsPosSchema.js';
import {
  checklistRuns,
  staffGoals,
  staffPerformanceReviews,
  staffSkills,
  staffTimeEntries,
  staffTrainingAssignments,
  trainingModules
} from '../../db/staffOpsSchema.js';
import { orders } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  assertManagerCanAccessTargetStaff,
  assertStagingStaffOpsAllowed,
  getMembershipWithBranches,
  getOrCreateStaffOpsPolicy,
  loadBranchNameMap
} from './helpers.js';

function mapTrainingModuleDto(r: typeof trainingModules.$inferSelect): TrainingModuleDto {
  return {
    id: r.id,
    merchantId: r.merchantId,
    code: r.code,
    title: r.title,
    titleKm: r.titleKm,
    category: r.category,
    description: r.description,
    descriptionKm: r.descriptionKm,
    isMandatory: r.isMandatory,
    validityDays: r.validityDays,
    isActive: r.isActive,
    createdAt: r.createdAt.toISOString()
  };
}

async function mapAssignmentDtos(
  db: AppDb,
  merchantId: string,
  rows: Array<typeof staffTrainingAssignments.$inferSelect>,
  warningDays: number
): Promise<StaffTrainingAssignmentDto[]> {
  if (rows.length === 0) return [];
  const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
  const moduleIds = Array.from(new Set(rows.map((r) => r.moduleId)));
  const [branchMap, memberRows, modRows] = await Promise.all([
    loadBranchNameMap(db, merchantId),
    db
      .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
      .from(merchantMemberships)
      .where(inArray(merchantMemberships.id, memberIds)),
    db.select().from(trainingModules).where(inArray(trainingModules.id, moduleIds))
  ]);
  const memberMap = new Map(memberRows.map((m) => [m.id, m.displayName]));
  const modMap = new Map(modRows.map((m) => [m.id, m]));
  const nowMs = Date.now();
  const warnMs = warningDays * 24 * 60 * 60_000;

  return rows.map((r) => {
    const mod = modMap.get(r.moduleId);
    const expMs = r.expiresAt?.getTime() ?? null;
    const isExpired = expMs !== null && expMs <= nowMs;
    const isExpiringSoon = expMs !== null && expMs > nowMs && expMs - nowMs <= warnMs;
    return {
      id: r.id,
      merchantId: r.merchantId,
      membershipId: r.membershipId,
      staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
      branchId: r.branchId,
      branchName: r.branchId ? (branchMap.get(r.branchId) ?? null) : null,
      moduleId: r.moduleId,
      moduleCode: mod?.code ?? 'module',
      moduleTitle: mod?.title ?? 'Training Module',
      moduleTitleKm: mod?.titleKm ?? null,
      category: mod?.category ?? 'espresso_craft',
      status: isExpired && r.status === 'completed' ? 'expired' : r.status,
      assignedAt: r.assignedAt.toISOString(),
      dueAt: r.dueAt?.toISOString() ?? null,
      completedAt: r.completedAt?.toISOString() ?? null,
      certifiedAt: r.certifiedAt?.toISOString() ?? null,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      isExpiringSoon,
      isExpired,
      verifiedByUserId: r.verifiedByUserId,
      note: r.note
    };
  });
}

async function computeOperationalContext(
  db: AppDb,
  merchantId: string,
  membershipId: string,
  periodStart: string,
  periodEnd: string
): Promise<StaffOperationalContextDto> {
  const memberInfo = await getMembershipWithBranches(db, merchantId, membershipId);
  if (!memberInfo) throw notFound('STAFF_MEMBER_NOT_FOUND', 'Staff membership not found.');
  const authUserId = memberInfo.membership.authUserId;

  const [entries, kdsRows, handoffRows, checklistRows] = await Promise.all([
    db
      .select()
      .from(staffTimeEntries)
      .where(
        and(
          eq(staffTimeEntries.merchantId, merchantId),
          eq(staffTimeEntries.membershipId, membershipId),
          gte(staffTimeEntries.localShiftDate, periodStart),
          lte(staffTimeEntries.localShiftDate, periodEnd)
        )
      ),
    authUserId
      ? db
          .select({ id: kdsOrderItemTickets.id })
          .from(kdsOrderItemTickets)
          .where(
            and(
              eq(kdsOrderItemTickets.merchantId, merchantId),
              eq(kdsOrderItemTickets.bumpedByUserId, authUserId)
            )
          )
      : Promise.resolve([]),
    authUserId
      ? db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.merchantId, merchantId),
              eq(orders.handoffVerifiedByUserId, authUserId)
            )
          )
      : Promise.resolve([]),
    authUserId
      ? db
          .select({ id: checklistRuns.id })
          .from(checklistRuns)
          .where(
            and(
              eq(checklistRuns.merchantId, merchantId),
              eq(checklistRuns.completedByUserId, authUserId),
              gte(checklistRuns.localRunDate, periodStart),
              lte(checklistRuns.localRunDate, periodEnd)
            )
          )
      : Promise.resolve([])
  ]);

  const onTimeShiftCount = entries.filter((e) => e.lateMinutes === 0).length;
  const lateShiftCount = entries.filter((e) => e.lateMinutes > 0).length;

  return {
    membershipId,
    staffName: memberInfo.membership.displayName,
    periodStart,
    periodEnd,
    kdsTicketsCompleted: kdsRows.length,
    verifiedHandoffsCount: handoffRows.length,
    shiftsWorked: entries.length,
    onTimeShiftCount,
    lateShiftCount,
    checklistsCompleted: checklistRows.length,
    disclaimer:
      'Informational operational metrics provided solely as context for manager coaching and evaluation; never used as automated disciplinary scoring.'
  };
}

export function registerStaffOpsTrainingAndPerformanceRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get('/api/staff/ops/training/modules', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(trainingModules)
      .where(eq(trainingModules.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(trainingModules.title));
    return { modules: rows.map(mapTrainingModuleDto) };
  });

  fastify.post('/api/staff/ops/training/modules', async (request, reply) => {
    const body = parseBody(upsertTrainingModuleSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const now = new Date();
    const [saved] = await db
      .insert(trainingModules)
      .values({
        merchantId,
        code: body.code.toLowerCase(),
        title: body.title,
        titleKm: body.titleKm ?? null,
        category: body.category,
        description: body.description,
        descriptionKm: body.descriptionKm ?? null,
        isMandatory: body.isMandatory,
        validityDays: body.validityDays ?? null,
        isActive: body.isActive,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [trainingModules.merchantId, trainingModules.code],
        set: {
          title: body.title,
          titleKm: body.titleKm ?? null,
          category: body.category,
          description: body.description,
          descriptionKm: body.descriptionKm ?? null,
          isMandatory: body.isMandatory,
          validityDays: body.validityDays ?? null,
          isActive: body.isActive,
          updatedAt: now
        }
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.training_module.upserted',
      targetType: 'training_modules',
      targetId: saved!.id,
      metadata: { code: saved!.code }
    });

    return reply.status(201).send({ module: mapTrainingModuleDto(saved!) });
  });

  fastify.get<{ Querystring: { membershipId?: string; branchId?: string } }>(
    '/api/staff/ops/training/assignments',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.training.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

      const conditions = [eq(staffTrainingAssignments.merchantId, merchantId)];
      if (request.query.membershipId) {
        const targetId = parseUuid(request.query.membershipId, 'membershipId');
        await assertManagerCanAccessTargetStaff(db, scoped.access, targetId);
        conditions.push(eq(staffTrainingAssignments.membershipId, targetId));
      }
      if (branchId) {
        conditions.push(eq(staffTrainingAssignments.branchId, branchId));
      } else if (scoped.access.branchScopeMode === 'selected_branches') {
        if (scoped.access.allowedBranchIds.length === 0) return { assignments: [] };
        const scopedMemberIds = await db
          .select({ membershipId: membershipBranchScopes.membershipId })
          .from(membershipBranchScopes)
          .where(inArray(membershipBranchScopes.branchId, scoped.access.allowedBranchIds));
        const ids = Array.from(new Set(scopedMemberIds.map((s) => s.membershipId)));
        if (ids.length === 0) return { assignments: [] };
        conditions.push(inArray(staffTrainingAssignments.membershipId, ids));
      }

      const rows = await db
        .select()
        .from(staffTrainingAssignments)
        .where(and(...conditions))
        .orderBy(desc(staffTrainingAssignments.assignedAt))
        .limit(200);

      return {
        assignments: await mapAssignmentDtos(db, merchantId, rows, policy.certExpiryWarningDays)
      };
    }
  );

  fastify.post('/api/staff/ops/training/assignments', async (request, reply) => {
    const body = parseBody(assignTrainingSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    assertStagingStaffOpsAllowed(env, policy);

    const target = await assertManagerCanAccessTargetStaff(db, scoped.access, body.membershipId);
    const [mod] = await db
      .select()
      .from(trainingModules)
      .where(and(eq(trainingModules.id, body.moduleId), eq(trainingModules.merchantId, merchantId)))
      .limit(1);
    if (!mod) throw notFound('TRAINING_MODULE_NOT_FOUND', 'Training module not found.');

    const [created] = await db
      .insert(staffTrainingAssignments)
      .values({
        merchantId,
        membershipId: body.membershipId,
        branchId: target.allowedBranchIds[0] ?? null,
        moduleId: mod.id,
        status: 'assigned',
        assignedByUserId: scoped.staff.staffUserId,
        dueAt: body.dueAt ? new Date(body.dueAt) : null,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        note: body.note ?? null
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.training.assigned',
      targetType: 'staff_training_assignments',
      targetId: created!.id,
      metadata: { membershipId: body.membershipId, moduleCode: mod.code }
    });

    const [dto] = await mapAssignmentDtos(
      db,
      merchantId,
      [created!],
      policy.certExpiryWarningDays
    );
    return reply.status(201).send({ assignment: dto });
  });

  fastify.patch<{ Params: { assignmentId: string } }>(
    '/api/staff/ops/training/assignments/:assignmentId',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const body = parseBody(updateTrainingAssignmentSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.training.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

      const [existing] = await db
        .select()
        .from(staffTrainingAssignments)
        .where(
          and(
            eq(staffTrainingAssignments.id, assignmentId),
            eq(staffTrainingAssignments.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!existing) throw notFound('TRAINING_ASSIGNMENT_NOT_FOUND', 'Training assignment not found.');
      await assertManagerCanAccessTargetStaff(db, scoped.access, existing.membershipId);

      const [mod] = await db
        .select()
        .from(trainingModules)
        .where(eq(trainingModules.id, existing.moduleId))
        .limit(1);

      const now = new Date();
      const nextStatus = body.status ?? existing.status;
      const nextCompletedAt =
        body.completedAt !== undefined
          ? body.completedAt
            ? new Date(body.completedAt)
            : null
          : nextStatus === 'completed' && !existing.completedAt
            ? now
            : existing.completedAt;
      const nextCertifiedAt =
        body.certifiedAt !== undefined
          ? body.certifiedAt
            ? new Date(body.certifiedAt)
            : null
          : nextStatus === 'completed' && !existing.certifiedAt
            ? now
            : existing.certifiedAt;

      let nextExpiresAt =
        body.expiresAt !== undefined
          ? body.expiresAt
            ? new Date(body.expiresAt)
            : null
          : existing.expiresAt;

      if (
        body.expiresAt === undefined &&
        nextStatus === 'completed' &&
        !nextExpiresAt &&
        mod?.validityDays
      ) {
        const ref = nextCertifiedAt ?? now;
        nextExpiresAt = new Date(ref.getTime() + mod.validityDays * 24 * 60 * 60_000);
      }

      const [updated] = await db
        .update(staffTrainingAssignments)
        .set({
          status: nextStatus,
          completedAt: nextCompletedAt,
          certifiedAt: nextCertifiedAt,
          expiresAt: nextExpiresAt,
          verifiedByUserId: nextStatus === 'completed' ? scoped.staff.staffUserId : existing.verifiedByUserId,
          note: body.note !== undefined ? body.note : existing.note,
          updatedAt: now
        })
        .where(eq(staffTrainingAssignments.id, assignmentId))
        .returning();

      await recordAuditLog(db, {
        merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.training_assignment.updated',
        targetType: 'staff_training_assignments',
        targetId: assignmentId,
        metadata: { status: updated!.status, expiresAt: updated!.expiresAt?.toISOString() ?? null }
      });

      const [dto] = await mapAssignmentDtos(
        db,
        merchantId,
        [updated!],
        policy.certExpiryWarningDays
      );
      return { assignment: dto };
    }
  );

  fastify.get<{ Querystring: { membershipId?: string } }>(
    '/api/staff/ops/skills',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.training.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const conditions = [eq(staffSkills.merchantId, merchantId)];
      if (request.query.membershipId) {
        const mId = parseUuid(request.query.membershipId, 'membershipId');
        await assertManagerCanAccessTargetStaff(db, scoped.access, mId);
        conditions.push(eq(staffSkills.membershipId, mId));
      }

      const rows = await db
        .select()
        .from(staffSkills)
        .where(and(...conditions))
        .orderBy(asc(staffSkills.skillName));
      const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
      const members =
        memberIds.length > 0
          ? await db
              .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
              .from(merchantMemberships)
              .where(inArray(merchantMemberships.id, memberIds))
          : [];
      const memberMap = new Map(members.map((m) => [m.id, m.displayName]));

      const skills: StaffSkillDto[] = rows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
        skillCode: r.skillCode,
        skillName: r.skillName,
        proficiency: r.proficiency,
        certifiedAt: r.certifiedAt?.toISOString() ?? null,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        assessedByUserId: r.assessedByUserId,
        note: r.note,
        updatedAt: r.updatedAt.toISOString()
      }));
      return { skills };
    }
  );

  fastify.post('/api/staff/ops/skills', async (request, reply) => {
    const body = parseBody(upsertStaffSkillSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const target = await assertManagerCanAccessTargetStaff(db, scoped.access, body.membershipId);

    const now = new Date();
    const [saved] = await db
      .insert(staffSkills)
      .values({
        merchantId,
        membershipId: body.membershipId,
        skillCode: body.skillCode.toLowerCase(),
        skillName: body.skillName,
        proficiency: body.proficiency,
        certifiedAt: body.certifiedAt ? new Date(body.certifiedAt) : now,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        assessedByUserId: scoped.staff.staffUserId,
        note: body.note ?? null,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [staffSkills.merchantId, staffSkills.membershipId, staffSkills.skillCode],
        set: {
          skillName: body.skillName,
          proficiency: body.proficiency,
          certifiedAt: body.certifiedAt ? new Date(body.certifiedAt) : now,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          assessedByUserId: scoped.staff.staffUserId,
          note: body.note ?? null,
          updatedAt: now
        }
      })
      .returning();

    return reply.status(201).send({
      skill: {
        id: saved!.id,
        membershipId: saved!.membershipId,
        staffName: target.membership.displayName,
        skillCode: saved!.skillCode,
        skillName: saved!.skillName,
        proficiency: saved!.proficiency,
        certifiedAt: saved!.certifiedAt?.toISOString() ?? null,
        expiresAt: saved!.expiresAt?.toISOString() ?? null,
        assessedByUserId: saved!.assessedByUserId,
        note: saved!.note,
        updatedAt: saved!.updatedAt.toISOString()
      }
    });
  });

  fastify.get<{ Querystring: { membershipId?: string } }>(
    '/api/staff/ops/goals',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.training.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const conditions = [eq(staffGoals.merchantId, merchantId)];
      if (request.query.membershipId) {
        const mId = parseUuid(request.query.membershipId, 'membershipId');
        await assertManagerCanAccessTargetStaff(db, scoped.access, mId);
        conditions.push(eq(staffGoals.membershipId, mId));
      }

      const rows = await db
        .select()
        .from(staffGoals)
        .where(and(...conditions))
        .orderBy(desc(staffGoals.updatedAt));
      const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
      const members =
        memberIds.length > 0
          ? await db
              .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
              .from(merchantMemberships)
              .where(inArray(merchantMemberships.id, memberIds))
          : [];
      const memberMap = new Map(members.map((m) => [m.id, m.displayName]));

      const goals: StaffGoalDto[] = rows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
        title: r.title,
        description: r.description,
        targetDate: r.targetDate,
        status: r.status,
        progressNotes: r.progressNotes,
        createdByUserId: r.createdByUserId,
        updatedAt: r.updatedAt.toISOString()
      }));
      return { goals };
    }
  );

  fastify.post('/api/staff/ops/goals', async (request, reply) => {
    const body = parseBody(upsertStaffGoalSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const target = await assertManagerCanAccessTargetStaff(db, scoped.access, body.membershipId);

    const [created] = await db
      .insert(staffGoals)
      .values({
        merchantId,
        membershipId: body.membershipId,
        title: body.title,
        description: body.description ?? null,
        targetDate: body.targetDate ?? null,
        status: body.status,
        progressNotes: body.progressNotes ?? null,
        createdByUserId: scoped.staff.staffUserId
      })
      .returning();

    return reply.status(201).send({
      goal: {
        id: created!.id,
        membershipId: created!.membershipId,
        staffName: target.membership.displayName,
        title: created!.title,
        description: created!.description,
        targetDate: created!.targetDate,
        status: created!.status,
        progressNotes: created!.progressNotes,
        createdByUserId: created!.createdByUserId,
        updatedAt: created!.updatedAt.toISOString()
      }
    });
  });

  fastify.get<{ Querystring: { membershipId?: string } }>(
    '/api/staff/ops/reviews',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.training.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const conditions = [eq(staffPerformanceReviews.merchantId, merchantId)];
      if (request.query.membershipId) {
        const mId = parseUuid(request.query.membershipId, 'membershipId');
        await assertManagerCanAccessTargetStaff(db, scoped.access, mId);
        conditions.push(eq(staffPerformanceReviews.membershipId, mId));
      } else if (scoped.access.branchScopeMode === 'selected_branches') {
        if (scoped.access.allowedBranchIds.length === 0) return { reviews: [] };
        const scopedMemberIds = await db
          .select({ membershipId: membershipBranchScopes.membershipId })
          .from(membershipBranchScopes)
          .where(inArray(membershipBranchScopes.branchId, scoped.access.allowedBranchIds));
        const ids = Array.from(new Set(scopedMemberIds.map((s) => s.membershipId)));
        if (ids.length === 0) return { reviews: [] };
        conditions.push(inArray(staffPerformanceReviews.membershipId, ids));
      }

      const rows = await db
        .select()
        .from(staffPerformanceReviews)
        .where(and(...conditions))
        .orderBy(desc(staffPerformanceReviews.createdAt))
        .limit(100);
      const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
      const members =
        memberIds.length > 0
          ? await db
              .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
              .from(merchantMemberships)
              .where(inArray(merchantMemberships.id, memberIds))
          : [];
      const memberMap = new Map(members.map((m) => [m.id, m.displayName]));

      const reviews: StaffPerformanceReviewDto[] = rows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
        branchId: r.branchId,
        reviewType: r.reviewType,
        visibility: r.visibility,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        summary: r.summary,
        strengths: r.strengths,
        coachingNotes: r.coachingNotes,
        operationalContextJson: r.operationalContextJson,
        authorUserId: r.authorUserId,
        acknowledgedByStaffAt: r.acknowledgedByStaffAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString()
      }));
      return { reviews };
    }
  );

  fastify.post('/api/staff/ops/reviews', async (request, reply) => {
    const body = parseBody(createPerformanceReviewSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const target = await assertManagerCanAccessTargetStaff(db, scoped.access, body.membershipId);
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

    const today = toBranchLocalDate(new Date(), policy.branchTimezone);
    const pStart = body.periodStart ?? today;
    const pEnd = body.periodEnd ?? today;
    const opContext = body.includeOperationalContext
      ? await computeOperationalContext(db, merchantId, body.membershipId, pStart, pEnd)
      : {};

    const [created] = await db
      .insert(staffPerformanceReviews)
      .values({
        merchantId,
        membershipId: body.membershipId,
        branchId: body.branchId ?? target.allowedBranchIds[0] ?? null,
        reviewType: body.reviewType,
        visibility: body.visibility,
        periodStart: body.periodStart ?? null,
        periodEnd: body.periodEnd ?? null,
        summary: body.summary,
        strengths: body.strengths ?? null,
        coachingNotes: body.coachingNotes ?? null,
        operationalContextJson: opContext as Record<string, unknown>,
        authorUserId: scoped.staff.staffUserId
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      branchId: created!.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.performance_review.created',
      targetType: 'staff_performance_reviews',
      targetId: created!.id,
      metadata: {
        targetMembershipId: body.membershipId,
        visibility: body.visibility,
        reviewType: body.reviewType
      }
    });

    return reply.status(201).send({
      review: {
        id: created!.id,
        membershipId: created!.membershipId,
        staffName: target.membership.displayName,
        branchId: created!.branchId,
        reviewType: created!.reviewType,
        visibility: created!.visibility,
        periodStart: created!.periodStart,
        periodEnd: created!.periodEnd,
        summary: created!.summary,
        strengths: created!.strengths,
        coachingNotes: created!.coachingNotes,
        operationalContextJson: created!.operationalContextJson,
        authorUserId: created!.authorUserId,
        acknowledgedByStaffAt: null,
        createdAt: created!.createdAt.toISOString()
      }
    });
  });

  fastify.get<{
    Params: { membershipId: string };
    Querystring: { periodStart?: string; periodEnd?: string };
  }>('/api/staff/ops/training/staff/:membershipId/context', async (request, reply) => {
    const membershipId = parseUuid(request.params.membershipId, 'membershipId');
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.training.manage'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    await assertManagerCanAccessTargetStaff(db, scoped.access, membershipId);

    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    const today = toBranchLocalDate(new Date(), policy.branchTimezone);
    const context = await computeOperationalContext(
      db,
      merchantId,
      membershipId,
      request.query.periodStart ?? today,
      request.query.periodEnd ?? today
    );
    return { context };
  });

  fastify.get('/api/staff/ops/my/training-performance', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const myId = scoped.access.membershipId;
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

    const [assignRows, skillRows, goalRows, sharedReviewRows] = await Promise.all([
      db
        .select()
        .from(staffTrainingAssignments)
        .where(
          and(
            eq(staffTrainingAssignments.merchantId, merchantId),
            eq(staffTrainingAssignments.membershipId, myId)
          )
        )
        .orderBy(desc(staffTrainingAssignments.assignedAt)),
      db
        .select()
        .from(staffSkills)
        .where(and(eq(staffSkills.merchantId, merchantId), eq(staffSkills.membershipId, myId)))
        .orderBy(asc(staffSkills.skillName)),
      db
        .select()
        .from(staffGoals)
        .where(and(eq(staffGoals.merchantId, merchantId), eq(staffGoals.membershipId, myId)))
        .orderBy(desc(staffGoals.updatedAt)),
      // NEVER return manager_only_confidential evaluations to self-view
      db
        .select()
        .from(staffPerformanceReviews)
        .where(
          and(
            eq(staffPerformanceReviews.merchantId, merchantId),
            eq(staffPerformanceReviews.membershipId, myId),
            eq(staffPerformanceReviews.visibility, 'shared_with_staff')
          )
        )
        .orderBy(desc(staffPerformanceReviews.createdAt))
    ]);

    return {
      assignments: await mapAssignmentDtos(db, merchantId, assignRows, policy.certExpiryWarningDays),
      skills: skillRows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: scoped.access.displayName,
        skillCode: r.skillCode,
        skillName: r.skillName,
        proficiency: r.proficiency,
        certifiedAt: r.certifiedAt?.toISOString() ?? null,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        assessedByUserId: r.assessedByUserId,
        note: r.note,
        updatedAt: r.updatedAt.toISOString()
      })),
      goals: goalRows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: scoped.access.displayName,
        title: r.title,
        description: r.description,
        targetDate: r.targetDate,
        status: r.status,
        progressNotes: r.progressNotes,
        createdByUserId: r.createdByUserId,
        updatedAt: r.updatedAt.toISOString()
      })),
      sharedReviews: sharedReviewRows.map((r) => ({
        id: r.id,
        membershipId: r.membershipId,
        staffName: scoped.access.displayName,
        branchId: r.branchId,
        reviewType: r.reviewType,
        visibility: r.visibility,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        summary: r.summary,
        strengths: r.strengths,
        coachingNotes: r.coachingNotes,
        operationalContextJson: r.operationalContextJson,
        authorUserId: r.authorUserId,
        acknowledgedByStaffAt: r.acknowledgedByStaffAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString()
      }))
    };
  });

  fastify.post<{ Params: { reviewId: string } }>(
    '/api/staff/ops/my/reviews/:reviewId/acknowledge',
    async (request, reply) => {
      const reviewId = parseUuid(request.params.reviewId, 'reviewId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const [existing] = await db
        .select()
        .from(staffPerformanceReviews)
        .where(
          and(
            eq(staffPerformanceReviews.id, reviewId),
            eq(staffPerformanceReviews.merchantId, scoped.merchant.merchantId),
            eq(staffPerformanceReviews.membershipId, scoped.access.membershipId)
          )
        )
        .limit(1);
      if (!existing || existing.visibility !== 'shared_with_staff') {
        throw forbidden('REVIEW_NOT_ACCESSIBLE', 'This evaluation is confidential or not found.');
      }

      const [updated] = await db
        .update(staffPerformanceReviews)
        .set({ acknowledgedByStaffAt: new Date(), updatedAt: new Date() })
        .where(eq(staffPerformanceReviews.id, reviewId))
        .returning();

      return { acknowledgedAt: updated!.acknowledgedByStaffAt!.toISOString() };
    }
  );
}
