import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  DEFAULT_BRANCH_TIMEZONE,
  assignChecklistEvidenceBranchSchema,
  createChecklistRunSchema,
  createChecklistTemplateSchema,
  generateDueChecklistsSchema,
  migrateLegacyEvidenceSchema,
  publishChecklistVersionSchema,
  reopenChecklistRunSchema,
  reviewChecklistRunSchema,
  toBranchLocalDate,
  updateChecklistRunItemSchema,
  updateChecklistTemplateSchema,
  uploadChecklistEvidenceSchema,
  type ChecklistRunDto,
  type ChecklistRunItemDto,
  type ChecklistRunReviewDto,
  type ChecklistTemplateDto,
  type EvidenceMigrationAssetStatusDto,
  type EvidenceMigrationExecutionResultDto,
  type EvidenceMigrationStatusResponseDto,
  type EvidenceSharedReferenceDto,
  type StaffOperationalAlertDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles
} from '../../db/platformTenancySchema.js';
import {
  mediaAssets,
  productBundles,
  storefrontPages
} from '../../db/catalogRecipesSchema.js';
import {
  checklistRunItems,
  checklistRunReviews,
  checklistRuns,
  checklistTemplateVersions,
  checklistTemplates,
  staffOperationalAlerts,
  staffPrivateMediaFiles,
  staffShifts
} from '../../db/staffOpsSchema.js';
import { driverDocuments, driverExpenses } from '../../db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { pickupLocations, products, promoBanners } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import {
  buildPublicCatalogObjectUrl,
  fetchLegacyPublicEvidenceObject,
  fetchPrivateSupabaseObject,
  parseImageDataUrl,
  revokeLegacyPublicEvidenceObject,
  storePrivateEvidenceBuffer,
  storePrivateEvidenceImage,
  verifyPrivateStoredEvidenceObject
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { dispatchTrackedNotification } from '../notifications/outbox.js';
import { resolveRuntimeAutomationSecrets } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';
import { recordSchedulerRun } from '../ops/diagnostics.js';
import type { DbOrTx } from '../orders/queries.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import {
  assertStaffAuthorizedForBranch,
  canActorAccessBranchOrThrow,
  getOrCreateStaffOpsPolicy,
  loadBranchNameMap
} from './helpers.js';

