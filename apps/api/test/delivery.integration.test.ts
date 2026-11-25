import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import type Stripe from 'stripe';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import {
  merchantMemberships,
  merchantRoles,
  membershipBranchScopes
} from '../src/db/platformTenancySchema.js';
import { inventoryMovements } from '../src/db/inventoryProcurementSchema.js';
import { staffShifts } from '../src/db/staffOpsSchema.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  deliveryAssignments,
  deliveryHandoffCredentials,
  driverLatestLocations,
  merchantDeliveryDefaults
} from '../src/db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { customers, orders, pickupLocations, products } from '../src/db/schema.js';
import { seedDatabase, type SeedDatabaseOptions } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import {
  ingestOwnTracksLocation,
  purgeExpiredDriverLocations
} from '../src/modules/delivery/owntracksIngest.js';
import {
  isSafeTestDatabase as isSafeLoadDb,
  runDeliveryLoadRehearsal
} from '../src/scripts/rehearseDeliveryLoad.js';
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
      id: `pi_deliv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      clientSecret: 'secret_test',
      status: 'requires_payment_method',
      amount: input.amountCents,
      currency: input.currency
    };
  }
  async retrievePaymentIntent(id: string): Promise<StripePaymentIntentData> {
    return { id, clientSecret: null, status: 'succeeded', amount: 500, currency: 'USD' };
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
      id: `cutluy_deliv_${Date.now()}`,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/test',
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
      id: 'evt_deliv',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: { id: 'cutluy_deliv', status: 'succeeded', amount: '1.00', currency: 'USD', referenceId: null, metadata: null }
    };
  }
}

const noopNotifier: TelegramNotifier = {
  async notifyOrderStatus() {
    return { messageId: 9801 };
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

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

async function createCustomerGuestSession(app: FastifyInstance): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/guest',
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' }
  });
  expect([200, 201]).toContain(res.statusCode);
  return extractCookieHeader(res.headers['set-cookie']);
}

describe.skipIf(!isSafeTestDatabase(TEST_DATABASE_URL))(
  'Delivery & Logistics Integration Suite (Modules 27-29 on Disposable PostgreSQL)',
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
        STRIPE_SECRET_KEY: 'sk_test_delivery_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_delivery_integration',
        CUTLUY_API_KEY: 'cutluy_key_delivery_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_delivery_test',
        TELEGRAM_BOT_TOKEN: '123456:delivery_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDeliveryBot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_delivery_test',
        BETTER_AUTH_SECRET: 'test-delivery-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!',
        CRON_SECRET: 'delivery_test_cron_secret_123456'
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

    const DELIVERY_SMALL_FIXTURE: SeedDatabaseOptions = {
      maxBranches: 2,
      productSlugs: ['americano'],
      skipSeedImages: true,
      seedRealisticInventory: true,
      maxInventoryBranches: 2,
      inventoryItemCodes: [
        'espresso_beans',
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
      await seedDatabase(db, env, DELIVERY_SMALL_FIXTURE);
      // Isolate delivery fixture tests from the 55 pre-seeded active branches so tests control which branches serve delivery
      await db
        .update(branchDeliveryConfigs)
        .set({ deliveryEnabled: false })
        .where(eq(branchDeliveryConfigs.merchantId, KAMPOT_MERCHANT_ID));
      // Set 24h delivery hours in defaults so integration tests pass regardless of UTC/ICT clock hour
      await db
        .update(merchantDeliveryDefaults)
        .set({
          deliveryEnabledDefault: false,
          defaultHoursJson: { open: '00:00', close: '23:59', enabled: true },
          minOrderCents: 200,
          freeDeliveryThresholdCents: 2000
        })
        .where(eq(merchantDeliveryDefaults.merchantId, KAMPOT_MERCHANT_ID));
    }, 30_000);

    async function setupBranchAndDriver(params: {
      adminCookie: string;
      branchId: string;
      driverEmail: string;
      driverName: string;
      dispatcherEmail?: string;
    }) {
      const staffPass = 'DriverPass#2026!';
      const [driverRole] = await db
        .select({ id: merchantRoles.id })
        .from(merchantRoles)
        .where(
          and(
            eq(merchantRoles.merchantId, KAMPOT_MERCHANT_ID),
            eq(merchantRoles.roleKey, 'driver')
          )
        )
        .limit(1);
      expect(driverRole).toBeTruthy();

      const createDriverRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${driverRole!.id}/members`,
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          email: params.driverEmail,
          displayName: params.driverName,
          password: staffPass,
          branchScopeMode: 'selected_branches',
          branchIds: [params.branchId]
        }
      });
      expect([200, 201]).toContain(createDriverRes.statusCode);
      const driverMemberId = (createDriverRes.json() as { membershipId: string }).membershipId;

      // Enable branch delivery + 5km zone
      const cfgRes = await app.inject({
        method: 'PUT',
        url: `/api/staff/delivery/branches/${params.branchId}`,
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          deliveryEnabled: true,
          feeTypeOverride: 'distance_tiered',
          distanceTiersOverride: [
            { upToKm: 2, feeCents: 100 },
            { upToKm: 5, feeCents: 175 }
          ],
          minOrderCentsOverride: 200,
          freeDeliveryThresholdCentsOverride: 2500,
          hoursOverride: { open: '00:00', close: '23:59', enabled: true },
          markHandoffChecked: true
        }
      });
      expect(cfgRes.statusCode).toBe(200);

      const zoneRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/branches/${params.branchId}/zones`,
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          name: 'Central 5km',
          zoneType: 'radius_km',
          radiusKm: 5,
          priority: 1,
          isActive: true
        }
      });
      expect(zoneRes.statusCode).toBe(201);

      // Active published shift covering now
      const now = new Date();
      await db.insert(staffShifts).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: params.branchId,
        membershipId: driverMemberId,
        title: 'Delivery Shift',
        localShiftDate: now.toISOString().slice(0, 10),
        endLocalShiftDate: now.toISOString().slice(0, 10),
        isOvernight: false,
        startsAt: new Date(now.getTime() - 3600_000),
        endsAt: new Date(now.getTime() + 3600_000),
        status: 'published'
      });

      // Vehicle assigned to driver
      const vehRes = await app.inject({
        method: 'POST',
        url: '/api/staff/delivery/vehicles',
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          branchId: params.branchId,
          plateNumber: `PP-${Math.floor(1000 + Math.random() * 9000)}`,
          vehicleType: 'motorbike',
          makeModel: 'Honda Wave 110',
          status: 'active',
          assignedMembershipId: driverMemberId
        }
      });
      expect(vehRes.statusCode).toBe(201);

      // Valid compliance document
      const docRes = await app.inject({
        method: 'POST',
        url: '/api/staff/delivery/documents',
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          membershipId: driverMemberId,
          branchId: params.branchId,
          documentType: 'drivers_license',
          documentNumberMasked: 'DL-****-9911',
          expiresAt: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
          imageDataUrl: TINY_PNG_DATA_URL,
          verifyImmediately: true
        }
      });
      expect(docRes.statusCode).toBe(201);

      // Pair OwnTracks device
      const pairRes = await app.inject({
        method: 'POST',
        url: '/api/staff/delivery/devices/pair',
        headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
        payload: {
          membershipId: driverMemberId,
          deviceLabel: 'Driver Moto Phone',
          platform: 'android'
        }
      });
      expect(pairRes.statusCode).toBe(201);
      const paired = pairRes.json() as {
        device: { id: string; deviceCode: string };
        deviceSecret: string;
      };

      const driverCookie = await signInWeb(app, params.driverEmail, staffPass);

      // Complete safety check + set availability
      const safetyRes = await app.inject({
        method: 'POST',
        url: '/api/staff/driver/safety-checks',
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: {
          branchId: params.branchId,
          passed: true,
          checklist: { brakes: true, helmet: true, lights: true }
        }
      });
      expect(safetyRes.statusCode).toBe(201);

      const availRes = await app.inject({
        method: 'PATCH',
        url: '/api/staff/driver/availability',
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { availabilityStatus: 'available' }
      });
      expect(availRes.statusCode).toBe(200);

      let dispatcherCookie: string | null = null;
      if (params.dispatcherEmail) {
        const [dispatcherRole] = await db
          .select({ id: merchantRoles.id })
          .from(merchantRoles)
          .where(
            and(
              eq(merchantRoles.merchantId, KAMPOT_MERCHANT_ID),
              eq(merchantRoles.roleKey, 'dispatcher')
            )
          )
          .limit(1);
        expect(dispatcherRole).toBeTruthy();
        const createDispatcherRes = await app.inject({
          method: 'POST',
          url: `/api/staff/roles/${dispatcherRole!.id}/members`,
          headers: { cookie: params.adminCookie, origin: 'http://localhost:5173' },
          payload: {
            email: params.dispatcherEmail,
            displayName: 'Branch Dispatcher',
            password: staffPass,
            branchScopeMode: 'selected_branches',
            branchIds: [params.branchId]
          }
        });
        expect([200, 201]).toContain(createDispatcherRes.statusCode);
        dispatcherCookie = await signInWeb(app, params.dispatcherEmail, staffPass);
      }

      return { driverMemberId, driverCookie, dispatcherCookie, paired };
    }

    async function addSingleItemToCart(customerCookie: string, branchId: string) {
      const [prod] = await db
        .select()
        .from(products)
        .where(eq(products.slug, 'americano'))
        .limit(1);
      expect(prod).toBeTruthy();

      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/menu/${prod!.slug}?branchId=${branchId}`,
        headers: { cookie: customerCookie }
      });
      expect(detailRes.statusCode).toBe(200);
      const detail = detailRes.json() as {
        product: {
          id: string;
          optionGroups: Array<{
            isRequired: boolean;
            onlyWhenIced: boolean;
            defaultOptionValueId: string | null;
            values: Array<{ id: string }>;
          }>;
        };
      };
      const optIds = detail.product.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced)
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));

      const addRes = await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: {
          productId: detail.product.id,
          quantity: 1,
          optionValueIds: optIds,
          branchId
        }
      });
      expect([200, 201]).toContain(addRes.statusCode);
    }

    it('rehearses unified baseline delivery tables idempotently and preserves legacy pickup checkout & handoff', async () => {
      await runMigrations(TEST_DATABASE_URL!);
      const baselineSql = await fs.readFile(
        path.join(MIGRATIONS_DIR, '0000_unified_baseline.sql'),
        'utf8'
      );
      expect(baselineSql).toContain('delivery_assignments');
      expect(baselineSql).toContain('driver_latest_locations');
      const client = new Client({ connectionString: TEST_DATABASE_URL! });
      await client.connect();
      try {
        const tablesRes = await client.query<{ tablename: string }>(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('delivery_assignments', 'delivery_handoff_credentials', 'driver_latest_locations', 'branch_delivery_configs', 'branch_delivery_zones', 'merchant_delivery_defaults')`
        );
        expect(tablesRes.rows).toHaveLength(6);
      } finally {
        await client.end();
      }

      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;
      const customerCookie = await createCustomerGuestSession(app);
      await addSingleItemToCart(customerCookie, branchA.id);

      const orderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'Pickup Guest',
          contactPhone: '+85512345678',
          pickupLocationId: branchA.id
        }
      });
      expect(orderRes.statusCode).toBe(201);
      const created = (orderRes.json() as { order: { fulfillmentMode: string; deliveryFeeCents: number } }).order;
      expect(created.fulfillmentMode).toBe('pickup');
      expect(created.deliveryFeeCents).toBe(0);
    });

    it('runs full delivery lifecycle: quote -> staff-verified payment -> kitchen ready -> assign -> OwnTracks -> live map -> PIN handoff', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const branchB = branches.find((b) => b.id !== branchA.id)!;

      const { driverMemberId, driverCookie, dispatcherCookie, paired } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver1@kampot.local',
        driverName: 'Sokha Driver',
        dispatcherEmail: 'dispatcher1@kampot.local'
      });

      const customerCookie = await createCustomerGuestSession(app);
      await addSingleItemToCart(customerCookie, branchA.id);

      // 1) Pin-required check without coordinates
      const noPinQuote = await app.inject({
        method: 'POST',
        url: '/api/delivery/quote',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: { addressLine: 'Street 306, BKK1' }
      });
      expect(noPinQuote.statusCode).toBe(200);
      expect((noPinQuote.json() as { pinRequired: boolean }).pinRequired).toBe(true);

      // 2) Out-of-zone check
      const outZoneQuote = await app.inject({
        method: 'POST',
        url: '/api/delivery/quote',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: { latitude: 13.36, longitude: 103.85 } // Siem Reap
      });
      expect(outZoneQuote.statusCode).toBe(200);
      expect((outZoneQuote.json() as { eligible: boolean; reasonCode: string }).eligible).toBe(false);
      expect((outZoneQuote.json() as { reasonCode: string }).reasonCode).toBe('OUT_OF_DELIVERY_ZONE');

      // 3) Valid pin quote near BKK1 (~1km -> tier 100 cents)
      const destLat = branchA.latitude + 0.008;
      const destLng = branchA.longitude + 0.005;
      const quoteRes = await app.inject({
        method: 'POST',
        url: '/api/delivery/quote',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: {
          latitude: destLat,
          longitude: destLng,
          checkoutCurrency: 'KHR'
        }
      });
      expect(quoteRes.statusCode).toBe(200);
      const quote = quoteRes.json() as {
        eligible: boolean;
        branchId: string;
        deliveryFeeCents: number;
        totalCents: number;
        quoteHash: string;
        distanceBasis: string;
      };
      expect(quote.eligible).toBe(true);
      expect(quote.branchId).toBe(branchA.id);
      expect(quote.deliveryFeeCents).toBe(100);
      expect(quote.distanceBasis).toBe('straight_line_haversine');

      // 4) Stale quote mismatch -> 409 DELIVERY_QUOTE_CHANGED
      const driftRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'Dara Customer',
          contactPhone: '+85512999888',
          fulfillmentMode: 'delivery',
          checkoutCurrency: 'KHR',
          deliveryAddress: {
            label: 'Home',
            addressLine: 'House 28, St 306',
            landmark: 'Near Wat',
            deliveryInstructions: 'Call on arrival',
            latitude: destLat,
            longitude: destLng,
            saveAddress: true
          },
          expectedQuote: {
            branchId: quote.branchId,
            deliveryFeeCents: 999,
            totalCents: quote.totalCents + 899,
            quoteHash: 'stale_hash_value'
          }
        }
      });
      expect(driftRes.statusCode).toBe(409);
      expect((driftRes.json() as { error: { code: string } }).error.code).toBe('DELIVERY_QUOTE_CHANGED');

      // 5) Create order with valid quote
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: customerCookie, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'Dara Customer',
          contactPhone: '+85512999888',
          fulfillmentMode: 'delivery',
          checkoutCurrency: 'KHR',
          deliveryAddress: {
            label: 'Home',
            addressLine: 'House 28, St 306',
            landmark: 'Near Wat',
            deliveryInstructions: 'Call on arrival',
            latitude: destLat,
            longitude: destLng,
            saveAddress: true
          },
          expectedQuote: {
            branchId: quote.branchId,
            deliveryFeeCents: quote.deliveryFeeCents,
            totalCents: quote.totalCents,
            quoteHash: quote.quoteHash
          }
        }
      });
      expect(createRes.statusCode).toBe(201);
      const orderId = (createRes.json() as { order: { id: string } }).order.id;

      // 6) Unverified order cannot be dispatched yet
      const earlyAssign = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: driverMemberId }
      });
      expect(earlyAssign.statusCode).toBe(409);
      expect((earlyAssign.json() as { error: { code: string } }).error.code).toBe(
        'PAYMENT_VERIFICATION_REQUIRED'
      );

      // 7) Staff records & verifies real payment
      const verifyPayRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/record-manual-payment`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          method: 'external_khqr',
          externalReference: 'KHQR-DELIV-001'
        }
      });
      expect([200, 201]).toContain(verifyPayRes.statusCode);

      // 8) Kitchen marks preparing -> ready_for_pickup (issues delivery PIN)
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'preparing' }
      });
      const readyRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'ready_for_pickup' }
      });
      expect(readyRes.statusCode).toBe(200);

      // Counter pickup verify must be blocked for delivery orders
      const counterBlock = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/verify-pickup`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { code: '123456' }
      });
      expect(counterBlock.statusCode).toBe(409);

      // 9) Assign driver (and verify cross-branch dispatcher is blocked)
      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: driverMemberId }
      });
      expect(assignRes.statusCode).toBe(200);
      const assignmentId = (assignRes.json() as { assignment: { id: string } }).assignment.id;

      // 10) Driver collects & marks en_route
      const collectRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      expect(collectRes.statusCode).toBe(200);
      const enRouteRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      expect(enRouteRes.statusCode).toBe(200);

      // 11) OwnTracks HTTP mode ingest + anti-spoofing checks
      const basicAuth = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
      const nowSec = Math.floor(Date.now() / 1000);

      // Queued point from before assignment (1 hour ago) must be rejected
      const preAssignIngest = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: { _type: 'location', lat: branchA.latitude, lon: branchA.longitude, tst: nowSec - 3600, acc: 10 }
      });
      expect(preAssignIngest.statusCode).toBe(200);
      expect(preAssignIngest.headers['x-delivery-ingest-status']).toBe('stale_update_rejected');

      // Valid live location update (strictly after initial primary-tracking window second)
      const validIngest = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.003,
          lon: branchA.longitude + 0.002,
          tst: nowSec + 1,
          acc: 12,
          vel: 25,
          batt: 90
        }
      });
      expect(validIngest.statusCode).toBe(200);
      expect(validIngest.headers['x-delivery-ingest-status']).toBe('stored_latest_position');

      // Duplicate timestamp rejected
      const dupIngest = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.003,
          lon: branchA.longitude + 0.002,
          tst: nowSec + 1,
          acc: 12
        }
      });
      expect(dupIngest.headers['x-delivery-ingest-status']).toBe('duplicate_or_out_of_order_timestamp');

      // Implausible speed jump (>130 km/h in 10s) rejected
      const teleportIngest = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.5, // >50 km in 10s
          lon: branchA.longitude + 0.5,
          tst: nowSec + 10,
          acc: 12
        }
      });
      expect(teleportIngest.headers['x-delivery-ingest-status']).toBe('implausible_speed_jump');

      // 12) Customer sees live map; other customer gets 404 (IDOR protection)
      const trackRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/delivery-tracking`,
        headers: { cookie: customerCookie }
      });
      expect(trackRes.statusCode).toBe(200);
      const trackData = trackRes.json() as {
        trackingActive: boolean;
        freshnessState: string;
        driverLocation: { latitude: number; longitude: number } | null;
      };
      expect(trackData.trackingActive).toBe(true);
      expect(trackData.freshnessState).toBe('live');
      expect(trackData.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.003, 4);

      const otherCustomerCookie = await createCustomerGuestSession(app);
      const idorRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/delivery-tracking`,
        headers: { cookie: otherCustomerCookie }
      });
      expect(idorRes.statusCode).toBe(404);

      // 13) Customer retrieves single-use Delivery PIN; staff DTO masks it
      const custOrderRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: customerCookie }
      });
      const pinCode = (custOrderRes.json() as { order: { deliveryPinCode: string | null } }).order
        .deliveryPinCode!;
      expect(pinCode).toMatch(/^\d{6}$/);

      const staffDispatchRes = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/dispatch?branchId=${branchA.id}`,
        headers: { cookie: dispatcherCookie! }
      });
      const staffOrder = (staffDispatchRes.json() as { orders: Array<{ id: string; deliveryPinCode: string | null }> }).orders.find(
        (o) => o.id === orderId
      );
      expect(staffOrder?.deliveryPinCode).toBeNull();

      // 14) Driver arrives & completes handoff with PIN
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'arrived' }
      });
      const handoffRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode }
      });
      expect(handoffRes.statusCode).toBe(200);

      // Duplicate PIN submission fails with 409
      const dupHandoff = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode }
      });
      expect(dupHandoff.statusCode).toBe(409);

      // Customer tracking ends immediately upon delivery completion
      const postTrackRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/delivery-tracking`,
        headers: { cookie: customerCookie }
      });
      expect(postTrackRes.statusCode).toBe(200);
      expect((postTrackRes.json() as { trackingActive: boolean; driverLocation: unknown }).trackingActive).toBe(false);
      expect((postTrackRes.json() as { driverLocation: unknown }).driverLocation).toBeNull();

      // 15) Domain 7 delivery report & CSV export verify explicit fee & channel separation
      const repRes = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/delivery?branchId=${branchA.id}`,
        headers: { cookie: adminCookie }
      });
      expect(repRes.statusCode).toBe(200);
      const rep = (repRes.json() as { report: { summary: { deliveryOrdersCount: number; deliveredCount: number; verifiedDeliveryFeeRevenue: { usdCents: number } } } }).report;
      expect(rep.summary.deliveryOrdersCount).toBe(1);
      expect(rep.summary.deliveredCount).toBe(1);
      expect(rep.summary.verifiedDeliveryFeeRevenue.usdCents).toBe(100);

      const csvRes = await app.inject({
        method: 'GET',
        url: `/api/staff/reports/export.csv?reportType=delivery&branchId=${branchA.id}`,
        headers: { cookie: adminCookie }
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.body).toContain('Verified Delivery Fee Revenue (USD)');

      // Unused branchB readiness check
      const readinessRes = await app.inject({
        method: 'GET',
        url: '/api/staff/delivery/readiness',
        headers: { cookie: adminCookie }
      });
      expect(readinessRes.statusCode).toBe(200);
      const rows = (readinessRes.json() as { branches: Array<{ branchId: string; readyForActivation: boolean }> }).branches;
      expect(rows.find((r) => r.branchId === branchA.id)?.readyForActivation).toBe(true);
      expect(rows.find((r) => r.branchId === branchB.id)?.readyForActivation).toBe(false);
    });

    it('handles failed delivery -> redelivery -> return-to-branch with Domain 4 waste rules, simultaneous assignment race, and revoked OwnTracks device', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const { driverMemberId, driverCookie, dispatcherCookie, paired } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver2@kampot.local',
        driverName: 'Vanna Driver',
        dispatcherEmail: 'dispatcher2@kampot.local'
      });

      // Limit driver to 1 active job to test concurrent assignment race
      await app.inject({
        method: 'PUT',
        url: '/api/staff/delivery/driver-profiles',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { membershipId: driverMemberId, maxActiveJobs: 1, availabilityStatus: 'available' }
      });

      const createVerifiedDeliveryOrder = async (phone: string) => {
        const cust = await createCustomerGuestSession(app);
        await addSingleItemToCart(cust, branchA.id);
        const q = (
          await app.inject({
            method: 'POST',
            url: '/api/delivery/quote',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
          })
        ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
        const o = (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: {
              pickupName: 'Test Customer',
              contactPhone: phone,
              fulfillmentMode: 'delivery',
              deliveryAddress: {
                label: 'Office',
                addressLine: 'St 288',
                latitude: branchA.latitude + 0.004,
                longitude: branchA.longitude + 0.004
              },
              expectedQuote: {
                branchId: q.branchId,
                deliveryFeeCents: q.deliveryFeeCents,
                totalCents: q.totalCents,
                quoteHash: q.quoteHash
              }
            }
          })
        ).json() as { order: { id: string } };
        const recPayRes = await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${o.order.id}/record-manual-payment`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: {
            method: 'cash',
            externalReference: `CASH-${phone}`
          }
        });
        expect([200, 201]).toContain(recPayRes.statusCode);
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'preparing' }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'ready_for_pickup' }
        });
        return { orderId: o.order.id, custCookie: cust };
      };

      const order1 = await createVerifiedDeliveryOrder('+85511000001');
      const order2 = await createVerifiedDeliveryOrder('+85511000002');

      // Concurrent simultaneous assignment to same maxActiveJobs=1 driver: exactly 1 succeeds, 1 fails
      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${order1.orderId}/assign`,
          headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: driverMemberId }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${order2.orderId}/assign`,
          headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: driverMemberId }
        })
      ]);
      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([200, 409]);

      const winningOrderId = r1.statusCode === 200 ? order1.orderId : order2.orderId;
      const winningAssignmentId = (
        (r1.statusCode === 200 ? r1 : r2).json() as { assignment: { id: string } }
      ).assignment.id;

      // Revoke OwnTracks device -> subsequent ingest must fail with 401
      const revokeRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/devices/${paired.device.id}/revoke`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'Phone lost' }
      });
      expect(revokeRes.statusCode).toBe(200);

      const basicAuth = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
      const revokedIngest = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: { _type: 'location', lat: branchA.latitude, lon: branchA.longitude, tst: Math.floor(Date.now() / 1000) }
      });
      expect(revokedIngest.statusCode).toBe(401);

      // Driver collects, fails attempt -> redelivery -> returns to branch (waste rules + refund pending)
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${winningAssignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      const failRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${winningAssignmentId}/failed-attempt`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'Customer unreachable', scheduleRedelivery: true }
      });
      expect(failRes.statusCode).toBe(200);
      expect((failRes.json() as { assignment: { attemptNumber: number; status: string } }).assignment.attemptNumber).toBe(2);

      const returnRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${winningAssignmentId}/return`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { action: 'returned_to_branch', reason: 'Second attempt unreachable' }
      });
      expect(returnRes.statusCode).toBe(200);

      const [returnedOrder] = await db
        .select()
        .from(orders)
        .where(eq(orders.id, winningOrderId))
        .limit(1);
      expect(returnedOrder?.status).toBe('canceled');
      expect(returnedOrder?.exceptionStatus).toBe('refund_pending');

      const wasteMovements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.orderId, winningOrderId),
            eq(inventoryMovements.movementType, 'waste_already_consumed_log')
          )
        );
      expect(wasteMovements.length).toBeGreaterThan(0);

      // Driver expense submission + manager approval + private receipt access
      const expRes = await app.inject({
        method: 'POST',
        url: '/api/staff/driver/expenses',
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: {
          branchId: branchA.id,
          category: 'fuel',
          amountCents: 350,
          currency: 'USD',
          expenseDate: new Date().toISOString().slice(0, 10),
          description: 'Gasoline refill',
          receiptImageDataUrl: TINY_PNG_DATA_URL
        }
      });
      expect(expRes.statusCode).toBe(201);
      const expenseId = (expRes.json() as { expense: { id: string; receiptPrivateMediaId: string } }).expense.id;
      const receiptMediaId = (expRes.json() as { expense: { receiptPrivateMediaId: string } }).expense.receiptPrivateMediaId;

      const approveExp = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/expenses/${expenseId}/review`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          decision: 'approved',
          reviewNote: 'Verified fuel receipt',
          externalPayoutReference: 'PAYOUT-EXT-2026-01'
        }
      });
      expect(approveExp.statusCode).toBe(200);
      expect((approveExp.json() as { expense: { status: string } }).expense.status).toBe('approved');

      const privMediaRes = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/private-media/${receiptMediaId}`,
        headers: { cookie: adminCookie }
      });
      expect(privMediaRes.statusCode).toBe(200);
      expect(privMediaRes.headers['cache-control']).toBe('private, no-store');
    });

    it('keeps active driver jobs visible when 45+ newer orders exist across the business (Audit #1)', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;
      const branchB = branches[1]!;

      const { driverMemberId, driverCookie, dispatcherCookie } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.backlog@kampot.local',
        driverName: 'Backlog Driver',
        dispatcherEmail: 'dispatcher.backlog@kampot.local'
      });

      // Create customer + verified delivery order
      const cust = await createCustomerGuestSession(app);
      await addSingleItemToCart(cust, branchA.id);
      const quote = (
        await app.inject({
          method: 'POST',
          url: '/api/delivery/quote',
          headers: { cookie: cust, origin: 'http://localhost:5173' },
          payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
        })
      ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
      const orderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: cust, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'Older Active Customer',
          contactPhone: '+85512000111',
          fulfillmentMode: 'delivery',
          deliveryAddress: {
            label: 'Office',
            addressLine: 'St 240, Phnom Penh',
            latitude: branchA.latitude + 0.004,
            longitude: branchA.longitude + 0.004
          },
          expectedQuote: {
            branchId: quote.branchId,
            deliveryFeeCents: quote.deliveryFeeCents,
            totalCents: quote.totalCents,
            quoteHash: quote.quoteHash
          }
        }
      });
      expect(orderRes.statusCode).toBe(201);
      const olderOrderId = (orderRes.json() as { order: { id: string; orderNumber: string } }).order.id;

      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${olderOrderId}/record-manual-payment`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { method: 'cash', externalReference: 'CASH-BACKLOG-01' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${olderOrderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'preparing' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${olderOrderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'ready_for_pickup' }
      });

      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${olderOrderId}/assign`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: driverMemberId }
      });
      expect(assignRes.statusCode).toBe(200);
      const assignmentId = (assignRes.json() as { assignment: { id: string } }).assignment.id;

      // Insert 45 newer orders across another branch so olderOrderId is outside latest 40
      const cust2 = await createCustomerGuestSession(app);
      const baseTime = Date.now() + 10_000;
      const newerOrders = Array.from({ length: 45 }, (_, idx) => ({
        merchantId: KAMPOT_MERCHANT_ID,
        orderNumber: `KC-NEWER-${8000 + idx}`,
        customerId: undefined as string | undefined,
        sourcePlatform: 'web' as const,
        pickupName: `Newer Order ${idx}`,
        pickupLocationId: branchB.id,
        pickupLocationNameSnapshot: branchB.name,
        pickupLocationAddressSnapshot: branchB.address,
        status: 'ready_for_pickup' as const,
        subtotalCents: 400,
        totalCents: 400,
        fulfillmentMode: 'pickup' as const,
        createdAt: new Date(baseTime + idx * 1000),
        updatedAt: new Date(baseTime + idx * 1000)
      }));
      // Resolve customerId from cust2 session via DB
      const [anyCust] = await db.execute<{ id: string }>(sql`SELECT id FROM customers ORDER BY created_at DESC LIMIT 1`).then((r) => r.rows);
      expect(anyCust?.id).toBeTruthy();
      expect(cust2).toBeTruthy();
      await db.insert(orders).values(newerOrders.map((o) => ({ ...o, customerId: anyCust!.id })));

      const meRes = await app.inject({
        method: 'GET',
        url: '/api/staff/driver/me',
        headers: { cookie: driverCookie }
      });
      expect(meRes.statusCode).toBe(200);
      const jobs = (meRes.json() as { jobs: Array<{ assignment: { id: string }; order: { id: string } | null }> }).jobs;
      const found = jobs.find((j) => j.assignment.id === assignmentId);
      expect(found).toBeTruthy();
      expect(found?.order?.id).toBe(olderOrderId);

      // Driver can still advance status after 45 newer orders exist
      const collectRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      expect(collectRes.statusCode).toBe(200);
    });

    it('enforces branch & assignment permissions, reassignment revocation, cross-driver isolation, and PII/PIN redaction (Audit #2)', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;
      const branchB = branches[1]!;

      const a1 = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.a1@kampot.local',
        driverName: 'Driver A1',
        dispatcherEmail: 'disp.a@kampot.local'
      });
      const a2 = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.a2@kampot.local',
        driverName: 'Driver A2'
      });
      const b1 = await setupBranchAndDriver({
        adminCookie,
        branchId: branchB.id,
        driverEmail: 'driver.b1@kampot.local',
        driverName: 'Driver B1',
        dispatcherEmail: 'disp.b@kampot.local'
      });

      const cust = await createCustomerGuestSession(app);
      await addSingleItemToCart(cust, branchA.id);
      const quote = (
        await app.inject({
          method: 'POST',
          url: '/api/delivery/quote',
          headers: { cookie: cust, origin: 'http://localhost:5173' },
          payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
        })
      ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
      const ordRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: cust, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'Private Delivery Customer',
          contactPhone: '+85512777000',
          fulfillmentMode: 'delivery',
          deliveryAddress: {
            label: 'Secret Villa',
            addressLine: 'No 9 Secret Alley',
            landmark: 'Red Gate',
            deliveryInstructions: 'Ring bell',
            latitude: branchA.latitude + 0.004,
            longitude: branchA.longitude + 0.004
          },
          expectedQuote: {
            branchId: quote.branchId,
            deliveryFeeCents: quote.deliveryFeeCents,
            totalCents: quote.totalCents,
            quoteHash: quote.quoteHash
          }
        }
      });
      const orderId = (ordRes.json() as { order: { id: string } }).order.id;
      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/record-manual-payment`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { method: 'cash', externalReference: 'CASH-SCOPE-01' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'preparing' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'ready_for_pickup' }
      });

      // Generic /api/staff/orders and /api/staff/kds redact precise address & delivery PIN
      const genericOrdersRes = await app.inject({
        method: 'GET',
        url: `/api/staff/orders?branchId=${branchA.id}`,
        headers: { cookie: adminCookie }
      });
      expect(genericOrdersRes.statusCode).toBe(200);
      const genericOrd = (genericOrdersRes.json() as { orders: Array<{ id: string; deliveryAddressSnapshot: unknown; deliveryPinCode: unknown }> }).orders.find(
        (o) => o.id === orderId
      );
      expect(genericOrd?.deliveryAddressSnapshot).toBeNull();
      expect(genericOrd?.deliveryPinCode).toBeNull();

      // Dispatcher A assigns to Driver A1
      const assignA1 = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: a1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: a1.driverMemberId }
      });
      expect(assignA1.statusCode).toBe(200);
      const assignmentId = (assignA1.json() as { assignment: { id: string } }).assignment.id;

      // Cross-branch Dispatcher B denied on Branch A assignment events, profiles, devices, documents
      const crossEvents = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/assignments/${assignmentId}/events`,
        headers: { cookie: b1.dispatcherCookie! }
      });
      expect(crossEvents.statusCode).toBe(403);

      const crossAssign = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: b1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: a1.driverMemberId }
      });
      expect([403, 404]).toContain(crossAssign.statusCode);

      const crossRevoke = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/devices/${a1.paired.device.id}/revoke`,
        headers: { cookie: b1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { reason: 'Cross branch attempt' }
      });
      expect(crossRevoke.statusCode).toBe(403);

      // Same-branch Driver A2 denied on Driver A1 assignment events & Driver A1 private license media
      const peerEvents = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/assignments/${assignmentId}/events`,
        headers: { cookie: a2.driverCookie }
      });
      expect(peerEvents.statusCode).toBe(403);

      const docsA1 = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/documents?membershipId=${a1.driverMemberId}`,
        headers: { cookie: a1.dispatcherCookie! }
      });
      expect(docsA1.statusCode).toBe(200);
      const docMediaId = (docsA1.json() as { documents: Array<{ privateMediaId: string }> }).documents[0]!.privateMediaId;

      const peerPrivateMedia = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/private-media/${docMediaId}`,
        headers: { cookie: a2.driverCookie }
      });
      expect(peerPrivateMedia.statusCode).toBe(403);

      // Driver A1 currently assigned can view events and deliveryAddressSnapshot
      const ownEvents = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/assignments/${assignmentId}/events`,
        headers: { cookie: a1.driverCookie }
      });
      expect(ownEvents.statusCode).toBe(200);

      // Reassign to Driver A2 -> Driver A1 loses access immediately
      const reassign = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: a1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: a2.driverMemberId, note: 'Reassigning route' }
      });
      expect(reassign.statusCode).toBe(200);

      const postReassignEvents = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/assignments/${assignmentId}/events`,
        headers: { cookie: a1.driverCookie }
      });
      expect(postReassignEvents.statusCode).toBe(403);

      const a1MeAfter = (
        await app.inject({
          method: 'GET',
          url: '/api/staff/driver/me',
          headers: { cookie: a1.driverCookie }
        })
      ).json() as { jobs: Array<{ assignment: { id: string } }> };
      expect(a1MeAfter.jobs.some((j) => j.assignment.id === assignmentId)).toBe(false);
    });

    it('persists failed PIN attempts, locks atomically at 5, supports expiry & dispatcher PIN reissue without exposing PIN to staff (Audit #3)', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const { driverMemberId, driverCookie, dispatcherCookie } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.pin@kampot.local',
        driverName: 'PIN Driver',
        dispatcherEmail: 'disp.pin@kampot.local'
      });

      const cust = await createCustomerGuestSession(app);
      await addSingleItemToCart(cust, branchA.id);
      const quote = (
        await app.inject({
          method: 'POST',
          url: '/api/delivery/quote',
          headers: { cookie: cust, origin: 'http://localhost:5173' },
          payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
        })
      ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
      const ordRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: cust, origin: 'http://localhost:5173' },
        payload: {
          pickupName: 'PIN Customer',
          contactPhone: '+85512888111',
          fulfillmentMode: 'delivery',
          deliveryAddress: {
            label: 'Home',
            addressLine: 'St 352',
            latitude: branchA.latitude + 0.004,
            longitude: branchA.longitude + 0.004
          },
          expectedQuote: {
            branchId: quote.branchId,
            deliveryFeeCents: quote.deliveryFeeCents,
            totalCents: quote.totalCents,
            quoteHash: quote.quoteHash
          }
        }
      });
      const orderId = (ordRes.json() as { order: { id: string } }).order.id;

      await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${orderId}/record-manual-payment`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { method: 'cash', externalReference: 'CASH-PIN-01' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'preparing' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { status: 'ready_for_pickup' }
      });

      const originalPin = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${orderId}`,
            headers: { cookie: cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;
      expect(originalPin).toMatch(/^\d{6}$/);

      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: driverMemberId }
      });
      const assignmentId = (assignRes.json() as { assignment: { id: string } }).assignment.id;
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'arrived' }
      });

      // Submit 3 wrong PINs sequentially -> failedAttempts persists as 3
      const wrongPin = originalPin === '000001' ? '000002' : '000001';
      for (let i = 1; i <= 3; i++) {
        const bad = await app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: wrongPin }
        });
        expect(bad.statusCode).toBe(400);
      }
      const [credAfter3] = await db
        .select()
        .from(deliveryHandoffCredentials)
        .where(eq(deliveryHandoffCredentials.orderId, orderId));
      expect(credAfter3?.failedAttempts).toBe(3);
      expect(credAfter3?.status).toBe('active');

      // Concurrent 4th & 5th wrong PINs -> locks atomically at 5
      await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: wrongPin }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: wrongPin }
        })
      ]);
      const [credLocked] = await db
        .select()
        .from(deliveryHandoffCredentials)
        .where(eq(deliveryHandoffCredentials.orderId, orderId));
      expect(credLocked?.failedAttempts).toBeGreaterThanOrEqual(5);
      expect(credLocked?.status).toBe('locked');

      // Even original correct PIN is rejected while locked
      const blockedRealPin = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: originalPin }
      });
      expect(blockedRealPin.statusCode).toBe(409);
      expect((blockedRealPin.json() as { error: { code: string } }).error.code).toBe('DELIVERY_PIN_LOCKED');

      // Driver cannot reissue own PIN (403); dispatcher can reissue & receives NO secret PIN
      const driverReissue = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/reissue-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'Driver tried' }
      });
      expect(driverReissue.statusCode).toBe(403);

      const dispReissue = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/reissue-pin`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { reason: 'Customer locked out after 5 typos' }
      });
      expect(dispReissue.statusCode).toBe(200);
      expect((dispReissue.json() as Record<string, unknown>).pinCode).toBeUndefined();

      // Customer sees new active PIN
      const refreshedPin = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${orderId}`,
            headers: { cookie: cust }
          })
        ).json() as { order: { deliveryPinCode: string; deliveryPinStatus: string } }
      ).order;
      expect(refreshedPin.deliveryPinStatus).toBe('active');
      expect(refreshedPin.deliveryPinCode).toMatch(/^\d{6}$/);

      // Expire it in DB -> verify-pin fails with DELIVERY_PIN_EXPIRED & persists 'expired'
      await db
        .update(deliveryHandoffCredentials)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(deliveryHandoffCredentials.orderId, orderId));
      const expiredAttempt = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: refreshedPin.deliveryPinCode }
      });
      expect(expiredAttempt.statusCode).toBe(409);
      expect((expiredAttempt.json() as { error: { code: string } }).error.code).toBe('DELIVERY_PIN_EXPIRED');

      // Dispatcher reissues again -> completes once cleanly even under duplicate race
      await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/reissue-pin`,
        headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { reason: 'Expired recovery' }
      });
      const finalPin = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${orderId}`,
            headers: { cookie: cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;

      const [c1, c2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: finalPin }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: finalPin }
        })
      ]);
      expect([c1.statusCode, c2.statusCode].sort()).toEqual([200, 409]);
    });

    it('handles OwnTracks simultaneous out-of-order fixes, multi-job customer privacy, reassignment & completion cleanup (Audit #4)', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const { driverMemberId, driverCookie, dispatcherCookie, paired } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.multi@kampot.local',
        driverName: 'Multi Job Driver',
        dispatcherEmail: 'disp.multi@kampot.local'
      });

      const makeOrder = async (phone: string) => {
        const cust = await createCustomerGuestSession(app);
        await addSingleItemToCart(cust, branchA.id);
        const q = (
          await app.inject({
            method: 'POST',
            url: '/api/delivery/quote',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
          })
        ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
        const o = (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: {
              pickupName: 'Multi Cust',
              contactPhone: phone,
              fulfillmentMode: 'delivery',
              deliveryAddress: {
                label: 'Condo',
                addressLine: 'St 310',
                latitude: branchA.latitude + 0.004,
                longitude: branchA.longitude + 0.004
              },
              expectedQuote: {
                branchId: q.branchId,
                deliveryFeeCents: q.deliveryFeeCents,
                totalCents: q.totalCents,
                quoteHash: q.quoteHash
              }
            }
          })
        ).json() as { order: { id: string } };
        await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${o.order.id}/record-manual-payment`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { method: 'cash', externalReference: `CASH-${phone}` }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'preparing' }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'ready_for_pickup' }
        });
        const a = (
          await app.inject({
            method: 'POST',
            url: `/api/staff/delivery/orders/${o.order.id}/assign`,
            headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
            payload: { membershipId: driverMemberId }
          })
        ).json() as { assignment: { id: string } };
        return { orderId: o.order.id, assignmentId: a.assignment.id, cust };
      };

      const jobA = await makeOrder('+85512000101');
      const jobB = await makeOrder('+85512000102');

      // Job A stays 'collected'; Job B advances to 'en_route' (so Job B is primary)
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${jobA.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${jobB.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${jobB.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });

      // Concurrent newer (tst=nowSec+3) and older (tst=nowSec+2) OwnTracks updates after switch to jobB: newer must win & stay
      const basicAuth = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
      const nowSec = Math.floor(Date.now() / 1000);
      await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/delivery/tracking/owntracks',
          headers: { authorization: basicAuth },
          payload: {
            _type: 'location',
            lat: branchA.latitude + 0.009,
            lon: branchA.longitude + 0.009,
            tst: nowSec + 3,
            acc: 10
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/delivery/tracking/owntracks',
          headers: { authorization: basicAuth },
          payload: {
            _type: 'location',
            lat: branchA.latitude + 0.001,
            lon: branchA.longitude + 0.001,
            tst: nowSec + 2,
            acc: 10
          }
        })
      ]);

      // Customer B (primary job) sees live driver location at +0.009
      const trackB = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${jobB.orderId}/delivery-tracking`,
          headers: { cookie: jobB.cust }
        })
      ).json() as { trackingActive: boolean; driverLocation: { latitude: number } | null };
      expect(trackB.trackingActive).toBe(true);
      expect(trackB.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.009, 4);

      // Customer A (non-primary queued job) does NOT see driver GPS while serving Customer B
      const trackA = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${jobA.orderId}/delivery-tracking`,
          headers: { cookie: jobA.cust }
        })
      ).json() as { trackingActive: boolean; driverLocation: unknown };
      expect(trackA.trackingActive).toBe(false);
      expect(trackA.driverLocation).toBeNull();

      // Complete Job B via PIN -> cached location cleared immediately
      const pinB = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${jobB.orderId}`,
            headers: { cookie: jobB.cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${jobB.assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: pinB }
      });

      const trackBPost = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${jobB.orderId}/delivery-tracking`,
          headers: { cookie: jobB.cust }
        })
      ).json() as { trackingActive: boolean; driverLocation: unknown };
      expect(trackBPost.trackingActive).toBe(false);
      expect(trackBPost.driverLocation).toBeNull();

      // Old timestamp from previous Job B window rejected on next active Job A
      const stalePointForA = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.005,
          lon: branchA.longitude + 0.005,
          tst: nowSec - 1,
          acc: 10
        }
      });
      expect([
        'stale_update_rejected',
        'duplicate_or_out_of_order_timestamp',
        'outside_assignment_window'
      ]).toContain(stalePointForA.headers['x-delivery-ingest-status']);
    });

    it('blocks buffered offline points from a previous primary stop on the next stop, restarts windows on re-promotion, handles concurrent handoff races, and supports legacy active rows', async () => {
      // Verify unified baseline primary tracking window columns & idempotency
      await runMigrations(TEST_DATABASE_URL!);
      const client = new Client({ connectionString: TEST_DATABASE_URL! });
      await client.connect();
      try {
        const colRes = await client.query<{ attname: string }>(
          `SELECT attname FROM pg_attribute
           WHERE attrelid = 'delivery_assignments'::regclass
             AND NOT attisdropped
             AND attname = 'primary_tracking_started_at'`
        );
        expect(colRes.rows.length).toBeGreaterThan(0);
      } finally {
        await client.end();
      }

      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const { driverMemberId, driverCookie, dispatcherCookie, paired } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.window@kampot.local',
        driverName: 'Primary Window Driver',
        dispatcherEmail: 'disp.window@kampot.local'
      });

      const makeOrder = async (phone: string) => {
        const cust = await createCustomerGuestSession(app);
        await addSingleItemToCart(cust, branchA.id);
        const q = (
          await app.inject({
            method: 'POST',
            url: '/api/delivery/quote',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
          })
        ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
        const o = (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: {
              pickupName: 'Window Cust',
              contactPhone: phone,
              fulfillmentMode: 'delivery',
              deliveryAddress: {
                label: 'Apt',
                addressLine: 'St 240',
                latitude: branchA.latitude + 0.004,
                longitude: branchA.longitude + 0.004
              },
              expectedQuote: {
                branchId: q.branchId,
                deliveryFeeCents: q.deliveryFeeCents,
                totalCents: q.totalCents,
                quoteHash: q.quoteHash
              }
            }
          })
        ).json() as { order: { id: string } };
        await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${o.order.id}/record-manual-payment`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { method: 'cash', externalReference: `CASH-WIN-${phone}` }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'preparing' }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'ready_for_pickup' }
        });
        const a = (
          await app.inject({
            method: 'POST',
            url: `/api/staff/delivery/orders/${o.order.id}/assign`,
            headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
            payload: { membershipId: driverMemberId }
          })
        ).json() as { assignment: { id: string } };
        return { orderId: o.order.id, assignmentId: a.assignment.id, cust };
      };

      // Step A: Two orders assigned to one driver; stop1 becomes primary en_route, stop2 queued collected
      const stop1 = await makeOrder('+85512770001');
      const stop2 = await makeOrder('+85512770002');
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop1.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop1.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop2.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });

      const basicAuth = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
      const baseSec = Math.floor(Date.now() / 1000);
      // Last online fix while stop1 is primary: tst = baseSec + 1 (valid)
      const onlineStop1Fix = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.002,
          lon: branchA.longitude + 0.002,
          tst: baseSec + 1,
          acc: 10
        }
      });
      expect(onlineStop1Fix.headers['x-delivery-ingest-status']).toBe('stored_latest_position');

      // Simulate offline capture at T_offline = nowSec (later than onlineStop1Fix AND later than stop2.assignedAt),
      // followed by completing stop1 via PIN while still offline!
      const pinStop1 = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${stop1.orderId}`,
            headers: { cookie: stop1.cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;

      // Advance clock offset logically: set stop1.primaryTrackingStartedAt & stop2.assignedAt slightly earlier,
      // then PIN handoff runs at real clock handoffSec; buffered offline fix has tst = handoffSec (newer than baseSec+1? Wait: use baseSec-10/baseSec pattern!)
      await db
        .update(deliveryAssignments)
        .set({
          assignedAt: new Date((baseSec - 30) * 1000),
          primaryTrackingStartedAt: new Date((baseSec - 30) * 1000)
        })
        .where(eq(deliveryAssignments.id, stop1.assignmentId));
      await db
        .update(deliveryAssignments)
        .set({ assignedAt: new Date((baseSec - 20) * 1000), primaryTrackingStartedAt: null })
        .where(eq(deliveryAssignments.id, stop2.assignmentId));

      // Re-anchor online fix on stop1 to baseSec - 10 cleanly via ingest at (baseSec - 10) isn't needed because we can test exact real-time sec:
      const handoffRes = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop1.assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: pinStop1 }
      });
      expect(handoffRes.statusCode).toBe(200);

      const [stop2AfterSwitch] = await db
        .select()
        .from(deliveryAssignments)
        .where(eq(deliveryAssignments.id, stop2.assignmentId))
        .limit(1);
      expect(stop2AfterSwitch?.primaryTrackingStartedAt).not.toBeNull();
      const switchSec = Math.floor(stop2AfterSwitch!.primaryTrackingStartedAt!.getTime() / 1000);

      // Suppose offline fix was captured at switchSec (e.g. same second as handoff, BEFORE switch, > stop2.assignedAt AND > lastAcceptedFixAt? Wait: baseSec+1 >= switchSec if fast, so verify both):
      // Even simpler: push back lastAcceptedFixAt & online fix logically to switchSec - 5, so bufferedFix (tst = switchSec) is strictly > lastAcceptedFixAt AND > stop2.assignedAt, yet <= floor(primaryTrackingStartedAt)!
      await db.execute(
        sql`UPDATE driver_tracking_devices SET last_accepted_fix_at = ${new Date((switchSec - 5) * 1000)} WHERE id = ${paired.device.id}`
      );

      // Exact reproduction: buffered point tst = switchSec (same second as handoff, newer than lastAcceptedFixAt and stop2.assignedAt)
      const bufferedUpload = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.008, // Stop 1 doorstep!
          lon: branchA.longitude + 0.008,
          tst: switchSec,
          acc: 10
        }
      });
      expect(bufferedUpload.statusCode).toBe(200);
      expect(bufferedUpload.headers['x-delivery-ingest-status']).toBe('outside_assignment_window');

      expect(
        (
          await db
            .select()
            .from(driverLatestLocations)
            .where(eq(driverLatestLocations.membershipId, driverMemberId))
        ).length
      ).toBe(0);

      const stop2TrackBeforeFresh = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { trackingActive: boolean; driverLocation: unknown; lastUpdatedAt: string | null };
      expect(stop2TrackBeforeFresh.trackingActive).toBe(true);
      expect(stop2TrackBeforeFresh.driverLocation).toBeNull();
      expect(stop2TrackBeforeFresh.lastUpdatedAt).toBeNull();

      // Also prove getCustomerDeliveryTrackingView enforces tracking-window cutoff defensively even if a pre-switch row were in DB
      await db.insert(driverLatestLocations).values({
        merchantId: KAMPOT_MERCHANT_ID,
        membershipId: driverMemberId,
        assignmentId: stop2.assignmentId,
        deviceId: paired.device.id,
        latitude: branchA.latitude + 0.008,
        longitude: branchA.longitude + 0.008,
        fixTimestamp: new Date(switchSec * 1000),
        receivedAt: new Date(),
        expiresAt: new Date(Date.now() + 600_000)
      });
      const defensiveCheck = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { driverLocation: unknown };
      expect(defensiveCheck.driverLocation).toBeNull();
      await db
        .delete(driverLatestLocations)
        .where(eq(driverLatestLocations.membershipId, driverMemberId));

      // Fresh point captured strictly after the switch second (switchSec + 1) appears on Customer 2's map
      const freshAfterSwitch = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.0045,
          lon: branchA.longitude + 0.0045,
          tst: switchSec + 1,
          acc: 10
        }
      });
      expect(freshAfterSwitch.headers['x-delivery-ingest-status']).toBe('stored_latest_position');
      const stop2TrackFresh = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { trackingActive: boolean; driverLocation: { latitude: number } | null };
      expect(stop2TrackFresh.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.0045, 4);

      // Step B: Re-becoming primary starts a NEW tracking window (stop2 primary -> stop3 overtakes -> stop3 completes -> stop2 becomes primary AGAIN)
      const stop3 = await makeOrder('+85512770003');
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop3.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop3.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      // Wait: stop2 stayed 'collected' while stop3 moved to 'en_route', so stop3 overtook stop2!
      const [stop2WhileOvertaken] = await db
        .select()
        .from(deliveryAssignments)
        .where(eq(deliveryAssignments.id, stop2.assignmentId))
        .limit(1);
      expect(stop2WhileOvertaken?.primaryTrackingStartedAt).toBeNull();

      // Complete stop3 by PIN -> stop2 becomes primary AGAIN with a brand-new window
      const pinStop3 = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${stop3.orderId}`,
            headers: { cookie: stop3.cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop3.assignmentId}/verify-pin`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: pinStop3 }
      });
      const [stop2Repromoted] = await db
        .select()
        .from(deliveryAssignments)
        .where(eq(deliveryAssignments.id, stop2.assignmentId))
        .limit(1);
      expect(stop2Repromoted?.primaryTrackingStartedAt).not.toBeNull();
      const repromoteSec = Math.floor(stop2Repromoted!.primaryTrackingStartedAt!.getTime() / 1000);
      await db.execute(
        sql`UPDATE driver_tracking_devices SET last_accepted_fix_at = ${new Date((repromoteSec - 3) * 1000)} WHERE id = ${paired.device.id}`
      );

      // Buffered fix captured during stop3's window (repromoteSec) must be rejected for stop2
      const staleDuringStop3 = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.007,
          lon: branchA.longitude + 0.007,
          tst: repromoteSec,
          acc: 10
        }
      });
      expect(staleDuringStop3.headers['x-delivery-ingest-status']).toBe('outside_assignment_window');

      // Fresh fix strictly after repromoteSec succeeds on stop2
      const freshRepromoted = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.0048,
          lon: branchA.longitude + 0.0048,
          tst: repromoteSec + 2,
          acc: 10
        }
      });
      expect(freshRepromoted.headers['x-delivery-ingest-status']).toBe('stored_latest_position');

      // Step C: Concurrent race — delayed buffered upload racing with PIN handoff (stop2 vs stop4) + legacy NULL handling
      const stop4 = await makeOrder('+85512770004');
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop4.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      // Legacy simulation: clear primaryTrackingStartedAt on current primary (stop2) as if created pre-0026
      await db
        .update(deliveryAssignments)
        .set({ primaryTrackingStartedAt: null })
        .where(eq(deliveryAssignments.id, stop2.assignmentId));
      // Legacy NULL fallback still serves live fix strictly after assignedAt
      const legacyTrackCheck = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { driverLocation: { latitude: number } | null };
      expect(legacyTrackCheck.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.0048, 4);

      const pinStop2 = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${stop2.orderId}`,
            headers: { cookie: stop2.cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;
      // Align simulated capture timestamp with real wall-clock handoff second so delayed fix races exact switch second
      const raceNowSec = Math.floor(Date.now() / 1000);
      await db.execute(
        sql`UPDATE driver_tracking_devices SET last_accepted_fix_at = ${new Date((raceNowSec - 3) * 1000)} WHERE id = ${paired.device.id}`
      );
      await db
        .update(driverLatestLocations)
        .set({ fixTimestamp: new Date((raceNowSec - 3) * 1000) })
        .where(eq(driverLatestLocations.membershipId, driverMemberId));

      // Race delayed upload (tst = raceNowSec, captured before/during handoff second) vs PIN handoff on stop2
      const [raceUploadRes, raceHandoffRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/delivery/tracking/owntracks',
          headers: { authorization: basicAuth },
          payload: {
            _type: 'location',
            lat: branchA.latitude + 0.0049,
            lon: branchA.longitude + 0.0049,
            tst: raceNowSec,
            acc: 10
          }
        }),
        app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${stop2.assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: pinStop2 }
        })
      ]);
      expect(raceUploadRes.statusCode).toBe(200);
      expect(raceHandoffRes.statusCode).toBe(200);

      // Regardless of race winner: stop4 is promoted with non-null window, NO leaked GPS exists on stop4!
      const [stop4AfterRace] = await db
        .select()
        .from(deliveryAssignments)
        .where(eq(deliveryAssignments.id, stop4.assignmentId))
        .limit(1);
      expect(stop4AfterRace?.primaryTrackingStartedAt).not.toBeNull();
      expect(
        (
          await db
            .select()
            .from(driverLatestLocations)
            .where(eq(driverLatestLocations.membershipId, driverMemberId))
        ).length
      ).toBe(0);
      const stop4TrackAfterRace = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop4.orderId}/delivery-tracking`,
          headers: { cookie: stop4.cust }
        })
      ).json() as { driverLocation: unknown };
      expect(stop4TrackAfterRace.driverLocation).toBeNull();

      // Fresh post-race point strictly after stop4's new window succeeds & shows on stop4 map
      const stop4SwitchSec = Math.floor(stop4AfterRace!.primaryTrackingStartedAt!.getTime() / 1000);
      const freshStop4 = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.0033,
          lon: branchA.longitude + 0.0033,
          tst: Math.max(raceNowSec, stop4SwitchSec) + 2,
          acc: 10
        }
      });
      expect(freshStop4.headers['x-delivery-ingest-status']).toBe('stored_latest_position');
      const stop4TrackFresh = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop4.orderId}/delivery-tracking`,
          headers: { cookie: stop4.cust }
        })
      ).json() as { driverLocation: { latitude: number } | null };
      expect(stop4TrackFresh.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.0033, 4);
    });

    it('captures next-stop tracking cutoff after acquiring DB locks so fixes recorded during a handoff lock wait never leak onto the next stop', async () => {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const { driverMemberId, driverCookie, dispatcherCookie, paired } = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.lockwait@kampot.local',
        driverName: 'Lock Wait Driver',
        dispatcherEmail: 'disp.lockwait@kampot.local'
      });

      const makeOrder = async (phone: string) => {
        const cust = await createCustomerGuestSession(app);
        await addSingleItemToCart(cust, branchA.id);
        const q = (
          await app.inject({
            method: 'POST',
            url: '/api/delivery/quote',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
          })
        ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
        const o = (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: {
              pickupName: 'LockWait Cust',
              contactPhone: phone,
              fulfillmentMode: 'delivery',
              deliveryAddress: {
                label: 'Office',
                addressLine: 'St 178',
                latitude: branchA.latitude + 0.004,
                longitude: branchA.longitude + 0.004
              },
              expectedQuote: {
                branchId: q.branchId,
                deliveryFeeCents: q.deliveryFeeCents,
                totalCents: q.totalCents,
                quoteHash: q.quoteHash
              }
            }
          })
        ).json() as { order: { id: string } };
        await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${o.order.id}/record-manual-payment`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { method: 'cash', externalReference: `CASH-LOCK-${phone}` }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'preparing' }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'ready_for_pickup' }
        });
        const a = (
          await app.inject({
            method: 'POST',
            url: `/api/staff/delivery/orders/${o.order.id}/assign`,
            headers: { cookie: dispatcherCookie!, origin: 'http://localhost:5173' },
            payload: { membershipId: driverMemberId }
          })
        ).json() as { assignment: { id: string } };
        return { orderId: o.order.id, assignmentId: a.assignment.id, cust };
      };

      const stop1 = await makeOrder('+85512880001');
      const stop2 = await makeOrder('+85512880002');
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop1.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop1.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${stop2.assignmentId}/status`,
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });

      const pinStop1 = (
        (
          await app.inject({
            method: 'GET',
            url: `/api/orders/${stop1.orderId}`,
            headers: { cookie: stop1.cust }
          })
        ).json() as { order: { deliveryPinCode: string } }
      ).order.deliveryPinCode;

      const blockerClient = new Client({ connectionString: TEST_DATABASE_URL! });
      await blockerClient.connect();
      let handoffSettled = false;
      let duringLockWaitSec = 0;
      const preLockSec = Math.floor(Date.now() / 1000);
      let handoffPromise: Promise<Awaited<ReturnType<typeof app.inject>>> | null = null;

      try {
        await blockerClient.query('BEGIN');
        // Hold exclusive row lock on stop1's order row so completeDeliveryWithPin waits on DB lock
        await blockerClient.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [stop1.orderId]);

        handoffPromise = app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${stop1.assignmentId}/verify-pin`,
          headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
          payload: { pinCode: pinStop1 }
        });
        handoffPromise.then(() => {
          handoffSettled = true;
        });

        // Hold lock > 1.2s so wall clock crosses into a strictly newer second than pre-lock entry
        await new Promise((resolve) => setTimeout(resolve, 1250));
        expect(handoffSettled).toBe(false);
        duringLockWaitSec = Math.floor(Date.now() / 1000);
        expect(duringLockWaitSec).toBeGreaterThan(preLockSec);

        await blockerClient.query('COMMIT');
      } finally {
        await blockerClient.query('ROLLBACK').catch(() => undefined);
        await blockerClient.end();
      }

      const handoffRes = await handoffPromise!;
      expect(handoffRes.statusCode).toBe(200);

      const [stop2Promoted] = await db
        .select()
        .from(deliveryAssignments)
        .where(eq(deliveryAssignments.id, stop2.assignmentId))
        .limit(1);
      expect(stop2Promoted?.primaryTrackingStartedAt).not.toBeNull();
      const postLockSwitchSec = Math.floor(stop2Promoted!.primaryTrackingStartedAt!.getTime() / 1000);
      expect(postLockSwitchSec).toBeGreaterThanOrEqual(duringLockWaitSec);

      // Upload the OwnTracks point captured during the lock wait after the switch completes
      const basicAuth = `Basic ${Buffer.from(`${paired.device.deviceCode}:${paired.deviceSecret}`).toString('base64')}`;
      const uploadedDuringWait = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.0085,
          lon: branchA.longitude + 0.0085,
          tst: duringLockWaitSec,
          acc: 10
        }
      });
      expect(uploadedDuringWait.statusCode).toBe(200);
      expect(uploadedDuringWait.headers['x-delivery-ingest-status']).toBe('outside_assignment_window');

      expect(
        (
          await db
            .select()
            .from(driverLatestLocations)
            .where(eq(driverLatestLocations.membershipId, driverMemberId))
        ).length
      ).toBe(0);

      const stop2TrackBeforeFresh = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { driverLocation: unknown; lastUpdatedAt: string | null };
      expect(stop2TrackBeforeFresh.driverLocation).toBeNull();
      expect(stop2TrackBeforeFresh.lastUpdatedAt).toBeNull();

      // Fresh point captured after the switch appears on Customer 2's map
      const freshAfterSwitch = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: basicAuth },
        payload: {
          _type: 'location',
          lat: branchA.latitude + 0.0042,
          lon: branchA.longitude + 0.0042,
          tst: postLockSwitchSec + 2,
          acc: 10
        }
      });
      expect(freshAfterSwitch.statusCode).toBe(200);
      expect(freshAfterSwitch.headers['x-delivery-ingest-status']).toBe('stored_latest_position');

      const stop2TrackFresh = (
        await app.inject({
          method: 'GET',
          url: `/api/orders/${stop2.orderId}/delivery-tracking`,
          headers: { cookie: stop2.cust }
        })
      ).json() as { driverLocation: { latitude: number; longitude: number } | null };
      expect(stop2TrackFresh.driverLocation?.latitude).toBeCloseTo(branchA.latitude + 0.0042, 4);
      expect(stop2TrackFresh.driverLocation?.longitude).toBeCloseTo(branchA.longitude + 0.0042, 4);
    });

    it('deletes expired/ended GPS rows on completion, reassignment, return, cancellation, revocation, and retry-safe scheduled cron cleanup while preserving out-of-order rejection & active-job isolation (Closeout #1)', async () => {
      // Verify unified baseline location retention tables & idempotency
      await runMigrations(TEST_DATABASE_URL!);
      const client = new Client({ connectionString: TEST_DATABASE_URL! });
      await client.connect();
      try {
        const idxRes = await client.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'driver_latest_locations'`
        );
        expect(idxRes.rows.length).toBeGreaterThan(0);
      } finally {
        await client.end();
      }

      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches[0]!;

      const d1 = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.gps1@kampot.local',
        driverName: 'GPS Driver 1',
        dispatcherEmail: 'disp.gps@kampot.local'
      });
      const d2 = await setupBranchAndDriver({
        adminCookie,
        branchId: branchA.id,
        driverEmail: 'driver.gps2@kampot.local',
        driverName: 'GPS Driver 2'
      });

      const makeReadyOrder = async (phone: string) => {
        const cust = await createCustomerGuestSession(app);
        await addSingleItemToCart(cust, branchA.id);
        const q = (
          await app.inject({
            method: 'POST',
            url: '/api/delivery/quote',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: { latitude: branchA.latitude + 0.004, longitude: branchA.longitude + 0.004 }
          })
        ).json() as { branchId: string; deliveryFeeCents: number; totalCents: number; quoteHash: string };
        const o = (
          await app.inject({
            method: 'POST',
            url: '/api/orders',
            headers: { cookie: cust, origin: 'http://localhost:5173' },
            payload: {
              pickupName: 'GPS Customer',
              contactPhone: phone,
              fulfillmentMode: 'delivery',
              deliveryAddress: {
                label: 'Home',
                addressLine: 'St 360',
                latitude: branchA.latitude + 0.004,
                longitude: branchA.longitude + 0.004
              },
              expectedQuote: {
                branchId: q.branchId,
                deliveryFeeCents: q.deliveryFeeCents,
                totalCents: q.totalCents,
                quoteHash: q.quoteHash
              }
            }
          })
        ).json() as { order: { id: string } };
        await app.inject({
          method: 'POST',
          url: `/api/staff/orders/${o.order.id}/record-manual-payment`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { method: 'cash', externalReference: `CASH-${phone}` }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'preparing' }
        });
        await app.inject({
          method: 'PATCH',
          url: `/api/staff/orders/${o.order.id}/status`,
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { status: 'ready_for_pickup' }
        });
        return { orderId: o.order.id, cust };
      };

      const d1Basic = `Basic ${Buffer.from(`${d1.paired.device.deviceCode}:${d1.paired.deviceSecret}`).toString('base64')}`;
      const d2Basic = `Basic ${Buffer.from(`${d2.paired.device.deviceCode}:${d2.paired.deviceSecret}`).toString('base64')}`;
      let tstCursor = Math.floor(Date.now() / 1000);
      const nextTst = () => {
        // Ensure fix tst stays strictly greater than any sub-second primaryTrackingStartedAt DB timestamp.
        tstCursor = Math.max(tstCursor + 1, Math.floor(Date.now() / 1000) + 1);
        return tstCursor;
      };

      // 1) Completion deletes GPS row cleanly & still rejects out-of-order replay
      const ord1 = await makeReadyOrder('+85512900001');
      const assign1 = (
        await app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${ord1.orderId}/assign`,
          headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId }
        })
      ).json() as { assignment: { id: string } };
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assign1.assignment.id}/status`,
        headers: { cookie: d1.driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assign1.assignment.id}/status`,
        headers: { cookie: d1.driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });

      const fixTst1 = nextTst();
      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d1Basic },
        payload: { _type: 'location', lat: branchA.latitude + 0.002, lon: branchA.longitude + 0.002, tst: fixTst1, acc: 10 }
      });
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.assignmentId, assign1.assignment.id))).length
      ).toBe(1);

      const pin1 = (
        (await app.inject({ method: 'GET', url: `/api/orders/${ord1.orderId}`, headers: { cookie: ord1.cust } })).json() as {
          order: { deliveryPinCode: string };
        }
      ).order.deliveryPinCode;
      const done1 = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assign1.assignment.id}/verify-pin`,
        headers: { cookie: d1.driverCookie, origin: 'http://localhost:5173' },
        payload: { pinCode: pin1 }
      });
      expect(done1.statusCode).toBe(200);
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.membershipId, d1.driverMemberId))).length
      ).toBe(0);

      // New job assigned BEFORE fixTst1 would still reject out-of-order tst <= fixTst1 via lastAcceptedFixAt
      const ord2 = await makeReadyOrder('+85512900002');
      const assign2 = (
        await app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${ord2.orderId}/assign`,
          headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId }
        })
      ).json() as { assignment: { id: string } };
      await db
        .update(deliveryAssignments)
        .set({
          assignedAt: new Date((fixTst1 - 30) * 1000),
          primaryTrackingStartedAt: new Date((fixTst1 - 30) * 1000)
        })
        .where(eq(deliveryAssignments.id, assign2.assignment.id));

      const staleAfterDelete = await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d1Basic },
        payload: { _type: 'location', lat: branchA.latitude + 0.003, lon: branchA.longitude + 0.003, tst: fixTst1, acc: 10 }
      });
      expect(staleAfterDelete.headers['x-delivery-ingest-status']).toBe('duplicate_or_out_of_order_timestamp');

      // 2) Reassignment deletes old driver's GPS for THAT assignment, but preserves newer fix for Driver 1's OTHER active job!
      const ord3 = await makeReadyOrder('+85512900003');
      const assign3 = (
        await app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${ord3.orderId}/assign`,
          headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId }
        })
      ).json() as { assignment: { id: string } };
      // Advance assign3 to en_route so assign3 is primary & captures fix for assign3
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assign3.assignment.id}/status`,
        headers: { cookie: d1.driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'collected' }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assign3.assignment.id}/status`,
        headers: { cookie: d1.driverCookie, origin: 'http://localhost:5173' },
        payload: { status: 'en_route' }
      });
      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d1Basic },
        payload: { _type: 'location', lat: branchA.latitude + 0.005, lon: branchA.longitude + 0.005, tst: ++tstCursor, acc: 10 }
      });
      // Reassign ord2 (assign2) away from d1 -> d2: must NOT delete d1's newer GPS fix for assign3!
      await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${ord2.orderId}/assign`,
        headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { membershipId: d2.driverMemberId }
      });
      const d1LocAfterReassign = await db
        .select()
        .from(driverLatestLocations)
        .where(eq(driverLatestLocations.membershipId, d1.driverMemberId));
      expect(d1LocAfterReassign.length).toBe(1);
      expect(d1LocAfterReassign[0]!.assignmentId).toBe(assign3.assignment.id);

      // Return ord3 (assign3) to branch -> deletes d1's GPS row completely
      await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/assignments/${assign3.assignment.id}/return`,
        headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
        payload: { action: 'returned_to_branch', reason: 'Unreachable' }
      });
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.membershipId, d1.driverMemberId))).length
      ).toBe(0);

      // 3) Order cancellation deletes GPS row & cancels active assignment
      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d2Basic },
        payload: { _type: 'location', lat: branchA.latitude + 0.006, lon: branchA.longitude + 0.006, tst: ++tstCursor, acc: 10 }
      });
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.assignmentId, assign2.assignment.id))).length
      ).toBe(1);

      const cancelRes = await app.inject({
        method: 'POST',
        url: `/api/staff/orders/${ord2.orderId}/cancel`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'Customer requested cancellation' }
      });
      expect(cancelRes.statusCode).toBe(200);
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.assignmentId, assign2.assignment.id))).length
      ).toBe(0);

      // 4) Device revocation deletes only locations from the revoked device, leaving replacement device intact
      const ord4 = await makeReadyOrder('+85512900004');
      const assign4 = (
        await app.inject({
          method: 'POST',
          url: `/api/staff/delivery/orders/${ord4.orderId}/assign`,
          headers: { cookie: d1.dispatcherCookie!, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId }
        })
      ).json() as { assignment: { id: string } };
      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d1Basic },
        payload: { _type: 'location', lat: branchA.latitude + 0.007, lon: branchA.longitude + 0.007, tst: ++tstCursor, acc: 10 }
      });

      const pairNew = (
        await app.inject({
          method: 'POST',
          url: '/api/staff/delivery/devices/pair',
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId, deviceLabel: 'Replacement Phone', platform: 'ios' }
        })
      ).json() as { device: { id: string; deviceCode: string }; deviceSecret: string };
      const d1NewBasic = `Basic ${Buffer.from(`${pairNew.device.deviceCode}:${pairNew.deviceSecret}`).toString('base64')}`;

      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: d1NewBasic },
        payload: { _type: 'location', lat: branchA.latitude + 0.008, lon: branchA.longitude + 0.008, tst: ++tstCursor, acc: 10 }
      });

      // Revoking OLD device d1.paired preserves row owned by replacement device pairNew!
      await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/devices/${d1.paired.device.id}/revoke`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'Upgraded handset' }
      });
      const afterOldRevoke = await db
        .select()
        .from(driverLatestLocations)
        .where(eq(driverLatestLocations.assignmentId, assign4.assignment.id));
      expect(afterOldRevoke.length).toBe(1);
      expect(afterOldRevoke[0]!.deviceId).toBe(pairNew.device.id);

      // Revoking active replacement device deletes the row cleanly
      await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/devices/${pairNew.device.id}/revoke`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { reason: 'End of shift' }
      });
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.assignmentId, assign4.assignment.id))).length
      ).toBe(0);

      // 5) Scheduled TTL cron endpoint (auth, dryRun, bounded deletion, and concurrency race safety)
      const pairCronDev = (
        await app.inject({
          method: 'POST',
          url: '/api/staff/delivery/devices/pair',
          headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
          payload: { membershipId: d1.driverMemberId, deviceLabel: 'Cron Test Phone', platform: 'android' }
        })
      ).json() as { device: { id: string; deviceCode: string }; deviceSecret: string };
      const cronDevAuth = `Basic ${Buffer.from(`${pairCronDev.device.deviceCode}:${pairCronDev.deviceSecret}`).toString('base64')}`;

      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: cronDevAuth },
        payload: { _type: 'location', lat: branchA.latitude + 0.009, lon: branchA.longitude + 0.009, tst: ++tstCursor, acc: 10 }
      });

      // Age expiresAt into the past
      await db
        .update(driverLatestLocations)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(driverLatestLocations.membershipId, d1.driverMemberId));

      const badCron = await app.inject({
        method: 'POST',
        url: '/api/internal/cron/cleanup-delivery-locations',
        headers: { 'x-cron-secret': 'wrong-secret' }
      });
      expect(badCron.statusCode).toBe(401);

      const dryCron = await app.inject({
        method: 'GET',
        url: '/api/internal/cron/cleanup-delivery-locations?dryRun=true',
        headers: { 'x-cron-secret': env.CRON_SECRET! }
      });
      expect(dryCron.statusCode).toBe(200);
      expect((dryCron.json() as { eligibleCount: number; deletedCount: number }).eligibleCount).toBe(1);
      expect((dryCron.json() as { deletedCount: number }).deletedCount).toBe(0);

      const liveCron = await app.inject({
        method: 'POST',
        url: '/api/internal/cron/cleanup-delivery-locations',
        headers: { 'x-cron-secret': env.CRON_SECRET! },
        payload: { limit: 10 }
      });
      expect(liveCron.statusCode).toBe(200);
      expect((liveCron.json() as { deletedCount: number }).deletedCount).toBe(1);
      expect(
        (await db.select().from(driverLatestLocations).where(eq(driverLatestLocations.membershipId, d1.driverMemberId))).length
      ).toBe(0);

      // Re-insert valid fix, age it, then race cleanup concurrently against a newer valid OwnTracks upload!
      await app.inject({
        method: 'POST',
        url: '/api/delivery/tracking/owntracks',
        headers: { authorization: cronDevAuth },
        payload: { _type: 'location', lat: branchA.latitude + 0.01, lon: branchA.longitude + 0.01, tst: ++tstCursor, acc: 10 }
      });
      await db
        .update(driverLatestLocations)
        .set({ expiresAt: new Date(Date.now() - 5_000) })
        .where(eq(driverLatestLocations.membershipId, d1.driverMemberId));

      const raceTst = ++tstCursor;
      const [ingestRaceRes, cleanupRaceRes] = await Promise.all([
        ingestOwnTracksLocation(db, {
          authHeader: cronDevAuth,
          rawBody: { _type: 'location', lat: branchA.latitude + 0.012, lon: branchA.longitude + 0.012, tst: raceTst, acc: 10 }
        }),
        purgeExpiredDriverLocations(db, { limit: 50 })
      ]);
      expect(ingestRaceRes.accepted).toBe(true);
      expect(cleanupRaceRes.deletedCount).toBeLessThanOrEqual(1);
      // Newer fix MUST survive in PostgreSQL regardless of lock acquisition order!
      const surviving = await db
        .select()
        .from(driverLatestLocations)
        .where(eq(driverLatestLocations.membershipId, d1.driverMemberId));
      expect(surviving.length).toBe(1);
      expect(surviving[0]!.latitude).toBeCloseTo(branchA.latitude + 0.012, 4);
      expect(surviving[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('runs the 55-branch 110-driver load rehearsal with zero pre-existing customers and leaves unrelated GPS rows intact (Closeout #2)', async () => {
      expect(isSafeLoadDb(undefined)).toBe(false);
      expect(isSafeLoadDb('postgresql://coffee:coffee@localhost:5432/coffee_dev')).toBe(false);
      await expect(
        runDeliveryLoadRehearsal('postgresql://coffee:coffee@localhost:5432/coffee_dev')
      ).rejects.toThrow(/TEST_DATABASE_URL/i);

      // Expand from the 2-branch fixture to all 55 seeded branches for the full-network load rehearsal
      await seedDatabase(db, env, { seedRealisticInventory: false, skipSeedImages: true });

      // Remove pre-existing customers to prove rehearsal creates its own guest session cleanly
      await db.delete(customers);

      // Insert an unrelated driver location row that MUST survive rehearsal cleanup
      const [unrelatedMember] = await db
        .select()
        .from(merchantMemberships)
        .where(eq(merchantMemberships.email, 'barista@coffee.local'))
        .limit(1);
      expect(unrelatedMember).toBeTruthy();

      const futureExpiry = new Date(Date.now() + 3600_000);
      await db.insert(driverLatestLocations).values({
        merchantId: KAMPOT_MERCHANT_ID,
        membershipId: unrelatedMember!.id,
        latitude: 11.55123,
        longitude: 104.91234,
        fixTimestamp: new Date(),
        receivedAt: new Date(),
        expiresAt: futureExpiry
      });

      const summary = await runDeliveryLoadRehearsal(TEST_DATABASE_URL!);
      expect(summary.branchesCount).toBe(55);
      expect(summary.activeDriversSimulated).toBe(110);
      expect(summary.acceptedIngestCount).toBe(330);
      expect(summary.ignoredIngestCount).toBeGreaterThan(0);
      expect(summary.rejectedIngestCount).toBe(0);
      expect(summary.perDeviceBurstRateLimitedCount).toBe(14);
      expect(summary.customerPollCount).toBe(165);
      expect(summary.customerPollSuccessCount).toBe(165);
      expect(summary.customerPollFailedCount).toBe(0);
      expect(summary.dispatcherPollCount).toBe(3);
      expect(summary.dispatcherPollSuccessCount).toBe(3);
      expect(summary.dispatcherPollFailedCount).toBe(0);
      expect(summary.cleanedRecords.deletedMemberships).toBe(110);
      expect(summary.cleanedRecords.deletedOrders).toBe(110);
      expect(summary.cleanedRecords.deletedGuestCustomers).toBe(1);

      // Unrelated driver GPS row MUST remain intact in PostgreSQL
      const preserved = await db
        .select()
        .from(driverLatestLocations)
        .where(eq(driverLatestLocations.membershipId, unrelatedMember!.id));
      expect(preserved.length).toBe(1);
      expect(preserved[0]!.latitude).toBeCloseTo(11.55123, 5);
    }, 30_000);
  }
);
