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
import { merchantCustomers } from '../../db/platformTenancySchema.js';
import { merchantCustomDomains } from '../../db/catalogRecipesSchema.js';
import { AppError } from '../../lib/errors.js';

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

let activeDeploymentMerchantSlug = KAMPOT_MERCHANT_SLUG;
let allowedFrontendHostnames = new Set<string>(['localhost', '127.0.0.1', '[::1]']);

export function configureSingleMerchantDeployment(params: {
  activeMerchantSlug: string;
  frontendOrigins?: string[];
}): void {
  activeDeploymentMerchantSlug = params.activeMerchantSlug.trim().toLowerCase() || KAMPOT_MERCHANT_SLUG;
  const hosts = new Set<string>(['localhost', '127.0.0.1', '[::1]']);
  for (const origin of params.frontendOrigins ?? []) {
    try {
      const parsed = new URL(origin);
      if (parsed.hostname) {
        hosts.add(parsed.hostname.toLowerCase());
      }
    } catch {
      // Ignore malformed origin strings
    }
  }
  allowedFrontendHostnames = hosts;
}

export function getActiveDeploymentMerchantSlug(): string {
  return activeDeploymentMerchantSlug;
}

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
 * Resolve the single active merchant configured by `ACTIVE_MERCHANT_SLUG` (default: `kampot-coffee`).
 * Any path, header, query parameter, or host mapping targeting another business returns `null` (`404`).
 */
export async function resolveMerchantFromRequest(
  db: AppDb,
  request: FastifyRequest,
  options: { allowInactiveForStaffOrPlatform?: boolean } = {}
): Promise<ResolvedMerchantContext | null> {
  const params = (request.params ?? {}) as Record<string, unknown>;
  const query = (request.query ?? {}) as Record<string, unknown>;

  let [activeRow] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.slug, activeDeploymentMerchantSlug))
    .limit(1);

  if (!activeRow && activeDeploymentMerchantSlug === KAMPOT_MERCHANT_SLUG) {
    const [byId] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, KAMPOT_MERCHANT_ID))
      .limit(1);
    activeRow = byId;
  }

  if (!activeRow) {
    return null;
  }

  const expectedSlug = activeRow.slug.toLowerCase();
  const expectedId = activeRow.id.toLowerCase();

  const paramSlug = typeof params.merchantSlug === 'string' ? params.merchantSlug.trim() : null;
  const headerSlug = readHeaderString(request.headers['x-merchant-slug']);
  const querySlug = typeof query.merchantSlug === 'string' ? query.merchantSlug.trim() : null;
  const headerId = readHeaderString(request.headers['x-merchant-id']);

  for (const selectorSlug of [paramSlug, headerSlug, querySlug]) {
    if (!selectorSlug) continue;
    const parsed = slugParamSchema.safeParse(selectorSlug);
    if (!parsed.success || parsed.data.toLowerCase() !== expectedSlug) {
      return null;
    }
  }

  if (headerId && (!UUID_REGEX.test(headerId) || headerId.toLowerCase() !== expectedId)) {
    return null;
  }

  const customDomainHeader = readHeaderString(request.headers['x-custom-domain']);
  const forwardedHost = readHeaderString(request.headers['x-forwarded-host']);
  const rawHost = customDomainHeader || forwardedHost || readHeaderString(request.headers.host);
  const candidateHostname = rawHost ? rawHost.split(':')[0]!.trim().toLowerCase() : null;
  const isLocalHost =
    !candidateHostname ||
    candidateHostname === 'localhost' ||
    candidateHostname === '127.0.0.1' ||
    candidateHostname === '[::1]';

  if (
    customDomainHeader ||
    (candidateHostname && !isLocalHost && !allowedFrontendHostnames.has(candidateHostname))
  ) {
    if (!candidateHostname) {
      return null;
    }
    const [domainRow] = await db
      .select()
      .from(merchantCustomDomains)
      .where(eq(merchantCustomDomains.hostname, candidateHostname))
      .limit(1);

    if (!domainRow || domainRow.merchantId.toLowerCase() !== expectedId) {
      return null;
    }
    if (domainRow.verificationStatus !== 'verified') {
      throw new AppError(
        403,
        'UNVERIFIED_CUSTOM_DOMAIN',
        `Custom storefront domain ${domainRow.hostname} has not completed DNS verification.`
      );
    }
    const forwardedProto = readHeaderString(request.headers['x-forwarded-proto'])?.toLowerCase();
    if (domainRow.httpsStatus !== 'provisioned' || forwardedProto === 'http') {
      throw new AppError(
        403,
        'CUSTOM_DOMAIN_HTTPS_REQUIRED',
        `Verified custom domain ${domainRow.hostname} requires HTTPS.`
      );
    }
  }

  const row = activeRow;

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
    defaultLocale: row.defaultLocale === 'kh' ? 'kh' : 'en'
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
  if (candidate === 'km' || candidate === 'kh') {
    return 'kh';
  }
  if (candidate && (SUPPORTED_LOCALES as readonly string[]).includes(candidate)) {
    return candidate as SupportedLocale;
  }
  const acceptLanguage = readHeaderString(request.headers['accept-language'])?.toLowerCase();
  if (acceptLanguage?.startsWith('kh') || acceptLanguage?.startsWith('km')) {
    return 'kh';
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
