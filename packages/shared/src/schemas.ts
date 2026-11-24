import { z } from 'zod';
import {
  ADMIN_CUSTOMER_PLATFORM_FILTERS,
  ALLERGEN_TAGS,
  ALREADY_REDEEMED_PASS_REFUND_POLICIES,
  BRANCH_DISRUPTION_MODES,
  BRANCH_SCOPE_MODES,
  DIETARY_TAGS,
  DOMAIN1_PERMISSIONS,
  EQUIPMENT_OPERATIONAL_STATUSES,
  EQUIPMENT_SIMULATION_SCENARIOS,
  INVENTORY_ITEM_TYPES,
  INVENTORY_LOT_STATUSES,
  INVENTORY_VALUATION_METHODS,
  INVENTORY_WASTE_REASONS,
  KDS_STATION_CODES,
  KDS_TICKET_STATUSES,
  LOYALTY_EARN_MILESTONES,
  MANUAL_PAYMENT_METHODS,
  MARKETING_CONSENT_STATUSES,
  MERCHANT_STATUSES,
  OPTION_SELECTION_TYPES,
  ORDER_PRIORITY_LEVELS,
  ORDER_REFUND_METHODS,
  ORDER_STATUSES,
  PACKAGING_ITEM_STATUSES,
  PASS_FINALIZE_MILESTONES,
  PASS_NOSHOW_POLICIES,
  PASS_PLAN_TYPES,
  PURCHASE_RECEIPT_QUALITY_STATUSES,
  RECIPE_UNITS,
  STAMP_REWARD_TYPES,
  SAAS_SUBSCRIPTION_STATUSES,
  STAFF_ROLES,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LOCALES,
  TEMPERATURE_MODES
} from './enums.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength
} from './passwordPolicy.js';

export const translationsJsonSchema = z.record(z.unknown()).nullable().optional();

export const phoneSchema = z
  .string()
  .trim()
  .min(6, 'Enter a valid phone number (at least 6 digits).')
  .max(32, 'Phone number must be 32 characters or fewer.')
  .regex(/^[+\d][\d\s()-]{5,31}$/, 'Enter a valid phone number (e.g. +855 12 345 678).');

export const webRegisterSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(80),
  phone: phoneSchema.optional()
});

export const webLoginSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(128)
});

export const telegramVerifySchema = z.object({
  initData: z.string().trim().min(1)
});

export const staffLoginSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(128)
});

export const addCartItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  optionValueIds: z.array(z.string().uuid()).max(30).default([]),
  optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
  branchId: z.string().uuid().optional(),
  specialInstructions: z
    .string()
    .trim()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null))
});

export const updateCartItemSchema = z
  .object({
    quantity: z.number().int().min(1).max(20).optional(),
    optionValueIds: z.array(z.string().uuid()).max(30).optional(),
    optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
    branchId: z.string().uuid().optional(),
    specialInstructions: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .optional()
      .transform((v) => {
        if (v === undefined) return undefined;
        return v && v.length > 0 ? v : null;
      })
  })
  .refine(
    (data) =>
      data.quantity !== undefined ||
      data.optionValueIds !== undefined ||
      data.optionQuantities !== undefined ||
      data.specialInstructions !== undefined ||
      data.branchId !== undefined,
    { message: 'At least one field must be updated.' }
  );

export const createOrderSchema = z.object({
  pickupName: z.string().trim().min(1).max(80),
  contactPhone: phoneSchema,
  pickupLocationId: z.string().uuid().optional(),
  checkoutCurrency: z.enum(SUPPORTED_CURRENCIES).optional(),
  tipCents: z.number().int().min(0).max(50000).optional(),
  adjustmentCode: z.string().trim().min(1).max(40).optional(),
  expectedTotalCents: z.number().int().min(0).max(100_000_000).optional(),
  passId: z.string().uuid().optional(),
  passDrinksToRedeem: z.number().int().min(1).max(20).optional(),
  redeemPoints: z.number().int().min(0).max(1_000_000).optional()
});

export const updateCustomerProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    phone: phoneSchema.nullable().optional(),
    preferredLocale: z.enum(SUPPORTED_LOCALES).optional()
  })
  .refine(
    (data) =>
      data.displayName !== undefined ||
      data.phone !== undefined ||
      data.preferredLocale !== undefined,
    {
      message: 'Provide a display name, phone number, or preferred language to update.'
    }
  );

export const telegramLoginPollSchema = z.object({
  loginToken: z.string().trim().min(16).max(128)
});

export const telegramWidgetAuthSchema = z.object({
  id: z.union([z.number().int().positive(), z.string().trim().min(1)]),
  first_name: z.string().trim().min(1).max(120),
  last_name: z.string().trim().max(120).optional(),
  username: z.string().trim().max(120).optional(),
  photo_url: z.string().trim().url().max(500).optional(),
  auth_date: z.coerce.number().int().positive(),
  hash: z.string().trim().regex(/^[0-9a-f]{64}$/i, 'Invalid Telegram signature hash.')
});

export const sendOrderIssueAlertSchema = z.object({
  message: z.string().trim().min(3, 'Enter a message for the customer.').max(400)
});

export const updateOrderStatusSchema = z.object({
  status: z.enum([
    ORDER_STATUSES[2], // preparing
    ORDER_STATUSES[3], // ready_for_pickup
    ORDER_STATUSES[4], // completed
    ORDER_STATUSES[5] // canceled
  ]),
  cancelReason: z.string().trim().min(1).max(300).optional(),
  expectedVersion: z.number().int().positive().optional(),
  pickupCode: z.string().trim().min(4).max(128).optional()
});

export const updateStoreSettingsSchema = z
  .object({
    storeName: z.string().trim().min(1).max(80).optional(),
    tagline: z.string().trim().min(1).max(200).optional(),
    pickupAddress: z.string().trim().min(1).max(250).optional(),
    pickupInstructions: z.string().trim().min(1).max(400).optional(),
    operatingHoursText: z.string().trim().min(1).max(120).optional(),
    isOpen: z.boolean().optional(),
    baseCurrency: z.enum(SUPPORTED_CURRENCIES).optional(),
    checkoutCurrencies: z.array(z.enum(SUPPORTED_CURRENCIES)).min(1).max(2).optional(),
    defaultLocale: z.enum(SUPPORTED_LOCALES).optional(),
    translationsJson: translationsJsonSchema
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one setting field must be provided.'
  });

