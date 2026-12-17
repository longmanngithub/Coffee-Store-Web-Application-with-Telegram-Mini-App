import { z } from 'zod';

const emptyToUndefined = (v: unknown) =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().trim().optional(),
  ACTIVE_MERCHANT_SLUG: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/)
    .default('kampot-coffee'),
  FRONTEND_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  COOKIE_SECURE: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true'))
  ),
  INTEGRATIONS_MASTER_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  STRIPE_SECRET_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine((v) => v.startsWith('sk_test_'), {
        message:
          'STRIPE_SECRET_KEY must start with sk_test_. Live Stripe keys are strictly forbidden.'
      })
      .optional()
  ),
  STRIPE_WEBHOOK_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .refine((v) => v.startsWith('whsec_'), {
        message: 'STRIPE_WEBHOOK_SECRET must start with whsec_.'
      })
      .optional()
  ),
  STRIPE_PUBLISHABLE_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  VITE_STRIPE_PUBLISHABLE_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  CUTLUY_API_KEY: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  CUTLUY_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  CUTLUY_BASE_URL: z.string().trim().url().default('https://cutluy.com'),
  TELEGRAM_BOT_TOKEN: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  TELEGRAM_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().trim().min(1).optional()),
  TELEGRAM_WEBHOOK_URL: z.preprocess(emptyToUndefined, z.string().trim().url().optional()),
  TELEGRAM_BOT_USERNAME: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .min(1)
      .optional()
      .transform((v) => v?.replace(/^@/, ''))
  ),
  TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  BETTER_AUTH_SECRET: z.string().trim().min(32).optional(),
  BETTER_AUTH_URL: z.string().trim().url().optional(),
  GOOGLE_CLIENT_ID: z.string().trim().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1).optional(),
  FACEBOOK_CLIENT_ID: z.string().trim().min(1).optional(),
  FACEBOOK_CLIENT_SECRET: z.string().trim().min(1).optional(),
  SMTP_HOST: z.string().trim().min(1).default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  SMTP_USER: z.string().trim().email().optional(),
  SMTP_PASS: z
    .string()
    .trim()
    .min(1)
    .optional()
    .transform((v) => v?.replace(/\s+/g, '')),
  EMAIL_FROM: z.string().trim().min(1).optional(),
  SEED_ADMIN_EMAIL:
    z
      .string()
      .trim()
      .email()
      .default('admin@coffee.local')
      .transform((v) => v.toLowerCase()),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('change-me-admin-123'),
  SEED_STAFF_EMAIL:
    z
      .string()
      .trim()
      .email()
      .default('barista@coffee.local')
      .transform((v) => v.toLowerCase()),
  SEED_STAFF_PASSWORD: z.string().min(8).default('change-me-barista-123'),
  SUPABASE_URL: z.string().trim().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1).optional(),
  SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default('drink-images'),
  SUPABASE_PRIVATE_EVIDENCE_BUCKET: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().min(1).optional()
  ),
  OPA_URL: z.string().trim().url().optional(),
  OPA_POLICY_PATH: z.string().trim().min(1).default('/v1/data/coffee/rbac'),
  REDIS_URL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .refine((v) => v.startsWith('redis://') || v.startsWith('rediss://'), {
        message: 'REDIS_URL must start with redis:// or rediss://.'
      })
      .optional()
  ),
  REDIS_KEY_PREFIX: z.string().trim().min(1).default('kampot:rl'),
  EQUIPMENT_TELEMETRY_SECRET: z.string().trim().min(1).optional(),
  CRON_SECRET: z.string().trim().min(1).optional(),
  ALLOW_SYNTHETIC_TAX_RULES: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true'))
  ),
  ALLOW_STAGING_LOYALTY_RULES: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true'))
  ),
  ALLOW_STAGING_STAFF_OPS_RULES: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true'))
  )
});

const DEV_ONLY_AUTH_SECRET = 'dev-only-better-auth-secret-change-in-production-32chars';
const DISALLOWED_PRODUCTION_AUTH_SECRETS = new Set([
  DEV_ONLY_AUTH_SECRET,
  'replace_with_32_plus_char_random_secret'
]);

