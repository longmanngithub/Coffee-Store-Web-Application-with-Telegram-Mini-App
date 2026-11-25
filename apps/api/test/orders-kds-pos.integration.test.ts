import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  BranchCapacityStatusDto,
  KdsStationTicketDto,
  MenuResponseDto,
  OrderDto,
  PaymentReconciliationSummaryDto,
  PosRegisterSessionDto,
  ProductBundleDto,
  ProductDetailDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { orderPickupCredentials, posCashMovements } from '../src/db/operationsPosSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { orders, payments } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { evaluateBranchCapacity } from '../src/modules/orders/operations.js';
import { drainNotificationOutbox } from '../src/modules/notifications/worker.js';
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
  readonly sentAlerts: Array<{ to: string; orderNumber: string; message: string }> = [];
  readonly sentStatuses: Array<{ to: string; orderNumber: string; status: string }> = [];
  async sendVerificationEmail() {}
  async sendPasswordResetEmail() {}
  async sendOrderStatusEmail(params: { to: string; orderNumber: string; status: string }) {
    this.sentStatuses.push({ to: params.to, orderNumber: params.orderNumber, status: params.status });
  }
  async sendOrderIssueAlertEmail(params: { to: string; orderNumber: string; message: string }) {
    this.sentAlerts.push({ to: params.to, orderNumber: params.orderNumber, message: params.message });
  }
  async sendGenericEmail() {}
}

class FakeStripeGateway implements StripeGateway {
  private counter = 0;
  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    this.counter += 1;
    return {
      id: `pi_domain3_${this.counter}`,
      clientSecret: `pi_domain3_${this.counter}_secret`,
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
      id: `cutluy_d3_${Date.now()}`,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_d3',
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
      id: 'evt_d3',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: { id: 'cutluy_d3', status: 'succeeded', amount: '1.00', currency: 'USD', referenceId: null, metadata: null }
    };
  }
}

