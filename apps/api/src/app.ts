import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';

const gzipAsync = promisify(gzip);
import type { AppEnv } from './config/env.js';
import type { AppDb } from './db/client.js';
import { createBetterAuth } from './lib/auth.js';
import { type EmailSender } from './lib/email.js';
import { AppError } from './lib/errors.js';
import {
  createFastifyRateLimitStoreClass,
  MemoryRateLimitStore,
  RedisRateLimitStore,
  type SharedRateLimitStore
} from './lib/rateLimitStore.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import type { ThirdPartyPictureDeps } from './modules/auth/profilePicture.js';
import { registerDomain1AuthRoutes } from './modules/auth/sessionAndMfa.js';
import { registerCartRoutes } from './modules/cart/routes.js';
import { registerCatalogRoutes } from './modules/catalog/routes.js';
import { registerFavoritesRoutes } from './modules/favorites/routes.js';
import { registerMediaRoutes } from './modules/media/routes.js';
import { registerOrderExceptionRoutes } from './modules/orders/exceptions.js';
import { registerOrderRoutes } from './modules/orders/routes.js';
import { registerBranchInventoryLedgerRoutes } from './modules/orders/stockLedger.js';
import { registerDomain4InventoryRoutes } from './modules/inventory/routes.js';
import { registerDomain5LoyaltyRoutes } from './modules/loyalty/routes.js';
import { registerReportingRoutes } from './modules/reporting/routes.js';
import { registerDomain6StaffOpsRoutes } from './modules/staffOps/routes.js';
import { registerDeliveryRoutes } from './modules/delivery/routes.js';
import { type CutluyGateway } from './modules/payments/cutluyGateway.js';
import { type StripeGateway } from './modules/payments/gateway.js';
import { registerPosAndRegisterRoutes } from './modules/payments/posAndRegisters.js';
import { registerPaymentRoutes } from './modules/payments/routes.js';
import { registerPrivacyRoutes } from './modules/privacy/routes.js';
import { OrderRealtimeHub } from './modules/realtime/hub.js';
import { registerRealtimeRoutes } from './modules/realtime/routes.js';
import { registerCapacityAndKdsRoutes } from './modules/staff/capacityAndKds.js';
import { registerStaffRoutes } from './modules/staff/routes.js';
import { registerStoreRoutes } from './modules/store/routes.js';
import { registerStorefrontCmsRoutes } from './modules/storefront/routes.js';
import { type TelegramBotClient } from './modules/telegram/bot.js';
import { type TelegramNotifier } from './modules/telegram/notifier.js';
import { registerTelegramRoutes } from './modules/telegram/routes.js';
import {
  DynamicCutluyGateway,
  DynamicEmailSender,
  DynamicStripeGateway,
  DynamicTelegramBotClient,
  DynamicTelegramNotifier
} from './modules/integrations/adapters.js';
import { registerIntegrationRoutes } from './modules/integrations/routes.js';
import {
  IntegrationRuntimeResolver,
  RedisVersionTracker,
  type IntegrationVersionTracker
} from './modules/integrations/runtime.js';
import { PostgresIntegrationStore, type IntegrationStore } from './modules/integrations/store.js';
import { VaultCrypto } from './modules/integrations/vaultCrypto.js';
import {
  hasPendingNotificationContextEnqueue,
  runWithNotificationContext
} from './modules/notifications/orderNotificationOutbox.js';
import { drainNotificationOutbox } from './modules/notifications/worker.js';
import { configureSingleMerchantDeployment } from './modules/tenancy/resolver.js';

export interface BuildAppOptions {
  env: AppEnv;
  db: AppDb;
  emailSender?: EmailSender;
  stripeGateway?: StripeGateway;
  cutluyGateway?: CutluyGateway;
  telegramNotifier?: TelegramNotifier;
  telegramBotClient?: TelegramBotClient;
  thirdPartyPictureDeps?: ThirdPartyPictureDeps;
  evidenceStorageFetch?: typeof fetch;
  integrationStore?: IntegrationStore;
  integrationFetch?: typeof fetch;
  rateLimitStore?: SharedRateLimitStore;
  enableRateLimit?: boolean;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { env, db } = options;

