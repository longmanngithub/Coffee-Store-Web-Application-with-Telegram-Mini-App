import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { pickupLocations } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { requireScopedStaff } from '../access/guard.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import type { OrderRealtimeHub } from './hub.js';

const HEARTBEAT_INTERVAL_MS = 25_000;
export const MAX_SSE_STREAMS_PER_PRINCIPAL = 5;

export function registerRealtimeRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  hub: OrderRealtimeHub
): void {
  const { authenticateCustomer, authenticateStaff } = createAuthMiddleware(db, env, betterAuth);
  const activeCleanups = new Set<() => void>();
  const streamsByPrincipal = new Map<string, Set<() => void>>();

  fastify.addHook('onClose', async () => {
    for (const cleanup of activeCleanups) {
      cleanup();
    }
    activeCleanups.clear();
    streamsByPrincipal.clear();
  });

  function openSseStream<TEvent extends { type: string }>(
    request: FastifyRequest,
    reply: FastifyReply,
    principalKey: string,
    subscribe: (listener: (event: TEvent) => void) => () => void,
    connectedPayload: Record<string, unknown> = { ok: true }
  ): void {
    const origin = request.headers.origin;
    const corsHeaders: Record<string, string> = {};
    if (origin) {
      if (!env.FRONTEND_ORIGINS.includes(origin)) {
        throw forbidden('ORIGIN_NOT_ALLOWED', 'Cross-origin request is not allowed.');
      }
      corsHeaders['Access-Control-Allow-Origin'] = origin;
      corsHeaders['Access-Control-Allow-Credentials'] = 'true';
      corsHeaders['Vary'] = 'Origin';
    }

    let principalStreams = streamsByPrincipal.get(principalKey);
    if (!principalStreams) {
      principalStreams = new Set<() => void>();
      streamsByPrincipal.set(principalKey, principalStreams);
    }
    while (principalStreams.size >= MAX_SSE_STREAMS_PER_PRINCIPAL) {
      const oldestCleanup = principalStreams.values().next().value;
      if (!oldestCleanup) break;
      oldestCleanup();
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...corsHeaders
    });

    let closed = false;
    const writeFrame = (chunk: string) => {
      if (closed || reply.raw.destroyed || reply.raw.writableEnded) {
        return;
      }
      reply.raw.write(chunk);
    };

    writeFrame(`event: connected\ndata: ${JSON.stringify(connectedPayload)}\n\n`);

    const unsubscribe = subscribe((event) => {
      writeFrame(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      writeFrame(': ping\n\n');
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      activeCleanups.delete(cleanup);
      const setForPrincipal = streamsByPrincipal.get(principalKey);
      if (setForPrincipal) {
        setForPrincipal.delete(cleanup);
        if (setForPrincipal.size === 0) {
          streamsByPrincipal.delete(principalKey);
        }
      }
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    };

    principalStreams.add(cleanup);
    activeCleanups.add(cleanup);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
  }

  fastify.get(
    '/api/orders/stream',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      openSseStream(
        request,
        reply,
        `customer:${merchant.merchantId}:${auth.customerId}`,
        (listener) => hub.subscribeCustomer(auth.customerId, merchant.merchantId, listener)
      );
    }
  );

  fastify.get(
    '/api/staff/orders/stream',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'orders.read'
      });
      if (!scoped) return;
      const allowedBranchIds =
        scoped.access.branchScopeMode === 'all_branches'
          ? null
          : scoped.access.allowedBranchIds;
      openSseStream(
        request,
        reply,
        `staff:${scoped.merchant.merchantId}:${scoped.staff.staffUserId}`,
        (listener) =>
          hub.subscribeStaff(
            { merchantId: scoped.merchant.merchantId, allowedBranchIds },
            listener
          )
      );
    }
  );

  fastify.get<{ Params: { branchId: string } }>(
    '/api/branches/:branchId/availability-stream',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const [branch] = await db
        .select({ id: pickupLocations.id })
        .from(pickupLocations)
        .where(
          and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, merchant.merchantId))
        )
        .limit(1);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup location not found.');
      }

      const currentVersion = hub.getBranchAvailabilityVersion(merchant.merchantId, branchId);
      openSseStream(
        request,
        reply,
        `branch-avail:${merchant.merchantId}:${branchId}:${request.ip}`,
        (listener) => hub.subscribeBranchAvailability(merchant.merchantId, branchId, listener),
        { ok: true, branchId, version: currentVersion }
      );
    }
  );

  fastify.get<{ Params: { branchId: string } }>(
    '/api/branches/:branchId/availability-version',
    async (request, reply) => {
      const branchId = parseUuid(request.params.branchId, 'branchId');
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const [branch] = await db
        .select({ id: pickupLocations.id })
        .from(pickupLocations)
        .where(
          and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, merchant.merchantId))
        )
        .limit(1);
      if (!branch) {
        throw notFound('LOCATION_NOT_FOUND', 'Pickup location not found.');
      }

      reply.header('Cache-Control', 'no-store');
      return {
        branchId,
        version: hub.getBranchAvailabilityVersion(merchant.merchantId, branchId),
        serverTime: new Date().toISOString()
      };
    }
  );
}
