import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar
} from 'drizzle-orm/pg-core';
import type {
  CmsPublishStatus,
  DiscountScopeType,
  DiscountType,
  MediaFolder,
  StorefrontSectionDto,
  StorefrontSeoMetaDto,
  TaxTreatment
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { customers, orders, pickupLocations, products } from './schema.js';

export const scheduledPriceChanges = pgTable(
  'scheduled_price_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    priceCents: integer('price_cents').notNull(),
    label: text('label').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('scheduled_price_changes_lookup_idx').on(
      t.merchantId,
      t.productId,
      t.isActive,
      t.startsAt,
      t.endsAt
    ),
    check('scheduled_price_changes_price_non_neg_check', sql`${t.priceCents} >= 0`)
  ]
).enableRLS();

export const taxCategories = pgTable(
  'tax_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    rateBps: integer('rate_bps').notNull().default(0),
    treatment: text('treatment').$type<TaxTreatment>().notNull().default('exclusive'),
    isSyntheticStaging: boolean('is_synthetic_staging').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('tax_categories_merchant_code_uq').on(t.merchantId, t.code),
    check('tax_categories_rate_bps_check', sql`${t.rateBps} BETWEEN 0 AND 5000`),
    check('tax_categories_treatment_check', sql`${t.treatment} IN ('inclusive', 'exclusive')`)
  ]
).enableRLS();

export const merchantPricingPolicies = pgTable(
  'merchant_pricing_policies',
  {
    merchantId: uuid('merchant_id')
      .primaryKey()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    defaultTaxCategoryCode: text('default_tax_category_code'),
    serviceChargeBps: integer('service_charge_bps').notNull().default(0),
    serviceChargeLabel: text('service_charge_label').notNull().default('Service Charge'),
    allowTips: boolean('allow_tips').notNull().default(true),
    maxDiscountBpsWithoutApproval: integer('max_discount_bps_without_approval')
      .notNull()
      .default(1000),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check('merchant_pricing_policies_sc_check', sql`${t.serviceChargeBps} BETWEEN 0 AND 3000`),
    check(
      'merchant_pricing_policies_disc_check',
      sql`${t.maxDiscountBpsWithoutApproval} BETWEEN 0 AND 10000`
    )
  ]
).enableRLS();

export const pricingAdjustmentApprovals = pgTable(
  'pricing_adjustment_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    discountCents: integer('discount_cents').notNull(),
    reason: text('reason').notNull(),
    approvedByUserId: text('approved_by_user_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedOrderId: uuid('consumed_order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('pricing_adjustment_approvals_merchant_code_uq').on(t.merchantId, t.code),
    check('pricing_adjustment_approvals_pos_check', sql`${t.discountCents} > 0`)
  ]
).enableRLS();

export const productBundles = pgTable(
  'product_bundles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    imagePath: text('image_path'),
    bundleType: text('bundle_type').notNull().default('configurable'),
    bundlePriceCents: integer('bundle_price_cents').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    availableFromTime: text('available_from_time'),
    availableUntilTime: text('available_until_time'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('product_bundles_merchant_slug_uq').on(t.merchantId, t.slug),
    check('product_bundles_type_check', sql`${t.bundleType} IN ('fixed', 'configurable')`),
    check('product_bundles_price_non_neg_check', sql`${t.bundlePriceCents} >= 0`)
  ]
).enableRLS();

export const productBundleSlots = pgTable(
  'product_bundle_slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    bundleId: uuid('bundle_id')
      .notNull()
      .references(() => productBundles.id, { onDelete: 'cascade' }),
    slotCode: text('slot_code').notNull(),
    slotName: text('slot_name').notNull(),
    minSelect: integer('min_select').notNull().default(1),
    maxSelect: integer('max_select').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [index('product_bundle_slots_bundle_idx').on(t.bundleId, t.sortOrder)]
).enableRLS();

