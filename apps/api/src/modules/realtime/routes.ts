import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { pickupLocations } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { requireScopedStaff } from '../access/guard.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import type { OrderRealtimeHub } from './hub.js';

const HEARTBEAT_INTERVAL_MS = 25_000;
const SERVERLESS_SSE_MAX_LIFETIME_MS = 45_000;
export const MAX_SSE_STREAMS_PER_PRINCIPAL = 5;
export const MAX_TOTAL_SSE_STREAMS = 500;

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

    if (activeCleanups.size >= MAX_TOTAL_SSE_STREAMS) {
      throw new AppError(
        503,
        'SSE_CAPACITY_EXCEEDED',
        'Realtime stream capacity reached. Please retry shortly.'
      );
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
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let serverlessTimeout: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe: (() => void) | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (serverlessTimeout) {
        clearTimeout(serverlessTimeout);
        serverlessTimeout = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      activeCleanups.delete(cleanup);
      const setForPrincipal = streamsByPrincipal.get(principalKey);
      if (setForPrincipal) {
        setForPrincipal.delete(cleanup);
        if (setForPrincipal.size === 0) {
          streamsByPrincipal.delete(principalKey);
        }
      }
      if (!reply.raw.writableEnded && !reply.raw.destroyed) {
        try {
          reply.raw.end();
        } catch {
          // Ignore end errors on closed sockets
        }
      }
    };

    const writeFrame = (chunk: string) => {
      if (closed || reply.raw.destroyed || reply.raw.writableEnded) {
        cleanup();
        return;
      }
      try {
        reply.raw.write(chunk);
      } catch {
        cleanup();
      }
    };

    principalStreams.add(cleanup);
    activeCleanups.add(cleanup);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
    reply.raw.on('close', cleanup);
    reply.raw.on('error', cleanup);

    writeFrame(`event: connected\ndata: ${JSON.stringify(connectedPayload)}\n\n`);

    unsubscribe = subscribe((event) => {
      writeFrame(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });

    heartbeat = setInterval(() => {
      writeFrame(': ping\n\n');
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();

    if (process.env.VERCEL) {
      serverlessTimeout = setTimeout(() => {
        cleanup();
      }, SERVERLESS_SSE_MAX_LIFETIME_MS);
      serverlessTimeout.unref?.();
    }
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
