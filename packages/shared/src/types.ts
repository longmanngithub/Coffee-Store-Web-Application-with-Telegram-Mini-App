import type {
  AuthMethodType,
  BranchScopeMode,
  Domain1Permission,
  ManualPaymentMethod,
  MarketingConsentStatus,
  MerchantApplicationStatus,
  MerchantRoleKey,
  MerchantStatus,
  NotificationChannel,
  NotificationStatus,
  OptionSelectionType,
  OrderActorType,
  OrderStatus,
  PaymentClassification,
  PaymentProvider,
  PaymentStatus,
  PaymentVerificationAction,
  PaymentVerificationStatus,
  Platform,
  PlatformRole,
  PrivacyRequestStatus,
  PrivacyRequestType,
  ProviderEvidenceStatus,
  SaasSubscriptionStatus,
  StaffRole,
  SupportedCurrency,
  SupportedLocale,
  TemperatureMode,
  UserRole
} from './enums.js';

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  };
}

export interface StoreSettingsDto {
  storeName: string;
  tagline: string;
  pickupAddress: string;
  pickupInstructions: string;
  operatingHoursText: string;
  isOpen: boolean;
  currency: string;
  updatedAt: string;
  merchantId?: string;
  merchantSlug?: string;
  baseCurrency?: SupportedCurrency;
  checkoutCurrencies?: SupportedCurrency[];
  exchangeRateKhrPerUsd?: number;
  khrRoundingStep?: number;
  defaultLocale?: SupportedLocale;
  translationsJson?: Record<string, unknown> | null;
  subscriptionStatus?: SaasSubscriptionStatus;
}

export interface PickupLocationDto {
  id: string;
  slug: string;
  name: string;
  district: string;
  address: string;
  pickupInstructions: string;
  operatingHoursText: string;
  latitude: number;
  longitude: number;
  isOpen: boolean;
  isDefault: boolean;
  sortOrder: number;
  merchantId?: string;
  translationsJson?: Record<string, unknown> | null;
}

export interface CategoryDto {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  merchantId?: string;
  translationsJson?: Record<string, unknown> | null;
}

export interface OptionValueDto {
  id: string;
  optionGroupId: string;
  code: string;
  label: string;
  priceDeltaCents: number;
  onlyWhenIced: boolean;
  isAvailable: boolean;
  sortOrder: number;
  translationsJson?: Record<string, unknown> | null;
}

export interface OptionGroupDto {
  id: string;
  code: string;
  name: string;
  selectionType: OptionSelectionType;
  isRequired: boolean;
  onlyWhenIced: boolean;
  defaultOptionValueId: string | null;
  sortOrder: number;
  values: OptionValueDto[];
  translationsJson?: Record<string, unknown> | null;
}

export interface ProductSummaryDto {
  id: string;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  slug: string;
  name: string;
  description: string;
  imagePath: string | null;
  basePriceCents: number;
  currency: string;
  temperatureMode: TemperatureMode;
  isAvailable: boolean;
  isArchived: boolean;
  sortOrder: number;
  merchantId?: string;
  translationsJson?: Record<string, unknown> | null;
}

export interface ProductDetailDto extends ProductSummaryDto {
  optionGroups: OptionGroupDto[];
}

export interface PromoBannerDto {
  id: string;
  merchantId?: string;
  slug: string;
  imagePath: string | null;
  alt: string;
  subtitle?: string | null;
  ctaLabel: string;
  ctaAriaLabel: string;
  theme: 'espresso' | 'cream';
  actionType: 'category' | 'link';
  actionTarget: string;
  isActive?: boolean;
  sortOrder: number;
  startsAt?: string | null;
  endsAt?: string | null;
  translationsJson?: Record<string, unknown> | null;
}

export interface MenuResponseDto {
  store: StoreSettingsDto;
  locations: PickupLocationDto[];
  categories: CategoryDto[];
  products: ProductSummaryDto[];
  banners?: PromoBannerDto[];
}

