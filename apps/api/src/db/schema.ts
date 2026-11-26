import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar
} from 'drizzle-orm/pg-core';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import type {
  AllergenClaimStatus,
  AllergenTag,
  CheckoutPricingBreakdownDto,
  CodStatus,
  DeliveryAddressSnapshotDto,
  DeliveryAssignmentStatus,
  DietaryTag,
  FulfillmentMode,
  RecipeRuleType,
  RecipeUnit
} from '@coffee/shared';

export { KAMPOT_MERCHANT_ID, KAMPOT_MERCHANT_SLUG, merchants } from './merchantsSchema.js';

export const orderNumberSeq = pgSequence('order_number_seq', {
  startWith: 1001,
  increment: 1
});

export const storeSettingsIdSeq = pgSequence('store_settings_id_seq', {
  startWith: 2,
  increment: 1
});

export const storeSettings = pgTable(
  'store_settings',
  {
    id: integer('id').primaryKey().default(sql`nextval('store_settings_id_seq')`),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    storeName: text('store_name').notNull(),
    tagline: text('tagline').notNull(),
    pickupAddress: text('pickup_address').notNull(),
    pickupInstructions: text('pickup_instructions').notNull(),
    operatingHoursText: text('operating_hours_text').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('USD'),
    checkoutCurrencies: jsonb('checkout_currencies')
      .$type<Array<'USD' | 'KHR'>>()
      .notNull()
      .default(['USD', 'KHR']),
    defaultLocale: text('default_locale').notNull().default('en'),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('store_settings_merchant_uq').on(t.merchantId)]
).enableRLS();

export const pickupLocations = pgTable(
  'pickup_locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    district: text('district').notNull(),
    address: text('address').notNull(),
    pickupInstructions: text('pickup_instructions').notNull(),
    operatingHoursText: text('operating_hours_text').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    isOpen: boolean('is_open').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('pickup_locations_merchant_slug_uq').on(t.merchantId, t.slug),
    index('pickup_locations_merchant_idx').on(t.merchantId),
    index('pickup_locations_sort_idx').on(t.sortOrder)
  ]
).enableRLS();

export const promoBanners = pgTable(
  'promo_banners',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    imagePath: text('image_path'),
    alt: text('alt').notNull(),
    subtitle: text('subtitle'),
    ctaLabel: text('cta_label').notNull(),
    ctaAriaLabel: text('cta_aria_label').notNull(),
    theme: text('theme').notNull().default('espresso'),
    actionType: text('action_type').notNull().default('category'),
    actionTarget: text('action_target').notNull().default('all'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('promo_banners_merchant_slug_uq').on(t.merchantId, t.slug),
    index('promo_banners_sort_idx').on(t.sortOrder),
    index('promo_banners_merchant_image_path_idx')
      .on(t.merchantId, t.imagePath)
      .where(sql`${t.imagePath} IS NOT NULL AND octet_length(${t.imagePath}) <= 2048`),
    check('promo_banners_theme_check', sql`${t.theme} IN ('espresso', 'cream')`),
    check('promo_banners_action_type_check', sql`${t.actionType} IN ('category', 'link')`)
  ]
).enableRLS();

export const authUsers = pgTable(
  'auth_users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    phone: text('phone'),
    role: text('role').notNull().default('customer'),
    banned: boolean('banned').notNull().default(false),
    banReason: text('ban_reason'),
    banExpires: timestamp('ban_expires', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('auth_users_email_uq').on(t.email),
    index('auth_users_role_idx').on(t.role)
  ]
).enableRLS();

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    impersonatedBy: text('impersonated_by'),
    mfaVerifiedAt: timestamp('mfa_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('auth_sessions_token_uq').on(t.token),
    index('auth_sessions_user_idx').on(t.userId),
    index('auth_sessions_expires_at_idx').on(t.expiresAt)
  ]
).enableRLS();

export const authAccounts = pgTable(
  'auth_accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('auth_accounts_user_idx').on(t.userId),
    uniqueIndex('auth_accounts_provider_account_uq').on(t.providerId, t.accountId)
  ]
).enableRLS();

