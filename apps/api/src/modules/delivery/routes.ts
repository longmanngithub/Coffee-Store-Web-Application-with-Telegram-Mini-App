import { createHash, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignDriverSchema,
  bulkBranchDeliverySetupSchema,
  createBranchDeliveryZoneSchema,
  createCustomerAddressSchema,
  createDriverDocumentSchema,
  createDriverExpenseSchema,
  createDriverSafetyCheckSchema,
  createVehicleSchema,
  DEFAULT_BRANCH_TIMEZONE,
  deliveryFailedAttemptSchema,
  deliveryQuoteRequestSchema,
  deliveryReturnSchema,
  driverStatusAdvanceSchema,
  pairTrackingDeviceSchema,
  redeemDriverOnboardSchema,
  reissueDeliveryPinSchema,
  reviewDriverExpenseSchema,
  toBranchLocalDate,
  updateBranchDeliveryConfigSchema,
  updateBranchDeliveryZoneSchema,
  updateCustomerAddressSchema,
  updateDriverAvailabilitySchema,
  updateMerchantDeliveryDefaultsSchema,
  updateVehicleSchema,
  upsertDriverProfileSchema,
  verifyCodHandoverSchema,
  verifyDeliveryPinSchema
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { membershipBranchScopes, merchantMemberships, paymentVerifications } from '../../db/platformTenancySchema.js';
import { posCashMovements, posRegisterSessions } from '../../db/operationsPosSchema.js';
import { staffPrivateMediaFiles } from '../../db/staffOpsSchema.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  customerDeliveryAddresses,
  deliveryAssignmentEvents,
  deliveryAssignments,
  deliveryVehicles,
  driverDocuments,
  driverExpenses,
  driverProfiles,
  driverSafetyChecks,
  driverTrackingDevices,
  merchantDeliveryDefaults
} from '../../db/deliveryLogisticsSchema.js';
import {
  cartItemOptions,
  cartItems,
  carts,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations
} from '../../db/schema.js';
import { finalizePassAndLoyaltyForOrderMilestone } from '../loyalty/service.js';
import { ensureOrderReceiptSnapshot } from '../orders/operations.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { fetchPrivateSupabaseObject, parseImageDataUrl } from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { loadOrdersDtos } from '../orders/queries.js';
import { recordSchedulerRun } from '../ops/diagnostics.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';
import {
  advanceAssignmentByDriver,
  assignOrReassignDriver,
  completeDeliveryWithPin,
  hydrateDeliveryAssignmentsByOrderIds,
  recordFailedAttemptOrReturn,
  reissueDeliveryHandoffPin
} from './dispatchService.js';
import {
  assertCanManageMemberInScope,
  evaluateDriverEligibility,
  generateDriverOnboardingQr,
  getBranchDeliveryConfigs,
  getBranchDeliveryReadiness,
  listBranchDriversWithEligibility,
  pairDriverTrackingDevice,
  redeemDriverOnboardingToken,
  reviewDriverExpense,
  revokeDriverTrackingDevice,
  savePrivateDeliveryMedia
} from './driverOpsService.js';
import {
  getCustomerDeliveryTrackingView,
  getDispatcherFleetView,
  ingestOwnTracksLocation,
  purgeExpiredDriverLocations,
  selectPrimaryTrackableAssignment
} from './owntracksIngest.js';
import {
  evaluateDeliveryQuote,
  getOrDefaultMerchantDeliveryDefaults,
  type CartQuoteLineInput
} from './quoteEngine.js';
import { resolveRuntimeAutomationSecrets } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';

