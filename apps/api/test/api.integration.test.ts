import crypto from 'node:crypto';
import http from 'node:http';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AdminCustomerDetailResponseDto,
  AdminCustomersListResponseDto,
  CartDto,
  CheckoutCutluySessionResponseDto,
  CheckoutSessionStatusDto,
  CheckoutStripeSessionResponseDto,
  CustomerDto,
  CutluyPaymentResponseDto,
  CutluyUsageDto,
  MenuResponseDto,
  OrderDto,
  PaymentIntentResponseDto,
  PaymentProvidersConfigDto,
  PickupLocationDto,
  ProductDetailDto,
  StripeCheckoutSessionResponseDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import { drainNotificationOutbox } from '../src/modules/notifications/worker.js';
import { AppError } from '../src/lib/errors.js';
import type {
  EmailSender,
  OrderIssueAlertEmailPayload,
  OrderStatusEmailPayload
} from '../src/lib/email.js';
import {
  parseCutluyWebhookPayload,
  verifyCutluyWebhookSignature,
  type CreateCutluyPaymentInput,
  type CutluyGateway,
  type CutluyPaymentData,
  type CutluyUsageData,
  type CutluyWebhookEvent,
  type CutluyWebhookEventType
} from '../src/modules/payments/cutluyGateway.js';
import type {
  CreateCheckoutSessionInput,
  CreatePaymentIntentInput,
  StripeCheckoutSessionData,
  StripeGateway,
  StripePaymentIntentData
} from '../src/modules/payments/gateway.js';
import type { TelegramBotClient, TelegramBotCommand } from '../src/modules/telegram/bot.js';
import type {
  OrderIssueAlertPayload,
  OrderNotificationPayload,
  TelegramNotificationResult,
  TelegramNotifier
} from '../src/modules/telegram/notifier.js';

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

class TestStripeGateway implements StripeGateway {
  private readonly stripe: Stripe;
  private counter = 0;
  private sessionCounter = 0;
  readonly intents = new Map<string, StripePaymentIntentData>();
  readonly sessions = new Map<string, StripeCheckoutSessionData>();

  constructor(secretKey: string) {
    this.stripe = new Stripe(secretKey);
  }

  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<StripeCheckoutSessionData> {
    this.sessionCounter += 1;
    const id = `cs_test_${this.sessionCounter}`;
    const data: StripeCheckoutSessionData = {
      id,
      clientSecret: `${id}_secret_test`,
      paymentIntentId: null,
      status: 'open',
      paymentStatus: 'unpaid',
      amountTotal: input.amountCents,
      currency: input.currency.toUpperCase()
    };
    this.sessions.set(id, data);
    return data;
  }

  async retrieveCheckoutSession(sessionId: string): Promise<StripeCheckoutSessionData> {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      throw new Error(`CheckoutSession ${sessionId} not found in TestStripeGateway`);
    }
    return existing;
  }

  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    this.counter += 1;
    const id = `pi_test_${this.counter}`;
    const data: StripePaymentIntentData = {
      id,
      clientSecret: `${id}_secret_test`,
      status: 'requires_payment_method',
      amount: input.amountCents,
      currency: input.currency.toUpperCase()
    };
    this.intents.set(id, data);
    return data;
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const existing = this.intents.get(paymentIntentId);
    if (!existing) {
      throw new Error(`PaymentIntent ${paymentIntentId} not found in TestStripeGateway`);
    }
    return existing;
  }

  async cancelPaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const existing = this.intents.get(paymentIntentId);
    if (!existing) {
      throw new Error(`PaymentIntent ${paymentIntentId} not found`);
    }
    const canceled = { ...existing, status: 'canceled' };
    this.intents.set(paymentIntentId, canceled);
    return canceled;
  }

  constructWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string,
    webhookSecret: string
  ): Stripe.Event {
    return this.stripe.webhooks.constructEvent(rawBody, signatureHeader, webhookSecret);
  }

  buildSignedWebhook(eventId: string, type: string, piObject: Record<string, unknown>, secret: string) {
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      api_version: '2025-02-24.acacia',
      created: Math.floor(Date.now() / 1000),
      type,
      data: {
        object: {
          object: 'payment_intent',
          ...piObject
        }
      }
    });
    const header = this.stripe.webhooks.generateTestHeaderString({
      payload,
      secret
    });
    return { payload, header };
  }
}

class TestCutluyGateway implements CutluyGateway {
  private counter = 0;
  readonly payments = new Map<string, CutluyPaymentData>();
  createCalls = 0;
  retrieveCalls = 0;
  nextCreateError: AppError | null = null;
  usage: CutluyUsageData = {
    plan: 'free',
    limit: 50,
    used: 12,
    remaining: 38,
    periodStart: '2026-11-01T00:00:00.000Z',
    periodEnd: '2026-12-01T00:00:00.000Z'
  };

  constructor(private readonly webhookSecret: string) {}

  isConfigured(): boolean {
    return true;
  }

  async createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData> {
    this.createCalls += 1;
    if (this.nextCreateError) {
      const err = this.nextCreateError;
      this.nextCreateError = null;
      throw err;
    }
    this.counter += 1;
    const id = `cutluy_pay_${this.counter}`;
    const amount = (input.amountCents / 100).toFixed(2);
    const data: CutluyPaymentData = {
      id,
      status: 'pending',
      amount,
      currency: 'USD',
      checkoutUrl: `https://cutluy.com/pay/${id}`,
      qrString: `00020101021229370016abaakhppxxx@abaa01090012345675204581253038405404${amount}5802KH5913Kampot Coffee6010Phnom Penh6304AB12`,
      referenceId: input.orderNumber,
      metadata: {
        orderId: input.orderId,
        orderNumber: input.orderNumber,
        customerId: input.customerId
      }
    };
    this.payments.set(id, data);
    return data;
  }

  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    this.retrieveCalls += 1;
    const existing = this.payments.get(paymentId);
    if (!existing) {
      throw new Error(`CutLuy payment ${paymentId} not found`);
    }
    return existing;
  }

  async listPayments(): Promise<CutluyPaymentData[]> {
    return Array.from(this.payments.values());
  }

  async getUsage(): Promise<CutluyUsageData> {
    return this.usage;
  }

  verifyAndParseWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string;
    eventHeader?: string;
    webhookSecret?: string;
    nowUnixSeconds?: number;
  }): CutluyWebhookEvent {
    verifyCutluyWebhookSignature({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      webhookSecret: params.webhookSecret ?? this.webhookSecret,
      nowUnixSeconds: params.nowUnixSeconds
    });
    return parseCutluyWebhookPayload(params.rawBody, params.eventHeader);
  }

  buildSignedWebhook(params: {
    eventId: string;
    type: CutluyWebhookEventType;
    payment: { id: string; status: string; amount: string; currency?: string; reference_id?: string };
    timestamp?: number;
    secret?: string;
  }) {
    const timestamp = params.timestamp ?? Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      id: params.eventId,
      type: params.type,
      created: new Date(timestamp * 1000).toISOString(),
      data: {
        payment: {
          currency: 'USD',
          ...params.payment
        }
      }
    });
    const signed = Buffer.concat([
      Buffer.from(`${timestamp}.`, 'utf8'),
      Buffer.from(payload, 'utf8')
    ]);
    const v1 = crypto
      .createHmac('sha256', params.secret ?? this.webhookSecret)
      .update(signed)
      .digest('hex');
    return {
      payload,
      signatureHeader: `t=${timestamp},v1=${v1}`,
      eventHeader: params.type
    };
  }
}

class SpyTelegramNotifier implements TelegramNotifier {
  readonly sent: OrderNotificationPayload[] = [];
  readonly alerts: OrderIssueAlertPayload[] = [];
  private nextMessageId = 9001;

  async notifyOrderStatus(payload: OrderNotificationPayload): Promise<TelegramNotificationResult> {
    this.sent.push(payload);
    if (payload.existingMessageId) {
      return { messageId: payload.existingMessageId };
    }
    return { messageId: this.nextMessageId++ };
  }

  async notifyOrderIssueAlert(payload: OrderIssueAlertPayload): Promise<void> {
    this.alerts.push(payload);
  }
}

class SpyTelegramBotClient implements TelegramBotClient {
  readonly messages: Array<{ chatId: string | number; text: string }> = [];
  readonly syncedCommands: Array<readonly TelegramBotCommand[]> = [];

  async sendMessage(params: { chatId: string | number; text: string }): Promise<void> {
    this.messages.push({ chatId: params.chatId, text: params.text });
  }

  async answerCallbackQuery(): Promise<void> {}

  async setMyCommands(commands: readonly TelegramBotCommand[]): Promise<void> {
    this.syncedCommands.push(commands);
  }

  async setWebhook(): Promise<void> {}

  async setChatMenuButton(): Promise<void> {}
}

class SpyEmailSender implements EmailSender {
  readonly verificationEmails: Array<{ to: string; name: string; verifyUrl: string }> = [];
  readonly passwordResetEmails: Array<{ to: string; name: string; resetUrl: string }> = [];
  readonly orderStatusEmails: OrderStatusEmailPayload[] = [];
  readonly orderIssueAlertEmails: OrderIssueAlertEmailPayload[] = [];

  async sendVerificationEmail(params: {
    to: string;
    name: string;
    verifyUrl: string;
  }): Promise<void> {
    this.verificationEmails.push(params);
  }

  async sendPasswordResetEmail(params: {
    to: string;
    name: string;
    resetUrl: string;
  }): Promise<void> {
    this.passwordResetEmails.push(params);
  }

  async sendOrderStatusEmail(params: OrderStatusEmailPayload): Promise<void> {
    this.orderStatusEmails.push(params);
  }

  async sendOrderIssueAlertEmail(params: OrderIssueAlertEmailPayload): Promise<void> {
    this.orderIssueAlertEmails.push(params);
  }
}

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const pairs = list
    .filter((entry) => !entry.toLowerCase().includes('max-age=0'))
    .map((entry) => entry.split(';')[0]!)
    .filter((pair) => pair.includes('='));
  if (pairs.length === 0) {
    throw new Error('Expected non-empty Set-Cookie header(s) from auth response');
  }
  return pairs.join('; ');
}

async function signInWithBetterAuth(
  app: FastifyInstance,
  email: string,
  password: string
): Promise<{ cookie: string; user: { id: string; email: string; name: string; role?: string } }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: {
      host: 'localhost:5173',
      origin: 'http://localhost:5173'
    },
    payload: { email, password }
  });
  if (res.statusCode !== 200) {
    throw new Error(`Better Auth sign-in failed (${res.statusCode}): ${res.payload}`);
  }
  return {
    cookie: extractCookieHeader(res.headers['set-cookie']),
    user: res.json().user
  };
}

