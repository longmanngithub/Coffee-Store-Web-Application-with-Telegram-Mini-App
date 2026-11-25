import { eq, sql } from 'drizzle-orm';
import { DOMAIN1_PERMISSIONS } from '@coffee/shared';
import type { AppDb } from './client.js';
import {
  KAMPOT_MERCHANT_ID,
  KAMPOT_MERCHANT_SLUG,
  merchants
} from './merchantsSchema.js';
import {
  merchantCustomers,
  merchantExchangeRates,
  merchantMemberships,
  merchantRoles,
  merchantSubscriptions,
  saasPlans
} from './platformTenancySchema.js';

export const DEFAULT_ROLE_TEMPLATES: Array<{
  roleKey: string;
  name: string;
  description: string;
  color: string;
  isSystem: boolean;
  permissions: string[];
}> = [
  {
    roleKey: 'merchant_owner',
    name: 'Merchant Owner',
    description: 'Full merchant ownership, billing, roles, menu, branches, and financial oversight.',
    color: '#EA580C',
    isSystem: true,
    permissions: DOMAIN1_PERMISSIONS.filter((p) => !p.startsWith('platform.'))
  },
  {
    roleKey: 'branch_manager',
    name: 'Branch Manager',
    description: 'Manages branch operations, catalog, pricing overrides, payments, and queue.',
    color: '#3B82F6',
    isSystem: true,
    permissions: [
      'merchant.settings.read',
      'merchant.branches.read',
      'merchant.branches.manage',
      'merchant.branches.overrides',
      'merchant.integrations.read',
      'catalog.read',
      'catalog.write',
      'catalog.modifiers.write',
      'catalog.availability.toggle',
      'catalog.import_export',
      'catalog.promotions.manage',
      'orders.read',
      'orders.fulfill',
      'orders.cancel',
      'orders.issue_alert',
      'orders.notes.write',
      'orders.export',
      'payments.read',
      'payments.verify',
      'payments.record_manual',
      'payments.correct',
      'reports.revenue.read',
      'customers.read',
      'audit.read',
      'notifications.read',
      'ops.self.access',
      'ops.schedules.manage',
      'ops.payroll.manage',
      'ops.training.manage',
      'ops.checklists.manage',
      'ops.maintenance.manage',
      'delivery.config.manage',
      'delivery.dispatch.manage',
      'delivery.fleet.manage',
      'delivery.expenses.approve'
    ]
  },
  {
    roleKey: 'dispatcher',
    name: 'Dispatcher',
    description: 'Manages branch delivery dispatch queues, driver assignments, and live fleet map.',
    color: '#0EA5E9',
    isSystem: true,
    permissions: [
      'orders.read',
      'orders.notes.write',
      'orders.issue_alert',
      'delivery.dispatch.manage',
      'delivery.fleet.read',
      'merchant.branches.read',
      'ops.self.access'
    ]
  },
  {
    roleKey: 'driver',
    name: 'Delivery Driver',
    description: 'Delivers assigned orders, updates en-route status, verifies customer handoff PINs, and submits expenses.',
    color: '#14B8A6',
    isSystem: true,
    permissions: [
      'delivery.driver.access',
      'delivery.expenses.submit',
      'ops.self.access'
    ]
  },
  {
    roleKey: 'cashier',
    name: 'Cashier',
    description: 'Handles front-counter orders, cash receipts, and external KHQR verification.',
    color: '#10B981',
    isSystem: true,
    permissions: [
      'catalog.read',
      'orders.read',
      'payments.read',
      'payments.verify',
      'payments.record_manual',
      'ops.self.access'
    ]
  },
  {
    roleKey: 'barista',
    name: 'Barista',
    description: 'Prepares pickup drinks, manages queue status, and toggles out-of-stock items.',
    color: '#D97706',
    isSystem: true,
    permissions: [
      'catalog.read',
      'catalog.availability.toggle',
      'orders.read',
      'orders.fulfill',
      'orders.cancel',
      'orders.issue_alert',
      'orders.notes.write',
      'payments.read',
      'ops.self.access'
    ]
  },
  {
    roleKey: 'accountant',
    name: 'Accountant',
    description: 'Audits verified revenue, reconciles payment evidence, and exports ledgers.',
    color: '#8B5CF6',
    isSystem: true,
    permissions: [
      'merchant.settings.read',
      'orders.read',
      'orders.export',
      'payments.read',
      'payments.verify',
      'payments.correct',
      'reports.revenue.read',
      'audit.read',
      'ops.self.access',
      'ops.payroll.manage'
    ]
  }
];