export interface CartItemOptionDto {
  optionValueId: string;
  groupCode: string;
  groupName: string;
  label: string;
  priceDeltaCents: number;
}

export interface CartItemDto {
  id: string;
  productId: string;
  productSlug: string;
  productName: string;
  imagePath: string | null;
  quantity: number;
  basePriceCents: number;
  unitTotalCents: number;
  lineTotalCents: number;
  specialInstructions: string | null;
  isValid: boolean;
  unavailableReason: string | null;
  options: CartItemOptionDto[];
}

export interface CartDto {
  id: string;
  currency: string;
  items: CartItemDto[];
  subtotalCents: number;
  totalItemsCount: number;
}

export interface OrderItemOptionDto {
  id: string;
  groupName: string;
  optionLabel: string;
  priceDeltaCents: number;
}

export interface OrderItemDto {
  id: string;
  productId: string | null;
  productName: string;
  basePriceCents: number;
  quantity: number;
  unitTotalCents: number;
  lineTotalCents: number;
  specialInstructions: string | null;
  options: OrderItemOptionDto[];
}

export interface PaymentSummaryDto {
  id: string;
  provider: PaymentProvider;
  stripePaymentIntentId: string | null;
  cutluyPaymentId: string | null;
  checkoutUrl: string | null;
  qrString: string | null;
  amountCents: number;
  currency: string;
  status: PaymentStatus;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  paymentClassification?: PaymentClassification;
  verificationStatus?: PaymentVerificationStatus;
  providerEvidenceStatus?: ProviderEvidenceStatus;
  providerEvidenceAt?: string | null;
  verifiedByUserId?: string | null;
  verifiedAt?: string | null;
  externalReference?: string | null;
}

export interface OrderStatusEventDto {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actorType: OrderActorType;
  note: string | null;
  createdAt: string;
}

export interface OrderDto {
  id: string;
  orderNumber: string;
  customerId: string;
  sourcePlatform: Platform;
  pickupName: string;
  contactPhone: string | null;
  customerEmail?: string | null;
  customerTelegramUsername?: string | null;
  customerAllowsTelegramDm?: boolean;
  pickupLocationId: string | null;
  pickupLocationName: string | null;
  pickupLocationAddress: string | null;
  status: OrderStatus;
  cancelReason: string | null;
  subtotalCents: number;
  totalCents: number;
  currency: string;
  paidAt: string | null;
  estimatedPrepMinutes: number | null;
  estimatedReadyAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: OrderItemDto[];
  latestPayment: PaymentSummaryDto | null;
  statusEvents?: OrderStatusEventDto[];
  merchantId?: string;
  paymentClassification?: PaymentClassification;
  verificationStatus?: PaymentVerificationStatus;
  providerEvidenceStatus?: ProviderEvidenceStatus;
  providerEvidenceAt?: string | null;
  verifiedByUserId?: string | null;
  verifiedAt?: string | null;
  checkoutCurrency?: SupportedCurrency;
  checkoutTotalMinor?: number;
  exchangeRateKhrPerUsd?: number | null;
  isGuestOrder?: boolean;
}

export interface PaymentIntentResponseDto {
  paymentId: string;
  paymentIntentId: string;
  clientSecret: string;
  amountCents: number;
  currency: string;
  sandbox: true;
}

export interface CutluyPaymentResponseDto {
  paymentId: string;
  cutluyPaymentId: string;
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  checkoutUrl: string;
  qrString: string;
}

export interface CutluyUsageDto {
  configured: boolean;
  plan: string | null;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  periodStart: string | null;
  periodEnd: string | null;
}

export interface PaymentProvidersConfigDto {
  stripeSandbox: boolean;
  cutluy: boolean;
}

