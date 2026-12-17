import crypto from 'node:crypto';
import type Stripe from 'stripe';
import type { AppEnv } from '../../config/env.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { DefaultEmailSender, type EmailLoggerLike, type EmailSender } from '../../lib/email.js';
import { AppError } from '../../lib/errors.js';
import {
  RealCutluyGateway,
  type CreateCutluyPaymentInput,
  type CutluyGateway,
  type CutluyPaymentData,
  type CutluyUsageData,
  type CutluyWebhookEvent
} from '../payments/cutluyGateway.js';
import {
  RealStripeGateway,
  type CreateCheckoutSessionInput,
  type CreatePaymentIntentInput,
  type StripeCheckoutSessionData,
  type StripeGateway,
  type StripePaymentIntentData
} from '../payments/gateway.js';
import {
  DefaultTelegramBotClient,
  type TelegramBotClient,
  type TelegramBotCommand,
  type TelegramReplyMarkup
} from '../telegram/bot.js';
import {
  DefaultTelegramNotifier,
  type LoggerLike,
  type OrderIssueAlertPayload,
  type OrderNotificationPayload,
  type TelegramNotificationResult,
  type TelegramNotifier
} from '../telegram/notifier.js';
import type { IntegrationRuntimeResolver } from './runtime.js';

/**
 * Dynamic StripeGateway adapter backed by IntegrationRuntimeResolver.
 * Reuses a cached RealStripeGateway keyed by active sk_test_ secret key and hot-swaps immediately.
 */
export class DynamicStripeGateway implements StripeGateway {
  private cachedKey: string | null = null;
  private cachedGateway: RealStripeGateway | null = null;

  constructor(
    private readonly resolver: IntegrationRuntimeResolver,
    private readonly merchantId = KAMPOT_MERCHANT_ID
  ) {}

  async resolveRuntime(merchantId = this.merchantId): Promise<{
    enabled: boolean;
    publishableKey: string | null;
    secretKey: string | null;
    webhookSecret: string | null;
  }> {
    const cfg = await this.resolver.resolveProvider('stripe', merchantId);
    const sk = cfg.secrets.secret_key?.trim() || null;
    const pk = cfg.publicConfig.publishable_key?.trim() || null;
    const wh = cfg.secrets.webhook_secret?.trim() || null;
    const active = cfg.enabled && Boolean(sk && sk.startsWith('sk_test_'));
    return {
      enabled: active,
      publishableKey: cfg.enabled && pk && pk.startsWith('pk_test_') ? pk : null,
      secretKey: active ? sk : null,
      webhookSecret: cfg.enabled && wh && wh.startsWith('whsec_') ? wh : null
    };
  }

  private async getActiveGateway(): Promise<RealStripeGateway> {
    const rt = await this.resolveRuntime();
    if (!rt.enabled || !rt.secretKey) {
      throw new AppError(
        503,
        'STRIPE_NOT_CONFIGURED',
        'Stripe Sandbox is not configured or is currently disabled in Integrations Vault.'
      );
    }
    if (!this.cachedGateway || this.cachedKey !== rt.secretKey) {
      this.cachedGateway = new RealStripeGateway(rt.secretKey);
      this.cachedKey = rt.secretKey;
    }
    return this.cachedGateway;
  }

  async createPaymentIntent(input: CreatePaymentIntentInput): Promise<StripePaymentIntentData> {
    const gw = await this.getActiveGateway();
    return gw.createPaymentIntent(input);
  }

  async retrievePaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const gw = await this.getActiveGateway();
    return gw.retrievePaymentIntent(paymentIntentId);
  }

  async cancelPaymentIntent(paymentIntentId: string): Promise<StripePaymentIntentData> {
    const gw = await this.getActiveGateway();
    return gw.cancelPaymentIntent(paymentIntentId);
  }

  async createCheckoutSession(
    input: CreateCheckoutSessionInput
  ): Promise<StripeCheckoutSessionData> {
    const gw = await this.getActiveGateway();
    return gw.createCheckoutSession(input);
  }

  async retrieveCheckoutSession(sessionId: string): Promise<StripeCheckoutSessionData> {
    const gw = await this.getActiveGateway();
    return gw.retrieveCheckoutSession(sessionId);
  }

  constructWebhookEvent(
    rawBody: Buffer,
    signatureHeader: string,
    webhookSecret: string
  ): Stripe.Event {
    const peeked = this.resolver.peekProviderSync('stripe', this.merchantId);
    const activeKey = this.cachedKey ?? peeked.secrets.secret_key?.trim() ?? 'sk_test_webhook_verify';
    if (!this.cachedGateway || this.cachedKey !== activeKey) {
      const safeKey = activeKey.startsWith('sk_test_') ? activeKey : 'sk_test_webhook_verify';
      this.cachedGateway = new RealStripeGateway(safeKey);
      this.cachedKey = safeKey;
    }
    return this.cachedGateway.constructWebhookEvent(rawBody, signatureHeader, webhookSecret);
  }
}

