import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { auditLogs } from '../src/db/platformTenancySchema.js';
import {
  inventoryCostLayerConsumptions,
  inventoryCostLayers,
  inventoryItems,
  inventoryLocations,
  inventoryMovements,
  inventoryWasteRecords
} from '../src/db/inventoryProcurementSchema.js';
import {
  customerPassPurchases,
  customerPasses,
  loyaltyLedgerEntries,
  passPlans,
  passRedemptions,
  paymentSettlementClaims
} from '../src/db/loyaltyPassesSchema.js';
import { checklistRuns, checklistTemplates, checklistTemplateVersions, equipmentRepairTickets } from '../src/db/staffOpsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import {
  customers,
  orderItemOptions,
  orderItems,
  orders,
  payments,
  pickupLocations,
  products
} from '../src/db/schema.js';
import { orderRefunds, posRegisterSessions } from '../src/db/operationsPosSchema.js';
import { seedDatabase } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import type {
  CreateCutluyPaymentInput,
  CutluyGateway,
  CutluyPaymentData,
  CutluyUsageData,
  CutluyWebhookEvent
} from '../src/modules/payments/cutluyGateway.js';
import type {
  CreatePaymentIntentInput,
  StripeGateway,
  StripePaymentIntentData
} from '../src/modules/payments/gateway.js';
import type { TelegramBotClient } from '../src/modules/telegram/bot.js';
import type { TelegramNotifier } from '../src/modules/telegram/notifier.js';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim();

function isSafeTestDatabase(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const dbName = new URL(url).pathname.replace(/^\/+/, '').toLowerCase();
    return dbName === 'coffee_test' || dbName.endsWith('_test');
  } catch {
    return false;
  }
}

class RecordingEmailSender implements EmailSender {
  async sendVerificationEmail() {}
  async sendPasswordResetEmail() {}
  async sendOrderStatusEmail() {}
  async sendOrderIssueAlertEmail() {}
  async sendGenericEmail() {}
}

class FakeStripeGateway implements StripeGateway {
  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    return {
      id: `pi_d7_${Date.now()}`,
      clientSecret: 'secret',
      status: 'requires_payment_method',
      amount: input.amountCents,
      currency: input.currency
    };
  }
  async retrievePaymentIntent(id: string): Promise<StripePaymentIntentData> {
    return { id, clientSecret: null, status: 'requires_payment_method', amount: 0, currency: 'USD' };
  }
  async cancelPaymentIntent(id: string): Promise<StripePaymentIntentData> {
    return { id, clientSecret: null, status: 'canceled', amount: 0, currency: 'USD' };
  }
  constructWebhookEvent(rawBody: Buffer): Stripe.Event {
    return JSON.parse(rawBody.toString('utf8')) as Stripe.Event;
  }
}

class FakeCutluyGateway implements CutluyGateway {
  isConfigured() {
    return true;
  }
  async createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData> {
    return {
      id: 'cutluy_d7',
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_d7',
      qrString: '000201'
    };
  }
  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    return { id: paymentId, status: 'pending', amount: '1.00', currency: 'USD', checkoutUrl: '', qrString: '' };
  }
  async listPayments(): Promise<CutluyPaymentData[]> {
    return [];
  }
  async getUsage(): Promise<CutluyUsageData> {
    return { plan: 'free', limit: 50, used: 0, remaining: 50, periodStart: '', periodEnd: '' };
  }
  verifyAndParseWebhook(): CutluyWebhookEvent {
    return {
      id: 'evt_d7',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: { id: 'cutluy_d7', status: 'succeeded', amount: '1.00', currency: 'USD', referenceId: null, metadata: null }
    };
  }
}

const noopNotifier: TelegramNotifier = {
  async notifyOrderStatus() {
    return { messageId: 9701 };
  },
  async notifyOrderIssueAlert() {}
};

const noopBotClient: TelegramBotClient = {
  async sendMessage() {},
  async answerCallbackQuery() {},
  async setMyCommands() {},
  async setWebhook() {},
  async setChatMenuButton() {}
};

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return list
    .map((entry) => entry.split(';')[0]!)
    .filter(Boolean)
    .join('; ');
}

async function signInWeb(app: FastifyInstance, email: string, password: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  return extractCookieHeader(res.headers['set-cookie']);
}

