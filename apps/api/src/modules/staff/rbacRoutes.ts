import crypto from 'node:crypto';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DOMAIN1_PERMISSIONS,
  assignRoleMemberSchema,
  updateMerchantRoleSchema,
  upsertMerchantRoleSchema,
  type BranchScopeMode,
  type Domain1Permission,
  type MerchantRoleDto,
  type MerchantRoleMemberDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  membershipBranchScopes,
  merchantMemberships,
  merchantRoles
} from '../../db/platformTenancySchema.js';
import { authAccounts, authUsers } from '../../db/schema.js';
import {
  hashBetterAuthPassword,
  type BetterAuthInstance
} from '../../lib/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import {
  assertActorCanManageMembershipScope,
  assertCanManageRoleAssignment,
  assertValidBranchAssignments,
  requireScopedStaff
} from '../access/guard.js';
import {
  evaluateMerchantAccessWithOpa,
  evaluateRoleMutationWithOpa,
  getOpaEngineMetadata,
  inferLegacyStaffRoleWithOpa,
  resolveEffectivePermissionsWithOpa
} from '../access/opaEngine.js';
import { recordAuditLog } from '../audit/logger.js';
import { assertWithinStaffLimit } from '../entitlements/guard.js';

const evaluateOpaRoleSchema = z.object({
  roleId: z.string().uuid(),
  permission: z.enum(DOMAIN1_PERMISSIONS),
  branchScopeMode: z.enum(['all_branches', 'selected_branches']).default('all_branches'),
  allowedBranchIds: z.array(z.string().uuid()).default([]),
  branchId: z.string().uuid().nullable().optional()
});

const SYSTEM_ROLE_ORDER = new Map<string, number>([
  ['merchant_owner', 0],
  ['branch_manager', 1],
  ['cashier', 2],
  ['barista', 3],
  ['accountant', 4]
]);

function toSnakeRoleKey(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length >= 2 ? cleaned.slice(0, 60) : `role_${Date.now().toString(36)}`;
}

function normalizedPermSignature(perms: Iterable<string>, roleKey?: string): string {
  return Array.from(resolveEffectivePermissionsWithOpa(perms, roleKey, { stripPlatform: true }))
    .sort()
    .join('|');
}

