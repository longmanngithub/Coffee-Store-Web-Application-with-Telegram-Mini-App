import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CartDto, ProductBundleDto, ProductDetailDto, SalesAndPaymentsReportDto } from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  merchantDeliveryDefaults
} from '../src/db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { runMigrations } from '../src/db/migrate.js';
import { posCashMovements, posRegisterSessions } from '../src/db/operationsPosSchema.js';
import { merchantRoles } from '../src/db/platformTenancySchema.js';
import { pickupLocations, products } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { staffShifts } from '../src/db/staffOpsSchema.js';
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

class NoopEmailSender implements EmailSender {
  async sendVerificationEmail() {}
  async sendPasswordResetEmail() {}
  async sendOrderStatusEmail() {}
  async sendOrderIssueAlertEmail() {}
  async sendGenericEmail() {}
}

class FakeStripeGateway implements StripeGateway {
  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    return {
      id: `pi_ov_${Date.now()}`,
      clientSecret: 'secret_ov',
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
      id: `cl_ov_${Date.now()}`,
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
      id: 'evt_ov',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: {
        id: 'cl_ov',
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
  'Platform Overhaul End-to-End Tests (55 Branches, Nearest Delivery, COD, Driver QR, Combo Locks)',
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
        STRIPE_SECRET_KEY: 'sk_test_overhaul',
        STRIPE_WEBHOOK_SECRET: 'whsec_overhaul',
        CUTLUY_API_KEY: 'cutluy_key_overhaul',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_overhaul',
        TELEGRAM_BOT_TOKEN: '123456:overhaul_bot',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeOverhaulBot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_overhaul',
        BETTER_AUTH_SECRET: 'test-overhaul-better-auth-secret-32chars!',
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
        emailSender: new NoopEmailSender(),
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
      await seedDatabase(db, env, { seedRealisticInventory: true, maxInventoryBranches: 3 });
      await db
        .update(merchantDeliveryDefaults)
        .set({ defaultHoursJson: { open: '00:00', close: '23:59', enabled: true } })
        .where(eq(merchantDeliveryDefaults.merchantId, KAMPOT_MERCHANT_ID));
    }, 30_000);