export const productBundleSlotItems = pgTable(
  'product_bundle_slot_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => productBundleSlots.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    isDefault: boolean('is_default').notNull().default(false),
    surchargeCents: integer('surcharge_cents').notNull().default(0),
    allowModifiers: boolean('allow_modifiers').notNull().default(true),
    defaultOptionValueIdsJson: jsonb('default_option_value_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    unlockedOptionGroupIdsJson: jsonb('unlocked_option_group_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [
    index('product_bundle_slot_items_slot_idx').on(t.slotId, t.sortOrder),
    check('product_bundle_slot_items_surcharge_check', sql`${t.surchargeCents} >= 0`)
  ]
).enableRLS();

export const productAvailabilityRestrictions = pgTable(
  'product_availability_restrictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    reasonCode: text('reason_code').notNull().default('manual_sold_out'),
    note: text('note'),
    untilAt: timestamp('until_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    createdByUserId: text('created_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('product_avail_restrictions_lookup_idx').on(
      t.merchantId,
      t.productId,
      t.branchId,
      t.isActive
    )
  ]
).enableRLS();

export const branchEquipmentStatus = pgTable(
  'branch_equipment_status',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    equipmentCode: text('equipment_code').notNull(),
    equipmentName: text('equipment_name').notNull(),
    isOperational: boolean('is_operational').notNull().default(true),
    operationalStatus: text('operational_status').notNull().default('operational'),
    readinessSource: text('readiness_source').notNull().default('manual_override'),
    manualOverrideActive: boolean('manual_override_active').notNull().default(false),
    manualOverrideOperational: boolean('manual_override_operational'),
    manualOverrideReason: text('manual_override_reason'),
    manualOverrideByUserId: text('manual_override_by_user_id'),
    manualOverrideAt: timestamp('manual_override_at', { withTimezone: true }),
    assetTag: text('asset_tag'),
    serialNumber: text('serial_number'),
    modelName: text('model_name'),
    maintenanceRestrictionActive: boolean('maintenance_restriction_active').notNull().default(false),
    maintenanceRestrictionReason: text('maintenance_restriction_reason'),
    activeMaintenanceTicketId: uuid('active_maintenance_ticket_id'),
    maintenanceRestrictedByUserId: text('maintenance_restricted_by_user_id'),
    maintenanceRestrictedAt: timestamp('maintenance_restricted_at', { withTimezone: true }),
    lastTelemetryStatus: text('last_telemetry_status'),
    lastTelemetryAt: timestamp('last_telemetry_at', { withTimezone: true }),
    lastTelemetryEventId: text('last_telemetry_event_id'),
    lastSequenceNum: integer('last_sequence_num').notNull().default(0),
    staleAfterSeconds: integer('stale_after_seconds').notNull().default(300),
    telemetryMetadataJson: jsonb('telemetry_metadata_json').$type<Record<string, unknown> | null>(),
    note: text('note'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('branch_equipment_status_branch_code_uq').on(t.branchId, t.equipmentCode)]
).enableRLS();

export const branchIngredientStocks = pgTable(
  'branch_ingredient_stocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    ingredientCode: text('ingredient_code').notNull(),
    ingredientName: text('ingredient_name').notNull(),
    unit: text('unit').notNull().default('g'),
    onHandQuantity: doublePrecision('on_hand_quantity').notNull().default(0),
    reservedQuantity: doublePrecision('reserved_quantity').notNull().default(0),
    isTrackingEnabled: boolean('is_tracking_enabled').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('branch_ingredient_stocks_branch_code_uq').on(t.branchId, t.ingredientCode)]
).enableRLS();

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    folder: text('folder').$type<MediaFolder>().notNull().default('drinks'),
    title: text('title').notNull(),
    altText: text('alt_text').notNull(),
    altTextKh: text('alt_text_kh'),
    tagsJson: jsonb('tags_json').$type<string[]>().notNull().default([]),
    originalUrl: text('original_url').notNull(),
    variantsJson: jsonb('variants_json')
      .$type<{ thumb?: string; medium?: string; large?: string }>()
      .notNull()
      .default({}),
    mimeType: text('mime_type').notNull().default('image/webp'),
    width: integer('width'),
    height: integer('height'),
    byteSize: integer('byte_size'),
    isArchived: boolean('is_archived').notNull().default(false),
    uploadedByUserId: text('uploaded_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('media_assets_merchant_folder_idx').on(t.merchantId, t.folder, t.createdAt)]
).enableRLS();

export const storefrontCollections = pgTable(
  'storefront_collections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle'),
    description: text('description'),
    heroMediaAssetId: uuid('hero_media_asset_id').references(() => mediaAssets.id, {
      onDelete: 'set null'
    }),
    heroImagePath: text('hero_image_path'),
    productIdsJson: jsonb('product_ids_json').$type<string[]>().notNull().default([]),
    status: text('status').$type<CmsPublishStatus>().notNull().default('published'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    seoMetaJson: jsonb('seo_meta_json').$type<StorefrontSeoMetaDto | null>(),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('storefront_collections_merchant_slug_uq').on(t.merchantId, t.slug),
    check('storefront_collections_status_check', sql`${t.status} IN ('draft', 'scheduled', 'published')`)
  ]
).enableRLS();

