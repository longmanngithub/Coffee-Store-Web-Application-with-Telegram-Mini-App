import crypto from 'node:crypto';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  convertUsdCentsToKhrRiel,
  type AdminCustomersListResponseDto,
  type BranchProductOverrideDto,
  type CartDto,
  type CutluyPaymentResponseDto,
  type MerchantRoleDto,
  type OrderDto,
  type PaymentIntentResponseDto,
  type PickupLocationDto,
  type ProductDetailDto,
  type ProductSummaryDto,
  type PromoBannerDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { reconcileDomain1State } from '../src/db/backfillPlatformTenancy.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  merchantSubscriptions,
  paymentVerifications,
  platformRoleAssignments
} from '../src/db/platformTenancySchema.js';
import { merchantCustomDomains } from '../src/db/catalogRecipesSchema.js';
import { KAMPOT_MERCHANT_ID, merchants } from '../src/db/merchantsSchema.js';
import {
  authUsers,
  categories,
  customers,
  optionGroups,
  optionValues,
  orders,
  payments,
  pickupLocations,
  products
} from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import { generateTotpCode } from '../src/modules/auth/sessionAndMfa.js';
import type {
  CreateCutluyPaymentInput,
  CutluyGateway,
  CutluyPaymentData,
  CutluyUsageData,
  CutluyWebhookEvent,
  CutluyWebhookEventType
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
  verificationEmails: Array<{ to: string; name: string; verifyUrl: string }> = [];
  resetEmails: Array<{ to: string; name: string; resetUrl: string }> = [];
  genericEmails: Array<{ to: string; subject: string; text: string }> = [];

  async sendVerificationEmail(params: { to: string; name: string; verifyUrl: string }) {
    this.verificationEmails.push(params);
  }
  async sendPasswordResetEmail(params: { to: string; name: string; resetUrl: string }) {
    this.resetEmails.push(params);
  }
  async sendOrderStatusEmail() {}
  async sendOrderIssueAlertEmail() {}
  async sendGenericEmail(params: { to: string; subject: string; text: string }) {
    this.genericEmails.push(params);
  }
}

class FakeStripeGateway implements StripeGateway {
  private counter = 0;

  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    this.counter += 1;
    return {
      id: `pi_domain1_${this.counter}`,
      clientSecret: `pi_domain1_${this.counter}_secret`,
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
  constructWebhookEvent(rawBody: Buffer, signatureHeader: string, webhookSecret: string): Stripe.Event {
    const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    if (signatureHeader !== `v1=${expected}`) {
      throw new Error('Invalid test Stripe signature.');
    }
    return JSON.parse(rawBody.toString('utf8')) as Stripe.Event;
  }
  buildSignedWebhook(eventId: string, type: string, object: Record<string, unknown>, secret: string) {
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      type,
      data: { object }
    });
    const sig = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
    return { payload, header: `v1=${sig}` };
  }
}