    it('1. enables delivery and active zones across all 55 seeded branches and routes to the nearest branch regardless of preferredBranchId', async () => {
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      expect(branches.length).toBeGreaterThanOrEqual(55);

      const configs = await db
        .select()
        .from(branchDeliveryConfigs)
        .where(eq(branchDeliveryConfigs.merchantId, KAMPOT_MERCHANT_ID));
      expect(configs.length).toBe(branches.length);
      expect(configs.every((c) => c.deliveryEnabled)).toBe(true);

      const zones = await db
        .select()
        .from(branchDeliveryZones)
        .where(
          and(
            eq(branchDeliveryZones.merchantId, KAMPOT_MERCHANT_ID),
            eq(branchDeliveryZones.isActive, true)
          )
        );
      expect(zones.length).toBeGreaterThanOrEqual(55);

      const custCookie = await createCustomerGuestSession(app);
      const [prod] = await db.select().from(products).where(eq(products.slug, 'americano')).limit(1);
      const targetBranch = branches[10]!;
      const fartherBranch = branches[0]!;

      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/menu/${prod!.slug}?branchId=${targetBranch.id}`,
        headers: { cookie: custCookie }
      });
      const detail = detailRes.json().product as ProductDetailDto;
      const optIds = detail.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced)
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: custCookie },
        payload: { productId: detail.id, quantity: 1, optionValueIds: optIds, branchId: targetBranch.id }
      });

      // Pin directly next to targetBranch while passing fartherBranch as preferredBranchId
      const quoteRes = await app.inject({
        method: 'POST',
        url: '/api/delivery/quote',
        headers: { cookie: custCookie },
        payload: {
          latitude: targetBranch.latitude + 0.0005,
          longitude: targetBranch.longitude + 0.0005,
          preferredBranchId: fartherBranch.id
        }
      });
      expect(quoteRes.statusCode).toBe(200);
      const quote = quoteRes.json() as { eligible: boolean; branchId: string; distanceKm: number };
      expect(quote.eligible).toBe(true);
      expect(quote.distanceKm).toBeLessThan(0.5);
    });

    it('2. runs Cash on Delivery (COD) end-to-end with Driver QR onboarding, cash collection confirmation, and cashier register handover verification', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branch = branches[0]!;

      const [driverRole] = await db
        .select({ id: merchantRoles.id })
        .from(merchantRoles)
        .where(
          and(eq(merchantRoles.merchantId, KAMPOT_MERCHANT_ID), eq(merchantRoles.roleKey, 'driver'))
        )
        .limit(1);

      const createDriverRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${driverRole!.id}/members`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          email: 'cod-driver@kampot.local',
          displayName: 'Dara Rider',
          password: 'DriverPass#2026!',
          branchScopeMode: 'selected_branches',
          branchIds: [branch.id]
        }
      });
      expect([200, 201]).toContain(createDriverRes.statusCode);
      const driverMemberId = (createDriverRes.json() as { membershipId: string }).membershipId;

      // Issue Driver Onboarding QR & redeem for Better Auth cookie session
      const qrRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/drivers/${driverMemberId}/onboarding-qr`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' }
      });
      expect(qrRes.statusCode).toBe(200);
      const { qr } = qrRes.json() as { qr: { onboardingUrl: string } };
      const rawToken = qr.onboardingUrl.split('#')[1]!;
      expect(rawToken.length).toBeGreaterThanOrEqual(32);

      const redeemRes = await app.inject({
        method: 'POST',
        url: '/api/staff/auth/driver-onboard/redeem',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { token: rawToken }
      });
      expect(redeemRes.statusCode).toBe(200);
      expect((redeemRes.json() as { redirectPath: string }).redirectPath).toBe('/staff/driver');
      const driverCookie = extractCookieHeader(redeemRes.headers['set-cookie']);

      // Replay of same single-use token must fail
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/staff/auth/driver-onboard/redeem',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { token: rawToken }
      });
      expect(replayRes.statusCode).toBe(401);

      // Minted Better Auth cookie authenticates `/api/auth/staff/me`
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/auth/staff/me',
        headers: { cookie: driverCookie }
      });
      expect(meRes.statusCode).toBe(200);
      expect((meRes.json() as { staff: { email: string } }).staff.email).toBe('cod-driver@kampot.local');

      // Make driver eligible (shift, safety check, profile, vehicle)
      const now = new Date();
      const ictDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Phnom_Penh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(now);
      await db.insert(staffShifts).values({
        merchantId: KAMPOT_MERCHANT_ID,
        branchId: branch.id,
        membershipId: driverMemberId,
        title: 'Delivery Shift',
        localShiftDate: ictDate,
        endLocalShiftDate: ictDate,
        isOvernight: false,
        startsAt: new Date(now.getTime() - 3600_000),
        endsAt: new Date(now.getTime() + 7200_000),
        status: 'published'
      });
      const docRes = await app.inject({
        method: 'POST',
        url: '/api/staff/delivery/documents',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          membershipId: driverMemberId,
          branchId: branch.id,
          documentType: 'drivers_license',
          documentNumberMasked: 'KH-DL-9981',
          expiresAt: new Date(now.getTime() + 30 * 86400_000).toISOString(),
          imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          verifyImmediately: true
        }
      });
      expect(docRes.statusCode).toBe(201);
      const vehRes = await app.inject({
        method: 'POST',
        url: '/api/staff/delivery/vehicles',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          branchId: branch.id,
          plateNumber: 'PP-2026',
          vehicleType: 'motorbike',
          makeModel: 'Honda PCX',
          status: 'active',
          assignedMembershipId: driverMemberId
        }
      });
      expect(vehRes.statusCode).toBe(201);
      const vehicleId = (vehRes.json() as { vehicle: { id: string } }).vehicle.id;
      const safetyRes = await app.inject({
        method: 'POST',
        url: '/api/staff/driver/safety-checks',
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { branchId: branch.id, vehicleId, passed: true, checklist: { brakes: true } }
      });
      expect(safetyRes.statusCode).toBe(201);
      const availRes = await app.inject({
        method: 'PATCH',
        url: '/api/staff/driver/availability',
        headers: { cookie: driverCookie, origin: 'http://localhost:5173' },
        payload: { availabilityStatus: 'available' }
      });
      expect(availRes.statusCode).toBe(200);

      // Open register session at branch via API so openedByUserId references real admin auth user
      const openRegRes = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { branchId: branch.id, registerCode: 'POS-01', openingFloatCents: 1000 }
      });
      expect(openRegRes.statusCode).toBe(201);
      const activeReg = (openRegRes.json() as { session: { id: string } }).session;

      // Customer creates delivery order & confirms COD
      const custCookie = await createCustomerGuestSession(app);
      const [prod] = await db.select().from(products).where(eq(products.slug, 'americano')).limit(1);
      const detail = (
        await app.inject({ method: 'GET', url: `/api/menu/${prod!.slug}?branchId=${branch.id}` })
      ).json().product as ProductDetailDto;
      const optIds = detail.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced)
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));
      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: custCookie },
        payload: { productId: detail.id, quantity: 2, optionValueIds: optIds, branchId: branch.id }
      });

      const qRes = await app.inject({
        method: 'POST',
        url: '/api/delivery/quote',
        headers: { cookie: custCookie },
        payload: { latitude: branch.latitude, longitude: branch.longitude }
      });
      const q = qRes.json() as {
        branchId: string;
        deliveryFeeCents: number;
        totalCents: number;
        quoteHash: string;
      };
      expect(q.branchId).toBe(branch.id);

      const createOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: custCookie },
        payload: {
          pickupName: 'COD Buyer',
          contactPhone: '+85512345678',
          fulfillmentMode: 'delivery',
          deliveryAddress: {
            label: 'Home',
            addressLine: 'St 240',
            latitude: branch.latitude,
            longitude: branch.longitude
          },
          expectedQuote: {
            branchId: q.branchId,
            deliveryFeeCents: q.deliveryFeeCents,
            totalCents: q.totalCents,
            quoteHash: q.quoteHash
          }
        }
      });
      expect(createOrderRes.statusCode).toBe(201);
      const orderId = (createOrderRes.json() as { order: { id: string; totalCents: number } }).order.id;
      const totalCents = (createOrderRes.json() as { order: { totalCents: number } }).order.totalCents;

      const codRes = await app.inject({
        method: 'POST',
        url: '/api/payments/cod/confirm',
        headers: { cookie: custCookie },
        payload: { orderId, note: 'Customer has exact cash' }
      });
      expect(codRes.statusCode).toBe(200);
      expect(codRes.json().order).toMatchObject({
        status: 'paid',
        isCod: true,
        codStatus: 'pending_collection',
        verificationStatus: 'unverified'
      });

      // Prep & dispatch
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'preparing' }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/orders/${orderId}/status`,
        headers: { cookie: adminCookie },
        payload: { status: 'ready_for_pickup' }
      });

      const assignRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/orders/${orderId}/assign`,
        headers: { cookie: adminCookie },
        payload: { membershipId: driverMemberId, vehicleId }
      });
      expect(assignRes.statusCode).toBe(200);
      const assignmentId = (assignRes.json() as { assignment: { id: string } }).assignment.id;

      for (const s of ['collected', 'en_route', 'arrived'] as const) {
        const adv = await app.inject({
          method: 'POST',
          url: `/api/staff/driver/jobs/${assignmentId}/status`,
          headers: { cookie: driverCookie },
          payload: { status: s }
        });
        expect(adv.statusCode).toBe(200);
      }

      const custOrderRes = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: custCookie }
      });
      const deliveryPinCode = (custOrderRes.json() as { order: { deliveryPinCode: string } }).order
        .deliveryPinCode;
      expect(deliveryPinCode).toMatch(/^\d{6}$/);

      // Completing without cash collection confirmation must fail 400
      const unconfirmedPin = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie },
        payload: { pinCode: deliveryPinCode }
      });
      expect(unconfirmedPin.statusCode).toBe(400);
      expect(unconfirmedPin.json().error.code).toBe('COD_COLLECTION_NOT_CONFIRMED');

      // Completing WITH cash collection confirmation succeeds & marks collected_by_driver
      const confirmedPin = await app.inject({
        method: 'POST',
        url: `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        headers: { cookie: driverCookie },
        payload: {
          pinCode: deliveryPinCode,
          codCollectedConfirmed: true,
          codCollectedAmountCents: totalCents
        }
      });
      expect(confirmedPin.statusCode).toBe(200);

      // Before cashier handover verification, pendingCodCount reflects unverified COD
      const preVerifyRep = (
        await app.inject({ method: 'GET', url: '/api/staff/reports/sales', headers: { cookie: adminCookie } })
      ).json().report as SalesAndPaymentsReportDto;
      expect(preVerifyRep.summary.pendingCodCount).toBe(1);
      expect(preVerifyRep.summary.pendingCodAmount?.usdCents).toBe(totalCents);

      // Cashier verifies cash handover at branch register
      const handoverRes = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/cod/${orderId}/verify-handover`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          receivedAmountCents: totalCents,
          registerSessionId: activeReg.id,
          note: 'Rider settled cash cleanly'
        }
      });
      expect(handoverRes.statusCode).toBe(200);
      expect(handoverRes.json().order).toMatchObject({
        codStatus: 'handed_over_verified',
        verificationStatus: 'staff_verified'
      });

      const cashMoves = await db
        .select()
        .from(posCashMovements)
        .where(and(eq(posCashMovements.orderId, orderId), eq(posCashMovements.movementType, 'cod_driver_handover')));
      expect(cashMoves).toHaveLength(1);
      expect(cashMoves[0]!.amountCents).toBe(totalCents);
    });

    it('3. enforces barista-defined default options and locked/unlocked option groups in combos', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const custCookie = await createCustomerGuestSession(app);

      const bundlesRes = await app.inject({ method: 'GET', url: '/api/bundles' });
      const bundle = (bundlesRes.json() as { bundles: ProductBundleDto[] }).bundles[0]!;
      const drinkSlot = bundle.slots[0]!;
      const defaultDrinkItem = drinkSlot.items[0]!;

      const prodDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${defaultDrinkItem.productSlug}` })
      ).json().product as ProductDetailDto;

      const sizeGroup = prodDetail.optionGroups.find((g) => g.code === 'size')!;
      const milkGroup = prodDetail.optionGroups.find((g) => g.code === 'milk')!;
      const nonDefaultMilk = milkGroup.values.find((v) => v.id !== milkGroup.defaultOptionValueId) ?? milkGroup.values[1]!;
      const nonDefaultSize = sizeGroup.values.find((v) => v.id !== sizeGroup.defaultOptionValueId) ?? sizeGroup.values[1]!;

      // Build barista defaults + unlock ONLY sizeGroup (milkGroup stays locked!)
      const defaultOptIds = prodDetail.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced)
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));

      const updatedSlots = bundle.slots.map((slot, sIdx) => ({
        slotCode: slot.slotCode,
        slotName: slot.slotName,
        minSelect: slot.minSelect,
        maxSelect: slot.maxSelect,
        sortOrder: sIdx,
        items: slot.items.map((it, iIdx) => ({
          productId: it.productId,
          isDefault: it.isDefault,
          surchargeCents: it.surchargeCents,
          allowModifiers: true,
          defaultOptionValueIds: it.id === defaultDrinkItem.id ? defaultOptIds : [],
          unlockedOptionGroupIds: it.id === defaultDrinkItem.id ? [sizeGroup.id] : [],
          sortOrder: iIdx
        }))
      }));

      const patchBundleRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/bundles/${bundle.id}`,
        headers: { cookie: adminCookie },
        payload: { slots: updatedSlots }
      });
      expect(patchBundleRes.statusCode).toBe(200);

      // Re-fetch bundle so we use the newly generated slot IDs
      const refreshedBundles = (await app.inject({ method: 'GET', url: '/api/bundles' })).json()
        .bundles as Array<{
        id: string;
        slots: Array<{ id: string; items: Array<{ id: string; productId: string; productSlug: string }> }>;
      }>;
      const refreshedBundle = refreshedBundles.find((b) => b.id === bundle.id)!;
      const updatedDrinkSlot = refreshedBundle.slots[0]!;
      const updatedSecondSlot = refreshedBundle.slots[1]!;

      const secondProdDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${updatedSecondSlot.items[0]!.productSlug}` })
      ).json().product as ProductDetailDto;
      const secondOptIds = secondProdDetail.optionGroups
        .filter((g) => g.isRequired && !g.onlyWhenIced)
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));

      // Attempt to change LOCKED milkGroup -> 400 COMBO_OPTION_LOCKED
      const changedMilkOptIds = defaultOptIds.map((id) =>
        milkGroup.values.some((v) => v.id === id) ? nonDefaultMilk.id : id
      );
      const lockedAttempt = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: custCookie },
        payload: {
          bundleId: bundle.id,
          quantity: 1,
          selections: [
            { slotId: updatedDrinkSlot.id, productId: defaultDrinkItem.productId, optionValueIds: changedMilkOptIds },
            { slotId: updatedSecondSlot.id, productId: updatedSecondSlot.items[0]!.productId, optionValueIds: secondOptIds }
          ]
        }
      });
      expect(lockedAttempt.statusCode).toBe(400);
      expect(lockedAttempt.json().error.code).toBe('COMBO_OPTION_LOCKED');

      // Changing UNLOCKED sizeGroup while keeping locked groups at barista default -> 201
      const changedSizeOptIds = defaultOptIds.map((id) =>
        sizeGroup.values.some((v) => v.id === id) ? nonDefaultSize.id : id
      );
      const unlockedAttempt = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: custCookie },
        payload: {
          bundleId: bundle.id,
          quantity: 1,
          selections: [
            { slotId: updatedDrinkSlot.id, productId: defaultDrinkItem.productId, optionValueIds: changedSizeOptIds },
            { slotId: updatedSecondSlot.id, productId: updatedSecondSlot.items[0]!.productId, optionValueIds: secondOptIds }
          ]
        }
      });
      expect(unlockedAttempt.statusCode).toBe(201);
      const unlockedCart = unlockedAttempt.json().cart as CartDto;
      const unlockedDrinkItem = unlockedCart.items.find(
        (it) => it.productId === defaultDrinkItem.productId
      )!;

      // PATCH /api/cart/items/:itemId blocks tampering with locked milkGroup -> 400 COMBO_OPTION_LOCKED
      const patchLockedRes = await app.inject({
        method: 'PATCH',
        url: `/api/cart/items/${unlockedDrinkItem.id}`,
        headers: { cookie: custCookie },
        payload: { optionValueIds: changedMilkOptIds }
      });
      expect(patchLockedRes.statusCode).toBe(400);
      expect(patchLockedRes.json().error.code).toBe('COMBO_OPTION_LOCKED');

      // PATCH /api/cart/items/:itemId allows changing unlocked sizeGroup while keeping locked groups untouched -> 200
      const revertedSizeOptIds = defaultOptIds;
      const patchUnlockedRes = await app.inject({
        method: 'PATCH',
        url: `/api/cart/items/${unlockedDrinkItem.id}`,
        headers: { cookie: custCookie },
        payload: { optionValueIds: revertedSizeOptIds }
      });
      expect(patchUnlockedRes.statusCode).toBe(200);
    });

    it('4. allows bagging and ordering allowModifiers=false combos with barista defaults, while blocking custom item edits', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const custCookie = await createCustomerGuestSession(app);

      const bundlesRes = await app.inject({ method: 'GET', url: '/api/bundles' });
      const bundle = (bundlesRes.json() as { bundles: ProductBundleDto[] }).bundles[0]!;
      const lockedSlots = bundle.slots.map((slot, sIdx) => ({
        slotCode: slot.slotCode,
        slotName: slot.slotName,
        minSelect: slot.minSelect,
        maxSelect: slot.maxSelect,
        sortOrder: sIdx,
        items: slot.items.map((it, iIdx) => ({
          productId: it.productId,
          isDefault: it.isDefault,
          surchargeCents: it.surchargeCents,
          allowModifiers: false,
          defaultOptionValueIds: [],
          unlockedOptionGroupIds: [],
          sortOrder: iIdx
        }))
      }));

      const patchBundleRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/bundles/${bundle.id}`,
        headers: { cookie: adminCookie },
        payload: { slots: lockedSlots }
      });
      expect(patchBundleRes.statusCode).toBe(200);

      const refreshedBundles = (await app.inject({ method: 'GET', url: '/api/bundles' })).json()
        .bundles as ProductBundleDto[];
      const refreshedBundle = refreshedBundles.find((b) => b.id === bundle.id)!;

      const addLockedRes = await app.inject({
        method: 'POST',
        url: '/api/cart/bundles',
        headers: { cookie: custCookie },
        payload: {
          bundleId: refreshedBundle.id,
          quantity: 1,
          selections: refreshedBundle.slots.map((slot) => ({
            slotId: slot.id,
            productId: (slot.items.find((i) => i.isDefault) ?? slot.items[0]!).productId
          }))
        }
      });
      expect(addLockedRes.statusCode).toBe(201);
      const addedCart = addLockedRes.json().cart as CartDto;
      expect(addedCart.items.length).toBe(refreshedBundle.slots.length);
      expect(addedCart.items.every((it) => it.isValid && it.unavailableReason === null)).toBe(true);
      const firstBundleItem = addedCart.items[0]!;
      expect(firstBundleItem.options.length).toBeGreaterThan(0);

      const getCartRes = await app.inject({
        method: 'GET',
        url: '/api/cart',
        headers: { cookie: custCookie }
      });
      expect(getCartRes.statusCode).toBe(200);
      const hydratedCart = getCartRes.json().cart as CartDto;
      expect(hydratedCart.items.every((it) => it.isValid && it.unavailableReason === null)).toBe(true);

      // Attempting to edit custom modifiers on the locked combo item is rejected cleanly
      const firstDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${firstBundleItem.productSlug}` })
      ).json().product as ProductDetailDto;
      const sizeGroup = firstDetail.optionGroups.find((g) => g.code === 'size')!;
      const altSize = sizeGroup.values.find((v) => v.id !== sizeGroup.defaultOptionValueId) ?? sizeGroup.values[1]!;
      const customIds = firstBundleItem.options.map((o) =>
        sizeGroup.values.some((v) => v.id === o.optionValueId) ? altSize.id : o.optionValueId
      );
      const patchItemRes = await app.inject({
        method: 'PATCH',
        url: `/api/cart/items/${firstBundleItem.id}`,
        headers: { cookie: custCookie },
        payload: { optionValueIds: customIds }
      });
      expect(patchItemRes.statusCode).toBe(400);
      expect(patchItemRes.json().error.code).toBe('MODIFIERS_NOT_ALLOWED');

      // Customer can check out with the locked-modifier combo in bag
      const createOrderRes = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: custCookie },
        payload: {
          pickupName: 'Combo Buyer',
          contactPhone: '+85512345679',
          fulfillmentMode: 'pickup'
        }
      });
      expect(createOrderRes.statusCode).toBe(201);
    });
  }
);
