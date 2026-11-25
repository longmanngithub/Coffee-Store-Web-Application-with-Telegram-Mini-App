import { char, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const KAMPOT_MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
export const KAMPOT_MERCHANT_SLUG = 'kampot-coffee';

export const merchants = pgTable(
  'merchants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('pending_review'),
    countryCode: char('country_code', { length: 2 }).notNull().default('KH'),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('USD'),
    checkoutCurrencies: jsonb('checkout_currencies')
      .$type<Array<'USD' | 'KHR'>>()
      .notNull()
      .default(['USD', 'KHR']),
    defaultLocale: text('default_locale').notNull().default('en'),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    opsSignoffStatus: text('ops_signoff_status').notNull().default('staging'),
    opsSignedOffAt: timestamp('ops_signed_off_at', { withTimezone: true }),
    opsSignedOffBy: text('ops_signed_off_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('merchants_slug_uq').on(t.slug)]
).enableRLS();
