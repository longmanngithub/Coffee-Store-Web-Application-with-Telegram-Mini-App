import type { IntegrationFieldSpecDto } from '@coffee/shared';

export type IntegrationProviderKey =
  | 'stripe'
  | 'cutluy'
  | 'telegram'
  | 'gmail_smtp'
  | 'supabase_storage'
  | 'oauth_social'
  | 'automation_security';

export interface IntegrationProviderSpec {
  provider: IntegrationProviderKey;
  name: string;
  category: string;
  description: string;
  publicFields: IntegrationFieldSpecDto[];
  secretFields: IntegrationFieldSpecDto[];
}

export const INTEGRATION_CATALOG: readonly IntegrationProviderSpec[] = [
  {
    provider: 'stripe',
    name: 'Stripe Sandbox',
    category: 'PAYMENTS',
    description:
      'Embedded card & wallet checkout powered by Stripe Checkout/PaymentIntents (sandbox test mode enforced).',
    publicFields: [
      {
        key: 'publishable_key',
        label: 'Publishable Key (pk_test_...)',
        envKey: 'VITE_STRIPE_PUBLISHABLE_KEY',
        placeholder: 'pk_test_51...',
        required: true,
        isSecret: false,
        inputType: 'text',
        helpText:
          'Served safely to the storefront checkout Payment Element without rebuilding the SPA.'
      },
      {
        key: 'sandbox_only',
        label: 'Sandbox Mode',
        envKey: 'STRIPE_SANDBOX_ONLY',
        placeholder: 'true',
        defaultValue: 'true',
        required: false,
        isSecret: false,
        inputType: 'select',
        options: ['true'],
        helpText: 'Live pk_live_ / sk_live_ / rk_live_ keys are strictly blocked.'
      }
    ],
    secretFields: [
      {
        key: 'secret_key',
        label: 'Secret Key (sk_test_...)',
        envKey: 'STRIPE_SECRET_KEY',
        placeholder: 'sk_test_51...',
        required: true,
        isSecret: true,
        inputType: 'password'
      },
      {
        key: 'webhook_secret',
        label: 'Webhook Signing Secret (whsec_...)',
        envKey: 'STRIPE_WEBHOOK_SECRET',
        placeholder: 'whsec_...',
        required: false,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'cutluy',
    name: 'CutLuy Bakong KHQR',
    category: 'PAYMENTS',
    description:
      'Real Cambodia USD Bakong KHQR payment rail with raw-body HMAC-SHA256 webhook verification.',
    publicFields: [
      {
        key: 'base_url',
        label: 'API Base URL',
        envKey: 'CUTLUY_BASE_URL',
        placeholder: 'https://cutluy.com',
        defaultValue: 'https://cutluy.com',
        required: true,
        isSecret: false,
        inputType: 'url'
      }
    ],
    secretFields: [
      {
        key: 'api_key',
        label: 'CutLuy API Key',
        envKey: 'CUTLUY_API_KEY',
        placeholder: 'ck_live_...',
        required: true,
        isSecret: true,
        inputType: 'password'
      },
      {
        key: 'webhook_secret',
        label: 'Webhook Signing Secret',
        envKey: 'CUTLUY_WEBHOOK_SECRET',
        placeholder: 'whsec_...',
        required: false,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'telegram',
    name: 'Telegram Bot & Mini App',
    category: 'CHANNELS',
    description:
      'Mini App initData verification, deep-link web login, editable order receipts, and 8 bot commands.',
    publicFields: [
      {
        key: 'bot_username',
        label: 'Bot Username',
        envKey: 'TELEGRAM_BOT_USERNAME',
        placeholder: 'KampotCoffeeBot',
        required: true,
        isSecret: false,
        inputType: 'text',
        helpText: 'Without leading @ — used for t.me/<bot>?start=... deep-link login and linking.'
      },
      {
        key: 'webhook_url',
        label: 'Webhook URL Override (optional)',
        envKey: 'TELEGRAM_WEBHOOK_URL',
        placeholder: 'https://kampot-coffee.vercel.app/api/webhooks/telegram',
        required: false,
        isSecret: false,
        inputType: 'url',
        helpText: 'Leave blank to auto-derive from the production HTTPS frontend origin.'
      },
      {
        key: 'init_data_max_age_seconds',
        label: 'initData Max Age (seconds)',
        envKey: 'TELEGRAM_INIT_DATA_MAX_AGE_SECONDS',
        placeholder: '900',
        defaultValue: '900',
        required: false,
        isSecret: false,
        inputType: 'number'
      }
    ],
    secretFields: [
      {
        key: 'bot_token',
        label: 'BotFather Token',
        envKey: 'TELEGRAM_BOT_TOKEN',
        placeholder: '123456:ABC-DEF...',
        required: true,
        isSecret: true,
        inputType: 'password'
      },
      {
        key: 'webhook_secret',
        label: 'Webhook Secret Token',
        envKey: 'TELEGRAM_WEBHOOK_SECRET',
        placeholder: 'min 16 random characters',
        required: false,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'gmail_smtp',
    name: 'Gmail SMTP',
    category: 'MESSAGING',
    description:
      'Transactional outbound email for verification links, password resets, order receipts, and barista alerts.',
    publicFields: [
      {
        key: 'host',
        label: 'SMTP Host',
        envKey: 'SMTP_HOST',
        placeholder: 'smtp.gmail.com',
        defaultValue: 'smtp.gmail.com',
        required: true,
        isSecret: false,
        inputType: 'text'
      },
      {
        key: 'port',
        label: 'SMTP Port',
        envKey: 'SMTP_PORT',
        placeholder: '465',
        defaultValue: '465',
        required: true,
        isSecret: false,
        inputType: 'number'
      },
      {
        key: 'encryption',
        label: 'Transport Encryption',
        envKey: 'SMTP_ENCRYPTION',
        placeholder: 'ssl',
        defaultValue: 'ssl',
        required: false,
        isSecret: false,
        inputType: 'select',
        options: ['ssl', 'tls']
      },
      {
        key: 'username',
        label: 'Gmail Account Email',
        envKey: 'SMTP_USER',
        placeholder: 'notifications@gmail.com',
        required: true,
        isSecret: false,
        inputType: 'email'
      },
      {
        key: 'from_address',
        label: 'From Header (optional)',
        envKey: 'EMAIL_FROM',
        placeholder: 'Kampot Coffee <noreply@kampotcoffee.kh>',
        required: false,
        isSecret: false,
        inputType: 'text'
      }
    ],
    secretFields: [
      {
        key: 'password',
        label: 'Google App Password',
        envKey: 'SMTP_PASS',
        placeholder: '16-character App Password',
        required: true,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'supabase_storage',
    name: 'Supabase Storage',
    category: 'STORAGE',
    description:
      'WebP drink/food/banner image CDN uploads and dedicated non-public SOP checklist evidence bucket.',
    publicFields: [
      {
        key: 'url',
        label: 'Supabase Project URL',
        envKey: 'SUPABASE_URL',
        placeholder: 'https://<project-ref>.supabase.co',
        required: true,
        isSecret: false,
        inputType: 'url'
      },
      {
        key: 'public_bucket',
        label: 'Public Catalog Bucket',
        envKey: 'SUPABASE_STORAGE_BUCKET',
        placeholder: 'drink-images',
        defaultValue: 'drink-images',
        required: true,
        isSecret: false,
        inputType: 'text'
      },
      {
        key: 'private_evidence_bucket',
        label: 'Private Evidence Bucket (optional)',
        envKey: 'SUPABASE_PRIVATE_EVIDENCE_BUCKET',
        placeholder: 'staff-private-evidence',
        required: false,
        isSecret: false,
        inputType: 'text',
        helpText:
          'Must be a separate non-public bucket distinct from the public catalog bucket (or leave empty for PostgreSQL private storage).'
      }
    ],
    secretFields: [
      {
        key: 'service_role_key',
        label: 'Service Role / Secret Key',
        envKey: 'SUPABASE_SERVICE_ROLE_KEY',
        placeholder: 'eyJ... or sb_secret_...',
        required: true,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'oauth_social',
    name: 'Google & Facebook OAuth',
    category: 'AUTH',
    description:
      'Optional social sign-in providers for the storefront /auth page (buttons appear automatically when active).',
    publicFields: [
      {
        key: 'google_client_id',
        label: 'Google Client ID',
        envKey: 'GOOGLE_CLIENT_ID',
        placeholder: '123456-abc.apps.googleusercontent.com',
        required: false,
        isSecret: false,
        inputType: 'text'
      },
      {
        key: 'facebook_client_id',
        label: 'Facebook App ID',
        envKey: 'FACEBOOK_CLIENT_ID',
        placeholder: '123456789012345',
        required: false,
        isSecret: false,
        inputType: 'text'
      }
    ],
    secretFields: [
      {
        key: 'google_client_secret',
        label: 'Google Client Secret',
        envKey: 'GOOGLE_CLIENT_SECRET',
        placeholder: 'GOCSPX-...',
        required: false,
        isSecret: true,
        inputType: 'password'
      },
      {
        key: 'facebook_client_secret',
        label: 'Facebook App Secret',
        envKey: 'FACEBOOK_CLIENT_SECRET',
        placeholder: 'facebook app secret...',
        required: false,
        isSecret: true,
        inputType: 'password'
      }
    ]
  },
  {
    provider: 'automation_security',
    name: 'Automation, Keep-Alive & Telemetry',
    category: 'AUTOMATION',
    description:
      'Supabase Free-tier scheduled keep-alive heartbeat, internal cron bearer token, and branch equipment telemetry auth.',
    publicFields: [
      {
        key: 'keep_alive_enabled',
        label: 'Supabase Keep-Alive Heartbeat',
        envKey: 'SUPABASE_KEEP_ALIVE_ENABLED',
        placeholder: 'true',
        defaultValue: 'true',
        required: false,
        isSecret: false,
        inputType: 'select',
        options: ['true', 'false'],
        helpText:
          'When enabled, /api/internal/cron/keep-alive executes periodic Postgres + Storage activity to prevent Supabase inactivity pausing.'
      }
    ],
    secretFields: [
      {
        key: 'cron_secret',
        label: 'Cron Authorization Secret',
        envKey: 'CRON_SECRET',
        placeholder: 'min 16 random characters',
        required: false,
        isSecret: true,
        inputType: 'password'
      },
      {
        key: 'equipment_telemetry_secret',
        label: 'Equipment Telemetry Token',
        envKey: 'EQUIPMENT_TELEMETRY_SECRET',
        placeholder: 'X-Equipment-Telemetry-Token shared secret',
        required: false,
        isSecret: true,
        inputType: 'password'
      }
    ]
  }
];

export function findProviderSpec(provider: string): IntegrationProviderSpec | undefined {
  return INTEGRATION_CATALOG.find((spec) => spec.provider === provider);
}

export type EnvSourceMap = Record<string, string | number | boolean | undefined>;

function readEnvValue(envSource: EnvSourceMap | undefined, key: string): string {
  if (!envSource) return '';
  const raw = envSource[key];
  if (raw === undefined || raw === null) return '';
  return String(raw).trim();
}

/**
 * Pure helper extracting fallback public & secret config from an injected env map
 * (does NOT read global process.env directly).
 */
export function envFallback(
  spec: IntegrationProviderSpec,
  envSource?: EnvSourceMap
): { pub: Record<string, string>; sec: Record<string, string>; hasExplicitEnv: boolean } {
  const pub: Record<string, string> = {};
  const sec: Record<string, string> = {};
  let hasExplicitEnv = false;

  for (const field of spec.publicFields) {
    let val = readEnvValue(envSource, field.envKey);
    if (!val && spec.provider === 'stripe' && field.key === 'publishable_key') {
      val = readEnvValue(envSource, 'STRIPE_PUBLISHABLE_KEY');
    }
    if (val) {
      hasExplicitEnv = true;
    } else if (field.defaultValue) {
      val = field.defaultValue;
    }
    if (spec.provider === 'telegram' && field.key === 'bot_username' && val) {
      val = val.replace(/^@/, '');
    }
    if (val) {
      pub[field.key] = val;
    }
  }

  for (const field of spec.secretFields) {
    let val = readEnvValue(envSource, field.envKey);
    if (spec.provider === 'gmail_smtp' && field.key === 'password' && val) {
      val = val.replace(/\s+/g, '');
    }
    if (val) {
      hasExplicitEnv = true;
      sec[field.key] = val;
    }
  }

  return { pub, sec, hasExplicitEnv };
}

export function validateProviderConfig(
  provider: IntegrationProviderKey,
  pub: Record<string, string>,
  sec: Record<string, string>,
  options: { isProduction?: boolean; enabled?: boolean } = {}
): string | null {
  if (provider === 'stripe') {
    const pk = (pub.publishable_key ?? '').trim();
    if (pk) {
      if (pk.startsWith('pk_live_') || !pk.startsWith('pk_test_')) {
        return 'Stripe publishable key must start with pk_test_ (sandbox mode only).';
      }
    }
    const sk = (sec.secret_key ?? '').trim();
    if (sk) {
      if (sk.startsWith('sk_live_') || sk.startsWith('rk_live_') || !sk.startsWith('sk_test_')) {
        return 'Stripe secret key must start with sk_test_ (sandbox mode only).';
      }
    }
    const wh = (sec.webhook_secret ?? '').trim();
    if (wh && !wh.startsWith('whsec_')) {
      return 'Stripe webhook signing secret must start with whsec_.';
    }
    pub.sandbox_only = 'true';
  }

  if (provider === 'cutluy') {
    const base = (pub.base_url ?? '').trim();
    if (base && !base.startsWith('https://') && !base.startsWith('http://')) {
      return 'CutLuy API Base URL must start with https:// or http://.';
    }
  }

  if (provider === 'telegram') {
    if (pub.bot_username) {
      pub.bot_username = pub.bot_username.trim().replace(/^@/, '');
    }
    const whUrl = (pub.webhook_url ?? '').trim();
    if (whUrl && !whUrl.startsWith('https://') && !whUrl.startsWith('http://')) {
      return 'Telegram webhook URL must start with https:// or http://.';
    }
    const maxAge = (pub.init_data_max_age_seconds ?? '').trim();
    if (maxAge) {
      const parsed = Number.parseInt(maxAge, 10);
      if (!/^\d+$/.test(maxAge) || parsed < 60 || parsed > 86400) {
        return 'Telegram initData max age must be an integer between 60 and 86400 seconds.';
      }
    }
    const whSec = (sec.webhook_secret ?? '').trim();
    if (options.isProduction && options.enabled && (sec.bot_token ?? '').trim()) {
      if (whSec.length < 16 || whSec.startsWith('replace_with_')) {
        return 'Telegram webhook secret must be at least 16 characters in production.';
      }
    }
  }

  if (provider === 'gmail_smtp') {
    const port = (pub.port ?? '').trim();
    if (port) {
      const n = Number.parseInt(port, 10);
      if (!/^\d+$/.test(port) || n < 1 || n > 65535) {
        return 'SMTP port must be an integer between 1 and 65535.';
      }
    }
    const enc = (pub.encryption ?? '').trim().toLowerCase();
    if (enc && enc !== 'ssl' && enc !== 'tls') {
      return 'SMTP encryption must be ssl or tls.';
    }
    if (sec.password) {
      sec.password = sec.password.replace(/\s+/g, '');
    }
  }

  if (provider === 'supabase_storage') {
    const url = (pub.url ?? '').trim();
    if (url && !url.startsWith('https://') && !url.startsWith('http://')) {
      return 'Supabase Project URL must start with https:// or http://.';
    }
    const pubBucket = (pub.public_bucket ?? 'drink-images').trim();
    const privBucket = (pub.private_evidence_bucket ?? '').trim();
    if (privBucket && privBucket === pubBucket) {
      return 'Private evidence bucket must be distinct from the public catalog bucket.';
    }
  }

  if (provider === 'oauth_social') {
    const gId = (pub.google_client_id ?? '').trim();
    const gSec = (sec.google_client_secret ?? '').trim();
    if ((gId && !gSec) || (!gId && gSec)) {
      return 'Google OAuth requires both Client ID and Client Secret.';
    }
    const fbId = (pub.facebook_client_id ?? '').trim();
    const fbSec = (sec.facebook_client_secret ?? '').trim();
    if ((fbId && !fbSec) || (!fbId && fbSec)) {
      return 'Facebook OAuth requires both App ID and App Secret.';
    }
  }

  if (provider === 'automation_security') {
    const ka = (pub.keep_alive_enabled ?? '').trim().toLowerCase();
    if (ka && ka !== 'true' && ka !== 'false') {
      return 'keep_alive_enabled must be true or false.';
    }
    const cronSecret = (sec.cron_secret ?? '').trim();
    if (cronSecret && cronSecret.length < 16) {
      return 'Cron authorization secret must be at least 16 characters when configured.';
    }
  }

  return null;
}
