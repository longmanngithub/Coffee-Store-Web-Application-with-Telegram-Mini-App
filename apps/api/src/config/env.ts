import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().trim().optional(),
  FRONTEND_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  STRIPE_SECRET_KEY: z
    .string()
    .trim()
    .refine((v) => v.startsWith('sk_test_'), {
      message:
        'STRIPE_SECRET_KEY must start with sk_test_. Live Stripe keys are strictly forbidden.'
    }),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .trim()
    .refine((v) => v.startsWith('whsec_'), {
      message: 'STRIPE_WEBHOOK_SECRET must start with whsec_.'
    }),
  TELEGRAM_BOT_TOKEN: z.string().trim().min(1, 'TELEGRAM_BOT_TOKEN is required'),
  TELEGRAM_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
  TELEGRAM_WEBHOOK_URL: z.string().trim().url().optional(),
  TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  SEED_ADMIN_EMAIL: z
    .string()
    .trim()
    .email()
    .default('admin@coffee.local')
    .transform((v) => v.toLowerCase()),
  SEED_ADMIN_PASSWORD: z.string().min(8).default('change-me-admin-123'),
  SEED_STAFF_EMAIL: z
    .string()
    .trim()
    .email()
    .default('barista@coffee.local')
    .transform((v) => v.toLowerCase()),
  SEED_STAFF_PASSWORD: z.string().min(8).default('change-me-barista-123')
});

export type AppEnv = Omit<z.infer<typeof envSchema>, 'FRONTEND_ORIGIN'> & {
  FRONTEND_ORIGINS: string[];
};

export function parseEnv(source: Record<string, string | undefined>): AppEnv {
  const parsed = envSchema.parse(source);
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
    FRONTEND_ORIGINS: origins,
    COOKIE_SECURE: parsed.COOKIE_SECURE,
    STRIPE_SECRET_KEY: parsed.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: parsed.STRIPE_WEBHOOK_SECRET,
    TELEGRAM_BOT_TOKEN: parsed.TELEGRAM_BOT_TOKEN,
    TELEGRAM_WEBHOOK_SECRET: parsed.TELEGRAM_WEBHOOK_SECRET,
    TELEGRAM_WEBHOOK_URL: parsed.TELEGRAM_WEBHOOK_URL,
    TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: parsed.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS,
    SEED_ADMIN_EMAIL: parsed.SEED_ADMIN_EMAIL,
    SEED_ADMIN_PASSWORD: parsed.SEED_ADMIN_PASSWORD,
    SEED_STAFF_EMAIL: parsed.SEED_STAFF_EMAIL,
    SEED_STAFF_PASSWORD: parsed.SEED_STAFF_PASSWORD
  };
}
