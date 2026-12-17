import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  revealIntegrationSecretSchema,
  sendIntegrationTestEmailSchema,
  updateIntegrationProviderSchema
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { AppError, badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { parseBody } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  DynamicEmailSender,
  resolveRuntimeAutomationSecrets
} from './adapters.js';
import { findProviderSpec, validateProviderConfig } from './catalog.js';
import { runSupabaseKeepAlive } from './keepAlive.js';
import type { IntegrationRuntimeResolver } from './runtime.js';
import { syncTelegramWebhookAndMenu, testProviderConnection } from './tester.js';

function verifyTimingSafeToken(provided: string | undefined, expected: string): boolean {
  if (!provided || provided.length === 0) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractCronToken(request: FastifyRequest): string | undefined {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length > 0) return token;
  }
  const headerToken = request.headers['x-cron-secret'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return undefined;
}

export function registerIntegrationRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  resolver: IntegrationRuntimeResolver,
  options: {
    appBaseUrl?: string;
    dynamicEmailSender?: DynamicEmailSender;
    enableRateLimit?: boolean;
    fetchImpl?: typeof fetch;
  } = {}
): void {
  const sensitiveRateLimit =
    options.enableRateLimit === false
      ? undefined
      : {
          rateLimit: {
            max: 20,
            timeWindow: '1 minute'
          }
        };

  const revealRateLimit =
    options.enableRateLimit === false
      ? undefined
      : {
          rateLimit: {
            max: 15,
            timeWindow: '1 minute'
          }
        };

  const sendEmailRateLimit =
    options.enableRateLimit === false
      ? undefined
      : {
          rateLimit: {
            max: 10,
            timeWindow: '1 minute'
          }
        };

  fastify.get('/api/staff/integrations', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.integrations.manage', 'merchant.integrations.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    reply.header('Cache-Control', 'private, no-store');
    const data = await resolver.listProviderViews(scoped.merchant.merchantId);
    return { data };
  });

  fastify.get('/api/staff/integrations/credentials', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.integrations.manage', 'merchant.integrations.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    reply.header('Cache-Control', 'private, no-store');
    const data = await resolver.listCredentialRows(scoped.merchant.merchantId);
    return { data };
  });

  fastify.get('/api/staff/integrations/audit', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.integrations.manage', 'audit.read'],
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    reply.header('Cache-Control', 'private, no-store');
    const data = await resolver.store.listAudit(scoped.merchant.merchantId, 50);
    return { data };
  });

  fastify.put<{ Params: { provider: string } }>(
    '/api/staff/integrations/:provider',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.integrations.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      reply.header('Cache-Control', 'private, no-store');

      const providerKey = request.params.provider;
      const spec = findProviderSpec(providerKey);
      if (!spec) {
        throw notFound('UNKNOWN_PROVIDER', `Unknown integration provider: ${providerKey}`);
      }

      const body = parseBody(updateIntegrationProviderSchema, request.body);
      const existing = await resolver.store.getProvider(scoped.merchant.merchantId, spec.provider);

      const mergedPub: Record<string, string> = { ...(existing?.publicConfig ?? {}) };
      const allowedPub = new Set(spec.publicFields.map((f) => f.key));
      for (const [k, v] of Object.entries(body.publicConfig ?? {})) {
        if (allowedPub.has(k)) {
          const trimmed = v.trim();
          if (trimmed.length > 0) {
            mergedPub[k] = trimmed;
          } else {
            delete mergedPub[k];
          }
        }
      }

      const mergedSec: Record<string, string> = { ...(existing?.secrets ?? {}) };
      const allowedSec = new Set(spec.secretFields.map((f) => f.key));
      for (const clearKey of body.clearSecrets ?? []) {
        delete mergedSec[clearKey];
      }
      for (const [k, v] of Object.entries(body.secrets ?? {})) {
        const trimmed = v.trim();
        if (allowedSec.has(k) && trimmed.length > 0) {
          mergedSec[k] = trimmed;
        }
      }

      const validationErr = validateProviderConfig(spec.provider, mergedPub, mergedSec, {
        isProduction: env.NODE_ENV === 'production',
        enabled: body.enabled
      });
      if (validationErr) {
        throw new AppError(422, 'VALIDATION_ERROR', validationErr);
      }

      const actor = scoped.staff.email || scoped.staff.staffUserId;
      await resolver.store.upsertProvider({
        merchantId: scoped.merchant.merchantId,
        provider: spec.provider,
        enabled: body.enabled,
        publicConfig: mergedPub,
        secrets: mergedSec,
        actor
      });
      await resolver.invalidate(scoped.merchant.merchantId, spec.provider);

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'integration.updated',
        targetType: 'integration_provider',
        targetId: spec.provider,
        metadata: {
          provider: spec.provider,
          enabled: body.enabled,
          updatedPublicKeys: Object.keys(body.publicConfig ?? {}),
          updatedSecretKeys: Object.keys(body.secrets ?? {}).filter(
            (k) => (body.secrets?.[k] ?? '').trim().length > 0
          ),
          clearedSecretKeys: body.clearSecrets ?? []
        }
      });

      let webhookNote = '';
      if (spec.provider === 'telegram' && body.enabled) {
        const resolved = await resolver.resolveProvider('telegram', scoped.merchant.merchantId);
        const token = resolved.secrets.bot_token?.trim();
        if (token) {
          webhookNote = (
            await syncTelegramWebhookAndMenu({
              botToken: token,
              webhookSecret: resolved.secrets.webhook_secret,
              webhookUrlOverride: resolved.publicConfig.webhook_url,
              appBaseUrl: options.appBaseUrl,
              fetchImpl: options.fetchImpl
            })
          ).trim();
        }
      }

      return {
        saved: true,
        provider: spec.provider,
        webhookNote
      };
    }
  );

  fastify.delete<{ Params: { provider: string } }>(
    '/api/staff/integrations/:provider',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.integrations.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      reply.header('Cache-Control', 'private, no-store');

      const spec = findProviderSpec(request.params.provider);
      if (!spec) {
        throw notFound(
          'UNKNOWN_PROVIDER',
          `Unknown integration provider: ${request.params.provider}`
        );
      }

      const actor = scoped.staff.email || scoped.staff.staffUserId;
      await resolver.store.deleteProvider(scoped.merchant.merchantId, spec.provider, actor);
      await resolver.invalidate(scoped.merchant.merchantId, spec.provider);

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'integration.deleted',
        targetType: 'integration_provider',
        targetId: spec.provider,
        metadata: { provider: spec.provider }
      });

      return {
        deleted: true,
        provider: spec.provider
      };
    }
  );

  fastify.post<{ Params: { provider: string } }>(
    '/api/staff/integrations/:provider/test',
    { config: sensitiveRateLimit },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.integrations.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      reply.header('Cache-Control', 'private, no-store');

      const spec = findProviderSpec(request.params.provider);
      if (!spec) {
        throw notFound(
          'UNKNOWN_PROVIDER',
          `Unknown integration provider: ${request.params.provider}`
        );
      }

      const resolved = await resolver.resolveProvider(spec.provider, scoped.merchant.merchantId);
      const res = await testProviderConnection(
        spec.provider,
        resolved.publicConfig,
        resolved.secrets,
        {
          db,
          resolver,
          merchantId: scoped.merchant.merchantId,
          appBaseUrl: options.appBaseUrl,
          fetchImpl: options.fetchImpl
        }
      );

      const actor = scoped.staff.email || scoped.staff.staffUserId;
      await resolver.store.recordTestResult({
        merchantId: scoped.merchant.merchantId,
        provider: spec.provider,
        ok: res.ok,
        message: res.message,
        actor
      });
      await resolver.invalidate(scoped.merchant.merchantId, spec.provider);

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'integration.tested',
        targetType: 'integration_provider',
        targetId: spec.provider,
        metadata: {
          provider: spec.provider,
          ok: res.ok,
          latencyMs: res.latencyMs,
          message: res.message
        }
      });

      return res;
    }
  );

  fastify.post(
    '/api/staff/integrations/reveal',
    { config: revealRateLimit },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.integrations.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      reply.header('Cache-Control', 'private, no-store');

      const body = parseBody(revealIntegrationSecretSchema, request.body);
      const spec = findProviderSpec(body.provider);
      if (!spec) {
        throw notFound('UNKNOWN_PROVIDER', `Unknown integration provider: ${body.provider}`);
      }

      const resolved = await resolver.resolveProvider(spec.provider, scoped.merchant.merchantId);

      let found = false;
      let value = '';
      for (const f of spec.secretFields) {
        if (f.key === body.key) {
          value = resolved.secrets[f.key] ?? '';
          found = true;
          break;
        }
      }
      if (!found) {
        for (const f of spec.publicFields) {
          if (f.key === body.key) {
            value = resolved.publicConfig[f.key] ?? '';
            found = true;
            break;
          }
        }
      }
      if (!found) {
        throw notFound('UNKNOWN_KEY', `Unknown field key "${body.key}" for provider "${spec.provider}".`);
      }

      const actor = scoped.staff.email || scoped.staff.staffUserId;
      await resolver.store.recordAudit({
        merchantId: scoped.merchant.merchantId,
        actor,
        action: 'secret.revealed',
        provider: spec.provider,
        detail: { fieldKey: body.key }
      });

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'integration.secret.revealed',
        targetType: 'integration_provider',
        targetId: spec.provider,
        metadata: { provider: spec.provider, fieldKey: body.key }
      });

      return { value };
    }
  );

  fastify.post(
    '/api/staff/integrations/gmail_smtp/send-test',
    { config: sendEmailRateLimit },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.integrations.manage',
        allowApprovedMerchant: true
      });
      if (!scoped) return;
      reply.header('Cache-Control', 'private, no-store');

      const body = parseBody(sendIntegrationTestEmailSchema, request.body);
      const sender = options.dynamicEmailSender ?? new DynamicEmailSender(resolver, request.log);
      try {
        await sender.sendTestEmail(body.to, scoped.merchant.merchantId);
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw badRequest(
          'SMTP_SEND_TEST_FAILED',
          err instanceof Error ? err.message : 'Unable to send test email.'
        );
      } finally {
        if (!options.dynamicEmailSender) {
          sender.close();
        }
      }

      const actor = scoped.staff.email || scoped.staff.staffUserId;
      await resolver.store.recordAudit({
        merchantId: scoped.merchant.merchantId,
        actor,
        action: 'integration.test_email_sent',
        provider: 'gmail_smtp',
        detail: { to: body.to }
      });

      await recordAuditLog(db, {
        merchantId: scoped.merchant.merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'integration.test_email_sent',
        targetType: 'integration_provider',
        targetId: 'gmail_smtp',
        metadata: { to: body.to }
      });

      return {
        ok: true,
        message: `Test email sent to ${body.to}.`
      };
    }
  );

  // Supabase Free-Tier Keep-Alive Cron Endpoint (supports GET for Vercel Schedules + POST for external schedulers)
  const handleKeepAlive = async (request: FastifyRequest) => {
    const secrets = await resolveRuntimeAutomationSecrets(resolver, env);
    if (secrets.cronSecret) {
      const provided = extractCronToken(request);
      if (!verifyTimingSafeToken(provided, secrets.cronSecret)) {
        throw unauthorized('INVALID_CRON_SECRET', 'Invalid or missing cron authorization secret.');
      }
    }

    return runSupabaseKeepAlive(db, resolver, {
      force: Boolean(secrets.cronSecret),
      fetchImpl: options.fetchImpl
    });
  };

  fastify.get('/api/internal/cron/keep-alive', handleKeepAlive);
  fastify.post('/api/internal/cron/keep-alive', handleKeepAlive);
}