export async function ensureMerchantSystemRoles(
  db: AppDb,
  merchantId: string
): Promise<Map<string, string>> {
  const roleMap = new Map<string, string>();

  for (const tpl of DEFAULT_ROLE_TEMPLATES) {
    await db
      .insert(merchantRoles)
      .values({
        merchantId,
        roleKey: tpl.roleKey,
        name: tpl.name,
        description: tpl.description,
        color: tpl.color,
        isSystem: tpl.isSystem,
        permissionsJson: tpl.permissions
      })
      .onConflictDoUpdate({
        target: [merchantRoles.merchantId, merchantRoles.roleKey],
        set: {
          permissionsJson: tpl.permissions,
          updatedAt: new Date()
        },
        setWhere: eq(merchantRoles.isSystem, true)
      });
  }

  const rows = await db
    .select({ id: merchantRoles.id, roleKey: merchantRoles.roleKey })
    .from(merchantRoles)
    .where(eq(merchantRoles.merchantId, merchantId));
  for (const row of rows) {
    roleMap.set(row.roleKey, row.id);
  }
  return roleMap;
}

export async function ensureDefaultSaasPlans(db: AppDb): Promise<Map<string, string>> {
  const plans = [
    {
      code: 'starter',
      name: 'Starter Cafe',
      description: 'Up to 3 branches, Khmer/English storefront, manual KHQR & cash ledger',
      monthlyPriceUsdCents: 2900,
      maxBranches: 3,
      maxStaff: 10,
      featuresJson: {
        multiBranch: true,
        bilingualMenu: true,
        dualCurrencyKhr: true,
        customRoles: false,
        realtimeStaffBoard: true
      }
    },
    {
      code: 'growth',
      name: 'Growth Roastery',
      description: 'Up to 25 branches, custom roles, dual currency rates, audit logs',
      monthlyPriceUsdCents: 7900,
      maxBranches: 25,
      maxStaff: 60,
      featuresJson: {
        multiBranch: true,
        bilingualMenu: true,
        dualCurrencyKhr: true,
        customRoles: true,
        realtimeStaffBoard: true
      }
    },
    {
      code: 'enterprise',
      name: 'Enterprise Chain',
      description: 'Unlimited branches, dedicated support, custom RBAC & full audit exports',
      monthlyPriceUsdCents: 19900,
      maxBranches: null,
      maxStaff: null,
      featuresJson: {
        multiBranch: true,
        bilingualMenu: true,
        dualCurrencyKhr: true,
        customRoles: true,
        realtimeStaffBoard: true
      }
    }
  ];

  for (const plan of plans) {
    await db
      .insert(saasPlans)
      .values(plan)
      .onConflictDoNothing({ target: saasPlans.code });
  }

  const rows = await db.select({ id: saasPlans.id, code: saasPlans.code }).from(saasPlans);
  return new Map(rows.map((r) => [r.code, r.id]));
}

/** Ensure Kampot Coffee (default upgrade merchant) row exists. */
export async function ensureKampotMerchant(db: AppDb): Promise<void> {
  await db
    .insert(merchants)
    .values({
      id: KAMPOT_MERCHANT_ID,
      slug: KAMPOT_MERCHANT_SLUG,
      name: 'Kampot Coffee',
      status: 'active',
      countryCode: 'KH',
      baseCurrency: 'USD',
      checkoutCurrencies: ['USD', 'KHR'],
      defaultLocale: 'en'
    })
    .onConflictDoNothing({ target: merchants.id });
}