export function registerDeliveryRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub,
  telegramNotifier?: TelegramNotifier,
  emailSender?: EmailSender,
  telegramAppBaseUrl?: string,
  evidenceStorageFetch?: typeof fetch,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  // ---------------------------------------------------------------------------
  // 1. OwnTracks HTTP Mode Ingest (HTTPS device auth, no session cookie/CSRF)
  // ---------------------------------------------------------------------------
  fastify.post(
    '/api/delivery/tracking/owntracks',
    {
      config: {
        rateLimit: {
          max: 120,
          timeWindow: '1 minute',
          keyGenerator: (request) => {
            const rawAuth = request.headers.authorization;
            const rawSecret = headerDeviceSecretOrStr(request.headers['x-owntracks-secret']);
            const credential = rawSecret || rawAuth;
            if (credential) {
              return `owntracks:${createHash('sha256').update(credential).digest('hex').slice(0, 24)}`;
            }
            return `owntracks-ip:${request.ip}`;
          }
        }
      }
    },
    async (request, reply) => {
      const headerSecret = request.headers['x-owntracks-secret'];
      const result = await ingestOwnTracksLocation(db, {
        authHeader: request.headers.authorization,
        headerDeviceSecret: typeof headerDeviceSecretOrStr(headerSecret) === 'string' ? headerDeviceSecretOrStr(headerSecret) : undefined,
        rawBody: request.body
      });
      reply.header('X-Delivery-Ingest-Status', result.reason);
      return [];
    }
  );

  function headerDeviceSecretOrStr(val: string | string[] | undefined): string | undefined {
    return Array.isArray(val) ? val[0] : val;
  }

  // ---------------------------------------------------------------------------
  // 2. Customer Saved Delivery Addresses, Quoting & Live Tracking
  // ---------------------------------------------------------------------------
  fastify.get('/api/customer/addresses', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;

    const rows = await db
      .select()
      .from(customerDeliveryAddresses)
      .where(
        and(
          eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
          eq(customerDeliveryAddresses.customerId, auth.customerId)
        )
      )
      .orderBy(desc(customerDeliveryAddresses.isDefault), desc(customerDeliveryAddresses.updatedAt));

    return {
      addresses: rows.map((r) => ({
        ...r,
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString()
      }))
    };
  });

  fastify.post('/api/customer/addresses', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(createCustomerAddressSchema, request.body);

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    const created = await db.transaction(async (tx) => {
      if (body.isDefault) {
        await tx
          .update(customerDeliveryAddresses)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
              eq(customerDeliveryAddresses.customerId, auth.customerId)
            )
          );
      }

      const [row] = await tx
        .insert(customerDeliveryAddresses)
        .values({
          merchantId: merchant.merchantId,
          customerId: auth.customerId,
          label: body.label,
          recipientName: body.recipientName ?? null,
          contactPhone: body.contactPhone ?? null,
          addressLine: body.addressLine,
          landmark: body.landmark ?? null,
          deliveryInstructions: body.deliveryInstructions ?? null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          isDefault: body.isDefault
        })
        .returning();
      return row!;
    });

    return reply.status(201).send({
      address: {
        ...created,
        lastUsedAt: created.lastUsedAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString()
      }
    });
  });

  fastify.patch<{ Params: { addressId: string } }>(
    '/api/customer/addresses/:addressId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const addressId = parseUuid(request.params.addressId, 'addressId');
      const body = parseBody(updateCustomerAddressSchema, request.body);

      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(customerDeliveryAddresses)
          .where(
            and(
              eq(customerDeliveryAddresses.id, addressId),
              eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
              eq(customerDeliveryAddresses.customerId, auth.customerId)
            )
          )
          .limit(1);

        if (!existing) {
          throw notFound('ADDRESS_NOT_FOUND', 'Saved delivery address not found.');
        }

        if (body.isDefault) {
          await tx
            .update(customerDeliveryAddresses)
            .set({ isDefault: false, updatedAt: new Date() })
            .where(
              and(
                eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
                eq(customerDeliveryAddresses.customerId, auth.customerId)
              )
            );
        }

        const [saved] = await tx
          .update(customerDeliveryAddresses)
          .set({
            ...(body.label !== undefined ? { label: body.label } : {}),
            ...(body.recipientName !== undefined ? { recipientName: body.recipientName } : {}),
            ...(body.contactPhone !== undefined ? { contactPhone: body.contactPhone } : {}),
            ...(body.addressLine !== undefined ? { addressLine: body.addressLine } : {}),
            ...(body.landmark !== undefined ? { landmark: body.landmark } : {}),
            ...(body.deliveryInstructions !== undefined
              ? { deliveryInstructions: body.deliveryInstructions }
              : {}),
            ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
            ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
            ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
            updatedAt: new Date()
          })
          .where(eq(customerDeliveryAddresses.id, addressId))
          .returning();
        return saved!;
      });

      return {
        address: {
          ...updated,
          lastUsedAt: updated.lastUsedAt?.toISOString() ?? null,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString()
        }
      };
    }
  );

  fastify.delete<{ Params: { addressId: string } }>(
    '/api/customer/addresses/:addressId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const addressId = parseUuid(request.params.addressId, 'addressId');

      const deleted = await db
        .delete(customerDeliveryAddresses)
        .where(
          and(
            eq(customerDeliveryAddresses.id, addressId),
            eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
            eq(customerDeliveryAddresses.customerId, auth.customerId)
          )
        )
        .returning({ id: customerDeliveryAddresses.id });

      if (deleted.length === 0) {
        throw notFound('ADDRESS_NOT_FOUND', 'Saved delivery address not found.');
      }
      return { deleted: true };
    }
  );

  fastify.post('/api/delivery/quote', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(deliveryQuoteRequestSchema, request.body);

    let lat = body.latitude ?? null;
    let lng = body.longitude ?? null;
    if (body.addressId && (lat === null || lng === null)) {
      const [addr] = await db
        .select()
        .from(customerDeliveryAddresses)
        .where(
          and(
            eq(customerDeliveryAddresses.id, body.addressId),
            eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
            eq(customerDeliveryAddresses.customerId, auth.customerId)
          )
        )
        .limit(1);
      if (!addr) {
        throw notFound('ADDRESS_NOT_FOUND', 'Saved delivery address not found.');
      }
      lat = addr.latitude;
      lng = addr.longitude;
    }

    const [cart] = await db
      .select({ id: carts.id })
      .from(carts)
      .where(and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, auth.customerId)))
      .limit(1);

    const itemRows = cart
      ? await db
          .select()
          .from(cartItems)
          .where(eq(cartItems.cartId, cart.id))
          .orderBy(asc(cartItems.createdAt))
      : [];

    if (itemRows.length === 0) {
      throw badRequest('EMPTY_CART', 'Your cart is empty.');
    }

    const optRows = await db
      .select()
      .from(cartItemOptions)
      .where(
        inArray(
          cartItemOptions.cartItemId,
          itemRows.map((i) => i.id)
        )
      );

    const lines: CartQuoteLineInput[] = itemRows.map((item) => {
      const opts = optRows.filter((o) => o.cartItemId === item.id);
      const optionQuantities: Record<string, number> = {};
      for (const o of opts) {
        optionQuantities[o.optionValueId] = o.quantity;
      }
      return {
        productId: item.productId,
        quantity: item.quantity,
        optionValueIds: opts.map((o) => o.optionValueId),
        optionQuantities,
        allocatedUnitPriceCents: item.allocatedUnitPriceCents
      };
    });

    const quote = await evaluateDeliveryQuote(db, {
      merchantId: merchant.merchantId,
      latitude: lat,
      longitude: lng,
      preferredBranchId: body.preferredBranchId ?? null,
      lines,
      checkoutCurrency: body.checkoutCurrency,
      tipCents: body.tipCents
    });

    const { selectedCandidate: _drop, ...dto } = quote;
    return dto;
  });

  fastify.get<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/delivery-tracking',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      return getCustomerDeliveryTrackingView(db, {
        merchantId: merchant.merchantId,
        orderId,
        customerId: auth.customerId
      });
    }
  );

  // ---------------------------------------------------------------------------
  // 3. Staff Delivery Configuration, Zones, Bulk Setup & 55-Branch Readiness
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/delivery/config', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.config.read'
    });
    if (!scoped) return;

    const defaults = await getOrDefaultMerchantDeliveryDefaults(db, scoped.merchant.merchantId);
    const branches = await getBranchDeliveryConfigs(db, {
      merchantId: scoped.merchant.merchantId,
      allowedBranchIds:
        scoped.access.branchScopeMode === 'all_branches' ? null : scoped.access.allowedBranchIds
    });

    return {
      defaults: {
        merchantId: defaults.merchantId,
        deliveryEnabledDefault: defaults.deliveryEnabledDefault,
        feeType: defaults.feeType,
        flatFeeCents: defaults.flatFeeCents,
        distanceTiers: defaults.distanceTiersJson,
        minOrderCents: defaults.minOrderCents,
        freeDeliveryThresholdCents: defaults.freeDeliveryThresholdCents,
        maxActiveDeliveriesPerBranch: defaults.maxActiveDeliveriesPerBranch,
        defaultHours: defaults.defaultHoursJson,
        defaultRadiusKm: defaults.defaultRadiusKm,
        requireVehicle: defaults.requireVehicle,
        requireValidDocuments: defaults.requireValidDocuments,
        requirePreshiftSafetyCheck: defaults.requirePreshiftSafetyCheck,
        pinExpiryMinutes: defaults.pinExpiryMinutes,
        locationTtlMinutes: defaults.locationTtlMinutes,
        staleThresholdSeconds: defaults.staleThresholdSeconds,
        updatedAt: defaults.updatedAt.toISOString()
      },
      branches
    };
  });

  fastify.put('/api/staff/delivery/defaults', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.config.manage'
    });
    if (!scoped) return;
    const body = parseBody(updateMerchantDeliveryDefaultsSchema, request.body);
    const now = new Date();
    const existing = await getOrDefaultMerchantDeliveryDefaults(db, scoped.merchant.merchantId);

    const [saved] = await db
      .insert(merchantDeliveryDefaults)
      .values({
        merchantId: scoped.merchant.merchantId,
        deliveryEnabledDefault: body.deliveryEnabledDefault ?? existing.deliveryEnabledDefault,
        feeType: body.feeType ?? existing.feeType,
        flatFeeCents: body.flatFeeCents ?? existing.flatFeeCents,
        distanceTiersJson: body.distanceTiers ?? existing.distanceTiersJson,
        minOrderCents: body.minOrderCents ?? existing.minOrderCents,
        freeDeliveryThresholdCents:
          body.freeDeliveryThresholdCents !== undefined
            ? body.freeDeliveryThresholdCents
            : existing.freeDeliveryThresholdCents,
        maxActiveDeliveriesPerBranch:
          body.maxActiveDeliveriesPerBranch ?? existing.maxActiveDeliveriesPerBranch,
        defaultHoursJson: body.defaultHours ?? existing.defaultHoursJson,
        defaultRadiusKm: body.defaultRadiusKm ?? existing.defaultRadiusKm,
        requireVehicle: body.requireVehicle ?? existing.requireVehicle,
        requireValidDocuments: body.requireValidDocuments ?? existing.requireValidDocuments,
        requirePreshiftSafetyCheck:
          body.requirePreshiftSafetyCheck ?? existing.requirePreshiftSafetyCheck,
        pinExpiryMinutes: body.pinExpiryMinutes ?? existing.pinExpiryMinutes,
        locationTtlMinutes: body.locationTtlMinutes ?? existing.locationTtlMinutes,
        staleThresholdSeconds: body.staleThresholdSeconds ?? existing.staleThresholdSeconds,
        updatedByUserId: scoped.staff.staffUserId,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: merchantDeliveryDefaults.merchantId,
        set: {
          ...(body.deliveryEnabledDefault !== undefined
            ? { deliveryEnabledDefault: body.deliveryEnabledDefault }
            : {}),
          ...(body.feeType !== undefined ? { feeType: body.feeType } : {}),
          ...(body.flatFeeCents !== undefined ? { flatFeeCents: body.flatFeeCents } : {}),
          ...(body.distanceTiers !== undefined ? { distanceTiersJson: body.distanceTiers } : {}),
          ...(body.minOrderCents !== undefined ? { minOrderCents: body.minOrderCents } : {}),
          ...(body.freeDeliveryThresholdCents !== undefined
            ? { freeDeliveryThresholdCents: body.freeDeliveryThresholdCents }
            : {}),
          ...(body.maxActiveDeliveriesPerBranch !== undefined
            ? { maxActiveDeliveriesPerBranch: body.maxActiveDeliveriesPerBranch }
            : {}),
          ...(body.defaultHours !== undefined ? { defaultHoursJson: body.defaultHours } : {}),
          ...(body.defaultRadiusKm !== undefined ? { defaultRadiusKm: body.defaultRadiusKm } : {}),
          ...(body.requireVehicle !== undefined ? { requireVehicle: body.requireVehicle } : {}),
          ...(body.requireValidDocuments !== undefined
            ? { requireValidDocuments: body.requireValidDocuments }
            : {}),
          ...(body.requirePreshiftSafetyCheck !== undefined
            ? { requirePreshiftSafetyCheck: body.requirePreshiftSafetyCheck }
            : {}),
          ...(body.pinExpiryMinutes !== undefined
            ? { pinExpiryMinutes: body.pinExpiryMinutes }
            : {}),
          ...(body.locationTtlMinutes !== undefined
            ? { locationTtlMinutes: body.locationTtlMinutes }
            : {}),
          ...(body.staleThresholdSeconds !== undefined
            ? { staleThresholdSeconds: body.staleThresholdSeconds }
            : {}),
          updatedByUserId: scoped.staff.staffUserId,
          updatedAt: now
        }
      })
      .returning();

    await recordAuditLog(db, {
      merchantId: scoped.merchant.merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'delivery.defaults.updated',
      targetType: 'merchant',
      targetId: scoped.merchant.merchantId,
      metadata: { feeType: saved!.feeType }
    });

    return { defaults: saved };
  });

  fastify.put<{ Params: { branchId: string } }>(
    '/api/staff/delivery/branches/:branchId',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.config.manage',
        branchId
      });
      if (!scoped) return;
      const body = parseBody(updateBranchDeliveryConfigSchema, request.body);
      const now = new Date();

      const [branch] = await db
        .select({ id: pickupLocations.id })
        .from(pickupLocations)
        .where(
          and(
            eq(pickupLocations.id, branchId),
            eq(pickupLocations.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
      }

      const [saved] = await db
        .insert(branchDeliveryConfigs)
        .values({
          merchantId: scoped.merchant.merchantId,
          branchId,
          deliveryEnabled: body.deliveryEnabled ?? false,
          feeTypeOverride: body.feeTypeOverride ?? null,
          flatFeeCentsOverride: body.flatFeeCentsOverride ?? null,
          distanceTiersOverrideJson: body.distanceTiersOverride ?? null,
          minOrderCentsOverride: body.minOrderCentsOverride ?? null,
          freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride ?? null,
          maxActiveDeliveriesOverride: body.maxActiveDeliveriesOverride ?? null,
          hoursOverrideJson: body.hoursOverride ?? null,
          readinessHandoffCheckedAt: body.markHandoffChecked ? now : null,
          readinessHandoffCheckedByUserId: body.markHandoffChecked ? scoped.staff.staffUserId : null,
          updatedByUserId: scoped.staff.staffUserId,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: branchDeliveryConfigs.branchId,
          set: {
            ...(body.deliveryEnabled !== undefined ? { deliveryEnabled: body.deliveryEnabled } : {}),
            ...(body.feeTypeOverride !== undefined ? { feeTypeOverride: body.feeTypeOverride } : {}),
            ...(body.flatFeeCentsOverride !== undefined
              ? { flatFeeCentsOverride: body.flatFeeCentsOverride }
              : {}),
            ...(body.distanceTiersOverride !== undefined
              ? { distanceTiersOverrideJson: body.distanceTiersOverride }
              : {}),
            ...(body.minOrderCentsOverride !== undefined
              ? { minOrderCentsOverride: body.minOrderCentsOverride }
              : {}),
            ...(body.freeDeliveryThresholdCentsOverride !== undefined
              ? { freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride }
              : {}),
            ...(body.maxActiveDeliveriesOverride !== undefined
              ? { maxActiveDeliveriesOverride: body.maxActiveDeliveriesOverride }
              : {}),
            ...(body.hoursOverride !== undefined ? { hoursOverrideJson: body.hoursOverride } : {}),
            ...(body.markHandoffChecked
              ? {
                  readinessHandoffCheckedAt: now,
                  readinessHandoffCheckedByUserId: scoped.staff.staffUserId
                }
              : {}),
            updatedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          }
        })
        .returning();

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'delivery.branch_config.updated',
        targetType: 'branch',
        targetId: branchId,
        metadata: { deliveryEnabled: saved!.deliveryEnabled }
      });

      return { config: saved };
    }
  );

  fastify.post('/api/staff/delivery/branches/bulk-setup', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.config.manage'
    });
    if (!scoped) return;
    const body = parseBody(bulkBranchDeliverySetupSchema, request.body);
    const now = new Date();

    for (const bId of body.branchIds) {
      if (!canAccessBranch(scoped.access, bId)) {
        throw notFound('LOCATION_NOT_FOUND', `Branch ${bId} is outside your scope.`);
      }
    }

    await db.transaction(async (tx) => {
      for (const bId of body.branchIds) {
        await tx
          .insert(branchDeliveryConfigs)
          .values({
            merchantId: scoped.merchant.merchantId,
            branchId: bId,
            deliveryEnabled: body.deliveryEnabled ?? false,
            feeTypeOverride: body.feeTypeOverride ?? null,
            flatFeeCentsOverride: body.flatFeeCentsOverride ?? null,
            distanceTiersOverrideJson: body.distanceTiersOverride ?? null,
            minOrderCentsOverride: body.minOrderCentsOverride ?? null,
            freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride ?? null,
            maxActiveDeliveriesOverride: body.maxActiveDeliveriesOverride ?? null,
            hoursOverrideJson: body.hoursOverride ?? null,
            updatedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: branchDeliveryConfigs.branchId,
            set: {
              ...(body.deliveryEnabled !== undefined ? { deliveryEnabled: body.deliveryEnabled } : {}),
              ...(body.feeTypeOverride !== undefined ? { feeTypeOverride: body.feeTypeOverride } : {}),
              ...(body.flatFeeCentsOverride !== undefined
                ? { flatFeeCentsOverride: body.flatFeeCentsOverride }
                : {}),
              ...(body.distanceTiersOverride !== undefined
                ? { distanceTiersOverrideJson: body.distanceTiersOverride }
                : {}),
              ...(body.minOrderCentsOverride !== undefined
                ? { minOrderCentsOverride: body.minOrderCentsOverride }
                : {}),
              ...(body.freeDeliveryThresholdCentsOverride !== undefined
                ? { freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride }
                : {}),
              ...(body.maxActiveDeliveriesOverride !== undefined
                ? { maxActiveDeliveriesOverride: body.maxActiveDeliveriesOverride }
                : {}),
              ...(body.hoursOverride !== undefined ? { hoursOverrideJson: body.hoursOverride } : {}),
              updatedByUserId: scoped.staff.staffUserId,
              updatedAt: now
            }
          });

        if (body.createDefaultRadiusZoneKm) {
          const existingZones = await tx
            .select({ id: branchDeliveryZones.id })
            .from(branchDeliveryZones)
            .where(
              and(
                eq(branchDeliveryZones.merchantId, scoped.merchant.merchantId),
                eq(branchDeliveryZones.branchId, bId)
              )
            )
            .limit(1);
          if (existingZones.length === 0) {
            await tx.insert(branchDeliveryZones).values({
              merchantId: scoped.merchant.merchantId,
              branchId: bId,
              name: `Primary ${body.createDefaultRadiusZoneKm}km Zone`,
              zoneType: 'radius_km',
              radiusKm: body.createDefaultRadiusZoneKm,
              priority: 1,
              isActive: true
            });
          }
        }
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'delivery.branches.bulk_setup',
        targetType: 'merchant',
        targetId: scoped.merchant.merchantId,
        metadata: { branchCount: body.branchIds.length }
      });
    });

    return { updatedCount: body.branchIds.length };
  });

  fastify.post<{ Params: { branchId: string } }>(
    '/api/staff/delivery/branches/:branchId/zones',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.config.manage',
        branchId
      });
      if (!scoped) return;
      const body = parseBody(createBranchDeliveryZoneSchema, request.body);

      if (body.zoneType === 'radius_km' && (!body.radiusKm || body.radiusKm <= 0)) {
        throw badRequest('INVALID_ZONE', 'Radius zone requires radiusKm > 0.');
      }
      if (body.zoneType === 'polygon' && (!body.polygon || body.polygon.length < 3)) {
        throw badRequest('INVALID_ZONE', 'Polygon zone requires at least 3 coordinates.');
      }

      const [created] = await db
        .insert(branchDeliveryZones)
        .values({
          merchantId: scoped.merchant.merchantId,
          branchId,
          name: body.name,
          zoneType: body.zoneType,
          radiusKm: body.zoneType === 'radius_km' ? (body.radiusKm ?? 5) : null,
          polygonJson: body.zoneType === 'polygon' ? (body.polygon ?? null) : null,
          priority: body.priority,
          feeOverrideType: body.feeOverrideType ?? null,
          flatFeeCentsOverride: body.flatFeeCentsOverride ?? null,
          distanceTiersOverrideJson: body.distanceTiersOverride ?? null,
          minOrderCentsOverride: body.minOrderCentsOverride ?? null,
          freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride ?? null,
          isActive: body.isActive
        })
        .returning();

      return reply.status(201).send({ zone: created });
    }
  );

  fastify.patch<{ Params: { zoneId: string } }>(
    '/api/staff/delivery/zones/:zoneId',
    async (request, reply) => {
      const zoneId = parseUuid(request.params.zoneId, 'zoneId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.config.manage'
      });
      if (!scoped) return;
      const body = parseBody(updateBranchDeliveryZoneSchema, request.body);

      const [existing] = await db
        .select()
        .from(branchDeliveryZones)
        .where(
          and(
            eq(branchDeliveryZones.id, zoneId),
            eq(branchDeliveryZones.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!existing || !canAccessBranch(scoped.access, existing.branchId)) {
        throw notFound('ZONE_NOT_FOUND', 'Delivery zone not found.');
      }

      const [updated] = await db
        .update(branchDeliveryZones)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.zoneType !== undefined ? { zoneType: body.zoneType } : {}),
          ...(body.radiusKm !== undefined ? { radiusKm: body.radiusKm } : {}),
          ...(body.polygon !== undefined ? { polygonJson: body.polygon } : {}),
          ...(body.priority !== undefined ? { priority: body.priority } : {}),
          ...(body.feeOverrideType !== undefined ? { feeOverrideType: body.feeOverrideType } : {}),
          ...(body.flatFeeCentsOverride !== undefined
            ? { flatFeeCentsOverride: body.flatFeeCentsOverride }
            : {}),
          ...(body.distanceTiersOverride !== undefined
            ? { distanceTiersOverrideJson: body.distanceTiersOverride }
            : {}),
          ...(body.minOrderCentsOverride !== undefined
            ? { minOrderCentsOverride: body.minOrderCentsOverride }
            : {}),
          ...(body.freeDeliveryThresholdCentsOverride !== undefined
            ? { freeDeliveryThresholdCentsOverride: body.freeDeliveryThresholdCentsOverride }
            : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedAt: new Date()
        })
        .where(eq(branchDeliveryZones.id, zoneId))
        .returning();

      return { zone: updated };
    }
  );

  fastify.delete<{ Params: { zoneId: string } }>(
    '/api/staff/delivery/zones/:zoneId',
    async (request, reply) => {
      const zoneId = parseUuid(request.params.zoneId, 'zoneId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.config.manage'
      });
      if (!scoped) return;

      const [existing] = await db
        .select()
        .from(branchDeliveryZones)
        .where(
          and(
            eq(branchDeliveryZones.id, zoneId),
            eq(branchDeliveryZones.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!existing || !canAccessBranch(scoped.access, existing.branchId)) {
        throw notFound('ZONE_NOT_FOUND', 'Delivery zone not found.');
      }

      await db.delete(branchDeliveryZones).where(eq(branchDeliveryZones.id, zoneId));
      return { deleted: true };
    }
  );

  fastify.get('/api/staff/delivery/readiness', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.config.read'
    });
    if (!scoped) return;

    const branches = await getBranchDeliveryReadiness(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access
    });
    return { branches };
  });

  // ---------------------------------------------------------------------------
  // 4. Branch Dispatch Queue, Assignment, Reassignment & Live Fleet Map
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/delivery/dispatch', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.dispatch.read'
    });
    if (!scoped) return;

    const query = request.query as { branchId?: string };
    const branchId = query.branchId ? parseUuid(query.branchId, 'branchId') : undefined;
    if (branchId && !canAccessBranch(scoped.access, branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your scope.');
    }

    const branchIdsFilter = branchId
      ? [branchId]
      : scoped.access.branchScopeMode === 'all_branches'
        ? undefined
        : scoped.access.allowedBranchIds;

    const deliveryOrders = await loadOrdersDtos(db, {
      merchantId: scoped.merchant.merchantId,
      branchIds: branchIdsFilter,
      fulfillmentMode: 'delivery',
      limit: 150,
      includeEvents: false,
      includePickupSecret: false,
      includeDeliveryDetails: true
    });

    const fleet = await getDispatcherFleetView(db, {
      merchantId: scoped.merchant.merchantId,
      access: scoped.access,
      branchId
    });

    return { orders: deliveryOrders, activeFleet: fleet };
  });

  fastify.get<{ Params: { branchId: string } }>(
    '/api/staff/delivery/branches/:branchId/drivers',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['delivery.dispatch.read', 'delivery.fleet.read'],
        branchId
      });
      if (!scoped) return;

      const drivers = await listBranchDriversWithEligibility(db, {
        merchantId: scoped.merchant.merchantId,
        branchId
      });
      return { drivers };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/delivery/orders/:orderId/assign',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.dispatch.manage'
      });
      if (!scoped) return;
      const body = parseBody(assignDriverSchema, request.body);

      const assignment = await assignOrReassignDriver(db, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        targetMembershipId: body.membershipId,
        vehicleId: body.vehicleId ?? null,
        note: body.note,
        expectedVersion: body.expectedVersion,
        access: scoped.access,
        actorUserId: scoped.staff.staffUserId,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return { assignment };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/delivery/orders/:orderId/reissue-pin',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['delivery.dispatch.manage', 'orders.fulfill']
      });
      if (!scoped) return;
      const body = parseBody(reissueDeliveryPinSchema, request.body ?? {});

      const reissued = await reissueDeliveryHandoffPin(db, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        reason: body.reason,
        ttlMinutes: body.ttlMinutes,
        access: scoped.access,
        actorUserId: scoped.staff.staffUserId,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return reissued;
    }
  );

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/delivery/assignments/:assignmentId/failed-attempt',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.dispatch.manage'
      });
      if (!scoped) return;
      const body = parseBody(deliveryFailedAttemptSchema, request.body);

      const updated = await recordFailedAttemptOrReturn(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        mode: body.scheduleRedelivery ? 'redelivery_scheduled' : 'failed_attempt',
        reason: body.reason,
        actorUserId: scoped.staff.staffUserId,
        isDispatcherOrManager: true,
        access: scoped.access,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });
      return { assignment: updated };
    }
  );

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/delivery/assignments/:assignmentId/return',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.dispatch.manage'
      });
      if (!scoped) return;
      const body = parseBody(deliveryReturnSchema, request.body);

      const updated = await recordFailedAttemptOrReturn(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        mode: body.action,
        reason: body.reason,
        actorUserId: scoped.staff.staffUserId,
        isDispatcherOrManager: true,
        access: scoped.access,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });
      return { assignment: updated };
    }
  );

  fastify.get<{ Params: { assignmentId: string } }>(
    '/api/staff/delivery/assignments/:assignmentId/events',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['delivery.dispatch.read', 'delivery.driver.access']
      });
      if (!scoped) return;

      const [assignment] = await db
        .select()
        .from(deliveryAssignments)
        .where(
          and(
            eq(deliveryAssignments.id, assignmentId),
            eq(deliveryAssignments.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!assignment) {
        throw notFound('ASSIGNMENT_NOT_FOUND', 'Assignment not found.');
      }

      if (!canAccessBranch(scoped.access, assignment.branchId)) {
        throw forbidden('BRANCH_ACCESS_DENIED', 'Assignment is outside your branch scope.');
      }

      const canReadDispatch = scoped.access.permissions.has('delivery.dispatch.read');
      if (!canReadDispatch && assignment.assignedMembershipId !== scoped.access.membershipId) {
        throw forbidden(
          'DRIVER_ASSIGNMENT_MISMATCH',
          'You can only view assignment history for deliveries currently assigned to you.'
        );
      }

      const events = await db
        .select()
        .from(deliveryAssignmentEvents)
        .where(eq(deliveryAssignmentEvents.assignmentId, assignmentId))
        .orderBy(asc(deliveryAssignmentEvents.createdAt));

      return {
        events: events.map((e) => ({
          id: e.id,
          assignmentId: e.assignmentId,
          eventType: e.eventType,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          actorUserId: e.actorUserId,
          note: e.note,
          createdAt: e.createdAt.toISOString()
        }))
      };
    }
  );

  // ---------------------------------------------------------------------------
  // 5. Mobile Driver Workspace Self-Service (/api/staff/driver/*)
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/driver/me', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.driver.access'
    });
    if (!scoped) return;

    const ACTIVE_DRIVER_JOB_STATUSES = [
      'assigned',
      'collected',
      'en_route',
      'arrived',
      'failed_attempt',
      'redelivery_scheduled',
      'returning_to_branch'
    ] as const;

    const [profile, devices, vehicles, docs, checks, activeJobs, historyJobs] = await Promise.all([
      db
        .select()
        .from(driverProfiles)
        .where(eq(driverProfiles.membershipId, scoped.access.membershipId))
        .limit(1)
        .then((r) => r[0] ?? null),
      db
        .select()
        .from(driverTrackingDevices)
        .where(
          and(
            eq(driverTrackingDevices.membershipId, scoped.access.membershipId),
            eq(driverTrackingDevices.isActive, true)
          )
        ),
      db
        .select()
        .from(deliveryVehicles)
        .where(eq(deliveryVehicles.assignedMembershipId, scoped.access.membershipId)),
      db
        .select()
        .from(driverDocuments)
        .where(eq(driverDocuments.membershipId, scoped.access.membershipId)),
      db
        .select()
        .from(driverSafetyChecks)
        .where(
          and(
            eq(driverSafetyChecks.membershipId, scoped.access.membershipId),
            eq(
              driverSafetyChecks.localShiftDate,
              toBranchLocalDate(new Date(), DEFAULT_BRANCH_TIMEZONE)
            )
          )
        )
        .orderBy(desc(driverSafetyChecks.checkedAt))
        .limit(1),
      db
        .select()
        .from(deliveryAssignments)
        .where(
          and(
            eq(deliveryAssignments.merchantId, scoped.merchant.merchantId),
            eq(deliveryAssignments.assignedMembershipId, scoped.access.membershipId),
            inArray(deliveryAssignments.status, [...ACTIVE_DRIVER_JOB_STATUSES])
          )
        )
        .orderBy(asc(deliveryAssignments.assignedAt), asc(deliveryAssignments.createdAt)),
      db
        .select()
        .from(deliveryAssignments)
        .where(
          and(
            eq(deliveryAssignments.merchantId, scoped.merchant.merchantId),
            eq(deliveryAssignments.assignedMembershipId, scoped.access.membershipId),
            inArray(deliveryAssignments.status, ['delivered', 'returned_to_branch', 'canceled'])
          )
        )
        .orderBy(desc(deliveryAssignments.updatedAt))
        .limit(25)
    ]);

    const primaryActive = selectPrimaryTrackableAssignment(activeJobs);
    const orderedActive = primaryActive
      ? [primaryActive, ...activeJobs.filter((j) => j.id !== primaryActive.id)]
      : activeJobs;
    const jobs = [...orderedActive, ...historyJobs];
    const activeJobOrderIds = new Set(orderedActive.map((j) => j.orderId));

    const orderIds = Array.from(new Set(jobs.map((j) => j.orderId)));
    const orderDtos =
      orderIds.length > 0
        ? await loadOrdersDtos(db, {
            merchantId: scoped.merchant.merchantId,
            orderIds,
            limit: orderIds.length,
            includeEvents: false,
            includePickupSecret: false,
            includeDeliveryDetails: true
          })
        : [];
    const orderMap = new Map(orderDtos.map((o) => [o.id, o]));
    const hydratedAssignments = await hydrateDeliveryAssignmentsByOrderIds(db, orderIds);

    return {
      membershipId: scoped.access.membershipId,
      displayName: scoped.staff.displayName,
      availabilityStatus: profile?.availabilityStatus ?? 'offline',
      maxActiveJobs: profile?.maxActiveJobs ?? 2,
      pairedDeviceCount: devices.length,
      latestSafetyCheck: checks[0]
        ? {
            id: checks[0].id,
            passed: checks[0].passed,
            localShiftDate: checks[0].localShiftDate,
            checkedAt: checks[0].checkedAt.toISOString()
          }
        : null,
      vehicles,
      documents: docs.map((d) => ({
        id: d.id,
        documentType: d.documentType,
        documentNumberMasked: d.documentNumberMasked,
        expiresAt: d.expiresAt?.toISOString() ?? null
      })),
      jobs: jobs.map((j) => {
        const orderDto = orderMap.get(j.orderId) ?? null;
        const isActiveJob = activeJobOrderIds.has(j.orderId);
        return {
          assignment: hydratedAssignments.get(j.orderId) ?? null,
          // Redact completed/returned customer address & direct contact PII from driver history
          order:
            orderDto && !isActiveJob
              ? {
                  ...orderDto,
                  contactPhone: null,
                  customerEmail: null,
                  customerTelegramUsername: null,
                  deliveryAddressSnapshot: null
                }
              : orderDto
        };
      })
    };
  });

  fastify.patch('/api/staff/driver/availability', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.driver.access'
    });
    if (!scoped) return;
    const body = parseBody(updateDriverAvailabilitySchema, request.body);
    const now = new Date();

    const [saved] = await db
      .insert(driverProfiles)
      .values({
        merchantId: scoped.merchant.merchantId,
        membershipId: scoped.access.membershipId,
        availabilityStatus: body.availabilityStatus,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: driverProfiles.membershipId,
        set: {
          availabilityStatus: body.availabilityStatus,
          updatedAt: now
        }
      })
      .returning();

    return { profile: saved };
  });

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/driver/jobs/:assignmentId/status',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.driver.access'
      });
      if (!scoped) return;
      const body = parseBody(driverStatusAdvanceSchema, request.body);

      const assignment = await advanceAssignmentByDriver(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        nextStatus: body.status,
        driverMembershipId: scoped.access.membershipId,
        actorUserId: scoped.staff.staffUserId,
        note: body.note,
        expectedVersion: body.expectedVersion,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return { assignment };
    }
  );

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/driver/jobs/:assignmentId/verify-pin',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.driver.access'
      });
      if (!scoped) return;
      const body = parseBody(verifyDeliveryPinSchema, request.body);

      const assignment = await completeDeliveryWithPin(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        pinCode: body.pinCode,
        driverMembershipId: scoped.access.membershipId,
        actorUserId: scoped.staff.staffUserId,
        note: body.note,
        codCollectedConfirmed: body.codCollectedConfirmed,
        codCollectedAmountCents: body.codCollectedAmountCents,
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return { assignment };
    }
  );

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/driver/jobs/:assignmentId/failed-attempt',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.driver.access'
      });
      if (!scoped) return;
      const body = parseBody(deliveryFailedAttemptSchema, request.body);

      const updated = await recordFailedAttemptOrReturn(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        mode: body.scheduleRedelivery ? 'redelivery_scheduled' : 'failed_attempt',
        reason: body.reason,
        actorMembershipId: scoped.access.membershipId,
        actorUserId: scoped.staff.staffUserId,
        isDispatcherOrManager: false,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return { assignment: updated };
    }
  );

  fastify.post<{ Params: { assignmentId: string } }>(
    '/api/staff/driver/jobs/:assignmentId/return',
    async (request, reply) => {
      const assignmentId = parseUuid(request.params.assignmentId, 'assignmentId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.driver.access'
      });
      if (!scoped) return;
      const body = parseBody(deliveryReturnSchema, request.body);

      const updated = await recordFailedAttemptOrReturn(db, {
        merchantId: scoped.merchant.merchantId,
        assignmentId,
        mode: body.action,
        reason: body.reason,
        actorMembershipId: scoped.access.membershipId,
        actorUserId: scoped.staff.staffUserId,
        isDispatcherOrManager: false,
        realtimeHub,
        telegramNotifier,
        emailSender,
        appBaseUrl: telegramAppBaseUrl
      });

      return { assignment: updated };
    }
  );

  fastify.post('/api/staff/driver/safety-checks', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.driver.access'
    });
    if (!scoped) return;
    const body = parseBody(createDriverSafetyCheckSchema, request.body);
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your scope.');
    }
    if (body.vehicleId) {
      const [veh] = await db
        .select({ id: deliveryVehicles.id, branchId: deliveryVehicles.branchId })
        .from(deliveryVehicles)
        .where(
          and(
            eq(deliveryVehicles.id, body.vehicleId),
            eq(deliveryVehicles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!veh || veh.branchId !== body.branchId) {
        throw forbidden('VEHICLE_BRANCH_MISMATCH', 'Selected vehicle does not belong to this branch.');
      }
    }

    const now = new Date();
    const localShiftDate = toBranchLocalDate(now, DEFAULT_BRANCH_TIMEZONE);
    const [created] = await db
      .insert(driverSafetyChecks)
      .values({
        merchantId: scoped.merchant.merchantId,
        membershipId: scoped.access.membershipId,
        branchId: body.branchId,
        vehicleId: body.vehicleId ?? null,
        localShiftDate,
        passed: body.passed,
        checklistJson: body.checklist,
        notes: body.notes ?? null,
        checkedAt: now
      })
      .returning();

    return reply.status(201).send({ safetyCheck: created });
  });

  fastify.post('/api/staff/driver/expenses', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.expenses.submit'
    });
    if (!scoped) return;
    const body = parseBody(createDriverExpenseSchema, request.body);
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your scope.');
    }
    if (body.vehicleId) {
      const [veh] = await db
        .select({ id: deliveryVehicles.id, branchId: deliveryVehicles.branchId })
        .from(deliveryVehicles)
        .where(
          and(
            eq(deliveryVehicles.id, body.vehicleId),
            eq(deliveryVehicles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!veh || veh.branchId !== body.branchId) {
        throw forbidden('VEHICLE_BRANCH_MISMATCH', 'Selected vehicle does not belong to this branch.');
      }
    }

    const created = await db.transaction(async (tx) => {
      let receiptPrivateMediaId: string | null = null;
      if (body.receiptImageDataUrl) {
        receiptPrivateMediaId = await savePrivateDeliveryMedia(
          tx,
          env,
          {
            merchantId: scoped.merchant.merchantId,
            branchId: body.branchId,
            slug: `expense-${scoped.access.membershipId.slice(0, 8)}`,
            title: `Expense receipt ${body.expenseDate}`,
            imageDataUrl: body.receiptImageDataUrl,
            uploadedByUserId: scoped.staff.staffUserId
          },
          evidenceStorageFetch
        );
      }

      const [row] = await tx
        .insert(driverExpenses)
        .values({
          merchantId: scoped.merchant.merchantId,
          membershipId: scoped.access.membershipId,
          branchId: body.branchId,
          vehicleId: body.vehicleId ?? null,
          category: body.category,
          amountCents: body.amountCents,
          currency: body.currency,
          expenseDate: body.expenseDate,
          description: body.description,
          receiptPrivateMediaId,
          status: 'pending'
        })
        .returning();

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: scoped.merchant.merchantId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'delivery.expense.submitted',
        targetType: 'driver_expense',
        targetId: row!.id,
        metadata: { amountCents: body.amountCents, category: body.category }
      });
      return row!;
    });

    return reply.status(201).send({ expense: created });
  });

  // ---------------------------------------------------------------------------
  // 6. Fleet Management: Profiles, Devices, Vehicles, Private Docs, Expenses
  // ---------------------------------------------------------------------------
  fastify.put('/api/staff/delivery/driver-profiles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.manage'
    });
    if (!scoped) return;
    const body = parseBody(upsertDriverProfileSchema, request.body);
    await assertCanManageMemberInScope(db, scoped.access, body.membershipId);
    if (body.defaultVehicleId) {
      const [veh] = await db
        .select({ id: deliveryVehicles.id, branchId: deliveryVehicles.branchId })
        .from(deliveryVehicles)
        .where(
          and(
            eq(deliveryVehicles.id, body.defaultVehicleId),
            eq(deliveryVehicles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!veh || !canAccessBranch(scoped.access, veh.branchId)) {
        throw forbidden('BRANCH_ACCESS_DENIED', 'Default vehicle is outside your branch scope.');
      }
    }
    const now = new Date();

    const [saved] = await db
      .insert(driverProfiles)
      .values({
        merchantId: scoped.merchant.merchantId,
        membershipId: body.membershipId,
        availabilityStatus: body.availabilityStatus ?? 'offline',
        maxActiveJobs: body.maxActiveJobs ?? 2,
        defaultVehicleId: body.defaultVehicleId ?? null,
        isDeliveryEligible: body.isDeliveryEligible ?? true,
        notes: body.notes ?? null,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: driverProfiles.membershipId,
        set: {
          ...(body.availabilityStatus !== undefined
            ? { availabilityStatus: body.availabilityStatus }
            : {}),
          ...(body.maxActiveJobs !== undefined ? { maxActiveJobs: body.maxActiveJobs } : {}),
          ...(body.defaultVehicleId !== undefined
            ? { defaultVehicleId: body.defaultVehicleId }
            : {}),
          ...(body.isDeliveryEligible !== undefined
            ? { isDeliveryEligible: body.isDeliveryEligible }
            : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          updatedAt: now
        }
      })
      .returning();

    return { profile: saved };
  });

  fastify.get('/api/staff/delivery/devices', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.read'
    });
    if (!scoped) return;

    const query = request.query as { membershipId?: string };
    const filterMembershipId = query.membershipId
      ? parseUuid(query.membershipId, 'membershipId')
      : undefined;
    if (filterMembershipId) {
      await assertCanManageMemberInScope(db, scoped.access, filterMembershipId, {
        requireActive: false
      });
    }

    const rows = await db
      .select({
        device: driverTrackingDevices,
        driverName: merchantMemberships.displayName,
        branchScopeMode: merchantMemberships.branchScopeMode
      })
      .from(driverTrackingDevices)
      .innerJoin(merchantMemberships, eq(merchantMemberships.id, driverTrackingDevices.membershipId))
      .where(
        and(
          eq(driverTrackingDevices.merchantId, scoped.merchant.merchantId),
          ...(filterMembershipId ? [eq(driverTrackingDevices.membershipId, filterMembershipId)] : [])
        )
      )
      .orderBy(desc(driverTrackingDevices.createdAt));

    let filteredRows = rows;
    if (scoped.access.branchScopeMode === 'selected_branches' && rows.length > 0) {
      const mIds = Array.from(new Set(rows.map((r) => r.device.membershipId)));
      const scopes = await db
        .select()
        .from(membershipBranchScopes)
        .where(inArray(membershipBranchScopes.membershipId, mIds));
      const allowedSet = new Set(scoped.access.allowedBranchIds);
      const memberBranchMap = new Map<string, string[]>();
      for (const s of scopes) {
        const list = memberBranchMap.get(s.membershipId) ?? [];
        list.push(s.branchId);
        memberBranchMap.set(s.membershipId, list);
      }
      filteredRows = rows.filter(
        (r) =>
          r.branchScopeMode === 'selected_branches' &&
          (memberBranchMap.get(r.device.membershipId) ?? []).some((b) => allowedSet.has(b))
      );
    }

    return {
      devices: filteredRows.map((r) => ({
        id: r.device.id,
        membershipId: r.device.membershipId,
        driverName: r.driverName,
        deviceCode: r.device.deviceCode,
        deviceLabel: r.device.deviceLabel,
        platform: r.device.platform,
        isActive: r.device.isActive,
        revokedAt: r.device.revokedAt?.toISOString() ?? null,
        revokedReason: r.device.revokedReason,
        lastSeenAt: r.device.lastSeenAt?.toISOString() ?? null,
        lastBatteryPct: r.device.lastBatteryPct,
        createdAt: r.device.createdAt.toISOString()
      }))
    };
  });

  fastify.post('/api/staff/delivery/devices/pair', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.manage'
    });
    if (!scoped) return;
    const body = parseBody(pairTrackingDeviceSchema, request.body);
    await assertCanManageMemberInScope(db, scoped.access, body.membershipId);

    const paired = await pairDriverTrackingDevice(db, {
      merchantId: scoped.merchant.merchantId,
      membershipId: body.membershipId,
      deviceLabel: body.deviceLabel,
      platform: body.platform,
      pairedByUserId: scoped.staff.staffUserId
    });
    return reply.status(201).send(paired);
  });

  fastify.post<{ Params: { membershipId: string } }>(
    '/api/staff/delivery/drivers/:membershipId/onboarding-qr',
    async (request, reply) => {
      const membershipId = parseUuid(request.params.membershipId, 'membershipId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.fleet.manage'
      });
      if (!scoped) return;
      const headerOrigin =
        typeof request.headers.origin === 'string' && request.headers.origin.startsWith('http')
          ? request.headers.origin
          : null;
      const originBaseUrl =
        headerOrigin ||
        telegramAppBaseUrl ||
        env.FRONTEND_ORIGINS[0] ||
        'http://localhost:5173';

      const qr = await generateDriverOnboardingQr(db, {
        merchantId: scoped.merchant.merchantId,
        membershipId,
        access: scoped.access,
        actorUserId: scoped.staff.staffUserId,
        originBaseUrl
      });
      return { qr };
    }
  );

  fastify.post(
    '/api/staff/auth/driver-onboard/redeem',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '5 minutes'
        }
      }
    },
    async (request, reply) => {
      const body = parseBody(redeemDriverOnboardSchema, request.body);
      const redeemed = await redeemDriverOnboardingToken(db, betterAuth, {
        rawToken: body.token
      });

      const attrs = redeemed.cookieAttributes;
      reply.setCookie(redeemed.cookieName, redeemed.signedCookieValue, {
        httpOnly: attrs.httpOnly ?? true,
        sameSite:
          attrs.sameSite === 'none' || attrs.sameSite === 'strict' ? attrs.sameSite : 'lax',
        secure: attrs.secure ?? env.COOKIE_SECURE,
        path: attrs.path ?? '/',
        ...(typeof attrs.maxAge === 'number' ? { maxAge: attrs.maxAge } : {})
      });

      return {
        ok: true,
        redirectPath: redeemed.redirectPath,
        displayName: redeemed.displayName,
        membershipId: redeemed.membershipId
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/delivery/cod/:orderId/verify-handover',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'payments.verify'
      });
      if (!scoped) return;
      const body = parseBody(verifyCodHandoverSchema, request.body);

      const txRes = await db.transaction(async (tx) => {
        const [orderRow] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
          .for('update')
          .limit(1);

        if (!orderRow || !canAccessBranch(scoped.access, orderRow.pickupLocationId)) {
          throw notFound('ORDER_NOT_FOUND', 'Order not found.');
        }
        if (!orderRow.isCod) {
          throw badRequest('NOT_COD_ORDER', 'Order is not a Cash on Delivery order.');
        }
        if (orderRow.codStatus === 'handed_over_verified' && orderRow.verificationStatus === 'staff_verified') {
          return { orderRow, idempotent: true as const };
        }

        const expectedCents = orderRow.codAmountCents || orderRow.totalCents;
        const isDiscrepancy = Boolean(body.markDiscrepancy) || body.receivedAmountCents !== expectedCents;
        const nextCodStatus = isDiscrepancy ? 'discrepancy' : 'handed_over_verified';
        const now = new Date();

        const [latestPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.orderId, orderRow.id))
          .orderBy(desc(payments.createdAt))
          .limit(1);

        if (latestPayment) {
          await tx
            .update(payments)
            .set({
              status: 'succeeded',
              paymentClassification: 'real_external',
              verificationStatus: 'staff_verified',
              verifiedByUserId: scoped.staff.staffUserId,
              verifiedAt: now,
              updatedAt: now
            })
            .where(eq(payments.id, latestPayment.id));
        }

        const [updatedOrder] = await tx
          .update(orders)
          .set({
            paidAt: orderRow.paidAt ?? now,
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            verifiedByUserId: scoped.staff.staffUserId,
            verifiedAt: now,
            codStatus: nextCodStatus,
            codSettledAt: now,
            codSettledByUserId: scoped.staff.staffUserId,
            codRegisterSessionId: body.registerSessionId ?? null,
            codNotes: body.note ?? orderRow.codNotes,
            updatedAt: now
          })
          .where(eq(orders.id, orderRow.id))
          .returning();

        await tx.insert(paymentVerifications).values({
          merchantId: scoped.merchant.merchantId,
          orderId: orderRow.id,
          paymentId: latestPayment?.id ?? null,
          action: 'verify_real',
          method: 'cash',
          classification: 'real_external',
          verificationStatus: 'staff_verified',
          amountCents: body.receivedAmountCents,
          currency: orderRow.currency,
          externalReference: `COD-HANDOVER-${orderRow.orderNumber}`,
          note:
            body.note ??
            `COD driver cash handover verified (${nextCodStatus}, expected $${(expectedCents / 100).toFixed(2)}, received $${(body.receivedAmountCents / 100).toFixed(2)})`,
          actorUserId: scoped.staff.staffUserId
        });

        let targetRegId = body.registerSessionId ?? null;
        if (!targetRegId && orderRow.pickupLocationId) {
          const [openReg] = await tx
            .select({ id: posRegisterSessions.id })
            .from(posRegisterSessions)
            .where(
              and(
                eq(posRegisterSessions.merchantId, scoped.merchant.merchantId),
                eq(posRegisterSessions.branchId, orderRow.pickupLocationId),
                eq(posRegisterSessions.status, 'open')
              )
            )
            .orderBy(desc(posRegisterSessions.openedAt))
            .limit(1);
          targetRegId = openReg?.id ?? null;
        }

        if (targetRegId && orderRow.pickupLocationId && body.receivedAmountCents > 0) {
          await tx
            .insert(posCashMovements)
            .values({
              merchantId: scoped.merchant.merchantId,
              sessionId: targetRegId,
              branchId: orderRow.pickupLocationId,
              orderId: orderRow.id,
              movementType: 'cod_driver_handover',
              amountCents: body.receivedAmountCents,
              currency: orderRow.currency,
              reason: `Driver COD handover for ${orderRow.orderNumber}`,
              actorUserId: scoped.staff.staffUserId
            })
            .onConflictDoNothing();
        }

        await ensureOrderReceiptSnapshot(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId: orderRow.id,
          documentType: 'receipt',
          issuedByUserId: scoped.staff.staffUserId
        });

        await finalizePassAndLoyaltyForOrderMilestone(tx, {
          merchantId: scoped.merchant.merchantId,
          orderId: orderRow.id,
          milestone: 'paid',
          actorUserId: scoped.staff.staffUserId,
          allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
          now
        });

        if (orderRow.status === 'completed') {
          await finalizePassAndLoyaltyForOrderMilestone(tx, {
            merchantId: scoped.merchant.merchantId,
            orderId: orderRow.id,
            milestone: 'verified_pickup',
            actorUserId: scoped.staff.staffUserId,
            allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
            now
          });
        }

        await tx.insert(orderStatusEvents).values({
          merchantId: scoped.merchant.merchantId,
          orderId: orderRow.id,
          fromStatus: orderRow.status,
          toStatus: orderRow.status,
          actorType: 'staff',
          actorId: scoped.staff.staffUserId,
          note: `COD driver cash handover ${isDiscrepancy ? 'recorded with discrepancy' : 'verified'} ($${(body.receivedAmountCents / 100).toFixed(2)})`
        });

        return { orderRow: updatedOrder!, idempotent: false as const };
      });

      return { order: txRes.orderRow, idempotentReplay: txRes.idempotent };
    }
  );

  fastify.post<{ Params: { deviceId: string } }>(
    '/api/staff/delivery/devices/:deviceId/revoke',
    async (request, reply) => {
      const deviceId = parseUuid(request.params.deviceId, 'deviceId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.fleet.manage'
      });
      if (!scoped) return;
      const reason =
        typeof (request.body as { reason?: string } | undefined)?.reason === 'string'
          ? (request.body as { reason: string }).reason.trim() || 'Revoked by manager'
          : 'Revoked by manager';

      const device = await revokeDriverTrackingDevice(db, {
        merchantId: scoped.merchant.merchantId,
        deviceId,
        reason,
        actorUserId: scoped.staff.staffUserId,
        access: scoped.access
      });
      return { device };
    }
  );

  fastify.get('/api/staff/delivery/vehicles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.read'
    });
    if (!scoped) return;

    const [rows, members] = await Promise.all([
      db
        .select({
          vehicle: deliveryVehicles,
          branchName: pickupLocations.name
        })
        .from(deliveryVehicles)
        .innerJoin(pickupLocations, eq(pickupLocations.id, deliveryVehicles.branchId))
        .where(eq(deliveryVehicles.merchantId, scoped.merchant.merchantId))
        .orderBy(asc(deliveryVehicles.plateNumber)),
      db
        .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
        .from(merchantMemberships)
        .where(eq(merchantMemberships.merchantId, scoped.merchant.merchantId))
    ]);

    const memberMap = new Map(members.map((m) => [m.id, m.displayName]));
    return {
      vehicles: rows
        .filter((r) => canAccessBranch(scoped.access, r.vehicle.branchId))
        .map((r) => ({
          id: r.vehicle.id,
          branchId: r.vehicle.branchId,
          branchName: r.branchName,
          plateNumber: r.vehicle.plateNumber,
          vehicleType: r.vehicle.vehicleType,
          makeModel: r.vehicle.makeModel,
          status: r.vehicle.status,
          assignedMembershipId: r.vehicle.assignedMembershipId,
          assignedDriverName: r.vehicle.assignedMembershipId
            ? (memberMap.get(r.vehicle.assignedMembershipId) ?? null)
            : null,
          registrationExpiresAt: r.vehicle.registrationExpiresAt?.toISOString() ?? null,
          insuranceExpiresAt: r.vehicle.insuranceExpiresAt?.toISOString() ?? null,
          notes: r.vehicle.notes,
          updatedAt: r.vehicle.updatedAt.toISOString()
        }))
    };
  });

  fastify.post('/api/staff/delivery/vehicles', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.manage'
    });
    if (!scoped) return;
    const body = parseBody(createVehicleSchema, request.body);
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your scope.');
    }
    if (body.assignedMembershipId) {
      await assertCanManageMemberInScope(db, scoped.access, body.assignedMembershipId, {
        branchId: body.branchId
      });
    }

    const [created] = await db
      .insert(deliveryVehicles)
      .values({
        merchantId: scoped.merchant.merchantId,
        branchId: body.branchId,
        plateNumber: body.plateNumber,
        vehicleType: body.vehicleType,
        makeModel: body.makeModel,
        status: body.status,
        assignedMembershipId: body.assignedMembershipId ?? null,
        registrationExpiresAt: body.registrationExpiresAt ? new Date(body.registrationExpiresAt) : null,
        insuranceExpiresAt: body.insuranceExpiresAt ? new Date(body.insuranceExpiresAt) : null,
        notes: body.notes ?? null
      })
      .returning();

    return reply.status(201).send({ vehicle: created });
  });

  fastify.patch<{ Params: { vehicleId: string } }>(
    '/api/staff/delivery/vehicles/:vehicleId',
    async (request, reply) => {
      const vehicleId = parseUuid(request.params.vehicleId, 'vehicleId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.fleet.manage'
      });
      if (!scoped) return;
      const body = parseBody(updateVehicleSchema, request.body);

      const [existing] = await db
        .select()
        .from(deliveryVehicles)
        .where(
          and(
            eq(deliveryVehicles.id, vehicleId),
            eq(deliveryVehicles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);
      if (!existing || !canAccessBranch(scoped.access, existing.branchId)) {
        throw notFound('VEHICLE_NOT_FOUND', 'Vehicle not found.');
      }
      const nextBranchId = body.branchId ?? existing.branchId;
      if (!canAccessBranch(scoped.access, nextBranchId)) {
        throw forbidden('BRANCH_ACCESS_DENIED', 'Target branch is outside your scope.');
      }
      if (body.assignedMembershipId) {
        await assertCanManageMemberInScope(db, scoped.access, body.assignedMembershipId, {
          branchId: nextBranchId
        });
      }

      const [updated] = await db
        .update(deliveryVehicles)
        .set({
          ...(body.branchId !== undefined ? { branchId: body.branchId } : {}),
          ...(body.plateNumber !== undefined ? { plateNumber: body.plateNumber } : {}),
          ...(body.vehicleType !== undefined ? { vehicleType: body.vehicleType } : {}),
          ...(body.makeModel !== undefined ? { makeModel: body.makeModel } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.assignedMembershipId !== undefined
            ? { assignedMembershipId: body.assignedMembershipId }
            : {}),
          ...(body.registrationExpiresAt !== undefined
            ? {
                registrationExpiresAt: body.registrationExpiresAt
                  ? new Date(body.registrationExpiresAt)
                  : null
              }
            : {}),
          ...(body.insuranceExpiresAt !== undefined
            ? {
                insuranceExpiresAt: body.insuranceExpiresAt
                  ? new Date(body.insuranceExpiresAt)
                  : null
              }
            : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          updatedAt: new Date()
        })
        .where(eq(deliveryVehicles.id, vehicleId))
        .returning();

      return { vehicle: updated };
    }
  );

  fastify.get('/api/staff/delivery/documents', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.read'
    });
    if (!scoped) return;

    const query = request.query as { membershipId?: string };
    const filterMembershipId = query.membershipId
      ? parseUuid(query.membershipId, 'membershipId')
      : undefined;
    if (filterMembershipId) {
      await assertCanManageMemberInScope(db, scoped.access, filterMembershipId, {
        requireActive: false
      });
    }

    const now = Date.now();
    const soonMs = now + 30 * 86_400_000;
    const rows = await db
      .select({
        doc: driverDocuments,
        driverName: merchantMemberships.displayName
      })
      .from(driverDocuments)
      .innerJoin(merchantMemberships, eq(merchantMemberships.id, driverDocuments.membershipId))
      .where(
        and(
          eq(driverDocuments.merchantId, scoped.merchant.merchantId),
          ...(filterMembershipId ? [eq(driverDocuments.membershipId, filterMembershipId)] : [])
        )
      )
      .orderBy(asc(driverDocuments.expiresAt), desc(driverDocuments.createdAt));

    return {
      documents: rows
        .filter((r) => canAccessBranch(scoped.access, r.doc.branchId))
        .map((r) => ({
          id: r.doc.id,
          membershipId: r.doc.membershipId,
          driverName: r.driverName,
          branchId: r.doc.branchId,
          documentType: r.doc.documentType,
          documentNumberMasked: r.doc.documentNumberMasked,
          expiresAt: r.doc.expiresAt?.toISOString() ?? null,
          isExpired: r.doc.expiresAt !== null && r.doc.expiresAt.getTime() <= now,
          isExpiringSoon:
            r.doc.expiresAt !== null &&
            r.doc.expiresAt.getTime() > now &&
            r.doc.expiresAt.getTime() <= soonMs,
          verificationStatus: r.doc.verificationStatus,
          privateMediaId: r.doc.privateMediaId,
          createdAt: r.doc.createdAt.toISOString()
        }))
    };
  });

  fastify.post('/api/staff/delivery/documents', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'delivery.fleet.manage'
    });
    if (!scoped) return;
    const body = parseBody(createDriverDocumentSchema, request.body);
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your scope.');
    }
    await assertCanManageMemberInScope(db, scoped.access, body.membershipId, {
      branchId: body.branchId
    });

    const now = new Date();
    const created = await db.transaction(async (tx) => {
      const privateMediaId = await savePrivateDeliveryMedia(
        tx,
        env,
        {
          merchantId: scoped.merchant.merchantId,
          branchId: body.branchId,
          slug: `doc-${body.membershipId.slice(0, 8)}-${body.documentType}`,
          title: `Driver ${body.documentType}`,
          imageDataUrl: body.imageDataUrl,
          uploadedByUserId: scoped.staff.staffUserId
        },
        evidenceStorageFetch
      );

      const [row] = await tx
        .insert(driverDocuments)
        .values({
          merchantId: scoped.merchant.merchantId,
          membershipId: body.membershipId,
          branchId: body.branchId,
          documentType: body.documentType,
          documentNumberMasked: body.documentNumberMasked,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          privateMediaId,
          verificationStatus: body.verifyImmediately ? 'verified' : 'pending',
          verifiedByUserId: body.verifyImmediately ? scoped.staff.staffUserId : null,
          verifiedAt: body.verifyImmediately ? now : null
        })
        .returning();

      return row!;
    });

    return reply.status(201).send({ document: created });
  });

  fastify.get('/api/staff/delivery/expenses', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['delivery.fleet.read', 'delivery.expenses.approve', 'delivery.expenses.submit']
    });
    if (!scoped) return;

    const canManageAll =
      scoped.access.permissions.has('delivery.fleet.read') ||
      scoped.access.permissions.has('delivery.expenses.approve');

    const rows = await db
      .select({
        expense: driverExpenses,
        driverName: merchantMemberships.displayName,
        branchName: pickupLocations.name
      })
      .from(driverExpenses)
      .innerJoin(merchantMemberships, eq(merchantMemberships.id, driverExpenses.membershipId))
      .innerJoin(pickupLocations, eq(pickupLocations.id, driverExpenses.branchId))
      .where(
        and(
          eq(driverExpenses.merchantId, scoped.merchant.merchantId),
          ...(!canManageAll
            ? [eq(driverExpenses.membershipId, scoped.access.membershipId)]
            : [])
        )
      )
      .orderBy(desc(driverExpenses.createdAt));

    return {
      expenses: rows
        .filter((r) => canAccessBranch(scoped.access, r.expense.branchId))
        .map((r) => ({
          id: r.expense.id,
          membershipId: r.expense.membershipId,
          driverName: r.driverName,
          branchId: r.expense.branchId,
          branchName: r.branchName,
          vehicleId: r.expense.vehicleId,
          category: r.expense.category,
          amountCents: r.expense.amountCents,
          currency: r.expense.currency,
          expenseDate: r.expense.expenseDate,
          description: r.expense.description,
          receiptPrivateMediaId: r.expense.receiptPrivateMediaId,
          status: r.expense.status,
          reviewedByUserId: r.expense.reviewedByUserId,
          reviewedAt: r.expense.reviewedAt?.toISOString() ?? null,
          reviewNote: r.expense.reviewNote,
          externalPayoutReference: r.expense.externalPayoutReference,
          createdAt: r.expense.createdAt.toISOString()
        }))
    };
  });

  fastify.post<{ Params: { expenseId: string } }>(
    '/api/staff/delivery/expenses/:expenseId/review',
    async (request, reply) => {
      const expenseId = parseUuid(request.params.expenseId, 'expenseId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'delivery.expenses.approve'
      });
      if (!scoped) return;
      const body = parseBody(reviewDriverExpenseSchema, request.body);

      const expense = await reviewDriverExpense(db, {
        merchantId: scoped.merchant.merchantId,
        expenseId,
        decision: body.decision,
        reviewNote: body.reviewNote,
        externalPayoutReference: body.externalPayoutReference,
        access: scoped.access,
        actorUserId: scoped.staff.staffUserId
      });

      return { expense };
    }
  );

  fastify.get<{ Params: { privateMediaId: string } }>(
    '/api/staff/delivery/private-media/:privateMediaId',
    async (request, reply) => {
      const privateMediaId = parseUuid(request.params.privateMediaId, 'privateMediaId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['delivery.fleet.read', 'delivery.expenses.approve', 'delivery.driver.access']
      });
      if (!scoped) return;

      const [priv] = await db
        .select()
        .from(staffPrivateMediaFiles)
        .where(
          and(
            eq(staffPrivateMediaFiles.id, privateMediaId),
            eq(staffPrivateMediaFiles.merchantId, scoped.merchant.merchantId)
          )
        )
        .limit(1);

      if (!priv || !priv.branchId || !canAccessBranch(scoped.access, priv.branchId)) {
        throw notFound('PRIVATE_MEDIA_NOT_FOUND', 'Private delivery document not found.');
      }

      const canReadBranchFleetMedia =
        scoped.access.permissions.has('delivery.fleet.read') ||
        scoped.access.permissions.has('delivery.expenses.approve');

      const [matchedDoc, matchedExpense] = await Promise.all([
        db
          .select({ id: driverDocuments.id })
          .from(driverDocuments)
          .where(
            canReadBranchFleetMedia
              ? eq(driverDocuments.privateMediaId, privateMediaId)
              : and(
                  eq(driverDocuments.privateMediaId, privateMediaId),
                  eq(driverDocuments.membershipId, scoped.access.membershipId)
                )
          )
          .limit(1),
        db
          .select({ id: driverExpenses.id })
          .from(driverExpenses)
          .where(
            canReadBranchFleetMedia
              ? eq(driverExpenses.receiptPrivateMediaId, privateMediaId)
              : and(
                  eq(driverExpenses.receiptPrivateMediaId, privateMediaId),
                  eq(driverExpenses.membershipId, scoped.access.membershipId)
                )
          )
          .limit(1)
      ]);

      if (matchedDoc.length === 0 && matchedExpense.length === 0) {
        if (!canReadBranchFleetMedia) {
          throw forbidden(
            'PRIVATE_MEDIA_FORBIDDEN',
            'You can only view your own driver documents and expense receipts.'
          );
        }
        throw notFound('PRIVATE_MEDIA_NOT_FOUND', 'Private delivery document not found.');
      }

      if (priv.contentBase64) {
        const parsed = parseImageDataUrl(priv.contentBase64);
        if (!parsed) {
          throw notFound('PRIVATE_MEDIA_CORRUPT', 'Stored private media could not be decoded.');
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
          evidenceStorageFetch,
          sourceBucket
        );
        if (!obj) {
          throw notFound('PRIVATE_MEDIA_NOT_FOUND', 'Private media object unavailable.');
        }
        return reply
          .header('Content-Type', obj.contentType)
          .header('Cache-Control', 'private, no-store')
          .header('X-Content-Type-Options', 'nosniff')
          .send(obj.buffer);
      }

      throw notFound('PRIVATE_MEDIA_NOT_FOUND', 'Private media not found.');
    }
  );

  // ---------------------------------------------------------------------------
  // 7. Scheduled Expired Driver Location Cleanup (CRON_SECRET authenticated)
  // ---------------------------------------------------------------------------
  // Intended cadence: <= 15 minutes in external scheduler / Vercel Cron (pending approval).
  // Max expiry-to-deletion delay for abandoned jobs without a final status update:
  // `locationTtlMinutes` (default 30m) + scheduler interval (15m) = <= 45m.
  const handleScheduledLocationCleanup = async (request: {
    headers: Record<string, string | string[] | undefined>;
    query?: unknown;
    body?: unknown;
  }) => {
    const autoSecrets = await resolveRuntimeAutomationSecrets(integrationResolver, env);
    const expectedSecret = autoSecrets.cronSecret;
    if (!expectedSecret) {
      throw conflict(
        'CRON_SECRET_NOT_CONFIGURED',
        'CRON_SECRET is not configured for scheduled expired delivery location cleanup.'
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
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw unauthorized('INVALID_CRON_SECRET', 'Invalid or missing cron authorization secret.');
    }

    const q = (request.query ?? {}) as { limit?: string; dryRun?: string; asOf?: string };
    const b = (request.body ?? {}) as { limit?: number; dryRun?: boolean; asOf?: string };
    const rawLimit = b.limit ?? (q.limit !== undefined ? Number(q.limit) : undefined);
    const limit = Math.min(Math.max(1, Number.isFinite(rawLimit) ? Number(rawLimit) : 100), 500);
    const dryRun = b.dryRun ?? (q.dryRun === 'true' || q.dryRun === '1');
    const rawAsOf = b.asOf ?? q.asOf;
    const asOf = rawAsOf ? new Date(rawAsOf) : new Date();
    if (Number.isNaN(asOf.getTime())) {
      throw badRequest('INVALID_AS_OF', 'Invalid asOf ISO timestamp.');
    }

    const result = await recordSchedulerRun(db, 'cleanup_delivery_locations', async () => {
      const purged = await purgeExpiredDriverLocations(db, { asOf, limit, dryRun });
      return {
        ...purged,
        processedCount: purged.deletedCount
      };
    });
    return {
      ok: true,
      dryRun,
      asOf: asOf.toISOString(),
      deletedCount: result.deletedCount,
      eligibleCount: result.eligibleCount,
      hasMore: result.hasMore
    };
  };

  fastify.post('/api/internal/cron/cleanup-delivery-locations', async (request) =>
    handleScheduledLocationCleanup(request)
  );
  fastify.get('/api/internal/cron/cleanup-delivery-locations', async (request) =>
    handleScheduledLocationCleanup(request)
  );
}
