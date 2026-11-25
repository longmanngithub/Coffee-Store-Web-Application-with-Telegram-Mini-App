import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  hasCoarseAccess,
  hasFinePermission,
  type BranchScopeMode,
  type Domain1Permission,
  type MerchantMembershipSummaryDto,
  type PermissionCategoryKey,
  type PlatformRole
} from '@coffee/shared';
import {
  evaluateMerchantAccessWithOpa,
  evaluatePlatformAccessWithOpa,
  resolveEffectivePermissionsWithOpa
} from './opaEngine.js';
import type { AppDb } from '../../db/client.js';
import type { AppEnv } from '../../config/env.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { AppError } from '../../lib/errors.js';
import {
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles,
  merchantSubscriptions,
  platformRoleAssignments
} from '../../db/platformTenancySchema.js';
import { merchants } from '../../db/merchantsSchema.js';
import { pickupLocations } from '../../db/schema.js';
import { createAuthMiddleware, type StaffAuthContext } from '../../middleware/auth.js';
import { requireActiveMerchant, type ResolvedMerchantContext } from '../tenancy/resolver.js';

export interface ResolvedMerchantAccess {
  membershipId: string;
  merchantId: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  branchScopeMode: BranchScopeMode;
  allowedBranchIds: string[];
  permissions: Set<Domain1Permission>;
  authUserId: string | null;
  staffUserId: string | null;
  email: string;
  displayName: string;
}

export async function getUserPlatformRole(
  db: AppDb,
  authUserId: string | null | undefined
): Promise<PlatformRole | null> {
  if (!authUserId) {
    return null;
  }
  const rows = await db
    .select({ role: platformRoleAssignments.role })
    .from(platformRoleAssignments)
    .where(
      and(
        eq(platformRoleAssignments.authUserId, authUserId),
        eq(platformRoleAssignments.isActive, true)
      )
    );
  if (rows.some((r) => r.role === 'platform_super_admin')) {
    return 'platform_super_admin';
  }
  if (rows.some((r) => r.role === 'platform_support')) {
    return 'platform_support';
  }
  return null;
}

export function platformRolePermissions(role: PlatformRole): Set<Domain1Permission> {
  if (role === 'platform_super_admin') {
    return new Set<Domain1Permission>([
      'platform.merchants.review',
      'platform.merchants.manage',
      'platform.plans.manage',
      'platform.audit.read'
    ]);
  }
  return new Set<Domain1Permission>(['platform.merchants.review', 'platform.audit.read']);
}

export async function listUserMerchantMemberships(
  db: AppDb,
  authUserId: string | null | undefined,
  email?: string | null
): Promise<MerchantMembershipSummaryDto[]> {
  if (!authUserId && !email) {
    return [];
  }

  const rows = await db
    .select({
      membership: merchantMemberships,
      role: merchantRoles,
      merchant: merchants
    })
    .from(merchantMemberships)
    .innerJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
    .innerJoin(merchants, eq(merchants.id, merchantMemberships.merchantId))
    .where(
      authUserId
        ? and(eq(merchantMemberships.authUserId, authUserId), eq(merchantMemberships.isActive, true))
        : and(eq(merchantMemberships.email, email!.toLowerCase()), eq(merchantMemberships.isActive, true))
    );

  if (rows.length === 0) {
    return [];
  }

  const membershipIds = rows.map((r) => r.membership.id);
  const scopeRows = await db
    .select()
    .from(membershipBranchScopes)
    .where(inArray(membershipBranchScopes.membershipId, membershipIds));

  const merchantIds = rows.map((r) => r.merchant.id);
  const subRows = await db
    .select()
    .from(merchantSubscriptions)
    .where(inArray(merchantSubscriptions.merchantId, merchantIds));

  const subByMerchant = new Map<string, string>();
  for (const s of subRows) {
    subByMerchant.set(s.merchantId, s.status);
  }

  return rows.map((r) => {
    const branchIds = scopeRows
      .filter((s) => s.membershipId === r.membership.id)
      .map((s) => s.branchId);
    const permissions = Array.from(
      resolveEffectivePermissionsWithOpa(
        Array.isArray(r.role.permissionsJson) ? r.role.permissionsJson : [],
        r.role.roleKey,
        { stripPlatform: true }
      )
    );
    return {
      membershipId: r.membership.id,
      merchantId: r.merchant.id,
      merchantSlug: r.merchant.slug,
      merchantName: r.merchant.name,
      merchantStatus: r.merchant.status as MerchantMembershipSummaryDto['merchantStatus'],
      roleKey: r.role.roleKey,
      roleName: r.role.name,
      branchScopeMode:
        r.membership.branchScopeMode === 'selected_branches' ? 'selected_branches' : 'all_branches',
      branchIds,
      permissions,
      isActive: r.membership.isActive,
      subscriptionStatus:
        (subByMerchant.get(r.merchant.id) as MerchantMembershipSummaryDto['subscriptionStatus']) ??
        null
    };
  });
}

