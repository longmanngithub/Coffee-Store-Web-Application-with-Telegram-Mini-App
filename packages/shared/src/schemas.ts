import { z } from 'zod';
import {
  ADMIN_CUSTOMER_PLATFORM_FILTERS,
  BRANCH_SCOPE_MODES,
  DOMAIN1_PERMISSIONS,
  MANUAL_PAYMENT_METHODS,
  MARKETING_CONSENT_STATUSES,
  MERCHANT_STATUSES,
  OPTION_SELECTION_TYPES,
  ORDER_STATUSES,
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
      data.specialInstructions !== undefined,
    { message: 'At least one field must be updated.' }
  );

export const createOrderSchema = z.object({
  pickupName: z.string().trim().min(1).max(80),
  contactPhone: phoneSchema,
  pickupLocationId: z.string().uuid().optional(),
  checkoutCurrency: z.enum(SUPPORTED_CURRENCIES).optional()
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
  cancelReason: z.string().trim().min(1).max(300).optional()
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
  sortOrder: z.number().int().min(0).max(1000).optional()
});

export const updateOptionValueSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    priceDeltaCents: z.number().int().min(0).max(50000).optional(),
    onlyWhenIced: z.boolean().optional(),
    isAvailable: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional()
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