class FakeCutluyGateway implements CutluyGateway {
  private counter = 0;
  isConfigured() {
    return true;
  }
  async createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData> {
    this.counter += 1;
    const id = `cutluy_d1_${this.counter}`;
    return {
      id,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: `https://cutluy.com/pay/${id}`,
      qrString: `000201010212${id}`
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
  verifyAndParseWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string;
    eventHeader?: string;
    webhookSecret?: string;
  }): CutluyWebhookEvent {
    const secret = params.webhookSecret ?? 'cutluy_whsec_test';
    const expected = crypto.createHmac('sha256', secret).update(params.rawBody).digest('hex');
    if (params.signatureHeader !== `v1=${expected}`) {
      throw new Error('Invalid test CutLuy signature.');
    }
    const body = JSON.parse(params.rawBody.toString('utf8')) as {
      id?: string;
      type?: CutluyWebhookEventType;
      payment: { id: string; status: string; amount: string; currency?: string };
    };
    return {
      id: body.id ?? null,
      type: (params.eventHeader as CutluyWebhookEventType) || body.type || 'payment.completed',
      created: new Date().toISOString(),
      payment: {
        id: body.payment.id,
        status: body.payment.status,
        amount: body.payment.amount,
        currency: body.payment.currency ?? 'USD',
        referenceId: null,
        metadata: null
      }
    };
  }
  buildSignedWebhook(params: {
    eventId: string;
    type: CutluyWebhookEventType;
    payment: { id: string; status: string; amount: string };
    secret: string;
  }) {
    const payload = JSON.stringify({
      id: params.eventId,
      type: params.type,
      payment: { ...params.payment, currency: 'USD' }
    });
    const sig = crypto.createHmac('sha256', params.secret).update(payload, 'utf8').digest('hex');
    return {
      payload,
      eventHeader: params.type,
      signatureHeader: `v1=${sig}`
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
  'Domain 1 Platform & Administration SaaS Upgrade Tests (Real PostgreSQL)',
  () => {
    let env: AppEnv;
    let db: AppDb;
    let pool: ReturnType<typeof createDb>['pool'];
    let app: FastifyInstance;
    let emailSender: FakeEmailSender;
    let stripeGateway: FakeStripeGateway;
    let cutluyGateway: FakeCutluyGateway;

    beforeAll(async () => {
      await runMigrations(TEST_DATABASE_URL!);
      env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain1_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain1_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain1_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain1_test',
        TELEGRAM_BOT_TOKEN: '123456:domain1_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeTestBot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain1_test',
        BETTER_AUTH_SECRET: 'test-domain1-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!'
      });

      const conn = createDb(TEST_DATABASE_URL!);
      db = conn.db;
      pool = conn.pool;
      emailSender = new FakeEmailSender();
      stripeGateway = new FakeStripeGateway();
      cutluyGateway = new FakeCutluyGateway();
      app = await buildApp({
        env,
        db,
        emailSender,
        stripeGateway,
        cutluyGateway,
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
      emailSender.genericEmails = [];
      emailSender.verificationEmails = [];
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
          storefront_collections,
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

    it('1. reconciles Kampot Coffee backfill, keeps legacy URLs identical, blocks store admins from platform endpoints, and preserves null pickup_location_id (D4)', async () => {
      const report = await reconcileDomain1State(db);
      expect(report).toMatchObject({
        kampotMerchantExists: true,
        totalBranches: 55,
        kampotBranches: 55,
        inferredConsentCount: 0,
        autoEscalatedPlatformAdmins: 0
      });

      const [legacyStore, scopedStore, legacyLocations, scopedLocations, legacyMenu, scopedMenu] =
        await Promise.all([
          app.inject({ method: 'GET', url: '/api/store' }),
          app.inject({ method: 'GET', url: '/api/m/kampot-coffee/store' }),
          app.inject({ method: 'GET', url: '/api/locations' }),
          app.inject({ method: 'GET', url: '/api/m/kampot-coffee/locations' }),
          app.inject({ method: 'GET', url: '/api/menu' }),
          app.inject({ method: 'GET', url: '/api/m/kampot-coffee/menu' })
        ]);

      expect(legacyStore.statusCode).toBe(200);
      expect(scopedStore.statusCode).toBe(200);
      expect(scopedStore.json().store.storeName).toBe(legacyStore.json().store.storeName);
      expect((legacyLocations.json().locations as PickupLocationDto[])).toHaveLength(55);
      expect((scopedLocations.json().locations as PickupLocationDto[])).toHaveLength(55);
      expect((scopedMenu.json().products as unknown[]).length).toBe(
        (legacyMenu.json().products as unknown[]).length
      );

      // Existing store admin must NOT automatically be a platform operator
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const staffMe = await app.inject({
        method: 'GET',
        url: '/api/auth/staff/me',
        headers: { cookie: adminCookie }
      });
      expect(staffMe.statusCode).toBe(200);
      expect(staffMe.json().staff).toMatchObject({
        role: 'admin',
        roleKey: 'merchant_owner',
        roleName: 'Merchant Owner',
        platformRole: null
      });

      const [blockedApps, blockedMerchants, blockedDiscovery] = await Promise.all([
        app.inject({
          method: 'GET',
          url: '/api/platform/applications',
          headers: { cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: '/api/platform/merchants',
          headers: { cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: '/api/discovery/merchants'
        })
      ]);
      expect(blockedApps.statusCode).toBe(404);
      expect(blockedApps.json().error.code).toBe('ENDPOINT_DISABLED');
      expect(blockedMerchants.statusCode).toBe(404);
      expect(blockedMerchants.json().error.code).toBe('ENDPOINT_DISABLED');
      expect(blockedDiscovery.statusCode).toBe(404);
      expect(blockedDiscovery.json().error.code).toBe('ENDPOINT_DISABLED');

      // D4: Historical orders with pickup_location_id IS NULL keep text snapshots untouched
      const [cust] = await db
        .insert(customers)
        .values({ displayName: 'Legacy Order Customer' })
        .returning({ id: customers.id });
      const [historicalOrder] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: 'KC-0999',
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupName: 'Legacy Guest',
          contactPhone: '+855 12 000 999',
          pickupLocationId: null,
          pickupLocationNameSnapshot: 'Legacy Central Counter',
          pickupLocationAddressSnapshot: '#10 Street 130, Phnom Penh',
          status: 'completed',
          subtotalCents: 350,
          totalCents: 350,
          currency: 'USD',
          checkoutCurrency: 'USD',
          checkoutTotalMinor: 350
        })
        .returning();

      const staffOrders = await app.inject({
        method: 'GET',
        url: '/api/m/kampot-coffee/staff/orders?status=completed',
        headers: { cookie: adminCookie }
      });
      expect(staffOrders.statusCode).toBe(200);
      const foundHistorical = (staffOrders.json().orders as OrderDto[]).find(
        (o) => o.id === historicalOrder!.id
      );
      expect(foundHistorical).toMatchObject({
        orderNumber: 'KC-0999',
        pickupLocationId: null,
        pickupLocationName: 'Legacy Central Counter',
        pickupLocationAddress: '#10 Street 130, Phnom Penh'
      });
    });

    it('2. isolates stored foreign merchant (teststore) across all selectors, enforces Kampot branch RBAC scoping, and operates without a SaaS plan or renewal', async () => {
      const kampotAdminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      // Keep stored foreign merchant record in PostgreSQL, simulating existing `Test` / `teststore` row
      const [testMerchant] = await db
        .insert(merchants)
        .values({ slug: 'teststore', name: 'Test', status: 'active' })
        .returning({ id: merchants.id });
      const [testBranch] = await db
        .insert(pickupLocations)
        .values({
          merchantId: testMerchant!.id,
          slug: 'teststore-branch-1',
          name: 'Test Store — Main',
          district: 'Daun Penh',
          address: 'St 130',
          pickupInstructions: 'Counter',
          operatingHoursText: '07:00 - 20:00',
          latitude: 11.5564,
          longitude: 104.9282
        })
        .returning({ id: pickupLocations.id });
      const [testCategory] = await db
        .insert(categories)
        .values({ merchantId: testMerchant!.id, slug: 'test-cat', name: 'Test Cat', sortOrder: 1 })
        .returning({ id: categories.id });
      await db.insert(products).values({
        merchantId: testMerchant!.id,
        categoryId: testCategory!.id,
        slug: 'teststore-secret-brew',
        name: 'TestStore Secret Brew',
        description: 'Stored record that must remain inaccessible.',
        basePriceCents: 400,
        temperatureMode: 'hot_only'
      });
      await db.insert(merchantCustomDomains).values({
        merchantId: testMerchant!.id,
        hostname: 'teststore.example.com',
        verificationToken: 'kc-verify-teststore',
        verificationStatus: 'verified',
        httpsStatus: 'provisioned',
        isPrimary: true
      });

      // Verify direct URLs & API selectors targeting teststore are blocked across path, headers, query, and host
      const selectorRejections = await Promise.all([
        app.inject({ method: 'GET', url: '/api/m/teststore/store' }),
        app.inject({ method: 'GET', url: '/api/m/teststore/menu' }),
        app.inject({ method: 'GET', url: '/api/m/teststore/locations' }),
        app.inject({
          method: 'GET',
          url: '/api/m/teststore/staff/orders',
          headers: { cookie: kampotAdminCookie }
        }),
        app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { 'x-merchant-slug': 'teststore' }
        }),
        app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { 'x-merchant-id': testMerchant!.id }
        }),
        app.inject({ method: 'GET', url: '/api/store?merchantSlug=teststore' }),
        app.inject({
          method: 'GET',
          url: '/api/storefront',
          headers: { host: 'teststore.example.com', 'x-forwarded-proto': 'https' }
        }),
        app.inject({
          method: 'GET',
          url: '/api/storefront',
          headers: { 'x-custom-domain': 'teststore.example.com', 'x-forwarded-proto': 'https' }
        }),
        app.inject({ method: 'GET', url: `/api/menu?branchId=${testBranch!.id}` })
      ]);
      for (const rej of selectorRejections) {
        expect(rej.statusCode).toBe(404);
      }

      // Kampot Coffee menu excludes teststore items
      const kampotMenu = await app.inject({ method: 'GET', url: '/api/menu' });
      expect(kampotMenu.statusCode).toBe(200);
      expect(
        (kampotMenu.json().products as Array<{ slug: string }>).some(
          (p) => p.slug === 'teststore-secret-brew'
        )
      ).toBe(false);

      // Verify ordinary store operations work WITHOUT any SaaS subscription or renewal row
      await db.delete(merchantSubscriptions).where(eq(merchantSubscriptions.merchantId, KAMPOT_MERCHANT_ID));

      const kampotLocsRes = await app.inject({ method: 'GET', url: '/api/locations' });
      const kampotLocs = kampotLocsRes.json().locations as PickupLocationDto[];
      const branch1 = kampotLocs[0]!;
      const branch2 = kampotLocs[1]!;

      const extraBranchRes = await app.inject({
        method: 'POST',
        url: '/api/staff/locations',
        headers: { cookie: kampotAdminCookie },
        payload: {
          slug: 'kampot-no-plan-branch',
          name: 'Kampot Coffee — Chbar Ampov Pop-up',
          district: 'Chbar Ampov',
          address: 'National Road 1, Phnom Penh',
          pickupInstructions: 'Main kiosk counter',
          operatingHoursText: '07:00 - 20:00',
          latitude: 11.531,
          longitude: 104.956
        }
      });
      expect(extraBranchRes.statusCode).toBe(201);

      const branchStaffRes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { cookie: kampotAdminCookie },
        payload: {
          email: 'barista-b1@coffee.local',
          displayName: 'Branch 1 Barista',
          role: 'staff',
          roleKey: 'barista',
          branchScopeMode: 'selected_branches',
          branchIds: [branch1.id],
          password: 'Branch1Pass#2026!'
        }
      });
      expect(branchStaffRes.statusCode).toBe(201);
      const branch1BaristaCookie = await signInWeb(app, 'barista-b1@coffee.local', 'Branch1Pass#2026!');

      // Guest places an order at Branch 1 and Branch 2 on Kampot Coffee without a SaaS subscription
      const firstProduct = (kampotMenu.json().products as Array<{ id: string; slug: string }>)[0]!;
      const detail = (
        await app.inject({ method: 'GET', url: `/api/menu/${firstProduct.slug}?branchId=${branch1.id}` })
      ).json().product as ProductDetailDto;
      const defaultOptIds = detail.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced && g.defaultOptionValueId)
        .map((g) => g.defaultOptionValueId!);

      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Kampot Guest', phone: '+855 12 333 444' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: firstProduct.id, branchId: branch1.id, quantity: 1, optionValueIds: defaultOptIds }
      });
      const ord1Res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: { pickupName: 'Kampot B1', contactPhone: '+855 12 333 444', pickupLocationId: branch1.id }
      });
      expect(ord1Res.statusCode).toBe(201);
      const ord1 = ord1Res.json().order as OrderDto;

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: firstProduct.id, branchId: branch2.id, quantity: 1, optionValueIds: defaultOptIds }
      });
      const ord2 = (
        await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: guestCookie },
          payload: { pickupName: 'Kampot B2', contactPhone: '+855 12 333 444', pickupLocationId: branch2.id }
        })
      ).json().order as OrderDto;

      // Record cash payments via admin so orders enter paid queue
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord1.id}/record-manual-payment`,
        headers: { cookie: kampotAdminCookie },
        payload: { method: 'cash' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord2.id}/record-manual-payment`,
        headers: { cookie: kampotAdminCookie },
        payload: { method: 'cash' }
      });

      const b1Adv = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord1.id}/status`,
        headers: { cookie: branch1BaristaCookie },
        payload: { status: 'preparing' }
      });
      expect(b1Adv.statusCode).toBe(200);

      const b2Adv = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord2.id}/status`,
        headers: { cookie: branch1BaristaCookie },
        payload: { status: 'preparing' }
      });
      expect(b2Adv.statusCode).toBe(404);
      expect(b2Adv.json().error.code).toBe('ORDER_NOT_FOUND');
    });

    it('3. enforces D1 immediate paid transition, D2 Stripe Sandbox revenue exclusion, CutLuy staff verify, and manual cash/reversal verification ledger', async () => {
      const custReg = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'payer@example.com',
          password: 'KampotPay#2026!',
          name: 'Payer Customer'
        }
      });
      const custCookie = extractCookieHeader(custReg.headers['set-cookie']);
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      const espresso = (
        await app.inject({ method: 'GET', url: '/api/menu/espresso' })
      ).json().product as ProductDetailDto;
      const sweet0 = espresso.optionGroups
        .find((g) => g.code === 'sweetness')!
        .values.find((v) => v.code === '0')!.id;

      const createOrder = async (name: string) => {
        await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: custCookie },
          payload: { productId: espresso.id, quantity: 1, optionValueIds: [sweet0] }
        });
        return (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: custCookie },
            payload: { pickupName: name, contactPhone: '+855 12 111 222' }
          })
        ).json().order as OrderDto;
      };

      // --- A. Stripe Sandbox (D1 paid -> barista queue works; D2 excluded from revenue & blocked from verification) ---
      const sandboxOrder = await createOrder('Sandbox Order');
      const pi = (
        await app.inject({
          method: 'POST',
          url: `/api/orders/${sandboxOrder.id}/payment-intent`,
          headers: { cookie: custCookie }
        })
      ).json() as PaymentIntentResponseDto;

      const piEvt = stripeGateway.buildSignedWebhook(
        'evt_d1_sandbox_paid',
        'payment_intent.succeeded',
        { id: pi.paymentIntentId, amount: sandboxOrder.totalCents },
        env.STRIPE_WEBHOOK_SECRET
      );
      await app.inject({
        method: 'POST',
        url: '/api/webhooks/stripe',
        headers: { 'content-type': 'application/json', 'stripe-signature': piEvt.header },
        payload: piEvt.payload
      });

      // Playable through barista queue (paid -> preparing -> ready_for_pickup -> completed)
      for (const nextStatus of ['preparing', 'ready_for_pickup', 'completed'] as const) {
        const step = await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${sandboxOrder.id}/status`,
          headers: { cookie: adminCookie },
          payload: { status: nextStatus }
        });
        expect(step.statusCode).toBe(200);
      }

      const fetchedSandbox = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${sandboxOrder.id}`,
          headers: { cookie: custCookie }
        })
      ).json().order as OrderDto;
      expect(fetchedSandbox.paymentClassification).toBe('simulated_sandbox');
      expect(fetchedSandbox.verificationStatus).toBe('simulated_not_real');

      // Staff cannot verify or convert a Stripe Sandbox order as real money
      const tryVerifySandbox = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${sandboxOrder.id}/verify-payment`,
        headers: { cookie: adminCookie },
        payload: { note: 'Attempt to verify test payment' }
      });
      expect(tryVerifySandbox.statusCode).toBe(409);
      expect(tryVerifySandbox.json().error.code).toBe('SANDBOX_CANNOT_BE_VERIFIED');

      const tryManualSandbox = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${sandboxOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash' }
      });
      expect(tryManualSandbox.statusCode).toBe(409);
      expect(tryManualSandbox.json().error.code).toBe('SANDBOX_CANNOT_BE_CONVERTED');

      // Excluded from customer verified spend
      const custDirAfterSandbox = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/customers?search=payer@example.com',
          headers: { cookie: adminCookie }
        })
      ).json() as AdminCustomersListResponseDto;
      expect(custDirAfterSandbox.users[0]).toMatchObject({
        ordersCount: 1,
        paidOrdersCount: 0,
        totalSpentCents: 0
      });

      // --- B. CutLuy KHQR (D1 immediate paid + provider_evidence_received -> staff verifies to staff_verified) ---
      const cutluyOrder = await createOrder('CutLuy Order');
      const clPay = (
        await app.inject({
          method: 'POST',
          url: `/api/orders/${cutluyOrder.id}/cutluy-payment`,
          headers: { cookie: custCookie }
        })
      ).json() as CutluyPaymentResponseDto;

      const clEvt = cutluyGateway.buildSignedWebhook({
        eventId: 'evt_cl_d1_completed',
        type: 'payment.completed',
        payment: {
          id: clPay.cutluyPaymentId,
          status: 'paid',
          amount: (cutluyOrder.totalCents / 100).toFixed(2)
        },
        secret: env.CUTLUY_WEBHOOK_SECRET!
      });
      const clWebhookRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/cutluy',
        headers: {
          'content-type': 'application/json',
          'x-cutluy-event': clEvt.eventHeader,
          'x-cutluy-signature': clEvt.signatureHeader
        },
        payload: clEvt.payload
      });
      expect(clWebhookRes.statusCode).toBe(200);

      const clAfterWebhook = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${cutluyOrder.id}`,
          headers: { cookie: custCookie }
        })
      ).json().order as OrderDto;
      expect(clAfterWebhook.status).toBe('paid');
      expect(clAfterWebhook.paymentClassification).toBe('real_external');
      expect(clAfterWebhook.verificationStatus).toBe('provider_evidence_received');

      // Not counted as verified real spend until staff verification
      const custDirBeforeVerify = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/customers?search=payer@example.com',
          headers: { cookie: adminCookie }
        })
      ).json() as AdminCustomersListResponseDto;
      expect(custDirBeforeVerify.users[0]!.paidOrdersCount).toBe(0);

      const verifyRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${cutluyOrder.id}/verify-payment`,
        headers: { cookie: adminCookie },
        payload: { externalReference: 'ABA-TXN-8891', note: 'Confirmed in ABA Business' }
      });
      expect(verifyRes.statusCode).toBe(200);
      expect(verifyRes.json().verification.verificationStatus).toBe('staff_verified');

      // Duplicate webhook must remain idempotent and NOT downgrade staff_verified
      const clDup = await app.inject({
        method: 'POST',
        url: '/api/webhooks/cutluy',
        headers: {
          'content-type': 'application/json',
          'x-cutluy-event': clEvt.eventHeader,
          'x-cutluy-signature': clEvt.signatureHeader
        },
        payload: clEvt.payload
      });
      expect(clDup.statusCode).toBe(200);
      expect(clDup.json().duplicate).toBe(true);

      const clVerifiedOrder = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${cutluyOrder.id}`,
          headers: { cookie: custCookie }
        })
      ).json().order as OrderDto;
      expect(clVerifiedOrder.verificationStatus).toBe('staff_verified');

      // --- C. Manual Cash Payment & Reversal Ledger ---
      const cashOrder = await createOrder('Cash Order');
      const manualRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${cashOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash', note: 'Paid crisp USD notes at register' }
      });
      expect(manualRes.statusCode).toBe(201);
      expect(manualRes.json().verification).toMatchObject({
        action: 'record_manual',
        method: 'cash',
        verificationStatus: 'staff_verified'
      });

      const custDirVerifiedTwo = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/customers?search=payer@example.com',
          headers: { cookie: adminCookie }
        })
      ).json() as AdminCustomersListResponseDto;
      expect(custDirVerifiedTwo.users[0]).toMatchObject({
        ordersCount: 3,
        paidOrdersCount: 2,
        totalSpentCents: cutluyOrder.totalCents + cashOrder.totalCents
      });

      const reverseRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${cashOrder.id}/correct-payment`,
        headers: { cookie: adminCookie },
        payload: { action: 'reverse', note: 'Customer requested cash refund' }
      });
      expect(reverseRes.statusCode).toBe(200);
      expect(reverseRes.json().verification.verificationStatus).toBe('reversed');

      const ledgerRes = await app.inject({
        method: 'GET',
        url: `/api/staff/orders/${cashOrder.id}/payment-verifications`,
        headers: { cookie: adminCookie }
      });
      expect(ledgerRes.statusCode).toBe(200);
      expect(ledgerRes.json().verifications).toHaveLength(2);

      const custDirAfterReverse = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/customers?search=payer@example.com',
          headers: { cookie: adminCookie }
        })
      ).json() as AdminCustomersListResponseDto;
      expect(custDirAfterReverse.users[0]).toMatchObject({
        paidOrdersCount: 1,
        totalSpentCents: cutluyOrder.totalCents
      });
    });

    it('4. supports Email OTP, TOTP MFA + recovery codes, session revocation, guest KHR checkout, Khmer localization, and privacy export/anonymization without Apple sign-in', async () => {
      // Apple sign-in explicitly disabled
      const providersRes = await app.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(providersRes.json().apple).toBe(false);
      expect(providersRes.json().emailOtp).toBe(true);

      // Email OTP login
      const otpSend = await app.inject({
        method: 'POST',
        url: '/api/auth/otp/send',
        payload: { email: 'otpuser@example.com', purpose: 'login' }
      });
      expect(otpSend.statusCode).toBe(200);
      const otpEmailText = emailSender.genericEmails.at(-1)?.text ?? '';
      const otpCode = otpEmailText.match(/\b(\d{6})\b/)?.[1];
      expect(otpCode).toMatch(/^\d{6}$/);

      const otpVerify = await app.inject({
        method: 'POST',
        url: '/api/auth/otp/verify',
        payload: { email: 'otpuser@example.com', code: otpCode }
      });
      expect(otpVerify.statusCode).toBe(200);
      const otpCookie = extractCookieHeader(otpVerify.headers['set-cookie']);

      // TOTP MFA setup + confirm + verify (TOTP & recovery code)
      const mfaSetup = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/setup',
        headers: { cookie: otpCookie }
      });
      expect(mfaSetup.statusCode).toBe(200);
      const setupData = mfaSetup.json() as { secret: string; recoveryCodes: string[] };
      expect(setupData.recoveryCodes.length).toBeGreaterThanOrEqual(8);

      const totpNow = generateTotpCode(setupData.secret);
      const mfaConfirm = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/confirm',
        headers: { cookie: otpCookie },
        payload: { code: totpNow }
      });
      expect(mfaConfirm.statusCode).toBe(200);
      expect(mfaConfirm.json().enabled).toBe(true);

      const mfaVerifyTotp = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/verify',
        headers: { cookie: otpCookie },
        payload: { code: generateTotpCode(setupData.secret) }
      });
      expect(mfaVerifyTotp.statusCode).toBe(200);
      expect(mfaVerifyTotp.json().method).toBe('totp');

      const mfaVerifyRecovery = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/verify',
        headers: { cookie: otpCookie },
        payload: { code: setupData.recoveryCodes[0] }
      });
      expect(mfaVerifyRecovery.statusCode).toBe(200);
      expect(mfaVerifyRecovery.json().method).toBe('recovery_code');

      // Session list & revoke
      const sessionsRes = await app.inject({
        method: 'GET',
        url: '/api/auth/sessions',
        headers: { cookie: otpCookie }
      });
      expect(sessionsRes.statusCode).toBe(200);
      const sessionList = sessionsRes.json().sessions as Array<{ id: string }>;
      expect(sessionList.length).toBeGreaterThanOrEqual(1);

      const revokeRes = await app.inject({
        method: 'DELETE',
        url: `/api/auth/sessions/${sessionList[0]!.id}`,
        headers: { cookie: otpCookie }
      });
      expect(revokeRes.statusCode).toBe(200);

      // Khmer localization on product catalog
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const staffMenu = await app.inject({
        method: 'GET',
        url: '/api/staff/menu',
        headers: { cookie: adminCookie }
      });
      const firstCategoryId = staffMenu.json().categories[0].id as string;

      const kmProdRes = await app.inject({
        method: 'POST',
        url: '/api/staff/products',
        headers: { cookie: adminCookie },
        payload: {
          categoryId: firstCategoryId,
          slug: 'kampot-palm-latte',
          name: 'Kampot Palm Sugar Latte',
          description: 'Espresso sweetened with golden Kampot palm nectar.',
          basePriceCents: 450,
          temperatureMode: 'iced_only',
          translationsJson: {
            km: { name: 'កាហ្វេទឹកដោះគោស្ករត្នោតកំពត' }
          }
        }
      });
      expect(kmProdRes.statusCode).toBe(201);
      const kmProdId = kmProdRes.json().product.id as string;

      const kmMenuRes = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { 'x-locale': 'km' }
      });
      const kmProduct = (kmMenuRes.json().products as Array<{ id: string; name: string }>).find(
        (p) => p.id === kmProdId
      );
      expect(kmProduct?.name).toBe('កាហ្វេទឹកដោះគោស្ករត្នោតកំពត');

      // Guest checkout with KHR currency conversion snapshot
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Sophea Guest', phone: '+855 12 777 888', preferredLocale: 'km' }
      });
      expect(guestRes.statusCode).toBe(201);
      expect(guestRes.json().customer.isGuest).toBe(true);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: kmProdId, quantity: 1, optionValueIds: [] }
      });
      const khrOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Sophea Guest',
          contactPhone: '+855 12 777 888',
          checkoutCurrency: 'KHR'
        }
      });
      expect(khrOrderRes.statusCode).toBe(201);
      const khrOrder = khrOrderRes.json().order as OrderDto;
      expect(khrOrder.checkoutCurrency).toBe('KHR');
      expect(khrOrder.exchangeRateKhrPerUsd).toBe(4100);
      expect(khrOrder.checkoutTotalMinor).toBe(convertUsdCentsToKhrRiel(khrOrder.totalCents, 4100));

      // Record manual cash so financial record exists before privacy deletion
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${khrOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash' }
      });

      // Privacy overview -> consent opt-in -> export -> anonymization preserving financial history
      const overview0 = await app.inject({
        method: 'GET',
        url: '/api/privacy/overview',
        headers: { cookie: guestCookie }
      });
      expect(overview0.statusCode).toBe(200);
      expect(overview0.json().marketingConsentStatus).toBe('not_asked');

      const consentUpdate = await app.inject({
        method: 'PATCH',
        url: '/api/privacy/consent',
        headers: { cookie: guestCookie },
        payload: { marketingConsentStatus: 'opted_in', channel: 'all' }
      });
      expect(consentUpdate.statusCode).toBe(200);
      expect(consentUpdate.json().marketingConsentStatus).toBe('opted_in');

      const exportRes = await app.inject({
        method: 'POST',
        url: '/api/privacy/export',
        headers: { cookie: guestCookie }
      });
      expect(exportRes.statusCode).toBe(200);
      expect(exportRes.json().export.orders).toHaveLength(1);
      expect(exportRes.json().export.consentEvents.length).toBeGreaterThanOrEqual(1);

      const delRes = await app.inject({
        method: 'POST',
        url: '/api/privacy/delete',
        headers: { cookie: guestCookie },
        payload: { confirmPhrase: 'ANONYMIZE', reason: 'Test deletion request' }
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().ok).toBe(true);

      // Financial order & payment rows preserved with PII scrubbed
      const [persistedOrder] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, khrOrder.id))
        .limit(1);
      expect(persistedOrder?.pickupName).toBe('Anonymized Pickup');
      expect(persistedOrder?.contactPhone).toBeNull();
      expect(persistedOrder?.totalCents).toBe(khrOrder.totalCents);

      const [persistedPayment] = await db
        .select()
        .from(payments)
        .where(eq(payments.orderId, khrOrder.id))
        .limit(1);
      expect(persistedPayment?.verificationStatus).toBe('staff_verified');

      const verifRows = await db
        .select()
        .from(paymentVerifications)
        .where(eq(paymentVerifications.orderId, khrOrder.id));
      expect(verifRows).toHaveLength(1);
    });

    it('5. exercises the custom RBAC engine lifecycle, implied permissions, bilingual search, CSV import/export, reorder, and banner schedules', async () => {
      await reconcileDomain1State(db);
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const baristaCookie = await signInWeb(app, env.SEED_STAFF_EMAIL, env.SEED_STAFF_PASSWORD);

      const initialRolesRes = await app.inject({
        method: 'GET',
        url: '/api/staff/roles',
        headers: { cookie: adminCookie }
      });
      expect(initialRolesRes.statusCode).toBe(200);
      const initialRoles = initialRolesRes.json().roles as MerchantRoleDto[];
      expect(initialRoles.map((r) => r.roleKey)).toEqual(
        expect.arrayContaining([
          'merchant_owner',
          'branch_manager',
          'cashier',
          'barista',
          'accountant'
        ])
      );

      const baristaRole = initialRoles.find((r) => r.roleKey === 'barista')!;
      expect(baristaRole.members?.length).toBeGreaterThanOrEqual(1);
      const baristaMember = baristaRole.members![0]!;

      // OPA engine metadata & live Rego evaluation endpoint
      const opaPolicyRes = await app.inject({
        method: 'GET',
        url: '/api/staff/roles/opa-policy',
        headers: { cookie: adminCookie }
      });
      expect(opaPolicyRes.statusCode).toBe(200);
      expect(opaPolicyRes.json()).toMatchObject({
        engine: 'open-policy-agent',
        mode: 'wasm',
        package: 'coffee.rbac'
      });
      expect(String(opaPolicyRes.json().regoSource)).toContain('package coffee.rbac');

      const opaAllowRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles/opa-evaluate',
        headers: { cookie: adminCookie },
        payload: {
          roleId: baristaRole.id,
          permission: 'orders.fulfill'
        }
      });
      expect(opaAllowRes.statusCode).toBe(200);
      expect(opaAllowRes.json()).toMatchObject({
        allow: true,
        denyCode: null,
        legacyStaffRole: 'staff',
        engine: 'open-policy-agent',
        mode: 'wasm'
      });

      const opaDenyRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles/opa-evaluate',
        headers: { cookie: adminCookie },
        payload: {
          roleId: baristaRole.id,
          permission: 'payments.verify'
        }
      });
      expect(opaDenyRes.statusCode).toBe(200);
      expect(opaDenyRes.json()).toMatchObject({
        allow: false,
        denyCode: 'PERMISSION_DENIED',
        engine: 'open-policy-agent'
      });

      // System role permissions are immutable, while display color & description can change
      const lockedPermRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/roles/${baristaRole.id}`,
        headers: { cookie: adminCookie },
        payload: { permissions: ['orders.read', 'payments.verify'] }
      });
      expect(lockedPermRes.statusCode).toBe(400);
      expect(lockedPermRes.json().error.code).toBe('SYSTEM_ROLE_IMMUTABLE');

      const updateSystemDisplayRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/roles/${baristaRole.id}`,
        headers: { cookie: adminCookie },
        payload: { color: '#14B8A6', description: 'Pickup & beverage station' }
      });
      expect(updateSystemDisplayRes.statusCode).toBe(200);
      expect((updateSystemDisplayRes.json().role as MerchantRoleDto).color).toBe('#14B8A6');

      // Create custom role with implied permissions (orders.fulfill -> orders.cancel, orders.issue_alert)
      const createCustomRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles',
        headers: { cookie: adminCookie },
        payload: {
          name: 'Shift Supervisor',
          description: 'Lead barista with queue & banner permissions',
          color: '#EC4899',
          permissions: [
            'orders.read',
            'orders.fulfill',
            'catalog.availability.toggle',
            'catalog.promotions.manage'
          ]
        }
      });
      expect(createCustomRes.statusCode).toBe(201);
      const shiftSupervisorRole = createCustomRes.json().role as MerchantRoleDto;
      expect(shiftSupervisorRole.isSystem).toBe(false);
      expect(shiftSupervisorRole.color).toBe('#EC4899');
      expect(shiftSupervisorRole.permissions).toEqual(
        expect.arrayContaining([
          'orders.read',
          'orders.fulfill',
          'orders.cancel',
          'orders.issue_alert',
          'catalog.promotions.manage'
        ])
      );
      expect(shiftSupervisorRole.permissions).not.toContain('merchant.roles.manage');

      // Reassign barista to custom role "Shift Supervisor"
      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${shiftSupervisorRole.id}/members`,
        headers: { cookie: adminCookie },
        payload: { membershipId: baristaMember.membershipId }
      });
      expect(assignRes.statusCode).toBe(200);
      expect((assignRes.json().role as MerchantRoleDto).memberCount).toBe(1);

      // Barista can now manage promo banners, yet cannot create roles
      const supervisorBannerRes = await app.inject({
        method: 'POST',
        url: '/api/staff/banners',
        headers: { cookie: baristaCookie },
        payload: {
          slug: 'shift-lead-promo',
          alt: 'Matcha Weekend Special',
          subtitle: 'Limited Kampot Roast',
          ctaLabel: 'Explore Matcha',
          ctaAriaLabel: 'Explore Matcha drinks',
          theme: 'espresso',
          actionType: 'category',
          actionTarget: 'signature-coffee',
          isActive: true,
          sortOrder: 15
        }
      });
      expect(supervisorBannerRes.statusCode).toBe(201);

      const deniedRoleCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles',
        headers: { cookie: baristaCookie },
        payload: { name: 'Shadow Owner', permissions: ['merchant.roles.manage'] }
      });
      expect(deniedRoleCreateRes.statusCode).toBe(403);
      expect(deniedRoleCreateRes.json().error.code).toBe('PERMISSION_DENIED');

      // Deleting role with active member is blocked, then allowed after reassigning back
      const blockedDeleteRes = await app.inject({
        method: 'DELETE',
        url: `/api/staff/roles/${shiftSupervisorRole.id}`,
        headers: { cookie: adminCookie }
      });
      expect(blockedDeleteRes.statusCode).toBe(409);
      expect(blockedDeleteRes.json().error.code).toBe('ROLE_HAS_MEMBERS');

      const restoreBaristaRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${baristaRole.id}/members`,
        headers: { cookie: adminCookie },
        payload: { membershipId: baristaMember.membershipId }
      });
      expect(restoreBaristaRes.statusCode).toBe(200);

      const deleteCustomRes = await app.inject({
        method: 'DELETE',
        url: `/api/staff/roles/${shiftSupervisorRole.id}`,
        headers: { cookie: adminCookie }
      });
      expect(deleteCustomRes.statusCode).toBe(200);
      expect(deleteCustomRes.json().ok).toBe(true);

      // Removing a member from a role unassigns their role without deactivating their account or sessions
      const removeFromRoleRes = await app.inject({
        method: 'DELETE',
        url: `/api/staff/roles/${baristaRole.id}/members/${baristaMember.membershipId}`,
        headers: { cookie: adminCookie }
      });
      expect(removeFromRoleRes.statusCode).toBe(200);
      expect(
        (removeFromRoleRes.json().role as MerchantRoleDto).members?.some(
          (m) => m.membershipId === baristaMember.membershipId
        )
      ).toBe(false);

      const staffListAfterRemove = await app.inject({
        method: 'GET',
        url: '/api/staff/users',
        headers: { cookie: adminCookie }
      });
      expect(staffListAfterRemove.statusCode).toBe(200);
      const removedMemberAccount = (
        staffListAfterRemove.json().users as Array<{
          id: string;
          isActive: boolean;
          roleKey?: string;
        }>
      ).find((u) => u.id === baristaMember.userId);
      expect(removedMemberAccount).toBeDefined();
      expect(removedMemberAccount?.isActive).toBe(true);
      expect(removedMemberAccount?.roleKey).toBeUndefined();

      // Account login session remains valid while staff routes reject until reassigned
      const meAfterRemove = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: baristaCookie }
      });
      expect(meAfterRemove.statusCode).toBe(200);

      const staffDeniedAfterRemove = await app.inject({
        method: 'GET',
        url: '/api/staff/orders',
        headers: { cookie: baristaCookie }
      });
      expect(staffDeniedAfterRemove.statusCode).toBe(403);
      expect(staffDeniedAfterRemove.json().error.code).toBe('MERCHANT_MEMBERSHIP_REQUIRED');

      const reassignBaristaRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${baristaRole.id}/members`,
        headers: { cookie: adminCookie },
        payload: { userId: baristaMember.userId }
      });
      expect(reassignBaristaRes.statusCode).toBe(200);
      expect(
        (reassignBaristaRes.json().role as MerchantRoleDto).members?.some(
          (m) => m.membershipId === baristaMember.membershipId
        )
      ).toBe(true);

      // Domain 2: CSV bulk import/export, bilingual Khmer search, reorder & expired banner schedule filtering
      const importRes = await app.inject({
        method: 'POST',
        url: '/api/staff/catalog/import',
        headers: { cookie: adminCookie },
        payload: {
          rows: [
            {
              slug: 'csv-iced-latte',
              name: 'CSV Signature Latte',
              description: 'Palm sugar double espresso over ice',
              categorySlug: 'signature-coffee',
              categoryName: 'Signature Coffee',
              basePriceCents: 450,
              temperatureMode: 'iced_only',
              isAvailable: true,
              nameKm: 'កាហ្វេទឹកដោះគោទឹកកក',
              descriptionKm: 'កាហ្វេកំពតឈ្ងុយឆ្ងាញ់'
            },
            {
              slug: 'csv-kampot-tea',
              name: 'Kampot Lemon Tea',
              description: 'Fresh iced lime black tea',
              categorySlug: 'refreshers',
              categoryName: 'Refreshers',
              basePriceCents: 325,
              temperatureMode: 'iced_only',
              isAvailable: true
            }
          ]
        }
      });
      expect(importRes.statusCode).toBe(200);
      expect(importRes.json()).toEqual({ createdCount: 2, updatedCount: 0, total: 2 });

      const exportRes = await app.inject({
        method: 'GET',
        url: '/api/staff/catalog/export',
        headers: { cookie: adminCookie }
      });
      expect(exportRes.statusCode).toBe(200);
      const exportedRows = exportRes.json().rows as Array<{ slug: string; nameKm: string }>;
      expect(exportedRows.find((r) => r.slug === 'csv-iced-latte')?.nameKm).toBe(
        'កាហ្វេទឹកដោះគោទឹកកក'
      );

      // Create an already-expired promo banner to confirm storefront hides expired slides
      const expiredBannerRes = await app.inject({
        method: 'POST',
        url: '/api/staff/banners',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'expired-promo',
          alt: 'Expired New Year Promo',
          ctaLabel: 'Expired',
          ctaAriaLabel: 'Expired',
          theme: 'cream',
          actionType: 'link',
          actionTarget: '/menu',
          isActive: true,
          sortOrder: 99,
          endsAt: new Date(Date.now() - 60_000).toISOString()
        }
      });
      expect(expiredBannerRes.statusCode).toBe(201);

      const kmSearchRes = await app.inject({
        method: 'GET',
        url: `/api/menu?search=${encodeURIComponent('កាហ្វេទឹកដោះគោ')}`
      });
      expect(kmSearchRes.statusCode).toBe(200);
      const searchedProducts = kmSearchRes.json().products as Array<{ id: string; slug: string }>;
      expect(searchedProducts.some((p) => p.slug === 'csv-iced-latte')).toBe(true);

      const fullMenuRes = await app.inject({
        method: 'GET',
        url: '/api/menu'
      });
      expect(fullMenuRes.statusCode).toBe(200);
      const liveBanners = fullMenuRes.json().banners as PromoBannerDto[];
      expect(liveBanners.some((b) => b.slug === 'shift-lead-promo')).toBe(true);
      expect(liveBanners.some((b) => b.slug === 'expired-promo')).toBe(false);

      const allMenuProducts = fullMenuRes.json().products as Array<{ id: string }>;
      const reorderRes = await app.inject({
        method: 'POST',
        url: '/api/staff/catalog/reorder',
        headers: { cookie: adminCookie },
        payload: {
          kind: 'products',
          orderedIds: allMenuProducts.slice(0, 3).map((p) => p.id).reverse()
        }
      });
      expect(reorderRes.statusCode).toBe(200);
      expect(reorderRes.json()).toMatchObject({ ok: true, count: 3 });

      // Platform owners must never appear in the Users / Customers staff page
      const [platformOwnerAuth] = await db
        .insert(authUsers)
        .values({
          id: 'platform-owner-test-user',
          name: 'Platform Owner Hidden',
          email: 'platform-owner-hidden@coffee.local',
          emailVerified: true,
          role: 'customer'
        })
        .returning({ id: authUsers.id });
      const [platformOwnerCust] = await db
        .insert(customers)
        .values({
          betterAuthUserId: platformOwnerAuth!.id,
          displayName: 'Platform Owner Hidden'
        })
        .returning({ id: customers.id });
      await db.insert(platformRoleAssignments).values({
        authUserId: platformOwnerAuth!.id,
        role: 'platform_super_admin',
        isActive: true
      });

      const hiddenListRes = await app.inject({
        method: 'GET',
        url: '/api/staff/customers?search=platform-owner-hidden',
        headers: { cookie: adminCookie }
      });
      expect(hiddenListRes.statusCode).toBe(200);
      expect((hiddenListRes.json() as AdminCustomersListResponseDto).users).toHaveLength(0);

      const hiddenDetailRes = await app.inject({
        method: 'GET',
        url: `/api/staff/customers/${platformOwnerCust!.id}`,
        headers: { cookie: adminCookie }
      });
      expect(hiddenDetailRes.statusCode).toBe(404);
    });

    it('6. runs Domain 2 Slice 1 end-to-end: catalog/category/modifier edits, Branch A vs Branch B menu visibility without product duplication, cart add & branch-switch revalidation, order/receipt snapshot immutability, and second-merchant catalog isolation', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      // 1. Inspect seeded Kampot Coffee branches & option groups via staff portal API
      const initialStaffMenuRes = await app.inject({
        method: 'GET',
        url: '/api/staff/menu',
        headers: { cookie: adminCookie }
      });
      expect(initialStaffMenuRes.statusCode).toBe(200);
      const initialStaffMenu = initialStaffMenuRes.json() as {
        locations: PickupLocationDto[];
        branchOverrides: BranchProductOverrideDto[];
        categories: Array<{ id: string; slug: string; name: string }>;
        products: Array<{ id: string; slug: string; name: string; categoryId: string }>;
        optionGroups: Array<{
          id: string;
          code: string;
          name: string;
          selectionType: string;
          values: Array<{ id: string; code: string; label: string; priceDeltaCents: number }>;
        }>;
      };

      const branchA = initialStaffMenu.locations.find((l) => l.slug === 'bkk1-flagship');
      const branchB = initialStaffMenu.locations.find((l) => l.slug === 'toul-kork-tk');
      expect(branchA).toBeTruthy();
      expect(branchB).toBeTruthy();

      const tempGroup = initialStaffMenu.optionGroups.find((g) => g.code === 'temperature')!;
      const sizeGroup = initialStaffMenu.optionGroups.find((g) => g.code === 'size')!;
      const milkGroup = initialStaffMenu.optionGroups.find((g) => g.code === 'milk')!;
      const sweetnessGroup = initialStaffMenu.optionGroups.find((g) => g.code === 'sweetness')!;
      expect(tempGroup && sizeGroup && milkGroup && sweetnessGroup).toBeTruthy();

      const vHot = tempGroup.values.find((v) => v.code === 'hot') ?? tempGroup.values[0]!;
      const vReg = sizeGroup.values.find((v) => v.code === 'regular') ?? sizeGroup.values[0]!;
      const vLarge = sizeGroup.values.find((v) => v.code === 'large') ?? sizeGroup.values[sizeGroup.values.length - 1]!;
      const vMilk = milkGroup.values.find((v) => v.code !== 'no_milk') ?? milkGroup.values[0]!;
      const vSweet = sweetnessGroup.values.find((v) => v.code === '50') ?? sweetnessGroup.values[0]!;

      // Authorized staff creates two categories and a single drink bound to existing modifier options
      const cat1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/categories',
        headers: { cookie: adminCookie },
        payload: { name: 'Slice 1 Signatures', slug: 'slice1-signatures', sortOrder: 50 }
      });
      expect(cat1Res.statusCode).toBe(201);
      const cat1Id = cat1Res.json().category.id as string;

      const cat2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/categories',
        headers: { cookie: adminCookie },
        payload: { name: 'Slice 1 Seasonal', slug: 'slice1-seasonal', sortOrder: 51 }
      });
      expect(cat2Res.statusCode).toBe(201);
      const cat2Id = cat2Res.json().category.id as string;

      const createProdRes = await app.inject({
        method: 'POST',
        url: '/api/staff/products',
        headers: { cookie: adminCookie },
        payload: {
          categoryId: cat1Id,
          slug: 'kampot-pepper-cream-latte',
          name: 'Kampot Pepper Cream Latte',
          description: 'Double espresso topped with mildly spiced Kampot cream.',
          basePriceCents: 450,
          temperatureMode: 'hot_and_iced',
          isAvailable: true,
          optionGroupBindings: [
            { optionGroupId: tempGroup.id, isRequired: true, defaultOptionValueId: vHot.id, sortOrder: 1 },
            { optionGroupId: sizeGroup.id, isRequired: true, defaultOptionValueId: vReg.id, sortOrder: 2 },
            { optionGroupId: milkGroup.id, isRequired: true, defaultOptionValueId: vMilk.id, sortOrder: 3 },
            { optionGroupId: sweetnessGroup.id, isRequired: true, defaultOptionValueId: vSweet.id, sortOrder: 4 }
          ]
        }
      });
      expect(createProdRes.statusCode).toBe(201);
      const createdProduct = createProdRes.json().product as ProductDetailDto;
      const productId = createdProduct.id;

      // Edit category & modifier option price before customer orders
      const editInitialRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${productId}`,
        headers: { cookie: adminCookie },
        payload: {
          categoryId: cat2Id,
          name: 'Kampot Pepper Velvet Latte'
        }
      });
      expect(editInitialRes.statusCode).toBe(200);
      expect((editInitialRes.json().product as ProductDetailDto).categoryId).toBe(cat2Id);

      // 2. Offer drink at Branch A and hide it at Branch B without duplicating the products row
      const hideBRes = await app.inject({
        method: 'PUT',
        url: `/api/staff/locations/${branchB!.id}/products/${productId}`,
        headers: { cookie: adminCookie },
        payload: { isAvailable: false }
      });
      expect(hideBRes.statusCode).toBe(200);
      expect(hideBRes.json().override).toMatchObject({
        branchId: branchB!.id,
        productId,
        isAvailable: false
      });

      const afterOverrideStaffMenuRes = await app.inject({
        method: 'GET',
        url: '/api/staff/menu',
        headers: { cookie: adminCookie }
      });
      expect(afterOverrideStaffMenuRes.statusCode).toBe(200);
      const afterOverrideMenu = afterOverrideStaffMenuRes.json() as {
        products: Array<{ id: string; slug: string }>;
        branchOverrides: BranchProductOverrideDto[];
      };
      expect(afterOverrideMenu.products.filter((p) => p.id === productId)).toHaveLength(1);
      expect(
        afterOverrideMenu.branchOverrides.some(
          (ov) => ov.branchId === branchB!.id && ov.productId === productId && ov.isAvailable === false
        )
      ).toBe(true);

      // 3. Web & Telegram storefronts filter by branchId and set Cache-Control: no-store
      const [webMenuARes, webMenuBRes, webDetailBRes] = await Promise.all([
        app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA!.id}` }),
        app.inject({ method: 'GET', url: `/api/menu?branchId=${branchB!.id}` }),
        app.inject({ method: 'GET', url: `/api/menu/kampot-pepper-cream-latte?branchId=${branchB!.id}` })
      ]);
      expect(webMenuARes.statusCode).toBe(200);
      expect(webMenuARes.headers['cache-control']).toContain('no-store');
      expect((webMenuARes.json().products as ProductSummaryDto[]).some((p) => p.id === productId)).toBe(true);

      expect(webMenuBRes.statusCode).toBe(200);
      expect(webMenuBRes.headers['cache-control']).toContain('no-store');
      expect((webMenuBRes.json().products as ProductSummaryDto[]).some((p) => p.id === productId)).toBe(false);

      expect(webDetailBRes.statusCode).toBe(200);
      const detailB = webDetailBRes.json().product as ProductDetailDto;
      expect(detailB.hiddenAtBranch).toBe(true);
      expect(detailB.isAvailable).toBe(false);

      // Authenticate a Telegram Mini App user using verified initData
      const initFields: Record<string, string> = {
        auth_date: String(Math.floor(Date.now() / 1000)),
        query_id: 'Q-DOMAIN2-SLICE1',
        user: JSON.stringify({
          id: 77889911,
          first_name: 'Sokha',
          last_name: 'TMA',
          username: 'sokha_tma',
          allows_write_to_pm: true
        })
      };
      const sortedEntries = Object.entries(initFields).sort(([a], [b]) => a.localeCompare(b));
      const checkString = sortedEntries.map(([k, v]) => `${k}=${v}`).join('\n');
      const secretKey = crypto.createHmac('sha256', 'WebAppData').update(env.TELEGRAM_BOT_TOKEN).digest();
      const tmaHash = crypto.createHmac('sha256', secretKey).update(checkString).digest('hex');
      const tmaParams = new URLSearchParams();
      for (const [k, v] of sortedEntries) {
        tmaParams.set(k, v);
      }
      tmaParams.set('hash', tmaHash);

      const tmaAuthRes = await app.inject({
        method: 'POST',
        url: '/api/auth/telegram/verify',
        payload: { initData: tmaParams.toString() }
      });
      expect(tmaAuthRes.statusCode).toBe(200);
      const tmaToken = tmaAuthRes.json().sessionToken as string;
      const tmaHeaders = { authorization: `Bearer ${tmaToken}` };

      const [tmaMenuARes, tmaMenuBRes] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/m/kampot-coffee/menu?branchId=${branchA!.id}`,
          headers: tmaHeaders
        }),
        app.inject({
          method: 'GET',
          url: `/api/m/kampot-coffee/menu?branchId=${branchB!.id}`,
          headers: tmaHeaders
        })
      ]);
      expect((tmaMenuARes.json().products as ProductSummaryDto[]).some((p) => p.id === productId)).toBe(true);
      expect((tmaMenuBRes.json().products as ProductSummaryDto[]).some((p) => p.id === productId)).toBe(false);

      // Direct add to cart at Branch B is blocked with 409 ITEM_UNAVAILABLE (Web & TMA)
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Web Slice1 Guest' }
      });
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      const selectedOptionIds = [vHot.id, vLarge.id, vMilk.id, vSweet.id];
      const [webBlockedAdd, tmaBlockedAdd] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: guestCookie },
          payload: {
            productId,
            quantity: 1,
            optionValueIds: selectedOptionIds,
            branchId: branchB!.id
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/m/kampot-coffee/cart/items',
          headers: tmaHeaders,
          payload: {
            productId,
            quantity: 1,
            optionValueIds: selectedOptionIds,
            branchId: branchB!.id
          }
        })
      ]);
      expect(webBlockedAdd.statusCode).toBe(409);
      expect(webBlockedAdd.json().error.code).toBe('ITEM_UNAVAILABLE');
      expect(tmaBlockedAdd.statusCode).toBe(409);
      expect(tmaBlockedAdd.json().error.code).toBe('ITEM_UNAVAILABLE');

      // TMA user adds drink at Branch A, then switches to Branch B -> cart revalidates invalid!
      const tmaAddARes = await app.inject({
        method: 'POST',
        url: '/api/m/kampot-coffee/cart/items',
        headers: tmaHeaders,
        payload: {
          productId,
          quantity: 1,
          optionValueIds: selectedOptionIds,
          branchId: branchA!.id
        }
      });
      expect(tmaAddARes.statusCode).toBe(201);
      const addedCart = tmaAddARes.json().cart as CartDto;
      expect(addedCart.items[0]?.isValid).toBe(true);
      const cartItemId = addedCart.items[0]!.id;

      const revalidateAtBRes = await app.inject({
        method: 'GET',
        url: `/api/m/kampot-coffee/cart?branchId=${branchB!.id}`,
        headers: tmaHeaders
      });
      expect(revalidateAtBRes.statusCode).toBe(200);
      const cartAtB = revalidateAtBRes.json().cart as CartDto;
      expect(cartAtB.items[0]?.isValid).toBe(false);
      expect(cartAtB.items[0]?.unavailableReason).toContain('not offered at');

      // Patch quantity & submit order while Branch B is selected must be blocked (409)
      const patchAtBRes = await app.inject({
        method: 'PATCH',
        url: `/api/m/kampot-coffee/cart/items/${cartItemId}`,
        headers: tmaHeaders,
        payload: { quantity: 2, branchId: branchB!.id }
      });
      expect(patchAtBRes.statusCode).toBe(409);
      expect(patchAtBRes.json().error.code).toBe('ITEM_UNAVAILABLE');

      const orderAtBRes = await app.inject({
        method: 'POST',
        url: '/api/m/kampot-coffee/orders',
        headers: tmaHeaders,
        payload: {
          pickupName: 'Sokha TMA',
          contactPhone: '+855 12 444 555',
          pickupLocationId: branchB!.id
        }
      });
      expect(orderAtBRes.statusCode).toBe(409);
      expect(orderAtBRes.json().error.code).toBe('ITEM_UNAVAILABLE');

      // Switching back to Branch A restores validity; staff hiding Branch A also invalidates cart
      const hideARes = await app.inject({
        method: 'PUT',
        url: `/api/staff/locations/${branchA!.id}/products/${productId}`,
        headers: { cookie: adminCookie },
        payload: { isAvailable: false }
      });
      expect(hideARes.statusCode).toBe(200);

      const cartAfterMenuChangeRes = await app.inject({
        method: 'GET',
        url: `/api/m/kampot-coffee/cart?branchId=${branchA!.id}`,
        headers: tmaHeaders
      });
      expect((cartAfterMenuChangeRes.json().cart as CartDto).items[0]?.isValid).toBe(false);

      // Re-offer at Branch A (isAvailable: null inherits global true) and place order at Branch A
      const restoreARes = await app.inject({
        method: 'PUT',
        url: `/api/staff/locations/${branchA!.id}/products/${productId}`,
        headers: { cookie: adminCookie },
        payload: { isAvailable: null }
      });
      expect(restoreARes.statusCode).toBe(200);

      const placeOrderARes = await app.inject({
        method: 'POST',
        url: '/api/m/kampot-coffee/orders',
        headers: tmaHeaders,
        payload: {
          pickupName: 'Sokha TMA',
          contactPhone: '+855 12 444 555',
          pickupLocationId: branchA!.id
        }
      });
      expect(placeOrderARes.statusCode).toBe(201);
      const placedOrder = placeOrderARes.json().order as OrderDto;
      const originalUnitTotalCents = placedOrder.items[0]!.unitTotalCents;
      const originalTotalCents = placedOrder.totalCents;
      const originalLargeLabel = vLarge.label;
      const originalLargeDelta = vLarge.priceDeltaCents;
      const originalBranchAName = branchA!.name;
      const originalBranchAAddress = branchA!.address;

      const markPaidRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${placedOrder.id}/record-manual-payment`,
        headers: { cookie: adminCookie },
        payload: { method: 'cash' }
      });
      expect(markPaidRes.statusCode).toBe(201);

      // 4. Edit product name, base price, availability, modifier price, and branch details -> historical order snapshot intact
      const [repriceProdRes, repriceOptRes, renameBranchRes] = await Promise.all([
        app.inject({
          method: 'PATCH',
          url: `/api/staff/products/${productId}`,
          headers: { cookie: adminCookie },
          payload: {
            name: 'Post-Order Renamed Reserve Latte',
            basePriceCents: 799,
            isAvailable: false
          }
        }),
        app.inject({
          method: 'PATCH',
          url: `/api/staff/option-values/${vLarge.id}`,
          headers: { cookie: adminCookie },
          payload: {
            label: 'Extra Giant 24 oz',
            priceDeltaCents: originalLargeDelta + 200
          }
        }),
        app.inject({
          method: 'PATCH',
          url: `/api/staff/locations/${branchA!.id}`,
          headers: { cookie: adminCookie },
          payload: {
            name: 'BKK1 Flagship (Renovated)',
            address: 'Moved Address #999'
          }
        })
      ]);
      expect(repriceProdRes.statusCode).toBe(200);
      expect(repriceOptRes.statusCode).toBe(200);
      expect(renameBranchRes.statusCode).toBe(200);

      const historyOrderRes = await app.inject({
        method: 'GET',
        url: `/api/m/kampot-coffee/orders/${placedOrder.id}`,
        headers: tmaHeaders
      });
      expect(historyOrderRes.statusCode).toBe(200);
      const historyOrder = historyOrderRes.json().order as OrderDto;
      expect(historyOrder.items[0]?.productName).toBe('Kampot Pepper Velvet Latte');
      expect(historyOrder.items[0]?.unitTotalCents).toBe(originalUnitTotalCents);
      expect(historyOrder.totalCents).toBe(originalTotalCents);
      expect(historyOrder.pickupLocationName).toBe(originalBranchAName);
      expect(historyOrder.pickupLocationAddress).toBe(originalBranchAAddress);
      expect(
        historyOrder.items[0]?.options.some(
          (o) => o.optionLabel === originalLargeLabel && o.priceDeltaCents === originalLargeDelta
        )
      ).toBe(true);

      // 5. Stored second merchant isolation + cross-tenant branchId rejection (single-business boundary)
      const [srMerchant] = await db
        .insert(merchants)
        .values({ slug: 'teststore', name: 'Test', status: 'active' })
        .returning({ id: merchants.id });
      const [srBranchA] = await db
        .insert(pickupLocations)
        .values({
          merchantId: srMerchant!.id,
          slug: 'sr-branch-a',
          name: 'Test Store — Branch A',
          district: 'Chamkarmon',
          address: 'St 21, Phnom Penh',
          pickupInstructions: 'Counter A',
          operatingHoursText: '07:00 - 20:00',
          latitude: 11.5564,
          longitude: 104.9282
        })
        .returning({ id: pickupLocations.id });
      const [srCat] = await db
        .insert(categories)
        .values({ merchantId: srMerchant!.id, slug: 'roastery-classics', name: 'Roastery Classics', sortOrder: 1 })
        .returning({ id: categories.id });
      const [srProd] = await db
        .insert(products)
        .values({
          merchantId: srMerchant!.id,
          categoryId: srCat!.id,
          slug: 'roastery-isolated-brew',
          name: 'Roastery Isolated Brew',
          description: 'Must never appear inside Kampot Coffee.',
          basePriceCents: 425,
          temperatureMode: 'iced_only'
        })
        .returning({ id: products.id });

      const [kampotPublicMenu, crossBranchReject, blockedForeignMenu, blockedForeignOverride] =
        await Promise.all([
          app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA!.id}` }),
          app.inject({ method: 'GET', url: `/api/menu?branchId=${srBranchA!.id}` }),
          app.inject({ method: 'GET', url: '/api/m/teststore/menu' }),
          app.inject({
            method: 'PUT',
            url: `/api/m/teststore/staff/locations/${branchB!.id}/products/${productId}`,
            headers: { cookie: adminCookie },
            payload: { isAvailable: true }
          })
        ]);

      expect((kampotPublicMenu.json().products as ProductSummaryDto[]).some((p) => p.id === srProd!.id)).toBe(false);
      expect(crossBranchReject.statusCode).toBe(404);
      expect(crossBranchReject.json().error.code).toBe('LOCATION_NOT_FOUND');
      expect(blockedForeignMenu.statusCode).toBe(404);
      expect(blockedForeignMenu.json().error.code).toBe('MERCHANT_NOT_FOUND_OR_INACTIVE');
      expect(blockedForeignOverride.statusCode).toBe(404);
    }, 20_000);

    it('7. runs Domain 2 Slice 2 end-to-end: product recipes (BOM), allergens & dietary tags, multi-quantity modifiers, Cambodia serving windows across cart/checkout, order snapshot preservation, and second-merchant isolation', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      const staffMenuRes = await app.inject({
        method: 'GET',
        url: '/api/staff/menu',
        headers: { cookie: adminCookie }
      });
      expect(staffMenuRes.statusCode).toBe(200);
      const staffMenu = staffMenuRes.json() as {
        categories: Array<{ id: string }>;
        locations: PickupLocationDto[];
        optionGroups: Array<{
          id: string;
          code: string;
          values: Array<{
            id: string;
            code: string;
            label: string;
            priceDeltaCents: number;
            maxQuantity?: number;
            allergens?: string[];
            dietaryTags?: string[];
          }>;
        }>;
      };

      const categoryId = staffMenu.categories[0]!.id;
      const branchA = staffMenu.locations.find((l) => l.slug === 'bkk1-flagship')!;
      const tempGroup = staffMenu.optionGroups.find((g) => g.code === 'temperature')!;
      const sizeGroup = staffMenu.optionGroups.find((g) => g.code === 'size')!;
      const milkGroup = staffMenu.optionGroups.find((g) => g.code === 'milk')!;
      const addonGroup = staffMenu.optionGroups.find((g) => g.code === 'addon')!;

      const vHot = tempGroup.values.find((v) => v.code === 'hot')!;
      const vReg = sizeGroup.values.find((v) => v.code === 'regular')!;
      const vWholeMilk = milkGroup.values.find((v) => v.code === 'whole')!;
      const vExtraShot = addonGroup.values.find((v) => v.code === 'extra_shot')!;

      // Confirm seeded Slice 2 modifier metadata
      expect(vExtraShot.maxQuantity).toBe(4);
      expect(vWholeMilk.allergens).toContain('dairy');

      // Compute deterministic Cambodia UTC+7 active and closed daily HH:MM windows
      const now = new Date();
      const cambodiaNowMin = (now.getUTCHours() * 60 + now.getUTCMinutes() + 420) % 1440;
      const fmtHhMm = (m: number) => {
        const hh = String(Math.floor(m / 60)).padStart(2, '0');
        const mm = String(m % 60).padStart(2, '0');
        return `${hh}:${mm}`;
      };
      const activeFrom = fmtHhMm((cambodiaNowMin + 1440 - 60) % 1440);
      const activeUntil = fmtHhMm((cambodiaNowMin + 60) % 1440);
      const closedFrom = fmtHhMm((cambodiaNowMin + 120) % 1440);
      const closedUntil = fmtHhMm((cambodiaNowMin + 240) % 1440);

      // 1. Create drink with recipe BOM, allergens/dietary tags, and active daypart window
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/staff/products',
        headers: { cookie: adminCookie },
        payload: {
          categoryId,
          slug: 'kampot-oat-brioche-latte',
          name: 'Kampot Brioche Espresso Latte',
          description: 'Morning signature espresso with house roasted brioche crumb.',
          basePriceCents: 450,
          temperatureMode: 'hot_and_iced',
          isAvailable: true,
          allergens: ['gluten'],
          dietaryTags: ['vegetarian'],
          availableFromTime: activeFrom,
          availableUntilTime: activeUntil,
          optionGroupBindings: [
            { optionGroupId: tempGroup.id, isRequired: true, defaultOptionValueId: vHot.id, sortOrder: 1 },
            { optionGroupId: sizeGroup.id, isRequired: true, defaultOptionValueId: vReg.id, sortOrder: 2 },
            { optionGroupId: milkGroup.id, isRequired: true, defaultOptionValueId: vWholeMilk.id, sortOrder: 3 },
            { optionGroupId: addonGroup.id, isRequired: false, defaultOptionValueId: null, sortOrder: 4 }
          ],
          recipeItems: [
            {
              ingredientCode: 'kampot_beans',
              ingredientName: 'Kampot Espresso Beans',
              unit: 'g',
              quantityPerUnit: 18,
              sortOrder: 1
            },
            {
              ingredientCode: 'extra_shot_beans',
              ingredientName: 'Extra Shot Espresso Dose',
              unit: 'shot',
              quantityPerUnit: 1,
              optionValueId: vExtraShot.id,
              sortOrder: 2
            }
          ]
        }
      });
      expect(createRes.statusCode).toBe(201);
      const created = createRes.json().product as ProductDetailDto;
      expect(created.allergens).toEqual(['gluten']);
      expect(created.dietaryTags).toEqual(['vegetarian']);
      expect(created.outsideAvailabilityWindow).toBe(false);
      expect(created.availabilityWindowLabel).toBe(`${activeFrom}–${activeUntil}`);
      expect(created.recipeItems).toHaveLength(2);

      // 2. Storefront exposes allergens, dietary tags, window, and multi-qty option limit
      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/menu/${created.slug}?branchId=${branchA.id}`
      });
      expect(detailRes.statusCode).toBe(200);
      const detail = detailRes.json().product as ProductDetailDto;
      expect(detail.isAvailable).toBe(true);
      expect(detail.recipeItems).toHaveLength(2);
      const detailExtraShot = detail.optionGroups
        .find((g) => g.code === 'addon')!
        .values.find((v) => v.id === vExtraShot.id)!;
      expect(detailExtraShot.maxQuantity).toBe(4);

      // 3. Cart enforces multi-qty cap (400 OPTION_MAX_QUANTITY_EXCEEDED) & multiplies unit delta
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Slice2 Tester' }
      });
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      const tooManyShotsRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: created.id,
          quantity: 1,
          branchId: branchA.id,
          optionValueIds: [vHot.id, vReg.id, vWholeMilk.id, vExtraShot.id],
          optionQuantities: { [vExtraShot.id]: 5 }
        }
      });
      expect(tooManyShotsRes.statusCode).toBe(400);
      expect(tooManyShotsRes.json().error.code).toBe('OPTION_MAX_QUANTITY_EXCEEDED');

      const addMultiRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: {
          productId: created.id,
          quantity: 1,
          branchId: branchA.id,
          optionValueIds: [vHot.id, vReg.id, vWholeMilk.id, vExtraShot.id],
          optionQuantities: { [vExtraShot.id]: 2 }
        }
      });
      expect(addMultiRes.statusCode).toBe(201);
      const cartMulti = addMultiRes.json().cart as CartDto;
      expect(cartMulti.items[0]?.unitTotalCents).toBe(450 + 2 * vExtraShot.priceDeltaCents);
      const cartShotOpt = cartMulti.items[0]?.options.find((o) => o.optionValueId === vExtraShot.id);
      expect(cartShotOpt).toMatchObject({
        label: `2× ${vExtraShot.label}`,
        priceDeltaCents: 2 * vExtraShot.priceDeltaCents,
        quantity: 2
      });

      // 4. Switching serving window to closed marks cart invalid & blocks checkout (409 ITEM_UNAVAILABLE)
      const closeWindowRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${created.id}`,
        headers: { cookie: adminCookie },
        payload: {
          availableFromTime: closedFrom,
          availableUntilTime: closedUntil
        }
      });
      expect(closeWindowRes.statusCode).toBe(200);

      const revalidatedCartRes = await app.inject({
        method: 'GET',
        url: `/api/cart?branchId=${branchA.id}`,
        headers: { cookie: guestCookie }
      });
      expect(revalidatedCartRes.statusCode).toBe(200);
      const revalidatedCart = revalidatedCartRes.json().cart as CartDto;
      expect(revalidatedCart.items[0]?.isValid).toBe(false);
      expect(revalidatedCart.items[0]?.unavailableReason).toContain(`${closedFrom}–${closedUntil}`);

      const blockedOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Slice2 Tester',
          contactPhone: '+855 12 777 888',
          pickupLocationId: branchA.id
        }
      });
      expect(blockedOrderRes.statusCode).toBe(409);
      expect(blockedOrderRes.json().error.code).toBe('ITEM_UNAVAILABLE');

      // 5. Reopen window, place order, edit modifier price later -> snapshot preserves 2x Extra Shot
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${created.id}`,
        headers: { cookie: adminCookie },
        payload: {
          availableFromTime: activeFrom,
          availableUntilTime: activeUntil
        }
      });

      const orderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: guestCookie },
        payload: {
          pickupName: 'Slice2 Tester',
          contactPhone: '+855 12 777 888',
          pickupLocationId: branchA.id
        }
      });
      expect(orderRes.statusCode).toBe(201);
      const order = orderRes.json().order as OrderDto;
      const originalShotDelta = 2 * vExtraShot.priceDeltaCents;
      expect(order.totalCents).toBe(450 + originalShotDelta);
      expect(
        order.items[0]?.options.find(
          (o) => o.optionLabel === `2× ${vExtraShot.label}` && o.quantity === 2 && o.priceDeltaCents === originalShotDelta
        )
      ).toBeTruthy();

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/option-values/${vExtraShot.id}`,
        headers: { cookie: adminCookie },
        payload: { priceDeltaCents: vExtraShot.priceDeltaCents + 150, label: 'Triple Shot Repriced' }
      });

      const persistedOrderRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${order.id}`,
        headers: { cookie: guestCookie }
      });
      expect(persistedOrderRes.statusCode).toBe(200);
      const persistedOrder = persistedOrderRes.json().order as OrderDto;
      expect(
        persistedOrder.items[0]?.options.some(
          (o) => o.optionLabel === `2× ${vExtraShot.label}` && o.quantity === 2 && o.priceDeltaCents === originalShotDelta
        )
      ).toBe(true);

      // 6. Stored second merchant cannot leak optionValueId into a Kampot Coffee recipeItems update (400 INVALID_RECIPE_OPTION)
      const [srMerchant] = await db
        .insert(merchants)
        .values({ slug: 'teststore', name: 'Test', status: 'active' })
        .returning({ id: merchants.id });
      const [srGrp] = await db
        .insert(optionGroups)
        .values({
          merchantId: srMerchant!.id,
          code: 'sr_addon',
          name: 'TestStore Addon',
          selectionType: 'multi',
          isRequired: false,
          onlyWhenIced: false,
          sortOrder: 1
        })
        .returning({ id: optionGroups.id });
      const [srVal] = await db
        .insert(optionValues)
        .values({
          merchantId: srMerchant!.id,
          optionGroupId: srGrp!.id,
          code: 'sr_shot',
          label: 'TestStore Shot',
          priceDeltaCents: 100,
          sortOrder: 1
        })
        .returning({ id: optionValues.id });

      const crossRecipeRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${created.id}`,
        headers: { cookie: adminCookie },
        payload: {
          recipeItems: [
            {
              ingredientCode: 'shot',
              ingredientName: 'Cross Shot',
              unit: 'shot',
              quantityPerUnit: 1,
              optionValueId: srVal!.id
            }
          ]
        }
      });
      expect(crossRecipeRes.statusCode).toBe(400);
      expect(crossRecipeRes.json().error.code).toBe('INVALID_RECIPE_OPTION');
    }, 20_000);
  }
);
