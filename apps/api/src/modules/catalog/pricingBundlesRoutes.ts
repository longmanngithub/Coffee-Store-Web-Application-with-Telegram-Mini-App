import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  approvePricingAdjustmentSchema,
  calculateProductServingAvailability,
  createScheduledPriceSchema,
  updatePricingPolicySchema,
  upsertAvailabilityRestrictionSchema,
  upsertBranchEquipmentSchema,
  upsertBranchIngredientStockSchema,
  upsertBundleSchema,
  upsertMenuDiscountSchema,
  type BundleType,
  type ProductBundleDto,
  type RecipeUnit,
  type TaxTreatment
} from '@coffee/shared';
import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { branchProductOverrides } from '../../db/platformTenancySchema.js';
import {
  branchEquipmentStatus,
  branchIngredientStocks,
  menuDiscounts,
  merchantPricingPolicies,
  pricingAdjustmentApprovals,
  productAvailabilityRestrictions,
  productBundleSlotItems,
  productBundleSlots,
  productBundles,
  scheduledPriceChanges,
  taxCategories
} from '../../db/catalogRecipesSchema.js';
import {
  mapMenuDiscountRowToDto
} from './discountEngine.js';
import { pickupLocations, products } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import {
  evaluateUnifiedProductAvailability,
  loadBranchAvailabilityContext
} from '../../lib/availability.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { resolveEffectiveProductBasePrice } from '../../lib/pricing.js';
import {
  isInlineImageProxyUrl,
  resolveBannerImagePath,
  toCacheableImageUrl
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  ensureBranchStockroomLocation,
  ensureInventoryItem,
  inferItemTypeFromCode,
  recordLotMovement,
  roundQty,
  syncBranchIngredientStockProjection
} from '../inventory/ledger.js';
import { inventoryLots } from '../../db/inventoryProcurementSchema.js';
import { requireActiveMerchant, resolveRequestLocale } from '../tenancy/resolver.js';
import {
  loadMerchantPricingContext,
  loadPickupLocationById,
  loadRecipeItemsForProducts,
  loadScheduledPriceChangesForProducts
} from './queries.js';

export async function loadBundlesDtos(
  db: AppDb,
  params: {
    merchantId: string;
    branchId?: string;
    includeInactive?: boolean;
    locale?: string;
    now?: Date;
  }
): Promise<ProductBundleDto[]> {
  const now = params.now ?? new Date();
  const bundleRows = await db
    .select()
    .from(productBundles)
    .where(
      params.includeInactive
        ? eq(productBundles.merchantId, params.merchantId)
        : and(eq(productBundles.merchantId, params.merchantId), eq(productBundles.isActive, true))
    )
    .orderBy(asc(productBundles.sortOrder), asc(productBundles.name));

  if (bundleRows.length === 0) {
    return [];
  }

  const bundleIds = bundleRows.map((b) => b.id);
  const slotRows = await db
    .select()
    .from(productBundleSlots)
    .where(inArray(productBundleSlots.bundleId, bundleIds))
    .orderBy(asc(productBundleSlots.sortOrder), asc(productBundleSlots.slotCode));

  const slotIds = slotRows.map((s) => s.id);
  const slotItemRows =
    slotIds.length > 0
      ? await db
          .select({
            item: productBundleSlotItems,
            product: products
          })
          .from(productBundleSlotItems)
          .innerJoin(products, eq(productBundleSlotItems.productId, products.id))
          .where(inArray(productBundleSlotItems.slotId, slotIds))
          .orderBy(asc(productBundleSlotItems.sortOrder), asc(products.name))
      : [];

  const productIds = Array.from(new Set(slotItemRows.map((r) => r.product.id)));
  const branch = params.branchId
    ? await loadPickupLocationById(db, params.branchId, params.merchantId)
    : null;

  const [overrideRows, scheduledMap, recipeMap, availCtx] = await Promise.all([
    params.branchId && productIds.length > 0
      ? db
          .select()
          .from(branchProductOverrides)
          .where(
            and(
              eq(branchProductOverrides.merchantId, params.merchantId),
              eq(branchProductOverrides.branchId, params.branchId),
              inArray(branchProductOverrides.productId, productIds)
            )
          )
      : Promise.resolve([]),
    loadScheduledPriceChangesForProducts(db, params.merchantId, productIds),
    loadRecipeItemsForProducts(db, productIds),
    loadBranchAvailabilityContext(db, params.merchantId, productIds, params.branchId)
  ]);

  const overrideMap = new Map(overrideRows.map((o) => [o.productId, o]));

  const itemsBySlotId = new Map<string, ProductBundleDto['slots'][number]['items']>();
  for (const row of slotItemRows) {
    const ov = overrideMap.get(row.product.id);
    const priced = resolveEffectiveProductBasePrice({
      productId: row.product.id,
      productBasePriceCents: row.product.basePriceCents,
      branchId: params.branchId,
      branchOverridePriceCents: ov?.priceOverrideCents ?? null,
      scheduledPrices: scheduledMap.get(row.product.id) ?? [],
      now
    });
    const avail = evaluateUnifiedProductAvailability({
      product: {
        id: row.product.id,
        name: row.product.name,
        isAvailable: row.product.isAvailable,
        isArchived: row.product.isArchived,
        availableFromTime: row.product.availableFromTime,
        availableUntilTime: row.product.availableUntilTime,
        startsAt: row.product.startsAt,
        endsAt: row.product.endsAt,
        requiredEquipmentCodes: row.product.requiredEquipmentCodesJson ?? []
      },
      branch: branch ? { id: branch.id, name: branch.name, isOpen: branch.isOpen } : null,
      branchOverrideAvailable: ov?.isAvailable ?? null,
      restrictions: availCtx.restrictionsByProductId.get(row.product.id) ?? [],
      equipmentStatuses: availCtx.equipmentStatuses,
      ingredientStocks: availCtx.ingredientStocks,
      recipeItems: recipeMap.get(row.product.id) ?? [],
      now
    });

    const list = itemsBySlotId.get(row.item.slotId) ?? [];
    list.push({
      id: row.item.id,
      slotId: row.item.slotId,
      productId: row.product.id,
      productSlug: row.product.slug,
      productName: row.product.name,
      imagePath: toCacheableImageUrl(row.product.imagePath, 'product', row.product.id, row.product.updatedAt),
      basePriceCents: priced.effectiveBasePriceCents,
      isDefault: row.item.isDefault,
      surchargeCents: row.item.surchargeCents,
      allowModifiers: row.item.allowModifiers,
      defaultOptionValueIds: Array.isArray(row.item.defaultOptionValueIdsJson)
        ? row.item.defaultOptionValueIdsJson
        : [],
      unlockedOptionGroupIds: Array.isArray(row.item.unlockedOptionGroupIdsJson)
        ? row.item.unlockedOptionGroupIdsJson
        : [],
      isAvailable: avail.isAvailable,
      availabilityReasonCode: avail.reasonCode,
      unavailableReason: avail.unavailableReason,
      sortOrder: row.item.sortOrder
    });
    itemsBySlotId.set(row.item.slotId, list);
  }

  const slotsByBundleId = new Map<string, ProductBundleDto['slots']>();
  for (const s of slotRows) {
    const list = slotsByBundleId.get(s.bundleId) ?? [];
    list.push({
      id: s.id,
      bundleId: s.bundleId,
      slotCode: s.slotCode,
      slotName: s.slotName,
      minSelect: s.minSelect,
      maxSelect: s.maxSelect,
      sortOrder: s.sortOrder,
      items: itemsBySlotId.get(s.id) ?? []
    });
    slotsByBundleId.set(s.bundleId, list);
  }

  return bundleRows.map((b) => {
    const bundleSlots = slotsByBundleId.get(b.id) ?? [];
    const windowCheck = evaluateUnifiedProductAvailability({
      product: {
        id: b.id,
        name: b.name,
        isAvailable: b.isActive,
        isArchived: false,
        availableFromTime: b.availableFromTime,
        availableUntilTime: b.availableUntilTime,
        startsAt: b.startsAt,
        endsAt: b.endsAt
      },
      branch: branch ? { id: branch.id, name: branch.name, isOpen: branch.isOpen } : null,
      now
    });
    const anySlotMissingAvailableItem = bundleSlots.some(
      (slot) => slot.items.filter((it) => it.isAvailable).length < slot.minSelect
    );

    const isAvailableNow = windowCheck.isAvailable && !anySlotMissingAvailableItem;
    const unavailableReason = !windowCheck.isAvailable
      ? windowCheck.unavailableReason
      : anySlotMissingAvailableItem
        ? 'One or more required bundle items are currently unavailable at this branch.'
        : null;

    return {
      id: b.id,
      merchantId: b.merchantId,
      slug: b.slug,
      name: b.name,
      description: b.description,
      imagePath: toCacheableImageUrl(b.imagePath, 'bundle', b.id, b.updatedAt),
      bundleType: b.bundleType as BundleType,
      bundlePriceCents: b.bundlePriceCents,
      isActive: b.isActive,
      isAvailableNow,
      unavailableReason,
      availableFromTime: b.availableFromTime,
      availableUntilTime: b.availableUntilTime,
      startsAt: b.startsAt ? b.startsAt.toISOString() : null,
      endsAt: b.endsAt ? b.endsAt.toISOString() : null,
      sortOrder: b.sortOrder,
      slots: bundleSlots,
      translationsJson: b.translationsJson ?? null
    };
  });
}

export function registerPricingBundlesAndAvailabilityRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  // ---------------------------------------------------------------------------
  // Module 3: Pricing, Synthetic Taxes, Service Charge, Tips & Approvals
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/pricing', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'merchant.settings.read']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [pricingCtx, scheduledRows, approvals, productRows, locationRows] = await Promise.all([
      loadMerchantPricingContext(db, merchantId),
      db
        .select()
        .from(scheduledPriceChanges)
        .where(eq(scheduledPriceChanges.merchantId, merchantId))
        .orderBy(desc(scheduledPriceChanges.createdAt)),
      db
        .select()
        .from(pricingAdjustmentApprovals)
        .where(eq(pricingAdjustmentApprovals.merchantId, merchantId))
        .orderBy(desc(pricingAdjustmentApprovals.createdAt))
        .limit(50),
      db.select({ id: products.id, name: products.name }).from(products).where(eq(products.merchantId, merchantId)),
      db
        .select({ id: pickupLocations.id, name: pickupLocations.name })
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, merchantId))
    ]);

    const prodNameMap = new Map(productRows.map((p) => [p.id, p.name]));
    const branchNameMap = new Map(locationRows.map((l) => [l.id, l.name]));

    return {
      policy: pricingCtx.policy,
      taxCategories: pricingCtx.taxCategoryRows.map((t) => ({
        id: t.id,
        merchantId: t.merchantId,
        code: t.code,
        name: t.name,
        rateBps: t.rateBps,
        treatment: t.treatment as TaxTreatment,
        isSyntheticStaging: t.isSyntheticStaging,
        isActive: t.isActive,
        createdAt: t.createdAt.toISOString()
      })),
      scheduledPrices: scheduledRows.map((s) => ({
        id: s.id,
        merchantId: s.merchantId,
        productId: s.productId,
        productName: prodNameMap.get(s.productId),
        branchId: s.branchId,
        branchName: s.branchId ? (branchNameMap.get(s.branchId) ?? null) : null,
        priceCents: s.priceCents,
        label: s.label,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        isActive: s.isActive,
        createdAt: s.createdAt.toISOString()
      })),
      approvals: approvals.map((a) => ({
        id: a.id,
        merchantId: a.merchantId,
        code: a.code,
        discountCents: a.discountCents,
        reason: a.reason,
        approvedByUserId: a.approvedByUserId,
        expiresAt: a.expiresAt.toISOString(),
        consumedOrderId: a.consumedOrderId,
        createdAt: a.createdAt.toISOString()
      }))
    };
  });

  fastify.put('/api/staff/pricing/policy', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.settings.write', 'catalog.promotions.manage', 'catalog.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(updatePricingPolicySchema, request.body);

    await db.transaction(async (tx) => {
      await tx
        .insert(merchantPricingPolicies)
        .values({
          merchantId,
          defaultTaxCategoryCode: body.defaultTaxCategoryCode ?? null,
          serviceChargeBps: body.serviceChargeBps ?? 0,
          serviceChargeLabel: body.serviceChargeLabel ?? 'Service Charge',
          allowTips: body.allowTips ?? true,
          maxDiscountBpsWithoutApproval: body.maxDiscountBpsWithoutApproval ?? 1000,
          updatedAt: new Date()
        })
        .onConflictDoUpdate({
          target: merchantPricingPolicies.merchantId,
          set: {
            ...(body.defaultTaxCategoryCode !== undefined
              ? { defaultTaxCategoryCode: body.defaultTaxCategoryCode }
              : {}),
            ...(body.serviceChargeBps !== undefined
              ? { serviceChargeBps: body.serviceChargeBps }
              : {}),
            ...(body.serviceChargeLabel !== undefined
              ? { serviceChargeLabel: body.serviceChargeLabel }
              : {}),
            ...(body.allowTips !== undefined ? { allowTips: body.allowTips } : {}),
            ...(body.maxDiscountBpsWithoutApproval !== undefined
              ? { maxDiscountBpsWithoutApproval: body.maxDiscountBpsWithoutApproval }
              : {}),
            updatedAt: new Date()
          }
        });

      if (body.taxCategories) {
        for (const cat of body.taxCategories) {
          await tx
            .insert(taxCategories)
            .values({
              merchantId,
              code: cat.code,
              name: cat.name,
              rateBps: cat.rateBps,
              treatment: cat.treatment,
              isSyntheticStaging: cat.isSyntheticStaging,
              isActive: cat.isActive
            })
            .onConflictDoUpdate({
              target: [taxCategories.merchantId, taxCategories.code],
              set: {
                name: cat.name,
                rateBps: cat.rateBps,
                treatment: cat.treatment,
                isSyntheticStaging: cat.isSyntheticStaging,
                isActive: cat.isActive
              }
            });
        }
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'pricing.policy.updated',
        targetType: 'merchant_pricing_policy',
        targetId: merchantId,
        metadata: {
          serviceChargeBps: body.serviceChargeBps,
          defaultTaxCategoryCode: body.defaultTaxCategoryCode,
          taxCategoryCount: body.taxCategories?.length
        }
      });
    });

    const refreshed = await loadMerchantPricingContext(db, merchantId);
    return {
      policy: refreshed.policy,
      taxCategories: refreshed.taxCategoryRows.map((t) => ({
        id: t.id,
        merchantId: t.merchantId,
        code: t.code,
        name: t.name,
        rateBps: t.rateBps,
        treatment: t.treatment as TaxTreatment,
        isSyntheticStaging: t.isSyntheticStaging,
        isActive: t.isActive,
        createdAt: t.createdAt.toISOString()
      }))
    };
  });

  fastify.post('/api/staff/pricing/scheduled', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'catalog.promotions.manage']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createScheduledPriceSchema, request.body);

    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(body.endsAt);
    if (startsAt.getTime() >= endsAt.getTime()) {
      throw badRequest('INVALID_SCHEDULE_WINDOW', 'startsAt must be strictly before endsAt.');
    }

    const [prod] = await db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(and(eq(products.id, body.productId), eq(products.merchantId, merchantId)))
      .limit(1);
    if (!prod) {
      throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
    }

    if (body.branchId) {
      const branch = await loadPickupLocationById(db, body.branchId, merchantId);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup location not found.');
      }
    }

    const [created] = await db
      .insert(scheduledPriceChanges)
      .values({
        merchantId,
        productId: body.productId,
        branchId: body.branchId ?? null,
        priceCents: body.priceCents,
        label: body.label,
        startsAt,
        endsAt,
        isActive: body.isActive,
        createdByUserId: scoped.staff.staffUserId
      })
      .returning();

    return reply.status(201).send({
      scheduledPrice: {
        id: created!.id,
        merchantId: created!.merchantId,
        productId: created!.productId,
        productName: prod.name,
        branchId: created!.branchId,
        priceCents: created!.priceCents,
        label: created!.label,
        startsAt: created!.startsAt.toISOString(),
        endsAt: created!.endsAt.toISOString(),
        isActive: created!.isActive,
        createdAt: created!.createdAt.toISOString()
      }
    });
  });

  fastify.delete<{ Params: { scheduleId: string } }>(
    '/api/staff/pricing/scheduled/:scheduleId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage']
      });
      if (!scoped) return;
      const scheduleId = parseUuid(request.params.scheduleId, 'scheduleId');
      const deleted = await db
        .delete(scheduledPriceChanges)
        .where(
          and(
            eq(scheduledPriceChanges.id, scheduleId),
            eq(scheduledPriceChanges.merchantId, scoped.merchant.merchantId)
          )
        )
        .returning({ id: scheduledPriceChanges.id });
      if (deleted.length === 0) {
        throw notFound('SCHEDULED_PRICE_NOT_FOUND', 'Scheduled price change not found.');
      }
      return { ok: true };
    }
  );

  fastify.post('/api/staff/pricing/adjustments/approve', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'merchant.settings.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(approvePricingAdjustmentSchema, request.body);

    const expiresAt = new Date(Date.now() + body.expiresInHours * 3600_000);
    const [existing] = await db
      .select({ id: pricingAdjustmentApprovals.id })
      .from(pricingAdjustmentApprovals)
      .where(
        and(
          eq(pricingAdjustmentApprovals.merchantId, merchantId),
          eq(pricingAdjustmentApprovals.code, body.code)
        )
      )
      .limit(1);
    if (existing) {
      throw conflict('ADJUSTMENT_CODE_EXISTS', `Adjustment code ${body.code} already exists.`);
    }

    const [created] = await db
      .insert(pricingAdjustmentApprovals)
      .values({
        merchantId,
        code: body.code,
        discountCents: body.discountCents,
        reason: body.reason,
        approvedByUserId: scoped.staff.staffUserId,
        expiresAt
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'pricing.adjustment.approved',
      targetType: 'pricing_adjustment_approval',
      targetId: created!.id,
      metadata: { code: body.code, discountCents: body.discountCents, reason: body.reason }
    });

    return reply.status(201).send({
      approval: {
        id: created!.id,
        merchantId: created!.merchantId,
        code: created!.code,
        discountCents: created!.discountCents,
        reason: created!.reason,
        approvedByUserId: created!.approvedByUserId,
        expiresAt: created!.expiresAt.toISOString(),
        consumedOrderId: created!.consumedOrderId,
        createdAt: created!.createdAt.toISOString()
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Module 4: Bundles & Combo Deals (Public & Staff)
  // ---------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string } }>('/api/bundles', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const locale = resolveRequestLocale(request, merchant.defaultLocale);
    const rawBranchId = request.query?.branchId?.trim();
    const branchId = rawBranchId ? parseUuid(rawBranchId, 'branchId') : undefined;
    if (branchId) {
      const branch = await loadPickupLocationById(db, branchId, merchant.merchantId, locale);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Selected pickup location was not found.');
      }
    }
    const bundles = await loadBundlesDtos(db, {
      merchantId: merchant.merchantId,
      branchId,
      includeInactive: false,
      locale
    });
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return { bundles };
  });

  fastify.get('/api/staff/bundles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.read'
    });
    if (!scoped) return;
    const bundles = await loadBundlesDtos(db, {
      merchantId: scoped.merchant.merchantId,
      includeInactive: true
    });
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return { bundles };
  });

  fastify.post('/api/staff/bundles', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'catalog.promotions.manage']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(upsertBundleSchema, request.body);

    const [dup] = await db
      .select({ id: productBundles.id })
      .from(productBundles)
      .where(and(eq(productBundles.merchantId, merchantId), eq(productBundles.slug, body.slug)))
      .limit(1);
    if (dup) {
      throw conflict('BUNDLE_SLUG_EXISTS', 'A bundle with this slug already exists.');
    }

    const allProdIds = Array.from(
      new Set(body.slots.flatMap((s) => s.items.map((it) => it.productId)))
    );
    const ownedProds = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), inArray(products.id, allProdIds)));
    if (ownedProds.length !== allProdIds.length) {
      throw badRequest('INVALID_BUNDLE_PRODUCT', 'Every bundle component must belong to this merchant.');
    }

    const resolvedImagePath = await resolveBannerImagePath(env, {
      merchantId,
      slug: body.slug,
      imagePath: body.imagePath || null
    });

    const bundleId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(productBundles)
        .values({
          merchantId,
          slug: body.slug,
          name: body.name,
          description: body.description,
          imagePath: resolvedImagePath,
          bundleType: body.bundleType,
          bundlePriceCents: body.bundlePriceCents,
          isActive: body.isActive,
          availableFromTime: body.availableFromTime ?? null,
          availableUntilTime: body.availableUntilTime ?? null,
          startsAt: body.startsAt ? new Date(body.startsAt) : null,
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
          sortOrder: body.sortOrder,
          translationsJson: body.translationsJson ?? null
        })
        .returning({ id: productBundles.id });

      for (let sIdx = 0; sIdx < body.slots.length; sIdx++) {
        const slot = body.slots[sIdx]!;
        const [createdSlot] = await tx
          .insert(productBundleSlots)
          .values({
            merchantId,
            bundleId: created!.id,
            slotCode: slot.slotCode,
            slotName: slot.slotName,
            minSelect: slot.minSelect,
            maxSelect: slot.maxSelect,
            sortOrder: slot.sortOrder ?? sIdx
          })
          .returning({ id: productBundleSlots.id });

        await tx.insert(productBundleSlotItems).values(
          slot.items.map((it, iIdx) => ({
            merchantId,
            slotId: createdSlot!.id,
            productId: it.productId,
            isDefault: it.isDefault,
            surchargeCents: it.surchargeCents,
            allowModifiers: it.allowModifiers,
            defaultOptionValueIdsJson: it.defaultOptionValueIds ?? [],
            unlockedOptionGroupIdsJson: it.unlockedOptionGroupIds ?? [],
            sortOrder: it.sortOrder ?? iIdx
          }))
        );
      }
      return created!.id;
    });

    const all = await loadBundlesDtos(db, { merchantId, includeInactive: true });
    return reply.status(201).send({ bundle: all.find((b) => b.id === bundleId) });
  });

  fastify.patch<{ Params: { bundleId: string } }>(
    '/api/staff/bundles/:bundleId',
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const bundleId = parseUuid(request.params.bundleId, 'bundleId');
      const body = parseBody(upsertBundleSchema.partial(), request.body);

      const [existing] = await db
        .select()
        .from(productBundles)
        .where(and(eq(productBundles.id, bundleId), eq(productBundles.merchantId, merchantId)))
        .limit(1);
      if (!existing) {
        throw notFound('BUNDLE_NOT_FOUND', 'Bundle not found.');
      }

      if (body.slots) {
        const allProdIds = Array.from(
          new Set(body.slots.flatMap((s) => s.items.map((it) => it.productId)))
        );
        const ownedProds = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.merchantId, merchantId), inArray(products.id, allProdIds)));
        if (ownedProds.length !== allProdIds.length) {
          throw badRequest('INVALID_BUNDLE_PRODUCT', 'Every bundle component must belong to this merchant.');
        }
      }

      if (body.slug && body.slug !== existing.slug) {
        const [dup] = await db
          .select({ id: productBundles.id })
          .from(productBundles)
          .where(and(eq(productBundles.merchantId, merchantId), eq(productBundles.slug, body.slug)))
          .limit(1);
        if (dup) {
          throw conflict('BUNDLE_SLUG_EXISTS', 'A bundle with this slug already exists.');
        }
      }

      const resolvedImagePath =
        body.imagePath !== undefined && !isInlineImageProxyUrl(body.imagePath)
          ? await resolveBannerImagePath(env, {
              merchantId,
              slug: body.slug ?? existing.slug,
              imagePath: body.imagePath || null
            })
          : undefined;

      await db.transaction(async (tx) => {
        await tx
          .update(productBundles)
          .set({
            ...(body.slug !== undefined ? { slug: body.slug } : {}),
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.description !== undefined ? { description: body.description } : {}),
            ...(resolvedImagePath !== undefined ? { imagePath: resolvedImagePath } : {}),
            ...(body.bundleType !== undefined ? { bundleType: body.bundleType } : {}),
            ...(body.bundlePriceCents !== undefined
              ? { bundlePriceCents: body.bundlePriceCents }
              : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            ...(body.availableFromTime !== undefined
              ? { availableFromTime: body.availableFromTime }
              : {}),
            ...(body.availableUntilTime !== undefined
              ? { availableUntilTime: body.availableUntilTime }
              : {}),
            ...(body.startsAt !== undefined
              ? { startsAt: body.startsAt ? new Date(body.startsAt) : null }
              : {}),
            ...(body.endsAt !== undefined
              ? { endsAt: body.endsAt ? new Date(body.endsAt) : null }
              : {}),
            ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
            ...(body.translationsJson !== undefined
              ? { translationsJson: body.translationsJson }
              : {}),
            updatedAt: new Date()
          })
          .where(and(eq(productBundles.id, bundleId), eq(productBundles.merchantId, merchantId)));

        if (body.slots) {
          await tx.delete(productBundleSlots).where(eq(productBundleSlots.bundleId, bundleId));
          for (let sIdx = 0; sIdx < body.slots.length; sIdx++) {
            const slot = body.slots[sIdx]!;
            const [createdSlot] = await tx
              .insert(productBundleSlots)
              .values({
                merchantId,
                bundleId,
                slotCode: slot.slotCode,
                slotName: slot.slotName,
                minSelect: slot.minSelect,
                maxSelect: slot.maxSelect,
                sortOrder: slot.sortOrder ?? sIdx
              })
              .returning({ id: productBundleSlots.id });

            await tx.insert(productBundleSlotItems).values(
              slot.items.map((it, iIdx) => ({
                merchantId,
                slotId: createdSlot!.id,
                productId: it.productId,
                isDefault: it.isDefault,
                surchargeCents: it.surchargeCents,
                allowModifiers: it.allowModifiers,
                defaultOptionValueIdsJson: it.defaultOptionValueIds ?? [],
                unlockedOptionGroupIdsJson: it.unlockedOptionGroupIds ?? [],
                sortOrder: it.sortOrder ?? iIdx
              }))
            );
          }
        }
      });

      const all = await loadBundlesDtos(db, { merchantId, includeInactive: true });
      return { bundle: all.find((b) => b.id === bundleId) };
    }
  );

  fastify.delete<{ Params: { bundleId: string } }>(
    '/api/staff/bundles/:bundleId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const bundleId = parseUuid(request.params.bundleId, 'bundleId');
      const deleted = await db
        .delete(productBundles)
        .where(and(eq(productBundles.id, bundleId), eq(productBundles.merchantId, merchantId)))
        .returning({ id: productBundles.id });
      if (deleted.length === 0) {
        throw notFound('BUNDLE_NOT_FOUND', 'Bundle not found.');
      }
      return { ok: true };
    }
  );

  // ---------------------------------------------------------------------------
  // Module 5: Availability Engine Pilot Controls (Equipment, Stock & Restrictions)
  // ---------------------------------------------------------------------------
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/availability/pilot',
    async (request, reply) => {
      const branchIdParam = request.query?.branchId?.trim();
      const parsedBranchId = branchIdParam ? parseUuid(branchIdParam, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'catalog.read'],
        branchId: parsedBranchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const locations = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, merchantId))
        .orderBy(asc(pickupLocations.sortOrder));
      const branch =
        locations.find((l) => l.id === parsedBranchId) ??
        locations.find((l) => l.isDefault) ??
        locations[0];
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup branch not found.');
      }

      const [restrictions, equipment, ingredients, prodRows, availCtx] = await Promise.all([
        db
          .select()
          .from(productAvailabilityRestrictions)
          .where(eq(productAvailabilityRestrictions.merchantId, merchantId))
          .orderBy(desc(productAvailabilityRestrictions.updatedAt)),
        db
          .select()
          .from(branchEquipmentStatus)
          .where(
            and(
              eq(branchEquipmentStatus.merchantId, merchantId),
              eq(branchEquipmentStatus.branchId, branch.id)
            )
          )
          .orderBy(asc(branchEquipmentStatus.equipmentName)),
        db
          .select()
          .from(branchIngredientStocks)
          .where(
            and(
              eq(branchIngredientStocks.merchantId, merchantId),
              eq(branchIngredientStocks.branchId, branch.id)
            )
          )
          .orderBy(asc(branchIngredientStocks.ingredientName)),
        db
          .select({ id: products.id, slug: products.slug, name: products.name })
          .from(products)
          .where(and(eq(products.merchantId, merchantId), eq(products.isArchived, false)))
          .orderBy(asc(products.sortOrder), asc(products.name)),
        loadBranchAvailabilityContext(db, merchantId, [], branch.id)
      ]);

      const recipeMap = await loadRecipeItemsForProducts(
        db,
        prodRows.map((p) => p.id)
      );
      const prodNameById = new Map(prodRows.map((p) => [p.id, p.name]));
      const branchNameById = new Map(locations.map((l) => [l.id, l.name]));
      const liveByCode = new Map(
        availCtx.ingredientStocks.map((s) => [s.ingredientCode, s])
      );
      const productServings = prodRows.map((p) =>
        calculateProductServingAvailability({
          productId: p.id,
          productSlug: p.slug,
          productName: p.name,
          recipeItems: recipeMap.get(p.id) ?? [],
          ingredientStocks: availCtx.ingredientStocks,
          hasBranchContext: true
        })
      );

      return {
        overview: {
          branchId: branch.id,
          restrictions: restrictions.map((r) => ({
            id: r.id,
            merchantId: r.merchantId,
            productId: r.productId,
            productName: prodNameById.get(r.productId),
            branchId: r.branchId,
            branchName: r.branchId ? (branchNameById.get(r.branchId) ?? null) : null,
            reasonCode: r.reasonCode,
            note: r.note,
            untilAt: r.untilAt ? r.untilAt.toISOString() : null,
            isActive: r.isActive,
            updatedAt: r.updatedAt.toISOString()
          })),
          equipment: equipment.map((e) => ({
            id: e.id,
            merchantId: e.merchantId,
            branchId: e.branchId,
            equipmentCode: e.equipmentCode,
            equipmentName: e.equipmentName,
            isOperational: e.isOperational,
            note: e.note,
            operationalStatus: e.operationalStatus,
            readinessSource: e.readinessSource,
            manualOverrideActive: e.manualOverrideActive,
            maintenanceRestrictionActive: e.maintenanceRestrictionActive,
            maintenanceRestrictionReason: e.maintenanceRestrictionReason,
            activeMaintenanceTicketId: e.activeMaintenanceTicketId,
            updatedAt: e.updatedAt.toISOString()
          })),
          ingredients: ingredients.map((s) => {
            const live = liveByCode.get(s.ingredientCode);
            const onHand = live ? live.onHandQuantity : s.onHandQuantity;
            const reserved = live ? live.reservedQuantity : s.reservedQuantity;
            return {
              id: s.id,
              merchantId: s.merchantId,
              branchId: s.branchId,
              ingredientCode: s.ingredientCode,
              ingredientName: s.ingredientName,
              unit: s.unit as RecipeUnit,
              onHandQuantity: onHand,
              reservedQuantity: reserved,
              availableQuantity: Math.max(0, Math.round((onHand - reserved) * 10000) / 10000),
              isTrackingEnabled: s.isTrackingEnabled,
              updatedAt: s.updatedAt.toISOString()
            };
          }),
          productServings,
          openDependencies: [
            'Domain 4 authoritative lot & movement ledger active (branch_ingredient_stocks stays synchronized with inventory_lots).',
            'Equipment health telemetry & local simulator active; physical IoT hardware remains unverified until live bar hardware is connected.'
          ]
        }
      };
    }
  );

  fastify.put('/api/staff/availability/restrictions', async (request, reply) => {
    const body = parseBody(upsertAvailabilityRestrictionSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'catalog.write'],
      branchId: body.branchId ?? undefined
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [prod] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, body.productId), eq(products.merchantId, merchantId)))
      .limit(1);
    if (!prod) {
      throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
    }

    if (body.branchId) {
      const branch = await loadPickupLocationById(db, body.branchId, merchantId);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
      }
    }

    await db
      .delete(productAvailabilityRestrictions)
      .where(
        and(
          eq(productAvailabilityRestrictions.merchantId, merchantId),
          eq(productAvailabilityRestrictions.productId, body.productId),
          body.branchId
            ? eq(productAvailabilityRestrictions.branchId, body.branchId)
            : undefined
        )
      );

    if (body.isActive) {
      const [created] = await db
        .insert(productAvailabilityRestrictions)
        .values({
          merchantId,
          productId: body.productId,
          branchId: body.branchId ?? null,
          reasonCode: body.reasonCode,
          note: body.note ?? null,
          untilAt: body.untilAt ? new Date(body.untilAt) : null,
          isActive: true,
          createdByUserId: scoped.staff.staffUserId
        })
        .returning();
      return {
        restriction: {
          id: created!.id,
          merchantId: created!.merchantId,
          productId: created!.productId,
          branchId: created!.branchId,
          reasonCode: created!.reasonCode,
          note: created!.note,
          untilAt: created!.untilAt ? created!.untilAt.toISOString() : null,
          isActive: created!.isActive,
          updatedAt: created!.updatedAt.toISOString()
        }
      };
    }

    return { ok: true, restriction: null };
  });

  fastify.put('/api/staff/availability/equipment', async (request, reply) => {
    const body = parseBody(upsertBranchEquipmentSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const branch = await loadPickupLocationById(db, body.branchId, merchantId);
    if (!branch) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
    }

    const [existing] = await db
      .select()
      .from(branchEquipmentStatus)
      .where(
        and(
          eq(branchEquipmentStatus.branchId, body.branchId),
          eq(branchEquipmentStatus.equipmentCode, body.equipmentCode)
        )
      )
      .limit(1);

    if (existing?.maintenanceRestrictionActive && body.isOperational) {
      throw conflict(
        'MAINTENANCE_RESTRICTION_ACTIVE',
        existing.maintenanceRestrictionReason ||
          'Equipment has an active maintenance out-of-service restriction. Close the repair ticket before restoring service.'
      );
    }

    const [saved] = await db
      .insert(branchEquipmentStatus)
      .values({
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        isOperational: existing?.maintenanceRestrictionActive ? false : body.isOperational,
        note: body.note ?? null,
        updatedAt: new Date()
      })
      .onConflictDoUpdate({
        target: [branchEquipmentStatus.branchId, branchEquipmentStatus.equipmentCode],
        set: {
          equipmentName: body.equipmentName,
          isOperational: existing?.maintenanceRestrictionActive ? false : body.isOperational,
          note: body.note ?? null,
          updatedAt: new Date()
        }
      })
      .returning();

    return {
      equipment: {
        id: saved!.id,
        merchantId: saved!.merchantId,
        branchId: saved!.branchId,
        equipmentCode: saved!.equipmentCode,
        equipmentName: saved!.equipmentName,
        isOperational: saved!.isOperational,
        note: saved!.note,
        operationalStatus: saved!.operationalStatus,
        readinessSource: saved!.readinessSource,
        manualOverrideActive: saved!.manualOverrideActive,
        maintenanceRestrictionActive: saved!.maintenanceRestrictionActive,
        maintenanceRestrictionReason: saved!.maintenanceRestrictionReason,
        activeMaintenanceTicketId: saved!.activeMaintenanceTicketId,
        updatedAt: saved!.updatedAt.toISOString()
      }
    };
  });

  fastify.put('/api/staff/availability/ingredients', async (request, reply) => {
    const body = parseBody(upsertBranchIngredientStockSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides'],
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const branch = await loadPickupLocationById(db, body.branchId, merchantId);
    if (!branch) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
    }

    const now = new Date();
    const saved = await db.transaction(async (tx) => {
      const loc = await ensureBranchStockroomLocation(tx, merchantId, body.branchId);
      const item = await ensureInventoryItem(tx, merchantId, {
        itemCode: body.ingredientCode,
        itemName: body.ingredientName,
        itemType: inferItemTypeFromCode(body.ingredientCode),
        unit: body.unit
      });

      const existingLots = await tx
        .select()
        .from(inventoryLots)
        .where(
          and(
            eq(inventoryLots.merchantId, merchantId),
            eq(inventoryLots.locationId, loc.id),
            eq(inventoryLots.itemCode, body.ingredientCode)
          )
        )
        .for('update');

      const otherOnHand = existingLots
        .filter((l) => l.lotNumber !== 'MANUAL-PILOT' && l.status === 'available' && (!l.expiresAt || l.expiresAt > now))
        .reduce((s, l) => s + l.quantityOnHand, 0);
      const targetPilotOnHand = roundQty(Math.max(0, body.onHandQuantity - otherOnHand));
      const pilotLot = existingLots.find((l) => l.lotNumber === 'MANUAL-PILOT');

      if (pilotLot) {
        const deltaOnHand = roundQty(targetPilotOnHand - pilotLot.quantityOnHand);
        const deltaReserved = roundQty(body.reservedQuantity - pilotLot.quantityReserved);
        await tx
          .update(inventoryLots)
          .set({
            quantityOnHand: targetPilotOnHand,
            quantityReserved: body.reservedQuantity,
            status: targetPilotOnHand <= 1e-6 ? 'depleted' : 'available',
            updatedAt: now
          })
          .where(eq(inventoryLots.id, pilotLot.id));

        if (Math.abs(deltaOnHand) > 1e-6 || Math.abs(deltaReserved) > 1e-6) {
          await recordLotMovement(tx, {
            merchantId,
            locationId: loc.id,
            branchId: body.branchId,
            itemId: item.id,
            itemCode: body.ingredientCode,
            lotId: pilotLot.id,
            movementType: 'manual_adjustment',
            quantityDelta: deltaOnHand,
            reservedDelta: deltaReserved,
            resultingOnHand: targetPilotOnHand,
            resultingReserved: body.reservedQuantity,
            unitCostMicroCents: pilotLot.unitCostMicroCents,
            valuationMethod: 'fifo',
            referenceType: 'pilot_availability_set',
            referenceId: pilotLot.id,
            idempotencyKey: `pilot-set:${pilotLot.id}:${now.getTime()}:${Math.random().toString(36).slice(2, 7)}`,
            reason: 'Pilot ingredient stock update',
            actorUserId: scoped.staff.staffUserId
          });
        }
      } else {
        const [createdLot] = await tx
          .insert(inventoryLots)
          .values({
            merchantId,
            locationId: loc.id,
            branchId: body.branchId,
            itemId: item.id,
            itemCode: body.ingredientCode,
            lotNumber: 'MANUAL-PILOT',
            sourceType: 'manual_adjustment',
            status: targetPilotOnHand <= 1e-6 ? 'depleted' : 'available',
            initialQuantity: targetPilotOnHand,
            quantityOnHand: targetPilotOnHand,
            quantityReserved: body.reservedQuantity,
            unitCostMicroCents: item.defaultUnitCostMicroCents,
            costStatus: item.costStatus,
            createdByUserId: scoped.staff.staffUserId
          })
          .returning();

        if (createdLot && (targetPilotOnHand > 0 || body.reservedQuantity > 0)) {
          await recordLotMovement(tx, {
            merchantId,
            locationId: loc.id,
            branchId: body.branchId,
            itemId: item.id,
            itemCode: body.ingredientCode,
            lotId: createdLot.id,
            movementType: 'manual_adjustment',
            quantityDelta: targetPilotOnHand,
            reservedDelta: body.reservedQuantity,
            resultingOnHand: targetPilotOnHand,
            resultingReserved: body.reservedQuantity,
            unitCostMicroCents: createdLot.unitCostMicroCents,
            valuationMethod: 'fifo',
            referenceType: 'pilot_availability_set',
            referenceId: createdLot.id,
            idempotencyKey: `pilot-init:${createdLot.id}:${now.getTime()}`,
            reason: 'Pilot ingredient stock initialized',
            actorUserId: scoped.staff.staffUserId
          });
        }
      }

      await syncBranchIngredientStockProjection(tx, {
        merchantId,
        branchId: body.branchId,
        itemCode: body.ingredientCode,
        itemName: body.ingredientName,
        unit: body.unit,
        forceTrackingEnabled: body.isTrackingEnabled,
        now
      });

      const [row] = await tx
        .select()
        .from(branchIngredientStocks)
        .where(
          and(
            eq(branchIngredientStocks.branchId, body.branchId),
            eq(branchIngredientStocks.ingredientCode, body.ingredientCode)
          )
        )
        .limit(1);
      return row!;
    });

      return {
        ingredient: {
          id: saved!.id,
          merchantId: saved!.merchantId,
          branchId: saved!.branchId,
          ingredientCode: saved!.ingredientCode,
          ingredientName: saved!.ingredientName,
          unit: saved!.unit as RecipeUnit,
          onHandQuantity: saved!.onHandQuantity,
          reservedQuantity: saved!.reservedQuantity,
          availableQuantity: Math.max(0, saved!.onHandQuantity - saved!.reservedQuantity),
          isTrackingEnabled: saved!.isTrackingEnabled,
          updatedAt: saved!.updatedAt.toISOString()
        }
      };
    });

  // ---------------------------------------------------------------------------
  // Module 6: Menu Discount Management
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/discounts', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.read'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(menuDiscounts)
      .where(eq(menuDiscounts.merchantId, scoped.merchant.merchantId))
      .orderBy(desc(menuDiscounts.isActive), desc(menuDiscounts.priority), desc(menuDiscounts.createdAt));
    const now = new Date();
    return { discounts: rows.map((r) => mapMenuDiscountRowToDto(r, now)) };
  });

  fastify.post('/api/staff/discounts', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'catalog.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(upsertMenuDiscountSchema, request.body);

    if (body.code) {
      const [dup] = await db
        .select({ id: menuDiscounts.id })
        .from(menuDiscounts)
        .where(and(eq(menuDiscounts.merchantId, merchantId), eq(menuDiscounts.code, body.code)))
        .limit(1);
      if (dup) {
        throw conflict('DISCOUNT_CODE_EXISTS', `Discount promo code ${body.code} already exists.`);
      }
    }

    const [created] = await db
      .insert(menuDiscounts)
      .values({
        merchantId,
        code: body.code ?? null,
        name: body.name,
        description: body.description,
        discountType: body.discountType,
        scopeType: body.scopeType,
        targetCategoryIdsJson: body.targetCategoryIds,
        targetProductIdsJson: body.targetProductIds,
        branchIdsJson: body.branchIds ?? null,
        valueBps: body.valueBps,
        valueCents: body.valueCents,
        buyQuantity: body.buyQuantity ?? null,
        getQuantity: body.getQuantity ?? null,
        getDiscountBps: body.getDiscountBps ?? null,
        minOrderCents: body.minOrderCents,
        maxDiscountCents: body.maxDiscountCents ?? null,
        priority: body.priority,
        isStackable: body.isStackable,
        isActive: body.isActive,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        daysOfWeekJson: body.daysOfWeek ?? null,
        dailyStartTime: body.dailyStartTime ?? null,
        dailyEndTime: body.dailyEndTime ?? null,
        maxRedemptions: body.maxRedemptions ?? null,
        maxPerCustomer: body.maxPerCustomer ?? null,
        createdByUserId: scoped.staff.staffUserId
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'catalog.discount.created',
      targetType: 'menu_discount',
      targetId: created!.id,
      metadata: {
        name: created!.name,
        code: created!.code,
        discountType: created!.discountType,
        scopeType: created!.scopeType
      }
    });

    return reply.status(201).send({ discount: mapMenuDiscountRowToDto(created!) });
  });

  fastify.patch<{ Params: { discountId: string } }>(
    '/api/staff/discounts/:discountId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const discountId = parseUuid(request.params.discountId, 'discountId');
      const body = parseBody(upsertMenuDiscountSchema.partial(), request.body);

      const [existing] = await db
        .select()
        .from(menuDiscounts)
        .where(and(eq(menuDiscounts.id, discountId), eq(menuDiscounts.merchantId, merchantId)))
        .limit(1);
      if (!existing) {
        throw notFound('DISCOUNT_NOT_FOUND', 'Menu discount rule not found.');
      }

      if (body.code && body.code !== existing.code) {
        const [dup] = await db
          .select({ id: menuDiscounts.id })
          .from(menuDiscounts)
          .where(and(eq(menuDiscounts.merchantId, merchantId), eq(menuDiscounts.code, body.code)))
          .limit(1);
        if (dup) {
          throw conflict('DISCOUNT_CODE_EXISTS', `Discount promo code ${body.code} already exists.`);
        }
      }

      const [updated] = await db
        .update(menuDiscounts)
        .set({
          ...(body.code !== undefined ? { code: body.code } : {}),
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.discountType !== undefined ? { discountType: body.discountType } : {}),
          ...(body.scopeType !== undefined ? { scopeType: body.scopeType } : {}),
          ...(body.targetCategoryIds !== undefined
            ? { targetCategoryIdsJson: body.targetCategoryIds }
            : {}),
          ...(body.targetProductIds !== undefined
            ? { targetProductIdsJson: body.targetProductIds }
            : {}),
          ...(body.branchIds !== undefined ? { branchIdsJson: body.branchIds } : {}),
          ...(body.valueBps !== undefined ? { valueBps: body.valueBps } : {}),
          ...(body.valueCents !== undefined ? { valueCents: body.valueCents } : {}),
          ...(body.buyQuantity !== undefined ? { buyQuantity: body.buyQuantity } : {}),
          ...(body.getQuantity !== undefined ? { getQuantity: body.getQuantity } : {}),
          ...(body.getDiscountBps !== undefined ? { getDiscountBps: body.getDiscountBps } : {}),
          ...(body.minOrderCents !== undefined ? { minOrderCents: body.minOrderCents } : {}),
          ...(body.maxDiscountCents !== undefined
            ? { maxDiscountCents: body.maxDiscountCents }
            : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          ...(body.isStackable !== undefined ? { isStackable: body.isStackable } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.startsAt !== undefined
            ? { startsAt: body.startsAt ? new Date(body.startsAt) : null }
            : {}),
          ...(body.endsAt !== undefined
            ? { endsAt: body.endsAt ? new Date(body.endsAt) : null }
            : {}),
          ...(body.daysOfWeek !== undefined ? { daysOfWeekJson: body.daysOfWeek } : {}),
          ...(body.dailyStartTime !== undefined ? { dailyStartTime: body.dailyStartTime } : {}),
          ...(body.dailyEndTime !== undefined ? { dailyEndTime: body.dailyEndTime } : {}),
          ...(body.maxRedemptions !== undefined ? { maxRedemptions: body.maxRedemptions } : {}),
          ...(body.maxPerCustomer !== undefined ? { maxPerCustomer: body.maxPerCustomer } : {}),
          updatedAt: new Date()
        })
        .where(and(eq(menuDiscounts.id, discountId), eq(menuDiscounts.merchantId, merchantId)))
        .returning();

      return { discount: mapMenuDiscountRowToDto(updated!) };
    }
  );

  fastify.delete<{ Params: { discountId: string } }>(
    '/api/staff/discounts/:discountId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'catalog.write']
      });
      if (!scoped) return;
      const discountId = parseUuid(request.params.discountId, 'discountId');
      const deleted = await db
        .delete(menuDiscounts)
        .where(
          and(
            eq(menuDiscounts.id, discountId),
            eq(menuDiscounts.merchantId, scoped.merchant.merchantId)
          )
        )
        .returning({ id: menuDiscounts.id });
      if (deleted.length === 0) {
        throw notFound('DISCOUNT_NOT_FOUND', 'Menu discount rule not found.');
      }
      return { ok: true };
    }
  );
}