export async function resolveMerchantAccessForPrincipal(
  db: AppDb,
  params: {
    merchantId: string;
    authUserId: string | null;
    staffUserId: string | null;
    email: string;
  }
): Promise<ResolvedMerchantAccess | null> {
  const emailLower = params.email.toLowerCase();
  const principalPredicates = [
    sql`lower(${merchantMemberships.email}) = ${emailLower}`,
    ...(params.authUserId ? [eq(merchantMemberships.authUserId, params.authUserId)] : []),
    ...(params.staffUserId ? [eq(merchantMemberships.staffUserId, params.staffUserId)] : [])
  ];

  const [match] = await db
    .select({
      membership: merchantMemberships,
      role: merchantRoles
    })
    .from(merchantMemberships)
    .innerJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
    .where(
      and(
        eq(merchantMemberships.merchantId, params.merchantId),
        eq(merchantMemberships.isActive, true),
        or(...principalPredicates)
      )
    )
    .limit(1);

  if (!match) {
    return null;
  }

  const branchRows = await db
    .select({ branchId: membershipBranchScopes.branchId })
    .from(membershipBranchScopes)
    .where(eq(membershipBranchScopes.membershipId, match.membership.id));

  const perms = resolveEffectivePermissionsWithOpa(
    Array.isArray(match.role.permissionsJson) ? match.role.permissionsJson : [],
    match.role.roleKey,
    { stripPlatform: true }
  );

  return {
    membershipId: match.membership.id,
    merchantId: params.merchantId,
    roleId: match.role.id,
    roleKey: match.role.roleKey,
    roleName: match.role.name,
    branchScopeMode:
      match.membership.branchScopeMode === 'selected_branches' ? 'selected_branches' : 'all_branches',
    allowedBranchIds: branchRows.map((b) => b.branchId),
    permissions: perms,
    authUserId: match.membership.authUserId,
    staffUserId: match.membership.staffUserId,
    email: match.membership.email,
    displayName: match.membership.displayName
  };
}

export function canAccessBranch(
  access: ResolvedMerchantAccess,
  branchId: string | null | undefined
): boolean {
  if (access.branchScopeMode === 'all_branches') {
    return true;
  }
  if (!branchId) {
    return false;
  }
  return access.allowedBranchIds.includes(branchId);
}

export interface ScopedStaffAuthResult {
  merchant: ResolvedMerchantContext;
  access: ResolvedMerchantAccess;
  staff: StaffAuthContext;
}

/**
 * Authenticate a staff/merchant user, resolve merchant scope, verify active membership
 * for THAT merchant, check RBAC permission, and optionally enforce branch scope.
 */
export async function requireScopedStaff(
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    permission?: Domain1Permission | readonly Domain1Permission[];
    branchId?: string | null;
    allowApprovedMerchant?: boolean;
  } = {}
): Promise<ScopedStaffAuthResult | null> {
  if (request.headers['x-kiosk-token']) {
    throw new AppError(
      403,
      'KIOSK_CREDENTIAL_NOT_ALLOWED_ON_STAFF_PORTAL',
      'Kiosk terminal credentials cannot be used on staff management or personal portal endpoints.'
    );
  }
  const { authenticateStaff } = createAuthMiddleware(db, env, betterAuth);
  const staff = await authenticateStaff(request);

  const merchant = await requireActiveMerchant(db, request, reply, {
    allowInactiveForStaffOrPlatform: true
  });
  if (!merchant) {
    throw new AppError(404, 'MERCHANT_NOT_FOUND', 'Merchant not found.');
  }

  const access = await resolveMerchantAccessForPrincipal(db, {
    merchantId: merchant.merchantId,
    authUserId: staff.staffUserId,
    staffUserId: staff.staffUserId,
    email: staff.email
  });

  const requiredPermissions = options.permission
    ? Array.isArray(options.permission)
      ? options.permission
      : [options.permission]
    : [];
  const checkBranch = options.branchId !== undefined;

  const decision = await evaluateMerchantAccessWithOpa(
    {
      merchant: {
        status: merchant.status,
        allowApprovedMerchant: options.allowApprovedMerchant ?? false
      },
      membership: access
        ? {
            isActive: true,
            roleKey: access.roleKey,
            grantedPermissions: Array.from(access.permissions),
            branchScopeMode: access.branchScopeMode,
            allowedBranchIds: access.allowedBranchIds
          }
        : null,
      requiredPermissions,
      checkBranch,
      branchId: options.branchId ?? null,
      stripPlatform: true
    },
    env
  );

  if (!decision.allow || !access) {
    const code = decision.denyCode ?? 'PERMISSION_DENIED';
    const messageByCode: Record<string, string> = {
      MERCHANT_SUSPENDED: 'Merchant account is suspended or rejected.',
      MERCHANT_NOT_ACTIVE: 'Merchant is pending platform review.',
      MERCHANT_MEMBERSHIP_REQUIRED: 'You do not have active staff access to this merchant.',
      PERMISSION_DENIED: `Missing required permission: ${requiredPermissions.join(' or ')}`,
      BRANCH_ACCESS_DENIED: 'Your role is not scoped to this branch.'
    };
    throw new AppError(403, code, messageByCode[code] ?? 'Access denied by OPA policy.');
  }

  access.permissions = new Set<Domain1Permission>(decision.effectivePermissions);

  return {
    merchant,
    access,
    staff
  };
}