/**
 * Dynamic CutluyGateway adapter backed by IntegrationRuntimeResolver.
 */
export class DynamicCutluyGateway implements CutluyGateway {
  private cachedFingerprint: string | null = null;
  private cachedGateway: RealCutluyGateway | null = null;

  constructor(
    private readonly resolver: IntegrationRuntimeResolver,
    private readonly merchantId = KAMPOT_MERCHANT_ID
  ) {}

  async resolveRuntime(merchantId = this.merchantId): Promise<{
    enabled: boolean;
    apiKey?: string;
    webhookSecret?: string;
    baseUrl: string;
  }> {
    const cfg = await this.resolver.resolveProvider('cutluy', merchantId);
    const apiKey = cfg.secrets.api_key?.trim() || undefined;
    const webhookSecret = cfg.secrets.webhook_secret?.trim() || undefined;
    const baseUrl = (cfg.publicConfig.base_url?.trim() || 'https://cutluy.com').replace(/\/+$/, '');
    const enabled = cfg.enabled && Boolean(apiKey);
    return {
      enabled,
      apiKey: enabled ? apiKey : undefined,
      webhookSecret: cfg.enabled ? webhookSecret : undefined,
      baseUrl
    };
  }

  private async getGateway(): Promise<RealCutluyGateway> {
    const rt = await this.resolveRuntime();
    const fp = `${rt.enabled ? '1' : '0'}|${rt.baseUrl}|${rt.apiKey ?? ''}|${rt.webhookSecret ?? ''}`;
    if (!this.cachedGateway || this.cachedFingerprint !== fp) {
      this.cachedGateway = new RealCutluyGateway({
        apiKey: rt.apiKey,
        webhookSecret: rt.webhookSecret,
        baseUrl: rt.baseUrl
      });
      this.cachedFingerprint = fp;
    }
    return this.cachedGateway;
  }

  isConfigured(): boolean {
    const cfg = this.resolver.peekProviderSync('cutluy', this.merchantId);
    return cfg.enabled && Boolean(cfg.secrets.api_key?.trim());
  }

  async isConfiguredAsync(merchantId = this.merchantId): Promise<boolean> {
    const rt = await this.resolveRuntime(merchantId);
    return rt.enabled && Boolean(rt.apiKey);
  }

  async createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData> {
    const gw = await this.getGateway();
    return gw.createPayment(input);
  }

  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    const gw = await this.getGateway();
    return gw.retrievePayment(paymentId);
  }

  async listPayments(): Promise<CutluyPaymentData[]> {
    const gw = await this.getGateway();
    return gw.listPayments();
  }

  async getUsage(): Promise<CutluyUsageData> {
    const gw = await this.getGateway();
    return gw.getUsage();
  }

  verifyAndParseWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string;
    eventHeader?: string;
    webhookSecret?: string;
    nowUnixSeconds?: number;
  }): CutluyWebhookEvent {
    const cfg = this.resolver.peekProviderSync('cutluy', this.merchantId);
    const gw =
      this.cachedGateway ??
      new RealCutluyGateway({
        apiKey: cfg.enabled ? cfg.secrets.api_key : undefined,
        webhookSecret: cfg.enabled ? cfg.secrets.webhook_secret : undefined,
        baseUrl: cfg.publicConfig.base_url || 'https://cutluy.com'
      });
    return gw.verifyAndParseWebhook(params);
  }
}

/**
 * Dynamic TelegramBotClient backed by IntegrationRuntimeResolver.
 */
export class DynamicTelegramBotClient implements TelegramBotClient {
  private cachedToken: string | null = null;
  private cachedClient: DefaultTelegramBotClient | null = null;

  constructor(
    private readonly resolver: IntegrationRuntimeResolver,
    private readonly logger: LoggerLike,
    private readonly merchantId = KAMPOT_MERCHANT_ID
  ) {}