export const updatePickupLocationSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    district: z.string().trim().min(1).max(80).optional(),
    address: z.string().trim().min(1).max(250).optional(),
    pickupInstructions: z.string().trim().min(1).max(400).optional(),
    operatingHoursText: z.string().trim().min(1).max(120).optional(),
    isOpen: z.boolean().optional(),
    translationsJson: translationsJsonSchema
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one location field must be provided.'
  });

export const toggleAvailabilitySchema = z.object({
  isAvailable: z.boolean()
});

const productOptionBindingSchema = z.object({
  optionGroupId: z.string().uuid(),
  isRequired: z.boolean().default(true),
  defaultOptionValueId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).default(0)
});

export const productImagePathSchema = z
  .string()
  .trim()
  .max(1_500_000, 'Image data exceeds maximum allowed size.')
  .refine(
    (v) =>
      v.length === 0 ||
      (v.startsWith('/') && !v.startsWith('//')) ||
      v.startsWith('https://') ||
      /^data:image\/(webp|png|jpeg|jpg|avif|gif);base64,[A-Za-z0-9+/=]+$/i.test(v),
    'Provide a valid image file or HTTPS URL.'
  );

export const daypartTimeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM format.');

export const productRecipeItemInputSchema = z.object({
  ingredientCode: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_]+$/, 'Ingredient code must use lowercase letters, numbers, and underscores.'),
  ingredientName: z.string().trim().min(1).max(100),
  unit: z.enum(RECIPE_UNITS),
  quantityPerUnit: z.number().positive().max(100000),
  optionValueId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional().default(0)
});

export const createProductSchema = z.object({
  categoryId: z.string().uuid(),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only.'),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  imagePath: productImagePathSchema.nullable().optional(),
  basePriceCents: z.number().int().min(0).max(100000),
  temperatureMode: z.enum(TEMPERATURE_MODES),
  isAvailable: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(1000).optional().default(0),
  optionGroupBindings: z.array(productOptionBindingSchema).max(20).optional(),
  allergens: z.array(z.enum(ALLERGEN_TAGS)).max(20).optional(),
  dietaryTags: z.array(z.enum(DIETARY_TAGS)).max(20).optional(),
  allergenClaimStatus: z.enum(['unreviewed', 'merchant_verified']).optional(),
  requiredEquipmentCodes: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  taxCategoryCode: z.string().trim().max(40).nullable().optional(),
  availableFromTime: daypartTimeSchema.nullable().optional(),
  availableUntilTime: daypartTimeSchema.nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  recipeItems: z.array(productRecipeItemInputSchema).max(40).optional(),
  translationsJson: translationsJsonSchema
});

export const updateProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().min(1).max(500).optional(),
  imagePath: productImagePathSchema.nullable().optional(),
  basePriceCents: z.number().int().min(0).max(100000).optional(),
  temperatureMode: z.enum(TEMPERATURE_MODES).optional(),
  isAvailable: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  optionGroupBindings: z.array(productOptionBindingSchema).max(20).optional(),
  allergens: z.array(z.enum(ALLERGEN_TAGS)).max(20).optional(),
  dietaryTags: z.array(z.enum(DIETARY_TAGS)).max(20).optional(),
  allergenClaimStatus: z.enum(['unreviewed', 'merchant_verified']).optional(),
  requiredEquipmentCodes: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  taxCategoryCode: z.string().trim().max(40).nullable().optional(),
  availableFromTime: daypartTimeSchema.nullable().optional(),
  availableUntilTime: daypartTimeSchema.nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  recipeItems: z.array(productRecipeItemInputSchema).max(40).optional(),
  translationsJson: translationsJsonSchema
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only.')
    .optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  translationsJson: translationsJsonSchema
});

export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    slug: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    translationsJson: translationsJsonSchema
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one category field must be provided.'
  });

export const createOptionGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  code: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_]+$/, 'Code must contain lowercase letters, numbers, and underscores only.')
    .optional(),
  selectionType: z.enum(OPTION_SELECTION_TYPES).default('single'),
  isRequired: z.boolean().default(true),
  onlyWhenIced: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(1000).optional()
});

export const updateOptionGroupSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    selectionType: z.enum(OPTION_SELECTION_TYPES).optional(),
    isRequired: z.boolean().optional(),
    onlyWhenIced: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one option group field must be provided.'
  });

export const createOptionValueSchema = z.object({
  label: z.string().trim().min(1).max(80),
  code: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9_]+$/)
    .optional(),
  priceDeltaCents: z.number().int().min(0).max(50000).default(0),
  onlyWhenIced: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  maxQuantity: z.number().int().min(1).max(10).optional(),
  allergens: z.array(z.enum(ALLERGEN_TAGS)).max(20).optional(),
  dietaryTags: z.array(z.enum(DIETARY_TAGS)).max(20).optional(),
  allergenClaimStatus: z.enum(['unreviewed', 'merchant_verified']).optional()
});

export const updateOptionValueSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    priceDeltaCents: z.number().int().min(0).max(50000).optional(),
    onlyWhenIced: z.boolean().optional(),
    isAvailable: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    maxQuantity: z.number().int().min(1).max(10).optional(),
    allergens: z.array(z.enum(ALLERGEN_TAGS)).max(20).optional(),
    dietaryTags: z.array(z.enum(DIETARY_TAGS)).max(20).optional(),
    allergenClaimStatus: z.enum(['unreviewed', 'merchant_verified']).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one option value field must be provided.'
  });

