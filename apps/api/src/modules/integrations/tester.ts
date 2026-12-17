import nodemailer from 'nodemailer';
import type { IntegrationTestResultDto } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { TELEGRAM_BOT_COMMANDS } from '../telegram/bot.js';
import type { IntegrationProviderKey } from './catalog.js';
import { runSupabaseKeepAlive } from './keepAlive.js';
import type { IntegrationRuntimeResolver } from './runtime.js';

function okResult(
  startMs: number,
  message: string,
  details?: Record<string, unknown>
): IntegrationTestResultDto {
  return {
    ok: true,
    message,
    latencyMs: Math.max(1, Date.now() - startMs),
    ...(details ? { details } : {})
  };
}

function failResult(startMs: number, message: string): IntegrationTestResultDto {
  return {
    ok: false,
    message,
    latencyMs: Math.max(1, Date.now() - startMs)
  };
}

export async function syncTelegramWebhookAndMenu(params: {
  botToken: string;
  webhookSecret?: string;
  webhookUrlOverride?: string;
  appBaseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const token = params.botToken.trim();
  if (!token) return '';
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const notes: string[] = [];

  try {
    const cmdRes = await fetchFn(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: TELEGRAM_BOT_COMMANDS }),
      signal: AbortSignal.timeout(6_000)
    });
    if (cmdRes.ok) {
      notes.push(`Synced ${TELEGRAM_BOT_COMMANDS.length} bot commands.`);
    }
  } catch {
    // Best-effort sync
  }

  const httpsOrigin =
    params.appBaseUrl?.trim().startsWith('https://')
      ? params.appBaseUrl.trim().replace(/\/+$/, '')
      : '';
  const targetWebhookUrl =
    params.webhookUrlOverride?.trim() ||
    (httpsOrigin ? `${httpsOrigin}/api/webhooks/telegram` : '');
  const secret = params.webhookSecret?.trim() || '';

  if (targetWebhookUrl.startsWith('https://')) {
    try {
      const whRes = await fetchFn(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetWebhookUrl,
          ...(secret ? { secret_token: secret } : {}),
          allowed_updates: ['message', 'callback_query']
        }),
        signal: AbortSignal.timeout(6_000)
      });
      if (whRes.ok) {
        notes.push(`Webhook synced to ${targetWebhookUrl}.`);
      }
    } catch {
      // Best-effort webhook sync
    }
  }

  if (httpsOrigin) {
    try {
      const menuRes = await fetchFn(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          menu_button: {
            type: 'web_app',
            text: 'Order Coffee',
            web_app: { url: `${httpsOrigin}/` }
          }
        }),
        signal: AbortSignal.timeout(6_000)
      });
      if (menuRes.ok) {
        notes.push(`Menu button updated to ${httpsOrigin}/.`);
      }
    } catch {
      // Best-effort menu sync
    }
  }

  return notes.length > 0 ? ` ${notes.join(' ')}` : '';
}