export type AppEnv = Omit<
  z.infer<typeof envSchema>,
  | 'FRONTEND_ORIGIN'
  | 'BETTER_AUTH_SECRET'
  | 'COOKIE_SECURE'
  | 'ALLOW_SYNTHETIC_TAX_RULES'
  | 'ALLOW_STAGING_LOYALTY_RULES'
  | 'ALLOW_STAGING_STAFF_OPS_RULES'
> & {
  ACTIVE_MERCHANT_SLUG: string;
  FRONTEND_ORIGINS: string[];
  BETTER_AUTH_SECRET: string;
  COOKIE_SECURE: boolean;
  ALLOW_SYNTHETIC_TAX_RULES: boolean;
  ALLOW_STAGING_LOYALTY_RULES: boolean;
  ALLOW_STAGING_STAFF_OPS_RULES: boolean;
};

export function parseEnv(source: Record<string, string | undefined>): AppEnv {
  const parsed = envSchema.parse(source);
  if (parsed.NODE_ENV === 'production') {
    if (
      !parsed.BETTER_AUTH_SECRET ||
      DISALLOWED_PRODUCTION_AUTH_SECRETS.has(parsed.BETTER_AUTH_SECRET) ||
      parsed.BETTER_AUTH_SECRET.startsWith('replace_with_')
    ) {
      throw new Error('BETTER_AUTH_SECRET (unique 32+ chars) is required in production.');
    }
    if (
      parsed.INTEGRATIONS_MASTER_KEY &&
      (parsed.INTEGRATIONS_MASTER_KEY.length < 32 ||
        parsed.INTEGRATIONS_MASTER_KEY.startsWith('replace_with_'))
    ) {
      throw new Error('INTEGRATIONS_MASTER_KEY must be at least 32 characters in production.');
    }
    if (
      parsed.TELEGRAM_BOT_TOKEN &&
      (!parsed.TELEGRAM_WEBHOOK_SECRET ||
        parsed.TELEGRAM_WEBHOOK_SECRET.length < 16 ||
        parsed.TELEGRAM_WEBHOOK_SECRET.startsWith('replace_with_'))
    ) {
      throw new Error('TELEGRAM_WEBHOOK_SECRET (min 16 chars) is required in production.');
    }
    if (
      parsed.STRIPE_SECRET_KEY?.includes('replace_with_') ||
      parsed.STRIPE_WEBHOOK_SECRET?.includes('replace_with_') ||
      parsed.TELEGRAM_BOT_TOKEN?.startsWith('replace_with_')
    ) {
      throw new Error(
        'Production placeholder credentials are not allowed for Stripe or Telegram configuration.'
      );
    }
    if (!parsed.REDIS_URL || parsed.REDIS_URL.includes('replace_with_')) {
      throw new Error(
        'REDIS_URL (redis:// or rediss://) is required in production so rate limits, lockouts, and replay guards are shared across API instances.'
      );
    }
    if (!parsed.BETTER_AUTH_URL || parsed.BETTER_AUTH_URL.includes('replace_with_')) {
      throw new Error(
        'BETTER_AUTH_URL is required in production to prevent Host header poisoning on password-reset and verification links.'
      );
    }
  }

  const resolvedCookieSecure = parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production';
  const allowSyntheticTaxRules =
    parsed.ALLOW_SYNTHETIC_TAX_RULES ?? parsed.NODE_ENV !== 'production';
  const allowStagingLoyaltyRules =
    parsed.ALLOW_STAGING_LOYALTY_RULES ?? parsed.NODE_ENV !== 'production';
  const allowStagingStaffOpsRules =
    parsed.ALLOW_STAGING_STAFF_OPS_RULES ?? parsed.NODE_ENV !== 'production';

  const originSet = new Set(
    parsed.FRONTEND_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  );

  for (const vercelHost of [source.VERCEL_URL, source.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (vercelHost && vercelHost.trim().length > 0) {
      const normalized = vercelHost.trim().replace(/^https?:\/\//, '');
      originSet.add(`https://${normalized}`);
    }
  }

  const origins = Array.from(originSet);
  if (origins.length === 0) {
    throw new Error('FRONTEND_ORIGIN must contain at least one valid origin');
  }

  return {
    PORT: parsed.PORT,
    NODE_ENV: parsed.NODE_ENV,
    DATABASE_URL: parsed.DATABASE_URL,
    TEST_DATABASE_URL: parsed.TEST_DATABASE_URL,
    ACTIVE_MERCHANT_SLUG: parsed.ACTIVE_MERCHANT_SLUG,
    FRONTEND_ORIGINS: origins,
    COOKIE_SECURE: resolvedCookieSecure,
    INTEGRATIONS_MASTER_KEY: parsed.INTEGRATIONS_MASTER_KEY,
    STRIPE_SECRET_KEY: parsed.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: parsed.STRIPE_WEBHOOK_SECRET,
    STRIPE_PUBLISHABLE_KEY: parsed.STRIPE_PUBLISHABLE_KEY,
    VITE_STRIPE_PUBLISHABLE_KEY: parsed.VITE_STRIPE_PUBLISHABLE_KEY,
    CUTLUY_API_KEY: parsed.CUTLUY_API_KEY,
    CUTLUY_WEBHOOK_SECRET: parsed.CUTLUY_WEBHOOK_SECRET,
    CUTLUY_BASE_URL: parsed.CUTLUY_BASE_URL,
    TELEGRAM_BOT_TOKEN: parsed.TELEGRAM_BOT_TOKEN,
    TELEGRAM_WEBHOOK_SECRET: parsed.TELEGRAM_WEBHOOK_SECRET,
    TELEGRAM_WEBHOOK_URL: parsed.TELEGRAM_WEBHOOK_URL,
    TELEGRAM_BOT_USERNAME: parsed.TELEGRAM_BOT_USERNAME,
    TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: parsed.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS,
    BETTER_AUTH_SECRET: parsed.BETTER_AUTH_SECRET ?? DEV_ONLY_AUTH_SECRET,
    BETTER_AUTH_URL: parsed.BETTER_AUTH_URL,
    GOOGLE_CLIENT_ID: parsed.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: parsed.GOOGLE_CLIENT_SECRET,
    FACEBOOK_CLIENT_ID: parsed.FACEBOOK_CLIENT_ID,
    FACEBOOK_CLIENT_SECRET: parsed.FACEBOOK_CLIENT_SECRET,
    SMTP_HOST: parsed.SMTP_HOST,
    SMTP_PORT: parsed.SMTP_PORT,
    SMTP_USER: parsed.SMTP_USER,
    SMTP_PASS: parsed.SMTP_PASS,
    EMAIL_FROM: parsed.EMAIL_FROM,
    SEED_ADMIN_EMAIL: parsed.SEED_ADMIN_EMAIL,
    SEED_ADMIN_PASSWORD: parsed.SEED_ADMIN_PASSWORD,
    SEED_STAFF_EMAIL: parsed.SEED_STAFF_EMAIL,
    SEED_STAFF_PASSWORD: parsed.SEED_STAFF_PASSWORD,
    SUPABASE_URL: parsed.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: parsed.SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_STORAGE_BUCKET: parsed.SUPABASE_STORAGE_BUCKET,
    SUPABASE_PRIVATE_EVIDENCE_BUCKET: parsed.SUPABASE_PRIVATE_EVIDENCE_BUCKET,
    OPA_URL: parsed.OPA_URL,
    OPA_POLICY_PATH: parsed.OPA_POLICY_PATH,
    REDIS_URL: parsed.REDIS_URL,
    REDIS_KEY_PREFIX: parsed.REDIS_KEY_PREFIX,
    EQUIPMENT_TELEMETRY_SECRET: parsed.EQUIPMENT_TELEMETRY_SECRET,
    CRON_SECRET: parsed.CRON_SECRET,
    ALLOW_SYNTHETIC_TAX_RULES: allowSyntheticTaxRules,
    ALLOW_STAGING_LOYALTY_RULES: allowStagingLoyaltyRules,
    ALLOW_STAGING_STAFF_OPS_RULES: allowStagingStaffOpsRules
  };
}
