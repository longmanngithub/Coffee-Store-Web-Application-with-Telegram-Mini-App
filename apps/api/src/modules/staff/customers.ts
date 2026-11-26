import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type {
  AdminCustomerDto,
  AdminCustomerPlatformFilter,
  AdminCustomersListResponseDto,
  AuthMethodType
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import { authAccounts } from '../../db/schema.js';
import { mapProviderIdsToAuthMethods } from '../../lib/auth.js';
import { toCacheableImageUrl } from '../../lib/storage.js';

interface RawAdminCustomerRow {
  id: string;
  better_auth_user_id: string | null;
  display_name: string;
  user_name: string | null;
  email: string | null;
  email_verified: boolean | null;
  image: string | null;
  customer_avatar_url: string | null;
  customer_phone: string | null;
  user_phone: string | null;
  telegram_user_id: string | null;
  telegram_username: string | null;
  allows_write_to_pm: boolean | null;
  orders_count: number;
  paid_orders_count: number;
  total_spent_cents: string | number;
  last_order_at: Date | string | null;
  created_at: Date | string;
}

interface RawSummaryRow {
  total_customers: number;
  web_count: number;
  telegram_count: number;
  linked_count: number;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function toIsoString(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

async function batchLoadAuthMethods(
  db: AppDb,
  rows: RawAdminCustomerRow[]
): Promise<Map<string, AuthMethodType[]>> {
  const baUserIds = Array.from(
    new Set(
      rows
        .map((r) => r.better_auth_user_id)
        .filter((id): id is string => Boolean(id))
    )
  );

  const providersByUserId = new Map<string, string[]>();
  if (baUserIds.length > 0) {
    const accountRows = await db
      .select({
        userId: authAccounts.userId,
        providerId: authAccounts.providerId
      })
      .from(authAccounts)
      .where(inArray(authAccounts.userId, baUserIds));

    for (const acc of accountRows) {
      const list = providersByUserId.get(acc.userId) ?? [];
      list.push(acc.providerId);
      providersByUserId.set(acc.userId, list);
    }
  }

  const methodsByCustomerId = new Map<string, AuthMethodType[]>();
  for (const row of rows) {
    const providerIds = row.better_auth_user_id
      ? (providersByUserId.get(row.better_auth_user_id) ?? [])
      : [];
    const hasTelegram = Boolean(row.telegram_user_id);
    methodsByCustomerId.set(row.id, mapProviderIdsToAuthMethods(providerIds, hasTelegram));
  }
  return methodsByCustomerId;
}

function mapAdminCustomerRow(
  row: RawAdminCustomerRow,
  authMethods: AuthMethodType[]
): AdminCustomerDto {
  const image = row.image && row.better_auth_user_id
    ? toCacheableImageUrl(row.image, 'staff-avatar', row.better_auth_user_id)
    : toCacheableImageUrl(row.customer_avatar_url, 'customer-avatar', row.id);

  return {
    id: row.id,
    displayName: row.user_name || row.display_name,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    image,
    phone: row.customer_phone ?? row.user_phone ?? null,
    hasWebAccount: Boolean(row.better_auth_user_id),
    hasTelegramAccount: Boolean(row.telegram_user_id),
    authMethods,
    telegramUserId: row.telegram_user_id,
    telegramUsername: row.telegram_username,
    allowsWriteToPm: Boolean(row.allows_write_to_pm),
    ordersCount: Number(row.orders_count ?? 0),
    paidOrdersCount: Number(row.paid_orders_count ?? 0),
    totalSpentCents: Number(row.total_spent_cents ?? 0),
    lastOrderAt: toIsoString(row.last_order_at),
    createdAt: toIsoString(row.created_at) ?? new Date().toISOString()
  };
}

export async function listAdminCustomers(
  db: AppDb,
  params: {
    merchantId?: string;
    search: string;
    platform: AdminCustomerPlatformFilter;
    limit: number;
    offset: number;
  }
): Promise<AdminCustomersListResponseDto> {
  const merchantId = params.merchantId ?? KAMPOT_MERCHANT_ID;
  const conditions: SQL[] = [
    sql`COALESCE(u.role, 'customer') = 'customer'`,
    sql`mc.merchant_id = ${merchantId}::uuid`,
    sql`mc.anonymized_at IS NULL`,
    sql`NOT EXISTS (
      SELECT 1 FROM platform_role_assignments pra
      WHERE pra.auth_user_id = c.better_auth_user_id
        AND pra.is_active = true
    )`,
    sql`NOT EXISTS (
      SELECT 1 FROM merchant_memberships mm
      WHERE mm.auth_user_id = c.better_auth_user_id
        AND mm.merchant_id = ${merchantId}::uuid
        AND mm.is_active = true
    )`
  ];

  if (params.platform === 'web') {
    conditions.push(sql`c.better_auth_user_id IS NOT NULL`);
  } else if (params.platform === 'telegram') {
    conditions.push(sql`ti.id IS NOT NULL`);
  } else if (params.platform === 'linked') {
    conditions.push(sql`c.better_auth_user_id IS NOT NULL AND ti.id IS NOT NULL`);
  }

  const trimmedSearch = params.search.trim();
  if (trimmedSearch.length > 0) {
    const pattern = `%${escapeLikePattern(trimmedSearch)}%`;
    conditions.push(sql`(
      c.display_name ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(u.name, '') ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(u.email, '') ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(c.phone, '') ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(u.phone, '') ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(ti.telegram_username, '') ILIKE ${pattern} ESCAPE '\\'
      OR COALESCE(ti.provider_user_id, '') ILIKE ${pattern} ESCAPE '\\'
    )`);
  }

  const whereClause = and(...conditions);

  const [summaryRes, countRes, rowsRes] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`
      SELECT
        COUNT(*)::int AS total_customers,
        COUNT(*) FILTER (WHERE c.better_auth_user_id IS NOT NULL)::int AS web_count,
        COUNT(*) FILTER (WHERE ti.id IS NOT NULL)::int AS telegram_count,
        COUNT(*) FILTER (WHERE c.better_auth_user_id IS NOT NULL AND ti.id IS NOT NULL)::int AS linked_count
      FROM merchant_customers mc
      INNER JOIN customers c ON c.id = mc.customer_id
      LEFT JOIN auth_users u ON u.id = c.better_auth_user_id
      LEFT JOIN auth_identities ti ON ti.customer_id = c.id AND ti.provider = 'telegram'
      WHERE mc.merchant_id = ${merchantId}::uuid
        AND mc.anonymized_at IS NULL
        AND COALESCE(u.role, 'customer') = 'customer'
        AND NOT EXISTS (
          SELECT 1 FROM platform_role_assignments pra
          WHERE pra.auth_user_id = c.better_auth_user_id
            AND pra.is_active = true
        )
        AND NOT EXISTS (
          SELECT 1 FROM merchant_memberships mm
          WHERE mm.auth_user_id = c.better_auth_user_id
            AND mm.merchant_id = ${merchantId}::uuid
            AND mm.is_active = true
        )
    `),
    db.execute<Record<string, unknown>>(sql`
      SELECT COUNT(*)::int AS total
      FROM merchant_customers mc
      INNER JOIN customers c ON c.id = mc.customer_id
      LEFT JOIN auth_users u ON u.id = c.better_auth_user_id
      LEFT JOIN auth_identities ti ON ti.customer_id = c.id AND ti.provider = 'telegram'
      WHERE ${whereClause}
    `),
    db.execute<Record<string, unknown>>(sql`
      SELECT
        c.id,
        c.better_auth_user_id,
        c.display_name,
        u.name AS user_name,
        u.email,
        u.email_verified,
        u.image,
        c.avatar_url AS customer_avatar_url,
        c.phone AS customer_phone,
        u.phone AS user_phone,
        ti.provider_user_id AS telegram_user_id,
        ti.telegram_username,
        ti.allows_write_to_pm,
        COALESCE(os.orders_count, 0)::int AS orders_count,
        COALESCE(os.paid_orders_count, 0)::int AS paid_orders_count,
        COALESCE(os.total_spent_cents, 0)::bigint AS total_spent_cents,
        os.last_order_at,
        c.created_at
      FROM merchant_customers mc
      INNER JOIN customers c ON c.id = mc.customer_id
      LEFT JOIN auth_users u ON u.id = c.better_auth_user_id
      LEFT JOIN auth_identities ti ON ti.customer_id = c.id AND ti.provider = 'telegram'
      LEFT JOIN (
        SELECT
          o.customer_id,
          COUNT(*)::int AS orders_count,
          COUNT(*) FILTER (
            WHERE o.status IN ('paid', 'preparing', 'ready_for_pickup', 'completed')
              AND o.payment_classification = 'real_external'
              AND o.verification_status = 'staff_verified'
          )::int AS paid_orders_count,
          COALESCE(
            SUM(o.total_cents) FILTER (
              WHERE o.status IN ('paid', 'preparing', 'ready_for_pickup', 'completed')
                AND o.payment_classification = 'real_external'
                AND o.verification_status = 'staff_verified'
            ),
            0
          )::bigint AS total_spent_cents,
          MAX(o.created_at) AS last_order_at
        FROM orders o
        WHERE o.merchant_id = ${merchantId}::uuid
        GROUP BY o.customer_id
      ) os ON os.customer_id = c.id
      WHERE ${whereClause}
      ORDER BY c.created_at DESC
      LIMIT ${params.limit}
      OFFSET ${params.offset}
    `)
  ]);

  const rawSummary = (summaryRes.rows[0] ?? {}) as unknown as RawSummaryRow;
  const total = Number((countRes.rows[0] as { total?: number } | undefined)?.total ?? 0);
  const rawRows = rowsRes.rows as unknown as RawAdminCustomerRow[];
  const methodsByCustomerId = await batchLoadAuthMethods(db, rawRows);

  return {
    summary: {
      totalCustomers: Number(rawSummary.total_customers ?? 0),
      webCount: Number(rawSummary.web_count ?? 0),
      telegramCount: Number(rawSummary.telegram_count ?? 0),
      linkedCount: Number(rawSummary.linked_count ?? 0)
    },
    users: rawRows.map((row) =>
      mapAdminCustomerRow(row, methodsByCustomerId.get(row.id) ?? [])
    ),
    total,
    limit: params.limit,
    offset: params.offset
  };
}

