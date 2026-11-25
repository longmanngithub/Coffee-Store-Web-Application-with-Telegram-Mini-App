import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  closeRepairTicketSchema,
  createEquipmentInspectionSchema,
  createRepairTicketSchema,
  evaluateEquipmentReadinessState,
  updateRepairTicketSchema,
  upsertMaintenanceScheduleSchema,
  type EquipmentInspectionLogDto,
  type EquipmentMaintenanceScheduleDto,
  type EquipmentOperationalStatus,
  type EquipmentReadinessSource,
  type EquipmentRepairTicketDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { branchEquipmentStatus } from '../../db/catalogRecipesSchema.js';
import {
  equipmentInspectionLogs,
  equipmentMaintenanceSchedules,
  equipmentRepairTickets
} from '../../db/staffOpsSchema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { getOrCreateInventoryPolicy } from '../inventory/ledger.js';
import type { DbOrTx } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import { canActorAccessBranchOrThrow, loadBranchNameMap } from './helpers.js';

function formatTicketNumber(): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `MNT-KC-${Date.now().toString().slice(-5)}-${rand}`;
}

async function syncEquipmentMaintenanceLockout(
  tx: DbOrTx,
  params: {
    merchantId: string;
    branchId: string;
    equipmentCode: string;
    equipmentName: string;
    actorUserId: string;
    assetTag?: string | null;
    serialNumber?: string | null;
    modelName?: string | null;
  }
): Promise<{ maintenanceRestrictionActive: boolean; activeTicketId: string | null }> {
  const blockingTickets = await tx
    .select()
    .from(equipmentRepairTickets)
    .where(
      and(
        eq(equipmentRepairTickets.merchantId, params.merchantId),
        eq(equipmentRepairTickets.branchId, params.branchId),
        eq(equipmentRepairTickets.equipmentCode, params.equipmentCode),
        eq(equipmentRepairTickets.takesEquipmentOutOfService, true),
        ne(equipmentRepairTickets.status, 'closed')
      )
    )
    .orderBy(desc(equipmentRepairTickets.createdAt));

  const [existingEq] = await tx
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

  const now = new Date();
  if (blockingTickets.length > 0) {
    const primary = blockingTickets[0]!;
    const reason = `Repair ticket ${primary.ticketNumber}: ${primary.issueSummary}`;
    await tx
      .insert(branchEquipmentStatus)
      .values({
        merchantId: params.merchantId,
        branchId: params.branchId,
        equipmentCode: params.equipmentCode,
        equipmentName: params.equipmentName,
        isOperational: false,
        operationalStatus: 'out_of_service_maintenance',
        readinessSource: 'maintenance_restriction',
        maintenanceRestrictionActive: true,
        maintenanceRestrictionReason: reason,
        activeMaintenanceTicketId: primary.id,
        maintenanceRestrictedByUserId: params.actorUserId,
        maintenanceRestrictedAt: now,
        assetTag: params.assetTag ?? null,
        serialNumber: params.serialNumber ?? null,
        modelName: params.modelName ?? null,
        note: reason,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [branchEquipmentStatus.branchId, branchEquipmentStatus.equipmentCode],
        set: {
          equipmentName: params.equipmentName,
          isOperational: false,
          operationalStatus: 'out_of_service_maintenance',
          readinessSource: 'maintenance_restriction',
          maintenanceRestrictionActive: true,
          maintenanceRestrictionReason: reason,
          activeMaintenanceTicketId: primary.id,
          maintenanceRestrictedByUserId: params.actorUserId,
          maintenanceRestrictedAt: now,
          ...(params.assetTag !== undefined ? { assetTag: params.assetTag } : {}),
          ...(params.serialNumber !== undefined ? { serialNumber: params.serialNumber } : {}),
          ...(params.modelName !== undefined ? { modelName: params.modelName } : {}),
          note: reason,
          updatedAt: now
        }
      });
    return { maintenanceRestrictionActive: true, activeTicketId: primary.id };
  }

  if (existingEq) {
    const policy = await getOrCreateInventoryPolicy(tx as AppDb, params.merchantId);
    const prevSource: EquipmentReadinessSource = existingEq.manualOverrideActive
      ? 'manual_override'
      : existingEq.lastTelemetryAt
        ? 'telemetry'
        : 'manual_override';
    const prevStatus: EquipmentOperationalStatus = existingEq.manualOverrideActive
      ? 'maintenance_override'
      : ((existingEq.lastTelemetryStatus ?? 'operational') as EquipmentOperationalStatus);
    const evaluated = evaluateEquipmentReadinessState({
      maintenanceRestrictionActive: false,
      manualOverrideActive: existingEq.manualOverrideActive,
      manualOverrideOperational: existingEq.manualOverrideOperational,
      isOperational: existingEq.manualOverrideActive
        ? Boolean(existingEq.manualOverrideOperational ?? true)
        : prevStatus !== 'offline',
      operationalStatus: prevStatus,
      readinessSource: prevSource,
      lastTelemetryStatus: existingEq.lastTelemetryStatus,
      lastTelemetryAt: existingEq.lastTelemetryAt,
      staleAfterSeconds: existingEq.staleAfterSeconds ?? policy.defaultTelemetryStaleSeconds,
      failClosedOnStaleTelemetry: policy.failClosedOnStaleTelemetry,
      now
    });

    await tx
      .update(branchEquipmentStatus)
      .set({
        maintenanceRestrictionActive: false,
        maintenanceRestrictionReason: null,
        activeMaintenanceTicketId: null,
        isOperational: evaluated.effectiveOperational,
        operationalStatus: evaluated.effectiveStatus,
        readinessSource: evaluated.effectiveSource,
        note: 'All out-of-service maintenance tickets closed.',
        updatedAt: now
      })
      .where(eq(branchEquipmentStatus.id, existingEq.id));
  }

  return { maintenanceRestrictionActive: false, activeTicketId: null };
}

export function registerStaffOpsMaintenanceRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub
): void {
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/maintenance/schedules',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['ops.maintenance.manage', 'catalog.availability.toggle'],
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { schedules: [] };
      }

      const [rows, branchMap] = await Promise.all([
        db
          .select()
          .from(equipmentMaintenanceSchedules)
          .where(
            and(
              eq(equipmentMaintenanceSchedules.merchantId, merchantId),
              ...(branchId
                ? [eq(equipmentMaintenanceSchedules.branchId, branchId)]
                : scoped.access.branchScopeMode === 'selected_branches'
                  ? [
                      inArray(
                        equipmentMaintenanceSchedules.branchId,
                        scoped.access.allowedBranchIds
                      )
                    ]
                  : [])
            )
          )
          .orderBy(asc(equipmentMaintenanceSchedules.nextDueAt)),
        loadBranchNameMap(db, merchantId)
      ]);

      const nowMs = Date.now();
      const schedules: EquipmentMaintenanceScheduleDto[] = rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
        equipmentCode: r.equipmentCode,
        equipmentName: r.equipmentName,
        taskType: r.taskType,
        title: r.title,
        intervalDays: r.intervalDays,
        lastCompletedAt: r.lastCompletedAt?.toISOString() ?? null,
        nextDueAt: r.nextDueAt.toISOString(),
        isOverdue: r.isActive && r.nextDueAt.getTime() < nowMs,
        isActive: r.isActive,
        instructions: r.instructions
      }));

      return { schedules };
    }
  );

  fastify.post('/api/staff/ops/maintenance/schedules', async (request, reply) => {
    const body = parseBody(upsertMaintenanceScheduleSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.maintenance.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [created] = await db
      .insert(equipmentMaintenanceSchedules)
      .values({
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        taskType: body.taskType,
        title: body.title,
        intervalDays: body.intervalDays,
        nextDueAt: new Date(body.nextDueAt),
        instructions: body.instructions ?? null,
        isActive: body.isActive,
        createdByUserId: scoped.staff.staffUserId
      })
      .returning();

    const branchMap = await loadBranchNameMap(db, merchantId);
    return reply.status(201).send({
      schedule: {
        id: created!.id,
        merchantId: created!.merchantId,
        branchId: created!.branchId,
        branchName: branchMap.get(created!.branchId) ?? 'Kampot Coffee Branch',
        equipmentCode: created!.equipmentCode,
        equipmentName: created!.equipmentName,
        taskType: created!.taskType,
        title: created!.title,
        intervalDays: created!.intervalDays,
        lastCompletedAt: null,
        nextDueAt: created!.nextDueAt.toISOString(),
        isOverdue: created!.nextDueAt.getTime() < Date.now(),
        isActive: created!.isActive,
        instructions: created!.instructions
      }
    });
  });

  fastify.get<{ Querystring: { branchId?: string; status?: string } }>(
    '/api/staff/ops/maintenance/tickets',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['ops.maintenance.manage', 'catalog.availability.toggle'],
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { tickets: [] };
      }

      const [rows, branchMap] = await Promise.all([
        db
          .select()
          .from(equipmentRepairTickets)
          .where(
            and(
              eq(equipmentRepairTickets.merchantId, merchantId),
              ...(branchId
                ? [eq(equipmentRepairTickets.branchId, branchId)]
                : scoped.access.branchScopeMode === 'selected_branches'
                  ? [inArray(equipmentRepairTickets.branchId, scoped.access.allowedBranchIds)]
                  : []),
              ...(request.query.status
                ? [
                    eq(
                      equipmentRepairTickets.status,
                      request.query.status as typeof equipmentRepairTickets.$inferSelect.status
                    )
                  ]
                : [])
            )
          )
          .orderBy(desc(equipmentRepairTickets.createdAt))
          .limit(150),
        loadBranchNameMap(db, merchantId)
      ]);

      const tickets: EquipmentRepairTicketDto[] = rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
        ticketNumber: r.ticketNumber,
        equipmentCode: r.equipmentCode,
        equipmentName: r.equipmentName,
        priority: r.priority,
        status: r.status,
        takesEquipmentOutOfService: r.takesEquipmentOutOfService,
        issueSummary: r.issueSummary,
        technicianName: r.technicianName,
        technicianNotes: r.technicianNotes,
        partsCostCents: r.partsCostCents,
        laborCostCents: r.laborCostCents,
        totalServiceCostCents: r.totalServiceCostCents,
        currency: r.currency.trim() === 'KHR' ? 'KHR' : 'USD',
        reportedByUserId: r.reportedByUserId,
        closedByUserId: r.closedByUserId,
        closedAt: r.closedAt?.toISOString() ?? null,
        resolutionSummary: r.resolutionSummary,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString()
      }));

      return { tickets };
    }
  );

  fastify.post('/api/staff/ops/maintenance/tickets', async (request, reply) => {
    const body = parseBody(createRepairTicketSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.maintenance.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const totalCost = body.partsCostCents + body.laborCostCents;
    const ticket = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(equipmentRepairTickets)
        .values({
          merchantId,
          branchId: body.branchId,
          ticketNumber: formatTicketNumber(),
          equipmentCode: body.equipmentCode,
          equipmentName: body.equipmentName,
          priority: body.priority,
          status: 'open',
          takesEquipmentOutOfService: body.takesEquipmentOutOfService,
          issueSummary: body.issueSummary,
          technicianName: body.technicianName ?? null,
          technicianNotes: body.technicianNotes ?? null,
          partsCostCents: body.partsCostCents,
          laborCostCents: body.laborCostCents,
          totalServiceCostCents: totalCost,
          currency: body.currency,
          reportedByUserId: scoped.staff.staffUserId
        })
        .returning();

      await syncEquipmentMaintenanceLockout(tx, {
        merchantId,
        branchId: body.branchId,
        equipmentCode: body.equipmentCode,
        equipmentName: body.equipmentName,
        actorUserId: scoped.staff.staffUserId,
        assetTag: body.assetTag,
        serialNumber: body.serialNumber,
        modelName: body.modelName
      });

      return inserted!;
    });

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.maintenance_ticket.opened',
      targetType: 'equipment_repair_tickets',
      targetId: ticket.id,
      metadata: {
        ticketNumber: ticket.ticketNumber,
        equipmentCode: ticket.equipmentCode,
        takesEquipmentOutOfService: ticket.takesEquipmentOutOfService
      }
    });

    realtimeHub?.publishBranchAvailability({
      merchantId,
      branchId: body.branchId,
      reason: 'equipment_maintenance_ticket_opened'
    });

    const branchMap = await loadBranchNameMap(db, merchantId);
    return reply.status(201).send({
      ticket: {
        id: ticket.id,
        merchantId: ticket.merchantId,
        branchId: ticket.branchId,
        branchName: branchMap.get(ticket.branchId) ?? 'Kampot Coffee Branch',
        ticketNumber: ticket.ticketNumber,
        equipmentCode: ticket.equipmentCode,
        equipmentName: ticket.equipmentName,
        priority: ticket.priority,
        status: ticket.status,
        takesEquipmentOutOfService: ticket.takesEquipmentOutOfService,
        issueSummary: ticket.issueSummary,
        technicianName: ticket.technicianName,
        technicianNotes: ticket.technicianNotes,
        partsCostCents: ticket.partsCostCents,
        laborCostCents: ticket.laborCostCents,
        totalServiceCostCents: ticket.totalServiceCostCents,
        currency: ticket.currency.trim() === 'KHR' ? 'KHR' : 'USD',
        reportedByUserId: ticket.reportedByUserId,
        closedByUserId: ticket.closedByUserId,
        closedAt: ticket.closedAt?.toISOString() ?? null,
        resolutionSummary: ticket.resolutionSummary,
        createdAt: ticket.createdAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString()
      }
    });
  });

  fastify.patch<{ Params: { ticketId: string } }>(
    '/api/staff/ops/maintenance/tickets/:ticketId',
    async (request, reply) => {
      const ticketId = parseUuid(request.params.ticketId, 'ticketId');
      const body = parseBody(updateRepairTicketSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.maintenance.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(equipmentRepairTickets)
          .where(
            and(
              eq(equipmentRepairTickets.id, ticketId),
              eq(equipmentRepairTickets.merchantId, merchantId)
            )
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('REPAIR_TICKET_NOT_FOUND', 'Repair ticket not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);

        const nextParts = body.partsCostCents ?? existing.partsCostCents;
        const nextLabor = body.laborCostCents ?? existing.laborCostCents;
        const [saved] = await tx
          .update(equipmentRepairTickets)
          .set({
            status: body.status ?? existing.status,
            priority: body.priority ?? existing.priority,
            takesEquipmentOutOfService:
              body.takesEquipmentOutOfService ?? existing.takesEquipmentOutOfService,
            technicianName:
              body.technicianName !== undefined ? body.technicianName : existing.technicianName,
            technicianNotes:
              body.technicianNotes !== undefined ? body.technicianNotes : existing.technicianNotes,
            partsCostCents: nextParts,
            laborCostCents: nextLabor,
            totalServiceCostCents: nextParts + nextLabor,
            updatedAt: new Date()
          })
          .where(eq(equipmentRepairTickets.id, ticketId))
          .returning();

        await syncEquipmentMaintenanceLockout(tx, {
          merchantId,
          branchId: existing.branchId,
          equipmentCode: existing.equipmentCode,
          equipmentName: existing.equipmentName,
          actorUserId: scoped.staff.staffUserId
        });

        return saved!;
      });

      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: updated.branchId,
        reason: 'equipment_maintenance_ticket_updated'
      });

      const branchMap = await loadBranchNameMap(db, merchantId);
      return {
        ticket: {
          id: updated.id,
          merchantId: updated.merchantId,
          branchId: updated.branchId,
          branchName: branchMap.get(updated.branchId) ?? 'Kampot Coffee Branch',
          ticketNumber: updated.ticketNumber,
          equipmentCode: updated.equipmentCode,
          equipmentName: updated.equipmentName,
          priority: updated.priority,
          status: updated.status,
          takesEquipmentOutOfService: updated.takesEquipmentOutOfService,
          issueSummary: updated.issueSummary,
          technicianName: updated.technicianName,
          technicianNotes: updated.technicianNotes,
          partsCostCents: updated.partsCostCents,
          laborCostCents: updated.laborCostCents,
          totalServiceCostCents: updated.totalServiceCostCents,
          currency: updated.currency.trim() === 'KHR' ? 'KHR' : 'USD',
          reportedByUserId: updated.reportedByUserId,
          closedByUserId: updated.closedByUserId,
          closedAt: updated.closedAt?.toISOString() ?? null,
          resolutionSummary: updated.resolutionSummary,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString()
        }
      };
    }
  );

  fastify.post<{ Params: { ticketId: string } }>(
    '/api/staff/ops/maintenance/tickets/:ticketId/close',
    async (request, reply) => {
      const ticketId = parseUuid(request.params.ticketId, 'ticketId');
      const body = parseBody(closeRepairTicketSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.maintenance.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const closed = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(equipmentRepairTickets)
          .where(
            and(
              eq(equipmentRepairTickets.id, ticketId),
              eq(equipmentRepairTickets.merchantId, merchantId)
            )
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('REPAIR_TICKET_NOT_FOUND', 'Repair ticket not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);

        const nextParts = body.partsCostCents ?? existing.partsCostCents;
        const nextLabor = body.laborCostCents ?? existing.laborCostCents;
        const now = new Date();
        const [saved] = await tx
          .update(equipmentRepairTickets)
          .set({
            status: 'closed',
            resolutionSummary: body.resolutionSummary,
            technicianNotes:
              body.technicianNotes !== undefined ? body.technicianNotes : existing.technicianNotes,
            partsCostCents: nextParts,
            laborCostCents: nextLabor,
            totalServiceCostCents: nextParts + nextLabor,
            closedByUserId: scoped.staff.staffUserId,
            closedAt: now,
            updatedAt: now
          })
          .where(eq(equipmentRepairTickets.id, ticketId))
          .returning();

        await syncEquipmentMaintenanceLockout(tx, {
          merchantId,
          branchId: existing.branchId,
          equipmentCode: existing.equipmentCode,
          equipmentName: existing.equipmentName,
          actorUserId: scoped.staff.staffUserId
        });

        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: closed.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.maintenance_ticket.closed',
        targetType: 'equipment_repair_tickets',
        targetId: ticketId,
        metadata: {
          ticketNumber: closed.ticketNumber,
          equipmentCode: closed.equipmentCode,
          totalServiceCostCents: closed.totalServiceCostCents,
          resolutionSummary: body.resolutionSummary
        }
      });

      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: closed.branchId,
        reason: 'equipment_maintenance_ticket_closed'
      });

      const branchMap = await loadBranchNameMap(db, merchantId);
      return {
        ticket: {
          id: closed.id,
          merchantId: closed.merchantId,
          branchId: closed.branchId,
          branchName: branchMap.get(closed.branchId) ?? 'Kampot Coffee Branch',
          ticketNumber: closed.ticketNumber,
          equipmentCode: closed.equipmentCode,
          equipmentName: closed.equipmentName,
          priority: closed.priority,
          status: closed.status,
          takesEquipmentOutOfService: closed.takesEquipmentOutOfService,
          issueSummary: closed.issueSummary,
          technicianName: closed.technicianName,
          technicianNotes: closed.technicianNotes,
          partsCostCents: closed.partsCostCents,
          laborCostCents: closed.laborCostCents,
          totalServiceCostCents: closed.totalServiceCostCents,
          currency: closed.currency.trim() === 'KHR' ? 'KHR' : 'USD',
          reportedByUserId: closed.reportedByUserId,
          closedByUserId: closed.closedByUserId,
          closedAt: closed.closedAt?.toISOString() ?? null,
          resolutionSummary: closed.resolutionSummary,
          createdAt: closed.createdAt.toISOString(),
          updatedAt: closed.updatedAt.toISOString()
        }
      };
    }
  );

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/maintenance/inspections',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['ops.maintenance.manage', 'catalog.availability.toggle'],
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { inspections: [] };
      }

      const [rows, branchMap] = await Promise.all([
        db
          .select()
          .from(equipmentInspectionLogs)
          .where(
            and(
              eq(equipmentInspectionLogs.merchantId, merchantId),
              ...(branchId
                ? [eq(equipmentInspectionLogs.branchId, branchId)]
                : scoped.access.branchScopeMode === 'selected_branches'
                  ? [inArray(equipmentInspectionLogs.branchId, scoped.access.allowedBranchIds)]
                  : [])
            )
          )
          .orderBy(desc(equipmentInspectionLogs.inspectedAt))
          .limit(150),
        loadBranchNameMap(db, merchantId)
      ]);

      const inspections: EquipmentInspectionLogDto[] = rows.map((r) => ({
        id: r.id,
        merchantId: r.merchantId,
        branchId: r.branchId,
        branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
        equipmentCode: r.equipmentCode,
        equipmentName: r.equipmentName,
        scheduleId: r.scheduleId,
        ticketId: r.ticketId,
        outcome: r.outcome,
        checklistSummary: r.checklistSummary,
        technicianNotes: r.technicianNotes,
        serviceCostCents: r.serviceCostCents,
        inspectedByUserId: r.inspectedByUserId,
        inspectedAt: r.inspectedAt.toISOString()
      }));

      return { inspections };
    }
  );

  fastify.post('/api/staff/ops/maintenance/inspections', async (request, reply) => {
    const body = parseBody(createEquipmentInspectionSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.maintenance.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const now = new Date();
    const inspection = await db.transaction(async (tx) => {
      let createdTicketId = body.ticketId ?? null;
      if (body.outcome === 'fail_out_of_service' && !createdTicketId) {
        const [ticket] = await tx
          .insert(equipmentRepairTickets)
          .values({
            merchantId,
            branchId: body.branchId,
            ticketNumber: formatTicketNumber(),
            equipmentCode: body.equipmentCode,
            equipmentName: body.equipmentName,
            priority: 'critical',
            status: 'open',
            takesEquipmentOutOfService: true,
            issueSummary: `Failed inspection: ${body.checklistSummary}`,
            technicianNotes: body.technicianNotes ?? null,
            partsCostCents: 0,
            laborCostCents: body.serviceCostCents,
            totalServiceCostCents: body.serviceCostCents,
            currency: 'USD',
            reportedByUserId: scoped.staff.staffUserId
          })
          .returning();
        createdTicketId = ticket!.id;

        await syncEquipmentMaintenanceLockout(tx, {
          merchantId,
          branchId: body.branchId,
          equipmentCode: body.equipmentCode,
          equipmentName: body.equipmentName,
          actorUserId: scoped.staff.staffUserId
        });
      }

      if (body.scheduleId) {
        const [sched] = await tx
          .select()
          .from(equipmentMaintenanceSchedules)
          .where(eq(equipmentMaintenanceSchedules.id, body.scheduleId))
          .limit(1);
        if (sched) {
          await tx
            .update(equipmentMaintenanceSchedules)
            .set({
              lastCompletedAt: now,
              nextDueAt: new Date(now.getTime() + sched.intervalDays * 24 * 60 * 60_000),
              updatedAt: now
            })
            .where(eq(equipmentMaintenanceSchedules.id, sched.id));
        }
      }

      const [logRow] = await tx
        .insert(equipmentInspectionLogs)
        .values({
          merchantId,
          branchId: body.branchId,
          equipmentCode: body.equipmentCode,
          equipmentName: body.equipmentName,
          scheduleId: body.scheduleId ?? null,
          ticketId: createdTicketId,
          outcome: body.outcome,
          checklistSummary: body.checklistSummary,
          technicianNotes: body.technicianNotes ?? null,
          serviceCostCents: body.serviceCostCents,
          inspectedByUserId: scoped.staff.staffUserId,
          inspectedAt: now
        })
        .returning();

      return logRow!;
    });

    if (body.outcome === 'fail_out_of_service') {
      realtimeHub?.publishBranchAvailability({
        merchantId,
        branchId: body.branchId,
        reason: 'equipment_inspection_failed'
      });
    }

    const branchMap = await loadBranchNameMap(db, merchantId);
    return reply.status(201).send({
      inspection: {
        id: inspection.id,
        merchantId: inspection.merchantId,
        branchId: inspection.branchId,
        branchName: branchMap.get(inspection.branchId) ?? 'Kampot Coffee Branch',
        equipmentCode: inspection.equipmentCode,
        equipmentName: inspection.equipmentName,
        scheduleId: inspection.scheduleId,
        ticketId: inspection.ticketId,
        outcome: inspection.outcome,
        checklistSummary: inspection.checklistSummary,
        technicianNotes: inspection.technicianNotes,
        serviceCostCents: inspection.serviceCostCents,
        inspectedByUserId: inspection.inspectedByUserId,
        inspectedAt: inspection.inspectedAt.toISOString()
      }
    });
  });
}
