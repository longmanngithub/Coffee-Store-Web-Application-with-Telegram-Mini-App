import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { unauthorized } from '../../lib/errors.js';
import { requireScopedStaff } from '../access/guard.js';
import { resolveRuntimeTelegramConfig } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';
import {
  handleTelegramUpdate,
  TELEGRAM_BOT_COMMANDS,
  type TelegramBotClient,
  type TelegramWebhookUpdate
} from './bot.js';

function verifyTelegramWebhookSecret(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || provided.length === 0) {
    return false;
  }
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function registerTelegramRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  botClient: TelegramBotClient,
  appBaseUrl?: string,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  fastify.post('/api/webhooks/telegram', async (request) => {
    const tgCfg = await resolveRuntimeTelegramConfig(integrationResolver, env);
    const webhookSecret = tgCfg.webhookSecret;
    if (env.NODE_ENV === 'production' && !webhookSecret) {
      throw unauthorized(
        'TELEGRAM_WEBHOOK_SECRET_REQUIRED',
        'Telegram webhook secret is not configured.'
      );
    }
    if (webhookSecret) {
      const token = request.headers['x-telegram-bot-api-secret-token'];
      if (!verifyTelegramWebhookSecret(token, webhookSecret)) {
        throw unauthorized('INVALID_TELEGRAM_WEBHOOK_SECRET', 'Invalid Telegram webhook secret.');
      }
    }

    const update = (request.body ?? {}) as TelegramWebhookUpdate;
    try {
      await handleTelegramUpdate(update, {
        db,
        botClient,
        appBaseUrl,
        logger: request.log
      });
    } catch (err) {
      request.log.warn({ err }, 'Telegram webhook update handler failed (ignored best-effort)');
    }

    return { ok: true };
  });

  fastify.post('/api/staff/telegram/sync-commands', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.settings.write',
      allowApprovedMerchant: true
    });
    if (!scoped) return;
    await botClient.setMyCommands(TELEGRAM_BOT_COMMANDS);
    return {
      ok: true,
      commands: TELEGRAM_BOT_COMMANDS
    };
  });
}