export const authVerifications = pgTable(
  'auth_verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('auth_verifications_identifier_idx').on(t.identifier),
    index('auth_verifications_expires_at_idx').on(t.expiresAt)
  ]
).enableRLS();

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    betterAuthUserId: text('better_auth_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    displayName: text('display_name').notNull(),
    phone: text('phone'),
    avatarUrl: text('avatar_url'),
    isGuest: boolean('is_guest').notNull().default(false),
    preferredLocale: text('preferred_locale').notNull().default('en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('customers_better_auth_user_uq').on(t.betterAuthUserId)]
).enableRLS();

export const accountLinkTokens = pgTable(
  'account_link_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    codeHash: text('code_hash').notNull(),
    initiatorCustomerId: uuid('initiator_customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    initiatorPlatform: text('initiator_platform').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('account_link_tokens_code_hash_uq').on(t.codeHash),
    index('account_link_tokens_customer_idx').on(t.initiatorCustomerId),
    index('account_link_tokens_expires_at_idx').on(t.expiresAt),
    check('account_link_tokens_platform_check', sql`${t.initiatorPlatform} IN ('web', 'telegram')`)
  ]
).enableRLS();

export const telegramLoginTokens = pgTable(
  'telegram_login_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('telegram_login_tokens_token_hash_uq').on(t.tokenHash),
    index('telegram_login_tokens_customer_idx').on(t.customerId),
    index('telegram_login_tokens_expires_at_idx').on(t.expiresAt)
  ]
).enableRLS();

export const authIdentities = pgTable(
  'auth_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerUserId: text('provider_user_id').notNull(),
    passwordHash: text('password_hash'),
    telegramUsername: text('telegram_username'),
    allowsWriteToPm: boolean('allows_write_to_pm').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('auth_identities_provider_uid_uq').on(t.provider, t.providerUserId),
    index('auth_identities_customer_idx').on(t.customerId),
    check('auth_identities_provider_check', sql`${t.provider} IN ('email_password', 'telegram')`)
  ]
).enableRLS();

export const staffUsers = pgTable(
  'staff_users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').notNull(),
    passwordHash: text('password_hash').notNull(),
    avatarUrl: text('avatar_url'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_users_email_uq').on(t.email),
    check('staff_users_role_check', sql`${t.role} IN ('staff', 'admin')`)
  ]
).enableRLS();

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    staffUserId: uuid('staff_user_id').references(() => staffUsers.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    index('sessions_expires_at_idx').on(t.expiresAt),
    index('sessions_customer_idx').on(t.customerId),
    index('sessions_staff_user_idx').on(t.staffUserId),
    check('sessions_platform_check', sql`${t.platform} IN ('web', 'telegram', 'staff_web')`),
    check(
      'sessions_actor_xor_check',
      sql`((${t.customerId} IS NOT NULL AND ${t.staffUserId} IS NULL) OR (${t.customerId} IS NULL AND ${t.staffUserId} IS NOT NULL))`
    )
  ]
).enableRLS();

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('categories_merchant_slug_uq').on(t.merchantId, t.slug)]
).enableRLS();

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    imagePath: text('image_path'),
    basePriceCents: integer('base_price_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    temperatureMode: text('temperature_mode').notNull(),
    isAvailable: boolean('is_available').notNull().default(true),
    isArchived: boolean('is_archived').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    allergensJson: jsonb('allergens_json').$type<AllergenTag[]>().notNull().default([]),
    dietaryTagsJson: jsonb('dietary_tags_json').$type<DietaryTag[]>().notNull().default([]),
    allergenClaimStatus: text('allergen_claim_status')
      .$type<AllergenClaimStatus>()
      .notNull()
      .default('unreviewed'),
    requiredEquipmentCodesJson: jsonb('required_equipment_codes_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    taxCategoryCode: text('tax_category_code'),
    availableFromTime: text('available_from_time'),
    availableUntilTime: text('available_until_time'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('products_merchant_slug_uq').on(t.merchantId, t.slug),
    index('products_merchant_idx').on(t.merchantId),
    index('products_category_sort_idx').on(t.categoryId, t.sortOrder),
    index('products_merchant_image_path_idx')
      .on(t.merchantId, t.imagePath)
      .where(sql`${t.imagePath} IS NOT NULL AND octet_length(${t.imagePath}) <= 2048`),
    check('products_price_non_neg_check', sql`${t.basePriceCents} >= 0`),
    check(
      'products_temperature_mode_check',
      sql`${t.temperatureMode} IN ('hot_only', 'iced_only', 'hot_and_iced')`
    )
  ]
).enableRLS();

export const optionGroups = pgTable(
  'option_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    selectionType: text('selection_type').notNull(),
    isRequired: boolean('is_required').notNull().default(true),
    onlyWhenIced: boolean('only_when_iced').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>()
  },
  (t) => [
    uniqueIndex('option_groups_merchant_code_uq').on(t.merchantId, t.code),
    check('option_groups_selection_type_check', sql`${t.selectionType} IN ('single', 'multi')`)
  ]
).enableRLS();