async function listMerchantRoleDtos(
  db: AppDb,
  merchantId: string
): Promise<MerchantRoleDto[]> {
  const [roleRows, memberships] = await Promise.all([
    db
      .select()
      .from(merchantRoles)
      .where(eq(merchantRoles.merchantId, merchantId))
      .orderBy(asc(merchantRoles.name)),
    db
      .select()
      .from(merchantMemberships)
      .where(
        and(eq(merchantMemberships.merchantId, merchantId), eq(merchantMemberships.isActive, true))
      )
      .orderBy(asc(merchantMemberships.displayName))
  ]);

  const membershipIds = memberships.map((m) => m.id);
  const scopeRows =
    membershipIds.length > 0
      ? await db
          .select()
          .from(membershipBranchScopes)
          .where(inArray(membershipBranchScopes.membershipId, membershipIds))
      : [];

  const branchMap = new Map<string, string[]>();
  for (const s of scopeRows) {
    const list = branchMap.get(s.membershipId) ?? [];
    list.push(s.branchId);
    branchMap.set(s.membershipId, list);
  }

  const membersByRoleId = new Map<string, MerchantRoleMemberDto[]>();
  for (const m of memberships) {
    if (!m.roleId) continue;
    const memberDto: MerchantRoleMemberDto = {
      membershipId: m.id,
      userId: m.authUserId ?? null,
      displayName: m.displayName,
      email: m.email,
      branchScopeMode:
        m.branchScopeMode === 'selected_branches' ? 'selected_branches' : 'all_branches',
      branchIds: branchMap.get(m.id) ?? [],
      isActive: m.isActive,
      createdAt: m.createdAt.toISOString()
    };
    const arr = membersByRoleId.get(m.roleId) ?? [];
    arr.push(memberDto);
    membersByRoleId.set(m.roleId, arr);
  }

  const mapped: MerchantRoleDto[] = roleRows.map((r) => {
    const rawPerms = Array.isArray(r.permissionsJson) ? r.permissionsJson : [];
    const effective = Array.from(
      resolveEffectivePermissionsWithOpa(rawPerms, r.roleKey, { stripPlatform: true })
    );
    const members = membersByRoleId.get(r.id) ?? [];
    return {
      id: r.id,
      merchantId: r.merchantId,
      roleKey: r.roleKey,
      name: r.name,
      description: r.description ?? '',
      color: r.color || '#3B82F6',
      isSystem: r.isSystem,
      permissions: effective as Domain1Permission[],
      memberCount: members.length,
      members,
      createdAt: r.createdAt.toISOString()
    };
  });

  mapped.sort((a, b) => {
    const rankA = SYSTEM_ROLE_ORDER.get(a.roleKey) ?? 100;
    const rankB = SYSTEM_ROLE_ORDER.get(b.roleKey) ?? 100;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  return mapped;
}

async function getSingleMerchantRoleDto(
  db: AppDb,
  merchantId: string,
  roleId: string
): Promise<MerchantRoleDto | null> {
  const all = await listMerchantRoleDtos(db, merchantId);
  return all.find((r) => r.id === roleId) ?? null;
}

export function registerStaffRbacRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get('/api/staff/roles/opa-policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.roles.read', 'merchant.team.read', 'merchant.team.manage'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    return getOpaEngineMetadata(env);
  });

  fastify.post('/api/staff/roles/opa-evaluate', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.roles.read', 'merchant.roles.manage', 'merchant.team.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const body = parseBody(evaluateOpaRoleSchema, request.body);
    const [roleRow] = await db
      .select()
      .from(merchantRoles)
      .where(
        and(
          eq(merchantRoles.id, body.roleId),
          eq(merchantRoles.merchantId, scoped.merchant.merchantId)
        )
      )
      .limit(1);

    if (!roleRow) {
      throw notFound('ROLE_NOT_FOUND', 'Merchant role not found.');
    }

    const decision = await evaluateMerchantAccessWithOpa(
      {
        merchant: {
          status: scoped.merchant.status,
          allowApprovedMerchant: true
        },
        membership: {
          isActive: true,
          roleKey: roleRow.roleKey,
          grantedPermissions: Array.isArray(roleRow.permissionsJson)
            ? (roleRow.permissionsJson as string[])
            : [],
          branchScopeMode: body.branchScopeMode,
          allowedBranchIds: body.allowedBranchIds
        },
        requiredPermissions: [body.permission],
        checkBranch: body.branchId !== undefined && body.branchId !== null,
        branchId: body.branchId ?? null,
        stripPlatform: true
      },
      env
    );

    return {
      ...decision,
      engine: 'open-policy-agent' as const,
      mode: env.OPA_URL ? ('http' as const) : ('wasm' as const)
    };
  });

  fastify.get('/api/staff/roles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.roles.read', 'merchant.team.read', 'merchant.team.manage'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const roles = await listMerchantRoleDtos(db, scoped.merchant.merchantId);
    return { roles };
  });

  fastify.post('/api/staff/roles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.roles.manage',
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const body = parseBody(upsertMerchantRoleSchema, request.body);
    const nonPlatformPerms = Array.from(
      resolveEffectivePermissionsWithOpa(body.permissions, undefined, { stripPlatform: true })
    );
    assertCanManageRoleAssignment(scoped.access, {
      nextRoleKey: body.roleKey ?? null,
      nextRolePermissions: nonPlatformPerms,
      isSelfTarget: false
    });
    const createDecision = await evaluateRoleMutationWithOpa(
      {
        operation: 'create',
        effectivePermissionCount: nonPlatformPerms.length
      },
      env
    );
    if (!createDecision.allow) {
      throw badRequest(
        createDecision.denyCode ?? 'INVALID_PERMISSIONS',
        'At least one merchant permission is required.'
      );
    }

    const roleKey = body.roleKey ?? toSnakeRoleKey(body.name);
    const [existing] = await db
      .select({ id: merchantRoles.id })
      .from(merchantRoles)
      .where(
        and(
          eq(merchantRoles.merchantId, scoped.merchant.merchantId),
          eq(merchantRoles.roleKey, roleKey)
        )
      )
      .limit(1);

    if (existing) {
      throw conflict('ROLE_KEY_EXISTS', `A role with key "${roleKey}" already exists.`);
    }

    const [created] = await db
      .insert(merchantRoles)
      .values({
        merchantId: scoped.merchant.merchantId,
        roleKey,
        name: body.name,
        description: body.description ?? '',
        color: body.color ?? '#3B82F6',
        isSystem: false,
        permissionsJson: nonPlatformPerms
      })
      .returning();

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'merchant.role.created',
      targetType: 'merchant_role',
      targetId: created!.id,
      metadata: {
        roleKey,
        name: body.name,
        color: body.color,
        permissionCount: nonPlatformPerms.length
      }
    });

    const dto = await getSingleMerchantRoleDto(db, scoped.merchant.merchantId, created!.id);
    return reply.status(201).send({ role: dto });
  });

  fastify.patch<{ Params: { roleId: string } }>(
    '/api/staff/roles/:roleId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.roles.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const roleId = parseUuid(request.params.roleId, 'roleId');
      const body = parseBody(updateMerchantRoleSchema, request.body);

      const [existing] = await db
        .select()
        .from(merchantRoles)
        .where(
          and(
            eq(merchantRoles.id, roleId),
            eq(merchantRoles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!existing) {
        throw notFound('ROLE_NOT_FOUND', 'Merchant role not found.');
      }

      assertCanManageRoleAssignment(scoped.access, {
        targetRoleKey: existing.roleKey,
        targetRolePermissions: Array.isArray(existing.permissionsJson)
          ? existing.permissionsJson
          : [],
        isSelfTarget: false
      });

      let nextPermissions: string[] | undefined;
      if (body.permissions !== undefined) {
        const cleanPerms = Array.from(
          resolveEffectivePermissionsWithOpa(
            body.permissions,
            existing.isSystem ? existing.roleKey : undefined,
            { stripPlatform: true }
          )
        );
        assertCanManageRoleAssignment(scoped.access, {
          nextRoleKey: existing.roleKey,
          nextRolePermissions: cleanPerms,
          isSelfTarget: false
        });
        const existingSig = normalizedPermSignature(
          Array.isArray(existing.permissionsJson) ? existing.permissionsJson : [],
          existing.roleKey
        );
        const incomingSig = normalizedPermSignature(cleanPerms, existing.roleKey);
        const updateDecision = await evaluateRoleMutationWithOpa(
          {
            operation: 'update',
            isSystem: existing.isSystem,
            permissionsChanged: incomingSig !== existingSig,
            effectivePermissionCount: cleanPerms.length
          },
          env
        );
        if (!updateDecision.allow) {
          if (updateDecision.denyCode === 'SYSTEM_ROLE_IMMUTABLE') {
            throw badRequest(
              'SYSTEM_ROLE_IMMUTABLE',
              'System role permissions are fixed. Duplicate as a custom role to customize permissions.'
            );
          }
          throw badRequest(
            updateDecision.denyCode ?? 'INVALID_PERMISSIONS',
            'At least one merchant permission is required.'
          );
        }
        if (!existing.isSystem) {
          nextPermissions = cleanPerms;
        }
      }

      await db
        .update(merchantRoles)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.color !== undefined ? { color: body.color } : {}),
          ...(nextPermissions !== undefined ? { permissionsJson: nextPermissions } : {}),
          updatedAt: new Date()
        })
        .where(eq(merchantRoles.id, existing.id));

      // Keep auth_users.role synchronized for members holding this custom role
      if (nextPermissions !== undefined) {
        const memberRows = await db
          .select({ authUserId: merchantMemberships.authUserId })
          .from(merchantMemberships)
          .where(
            and(
              eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
              eq(merchantMemberships.roleId, existing.id),
              eq(merchantMemberships.isActive, true)
            )
          );
        const inferredRole = inferLegacyStaffRoleWithOpa(nextPermissions, existing.roleKey);
        const memberUserIds = memberRows
          .map((m) => m.authUserId)
          .filter((id): id is string => Boolean(id));
        if (memberUserIds.length > 0) {
          await db
            .update(authUsers)
            .set({ role: inferredRole, updatedAt: new Date() })
            .where(inArray(authUsers.id, memberUserIds));
        }
      }

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'merchant.role.updated',
        targetType: 'merchant_role',
        targetId: existing.id,
        metadata: {
          roleKey: existing.roleKey,
          isSystem: existing.isSystem,
          updatedPermissions: nextPermissions !== undefined
        }
      });

      const dto = await getSingleMerchantRoleDto(db, scoped.merchant.merchantId, existing.id);
      return { role: dto };
    }
  );

  fastify.delete<{ Params: { roleId: string } }>(
    '/api/staff/roles/:roleId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.roles.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const roleId = parseUuid(request.params.roleId, 'roleId');
      const [existing] = await db
        .select()
        .from(merchantRoles)
        .where(
          and(
            eq(merchantRoles.id, roleId),
            eq(merchantRoles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!existing) {
        throw notFound('ROLE_NOT_FOUND', 'Merchant role not found.');
      }

      const activeMembers = await db
        .select({ id: merchantMemberships.id })
        .from(merchantMemberships)
        .where(
          and(
            eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
            eq(merchantMemberships.roleId, existing.id),
            eq(merchantMemberships.isActive, true)
          )
        );

      const deleteDecision = await evaluateRoleMutationWithOpa(
        {
          operation: 'delete',
          isSystem: existing.isSystem,
          activeMemberCount: activeMembers.length
        },
        env
      );

      if (!deleteDecision.allow) {
        if (deleteDecision.denyCode === 'SYSTEM_ROLE_IMMUTABLE') {
          throw forbidden('SYSTEM_ROLE_IMMUTABLE', 'System roles cannot be deleted.');
        }
        throw conflict(
          deleteDecision.denyCode ?? 'ROLE_HAS_MEMBERS',
          'Remove or reassign all active members before deleting this role.'
        );
      }

      // Detach any inactive archived memberships off this role before deleting it
      await db.transaction(async (tx) => {
        await tx
          .update(merchantMemberships)
          .set({ roleId: null, updatedAt: new Date() })
          .where(
            and(
              eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
              eq(merchantMemberships.roleId, existing.id)
            )
          );
        await tx.delete(merchantRoles).where(eq(merchantRoles.id, existing.id));

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'merchant.role.deleted',
          targetType: 'merchant_role',
          targetId: existing.id,
          metadata: { roleKey: existing.roleKey, name: existing.name }
        });
      });

      return { ok: true };
    }
  );

  fastify.post<{ Params: { roleId: string } }>(
    '/api/staff/roles/:roleId/members',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.roles.manage', 'merchant.team.manage'],
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const roleId = parseUuid(request.params.roleId, 'roleId');
      const body = parseBody(assignRoleMemberSchema, request.body);

      const [targetRole] = await db
        .select()
        .from(merchantRoles)
        .where(
          and(
            eq(merchantRoles.id, roleId),
            eq(merchantRoles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!targetRole) {
        throw notFound('ROLE_NOT_FOUND', 'Merchant role not found.');
      }

      const rawPerms = Array.isArray(targetRole.permissionsJson) ? targetRole.permissionsJson : [];
      const legacyRole = inferLegacyStaffRoleWithOpa(rawPerms, targetRole.roleKey);
      const now = new Date();

      if (body.membershipId || body.userId) {
        const [existingMembership] = await db
          .select()
          .from(merchantMemberships)
          .where(
            and(
              eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
              body.membershipId
                ? eq(merchantMemberships.id, body.membershipId)
                : eq(merchantMemberships.authUserId, body.userId!)
            )
          )
          .limit(1);

        if (!existingMembership) {
          throw notFound('MEMBERSHIP_NOT_FOUND', 'Merchant team member not found.');
        }

        const isSelfTarget = existingMembership.authUserId === scoped.staff.staffUserId;
        if (!isSelfTarget) {
          await assertActorCanManageMembershipScope(db, scoped.access, existingMembership);
        }
        const [currentRole] = existingMembership.roleId
          ? await db
              .select()
              .from(merchantRoles)
              .where(eq(merchantRoles.id, existingMembership.roleId))
              .limit(1)
          : [undefined];

        assertCanManageRoleAssignment(scoped.access, {
          targetRoleKey: currentRole?.roleKey,
          targetRolePermissions: Array.isArray(currentRole?.permissionsJson)
            ? currentRole.permissionsJson
            : undefined,
          nextRoleKey: targetRole.roleKey,
          nextRolePermissions: rawPerms,
          isSelfTarget,
          roleChanged: existingMembership.roleId !== targetRole.id
        });

        const assignDecision = await evaluateRoleMutationWithOpa(
          {
            operation: 'assign_member',
            isSelfTarget: existingMembership.authUserId === scoped.staff.staffUserId,
            roleChanged: existingMembership.roleId !== targetRole.id,
            targetRoleKey: targetRole.roleKey
          },
          env
        );
        if (!assignDecision.allow) {
          throw badRequest(
            assignDecision.denyCode ?? 'CANNOT_SELF_DEMOTE_OR_DISABLE',
            'You cannot reassign your own active owner account to a non-owner role.'
          );
        }

        await db.transaction(async (tx) => {
          await tx
            .update(merchantMemberships)
            .set({ roleId: targetRole.id, isActive: true, updatedAt: now })
            .where(eq(merchantMemberships.id, existingMembership.id));

          if (existingMembership.authUserId) {
            await tx
              .update(authUsers)
              .set({ role: legacyRole, banned: false, banReason: null, updatedAt: now })
              .where(eq(authUsers.id, existingMembership.authUserId));
          }

          await recordAuditLog(tx as unknown as AppDb, {
            merchantId: scoped.merchant.merchantId,
            actorUserId: scoped.staff.staffUserId,
            actorType: 'merchant_staff',
            action: 'merchant.role.member_assigned',
            targetType: 'merchant_membership',
            targetId: existingMembership.id,
            metadata: { roleId: targetRole.id, roleKey: targetRole.roleKey }
          });
        });

        const dto = await getSingleMerchantRoleDto(db, scoped.merchant.merchantId, targetRole.id);
        return { role: dto, membershipId: existingMembership.id };
      }

      if (!body.email || !body.displayName || !body.password) {
        throw badRequest(
          'MEMBER_INPUT_REQUIRED',
          'Provide either an existing member or email, displayName, and password.'
        );
      }

      const branchScopeMode: BranchScopeMode = body.branchScopeMode ?? 'all_branches';
      assertCanManageRoleAssignment(scoped.access, {
        nextRoleKey: targetRole.roleKey,
        nextRolePermissions: rawPerms,
        isSelfTarget: false
      });
      await assertValidBranchAssignments(db, scoped.access, branchScopeMode, body.branchIds);

      const withinStaffLimit = await assertWithinStaffLimit(db, scoped.merchant.merchantId, reply);
      if (!withinStaffLimit) return;

      const [existingByEmail] = await db
        .select()
        .from(merchantMemberships)
        .where(
          and(
            eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
            eq(merchantMemberships.email, body.email)
          )
        )
        .limit(1);

      if (existingByEmail) {
        throw conflict(
          'EMAIL_TAKEN',
          'This email already has a membership for this merchant. Select them from the existing roster.'
        );
      }

      const [existingAuthUser] = await db
        .select()
        .from(authUsers)
        .where(eq(authUsers.email, body.email))
        .limit(1);
      if (existingAuthUser?.banned && scoped.access.roleKey !== 'merchant_owner') {
        throw forbidden(
          'ROLE_HIERARCHY_DENIED',
          'Only a merchant owner can reactivate a banned user account.'
        );
      }
      const passwordHash = await hashBetterAuthPassword(betterAuth, body.password);

      const createdMembership = await db.transaction(async (tx) => {
        let authUserId = existingAuthUser?.id;
        if (!authUserId) {
          authUserId = crypto.randomBytes(16).toString('hex');
          await tx.insert(authUsers).values({
            id: authUserId,
            email: body.email!,
            name: body.displayName!,
            role: legacyRole,
            emailVerified: true,
            banned: false,
            createdAt: now,
            updatedAt: now
          });
          await tx.insert(authAccounts).values({
            id: crypto.randomBytes(16).toString('hex'),
            accountId: authUserId,
            providerId: 'credential',
            userId: authUserId,
            password: passwordHash,
            createdAt: now,
            updatedAt: now
          });
        } else {
          await tx
            .update(authUsers)
            .set({ role: legacyRole, banned: false, banReason: null, updatedAt: now })
            .where(eq(authUsers.id, authUserId));
        }

        const [membership] = await tx
          .insert(merchantMemberships)
          .values({
            merchantId: scoped.merchant.merchantId,
            authUserId,
            email: body.email!,
            displayName: body.displayName!,
            roleId: targetRole.id,
            branchScopeMode,
            isActive: true,
            invitedByUserId: scoped.staff.staffUserId
          })
          .returning();

        if (branchScopeMode === 'selected_branches' && body.branchIds && body.branchIds.length > 0) {
          await tx.insert(membershipBranchScopes).values(
            body.branchIds.map((branchId) => ({
              membershipId: membership!.id,
              branchId
            }))
          );
        }

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'merchant.role.member_invited',
          targetType: 'merchant_membership',
          targetId: membership!.id,
          metadata: { email: body.email, roleId: targetRole.id, roleKey: targetRole.roleKey }
        });

        return membership!;
      });

      const dto = await getSingleMerchantRoleDto(db, scoped.merchant.merchantId, targetRole.id);
      return reply.status(201).send({ role: dto, membershipId: createdMembership.id });
    }
  );

  fastify.delete<{ Params: { roleId: string; membershipId: string } }>(
    '/api/staff/roles/:roleId/members/:membershipId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.roles.manage', 'merchant.team.manage'],
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const roleId = parseUuid(request.params.roleId, 'roleId');
      const membershipId = parseUuid(request.params.membershipId, 'membershipId');

      const [membership] = await db
        .select()
        .from(merchantMemberships)
        .where(
          and(
            eq(merchantMemberships.id, membershipId),
            eq(merchantMemberships.roleId, roleId),
            eq(merchantMemberships.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!membership) {
        throw notFound('MEMBERSHIP_NOT_FOUND', 'Role member not found.');
      }

      const [roleRow] = await db
        .select()
        .from(merchantRoles)
        .where(eq(merchantRoles.id, roleId))
        .limit(1);

      if (membership.authUserId !== scoped.staff.staffUserId) {
        await assertActorCanManageMembershipScope(db, scoped.access, membership);
      }
      assertCanManageRoleAssignment(scoped.access, {
        targetRoleKey: roleRow?.roleKey,
        targetRolePermissions: Array.isArray(roleRow?.permissionsJson)
          ? roleRow.permissionsJson
          : undefined,
        isSelfTarget: membership.authUserId === scoped.staff.staffUserId
      });

      let isLastActiveOwner = false;
      if (roleRow?.roleKey === 'merchant_owner') {
        const otherActiveOwners = await db
          .select({ id: merchantMemberships.id })
          .from(merchantMemberships)
          .where(
            and(
              eq(merchantMemberships.merchantId, scoped.merchant.merchantId),
              eq(merchantMemberships.roleId, roleId),
              eq(merchantMemberships.isActive, true),
              ne(merchantMemberships.id, membership.id)
            )
          );
        isLastActiveOwner = otherActiveOwners.length === 0;
      }

      const removeDecision = await evaluateRoleMutationWithOpa(
        {
          operation: 'remove_member',
          isSelfTarget: membership.authUserId === scoped.staff.staffUserId,
          targetRoleKey: roleRow?.roleKey ?? '',
          isLastActiveOwner
        },
        env
      );

      if (!removeDecision.allow) {
        if (removeDecision.denyCode === 'LAST_OWNER_REQUIRED') {
          throw conflict(
            'LAST_OWNER_REQUIRED',
            'At least one active merchant owner must remain assigned.'
          );
        }
        throw badRequest(
          removeDecision.denyCode ?? 'CANNOT_SELF_DEMOTE_OR_DISABLE',
          'You cannot remove your own membership from your current role.'
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .update(merchantMemberships)
          .set({ roleId: null, updatedAt: new Date() })
          .where(eq(merchantMemberships.id, membership.id));

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'merchant.role.member_removed',
          targetType: 'merchant_membership',
          targetId: membership.id,
          metadata: { roleId, email: membership.email }
        });
      });

      const dto = await getSingleMerchantRoleDto(db, scoped.merchant.merchantId, roleId);
      return { role: dto };
    }
  );
}