/**
 * Idempotent Domain 1 backfill safe to re-run on live upgrades or after seeding.
 * Preserves existing UUIDs, null pickup_location_id values, order numbers,
 * and ensures zero store admins are escalated into platform operators.
 */
export async function runDomain1Backfill(db: AppDb): Promise<void> {
  await ensureKampotMerchant(db);

  const planMap = await ensureDefaultSaasPlans(db);
  const enterpriseId = planMap.get('enterprise');

  if (enterpriseId) {
    const existingSub = await db
      .select({ id: merchantSubscriptions.id })
      .from(merchantSubscriptions)
      .where(eq(merchantSubscriptions.merchantId, KAMPOT_MERCHANT_ID))
      .limit(1);

    if (existingSub.length === 0) {
      await db.insert(merchantSubscriptions).values({
        merchantId: KAMPOT_MERCHANT_ID,
        planId: enterpriseId,
        status: 'active',
        note: 'Kampot Coffee legacy upgrade backfill'
      });
    }
  }

  const existingRate = await db
    .select({ id: merchantExchangeRates.id })
    .from(merchantExchangeRates)
    .where(eq(merchantExchangeRates.merchantId, KAMPOT_MERCHANT_ID))
    .limit(1);
  if (existingRate.length === 0) {
    await db.insert(merchantExchangeRates).values({
      merchantId: KAMPOT_MERCHANT_ID,
      fromCurrency: 'USD',
      toCurrency: 'KHR',
      rate: 4100,
      roundingStep: 100
    });
  }

  await ensureMerchantSystemRoles(db, KAMPOT_MERCHANT_ID);

  // Backfill staff & store admins into Kampot Coffee merchant_memberships (never platform operators).
  await db.execute(sql`
    INSERT INTO merchant_memberships (merchant_id, auth_user_id, staff_user_id, email, display_name, role_id, branch_scope_mode, is_active)
    SELECT
      ${KAMPOT_MERCHANT_ID}::uuid,
      au.id,
      su.id,
      LOWER(COALESCE(au.email, su.email)),
      COALESCE(su.display_name, au.name),
      mr.id,
      'all_branches',
      COALESCE(su.is_active, true)
    FROM auth_users au
    FULL OUTER JOIN staff_users su ON LOWER(su.email) = LOWER(au.email)
    JOIN merchant_roles mr
      ON mr.merchant_id = ${KAMPOT_MERCHANT_ID}::uuid
      AND mr.role_key = CASE
        WHEN COALESCE(au.role, su.role) = 'admin' THEN 'merchant_owner'
        ELSE 'barista'
      END
    WHERE COALESCE(au.role, '') IN ('admin', 'staff') OR su.id IS NOT NULL
    ON CONFLICT (merchant_id, email) DO NOTHING
  `);

  // Backfill legacy customers with marketing_consent_status = 'not_asked' (never inferred).
  await db.execute(sql`
    INSERT INTO merchant_customers (merchant_id, customer_id, is_guest, preferred_locale, marketing_consent_status, marketing_consented_at)
    SELECT ${KAMPOT_MERCHANT_ID}::uuid, c.id, c.is_guest, c.preferred_locale, 'not_asked', NULL
    FROM customers c
    ON CONFLICT (merchant_id, customer_id) DO NOTHING
  `);

  // Stamp payments & orders backfill classification if any row predated Domain 1 columns.
  await db.execute(sql`
    UPDATE payments
    SET
      payment_classification = CASE WHEN provider = 'stripe' THEN 'simulated_sandbox' ELSE 'real_external' END,
      provider_evidence_status = CASE
        WHEN provider = 'stripe' AND status = 'succeeded' THEN 'sandbox_succeeded'
        WHEN provider = 'cutluy' AND status = 'succeeded' THEN 'webhook_completed'
        WHEN provider = 'cutluy' AND status = 'failed' THEN 'webhook_failed'
        WHEN provider = 'cutluy' AND status IN ('created','requires_action','processing','scanned') THEN 'webhook_pending'
        ELSE 'none'
      END,
      verification_status = CASE
        WHEN provider = 'stripe' THEN 'simulated_not_real'
        WHEN provider = 'cutluy' AND status = 'succeeded' AND verification_status = 'unverified' THEN 'provider_evidence_received'
        ELSE verification_status
      END
    WHERE payment_classification IS NULL
       OR (provider = 'stripe' AND verification_status <> 'simulated_not_real')
  `);

  await db.execute(sql`
    UPDATE orders o
    SET
      checkout_total_minor = CASE WHEN o.checkout_total_minor = 0 THEN o.total_cents ELSE o.checkout_total_minor END,
      payment_classification = COALESCE(
        (SELECT CASE WHEN p.provider = 'stripe' THEN 'simulated_sandbox' ELSE 'real_external' END
         FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1),
        o.payment_classification
      ),
      provider_evidence_status = COALESCE(
        (SELECT p.provider_evidence_status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1),
        o.provider_evidence_status
      ),
      verification_status = COALESCE(
        (SELECT p.verification_status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1),
        o.verification_status
      )
    WHERE o.checkout_total_minor = 0 AND o.total_cents > 0
  `);
}