export const optionValues = pgTable(
  'option_values',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    optionGroupId: uuid('option_group_id')
      .notNull()
      .references(() => optionGroups.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    label: text('label').notNull(),
    priceDeltaCents: integer('price_delta_cents').notNull().default(0),
    onlyWhenIced: boolean('only_when_iced').notNull().default(false),
    isAvailable: boolean('is_available').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    maxQuantity: integer('max_quantity').notNull().default(1),
    allergensJson: jsonb('allergens_json').$type<AllergenTag[]>().notNull().default([]),
    dietaryTagsJson: jsonb('dietary_tags_json').$type<DietaryTag[]>().notNull().default([]),
    allergenClaimStatus: text('allergen_claim_status')
      .$type<AllergenClaimStatus>()
      .notNull()
      .default('unreviewed'),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>()
  },
  (t) => [
    uniqueIndex('option_values_group_code_uq').on(t.optionGroupId, t.code),
    check('option_values_price_non_neg_check', sql`${t.priceDeltaCents} >= 0`)
  ]
).enableRLS();

export const productRecipeItems = pgTable(
  'product_recipe_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    optionValueId: uuid('option_value_id').references(() => optionValues.id, {
      onDelete: 'cascade'
    }),
    ingredientCode: text('ingredient_code').notNull(),
    ingredientName: text('ingredient_name').notNull(),
    unit: text('unit').$type<RecipeUnit>().notNull(),
    quantityPerUnit: doublePrecision('quantity_per_unit').notNull(),
    ruleType: text('rule_type').$type<RecipeRuleType>().notNull().default('add'),
    ingredientSlot: text('ingredient_slot'),
    scaleFactor: doublePrecision('scale_factor'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('product_recipe_items_product_idx').on(t.productId, t.sortOrder),
    index('product_recipe_items_merchant_idx').on(t.merchantId),
    index('product_recipe_items_option_value_idx').on(t.optionValueId),
    check('product_recipe_items_qty_non_neg_check', sql`${t.quantityPerUnit} >= 0`),
    check(
      'product_recipe_items_rule_type_check',
      sql`${t.ruleType} IN ('add', 'replace', 'scale_group', 'omit')`
    )
  ]
).enableRLS();

export const productOptionGroups = pgTable(
  'product_option_groups',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    optionGroupId: uuid('option_group_id')
      .notNull()
      .references(() => optionGroups.id, { onDelete: 'cascade' }),
    isRequired: boolean('is_required').notNull().default(true),
    defaultOptionValueId: uuid('default_option_value_id').references(() => optionValues.id, {
      onDelete: 'set null'
    }),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.optionGroupId] }),
    index('product_option_groups_option_group_idx').on(t.optionGroupId),
    index('product_option_groups_default_value_idx').on(t.defaultOptionValueId)
  ]
).enableRLS();

export const carts = pgTable(
  'carts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('carts_merchant_customer_uq').on(t.merchantId, t.customerId)]
).enableRLS();

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    specialInstructions: varchar('special_instructions', { length: 200 }),
    bundleId: uuid('bundle_id'),
    bundleInstanceKey: text('bundle_instance_key'),
    bundleNameSnapshot: text('bundle_name_snapshot'),
    bundleSlotNameSnapshot: text('bundle_slot_name_snapshot'),
    allocatedUnitPriceCents: integer('allocated_unit_price_cents'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('cart_items_cart_idx').on(t.cartId),
    index('cart_items_product_idx').on(t.productId),
    check('cart_items_quantity_check', sql`${t.quantity} BETWEEN 1 AND 20`)
  ]
).enableRLS();

