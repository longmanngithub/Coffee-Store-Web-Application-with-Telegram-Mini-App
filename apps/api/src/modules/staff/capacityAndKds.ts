import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  bumpKdsTicketSchema,
  kdsQuerySchema,
  updateBranchCapacitySchema,
  updateOrderPackagingSchema,
  updateOrderPrioritySchema,
  type KdsStationCode,
  type KdsStationTicketDto,
  type KdsTicketStatus,
  type OrderPriorityLevel,
  type OrderStatus
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  branchCapacityConfigs,
  kdsOrderItemTickets
} from '../../db/operationsPosSchema.js';
import {
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { canAccessBranch, requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { finalizePassAndLoyaltyForOrderMilestone } from '../loyalty/service.js';
import { syncOrderBranchStockLifecycle } from '../orders/stockLedger.js';
import {
  ensureOrderOperationalArtifacts,
  evaluateBranchCapacity,
  issuePickupCredentialForOrder,
  updateOrderPackagingChecklist
} from '../orders/operations.js';
import { loadOrderDtoById } from '../orders/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import { expireAbandonedUnpaidOrders } from '../inventory/ledger.js';

const PRIORITY_RANK: Record<OrderPriorityLevel, number> = {
  vip_recovery: 0,
  rush: 1,
  standard: 2
};

const KDS_NEXT_STATUS: Record<string, KdsTicketStatus> = {
  queued: 'in_progress',
  in_progress: 'ready',
  ready: 'packed'
};

export function registerCapacityAndKdsRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  telegramNotifier?: TelegramNotifier,
  realtimeHub?: OrderRealtimeHub,
  emailSender?: EmailSender,
  appBaseUrl?: string
): void {
  // Public / Customer branch capacity status
  fastify.get<{ Params: { locationId: string } }>(
    '/api/locations/:locationId/capacity',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locationId = parseUuid(request.params.locationId, 'locationId');
      const capacity = await evaluateBranchCapacity(db, {
        merchantId: merchant.merchantId,
        branchId: locationId
      });
      return { capacity };
    }
  );

  // Staff capacity read & update
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/capacity',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['orders.read', 'merchant.branches.read']
      });
      if (!scoped) return;

      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : null;
      if (!branchId) {
        throw badRequest('BRANCH_ID_REQUIRED', 'Provide branchId to inspect branch capacity.');
      }
      if (!canAccessBranch(scoped.access, branchId)) {
        throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
      }

      await db.transaction(async (sweepTx) => {
        await expireAbandonedUnpaidOrders(sweepTx, {
          merchantId: scoped.merchant.merchantId,
          branchId,
          allowedBranchIds:
            scoped.access.branchScopeMode === 'selected_branches'
              ? scoped.access.allowedBranchIds
              : undefined,
          limit: 25,
          actorUserId: scoped.staff.staffUserId
        });
      });

      const capacity = await evaluateBranchCapacity(db, {
        merchantId: scoped.merchant.merchantId,
        branchId
      });
      return { capacity };
    }
  );

  fastify.put<{ Params: { branchId: string } }>(
    '/api/staff/capacity/:branchId',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.branches.manage', 'merchant.settings.write', 'orders.fulfill'],
        branchId
      });
      if (!scoped) return;
      const body = parseBody(updateBranchCapacitySchema, request.body);

      const now = new Date();
      await db
        .insert(branchCapacityConfigs)
        .values({
          merchantId: scoped.merchant.merchantId,
          branchId,
          maxConcurrentOrders: body.maxConcurrentOrders ?? 15,
          maxActiveCupsPerWindow: body.maxActiveCupsPerWindow ?? 40,
          windowMinutes: body.windowMinutes ?? 15,
          baseLeadTimeMinutes: body.baseLeadTimeMinutes ?? 5,
          throttleThresholdPct: body.throttleThresholdPct ?? 80,
          throttleExtraMinutes: body.throttleExtraMinutes ?? 5,
          isPaused: body.isPaused ?? false,
          pauseReason: body.pauseReason ?? null,
          pausedUntilAt: body.pausedUntilAt ? new Date(body.pausedUntilAt) : null,
          disruptionMode: body.disruptionMode ?? 'none',
          updatedByUserId: scoped.staff.staffUserId,
          updatedAt: now
        })
        .onConflictDoUpdate({
          target: branchCapacityConfigs.branchId,
          set: {
            ...(body.maxConcurrentOrders !== undefined
              ? { maxConcurrentOrders: body.maxConcurrentOrders }
              : {}),
            ...(body.maxActiveCupsPerWindow !== undefined
              ? { maxActiveCupsPerWindow: body.maxActiveCupsPerWindow }
              : {}),
            ...(body.windowMinutes !== undefined ? { windowMinutes: body.windowMinutes } : {}),
            ...(body.baseLeadTimeMinutes !== undefined
              ? { baseLeadTimeMinutes: body.baseLeadTimeMinutes }
              : {}),
            ...(body.throttleThresholdPct !== undefined
              ? { throttleThresholdPct: body.throttleThresholdPct }
              : {}),
            ...(body.throttleExtraMinutes !== undefined
              ? { throttleExtraMinutes: body.throttleExtraMinutes }
              : {}),
            ...(body.isPaused !== undefined ? { isPaused: body.isPaused } : {}),
            ...(body.pauseReason !== undefined ? { pauseReason: body.pauseReason } : {}),
            ...(body.pausedUntilAt !== undefined
              ? { pausedUntilAt: body.pausedUntilAt ? new Date(body.pausedUntilAt) : null }
              : {}),
            ...(body.disruptionMode !== undefined ? { disruptionMode: body.disruptionMode } : {}),
            updatedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          }
        });

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'branch.capacity.updated',
        targetType: 'pickup_location',
        targetId: branchId,
        metadata: body as Record<string, unknown>
      });

      const capacity = await evaluateBranchCapacity(db, {
        merchantId: scoped.merchant.merchantId,
        branchId
      });
      return { capacity };
    }
  );

  // KDS Station Tickets Queue (supports reconnect resync)
  fastify.get('/api/staff/kds/tickets', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'orders.read'
    });
    if (!scoped) return;
    const query = parseBody(kdsQuerySchema, request.query ?? {});

    if (query.branchId && !canAccessBranch(scoped.access, query.branchId)) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch is outside your authorized scope.');
    }

    const branchFilter = query.branchId
      ? [eq(kdsOrderItemTickets.branchId, query.branchId)]
      : scoped.access.branchScopeMode === 'selected_branches'
        ? scoped.access.allowedBranchIds.length > 0
          ? [inArray(kdsOrderItemTickets.branchId, scoped.access.allowedBranchIds)]
          : []
        : [];

    if (
      scoped.access.branchScopeMode === 'selected_branches' &&
      !query.branchId &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      return {
        tickets: [],
        stationCounts: { espresso_bar: 0, cold_bar: 0, bakery_kitchen: 0, pack_handoff: 0 },
        totalActiveCount: 0,
        syncedAt: new Date().toISOString()
      };
    }

    const activeCountStatuses: KdsTicketStatus[] = ['queued', 'in_progress', 'ready'];
    const statusFilter: KdsTicketStatus[] = query.includeCompleted
      ? ['queued', 'in_progress', 'ready', 'packed']
      : activeCountStatuses;

    const stationCondition = query.station
      ? query.station === 'pack_handoff'
        ? [or(eq(kdsOrderItemTickets.stationCode, 'pack_handoff'), eq(kdsOrderItemTickets.status, 'ready'))]
        : [eq(kdsOrderItemTickets.stationCode, query.station)]
      : [];

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(kdsOrderItemTickets)
        .where(
          and(
            eq(kdsOrderItemTickets.merchantId, scoped.merchant.merchantId),
            ...branchFilter,
            ...stationCondition,
            inArray(kdsOrderItemTickets.status, statusFilter)
          )
        )
        .orderBy(asc(kdsOrderItemTickets.createdAt), asc(kdsOrderItemTickets.sequenceNum))
        .limit(300),
      db
        .select({
          orderId: kdsOrderItemTickets.orderId,
          stationCode: kdsOrderItemTickets.stationCode,
          status: kdsOrderItemTickets.status
        })
        .from(kdsOrderItemTickets)
        .where(
          and(
            eq(kdsOrderItemTickets.merchantId, scoped.merchant.merchantId),
            ...branchFilter,
            inArray(kdsOrderItemTickets.status, activeCountStatuses)
          )
        )
    ]);

    const stationCounts: Record<KdsStationCode, number> = {
      espresso_bar: 0,
      cold_bar: 0,
      bakery_kitchen: 0,
      pack_handoff: 0
    };
    let totalActiveCount = 0;

    if (countRows.length > 0) {
      const countOrderIds = Array.from(new Set(countRows.map((c) => c.orderId)));
      const openOrderRows = await db
        .select({
          id: orders.id,
          status: orders.status,
          acceptanceStatus: orders.acceptanceStatus
        })
        .from(orders)
        .where(inArray(orders.id, countOrderIds));
      const openOrderSet = new Set(
        openOrderRows
          .filter(
            (o) =>
              o.status !== 'canceled' &&
              o.status !== 'completed' &&
              (o.status !== 'pending_payment' || o.acceptanceStatus === 'accepted')
          )
          .map((o) => o.id)
      );
      for (const c of countRows) {
        if (!openOrderSet.has(c.orderId)) continue;
        totalActiveCount += 1;
        if (c.status === 'ready' || c.stationCode === 'pack_handoff') {
          stationCounts.pack_handoff += 1;
        }
        if (c.stationCode !== 'pack_handoff' && (c.status === 'queued' || c.status === 'in_progress')) {
          stationCounts[c.stationCode] += 1;
        }
      }
    }

    if (rows.length === 0) {
      return {
        tickets: [],
        stationCounts,
        totalActiveCount,
        syncedAt: new Date().toISOString()
      };
    }

    const orderIds = Array.from(new Set(rows.map((r) => r.orderId)));
    const itemIds = Array.from(new Set(rows.map((r) => r.orderItemId)));

    const [orderRows, itemRows, optRows] = await Promise.all([
      db
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          status: orders.status,
          acceptanceStatus: orders.acceptanceStatus
        })
        .from(orders)
        .where(inArray(orders.id, orderIds)),
      db.select().from(orderItems).where(inArray(orderItems.id, itemIds)),
      db.select().from(orderItemOptions).where(inArray(orderItemOptions.orderItemId, itemIds))
    ]);

    const orderMap = new Map(orderRows.map((o) => [o.id, o]));
    const itemMap = new Map(itemRows.map((i) => [i.id, i]));
    const optsByItem = new Map<string, string[]>();
    for (const opt of optRows) {
      const list = optsByItem.get(opt.orderItemId) ?? [];
      list.push(opt.optionLabelSnapshot);
      optsByItem.set(opt.orderItemId, list);
    }

    const nowMs = Date.now();
    const tickets: KdsStationTicketDto[] = rows
      .filter((r) => {
        const ord = orderMap.get(r.orderId);
        return (
          ord &&
          ord.status !== 'canceled' &&
          ord.status !== 'completed' &&
          (ord.status !== 'pending_payment' || ord.acceptanceStatus === 'accepted')
        );
      })
      .map((r) => {
        const ord = orderMap.get(r.orderId)!;
        const item = itemMap.get(r.orderItemId);
        const elapsedSeconds = Math.max(0, Math.floor((nowMs - r.createdAt.getTime()) / 1000));
        return {
          id: r.id,
          merchantId: r.merchantId,
          orderId: r.orderId,
          orderNumber: ord.orderNumber,
          orderItemId: r.orderItemId,
          branchId: r.branchId,
          stationCode: r.stationCode,
          productName: item?.productNameSnapshot ?? 'Item',
          quantity: item?.quantity ?? 1,
          bundleNameSnapshot: item?.bundleNameSnapshot ?? null,
          bundleSlotNameSnapshot: item?.bundleSlotNameSnapshot ?? null,
          modifiers: optsByItem.get(r.orderItemId) ?? [],
          specialInstructions: item?.specialInstructions ?? null,
          status: r.status,
          priorityLevel: r.priorityLevel,
          version: r.version,
          lastMutationKey: r.lastMutationKey,
          slaTargetSeconds: r.slaTargetSeconds,
          elapsedSeconds,
          isOverdue:
            (r.status === 'queued' || r.status === 'in_progress') &&
            elapsedSeconds > r.slaTargetSeconds,
          startedAt: r.startedAt?.toISOString() ?? null,
          readyAt: r.readyAt?.toISOString() ?? null,
          packedAt: r.packedAt?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString()
        };
      })
      .sort((a, b) => {
        const pDiff =
          (PRIORITY_RANK[a.priorityLevel] ?? 2) - (PRIORITY_RANK[b.priorityLevel] ?? 2);
        if (pDiff !== 0) return pDiff;
        return a.createdAt.localeCompare(b.createdAt);
      });

    return { tickets, stationCounts, totalActiveCount, syncedAt: new Date().toISOString() };
  });

  // Idempotent, optimistic-locked KDS station ticket bump
  fastify.post<{ Params: { ticketId: string } }>(
    '/api/staff/kds/tickets/:ticketId/bump',
    async (request, reply) => {
      const ticketId = parseUuid(request.params.ticketId, 'ticketId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(bumpKdsTicketSchema, request.body ?? {});

      const result = await db.transaction(async (tx) => {
        const [ticket] = await tx
          .select()
          .from(kdsOrderItemTickets)
          .where(
            and(
              eq(kdsOrderItemTickets.id, ticketId),
              eq(kdsOrderItemTickets.merchantId, scoped.merchant.merchantId)
            )
          )
          .limit(1);

        if (!ticket || !canAccessBranch(scoped.access, ticket.branchId)) {
          throw notFound('KDS_TICKET_NOT_FOUND', 'Station ticket not found.');
        }

        // Duplicate mutationKey or stale expectedVersion replay guard: never advance twice
        if (body.mutationKey && ticket.lastMutationKey === body.mutationKey) {
          const orderDto = await loadOrderDtoById(
            tx,
            ticket.orderId,
            false,
            scoped.merchant.merchantId,
            false
          );
          return { ticket, order: orderDto, idempotentReplay: true, transitionedOrderTo: null as string | null };
        }

        if (body.expectedVersion !== undefined && body.expectedVersion !== ticket.version) {
          if (body.expectedVersion < ticket.version && (!body.targetStatus || body.targetStatus === ticket.status)) {
            const orderDto = await loadOrderDtoById(
              tx,
              ticket.orderId,
              false,
              scoped.merchant.merchantId,
              false
            );
            return { ticket, order: orderDto, idempotentReplay: true, transitionedOrderTo: null as string | null };
          }
          throw conflict(
            'STALE_KDS_TICKET_VERSION',
            'Station ticket was updated by another display. Refreshing latest state.'
          );
        }

        const nextStatus = body.targetStatus ?? KDS_NEXT_STATUS[ticket.status];
        if (!nextStatus) {
          const orderDto = await loadOrderDtoById(
            tx,
            ticket.orderId,
            false,
            scoped.merchant.merchantId,
            false
          );
          return { ticket, order: orderDto, idempotentReplay: true, transitionedOrderTo: null as string | null };
        }

        const now = new Date();
        const [updatedTicket] = await tx
          .update(kdsOrderItemTickets)
          .set({
            status: nextStatus,
            version: ticket.version + 1,
            lastMutationKey: body.mutationKey ?? ticket.lastMutationKey,
            startedAt: ticket.startedAt ?? (nextStatus === 'in_progress' || nextStatus === 'ready' ? now : null),
            readyAt: ticket.readyAt ?? (nextStatus === 'ready' || nextStatus === 'packed' ? now : null),
            packedAt: ticket.packedAt ?? (nextStatus === 'packed' ? now : null),
            bumpedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          })
          .where(
            and(
              eq(kdsOrderItemTickets.id, ticket.id),
              eq(kdsOrderItemTickets.version, ticket.version)
            )
          )
          .returning();

        if (!updatedTicket) {
          throw conflict('CONCURRENT_MODIFICATION', 'Station ticket updated concurrently.');
        }

        // Check sibling tickets for assembly readiness & parent order progression
        const [parentOrder] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, ticket.orderId))
          .limit(1);

        let transitionedOrderTo: string | null = null;
        if (parentOrder && parentOrder.status !== 'canceled' && parentOrder.status !== 'completed') {
          const allTickets = await tx
            .select()
            .from(kdsOrderItemTickets)
            .where(eq(kdsOrderItemTickets.orderId, parentOrder.id));

          const allReadyOrPacked =
            allTickets.length > 0 &&
            allTickets.every((t) => t.status === 'ready' || t.status === 'packed');

          if (
            nextStatus === 'in_progress' &&
            (parentOrder.status === 'paid' ||
              (parentOrder.status === 'pending_payment' && parentOrder.acceptanceStatus === 'accepted'))
          ) {
            await tx
              .update(orders)
              .set({
                status: 'preparing',
                preparationStatus: 'preparing',
                version: parentOrder.version + 1,
                updatedAt: now
              })
              .where(eq(orders.id, parentOrder.id));
            await tx.insert(orderStatusEvents).values({
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              fromStatus: parentOrder.status,
              toStatus: 'preparing',
              actorType: 'staff',
              actorId: scoped.staff.staffUserId,
              note: `Station ${ticket.stationCode} started preparation`
            });
            transitionedOrderTo = 'preparing';
          } else if (allReadyOrPacked && parentOrder.status !== 'ready_for_pickup') {
            await tx
              .update(orders)
              .set({
                status: 'ready_for_pickup',
                preparationStatus: 'ready_for_pickup',
                readyAt: now,
                version: parentOrder.version + 1,
                updatedAt: now
              })
              .where(eq(orders.id, parentOrder.id));
            await issuePickupCredentialForOrder(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id
            });
            await tx.insert(orderStatusEvents).values({
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              fromStatus: parentOrder.status,
              toStatus: 'ready_for_pickup',
              actorType: 'staff',
              actorId: scoped.staff.staffUserId,
              note: 'All station tickets ready — final assembly complete'
            });
            transitionedOrderTo = 'ready_for_pickup';
          }

          if (transitionedOrderTo === 'preparing' || nextStatus === 'in_progress') {
            await syncOrderBranchStockLifecycle(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              phase: 'consume_ingredients',
              actorUserId: scoped.staff.staffUserId
            });
            await finalizePassAndLoyaltyForOrderMilestone(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              milestone: 'preparing',
              actorUserId: scoped.staff.staffUserId,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
              now
            });
          } else if (transitionedOrderTo === 'ready_for_pickup') {
            await syncOrderBranchStockLifecycle(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              phase: 'consume_all',
              actorUserId: scoped.staff.staffUserId
            });
          }

          if (transitionedOrderTo === 'preparing' || transitionedOrderTo === 'ready_for_pickup') {
            await enqueueOrderStatusNotifications(tx, {
              merchantId: scoped.merchant.merchantId,
              orderId: parentOrder.id,
              status: transitionedOrderTo,
              dedupeKey: `order:${parentOrder.id}:kds:${transitionedOrderTo}:v${parentOrder.version + 1}`,
              appBaseUrl
            });
          }
        }

        const orderDto = await loadOrderDtoById(
          tx,
          ticket.orderId,
          false,
          scoped.merchant.merchantId,
          false
        );

        return {
          ticket: updatedTicket,
          order: orderDto,
          idempotentReplay: false,
          transitionedOrderTo
        };
      });

      if (!result.idempotentReplay && result.order) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: scoped.merchant.merchantId,
          pickupLocationId: result.order.pickupLocationId,
          orderId: result.order.id,
          orderNumber: result.order.orderNumber,
          customerId: result.order.customerId,
          status: result.order.status,
          updatedAt: new Date().toISOString()
        });
      }

      const matchingDto = result.order?.stationTickets?.find((t) => t.id === result.ticket.id);
      return {
        ticket: matchingDto ?? {
          id: result.ticket.id,
          status: result.ticket.status,
          version: result.ticket.version
        },
        order: result.order,
        idempotentReplay: result.idempotentReplay
      };
    }
  );

  // Authorized Order Priority Promotion
  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/priority',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(updateOrderPrioritySchema, request.body);

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(orders)
          .set({ priorityLevel: body.priorityLevel, updatedAt: now })
          .where(eq(orders.id, orderId));

        await tx
          .update(kdsOrderItemTickets)
          .set({ priorityLevel: body.priorityLevel, updatedAt: now })
          .where(eq(kdsOrderItemTickets.orderId, orderId));

        await recordAuditLog(tx as unknown as AppDb, {
          merchantId: scoped.merchant.merchantId,
          branchId: existing.pickupLocationId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'order.priority.updated',
          targetType: 'order',
          targetId: orderId,
          metadata: { priorityLevel: body.priorityLevel, note: body.note ?? null }
        });
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, scoped.merchant.merchantId, false);
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: existing.pickupLocationId,
        orderId: existing.id,
        orderNumber: existing.orderNumber,
        customerId: existing.customerId,
        status: existing.status as OrderStatus,
        updatedAt: now.toISOString()
      });
      return { order: fullOrder };
    }
  );

  // Module 24: Derived Packaging Checklist & Substitutions
  fastify.get<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/packaging',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.read'
      });
      if (!scoped) return;

      const [existing] = await db
        .select({ id: orders.id, pickupLocationId: orders.pickupLocationId })
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, scoped.merchant.merchantId)))
        .limit(1);

      if (!existing || !canAccessBranch(scoped.access, existing.pickupLocationId)) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      await ensureOrderOperationalArtifacts(db, {
        merchantId: scoped.merchant.merchantId,
        orderId
      });

      const order = await loadOrderDtoById(db, orderId, false, scoped.merchant.merchantId, false);
      return {
        packagingItems: order?.packagingItems ?? [],
        packagingReady: order?.packagingReady ?? true
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/staff/orders/:orderId/packaging',
    async (request, reply) => {
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.fulfill'
      });
      if (!scoped) return;
      const body = parseBody(updateOrderPackagingSchema, request.body);

      const allowedBranchIds =
        scoped.access.branchScopeMode === 'selected_branches'
          ? scoped.access.allowedBranchIds
          : null;

      const packagingItems = await updateOrderPackagingChecklist(db, {
        merchantId: scoped.merchant.merchantId,
        orderId,
        staffUserId: scoped.staff.staffUserId,
        allowedBranchIds,
        items: body.items
      });

      const order = await loadOrderDtoById(db, orderId, false, scoped.merchant.merchantId, false);
      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: scoped.merchant.merchantId,
        pickupLocationId: order?.pickupLocationId ?? null,
        orderId,
        orderNumber: order?.orderNumber ?? '',
        customerId: order?.customerId ?? '',
        status: order?.status ?? 'preparing',
        updatedAt: new Date().toISOString()
      });

      return {
        packagingItems,
        order
      };
    }
  );
}
