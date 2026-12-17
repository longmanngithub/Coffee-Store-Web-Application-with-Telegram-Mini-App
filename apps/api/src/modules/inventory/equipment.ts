import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  evaluateEquipmentReadinessState,
  ingestEquipmentTelemetrySchema,
  setEquipmentManualOverrideSchema,
  simulateEquipmentTelemetrySchema,
  type BranchEquipmentStatusDto,
  type EquipmentBranchOverviewDto,
  type EquipmentOperationalStatus,
  type EquipmentReadinessSource
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { branchEquipmentStatus } from '../../db/catalogRecipesSchema.js';
import { equipmentTelemetryEvents } from '../../db/inventoryProcurementSchema.js';
import { pickupLocations, products } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { resolveRuntimeAutomationSecrets } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import { getOrCreateInventoryPolicy } from './ledger.js';

function verifyTimingSafeSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function evaluateEquipmentDto(
  row: typeof branchEquipmentStatus.$inferSelect,
  policy: { defaultTelemetryStaleSeconds: number; failClosedOnStaleTelemetry: boolean },
  affectedProducts: Array<{ id: string; slug: string; name: string }>,
  now: Date = new Date()
): BranchEquipmentStatusDto {
  const staleAfterSec = row.staleAfterSeconds ?? policy.defaultTelemetryStaleSeconds;
  const readiness = evaluateEquipmentReadinessState({
    maintenanceRestrictionActive: row.maintenanceRestrictionActive,
    maintenanceRestrictionReason: row.maintenanceRestrictionReason,
    manualOverrideActive: row.manualOverrideActive,
    manualOverrideOperational: row.manualOverrideOperational,
    isOperational: row.isOperational,
    operationalStatus: row.operationalStatus,
    readinessSource: row.readinessSource,
    lastTelemetryStatus: row.lastTelemetryStatus,
    lastTelemetryAt: row.lastTelemetryAt,
    staleAfterSeconds: staleAfterSec,
    failClosedOnStaleTelemetry: policy.failClosedOnStaleTelemetry,
    now
  });

  return {
    id: row.id,
    merchantId: row.merchantId,
    branchId: row.branchId,
    equipmentCode: row.equipmentCode,
    equipmentName: row.equipmentName,
    isOperational: readiness.effectiveOperational,
    note: row.note,
    updatedAt: row.updatedAt.toISOString(),
    operationalStatus: readiness.effectiveStatus,
    readinessSource: readiness.effectiveSource,
    manualOverrideActive: row.manualOverrideActive,
    manualOverrideOperational: row.manualOverrideOperational,
    manualOverrideReason: row.manualOverrideReason,
    manualOverrideAt: row.manualOverrideAt?.toISOString() ?? null,
    maintenanceRestrictionActive: row.maintenanceRestrictionActive,
    maintenanceRestrictionReason: row.maintenanceRestrictionReason,
    activeMaintenanceTicketId: row.activeMaintenanceTicketId,
    assetTag: row.assetTag,
    serialNumber: row.serialNumber,
    modelName: row.modelName,
    lastTelemetryStatus: (row.lastTelemetryStatus as EquipmentOperationalStatus | null) ?? null,
    lastTelemetryAt: row.lastTelemetryAt?.toISOString() ?? null,
    lastSequenceNum: row.lastSequenceNum,
    staleAfterSeconds: staleAfterSec,
    isStale: readiness.isStale,
    staleReason: readiness.staleReason,
    affectedProducts
  };
}

