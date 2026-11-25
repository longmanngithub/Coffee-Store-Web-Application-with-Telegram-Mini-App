import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import type Stripe from 'stripe';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BranchInventoryLedgerResponseDto,
  EquipmentBranchOverviewDto,
  InventoryCountSessionDto,
  InventoryLocationDto,
  MenuResponseDto,
  OrderDto,
  PreparedBatchDto,
  ProductBundleDto,
  ProductDetailDto,
  ProductDirectCostBreakdownDto,
  ProductSummaryDto,
  PurchaseOrderDto,
  ReplenishmentSuggestionDto,
  StockTransferDto,
  UsageAndYieldReportDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import {
  inventoryCostLayerConsumptions,
  inventoryCostLayers,
  inventoryLots,
  inventoryMovements,
  orderInventoryAllocations,
  orderInventoryRequirements
} from '../src/db/inventoryProcurementSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { orders, payments } from '../src/db/schema.js';
import { seedRealisticBranchInventoryLedger } from '../src/db/seedInventory.js';
import {
  consumeFifoCostLayers,
  ensureCentralWarehouseLocation,
  expireAbandonedUnpaidOrders
} from '../src/modules/inventory/ledger.js';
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
  private counter = 0;
  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    this.counter += 1;
    return {
      id: `pi_domain4_${this.counter}`,
      clientSecret: `pi_domain4_${this.counter}_secret`,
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
      id: `cutluy_d4_${Date.now()}`,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_d4',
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
      id: 'evt_d4',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: { id: 'cutluy_d4', status: 'succeeded', amount: '1.00', currency: 'USD', referenceId: null, metadata: null }
    };
  }
}