export const storefrontPages = pgTable(
  'storefront_pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    sectionsJson: jsonb('sections_json').$type<StorefrontSectionDto[]>().notNull().default([]),
    status: text('status').$type<CmsPublishStatus>().notNull().default('published'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    seoMetaJson: jsonb('seo_meta_json').$type<StorefrontSeoMetaDto | null>(),
    translationsJson: jsonb('translations_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('storefront_pages_merchant_slug_uq').on(t.merchantId, t.slug),
    check('storefront_pages_status_check', sql`${t.status} IN ('draft', 'scheduled', 'published')`)
  ]
).enableRLS();

export const storefrontRedirects = pgTable(
  'storefront_redirects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    fromPath: text('from_path').notNull(),
    toPath: text('to_path').notNull(),
    statusCode: integer('status_code').notNull().default(301),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('storefront_redirects_merchant_from_uq').on(t.merchantId, t.fromPath),
    check('storefront_redirects_code_check', sql`${t.statusCode} IN (301, 302)`)
  ]
).enableRLS();

export const merchantCustomDomains = pgTable(
  'merchant_custom_domains',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    hostname: text('hostname').notNull(),
    verificationToken: text('verification_token').notNull(),
    verificationStatus: text('verification_status').notNull().default('pending_dns'),
    httpsStatus: text('https_status').notNull().default('pending'),
    isPrimary: boolean('is_primary').notNull().default(false),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('merchant_custom_domains_hostname_uq').on(t.hostname),
    check(
      'merchant_custom_domains_verif_check',
      sql`${t.verificationStatus} IN ('pending_dns', 'verified', 'failed')`
    ),
    check('merchant_custom_domains_https_check', sql`${t.httpsStatus} IN ('pending', 'provisioned')`)
  ]
).enableRLS();

export const customerFavorites = pgTable(
  'customer_favorites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    selectedOptionsJson: jsonb('selected_options_json')
      .$type<Array<{ optionValueId: string; quantity: number }>>()
      .notNull()
      .default([]),
    specialInstructions: varchar('special_instructions', { length: 200 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('customer_favorites_mc_idx').on(t.merchantId, t.customerId, t.createdAt)]
).enableRLS();

export const menuDiscounts = pgTable(
  'menu_discounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code'),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    discountType: text('discount_type').$type<DiscountType>().notNull(),
    scopeType: text('scope_type').$type<DiscountScopeType>().notNull(),
    targetCategoryIdsJson: jsonb('target_category_ids_json').$type<string[]>().notNull().default([]),
    targetProductIdsJson: jsonb('target_product_ids_json').$type<string[]>().notNull().default([]),
    branchIdsJson: jsonb('branch_ids_json').$type<string[] | null>(),
    valueBps: integer('value_bps').notNull().default(0),
    valueCents: integer('value_cents').notNull().default(0),
    buyQuantity: integer('buy_quantity'),
    getQuantity: integer('get_quantity'),
    getDiscountBps: integer('get_discount_bps'),
    minOrderCents: integer('min_order_cents').notNull().default(0),
    maxDiscountCents: integer('max_discount_cents'),
    priority: integer('priority').notNull().default(100),
    isStackable: boolean('is_stackable').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    daysOfWeekJson: jsonb('days_of_week_json').$type<number[] | null>(),
    dailyStartTime: text('daily_start_time'),
    dailyEndTime: text('daily_end_time'),
    maxRedemptions: integer('max_redemptions'),
    maxPerCustomer: integer('max_per_customer'),
    redemptionCount: integer('redemption_count').notNull().default(0),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('menu_discounts_merchant_active_idx').on(t.merchantId, t.isActive, t.priority),
    check('menu_discounts_type_check', sql`${t.discountType} IN ('percentage', 'fixed_amount', 'buy_x_get_y')`),
    check('menu_discounts_scope_check', sql`${t.scopeType} IN ('all_menu', 'category', 'product_batch', 'order_subtotal')`)
  ]
).enableRLS();

export const menuDiscountRedemptions = pgTable(
  'menu_discount_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    discountId: uuid('discount_id')
      .notNull()
      .references(() => menuDiscounts.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    discountCents: integer('discount_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('menu_discount_redemptions_order_discount_uq').on(t.orderId, t.discountId),
    index('menu_discount_redemptions_customer_idx').on(t.discountId, t.customerId)
  ]
).enableRLS();