export async function getAdminCustomerById(
  db: AppDb,
  customerId: string,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<AdminCustomerDto | null> {
  const res = await db.execute<Record<string, unknown>>(sql`
    SELECT
      c.id,
      c.better_auth_user_id,
      c.display_name,
      u.name AS user_name,
      u.email,
      u.email_verified,
      u.image,
      c.avatar_url AS customer_avatar_url,
      c.phone AS customer_phone,
      u.phone AS user_phone,
      ti.provider_user_id AS telegram_user_id,
      ti.telegram_username,
      ti.allows_write_to_pm,
      COALESCE(os.orders_count, 0)::int AS orders_count,
      COALESCE(os.paid_orders_count, 0)::int AS paid_orders_count,
      COALESCE(os.total_spent_cents, 0)::bigint AS total_spent_cents,
      os.last_order_at,
      c.created_at
    FROM merchant_customers mc
    INNER JOIN customers c ON c.id = mc.customer_id
    LEFT JOIN auth_users u ON u.id = c.better_auth_user_id
    LEFT JOIN auth_identities ti ON ti.customer_id = c.id AND ti.provider = 'telegram'
    LEFT JOIN (
      SELECT
        o.customer_id,
        COUNT(*)::int AS orders_count,
        COUNT(*) FILTER (
          WHERE o.status IN ('paid', 'preparing', 'ready_for_pickup', 'completed')
            AND o.payment_classification = 'real_external'
            AND o.verification_status = 'staff_verified'
        )::int AS paid_orders_count,
        COALESCE(
          SUM(o.total_cents) FILTER (
            WHERE o.status IN ('paid', 'preparing', 'ready_for_pickup', 'completed')
              AND o.payment_classification = 'real_external'
              AND o.verification_status = 'staff_verified'
          ),
          0
        )::bigint AS total_spent_cents,
        MAX(o.created_at) AS last_order_at
      FROM orders o
      WHERE o.customer_id = ${customerId}
        AND o.merchant_id = ${merchantId}::uuid
      GROUP BY o.customer_id
    ) os ON os.customer_id = c.id
    WHERE mc.merchant_id = ${merchantId}::uuid
      AND c.id = ${customerId}
      AND mc.anonymized_at IS NULL
      AND COALESCE(u.role, 'customer') = 'customer'
      AND NOT EXISTS (
        SELECT 1 FROM platform_role_assignments pra
        WHERE pra.auth_user_id = c.better_auth_user_id
          AND pra.is_active = true
      )
      AND NOT EXISTS (
        SELECT 1 FROM merchant_memberships mm
        WHERE mm.auth_user_id = c.better_auth_user_id
          AND mm.merchant_id = ${merchantId}::uuid
          AND mm.is_active = true
      )
    LIMIT 1
  `);

  const row = res.rows[0] as unknown as RawAdminCustomerRow | undefined;
  if (!row) {
    return null;
  }

  const methodsByCustomerId = await batchLoadAuthMethods(db, [row]);
  return mapAdminCustomerRow(row, methodsByCustomerId.get(row.id) ?? []);
}