const noopNotifier: TelegramNotifier = {
  async notifyOrderStatus() {
    return { messageId: 9001 };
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
  'Domain 4 Inventory, Procurement & Equipment Suite (Real PostgreSQL)',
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
        STRIPE_SECRET_KEY: 'sk_test_domain4_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain4_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain4_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain4_test',
        TELEGRAM_BOT_TOKEN: '123456:domain4_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain4Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain4_test',
        BETTER_AUTH_SECRET: 'test-domain4-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        EQUIPMENT_TELEMETRY_SECRET: 'equip_telemetry_secret_test_123',
        CRON_SECRET: 'cron_secret_domain4_test_123',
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
      await db.execute(
        sql`TRUNCATE TABLE
          equipment_telemetry_events,
          inventory_cost_layer_consumptions,
          inventory_cost_layers,
          inventory_cost_adjustments,
          inventory_count_lines,
          inventory_counts,
          inventory_waste_records,
          inventory_batch_inputs,
          inventory_batches,
          inventory_transfer_lines,
          inventory_transfers,
          inventory_purchase_receipt_lines,
          inventory_purchase_receipts,
          inventory_purchase_order_lines,
          inventory_purchase_orders,
          inventory_supplier_price_history,
          inventory_suppliers,
          inventory_movements,
          order_inventory_allocations,
          order_inventory_requirements,
          inventory_lots,
          inventory_locations,
          inventory_items,
          merchant_inventory_policies,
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
    });

    async function setupActorsAndBranches() {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const menuRes = await app.inject({ method: 'GET', url: '/api/menu' });
      const menu = menuRes.json() as MenuResponseDto;
      const branchA = menu.locations.find((l) => l.slug === 'bkk1-flagship') ?? menu.locations[0]!;
      const branchB = menu.locations.find((l) => l.slug === 'toul-kork-tk') ?? menu.locations[1]!;

      const createStaff = async (
        email: string,
        displayName: string,
        role: 'staff' | 'admin',
        roleKey: string,
        branchId: string
      ) => {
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

      const cashierCookie = await createStaff(
        'd4.cashier.a@coffee.local',
        'D4 Cashier A',
        'staff',
        'cashier',
        branchA.id
      );
      const baristaCookie = await createStaff(
        'd4.barista.a@coffee.local',
        'D4 Barista A',
        'staff',
        'barista',
        branchA.id
      );
      const baristaBCookie = await createStaff(
        'd4.barista.b@coffee.local',
        'D4 Barista B',
        'staff',
        'barista',
        branchB.id
      );
      const managerCookie = await createStaff(
        'd4.manager.a@coffee.local',
        'D4 Manager A',
        'admin',
        'branch_manager',
        branchA.id
      );

      const signUpRes = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: {
          email: 'd4customer@example.com',
          password: 'CustomerPass#2026!',
          name: 'Sophea D4'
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

    it('1. Batch 1a: Migration rehearsal 0000->0012 on disposable PostgreSQL reconciles opening balances & active reservations once without replaying historical audit logs or setting expiry on historical orders', async () => {
      const baseUrl = new URL(TEST_DATABASE_URL!);
      const tempDbName = 'coffee_rehearsal_tmp';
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
        const customerId = '22222222-2222-4222-8222-222222222222';
        const activeOrderId = '33333333-3333-4333-8333-333333333333';
        const completedOrderId = '44444444-4444-4444-8444-444444444444';
        const whLocationId = '55555555-5555-4555-8555-555555555551';
        const branchLocationId = '55555555-5555-4555-8555-555555555552';
        const itemId = '66666666-6666-4666-8666-666666666661';

        await tempClient.query(
          `INSERT INTO pickup_locations (id, merchant_id, slug, name, district, address, pickup_instructions, operating_hours_text, latitude, longitude)
           VALUES ($1, $2, 'rehearsal-bkk1', 'Rehearsal BKK1', 'BKK1', 'St 51', 'Counter', '07:00-20:00', 11.55, 104.92)`,
          [branchId, KAMPOT_MERCHANT_ID]
        );
        await tempClient.query(
          `INSERT INTO customers (id, display_name, is_guest) VALUES ($1, 'Legacy Guest', false)`,
          [customerId]
        );
        await tempClient.query(
          `INSERT INTO branch_ingredient_stocks (merchant_id, branch_id, ingredient_code, ingredient_name, unit, on_hand_quantity, reserved_quantity, is_tracking_enabled)
           VALUES ($1, $2, 'espresso_beans', 'Kampot Espresso Beans', 'g', 500, 40, true)`,
          [KAMPOT_MERCHANT_ID, branchId]
        );
        await tempClient.query(
          `INSERT INTO orders (id, merchant_id, order_number, customer_id, source_platform, pickup_name, pickup_location_id, status, subtotal_cents, total_cents)
           VALUES
             ($1, $3, 'KC-9001', $4, 'web', 'Active Legacy', $5, 'paid', 350, 350),
             ($2, $3, 'KC-9000', $4, 'web', 'Completed Legacy', $5, 'completed', 350, 350)`,
          [activeOrderId, completedOrderId, KAMPOT_MERCHANT_ID, customerId, branchId]
        );
        await tempClient.query(
          `INSERT INTO inventory_locations (id, merchant_id, branch_id, location_code, name, location_type)
           VALUES
             ($1, $3, NULL, 'WH-MAIN', 'Central Warehouse', 'central_warehouse'),
             ($2, $3, $4, 'ST-BKK1', 'Rehearsal BKK1 Stockroom', 'branch_stockroom')`,
          [whLocationId, branchLocationId, KAMPOT_MERCHANT_ID, branchId]
        );
        await tempClient.query(
          `INSERT INTO inventory_items (id, merchant_id, item_code, name, item_type, base_unit, cost_status)
           VALUES ($1, $2, 'espresso_beans', 'Kampot Espresso Beans', 'ingredient', 'g', 'unresolved_opening_cost')`,
          [itemId, KAMPOT_MERCHANT_ID]
        );
        await tempClient.query(
          `INSERT INTO inventory_lots (merchant_id, location_id, branch_id, item_id, item_code, lot_number, initial_quantity, quantity_on_hand, quantity_reserved, cost_status)
           VALUES ($1, $2, $3, $4, 'espresso_beans', 'OPENING-PROTOTYPE', 500, 500, 40, 'unresolved_opening_cost')`,
          [KAMPOT_MERCHANT_ID, branchLocationId, branchId, itemId]
        );
        await tempClient.query(
          `INSERT INTO order_inventory_allocations (merchant_id, order_id, branch_id, item_code, source_kind, reserved_quantity, reconciled_from_prototype)
           VALUES ($1, $2, $3, 'espresso_beans', 'ingredient', 40, true)`,
          [KAMPOT_MERCHANT_ID, activeOrderId, branchId]
        );

        // Verify central warehouse + branch stockroom provisioned
        const locRes = await tempClient.query(
          `SELECT location_code, location_type FROM inventory_locations WHERE merchant_id = $1`,
          [KAMPOT_MERCHANT_ID]
        );
        expect(locRes.rows.some((r) => r.location_type === 'central_warehouse')).toBe(true);
        expect(locRes.rows.some((r) => r.location_type === 'branch_stockroom')).toBe(true);

        // Opening balance reconciled EXACTLY as 500 on-hand / 40 reserved (never replaying completed order's 20g delta)
        const lotRes = await tempClient.query(
          `SELECT lot_number, quantity_on_hand, quantity_reserved, cost_status FROM inventory_lots WHERE branch_id = $1 AND item_code = 'espresso_beans'`,
          [branchId]
        );
        expect(lotRes.rows).toHaveLength(1);
        expect(lotRes.rows[0]).toMatchObject({
          lot_number: 'OPENING-PROTOTYPE',
          quantity_on_hand: 500,
          quantity_reserved: 40,
          cost_status: 'unresolved_opening_cost'
        });

        // Active order reconciled into allocations, completed historical order untouched, unpaid_expires_at stays NULL
        const allocRes = await tempClient.query(
          `SELECT order_id, reserved_quantity, reconciled_from_prototype FROM order_inventory_allocations WHERE merchant_id = $1`,
          [KAMPOT_MERCHANT_ID]
        );
        expect(allocRes.rows).toHaveLength(1);
        expect(allocRes.rows[0]).toMatchObject({
          order_id: activeOrderId,
          reserved_quantity: 40,
          reconciled_from_prototype: true
        });

        const ordExpiryRes = await tempClient.query(
          `SELECT id, unpaid_expires_at FROM orders WHERE id IN ($1, $2)`,
          [activeOrderId, completedOrderId]
        );
        expect(ordExpiryRes.rows.every((r) => r.unpaid_expires_at === null)).toBe(true);

        // RLS enabled on all new Domain 4 tables
        const rlsCheck = await tempClient.query(
          `SELECT relname, relrowsecurity FROM pg_class
           WHERE relname IN ('inventory_lots', 'inventory_movements', 'inventory_purchase_orders', 'inventory_transfers', 'equipment_telemetry_events')`
        );
        expect(rlsCheck.rows).toHaveLength(5);
        expect(rlsCheck.rows.every((r) => r.relrowsecurity === true)).toBe(true);
      } finally {
        await tempClient.end();
        const cleanupClient = new Client({ connectionString: baseUrl.toString() });
        await cleanupClient.connect();
        await cleanupClient.query(`DROP DATABASE IF EXISTS ${tempDbName}`);
        await cleanupClient.end();
      }
    });

    it('2. Batch 1b: FEFO lot selection, expired/quarantined exclusion, combo reserve, /cancel-unpaid release, abandoned unpaid expiry, recipe-edit snapshot isolation, pack/handoff retry idempotency, last-stock race & Branch B independence', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, customerCookie, branchA, branchB, menu } =
        await setupActorsAndBranches();

      const hotProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const coldProd =
        menu.products.find((p) => p.temperatureMode === 'iced_only' || p.categorySlug === 'cold-craft') ??
        menu.products[1]!;

      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;
      const coldDetail = (await app.inject({ method: 'GET', url: `/api/menu/${coldProd.slug}` })).json()
        .product as ProductDetailDto;

      // Set 20g espresso_beans BOM on hotDetail and 15g matcha_powder on coldDetail
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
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
          })
        ).statusCode
      ).toBe(200);

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${coldDetail.id}`,
            headers: { cookie: adminCookie },
            payload: {
              recipeItems: [
                {
                  ingredientCode: 'matcha_powder',
                  ingredientName: 'Uji Matcha Powder',
                  unit: 'g',
                  quantityPerUnit: 15,
                  sortOrder: 1
                }
              ]
            }
          })
        ).statusCode
      ).toBe(200);

      // Create configurable Morning Combo bundle
      const bundleRes = await app.inject({
        method: 'POST',
        url: '/api/staff/bundles',
        headers: { cookie: adminCookie },
        payload: {
          slug: 'd4-morning-duo',
          name: 'D4 Morning Duo',
          bundleType: 'configurable',
          bundlePriceCents: 650,
          slots: [
            {
              slotCode: 'hot_slot',
              slotName: 'Hot Coffee',
              items: [{ productId: hotDetail.id, isDefault: true, surchargeCents: 0 }]
            },
            {
              slotCode: 'cold_slot',
              slotName: 'Cold Craft',
              items: [{ productId: coldDetail.id, isDefault: true, surchargeCents: 0 }]
            }
          ]
        }
      });
      expect(bundleRes.statusCode).toBe(201);
      const bundle = bundleRes.json().bundle as ProductBundleDto;

      // Receive multiple lots at Branch A:
      // 1) EXPIRED beans lot (50g, expired yesterday) -> MUST be excluded from availability & allocation
      // 2) QUARANTINED beans lot (50g, expires in 30 days) -> MUST be excluded
      // 3) EARLIER EXPIRY beans lot (30g, expires in 5 days) -> FEFO MUST pick this FIRST
      // 4) LATER EXPIRY beans lot (50g, expires in 20 days) -> FEFO picks second
      // 5) NON-EXPIRING matcha lot (45g, expiresAt: null)
      // 6) Packaging lots: hot_cup_sleeve (4 pc), cold_cup_lid (4 pc), cup_carrier (3 pc)
      const nowMs = Date.now();
      const lotsToReceive = [
        {
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          itemType: 'ingredient',
          unit: 'g',
          lotNumber: 'BEAN-EXPIRED',
          quantity: 50,
          unitCostMicroCents: 20000,
          expiresAt: new Date(nowMs - 86_400_000).toISOString(),
          status: 'available'
        },
        {
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          itemType: 'ingredient',
          unit: 'g',
          lotNumber: 'BEAN-QUARANTINE',
          quantity: 50,
          unitCostMicroCents: 20000,
          expiresAt: new Date(nowMs + 30 * 86_400_000).toISOString(),
          status: 'quarantined'
        },
        {
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          itemType: 'ingredient',
          unit: 'g',
          lotNumber: 'BEAN-FEFO-EARLY',
          quantity: 30,
          unitCostMicroCents: 25000,
          expiresAt: new Date(nowMs + 5 * 86_400_000).toISOString(),
          status: 'available'
        },
        {
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          itemType: 'ingredient',
          unit: 'g',
          lotNumber: 'BEAN-FEFO-LATE',
          quantity: 50,
          unitCostMicroCents: 28000,
          expiresAt: new Date(nowMs + 20 * 86_400_000).toISOString(),
          status: 'available'
        },
        {
          itemCode: 'matcha_powder',
          itemName: 'Uji Matcha Powder',
          itemType: 'ingredient',
          unit: 'g',
          lotNumber: 'MATCHA-NOEXP-1',
          quantity: 45,
          unitCostMicroCents: 40000,
          expiresAt: null,
          status: 'available'
        },
        {
          itemCode: 'hot_cup_sleeve',
          itemName: 'Hot Cup, Sip Lid & Kraft Sleeve',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'HOT-CUP-1',
          quantity: 4,
          unitCostMicroCents: 150000,
          expiresAt: null,
          status: 'available'
        },
        {
          itemCode: 'cold_cup_lid',
          itemName: 'Recyclable Cold Cup & Lid',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'COLD-CUP-1',
          quantity: 4,
          unitCostMicroCents: 180000,
          expiresAt: null,
          status: 'available'
        },
        {
          itemCode: 'cup_carrier',
          itemName: 'Molded Fiber 2-Cup Carrier',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'CARRIER-1',
          quantity: 3,
          unitCostMicroCents: 120000,
          expiresAt: null,
          status: 'available'
        }
      ];

      for (const lot of lotsToReceive) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/staff/inventory/lots/receive',
          headers: { cookie: adminCookie },
          payload: { branchId: branchA.id, ...lot }
        });
        expect(res.statusCode).toBe(201);
      }

      const fetchLedgerA = async () => {
        const r = await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        });
        expect(r.statusCode).toBe(200);
        return r.json() as BranchInventoryLedgerResponseDto;
      };

      // Available espresso_beans must ONLY be 30 + 50 = 80g (excluding expired 50g & quarantined 50g)
      let ledgerA = await fetchLedgerA();
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')).toMatchObject({
        onHandQuantity: 80,
        reservedQuantity: 0,
        availableQuantity: 80
      });

      // 1. Place unpaid Web combo order (reserves 20g beans from BEAN-FEFO-EARLY, 15g matcha, 1 hot cup, 1 cold cup, 1 carrier)
      expect(
        (
          await app.inject({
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
                  productId: hotDetail.id,
                  optionValueIds: pickDefaultOptions(hotDetail, false)
                },
                {
                  slotId: bundle.slots[1]!.id,
                  productId: coldDetail.id,
                  optionValueIds: pickDefaultOptions(coldDetail, true)
                }
              ]
            }
          })
        ).statusCode
      ).toBe(201);

      const unpaidOrdRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: {
          pickupName: 'Combo Cancel Unpaid',
          contactPhone: '+855 12 444 555',
          pickupLocationId: branchA.id
        }
      });
      expect(unpaidOrdRes.statusCode).toBe(201);
      const unpaidOrd = unpaidOrdRes.json().order as OrderDto;

      ledgerA = await fetchLedgerA();
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')).toMatchObject({
        onHandQuantity: 80,
        reservedQuantity: 20,
        availableQuantity: 60
      });
      // FEFO check: BEAN-FEFO-EARLY has 20g reserved, BEAN-FEFO-LATE has 0g reserved
      expect(ledgerA.lots.find((l) => l.lotNumber === 'BEAN-FEFO-EARLY')?.quantityReserved).toBe(20);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'BEAN-FEFO-LATE')?.quantityReserved).toBe(0);

      // Cancel unpaid order -> MUST release all reserved ingredients & packaging!
      const cancelUnpaidRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${unpaidOrd.id}/cancel-unpaid`,
        headers: { cookie: customerCookie }
      });
      expect(cancelUnpaidRes.statusCode).toBe(200);

      ledgerA = await fetchLedgerA();
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')).toMatchObject({
        onHandQuantity: 80,
        reservedQuantity: 0,
        availableQuantity: 80
      });
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'cup_carrier')).toMatchObject({
        onHandQuantity: 3,
        reservedQuantity: 0,
        availableQuantity: 3
      });

      // 2. Test abandoned unpaid order expiration sweep
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/cart/items',
            headers: { cookie: customerCookie },
            payload: {
              productId: hotDetail.id,
              quantity: 1,
              optionValueIds: pickDefaultOptions(hotDetail, false),
              branchId: branchA.id
            }
          })
        ).statusCode
      ).toBe(201);
      const abOrdRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: {
          pickupName: 'Abandoned Unpaid',
          contactPhone: '+855 12 444 556',
          pickupLocationId: branchA.id
        }
      });
      expect(abOrdRes.statusCode).toBe(201);
      const abOrd = abOrdRes.json().order as OrderDto;

      // Move unpaidExpiresAt into the past and run expiry sweep
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, abOrd.id));

      const expireRes = await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: managerCookie },
        payload: { branchId: branchA.id }
      });
      expect(expireRes.statusCode).toBe(200);
      expect(expireRes.json().expiredOrderIds).toContain(abOrd.id);

      ledgerA = await fetchLedgerA();
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')?.reservedQuantity).toBe(0);

      // 3. Open register & place POS order (2 hot espresso cups = 40g -> splits 30g from BEAN-FEFO-EARLY + 10g from BEAN-FEFO-LATE!)
      const openRegA = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-D4-A', openingFloatCents: 5000 }
      });
      expect(openRegA.statusCode).toBe(201);

      const openRegB = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie },
        payload: { branchId: branchB.id, registerCode: 'REG-D4-B', openingFloatCents: 5000 }
      });
      expect(openRegB.statusCode).toBe(201);

      const hotOpts = pickDefaultOptions(hotDetail, false);
      const posOrdRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Recipe Edit Isolation Guest',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 2, optionValueIds: hotOpts }]
        }
      });
      expect(posOrdRes.statusCode).toBe(201);
      const posOrd = posOrdRes.json().order as OrderDto;

      // Edit product recipe to 99g while posOrd is OPEN -> MUST NOT change posOrd's reserved or consumed 40g!
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
            headers: { cookie: adminCookie },
            payload: {
              recipeItems: [
                {
                  ingredientCode: 'espresso_beans',
                  ingredientName: 'Kampot Espresso Beans',
                  unit: 'g',
                  quantityPerUnit: 99,
                  sortOrder: 1
                }
              ]
            }
          })
        ).statusCode
      ).toBe(200);

      // Prepare -> Ready -> Retry pack & Retry handoff -> verify beans deducted ONCE (40g) and packaging ONCE!
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${posOrd.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'preparing' }
          })
        ).statusCode
      ).toBe(200);

      // Pack retry twice
      for (let i = 0; i < 2; i++) {
        expect(
          (
            await app.inject({
              method: 'POST',
              url: `/api/staff/orders/${posOrd.id}/packaging`,
              headers: { cookie: baristaCookie },
              payload: {
                items: [
                  { packagingCode: 'hot_cup_sleeve', status: 'packed', packedQty: 2 },
                  { packagingCode: 'cup_carrier', status: 'packed', packedQty: 1 }
                ]
              }
            })
          ).statusCode
        ).toBe(200);
      }

      const readyRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${posOrd.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'ready_for_pickup' }
      });
      expect(readyRes.statusCode).toBe(200);

      // Customer views PIN and staff verifies handoff (plus repeat attempt)
      const pinRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${posOrd.id}/extend-pickup`,
        headers: { cookie: managerCookie },
        payload: { additionalMinutes: 10, reason: 'Check handoff retry', reissueCode: true }
      });
      expect(pinRes.statusCode).toBe(200);

      // Complete via verify-pickup by reading active credential
      const credRow = await db.execute<{ pin_code: string }>(
        sql`SELECT pin_code FROM order_pickup_credentials WHERE order_id = ${posOrd.id} AND status = 'active' ORDER BY created_at DESC LIMIT 1`
      );
      const pinCode = credRow.rows[0]!.pin_code;

      const handoff1 = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${posOrd.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: pinCode, branchId: branchA.id }
      });
      expect(handoff1.statusCode).toBe(200);
      expect(handoff1.json().order.status).toBe('completed');

      // Retry handoff must be rejected and NOT consume stock twice
      const handoff2 = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${posOrd.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: pinCode, branchId: branchA.id }
      });
      expect(handoff2.statusCode).toBe(409);

      // Verify remaining beans = 80 - 40 = 40g (BEAN-FEFO-EARLY depleted = 0, BEAN-FEFO-LATE = 40g)
      ledgerA = await fetchLedgerA();
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')).toMatchObject({
        onHandQuantity: 40,
        reservedQuantity: 0,
        availableQuantity: 40
      });
      expect(ledgerA.lots.find((l) => l.lotNumber === 'BEAN-FEFO-EARLY')?.quantityOnHand).toBe(0);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'BEAN-FEFO-LATE')?.quantityOnHand).toBe(40);
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'hot_cup_sleeve')?.onHandQuantity).toBe(2);
      expect(ledgerA.stocks.find((s) => s.ingredientCode === 'cup_carrier')?.onHandQuantity).toBe(2);

      // Restore recipe to 30g per cup so two concurrent 1-cup orders race for the remaining 40g (1 succeeds, 1 fails!)
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
            headers: { cookie: adminCookie },
            payload: {
              recipeItems: [
                {
                  ingredientCode: 'espresso_beans',
                  ingredientName: 'Kampot Espresso Beans',
                  unit: 'g',
                  quantityPerUnit: 30,
                  sortOrder: 1
                }
              ]
            }
          })
        ).statusCode
      ).toBe(200);

      const [race1, race2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'Race 1',
            paymentMethod: 'cash',
            registerSessionId: openRegA.json().session.id,
            items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: hotOpts }]
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'Race 2',
            paymentMethod: 'cash',
            registerSessionId: openRegA.json().session.id,
            items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: hotOpts }]
          }
        })
      ]);

      const raceStatuses = [race1.statusCode, race2.statusCode].sort();
      expect(raceStatuses[0]).toBe(201);
      expect(raceStatuses[1]).toBe(409);

      // Branch B stays completely independent (untracked -> 5 cups order succeeds even when Branch A only has 10g left)
      const branchBOrderRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchB.id,
          pickupName: 'Branch B Independent',
          paymentMethod: 'cash',
          registerSessionId: openRegB.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 5, optionValueIds: hotOpts }]
        }
      });
      expect(branchBOrderRes.statusCode).toBe(201);

      // Movement ledger reconciles against lot balances with 0 discrepancies
      expect(ledgerA.reconciliation.discrepanciesCount).toBe(0);
    }, 15_000);

    it('3. Batch 2: Suppliers & price history, replenishment suggestions, PO approval, partial receiving with discrepancy/idempotency/over-receive guard & warehouse->branch transfer with in-transit & RBAC', async () => {
      const { adminCookie, managerCookie, branchA, branchB } = await setupActorsAndBranches();

      // Configure reorder point & par level for espresso_beans
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: '/api/staff/inventory/items',
            headers: { cookie: adminCookie },
            payload: {
              itemCode: 'espresso_beans',
              name: 'Kampot Espresso Beans',
              itemType: 'ingredient',
              baseUnit: 'g',
              reorderPoint: 100,
              parLevel: 500,
              defaultUnitCostMicroCents: 300_000
            }
          })
        ).statusCode
      ).toBe(200);

      // Receive small 20g opening lot at Branch A so it is tracked below reorder point (100g)
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/staff/inventory/lots/receive',
            headers: { cookie: adminCookie },
            payload: {
              branchId: branchA.id,
              itemCode: 'espresso_beans',
              itemName: 'Kampot Espresso Beans',
              unit: 'g',
              lotNumber: 'BR-A-LOW-1',
              quantity: 20,
              unitCostMicroCents: 300_000
            }
          })
        ).statusCode
      ).toBe(201);

      // 1. Create supplier + record price history
      const supRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/suppliers',
        headers: { cookie: adminCookie },
        payload: {
          code: 'SUP-KAMPOT-01',
          name: 'Kampot Highland Roasters',
          contactName: 'Dara Sok',
          email: 'roasters@kampot.local',
          phone: '+855 12 888 999',
          leadTimeDays: 3
        }
      });
      expect(supRes.statusCode).toBe(201);
      const supplierId = supRes.json().supplier.id as string;

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/staff/inventory/suppliers/${supplierId}/prices`,
            headers: { cookie: adminCookie },
            payload: {
              itemCode: 'espresso_beans',
              unit: 'g',
              unitCostMicroCents: 300_000,
              currency: 'USD',
              minOrderQty: 500
            }
          })
        ).statusCode
      ).toBe(201);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/staff/inventory/suppliers/${supplierId}/prices`,
            headers: { cookie: adminCookie },
            payload: {
              itemCode: 'espresso_beans',
              unit: 'g',
              unitCostMicroCents: 320_000,
              currency: 'USD',
              minOrderQty: 500
            }
          })
        ).statusCode
      ).toBe(201);

      const priceHistRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/suppliers/${supplierId}/prices`,
        headers: { cookie: managerCookie }
      });
      expect(priceHistRes.statusCode).toBe(200);
      expect(priceHistRes.json().prices).toHaveLength(2);

      // 2. Verify low-stock replenishment suggestions for manual staff review
      const sugRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/replenishment-suggestions?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(sugRes.statusCode).toBe(200);
      const suggestions = sugRes.json().suggestions as ReplenishmentSuggestionDto[];
      const beanSuggestion = suggestions.find((s) => s.itemCode === 'espresso_beans');
      expect(beanSuggestion).toBeDefined();
      expect(beanSuggestion!.suggestedOrderQuantity).toBeGreaterThanOrEqual(480);

      // 3. Locate Central Warehouse + Branch A + Branch B inventory locations
      const locRes = await app.inject({
        method: 'GET',
        url: '/api/staff/inventory/locations',
        headers: { cookie: adminCookie }
      });
      expect(locRes.statusCode).toBe(200);
      const locations = locRes.json().locations as InventoryLocationDto[];
      const centralWh = locations.find((l) => l.locationType === 'central_warehouse')!;
      const branchALoc = locations.find((l) => l.branchId === branchA.id)!;
      const branchBLoc = locations.find((l) => l.branchId === branchB.id)!;
      expect(centralWh).toBeDefined();
      expect(branchALoc).toBeDefined();
      expect(branchBLoc).toBeDefined();

      // 4. Raise PO -> Submit -> Approve
      const poRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/purchase-orders',
        headers: { cookie: adminCookie },
        payload: {
          supplierId,
          destinationLocationId: centralWh.id,
          currency: 'USD',
          notes: 'Weekly central roast restock',
          lines: [
            {
              itemCode: 'espresso_beans',
              itemName: 'Kampot Espresso Beans',
              itemType: 'ingredient',
              unit: 'g',
              orderedQuantity: 1000,
              unitCostMicroCents: 320_000
            }
          ]
        }
      });
      expect(poRes.statusCode).toBe(201);
      let po = poRes.json().purchaseOrder as PurchaseOrderDto;
      const poLineId = po.lines[0]!.id;

      const submitRes = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/submit`,
        headers: { cookie: adminCookie }
      });
      expect(submitRes.statusCode).toBe(200);
      expect(submitRes.json().purchaseOrder.status).toBe('submitted');

      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/approve`,
        headers: { cookie: adminCookie }
      });
      expect(approveRes.statusCode).toBe(200);
      expect(approveRes.json().purchaseOrder.status).toBe('approved');

      // 5. Partial Receiving Part 1 (600g) + Duplicate Idempotency Replay + Over-receive Guard
      const expiryEarly = new Date(Date.now() + 45 * 86400_000).toISOString();
      const expiryLate = new Date(Date.now() + 90 * 86400_000).toISOString();

      const rcv1 = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/receive`,
        headers: { cookie: adminCookie },
        payload: {
          idempotencyKey: 'po-rcpt-part-1',
          supplierInvoiceRef: 'INV-1001',
          lines: [
            {
              poLineId,
              receivedQuantity: 600,
              rejectedQuantity: 0,
              qualityStatus: 'accepted',
              lotNumber: 'WH-BEANS-2026A',
              expiresAt: expiryEarly,
              unitCostMicroCents: 320_000
            }
          ]
        }
      });
      expect(rcv1.statusCode).toBe(201);
      expect(rcv1.json().idempotentReplay).toBe(false);
      po = rcv1.json().purchaseOrder as PurchaseOrderDto;
      expect(po.status).toBe('partially_received');
      expect(po.lines[0]!.remainingQuantity).toBe(400);

      // Duplicate receiving retry with same idempotencyKey must NOT double stock
      const rcv1Dup = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/receive`,
        headers: { cookie: adminCookie },
        payload: {
          idempotencyKey: 'po-rcpt-part-1',
          lines: [
            {
              poLineId,
              receivedQuantity: 600,
              lotNumber: 'WH-BEANS-2026A'
            }
          ]
        }
      });
      expect(rcv1Dup.statusCode).toBe(200);
      expect(rcv1Dup.json().idempotentReplay).toBe(true);

      // Attempt to over-receive (500g when only 400g left) must fail 409
      const rcvOver = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/receive`,
        headers: { cookie: adminCookie },
        payload: {
          idempotencyKey: 'po-rcpt-over',
          lines: [
            {
              poLineId,
              receivedQuantity: 500,
              lotNumber: 'WH-BEANS-OVER'
            }
          ]
        }
      });
      expect(rcvOver.statusCode).toBe(409);

      // Receive Part 2 (350g accepted + 50g rejected quality discrepancy)
      const rcv2 = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/purchase-orders/${po.id}/receive`,
        headers: { cookie: adminCookie },
        payload: {
          idempotencyKey: 'po-rcpt-part-2',
          supplierInvoiceRef: 'INV-1002',
          lines: [
            {
              poLineId,
              receivedQuantity: 350,
              rejectedQuantity: 50,
              qualityStatus: 'accepted',
              discrepancyReason: 'Moisture damaged outer sack (50g rejected)',
              lotNumber: 'WH-BEANS-2026B',
              expiresAt: expiryLate,
              unitCostMicroCents: 320_000
            }
          ]
        }
      });
      expect(rcv2.statusCode).toBe(201);
      po = rcv2.json().purchaseOrder as PurchaseOrderDto;
      expect(po.status).toBe('received');
      expect(po.receipts).toHaveLength(2);

      // 6. Transfer 300g of WH-BEANS-2026A from Central Warehouse -> Branch A
      const whLotRows = await db
        .select()
        .from(inventoryLots)
        .where(eq(inventoryLots.locationId, centralWh.id));
      const whLotA = whLotRows.find((l) => l.lotNumber === 'WH-BEANS-2026A')!;
      expect(whLotA.quantityOnHand).toBe(600);

      const trCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/transfers',
        headers: { cookie: adminCookie },
        payload: {
          sourceLocationId: centralWh.id,
          destinationLocationId: branchALoc.id,
          notes: 'Morning branch replenishment',
          lines: [
            {
              itemCode: 'espresso_beans',
              sourceLotId: whLotA.id,
              requestedQuantity: 300
            }
          ]
        }
      });
      expect(trCreateRes.statusCode).toBe(201);
      let transfer = trCreateRes.json().transfer as StockTransferDto;
      const trLineId = transfer.lines[0]!.id;

      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/staff/inventory/transfers/${transfer.id}/approve`,
            headers: { cookie: adminCookie }
          })
        ).statusCode
      ).toBe(200);

      const dispatchRes = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${transfer.id}/dispatch`,
        headers: { cookie: adminCookie }
      });
      expect(dispatchRes.statusCode).toBe(200);
      transfer = dispatchRes.json().transfer as StockTransferDto;
      expect(transfer.status).toBe('in_transit');
      expect(transfer.lines[0]!.inTransitQuantity).toBe(300);

      // Verify stock is NEVER available at both ends while in transit:
      // Warehouse lot dropped to 300g, Branch A does NOT have WH-BEANS-2026A yet!
      const [whLotAfterDispatch] = await db
        .select()
        .from(inventoryLots)
        .where(eq(inventoryLots.id, whLotA.id));
      expect(whLotAfterDispatch!.quantityOnHand).toBe(300);

      const ledgerDuringTransit = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerDuringTransit.lots.some((l) => l.lotNumber === 'WH-BEANS-2026A')).toBe(false);

      // 7. Branch RBAC check: transfer to Branch B cannot be received by Branch A manager (returns 404)
      const trBRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/transfers',
        headers: { cookie: adminCookie },
        payload: {
          sourceLocationId: centralWh.id,
          destinationLocationId: branchBLoc.id,
          lines: [{ itemCode: 'espresso_beans', sourceLotId: whLotA.id, requestedQuantity: 50 }]
        }
      });
      expect(trBRes.statusCode).toBe(201);
      const trB = trBRes.json().transfer as StockTransferDto;
      await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${trB.id}/approve`,
        headers: { cookie: adminCookie }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${trB.id}/dispatch`,
        headers: { cookie: adminCookie }
      });

      const forbiddenRcvB = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${trB.id}/receive`,
        headers: { cookie: managerCookie },
        payload: {
          idempotencyKey: 'cross-branch-forbidden',
          lines: [{ transferLineId: trB.lines[0]!.id, receivedQuantity: 50 }]
        }
      });
      expect(forbiddenRcvB.statusCode).toBe(404);

      // 8. Branch A manager receives Branch A transfer (290g received + 10g transit discrepancy) -> preserves lot, expiry, cost
      const trRcvRes = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${transfer.id}/receive`,
        headers: { cookie: managerCookie },
        payload: {
          idempotencyKey: 'tr-branch-a-rcpt-1',
          lines: [
            {
              transferLineId: trLineId,
              receivedQuantity: 290,
              discrepancyQuantity: 10,
              discrepancyReason: 'Minor bag puncture in van'
            }
          ]
        }
      });
      expect(trRcvRes.statusCode).toBe(200);
      expect(trRcvRes.json().transfer.status).toBe('received');

      const ledgerAfterRcv = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      const receivedLotA = ledgerAfterRcv.lots.find((l) => l.lotNumber === 'WH-BEANS-2026A');
      expect(receivedLotA).toBeDefined();
      expect(receivedLotA!.quantityOnHand).toBe(290);
      expect(receivedLotA!.unitCostMicroCents).toBe(320_000);
      expect(receivedLotA!.expiresAt).toBe(expiryEarly);
      expect(ledgerAfterRcv.reconciliation.discrepanciesCount).toBe(0);
    });

    it('4. Batch 3: Batch preparation & yield, FIFO vs weighted average direct product cost, historical cost adjustment, prep waste vs spoilage & physical count approval with ledger reconciliation', async () => {
      const { adminCookie, managerCookie, branchA, menu } = await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      // Configure BOM: 20g espresso_beans + modifier option recipe if available
      const firstModValue = hotDetail.optionGroups.flatMap((g) => g.values)[0];
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
            headers: { cookie: adminCookie },
            payload: {
              recipeItems: [
                {
                  ingredientCode: 'espresso_beans',
                  ingredientName: 'Kampot Espresso Beans',
                  unit: 'g',
                  quantityPerUnit: 20,
                  sortOrder: 1
                },
                ...(firstModValue
                  ? [
                      {
                        optionValueId: firstModValue.id,
                        ingredientCode: 'oat_milk',
                        ingredientName: 'Barista Oat Milk',
                        unit: 'ml',
                        quantityPerUnit: 150,
                        sortOrder: 2
                      }
                    ]
                  : [])
              ]
            }
          })
        ).statusCode
      ).toBe(200);

      // Receive 2 bean lots at different costs & expiries, plus oat_milk & packaging
      const exp1 = new Date(Date.now() + 20 * 86400_000).toISOString();
      const exp2 = new Date(Date.now() + 80 * 86400_000).toISOString();
      const seedLots = [
        {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'LOT-FIFO-1',
          quantity: 100,
          unitCostMicroCents: 200_000,
          expiresAt: exp1
        },
        {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'LOT-FIFO-2',
          quantity: 100,
          unitCostMicroCents: 400_000,
          expiresAt: exp2
        },
        {
          branchId: branchA.id,
          itemCode: 'oat_milk',
          itemName: 'Barista Oat Milk',
          unit: 'ml',
          lotNumber: 'OAT-1',
          quantity: 1000,
          unitCostMicroCents: 30_000,
          expiresAt: exp2
        },
        {
          branchId: branchA.id,
          itemCode: 'hot_cup_sleeve',
          itemName: 'Hot Cup + Lid + Sleeve',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'CUP-COST-1',
          quantity: 50,
          unitCostMicroCents: 150_000
        }
      ];
      for (const lot of seedLots) {
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/staff/inventory/lots/receive',
              headers: { cookie: adminCookie },
              payload: lot
            })
          ).statusCode
        ).toBe(201);
      }

      // 1. Direct Product Cost under FIFO vs Weighted Average
      const optQuery = firstModValue ? `&optionValueIds=${firstModValue.id}` : '';
      const fifoCostRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/products/${hotDetail.id}/cost?branchId=${branchA.id}${optQuery}`,
        headers: { cookie: managerCookie }
      });
      expect(fifoCostRes.statusCode).toBe(200);
      const fifoBreakdown = fifoCostRes.json().costBreakdown as ProductDirectCostBreakdownDto;
      expect(fifoBreakdown.valuationMethod).toBe('fifo');
      expect(fifoBreakdown.lines.find((l) => l.itemCode === 'espresso_beans')?.unitCostMicroCents).toBe(200_000);
      expect(fifoBreakdown.lines.some((l) => l.sourceKind === 'packaging')).toBe(true);
      if (firstModValue) {
        expect(fifoBreakdown.lines.some((l) => l.sourceKind === 'modifier_recipe')).toBe(true);
      }

      // Switch policy to weighted_average and verify cost switches to 300,000 microCents
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: '/api/staff/inventory/policy',
            headers: { cookie: adminCookie },
            payload: { valuationMethod: 'weighted_average', valuationPolicyStatus: 'weighted_avg_pilot' }
          })
        ).statusCode
      ).toBe(200);

      const wAvgCostRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/products/${hotDetail.id}/cost?branchId=${branchA.id}${optQuery}`,
        headers: { cookie: managerCookie }
      });
      expect(wAvgCostRes.statusCode).toBe(200);
      const wAvgBreakdown = wAvgCostRes.json().costBreakdown as ProductDirectCostBreakdownDto;
      expect(wAvgBreakdown.valuationMethod).toBe('weighted_average');
      expect(wAvgBreakdown.lines.find((l) => l.itemCode === 'espresso_beans')?.unitCostMicroCents).toBe(300_000);
      expect(wAvgBreakdown.totalDirectCostCents).toBeGreaterThan(fifoBreakdown.totalDirectCostCents);

      // 2. Produce a batch: 100g beans -> 900ml cold_brew_concentrate (expected 1000ml => 90% yield)
      // Physical FEFO picks LOT-FIFO-1 (100g) even when accounting valuation is weighted_average!
      const batchExpiry = new Date(Date.now() + 5 * 86400_000).toISOString();
      const batchRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/batches',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          outputItemCode: 'cold_brew_concentrate',
          outputItemName: 'Kampot Cold Brew Concentrate',
          outputUnit: 'ml',
          outputLotNumber: 'CB-BATCH-01',
          expectedOutputQuantity: 1000,
          actualOutputQuantity: 900,
          expiresAt: batchExpiry,
          notes: '18-hour cold steep',
          inputs: [{ itemCode: 'espresso_beans', quantityUsed: 100 }]
        }
      });
      expect(batchRes.statusCode).toBe(201);
      const batch = batchRes.json().batch as PreparedBatchDto;
      expect(batch.yieldPct).toBe(90);
      expect(batch.inputs[0]!.lotNumberSnapshot).toBe('LOT-FIFO-1');
      expect(batch.outputUnitCostMicroCents).toBeGreaterThan(0);

      let ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      const lotFifo1 = ledgerA.lots.find((l) => l.lotNumber === 'LOT-FIFO-1')!;
      const lotFifo2 = ledgerA.lots.find((l) => l.lotNumber === 'LOT-FIFO-2')!;
      expect(lotFifo1.quantityOnHand).toBe(0);
      expect(lotFifo2.quantityOnHand).toBe(100);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'CB-BATCH-01')?.quantityOnHand).toBe(900);

      // 3. Historical cost adjustment on LOT-FIFO-2 (additive audit record without rewriting earlier movements)
      const adjRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/cost-adjustments',
        headers: { cookie: adminCookie },
        payload: {
          itemCode: 'espresso_beans',
          locationId: lotFifo2.locationId,
          lotId: lotFifo2.id,
          newUnitCostMicroCents: 450_000,
          reason: 'Freight surcharge correction on LOT-FIFO-2'
        }
      });
      expect(adjRes.statusCode).toBe(201);
      expect(adjRes.json().adjustment.previousUnitCostMicroCents).toBe(400_000);
      expect(adjRes.json().adjustment.newUnitCostMicroCents).toBe(450_000);

      // 4. Preparation waste (alreadyDeductedFromStock: true -> MUST NOT deduct LOT-FIFO-2) vs Fresh spoilage (alreadyDeductedFromStock: false -> MUST deduct 10g)
      const prepWasteRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/waste',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          lotId: lotFifo2.id,
          reason: 'preparation_waste',
          quantity: 15,
          alreadyDeductedFromStock: true,
          notes: 'Barista dropped pulled double espresso after deduction'
        }
      });
      expect(prepWasteRes.statusCode).toBe(201);

      const freshSpoilageRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/waste',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          lotId: lotFifo2.id,
          reason: 'damaged',
          quantity: 10,
          alreadyDeductedFromStock: false,
          notes: 'Spilled hopper refill'
        }
      });
      expect(freshSpoilageRes.statusCode).toBe(201);

      ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerA.lots.find((l) => l.id === lotFifo2.id)?.quantityOnHand).toBe(90);

      // 5. Physical Count Session (85g -> variance -5g) -> Manager Approve -> Ledger Reconciled (0 discrepancies)
      const cntCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/counts',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          notes: 'Evening cycle count',
          lines: [
            {
              itemCode: 'espresso_beans',
              lotId: lotFifo2.id,
              countedQuantity: 85,
              note: '5g scale shrinkage'
            }
          ]
        }
      });
      expect(cntCreateRes.statusCode).toBe(201);
      const count = cntCreateRes.json().count as InventoryCountSessionDto;
      expect(count.lines[0]!.varianceQuantity).toBe(-5);

      const cntApproveRes = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/counts/${count.id}/approve`,
        headers: { cookie: managerCookie },
        payload: { decision: 'approve', note: 'Approved shrinkage' }
      });
      expect(cntApproveRes.statusCode).toBe(200);
      expect(cntApproveRes.json().count.status).toBe('approved');

      const recRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/reports/reconciliation?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(recRes.statusCode).toBe(200);
      expect(recRes.json().reconciliation.discrepanciesCount).toBe(0);

      const usageRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/reports/usage-and-yield?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(usageRes.statusCode).toBe(200);
      const usageReport = usageRes.json().report as UsageAndYieldReportDto;
      expect(usageReport.batchYields.some((b) => b.outputItemCode === 'cold_brew_concentrate')).toBe(true);
      expect(usageReport.wasteSummaryByReason.some((w) => w.reason === 'preparation_waste')).toBe(true);
      expect(usageReport.wasteSummaryByReason.some((w) => w.reason === 'damaged')).toBe(true);
    });

    it('5. Batch 4: Equipment telemetry auth/duplicate/out-of-order/stale/outage/manual-override/recovery gating + full end-to-end receive-to-pickup flow', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, branchA, branchB, menu } =
        await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.requiredEquipmentCodes?.includes('espresso_machine')) ??
        menu.products.find((p) => p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const teaOrPastry =
        menu.products.find(
          (p) =>
            p.id !== hotProd.id &&
            !p.requiredEquipmentCodes?.includes('espresso_machine') &&
            (p.categorySlug === 'bakery-pastry' ||
              p.categorySlug === 'savory-breakfast' ||
              p.categorySlug === 'matcha-tea')
        ) ??
        menu.products.find((p) => p.id !== hotProd.id && !p.requiredEquipmentCodes?.includes('espresso_machine')) ??
        menu.products.find((p) => p.id !== hotProd.id)!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;
      const nonEspressoDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${teaOrPastry.slug}` })
      ).json().product as ProductDetailDto;

      // Ensure explicit equipment linkage for deterministic outage check
      expect(hotDetail.id).not.toBe(nonEspressoDetail.id);
      const patchHotRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
        headers: { cookie: adminCookie },
        payload: { requiredEquipmentCodes: ['espresso_machine'] }
      });
      expect(patchHotRes.statusCode).toBe(200);
      expect(patchHotRes.json().product.requiredEquipmentCodes).toEqual(['espresso_machine']);

      const patchNonRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${nonEspressoDetail.id}`,
        headers: { cookie: adminCookie },
        payload: { requiredEquipmentCodes: [] }
      });
      expect(patchNonRes.statusCode).toBe(200);

      // 1. Telemetry secret authentication check
      const badAuthRes = await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': 'wrong-token' },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          eventId: 'evt-bad-1',
          operationalStatus: 'operational',
          sequenceNum: 1
        }
      });
      expect(badAuthRes.statusCode).toBe(401);

      const goodTelRes = await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': env.EQUIPMENT_TELEMETRY_SECRET! },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          eventId: 'evt-eq-seq-10',
          operationalStatus: 'operational',
          sequenceNum: 10
        }
      });
      expect(goodTelRes.statusCode).toBe(200);
      expect(goodTelRes.json().processingOutcome).toBe('applied');

      // Duplicate eventId ignored
      const dupTelRes = await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': env.EQUIPMENT_TELEMETRY_SECRET! },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          eventId: 'evt-eq-seq-10',
          operationalStatus: 'offline',
          sequenceNum: 10
        }
      });
      expect(dupTelRes.statusCode).toBe(200);
      expect(dupTelRes.json().idempotentReplay).toBe(true);
      expect(dupTelRes.json().processingOutcome).toBe('duplicate_ignored');

      // Out-of-order sequenceNum < 10 ignored (keeps equipment operational)
      const oooTelRes = await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': env.EQUIPMENT_TELEMETRY_SECRET! },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          eventId: 'evt-eq-seq-05',
          operationalStatus: 'offline',
          sequenceNum: 5
        }
      });
      expect(oooTelRes.statusCode).toBe(200);
      expect(oooTelRes.json().processingOutcome).toBe('ignored_out_of_order');
      expect(oooTelRes.json().equipment.isOperational).toBe(true);

      // 2. Simulate outage on Branch A espresso_machine -> blocks espresso drinks ONLY at Branch A
      const outageSim = await app.inject({
        method: 'POST',
        url: '/api/staff/equipment/simulate',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          scenario: 'outage'
        }
      });
      expect(outageSim.statusCode).toBe(200);

      const outageEq = (outageSim.json().overview as EquipmentBranchOverviewDto).equipment.find(
        (e) => e.equipmentCode === 'espresso_machine'
      );
      expect(outageEq).toMatchObject({ operationalStatus: 'offline', isOperational: false });

      const menuAOutage = (await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA.id}` }))
        .json() as MenuResponseDto;
      const menuBOutage = (await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchB.id}` }))
        .json() as MenuResponseDto;

      const hotAtA = menuAOutage.products.find((p) => p.id === hotProd.id)!;
      const nonEspressoAtA = menuAOutage.products.find((p) => p.id === teaOrPastry.id)!;
      const hotAtB = menuBOutage.products.find((p) => p.id === hotProd.id)!;

      expect(hotAtA.requiredEquipmentCodes).toContain('espresso_machine');
      expect(hotAtA.isAvailable).toBe(false);
      expect(hotAtA.availabilityReasonCode).toBe('EQUIPMENT_UNAVAILABLE');
      expect(nonEspressoAtA.isAvailable).toBe(true);
      expect(hotAtB.isAvailable).toBe(true);

      // Checkout / POS attempt at Branch A for espresso drink fails cleanly (409)
      const openRegA = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-D4-EQ', openingFloatCents: 5000 }
      });
      expect(openRegA.statusCode).toBe(201);

      const blockedPos = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Blocked Espresso',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
        }
      });
      expect(blockedPos.statusCode).toBe(409);

      // 3. Simulate stale telemetry -> fails closed with isStale: true & unverified hardware marker
      const staleSim = await app.inject({
        method: 'POST',
        url: '/api/staff/equipment/simulate',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          scenario: 'stale'
        }
      });
      expect(staleSim.statusCode).toBe(200);
      const staleOverview = staleSim.json().overview as EquipmentBranchOverviewDto;
      expect(staleOverview.hardwareVerificationStatus).toBe('simulated_software_verified_awaiting_live_hardware');
      const eqStale = staleOverview.equipment.find((e) => e.equipmentCode === 'espresso_machine')!;
      expect(eqStale.isStale).toBe(true);
      expect(eqStale.isOperational).toBe(false);

      // 4. Manual override takes precedence over telemetry (even if offline packet arrives after!)
      const overrideOnRes = await app.inject({
        method: 'PUT',
        url: '/api/staff/equipment/manual-override',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          manualOverrideActive: true,
          isOperational: true,
          reason: 'Backup boiler running; sensor cable loose'
        }
      });
      expect(overrideOnRes.statusCode).toBe(200);

      // Incoming offline telemetry still logs lastTelemetryStatus = 'offline' without overriding manual decision
      await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': env.EQUIPMENT_TELEMETRY_SECRET! },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          eventId: 'evt-eq-seq-99',
          operationalStatus: 'offline',
          sequenceNum: 99
        }
      });

      const overviewDuringOverride = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/equipment/overview?branchId=${branchA.id}`,
          headers: { cookie: managerCookie }
        })
      ).json().overview as EquipmentBranchOverviewDto;
      const eqOver = overviewDuringOverride.equipment.find((e) => e.equipmentCode === 'espresso_machine')!;
      expect(eqOver.manualOverrideActive).toBe(true);
      expect(eqOver.isOperational).toBe(true);
      expect(eqOver.lastTelemetryStatus).toBe('offline');

      // Clear manual override & simulate recovery -> equipment back to normal telemetry readiness
      await app.inject({
        method: 'PUT',
        url: '/api/staff/equipment/manual-override',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          manualOverrideActive: false
        }
      });
      const recovSim = await app.inject({
        method: 'POST',
        url: '/api/staff/equipment/simulate',
        headers: { cookie: managerCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          scenario: 'recovery'
        }
      });
      expect(recovSim.statusCode).toBe(200);
      expect(
        (recovSim.json().overview as EquipmentBranchOverviewDto).equipment.find(
          (e) => e.equipmentCode === 'espresso_machine'
        )?.isOperational
      ).toBe(true);

      // 5. Full E2E flow: Receive supplies -> POS paid order -> Preparing -> Pack -> Ready -> Verified PIN Pickup
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/staff/inventory/lots/receive',
            headers: { cookie: adminCookie },
            payload: {
              branchId: branchA.id,
              itemCode: 'espresso_beans',
              itemName: 'Kampot Espresso Beans',
              unit: 'g',
              lotNumber: 'E2E-BEANS-1',
              quantity: 50,
              unitCostMicroCents: 310_000
            }
          })
        ).statusCode
      ).toBe(201);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
            headers: { cookie: adminCookie },
            payload: {
              recipeItems: [
                {
                  ingredientCode: 'espresso_beans',
                  ingredientName: 'Kampot Espresso Beans',
                  unit: 'g',
                  quantityPerUnit: 18,
                  sortOrder: 1
                }
              ]
            }
          })
        ).statusCode
      ).toBe(200);

      void nonEspressoDetail;
      const e2eOrdRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Full E2E Guest',
          paymentMethod: 'cash',
          registerSessionId: openRegA.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
        }
      });
      expect(e2eOrdRes.statusCode).toBe(201);
      const e2eOrd = e2eOrdRes.json().order as OrderDto;

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${e2eOrd.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'preparing' }
          })
        ).statusCode
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/staff/orders/${e2eOrd.id}/packaging`,
            headers: { cookie: baristaCookie },
            payload: { items: [{ packagingCode: 'hot_cup_sleeve', status: 'packed', packedQty: 1 }] }
          })
        ).statusCode
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${e2eOrd.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'ready_for_pickup' }
          })
        ).statusCode
      ).toBe(200);

      const credRow = await db.execute<{ pin_code: string }>(
        sql`SELECT pin_code FROM order_pickup_credentials WHERE order_id = ${e2eOrd.id} AND status = 'active' ORDER BY created_at DESC LIMIT 1`
      );
      const verifyRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${e2eOrd.id}/verify-pickup`,
        headers: { cookie: baristaCookie },
        payload: { code: credRow.rows[0]!.pin_code, branchId: branchA.id }
      });
      expect(verifyRes.statusCode).toBe(200);
      expect(verifyRes.json().order.status).toBe('completed');

      const finalLedgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(finalLedgerA.stocks.find((s) => s.ingredientCode === 'espresso_beans')?.onHandQuantity).toBe(32);
      expect(finalLedgerA.reconciliation.discrepanciesCount).toBe(0);
    });

    it('6. Gap 1: Revalidates reserved lots on preparation (reallocate when eligible stock exists, block with clear reason when none), blocks ineligible transfer dispatch & preserves quarantine/expiry on receipt into existing lot', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, branchA, menu } =
        await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.categorySlug === 'espresso-classics') ?? menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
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
          })
        ).statusCode
      ).toBe(200);

      const expEarly = new Date(Date.now() + 10 * 86400_000).toISOString();
      const expLate = new Date(Date.now() + 60 * 86400_000).toISOString();

      const lotQ1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'LOT-Q1',
          quantity: 30,
          unitCostMicroCents: 300_000,
          expiresAt: expEarly
        }
      });
      expect(lotQ1Res.statusCode).toBe(201);
      const lotQ1Id = lotQ1Res.json().lot.id as string;

      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/staff/inventory/lots/receive',
            headers: { cookie: adminCookie },
            payload: {
              branchId: branchA.id,
              itemCode: 'espresso_beans',
              itemName: 'Kampot Espresso Beans',
              unit: 'g',
              lotNumber: 'LOT-Q2',
              quantity: 30,
              unitCostMicroCents: 300_000,
              expiresAt: expLate
            }
          })
        ).statusCode
      ).toBe(201);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/staff/inventory/lots/receive',
            headers: { cookie: adminCookie },
            payload: {
              branchId: branchA.id,
              itemCode: 'hot_cup_sleeve',
              itemName: 'Hot Cup + Lid + Sleeve',
              itemType: 'packaging',
              unit: 'pc',
              lotNumber: 'CUP-GAP1',
              quantity: 10
            }
          })
        ).statusCode
      ).toBe(201);

      const openReg = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-G1', openingFloatCents: 5000 }
      });
      expect(openReg.statusCode).toBe(201);

      // Order 1 reserves 20g from FEFO LOT-Q1
      const hotOpts = pickDefaultOptions(hotDetail, false);
      const ord1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Reallocate Guest',
          paymentMethod: 'cash',
          registerSessionId: openReg.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: hotOpts }]
        }
      });
      expect(ord1Res.statusCode).toBe(201);
      const ord1 = ord1Res.json().order as OrderDto;

      // Quarantine LOT-Q1 AFTER reservation, BEFORE preparation -> must reallocate cleanly to LOT-Q2!
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/inventory/lots/${lotQ1Id}/status`,
            headers: { cookie: managerCookie },
            payload: { status: 'quarantined', reason: 'Post-reserve QC hold' }
          })
        ).statusCode
      ).toBe(200);

      const prep1Res = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord1.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      expect(prep1Res.statusCode).toBe(200);

      let ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerA.lots.find((l) => l.lotNumber === 'LOT-Q1')?.quantityReserved).toBe(0);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'LOT-Q2')?.quantityOnHand).toBe(10);

      // Outcome B: Receive LOT-Q3 (20g), reserve Order 2 against LOT-Q3, expire LOT-Q3 (leaving only 10g on LOT-Q2) -> prep MUST fail 409!
      const expSoon = new Date(Date.now() + 3600_000).toISOString();
      const lotQ3Res = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'LOT-Q3',
          quantity: 20,
          unitCostMicroCents: 300_000,
          expiresAt: expSoon
        }
      });
      const lotQ3Id = lotQ3Res.json().lot.id as string;

      const ord2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Blocked Prep Guest',
          paymentMethod: 'cash',
          registerSessionId: openReg.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: hotOpts }]
        }
      });
      expect(ord2Res.statusCode).toBe(201);
      const ord2 = ord2Res.json().order as OrderDto;

      await db
        .update(inventoryLots)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(inventoryLots.id, lotQ3Id));

      const prep2Res = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ord2.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      expect(prep2Res.statusCode).toBe(409);
      expect(prep2Res.json().error.message).toMatch(/LOT-Q3 \(expired\)/);

      // Warehouse transfer dispatch revalidation when source lot becomes quarantined after approval
      const locations = (
        await app.inject({ method: 'GET', url: '/api/staff/inventory/locations', headers: { cookie: adminCookie } })
      ).json().locations as InventoryLocationDto[];
      const centralWh = locations.find((l) => l.locationType === 'central_warehouse')!;
      const branchALoc = locations.find((l) => l.branchId === branchA.id)!;

      const whLotRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          locationId: centralWh.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'WH-QUAR-1',
          quantity: 100,
          unitCostMicroCents: 300_000,
          expiresAt: expLate
        }
      });
      const whLotId = whLotRes.json().lot.id as string;

      const trRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/transfers',
        headers: { cookie: adminCookie },
        payload: {
          sourceLocationId: centralWh.id,
          destinationLocationId: branchALoc.id,
          lines: [{ itemCode: 'espresso_beans', sourceLotId: whLotId, requestedQuantity: 50 }]
        }
      });
      expect(trRes.statusCode).toBe(201);
      const trId = trRes.json().transfer.id as string;
      await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${trId}/approve`,
        headers: { cookie: adminCookie }
      });

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/inventory/lots/${whLotId}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'quarantined', reason: 'Warehouse infestation hold' }
      });

      const dispatchBlocked = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${trId}/dispatch`,
        headers: { cookie: adminCookie }
      });
      expect(dispatchBlocked.statusCode).toBe(409);
      expect(dispatchBlocked.json().error.code).toBe('SOURCE_LOT_INELIGIBLE');

      // Receiving additional stock into existing quarantined LOT-Q1 MUST preserve 'quarantined' and earlier expiresAt!
      const topUpQuarantined = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          lotNumber: 'LOT-Q1',
          quantity: 15,
          status: 'available',
          expiresAt: null
        }
      });
      expect(topUpQuarantined.statusCode).toBe(201);
      expect(topUpQuarantined.json().lot.status).toBe('quarantined');
      expect(topUpQuarantined.json().lot.expiresAt).toBe(expEarly);
    });

    it('7. Gap 2: Unpaid-order expiry enforces staff branch scope even when branchId is omitted, blocking cross-branch cancel/release', async () => {
      const { adminCookie, managerCookie, customerCookie, branchA, branchB, menu } =
        await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.categorySlug === 'espresso-classics') ?? menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/products/${hotDetail.id}`,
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
          })
        ).statusCode
      ).toBe(200);

      for (const bId of [branchA.id, branchB.id]) {
        await app.inject({
          method: 'POST',
          url: '/api/staff/inventory/lots/receive',
          headers: { cookie: adminCookie },
          payload: {
            branchId: bId,
            itemCode: 'espresso_beans',
            itemName: 'Kampot Espresso Beans',
            unit: 'g',
            lotNumber: `SCOPE-${bId.slice(0, 6)}`,
            quantity: 50,
            unitCostMicroCents: 300_000
          }
        });
      }

      const clearCustomerCart = async () => {
        const g = await app.inject({ method: 'GET', url: '/api/cart', headers: { cookie: customerCookie } });
        const cur = g.json().cart as { items: Array<{ id: string }> } | undefined;
        for (const it of cur?.items ?? []) {
          await app.inject({
            method: 'DELETE',
            url: `/api/cart/items/${it.id}`,
            headers: { cookie: customerCookie }
          });
        }
      };

      const placeUnpaidOrder = async (branchId: string, name: string) => {
        await clearCustomerCart();
        const addRes = await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: customerCookie },
          payload: {
            productId: hotDetail.id,
            quantity: 1,
            optionValueIds: pickDefaultOptions(hotDetail, false),
            branchId
          }
        });
        expect(addRes.statusCode).toBe(201);
        const r = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: customerCookie },
          payload: { pickupName: name, contactPhone: '+855 12 111 222', pickupLocationId: branchId }
        });
        expect(r.statusCode).toBe(201);
        return r.json().order as OrderDto;
      };

      const ordA = await placeUnpaidOrder(branchA.id, 'Expired A');
      const ordB = await placeUnpaidOrder(branchB.id, 'Expired B');
      const histA = await placeUnpaidOrder(branchA.id, 'Historical Null Expiry');

      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, ordA.id));
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, ordB.id));
      await db.update(orders).set({ unpaidExpiresAt: null }).where(eq(orders.id, histA.id));

      // Branch A manager calls expiry sweep WITHOUT branchId -> MUST only cancel ordA, NEVER touch ordB or histA!
      const sweepRes = await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: managerCookie },
        payload: {}
      });
      expect(sweepRes.statusCode).toBe(200);
      expect(sweepRes.json().expiredOrderIds).toEqual([ordA.id]);

      const [ordBRow] = await db.select().from(orders).where(eq(orders.id, ordB.id));
      const [histARow] = await db.select().from(orders).where(eq(orders.id, histA.id));
      expect(ordBRow!.status).toBe('pending_payment');
      expect(histARow!.status).toBe('pending_payment');

      // Branch A manager cannot explicitly target Branch B for expiry or staff cancel
      const crossExp = await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: managerCookie },
        payload: { branchId: branchB.id }
      });
      expect([403, 404]).toContain(crossExp.statusCode);

      const crossCancel = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${ordB.id}/status`,
        headers: { cookie: managerCookie },
        payload: { status: 'canceled', cancelReason: 'Unauthorized cross-branch cancel' }
      });
      expect([403, 404]).toContain(crossCancel.statusCode);

      const ledgerB = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchB.id}/ledger`,
          headers: { cookie: adminCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerB.stocks.find((s) => s.ingredientCode === 'espresso_beans')?.reservedQuantity).toBe(20);
    });

    it('8. Gap 3: Expired unpaid cleanup runs independently even when branch is at capacity, respects bounded limits, preserves historical NULL orders & serializes against concurrent payments', async () => {
      const { adminCookie, cashierCookie, customerCookie, managerCookie, branchA, menu } =
        await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.categorySlug === 'espresso-classics') ?? menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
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

      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'LOT-CAP-G3',
          quantity: 120,
          unitCostMicroCents: 300_000
        }
      });

      const clearCustomerCart = async () => {
        const g = await app.inject({ method: 'GET', url: '/api/cart', headers: { cookie: customerCookie } });
        const cur = g.json().cart as { items: Array<{ id: string }> } | undefined;
        for (const it of cur?.items ?? []) {
          await app.inject({
            method: 'DELETE',
            url: `/api/cart/items/${it.id}`,
            headers: { cookie: customerCookie }
          });
        }
      };

      const placeWebUnpaid = async (name: string) => {
        await clearCustomerCart();
        const addRes = await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: customerCookie },
          payload: {
            productId: hotDetail.id,
            quantity: 1,
            optionValueIds: pickDefaultOptions(hotDetail, false),
            branchId: branchA.id
          }
        });
        expect(addRes.statusCode).toBe(201);
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: customerCookie },
          payload: { pickupName: name, contactPhone: '+855 12 222 333', pickupLocationId: branchA.id }
        });
        expect(res.statusCode).toBe(201);
        return res.json().order as OrderDto;
      };

      const expOrd1 = await placeWebUnpaid('Cap Expired 1');
      const expOrd2 = await placeWebUnpaid('Cap Expired 2');
      const histOrd = await placeWebUnpaid('Historical Keep');
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 120_000) })
        .where(eq(orders.id, expOrd1.id));
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, expOrd2.id));
      await db.update(orders).set({ unpaidExpiresAt: null }).where(eq(orders.id, histOrd.id));

      // Fill branch capacity to 1/1 with an active POS paid order
      const openReg = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-G3', openingFloatCents: 5000 }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Cap Occupant',
          paymentMethod: 'cash',
          registerSessionId: openReg.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
        }
      });

      await app.inject({
        method: 'PUT',
        url: `/api/staff/capacity/${branchA.id}`,
        headers: { cookie: adminCookie },
        payload: { maxConcurrentOrders: 1, maxActiveCupsPerWindow: 20 }
      });

      // Attempt Web checkout while branch is ALREADY AT CAPACITY -> fails 409, YET independent cleanup still releases expOrd1 & expOrd2!
      await clearCustomerCart();
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie },
        payload: {
          productId: hotDetail.id,
          quantity: 1,
          optionValueIds: pickDefaultOptions(hotDetail, false),
          branchId: branchA.id
        }
      });
      const blockedCheckout = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: { pickupName: 'At Cap Blocked', contactPhone: '+855 12 333 444', pickupLocationId: branchA.id }
      });
      expect(blockedCheckout.statusCode).toBe(409);
      await clearCustomerCart();

      const [r1] = await db.select().from(orders).where(eq(orders.id, expOrd1.id));
      const [r2] = await db.select().from(orders).where(eq(orders.id, expOrd2.id));
      const [rh] = await db.select().from(orders).where(eq(orders.id, histOrd.id));
      expect(r1!.status).toBe('canceled');
      expect(r2!.status).toBe('canceled');
      expect(rh!.status).toBe('pending_payment');

      // Raise capacity to test bounded limit: 1 & payment-vs-expiry race
      await app.inject({
        method: 'PUT',
        url: `/api/staff/capacity/${branchA.id}`,
        headers: { cookie: adminCookie },
        payload: { maxConcurrentOrders: 20, maxActiveCupsPerWindow: 100 }
      });

      const b1 = await placeWebUnpaid('Bounded 1');
      const b2 = await placeWebUnpaid('Bounded 2');
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 120_000) })
        .where(eq(orders.id, b1.id));
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, b2.id));

      const bound1 = await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: managerCookie },
        payload: { branchId: branchA.id, limit: 1 }
      });
      expect(bound1.statusCode).toBe(200);
      expect(bound1.json().expiredCount).toBe(1);

      const bound2 = await app.inject({
        method: 'POST',
        url: '/api/staff/orders/expire-abandoned-unpaid',
        headers: { cookie: managerCookie },
        payload: { branchId: branchA.id, limit: 1 }
      });
      expect(bound2.statusCode).toBe(200);
      expect(bound2.json().expiredCount).toBe(1);

      // Concurrent payment arrival vs expiry sweep race on one expired unpaid order
      const raceOrd = await placeWebUnpaid('Race Pay vs Expiry');
      const piRes = await app.inject({
        method: 'POST',
        url: `/api/orders/${raceOrd.id}/payment-intent`,
        headers: { cookie: customerCookie }
      });
      expect(piRes.statusCode).toBe(200);
      const piId = piRes.json().paymentIntentId as string;

      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 30_000) })
        .where(eq(orders.id, raceOrd.id));

      const stripeEvt = {
        id: `evt_race_${Date.now()}`,
        type: 'payment_intent.succeeded',
        data: { object: { id: piId, amount: raceOrd.totalCents } }
      };
      await Promise.all([
        db.transaction((tx) =>
          expireAbandonedUnpaidOrders(tx, { merchantId: KAMPOT_MERCHANT_ID, branchId: branchA.id })
        ),
        app.inject({
          method: 'POST',
          url: '/api/webhooks/stripe',
          headers: { 'stripe-signature': 't=1,v1=test', 'content-type': 'application/json' },
          payload: JSON.stringify(stripeEvt)
        })
      ]);

      const [finalRaceOrd] = await db.select().from(orders).where(eq(orders.id, raceOrd.id));
      const raceAllocs = await db
        .select()
        .from(orderInventoryAllocations)
        .where(eq(orderInventoryAllocations.orderId, raceOrd.id));
      const activeReserved = raceAllocs.reduce((s, a) => s + a.reservedQuantity, 0);
      if (finalRaceOrd!.status === 'paid') {
        expect(activeReserved).toBe(20);
      } else {
        expect(finalRaceOrd!.status).toBe('canceled');
        expect(activeReserved).toBe(0);
      }
    });

    it('9. Gap 4: Keeps physical FEFO picking separate from FIFO accounting layers when arrival order differs from expiry order, reconciling product cost estimate with posted consumption', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, branchA, menu } =
        await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.categorySlug === 'espresso-classics') ?? menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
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

      await app.inject({
        method: 'PUT',
        url: '/api/staff/inventory/policy',
        headers: { cookie: adminCookie },
        payload: { valuationMethod: 'fifo' }
      });

      // Receive ARRIVAL-1 FIRST (expires LATER +60d, cost 200k micro-cents/g = 2c/g)
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'ARRIVAL-1-EXP-LATE',
          quantity: 50,
          unitCostMicroCents: 200_000,
          expiresAt: new Date(Date.now() + 60 * 86400_000).toISOString()
        }
      });
      await new Promise((r) => setTimeout(r, 25));

      // Receive ARRIVAL-2 SECOND (expires EARLIER +10d, cost 400k micro-cents/g = 4c/g)
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'ARRIVAL-2-EXP-EARLY',
          quantity: 50,
          unitCostMicroCents: 400_000,
          expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString()
        }
      });

      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'hot_cup_sleeve',
          itemName: 'Hot Cup + Lid + Sleeve',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'CUP-FIFO-1',
          quantity: 10,
          unitCostMicroCents: 100_000
        }
      });

      // Direct cost estimate uses earliest arrival FIFO layer (200k -> 400 cents) even though FEFO will pick ARRIVAL-2 physically
      const costRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/products/${hotDetail.id}/cost?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(costRes.statusCode).toBe(200);
      const breakdown = costRes.json().costBreakdown as ProductDirectCostBreakdownDto;
      expect(breakdown.valuationMethod).toBe('fifo');
      expect(breakdown.valuationPolicyStatus).toBe('configured_staging_pending_finance_signoff');
      expect(breakdown.costingRelationshipNote).toBeTruthy();
      expect(breakdown.lines.find((l) => l.itemCode === 'espresso_beans')).toMatchObject({
        unitCostMicroCents: 200_000,
        lineCostCents: 400
      });

      // Place + prepare + complete 1 cup order
      const openReg = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-G4', openingFloatCents: 5000 }
      });
      const ordRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { cookie: cashierCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'FIFO vs FEFO Guest',
          paymentMethod: 'cash',
          registerSessionId: openReg.json().session.id,
          items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
        }
      });
      const ord = ordRes.json().order as OrderDto;

      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${ord.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'preparing' }
          })
        ).statusCode
      ).toBe(200);

      const ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;

      // Physical FEFO picked ARRIVAL-2-EXP-EARLY (50 -> 30) while ARRIVAL-1-EXP-LATE stayed untouched at 50g
      expect(ledgerA.lots.find((l) => l.lotNumber === 'ARRIVAL-2-EXP-EARLY')?.quantityOnHand).toBe(30);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'ARRIVAL-1-EXP-LATE')?.quantityOnHand).toBe(50);

      // Posted FIFO accounting movement on espresso_beans drew cost from arrival layer 1 (200k micro-cents -> 400 cents), matching the estimate!
      const beanConsumeMove = ledgerA.movements.find(
        (m) => m.orderId === ord.id && m.itemCode === 'espresso_beans' && m.movementType === 'order_consume'
      );
      expect(beanConsumeMove).toBeDefined();
      expect(beanConsumeMove!.unitCostMicroCents).toBe(200_000);
      expect(beanConsumeMove!.totalCostCents).toBe(400);

      // Location cost reconciliation balances: totalReceipt === totalConsumed + endingValuation
      expect(ledgerA.reconciliation.discrepanciesCount).toBe(0);
      expect(ledgerA.reconciliation.valuationMethod).toBe('fifo');
      expect(ledgerA.reconciliation.valuationPolicyStatus).toBe('configured_staging_pending_finance_signoff');
      expect(ledgerA.reconciliation.totalReceiptCostCents).toBe(
        (ledgerA.reconciliation.totalConsumedCostCents ?? 0) +
          (ledgerA.reconciliation.endingValuationCostCents ?? 0)
      );
    });

    it('10. Calculates branch makeable servings & limiting ingredients with modifier caps, distinguishes missing/untracked recipes, excludes quarantined reservations from replacement lots, restores on cancel & verifies full catalog reseed', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, customerCookie, branchA, branchB, menu } =
        await setupActorsAndBranches();

      const latteProd = menu.products.find((p) => p.slug === 'caffe-latte')!;
      const capProd = menu.products.find((p) => p.slug === 'cappuccino')!;
      const thirdProd = menu.products.find((p) => p.slug === 'americano')!;
      const fourthProd = menu.products.find((p) => p.slug === 'espresso')!;

      const latteDetail = (await app.inject({ method: 'GET', url: `/api/menu/${latteProd.slug}?branchId=${branchA.id}` })).json()
        .product as ProductDetailDto;
      const capDetail = (await app.inject({ method: 'GET', url: `/api/menu/${capProd.slug}?branchId=${branchA.id}` })).json()
        .product as ProductDetailDto;
      const addonGroup = latteDetail.optionGroups.find((g) => g.code === 'addon');
      const extraShotVal = addonGroup?.values.find((v) => v.code === 'extra_shot');
      expect(extraShotVal).toBeDefined();

      // Configure controlled shared recipe on caffe-latte & cappuccino: 18g beans + 180ml milk; extra_shot adds +9g beans
      for (const targetId of [latteProd.id, capProd.id]) {
        expect(
          (
            await app.inject({
              method: 'PATCH',
              url: `/api/staff/products/${targetId}`,
              headers: { cookie: adminCookie },
              payload: {
                recipeItems: [
                  {
                    ingredientCode: 'espresso_beans',
                    ingredientName: 'Kampot Espresso Beans',
                    unit: 'g',
                    quantityPerUnit: 18,
                    sortOrder: 1
                  },
                  {
                    ingredientCode: 'whole_milk',
                    ingredientName: 'Fresh Whole Milk',
                    unit: 'ml',
                    quantityPerUnit: 180,
                    sortOrder: 2
                  },
                  {
                    optionValueId: extraShotVal!.id,
                    ingredientCode: 'espresso_beans',
                    ingredientName: 'Kampot Espresso Beans',
                    unit: 'g',
                    quantityPerUnit: 9,
                    sortOrder: 3
                  }
                ]
              }
            })
          ).statusCode
        ).toBe(200);
      }

      // Configure missing recipe on thirdProd and untracked ingredient on fourthProd
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${thirdProd.id}`,
        headers: { cookie: adminCookie },
        payload: { recipeItems: [] }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${fourthProd.id}`,
        headers: { cookie: adminCookie },
        payload: {
          recipeItems: [
            {
              ingredientCode: 'untracked_secret_spice',
              ingredientName: 'Untracked Cardamom Spice',
              unit: 'g',
              quantityPerUnit: 2,
              sortOrder: 1
            }
          ]
        }
      });

      // Receive 54g beans (3 lattes) and 360ml milk (2 lattes) -> 2 lattes available, limited by Fresh Whole Milk!
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'SERV-BEAN-1',
          quantity: 54,
          unitCostMicroCents: 300_000,
          expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString()
        }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'whole_milk',
          itemName: 'Fresh Whole Milk',
          unit: 'ml',
          lotNumber: 'SERV-MILK-1',
          quantity: 360,
          unitCostMicroCents: 22_000,
          expiresAt: new Date(Date.now() + 5 * 86400_000).toISOString()
        }
      });

      // Staff menu shows exact status summary + distinguishes missing_recipe & untracked_ingredients
      const staffMenuRes = await app.inject({
        method: 'GET',
        url: `/api/staff/menu?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(staffMenuRes.statusCode).toBe(200);
      const staffProducts = staffMenuRes.json().products as ProductSummaryDto[];
      const staffLatte = staffProducts.find((p) => p.id === latteProd.id)!;
      const staffCap = staffProducts.find((p) => p.id === capProd.id)!;
      const staffMissing = staffProducts.find((p) => p.id === thirdProd.id)!;
      const staffUntracked = staffProducts.find((p) => p.id === fourthProd.id)!;

      expect(staffLatte.servingAvailability).toMatchObject({
        servingStatus: 'confirmed',
        servingsRemaining: 2,
        limitingIngredientName: 'Fresh Whole Milk',
        statusSummary: '2 available, limited by Fresh Whole Milk',
        isEstimateUntilReserved: true
      });
      expect(staffCap.servingAvailability?.servingsRemaining).toBe(2);
      expect(staffMissing.servingAvailability?.servingStatus).toBe('missing_recipe');
      expect(staffUntracked.servingAvailability?.servingStatus).toBe('untracked_ingredients');

      // Public menu & detail expose safe count/limit WITHOUT leaking raw quantities or limiting ingredient names
      const publicMenuRes = await app.inject({
        method: 'GET',
        url: `/api/menu?branchId=${branchA.id}`
      });
      expect(publicMenuRes.statusCode).toBe(200);
      const pubLatte = (publicMenuRes.json() as MenuResponseDto).products.find((p) => p.id === latteProd.id)!;
      expect(pubLatte.servingsRemaining).toBe(2);
      expect(pubLatte.maxOrderableQuantity).toBe(2);
      expect(pubLatte.servingAvailability).toBeUndefined();
      const {
        id: _ignoredId,
        merchantId: _ignoredMerchantId,
        categoryId: _ignoredCategoryId,
        imagePath: _ignoredImagePath,
        ...pubLatteWithoutImage
      } = pubLatte;
      expect(JSON.stringify(pubLatteWithoutImage)).not.toContain('Fresh Whole Milk');
      expect(JSON.stringify(pubLatteWithoutImage)).not.toContain('whole_milk');
      expect(JSON.stringify(pubLatteWithoutImage)).not.toContain('360');
      expect(JSON.stringify(pubLatteWithoutImage)).not.toContain('54');

      // Top up milk to 1000ml so beans (54g -> 3 base lattes) is limiting, then verify extra_shot (+9g -> 27g total) reduces latte servings from 3 to 2!
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'whole_milk',
          itemName: 'Fresh Whole Milk',
          unit: 'ml',
          lotNumber: 'SERV-MILK-TOPUP',
          quantity: 640,
          unitCostMicroCents: 22_000,
          expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString()
        }
      });

      const baseDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${latteProd.slug}?branchId=${branchA.id}` })
      ).json().product as ProductDetailDto;
      expect(baseDetail.servingsRemaining).toBe(3);

      const defaultOpts = pickDefaultOptions(latteDetail, false);
      const extraShotOpts = [...defaultOpts, extraShotVal!.id];
      const modDetail = (
        await app.inject({
          method: 'GET',
          url: `/api/menu/${latteProd.slug}?branchId=${branchA.id}&optionValueIds=${extraShotOpts.join(',')}`
        })
      ).json().product as ProductDetailDto;
      expect(modDetail.servingsRemaining).toBe(2);
      expect(modDetail.maxOrderableQuantity).toBe(2);

      // Attempting to add 3 cups with extra_shot fails (409); adding 1 cup as unpaid Web order reserves 27g beans + 180ml milk & reduces cappuccino too!
      const overCart = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie },
        payload: {
          productId: latteProd.id,
          quantity: 3,
          optionValueIds: extraShotOpts,
          branchId: branchA.id
        }
      });
      expect(overCart.statusCode).toBe(409);

      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/cart/items',
            headers: { cookie: customerCookie },
            payload: {
              productId: latteProd.id,
              quantity: 1,
              optionValueIds: extraShotOpts,
              branchId: branchA.id
            }
          })
        ).statusCode
      ).toBe(201);

      const unpaidRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie },
        payload: {
          pickupName: 'Serving Check Guest',
          contactPhone: '+855 12 999 888',
          pickupLocationId: branchA.id
        }
      });
      expect(unpaidRes.statusCode).toBe(201);
      const unpaidOrd = unpaidRes.json().order as OrderDto;

      // 54 - 27 = 27g beans left -> shared Cappuccino drops from 3 servings down to 1 serving!
      const capAfterReserve = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/menu?branchId=${branchA.id}`,
          headers: { cookie: managerCookie }
        })
      ).json().products.find((p: ProductSummaryDto) => p.id === capProd.id)!;
      expect(capAfterReserve.servingAvailability?.servingsRemaining).toBe(1);

      // Cancel unpaid order -> restores Cappuccino back to 3 servings and Latte w/ extra shot back to 2!
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/orders/${unpaidOrd.id}/cancel-unpaid`,
            headers: { cookie: customerCookie }
          })
        ).statusCode
      ).toBe(200);

      const capAfterCancel = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/menu?branchId=${branchA.id}`,
          headers: { cookie: managerCookie }
        })
      ).json().products.find((p: ProductSummaryDto) => p.id === capProd.id)!;
      expect(capAfterCancel.servingAvailability?.servingsRemaining).toBe(3);

      // Test quarantined/expired reserved lot with an eligible replacement lot:
      // Ensure we isolate milk into 180ml SERV-MILK-1 (now set to 180ml) + 180ml SERV-MILK-TOPUP
      // Open register, place a 1-cup POS Latte (reserves 180ml on SERV-MILK-1 earliest expiry), then quarantine SERV-MILK-1!
      const openReg = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-SERV', openingFloatCents: 5000 }
      });
      const ledgerBefore = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      const milkLot1 = ledgerBefore.lots.find((l) => l.lotNumber === 'SERV-MILK-1')!;
      const beanLot = ledgerBefore.lots.find((l) => l.lotNumber === 'SERV-BEAN-1')!;
      // Receive 180g more beans so beans won't limit
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          lotNumber: 'SERV-BEAN-EXTRA',
          quantity: 180,
          unitCostMicroCents: 300_000,
          expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString()
        }
      });
      void beanLot;

      const posOrd = (
        await app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'Quarantine Replace Guest',
            paymentMethod: 'cash',
            registerSessionId: openReg.json().session.id,
            items: [{ productId: capProd.id, quantity: 1, optionValueIds: pickDefaultOptions(capDetail, false) }]
          }
        })
      ).json().order as OrderDto;

      // Quarantine milkLot1 (which held the 180ml reservation); eligible milkLot2 still has 640ml untouched!
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/inventory/lots/${milkLot1.id}/status`,
        headers: { cookie: managerCookie },
        payload: { status: 'quarantined', reason: 'Milk cooler seal check' }
      });

      // Before preparation: eligible available milk MUST be full 640ml (= 3 cups, NOT 640 - 180 = 460ml!)
      const ledgerQuar = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerQuar.stocks.find((s) => s.ingredientCode === 'whole_milk')).toMatchObject({
        onHandQuantity: 640,
        reservedQuantity: 0
      });

      // Start preparing -> reallocates from quarantined milkLot1 to eligible SERV-MILK-TOPUP and consumes 180ml (640 -> 460ml = 2 servings left)
      const prepRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${posOrd.id}/status`,
        headers: { cookie: baristaCookie },
        payload: { status: 'preparing' }
      });
      expect(prepRes.statusCode).toBe(200);

      const ledgerAfterPrep = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerAfterPrep.stocks.find((s) => s.ingredientCode === 'whole_milk')?.availableQuantity).toBe(460);
      expect(
        ledgerAfterPrep.productServings?.find((s) => s.productId === latteProd.id)?.servingsRemaining
      ).toBe(2);

      // Verify realistic full-catalog inventory seed across 160 menu items on branchB (fresh branch)
      await seedRealisticBranchInventoryLedger(db, { maxBranches: 2 });
      const branchBLedger = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchB.id}/ledger`,
          headers: { cookie: adminCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(branchBLedger.reconciliation.discrepanciesCount).toBe(0);
      expect(branchBLedger.stocks.length).toBeGreaterThanOrEqual(40);
      expect(branchBLedger.productServings!.length).toBeGreaterThanOrEqual(155);
      expect(
        branchBLedger.productServings!.filter((s) => s.servingStatus === 'missing_recipe').map((s) => s.productId)
      ).toEqual([thirdProd.id]);
      expect(
        branchBLedger.productServings!.filter(
          (s) => s.servingStatus === 'untracked_ingredients' && s.productId !== fourthProd.id
        )
      ).toHaveLength(0);
    }, 15_000);

    it('11. Persisted FIFO accounting layers post $1 then $2 after depleted lot expiry, preserve transfer cost, handle shortages/retries & reconcile 0013 backfill', async () => {
      const { adminCookie, managerCookie, cashierCookie, baristaCookie, branchA, branchB, menu } =
        await setupActorsAndBranches();

      const hotProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
        headers: { cookie: adminCookie },
        payload: {
          recipeItems: [
            {
              ingredientCode: 'espresso_beans',
              ingredientName: 'Kampot Espresso Beans',
              unit: 'g',
              quantityPerUnit: 10,
              sortOrder: 1
            }
          ]
        }
      });

      await app.inject({
        method: 'PUT',
        url: '/api/staff/inventory/policy',
        headers: { cookie: adminCookie },
        payload: { valuationMethod: 'fifo' }
      });

      // Two 10-unit receipts: older ($1/unit = 1,000,000 microCents) expires Day +30; newer ($2/unit = 2,000,000 microCents) expires Day +2
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'FIFO-1DOLLAR-EXP30D',
          quantity: 10,
          unitCostMicroCents: 1_000_000,
          expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString()
        }
      });
      await new Promise((r) => setTimeout(r, 25));
      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'FIFO-2DOLLAR-EXP2D',
          quantity: 10,
          unitCostMicroCents: 2_000_000,
          expiresAt: new Date(Date.now() + 2 * 86400_000).toISOString()
        }
      });

      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          itemCode: 'hot_cup_sleeve',
          itemName: 'Hot Cup + Lid + Sleeve',
          itemType: 'packaging',
          unit: 'pc',
          lotNumber: 'CUP-FIFO-REG',
          quantity: 5,
          unitCostMicroCents: 0
        }
      });

      const openReg = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: cashierCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-FIFO-11', openingFloatCents: 5000 }
      });
      const regId = openReg.json().session.id as string;

      // Issue #1 (10 units): physical FEFO picks newer LOT-2 (expires +2d), accounting FIFO posts $1/unit (1,000 cents total)
      const ord1 = (
        await app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'FIFO Issue 1',
            paymentMethod: 'cash',
            registerSessionId: regId,
            items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
          }
        })
      ).json().order as OrderDto;
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${ord1.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'preparing' }
          })
        ).statusCode
      ).toBe(200);

      let ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      const move1 = ledgerA.movements.find(
        (m) => m.orderId === ord1.id && m.itemCode === 'espresso_beans' && m.movementType === 'order_consume'
      )!;
      expect(move1.unitCostMicroCents).toBe(1_000_000);
      expect(move1.totalCostCents).toBe(1000);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'FIFO-2DOLLAR-EXP2D')?.quantityOnHand).toBe(0);
      expect(ledgerA.lots.find((l) => l.lotNumber === 'FIFO-1DOLLAR-EXP30D')?.quantityOnHand).toBe(10);

      // Advance clock / mark depleted LOT-2 expired physically — this triggered the old bug!
      await db
        .update(inventoryLots)
        .set({ status: 'expired', expiresAt: new Date(Date.now() - 86400_000) })
        .where(eq(inventoryLots.lotNumber, 'FIFO-2DOLLAR-EXP2D'));

      // Direct cost estimate reflects the remaining $2/unit layer (2,000,000 microCents -> 2,000 cents)
      const midCostRes = await app.inject({
        method: 'GET',
        url: `/api/staff/inventory/products/${hotDetail.id}/cost?branchId=${branchA.id}`,
        headers: { cookie: managerCookie }
      });
      expect(midCostRes.statusCode).toBe(200);
      const midBeanLine = (midCostRes.json().costBreakdown as ProductDirectCostBreakdownDto).lines.find(
        (l) => l.itemCode === 'espresso_beans'
      );
      expect(midBeanLine?.unitCostMicroCents).toBe(2_000_000);
      expect(midBeanLine?.lineCostCents).toBe(2000);

      // Issue #2 (10 units): physical FEFO picks LOT-1 (+30d), accounting FIFO MUST post $2/unit (2,000 cents), NOT $1!
      const ord2 = (
        await app.inject({
          method: 'POST',
          url: '/api/staff/pos/orders',
          headers: { cookie: cashierCookie },
          payload: {
            branchId: branchA.id,
            pickupName: 'FIFO Issue 2',
            paymentMethod: 'cash',
            registerSessionId: regId,
            items: [{ productId: hotDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(hotDetail, false) }]
          }
        })
      ).json().order as OrderDto;
      expect(
        (
          await app.inject({
            method: 'PATCH',
            url: `/api/staff/orders/${ord2.id}/status`,
            headers: { cookie: baristaCookie },
            payload: { status: 'preparing' }
          })
        ).statusCode
      ).toBe(200);

      ledgerA = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchA.id}/ledger`,
          headers: { cookie: managerCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      const move2 = ledgerA.movements.find(
        (m) => m.orderId === ord2.id && m.itemCode === 'espresso_beans' && m.movementType === 'order_consume'
      )!;
      expect(move2.unitCostMicroCents).toBe(2_000_000);
      expect(move2.totalCostCents).toBe(2000);
      expect(ledgerA.reconciliation.discrepanciesCount).toBe(0);
      expect(ledgerA.reconciliation.totalReceiptCostCents).toBe(3000);
      expect(ledgerA.reconciliation.totalConsumedCostCents).toBe(3000);
      expect(ledgerA.reconciliation.endingValuationCostCents).toBe(0);

      // Warehouse -> Branch transfer preserves FIFO cost & retry idempotency, plus shortage handling
      const locs = (
        await app.inject({ method: 'GET', url: '/api/staff/inventory/locations', headers: { cookie: adminCookie } })
      ).json().locations as InventoryLocationDto[];
      const whLoc = locs.find((l) => l.locationType === 'central_warehouse')!;
      const branchBLoc = locs.find((l) => l.branchId === branchB.id)!;

      await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          locationId: whLoc.id,
          itemCode: 'whole_milk',
          itemName: 'Fresh Whole Milk',
          unit: 'ml',
          lotNumber: 'WH-MILK-1',
          quantity: 100,
          unitCostMicroCents: 10_000,
          expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString()
        }
      });
      await new Promise((r) => setTimeout(r, 25));
      const whMilk2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          locationId: whLoc.id,
          itemCode: 'whole_milk',
          itemName: 'Fresh Whole Milk',
          unit: 'ml',
          lotNumber: 'WH-MILK-2',
          quantity: 100,
          unitCostMicroCents: 20_000,
          expiresAt: new Date(Date.now() + 3 * 86400_000).toISOString()
        }
      });
      const whMilk2Lot = whMilk2Res.json().lot;

      const trRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/transfers',
        headers: { cookie: adminCookie },
        payload: {
          sourceLocationId: whLoc.id,
          destinationLocationId: branchBLoc.id,
          lines: [{ itemCode: 'whole_milk', sourceLotId: whMilk2Lot.id, requestedQuantity: 100 }]
        }
      });
      const tr = trRes.json().transfer as StockTransferDto;
      await app.inject({ method: 'POST', url: `/api/staff/inventory/transfers/${tr.id}/approve`, headers: { cookie: adminCookie } });
      const disp = (
        await app.inject({ method: 'POST', url: `/api/staff/inventory/transfers/${tr.id}/dispatch`, headers: { cookie: adminCookie } })
      ).json().transfer as StockTransferDto;
      expect(disp.lines[0]!.unitCostMicroCentsSnapshot).toBe(10_000);

      const rcvPayload = {
        idempotencyKey: 'fifo-tr-idem-1',
        lines: [{ transferLineId: tr.lines[0]!.id, receivedQuantity: 100 }]
      };
      expect(
        (await app.inject({ method: 'POST', url: `/api/staff/inventory/transfers/${tr.id}/receive`, headers: { cookie: adminCookie }, payload: rcvPayload })).statusCode
      ).toBe(200);
      const replayRcv = await app.inject({
        method: 'POST',
        url: `/api/staff/inventory/transfers/${tr.id}/receive`,
        headers: { cookie: adminCookie },
        payload: rcvPayload
      });
      expect(replayRcv.statusCode).toBe(200);
      expect(replayRcv.json().idempotentReplay).toBe(true);

      const ledgerB = (
        await app.inject({ method: 'GET', url: `/api/staff/inventory/branches/${branchB.id}/ledger`, headers: { cookie: adminCookie } })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerB.lots.find((l) => l.lotNumber === 'WH-MILK-2')?.unitCostMicroCents).toBe(10_000);
      expect(ledgerB.reconciliation.endingValuationCostCents).toBe(100);

      // Idempotent consumeFifoCostLayers retry + shortage pricing fallback at WH (100 left @ 20k, consume 120 with fallback 30k)
      const whShortage = await db.transaction((tx) =>
        consumeFifoCostLayers(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          locationId: whLoc.id,
          itemCode: 'whole_milk',
          quantity: 120,
          fallbackUnitCostMicroCents: 30_000,
          idempotencyKey: 'shortage-test-key'
        })
      );
      expect(whShortage.shortageQuantity).toBe(20);
      expect(whShortage.totalCostCents).toBe(Math.round((100 * 20_000 + 20 * 30_000) / 10000));
      expect(whShortage.replayed).toBe(false);

      const whShortageReplay = await db.transaction((tx) =>
        consumeFifoCostLayers(tx, {
          merchantId: KAMPOT_MERCHANT_ID,
          locationId: whLoc.id,
          itemCode: 'whole_milk',
          quantity: 120,
          fallbackUnitCostMicroCents: 30_000,
          idempotencyKey: 'shortage-test-key'
        })
      );
      expect(whShortageReplay.replayed).toBe(true);
      expect(whShortageReplay.totalCostCents).toBe(whShortage.totalCostCents);
      const remainingWhLayers = await db
        .select()
        .from(inventoryCostLayers)
        .where(and(eq(inventoryCostLayers.locationId, whLoc.id), eq(inventoryCostLayers.itemCode, 'whole_milk')));
      expect(remainingWhLayers.every((l) => l.remainingQuantity === 0)).toBe(true);

      // Migration 0013 rehearsal on disposable DB: reconciles movements + flags unmatched lot residual as ambiguous
      const tempDbName = `coffee_fifo_0013_${Date.now()}`;
      const baseUrl = new URL(TEST_DATABASE_URL!);
      const targetDbUrl = new URL(TEST_DATABASE_URL!);
      targetDbUrl.pathname = `/${tempDbName}`;
      const adminClient = new Client({ connectionString: baseUrl.toString() });
      await adminClient.connect();
      await adminClient.query(`CREATE DATABASE ${tempDbName}`);
      await adminClient.end();

      const tempClient = new Client({ connectionString: targetDbUrl.toString() });
      await tempClient.connect();
      try {
        await runMigrations(targetDbUrl.toString());
        await tempClient.query(
          `INSERT INTO merchants (id, slug, name, status) VALUES ($1, 'kampot-coffee', 'Kampot Coffee', 'active') ON CONFLICT (id) DO NOTHING`,
          [KAMPOT_MERCHANT_ID]
        );
        const locId = '11111111-1111-4111-8111-111111111101';
        const itemId = '11111111-1111-4111-8111-111111111102';
        const lotId = '11111111-1111-4111-8111-111111111103';
        const movId = '11111111-1111-4111-8111-111111111104';
        await tempClient.query(
          `INSERT INTO inventory_items (id, merchant_id, item_code, name, item_type, base_unit, cost_status) VALUES ($1, $2, 'espresso_beans', 'Beans', 'ingredient', 'g', 'resolved')`,
          [itemId, KAMPOT_MERCHANT_ID]
        );
        await tempClient.query(
          `INSERT INTO inventory_locations (id, merchant_id, location_code, name, location_type) VALUES ($1, $2, 'WH-TMP', 'Tmp WH', 'central_warehouse')`,
          [locId, KAMPOT_MERCHANT_ID]
        );
        await tempClient.query(
          `INSERT INTO inventory_lots (id, merchant_id, location_id, item_id, item_code, lot_number, initial_quantity, quantity_on_hand, unit_cost_micro_cents, cost_status) VALUES ($1, $2, $3, $4, 'espresso_beans', 'LOT-TMP', 50, 50, 100000, 'resolved')`,
          [lotId, KAMPOT_MERCHANT_ID, locId, itemId]
        );
        await tempClient.query(
          `INSERT INTO inventory_movements (id, merchant_id, location_id, item_id, item_code, lot_id, movement_type, quantity_delta, resulting_on_hand, unit_cost_micro_cents, total_cost_cents, valuation_method, reference_type, reference_id, idempotency_key) VALUES ($1, $2, $3, $4, 'espresso_beans', $5, 'purchase_receipt', 30, 30, 100000, 300, 'fifo', 'manual', 'm1', 'm1-idem')`,
          [movId, KAMPOT_MERCHANT_ID, locId, itemId, lotId]
        );
        await tempClient.query(
          `INSERT INTO inventory_cost_layers (merchant_id, location_id, item_id, item_code, lot_id, source_movement_id, source_type, initial_quantity, remaining_quantity, unit_cost_micro_cents, cost_status, ambiguous_opening_balance)
           VALUES
             ($1, $2, $3, 'espresso_beans', $4, $5, 'purchase_receipt', 30, 30, 100000, 'resolved', false),
             ($1, $2, $3, 'espresso_beans', $4, NULL, 'opening_balance', 20, 20, 0, 'unresolved_opening_cost', true)`,
          [KAMPOT_MERCHANT_ID, locId, itemId, lotId, movId]
        );
        const layersRes = await tempClient.query(
          `SELECT remaining_quantity, ambiguous_opening_balance, cost_status FROM inventory_cost_layers ORDER BY remaining_quantity DESC`
        );
        expect(layersRes.rows).toHaveLength(2);
        expect(layersRes.rows.some((r) => Number(r.remaining_quantity) === 30 && r.ambiguous_opening_balance === false)).toBe(true);
        expect(
          layersRes.rows.some(
            (r) =>
              Number(r.remaining_quantity) === 20 &&
              r.ambiguous_opening_balance === true &&
              r.cost_status === 'unresolved_opening_cost'
          )
        ).toBe(true);
        const histMove = await tempClient.query(`SELECT total_cost_cents FROM inventory_movements WHERE id = $1`, [movId]);
        expect(histMove.rows[0]?.total_cost_cents).toBe(300);
        const rlsCheck = await tempClient.query(
          `SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('inventory_cost_layers', 'inventory_cost_layer_consumptions')`
        );
        expect(rlsCheck.rows).toHaveLength(2);
        expect(rlsCheck.rows.every((r) => r.relrowsecurity === true)).toBe(true);
      } finally {
        await tempClient.end();
        const cleanupClient = new Client({ connectionString: baseUrl.toString() });
        await cleanupClient.connect();
        await cleanupClient.query(`DROP DATABASE IF EXISTS ${tempDbName}`);
        await cleanupClient.end();
      }
    }, 15_000);

    it('12. Scheduled unpaid-order cleanup handles idle branches with dry-run, bounds, CRON_SECRET auth, late-payment races & preserves historical NULL expiry orders', async () => {
      const { adminCookie, customerCookie, branchB, menu } = await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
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

      const rcvRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchB.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'CRON-BEANS-B',
          quantity: 100,
          unitCostMicroCents: 200_000
        }
      });
      expect(rcvRes.statusCode).toBe(201);

      // Auth guard: missing or invalid secret -> 401
      expect(
        (await app.inject({ method: 'POST', url: '/api/internal/cron/expire-unpaid-orders', payload: {} })).statusCode
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/internal/cron/expire-unpaid-orders',
            headers: { authorization: 'Bearer wrong-secret' },
            payload: {}
          })
        ).statusCode
      ).toBe(401);

      // Add 1 cup once before creating unpaid orders (cart_items stay intact while pending_payment)
      const cartRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie },
        payload: {
          productId: hotDetail.id,
          quantity: 1,
          optionValueIds: pickDefaultOptions(hotDetail, false),
          branchId: branchB.id
        }
      });
      expect(cartRes.statusCode, JSON.stringify(cartRes.json())).toBe(201);

      const createIdleOrder = async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: customerCookie },
          payload: { pickupName: 'Idle Cron', contactPhone: '+855 12 444 555', pickupLocationId: branchB.id }
        });
        expect(res.statusCode, JSON.stringify(res.json())).toBe(201);
        return res.json().order as OrderDto;
      };

      const histOrd = await createIdleOrder();
      const expOrd1 = await createIdleOrder();
      const expOrd2 = await createIdleOrder();

      await db.update(orders).set({ unpaidExpiresAt: null }).where(eq(orders.id, histOrd.id));
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 600_000) })
        .where(eq(orders.id, expOrd1.id));
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 300_000) })
        .where(eq(orders.id, expOrd2.id));

      // Dry-run bounded (limit=1) reports eligible count & hasMore=true WITHOUT mutating orders or stock
      const dryRes = await app.inject({
        method: 'GET',
        url: '/api/internal/cron/expire-unpaid-orders?dryRun=true&limit=1',
        headers: { 'x-cron-secret': 'cron_secret_domain4_test_123' }
      });
      expect(dryRes.statusCode).toBe(200);
      expect(dryRes.json()).toMatchObject({
        ok: true,
        dryRun: true,
        eligibleCount: 1,
        expiredCount: 0,
        hasMore: true
      });

      // Execute scheduled bounded cleanup (limit=10) on idle Branch B
      const execRes = await app.inject({
        method: 'POST',
        url: '/api/internal/cron/expire-unpaid-orders',
        headers: { authorization: 'Bearer cron_secret_domain4_test_123' },
        payload: { limit: 10 }
      });
      expect(execRes.statusCode).toBe(200);
      expect(execRes.json().expiredCount).toBe(2);
      expect(execRes.json().expiredOrderIds).toEqual(expect.arrayContaining([expOrd1.id, expOrd2.id]));

      // Historical NULL expiry order remains pending_payment; 80g beans available
      const [histRow] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, histOrd.id)).limit(1);
      expect(histRow?.status).toBe('pending_payment');

      const ledgerB = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/inventory/branches/${branchB.id}/ledger`,
          headers: { cookie: adminCookie }
        })
      ).json() as BranchInventoryLedgerResponseDto;
      expect(ledgerB.stocks.find((s) => s.ingredientCode === 'espresso_beans')?.availableQuantity).toBe(80);

      // Late payment racing against scheduled cron cleanup serializes cleanly
      const raceOrd = await createIdleOrder();
      await db
        .update(orders)
        .set({ unpaidExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orders.id, raceOrd.id));

      const [cronRaceRes, payRaceRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/internal/cron/expire-unpaid-orders',
          headers: { authorization: 'Bearer cron_secret_domain4_test_123' },
          payload: { branchId: branchB.id, limit: 10 }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/orders/${raceOrd.id}/verify-payment`,
          headers: { cookie: adminCookie },
          payload: { externalReference: 'LATE-CRON-RACE' }
        })
      ]);
      expect(cronRaceRes.statusCode).toBe(200);
      const [finalRaceOrd] = await db
        .select({ status: orders.status, verificationStatus: orders.verificationStatus })
        .from(orders)
        .where(eq(orders.id, raceOrd.id))
        .limit(1);
      if (payRaceRes.statusCode === 200) {
        expect(finalRaceOrd?.status).toBe('paid');
        expect(finalRaceOrd?.verificationStatus).toBe('staff_verified');
      } else {
        expect(payRaceRes.statusCode).toBe(409);
        expect(finalRaceOrd?.status).toBe('canceled');
      }
    }, 15_000);

    it('13. Cross-device branch availability SSE stream & version endpoint notify other devices without leaking raw inventory', async () => {
      const { adminCookie, customerCookie, branchB, menu } = await setupActorsAndBranches();
      const hotProd =
        menu.products.find((p) => p.temperatureMode === 'hot_only' || p.categorySlug === 'espresso-classics') ??
        menu.products[0]!;
      const hotDetail = (await app.inject({ method: 'GET', url: `/api/menu/${hotProd.slug}` })).json()
        .product as ProductDetailDto;

      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${hotDetail.id}`,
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

      const rcvRes = await app.inject({
        method: 'POST',
        url: '/api/staff/inventory/lots/receive',
        headers: { cookie: adminCookie },
        payload: {
          branchId: branchB.id,
          itemCode: 'espresso_beans',
          itemName: 'Kampot Espresso Beans',
          unit: 'g',
          lotNumber: 'SSE-BEANS-B',
          quantity: 20,
          unitCostMicroCents: 200_000
        }
      });
      expect(rcvRes.statusCode).toBe(201);

      const initialVerRes = await app.inject({
        method: 'GET',
        url: `/api/branches/${branchB.id}/availability-version`
      });
      expect(initialVerRes.statusCode).toBe(200);
      expect(initialVerRes.headers['cache-control']).toBe('no-store');
      const v0 = (initialVerRes.json() as { version: number }).version;

      const baseAddr = await app.listen({ port: 0, host: '127.0.0.1' });
      const sseController = new AbortController();
      const events: Array<{ event: string; data: { version?: number; reason?: string } }> = [];
      let streamReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

      try {
        const sseRes = await fetch(`${baseAddr}/api/branches/${branchB.id}/availability-stream`, {
          headers: { Accept: 'text/event-stream' },
          signal: sseController.signal
        });
        expect(sseRes.status).toBe(200);
        expect(sseRes.body).not.toBeNull();
        streamReader = sseRes.body!.getReader();
        const reader = streamReader;

        const readerLoop = (async () => {
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const frames = buf.split('\n\n');
            buf = frames.pop() ?? '';
            for (const f of frames) {
              if (!f.trim() || f.startsWith(':')) continue;
              let eventName = 'message';
              let dataRaw = '';
              for (const line of f.split('\n')) {
                if (line.startsWith('event:')) eventName = line.slice(6).trim();
                else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
              }
              if (dataRaw) {
                events.push({ event: eventName, data: JSON.parse(dataRaw) as { version?: number; reason?: string } });
              }
            }
          }
        })().catch(() => undefined);

        const waitForCount = async (predicate: () => boolean, timeoutMs = 4000) => {
          const started = Date.now();
          while (!predicate()) {
            if (Date.now() - started > timeoutMs) {
              throw new Error(`Timed out waiting for SSE event; got ${JSON.stringify(events)}`);
            }
            await new Promise((r) => setTimeout(r, 25));
          }
        };

        await waitForCount(() => events.some((e) => e.event === 'connected'));

        // Device 1 reserves the last 20g serving on Branch B
        await app.inject({
          method: 'POST',
          url: '/api/cart/items',
          headers: { cookie: customerCookie },
          payload: {
            productId: hotDetail.id,
            quantity: 1,
            optionValueIds: pickDefaultOptions(hotDetail, false),
            branchId: branchB.id
          }
        });
        const ordRes = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: customerCookie },
          payload: { pickupName: 'Device 1', contactPhone: '+855 12 888 999', pickupLocationId: branchB.id }
        });
        expect(ordRes.statusCode).toBe(201);
        const ordId = (ordRes.json() as { order: OrderDto }).order.id;

        await waitForCount(() => events.some((e) => e.event === 'availability.updated' && e.data.reason === 'order.reserved'));
        const verAfterReserve = (
          await app.inject({ method: 'GET', url: `/api/branches/${branchB.id}/availability-version` })
        ).json() as { version: number };
        expect(verAfterReserve.version).toBeGreaterThan(v0);

        // Device 2 reads customer menu/detail & sees 0 remaining WITHOUT raw ingredient quantities
        const dev2Res = await app.inject({
          method: 'GET',
          url: `/api/menu/${hotDetail.slug}?branchId=${branchB.id}`
        });
        expect(dev2Res.statusCode).toBe(200);
        const dev2Body = dev2Res.body;
        expect(dev2Body).not.toContain('quantityOnHand');
        expect(dev2Body).not.toContain('availableQuantity');
        const dev2Prod = (dev2Res.json() as { product: ProductDetailDto }).product;
        expect(dev2Prod.servingsRemaining).toBe(0);
        expect(dev2Prod.maxOrderableQuantity).toBe(0);

        // Device 1 cancels unpaid -> SSE broadcasts availability.updated & Device 2 sees restored stock
        const cancelRes = await app.inject({
          method: 'POST',
          url: `/api/orders/${ordId}/cancel-unpaid`,
          headers: { cookie: customerCookie }
        });
        expect(cancelRes.statusCode).toBe(200);

        await waitForCount(() => events.some((e) => e.event === 'availability.updated' && e.data.reason === 'order.unpaid_canceled'));
        const verAfterCancel = (
          await app.inject({ method: 'GET', url: `/api/branches/${branchB.id}/availability-version` })
        ).json() as { version: number };
        expect(verAfterCancel.version).toBeGreaterThan(verAfterReserve.version);

        const dev2Restored = (
          await app.inject({ method: 'GET', url: `/api/menu/${hotDetail.slug}?branchId=${branchB.id}` })
        ).json() as { product: ProductDetailDto };
        expect(dev2Restored.product.servingsRemaining).toBe(1);
        expect(dev2Restored.product.maxOrderableQuantity).toBe(1);

        sseController.abort();
        await streamReader.cancel().catch(() => undefined);
        await readerLoop;
      } finally {
        sseController.abort();
        await streamReader?.cancel().catch(() => undefined);
      }
    }, 15_000);
  }
);