export const createStaffUserSchema = z
  .object({
    email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
    displayName: z.string().trim().min(1).max(80),
    role: z.enum(STAFF_ROLES),
    roleKey: z.string().trim().min(2).max(50).optional(),
    branchScopeMode: z.enum(BRANCH_SCOPE_MODES).optional(),
    branchIds: z.array(z.string().uuid()).max(100).optional(),
    password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
    isActive: z.boolean().optional().default(true)
  })
  .superRefine((data, ctx) => {
    const check = validatePasswordStrength(data.password, { email: data.email });
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: check.message
      });
    }
  });

export const updateStaffUserSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    role: z.enum(STAFF_ROLES).optional(),
    roleKey: z.string().trim().min(2).max(50).optional(),
    branchScopeMode: z.enum(BRANCH_SCOPE_MODES).optional(),
    branchIds: z.array(z.string().uuid()).max(100).optional(),
    password: z
      .string()
      .min(PASSWORD_MIN_LENGTH)
      .max(PASSWORD_MAX_LENGTH)
      .superRefine((password, ctx) => {
        const check = validatePasswordStrength(password);
        if (!check.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: check.message
          });
        }
      })
      .optional(),
    isActive: z.boolean().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one staff user field must be provided.'
  });

export const redeemLinkCodeSchema = z.object({
  code: z.string().trim().min(6).max(32)
});

export const adminCustomersQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(''),
  platform: z.enum(ADMIN_CUSTOMER_PLATFORM_FILTERS).optional().default('all'),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  offset: z.coerce.number().int().min(0).max(100000).optional().default(0)
});

// ---------------------------------------------------------------------------
// Domain 1 — Platform, Multi-tenancy, Payment Verification, Auth/Privacy, i18n
// ---------------------------------------------------------------------------

export const slugParamSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only.');

export const submitMerchantApplicationSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  requestedSlug: slugParamSchema,
  ownerEmail: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  ownerName: z.string().trim().min(2).max(80),
  contactPhone: phoneSchema.optional(),
  countryCode: z.string().trim().length(2).default('KH'),
  baseCurrency: z.enum(SUPPORTED_CURRENCIES).default('USD'),
  notes: z.string().trim().max(500).optional()
});

export const reviewMerchantApplicationSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  decisionNote: z.string().trim().max(500).optional(),
  planCode: z.string().trim().min(2).max(60).optional().default('starter'),
  ownerTemporaryPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).optional(),
  activateImmediately: z.boolean().optional().default(false)
});

export const updateMerchantStatusSchema = z.object({
  status: z.enum(MERCHANT_STATUSES),
  reason: z.string().trim().max(300).optional()
});

export const createSaasPlanSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).default(''),
  monthlyPriceUsdCents: z.number().int().min(0).max(10_000_000).default(0),
  maxBranches: z.number().int().min(1).max(1000).nullable().default(null),
  maxStaff: z.number().int().min(1).max(1000).nullable().default(null),
  features: z.record(z.boolean()).default({}),
  isActive: z.boolean().default(true)
});

export const assignMerchantSubscriptionSchema = z.object({
  planId: z.string().uuid(),
  status: z.enum(SAAS_SUBSCRIPTION_STATUSES).default('active'),
  effectiveFrom: z.string().datetime().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  graceUntil: z.string().datetime().nullable().optional(),
  branchLimitOverride: z.number().int().min(1).max(1000).nullable().optional(),
  staffLimitOverride: z.number().int().min(1).max(1000).nullable().optional(),
  featureOverrides: z.record(z.boolean()).optional(),
  note: z.string().trim().max(500).optional()
});

export const upsertMerchantRoleSchema = z.object({
  roleKey: z.string().trim().min(2).max(60).regex(/^[a-z0-9_]+$/).optional(),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional().default(''),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code.')
    .optional()
    .default('#3B82F6'),
  permissions: z.array(z.enum(DOMAIN1_PERMISSIONS)).min(1)
});

export const updateMerchantRoleSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(240).optional(),
    color: z
      .string()
      .trim()
      .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code.')
      .optional(),
    permissions: z.array(z.enum(DOMAIN1_PERMISSIONS)).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one role field must be provided.'
  });

export const assignRoleMemberSchema = z.object({
  membershipId: z.string().uuid().optional(),
  userId: z.string().trim().min(1).optional(),
  email: z
    .string()
    .trim()
    .email()
    .max(255)
    .transform((v) => v.toLowerCase())
    .optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH).optional(),
  branchScopeMode: z.enum(BRANCH_SCOPE_MODES).optional().default('all_branches'),
  branchIds: z.array(z.string().uuid()).max(100).optional().default([])
});

export const createPromoBannerSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  imagePath: productImagePathSchema.nullable().optional(),
  alt: z.string().trim().min(2).max(200),
  subtitle: z.string().trim().max(240).nullable().optional(),
  ctaLabel: z.string().trim().min(1).max(80),
  ctaAriaLabel: z.string().trim().min(2).max(160),
  theme: z.enum(['espresso', 'cream']).default('espresso'),
  actionType: z.enum(['category', 'link']).default('category'),
  actionTarget: z.string().trim().min(1).max(160).default('all'),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  translationsJson: translationsJsonSchema
});

export const updatePromoBannerSchema = createPromoBannerSchema.partial();

export const reorderCatalogItemsSchema = z.object({
  kind: z.enum(['categories', 'products', 'banners']),
  orderedIds: z.array(z.string().uuid()).min(1).max(500)
});

export const bulkCatalogImportSchema = z.object({
  rows: z
    .array(
      z.object({
        slug: z
          .string()
          .trim()
          .min(2)
          .max(80)
          .regex(/^[a-z0-9-]+$/),
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().min(1).max(500),
        categorySlug: z
          .string()
          .trim()
          .min(2)
          .max(80)
          .regex(/^[a-z0-9-]+$/),
        categoryName: z.string().trim().min(1).max(80).optional(),
        basePriceCents: z.number().int().min(0).max(100000),
        temperatureMode: z.enum(TEMPERATURE_MODES).default('hot_and_iced'),
        isAvailable: z.boolean().default(true),
        nameKm: z.string().trim().max(120).optional(),
        descriptionKm: z.string().trim().max(500).optional()
      })
    )
    .min(1)
    .max(250)
});

