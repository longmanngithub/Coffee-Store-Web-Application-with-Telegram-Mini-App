import * as opaWasmNamespace from '@open-policy-agent/opa-wasm';
import type { LoadedPolicy } from '@open-policy-agent/opa-wasm';

const resolveLoadPolicySync = (): typeof opaWasmNamespace.loadPolicySync => {
  const ns = opaWasmNamespace as unknown as {
    loadPolicySync?: typeof opaWasmNamespace.loadPolicySync;
    default?: { loadPolicySync?: typeof opaWasmNamespace.loadPolicySync };
  };
  const fn = typeof ns.loadPolicySync === 'function' ? ns.loadPolicySync : ns.default?.loadPolicySync;
  if (typeof fn !== 'function') {
    throw new Error('Unable to resolve loadPolicySync from @open-policy-agent/opa-wasm');
  }
  return fn;
};
import {
  ADMIN_TIER_PERMISSIONS,
  DOMAIN1_PERMISSIONS,
  MERCHANT_PERMISSION_CATALOG,
  PERMISSION_IMPLICATIONS,
  type BranchScopeMode,
  type Domain1Permission,
  type PlatformRole,
  type StaffRole
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { RBAC_POLICY_WASM_BASE64, RBAC_REGO_SOURCE } from './policies/rbacWasmBundle.js';

export type OpaEntrypoint =
  | 'coffee/rbac/decision'
  | 'coffee/rbac/platform_decision'
  | 'coffee/rbac/role_mutation_decision';

export interface OpaMerchantAccessInput {
  merchant?: {
    status: string;
    allowApprovedMerchant?: boolean;
  } | null;
  membership?: {
    isActive: boolean;
    roleKey: string;
    grantedPermissions: readonly string[];
    branchScopeMode: BranchScopeMode;
    allowedBranchIds: readonly string[];
  } | null;
  requiredPermissions?: readonly Domain1Permission[];
  checkBranch?: boolean;
  branchId?: string | null;
  stripPlatform?: boolean;
}

export interface OpaMerchantDecision {
  allow: boolean;
  denyCode:
    | 'MERCHANT_SUSPENDED'
    | 'MERCHANT_NOT_ACTIVE'
    | 'MERCHANT_MEMBERSHIP_REQUIRED'
    | 'PERMISSION_DENIED'
    | 'BRANCH_ACCESS_DENIED'
    | null;
  effectivePermissions: Domain1Permission[];
  legacyStaffRole: StaffRole;
  branchAllowed: boolean;
}

export interface OpaPlatformAccessInput {
  platformRole: PlatformRole | null;
  requiredPermission?: Domain1Permission | null;
}

export interface OpaPlatformDecision {
  allow: boolean;
  denyCode: 'PLATFORM_OPERATOR_REQUIRED' | 'PLATFORM_PERMISSION_DENIED' | null;
  effectivePermissions: Domain1Permission[];
}

export interface OpaRoleMutationInput {
  operation: 'create' | 'update' | 'delete' | 'assign_member' | 'remove_member';
  isSystem?: boolean;
  permissionsChanged?: boolean;
  effectivePermissionCount?: number;
  activeMemberCount?: number;
  isSelfTarget?: boolean;
  roleChanged?: boolean;
  targetRoleKey?: string;
  isLastActiveOwner?: boolean;
}

export interface OpaRoleMutationDecision {
  allow: boolean;
  denyCode:
    | 'SYSTEM_ROLE_IMMUTABLE'
    | 'INVALID_PERMISSIONS'
    | 'ROLE_HAS_MEMBERS'
    | 'CANNOT_SELF_DEMOTE_OR_DISABLE'
    | 'LAST_OWNER_REQUIRED'
    | null;
}

let cachedPolicy: LoadedPolicy | null = null;

export function getOpaPolicy(): LoadedPolicy {
  if (cachedPolicy) {
    return cachedPolicy;
  }
  const wasmBytes = Buffer.from(RBAC_POLICY_WASM_BASE64, 'base64');
  const policy = resolveLoadPolicySync()(wasmBytes);
  policy.setData({
    rbac_catalog: {
      all_permissions: [...DOMAIN1_PERMISSIONS],
      merchant_permissions: MERCHANT_PERMISSION_CATALOG.map((p) => p.key),
      implications: PERMISSION_IMPLICATIONS,
      admin_tier_permissions: [...ADMIN_TIER_PERMISSIONS]
    }
  });
  cachedPolicy = policy;
  return policy;
}

export function evaluateOpaWasmEntrypoint<T>(
  entrypoint: OpaEntrypoint,
  input: unknown
): T {
  const policy = getOpaPolicy();
  const resultSet = policy.evaluate(input, entrypoint) as Array<{ result?: T }> | undefined;
  const result = resultSet?.[0]?.result;
  if (result === undefined) {
    throw new AppError(
      500,
      'OPA_EVALUATION_UNDEFINED',
      `OPA WASM entrypoint "${entrypoint}" produced an undefined result.`
    );
  }
  return result;
}

async function evaluateWithHttpOrWasm<T>(
  entrypoint: OpaEntrypoint,
  input: unknown,
  env?: Pick<AppEnv, 'OPA_URL' | 'OPA_POLICY_PATH'>
): Promise<T> {
  if (!env?.OPA_URL) {
    return evaluateOpaWasmEntrypoint<T>(entrypoint, input);
  }

  const ruleSuffix = entrypoint.split('/').pop()!;
  const baseUrl = env.OPA_URL.replace(/\/+$/, '');
  const policyPath = `/${(env.OPA_POLICY_PATH || '/v1/data/coffee/rbac').replace(/^\/+|\/+$/g, '')}`;
  const url = `${baseUrl}${policyPath}/${ruleSuffix}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(3_000)
  });

  if (!response.ok) {
    throw new AppError(
      502,
      'OPA_EVALUATION_FAILED',
      `External OPA server returned HTTP ${response.status} for ${entrypoint}.`
    );
  }

  const payload = (await response.json()) as { result?: T };
  if (payload.result === undefined) {
    throw new AppError(
      502,
      'OPA_EVALUATION_FAILED',
      `External OPA server returned an undefined result for ${entrypoint}.`
    );
  }
  return payload.result;
}

export function resolveEffectivePermissionsWithOpa(
  granted: Iterable<string> | null | undefined,
  roleKey?: string,
  options?: { stripPlatform?: boolean }
): Set<Domain1Permission> {
  const decision = evaluateOpaWasmEntrypoint<OpaMerchantDecision>('coffee/rbac/decision', {
    merchant: null,
    membership: {
      isActive: true,
      roleKey: roleKey ?? '',
      grantedPermissions: granted ? Array.from(granted) : [],
      branchScopeMode: 'all_branches' as BranchScopeMode,
      allowedBranchIds: []
    },
    requiredPermissions: [],
    checkBranch: false,
    stripPlatform: options?.stripPlatform ?? false
  });
  return new Set<Domain1Permission>(decision.effectivePermissions);
}

export function inferLegacyStaffRoleWithOpa(
  granted: Iterable<string> | null | undefined,
  roleKey?: string
): StaffRole {
  const decision = evaluateOpaWasmEntrypoint<OpaMerchantDecision>('coffee/rbac/decision', {
    merchant: null,
    membership: {
      isActive: true,
      roleKey: roleKey ?? '',
      grantedPermissions: granted ? Array.from(granted) : [],
      branchScopeMode: 'all_branches' as BranchScopeMode,
      allowedBranchIds: []
    },
    requiredPermissions: [],
    checkBranch: false,
    stripPlatform: false
  });
  return decision.legacyStaffRole;
}

export async function evaluateMerchantAccessWithOpa(
  input: OpaMerchantAccessInput,
  env?: Pick<AppEnv, 'OPA_URL' | 'OPA_POLICY_PATH'>
): Promise<OpaMerchantDecision> {
  return evaluateWithHttpOrWasm<OpaMerchantDecision>('coffee/rbac/decision', input, env);
}

export async function evaluatePlatformAccessWithOpa(
  input: OpaPlatformAccessInput,
  env?: Pick<AppEnv, 'OPA_URL' | 'OPA_POLICY_PATH'>
): Promise<OpaPlatformDecision> {
  return evaluateWithHttpOrWasm<OpaPlatformDecision>('coffee/rbac/platform_decision', input, env);
}

export async function evaluateRoleMutationWithOpa(
  input: OpaRoleMutationInput,
  env?: Pick<AppEnv, 'OPA_URL' | 'OPA_POLICY_PATH'>
): Promise<OpaRoleMutationDecision> {
  return evaluateWithHttpOrWasm<OpaRoleMutationDecision>(
    'coffee/rbac/role_mutation_decision',
    input,
    env
  );
}

export function getOpaEngineMetadata(env?: Pick<AppEnv, 'OPA_URL' | 'OPA_POLICY_PATH'>) {
  return {
    engine: 'open-policy-agent' as const,
    mode: env?.OPA_URL ? ('http' as const) : ('wasm' as const),
    opaUrlConfigured: Boolean(env?.OPA_URL),
    package: 'coffee.rbac',
    policyPath: env?.OPA_POLICY_PATH || '/v1/data/coffee/rbac',
    entrypoints: [
      'coffee/rbac/decision',
      'coffee/rbac/platform_decision',
      'coffee/rbac/role_mutation_decision'
    ] as const,
    regoSource: RBAC_REGO_SOURCE
  };
}