  private async getClient(): Promise<DefaultTelegramBotClient> {
    const cfg = await this.resolver.resolveProvider('telegram', this.merchantId);
    const token = cfg.enabled ? cfg.secrets.bot_token?.trim() || '' : '';
    if (!token) {
      throw new AppError(
        503,
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram Bot token is not configured or currently disabled in Integrations Vault.'
      );
    }
    if (!this.cachedClient || this.cachedToken !== token) {
      this.cachedClient = new DefaultTelegramBotClient(token, this.logger);
      this.cachedToken = token;
    }
    return this.cachedClient;
  }

  async sendMessage(params: {
    chatId: string | number;
    text: string;
    parseMode?: 'HTML';
    disableWebPagePreview?: boolean;
    replyMarkup?: TelegramReplyMarkup;
  }): Promise<void> {
    const client = await this.getClient();
    await client.sendMessage(params);
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    const client = await this.getClient();
    await client.answerCallbackQuery(callbackQueryId, text);
  }

  async setMyCommands(commands: readonly TelegramBotCommand[]): Promise<void> {
    const client = await this.getClient();
    await client.setMyCommands(commands);
  }

  async setWebhook(url: string, secretToken?: string): Promise<void> {
    const client = await this.getClient();
    await client.setWebhook(url, secretToken);
  }

  async setChatMenuButton(params: { text: string; url: string }): Promise<void> {
    const client = await this.getClient();
    await client.setChatMenuButton(params);
  }

  async getUserProfilePhotoDataUrl(telegramUserId: string): Promise<string | null> {
    const cfg = await this.resolver.resolveProvider('telegram', this.merchantId);
    const token = cfg.enabled ? cfg.secrets.bot_token?.trim() || '' : '';
    if (!token) return null;
    if (!this.cachedClient || this.cachedToken !== token) {
      this.cachedClient = new DefaultTelegramBotClient(token, this.logger);
      this.cachedToken = token;
    }
    return this.cachedClient.getUserProfilePhotoDataUrl(telegramUserId);
  }
}

/**
 * Dynamic TelegramNotifier backed by IntegrationRuntimeResolver.
 */
export class DynamicTelegramNotifier implements TelegramNotifier {
  private cachedToken: string | null = null;
  private cachedNotifier: DefaultTelegramNotifier | null = null;

  constructor(
    private readonly resolver: IntegrationRuntimeResolver,
    private readonly logger: LoggerLike,
    private readonly appBaseUrl?: string,
    private readonly merchantId = KAMPOT_MERCHANT_ID
  ) {}

  private async getNotifier(): Promise<DefaultTelegramNotifier | null> {
    const cfg = await this.resolver.resolveProvider('telegram', this.merchantId);
    const token = cfg.enabled ? cfg.secrets.bot_token?.trim() || '' : '';
    if (!token) return null;
    if (!this.cachedNotifier || this.cachedToken !== token) {
      this.cachedNotifier = new DefaultTelegramNotifier(token, this.logger, this.appBaseUrl);
      this.cachedToken = token;
    }
    return this.cachedNotifier;
  }

  async notifyOrderStatus(payload: OrderNotificationPayload): Promise<TelegramNotificationResult> {
    const notifier = await this.getNotifier();
    if (!notifier) {
      return { messageId: null };
    }
    return notifier.notifyOrderStatus(payload);
  }

  async notifyOrderIssueAlert(payload: OrderIssueAlertPayload): Promise<void> {
    const notifier = await this.getNotifier();
    if (!notifier) return;
    await notifier.notifyOrderIssueAlert(payload);
  }
}

/**
 * Dynamic EmailSender backed by IntegrationRuntimeResolver.
 * Recreates and cleanly closes the underlying Nodemailer transporter whenever SMTP credentials change.
 */
export class DynamicEmailSender implements EmailSender {
  private cachedFingerprint: string | null = null;
  private cachedSender: DefaultEmailSender | null = null;

  constructor(
    private readonly resolver: IntegrationRuntimeResolver,
    private readonly logger: EmailLoggerLike,
    private readonly merchantId = KAMPOT_MERCHANT_ID
  ) {}

