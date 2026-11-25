import crypto from 'node:crypto';
import { and, count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignMerchantSubscriptionSchema,
  createSaasPlanSchema,
  reviewMerchantApplicationSchema,
  submitMerchantApplicationSchema,
  updateMerchantStatusSchema,
  type MerchantApplicationDto,
  type MerchantSummaryDto,
  type SaasPlanDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { reconcileDomain1State, ensureMerchantSystemRoles } from '../../db/backfillPlatformTenancy.js';
import {
  auditLogs,
  merchantApplications,
  merchantExchangeRates,
  merchantMemberships,
  merchantSubscriptions,
  saasPlans
} from '../../db/platformTenancySchema.js';
import { merchants } from '../../db/merchantsSchema.js';
import {
  authAccounts,
  authUsers,
  pickupLocations,
  storeSettings
} from '../../db/schema.js';
import { hashBetterAuthPassword, type BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requirePlatformOperator } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';

function mapApplicationDto(row: typeof merchantApplications.$inferSelect): MerchantApplicationDto {
  return {
    id: row.id,
    businessName: row.businessName,
    requestedSlug: row.requestedSlug,
    ownerEmail: row.ownerEmail,
    ownerName: row.ownerName,
    contactPhone: row.contactPhone,
    countryCode: row.countryCode.trim(),
    baseCurrency: row.baseCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
    notes: row.notes,
    status: row.status as MerchantApplicationDto['status'],
    reviewedByUserId: row.reviewedByUserId,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    decisionNote: row.decisionNote,
    createdMerchantId: row.createdMerchantId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function mapPlanDto(row: typeof saasPlans.$inferSelect): SaasPlanDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    monthlyPriceUsdCents: row.monthlyPriceUsdCents,
    maxBranches: row.maxBranches,
    maxStaff: row.maxStaff,
    features: row.featuresJson ?? {},
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString()
  };
}

export function registerPlatformRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  emailSender?: EmailSender
): void {
  // Public merchant onboarding intake
  fastify.post('/api/platform/applications', async (request, reply) => {
    const body = parseBody(submitMerchantApplicationSchema, request.body);

    const [existingMerchant] = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.slug, body.requestedSlug))
      .limit(1);

    if (existingMerchant) {
      throw conflict('MERCHANT_SLUG_TAKEN', `Merchant slug "${body.requestedSlug}" is already in use.`);
    }

    const [created] = await db
      .insert(merchantApplications)
      .values({
        businessName: body.businessName,
        requestedSlug: body.requestedSlug,
        ownerEmail: body.ownerEmail,
        ownerName: body.ownerName,
        contactPhone: body.contactPhone ?? null,
        countryCode: body.countryCode.toUpperCase(),
        baseCurrency: body.baseCurrency,
        notes: body.notes ?? null,
        status: 'pending'
      })
      .returning();

    await recordAuditLog(db, {
      actorType: 'customer',
      action: 'merchant.application.submitted',
      targetType: 'merchant_application',
      targetId: created!.id,
      metadata: { requestedSlug: body.requestedSlug, ownerEmail: body.ownerEmail }
    });

    reply.code(201);
    return { application: mapApplicationDto(created!) };
  });

  fastify.get('/api/platform/plans', async () => {
    const rows = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.isActive, true))
      .orderBy(saasPlans.monthlyPriceUsdCents);
    return { plans: rows.map(mapPlanDto) };
  });

  fastify.post('/api/platform/plans', async (request, reply) => {
    const operator = await requirePlatformOperator(db, env, betterAuth, request, 'platform.plans.manage');
    const body = parseBody(createSaasPlanSchema, request.body);

    const [dup] = await db
      .select({ id: saasPlans.id })
      .from(saasPlans)
      .where(eq(saasPlans.code, body.code))
      .limit(1);
    if (dup) {
      throw conflict('PLAN_CODE_EXISTS', 'SaaS plan code already exists.');
    }

    const [created] = await db
      .insert(saasPlans)
      .values({
        code: body.code,
        name: body.name,
        description: body.description,
        monthlyPriceUsdCents: body.monthlyPriceUsdCents,
        maxBranches: body.maxBranches,
        maxStaff: body.maxStaff,
        featuresJson: body.features,
        isActive: body.isActive
      })
      .returning();

    await recordAuditLog(db, {
      actorUserId: operator.authUserId,
      actorType: 'platform_operator',
      action: 'platform.plan.created',
      targetType: 'saas_plan',
      targetId: created!.id,
      metadata: { code: body.code }
    });

    reply.code(201);
    return { plan: mapPlanDto(created!) };
  });

  fastify.get('/api/platform/applications', async (request) => {
    await requirePlatformOperator(db, env, betterAuth, request, 'platform.merchants.review');
    const rows = await db
      .select()
      .from(merchantApplications)
      .orderBy(desc(merchantApplications.createdAt))
      .limit(100);
    return { applications: rows.map(mapApplicationDto) };
  });

  fastify.post<{ Params: { applicationId: string } }>(
    '/api/platform/applications/:applicationId/review',
    async (request) => {
      const operator = await requirePlatformOperator(
        db,
        env,
        betterAuth,
        request,
        'platform.merchants.review'
      );
      const applicationId = parseUuid(request.params.applicationId, 'applicationId');
      const body = parseBody(reviewMerchantApplicationSchema, request.body);

      if (body.decision === 'reject') {
        const [updated] = await db
          .update(merchantApplications)
          .set({
            status: 'rejected',
            reviewedByUserId: operator.authUserId,
            reviewedAt: new Date(),
            decisionNote: body.decisionNote ?? 'Application rejected.',
            updatedAt: new Date()
          })
          .where(
            and(
              eq(merchantApplications.id, applicationId),
              eq(merchantApplications.status, 'pending')
            )
          )
          .returning();

        if (!updated) {
          throw notFound('APPLICATION_NOT_FOUND_OR_REVIEWED', 'Pending application not found.');
        }

        await recordAuditLog(db, {
          actorUserId: operator.authUserId,
          actorType: 'platform_operator',
          action: 'merchant.application.rejected',
          targetType: 'merchant_application',
          targetId: updated.id,
          metadata: { decisionNote: body.decisionNote ?? null }
        });

        return { application: mapApplicationDto(updated), merchant: null };
      }

      // Approve & provision tenant + owner + manual SaaS subscription
      await requirePlatformOperator(db, env, betterAuth, request, 'platform.merchants.manage');

      const [appRow] = await db
        .select()
        .from(merchantApplications)
        .where(eq(merchantApplications.id, applicationId))
        .limit(1);

      if (!appRow) {
        throw notFound('APPLICATION_NOT_FOUND', 'Merchant application not found.');
      }
      if (appRow.status !== 'pending' && appRow.status !== 'under_review') {
        throw conflict('APPLICATION_ALREADY_DECIDED', `Application is already ${appRow.status}.`);
      }

      const [slugTaken] = await db
        .select({ id: merchants.id })
        .from(merchants)
        .where(eq(merchants.slug, appRow.requestedSlug))
        .limit(1);
      if (slugTaken) {
        throw conflict('MERCHANT_SLUG_TAKEN', 'Requested merchant slug is no longer available.');
      }

      const [planRow] = await db
        .select()
        .from(saasPlans)
        .where(eq(saasPlans.code, body.planCode))
        .limit(1);
      if (!planRow) {
        throw badRequest('INVALID_SAAS_PLAN', `Unknown SaaS plan code "${body.planCode}".`);
      }

      const tempPassword =
        body.ownerTemporaryPassword ?? `Init-${crypto.randomBytes(6).toString('hex')}!9`;
      const tempHash = await hashBetterAuthPassword(betterAuth, tempPassword);

      const provisioned = await db.transaction(async (tx) => {
        const now = new Date();
        const initialStatus = body.activateImmediately ? 'active' : 'approved';

        const [merchantRow] = await tx
          .insert(merchants)
          .values({
            slug: appRow.requestedSlug,
            name: appRow.businessName,
            status: initialStatus,
            countryCode: appRow.countryCode,
            baseCurrency: appRow.baseCurrency,
            checkoutCurrencies: ['USD', 'KHR'],
            defaultLocale: 'en'
          })
          .returning();

        await tx.insert(storeSettings).values({
          merchantId: merchantRow!.id,
          storeName: appRow.businessName,
          tagline: `${appRow.businessName} — Fresh coffee pickup`,
          pickupAddress: 'Main Branch, Phnom Penh',
          pickupInstructions: 'Show your order number at the pickup bar.',
          operatingHoursText: 'Mon-Sun: 7:00 AM - 8:00 PM',
          isOpen: true,
          currency: appRow.baseCurrency,
          baseCurrency: appRow.baseCurrency,
          checkoutCurrencies: ['USD', 'KHR'],
          defaultLocale: 'en'
        });

        await tx.insert(pickupLocations).values({
          merchantId: merchantRow!.id,
          slug: 'main-branch',
          name: `${appRow.businessName} — Main Branch`,
          district: 'Phnom Penh',
          address: 'Phnom Penh',
          pickupInstructions: 'Pick up at the espresso bar.',
          operatingHoursText: 'Mon-Sun: 7:00 AM - 8:00 PM',
          latitude: 11.5564,
          longitude: 104.9282,
          isOpen: true,
          isDefault: true,
          sortOrder: 0
        });

        await tx.insert(merchantExchangeRates).values({
          merchantId: merchantRow!.id,
          fromCurrency: 'USD',
          toCurrency: 'KHR',
          rate: 4100,
          roundingStep: 100,
          createdByUserId: operator.authUserId
        });

        const roleMap = await ensureMerchantSystemRoles(tx as unknown as AppDb, merchantRow!.id);
        const ownerRoleId = roleMap.get('merchant_owner');
        if (!ownerRoleId) {
          throw new Error('Failed to create merchant_owner role.');
        }

        const ownerEmail = appRow.ownerEmail.toLowerCase();
        const [existingOwner] = await tx
          .select()
          .from(authUsers)
          .where(eq(authUsers.email, ownerEmail))
          .limit(1);

        let ownerUserId = existingOwner?.id;
        if (!ownerUserId) {
          ownerUserId = crypto.randomBytes(16).toString('hex');
          await tx.insert(authUsers).values({
            id: ownerUserId,
            email: ownerEmail,
            name: appRow.ownerName,
            role: 'admin',
            emailVerified: true,
            banned: false,
            createdAt: now,
            updatedAt: now
          });
          await tx.insert(authAccounts).values({
            id: crypto.randomBytes(16).toString('hex'),
            accountId: ownerUserId,
            providerId: 'credential',
            userId: ownerUserId,
            password: tempHash,
            createdAt: now,
            updatedAt: now
          });
        }

        await tx.insert(merchantMemberships).values({
          merchantId: merchantRow!.id,
          authUserId: ownerUserId,
          email: ownerEmail,
          displayName: appRow.ownerName,
          roleId: ownerRoleId,
          branchScopeMode: 'all_branches',
          isActive: true,
          invitedByUserId: operator.authUserId
        });

        await tx.insert(merchantSubscriptions).values({
          merchantId: merchantRow!.id,
          planId: planRow.id,
          status: 'active',
          assignedByUserId: operator.authUserId,
          note: `Provisioned on application approval (${planRow.code}).`
        });

        const [updatedApp] = await tx
          .update(merchantApplications)
          .set({
            status: 'approved',
            reviewedByUserId: operator.authUserId,
            reviewedAt: now,
            decisionNote: body.decisionNote ?? 'Approved by platform operator.',
            createdMerchantId: merchantRow!.id,
            updatedAt: now
          })
          .where(eq(merchantApplications.id, applicationId))
          .returning();

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: merchantRow!.id,
          actorUserId: operator.authUserId,
          actorType: 'platform_operator',
          action: 'platform.application.approved',
          targetType: 'merchant',
          targetId: merchantRow!.id,
          metadata: {
            applicationId,
            slug: merchantRow!.slug,
            ownerEmail,
            planCode: planRow.code
          }
        });

        return {
          application: updatedApp!,
          merchant: merchantRow!,
          createdNewOwnerAccount: !existingOwner
        };
      });

      if (emailSender) {
        if (emailSender.sendGenericEmail) {
          await emailSender
            .sendGenericEmail({
              to: appRow.ownerEmail,
              subject: `${appRow.businessName} approved on Kampot SaaS Platform`,
              text: `Your merchant "${appRow.businessName}" (/m/${appRow.requestedSlug}) has been approved under the ${planRow.name} plan.`
            })
            .catch(() => {});
        } else {
          await emailSender
            .sendVerificationEmail({
              to: appRow.ownerEmail,
              name: appRow.ownerName,
              verifyUrl: `/m/${appRow.requestedSlug}/staff/login`
            })
            .catch(() => {});
        }
      }

      const merchantDto: MerchantSummaryDto = {
        id: provisioned.merchant.id,
        slug: provisioned.merchant.slug,
        name: provisioned.merchant.name,
        status: provisioned.merchant.status as MerchantSummaryDto['status'],
        baseCurrency: provisioned.merchant.baseCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
        checkoutCurrencies: ['USD', 'KHR'],
        defaultLocale: provisioned.merchant.defaultLocale === 'kh' ? 'kh' : 'en',
        createdAt: provisioned.merchant.createdAt.toISOString()
      };

      return {
        application: mapApplicationDto(provisioned.application),
        merchant: merchantDto,
        ...(provisioned.createdNewOwnerAccount ? { ownerTemporaryPassword: tempPassword } : {})
      };
    }
  );

  fastify.get('/api/platform/merchants', async (request) => {
    await requirePlatformOperator(db, env, betterAuth, request, 'platform.merchants.review');

    const rows = await db
      .select()
      .from(merchants)
      .orderBy(desc(merchants.createdAt));

    const results = await Promise.all(
      rows.map(async (m) => {
        const [[branchCountRow], [subRow]] = await Promise.all([
          db
            .select({ value: count() })
            .from(pickupLocations)
            .where(eq(pickupLocations.merchantId, m.id)),
          db
            .select({
              sub: merchantSubscriptions,
              plan: saasPlans
            })
            .from(merchantSubscriptions)
            .innerJoin(saasPlans, eq(saasPlans.id, merchantSubscriptions.planId))
            .where(eq(merchantSubscriptions.merchantId, m.id))
            .orderBy(desc(merchantSubscriptions.effectiveFrom), desc(merchantSubscriptions.createdAt))
            .limit(1)
        ]);

        return {
          id: m.id,
          slug: m.slug,
          name: m.name,
          status: m.status,
          baseCurrency: m.baseCurrency.trim(),
          defaultLocale: m.defaultLocale,
          branchCount: Number(branchCountRow?.value ?? 0),
          subscription: subRow
            ? {
                id: subRow.sub.id,
                merchantId: subRow.sub.merchantId,
                planId: subRow.sub.planId,
                planCode: subRow.plan.code,
                planName: subRow.plan.name,
                status: subRow.sub.status,
                effectiveFrom: subRow.sub.effectiveFrom.toISOString(),
                expiresAt: subRow.sub.expiresAt ? subRow.sub.expiresAt.toISOString() : null,
                graceUntil: subRow.sub.graceUntil ? subRow.sub.graceUntil.toISOString() : null,
                branchLimitOverride: subRow.sub.branchLimitOverride,
                staffLimitOverride: subRow.sub.staffLimitOverride,
                featureOverrides: subRow.sub.featureOverridesJson ?? {},
                assignedByUserId: subRow.sub.assignedByUserId,
                note: subRow.sub.note,
                createdAt: subRow.sub.createdAt.toISOString(),
                updatedAt: subRow.sub.updatedAt.toISOString()
              }
            : null,
          createdAt: m.createdAt.toISOString()
        };
      })
    );

    return { merchants: results };
  });

  fastify.patch<{ Params: { merchantId: string } }>(
    '/api/platform/merchants/:merchantId/status',
    async (request) => {
      const operator = await requirePlatformOperator(
        db,
        env,
        betterAuth,
        request,
        'platform.merchants.manage'
      );
      const merchantId = parseUuid(request.params.merchantId, 'merchantId');
      const body = parseBody(updateMerchantStatusSchema, request.body);

      const [updated] = await db
        .update(merchants)
        .set({ status: body.status, updatedAt: new Date() })
        .where(eq(merchants.id, merchantId))
        .returning();

      if (!updated) {
        throw notFound('MERCHANT_NOT_FOUND', 'Merchant not found.');
      }

      await recordAuditLog(db, {
        merchantId,
        actorUserId: operator.authUserId,
        actorType: 'platform_operator',
        action: 'merchant.status.updated',
        targetType: 'merchant',
        targetId: merchantId,
        metadata: { status: body.status, reason: body.reason ?? null }
      });

      return {
        merchant: {
          id: updated.id,
          slug: updated.slug,
          name: updated.name,
          status: updated.status,
          baseCurrency: updated.baseCurrency.trim(),
          checkoutCurrencies: updated.checkoutCurrencies,
          defaultLocale: updated.defaultLocale,
          createdAt: updated.createdAt.toISOString()
        }
      };
    }
  );

  fastify.post<{ Params: { merchantId: string } }>(
    '/api/platform/merchants/:merchantId/subscription',
    async (request, reply) => {
      const operator = await requirePlatformOperator(
        db,
        env,
        betterAuth,
        request,
        'platform.plans.manage'
      );
      const merchantId = parseUuid(request.params.merchantId, 'merchantId');
      const body = parseBody(assignMerchantSubscriptionSchema, request.body);

      const [[merchant], [plan]] = await Promise.all([
        db.select({ id: merchants.id }).from(merchants).where(eq(merchants.id, merchantId)).limit(1),
        db.select().from(saasPlans).where(eq(saasPlans.id, body.planId)).limit(1)
      ]);

      if (!merchant || !plan) {
        throw notFound('MERCHANT_OR_PLAN_NOT_FOUND', 'Merchant or SaaS plan not found.');
      }

      const [created] = await db
        .insert(merchantSubscriptions)
        .values({
          merchantId,
          planId: plan.id,
          status: body.status,
          effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : new Date(),
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          graceUntil: body.graceUntil ? new Date(body.graceUntil) : null,
          branchLimitOverride: body.branchLimitOverride ?? null,
          staffLimitOverride: body.staffLimitOverride ?? null,
          featureOverridesJson: body.featureOverrides ?? {},
          assignedByUserId: operator.authUserId,
          note: body.note ?? 'Manually assigned by platform operator (no automatic billing).'
        })
        .returning();

      await recordAuditLog(db, {
        merchantId,
        actorUserId: operator.authUserId,
        actorType: 'platform_operator',
        action: 'merchant.subscription.assigned',
        targetType: 'merchant_subscription',
        targetId: created!.id,
        metadata: {
          planCode: plan.code,
          status: body.status,
          expiresAt: body.expiresAt ?? null,
          graceUntil: body.graceUntil ?? null
        }
      });

      reply.code(201);
      return {
        subscription: {
          id: created!.id,
          merchantId: created!.merchantId,
          planId: created!.planId,
          planCode: plan.code,
          planName: plan.name,
          status: created!.status,
          effectiveFrom: created!.effectiveFrom.toISOString(),
          expiresAt: created!.expiresAt ? created!.expiresAt.toISOString() : null,
          graceUntil: created!.graceUntil ? created!.graceUntil.toISOString() : null,
          branchLimitOverride: created!.branchLimitOverride,
          staffLimitOverride: created!.staffLimitOverride,
          featureOverrides: created!.featureOverridesJson ?? {},
          assignedByUserId: created!.assignedByUserId,
          note: created!.note,
          createdAt: created!.createdAt.toISOString(),
          updatedAt: created!.updatedAt.toISOString()
        }
      };
    }
  );

  fastify.get('/api/platform/audit-logs', async (request) => {
    await requirePlatformOperator(db, env, betterAuth, request, 'platform.audit.read');
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(150);

    return {
      logs: rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        actorUserId: r.actorUserId,
        actorType: r.actorType,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: r.metadataJson ?? {},
        createdAt: r.createdAt.toISOString()
      }))
    };
  });

  fastify.get('/api/platform/reconciliation', async (request) => {
    await requirePlatformOperator(db, env, betterAuth, request, 'platform.audit.read');
    return reconcileDomain1State(db);
  });
}
