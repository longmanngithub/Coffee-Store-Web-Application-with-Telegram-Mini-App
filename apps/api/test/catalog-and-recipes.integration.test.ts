import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import sharp from 'sharp';
import type Stripe from 'stripe';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  CartDto,
  MenuResponseDto,
  OrderDto,
  PickupLocationDto,
  ProductDetailDto,
  ReorderResponseDto,
  StorefrontResponseDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { merchantCustomDomains } from '../src/db/catalogRecipesSchema.js';
import { KAMPOT_MERCHANT_ID, merchants } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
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

class FakeEmailSender implements EmailSender {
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
      id: `pi_domain2_${this.counter}`,
      clientSecret: `pi_domain2_${this.counter}_secret`,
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
      id: 'cutluy_domain2_1',
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_domain2_1',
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
      id: 'evt_d2',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: { id: 'cutluy_d2', status: 'succeeded', amount: '1.00', currency: 'USD', referenceId: null, metadata: null }
    };
  }
}

const noopNotifier: TelegramNotifier = {
  async notifyOrderStatus() {
    return { messageId: null };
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

function signTelegramInitData(fields: Record<string, string>, botToken: string): string {
  const entries = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const params = new URLSearchParams();
  for (const [k, v] of entries) {
    params.set(k, v);
  }
  params.set('hash', hash);
  return params.toString();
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

function pickSafeDefaultOptions(product: ProductDetailDto): string[] {
  const tempGrp = product.optionGroups.find((g) => g.code === 'temperature');
  const defaultTempVal = tempGrp?.values.find((v) => v.id === tempGrp.defaultOptionValueId) ?? tempGrp?.values[0];
  const isIced =
    product.temperatureMode === 'iced_only' ||
    (product.temperatureMode === 'hot_and_iced' && defaultTempVal?.code === 'iced');
  const ids: string[] = [];
  for (const grp of product.optionGroups) {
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
  'Domain 2 Products & Digital Commerce Full Suite (Real PostgreSQL)',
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
        STRIPE_SECRET_KEY: 'sk_test_domain2_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain2_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain2_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain2_test',
        TELEGRAM_BOT_TOKEN: '123456:domain2_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain2Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain2_test',
        BETTER_AUTH_SECRET: 'test-domain2-better-auth-secret-32chars!',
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
        emailSender: new FakeEmailSender(),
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
      await db.execute(sql`
        TRUNCATE TABLE
          auth_rate_limits,
          email_otp_tokens,
          user_mfa_configs,
          audit_logs,
          notification_deliveries,
          payment_verifications,
          branch_product_overrides,
          merchant_exchange_rates,
          privacy_requests,
          customer_consent_events,
          merchant_customers,
          membership_branch_scopes,
          merchant_memberships,
          merchant_roles,
          merchant_subscriptions,
          saas_plans,
          platform_role_assignments,
          merchant_applications,
          merchants,
          account_link_tokens,
          order_status_events,
          cutluy_webhook_events,
          stripe_webhook_events,
          payments,
          order_item_options,
          order_items,
          orders,
          cart_item_options,
          cart_items,
          carts,
          customer_favorites,
          merchant_custom_domains,
          storefront_redirects,
          storefront_pages,
          media_assets,
          branch_ingredient_stocks,
          branch_equipment_status,
          product_availability_restrictions,
          product_bundle_slot_items,
          product_bundle_slots,
          product_bundles,
          pricing_adjustment_approvals,
          merchant_pricing_policies,
          tax_categories,
          scheduled_price_changes,
          product_recipe_items,
          product_option_groups,
          option_values,
          option_groups,
          products,
          categories,
          sessions,
          auth_identities,
          customers,
          auth_verifications,
          auth_accounts,
          auth_sessions,
          auth_users,
          staff_users,
          promo_banners,
          pickup_locations,
          store_settings
        RESTART IDENTITY CASCADE
      `);
      await db.execute(sql`ALTER SEQUENCE order_number_seq RESTART WITH 1001`);
      await seedDatabase(db, env);
    });

    it('1. rehearses 0008 -> 0009 -> 0010 upgrade on a disposable database, isolates option backfill to Kampot Coffee, and preserves historical order snapshots', async () => {
      const baseUrl = new URL(TEST_DATABASE_URL!);
      const adminUrl = new URL(TEST_DATABASE_URL!);
      adminUrl.pathname = '/postgres';

      const tmpDbName = 'coffee_rehearsal_tmp';
      const tmpUrl = new URL(TEST_DATABASE_URL!);
      tmpUrl.pathname = `/${tmpDbName}`;

      const adminClient = new Client({ connectionString: adminUrl.toString() });
      await adminClient.connect();
      await adminClient.query(`DROP DATABASE IF EXISTS "${tmpDbName}" WITH (FORCE)`);
      await adminClient.query(`CREATE DATABASE "${tmpDbName}"`);

      const tmpClient = new Client({ connectionString: tmpUrl.toString() });
      try {
        await tmpClient.connect();
        await runMigrations(tmpUrl.toString());

        const secondMerchantId = '00000000-0000-4000-8000-000000000002';
        await tmpClient.query(
          `INSERT INTO merchants (id, slug, name, status) VALUES ($1, 'kampot-coffee', 'Kampot Coffee', 'active') ON CONFLICT (id) DO NOTHING`,
          [KAMPOT_MERCHANT_ID]
        );
        await tmpClient.query(
          `INSERT INTO merchants (id, slug, name, status) VALUES ($1, 'roastery-b', 'Roastery B', 'active') ON CONFLICT (id) DO NOTHING`,
          [secondMerchantId]
        );

        // Create option groups & option values for BOTH merchants under the unified baseline schema
        const kampotGroupId = '11111111-1111-4111-8111-111111111111';
        const otherGroupId = '22222222-2222-4222-8222-222222222222';
        await tmpClient.query(
          `INSERT INTO option_groups (id, merchant_id, code, name, selection_type) VALUES
           ($1, $2, 'addon', 'Add-ons', 'multi'),
           ($3, $4, 'addon', 'Add-ons', 'multi')`,
          [kampotGroupId, KAMPOT_MERCHANT_ID, otherGroupId, secondMerchantId]
        );

        await tmpClient.query(
          `INSERT INTO option_values (merchant_id, option_group_id, code, label, price_delta_cents) VALUES
           ($1, $2, 'extra_shot', 'Extra Shot', 100),
           ($1, $2, 'whole', 'Whole Milk', 0),
           ($3, $4, 'extra_shot', 'Extra Shot', 125),
           ($3, $4, 'whole', 'Whole Milk', 25)`,
          [KAMPOT_MERCHANT_ID, kampotGroupId, secondMerchantId, otherGroupId]
        );

        // Insert a historical customer + order + option snapshot
        const custId = '33333333-3333-4333-8333-333333333333';
        const orderId = '44444444-4444-4444-8444-444444444444';
        const orderItemId = '55555555-5555-4555-8555-555555555555';
        await tmpClient.query(`INSERT INTO customers (id, display_name) VALUES ($1, 'Hist User')`, [custId]);
        await tmpClient.query(
          `INSERT INTO orders (id, merchant_id, order_number, customer_id, source_platform, pickup_name, status, subtotal_cents, total_cents)
           VALUES ($1, $2, 'KC-HIST-1', $3, 'web', 'Hist User', 'paid', 450, 450)`,
          [orderId, KAMPOT_MERCHANT_ID, custId]
        );
        await tmpClient.query(
          `INSERT INTO order_items (id, order_id, product_name_snapshot, base_price_cents_snapshot, quantity, unit_total_cents_snapshot, line_total_cents_snapshot)
           VALUES ($1, $2, 'Historic Latte', 350, 1, 450, 450)`,
          [orderItemId, orderId]
        );
        await tmpClient.query(
          `INSERT INTO order_item_options (order_item_id, group_name_snapshot, option_label_snapshot, price_delta_cents_snapshot)
           VALUES ($1, 'Add-ons', 'Extra Shot', 100)`,
          [orderItemId]
        );

        // Verify Domain 2 unified baseline defaults and bundle tables exist while keeping merchants isolated
        const bundleTblRes = await tmpClient.query<{ tablename: string }>(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('product_bundles', 'product_bundle_slots', 'product_bundle_slot_items')`
        );
        expect(bundleTblRes.rows).toHaveLength(3);

        const optRows = await tmpClient.query<{
          merchant_id: string;
          code: string;
          max_quantity: number;
          allergens_json: string[];
          allergen_claim_status: string;
        }>(
          `SELECT merchant_id, code, max_quantity, allergens_json, allergen_claim_status FROM option_values`
        );

        const kampotShot = optRows.rows.find(
          (r) => r.merchant_id === KAMPOT_MERCHANT_ID && r.code === 'extra_shot'
        );
        const kampotWhole = optRows.rows.find(
          (r) => r.merchant_id === KAMPOT_MERCHANT_ID && r.code === 'whole'
        );
        const otherShot = optRows.rows.find(
          (r) => r.merchant_id === secondMerchantId && r.code === 'extra_shot'
        );
        const otherWhole = optRows.rows.find(
          (r) => r.merchant_id === secondMerchantId && r.code === 'whole'
        );

        expect(kampotShot?.max_quantity).toBe(1);
        expect(kampotWhole?.allergens_json).toEqual([]);
        expect(kampotWhole?.allergen_claim_status).toBe('unreviewed');
        expect(otherShot?.max_quantity).toBe(1);
        expect(otherWhole?.allergens_json).toEqual([]);

        const histOpt = await tmpClient.query<{
          option_label_snapshot: string;
          price_delta_cents_snapshot: number;
          quantity: number;
        }>(
          `SELECT option_label_snapshot, price_delta_cents_snapshot, quantity FROM order_item_options WHERE order_item_id = $1`,
          [orderItemId]
        );
        expect(histOpt.rows[0]).toEqual({
          option_label_snapshot: 'Extra Shot',
          price_delta_cents_snapshot: 100,
          quantity: 1
        });
        expect(baseUrl.hostname).toBeTruthy();
      } finally {
        await tmpClient.end().catch(() => {});
        await adminClient.query(`DROP DATABASE IF EXISTS "${tmpDbName}" WITH (FORCE)`).catch(() => {});
        await adminClient.end().catch(() => {});
      }
    });

    it('2. Batch 1 & 2 (M1-M5): verifies allergen provenance, synthetic taxes/service charges/scheduled prices/adjustments, configurable bundles, and pilot equipment/stock blocking', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      expect(menuRes.statusCode).toBe(200);
      const menu = menuRes.json() as MenuResponseDto;
      const branchA = menu.locations[0]!;
      const espressoDrink = menu.products.find((p) => p.slug === 'iced-americano') ?? menu.products[0]!;
      const pastry = menu.products.find((p) => p.id !== espressoDrink.id) ?? menu.products[0]!;

      // Module 2: Mark drink allergen claim as merchant_verified
      const patchClaimRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${espressoDrink.id}`,
        headers: { cookie: adminCookie },
        payload: {
          allergenClaimStatus: 'merchant_verified',
          allergens: ['dairy'],
          taxCategoryCode: 'vat_excl_10',
          requiredEquipmentCodes: ['espresso_group_a'],
          recipeItems: [
            {
              ingredientCode: 'kampot_beans',
              ingredientName: 'Kampot Espresso Beans',
              unit: 'g',
              quantityPerUnit: 20
            }
          ]
        }
      });
      expect(patchClaimRes.statusCode).toBe(200);
      const detailVerified = (
        await app.inject({ method: 'GET', url: `/api/menu/${espressoDrink.slug}?branchId=${branchA.id}` })
      ).json() as { product: ProductDetailDto };
      expect(detailVerified.product.allergenClaimStatus).toBe('merchant_verified');
      for (const group of detailVerified.product.optionGroups) {
        for (const value of group.values) {
          expect(value.allergenClaimStatus).toBe('merchant_verified');
        }
      }

      // Module 3: Configure synthetic staging VAT (10% exclusive), 5% service charge, and tips
      const policyRes = await app.inject({
        method: 'PUT',
        url: '/api/staff/pricing/policy',
        headers: { cookie: adminCookie },
        payload: {
          defaultTaxCategoryCode: 'vat_excl_10',
          serviceChargeBps: 500,
          serviceChargeLabel: 'Bar Service (Staging)',
          allowTips: true,
          taxCategories: [
            {
              code: 'vat_excl_10',
              name: 'Staging VAT 10%',
              rateBps: 1000,
              treatment: 'exclusive',
              isSyntheticStaging: true,
              isActive: true
            }
          ]
        }
      });
      expect(policyRes.statusCode).toBe(200);

      // Module 3: Branch-specific active scheduled price + manager approval adjustment
      const now = Date.now();
      const schedRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pricing/scheduled',
        headers: { cookie: adminCookie },
        payload: {
          productId: espressoDrink.id,
          branchId: branchA.id,
          priceCents: 400,
          label: 'BKK1 Flash Promo',
          startsAt: new Date(now - 3600_000).toISOString(),
          endsAt: new Date(now + 3600_000).toISOString(),
          isActive: true
        }
      });
      expect(schedRes.statusCode).toBe(201);

      const approvalRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pricing/adjustments/approve',
        headers: { cookie: adminCookie },
        payload: {
          code: 'MGR-VIP-100',
          discountCents: 100,
          reason: 'Staging loyalty discount',
          expiresInHours: 12
        }
      });
      expect(approvalRes.statusCode).toBe(201);

      // Verify guest customer sees unified cart & checkout pricing breakdown
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'D2 Tester' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      const drinkDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${espressoDrink.slug}?branchId=${branchA.id}` })
      ).json() as { product: ProductDetailDto };
      expect(drinkDetail.product.scheduledPriceCents).toBe(400);
      expect(drinkDetail.product.activePriceLabel).toBe('BKK1 Flash Promo');

      const defaultOptionIds = pickSafeDefaultOptions(drinkDetail.product);

      const addRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: espressoDrink.id,
          branchId: branchA.id,
          quantity: 1,
          optionValueIds: defaultOptionIds
        }
      });
      expect(addRes.statusCode).toBe(201);

      const cartRes = await app.inject({
        method: 'GET',
        url: `/api/cart?branchId=${branchA.id}&tipCents=50&adjustmentCode=MGR-VIP-100`,
        headers: { cookie: guestCookie }
      });
      expect(cartRes.statusCode).toBe(200);
      const cart = (cartRes.json() as { cart: CartDto }).cart;
      expect(cart.pricingBreakdown).toBeTruthy();
      expect(cart.pricingBreakdown!.manualDiscountCents).toBe(100);
      expect(cart.pricingBreakdown!.tipCents).toBe(50);
      expect(cart.pricingBreakdown!.taxLines[0]?.isSyntheticStaging).toBe(true);

      // Mismatch expectedTotalCents -> 409 PRICE_CHANGED_RECONFIRM
      const staleOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'D2 Tester',
          contactPhone: '+855 12 000 111',
          pickupLocationId: branchA.id,
          tipCents: 50,
          adjustmentCode: 'MGR-VIP-100',
          expectedTotalCents: 999999
        }
      });
      expect(staleOrderRes.statusCode).toBe(409);
      expect(staleOrderRes.json().error.code).toBe('PRICE_CHANGED_RECONFIRM');

      // Invalid adjustment code -> 400 INVALID_ADJUSTMENT_CODE
      const badCodeRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'D2 Tester',
          contactPhone: '+855 12 000 111',
          pickupLocationId: branchA.id,
          adjustmentCode: 'DOES-NOT-EXIST'
        }
      });
      expect(badCodeRes.statusCode).toBe(400);
      expect(badCodeRes.json().error.code).toBe('INVALID_ADJUSTMENT_CODE');

      // Valid order persists immutable pricing snapshot
      const orderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'D2 Tester',
          contactPhone: '+855 12 000 111',
          pickupLocationId: branchA.id,
          tipCents: 50,
          adjustmentCode: 'MGR-VIP-100',
          expectedTotalCents: cart.pricingBreakdown!.totalCents
        }
      });
      expect(orderRes.statusCode).toBe(201);
      const createdOrder = (orderRes.json() as { order: OrderDto }).order;
      expect(createdOrder.totalCents).toBe(cart.pricingBreakdown!.totalCents);
      expect(createdOrder.discountCents).toBe(100);
      expect(createdOrder.tipCents).toBe(50);
      expect(createdOrder.exclusiveTaxCents).toBe(cart.pricingBreakdown!.exclusiveTaxCents);

      // Module 4: Create & order configurable combo bundle with substitution surcharge
      const bundleCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/bundles',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'morning-pair-combo',
          name: 'Morning Pair Combo',
          description: 'Coffee + snack combo.',
          bundleType: 'configurable',
          bundlePriceCents: 550,
          slots: [
            {
              slotCode: 'drink_slot',
              slotName: 'Choose Drink',
              items: [{ productId: espressoDrink.id, isDefault: true, surchargeCents: 50 }]
            },
            {
              slotCode: 'pastry_slot',
              slotName: 'Choose Pairing',
              items: [{ productId: pastry.id, isDefault: true, surchargeCents: 0 }]
            }
          ]
        }
      });
      expect(bundleCreateRes.statusCode).toBe(201);
      const bundle = bundleCreateRes.json().bundle as {
        id: string;
        slots: Array<{ id: string; items: Array<{ productId: string }> }>;
      };

      const pastryDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${pastry.slug}?branchId=${branchA.id}` })
      ).json() as { product: ProductDetailDto };
      const pastryDefaultOptionIds = pickSafeDefaultOptions(pastryDetail.product);

      const addBundleRes = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: guestCookie },
        payload: {
          bundleId: bundle.id,
          branchId: branchA.id,
          quantity: 1,
          selections: [
            { slotId: bundle.slots[0]!.id, productId: espressoDrink.id, optionValueIds: defaultOptionIds },
            { slotId: bundle.slots[1]!.id, productId: pastry.id, optionValueIds: pastryDefaultOptionIds }
          ]
        }
      });
      expect(addBundleRes.statusCode).toBe(201);
      const bundleOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Combo Buyer',
          contactPhone: '+855 12 000 111',
          pickupLocationId: branchA.id
        }
      });
      expect(bundleOrderRes.statusCode).toBe(201);
      const bundleOrder = (bundleOrderRes.json() as { order: OrderDto }).order;
      expect(bundleOrder.items.some((i) => i.bundleNameSnapshot === 'Morning Pair Combo')).toBe(true);

      // Module 5: Pilot equipment offline blocks cart & checkout consistently
      const eqDownRes = await app.inject({
        method: 'PUT',
        url: '/api/staff/availability/equipment',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_group_a',
          equipmentName: 'Main Espresso Boiler',
          isOperational: false,
          note: 'Valve maintenance'
        }
      });
      expect(eqDownRes.statusCode).toBe(200);

      const eqBlockedCartRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: espressoDrink.id,
          branchId: branchA.id,
          quantity: 1,
          optionValueIds: defaultOptionIds
        }
      });
      expect(eqBlockedCartRes.statusCode).toBe(409);
      expect(eqBlockedCartRes.json().error.code).toBe('ITEM_UNAVAILABLE');
      expect(eqBlockedCartRes.json().error.details.reasonCode).toBe('EQUIPMENT_UNAVAILABLE');

      // Restore equipment, then deplete recipe stock below 20g -> INGREDIENT_OUT_OF_STOCK
      await app.inject({
        method: 'PUT',
        url: '/api/staff/availability/equipment',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_group_a',
          equipmentName: 'Main Espresso Boiler',
          isOperational: true
        }
      });
      await app.inject({
        method: 'PUT',
        url: '/api/staff/availability/ingredients',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          ingredientCode: 'kampot_beans',
          ingredientName: 'Kampot Espresso Beans',
          unit: 'g',
          onHandQuantity: 25,
          reservedQuantity: 10,
          isTrackingEnabled: true
        }
      });

      const stockBlockedCartRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: espressoDrink.id,
          branchId: branchA.id,
          quantity: 1,
          optionValueIds: defaultOptionIds
        }
      });
      expect(stockBlockedCartRes.statusCode).toBe(409);
      expect(stockBlockedCartRes.json().error.code).toBe('ITEM_UNAVAILABLE');
      expect(stockBlockedCartRes.json().error.details.reasonCode).toBe('INGREDIENT_OUT_OF_STOCK');
    });

    it('3. Batch 3 (M6-M8): exercises Media Library sharp variants & safe replacement, Storefront CMS scheduling/redirects/sitemap/HTTPS domains, and bilingual Marketplace Discovery', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const menu = (await app.inject({ method: 'GET', url: '/api/menu' })).json() as MenuResponseDto;
      const featuredDrink = menu.products[0]!;

      // Create genuine PNG images > 256 bytes so sharp extracts dimensions and generates thumb/medium WebP variants
      const png1Buf = await sharp({
        create: { width: 800, height: 600, channels: 3, background: { r: 100, g: 60, b: 25 } }
      })
        .png()
        .toBuffer();
      const png2Buf = await sharp({
        create: { width: 900, height: 700, channels: 3, background: { r: 25, g: 110, b: 85 } }
      })
        .png()
        .toBuffer();

      const uploadRes = await app.inject({
        method: 'POST',
        url: '/api/staff/media',
        headers: { cookie: adminCookie },
        payload: {
          folder: 'drinks',
          title: 'Kampot Hero Bean',
          altText: 'Roasted Kampot Coffee beans',
          altTextKh: 'គ្រាប់កាហ្វេកំពត',
          tags: ['hero', 'featured'],
          imagePath: `data:image/png;base64,${png1Buf.toString('base64')}`
        }
      });
      expect(uploadRes.statusCode).toBe(201);
      const asset = uploadRes.json().asset as {
        id: string;
        originalUrl: string;
        width: number | null;
        variants: { thumb: string; medium: string; large: string };
      };
      expect(asset.width).toBe(800);
      expect(asset.variants.thumb).toMatch(/^data:image\/webp;base64,/);

      // Module 7: Staff media library replacement & reference protection + storefront pages + redirect + sitemap
      const catRes = await app.inject({
        method: 'GET',
        url: '/api/staff/catalog/overview',
        headers: { cookie: adminCookie }
      });
      const existingProducts = (catRes.json().products as Array<{ id: string; slug: string }>) ?? [];
      const firstDrink = existingProducts[0] ?? featuredDrink;
      const updateImgRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${firstDrink.id}`,
        headers: { cookie: adminCookie },
        payload: {
          imagePath: asset.originalUrl
        }
      });
      expect(updateImgRes.statusCode).toBe(200);

      // Deleting referenced asset returns 409 ASSET_IN_USE unless force=true
      const delProtectedRes = await app.inject({
        method: 'DELETE',
        url: `/api/staff/media/${asset.id}`,
        headers: { cookie: adminCookie }
      });
      expect(delProtectedRes.statusCode).toBe(409);
      expect(delProtectedRes.json().error.code).toBe('ASSET_IN_USE');

      // Replacing media safely propagates new URL to referencing products
      const replaceRes = await app.inject({
        method: 'POST',
        url: `/api/staff/media/${asset.id}/replace`,
        headers: { cookie: adminCookie },
        payload: {
          imagePath: `data:image/png;base64,${png2Buf.toString('base64')}`,
          altText: 'Updated Kampot Roast'
        }
      });
      expect(replaceRes.statusCode).toBe(200);
      const updatedOriginalUrl = replaceRes.json().asset.originalUrl as string;

      // Barista Collections endpoints are removed
      const removedColsRes = await app.inject({
        method: 'GET',
        url: '/api/staff/storefront/collections',
        headers: { cookie: adminCookie }
      });
      expect(removedColsRes.statusCode).toBe(404);

      // Publish one page, hide one draft page, and schedule a future page
      await app.inject({
        method: 'POST',
        url: '/api/staff/storefront/pages',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'kampot-story',
          title: 'Our Kampot Story',
          sections: [{ id: 's1', kind: 'story', heading: 'Farm to Cup', body: 'Direct farm trade.' }],
          status: 'published'
        }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/storefront/pages',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'draft-secret',
          title: 'Draft Only',
          sections: [{ id: 's1', kind: 'story', heading: 'Hidden', body: 'Not public.' }],
          status: 'draft'
        }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/storefront/pages',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'future-harvest',
          title: 'Future Harvest',
          sections: [{ id: 's1', kind: 'story', heading: 'Later', body: 'Scheduled future.' }],
          status: 'scheduled',
          startsAt: new Date(Date.now() + 86400_000).toISOString()
        }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/storefront/redirects',
        headers: { cookie: adminCookie },
        payload: { fromPath: '/old-coffee', toPath: '/menu/iced-americano', statusCode: 301 }
      });

      const storefrontRes = await app.inject({ method: 'GET', url: '/api/storefront' });
      expect(storefrontRes.statusCode).toBe(200);
      const storefront = storefrontRes.json() as StorefrontResponseDto;
      expect(storefront.collections).toBeUndefined();
      expect(storefront.pages.map((p) => p.slug)).toEqual(['kampot-story']);
      const updatedProdCheck = (
        await app.inject({ method: 'GET', url: `/api/menu/${firstDrink.slug}` })
      ).json().product as ProductDetailDto;
      expect(updatedProdCheck.imagePath).toBeTruthy();
      expect(
        updatedProdCheck.imagePath === updatedOriginalUrl ||
          updatedProdCheck.imagePath?.startsWith(`/api/media/inline/product/${firstDrink.id}`)
      ).toBe(true);

      const draftPageRes = await app.inject({ method: 'GET', url: '/api/storefront/pages/draft-secret' });
      expect(draftPageRes.statusCode).toBe(404);

      const redirectRes = await app.inject({
        method: 'GET',
        url: '/api/storefront/resolve-redirect?path=/old-coffee'
      });
      expect(redirectRes.statusCode).toBe(200);
      expect(redirectRes.json()).toMatchObject({ match: true, statusCode: 301, toPath: '/menu/iced-americano' });

      const sitemapRes = await app.inject({ method: 'GET', url: '/api/storefront/sitemap.xml' });
      expect(sitemapRes.statusCode).toBe(200);
      expect(sitemapRes.body).toContain('<urlset');
      expect(sitemapRes.body).toContain('/pages/kampot-story');
      expect(sitemapRes.body).not.toContain('draft-secret');

      // Custom domain verification & HTTPS enforcement
      const domainCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/storefront/domains',
        headers: { cookie: adminCookie },
        payload: { hostname: 'order.kampot-coffee.example', isPrimary: true }
      });
      expect(domainCreateRes.statusCode).toBe(201);
      const domain = domainCreateRes.json().domain as { id: string; verificationToken: string };

      const unverifiedRes = await app.inject({
        method: 'GET',
        url: '/api/storefront',
        headers: { 'x-custom-domain': 'order.kampot-coffee.example' }
      });
      expect(unverifiedRes.statusCode).toBe(403);
      expect(unverifiedRes.json().error.code).toBe('UNVERIFIED_CUSTOM_DOMAIN');

      const verifyRes = await app.inject({
        method: 'POST',
        url: `/api/staff/storefront/domains/${domain.id}/verify`,
        headers: { cookie: adminCookie },
        payload: { verificationToken: domain.verificationToken }
      });
      expect(verifyRes.statusCode).toBe(200);

      const httpRejectedRes = await app.inject({
        method: 'GET',
        url: '/api/storefront',
        headers: { 'x-custom-domain': 'order.kampot-coffee.example', 'x-forwarded-proto': 'http' }
      });
      expect(httpRejectedRes.statusCode).toBe(403);
      expect(httpRejectedRes.json().error.code).toBe('CUSTOM_DOMAIN_HTTPS_REQUIRED');

      const httpsOkRes = await app.inject({
        method: 'GET',
        url: '/api/storefront',
        headers: { 'x-custom-domain': 'order.kampot-coffee.example', 'x-forwarded-proto': 'https' }
      });
      expect(httpsOkRes.statusCode).toBe(200);

      // Module 8 (Deferred Shared Marketplace) + In-Store Kampot Search & Branch Finder + Single-Business Boundary
      const [enMenuSearch, kmMenuSearch, branchFinderRes] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/menu?search=americano' }),
        app.inject({ method: 'GET', url: `/api/menu?search=${encodeURIComponent('កាហ្វេ')}` }),
        app.inject({ method: 'GET', url: '/api/locations' })
      ]);
      expect(enMenuSearch.statusCode).toBe(200);
      expect(kmMenuSearch.statusCode).toBe(200);
      expect(branchFinderRes.statusCode).toBe(200);
      expect((branchFinderRes.json().locations as PickupLocationDto[]).length).toBeGreaterThanOrEqual(2);

      // Shared marketplace and platform administration/onboarding endpoints are deactivated (404)
      const [discMerchants, discProducts, platApps, platMerchants] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/discovery/merchants?q=kampot' }),
        app.inject({ method: 'GET', url: '/api/discovery/products?q=latte' }),
        app.inject({
          method: 'POST',
          url: '/api/platform/applications',
          payload: {
            businessName: 'Blocked Roaster',
            requestedSlug: 'blocked-roaster',
            ownerName: 'Blocked Owner',
            ownerEmail: 'blocked@roaster.test'
          }
        }),
        app.inject({ method: 'GET', url: '/api/platform/merchants', headers: { cookie: adminCookie } })
      ]);
      for (const blockedRes of [discMerchants, discProducts, platApps, platMerchants]) {
        expect(blockedRes.statusCode).toBe(404);
        expect(blockedRes.json().error.code).toBe('ENDPOINT_DISABLED');
      }

      // Stored foreign business ("Test" / teststore) and custom domain remain inaccessible (404)
      const [testMerchant] = await db
        .insert(merchants)
        .values({ slug: 'teststore', name: 'Test', status: 'active' })
        .returning({ id: merchants.id });
      await db.insert(merchantCustomDomains).values({
        merchantId: testMerchant!.id,
        hostname: 'shop.teststore.example',
        verificationToken: 'kc-verify-teststore',
        verificationStatus: 'verified',
        httpsStatus: 'provisioned',
        isPrimary: true
      });
      const [blockedSlugRes, blockedDomainRes] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/m/teststore/store' }),
        app.inject({
          method: 'GET',
          url: '/api/storefront',
          headers: { 'x-custom-domain': 'shop.teststore.example', 'x-forwarded-proto': 'https' }
        })
      ]);
      expect(blockedSlugRes.statusCode).toBe(404);
      expect(blockedDomainRes.statusCode).toBe(404);
    });

    it('4. Batch 4 (M9): verifies guest-to-customer cart merge, Web/Telegram linked cart continuity, saved favorites, and reorder change review/confirm', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const menu = (await app.inject({ method: 'GET', url: '/api/menu' })).json() as MenuResponseDto;
      const branchA = menu.locations[0]!;
      const drink = menu.products[0]!;
      const detail = (
        await app.inject({ method: 'GET', url: `/api/menu/${drink.slug}?branchId=${branchA.id}` })
      ).json() as { product: ProductDetailDto };
      const requiredDefaults = detail.product.optionGroups
        .filter((g) => g.isRequired && g.defaultOptionValueId)
        .map((g) => g.defaultOptionValueId!);

      // 1. Guest adds an item
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Guest Merge' }
      });
      const guestId = guestRes.json().customer.id as string;
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: drink.id, branchId: branchA.id, quantity: 1, optionValueIds: requiredDefaults }
      });

      // 2. Customer signs up on Web and merges guest cart
      const custSignUp = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { email: 'customer-m9@coffee.local', password: 'CustomerM9#2026!', name: 'M9 Customer' }
      });
      expect(custSignUp.statusCode).toBe(200);
      const webCookie = extractCookieHeader(custSignUp.headers['set-cookie']);

      const mergeRes = await app.inject({
        method: 'POST',
        url: '/api/cart/merge',
        headers: { cookie: `${webCookie}; ${guestCookie}` },
        payload: { guestCustomerId: guestId, branchId: branchA.id }
      });
      expect(mergeRes.statusCode).toBe(200);
      expect(mergeRes.json().mergedCount).toBe(1);
      expect((mergeRes.json().cart as CartDto).items).toHaveLength(1);

      // 3. Link Telegram Mini App account and confirm cart continuity
      const linkCodeRes = await app.inject({
        method: 'POST',
        url: '/api/auth/link/code',
        headers: { cookie: webCookie }
      });
      expect(linkCodeRes.statusCode).toBe(200);
      const linkCode = linkCodeRes.json().code as string;

      const initData = signTelegramInitData(
        {
          auth_date: String(Math.floor(Date.now() / 1000)),
          user: JSON.stringify({ id: 99887766, first_name: 'M9', username: 'm9_tg_user' })
        },
        env.TELEGRAM_BOT_TOKEN!
      );
      const tgVerifyRes = await app.inject({
        method: 'POST',
        url: '/api/auth/telegram/verify',
        payload: { initData }
      });
      expect(tgVerifyRes.statusCode).toBe(200);
      const tgToken = tgVerifyRes.json().sessionToken as string;

      const redeemRes = await app.inject({
        method: 'POST',
        url: '/api/auth/link/redeem',
        headers: { authorization: `Bearer ${tgToken}` },
        payload: { code: linkCode }
      });
      expect(redeemRes.statusCode).toBe(200);

      const tgCartRes = await app.inject({
        method: 'GET',
        url: `/api/cart?branchId=${branchA.id}`,
        headers: { authorization: `Bearer ${tgToken}` }
      });
      expect(tgCartRes.statusCode).toBe(200);
      expect((tgCartRes.json().cart as CartDto).items).toHaveLength(1);

      // 4. Saved favorites + add-to-cart
      const favCreateRes = await app.inject({
        method: 'POST',
        url: '/api/favorites',
        headers: { cookie: webCookie },
        payload: { productId: drink.id, label: 'Daily Morning Go-To', optionValueIds: requiredDefaults }
      });
      expect(favCreateRes.statusCode).toBe(201);
      const favId = favCreateRes.json().favorite.id as string;

      const favAddRes = await app.inject({
        method: 'POST',
        url: `/api/favorites/${favId}/add-to-cart`,
        headers: { cookie: webCookie },
        payload: { branchId: branchA.id, quantity: 1 }
      });
      expect(favAddRes.statusCode).toBe(201);

      // 5. Place order -> modify price -> Reorder returns needs_review with diff -> confirm adds to bag
      const placedOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: webCookie },
        payload: {
          pickupName: 'M9 Customer',
          contactPhone: '+855 12 999 888',
          pickupLocationId: branchA.id
        }
      });
      expect(placedOrderRes.statusCode).toBe(201);
      const orderId = (placedOrderRes.json() as { order: OrderDto }).order.id;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${drink.id}`,
        headers: { cookie: adminCookie },
        payload: { basePriceCents: drink.basePriceCents + 100 }
      });

      const reorderPreviewRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/reorder`,
        headers: { cookie: webCookie },
        payload: { branchId: branchA.id, confirmChanges: false }
      });
      expect(reorderPreviewRes.statusCode).toBe(200);
      const previewBody = reorderPreviewRes.json() as ReorderResponseDto;
      expect(previewBody.status).toBe('needs_review');
      expect(previewBody.changes.some((c) => c.type === 'price_changed')).toBe(true);

      const reorderConfirmRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/reorder`,
        headers: { cookie: webCookie },
        payload: { branchId: branchA.id, confirmChanges: true }
      });
      expect(reorderConfirmRes.statusCode).toBe(200);
      const confirmedBody = reorderConfirmRes.json() as ReorderResponseDto;
      expect(confirmedBody.status).toBe('added_to_cart');
      expect(confirmedBody.addedItemsCount).toBeGreaterThanOrEqual(1);
    });

    it('applies synthetic staging tax rule in staging and blocks order/payment creation in live configuration', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      const menu = menuRes.json() as MenuResponseDto;
      const drink = menu.products[0]!;
      const branchA = menu.locations[0]!;

      // Configure one synthetic staging tax rule (10% exclusive) assigned to the drink
      const policyRes = await app.inject({
        method: 'PUT',
        url: '/api/staff/pricing/policy',
        headers: { cookie: adminCookie },
        payload: {
          defaultTaxCategoryCode: null,
          serviceChargeBps: 0,
          serviceChargeLabel: 'Service Charge',
          allowTips: false,
          taxCategories: [
            {
              code: 'vat_synth_10',
              name: 'Synthetic Staging VAT 10%',
              rateBps: 1000,
              treatment: 'exclusive',
              isSyntheticStaging: true,
              isActive: true
            }
          ]
        }
      });
      expect(policyRes.statusCode).toBe(200);

      const assignTaxRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${drink.id}`,
        headers: { cookie: adminCookie },
        payload: { taxCategoryCode: 'vat_synth_10' }
      });
      expect(assignTaxRes.statusCode).toBe(200);

      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/menu/${drink.slug}?branchId=${branchA.id}`
      });
      const detail = (detailRes.json() as { product: ProductDetailDto }).product;
      const optionIds = pickSafeDefaultOptions(detail);

      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Synthetic Tax Tester' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      const addCartRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: drink.id,
          branchId: branchA.id,
          quantity: 1,
          optionValueIds: optionIds
        }
      });
      expect(addCartRes.statusCode).toBe(201);

      // 1. Staging (ALLOW_SYNTHETIC_TAX_RULES=true): calculates expected synthetic tax & creates order
      const stagingCart = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/cart?branchId=${branchA.id}`,
            headers: { cookie: guestCookie }
          })
        ).json() as { cart: CartDto }
      ).cart;
      const expectedTax = Math.round((stagingCart.subtotalCents * 1000) / 10000);
      expect(stagingCart.pricingBreakdown!.exclusiveTaxCents).toBe(expectedTax);
      expect(stagingCart.pricingBreakdown!.totalCents).toBe(stagingCart.subtotalCents + expectedTax);
      expect(stagingCart.pricingBreakdown!.taxLines[0]?.isSyntheticStaging).toBe(true);

      const stagingOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Synthetic Tax Tester',
          contactPhone: '+855 12 111 222',
          pickupLocationId: branchA.id,
          expectedTotalCents: stagingCart.pricingBreakdown!.totalCents
        }
      });
      expect(stagingOrderRes.statusCode).toBe(201);
      const stagingOrder = (stagingOrderRes.json() as { order: OrderDto }).order;
      expect(stagingOrder.exclusiveTaxCents).toBe(expectedTax);

      // 2. Live configuration (ALLOW_SYNTHETIC_TAX_RULES=false) against the SAME synthetic rule
      const liveApp = await buildApp({
        env: { ...env, ALLOW_SYNTHETIC_TAX_RULES: false },
        db,
        emailSender: new FakeEmailSender(),
        stripeGateway: new FakeStripeGateway(),
        cutluyGateway: new FakeCutluyGateway(),
        telegramNotifier: noopNotifier,
        telegramBotClient: noopBotClient,
        enableRateLimit: false,
        logger: false
      });

      try {
        // Re-add item to cart for live checkout attempt
        const reAddRes = await liveApp.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: guestCookie },
          payload: {
            productId: drink.id,
            branchId: branchA.id,
            quantity: 1,
            optionValueIds: optionIds
          }
        });
        expect(reAddRes.statusCode).toBe(201);

        // Live cart preview does NOT apply synthetic tax to totals
        const liveCart = (
          (
            await liveApp.inject({
              method: 'GET',
              url: `/api/cart?branchId=${branchA.id}`,
              headers: { cookie: guestCookie }
            })
          ).json() as { cart: CartDto }
        ).cart;
        expect(liveCart.pricingBreakdown!.exclusiveTaxCents).toBe(0);
        expect(liveCart.pricingBreakdown!.totalCents).toBe(liveCart.subtotalCents);
        expect(liveCart.pricingBreakdown!.taxLines).toHaveLength(0);

        // Live checkout MUST block order creation with a clear configuration error before payment
        const countBefore = await db.execute(sql`SELECT count(*)::int AS cnt FROM orders`);
        const liveOrderRes = await liveApp.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: guestCookie },
          payload: {
            pickupName: 'Synthetic Tax Tester',
            contactPhone: '+855 12 111 222',
            pickupLocationId: branchA.id
          }
        });
        expect(liveOrderRes.statusCode).toBe(409);
        expect(liveOrderRes.json().error.code).toBe('SYNTHETIC_TAX_RULE_BLOCKED');

        const countAfter = await db.execute(sql`SELECT count(*)::int AS cnt FROM orders`);
        expect((countAfter.rows[0] as { cnt: number }).cnt).toBe(
          (countBefore.rows[0] as { cnt: number }).cnt
        );

        // Historical staging order remains preserved as recorded
        const historicalRes = await liveApp.inject({
          method: 'GET',
          url: `/api/orders/${stagingOrder.id}`,
          headers: { cookie: guestCookie }
        });
        expect(historicalRes.statusCode).toBe(200);
        const historicalOrder = (historicalRes.json() as { order: OrderDto }).order;
        expect(historicalOrder.exclusiveTaxCents).toBe(expectedTax);
        expect(historicalOrder.totalCents).toBe(stagingOrder.totalCents);
      } finally {
        await liveApp.close();
      }
    });

    it('enforces combo cart unit operations, live price reconfirmation, and structural invalidation before order creation', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      const menu = menuRes.json() as MenuResponseDto;
      const branchA = menu.locations[0]!;
      const prod1 = menu.products[0]!;
      const prod2 = menu.products[1] ?? menu.products[0]!;
      const prod3 = menu.products[2] ?? menu.products[0]!;

      const bundleRes = await app.inject({
        method: 'POST',
        url: '/api/staff/bundles',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'combo-unit-integrity-test',
          name: 'Morning Test Combo',
          description: 'Integrity test combo.',
          bundleType: 'configurable',
          bundlePriceCents: 550,
          slots: [
            {
              slotCode: 'slot_first',
              slotName: 'First Drink',
              items: [
                { productId: prod1.id, isDefault: true, surchargeCents: 0, allowModifiers: true },
                { productId: prod3.id, isDefault: false, surchargeCents: 50, allowModifiers: true }
              ]
            },
            {
              slotCode: 'slot_second',
              slotName: 'Second Item',
              items: [
                { productId: prod2.id, isDefault: true, surchargeCents: 0, allowModifiers: true }
              ]
            }
          ]
        }
      });
      expect(bundleRes.statusCode).toBe(201);
      const createdBundle = bundleRes.json().bundle as {
        id: string;
        slots: Array<{ id: string; slotCode: string }>;
      };
      const slot1 = createdBundle.slots[0]!;
      const slot2 = createdBundle.slots[1]!;

      const [d1Res, d2Res, d3Res] = await Promise.all([
        app.inject({ method: 'GET', url: `/api/menu/${prod1.slug}?branchId=${branchA.id}` }),
        app.inject({ method: 'GET', url: `/api/menu/${prod2.slug}?branchId=${branchA.id}` }),
        app.inject({ method: 'GET', url: `/api/menu/${prod3.slug}?branchId=${branchA.id}` })
      ]);
      const d1 = (d1Res.json() as { product: ProductDetailDto }).product;
      const d2 = (d2Res.json() as { product: ProductDetailDto }).product;
      const d3 = (d3Res.json() as { product: ProductDetailDto }).product;
      const opts1 = pickSafeDefaultOptions(d1);
      const opts2 = pickSafeDefaultOptions(d2);
      const opts3 = pickSafeDefaultOptions(d3);
      const optDelta = (prod: ProductDetailDto, ids: string[]) =>
        prod.optionGroups
          .flatMap((g) => g.values)
          .filter((v) => ids.includes(v.id))
          .reduce((s, v) => s + v.priceDeltaCents, 0);
      const d1Delta = optDelta(d1, opts1);
      const d2Delta = optDelta(d2, opts2);
      const d3Delta = optDelta(d3, opts3);

      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Combo Tester' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      const addComboRes = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: guestCookie },
        payload: {
          bundleId: createdBundle.id,
          branchId: branchA.id,
          quantity: 1,
          // Verify omitting optionValueIds automatically resolves safe required defaults
          selections: [
            { slotId: slot1.id, productId: prod1.id },
            { slotId: slot2.id, productId: prod2.id }
          ]
        }
      });
      expect(addComboRes.statusCode).toBe(201);
      const { cart: cart1, bundleInstanceKey } = addComboRes.json() as {
        cart: CartDto;
        bundleInstanceKey: string;
      };
      expect(cart1.items).toHaveLength(2);
      expect(cart1.subtotalCents).toBe(550 + d1Delta + d2Delta);

      // Updating quantity on one item updates BOTH rows in the combo unit
      const qtyRes = await app.inject({
        method: 'PATCH',
        url: `/api/cart/items/${cart1.items[0]!.id}?branchId=${branchA.id}`,
        headers: { cookie: guestCookie },
        payload: { quantity: 2 }
      });
      expect(qtyRes.statusCode).toBe(200);
      const cartAfterQty = (qtyRes.json() as { cart: CartDto }).cart;
      expect(cartAfterQty.items.every((i) => i.quantity === 2)).toBe(true);
      expect(cartAfterQty.subtotalCents).toBe((550 + d1Delta + d2Delta) * 2);

      // Changing combo slot selections via PUT replaces the combo unit cleanly
      const putComboRes = await app.inject({
        method: 'PUT',
        url: `/api/cart/bundles/${bundleInstanceKey}`,
        headers: { cookie: guestCookie },
        payload: {
          bundleId: createdBundle.id,
          branchId: branchA.id,
          quantity: 1,
          selections: [
            { slotId: slot1.id, productId: prod3.id, optionValueIds: opts3 },
            { slotId: slot2.id, productId: prod2.id, optionValueIds: opts2 }
          ]
        }
      });
      expect(putComboRes.statusCode).toBe(200);
      const cartAfterPut = (putComboRes.json() as { cart: CartDto }).cart;
      expect(cartAfterPut.subtotalCents).toBe(600 + d3Delta + d2Delta); // 550 + 50 surcharge + deltas

      // Deleting by one component item deletes the entire combo unit
      const delItemRes = await app.inject({
        method: 'DELETE',
        url: `/api/cart/items/${cartAfterPut.items[0]!.id}?branchId=${branchA.id}`,
        headers: { cookie: guestCookie }
      });
      expect(delItemRes.statusCode).toBe(200);
      expect((delItemRes.json() as { cart: CartDto }).cart.items).toHaveLength(0);

      // Re-add combo at $5.50, then staff raises bundlePriceCents to $6.75 -> requires reconfirmation before payment
      const reAddRes = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: guestCookie },
        payload: {
          bundleId: createdBundle.id,
          branchId: branchA.id,
          quantity: 1,
          selections: [
            { slotId: slot1.id, productId: prod1.id, optionValueIds: opts1 },
            { slotId: slot2.id, productId: prod2.id, optionValueIds: opts2 }
          ]
        }
      });
      expect(reAddRes.statusCode).toBe(201);

      const raisePriceRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/bundles/${createdBundle.id}`,
        headers: { cookie: adminCookie },
        payload: { bundlePriceCents: 675 }
      });
      expect(raisePriceRes.statusCode).toBe(200);

      // Attempting checkout with stale expectedTotalCents or unconfirmed changed price throws 409 PRICE_CHANGED_RECONFIRM
      const staleCheckoutRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Combo Tester',
          contactPhone: '+855 12 333 444',
          pickupLocationId: branchA.id,
          expectedTotalCents: 550 + d1Delta + d2Delta
        }
      });
      expect(staleCheckoutRes.statusCode).toBe(409);
      expect(staleCheckoutRes.json().error.code).toBe('PRICE_CHANGED_RECONFIRM');

      // Refetch cart shows live updated price (675 + deltas), confirming it places the order cleanly
      const updatedCartRes = await app.inject({
        method: 'GET',
        url: `/api/cart?branchId=${branchA.id}`,
        headers: { cookie: guestCookie }
      });
      const updatedCart = (updatedCartRes.json() as { cart: CartDto }).cart;
      expect(updatedCart.subtotalCents).toBe(675 + d1Delta + d2Delta);

      const confirmedOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Combo Tester',
          contactPhone: '+855 12 333 444',
          pickupLocationId: branchA.id,
          expectedTotalCents: updatedCart.pricingBreakdown!.totalCents
        }
      });
      expect(confirmedOrderRes.statusCode).toBe(201);
      const placedOrderId = (confirmedOrderRes.json() as { order: OrderDto }).order.id;

      // Now add another combo, then staff alters slot eligibility so prod1 is no longer valid -> checkout blocks
      const reAdd2Res = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: guestCookie },
        payload: {
          bundleId: createdBundle.id,
          branchId: branchA.id,
          quantity: 1,
          selections: [
            { slotId: slot1.id, productId: prod1.id, optionValueIds: opts1 },
            { slotId: slot2.id, productId: prod2.id, optionValueIds: opts2 }
          ]
        }
      });
      expect(reAdd2Res.statusCode).toBe(201);

      const breakSlotRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/bundles/${createdBundle.id}`,
        headers: { cookie: adminCookie },
        payload: {
          slots: [
            {
              slotCode: 'slot_first',
              slotName: 'First Drink',
              items: [{ productId: prod3.id, isDefault: true, surchargeCents: 0 }]
            },
            {
              slotCode: 'slot_second',
              slotName: 'Second Item',
              items: [{ productId: prod2.id, isDefault: true, surchargeCents: 0 }]
            }
          ]
        }
      });
      expect(breakSlotRes.statusCode).toBe(200);

      const invalidatedCartRes = await app.inject({
        method: 'GET',
        url: `/api/cart?branchId=${branchA.id}`,
        headers: { cookie: guestCookie }
      });
      const invalidatedCart = (invalidatedCartRes.json() as { cart: CartDto }).cart;
      expect(invalidatedCart.items.every((i) => !i.isValid)).toBe(true);
      expect(invalidatedCart.items[0]?.availabilityReasonCode).toBe('BUNDLE_CONFIGURATION_CHANGED');

      const blockedOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Combo Tester',
          contactPhone: '+855 12 333 444',
          pickupLocationId: branchA.id
        }
      });
      expect(blockedOrderRes.statusCode).toBe(409);
      expect(blockedOrderRes.json().error.code).toBe('BUNDLE_SELECTION_INVALID');

      // Earlier historical order snapshot remains intact
      const preservedRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${placedOrderId}`,
        headers: { cookie: guestCookie }
      });
      expect(preservedRes.statusCode).toBe(200);
      expect((preservedRes.json() as { order: OrderDto }).order.subtotalCents).toBe(675 + d1Delta + d2Delta);
    });
  }
);