async function processEquipmentTelemetrySignal(
  db: AppDb,
  params: {
    merchantId: string;
    branchId: string;
    equipmentCode: string;
    equipmentName?: string;
    eventId: string;
    source: EquipmentReadinessSource;
    operationalStatus: 'operational' | 'degraded' | 'offline';
    sequenceNum: number;
    observedAt: Date;
    staleAfterSeconds?: number;
    note?: string | null;
    metrics?: Record<string, unknown>;
  }
): Promise<{
  idempotentReplay: boolean;
  processingOutcome: string;
  equipment: typeof branchEquipmentStatus.$inferSelect;
}> {
  const now = new Date();
  return db.transaction(async (tx) => {
    const [existingEvent] = await tx
      .select()
      .from(equipmentTelemetryEvents)
      .where(
        and(
          eq(equipmentTelemetryEvents.merchantId, params.merchantId),
          eq(equipmentTelemetryEvents.eventId, params.eventId)
        )
      )
      .limit(1);

    const [currentEq] = await tx
      .select()
      .from(branchEquipmentStatus)
      .where(
        and(
          eq(branchEquipmentStatus.branchId, params.branchId),
          eq(branchEquipmentStatus.equipmentCode, params.equipmentCode)
        )
      )
      .for('update')
      .limit(1);

    if (existingEvent && currentEq) {
      return {
        idempotentReplay: true,
        processingOutcome: 'duplicate_ignored',
        equipment: currentEq
      };
    }

    const eqName =
      params.equipmentName ??
      currentEq?.equipmentName ??
      params.equipmentCode.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    const isOutOfOrder =
      Boolean(currentEq) &&
      (params.sequenceNum < currentEq!.lastSequenceNum ||
        (params.sequenceNum === currentEq!.lastSequenceNum &&
          currentEq!.lastTelemetryAt !== null &&
          params.observedAt.getTime() < currentEq!.lastTelemetryAt.getTime()));

    let outcome = 'applied';
    if (isOutOfOrder) {
      outcome = 'ignored_out_of_order';
    } else if (currentEq?.maintenanceRestrictionActive) {
      outcome = 'recorded_under_maintenance_restriction';
    } else if (currentEq?.manualOverrideActive) {
      outcome = 'recorded_under_manual_override';
    }

    await tx
      .insert(equipmentTelemetryEvents)
      .values({
        merchantId: params.merchantId,
        branchId: params.branchId,
        equipmentCode: params.equipmentCode,
        eventId: params.eventId,
        source: params.source,
        operationalStatus: params.operationalStatus,
        sequenceNum: params.sequenceNum,
        observedAt: params.observedAt,
        receivedAt: now,
        processingOutcome: outcome,
        metricsJson: params.metrics ?? {}
      })
      .onConflictDoNothing({
        target: [equipmentTelemetryEvents.merchantId, equipmentTelemetryEvents.eventId]
      });

    if (isOutOfOrder && currentEq) {
      return {
        idempotentReplay: false,
        processingOutcome: outcome,
        equipment: currentEq
      };
    }

    const nextIsOperational = currentEq?.maintenanceRestrictionActive
      ? false
      : currentEq?.manualOverrideActive
        ? Boolean(currentEq.manualOverrideOperational ?? currentEq.isOperational)
        : params.operationalStatus !== 'offline';

    const nextReadinessSource = currentEq?.maintenanceRestrictionActive
      ? 'maintenance_restriction'
      : currentEq?.manualOverrideActive
        ? 'manual_override'
        : params.source;
    const nextOpStatus = currentEq?.maintenanceRestrictionActive
      ? 'out_of_service_maintenance'
      : currentEq?.manualOverrideActive
        ? currentEq.operationalStatus
        : params.operationalStatus;

    const [saved] = await tx
      .insert(branchEquipmentStatus)
      .values({
        merchantId: params.merchantId,
        branchId: params.branchId,
        equipmentCode: params.equipmentCode,
        equipmentName: eqName,
        isOperational: nextIsOperational,
        operationalStatus: nextOpStatus,
        readinessSource: nextReadinessSource,
        lastTelemetryStatus: params.operationalStatus,
        lastTelemetryAt: params.observedAt,
        lastTelemetryEventId: params.eventId,
        lastSequenceNum: params.sequenceNum,
        staleAfterSeconds: params.staleAfterSeconds ?? 300,
        telemetryMetadataJson: params.metrics ?? {},
        note: params.note ?? null,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [branchEquipmentStatus.branchId, branchEquipmentStatus.equipmentCode],
        set: {
          equipmentName: eqName,
          isOperational: nextIsOperational,
          operationalStatus: nextOpStatus,
          readinessSource: nextReadinessSource,
          lastTelemetryStatus: params.operationalStatus,
          lastTelemetryAt: params.observedAt,
          lastTelemetryEventId: params.eventId,
          lastSequenceNum: params.sequenceNum,
          ...(params.staleAfterSeconds !== undefined
            ? { staleAfterSeconds: params.staleAfterSeconds }
            : {}),
          telemetryMetadataJson: params.metrics ?? {},
          ...(params.note !== undefined ? { note: params.note } : {}),
          updatedAt: now
        }
      })
      .returning();

    return {
      idempotentReplay: false,
      processingOutcome: outcome,
      equipment: saved!
    };
  });
}

