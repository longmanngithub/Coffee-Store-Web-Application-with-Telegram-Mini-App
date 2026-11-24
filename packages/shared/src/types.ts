import type {
  AllergenClaimStatus,
  AllergenTag,
  AlreadyRedeemedPassRefundPolicy,
  AuthMethodType,
  AvailabilityReasonCode,
  BranchDisruptionMode,
  BranchScopeMode,
  BranchThrottleStatus,
  BundleType,
  CashMovementType,
  CmsPublishStatus,
  CustomDomainVerificationStatus,
  CustomerPassStatus,
  DietaryTag,
  Domain1Permission,
  EquipmentOperationalStatus,
  EquipmentReadinessSource,
  InventoryCostStatus,
  InventoryCountStatus,
  InventoryItemType,
  InventoryLocationType,
  InventoryLotStatus,
  InventoryMovementType,
  InventoryValuationMethod,
  InventoryWasteReason,
  KdsStationCode,
  KdsTicketStatus,
  LoyaltyEarnMilestone,
  LoyaltyLedgerEntryType,
  ManualPaymentMethod,
  MarketingConsentStatus,
  MediaFolder,
  MerchantApplicationStatus,
  MerchantRoleKey,
  MerchantStatus,
  NotificationChannel,
  NotificationStatus,
  OptionSelectionType,
  OrderAcceptanceStatus,
  OrderActorType,
  OrderExceptionRecordStatus,
  OrderExceptionStatus,
  OrderExceptionType,
  OrderHandoffStatus,
  OrderPreparationStatus,
  OrderPriorityLevel,
  OrderRefundMethod,
  OrderRefundStatus,
  PassFinalizeMilestone,
  PassNoShowPolicy,
  PassPlanType,
  PassRedemptionStatus,
  PassSourceType,
  StampRewardType,
  OrderSourcePlatform,
  OrderStatus,
  PackagingItemStatus,
  PaymentClassification,
  PaymentProvider,
  PaymentStatus,
  PaymentVerificationAction,
  PaymentVerificationStatus,
  PickupCredentialStatus,
  Platform,
  PlatformRole,
  PrivacyRequestStatus,
  PrivacyRequestType,
  ProductServingAvailabilityStatus,
  ProviderEvidenceStatus,
  PurchaseOrderStatus,
  PurchaseReceiptQualityStatus,
  RecipeUnit,
  RegisterSessionStatus,
  SaasSubscriptionStatus,
  StaffRole,
  StockTransferStatus,
  SupportedCurrency,
  SupportedLocale,
  TaxTreatment,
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

export interface BranchProductOverrideDto {
  id: string;
  merchantId: string;
  branchId: string;
  productId: string;
  isAvailable: boolean | null;
  priceOverrideCents: number | null;
  updatedAt: string;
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
  maxQuantity?: number;
  maxAvailableQuantity?: number;
  allergens?: AllergenTag[];
  dietaryTags?: DietaryTag[];
  allergenClaimStatus?: AllergenClaimStatus;
  translationsJson?: Record<string, unknown> | null;
}

export interface ProductRecipeItemDto {
  id: string;
  productId: string;
  optionValueId: string | null;
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit;
  quantityPerUnit: number;
  sortOrder: number;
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
  scheduledPriceCents?: number | null;
  activePriceLabel?: string | null;
  currency: string;
  temperatureMode: TemperatureMode;
  isAvailable: boolean;
  isArchived: boolean;
  sortOrder: number;
  merchantId?: string;
  allergens?: AllergenTag[];
  dietaryTags?: DietaryTag[];
  allergenClaimStatus?: AllergenClaimStatus;
  requiredEquipmentCodes?: string[];
  taxCategoryCode?: string | null;
  availabilityReasonCode?: AvailabilityReasonCode | null;
  unavailableReason?: string | null;
  availableFromTime?: string | null;
  availableUntilTime?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  outsideAvailabilityWindow?: boolean;
  availabilityWindowLabel?: string | null;
  servingsRemaining?: number | null;
  maxOrderableQuantity?: number;
  servingStatus?: ProductServingAvailabilityStatus;
  servingAvailability?: StaffProductServingAvailabilityDto | null;
  translationsJson?: Record<string, unknown> | null;
}

export interface ProductDetailDto extends ProductSummaryDto {
  hiddenAtBranch?: boolean;
  optionGroups: OptionGroupDto[];
  recipeItems?: ProductRecipeItemDto[];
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
  quantity?: number;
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
  availabilityReasonCode?: AvailabilityReasonCode | null;
  servingsRemaining?: number | null;
  maxOrderableQuantity?: number;
  bundleId?: string | null;
  bundleInstanceKey?: string | null;
  bundleNameSnapshot?: string | null;
  bundleSlotNameSnapshot?: string | null;
  allocatedUnitPriceCents?: number | null;
  options: CartItemOptionDto[];
}

export interface CartDto {
  id: string;
  currency: string;
  branchId?: string | null;
  items: CartItemDto[];
  subtotalCents: number;
  totalItemsCount: number;
  pricingBreakdown?: CheckoutPricingBreakdownDto | null;
}

export interface OrderItemOptionDto {
  id: string;
  groupName: string;
  optionLabel: string;
  priceDeltaCents: number;
  quantity?: number;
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
  bundleId?: string | null;
  bundleInstanceKey?: string | null;
  bundleNameSnapshot?: string | null;
  bundleSlotNameSnapshot?: string | null;
  allocatedDiscountCentsSnapshot?: number;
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
  sourcePlatform: OrderSourcePlatform;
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
  discountCents?: number;
  serviceChargeCents?: number;
  exclusiveTaxCents?: number;
  inclusiveTaxCents?: number;
  tipCents?: number;
  passCoveredCents?: number;
  loyaltyDiscountCents?: number;
  pricingBreakdown?: CheckoutPricingBreakdownDto | null;
  isGuestOrder?: boolean;
  acceptanceStatus?: OrderAcceptanceStatus;
  preparationStatus?: OrderPreparationStatus;
  handoffStatus?: OrderHandoffStatus;
  exceptionStatus?: OrderExceptionStatus;
  priorityLevel?: OrderPriorityLevel;
  acceptedAt?: string | null;
  readyAt?: string | null;
  handoffCompletedAt?: string | null;
  pickupDeadlineAt?: string | null;
  noShowAt?: string | null;
  version?: number;
  pickupCredential?: OrderPickupCredentialDto | null;
  stationTickets?: KdsStationTicketDto[];
  packagingItems?: OrderPackagingItemDto[];
  assemblyReady?: boolean;
  packagingReady?: boolean;
  receiptInvoice?: OrderReceiptInvoiceDto | null;
  exceptions?: OrderExceptionDto[];
  refunds?: OrderRefundDto[];
  refundedAmountCents?: number;
  remainingVerifiedAmountCents?: number;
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

// ---------------------------------------------------------------------------
// Domain 2 — Modules 3–9 DTOs (Pricing/Taxes/Charges, Bundles, Availability,
// Media Library, Storefront CMS/SEO/Custom Domains, Discovery, Favorites & Reorder)
// ---------------------------------------------------------------------------

export interface ScheduledPriceChangeDto {
  id: string;
  merchantId: string;
  productId: string;
  productName?: string;
  branchId: string | null;
  branchName?: string | null;
  priceCents: number;
  label: string;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  createdAt: string;
}

export interface TaxCategoryDto {
  id: string;
  merchantId: string;
  code: string;
  name: string;
  rateBps: number;
  treatment: TaxTreatment;
  isSyntheticStaging: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface MerchantPricingPolicyDto {
  merchantId: string;
  defaultTaxCategoryCode: string | null;
  serviceChargeBps: number;
  serviceChargeLabel: string;
  allowTips: boolean;
  maxDiscountBpsWithoutApproval: number;
  updatedAt: string;
}

export interface PricingAdjustmentApprovalDto {
  id: string;
  merchantId: string;
  code: string;
  discountCents: number;
  reason: string;
  approvedByUserId: string;
  expiresAt: string;
  consumedOrderId: string | null;
  createdAt: string;
}

export interface CheckoutTaxLineDto {
  code: string;
  name: string;
  rateBps: number;
  treatment: TaxTreatment;
  isSyntheticStaging: boolean;
  taxableCents: number;
  taxCents: number;
}

export interface CheckoutPricingBreakdownDto {
  currency: string;
  checkoutCurrency: SupportedCurrency;
  itemsSubtotalCents: number;
  bundleSavingsCents: number;
  manualDiscountCents: number;
  adjustmentCode: string | null;
  netItemsCents: number;
  serviceChargeBps: number;
  serviceChargeLabel: string;
  serviceChargeCents: number;
  exclusiveTaxCents: number;
  inclusiveTaxCents: number;
  taxLines: CheckoutTaxLineDto[];
  tipCents: number;
  grossTotalCents?: number;
  passCoveredCents?: number;
  passDrinksCovered?: number;
  passName?: string | null;
  upgradeChargeCents?: number;
  loyaltyDiscountCents?: number;
  redeemedPoints?: number;
  totalCents: number;
  exchangeRateKhrPerUsd: number;
  khrRoundingStep: number;
  checkoutTotalMinor: number;
}

export interface ProductBundleSlotItemDto {
  id: string;
  slotId: string;
  productId: string;
  productSlug: string;
  productName: string;
  imagePath: string | null;
  basePriceCents: number;
  isDefault: boolean;
  surchargeCents: number;
  allowModifiers: boolean;
  isAvailable: boolean;
  availabilityReasonCode: AvailabilityReasonCode | null;
  unavailableReason: string | null;
  sortOrder: number;
}

export interface ProductBundleSlotDto {
  id: string;
  bundleId: string;
  slotCode: string;
  slotName: string;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  items: ProductBundleSlotItemDto[];
}

export interface ProductBundleDto {
  id: string;
  merchantId: string;
  slug: string;
  name: string;
  description: string;
  imagePath: string | null;
  bundleType: BundleType;
  bundlePriceCents: number;
  isActive: boolean;
  isAvailableNow: boolean;
  unavailableReason: string | null;
  availableFromTime: string | null;
  availableUntilTime: string | null;
  startsAt: string | null;
  endsAt: string | null;
  sortOrder: number;
  slots: ProductBundleSlotDto[];
  translationsJson?: Record<string, unknown> | null;
}

export interface ProductAvailabilityRestrictionDto {
  id: string;
  merchantId: string;
  productId: string;
  productName?: string;
  branchId: string | null;
  branchName?: string | null;
  reasonCode: string;
  note: string | null;
  untilAt: string | null;
  isActive: boolean;
  updatedAt: string;
}

export interface BranchEquipmentStatusDto {
  id: string;
  merchantId: string;
  branchId: string;
  equipmentCode: string;
  equipmentName: string;
  isOperational: boolean;
  note: string | null;
  updatedAt: string;
  operationalStatus?: EquipmentOperationalStatus;
  readinessSource?: EquipmentReadinessSource;
  manualOverrideActive?: boolean;
  manualOverrideOperational?: boolean | null;
  manualOverrideReason?: string | null;
  manualOverrideAt?: string | null;
  lastTelemetryStatus?: EquipmentOperationalStatus | null;
  lastTelemetryAt?: string | null;
  lastSequenceNum?: number;
  staleAfterSeconds?: number;
  isStale?: boolean;
  staleReason?: string | null;
  affectedProducts?: Array<{ id: string; slug: string; name: string }>;
}

export interface BranchIngredientStockDto {
  id: string;
  merchantId: string;
  branchId: string;
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit;
  onHandQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  isTrackingEnabled: boolean;
  updatedAt: string;
}

export interface PilotAvailabilityOverviewDto {
  branchId: string;
  restrictions: ProductAvailabilityRestrictionDto[];
  equipment: BranchEquipmentStatusDto[];
  ingredients: BranchIngredientStockDto[];
  productServings?: StaffProductServingAvailabilityDto[];
  openDependencies: string[];
}

export interface MediaAssetVariantsDto {
  thumb?: string;
  medium?: string;
  large?: string;
}

export interface MediaAssetDto {
  id: string;
  merchantId: string;
  folder: MediaFolder;
  title: string;
  altText: string;
  altTextKm: string | null;
  tags: string[];
  originalUrl: string;
  variants: MediaAssetVariantsDto;
  mimeType: string;
  width: number | null;
  height: number | null;
  byteSize: number | null;
  isArchived: boolean;
  referenceCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StorefrontSeoMetaDto {
  metaTitle?: string | null;
  metaDescription?: string | null;
  ogImageUrl?: string | null;
  canonicalPath?: string | null;
  noIndex?: boolean;
}

export interface StorefrontSectionDto {
  id: string;
  kind: 'hero' | 'story' | 'collection_ref' | 'hours_locations' | 'custom_html';
  heading: string;
  body: string;
  imageUrl?: string | null;
  ctaLabel?: string | null;
  ctaHref?: string | null;
}

export interface StorefrontCollectionDto {
  id: string;
  merchantId: string;
  slug: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  heroMediaAssetId: string | null;
  heroImagePath: string | null;
  productIds: string[];
  products?: ProductSummaryDto[];
  status: CmsPublishStatus;
  isVisibleNow?: boolean;
  startsAt: string | null;
  endsAt: string | null;
  seoMeta: StorefrontSeoMetaDto | null;
  sortOrder: number;
  translationsJson?: Record<string, unknown> | null;
  updatedAt: string;
}

export interface StorefrontPageDto {
  id: string;
  merchantId: string;
  slug: string;
  title: string;
  summary: string | null;
  sections: StorefrontSectionDto[];
  status: CmsPublishStatus;
  isVisibleNow?: boolean;
  startsAt: string | null;
  endsAt: string | null;
  seoMeta: StorefrontSeoMetaDto | null;
  translationsJson?: Record<string, unknown> | null;
  updatedAt: string;
}

export interface StorefrontRedirectDto {
  id: string;
  merchantId: string;
  fromPath: string;
  toPath: string;
  statusCode: 301 | 302;
  isActive: boolean;
  createdAt: string;
}

export interface MerchantCustomDomainDto {
  id: string;
  merchantId: string;
  hostname: string;
  verificationToken: string;
  verificationStatus: CustomDomainVerificationStatus;
  httpsStatus: 'pending' | 'provisioned';
  isPrimary: boolean;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StorefrontResponseDto {
  store: StoreSettingsDto;
  collections: StorefrontCollectionDto[];
  pages: StorefrontPageDto[];
  seo: StorefrontSeoMetaDto;
}

export interface DiscoveryRankingFactorDto {
  key: string;
  label: string;
  points: number;
}

export interface DiscoveryMerchantDto {
  merchantId: string;
  merchantSlug: string;
  name: string;
  tagline: string;
  isOpen: boolean;
  supportsPickup: boolean;
  supportsDelivery: boolean;
  deliveryNotice: string;
  rating: number | null;
  ratingCount: number;
  ratingStatus: 'not_yet_rated' | 'rated';
  nearestBranch: PickupLocationDto | null;
  distanceKm: number | null;
  activeBranchesCount: number;
  activeProductsCount: number;
  rankingScore: number;
  rankingFactors: DiscoveryRankingFactorDto[];
}

export interface DiscoveryProductDto {
  product: ProductSummaryDto;
  merchantId: string;
  merchantSlug: string;
  merchantName: string;
  nearestBranchId: string | null;
  nearestBranchName: string | null;
  distanceKm: number | null;
  supportsPickup: boolean;
  supportsDelivery: boolean;
  rating: number | null;
  ratingStatus: 'not_yet_rated' | 'rated';
  rankingScore: number;
  rankingFactors: DiscoveryRankingFactorDto[];
}

export interface CustomerFavoriteDto {
  id: string;
  merchantId: string;
  customerId: string;
  productId: string;
  productSlug: string;
  productName: string;
  imagePath: string | null;
  label: string;
  selectedOptions: Array<{
    optionValueId: string;
    groupName: string;
    label: string;
    quantity: number;
    priceDeltaCents: number;
    isAvailable: boolean;
  }>;
  specialInstructions: string | null;
  currentUnitTotalCents: number;
  isAvailable: boolean;
  unavailableReason: string | null;
  createdAt: string;
}

export interface ReorderChangeDto {
  type: 'price_changed' | 'option_changed' | 'item_unavailable';
  productName: string;
  message: string;
  previousUnitTotalCents?: number;
  currentUnitTotalCents?: number;
}

export interface ReorderPreviewItemDto {
  productId: string | null;
  productName: string;
  quantity: number;
  isAvailable: boolean;
  unavailableReason: string | null;
  previousUnitTotalCents: number;
  currentUnitTotalCents: number | null;
  selectedOptionLabels: string[];
}

export interface ReorderResponseDto {
  status: 'needs_review' | 'added_to_cart';
  hasChanges: boolean;
  changes: ReorderChangeDto[];
  previewItems: ReorderPreviewItemDto[];
  addedItemsCount: number;
  cart: CartDto;
}

// ---------------------------------------------------------------------------
// Domain 3 — Orders, Payments & Store Operations DTOs
// ---------------------------------------------------------------------------

export interface OrderPickupCredentialDto {
  id: string;
  orderId: string;
  branchId: string | null;
  pinCode: string | null;
  qrToken: string | null;
  status: PickupCredentialStatus;
  customerAcknowledgedAt: string | null;
  expiresAt: string;
  extendedUntilAt: string | null;
  extensionReason: string | null;
  reminderSentAt: string | null;
  consumedAt: string | null;
  consumedByUserId: string | null;
}

export interface KdsStationTicketDto {
  id: string;
  merchantId: string;
  orderId: string;
  orderNumber: string;
  orderItemId: string;
  branchId: string | null;
  stationCode: KdsStationCode;
  productName: string;
  quantity: number;
  bundleNameSnapshot: string | null;
  bundleSlotNameSnapshot: string | null;
  modifiers: string[];
  specialInstructions: string | null;
  status: KdsTicketStatus;
  priorityLevel: OrderPriorityLevel;
  version: number;
  lastMutationKey: string | null;
  slaTargetSeconds: number;
  elapsedSeconds: number;
  isOverdue: boolean;
  startedAt: string | null;
  readyAt: string | null;
  packedAt: string | null;
  createdAt: string;
}

export interface OrderPackagingItemDto {
  id: string;
  orderId: string;
  packagingCode: string;
  packagingName: string;
  requiredQty: number;
  packedQty: number;
  status: PackagingItemStatus;
  substitutePackagingCode: string | null;
  substitutePackagingName: string | null;
  stockAvailable: number | null;
  note: string | null;
  verifiedByUserId: string | null;
  updatedAt: string;
}

export interface BranchCapacityStatusDto {
  branchId: string;
  branchName: string;
  isOpen: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  pausedUntilAt: string | null;
  disruptionMode: BranchDisruptionMode;
  maxConcurrentOrders: number;
  maxActiveCupsPerWindow: number;
  windowMinutes: number;
  activeOrdersCount: number;
  activeCupsCount: number;
  loadPct: number;
  throttleStatus: BranchThrottleStatus;
  baseLeadTimeMinutes: number;
  throttleThresholdPct: number;
  throttleExtraMinutes: number;
  estimatedLeadTimeMinutes: number;
  customerFeedbackEn: string;
  customerFeedbackKm: string;
}

export interface PosCashMovementDto {
  id: string;
  sessionId: string;
  branchId: string;
  orderId: string | null;
  paymentVerificationId: string | null;
  refundId: string | null;
  passPurchaseId?: string | null;
  movementType: CashMovementType;
  amountCents: number;
  currency: SupportedCurrency;
  reason: string | null;
  actorUserId: string | null;
  createdAt: string;
}

export interface PosRegisterSessionDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  registerCode: string;
  status: RegisterSessionStatus;
  openedByUserId: string | null;
  openedAt: string;
  openingFloatCents: number;
  expectedCashCents: number;
  countedCashCents: number | null;
  discrepancyCents: number | null;
  closedByUserId: string | null;
  closedAt: string | null;
  closeNote: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  movements: PosCashMovementDto[];
}

export interface OrderReceiptInvoiceDto {
  id: string;
  merchantId: string;
  orderId: string;
  receiptNumber: string;
  invoiceNumber: string;
  documentType: 'receipt' | 'tax_invoice' | 'credit_note';
  customerTaxName: string | null;
  customerTaxId: string | null;
  paymentClassification: PaymentClassification;
  verificationStatus: PaymentVerificationStatus;
  totalCents: number;
  checkoutCurrency: SupportedCurrency;
  checkoutTotalMinor: number;
  snapshotJson: Record<string, unknown>;
  issuedByUserId: string | null;
  issuedAt: string;
}

export interface OrderExceptionDto {
  id: string;
  merchantId: string;
  orderId: string;
  branchId: string | null;
  exceptionType: OrderExceptionType;
  stageAtException: string;
  status: OrderExceptionRecordStatus;
  reason: string;
  details: Record<string, unknown>;
  requiresManagerApproval: boolean;
  requestedByUserId: string | null;
  approvedByUserId: string | null;
  resolvedAt: string | null;
  customerNotifiedAt: string | null;
  createdAt: string;
}

export interface OrderRefundDto {
  id: string;
  merchantId: string;
  orderId: string;
  paymentId: string | null;
  exceptionId: string | null;
  refundNumber: string;
  amountCents: number;
  currency: SupportedCurrency;
  refundMethod: OrderRefundMethod;
  classification: PaymentClassification;
  status: OrderRefundStatus;
  externalReference: string | null;
  reason: string;
  requestedByUserId: string | null;
  approvedByUserId: string | null;
  verifiedByUserId: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface PaymentReconciliationSummaryDto {
  branchId: string | null;
  verifiedCashCents: number;
  verifiedExternalKhqrCents: number;
  verifiedCutluyKhqrCents: number;
  totalVerifiedRealRevenueCents: number;
  refundedRealCents: number;
  netVerifiedRealRevenueCents: number;
  awaitingVerificationCents: number;
  excludedSandboxCount: number;
  excludedSandboxCents: number;
  verifiedLedgerEntryCount: number;
  duplicateLedgerEntriesDetected: number;
  invoicesIssuedCount: number;
  drinkSalesCashCents?: number;
  drinkSalesExternalKhqrCents?: number;
  drinkSalesCutluyKhqrCents?: number;
  drinkSalesVerifiedCents?: number;
  drinkSalesRefundedCents?: number;
  netDrinkSalesCents?: number;
  prepaidPassCashCents?: number;
  prepaidPassExternalKhqrCents?: number;
  prepaidPassCutluyKhqrCents?: number;
  prepaidPassVerifiedCents?: number;
  prepaidPassRefundedCashCents?: number;
  prepaidPassRefundedExternalKhqrCents?: number;
  prepaidPassRefundedCutluyKhqrCents?: number;
  prepaidPassRefundedCents?: number;
  netPrepaidPassCents?: number;
  prepaidPassAwaitingVerificationCents?: number;
  refundedCashCents?: number;
  refundedExternalKhqrCents?: number;
  refundedCutluyKhqrCents?: number;
  netVerifiedCashCents?: number;
  netVerifiedQrCents?: number;
  ambiguousLegacyPassSettlementsCount?: number;
}


// ---------------------------------------------------------------------------
// Domain 4 — Inventory, Procurement & Equipment DTOs
// ---------------------------------------------------------------------------

export interface InventoryPolicyDto {
  merchantId: string;
  valuationMethod: InventoryValuationMethod;
  valuationPolicyStatus: string;
  unpaidOrderExpiryMinutes: number | null;
  defaultTelemetryStaleSeconds: number;
  failClosedOnStaleTelemetry: boolean;
  updatedByUserId: string | null;
  updatedAt: string;
}

export interface InventoryLocationDto {
  id: string;
  merchantId: string;
  branchId: string | null;
  locationCode: string;
  name: string;
  locationType: InventoryLocationType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItemDto {
  id: string;
  merchantId: string;
  itemCode: string;
  name: string;
  nameKm: string | null;
  itemType: InventoryItemType;
  baseUnit: RecipeUnit;
  reorderPoint: number;
  parLevel: number;
  defaultUnitCostMicroCents: number;
  weightedAvgCostMicroCents: number;
  costStatus: InventoryCostStatus;
  isLotTracked: boolean;
  isActive: boolean;
  updatedAt: string;
}

export interface InventoryLotDto {
  id: string;
  merchantId: string;
  locationId: string;
  branchId: string | null;
  itemId: string;
  itemCode: string;
  itemName?: string;
  unit?: RecipeUnit;
  lotNumber: string;
  sourceType: string;
  sourceReferenceId: string | null;
  receivedAt: string;
  manufacturedAt: string | null;
  expiresAt: string | null;
  status: InventoryLotStatus;
  effectiveStatus: InventoryLotStatus;
  initialQuantity: number;
  quantityOnHand: number;
  quantityReserved: number;
  availableQuantity: number;
  unitCostMicroCents: number;
  costStatus: InventoryCostStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovementDto {
  id: string;
  merchantId: string;
  locationId: string;
  branchId: string | null;
  itemId: string;
  itemCode: string;
  lotId: string | null;
  lotNumber?: string | null;
  orderId: string | null;
  movementType: InventoryMovementType;
  quantityDelta: number;
  reservedDelta: number;
  resultingOnHand: number;
  resultingReserved: number;
  unitCostMicroCents: number;
  totalCostCents: number;
  valuationMethod: InventoryValuationMethod;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  actorUserId: string | null;
  createdAt: string;
}

export interface OrderInventoryAllocationDto {
  id: string;
  orderId: string;
  branchId: string;
  itemCode: string;
  lotId: string | null;
  sourceKind: 'ingredient' | 'packaging';
  reservedQuantity: number;
  consumedQuantity: number;
  wastedQuantity: number;
  unitCostMicroCentsSnapshot: number;
  valuationMethodSnapshot: InventoryValuationMethod;
  reconciledFromPrototype: boolean;
  updatedAt: string;
}

export interface BranchInventoryLedgerResponseDto {
  branch: { id: string; name: string };
  location: InventoryLocationDto | null;
  policy: InventoryPolicyDto;
  stocks: BranchIngredientStockDto[];
  items: InventoryItemDto[];
  lots: InventoryLotDto[];
  movements: InventoryMovementDto[];
  ledgerEntries: Array<{
    id: string;
    action: string;
    orderId: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
  reconciliation: InventoryReconciliationReportDto;
  productServings?: StaffProductServingAvailabilityDto[];
}

export interface SupplierDto {
  id: string;
  merchantId: string;
  code: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  leadTimeDays: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPriceHistoryDto {
  id: string;
  merchantId: string;
  supplierId: string;
  supplierName?: string;
  itemId: string;
  itemCode: string;
  itemName?: string;
  unit: RecipeUnit;
  unitCostMicroCents: number;
  currency: SupportedCurrency;
  minOrderQty: number;
  effectiveFrom: string;
  sourcePoId: string | null;
  createdAt: string;
}

export interface ReplenishmentSuggestionDto {
  locationId: string;
  branchId: string | null;
  locationName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  itemType: InventoryItemType;
  unit: RecipeUnit;
  onHandQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  inTransitQuantity: number;
  reorderPoint: number;
  parLevel: number;
  suggestedOrderQuantity: number;
  preferredSupplierId: string | null;
  preferredSupplierName: string | null;
  lastUnitCostMicroCents: number | null;
}

export interface PurchaseOrderLineDto {
  id: string;
  purchaseOrderId: string;
  itemId: string;
  itemCode: string;
  itemNameSnapshot: string;
  unit: RecipeUnit;
  orderedQuantity: number;
  receivedQuantity: number;
  rejectedQuantity: number;
  remainingQuantity: number;
  unitCostMicroCents: number;
  lineTotalCents: number;
}

export interface PurchaseReceiptLineDto {
  id: string;
  receiptId: string;
  poLineId: string;
  itemCode: string;
  receivedQuantity: number;
  rejectedQuantity: number;
  qualityStatus: PurchaseReceiptQualityStatus;
  discrepancyReason: string | null;
  lotNumber: string;
  lotId: string | null;
  expiresAt: string | null;
  unitCostMicroCents: number;
}

export interface PurchaseReceiptDto {
  id: string;
  purchaseOrderId: string;
  receiptNumber: string;
  idempotencyKey: string;
  supplierInvoiceRef: string | null;
  notes: string | null;
  receivedByUserId: string | null;
  receivedAt: string;
  lines: PurchaseReceiptLineDto[];
}

export interface PurchaseOrderDto {
  id: string;
  merchantId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  destinationLocationId: string;
  destinationLocationName: string;
  branchId: string | null;
  status: PurchaseOrderStatus;
  currency: SupportedCurrency;
  subtotalCents: number;
  notes: string | null;
  requestedByUserId: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lines: PurchaseOrderLineDto[];
  receipts: PurchaseReceiptDto[];
}

export interface StockTransferLineDto {
  id: string;
  transferId: string;
  itemId: string;
  itemCode: string;
  itemNameSnapshot: string;
  unit: RecipeUnit;
  sourceLotId: string;
  lotNumberSnapshot: string;
  expiresAtSnapshot: string | null;
  unitCostMicroCentsSnapshot: number;
  requestedQuantity: number;
  approvedQuantity: number;
  dispatchedQuantity: number;
  inTransitQuantity: number;
  receivedQuantity: number;
  discrepancyQuantity: number;
  discrepancyReason: string | null;
  destinationLotId: string | null;
}

export interface StockTransferDto {
  id: string;
  merchantId: string;
  transferNumber: string;
  sourceLocationId: string;
  sourceLocationName: string;
  sourceBranchId: string | null;
  destinationLocationId: string;
  destinationLocationName: string;
  destinationBranchId: string | null;
  status: StockTransferStatus;
  notes: string | null;
  requestedByUserId: string | null;
  approvedByUserId: string | null;
  dispatchedByUserId: string | null;
  receivedByUserId: string | null;
  approvedAt: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lines: StockTransferLineDto[];
}

export interface PreparedBatchInputDto {
  id: string;
  batchId: string;
  itemId: string;
  itemCode: string;
  itemNameSnapshot: string;
  lotId: string;
  lotNumberSnapshot: string;
  unit: RecipeUnit;
  quantityUsed: number;
  unitCostMicroCentsSnapshot: number;
  totalCostCents: number;
}

export interface PreparedBatchDto {
  id: string;
  merchantId: string;
  batchNumber: string;
  locationId: string;
  branchId: string | null;
  outputItemId: string;
  outputItemCode: string;
  outputItemName: string;
  outputUnit: RecipeUnit;
  outputLotId: string | null;
  outputLotNumber: string;
  expectedOutputQuantity: number;
  actualOutputQuantity: number;
  yieldPct: number;
  totalInputCostCents: number;
  outputUnitCostMicroCents: number;
  valuationMethod: InventoryValuationMethod;
  expiresAt: string | null;
  notes: string | null;
  producedByUserId: string | null;
  producedAt: string;
  inputs: PreparedBatchInputDto[];
}

export interface InventoryWasteRecordDto {
  id: string;
  merchantId: string;
  locationId: string;
  branchId: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  lotId: string | null;
  orderId: string | null;
  batchId: string | null;
  reason: InventoryWasteReason;
  quantity: number;
  unit: RecipeUnit;
  unitCostMicroCents: number;
  totalCostCents: number;
  alreadyDeductedFromStock: boolean;
  notes: string | null;
  actorUserId: string | null;
  createdAt: string;
}

export interface InventoryCountLineDto {
  id: string;
  countId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  lotId: string | null;
  lotNumber: string | null;
  unit: RecipeUnit;
  expectedQuantity: number;
  countedQuantity: number;
  varianceQuantity: number;
  unitCostMicroCents: number;
  varianceCostCents: number;
  note: string | null;
}

export interface InventoryCountSessionDto {
  id: string;
  merchantId: string;
  countNumber: string;
  locationId: string;
  locationName: string;
  branchId: string | null;
  status: InventoryCountStatus;
  notes: string | null;
  countedByUserId: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lines: InventoryCountLineDto[];
}

export interface InventoryCostAdjustmentDto {
  id: string;
  merchantId: string;
  locationId: string | null;
  itemId: string;
  itemCode: string;
  lotId: string | null;
  previousUnitCostMicroCents: number;
  newUnitCostMicroCents: number;
  reason: string;
  actorUserId: string | null;
  createdAt: string;
}

export interface ProductDirectCostBreakdownDto {
  productId: string;
  productName: string;
  basePriceCents: number;
  valuationMethod: InventoryValuationMethod;
  valuationPolicyStatus: string;
  totalDirectCostCents: number;
  grossMarginCents: number;
  grossMarginPct: number | null;
  hasUnresolvedCosts: boolean;
  unresolvedItems: string[];
  costingRelationshipNote?: string;
  lines: Array<{
    sourceKind: 'base_recipe' | 'modifier_recipe' | 'packaging';
    itemCode: string;
    itemName: string;
    unit: RecipeUnit;
    quantity: number;
    unitCostMicroCents: number;
    lineCostCents: number;
    costStatus: InventoryCostStatus;
  }>;
}

export interface UsageAndYieldReportDto {
  branchId: string | null;
  valuationMethod: InventoryValuationMethod;
  expectedIngredientUsage: Array<{
    itemCode: string;
    unit: RecipeUnit;
    expectedQuantity: number;
    consumedQuantity: number;
    wastedQuantity: number;
    varianceQuantity: number;
  }>;
  batchYields: Array<{
    batchNumber: string;
    outputItemCode: string;
    expectedOutputQuantity: number;
    actualOutputQuantity: number;
    yieldPct: number;
    totalInputCostCents: number;
  }>;
  wasteSummaryByReason: Array<{
    reason: InventoryWasteReason;
    recordCount: number;
    totalQuantity: number;
    totalCostCents: number;
  }>;
}

export interface InventoryReconciliationReportDto {
  locationId: string | null;
  branchId: string | null;
  totalLotsChecked: number;
  totalItemsChecked: number;
  discrepanciesCount: number;
  valuationMethod?: InventoryValuationMethod;
  valuationPolicyStatus?: string;
  unresolvedOpeningLotsCount?: number;
  ambiguousOpeningLayersCount?: number;
  totalReceiptCostCents?: number;
  totalConsumedCostCents?: number;
  endingValuationCostCents?: number;
  discrepancies: Array<{
    locationId: string;
    itemCode: string;
    lotId: string | null;
    expectedOnHand: number;
    actualOnHand: number;
    expectedReserved: number;
    actualReserved: number;
    detail: string;
  }>;
}

export interface EquipmentTelemetryEventDto {
  id: string;
  merchantId: string;
  branchId: string;
  equipmentCode: string;
  eventId: string;
  source: EquipmentReadinessSource;
  operationalStatus: EquipmentOperationalStatus;
  sequenceNum: number;
  observedAt: string;
  receivedAt: string;
  processingOutcome: string;
  metrics: Record<string, unknown>;
}

export interface EquipmentBranchOverviewDto {
  branchId: string;
  branchName: string;
  hardwareVerificationStatus: 'simulated_software_verified_awaiting_live_hardware';
  telemetryPolicy: {
    defaultStaleSeconds: number;
    failClosedOnStaleTelemetry: boolean;
    manualOverridePrecedence: string;
  };
  equipment: BranchEquipmentStatusDto[];
  recentEvents: EquipmentTelemetryEventDto[];
}

export interface ServingIngredientStockInput {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit | string;
  onHandQuantity: number;
  reservedQuantity: number;
  availableQuantity?: number;
  isTrackingEnabled: boolean;
}

export interface ServingRecipeItemInput {
  id?: string;
  productId?: string;
  optionValueId?: string | null;
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit | string;
  quantityPerUnit: number;
  sortOrder?: number;
}

export interface ProductIngredientServingBreakdownDto {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit | string;
  requiredPerServing: number;
  isTracked: boolean;
  availableQuantity: number | null;
  possibleServings: number | null;
}

export interface StaffProductServingAvailabilityDto {
  productId: string;
  productSlug?: string;
  productName: string;
  categoryName?: string;
  servingStatus: ProductServingAvailabilityStatus;
  servingsRemaining: number | null;
  maxOrderableQuantity: number;
  limitingIngredientCode: string | null;
  limitingIngredientName: string | null;
  untrackedIngredientCodes: string[];
  untrackedIngredientNames: string[];
  statusSummary: string;
  isEstimateUntilReserved: true;
  ingredientBreakdowns: ProductIngredientServingBreakdownDto[];
}

export interface LoyaltyProgramConfigDto {
  merchantId: string;
  policyApprovalStatus: 'configured_staging_pending_approval' | 'approved_live';
  isEnabled: boolean;
  pointsPerDollar: number;
  stampsPerEligibleDrink: number;
  stampsForReward: number;
  pointValueCents: number;
  minRedeemPoints: number;
  maxRedeemPctBps: number;
  pointsExpiryDays: number | null;
  earnMilestone: LoyaltyEarnMilestone;
  passFinalizeMilestone: PassFinalizeMilestone;
  noShowPolicy: PassNoShowPolicy;
  allowPassCarryover: boolean;
  maxCarryoverDrinks: number;
  alreadyRedeemedPassRefundPolicy: AlreadyRedeemedPassRefundPolicy;
  eligibleCategorySlugs: string[];
  eligibleBranchIds: string[];
  stampRewardType: StampRewardType;
  stampRewardLabel: string;
  stampRewardLabelKm: string | null;
  stampRewardCapCents: number;
  stampRewardValidityDays: number;
  stampRewardBonusPoints: number;
  updatedByUserId: string | null;
  updatedAt: string;
}

export interface LoyaltyTierDto {
  id: string;
  merchantId: string;
  code: string;
  name: string;
  nameKm: string | null;
  minLifetimePoints: number;
  earnMultiplierBps: number;
  perksSummary: string | null;
  perksSummaryKm: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface LoyaltyLedgerEntryDto {
  id: string;
  merchantId: string;
  customerId: string;
  orderId: string | null;
  paymentId: string | null;
  refundId: string | null;
  branchId: string | null;
  actorUserId: string | null;
  entryType: LoyaltyLedgerEntryType;
  pointsDelta: number;
  stampsDelta: number;
  balanceAfterPoints: number;
  balanceAfterStamps: number;
  reason: string;
  createdAt: string;
}

export interface PassPlanDto {
  id: string;
  merchantId: string;
  code: string;
  name: string;
  nameKm: string | null;
  description: string | null;
  descriptionKm: string | null;
  planType: PassPlanType;
  priceCents: number;
  currency: string;
  totalDrinks: number;
  maxDrinksPerDay: number | null;
  maxDrinksPerOrder: number | null;
  validityDays: number;
  coveredUnitCapCents: number;
  eligibleCategorySlugs: string[];
  eligibleProductIds: string[];
  eligibleBranchIds: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PassTermsSnapshotDto {
  planId: string;
  code: string;
  name: string;
  nameKm: string | null;
  planType: PassPlanType;
  totalDrinks: number;
  maxDrinksPerDay: number | null;
  maxDrinksPerOrder: number | null;
  validityDays: number;
  coveredUnitCapCents: number;
  eligibleCategorySlugs: string[];
  eligibleProductIds: string[];
  eligibleBranchIds: string[];
  carryoverAppliedDrinks: number;
}

export interface PassPurchaseTermsSnapshotDto {
  planId: string;
  code: string;
  name: string;
  nameKm: string | null;
  planType: PassPlanType;
  priceCents: number;
  currency: string;
  totalDrinks: number;
  maxDrinksPerDay: number | null;
  maxDrinksPerOrder: number | null;
  validityDays: number;
  coveredUnitCapCents: number;
  eligibleCategorySlugs: string[];
  eligibleProductIds: string[];
  eligibleBranchIds: string[];
  capturedAt: string;
}

export type SettlementReviewStatus = 'ok' | 'ambiguous_legacy_review_required';
export type CanonicalSettlementProvider = 'cash' | 'external_khqr' | 'cutluy' | 'bank_transfer';

export interface CustomerPassPurchaseDto {
  id: string;
  merchantId: string;
  customerId: string;
  customerName?: string | null;
  planId: string;
  planName: string;
  branchId: string | null;
  branchName?: string | null;
  renewedFromPassId: string | null;
  paymentMethod: 'cash' | 'external_khqr' | 'cutluy_khqr';
  paymentClassification: 'real_external';
  verificationStatus: 'unverified' | 'staff_verified' | 'rejected' | 'refunded';
  providerEvidenceStatus: 'none' | 'webhook_scanned' | 'webhook_completed';
  amountCents: number;
  currency: string;
  externalReference: string | null;
  settlementKey?: string | null;
  settlementReviewStatus?: SettlementReviewStatus;
  settlementReviewReason?: string | null;
  termsSnapshot?: PassPurchaseTermsSnapshotDto | null;
  verifiedByUserId: string | null;
  verifiedAt: string | null;
  refundedByUserId: string | null;
  refundedAt: string | null;
  refundReason: string | null;
  refundMethod?: 'cash' | 'external_khqr' | 'cutluy_khqr' | null;
  refundExternalReference?: string | null;
  refundSettlementKey?: string | null;
  refundReviewStatus?: SettlementReviewStatus;
  refundReviewReason?: string | null;
  cashMovementId?: string | null;
  refundCashMovementId?: string | null;
  grantedPassId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerPassDto {
  id: string;
  merchantId: string;
  customerId: string;
  planId: string | null;
  purchaseId: string | null;
  sourceType?: PassSourceType;
  settlementKey?: string | null;
  planName: string;
  status: CustomerPassStatus;
  totalDrinks: number;
  reservedDrinks: number;
  redeemedDrinks: number;
  availableDrinks: number;
  carryoverDrinks: number;
  termsSnapshot: PassTermsSnapshotDto;
  issuedAt: string;
  expiresAt: string;
  updatedAt: string;
}

export interface PassRedemptionDto {
  id: string;
  merchantId: string;
  passId: string;
  orderId: string;
  orderNumber?: string | null;
  customerId: string;
  branchId: string | null;
  drinksCount: number;
  coveredAmountCents: number;
  upgradeChargeCents: number;
  status: PassRedemptionStatus;
  reservedAt: string;
  finalizedAt: string | null;
  releasedAt: string | null;
  forfeitedAt: string | null;
  reversedAt?: string | null;
  notes: string | null;
}

export interface StampRewardOfferDto {
  isAvailable: boolean;
  stampsRequired: number;
  rewardType: StampRewardType;
  label: string;
  labelKm: string | null;
  capCents: number;
  validityDays: number;
  bonusPoints: number;
  isStagingFixture: boolean;
}

export interface CustomerLoyaltySummaryDto {
  customerId: string;
  merchantId: string;
  config: LoyaltyProgramConfigDto;
  liveGateBlocked?: boolean;
  stampRewardOffer?: StampRewardOfferDto | null;
  pointsBalance: number;
  reservedPoints: number;
  availablePoints: number;
  lifetimePointsEarned: number;
  stampsBalance: number;
  lifetimeStampsEarned: number;
  stampsUntilReward: number;
  currentTier: LoyaltyTierDto | null;
  nextTier: LoyaltyTierDto | null;
  pointsToNextTier: number;
  pointsExpiresAt: string | null;
  tiers: LoyaltyTierDto[];
  passes: CustomerPassDto[];
  pendingPurchases: CustomerPassPurchaseDto[];
  ledgerEntries: LoyaltyLedgerEntryDto[];
  redemptions: PassRedemptionDto[];
}

export interface LoyaltyRedemptionPreviewDto {
  passId: string | null;
  passName: string | null;
  passDrinksRequested: number;
  passDrinksCovered: number;
  eligibleItemCount: number;
  passCoveredCents: number;
  modifierAndSizeUpgradeCents: number;
  redeemedPoints: number;
  loyaltyDiscountCents: number;
  originalTotalCents: number;
  netTotalCents: number;
  requiresRealPaymentVerification: boolean;
  passOnlyZeroSale: boolean;
  warnings: string[];
  lineBreakdowns: Array<{
    productId: string;
    productName: string;
    quantity: number;
    drinksCovered: number;
    coveredCents: number;
    upgradeChargeCents: number;
    ineligibleReason: string | null;
  }>;
}
