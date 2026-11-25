import crypto from 'node:crypto';
import { AppError } from '../../lib/errors.js';

export type CutluyPaymentStatus = 'pending' | 'scanned' | 'paid' | 'expired' | 'failed';

export type CutluyWebhookEventType =
  | 'payment.completed'
  | 'payment.scanned'
  | 'payment.expired'
  | 'payment.failed';

const CUTLUY_WEBHOOK_EVENTS = new Set<CutluyWebhookEventType>([
  'payment.completed',
  'payment.scanned',
  'payment.expired',
  'payment.failed'
]);

const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;
const MAX_FUTURE_SKEW_SECONDS = 60;
const MAX_AUTO_RETRY_AFTER_SECONDS = 2;

export interface CreateCutluyPaymentInput {
  amountCents: number;
  orderId: string;
  orderNumber: string;
  customerId: string;
  idempotencyKey: string;
}

export interface CutluyPaymentData {
  id: string;
  status: CutluyPaymentStatus;
  amount: string;
  currency: string;
  checkoutUrl: string;
  qrString: string;
  referenceId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface CutluyUsageData {
  plan: string;
  limit: number;
  used: number;
  remaining: number;
  periodStart: string;
  periodEnd: string;
}

export interface CutluyWebhookEvent {
  id: string | null;
  type: CutluyWebhookEventType;
  created: string | null;
  payment: {
    id: string;
    status: string;
    amount: string;
    currency: string;
    referenceId: string | null;
    metadata: Record<string, unknown> | null;
  };
}

export interface CutluyGateway {
  isConfigured(): boolean;
  createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData>;
  retrievePayment(paymentId: string): Promise<CutluyPaymentData>;
  listPayments(): Promise<CutluyPaymentData[]>;
  getUsage(): Promise<CutluyUsageData>;
  verifyAndParseWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string;
    eventHeader?: string;
    webhookSecret?: string;
    nowUnixSeconds?: number;
  }): CutluyWebhookEvent;
}

interface CutluyRawPaymentPayload {
  id?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  checkout_url?: unknown;
  qr_string?: unknown;
  reference_id?: unknown;
  metadata?: unknown;
}

interface CutluyRawUsagePayload {
  plan?: unknown;
  limit?: unknown;
  used?: unknown;
  remaining?: unknown;
  period_start?: unknown;
  period_end?: unknown;
}

export function parseRetryAfterSeconds(headerValue: string | null): number {
  if (!headerValue) return 60;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(1, Number.parseInt(trimmed, 10));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const diffSec = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.max(1, diffSec);
  }
  return 60;
}

export function parseCutluySignatureHeader(headerValue: string): {
  timestamp: number;
  signatures: string[];
} {
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of headerValue.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't' && /^\d+$/.test(val)) {
      timestamp = Number.parseInt(val, 10);
    } else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(val)) {
      signatures.push(val.toLowerCase());
    }
  }

  if (timestamp === null || timestamp <= 0 || signatures.length === 0) {
    throw new AppError(
      400,
      'INVALID_CUTLUY_SIGNATURE',
      'Malformed X-CutLuy-Signature header.'
    );
  }

  return { timestamp, signatures };
}

export function verifyCutluyWebhookSignature(params: {
  rawBody: Buffer;
  signatureHeader: string;
  webhookSecret: string;
  maxAgeSeconds?: number;
  nowUnixSeconds?: number;
}): number {
  const { timestamp, signatures } = parseCutluySignatureHeader(params.signatureHeader);
  const nowUnix = params.nowUnixSeconds ?? Math.floor(Date.now() / 1000);
  const maxAge = params.maxAgeSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;

  if (nowUnix - timestamp > maxAge || timestamp - nowUnix > MAX_FUTURE_SKEW_SECONDS) {
    throw new AppError(
      400,
      'INVALID_CUTLUY_TIMESTAMP',
      'CutLuy webhook timestamp is outside the allowed 5-minute tolerance window.'
    );
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, 'utf8'),
    params.rawBody
  ]);
  const expectedHex = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(signedPayload)
    .digest('hex');
  const expectedBuffer = Buffer.from(expectedHex, 'hex');

  const matched = signatures.some((sigHex) => {
    const receivedBuffer = Buffer.from(sigHex, 'hex');
    if (receivedBuffer.length !== expectedBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
  });

  if (!matched) {
    throw new AppError(
      400,
      'INVALID_CUTLUY_SIGNATURE',
      'Invalid CutLuy webhook signature.'
    );
  }

  return timestamp;
}

