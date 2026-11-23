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

export const PAYMENT_PROVIDERS = ['stripe', 'cutluy', 'cash', 'external_khqr'] as const;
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

export const MERCHANT_STATUSES = [
  'pending_review',
  'approved',
  'active',
  'suspended',
  'rejected'
] as const;
export type MerchantStatus = (typeof MERCHANT_STATUSES)[number];

export const MERCHANT_APPLICATION_STATUSES = [
  'pending',
  'under_review',
  'approved',
  'rejected'
] as const;
export type MerchantApplicationStatus = (typeof MERCHANT_APPLICATION_STATUSES)[number];

export const SAAS_SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'grace_period',
  'expired',
  'suspended',
  'cancelled'
] as const;
export type SaasSubscriptionStatus = (typeof SAAS_SUBSCRIPTION_STATUSES)[number];

export const PLATFORM_ROLES = ['platform_super_admin', 'platform_support'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const MERCHANT_ROLE_KEYS = [
  'merchant_owner',
  'branch_manager',
  'cashier',
  'barista',
  'accountant'
] as const;
export type MerchantRoleKey = (typeof MERCHANT_ROLE_KEYS)[number];

export const BRANCH_SCOPE_MODES = ['all_branches', 'selected_branches'] as const;
export type BranchScopeMode = (typeof BRANCH_SCOPE_MODES)[number];

export const PAYMENT_CLASSIFICATIONS = ['simulated_sandbox', 'real_external'] as const;
export type PaymentClassification = (typeof PAYMENT_CLASSIFICATIONS)[number];

export const PAYMENT_VERIFICATION_STATUSES = [
  'simulated_not_real',
  'unverified',
  'provider_evidence_received',
  'staff_verified',
  'rejected',
  'reversed'
] as const;
export type PaymentVerificationStatus = (typeof PAYMENT_VERIFICATION_STATUSES)[number];

export const PROVIDER_EVIDENCE_STATUSES = [
  'none',
  'sandbox_succeeded',
  'webhook_pending',
  'webhook_completed',
  'webhook_failed'
] as const;
export type ProviderEvidenceStatus = (typeof PROVIDER_EVIDENCE_STATUSES)[number];

export const MANUAL_PAYMENT_METHODS = ['cash', 'external_khqr', 'bank_transfer'] as const;
export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const PAYMENT_VERIFICATION_ACTIONS = [
  'verify_real',
  'record_manual',
  'reject',
  'reverse'
] as const;
export type PaymentVerificationAction = (typeof PAYMENT_VERIFICATION_ACTIONS)[number];

export const MARKETING_CONSENT_STATUSES = ['not_asked', 'opted_in', 'opted_out'] as const;
export type MarketingConsentStatus = (typeof MARKETING_CONSENT_STATUSES)[number];

export const SUPPORTED_LOCALES = ['km', 'en'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const SUPPORTED_CURRENCIES = ['USD', 'KHR'] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const PRIVACY_REQUEST_TYPES = ['export', 'deletion'] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

export const PRIVACY_REQUEST_STATUSES = [
  'requested',
  'processing',
  'completed',
  'rejected'
] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'telegram'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_STATUSES = [
  'pending',
  'sent',
  'failed',
  'skipped_consent'
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const DOMAIN1_PERMISSIONS = [
  'platform.merchants.review',
  'platform.merchants.manage',
  'platform.plans.manage',
  'platform.audit.read',
  'merchant.settings.read',
  'merchant.settings.write',
  'merchant.branches.read',
  'merchant.branches.manage',
  'merchant.branches.overrides',
  'merchant.integrations.read',
  'merchant.exchange_rates.manage',
  'merchant.team.read',
  'merchant.team.manage',
  'merchant.roles.read',
  'merchant.roles.manage',
  'catalog.read',
  'catalog.write',
  'catalog.modifiers.write',
  'catalog.availability.toggle',
  'catalog.import_export',
  'catalog.promotions.manage',
  'orders.read',
  'orders.fulfill',
  'orders.cancel',
  'orders.issue_alert',
  'orders.notes.write',
  'orders.export',
  'payments.read',
  'payments.verify',
  'payments.record_manual',
  'payments.correct',
  'reports.revenue.read',
  'customers.read',
  'customers.privacy.manage',
  'audit.read',
  'notifications.read'
] as const;
export type Domain1Permission = (typeof DOMAIN1_PERMISSIONS)[number];

export const ALLOWED_STAFF_ORDER_TRANSITIONS: Readonly<
  Partial<Record<OrderStatus, readonly OrderStatus[]>>
> = {
  paid: ['preparing', 'canceled'],
  preparing: ['ready_for_pickup', 'canceled'],
  ready_for_pickup: ['completed']
};