describe.skipIf(!isSafeTestDatabase(TEST_DATABASE_URL))(
  'Domain 7 Reporting & Intelligence Suite (Disposable PostgreSQL)',
  () => {
    let env: AppEnv;
    let db: AppDb;
    let pool: ReturnType<typeof createDb>['pool'];
    let app: FastifyInstance;

    beforeAll(async () => {
      await runMigrations(TEST_DATABASE_URL!);
      env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain7_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain7_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain7_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain7_test',
        TELEGRAM_BOT_TOKEN: '123456:domain7_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain7Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain7_test',
        BETTER_AUTH_SECRET: 'test-domain7-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!'
      });
      const conn = createDb(TEST_DATABASE_URL!);
      db = conn.db;
      pool = conn.pool;
      app = await buildApp({
        env,
        db,
        emailSender: new RecordingEmailSender(),
        stripeGateway: new FakeStripeGateway(),
        cutluyGateway: new FakeCutluyGateway(),
        telegramNotifier: noopNotifier,
        telegramBotClient: noopBotClient,
        enableRateLimit: false,
        logger: false
      });
    });

    afterAll(async () => {
      await app?.close();
      await pool?.end();
    });

    beforeEach(async () => {
      const tableRows = await db.execute<{ tablename: string }>(
        sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`
      );
      const tableList = tableRows.rows.map((r) => `"${r.tablename}"`).join(', ');
      if (tableList) {
        await db.execute(sql.raw(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`));
      }
      await seedDatabase(db, env, { seedRealisticInventory: true, maxInventoryBranches: 2 });
    }, 30_000);

    it('verifies Domain 7 reporting indexes in unified baseline migration cleanly on PostgreSQL', async () => {
      const client = new Client({ connectionString: TEST_DATABASE_URL! });
      await client.connect();
      try {
        const sqlContent = await fs.readFile(
          path.join(MIGRATIONS_DIR, '0000_unified_baseline.sql'),
          'utf8'
        );
        expect(sqlContent).toContain('orders_merchant_branch_created_idx');
        const idxRes = await client.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE '%_merchant_%'`
        );
        const names = idxRes.rows.map((r) => r.indexname);
        expect(names).toContain('orders_merchant_branch_created_idx');
        expect(names).toContain('order_refunds_merchant_status_completed_idx');
        expect(names).toContain('inventory_movements_merchant_branch_created_idx');
      } finally {
        await client.end();
      }
    });

    it('enforces ICT midnight boundaries, branch scoping, reconciliation parity, cost warnings, CSV audit/safety, and forecast states', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');

      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const branchB = branches.find((b) => b.slug === 'toul-kork-tk') ?? branches[1]!;

      const mgrARes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          email: 'mgr.a.d7@coffee.local',
          displayName: 'Dara Manager A',
          password: 'KampotStaff#2026!',
          role: 'staff',
          roleKey: 'branch_manager',
          branchScopeMode: 'selected_branches',
          branchIds: [branchA.id]
        }
      });
      expect(mgrARes.statusCode).toBe(201);
      const mgrACookie = await signInWeb(app, 'mgr.a.d7@coffee.local', 'KampotStaff#2026!');

      const [prod] = await db
        .select()
        .from(products)
        .where(eq(products.merchantId, KAMPOT_MERCHANT_ID))
        .limit(1);
      expect(prod).toBeTruthy();

      const [cust] = await db
        .insert(customers)
        .values({
          displayName: 'Sokha Customer',
          phone: '+85512345678'
        })
        .returning();

      // Timestamps around Phnom Penh midnight:
      // 2026-11-20 23:55:00+07:00 == 2026-11-20T16:55:00.000Z
      // 2026-11-21 00:05:00+07:00 == 2026-11-20T17:05:00.000Z
      const ictNov20Late = new Date('2026-11-20T16:55:00.000Z');
      const ictNov21Early = new Date('2026-11-20T17:05:00.000Z');

      // 1) Branch A Verified Cash Order on 2026-11-20 23:55 ICT ($5.00 + $0.50 tax + $0.25 service + $1.00 tip - $0.50 discount = $6.25)
      // Also attach TWO payment rows + canonical claim to verify zero double-counting!
      const [ordA1] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-D7-001',
          customerId: cust!.id,
          sourcePlatform: 'pos',
          pickupName: '=SUM(1,2) Guest',
          contactPhone: '+85512345678',
          pickupLocationId: branchA.id,
          pickupLocationNameSnapshot: branchA.name,
          status: 'completed',
          subtotalCents: 500,
          discountCents: 50,
          serviceChargeCents: 25,
          exclusiveTaxCents: 50,
          inclusiveTaxCents: 0,
          tipCents: 100,
          totalCents: 625,
          checkoutCurrency: 'KHR',
          checkoutTotalMinor: 25600,
          exchangeRateKhrPerUsd: 4100,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          acceptedAt: new Date(ictNov20Late.getTime() + 60_000),
          readyAt: new Date(ictNov20Late.getTime() + 5 * 60_000),
          handoffCompletedAt: new Date(ictNov20Late.getTime() + 8 * 60_000),
          createdAt: ictNov20Late
        })
        .returning();

      const [ordA1Item] = await db
        .insert(orderItems)
        .values({
          orderId: ordA1!.id,
          productId: prod!.id,
          productNameSnapshot: prod!.name,
          basePriceCentsSnapshot: 450,
          quantity: 1,
          unitTotalCentsSnapshot: 500,
          lineTotalCentsSnapshot: 500,
          allocatedDiscountCentsSnapshot: 50
        })
        .returning();

      await db.insert(orderItemOptions).values({
        orderItemId: ordA1Item!.id,
        groupNameSnapshot: 'Milk',
        optionLabelSnapshot: 'Oat Milk',
        priceDeltaCentsSnapshot: 50,
        quantity: 1
      });

      // Two payment rows on same order (retry path) + 1 canonical settlement claim
      await db.insert(payments).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordA1!.id,
          provider: 'cash',
          idempotencyKey: `idem-${ordA1!.id}-1`,
          amountCents: 625,
          status: 'failed',
          paymentClassification: 'real_external',
          verificationStatus: 'unverified'
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordA1!.id,
          provider: 'cash',
          idempotencyKey: `idem-${ordA1!.id}-2`,
          amountCents: 625,
          status: 'succeeded',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified'
        }
      ]);
      await db.insert(paymentSettlementClaims).values({
        merchantId: KAMPOT_MERCHANT_ID,
        settlementKey: `settlement:cash:D7-${ordA1!.id.slice(0, 8)}`,
        canonicalProvider: 'cash',
        normalizedReference: `D7-${ordA1!.id.slice(0, 8)}`,
        displayReference: `D7-${ordA1!.id.slice(0, 8)}`,
        amountCents: 625,
        claimSourceType: 'order_payment',
        orderId: ordA1!.id
      });

      // Partial refund ($1.25) on ordA1 on 2026-11-20 ICT -> net = $5.00
      await db.insert(orderRefunds).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: ordA1!.id,
        refundNumber: 'RF-D7-001',
        amountCents: 125,
        refundMethod: 'cash',
        classification: 'real_external',
        status: 'completed',
        reason: 'Partial spill adjustment',
        completedAt: ictNov20Late,
        createdAt: ictNov20Late
      });

      // 2) Branch A Verified CutLuy Order on 2026-11-21 00:05 ICT ($4.00) + full refund on another order ($3.00)
      const [ordA2] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-D7-002',
          customerId: cust!.id,
          sourcePlatform: 'telegram',
          pickupName: 'Malis',
          pickupLocationId: branchA.id,
          pickupLocationNameSnapshot: branchA.name,
          status: 'completed',
          subtotalCents: 400,
          totalCents: 400,
          exchangeRateKhrPerUsd: 4100,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          createdAt: ictNov21Early
        })
        .returning();

      await db.insert(payments).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: ordA2!.id,
        provider: 'cutluy',
        idempotencyKey: `idem-${ordA2!.id}`,
        amountCents: 400,
        status: 'succeeded',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      });

      const [ordA3FullRefund] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-D7-003',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Vibol',
          pickupLocationId: branchA.id,
          pickupLocationNameSnapshot: branchA.name,
          status: 'canceled',
          cancelReason: 'Out of oat milk',
          subtotalCents: 300,
          totalCents: 300,
          exchangeRateKhrPerUsd: 4100,
          paymentClassification: 'real_external',
          verificationStatus: 'reversed',
          createdAt: ictNov21Early
        })
        .returning();

      await db.insert(orderRefunds).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: ordA3FullRefund!.id,
        refundNumber: 'RF-D7-002',
        amountCents: 300,
        refundMethod: 'external_khqr',
        classification: 'real_external',
        status: 'completed',
        reason: 'Full refund',
        completedAt: ictNov21Early,
        createdAt: ictNov21Early
      });

      // 3) Pending verification & Stripe Sandbox orders on Branch A (MUST stay excluded from verified sales)
      await db.insert(orders).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-D7-PEND',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Pending KHQR',
          pickupLocationId: branchA.id,
          status: 'paid',
          subtotalCents: 700,
          totalCents: 700,
          paymentClassification: 'real_external',
          verificationStatus: 'provider_evidence_received',
          providerEvidenceStatus: 'webhook_completed',
          createdAt: ictNov20Late
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-D7-SBOX',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Sandbox Test',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 999,
          totalCents: 999,
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real',
          createdAt: ictNov20Late
        }
      ]);

      // 4) Branch B Verified Order on 2026-11-20 ICT ($8.00) for business-wide & cross-branch tests
      await db.insert(orders).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderNumber: 'KC-D7-BRB',
        customerId: cust!.id,
        sourcePlatform: 'web',
        pickupName: 'Branch B Guest',
        pickupLocationId: branchB.id,
        pickupLocationNameSnapshot: branchB.name,
        status: 'completed',
        subtotalCents: 800,
        totalCents: 800,
        exchangeRateKhrPerUsd: 4100,
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        createdAt: ictNov20Late
      });

      // 5) Seed FIFO cost consumption for ordA1 ($1.50 COGS) while leaving ordA2 uncosted + unresolved opening cost layer
      const [invLocA] = await db
        .select()
        .from(inventoryLocations)
        .where(eq(inventoryLocations.branchId, branchA.id))
        .limit(1);
      const [invItem] = await db
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.merchantId, KAMPOT_MERCHANT_ID))
        .limit(1);

      const [costLayer] = await db
        .insert(inventoryCostLayers)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          locationId: invLocA!.id,
          branchId: branchA.id,
          itemId: invItem!.id,
          itemCode: invItem!.itemCode,
          sourceType: 'manual_receipt',
          initialQuantity: 500,
          remainingQuantity: 482,
          unitCostMicroCents: 83333,
          costStatus: 'resolved',
          ambiguousOpeningBalance: false
        })
        .returning();

      const [movA1] = await db
        .insert(inventoryMovements)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          locationId: invLocA!.id,
          branchId: branchA.id,
          itemId: invItem!.id,
          itemCode: invItem!.itemCode,
          orderId: ordA1!.id,
          movementType: 'order_consume',
          quantityDelta: -18,
          unitCostMicroCents: 83333,
          totalCostCents: 150,
          referenceType: 'order',
          referenceId: ordA1!.id,
          idempotencyKey: `d7-consume-${ordA1!.id}`,
          createdAt: ictNov20Late
        })
        .returning();

      await db.insert(inventoryCostLayerConsumptions).values({
        merchantId: KAMPOT_MERCHANT_ID,
        layerId: costLayer!.id,
        movementId: movA1!.id,
        locationId: invLocA!.id,
        itemCode: invItem!.itemCode,
        quantityConsumed: 18,
        unitCostMicroCents: 83333,
        totalCostCents: 150,
        idempotencyKey: `d7-layer-consume-${ordA1!.id}`
      });

      await db.insert(inventoryWasteRecords).values({
        merchantId: KAMPOT_MERCHANT_ID,
        locationId: invLocA!.id,
        branchId: branchA.id,
        itemId: invItem!.id,
        itemCode: invItem!.itemCode,
        itemName: invItem!.name,
        reason: 'spoilage',
        quantity: 10,
        unit: invItem!.baseUnit,
        unitCostMicroCents: 80000,
        totalCostCents: 80,
        createdAt: ictNov20Late
      });

      // Unresolved opening cost layer so margin warning must appear
      await db.insert(inventoryCostLayers).values({
        merchantId: KAMPOT_MERCHANT_ID,
        locationId: invLocA!.id,
        branchId: branchA.id,
        itemId: invItem!.id,
        itemCode: invItem!.itemCode,
        sourceType: 'opening_balance',
        initialQuantity: 100,
        remainingQuantity: 100,
        unitCostMicroCents: 0,
        costStatus: 'unresolved_opening_cost',
        ambiguousOpeningBalance: true
      });

      // 6) Operations + Loyalty + Drink Pass fixtures on Branch A
      await db.insert(posRegisterSessions).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branchA.id,
        registerCode: 'REG-1',
        status: 'closed_discrepancy_pending',
        openingFloatCents: 5000,
        expectedCashCents: 5625,
        countedCashCents: 5500,
        discrepancyCents: -125,
        openedAt: ictNov20Late,
        closedAt: ictNov20Late
      });

      const [tpl] = await db
        .insert(checklistTemplates)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: branchA.id,
          code: 'd7-open',
          title: 'D7 Open Check',
          checklistType: 'opening',
          recurrenceRule: 'ad_hoc',
          dueTimeLocal: '08:00'
        })
        .returning();
      const [tplVer] = await db
        .insert(checklistTemplateVersions)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          templateId: tpl!.id,
          versionNumber: 1,
          sopBodyEn: 'Clean groupheads',
          itemsJson: []
        })
        .returning();
      await db.insert(checklistRuns).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branchA.id,
        templateId: tpl!.id,
        templateVersionId: tplVer!.id,
        templateVersionNumber: 1,
        sopBodyEnSnapshot: 'Clean groupheads',
        localRunDate: '2026-11-20',
        dueAt: ictNov20Late,
        status: 'completed',
        completedAt: ictNov20Late
      });

      await db.insert(equipmentRepairTickets).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branchA.id,
        ticketNumber: 'RPR-D7-1',
        equipmentCode: 'espresso_main',
        equipmentName: 'Main Espresso',
        takesEquipmentOutOfService: true,
        issueSummary: 'Pressure valve leak',
        status: 'closed',
        createdAt: ictNov20Late,
        closedAt: new Date(ictNov20Late.getTime() + 30 * 60_000)
      });

      const [plan] = await db
        .insert(passPlans)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          code: 'd7-pass',
          name: 'D7 10-Drink Pass',
          priceCents: 2500,
          totalDrinks: 10
        })
        .returning();
      const [passPurchase] = await db
        .insert(customerPassPurchases)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          planId: plan!.id,
          branchId: branchA.id,
          paymentMethod: 'cash',
          verificationStatus: 'staff_verified',
          amountCents: 2500,
          verifiedAt: ictNov20Late,
          createdAt: ictNov20Late
        })
        .returning();
      const [cPass] = await db
        .insert(customerPasses)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          planId: plan!.id,
          purchaseId: passPurchase!.id,
          planNameSnapshot: plan!.name,
          totalDrinks: 10,
          redeemedDrinks: 1,
          termsSnapshotJson: {
            planId: plan!.id,
            code: plan!.code,
            name: plan!.name,
            nameKh: plan!.nameKh ?? null,
            planType: 'drink_pass',
            totalDrinks: 10,
            maxDrinksPerDay: 2,
            maxDrinksPerOrder: 2,
            validityDays: 30,
            coveredUnitCapCents: 500,
            eligibleCategorySlugs: [],
            eligibleProductIds: [],
            eligibleBranchIds: [],
            carryoverAppliedDrinks: 0
          },
          expiresAt: new Date(ictNov20Late.getTime() + 30 * 86_400_000)
        })
        .returning();

      await db.insert(passRedemptions).values({
        merchantId: KAMPOT_MERCHANT_ID,
        passId: cPass!.id,
        orderId: ordA1!.id,
        customerId: cust!.id,
        branchId: branchA.id,
        drinksCount: 1,
        coveredAmountCents: 400,
        upgradeChargeCents: 50,
        status: 'finalized',
        idempotencyKey: `d7-pass-red-${ordA1!.id}`,
        reservedAt: ictNov20Late,
        finalizedAt: ictNov20Late
      });

      await db.insert(loyaltyLedgerEntries).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          orderId: ordA1!.id,
          branchId: branchA.id,
          entryType: 'earn_order',
          pointsDelta: 62,
          stampsDelta: 1,
          balanceAfterPoints: 62,
          balanceAfterStamps: 1,
          reason: 'Verified purchase earn',
          idempotencyKey: `d7-earn-${ordA1!.id}`,
          createdAt: ictNov20Late
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          orderId: ordA2!.id,
          branchId: branchA.id,
          entryType: 'redeem_finalize',
          pointsDelta: -50,
          stampsDelta: 0,
          balanceAfterPoints: 12,
          balanceAfterStamps: 1,
          reason: 'Redeemed 50 pts',
          idempotencyKey: `d7-redeem-${ordA2!.id}`,
          createdAt: ictNov21Early
        }
      ]);

      // --- Assertions ---

      // A. Cross-branch denial (Branch A manager querying Branch B -> 403)
      for (const pathUrl of [
        `/api/staff/reports/overview?fromDate=2026-11-20&toDate=2026-11-21&branchId=${branchB.id}`,
        `/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-21&branchId=${branchB.id}`,
        `/api/staff/reports/operations?fromDate=2026-11-20&toDate=2026-11-21&branchId=${branchB.id}`,
        `/api/staff/reports/inventory-margin?fromDate=2026-11-20&toDate=2026-11-21&branchId=${branchB.id}`,
        `/api/staff/reports/forecast?branchId=${branchB.id}`,
        `/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-21&branchId=${branchB.id}`
      ]) {
        const denyRes = await app.inject({
          method: 'GET',
          url: pathUrl,
          headers: { host: 'localhost:5173', cookie: mgrACookie }
        });
        expect(denyRes.statusCode).toBe(403);
      }

      // B. Phnom Penh midnight boundary check (2026-11-20 only for Branch A)
      const nov20SalesRes = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-20`,
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(nov20SalesRes.statusCode).toBe(200);
      const nov20 = nov20SalesRes.json().report;
      // 2026-11-20 ICT has ONLY ordA1 ($6.25 = 625c) + passPurchase ($25.00 = 2500c), NOT ordA2 (00:05 ICT Nov 21) and NOT Branch B ($8.00)
      expect(nov20.summary.verifiedOrderCount).toBe(1);
      expect(nov20.summary.verifiedDrinkSales.usdCents).toBe(625);
      expect(nov20.summary.verifiedDrinkSales.khrRiel).toBe(25600);
      expect(nov20.summary.drinkRefunds.usdCents).toBe(125);
      expect(nov20.summary.netDrinkSales.usdCents).toBe(500);
      expect(nov20.summary.verifiedPrepaidPassSales.usdCents).toBe(2500);
      expect(nov20.summary.totalVerifiedSales.usdCents).toBe(3125);
      expect(nov20.summary.totalNetSales.usdCents).toBe(3000);
      expect(nov20.summary.exclusiveTax.usdCents).toBe(50);
      expect(nov20.summary.serviceCharge.usdCents).toBe(25);
      expect(nov20.summary.discount.usdCents).toBe(50);
      expect(nov20.summary.tips.usdCents).toBe(100);
      expect(nov20.summary.pendingVerificationOrderCount).toBe(1);
      expect(nov20.summary.pendingVerificationOrderAmount.usdCents).toBe(700);
      expect(nov20.summary.sandboxOrderCount).toBe(1);
      expect(nov20.summary.sandboxOrderAmount.usdCents).toBe(999);
      expect(nov20.modifierPerformance.some((m: { optionLabel: string }) => m.optionLabel === 'Oat Milk')).toBe(true);

      // C. Nov 20–21 ICT across Branch A vs Business-Wide (Admin)
      const brASalesRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-21',
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(brASalesRes.statusCode).toBe(200);
      const brASales = brASalesRes.json().report;
      // Branch A verified orders: ordA1 ($6.25) + ordA2 ($4.00) + ordA3FullRefund ($3.00) = $13.25; refunds = $1.25 + $3.00 = $4.25; net drinks = $9.00
      expect(brASales.summary.verifiedOrderCount).toBe(3);
      expect(brASales.summary.verifiedDrinkSales.usdCents).toBe(1325);
      expect(brASales.summary.drinkRefunds.usdCents).toBe(425);
      expect(brASales.summary.netDrinkSales.usdCents).toBe(900);

      const bizOverviewRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/overview?fromDate=2026-11-20&toDate=2026-11-21',
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(bizOverviewRes.statusCode).toBe(200);
      const bizOv = bizOverviewRes.json().overview;
      expect(bizOv.period.isBusinessWide).toBe(true);
      // Business-wide adds Branch B ($8.00 = 800c) -> 4 verified orders, $13.25 + $8.00 + $25.00 = $46.25 gross, $4.25 refunds, $42.00 net
      expect(bizOv.kpis.verifiedOrdersCount).toBe(4);
      expect(bizOv.kpis.verifiedSales.usdCents).toBe(4625);
      expect(bizOv.kpis.refunds.usdCents).toBe(425);
      expect(bizOv.kpis.netSales.usdCents).toBe(4200);
      expect(bizOv.branchBreakdown.length).toBeGreaterThanOrEqual(2);

      // D. Operations report checks
      const opsRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/operations?fromDate=2026-11-20&toDate=2026-11-21',
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(opsRes.statusCode).toBe(200);
      const ops = opsRes.json().report;
      expect(ops.timingMetrics.prepSampleCount).toBe(1);
      expect(ops.timingMetrics.avgPrepMinutes).toBe(4);
      expect(ops.timingMetrics.pickupWaitSampleCount).toBe(1);
      expect(ops.timingMetrics.avgPickupWaitMinutes).toBe(3);
      expect(ops.registerDiscrepancies.sessionsWithDiscrepancyCount).toBe(1);
      expect(ops.registerDiscrepancies.totalAbsDiscrepancy.usdCents).toBe(125);
      expect(ops.checklistCompliance.completionRatePct).toBe(100);
      expect(ops.equipmentDowntime.recordedDowntimeMinutes).toBe(30);

      // E. Inventory, Margin & Loyalty (missing costs & unresolved opening costs visible)
      const invRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/inventory-margin?fromDate=2026-11-20&toDate=2026-11-21',
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(invRes.statusCode).toBe(200);
      const inv = invRes.json().report;
      expect(inv.marginSummary.status).toBe('partial_missing_costs');
      expect(inv.marginSummary.marginBasis).toBe('costed_subset_only');
      expect(inv.marginSummary.recordedFifoCogs.usdCents).toBe(150);
      // Partial margin uses ONLY costed ordA1 ($6.25 - $1.25 = $5.00 net) minus $1.50 COGS = $3.50 (70%), excluding uncosted ordA2 ($4.00)
      expect(inv.marginSummary.costedOrdersNetRevenue.usdCents).toBe(500);
      expect(inv.marginSummary.costedOrdersFifoCogs.usdCents).toBe(150);
      expect(inv.marginSummary.grossMargin.usdCents).toBe(350);
      expect(inv.marginSummary.grossMarginPct).toBe(70);
      expect(inv.marginSummary.costedVerifiedDrinkOrdersCount).toBe(1);
      expect(inv.marginSummary.uncostedVerifiedDrinkOrdersCount).toBe(1);
      expect(inv.marginSummary.costCoveragePct).toBe(50);
      expect(inv.marginSummary.unresolvedOpeningCostLayersCount).toBeGreaterThanOrEqual(1);
      expect(inv.loyaltyAndPasses.pointsEarned).toBe(62);
      expect(inv.loyaltyAndPasses.pointsRedeemed).toBe(50);
      expect(inv.loyaltyAndPasses.passDrinksFinalized).toBe(1);
      expect(inv.loyaltyAndPasses.passCoveredValue.usdCents).toBe(400);

      // F. Drilldown PII exclusion + CSV parity + formula injection neutralization + audit log
      const drillRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20',
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(drillRes.statusCode).toBe(200);
      expect(drillRes.json().drilldown.piiRedacted).toBe(true);
      const drillText = JSON.stringify(drillRes.json().drilldown);
      expect(drillText).not.toContain('+85512345678');
      expect(drillText).not.toContain('sokha.cust.d7@example.com');

      const csvRes = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-20',
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.headers['content-type']).toContain('text/csv');
      const csvBody = csvRes.body;
      expect(csvBody).toContain('Asia/Phnom_Penh');
      // Exact parity with nov20.summary: Total Verified Sales = 31.25, Total Net Sales = 30.00
      expect(csvBody).toContain('Total Verified Sales,1,31.25,');
      expect(csvBody).toContain('30.00');
      expect(csvBody).not.toContain('+85512345678');

      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.action, 'reports.csv.exported'));
      expect(auditRows.length).toBe(1);

      // G. Demand Forecast: insufficient_history on Branch B (only 1 active day), ready on Branch A if >=3 days
      const fcInsufficient = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/forecast?branchId=${branchB.id}&targetStartDate=2026-11-22`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(fcInsufficient.statusCode).toBe(200);
      expect(fcInsufficient.json().forecast.status).toBe('insufficient_history');
      expect(fcInsufficient.json().forecast.isAdvisory).toBe(true);
      expect(fcInsufficient.json().forecast.sampleDaysCount).toBe(1);

      // Add one more day (Nov 19 ICT) on Branch A so Branch A has 3 active days (Nov 19, Nov 20, Nov 21)
      await db.insert(orders).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderNumber: 'KC-D7-004',
        customerId: cust!.id,
        sourcePlatform: 'web',
        pickupName: 'Nov 19 Customer',
        pickupLocationId: branchA.id,
        status: 'completed',
        subtotalCents: 350,
        totalCents: 350,
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        createdAt: new Date('2026-11-19T02:00:00.000Z')
      });

      const fcReady = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/forecast?branchId=${branchA.id}&targetStartDate=2026-11-22`,
        headers: { host: 'localhost:5173', cookie: mgrACookie }
      });
      expect(fcReady.statusCode).toBe(200);
      expect(fcReady.json().forecast.status).toBe('ready');
      expect(fcReady.json().forecast.isAdvisory).toBe(true);
      expect(fcReady.json().forecast.sampleDaysCount).toBe(3);
      expect(fcReady.json().forecast.dailyForecasts).toHaveLength(7);
    });

    it('enforces reports.revenue.read, orders.export, redacted operational views, accountant access, and cross-branch denial', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const baristaCookie = await signInWeb(app, 'barista@coffee.local', 'KampotStaff#2026!');

      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const branchB = branches.find((b) => b.slug === 'toul-kork-tk') ?? branches[1]!;

      // Create authorized finance staff (Accountant), export-less revenue viewer, and ops-exporter without revenue permission
      const [acctRes, revNoExportRoleRes, opsExportRoleRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            email: 'acct.d7@coffee.local',
            displayName: 'Bopha Accountant',
            password: 'KampotStaff#2026!',
            role: 'staff',
            roleKey: 'accountant',
            branchScopeMode: 'all_branches'
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/roles',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            name: 'Revenue Viewer Only',
            description: 'Has reports.revenue.read without orders.export',
            permissions: ['orders.read', 'reports.revenue.read']
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/roles',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            name: 'Ops Exporter No Revenue',
            description: 'Has orders.read and orders.export without reports.revenue.read',
            permissions: ['orders.read', 'orders.export']
          }
        })
      ]);
      expect(acctRes.statusCode).toBe(201);
      expect(revNoExportRoleRes.statusCode).toBe(201);
      expect(opsExportRoleRes.statusCode).toBe(201);

      const revNoExportKey = revNoExportRoleRes.json().role.roleKey as string;
      const opsExportKey = opsExportRoleRes.json().role.roleKey as string;

      await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            email: 'rev.only@coffee.local',
            displayName: 'Rev Only',
            password: 'KampotStaff#2026!',
            role: 'staff',
            roleKey: revNoExportKey,
            branchScopeMode: 'selected_branches',
            branchIds: [branchA.id]
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            email: 'ops.exp@coffee.local',
            displayName: 'Ops Exp',
            password: 'KampotStaff#2026!',
            role: 'staff',
            roleKey: opsExportKey,
            branchScopeMode: 'selected_branches',
            branchIds: [branchA.id]
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            email: 'mgr.b.perm@coffee.local',
            displayName: 'Branch A Mgr',
            password: 'KampotStaff#2026!',
            role: 'staff',
            roleKey: 'branch_manager',
            branchScopeMode: 'selected_branches',
            branchIds: [branchA.id]
          }
        })
      ]);

      const [acctCookie, revOnlyCookie, opsExportCookie, mgrCookie] = await Promise.all([
        signInWeb(app, 'acct.d7@coffee.local', 'KampotStaff#2026!'),
        signInWeb(app, 'rev.only@coffee.local', 'KampotStaff#2026!'),
        signInWeb(app, 'ops.exp@coffee.local', 'KampotStaff#2026!'),
        signInWeb(app, 'mgr.b.perm@coffee.local', 'KampotStaff#2026!')
      ]);

      const [cust] = await db.insert(customers).values({ displayName: 'Perm Cust' }).returning();
      const [prod] = await db.select().from(products).where(eq(products.merchantId, KAMPOT_MERCHANT_ID)).limit(1);
      const ts = new Date('2026-11-20T05:00:00.000Z'); // 12:00 ICT Nov 20

      const [ord] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-PERM-001',
          customerId: cust!.id,
          sourcePlatform: 'pos',
          pickupName: 'Guest',
          pickupLocationId: branchA.id,
          status: 'canceled',
          cancelReason: 'Test',
          subtotalCents: 500,
          totalCents: 500,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          createdAt: ts
        })
        .returning();
      await db.insert(orderItems).values({
        orderId: ord!.id,
        productId: prod!.id,
        productNameSnapshot: prod!.name,
        basePriceCentsSnapshot: 500,
        quantity: 1,
        unitTotalCentsSnapshot: 500,
        lineTotalCentsSnapshot: 500
      });
      await db.insert(posRegisterSessions).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branchA.id,
        registerCode: 'REG-P1',
        status: 'closed_discrepancy_pending',
        openingFloatCents: 5000,
        expectedCashCents: 5500,
        countedCashCents: 5200,
        discrepancyCents: -300,
        openedAt: ts,
        closedAt: ts
      });

      // 1. Seeded barista (has orders.read, payments.read, catalog.read, NO reports.revenue.read, NO orders.export)
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: baristaCookie }
          })
        ).statusCode
      ).toBe(403);

      for (const blockedKind of [
        'verified_orders',
        'refunds',
        'pending_verification',
        'sandbox_orders',
        'register_discrepancies'
      ]) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=${blockedKind}&fromDate=2026-11-20&toDate=2026-11-20`,
          headers: { host: 'localhost:5173', cookie: baristaCookie }
        });
        expect(res.statusCode).toBe(403);
      }

      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/export.csv?reportType=operations&fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: baristaCookie }
          })
        ).statusCode
      ).toBe(403);

      // Barista CAN see redacted overview, operations, inventory-margin, and non-financial drilldowns without ANY monetary values
      const barOv = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/reports/overview?fromDate=2026-11-20&toDate=2026-11-20',
          headers: { host: 'localhost:5173', cookie: baristaCookie }
        })
      ).json().overview;
      expect(barOv.canViewFinancials).toBe(false);
      expect(barOv.kpis.verifiedSales).toBeNull();
      expect(barOv.kpis.netSales).toBeNull();
      expect(barOv.kpis.refunds).toBeNull();
      expect(barOv.dailyTrend[0].netSalesUsdCents).toBeNull();
      expect(barOv.topProducts[0]?.revenue ?? null).toBeNull();
      expect(barOv.branchBreakdown).toEqual([]);

      const barOps = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/reports/operations?fromDate=2026-11-20&toDate=2026-11-20',
          headers: { host: 'localhost:5173', cookie: baristaCookie }
        })
      ).json().report;
      expect(barOps.canViewFinancials).toBe(false);
      expect(barOps.registerDiscrepancies.sessionsWithDiscrepancyCount).toBe(1);
      expect(barOps.registerDiscrepancies.totalAbsDiscrepancy).toBeNull();
      expect(barOps.registerDiscrepancies.netDiscrepancy).toBeNull();

      const barCancelDrill = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/reports/drilldown?kind=cancellations_noshows&fromDate=2026-11-20&toDate=2026-11-20',
          headers: { host: 'localhost:5173', cookie: baristaCookie }
        })
      ).json().drilldown;
      expect(barCancelDrill.totalCount).toBe(1);
      expect(barCancelDrill.rows[0].totalUsdCents).toBeUndefined();
      expect(barCancelDrill.rows[0].totalKhrRiel).toBeUndefined();

      // 2. Role with reports.revenue.read WITHOUT orders.export cannot export CSV (403)
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: revOnlyCookie }
          })
        ).statusCode
      ).toBe(403);

      // 3. Role with orders.export + orders.read WITHOUT reports.revenue.read -> 403 on sales CSV, 200 REDACTED on operations CSV
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: opsExportCookie }
          })
        ).statusCode
      ).toBe(403);
      const opsExpCsv = await app.inject({
        method: 'GET',
        url: '/api/staff/reports/export.csv?reportType=operations&fromDate=2026-11-20&toDate=2026-11-20',
        headers: { host: 'localhost:5173', cookie: opsExportCookie }
      });
      expect(opsExpCsv.statusCode).toBe(200);
      expect(opsExpCsv.body).toContain('Total Abs Register Discrepancy (USD),REDACTED');

      // 4. Accountant (finance staff) succeeds across sales, financial drilldowns, inventory-margin, and sales CSV
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: acctCookie }
          })
        ).statusCode
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: acctCookie }
          })
        ).statusCode
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-20',
            headers: { host: 'localhost:5173', cookie: acctCookie }
          })
        ).statusCode
      ).toBe(200);

      // 5. Branch A manager requesting Branch B -> 403 on drilldowns too
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchB.id}`,
            headers: { host: 'localhost:5173', cookie: mgrCookie }
          })
        ).statusCode
      ).toBe(403);
    });

    it('reconciles order + pass refunds (incl. prior-period sale refunded now) and pending order + pass verification across headline, drilldown, and CSV', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;

      const [cust] = await db.insert(customers).values({ displayName: 'Recon Guest' }).returning();
      const [plan] = await db
        .insert(passPlans)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          code: 'recon-pass-10',
          name: 'Recon 10-Drink Pass',
          priceCents: 2500,
          totalDrinks: 10
        })
        .returning();

      const priorSaleTs = new Date('2026-11-10T04:00:00.000Z'); // Nov 10 ICT
      const curTs = new Date('2026-11-20T05:00:00.000Z'); // Nov 20 ICT

      // Prior-period order ($10.00 sold Nov 10) partially/fully refunded ($3.00) on Nov 20
      const [priorOrd] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-PRIOR-01',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Prior',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 1000,
          totalCents: 1000,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          createdAt: priorSaleTs
        })
        .returning();
      const [curOrd] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-CUR-01',
          customerId: cust!.id,
          sourcePlatform: 'pos',
          pickupName: 'Cur',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 500,
          totalCents: 500,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          createdAt: curTs
        })
        .returning();

      // Order refunds totaling $4.25 ($1.25 on current order + $3.00 on prior-period order)
      await db.insert(orderRefunds).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: curOrd!.id,
          refundNumber: 'RF-MIX-1',
          amountCents: 125,
          refundMethod: 'cash',
          classification: 'real_external',
          status: 'completed',
          reason: 'Partial refund cur',
          completedAt: curTs,
          createdAt: curTs
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: priorOrd!.id,
          refundNumber: 'RF-MIX-2',
          amountCents: 300,
          refundMethod: 'external_khqr',
          classification: 'real_external',
          status: 'completed',
          reason: 'Prior-period refund in cur window',
          completedAt: curTs,
          createdAt: curTs
        }
      ]);

      // $25.00 drink pass sold in prior period (Nov 10 verified) and refunded on Nov 20!
      await db.insert(customerPassPurchases).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          planId: plan!.id,
          branchId: branchA.id,
          paymentMethod: 'external_khqr',
          verificationStatus: 'refunded',
          amountCents: 2500,
          externalReference: 'PASS-EXT-REF1',
          refundMethod: 'external_khqr',
          refundExternalReference: 'PASS-RF-2500',
          refundReason: 'Customer unused pass refund',
          verifiedAt: priorSaleTs,
          refundedAt: curTs,
          createdAt: priorSaleTs
        },
        // Pending verification pass purchase ($15.00) in Nov 20 ICT
        {
          merchantId: KAMPOT_MERCHANT_ID,
          customerId: cust!.id,
          planId: plan!.id,
          branchId: branchA.id,
          paymentMethod: 'cash',
          verificationStatus: 'unverified',
          amountCents: 1500,
          externalReference: 'PASS-PEND-15',
          createdAt: curTs
        }
      ]);

      // Pending verification real KHQR order ($7.00) + excluded Stripe Sandbox order ($9.99)
      await db.insert(orders).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-PEND-MIX',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Pend Order',
          pickupLocationId: branchA.id,
          status: 'paid',
          subtotalCents: 700,
          totalCents: 700,
          paymentClassification: 'real_external',
          verificationStatus: 'provider_evidence_received',
          providerEvidenceStatus: 'webhook_completed',
          createdAt: curTs
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-SBOX-MIX',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Sbox Order',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 999,
          totalCents: 999,
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real',
          createdAt: curTs
        }
      ]);

      const [salesRes, refundsDrillRes, pendingDrillRes, csvRes] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/sales?fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=refunds&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=pending_verification&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/export.csv?reportType=sales&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);

      expect(salesRes.statusCode).toBe(200);
      const rep = salesRes.json().report;
      expect(rep.summary.verifiedDrinkSales.usdCents).toBe(500);
      expect(rep.summary.drinkRefunds.usdCents).toBe(425);
      expect(rep.summary.prepaidPassRefunds.usdCents).toBe(2500);
      expect(rep.summary.totalRefunds.usdCents).toBe(2925);
      expect(rep.summary.pendingVerificationOrderCount).toBe(1);
      expect(rep.summary.pendingVerificationOrderAmount.usdCents).toBe(700);
      expect(rep.summary.pendingVerificationPassCount).toBe(1);
      expect(rep.summary.pendingVerificationPassAmount.usdCents).toBe(1500);

      expect(refundsDrillRes.statusCode).toBe(200);
      const rfDrill = refundsDrillRes.json().drilldown;
      expect(rfDrill.totalCount).toBe(3);
      const rfSum = rfDrill.rows.reduce(
        (s: number, r: { amountUsdCents: number }) => s + r.amountUsdCents,
        0
      );
      expect(rfSum).toBe(2925);
      expect(rfDrill.rows.map((r: { sourceType: string }) => r.sourceType).sort()).toEqual([
        'order_refund',
        'order_refund',
        'pass_refund'
      ]);

      expect(pendingDrillRes.statusCode).toBe(200);
      const pdDrill = pendingDrillRes.json().drilldown;
      expect(pdDrill.totalCount).toBe(2);
      const pdSum = pdDrill.rows.reduce(
        (s: number, r: { totalUsdCents: number }) => s + r.totalUsdCents,
        0
      );
      expect(pdSum).toBe(2200);
      expect(pdDrill.rows.map((r: { sourceType: string }) => r.sourceType).sort()).toEqual([
        'order',
        'pass_purchase'
      ]);

      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.body).toContain('Total Verified Sales,1,5.00,');
      expect(csvRes.body).toContain('29.25');
      expect(csvRes.body).toContain('Awaiting Staff Verification (Orders),1,7.00,');
      expect(csvRes.body).toContain('Awaiting Staff Verification (Passes),1,15.00,');
    });

    it('reports unavailable margin on zero coverage, partial subset margin only on costed orders, preserves legitimate zero-cost layers, and pages drilldowns without duplicates/skips', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const [invLocA] = await db
        .select()
        .from(inventoryLocations)
        .where(eq(inventoryLocations.branchId, branchA.id))
        .limit(1);
      const [invItem] = await db
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.merchantId, KAMPOT_MERCHANT_ID))
        .limit(1);
      const [cust] = await db.insert(customers).values({ displayName: 'Margin Guest' }).returning();
      const tsSame = new Date('2026-11-20T06:00:00.000Z');

      const makeOrd = async (num: string, cents: number) => {
        const [o] = await db
          .insert(orders)
          .values({
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: num,
            customerId: cust!.id,
            sourcePlatform: 'pos',
            pickupName: num,
            pickupLocationId: branchA.id,
            status: 'completed',
            subtotalCents: cents,
            totalCents: cents,
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            createdAt: tsSame
          })
          .returning();
        return o!;
      };

      // Orders 1-3: missing allocations, partial allocations, and unresolved opening layer -> ZERO complete coverage!
      const [oMissingAlloc, oPartialAlloc, oUnresolved] = await Promise.all([
        makeOrd('KC-M-MISS', 400),
        makeOrd('KC-M-PART', 400),
        makeOrd('KC-M-UNRES', 400)
      ]);

      const [resolvedPaidLayer, unresolvedLayer, resolvedZeroLayer] = await db
        .insert(inventoryCostLayers)
        .values([
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            sourceType: 'manual_receipt',
            initialQuantity: 1000,
            remainingQuantity: 950,
            unitCostMicroCents: 100000,
            costStatus: 'resolved',
            ambiguousOpeningBalance: false
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            sourceType: 'opening_balance',
            initialQuantity: 500,
            remainingQuantity: 482,
            unitCostMicroCents: 0,
            costStatus: 'unresolved_opening_cost',
            ambiguousOpeningBalance: true
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            sourceType: 'manual_receipt',
            initialQuantity: 1000,
            remainingQuantity: 800,
            unitCostMicroCents: 0,
            costStatus: 'resolved',
            ambiguousOpeningBalance: false
          }
        ])
        .returning();

      const [movMiss, movPart, movUnres] = await db
        .insert(inventoryMovements)
        .values([
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            orderId: oMissingAlloc.id,
            movementType: 'order_consume',
            quantityDelta: -18,
            unitCostMicroCents: 100000,
            totalCostCents: 180,
            referenceType: 'order',
            referenceId: oMissingAlloc.id,
            idempotencyKey: `m-miss-${oMissingAlloc.id}`,
            createdAt: tsSame
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            orderId: oPartialAlloc.id,
            movementType: 'order_consume',
            quantityDelta: -18,
            unitCostMicroCents: 100000,
            totalCostCents: 100,
            referenceType: 'order',
            referenceId: oPartialAlloc.id,
            idempotencyKey: `m-part-${oPartialAlloc.id}`,
            createdAt: tsSame
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            orderId: oUnresolved.id,
            movementType: 'order_consume',
            quantityDelta: -18,
            unitCostMicroCents: 0,
            totalCostCents: 0,
            referenceType: 'order',
            referenceId: oUnresolved.id,
            idempotencyKey: `m-unres-${oUnresolved.id}`,
            createdAt: tsSame
          }
        ])
        .returning();

      await db.insert(inventoryCostLayerConsumptions).values([
        // Partial coverage: 10 of 18g on oPartialAlloc (movMiss intentionally has ZERO rows!)
        {
          merchantId: KAMPOT_MERCHANT_ID,
          layerId: resolvedPaidLayer!.id,
          movementId: movPart!.id,
          locationId: invLocA!.id,
          itemCode: invItem!.itemCode,
          quantityConsumed: 10,
          unitCostMicroCents: 100000,
          totalCostCents: 100,
          idempotencyKey: `c-part-${oPartialAlloc.id}`
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          layerId: unresolvedLayer!.id,
          movementId: movUnres!.id,
          locationId: invLocA!.id,
          itemCode: invItem!.itemCode,
          quantityConsumed: 18,
          unitCostMicroCents: 0,
          totalCostCents: 0,
          idempotencyKey: `c-unres-${oUnresolved.id}`
        }
      ]);

      // Even though oMissingAlloc/oPartialAlloc have non-zero movement rows, ZERO orders are completely costed -> unavailable!
      const [unavailInvRes, unavailCsvRes] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/inventory-margin?fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/export.csv?reportType=inventory_margin&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);
      expect(unavailInvRes.statusCode).toBe(200);
      const unavail = unavailInvRes.json().report.marginSummary;
      expect(unavail.status).toBe('unavailable');
      expect(unavail.marginBasis).toBe('unavailable');
      expect(unavail.costCoveragePct).toBe(0);
      expect(unavail.grossMargin).toBeNull();
      expect(unavail.grossMarginPct).toBeNull();
      expect(unavail.costedOrdersNetRevenue).toBeNull();
      expect(unavail.partialCoverageBreakdown.missingAllocationsCount).toBe(1);
      expect(unavail.partialCoverageBreakdown.partialAllocationsCount).toBe(1);
      expect(unavail.partialCoverageBreakdown.unresolvedLayerOrdersCount).toBe(1);
      expect(unavailCsvRes.statusCode).toBe(200);
      expect(unavailCsvRes.body).toContain('Gross Margin (USD),Unavailable,N/A');

      // Add legitimate $0.00 resolved order ($3.00) + complete paid order ($5.00, $1.50 COGS) -> 2/5 costed -> partial subset margin!
      const [oZeroValid, oFullPaid] = await Promise.all([
        makeOrd('KC-M-ZERO', 300),
        makeOrd('KC-M-PAID', 500)
      ]);
      const [movZero, movPaid] = await db
        .insert(inventoryMovements)
        .values([
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            orderId: oZeroValid.id,
            movementType: 'order_consume',
            quantityDelta: -200,
            unitCostMicroCents: 0,
            totalCostCents: 0,
            referenceType: 'order',
            referenceId: oZeroValid.id,
            idempotencyKey: `m-zero-${oZeroValid.id}`,
            createdAt: tsSame
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            locationId: invLocA!.id,
            branchId: branchA.id,
            itemId: invItem!.id,
            itemCode: invItem!.itemCode,
            orderId: oFullPaid.id,
            movementType: 'order_consume',
            quantityDelta: -15,
            unitCostMicroCents: 100000,
            totalCostCents: 150,
            referenceType: 'order',
            referenceId: oFullPaid.id,
            idempotencyKey: `m-paid-${oFullPaid.id}`,
            createdAt: tsSame
          }
        ])
        .returning();
      await db.insert(inventoryCostLayerConsumptions).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          layerId: resolvedZeroLayer!.id,
          movementId: movZero!.id,
          locationId: invLocA!.id,
          itemCode: invItem!.itemCode,
          quantityConsumed: 200,
          unitCostMicroCents: 0,
          totalCostCents: 0,
          idempotencyKey: `c-zero-${oZeroValid.id}`
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          layerId: resolvedPaidLayer!.id,
          movementId: movPaid!.id,
          locationId: invLocA!.id,
          itemCode: invItem!.itemCode,
          quantityConsumed: 15,
          unitCostMicroCents: 100000,
          totalCostCents: 150,
          idempotencyKey: `c-paid-${oFullPaid.id}`
        }
      ]);

      const partialInvRes = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/inventory-margin?fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      const partial = partialInvRes.json().report.marginSummary;
      expect(partial.status).toBe('partial_missing_costs');
      expect(partial.marginBasis).toBe('costed_subset_only');
      expect(partial.verifiedDrinkOrdersCount).toBe(5);
      expect(partial.costedVerifiedDrinkOrdersCount).toBe(2);
      expect(partial.costCoveragePct).toBe(40);
      expect(partial.partialCoverageBreakdown.zeroCostCompleteOrdersCount).toBe(1);
      // Subset revenue ($3.00 + $5.00 = $8.00 = 800c), Subset COGS ($0.00 + $1.50 = 150c) -> $6.50 (650c), NOT $20.00 uncosted blend!
      expect(partial.costedOrdersNetRevenue.usdCents).toBe(800);
      expect(partial.costedOrdersFifoCogs.usdCents).toBe(150);
      expect(partial.grossMargin.usdCents).toBe(650);

      // Multi-page drilldown stability check with all 5 same-timestamp orders (limit=2 -> 3 pages: 2 + 2 + 1, zero repeats/skips)
      const [p1Res, p2Res, p3Res] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}&limit=2&offset=0`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}&limit=2&offset=2`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-11-20&toDate=2026-11-20&branchId=${branchA.id}&limit=2&offset=4`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);
      const d1 = p1Res.json().drilldown;
      const d2 = p2Res.json().drilldown;
      const d3 = p3Res.json().drilldown;
      expect(d1.totalCount).toBe(5);
      expect(d1.rows).toHaveLength(2);
      expect(d2.rows).toHaveLength(2);
      expect(d3.rows).toHaveLength(1);
      const allPageOrderIds = [...d1.rows, ...d2.rows, ...d3.rows].map(
        (r: { orderId: string }) => r.orderId
      );
      expect(allPageOrderIds).toHaveLength(5);
      expect(new Set(allPageOrderIds).size).toBe(5);
    });

    it('excludes Stripe Sandbox from operational KPIs across overview/operations/CSV and rejects impossible calendar dates with 400', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const [cust] = await db.insert(customers).values({ displayName: 'Sbox Filter Guest' }).returning();
      // 2024-02-29 23:30 ICT == 2024-02-29T16:30:00Z, 2024-03-01 00:30 ICT == 2024-02-29T17:30:00Z
      const ictLeapLate = new Date('2024-02-29T16:30:00.000Z');

      await db.insert(orders).values([
        // 1 real completed pickup
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-SB-REAL1',
          customerId: cust!.id,
          sourcePlatform: 'pos',
          pickupName: 'Real Pickup',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 450,
          totalCents: 450,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          createdAt: ictLeapLate
        },
        // 1 Sandbox completed pickup (MUST NOT count toward completedPickupsCount)
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-SB-COMP',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Sandbox Completed',
          pickupLocationId: branchA.id,
          status: 'completed',
          subtotalCents: 500,
          totalCents: 500,
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real',
          createdAt: ictLeapLate
        },
        // 1 Sandbox preparing order (MUST NOT count toward activeQueueCount or branchBreakdown.activeQueueCount)
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-SB-PREP',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Sandbox Preparing',
          pickupLocationId: branchA.id,
          status: 'preparing',
          subtotalCents: 600,
          totalCents: 600,
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real',
          createdAt: ictLeapLate
        },
        // 1 Sandbox canceled + no-show order (MUST NOT count toward canceledCount or noShowCount)
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-SB-CNCL',
          customerId: cust!.id,
          sourcePlatform: 'telegram',
          pickupName: 'Sandbox Canceled NoShow',
          pickupLocationId: branchA.id,
          status: 'canceled',
          cancelReason: 'Sandbox cancel',
          noShowAt: ictLeapLate,
          subtotalCents: 300,
          totalCents: 300,
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real',
          createdAt: ictLeapLate
        }
      ]);

      // Valid leap-day + midnight-crossing range (2024-02-29 -> 2024-03-01 ICT)
      const [ovRes, opsRes, ovCsvRes] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/overview?fromDate=2024-02-29&toDate=2024-03-01&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/operations?fromDate=2024-02-29&toDate=2024-03-01&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/reports/export.csv?reportType=overview&fromDate=2024-02-29&toDate=2024-03-01&branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);

      expect(ovRes.statusCode).toBe(200);
      const ov = ovRes.json().overview;
      expect(ov.kpis.verifiedOrdersCount).toBe(1);
      expect(ov.kpis.completedPickupsCount).toBe(1);
      expect(ov.kpis.activeQueueCount).toBe(0);
      expect(ov.kpis.activeQueueBreakdown).toEqual({ paid: 0, preparing: 0, readyForPickup: 0 });
      expect(ov.kpis.canceledCount).toBe(0);
      expect(ov.kpis.noShowCount).toBe(0);
      expect(ov.kpis.sandboxOrdersCount).toBe(3);
      expect(ov.kpis.sandboxAmount.usdCents).toBe(1100); // $5.00 + $6.00 (canceled excluded from sandbox amount)
      expect(ov.branchBreakdown[0].activeQueueCount).toBe(0);
      expect(ov.branchBreakdown[0].sandboxCount).toBe(3);

      expect(opsRes.statusCode).toBe(200);
      const ops = opsRes.json().report;
      expect(ops.exceptionsAndCancellations.totalOrdersInPeriod).toBe(1);
      expect(ops.exceptionsAndCancellations.completedCount).toBe(1);
      expect(ops.exceptionsAndCancellations.canceledCount).toBe(0);
      expect(ops.exceptionsAndCancellations.noShowCount).toBe(0);

      expect(ovCsvRes.statusCode).toBe(200);
      expect(ovCsvRes.body).toContain('Active Queue (Non-Sandbox),,,0');
      expect(ovCsvRes.body).toContain('Completed Pickups (Non-Sandbox),,,1');
      expect(ovCsvRes.body).toContain('Canceled Orders (Non-Sandbox),,,0');
      expect(ovCsvRes.body).toContain('No-Show Orders (Non-Sandbox),,,0');
      expect(ovCsvRes.body).toContain('Stripe Sandbox (Excluded),11.00,');

      // Impossible calendar dates MUST return 400 (never 500) before date math or DB queries
      for (const badUrl of [
        '/api/staff/reports/overview?fromDate=2026-13-01&toDate=2026-13-02',
        '/api/staff/reports/sales?fromDate=2026-04-31&toDate=2026-05-01',
        '/api/staff/reports/operations?fromDate=2026-02-29&toDate=2026-02-29',
        '/api/staff/reports/inventory-margin?fromDate=2026-00-10&toDate=2026-00-11',
        '/api/staff/reports/drilldown?kind=verified_orders&fromDate=2026-13-01&toDate=2026-13-01',
        '/api/staff/reports/export.csv?reportType=sales&fromDate=2026-02-29&toDate=2026-02-29',
        '/api/staff/reports/forecast?targetStartDate=2026-13-01'
      ]) {
        const res = await app.inject({
          method: 'GET',
          url: badUrl,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        });
        expect(res.statusCode).toBe(400);
      }
    });
  }
);