async function buildBranchEquipmentOverview(
  db: AppDb,
  merchantId: string,
  branchId: string
): Promise<EquipmentBranchOverviewDto> {
  const [branch] = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, merchantId)))
    .limit(1);
  if (!branch) throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');

  const [policy, eqRows, prodRows, recentEvents] = await Promise.all([
    getOrCreateInventoryPolicy(db, merchantId),
    db
      .select()
      .from(branchEquipmentStatus)
      .where(and(eq(branchEquipmentStatus.merchantId, merchantId), eq(branchEquipmentStatus.branchId, branchId)))
      .orderBy(asc(branchEquipmentStatus.equipmentName)),
    db
      .select({
        id: products.id,
        slug: products.slug,
        name: products.name,
        requiredEquipmentCodesJson: products.requiredEquipmentCodesJson
      })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), eq(products.isArchived, false))),
    db
      .select()
      .from(equipmentTelemetryEvents)
      .where(and(eq(equipmentTelemetryEvents.merchantId, merchantId), eq(equipmentTelemetryEvents.branchId, branchId)))
      .orderBy(desc(equipmentTelemetryEvents.receivedAt))
      .limit(30)
  ]);

  const now = new Date();
  const prodsByEquipment = new Map<string, Array<{ id: string; slug: string; name: string }>>();
  for (const p of prodRows) {
    for (const code of p.requiredEquipmentCodesJson ?? []) {
      const list = prodsByEquipment.get(code) ?? [];
      list.push({ id: p.id, slug: p.slug, name: p.name });
      prodsByEquipment.set(code, list);
    }
  }

  return {
    branchId: branch.id,
    branchName: branch.name,
    hardwareVerificationStatus: 'simulated_software_verified_awaiting_live_hardware',
    telemetryPolicy: {
      defaultStaleSeconds: policy.defaultTelemetryStaleSeconds,
      failClosedOnStaleTelemetry: policy.failClosedOnStaleTelemetry,
      manualOverridePrecedence:
        'Authorized staff manual overrides take precedence over telemetry for effective readiness; incoming telemetry continues recording last_telemetry_status and timestamp.'
    },
    equipment: eqRows.map((row) =>
      evaluateEquipmentDto(row, policy, prodsByEquipment.get(row.equipmentCode) ?? [], now)
    ),
    recentEvents: recentEvents.map((ev) => ({
      id: ev.id,
      merchantId: ev.merchantId,
      branchId: ev.branchId,
      equipmentCode: ev.equipmentCode,
      eventId: ev.eventId,
      source: ev.source,
      operationalStatus: ev.operationalStatus,
      sequenceNum: ev.sequenceNum,
      observedAt: ev.observedAt.toISOString(),
      receivedAt: ev.receivedAt.toISOString(),
      processingOutcome: ev.processingOutcome,
      metrics: ev.metricsJson ?? {}
    }))
  };
}

export function registerEquipmentTelemetryRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  // 1. Authenticated External Device Telemetry Ingestion (with timing-safe shared secret)
  fastify.post('/api/equipment/telemetry', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;

    const providedToken =
      typeof request.headers['x-equipment-telemetry-token'] === 'string'
        ? request.headers['x-equipment-telemetry-token']
        : undefined;
    const autoSecrets = await resolveRuntimeAutomationSecrets(
      integrationResolver,
      env,
      merchant.merchantId
    );
    if (!verifyTimingSafeSecret(providedToken, autoSecrets.equipmentTelemetrySecret)) {
      throw unauthorized(
        'INVALID_TELEMETRY_TOKEN',
        'Valid X-Equipment-Telemetry-Token header is required.'
      );
    }

    const body = parseBody(ingestEquipmentTelemetrySchema, request.body);
    const [branch] = await db
      .select({ id: pickupLocations.id })
      .from(pickupLocations)
      .where(and(eq(pickupLocations.id, body.branchId), eq(pickupLocations.merchantId, merchant.merchantId)))
      .limit(1);
    if (!branch) throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');

    const res = await processEquipmentTelemetrySignal(db, {
      merchantId: merchant.merchantId,
      branchId: body.branchId,
      equipmentCode: body.equipmentCode,
      equipmentName: body.equipmentName,
      eventId: body.eventId,
      source: 'telemetry',
      operationalStatus: body.operationalStatus,
      sequenceNum: body.sequenceNum,
      observedAt: body.observedAt ? new Date(body.observedAt) : new Date(),
      staleAfterSeconds: body.staleAfterSeconds,
      note: body.note,
      metrics: body.metrics
    });

    const policy = await getOrCreateInventoryPolicy(db, merchant.merchantId);
    return {
      ok: true,
      idempotentReplay: res.idempotentReplay,
      processingOutcome: res.processingOutcome,
      equipment: evaluateEquipmentDto(res.equipment, policy, [])
    };
  });

  // 2. Staff Authenticated Overview, Telemetry, Simulator & Manual Override
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/equipment/overview',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.availability.toggle', 'catalog.read', 'orders.read', 'ops.maintenance.manage'],
        branchId
      });
      if (!scoped) return;
      if (!branchId) {
        if (
          scoped.access.branchScopeMode === 'selected_branches' &&
          scoped.access.allowedBranchIds.length === 0
        ) {
          throw forbidden('BRANCH_ACCESS_DENIED', 'Your role has no assigned branches.');
        }
        const [firstBranch] = await db
          .select({ id: pickupLocations.id })
          .from(pickupLocations)
          .where(
            and(
              eq(pickupLocations.merchantId, scoped.merchant.merchantId),
              ...(scoped.access.branchScopeMode === 'selected_branches'
                ? [inArray(pickupLocations.id, scoped.access.allowedBranchIds)]
                : [])
            )
          )
          .orderBy(desc(pickupLocations.isDefault), asc(pickupLocations.sortOrder))
          .limit(1);
        if (!firstBranch) throw notFound('LOCATION_NOT_FOUND', 'No branch found.');
        return { overview: await buildBranchEquipmentOverview(db, scoped.merchant.merchantId, firstBranch.id) };
      }

      if (!canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      return { overview: await buildBranchEquipmentOverview(db, scoped.merchant.merchantId, branchId) };
    }
  );

  fastify.post('/api/staff/equipment/telemetry', async (request, reply) => {
    const body = parseBody(ingestEquipmentTelemetrySchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const res = await processEquipmentTelemetrySignal(db, {
      merchantId: scoped.merchant.merchantId,
      branchId: body.branchId,
      equipmentCode: body.equipmentCode,
      equipmentName: body.equipmentName,
      eventId: body.eventId,
      source: 'telemetry',
      operationalStatus: body.operationalStatus,
      sequenceNum: body.sequenceNum,
      observedAt: body.observedAt ? new Date(body.observedAt) : new Date(),
      staleAfterSeconds: body.staleAfterSeconds,
      note: body.note,
      metrics: body.metrics
    });

    return {
      ok: true,
      idempotentReplay: res.idempotentReplay,
      processingOutcome: res.processingOutcome,
      overview: await buildBranchEquipmentOverview(db, scoped.merchant.merchantId, body.branchId)
    };
  });

  fastify.post('/api/staff/equipment/simulate', async (request, reply) => {
    const body = parseBody(simulateEquipmentTelemetrySchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const merchantId = scoped.merchant.merchantId;
    const [existing] = await db
      .select()
      .from(branchEquipmentStatus)
      .where(
        and(
          eq(branchEquipmentStatus.branchId, body.branchId),
          eq(branchEquipmentStatus.equipmentCode, body.equipmentCode)
        )
      )
      .limit(1);

    const now = new Date();
    const policy = await getOrCreateInventoryPolicy(db, merchantId);

    if (body.scenario === 'stale') {
      const staleAfterSec = existing?.staleAfterSeconds ?? policy.defaultTelemetryStaleSeconds;
      const staleTime = new Date(now.getTime() - (staleAfterSec + 120) * 1000);
      const res = await processEquipmentTelemetrySignal(db, {
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        eventId: `sim-stale-${Date.now()}`,
        source: 'simulator',
        operationalStatus: 'operational',
        sequenceNum: (existing?.lastSequenceNum ?? 0) + 1,
        observedAt: staleTime,
        staleAfterSeconds: staleAfterSec,
        note: body.note ?? 'Simulated stale sensor signal',
        metrics: { simulatedScenario: 'stale' }
      });
      return {
        scenario: body.scenario,
        processingOutcome: res.processingOutcome,
        idempotentReplay: res.idempotentReplay,
        overview: await buildBranchEquipmentOverview(db, merchantId, body.branchId)
      };
    }

    if (body.scenario === 'duplicate' && existing?.lastTelemetryEventId) {
      const res = await processEquipmentTelemetrySignal(db, {
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        eventId: existing.lastTelemetryEventId,
        source: 'simulator',
        operationalStatus: 'offline',
        sequenceNum: existing.lastSequenceNum,
        observedAt: now,
        note: 'Simulated duplicate telemetry packet',
        metrics: { simulatedScenario: 'duplicate' }
      });
      return {
        scenario: body.scenario,
        processingOutcome: res.processingOutcome,
        idempotentReplay: res.idempotentReplay,
        overview: await buildBranchEquipmentOverview(db, merchantId, body.branchId)
      };
    }

    if (body.scenario === 'out_of_order') {
      const olderSeq = Math.max(0, (existing?.lastSequenceNum ?? 1) - 1);
      const olderTime = new Date(
        (existing?.lastTelemetryAt?.getTime() ?? now.getTime()) - 60_000
      );
      const res = await processEquipmentTelemetrySignal(db, {
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        eventId: `sim-ooo-${Date.now()}`,
        source: 'simulator',
        operationalStatus: 'offline',
        sequenceNum: olderSeq,
        observedAt: olderTime,
        note: 'Simulated out-of-order delayed packet',
        metrics: { simulatedScenario: 'out_of_order' }
      });
      return {
        scenario: body.scenario,
        processingOutcome: res.processingOutcome,
        idempotentReplay: res.idempotentReplay,
        overview: await buildBranchEquipmentOverview(db, merchantId, body.branchId)
      };
    }

    const opStatus: 'operational' | 'degraded' | 'offline' =
      body.scenario === 'outage'
        ? 'offline'
        : body.scenario === 'degraded'
          ? 'degraded'
          : 'operational';

    const res = await processEquipmentTelemetrySignal(db, {
      merchantId,
      branchId: body.branchId,
      equipmentCode: body.equipmentCode,
      equipmentName: body.equipmentName,
      eventId: `sim-${body.scenario}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      source: 'simulator',
      operationalStatus: opStatus,
      sequenceNum: (existing?.lastSequenceNum ?? 0) + 1,
      observedAt: now,
      note:
        body.note ??
        (body.scenario === 'outage'
          ? 'Simulated equipment outage'
          : body.scenario === 'degraded'
            ? 'Simulated degraded boiler pressure'
            : 'Simulated equipment recovery'),
      metrics: { simulatedScenario: body.scenario }
    });

    return {
      scenario: body.scenario,
      processingOutcome: res.processingOutcome,
      idempotentReplay: res.idempotentReplay,
      overview: await buildBranchEquipmentOverview(db, merchantId, body.branchId)
    };
  });

  fastify.put('/api/staff/equipment/manual-override', async (request, reply) => {
    const body = parseBody(setEquipmentManualOverrideSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.availability.toggle', 'merchant.branches.overrides', 'merchant.branches.manage'],
      branchId: body.branchId
    });
    if (!scoped) return;
    if (!canAccessBranch(scoped.access, body.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const merchantId = scoped.merchant.merchantId;
    const now = new Date();
    const eqName =
      body.equipmentName ??
      body.equipmentCode.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

    const [existing] = await db
      .select()
      .from(branchEquipmentStatus)
      .where(
        and(
          eq(branchEquipmentStatus.branchId, body.branchId),
          eq(branchEquipmentStatus.equipmentCode, body.equipmentCode)
        )
      )
      .limit(1);

    if (
      existing?.maintenanceRestrictionActive &&
      body.manualOverrideActive &&
      (body.isOperational ?? true)
    ) {
      throw conflict(
        'MAINTENANCE_RESTRICTION_ACTIVE',
        existing.maintenanceRestrictionReason ||
          'Equipment has an active maintenance out-of-service restriction. Close the repair ticket before restoring service.'
      );
    }

    if (body.manualOverrideActive) {
      const overrideOp = body.isOperational ?? true;
      await db
        .insert(branchEquipmentStatus)
        .values({
          merchantId,
          branchId: body.branchId,
          equipmentCode: body.equipmentCode,
          equipmentName: existing?.equipmentName ?? eqName,
          isOperational: overrideOp,
          operationalStatus: 'maintenance_override',
          readinessSource: 'manual_override',
          manualOverrideActive: true,
          manualOverrideOperational: overrideOp,
          manualOverrideReason: body.reason ?? 'Authorized staff manual override',
          manualOverrideByUserId: scoped.staff.staffUserId,
          manualOverrideAt: now,
          note: body.reason ?? existing?.note ?? null,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: [branchEquipmentStatus.branchId, branchEquipmentStatus.equipmentCode],
          set: {
            isOperational: overrideOp,
            operationalStatus: 'maintenance_override',
            readinessSource: 'manual_override',
            manualOverrideActive: true,
            manualOverrideOperational: overrideOp,
            manualOverrideReason: body.reason ?? 'Authorized staff manual override',
            manualOverrideByUserId: scoped.staff.staffUserId,
            manualOverrideAt: now,
            note: body.reason ?? existing?.note ?? null,
            updatedAt: now
          }
        });
    } else if (existing) {
      if (existing.maintenanceRestrictionActive) {
        await db
          .update(branchEquipmentStatus)
          .set({
            manualOverrideActive: false,
            manualOverrideOperational: null,
            manualOverrideReason: null,
            operationalStatus: 'out_of_service_maintenance',
            readinessSource: 'maintenance_restriction',
            isOperational: false,
            updatedAt: now
          })
          .where(eq(branchEquipmentStatus.id, existing.id));
      } else {
        const restoredStatus = (existing.lastTelemetryStatus ?? 'operational') as EquipmentOperationalStatus;
        const restoredOp = restoredStatus !== 'offline';
        await db
          .update(branchEquipmentStatus)
          .set({
            manualOverrideActive: false,
            manualOverrideOperational: null,
            manualOverrideReason: null,
            operationalStatus: restoredStatus,
            readinessSource: existing.lastTelemetryAt ? 'telemetry' : 'manual_override',
            isOperational: restoredOp,
            updatedAt: now
          })
          .where(eq(branchEquipmentStatus.id, existing.id));
      }
    }

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'equipment.manual_override.updated',
      targetType: 'branch_equipment_status',
      targetId: existing?.id ?? body.branchId,
      metadata: {
        equipmentCode: body.equipmentCode,
        manualOverrideActive: body.manualOverrideActive,
        isOperational: body.isOperational ?? null,
        reason: body.reason ?? null
      }
    });

    return {
      overview: await buildBranchEquipmentOverview(db, merchantId, body.branchId)
    };
  });
}
