import crypto from 'node:crypto';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { reconcileDomain1State } from '../src/db/backfillPlatformTenancy.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { mediaAssets } from '../src/db/catalogRecipesSchema.js';
import { driverDocuments } from '../src/db/deliveryLogisticsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { merchantMemberships, merchantRoles } from '../src/db/platformTenancySchema.js';
import { checklistRunItems, checklistRuns, checklistTemplates, checklistTemplateVersions, staffPrivateMediaFiles } from '../src/db/staffOpsSchema.js';
import { pickupLocations, products } from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import type { EmailSender } from '../src/lib/email.js';
import { evaluateRoleMutationWithOpa } from '../src/modules/access/opaEngine.js';
import { generateTotpCode } from '../src/modules/auth/sessionAndMfa.js';
import { resolveSelfPunchOccurredAt } from '../src/modules/staffOps/attendance.js';
import {
  parseCutluyWebhookPayload,
  type CutluyGateway,
  type CutluyPaymentData,
  type CutluyUsageData,
  type CutluyWebhookEvent,
  type CutluyWebhookEventType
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
  genericEmails: Array<{ to: string; subject: string; text: string }> = [];
  async sendVerificationEmail() {}
  async sendPasswordResetEmail() {}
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
      id: `pi_sec_${this.counter}`,
      clientSecret: `pi_sec_${this.counter}_secret`,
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
}

