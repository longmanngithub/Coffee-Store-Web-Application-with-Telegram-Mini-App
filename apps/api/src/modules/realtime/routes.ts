import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import type { OrderRealtimeEvent, OrderRealtimeHub } from './hub.js';

const HEARTBEAT_INTERVAL_MS = 25_000;

export function registerRealtimeRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  hub: OrderRealtimeHub
): void {
  const { authenticateCustomer, authenticateStaff } = createAuthMiddleware(db, env, betterAuth);
  const activeCleanups = new Set<() => void>();

  fastify.addHook('onClose', async () => {
    for (const cleanup of activeCleanups) {
      cleanup();
    }
    activeCleanups.clear();
  });

  function openSseStream(
    request: FastifyRequest,
    reply: FastifyReply,
    subscribe: (listener: (event: OrderRealtimeEvent) => void) => () => void
  ): void {
    const origin = request.headers.origin;
    const corsHeaders: Record<string, string> = {};
    if (origin && env.FRONTEND_ORIGINS.includes(origin)) {
      corsHeaders['Access-Control-Allow-Origin'] = origin;
      corsHeaders['Access-Control-Allow-Credentials'] = 'true';
      corsHeaders['Vary'] = 'Origin';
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

    writeFrame(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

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
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    };

    activeCleanups.add(cleanup);
    request.raw.on('close', cleanup);
    request.raw.on('error', cleanup);
  }

  fastify.get(
    '/api/orders/stream',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      openSseStream(request, reply, (listener) =>
        hub.subscribeCustomer(auth.customerId, listener)
      );
    }
  );

  fastify.get(
    '/api/staff/orders/stream',
    { config: { rateLimit: false } },
    async (request, reply) => {
      await authenticateStaff(request);
      openSseStream(request, reply, (listener) => hub.subscribeStaff(listener));
    }
  );
}