export const cartItemOptions = pgTable(
  'cart_item_options',
  {
    cartItemId: uuid('cart_item_id')
      .notNull()
      .references(() => cartItems.id, { onDelete: 'cascade' }),
    optionValueId: uuid('option_value_id')
      .notNull()
      .references(() => optionValues.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1)
  },
  (t) => [
    primaryKey({ columns: [t.cartItemId, t.optionValueId] }),
    index('cart_item_options_option_value_idx').on(t.optionValueId)
  ]
).enableRLS();

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderNumber: text('order_number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    sourcePlatform: text('source_platform').notNull(),
    pickupName: text('pickup_name').notNull(),
    contactPhone: text('contact_phone'),
    pickupLocationId: uuid('pickup_location_id').references(() => pickupLocations.id, {
      onDelete: 'set null'
    }),
    pickupLocationNameSnapshot: text('pickup_location_name_snapshot'),
    pickupLocationAddressSnapshot: text('pickup_location_address_snapshot'),
    telegramChatId: text('telegram_chat_id'),
    telegramMessageId: integer('telegram_message_id'),
    telegramReceiptSequence: integer('telegram_receipt_sequence').notNull().default(0),
    telegramReceiptLockToken: text('telegram_receipt_lock_token'),
    telegramReceiptLockExpiresAt: timestamp('telegram_receipt_lock_expires_at', { withTimezone: true }),
    telegramReceiptAmbiguousAt: timestamp('telegram_receipt_ambiguous_at', { withTimezone: true }),
    status: text('status').notNull(),
    cancelReason: text('cancel_reason'),
    subtotalCents: integer('subtotal_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    paymentClassification: text('payment_classification').notNull().default('real_external'),
    verificationStatus: text('verification_status').notNull().default('unverified'),
    providerEvidenceStatus: text('provider_evidence_status').notNull().default('none'),
    providerEvidenceAt: timestamp('provider_evidence_at', { withTimezone: true }),
    verifiedByUserId: text('verified_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    checkoutCurrency: char('checkout_currency', { length: 3 }).notNull().default('USD'),
    checkoutTotalMinor: integer('checkout_total_minor').notNull().default(0),
    exchangeRateKhrPerUsd: integer('exchange_rate_khr_per_usd'),
    discountCents: integer('discount_cents').notNull().default(0),
    serviceChargeCents: integer('service_charge_cents').notNull().default(0),
    exclusiveTaxCents: integer('exclusive_tax_cents').notNull().default(0),
    inclusiveTaxCents: integer('inclusive_tax_cents').notNull().default(0),
    tipCents: integer('tip_cents').notNull().default(0),
    passCoveredCents: integer('pass_covered_cents').notNull().default(0),
    loyaltyDiscountCents: integer('loyalty_discount_cents').notNull().default(0),
    pricingBreakdownJson: jsonb('pricing_breakdown_json').$type<CheckoutPricingBreakdownDto | null>(),
    isGuestOrder: boolean('is_guest_order').notNull().default(false),
    acceptanceStatus: text('acceptance_status').notNull().default('accepted'),
    preparationStatus: text('preparation_status').notNull().default('queued'),
    handoffStatus: text('handoff_status').notNull().default('not_ready'),
    exceptionStatus: text('exception_status').notNull().default('none'),
    priorityLevel: text('priority_level').notNull().default('standard'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedByUserId: text('accepted_by_user_id'),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    handoffCompletedAt: timestamp('handoff_completed_at', { withTimezone: true }),
    handoffVerifiedByUserId: text('handoff_verified_by_user_id'),
    pickupDeadlineAt: timestamp('pickup_deadline_at', { withTimezone: true }),
    noShowAt: timestamp('no_show_at', { withTimezone: true }),
    unpaidExpiresAt: timestamp('unpaid_expires_at', { withTimezone: true }),
    posRegisterSessionId: uuid('pos_register_session_id'),
    packagingCompletedAt: timestamp('packaging_completed_at', { withTimezone: true }),
    fulfillmentMode: text('fulfillment_mode').$type<FulfillmentMode>().notNull().default('pickup'),
    deliveryFeeCents: integer('delivery_fee_cents').notNull().default(0),
    deliveryDistanceKm: doublePrecision('delivery_distance_km'),
    deliveryZoneId: uuid('delivery_zone_id'),
    deliveryZoneNameSnapshot: text('delivery_zone_name_snapshot'),
    deliveryAddressSnapshotJson: jsonb('delivery_address_snapshot_json').$type<DeliveryAddressSnapshotDto | null>(),
    deliveryStatus: text('delivery_status').$type<DeliveryAssignmentStatus | null>(),
    isCod: boolean('is_cod').notNull().default(false),
    codAmountCents: integer('cod_amount_cents').notNull().default(0),
    codStatus: text('cod_status').$type<CodStatus>().notNull().default('not_applicable'),
    codCollectedAt: timestamp('cod_collected_at', { withTimezone: true }),
    codCollectedByMembershipId: uuid('cod_collected_by_membership_id'),
    codCollectedAmountCents: integer('cod_collected_amount_cents'),
    codSettledAt: timestamp('cod_settled_at', { withTimezone: true }),
    codSettledByUserId: text('cod_settled_by_user_id'),
    codRegisterSessionId: uuid('cod_register_session_id'),
    codNotes: text('cod_notes'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('orders_merchant_order_number_uq').on(t.merchantId, t.orderNumber),
    index('orders_merchant_created_idx').on(t.merchantId, t.createdAt),
    index('orders_merchant_status_idx').on(t.merchantId, t.status, t.createdAt),
    index('orders_merchant_fulfillment_created_idx').on(t.merchantId, t.fulfillmentMode, t.createdAt),
    index('orders_status_created_idx').on(t.status, t.createdAt),
    index('orders_customer_created_idx').on(t.customerId, t.createdAt),
    index('orders_pickup_location_idx').on(t.pickupLocationId),
    check('orders_source_platform_check', sql`${t.sourcePlatform} IN ('web', 'telegram', 'pos')`),
    check('orders_fulfillment_mode_check', sql`${t.fulfillmentMode} IN ('pickup', 'delivery')`),
    check('orders_delivery_fee_non_neg_check', sql`${t.deliveryFeeCents} >= 0`),
    check(
      'orders_status_check',
      sql`${t.status} IN ('pending_payment', 'paid', 'preparing', 'ready_for_pickup', 'completed', 'canceled')`
    ),
    check('orders_subtotal_non_neg_check', sql`${t.subtotalCents} >= 0`),
    check('orders_total_non_neg_check', sql`${t.totalCents} >= 0`)
  ]
).enableRLS();

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    basePriceCentsSnapshot: integer('base_price_cents_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    unitTotalCentsSnapshot: integer('unit_total_cents_snapshot').notNull(),
    lineTotalCentsSnapshot: integer('line_total_cents_snapshot').notNull(),
    specialInstructions: varchar('special_instructions', { length: 200 }),
    bundleId: uuid('bundle_id'),
    bundleInstanceKey: text('bundle_instance_key'),
    bundleNameSnapshot: text('bundle_name_snapshot'),
    bundleSlotNameSnapshot: text('bundle_slot_name_snapshot'),
    allocatedDiscountCentsSnapshot: integer('allocated_discount_cents_snapshot').notNull().default(0)
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    index('order_items_product_idx').on(t.productId),
    check('order_items_qty_pos_check', sql`${t.quantity} > 0`),
    check('order_items_base_non_neg_check', sql`${t.basePriceCentsSnapshot} >= 0`),
    check('order_items_unit_non_neg_check', sql`${t.unitTotalCentsSnapshot} >= 0`),
    check('order_items_line_non_neg_check', sql`${t.lineTotalCentsSnapshot} >= 0`)
  ]
).enableRLS();

export const orderItemOptions = pgTable(
  'order_item_options',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),
    optionValueId: uuid('option_value_id').references(() => optionValues.id, {
      onDelete: 'set null'
    }),
    optionCodeSnapshot: text('option_code_snapshot'),
    groupNameSnapshot: text('group_name_snapshot').notNull(),
    optionLabelSnapshot: text('option_label_snapshot').notNull(),
    priceDeltaCentsSnapshot: integer('price_delta_cents_snapshot').notNull(),
    quantity: integer('quantity').notNull().default(1)
  },
  (t) => [
    index('order_item_options_item_idx').on(t.orderItemId),
    check('order_item_options_delta_non_neg_check', sql`${t.priceDeltaCentsSnapshot} >= 0`)
  ]
).enableRLS();

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull().default('stripe'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    cutluyPaymentId: text('cutluy_payment_id'),
    checkoutUrl: text('checkout_url'),
    qrString: text('qr_string'),
    idempotencyKey: text('idempotency_key').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    status: text('status').notNull(),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    paymentClassification: text('payment_classification').notNull().default('real_external'),
    verificationStatus: text('verification_status').notNull().default('unverified'),
    providerEvidenceStatus: text('provider_evidence_status').notNull().default('none'),
    providerEvidenceAt: timestamp('provider_evidence_at', { withTimezone: true }),
    verifiedByUserId: text('verified_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    externalReference: text('external_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('payments_stripe_pi_uq').on(t.stripePaymentIntentId),
    uniqueIndex('payments_cutluy_id_uq').on(t.cutluyPaymentId),
    uniqueIndex('payments_idempotency_key_uq').on(t.idempotencyKey),
    index('payments_order_created_idx').on(t.orderId, t.createdAt),
    check('payments_amount_pos_check', sql`${t.amountCents} > 0`),
    check('payments_provider_check', sql`${t.provider} IN ('stripe', 'cutluy', 'cash', 'external_khqr', 'cod')`),
    check(
      'payments_status_check',
      sql`${t.status} IN ('created', 'requires_action', 'processing', 'scanned', 'succeeded', 'failed', 'expired', 'canceled')`
    )
  ]
).enableRLS();