class FakeCutluyGateway implements CutluyGateway {
  isConfigured() {
    return true;
  }
  async createPayment(): Promise<CutluyPaymentData> {
    return {
      id: 'cutluy_sec_1',
      status: 'pending',
      amount: '5.00',
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_sec_1',
      qrString: '000201cutluy_sec_1'
    };
  }
  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    return {
      id: paymentId,
      status: 'pending',
      amount: '5.00',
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
    const secret = params.webhookSecret ?? 'cutluy_whsec_sec_test';
    const expected = crypto.createHmac('sha256', secret).update(params.rawBody).digest('hex');
    if (params.signatureHeader !== `v1=${expected}`) {
      throw new Error('Invalid test CutLuy signature.');
    }
    return parseCutluyWebhookPayload(params.rawBody, params.eventHeader);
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

describe('CutLuy signed webhook parser regression', () => {
  it('rejects unsigned X-CutLuy-Event header mismatch against signed payload type', () => {
    const rawBody = Buffer.from(
      JSON.stringify({
        id: 'evt_1',
        type: 'payment.scanned',
        payment: { id: 'pay_1', status: 'scanned', amount: '5.00', currency: 'USD' }
      }),
      'utf8'
    );
    expect(() => parseCutluyWebhookPayload(rawBody, 'payment.completed')).toThrow(
      /disagrees with signed payload/i
    );
  });

  it('uses signed body type when X-CutLuy-Event header is omitted', () => {
    const rawBody = Buffer.from(
      JSON.stringify({
        id: 'evt_2',
        type: 'payment.scanned',
        payment: { id: 'pay_2', status: 'scanned', amount: '5.00', currency: 'USD' }
      }),
      'utf8'
    );
    const parsed = parseCutluyWebhookPayload(rawBody);
    expect(parsed.type).toBe('payment.scanned');
  });
});

describe('Security hardening unit regressions', () => {
  it('rejects forged self-punch timestamps in production while allowing test fixtures in test env', () => {
    const now = new Date('2026-11-25T10:00:00.000Z');
    const pastIso = '2026-11-25T05:00:00.000Z';

    expect(() => resolveSelfPunchOccurredAt(pastIso, now, 'production')).toThrow(
      /current server time/i
    );
    expect(resolveSelfPunchOccurredAt(undefined, now, 'production')).toEqual(now);
    expect(resolveSelfPunchOccurredAt('2026-11-25T10:00:30.000Z', now, 'production')).toEqual(now);
    expect(resolveSelfPunchOccurredAt(pastIso, now, 'test').toISOString()).toBe(pastIso);
  });

  it('OPA policy blocks self-promotion to merchant_owner via assign_member', async () => {
    const decision = await evaluateRoleMutationWithOpa({
      operation: 'assign_member',
      isSelfTarget: true,
      roleChanged: true,
      targetRoleKey: 'merchant_owner'
    });
    expect(decision.allow).toBe(false);
    expect(decision.denyCode).toBe('CANNOT_SELF_DEMOTE_OR_DISABLE');
  });
});

describe.skipIf(!isSafeTestDatabase(TEST_DATABASE_URL))(
  'Security Audit Regressions (Real PostgreSQL)',
  () => {
    let env: AppEnv;
    let db: AppDb;
    let pool: ReturnType<typeof createDb>['pool'];
    let app: FastifyInstance;
    let emailSender: FakeEmailSender;

    beforeAll(async () => {
      await runMigrations(TEST_DATABASE_URL!);
      env = parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL!,
        FRONTEND_ORIGIN: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STRIPE_SECRET_KEY: 'sk_test_sec_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_sec_integration',
        CUTLUY_API_KEY: 'cutluy_key_sec_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_sec_test',
        TELEGRAM_BOT_TOKEN: '123456:sec_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeTestBot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_sec_test',
        BETTER_AUTH_SECRET: 'test-sec-better-auth-secret-32chars!',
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
      app = await buildApp({
        env,
        db,
        emailSender,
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
      emailSender.genericEmails = [];
      await db.execute(sql`
        TRUNCATE TABLE
          auth_rate_limits,
          email_otp_tokens,
          user_mfa_configs,
          audit_logs,
          staff_private_media_files,
          media_assets,
          cart_item_options,
          cart_items,
          carts,
          order_item_options,
          order_items,
          orders,
          merchants,
          sessions,
          customers,
          auth_sessions,
          auth_accounts,
          auth_users
        RESTART IDENTITY CASCADE
      `);
      await seedDatabase(db, env);
      await reconcileDomain1State(db);
    });

    it('enforces MFA on staff login and blocks unauthenticated/unverified MFA reset', async () => {
      const adminCookie1 = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);

      const setupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/setup',
        headers: { cookie: adminCookie1, origin: 'http://localhost:5173' }
      });
      expect(setupRes.statusCode).toBe(200);
      const { secret } = setupRes.json() as { secret: string };

      const confirmRes = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/confirm',
        headers: { cookie: adminCookie1, origin: 'http://localhost:5173' },
        payload: { code: generateTotpCode(secret) }
      });
      expect(confirmRes.statusCode).toBe(200);

      // Attempting to reset MFA without current TOTP code must be rejected with 403
      const resetBlocked = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/setup',
        headers: { cookie: adminCookie1, origin: 'http://localhost:5173' },
        payload: {}
      });
      expect(resetBlocked.statusCode).toBe(403);
      expect(resetBlocked.json().error.code).toBe('MFA_ALREADY_ENABLED');

      // Fresh login without MFA verification must be blocked from staff endpoints
      const adminCookie2 = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const blockedStaffMe = await app.inject({
        method: 'GET',
        url: '/api/auth/staff/me',
        headers: { cookie: adminCookie2 }
      });
      expect(blockedStaffMe.statusCode).toBe(403);
      expect(blockedStaffMe.json().error.code).toBe('MFA_REQUIRED');

      // Verifying MFA unlocks the session
      const verifyMfa = await app.inject({
        method: 'POST',
        url: '/api/auth/mfa/verify',
        headers: { cookie: adminCookie2, origin: 'http://localhost:5173' },
        payload: { code: generateTotpCode(secret) }
      });
      expect(verifyMfa.statusCode).toBe(200);