export const verifyOrderPaymentSchema = z.object({
  externalReference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(400).optional()
});

export const recordManualPaymentSchema = z.object({
  method: z.enum(MANUAL_PAYMENT_METHODS),
  amountCents: z.number().int().min(1).max(100_000_000).optional(),
  externalReference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(400).optional()
});

export const correctOrderPaymentSchema = z.object({
  action: z.enum(['reject', 'reverse']),
  note: z.string().trim().min(3).max(400)
});

export const emailOtpSendSchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  purpose: z.enum(['login', 'recovery']).default('login')
});

export const emailOtpVerifySchema = z.object({
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase()),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.')
});

export const mfaConfirmSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.')
});

export const mfaVerifySchema = z.object({
  code: z.string().trim().min(6).max(32)
});

export const guestCheckoutAuthSchema = z.object({
  displayName: z.string().trim().min(1).max(80).default('Guest'),
  phone: phoneSchema.optional(),
  preferredLocale: z.enum(SUPPORTED_LOCALES).optional()
});

export const updateConsentSchema = z.object({
  marketingConsentStatus: z.enum(MARKETING_CONSENT_STATUSES),
  preferredLocale: z.enum(SUPPORTED_LOCALES).optional(),
  channel: z.enum(['web', 'telegram', 'email', 'all']).default('all')
});

export const privacyDeleteRequestSchema = z.object({
  reason: z.string().trim().max(400).optional(),
  confirmPhrase: z.literal('ANONYMIZE')
});

export const upsertExchangeRateSchema = z.object({
  fromCurrency: z.literal('USD').default('USD'),
  toCurrency: z.literal('KHR').default('KHR'),
  rate: z.number().int().min(1000).max(20000),
  roundingStep: z.number().int().min(1).max(1000).default(100)
});

export const branchProductOverrideSchema = z.object({
  isAvailable: z.boolean().nullable().optional(),
  priceOverrideCents: z.number().int().min(0).max(100000).nullable().optional()
});

// ---------------------------------------------------------------------------
// Domain 2 — Modules 3–9 Schemas
// ---------------------------------------------------------------------------

export const createScheduledPriceSchema = z.object({
  productId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  priceCents: z.number().int().min(0).max(100000),
  label: z.string().trim().min(1).max(100),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  isActive: z.boolean().optional().default(true)
});

export const upsertTaxCategorySchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(1).max(100),
  rateBps: z.number().int().min(0).max(5000),
  treatment: z.enum(['inclusive', 'exclusive']),
  isSyntheticStaging: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true)
});

export const updatePricingPolicySchema = z.object({
  defaultTaxCategoryCode: z.string().trim().max(40).nullable().optional(),
  serviceChargeBps: z.number().int().min(0).max(3000).optional(),
  serviceChargeLabel: z.string().trim().min(1).max(80).optional(),
  allowTips: z.boolean().optional(),
  maxDiscountBpsWithoutApproval: z.number().int().min(0).max(10000).optional(),
  taxCategories: z.array(upsertTaxCategorySchema).max(20).optional()
});

export const approvePricingAdjustmentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i)
    .transform((v) => v.toUpperCase()),
  discountCents: z.number().int().min(1).max(100000),
  reason: z.string().trim().min(3).max(240),
  expiresInHours: z.number().int().min(1).max(720).optional().default(24)
});

export const upsertBundleSchema = z.object({
  slug: slugParamSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(''),
  imagePath: productImagePathSchema.nullable().optional(),
  bundleType: z.enum(['fixed', 'configurable']).optional().default('configurable'),
  bundlePriceCents: z.number().int().min(0).max(500000),
  isActive: z.boolean().optional().default(true),
  availableFromTime: daypartTimeSchema.nullable().optional(),
  availableUntilTime: daypartTimeSchema.nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional().default(0),
  translationsJson: translationsJsonSchema,
  slots: z
    .array(
      z.object({
        slotCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
        slotName: z.string().trim().min(1).max(100),
        minSelect: z.number().int().min(1).max(5).optional().default(1),
        maxSelect: z.number().int().min(1).max(5).optional().default(1),
        sortOrder: z.number().int().min(0).max(100).optional().default(0),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              isDefault: z.boolean().optional().default(false),
              surchargeCents: z.number().int().min(0).max(100000).optional().default(0),
              allowModifiers: z.boolean().optional().default(true),
              sortOrder: z.number().int().min(0).max(100).optional().default(0)
            })
          )
          .min(1)
          .max(30)
      })
    )
    .min(1)
    .max(10)
});

export const addBundleToCartSchema = z.object({
  bundleId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  quantity: z.number().int().min(1).max(10).optional().default(1),
  selections: z
    .array(
      z.object({
        slotId: z.string().uuid(),
        productId: z.string().uuid(),
        optionValueIds: z.array(z.string().uuid()).max(30).optional().default([]),
        optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
        specialInstructions: z.string().trim().max(200).nullable().optional()
      })
    )
    .min(1)
    .max(20)
});

export const upsertAvailabilityRestrictionSchema = z.object({
  productId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  isActive: z.boolean(),
  reasonCode: z.string().trim().min(1).max(60).optional().default('manual_sold_out'),
  note: z.string().trim().max(240).nullable().optional(),
  untilAt: z.string().datetime().nullable().optional()
});

export const upsertBranchEquipmentSchema = z.object({
  branchId: z.string().uuid(),
  equipmentCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  equipmentName: z.string().trim().min(1).max(100),
  isOperational: z.boolean(),
  note: z.string().trim().max(240).nullable().optional()
});

export const upsertBranchIngredientStockSchema = z.object({
  branchId: z.string().uuid(),
  ingredientCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  ingredientName: z.string().trim().min(1).max(100),
  unit: z.enum(RECIPE_UNITS).optional().default('g'),
  onHandQuantity: z.number().min(0).max(1_000_000),
  reservedQuantity: z.number().min(0).max(1_000_000).optional().default(0),
  isTrackingEnabled: z.boolean().optional().default(true)
});

