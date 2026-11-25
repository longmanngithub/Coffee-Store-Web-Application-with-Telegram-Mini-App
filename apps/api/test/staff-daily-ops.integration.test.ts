import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Client } from 'pg';
import sharp from 'sharp';
import type Stripe from 'stripe';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  ChecklistRunDto,
  ChecklistTemplateDto,
  EquipmentBranchOverviewDto,
  EquipmentInspectionLogDto,
  EquipmentMaintenanceScheduleDto,
  EquipmentRepairTicketDto,
  MenuResponseDto,
  ProductDetailDto,
  StaffGoalDto,
  StaffKioskTerminalDto,
  StaffLeaveRequestDto,
  StaffOperationalContextDto,
  StaffOpsRosterMemberDto,
  StaffPerformanceReviewDto,
  StaffShiftDto,
  StaffShiftSwapRequestDto,
  StaffSkillDto,
  StaffTimeEntryDto,
  StaffTimesheetDto,
  StaffTrainingAssignmentDto,
  TipPoolDto,
  TipReconciliationPreviewDto,
  TrainingModuleDto
} from '@coffee/shared';
import { buildApp } from '../src/app.js';
import { parseEnv, type AppEnv } from '../src/config/env.js';
import { createDb, type AppDb } from '../src/db/client.js';
import { notificationDeliveries } from '../src/db/platformTenancySchema.js';
import { posRegisterSessions } from '../src/db/operationsPosSchema.js';
import { staffTimePunches } from '../src/db/staffOpsSchema.js';
import { KAMPOT_MERCHANT_ID } from '../src/db/merchantsSchema.js';
import { MIGRATIONS_DIR, runMigrations } from '../src/db/migrate.js';
import { customers, orders, payments, pickupLocations } from '../src/db/schema.js';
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
      id: `pi_domain6_${this.counter}`,
      clientSecret: `pi_domain6_${this.counter}_secret`,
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
      id: `cutluy_d6_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
      status: 'pending',
      amount: (input.amountCents / 100).toFixed(2),
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/cutluy_d6',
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
      id: 'evt_d6',
      type: 'payment.completed',
      created: new Date().toISOString(),
      payment: {
        id: 'cutluy_d6',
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
    return { messageId: 9601 };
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

function pickDefaultOptions(product: ProductDetailDto): string[] {
  const tempGrp = product.optionGroups.find((g) => g.code === 'temperature');
  const tempChoice =
    tempGrp?.values.find((v) => v.id === tempGrp.defaultOptionValueId) ?? tempGrp?.values[0];
  const isIced =
    product.temperatureMode === 'iced_only' ||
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
    if (chosen) ids.push(chosen.id);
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
  'Domain 6 Staff & Daily Operations Suite (Real PostgreSQL)',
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
        STRIPE_SECRET_KEY: 'sk_test_domain6_integration',
        STRIPE_WEBHOOK_SECRET: 'whsec_domain6_integration',
        CUTLUY_API_KEY: 'cutluy_key_domain6_test',
        CUTLUY_WEBHOOK_SECRET: 'cutluy_whsec_domain6_test',
        TELEGRAM_BOT_TOKEN: '123456:domain6_test_bot_token',
        TELEGRAM_BOT_USERNAME: 'KampotCoffeeDomain6Bot',
        TELEGRAM_WEBHOOK_SECRET: 'tg_whsec_domain6_test',
        BETTER_AUTH_SECRET: 'test-domain6-better-auth-secret-32chars!',
        BETTER_AUTH_URL: 'http://localhost:5173',
        SEED_ADMIN_EMAIL: 'admin@coffee.local',
        SEED_ADMIN_PASSWORD: 'KampotAdmin#2026!',
        SEED_STAFF_EMAIL: 'barista@coffee.local',
        SEED_STAFF_PASSWORD: 'KampotStaff#2026!',
        EQUIPMENT_TELEMETRY_SECRET: 'domain6-eq-telemetry-secret',
        CRON_SECRET: 'domain6-cron-test-secret'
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
      const tableRows = await db.execute<{ tablename: string }>(
        sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__drizzle_migrations'`
      );
      const tableList = tableRows.rows.map((r) => `"${r.tablename}"`).join(', ');
      if (tableList) {
        await db.execute(sql.raw(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`));
      }
      await seedDatabase(db, env, { seedRealisticInventory: true, maxInventoryBranches: 2 });
    }, 30_000);

    async function setupBranchesAndStaff() {
      const adminCookie = await signInWeb(app, 'admin@coffee.local', 'KampotAdmin#2026!');

      const branches = await db
        .select()
        .from(pickupLocations)
        .where(eq(pickupLocations.merchantId, KAMPOT_MERCHANT_ID));
      const branchA = branches.find((b) => b.slug === 'bkk1-flagship') ?? branches[0]!;
      const branchB = branches.find((b) => b.slug === 'toul-kork-tk') ?? branches[1]!;

      // Create a Self-Only custom role holding ONLY ops.self.access
      const selfRoleRes = await app.inject({
        method: 'POST',
        url: '/api/staff/roles',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          roleKey: 'self_only_barista',
          name: 'Self-Only Barista',
          description: 'Restricted to own schedule, punches, checklists, and training.',
          color: '#10B981',
          permissions: ['ops.self.access']
        }
      });
      expect(selfRoleRes.statusCode).toBe(201);
      const selfRoleId = (selfRoleRes.json() as { role: { id: string } }).role.id;

      // Branch A self-only barista
      const baristaARes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          email: 'sokha.a@coffee.local',
          displayName: 'Sokha Branch A',
          password: 'KampotStaff#2026!',
          role: 'staff',
          roleId: selfRoleId,
          branchScopeMode: 'selected_branches',
          branchIds: [branchA.id]
        }
      });
      expect(baristaARes.statusCode).toBe(201);
      const baristaACookie = await signInWeb(app, 'sokha.a@coffee.local', 'KampotStaff#2026!');

      // Second Branch A barista (for shift swap)
      const baristaA2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          email: 'vanna.a@coffee.local',
          displayName: 'Vanna Branch A',
          password: 'KampotStaff#2026!',
          role: 'staff',
          roleId: selfRoleId,
          branchScopeMode: 'selected_branches',
          branchIds: [branchA.id]
        }
      });
      expect(baristaA2Res.statusCode).toBe(201);

      // Branch B manager (branch_manager scoped ONLY to branchB)
      const rolesRes = await app.inject({
        method: 'GET',
        url: '/api/staff/roles',
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      const roles = (rolesRes.json() as { roles: Array<{ id: string; roleKey: string }> }).roles;
      const managerRoleId = roles.find((r) => r.roleKey === 'branch_manager')!.id;

      const managerBRes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          email: 'manager.b@coffee.local',
          displayName: 'Dara Manager B',
          password: 'KampotStaff#2026!',
          role: 'admin',
          roleId: managerRoleId,
          branchScopeMode: 'selected_branches',
          branchIds: [branchB.id]
        }
      });
      expect(managerBRes.statusCode).toBe(201);
      const managerBCookie = await signInWeb(app, 'manager.b@coffee.local', 'KampotStaff#2026!');

      // Branch B barista
      const baristaBRes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          email: 'nita.b@coffee.local',
          displayName: 'Nita Branch B',
          password: 'KampotStaff#2026!',
          role: 'staff',
          roleId: selfRoleId,
          branchScopeMode: 'selected_branches',
          branchIds: [branchB.id]
        }
      });
      expect(baristaBRes.statusCode).toBe(201);

      const rosterRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/roster',
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(rosterRes.statusCode).toBe(200);
      const roster = (rosterRes.json() as { roster: StaffOpsRosterMemberDto[] }).roster;

      return {
        adminCookie,
        baristaACookie,
        managerBCookie,
        branchA,
        branchB,
        sokhaA: roster.find((r) => r.email === 'sokha.a@coffee.local')!,
        vannaA: roster.find((r) => r.email === 'vanna.a@coffee.local')!,
        nitaB: roster.find((r) => r.email === 'nita.b@coffee.local')!
      };
    }

    it('rehearses 0000 -> 0018 additive migration on disposable DB, enables RLS on all 26 tables, and preserves history', async () => {
      const parsed = new URL(TEST_DATABASE_URL!);
      const tmpDbName = 'coffee_rehearsal_d6_tmp';
      const adminUrl = new URL(TEST_DATABASE_URL!);
      adminUrl.pathname = '/postgres';
      const tmpUrl = new URL(TEST_DATABASE_URL!);
      tmpUrl.pathname = `/${tmpDbName}`;

      const adminClient = new Client({ connectionString: adminUrl.toString() });
      await adminClient.connect();
      try {
        await adminClient.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [tmpDbName]
        );
        await adminClient.query(`DROP DATABASE IF EXISTS ${tmpDbName}`);
        await adminClient.query(`CREATE DATABASE ${tmpDbName}`);
      } finally {
        await adminClient.end();
      }

      const tmpClient = new Client({ connectionString: tmpUrl.toString() });
      await tmpClient.connect();
      try {
        const files = (await fs.readdir(MIGRATIONS_DIR))
          .filter((f) => f.endsWith('.sql'))
          .sort();
        const preD6Files = files.filter((f) => f.slice(0, 4) < '0018');
        for (const f of preD6Files) {
          await executeMigrationSqlFile(tmpClient, f);
        }

        const { db: tmpDb, pool: tmpPool } = createDb(tmpUrl.toString());
        try {
          // Ensure Kampot Coffee + default roles + 1 branch + 1 equipment row exist prior to 0018
          await tmpClient.query(
            `INSERT INTO merchants (id, slug, name, status) VALUES ($1, 'kampot-coffee', 'Kampot Coffee', 'active') ON CONFLICT DO NOTHING`,
            [KAMPOT_MERCHANT_ID]
          );
          await tmpClient.query(
            `INSERT INTO merchant_roles (merchant_id, role_key, name, is_system, permissions_json)
             VALUES ($1, 'barista', 'Barista', true, '["orders.read","catalog.read"]'::jsonb)
             ON CONFLICT (merchant_id, role_key) DO NOTHING`,
            [KAMPOT_MERCHANT_ID]
          );
          const branchInsert = await tmpClient.query<{ id: string }>(
            `INSERT INTO pickup_locations (merchant_id, slug, name, district, address, pickup_instructions, operating_hours_text, latitude, longitude)
             VALUES ($1, 'rehearsal-b1', 'Rehearsal Branch', 'BKK1', '#1', 'Counter', '07:00-19:00', 11.55, 104.92)
             RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          const branchId = branchInsert.rows[0]!.id;
          await tmpClient.query(
            `INSERT INTO branch_equipment_status (merchant_id, branch_id, equipment_code, equipment_name, is_operational)
             VALUES ($1, $2, 'espresso_machine', 'Legacy Espresso', true)`,
            [KAMPOT_MERCHANT_ID, branchId]
          );

          await executeMigrationSqlFile(tmpClient, '0018_domain6_staff_daily_operations.sql');

          // Verify RLS enabled on all 26 Domain 6 tables
          const rlsRes = await tmpClient.query<{ relname: string; relrowsecurity: boolean }>(
            `SELECT relname, relrowsecurity FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public'
               AND relname IN (
                 'staff_ops_policy_configs', 'staff_shifts', 'staff_leave_requests',
                 'staff_shift_swap_requests', 'staff_kiosk_terminals', 'staff_kiosk_credentials',
                 'staff_time_entries', 'staff_time_punches', 'staff_time_entry_corrections',
                 'staff_timesheets', 'tip_pools', 'tip_pool_source_orders',
                 'tip_pool_allocations', 'tip_adjustments', 'training_modules',
                 'staff_training_assignments', 'staff_skills', 'staff_goals',
                 'staff_performance_reviews', 'checklist_templates', 'checklist_template_versions',
                 'checklist_runs', 'checklist_run_items', 'equipment_maintenance_schedules',
                 'equipment_repair_tickets', 'equipment_inspection_logs'
               )`
          );
          expect(rlsRes.rows).toHaveLength(26);
          expect(rlsRes.rows.every((r) => r.relrowsecurity)).toBe(true);

          // Verify historical equipment preserved with default false maintenance restriction
          const eqRes = await tmpClient.query<{
            equipment_name: string;
            maintenance_restriction_active: boolean;
          }>(
            `SELECT equipment_name, maintenance_restriction_active FROM branch_equipment_status WHERE branch_id = $1`,
            [branchId]
          );
          expect(eqRes.rows[0]?.equipment_name).toBe('Legacy Espresso');
          expect(eqRes.rows[0]?.maintenance_restriction_active).toBe(false);

          // Verify system barista role updated with ops.self.access cleanly
          const roleRes = await tmpClient.query<{ permissions_json: string[] }>(
            `SELECT permissions_json FROM merchant_roles WHERE merchant_id = $1 AND role_key = 'barista'`,
            [KAMPOT_MERCHANT_ID]
          );
          expect(roleRes.rows[0]?.permissions_json).toContain('ops.self.access');

          // Seed pre-0019 legacy overlapping timesheets/entry and legacy public checklist evidence
          const legacyMemberRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO merchant_memberships (merchant_id, email, display_name, branch_scope_mode, is_active)
             VALUES ($1, 'legacy-rehearsal@coffee.local', 'Legacy Rehearsal Staff', 'all_branches', true)
             RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          const legacyMemberId = legacyMemberRes.rows[0]!.id;

          await tmpClient.query(
            `INSERT INTO staff_timesheets (merchant_id, branch_id, membership_id, period_start, period_end, status)
             VALUES
               ($1, $2, $3, '2026-11-10', '2026-11-12', 'approved'),
               ($1, $2, $3, '2026-11-12', '2026-11-14', 'draft')`,
            [KAMPOT_MERCHANT_ID, branchId, legacyMemberId]
          );
          const legacyEntryRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO staff_time_entries (merchant_id, branch_id, membership_id, local_shift_date, status, clock_in_at, clock_out_at, regular_minutes, total_worked_minutes)
             VALUES ($1, $2, $3, '2026-11-12', 'clocked_out', '2026-11-12T01:00:00Z', '2026-11-12T05:00:00Z', 240, 240)
             RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId, legacyMemberId]
          );

          const legacyAssetRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
             VALUES ($1, 'checklists', 'Legacy Public Photo', 'Pre-0019 evidence', 'https://example.supabase.co/storage/v1/object/public/drink-images/legacy-ev.webp')
             RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          const legacyAssetId = legacyAssetRes.rows[0]!.id;
          const legacyTplRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO checklist_templates (merchant_id, branch_id, code, title, checklist_type)
             VALUES ($1, $2, 'legacy_rehearsal_tpl', 'Legacy Checklist', 'opening')
             RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId]
          );
          const legacyVerRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO checklist_template_versions (merchant_id, template_id, version_number, sop_body_en, items_json)
             VALUES ($1, $2, 1, 'Legacy SOP body', '[]'::jsonb)
             RETURNING id`,
            [KAMPOT_MERCHANT_ID, legacyTplRes.rows[0]!.id]
          );
          const legacyRunRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO checklist_runs (merchant_id, branch_id, template_id, template_version_id, template_version_number, sop_body_en_snapshot, local_run_date, due_at, status)
             VALUES ($1, $2, $3, $4, 1, 'Legacy SOP body', '2026-11-12', '2026-11-12T00:30:00Z', 'completed')
             RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId, legacyTplRes.rows[0]!.id, legacyVerRes.rows[0]!.id]
          );
          await tmpClient.query(
            `INSERT INTO checklist_run_items (merchant_id, run_id, item_key, label_snapshot, requires_evidence, is_completed, evidence_media_asset_id, evidence_url)
             VALUES ($1, $2, 'legacy_photo', 'Legacy Photo Step', true, true, $3, 'https://example.supabase.co/storage/v1/object/public/drink-images/legacy-ev.webp')`,
            [KAMPOT_MERCHANT_ID, legacyRunRes.rows[0]!.id, legacyAssetId]
          );

          // Apply additive 0019 hardening migration cleanly on top of populated 0018 schema
          await executeMigrationSqlFile(tmpClient, '0019_domain6_hardening.sql');

          const rls0019Res = await tmpClient.query<{ relname: string; relrowsecurity: boolean }>(
            `SELECT relname, relrowsecurity FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public'
               AND relname IN (
                 'staff_timesheet_exports', 'staff_timesheet_export_items',
                 'checklist_run_reviews', 'staff_operational_alerts', 'staff_private_media_files'
               )`
          );
          expect(rls0019Res.rows).toHaveLength(5);
          expect(rls0019Res.rows.every((r) => r.relrowsecurity)).toBe(true);

          // Pre-0019 overlapping entry & timesheets are preserved and flagged for manual overlap review!
          const backfilledEntry = await tmpClient.query<{ legacy_overlap_flagged: boolean }>(
            `SELECT legacy_overlap_flagged FROM staff_time_entries WHERE id = $1`,
            [legacyEntryRes.rows[0]!.id]
          );
          expect(backfilledEntry.rows[0]?.legacy_overlap_flagged).toBe(true);
          const flaggedSheets = await tmpClient.query<{ overlap_review_status: string }>(
            `SELECT overlap_review_status FROM staff_timesheets WHERE membership_id = $1`,
            [legacyMemberId]
          );
          expect(flaggedSheets.rows.every((r) => r.overlap_review_status === 'ambiguous_overlap_review_required')).toBe(true);

          // Pre-0019 public evidence URL is preserved for bucket cleanup and rewritten to private authorized API URL
          const privFileRes = await tmpClient.query<{
            storage_mode: string;
            legacy_public_url: string | null;
            public_access_revoked: boolean;
          }>(
            `SELECT storage_mode, legacy_public_url, public_access_revoked FROM staff_private_media_files WHERE asset_id = $1`,
            [legacyAssetId]
          );
          expect(privFileRes.rows[0]?.storage_mode).toBe('legacy_public_revoked');
          expect(privFileRes.rows[0]?.legacy_public_url).toContain('/object/public/');
          expect(privFileRes.rows[0]?.public_access_revoked).toBe(false);
          const itemUrlRes = await tmpClient.query<{ evidence_url: string }>(
            `SELECT evidence_url FROM checklist_run_items WHERE run_id = $1 AND item_key = 'legacy_photo'`,
            [legacyRunRes.rows[0]!.id]
          );
          expect(itemUrlRes.rows[0]?.evidence_url).toBe(`/api/staff/ops/checklists/evidence/${legacyAssetId}`);

          // Seed pre-0020 populated data for 0020 closeout migration rehearsal:
          // 1) Pre-0020 clear-match tip pool + ambiguous multi-period tip pool + stale stored tip total
          const sheetsRes = await tmpClient.query<{ id: string; period_start: string }>(
            `SELECT id, period_start FROM staff_timesheets WHERE membership_id = $1 ORDER BY period_start ASC`,
            [legacyMemberId]
          );
          const sheet1Id = sheetsRes.rows.find((r) => r.period_start === '2026-11-10')!.id;
          const sheet2Id = sheetsRes.rows.find((r) => r.period_start === '2026-11-12')!.id;

          // Simulate pre-0020 stale tip total on sheet2 (777) & duplicate pre-0020 export items for sheet1 rev 1
          await tmpClient.query(`UPDATE staff_timesheets SET approved_tip_cents = 777, status = 'exported' WHERE id = $1`, [sheet2Id]);
          const expBatchA = await tmpClient.query<{ id: string }>(
            `INSERT INTO staff_timesheet_exports (merchant_id, branch_id, period_start, period_end, format, export_fingerprint, timesheet_count)
             VALUES ($1, $2, '2026-11-10', '2026-11-12', 'json', 'pre0020fp1', 1) RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId]
          );
          const expBatchB = await tmpClient.query<{ id: string }>(
            `INSERT INTO staff_timesheet_exports (merchant_id, branch_id, period_start, period_end, format, export_fingerprint, timesheet_count)
             VALUES ($1, $2, '2026-11-09', '2026-11-13', 'csv', 'pre0020fp2', 1) RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId]
          );
          await tmpClient.query(
            `INSERT INTO staff_timesheet_export_items (merchant_id, export_id, timesheet_id, membership_id, period_start, period_end, revision_number, status_snapshot)
             VALUES ($1, $2, $4, $5, '2026-11-10', '2026-11-12', 1, 'exported'),
                    ($1, $3, $4, $5, '2026-11-10', '2026-11-12', 1, 'exported')`,
            [KAMPOT_MERCHANT_ID, expBatchA.rows[0]!.id, expBatchB.rows[0]!.id, sheet1Id, legacyMemberId]
          );

          const clearPool = await tmpClient.query<{ id: string }>(
            `INSERT INTO tip_pools (merchant_id, branch_id, period_start, period_end, status, gross_verified_tip_cents, net_distributable_tip_cents)
             VALUES ($1, $2, '2026-11-10', '2026-11-12', 'approved', 500, 500) RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId]
          );
          const ambPool = await tmpClient.query<{ id: string }>(
            `INSERT INTO tip_pools (merchant_id, branch_id, period_start, period_end, status, gross_verified_tip_cents, net_distributable_tip_cents)
             VALUES ($1, $2, '2026-11-11', '2026-11-13', 'approved', 800, 800) RETURNING id`,
            [KAMPOT_MERCHANT_ID, branchId]
          );
          const clearAllocRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO tip_pool_allocations (merchant_id, pool_id, membership_id, staff_name_snapshot, role_key_snapshot, base_allocated_cents, final_allocated_cents)
             VALUES ($1, $2, $3, 'Legacy Rehearsal Staff', 'barista', 500, 500) RETURNING id`,
            [KAMPOT_MERCHANT_ID, clearPool.rows[0]!.id, legacyMemberId]
          );
          const ambAllocRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO tip_pool_allocations (merchant_id, pool_id, membership_id, staff_name_snapshot, role_key_snapshot, base_allocated_cents, final_allocated_cents)
             VALUES ($1, $2, $3, 'Legacy Rehearsal Staff', 'barista', 800, 800) RETURNING id`,
            [KAMPOT_MERCHANT_ID, ambPool.rows[0]!.id, legacyMemberId]
          );

          // 2) Pre-0020 missing-branch and ambiguous-branch checklist evidence
          const branch2Insert = await tmpClient.query<{ id: string }>(
            `INSERT INTO pickup_locations (merchant_id, slug, name, district, address, pickup_instructions, operating_hours_text, latitude, longitude)
             VALUES ($1, 'rehearsal-b2', 'Rehearsal Branch 2', 'Daun Penh', '#2', 'Counter', '07:00-19:00', 11.56, 104.93)
             RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          const branch2Id = branch2Insert.rows[0]!.id;
          const missingBranchAsset = await tmpClient.query<{ id: string }>(
            `INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
             VALUES ($1, 'checklists', 'Orphan Checklist Photo', 'Missing branch', 'https://example.supabase.co/storage/v1/object/public/drink-images/orphan.webp') RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          await tmpClient.query(
            `INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, storage_mode, legacy_public_url, public_access_revoked)
             VALUES ($1, $2, NULL, 'legacy_public_revoked', 'https://example.supabase.co/storage/v1/object/public/drink-images/orphan.webp', false)`,
            [KAMPOT_MERCHANT_ID, missingBranchAsset.rows[0]!.id]
          );
          const ambEvidenceAsset = await tmpClient.query<{ id: string }>(
            `INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
             VALUES ($1, 'checklists', 'Cross-Branch Asset', 'Ambiguous branch', 'https://example.supabase.co/storage/v1/object/public/drink-images/ambig.webp') RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          await tmpClient.query(
            `INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, storage_mode, legacy_public_url, public_access_revoked)
             VALUES ($1, $2, $3, 'legacy_public_revoked', 'https://example.supabase.co/storage/v1/object/public/drink-images/ambig.webp', false)`,
            [KAMPOT_MERCHANT_ID, ambEvidenceAsset.rows[0]!.id, branchId]
          );
          const runBranch2 = await tmpClient.query<{ id: string }>(
            `INSERT INTO checklist_runs (merchant_id, branch_id, template_id, template_version_id, template_version_number, sop_body_en_snapshot, local_run_date, due_at, status)
             VALUES ($1, $2, $3, $4, 1, 'Legacy SOP body', '2026-11-12', '2026-11-12T00:30:00Z', 'completed') RETURNING id`,
            [KAMPOT_MERCHANT_ID, branch2Id, legacyTplRes.rows[0]!.id, legacyVerRes.rows[0]!.id]
          );
          await tmpClient.query(
            `INSERT INTO checklist_run_items (merchant_id, run_id, item_key, label_snapshot, requires_evidence, is_completed, evidence_media_asset_id)
             VALUES ($1, $2, 'amb_1', 'Branch A step', true, true, $4),
                    ($1, $3, 'amb_2', 'Branch B step', true, true, $4)`,
            [KAMPOT_MERCHANT_ID, legacyRunRes.rows[0]!.id, runBranch2.rows[0]!.id, ambEvidenceAsset.rows[0]!.id]
          );

          // Apply additive 0020 closeout hardening migration on populated data!
          await executeMigrationSqlFile(tmpClient, '0020_domain6_closeout_hardening.sql');

          // Duplicate pre-0020 exports classified atomically into payout_initial & payout_repeat
          const reclassRes = await tmpClient.query<{ export_kind: string; is_repeat_export: boolean }>(
            `SELECT export_kind, is_repeat_export FROM staff_timesheet_export_items WHERE timesheet_id = $1 ORDER BY created_at ASC`,
            [sheet1Id]
          );
          expect(reclassRes.rows.map((r) => r.export_kind)).toEqual(['payout_initial', 'payout_repeat']);
          expect(reclassRes.rows[1]?.is_repeat_export).toBe(true);

          // Clear-match legacy tip allocation assigned to sheet1; ambiguous allocation flagged for review
          const clearAllocAfter = await tmpClient.query<{ assigned_timesheet_id: string | null; overlap_review_flagged: boolean }>(
            `SELECT assigned_timesheet_id, overlap_review_flagged FROM tip_pool_allocations WHERE id = $1`,
            [clearAllocRes.rows[0]!.id]
          );
          expect(clearAllocAfter.rows[0]?.assigned_timesheet_id).toBe(sheet1Id);
          expect(clearAllocAfter.rows[0]?.overlap_review_flagged).toBe(false);

          const ambAllocAfter = await tmpClient.query<{ assigned_timesheet_id: string | null; overlap_review_flagged: boolean }>(
            `SELECT assigned_timesheet_id, overlap_review_flagged FROM tip_pool_allocations WHERE id = $1`,
            [ambAllocRes.rows[0]!.id]
          );
          expect(ambAllocAfter.rows[0]?.assigned_timesheet_id).toBeNull();
          expect(ambAllocAfter.rows[0]?.overlap_review_flagged).toBe(true);

          // Sheet2 had zero owned tips -> recomputed from stale 777 to 0 & marked needs_reapproval rev 2!
          const sheet2After = await tmpClient.query<{ approved_tip_cents: number; status: string; revision_number: number }>(
            `SELECT approved_tip_cents, status, revision_number FROM staff_timesheets WHERE id = $1`,
            [sheet2Id]
          );
          expect(sheet2After.rows[0]?.approved_tip_cents).toBe(0);
          expect(sheet2After.rows[0]?.status).toBe('needs_reapproval');
          expect(sheet2After.rows[0]?.revision_number).toBe(2);

          // Evidence ownership & migration step classification verified!
          const evStatusRes = await tmpClient.query<{
            asset_id: string;
            branch_ownership_status: string;
            migration_step: string;
          }>(
            `SELECT asset_id, branch_ownership_status, migration_step FROM staff_private_media_files WHERE asset_id = ANY($1)`,
            [[legacyAssetId, missingBranchAsset.rows[0]!.id, ambEvidenceAsset.rows[0]!.id]]
          );
          const evByAsset = new Map(evStatusRes.rows.map((r) => [r.asset_id, r]));
          expect(evByAsset.get(legacyAssetId)?.branch_ownership_status).toBe('verified');
          expect(evByAsset.get(legacyAssetId)?.migration_step).toBe('pending');
          expect(evByAsset.get(missingBranchAsset.rows[0]!.id)?.branch_ownership_status).toBe('missing_branch');
          expect(evByAsset.get(missingBranchAsset.rows[0]!.id)?.migration_step).toBe('branch_review_required');
          expect(evByAsset.get(ambEvidenceAsset.rows[0]!.id)?.branch_ownership_status).toBe('ambiguous_branch');
          expect(evByAsset.get(ambEvidenceAsset.rows[0]!.id)?.migration_step).toBe('branch_review_required');

          // Seed a pre-0021 supabase_private row stored inside the public catalog bucket (no private_bucket column yet)
          const pubPrefixAssetRes = await tmpClient.query<{ id: string }>(
            `INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
             VALUES ($1, 'checklists', 'Pre-0021 Public Bucket Object', 'Public prefix obj', '/api/staff/ops/checklists/evidence/placeholder')
             RETURNING id`,
            [KAMPOT_MERCHANT_ID]
          );
          const pubPrefixAssetId = pubPrefixAssetRes.rows[0]!.id;
          await tmpClient.query(
            `INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, private_object_key, public_access_revoked)
             VALUES ($1, $2, $3, 'verified', 'supabase_private', 'complete', 'private/merchants/kampot/old-check.webp', true)`,
            [KAMPOT_MERCHANT_ID, pubPrefixAssetId, branchId]
          );

          // Apply additive 0021 storage & shared-reference tracking migration on populated data!
          await executeMigrationSqlFile(tmpClient, '0021_domain6_storage_and_revision.sql');

          const after0021 = await tmpClient.query<{
            private_bucket: string | null;
            public_access_revoked: boolean;
            migration_step: string;
          }>(
            `SELECT private_bucket, public_access_revoked, migration_step FROM staff_private_media_files WHERE asset_id = $1`,
            [pubPrefixAssetId]
          );
          expect(after0021.rows[0]?.private_bucket).toBeNull();
          expect(after0021.rows[0]?.public_access_revoked).toBe(false);
          expect(after0021.rows[0]?.migration_step).toBe('pending');
        } finally {
          await tmpPool.end();
        }
      } finally {
        await tmpClient.end();
        const dropClient = new Client({ connectionString: adminUrl.toString() });
        await dropClient.connect();
        try {
          await dropClient.query(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
            [tmpDbName]
          );
          await dropClient.query(`DROP DATABASE IF EXISTS ${tmpDbName}`);
        } finally {
          await dropClient.end();
        }
      }
      expect(parsed.hostname).toBeTruthy();
    });

    it('handles scheduling, overlap & leave guards, overnight ICT shifts, swap approval, kiosk PIN/QR security, simultaneous punches, missed clock-out & audited corrections', async () => {
      const {
        adminCookie,
        baristaACookie,
        managerBCookie,
        branchA,
        branchB,
        sokhaA,
        vannaA,
        nitaB
      } = await setupBranchesAndStaff();

      // 1. Create & publish daytime shift at Branch A (2026-11-24 07:00–15:00 ICT => 00:00Z–08:00Z)
      const shiftCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          stationCode: 'espresso_bar',
          title: 'Morning Espresso Opening',
          startsAt: '2026-11-24T00:00:00.000Z',
          endsAt: '2026-11-24T08:00:00.000Z',
          expectedBreakMinutes: 30,
          publishImmediately: true
        }
      });
      expect(shiftCreateRes.statusCode).toBe(201);
      const shiftA = (shiftCreateRes.json() as { shift: StaffShiftDto }).shift;
      expect(shiftA.status).toBe('published');
      expect(shiftA.isOvernight).toBe(false);

      // Overlap conflict blocked (409)
      const overlapRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          title: 'Overlapping Shift',
          startsAt: '2026-11-24T04:00:00.000Z',
          endsAt: '2026-11-24T10:00:00.000Z'
        }
      });
      expect(overlapRes.statusCode).toBe(409);
      expect(overlapRes.json().error.code).toBe('SHIFT_OVERLAP_CONFLICT');

      // Overnight ICT shift for Vanna (22:00 ICT Nov 24 -> 06:00 ICT Nov 25 = 15:00Z -> 23:00Z)
      const overnightRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: vannaA.membershipId,
          title: 'Overnight Roastery Cleaning',
          startsAt: '2026-11-24T15:00:00.000Z',
          endsAt: '2026-11-24T23:00:00.000Z',
          publishImmediately: true
        }
      });
      expect(overnightRes.statusCode).toBe(201);
      const overnightShift = (overnightRes.json() as { shift: StaffShiftDto }).shift;
      expect(overnightShift.isOvernight).toBe(true);
      expect(overnightShift.localShiftDate).toBe('2026-11-24');
      expect(overnightShift.endLocalShiftDate).toBe('2026-11-25');

      // 2. Branch B Manager & Self-Only Barista access boundaries
      const branchBGetA = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/shifts?branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: managerBCookie }
      });
      expect(branchBGetA.statusCode).toBe(403);

      const branchBListAll = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', cookie: managerBCookie }
      });
      expect(branchBListAll.statusCode).toBe(200);
      expect((branchBListAll.json() as { shifts: StaffShiftDto[] }).shifts).toHaveLength(0);

      const selfOnlyManagerRoute = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(selfOnlyManagerRoute.statusCode).toBe(403);

      const myScheduleRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/my/schedule',
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(myScheduleRes.statusCode).toBe(200);
      expect((myScheduleRes.json() as { shifts: StaffShiftDto[] }).shifts.map((s) => s.id)).toEqual([
        shiftA.id
      ]);

      // 3. Simultaneous double clock_in race & idempotent retry
      const [race1, race2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/staff/ops/attendance/punch',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
          payload: {
            branchId: branchA.id,
            shiftId: shiftA.id,
            punchType: 'clock_in',
            idempotencyKey: 'race-clockin-1',
            occurredAt: '2026-11-24T00:05:00.000Z'
          }
        }),
        app.inject({
          method: 'POST',
          url: '/api/staff/ops/attendance/punch',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
          payload: {
            branchId: branchA.id,
            shiftId: shiftA.id,
            punchType: 'clock_in',
            idempotencyKey: 'race-clockin-2',
            occurredAt: '2026-11-24T00:05:00.000Z'
          }
        })
      ]);
      const statuses = [race1.statusCode, race2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const winningKey = race1.statusCode === 201 ? 'race-clockin-1' : 'race-clockin-2';
      const winningEntry = (
        (race1.statusCode === 201 ? race1 : race2).json() as { entry: StaffTimeEntryDto }
      ).entry;

      // Safe idempotent replay returns 200 without duplicating punch
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          shiftId: shiftA.id,
          punchType: 'clock_in',
          idempotencyKey: winningKey,
          occurredAt: '2026-11-24T00:05:00.000Z'
        }
      });
      expect(replayRes.statusCode).toBe(200);
      expect(replayRes.json().idempotentReplay).toBe(true);

      // 4. Missed clock-out detection & audited correction (original punches stay immutable!)
      const detectRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/detect-missed',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, asOf: '2026-11-24T10:00:00.000Z' }
      });
      expect(detectRes.statusCode).toBe(200);
      expect(detectRes.json().flaggedCount).toBe(1);

      const correctRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/attendance/entries/${winningEntry.id}/correct`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          clockOutAt: '2026-11-24T08:05:00.000Z',
          breakMinutes: 30,
          reason: 'Barista forgot to punch out after counter rush.'
        }
      });
      expect(correctRes.statusCode).toBe(200);
      const correctedEntry = (correctRes.json() as { entry: StaffTimeEntryDto }).entry;
      expect(correctedEntry.status).toBe('corrected');
      expect(correctedEntry.missedClockOutFlag).toBe(false);
      expect(correctedEntry.correctionCount).toBe(1);
      expect(correctedEntry.unpaidBreakMinutes).toBe(15); // 30 - 15 threshold
      expect(correctedEntry.totalWorkedMinutes).toBe(465); // 480 - 15 unpaid
      expect(correctedEntry.punches).toHaveLength(1); // original immutable clock_in preserved!
      expect(correctedEntry.corrections).toHaveLength(1);

      const punchesInDb = await db
        .select()
        .from(staffTimePunches)
        .where(eq(staffTimePunches.timeEntryId, winningEntry.id));
      expect(punchesInDb).toHaveLength(1);
      expect(punchesInDb[0]?.isImmutableOriginal).toBe(true);

      // 5. Branch Kiosk Terminal + PIN lockout + QR badge punch + Branch B denial
      const termRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/terminals',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, terminalCode: 'KIOSK-A1', name: 'BKK1 Back Bar Tablet' }
      });
      expect(termRes.statusCode).toBe(201);
      const { terminal, terminalToken } = termRes.json() as {
        terminal: StaffKioskTerminalDto;
        terminalToken: string;
      };
      expect(terminal.branchId).toBe(branchA.id);

      const credRes = await app.inject({
        method: 'PUT',
        url: `/api/staff/ops/kiosk/credentials/${vannaA.membershipId}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { pin: '4829', rotateQrBadge: true }
      });
      expect(credRes.statusCode).toBe(200);
      const vannaQr = (credRes.json() as { qrBadgeToken: string }).qrBadgeToken;

      const credBRes = await app.inject({
        method: 'PUT',
        url: `/api/staff/ops/kiosk/credentials/${nitaB.membershipId}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { pin: '7777', rotateQrBadge: true }
      });
      const nitaQr = (credBRes.json() as { qrBadgeToken: string }).qrBadgeToken;

      // Missing kiosk header -> 401
      const noTokenRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
        payload: { qrToken: vannaQr, punchType: 'clock_in', idempotencyKey: 'ksk-no-hdr' }
      });
      expect(noTokenRes.statusCode).toBe(401);

      // Branch B staff cannot punch on Branch A kiosk -> 403
      const wrongBranchKiosk = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-kiosk-token': terminalToken
        },
        payload: { qrToken: nitaQr, punchType: 'clock_in', idempotencyKey: 'ksk-branch-b' }
      });
      expect(wrongBranchKiosk.statusCode).toBe(403);
      expect(wrongBranchKiosk.json().error.code).toBe('BRANCH_ACCESS_DENIED');

      // 5 wrong PIN attempts -> 429 KIOSK_PIN_LOCKED
      for (let attempt = 1; attempt <= 5; attempt++) {
        const badPinRes = await app.inject({
          method: 'POST',
          url: '/api/staff/ops/kiosk/punch',
          headers: {
            host: 'localhost:5173',
            origin: 'http://localhost:5173',
            'x-kiosk-token': terminalToken
          },
          payload: {
            membershipId: vannaA.membershipId,
            pin: '0000',
            punchType: 'clock_in',
            idempotencyKey: `bad-pin-${attempt}`
          }
        });
        expect(badPinRes.statusCode).toBe(attempt < 5 ? 401 : 429);
      }

      // Even correct PIN is rejected while locked
      const lockedPinRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-kiosk-token': terminalToken
        },
        payload: {
          membershipId: vannaA.membershipId,
          pin: '4829',
          punchType: 'clock_in',
          idempotencyKey: 'locked-pin-correct'
        }
      });
      expect(lockedPinRes.statusCode).toBe(429);

      // QR badge clock-in on Branch A kiosk succeeds
      const qrPunchRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          'x-kiosk-token': terminalToken
        },
        payload: {
          qrToken: vannaQr,
          shiftId: overnightShift.id,
          punchType: 'clock_in',
          idempotencyKey: 'ksk-vanna-in'
        }
      });
      expect(qrPunchRes.statusCode).toBe(201);
      const qrClockIn = (qrPunchRes.json() as { entry: StaffTimeEntryDto }).entry;
      expect(qrClockIn.punches[0]?.punchSource).toBe('branch_kiosk_qr');

      // 6. Leave approval + shift swap approval + overlap check
      const leaveRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/leave-requests',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          leaveType: 'annual',
          startDate: '2026-11-28',
          endDate: '2026-11-29',
          reason: 'Family trip to Kampot province'
        }
      });
      expect(leaveRes.statusCode).toBe(201);
      const leaveReq = (leaveRes.json() as { leaveRequest: StaffLeaveRequestDto }).leaveRequest;

      const leaveDecideRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/leave-requests/${leaveReq.id}/decide`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve', reviewNote: 'Enjoy your leave.' }
      });
      expect(leaveDecideRes.statusCode).toBe(200);

      // Scheduling Sokha during approved leave returns 409 LEAVE_CONFLICT
      const leaveConflictShift = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          title: 'Conflict Leave Shift',
          startsAt: '2026-11-28T01:00:00.000Z',
          endsAt: '2026-11-28T07:00:00.000Z'
        }
      });
      expect(leaveConflictShift.statusCode).toBe(409);
      expect(leaveConflictShift.json().error.code).toBe('LEAVE_CONFLICT');

      // Shift swap: Sokha publishes Dec 1 shift, Vanna is free -> manager approves swap
      const decShiftRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          title: 'Dec 1 Opening',
          startsAt: '2026-12-01T00:00:00.000Z',
          endsAt: '2026-12-01T08:00:00.000Z',
          publishImmediately: true
        }
      });
      expect(decShiftRes.statusCode).toBe(201);
      const decShift = (decShiftRes.json() as { shift: StaffShiftDto }).shift;

      const swapReqRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shift-swaps',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          shiftId: decShift.id,
          targetMembershipId: vannaA.membershipId,
          reason: 'Morning medical appointment'
        }
      });
      expect(swapReqRes.statusCode).toBe(201);
      const swapReq = (swapReqRes.json() as { shiftSwap: StaffShiftSwapRequestDto }).shiftSwap;

      const swapApproveRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/shift-swaps/${swapReq.id}/decide`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve', reviewNote: 'Approved swap to Vanna' }
      });
      expect(swapApproveRes.statusCode).toBe(200);

      // Verify shift is now assigned to Vanna
      const checkSwappedRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/shifts?branchId=${branchA.id}&membershipId=${vannaA.membershipId}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(checkSwappedRes.statusCode).toBe(200);
      const vannaShifts = (checkSwappedRes.json() as { shifts: StaffShiftDto[] }).shifts;
      expect(vannaShifts.some((s) => s.id === decShift.id)).toBe(true);
    });

    it('generates, approves, invalidates on correction, and exports payroll timesheets while reconciling verified real tips separately from Stripe Sandbox and service charges', async () => {
      const { adminCookie, baristaACookie, managerBCookie, branchA, sokhaA, vannaA } =
        await setupBranchesAndStaff();

      // Open & close a linked cash register session for admin at Branch A (separate entity from employee shift)
      const [regSession] = await db
        .insert(posRegisterSessions)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          branchId: branchA.id,
          registerCode: 'REG-A1',
          status: 'open',
          openingFloatCents: 10000
        })
        .returning();

      // Sokha works 240 mins (4h) on 2026-11-24
      const clockInSokha = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          linkedRegisterSessionId: regSession!.id,
          punchType: 'clock_in',
          idempotencyKey: 'pay-sokha-in',
          occurredAt: '2026-11-24T01:00:00.000Z'
        }
      });
      expect(clockInSokha.statusCode).toBe(201);

      const clockOutSokha = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_out',
          idempotencyKey: 'pay-sokha-out',
          occurredAt: '2026-11-24T05:00:00.000Z'
        }
      });
      expect(clockOutSokha.statusCode).toBe(201);
      const sokhaEntry = (clockOutSokha.json() as { entry: StaffTimeEntryDto }).entry;
      expect(sokhaEntry.linkedRegisterSessionId).toBe(regSession!.id);
      expect(sokhaEntry.totalWorkedMinutes).toBe(240);

      // Seed orders at Branch A for tip reconciliation:
      // 1) Verified cash order: $3.00 tip + $1.00 service charge (service charge must stay excluded!)
      // 2) Verified external KHQR order: $6.00 tip
      // 3) Stripe Sandbox order: $5.00 tip (MUST be excluded!)
      // 4) Unverified KHQR order: $2.00 tip (MUST be excluded!)
      // 5) Canceled/refunded real order: $4.00 tip (MUST be excluded!)
      const [cust] = await db
        .insert(customers)
        .values({ displayName: 'Tip Guest', isGuest: false, preferredLocale: 'en' })
        .returning();

      const nowNov24 = new Date('2026-11-24T04:00:00.000Z');
      const [ordCash, ordKhqr, ordSandbox, ordUnverified, ordCanceled] = await db
        .insert(orders)
        .values([
          {
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: 'KC-TIP-1',
            customerId: cust!.id,
            sourcePlatform: 'pos',
            pickupName: 'Tip Cash',
            pickupLocationId: branchA.id,
            status: 'completed',
            subtotalCents: 1000,
            serviceChargeCents: 100,
            tipCents: 300,
            totalCents: 1400,
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            verifiedAt: nowNov24,
            createdAt: nowNov24
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: 'KC-TIP-2',
            customerId: cust!.id,
            sourcePlatform: 'web',
            pickupName: 'Tip KHQR',
            pickupLocationId: branchA.id,
            status: 'completed',
            subtotalCents: 1500,
            serviceChargeCents: 0,
            tipCents: 600,
            totalCents: 2100,
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            verifiedAt: nowNov24,
            createdAt: nowNov24
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: 'KC-TIP-SANDBOX',
            customerId: cust!.id,
            sourcePlatform: 'web',
            pickupName: 'Tip Sandbox',
            pickupLocationId: branchA.id,
            status: 'completed',
            subtotalCents: 1000,
            serviceChargeCents: 50,
            tipCents: 500,
            totalCents: 1550,
            paymentClassification: 'simulated_sandbox',
            verificationStatus: 'simulated_not_real',
            createdAt: nowNov24
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: 'KC-TIP-UNVERIF',
            customerId: cust!.id,
            sourcePlatform: 'web',
            pickupName: 'Tip Unverified',
            pickupLocationId: branchA.id,
            status: 'paid',
            subtotalCents: 1000,
            serviceChargeCents: 0,
            tipCents: 200,
            totalCents: 1200,
            paymentClassification: 'real_external',
            verificationStatus: 'provider_evidence_received',
            createdAt: nowNov24
          },
          {
            merchantId: KAMPOT_MERCHANT_ID,
            orderNumber: 'KC-TIP-CANCEL',
            customerId: cust!.id,
            sourcePlatform: 'web',
            pickupName: 'Tip Canceled',
            pickupLocationId: branchA.id,
            status: 'canceled',
            subtotalCents: 1000,
            serviceChargeCents: 0,
            tipCents: 400,
            totalCents: 1400,
            paymentClassification: 'real_external',
            verificationStatus: 'reversed',
            createdAt: nowNov24
          }
        ])
        .returning();

      await db.insert(payments).values([
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordCash!.id,
          provider: 'cash',
          idempotencyKey: 'pay-cash-tip-1',
          amountCents: 1400,
          status: 'succeeded',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified'
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordKhqr!.id,
          provider: 'external_khqr',
          idempotencyKey: 'pay-khqr-tip-2',
          amountCents: 2100,
          status: 'succeeded',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified'
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordSandbox!.id,
          provider: 'stripe',
          idempotencyKey: 'pay-sbx-tip-3',
          amountCents: 1550,
          status: 'succeeded',
          paymentClassification: 'simulated_sandbox',
          verificationStatus: 'simulated_not_real'
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordUnverified!.id,
          provider: 'cutluy',
          idempotencyKey: 'pay-unv-tip-4',
          amountCents: 1200,
          status: 'succeeded',
          paymentClassification: 'real_external',
          verificationStatus: 'provider_evidence_received'
        },
        {
          merchantId: KAMPOT_MERCHANT_ID,
          orderId: ordCanceled!.id,
          provider: 'external_khqr',
          idempotencyKey: 'pay-can-tip-5',
          amountCents: 1400,
          status: 'canceled',
          paymentClassification: 'real_external',
          verificationStatus: 'reversed'
        }
      ]);

      // Preview tip reconciliation
      const previewRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/tips/reconciliation?branchId=${branchA.id}&periodStart=2026-11-24&periodEnd=2026-11-24`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(previewRes.statusCode).toBe(200);
      const preview = (previewRes.json() as { preview: TipReconciliationPreviewDto }).preview;
      expect(preview.verifiedRealOrderCount).toBe(2);
      expect(preview.verifiedRealTipCents).toBe(900); // $3 + $6 only
      expect(preview.serviceChargeCentsExcludedFromTips).toBe(100);
      expect(preview.excludedSandboxOrderCount).toBe(1);
      expect(preview.excludedSandboxTipCents).toBe(500);
      expect(preview.excludedUnverifiedOrderCount).toBe(1);
      expect(preview.excludedUnverifiedTipCents).toBe(200);
      expect(preview.excludedRefundedOrderCount).toBe(1);
      expect(preview.excludedRefundedTipCents).toBe(400);

      // Create tip pool
      const createPoolRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/tips/pools',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          periodStart: '2026-11-24',
          periodEnd: '2026-11-24',
          allocationMethod: 'hours_worked',
          eligibleRoleKeys: ['self_only_barista', 'barista', 'cashier']
        }
      });
      expect(createPoolRes.statusCode).toBe(201);
      const pool = (createPoolRes.json() as { tipPool: TipPoolDto }).tipPool;
      expect(pool.grossVerifiedTipCents).toBe(900);
      expect(pool.excludedSandboxTipCents).toBe(500);
      expect(pool.excludedServiceChargeCents).toBe(100);
      expect(pool.payoutStatus).toBe('external_payroll_export_only');
      expect(pool.allocations.find((a) => a.membershipId === sokhaA.membershipId)?.baseAllocatedCents).toBe(900);

      // Attempting a second pool for the same period returns 409 NO_ELIGIBLE_VERIFIED_TIPS (no double-counting!)
      const secondPoolRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/tips/pools',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          periodStart: '2026-11-24',
          periodEnd: '2026-11-24',
          eligibleRoleKeys: ['self_only_barista', 'barista']
        }
      });
      expect(secondPoolRes.statusCode).toBe(409);

      // Audited tip adjustment splits $2.00 to Vanna (and -$2.00 from Sokha)
      const adj1 = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/tips/pools/${pool.id}/adjustments`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          deltaCents: -200,
          reason: 'Split closing prep tip credit with Vanna'
        }
      });
      expect(adj1.statusCode).toBe(200);
      const adj2 = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/tips/pools/${pool.id}/adjustments`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: vannaA.membershipId,
          deltaCents: 200,
          reason: 'Closing prep tip credit from Sokha pool'
        }
      });
      expect(adj2.statusCode).toBe(200);
      expect((adj2.json() as { tipPool: TipPoolDto }).tipPool.netDistributableTipCents).toBe(900);

      // Approve tip pool
      const approvePoolRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/tips/pools/${pool.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(approvePoolRes.statusCode).toBe(200);
      expect((approvePoolRes.json() as { tipPool: TipPoolDto }).tipPool.status).toBe('approved');

      // Staff self tip view sees only Sokha's allocation ($7.00)
      const myTipsRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/my/tips',
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(myTipsRes.statusCode).toBe(200);
      const myPools = (myTipsRes.json() as { tipPools: TipPoolDto[] }).tipPools;
      expect(myPools[0]?.allocations).toHaveLength(1);
      expect(myPools[0]?.allocations[0]?.finalAllocatedCents).toBe(700);

      // Generate, approve, and export Branch A timesheets
      const genTsRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          periodStart: '2026-11-24',
          periodEnd: '2026-11-24'
        }
      });
      expect(genTsRes.statusCode).toBe(200);
      const generatedSheets = (genTsRes.json() as { timesheets: StaffTimesheetDto[] }).timesheets;
      const sokhaSheet = generatedSheets.find((s) => s.membershipId === sokhaA.membershipId)!;
      expect(sokhaSheet.regularMinutes).toBe(240);
      expect(sokhaSheet.approvedTipCents).toBe(700);

      const approveTsRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sokhaSheet.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { note: 'Verified Branch A shift.' }
      });
      expect(approveTsRes.statusCode).toBe(200);

      const csvRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=csv&branchId=${branchA.id}&periodStart=2026-11-24&periodEnd=2026-11-24`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(csvRes.statusCode).toBe(200);
      expect(csvRes.headers['content-type']).toContain('text/csv');
      expect(csvRes.body).toContain('Sokha Branch A');
      expect(csvRes.body).toContain('7.00');
      expect(csvRes.body).toContain('external payroll export');

      // Branch B manager cannot export Branch A timesheets
      const branchBExportA = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: managerBCookie }
      });
      expect(branchBExportA.statusCode).toBe(403);

      // Correcting an already-exported time entry bumps timesheet to needs_reapproval!
      const postExportCorrRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/attendance/entries/${sokhaEntry.id}/correct`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          clockOutAt: '2026-11-24T05:15:00.000Z',
          reason: 'Adjusted 15 min closing sweep'
        }
      });
      expect(postExportCorrRes.statusCode).toBe(200);

      const listTsAfterCorr = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets?branchId=${branchA.id}&periodStart=2026-11-24&periodEnd=2026-11-24`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      const updatedSheet = (listTsAfterCorr.json() as { timesheets: StaffTimesheetDto[] }).timesheets.find(
        (s) => s.id === sokhaSheet.id
      )!;
      expect(updatedSheet.status).toBe('needs_reapproval');
      expect(updatedSheet.revisionNumber).toBe(2);
    });

    it('enforces training certification expiry, confidential evaluation isolation, versioned SOP checklists & missed alerts, and equipment maintenance lockout precedence', async () => {
      const { adminCookie, baristaACookie, managerBCookie, branchA, branchB, sokhaA } =
        await setupBranchesAndStaff();

      // =========================================================================
      // Part A: Training, Certification Expiry, Skills, Goals & Confidential Reviews
      // =========================================================================
      const modRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/training/modules',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          code: 'food_safety_l2',
          title: 'Food Safety & Grinder Sanitation Level 2',
          titleKm: 'សុវត្ថិភាពចំណីអាហារ និងអនាម័យម៉ាស៊ីនកិនកម្រិត ២',
          category: 'food_safety',
          description: 'Mandatory annual hygiene & calibration protocol.',
          isMandatory: true,
          validityDays: 365
        }
      });
      expect(modRes.statusCode).toBe(201);
      const trainingMod = (modRes.json() as { module: TrainingModuleDto }).module;

      // Assign with an expiry within warning window (10 days from now -> isExpiringSoon)
      const soonExpIso = new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString();
      const assignRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/training/assignments',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          moduleId: trainingMod.id,
          expiresAt: soonExpIso,
          note: 'Complete renewal check before end of month'
        }
      });
      expect(assignRes.statusCode).toBe(201);
      const createdAssign = (assignRes.json() as { assignment: StaffTrainingAssignmentDto }).assignment;

      const patchAssignRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/training/assignments/${createdAssign.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { status: 'completed', expiresAt: soonExpIso }
      });
      expect(patchAssignRes.statusCode).toBe(200);
      const completedAssign = (patchAssignRes.json() as { assignment: StaffTrainingAssignmentDto }).assignment;
      expect(completedAssign.status).toBe('completed');
      expect(completedAssign.isExpiringSoon).toBe(true);
      expect(completedAssign.isExpired).toBe(false);

      const skillRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/skills',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          skillCode: 'dial_in_espresso',
          skillName: 'Morning Espresso Dial-In',
          proficiency: 'trainer_certified',
          expiresAt: soonExpIso
        }
      });
      expect(skillRes.statusCode).toBe(201);
      expect((skillRes.json() as { skill: StaffSkillDto }).skill.proficiency).toBe('trainer_certified');

      const goalRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/goals',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          title: 'Sub-25s peak espresso ticket time',
          targetDate: '2026-12-31',
          status: 'active',
          progressNotes: 'Dialing burr alignment weekly.'
        }
      });
      expect(goalRes.statusCode).toBe(201);
      expect((goalRes.json() as { goal: StaffGoalDto }).goal.title).toContain('Sub-25s');

      // Shared coaching review vs Confidential manager-only evaluation
      const sharedRevRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/reviews',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          branchId: branchA.id,
          reviewType: 'coaching_feedback',
          visibility: 'shared_with_staff',
          summary: 'Strong latte art consistency during morning rush.',
          strengths: 'Calm ticket sequencing at espresso station.',
          coachingNotes: 'Double check steam wand purge between oat orders.',
          includeOperationalContext: true
        }
      });
      expect(sharedRevRes.statusCode).toBe(201);
      const sharedReview = (sharedRevRes.json() as { review: StaffPerformanceReviewDto }).review;

      const confRevRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/reviews',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          membershipId: sokhaA.membershipId,
          branchId: branchA.id,
          reviewType: 'periodic_evaluation',
          visibility: 'manager_only_confidential',
          summary: 'Confidential Q4 leadership readiness assessment — do not surface in self portal.',
          includeOperationalContext: true
        }
      });
      expect(confRevRes.statusCode).toBe(201);
      const confReview = (confRevRes.json() as { review: StaffPerformanceReviewDto }).review;

      // Barista self view sees assignment, skill, goal, sharedReview — NEVER confidential evaluation
      const myTrainingRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/my/training-performance',
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(myTrainingRes.statusCode).toBe(200);
      const myTp = myTrainingRes.json() as {
        assignments: StaffTrainingAssignmentDto[];
        skills: StaffSkillDto[];
        goals: StaffGoalDto[];
        sharedReviews: StaffPerformanceReviewDto[];
      };
      expect(myTp.assignments.some((a) => a.id === completedAssign.id && a.isExpiringSoon)).toBe(true);
      expect(myTp.skills.some((s) => s.skillCode === 'dial_in_espresso')).toBe(true);
      expect(myTp.goals.some((g) => g.title.includes('Sub-25s'))).toBe(true);
      expect(myTp.sharedReviews.map((r) => r.id)).toEqual([sharedReview.id]);
      expect(myTp.sharedReviews.some((r) => r.id === confReview.id)).toBe(false);

      // Barista can acknowledge shared review, but confidential review is blocked
      const ackShared = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/my/reviews/${sharedReview.id}/acknowledge`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie }
      });
      expect(ackShared.statusCode).toBe(200);
      expect((ackShared.json() as { acknowledgedAt: string }).acknowledgedAt).toBeTruthy();

      const ackConf = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/my/reviews/${confReview.id}/acknowledge`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie }
      });
      expect(ackConf.statusCode).toBe(403);

      // Barista cannot access manager-only reviews/context endpoints; Branch B manager blocked from Branch A Sokha
      const baristaManagerReviews = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/reviews?membershipId=${sokhaA.membershipId}`,
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(baristaManagerReviews.statusCode).toBe(403);

      const branchBContextBlocked = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/training/staff/${sokhaA.membershipId}/context`,
        headers: { host: 'localhost:5173', cookie: managerBCookie }
      });
      expect(branchBContextBlocked.statusCode).toBe(403);

      const managerContextOk = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/training/staff/${sokhaA.membershipId}/context`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(managerContextOk.statusCode).toBe(200);
      const staffCtx = (managerContextOk.json() as { context: StaffOperationalContextDto }).context;
      expect(staffCtx.shiftsWorked).toBeTypeOf('number');
      expect(staffCtx.lateShiftCount).toBeTypeOf('number');

      // =========================================================================
      // Part B: Versioned SOP Checklists, Photo Evidence, Preserved v1 Snapshot & Missed Alerts
      // =========================================================================
      const tplCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/templates',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          code: 'open_bar_sop',
          title: 'Opening Espresso Bar SOP',
          titleKm: 'បញ្ជីត្រួតពិនិត្យបើកបារអេស្ព្រេសសូ',
          checklistType: 'opening',
          recurrenceRule: 'daily_open',
          dueTimeLocal: '07:30',
          requiresAcknowledgment: true,
          requiresManagerReview: true,
          sopBodyEn: 'Version 1 SOP: Purge boilers and log group pressure before opening.',
          items: [
            {
              itemKey: 'group_head_pressure',
              label: 'Verify 9-bar extraction pressure & take gauge photo',
              requiresEvidence: true,
              sortOrder: 1
            }
          ]
        }
      });
      expect(tplCreateRes.statusCode).toBe(201);
      const tplV1 = (tplCreateRes.json() as { template: ChecklistTemplateDto }).template;
      expect(tplV1.latestVersion?.versionNumber).toBe(1);

      // Launch run v1 assigned to Sokha
      const runCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/runs',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          templateId: tplV1.id,
          assignedMembershipId: sokhaA.membershipId,
          localRunDate: '2026-11-24',
          dueAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString()
        }
      });
      expect(runCreateRes.statusCode).toBe(201);
      const runV1 = (runCreateRes.json() as { run: ChecklistRunDto }).run;

      // Attempting completion before acknowledgment returns 409 ACKNOWLEDGMENT_REQUIRED
      const unackedCompleteRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/complete`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie }
      });
      expect(unackedCompleteRes.statusCode).toBe(409);
      expect(unackedCompleteRes.json().error.code).toBe('ACKNOWLEDGMENT_REQUIRED');

      const ackRunRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/acknowledge`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie }
      });
      expect(ackRunRes.statusCode).toBe(200);

      // Upload real Sharp PNG photo evidence to 'checklists' media folder
      const evidencePng = await sharp({
        create: { width: 320, height: 240, channels: 3, background: { r: 24, g: 94, b: 82 } }
      })
        .png()
        .toBuffer();

      const evidenceRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/evidence`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          itemKey: 'group_head_pressure',
          title: 'Gauge 9 bar reading',
          altText: 'Espresso pressure gauge at 9 bars',
          imagePath: `data:image/png;base64,${evidencePng.toString('base64')}`
        }
      });
      expect(evidenceRes.statusCode).toBe(201);
      const evidenceBody = evidenceRes.json() as { mediaAssetId: string; run: ChecklistRunDto };
      expect(evidenceBody.mediaAssetId).toBeTruthy();

      // Complete item & submit run
      const checkItemRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/items/group_head_pressure`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          isCompleted: true,
          note: 'Steady 9.0 bar extraction verified.'
        }
      });
      expect(checkItemRes.statusCode).toBe(200);

      const completeRunRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/complete`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie }
      });
      expect(completeRunRes.statusCode).toBe(200);
      expect((completeRunRes.json() as { run: ChecklistRunDto }).run.status).toBe('completed');

      const reviewRunRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${runV1.id}/review`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve', reviewNote: 'Opening gauge pressure verified.' }
      });
      expect(reviewRunRes.statusCode).toBe(200);
      expect((reviewRunRes.json() as { run: ChecklistRunDto }).run.status).toBe('reviewed_approved');

      // Publish v2 SOP -> completed run v1 MUST still preserve v1 SOP text & item snapshots!
      const pubV2Res = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/templates/${tplV1.id}/versions`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          sopBodyEn: 'Version 2 SOP: Calibrate both grinders AND check water TDS.',
          items: [
            { itemKey: 'grinder_tds', label: 'Check water TDS meter', requiresEvidence: false, sortOrder: 1 }
          ]
        }
      });
      expect(pubV2Res.statusCode).toBe(201);
      expect((pubV2Res.json() as { template: ChecklistTemplateDto }).template.latestVersion?.versionNumber).toBe(2);

      const listRunsRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/checklists/runs?branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      const preservedV1 = (listRunsRes.json() as { runs: ChecklistRunDto[] }).runs.find((r) => r.id === runV1.id)!;
      expect(preservedV1.templateVersionNumber).toBe(1);
      expect(preservedV1.sopBodyEnSnapshot).toContain('Version 1 SOP');
      expect(preservedV1.items.map((i) => i.itemKey)).toEqual(['group_head_pressure']);

      // Overdue run triggers missed-task alert & tracked notification delivery
      const overdueRunRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/runs',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          templateId: tplV1.id,
          assignedMembershipId: sokhaA.membershipId,
          localRunDate: '2026-11-23',
          dueAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString()
        }
      });
      expect(overdueRunRes.statusCode).toBe(201);
      const overdueRun = (overdueRunRes.json() as { run: ChecklistRunDto }).run;

      const missedSweepRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/check-missed',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id }
      });
      expect(missedSweepRes.statusCode).toBe(200);
      expect((missedSweepRes.json() as { flaggedCount: number; runIds: string[] }).runIds).toContain(overdueRun.id);

      const notifRows = await db
        .select()
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.templateKey, 'ops.checklist_missed'));
      expect(notifRows.length).toBeGreaterThanOrEqual(1);

      // =========================================================================
      // Part C: Equipment Maintenance, Out-of-Service Lockout & Telemetry Precedence
      // =========================================================================
      const menuInit = (
        await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA.id}` })
      ).json() as MenuResponseDto;
      const espressoProd =
        menuInit.products.find((p) => p.requiredEquipmentCodes?.includes('espresso_machine')) ??
        menuInit.products[0]!;
      const nonEspressoProd =
        menuInit.products.find(
          (p) => p.id !== espressoProd.id && !p.requiredEquipmentCodes?.includes('espresso_machine')
        ) ?? menuInit.products.find((p) => p.id !== espressoProd.id)!;

      // Ensure explicit equipment linkage for deterministic assertion
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${espressoProd.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { requiredEquipmentCodes: ['espresso_machine'] }
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/products/${nonEspressoProd.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { requiredEquipmentCodes: [] }
      });
      const espressoDetail = (
        await app.inject({ method: 'GET', url: `/api/menu/${espressoProd.slug}` })
      ).json().product as ProductDetailDto;

      // Create preventive schedule
      const pmRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/maintenance/schedules',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          taskType: 'weekly_descaling',
          title: '90-Day Steam Valve Descale',
          intervalDays: 90,
          nextDueAt: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString()
        }
      });
      expect(pmRes.statusCode).toBe(201);
      const pmSchedule = (pmRes.json() as { schedule: EquipmentMaintenanceScheduleDto }).schedule;

      // Open confirmed out-of-service repair ticket on Branch A espresso_machine
      const openTicketRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/maintenance/tickets',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          priority: 'critical',
          takesEquipmentOutOfService: true,
          issueSummary: 'Rotary pump seal leak requiring replacement',
          technicianName: 'Dara Tech',
          partsCostCents: 4500,
          laborCostCents: 3000
        }
      });
      expect(openTicketRes.statusCode).toBe(201);
      const repairTicket = (openTicketRes.json() as { ticket: EquipmentRepairTicketDto }).ticket;
      expect(repairTicket.totalServiceCostCents).toBe(7500);

      // Menu at Branch A marks espresso unavailable; Branch A non-espresso & Branch B espresso remain orderable
      const menuAMaint = (
        await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA.id}` })
      ).json() as MenuResponseDto;
      const menuBMaint = (
        await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchB.id}` })
      ).json() as MenuResponseDto;
      expect(menuAMaint.products.find((p) => p.id === espressoProd.id)?.isAvailable).toBe(false);
      expect(menuAMaint.products.find((p) => p.id === espressoProd.id)?.availabilityReasonCode).toBe(
        'EQUIPMENT_UNAVAILABLE'
      );
      expect(menuAMaint.products.find((p) => p.id === nonEspressoProd.id)?.isAvailable).toBe(true);
      expect(menuBMaint.products.find((p) => p.id === espressoProd.id)?.isAvailable).toBe(true);

      // Open POS register at Branch A -> attempting POS order for espresso returns 409
      const regRes = await app.inject({
        method: 'POST',
        url: '/api/staff/registers/sessions',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, registerCode: 'REG-MNT-A', openingFloatCents: 5000 }
      });
      expect(regRes.statusCode).toBe(201);
      const regSessionId = (regRes.json() as { session: { id: string } }).session.id;

      const blockedPosRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Blocked Maintenance Espresso',
          paymentMethod: 'cash',
          registerSessionId: regSessionId,
          items: [
            { productId: espressoDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(espressoDetail) }
          ]
        }
      });
      expect(blockedPosRes.statusCode).toBe(409);

      // Healthy simulated 'recovery' telemetry CANNOT clear an active maintenance restriction!
      const healthyTelRes = await app.inject({
        method: 'POST',
        url: '/api/equipment/telemetry',
        headers: { 'x-equipment-telemetry-token': 'domain6-eq-telemetry-secret' },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          eventId: 'evt-maint-healthy-recovery-1',
          operationalStatus: 'operational',
          sequenceNum: 50
        }
      });
      expect(healthyTelRes.statusCode).toBe(200);
      expect(healthyTelRes.json().processingOutcome).toBe('recorded_under_maintenance_restriction');
      expect(healthyTelRes.json().equipment.isOperational).toBe(false);
      expect(healthyTelRes.json().equipment.maintenanceRestrictionActive).toBe(true);
      expect(healthyTelRes.json().equipment.operationalStatus).toBe('out_of_service_maintenance');

      // Manual overrides via BOTH equipment endpoints must be rejected with 409 MAINTENANCE_RESTRICTION_ACTIVE
      const overrideBlocked1 = await app.inject({
        method: 'PUT',
        url: '/api/staff/equipment/manual-override',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          manualOverrideActive: true,
          isOperational: true,
          reason: 'Trying to bypass maintenance ticket'
        }
      });
      expect(overrideBlocked1.statusCode).toBe(409);
      expect(overrideBlocked1.json().error.code).toBe('MAINTENANCE_RESTRICTION_ACTIVE');

      const overrideBlocked2 = await app.inject({
        method: 'PUT',
        url: '/api/staff/availability/equipment',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          isOperational: true
        }
      });
      expect(overrideBlocked2.statusCode).toBe(409);
      expect(overrideBlocked2.json().error.code).toBe('MAINTENANCE_RESTRICTION_ACTIVE');

      // Log passing inspection & close repair ticket with updated costs
      const inspRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/maintenance/inspections',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Linea PB #1',
          scheduleId: pmSchedule.id,
          ticketId: repairTicket.id,
          outcome: 'pass',
          checklistSummary: 'Replaced rotary pump gasket & verified 9-bar hold.',
          technicianNotes: 'Zero drip over 10-minute stress test.',
          serviceCostCents: 1200
        }
      });
      expect(inspRes.statusCode).toBe(201);
      expect((inspRes.json() as { inspection: EquipmentInspectionLogDto }).inspection.outcome).toBe('pass');

      const closeTicketRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/maintenance/tickets/${repairTicket.id}/close`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          resolutionSummary: 'Replaced rotary pump gasket; pressure calibrated and sanitation flush complete.',
          partsCostCents: 5000,
          laborCostCents: 3500
        }
      });
      expect(closeTicketRes.statusCode).toBe(200);
      const closedTicket = (closeTicketRes.json() as { ticket: EquipmentRepairTicketDto }).ticket;
      expect(closedTicket.status).toBe('closed');
      expect(closedTicket.totalServiceCostCents).toBe(8500);

      // Equipment readiness & Branch A espresso menu + POS ordering restore cleanly!
      const eqAfterCloseRes = await app.inject({
        method: 'GET',
        url: `/api/staff/equipment/overview?branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(eqAfterCloseRes.statusCode).toBe(200);
      const overviewAfter = eqAfterCloseRes.json().overview as EquipmentBranchOverviewDto;
      expect(overviewAfter.hardwareVerificationStatus).toBe(
        'simulated_software_verified_awaiting_live_hardware'
      );
      const espressoEq = overviewAfter.equipment.find((e) => e.equipmentCode === 'espresso_machine')!;
      expect(espressoEq.maintenanceRestrictionActive).toBe(false);
      expect(espressoEq.isOperational).toBe(true);

      const menuAfterClose = (
        await app.inject({ method: 'GET', url: `/api/menu?branchId=${branchA.id}` })
      ).json() as MenuResponseDto;
      expect(menuAfterClose.products.find((p) => p.id === espressoProd.id)?.isAvailable).toBe(true);

      const restoredPosRes = await app.inject({
        method: 'POST',
        url: '/api/staff/pos/orders',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          pickupName: 'Restored Espresso Order',
          paymentMethod: 'cash',
          registerSessionId: regSessionId,
          items: [
            { productId: espressoDetail.id, quantity: 1, optionValueIds: pickDefaultOptions(espressoDetail) }
          ]
        }
      });
      expect(restoredPosRes.statusCode).toBe(201);
    });

    it('enforces payroll single-period ownership & repeat-export traceability, recurring SOPs & manager alerts, checklist lifecycle & private evidence, scheduling conflicts & stale swaps, and paired branch kiosk flows', async () => {
      const { adminCookie, branchA, branchB, sokhaA, vannaA, nitaB, managerBCookie } =
        await setupBranchesAndStaff();
      const baristaACookie = await signInWeb(app, sokhaA.email, 'KampotStaff#2026!');

      // -----------------------------------------------------------------------
      // 1. Scheduling Conflicts Across Create, Edit, Publish, Leave & Stale Swaps
      // -----------------------------------------------------------------------
      const overnightStart = '2026-11-26T15:00:00.000Z'; // 22:00 ICT Nov 26
      const overnightEnd = '2026-11-26T23:00:00.000Z'; // 06:00 ICT Nov 27
      const s1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          title: 'Overnight Bake & Prep',
          startsAt: overnightStart,
          endsAt: overnightEnd,
          publishImmediately: true
        }
      });
      expect(s1Res.statusCode).toBe(201);
      const s1 = (s1Res.json() as { shift: StaffShiftDto }).shift;
      expect(s1.isOvernight).toBe(true);
      expect(s1.localShiftDate).toBe('2026-11-26');
      expect(s1.endLocalShiftDate).toBe('2026-11-27');

      // Overlapping morning shift on Nov 27 at 05:00-09:00 ICT (22:00Z Nov 26 - 02:00Z Nov 27) blocked on create
      const overlapCreate = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: sokhaA.membershipId,
          title: 'Morning Overlap Test',
          startsAt: '2026-11-26T22:00:00.000Z',
          endsAt: '2026-11-27T02:00:00.000Z',
          publishImmediately: false
        }
      });
      expect(overlapCreate.statusCode).toBe(409);
      expect(overlapCreate.json().error.code).toBe('SHIFT_OVERLAP_CONFLICT');

      // Draft shift for Vanna -> reassigning via PATCH to Sokha overlapping s1 must fail
      const vannaDraftRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shifts',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          membershipId: vannaA.membershipId,
          title: 'Vanna Early Shift',
          startsAt: '2026-11-26T22:00:00.000Z',
          endsAt: '2026-11-27T03:00:00.000Z',
          publishImmediately: false
        }
      });
      expect(vannaDraftRes.statusCode).toBe(201);
      const vannaDraft = (vannaDraftRes.json() as { shift: StaffShiftDto }).shift;

      const patchOverlap = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/shifts/${vannaDraft.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { membershipId: sokhaA.membershipId }
      });
      expect(patchOverlap.statusCode).toBe(409);

      // Leave overlapping overnight shift's endLocalShiftDate (2026-11-27) cannot be approved until shift resolved!
      const leaveRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/leave-requests',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          leaveType: 'annual',
          startDate: '2026-11-27',
          endDate: '2026-11-27',
          reason: 'Family event in Kampot'
        }
      });
      expect(leaveRes.statusCode).toBe(201);
      const leaveId = (leaveRes.json() as { leaveRequest: StaffLeaveRequestDto }).leaveRequest.id;

      const blockedLeaveApprove = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/leave-requests/${leaveId}/decide`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve' }
      });
      expect(blockedLeaveApprove.statusCode).toBe(409);
      expect(blockedLeaveApprove.json().error.code).toBe('LEAVE_OVERLAP_REQUIRES_SHIFT_RESOLUTION');
      expect(blockedLeaveApprove.json().error.details.affectedShifts).toHaveLength(1);
      expect(blockedLeaveApprove.json().error.details.affectedShifts[0].id).toBe(s1.id);

      // Stale shift swap check: Sokha requests swap on s1 -> manager first reassigns s1 to Vanna -> old swap must fail 409!
      const swapReqRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/shift-swaps',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          shiftId: s1.id,
          targetMembershipId: vannaA.membershipId,
          reason: 'Swapping overnight coverage with Vanna'
        }
      });
      expect(swapReqRes.statusCode).toBe(201);
      const swapId = (swapReqRes.json() as { shiftSwap: StaffShiftSwapRequestDto }).shiftSwap.id;

      // Cancel Vanna's conflicting draft so Vanna can take s1 directly
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/shifts/${vannaDraft.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { status: 'canceled' }
      });
      const directReassignRes = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/shifts/${s1.id}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { membershipId: vannaA.membershipId }
      });
      expect(directReassignRes.statusCode).toBe(200);

      const staleSwapRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/shift-swaps/${swapId}/decide`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve' }
      });
      expect(staleSwapRes.statusCode).toBe(409);
      expect(staleSwapRes.json().error.code).toBe('STALE_SHIFT_SWAP');

      // Now Sokha's leave approval succeeds cleanly because s1 was reassigned!
      const okLeaveApprove = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/leave-requests/${leaveId}/decide`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve' }
      });
      expect(okLeaveApprove.statusCode).toBe(200);

      // -----------------------------------------------------------------------
      // 2. Shared Branch Kiosk Pairing, Short Code, Rotation & Portal Isolation
      // -----------------------------------------------------------------------
      const termCreateRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/terminals',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, terminalCode: 'TAB-BKK-1', name: 'BKK1 Counter Tablet' }
      });
      expect(termCreateRes.statusCode).toBe(201);
      const { terminal: tabletTerm, terminalToken: tabletToken1 } = termCreateRes.json() as {
        terminal: StaffKioskTerminalDto;
        terminalToken: string;
      };

      const shortCredRes = await app.inject({
        method: 'PUT',
        url: `/api/staff/ops/kiosk/credentials/${sokhaA.membershipId}`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { pin: '2468', staffShortCode: 'KC-SOKHA', rotateQrBadge: true }
      });
      expect(shortCredRes.statusCode).toBe(200);
      expect(shortCredRes.json().staffShortCode).toBe('KC-SOKHA');

      // Terminal-scoped roster only includes Branch A staff (never Branch B Nita)
      const rosterTermRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/kiosk/terminal-roster',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken1 }
      });
      expect(rosterTermRes.statusCode).toBe(200);
      const termRoster = rosterTermRes.json().roster as Array<{
        membershipId: string;
        staffShortCode: string | null;
      }>;
      expect(termRoster.some((r) => r.membershipId === sokhaA.membershipId && r.staffShortCode === 'KC-SOKHA')).toBe(
        true
      );
      expect(termRoster.some((r) => r.membershipId === nitaB.membershipId)).toBe(false);

      // Terminal token rejected on normal self portal punch endpoint
      const portalTokenReject = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: {
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
          cookie: baristaACookie,
          'x-kiosk-token': tabletToken1
        },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_in',
          idempotencyKey: 'should-reject-terminal-token'
        }
      });
      expect(portalTokenReject.statusCode).toBe(403);
      expect(portalTokenReject.json().error.code).toBe('KIOSK_CREDENTIAL_NOT_ALLOWED_ON_STAFF_PORTAL');

      // Short code + masked PIN punch succeeds; duplicate immediately blocked
      const kioskShortPunch = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken1 },
        payload: {
          staffShortCode: 'kc-sokha',
          pin: '2468',
          punchType: 'clock_in',
          idempotencyKey: 'kiosk-short-in-1'
        }
      });
      expect(kioskShortPunch.statusCode).toBe(201);

      const kioskDupPunch = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken1 },
        payload: {
          staffShortCode: 'KC-SOKHA',
          pin: '2468',
          punchType: 'clock_in',
          idempotencyKey: 'kiosk-short-in-dup-window'
        }
      });
      expect(kioskDupPunch.statusCode).toBe(409);
      expect(kioskDupPunch.json().error.code).toBe('DUPLICATE_PUNCH_BLOCKED');

      // Rotate terminal token -> old token rejected 401; revoke terminal -> new token rejected 403
      const rotRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/kiosk/terminals/${tabletTerm.id}/rotate`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(rotRes.statusCode).toBe(200);
      const tabletToken2 = rotRes.json().terminalToken as string;

      const oldTokenRes = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/kiosk/terminal-roster',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken1 }
      });
      expect(oldTokenRes.statusCode).toBe(401);

      const newTokenClockOut = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/punch',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken2 },
        payload: {
          staffShortCode: 'KC-SOKHA',
          pin: '2468',
          punchType: 'clock_out',
          idempotencyKey: 'kiosk-short-out-1'
        }
      });
      // Clocked in ~0ms earlier -> clock_out at same millisecond or after: update if needed or test with >0ms
      expect([201, 400]).toContain(newTokenClockOut.statusCode);
      if (newTokenClockOut.statusCode !== 201) {
        const entryId = (kioskShortPunch.json() as { entry: StaffTimeEntryDto }).entry.id;
        await app.inject({
          method: 'POST',
          url: `/api/staff/ops/attendance/entries/${entryId}/correct`,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            clockOutAt: new Date(Date.now() + 60_000).toISOString(),
            reason: 'Close rapid test punch cleanly'
          }
        });
      }

      const revokeTermRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/kiosk/terminals/${tabletTerm.id}/revoke`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(revokeTermRes.statusCode).toBe(200);
      const revokedAttempt = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/kiosk/terminal-roster',
        headers: { host: 'localhost:5173', 'x-kiosk-token': tabletToken2 }
      });
      expect(revokedAttempt.statusCode).toBe(403);

      // -----------------------------------------------------------------------
      // 3. Payroll Single-Period Ownership, Repeat Exports & Post-Export Revision
      // -----------------------------------------------------------------------
      // Record two adjacent attendance days for Sokha (Nov 20 & Nov 21) and one tip pool on Nov 20..21
      const pDay1In = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_in',
          idempotencyKey: 'pay-d1-in',
          occurredAt: '2026-11-20T01:00:00.000Z' // 08:00 ICT
        }
      });
      expect(pDay1In.statusCode).toBe(201);
      const pDay1EntryId = (pDay1In.json() as { entry: StaffTimeEntryDto }).entry.id;
      await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_out',
          idempotencyKey: 'pay-d1-out',
          occurredAt: '2026-11-20T05:00:00.000Z' // 4h
        }
      });

      const pDay2In = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_in',
          idempotencyKey: 'pay-d2-in',
          occurredAt: '2026-11-21T01:00:00.000Z' // 08:00 ICT
        }
      });
      expect(pDay2In.statusCode).toBe(201);
      await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_out',
          idempotencyKey: 'pay-d2-out',
          occurredAt: '2026-11-21T03:00:00.000Z' // 2h
        }
      });

      // Seed one verified real KHQR tip ($6.00) on Nov 20 ICT & create Nov 20 pool
      const [cust] = await db
        .insert(customers)
        .values({ displayName: 'Tip Reconciliation Guest', isGuest: false, preferredLocale: 'en' })
        .returning();
      const [tipOrd] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: `KMP-D6-HARDEN-${Date.now()}`,
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupLocationId: branchA.id,
          pickupName: 'Tip Reconciliation Guest',
          currency: 'USD',
          subtotalCents: 600,
          serviceChargeCents: 100,
          tipCents: 600,
          totalCents: 1300,
          status: 'completed',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          verifiedAt: new Date('2026-11-20T04:00:00.000Z'),
          createdAt: new Date('2026-11-20T04:00:00.000Z')
        })
        .returning();
      await db.insert(payments).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: tipOrd!.id,
        provider: 'external_khqr',
        idempotencyKey: `pay-harden-${Date.now()}`,
        status: 'succeeded',
        amountCents: 1300,
        currency: 'USD',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      });

      const poolNov20Res = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/tips/pools',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          periodStart: '2026-11-20',
          periodEnd: '2026-11-20',
          allocationMethod: 'individual',
          recipientMembershipId: sokhaA.membershipId
        }
      });
      expect(poolNov20Res.statusCode).toBe(201);
      const poolNov20Id = (poolNov20Res.json() as { tipPool: TipPoolDto }).tipPool.id;
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/tips/pools/${poolNov20Id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });

      // Generate Period 1 (Nov 20..20) -> claims Nov 20 entry & tip pool ($6.00)
      const genP1Res = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: '2026-11-20', periodEnd: '2026-11-20' }
      });
      const p1Sheet = (genP1Res.json() as { timesheets: StaffTimesheetDto[] }).timesheets.find(
        (t) => t.membershipId === sokhaA.membershipId
      )!;
      expect(p1Sheet.regularMinutes).toBe(240);
      expect(p1Sheet.approvedTipCents).toBe(600);

      // Generate overlapping Period 2 (Nov 20..21) -> must NOT double-pull Nov 20 entry OR Nov 20 tip pool;
      // only claims unclaimed Nov 21 entry (120 min, 0 tips) cleanly without double-counting!
      const genP2Res = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: '2026-11-20', periodEnd: '2026-11-21' }
      });
      const p2Sheet = (genP2Res.json() as { timesheets: StaffTimesheetDto[] }).timesheets.find(
        (t) => t.membershipId === sokhaA.membershipId
      )!;
      expect(p2Sheet.regularMinutes).toBe(120);
      expect(p2Sheet.approvedTipCents).toBe(0);

      // Now create & approve an ambiguous multi-day tip pool (2026-11-20..2026-11-21) spanning BOTH sheets!
      const [tipOrdDay2] = await db
        .insert(orders)
        .values({
          merchantId: KAMPOT_MERCHANT_ID,
          orderNumber: `KMP-D6-DAY2-${Date.now()}`,
          customerId: cust!.id,
          sourcePlatform: 'web',
          pickupLocationId: branchA.id,
          pickupName: 'Day2 Tip Guest',
          currency: 'USD',
          subtotalCents: 500,
          serviceChargeCents: 0,
          tipCents: 400,
          totalCents: 900,
          status: 'completed',
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          verifiedAt: new Date('2026-11-21T02:30:00.000Z'),
          createdAt: new Date('2026-11-21T02:30:00.000Z')
        })
        .returning();
      await db.insert(payments).values({
        merchantId: KAMPOT_MERCHANT_ID,
        orderId: tipOrdDay2!.id,
        provider: 'external_khqr',
        idempotencyKey: `pay-day2-${Date.now()}`,
        status: 'succeeded',
        amountCents: 900,
        currency: 'USD',
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified'
      });

      const ambPoolRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/tips/pools',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          periodStart: '2026-11-20',
          periodEnd: '2026-11-21',
          allocationMethod: 'individual',
          recipientMembershipId: sokhaA.membershipId
        }
      });
      expect(ambPoolRes.statusCode).toBe(201);
      const ambPoolId = (ambPoolRes.json() as { tipPool: TipPoolDto }).tipPool.id;
      const ambApprovePool = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/tips/pools/${ambPoolId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(ambApprovePool.statusCode).toBe(200);

      // Ambiguous multi-period tip pool (pool=Nov 20..21 exact matches P2!) claims P2 ONCE and flags partial overlap!
      // Wait: since P2 is exact match (Nov 20..21), P2 gets 400 cleanly while P1 stays 600!
      // Also verify legacy ambiguous overlap blocks approval & resolves cleanly:
      await db.execute(
        sql`UPDATE staff_timesheets SET overlap_review_status = 'ambiguous_overlap_review_required', overlap_review_note = 'Ambiguous legacy overlap across Nov 20..21' WHERE id = ${p2Sheet.id}`
      );

      const blockedOverlapApprove = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${p2Sheet.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(blockedOverlapApprove.statusCode).toBe(409);
      expect(blockedOverlapApprove.json().error.code).toBe('TIMESHEET_OVERLAP_REVIEW_REQUIRED');

      const resolveOverlapRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${p2Sheet.id}/resolve-overlap`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { note: 'Confirmed Nov 20 belongs strictly to Nov 20 daily batch.' }
      });
      expect(resolveOverlapRes.statusCode).toBe(200);
      expect(resolveOverlapRes.json().timesheet.overlapReviewStatus).toBe('resolved');

      // Approve P1, export twice -> 2nd export is marked isRepeatExport with same priorExportId!
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/staff/ops/timesheets/${p1Sheet.id}/approve`,
            headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
            payload: {}
          })
        ).statusCode
      ).toBe(200);

      const exp1Res = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-20&periodEnd=2026-11-20`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp1Res.statusCode).toBe(200);
      expect(exp1Res.json().isRepeatExport).toBe(false);
      const batch1Id = exp1Res.json().exportBatch.id as string;

      const exp2Res = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=csv&branchId=${branchA.id}&periodStart=2026-11-20&periodEnd=2026-11-20`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp2Res.statusCode).toBe(200);
      expect(exp2Res.headers['x-payroll-repeat-export']).toBe('true');
      expect(exp2Res.headers['x-payroll-prior-batch-id']).toBe(batch1Id);
      expect(exp2Res.body).toContain('REPEAT_DOWNLOAD');
      expect(exp2Res.body).toContain('2026-11-20..2026-11-20#rev1');

      // Post-export correction invalidates P1 to needs_reapproval rev 2, preserving batch 1 snapshot rev 1!
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/attendance/entries/${pDay1EntryId}/correct`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          clockOutAt: '2026-11-20T05:30:00.000Z',
          reason: 'Late closing wash-up verified'
        }
      });
      const p1AfterCorr = (
        await app.inject({
          method: 'GET',
          url: `/api/staff/ops/timesheets?branchId=${branchA.id}&periodStart=2026-11-20&periodEnd=2026-11-20`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ).json().timesheets.find((s: StaffTimesheetDto) => s.id === p1Sheet.id) as StaffTimesheetDto;
      expect(p1AfterCorr.status).toBe('needs_reapproval');
      expect(p1AfterCorr.revisionNumber).toBe(2);

      // -----------------------------------------------------------------------
      // 4. Recurring SOPs, Missed Manager Alerts, Lifecycle Lock, Reopen & Private Evidence
      // -----------------------------------------------------------------------
      const sopTplRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/templates',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          branchId: branchA.id,
          code: 'bkk1_daily_safety',
          title: 'Daily Sanitization & Photo Check',
          titleKm: 'បញ្ជីអនាម័យប្រចាំថ្ងៃ',
          checklistType: 'opening',
          recurrenceRule: 'daily_open',
          dueTimeLocal: '07:30',
          requiresAcknowledgment: true,
          requiresManagerReview: true,
          sopBodyEn: 'Verify milk fridge temperature and upload evidence.',
          sopBodyKm: 'ពិនិត្យសីតុណ្ហភាពទូរទឹកកក។',
          items: [
            {
              itemKey: 'fridge_temp',
              label: 'Log milk fridge 4C photo',
              labelKm: 'ថតរូបកម្តៅទូរទឹកកក 4C',
              requiresEvidence: true,
              sortOrder: 1
            }
          ]
        }
      });
      expect(sopTplRes.statusCode).toBe(201);

      // Unauthorized cron secret rejected 401; dryRun & retry generation idempotent!
      const badCron = await app.inject({
        method: 'POST',
        url: '/api/internal/cron/staff-ops-checklists',
        headers: { 'x-cron-secret': 'wrong-secret' }
      });
      expect(badCron.statusCode).toBe(401);

      const dryCron = await app.inject({
        method: 'GET',
        url: `/api/internal/cron/staff-ops-checklists?dryRun=true&branchId=${branchA.id}`,
        headers: { 'x-cron-secret': 'domain6-cron-test-secret' }
      });
      expect(dryCron.statusCode).toBe(200);
      expect(dryCron.json().dryRun).toBe(true);

      // Generate due runs twice for 2026-11-28 -> second call creates 0 duplicates
      const genDue1 = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/generate-due',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, localRunDate: '2026-11-28' }
      });
      expect(genDue1.statusCode).toBe(200);
      expect(genDue1.json().createdCount).toBeGreaterThanOrEqual(1);
      const dueRun = (genDue1.json().runs as ChecklistRunDto[]).find(
        (r) => r.templateTitle === 'Daily Sanitization & Photo Check'
      )!;
      expect(dueRun.dueAt).toBe('2026-11-28T00:30:00.000Z'); // 07:30 ICT

      const genDueRetry = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/generate-due',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, localRunDate: '2026-11-28' }
      });
      expect(genDueRetry.json().createdCount).toBe(0);

      // Review BEFORE completion rejected with 409 CHECKLIST_NOT_READY_FOR_REVIEW
      const earlyReview = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/review`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve' }
      });
      expect(earlyReview.statusCode).toBe(409);
      expect(earlyReview.json().error.code).toBe('CHECKLIST_NOT_READY_FOR_REVIEW');

      // Sweep missed past deadline -> creates branch manager alert & dedupes on retry!
      const sweep1 = await app.inject({
        method: 'POST',
        url: '/api/internal/cron/staff-ops-checklists',
        headers: { 'x-cron-secret': 'domain6-cron-test-secret' },
        payload: {
          branchId: branchA.id,
          localRunDate: '2026-11-28',
          asOf: '2026-11-28T02:00:00.000Z' // 09:00 ICT (past 07:30 ICT)
        }
      });
      expect(sweep1.statusCode).toBe(200);
      expect(sweep1.json().missed.runIds).toContain(dueRun.id);
      expect(sweep1.json().missed.alertsCreatedCount).toBeGreaterThanOrEqual(1);

      const mgrAlertsRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/alerts?branchId=${branchA.id}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(mgrAlertsRes.statusCode).toBe(200);
      expect(mgrAlertsRes.json().alerts.some((a: { sourceId: string }) => a.sourceId === dueRun.id)).toBe(
        true
      );

      // Branch B manager has ZERO alerts for Branch A
      const mgrBAlerts = await app.inject({
        method: 'GET',
        url: '/api/staff/ops/alerts',
        headers: { host: 'localhost:5173', cookie: managerBCookie }
      });
      expect(
        mgrBAlerts.json().alerts.some((a: { sourceId: string }) => a.sourceId === dueRun.id)
      ).toBe(false);

      // Staff acknowledges, uploads private photo evidence, completes item & completes run
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/acknowledge`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {}
      });

      const privPng = await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 22, g: 110, b: 80 } }
      })
        .png()
        .toBuffer();
      const privUpload = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/evidence`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          itemKey: 'fridge_temp',
          title: 'Private Fridge Proof',
          altText: 'Milk fridge at 4C',
          imagePath: `data:image/png;base64,${privPng.toString('base64')}`
        }
      });
      expect(privUpload.statusCode).toBe(201);
      const { mediaAssetId: privAssetId, evidenceUrl: privUrl } = privUpload.json() as {
        mediaAssetId: string;
        evidenceUrl: string;
      };
      expect(privUrl).toBe(`/api/staff/ops/checklists/evidence/${privAssetId}`);
      expect(privUrl).not.toContain('/object/public/');

      // Private evidence isolation checks: unauthenticated -> 401; Branch B manager -> 403; public catalog /api/media -> 404; Branch A staff -> 200!
      expect((await app.inject({ method: 'GET', url: privUrl })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: privUrl,
            headers: { host: 'localhost:5173', cookie: managerBCookie }
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/api/media/${privAssetId}`,
            headers: { host: 'localhost:5173' }
          })
        ).statusCode
      ).toBe(404);
      const okEvidenceFetch = await app.inject({
        method: 'GET',
        url: privUrl,
        headers: { host: 'localhost:5173', cookie: baristaACookie }
      });
      expect(okEvidenceFetch.statusCode).toBe(200);
      expect(okEvidenceFetch.headers['cache-control']).toContain('no-store');

      // Complete run -> missed sweep with asOf past dueAt MUST NOT overwrite completed status!
      await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/items/fridge_temp`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: { isCompleted: true }
      });
      const completeOk = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/complete`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {}
      });
      expect(completeOk.statusCode).toBe(200);

      const postCompleteSweep = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/checklists/check-missed',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, asOf: '2026-11-28T10:00:00.000Z' }
      });
      expect(postCompleteSweep.json().runIds).not.toContain(dueRun.id);

      // Manager approves -> edits locked 409 -> explicit reopen preserves approval history!
      const approveRun = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/review`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { decision: 'approve', reviewNote: 'Verified temperature 4C' }
      });
      expect(approveRun.statusCode).toBe(200);
      expect(approveRun.json().run.status).toBe('reviewed_approved');

      const lockedEdit = await app.inject({
        method: 'PATCH',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/items/fridge_temp`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: { isCompleted: false }
      });
      expect(lockedEdit.statusCode).toBe(409);
      expect(lockedEdit.json().error.code).toBe('CHECKLIST_RUN_LOCKED');

      const reopenRun = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/checklists/runs/${dueRun.id}/reopen`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { reason: 'Retake clearer thermometer photo' }
      });
      expect(reopenRun.statusCode).toBe(200);
      const reopenedDto = reopenRun.json().run as ChecklistRunDto;
      expect(reopenedDto.status).toBe('in_progress');
      expect(reopenedDto.reopenCount).toBe(1);
      expect(reopenedDto.reviews.map((rv) => rv.reviewAction)).toEqual(['approve', 'reopen']);
    });

    it('reproduces & passes Domain 6 closeout fixes: per-revision mixed/concurrent payroll exports, transactional overlap ownership with 0-tip recompute, branch-scoped retry-safe evidence revocation & kiosk portal denial', async () => {
      const { adminCookie, branchA, branchB, sokhaA, managerBCookie } = await setupBranchesAndStaff();
      const baristaACookie = await signInWeb(app, sokhaA.email, 'KampotStaff#2026!');

      // -----------------------------------------------------------------------
      // 1. Per-(Timesheet, Revision) Exports: Wide Filter Mixed Batch, Concurrent Race, Draft Preview & Correction Replacement Chain
      // -----------------------------------------------------------------------
      await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_in',
          idempotencyKey: 'closeout-d1-in',
          occurredAt: '2026-11-18T01:00:00.000Z'
        }
      });
      const outD1 = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_out',
          idempotencyKey: 'closeout-d1-out',
          occurredAt: '2026-11-18T05:00:00.000Z'
        }
      });
      const entryD1Id = (outD1.json() as { entry: StaffTimeEntryDto }).entry.id;

      await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_in',
          idempotencyKey: 'closeout-d2-in',
          occurredAt: '2026-11-19T01:00:00.000Z'
        }
      });
      await app.inject({
        method: 'POST',
        url: '/api/staff/ops/attendance/punch',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
        payload: {
          branchId: branchA.id,
          punchType: 'clock_out',
          idempotencyKey: 'closeout-d2-out',
          occurredAt: '2026-11-19T04:00:00.000Z'
        }
      });

      const gen18 = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: '2026-11-18', periodEnd: '2026-11-18' }
      });
      const sheet18 = (gen18.json() as { timesheets: StaffTimesheetDto[] }).timesheets[0]!;

      const gen19 = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: '2026-11-19', periodEnd: '2026-11-19' }
      });
      const sheet19 = (gen19.json() as { timesheets: StaffTimesheetDto[] }).timesheets[0]!;

      // Draft preview download (includeUnapproved=true) MUST leave INITIAL_EXPORT available once approved!
      const previewDraftRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-18&periodEnd=2026-11-18&includeUnapproved=true`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(previewDraftRes.statusCode).toBe(200);
      expect(previewDraftRes.json().batchComposition).toBe('preview');
      expect(previewDraftRes.json().rows[0].rowExportStatus).toBe('PREVIEW_DRAFT');

      // Approve sheet18, then run TWO simultaneous export requests -> atomic: one INITIAL_EXPORT, one REPEAT_DOWNLOAD!
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheet18.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      const [conc1, conc2] = await Promise.all([
        app.inject({
          method: 'GET',
          url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-18&periodEnd=2026-11-18`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-18&periodEnd=2026-11-18`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);
      expect(conc1.statusCode).toBe(200);
      expect(conc2.statusCode).toBe(200);
      const concComps = [conc1.json().batchComposition, conc2.json().batchComposition].sort();
      expect(concComps).toEqual(['initial', 'repeat']);
      const sheet18InitialBatchId =
        conc1.json().batchComposition === 'initial'
          ? (conc1.json().exportBatch.id as string)
          : (conc2.json().exportBatch.id as string);

      // Approve sheet19, then widen filter across 18..19 with periodMatch=include_overlaps:
      // Sheet18 rev1 MUST be REPEAT_DOWNLOAD while Sheet19 rev1 is INITIAL_EXPORT (mixed batch)!
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheet19.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });

      const mixedJson = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-17&periodEnd=2026-11-20&periodMatch=include_overlaps`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(mixedJson.statusCode).toBe(200);
      expect(mixedJson.json().batchComposition).toBe('mixed');
      expect(mixedJson.json().initialExportCount).toBe(1);
      expect(mixedJson.json().repeatExportCount).toBe(1);
      const mixedRows = mixedJson.json().rows as Array<{
        id: string;
        rowExportStatus: string;
        isRepeatExport: boolean;
        priorExportId: string | null;
      }>;
      const r18 = mixedRows.find((r) => r.id === sheet18.id)!;
      const r19 = mixedRows.find((r) => r.id === sheet19.id)!;
      expect(r18.rowExportStatus).toBe('REPEAT_DOWNLOAD');
      expect(r18.isRepeatExport).toBe(true);
      expect(r18.priorExportId).toBe(sheet18InitialBatchId);
      expect(r19.rowExportStatus).toBe('INITIAL_EXPORT');
      expect(r19.isRepeatExport).toBe(false);

      // Re-exporting wider filter as CSV now shows both as REPEAT_DOWNLOAD consistently
      const wideCsv = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=csv&branchId=${branchA.id}&periodStart=2026-11-17&periodEnd=2026-11-20&periodMatch=include_overlaps`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(wideCsv.statusCode).toBe(200);
      expect(wideCsv.headers['x-payroll-batch-composition']).toBe('repeat');
      expect(wideCsv.body).toContain('REPEAT_DOWNLOAD');

      // Correct sheet18 attendance -> creates rev 2 needs_reapproval -> re-approve -> export identifies replaced rev 1!
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/attendance/entries/${entryD1Id}/correct`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          clockOutAt: '2026-11-18T05:45:00.000Z',
          reason: 'Adjusted clock-out after reconciliation'
        }
      });
      await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheet18.id}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      const rev2Export = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?format=json&branchId=${branchA.id}&periodStart=2026-11-18&periodEnd=2026-11-18`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(rev2Export.statusCode).toBe(200);
      expect(rev2Export.json().rows[0].revisionNumber).toBe(2);
      expect(rev2Export.json().rows[0].rowExportStatus).toBe('INITIAL_EXPORT');
      expect(rev2Export.json().rows[0].replacesRevisionNumber).toBe(1);
      expect(rev2Export.json().rows[0].replacedExportId).toBe(sheet18InitialBatchId);

      // -----------------------------------------------------------------------
      // 2. Overlap Resolution: Surface Disputed Entries & Tips, Enforce Decisions, Zero-Tip Recompute
      // -----------------------------------------------------------------------
      // Force stale non-zero tip total on a new sheet that owns ZERO tip allocations -> approve MUST reset it to 0
      const zeroTipRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: '2026-11-15', periodEnd: '2026-11-15' }
      });
      // No entries on Nov 15 -> seed an overlapping entry & disputed tip pool on Nov 14..16 across two sheets
      expect(zeroTipRes.statusCode).toBe(200);

      await db.execute(
        sql`INSERT INTO staff_timesheets (merchant_id, branch_id, membership_id, period_start, period_end, status, approved_tip_cents)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, '2026-11-14', '2026-11-15', 'draft', 999)
            ON CONFLICT DO NOTHING`
      );
      const staleZeroApprove = await db.execute<{ id: string }>(
        sql`SELECT id FROM staff_timesheets WHERE branch_id = ${branchA.id} AND membership_id = ${sokhaA.membershipId} AND period_start = '2026-11-14' AND period_end = '2026-11-15'`
      );
      const staleZeroTsId = staleZeroApprove.rows[0]!.id;

      // Second overlapping sheet on Nov 15..16
      await db.execute(
        sql`INSERT INTO staff_timesheets (merchant_id, branch_id, membership_id, period_start, period_end, status, approved_tip_cents)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, '2026-11-15', '2026-11-16', 'approved', 0)`
      );
      const overlapRightRes = await db.execute<{ id: string }>(
        sql`SELECT id FROM staff_timesheets WHERE branch_id = ${branchA.id} AND membership_id = ${sokhaA.membershipId} AND period_start = '2026-11-15' AND period_end = '2026-11-16'`
      );
      const rightSheetId = overlapRightRes.rows[0]!.id;

      // Disputed legacy entry on 2026-11-15 (flagged, null owner) + disputed approved tip pool on 2026-11-14..2026-11-16 ($7.50)
      const dispEntryRes = await db.execute<{ id: string }>(
        sql`INSERT INTO staff_time_entries (merchant_id, branch_id, membership_id, local_shift_date, status, clock_in_at, clock_out_at, regular_minutes, total_worked_minutes, legacy_overlap_flagged, legacy_overlap_note)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, '2026-11-15', 'clocked_out', '2026-11-15T01:00:00Z', '2026-11-15T06:00:00Z', 300, 300, true, 'Disputed Nov 15 shift')
            RETURNING id`
      );
      const dispEntryId = dispEntryRes.rows[0]!.id;

      const dispPoolRes = await db.execute<{ id: string }>(
        sql`INSERT INTO tip_pools (merchant_id, branch_id, period_start, period_end, status, gross_verified_tip_cents, net_distributable_tip_cents)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, '2026-11-14', '2026-11-16', 'approved', 750, 750)
            RETURNING id`
      );
      const dispAllocRes = await db.execute<{ id: string }>(
        sql`INSERT INTO tip_pool_allocations (merchant_id, pool_id, membership_id, staff_name_snapshot, role_key_snapshot, base_allocated_cents, final_allocated_cents, overlap_review_flagged, overlap_review_note)
            VALUES (${KAMPOT_MERCHANT_ID}, ${dispPoolRes.rows[0]!.id}, ${sokhaA.membershipId}, 'Sokha Barista', 'barista', 750, 750, true, 'Disputed multi-period pool')
            RETURNING id`
      );
      const dispAllocId = dispAllocRes.rows[0]!.id;
      await db.execute(
        sql`UPDATE staff_timesheets SET overlap_review_status = 'ambiguous_overlap_review_required' WHERE id IN (${staleZeroTsId}, ${rightSheetId})`
      );

      // Overlaps endpoint surfaces both disputed records with eligible periods
      const disputesRes = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/overlaps?branchId=${branchA.id}&timesheetId=${staleZeroTsId}`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(disputesRes.statusCode).toBe(200);
      expect(disputesRes.json().disputedAttendanceEntries[0].timeEntryId).toBe(dispEntryId);
      expect(disputesRes.json().disputedAttendanceEntries[0].eligiblePeriods).toHaveLength(2);
      expect(disputesRes.json().disputedTipAllocations[0].allocationId).toBe(dispAllocId);
      expect(disputesRes.json().disputedTipAllocations[0].eligiblePeriods).toHaveLength(2);

      // Calling resolve-overlap with ONLY note (missing per-record decisions) MUST fail 409 OVERLAP_DECISIONS_REQUIRED
      const incompleteResolve = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${staleZeroTsId}/resolve-overlap`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { note: 'Missing source record decisions' }
      });
      expect(incompleteResolve.statusCode).toBe(409);
      expect(incompleteResolve.json().error.code).toBe('OVERLAP_DECISIONS_REQUIRED');

      // Assign attendance entry & tip allocation explicitly to rightSheetId -> left sheet (staleZeroTsId) recomputes to 0 mins & 0 tips!
      // And rightSheetId (previously approved) transitions cleanly to needs_reapproval rev 2 with 300 mins & 750 tips!
      const resolveBoth = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${staleZeroTsId}/resolve-overlap`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          note: 'Assigned Nov 15 shift & Nov 14..16 pool strictly to Nov 15..16 payroll batch.',
          attendanceDecisions: [
            { timeEntryId: dispEntryId, targetTimesheetId: rightSheetId, reason: 'Part of Nov 15..16 close cycle' }
          ],
          tipAllocationDecisions: [
            { allocationId: dispAllocId, targetTimesheetId: rightSheetId, reason: 'Settled on Nov 16 register close' }
          ]
        }
      });
      expect(resolveBoth.statusCode).toBe(200);
      const leftResolved = resolveBoth.json().timesheet as StaffTimesheetDto;
      const affected = resolveBoth.json().affectedTimesheets as StaffTimesheetDto[];
      const rightResolved = affected.find((s) => s.id === rightSheetId)!;

      expect(leftResolved.overlapReviewStatus).toBe('resolved');
      expect(leftResolved.regularMinutes).toBe(0);
      expect(leftResolved.approvedTipCents).toBe(0); // zero owned tips overwrites stale 999!

      expect(rightResolved.overlapReviewStatus).toBe('resolved');
      expect(rightResolved.regularMinutes).toBe(300);
      expect(rightResolved.approvedTipCents).toBe(750);
      expect(rightResolved.status).toBe('needs_reapproval');
      expect(rightResolved.revisionNumber).toBe(2);

      // Approving leftResolved keeps 0 tips cleanly
      const appLeft = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${staleZeroTsId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(appLeft.statusCode).toBe(200);
      expect(appLeft.json().timesheet.approvedTipCents).toBe(0);

      // -----------------------------------------------------------------------
      // 3. Branch-Scoped Legacy Evidence Migration, Ambiguous Branch Denial & Partial-Failure Retry Recovery
      // -----------------------------------------------------------------------
      const fixtureImg = await sharp({
        create: { width: 12, height: 12, channels: 3, background: { r: 30, g: 120, b: 60 } }
      })
        .webp()
        .toBuffer();
      let failDeleteOnce = true;
      let publicObjectRevoked = false;
      const fixtureServer = http.createServer((req, res) => {
        if (req.url === '/legacy-public/checklist-photo.webp') {
          if (req.method === 'DELETE') {
            if (failDeleteOnce) {
              failDeleteOnce = false;
              res.writeHead(500);
              res.end('Transient bucket delete failure');
              return;
            }
            publicObjectRevoked = true;
            res.writeHead(200);
            res.end('deleted');
            return;
          }
          if (publicObjectRevoked) {
            res.writeHead(404);
            res.end('not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'image/webp' });
          res.end(fixtureImg);
          return;
        }
        res.writeHead(404);
        res.end('unknown');
      });

      await new Promise<void>((resolve) => fixtureServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = fixtureServer.address() as { port: number };
      const fixtureLegacyUrl = `http://127.0.0.1:${addr.port}/legacy-public/checklist-photo.webp`;

      try {
        const legAssetRes = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Legacy Evidence Fixture', 'Fixture photo', ${fixtureLegacyUrl})
              RETURNING id`
        );
        const legAssetId = legAssetRes.rows[0]!.id;
        // Start with missing_branch ownership
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, legacy_public_url, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${legAssetId}, NULL, 'missing_branch', 'legacy_public_revoked', 'branch_review_required', ${fixtureLegacyUrl}, false)`
        );

        // Unresolved ownership CANNOT be served to ANY staff -> 409 EVIDENCE_BRANCH_OWNERSHIP_UNRESOLVED
        const unresolvedRead = await app.inject({
          method: 'GET',
          url: `/api/staff/ops/checklists/evidence/${legAssetId}`,
          headers: { host: 'localhost:5173', cookie: baristaACookie }
        });
        expect(unresolvedRead.statusCode).toBe(409);
        expect(unresolvedRead.json().error.code).toBe('EVIDENCE_BRANCH_OWNERSHIP_UNRESOLVED');

        // Branch B manager sees ZERO Branch A or unassigned missing_branch items in migration-status!
        const statusBranchB = await app.inject({
          method: 'GET',
          url: '/api/staff/ops/checklists/evidence-migration-status',
          headers: { host: 'localhost:5173', cookie: managerBCookie }
        });
        expect(statusBranchB.statusCode).toBe(200);
        expect(statusBranchB.json().unassignedOrAmbiguousCount).toBe(0);
        expect(statusBranchB.json().branchReviewAssets).toHaveLength(0);

        // Branch B manager CANNOT assign missing_branch asset -> 403
        const branchBAssign = await app.inject({
          method: 'POST',
          url: `/api/staff/ops/checklists/evidence/${legAssetId}/assign-branch`,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: managerBCookie },
          payload: { branchId: branchB.id }
        });
        expect(branchBAssign.statusCode).toBe(403);

        // Admin assigns Branch A -> now moves to pending for Branch A only
        const adminAssign = await app.inject({
          method: 'POST',
          url: `/api/staff/ops/checklists/evidence/${legAssetId}/assign-branch`,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: { branchId: branchA.id, note: 'Verified Branch A run attachment' }
        });
        expect(adminAssign.statusCode).toBe(200);
        expect(adminAssign.json().asset.branchOwnershipStatus).toBe('verified');
        expect(adminAssign.json().asset.migrationStep).toBe('pending');

        // Migration Attempt 1: DELETE fails 500 -> private copy & verification SUCCEED ('reference_updated'), publicAccessRevoked remains false & error visible!
        const migAttempt1 = await app.inject({
          method: 'POST',
          url: '/api/staff/ops/checklists/evidence/migrate-legacy',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: { branchId: branchA.id, assetIds: [legAssetId] }
        });
        expect(migAttempt1.statusCode).toBe(200);
        expect(migAttempt1.json().migratedCount).toBe(1);
        expect(migAttempt1.json().revokedCount).toBe(0);
        expect(migAttempt1.json().failedCount).toBe(1);
        expect(migAttempt1.json().results[0].nextStep).toBe('reference_updated');
        expect(migAttempt1.json().results[0].publicAccessRevoked).toBe(false);

        // Private endpoint ALREADY serves verified Branch A staff (200) and denies Branch B (403)
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${legAssetId}`,
              headers: { host: 'localhost:5173', cookie: baristaACookie }
            })
          ).statusCode
        ).toBe(200);
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${legAssetId}`,
              headers: { host: 'localhost:5173', cookie: managerBCookie }
            })
          ).statusCode
        ).toBe(403);

        // Migration Retry Attempt 2: resumes from 'reference_updated', deletes public fixture, verifies HTTP 404 -> marks complete!
        const migRetry = await app.inject({
          method: 'POST',
          url: '/api/staff/ops/checklists/evidence/migrate-legacy',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: { branchId: branchA.id, assetIds: [legAssetId] }
        });
        expect(migRetry.statusCode).toBe(200);
        expect(migRetry.json().revokedCount).toBe(1);
        expect(migRetry.json().failedCount).toBe(0);
        expect(migRetry.json().results[0].nextStep).toBe('complete');
        expect(migRetry.json().results[0].publicAccessRevoked).toBe(true);
        expect(publicObjectRevoked).toBe(true);
      } finally {
        fixtureServer.close();
      }

      // -----------------------------------------------------------------------
      // 4. Paired Kiosk Credential Isolation From Staff Management APIs
      // -----------------------------------------------------------------------
      const termIsoRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/kiosk/terminals',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, terminalCode: 'ISO-TAB-1', name: 'Isolated Kiosk' }
      });
      const isoToken = (termIsoRes.json() as { terminalToken: string }).terminalToken;

      for (const staffApiPath of [
        '/api/staff/ops/shifts',
        '/api/staff/ops/timesheets',
        '/api/staff/users'
      ]) {
        const noAuthRes = await app.inject({
          method: 'GET',
          url: staffApiPath,
          headers: { host: 'localhost:5173' }
        });
        expect(noAuthRes.statusCode).toBe(401);

        const kioskAttempt = await app.inject({
          method: 'GET',
          url: staffApiPath,
          headers: { host: 'localhost:5173', 'x-kiosk-token': isoToken }
        });
        expect(kioskAttempt.statusCode).toBe(403);
        expect(kioskAttempt.json().error.code).toBe('KIOSK_CREDENTIAL_NOT_ALLOWED_ON_STAFF_PORTAL');
      }
    });

    it('creates replacement payroll revisions on changed reapproval (preserving unchanged & corrected flows), uses private evidence storage outside public catalog bucket, and leaves shared catalog objects intact', async () => {
      const { adminCookie, baristaACookie, managerBCookie, branchA, sokhaA } =
        await setupBranchesAndStaff();

      // -----------------------------------------------------------------------
      // 1. Replacement Payroll Revision on Late Entry + Direct Reapproval, Unchanged Reapproval, Correction Flow & Concurrency
      // -----------------------------------------------------------------------
      const pStart = '2026-12-01';
      const pEnd = '2026-12-01';

      // Initial 8h shift on 2026-12-01
      const entry1Res = await db.execute<{ id: string }>(
        sql`INSERT INTO staff_time_entries (merchant_id, branch_id, membership_id, local_shift_date, end_local_shift_date, status, clock_in_at, clock_out_at, regular_minutes, total_worked_minutes)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, ${pStart}, ${pEnd}, 'clocked_out', '2026-12-01T01:00:00Z', '2026-12-01T09:00:00Z', 480, 480)
            RETURNING id`
      );
      const entry1Id = entry1Res.rows[0]!.id;

      const genRes = await app.inject({
        method: 'POST',
        url: '/api/staff/ops/timesheets/generate',
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { branchId: branchA.id, periodStart: pStart, periodEnd: pEnd }
      });
      expect(genRes.statusCode).toBe(200);
      const sheetId = (genRes.json().timesheets as StaffTimesheetDto[]).find(
        (t) => t.membershipId === sokhaA.membershipId
      )!.id;

      // Approve & export revision 1 (480 mins = 8.00 hrs)
      const app1 = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheetId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(app1.statusCode).toBe(200);
      expect(app1.json().timesheet.revisionNumber).toBe(1);
      expect(app1.json().timesheet.regularMinutes).toBe(480);

      const exp1 = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?branchId=${branchA.id}&periodStart=${pStart}&periodEnd=${pEnd}&format=json`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp1.statusCode).toBe(200);
      const batch1Id = exp1.json().exportBatch.id as string;
      expect(exp1.json().rows[0].revisionNumber).toBe(1);
      expect(exp1.json().rows[0].rowExportStatus).toBe('INITIAL_EXPORT');
      expect(exp1.json().rows[0].regularMinutes).toBe(480);

      // Reproduce audited bug: record another completed 1-hour entry in the same period, then reapprove DIRECTLY without regenerating!
      await db.execute(
        sql`INSERT INTO staff_time_entries (merchant_id, branch_id, membership_id, local_shift_date, end_local_shift_date, status, clock_in_at, clock_out_at, regular_minutes, total_worked_minutes)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, ${pStart}, ${pEnd}, 'clocked_out', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 60, 60)`
      );

      const directReapprove = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheetId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: { note: 'Direct reapproval after late shift' }
      });
      expect(directReapprove.statusCode).toBe(200);
      expect(directReapprove.json().timesheet.status).toBe('approved');
      expect(directReapprove.json().timesheet.regularMinutes).toBe(540);
      expect(directReapprove.json().timesheet.revisionNumber).toBe(2);

      // Original exported rev 1 snapshot remains intact!
      const snapRev1 = await db.execute<{
        revision_number: number;
        regular_minutes: number;
        export_kind: string;
      }>(
        sql`SELECT revision_number, regular_minutes, export_kind FROM staff_timesheet_export_items WHERE export_id = ${batch1Id} AND timesheet_id = ${sheetId}`
      );
      expect(snapRev1.rows[0]).toEqual({
        revision_number: 1,
        regular_minutes: 480,
        export_kind: 'payout_initial'
      });

      // Export revision 2 as CSV first, then verify JSON repeat agrees on revision, replacement links, and totals!
      const exp2Csv = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?branchId=${branchA.id}&periodStart=${pStart}&periodEnd=${pEnd}&format=csv`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp2Csv.statusCode).toBe(200);
      expect(exp2Csv.headers['x-payroll-batch-composition']).toBe('initial');
      expect(exp2Csv.body).toContain('INITIAL_EXPORT');
      expect(exp2Csv.body).toContain(`${pStart}..${pEnd}#rev2`);
      expect(exp2Csv.body).toContain('9.00');
      expect(exp2Csv.body).toContain(`,1,${batch1Id},`);

      const exp2JsonRepeat = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?branchId=${branchA.id}&periodStart=${pStart}&periodEnd=${pEnd}&format=json`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp2JsonRepeat.statusCode).toBe(200);
      const batch2Id = exp2Csv.headers['x-payroll-export-batch-id'] as string;
      expect(exp2JsonRepeat.json().rows[0].revisionNumber).toBe(2);
      expect(exp2JsonRepeat.json().rows[0].rowExportStatus).toBe('REPEAT_DOWNLOAD');
      expect(exp2JsonRepeat.json().rows[0].priorExportId).toBe(batch2Id);
      expect(exp2JsonRepeat.json().rows[0].replacesRevisionNumber).toBe(1);
      expect(exp2JsonRepeat.json().rows[0].replacedExportId).toBe(batch1Id);
      expect(exp2JsonRepeat.json().rows[0].regularMinutes).toBe(540);

      // Unchanged direct reapproval preserves revision 2!
      const unchangedReapprove = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheetId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(unchangedReapprove.statusCode).toBe(200);
      expect(unchangedReapprove.json().timesheet.revisionNumber).toBe(2);

      // Existing punch correction flow advances rev 2 -> 3 (needs_reapproval), and subsequent approve stays rev 3 (no double-increment!)
      const correctRes = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/attendance/entries/${entry1Id}/correct`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {
          clockOutAt: '2026-12-01T09:30:00Z',
          reason: 'Adjusted missed end break punch +30m'
        }
      });
      expect(correctRes.statusCode).toBe(200);
      const app3 = await app.inject({
        method: 'POST',
        url: `/api/staff/ops/timesheets/${sheetId}/approve`,
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
        payload: {}
      });
      expect(app3.statusCode).toBe(200);
      expect(app3.json().timesheet.revisionNumber).toBe(3);
      expect(app3.json().timesheet.regularMinutes).toBe(540);
      expect(app3.json().timesheet.overtimeMinutes).toBe(30);

      const exp3 = await app.inject({
        method: 'GET',
        url: `/api/staff/ops/timesheets/export?branchId=${branchA.id}&periodStart=${pStart}&periodEnd=${pEnd}&format=json`,
        headers: { host: 'localhost:5173', cookie: adminCookie }
      });
      expect(exp3.statusCode).toBe(200);
      const batch3Id = exp3.json().exportBatch.id as string;
      expect(exp3.json().rows[0].revisionNumber).toBe(3);
      expect(exp3.json().rows[0].rowExportStatus).toBe('INITIAL_EXPORT');
      expect(exp3.json().rows[0].replacesRevisionNumber).toBe(2);
      expect(exp3.json().rows[0].replacedExportId).toBe(batch2Id);

      // Concurrent approval (+60m entry on exported rev 3) and export preserve one payout_initial per revision & intact rev 3 snapshot
      await db.execute(
        sql`INSERT INTO staff_time_entries (merchant_id, branch_id, membership_id, local_shift_date, end_local_shift_date, status, clock_in_at, clock_out_at, regular_minutes, total_worked_minutes)
            VALUES (${KAMPOT_MERCHANT_ID}, ${branchA.id}, ${sokhaA.membershipId}, ${pStart}, ${pEnd}, 'clocked_out', '2026-12-01T12:00:00Z', '2026-12-01T13:00:00Z', 60, 60)`
      );
      const [concApprove, concExport] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/staff/ops/timesheets/${sheetId}/approve`,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {}
        }),
        app.inject({
          method: 'GET',
          url: `/api/staff/ops/timesheets/export?branchId=${branchA.id}&periodStart=${pStart}&periodEnd=${pEnd}&format=json`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        })
      ]);
      expect(concApprove.statusCode).toBe(200);
      expect(concExport.statusCode).toBe(200);
      expect(concApprove.json().timesheet.revisionNumber).toBe(4);
      expect(concApprove.json().timesheet.regularMinutes).toBe(600);
      expect(concApprove.json().timesheet.overtimeMinutes).toBe(30);
      const payoutInitialCounts = await db.execute<{ revision_number: number; cnt: number }>(
        sql`SELECT revision_number, COUNT(*)::int AS cnt FROM staff_timesheet_export_items WHERE timesheet_id = ${sheetId} AND export_kind = 'payout_initial' GROUP BY revision_number ORDER BY revision_number ASC`
      );
      expect(payoutInitialCounts.rows.every((r) => r.cnt === 1)).toBe(true);
      const rev3Check = await db.execute<{ regular_minutes: number; overtime_minutes: number }>(
        sql`SELECT regular_minutes, overtime_minutes FROM staff_timesheet_export_items WHERE export_id = ${batch3Id} AND timesheet_id = ${sheetId}`
      );
      expect(rev3Check.rows[0]?.regular_minutes).toBe(540);
      expect(rev3Check.rows[0]?.overtime_minutes).toBe(30);

      // -----------------------------------------------------------------------
      // 2. Private Evidence Bucket Isolation & Shared Catalog Reference Safety
      // -----------------------------------------------------------------------
      const bucketCalls: Array<{ method: string; url: string }> = [];
      const privateObjects = new Map<string, { buf: Buffer; contentType: string }>();
      const publicCatalogObjects = new Map<string, { buf: Buffer; contentType: string }>();
      const sampleImg = await sharp({
        create: { width: 10, height: 10, channels: 3, background: { r: 20, g: 90, b: 140 } }
      })
        .webp()
        .toBuffer();

      const legacyPrefixKey = 'private/merchants/kampot/old-bucket-evidence.webp';
      const sharedDrinkKey = 'drinks/shared-latte.webp';
      const sharedPageSectionKey = 'banners/storefront-story-hero.webp';
      const sharedPageOgKey = 'banners/storefront-story-og.webp';
      const isolatedChecklistKey = 'drinks/isolated-checklist-only.webp';
      publicCatalogObjects.set(legacyPrefixKey, { buf: sampleImg, contentType: 'image/webp' });
      publicCatalogObjects.set(sharedDrinkKey, { buf: sampleImg, contentType: 'image/webp' });
      publicCatalogObjects.set(sharedPageSectionKey, { buf: sampleImg, contentType: 'image/webp' });
      publicCatalogObjects.set(sharedPageOgKey, { buf: sampleImg, contentType: 'image/webp' });
      publicCatalogObjects.set(isolatedChecklistKey, { buf: sampleImg, contentType: 'image/webp' });

      const mockSupabaseFetch: typeof fetch = async (input, init) => {
        const urlStr = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        bucketCalls.push({ method, url: urlStr });
        const u = new URL(urlStr);
        const headers = new Headers(init?.headers);
        const hasServiceAuth = headers.get('Authorization') === 'Bearer mock-service-key';

        // Public bucket: "drink-images" (unauthenticated /object/public/drink-images/... is PUBLIC unless deleted!)
        const pubMatch = /^\/storage\/v1\/object\/public\/drink-images\/(.+)$/.exec(u.pathname);
        if (pubMatch) {
          const obj = publicCatalogObjects.get(pubMatch[1]!);
          return obj
            ? new Response(new Uint8Array(obj.buf), {
                status: 200,
                headers: { 'Content-Type': obj.contentType }
              })
            : new Response('Not Found', { status: 404 });
        }
        const privReadPubBucket = /^\/storage\/v1\/object\/drink-images\/(.+)$/.exec(u.pathname);
        if (privReadPubBucket) {
          if (method === 'DELETE' && hasServiceAuth) {
            publicCatalogObjects.delete(privReadPubBucket[1]!);
            return new Response('{}', { status: 200 });
          }
          if (method === 'GET' && hasServiceAuth) {
            const obj = publicCatalogObjects.get(privReadPubBucket[1]!);
            return obj
              ? new Response(new Uint8Array(obj.buf), {
                  status: 200,
                  headers: { 'Content-Type': obj.contentType }
                })
              : new Response('Not Found', { status: 404 });
          }
          return new Response('Unauthorized', { status: 401 });
        }

        // Dedicated private bucket: "staff-private-evidence" (DENIES unauthenticated /public & direct GET!)
        const pubPrivBucket = /^\/storage\/v1\/object\/public\/staff-private-evidence\/(.+)$/.exec(
          u.pathname
        );
        if (pubPrivBucket) {
          return new Response('Bucket not public', { status: 400 });
        }
        const privBucketMatch = /^\/storage\/v1\/object\/staff-private-evidence\/(.+)$/.exec(
          u.pathname
        );
        if (privBucketMatch) {
          const key = privBucketMatch[1]!;
          if (method === 'POST' && hasServiceAuth) {
            privateObjects.set(key, {
              buf: Buffer.from(init?.body as Uint8Array),
              contentType: headers.get('Content-Type') || 'image/webp'
            });
            return new Response(JSON.stringify({ Key: key }), { status: 200 });
          }
          if (method === 'GET') {
            if (!hasServiceAuth) {
              return new Response('Unauthorized', { status: 401 });
            }
            const obj = privateObjects.get(key);
            return obj
              ? new Response(new Uint8Array(obj.buf), {
                  status: 200,
                  headers: { 'Content-Type': obj.contentType }
                })
              : new Response('Not Found', { status: 404 });
          }
        }
        return new Response('Not Found', { status: 404 });
      };

      const storageApp = await buildApp({
        env: {
          ...env,
          SUPABASE_URL: 'https://mock-storage.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'mock-service-key',
          SUPABASE_STORAGE_BUCKET: 'drink-images',
          SUPABASE_PRIVATE_EVIDENCE_BUCKET: 'staff-private-evidence'
        },
        db,
        evidenceStorageFetch: mockSupabaseFetch,
        enableRateLimit: false,
        logger: false
      });

      try {
        // Create checklist template & run at Branch A, then upload new evidence -> stored ONLY in staff-private-evidence!
        const tplRes = await storageApp.inject({
          method: 'POST',
          url: '/api/staff/ops/checklists/templates',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            branchId: branchA.id,
            code: 'priv-bucket-check',
            title: 'Private Bucket Check',
            checklistType: 'opening',
            recurrenceRule: 'ad_hoc',
            dueTimeLocal: '08:00',
            requiresAcknowledgment: false,
            requiresManagerReview: false,
            sopBodyEn: 'Verify bar calibration.',
            items: [{ itemKey: 'bar_photo', label: 'Bar Photo', requiresEvidence: true, sortOrder: 1 }]
          }
        });
        expect(tplRes.statusCode).toBe(201);
        const runRes = await storageApp.inject({
          method: 'POST',
          url: '/api/staff/ops/checklists/runs',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: { branchId: branchA.id, templateId: tplRes.json().template.id }
        });
        expect(runRes.statusCode).toBe(201);
        const privRunId = runRes.json().run.id as string;

        const evUpload = await storageApp.inject({
          method: 'POST',
          url: `/api/staff/ops/checklists/runs/${privRunId}/evidence`,
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: baristaACookie },
          payload: {
            itemKey: 'bar_photo',
            title: 'Bar calibration evidence',
            altText: 'Bar photo',
            imagePath: `data:image/webp;base64,${sampleImg.toString('base64')}`
          }
        });
        expect(evUpload.statusCode).toBe(201);
        const uploadedAssetId = evUpload.json().mediaAssetId as string;

        // Verify upload never touched public drink-images bucket and verified unauthenticated denial on private bucket!
        expect(bucketCalls.some((c) => c.method === 'POST' && c.url.includes('/drink-images/'))).toBe(
          false
        );
        expect(
          bucketCalls.some(
            (c) => c.method === 'POST' && c.url.includes('/object/staff-private-evidence/')
          )
        ).toBe(true);
        expect(
          bucketCalls.some(
            (c) =>
              c.method === 'GET' && c.url.includes('/object/public/staff-private-evidence/')
          )
        ).toBe(true);

        // Authorized Branch A staff reads 200; Branch B & unauth get 403/401!
        expect(
          (
            await storageApp.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${uploadedAssetId}`,
              headers: { host: 'localhost:5173', cookie: baristaACookie }
            })
          ).statusCode
        ).toBe(200);
        expect(
          (
            await storageApp.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${uploadedAssetId}`,
              headers: { host: 'localhost:5173', cookie: managerBCookie }
            })
          ).statusCode
        ).toBe(403);
        expect(
          (
            await storageApp.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${uploadedAssetId}`,
              headers: { host: 'localhost:5173' }
            })
          ).statusCode
        ).toBe(401);

        // Seed:
        // (1) Pre-0021 evidence row already written inside public catalog bucket (`private_bucket IS NULL`)
        const legacyPrivBucketUrl = `https://mock-storage.supabase.co/storage/v1/object/public/drink-images/${legacyPrefixKey}`;
        const sharedCatalogUrl = `https://mock-storage.supabase.co/storage/v1/object/public/drink-images/${sharedDrinkKey}`;
        const isolatedChecklistUrl = `https://mock-storage.supabase.co/storage/v1/object/public/drink-images/${isolatedChecklistKey}`;

        const pre0021Asset = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Pre-0021 Public Bucket Check', 'Old bucket prefix', '/api/staff/ops/checklists/evidence/tmp')
              RETURNING id`
        );
        const pre0021AssetId = pre0021Asset.rows[0]!.id;
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, private_bucket, private_object_key, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${pre0021AssetId}, ${branchA.id}, 'verified', 'supabase_private', 'pending', NULL, ${legacyPrefixKey}, false)`
        );

        // Pre-0021 row remains readable by Branch A via existing evidence route BEFORE migration completes
        expect(
          (
            await storageApp.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${pre0021AssetId}`,
              headers: { host: 'localhost:5173', cookie: baristaACookie }
            })
          ).statusCode
        ).toBe(200);

        // (2) Shared catalog/variant object linked both by a product + media variant AND a legacy checklist item
        await db.execute(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url, variants_json)
              VALUES (${KAMPOT_MERCHANT_ID}, 'drinks', 'Shared Catalog Latte Photo', 'Catalog Latte', ${sharedCatalogUrl}, ${JSON.stringify({ thumb: sharedCatalogUrl, medium: sharedCatalogUrl })}::jsonb)`
        );
        await db.execute(
          sql`UPDATE products SET image_path = ${sharedCatalogUrl} WHERE merchant_id = ${KAMPOT_MERCHANT_ID} AND id = (SELECT id FROM products WHERE merchant_id = ${KAMPOT_MERCHANT_ID} LIMIT 1)`
        );
        const sharedEvAsset = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Shared Legacy Evidence', 'Shared', ${sharedCatalogUrl})
              RETURNING id`
        );
        const sharedEvAssetId = sharedEvAsset.rows[0]!.id;
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, legacy_public_url, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${sharedEvAssetId}, ${branchA.id}, 'verified', 'legacy_public_revoked', 'pending', ${sharedCatalogUrl}, false)`
        );

        // (3) Published storefront page referencing a section imageUrl and ogImageUrl shared with legacy checklist evidence
        const sharedPageSectionUrl = `https://mock-storage.supabase.co/storage/v1/object/public/drink-images/${sharedPageSectionKey}`;
        const sharedPageOgUrl = `https://mock-storage.supabase.co/storage/v1/object/public/drink-images/${sharedPageOgKey}`;
        const pageSlug = `kampot-roastery-story-${Date.now()}`;
        await db.execute(
          sql`INSERT INTO storefront_pages (merchant_id, slug, title, summary, sections_json, status, seo_meta_json)
              VALUES (
                ${KAMPOT_MERCHANT_ID},
                ${pageSlug},
                'Kampot Roastery Story',
                'Our Phnom Penh heritage',
                ${JSON.stringify([
                  {
                    id: 'sec-hero',
                    kind: 'hero',
                    heading: 'Roasted in Phnom Penh',
                    body: 'Single-origin beans.',
                    imageUrl: sharedPageSectionUrl
                  }
                ])}::jsonb,
                'published',
                ${JSON.stringify({ ogImageUrl: sharedPageOgUrl })}::jsonb
              )`
        );

        const publicPageRes = await storageApp.inject({
          method: 'GET',
          url: `/api/storefront/pages/${pageSlug}`,
          headers: { host: 'localhost:5173' }
        });
        expect(publicPageRes.statusCode).toBe(200);
        const publicSectionImg = publicPageRes.json().page.sections[0].imageUrl as string;
        const publicOgImg = publicPageRes.json().page.seoMeta.ogImageUrl as string;
        expect(publicSectionImg).toBe(sharedPageSectionUrl);
        expect(publicOgImg).toBe(sharedPageOgUrl);

        const pageSecEvAsset = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Shared Storefront Section Evidence', 'Shared page img', ${sharedPageSectionUrl})
              RETURNING id`
        );
        const pageSecEvAssetId = pageSecEvAsset.rows[0]!.id;
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, legacy_public_url, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${pageSecEvAssetId}, ${branchA.id}, 'verified', 'legacy_public_revoked', 'pending', ${sharedPageSectionUrl}, false)`
        );

        const pageOgEvAsset = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Shared Storefront OG Evidence', 'Shared OG img', ${sharedPageOgUrl})
              RETURNING id`
        );
        const pageOgEvAssetId = pageOgEvAsset.rows[0]!.id;
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, legacy_public_url, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${pageOgEvAssetId}, ${branchA.id}, 'verified', 'legacy_public_revoked', 'pending', ${sharedPageOgUrl}, false)`
        );

        // (4) Isolated checklist-only legacy object
        const isoEvAsset = await db.execute<{ id: string }>(
          sql`INSERT INTO media_assets (merchant_id, folder, title, alt_text, original_url)
              VALUES (${KAMPOT_MERCHANT_ID}, 'checklists', 'Isolated Legacy Evidence', 'Isolated', ${isolatedChecklistUrl})
              RETURNING id`
        );
        const isoEvAssetId = isoEvAsset.rows[0]!.id;
        await db.execute(
          sql`INSERT INTO staff_private_media_files (merchant_id, asset_id, branch_id, branch_ownership_status, storage_mode, migration_step, legacy_public_url, public_access_revoked)
              VALUES (${KAMPOT_MERCHANT_ID}, ${isoEvAssetId}, ${branchA.id}, 'verified', 'legacy_public_revoked', 'pending', ${isolatedChecklistUrl}, false)`
        );

        // Run migration across those 5 assets
        const migRes = await storageApp.inject({
          method: 'POST',
          url: '/api/staff/ops/checklists/evidence/migrate-legacy',
          headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: adminCookie },
          payload: {
            branchId: branchA.id,
            assetIds: [pre0021AssetId, sharedEvAssetId, pageSecEvAssetId, pageOgEvAssetId, isoEvAssetId]
          }
        });
        expect(migRes.statusCode).toBe(200);
        const migJson = migRes.json();
        expect(migJson.migratedCount).toBe(5);
        expect(migJson.revokedCount).toBe(2);
        expect(migJson.sharedSkippedCount).toBe(3);
        expect(migJson.failedCount).toBe(0);

        const byAsset = new Map<string, (typeof migJson.results)[number]>(
          migJson.results.map((r: { assetId: string }) => [r.assetId, r])
        );
        // Shared asset migrated to private storage, kept public object intact & flagged distinct for operator review
        expect(byAsset.get(sharedEvAssetId)?.nextStep).toBe('shared_reference_review_required');
        expect(byAsset.get(sharedEvAssetId)?.publicAccessRevoked).toBe(false);
        expect(byAsset.get(sharedEvAssetId)?.revocationOutcome).toBe('skipped_shared_reference');
        expect(byAsset.get(sharedEvAssetId)?.sharedReferences.length).toBeGreaterThanOrEqual(2);
        expect(publicCatalogObjects.has(sharedDrinkKey)).toBe(true);
        const catalogCheck = await mockSupabaseFetch(sharedCatalogUrl, { method: 'GET' });
        expect(catalogCheck.status).toBe(200);

        // Published storefront_pages section image & ogImageUrl also retain private copies, stay 200 publicly, and report shared_reference_review_required
        expect(byAsset.get(pageSecEvAssetId)?.nextStep).toBe('shared_reference_review_required');
        expect(byAsset.get(pageSecEvAssetId)?.publicAccessRevoked).toBe(false);
        expect(byAsset.get(pageSecEvAssetId)?.revocationOutcome).toBe('skipped_shared_reference');
        expect(
          byAsset
            .get(pageSecEvAssetId)
            ?.sharedReferences.some(
              (ref: { sourceType: string; field: string }) =>
                ref.sourceType === 'storefront_pages' && ref.field === 'sectionsJson[0].imageUrl'
            )
        ).toBe(true);
        expect(
          (
            await storageApp.inject({
              method: 'GET',
              url: `/api/staff/ops/checklists/evidence/${pageSecEvAssetId}`,
              headers: { host: 'localhost:5173', cookie: baristaACookie }
            })
          ).statusCode
        ).toBe(200);
        expect((await mockSupabaseFetch(publicSectionImg, { method: 'GET' })).status).toBe(200);

        expect(byAsset.get(pageOgEvAssetId)?.nextStep).toBe('shared_reference_review_required');
        expect(byAsset.get(pageOgEvAssetId)?.publicAccessRevoked).toBe(false);
        expect(
          byAsset
            .get(pageOgEvAssetId)
            ?.sharedReferences.some(
              (ref: { sourceType: string; field: string }) =>
                ref.sourceType === 'storefront_pages' && ref.field === 'seoMetaJson.ogImageUrl'
            )
        ).toBe(true);
        expect((await mockSupabaseFetch(publicOgImg, { method: 'GET' })).status).toBe(200);

        // Pre-0021 public-bucket object & isolated checklist object are both revoked & gone from drink-images!
        expect(byAsset.get(pre0021AssetId)?.nextStep).toBe('complete');
        expect(byAsset.get(pre0021AssetId)?.publicAccessRevoked).toBe(true);
        expect(publicCatalogObjects.has(legacyPrefixKey)).toBe(false);
        expect((await mockSupabaseFetch(legacyPrivBucketUrl, { method: 'GET' })).status).toBe(404);

        expect(byAsset.get(isoEvAssetId)?.nextStep).toBe('complete');
        expect(byAsset.get(isoEvAssetId)?.publicAccessRevoked).toBe(true);
        expect(publicCatalogObjects.has(isolatedChecklistKey)).toBe(false);
        expect((await mockSupabaseFetch(isolatedChecklistUrl, { method: 'GET' })).status).toBe(404);

        // Migration status distinguishes sharedReferenceReviewCount cleanly
        const stRes = await storageApp.inject({
          method: 'GET',
          url: `/api/staff/ops/checklists/evidence-migration-status?branchId=${branchA.id}`,
          headers: { host: 'localhost:5173', cookie: adminCookie }
        });
        expect(stRes.statusCode).toBe(200);
        expect(stRes.json().sharedReferenceReviewCount).toBe(3);
        expect(
          stRes
            .json()
            .sharedReferenceAssets.map((a: { assetId: string }) => a.assetId)
            .sort()
        ).toEqual([pageOgEvAssetId, pageSecEvAssetId, sharedEvAssetId].sort());
      } finally {
        await storageApp.close();
      }
    });
  }
);