function isPgUniqueViolation(err: unknown): boolean {
  const code =
    (err as { code?: string; cause?: { code?: string } } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === '23505';
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const asUtc = Date.UTC(
    num('year'),
    num('month') - 1,
    num('day'),
    num('hour'),
    num('minute'),
    num('second')
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Convert a YYYY-MM-DD local branch date and HH:MM time (e.g. Asia/Phnom_Penh ICT) into UTC Date.
 */
function branchLocalDateTimeToUtc(
  localDate: string,
  hhmm: string,
  timeZone: string = DEFAULT_BRANCH_TIMEZONE
): Date {
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  const [hh, mm] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  const approxUtc = new Date(Date.UTC(y!, m! - 1, d!, hh ?? 7, mm ?? 30, 0));
  const offset = getTimeZoneOffsetMs(approxUtc, timeZone);
  return new Date(approxUtc.getTime() - offset);
}

function getLocalWeekday(localDate: string): number {
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

function buildPrivateEvidenceUrl(assetId: string): string {
  return `/api/staff/ops/checklists/evidence/${assetId}`;
}

async function mapTemplateDtos(
  db: DbOrTx,
  merchantId: string,
  rows: Array<typeof checklistTemplates.$inferSelect>
): Promise<ChecklistTemplateDto[]> {
  if (rows.length === 0) return [];
  const tplIds = rows.map((r) => r.id);
  const versions = await db
    .select()
    .from(checklistTemplateVersions)
    .where(inArray(checklistTemplateVersions.templateId, tplIds))
    .orderBy(desc(checklistTemplateVersions.versionNumber));

  const versionsByTpl = new Map<string, Array<typeof checklistTemplateVersions.$inferSelect>>();
  for (const v of versions) {
    const list = versionsByTpl.get(v.templateId) ?? [];
    list.push(v);
    versionsByTpl.set(v.templateId, list);
  }

  return rows.map((t) => {
    const vList = versionsByTpl.get(t.id) ?? [];
    const latest = vList[0];
    return {
      id: t.id,
      merchantId: t.merchantId,
      branchId: t.branchId,
      code: t.code,
      title: t.title,
      titleKh: t.titleKh,
      checklistType: t.checklistType,
      recurrenceRule: t.recurrenceRule,
      dueTimeLocal: t.dueTimeLocal,
      requiresAcknowledgment: t.requiresAcknowledgment,
      requiresManagerReview: t.requiresManagerReview,
      isActive: t.isActive,
      latestVersion: latest
        ? {
            id: latest.id,
            templateId: latest.templateId,
            versionNumber: latest.versionNumber,
            sopBodyEn: latest.sopBodyEn,
            sopBodyKh: latest.sopBodyKh,
            items: Array.isArray(latest.itemsJson) ? latest.itemsJson : [],
            publishedAt: latest.publishedAt.toISOString(),
            publishedByUserId: latest.publishedByUserId
          }
        : null,
      versionsCount: vList.length,
      updatedAt: t.updatedAt.toISOString()
    };
  });
}

async function mapRunDtos(
  db: DbOrTx,
  merchantId: string,
  rows: Array<typeof checklistRuns.$inferSelect>
): Promise<ChecklistRunDto[]> {
  if (rows.length === 0) return [];
  const runIds = rows.map((r) => r.id);
  const tplIds = Array.from(new Set(rows.map((r) => r.templateId)));
  const memberIds = Array.from(
    new Set(rows.map((r) => r.assignedMembershipId).filter((id): id is string => Boolean(id)))
  );

  const [branchMap, tplRows, memberRows, itemRows, reviewRows] = await Promise.all([
    loadBranchNameMap(db as AppDb, merchantId),
    db.select().from(checklistTemplates).where(inArray(checklistTemplates.id, tplIds)),
    memberIds.length > 0
      ? db
          .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(inArray(merchantMemberships.id, memberIds))
      : Promise.resolve([]),
    db
      .select()
      .from(checklistRunItems)
      .where(inArray(checklistRunItems.runId, runIds))
      .orderBy(asc(checklistRunItems.sortOrder)),
    db
      .select()
      .from(checklistRunReviews)
      .where(inArray(checklistRunReviews.runId, runIds))
      .orderBy(asc(checklistRunReviews.createdAt))
  ]);

  const tplMap = new Map(tplRows.map((t) => [t.id, t]));
  const memberMap = new Map(memberRows.map((m) => [m.id, m.displayName]));
  const itemsByRun = new Map<string, ChecklistRunItemDto[]>();
  for (const item of itemRows) {
    const list = itemsByRun.get(item.runId) ?? [];
    list.push({
      id: item.id,
      runId: item.runId,
      itemKey: item.itemKey,
      labelSnapshot: item.labelSnapshot,
      labelKhSnapshot: item.labelKhSnapshot,
      requiresEvidence: item.requiresEvidence,
      isCompleted: item.isCompleted,
      completedByUserId: item.completedByUserId,
      completedAt: item.completedAt?.toISOString() ?? null,
      evidenceMediaAssetId: item.evidenceMediaAssetId,
      evidenceUrl: item.evidenceMediaAssetId
        ? buildPrivateEvidenceUrl(item.evidenceMediaAssetId)
        : item.evidenceUrl,
      note: item.note,
      sortOrder: item.sortOrder
    });
    itemsByRun.set(item.runId, list);
  }

  const reviewsByRun = new Map<string, ChecklistRunReviewDto[]>();
  for (const rv of reviewRows) {
    const list = reviewsByRun.get(rv.runId) ?? [];
    list.push({
      id: rv.id,
      runId: rv.runId,
      reviewAction: rv.reviewAction,
      previousStatus: rv.previousStatus,
      nextStatus: rv.nextStatus,
      actorUserId: rv.actorUserId,
      note: rv.note,
      createdAt: rv.createdAt.toISOString()
    });
    reviewsByRun.set(rv.runId, list);
  }

  const nowMs = Date.now();
  return rows.map((r) => {
    const tpl = tplMap.get(r.templateId);
    const isOverdue =
      !['completed', 'reviewed_approved'].includes(r.status) && r.dueAt.getTime() < nowMs;
    return {
      id: r.id,
      merchantId: r.merchantId,
      branchId: r.branchId,
      branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
      templateId: r.templateId,
      templateTitle: tpl?.title ?? 'Operating Checklist',
      templateTitleKh: tpl?.titleKh ?? null,
      checklistType: tpl?.checklistType ?? 'opening',
      templateVersionId: r.templateVersionId,
      templateVersionNumber: r.templateVersionNumber,
      sopBodyEnSnapshot: r.sopBodyEnSnapshot,
      sopBodyKhSnapshot: r.sopBodyKhSnapshot,
      shiftId: r.shiftId,
      assignedMembershipId: r.assignedMembershipId,
      assignedStaffName: r.assignedMembershipId
        ? (memberMap.get(r.assignedMembershipId) ?? 'Staff Member')
        : null,
      localRunDate: r.localRunDate,
      recurrenceSlotKey: r.recurrenceSlotKey ?? null,
      dueAt: r.dueAt.toISOString(),
      status: r.status,
      isOverdue,
      acknowledgedByUserId: r.acknowledgedByUserId,
      acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null,
      completedByUserId: r.completedByUserId,
      completedAt: r.completedAt?.toISOString() ?? null,
      reviewedByUserId: r.reviewedByUserId,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewNote: r.reviewNote,
      reopenCount: r.reopenCount,
      lastReopenedByUserId: r.lastReopenedByUserId ?? null,
      lastReopenedAt: r.lastReopenedAt?.toISOString() ?? null,
      lastReopenReason: r.lastReopenReason ?? null,
      missedAlertSentAt: r.missedAlertSentAt?.toISOString() ?? null,
      reviews: reviewsByRun.get(r.id) ?? [],
      items: itemsByRun.get(r.id) ?? [],
      createdAt: r.createdAt.toISOString()
    };
  });
}

async function listBranchChecklistManagers(
  db: DbOrTx,
  merchantId: string,
  branchId: string
): Promise<Array<{ membershipId: string; email: string; displayName: string }>> {
  const memberRows = await db
    .select({
      id: merchantMemberships.id,
      email: merchantMemberships.email,
      displayName: merchantMemberships.displayName,
      branchScopeMode: merchantMemberships.branchScopeMode,
      permissionsJson: merchantRoles.permissionsJson
    })
    .from(merchantMemberships)
    .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
    .where(
      and(eq(merchantMemberships.merchantId, merchantId), eq(merchantMemberships.isActive, true))
    );

  const candidates = memberRows.filter(
    (m) => Array.isArray(m.permissionsJson) && m.permissionsJson.includes('ops.checklists.manage')
  );
  if (candidates.length === 0) return [];

  const scopedIds = candidates
    .filter((c) => c.branchScopeMode === 'selected_branches')
    .map((c) => c.id);
  const scopeRows =
    scopedIds.length > 0
      ? await db
          .select()
          .from(membershipBranchScopes)
          .where(inArray(membershipBranchScopes.membershipId, scopedIds))
      : [];
  const scopeMap = new Map<string, Set<string>>();
  for (const s of scopeRows) {
    const set = scopeMap.get(s.membershipId) ?? new Set<string>();
    set.add(s.branchId);
    scopeMap.set(s.membershipId, set);
  }

  return candidates
    .filter((c) => {
      if (c.branchScopeMode === 'all_branches') return true;
      return scopeMap.get(c.id)?.has(branchId) ?? false;
    })
    .map((c) => ({ membershipId: c.id, email: c.email, displayName: c.displayName }));
}

export async function generateDueChecklistRuns(
  db: AppDb,
  input: {
    merchantId: string;
    branchId?: string;
    allowedBranchIds?: string[] | null;
    localRunDate?: string;
    asOf?: Date;
    actorUserId?: string | null;
  }
): Promise<{
  localRunDate: string;
  createdCount: number;
  existingSkippedCount: number;
  createdRunIds: string[];
}> {
  const policy = await getOrCreateStaffOpsPolicy(db, input.merchantId);
  const asOf = input.asOf ?? new Date();
  const localRunDate =
    input.localRunDate ?? toBranchLocalDate(asOf, policy.branchTimezone);

  const branchRows = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, input.merchantId));
  const targetBranchIds = branchRows
    .map((b) => b.id)
    .filter((id) => {
      if (input.branchId && id !== input.branchId) return false;
      if (input.allowedBranchIds && !input.allowedBranchIds.includes(id)) return false;
      return true;
    });

  if (targetBranchIds.length === 0) {
    return { localRunDate, createdCount: 0, existingSkippedCount: 0, createdRunIds: [] };
  }

  const templates = await db
    .select()
    .from(checklistTemplates)
    .where(
      and(
        eq(checklistTemplates.merchantId, input.merchantId),
        eq(checklistTemplates.isActive, true)
      )
    );
  const recurringTemplates = templates.filter((t) => t.recurrenceRule !== 'ad_hoc');
  if (recurringTemplates.length === 0) {
    return { localRunDate, createdCount: 0, existingSkippedCount: 0, createdRunIds: [] };
  }

  const tplIds = recurringTemplates.map((t) => t.id);
  const allVersions = await db
    .select()
    .from(checklistTemplateVersions)
    .where(inArray(checklistTemplateVersions.templateId, tplIds))
    .orderBy(desc(checklistTemplateVersions.versionNumber));
  const latestVersionByTpl = new Map<string, typeof checklistTemplateVersions.$inferSelect>();
  for (const v of allVersions) {
    if (!latestVersionByTpl.has(v.templateId)) {
      latestVersionByTpl.set(v.templateId, v);
    }
  }

  const publishedShifts = await db
    .select()
    .from(staffShifts)
    .where(
      and(
        eq(staffShifts.merchantId, input.merchantId),
        eq(staffShifts.localShiftDate, localRunDate),
        eq(staffShifts.status, 'published'),
        inArray(staffShifts.branchId, targetBranchIds)
      )
    );

  const shiftsByBranch = new Map<string, Array<typeof staffShifts.$inferSelect>>();
  for (const s of publishedShifts) {
    const list = shiftsByBranch.get(s.branchId) ?? [];
    list.push(s);
    shiftsByBranch.set(s.branchId, list);
  }

  const targetWeekday = getLocalWeekday(localRunDate);
  const createdRunIds: string[] = [];
  let existingSkippedCount = 0;

  await db.transaction(async (tx) => {
    for (const tpl of recurringTemplates) {
      const latestVer = latestVersionByTpl.get(tpl.id);
      if (!latestVer) continue;
      const items = Array.isArray(latestVer.itemsJson) ? latestVer.itemsJson : [];

      const tplBranchIds = tpl.branchId
        ? targetBranchIds.filter((id) => id === tpl.branchId)
        : targetBranchIds;

      for (const bId of tplBranchIds) {
        interface CandidateSlot {
          slotKey: string;
          dueAt: Date;
          shiftId: string | null;
          assignedMembershipId: string | null;
        }
        const slots: CandidateSlot[] = [];

        if (tpl.recurrenceRule === 'daily_open' || tpl.recurrenceRule === 'daily_close') {
          slots.push({
            slotKey: `${tpl.recurrenceRule}:${localRunDate}`,
            dueAt: branchLocalDateTimeToUtc(localRunDate, tpl.dueTimeLocal, policy.branchTimezone),
            shiftId: null,
            assignedMembershipId: null
          });
        } else if (tpl.recurrenceRule === 'weekly') {
          const tplWeekday = getLocalWeekday(
            toBranchLocalDate(tpl.createdAt, policy.branchTimezone)
          );
          if (targetWeekday === tplWeekday) {
            slots.push({
              slotKey: `weekly:${localRunDate}`,
              dueAt: branchLocalDateTimeToUtc(
                localRunDate,
                tpl.dueTimeLocal,
                policy.branchTimezone
              ),
              shiftId: null,
              assignedMembershipId: null
            });
          }
        } else if (tpl.recurrenceRule === 'per_shift') {
          const branchShifts = shiftsByBranch.get(bId) ?? [];
          for (const s of branchShifts) {
            const configuredDue = branchLocalDateTimeToUtc(
              localRunDate,
              tpl.dueTimeLocal,
              policy.branchTimezone
            );
            const dueAt =
              configuredDue.getTime() >= s.startsAt.getTime() &&
              configuredDue.getTime() <= s.endsAt.getTime()
                ? configuredDue
                : new Date(s.startsAt.getTime() + 30 * 60_000);
            slots.push({
              slotKey: `per_shift:${s.id}`,
              dueAt,
              shiftId: s.id,
              assignedMembershipId: s.membershipId
            });
          }
        }

        for (const slot of slots) {
          const [inserted] = await tx
            .insert(checklistRuns)
            .values({
              merchantId: input.merchantId,
              branchId: bId,
              templateId: tpl.id,
              templateVersionId: latestVer.id,
              templateVersionNumber: latestVer.versionNumber,
              sopBodyEnSnapshot: latestVer.sopBodyEn,
              sopBodyKhSnapshot: latestVer.sopBodyKh,
              shiftId: slot.shiftId,
              assignedMembershipId: slot.assignedMembershipId,
              localRunDate,
              recurrenceSlotKey: slot.slotKey,
              dueAt: slot.dueAt,
              status: 'pending'
            })
            .onConflictDoNothing()
            .returning({ id: checklistRuns.id });

          if (!inserted) {
            existingSkippedCount += 1;
            continue;
          }

          if (items.length > 0) {
            await tx.insert(checklistRunItems).values(
              items.map((item, idx) => ({
                merchantId: input.merchantId,
                runId: inserted.id,
                itemKey: item.itemKey,
                labelSnapshot: item.label,
                labelKhSnapshot: item.labelKh ?? null,
                requiresEvidence: Boolean(item.requiresEvidence),
                isCompleted: false,
                sortOrder: item.sortOrder ?? idx + 1
              }))
            );
          }

          createdRunIds.push(inserted.id);
        }
      }
    }
  });

  if (createdRunIds.length > 0) {
    await recordAuditLog(db, {
      merchantId: input.merchantId,
      branchId: input.branchId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorType: input.actorUserId ? 'merchant_staff' : 'system',
      action: 'staff_ops.checklists.recurring_generated',
      targetType: 'checklist_runs',
      targetId: input.branchId ?? input.merchantId,
      metadata: {
        localRunDate,
        createdCount: createdRunIds.length,
        existingSkippedCount
      }
    });
  }

  return {
    localRunDate,
    createdCount: createdRunIds.length,
    existingSkippedCount,
    createdRunIds
  };
}

export async function sweepMissedChecklistRuns(
  db: AppDb,
  deps: { emailSender?: EmailSender; telegramNotifier?: TelegramNotifier },
  input: {
    merchantId: string;
    branchId?: string;
    allowedBranchIds?: string[] | null;
    asOf?: Date;
    actorUserId?: string | null;
  }
): Promise<{
  flaggedCount: number;
  runIds: string[];
  alertsCreatedCount: number;
  alertsDeduplicatedCount: number;
}> {
  const asOf = input.asOf ?? new Date();
  if (!input.branchId && input.allowedBranchIds && input.allowedBranchIds.length === 0) {
    return {
      flaggedCount: 0,
      runIds: [],
      alertsCreatedCount: 0,
      alertsDeduplicatedCount: 0
    };
  }
  const branchNameMap = await loadBranchNameMap(db, input.merchantId);

  const sweepResult = await db.transaction(async (tx) => {
    const overdueRuns = await tx
      .select()
      .from(checklistRuns)
      .where(
        and(
          eq(checklistRuns.merchantId, input.merchantId),
          inArray(checklistRuns.status, ['pending', 'acknowledged', 'in_progress']),
          lt(checklistRuns.dueAt, asOf),
          ...(input.branchId
            ? [eq(checklistRuns.branchId, input.branchId)]
            : input.allowedBranchIds && input.allowedBranchIds.length > 0
              ? [inArray(checklistRuns.branchId, input.allowedBranchIds)]
              : [])
        )
      )
      .for('update');

    const now = new Date();
    const flaggedIds: string[] = [];
    const alertsToNotify: Array<{
      alertId: string;
      branchId: string;
      branchName: string;
      recipientEmail: string | null;
      message: string;
    }> = [];
    let alertsDeduplicatedCount = 0;

    if (overdueRuns.length === 0) {
      return {
        flaggedIds,
        alertsCreatedCount: 0,
        alertsDeduplicatedCount: 0,
        alertsToNotify
      };
    }

    const tplIds = Array.from(new Set(overdueRuns.map((r) => r.templateId)));
    const tplRows = await tx
      .select({ id: checklistTemplates.id, title: checklistTemplates.title, titleKh: checklistTemplates.titleKh })
      .from(checklistTemplates)
      .where(inArray(checklistTemplates.id, tplIds));
    const tplById = new Map(tplRows.map((t) => [t.id, t]));
    const mgrCache = new Map<string, Array<{ membershipId: string; email: string; displayName: string }>>();

    for (const r of overdueRuns) {
      // Concurrent safety: ensure status was not transitioned to completed/reviewed before update
      const [updatedRun] = await tx
        .update(checklistRuns)
        .set({
          status: 'missed',
          missedAlertSentAt: r.missedAlertSentAt ?? now,
          updatedAt: now
        })
        .where(
          and(
            eq(checklistRuns.id, r.id),
            inArray(checklistRuns.status, ['pending', 'acknowledged', 'in_progress'])
          )
        )
        .returning();

      if (!updatedRun) continue;
      flaggedIds.push(updatedRun.id);

      let managers = mgrCache.get(updatedRun.branchId);
      if (!managers) {
        managers = await listBranchChecklistManagers(tx, input.merchantId, updatedRun.branchId);
        mgrCache.set(updatedRun.branchId, managers);
      }

      const tpl = tplById.get(updatedRun.templateId);
      const branchName = branchNameMap.get(updatedRun.branchId) ?? 'Kampot Coffee Branch';
      const msgEn = `${branchName}: "${tpl?.title ?? 'Checklist'}" (${updatedRun.localRunDate}, v${updatedRun.templateVersionNumber}) missed its ${updatedRun.dueAt.toISOString()} deadline.`;
      const msgKh = `${branchName}: "${tpl?.titleKh ?? tpl?.title ?? 'បញ្ជីត្រួតពិនិត្យ'}" (${updatedRun.localRunDate}) ហួសកាលកំណត់ ${updatedRun.dueAt.toISOString()}។`;

      for (const mgr of managers) {
        const dedupeKey = `checklist_missed:${updatedRun.id}:${mgr.membershipId}`;
        const [insertedAlert] = await tx
          .insert(staffOperationalAlerts)
          .values({
            merchantId: input.merchantId,
            branchId: updatedRun.branchId,
            alertType: 'checklist_missed',
            sourceType: 'checklist_runs',
            sourceId: updatedRun.id,
            recipientMembershipId: mgr.membershipId,
            title: `Overdue SOP: ${tpl?.title ?? 'Checklist'}`,
            message: msgEn,
            messageKh: msgKh,
            dedupeKey
          })
          .onConflictDoNothing()
          .returning();

        if (!insertedAlert) {
          alertsDeduplicatedCount += 1;
          continue;
        }

        alertsToNotify.push({
          alertId: insertedAlert.id,
          branchId: updatedRun.branchId,
          branchName,
          recipientEmail: mgr.email ?? null,
          message: msgEn
        });
      }
    }

    return {
      flaggedIds,
      alertsCreatedCount: alertsToNotify.length,
      alertsDeduplicatedCount,
      alertsToNotify
    };
  });

  for (const item of sweepResult.alertsToNotify) {
    const inAppDelivery = await dispatchTrackedNotification(db, deps, {
      merchantId: input.merchantId,
      channel: 'in_app',
      category: 'transactional',
      templateKey: 'ops.checklist_missed',
      recipientEmail: item.recipientEmail,
      payload: {
        messageText: item.message
      }
    });
    await db
      .update(staffOperationalAlerts)
      .set({ notificationDeliveryId: inAppDelivery.id })
      .where(eq(staffOperationalAlerts.id, item.alertId));

    if (deps.emailSender && item.recipientEmail) {
      await dispatchTrackedNotification(db, deps, {
        merchantId: input.merchantId,
        channel: 'email',
        category: 'transactional',
        templateKey: 'ops.checklist_missed',
        recipientEmail: item.recipientEmail,
        payload: {
          messageText: item.message
        }
      });
    }
  }

  if (sweepResult.flaggedIds.length > 0) {
    await recordAuditLog(db, {
      merchantId: input.merchantId,
      branchId: input.branchId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorType: input.actorUserId ? 'merchant_staff' : 'system',
      action: 'staff_ops.checklists.missed_alerted',
      targetType: 'checklist_runs',
      targetId: input.branchId ?? input.merchantId,
      metadata: {
        flaggedCount: sweepResult.flaggedIds.length,
        alertsCreatedCount: sweepResult.alertsCreatedCount,
        alertsDeduplicatedCount: sweepResult.alertsDeduplicatedCount,
        runIds: sweepResult.flaggedIds
      }
    });
  }

  return {
    flaggedCount: sweepResult.flaggedIds.length,
    runIds: sweepResult.flaggedIds,
    alertsCreatedCount: sweepResult.alertsCreatedCount,
    alertsDeduplicatedCount: sweepResult.alertsDeduplicatedCount
  };
}

export function registerStaffOpsChecklistRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  deps: {
    emailSender?: EmailSender;
    telegramNotifier?: TelegramNotifier;
    evidenceStorageFetch?: typeof fetch;
    integrationResolver?: IntegrationRuntimeResolver;
  }
): void {
  const storageFetch = deps.evidenceStorageFetch ?? fetch;
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/checklists/templates',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access',
        branchId
      });
      if (!scoped) return;
      const rows = await db
        .select()
        .from(checklistTemplates)
        .where(eq(checklistTemplates.merchantId, scoped.merchant.merchantId))
        .orderBy(asc(checklistTemplates.title));

      const filtered = rows.filter((t) => {
        if (branchId && t.branchId && t.branchId !== branchId) return false;
        if (
          scoped.access.branchScopeMode === 'selected_branches' &&
          t.branchId &&
          !scoped.access.allowedBranchIds.includes(t.branchId)
        ) {
          return false;
        }
        return true;
      });

      return { templates: await mapTemplateDtos(db, scoped.merchant.merchantId, filtered) };
    }
  );

  fastify.post('/api/staff/ops/checklists/templates', async (request, reply) => {
    const body = parseBody(createChecklistTemplateSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.checklists.manage',
      branchId: body.branchId ?? undefined
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    try {
      const tplId = await db.transaction(async (tx) => {
        const [tpl] = await tx
          .insert(checklistTemplates)
          .values({
            merchantId,
            branchId: body.branchId ?? null,
            code: body.code.toLowerCase(),
            title: body.title,
            titleKh: body.titleKh ?? null,
            checklistType: body.checklistType,
            recurrenceRule: body.recurrenceRule,
            dueTimeLocal: body.dueTimeLocal,
            requiresAcknowledgment: body.requiresAcknowledgment,
            requiresManagerReview: body.requiresManagerReview,
            isActive: true
          })
          .returning();

        await tx.insert(checklistTemplateVersions).values({
          merchantId,
          templateId: tpl!.id,
          versionNumber: 1,
          sopBodyEn: body.sopBodyEn,
          sopBodyKh: body.sopBodyKh ?? null,
          itemsJson: body.items,
          publishedByUserId: scoped.staff.staffUserId
        });

        return tpl!.id;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: body.branchId ?? null,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist_template.created',
        targetType: 'checklist_templates',
        targetId: tplId,
        metadata: { code: body.code, versionNumber: 1 }
      });

      const [tplRow] = await db
        .select()
        .from(checklistTemplates)
        .where(eq(checklistTemplates.id, tplId))
        .limit(1);
      const [dto] = await mapTemplateDtos(db, merchantId, [tplRow!]);
      return reply.status(201).send({ template: dto });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict('CHECKLIST_CODE_EXISTS', 'A checklist template with this code already exists.');
      }
      throw err;
    }
  });

  fastify.patch<{ Params: { templateId: string } }>(
    '/api/staff/ops/checklists/templates/:templateId',
    async (request, reply) => {
      const templateId = parseUuid(request.params.templateId, 'templateId');
      const body = parseBody(updateChecklistTemplateSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [existing] = await db
        .select()
        .from(checklistTemplates)
        .where(
          and(eq(checklistTemplates.id, templateId), eq(checklistTemplates.merchantId, merchantId))
        )
        .limit(1);
      if (!existing) throw notFound('CHECKLIST_TEMPLATE_NOT_FOUND', 'Checklist template not found.');
      if (existing.branchId) {
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);
      }
      if (body.branchId) {
        canActorAccessBranchOrThrow(scoped.access, body.branchId);
      }

      const [saved] = await db
        .update(checklistTemplates)
        .set({
          ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.titleKh !== undefined ? { titleKh: body.titleKh } : {}),
          ...(body.checklistType !== undefined ? { checklistType: body.checklistType } : {}),
          ...(body.recurrenceRule !== undefined ? { recurrenceRule: body.recurrenceRule } : {}),
          ...(body.dueTimeLocal !== undefined ? { dueTimeLocal: body.dueTimeLocal } : {}),
          ...(body.requiresAcknowledgment !== undefined
            ? { requiresAcknowledgment: body.requiresAcknowledgment }
            : {}),
          ...(body.requiresManagerReview !== undefined
            ? { requiresManagerReview: body.requiresManagerReview }
            : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedAt: new Date()
        })
        .where(eq(checklistTemplates.id, templateId))
        .returning();

      await recordAuditLog(db, {
        merchantId,
        branchId: saved!.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist_template.updated',
        targetType: 'checklist_templates',
        targetId: templateId,
        metadata: {
          recurrenceRule: saved!.recurrenceRule,
          dueTimeLocal: saved!.dueTimeLocal,
          requiresAcknowledgment: saved!.requiresAcknowledgment,
          requiresManagerReview: saved!.requiresManagerReview
        }
      });

      const [dto] = await mapTemplateDtos(db, merchantId, [saved!]);
      return { template: dto };
    }
  );

  fastify.post<{ Params: { templateId: string } }>(
    '/api/staff/ops/checklists/templates/:templateId/versions',
    async (request, reply) => {
      const templateId = parseUuid(request.params.templateId, 'templateId');
      const body = parseBody(publishChecklistVersionSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [tpl] = await db
        .select()
        .from(checklistTemplates)
        .where(
          and(eq(checklistTemplates.id, templateId), eq(checklistTemplates.merchantId, merchantId))
        )
        .limit(1);
      if (!tpl) throw notFound('CHECKLIST_TEMPLATE_NOT_FOUND', 'Checklist template not found.');
      if (tpl.branchId) {
        canActorAccessBranchOrThrow(scoped.access, tpl.branchId);
      }

      const nextVerNumber = await db.transaction(async (tx) => {
        const existingVersions = await tx
          .select({ versionNumber: checklistTemplateVersions.versionNumber })
          .from(checklistTemplateVersions)
          .where(eq(checklistTemplateVersions.templateId, templateId))
          .orderBy(desc(checklistTemplateVersions.versionNumber))
          .limit(1);
        const nextVer = (existingVersions[0]?.versionNumber ?? 0) + 1;

        await tx.insert(checklistTemplateVersions).values({
          merchantId,
          templateId,
          versionNumber: nextVer,
          sopBodyEn: body.sopBodyEn,
          sopBodyKh: body.sopBodyKh ?? null,
          itemsJson: body.items,
          publishedByUserId: scoped.staff.staffUserId
        });

        await tx
          .update(checklistTemplates)
          .set({ updatedAt: new Date() })
          .where(eq(checklistTemplates.id, templateId));

        return nextVer;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: tpl.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist_template.version_published',
        targetType: 'checklist_templates',
        targetId: templateId,
        metadata: { versionNumber: nextVerNumber }
      });

      const [updatedTpl] = await db
        .select()
        .from(checklistTemplates)
        .where(eq(checklistTemplates.id, templateId))
        .limit(1);
      const [dto] = await mapTemplateDtos(db, merchantId, [updatedTpl!]);
      return reply.status(201).send({ template: dto });
    }
  );

  fastify.post('/api/staff/ops/checklists/generate-due', async (request, reply) => {
    const body = parseBody(generateDueChecklistsSchema, request.body ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.checklists.manage',
      branchId: body.branchId
    });
    if (!scoped) return;

    const result = await generateDueChecklistRuns(db, {
      merchantId: scoped.merchant.merchantId,
      branchId: body.branchId,
      allowedBranchIds:
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null,
      localRunDate: body.localRunDate,
      asOf: body.asOf ? new Date(body.asOf) : undefined,
      actorUserId: scoped.staff.staffUserId
    });

    const runs =
      result.createdRunIds.length > 0
        ? await mapRunDtos(
            db,
            scoped.merchant.merchantId,
            await db
              .select()
              .from(checklistRuns)
              .where(inArray(checklistRuns.id, result.createdRunIds))
          )
        : [];

    return {
      ...result,
      runs
    };
  });

  fastify.get<{ Querystring: { branchId?: string; status?: string } }>(
    '/api/staff/ops/checklists/runs',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { runs: [] };
      }

      const conditions = [eq(checklistRuns.merchantId, merchantId)];
      if (branchId) {
        conditions.push(eq(checklistRuns.branchId, branchId));
      } else if (scoped.access.branchScopeMode === 'selected_branches') {
        conditions.push(inArray(checklistRuns.branchId, scoped.access.allowedBranchIds));
      }
      if (request.query.status) {
        conditions.push(eq(checklistRuns.status, request.query.status as typeof checklistRuns.$inferSelect.status));
      }

      const rows = await db
        .select()
        .from(checklistRuns)
        .where(and(...conditions))
        .orderBy(desc(checklistRuns.dueAt), desc(checklistRuns.createdAt))
        .limit(150);

      return { runs: await mapRunDtos(db, merchantId, rows) };
    }
  );

  fastify.post('/api/staff/ops/checklists/runs', async (request, reply) => {
    const body = parseBody(createChecklistRunSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['ops.checklists.manage', 'ops.self.access'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

    const [tpl] = await db
      .select()
      .from(checklistTemplates)
      .where(
        and(eq(checklistTemplates.id, body.templateId), eq(checklistTemplates.merchantId, merchantId))
      )
      .limit(1);
    if (!tpl) throw notFound('CHECKLIST_TEMPLATE_NOT_FOUND', 'Checklist template not found.');

    const [latestVer] = await db
      .select()
      .from(checklistTemplateVersions)
      .where(eq(checklistTemplateVersions.templateId, tpl.id))
      .orderBy(desc(checklistTemplateVersions.versionNumber))
      .limit(1);
    if (!latestVer) throw notFound('CHECKLIST_VERSION_NOT_FOUND', 'Checklist template has no published version.');

    if (body.assignedMembershipId) {
      await assertStaffAuthorizedForBranch(db, merchantId, body.assignedMembershipId, body.branchId);
    }

    const localRunDate = body.localRunDate ?? toBranchLocalDate(new Date(), policy.branchTimezone);
    const dueAt = body.dueAt
      ? new Date(body.dueAt)
      : branchLocalDateTimeToUtc(localRunDate, tpl.dueTimeLocal, policy.branchTimezone);

    const runId = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(checklistRuns)
        .values({
          merchantId,
          branchId: body.branchId,
          templateId: tpl.id,
          templateVersionId: latestVer.id,
          templateVersionNumber: latestVer.versionNumber,
          sopBodyEnSnapshot: latestVer.sopBodyEn,
          sopBodyKhSnapshot: latestVer.sopBodyKh,
          shiftId: body.shiftId ?? null,
          assignedMembershipId: body.assignedMembershipId ?? scoped.access.membershipId,
          localRunDate,
          dueAt,
          status: 'pending'
        })
        .returning();

      const items = Array.isArray(latestVer.itemsJson) ? latestVer.itemsJson : [];
      if (items.length > 0) {
        await tx.insert(checklistRunItems).values(
          items.map((item, idx) => ({
            merchantId,
            runId: run!.id,
            itemKey: item.itemKey,
            labelSnapshot: item.label,
            labelKhSnapshot: item.labelKh ?? null,
            requiresEvidence: Boolean(item.requiresEvidence),
            isCompleted: false,
            sortOrder: item.sortOrder ?? idx + 1
          }))
        );
      }

      return run!.id;
    });

    const [runRow] = await db
      .select()
      .from(checklistRuns)
      .where(eq(checklistRuns.id, runId))
      .limit(1);
    const [dto] = await mapRunDtos(db, merchantId, [runRow!]);
    return reply.status(201).send({ run: dto });
  });

  fastify.post<{ Params: { runId: string } }>(
    '/api/staff/ops/checklists/runs/:runId/acknowledge',
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(checklistRuns)
          .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        canActorAccessBranchOrThrow(scoped.access, run.branchId);
        if (['completed', 'reviewed_approved', 'reviewed_flagged'].includes(run.status)) {
          throw conflict(
            'CHECKLIST_RUN_LOCKED',
            'Completed or reviewed checklists cannot be modified unless reopened by a manager.'
          );
        }

        const now = new Date();
        const [saved] = await tx
          .update(checklistRuns)
          .set({
            status: run.status === 'pending' ? 'acknowledged' : run.status,
            acknowledgedByUserId: run.acknowledgedByUserId ?? scoped.staff.staffUserId,
            acknowledgedAt: run.acknowledgedAt ?? now,
            updatedAt: now
          })
          .where(eq(checklistRuns.id, runId))
          .returning();
        return saved!;
      });

      const [dto] = await mapRunDtos(db, merchantId, [updated]);
      return { run: dto };
    }
  );

  fastify.patch<{ Params: { runId: string; itemKey: string } }>(
    '/api/staff/ops/checklists/runs/:runId/items/:itemKey',
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const itemKey = request.params.itemKey.trim();
      const body = parseBody(updateChecklistRunItemSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const refreshed = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(checklistRuns)
          .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        canActorAccessBranchOrThrow(scoped.access, run.branchId);
        if (['completed', 'reviewed_approved', 'reviewed_flagged'].includes(run.status)) {
          throw conflict(
            'CHECKLIST_RUN_LOCKED',
            'Completed or reviewed checklists are locked; ask a manager to reopen the run first.'
          );
        }

        const [item] = await tx
          .select()
          .from(checklistRunItems)
          .where(and(eq(checklistRunItems.runId, runId), eq(checklistRunItems.itemKey, itemKey)))
          .for('update')
          .limit(1);
        if (!item) throw notFound('CHECKLIST_ITEM_NOT_FOUND', 'Checklist item not found.');

        let evidenceUrl = item.evidenceUrl;
        if (body.evidenceMediaAssetId) {
          const [priv] = await tx
            .select()
            .from(staffPrivateMediaFiles)
            .where(
              and(
                eq(staffPrivateMediaFiles.assetId, body.evidenceMediaAssetId),
                eq(staffPrivateMediaFiles.merchantId, merchantId)
              )
            )
            .limit(1);
          if (!priv || (priv.branchId && priv.branchId !== run.branchId)) {
            throw notFound('MEDIA_ASSET_NOT_FOUND', 'Private branch evidence asset not found.');
          }
          const [[driverDoc], [driverExpense]] = await Promise.all([
            tx
              .select({ id: driverDocuments.id })
              .from(driverDocuments)
              .where(eq(driverDocuments.privateMediaId, priv.id))
              .limit(1),
            tx
              .select({ id: driverExpenses.id })
              .from(driverExpenses)
              .where(eq(driverExpenses.receiptPrivateMediaId, priv.id))
              .limit(1)
          ]);
          if (driverDoc || driverExpense) {
            throw forbidden(
              'MEDIA_DOMAIN_MISMATCH',
              'This private media belongs to another operational domain.'
            );
          }
          evidenceUrl = buildPrivateEvidenceUrl(body.evidenceMediaAssetId);
        }

        const now = new Date();
        await tx
          .update(checklistRunItems)
          .set({
            isCompleted: body.isCompleted,
            completedByUserId: body.isCompleted ? scoped.staff.staffUserId : null,
            completedAt: body.isCompleted ? now : null,
            note: body.note !== undefined ? body.note : item.note,
            ...(body.evidenceMediaAssetId !== undefined
              ? {
                  evidenceMediaAssetId: body.evidenceMediaAssetId,
                  evidenceUrl: body.evidenceMediaAssetId ? evidenceUrl : null
                }
              : {})
          })
          .where(eq(checklistRunItems.id, item.id));

        if (['pending', 'acknowledged', 'missed'].includes(run.status)) {
          await tx
            .update(checklistRuns)
            .set({ status: 'in_progress', updatedAt: now })
            .where(eq(checklistRuns.id, runId));
        }

        const [savedRun] = await tx
          .select()
          .from(checklistRuns)
          .where(eq(checklistRuns.id, runId))
          .limit(1);
        return savedRun!;
      });

      const [dto] = await mapRunDtos(db, merchantId, [refreshed]);
      return { run: dto };
    }
  );

  fastify.post<{ Params: { runId: string } }>(
    '/api/staff/ops/checklists/runs/:runId/evidence',
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const body = parseBody(uploadChecklistEvidenceSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [run] = await db
        .select()
        .from(checklistRuns)
        .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
        .limit(1);
      if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
      canActorAccessBranchOrThrow(scoped.access, run.branchId);
      if (['completed', 'reviewed_approved', 'reviewed_flagged'].includes(run.status)) {
        throw conflict(
          'CHECKLIST_RUN_LOCKED',
          'Completed or reviewed checklists are locked; ask a manager to reopen the run before uploading new evidence.'
        );
      }

      const stored = await storePrivateEvidenceImage(
        env,
        {
          merchantId,
          branchId: run.branchId,
          slug: `${run.id.slice(0, 8)}-${body.itemKey ?? 'evidence'}`,
          imagePath: body.imagePath
        },
        storageFetch
      );

      const assetId = crypto.randomUUID();
      const privateUrl = buildPrivateEvidenceUrl(assetId);

      const refreshed = await db.transaction(async (tx) => {
        const [lockedRun] = await tx
          .select()
          .from(checklistRuns)
          .where(eq(checklistRuns.id, runId))
          .for('update')
          .limit(1);
        if (!lockedRun) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        if (['completed', 'reviewed_approved', 'reviewed_flagged'].includes(lockedRun.status)) {
          throw conflict(
            'CHECKLIST_RUN_LOCKED',
            'Checklist run was completed or reviewed while uploading evidence.'
          );
        }

        await tx.insert(mediaAssets).values({
          id: assetId,
          merchantId,
          folder: 'checklists',
          title: body.title,
          altText: body.altText,
          tagsJson: ['checklist_evidence', 'private', lockedRun.branchId],
          originalUrl: privateUrl,
          variantsJson: { thumb: privateUrl, medium: privateUrl, large: privateUrl },
          mimeType: stored.mimeType,
          width: stored.width,
          height: stored.height,
          byteSize: stored.byteSize,
          uploadedByUserId: scoped.staff.staffUserId
        });

        await tx.insert(staffPrivateMediaFiles).values({
          merchantId,
          assetId,
          branchId: lockedRun.branchId,
          branchOwnershipStatus: 'verified',
          candidateBranchIdsJson: [lockedRun.branchId],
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
        });

        if (body.itemKey) {
          await tx
            .update(checklistRunItems)
            .set({
              evidenceMediaAssetId: assetId,
              evidenceUrl: privateUrl
            })
            .where(
              and(
                eq(checklistRunItems.runId, runId),
                eq(checklistRunItems.itemKey, body.itemKey)
              )
            );
        }

        const [savedRun] = await tx
          .select()
          .from(checklistRuns)
          .where(eq(checklistRuns.id, runId))
          .limit(1);
        return savedRun!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: run.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist.evidence_uploaded',
        targetType: 'checklist_runs',
        targetId: runId,
        metadata: {
          mediaAssetId: assetId,
          itemKey: body.itemKey ?? null,
          storageMode: stored.storageMode
        }
      });

      const [dto] = await mapRunDtos(db, merchantId, [refreshed]);
      return reply.status(201).send({ mediaAssetId: assetId, evidenceUrl: privateUrl, run: dto });
    }
  );

  function normalizeEvidenceRefUrl(raw: string): string {
    return raw.trim().split('#')[0]!.split('?')[0]!;
  }

  function extractStorageBucketAndKey(raw: string): string | null {
    const clean = normalizeEvidenceRefUrl(raw);
    const match = /\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/.exec(clean);
    if (!match || !match[1] || !match[2]) return null;
    try {
      return `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`;
    } catch {
      return `${match[1]}/${match[2]}`;
    }
  }

  function matchesLegacyEvidenceUrl(candidate: string | null | undefined, legacyUrl: string): boolean {
    if (!candidate) return false;
    const normCand = normalizeEvidenceRefUrl(candidate);
    const normLegacy = normalizeEvidenceRefUrl(legacyUrl);
    if (!normCand || !normLegacy) return false;
    if (normCand === normLegacy) return true;
    const candKey = extractStorageBucketAndKey(normCand);
    const legacyKey = extractStorageBucketAndKey(normLegacy);
    return Boolean(candKey && legacyKey && candKey === legacyKey);
  }

  function resolveEffectiveLegacyPublicUrl(
    row: typeof staffPrivateMediaFiles.$inferSelect
  ): string | null {
    if (row.legacyPublicUrl) return row.legacyPublicUrl;
    if (
      row.storageMode === 'supabase_private' &&
      !row.privateBucket &&
      row.privateObjectKey
    ) {
      return buildPublicCatalogObjectUrl(env, row.privateObjectKey);
    }
    return null;
  }

  function hasGenuinePrivateStorageCopy(
    row: typeof staffPrivateMediaFiles.$inferSelect
  ): boolean {
    const publicBucket = (env.SUPABASE_STORAGE_BUCKET || 'drink-images').trim();
    if (row.storageMode === 'db_private') {
      return Boolean(row.contentBase64);
    }
    if (row.storageMode === 'supabase_private') {
      return Boolean(
        row.privateObjectKey && row.privateBucket && row.privateBucket !== publicBucket
      );
    }
    return false;
  }

  async function findLiveSharedReferencesForLegacyUrl(params: {
    merchantId: string;
    excludeAssetId: string;
    legacyUrl: string;
  }): Promise<EvidenceSharedReferenceDto[]> {
    const [
      prodRows,
      bannerRows,
      bundleRows,
      pageRows,
      assetRows,
      itemRows,
      otherPrivRows
    ] = await Promise.all([
      db
        .select({ id: products.id, name: products.name, imagePath: products.imagePath })
        .from(products)
        .where(eq(products.merchantId, params.merchantId)),
      db
        .select({
          id: promoBanners.id,
          slug: promoBanners.slug,
          alt: promoBanners.alt,
          imagePath: promoBanners.imagePath
        })
        .from(promoBanners)
        .where(eq(promoBanners.merchantId, params.merchantId)),
      db
        .select({ id: productBundles.id, name: productBundles.name, imagePath: productBundles.imagePath })
        .from(productBundles)
        .where(eq(productBundles.merchantId, params.merchantId)),
      db
        .select({
          id: storefrontPages.id,
          slug: storefrontPages.slug,
          title: storefrontPages.title,
          sectionsJson: storefrontPages.sectionsJson,
          seoMetaJson: storefrontPages.seoMetaJson
        })
        .from(storefrontPages)
        .where(eq(storefrontPages.merchantId, params.merchantId)),
      db
        .select({
          id: mediaAssets.id,
          folder: mediaAssets.folder,
          title: mediaAssets.title,
          isArchived: mediaAssets.isArchived,
          originalUrl: mediaAssets.originalUrl,
          variantsJson: mediaAssets.variantsJson
        })
        .from(mediaAssets)
        .where(eq(mediaAssets.merchantId, params.merchantId)),
      db
        .select({
          id: checklistRunItems.id,
          labelSnapshot: checklistRunItems.labelSnapshot,
          evidenceMediaAssetId: checklistRunItems.evidenceMediaAssetId,
          evidenceUrl: checklistRunItems.evidenceUrl
        })
        .from(checklistRunItems)
        .where(eq(checklistRunItems.merchantId, params.merchantId)),
      db
        .select()
        .from(staffPrivateMediaFiles)
        .where(eq(staffPrivateMediaFiles.merchantId, params.merchantId))
    ]);

    const refs: EvidenceSharedReferenceDto[] = [];
    for (const p of prodRows) {
      if (matchesLegacyEvidenceUrl(p.imagePath, params.legacyUrl)) {
        refs.push({
          sourceType: 'products',
          sourceId: p.id,
          field: 'imagePath',
          label: p.name
        });
      }
    }
    for (const b of bannerRows) {
      if (matchesLegacyEvidenceUrl(b.imagePath, params.legacyUrl)) {
        refs.push({
          sourceType: 'promo_banners',
          sourceId: b.id,
          field: 'imagePath',
          label: b.alt || b.slug
        });
      }
    }
    for (const pb of bundleRows) {
      if (matchesLegacyEvidenceUrl(pb.imagePath, params.legacyUrl)) {
        refs.push({
          sourceType: 'product_bundles',
          sourceId: pb.id,
          field: 'imagePath',
          label: pb.name
        });
      }
    }
    for (const page of pageRows) {
      const sections = Array.isArray(page.sectionsJson) ? page.sectionsJson : [];
      sections.forEach((section, idx) => {
        if (matchesLegacyEvidenceUrl(section?.imageUrl, params.legacyUrl)) {
          refs.push({
            sourceType: 'storefront_pages',
            sourceId: page.id,
            field: `sectionsJson[${idx}].imageUrl`,
            label: page.title || page.slug
          });
        }
      });
      if (matchesLegacyEvidenceUrl(page.seoMetaJson?.ogImageUrl, params.legacyUrl)) {
        refs.push({
          sourceType: 'storefront_pages',
          sourceId: page.id,
          field: 'seoMetaJson.ogImageUrl',
          label: page.title || page.slug
        });
      }
    }
    for (const m of assetRows) {
      if ((m.id === params.excludeAssetId && m.folder === 'checklists') || m.isArchived) continue;
      if (matchesLegacyEvidenceUrl(m.originalUrl, params.legacyUrl)) {
        refs.push({
          sourceType: 'media_assets',
          sourceId: m.id,
          field: 'originalUrl',
          label: `${m.title} (${m.folder})`
        });
      }
      const variants = m.variantsJson ?? {};
      for (const [variantKey, variantUrl] of Object.entries(variants)) {
        if (matchesLegacyEvidenceUrl(variantUrl, params.legacyUrl)) {
          refs.push({
            sourceType: 'media_assets',
            sourceId: m.id,
            field: `variantsJson.${variantKey}`,
            label: `${m.title} (${variantKey})`
          });
        }
      }
    }
    for (const item of itemRows) {
      if (
        item.evidenceMediaAssetId !== params.excludeAssetId &&
        matchesLegacyEvidenceUrl(item.evidenceUrl, params.legacyUrl)
      ) {
        refs.push({
          sourceType: 'checklist_run_items',
          sourceId: item.id,
          field: 'evidenceUrl',
          label: item.labelSnapshot
        });
      }
    }
    for (const other of otherPrivRows) {
      if (other.assetId === params.excludeAssetId || other.publicAccessRevoked) continue;
      const otherLegacy = resolveEffectiveLegacyPublicUrl(other);
      if (matchesLegacyEvidenceUrl(otherLegacy, params.legacyUrl)) {
        refs.push({
          sourceType: 'staff_private_media_files',
          sourceId: other.assetId,
          field: 'legacyPublicUrl',
          label: `Evidence asset ${other.assetId.slice(0, 8)}`
        });
      }
    }
    return refs;
  }

  function mapEvidenceMigrationStatusDto(
    row: typeof staffPrivateMediaFiles.$inferSelect
  ): EvidenceMigrationAssetStatusDto {
    return {
      assetId: row.assetId,
      branchId: row.branchId,
      branchOwnershipStatus: row.branchOwnershipStatus,
      candidateBranchIds: Array.isArray(row.candidateBranchIdsJson)
        ? row.candidateBranchIdsJson
        : [],
      storageMode: row.storageMode,
      privateBucket: row.privateBucket ?? null,
      migrationStep: row.migrationStep,
      migrationError: row.migrationError ?? null,
      legacyPublicUrl: resolveEffectiveLegacyPublicUrl(row),
      publicAccessRevoked: row.publicAccessRevoked,
      sharedReferences: Array.isArray(row.sharedReferencesJson) ? row.sharedReferencesJson : [],
      migratedAt: row.migratedAt?.toISOString() ?? null,
      privateVerifiedAt: row.privateVerifiedAt?.toISOString() ?? null,
      revocationVerifiedAt: row.revocationVerifiedAt?.toISOString() ?? null,
      lastMigrationAttemptAt: row.lastMigrationAttemptAt?.toISOString() ?? null
    };
  }

  fastify.get<{ Params: { assetId: string } }>(
    '/api/staff/ops/checklists/evidence/:assetId',
    async (request, reply) => {
      const assetId = parseUuid(request.params.assetId, 'assetId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [priv] = await db
        .select()
        .from(staffPrivateMediaFiles)
        .where(
          and(
            eq(staffPrivateMediaFiles.assetId, assetId),
            eq(staffPrivateMediaFiles.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!priv) {
        throw notFound('CHECKLIST_EVIDENCE_NOT_FOUND', 'Private checklist evidence not found.');
      }

      if (priv.branchOwnershipStatus !== 'verified' || !priv.branchId) {
        throw conflict(
          'EVIDENCE_BRANCH_OWNERSHIP_UNRESOLVED',
          'Checklist evidence with missing or ambiguous branch ownership cannot be served until an authorized manager assigns its owning branch.'
        );
      }

      const [linkedChecklistItem] = await db
        .select({ id: checklistRunItems.id })
        .from(checklistRunItems)
        .where(
          and(
            eq(checklistRunItems.merchantId, merchantId),
            eq(checklistRunItems.evidenceMediaAssetId, assetId)
          )
        )
        .limit(1);
      if (!linkedChecklistItem) {
        throw notFound('CHECKLIST_EVIDENCE_NOT_FOUND', 'Private checklist evidence not found.');
      }

      canActorAccessBranchOrThrow(scoped.access, priv.branchId);

      if (priv.contentBase64) {
        const parsed = parseImageDataUrl(priv.contentBase64);
        if (!parsed) {
          throw notFound('CHECKLIST_EVIDENCE_CORRUPT', 'Stored private evidence could not be decoded.');
        }
        return reply
          .header('Content-Type', parsed.mimeType)
          .header('Cache-Control', 'private, no-store')
          .header('X-Content-Type-Options', 'nosniff')
          .send(parsed.buffer);
      }

      if (priv.storageMode === 'supabase_private' && priv.privateObjectKey) {
        const sourceBucket = priv.privateBucket ?? env.SUPABASE_STORAGE_BUCKET ?? 'drink-images';
        const obj = await fetchPrivateSupabaseObject(
          env,
          priv.privateObjectKey,
          storageFetch,
          sourceBucket
        );
        if (!obj) {
          throw notFound('CHECKLIST_EVIDENCE_NOT_FOUND', 'Private checklist object unavailable.');
        }
        return reply
          .header('Content-Type', obj.contentType)
          .header('Cache-Control', 'private, no-store')
          .header('X-Content-Type-Options', 'nosniff')
          .send(obj.buffer);
      }

      throw conflict(
        'LEGACY_PUBLIC_EVIDENCE_MIGRATION_REQUIRED',
        'This legacy checklist photo was stored externally before private migration and awaits storage-bucket object transfer.'
      );
    }
  );

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/checklists/evidence-migration-status',
    async (request, reply) => {
      const branchId = request.query.branchId
        ? parseUuid(request.query.branchId, 'branchId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        const empty: EvidenceMigrationStatusResponseDto = {
          totalPrivateEvidenceCount: 0,
          dbPrivateCount: 0,
          supabasePrivateCount: 0,
          legacyPublicPendingRevocationCount: 0,
          sharedReferenceReviewCount: 0,
          unassignedOrAmbiguousCount: 0,
          incompleteOrFailedCount: 0,
          pendingLegacyPublicAssets: [],
          sharedReferenceAssets: [],
          branchReviewAssets: []
        };
        return empty;
      }

      const allRows = await db
        .select()
        .from(staffPrivateMediaFiles)
        .where(eq(staffPrivateMediaFiles.merchantId, merchantId))
        .orderBy(desc(staffPrivateMediaFiles.createdAt));

      const allowedSet = new Set(scoped.access.allowedBranchIds);
      const isAllBranches = scoped.access.branchScopeMode === 'all_branches';

      // Strictly scope returned records to caller's authorized branches;
      // missing/ambiguous-branch records (branchId IS NULL) are surfaced ONLY to all_branches operators when branchId filter isn't narrowed.
      const visibleRows = allRows.filter((r) => {
        if (branchId) {
          return r.branchOwnershipStatus === 'verified' && r.branchId === branchId;
        }
        if (r.branchOwnershipStatus !== 'verified' || !r.branchId) {
          return isAllBranches;
        }
        return isAllBranches || allowedSet.has(r.branchId);
      });

      const sharedReferenceAssets = visibleRows.filter(
        (r) =>
          r.branchOwnershipStatus === 'verified' &&
          r.migrationStep === 'shared_reference_review_required'
      );
      const pendingLegacyPublic = visibleRows.filter((r) => {
        if (r.branchOwnershipStatus !== 'verified') return false;
        if (r.migrationStep === 'shared_reference_review_required') return false;
        const effUrl = resolveEffectiveLegacyPublicUrl(r);
        return (
          !hasGenuinePrivateStorageCopy(r) ||
          (Boolean(effUrl) && (!r.publicAccessRevoked || r.migrationStep !== 'complete'))
        );
      });
      const branchReview = visibleRows.filter(
        (r) => r.branchOwnershipStatus !== 'verified' || !r.branchId
      );
      const incompleteOrFailed = visibleRows.filter(
        (r) =>
          r.migrationStep !== 'complete' &&
          r.migrationStep !== 'shared_reference_review_required' &&
          r.branchOwnershipStatus === 'verified'
      );

      const response: EvidenceMigrationStatusResponseDto = {
        totalPrivateEvidenceCount: visibleRows.length,
        dbPrivateCount: visibleRows.filter((r) => r.storageMode === 'db_private').length,
        supabasePrivateCount: visibleRows.filter(
          (r) => r.storageMode === 'supabase_private' && hasGenuinePrivateStorageCopy(r)
        ).length,
        legacyPublicPendingRevocationCount: pendingLegacyPublic.length,
        sharedReferenceReviewCount: sharedReferenceAssets.length,
        unassignedOrAmbiguousCount: branchReview.length,
        incompleteOrFailedCount: incompleteOrFailed.length,
        pendingLegacyPublicAssets: pendingLegacyPublic.map(mapEvidenceMigrationStatusDto),
        sharedReferenceAssets: sharedReferenceAssets.map(mapEvidenceMigrationStatusDto),
        branchReviewAssets: branchReview.map(mapEvidenceMigrationStatusDto)
      };
      return response;
    }
  );

  fastify.post<{ Params: { assetId: string } }>(
    '/api/staff/ops/checklists/evidence/:assetId/assign-branch',
    async (request, reply) => {
      const assetId = parseUuid(request.params.assetId, 'assetId');
      const body = parseBody(assignChecklistEvidenceBranchSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage',
        branchId: body.branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [priv] = await tx
          .select()
          .from(staffPrivateMediaFiles)
          .where(
            and(
              eq(staffPrivateMediaFiles.assetId, assetId),
              eq(staffPrivateMediaFiles.merchantId, merchantId)
            )
          )
          .for('update')
          .limit(1);
        if (!priv) {
          throw notFound('CHECKLIST_EVIDENCE_NOT_FOUND', 'Private checklist evidence not found.');
        }

        if (priv.branchId && priv.branchOwnershipStatus === 'verified') {
          canActorAccessBranchOrThrow(scoped.access, priv.branchId);
        } else if (scoped.access.branchScopeMode !== 'all_branches') {
          const candidates = Array.isArray(priv.candidateBranchIdsJson)
            ? priv.candidateBranchIdsJson
            : [];
          if (
            priv.branchOwnershipStatus === 'missing_branch' ||
            !candidates.includes(body.branchId)
          ) {
            throw forbidden(
              'BRANCH_ACCESS_DENIED',
              'Unassigned or missing-branch checklist evidence can only be assigned by a merchant-wide manager.'
            );
          }
        }

        const [branchRow] = await tx
          .select({ id: pickupLocations.id })
          .from(pickupLocations)
          .where(and(eq(pickupLocations.id, body.branchId), eq(pickupLocations.merchantId, merchantId)))
          .limit(1);
        if (!branchRow) {
          throw notFound('BRANCH_NOT_FOUND', 'Target branch does not exist for this merchant.');
        }

        const effUrl = resolveEffectiveLegacyPublicUrl(priv);
        const needsMigration =
          !hasGenuinePrivateStorageCopy(priv) ||
          (Boolean(effUrl) && !priv.publicAccessRevoked);
        const nextStep = needsMigration ? 'pending' : 'complete';

        const [saved] = await tx
          .update(staffPrivateMediaFiles)
          .set({
            branchId: body.branchId,
            branchOwnershipStatus: 'verified',
            candidateBranchIdsJson: [body.branchId],
            migrationStep: nextStep,
            migrationError: null
          })
          .where(eq(staffPrivateMediaFiles.id, priv.id))
          .returning();
        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist_evidence.branch_assigned',
        targetType: 'staff_private_media_files',
        targetId: assetId,
        metadata: {
          branchId: body.branchId,
          migrationStep: updated.migrationStep,
          note: body.note ?? null
        }
      });

      return { asset: mapEvidenceMigrationStatusDto(updated) };
    }
  );

  fastify.post('/api/staff/ops/checklists/evidence/migrate-legacy', async (request, reply) => {
    const body = parseBody(migrateLegacyEvidenceSchema, request.body ?? {});
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.checklists.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    if (
      !body.branchId &&
      scoped.access.branchScopeMode === 'selected_branches' &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      const empty: EvidenceMigrationExecutionResultDto = {
        processedCount: 0,
        migratedCount: 0,
        revokedCount: 0,
        sharedSkippedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        results: []
      };
      return empty;
    }

    const candidates = await db
      .select()
      .from(staffPrivateMediaFiles)
      .where(
        and(
          eq(staffPrivateMediaFiles.merchantId, merchantId),
          ...(body.branchId
            ? [eq(staffPrivateMediaFiles.branchId, body.branchId)]
            : scoped.access.branchScopeMode === 'selected_branches'
              ? [inArray(staffPrivateMediaFiles.branchId, scoped.access.allowedBranchIds)]
              : []),
          ...(body.assetIds && body.assetIds.length > 0
            ? [inArray(staffPrivateMediaFiles.assetId, body.assetIds)]
            : [])
        )
      )
      .orderBy(asc(staffPrivateMediaFiles.createdAt));

    const eligible = candidates.filter((r) => {
      if (r.branchOwnershipStatus !== 'verified' || !r.branchId) return false;
      if (
        scoped.access.branchScopeMode === 'selected_branches' &&
        !scoped.access.allowedBranchIds.includes(r.branchId)
      ) {
        return false;
      }
      const effUrl = resolveEffectiveLegacyPublicUrl(r);
      return (
        !hasGenuinePrivateStorageCopy(r) ||
        (Boolean(effUrl) && (!r.publicAccessRevoked || r.migrationStep !== 'complete'))
      );
    });

    if (body.dryRun) {
      return {
        processedCount: eligible.length,
        migratedCount: 0,
        revokedCount: 0,
        sharedSkippedCount: 0,
        skippedCount: candidates.length - eligible.length,
        failedCount: 0,
        results: eligible.map((r) => ({
          assetId: r.assetId,
          branchId: r.branchId,
          previousStep: r.migrationStep,
          nextStep: r.migrationStep,
          publicAccessRevoked: r.publicAccessRevoked,
          revocationOutcome:
            r.migrationStep === 'shared_reference_review_required'
              ? ('skipped_shared_reference' as const)
              : ('pending' as const),
          sharedReferences: Array.isArray(r.sharedReferencesJson) ? r.sharedReferencesJson : [],
          error: null
        }))
      } satisfies EvidenceMigrationExecutionResultDto;
    }

    let migratedCount = 0;
    let revokedCount = 0;
    let sharedSkippedCount = 0;
    let failedCount = 0;
    const results: EvidenceMigrationExecutionResultDto['results'] = [];

    for (const initialPriv of eligible) {
      const prevStep = initialPriv.migrationStep;
      let currentPriv = initialPriv;
      const now = new Date();
      try {
        // Step 1: Copy object into genuinely private storage (`db_private` or dedicated `SUPABASE_PRIVATE_EVIDENCE_BUCKET`)
        const effSourceUrl = resolveEffectiveLegacyPublicUrl(currentPriv);
        if (!hasGenuinePrivateStorageCopy(currentPriv)) {
          let downloaded: { buffer: Buffer; mimeType: string };
          if (effSourceUrl) {
            try {
              downloaded = await fetchLegacyPublicEvidenceObject(env, effSourceUrl, storageFetch);
            } catch (fetchErr) {
              if (
                currentPriv.storageMode === 'supabase_private' &&
                !currentPriv.privateBucket &&
                currentPriv.privateObjectKey &&
                env.SUPABASE_URL &&
                env.SUPABASE_SERVICE_ROLE_KEY
              ) {
                const privObj = await fetchPrivateSupabaseObject(
                  env,
                  currentPriv.privateObjectKey,
                  storageFetch,
                  env.SUPABASE_STORAGE_BUCKET
                );
                if (!privObj) throw fetchErr;
                downloaded = { buffer: privObj.buffer, mimeType: privObj.contentType };
              } else {
                throw fetchErr;
              }
            }
          } else if (currentPriv.privateObjectKey && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
            const privObj = await fetchPrivateSupabaseObject(
              env,
              currentPriv.privateObjectKey,
              storageFetch,
              env.SUPABASE_STORAGE_BUCKET
            );
            if (!privObj) {
              throw conflict(
                'LEGACY_EVIDENCE_FETCH_FAILED',
                'Legacy object in public catalog bucket could not be downloaded.'
              );
            }
            downloaded = { buffer: privObj.buffer, mimeType: privObj.contentType };
          } else {
            throw conflict(
              'LEGACY_EVIDENCE_FETCH_FAILED',
              'No legacy public URL or source object key recorded for evidence migration.'
            );
          }

          const storedPriv = await storePrivateEvidenceBuffer(
            env,
            {
              merchantId,
              branchId: currentPriv.branchId!,
              slug: `legacy-migrated-${currentPriv.assetId.slice(0, 8)}`,
              buffer: downloaded.buffer,
              mimeType: downloaded.mimeType
            },
            storageFetch
          );
          const [afterCopy] = await db
            .update(staffPrivateMediaFiles)
            .set({
              storageMode: storedPriv.storageMode,
              privateBucket: storedPriv.privateBucket,
              privateObjectKey: storedPriv.privateObjectKey,
              contentBase64: storedPriv.contentBase64,
              legacyPublicUrl: effSourceUrl ?? currentPriv.legacyPublicUrl,
              publicAccessRevoked: false,
              mimeType: storedPriv.mimeType,
              byteSize: storedPriv.byteSize,
              migrationStep: 'copied_to_private',
              migrationError: null,
              migratedAt: now,
              lastMigrationAttemptAt: now
            })
            .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
            .returning();
          currentPriv = afterCopy!;
          migratedCount += 1;
        }

        // Step 2: Verify private stored object contents AND unauthenticated denial before touching legacy copy
        const verified = await verifyPrivateStoredEvidenceObject(env, currentPriv, storageFetch);
        if (!verified) {
          throw conflict(
            'PRIVATE_EVIDENCE_VERIFICATION_FAILED',
            'Stored private evidence could not be read back or failed byte/privacy verification.'
          );
        }
        if (
          currentPriv.migrationStep === 'pending' ||
          currentPriv.migrationStep === 'copied_to_private' ||
          currentPriv.migrationStep === 'failed' ||
          !currentPriv.privateVerifiedAt
        ) {
          const [afterVerify] = await db
            .update(staffPrivateMediaFiles)
            .set({
              migrationStep: 'verified_private_read',
              privateVerifiedAt: currentPriv.privateVerifiedAt ?? now,
              migrationError: null,
              lastMigrationAttemptAt: now
            })
            .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
            .returning();
          currentPriv = afterVerify!;
        }

        // Step 3: Ensure checklist item + media asset references point strictly to authorized private URL
        const privApiUrl = buildPrivateEvidenceUrl(currentPriv.assetId);
        await db.transaction(async (tx) => {
          await tx
            .update(checklistRunItems)
            .set({ evidenceUrl: privApiUrl })
            .where(eq(checklistRunItems.evidenceMediaAssetId, currentPriv.assetId));

          await tx
            .update(mediaAssets)
            .set({
              originalUrl: privApiUrl,
              variantsJson: { thumb: privApiUrl, medium: privApiUrl, large: privApiUrl },
              mimeType: currentPriv.mimeType,
              byteSize: currentPriv.byteSize,
              updatedAt: now
            })
            .where(
              and(
                eq(mediaAssets.id, currentPriv.assetId),
                eq(mediaAssets.merchantId, merchantId),
                eq(mediaAssets.folder, 'checklists')
              )
            );
        });
        if (
          currentPriv.migrationStep !== 'reference_updated' &&
          currentPriv.migrationStep !== 'public_revocation_verified' &&
          currentPriv.migrationStep !== 'shared_reference_review_required' &&
          currentPriv.migrationStep !== 'complete'
        ) {
          const [afterRef] = await db
            .update(staffPrivateMediaFiles)
            .set({
              migrationStep: 'reference_updated',
              migrationError: null,
              lastMigrationAttemptAt: now
            })
            .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
            .returning();
          currentPriv = afterRef!;
        }

        // Step 4: Check live catalog/variant/other references before revoking legacy public object
        const targetLegacyUrl = resolveEffectiveLegacyPublicUrl(currentPriv);
        if (!currentPriv.publicAccessRevoked && targetLegacyUrl) {
          const sharedRefs = await findLiveSharedReferencesForLegacyUrl({
            merchantId,
            excludeAssetId: currentPriv.assetId,
            legacyUrl: targetLegacyUrl
          });
          if (sharedRefs.length > 0) {
            const [afterShared] = await db
              .update(staffPrivateMediaFiles)
              .set({
                publicAccessRevoked: false,
                revokedAt: null,
                revocationVerifiedAt: null,
                migrationStep: 'shared_reference_review_required',
                sharedReferencesJson: sharedRefs,
                migrationError: null,
                lastMigrationAttemptAt: now
              })
              .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
              .returning();
            currentPriv = afterShared!;
            sharedSkippedCount += 1;
            results.push({
              assetId: currentPriv.assetId,
              branchId: currentPriv.branchId,
              previousStep: prevStep,
              nextStep: currentPriv.migrationStep,
              publicAccessRevoked: false,
              revocationOutcome: 'skipped_shared_reference',
              sharedReferences: sharedRefs,
              error: null
            });
            continue;
          }

          await revokeLegacyPublicEvidenceObject(env, targetLegacyUrl, storageFetch);
          const [afterRevoke] = await db
            .update(staffPrivateMediaFiles)
            .set({
              publicAccessRevoked: true,
              revokedAt: now,
              revocationVerifiedAt: now,
              migrationStep: 'complete',
              sharedReferencesJson: [],
              migrationError: null,
              lastMigrationAttemptAt: now
            })
            .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
            .returning();
          currentPriv = afterRevoke!;
          revokedCount += 1;
        } else if (currentPriv.publicAccessRevoked && currentPriv.migrationStep !== 'complete') {
          const [afterComplete] = await db
            .update(staffPrivateMediaFiles)
            .set({
              migrationStep: 'complete',
              sharedReferencesJson: [],
              migrationError: null,
              lastMigrationAttemptAt: now
            })
            .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
            .returning();
          currentPriv = afterComplete!;
        }

        results.push({
          assetId: currentPriv.assetId,
          branchId: currentPriv.branchId,
          previousStep: prevStep,
          nextStep: currentPriv.migrationStep,
          publicAccessRevoked: currentPriv.publicAccessRevoked,
          revocationOutcome: currentPriv.publicAccessRevoked ? 'revoked' : 'pending',
          sharedReferences: [],
          error: null
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unknown migration error';
        failedCount += 1;
        const [afterFail] = await db
          .update(staffPrivateMediaFiles)
          .set({
            migrationError: errMsg.slice(0, 500),
            lastMigrationAttemptAt: new Date(),
            ...(currentPriv.migrationStep === 'pending' ? { migrationStep: 'failed' } : {})
          })
          .where(eq(staffPrivateMediaFiles.id, currentPriv.id))
          .returning();
        const savedFail = afterFail ?? currentPriv;
        results.push({
          assetId: currentPriv.assetId,
          branchId: currentPriv.branchId,
          previousStep: prevStep,
          nextStep: savedFail.migrationStep,
          publicAccessRevoked: savedFail.publicAccessRevoked,
          revocationOutcome: 'failed',
          sharedReferences: Array.isArray(savedFail.sharedReferencesJson)
            ? savedFail.sharedReferencesJson
            : [],
          error: errMsg
        });
      }
    }

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId ?? null,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.checklist_evidence.legacy_migrated',
      targetType: 'staff_private_media_files',
      targetId: body.branchId ?? merchantId,
      metadata: {
        processedCount: eligible.length,
        migratedCount,
        revokedCount,
        sharedSkippedCount,
        failedCount
      }
    });

    const summary: EvidenceMigrationExecutionResultDto = {
      processedCount: eligible.length,
      migratedCount,
      revokedCount,
      sharedSkippedCount,
      skippedCount: candidates.length - eligible.length,
      failedCount,
      results
    };
    return summary;
  });

  fastify.post<{ Params: { runId: string } }>(
    '/api/staff/ops/checklists/runs/:runId/complete',
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(checklistRuns)
          .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        canActorAccessBranchOrThrow(scoped.access, run.branchId);
        if (['completed', 'reviewed_approved', 'reviewed_flagged'].includes(run.status)) {
          throw conflict(
            'CHECKLIST_ALREADY_COMPLETED',
            'Checklist run has already been completed or reviewed.'
          );
        }

        const [tpl] = await tx
          .select()
          .from(checklistTemplates)
          .where(eq(checklistTemplates.id, run.templateId))
          .limit(1);

        if (tpl?.requiresAcknowledgment && !run.acknowledgedAt) {
          throw conflict(
            'ACKNOWLEDGMENT_REQUIRED',
            'Acknowledge the SOP instructions before completing this checklist.'
          );
        }

        const items = await tx
          .select()
          .from(checklistRunItems)
          .where(eq(checklistRunItems.runId, runId));

        const incomplete = items.filter((i) => !i.isCompleted);
        if (incomplete.length > 0) {
          throw badRequest(
            'CHECKLIST_INCOMPLETE',
            `${incomplete.length} checklist item(s) still need completion.`
          );
        }

        const missingEvidence = items.filter(
          (i) => i.requiresEvidence && (!i.evidenceMediaAssetId || !i.evidenceUrl)
        );
        if (missingEvidence.length > 0) {
          throw badRequest(
            'CHECKLIST_EVIDENCE_REQUIRED',
            `Upload photo evidence for "${missingEvidence[0]!.labelSnapshot}" before completing.`
          );
        }

        const now = new Date();
        const [saved] = await tx
          .update(checklistRuns)
          .set({
            status: 'completed',
            completedByUserId: scoped.staff.staffUserId,
            completedAt: now,
            updatedAt: now
          })
          .where(eq(checklistRuns.id, runId))
          .returning();
        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updated.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist.completed',
        targetType: 'checklist_runs',
        targetId: runId,
        metadata: { templateVersionNumber: updated.templateVersionNumber }
      });

      const [dto] = await mapRunDtos(db, merchantId, [updated]);
      return { run: dto };
    }
  );

  fastify.post<{ Params: { runId: string } }>(
    '/api/staff/ops/checklists/runs/:runId/review',
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const body = parseBody(reviewChecklistRunSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(checklistRuns)
          .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        canActorAccessBranchOrThrow(scoped.access, run.branchId);

        if (run.status !== 'completed') {
          throw conflict(
            'CHECKLIST_NOT_READY_FOR_REVIEW',
            `Checklist run must be in "completed" status before manager review (current: ${run.status}).`
          );
        }

        const [tpl] = await tx
          .select()
          .from(checklistTemplates)
          .where(eq(checklistTemplates.id, run.templateId))
          .limit(1);
        if (tpl?.requiresAcknowledgment && !run.acknowledgedAt) {
          throw conflict(
            'CHECKLIST_REQUIREMENTS_INCOMPLETE',
            'Required SOP acknowledgment is missing.'
          );
        }

        const items = await tx
          .select()
          .from(checklistRunItems)
          .where(eq(checklistRunItems.runId, runId));
        if (items.some((i) => !i.isCompleted)) {
          throw conflict(
            'CHECKLIST_REQUIREMENTS_INCOMPLETE',
            'All checklist items must be completed before review.'
          );
        }
        if (items.some((i) => i.requiresEvidence && (!i.evidenceMediaAssetId || !i.evidenceUrl))) {
          throw conflict(
            'CHECKLIST_REQUIREMENTS_INCOMPLETE',
            'Required checklist evidence is missing before review.'
          );
        }

        const nextStatus = body.decision === 'approve' ? 'reviewed_approved' : 'reviewed_flagged';
        const now = new Date();
        const [saved] = await tx
          .update(checklistRuns)
          .set({
            status: nextStatus,
            reviewedByUserId: scoped.staff.staffUserId,
            reviewedAt: now,
            reviewNote: body.reviewNote ?? null,
            updatedAt: now
          })
          .where(eq(checklistRuns.id, runId))
          .returning();

        await tx.insert(checklistRunReviews).values({
          merchantId,
          runId,
          reviewAction: body.decision,
          previousStatus: run.status,
          nextStatus,
          actorUserId: scoped.staff.staffUserId,
          note: body.reviewNote ?? null
        });

        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updated.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: `staff_ops.checklist.${updated.status}`,
        targetType: 'checklist_runs',
        targetId: runId,
        metadata: { reviewNote: body.reviewNote ?? null }
      });

      const [dto] = await mapRunDtos(db, merchantId, [updated]);
      return { run: dto };
    }
  );

  fastify.post<{ Params: { runId: string } }>(
    '/api/staff/ops/checklists/runs/:runId/reopen',
    async (request, reply) => {
      const runId = parseUuid(request.params.runId, 'runId');
      const body = parseBody(reopenChecklistRunSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [run] = await tx
          .select()
          .from(checklistRuns)
          .where(and(eq(checklistRuns.id, runId), eq(checklistRuns.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!run) throw notFound('CHECKLIST_RUN_NOT_FOUND', 'Checklist run not found.');
        canActorAccessBranchOrThrow(scoped.access, run.branchId);

        if (!['completed', 'reviewed_approved', 'reviewed_flagged'].includes(run.status)) {
          throw conflict(
            'CHECKLIST_NOT_REOPENABLE',
            `Only completed or reviewed checklist runs can be reopened (current: ${run.status}).`
          );
        }

        const now = new Date();
        // Preserve original reviewedByUserId / reviewedAt / reviewNote AND record explicit reopen history
        const [saved] = await tx
          .update(checklistRuns)
          .set({
            status: 'in_progress',
            reopenCount: run.reopenCount + 1,
            lastReopenedByUserId: scoped.staff.staffUserId,
            lastReopenedAt: now,
            lastReopenReason: body.reason,
            updatedAt: now
          })
          .where(eq(checklistRuns.id, runId))
          .returning();

        await tx.insert(checklistRunReviews).values({
          merchantId,
          runId,
          reviewAction: 'reopen',
          previousStatus: run.status,
          nextStatus: 'in_progress',
          actorUserId: scoped.staff.staffUserId,
          note: body.reason
        });

        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updated.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.checklist.reopened',
        targetType: 'checklist_runs',
        targetId: runId,
        metadata: {
          reason: body.reason,
          reopenCount: updated.reopenCount
        }
      });

      const [dto] = await mapRunDtos(db, merchantId, [updated]);
      return { run: dto };
    }
  );

  fastify.post<{ Body: { branchId?: string; asOf?: string } }>(
    '/api/staff/ops/checklists/check-missed',
    async (request, reply) => {
      const body = (request.body ?? {}) as { branchId?: string; asOf?: string };
      const branchId = body.branchId ? parseUuid(body.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.checklists.manage',
        branchId
      });
      if (!scoped) return;

      return sweepMissedChecklistRuns(db, deps, {
        merchantId: scoped.merchant.merchantId,
        branchId,
        allowedBranchIds:
          scoped.access.branchScopeMode === 'selected_branches'
            ? scoped.access.allowedBranchIds
            : null,
        asOf: body.asOf ? new Date(body.asOf) : undefined,
        actorUserId: scoped.staff.staffUserId
      });
    }
  );

  fastify.get<{ Querystring: { branchId?: string; unreadOnly?: string } }>(
    '/api/staff/ops/alerts',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [rows, branchMap] = await Promise.all([
        db
          .select()
          .from(staffOperationalAlerts)
          .where(
            and(
              eq(staffOperationalAlerts.merchantId, merchantId),
              eq(staffOperationalAlerts.recipientMembershipId, scoped.access.membershipId),
              ...(branchId ? [eq(staffOperationalAlerts.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(staffOperationalAlerts.createdAt))
          .limit(100),
        loadBranchNameMap(db, merchantId)
      ]);

      const filtered =
        request.query.unreadOnly === 'true' ? rows.filter((r) => !r.readAt) : rows;
      const alerts: StaffOperationalAlertDto[] = filtered.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
        alertType: r.alertType,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        recipientMembershipId: r.recipientMembershipId,
        title: r.title,
        message: r.message,
        messageKh: r.messageKh,
        dedupeKey: r.dedupeKey,
        notificationDeliveryId: r.notificationDeliveryId,
        readAt: r.readAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString()
      }));

      return {
        unreadCount: rows.filter((r) => !r.readAt).length,
        alerts
      };
    }
  );

  fastify.post<{ Params: { alertId: string } }>(
    '/api/staff/ops/alerts/:alertId/read',
    async (request, reply) => {
      const alertId = parseUuid(request.params.alertId, 'alertId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;

      const [updated] = await db
        .update(staffOperationalAlerts)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(staffOperationalAlerts.id, alertId),
            eq(staffOperationalAlerts.merchantId, scoped.merchant.merchantId),
            eq(staffOperationalAlerts.recipientMembershipId, scoped.access.membershipId)
          )
        )
        .returning();
      if (!updated) throw notFound('STAFF_ALERT_NOT_FOUND', 'Operational alert not found.');

      return {
        ok: true,
        alertId: updated.id,
        readAt: updated.readAt?.toISOString() ?? null
      };
    }
  );

  // Scheduler entry point (CRON_SECRET authenticated) for local/staging exercise;
  // live production cron activation remains disabled pending approval.
  const handleScheduledChecklistCron = async (request: {
    headers: Record<string, string | string[] | undefined>;
    query?: unknown;
    body?: unknown;
  }) => {
    const autoSecrets = await resolveRuntimeAutomationSecrets(deps.integrationResolver, env);
    const expectedSecret = autoSecrets.cronSecret;
    if (!expectedSecret) {
      throw conflict(
        'CRON_SECRET_NOT_CONFIGURED',
        'CRON_SECRET is not configured for scheduled SOP generation and missed-run sweeps.'
      );
    }
    const authHeader =
      typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken =
      typeof request.headers['x-cron-secret'] === 'string'
        ? request.headers['x-cron-secret'].trim()
        : '';
    const provided = bearerToken || headerToken;
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      !provided ||
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw unauthorized('INVALID_CRON_SECRET', 'Invalid or missing cron authorization secret.');
    }

    const q = (request.query ?? {}) as {
      branchId?: string;
      localRunDate?: string;
      asOf?: string;
      dryRun?: string;
    };
    const b = (request.body ?? {}) as {
      branchId?: string;
      localRunDate?: string;
      asOf?: string;
      dryRun?: boolean;
    };
    const rawBranchId = b.branchId ?? q.branchId;
    const branchId = rawBranchId ? parseUuid(rawBranchId, 'branchId') : undefined;
    const localRunDate = b.localRunDate ?? q.localRunDate;
    const rawAsOf = b.asOf ?? q.asOf;
    const asOf = rawAsOf ? new Date(rawAsOf) : new Date();
    const dryRun = b.dryRun ?? (q.dryRun === 'true' || q.dryRun === '1');

    if (dryRun) {
      const overdueCountRows = await db
        .select({ id: checklistRuns.id })
        .from(checklistRuns)
        .where(
          and(
            eq(checklistRuns.merchantId, KAMPOT_MERCHANT_ID),
            inArray(checklistRuns.status, ['pending', 'acknowledged', 'in_progress']),
            lt(checklistRuns.dueAt, asOf),
            ...(branchId ? [eq(checklistRuns.branchId, branchId)] : [])
          )
        );
      return {
        ok: true,
        dryRun: true,
        overdueCandidateCount: overdueCountRows.length
      };
    }

    const result = await recordSchedulerRun(db, 'staff_ops_checklists', async () => {
      const generation = await generateDueChecklistRuns(db, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId,
        localRunDate,
        asOf,
        actorUserId: null
      });
      const missed = await sweepMissedChecklistRuns(db, deps, {
        merchantId: KAMPOT_MERCHANT_ID,
        branchId,
        asOf,
        actorUserId: null
      });
      return {
        generation,
        missed,
        processedCount:
          (generation.createdCount ?? 0) + (missed.flaggedCount ?? 0)
      };
    });

    return {
      ok: true,
      dryRun: false,
      generation: result.generation,
      missed: result.missed
    };
  };

  fastify.post('/api/internal/cron/staff-ops-checklists', async (request) =>
    handleScheduledChecklistCron(request)
  );
  fastify.get('/api/internal/cron/staff-ops-checklists', async (request) =>
    handleScheduledChecklistCron(request)
  );
}