export function parseCutluyWebhookPayload(
  rawBody: Buffer,
  eventHeader?: string
): CutluyWebhookEvent {
  let parsed: Record<string, unknown>;
  try {
    const json = JSON.parse(rawBody.toString('utf8')) as unknown;
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      throw new Error('Payload must be a JSON object');
    }
    parsed = json as Record<string, unknown>;
  } catch {
    throw new AppError(400, 'INVALID_CUTLUY_PAYLOAD', 'Malformed CutLuy webhook JSON payload.');
  }

  const bodyType =
    typeof parsed.type === 'string'
      ? parsed.type.trim()
      : typeof parsed.event === 'string'
        ? parsed.event.trim()
        : undefined;
  const headerType = eventHeader?.trim();
  if (headerType && bodyType && headerType !== bodyType) {
    throw new AppError(
      400,
      'INVALID_CUTLUY_EVENT',
      `CutLuy webhook header event "${headerType}" disagrees with signed payload event "${bodyType}".`
    );
  }
  const resolvedType = (bodyType || headerType || '') as CutluyWebhookEventType;

  if (!CUTLUY_WEBHOOK_EVENTS.has(resolvedType)) {
    throw new AppError(
      400,
      'UNSUPPORTED_CUTLUY_EVENT',
      `Unsupported CutLuy webhook event "${resolvedType}".`
    );
  }

  const dataObj =
    parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
      ? (parsed.data as Record<string, unknown>)
      : null;

  const paymentCandidate =
    dataObj?.payment && typeof dataObj.payment === 'object'
      ? (dataObj.payment as CutluyRawPaymentPayload)
      : parsed.payment && typeof parsed.payment === 'object'
        ? (parsed.payment as CutluyRawPaymentPayload)
        : dataObj && typeof dataObj.id === 'string'
          ? (dataObj as CutluyRawPaymentPayload)
          : (parsed as CutluyRawPaymentPayload);

  if (typeof paymentCandidate.id !== 'string' || paymentCandidate.id.trim().length === 0) {
    throw new AppError(
      400,
      'INVALID_CUTLUY_PAYLOAD',
      'CutLuy webhook payload is missing payment.id.'
    );
  }

  const amountStr =
    typeof paymentCandidate.amount === 'number'
      ? paymentCandidate.amount.toFixed(2)
      : typeof paymentCandidate.amount === 'string'
        ? paymentCandidate.amount
        : '0.00';

  return {
    id: typeof parsed.id === 'string' ? parsed.id : null,
    type: resolvedType,
    created: typeof parsed.created === 'string' ? parsed.created : null,
    payment: {
      id: paymentCandidate.id,
      status: typeof paymentCandidate.status === 'string' ? paymentCandidate.status : '',
      amount: amountStr,
      currency:
        typeof paymentCandidate.currency === 'string' ? paymentCandidate.currency : 'USD',
      referenceId:
        typeof paymentCandidate.reference_id === 'string' ? paymentCandidate.reference_id : null,
      metadata:
        paymentCandidate.metadata &&
        typeof paymentCandidate.metadata === 'object' &&
        !Array.isArray(paymentCandidate.metadata)
          ? (paymentCandidate.metadata as Record<string, unknown>)
          : null
    }
  };
}

