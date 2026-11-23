import { and, eq, sql } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  SUPPORTED_LOCALES,
  slugParamSchema,
  type MerchantStatus,
  type SupportedCurrency,
  type SupportedLocale
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { KAMPOT_MERCHANT_ID, KAMPOT_MERCHANT_SLUG, merchants } from '../../db/merchantsSchema.js';
import { merchantCustomers } from '../../db/domain1Schema.js';

export interface ResolvedMerchantContext {
  merchantId: string;
  slug: string;
  name: string;
  status: MerchantStatus;
  baseCurrency: SupportedCurrency;
  checkoutCurrencies: SupportedCurrency[];
  defaultLocale: SupportedLocale;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readHeaderString(val: string | string[] | undefined): string | null {
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim().length > 0) {
    return val[0].trim();
  }
  return null;
}

/**
 * Resolve the requested merchant from (in priority order):
 * 1) `:merchantSlug` path parameter (/api/m/:merchantSlug/...)
 * 2) `X-Merchant-Slug` header
 * 3) `X-Merchant-Id` header
 * 4) `merchantSlug` query parameter (used by EventSource SSE)
 * 5) Default `kampot-coffee` for legacy unprefixed endpoints
 */
export async function resolveMerchantFromRequest(
  db: AppDb,
  request: FastifyRequest,
  options: { allowInactiveForStaffOrPlatform?: boolean } = {}
): Promise<ResolvedMerchantContext | null> {
  const params = (request.params ?? {}) as Record<string, unknown>;
  const query = (request.query ?? {}) as Record<string, unknown>;

  const paramSlug = typeof params.merchantSlug === 'string' ? params.merchantSlug.trim() : null;
  const headerSlug = readHeaderString(request.headers['x-merchant-slug']);
  const querySlug = typeof query.merchantSlug === 'string' ? query.merchantSlug.trim() : null;
  const headerId = readHeaderString(request.headers['x-merchant-id']);

  const candidateSlug = paramSlug || headerSlug || querySlug;

  let row: typeof merchants.$inferSelect | undefined;
  if (candidateSlug) {
    const parsedSlug = slugParamSchema.safeParse(candidateSlug);
    if (!parsedSlug.success) {
      return null;
    }
    const [found] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.slug, parsedSlug.data))
      .limit(1);
    row = found;
  } else if (headerId && UUID_REGEX.test(headerId)) {
    const [found] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, headerId))
      .limit(1);
    row = found;
  } else {
    const [found] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, KAMPOT_MERCHANT_ID))
      .limit(1);
    if (found) {
      row = found;
    } else {
      const [bySlug] = await db
        .select()
        .from(merchants)
        .where(eq(merchants.slug, KAMPOT_MERCHANT_SLUG))
        .limit(1);
      row = bySlug;
    }
  }

  if (!row) {
    return null;
  }

  const status = row.status as MerchantStatus;
  if (!options.allowInactiveForStaffOrPlatform && status !== 'active') {
    return null;
  }

  const checkoutCurrencies = Array.isArray(row.checkoutCurrencies)
    ? (row.checkoutCurrencies.filter((c) => c === 'USD' || c === 'KHR') as SupportedCurrency[])
    : (['USD', 'KHR'] as SupportedCurrency[]);

  return {
    merchantId: row.id,
    slug: row.slug,
    name: row.name,
    status,
    baseCurrency: row.baseCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
    checkoutCurrencies: checkoutCurrencies.length > 0 ? checkoutCurrencies : ['USD', 'KHR'],
    defaultLocale: row.defaultLocale === 'km' ? 'km' : 'en'
  };
}

export async function requireActiveMerchant(
  db: AppDb,
  request: FastifyRequest,
  reply: FastifyReply,
  options: { allowInactiveForStaffOrPlatform?: boolean } = {}
): Promise<ResolvedMerchantContext | null> {
  const resolved = await resolveMerchantFromRequest(db, request, options);
  if (!resolved) {
    reply.code(404).send({
      error: {
        code: 'MERCHANT_NOT_FOUND_OR_INACTIVE',
        message: 'Storefront merchant not found or currently inactive.'
      }
    });
    return null;
  }
  return resolved;
}

export function resolveRequestLocale(
  request: FastifyRequest,
  fallbackLocale: SupportedLocale = 'en'
): SupportedLocale {
  const query = (request.query ?? {}) as Record<string, unknown>;
  const qLocale = typeof query.locale === 'string' ? query.locale.trim().toLowerCase() : null;
  const hLocale = readHeaderString(request.headers['x-locale'])?.toLowerCase() ?? null;
  const candidate = qLocale || hLocale;
  if (candidate && (SUPPORTED_LOCALES as readonly string[]).includes(candidate)) {
    return candidate as SupportedLocale;
  }
  const acceptLanguage = readHeaderString(request.headers['accept-language'])?.toLowerCase();
  if (acceptLanguage?.startsWith('km')) {
    return 'km';
  }
  return fallbackLocale;
}

/**
 * Ensure a customer has a merchant_customers relationship without inferring consent.
 */
export async function ensureMerchantCustomerRecord(
  db: AppDb,
  params: {
    merchantId: string;
    customerId: string;
    isGuest?: boolean;
    preferredLocale?: SupportedLocale;
  }
): Promise<void> {
  await db
    .insert(merchantCustomers)
    .values({
      merchantId: params.merchantId,
      customerId: params.customerId,
      isGuest: Boolean(params.isGuest),
      preferredLocale: params.preferredLocale ?? 'en',
      marketingConsentStatus: 'not_asked',
      marketingConsentedAt: null
    })
    .onConflictDoNothing({
      target: [merchantCustomers.merchantId, merchantCustomers.customerId]
    });
}

export async function getMerchantCustomerRecord(
  db: AppDb,
  merchantId: string,
  customerId: string
): Promise<typeof merchantCustomers.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(merchantCustomers)
    .where(and(eq(merchantCustomers.merchantId, merchantId), eq(merchantCustomers.customerId, customerId)))
    .limit(1);
  return row ?? null;
}

/**
 * Execute work inside a PostgreSQL transaction with `app.current_merchant_id` bound
 * locally for Row-Level Security policies.
 */
export async function withMerchantTransaction<T>(
  db: AppDb,
  merchantId: string,
  fn: (tx: AppDb) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_merchant_id', ${merchantId}, true)`);
    return fn(tx as unknown as AppDb);
  });
}