export const createMediaAssetSchema = z.object({
  folder: z.enum(['drinks', 'foods', 'banners', 'logos', 'gallery']).default('drinks'),
  title: z.string().trim().min(1).max(120),
  altText: z.string().trim().min(1).max(240),
  altTextKm: z.string().trim().max(240).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  imagePath: productImagePathSchema
});

export const updateMediaAssetSchema = z.object({
  folder: z.enum(['drinks', 'foods', 'banners', 'logos', 'gallery']).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  altText: z.string().trim().min(1).max(240).optional(),
  altTextKm: z.string().trim().max(240).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  isArchived: z.boolean().optional()
});

export const replaceMediaAssetSchema = z.object({
  imagePath: productImagePathSchema,
  altText: z.string().trim().min(1).max(240).optional(),
  altTextKm: z.string().trim().max(240).nullable().optional()
});

const storefrontSeoMetaSchema = z
  .object({
    metaTitle: z.string().trim().max(120).nullable().optional(),
    metaDescription: z.string().trim().max(320).nullable().optional(),
    ogImageUrl: productImagePathSchema.nullable().optional(),
    canonicalPath: z.string().trim().max(200).nullable().optional(),
    noIndex: z.boolean().optional()
  })
  .nullable()
  .optional();

export const upsertStorefrontCollectionSchema = z.object({
  slug: slugParamSchema,
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(240).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  heroMediaAssetId: z.string().uuid().nullable().optional(),
  heroImagePath: productImagePathSchema.nullable().optional(),
  productIds: z.array(z.string().uuid()).max(100).optional().default([]),
  status: z.enum(['draft', 'scheduled', 'published']).optional().default('published'),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  seoMeta: storefrontSeoMetaSchema,
  sortOrder: z.number().int().min(0).max(1000).optional().default(0),
  translationsJson: translationsJsonSchema
});

export const upsertStorefrontPageSchema = z.object({
  slug: slugParamSchema,
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(400).nullable().optional(),
  sections: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(60),
        kind: z.enum(['hero', 'story', 'collection_ref', 'hours_locations', 'custom_html']),
        heading: z.string().trim().min(1).max(160),
        body: z.string().trim().max(5000),
        imageUrl: productImagePathSchema.nullable().optional(),
        ctaLabel: z.string().trim().max(80).nullable().optional(),
        ctaHref: z.string().trim().max(240).nullable().optional()
      })
    )
    .max(30)
    .optional()
    .default([]),
  status: z.enum(['draft', 'scheduled', 'published']).optional().default('published'),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  seoMeta: storefrontSeoMetaSchema,
  translationsJson: translationsJsonSchema
});

export const upsertStorefrontRedirectSchema = z.object({
  fromPath: z.string().trim().min(1).max(200).startsWith('/'),
  toPath: z.string().trim().min(1).max(200).startsWith('/'),
  statusCode: z.union([z.literal(301), z.literal(302)]).optional().default(301),
  isActive: z.boolean().optional().default(true)
});

export const createCustomDomainSchema = z.object({
  hostname: z
    .string()
    .trim()
    .min(3)
    .max(253)
    .toLowerCase()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a valid domain hostname (e.g. order.kampotcoffee.com).'),
  isPrimary: z.boolean().optional().default(false)
});

export const verifyCustomDomainSchema = z.object({
  verificationToken: z.string().trim().min(4).max(120)
});

export const mergeCartSchema = z.object({
  guestCustomerId: z.string().uuid(),
  branchId: z.string().uuid().optional()
});

export const createFavoriteSchema = z.object({
  productId: z.string().uuid(),
  label: z.string().trim().min(1).max(120).optional(),
  optionValueIds: z.array(z.string().uuid()).max(30).optional().default([]),
  optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
  specialInstructions: z.string().trim().max(200).nullable().optional()
});

export const reorderSchema = z.object({
  branchId: z.string().uuid().optional(),
  confirmChanges: z.boolean().optional().default(false),
  previewOnly: z.boolean().optional().default(false)
});

// ---------------------------------------------------------------------------
// Domain 3 — Orders, Payments & Store Operations Schemas
// ---------------------------------------------------------------------------

export const verifyPickupCodeSchema = z.object({
  code: z.string().trim().min(4).max(256),
  branchId: z.string().uuid().optional(),
  note: z.string().trim().max(240).optional()
});

export const extendPickupDeadlineSchema = z.object({
  additionalMinutes: z.number().int().min(5).max(120).default(20),
  reason: z.string().trim().min(3).max(240),
  reissueCode: z.boolean().optional().default(true)
});

export const markOrderNoShowSchema = z.object({
  note: z.string().trim().min(3).max(300).optional().default('Customer did not collect order before deadline')
});

export const updateOrderPrioritySchema = z.object({
  priorityLevel: z.enum(ORDER_PRIORITY_LEVELS),
  note: z.string().trim().max(200).optional()
});

export const bumpKdsTicketSchema = z.object({
  targetStatus: z.enum(KDS_TICKET_STATUSES).optional(),
  expectedVersion: z.number().int().positive().optional(),
  mutationKey: z.string().trim().min(4).max(120).optional()
});

export const updateOrderPackagingSchema = z.object({
  items: z
    .array(
      z.object({
        packagingCode: z.string().trim().min(1).max(60),
        status: z.enum(PACKAGING_ITEM_STATUSES),
        packedQty: z.number().int().min(0).max(100),
        substitutePackagingCode: z.string().trim().max(60).nullable().optional(),
        substitutePackagingName: z.string().trim().max(120).nullable().optional(),
        note: z.string().trim().max(240).nullable().optional()
      })
    )
    .min(1)
    .max(30)
});

