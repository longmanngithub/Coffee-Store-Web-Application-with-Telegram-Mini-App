import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  privacyDeleteRequestSchema,
  updateConsentSchema,
  type MarketingConsentStatus,
  type PrivacyExportDto,
  type PrivacyOverviewDto,
  type PrivacyRequestDto,
  type SupportedLocale
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  customerConsentEvents,
  merchantCustomers,
  privacyRequests
} from '../../db/platformTenancySchema.js';
import { authUsers, customers, orders, sessions } from '../../db/schema.js';
import { deleteBetterAuthSessionsForUser, type BetterAuthInstance } from '../../lib/auth.js';
import { parseBody } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  ensureMerchantCustomerRecord,
  getMerchantCustomerRecord,
  requireActiveMerchant
} from '../tenancy/resolver.js';

function mapPrivacyRequestDto(row: typeof privacyRequests.$inferSelect): PrivacyRequestDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    customerId: row.customerId,
    requestType: row.requestType as PrivacyRequestDto['requestType'],
    status: row.status as PrivacyRequestDto['status'],
    reason: row.reason,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

export function registerPrivacyRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  fastify.get('/api/privacy/overview', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    const [mc, reqRows] = await Promise.all([
      getMerchantCustomerRecord(db, merchant.merchantId, auth.customerId),
      db
        .select()
        .from(privacyRequests)
        .where(
          and(
            eq(privacyRequests.merchantId, merchant.merchantId),
            eq(privacyRequests.customerId, auth.customerId)
          )
        )
        .orderBy(desc(privacyRequests.createdAt))
        .limit(20)
    ]);

    const overview: PrivacyOverviewDto = {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      marketingConsentStatus:
        (mc?.marketingConsentStatus as MarketingConsentStatus) ?? 'not_asked',
      marketingConsentedAt: mc?.marketingConsentedAt
        ? mc.marketingConsentedAt.toISOString()
        : null,
      preferredLocale: (mc?.preferredLocale as SupportedLocale) ?? 'en',
      isGuest: Boolean(mc?.isGuest),
      requests: reqRows.map(mapPrivacyRequestDto)
    };
    return overview;
  });

  fastify.patch('/api/privacy/consent', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(updateConsentSchema, request.body);

    const now = new Date();
    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    await db.transaction(async (tx) => {
      await tx
        .update(merchantCustomers)
        .set({
          marketingConsentStatus: body.marketingConsentStatus,
          marketingConsentedAt: body.marketingConsentStatus === 'not_asked' ? null : now,
          ...(body.preferredLocale !== undefined ? { preferredLocale: body.preferredLocale } : {}),
          updatedAt: now
        })
        .where(
          and(
            eq(merchantCustomers.merchantId, merchant.merchantId),
            eq(merchantCustomers.customerId, auth.customerId)
          )
        );

      if (body.preferredLocale !== undefined) {
        await tx
          .update(customers)
          .set({ preferredLocale: body.preferredLocale, updatedAt: now })
          .where(eq(customers.id, auth.customerId));
      }

      await tx.insert(customerConsentEvents).values({
        merchantId: merchant.merchantId,
        customerId: auth.customerId,
        channel: body.channel,
        status: body.marketingConsentStatus,
        source: 'self_service',
        actorUserId: auth.betterAuthUserId
      });

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: merchant.merchantId,
        actorUserId: auth.betterAuthUserId,
        actorType: 'customer',
        action: 'privacy.consent.updated',
        targetType: 'merchant_customer',
        targetId: auth.customerId,
        metadata: {
          channel: body.channel,
          status: body.marketingConsentStatus,
          preferredLocale: body.preferredLocale ?? null
        }
      });
    });

    const updated = await getMerchantCustomerRecord(db, merchant.merchantId, auth.customerId);
    return {
      marketingConsentStatus: updated?.marketingConsentStatus ?? body.marketingConsentStatus,
      marketingConsentedAt: updated?.marketingConsentedAt
        ? updated.marketingConsentedAt.toISOString()
        : null,
      preferredLocale: updated?.preferredLocale ?? 'en'
    };
  });

  fastify.post('/api/privacy/export', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    const [mc, custOrders, consentEvents] = await Promise.all([
      getMerchantCustomerRecord(db, merchant.merchantId, auth.customerId),
      db
        .select()
        .from(orders)
        .where(
          and(eq(orders.merchantId, merchant.merchantId), eq(orders.customerId, auth.customerId))
        )
        .orderBy(desc(orders.createdAt)),
      db
        .select()
        .from(customerConsentEvents)
        .where(
          and(
            eq(customerConsentEvents.merchantId, merchant.merchantId),
            eq(customerConsentEvents.customerId, auth.customerId)
          )
        )
        .orderBy(desc(customerConsentEvents.createdAt))
    ]);

    const now = new Date();
    const [reqRow] = await db
      .insert(privacyRequests)
      .values({
        merchantId: merchant.merchantId,
        customerId: auth.customerId,
        requestType: 'export',
        status: 'completed',
        completedAt: now
      })
      .returning();

    await recordAuditLog(db, {
      merchantId: merchant.merchantId,
      actorUserId: auth.betterAuthUserId,
      actorType: 'customer',
      action: 'privacy.data.exported',
      targetType: 'customer',
      targetId: auth.customerId,
      metadata: { orderCount: custOrders.length, requestId: reqRow!.id }
    });

    const exported: PrivacyExportDto = {
      exportedAt: now.toISOString(),
      merchantId: merchant.merchantId,
      customer: {
        id: auth.customerId,
        displayName: auth.displayName,
        email: auth.email,
        phone: auth.phone,
        telegramUsername: auth.telegramUsername,
        preferredLocale: (mc?.preferredLocale as SupportedLocale) ?? 'en',
        marketingConsentStatus:
          (mc?.marketingConsentStatus as MarketingConsentStatus) ?? 'not_asked',
        createdAt: mc?.createdAt.toISOString() ?? now.toISOString()
      },
      orders: custOrders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status as PrivacyExportDto['orders'][number]['status'],
        totalCents: o.totalCents,
        currency: o.currency.trim(),
        checkoutCurrency: o.checkoutCurrency.trim(),
        checkoutTotalMinor: o.checkoutTotalMinor,
        createdAt: o.createdAt.toISOString()
      })),
      consentEvents: consentEvents.map((e) => ({
        channel: e.channel,
        status: e.status as MarketingConsentStatus,
        source: e.source,
        createdAt: e.createdAt.toISOString()
      }))
    };

    return { request: mapPrivacyRequestDto(reqRow!), export: exported };
  });

  fastify.post('/api/privacy/delete', async (request, reply) => {
    const auth = await authenticateCustomer(request, { freshSession: true });
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(privacyDeleteRequestSchema, request.body);

    const now = new Date();
    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    const [createdReq] = await db.transaction(async (tx) => {
      // Preserve financial/order snapshots in orders, order_items, payments & payment_verifications;
      // only erase personal customer PII fields and opt out communications.
      await tx
        .update(merchantCustomers)
        .set({
          marketingConsentStatus: 'opted_out',
          marketingConsentedAt: now,
          anonymizedAt: now,
          updatedAt: now
        })
        .where(
          and(
            eq(merchantCustomers.merchantId, merchant.merchantId),
            eq(merchantCustomers.customerId, auth.customerId)
          )
        );

      await tx
        .update(customers)
        .set({
          displayName: 'Anonymized Customer',
          phone: null,
          updatedAt: now
        })
        .where(eq(customers.id, auth.customerId));

      await tx
        .update(orders)
        .set({
          pickupName: 'Anonymized Pickup',
          contactPhone: null,
          updatedAt: now
        })
        .where(
          and(eq(orders.merchantId, merchant.merchantId), eq(orders.customerId, auth.customerId))
        );

      const [reqRow] = await tx
        .insert(privacyRequests)
        .values({
          merchantId: merchant.merchantId,
          customerId: auth.customerId,
          requestType: 'deletion',
          status: 'completed',
          reason: body.reason ?? 'Customer requested anonymization',
          completedAt: now
        })
        .returning();

      await tx.delete(sessions).where(eq(sessions.customerId, auth.customerId));

      if (auth.betterAuthUserId) {
        await tx
          .update(authUsers)
          .set({
            name: 'Anonymized User',
            phone: null,
            banned: true,
            banReason: 'Anonymized on user deletion request',
            updatedAt: now
          })
          .where(eq(authUsers.id, auth.betterAuthUserId));
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: merchant.merchantId,
        actorUserId: auth.betterAuthUserId,
        actorType: 'customer',
        action: 'privacy.account.anonymized',
        targetType: 'customer',
        targetId: auth.customerId,
        metadata: { reason: body.reason ?? null }
      });

      return [reqRow!];
    });

    if (auth.betterAuthUserId) {
      await deleteBetterAuthSessionsForUser(db, auth.betterAuthUserId);
    }

    return {
      ok: true,
      request: mapPrivacyRequestDto(createdReq!)
    };
  });
}