function mapRawPayment(raw: CutluyRawPaymentPayload): CutluyPaymentData {
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error('CutLuy API response missing payment id.');
  }
  const amountStr =
    typeof raw.amount === 'number'
      ? raw.amount.toFixed(2)
      : typeof raw.amount === 'string'
        ? raw.amount
        : '0.00';

  return {
    id: raw.id,
    status: (typeof raw.status === 'string' ? raw.status : 'pending') as CutluyPaymentStatus,
    amount: amountStr,
    currency: typeof raw.currency === 'string' ? raw.currency.toUpperCase() : 'USD',
    checkoutUrl: typeof raw.checkout_url === 'string' ? raw.checkout_url : '',
    qrString: typeof raw.qr_string === 'string' ? raw.qr_string : '',
    referenceId: typeof raw.reference_id === 'string' ? raw.reference_id : null,
    metadata:
      raw.metadata && typeof raw.metadata === 'object' && !Array.isArray(raw.metadata)
        ? (raw.metadata as Record<string, unknown>)
        : null
  };
}

export class RealCutluyGateway implements CutluyGateway {
  private readonly apiKey?: string;
  private readonly webhookSecret?: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    apiKey?: string;
    webhookSecret?: string;
    baseUrl?: string;
    fetchImpl?: typeof fetch;
  }) {
    this.apiKey = options.apiKey;
    this.webhookSecret = options.webhookSecret;
    this.baseUrl = (options.baseUrl ?? 'https://cutluy.com').replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.webhookSecret);
  }

  private requireApiKey(): string {
    if (!this.apiKey) {
      throw new AppError(
        503,
        'CUTLUY_NOT_CONFIGURED',
        'CutLuy KHQR API key is not configured on this server.',
        { fallbackProvider: 'stripe' }
      );
    }
    return this.apiKey;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    allowRetryAfter = true
  ): Promise<T> {
    const apiKey = this.requireApiKey();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${apiKey}`);
    if (init.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(12_000)
    });

    const text = await res.text();
    let parsedBody: unknown = null;
    if (text) {
      try {
        parsedBody = JSON.parse(text) as unknown;
      } catch {
        parsedBody = null;
      }
    }

    if (!res.ok) {
      const json =
        parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
          ? (parsedBody as Record<string, unknown>)
          : null;
      const errorCode = typeof json?.error === 'string' ? json.error : undefined;
      const errorMessage =
        typeof json?.message === 'string' && json.message.trim().length > 0
          ? json.message.trim()
          : undefined;

      if (res.status === 402 || errorCode === 'quota_exceeded') {
        throw new AppError(
          402,
          'CUTLUY_QUOTA_EXCEEDED',
          errorMessage ??
            'CutLuy 30-day transaction quota reached. Please use Stripe Sandbox or upgrade your CutLuy plan.',
          {
            provider: 'cutluy',
            cutluyError: errorCode ?? 'quota_exceeded',
            fallbackProvider: 'stripe'
          }
        );
      }

      if (res.status === 401 || errorCode === 'unauthorized') {
        throw new AppError(
          502,
          'CUTLUY_UNAUTHORIZED',
          errorMessage ?? 'CutLuy API key was rejected as unauthorized.',
          {
            provider: 'cutluy',
            cutluyError: errorCode ?? 'unauthorized'
          }
        );
      }

      if (res.status === 403 || errorCode === 'account_suspended') {
        throw new AppError(
          503,
          'CUTLUY_ACCOUNT_SUSPENDED',
          errorMessage ?? 'CutLuy account is currently suspended.',
          {
            provider: 'cutluy',
            cutluyError: errorCode ?? 'account_suspended',
            fallbackProvider: 'stripe'
          }
        );
      }

      if (res.status === 429 || errorCode === 'rate_limited') {
        const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get('retry-after'));
        if (allowRetryAfter && retryAfterSeconds <= MAX_AUTO_RETRY_AFTER_SECONDS) {
          await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1000));
          return this.request<T>(path, init, false);
        }
        throw new AppError(
          429,
          'CUTLUY_RATE_LIMITED',
          errorMessage ??
            `CutLuy API rate limit exceeded. Retry after ${retryAfterSeconds} second(s).`,
          {
            provider: 'cutluy',
            cutluyError: errorCode ?? 'rate_limited',
            retryAfterSeconds
          }
        );
      }

      throw new AppError(
        res.status >= 500 ? 502 : 400,
        'CUTLUY_API_ERROR',
        errorMessage ?? `CutLuy API request failed with status ${res.status}.`,
        {
          provider: 'cutluy',
          cutluyError: errorCode ?? `http_${res.status}`,
          status: res.status
        }
      );
    }

    return (parsedBody ?? {}) as T;
  }

  async createPayment(input: CreateCutluyPaymentInput): Promise<CutluyPaymentData> {
    const amountDecimal = Number((input.amountCents / 100).toFixed(2));
    if (amountDecimal < 0.01) {
      throw new AppError(
        400,
        'AMOUNT_BELOW_CUTLUY_MINIMUM',
        'Order total must be at least $0.01 USD for CutLuy KHQR payments.'
      );
    }

    const raw = await this.request<CutluyRawPaymentPayload>('/v1/payments', {
      method: 'POST',
      body: JSON.stringify({
        amount: amountDecimal,
        reference_id: input.orderNumber,
        metadata: {
          orderId: input.orderId,
          orderNumber: input.orderNumber,
          customerId: input.customerId
        },
        idempotency_key: input.idempotencyKey
      })
    });

    const mapped = mapRawPayment(raw);
    if (!mapped.qrString && !mapped.checkoutUrl) {
      throw new AppError(
        502,
        'CUTLUY_INVALID_RESPONSE',
        'CutLuy API did not return qr_string or checkout_url.'
      );
    }
    return mapped;
  }

  async retrievePayment(paymentId: string): Promise<CutluyPaymentData> {
    const raw = await this.request<CutluyRawPaymentPayload>(
      `/v1/payments/${encodeURIComponent(paymentId)}`,
      { method: 'GET' }
    );
    return mapRawPayment(raw);
  }

  async listPayments(): Promise<CutluyPaymentData[]> {
    const raw = await this.request<
      CutluyRawPaymentPayload[] | { data?: CutluyRawPaymentPayload[]; payments?: CutluyRawPaymentPayload[] }
    >('/v1/payments', { method: 'GET' });
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw.payments)
        ? raw.payments
        : Array.isArray(raw.data)
          ? raw.data
          : [];
    return list.map(mapRawPayment);
  }

  async getUsage(): Promise<CutluyUsageData> {
    const raw = await this.request<CutluyRawUsagePayload>('/v1/usage', { method: 'GET' });
    return {
      plan: typeof raw.plan === 'string' ? raw.plan : 'free',
      limit: typeof raw.limit === 'number' ? raw.limit : 50,
      used: typeof raw.used === 'number' ? raw.used : 0,
      remaining: typeof raw.remaining === 'number' ? raw.remaining : 0,
      periodStart: typeof raw.period_start === 'string' ? raw.period_start : '',
      periodEnd: typeof raw.period_end === 'string' ? raw.period_end : ''
    };
  }

  verifyAndParseWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string;
    eventHeader?: string;
    webhookSecret?: string;
    nowUnixSeconds?: number;
  }): CutluyWebhookEvent {
    const secret = params.webhookSecret ?? this.webhookSecret;
    if (!secret) {
      throw new AppError(
        503,
        'CUTLUY_NOT_CONFIGURED',
        'CutLuy webhook secret is not configured.'
      );
    }

    verifyCutluyWebhookSignature({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      webhookSecret: secret,
      nowUnixSeconds: params.nowUnixSeconds
    });

    return parseCutluyWebhookPayload(params.rawBody, params.eventHeader);
  }
}