export const updateBranchCapacitySchema = z.object({
  maxConcurrentOrders: z.number().int().min(1).max(200).optional(),
  maxActiveCupsPerWindow: z.number().int().min(1).max(1000).optional(),
  windowMinutes: z.number().int().min(5).max(120).optional(),
  baseLeadTimeMinutes: z.number().int().min(1).max(120).optional(),
  throttleThresholdPct: z.number().int().min(10).max(100).optional(),
  throttleExtraMinutes: z.number().int().min(0).max(60).optional(),
  isPaused: z.boolean().optional(),
  pauseReason: z.string().trim().max(240).nullable().optional(),
  pausedUntilAt: z.string().datetime().nullable().optional(),
  disruptionMode: z.enum(BRANCH_DISRUPTION_MODES).optional()
});

export const createPosOrderSchema = z.object({
  branchId: z.string().uuid(),
  pickupName: z.string().trim().min(1).max(80).default('Walk-in Guest'),
  contactPhone: phoneSchema.optional(),
  checkoutCurrency: z.enum(SUPPORTED_CURRENCIES).optional().default('USD'),
  paymentMethod: z.enum(['cash', 'external_khqr', 'cutluy_khqr', 'unpaid_hold', 'sandbox_test']).default('cash'),
  externalReference: z.string().trim().max(120).optional(),
  registerSessionId: z.string().uuid().optional(),
  tipCents: z.number().int().min(0).max(50000).optional().default(0),
  adjustmentCode: z.string().trim().min(1).max(40).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(20),
        optionValueIds: z.array(z.string().uuid()).max(30).default([]),
        optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
        specialInstructions: z.string().trim().max(200).nullable().optional()
      })
    )
    .max(30)
    .default([]),
  bundles: z
    .array(
      z.object({
        bundleId: z.string().uuid(),
        quantity: z.number().int().min(1).max(10).default(1),
        selections: z
          .array(
            z.object({
              slotId: z.string().uuid(),
              productId: z.string().uuid(),
              optionValueIds: z.array(z.string().uuid()).max(30).default([]),
              optionQuantities: z.record(z.string().uuid(), z.number().int().min(1).max(10)).optional(),
              specialInstructions: z.string().trim().max(200).nullable().optional()
            })
          )
          .min(1)
          .max(20)
      })
    )
    .max(10)
    .default([])
});

export const openRegisterSessionSchema = z.object({
  branchId: z.string().uuid(),
  registerCode: z.string().trim().min(1).max(32).default('REG-1'),
  openingFloatCents: z.number().int().min(0).max(10_000_000),
  note: z.string().trim().max(240).optional()
});

export const addRegisterMovementSchema = z.object({
  movementType: z.enum(['paid_in', 'paid_out', 'drop_to_safe']),
  amountCents: z.number().int().min(1).max(10_000_000),
  reason: z.string().trim().min(3).max(240)
});

export const closeRegisterSessionSchema = z.object({
  countedCashCents: z.number().int().min(0).max(100_000_000),
  closeNote: z.string().trim().max(300).optional()
});

export const approveRegisterDiscrepancySchema = z.object({
  approvalNote: z.string().trim().min(3).max(300)
});

export const generateOrderInvoiceSchema = z.object({
  documentType: z.enum(['receipt', 'tax_invoice']).optional().default('tax_invoice'),
  customerTaxName: z.string().trim().max(120).nullable().optional(),
  customerTaxId: z.string().trim().max(60).nullable().optional()
});

export const modifyOrderExceptionSchema = z.object({
  pickupName: z.string().trim().min(1).max(80).optional(),
  contactPhone: phoneSchema.optional(),
  itemUpdates: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        specialInstructions: z.string().trim().max(200).nullable().optional()
      })
    )
    .max(30)
    .optional(),
  reason: z.string().trim().min(3).max(240)
});

export const stageCancelOrderSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  requestApprovalOnly: z.boolean().optional().default(false),
  expectedVersion: z.number().int().nonnegative().optional()
});

export const createOrderRefundSchema = z.object({
  amountCents: z.number().int().min(1).max(100_000_000),
  refundMethod: z.enum(ORDER_REFUND_METHODS),
  externalReference: z.string().trim().max(120).optional(),
  idempotencyKey: z.string().trim().min(1).max(120).optional(),
  reason: z.string().trim().min(3).max(300),
  verifyImmediately: z.boolean().optional().default(false)
});

export const verifyOrderRefundSchema = z.object({
  externalReference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(300).optional()
});

export const triggerBranchDisruptionSchema = z.object({
  disruptionMode: z.enum(BRANCH_DISRUPTION_MODES),
  pauseOrdering: z.boolean().default(true),
  reason: z.string().trim().min(3).max(300),
  notifyActiveCustomers: z.boolean().optional().default(true)
});

export const resolveOrderExceptionSchema = z.object({
  resolutionNote: z.string().trim().min(3).max(300)
});

export const kdsQuerySchema = z.object({
  branchId: z.string().uuid().optional(),
  station: z.enum(KDS_STATION_CODES).optional(),
  includeCompleted: z.coerce.boolean().optional().default(false)
});


// ---------------------------------------------------------------------------
// Domain 4 — Inventory, Procurement & Equipment Schemas
// ---------------------------------------------------------------------------

export const updateInventoryPolicySchema = z.object({
  valuationMethod: z.enum(INVENTORY_VALUATION_METHODS).optional(),
  valuationPolicyStatus: z.string().trim().min(3).max(80).optional(),
  unpaidOrderExpiryMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  defaultTelemetryStaleSeconds: z.number().int().min(10).max(86400).optional(),
  failClosedOnStaleTelemetry: z.boolean().optional()
});

export const upsertInventoryItemSchema = z.object({
  itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(1).max(120),
  nameKm: z.string().trim().max(120).nullable().optional(),
  itemType: z.enum(INVENTORY_ITEM_TYPES).default('ingredient'),
  baseUnit: z.enum(RECIPE_UNITS).default('g'),
  reorderPoint: z.number().min(0).max(1_000_000).default(0),
  parLevel: z.number().min(0).max(1_000_000).default(0),
  defaultUnitCostMicroCents: z.number().int().min(0).max(1_000_000_000).optional(),
  isLotTracked: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true)
});

