import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignPassPurchaseBranchSchema,
  claimStampRewardSchema,
  createPassPurchaseSchema,
  loyaltyRedemptionPreviewSchema,
  refundPassPurchaseSchema,
  staffLoyaltyAdjustmentSchema,
  updateLoyaltyConfigSchema,
  upsertLoyaltyTierSchema,
  upsertPassPlanSchema,
  verifyPassPurchaseSchema,
  type CustomerPassPurchaseDto,
  type LoyaltyRedemptionPreviewDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  customerPassPurchases,
  customerPasses,
  loyaltyLedgerEntries,
  loyaltyProgramConfigs,
  loyaltyTiers,
  passPlans,
  passRedemptions
} from '../../db/loyaltyPassesSchema.js';
import { posCashMovements } from '../../db/operationsPosSchema.js';
import {
  cartItemOptions,
  cartItems,
  carts,
  customers,
  orders,
  pickupLocations
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import {
  canAccessBranch,
  requireScopedStaff,
  type ResolvedMerchantAccess
} from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  validateAndAllocateCartBundleInstances,
  type CartBundleComponentCheckInput
} from '../cart/routes.js';
import {
  loadMerchantPricingContext,
  loadPickupLocationById,
  loadProductDetailBySlugOrId
} from '../catalog/queries.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import {
  applyStaffLoyaltyAdjustment,
  assignPassPurchaseBranch,
  claimStampReward,
  createCustomerPassPurchase,
  ensureDefaultLoyaltyTiers,
  evaluateLoyaltyAndPassPreview,
  getOrCreateLoyaltyConfig,
  isLoyaltyPolicyLiveBlocked,
  loadCustomerLoyaltySummary,
  refundPassPurchaseByStaff,
  serializeCustomerPassPurchase,
  serializeLoyaltyConfig,
  serializeLoyaltyTier,
  serializePassPlan,
  verifyAndGrantPassPurchase,
  type PreviewCartLineInput
} from './service.js';

export function canReviewBranchlessPassPurchases(access: ResolvedMerchantAccess): boolean {
  if (access.branchScopeMode !== 'all_branches') {
    return false;
  }
  return (
    access.permissions.has('payments.verify') ||
    access.permissions.has('payments.correct') ||
    access.permissions.has('merchant.branches.manage') ||
    access.permissions.has('merchant.settings.write')
  );
}

function canViewScopedBranchRecord(
  access: ResolvedMerchantAccess,
  recordBranchId: string | null
): boolean {
  if (recordBranchId === null) {
    return canReviewBranchlessPassPurchases(access);
  }
  return canAccessBranch(access, recordBranchId);
}