export interface CustomerDto {
  id: string;
  displayName: string;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  phone: string | null;
  role: UserRole;
  platform: Platform;
  hasWebAccount: boolean;
  hasTelegramAccount: boolean;
  authMethods: AuthMethodType[];
  telegramUsername: string | null;
  allowsWriteToPm: boolean;
  isGuest?: boolean;
  preferredLocale?: SupportedLocale;
  mfaEnabled?: boolean;
  marketingConsentStatus?: MarketingConsentStatus;
  merchantMemberships?: MerchantMembershipSummaryDto[];
  platformRole?: PlatformRole | null;
}

export interface AuthProvidersDto {
  emailPassword: boolean;
  google: boolean;
  facebook: boolean;
  telegramBotUsername: string | null;
  emailOtp?: boolean;
  apple?: false;
}

export interface AccountLinkCodeDto {
  code: string;
  expiresAt: string;
  deepLinkUrl: string | null;
}

export interface TelegramLoginRequestDto {
  loginToken: string;
  deepLinkUrl: string;
  botUsername: string;
  expiresAt: string;
}

export interface TelegramLoginPollResponseDto {
  status: 'pending' | 'authenticated';
  customer?: CustomerDto;
}

export interface TelegramWidgetAuthPayload {
  id: number | string;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

export interface AdminCustomerDto {
  id: string;
  displayName: string;
  email: string | null;
  emailVerified: boolean;
  image: string | null;
  phone: string | null;
  hasWebAccount: boolean;
  hasTelegramAccount: boolean;
  authMethods: AuthMethodType[];
  telegramUserId: string | null;
  telegramUsername: string | null;
  allowsWriteToPm: boolean;
  ordersCount: number;
  paidOrdersCount: number;
  totalSpentCents: number;
  lastOrderAt: string | null;
  createdAt: string;
}

export interface AdminCustomersSummaryDto {
  totalCustomers: number;
  webCount: number;
  telegramCount: number;
  linkedCount: number;
}

export interface AdminCustomersListResponseDto {
  summary: AdminCustomersSummaryDto;
  users: AdminCustomerDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminCustomerDetailResponseDto {
  user: AdminCustomerDto;
  orders: OrderDto[];
}

export interface StaffUserDto {
  id: string;
  email: string;
  displayName: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  merchantId?: string;
  roleKey?: MerchantRoleKey | string;
  roleName?: string;
  branchScopeMode?: BranchScopeMode;
  branchIds?: string[];
  permissions?: Domain1Permission[];
  platformRole?: PlatformRole | null;
}

export interface MerchantSummaryDto {
  id: string;
  slug: string;
  name: string;
  status: MerchantStatus;
  baseCurrency: SupportedCurrency;
  checkoutCurrencies: SupportedCurrency[];
  defaultLocale: SupportedLocale;
  createdAt: string;
}

export interface MerchantMembershipSummaryDto {
  membershipId: string;
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  merchantStatus: MerchantStatus;
  roleKey: MerchantRoleKey | string;
  roleName: string;
  branchScopeMode: BranchScopeMode;
  branchIds: string[];
  permissions: Domain1Permission[];
  isActive: boolean;
  subscriptionStatus?: SaasSubscriptionStatus | null;
}

export interface MerchantApplicationDto {
  id: string;
  businessName: string;
  requestedSlug: string;
  ownerEmail: string;
  ownerName: string;
  contactPhone: string | null;
  countryCode: string;
  baseCurrency: SupportedCurrency;
  notes: string | null;
  status: MerchantApplicationStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  createdMerchantId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaasPlanDto {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyPriceUsdCents: number;
  maxBranches: number | null;
  maxStaff: number | null;
  features: Record<string, boolean>;
  isActive: boolean;
  createdAt: string;
}

export interface MerchantSubscriptionDto {
  id: string;
  merchantId: string;
  planId: string;
  planCode: string;
  planName: string;
  status: SaasSubscriptionStatus;
  effectiveFrom: string;
  expiresAt: string | null;
  graceUntil: string | null;
  branchLimitOverride: number | null;
  staffLimitOverride: number | null;
  featureOverrides: Record<string, boolean>;
  assignedByUserId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MerchantRoleMemberDto {
  membershipId: string;
  userId: string | null;
  displayName: string;
  email: string;
  branchScopeMode: BranchScopeMode;
  branchIds: string[];
  isActive: boolean;
  createdAt: string;
}

export interface MerchantRoleDto {
  id: string;
  merchantId: string;
  roleKey: string;
  name: string;
  description: string;
  color: string;
  isSystem: boolean;
  permissions: Domain1Permission[];
  memberCount?: number;
  members?: MerchantRoleMemberDto[];
  createdAt: string;
}

export interface PaymentVerificationRecordDto {
  id: string;
  merchantId: string;
  orderId: string;
  paymentId: string | null;
  action: PaymentVerificationAction;
  method: ManualPaymentMethod | 'cutluy_khqr' | null;
  classification: PaymentClassification;
  verificationStatus: PaymentVerificationStatus;
  amountCents: number;
  currency: SupportedCurrency;
  externalReference: string | null;
  note: string | null;
  actorUserId: string | null;
  actorEmail?: string | null;
  createdAt: string;
}

export interface MerchantExchangeRateDto {
  id: string;
  merchantId: string;
  fromCurrency: SupportedCurrency;
  toCurrency: SupportedCurrency;
  rate: number;
  roundingStep: number;
  effectiveAt: string;
  createdByUserId: string | null;
}

export interface NotificationDeliveryDto {
  id: string;
  merchantId: string;
  orderId: string | null;
  customerId: string | null;
  channel: NotificationChannel;
  templateKey: string;
  locale: SupportedLocale;
  status: NotificationStatus;
  attemptCount: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface AuditLogEntryDto {
  id: string;
  merchantId: string | null;
  branchId: string | null;
  actorUserId: string | null;
  actorType: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface UserSessionDto {
  id: string;
  tokenPrefix: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface MfaSetupDto {
  secret: string;
  otpauthUrl: string;
  recoveryCodes?: string[];
}

export interface PrivacyRequestDto {
  id: string;
  merchantId: string;
  customerId: string;
  requestType: PrivacyRequestType;
  status: PrivacyRequestStatus;
  reason: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface PrivacyOverviewDto {
  merchantId: string;
  customerId: string;
  marketingConsentStatus: MarketingConsentStatus;
  marketingConsentedAt: string | null;
  preferredLocale: SupportedLocale;
  isGuest: boolean;
  requests: PrivacyRequestDto[];
}

export interface PrivacyExportDto {
  exportedAt: string;
  merchantId: string;
  customer: {
    id: string;
    displayName: string;
    email: string | null;
    phone: string | null;
    telegramUsername: string | null;
    preferredLocale: SupportedLocale;
    marketingConsentStatus: MarketingConsentStatus;
    createdAt: string;
  };
  orders: Array<{
    id: string;
    orderNumber: string;
    status: OrderStatus;
    totalCents: number;
    currency: string;
    checkoutCurrency?: string;
    checkoutTotalMinor?: number;
    createdAt: string;
  }>;
  consentEvents: Array<{
    channel: string;
    status: MarketingConsentStatus;
    source: string;
    createdAt: string;
  }>;
}

export interface OpaPolicyMetadataDto {
  engine: 'open-policy-agent';
  mode: 'wasm' | 'http';
  opaUrlConfigured: boolean;
  package: string;
  policyPath: string;
  entrypoints: readonly string[];
  regoSource: string;
}

export interface OpaEvaluateDecisionDto {
  allow: boolean;
  denyCode: string | null;
  effectivePermissions: Domain1Permission[];
  legacyStaffRole: StaffRole;
  branchAllowed: boolean;
  engine: 'open-policy-agent';
  mode: 'wasm' | 'http';
}
