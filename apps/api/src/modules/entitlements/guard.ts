import { and, count, desc, eq } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import type { SaasSubscriptionStatus } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import {
  merchantMemberships,
  merchantSubscriptions,
  saasPlans
} from '../../db/platformTenancySchema.js';
import { pickupLocations } from '../../db/schema.js';

export interface EffectiveEntitlements {
  subscriptionId: string | null;
  planCode: string;
  planName: string;
  effectiveStatus: SaasSubscriptionStatus;
  maxBranches: number | null;
  maxStaff: number | null;
  features: Record<string, boolean>;
  isOperational: boolean;
}

export async function resolveMerchantEntitlements(
  db: AppDb,
  merchantId: string,
  now = new Date()
): Promise<EffectiveEntitlements> {
  const [sub] = await db
    .select({
      sub: merchantSubscriptions,
      plan: saasPlans
    })
    .from(merchantSubscriptions)
    .innerJoin(saasPlans, eq(saasPlans.id, merchantSubscriptions.planId))
    .where(eq(merchantSubscriptions.merchantId, merchantId))
    .orderBy(desc(merchantSubscriptions.effectiveFrom), desc(merchantSubscriptions.createdAt))
    .limit(1);

  if (!sub) {
    return {
      subscriptionId: null,
      planCode: 'kampot_internal',
      planName: 'Kampot Coffee Internal',
      effectiveStatus: 'active',
      maxBranches: null,
      maxStaff: null,
      features: {},
      isOperational: true
    };
  }

  let effectiveStatus = sub.sub.status as SaasSubscriptionStatus;
  if (effectiveStatus === 'active' || effectiveStatus === 'trial' || effectiveStatus === 'grace_period') {
    if (sub.sub.expiresAt && sub.sub.expiresAt.getTime() < now.getTime()) {
      if (sub.sub.graceUntil && sub.sub.graceUntil.getTime() >= now.getTime()) {
        effectiveStatus = 'grace_period';
      } else {
        effectiveStatus = 'expired';
      }
    }
  }

  const features: Record<string, boolean> = {
    ...(sub.plan.featuresJson ?? {}),
    ...(sub.sub.featureOverridesJson ?? {})
  };

  // Single-business Kampot Coffee deployment runs without SaaS plan or renewal gating.
  return {
    subscriptionId: sub.sub.id,
    planCode: sub.plan.code,
    planName: sub.plan.name,
    effectiveStatus: effectiveStatus === 'expired' ? 'active' : effectiveStatus,
    maxBranches: null,
    maxStaff: null,
    features,
    isOperational: true
  };
}

export async function assertMerchantOperational(
  db: AppDb,
  merchantId: string,
  reply: FastifyReply
): Promise<EffectiveEntitlements | null> {
  const ent = await resolveMerchantEntitlements(db, merchantId);
  if (!ent.isOperational) {
    reply.code(403).send({
      error: {
        code: 'SUBSCRIPTION_INACTIVE',
        message: `Merchant SaaS subscription is ${ent.effectiveStatus}.`
      }
    });
    return null;
  }
  return ent;
}

export async function assertWithinBranchLimit(
  db: AppDb,
  merchantId: string,
  reply: FastifyReply
): Promise<boolean> {
  const ent = await assertMerchantOperational(db, merchantId, reply);
  if (!ent) return false;
  if (ent.maxBranches === null) return true;

  const [row] = await db
    .select({ value: count() })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId));
  const current = Number(row?.value ?? 0);
  if (current >= ent.maxBranches) {
    reply.code(403).send({
      error: {
        code: 'PLAN_BRANCH_LIMIT_REACHED',
        message: `Your SaaS plan allows up to ${ent.maxBranches} branch(es). Upgrade manually with Platform Support.`
      }
    });
    return false;
  }
  return true;
}

export async function assertWithinStaffLimit(
  db: AppDb,
  merchantId: string,
  reply: FastifyReply
): Promise<boolean> {
  const ent = await assertMerchantOperational(db, merchantId, reply);
  if (!ent) return false;
  if (ent.maxStaff === null) return true;

  const [row] = await db
    .select({ value: count() })
    .from(merchantMemberships)
    .where(and(eq(merchantMemberships.merchantId, merchantId), eq(merchantMemberships.isActive, true)));
  const current = Number(row?.value ?? 0);
  if (current >= ent.maxStaff) {
    reply.code(403).send({
      error: {
        code: 'PLAN_STAFF_LIMIT_REACHED',
        message: `Your SaaS plan allows up to ${ent.maxStaff} active staff account(s).`
      }
    });
    return false;
  }
  return true;
}

export function assertPlanFeature(
  _entitlements: EffectiveEntitlements,
  _featureKey: string,
  _reply: FastifyReply
): boolean {
  return true;
}
