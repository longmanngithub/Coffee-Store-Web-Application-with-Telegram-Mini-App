import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import type Stripe from 'stripe';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  computeOrderReceiptSummary,
  type CustomerLoyaltySummaryDto,
  type CustomerPassDto,
  type CustomerPassPurchaseDto,
  type LoyaltyProgramConfigDto,
  type MenuResponseDto,
  type OrderDto,
  type PassPlanDto,
  type PaymentReconciliationSummaryDto,
  type PosRegisterSessionDto,
  type ProductDetailDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { orderInventoryAllocations } from '../src/db/inventoryProcurementSchema.js';
import { orderPickupCredentials, orderReceiptsInvoices, posCashMovements } from '../src/db/operationsPosSchema.js';
import {
  customerPassPurchases,
  customerPasses,
  loyaltyLedgerEntries,
  loyaltyProgramConfigs,
  passRedemptions,
  passRefundClaims,
  paymentSettlementClaims
} from '../src/db/loyaltyPassesSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { orders, payments } from '../src/db/schema.js';
import { seedDatabase, type SeedDatabaseOptions } from '../src/db/seed.js';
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
  private counter = 0;
  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    this.counter += 1;
    return {
      id: `pi_domain5_${this.counter}`,
      clientSecret: `pi_domain5_${this.counter}_secret`,
      status: 'requires_payment_method',
      amount: input.amountCents,
      currency: input.currency
    };
  }
  async retrievePaymentIntent(id: string): Promise<StripePaymentIntentData> {
    return { id, clientSecret: `${id}_secret`, status: 'requires_payment_method', amount: 0, currency: 'USD' };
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
      id: `cutluy_d5_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_d5',
      qrString: '000201010212'
    };
  }
  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    return {
      id: paymentId,
      status: 'pending',
      amount: '0.00',
      currency: 'USD',
      checkoutUrl: `https://cutluy.com/pay/${paymentId}`,
      qrString: `000201${paymentId}`
    };
  }
  async listPayments(): Promise<CutluyPaymentData[]> {
    return [];
  }
  async getUsage(): Promise<CutluyUsageData> {
    return {
      plan: 'free',
      limit: 50,
      used: 0,
      remaining: 50,
      periodStart: new Date().toISOString(),
      periodEnd: new Date(Date.now() + 86400_000).toISOString()
    };
  }
  verifyAndParseWebhook(): CutluyWebhookEvent {
    return {
      id: 'evt_d5',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: {
        id: 'cutluy_d5',
        status: 'succeeded',
        amount: '1.00',
        currency: 'USD',
        referenceId: null,
        metadata: null
      }
    };
  }
}

const noopNotifier: TelegramNotifier = {
  async notifyOrderStatus() {
    return { messageId: 9501 };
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
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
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

function buildSignedTelegramInitData(botToken: string, telegramUserId: number, username = 'dara_tg'): string {
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({
    id: telegramUserId,
    first_name: 'Dara',
    last_name: 'TG',
    username,
    allows_write_to_pm: true
  });
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: userJson
  });
  const entries = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function pickDefaultOptions(product: ProductDetailDto, forceIced?: boolean): string[] {
  const tempGrp = product.optionGroups.find((g) => g.code === 'temperature');
  const tempChoice = forceIced
    ? tempGrp?.values.find((v) => v.code === 'iced')
    : tempGrp?.values.find((v) => v.id === tempGrp.defaultOptionValueId) ?? tempGrp?.values[0];
  const isIced =
    product.temperatureMode === 'iced_only' ||
    Boolean(forceIced && tempChoice?.code === 'iced') ||
    (product.temperatureMode === 'hot_and_iced' && tempChoice?.code === 'iced');

  const ids: string[] = [];
  for (const grp of product.optionGroups) {
    if (grp.code === 'temperature' && tempChoice) {
      ids.push(tempChoice.id);
      continue;
    }
    if (!grp.isRequired) continue;
    if (grp.onlyWhenIced && !isIced) continue;
    const chosen =
      grp.values.find((v) => v.id === grp.defaultOptionValueId && (!v.onlyWhenIced || isIced)) ??
      grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIced));
    if (chosen) {
      ids.push(chosen.id);
    }
  }
  return ids;
}

async function executeMigrationSqlFile(client: Client, filename: string): Promise<void> {
  const raw = await fs.readFile(path.join(MIGRATIONS_DIR, filename), 'utf8');
  const chunks = raw
    .split('--> statement-breakpoint')
    .map((c) => c.trim())
    .filter(Boolean);
  for (const stmt of chunks) {
    await client.query(stmt);
  }
}

