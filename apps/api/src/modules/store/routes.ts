import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  branchProductOverrideSchema,
  createStaffUserSchema,
  updatePickupLocationSchema,
  updateStoreSettingsSchema,
  upsertExchangeRateSchema
} from '@coffee/shared';
import { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { branchProductOverrides, merchantExchangeRates } from '../../db/platformTenancySchema.js';
import { merchants } from '../../db/merchantsSchema.js';
import { pickupLocations, products, storeSettings } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  loadPickupLocationById,
  loadPickupLocations,
  loadStoreSettings
} from '../catalog/queries.js';
import { assertWithinBranchLimit } from '../entitlements/guard.js';
import { requireActiveMerchant, resolveRequestLocale } from '../tenancy/resolver.js';

const createPickupLocationSchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(1).max(120),
  district: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(250),
  pickupInstructions: z.string().trim().min(1).max(400),
  operatingHoursText: z.string().trim().min(1).max(120).default('Mon-Sun: 7:00 AM - 8:00 PM'),
  latitude: z.number().min(-90).max(90).default(11.5564),
  longitude: z.number().min(-180).max(180).default(104.9282),
  isOpen: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  translationsJson: z.record(z.unknown()).nullable().optional()
});

void createStaffUserSchema;

export function registerStoreRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get('/api/store', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const locale = resolveRequestLocale(request, merchant.defaultLocale);

    const [store, locations] = await Promise.all([
      loadStoreSettings(db, merchant.merchantId, locale),
      loadPickupLocations(db, merchant.merchantId, locale)
    ]);
    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    return { store, locations };
  });

  fastify.get('/api/locations', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const locale = resolveRequestLocale(request, merchant.defaultLocale);

    const locations = await loadPickupLocations(db, merchant.merchantId, locale);
    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    return { locations };
  });

  fastify.post('/api/staff/locations', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.branches.manage',
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const withinLimit = await assertWithinBranchLimit(db, scoped.merchant.merchantId, reply);
    if (!withinLimit) return;

    const body = parseBody(createPickupLocationSchema, request.body);

    const [existing] = await db
      .select({ id: pickupLocations.id })
      .from(pickupLocations)
      .where(
        and(
          eq(pickupLocations.merchantId, scoped.merchant.merchantId),
          eq(pickupLocations.slug, body.slug)
        )
      )
      .limit(1);
    if (existing) {
      throw conflict('BRANCH_SLUG_EXISTS', 'A branch with this slug already exists for this merchant.');
    }

    const [created] = await db
      .insert(pickupLocations)
      .values({
        merchantId: scoped.merchant.merchantId,
        slug: body.slug,
        name: body.name,
        district: body.district,
        address: body.address,
        pickupInstructions: body.pickupInstructions,
        operatingHoursText: body.operatingHoursText,
        latitude: body.latitude,
        longitude: body.longitude,
        isOpen: body.isOpen,
        isDefault: body.isDefault,
        translationsJson: body.translationsJson ?? null
      })
      .returning({ id: pickupLocations.id });

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      branchId: created!.id,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'branch.created',
      targetType: 'pickup_location',
      targetId: created!.id,
      metadata: { slug: body.slug, name: body.name }
    });

    const location = await loadPickupLocationById(db, created!.id, scoped.merchant.merchantId);
    reply.code(201);
    return { location };
  });

  fastify.patch<{ Params: { locationId: string } }>(
    '/api/staff/locations/:locationId',
    async (request, reply) => {
      const locationId = parseUuid(request.params.locationId, 'locationId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.branches.manage',
        branchId: locationId,
        allowApprovedMerchant: true
      });
      if (!scoped) return;

      const body = parseBody(updatePickupLocationSchema, request.body);

      const [updated] = await db
        .update(pickupLocations)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.district !== undefined ? { district: body.district } : {}),
          ...(body.address !== undefined ? { address: body.address } : {}),
          ...(body.pickupInstructions !== undefined
            ? { pickupInstructions: body.pickupInstructions }
            : {}),
          ...(body.operatingHoursText !== undefined
            ? { operatingHoursText: body.operatingHoursText }
            : {}),
          ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(
          and(
            eq(pickupLocations.id, locationId),
            eq(pickupLocations.merchantId, scoped.merchant.merchantId)
          )
        )
        .returning({ id: pickupLocations.id });

      if (!updated) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup location not found.');
      }

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        branchId: locationId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'branch.updated',
        targetType: 'pickup_location',
        targetId: locationId,
        metadata: { ...body }
      });

      const location = await loadPickupLocationById(db, locationId, scoped.merchant.merchantId);
      return { location };
    }
  );

  fastify.put<{ Params: { locationId: string; productId: string } }>(
    '/api/staff/locations/:locationId/products/:productId',
    async (request, reply) => {
      const locationId = parseUuid(request.params.locationId, 'locationId');
      const productId = parseUuid(request.params.productId, 'productId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.overrides', 'catalog.write', 'catalog.availability.toggle'],
        branchId: locationId
      });
      if (!scoped) return;

      const body = parseBody(branchProductOverrideSchema, request.body);

      const [[branch], [product]] = await Promise.all([
        db
          .select({ id: pickupLocations.id })
          .from(pickupLocations)
          .where(
            and(
              eq(pickupLocations.id, locationId),
              eq(pickupLocations.merchantId, scoped.merchant.merchantId)
            )
          )
          .limit(1),
        db
          .select({ id: products.id })
          .from(products)
          .where(
            and(eq(products.id, productId), eq(products.merchantId, scoped.merchant.merchantId))
          )
          .limit(1)
      ]);
      if (!branch || !product) {
        throw notFound('BRANCH_OR_PRODUCT_NOT_FOUND', 'Branch or product not found for merchant.');
      }

      const [override] = await db
        .insert(branchProductOverrides)
        .values({
          merchantId: scoped.merchant.merchantId,
          branchId: locationId,
          productId,
          isAvailable: body.isAvailable ?? null,
          priceOverrideCents: body.priceOverrideCents ?? null,
          updatedAt: new Date()
        })
        .onConflictDoUpdate({
          target: [branchProductOverrides.branchId, branchProductOverrides.productId],
          set: {
            ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
            ...(body.priceOverrideCents !== undefined
              ? { priceOverrideCents: body.priceOverrideCents }
              : {}),
            updatedAt: new Date()
          }
        })
        .returning();

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        branchId: locationId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'branch.product_override.updated',
        targetType: 'branch_product_override',
        targetId: `${locationId}:${productId}`,
        metadata: {
          productId,
          isAvailable: override!.isAvailable,
          priceOverrideCents: override!.priceOverrideCents
        }
      });

      return {
        override: {
          id: override!.id,
          merchantId: override!.merchantId,
          branchId: override!.branchId,
          productId: override!.productId,
          isAvailable: override!.isAvailable,
          priceOverrideCents: override!.priceOverrideCents,
          updatedAt: override!.updatedAt.toISOString()
        }
      };
    }
  );

  fastify.patch('/api/staff/store', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.settings.write',
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    const body = parseBody(updateStoreSettingsSchema, request.body);

    const [updated] = await db
      .update(storeSettings)
      .set({
        ...(body.storeName !== undefined ? { storeName: body.storeName } : {}),
        ...(body.tagline !== undefined ? { tagline: body.tagline } : {}),
        ...(body.pickupAddress !== undefined ? { pickupAddress: body.pickupAddress } : {}),
        ...(body.pickupInstructions !== undefined
          ? { pickupInstructions: body.pickupInstructions }
          : {}),
        ...(body.operatingHoursText !== undefined
          ? { operatingHoursText: body.operatingHoursText }
          : {}),
        ...(body.isOpen !== undefined ? { isOpen: body.isOpen } : {}),
        ...(body.baseCurrency !== undefined
          ? { baseCurrency: body.baseCurrency, currency: body.baseCurrency }
          : {}),
        ...(body.checkoutCurrencies !== undefined
          ? { checkoutCurrencies: body.checkoutCurrencies }
          : {}),
        ...(body.defaultLocale !== undefined ? { defaultLocale: body.defaultLocale } : {}),
        ...(body.translationsJson !== undefined ? { translationsJson: body.translationsJson } : {}),
        updatedAt: new Date()
      })
      .where(eq(storeSettings.merchantId, scoped.merchant.merchantId))
      .returning({ id: storeSettings.id });

    if (!updated) {
      throw notFound('STORE_SETTINGS_NOT_FOUND', 'Store settings missing for merchant.');
    }

    if (
      body.storeName !== undefined ||
      body.baseCurrency !== undefined ||
      body.checkoutCurrencies !== undefined ||
      body.defaultLocale !== undefined ||
      body.translationsJson !== undefined
    ) {
      await db
        .update(merchants)
        .set({
          ...(body.storeName !== undefined ? { name: body.storeName } : {}),
          ...(body.baseCurrency !== undefined ? { baseCurrency: body.baseCurrency } : {}),
          ...(body.checkoutCurrencies !== undefined
            ? { checkoutCurrencies: body.checkoutCurrencies }
            : {}),
          ...(body.defaultLocale !== undefined ? { defaultLocale: body.defaultLocale } : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(eq(merchants.id, scoped.merchant.merchantId));
    }

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'store.settings.updated',
      targetType: 'store_settings',
      targetId: scoped.merchant.merchantId,
      metadata: { ...body }
    });

    const store = await loadStoreSettings(db, scoped.merchant.merchantId);
    return { store };
  });

  fastify.get('/api/staff/exchange-rates', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.settings.read', 'merchant.exchange_rates.manage'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const rows = await db
      .select()
      .from(merchantExchangeRates)
      .where(eq(merchantExchangeRates.merchantId, scoped.merchant.merchantId))
      .orderBy(desc(merchantExchangeRates.effectiveAt), desc(merchantExchangeRates.createdAt))
      .limit(20);

    return {
      rates: rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        fromCurrency: r.fromCurrency.trim() as 'USD' | 'KHR',
        toCurrency: r.toCurrency.trim() as 'USD' | 'KHR',
        rate: r.rate,
        roundingStep: r.roundingStep,
        effectiveAt: r.effectiveAt.toISOString(),
        createdByUserId: r.createdByUserId
      }))
    };
  });

  fastify.post('/api/staff/exchange-rates', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.exchange_rates.manage', 'merchant.settings.write'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;

    const body = parseBody(upsertExchangeRateSchema, request.body);

    const [created] = await db
      .insert(merchantExchangeRates)
      .values({
        merchantId: scoped.merchant.merchantId,
        fromCurrency: body.fromCurrency,
        toCurrency: body.toCurrency,
        rate: body.rate,
        roundingStep: body.roundingStep,
        createdByUserId: scoped.staff.staffUserId
      })
      .returning();

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'exchange_rate.updated',
      targetType: 'merchant_exchange_rate',
      targetId: created!.id,
      metadata: { ...body }
    });

    reply.code(201);
    return {
      rate: {
        id: created!.id,
        merchantId: created!.merchantId,
        fromCurrency: created!.fromCurrency.trim() as 'USD' | 'KHR',
        toCurrency: created!.toCurrency.trim() as 'USD' | 'KHR',
        rate: created!.rate,
        roundingStep: created!.roundingStep,
        effectiveAt: created!.effectiveAt.toISOString(),
        createdByUserId: created!.createdByUserId
      }
    };
  });
}
