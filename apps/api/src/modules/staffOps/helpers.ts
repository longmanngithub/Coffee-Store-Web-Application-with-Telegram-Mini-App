import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type {
  ChecklistTemplateItemDef,
  StaffOpsPolicyConfigDto,
  StaffOpsRosterMemberDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles
} from '../../db/platformTenancySchema.js';
import {
  checklistTemplateVersions,
  checklistTemplates,
  equipmentMaintenanceSchedules,
  staffKioskCredentials,
  staffOpsPolicyConfigs,
  trainingModules
} from '../../db/staffOpsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { pickupLocations } from '../../db/schema.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { canAccessBranch, type ResolvedMerchantAccess } from '../access/guard.js';

export const STAGING_STAFF_OPS_DISCLAIMER =
  'Staging operational policy fixtures (pending formal HR/finance approval). External payroll export only; no automated wage calculations, tax withholdings, or payouts.';

export function assertStagingStaffOpsAllowed(
  env: Pick<AppEnv, 'ALLOW_STAGING_STAFF_OPS_RULES'>,
  policy: { policyApprovalStatus: string }
): void {
  if (
    policy.policyApprovalStatus !== 'approved_live' &&
    env.ALLOW_STAGING_STAFF_OPS_RULES === false
  ) {
    throw conflict(
      'STAFF_OPS_POLICY_APPROVAL_REQUIRED',
      'Staff & Daily Operations staging rules are disabled in live mode until formal management approval.'
    );
  }
}

