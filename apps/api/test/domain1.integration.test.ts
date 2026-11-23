import crypto from 'node:crypto';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  convertUsdCentsToKhrRiel,
  type AdminCustomersListResponseDto,
  type CutluyPaymentResponseDto,
  type MerchantRoleDto,
  type OrderDto,
  type PaymentIntentResponseDto,
  type PickupLocationDto,
  type ProductDetailDto,
  type PromoBannerDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { reconcileDomain1State } from '../src/db/backfillDomain1.js';
import { createDb, type AppDb } from '../src/db/client.js';
import {
  paymentVerifications,
  platformRoleAssignments
} from '../src/db/domain1Schema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { authUsers, customers, orders, payments } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import { generateTotpCode } from '../src/modules/auth/domain1Auth.js';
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

      const blockedApps = await app.inject({
        method: 'GET',
        url: '/api/platform/applications',
        headers: { cookie: adminCookie }
      });
      expect(blockedApps.statusCode).toBe(403);
      expect(blockedApps.json().error.code).toBe('PLATFORM_OPERATOR_REQUIRED');

      const blockedMerchants = await app.inject({
        method: 'GET',
        url: '/api/platform/merchants',
        headers: { cookie: adminCookie }
      });
      expect(blockedMerchants.statusCode).toBe(403);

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

    it('2. provisions a second merchant via platform operator and enforces two-merchant, branch-scope, SaaS limit/expiry, and suspension isolation', async () => {
      // Create a dedicated platform operator account explicitly
      const opReg = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'operator@saas.local',
          password: 'PlatformOp#2026!',
          name: 'Platform Operator'
        }
      });
      expect(opReg.statusCode).toBe(200);
      const opCookie = extractCookieHeader(opReg.headers['set-cookie']);
      const [opUser] = await db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(eq(authUsers.email, 'operator@saas.local'))
        .limit(1);
      await db.insert(platformRoleAssignments).values({
        authUserId: opUser!.id,
        role: 'platform_super_admin',
        isActive: true
      });

      // Public intake submits merchant application for Phnom Penh Roasters
      const submitRes = await app.inject({
        method: 'POST',
        url: '/api/platform/applications',
        payload: {
          businessName: 'Phnom Penh Roasters',
          requestedSlug: 'phnom-penh-roasters',
          ownerName: 'Dara Roaster',
          ownerEmail: 'owner@ppr.test',
          baseCurrency: 'USD',
          countryCode: 'KH'
        }
      });
      expect(submitRes.statusCode).toBe(201);
      const applicationId = submitRes.json().application.id as string;

      // Platform operator approves & activates under Starter plan (maxBranches: 3)
      const reviewRes = await app.inject({
        method: 'POST',
        url: `/api/platform/applications/${applicationId}/review`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: opCookie },
        payload: {
          decision: 'approve',
          planCode: 'starter',
          activateImmediately: true
        }
      });
      expect(reviewRes.statusCode).toBe(200);
      const provisionedMerchant = reviewRes.json().merchant as { id: string; slug: string };
      const ownerTempPassword = reviewRes.json().ownerTemporaryPassword as string;
      expect(provisionedMerchant.slug).toBe('phnom-penh-roasters');
      expect(ownerTempPassword).toBeTruthy();

      // New merchant has isolated storefront, branch, and empty catalog
      const pprStore = await app.inject({ method: 'GET', url: '/api/m/phnom-penh-roasters/store' });
      expect(pprStore.statusCode).toBe(200);
      expect(pprStore.json().store.storeName).toBe('Phnom Penh Roasters');

      const pprLocsRes = await app.inject({
        method: 'GET',
        url: '/api/m/phnom-penh-roasters/locations'
      });
      expect(pprLocsRes.statusCode).toBe(200);
      const branch1 = (pprLocsRes.json().locations as PickupLocationDto[])[0]!;
      expect(branch1).toBeTruthy();

      const pprOwnerCookie = await signInWeb(app, 'owner@ppr.test', ownerTempPassword);

      // Owner creates category & product strictly inside phnom-penh-roasters
      const catRes = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/categories',
        headers: { cookie: pprOwnerCookie },
        payload: { name: 'Single Origin', slug: 'single-origin', sortOrder: 1 }
      });
      expect(catRes.statusCode).toBe(201);
      const pprCatId = catRes.json().category.id as string;

      const prodRes = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/products',
        headers: { cookie: pprOwnerCookie },
        payload: {
          categoryId: pprCatId,
          slug: 'mondulkiri-pour-over',
          name: 'Mondulkiri Pour Over',
          description: 'Washed highland beans brewed fresh.',
          basePriceCents: 400,
          temperatureMode: 'iced_only'
        }
      });
      expect(prodRes.statusCode).toBe(201);
      const pprProductId = prodRes.json().product.id as string;

      const [pprMenu, kampotMenu] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/m/phnom-penh-roasters/menu' }),
        app.inject({ method: 'GET', url: '/api/menu' })
      ]);
      expect((pprMenu.json().products as Array<{ slug: string }>).map((p) => p.slug)).toEqual([
        'mondulkiri-pour-over'
      ]);
      expect(
        (kampotMenu.json().products as Array<{ slug: string }>).some(
          (p) => p.slug === 'mondulkiri-pour-over'
        )
      ).toBe(false);

      // Cross-tenant staff isolation
      const kampotAdminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const kampotOnPpr = await app.inject({
        method: 'GET',
        url: '/api/m/phnom-penh-roasters/staff/orders',
        headers: { cookie: kampotAdminCookie }
      });
      expect(kampotOnPpr.statusCode).toBe(403);
      expect(kampotOnPpr.json().error.code).toBe('MERCHANT_MEMBERSHIP_REQUIRED');

      const pprOnKampot = await app.inject({
        method: 'GET',
        url: '/api/m/kampot-coffee/staff/orders',
        headers: { cookie: pprOwnerCookie }
      });
      expect(pprOnKampot.statusCode).toBe(403);
      expect(pprOnKampot.json().error.code).toBe('MERCHANT_MEMBERSHIP_REQUIRED');

      // Branch-level scoping enforcement on second branch
      const branch2Res = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/locations',
        headers: { cookie: pprOwnerCookie },
        payload: {
          slug: 'tk-roastery',
          name: 'PPR — Toul Kork',
          district: 'Toul Kork',
          address: 'St 315, Phnom Penh',
          pickupInstructions: 'Counter B'
        }
      });
      expect(branch2Res.statusCode).toBe(201);
      const branch2 = branch2Res.json().location as PickupLocationDto;

      const branchStaffRes = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/users',
        headers: { cookie: pprOwnerCookie },
        payload: {
          email: 'barista1@ppr.test',
          displayName: 'Branch 1 Barista',
          role: 'staff',
          roleKey: 'barista',
          branchScopeMode: 'selected_branches',
          branchIds: [branch1.id],
          password: 'Branch1Pass#2026!'
        }
      });
      expect(branchStaffRes.statusCode).toBe(201);
      const branch1BaristaCookie = await signInWeb(app, 'barista1@ppr.test', 'Branch1Pass#2026!');

      // Customer creates orders at Branch 1 & Branch 2 on phnom-penh-roasters
      const guestPpr = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/auth/guest',
        payload: { displayName: 'PPR Guest', phone: '+855 12 333 444' }
      });
      const guestCookie = extractCookieHeader(guestPpr.headers['set-cookie']);

      await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: pprProductId, quantity: 1, optionValueIds: [] }
      });
      const ord1 = (
        await app.inject({
          method: 'POST',
          url: '/api/m/phnom-penh-roasters/orders',
          headers: { cookie: guestCookie },
          payload: { pickupName: 'PPR B1', contactPhone: '+855 12 333 444', pickupLocationId: branch1.id }
        })
      ).json().order as OrderDto;

      await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: pprProductId, quantity: 1, optionValueIds: [] }
      });
      const ord2 = (
        await app.inject({
          method: 'POST',
          url: '/api/m/phnom-penh-roasters/orders',
          headers: { cookie: guestCookie },
          payload: { pickupName: 'PPR B2', contactPhone: '+855 12 333 444', pickupLocationId: branch2.id }
        })
      ).json().order as OrderDto;

      // Record cash payments as owner so orders enter paid queue
      await app.inject({
        method: 'POST',
        url: `/api/m/phnom-penh-roasters/staff/orders/${ord1.id}/record-manual-payment`,
        headers: { cookie: pprOwnerCookie },
        payload: { method: 'cash' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/m/phnom-penh-roasters/staff/orders/${ord2.id}/record-manual-payment`,
        headers: { cookie: pprOwnerCookie },
        payload: { method: 'cash' }
      });

      const b1Adv = await app.inject({
        method: 'PATCH',
        url: `/api/m/phnom-penh-roasters/staff/orders/${ord1.id}/status`,
        headers: { cookie: branch1BaristaCookie },
        payload: { status: 'preparing' }
      });
      expect(b1Adv.statusCode).toBe(200);

      const b2Adv = await app.inject({
        method: 'PATCH',
        url: `/api/m/phnom-penh-roasters/staff/orders/${ord2.id}/status`,
        headers: { cookie: branch1BaristaCookie },
        payload: { status: 'preparing' }
      });
      expect(b2Adv.statusCode).toBe(404);
      expect(b2Adv.json().error.code).toBe('ORDER_NOT_FOUND');

      // SaaS branch limit & expiry enforcement
      const plansRes = await app.inject({ method: 'GET', url: '/api/platform/plans' });
      const starterPlanId = (plansRes.json().plans as Array<{ id: string; code: string }>).find(
        (p) => p.code === 'starter'
      )!.id;

      await app.inject({
        method: 'POST',
        url: `/api/platform/merchants/${provisionedMerchant.id}/subscription`,
        headers: { cookie: opCookie },
        payload: { planId: starterPlanId, status: 'active', branchLimitOverride: 2 }
      });

      const limitBlocked = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/locations',
        headers: { cookie: pprOwnerCookie },
        payload: {
          slug: 'branch-3',
          name: 'PPR 3',
          district: 'Chbar Ampov',
          address: 'NR 1',
          pickupInstructions: 'Bar'
        }
      });
      expect(limitBlocked.statusCode).toBe(403);
      expect(limitBlocked.json().error.code).toBe('PLAN_BRANCH_LIMIT_REACHED');

      await app.inject({
        method: 'POST',
        url: `/api/platform/merchants/${provisionedMerchant.id}/subscription`,
        headers: { cookie: opCookie },
        payload: { planId: starterPlanId, status: 'expired' }
      });

      const expiredBlocked = await app.inject({
        method: 'POST',
        url: '/api/m/phnom-penh-roasters/staff/locations',
        headers: { cookie: pprOwnerCookie },
        payload: {
          slug: 'branch-4',
          name: 'PPR 4',
          district: 'Sen Sok',
          address: 'St 1019',
          pickupInstructions: 'Bar'
        }
      });
      expect(expiredBlocked.statusCode).toBe(403);
      expect(expiredBlocked.json().error.code).toBe('SUBSCRIPTION_INACTIVE');

      // Suspension isolation: suspends phnom-penh-roasters without touching kampot-coffee
      await app.inject({
        method: 'PATCH',
        url: `/api/platform/merchants/${provisionedMerchant.id}/status`,
        headers: { cookie: opCookie },
        payload: { status: 'suspended', reason: 'Manual review hold' }
      });

      const suspendedStore = await app.inject({
        method: 'GET',
        url: '/api/m/phnom-penh-roasters/store'
      });
      expect(suspendedStore.statusCode).toBe(404);

      const kampotStillUp = await app.inject({ method: 'GET', url: '/api/store' });
      expect(kampotStillUp.statusCode).toBe(200);

      await app.inject({
        method: 'PATCH',
        url: `/api/platform/merchants/${provisionedMerchant.id}/status`,
        headers: { cookie: opCookie },
        payload: { status: 'active' }
      });
      const restoredStore = await app.inject({
        method: 'GET',
        url: '/api/m/phnom-penh-roasters/store'
      });
      expect(restoredStore.statusCode).toBe(200);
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
  }
);
