import { z } from 'zod';
import {
  ADMIN_CUSTOMER_PLATFORM_FILTERS,
  OPTION_SELECTION_TYPES,
  ORDER_STATUSES,
  STAFF_ROLES,
  TEMPERATURE_MODES
} from './enums.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength
} from './passwordPolicy.js';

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
  pickupLocationId: z.string().uuid().optional()
});

export const updateCustomerProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    phone: phoneSchema.nullable().optional()
  })
  .refine((data) => data.displayName !== undefined || data.phone !== undefined, {
    message: 'Provide a display name or phone number to update.'
  });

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
    isOpen: z.boolean().optional()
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
    isOpen: z.boolean().optional()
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
  optionGroupBindings: z.array(productOptionBindingSchema).max(20).optional()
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
  optionGroupBindings: z.array(productOptionBindingSchema).max(20).optional()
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
  sortOrder: z.number().int().min(0).max(1000).optional()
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
    sortOrder: z.number().int().min(0).max(1000).optional()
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