describe('Kampot Coffee API Integration Tests (Real PostgreSQL)', () => {
  const testDatabaseUrl =
    process.env.TEST_DATABASE_URL ?? 'postgresql://coffee:coffee@localhost:5432/coffee_test';

  const env: AppEnv = parseEnv({
    PORT: '3099',
    NODE_ENV: 'test',
    DATABASE_URL: testDatabaseUrl,
    FRONTEND_ORIGIN: 'http://localhost:5173',
    COOKIE_SECURE: 'false',
    BETTER_AUTH_SECRET: 'test-better-auth-secret-with-at-least-32-chars',
    BETTER_AUTH_URL: 'http://localhost:5173',
    TELEGRAM_BOT_USERNAME: 'KampotCoffeeTestBot',
    STRIPE_SECRET_KEY: 'sk_test_integration_suite',
    STRIPE_WEBHOOK_SECRET: 'whsec_integration_suite_secret',
    CUTLUY_API_KEY: 'ck_live_integration_suite',
    CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_integration_suite',
    CUTLUY_BASE_URL: 'https://cutluy.com',
    TELEGRAM_BOT_TOKEN: '123456:integration_test_bot_token',
    TELEGRAM_WEBHOOK_SECRET: 'tg_secret_test_token',
    TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: '900',
    SEED_ADMIN_EMAIL: 'admin@coffee.local',
    SEED_ADMIN_PASSWORD: 'change-me-admin-123',
    SEED_STAFF_EMAIL: 'barista@coffee.local',
    SEED_STAFF_PASSWORD: 'change-me-barista-123'
  });

  let db: AppDb;
  let pool: ReturnType<typeof createDb>['pool'];
  let app: FastifyInstance;
  let emailSender: SpyEmailSender;
  let stripeGateway: TestStripeGateway;
  let cutluyGateway: TestCutluyGateway;
  let telegramNotifier: SpyTelegramNotifier;
  let telegramBotClient: SpyTelegramBotClient;

  beforeAll(async () => {
    await runMigrations(testDatabaseUrl);
    const conn = createDb(testDatabaseUrl);
    db = conn.db;
    pool = conn.pool;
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
        checkout_payment_sessions,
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

    emailSender = new SpyEmailSender();
    stripeGateway = new TestStripeGateway(env.STRIPE_SECRET_KEY!);
    cutluyGateway = new TestCutluyGateway(env.CUTLUY_WEBHOOK_SECRET!);
    telegramNotifier = new SpyTelegramNotifier();
    telegramBotClient = new SpyTelegramBotClient();
    app = await buildApp({
      env,
      db,
      emailSender,
      stripeGateway,
      cutluyGateway,
      telegramNotifier,
      telegramBotClient,
      enableRateLimit: false,
      logger: false
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (pool) {
      await pool.end();
    }
  });

  it('checks /api/health, /api/store, /api/locations, and /api/menu catalog', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ ok: true, database: 'connected', stripeMode: 'sandbox' });

    const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
    expect(menuRes.statusCode).toBe(200);
    const menu = menuRes.json() as MenuResponseDto;
    expect(menu.store.storeName).toBe('Kampot Coffee');
    expect(menu.locations).toHaveLength(55);
    expect(menu.locations.slice(0, 5).map((l) => l.slug)).toEqual([
      'bkk1-flagship',
      'toul-kork-tk',
      'riverside-sisowath',
      'russian-market-ttp',
      'koh-pich'
    ]);
    expect(menu.categories).toHaveLength(13);
    expect(menu.products).toHaveLength(160);
    expect(menu.banners).toHaveLength(3);
    expect(
      menu.banners!.every((b) =>
        Boolean(
          b.imagePath &&
            (b.imagePath.startsWith('data:image/') || b.imagePath.startsWith('/api/media/inline/'))
        )
      )
    ).toBe(true);
    const espressoInMenu = menu.products.find((p) => p.slug === 'espresso');
    expect(espressoInMenu?.imagePath).toMatch(/^(data:image\/|\/api\/media\/inline\/)/);

    const locsRes = await app.inject({ method: 'GET', url: '/api/locations' });
    expect(locsRes.statusCode).toBe(200);
    const locs = locsRes.json().locations as PickupLocationDto[];
    expect(locs).toHaveLength(55);
    expect(locs.every((l) => l.address.includes('Phnom Penh'))).toBe(true);

    const detailRes = await app.inject({ method: 'GET', url: '/api/menu/caffe-latte' });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json() as { product: ProductDetailDto };
    expect(detailBody.product.basePriceCents).toBe(475);
    expect(detailBody.product.optionGroups.map((g) => g.code)).toEqual([
      'temperature',
      'size',
      'milk',
      'sweetness',
      'ice_level',
      'addon'
    ]);
  });

  it('handles Better Auth web sign-up, verification email, password reset, sign-out, and Origin protection', async () => {
    const okRes = await app.inject({
      method: 'GET',
      url: '/api/auth/ok',
      headers: { host: 'localhost:5173' }
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ ok: true });

    const providersRes = await app.inject({ method: 'GET', url: '/api/auth/providers' });
    expect(providersRes.statusCode).toBe(200);
    expect(providersRes.json()).toEqual({
      emailPassword: true,
      emailOtp: true,
      google: false,
      facebook: false,
      apple: false,
      telegramBotUsername: 'KampotCoffeeTestBot'
    });

    // Weak password must be rejected on email sign-up
    const weakReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'Maya@Example.com',
        password: 'password123',
        name: 'Maya Bean'
      }
    });
    expect(weakReg.statusCode).toBe(400);
    expect(weakReg.json().error.code).toBe('WEAK_PASSWORD');

    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'Maya@Example.com',
        password: 'CoffeePass123!',
        name: 'Maya Bean',
        role: 'admin',
        emailVerified: true,
        callbackURL: 'http://localhost:5173/auth?verified=1'
      }
    });
    expect(reg.statusCode).toBe(200);
    expect(reg.headers['cache-control']).toContain('no-store');
    const cookie = extractCookieHeader(reg.headers['set-cookie']);

    // Verification email dispatched via SpyEmailSender
    expect(emailSender.verificationEmails).toHaveLength(1);
    expect(emailSender.verificationEmails[0]!.to).toBe('maya@example.com');

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'localhost:5173', cookie }
    });
    expect(me.statusCode).toBe(200);
    const meCustomer = me.json().customer as CustomerDto;
    expect(meCustomer.email).toBe('maya@example.com');
    expect(meCustomer.emailVerified).toBe(false);
    expect(meCustomer.platform).toBe('web');
    expect(meCustomer.hasWebAccount).toBe(true);
    expect(meCustomer.hasTelegramAccount).toBe(false);
    expect(meCustomer.authMethods).toEqual(['email']);
    expect(meCustomer.role).toBe('customer');

    // Customer role cannot access staff routes (403)
    const staffAttempt = await app.inject({
      method: 'GET',
      url: '/api/auth/staff/me',
      headers: { host: 'localhost:5173', cookie }
    });
    expect(staffAttempt.statusCode).toBe(403);

    // Click verification link (simulating cross-device verification without updating original cookie)
    const verifyParsed = new URL(emailSender.verificationEmails[0]!.verifyUrl);
    const verifyRes = await app.inject({
      method: 'GET',
      url: `${verifyParsed.pathname}${verifyParsed.search}`,
      headers: { host: 'localhost:5173', cookie }
    });
    expect([200, 302]).toContain(verifyRes.statusCode);

    const meVerified = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'localhost:5173', cookie }
    });
    expect(meVerified.statusCode).toBe(200);
    expect(meVerified.json().customer.emailVerified).toBe(true);

    // Disallowed Origin on cookie-authenticated mutation must be rejected
    const badOrigin = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', cookie, origin: 'https://evil.example' },
      payload: { productId: '00000000-0000-0000-0000-000000000001', quantity: 1 }
    });
    expect(badOrigin.statusCode).toBe(403);

    // Sign out revokes session
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { host: 'localhost:5173', cookie, origin: 'http://localhost:5173' },
      payload: {}
    });
    expect(logout.statusCode).toBe(200);

    const meAfter = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'localhost:5173', cookie }
    });
    expect(meAfter.statusCode).toBe(401);

    // Forgot & reset password flow
    const resetReq = await app.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'maya@example.com',
        redirectTo: 'http://localhost:5173/auth/reset-password'
      }
    });
    expect(resetReq.statusCode).toBe(200);
    expect(emailSender.passwordResetEmails).toHaveLength(1);

    const resetParsed = new URL(emailSender.passwordResetEmails[0]!.resetUrl);
    const resetCb = await app.inject({
      method: 'GET',
      url: `${resetParsed.pathname}${resetParsed.search}`,
      headers: { host: 'localhost:5173' }
    });
    expect(resetCb.statusCode).toBe(302);
    const redirectLocation = new URL(resetCb.headers.location as string);
    const resetToken = redirectLocation.searchParams.get('token');
    expect(resetToken).toBeTruthy();

    const resetPost = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        newPassword: 'new-secure-password-456',
        token: resetToken
      }
    });
    expect(resetPost.statusCode).toBe(200);

    const oldPwFail = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { email: 'maya@example.com', password: 'CoffeePass123!' }
    });
    expect(oldPwFail.statusCode).toBe(401);

    const newPwLogin = await signInWithBetterAuth(app, 'maya@example.com', 'new-secure-password-456');
    expect(newPwLogin.user.email).toBe('maya@example.com');
  });

  it('runs end-to-end Telegram auth, cart, order snapshot immutability, Stripe Sandbox retry/webhook idempotency, and Staff/Admin RBAC', async () => {
    // 1. Invalid Telegram initData rejected
    const badTg = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: { initData: 'auth_date=1760000000&hash=deadbeef' }
    });
    expect(badTg.statusCode).toBe(401);

    // 2. Valid Telegram initData creates separate Telegram customer identity + Bearer token
    const initData = signTelegramInitData(
      {
        auth_date: String(Math.floor(Date.now() / 1000) - 5),
        user: JSON.stringify({
          id: 555001,
          first_name: 'Alex',
          username: 'alexcoffee',
          allows_write_to_pm: false
        })
      },
      env.TELEGRAM_BOT_TOKEN!
    );
    const tgAuth = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: { initData }
    });
    expect(tgAuth.statusCode).toBe(200);
    const tgToken: string = tgAuth.json().sessionToken;
    expect(tgAuth.json().customer.platform).toBe('telegram');
    expect(tgAuth.json().customer.allowsWriteToPm).toBe(false);

    // Customer grants Telegram write access
    const grantPm = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/write-access',
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(grantPm.statusCode).toBe(200);
    expect(grantPm.json().allowsWriteToPm).toBe(true);

    // 3. Load Caffe Latte options and add customized drink to cart
    const latteDetail = (
      await app.inject({ method: 'GET', url: '/api/menu/caffe-latte' })
    ).json().product as ProductDetailDto;

    const findOpt = (groupCode: string, valCode: string): string => {
      const grp = latteDetail.optionGroups.find((g) => g.code === groupCode);
      const val = grp?.values.find((v) => v.code === valCode);
      if (!val) throw new Error(`Missing option ${groupCode}:${valCode}`);
      return val.id;
    };

    const selectedOptions = [
      findOpt('temperature', 'iced'),
      findOpt('size', 'large'),
      findOpt('milk', 'oat'),
      findOpt('sweetness', '50'),
      findOpt('ice_level', 'less'),
      findOpt('addon', 'extra_shot'),
      findOpt('addon', 'salted_cold_foam')
    ];

    const addCartRes = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: {
        productId: latteDetail.id,
        quantity: 2,
        optionValueIds: selectedOptions,
        specialInstructions: 'Light ice please'
      }
    });
    expect(addCartRes.statusCode).toBe(201);
    const cartBody = addCartRes.json().cart as CartDto;
    expect(cartBody.items).toHaveLength(1);
    expect(cartBody.items[0]!.unitTotalCents).toBe(800);
    expect(cartBody.subtotalCents).toBe(1600);

    // 4. Create pickup order KC-1001 at Toul Kork branch
    const locationsList = (
      await app.inject({ method: 'GET', url: '/api/locations' })
    ).json().locations as PickupLocationDto[];
    const toulKork = locationsList.find((l) => l.slug === 'toul-kork-tk')!;

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: {
        pickupName: 'Alex',
        contactPhone: '+855 12 345 678',
        pickupLocationId: toulKork.id
      }
    });
    expect(orderRes.statusCode).toBe(201);
    const createdOrder = orderRes.json().order as OrderDto;
    expect(createdOrder.orderNumber).toBe('KC-1001');
    expect(createdOrder.pickupLocationId).toBe(toulKork.id);
    expect(createdOrder.pickupLocationName).toBe('Kampot Coffee — Toul Kork');
    expect(createdOrder.status).toBe('pending_payment');
    expect(createdOrder.totalCents).toBe(1600);
    expect(createdOrder.estimatedPrepMinutes).toBeGreaterThanOrEqual(4);
    expect(createdOrder.estimatedReadyAt).toBeTruthy();

    // 5. Admin edits Caffe Latte price -> existing order KC-1001 snapshot remains immutable ($16.00)!
    const { cookie: adminCookie } = await signInWithBetterAuth(
      app,
      env.SEED_ADMIN_EMAIL,
      env.SEED_ADMIN_PASSWORD
    );

    const updatePrice = await app.inject({
      method: 'PATCH',
      url: `/api/staff/products/${latteDetail.id}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { basePriceCents: 999 }
    });
    expect(updatePrice.statusCode).toBe(200);

    const fetchedOrderBeforePay = (
      await app.inject({
        method: 'GET',
        url: `/api/orders/${createdOrder.id}`,
        headers: { authorization: `Bearer ${tgToken}` }
      })
    ).json().order as OrderDto;
    expect(fetchedOrderBeforePay.totalCents).toBe(1600);
    expect(fetchedOrderBeforePay.items[0]!.basePriceCents).toBe(475);

    // 6. Stripe Sandbox PaymentIntent creation + reuse + failure + retry + signed webhook
    const piRes1 = await app.inject({
      method: 'POST',
      url: `/api/orders/${createdOrder.id}/payment-intent`,
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(piRes1.statusCode).toBe(200);
    const pi1 = piRes1.json() as PaymentIntentResponseDto;
    expect(pi1.amountCents).toBe(1600);
    expect(pi1.sandbox).toBe(true);

    // Calling again while still requires_payment_method reuses pi1
    const piResReuse = await app.inject({
      method: 'POST',
      url: `/api/orders/${createdOrder.id}/payment-intent`,
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(piResReuse.json().paymentIntentId).toBe(pi1.paymentIntentId);

    // Simulate signed payment_intent.payment_failed webhook
    const failEvent = stripeGateway.buildSignedWebhook(
      'evt_fail_1',
      'payment_intent.payment_failed',
      {
        id: pi1.paymentIntentId,
        amount: 1600,
        last_payment_error: { code: 'card_declined', message: 'Your sandbox card was declined.' }
      },
      env.STRIPE_WEBHOOK_SECRET!
    );
    const failWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': failEvent.header
      },
      payload: failEvent.payload
    });
    expect(failWebhookRes.statusCode).toBe(200);

    // Order stays pending_payment; retrying creates new PaymentIntent pi_test_2
    const piResRetry = await app.inject({
      method: 'POST',
      url: `/api/orders/${createdOrder.id}/payment-intent`,
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(piResRetry.statusCode).toBe(200);
    const pi2 = piResRetry.json() as PaymentIntentResponseDto;
    expect(pi2.paymentIntentId).not.toBe(pi1.paymentIntentId);

    // Invalid webhook signature rejected with 400
    const badSigRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': 't=123,v1=deadbeef'
      },
      payload: '{"id":"evt_bad"}'
    });
    expect(badSigRes.statusCode).toBe(400);

    // Valid signed payment_intent.succeeded webhook transitions order to paid + clears cart + notifies Telegram
    const okEvent = stripeGateway.buildSignedWebhook(
      'evt_ok_1',
      'payment_intent.succeeded',
      { id: pi2.paymentIntentId, amount: 1600 },
      env.STRIPE_WEBHOOK_SECRET!
    );
    const okWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': okEvent.header
      },
      payload: okEvent.payload
    });
    expect(okWebhookRes.statusCode).toBe(200);
    expect(okWebhookRes.json()).toEqual({ received: true });

    // Duplicate webhook event is safely idempotent
    const dupWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': okEvent.header
      },
      payload: okEvent.payload
    });
    expect(dupWebhookRes.statusCode).toBe(200);
    expect(dupWebhookRes.json()).toEqual({ received: true, duplicate: true });

    // Cart was cleared after payment confirmation
    const cartAfterPay = (
      await app.inject({
        method: 'GET',
        url: '/api/cart',
        headers: { authorization: `Bearer ${tgToken}` }
      })
    ).json().cart as CartDto;
    expect(cartAfterPay.items).toHaveLength(0);

    // Telegram received 'paid' DM notification once after worker drains outbox (creates single receipt message 9001)
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(telegramNotifier.sent).toHaveLength(1);
    expect(telegramNotifier.sent[0]).toMatchObject({
      telegramUserId: '555001',
      orderNumber: 'KC-1001',
      status: 'paid',
      existingMessageId: null,
      pickupLocationName: 'Kampot Coffee — Toul Kork'
    });

    // 7. Staff RBAC & Pickup State Machine
    // Customer cannot access /api/staff/orders
    const customerStaffTry = await app.inject({
      method: 'GET',
      url: '/api/staff/orders',
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(customerStaffTry.statusCode).toBe(401);

    // Barista login via Better Auth
    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );

    // Barista cannot access Admin-only endpoints (403)
    const baristaAdminTry = await app.inject({
      method: 'PATCH',
      url: '/api/staff/store',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: staffCookie },
      payload: { isOpen: false }
    });
    expect(baristaAdminTry.statusCode).toBe(403);

    // Invalid jump paid -> completed rejected with 409
    const invalidJump = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'completed' }
    });
    expect(invalidJump.statusCode).toBe(409);

    // Cancel without reason rejected with 400
    const cancelNoReason = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'canceled' }
    });
    expect(cancelNoReason.statusCode).toBe(400);

    // Advance paid -> preparing -> ready_for_pickup -> completed (each edits the same message 9001)
    const toPrep = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'preparing' }
    });
    expect(toPrep.statusCode).toBe(200);
    expect(toPrep.json().order.status).toBe('preparing');
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(telegramNotifier.sent).toHaveLength(2);
    expect(telegramNotifier.sent[1]).toMatchObject({
      orderNumber: 'KC-1001',
      status: 'preparing',
      existingMessageId: 9001
    });

    const toReady = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'ready_for_pickup' }
    });
    expect(toReady.statusCode).toBe(200);
    expect(toReady.json().order.status).toBe('ready_for_pickup');
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(telegramNotifier.sent).toHaveLength(3);
    expect(telegramNotifier.sent[2]).toMatchObject({
      orderNumber: 'KC-1001',
      status: 'ready_for_pickup',
      existingMessageId: 9001
    });

    const custReadyOrder = (
      await app.inject({
        method: 'GET',
        url: `/api/orders/${createdOrder.id}`,
        headers: { authorization: `Bearer ${tgToken}` }
      })
    ).json().order as OrderDto;

    const toDone = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'completed', pickupCode: custReadyOrder.pickupCredential?.pinCode ?? undefined }
    });
    expect(toDone.statusCode).toBe(200);
    expect(toDone.json().order.status).toBe('completed');
    expect(toDone.json().order.estimatedPrepMinutes).toBeNull();
    expect(toDone.json().order.estimatedReadyAt).toBeNull();
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(telegramNotifier.sent).toHaveLength(4);
    expect(telegramNotifier.sent[3]).toMatchObject({
      orderNumber: 'KC-1001',
      status: 'completed',
      existingMessageId: 9001
    });

    // Telegram Bot commands webhook (/start, /locations, /menu, /status, /hours, /help) & admin sync
    const badBotHook = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
      payload: { message: { message_id: 1, chat: { id: 555001, type: 'private' }, text: '/start' } }
    });
    expect(badBotHook.statusCode).toBe(401);

    for (const cmd of ['/start', '/locations', '/menu', '/orders', '/status KC-1001', '/hours', '/help']) {
      const hookRes = await app.inject({
        method: 'POST',
        url: '/api/webhooks/telegram',
        headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
        payload: {
          message: {
            message_id: 10,
            chat: { id: 555001, type: 'private' },
            from: { id: 555001, first_name: 'Alex' },
            text: cmd
          }
        }
      });
      expect(hookRes.statusCode).toBe(200);
    }

    expect(telegramBotClient.messages).toHaveLength(7);
    expect(telegramBotClient.messages[0]!.text).toContain('Kampot Coffee');
    expect(telegramBotClient.messages[1]!.text).toContain('Phnom Penh Pickup Spots');
    expect(telegramBotClient.messages[1]!.text).toContain('BKK1 Flagship');
    expect(telegramBotClient.messages[2]!.text).toContain('Kampot Coffee Menu');
    expect(telegramBotClient.messages[2]!.text).toContain('items available');
    expect(telegramBotClient.messages[3]!.text).toContain('KC-1001');
    expect(telegramBotClient.messages[4]!.text).toContain('KC-1001');
    expect(telegramBotClient.messages[4]!.text).toContain('Picked Up');

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/staff/telegram/sync-commands',
      headers: { cookie: adminCookie }
    });
    expect(syncRes.statusCode).toBe(200);
    expect(telegramBotClient.syncedCommands).toHaveLength(1);
    expect(telegramBotClient.syncedCommands[0]!.map((c) => c.command)).toContain('locations');

    // Barista toggles drink availability
    const soldOutRes = await app.inject({
      method: 'PATCH',
      url: `/api/staff/products/${latteDetail.id}/availability`,
      headers: { cookie: staffCookie },
      payload: { isAvailable: false }
    });
    expect(soldOutRes.statusCode).toBe(200);
    expect(soldOutRes.json().product.isAvailable).toBe(false);

    // 8. Admin closes store -> new customer order creation returns 409 STORE_CLOSED
    const closeStoreRes = await app.inject({
      method: 'PATCH',
      url: '/api/staff/store',
      headers: { cookie: adminCookie },
      payload: { isOpen: false }
    });
    expect(closeStoreRes.statusCode).toBe(200);
    expect(closeStoreRes.json().store.isOpen).toBe(false);

    // Add espresso to cart, attempt checkout while store closed
    const espressoDetail = (
      await app.inject({ method: 'GET', url: '/api/menu/espresso' })
    ).json().product as ProductDetailDto;
    const espSweet0 = espressoDetail.optionGroups
      .find((g) => g.code === 'sweetness')!
      .values.find((v) => v.code === '0')!.id;

    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
    });

    const closedOrderTry = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: { pickupName: 'Alex', contactPhone: '+855 12 345 678' }
    });
    expect(closedOrderTry.statusCode).toBe(409);
    expect(closedOrderTry.json().error.code).toBe('STORE_CLOSED');
  });

  it('covers cart edit/delete, unpaid order cancellation, staff cancellation Telegram DM, and admin staff account management', async () => {
    const initData = signTelegramInitData(
      {
        auth_date: String(Math.floor(Date.now() / 1000) - 5),
        user: JSON.stringify({
          id: 777002,
          first_name: 'Sam',
          allows_write_to_pm: true
        })
      },
      env.TELEGRAM_BOT_TOKEN!
    );
    const tgAuth = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: { initData }
    });
    const tgToken: string = tgAuth.json().sessionToken;

    const espressoDetail = (
      await app.inject({ method: 'GET', url: '/api/menu/espresso' })
    ).json().product as ProductDetailDto;
    const espSweet0 = espressoDetail.optionGroups
      .find((g) => g.code === 'sweetness')!
      .values.find((v) => v.code === '0')!.id;

    // Add, update quantity, then delete a cart item
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
    });
    const itemId = (addRes.json().cart as CartDto).items[0]!.id;

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/cart/items/${itemId}`,
      headers: { authorization: `Bearer ${tgToken}` },
      payload: { quantity: 3, specialInstructions: 'Extra hot cup' }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().cart.items[0].quantity).toBe(3);
    expect(patchRes.json().cart.subtotalCents).toBe(900);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/cart/items/${itemId}`,
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().cart.items).toHaveLength(0);

    // Re-add item, create order, create PaymentIntent, then cancel-unpaid
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgToken}` },
      payload: { productId: espressoDetail.id, quantity: 2, optionValueIds: [espSweet0] }
    });
    const unpaidOrder = (
      await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${tgToken}` },
        payload: { pickupName: 'Sam', contactPhone: '+855 12 111 222' }
      })
    ).json().order as OrderDto;

    await app.inject({
      method: 'POST',
      url: `/api/orders/${unpaidOrder.id}/payment-intent`,
      headers: { authorization: `Bearer ${tgToken}` }
    });

    const cancelUnpaid = await app.inject({
      method: 'POST',
      url: `/api/orders/${unpaidOrder.id}/cancel-unpaid`,
      headers: { authorization: `Bearer ${tgToken}` }
    });
    expect(cancelUnpaid.statusCode).toBe(200);

    const canceledOrder = (
      await app.inject({
        method: 'GET',
        url: `/api/orders/${unpaidOrder.id}`,
        headers: { authorization: `Bearer ${tgToken}` }
      })
    ).json().order as OrderDto;
    expect(canceledOrder.status).toBe('canceled');
    expect(canceledOrder.latestPayment?.status).toBe('canceled');

    // Create second order, pay via webhook, then staff cancels with reason -> sends Telegram canceled DM
    const order2 = (
      await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${tgToken}` },
        payload: { pickupName: 'Sam', contactPhone: '+855 12 111 222' }
      })
    ).json().order as OrderDto;

    const pi2 = (
      await app.inject({
        method: 'POST',
        url: `/api/orders/${order2.id}/payment-intent`,
        headers: { authorization: `Bearer ${tgToken}` }
      })
    ).json() as PaymentIntentResponseDto;

    const okEvent = stripeGateway.buildSignedWebhook(
      'evt_ok_cancel_flow',
      'payment_intent.succeeded',
      { id: pi2.paymentIntentId, amount: 600 },
      env.STRIPE_WEBHOOK_SECRET!
    );
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': okEvent.header
      },
      payload: okEvent.payload
    });

    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );

    const staffCancel = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${order2.id}/status`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: staffCookie },
      payload: { status: 'canceled', cancelReason: 'Espresso grinder calibration in progress' }
    });
    expect(staffCancel.statusCode).toBe(200);
    expect(staffCancel.json().order.status).toBe('canceled');
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(telegramNotifier.sent.some((n) => n.orderNumber === order2.orderNumber && n.status === 'canceled')).toBe(true);

    // Admin staff user management & self-demotion protection + immediate session revocation on disable
    const { cookie: adminCookie, user: adminUser } = await signInWithBetterAuth(
      app,
      env.SEED_ADMIN_EMAIL,
      env.SEED_ADMIN_PASSWORD
    );
    const adminId = adminUser.id;

    const selfDemote = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${adminId}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { role: 'staff' }
    });
    expect(selfDemote.statusCode).toBe(400);

    const weakStaffPwRes = await app.inject({
      method: 'POST',
      url: '/api/staff/users',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: {
        email: 'weak-staff@coffee.local',
        displayName: 'Weak PW',
        role: 'staff',
        password: 'short123'
      }
    });
    expect(weakStaffPwRes.statusCode).toBe(400);

    const createBarista = await app.inject({
      method: 'POST',
      url: '/api/staff/users',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: {
        email: 'junior@coffee.local',
        displayName: 'Junior Barista',
        role: 'staff',
        password: 'BaristaPass#123'
      }
    });
    expect(createBarista.statusCode).toBe(201);
    const createdStaffId: string = createBarista.json().user.id;

    // Newly created Barista signs in via Better Auth
    const { cookie: juniorCookie } = await signInWithBetterAuth(
      app,
      'junior@coffee.local',
      'BaristaPass#123'
    );
    const juniorMe = await app.inject({
      method: 'GET',
      url: '/api/auth/staff/me',
      headers: { host: 'localhost:5173', cookie: juniorCookie }
    });
    expect(juniorMe.statusCode).toBe(200);

    // Changing staff role or rotating password immediately revokes existing Better Auth sessions
    const rolePromote = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${createdStaffId}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { role: 'admin' }
    });
    expect(rolePromote.statusCode).toBe(200);
    const juniorMeAfterRoleChange = await app.inject({
      method: 'GET',
      url: '/api/auth/staff/me',
      headers: { host: 'localhost:5173', cookie: juniorCookie }
    });
    expect(juniorMeAfterRoleChange.statusCode).toBe(401);

    const { cookie: juniorAdminCookie } = await signInWithBetterAuth(
      app,
      'junior@coffee.local',
      'BaristaPass#123'
    );
    const rotatePwWeak = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${createdStaffId}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { password: 'password123' }
    });
    expect(rotatePwWeak.statusCode).toBe(400);

    const rotatePwOk = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${createdStaffId}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { role: 'staff', password: 'RotatedBarista#456' }
    });
    expect(rotatePwOk.statusCode).toBe(200);
    const juniorMeAfterRotate = await app.inject({
      method: 'GET',
      url: '/api/auth/staff/me',
      headers: { host: 'localhost:5173', cookie: juniorAdminCookie }
    });
    expect(juniorMeAfterRotate.statusCode).toBe(401);

    const { cookie: juniorFreshCookie } = await signInWithBetterAuth(
      app,
      'junior@coffee.local',
      'RotatedBarista#456'
    );

    const disableBarista = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${createdStaffId}`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
      payload: { isActive: false }
    });
    expect(disableBarista.statusCode).toBe(200);
    expect(disableBarista.json().user.isActive).toBe(false);

    // Disabled barista's active session is immediately rejected
    const juniorMeAfterDisable = await app.inject({
      method: 'GET',
      url: '/api/auth/staff/me',
      headers: { host: 'localhost:5173', cookie: juniorFreshCookie }
    });
    expect(juniorMeAfterDisable.statusCode).toBe(401);

    const listStaff = await app.inject({
      method: 'GET',
      url: '/api/staff/users',
      headers: { host: 'localhost:5173', cookie: adminCookie }
    });
    expect(listStaff.statusCode).toBe(200);
    expect(listStaff.json().users).toHaveLength(3);
  });

  it('links Web Better Auth and Telegram Mini App accounts (code & bot deep-link) and exposes Admin Users view', async () => {
    const espressoDetail = (
      await app.inject({ method: 'GET', url: '/api/menu/espresso' })
    ).json().product as ProductDetailDto;
    const espSweet0 = espressoDetail.optionGroups
      .find((g) => g.code === 'sweetness')!
      .values.find((v) => v.code === '0')!.id;

    // 1. Register Web user A + place order KC-1001
    const webReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'linker@example.com',
        password: 'KampotPass#2026',
        name: 'Linker Web'
      }
    });
    expect(webReg.statusCode).toBe(200);
    const webCookie = extractCookieHeader(webReg.headers['set-cookie']);

    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie },
      payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
    });
    const webOrderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie },
      payload: { pickupName: 'Linker Web', contactPhone: '+855 12 999 000' }
    });
    const webOrder = webOrderRes.json().order as OrderDto;
    const webPi = (
      await app.inject({
        method: 'POST',
        url: `/api/orders/${webOrder.id}/payment-intent`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie }
      })
    ).json() as PaymentIntentResponseDto;
    const webPaidEvent = stripeGateway.buildSignedWebhook(
      'evt_link_web_paid',
      'payment_intent.succeeded',
      { id: webPi.paymentIntentId, amount: webOrder.totalCents },
      env.STRIPE_WEBHOOK_SECRET!
    );
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': webPaidEvent.header },
      payload: webPaidEvent.payload
    });

    // 2. Authenticate Telegram user A + place order KC-1002 + add item to cart
    const initDataA = signTelegramInitData(
      {
        auth_date: String(Math.floor(Date.now() / 1000) - 5),
        user: JSON.stringify({
          id: 888001,
          first_name: 'LinkerTG',
          username: 'linkertg',
          allows_write_to_pm: true
        })
      },
      env.TELEGRAM_BOT_TOKEN!
    );
    const tgAuthA = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: { initData: initDataA }
    });
    const tgTokenA: string = tgAuthA.json().sessionToken;

    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgTokenA}` },
      payload: { productId: espressoDetail.id, quantity: 2, optionValueIds: [espSweet0] }
    });
    const tgOrder = (
      await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { authorization: `Bearer ${tgTokenA}` },
        payload: { pickupName: 'Linker TG', contactPhone: '+855 12 888 777' }
      })
    ).json().order as OrderDto;

    // Add overlapping item to both carts to test cart merge
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie },
      payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
    });
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { authorization: `Bearer ${tgTokenA}` },
      payload: { productId: espressoDetail.id, quantity: 2, optionValueIds: [espSweet0] }
    });

    // 3. Web generates link code; same-platform redeem fails; Telegram redeems & merges
    const codeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/link/code',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie }
    });
    expect(codeRes.statusCode).toBe(200);
    const { code, deepLinkUrl } = codeRes.json() as { code: string; deepLinkUrl: string | null };
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(deepLinkUrl).toContain('https://t.me/KampotCoffeeTestBot?start=link_');

    const samePlatformFail = await app.inject({
      method: 'POST',
      url: '/api/auth/link/redeem',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie },
      payload: { code }
    });
    expect(samePlatformFail.statusCode).toBe(400);

    const redeemRes = await app.inject({
      method: 'POST',
      url: '/api/auth/link/redeem',
      headers: { authorization: `Bearer ${tgTokenA}` },
      payload: { code }
    });
    expect(redeemRes.statusCode).toBe(200);
    expect(redeemRes.json().merged).toBe(true);
    const mergedCustomer = redeemRes.json().customer as CustomerDto;
    expect(mergedCustomer.hasWebAccount).toBe(true);
    expect(mergedCustomer.hasTelegramAccount).toBe(true);
    expect(mergedCustomer.authMethods).toEqual(['email', 'telegram']);
    expect(mergedCustomer.telegramUsername).toBe('linkertg');

    // Reusing code rejected
    const reuseFail = await app.inject({
      method: 'POST',
      url: '/api/auth/link/redeem',
      headers: { authorization: `Bearer ${tgTokenA}` },
      payload: { code }
    });
    expect(reuseFail.statusCode).toBe(400);

    // Both Web cookie and Telegram Bearer resolve identical customer, merged cart (qty 3), and both orders
    const [webOrdersRes, tgOrdersRes, webCartRes] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/orders',
        headers: { host: 'localhost:5173', cookie: webCookie }
      }),
      app.inject({
        method: 'GET',
        url: '/api/orders',
        headers: { authorization: `Bearer ${tgTokenA}` }
      }),
      app.inject({
        method: 'GET',
        url: '/api/cart',
        headers: { host: 'localhost:5173', cookie: webCookie }
      })
    ]);

    expect((webOrdersRes.json().orders as OrderDto[]).map((o) => o.id).sort()).toEqual(
      [webOrder.id, tgOrder.id].sort()
    );
    expect((tgOrdersRes.json().orders as OrderDto[]).map((o) => o.id).sort()).toEqual(
      [webOrder.id, tgOrder.id].sort()
    );
    // 2 items still in unpaid Telegram cart + 2 added in Telegram + 1 added in Web = 5 merged items
    expect((webCartRes.json().cart as CartDto).totalItemsCount).toBe(5);

    // 4. Create an unlinked Web user and link via Telegram Bot /start link_<code> deep link, plus an unlinked TG user
    const webOnlyReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'webonly@example.com',
        password: 'KampotPass#2026',
        name: 'Web Only'
      }
    });
    const webOnlyCookie = extractCookieHeader(webOnlyReg.headers['set-cookie']);

    const webBotLinkReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'botlink@example.com',
        password: 'KampotPass#2026',
        name: 'Bot Link User'
      }
    });
    const botLinkCookie = extractCookieHeader(webBotLinkReg.headers['set-cookie']);
    const botLinkCodeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/link/code',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: botLinkCookie }
    });
    const botLinkRawCode = (botLinkCodeRes.json().code as string).replace('-', '');

    const botLinkWebhook = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 20,
          chat: { id: 888002, type: 'private' },
          from: { id: 888002, first_name: 'DeepLinkTG', username: 'deeplinktg' },
          text: `/start link_${botLinkRawCode}`
        }
      }
    });
    expect(botLinkWebhook.statusCode).toBe(200);
    expect(telegramBotClient.messages.at(-1)?.text).toContain('Web & Telegram Accounts Linked');

    // Also create a Telegram-only customer
    const initDataTgOnly = signTelegramInitData(
      {
        auth_date: String(Math.floor(Date.now() / 1000) - 5),
        user: JSON.stringify({ id: 888003, first_name: 'SoloTG', username: 'solotg' })
      },
      env.TELEGRAM_BOT_TOKEN!
    );
    await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: { initData: initDataTgOnly }
    });

    // 5. Admin Users Directory (/api/staff/customers) & RBAC
    const { cookie: baristaCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );
    const baristaBlocked = await app.inject({
      method: 'GET',
      url: '/api/staff/customers',
      headers: { host: 'localhost:5173', cookie: baristaCookie }
    });
    expect(baristaBlocked.statusCode).toBe(403);

    const { cookie: adminCookie } = await signInWithBetterAuth(
      app,
      env.SEED_ADMIN_EMAIL,
      env.SEED_ADMIN_PASSWORD
    );

    const allCustomersRes = await app.inject({
      method: 'GET',
      url: '/api/staff/customers',
      headers: { host: 'localhost:5173', cookie: adminCookie }
    });
    expect(allCustomersRes.statusCode).toBe(200);
    const allCustomers = allCustomersRes.json() as AdminCustomersListResponseDto;
    expect(allCustomers.summary).toEqual({
      totalCustomers: 4,
      webCount: 3,
      telegramCount: 3,
      linkedCount: 2
    });
    expect(allCustomers.users.some((u) => u.email === env.SEED_ADMIN_EMAIL)).toBe(false);
    expect(allCustomers.users.some((u) => u.email === env.SEED_STAFF_EMAIL)).toBe(false);

    // Filter by platform=linked & search by telegram handle
    const linkedSearchRes = await app.inject({
      method: 'GET',
      url: '/api/staff/customers?platform=linked&search=linkertg',
      headers: { host: 'localhost:5173', cookie: adminCookie }
    });
    expect(linkedSearchRes.statusCode).toBe(200);
    const linkedList = linkedSearchRes.json() as AdminCustomersListResponseDto;
    expect(linkedList.total).toBe(1);
    expect(linkedList.users[0]!).toMatchObject({
      email: 'linker@example.com',
      telegramUsername: 'linkertg',
      hasWebAccount: true,
      hasTelegramAccount: true,
      ordersCount: 2,
      paidOrdersCount: 1,
      totalSpentCents: webOrder.totalCents
    });

    // Customer detail endpoint with full order history
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/staff/customers/${linkedList.users[0]!.id}`,
      headers: { host: 'localhost:5173', cookie: adminCookie }
    });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json() as AdminCustomerDetailResponseDto;
    expect(detailBody.user.id).toBe(linkedList.users[0]!.id);
    expect(detailBody.orders).toHaveLength(2);
    expect(webOnlyCookie).toBeTruthy();

    // 6. Unlink Telegram from Web account
    const unlinkRes = await app.inject({
      method: 'POST',
      url: '/api/auth/unlink/telegram',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: webCookie }
    });
    expect(unlinkRes.statusCode).toBe(200);
    expect(unlinkRes.json().customer).toMatchObject({
      hasWebAccount: true,
      hasTelegramAccount: false,
      telegramUsername: null,
      authMethods: ['email']
    });

    // Old Telegram session is invalidated after unlink; verifying again creates an isolated Telegram profile
    const staleTgRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${tgTokenA}` }
    });
    expect(staleTgRes.statusCode).toBe(401);

    const reVerifyTgRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/verify',
      payload: {
        initData: signTelegramInitData(
          {
            auth_date: String(Math.floor(Date.now() / 1000) - 5),
            user: JSON.stringify({ id: 888001, first_name: 'LinkerTG', username: 'linkertg' })
          },
          env.TELEGRAM_BOT_TOKEN!
        )
      }
    });
    expect(reVerifyTgRes.statusCode).toBe(200);
    expect(reVerifyTgRes.json().customer.hasWebAccount).toBe(false);
    expect(reVerifyTgRes.json().customer.hasTelegramAccount).toBe(true);
  });

  it('supports Web Sign in with Telegram deep-link login, bot verified contact sharing, SMTP order status emails, and barista issue alerts', async () => {
    // 1. Browser requests a Telegram deep-link login session
    const loginReqRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/login-request',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' }
    });
    expect(loginReqRes.statusCode).toBe(200);
    expect(loginReqRes.headers['cache-control']).toContain('no-store');
    const loginNonceCookie = extractCookieHeader(loginReqRes.headers['set-cookie']);
    expect(loginNonceCookie).toContain('coffee_tg_login_nonce=');
    const { loginToken, deepLinkUrl } = loginReqRes.json() as {
      loginToken: string;
      deepLinkUrl: string;
    };
    expect(deepLinkUrl).toContain('https://t.me/KampotCoffeeTestBot?start=login_');

    // Polling from another browser without the bound nonce cookie must be rejected
    const pollWrongBrowser = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/login-poll',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: { loginToken }
    });
    expect(pollWrongBrowser.statusCode).toBe(403);

    // Polling before approval returns pending
    const pollPending = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/login-poll',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: loginNonceCookie },
      payload: { loginToken }
    });
    expect(pollPending.statusCode).toBe(200);
    expect(pollPending.json().status).toBe('pending');

    // 2. Customer taps Start in Telegram Bot -> receives explicit confirmation prompt (not auto-approved)
    const botStart = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 50,
          chat: { id: 999111, type: 'private' },
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          text: `/start login_${loginToken}`
        }
      }
    });
    expect(botStart.statusCode).toBe(200);
    expect(telegramBotClient.messages.at(-1)?.text).toContain('Confirm Website Sign-In');

    // Still pending until explicit Approve Sign-In button click
    const pollStillPending = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/login-poll',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: loginNonceCookie },
      payload: { loginToken }
    });
    expect(pollStillPending.statusCode).toBe(200);
    expect(pollStillPending.json().status).toBe('pending');

    // 2b. Customer taps Approve Sign-In inline button -> approves login and prompts to share phone
    const botApprove = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        callback_query: {
          id: 'cb-approve-1',
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          message: { message_id: 50, chat: { id: 999111, type: 'private' } },
          data: `tg_login_approve:${loginToken}`
        }
      }
    });
    expect(botApprove.statusCode).toBe(200);
    expect(telegramBotClient.messages.at(-1)?.text).toContain('Signed In to Kampot Coffee Website');

    // 3. Browser polls again with bound nonce cookie -> receives coffee_tg_web_sid cookie and authenticated customer
    const pollApproved = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/login-poll',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: loginNonceCookie },
      payload: { loginToken }
    });
    expect(pollApproved.statusCode).toBe(200);
    expect(pollApproved.json().status).toBe('authenticated');
    expect(pollApproved.json().customer).toMatchObject({
      displayName: 'Nora',
      platform: 'web',
      hasTelegramAccount: true,
      allowsWriteToPm: true,
      telegramUsername: 'noracafe'
    });
    const tgWebCookie = extractCookieHeader(pollApproved.headers['set-cookie']);

    // 4. Unverified vCard contact (missing or mismatched user_id) or invalid phone must NOT save/overwrite phone
    const unverifiedVCard = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 50_1,
          chat: { id: 999111, type: 'private' },
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          contact: { phone_number: '85512999999', first_name: 'Spoofed' }
        }
      }
    });
    expect(unverifiedVCard.statusCode).toBe(200);
    expect(telegramBotClient.messages.at(-1)?.text).toContain('Share My Phone Number');

    const invalidPhoneShare = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 50_2,
          chat: { id: 999111, type: 'private' },
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          contact: { phone_number: 'not-a-phone', first_name: 'Nora', user_id: 999111 }
        }
      }
    });
    expect(invalidPhoneShare.statusCode).toBe(200);

    const meBeforeContact = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'localhost:5173', cookie: tgWebCookie }
    });
    expect(meBeforeContact.json().customer.phone).toBeNull();

    // Verified contact matching msg.from.id saves phone number
    const contactShare = await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 51,
          chat: { id: 999111, type: 'private' },
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          contact: { phone_number: '85512777888', first_name: 'Nora', user_id: 999111 }
        }
      }
    });
    expect(contactShare.statusCode).toBe(200);
    expect(telegramBotClient.messages.at(-1)?.text).toContain('+85512777888');

    // Subsequent spoofed vCard without user_id must not overwrite saved verified phone
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/telegram',
      headers: { 'x-telegram-bot-api-secret-token': env.TELEGRAM_WEBHOOK_SECRET! },
      payload: {
        message: {
          message_id: 52,
          chat: { id: 999111, type: 'private' },
          from: { id: 999111, first_name: 'Nora', username: 'noracafe' },
          contact: { phone_number: '85512000000', first_name: 'Spoofed' }
        }
      }
    });

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { host: 'localhost:5173', cookie: tgWebCookie }
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().customer.phone).toBe('+85512777888');

    // 5. Also verify email+telegram linked order dispatches SMTP status email + barista issue alert
    const emailReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'alerts@example.com',
        password: 'KampotPass#2026',
        name: 'Alert Customer'
      }
    });
    const emailCookie = extractCookieHeader(emailReg.headers['set-cookie']);

    const espressoDetail = (
      await app.inject({ method: 'GET', url: '/api/menu/espresso' })
    ).json().product as ProductDetailDto;
    const espSweet0 = espressoDetail.optionGroups
      .find((g) => g.code === 'sweetness')!
      .values.find((v) => v.code === '0')!.id;

    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: emailCookie },
      payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
    });

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: emailCookie },
      payload: { pickupName: 'Alert Customer', contactPhone: '+855 12 444 555' }
    });
    expect(orderRes.statusCode).toBe(201);
    const alertOrder = orderRes.json().order as OrderDto;
    expect(alertOrder.contactPhone).toBe('+855 12 444 555');

    const piRes = (
      await app.inject({
        method: 'POST',
        url: `/api/orders/${alertOrder.id}/payment-intent`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: emailCookie }
      })
    ).json() as PaymentIntentResponseDto;

    const paidEvt = stripeGateway.buildSignedWebhook(
      'evt_email_status_paid',
      'payment_intent.succeeded',
      { id: piRes.paymentIntentId, amount: alertOrder.totalCents },
      env.STRIPE_WEBHOOK_SECRET!
    );
    await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': paidEvt.header },
      payload: paidEvt.payload
    });

    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(
      emailSender.orderStatusEmails.some(
        (e) => e.to === 'alerts@example.com' && e.orderNumber === alertOrder.orderNumber && e.status === 'paid'
      )
    ).toBe(true);

    // 6. Barista sends an issue alert via POST /api/staff/orders/:orderId/alert
    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );
    const alertRes = await app.inject({
      method: 'POST',
      url: `/api/staff/orders/${alertOrder.id}/alert`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: staffCookie },
      payload: { message: 'Out of oat milk — would almond milk work?' }
    });
    expect(alertRes.statusCode).toBe(200);
    expect(alertRes.json().channels).toEqual({ telegramSent: false, emailSent: true });
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(
      emailSender.orderIssueAlertEmails.some(
        (e) =>
          e.to === 'alerts@example.com' &&
          e.orderNumber === alertOrder.orderNumber &&
          e.message.includes('Out of oat milk')
      )
    ).toBe(true);
    expect(
      (alertRes.json().order as OrderDto).statusEvents?.some((ev) =>
        ev.note?.includes('Barista Alert: Out of oat milk')
      )
    ).toBe(true);
  });

  it('supports modular category, option group, option value CRUD, custom image data URLs, and cart pricing', async () => {
    const { cookie: adminCookie } = await signInWithBetterAuth(
      app,
      env.SEED_ADMIN_EMAIL,
      env.SEED_ADMIN_PASSWORD
    );

    const adminHeaders = {
      host: 'localhost:5173',
      origin: 'http://localhost:5173',
      cookie: adminCookie
    };

    // 1. Create, rename, and delete a temporary category; keep a custom category for our drink
    const tempCatRes = await app.inject({
      method: 'POST',
      url: '/api/staff/categories',
      headers: adminHeaders,
      payload: { name: 'Temp Botanicals' }
    });
    expect(tempCatRes.statusCode).toBe(201);
    const tempCategory = tempCatRes.json().category as { id: string; name: string; slug: string };
    expect(tempCategory.slug).toBe('temp-botanicals');

    const renameCatRes = await app.inject({
      method: 'PATCH',
      url: `/api/staff/categories/${tempCategory.id}`,
      headers: adminHeaders,
      payload: { name: 'Signature Botanicals' }
    });
    expect(renameCatRes.statusCode).toBe(200);
    const customCategory = renameCatRes.json().category as { id: string; name: string; slug: string };
    expect(customCategory.name).toBe('Signature Botanicals');

    const disposableCatRes = await app.inject({
      method: 'POST',
      url: '/api/staff/categories',
      headers: adminHeaders,
      payload: { name: 'Disposable Category' }
    });
    expect(disposableCatRes.statusCode).toBe(201);
    const disposableCatId = (disposableCatRes.json().category as { id: string }).id;
    const delCatRes = await app.inject({
      method: 'DELETE',
      url: `/api/staff/categories/${disposableCatId}`,
      headers: adminHeaders
    });
    expect(delCatRes.statusCode).toBe(200);

    // 2. Load existing staff option groups so we can extend seeded Cup Size & Milk
    const menuBeforeRes = await app.inject({
      method: 'GET',
      url: '/api/staff/menu',
      headers: { host: 'localhost:5173', cookie: adminCookie }
    });
    expect(menuBeforeRes.statusCode).toBe(200);
    const menuBefore = menuBeforeRes.json() as {
      optionGroups: Array<{
        id: string;
        code: string;
        name: string;
        values: Array<{ id: string; code: string; label: string }>;
      }>;
    };

    const tempGroup = menuBefore.optionGroups.find((g) => g.code === 'temperature')!;
    const sizeGroup = menuBefore.optionGroups.find((g) => g.code === 'size')!;
    const milkGroup = menuBefore.optionGroups.find((g) => g.code === 'milk')!;
    const hotValue = tempGroup.values.find((v) => v.code === 'hot')!;

    // 3. Add modular choices to Cup Size and Milk
    const addXlRes = await app.inject({
      method: 'POST',
      url: `/api/staff/option-groups/${sizeGroup.id}/values`,
      headers: adminHeaders,
      payload: { label: 'Extra Large 20 oz', priceDeltaCents: 125 }
    });
    expect(addXlRes.statusCode).toBe(201);
    const xlValue = addXlRes.json().optionValue as { id: string; label: string; priceDeltaCents: number };
    expect(xlValue.priceDeltaCents).toBe(125);

    const addCoconutRes = await app.inject({
      method: 'POST',
      url: `/api/staff/option-groups/${milkGroup.id}/values`,
      headers: adminHeaders,
      payload: { label: 'Coconut Milk', priceDeltaCents: 85 }
    });
    expect(addCoconutRes.statusCode).toBe(201);
    const coconutValue = addCoconutRes.json().optionValue as { id: string; priceDeltaCents: number };
    expect(coconutValue.priceDeltaCents).toBe(85);

    // 4. Create, edit, and delete a temporary option group, plus keep a custom Bean Origin group
    const disposableGrpRes = await app.inject({
      method: 'POST',
      url: '/api/staff/option-groups',
      headers: adminHeaders,
      payload: { name: 'Temp Group', selectionType: 'single', isRequired: false, onlyWhenIced: false }
    });
    expect(disposableGrpRes.statusCode).toBe(201);
    const disposableGrpId = (disposableGrpRes.json().optionGroup as { id: string }).id;
    const delGrpRes = await app.inject({
      method: 'DELETE',
      url: `/api/staff/option-groups/${disposableGrpId}`,
      headers: adminHeaders
    });
    expect(delGrpRes.statusCode).toBe(200);

    const originGrpRes = await app.inject({
      method: 'POST',
      url: '/api/staff/option-groups',
      headers: adminHeaders,
      payload: { name: 'Bean Origin', selectionType: 'single', isRequired: true, onlyWhenIced: false }
    });
    expect(originGrpRes.statusCode).toBe(201);
    const originGroup = originGrpRes.json().optionGroup as { id: string; name: string };

    const updateGrpRes = await app.inject({
      method: 'PATCH',
      url: `/api/staff/option-groups/${originGroup.id}`,
      headers: adminHeaders,
      payload: { name: 'Roast & Origin' }
    });
    expect(updateGrpRes.statusCode).toBe(200);
    expect((updateGrpRes.json().optionGroup as { name: string }).name).toBe('Roast & Origin');

    // Add choices to custom group, reprice one, and delete a disposable choice
    const tempValRes = await app.inject({
      method: 'POST',
      url: `/api/staff/option-groups/${originGroup.id}/values`,
      headers: adminHeaders,
      payload: { label: 'Temp Roast', priceDeltaCents: 25 }
    });
    expect(tempValRes.statusCode).toBe(201);
    const tempValId = (tempValRes.json().optionValue as { id: string }).id;
    const delValRes = await app.inject({
      method: 'DELETE',
      url: `/api/staff/option-values/${tempValId}`,
      headers: adminHeaders
    });
    expect(delValRes.statusCode).toBe(200);

    const mondulkiriRes = await app.inject({
      method: 'POST',
      url: `/api/staff/option-groups/${originGroup.id}/values`,
      headers: adminHeaders,
      payload: { label: 'Mondulkiri Single Origin', priceDeltaCents: 50 }
    });
    expect(mondulkiriRes.statusCode).toBe(201);
    const mondulkiriId = (mondulkiriRes.json().optionValue as { id: string }).id;

    const repriceRes = await app.inject({
      method: 'PATCH',
      url: `/api/staff/option-values/${mondulkiriId}`,
      headers: adminHeaders,
      payload: { priceDeltaCents: 60 }
    });
    expect(repriceRes.statusCode).toBe(200);
    expect((repriceRes.json().optionValue as { priceDeltaCents: number }).priceDeltaCents).toBe(60);

    // 5. Reject plaintext http:// image URLs, then create drink with WebP Data URL photo and modular option bindings
    const badHttpImageRes = await app.inject({
      method: 'POST',
      url: '/api/staff/products',
      headers: adminHeaders,
      payload: {
        categoryId: customCategory.id,
        slug: 'bad-http-image-drink',
        name: 'Bad HTTP Image Drink',
        description: 'Should fail validation.',
        imagePath: 'http://evil.example/track.png',
        basePriceCents: 450,
        temperatureMode: 'hot_and_iced'
      }
    });
    expect(badHttpImageRes.statusCode).toBe(400);

    const sampleWebpDataUrl =
      'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vuUAAA=';
    const createProductRes = await app.inject({
      method: 'POST',
      url: '/api/staff/products',
      headers: adminHeaders,
      payload: {
        categoryId: customCategory.id,
        slug: 'kampot-vanilla-draft',
        name: 'Kampot Vanilla Draft',
        description: 'Slow-steeped Kampot vanilla draft with modular choices.',
        imagePath: sampleWebpDataUrl,
        basePriceCents: 450,
        currency: 'USD',
        temperatureMode: 'hot_and_iced',
        isAvailable: true,
        sortOrder: 99,
        optionGroupBindings: [
          { optionGroupId: tempGroup.id, isRequired: true, defaultOptionValueId: hotValue.id, sortOrder: 1 },
          { optionGroupId: sizeGroup.id, isRequired: true, defaultOptionValueId: xlValue.id, sortOrder: 2 },
          { optionGroupId: milkGroup.id, isRequired: true, defaultOptionValueId: coconutValue.id, sortOrder: 3 },
          { optionGroupId: originGroup.id, isRequired: true, defaultOptionValueId: mondulkiriId, sortOrder: 4 }
        ]
      }
    });
    expect(createProductRes.statusCode).toBe(201);
    const createdProduct = createProductRes.json().product as {
      id: string;
      slug: string;
      imagePath: string | null;
      categoryName: string;
      optionGroups: Array<{ id: string; name: string }>;
    };
    expect(createdProduct.imagePath).toMatch(/^(\/api\/media\/inline\/product\/|data:image\/webp)/);
    expect(createdProduct.categoryName).toBe('Signature Botanicals');
    expect(createdProduct.optionGroups.some((g) => g.name === 'Roast & Origin')).toBe(true);

    // 6. Customer orders the custom drink with all custom priced options -> exact server pricing
    const custReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        name: 'Modular Drink Tester',
        email: 'modular-drink-tester@example.com',
        password: 'KampotPass#2026'
      }
    });
    expect([200, 201]).toContain(custReg.statusCode);
    const rawCustCookie = custReg.headers['set-cookie'];
    const custCookie = (Array.isArray(rawCustCookie) ? rawCustCookie : rawCustCookie ? [rawCustCookie] : [])
      .map((c) => c.split(';')[0])
      .join('; ');

    const cartRes = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {
        productId: createdProduct.id,
        quantity: 2,
        optionValueIds: [hotValue.id, xlValue.id, coconutValue.id, mondulkiriId]
      }
    });
    expect(cartRes.statusCode).toBe(201);
    const cartPayload = cartRes.json() as {
      cart: {
        subtotalCents: number;
        items: Array<{ productId: string; unitTotalCents: number; lineTotalCents: number }>;
      };
    };
    // $4.50 + $1.25 (XL) + $0.85 (Coconut) + $0.60 (Mondulkiri) = $7.20/unit * 2 = $14.40
    expect(cartPayload.cart.items).toHaveLength(1);
    expect(cartPayload.cart.items[0]?.unitTotalCents).toBe(720);
    expect(cartPayload.cart.items[0]?.lineTotalCents).toBe(1440);
    expect(cartPayload.cart.subtotalCents).toBe(1440);
  });

  it('supports CutLuy KHQR real payments, raw-body HMAC webhook verification, idempotency, scanned vs completed lifecycle, quota usage, and Stripe Sandbox fallback', async () => {
    // 1. Payment providers & staff quota endpoint
    const providersRes = await app.inject({ method: 'GET', url: '/api/payments/providers' });
    expect(providersRes.statusCode).toBe(200);
    expect(providersRes.json() as PaymentProvidersConfigDto).toEqual({
      stripeSandbox: true,
      stripePublishableKey: null,
      cutluy: true,
      cod: true
    });

    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );
    const usageRes = await app.inject({
      method: 'GET',
      url: '/api/staff/payments/cutluy-usage',
      headers: { cookie: staffCookie }
    });
    expect(usageRes.statusCode).toBe(200);
    expect(usageRes.json() as CutluyUsageDto).toMatchObject({
      configured: true,
      plan: 'free',
      limit: 50,
      used: 12,
      remaining: 38
    });

    // 2. Customer registers, adds drink to cart, creates order
    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'khqr@example.com',
        password: 'KampotPass#2026',
        name: 'Sokha KHQR'
      }
    });
    const custCookie = extractCookieHeader(reg.headers['set-cookie']);

    const espresso = (
      await app.inject({ method: 'GET', url: '/api/menu/espresso' })
    ).json().product as ProductDetailDto;
    const espSweet0 = espresso.optionGroups
      .find((g) => g.code === 'sweetness')!
      .values.find((v) => v.code === '0')!.id;

    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { productId: espresso.id, quantity: 1, optionValueIds: [espSweet0] }
    });

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { pickupName: 'Sokha', contactPhone: '+855 12 900 111' }
    });
    expect(orderRes.statusCode).toBe(201);
    const order = orderRes.json().order as OrderDto;

    // 3. Create CutLuy payment & verify reuse without polling GET /v1/payments/:id
    const cutluyRes1 = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/cutluy-payment`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie }
    });
    expect(cutluyRes1.statusCode).toBe(200);
    const cutluyPay = cutluyRes1.json() as CutluyPaymentResponseDto;
    expect(cutluyPay.cutluyPaymentId).toBe('cutluy_pay_1');
    expect(cutluyPay.qrString).toContain('000201');
    expect(cutluyPay.checkoutUrl).toContain('https://cutluy.com/pay/');
    expect(cutluyGateway.createCalls).toBe(1);

    const cutluyResReuse = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/cutluy-payment`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie }
    });
    expect(cutluyResReuse.statusCode).toBe(200);
    expect(cutluyResReuse.json().cutluyPaymentId).toBe('cutluy_pay_1');
    expect(cutluyGateway.createCalls).toBe(1);
    expect(cutluyGateway.retrieveCalls).toBe(0);

    // 4. Reject stale webhook (> 5 minutes) and modified JSON whitespace
    const staleEvt = cutluyGateway.buildSignedWebhook({
      eventId: 'evt_stale',
      type: 'payment.completed',
      payment: {
        id: cutluyPay.cutluyPaymentId,
        status: 'paid',
        amount: (order.totalCents / 100).toFixed(2)
      },
      timestamp: Math.floor(Date.now() / 1000) - 360
    });
    const staleRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': staleEvt.eventHeader,
        'x-cutluy-signature': staleEvt.signatureHeader
      },
      payload: staleEvt.payload
    });
    expect(staleRes.statusCode).toBe(400);

    const freshSigned = cutluyGateway.buildSignedWebhook({
      eventId: 'evt_scanned_1',
      type: 'payment.scanned',
      payment: {
        id: cutluyPay.cutluyPaymentId,
        status: 'scanned',
        amount: (order.totalCents / 100).toFixed(2)
      }
    });
    const mutatedWhitespacePayload = JSON.stringify(JSON.parse(freshSigned.payload), null, 2);
    const badWhitespaceRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': freshSigned.eventHeader,
        'x-cutluy-signature': freshSigned.signatureHeader
      },
      payload: mutatedWhitespacePayload
    });
    expect(badWhitespaceRes.statusCode).toBe(400);

    // 5. Valid payment.scanned updates payment to 'scanned' but NEVER fulfils the order
    const scannedRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': freshSigned.eventHeader,
        'x-cutluy-signature': freshSigned.signatureHeader
      },
      payload: freshSigned.payload
    });
    expect(scannedRes.statusCode).toBe(200);
    expect(scannedRes.json()).toEqual({ received: true });

    const afterScanOrder = (
      await app.inject({
        method: 'GET',
        url: `/api/orders/${order.id}`,
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json().order as OrderDto;
    expect(afterScanOrder.status).toBe('pending_payment');
    expect(afterScanOrder.latestPayment?.status).toBe('scanned');
    expect(afterScanOrder.latestPayment?.provider).toBe('cutluy');

    // 6. Valid payment.completed fulfils order, clears cart, and is idempotent on duplicate delivery
    const completedEvt = cutluyGateway.buildSignedWebhook({
      eventId: 'evt_completed_1',
      type: 'payment.completed',
      payment: {
        id: cutluyPay.cutluyPaymentId,
        status: 'paid',
        amount: (order.totalCents / 100).toFixed(2)
      }
    });
    const completedRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': completedEvt.eventHeader,
        'x-cutluy-signature': completedEvt.signatureHeader
      },
      payload: completedEvt.payload
    });
    expect(completedRes.statusCode).toBe(200);
    expect(completedRes.json()).toEqual({ received: true });

    const dupCompletedRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': completedEvt.eventHeader,
        'x-cutluy-signature': completedEvt.signatureHeader
      },
      payload: completedEvt.payload
    });
    expect(dupCompletedRes.statusCode).toBe(200);
    expect(dupCompletedRes.json()).toEqual({ received: true, duplicate: true });

    const paidOrder = (
      await app.inject({
        method: 'GET',
        url: `/api/orders/${order.id}`,
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json().order as OrderDto;
    expect(paidOrder.status).toBe('paid');
    expect(paidOrder.latestPayment?.status).toBe('succeeded');
    expect(paidOrder.statusEvents?.some((ev) => ev.actorType === 'cutluy_webhook')).toBe(true);

    const cartAfterCutluy = (
      await app.inject({
        method: 'GET',
        url: '/api/cart',
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json().cart as CartDto;
    expect(cartAfterCutluy.items).toHaveLength(0);

    // Drain durable notification outbox and verify CutLuy receipt email
    await drainNotificationOutbox(db, { telegramNotifier, emailSender });
    expect(
      emailSender.orderStatusEmails.filter(
        (e) => e.to === 'khqr@example.com' && e.orderNumber === order.orderNumber
      )
    ).toHaveLength(1);

    // 7. 402 quota_exceeded returns 402 CUTLUY_QUOTA_EXCEEDED and order can fall back to Stripe Sandbox
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { productId: espresso.id, quantity: 1, optionValueIds: [espSweet0] }
    });
    const order2 = (
      await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
        payload: { pickupName: 'Sokha', contactPhone: '+855 12 900 111' }
      })
    ).json().order as OrderDto;

    cutluyGateway.nextCreateError = new AppError(
      402,
      'CUTLUY_QUOTA_EXCEEDED',
      'Free tier limit reached',
      { fallbackProvider: 'stripe' }
    );
    const quotaFailRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${order2.id}/cutluy-payment`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie }
    });
    expect(quotaFailRes.statusCode).toBe(402);
    expect(quotaFailRes.json().error.code).toBe('CUTLUY_QUOTA_EXCEEDED');

    const fallbackStripeRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${order2.id}/payment-intent`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie }
    });
    expect(fallbackStripeRes.statusCode).toBe(200);
    expect((fallbackStripeRes.json() as PaymentIntentResponseDto).sandbox).toBe(true);
  });

  it('enforces SSE origin rejection before hijack, per-principal concurrent stream cap, and customer cookieCache bypass on mutations', async () => {
    const custReg = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'sse-cust@example.com',
        password: 'KampotPass#2026',
        name: 'SSE Customer'
      }
    });
    expect([200, 201]).toContain(custReg.statusCode);
    const custCookie = extractCookieHeader(custReg.headers['set-cookie']);

    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );

    // 1. Disallowed Origin rejected with 403 before SSE hijack
    const badCustSse = await app.inject({
      method: 'GET',
      url: '/api/orders/stream',
      headers: { host: 'localhost:5173', origin: 'https://evil.example', cookie: custCookie }
    });
    expect(badCustSse.statusCode).toBe(403);
    expect(badCustSse.json().error.code).toBe('ORIGIN_NOT_ALLOWED');

    const badStaffSse = await app.inject({
      method: 'GET',
      url: '/api/staff/orders/stream',
      headers: { host: 'localhost:5173', origin: 'https://evil.example', cookie: staffCookie }
    });
    expect(badStaffSse.statusCode).toBe(403);
    expect(badStaffSse.json().error.code).toBe('ORIGIN_NOT_ALLOWED');

    // 2. Concurrent SSE streams beyond MAX_SSE_STREAMS_PER_PRINCIPAL (5) evict the oldest stream
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = new URL(address);
    const openRequests: http.ClientRequest[] = [];
    const openResponses: http.IncomingMessage[] = [];
    try {
      const openSse = () =>
        new Promise<{
          req: http.ClientRequest;
          res: http.IncomingMessage;
          closedPromise: Promise<void>;
        }>((resolve, reject) => {
          const req = http.request(
            {
              hostname: baseUrl.hostname,
              port: baseUrl.port,
              path: '/api/orders/stream',
              method: 'GET',
              headers: {
                host: 'localhost:5173',
                origin: 'http://localhost:5173',
                cookie: custCookie
              }
            },
            (res) => {
              const closedPromise = new Promise<void>((resClosed) => {
                res.on('end', resClosed);
                res.on('close', resClosed);
              });
              res.once('data', () => resolve({ req, res, closedPromise }));
            }
          );
          req.on('error', reject);
          req.end();
        });

      const streams: Array<{
        req: http.ClientRequest;
        res: http.IncomingMessage;
        closedPromise: Promise<void>;
      }> = [];
      for (let i = 0; i < 5; i++) {
        const s = await openSse();
        streams.push(s);
        openRequests.push(s.req);
        openResponses.push(s.res);
      }

      // Opening the 6th stream evicts the 1st stream
      const sixth = await openSse();
      streams.push(sixth);
      openRequests.push(sixth.req);
      openResponses.push(sixth.res);

      await expect(
        Promise.race([
          streams[0]!.closedPromise.then(() => 'closed'),
          new Promise<string>((r) => setTimeout(() => r('timeout'), 1500))
        ])
      ).resolves.toBe('closed');

      for (const res of openResponses) res.destroy();
      for (const req of openRequests) req.destroy();

      // 3. Banning a customer immediately blocks subsequent mutating requests despite cookieCache
      const espressoDetail = (
        await app.inject({ method: 'GET', url: '/api/menu/espresso' })
      ).json().product as ProductDetailDto;
      const espSweet0 = espressoDetail.optionGroups
        .find((g) => g.code === 'sweetness')!
        .values.find((v) => v.code === '0')!.id;

      await db.execute(
        sql`UPDATE auth_users SET banned = true WHERE email = 'sse-cust@example.com'`
      );

      const bannedMutation = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
        payload: { productId: espressoDetail.id, quantity: 1, optionValueIds: [espSweet0] }
      });
      expect([401, 403]).toContain(bannedMutation.statusCode);
    } finally {
      await app.close();
    }
  });

  it('reconciles Stripe Checkout Sessions directly via /stripe-confirm and resolves payment_intent.succeeded webhooks via metadata.orderId fallback', async () => {
    const signUpRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'stripe.reconcile@example.com',
        password: 'StripeReconcile#2026!',
        name: 'Stripe Reconcile'
      }
    });
    expect(signUpRes.statusCode).toBe(200);
    const cust = { cookie: extractCookieHeader(signUpRes.headers['set-cookie']) };
    const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
    const menu = menuRes.json() as MenuResponseDto;
    const latteSummary = menu.products.find((p) => p.slug === 'caffe-latte')!;
    const detail = (
      await app.inject({ method: 'GET', url: `/api/menu/${latteSummary.slug}` })
    ).json().product as ProductDetailDto;
    const reqOpts = detail.optionGroups
      .filter((g) => g.isRequired && !g.onlyWhenIced)
      .map((g) => g.defaultOptionValueId ?? g.values[0]!.id);

    const placeOrderWithSession = async () => {
      const addRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
        payload: { productId: detail.id, quantity: 1, optionValueIds: reqOpts }
      });
      expect(addRes.statusCode).toBe(201);

      const ordRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
        payload: {
          pickupName: 'Stripe Reconcile',
          contactPhone: '+855 12 800 900',
          pickupLocationId: menu.locations[0]!.id
        }
      });
      expect(ordRes.statusCode).toBe(201);
      const order = ordRes.json().order as OrderDto;

      const sessRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${order.id}/stripe-checkout-session`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
        payload: {}
      });
      expect(sessRes.statusCode).toBe(200);
      const session = sessRes.json() as StripeCheckoutSessionResponseDto;
      expect(session.sessionId).toMatch(/^cs_test_/);
      return { order, session };
    };

    // 1. Order confirmed directly via POST /api/orders/:orderId/stripe-confirm when Checkout Session is paid
    const first = await placeOrderWithSession();

    // Unpaid open session stays pending_payment
    const unpaidConfirm = await app.inject({
      method: 'POST',
      url: `/api/orders/${first.order.id}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
      payload: {}
    });
    expect(unpaidConfirm.statusCode).toBe(200);
    expect(unpaidConfirm.json()).toMatchObject({
      confirmed: false,
      order: { id: first.order.id, status: 'pending_payment' }
    });

    // Amount mismatch on paid Checkout Session is rejected
    const storedFirst = stripeGateway.sessions.get(first.session.sessionId)!;
    stripeGateway.sessions.set(first.session.sessionId, {
      ...storedFirst,
      status: 'complete',
      paymentStatus: 'paid',
      paymentIntentId: 'pi_mismatch_1',
      amountTotal: storedFirst.amountTotal - 50
    });
    const mismatchRes = await app.inject({
      method: 'POST',
      url: `/api/orders/${first.order.id}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
      payload: {}
    });
    expect(mismatchRes.statusCode).toBe(400);

    // Valid paid Checkout Session transitions order -> paid, clears cart, and is idempotent
    stripeGateway.sessions.set(first.session.sessionId, {
      ...storedFirst,
      status: 'complete',
      paymentStatus: 'paid',
      paymentIntentId: 'pi_cs_confirmed_1',
      amountTotal: storedFirst.amountTotal
    });
    const confirmOk = await app.inject({
      method: 'POST',
      url: `/api/orders/${first.order.id}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
      payload: {}
    });
    expect(confirmOk.statusCode).toBe(200);
    expect(confirmOk.json()).toMatchObject({
      confirmed: true,
      order: { id: first.order.id, status: 'paid' }
    });

    const repeatConfirm = await app.inject({
      method: 'POST',
      url: `/api/orders/${first.order.id}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: cust.cookie },
      payload: {}
    });
    expect(repeatConfirm.statusCode).toBe(200);
    expect(repeatConfirm.json().confirmed).toBe(true);

    // 2. payment_intent.succeeded webhook resolves Checkout Session payment via metadata.orderId even when payments.stripe_payment_intent_id holds cs_test_...
    const second = await placeOrderWithSession();
    const webhookEvt = stripeGateway.buildSignedWebhook(
      'evt_pi_cs_fallback_2',
      'payment_intent.succeeded',
      {
        id: 'pi_from_checkout_session_2',
        amount: second.order.totalCents,
        metadata: { orderId: second.order.id }
      },
      env.STRIPE_WEBHOOK_SECRET!
    );
    const webhookRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': webhookEvt.header
      },
      payload: webhookEvt.payload
    });
    expect(webhookRes.statusCode).toBe(200);
    expect(webhookRes.json()).toEqual({ received: true });

    const fetchedSecond = await app.inject({
      method: 'GET',
      url: `/api/orders/${second.order.id}`,
      headers: { host: 'localhost:5173', cookie: cust.cookie }
    });
    expect(fetchedSecond.statusCode).toBe(200);
    expect(fetchedSecond.json().order.status).toBe('paid');
  });

  it('withholds order creation and KDS visibility until payment completes via /api/checkout/* sessions', async () => {
    const signUpRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
      payload: {
        email: 'prepay.guard@example.com',
        password: 'PrepayGuard#2026!',
        name: 'Prepay Guard'
      }
    });
    expect(signUpRes.statusCode).toBe(200);
    const custCookie = extractCookieHeader(signUpRes.headers['set-cookie']);

    const { cookie: staffCookie } = await signInWithBetterAuth(
      app,
      env.SEED_STAFF_EMAIL,
      env.SEED_STAFF_PASSWORD
    );

    const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
    const menu = menuRes.json() as MenuResponseDto;
    const latteSummary = menu.products.find((p) => p.slug === 'caffe-latte')!;
    const detail = (
      await app.inject({ method: 'GET', url: `/api/menu/${latteSummary.slug}` })
    ).json().product as ProductDetailDto;
    const reqOpts = detail.optionGroups
      .filter((g) => g.isRequired && !g.onlyWhenIced)
      .map((g) => g.defaultOptionValueId ?? g.values[0]!.id);

    const addCartRes = await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { productId: detail.id, quantity: 1, optionValueIds: reqOpts }
    });
    expect(addCartRes.statusCode).toBe(201);

    // 1. Start Stripe checkout session -> 0 orders & 0 KDS tickets should exist
    const stripeSessRes = await app.inject({
      method: 'POST',
      url: '/api/checkout/stripe-session',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {
        pickupName: 'Prepay Guard',
        contactPhone: '+855 12 800 901',
        pickupLocationId: menu.locations[0]!.id
      }
    });
    expect(stripeSessRes.statusCode).toBe(200);
    const stripeSess = stripeSessRes.json() as CheckoutStripeSessionResponseDto;
    expect(stripeSess.checkoutSessionId).toBeTruthy();

    const ordersCountAfterInit = await db.execute<{ cnt: number }>(
      sql`SELECT count(*)::int AS cnt FROM orders`
    );
    expect(ordersCountAfterInit.rows[0]!.cnt).toBe(0);

    const kdsTicketsRes = await app.inject({
      method: 'GET',
      url: '/api/staff/kds/tickets',
      headers: { host: 'localhost:5173', cookie: staffCookie }
    });
    expect(kdsTicketsRes.statusCode).toBe(200);
    expect(kdsTicketsRes.json().tickets).toHaveLength(0);

    // Confirming while unpaid leaves 0 orders
    const unconfirmedStripe = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${stripeSess.checkoutSessionId}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {}
    });
    expect(unconfirmedStripe.statusCode).toBe(200);
    expect(unconfirmedStripe.json()).toEqual({ confirmed: false, order: null });
    expect((await db.execute<{ cnt: number }>(sql`SELECT count(*)::int AS cnt FROM orders`)).rows[0]!.cnt).toBe(0);

    // Canceling unpaid Stripe session keeps 0 orders and keeps cart items intact
    const cancelStripeSess = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${stripeSess.checkoutSessionId}/cancel`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie }
    });
    expect(cancelStripeSess.statusCode).toBe(200);
    expect((await db.execute<{ cnt: number }>(sql`SELECT count(*)::int AS cnt FROM orders`)).rows[0]!.cnt).toBe(0);

    // 2. Start CutLuy session -> payment.scanned leaves 0 orders; payment.completed materializes paid order
    const cutluySessRes = await app.inject({
      method: 'POST',
      url: '/api/checkout/cutluy-session',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {
        pickupName: 'Prepay Guard',
        contactPhone: '+855 12 800 901',
        pickupLocationId: menu.locations[0]!.id
      }
    });
    expect(cutluySessRes.statusCode).toBe(200);
    const cutluySess = cutluySessRes.json() as CheckoutCutluySessionResponseDto;
    expect((await db.execute<{ cnt: number }>(sql`SELECT count(*)::int AS cnt FROM orders`)).rows[0]!.cnt).toBe(0);

    const scannedWebhook = cutluyGateway.buildSignedWebhook({
      eventId: 'evt_prepay_scanned_1',
      type: 'payment.scanned',
      payment: {
        id: cutluySess.cutluyPaymentId,
        status: 'scanned',
        amount: (cutluySess.amountCents / 100).toFixed(2)
      }
    });
    const scannedRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': scannedWebhook.eventHeader,
        'x-cutluy-signature': scannedWebhook.signatureHeader
      },
      payload: scannedWebhook.payload
    });
    expect(scannedRes.statusCode).toBe(200);
    expect((await db.execute<{ cnt: number }>(sql`SELECT count(*)::int AS cnt FROM orders`)).rows[0]!.cnt).toBe(0);

    const statusAfterScan = (
      await app.inject({
        method: 'GET',
        url: `/api/checkout/sessions/${cutluySess.checkoutSessionId}`,
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json() as CheckoutSessionStatusDto;
    expect(statusAfterScan.session.status).toBe('scanned');
    expect(statusAfterScan.order).toBeNull();

    const paidWebhook = cutluyGateway.buildSignedWebhook({
      eventId: 'evt_prepay_paid_1',
      type: 'payment.completed',
      payment: {
        id: cutluySess.cutluyPaymentId,
        status: 'paid',
        amount: (cutluySess.amountCents / 100).toFixed(2)
      }
    });
    const paidRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/cutluy',
      headers: {
        'content-type': 'application/json',
        'x-cutluy-event': paidWebhook.eventHeader,
        'x-cutluy-signature': paidWebhook.signatureHeader
      },
      payload: paidWebhook.payload
    });
    expect(paidRes.statusCode).toBe(200);

    const statusAfterPaid = (
      await app.inject({
        method: 'GET',
        url: `/api/checkout/sessions/${cutluySess.checkoutSessionId}`,
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json() as CheckoutSessionStatusDto;
    expect(statusAfterPaid.session.status).toBe('completed');
    expect(statusAfterPaid.order?.status).toBe('paid');

    // Cart was cleared only once paid order materialized, and KDS now shows the paid order's ticket
    const cartAfterPaid = (
      await app.inject({
        method: 'GET',
        url: '/api/cart',
        headers: { host: 'localhost:5173', cookie: custCookie }
      })
    ).json() as { cart: CartDto };
    expect(cartAfterPaid.cart.items).toHaveLength(0);

    const kdsAfterPaid = await app.inject({
      method: 'GET',
      url: '/api/staff/kds/tickets',
      headers: { host: 'localhost:5173', cookie: staffCookie }
    });
    expect(kdsAfterPaid.statusCode).toBe(200);
    expect(kdsAfterPaid.json().tickets.some((t: { orderId: string }) => t.orderId === statusAfterPaid.order!.id)).toBe(true);

    // 3. Stripe checkout session materializes on /stripe-confirm only once paid, and legacy pending_payment stays off KDS
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { productId: detail.id, quantity: 1, optionValueIds: reqOpts }
    });
    const stripeSess2Res = await app.inject({
      method: 'POST',
      url: '/api/checkout/stripe-session',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {
        pickupName: 'Prepay Stripe',
        contactPhone: '+855 12 800 902',
        pickupLocationId: menu.locations[0]!.id
      }
    });
    expect(stripeSess2Res.statusCode).toBe(200);
    const stripeSess2 = stripeSess2Res.json() as CheckoutStripeSessionResponseDto;
    const storedSess2 = stripeGateway.sessions.get(stripeSess2.sessionId)!;
    stripeGateway.sessions.set(stripeSess2.sessionId, {
      ...storedSess2,
      status: 'complete',
      paymentStatus: 'paid',
      paymentIntentId: 'pi_prepay_confirmed_2'
    });
    const confirm2 = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${stripeSess2.checkoutSessionId}/stripe-confirm`,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {}
    });
    expect(confirm2.statusCode).toBe(200);
    expect(confirm2.json()).toMatchObject({
      confirmed: true,
      order: { status: 'paid' }
    });

    // Legacy POST /api/orders (pending_payment) must NOT appear on KDS tickets
    await app.inject({
      method: 'POST',
      url: '/api/cart/items',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: { productId: detail.id, quantity: 1, optionValueIds: reqOpts }
    });
    const legacyPendingRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: custCookie },
      payload: {
        pickupName: 'Legacy Pending',
        contactPhone: '+855 12 800 903',
        pickupLocationId: menu.locations[0]!.id
      }
    });
    expect(legacyPendingRes.statusCode).toBe(201);
    const legacyPendingId = legacyPendingRes.json().order.id as string;
    const kdsWithLegacyPending = await app.inject({
      method: 'GET',
      url: '/api/staff/kds/tickets',
      headers: { host: 'localhost:5173', cookie: staffCookie }
    });
    expect(
      kdsWithLegacyPending.json().tickets.some((t: { orderId: string }) => t.orderId === legacyPendingId)
    ).toBe(false);
  });

  it('queries third-party profile pictures for Google/Facebook/Telegram logins while blocking local email/password sign-up accounts', async () => {
    const appWithThirdPartyMock = await buildApp({
      env,
      db,
      stripeGateway,
      cutluyGateway,
      telegramNotifier,
      emailSender,
      enableRateLimit: false,
      logger: false,
      thirdPartyPictureDeps: {
        fetchImpl: (async (url: string | URL) => {
          const s = String(url);
          if (s.includes('googleapis.com')) {
            return new Response(
              JSON.stringify({ picture: 'https://lh3.googleusercontent.com/a/oauth-avatar-v2' }),
              { status: 200 }
            );
          }
          if (s.includes('lh3.googleusercontent.com')) {
            return new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
              status: 200,
              headers: { 'content-type': 'image/png' }
            });
          }
          return new Response('{}', { status: 404 });
        }) as unknown as typeof fetch,
        getTelegramPhotoDataUrl: async () =>
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      }
    });

    try {
      // 1. Local email + password sign-up never sets or queries a third-party profile picture
      const localSignUp = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'local.only@example.com',
          password: 'LocalOnlyPass#2026',
          name: 'Local Signup User',
          image: 'https://evil.example/injected-avatar.png'
        }
      });
      expect(localSignUp.statusCode).toBe(200);
      const localCookie = extractCookieHeader(localSignUp.headers['set-cookie']);

      const localMe = await appWithThirdPartyMock.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { host: 'localhost:5173', cookie: localCookie }
      });
      expect(localMe.statusCode).toBe(200);
      expect(localMe.json().customer.image).toBeNull();
      expect(localMe.json().customer.authMethods).toEqual(['email']);

      const localQueryGet = await appWithThirdPartyMock.inject({
        method: 'GET',
        url: '/api/auth/profile/third-party-picture',
        headers: { host: 'localhost:5173', cookie: localCookie }
      });
      expect(localQueryGet.statusCode).toBe(400);
      expect(localQueryGet.json().error.code).toBe('THIRD_PARTY_AUTH_REQUIRED');

      const localQueryPost = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/profile/third-party-picture',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: localCookie },
        payload: {}
      });
      expect(localQueryPost.statusCode).toBe(400);
      expect(localQueryPost.json().error.code).toBe('THIRD_PARTY_AUTH_REQUIRED');

      // 2. Guest checkout sessions cannot query third-party profile pictures either
      const guestRes = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/guest',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { displayName: 'Guest Tester' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);
      const guestQuery = await appWithThirdPartyMock.inject({
        method: 'GET',
        url: '/api/auth/profile/third-party-picture',
        headers: { host: 'localhost:5173', cookie: guestCookie }
      });
      expect(guestQuery.statusCode).toBe(400);
      expect(guestQuery.json().error.code).toBe('THIRD_PARTY_AUTH_REQUIRED');

      // 3. Telegram Mini App login extracts verified photo_url and allows querying/syncing Telegram photo
      const nowSec = Math.floor(Date.now() / 1000);
      const tgInit = signTelegramInitData(
        {
          auth_date: String(nowSec),
          user: JSON.stringify({
            id: 55112233,
            first_name: 'Nadia',
            username: 'nadia_tg',
            photo_url: 'https://t.me/i/userpic/320/nadia.jpg',
            allows_write_to_pm: true
          })
        },
        env.TELEGRAM_BOT_TOKEN!
      );
      const tgVerifyRes = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/telegram/verify',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { initData: tgInit }
      });
      expect(tgVerifyRes.statusCode).toBe(200);
      expect(tgVerifyRes.json().customer.image).toBe('https://t.me/i/userpic/320/nadia.jpg');
      const tgBearer = tgVerifyRes.json().sessionToken as string;

      const tgPictureSync = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/profile/third-party-picture',
        headers: { authorization: `Bearer ${tgBearer}` },
        payload: { provider: 'telegram' }
      });
      expect(tgPictureSync.statusCode).toBe(200);
      expect(tgPictureSync.json().provider).toBe('telegram');
      expect(tgPictureSync.json().customer.image).toMatch(/^\/api\/media\/inline\/customer-avatar\//);

      // 4. Google third-party login user can query and sync their Google profile picture
      const googleUserSignUp = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'oauth.google@example.com',
          password: 'GoogleUser#2026!',
          name: 'OAuth Google User'
        }
      });
      expect(googleUserSignUp.statusCode).toBe(200);
      const googleCookie = extractCookieHeader(googleUserSignUp.headers['set-cookie']);
      const googleCustomerId = (
        await appWithThirdPartyMock.inject({
          method: 'GET',
          url: '/api/auth/me',
          headers: { host: 'localhost:5173', cookie: googleCookie }
        })
      ).json().customer.id as string;

      const baUserRow = await db.execute<{ better_auth_user_id: string }>(
        sql`SELECT better_auth_user_id FROM customers WHERE id = ${googleCustomerId}::uuid`
      );
      const baUserId = baUserRow.rows[0]!.better_auth_user_id;
      await db.execute(sql`
        INSERT INTO auth_accounts (id, account_id, provider_id, user_id, access_token)
        VALUES ('acc_google_test_1', 'goog_sub_123', 'google', ${baUserId}, 'mock-google-token')
      `);

      const googleGetRes = await appWithThirdPartyMock.inject({
        method: 'GET',
        url: '/api/auth/profile/third-party-picture?provider=google',
        headers: { host: 'localhost:5173', cookie: googleCookie }
      });
      expect(googleGetRes.statusCode).toBe(200);
      expect(googleGetRes.json()).toEqual({
        provider: 'google',
        imageUrl: 'https://lh3.googleusercontent.com/a/oauth-avatar-v2'
      });

      const googlePostRes = await appWithThirdPartyMock.inject({
        method: 'POST',
        url: '/api/auth/profile/third-party-picture',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: googleCookie },
        payload: { provider: 'google' }
      });
      expect(googlePostRes.statusCode).toBe(200);
      expect(googlePostRes.json().customer.image).toBe(
        'https://lh3.googleusercontent.com/a/oauth-avatar-v2'
      );

      const googleAvatarProxy = await appWithThirdPartyMock.inject({
        method: 'GET',
        url: '/api/auth/profile/avatar',
        headers: { host: 'localhost:5173', cookie: googleCookie }
      });
      expect(googleAvatarProxy.statusCode).toBe(200);
      expect(googleAvatarProxy.headers['content-type']).toBe('image/png');
    } finally {
      await appWithThirdPartyMock.close();
    }
  });
});