export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  stripeEventId: text('stripe_event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow()
}).enableRLS();

export const cutluyWebhookEvents = pgTable(
  'cutluy_webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cutluyPaymentId: text('cutluy_payment_id').notNull(),
    eventType: text('event_type').notNull(),
    eventId: text('event_id'),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('cutluy_webhook_events_payment_event_uq').on(t.cutluyPaymentId, t.eventType)
  ]
).enableRLS();

export const orderStatusEvents = pgTable(
  'order_status_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('order_status_events_order_created_idx').on(t.orderId, t.createdAt),
    check(
      'order_status_events_actor_type_check',
      sql`${t.actorType} IN ('customer', 'staff', 'stripe_webhook', 'cutluy_webhook', 'system')`
    )
  ]
).enableRLS();

export const checkoutPaymentSessions = pgTable(
  'checkout_payment_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    sourcePlatform: text('source_platform').notNull(),
    provider: text('provider').notNull(),
    status: text('status').notNull().default('created'),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    stripeSessionId: text('stripe_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    cutluyPaymentId: text('cutluy_payment_id'),
    clientSecret: text('client_secret'),
    checkoutUrl: text('checkout_url'),
    qrString: text('qr_string'),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown>>().notNull(),
    lastErrorCode: text('last_error_code'),
    lastErrorMessage: text('last_error_message'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('checkout_payment_sessions_stripe_session_uq').on(t.stripeSessionId),
    uniqueIndex('checkout_payment_sessions_stripe_pi_uq').on(t.stripePaymentIntentId),
    uniqueIndex('checkout_payment_sessions_cutluy_id_uq').on(t.cutluyPaymentId),
    index('checkout_payment_sessions_customer_created_idx').on(t.customerId, t.createdAt),
    check('checkout_payment_sessions_provider_check', sql`${t.provider} IN ('stripe', 'cutluy')`),
    check(
      'checkout_payment_sessions_status_check',
      sql`${t.status} IN ('created', 'requires_action', 'scanned', 'succeeded', 'completed', 'expired', 'failed', 'canceled')`
    ),
    check('checkout_payment_sessions_amount_pos_check', sql`${t.amountCents} > 0`)
  ]
).enableRLS();