export async function testProviderConnection(
  provider: IntegrationProviderKey,
  pub: Record<string, string>,
  sec: Record<string, string>,
  deps: {
    db: AppDb;
    resolver: IntegrationRuntimeResolver;
    merchantId: string;
    appBaseUrl?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<IntegrationTestResultDto> {
  const start = Date.now();
  const fetchFn = deps.fetchImpl ?? globalThis.fetch;

  switch (provider) {
    case 'stripe': {
      const sk = (sec.secret_key ?? '').trim();
      if (!sk) {
        return failResult(start, 'STRIPE_SECRET_KEY is not configured.');
      }
      if (!sk.startsWith('sk_test_')) {
        return failResult(start, 'Rejected: only Stripe Sandbox keys (sk_test_*) are permitted.');
      }
      try {
        const auth = Buffer.from(`${sk}:`).toString('base64');
        const res = await fetchFn('https://api.stripe.com/v1/balance', {
          method: 'GET',
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(7_000)
        });
        if (res.ok) {
          return okResult(start, 'Stripe Sandbox API authenticated (/v1/balance reachable).', {
            httpStatus: res.status
          });
        }
        return failResult(start, `Stripe rejected credentials (HTTP ${res.status}).`);
      } catch (err) {
        return failResult(
          start,
          `Stripe API unreachable: ${err instanceof Error ? err.message : 'network error'}`
        );
      }
    }

    case 'cutluy': {
      const apiKey = (sec.api_key ?? '').trim();
      const baseUrl = ((pub.base_url ?? '').trim() || 'https://cutluy.com').replace(/\/+$/, '');
      if (!apiKey) {
        return failResult(start, 'CUTLUY_API_KEY is not configured.');
      }
      try {
        const res = await fetchFn(`${baseUrl}/v1/usage`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json'
          },
          signal: AbortSignal.timeout(7_000)
        });
        if (res.ok) {
          let details: Record<string, unknown> | undefined;
          try {
            details = (await res.json()) as Record<string, unknown>;
          } catch {
            details = undefined;
          }
          return okResult(start, 'CutLuy KHQR API connected (/v1/usage verified).', details);
        }
        return failResult(start, `CutLuy returned HTTP ${res.status}.`);
      } catch (err) {
        return failResult(
          start,
          `CutLuy API unreachable: ${err instanceof Error ? err.message : 'network error'}`
        );
      }
    }

    case 'telegram': {
      const token = (sec.bot_token ?? '').trim();
      if (!token) {
        return failResult(start, 'TELEGRAM_BOT_TOKEN is not configured.');
      }
      try {
        const res = await fetchFn(`https://api.telegram.org/bot${token}/getMe`, {
          method: 'GET',
          signal: AbortSignal.timeout(7_000)
        });
        const parsed = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          description?: string;
          result?: { username?: string; id?: number };
        };
        if (res.ok && parsed.ok && parsed.result) {
          const syncNote = await syncTelegramWebhookAndMenu({
            botToken: token,
            webhookSecret: sec.webhook_secret,
            webhookUrlOverride: pub.webhook_url,
            appBaseUrl: deps.appBaseUrl,
            fetchImpl: fetchFn
          });
          return okResult(
            start,
            `Connected to @${parsed.result.username ?? 'bot'} (id=${parsed.result.id ?? 0}).${syncNote}`,
            {
              botUsername: parsed.result.username,
              botId: parsed.result.id
            }
          );
        }
        return failResult(
          start,
          parsed.description || `Telegram rejected token (HTTP ${res.status}).`
        );
      } catch (err) {
        return failResult(
          start,
          `Telegram Bot API unreachable: ${err instanceof Error ? err.message : 'network error'}`
        );
      }
    }

    case 'gmail_smtp': {
      const host = (pub.host ?? '').trim() || 'smtp.gmail.com';
      const port = Number.parseInt((pub.port ?? '').trim() || '465', 10) || 465;
      const enc = (pub.encryption ?? '').trim().toLowerCase();
      const user = (pub.username ?? '').trim();
      const pass = (sec.password ?? '').replace(/\s+/g, '');
      if (!user || !pass) {
        return failResult(start, 'SMTP username and Google App Password are required.');
      }
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: enc === 'ssl' || (enc !== 'tls' && port === 465),
        auth: { user, pass },
        connectionTimeout: 7_000,
        greetingTimeout: 7_000,
        socketTimeout: 7_000
      });
      try {
        await transporter.verify();
        return okResult(start, `Authenticated to ${host}:${port} as ${user}.`);
      } catch (err) {
        return failResult(
          start,
          `SMTP verification failed: ${err instanceof Error ? err.message : 'connection error'}`
        );
      } finally {
        transporter.close();
      }
    }

    case 'supabase_storage': {
      const url = (pub.url ?? '').trim().replace(/\/+$/, '');
      const key = (sec.service_role_key ?? '').trim();
      const publicBucket = (pub.public_bucket ?? '').trim() || 'drink-images';
      const privateBucket = (pub.private_evidence_bucket ?? '').trim();
      if (!url || !key) {
        return failResult(start, 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
      }
      if (privateBucket && privateBucket === publicBucket) {
        return failResult(
          start,
          'SUPABASE_PRIVATE_EVIDENCE_BUCKET must be distinct from SUPABASE_STORAGE_BUCKET.'
        );
      }
      try {
        const res = await fetchFn(`${url}/storage/v1/bucket`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${key}`,
            apikey: key
          },
          signal: AbortSignal.timeout(7_000)
        });
        if (!res.ok) {
          return failResult(start, `Supabase Storage returned HTTP ${res.status}.`);
        }
        const buckets = (await res.json().catch(() => [])) as Array<{ name?: string; id?: string }>;
        const names = new Set(buckets.map((b) => b.name || b.id).filter(Boolean));
        const hasPublic = names.has(publicBucket);
        const hasPrivate = privateBucket ? names.has(privateBucket) : true;
        if (!hasPublic) {
          return failResult(
            start,
            `Connected to Supabase Storage, but public bucket "${publicBucket}" was not found.`
          );
        }
        if (!hasPrivate) {
          return failResult(
            start,
            `Connected to Supabase Storage, but private bucket "${privateBucket}" was not found.`
          );
        }
        return okResult(
          start,
          `Supabase Storage authenticated (${names.size} buckets reachable; "${publicBucket}" verified).`,
          { bucketCount: names.size, publicBucket, privateBucket: privateBucket || null }
        );
      } catch (err) {
        return failResult(
          start,
          `Supabase Storage unreachable: ${err instanceof Error ? err.message : 'network error'}`
        );
      }
    }

    case 'oauth_social': {
      const gId = (pub.google_client_id ?? '').trim();
      const gSec = (sec.google_client_secret ?? '').trim();
      const fbId = (pub.facebook_client_id ?? '').trim();
      const fbSec = (sec.facebook_client_secret ?? '').trim();
      if ((gId && !gSec) || (!gId && gSec)) {
        return failResult(start, 'Google OAuth requires both Client ID and Client Secret.');
      }
      if ((fbId && !fbSec) || (!fbId && fbSec)) {
        return failResult(start, 'Facebook OAuth requires both App ID and App Secret.');
      }
      const active: string[] = [];
      if (gId && gSec) active.push('Google');
      if (fbId && fbSec) active.push('Facebook');
      if (active.length === 0) {
        return failResult(start, 'No Google or Facebook OAuth credentials configured.');
      }
      return okResult(start, `OAuth credentials validated for: ${active.join(', ')}.`, {
        providers: active
      });
    }

    case 'automation_security': {
      const cronSec = (sec.cron_secret ?? '').trim();
      if (cronSec && cronSec.length < 16) {
        return failResult(start, 'CRON_SECRET must be at least 16 characters.');
      }
      try {
        const ka = await runSupabaseKeepAlive(deps.db, deps.resolver, {
          merchantId: deps.merchantId,
          force: true,
          fetchImpl: fetchFn
        });
        return okResult(
          start,
          `Supabase Keep-Alive heartbeat verified (DB: ${ka.database}, Storage: ${ka.storage}, ${ka.latencyMs}ms).`,
          {
            database: ka.database,
            storage: ka.storage,
            recordedAt: ka.recordedAt,
            cronSecretConfigured: Boolean(cronSec),
            telemetrySecretConfigured: Boolean((sec.equipment_telemetry_secret ?? '').trim())
          }
        );
      } catch (err) {
        return failResult(
          start,
          `Supabase Keep-Alive failed: ${err instanceof Error ? err.message : 'database error'}`
        );
      }
    }
  }
}
