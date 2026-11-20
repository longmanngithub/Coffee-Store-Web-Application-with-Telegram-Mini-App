import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  CartDto,
  MenuResponseDto,
  OrderDto,
  PaymentIntentResponseDto,
  PickupLocationDto,
  ProductDetailDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import type {
  CreatePaymentIntentInput,
  StripeGateway,
  StripePaymentIntentData
} from '../src/modules/payments/gateway.js';
import type { TelegramBotClient, TelegramBotCommand } from '../src/modules/telegram/bot.js';
import type {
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
  readonly intents = new Map<string, StripePaymentIntentData>();

  constructor(secretKey: string) {
    this.stripe = new Stripe(secretKey);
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

class SpyTelegramNotifier implements TelegramNotifier {
  readonly sent: OrderNotificationPayload[] = [];
  private nextMessageId = 9001;

  async notifyOrderStatus(payload: OrderNotificationPayload): Promise<TelegramNotificationResult> {
    this.sent.push(payload);
    if (payload.existingMessageId) {
      return { messageId: payload.existingMessageId };
    }
    return { messageId: this.nextMessageId++ };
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

function extractCookie(setCookieHeader: string | string[] | undefined, name: string): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const match = list.find((c) => c.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Cookie ${name} not found in Set-Cookie header`);
  }
  return match.split(';')[0]!;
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
    STRIPE_SECRET_KEY: 'sk_test_integration_suite',
    STRIPE_WEBHOOK_SECRET: 'whsec_integration_suite_secret',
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
  let stripeGateway: TestStripeGateway;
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
        order_status_events,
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
        staff_users,
        pickup_locations,
        store_settings
      RESTART IDENTITY CASCADE
    `);
    await db.execute(sql`ALTER SEQUENCE order_number_seq RESTART WITH 1001`);
    await seedDatabase(db, env);

    stripeGateway = new TestStripeGateway(env.STRIPE_SECRET_KEY);
    telegramNotifier = new SpyTelegramNotifier();
    telegramBotClient = new SpyTelegramBotClient();
    app = await buildApp({
      env,
      db,
      stripeGateway,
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
    expect(menu.locations).toHaveLength(5);
    expect(menu.locations.map((l) => l.slug)).toEqual([
      'bkk1-flagship',
      'toul-kork-tk',
      'riverside-sisowath',
      'russian-market-ttp',
      'koh-pich'
    ]);
    expect(menu.categories).toHaveLength(3);
    expect(menu.products).toHaveLength(9);

    const locsRes = await app.inject({ method: 'GET', url: '/api/locations' });
    expect(locsRes.statusCode).toBe(200);
    const locs = locsRes.json().locations as PickupLocationDto[];
    expect(locs).toHaveLength(5);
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

  it('handles standalone Web register/login/logout with HttpOnly cookies and Origin protection', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/web/register',
      headers: { origin: 'http://localhost:5173' },
      payload: {
        email: 'Maya@Example.com',
        password: 'password123',
        displayName: 'Maya Bean'
      }
    });
    expect(reg.statusCode).toBe(201);
    const cookie = extractCookie(reg.headers['set-cookie'], 'coffee_sid');
    expect(reg.json().customer.email).toBe('maya@example.com');

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie }
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().customer.platform).toBe('web');

    // Disallowed Origin on cookie-authenticated mutation must be rejected
    const badOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/web/logout',
      headers: { cookie, origin: 'https://evil.example' }
    });
    expect(badOrigin.statusCode).toBe(403);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/web/logout',
      headers: { cookie, origin: 'http://localhost:5173' }
    });
    expect(logout.statusCode).toBe(200);

    const meAfter = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie }
    });
    expect(meAfter.statusCode).toBe(401);

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/web/login',
      payload: { email: 'maya@example.com', password: 'password123' }
    });
    expect(login.statusCode).toBe(200);
    expect(extractCookie(login.headers['set-cookie'], 'coffee_sid')).toContain('coffee_sid=');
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
      env.TELEGRAM_BOT_TOKEN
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
      payload: { pickupName: 'Alex', pickupLocationId: toulKork.id }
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
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/staff/login',
      payload: { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD }
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminCookie = extractCookie(adminLogin.headers['set-cookie'], 'coffee_staff_sid');

    const updatePrice = await app.inject({
      method: 'PATCH',
      url: `/api/staff/products/${latteDetail.id}`,
      headers: { cookie: adminCookie },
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
      env.STRIPE_WEBHOOK_SECRET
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
      env.STRIPE_WEBHOOK_SECRET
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

    // Telegram received 'paid' DM notification once (creates single receipt message 9001)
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

    // Barista login
    const staffLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/staff/login',
      payload: { email: env.SEED_STAFF_EMAIL, password: env.SEED_STAFF_PASSWORD }
    });
    expect(staffLogin.statusCode).toBe(200);
    const staffCookie = extractCookie(staffLogin.headers['set-cookie'], 'coffee_staff_sid');

    // Barista cannot access Admin-only endpoints (403)
    const baristaAdminTry = await app.inject({
      method: 'PATCH',
      url: '/api/staff/store',
      headers: { cookie: staffCookie },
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
    expect(telegramNotifier.sent).toHaveLength(3);
    expect(telegramNotifier.sent[2]).toMatchObject({
      orderNumber: 'KC-1001',
      status: 'ready_for_pickup',
      existingMessageId: 9001
    });

    const toDone = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${createdOrder.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'completed' }
    });
    expect(toDone.statusCode).toBe(200);
    expect(toDone.json().order.status).toBe('completed');
    expect(toDone.json().order.estimatedPrepMinutes).toBeNull();
    expect(toDone.json().order.estimatedReadyAt).toBeNull();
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
    expect(telegramBotClient.messages[1]!.text).toContain('Phnom Penh Pickup Locations');
    expect(telegramBotClient.messages[1]!.text).toContain('BKK1 Flagship');
    expect(telegramBotClient.messages[2]!.text).toContain('Caffe Latte');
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
      payload: { pickupName: 'Alex' }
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
      env.TELEGRAM_BOT_TOKEN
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
        payload: { pickupName: 'Sam' }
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
        payload: { pickupName: 'Sam' }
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
      env.STRIPE_WEBHOOK_SECRET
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

    const staffLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/staff/login',
      payload: { email: env.SEED_STAFF_EMAIL, password: env.SEED_STAFF_PASSWORD }
    });
    const staffCookie = extractCookie(staffLogin.headers['set-cookie'], 'coffee_staff_sid');

    const staffCancel = await app.inject({
      method: 'PATCH',
      url: `/api/staff/orders/${order2.id}/status`,
      headers: { cookie: staffCookie },
      payload: { status: 'canceled', cancelReason: 'Espresso grinder calibration in progress' }
    });
    expect(staffCancel.statusCode).toBe(200);
    expect(staffCancel.json().order.status).toBe('canceled');
    expect(telegramNotifier.sent.some((n) => n.orderNumber === order2.orderNumber && n.status === 'canceled')).toBe(true);

    // Admin staff user management & self-demotion protection
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/staff/login',
      payload: { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD }
    });
    const adminCookie = extractCookie(adminLogin.headers['set-cookie'], 'coffee_staff_sid');
    const adminId: string = adminLogin.json().staff.id;

    const selfDemote = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${adminId}`,
      headers: { cookie: adminCookie },
      payload: { role: 'staff' }
    });
    expect(selfDemote.statusCode).toBe(400);

    const createBarista = await app.inject({
      method: 'POST',
      url: '/api/staff/users',
      headers: { cookie: adminCookie },
      payload: {
        email: 'junior@coffee.local',
        displayName: 'Junior Barista',
        role: 'staff',
        password: 'barista-password-123'
      }
    });
    expect(createBarista.statusCode).toBe(201);
    const createdStaffId: string = createBarista.json().user.id;

    const disableBarista = await app.inject({
      method: 'PATCH',
      url: `/api/staff/users/${createdStaffId}`,
      headers: { cookie: adminCookie },
      payload: { isActive: false }
    });
    expect(disableBarista.statusCode).toBe(200);
    expect(disableBarista.json().user.isActive).toBe(false);

    const listStaff = await app.inject({
      method: 'GET',
      url: '/api/staff/users',
      headers: { cookie: adminCookie }
    });
    expect(listStaff.statusCode).toBe(200);
    expect(listStaff.json().users).toHaveLength(3);
  });
});
