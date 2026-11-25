export class NotificationProviderError extends Error {
  readonly transient: boolean;
  readonly ambiguousTimeout: boolean;
  readonly statusCode?: number;
  readonly providerCode: string;

  constructor(
    message: string,
    options: {
      transient: boolean;
      ambiguousTimeout?: boolean;
      statusCode?: number;
      providerCode?: string;
    }
  ) {
    super(message);
    this.name = 'NotificationProviderError';
    this.transient = options.transient;
    this.ambiguousTimeout = options.ambiguousTimeout ?? false;
    this.statusCode = options.statusCode;
    this.providerCode = options.providerCode ?? 'PROVIDER_ERROR';
  }
}

export interface ClassifiedProviderFailure {
  transient: boolean;
  ambiguousTimeout: boolean;
  message: string;
  code: string;
}

const TRANSIENT_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET'
]);

export function classifyProviderError(err: unknown): ClassifiedProviderFailure {
  if (err instanceof NotificationProviderError) {
    return {
      transient: err.transient,
      ambiguousTimeout: err.ambiguousTimeout,
      message: err.message,
      code: err.providerCode
    };
  }

  if (err && typeof err === 'object') {
    const record = err as {
      name?: unknown;
      code?: unknown;
      responseCode?: unknown;
      statusCode?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const msg = typeof record.message === 'string' && record.message ? record.message : 'Notification delivery failed';
    const rawCode = typeof record.code === 'string' ? record.code.toUpperCase() : '';
    const causeCode =
      record.cause && typeof record.cause === 'object' && typeof (record.cause as { code?: unknown }).code === 'string'
        ? String((record.cause as { code: string }).code).toUpperCase()
        : '';

    if (
      record.name === 'AbortError' ||
      record.name === 'TimeoutError' ||
      rawCode === 'ABORT_ERR' ||
      rawCode === 'ETIMEDOUT' ||
      rawCode === 'ESOCKETTIMEDOUT' ||
      causeCode === 'UND_ERR_HEADERS_TIMEOUT' ||
      causeCode === 'UND_ERR_BODY_TIMEOUT' ||
      /timeout|timed out|aborted/i.test(msg)
    ) {
      return {
        transient: true,
        ambiguousTimeout: true,
        message: msg,
        code: rawCode || 'PROVIDER_TIMEOUT'
      };
    }

    if (TRANSIENT_NETWORK_CODES.has(rawCode) || TRANSIENT_NETWORK_CODES.has(causeCode)) {
      return {
        transient: true,
        ambiguousTimeout: false,
        message: msg,
        code: rawCode || causeCode || 'NETWORK_TRANSIENT'
      };
    }

    const smtpCode =
      typeof record.responseCode === 'number'
        ? record.responseCode
        : typeof record.statusCode === 'number'
          ? record.statusCode
          : undefined;

    if (smtpCode !== undefined) {
      if (smtpCode === 429 || (smtpCode >= 400 && smtpCode < 500 && smtpCode !== 400 && smtpCode !== 401 && smtpCode !== 403 && smtpCode !== 404)) {
        // Note: SMTP 4xx (421, 450, 451, 452) and HTTP 429 are transient; HTTP 400/401/403/404 are permanent
        return {
          transient: true,
          ambiguousTimeout: false,
          message: msg,
          code: `PROVIDER_${smtpCode}`
        };
      }
      if (smtpCode >= 500 && smtpCode < 600 && rawCode !== 'EENVELOPE') {
        // Distinguish HTTP 5xx (transient) vs SMTP 5xx permanent rejection (e.g. 550 mailbox unavailable)
        const isSmtpPermanent = smtpCode >= 550 || typeof record.responseCode === 'number';
        return {
          transient: !isSmtpPermanent,
          ambiguousTimeout: false,
          message: msg,
          code: `PROVIDER_${smtpCode}`
        };
      }
      return {
        transient: false,
        ambiguousTimeout: false,
        message: msg,
        code: `PROVIDER_${smtpCode}`
      };
    }

    if (rawCode === 'EENVELOPE' || rawCode === 'EAUTH') {
      return {
        transient: false,
        ambiguousTimeout: false,
        message: msg,
        code: rawCode
      };
    }

    return {
      transient: true,
      ambiguousTimeout: false,
      message: msg,
      code: rawCode || 'TRANSIENT_ERROR'
    };
  }

  return {
    transient: true,
    ambiguousTimeout: false,
    message: String(err ?? 'Unknown notification error'),
    code: 'TRANSIENT_ERROR'
  };
}