export const receiveManualInventoryLotSchema = z.object({
  branchId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  itemName: z.string().trim().min(1).max(120).optional(),
  itemType: z.enum(INVENTORY_ITEM_TYPES).optional().default('ingredient'),
  unit: z.enum(RECIPE_UNITS).optional().default('g'),
  lotNumber: z.string().trim().min(1).max(80),
  quantity: z.number().positive().max(1_000_000),
  unitCostMicroCents: z.number().int().min(0).max(1_000_000_000).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  manufacturedAt: z.string().datetime().nullable().optional(),
  status: z.enum(['available', 'quarantined']).optional().default('available'),
  notes: z.string().trim().max(300).nullable().optional(),
  idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export const updateInventoryLotStatusSchema = z.object({
  status: z.enum(INVENTORY_LOT_STATUSES),
  reason: z.string().trim().min(2).max(240),
  quantityAdjustment: z.number().min(-1_000_000).max(1_000_000).optional()
});

export const upsertSupplierSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[a-z0-9_-]+$/i),
  name: z.string().trim().min(1).max(140),
  contactName: z.string().trim().max(120).nullable().optional(),
  email: z.string().trim().email().max(255).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(240).nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(180).optional().default(2),
  isActive: z.boolean().optional().default(true)
});

export const recordSupplierPriceSchema = z.object({
  itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  unit: z.enum(RECIPE_UNITS).optional().default('g'),
  unitCostMicroCents: z.number().int().min(0).max(1_000_000_000),
  currency: z.enum(SUPPORTED_CURRENCIES).optional().default('USD'),
  minOrderQty: z.number().positive().max(1_000_000).optional().default(1)
});

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  destinationLocationId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  currency: z.enum(SUPPORTED_CURRENCIES).optional().default('USD'),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
        itemName: z.string().trim().min(1).max(120).optional(),
        itemType: z.enum(INVENTORY_ITEM_TYPES).optional(),
        unit: z.enum(RECIPE_UNITS).optional(),
        orderedQuantity: z.number().positive().max(1_000_000),
        unitCostMicroCents: z.number().int().min(0).max(1_000_000_000)
      })
    )
    .min(1)
    .max(50)
});

export const receivePurchaseOrderSchema = z.object({
  idempotencyKey: z.string().trim().min(3).max(120),
  supplierInvoiceRef: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        poLineId: z.string().uuid(),
        receivedQuantity: z.number().min(0).max(1_000_000),
        rejectedQuantity: z.number().min(0).max(1_000_000).optional().default(0),
        qualityStatus: z.enum(PURCHASE_RECEIPT_QUALITY_STATUSES).optional().default('accepted'),
        discrepancyReason: z.string().trim().max(240).nullable().optional(),
        lotNumber: z.string().trim().min(1).max(80),
        expiresAt: z.string().datetime().nullable().optional(),
        unitCostMicroCents: z.number().int().min(0).max(1_000_000_000).optional()
      })
    )
    .min(1)
    .max(50)
});

export const createStockTransferSchema = z.object({
  sourceLocationId: z.string().uuid(),
  destinationLocationId: z.string().uuid(),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
        sourceLotId: z.string().uuid(),
        requestedQuantity: z.number().positive().max(1_000_000)
      })
    )
    .min(1)
    .max(50)
});

export const receiveStockTransferSchema = z.object({
  idempotencyKey: z.string().trim().min(3).max(120),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        transferLineId: z.string().uuid(),
        receivedQuantity: z.number().min(0).max(1_000_000),
        discrepancyQuantity: z.number().min(0).max(1_000_000).optional().default(0),
        discrepancyReason: z.string().trim().max(240).nullable().optional()
      })
    )
    .min(1)
    .max(50)
});

export const createPreparedBatchSchema = z.object({
  branchId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  outputItemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  outputItemName: z.string().trim().min(1).max(120),
  outputUnit: z.enum(RECIPE_UNITS).default('ml'),
  outputLotNumber: z.string().trim().min(1).max(80),
  expectedOutputQuantity: z.number().positive().max(1_000_000),
  actualOutputQuantity: z.number().positive().max(1_000_000),
  expiresAt: z.string().datetime().nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  inputs: z
    .array(
      z.object({
        itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
        lotId: z.string().uuid().optional(),
        quantityUsed: z.number().positive().max(1_000_000)
      })
    )
    .min(1)
    .max(30)
});

export const recordInventoryWasteSchema = z.object({
  branchId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  lotId: z.string().uuid().optional(),
  orderId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  reason: z.enum(INVENTORY_WASTE_REASONS),
  quantity: z.number().positive().max(1_000_000),
  alreadyDeductedFromStock: z.boolean().optional().default(false),
  notes: z.string().trim().max(300).nullable().optional()
});

export const createInventoryCountSchema = z.object({
  branchId: z.string().uuid().optional(),
  locationId: z.string().uuid().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
        lotId: z.string().uuid().optional(),
        countedQuantity: z.number().min(0).max(1_000_000),
        note: z.string().trim().max(240).nullable().optional()
      })
    )
    .min(1)
    .max(100)
});

export const approveInventoryCountSchema = z.object({
  decision: z.enum(['approve', 'reject']).default('approve'),
  note: z.string().trim().max(300).optional()
});

export const createCostAdjustmentSchema = z.object({
  itemCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  locationId: z.string().uuid().optional(),
  lotId: z.string().uuid().optional(),
  newUnitCostMicroCents: z.number().int().min(0).max(1_000_000_000),
  reason: z.string().trim().min(3).max(300)
});

export const ingestEquipmentTelemetrySchema = z.object({
  branchId: z.string().uuid(),
  equipmentCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  equipmentName: z.string().trim().min(1).max(100).optional(),
  eventId: z.string().trim().min(3).max(120),
  operationalStatus: z.enum(['operational', 'degraded', 'offline']),
  sequenceNum: z.number().int().min(0).max(1_000_000_000).default(1),
  observedAt: z.string().datetime().optional(),
  staleAfterSeconds: z.number().int().min(10).max(86400).optional(),
  note: z.string().trim().max(240).nullable().optional(),
  metrics: z.record(z.unknown()).optional().default({})
});