/**
 * Require a separately authorized platform operator (stored in platform_role_assignments).
 * Store admins (`auth_users.role = 'admin'`) are NOT automatically platform operators.
 * Allows any signed-in Better Auth user who has an active platform_role_assignments row
 * (even if their auth_users.role is not 'staff'/'admin').
 */
export async function requirePlatformOperator(
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  request: FastifyRequest,
  permission: Domain1Permission
): Promise<{
  authUserId: string;
  email: string;
  platformRole: PlatformRole;
}> {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);
  const customerAuth = await authenticateCustomer(request, { freshSession: true });
  if (!customerAuth.betterAuthUserId || !customerAuth.email) {
    throw new AppError(401, 'PLATFORM_AUTH_REQUIRED', 'Platform operator web sign-in required.');
  }

  const platformRole = await getUserPlatformRole(db, customerAuth.betterAuthUserId);
  const platformDecision = await evaluatePlatformAccessWithOpa(
    {
      platformRole,
      requiredPermission: permission
    },
    env
  );

  if (!platformDecision.allow || !platformRole) {
    if (platformDecision.denyCode === 'PLATFORM_PERMISSION_DENIED' && platformRole) {
      throw new AppError(
        403,
        'PLATFORM_PERMISSION_DENIED',
        `Platform role ${platformRole} lacks permission ${permission}.`
      );
    }
    throw new AppError(
      403,
      'PLATFORM_OPERATOR_REQUIRED',
      'Only authorized platform operators can perform this action.'
    );
  }

  return {
    authUserId: customerAuth.betterAuthUserId,
    email: customerAuth.email,
    platformRole
  };
}

export function assertBranchAccess(
  access: ResolvedMerchantAccess,
  branchId: string | null | undefined
): void {
  if (!canAccessBranch(access, branchId)) {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'Your role is not scoped to this branch.');
  }
}

export function assertCanManageRoleAssignment(
  actorAccess: ResolvedMerchantAccess,
  params: {
    targetRoleKey?: string | null;
    targetRolePermissions?: Iterable<string>;
    nextRoleKey?: string | null;
    nextRolePermissions?: Iterable<string>;
    isSelfTarget: boolean;
    roleChanged?: boolean;
    branchScopeExpanding?: boolean;
  }
): void {
  if (params.isSelfTarget && params.roleChanged) {
    throw new AppError(400, 'CANNOT_SELF_DEMOTE_OR_DISABLE', 'You cannot change your own role.');
  }
  if (params.isSelfTarget && params.branchScopeExpanding) {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You cannot expand your own branch scope.');
  }

  const involvesOwner =
    params.targetRoleKey === 'merchant_owner' || params.nextRoleKey === 'merchant_owner';
  if (involvesOwner && actorAccess.roleKey !== 'merchant_owner') {
    throw new AppError(
      403,
      'ROLE_HIERARCHY_DENIED',
      'Only a merchant owner can assign or manage the merchant_owner role.'
    );
  }

  if (actorAccess.roleKey !== 'merchant_owner') {
    if (params.targetRolePermissions !== undefined) {
      const targetPerms = resolveEffectivePermissionsWithOpa(
        params.targetRolePermissions,
        params.targetRoleKey ?? undefined,
        { stripPlatform: true }
      );
      for (const perm of targetPerms) {
        if (!actorAccess.permissions.has(perm)) {
          throw new AppError(
            403,
            'ROLE_HIERARCHY_DENIED',
            'You cannot manage a member whose role holds permissions exceeding your own.'
          );
        }
      }
    }
    if (params.nextRolePermissions !== undefined) {
      const nextPerms = resolveEffectivePermissionsWithOpa(
        params.nextRolePermissions,
        params.nextRoleKey ?? undefined,
        { stripPlatform: true }
      );
      for (const perm of nextPerms) {
        if (!actorAccess.permissions.has(perm)) {
          throw new AppError(
            403,
            'ROLE_HIERARCHY_DENIED',
            'You cannot assign a role whose permissions exceed your own.'
          );
        }
      }
    }
  }
}