  private async getSender(merchantId = this.merchantId): Promise<{
    sender: DefaultEmailSender;
    configured: boolean;
  }> {
    const cfg = await this.resolver.resolveProvider('gmail_smtp', merchantId);
    const host = cfg.publicConfig.host?.trim() || 'smtp.gmail.com';
    const port = Number.parseInt(cfg.publicConfig.port?.trim() || '465', 10) || 465;
    const encryption = (cfg.publicConfig.encryption?.trim() || 'ssl').toLowerCase();
    const user = cfg.enabled ? cfg.publicConfig.username?.trim() || undefined : undefined;
    const pass = cfg.enabled
      ? cfg.secrets.password?.replace(/\s+/g, '') || undefined
      : undefined;
    const from =
      cfg.publicConfig.from_address?.trim() ||
      (user ? `Kampot Coffee <${user}>` : 'Kampot Coffee <noreply@kampotcoffee.local>');

    const fp = crypto
      .createHash('sha256')
      .update(`${host}|${port}|${encryption}|${user ?? ''}|${pass ?? ''}|${from}`)
      .digest('hex');

    if (!this.cachedSender || this.cachedFingerprint !== fp) {
      this.cachedSender?.close();
      this.cachedSender = new DefaultEmailSender({
        smtpHost: host,
        smtpPort: port,
        smtpUser: user,
        smtpPass: pass,
        from,
        logger: this.logger
      });
      this.cachedFingerprint = fp;
    }

    return {
      sender: this.cachedSender,
      configured: Boolean(user && pass)
    };
  }

  async sendVerificationEmail(params: {
    to: string;
    name: string;
    verifyUrl: string;
  }): Promise<void> {
    const { sender } = await this.getSender();
    await sender.sendVerificationEmail(params);
  }

  async sendPasswordResetEmail(params: {
    to: string;
    name: string;
    resetUrl: string;
  }): Promise<void> {
    const { sender } = await this.getSender();
    await sender.sendPasswordResetEmail(params);
  }

  async sendOrderStatusEmail(payload: Parameters<EmailSender['sendOrderStatusEmail']>[0]): Promise<void> {
    const { sender } = await this.getSender();
    await sender.sendOrderStatusEmail(payload);
  }

  async sendOrderIssueAlertEmail(
    payload: Parameters<EmailSender['sendOrderIssueAlertEmail']>[0]
  ): Promise<void> {
    const { sender } = await this.getSender();
    await sender.sendOrderIssueAlertEmail(payload);
  }

  async sendGenericEmail(params: { to: string; subject: string; text: string }): Promise<void> {
    const { sender } = await this.getSender();
    await sender.sendGenericEmail(params);
  }

  async sendTestEmail(to: string, merchantId = this.merchantId): Promise<void> {
    const { sender, configured } = await this.getSender(merchantId);
    if (!configured) {
      throw new AppError(
        422,
        'SMTP_NOT_CONFIGURED',
        'Active Gmail SMTP credentials must be saved and enabled before sending a test email.'
      );
    }
    await sender.sendGenericEmail({
      to,
      subject: 'Kampot Coffee — SMTP Vault Test Email',
      text: `This is a live test email from Kampot Coffee Integrations Vault sent at ${new Date().toISOString()}.`
    });
  }

  close(): void {
    this.cachedSender?.close();
    this.cachedSender = null;
    this.cachedFingerprint = null;
  }
}