export function mapStaffOpsPolicyDto(
  row: typeof staffOpsPolicyConfigs.$inferSelect
): StaffOpsPolicyConfigDto {
  const isStagingFixture = row.policyApprovalStatus !== 'approved_live';
  return {
    merchantId: row.merchantId,
    policyApprovalStatus: row.policyApprovalStatus,
    isStagingFixture,
    branchTimezone: row.branchTimezone,
    lateGraceMinutes: row.lateGraceMinutes,
    paidBreakThresholdMinutes: row.paidBreakThresholdMinutes,
    deductUnpaidBreakMinutes: row.deductUnpaidBreakMinutes,
    expectedBreakMinutesPerShift: row.expectedBreakMinutesPerShift,
    dailyOvertimeThresholdMinutes: row.dailyOvertimeThresholdMinutes,
    weeklyOvertimeThresholdMinutes: row.weeklyOvertimeThresholdMinutes,
    missedPunchAlertAfterMinutes: row.missedPunchAlertAfterMinutes,
    duplicatePunchWindowSeconds: row.duplicatePunchWindowSeconds,
    defaultTipAllocationMethod: row.defaultTipAllocationMethod,
    tipEligibleRoleKeys: Array.isArray(row.tipEligibleRoleKeysJson)
      ? row.tipEligibleRoleKeysJson
      : ['barista', 'cashier'],
    serviceChargeIncludedInTips: false,
    certExpiryWarningDays: row.certExpiryWarningDays,
    mandatoryTrainingGraceDays: row.mandatoryTrainingGraceDays,
    stagingDisclaimer: isStagingFixture
      ? STAGING_STAFF_OPS_DISCLAIMER
      : 'Approved Kampot Coffee operational policy. External payroll export only.',
    updatedByUserId: row.updatedByUserId,
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function getOrCreateStaffOpsPolicy(
  db: AppDb,
  merchantId: string = KAMPOT_MERCHANT_ID
): Promise<typeof staffOpsPolicyConfigs.$inferSelect> {
  const [existing] = await db
    .select()
    .from(staffOpsPolicyConfigs)
    .where(eq(staffOpsPolicyConfigs.merchantId, merchantId))
    .limit(1);
  if (existing) {
    return existing;
  }

  const [created] = await db
    .insert(staffOpsPolicyConfigs)
    .values({
      merchantId,
      policyApprovalStatus: 'configured_staging_pending_approval',
      branchTimezone: 'Asia/Phnom_Penh',
      lateGraceMinutes: 10,
      paidBreakThresholdMinutes: 15,
      deductUnpaidBreakMinutes: true,
      expectedBreakMinutesPerShift: 30,
      dailyOvertimeThresholdMinutes: 480,
      weeklyOvertimeThresholdMinutes: 2880,
      missedPunchAlertAfterMinutes: 60,
      duplicatePunchWindowSeconds: 60,
      defaultTipAllocationMethod: 'hours_worked',
      tipEligibleRoleKeysJson: ['barista', 'cashier'],
      serviceChargeIncludedInTips: false,
      certExpiryWarningDays: 30,
      mandatoryTrainingGraceDays: 14
    })
    .onConflictDoNothing({ target: staffOpsPolicyConfigs.merchantId })
    .returning();

  if (created) {
    return created;
  }

  const [reloaded] = await db
    .select()
    .from(staffOpsPolicyConfigs)
    .where(eq(staffOpsPolicyConfigs.merchantId, merchantId))
    .limit(1);
  return reloaded!;
}

export interface MembershipBranchAuthInfo {
  membership: typeof merchantMemberships.$inferSelect;
  roleKey: string;
  roleName: string;
  allowedBranchIds: string[];
}

export async function getMembershipWithBranches(
  db: AppDb,
  merchantId: string,
  membershipId: string
): Promise<MembershipBranchAuthInfo | null> {
  const [row] = await db
    .select({
      membership: merchantMemberships,
      roleKey: merchantRoles.roleKey,
      roleName: merchantRoles.name
    })
    .from(merchantMemberships)
    .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
    .where(
      and(
        eq(merchantMemberships.id, membershipId),
        eq(merchantMemberships.merchantId, merchantId)
      )
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const scopes = await db
    .select({ branchId: membershipBranchScopes.branchId })
    .from(membershipBranchScopes)
    .where(eq(membershipBranchScopes.membershipId, membershipId));

  return {
    membership: row.membership,
    roleKey: row.roleKey ?? 'staff',
    roleName: row.roleName ?? 'Staff',
    allowedBranchIds: scopes.map((s) => s.branchId)
  };
}

export function isMemberAuthorizedForBranch(
  member: Pick<MembershipBranchAuthInfo, 'membership' | 'allowedBranchIds'>,
  branchId: string
): boolean {
  if (!member.membership.isActive) return false;
  if (member.membership.branchScopeMode === 'all_branches') return true;
  return member.allowedBranchIds.includes(branchId);
}

export async function assertStaffAuthorizedForBranch(
  db: AppDb,
  merchantId: string,
  membershipId: string,
  branchId: string
): Promise<MembershipBranchAuthInfo> {
  const info = await getMembershipWithBranches(db, merchantId, membershipId);
  if (!info || !info.membership.isActive) {
    throw notFound('STAFF_MEMBER_NOT_FOUND', 'Active staff membership not found.');
  }
  if (!isMemberAuthorizedForBranch(info, branchId)) {
    throw forbidden(
      'BRANCH_ACCESS_DENIED',
      `${info.membership.displayName} is not authorized to work at this branch.`
    );
  }
  return info;
}

export async function assertManagerCanAccessTargetStaff(
  db: AppDb,
  access: ResolvedMerchantAccess,
  targetMembershipId: string
): Promise<MembershipBranchAuthInfo> {
  const target = await getMembershipWithBranches(db, access.merchantId, targetMembershipId);
  if (!target) {
    throw notFound('STAFF_MEMBER_NOT_FOUND', 'Staff membership not found.');
  }
  if (access.branchScopeMode === 'all_branches') {
    return target;
  }
  if (access.allowedBranchIds.length === 0) {
    throw forbidden('BRANCH_ACCESS_DENIED', 'Your role has no assigned branches.');
  }
  if (target.membership.branchScopeMode === 'all_branches') {
    return target;
  }
  const hasOverlap = target.allowedBranchIds.some((bId) => access.allowedBranchIds.includes(bId));
  if (!hasOverlap) {
    throw forbidden(
      'BRANCH_ACCESS_DENIED',
      'Staff member is outside your authorized branch scope.'
    );
  }
  return target;
}

export function canActorAccessBranchOrThrow(
  access: ResolvedMerchantAccess,
  branchId: string | null | undefined
): void {
  if (!canAccessBranch(access, branchId)) {
    throw forbidden('BRANCH_ACCESS_DENIED', 'This branch is outside your authorized scope.');
  }
}

export async function listScopedRosterMembers(
  db: AppDb,
  merchantId: string,
  branchId?: string | null,
  access?: ResolvedMerchantAccess
): Promise<StaffOpsRosterMemberDto[]> {
  const rows = await db
    .select({
      membership: merchantMemberships,
      roleKey: merchantRoles.roleKey,
      roleName: merchantRoles.name
    })
    .from(merchantMemberships)
    .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
    .where(
      and(
        eq(merchantMemberships.merchantId, merchantId),
        eq(merchantMemberships.isActive, true)
      )
    )
    .orderBy(asc(merchantMemberships.displayName));

  if (rows.length === 0) return [];
  const membershipIds = rows.map((r) => r.membership.id);

  const [scopeRows, credRows] = await Promise.all([
    db
      .select()
      .from(membershipBranchScopes)
      .where(inArray(membershipBranchScopes.membershipId, membershipIds)),
    db
      .select()
      .from(staffKioskCredentials)
      .where(
        and(
          eq(staffKioskCredentials.merchantId, merchantId),
          inArray(staffKioskCredentials.membershipId, membershipIds)
        )
      )
  ]);

  const branchIdsByMember = new Map<string, string[]>();
  for (const s of scopeRows) {
    const list = branchIdsByMember.get(s.membershipId) ?? [];
    list.push(s.branchId);
    branchIdsByMember.set(s.membershipId, list);
  }

  const credByMember = new Map(credRows.map((c) => [c.membershipId, c]));

  return rows
    .map((r) => {
      const mBranches = branchIdsByMember.get(r.membership.id) ?? [];
      const cred = credByMember.get(r.membership.id);
      return {
        membershipId: r.membership.id,
        displayName: r.membership.displayName,
        email: r.membership.email,
        roleKey: r.roleKey ?? 'staff',
        roleName: r.roleName ?? 'Staff',
        branchScopeMode:
          r.membership.branchScopeMode === 'selected_branches'
            ? ('selected_branches' as const)
            : ('all_branches' as const),
        branchIds: mBranches,
        isActive: r.membership.isActive,
        hasKioskPin: Boolean(cred?.pinHash),
        hasKioskQr: Boolean(cred?.qrTokenHash),
        staffShortCode: cred?.staffShortCode ?? null
      };
    })
    .filter((member) => {
      if (branchId) {
        const worksAtBranch =
          member.branchScopeMode === 'all_branches' || member.branchIds.includes(branchId);
        if (!worksAtBranch) return false;
      }
      if (access && access.branchScopeMode === 'selected_branches') {
        if (member.branchScopeMode === 'all_branches') return true;
        return member.branchIds.some((b) => access.allowedBranchIds.includes(b));
      }
      return true;
    });
}

export async function loadBranchNameMap(
  db: AppDb,
  merchantId: string
): Promise<Map<string, string>> {
  const branches = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId));
  return new Map(branches.map((b) => [b.id, b.name]));
}

export async function seedDomain6Defaults(
  db: AppDb,
  merchantId: string = KAMPOT_MERCHANT_ID
): Promise<void> {
  await getOrCreateStaffOpsPolicy(db, merchantId);

  const defaultModules = [
    {
      code: 'espresso_craft_basics',
      title: 'Kampot Espresso Dial-In & Milk Texturing',
      titleKh: 'បច្ចេកទេសឆុងអេសស្ព្រេសូ និងកូរទឹកដោះគោ កំពតកាហ្វេ',
      category: 'espresso_craft' as const,
      description:
        'Grind calibration, 28-second double-shot extraction check, steam wand purging, and milk temperature targets (60–65°C).',
      descriptionKh:
        'ការកំណត់កម្រិតកិនគ្រាប់កាហ្វេ ការត្រួតពិនិត្យការចម្រាញ់ និងសីតុណ្ហភាពទឹកដោះគោ (៦០–៦៥°C)។',
      isMandatory: true,
      validityDays: 365
    },
    {
      code: 'cambodia_food_safety_hygiene',
      title: 'Food Safety, Allergen Control & Cold Chain',
      titleKh: 'សុវត្ថិភាពម្ហូបអាហារ អាឡែហ្ស៊ី និងការរក្សាទុកត្រជាក់',
      category: 'food_safety' as const,
      description:
        'Cross-contamination prevention for dairy/nut/soy pitchers, FEFO milk rotation, and sanitizer concentration checks.',
      descriptionKh:
        'ការបង្ការការឆ្លងអាឡែហ្ស៊ី ការប្រើប្រាស់ទឹកដោះគោតាមលំដាប់ FEFO និងអនាម័យសម្ភារៈ។',
      isMandatory: true,
      validityDays: 180
    },
    {
      code: 'khqr_pos_cash_control',
      title: 'Counter POS Cash Drawer & CutLuy KHQR Verification',
      titleKh: 'ការគ្រប់គ្រងថតសាច់ប្រាក់ POS និងការផ្ទៀងផ្ទាត់ KHQR',
      category: 'pos_cash' as const,
      description:
        'Opening float verification, manual KHQR receipt reference matching, Stripe Sandbox isolation, and blind end-of-shift cash counts.',
      descriptionKh:
        'ការផ្ទៀងផ្ទាត់ប្រាក់បើកថត POS ការកត់ត្រាលេខយោង KHQR និងការរាប់ប្រាក់បិទវេន។',
      isMandatory: true,
      validityDays: 365
    }
  ];

  for (const mod of defaultModules) {
    await db
      .insert(trainingModules)
      .values({
        merchantId,
        ...mod,
        isActive: true
      })
      .onConflictDoNothing({ target: [trainingModules.merchantId, trainingModules.code] });
  }

  const defaultChecklists: Array<{
    code: string;
    title: string;
    titleKh: string;
    checklistType: 'opening' | 'closing' | 'cleaning';
    recurrenceRule: 'daily_open' | 'daily_close' | 'per_shift';
    dueTimeLocal: string;
    sopBodyEn: string;
    sopBodyKh: string;
    items: ChecklistTemplateItemDef[];
  }> = [
    {
      code: 'daily_opening_bar_v1',
      title: 'Morning Bar Opening & Espresso Calibration',
      titleKh: 'ការបើកហាងពេលព្រឹក និងត្រួតពិនិត្យម៉ាស៊ីនឆុងកាហ្វេ',
      checklistType: 'opening',
      recurrenceRule: 'daily_open',
      dueTimeLocal: '06:45',
      sopBodyEn:
        'Verify espresso boiler pressure, run 2 calibration shots, check FEFO chilled milk dates, confirm POS float and sanitized pitchers before opening pickup counter.',
      sopBodyKh:
        'ពិនិត្យសម្ពាធម៉ាស៊ីនឆុងកាហ្វេ ឆុងសាកល្បង ២ កែវ ពិនិត្យកាលបរិច្ឆេទទឹកដោះគោ FEFO និងបើកថត POS មុនទទួលការកម្ម៉ង់។',
      items: [
        {
          itemKey: 'espresso_boiler_check',
          label: 'Verify espresso boiler pressure (9 bar) & dial in first shot',
          labelKh: 'ពិនិត្យសម្ពាធម៉ាស៊ីនកាហ្វេ (9 bar) និងឆុងសាកល្បង',
          requiresEvidence: false,
          sortOrder: 1
        },
        {
          itemKey: 'milk_fefo_temp',
          label: 'Inspect milk fridge temperature (≤4°C) and FEFO rotation',
          labelKh: 'ពិនិត្យសីតុណ្ហភាពទូទឹកដោះគោ (≤4°C) និងលំដាប់ FEFO',
          requiresEvidence: true,
          sortOrder: 2
        },
        {
          itemKey: 'kds_pos_ready',
          label: 'Confirm KDS screen online and counter POS register float verified',
          labelKh: 'ពិនិត្យអេក្រង់ KDS និងសាច់ប្រាក់បើកថត POS',
          requiresEvidence: false,
          sortOrder: 3
        }
      ]
    },
    {
      code: 'daily_closing_sanitation',
      title: 'Evening Bar Closing & Equipment Backflush',
      titleKh: 'ការបិទហាងពេលល្ងាច និងសម្អាតម៉ាស៊ីនកាហ្វេ',
      checklistType: 'closing',
      recurrenceRule: 'daily_close',
      dueTimeLocal: '20:30',
      sopBodyEn:
        'Chemical backflush all espresso group heads, purge steam wands, seal bean hoppers, verify fridge temperatures, and complete register close count.',
      sopBodyKh:
        'លាងសម្អាតក្បាលម៉ាស៊ីនកាហ្វេ បិទធុងគ្រាប់កាហ្វេ ពិនិត្យទូទឹកកក និងរាប់សាច់ប្រាក់បិទវេន POS។',
      items: [
        {
          itemKey: 'grouphead_backflush',
          label: 'Backflush espresso group heads & soak portafilters',
          labelKh: 'លាងសម្អាតក្បាលឆុងម៉ាស៊ីនកាហ្វេ',
          requiresEvidence: true,
          sortOrder: 1
        },
        {
          itemKey: 'register_close_verified',
          label: 'Complete POS cash count and secure safe drop',
          labelKh: 'រាប់ប្រាក់បិទថត POS និងរក្សាទុកសុវត្ថិភាព',
          requiresEvidence: false,
          sortOrder: 2
        }
      ]
    }
  ];

  for (const tpl of defaultChecklists) {
    await db
      .insert(checklistTemplates)
      .values({
        merchantId,
        code: tpl.code,
        title: tpl.title,
        titleKh: tpl.titleKh,
        checklistType: tpl.checklistType,
        recurrenceRule: tpl.recurrenceRule,
        dueTimeLocal: tpl.dueTimeLocal,
        requiresAcknowledgment: true,
        requiresManagerReview: true,
        isActive: true
      })
      .onConflictDoNothing({ target: [checklistTemplates.merchantId, checklistTemplates.code] });

    const [tplRow] = await db
      .select()
      .from(checklistTemplates)
      .where(
        and(eq(checklistTemplates.merchantId, merchantId), eq(checklistTemplates.code, tpl.code))
      )
      .limit(1);

    if (tplRow) {
      await db
        .insert(checklistTemplateVersions)
        .values({
          merchantId,
          templateId: tplRow.id,
          versionNumber: 1,
          sopBodyEn: tpl.sopBodyEn,
          sopBodyKh: tpl.sopBodyKh,
          itemsJson: tpl.items
        })
        .onConflictDoNothing({
          target: [checklistTemplateVersions.templateId, checklistTemplateVersions.versionNumber]
        });
    }
  }

  const [defaultBranch] = await db
    .select({ id: pickupLocations.id })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId))
    .orderBy(desc(pickupLocations.isDefault), asc(pickupLocations.sortOrder))
    .limit(1);

  if (defaultBranch) {
    const existingPm = await db
      .select({ id: equipmentMaintenanceSchedules.id })
      .from(equipmentMaintenanceSchedules)
      .where(
        and(
          eq(equipmentMaintenanceSchedules.merchantId, merchantId),
          eq(equipmentMaintenanceSchedules.branchId, defaultBranch.id),
          eq(equipmentMaintenanceSchedules.equipmentCode, 'espresso_machine')
        )
      )
      .limit(1);

    if (existingPm.length === 0) {
      await db.insert(equipmentMaintenanceSchedules).values({
        merchantId,
        branchId: defaultBranch.id,
        equipmentCode: 'espresso_machine',
        equipmentName: 'La Marzocco Espresso Machine',
        taskType: 'weekly_descaling',
        title: 'Weekly Group Gasket & Pressure Calibration Check',
        intervalDays: 7,
        nextDueAt: new Date(Date.now() + 7 * 24 * 60 * 60_000),
        instructions: 'Inspect brew pressure at 9 bar, shower screens, and steam wand gaskets.',
        isActive: true
      });
    }
  }
}