  configureSingleMerchantDeployment({
    activeMerchantSlug: env.ACTIVE_MERCHANT_SLUG,
    frontendOrigins: env.FRONTEND_ORIGINS
  });

  const fastify = Fastify({
    trustProxy: true,
    bodyLimit: 512 * 1024,
    rewriteUrl(req) {
      const rawUrl = req.url ?? '/';
      const match = /^\/api\/m\/([a-z0-9-]+)((?:\/[^?]*)?)(\?.*)?$/.exec(rawUrl);
      if (match) {
        req.headers['x-merchant-slug'] = match[1]!;
        return `/api${match[2] || ''}${match[3] || ''}`;
      }
      return rawUrl;
    },
    logger:
      options.logger === false
        ? false
        : {
            level: env.NODE_ENV === 'production' ? 'info' : 'debug',
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                '*.password',
                '*.newPassword',
                '*.token',
                '*.initData',
                '*.deviceSecret',
                '*.deliveryPin',
                '*.pinCode',
                '*.lat',
                '*.lon',
                '*.latitude',
                '*.longitude'
              ],
              censor: '[REDACTED]'
            }
          }
  });

  await fastify.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        frameAncestors: ["'self'", 'https://web.telegram.org', 'https://*.telegram.org']
      }
    },
    frameguard: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
  });

  await fastify.register(cors, {
    origin: env.FRONTEND_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']
  });

  await fastify.register(cookie);

  if (!process.env.VERCEL && env.NODE_ENV !== 'test') {
    fastify.addHook('onSend', async (request, reply, payload) => {
      const acceptEncoding = request.headers['accept-encoding'];
      if (
        typeof acceptEncoding !== 'string' ||
        !acceptEncoding.includes('gzip') ||
        reply.statusCode !== 200 ||
        reply.getHeader('content-encoding')
      ) {
        return payload;
      }
      if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) {
        return payload;
      }
      const rawContentType = reply.getHeader('content-type');
      const contentType =
        typeof rawContentType === 'string'
          ? rawContentType.toLowerCase()
          : Array.isArray(rawContentType)
            ? String(rawContentType[0] ?? '').toLowerCase()
            : '';
      const isCompressible =
        contentType.includes('application/json') ||
        contentType.startsWith('text/') ||
        contentType.includes('application/xml') ||
        contentType.includes('image/svg+xml');
      if (!isCompressible) {
        return payload;
      }
      const byteLen = typeof payload === 'string' ? Buffer.byteLength(payload) : payload.length;
      if (byteLen < 2048) {
        return payload;
      }
      const compressed = await gzipAsync(payload);
      reply.header('content-encoding', 'gzip');
      const existingVary = reply.getHeader('vary');
      const normalizedVary = Array.isArray(existingVary)
        ? existingVary.join(', ')
        : typeof existingVary === 'string'
          ? existingVary
          : '';
      const varyValue =
        normalizedVary.length > 0
          ? normalizedVary.toLowerCase().includes('accept-encoding')
            ? normalizedVary
            : `${normalizedVary}, Accept-Encoding`
          : 'Accept-Encoding';
      reply.header('vary', varyValue);
      reply.removeHeader('content-length');
      return compressed;
    });
  }

  const ownsRateLimitStore = !options.rateLimitStore;
  const rateLimitStore: SharedRateLimitStore =
    options.rateLimitStore ??
    (env.REDIS_URL
      ? new RedisRateLimitStore({
          redisUrl: env.REDIS_URL,
          keyPrefix: env.REDIS_KEY_PREFIX,
          logger: fastify.log
        })
      : new MemoryRateLimitStore());

  if (ownsRateLimitStore) {
    if (rateLimitStore.waitUntilReady && env.NODE_ENV !== 'test') {
      void rateLimitStore.waitUntilReady().catch((err) => {
        rateLimitStore.recordStoreError('startup_ready', err);
      });
    }
    fastify.addHook('onClose', async () => {
      await rateLimitStore.close();
    });
  }

  if (options.enableRateLimit !== false) {
    await fastify.register(rateLimit, {
      max: 240,
      timeWindow: '1 minute',
      store: createFastifyRateLimitStoreClass(rateLimitStore, {
        failOpen: true,
        logger: fastify.log
      })
    });
  }

  fastify.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
          requestId: request.id
        }
      });
    }

    const statusCode = error.statusCode ?? 500;
    if (statusCode === 429) {
      return reply.status(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please wait a moment and try again.',
          requestId: request.id
        }
      });
    }

    if (statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({
        error: {
          code: 'BAD_REQUEST',
          message: error.message || 'Malformed request.',
          requestId: request.id
        }
      });
    }

    request.log.error(error, 'Unhandled API error');
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred.',
        requestId: request.id
      }
    });
  });

  const vaultCrypto = VaultCrypto.fromSecrets({
    masterKey: env.INTEGRATIONS_MASTER_KEY,
    fallbackSecret: env.BETTER_AUTH_SECRET,
    isProduction: env.NODE_ENV === 'production'
  });
  const integrationStore = options.integrationStore ?? new PostgresIntegrationStore(db, vaultCrypto);
  const versionTracker: IntegrationVersionTracker | undefined = env.REDIS_URL
    ? new RedisVersionTracker(env.REDIS_URL, env.REDIS_KEY_PREFIX)
    : undefined;
  const integrationResolver = new IntegrationRuntimeResolver({
    store: integrationStore,
    envSource: env as unknown as Record<string, string | number | boolean | undefined>,
    versionTracker
  });
  fastify.addHook('onClose', async () => {
    await integrationResolver.close();
  });

  const stripeGateway = options.stripeGateway ?? new DynamicStripeGateway(integrationResolver);
  const cutluyGateway = options.cutluyGateway ?? new DynamicCutluyGateway(integrationResolver);
  const telegramAppBaseUrl =
    env.FRONTEND_ORIGINS.find((origin) => origin.startsWith('https://')) ?? env.FRONTEND_ORIGINS[0];
  const telegramNotifier =
    options.telegramNotifier ??
    new DynamicTelegramNotifier(integrationResolver, fastify.log, telegramAppBaseUrl);
  const telegramBotClient =
    options.telegramBotClient ??
    new DynamicTelegramBotClient(integrationResolver, fastify.log);

  fastify.get('/api/health', async () => {
    await db.execute(sql`SELECT 1`);
    return {
      ok: true,
      database: 'connected',
      stripeMode: 'sandbox'
    };
  });

  const realtimeHub = new OrderRealtimeHub();
  const dynamicEmailSender = options.emailSender
    ? undefined
    : new DynamicEmailSender(integrationResolver, fastify.log);
  const emailSender = options.emailSender ?? dynamicEmailSender!;
  fastify.addHook('onClose', async () => {
    emailSender.close?.();
  });

  if (env.NODE_ENV !== 'test') {
    // Vercel Serverless freezes execution after emitting the HTTP response and runs no
    // daemon worker, so flush newly enqueued notification jobs synchronously before reply.
    fastify.addHook('onRequest', (_request, _reply, done) => {
      runWithNotificationContext(() => done());
    });
    fastify.addHook('onSend', async (_request, _reply, payload) => {
      if (hasPendingNotificationContextEnqueue()) {
        try {
          await drainNotificationOutbox(
            db,
            {
              telegramNotifier,
              emailSender,
              appBaseUrl: telegramAppBaseUrl,
              logger: fastify.log
            },
            {
              batchSize: 20,
              maxRounds: 2,
              providerTimeoutMs: 6_000,
              lockWaitMaxMs: 2_000
            }
          );
        } catch (err) {
          fastify.log.warn({ err }, 'Inline notification outbox drain failed');
        }
      }
      return payload;
    });
  }
  const betterAuth = createBetterAuth(db, env, emailSender);

  registerAuthRoutes(fastify, db, env, betterAuth, {
    enableRateLimit: options.enableRateLimit !== false,
    rateLimitStore,
    telegramBotClient,
    hasCustomTelegramBotClient: Boolean(options.telegramBotClient),
    thirdPartyPictureDeps: options.thirdPartyPictureDeps,
    integrationResolver
  });
  registerDomain1AuthRoutes(fastify, db, env, betterAuth, emailSender, {
    enableRateLimit: options.enableRateLimit !== false,
    rateLimitStore
  });
  registerPrivacyRoutes(fastify, db, env, betterAuth);
  registerStoreRoutes(fastify, db, env, betterAuth);
  registerCatalogRoutes(fastify, db, env, betterAuth);
  registerCartRoutes(fastify, db, env, betterAuth);
  registerMediaRoutes(fastify, db, env, betterAuth, integrationResolver);
  registerStorefrontCmsRoutes(fastify, db, env, betterAuth);
  registerFavoritesRoutes(fastify, db, env, betterAuth);
  registerIntegrationRoutes(fastify, db, env, betterAuth, integrationResolver, {
    appBaseUrl: telegramAppBaseUrl,
    dynamicEmailSender,
    enableRateLimit: options.enableRateLimit !== false,
    fetchImpl: options.integrationFetch
  });

  // Deactivate deferred SaaS platform administration/onboarding and cross-business marketplace discovery.
  const sendDeferredEndpointDisabled = async (_request: unknown, reply: any) => {
    return reply.code(404).send({
      error: {
        code: 'ENDPOINT_DISABLED',
        message:
          'This deployment is scoped exclusively to Kampot Coffee. Cross-business marketplace discovery and SaaS platform administration are deactivated.'
      }
    });
  };
  fastify.all('/api/platform', sendDeferredEndpointDisabled);
  fastify.all('/api/platform/*', sendDeferredEndpointDisabled);
  fastify.all('/api/discovery', sendDeferredEndpointDisabled);
  fastify.all('/api/discovery/*', sendDeferredEndpointDisabled);
  registerOrderRoutes(
    fastify,
    db,
    env,
    betterAuth,
    realtimeHub,
    telegramNotifier,
    emailSender,
    telegramAppBaseUrl
  );
  registerPaymentRoutes(
    fastify,
    db,
    env,
    betterAuth,
    stripeGateway,
    telegramNotifier,
    realtimeHub,
    emailSender,
    telegramAppBaseUrl,
    cutluyGateway,
    integrationResolver
  );
  registerStaffRoutes(
    fastify,
    db,
    env,
    betterAuth,
    telegramNotifier,
    realtimeHub,
    emailSender,
    telegramAppBaseUrl,
    rateLimitStore,
    integrationResolver
  );
  registerPosAndRegisterRoutes(fastify, db, env, betterAuth, realtimeHub, cutluyGateway);
  registerCapacityAndKdsRoutes(
    fastify,
    db,
    env,
    betterAuth,
    telegramNotifier,
    realtimeHub,
    emailSender,
    telegramAppBaseUrl
  );
  registerOrderExceptionRoutes(
    fastify,
    db,
    env,
    betterAuth,
    telegramNotifier,
    realtimeHub,
    emailSender,
    telegramAppBaseUrl
  );
  registerBranchInventoryLedgerRoutes(fastify, db, env, betterAuth);
  registerDomain4InventoryRoutes(fastify, db, env, betterAuth, realtimeHub, integrationResolver);
  registerDomain5LoyaltyRoutes(fastify, db, env, betterAuth);
  registerDomain6StaffOpsRoutes(
    fastify,
    db,
    env,
    betterAuth,
    realtimeHub,
    emailSender,
    telegramNotifier,
    options.evidenceStorageFetch,
    integrationResolver
  );
  registerDeliveryRoutes(
    fastify,
    db,
    env,
    betterAuth,
    realtimeHub,
    telegramNotifier,
    emailSender,
    telegramAppBaseUrl,
    options.evidenceStorageFetch,
    integrationResolver
  );
  registerReportingRoutes(fastify, db, env, betterAuth);
  registerRealtimeRoutes(fastify, db, env, betterAuth, realtimeHub);
  registerTelegramRoutes(
    fastify,
    db,
    env,
    betterAuth,
    telegramBotClient,
    telegramAppBaseUrl,
    integrationResolver
  );

  return fastify;
}