export async function resolveRuntimeTelegramConfig(
  resolver: IntegrationRuntimeResolver | undefined,
  env: AppEnv,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<{
  enabled: boolean;
  botToken?: string;
  botUsername?: string;
  webhookSecret?: string;
  webhookUrl?: string;
  initDataMaxAgeSeconds: number;
}> {
  if (!resolver) {
    return {
      enabled: Boolean(env.TELEGRAM_BOT_TOKEN),
      botToken: env.TELEGRAM_BOT_TOKEN,
      botUsername: env.TELEGRAM_BOT_USERNAME,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
      webhookUrl: env.TELEGRAM_WEBHOOK_URL,
      initDataMaxAgeSeconds: env.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS
    };
  }
  const cfg = await resolver.resolveProvider('telegram', merchantId);
  const parsedMaxAge = Number.parseInt(cfg.publicConfig.init_data_max_age_seconds ?? '', 10);
  const maxAge =
    Number.isFinite(parsedMaxAge) && parsedMaxAge >= 60 && parsedMaxAge <= 86400
      ? parsedMaxAge
      : env.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS;
  if (!cfg.enabled) {
    return {
      enabled: false,
      botToken: undefined,
      botUsername: undefined,
      webhookSecret: undefined,
      webhookUrl: undefined,
      initDataMaxAgeSeconds: maxAge
    };
  }
  return {
    enabled: Boolean(cfg.secrets.bot_token?.trim()),
    botToken: cfg.secrets.bot_token?.trim() || undefined,
    botUsername: cfg.publicConfig.bot_username?.trim().replace(/^@/, '') || undefined,
    webhookSecret: cfg.secrets.webhook_secret?.trim() || undefined,
    webhookUrl: cfg.publicConfig.webhook_url?.trim() || undefined,
    initDataMaxAgeSeconds: maxAge
  };
}

export async function resolveRuntimeStorageEnv(
  resolver: IntegrationRuntimeResolver | undefined,
  env: AppEnv,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<
  Pick<
    AppEnv,
    | 'NODE_ENV'
    | 'SUPABASE_URL'
    | 'SUPABASE_SERVICE_ROLE_KEY'
    | 'SUPABASE_STORAGE_BUCKET'
    | 'SUPABASE_PRIVATE_EVIDENCE_BUCKET'
  >
> {
  if (!resolver) {
    return {
      NODE_ENV: env.NODE_ENV,
      SUPABASE_URL: env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_STORAGE_BUCKET: env.SUPABASE_STORAGE_BUCKET,
      SUPABASE_PRIVATE_EVIDENCE_BUCKET: env.SUPABASE_PRIVATE_EVIDENCE_BUCKET
    };
  }
  const cfg = await resolver.resolveProvider('supabase_storage', merchantId);
  if (!cfg.enabled) {
    return {
      NODE_ENV: env.NODE_ENV,
      SUPABASE_URL: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
      SUPABASE_STORAGE_BUCKET: cfg.publicConfig.public_bucket || env.SUPABASE_STORAGE_BUCKET,
      SUPABASE_PRIVATE_EVIDENCE_BUCKET: undefined
    };
  }
  return {
    NODE_ENV: env.NODE_ENV,
    SUPABASE_URL: cfg.publicConfig.url?.trim() || undefined,
    SUPABASE_SERVICE_ROLE_KEY: cfg.secrets.service_role_key?.trim() || undefined,
    SUPABASE_STORAGE_BUCKET: cfg.publicConfig.public_bucket?.trim() || env.SUPABASE_STORAGE_BUCKET,
    SUPABASE_PRIVATE_EVIDENCE_BUCKET:
      cfg.publicConfig.private_evidence_bucket?.trim() || undefined
  };
}

export async function resolveRuntimeOAuthConfig(
  resolver: IntegrationRuntimeResolver | undefined,
  env: AppEnv,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<{
  google: boolean;
  facebook: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
  facebookClientId?: string;
  facebookClientSecret?: string;
}> {
  if (!resolver) {
    return {
      google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      facebook: Boolean(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET),
      googleClientId: env.GOOGLE_CLIENT_ID,
      googleClientSecret: env.GOOGLE_CLIENT_SECRET,
      facebookClientId: env.FACEBOOK_CLIENT_ID,
      facebookClientSecret: env.FACEBOOK_CLIENT_SECRET
    };
  }
  const cfg = await resolver.resolveProvider('oauth_social', merchantId);
  if (!cfg.enabled) {
    return { google: false, facebook: false };
  }
  const googleClientId = cfg.publicConfig.google_client_id?.trim() || undefined;
  const googleClientSecret = cfg.secrets.google_client_secret?.trim() || undefined;
  const facebookClientId = cfg.publicConfig.facebook_client_id?.trim() || undefined;
  const facebookClientSecret = cfg.secrets.facebook_client_secret?.trim() || undefined;
  return {
    google: Boolean(googleClientId && googleClientSecret),
    facebook: Boolean(facebookClientId && facebookClientSecret),
    googleClientId,
    googleClientSecret,
    facebookClientId,
    facebookClientSecret
  };
}

export async function resolveRuntimeAutomationSecrets(
  resolver: IntegrationRuntimeResolver | undefined,
  env: AppEnv,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<{
  cronSecret?: string;
  equipmentTelemetrySecret?: string;
  keepAliveEnabled: boolean;
}> {
  if (!resolver) {
    return {
      cronSecret: env.CRON_SECRET,
      equipmentTelemetrySecret: env.EQUIPMENT_TELEMETRY_SECRET,
      keepAliveEnabled: true
    };
  }
  const cfg = await resolver.resolveProvider('automation_security', merchantId);
  if (cfg.source === 'vault' && !cfg.enabled) {
    return {
      cronSecret: env.CRON_SECRET,
      equipmentTelemetrySecret: env.EQUIPMENT_TELEMETRY_SECRET,
      keepAliveEnabled: false
    };
  }
  return {
    cronSecret: cfg.secrets.cron_secret?.trim() || env.CRON_SECRET,
    equipmentTelemetrySecret:
      cfg.secrets.equipment_telemetry_secret?.trim() || env.EQUIPMENT_TELEMETRY_SECRET,
    keepAliveEnabled: cfg.publicConfig.keep_alive_enabled !== 'false'
  };
}