export function registerDomain5LoyaltyRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  // ---------------------------------------------------------------------------
  // Customer Endpoints (Web + Telegram Shared Source of Truth)
  // ---------------------------------------------------------------------------
  fastify.get('/api/loyalty/me', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    return loadCustomerLoyaltySummary(db, merchant.merchantId, auth.customerId, {
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
    });
  });

  fastify.get('/api/loyalty/plans', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const config = await getOrCreateLoyaltyConfig(db, merchant.merchantId);
    const liveGateBlocked = isLoyaltyPolicyLiveBlocked(config, env.ALLOW_STAGING_LOYALTY_RULES);
    if (liveGateBlocked) {
      return {
        config,
        plans: [],
        offersAvailable: false,
        liveGateBlocked: true
      };
    }
    const rows = await db
      .select()
      .from(passPlans)
      .where(and(eq(passPlans.merchantId, merchant.merchantId), eq(passPlans.isActive, true)))
      .orderBy(asc(passPlans.priceCents), asc(passPlans.name));
    return {
      config,
      plans: rows.map(serializePassPlan),
      offersAvailable: true,
      liveGateBlocked: false
    };
  });

  fastify.post('/api/loyalty/pass-purchases', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const rawBody = request.body as Record<string, unknown> | null | undefined;
    if (
      rawBody &&
      (rawBody.paymentMethod === 'stripe' ||
        rawBody.paymentClassification === 'simulated_sandbox' ||
        rawBody.provider === 'stripe')
    ) {
      throw conflict(
        'ENTITLEMENT_REQUIRES_VERIFIED_REAL_PAYMENT',
        'Stripe Sandbox payments cannot purchase prepaid passes or memberships. Use Cash or External KHQR verified by staff.'
      );
    }
    const body = parseBody(createPassPurchaseSchema, request.body);
    const purchase = await createCustomerPassPurchase(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      planId: body.planId,
      branchId: body.branchId ?? null,
      renewedFromPassId: body.renewedFromPassId ?? null,
      paymentMethod: body.paymentMethod,
      externalReference: body.externalReference ?? null,
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
    });
    return reply.status(201).send({ purchase });
  });

  fastify.post('/api/loyalty/stamps/claim', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(claimStampRewardSchema, request.body ?? {});
    const result = await claimStampReward(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      idempotencyKey: body.idempotencyKey,
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
    });
    return reply.status(result.idempotentReplay ? 200 : 201).send(result);
  });

  fastify.post('/api/loyalty/redemption-preview', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(loyaltyRedemptionPreviewSchema, request.body ?? {});

    const [cart] = await db
      .select({ id: carts.id })
      .from(carts)
      .where(and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, auth.customerId)))
      .limit(1);

    if (!cart) {
      const empty: LoyaltyRedemptionPreviewDto = {
        passId: null,
        passName: null,
        passDrinksRequested: 0,
        passDrinksCovered: 0,
        eligibleItemCount: 0,
        passCoveredCents: 0,
        modifierAndSizeUpgradeCents: 0,
        redeemedPoints: 0,
        loyaltyDiscountCents: 0,
        originalTotalCents: 0,
        netTotalCents: 0,
        requiresRealPaymentVerification: false,
        passOnlyZeroSale: false,
        warnings: [],
        lineBreakdowns: []
      };
      return { preview: empty };
    }

    const itemRows = await db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id))
      .orderBy(asc(cartItems.createdAt));

    if (itemRows.length === 0) {
      const empty: LoyaltyRedemptionPreviewDto = {
        passId: null,
        passName: null,
        passDrinksRequested: 0,
        passDrinksCovered: 0,
        eligibleItemCount: 0,
        passCoveredCents: 0,
        modifierAndSizeUpgradeCents: 0,
        redeemedPoints: 0,
        loyaltyDiscountCents: 0,
        originalTotalCents: 0,
        netTotalCents: 0,
        requiresRealPaymentVerification: false,
        passOnlyZeroSale: false,
        warnings: [],
        lineBreakdowns: []
      };
      return { preview: empty };
    }

    const optRows = await db
      .select()
      .from(cartItemOptions)
      .where(inArray(cartItemOptions.cartItemId, itemRows.map((i) => i.id)));
    const optsByItemId = new Map<string, Array<{ optionValueId: string; quantity: number }>>();
    for (const o of optRows) {
      const arr = optsByItemId.get(o.cartItemId) ?? [];
      arr.push({ optionValueId: o.optionValueId, quantity: o.quantity });
      optsByItemId.set(o.cartItemId, arr);
    }

    const previewLines: PreviewCartLineInput[] = [];
    const bundleInputs: CartBundleComponentCheckInput[] = [];
    const lineMetaByCartId = new Map<
      string,
      { entry: PreviewCartLineInput; item: (typeof itemRows)[number]; modifierPerUnit: number }
    >();

    for (const item of itemRows) {
      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: merchant.merchantId,
        id: item.productId,
        branchId: body.branchId
      });
      if (!loaded) continue;
      const itemOpts = optsByItemId.get(item.id) ?? [];
      const optQty: Record<string, number> = {};
      for (const o of itemOpts) optQty[o.optionValueId] = o.quantity;
      const pricing = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: itemOpts.map((o) => o.optionValueId),
        optionQuantities: optQty,
        quantity: item.quantity
      });
      const baseUnitPriceCents = loaded.priceable.basePriceCents;
      const modifierPerUnit = Math.max(0, pricing.unitTotalCents - baseUnitPriceCents);

      if (item.bundleId) {
        bundleInputs.push({
          cartItemId: item.id,
          productId: loaded.detail.id,
          productName: loaded.detail.name,
          rawBaseUnitPriceCents: baseUnitPriceCents,
          modifierTotalCents: modifierPerUnit,
          optionCount: itemOpts.length,
          selectedOptionValueIds: itemOpts.map((o) => o.optionValueId),
          optionQuantities: optQty,
          quantity: item.quantity,
          bundleId: item.bundleId,
          bundleInstanceKey: item.bundleInstanceKey,
          bundleNameSnapshot: item.bundleNameSnapshot,
          bundleSlotNameSnapshot: item.bundleSlotNameSnapshot,
          storedAllocatedUnitPriceCents: item.allocatedUnitPriceCents
        });
      }

      const lineEntry: PreviewCartLineInput = {
        productId: loaded.detail.id,
        productName: loaded.detail.name,
        categorySlug: loaded.detail.categorySlug,
        quantity: item.quantity,
        baseUnitPriceCents,
        unitTotalPriceCents: pricing.unitTotalCents,
        lineTotalCents: pricing.lineTotalCents
      };
      previewLines.push(lineEntry);
      lineMetaByCartId.set(item.id, { entry: lineEntry, item, modifierPerUnit });
    }

    if (bundleInputs.length > 0) {
      const selectedBranch = body.branchId
        ? await loadPickupLocationById(db, body.branchId, merchant.merchantId)
        : null;
      const bundleValidation = await validateAndAllocateCartBundleInstances(db, {
        merchantId: merchant.merchantId,
        branch: selectedBranch
          ? { id: selectedBranch.id, name: selectedBranch.name, isOpen: selectedBranch.isOpen }
          : null,
        components: bundleInputs
      });
      for (const { entry, item, modifierPerUnit } of lineMetaByCartId.values()) {
        if (!item.bundleId) continue;
        const bKey = item.bundleInstanceKey ?? `legacy_${item.id}`;
        const bRes = bundleValidation.get(bKey);
        const allocBase = bRes?.allocatedBaseUnitByItemId.get(item.id);
        if (allocBase !== undefined) {
          entry.baseUnitPriceCents = allocBase;
          entry.unitTotalPriceCents = allocBase + modifierPerUnit;
          entry.lineTotalCents = entry.unitTotalPriceCents * item.quantity;
        }
      }
    }

    const pricingCtx = await loadMerchantPricingContext(db, merchant.merchantId);
    const itemsTotalCents = previewLines.reduce((s, l) => s + l.lineTotalCents, 0);
    // Keep fee/tax-inclusive estimate for preview
    const estimatedService = Math.round((itemsTotalCents * pricingCtx.policy.serviceChargeBps) / 10000);
    const originalTotalCents = itemsTotalCents + estimatedService;

    const preview = await evaluateLoyaltyAndPassPreview(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      branchId: body.branchId ?? null,
      passId: body.passId,
      passDrinksToRedeem: body.passDrinksToRedeem,
      redeemPoints: body.redeemPoints,
      lines: previewLines,
      originalTotalCents,
      strictForCheckout: false,
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
    });

    return { preview };
  });

  // ---------------------------------------------------------------------------
  // Staff & Admin Endpoints (Program Rules, Tiers, Pass Plans, Verification, Adjustments)
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/loyalty/config', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'payments.read', 'orders.read']
    });
    if (!scoped) return;
    const config = await getOrCreateLoyaltyConfig(db, scoped.merchant.merchantId);
    return { config };
  });

  fastify.patch('/api/staff/loyalty/config', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.settings.write', 'catalog.write', 'payments.correct']
    });
    if (!scoped) return;
    const body = parseBody(updateLoyaltyConfigSchema, request.body);
    const merchantId = scoped.merchant.merchantId;
    await getOrCreateLoyaltyConfig(db, merchantId);
    const now = new Date();

    const [updated] = await db
      .update(loyaltyProgramConfigs)
      .set({
        ...(body.isEnabled !== undefined ? { isEnabled: body.isEnabled } : {}),
        ...(body.policyApprovalStatus !== undefined
          ? { policyApprovalStatus: body.policyApprovalStatus }
          : {}),
        ...(body.pointsPerDollar !== undefined ? { pointsPerDollar: body.pointsPerDollar } : {}),
        ...(body.stampsPerEligibleDrink !== undefined
          ? { stampsPerEligibleDrink: body.stampsPerEligibleDrink }
          : {}),
        ...(body.stampsForReward !== undefined ? { stampsForReward: body.stampsForReward } : {}),
        ...(body.pointValueCents !== undefined ? { pointValueCents: body.pointValueCents } : {}),
        ...(body.minRedeemPoints !== undefined ? { minRedeemPoints: body.minRedeemPoints } : {}),
        ...(body.maxRedeemPctBps !== undefined ? { maxRedeemPctBps: body.maxRedeemPctBps } : {}),
        ...(body.pointsExpiryDays !== undefined ? { pointsExpiryDays: body.pointsExpiryDays } : {}),
        ...(body.earnMilestone !== undefined ? { earnMilestone: body.earnMilestone } : {}),
        ...(body.passFinalizeMilestone !== undefined
          ? { passFinalizeMilestone: body.passFinalizeMilestone }
          : {}),
        ...(body.noShowPolicy !== undefined ? { noShowPolicy: body.noShowPolicy } : {}),
        ...(body.allowPassCarryover !== undefined
          ? { allowPassCarryover: body.allowPassCarryover }
          : {}),
        ...(body.maxCarryoverDrinks !== undefined
          ? { maxCarryoverDrinks: body.maxCarryoverDrinks }
          : {}),
        ...(body.alreadyRedeemedPassRefundPolicy !== undefined
          ? { alreadyRedeemedPassRefundPolicy: body.alreadyRedeemedPassRefundPolicy }
          : {}),
        ...(body.eligibleCategorySlugs !== undefined
          ? { eligibleCategorySlugsJson: body.eligibleCategorySlugs }
          : {}),
        ...(body.eligibleBranchIds !== undefined
          ? { eligibleBranchIdsJson: body.eligibleBranchIds }
          : {}),
        ...(body.stampRewardType !== undefined ? { stampRewardType: body.stampRewardType } : {}),
        ...(body.stampRewardLabel !== undefined ? { stampRewardLabel: body.stampRewardLabel } : {}),
        ...(body.stampRewardLabelKh !== undefined ? { stampRewardLabelKh: body.stampRewardLabelKh } : {}),
        ...(body.stampRewardCapCents !== undefined ? { stampRewardCapCents: body.stampRewardCapCents } : {}),
        ...(body.stampRewardValidityDays !== undefined
          ? { stampRewardValidityDays: body.stampRewardValidityDays }
          : {}),
        ...(body.stampRewardBonusPoints !== undefined
          ? { stampRewardBonusPoints: body.stampRewardBonusPoints }
          : {}),
        updatedByUserId: scoped.staff.staffUserId,
        updatedAt: now
      })
      .where(eq(loyaltyProgramConfigs.merchantId, merchantId))
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'loyalty.config.updated',
      targetType: 'loyalty_program_config',
      targetId: merchantId,
      metadata: body as unknown as Record<string, unknown>
    });

    return { config: serializeLoyaltyConfig(updated!) };
  });

  fastify.get('/api/staff/loyalty/tiers', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'payments.read', 'orders.read']
    });
    if (!scoped) return;
    await ensureDefaultLoyaltyTiers(db, scoped.merchant.merchantId);
    const rows = await db
      .select()
      .from(loyaltyTiers)
      .where(eq(loyaltyTiers.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(loyaltyTiers.minLifetimePoints), asc(loyaltyTiers.sortOrder));
    return { tiers: rows.map(serializeLoyaltyTier) };
  });

  fastify.post('/api/staff/loyalty/tiers', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'merchant.settings.write']
    });
    if (!scoped) return;
    const body = parseBody(upsertLoyaltyTierSchema, request.body);
    const now = new Date();
    const [saved] = await db
      .insert(loyaltyTiers)
      .values({
        merchantId: scoped.merchant.merchantId,
        code: body.code,
        name: body.name,
        nameKh: body.nameKh ?? null,
        minLifetimePoints: body.minLifetimePoints,
        earnMultiplierBps: body.earnMultiplierBps,
        perksSummary: body.perksSummary ?? null,
        perksSummaryKh: body.perksSummaryKh ?? null,
        sortOrder: body.sortOrder,
        isActive: body.isActive,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [loyaltyTiers.merchantId, loyaltyTiers.code],
        set: {
          name: body.name,
          nameKh: body.nameKh ?? null,
          minLifetimePoints: body.minLifetimePoints,
          earnMultiplierBps: body.earnMultiplierBps,
          perksSummary: body.perksSummary ?? null,
          perksSummaryKh: body.perksSummaryKh ?? null,
          sortOrder: body.sortOrder,
          isActive: body.isActive,
          updatedAt: now
        }
      })
      .returning();
    return reply.status(201).send({ tier: serializeLoyaltyTier(saved!) });
  });

  fastify.get('/api/staff/loyalty/plans', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'payments.read', 'orders.read']
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(passPlans)
      .where(eq(passPlans.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(passPlans.priceCents), asc(passPlans.name));
    return { plans: rows.map(serializePassPlan) };
  });

  fastify.post('/api/staff/loyalty/plans', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'merchant.settings.write']
    });
    if (!scoped) return;
    const body = parseBody(upsertPassPlanSchema, request.body);
    const now = new Date();
    const [saved] = await db
      .insert(passPlans)
      .values({
        merchantId: scoped.merchant.merchantId,
        code: body.code,
        name: body.name,
        nameKh: body.nameKh ?? null,
        description: body.description ?? null,
        descriptionKh: body.descriptionKh ?? null,
        planType: body.planType,
        priceCents: body.priceCents,
        currency: 'USD',
        totalDrinks: body.totalDrinks,
        maxDrinksPerDay: body.maxDrinksPerDay ?? null,
        maxDrinksPerOrder: body.maxDrinksPerOrder ?? null,
        validityDays: body.validityDays,
        coveredUnitCapCents: body.coveredUnitCapCents,
        eligibleCategorySlugsJson: body.eligibleCategorySlugs,
        eligibleProductIdsJson: body.eligibleProductIds,
        eligibleBranchIdsJson: body.eligibleBranchIds,
        isActive: body.isActive,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [passPlans.merchantId, passPlans.code],
        set: {
          name: body.name,
          nameKh: body.nameKh ?? null,
          description: body.description ?? null,
          descriptionKh: body.descriptionKh ?? null,
          planType: body.planType,
          priceCents: body.priceCents,
          totalDrinks: body.totalDrinks,
          maxDrinksPerDay: body.maxDrinksPerDay ?? null,
          maxDrinksPerOrder: body.maxDrinksPerOrder ?? null,
          validityDays: body.validityDays,
          coveredUnitCapCents: body.coveredUnitCapCents,
          eligibleCategorySlugsJson: body.eligibleCategorySlugs,
          eligibleProductIdsJson: body.eligibleProductIds,
          eligibleBranchIdsJson: body.eligibleBranchIds,
          isActive: body.isActive,
          updatedAt: now
        }
      })
      .returning();
    return reply.status(201).send({ plan: serializePassPlan(saved!) });
  });

  fastify.patch<{ Params: { planId: string } }>(
    '/api/staff/loyalty/plans/:planId',
    async (request, reply) => {
      const planId = parseUuid(request.params.planId, 'planId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'merchant.settings.write']
      });
      if (!scoped) return;
      const body = parseBody(upsertPassPlanSchema.partial(), request.body);
      const now = new Date();
      const [updated] = await db
        .update(passPlans)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.nameKh !== undefined ? { nameKh: body.nameKh } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.descriptionKh !== undefined ? { descriptionKh: body.descriptionKh } : {}),
          ...(body.priceCents !== undefined ? { priceCents: body.priceCents } : {}),
          ...(body.totalDrinks !== undefined ? { totalDrinks: body.totalDrinks } : {}),
          ...(body.maxDrinksPerDay !== undefined ? { maxDrinksPerDay: body.maxDrinksPerDay } : {}),
          ...(body.maxDrinksPerOrder !== undefined ? { maxDrinksPerOrder: body.maxDrinksPerOrder } : {}),
          ...(body.validityDays !== undefined ? { validityDays: body.validityDays } : {}),
          ...(body.coveredUnitCapCents !== undefined
            ? { coveredUnitCapCents: body.coveredUnitCapCents }
            : {}),
          ...(body.eligibleCategorySlugs !== undefined
            ? { eligibleCategorySlugsJson: body.eligibleCategorySlugs }
            : {}),
          ...(body.eligibleProductIds !== undefined
            ? { eligibleProductIdsJson: body.eligibleProductIds }
            : {}),
          ...(body.eligibleBranchIds !== undefined
            ? { eligibleBranchIdsJson: body.eligibleBranchIds }
            : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedAt: now
        })
        .where(and(eq(passPlans.id, planId), eq(passPlans.merchantId, scoped.merchant.merchantId)))
        .returning();
      if (!updated) throw notFound('PASS_PLAN_NOT_FOUND', 'Pass plan not found.');
      return { plan: serializePassPlan(updated) };
    }
  );

  fastify.get<{ Querystring: { status?: string; branchId?: string } }>(
    '/api/staff/loyalty/pass-purchases',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'orders.read'],
        branchId
      });
      if (!scoped) return;
      const rows = await db
        .select({
          p: customerPassPurchases,
          planName: passPlans.name,
          customerName: customers.displayName,
          branchName: pickupLocations.name,
          passId: customerPasses.id
        })
        .from(customerPassPurchases)
        .innerJoin(passPlans, eq(customerPassPurchases.planId, passPlans.id))
        .innerJoin(customers, eq(customerPassPurchases.customerId, customers.id))
        .leftJoin(pickupLocations, eq(customerPassPurchases.branchId, pickupLocations.id))
        .leftJoin(customerPasses, eq(customerPasses.purchaseId, customerPassPurchases.id))
        .where(
          and(
            eq(customerPassPurchases.merchantId, scoped.merchant.merchantId),
            ...(branchId ? [eq(customerPassPurchases.branchId, branchId)] : []),
            ...(request.query.status
              ? [
                  eq(
                    customerPassPurchases.verificationStatus,
                    request.query.status as 'unverified' | 'staff_verified' | 'rejected' | 'refunded'
                  )
                ]
              : [])
          )
        )
        .orderBy(desc(customerPassPurchases.createdAt))
        .limit(50);

      const visibleRows = rows.filter((r) => canViewScopedBranchRecord(scoped.access, r.p.branchId));
      const purchaseIds = visibleRows.map((r) => r.p.id);
      const movementRows =
        purchaseIds.length > 0
          ? await db
              .select({
                id: posCashMovements.id,
                passPurchaseId: posCashMovements.passPurchaseId,
                movementType: posCashMovements.movementType
              })
              .from(posCashMovements)
              .where(inArray(posCashMovements.passPurchaseId, purchaseIds))
          : [];
      const saleMovementByPurchaseId = new Map<string, string>();
      const refundMovementByPurchaseId = new Map<string, string>();
      for (const m of movementRows) {
        if (!m.passPurchaseId) continue;
        if (m.movementType === 'cash_sale' || m.movementType === 'paid_in') {
          saleMovementByPurchaseId.set(m.passPurchaseId, m.id);
        } else if (m.movementType === 'cash_refund') {
          refundMovementByPurchaseId.set(m.passPurchaseId, m.id);
        }
      }

      const purchases: CustomerPassPurchaseDto[] = visibleRows.map((r) =>
        serializeCustomerPassPurchase(r.p, {
          planName: r.planName,
          customerName: r.customerName,
          branchName: r.branchName ?? null,
          cashMovementId: saleMovementByPurchaseId.get(r.p.id) ?? null,
          refundCashMovementId: refundMovementByPurchaseId.get(r.p.id) ?? null,
          grantedPassId: r.passId ?? null
        })
      );

      return { purchases };
    }
  );

  fastify.post<{ Params: { purchaseId: string } }>(
    '/api/staff/loyalty/pass-purchases/:purchaseId/assign-branch',
    async (request, reply) => {
      const purchaseId = parseUuid(request.params.purchaseId, 'purchaseId');
      const body = parseBody(assignPassPurchaseBranchSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: [
          'payments.verify',
          'payments.correct',
          'merchant.branches.manage',
          'merchant.settings.write'
        ]
      });
      if (!scoped) return;

      if (!canReviewBranchlessPassPurchases(scoped.access)) {
        throw forbidden(
          'FORBIDDEN_BRANCH_SCOPE',
          'Only authorized merchant-wide reviewers can assign a branch to a pass purchase.'
        );
      }

      const purchase = await assignPassPurchaseBranch(db, {
        merchantId: scoped.merchant.merchantId,
        purchaseId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        note: body.note
      });

      return { purchase };
    }
  );

  fastify.post<{ Params: { purchaseId: string } }>(
    '/api/staff/loyalty/pass-purchases/:purchaseId/verify',
    async (request, reply) => {
      const purchaseId = parseUuid(request.params.purchaseId, 'purchaseId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.verify', 'payments.record_manual']
      });
      if (!scoped) return;
      const body = parseBody(verifyPassPurchaseSchema, request.body ?? {});
      if (body.branchId && !canAccessBranch(scoped.access, body.branchId)) {
        throw forbidden(
          'BRANCH_ACCESS_DENIED',
          'Your role is not scoped to the selected branch.'
        );
      }
      const allowedBranchIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null;

      const result = await verifyAndGrantPassPurchase(db, {
        merchantId: scoped.merchant.merchantId,
        purchaseId,
        actorUserId: scoped.staff.staffUserId,
        allowedBranchIds,
        canReviewBranchless: canReviewBranchlessPassPurchases(scoped.access),
        assignBranchId: body.branchId,
        externalReference: body.externalReference,
        settlementId: body.settlementId,
        registerSessionId: body.registerSessionId,
        note: body.note,
        confirmLegacyPlanTerms: body.confirmLegacyPlanTerms,
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
      });

      return reply.status(result.idempotentReplay ? 200 : 201).send(result);
    }
  );

  fastify.post<{ Params: { purchaseId: string } }>(
    '/api/staff/loyalty/pass-purchases/:purchaseId/refund',
    async (request, reply) => {
      const purchaseId = parseUuid(request.params.purchaseId, 'purchaseId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.correct']
      });
      if (!scoped) return;
      const body = parseBody(refundPassPurchaseSchema, request.body);
      const allowedBranchIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null;

      const res = await refundPassPurchaseByStaff(db, {
        merchantId: scoped.merchant.merchantId,
        purchaseId,
        actorUserId: scoped.staff.staffUserId,
        allowedBranchIds,
        canReviewBranchless: canReviewBranchlessPassPurchases(scoped.access),
        reason: body.reason,
        refundMethod: body.refundMethod,
        externalReference: body.externalReference,
        confirmExternalRefundCompleted: body.confirmExternalRefundCompleted,
        registerSessionId: body.registerSessionId,
        idempotencyKey: body.idempotencyKey
      });

      return res;
    }
  );

  fastify.get<{ Params: { customerId: string } }>(
    '/api/staff/loyalty/customers/:customerId',
    async (request, reply) => {
      const customerId = parseUuid(request.params.customerId, 'customerId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'orders.read']
      });
      if (!scoped) return;
      return loadCustomerLoyaltySummary(db, scoped.merchant.merchantId, customerId, {
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
      });
    }
  );

  fastify.post('/api/staff/loyalty/adjustments', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['payments.correct', 'merchant.settings.write']
    });
    if (!scoped) return;
    const body = parseBody(staffLoyaltyAdjustmentSchema, request.body);
    const allowedBranchIds =
      scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds
        : null;

    const entry = await applyStaffLoyaltyAdjustment(db, {
      merchantId: scoped.merchant.merchantId,
      customerId: body.customerId,
      actorUserId: scoped.staff.staffUserId,
      branchId: body.branchId ?? null,
      allowedBranchIds,
      pointsDelta: body.pointsDelta,
      stampsDelta: body.stampsDelta,
      reason: body.reason,
      allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES
    });

    return reply.status(201).send({ entry });
  });

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/loyalty/history',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['payments.read', 'orders.read'],
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [ledgerRows, redemptionRows] = await Promise.all([
        db
          .select({
            e: loyaltyLedgerEntries,
            customerName: customers.displayName
          })
          .from(loyaltyLedgerEntries)
          .innerJoin(customers, eq(loyaltyLedgerEntries.customerId, customers.id))
          .where(
            and(
              eq(loyaltyLedgerEntries.merchantId, merchantId),
              ...(branchId ? [eq(loyaltyLedgerEntries.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(loyaltyLedgerEntries.createdAt))
          .limit(80),
        db
          .select({
            r: passRedemptions,
            orderNumber: orders.orderNumber,
            passName: customerPasses.planNameSnapshot,
            customerName: customers.displayName
          })
          .from(passRedemptions)
          .innerJoin(orders, eq(passRedemptions.orderId, orders.id))
          .innerJoin(customerPasses, eq(passRedemptions.passId, customerPasses.id))
          .innerJoin(customers, eq(passRedemptions.customerId, customers.id))
          .where(
            and(
              eq(passRedemptions.merchantId, merchantId),
              ...(branchId ? [eq(passRedemptions.branchId, branchId)] : [])
            )
          )
          .orderBy(desc(passRedemptions.reservedAt))
          .limit(80)
      ]);

      return {
        ledgerEntries: ledgerRows
          .filter((r) => canViewScopedBranchRecord(scoped.access, r.e.branchId))
          .map((r) => ({
            id: r.e.id,
            merchantId: r.e.merchantId,
            customerId: r.e.customerId,
            customerName: r.customerName,
            orderId: r.e.orderId,
            paymentId: r.e.paymentId,
            refundId: r.e.refundId,
            branchId: r.e.branchId,
            actorUserId: r.e.actorUserId,
            entryType: r.e.entryType,
            pointsDelta: r.e.pointsDelta,
            stampsDelta: r.e.stampsDelta,
            balanceAfterPoints: r.e.balanceAfterPoints,
            balanceAfterStamps: r.e.balanceAfterStamps,
            reason: r.e.reason,
            createdAt: r.e.createdAt.toISOString()
          })),
        redemptions: redemptionRows
          .filter((row) => canViewScopedBranchRecord(scoped.access, row.r.branchId))
          .map((row) => ({
            id: row.r.id,
            merchantId: row.r.merchantId,
            passId: row.r.passId,
            passName: row.passName,
            customerId: row.r.customerId,
            customerName: row.customerName,
            orderId: row.r.orderId,
            orderNumber: row.orderNumber,
            branchId: row.r.branchId,
            drinksCount: row.r.drinksCount,
            coveredAmountCents: row.r.coveredAmountCents,
            upgradeChargeCents: row.r.upgradeChargeCents,
            status: row.r.status,
            reservedAt: row.r.reservedAt.toISOString(),
            finalizedAt: row.r.finalizedAt ? row.r.finalizedAt.toISOString() : null,
            releasedAt: row.r.releasedAt ? row.r.releasedAt.toISOString() : null,
            forfeitedAt: row.r.forfeitedAt ? row.r.forfeitedAt.toISOString() : null,
            notes: row.r.notes
          }))
      };
    }
  );
}