export const simulateEquipmentTelemetrySchema = z.object({
  branchId: z.string().uuid(),
  equipmentCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  equipmentName: z.string().trim().min(1).max(100).optional(),
  scenario: z.enum(EQUIPMENT_SIMULATION_SCENARIOS),
  note: z.string().trim().max(240).nullable().optional()
});

export const setEquipmentManualOverrideSchema = z.object({
  branchId: z.string().uuid(),
  equipmentCode: z.string().trim().min(1).max(60).regex(/^[a-z0-9_]+$/),
  equipmentName: z.string().trim().min(1).max(100).optional(),
  manualOverrideActive: z.boolean(),
  isOperational: z.boolean().optional(),
  reason: z.string().trim().max(240).nullable().optional()
});

export const expireAbandonedUnpaidOrdersSchema = z.object({
  branchId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).optional()
});

export const updateLoyaltyConfigSchema = z.object({
  isEnabled: z.boolean().optional(),
  policyApprovalStatus: z.enum(['configured_staging_pending_approval', 'approved_live']).optional(),
  pointsPerDollar: z.number().int().min(0).max(1000).optional(),
  stampsPerEligibleDrink: z.number().int().min(0).max(10).optional(),
  stampsForReward: z.number().int().min(1).max(100).optional(),
  pointValueCents: z.number().int().min(1).max(500).optional(),
  minRedeemPoints: z.number().int().min(0).max(100_000).optional(),
  maxRedeemPctBps: z.number().int().min(100).max(10000).optional(),
  pointsExpiryDays: z.number().int().min(1).max(3650).nullable().optional(),
  earnMilestone: z.enum(LOYALTY_EARN_MILESTONES).optional(),
  passFinalizeMilestone: z.enum(PASS_FINALIZE_MILESTONES).optional(),
  noShowPolicy: z.enum(PASS_NOSHOW_POLICIES).optional(),
  allowPassCarryover: z.boolean().optional(),
  maxCarryoverDrinks: z.number().int().min(0).max(50).optional(),
  alreadyRedeemedPassRefundPolicy: z.enum(ALREADY_REDEEMED_PASS_REFUND_POLICIES).optional(),
  eligibleCategorySlugs: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  eligibleBranchIds: z.array(z.string().uuid()).max(100).optional(),
  stampRewardType: z.enum(STAMP_REWARD_TYPES).optional(),
  stampRewardLabel: z.string().trim().min(1).max(120).optional(),
  stampRewardLabelKm: z.string().trim().max(160).nullable().optional(),
  stampRewardCapCents: z.number().int().min(50).max(50_000).optional(),
  stampRewardValidityDays: z.number().int().min(1).max(365).optional(),
  stampRewardBonusPoints: z.number().int().min(1).max(100_000).optional()
});

export const upsertLoyaltyTierSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[a-z0-9_]+$/),
  name: z.string().trim().min(1).max(80),
  nameKm: z.string().trim().max(120).nullable().optional(),
  minLifetimePoints: z.number().int().min(0).max(10_000_000),
  earnMultiplierBps: z.number().int().min(10000).max(50000).default(10000),
  perksSummary: z.string().trim().max(300).nullable().optional(),
  perksSummaryKm: z.string().trim().max(300).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100).default(0),
  isActive: z.boolean().optional().default(true)
});

export const upsertPassPlanSchema = z.object({
  code: z.string().trim().min(1).max(50).regex(/^[a-z0-9_-]+$/),
  name: z.string().trim().min(1).max(120),
  nameKm: z.string().trim().max(160).nullable().optional(),
  description: z.string().trim().max(400).nullable().optional(),
  descriptionKm: z.string().trim().max(400).nullable().optional(),
  planType: z.enum(PASS_PLAN_TYPES).default('drink_pass'),
  priceCents: z.number().int().min(100).max(10_000_000),
  totalDrinks: z.number().int().min(1).max(200),
  maxDrinksPerDay: z.number().int().min(1).max(20).nullable().optional(),
  maxDrinksPerOrder: z.number().int().min(1).max(20).nullable().optional(),
  validityDays: z.number().int().min(1).max(3650).default(30),
  coveredUnitCapCents: z.number().int().min(50).max(50_000).default(500),
  eligibleCategorySlugs: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  eligibleProductIds: z.array(z.string().uuid()).max(200).default([]),
  eligibleBranchIds: z.array(z.string().uuid()).max(100).default([]),
  isActive: z.boolean().optional().default(true)
});

export const createPassPurchaseSchema = z.object({
  planId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  renewedFromPassId: z.string().uuid().optional(),
  paymentMethod: z.enum(['cash', 'external_khqr', 'cutluy_khqr']),
  externalReference: z.string().trim().max(120).optional()
});

export const verifyPassPurchaseSchema = z.object({
  externalReference: z.string().trim().max(120).optional(),
  settlementId: z.string().uuid().optional(),
  registerSessionId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  note: z.string().trim().max(300).optional(),
  confirmLegacyPlanTerms: z.boolean().optional().default(false)
});

export const assignPassPurchaseBranchSchema = z.object({
  branchId: z.string().uuid(),
  note: z.string().trim().max(300).optional()
});

export const claimStampRewardSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export const refundPassPurchaseSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  refundMethod: z.enum(['cash', 'external_khqr', 'cutluy_khqr']).optional(),
  externalReference: z.string().trim().max(120).optional(),
  confirmExternalRefundCompleted: z.boolean().optional(),
  registerSessionId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(1).max(120).optional()
});

export const loyaltyRedemptionPreviewSchema = z.object({
  branchId: z.string().uuid().optional(),
  passId: z.string().uuid().optional(),
  passDrinksToRedeem: z.number().int().min(1).max(20).optional(),
  redeemPoints: z.number().int().min(0).max(1_000_000).optional()
});

export const staffLoyaltyAdjustmentSchema = z.object({
  customerId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  pointsDelta: z.number().int().min(-100_000).max(100_000).default(0),
  stampsDelta: z.number().int().min(-100).max(100).default(0),
  reason: z.string().trim().min(3).max(300)
});