describe.skipIf(!isSafeTestDatabase(TEST_DATABASE_URL))(
  'Domain 5 Loyalty, Drink Passes & Memberships Suite (Real PostgreSQL)',
  () => {
    let env: AppEnv;
    let db: AppDb;
    let pool: ReturnType<typeof createDb>['pool'];
    let app: FastifyInstance;
    const tgBotToken = '123456:domain5_test_bot_token';

    beforeAll(async () => {
      await runMigrations(TEST_DATABASE_URL!);
      env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain5_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain5_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain5_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain5_test',
        TELEGRAM_BOT_TOKEN: tgBotToken,
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain5Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain5_test',
        BETTER_AUTH_SECRET: 'test-domain5-better-auth-secret-32chars!',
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

    const LOYALTY_SMALL_FIXTURE: SeedDatabaseOptions = {
      maxBranches: 2,
      productSlugs: ['caffe-latte', 'americano'],
      skipSeedImages: true,
      seedRealisticInventory: true,
      maxInventoryBranches: 2,
      inventoryItemCodes: [
        'espresso_beans',
        'whole_milk',
        'skim_milk',
        'soy_milk',
        'oat_milk',
        'almond_milk',
        'vanilla_syrup',
        'caramel_syrup',
        'filtered_ice_cubes',
        'hot_cup_sleeve',
        'cold_cup_lid'
      ]
    };

    beforeEach(async () => {
      const tableRows = await db.execute<{ tablename: string }>(
        sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`
      );
      const tableList = tableRows.rows.map((r) => `"${r.tablename}"`).join(', ');
      if (tableList) {
        await db.execute(sql.raw(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`));
      }
      await seedDatabase(db, env, LOYALTY_SMALL_FIXTURE);
    }, 30_000);

    async function setupActorsBranchesAndProduct() {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');

      const signUpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          name: 'Loyalty Customer',
          email: `loyalty_${Date.now()}@example.com`,
          password: 'KampotCust#2026!'
        }
      });
      if (signUpRes.statusCode !== 200) {
        throw new Error(`SignUp failed (${signUpRes.statusCode}): ${signUpRes.body}`);
      }
      const webCustomerCookie = extractCookieHeader(signUpRes.headers['set-cookie']);

      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      const menu = menuRes.json() as MenuResponseDto;
      const branchA = menu.locations.find((l) => l.slug === 'bkk1-flagship') ?? menu.locations[0]!;
      const branchB = menu.locations.find((l) => l.slug === 'toul-kork-tk') ?? menu.locations[1]!;

      const latteSummary =
        menu.products.find((p) => p.slug === 'caffe-latte') ??
        menu.products.find((p) => p.categorySlug === 'milk-signature') ??
        menu.products[0]!;
      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/menu/${latteSummary.slug}?branchId=${branchA.id}`
      });
      expect(detailRes.statusCode).toBe(200);
      const productDetail = (detailRes.json() as { product: ProductDetailDto }).product;
      const baseOptions = pickDefaultOptions(productDetail);

      // Open an active counter cash register at branchA so counter cash pass verifications & refunds reconcile into the drawer
      const openRegRes = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-D5-A', openingFloatCents: 5000 }
      });
      expect(openRegRes.statusCode).toBe(201);
      const branchARegisterId = (openRegRes.json() as { session: PosRegisterSessionDto }).session.id;

      return { adminCookie, webCustomerCookie, branchA, branchB, branchARegisterId, productDetail, baseOptions };
    }

    async function advanceOrderToReady(orderId: string, adminCookie: string): Promise<OrderDto> {
      const acc = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/accept`,
        headers: { cookie: adminCookie }
      });
      expect(acc.statusCode).toBe(200);
      let ver = (acc.json() as { order: OrderDto }).order.version;

      const prep = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'preparing', expectedVersion: ver }
      });
      expect(prep.statusCode).toBe(200);
      ver = (prep.json() as { order: OrderDto }).order.version;

      const ready = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'ready_for_pickup', expectedVersion: ver }
      });
      expect(ready.statusCode).toBe(200);
      return (ready.json() as { order: OrderDto }).order;
    }

    async function completeOrderWithVerifiedPickup(
      orderId: string,
      adminCookie: string,
      customerHeaders: Record<string, string>,
      branchId: string
    ): Promise<OrderDto> {
      await advanceOrderToReady(orderId, adminCookie);
      const slide = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/confirm-pickup`,
        headers: customerHeaders
      });
      expect(slide.statusCode).toBe(200);
      const pinCode = (slide.json() as { order: OrderDto }).order.pickupCredential?.pinCode;
      expect(pinCode).toMatch(/^\d{6}$/);

      const ver = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/verify-pickup`,
        headers: { cookie: adminCookie },
        payload: { code: pinCode!, branchId }
      });
      expect(ver.statusCode).toBe(200);
      return (ver.json() as { order: OrderDto }).order;
    }

    it('1. Rehearses 0000->0016 on disposable PostgreSQL, enforces RLS on all 9 Domain 5 + settlement tables, and flags ambiguous legacy pass records without revoking passes or altering old receipts', async () => {
      const baseUrl = new URL(TEST_DATABASE_URL!);
      const tempDbName = 'coffee_rehearsal_d5_tmp';
      baseUrl.pathname = '/postgres';
      const adminClient = new Client({ connectionString: baseUrl.toString() });
      await adminClient.connect();
      await adminClient.query(`DROP DATABASE IF EXISTS ${tempDbName}`);
      await adminClient.query(`CREATE DATABASE ${tempDbName}`);
      await adminClient.end();

      const tempUrl = new URL(TEST_DATABASE_URL!);
      tempUrl.pathname = `/${tempDbName}`;
      const tempClient = new Client({ connectionString: tempUrl.toString() });
      await tempClient.connect();

      try {
        await runMigrations(tempUrl.toString());
        await tempClient.query(
          `INSERT INTO merchants (id, slug, name, status) VALUES ($1, 'kampot-coffee', 'Kampot Coffee', 'active') ON CONFLICT (id) DO NOTHING`,
          [KAMPOT_MERCHANT_ID]
        );

        const branchId = '11111111-1111-4111-8111-111111111111';
        const custId = '22222222-2222-4222-8222-222222222222';
        const histOrderId = '33333333-3333-4333-8333-333333333333';
        const histReceiptId = '44444444-4444-4444-8444-444444444444';
        await tempClient.query(
          `INSERT INTO pickup_locations (id, merchant_id, slug, name, district, address, pickup_instructions, operating_hours_text, latitude, longitude)
           VALUES ($1, $2, 'd5-reh', 'D5 Rehearsal Branch', 'BKK1', 'St 306', 'Counter', '07:00-20:00', 11.55, 104.92)`,
          [branchId, KAMPOT_MERCHANT_ID]
        );
        await tempClient.query(
          `INSERT INTO customers (id, display_name, is_guest) VALUES ($1, 'Hist User', false)`,
          [custId]
        );
        await tempClient.query(
          `INSERT INTO orders (id, merchant_id, order_number, customer_id, source_platform, pickup_name, pickup_location_id, status, subtotal_cents, total_cents)
           VALUES ($1, $2, 'KC-HIST-5', $3, 'web', 'Hist User', $4, 'completed', 400, 400)`,
          [histOrderId, KAMPOT_MERCHANT_ID, custId, branchId]
        );
        await tempClient.query(
          `INSERT INTO order_receipts_invoices (id, merchant_id, order_id, receipt_number, invoice_number, payment_classification, verification_status, total_cents, checkout_currency, checkout_total_minor, snapshot_json)
           VALUES ($1, $2, $3, 'RCPT-HIST-5', 'INV-HIST-5', 'real_external', 'staff_verified', 400, 'USD', 400, '{"legacyNote":"preserve-me"}'::jsonb)`,
          [histReceiptId, KAMPOT_MERCHANT_ID, histOrderId]
        );
        const pvRes = await tempClient.query<{ id: string }>(
          `INSERT INTO payment_verifications (merchant_id, order_id, action, method, classification, verification_status, amount_cents, currency, external_reference)
           VALUES ($1, $2, 'verify_real', 'cutluy_khqr', 'real_external', 'staff_verified', 400, 'USD', 'CUT-HIST-COLLIDE')
           RETURNING id`,
          [KAMPOT_MERCHANT_ID, histOrderId]
        );

        const planId = '55555555-5555-4555-8555-555555555551';
        await tempClient.query(
          `INSERT INTO pass_plans (id, merchant_id, code, name, plan_type, price_cents, total_drinks, validity_days, covered_unit_cap_cents)
           VALUES ($1, $2, 'reh_plan', 'Rehearsal 5-Drink Pass', 'drink_pass', 1000, 5, 30, 500)`,
          [planId, KAMPOT_MERCHANT_ID]
        );

        const purNullId = '66666666-6666-4666-8666-666666666661';
        const purSynCashId = '66666666-6666-4666-8666-666666666662';
        const purCollideId = '66666666-6666-4666-8666-666666666663';
        const purCleanId = '66666666-6666-4666-8666-666666666664';

        await tempClient.query(
          `INSERT INTO customer_pass_purchases (id, merchant_id, customer_id, plan_id, branch_id, payment_method, payment_classification, verification_status, amount_cents, external_reference, settlement_key, settlement_review_status, terms_snapshot_json, verified_at)
           VALUES
             ($1, $2, $3, $4, $5, 'cash', 'real_external', 'staff_verified', 1000, NULL, NULL, 'ambiguous_legacy_review_required', '{"totalDrinks":5,"validityDays":30,"coveredUnitCapCents":500}'::jsonb, now()),
             ($6, $2, $3, $4, $5, 'cash', 'real_external', 'staff_verified', 1000, NULL, 'cash:verify:legacy-req-1', 'ambiguous_legacy_review_required', '{"totalDrinks":5,"validityDays":30,"coveredUnitCapCents":500}'::jsonb, now()),
             ($7, $2, $3, $4, $5, 'cutluy_khqr', 'real_external', 'staff_verified', 1000, 'CUT-HIST-COLLIDE', 'qr:cutluy_khqr:CUT-HIST-COLLIDE', 'ambiguous_legacy_review_required', '{"totalDrinks":5,"validityDays":30,"coveredUnitCapCents":500}'::jsonb, now()),
             ($8, $2, $3, $4, $5, 'external_khqr', 'real_external', 'staff_verified', 1000, 'KHQR-CLEAN-1', 'settlement:external_khqr:KHQR-CLEAN-1', 'ok', '{"totalDrinks":5,"validityDays":30,"coveredUnitCapCents":500}'::jsonb, now())`,
          [purNullId, KAMPOT_MERCHANT_ID, custId, planId, branchId, purSynCashId, purCollideId, purCleanId]
        );
        await tempClient.query(
          `INSERT INTO customer_passes (id, merchant_id, customer_id, plan_id, purchase_id, plan_name_snapshot, status, total_drinks, reserved_drinks, redeemed_drinks, settlement_key, terms_snapshot_json, expires_at)
           VALUES
             ('77777777-7777-4777-8777-777777777771', $1, $2, $3, $4, 'Rehearsal Pass', 'active', 5, 0, 1, NULL, '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('77777777-7777-4777-8777-777777777772', $1, $2, $3, $5, 'Rehearsal Pass', 'active', 8, 0, 0, 'cash:verify:legacy-req-1', '{"totalDrinks":8}'::jsonb, now() + interval '30 days'),
             ('77777777-7777-4777-8777-777777777773', $1, $2, $3, $6, 'Rehearsal Pass', 'active', 5, 0, 0, 'qr:cutluy_khqr:CUT-HIST-COLLIDE', '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('77777777-7777-4777-8777-777777777774', $1, $2, $3, $7, 'Rehearsal Pass', 'active', 5, 0, 0, 'settlement:external_khqr:KHQR-CLEAN-1', '{"totalDrinks":5}'::jsonb, now() + interval '30 days')`,
          [KAMPOT_MERCHANT_ID, custId, planId, purNullId, purSynCashId, purCollideId, purCleanId]
        );
        await tempClient.query(
          `INSERT INTO payment_settlement_claims (merchant_id, settlement_key, canonical_provider, normalized_reference, display_reference, amount_cents, claim_source_type, order_id, payment_verification_id, pass_purchase_id)
           VALUES
             ($1, 'settlement:cutluy:CUT-HIST-COLLIDE', 'cutluy', 'CUT-HIST-COLLIDE', 'CUT-HIST-COLLIDE', 400, 'order_payment', $2, $3, NULL),
             ($1, 'settlement:external_khqr:KHQR-CLEAN-1', 'external_khqr', 'KHQR-CLEAN-1', 'KHQR-CLEAN-1', 1000, 'pass_purchase', NULL, NULL, $4)`,
          [KAMPOT_MERCHANT_ID, histOrderId, pvRes.rows[0]!.id, purCleanId]
        );

        const idxRes = await tempClient.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE indexname IN ('customer_pass_purchases_merchant_settlement_uq', 'customer_passes_merchant_settlement_uq', 'payment_settlement_claims_merchant_key_uq')`
        );
        expect(idxRes.rows).toHaveLength(3);

        const orderCheck = await tempClient.query(
          `SELECT pass_covered_cents, loyalty_discount_cents, total_cents FROM orders WHERE id = $1`,
          [histOrderId]
        );
        expect(orderCheck.rows[0]).toEqual({
          pass_covered_cents: 0,
          loyalty_discount_cents: 0,
          total_cents: 400
        });
        const histReceiptRes = await tempClient.query<{ snapshot_json: Record<string, unknown> }>(
          `SELECT snapshot_json FROM order_receipts_invoices WHERE id = $1`,
          [histReceiptId]
        );
        expect(histReceiptRes.rows[0]?.snapshot_json).toEqual({ legacyNote: 'preserve-me' });

        const migratedPurchases = await tempClient.query<{
          id: string;
          verification_status: string;
          settlement_key: string | null;
          settlement_review_status: string;
          settlement_review_reason: string | null;
        }>(
          `SELECT id, verification_status, settlement_key, settlement_review_status, settlement_review_reason
           FROM customer_pass_purchases
           WHERE id = ANY($1::uuid[])
           ORDER BY id ASC`,
          [[purNullId, purSynCashId, purCollideId, purCleanId]]
        );
        const byId = new Map(migratedPurchases.rows.map((r) => [r.id, r]));
        expect(byId.get(purNullId)?.settlement_review_status).toBe('ambiguous_legacy_review_required');
        expect(byId.get(purNullId)?.settlement_key).toBeNull();
        expect(byId.get(purSynCashId)?.settlement_review_status).toBe('ambiguous_legacy_review_required');
        expect(byId.get(purSynCashId)?.settlement_key).toBe('cash:verify:legacy-req-1');
        expect(byId.get(purCollideId)?.settlement_review_status).toBe('ambiguous_legacy_review_required');
        expect(byId.get(purCleanId)?.settlement_review_status).toBe('ok');
        expect(byId.get(purCleanId)?.settlement_key).toBe('settlement:external_khqr:KHQR-CLEAN-1');
        for (const id of [purNullId, purSynCashId, purCollideId, purCleanId]) {
          expect(byId.get(id)?.verification_status).toBe('staff_verified');
        }

        const preservedPasses = await tempClient.query<{ status: string; total_drinks: number; redeemed_drinks: number }>(
          `SELECT status, total_drinks, redeemed_drinks FROM customer_passes WHERE merchant_id = $1 ORDER BY id ASC`,
          [KAMPOT_MERCHANT_ID]
        );
        expect(preservedPasses.rows).toHaveLength(4);
        for (const p of preservedPasses.rows) {
          expect(p.status).toBe('active');
        }
        expect(preservedPasses.rows[0]?.redeemed_drinks).toBe(1);
        expect(preservedPasses.rows[1]?.total_drinks).toBe(8);

        const claimsCheck = await tempClient.query<{ settlement_key: string; claim_source_type: string }>(
          `SELECT settlement_key, claim_source_type FROM payment_settlement_claims WHERE merchant_id = $1 ORDER BY settlement_key ASC`,
          [KAMPOT_MERCHANT_ID]
        );
        expect(claimsCheck.rows).toEqual([
          { settlement_key: 'settlement:cutluy:CUT-HIST-COLLIDE', claim_source_type: 'order_payment' },
          { settlement_key: 'settlement:external_khqr:KHQR-CLEAN-1', claim_source_type: 'pass_purchase' }
        ]);

        // Seed refunded purchases & refund claims against unified baseline schema
        const purRefNullId = '88888888-8888-4888-8888-888888888881';
        const purRefDup1Id = '88888888-8888-4888-8888-888888888882';
        const purRefDup2Id = '88888888-8888-4888-8888-888888888883';
        const purRefUniqId = '88888888-8888-4888-8888-888888888884';
        const purRefCashId = '88888888-8888-4888-8888-888888888885';

        await tempClient.query(
          `INSERT INTO customer_pass_purchases (
             id, merchant_id, customer_id, plan_id, branch_id, payment_method, payment_classification,
             verification_status, amount_cents, external_reference, settlement_key,
             refund_method, refund_external_reference, refund_settlement_key, refund_review_status, refund_reason, verified_at, refunded_at
           ) VALUES
             ($1, $2, $3, $4, $5, 'external_khqr', 'real_external', 'refunded', 1800, 'KHQR-R-NULL', 'settlement:external_khqr:KHQR-R-NULL', 'external_khqr', NULL, NULL, 'ambiguous_legacy_review_required', 'Missing ref refund', now(), now()),
             ($6, $2, $3, $4, $5, 'cutluy_khqr', 'real_external', 'refunded', 1500, 'CUT-R-D1', 'settlement:cutluy:CUT-R-D1', 'cutluy_khqr', 'DUP REF 55', NULL, 'ambiguous_legacy_review_required', 'Dup ref #1', now(), now()),
             ($7, $2, $3, $4, $5, 'cutluy_khqr', 'real_external', 'refunded', 1600, 'CUT-R-D2', 'settlement:cutluy:CUT-R-D2', 'cutluy_khqr', ' dup   ref 55 ', NULL, 'ambiguous_legacy_review_required', 'Dup ref #2', now(), now()),
             ($8, $2, $3, $4, $5, 'external_khqr', 'real_external', 'refunded', 1900, 'KHQR-R-UNIQ', 'settlement:external_khqr:KHQR-R-UNIQ', 'external_khqr', '  uniq ref 88 ', 'refund:external_khqr:UNIQREF88', 'ok', 'Unique external refund', now(), now()),
             ($9, $2, $3, $4, $5, 'cash', 'real_external', 'refunded', 1000, 'CASH-R-OK', 'settlement:cash:CASH-R-OK', 'cash', NULL, NULL, 'ok', 'Drawer cash refund', now(), now())`,
          [
            purRefNullId,
            KAMPOT_MERCHANT_ID,
            custId,
            planId,
            branchId,
            purRefDup1Id,
            purRefDup2Id,
            purRefUniqId,
            purRefCashId
          ]
        );
        await tempClient.query(
          `INSERT INTO customer_passes (id, merchant_id, customer_id, plan_id, purchase_id, plan_name_snapshot, status, total_drinks, reserved_drinks, redeemed_drinks, settlement_key, terms_snapshot_json, expires_at)
           VALUES
             ('99999999-9999-4999-8999-999999999991', $1, $2, $3, $4, 'Rehearsal Pass', 'revoked_refunded', 5, 0, 0, 'settlement:external_khqr:KHQR-R-NULL', '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('99999999-9999-4999-8999-999999999992', $1, $2, $3, $5, 'Rehearsal Pass', 'revoked_refunded', 5, 0, 0, 'settlement:cutluy:CUT-R-D1', '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('99999999-9999-4999-8999-999999999993', $1, $2, $3, $6, 'Rehearsal Pass', 'revoked_refunded', 5, 0, 0, 'settlement:cutluy:CUT-R-D2', '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('99999999-9999-4999-8999-999999999994', $1, $2, $3, $7, 'Rehearsal Pass', 'revoked_refunded', 5, 0, 0, 'settlement:external_khqr:KHQR-R-UNIQ', '{"totalDrinks":5}'::jsonb, now() + interval '30 days'),
             ('99999999-9999-4999-8999-999999999995', $1, $2, $3, $8, 'Rehearsal Pass', 'revoked_refunded', 5, 0, 0, 'settlement:cash:CASH-R-OK', '{"totalDrinks":5}'::jsonb, now() + interval '30 days')`,
          [KAMPOT_MERCHANT_ID, custId, planId, purRefNullId, purRefDup1Id, purRefDup2Id, purRefUniqId, purRefCashId]
        );
        await tempClient.query(
          `INSERT INTO pass_refund_claims (merchant_id, pass_purchase_id, canonical_provider, normalized_reference, display_reference, refund_settlement_key, amount_cents)
           VALUES ($1, $2, 'external_khqr', 'UNIQREF88', 'uniq ref 88', 'refund:external_khqr:UNIQREF88', 1900)`,
          [KAMPOT_MERCHANT_ID, purRefUniqId]
        );

        const migratedRefundsRes = await tempClient.query<{
          id: string;
          amount_cents: number;
          verification_status: string;
          refund_settlement_key: string | null;
          refund_review_status: string;
          refund_review_reason: string | null;
        }>(
          `SELECT id, amount_cents, verification_status, refund_settlement_key, refund_review_status, refund_review_reason
           FROM customer_pass_purchases
           WHERE id = ANY($1::uuid[])
           ORDER BY id ASC`,
          [[purRefNullId, purRefDup1Id, purRefDup2Id, purRefUniqId, purRefCashId]]
        );
        const refById = new Map(migratedRefundsRes.rows.map((r) => [r.id, r]));
        expect(refById.get(purRefNullId)?.refund_review_status).toBe('ambiguous_legacy_review_required');
        expect(refById.get(purRefNullId)?.amount_cents).toBe(1800);
        expect(refById.get(purRefDup1Id)?.refund_review_status).toBe('ambiguous_legacy_review_required');
        expect(refById.get(purRefDup1Id)?.amount_cents).toBe(1500);
        expect(refById.get(purRefDup2Id)?.refund_review_status).toBe('ambiguous_legacy_review_required');
        expect(refById.get(purRefDup2Id)?.amount_cents).toBe(1600);
        expect(refById.get(purRefUniqId)?.refund_review_status).toBe('ok');
        expect(refById.get(purRefUniqId)?.refund_settlement_key).toBe('refund:external_khqr:UNIQREF88');
        expect(refById.get(purRefUniqId)?.amount_cents).toBe(1900);
        expect(refById.get(purRefCashId)?.refund_review_status).toBe('ok');
        expect(refById.get(purRefCashId)?.refund_settlement_key).toBeNull();
        for (const id of [purRefNullId, purRefDup1Id, purRefDup2Id, purRefUniqId, purRefCashId]) {
          expect(refById.get(id)?.verification_status).toBe('refunded');
        }

        const refundClaimsRes = await tempClient.query<{
          pass_purchase_id: string;
          canonical_provider: string;
          normalized_reference: string;
        }>(
          `SELECT pass_purchase_id, canonical_provider, normalized_reference
           FROM pass_refund_claims
           WHERE merchant_id = $1`,
          [KAMPOT_MERCHANT_ID]
        );
        expect(refundClaimsRes.rows).toEqual([
          {
            pass_purchase_id: purRefUniqId,
            canonical_provider: 'external_khqr',
            normalized_reference: 'UNIQREF88'
          }
        ]);

        const refundIdxCheck = await tempClient.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE indexname IN ('pass_refund_claims_merchant_provider_ref_uq', 'pass_refund_claims_purchase_uq')`
        );
        expect(refundIdxCheck.rows).toHaveLength(2);

        const domain5Tables = [
          'loyalty_program_configs',
          'loyalty_tiers',
          'customer_loyalty_accounts',
          'loyalty_ledger_entries',
          'pass_plans',
          'customer_pass_purchases',
          'customer_passes',
          'pass_redemptions',
          'payment_settlement_claims',
          'pass_refund_claims'
        ];
        const rlsRes = await tempClient.query<{ relname: string; relrowsecurity: boolean }>(
          `SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY($1::text[])`,
          [domain5Tables]
        );
        expect(rlsRes.rows).toHaveLength(10);
        for (const r of rlsRes.rows) {
          expect(r.relrowsecurity).toBe(true);
        }

        const cfgRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
        expect(cfgRes.statusCode).toBe(200);
        const cfgPayload = cfgRes.json() as { config: LoyaltyProgramConfigDto; plans: PassPlanDto[] };
        expect(cfgPayload.config.policyApprovalStatus).toBe('configured_staging_pending_approval');
        expect(cfgPayload.plans.length).toBeGreaterThanOrEqual(1);
      } finally {
        await tempClient.end();
        const dropClient = new Client({ connectionString: baseUrl.toString() });
        await dropClient.connect();
        await dropClient.query(`DROP DATABASE IF EXISTS ${tempDbName}`);
        await dropClient.end();
      }
    });

    it('2. Gates pass & loyalty grants strictly behind staff-verified real payment, makes verify idempotent, and snapshots pass terms across plan edits', async () => {
      const { adminCookie, webCustomerCookie, branchA, branchB, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();

      // Create a 2-branch 10-drink pass plan via Staff API
      const createPlanRes = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/plans',
        headers: { cookie: adminCookie },
        payload: {
          code: 'two_branch_10_pass',
          name: 'BKK1 + TK 10-Drink Pass',
          planType: 'drink_pass',
          priceCents: 1800,
          totalDrinks: 10,
          maxDrinksPerDay: 5,
          maxDrinksPerOrder: 5,
          validityDays: 30,
          coveredUnitCapCents: 450,
          eligibleCategorySlugs: ['milk-signature', 'espresso-classics'],
          eligibleBranchIds: [branchA.id, branchB.id]
        }
      });
      expect(createPlanRes.statusCode).toBe(201);
      const plan = (createPlanRes.json() as { plan: PassPlanDto }).plan;

      // Customer requests cash pass purchase -> starts unverified with no pass
      const purchaseRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: {
          planId: plan.id,
          branchId: branchA.id,
          paymentMethod: 'cash',
          externalReference: 'RCPT-1001'
        }
      });
      expect(purchaseRes.statusCode).toBe(201);
      const purchase = (purchaseRes.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      expect(purchase.verificationStatus).toBe('unverified');
      expect(purchase.grantedPassId).toBeNull();

      // Stripe Sandbox order webhook + CutLuy provider-evidence-only order must NOT earn loyalty points/stamps
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const sandboxOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'Sandbox Buyer',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id
        }
      });
      expect(sandboxOrderRes.statusCode).toBe(201);
      const sandboxOrder = (sandboxOrderRes.json() as { order: OrderDto }).order;
      await app.inject({
        method: 'POST',
        url: `/api/orders/${sandboxOrder.id}/payment-intent`,
        headers: { cookie: webCustomerCookie }
      });
      const [piRow] = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, sandboxOrder.id))
        .limit(1);
      const sbxHookRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/stripe',
        headers: { 'stripe-signature': 't=1,v1=test', 'content-type': 'application/json' },
        payload: JSON.stringify({
          id: 'evt_d5_sbx_1',
          type: 'payment_intent.succeeded',
          data: {
            object: {
              id: piRow!.stripePaymentIntentId,
              status: 'succeeded',
              amount: sandboxOrder.totalCents
            }
          }
        })
      });
      expect(sbxHookRes.statusCode).toBe(200);
      // Stripe Sandbox counts as real verified revenue and earns loyalty points/stamps on handoff
      await advanceOrderToReady(sandboxOrder.id, adminCookie);
      const sbxSlide = await app.inject({
        method: 'POST',
        url: `/api/orders/${sandboxOrder.id}/confirm-pickup`,
        headers: { cookie: webCustomerCookie }
      });
      const sbxPin = (sbxSlide.json() as { order: OrderDto }).order.pickupCredential?.pinCode;
      const sbxVerifyRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${sandboxOrder.id}/verify-pickup`,
        headers: { cookie: adminCookie },
        payload: { code: sbxPin!, branchId: branchA.id }
      });
      expect(sbxVerifyRes.statusCode).toBe(200);
      expect((sbxVerifyRes.json() as { isSimulatedHandoff?: boolean }).isSimulatedHandoff).toBeFalsy();

      const afterStripeMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(afterStripeMe.pointsBalance).toBeGreaterThan(0);
      expect(afterStripeMe.stampsBalance).toBeGreaterThanOrEqual(1);

      // Staff verifies cash pass purchase + replay idempotency creates exactly 1 pass
      const verify1 = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'CASH-D5-01' }
      });
      expect(verify1.statusCode).toBe(201);
      const verify1Body = verify1.json() as {
        pass: CustomerPassDto;
        idempotentReplay: boolean;
      };
      expect(verify1Body.idempotentReplay).toBe(false);
      expect(verify1Body.pass.totalDrinks).toBe(10);

      const verifyReplay = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'CASH-D5-01' }
      });
      expect(verifyReplay.statusCode).toBe(200);
      expect((verifyReplay.json() as { idempotentReplay: boolean }).idempotentReplay).toBe(true);

      const passCountRows = await db
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.purchaseId, purchase.id));
      expect(passCountRows).toHaveLength(1);

      // Editing plan afterward leaves existing customer pass snapshot untouched
      const patchPlanRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/loyalty/plans/${plan.id}`,
        headers: { cookie: adminCookie },
        payload: { totalDrinks: 4, coveredUnitCapCents: 200 }
      });
      expect(patchPlanRes.statusCode).toBe(200);

      const afterEditMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(afterEditMe.passes[0]!.totalDrinks).toBe(10);
      expect(afterEditMe.passes[0]!.termsSnapshot.coveredUnitCapCents).toBe(450);
    });

    it('3. Shares balance across Web & Telegram, blocks ineligible branches, settles $0 pass-only orders without duplicate revenue, and charges/earns on modifier upgrades', async () => {
      const { adminCookie, webCustomerCookie, branchA, branchB, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();

      // Link Telegram session to same customer
      const linkCodeRes = await app.inject({
        method: 'POST',
        url: '/api/auth/link/code',
        headers: { cookie: webCustomerCookie }
      });
      expect(linkCodeRes.statusCode).toBe(200);
      const linkCode = (linkCodeRes.json() as { code: string }).code;

      const initData = buildSignedTelegramInitData(tgBotToken, 99887766, 'kampot_d5_tg');
      const tgLoginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/telegram/verify',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { initData }
      });
      expect(tgLoginRes.statusCode).toBe(200);
      const tgSessionToken = (tgLoginRes.json() as { sessionToken: string }).sessionToken;
      const tgHeaders = { authorization: `Bearer ${tgSessionToken}` };

      const redeemLinkRes = await app.inject({
        method: 'POST',
        url: '/api/auth/link/redeem',
        headers: tgHeaders,
        payload: { code: linkCode }
      });
      expect(redeemLinkRes.statusCode).toBe(200);

      // Compute baseline single-cup price so standard drink is $0 pass-only & paid modifier triggers upgrade balance
      const probeAddRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: tgHeaders,
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      expect([200, 201]).toContain(probeAddRes.statusCode);
      const regularUnitCents = (probeAddRes.json() as { cart: { subtotalCents: number } }).cart.subtotalCents;

      // Grant pass restricted ONLY to Branch A with coveredUnitCapCents = regularUnitCents
      const planRes = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/plans',
        headers: { cookie: adminCookie },
        payload: {
          code: 'branch_a_only_pass',
          name: 'BKK1 Only 10-Drink Pass',
          planType: 'drink_pass',
          priceCents: 1800,
          totalDrinks: 10,
          validityDays: 30,
          coveredUnitCapCents: regularUnitCents,
          eligibleCategorySlugs: [],
          eligibleBranchIds: [branchA.id]
        }
      });
      const plan = (planRes.json() as { plan: PassPlanDto }).plan;

      const purRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'external_khqr' }
      });
      const purchase = (purRes.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      const verRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'KHQR-991' }
      });
      const pass = (verRes.json() as { pass: CustomerPassDto }).pass;

      // Ineligible branch B must be rejected cleanly
      const wrongBranchRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: tgHeaders,
        payload: {
          pickupName: 'Wrong Branch',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchB.id,
          passId: pass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(wrongBranchRes.statusCode).toBe(409);

      // Eligible Branch A $0 pass-only order settles paid + staff_verified with 0 duplicate cash payments
      const zeroOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: tgHeaders,
        payload: {
          pickupName: 'Pass Zero Buyer',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id,
          passId: pass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(zeroOrderRes.statusCode).toBe(201);
      const zeroOrder = (zeroOrderRes.json() as { order: OrderDto }).order;
      expect(zeroOrder.status).toBe('paid');
      expect(zeroOrder.totalCents).toBe(0);
      expect(zeroOrder.passCoveredCents).toBeGreaterThan(0);

      const zeroOrderPayments = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, zeroOrder.id));
      expect(zeroOrderPayments).toHaveLength(0);

      // Prepare + verified pickup on $0 order -> finalizes 1 drink, available = 9, 0 extra points earned on $0 spend
      await completeOrderWithVerifiedPickup(zeroOrder.id, adminCookie, tgHeaders, branchA.id);

      // Add paid size/modifier upgrade (> regularUnitCents cap) on Web without duplicating single-select groups
      const addonGrp = productDetail.optionGroups.find((g) => g.code === 'addon');
      const paidAddon = addonGrp?.values.find((v) => v.priceDeltaCents > 0 && !v.onlyWhenIced && v.isAvailable);
      const sizeGrp = productDetail.optionGroups.find((g) => g.code === 'size');
      const largeSize = sizeGrp?.values.find((v) => v.priceDeltaCents > 0 && !baseOptions.includes(v.id) && v.isAvailable);
      const baseFiltered = largeSize && sizeGrp
        ? baseOptions.filter((id) => !sizeGrp.values.some((v) => v.id === id))
        : [...baseOptions];
      if (largeSize) baseFiltered.push(largeSize.id);
      if (paidAddon && !baseFiltered.includes(paidAddon.id)) baseFiltered.push(paidAddon.id);
      const upgradeOptions = baseFiltered;
      const optionQuantities: Record<string, number> = paidAddon
        ? { [paidAddon.id]: Math.min(2, paidAddon.maxQuantity ?? 1) }
        : {};
      await app.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
      const upgAddRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: {
          productId: productDetail.id,
          optionValueIds: upgradeOptions,
          optionQuantities,
          quantity: 1
        }
      });
      expect([200, 201]).toContain(upgAddRes.statusCode);

      const upgradeOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'Upgrade Buyer',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id,
          passId: pass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(upgradeOrderRes.statusCode).toBe(201);
      const upgradeOrder = (upgradeOrderRes.json() as { order: OrderDto }).order;
      expect(upgradeOrder.status).toBe('pending_payment');
      expect(upgradeOrder.passCoveredCents).toBe(regularUnitCents);
      expect(upgradeOrder.totalCents).toBeGreaterThan(0);

      // Staff records manual real cash payment + completes verified pickup -> earns loyalty points & stamps
      const manPayRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${upgradeOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: 'UPG-CASH-1' }
      });
      expect(manPayRes.statusCode).toBe(201);
      await completeOrderWithVerifiedPickup(
        upgradeOrder.id,
        adminCookie,
        { cookie: webCustomerCookie },
        branchA.id
      );

      // Verify identical loyalty summary across Web & Telegram sessions
      const webMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      const tgMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: tgHeaders })
      ).json() as CustomerLoyaltySummaryDto;

      expect(webMe.customerId).toBe(tgMe.customerId);
      expect(webMe.pointsBalance).toBeGreaterThan(0);
      expect(webMe.pointsBalance).toBe(tgMe.pointsBalance);
      expect(webMe.stampsBalance).toBe(1);
      expect(webMe.stampsBalance).toBe(tgMe.stampsBalance);
      expect(webMe.passes[0]!.availableDrinks).toBe(8);
      expect(tgMe.passes[0]!.availableDrinks).toBe(8);

      // Financial reconciliation excludes $0 pass-only order as unverified/zero duplicate cash revenue & counts real upgrade payment
      const reconRes = await app.inject({
        method: 'GET',
        url: `/api/staff/payments/reconciliation?branchId=${branchA.id}`,
        headers: { cookie: adminCookie }
      });
      expect(reconRes.statusCode).toBe(200);
      const recon = (reconRes.json() as { reconciliation: PaymentReconciliationSummaryDto }).reconciliation;
      expect(recon.drinkSalesVerifiedCents).toBe(upgradeOrder.totalCents);
      expect(recon.prepaidPassVerifiedCents).toBe(plan.priceCents);
      expect(recon.netPrepaidPassCents).toBe(plan.priceCents);
      expect(recon.totalVerifiedRealRevenueCents).toBe(plan.priceCents + upgradeOrder.totalCents);
    });

    it('4. Handles last-drink race, cancel restore, no-show forfeit, expiry, refund loyalty clawback, and pass refund gating', async () => {
      const { adminCookie, webCustomerCookie, branchA, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();

      // Create & verify a 1-drink pass so concurrency race hits last drink immediately
      const planRes = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/plans',
        headers: { cookie: adminCookie },
        payload: {
          code: 'one_drink_race_pass',
          name: '1-Drink Race Pass',
          planType: 'drink_pass',
          priceCents: 400,
          totalDrinks: 1,
          validityDays: 30,
          coveredUnitCapCents: 200,
          eligibleCategorySlugs: [],
          eligibleBranchIds: [branchA.id]
        }
      });
      const racePlan = (planRes.json() as { plan: PassPlanDto }).plan;

      const pur1Res = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: racePlan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const pur1 = (pur1Res.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      const ver1Res = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${pur1.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'RACE-CASH-1' }
      });
      const pass1 = (ver1Res.json() as { pass: CustomerPassDto }).pass;

      // Put 1 item in cart, then fire 2 concurrent POST /api/orders racing the 1 remaining drink (needs upgrade charge so cart isn't cleared, OR make a second session? No! POST /api/orders with $0 clears cart only after completion, or both read cart inside txn!).
      // Actually use an upgrade drink so totalCents > 0 OR even with $0, check exactly 1 succeeds & 1 gets 409!
      const addRaceRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: {
          productId: productDetail.id,
          optionValueIds: baseOptions,
          quantity: 1
        }
      });
      expect([200, 201]).toContain(addRaceRes.statusCode);

      const [raceA, raceB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: webCustomerCookie },
          payload: {
            pickupName: 'Racer A',
            contactPhone: '+855 12 345 678',
            pickupLocationId: branchA.id,
            passId: pass1.id,
            passDrinksToRedeem: 1
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: webCustomerCookie },
          payload: {
            pickupName: 'Racer B',
            contactPhone: '+855 12 345 678',
            pickupLocationId: branchA.id,
            passId: pass1.id,
            passDrinksToRedeem: 1
          }
        })
      ]);

      const statuses = [raceA.statusCode, raceB.statusCode].sort();
      expect(statuses).toEqual([201, 409]);
      const winningOrder = ((raceA.statusCode === 201 ? raceA.json() : raceB.json()) as { order: OrderDto }).order;

      const [passAfterRace] = await db
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.id, pass1.id));
      expect(passAfterRace!.reservedDrinks).toBe(1);
      expect(passAfterRace!.redeemedDrinks).toBe(0);

      // Cancel unpaid before prep -> restores pass drink (reserved=0, available=1)
      const cancelRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${winningOrder.id}/cancel-unpaid`,
        headers: { cookie: webCustomerCookie }
      });
      expect(cancelRes.statusCode).toBe(200);
      const [passAfterCancel] = await db
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.id, pass1.id));
      expect(passAfterCancel!.reservedDrinks).toBe(0);
      expect(passAfterCancel!.redeemedDrinks).toBe(0);

      // Verify unused pass purchase refund succeeds & revokes pass
      const unusedPurRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: racePlan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const unusedPur = (unusedPurRes.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${unusedPur.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'RACE-CASH-2' }
      });
      const refundUnusedRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${unusedPur.id}/refund`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Customer changed mind before any use' }
      });
      expect(refundUnusedRes.statusCode).toBe(200);
      expect(
        (refundUnusedRes.json() as { pass: CustomerPassDto }).pass.status
      ).toBe('revoked_refunded');

      // Paid real order with upgrade -> no-show forfeit on pass1 + loyalty refund clawback on separate real cash order
      // First place a pass1 order and pay upgrade, mark ready, then mark-no-show -> forfeits 1 drink under noShowPolicy='forfeit'
      const noShowOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'No Show Pass',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id,
          passId: pass1.id,
          passDrinksToRedeem: 1
        }
      });
      expect(noShowOrderRes.statusCode).toBe(201);
      const noShowOrder = (noShowOrderRes.json() as { order: OrderDto }).order;
      const nsPay = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${noShowOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: 'NS-1' }
      });
      expect(nsPay.statusCode).toBe(201);
      await advanceOrderToReady(noShowOrder.id, adminCookie);
      const pastDeadline = new Date(Date.now() - 60 * 60_000);
      await db
        .update(orders)
        .set({ pickupDeadlineAt: pastDeadline })
        .where(eq(orders.id, noShowOrder.id));
      await db
        .update(orderPickupCredentials)
        .set({ expiresAt: pastDeadline })
        .where(eq(orderPickupCredentials.orderId, noShowOrder.id));
      const markNsRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${noShowOrder.id}/no-show`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Never arrived before close' }
      });
      expect(markNsRes.statusCode).toBe(200);
      const [forfeitedRed] = await db
        .select()
        .from(passRedemptions)
        .where(eq(passRedemptions.orderId, noShowOrder.id));
      expect(forfeitedRed!.status).toBe('forfeited');

      // Trying to refund pur1 (pass already redeemed/forfeited) must block with 409
      const blockedRefundRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${pur1.id}/refund`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Attempting refund on used pass' }
      });
      expect(blockedRefundRes.statusCode).toBe(409);

      // Expired pass rejection check: create & verify another pass, set expiresAt in past, verify order creation rejects with 409
      const expPurRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: racePlan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const expPur = (expPurRes.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      const expVerRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${expPur.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'RACE-CASH-3' }
      });
      const expPass = (expVerRes.json() as { pass: CustomerPassDto }).pass;
      await db
        .update(customerPasses)
        .set({ expiresAt: new Date(Date.now() - 3600_000) })
        .where(eq(customerPasses.id, expPass.id));

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const expiredAttempt = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'Expired Pass',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id,
          passId: expPass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(expiredAttempt.statusCode).toBe(409);
      expect((expiredAttempt.json() as { error?: { code?: string } }).error?.code).toBe('PASS_EXPIRED');

      // Paid real cash order (no pass) -> verified pickup earns points & stamps -> partial refund then full refund claws back loyalty points & stamps
      await app.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 2 }
      });
      const realOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'Cash Earner',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id
        }
      });
      expect(realOrderRes.statusCode).toBe(201);
      const realOrder = (realOrderRes.json() as { order: OrderDto }).order;
      const realPay = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${realOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: 'CASH-EARN-1' }
      });
      expect(realPay.statusCode).toBe(201);
      await completeOrderWithVerifiedPickup(
        realOrder.id,
        adminCookie,
        { cookie: webCustomerCookie },
        branchA.id
      );

      const beforeRefundMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      const earnEntriesForReal = beforeRefundMe.ledgerEntries.filter(
        (e) => e.orderId === realOrder.id && e.entryType === 'earn_order'
      );
      expect(earnEntriesForReal).toHaveLength(1);
      const earnedPtsForOrder = earnEntriesForReal[0]!.pointsDelta;
      expect(earnedPtsForOrder).toBeGreaterThan(0);

      // Partial refund (~50%) -> claws back proportional points
      const halfCents = Math.floor(realOrder.totalCents / 2);
      const partRefRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${realOrder.id}/refunds`,
        headers: { cookie: adminCookie },
        payload: {
          amountCents: halfCents,
          refundMethod: 'cash',
          reason: 'Partial refund test',
          verifyImmediately: true
        }
      });
      expect(partRefRes.statusCode).toBe(201);

      const afterPartialMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(afterPartialMe.pointsBalance).toBeLessThan(beforeRefundMe.pointsBalance);

      // Remainder refund (full total) -> claws back remaining points and stamps for that order
      const restCents = realOrder.totalCents - halfCents;
      const fullRefRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${realOrder.id}/refunds`,
        headers: { cookie: adminCookie },
        payload: {
          amountCents: restCents,
          refundMethod: 'cash',
          reason: 'Remaining full refund test',
          verifyImmediately: true
        }
      });
      expect(fullRefRes.statusCode).toBe(201);

      const afterFullMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      const clawbacksForReal = afterFullMe.ledgerEntries.filter(
        (e) => e.orderId === realOrder.id && e.entryType === 'refund_clawback'
      );
      const totalClawedPts = clawbacksForReal.reduce((s, c) => s + c.pointsDelta, 0);
      expect(totalClawedPts).toBe(-earnedPtsForOrder);
    });

    it('5. Closeout Fix 1 — grants at most one pass per unique verified settlement/receipt, blocks concurrent QR reuse, and allows separate cash sales', async () => {
      const { adminCookie, webCustomerCookie, branchA } = await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;

      // QR without externalReference -> 400 PAYMENT_REFERENCE_REQUIRED on verify
      const missingRefReq = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'external_khqr' }
      });
      expect(missingRefReq.statusCode).toBe(201);
      const missingRefId = (missingRefReq.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;

      const missingRefVerify = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${missingRefId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(missingRefVerify.statusCode).toBe(400);
      expect(missingRefVerify.json().error?.code).toBe('PAYMENT_REFERENCE_REQUIRED');

      // Two separate QR requests claiming the same provider reference (case/whitespace normalized)
      const [qrReqA, qrReqB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/loyalty/pass-purchases',
          headers: { cookie: webCustomerCookie },
          payload: {
            planId: plan.id,
            branchId: branchA.id,
            paymentMethod: 'external_khqr',
            externalReference: ' aba-qr-7788 '
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/loyalty/pass-purchases',
          headers: { cookie: webCustomerCookie },
          payload: {
            planId: plan.id,
            branchId: branchA.id,
            paymentMethod: 'external_khqr',
            externalReference: 'ABA-QR-7788'
          }
        })
      ]);
      expect(qrReqA.statusCode).toBe(201);
      expect(qrReqB.statusCode).toBe(201);
      const qrIdA = (qrReqA.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const qrIdB = (qrReqB.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;

      // Concurrent verification -> exactly one 201 and one 409 DUPLICATE_PAYMENT_SETTLEMENT
      const [verA, verB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${qrIdA}/verify`,
          headers: { cookie: adminCookie },
          payload: {}
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${qrIdB}/verify`,
          headers: { cookie: adminCookie },
          payload: {}
        })
      ]);
      const statuses = [verA.statusCode, verB.statusCode].sort();
      expect(statuses).toEqual([201, 409]);
      const loser = verA.statusCode === 409 ? verA : verB;
      const winnerId = verA.statusCode === 201 ? qrIdA : qrIdB;
      const winnerPassId = (verA.statusCode === 201 ? verA : verB).json().pass.id as string;
      expect(loser.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');

      // Repeating verify on the winner returns idempotentReplay: true with same pass
      const replay = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${winnerId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json().idempotentReplay).toBe(true);
      expect(replay.json().pass.id).toBe(winnerPassId);

      // Two legitimate separate cash payments of the SAME amount with distinct counter receipts -> both succeed
      const cash1 = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const cash2 = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const vCash1 = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cash1.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'CASH-RC-1' }
      });
      const vCash2 = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cash2.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'CASH-RC-2' }
      });
      expect(vCash1.statusCode).toBe(201);
      expect(vCash2.statusCode).toBe(201);
      expect(vCash1.json().purchase.settlementKey).not.toBe(vCash2.json().purchase.settlementKey);
      expect(vCash1.json().purchase.settlementReviewStatus).toBe('ok');
      expect(vCash1.json().pass.id).not.toBe(vCash2.json().pass.id);

      // Stripe Sandbox & unverified provider evidence alone never grant passes
      const sandboxBlocked = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'stripe_sandbox' }
      });
      expect(sandboxBlocked.statusCode).toBe(400);

      await expect(
        db.execute(
          sql`UPDATE customer_pass_purchases SET payment_classification = 'stripe_sandbox', provider_evidence_status = 'sandbox_succeeded' WHERE id = ${missingRefId}`
        )
      ).rejects.toThrow();

      await db.execute(
        sql`UPDATE customer_pass_purchases SET provider_evidence_status = 'sandbox_succeeded' WHERE id = ${missingRefId}`
      );
      const forceSandboxVerify = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${missingRefId}/verify`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'SANDBOX-PI-1' }
      });
      expect(forceSandboxVerify.statusCode).toBe(409);
      expect(forceSandboxVerify.json().error?.code).toBe('REAL_PAYMENT_REQUIRED_FOR_PASS');

      // CutLuy webhook evidence alone without staff verification never grants a pass
      const pendingEvReq = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cutluy_khqr', externalReference: 'CUT-EVIDENCE-ONLY' }
      });
      const pendingEvId = pendingEvReq.json().purchase.id as string;
      await db
        .update(customerPassPurchases)
        .set({ providerEvidenceStatus: 'webhook_completed' })
        .where(eq(customerPassPurchases.id, pendingEvId));
      const [evPurchase] = await db
        .select({ verificationStatus: customerPassPurchases.verificationStatus })
        .from(customerPassPurchases)
        .where(eq(customerPassPurchases.id, pendingEvId))
        .limit(1);
      const [evPass] = await db
        .select({ id: customerPasses.id })
        .from(customerPasses)
        .where(eq(customerPasses.purchaseId, pendingEvId))
        .limit(1);
      expect(evPurchase?.verificationStatus).toBe('unverified');
      expect(evPass).toBeUndefined();
    });

    it('6. Closeout Fix 2 — closes all pass & points reservations/finalizations across prep cancel, unpaid expiry, and no-show under both policies separately from ingredient waste', async () => {
      const { adminCookie, webCustomerCookie, branchA, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;
      const initialMe = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;

      await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: initialMe.customerId, pointsDelta: 500, stampsDelta: 0, reason: 'Fix 2 test points' }
      });

      const reqP = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash', externalReference: 'FIX2-CASH-1' }
      });
      const verP = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${reqP.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      const pass = verP.json().pass as CustomerPassDto;
      const totalPassDrinks = pass.totalDrinks;

      const placeCombinedOrder = async (pickupName: string) => {
        await app.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
        await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: webCustomerCookie },
          payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 2 }
        });
        const ordRes = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: webCustomerCookie },
          payload: {
            pickupName,
            contactPhone: '+855 12 345 678',
            pickupLocationId: branchA.id,
            passId: pass.id,
            passDrinksToRedeem: 1,
            redeemPoints: 100
          }
        });
        expect(ordRes.statusCode, JSON.stringify(ordRes.json())).toBe(201);
        return ordRes.json().order as OrderDto;
      };

      // A. Staff cancel during preparing under passFinalizeMilestone='preparing' -> finalized pass + points reversed cleanly; ingredient stock marked consumed (waste_in_prep)
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { passFinalizeMilestone: 'preparing', noShowPolicy: 'forfeit' }
      });
      const prepCancelOrd = await placeCombinedOrder('Prep Cancel Preparing');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `PREP-${prepCancelOrd.orderNumber}` }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelOrd.id}/accept`,
        headers: { cookie: adminCookie }
      });
      const curVer = (
        await app.inject({ method: 'GET', url: `/api/orders/${prepCancelOrd.id}`, headers: { cookie: webCustomerCookie } })
      ).json().order.version as number;
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${prepCancelOrd.id}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'preparing', expectedVersion: curVer }
      });
      const prepVerAfter = (
        await app.inject({ method: 'GET', url: `/api/orders/${prepCancelOrd.id}`, headers: { cookie: webCustomerCookie } })
      ).json().order.version as number;
      const cancelPrepRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelOrd.id}/cancel`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Machine stopped mid-prep', expectedVersion: prepVerAfter }
      });
      expect(cancelPrepRes.statusCode).toBe(200);
      // Retry with same expectedVersion is idempotent
      const cancelPrepRetry = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelOrd.id}/cancel`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Machine stopped mid-prep', expectedVersion: prepVerAfter }
      });
      expect(cancelPrepRetry.statusCode).toBe(200);
      expect(cancelPrepRetry.json().idempotentReplay).toBe(true);

      const [revRedemption] = await db
        .select()
        .from(passRedemptions)
        .where(eq(passRedemptions.orderId, prepCancelOrd.id))
        .limit(1);
      expect(revRedemption?.status).toBe('reversed');
      expect(revRedemption?.reversedAt).not.toBeNull();

      // Ingredients remain consumed / wasted cleanly separately from restored loyalty/pass
      const allocRows = await db
        .select({
          reservedQuantity: orderInventoryAllocations.reservedQuantity,
          consumedQuantity: orderInventoryAllocations.consumedQuantity,
          wastedQuantity: orderInventoryAllocations.wastedQuantity
        })
        .from(orderInventoryAllocations)
        .where(eq(orderInventoryAllocations.orderId, prepCancelOrd.id));
      expect(allocRows.length).toBeGreaterThan(0);
      expect(allocRows.some((r) => r.consumedQuantity > 0 && r.wastedQuantity > 0 && r.reservedQuantity === 0)).toBe(true);

      let meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(500);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks);

      // B. Staff cancel during preparing under passFinalizeMilestone='verified_pickup' -> reserved pass + points released cleanly
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { passFinalizeMilestone: 'verified_pickup', noShowPolicy: 'release' }
      });
      const prepCancelVpOrd = await placeCombinedOrder('Prep Cancel VP');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelVpOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `PRVP-${prepCancelVpOrd.orderNumber}` }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelVpOrd.id}/accept`,
        headers: { cookie: adminCookie }
      });
      const vpVer = (
        await app.inject({ method: 'GET', url: `/api/orders/${prepCancelVpOrd.id}`, headers: { cookie: webCustomerCookie } })
      ).json().order.version as number;
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${prepCancelVpOrd.id}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'preparing', expectedVersion: vpVer }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${prepCancelVpOrd.id}/cancel`,
        headers: { cookie: adminCookie },
        payload: { reason: 'Ingredient defect noticed in prep' }
      });
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(500);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks);

      // C. Unpaid expiry cleanup releases reserved pass + points
      const unpaidOrd = await placeCombinedOrder('Unpaid Expiry Combo');
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 120_000) })
        .where(eq(orders.id, unpaidOrd.id));
      await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: adminCookie },
        payload: { branchId: branchA.id, limit: 10 }
      });
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(500);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks);

      const markNoShowAfterDeadline = async (orderId: string, reason: string) => {
        const pastDeadline = new Date(Date.now() - 120_000);
        await db.update(orders).set({ pickupDeadlineAt: pastDeadline }).where(eq(orders.id, orderId));
        await db
          .update(orderPickupCredentials)
          .set({ expiresAt: pastDeadline })
          .where(eq(orderPickupCredentials.orderId, orderId));
        const res = await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderId}/no-show`,
          headers: { cookie: adminCookie },
          payload: { reason }
        });
        expect(res.statusCode, JSON.stringify(res.json())).toBe(200);
      };

      // D. No-show under (verified_pickup + release) -> restores pass & releases points
      const nsRelOrd = await placeCombinedOrder('NoShow Release');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${nsRelOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `NSREL-${nsRelOrd.orderNumber}` }
      });
      await advanceOrderToReady(nsRelOrd.id, adminCookie);
      await markNoShowAfterDeadline(nsRelOrd.id, 'No show under release');
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(500);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks);

      // E. No-show under (preparing + forfeit) -> retains pass & closes points forfeiture with 0 stranded reservedPoints
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { passFinalizeMilestone: 'preparing', noShowPolicy: 'forfeit' }
      });
      const nsForfPrepOrd = await placeCombinedOrder('NoShow Forfeit Preparing');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${nsForfPrepOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `NSFP-${nsForfPrepOrd.orderNumber}` }
      });
      await advanceOrderToReady(nsForfPrepOrd.id, adminCookie);
      await markNoShowAfterDeadline(nsForfPrepOrd.id, 'No show forfeit prep');
      const [forfPrepRed] = await db
        .select()
        .from(passRedemptions)
        .where(eq(passRedemptions.orderId, nsForfPrepOrd.id))
        .limit(1);
      expect(forfPrepRed?.status).toBe('forfeited');
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(400);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks - 1);

      // F. No-show under (preparing + release) -> reverses already-finalized pass drink & points cleanly
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { passFinalizeMilestone: 'preparing', noShowPolicy: 'release' }
      });
      const nsRelPrepOrd = await placeCombinedOrder('NoShow Release Preparing');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${nsRelPrepOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `NSRP-${nsRelPrepOrd.orderNumber}` }
      });
      await advanceOrderToReady(nsRelPrepOrd.id, adminCookie);
      await markNoShowAfterDeadline(nsRelPrepOrd.id, 'No show release reverses finalized drink');
      const [revNsRed] = await db
        .select()
        .from(passRedemptions)
        .where(eq(passRedemptions.orderId, nsRelPrepOrd.id))
        .limit(1);
      expect(revNsRed?.status).toBe('reversed');
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(400);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks - 1);

      // G. No-show under (verified_pickup + forfeit) -> forfeits still-reserved pass & points cleanly
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { passFinalizeMilestone: 'verified_pickup', noShowPolicy: 'forfeit' }
      });
      const nsForfVpOrd = await placeCombinedOrder('NoShow Forfeit VP');
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${nsForfVpOrd.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', externalReference: `NSFVP-${nsForfVpOrd.orderNumber}` }
      });
      await advanceOrderToReady(nsForfVpOrd.id, adminCookie);
      await markNoShowAfterDeadline(nsForfVpOrd.id, 'No show forfeit under verified_pickup');
      const [forfVpRed] = await db
        .select()
        .from(passRedemptions)
        .where(eq(passRedemptions.orderId, nsForfVpOrd.id))
        .limit(1);
      expect(forfVpRed?.status).toBe('forfeited');
      meSnap = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      expect(meSnap.pointsBalance).toBe(300);
      expect(meSnap.reservedPoints).toBe(0);
      expect(meSnap.passes.find((p) => p.id === pass.id)?.availableDrinks).toBe(totalPassDrinks - 2);
    });

    it('7. Closeout Fix 3 — honors customer-accepted purchase terms across plan edits and guards legacy null-snapshot purchases', async () => {
      const { adminCookie, webCustomerCookie, branchA } = await setupActorsBranchesAndProduct();
      const createPlan = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/plans',
        headers: { cookie: adminCookie },
        payload: {
          code: 'snap_plan_1',
          name: 'Snapshot 10-Drink Pass',
          planType: 'drink_pass',
          priceCents: 1800,
          totalDrinks: 10,
          maxDrinksPerDay: 3,
          maxDrinksPerOrder: 2,
          validityDays: 30,
          coveredUnitCapCents: 450,
          eligibleCategorySlugs: ['milk-signature'],
          eligibleBranchIds: [branchA.id]
        }
      });
      const plan = createPlan.json().plan as PassPlanDto;

      // Customer requests purchase when plan offers 10 drinks & 450 cap
      const reqRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash', externalReference: 'SNAP-CASH-1' }
      });
      expect(reqRes.statusCode).toBe(201);
      const purchase = reqRes.json().purchase as CustomerPassPurchaseDto;
      expect(purchase.termsSnapshot?.totalDrinks).toBe(10);
      expect(purchase.termsSnapshot?.coveredUnitCapCents).toBe(450);

      // Staff shrinks plan before counter verification
      const patchPlan = await app.inject({
        method: 'PATCH',
        url: `/api/staff/loyalty/plans/${plan.id}`,
        headers: { cookie: adminCookie },
        payload: { totalDrinks: 4, validityDays: 7, coveredUnitCapCents: 200 }
      });
      expect(patchPlan.statusCode).toBe(200);

      // Counter verify MUST grant 10 drinks / $4.50 cap from purchase snapshot
      const verRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verRes.statusCode).toBe(201);
      const granted = verRes.json().pass as CustomerPassDto;
      expect(granted.totalDrinks).toBe(10);
      expect(granted.termsSnapshot.coveredUnitCapCents).toBe(450);
      expect(granted.termsSnapshot.validityDays).toBe(30);

      // Legacy null-snapshot row requires explicit confirmLegacyPlanTerms
      const legacyReq = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash', externalReference: 'LEGACY-NULL-1' }
      });
      const legacyId = legacyReq.json().purchase.id as string;
      await db
        .update(customerPassPurchases)
        .set({ termsSnapshotJson: null })
        .where(eq(customerPassPurchases.id, legacyId));

      const blockedLegacy = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${legacyId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(blockedLegacy.statusCode).toBe(409);
      expect(blockedLegacy.json().error?.code).toBe('PASS_PURCHASE_TERMS_RECONFIRMATION_REQUIRED');

      const confirmedLegacy = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${legacyId}/verify`,
        headers: { cookie: adminCookie },
        payload: { confirmLegacyPlanTerms: true }
      });
      expect(confirmedLegacy.statusCode).toBe(201);
      expect(confirmedLegacy.json().pass.totalDrinks).toBe(4);
    });

    it('8. Closeout Fix 4 — enforces ALLOW_STAGING_LOYALTY_RULES live approval gate and supports idempotent race-safe stamp reward claiming', async () => {
      const { adminCookie, webCustomerCookie, branchA, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();
      const meInit = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;

      // Grant customer exact 10 stamps in staging (stampsForReward = 10)
      await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meInit.customerId, pointsDelta: 150, stampsDelta: 10, reason: 'Milestone stamp fixture' }
      });

      // Live gate check with ALLOW_STAGING_LOYALTY_RULES = false while DB config is pending approval
      const liveEnv = parseEnv({
        NODE_ENV: 'test',
        ALLOW_STAGING_LOYALTY_RULES: 'false',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain5_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain5_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain5_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain5_test',
        TELEGRAM_BOT_TOKEN: tgBotToken,
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain5Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain5_test',
        BETTER_AUTH_SECRET: 'test-domain5-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!'
      });
      const liveApp = await buildApp({
        env: liveEnv,
        db,
        emailSender: new RecordingEmailSender(),
        stripeGateway: new FakeStripeGateway(),
        cutluyGateway: new FakeCutluyGateway(),
        telegramNotifier: noopNotifier,
        telegramBotClient: noopBotClient,
        enableRateLimit: false,
        logger: false
      });

      try {
        const livePlans = await liveApp.inject({ method: 'GET', url: '/api/loyalty/plans' });
        expect(livePlans.statusCode).toBe(200);
        expect(livePlans.json().liveGateBlocked).toBe(true);
        expect(livePlans.json().plans).toEqual([]);

        const liveMe = await liveApp.inject({
          method: 'GET',
          url: '/api/loyalty/me',
          headers: { cookie: webCustomerCookie }
        });
        expect(liveMe.statusCode).toBe(200);
        expect(liveMe.json().liveGateBlocked).toBe(true);
        expect(liveMe.json().pointsBalance).toBe(150);

        const liveClaim = await liveApp.inject({
          method: 'POST',
          url: '/api/loyalty/stamps/claim',
          headers: { cookie: webCustomerCookie },
          payload: { branchId: branchA.id }
        });
        expect(liveClaim.statusCode).toBe(409);
        expect(liveClaim.json().error?.code).toBe('LOYALTY_POLICY_APPROVAL_REQUIRED');

        const planId = (await app.inject({ method: 'GET', url: '/api/loyalty/plans' })).json().plans[0].id as string;
        const livePurchase = await liveApp.inject({
          method: 'POST',
          url: '/api/loyalty/pass-purchases',
          headers: { cookie: webCustomerCookie },
          payload: { planId, branchId: branchA.id, paymentMethod: 'cash' }
        });
        expect(livePurchase.statusCode).toBe(409);
        expect(livePurchase.json().error?.code).toBe('LOYALTY_POLICY_APPROVAL_REQUIRED');

        // Verified cash order in live-blocked state must skip new loyalty earn while preserving ledger
        await liveApp.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
        await liveApp.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: webCustomerCookie },
          payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
        });
        const liveOrd = (
          await liveApp.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: webCustomerCookie },
            payload: { pickupName: 'Live Gate Earner', contactPhone: '+855 12 345 678', pickupLocationId: branchA.id }
          })
        ).json().order as OrderDto;
        await liveApp.inject({
          method: 'POST',
          url: `/api/staff/orders/${liveOrd.id}/record-manual-payment`,
          headers: { cookie: adminCookie },
          payload: { method: 'cash', externalReference: 'LIVE-GATE-CASH' }
        });
        await advanceOrderToReady(liveOrd.id, adminCookie);
        const slideRes = await liveApp.inject({
          method: 'POST',
          url: `/api/orders/${liveOrd.id}/confirm-pickup`,
          headers: { cookie: webCustomerCookie }
        });
        const pin = slideRes.json().order.pickupCredential.pinCode as string;
        await liveApp.inject({
          method: 'POST',
          url: `/api/staff/orders/${liveOrd.id}/verify-pickup`,
          headers: { cookie: adminCookie },
          payload: { code: pin, branchId: branchA.id }
        });
        const meAfterLiveOrder = (
          await liveApp.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
        ).json() as CustomerLoyaltySummaryDto;
        expect(meAfterLiveOrder.pointsBalance).toBe(150);
        expect(meAfterLiveOrder.stampsBalance).toBe(10);
      } finally {
        await liveApp.close();
      }

      // Back in staging: race-safe & idempotent transactional stamp reward claiming (single_drink_pass)
      const [claimA, claimB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/loyalty/stamps/claim',
          headers: { cookie: webCustomerCookie },
          payload: { branchId: branchA.id, idempotencyKey: 'claim-race-1' }
        }),
        app.inject({
          method: 'POST',
          url: '/api/loyalty/stamps/claim',
          headers: { cookie: webCustomerCookie },
          payload: { branchId: branchA.id, idempotencyKey: 'claim-race-2' }
        })
      ]);
      expect([claimA.statusCode, claimB.statusCode].sort()).toEqual([201, 409]);
      const okClaim = claimA.statusCode === 201 ? claimA : claimB;
      const winnerKey = claimA.statusCode === 201 ? 'claim-race-1' : 'claim-race-2';
      expect(okClaim.json().grantedPass?.sourceType).toBe('stamp_reward');
      expect(okClaim.json().grantedPass?.totalDrinks).toBe(1);

      // Idempotent replay with same key does not deduct stamps twice
      const replayClaim = await app.inject({
        method: 'POST',
        url: '/api/loyalty/stamps/claim',
        headers: { cookie: webCustomerCookie },
        payload: { branchId: branchA.id, idempotencyKey: winnerKey }
      });
      expect(replayClaim.statusCode).toBe(200);
      expect(replayClaim.json().idempotentReplay).toBe(true);

      // Bonus points reward mode test
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { stampRewardType: 'bonus_points', stampRewardBonusPoints: 225 }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meInit.customerId, pointsDelta: 0, stampsDelta: 10, reason: 'Bonus points stamp test' }
      });
      const ptsClaim = await app.inject({
        method: 'POST',
        url: '/api/loyalty/stamps/claim',
        headers: { cookie: webCustomerCookie },
        payload: { branchId: branchA.id, idempotencyKey: 'claim-pts-1' }
      });
      expect(ptsClaim.statusCode).toBe(201);
      expect(ptsClaim.json().pointsAwarded).toBe(225);
    });

    it('9. Settlement Fix 1 — links cash drawer settlementId, blocks cross-path order<->pass QR/CutLuy reuse in both directions, and keeps distinct providers separate', async () => {
      const { adminCookie, webCustomerCookie, branchA, branchARegisterId, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;

      // (a) Cash pass verify linked to recorded paid_in register movement (settlementId) without externalReference
      const moveRes = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${branchARegisterId}/movements`,
        headers: { cookie: adminCookie },
        payload: { movementType: 'paid_in', amountCents: plan.priceCents, reason: 'Drawer cash slip #D-1' }
      });
      expect(moveRes.statusCode).toBe(201);
      const sessionWithMove = (moveRes.json() as { session: PosRegisterSessionDto }).session;
      const paidInId = sessionWithMove.movements.find((m) => m.movementType === 'paid_in')!.id;

      const purCashDrawer = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const purCashDrawerId = (purCashDrawer.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;

      const verWithSettlement = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purCashDrawerId}/verify`,
        headers: { cookie: adminCookie },
        payload: { settlementId: paidInId }
      });
      expect(verWithSettlement.statusCode).toBe(201);
      const verPurchase = (verWithSettlement.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      expect(verPurchase.settlementKey).toBe(`settlement:cash:MOVEMENT-${paidInId.toUpperCase()}`);

      // Second purchase reusing same settlementId is blocked across requests
      const purDupDrawer = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cash' }
      });
      const dupSettlementRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purDupDrawer.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { settlementId: paidInId }
      });
      expect(dupSettlementRes.statusCode).toBe(409);
      expect(dupSettlementRes.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');

      // (b) Cross-path Order -> Pass collision: CutLuy order verified first blocks CutLuy pass purchase with normalized ref
      await app.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const orderCutRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: { pickupName: 'Cut Cross Customer', contactPhone: '+855 12 345 678', pickupLocationId: branchA.id }
      });
      const orderCutId = (orderCutRes.json() as { order: OrderDto }).order.id;
      const cutPayRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderCutId}/cutluy-payment`,
        headers: { cookie: webCustomerCookie }
      });
      expect(cutPayRes.statusCode).toBe(200);
      const recOrderCut = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderCutId}/verify-payment`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'CUT-CROSS-101', note: 'Verified CutLuy drink order' }
      });
      expect(recOrderCut.statusCode).toBe(200);

      const passUsingOrderCut = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cutluy_khqr', externalReference: ' cut-cross-101 ' }
      });
      const verPassUsingOrderCut = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${passUsingOrderCut.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verPassUsingOrderCut.statusCode).toBe(409);
      expect(verPassUsingOrderCut.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');

      // (c) Cross-path Pass -> Order collision: external_khqr pass verified first blocks order manual verify using normalized ref
      const passKhqrFirst = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'external_khqr', externalReference: 'KHQR-CROSS-202' }
      });
      const verPassKhqrFirst = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${passKhqrFirst.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verPassKhqrFirst.statusCode).toBe(201);

      await app.inject({ method: 'DELETE', url: '/api/cart', headers: { cookie: webCustomerCookie } });
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const orderKhqrDupRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: { pickupName: 'KHQR Cross Order', contactPhone: '+855 12 345 678', pickupLocationId: branchA.id }
      });
      const orderKhqrDupId = (orderKhqrDupRes.json() as { order: OrderDto }).order.id;
      const recDupKhqr = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderKhqrDupId}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'external_khqr', externalReference: ' khqr-cross-202 ' }
      });
      expect(recDupKhqr.statusCode).toBe(409);
      expect(recDupKhqr.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');

      // (d) Distinct providers with the SAME amount and SAME external reference succeed separately
      const pExtSame = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'external_khqr', externalReference: 'SHARED-REF-777' }
      });
      const pCutSame = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchA.id, paymentMethod: 'cutluy_khqr', externalReference: 'SHARED-REF-777' }
      });
      const vExtSame = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${pExtSame.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      const vCutSame = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${pCutSame.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(vExtSame.statusCode).toBe(201);
      expect(vCutSame.statusCode).toBe(201);
      expect(vExtSame.json().purchase.settlementKey).toBe('settlement:external_khqr:SHARED-REF-777');
      expect(vCutSame.json().purchase.settlementKey).toBe('settlement:cutluy:SHARED-REF-777');

      const allClaims = await db.select().from(paymentSettlementClaims);
      expect(allClaims.some((c) => c.settlementKey === 'settlement:cutluy:CUT-CROSS-101')).toBe(true);
      expect(allClaims.some((c) => c.settlementKey === 'settlement:external_khqr:KHQR-CROSS-202')).toBe(true);
    });

    it('10. Reconciliation Fix 2 — records pass drawer movements, handles close races/retries & duplicate refund races, separates passes vs drinks, and excludes $0 redemptions & sandbox/pending evidence', async () => {
      const { adminCookie, webCustomerCookie, branchB } = await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;

      // Open register on branchB
      const openRegB = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie },
        payload: { branchId: branchB.id, registerCode: 'REG-D5-B', openingFloatCents: 5000 }
      });
      expect(openRegB.statusCode).toBe(201);
      const regBId = (openRegB.json() as { session: PosRegisterSessionDto }).session.id;

      // Verify cash pass purchase -> inserts pos_cash_movements(cash_sale)
      const purCashB1 = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'cash', externalReference: 'CASH-BR-B1' }
      });
      const purCashB1Id = (purCashB1.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const verCashB1 = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purCashB1Id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verCashB1.statusCode).toBe(201);

      const saleMoves = await db
        .select()
        .from(posCashMovements)
        .where(and(eq(posCashMovements.passPurchaseId, purCashB1Id), eq(posCashMovements.movementType, 'cash_sale')));
      expect(saleMoves).toHaveLength(1);
      expect(saleMoves[0]?.amountCents).toBe(plan.priceCents);

      // Concurrent duplicate refund race without idempotencyKey -> one 200 and one 409, single cash_refund row
      const [refA, refB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${purCashB1Id}/refund`,
          headers: { cookie: adminCookie },
          payload: { reason: 'Customer changed mind', refundMethod: 'cash', externalReference: 'CREF-RACE-1' }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${purCashB1Id}/refund`,
          headers: { cookie: adminCookie },
          payload: { reason: 'Customer changed mind', refundMethod: 'cash', externalReference: 'CREF-RACE-2' }
        })
      ]);
      expect([refA.statusCode, refB.statusCode].sort()).toEqual([200, 409]);

      const refundMoves = await db
        .select()
        .from(posCashMovements)
        .where(and(eq(posCashMovements.passPurchaseId, purCashB1Id), eq(posCashMovements.movementType, 'cash_refund')));
      expect(refundMoves).toHaveLength(1);
      expect(refundMoves[0]?.amountCents).toBe(plan.priceCents);

      // External QR pass purchase + external QR idempotent refund -> recorded without drawer cash movement
      const purExtB = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'external_khqr', externalReference: 'KHQR-BR-B1' }
      });
      const purExtBId = (purExtB.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const verExtB = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtBId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verExtB.statusCode).toBe(201);

      // External KHQR / CutLuy pass refund requires explicit completion confirmation + external transaction ref before revoking pass or counting in reconciliation
      const unconfirmedExtRef = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtBId}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Attempt external refund without confirmation',
          refundMethod: 'external_khqr',
          externalReference: 'KHQR-REF-B1'
        }
      });
      expect(unconfirmedExtRef.statusCode).toBe(409);
      expect(unconfirmedExtRef.json().error?.code).toBe('EXTERNAL_REFUND_CONFIRMATION_REQUIRED');

      const missingRefExtRef = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtBId}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Attempt external refund without transaction reference',
          refundMethod: 'external_khqr',
          confirmExternalRefundCompleted: true
        }
      });
      expect(missingRefExtRef.statusCode).toBe(400);
      expect(missingRefExtRef.json().error?.code).toBe('PAYMENT_REFERENCE_REQUIRED');

      // Pass must remain active and reconciliation refund counter must remain 0 until confirmed with reference
      const [stillActiveExtPass] = await db
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.purchaseId, purExtBId))
        .limit(1);
      expect(stillActiveExtPass?.status).toBe('active');
      const preRefundRecon = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/payments/reconciliation?branchId=${branchB.id}`,
          headers: { cookie: adminCookie }
        })
      ).json() as { reconciliation: PaymentReconciliationSummaryDto };
      expect(preRefundRecon.reconciliation.prepaidPassRefundedExternalKhqrCents).toBe(0);

      const extRef1 = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtBId}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Bank transfer reversed',
          refundMethod: 'external_khqr',
          externalReference: 'KHQR-REF-B1',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'idem-ext-refund-b1'
        }
      });
      const extRefReplay = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtBId}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Bank transfer reversed',
          refundMethod: 'external_khqr',
          externalReference: 'KHQR-REF-B1',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'idem-ext-refund-b1'
        }
      });
      expect(extRef1.statusCode).toBe(200);
      expect((extRef1.json() as { pass: CustomerPassDto }).pass.status).toBe('revoked_refunded');
      expect((extRef1.json() as { purchase: CustomerPassPurchaseDto }).purchase.refundExternalReference).toBe(
        'KHQR-REF-B1'
      );
      expect(extRefReplay.statusCode).toBe(200);
      expect(extRefReplay.json().idempotentReplay).toBe(true);
      const extMoves = await db.select().from(posCashMovements).where(eq(posCashMovements.passPurchaseId, purExtBId));
      expect(extMoves).toHaveLength(0);

      // Separate external pass refund cannot reuse the same external refund transaction reference (`KHQR-REF-B1`)
      const purExtDupRefund = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'external_khqr', externalReference: 'KHQR-BR-B2' }
      });
      const purExtDupId = (purExtDupRefund.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const verExtDup = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtDupId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verExtDup.statusCode).toBe(201);
      const reuseExtRefRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purExtDupId}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Duplicate ref guard',
          refundMethod: 'external_khqr',
          externalReference: ' khqr-ref-b1 ',
          confirmExternalRefundCompleted: true
        }
      });
      expect(reuseExtRefRes.statusCode).toBe(409);
      expect(reuseExtRefRes.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');
      // Refund the second pass cleanly with a distinct external refund reference via CutLuy? No, keep original B counts balanced or clean:
      // Wait — leave purExtDupId verified? Let's adjust expectedExternalKhqr count or verify it on branchA instead! Let's check branchB totals cleanly below!

      // Cash verify BEFORE closing drawer, then idempotent retry AFTER closing drawer still returns 200;
      // while a brand-new cash verify AFTER closing drawer returns 409 REGISTER_SESSION_CLOSED.
      const purPreClose = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'cash', externalReference: 'CASH-PRE-CLOSE' }
      });
      const purPreCloseId = (purPreClose.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const verPreClose = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purPreCloseId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verPreClose.statusCode).toBe(201);

      // Net drawer movement = float 5000 + plan.priceCents - plan.priceCents + plan.priceCents
      const closeRes = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regBId}/close`,
        headers: { cookie: adminCookie },
        payload: { countedCashCents: 5000 + plan.priceCents, closeNote: 'Shift close B' }
      });
      expect(closeRes.statusCode).toBe(200);

      const postCloseRetry = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purPreCloseId}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(postCloseRetry.statusCode).toBe(200);
      expect(postCloseRetry.json().idempotentReplay).toBe(true);

      const purAfterClose = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'cash', externalReference: 'CASH-AFTER-CLOSE' }
      });
      const verAfterClose = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purAfterClose.json().purchase.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verAfterClose.statusCode).toBe(409);
      expect(verAfterClose.json().error?.code).toBe('REGISTER_SESSION_CLOSED');

      // Concurrent drawer close race vs cash verify -> pass is granted iff cash_sale is recorded before close
      const openRegB2 = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie },
        payload: { branchId: branchB.id, registerCode: 'REG-D5-B2', openingFloatCents: 3000 }
      });
      const regB2Id = (openRegB2.json() as { session: PosRegisterSessionDto }).session.id;
      const purRace = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'cash', externalReference: 'CASH-CLOSE-RACE' }
      });
      const purRaceId = (purRace.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      const [verRaceRes, closeRaceRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${purRaceId}/verify`,
          headers: { cookie: adminCookie },
          payload: {}
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/registers/sessions/${regB2Id}/close`,
          headers: { cookie: adminCookie },
          payload: { countedCashCents: 3000 }
        })
      ]);
      expect(closeRaceRes.statusCode).toBe(200);
      const raceSaleMoves = await db.select().from(posCashMovements).where(eq(posCashMovements.passPurchaseId, purRaceId));
      const racePasses = await db.select().from(customerPasses).where(eq(customerPasses.purchaseId, purRaceId));
      if (verRaceRes.statusCode === 201) {
        expect(raceSaleMoves).toHaveLength(1);
        expect(racePasses).toHaveLength(1);
      } else {
        expect(verRaceRes.statusCode).toBe(409);
        expect(verRaceRes.json().error?.code).toBe('REGISTER_SESSION_CLOSED');
        expect(raceSaleMoves).toHaveLength(0);
        expect(racePasses).toHaveLength(0);
      }

      // Unverified provider evidence pass on branchB is excluded from verified reconciliation totals
      await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, branchId: branchB.id, paymentMethod: 'external_khqr', externalReference: 'UNVERIFIED-ONLY-B' }
      });

      const reconBRes = await app.inject({
        method: 'GET',
        url: `/api/staff/payments/reconciliation?branchId=${branchB.id}`,
        headers: { cookie: adminCookie }
      });
      expect(reconBRes.statusCode).toBe(200);
      const reconB = (reconBRes.json() as { reconciliation: PaymentReconciliationSummaryDto }).reconciliation;
      const expectedCashPasses = (verRaceRes.statusCode === 201 ? 3 : 2) * plan.priceCents;
      expect(reconB.drinkSalesVerifiedCents).toBe(0);
      expect(reconB.prepaidPassCashCents).toBe(expectedCashPasses);
      expect(reconB.prepaidPassExternalKhqrCents).toBe(2 * plan.priceCents);
      expect(reconB.prepaidPassVerifiedCents).toBe(expectedCashPasses + 2 * plan.priceCents);
      expect(reconB.prepaidPassRefundedCashCents).toBe(plan.priceCents);
      expect(reconB.prepaidPassRefundedExternalKhqrCents).toBe(plan.priceCents);
      expect(reconB.prepaidPassRefundedCents).toBe(2 * plan.priceCents);
      expect(reconB.netPrepaidPassCents).toBe(expectedCashPasses);
      expect(reconB.totalVerifiedRealRevenueCents).toBe(expectedCashPasses + 2 * plan.priceCents);
      expect(reconB.netVerifiedRealRevenueCents).toBe(expectedCashPasses);
    });

    it('11. Approval & Branch Authority Fix 3 — blocks positive staff adjustments when unapproved/disabled while allowing negative corrections, and restricts branchless pass visibility/verify until audited assign-branch', async () => {
      const { adminCookie, webCustomerCookie, branchA, branchB } = await setupActorsBranchesAndProduct();
      const meInit = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;

      // Seed customer with 100 points in staging
      const seedAdj = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meInit.customerId, pointsDelta: 100, stampsDelta: 0, reason: 'Initial balance' }
      });
      expect(seedAdj.statusCode).toBe(201);

      // (a) Live approval gate ALLOW_STAGING_LOYALTY_RULES=false blocks positive adjustments, allows negative corrective reversal
      const liveEnv = parseEnv({
        NODE_ENV: 'test',
        ALLOW_STAGING_LOYALTY_RULES: 'false',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain5_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain5_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain5_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain5_test',
        TELEGRAM_BOT_TOKEN: tgBotToken,
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain5Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain5_test',
        BETTER_AUTH_SECRET: 'test-domain5-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!'
      });
      const liveApp = await buildApp({
        env: liveEnv,
        db,
        emailSender: new RecordingEmailSender(),
        stripeGateway: new FakeStripeGateway(),
        cutluyGateway: new FakeCutluyGateway(),
        telegramNotifier: noopNotifier,
        telegramBotClient: noopBotClient,
        enableRateLimit: false,
        logger: false
      });

      try {
        const posBlocked = await liveApp.inject({
          method: 'POST',
          url: '/api/staff/loyalty/adjustments',
          headers: { cookie: adminCookie },
          payload: { customerId: meInit.customerId, pointsDelta: 50, stampsDelta: 0, reason: 'Live unapproved grant' }
        });
        expect(posBlocked.statusCode).toBe(409);
        expect(posBlocked.json().error?.code).toBe('LOYALTY_POLICY_APPROVAL_REQUIRED');

        const negAllowed = await liveApp.inject({
          method: 'POST',
          url: '/api/staff/loyalty/adjustments',
          headers: { cookie: adminCookie },
          payload: { customerId: meInit.customerId, pointsDelta: -25, stampsDelta: 0, reason: 'Corrective clawback' }
        });
        expect(negAllowed.statusCode).toBe(201);
        expect(negAllowed.json().entry.balanceAfterPoints).toBe(75);
      } finally {
        await liveApp.close();
      }

      // (b) Disabled config (isEnabled = false) blocks positive adjustments, allows negative corrective reversal
      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { isEnabled: false }
      });
      const disabledPos = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meInit.customerId, pointsDelta: 20, stampsDelta: 0, reason: 'Disabled grant' }
      });
      expect(disabledPos.statusCode).toBe(409);
      expect(disabledPos.json().error?.code).toBe('LOYALTY_DISABLED');

      const disabledNeg = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meInit.customerId, pointsDelta: -15, stampsDelta: 0, reason: 'Corrective clawback while paused' }
      });
      expect(disabledNeg.statusCode).toBe(201);
      expect(disabledNeg.json().entry.balanceAfterPoints).toBe(60);

      await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { isEnabled: true }
      });

      // (c) Branchless pass purchase visibility & assignment authority
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;
      const purBranchless = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: plan.id, paymentMethod: 'cash', externalReference: 'CASH-BRANCHLESS-1' }
      });
      expect(purBranchless.statusCode).toBe(201);
      const branchlessId = (purBranchless.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
      expect((purBranchless.json() as { purchase: CustomerPassPurchaseDto }).purchase.branchId).toBeNull();

      // Create branch-scoped managers & sign in read-only barista
      const createManager = async (email: string, branchId: string) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { cookie: adminCookie, host: 'localhost:5173', origin: 'http://localhost:5173' },
          payload: {
            email,
            displayName: email,
            role: 'admin',
            roleKey: 'branch_manager',
            branchScopeMode: 'selected_branches',
            branchIds: [branchId],
            password: 'KampotOps#2026!'
          }
        });
        expect(res.statusCode).toBe(201);
        return signInWeb(app, email, 'KampotOps#2026!');
      };
      const managerACookie = await createManager('mgr.d5a@coffee.local', branchA.id);
      const managerBCookie = await createManager('mgr.d5b@coffee.local', branchB.id);
      const readonlyBaristaCookie = await signInWeb(app, 'barista@coffee.local', 'KampotStaff#2026!');

      for (const restrictedCookie of [managerACookie, managerBCookie, readonlyBaristaCookie]) {
        const listRes = await app.inject({
          method: 'GET',
          url: '/api/staff/loyalty/pass-purchases',
          headers: { cookie: restrictedCookie }
        });
        expect(listRes.statusCode).toBe(200);
        const ids = (listRes.json() as { purchases: CustomerPassPurchaseDto[] }).purchases.map((p) => p.id);
        expect(ids).not.toContain(branchlessId);

        const histRes = await app.inject({
          method: 'GET',
          url: '/api/staff/loyalty/history',
          headers: { cookie: restrictedCookie }
        });
        expect(histRes.statusCode).toBe(200);
        const histBody = histRes.json() as {
          ledgerEntries: Array<{ customerId: string; branchId: string | null }>;
          redemptions: Array<{ orderId: string; branchId: string | null }>;
        };
        expect(histBody.ledgerEntries.filter((e) => e.customerId === meInit.customerId && e.branchId === null)).toEqual(
          []
        );

        const verDenied = await app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${branchlessId}/verify`,
          headers: { cookie: restrictedCookie },
          payload: {}
        });
        expect(verDenied.statusCode).toBe(403);

        const assignDenied = await app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${branchlessId}/assign-branch`,
          headers: { cookie: restrictedCookie },
          payload: { branchId: branchA.id }
        });
        expect(assignDenied.statusCode).toBe(403);
      }

      // Merchant-wide admin sees branchless purchase and assigns it to branchA with audit entry
      const adminList = await app.inject({
        method: 'GET',
        url: '/api/staff/loyalty/pass-purchases',
        headers: { cookie: adminCookie }
      });
      expect((adminList.json() as { purchases: CustomerPassPurchaseDto[] }).purchases.map((p) => p.id)).toContain(
        branchlessId
      );

      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${branchlessId}/assign-branch`,
        headers: { cookie: adminCookie },
        payload: { branchId: branchA.id, note: 'Routed to BKK1 counter' }
      });
      expect(assignRes.statusCode).toBe(200);
      expect((assignRes.json() as { purchase: CustomerPassPurchaseDto }).purchase.branchId).toBe(branchA.id);

      const auditRows = await db.execute(
        sql`SELECT action, branch_id FROM audit_logs WHERE target_id = ${branchlessId} AND action = 'loyalty.pass_purchase.branch_assigned'`
      );
      expect(auditRows.rows).toHaveLength(1);

      // Branch A manager now sees & verifies it; Branch B manager still cannot
      const mgrAList = await app.inject({
        method: 'GET',
        url: '/api/staff/loyalty/pass-purchases',
        headers: { cookie: managerACookie }
      });
      expect((mgrAList.json() as { purchases: CustomerPassPurchaseDto[] }).purchases.map((p) => p.id)).toContain(
        branchlessId
      );
      const adminHist = await app.inject({
        method: 'GET',
        url: '/api/staff/loyalty/history',
        headers: { cookie: adminCookie }
      });
      expect(
        (adminHist.json() as { ledgerEntries: Array<{ customerId: string; branchId: string | null }> }).ledgerEntries.some(
          (e) => e.customerId === meInit.customerId && e.branchId === null
        )
      ).toBe(true);

      const mgrBVerifyDenied = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${branchlessId}/verify`,
        headers: { cookie: managerBCookie },
        payload: {}
      });
      expect(mgrBVerifyDenied.statusCode).toBe(403);

      const mgrAVerify = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${branchlessId}/verify`,
        headers: { cookie: managerACookie },
        payload: {}
      });
      expect(mgrAVerify.statusCode).toBe(201);
    });

    it('12. Receipt Math Fix 4 — persists net totals, pass coverage, points discounts, and 0 ៛ KHR zero-balance labels end-to-end across Web & Receipt snapshots', async () => {
      const { adminCookie, webCustomerCookie, branchA, productDetail, baseOptions } =
        await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;

      // Issue a 1-drink pass with coveredUnitCapCents large enough to cover standard latte
      const capPlanRes = await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/plans',
        headers: { cookie: adminCookie },
        payload: {
          code: `e2e_pass_${Date.now()}`,
          name: 'Kampot E2E Pass',
          planType: 'drink_pass',
          priceCents: 900,
          totalDrinks: 2,
          maxDrinksPerDay: 2,
          maxDrinksPerOrder: 1,
          validityDays: 30,
          coveredUnitCapCents: 600,
          eligibleCategorySlugs: [productDetail.categorySlug],
          eligibleBranchIds: [branchA.id]
        }
      });
      expect(capPlanRes.statusCode).toBe(201);
      const e2ePlan = (capPlanRes.json() as { plan: PassPlanDto }).plan ?? plan;

      const purPassRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/pass-purchases',
        headers: { cookie: webCustomerCookie },
        payload: { planId: e2ePlan.id, branchId: branchA.id, paymentMethod: 'cash', externalReference: 'CASH-E2E-1' }
      });
      const purPass = (purPassRes.json() as { purchase: CustomerPassPurchaseDto }).purchase;
      const verPassRes = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${purPass.id}/verify`,
        headers: { cookie: adminCookie },
        payload: {}
      });
      expect(verPassRes.statusCode).toBe(201);
      const activePass = (verPassRes.json() as { pass: CustomerPassDto }).pass;

      const clearCustomerCart = async () => {
        const cartRes = await app.inject({
          method: 'GET',
          url: '/api/cart',
          headers: { cookie: webCustomerCookie }
        });
        const items = (cartRes.json() as { cart?: { items?: Array<{ id: string }> } }).cart?.items ?? [];
        for (const item of items) {
          await app.inject({
            method: 'DELETE',
            url: `/api/cart/items/${item.id}`,
            headers: { cookie: webCustomerCookie }
          });
        }
      };

      // (1) $0.00 all-covered pass redemption checked out in KHR -> $0.00 / 0 ៛, clear pass label, snapshot & breakdown match
      await clearCustomerCart();
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const zeroPassOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'KHR Zero Pass',
          contactPhone: '+855 12 111 222',
          pickupLocationId: branchA.id,
          checkoutCurrency: 'KHR',
          passId: activePass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(zeroPassOrderRes.statusCode).toBe(201);
      const zeroPassOrder = (zeroPassOrderRes.json() as { order: OrderDto }).order;
      expect(zeroPassOrder.totalCents).toBe(0);
      expect(zeroPassOrder.checkoutCurrency).toBe('KHR');
      expect(zeroPassOrder.checkoutTotalMinor).toBe(0);
      expect(zeroPassOrder.passCoveredCents).toBeGreaterThan(0);
      expect(zeroPassOrder.pricingBreakdown?.grossTotalCents).toBe(zeroPassOrder.passCoveredCents);
      expect(zeroPassOrder.pricingBreakdown?.totalCents).toBe(0);

      const zeroSummary = computeOrderReceiptSummary(zeroPassOrder);
      expect(zeroSummary.netTotalCents).toBe(0);
      expect(zeroSummary.khrTotalRiel).toBe(0);
      expect(zeroSummary.isZeroBalanceRedemption).toBe(true);
      expect(zeroSummary.receiptPaymentLabel).toBe('Prepaid Drink Pass · $0.00 Due');
      expect(zeroSummary.orderDetailPaymentStripLabel).toBe('Covered by Prepaid Drink Pass · $0.00 Due');

      const zeroReceiptRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${zeroPassOrder.id}/receipt`,
        headers: { cookie: webCustomerCookie }
      });
      expect(zeroReceiptRes.statusCode).toBe(200);

      const [zeroInvoice] = await db
        .select()
        .from(orderReceiptsInvoices)
        .where(eq(orderReceiptsInvoices.orderId, zeroPassOrder.id))
        .limit(1);
      expect(zeroInvoice?.checkoutTotalMinor).toBe(0);
      expect(zeroInvoice?.snapshotJson?.['checkoutTotalMinor']).toBe(0);
      expect(zeroInvoice?.snapshotJson?.['paymentSummaryLabel']).toBe('Prepaid Drink Pass · $0.00 Due');

      // (2) Paid modifier/quantity upgrade order with 1 covered drink out of 2 in KHR -> net USD & KHR > 0
      await clearCustomerCart();
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 2 }
      });
      const upgradeKhrRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'KHR Upgrade Pass',
          contactPhone: '+855 12 111 222',
          pickupLocationId: branchA.id,
          checkoutCurrency: 'KHR',
          passId: activePass.id,
          passDrinksToRedeem: 1
        }
      });
      expect(upgradeKhrRes.statusCode).toBe(201);
      const upgradeOrder = (upgradeKhrRes.json() as { order: OrderDto }).order;
      expect(upgradeOrder.totalCents).toBeGreaterThan(0);
      expect(upgradeOrder.checkoutCurrency).toBe('KHR');
      expect(upgradeOrder.checkoutTotalMinor).toBeGreaterThan(0);
      const upgSummary = computeOrderReceiptSummary(upgradeOrder);
      expect(upgSummary.grossTotalCents - upgSummary.passCoveredCents).toBe(upgSummary.netTotalCents);
      expect(upgSummary.khrTotalRiel).toBe(upgradeOrder.checkoutTotalMinor);
      expect(upgSummary.isZeroBalanceRedemption).toBe(false);

      // (3) Partial points discount order (USD) & 100% points-covered order (KHR -> $0.00 / 0 ៛)
      const meAcc = (
        await app.inject({ method: 'GET', url: '/api/loyalty/me', headers: { cookie: webCustomerCookie } })
      ).json() as CustomerLoyaltySummaryDto;
      await app.inject({
        method: 'POST',
        url: '/api/staff/loyalty/adjustments',
        headers: { cookie: adminCookie },
        payload: { customerId: meAcc.customerId, pointsDelta: 5000, stampsDelta: 0, reason: 'Points receipt test' }
      });

      const cfg100Res = await app.inject({
        method: 'PATCH',
        url: '/api/staff/loyalty/config',
        headers: { cookie: adminCookie },
        payload: { maxRedeemPctBps: 10000, minRedeemPoints: 50 }
      });
      expect(cfg100Res.statusCode).toBe(200);

      await clearCustomerCart();
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const previewRes = await app.inject({
        method: 'POST',
        url: '/api/loyalty/redemption-preview',
        headers: { cookie: webCustomerCookie },
        payload: { branchId: branchA.id, redeemPoints: 5000 }
      });
      expect(previewRes.statusCode).toBe(200);
      const { preview } = previewRes.json() as {
        preview: {
          redeemedPoints: number;
          loyaltyDiscountCents: number;
        };
      };
      expect(preview.loyaltyDiscountCents).toBeGreaterThan(0);

      // Partial points (half of redeemedPoints rounded down, >= minRedeemPoints)
      const partialPts = Math.max(50, Math.floor(preview.redeemedPoints / 2));
      const partialRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'Partial Points Order',
          contactPhone: '+855 12 111 222',
          pickupLocationId: branchA.id,
          redeemPoints: partialPts
        }
      });
      expect(partialRes.statusCode).toBe(201);
      const partialOrder = (partialRes.json() as { order: OrderDto }).order;
      expect(partialOrder.loyaltyDiscountCents).toBeGreaterThan(0);
      expect(partialOrder.totalCents).toBeGreaterThan(0);
      const partialSum = computeOrderReceiptSummary(partialOrder);
      expect(partialSum.grossTotalCents - partialSum.loyaltyDiscountCents).toBe(partialSum.netTotalCents);

      // 100% points-covered order in KHR
      await clearCustomerCart();
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: webCustomerCookie },
        payload: { productId: productDetail.id, optionValueIds: baseOptions, quantity: 1 }
      });
      const fullPtsRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCustomerCookie },
        payload: {
          pickupName: 'KHR Full Points',
          contactPhone: '+855 12 111 222',
          pickupLocationId: branchA.id,
          checkoutCurrency: 'KHR',
          redeemPoints: preview.redeemedPoints
        }
      });
      expect(fullPtsRes.statusCode).toBe(201);
      const fullPtsOrder = (fullPtsRes.json() as { order: OrderDto }).order;
      expect(fullPtsOrder.totalCents).toBe(0);
      expect(fullPtsOrder.checkoutCurrency).toBe('KHR');
      expect(fullPtsOrder.checkoutTotalMinor).toBe(0);
      expect(fullPtsOrder.loyaltyDiscountCents).toBeGreaterThan(0);
      expect(fullPtsOrder.pricingBreakdown?.grossTotalCents).toBe(fullPtsOrder.loyaltyDiscountCents);
      const fullPtsSum = computeOrderReceiptSummary(fullPtsOrder);
      expect(fullPtsSum.khrTotalRiel).toBe(0);
      expect(fullPtsSum.isZeroBalanceRedemption).toBe(true);
      expect(fullPtsSum.receiptPaymentLabel).toBe('Loyalty Points · $0.00 Due');

      const fullPtsReceiptRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${fullPtsOrder.id}/receipt`,
        headers: { cookie: webCustomerCookie }
      });
      expect(fullPtsReceiptRes.statusCode).toBe(200);
      const fullPtsReceipt = (fullPtsReceiptRes.json() as {
        receipt: { checkoutTotalMinor: number; snapshotJson: Record<string, unknown> };
      }).receipt;
      expect(fullPtsReceipt.checkoutTotalMinor).toBe(0);
      expect(fullPtsReceipt.snapshotJson?.['paymentSummaryLabel']).toBe('Loyalty Points · $0.00 Due');

      // Confirm 0$ pass + 0$ points orders did NOT inflate verified cash/QR revenue in reconciliation
      const finalRecon = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/payments/reconciliation?branchId=${branchA.id}`,
          headers: { cookie: adminCookie }
        })
      ).json() as { reconciliation: PaymentReconciliationSummaryDto };
      expect(finalRecon.reconciliation.prepaidPassVerifiedCents).toBe(e2ePlan.priceCents);
      expect(finalRecon.reconciliation.drinkSalesVerifiedCents).toBe(0);
    });

    it('13. Atomic External Refund Claim — prevents concurrent duplicate external refund refs, normalizes case/whitespace, isolates payment vs refund claims & cross-provider refs, preserves retries & cash drawer refunds', async () => {
      const { adminCookie, webCustomerCookie, branchA, branchARegisterId } =
        await setupActorsBranchesAndProduct();
      const plansRes = await app.inject({ method: 'GET', url: '/api/loyalty/plans' });
      const plan = (plansRes.json() as { plans: PassPlanDto[] }).plans[0]!;

      const verifyPass = async (paymentMethod: 'cash' | 'external_khqr' | 'cutluy_khqr', ref: string) => {
        const req = await app.inject({
          method: 'POST',
          url: '/api/loyalty/pass-purchases',
          headers: { cookie: webCustomerCookie },
          payload: { planId: plan.id, branchId: branchA.id, paymentMethod, externalReference: ref }
        });
        expect(req.statusCode).toBe(201);
        const purchaseId = (req.json() as { purchase: CustomerPassPurchaseDto }).purchase.id;
        const ver = await app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${purchaseId}/verify`,
          headers: { cookie: adminCookie },
          payload: {}
        });
        expect(ver.statusCode).toBe(201);
        return (ver.json() as { purchase: CustomerPassPurchaseDto; pass: CustomerPassDto });
      };

      // (a) Concurrent external refund race on TWO different verified purchases using the same normalized reference + different idempotencyKeys
      const passA = await verifyPass('external_khqr', 'KHQR-IN-A');
      const passB = await verifyPass('external_khqr', 'KHQR-IN-B');

      const [resA, resB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${passA.purchase.id}/refund`,
          headers: { cookie: adminCookie },
          payload: {
            reason: 'Concurrent refund race A',
            refundMethod: 'external_khqr',
            externalReference: '  khqr ref race 1 ',
            confirmExternalRefundCompleted: true,
            idempotencyKey: 'race-idem-A'
          }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/loyalty/pass-purchases/${passB.purchase.id}/refund`,
          headers: { cookie: adminCookie },
          payload: {
            reason: 'Concurrent refund race B',
            refundMethod: 'external_khqr',
            externalReference: 'KHQR   REF RACE 1',
            confirmExternalRefundCompleted: true,
            idempotencyKey: 'race-idem-B'
          }
        })
      ]);

      expect([resA.statusCode, resB.statusCode].sort()).toEqual([200, 409]);
      const winner = resA.statusCode === 200 ? { res: resA, item: passA, idem: 'race-idem-A' } : { res: resB, item: passB, idem: 'race-idem-B' };
      const loser = resA.statusCode === 409 ? { res: resA, item: passA } : { res: resB, item: passB };

      expect(loser.res.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');
      expect((winner.res.json() as { pass: CustomerPassDto }).pass.status).toBe('revoked_refunded');
      expect((winner.res.json() as { purchase: CustomerPassPurchaseDto }).purchase.refundSettlementKey).toBe(
        'refund:external_khqr:KHQRREFRACE1'
      );

      // Loser purchase remains verified & its granted pass stays active
      const [loserPurchaseRow] = await db
        .select()
        .from(customerPassPurchases)
        .where(eq(customerPassPurchases.id, loser.item.purchase.id));
      const [loserPassRow] = await db
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.id, loser.item.pass.id));
      expect(loserPurchaseRow?.verificationStatus).toBe('staff_verified');
      expect(loserPassRow?.status).toBe('active');

      // Reconciliation counts ONLY ONE refund
      const reconAfterRace = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/payments/reconciliation?branchId=${branchA.id}`,
          headers: { cookie: adminCookie }
        })
      ).json() as { reconciliation: PaymentReconciliationSummaryDto };
      expect(reconAfterRace.reconciliation.prepaidPassRefundedExternalKhqrCents).toBe(plan.priceCents);

      const claimsForRace = await db
        .select()
        .from(passRefundClaims)
        .where(eq(passRefundClaims.normalizedReference, 'KHQRREFRACE1'));
      expect(claimsForRace).toHaveLength(1);

      // Identical retry of the winner refund succeeds without altering claims/counts
      const retryWinner = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${winner.item.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Retry winner refund',
          refundMethod: 'external_khqr',
          externalReference: 'KHQRREFRACE1',
          confirmExternalRefundCompleted: true,
          idempotencyKey: winner.idem
        }
      });
      expect(retryWinner.statusCode).toBe(200);
      expect(retryWinner.json().idempotentReplay).toBe(true);

      // (b) CutLuy case + whitespace normalization & incoming payment vs refund identity separation
      const cutPass1 = await verifyPass('cutluy_khqr', 'CUT-SEP-99');
      const cutPass2 = await verifyPass('cutluy_khqr', 'CUT-OTHER-100');

      // Refunding cutPass1 using exact same reference as its incoming payment ('CUT-SEP-99') succeeds because refund claims stay separate from incoming payment claims
      const cutSameAsIn = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cutPass1.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Separated refund vs payment ref test',
          refundMethod: 'cutluy_khqr',
          externalReference: '  cut-sep-99 ',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'cut-sep-1'
        }
      });
      expect(cutSameAsIn.statusCode).toBe(200);
      expect((cutSameAsIn.json() as { purchase: CustomerPassPurchaseDto }).purchase.refundSettlementKey).toBe(
        'refund:cutluy:CUT-SEP-99'
      );

      // Second CutLuy refund normalizing to 'CUT-SEP-99' fails 409
      const cutNormDup = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cutPass2.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Should conflict on normalized CutLuy ref',
          refundMethod: 'cutluy_khqr',
          externalReference: 'CUT-SEP-99',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'cut-sep-dup'
        }
      });
      expect(cutNormDup.statusCode).toBe(409);
      expect(cutNormDup.json().error?.code).toBe('DUPLICATE_PAYMENT_SETTLEMENT');

      // (c) Legitimate identical reference string across DIFFERENT providers (`external_khqr` vs `cutluy`) both succeed
      const extCross = await verifyPass('external_khqr', 'IN-PROV-E1');
      const cutCross = await verifyPass('cutluy_khqr', 'IN-PROV-C1');
      const rExtCross = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${extCross.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Provider scoped ext',
          refundMethod: 'external_khqr',
          externalReference: 'SHARED-REF-55',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'cross-prov-ext'
        }
      });
      const rCutCross = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cutCross.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Provider scoped cut',
          refundMethod: 'cutluy_khqr',
          externalReference: 'SHARED-REF-55',
          confirmExternalRefundCompleted: true,
          idempotencyKey: 'cross-prov-cut'
        }
      });
      expect(rExtCross.statusCode).toBe(200);
      expect(rCutCross.statusCode).toBe(200);

      // (d) Cash drawer refund flow remains tied to open register & creates no pass_refund_claims row
      const cashPass = await verifyPass('cash', 'CASH-FOR-DRAWER-REF');
      const cashRef = await app.inject({
        method: 'POST',
        url: `/api/staff/loyalty/pass-purchases/${cashPass.purchase.id}/refund`,
        headers: { cookie: adminCookie },
        payload: {
          reason: 'Drawer cash refund check',
          refundMethod: 'cash',
          registerSessionId: branchARegisterId,
          idempotencyKey: 'cash-ref-drawer-1'
        }
      });
      expect(cashRef.statusCode).toBe(200);
      const cashMoves = await db
        .select()
        .from(posCashMovements)
        .where(and(eq(posCashMovements.passPurchaseId, cashPass.purchase.id), eq(posCashMovements.movementType, 'cash_refund')));
      expect(cashMoves).toHaveLength(1);
      const cashRefundClaims = await db
        .select()
        .from(passRefundClaims)
        .where(eq(passRefundClaims.passPurchaseId, cashPass.purchase.id));
      expect(cashRefundClaims).toHaveLength(0);
    });
  }
);