class RecordingNotifier implements TelegramNotifier {
  readonly statuses: Array<{ orderNumber: string; status: string }> = [];
  readonly alerts: Array<{ orderNumber: string; message: string }> = [];
  async notifyOrderStatus(params: { orderNumber: string; status: string }) {
    this.statuses.push({ orderNumber: params.orderNumber, status: params.status });
    return { messageId: 7001 };
  }
  async notifyOrderIssueAlert(params: { orderNumber: string; message: string }) {
    this.alerts.push({ orderNumber: params.orderNumber, message: params.message });
  }
}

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
  'Domain 3 Orders, Payments & Store Operations Suite (Real PostgreSQL)',
  () => {
    let env: AppEnv;
    let db: AppDb;
    let pool: ReturnType<typeof createDb>['pool'];
    let app: FastifyInstance;
    let emailRecorder: RecordingEmailSender;
    let tgRecorder: RecordingNotifier;

    beforeAll(async () => {
      await runMigrations(TEST_DATABASE_URL!);
      env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_domain3_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain3_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain3_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain3_test',
        TELEGRAM_BOT_TOKEN: '123456:domain3_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain3Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain3_test',
        BETTER_AUTH_SECRET: 'test-domain3-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!'
      });
      emailRecorder = new RecordingEmailSender();
      tgRecorder = new RecordingNotifier();
      const conn = createDb(TEST_DATABASE_URL!);
      db = conn.db;
      pool = conn.pool;
      app = await buildApp({
        env,
        db,
        emailSender: emailRecorder,
        stripeGateway: new FakeStripeGateway(),
        cutluyGateway: new FakeCutluyGateway(),
        telegramNotifier: tgRecorder,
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
      await db.execute(
        sql`TRUNCATE TABLE
          pos_cash_movements,
          pos_register_sessions,
          order_receipts_invoices,
          order_refunds,
          order_exceptions,
          order_pickup_credentials,
          order_packaging_items,
          kds_order_item_tickets,
          branch_capacity_configs,
          payment_verifications,
          notification_deliveries,
          audit_logs,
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
          product_bundle_slot_items,
          product_bundle_slots,
          product_bundles,
          pricing_adjustment_approvals,
          scheduled_price_changes,
          tax_categories,
          branch_product_overrides,
          branch_equipment_status,
          branch_ingredient_stocks,
          product_availability_restrictions,
          membership_branch_scopes,
          merchant_memberships,
          merchant_roles,
          sessions,
          account_link_tokens,
          telegram_login_tokens,
          auth_identities,
          customers,
          staff_users,
          auth_sessions,
          auth_accounts,
          auth_verifications,
          auth_users,
          product_option_groups,
          option_values,
          option_groups,
          products,
          categories,
          promo_banners,
          pickup_locations,
          store_settings,
          merchants
        RESTART IDENTITY CASCADE`
      );
      await seedDatabase(db, env);
      emailRecorder.sentAlerts.length = 0;
      emailRecorder.sentStatuses.length = 0;
      tgRecorder.statuses.length = 0;
      tgRecorder.alerts.length = 0;
    });

    async function setupCustomerAndBranches() {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');

      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      const menu = menuRes.json() as MenuResponseDto;
      const branchA = menu.locations.find((l) => l.slug === 'bkk1-flagship') ?? menu.locations[0]!;
      const branchB = menu.locations.find((l) => l.slug === 'toul-kork-tk') ?? menu.locations[1]!;

      // Create separate Cashier (Branch A), Barista (Branch A), Barista (Branch B), Manager (Branch A)
      const createStaff = async (email: string, displayName: string, role: 'staff' | 'admin', roleKey: string, branchId: string) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/staff/users',
          headers: { cookie: adminCookie, host: 'localhost:5173', origin: 'http://localhost:5173' },
          payload: {
            email,
            displayName,
            role,
            roleKey,
            branchScopeMode: 'selected_branches',
            branchIds: [branchId],
            password: 'KampotOps#2026!'
          }
        });
        expect(res.statusCode).toBe(201);
        return signInWeb(app, email, 'KampotOps#2026!');
      };

      const cashierCookie = await createStaff('cashier.a@coffee.local', 'Cashier A', 'staff', 'cashier', branchA.id);
      const baristaCookie = await createStaff('barista.a@coffee.local', 'Barista A', 'staff', 'barista', branchA.id);
      const baristaBCookie = await createStaff('barista.b@coffee.local', 'Barista B', 'staff', 'barista', branchB.id);
      const managerCookie = await createStaff('manager.a@coffee.local', 'Manager A', 'admin', 'branch_manager', branchA.id);

      // Register customer
      const signUpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'd3customer@example.com',
          password: 'CustomerPass#2026!',
          name: 'Dara Customer'
        }
      });
      expect(signUpRes.statusCode).toBe(200);
      const customerCookie = extractCookieHeader(signUpRes.headers['set-cookie']);

      return {
        adminCookie,
        cashierCookie,
        baristaCookie,
        baristaBCookie,
        managerCookie,
        customerCookie,
        branchA,
        branchB,
        menu
      };
    }

    async function createMultiStationCombo(adminCookie: string, menu: MenuResponseDto) {
      const espressoProd = menu.products.find((p) => p.temperatureMode === 'hot_and_iced' && p.categorySlug === 'espresso-classics') ?? menu.products[0]!;
      const coldProd = menu.products.find((p) => p.temperatureMode === 'iced_only' || p.categorySlug === 'cold-craft') ?? menu.products[1]!;
      const bakeryProd = menu.products.find((p) => p.categorySlug === 'bakery-pastries' || p.categorySlug === 'hot-breakfast') ?? menu.products[2]!;

      const [espDetail, coldDetail, bakDetail] = await Promise.all([
        app.inject({ method: 'GET', url: `/api/menu/${espressoProd.slug}` }).then((r) => r.json().product as ProductDetailDto),
        app.inject({ method: 'GET', url: `/api/menu/${coldProd.slug}` }).then((r) => r.json().product as ProductDetailDto),
        app.inject({ method: 'GET', url: `/api/menu/${bakeryProd.slug}` }).then((r) => r.json().product as ProductDetailDto)
      ]);

      const bundleRes = await app.inject({
        method: 'POST',
        url: '/api/staff/bundles',
        headers: { cookie: adminCookie, host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          slug: `morning-trio-${Date.now()}`,
          name: 'Kampot Morning Trio',
          description: 'Hot espresso + iced craft + bakery pastry',
          bundleType: 'configurable',
          bundlePriceCents: 950,
          isActive: true,
          slots: [
            {
              slotCode: 'hot_espresso',
              slotName: 'Hot Espresso',
              minSelect: 1,
              maxSelect: 1,
              items: [{ productId: espDetail.id, isDefault: true, surchargeCents: 0, allowModifiers: true }]
            },
            {
              slotCode: 'cold_craft',
              slotName: 'Iced Signature',
              minSelect: 1,
              maxSelect: 1,
              items: [{ productId: coldDetail.id, isDefault: true, surchargeCents: 0, allowModifiers: true }]
            },
            {
              slotCode: 'bakery',
              slotName: 'Artisan Pastry',
              minSelect: 1,
              maxSelect: 1,
              items: [{ productId: bakDetail.id, isDefault: true, surchargeCents: 0, allowModifiers: true }]
            }
          ]
        }
      });
      expect(bundleRes.statusCode).toBe(201);
      const bundle = bundleRes.json().bundle as ProductBundleDto;

      return { bundle, espDetail, coldDetail, bakDetail };
    }

    it('1. rehearses 0000 -> 0011 upgrade on a disposable PostgreSQL database and preserves historical orders & RLS', async () => {
      const parsed = new URL(TEST_DATABASE_URL!);
      const adminUrl = new URL(TEST_DATABASE_URL!);
      adminUrl.pathname = '/postgres';
      const tmpDbName = 'coffee_d3_rehearsal_tmp';

      const adminClient = new Client({ connectionString: adminUrl.toString() });
      await adminClient.connect();
      await adminClient.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [tmpDbName]
      );
      await adminClient.query(`DROP DATABASE IF EXISTS ${tmpDbName}`);
      await adminClient.query(`CREATE DATABASE ${tmpDbName}`);
      await adminClient.end();

      const tmpUrl = new URL(TEST_DATABASE_URL!);
      tmpUrl.pathname = `/${tmpDbName}`;
      const tmpClient = new Client({ connectionString: tmpUrl.toString() });
      await tmpClient.connect();

      try {
        const priorMigrations = [
          '0000_slow_silverclaw.sql',
          '0001_rich_grandmaster.sql',
          '0002_swift_hobgoblin.sql',
          '0003_telegram_login_and_order_phone.sql',
          '0004_cutluy_qr_payments.sql',
          '0005_promo_banners_and_storage.sql',
          '0006_domain1_platform_and_tenancy.sql',
          '0007_domain2_rbac_and_catalog.sql',
          '0008_nullable_membership_role_id.sql',
          '0009_domain2_slice2_recipes_modifiers_windows.sql',
          '0010_domain2_full_commerce_suite.sql'
        ];
        for (const f of priorMigrations) {
          await executeMigrationSqlFile(tmpClient, f);
        }

        // Seed a historical Domain 2 completed order before applying 0011
        await tmpClient.query(
          `INSERT INTO customers (id, display_name, is_guest) VALUES ('11111111-1111-4111-8111-111111111111', 'Historical Customer', false)`
        );
        await tmpClient.query(
          `INSERT INTO orders (id, merchant_id, order_number, customer_id, source_platform, pickup_name, status, subtotal_cents, total_cents, currency, payment_classification, verification_status)
           VALUES ('22222222-2222-4222-8222-222222222222', $1, 'KC-900', '11111111-1111-4111-8111-111111111111', 'web', 'Historical Customer', 'completed', 450, 450, 'USD', 'real_external', 'staff_verified')`,
          [KAMPOT_MERCHANT_ID]
        );

        await executeMigrationSqlFile(tmpClient, '0011_domain3_orders_payments_operations.sql');

        const hist = await tmpClient.query(
          `SELECT order_number, status, preparation_status, handoff_status FROM orders WHERE id = '22222222-2222-4222-8222-222222222222'`
        );
        expect(hist.rows[0]).toMatchObject({
          order_number: 'KC-900',
          status: 'completed',
          preparation_status: 'completed',
          handoff_status: 'handed_off'
        });

        const rlsCheck = await tmpClient.query(
          `SELECT relname, relrowsecurity FROM pg_class WHERE relname IN (
            'branch_capacity_configs', 'kds_order_item_tickets', 'order_packaging_items',
            'order_pickup_credentials', 'pos_register_sessions', 'pos_cash_movements',
            'order_receipts_invoices', 'order_exceptions', 'order_refunds'
          )`
        );
        expect(rlsCheck.rows).toHaveLength(9);
        for (const r of rlsCheck.rows) {
          expect(r.relrowsecurity).toBe(true);
        }
      } finally {
        await tmpClient.end();
        const cleanup = new Client({ connectionString: adminUrl.toString() });
        await cleanup.connect();
        await cleanup.query(`DROP DATABASE IF EXISTS ${tmpDbName}`);
        await cleanup.end();
      }
      expect(parsed.pathname).toContain('test');
    });

    it('2. Batch 1 (Core pickup flow): combo checkout, acceptance, payment-independent prep, customer slide ack, payment-gated handoff, wrong-branch & repeat-scan guards', async () => {
      const {
        adminCookie,
        cashierCookie,
        baristaCookie,
        baristaBCookie,
        customerCookie,
        branchA,
        branchB,
        menu
      } = await setupCustomerAndBranches();
      const { bundle, espDetail, coldDetail, bakDetail } = await createMultiStationCombo(adminCookie, menu);

      // Customer adds combo to cart & places order
      const addRes = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: customerCookie },
        payload: {
          bundleId: bundle.id,
          branchId: branchA.id,
          quantity: 1,
          selections: [
            {
              slotId: bundle.slots[0]!.id,
              productId: espDetail.id,
              optionValueIds: pickDefaultOptions(espDetail, false),
              specialInstructions: 'Extra hot please'
            },
            {
              slotId: bundle.slots[1]!.id,
              productId: coldDetail.id,
              optionValueIds: pickDefaultOptions(coldDetail, true)
            },
            {
              slotId: bundle.slots[2]!.id,
              productId: bakDetail.id,
              optionValueIds: pickDefaultOptions(bakDetail, false)
            }
          ]
        }
      });
      expect(addRes.statusCode).toBe(201);

      const orderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: {
          pickupName: 'Dara Combo',
          contactPhone: '+855 12 345 678',
          pickupLocationId: branchA.id,
          checkoutCurrency: 'USD'
        }
      });
      expect(orderRes.statusCode).toBe(201);
      const createdOrder = orderRes.json().order as OrderDto;
      expect(createdOrder.acceptanceStatus).toBe('pending_acceptance');
      expect(createdOrder.preparationStatus).toBe('queued');
      expect(createdOrder.verificationStatus).toBe('unverified');
      expect(createdOrder.items).toHaveLength(3);

      // Accept order at Branch A (shows every combo component & note to staff)
      const acceptRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${createdOrder.id}/accept`,
        headers: { cookie: baristaCookie }
      });
      expect(acceptRes.statusCode).toBe(200);
      const acceptedOrder = acceptRes.json().order as OrderDto;
      expect(acceptedOrder.acceptanceStatus).toBe('accepted');
      expect(acceptedOrder.preparationStatus).toBe('accepted');
      expect(acceptedOrder.items.every((i) => i.bundleNameSnapshot === 'Kampot Morning Trio')).toBe(true);
      expect(acceptedOrder.items[0]!.specialInstructions).toBe('Extra hot please');
      // Staff must NOT see secret pickup PIN before customer presents it
      expect(acceptedOrder.pickupCredential).toBeNull();

      // Prepare & mark ready BEFORE verifying real cash/QR payment (orthogonal prep policy)
      const toPrep = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${createdOrder.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing', expectedVersion: acceptedOrder.version }
      });
      expect(toPrep.statusCode).toBe(200);
      expect(toPrep.json().order.status).toBe('preparing');

      // Stale/duplicate status update does not advance twice
      const stalePrep = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${createdOrder.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing', expectedVersion: acceptedOrder.version }
      });
      expect(stalePrep.statusCode).toBe(200);
      expect(stalePrep.json().idempotentReplay).toBe(true);

      const toReady = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${createdOrder.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'ready_for_pickup', expectedVersion: toPrep.json().order.version }
      });
      expect(toReady.statusCode).toBe(200);
      expect(toReady.json().order.status).toBe('ready_for_pickup');
      expect(toReady.json().order.handoffStatus).toBe('awaiting_verification');

      // Customer slides to confirm pickup -> acknowledges readiness and reveals PIN/QR without completing order
      const slideRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${createdOrder.id}/confirm-pickup`,
        headers: { cookie: customerCookie }
      });
      expect(slideRes.statusCode).toBe(200);
      expect(slideRes.json().pickupAcknowledged).toBe(true);
      const custReadyOrder = slideRes.json().order as OrderDto;
      expect(custReadyOrder.status).toBe('ready_for_pickup');
      expect(custReadyOrder.handoffStatus).toBe('customer_acknowledged');
      const pinCode = custReadyOrder.pickupCredential?.pinCode;
      const qrToken = custReadyOrder.pickupCredential?.qrToken;
      expect(pinCode).toMatch(/^\d{6}$/);
      expect(qrToken).toContain('KC-PICKUP:');

      // Wrong branch staff cannot verify pickup
      const wrongBranchRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${createdOrder.id}/verify-pickup`,
        headers: { cookie: baristaBCookie },
        payload: { code: pinCode!, branchId: branchB.id }
      });
      expect(wrongBranchRes.statusCode).toBe(409);
      expect(wrongBranchRes.json().error.code).toBe('WRONG_PICKUP_BRANCH');

      // Attempt staff handoff BEFORE real payment verification -> blocked
      const beforePayRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${createdOrder.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: pinCode!, branchId: branchA.id }
      });
      expect(beforePayRes.statusCode).toBe(409);
      expect(beforePayRes.json().error.code).toBe('PAYMENT_VERIFICATION_REQUIRED');

      // Cashier manually verifies cash payment
      const payRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${createdOrder.id}/record-manual-payment`,
        headers: { cookie: cashierCookie },
        payload: { method: 'cash', note: 'Paid at pickup counter' }
      });
      expect(payRes.statusCode).toBe(201);
      expect(payRes.json().order.verificationStatus).toBe('staff_verified');

      // Staff verifies pickup with customer QR code -> completes order
      const verifyHandoffRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${createdOrder.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: qrToken!, branchId: branchA.id }
      });
      expect(verifyHandoffRes.statusCode).toBe(200);
      const completedOrder = verifyHandoffRes.json().order as OrderDto;
      expect(completedOrder.status).toBe('completed');
      expect(completedOrder.handoffStatus).toBe('handed_off');

      // Repeat scan of consumed code is rejected
      const repeatScanRes = await app.inject({
        method: 'POST',
        url: `/api/staff/pickup/verify-code`,
        headers: { cookie: baristaCookie },
        payload: { code: qrToken!, branchId: branchA.id }
      });
      expect(repeatScanRes.statusCode).toBe(409);
      expect(repeatScanRes.json().error.code).toBe('PICKUP_CODE_ALREADY_USED');
    });

    it('3. Batch 2 (Counter operations): POS orders, register sessions, cash movements, balanced & discrepancy close, invoices, and sandbox isolation', async () => {
      const { cashierCookie, managerCookie, branchA, menu } = await setupCustomerAndBranches();
      const drink = menu.products[0]!;

      // Cash POS order without an open register session must be rejected before creating order/payment
      const noRegCashRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'No Register Cash Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(noRegCashRes.statusCode).toBe(409);
      expect(noRegCashRes.json().error.code).toBe('REGISTER_SESSION_REQUIRED');
      const noRegOrders = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.pickupName, 'No Register Cash Guest'));
      expect(noRegOrders).toHaveLength(0);

      // Open register session with $50.00 float
      const openRegRes = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-1', openingFloatCents: 5000 }
      });
      expect(openRegRes.statusCode).toBe(201);
      const regSession = openRegRes.json().session as PosRegisterSessionDto;
      expect(regSession.expectedCashCents).toBe(5000);

      // POS Order 1: Cash (explicitly bound to open register session, exact StaffPosPage payload)
      const posCashRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Counter Cash Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: regSession.id,
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(posCashRes.statusCode).toBe(201);
      const cashOrder = posCashRes.json().order as OrderDto;
      expect(cashOrder.sourcePlatform).toBe('pos');
      expect(cashOrder.verificationStatus).toBe('staff_verified');

      // POS Order 2: External KHQR
      const posKhqrRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Counter KHQR Guest',
          paymentMethod: 'external_khqr',
          externalReference: 'ABA-998877',
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(posKhqrRes.statusCode).toBe(201);

      // POS Order 3: Stripe Sandbox Simulation (must stay out of register cash and real revenue)
      const posSandboxRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Sandbox Test Guest',
          paymentMethod: 'sandbox_test',
          items: [{ productId: drink.id, quantity: 2 }]
        }
      });
      expect(posSandboxRes.statusCode).toBe(201);
      expect(posSandboxRes.json().order.paymentClassification).toBe('simulated_sandbox');

      // Cash movements: +$10.00 paid_in, -$5.00 paid_out
      await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regSession.id}/movements`,
        headers: { cookie: cashierCookie },
        payload: { movementType: 'paid_in', amountCents: 1000, reason: 'Change coins added' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regSession.id}/movements`,
        headers: { cookie: cashierCookie },
        payload: { movementType: 'paid_out', amountCents: 500, reason: 'Ice bag purchase' }
      });

      // Issue formal tax invoice for cashOrder
      const invRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${cashOrder.id}/invoice`,
        headers: { cookie: cashierCookie },
        payload: {
          documentType: 'tax_invoice',
          customerTaxName: 'Kampot Partner Co.',
          customerTaxId: 'KH-VAT-12345'
        }
      });
      expect(invRes.statusCode).toBe(200);
      expect(invRes.json().invoice.invoiceNumber).toBe(`INV-${cashOrder.orderNumber}`);

      // Close register with $1.00 discrepancy -> closed_discrepancy_pending -> manager approves
      const expectedCash = 5000 + cashOrder.totalCents + 1000 - 500;
      const closeRes = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regSession.id}/close`,
        headers: { cookie: cashierCookie },
        payload: { countedCashCents: expectedCash - 100, closeNote: 'Short $1.00' }
      });
      expect(closeRes.statusCode).toBe(200);
      const closedReg = closeRes.json().session as PosRegisterSessionDto;
      expect(closedReg.expectedCashCents).toBe(expectedCash);
      expect(closedReg.discrepancyCents).toBe(-100);
      expect(closedReg.status).toBe('closed_discrepancy_pending');

      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regSession.id}/approve-discrepancy`,
        headers: { cookie: managerCookie },
        payload: { approvalNote: 'Verified coin count variance' }
      });
      expect(approveRes.statusCode).toBe(200);
      expect(approveRes.json().session.status).toBe('closed_approved');

      // Financial reconciliation verifies single-counting and sandbox exclusion
      const reconRes = await app.inject({
        method: 'GET',
        url: `/api/staff/payments/reconciliation?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(reconRes.statusCode).toBe(200);
      const recon = reconRes.json().reconciliation as PaymentReconciliationSummaryDto;
      expect(recon.verifiedCashCents).toBe(cashOrder.totalCents);
      expect(recon.verifiedExternalKhqrCents).toBe(posKhqrRes.json().order.totalCents);
      expect(recon.excludedSandboxCount).toBe(1);
      expect(recon.excludedSandboxCents).toBe(posSandboxRes.json().order.totalCents);
      expect(recon.duplicateLedgerEntriesDetected).toBe(0);

      // Register close serialization vs concurrent cash movement & POS cash sale
      const reg2Open = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-2', openingFloatCents: 3000 }
      });
      expect(reg2Open.statusCode).toBe(201);
      const reg2 = reg2Open.json().session as PosRegisterSessionDto;

      const [close2Res, move2Res, pos2Res] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/registers/sessions/${reg2.id}/close`,
          headers: { cookie: cashierCookie },
          payload: { countedCashCents: 3000, closeNote: 'Concurrent close race' }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/registers/sessions/${reg2.id}/movements`,
          headers: { cookie: cashierCookie },
          payload: { movementType: 'paid_in', amountCents: 400, reason: 'Concurrent paid in' }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'Concurrent Cash Guest',
            paymentMethod: 'cash',
            registerSessionId: reg2.id,
            items: [{ productId: drink.id, quantity: 1 }]
          }
        })
      ]);

      if (close2Res.statusCode !== 200) {
        throw new Error(`Expected close2Res 200, got ${close2Res.statusCode}: ${close2Res.body}`);
      }
      expect(close2Res.statusCode).toBe(200);
      expect([201, 409]).toContain(move2Res.statusCode);
      expect([201, 409]).toContain(pos2Res.statusCode);
      if (move2Res.statusCode === 409) {
        expect(move2Res.json().error.code).toBe('REGISTER_SESSION_CLOSED');
      }
      const closedReg2 = close2Res.json().session as PosRegisterSessionDto;
      if (pos2Res.statusCode === 409) {
        expect(pos2Res.json().error.code).toBe('REGISTER_SESSION_CLOSED');
        const raceOrders = await db
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.pickupName, 'Concurrent Cash Guest'));
        expect(raceOrders).toHaveLength(0);
      } else {
        const wonOrder = pos2Res.json().order as OrderDto;
        const cashSalesOnClosed = closedReg2.movements.filter(
          (m) => m.orderId === wonOrder.id && m.movementType === 'cash_sale'
        );
        expect(cashSalesOnClosed).toHaveLength(1);
      }
      const expectedReg2Cash =
        3000 +
        (move2Res.statusCode === 201 ? 400 : 0) +
        (pos2Res.statusCode === 201 ? (pos2Res.json().order as OrderDto).totalCents : 0);
      expect(closedReg2.expectedCashCents).toBe(expectedReg2Cash);

      // Post-close movement & POS cash sale targeting closed register (or implicit branch register) must fail before order/payment
      const postCloseMove = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${reg2.id}/movements`,
        headers: { cookie: cashierCookie },
        payload: { movementType: 'paid_in', amountCents: 100, reason: 'Late drawer entry' }
      });
      expect(postCloseMove.statusCode).toBe(409);
      expect(postCloseMove.json().error.code).toBe('REGISTER_SESSION_CLOSED');

      const postCloseSale = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Late Cash Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: reg2.id,
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(postCloseSale.statusCode).toBe(409);
      expect(postCloseSale.json().error.code).toBe('REGISTER_SESSION_CLOSED');

      const postCloseImplicit = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Late Cash Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(postCloseImplicit.statusCode).toBe(409);
      expect(postCloseImplicit.json().error.code).toBe('REGISTER_SESSION_CLOSED');
      const lateOrders = await db
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.pickupName, 'Late Cash Guest'));
      expect(lateOrders).toHaveLength(0);
    });

    it('4. Batch 3 (Preparation & capacity): multi-station combo KDS routing, bump idempotency, packaging substitutions, and concurrent capacity locking', async () => {
      const { adminCookie, baristaCookie, managerCookie, customerCookie, branchA, menu } =
        await setupCustomerAndBranches();
      const { bundle, espDetail, coldDetail, bakDetail } = await createMultiStationCombo(adminCookie, menu);

      // Configure Branch A capacity: max 1 concurrent order (so 2nd concurrent order cannot overbook)
      const capSet = await app.inject({
        method: 'PUT',
        url: `/api/staff/capacity/${branchA.id}`,
        headers: { cookie: managerCookie },
        payload: {
          maxConcurrentOrders: 1,
          maxActiveCupsPerWindow: 10,
          throttleThresholdPct: 50,
          throttleExtraMinutes: 6
        }
      });
      expect(capSet.statusCode).toBe(200);

      // Open register for Branch A cash POS counter combo
      const openRegB3 = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: managerCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-B3', openingFloatCents: 5000 }
      });
      expect(openRegB3.statusCode).toBe(201);

      // Place combo order via POS (immediately accepted -> routes across espresso_bar, cold_bar, bakery_kitchen)
      const posCombo = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Multi Station Combo',
          paymentMethod: 'cash',
          bundles: [
            {
              bundleId: bundle.id,
              quantity: 1,
              selections: [
                {
                  slotId: bundle.slots[0]!.id,
                  productId: espDetail.id,
                  optionValueIds: pickDefaultOptions(espDetail, false)
                },
                {
                  slotId: bundle.slots[1]!.id,
                  productId: coldDetail.id,
                  optionValueIds: pickDefaultOptions(coldDetail, true)
                },
                {
                  slotId: bundle.slots[2]!.id,
                  productId: bakDetail.id,
                  optionValueIds: pickDefaultOptions(bakDetail, false)
                }
              ]
            }
          ]
        }
      });
      expect(posCombo.statusCode).toBe(201);
      const comboOrder = posCombo.json().order as OrderDto;

      // Second order at full branch capacity is blocked with 409 BRANCH_AT_CAPACITY
      const capBlocked = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Overflow Guest',
          paymentMethod: 'cash',
          items: [{ productId: espDetail.id, quantity: 1 }]
        }
      });
      expect(capBlocked.statusCode).toBe(409);
      expect(capBlocked.json().error.code).toBe('BRANCH_AT_CAPACITY');

      // Check public capacity feedback
      const pubCap = await app.inject({ method: 'GET', url: `/api/locations/${branchA.id}/capacity` });
      expect(pubCap.statusCode).toBe(200);
      expect((pubCap.json().capacity as BranchCapacityStatusDto).throttleStatus).toBe('at_capacity');

      // Fetch KDS tickets -> verify 3 stations represented & reconnect syncedAt works
      const kdsRes = await app.inject({
        method: 'GET',
        url: `/api/staff/kds/tickets?branchId=${branchA.id}`,
        headers: { cookie: baristaCookie }
      });
      expect(kdsRes.statusCode).toBe(200);
      const tickets = kdsRes.json().tickets as KdsStationTicketDto[];
      expect(tickets).toHaveLength(3);
      expect(kdsRes.json().syncedAt).toBeTruthy();

      const firstTicket = tickets[0]!;
      // Duplicate bump with same mutationKey must not advance twice
      const bump1 = await app.inject({
        method: 'POST',
        url: `/api/staff/kds/tickets/${firstTicket.id}/bump`,
        headers: { cookie: baristaCookie },
        payload: { expectedVersion: firstTicket.version, mutationKey: 'mut-bump-1' }
      });
      expect(bump1.statusCode).toBe(200);
      expect(bump1.json().ticket.status).toBe('in_progress');

      const bump1Dup = await app.inject({
        method: 'POST',
        url: `/api/staff/kds/tickets/${firstTicket.id}/bump`,
        headers: { cookie: baristaCookie },
        payload: { expectedVersion: firstTicket.version, mutationKey: 'mut-bump-1' }
      });
      expect(bump1Dup.statusCode).toBe(200);
      expect(bump1Dup.json().idempotentReplay).toBe(true);
      expect(bump1Dup.json().ticket.status).toBe('in_progress');

      // Promote order priority to rush
      const prioRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${comboOrder.id}/priority`,
        headers: { cookie: baristaCookie },
        payload: { priorityLevel: 'rush', note: 'Regular waiting' }
      });
      expect(prioRes.statusCode).toBe(200);
      expect(prioRes.json().order.priorityLevel).toBe('rush');

      // Advance all 3 station tickets to ready -> order transitions to ready_for_pickup
      for (const t of tickets) {
        await app.inject({
          method: 'POST',
          url: `/api/staff/kds/tickets/${t.id}/bump`,
          headers: { cookie: baristaCookie },
          payload: { targetStatus: 'ready' }
        });
      }

      // Check packaging checklist & substitute cup carrier
      const pkgGet = await app.inject({
        method: 'GET',
        url: `/api/staff/orders/${comboOrder.id}/packaging`,
        headers: { cookie: baristaCookie }
      });
      expect(pkgGet.statusCode).toBe(200);
      expect(pkgGet.json().packagingItems.some((p: { packagingCode: string }) => p.packagingCode === 'cup_carrier')).toBe(true);

      const pkgSub = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${comboOrder.id}/packaging`,
        headers: { cookie: baristaCookie },
        payload: {
          items: [
            {
              packagingCode: 'cup_carrier',
              status: 'substituted',
              packedQty: 1,
              substitutePackagingCode: 'kraft_tote_2',
              substitutePackagingName: 'Kraft 2-Drink Tote',
              note: 'Out of molded carriers'
            }
          ]
        }
      });
      expect(pkgSub.statusCode).toBe(200);
      expect(pkgSub.json().packagingItems.find((p: { packagingCode: string }) => p.packagingCode === 'cup_carrier')?.status).toBe('substituted');

      // Pause branch -> customer checkout blocked with 409 BRANCH_PAUSED
      await app.inject({
        method: 'PUT',
        url: `/api/staff/capacity/${branchA.id}`,
        headers: { cookie: managerCookie },
        payload: { isPaused: true, pauseReason: 'Espresso machine descaling' }
      });
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie },
        payload: { productId: espDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(espDetail, false), branchId: branchA.id }
      });
      const pausedOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: { pickupName: 'Blocked', contactPhone: '+855 12 111 222', pickupLocationId: branchA.id }
      });
      expect(pausedOrderRes.statusCode).toBe(409);
      expect(pausedOrderRes.json().error.code).toBe('BRANCH_PAUSED');
    });

    it('5. Batch 4 (Exceptions & no-shows): stage cancellation, verified refund, pickup extension, expired code, no-show, and branch disruption notices', async () => {
      const { cashierCookie, baristaCookie, managerCookie, customerCookie, branchA, menu } =
        await setupCustomerAndBranches();
      const drink = menu.products[0]!;

      // Open register for counter cash POS order
      const openRegB4 = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-B4', openingFloatCents: 5000 }
      });
      expect(openRegB4.statusCode).toBe(201);

      // Create & pay cash order at counter -> start preparing
      const posRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Refund Guest',
          paymentMethod: 'cash',
          items: [{ productId: drink.id, quantity: 1 }]
        }
      });
      expect(posRes.statusCode).toBe(201);
      const orderA = posRes.json().order as OrderDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderA.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });

      // Barista cannot cancel an in-prep order directly via /cancel OR /status (unified policy)
      const baristaCancelDenied = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderA.id}/cancel`,
        headers: { cookie: baristaCookie },
        payload: { reason: 'Customer changed mind' }
      });
      expect(baristaCancelDenied.statusCode).toBe(403);
      expect(baristaCancelDenied.json().error.code).toBe('MANAGER_APPROVAL_REQUIRED');

      const baristaStatusCancelBypassDenied = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderA.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'canceled', cancelReason: 'Bypass attempt via status endpoint' }
      });
      expect(baristaStatusCancelBypassDenied.statusCode).toBe(403);
      expect(baristaStatusCancelBypassDenied.json().error.code).toBe('MANAGER_APPROVAL_REQUIRED');

      // Manager cancels during prep -> flags refund_pending
      const mgrCancel = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderA.id}/cancel`,
        headers: { cookie: managerCookie },
        payload: { reason: 'Approved cancel during prep' }
      });
      expect(mgrCancel.statusCode).toBe(200);
      expect(mgrCancel.json().needsRefund).toBe(true);
      expect(mgrCancel.json().order.exceptionStatus).toBe('refund_pending');

      // Partial refund (200 cents) pending -> duplicate concurrent verification -> preserves remaining verified balance
      const partialCreate = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderA.id}/refunds`,
        headers: { cookie: managerCookie },
        payload: {
          amountCents: 200,
          refundMethod: 'cash',
          idempotencyKey: 'rf-partial-200',
          reason: 'Partial counter refund ($2.00)',
          verifyImmediately: false
        }
      });
      expect(partialCreate.statusCode).toBe(201);
      const partialRefundId = partialCreate.json().refund.id as string;

      // Retry with same idempotencyKey returns existing pending refund without creating a duplicate
      const partialRetry = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderA.id}/refunds`,
        headers: { cookie: managerCookie },
        payload: {
          amountCents: 200,
          refundMethod: 'cash',
          idempotencyKey: 'rf-partial-200',
          reason: 'Partial counter refund ($2.00)',
          verifyImmediately: false
        }
      });
      expect(partialRetry.statusCode).toBe(200);
      expect(partialRetry.json().idempotentReplay).toBe(true);
      expect(partialRetry.json().refund.id).toBe(partialRefundId);

      // Concurrent duplicate verification of same refund: one completes, one replays idempotently
      const [verifyA, verifyB] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderA.id}/refunds/${partialRefundId}/verify`,
          headers: { cookie: managerCookie },
          payload: { note: 'Verify #1' }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderA.id}/refunds/${partialRefundId}/verify`,
          headers: { cookie: managerCookie },
          payload: { note: 'Verify #2' }
        })
      ]);
      expect(verifyA.statusCode).toBe(200);
      expect(verifyB.statusCode).toBe(200);
      expect([verifyA.json().idempotentReplay, verifyB.json().idempotentReplay].sort()).toEqual([
        false,
        true
      ]);

      const afterPartialOrder = (verifyA.json().order ?? verifyB.json().order) as OrderDto;
      expect(afterPartialOrder.verificationStatus).toBe('staff_verified');
      expect(afterPartialOrder.refundedAmountCents).toBe(200);
      expect(afterPartialOrder.remainingVerifiedAmountCents).toBe(orderA.totalCents - 200);

      // Exceeding remaining verified balance must fail
      const overRefundRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderA.id}/refunds`,
        headers: { cookie: managerCookie },
        payload: {
          amountCents: orderA.totalCents,
          refundMethod: 'cash',
          reason: 'Exceeds remaining verified balance',
          verifyImmediately: true
        }
      });
      expect(overRefundRes.statusCode).toBe(400);
      expect(overRefundRes.json().error.code).toBe('REFUND_EXCEEDS_ORDER_TOTAL');

      // Concurrent refunds for remaining verified balance -> exactly 1 succeeds (201), 1 rejected (400/409)
      const remainingCents = orderA.totalCents - 200;
      const [remRefund1, remRefund2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderA.id}/refunds`,
          headers: { cookie: managerCookie },
          payload: {
            amountCents: remainingCents,
            refundMethod: 'cash',
            idempotencyKey: 'rf-remaining-1',
            reason: 'Remaining refund #1',
            verifyImmediately: true
          }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderA.id}/refunds`,
          headers: { cookie: managerCookie },
          payload: {
            amountCents: remainingCents,
            refundMethod: 'cash',
            idempotencyKey: 'rf-remaining-2',
            reason: 'Remaining refund #2',
            verifyImmediately: true
          }
        })
      ]);
      const statuses = [remRefund1.statusCode, remRefund2.statusCode].sort();
      expect(statuses[0]).toBe(201);
      expect([400, 409]).toContain(statuses[1]);

      const winnerRefundRes = remRefund1.statusCode === 201 ? remRefund1 : remRefund2;
      const winnerOrder = winnerRefundRes.json().order as OrderDto;
      expect(winnerOrder.verificationStatus).toBe('reversed');
      expect(winnerOrder.refundedAmountCents).toBe(orderA.totalCents);
      expect(winnerOrder.remainingVerifiedAmountCents).toBe(0);
      expect(winnerOrder.exceptionStatus).toBe('refunded');
      expect(winnerOrder.receiptInvoice?.documentType).toBe('credit_note');

      // Customer places second order -> ready_for_pickup -> test expired credential, extension, deadline-gated no-show, and disruption
      const detail = (await app.inject({ method: 'GET', url: `/api/menu/${drink.slug}` })).json().product as ProductDetailDto;
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie },
        payload: { productId: detail.id, quantity: 1, optionValueIds: pickDefaultOptions(detail, false), branchId: branchA.id }
      });
      const ord2Res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: { pickupName: 'Late Guest', contactPhone: '+855 12 999 888', pickupLocationId: branchA.id }
      });
      const orderB = ord2Res.json().order as OrderDto;

      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderB.id}/record-manual-payment`,
        headers: { cookie: cashierCookie },
        payload: { method: 'external_khqr' }
      });
      const accRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderB.id}/accept`,
        headers: { cookie: baristaCookie }
      });
      expect(accRes.statusCode).toBe(200);
      const prepRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderB.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      expect(prepRes.statusCode).toBe(200);
      const readyRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderB.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'ready_for_pickup' }
      });
      expect(readyRes.statusCode).toBe(200);

      const custFetchedB = (
        await app.inject({ method: 'GET', url: `/api/orders/${orderB.id}`, headers: { cookie: customerCookie } })
      ).json().order as OrderDto;
      const oldPin = custFetchedB.pickupCredential!.pinCode!;

      // Force expire credential in DB -> verify 409 PICKUP_CODE_EXPIRED
      await db
        .update(orderPickupCredentials)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orderPickupCredentials.orderId, orderB.id));

      const expiredScan = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderB.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: oldPin }
      });
      expect(expiredScan.statusCode).toBe(409);
      expect(expiredScan.json().error.code).toBe('PICKUP_CODE_EXPIRED');

      // Extend pickup deadline & reissue code -> notification recorded
      const extRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderB.id}/extend-pickup`,
        headers: { cookie: managerCookie },
        payload: { additionalMinutes: 25, reason: 'Customer stuck in rain', reissueCode: true }
      });
      expect(extRes.statusCode).toBe(200);
      await drainNotificationOutbox(db, {
        telegramNotifier: tgRecorder,
        emailSender: emailRecorder
      });
      expect(emailRecorder.sentAlerts.some((a) => a.orderNumber === orderB.orderNumber)).toBe(true);

      // No-show MUST be rejected before effective extended pickup deadline has elapsed
      const prematureNoShow = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderB.id}/no-show`,
        headers: { cookie: managerCookie },
        payload: { note: 'Premature attempt right after extension' }
      });
      expect(prematureNoShow.statusCode).toBe(409);
      expect(prematureNoShow.json().error.code).toBe('PICKUP_DEADLINE_NOT_ELAPSED');

      // Read reissued PIN before advancing clock past effective deadline
      const custExtendedB = (
        await app.inject({ method: 'GET', url: `/api/orders/${orderB.id}`, headers: { cookie: customerCookie } })
      ).json().order as OrderDto;
      const extendedPin = custExtendedB.pickupCredential!.pinCode!;

      // Advance effective pickup deadline into the past, then race no-show vs handoff concurrently
      const pastDeadline = new Date(Date.now() - 120_000);
      await db
        .update(orders)
        .set({ pickupDeadlineAt: pastDeadline })
        .where(eq(orders.id, orderB.id));
      await db
        .update(orderPickupCredentials)
        .set({ expiresAt: pastDeadline, extendedUntilAt: pastDeadline })
        .where(eq(orderPickupCredentials.orderId, orderB.id));

      const [noShowRaceRes, handoffRaceRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderB.id}/no-show`,
          headers: { cookie: managerCookie },
          payload: { note: 'Uncollected at closing' }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${orderB.id}/verify-pickup`,
          headers: { cookie: baristaCookie },
          payload: { code: extendedPin }
        })
      ]);
      expect(noShowRaceRes.statusCode).toBe(200);
      expect(noShowRaceRes.json().order.handoffStatus).toBe('no_show');
      expect(handoffRaceRes.statusCode).toBe(409);
      expect(['ORDER_MARKED_NO_SHOW', 'PICKUP_CODE_EXPIRED']).toContain(
        handoffRaceRes.json().error.code
      );

      const exQueue = await app.inject({
        method: 'GET',
        url: '/api/staff/orders?status=exceptions',
        headers: { cookie: managerCookie }
      });
      expect(exQueue.statusCode).toBe(200);
      expect(exQueue.json().orders.some((o: OrderDto) => o.id === orderB.id)).toBe(true);

      // Branch disruption flags remaining active orders & sends notices
      const disruptRes = await app.inject({
        method: 'POST',
        url: `/api/staff/branches/${branchA.id}/disruption`,
        headers: { cookie: managerCookie },
        payload: {
          disruptionMode: 'power',
          pauseOrdering: true,
          reason: 'Temporary grid outage in BKK1',
          notifyActiveCustomers: true
        }
      });
      expect(disruptRes.statusCode).toBe(200);
      expect(disruptRes.json().affectedOrdersCount).toBeGreaterThanOrEqual(1);
    });

    it('6. Domain 4 Slice 1 (Single-branch ingredient & packaging stock ledger): reserve, release, prep consumption, substitution, waste, and exhaustion guard', async () => {
      const { adminCookie, cashierCookie, baristaCookie, managerCookie, branchA, branchB, menu } =
        await setupCustomerAndBranches();
      const espProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const espDetail = (await app.inject({ method: 'GET', url: `/api/menu/${espProd.slug}` })).json()
        .product as ProductDetailDto;

      // Attach 20g espresso_beans BOM to espDetail
      const patchRecipeRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${espDetail.id}`,
        headers: { cookie: adminCookie },
        payload: {
          recipeItems: [
            {
              ingredientCode: 'espresso_beans',
              ingredientName: 'Kampot Espresso Beans',
              unit: 'g',
              quantityPerUnit: 20,
              sortOrder: 1
            }
          ]
        }
      });
      expect(patchRecipeRes.statusCode).toBe(200);

      // Enable tracked ingredient + packaging stocks ONLY at Branch A (Branch B stays untracked)
      const stockInputs = [
        { ingredientCode: 'espresso_beans', ingredientName: 'Kampot Espresso Beans', unit: 'g', onHandQuantity: 100 },
        { ingredientCode: 'hot_cup_sleeve', ingredientName: 'Hot Cup, Sip Lid & Kraft Sleeve', unit: 'pc', onHandQuantity: 5 },
        { ingredientCode: 'cold_cup_lid', ingredientName: 'Recyclable Cold Cup & Lid', unit: 'pc', onHandQuantity: 5 },
        { ingredientCode: 'cup_carrier', ingredientName: 'Molded Fiber 2-Cup Carrier', unit: 'pc', onHandQuantity: 3 },
        { ingredientCode: 'kraft_tote_2', ingredientName: 'Kraft 2-Drink Tote', unit: 'pc', onHandQuantity: 3 }
      ];
      for (const s of stockInputs) {
        const putRes = await app.inject({
          method: 'PUT',
          url: '/api/staff/availability/ingredients',
          headers: { cookie: adminCookie },
          payload: { branchId: branchA.id, ...s, reservedQuantity: 0, isTrackingEnabled: true }
        });
        expect(putRes.statusCode).toBe(200);
      }

      // Open cash register on Branch A & Branch B
      const openRegA = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-INV-A', openingFloatCents: 5000 }
      });
      expect(openRegA.statusCode).toBe(201);
      const openRegB = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie },
        payload: { branchId: branchB.id, registerCode: 'REG-INV-B', openingFloatCents: 5000 }
      });
      expect(openRegB.statusCode).toBe(201);

      const getLedger = async () => {
        const res = await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        });
        expect(res.statusCode).toBe(200);
        return res.json() as {
          stocks: Array<{
            ingredientCode: string;
            onHandQuantity: number;
            reservedQuantity: number;
            availableQuantity: number;
          }>;
          ledgerEntries: Array<{ action: string; orderId: string; metadata: Record<string, unknown> }>;
        };
      };

      const findStock = (
        ledger: Awaited<ReturnType<typeof getLedger>>,
        code: string
      ) => ledger.stocks.find((s) => s.ingredientCode === code)!;

      // 1. Place 2-cup hot espresso order -> reserves 40g beans, 2 hot_cup_sleeve, 1 cup_carrier
      const hotOptIds = pickDefaultOptions(espDetail, false);
      const ord1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Stock Cancel Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: espDetail.id, quantity: 2, optionValueIds: hotOptIds }]
        }
      });
      expect(ord1Res.statusCode).toBe(201);
      const ord1 = ord1Res.json().order as OrderDto;

      let ledger = await getLedger();
      expect(findStock(ledger, 'espresso_beans')).toMatchObject({ onHandQuantity: 100, reservedQuantity: 40, availableQuantity: 60 });
      expect(findStock(ledger, 'hot_cup_sleeve')).toMatchObject({ onHandQuantity: 5, reservedQuantity: 2, availableQuantity: 3 });
      expect(findStock(ledger, 'cup_carrier')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 1, availableQuantity: 2 });

      // Cancel BEFORE prep -> releases all reservations cleanly without deducting onHand
      const cancelPreRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord1.id}/cancel`,
        headers: { cookie: baristaCookie },
        payload: { reason: 'Customer stepped away before prep' }
      });
      expect(cancelPreRes.statusCode).toBe(200);
      ledger = await getLedger();
      expect(findStock(ledger, 'espresso_beans')).toMatchObject({ onHandQuantity: 100, reservedQuantity: 0, availableQuantity: 100 });
      expect(findStock(ledger, 'hot_cup_sleeve')).toMatchObject({ onHandQuantity: 5, reservedQuantity: 0, availableQuantity: 5 });
      expect(findStock(ledger, 'cup_carrier')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 0, availableQuantity: 3 });

      // 2. Place 2nd 2-cup order -> prepare (consumes beans) -> pack sleeve & substitute carrier -> ready -> pickup
      const ord2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Stock Fulfill Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: espDetail.id, quantity: 2, optionValueIds: hotOptIds }]
        }
      });
      expect(ord2Res.statusCode).toBe(201);
      const ord2 = ord2Res.json().order as OrderDto;

      const prep2Res = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord2.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      expect(prep2Res.statusCode).toBe(200);

      ledger = await getLedger();
      // Ingredients consumed at prep, packaging stays reserved until packed
      expect(findStock(ledger, 'espresso_beans')).toMatchObject({ onHandQuantity: 60, reservedQuantity: 0, availableQuantity: 60 });
      expect(findStock(ledger, 'hot_cup_sleeve')).toMatchObject({ onHandQuantity: 5, reservedQuantity: 2, availableQuantity: 3 });
      expect(findStock(ledger, 'cup_carrier')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 1, availableQuantity: 2 });

      const packSubRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord2.id}/packaging`,
        headers: { cookie: baristaCookie },
        payload: {
          items: [
            { packagingCode: 'hot_cup_sleeve', status: 'packed', packedQty: 2 },
            {
              packagingCode: 'cup_carrier',
              status: 'substituted',
              packedQty: 1,
              substitutePackagingCode: 'kraft_tote_2',
              substitutePackagingName: 'Kraft 2-Drink Tote'
            }
          ]
        }
      });
      expect(packSubRes.statusCode).toBe(200);

      ledger = await getLedger();
      expect(findStock(ledger, 'hot_cup_sleeve')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 0, availableQuantity: 3 });
      expect(findStock(ledger, 'cup_carrier')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 0, availableQuantity: 3 });
      expect(findStock(ledger, 'kraft_tote_2')).toMatchObject({ onHandQuantity: 2, reservedQuantity: 0, availableQuantity: 2 });

      // 3. Place 1-cup order -> start prep (espresso_beans onHand -> 40) -> Manager cancels in prep -> keeps beans as waste, releases unpacked sleeve
      const ord3Res = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Stock Waste Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: espDetail.id, quantity: 1, optionValueIds: hotOptIds }]
        }
      });
      expect(ord3Res.statusCode).toBe(201);
      const ord3 = ord3Res.json().order as OrderDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord3.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      const cancelMidRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord3.id}/cancel`,
        headers: { cookie: managerCookie },
        payload: { reason: 'Customer canceled mid-prep' }
      });
      expect(cancelMidRes.statusCode).toBe(200);

      ledger = await getLedger();
      expect(findStock(ledger, 'espresso_beans')).toMatchObject({ onHandQuantity: 40, reservedQuantity: 0, availableQuantity: 40 });
      expect(findStock(ledger, 'hot_cup_sleeve')).toMatchObject({ onHandQuantity: 3, reservedQuantity: 0, availableQuantity: 3 });
      expect(
        ledger.ledgerEntries.some(
          (e) => e.orderId === ord3.id && e.action === 'inventory.stock.waste'
        )
      ).toBe(true);

      // 4. Exhaustion guard at Branch A (3 cups = 60g > 40g available) vs untracked Branch B succeeds
      const overStockRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Over Stock Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: espDetail.id, quantity: 3, optionValueIds: hotOptIds }]
        }
      });
      expect(overStockRes.statusCode).toBe(409);
      expect(['ITEM_UNAVAILABLE', 'INGREDIENT_OUT_OF_STOCK']).toContain(
        overStockRes.json().error.code
      );

      const untrackedBranchRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchB.id,
          pickupName: 'Untracked Branch B Guest',
          checkoutCurrency: 'USD',
          paymentMethod: 'cash',
          registerSessionId: openRegB.json().session.id,
          items: [{ productId: espDetail.id, quantity: 3, optionValueIds: hotOptIds }]
        }
      });
      expect(untrackedBranchRes.statusCode).toBe(201);
    });

    it('7. Deadlock regression — avoids 40P01 between POS cash checkout capacity lock and register close audit FK while serializing drawer & branch capacity', async () => {
      const { cashierCookie, branchA, menu } = await setupCustomerAndBranches();
      const drink = menu.products[0]!;

      // Part A: Hold real branch capacity lock (`evaluateBranchCapacity` with `lockBranchRow: true`)
      // while closing an open register (which inserts into `audit_logs` referencing `pickup_locations.id`).
      // Before `FOR NO KEY UPDATE` + lock ordering, `close` blocked/deadlocked on the branch FK.
      const openRegDl = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-DL-LOCK', openingFloatCents: 5000 }
      });
      expect(openRegDl.statusCode).toBe(201);
      const regDlId = (openRegDl.json() as { session: PosRegisterSessionDto }).session.id;

      let markCapLocked!: () => void;
      const capLocked = new Promise<void>((resolve) => {
        markCapLocked = resolve;
      });
      let releaseCapTx!: () => void;
      const holdCapTx = new Promise<void>((resolve) => {
        releaseCapTx = resolve;
      });

      const capHolderTx = db.transaction(async (tx) => {
        await evaluateBranchCapacity(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: branchA.id,
          lockBranchRow: true
        });
        markCapLocked();
        await holdCapTx;
      });

      await capLocked;

      // Register close must succeed immediately without deadlocking on audit_logs -> pickup_locations FK
      const closeWhileCapLocked = await app.inject({
        method: 'POST',
        url: `/api/staff/registers/sessions/${regDlId}/close`,
        headers: { cookie: cashierCookie },
        payload: { countedCashCents: 5000, closeNote: 'Closed during concurrent branch capacity check' }
      });
      expect(closeWhileCapLocked.statusCode).toBe(200);

      // Concurrent capacity check MUST still serialize behind `capHolderTx` (`FOR NO KEY UPDATE` vs `FOR NO KEY UPDATE`)
      let secondCapFinished = false;
      const secondCapTx = db.transaction(async (tx) => {
        await evaluateBranchCapacity(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: branchA.id,
          lockBranchRow: true
        });
        secondCapFinished = true;
      });
      await new Promise((r) => setTimeout(r, 40));
      expect(secondCapFinished).toBe(false);

      releaseCapTx();
      await Promise.all([capHolderTx, secondCapTx]);
      expect(secondCapFinished).toBe(true);

      // Part B: 8 back-to-back concurrent HTTP interleaving rounds of POS cash checkout vs register close
      let wins = 0;
      let rejections = 0;
      for (let i = 0; i < 8; i += 1) {
        const openRound = await app.inject({
          method: 'POST',
          url: '/api/staff/registers/sessions',
          headers: { cookie: cashierCookie },
          payload: { branchId: branchA.id, registerCode: `REG-DL-${i}`, openingFloatCents: 4000 }
        });
        expect(openRound.statusCode).toBe(201);
        const regId = (openRound.json() as { session: PosRegisterSessionDto }).session.id;
        const guestName = `Deadlock Race Guest ${i}`;

        const startPos = () =>
          app.inject({
            method: 'POST',
            url: '/api/staff/pos/orders',
            headers: { cookie: cashierCookie },
            payload: {
              branchId: branchA.id,
              pickupName: guestName,
              checkoutCurrency: 'USD',
              paymentMethod: 'cash',
              registerSessionId: regId,
              items: [{ productId: drink.id, quantity: 1 }]
            }
          });
        const startClose = () =>
          app.inject({
            method: 'POST',
            url: `/api/staff/registers/sessions/${regId}/close`,
            headers: { cookie: cashierCookie },
            payload: { countedCashCents: 4000, closeNote: `Interleave round ${i}` }
          });

        // Alternate firing order to exercise both arrival sequences deterministically
        const [posRes, closeRes] =
          i % 2 === 0
            ? await Promise.all([startPos(), startClose()])
            : await (async () => {
                const closeP = startClose();
                const posP = startPos();
                const [cRes, pRes] = await Promise.all([closeP, posP]);
                return [pRes, cRes] as const;
              })();

        expect(closeRes.statusCode).toBe(200);
        expect(posRes.statusCode).not.toBe(500);
        expect([201, 409]).toContain(posRes.statusCode);

        const closedSession = (closeRes.json() as { session: PosRegisterSessionDto }).session;
        const guestOrders = await db
          .select()
          .from(orders)
          .where(eq(orders.pickupName, guestName));

        if (posRes.statusCode === 201) {
          wins += 1;
          const createdOrder = (posRes.json() as { order: OrderDto }).order;
          expect(guestOrders).toHaveLength(1);
          const cashMoves = await db
            .select()
            .from(posCashMovements)
            .where(eq(posCashMovements.orderId, createdOrder.id));
          expect(cashMoves).toHaveLength(1);
          expect(closedSession.movements.filter((m) => m.orderId === createdOrder.id)).toHaveLength(1);
          expect(closedSession.expectedCashCents).toBe(4000 + createdOrder.totalCents);
        } else {
          rejections += 1;
          expect(posRes.json().error?.code).toBe('REGISTER_SESSION_CLOSED');
          expect(guestOrders).toHaveLength(0);
          const regMoves = await db
            .select()
            .from(posCashMovements)
            .where(eq(posCashMovements.sessionId, regId));
          expect(regMoves.filter((m) => m.movementType === 'cash_sale')).toHaveLength(0);
          expect(closedSession.expectedCashCents).toBe(4000);
        }

        const orphanedPayments = await db
          .select()
          .from(payments)
          .where(eq(payments.amountCents, 0));
        expect(orphanedPayments).toHaveLength(0);
      }
      expect(wins + rejections).toBe(8);
    });
  }
);
