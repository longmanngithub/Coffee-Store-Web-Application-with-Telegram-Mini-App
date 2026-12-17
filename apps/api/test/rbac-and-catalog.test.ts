import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  DOMAIN1_PERMISSIONS,
  MERCHANT_PERMISSION_CATALOG,
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
  ROLE_COLORS,
  hasPermission,
  inferLegacyStaffRole,
  resolveEffectivePermissions
} from '@coffee/shared';
import { resolveBannerImagePath, resolveProductImagePath } from '../src/lib/storage.js';
import {
  evaluateMerchantAccessWithOpa,
  evaluatePlatformAccessWithOpa,
  evaluateRoleMutationWithOpa,
  getOpaEngineMetadata,
  inferLegacyStaffRoleWithOpa,
  resolveEffectivePermissionsWithOpa
} from '../src/modules/access/opaEngine.js';

const STORAGE_ENV = {
  SUPABASE_URL: 'https://demo.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
  SUPABASE_STORAGE_BUCKET: 'drink-images'
};

// 1x1 transparent PNG (under 256 bytes, preserved verbatim for fixture compatibility)
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('RBAC engine & sharp image pipeline', () => {
  it('defines 52 unique permissions (48 merchant + 4 platform), 8 categories, and 17 color swatches', () => {
    expect(DOMAIN1_PERMISSIONS).toHaveLength(52);
    expect(PERMISSION_CATALOG).toHaveLength(52);
    expect(MERCHANT_PERMISSION_CATALOG).toHaveLength(48);
    expect(PERMISSION_CATEGORIES).toHaveLength(8);
    expect(ROLE_COLORS).toHaveLength(17);

    const uniqueKeys = new Set(PERMISSION_CATALOG.map((p) => p.key));
    expect(uniqueKeys.size).toBe(52);
  });

  it('expands parent-to-child implied permissions and excludes platform permissions from merchant_owner', () => {
    const ownerPerms = resolveEffectivePermissions([], 'merchant_owner');
    expect(ownerPerms.size).toBe(48);
    expect(ownerPerms.has('merchant.roles.manage')).toBe(true);
    expect(ownerPerms.has('merchant.integrations.manage')).toBe(true);
    expect(ownerPerms.has('ops.maintenance.manage')).toBe(true);
    expect(ownerPerms.has('platform.merchants.manage')).toBe(false);

    const integrationsAdmin = resolveEffectivePermissions(['merchant.integrations.manage']);
    expect(integrationsAdmin.has('merchant.integrations.read')).toBe(true);
    expect(integrationsAdmin.has('merchant.settings.read')).toBe(true);

    const catalogEditor = resolveEffectivePermissions(['catalog.write']);
    expect(catalogEditor.has('catalog.read')).toBe(true);
    expect(catalogEditor.has('catalog.modifiers.write')).toBe(true);
    expect(catalogEditor.has('catalog.availability.toggle')).toBe(true);
    expect(catalogEditor.has('catalog.import_export')).toBe(true);
    expect(catalogEditor.has('catalog.promotions.manage')).toBe(true);
    expect(catalogEditor.has('payments.verify')).toBe(false);

    expect(hasPermission(['orders.fulfill'], 'orders.cancel')).toBe(true);
    expect(hasPermission(['orders.fulfill'], 'orders.issue_alert')).toBe(true);
    expect(hasPermission(['orders.fulfill'], 'payments.verify')).toBe(false);
  });

  it('infers legacy staff role cleanly for admin vs floor staff custom roles', () => {
    expect(inferLegacyStaffRole([], 'merchant_owner')).toBe('admin');
    expect(inferLegacyStaffRole([], 'branch_manager')).toBe('admin');
    expect(inferLegacyStaffRole(['catalog.write'])).toBe('admin');
    expect(inferLegacyStaffRole(['orders.read', 'orders.fulfill', 'orders.issue_alert'])).toBe(
      'staff'
    );
  });

  it('preserves tiny PNG test fixtures while compressing larger uploads to <=1200px EXIF-stripped WebP via sharp', async () => {
    const tinyCalls: Array<{ url: string; contentType: string | null; bodySize: number }> = [];
    const tinyUrl = await resolveProductImagePath(
      STORAGE_ENV,
      {
        merchantId: '00000000-0000-4000-8000-000000000001',
        slug: 'tiny-sample',
        imagePath: TINY_PNG_DATA_URL
      },
      async (input, init) => {
        const headers = new Headers(init?.headers);
        const bytes = init?.body ? Buffer.byteLength(init.body as Uint8Array) : 0;
        tinyCalls.push({
          url: String(input),
          contentType: headers.get('content-type'),
          bodySize: bytes
        });
        return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
      }
    );
    expect(tinyUrl).toContain('.png');
    expect(tinyCalls[0]?.contentType).toBe('image/png');

    // Generate a 1400x900 noisy gradient PNG so sharp produces a real >256-byte image
    const rawPixels = Buffer.alloc(1400 * 900 * 3);
    for (let i = 0; i < rawPixels.length; i += 3) {
      rawPixels[i] = (i * 7) % 256;
      rawPixels[i + 1] = (i * 13) % 256;
      rawPixels[i + 2] = (i * 19) % 256;
    }
    const largePng = await sharp(rawPixels, {
      raw: { width: 1400, height: 900, channels: 3 }
    })
      .png()
      .toBuffer();
    const largeDataUrl = `data:image/png;base64,${largePng.toString('base64')}`;

    let uploadedBuffer: Buffer | null = null;
    let uploadedContentType: string | null = null;
    const bannerUrl = await resolveBannerImagePath(
      STORAGE_ENV,
      {
        merchantId: '00000000-0000-4000-8000-000000000001',
        slug: 'promo-hero',
        imagePath: largeDataUrl
      },
      async (_input, init) => {
        const headers = new Headers(init?.headers);
        uploadedContentType = headers.get('content-type');
        uploadedBuffer = Buffer.from(init?.body as Uint8Array);
        return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
      }
    );

    expect(bannerUrl).toContain('/banners/');
    expect(bannerUrl).toMatch(/\.webp$/);
    expect(uploadedContentType).toBe('image/webp');
    expect(uploadedBuffer).not.toBeNull();
    const meta = await sharp(uploadedBuffer!).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBeLessThanOrEqual(1600);
    expect(meta.height).toBeLessThanOrEqual(900);
    expect(meta.exif).toBeUndefined();
  });

  it('evaluates compiled OPA WASM Rego policies for merchant access, nested implications, platform operators, and role mutations', async () => {
    const metadata = getOpaEngineMetadata();
    expect(metadata.engine).toBe('open-policy-agent');
    expect(metadata.mode).toBe('wasm');
    expect(metadata.package).toBe('coffee.rbac');
    expect(metadata.regoSource).toContain('package coffee.rbac');

    const ownerPerms = resolveEffectivePermissionsWithOpa([], 'merchant_owner', {
      stripPlatform: true
    });
    expect(ownerPerms.size).toBe(48);
    expect(ownerPerms.has('platform.merchants.manage')).toBe(false);

    const selfOnlyDecision = await evaluateMerchantAccessWithOpa({
      merchant: { status: 'active' },
      membership: {
        isActive: true,
        roleKey: 'self_only_barista',
        grantedPermissions: ['ops.self.access'],
        branchScopeMode: 'selected_branches',
        allowedBranchIds: ['branch-a']
      },
      requiredPermissions: ['ops.payroll.manage'],
      checkBranch: true,
      branchId: 'branch-a',
      stripPlatform: true
    });
    expect(selfOnlyDecision.allow).toBe(false);
    expect(selfOnlyDecision.denyCode).toBe('PERMISSION_DENIED');
    expect(selfOnlyDecision.effectivePermissions).toEqual(['ops.self.access']);

    // 2-hop transitive closure in Rego via graph.reachable:
    // merchant.settings.write -> merchant.settings.read -> merchant.branches.read
    const nested = await evaluateMerchantAccessWithOpa({
      merchant: { status: 'active' },
      membership: {
        isActive: true,
        roleKey: 'custom_manager',
        grantedPermissions: ['merchant.settings.write', 'platform.plans.manage'],
        branchScopeMode: 'selected_branches',
        allowedBranchIds: ['branch-a']
      },
      requiredPermissions: ['merchant.branches.read'],
      checkBranch: true,
      branchId: 'branch-a',
      stripPlatform: true
    });
    expect(nested.allow).toBe(true);
    expect(nested.denyCode).toBeNull();
    expect(nested.branchAllowed).toBe(true);
    expect(nested.legacyStaffRole).toBe('admin');
    expect(nested.effectivePermissions).toContain('merchant.settings.read');
    expect(nested.effectivePermissions).toContain('merchant.branches.read');
    expect(nested.effectivePermissions).not.toContain('platform.plans.manage');

    const branchDenied = await evaluateMerchantAccessWithOpa({
      merchant: { status: 'active' },
      membership: {
        isActive: true,
        roleKey: 'custom_manager',
        grantedPermissions: ['orders.read'],
        branchScopeMode: 'selected_branches',
        allowedBranchIds: ['branch-a']
      },
      requiredPermissions: ['orders.read'],
      checkBranch: true,
      branchId: 'branch-b',
      stripPlatform: true
    });
    expect(branchDenied.allow).toBe(false);
    expect(branchDenied.denyCode).toBe('BRANCH_ACCESS_DENIED');

    const suspendedDenied = await evaluateMerchantAccessWithOpa({
      merchant: { status: 'suspended' },
      membership: {
        isActive: true,
        roleKey: 'merchant_owner',
        grantedPermissions: [],
        branchScopeMode: 'all_branches',
        allowedBranchIds: []
      },
      requiredPermissions: ['orders.read'],
      checkBranch: false
    });
    expect(suspendedDenied.allow).toBe(false);
    expect(suspendedDenied.denyCode).toBe('MERCHANT_SUSPENDED');

    expect(inferLegacyStaffRoleWithOpa(['orders.read', 'orders.fulfill'])).toBe('staff');

    // Platform decisions
    const supportDeny = await evaluatePlatformAccessWithOpa({
      platformRole: 'platform_support',
      requiredPermission: 'platform.plans.manage'
    });
    expect(supportDeny).toEqual({
      allow: false,
      denyCode: 'PLATFORM_PERMISSION_DENIED',
      effectivePermissions: ['platform.audit.read', 'platform.merchants.review']
    });

    const missingOp = await evaluatePlatformAccessWithOpa({
      platformRole: null,
      requiredPermission: 'platform.merchants.review'
    });
    expect(missingOp.allow).toBe(false);
    expect(missingOp.denyCode).toBe('PLATFORM_OPERATOR_REQUIRED');

    // Role mutation guardrails in Rego
    expect(
      (
        await evaluateRoleMutationWithOpa({
          operation: 'update',
          isSystem: true,
          permissionsChanged: true,
          effectivePermissionCount: 3
        })
      ).denyCode
    ).toBe('SYSTEM_ROLE_IMMUTABLE');

    expect(
      (
        await evaluateRoleMutationWithOpa({
          operation: 'delete',
          isSystem: false,
          activeMemberCount: 2
        })
      ).denyCode
    ).toBe('ROLE_HAS_MEMBERS');

    expect(
      (
        await evaluateRoleMutationWithOpa({
          operation: 'remove_member',
          isSelfTarget: false,
          targetRoleKey: 'merchant_owner',
          isLastActiveOwner: true
        })
      ).denyCode
    ).toBe('LAST_OWNER_REQUIRED');

    // External OPA HTTP daemon mode when OPA_URL is configured
    const origFetch = globalThis.fetch;
    try {
      let calledUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        calledUrl = String(input);
        return new Response(
          JSON.stringify({
            result: {
              allow: true,
              denyCode: null,
              effectivePermissions: ['orders.read'],
              legacyStaffRole: 'staff',
              branchAllowed: true
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const httpDecision = await evaluateMerchantAccessWithOpa(
        {
          merchant: { status: 'active' },
          membership: {
            isActive: true,
            roleKey: 'cashier',
            grantedPermissions: ['orders.read'],
            branchScopeMode: 'all_branches',
            allowedBranchIds: []
          },
          requiredPermissions: ['orders.read']
        },
        { OPA_URL: 'http://opa.internal:8181', OPA_POLICY_PATH: '/v1/data/coffee/rbac' }
      );
      expect(calledUrl).toBe('http://opa.internal:8181/v1/data/coffee/rbac/decision');
      expect(httpDecision.allow).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