export async function assertValidBranchAssignments(
  db: AppDb,
  actorAccess: ResolvedMerchantAccess,
  branchScopeMode: BranchScopeMode,
  branchIds: readonly string[] | undefined
): Promise<void> {
  if (branchScopeMode === 'all_branches' && actorAccess.branchScopeMode === 'selected_branches') {
    throw new AppError(
      403,
      'BRANCH_ACCESS_DENIED',
      'Branch-scoped staff cannot assign merchant-wide branch access.'
    );
  }
  if (!branchIds || branchIds.length === 0) {
    return;
  }
  const uniqueBranchIds = Array.from(new Set(branchIds));
  const validRows = await db
    .select({ id: pickupLocations.id })
    .from(pickupLocations)
    .where(
      and(
        eq(pickupLocations.merchantId, actorAccess.merchantId),
        inArray(pickupLocations.id, uniqueBranchIds)
      )
    );
  if (validRows.length !== uniqueBranchIds.length) {
    throw new AppError(
      400,
      'INVALID_BRANCH_SCOPE',
      'One or more assigned branches do not belong to this merchant.'
    );
  }
  if (actorAccess.branchScopeMode === 'selected_branches') {
    const allowed = new Set(actorAccess.allowedBranchIds);
    for (const branchId of uniqueBranchIds) {
      if (!allowed.has(branchId)) {
        throw new AppError(
          403,
          'BRANCH_ACCESS_DENIED',
          'You cannot assign branches outside your own authorized scope.'
        );
      }
    }
  }
}

export async function assertActorCanManageMembershipScope(
  db: AppDb,
  actorAccess: ResolvedMerchantAccess,
  targetMembership: { id: string; branchScopeMode: string }
): Promise<void> {
  if (actorAccess.branchScopeMode === 'all_branches') {
    return;
  }
  if (targetMembership.branchScopeMode !== 'selected_branches') {
    throw new AppError(
      403,
      'BRANCH_ACCESS_DENIED',
      'Branch-scoped staff cannot manage merchant-wide members.'
    );
  }
  const scopes = await db
    .select({ branchId: membershipBranchScopes.branchId })
    .from(membershipBranchScopes)
    .where(eq(membershipBranchScopes.membershipId, targetMembership.id));
  const allowedSet = new Set(actorAccess.allowedBranchIds);
  if (!scopes.some((s) => allowedSet.has(s.branchId))) {
    throw new AppError(
      403,
      'BRANCH_ACCESS_DENIED',
      'Target staff member is outside your managed branches.'
    );
  }
}

export async function requireCoarseAccess(
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    module: PermissionCategoryKey | Domain1Permission;
    branchId?: string | null;
    allowApprovedMerchant?: boolean;
  }
): Promise<ScopedStaffAuthResult | null> {
  const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
    branchId: options.branchId,
    allowApprovedMerchant: options.allowApprovedMerchant
  });
  if (!scoped) return null;
  if (!hasCoarseAccess(scoped.access.permissions, options.module, scoped.access.roleKey ?? undefined)) {
    throw new AppError(
      403,
      'COARSE_MODULE_ACCESS_DENIED',
      `Your role lacks coarse module access for ${options.module}.`
    );
  }
  return scoped;
}

export async function requireFinePermission(
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    permission: Domain1Permission;
    branchId?: string | null;
    allowApprovedMerchant?: boolean;
  }
): Promise<ScopedStaffAuthResult | null> {
  const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
    permission: options.permission,
    branchId: options.branchId,
    allowApprovedMerchant: options.allowApprovedMerchant
  });
  if (!scoped) return null;
  if (!hasFinePermission(scoped.access.permissions, options.permission, scoped.access.roleKey ?? undefined)) {
    throw new AppError(
      403,
      'FINE_PERMISSION_DENIED',
      `Your role lacks fine-grained permission ${options.permission}.`
    );
  }
  return scoped;
}
