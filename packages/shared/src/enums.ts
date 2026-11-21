export const TEMPERATURE_MODES = ['hot_only', 'iced_only', 'hot_and_iced'] as const;
export type TemperatureMode = (typeof TEMPERATURE_MODES)[number];

export const OPTION_SELECTION_TYPES = ['single', 'multi'] as const;
export type OptionSelectionType = (typeof OPTION_SELECTION_TYPES)[number];

export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'preparing',
  'ready_for_pickup',
  'completed',
  'canceled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_PROVIDERS = ['stripe', 'cutluy'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_STATUSES = [
  'created',
  'requires_action',
  'processing',
  'scanned',
  'succeeded',
  'failed',
  'expired',
  'canceled'
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const STAFF_ROLES = ['staff', 'admin'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const USER_ROLES = ['customer', 'staff', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const AUTH_METHOD_TYPES = ['email', 'google', 'facebook', 'telegram'] as const;
export type AuthMethodType = (typeof AUTH_METHOD_TYPES)[number];

export const ADMIN_CUSTOMER_PLATFORM_FILTERS = ['all', 'web', 'telegram', 'linked'] as const;
export type AdminCustomerPlatformFilter = (typeof ADMIN_CUSTOMER_PLATFORM_FILTERS)[number];

export const PLATFORMS = ['web', 'telegram'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const AUTH_PROVIDERS = ['email_password', 'telegram'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const ORDER_ACTOR_TYPES = [
  'customer',
  'staff',
  'stripe_webhook',
  'cutluy_webhook',
  'system'
] as const;
export type OrderActorType = (typeof ORDER_ACTOR_TYPES)[number];

export const ALLOWED_STAFF_ORDER_TRANSITIONS: Readonly<
  Partial<Record<OrderStatus, readonly OrderStatus[]>>
> = {
  paid: ['preparing', 'canceled'],
  preparing: ['ready_for_pickup', 'canceled'],
  ready_for_pickup: ['completed']
};