export interface Domain1ReconciliationReport {
  kampotMerchantExists: boolean;
  totalBranches: number;
  kampotBranches: number;
  totalOrders: number;
  totalOrdersCents: number;
  sandboxOrders: number;
  realOrUnverifiedOrders: number;
  nullPickupOrdersPreserved: number;
  customersCount: number;
  merchantCustomersCount: number;
  inferredConsentCount: number;
  autoEscalatedPlatformAdmins: number;
}

export async function reconcileDomain1State(db: AppDb): Promise<Domain1ReconciliationReport> {
  const merchantRes = await db
    .select({ id: merchants.id })
    .from(merchants)
    .where(eq(merchants.id, KAMPOT_MERCHANT_ID));

  const res = await db.execute(sql`
    SELECT
      (SELECT COUNT(*)::int FROM pickup_locations) AS total_branches,
      (SELECT COUNT(*)::int FROM pickup_locations WHERE merchant_id = ${KAMPOT_MERCHANT_ID}::uuid) AS kampot_branches,
      (SELECT COUNT(*)::int FROM orders) AS total_orders,
      (SELECT COALESCE(SUM(total_cents), 0)::bigint FROM orders) AS total_orders_cents,
      (SELECT COUNT(*)::int FROM orders WHERE payment_classification = 'simulated_sandbox') AS sandbox_orders,
      (SELECT COUNT(*)::int FROM orders WHERE payment_classification <> 'simulated_sandbox') AS real_orders,
      (SELECT COUNT(*)::int FROM orders WHERE pickup_location_id IS NULL) AS null_pickup_orders,
      (SELECT COUNT(*)::int FROM customers) AS customers_count,
      (SELECT COUNT(*)::int FROM merchant_customers WHERE merchant_id = ${KAMPOT_MERCHANT_ID}::uuid) AS mc_count,
      (SELECT COUNT(*)::int FROM merchant_customers WHERE marketing_consent_status <> 'not_asked' AND marketing_consented_at IS NULL) AS inferred_consent_count,
      (SELECT COUNT(*)::int FROM platform_role_assignments) AS platform_admins_count
  `);

  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  return {
    kampotMerchantExists: merchantRes.length === 1,
    totalBranches: Number(row.total_branches ?? 0),
    kampotBranches: Number(row.kampot_branches ?? 0),
    totalOrders: Number(row.total_orders ?? 0),
    totalOrdersCents: Number(row.total_orders_cents ?? 0),
    sandboxOrders: Number(row.sandbox_orders ?? 0),
    realOrUnverifiedOrders: Number(row.real_orders ?? 0),
    nullPickupOrdersPreserved: Number(row.null_pickup_orders ?? 0),
    customersCount: Number(row.customers_count ?? 0),
    merchantCustomersCount: Number(row.mc_count ?? 0),
    inferredConsentCount: Number(row.inferred_consent_count ?? 0),
    autoEscalatedPlatformAdmins: Number(row.platform_admins_count ?? 0)
  };
}