      const allowedStaffMe = await app.inject({
        method: 'GET',
        url: '/api/auth/staff/me',
        headers: { cookie: adminCookie2 }
      });
      expect(allowedStaffMe.statusCode).toBe(200);
    });

    it('blocks access to non-checklist private media via checklist evidence endpoint and catalog media mutations', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const [branch] = await db
        .select({ id: pickupLocations.id })
        .from(pickupLocations)
        .limit(1);

      const [privateAsset] = await db
        .insert(mediaAssets)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          folder: 'checklists',
          title: 'Private Driver License',
          altText: 'Driver license',
          originalUrl: 'private://driver-doc-1'
        })
        .returning();

      await db.insert(staffPrivateMediaFiles).values({
        merchantId: KAMPOT_MERCHANT_ID,
        assetId: privateAsset!.id,
        branchId: branch!.id,
        branchOwnershipStatus: 'verified',
        storageMode: 'db_private',
        mimeType: 'image/png',
        contentBase64:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      });

      // Checklist evidence endpoint must reject assets not linked to checklistRunItems
      const checklistEvRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/checklists/evidence/${privateAsset!.id}`,
        headers: { cookie: adminCookie }
      });
      expect(checklistEvRes.statusCode).toBe(404);

      // Catalog media PATCH / DELETE must never touch folder = 'checklists'
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/media/${privateAsset!.id}`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { folder: 'drinks' }
      });
      expect(patchRes.statusCode).toBe(404);

      const deleteRes = await app.inject({
        method: 'DELETE',
        url: `/api/staff/media/${privateAsset!.id}?force=true`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' }
      });
      expect(deleteRes.statusCode).toBe(404);
    });

    it('blocks guest cart merge IDOR without the guest session cookie', async () => {
      const [branch] = await db.select({ id: pickupLocations.id }).from(pickupLocations).limit(1);
      const [drink] = await db.select({ id: products.id }).from(products).limit(1);

      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/auth/guest',
        payload: { displayName: 'Victim Guest' }
      });
      expect(guestRes.statusCode).toBe(201);
      const guestId = guestRes.json().customer.id as string;
      const guestCookie = extractCookieHeader(guestRes.headers['set-cookie']);

      await app.inject({
        method: 'POST',
        url: '/api/cart/items',
        headers: { cookie: guestCookie },
        payload: { productId: drink!.id, branchId: branch!.id, quantity: 1, optionValueIds: [] }
      });

      // Attacker customer tries to steal victim guest cart without victim guest cookie
      const attackerSignUp = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { email: 'attacker@coffee.local', password: 'TestUser#2026!', name: 'Attacker' }
      });
      expect(attackerSignUp.statusCode).toBe(200);
      const attackerCookie = extractCookieHeader(attackerSignUp.headers['set-cookie']);

      const stolenMerge = await app.inject({
        method: 'POST',
        url: '/api/cart/merge',
        headers: { cookie: attackerCookie, origin: 'http://localhost:5173' },
        payload: { guestCustomerId: guestId, branchId: branch!.id }
      });
      expect(stolenMerge.statusCode).toBe(403);
      expect(stolenMerge.json().error.code).toBe('GUEST_SESSION_PROOF_REQUIRED');
    });

    it('enforces atomic 5-attempt lockout on concurrent email OTP verifications', async () => {
      const otpSend = await app.inject({
        method: 'POST',
        url: '/api/auth/otp/send',
        payload: { email: 'concurrent-otp@coffee.local', purpose: 'login' }
      });
      expect(otpSend.statusCode).toBe(200);
      const realCode = emailSender.genericEmails.at(-1)?.text.match(/\b(\d{6})\b/)?.[1];
      const wrongCode = realCode === '000000' ? '111111' : '000000';

      // Fire 6 concurrent bad guesses
      const attempts = await Promise.all(
        Array.from({ length: 6 }, () =>
          app.inject({
            method: 'POST',
            url: '/api/auth/otp/verify',
            payload: { email: 'concurrent-otp@coffee.local', code: wrongCode }
          })
        )
      );
      expect(attempts.every((r) => r.statusCode === 401)).toBe(true);

      // Even the real code must now be locked out (attemptCount >= 5)
      const afterLockout = await app.inject({
        method: 'POST',
        url: '/api/auth/otp/verify',
        payload: { email: 'concurrent-otp@coffee.local', code: realCode }
      });
      expect(afterLockout.statusCode).toBe(401);
    });

    it('blocks privilege escalation, driver onboarding QR takeover, cross-domain media leaks, and unscoped equipment overview', async () => {
      const adminCookie = await signInWeb(app, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      expect(branches.length).toBeGreaterThanOrEqual(2);
      const branchA = branches[0]!;
      const branchB = branches[1]!;

      const [ownerRole] = await db
        .select()
        .from(merchantRoles)
        .where(eq(merchantRoles.roleKey, 'merchant_owner'))
        .limit(1);
      const [ownerMembership] = await db
        .select()
        .from(merchantMemberships)
        .where(eq(merchantMemberships.email, env.SEED_ADMIN_EMAIL))
        .limit(1);

      // Owner creates a branch-scoped HR/fleet manager with merchant.team.manage + delivery.fleet.manage on branchA only
      const hrRoleRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          name: 'Branch HR & Fleet',
          permissions: ['merchant.team.manage', 'delivery.fleet.manage', 'catalog.read']
        }
      });
      expect(hrRoleRes.statusCode).toBe(201);
      const hrRoleId = hrRoleRes.json().role.id as string;

      const hrCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: {
          email: 'branch-hr@coffee.local',
          displayName: 'Branch HR',
          password: 'HrPassword#2026!',
          role: 'staff',
          roleKey: hrRoleRes.json().role.roleKey,
          branchScopeMode: 'selected_branches',
          branchIds: [branchA.id],
          isActive: true
        }
      });
      expect(hrCreateRes.statusCode).toBe(201);
      const hrUserId = hrCreateRes.json().user.id as string;
      const hrCookie = await signInWeb(app, 'branch-hr@coffee.local', 'HrPassword#2026!');

      // 1. Self-promotion to merchant_owner must be rejected on PATCH /api/staff/users/:userId & POST /api/staff/roles/:roleId/members
      const selfPromoteUserRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/users/${hrUserId}`,
        headers: { cookie: hrCookie, origin: 'http://localhost:5173' },
        payload: { roleKey: 'merchant_owner', branchScopeMode: 'all_branches' }
      });
      expect([400, 403]).toContain(selfPromoteUserRes.statusCode);

      const selfPromoteRoleRes = await app.inject({
        method: 'POST',
        url: `/api/staff/roles/${ownerRole!.id}/members`,
        headers: { cookie: hrCookie, origin: 'http://localhost:5173' },
        payload: { userId: hrUserId }
      });
      expect([400, 403]).toContain(selfPromoteRoleRes.statusCode);

      // 2. Branch-scoped HR manager cannot reset merchant_owner password or assign another branch
      const ownerPasswordHijack = await app.inject({
        method: 'PATCH',
        url: `/api/staff/users/${ownerMembership!.authUserId}`,
        headers: { cookie: hrCookie, origin: 'http://localhost:5173' },
        payload: { password: 'HijackedPassword#2026!' }
      });
      expect(ownerPasswordHijack.statusCode).toBe(403);

      const crossBranchCreate = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { cookie: hrCookie, origin: 'http://localhost:5173' },
        payload: {
          email: 'cross-branch@coffee.local',
          displayName: 'Cross Branch',
          password: 'UserPass#2026!',
          role: 'staff',
          roleKey: 'barista',
          branchScopeMode: 'selected_branches',
          branchIds: [branchB.id],
          isActive: true
        }
      });
      expect(crossBranchCreate.statusCode).toBe(403);

      // 3. Driver onboarding QR must reject owner/non-driver targets
      const qrForOwner = await app.inject({
        method: 'POST',
        url: `/api/staff/delivery/drivers/${ownerMembership!.id}/onboarding-qr`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' }
      });
      expect(qrForOwner.statusCode).toBe(403);

      // 4. Equipment overview without ?branchId must respect selected_branches scope
      const equipRes = await app.inject({
        method: 'GET',
        url: '/api/staff/equipment/overview',
        headers: { cookie: hrCookie }
      });
      expect(equipRes.statusCode).toBe(200);
      expect(equipRes.json().overview.branchId).toBe(branchA.id);

      // 5. Cross-domain private media isolation (checklist linking driver document & delivery reading checklist media)
      const [hrMembership] = await db
        .select()
        .from(merchantMemberships)
        .where(eq(merchantMemberships.authUserId, hrUserId))
        .limit(1);

      const [driverAsset] = await db
        .insert(mediaAssets)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          folder: 'checklists',
          title: 'Driver License',
          altText: 'Driver License',
          mimeType: 'image/png',
          byteSize: 10,
          originalUrl: 'private://driver-license'
        })
        .returning();
      const [driverPriv] = await db
        .insert(staffPrivateMediaFiles)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          assetId: driverAsset!.id,
          branchId: branchA.id,
          branchOwnershipStatus: 'verified',
          storageMode: 'db_private',
          mimeType: 'image/png',
          contentBase64:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
        })
        .returning();
      await db.insert(driverDocuments).values({
        merchantId: KAMPOT_MERCHANT_ID,
        membershipId: hrMembership!.id,
        branchId: branchA.id,
        documentType: 'drivers_license',
        documentNumberMasked: 'DL-***123',
        privateMediaId: driverPriv!.id
      });

      const [tpl] = await db
        .insert(checklistTemplates)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          code: 'OPEN-SEC-TEST',
          title: 'Opening Check',
          checklistType: 'opening'
        })
        .returning();
      const [tplVer] = await db
        .insert(checklistTemplateVersions)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          templateId: tpl!.id,
          versionNumber: 1,
          sopBodyEn: 'Verify counter',
          itemsJson: [{ itemKey: 'step-1', label: 'Verify counter', requiresEvidence: true, sortOrder: 0 }]
        })
        .returning();
      const [run] = await db
        .insert(checklistRuns)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: branchA.id,
          templateId: tpl!.id,
          templateVersionId: tplVer!.id,
          templateVersionNumber: 1,
          sopBodyEnSnapshot: 'Verify counter',
          localRunDate: '2026-11-25',
          dueAt: new Date('2026-11-25T12:00:00.000Z')
        })
        .returning();
      await db.insert(checklistRunItems).values({
        merchantId: KAMPOT_MERCHANT_ID,
        runId: run!.id,
        itemKey: 'step-1',
        labelSnapshot: 'Verify counter',
        sortOrder: 0,
        requiresEvidence: true
      });

      const crossLinkRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/checklists/runs/${run!.id}/items/step-1`,
        headers: { cookie: adminCookie, origin: 'http://localhost:5173' },
        payload: { isCompleted: true, evidenceMediaAssetId: driverAsset!.id }
      });
      expect(crossLinkRes.statusCode).toBe(403);
      expect(crossLinkRes.json().error.code).toBe('MEDIA_DOMAIN_MISMATCH');

      // Delivery private-media endpoint must reject an unlinked checklist private media ID
      const [checklistOnlyAsset] = await db
        .insert(mediaAssets)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          folder: 'checklists',
          title: 'Checklist Only',
          altText: 'Checklist Only',
          mimeType: 'image/png',
          byteSize: 10,
          originalUrl: 'private://checklist-only'
        })
        .returning();
      const [checklistOnlyPriv] = await db
        .insert(staffPrivateMediaFiles)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          assetId: checklistOnlyAsset!.id,
          branchId: branchA.id,
          branchOwnershipStatus: 'verified',
          storageMode: 'db_private',
          mimeType: 'image/png',
          contentBase64:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
        })
        .returning();

      const deliveryReadChecklistRes = await app.inject({
        method: 'GET',
        url: `/api/staff/delivery/private-media/${checklistOnlyPriv!.id}`,
        headers: { cookie: hrCookie }
      });
      expect(deliveryReadChecklistRes.statusCode).toBe(404);
      expect(hrRoleId).toBeTruthy();
    });
  }
);
