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
  CodStatus,
  CustomDomainVerificationStatus,
  CustomerPassStatus,
  DeliveryAssignmentStatus,
  DeliveryFeeType,
  DeliveryZoneType,
  DietaryTag,
  DiscountScopeType,
  DiscountType,
  Domain1Permission,
  DriverAvailabilityStatus,
  DriverDocumentType,
  DriverExpenseCategory,
  DriverExpenseStatus,
  EquipmentOperationalStatus,
  EquipmentReadinessSource,
  FulfillmentMode,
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
  ChecklistRecurrenceRule,
  ChecklistReviewAction,
  ChecklistRunStatus,
  ChecklistType,
  InspectionOutcome,
  LeaveRequestStatus,
  LeaveType,
  MaintenanceTaskType,
  PackagingItemStatus,
  PaymentClassification,
  PaymentProvider,
  PaymentStatus,
  PaymentVerificationAction,
  PaymentVerificationStatus,
  PerformanceReviewType,
  PerformanceReviewVisibility,
  PickupCredentialStatus,
  Platform,
  PlatformRole,
  PrivacyRequestStatus,
  PrivacyRequestType,
  PrivateMediaBranchOwnershipStatus,
  PrivateMediaMigrationStep,
  PrivateMediaStorageMode,
  ProductServingAvailabilityStatus,
  ProviderEvidenceStatus,
  PurchaseOrderStatus,
  PurchaseReceiptQualityStatus,
  RecipeRuleType,
  RecipeUnit,
  RegisterSessionStatus,
  RepairTicketPriority,
  RepairTicketStatus,
  SaasSubscriptionStatus,
  ShiftStatus,
  ShiftSwapStatus,
  SkillProficiencyLevel,
  StaffGoalStatus,
  StaffOperationalAlertType,
  StaffOpsPolicyApprovalStatus,
  StaffRole,
  StockTransferStatus,
  SupportedCurrency,
  SupportedLocale,
  TaxTreatment,
  TemperatureMode,
  TimeEntryStatus,
  TimePunchSource,
  TimePunchType,
  TimesheetExportBatchComposition,
  TimesheetExportItemKind,
  TimesheetOverlapReviewStatus,
  TimesheetStatus,
  TipAllocationMethod,
  TipPoolStatus,
  TrainingAssignmentStatus,
  TrainingCategory,
  TrackingFreshnessState,
  UserRole,
  VehicleStatus,
  VehicleType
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
  ruleType?: RecipeRuleType;
  ingredientSlot?: string | null;
  scaleFactor?: number | null;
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
  discountedPriceCents?: number | null;
  activeDiscount?: {
    id: string;
    name: string;
    discountType: DiscountType;
    valueBps: number;
    valueCents: number;
    badgeLabel: string;
  } | null;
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
  fulfillmentMode?: FulfillmentMode;
  deliveryFeeCents?: number;
  deliveryDistanceKm?: number | null;
  deliveryZoneNameSnapshot?: string | null;
  deliveryAddressSnapshot?: DeliveryAddressSnapshotDto | null;
  deliveryStatus?: DeliveryAssignmentStatus | null;
  deliveryAssignment?: DeliveryAssignmentDto | null;
  deliveryPinCode?: string | null;
  deliveryPinExpiresAt?: string | null;
  deliveryPinStatus?: 'active' | 'consumed' | 'expired' | 'superseded' | 'locked' | null;
  isCod?: boolean;
  codAmountCents?: number;
  codStatus?: CodStatus;
  codCollectedAt?: string | null;
  codCollectedAmountCents?: number | null;
  codSettledAt?: string | null;
  codNotes?: string | null;
}

export interface PaymentIntentResponseDto {
  paymentId: string;
  paymentIntentId: string;
  clientSecret: string;
  amountCents: number;
  currency: string;
  sandbox: true;
}

export interface StripeCheckoutSessionResponseDto {
  paymentId: string;
  sessionId: string;
  clientSecret: string;
  amountCents: number;
  currency: string;
  sandbox: boolean;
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

export interface CheckoutStripeSessionResponseDto {
  checkoutSessionId: string;
  paymentId: string;
  sessionId: string;
  clientSecret: string;
  amountCents: number;
  currency: string;
  sandbox: boolean;
}

export interface CheckoutCutluySessionResponseDto {
  checkoutSessionId: string;
  paymentId: string;
  cutluyPaymentId: string;
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  checkoutUrl: string;
  qrString: string;
}

export interface CheckoutSessionStatusDto {
  session: {
    id: string;
    provider: 'stripe' | 'cutluy';
    status: PaymentStatus | 'completed';
    amountCents: number;
    currency: string;
    checkoutUrl: string | null;
    qrString: string | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    orderId: string | null;
  };
  order: OrderDto | null;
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
  stripePublishableKey?: string | null;
  cutluy: boolean;
  cod?: boolean;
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

export type ThirdPartyAuthProvider = 'google' | 'facebook' | 'telegram';

export interface ThirdPartyProfilePictureDto {
  provider: ThirdPartyAuthProvider;
  imageUrl: string | null;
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
  avatarUrl?: string | null;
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
  branchName?: string | null;
  actorUserId: string | null;
  actorEmail?: string | null;
  actorName?: string | null;
  actorType: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface StaffAuditLogsResponseDto {
  logs: AuditLogEntryDto[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  availableActions: string[];
  availableTargetTypes: string[];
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
  menuDiscountCents?: number;
  appliedMenuDiscounts?: AppliedMenuDiscountDto[];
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
  deliveryFeeCents?: number;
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
  defaultOptionValueIds?: string[];
  unlockedOptionGroupIds?: string[];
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
  maintenanceRestrictionActive?: boolean;
  maintenanceRestrictionReason?: string | null;
  activeMaintenanceTicketId?: string | null;
  assetTag?: string | null;
  serialNumber?: string | null;
  modelName?: string | null;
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
  imagePath?: string | null;
  itemType?: InventoryItemType;
  reorderPoint?: number;
  parLevel?: number;
  defaultUnitCostMicroCents?: number;
  notes?: string;
  allergenTags?: string[];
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
  altTextKh: string | null;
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
  customerFeedbackKh: string;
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
  verifiedStripeCents?: number;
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
  drinkSalesStripeCents?: number;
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
  refundedStripeCents?: number;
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
  nameKh: string | null;
  itemType: InventoryItemType;
  baseUnit: RecipeUnit;
  reorderPoint: number;
  parLevel: number;
  defaultUnitCostMicroCents: number;
  weightedAvgCostMicroCents: number;
  costStatus: InventoryCostStatus;
  imagePath?: string | null;
  notes?: string;
  allergenTags?: string[];
  isLotTracked: boolean;
  isActive: boolean;
  updatedAt: string;
}

export type OpsSignoffStatus = 'staging' | 'approved';

export interface OpsSignoffDto {
  status: OpsSignoffStatus;
  signedOffAt: string | null;
  signedOffBy: string | null;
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
  ruleType?: RecipeRuleType;
  ingredientSlot?: string | null;
  scaleFactor?: number | null;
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
  stampRewardLabelKh: string | null;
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
  nameKh: string | null;
  minLifetimePoints: number;
  earnMultiplierBps: number;
  perksSummary: string | null;
  perksSummaryKh: string | null;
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
  nameKh: string | null;
  description: string | null;
  descriptionKh: string | null;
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
  nameKh: string | null;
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
  nameKh: string | null;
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
export type CanonicalSettlementProvider = 'cash' | 'external_khqr' | 'cutluy' | 'bank_transfer' | 'stripe';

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
  labelKh: string | null;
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

// ---------------------------------------------------------------------------
// Domain 6 — Staff & Daily Operations DTOs
// ---------------------------------------------------------------------------

export interface StaffOpsPolicyConfigDto {
  merchantId: string;
  policyApprovalStatus: StaffOpsPolicyApprovalStatus;
  isStagingFixture: boolean;
  branchTimezone: string;
  lateGraceMinutes: number;
  paidBreakThresholdMinutes: number;
  deductUnpaidBreakMinutes: boolean;
  expectedBreakMinutesPerShift: number;
  dailyOvertimeThresholdMinutes: number;
  weeklyOvertimeThresholdMinutes: number;
  missedPunchAlertAfterMinutes: number;
  duplicatePunchWindowSeconds: number;
  defaultTipAllocationMethod: TipAllocationMethod;
  tipEligibleRoleKeys: string[];
  serviceChargeIncludedInTips: false;
  certExpiryWarningDays: number;
  mandatoryTrainingGraceDays: number;
  stagingDisclaimer: string;
  updatedByUserId: string | null;
  updatedAt: string;
}

export interface StaffOpsRosterMemberDto {
  membershipId: string;
  displayName: string;
  email: string;
  roleKey: string;
  roleName: string;
  branchScopeMode: BranchScopeMode;
  branchIds: string[];
  isActive: boolean;
  hasKioskPin: boolean;
  hasKioskQr: boolean;
  staffShortCode: string | null;
}

export interface StaffKioskRosterMemberDto {
  membershipId: string;
  displayName: string;
  roleKey: string;
  staffShortCode: string | null;
  hasKioskPin: boolean;
  hasKioskQr: boolean;
  isLocked: boolean;
}

export interface StaffKioskTerminalRosterDto {
  terminal: {
    id: string;
    branchId: string;
    branchName: string;
    terminalCode: string;
    name: string;
  };
  roster: StaffKioskRosterMemberDto[];
}

export interface SchedulingConflictShiftSummaryDto {
  id: string;
  title: string;
  branchId: string;
  branchName: string;
  localShiftDate: string;
  endLocalShiftDate: string;
  startsAt: string;
  endsAt: string;
  status: ShiftStatus;
}

export interface StaffShiftDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  staffName: string;
  roleKey: string;
  stationCode: KdsStationCode | null;
  title: string;
  localShiftDate: string;
  endLocalShiftDate: string;
  isOvernight: boolean;
  startsAt: string;
  endsAt: string;
  scheduledMinutes: number;
  expectedBreakMinutes: number;
  status: ShiftStatus;
  notes: string | null;
  publishedAt: string | null;
  publishedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffLeaveRequestDto {
  id: string;
  merchantId: string;
  membershipId: string;
  staffName: string;
  branchId: string;
  branchName: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  status: LeaveRequestStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface StaffShiftSwapRequestDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  shiftId: string;
  shiftTitle: string;
  shiftStartsAt: string;
  shiftEndsAt: string;
  requesterMembershipId: string;
  requesterName: string;
  targetMembershipId: string | null;
  targetName: string | null;
  reason: string;
  status: ShiftSwapStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
}

export interface StaffKioskTerminalDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  terminalCode: string;
  name: string;
  isActive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface StaffTimePunchDto {
  id: string;
  timeEntryId: string;
  punchType: TimePunchType;
  punchSource: TimePunchSource;
  kioskTerminalId: string | null;
  recordedAt: string;
  idempotencyKey: string;
  isImmutableOriginal: true;
  note: string | null;
}

export interface StaffTimeEntryCorrectionDto {
  id: string;
  timeEntryId: string;
  correctedByUserId: string;
  correctedByName: string | null;
  reason: string;
  previousStateJson: Record<string, unknown>;
  newStateJson: Record<string, unknown>;
  createdAt: string;
}

export interface StaffTimeEntryDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  staffName: string;
  shiftId: string | null;
  linkedRegisterSessionId: string | null;
  localShiftDate: string;
  endLocalShiftDate: string | null;
  isOvernight: boolean;
  status: TimeEntryStatus;
  clockInAt: string;
  clockOutAt: string | null;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  totalWorkedMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  missedClockOutFlag: boolean;
  correctionCount: number;
  assignedTimesheetId: string | null;
  legacyOverlapFlagged: boolean;
  legacyOverlapNote: string | null;
  punches: StaffTimePunchDto[];
  corrections: StaffTimeEntryCorrectionDto[];
  createdAt: string;
  updatedAt: string;
}

export type TimesheetExportRowStatus = 'INITIAL_EXPORT' | 'REPEAT_DOWNLOAD' | 'PREVIEW_DRAFT';

export interface StaffTimesheetExportItemDto {
  id: string;
  timesheetId: string;
  membershipId: string;
  staffName?: string;
  periodStart: string;
  periodEnd: string;
  revisionNumber: number;
  statusSnapshot: string;
  exportKind: TimesheetExportItemKind;
  rowExportStatus: TimesheetExportRowStatus;
  isRepeatExport: boolean;
  priorExportId: string | null;
  replacesRevisionNumber: number | null;
  replacedExportId: string | null;
  regularMinutes: number;
  overtimeMinutes: number;
  approvedTipCents: number;
  createdAt: string;
}

export interface StaffTimesheetExportBatchDto {
  id: string;
  branchId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  format: 'csv' | 'json';
  includeUnapproved: boolean;
  exportFingerprint: string;
  batchComposition: TimesheetExportBatchComposition;
  initialExportCount: number;
  repeatExportCount: number;
  previewCount: number;
  isRepeatExport: boolean;
  priorExportId: string | null;
  timesheetCount: number;
  exportedByUserId: string | null;
  items?: StaffTimesheetExportItemDto[];
  createdAt: string;
}

export interface StaffTimesheetExportRowDto extends StaffTimesheetDto {
  exportKind: TimesheetExportItemKind;
  rowExportStatus: TimesheetExportRowStatus;
  isRepeatExport: boolean;
  priorExportId: string | null;
  replacesRevisionNumber: number | null;
  replacedExportId: string | null;
}

export interface PayrollEligibleTimesheetPeriodDto {
  timesheetId: string;
  periodStart: string;
  periodEnd: string;
  status: TimesheetStatus;
  revisionNumber: number;
  overlapReviewStatus: TimesheetOverlapReviewStatus;
}

export interface PayrollDisputedAttendanceEntryDto {
  timeEntryId: string;
  membershipId: string;
  staffName: string;
  localShiftDate: string;
  endLocalShiftDate: string | null;
  totalWorkedMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  assignedTimesheetId: string | null;
  legacyOverlapFlagged: boolean;
  legacyOverlapNote: string | null;
  eligiblePeriods: PayrollEligibleTimesheetPeriodDto[];
}

export interface PayrollDisputedTipAllocationDto {
  allocationId: string;
  poolId: string;
  poolPeriodStart: string;
  poolPeriodEnd: string;
  membershipId: string;
  staffName: string;
  finalAllocatedCents: number;
  assignedTimesheetId: string | null;
  overlapReviewFlagged: boolean;
  overlapReviewNote: string | null;
  eligiblePeriods: PayrollEligibleTimesheetPeriodDto[];
}

export interface PayrollOverlapDisputesResponseDto {
  branchId: string;
  disputedAttendanceEntries: PayrollDisputedAttendanceEntryDto[];
  disputedTipAllocations: PayrollDisputedTipAllocationDto[];
}

export interface EvidenceSharedReferenceDto {
  sourceType: string;
  sourceId: string;
  field: string;
  label: string;
}

export interface EvidenceMigrationAssetStatusDto {
  assetId: string;
  branchId: string | null;
  branchOwnershipStatus: PrivateMediaBranchOwnershipStatus;
  candidateBranchIds: string[];
  storageMode: PrivateMediaStorageMode;
  privateBucket: string | null;
  migrationStep: PrivateMediaMigrationStep;
  migrationError: string | null;
  legacyPublicUrl: string | null;
  publicAccessRevoked: boolean;
  sharedReferences: EvidenceSharedReferenceDto[];
  migratedAt: string | null;
  privateVerifiedAt: string | null;
  revocationVerifiedAt: string | null;
  lastMigrationAttemptAt: string | null;
}

export interface EvidenceMigrationStatusResponseDto {
  totalPrivateEvidenceCount: number;
  dbPrivateCount: number;
  supabasePrivateCount: number;
  legacyPublicPendingRevocationCount: number;
  sharedReferenceReviewCount: number;
  unassignedOrAmbiguousCount: number;
  incompleteOrFailedCount: number;
  pendingLegacyPublicAssets: EvidenceMigrationAssetStatusDto[];
  sharedReferenceAssets: EvidenceMigrationAssetStatusDto[];
  branchReviewAssets: EvidenceMigrationAssetStatusDto[];
}

export interface EvidenceMigrationExecutionResultDto {
  processedCount: number;
  migratedCount: number;
  revokedCount: number;
  sharedSkippedCount: number;
  skippedCount: number;
  failedCount: number;
  results: Array<{
    assetId: string;
    branchId: string | null;
    previousStep: PrivateMediaMigrationStep;
    nextStep: PrivateMediaMigrationStep;
    publicAccessRevoked: boolean;
    revocationOutcome: 'revoked' | 'skipped_shared_reference' | 'pending' | 'failed';
    sharedReferences: EvidenceSharedReferenceDto[];
    error: string | null;
  }>;
}

export interface StaffTimesheetDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  staffName: string;
  roleKey: string;
  periodStart: string;
  periodEnd: string;
  status: TimesheetStatus;
  regularMinutes: number;
  overtimeMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  lateMinutes: number;
  shiftCount: number;
  missedPunchCount: number;
  correctionCount: number;
  linkedRegisterSessionsCount: number;
  registerDiscrepancyCount: number;
  approvedTipCents: number;
  revisionNumber: number;
  exportCount: number;
  lastExportBatchId: string | null;
  overlapReviewStatus: TimesheetOverlapReviewStatus;
  overlapReviewNote: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  exportedAt: string | null;
  note: string | null;
  payrollDisclaimer: string;
  updatedAt: string;
}

export interface TipSourceOrderSummaryDto {
  orderId: string;
  orderNumber: string;
  branchId: string | null;
  paymentMethod: string;
  tipCents: number;
  serviceChargeCentsExcluded: number;
  totalCents: number;
  verifiedAt: string | null;
}

export interface TipReconciliationPreviewDto {
  branchId: string;
  periodStart: string;
  periodEnd: string;
  verifiedRealOrderCount: number;
  verifiedRealTipCents: number;
  serviceChargeCentsExcludedFromTips: number;
  excludedSandboxOrderCount: number;
  excludedSandboxTipCents: number;
  excludedUnverifiedOrderCount: number;
  excludedUnverifiedTipCents: number;
  excludedRefundedOrderCount: number;
  excludedRefundedTipCents: number;
  alreadyAllocatedOrderCount: number;
  alreadyAllocatedTipCents: number;
  eligibleOrders: TipSourceOrderSummaryDto[];
}

export interface TipPoolAllocationDto {
  id: string;
  membershipId: string;
  staffName: string;
  roleKey: string;
  eligibleWorkedMinutes: number;
  shareBps: number;
  baseAllocatedCents: number;
  adjustmentCents: number;
  finalAllocatedCents: number;
}

export interface TipAdjustmentDto {
  id: string;
  membershipId: string;
  staffName: string;
  deltaCents: number;
  reason: string;
  actorUserId: string;
  createdAt: string;
}

export interface TipPoolDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  periodStart: string;
  periodEnd: string;
  allocationMethod: TipAllocationMethod;
  status: TipPoolStatus;
  grossVerifiedTipCents: number;
  excludedSandboxTipCents: number;
  excludedServiceChargeCents: number;
  netDistributableTipCents: number;
  sourceOrderCount: number;
  payoutStatus: 'external_payroll_export_only';
  payoutNotice: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  allocations: TipPoolAllocationDto[];
  adjustments: TipAdjustmentDto[];
  sourceOrders: TipSourceOrderSummaryDto[];
  createdAt: string;
}

export interface TrainingModuleDto {
  id: string;
  merchantId: string;
  code: string;
  title: string;
  titleKh: string | null;
  category: TrainingCategory;
  description: string;
  descriptionKh: string | null;
  isMandatory: boolean;
  validityDays: number | null;
  isActive: boolean;
  createdAt: string;
}

export interface StaffTrainingAssignmentDto {
  id: string;
  merchantId: string;
  membershipId: string;
  staffName: string;
  branchId: string | null;
  branchName: string | null;
  moduleId: string;
  moduleCode: string;
  moduleTitle: string;
  moduleTitleKh: string | null;
  category: TrainingCategory;
  status: TrainingAssignmentStatus;
  assignedAt: string;
  dueAt: string | null;
  completedAt: string | null;
  certifiedAt: string | null;
  expiresAt: string | null;
  isExpiringSoon: boolean;
  isExpired: boolean;
  verifiedByUserId: string | null;
  note: string | null;
}

export interface StaffSkillDto {
  id: string;
  membershipId: string;
  staffName: string;
  skillCode: string;
  skillName: string;
  proficiency: SkillProficiencyLevel;
  certifiedAt: string | null;
  expiresAt: string | null;
  assessedByUserId: string | null;
  note: string | null;
  updatedAt: string;
}

export interface StaffGoalDto {
  id: string;
  membershipId: string;
  staffName: string;
  title: string;
  description: string | null;
  targetDate: string | null;
  status: StaffGoalStatus;
  progressNotes: string | null;
  createdByUserId: string | null;
  updatedAt: string;
}

export interface StaffPerformanceReviewDto {
  id: string;
  membershipId: string;
  staffName: string;
  branchId: string | null;
  reviewType: PerformanceReviewType;
  visibility: PerformanceReviewVisibility;
  periodStart: string | null;
  periodEnd: string | null;
  summary: string;
  strengths: string | null;
  coachingNotes: string | null;
  operationalContextJson: Record<string, unknown>;
  authorUserId: string;
  acknowledgedByStaffAt: string | null;
  createdAt: string;
}

export interface StaffOperationalContextDto {
  membershipId: string;
  staffName: string;
  periodStart: string;
  periodEnd: string;
  kdsTicketsCompleted: number;
  verifiedHandoffsCount: number;
  shiftsWorked: number;
  onTimeShiftCount: number;
  lateShiftCount: number;
  checklistsCompleted: number;
  disclaimer: string;
}

export interface ChecklistTemplateItemDef {
  itemKey: string;
  label: string;
  labelKh?: string | null;
  requiresEvidence: boolean;
  sortOrder: number;
}

export interface ChecklistTemplateVersionDto {
  id: string;
  templateId: string;
  versionNumber: number;
  sopBodyEn: string;
  sopBodyKh: string | null;
  items: ChecklistTemplateItemDef[];
  publishedAt: string;
  publishedByUserId: string | null;
}

export interface ChecklistTemplateDto {
  id: string;
  merchantId: string;
  branchId: string | null;
  code: string;
  title: string;
  titleKh: string | null;
  checklistType: ChecklistType;
  recurrenceRule: ChecklistRecurrenceRule;
  dueTimeLocal: string;
  requiresAcknowledgment: boolean;
  requiresManagerReview: boolean;
  isActive: boolean;
  latestVersion: ChecklistTemplateVersionDto | null;
  versionsCount: number;
  updatedAt: string;
}

export interface ChecklistRunItemDto {
  id: string;
  runId: string;
  itemKey: string;
  labelSnapshot: string;
  labelKhSnapshot: string | null;
  requiresEvidence: boolean;
  isCompleted: boolean;
  completedByUserId: string | null;
  completedAt: string | null;
  evidenceMediaAssetId: string | null;
  evidenceUrl: string | null;
  note: string | null;
  sortOrder: number;
}

export interface ChecklistRunReviewDto {
  id: string;
  runId: string;
  reviewAction: ChecklistReviewAction;
  previousStatus: string;
  nextStatus: string;
  actorUserId: string;
  note: string | null;
  createdAt: string;
}

export interface StaffOperationalAlertDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  alertType: StaffOperationalAlertType;
  sourceType: string;
  sourceId: string;
  recipientMembershipId: string;
  title: string;
  message: string;
  messageKh: string | null;
  dedupeKey: string;
  notificationDeliveryId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface ChecklistRunDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  templateId: string;
  templateTitle: string;
  templateTitleKh: string | null;
  checklistType: ChecklistType;
  templateVersionId: string;
  templateVersionNumber: number;
  sopBodyEnSnapshot: string;
  sopBodyKhSnapshot: string | null;
  shiftId: string | null;
  assignedMembershipId: string | null;
  assignedStaffName: string | null;
  localRunDate: string;
  recurrenceSlotKey: string | null;
  dueAt: string;
  status: ChecklistRunStatus;
  isOverdue: boolean;
  acknowledgedByUserId: string | null;
  acknowledgedAt: string | null;
  completedByUserId: string | null;
  completedAt: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  reopenCount: number;
  lastReopenedByUserId: string | null;
  lastReopenedAt: string | null;
  lastReopenReason: string | null;
  missedAlertSentAt: string | null;
  reviews: ChecklistRunReviewDto[];
  items: ChecklistRunItemDto[];
  createdAt: string;
}

export interface EquipmentMaintenanceScheduleDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  equipmentCode: string;
  equipmentName: string;
  taskType: MaintenanceTaskType;
  title: string;
  intervalDays: number;
  lastCompletedAt: string | null;
  nextDueAt: string;
  isOverdue: boolean;
  isActive: boolean;
  instructions: string | null;
}

export interface EquipmentRepairTicketDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  ticketNumber: string;
  equipmentCode: string;
  equipmentName: string;
  priority: RepairTicketPriority;
  status: RepairTicketStatus;
  takesEquipmentOutOfService: boolean;
  issueSummary: string;
  technicianName: string | null;
  technicianNotes: string | null;
  partsCostCents: number;
  laborCostCents: number;
  totalServiceCostCents: number;
  currency: SupportedCurrency;
  reportedByUserId: string | null;
  closedByUserId: string | null;
  closedAt: string | null;
  resolutionSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EquipmentInspectionLogDto {
  id: string;
  merchantId: string;
  branchId: string;
  branchName: string;
  equipmentCode: string;
  equipmentName: string;
  scheduleId: string | null;
  ticketId: string | null;
  outcome: InspectionOutcome;
  checklistSummary: string;
  technicianNotes: string | null;
  serviceCostCents: number;
  inspectedByUserId: string | null;
  inspectedAt: string;
}

// =============================================================================
// Domain 7 — Reporting & Intelligence
// =============================================================================

export type ReportingTabKey = 'sales' | 'operations' | 'inventory_margin' | 'forecast' | 'delivery';

export type ReportingDrilldownKind =
  | 'verified_orders'
  | 'refunds'
  | 'pending_verification'
  | 'sandbox_orders'
  | 'cancellations_noshows'
  | 'register_discrepancies'
  | 'checklists'
  | 'equipment_downtime'
  | 'inventory_movements'
  | 'waste_records'
  | 'unresolved_cost_layers'
  | 'loyalty_ledger'
  | 'pass_redemptions'
  | 'delivery_orders';

export type ReportingCsvType =
  | 'overview'
  | 'sales'
  | 'operations'
  | 'inventory_margin'
  | 'forecast'
  | 'delivery';

export interface DualCurrencyAmountDto {
  usdCents: number;
  khrRiel: number;
}

export interface PeriodDeltaDto {
  currentValue: number;
  previousValue: number;
  deltaValue: number;
  deltaPct: number | null;
}

export interface ReportingPeriodMetaDto {
  fromDate: string;
  toDate: string;
  previousFromDate: string;
  previousToDate: string;
  daysCount: number;
  timezone: 'Asia/Phnom_Penh';
  branchId: string | null;
  branchName: string;
  branchScopeMode: 'all_branches' | 'selected_branches';
  isBusinessWide: boolean;
  currency: 'USD';
  exchangeRateKhrPerUsd: number;
  roundingStep: number;
}

export interface MetricDefinitionDto {
  key: string;
  domain: 'sales' | 'operations' | 'inventory_margin' | 'loyalty' | 'forecast';
  labelEn: string;
  labelKh: string;
  sourceTables: string[];
  dateBasis: string;
  formula: string;
  exclusions: string;
  unitOrCurrency: string;
}

export interface ReportingOverviewDayBucketDto {
  localDate: string;
  verifiedOrdersCount: number;
  verifiedSalesUsdCents: number | null;
  verifiedSalesKhrRiel: number | null;
  refundsUsdCents: number | null;
  netSalesUsdCents: number | null;
  netSalesKhrRiel: number | null;
}

export interface ReportingBranchOverviewSummaryDto {
  branchId: string;
  branchName: string;
  verifiedOrdersCount: number;
  verifiedSales: DualCurrencyAmountDto;
  refunds: DualCurrencyAmountDto;
  netSales: DualCurrencyAmountDto;
  pendingVerificationCount: number;
  pendingVerificationAmount: DualCurrencyAmountDto;
  sandboxCount: number;
  activeQueueCount: number;
}

export interface ReportingTopProductDto {
  productId: string | null;
  productName: string;
  unitsSold: number;
  revenue: DualCurrencyAmountDto | null;
}

export interface ReportingOverviewDto {
  period: ReportingPeriodMetaDto;
  canViewFinancials: boolean;
  kpis: {
    verifiedSales: DualCurrencyAmountDto | null;
    refunds: DualCurrencyAmountDto | null;
    netSales: DualCurrencyAmountDto | null;
    verifiedOrdersCount: number;
    averageOrderValue: DualCurrencyAmountDto | null;
    activeQueueCount: number;
    activeQueueBreakdown: {
      paid: number;
      preparing: number;
      readyForPickup: number;
    };
    completedPickupsCount: number;
    canceledCount: number;
    noShowCount: number;
    pendingVerificationCount: number;
    pendingVerificationAmount: DualCurrencyAmountDto | null;
    sandboxOrdersCount: number;
    sandboxAmount: DualCurrencyAmountDto | null;
    zeroDollarPassOrPointsOrdersCount: number;
  };
  deltas: {
    verifiedOrdersCount: PeriodDeltaDto;
    verifiedSalesUsdCents: PeriodDeltaDto | null;
    netSalesUsdCents: PeriodDeltaDto | null;
    averageOrderValueUsdCents: PeriodDeltaDto | null;
  };
  dailyTrend: ReportingOverviewDayBucketDto[];
  channelSplit: {
    web: number;
    telegram: number;
    pos: number;
    total: number;
  };
  catalogAvailability: {
    totalProducts: number;
    soldOutProducts: number;
  };
  topProducts: ReportingTopProductDto[];
  branchBreakdown: ReportingBranchOverviewSummaryDto[];
}

export interface PaymentMethodBreakdownRowDto {
  method: 'cash' | 'external_khqr' | 'cutluy' | 'stripe' | 'pass_or_points_zero_due';
  labelEn: string;
  labelKh: string;
  orderOrPurchaseCount: number;
  grossAmount: DualCurrencyAmountDto;
  refundedAmount: DualCurrencyAmountDto;
  netAmount: DualCurrencyAmountDto;
}

export interface SalesProductPerformanceRowDto {
  productId: string | null;
  productName: string;
  quantitySold: number;
  grossItemRevenue: DualCurrencyAmountDto;
  allocatedDiscountCents: number;
  netItemRevenue: DualCurrencyAmountDto;
  orderCount: number;
}

export interface SalesModifierPerformanceRowDto {
  optionValueId: string | null;
  groupName: string;
  optionLabel: string;
  timesSelected: number;
  totalQuantity: number;
  deltaRevenue: DualCurrencyAmountDto;
}

export interface SalesAndPaymentsReportDto {
  period: ReportingPeriodMetaDto;
  summary: {
    verifiedDrinkSales: DualCurrencyAmountDto;
    drinkRefunds: DualCurrencyAmountDto;
    netDrinkSales: DualCurrencyAmountDto;
    verifiedPrepaidPassSales: DualCurrencyAmountDto;
    prepaidPassRefunds: DualCurrencyAmountDto;
    netPrepaidPassSales: DualCurrencyAmountDto;
    totalVerifiedSales: DualCurrencyAmountDto;
    totalRefunds: DualCurrencyAmountDto;
    totalNetSales: DualCurrencyAmountDto;
    verifiedOrderCount: number;
    paidOrderCountExcludingZeroDue: number;
    zeroDollarPassOrPointsOrdersCount: number;
    averageOrderValue: DualCurrencyAmountDto;
    subtotal: DualCurrencyAmountDto;
    discount: DualCurrencyAmountDto;
    loyaltyDiscount: DualCurrencyAmountDto;
    passCovered: DualCurrencyAmountDto;
    serviceCharge: DualCurrencyAmountDto;
    exclusiveTax: DualCurrencyAmountDto;
    inclusiveTax: DualCurrencyAmountDto;
    tips: DualCurrencyAmountDto;
    pendingVerificationOrderCount: number;
    pendingVerificationOrderAmount: DualCurrencyAmountDto;
    pendingVerificationPassCount: number;
    pendingVerificationPassAmount: DualCurrencyAmountDto;
    sandboxOrderCount: number;
    sandboxOrderAmount: DualCurrencyAmountDto;
    pendingCodCount?: number;
    pendingCodAmount?: DualCurrencyAmountDto;
    duplicateSettlementClaimsPreventedOrFlagged: number;
    ambiguousLegacyPassSettlementsCount: number;
  };
  previousPeriodComparison: {
    verifiedOrderCount: PeriodDeltaDto;
    totalVerifiedSalesUsdCents: PeriodDeltaDto;
    totalRefundsUsdCents: PeriodDeltaDto;
    totalNetSalesUsdCents: PeriodDeltaDto;
    averageOrderValueUsdCents: PeriodDeltaDto;
  };
  paymentMethodBreakdown: PaymentMethodBreakdownRowDto[];
  dailySeries: ReportingOverviewDayBucketDto[];
  productPerformance: SalesProductPerformanceRowDto[];
  modifierPerformance: SalesModifierPerformanceRowDto[];
  branchBreakdown: ReportingBranchOverviewSummaryDto[];
}

export interface HourlyVolumeBucketDto {
  hour: number;
  label: string;
  totalOrders: number;
  verifiedOrders: number;
  webOrders: number;
  telegramOrders: number;
  posOrders: number;
}

export interface BranchOperationsReportDto {
  period: ReportingPeriodMetaDto;
  canViewFinancials: boolean;
  privacyNotice: string;
  hourlyVolume: HourlyVolumeBucketDto[];
  channelVolume: {
    web: number;
    telegram: number;
    pos: number;
    total: number;
  };
  timingMetrics: {
    prepSampleCount: number;
    avgPrepMinutes: number | null;
    medianPrepMinutes: number | null;
    p90PrepMinutes: number | null;
    pickupWaitSampleCount: number;
    avgPickupWaitMinutes: number | null;
    medianPickupWaitMinutes: number | null;
  };
  exceptionsAndCancellations: {
    totalOrdersInPeriod: number;
    completedCount: number;
    canceledCount: number;
    cancellationRatePct: number;
    noShowCount: number;
    noShowRatePct: number;
    exceptionsCount: number;
    topCancelReasons: Array<{ reason: string; count: number }>;
  };
  registerDiscrepancies: {
    sessionsClosedCount: number;
    sessionsPendingApprovalCount: number;
    sessionsWithDiscrepancyCount: number;
    totalAbsDiscrepancy: DualCurrencyAmountDto | null;
    netDiscrepancy: DualCurrencyAmountDto | null;
  };
  checklistCompliance: {
    totalRunsCount: number;
    completedOrApprovedCount: number;
    missedCount: number;
    overdueOpenCount: number;
    completionRatePct: number | null;
  };
  equipmentDowntime: {
    ticketsOpenedCount: number;
    ticketsClosedCount: number;
    openOutOfServiceTicketsCount: number;
    currentlyOutOfServiceUnitsCount: number;
    recordedDowntimeMinutes: number;
    telemetryNote: string;
  };
  previousPeriodComparison: {
    totalOrders: PeriodDeltaDto;
    canceledCount: PeriodDeltaDto;
    noShowCount: PeriodDeltaDto;
    missedChecklistsCount: PeriodDeltaDto;
  };
}

export interface InventoryUsageRowDto {
  itemCode: string;
  itemName: string;
  unit: string;
  consumedQuantity: number;
  wastedQuantity: number;
  recordedFifoCost: DualCurrencyAmountDto | null;
  hasUnresolvedOpeningCost: boolean;
}

export interface InventoryWasteReasonRowDto {
  reason: string;
  recordCount: number;
  totalQuantitySummary: number;
  totalCost: DualCurrencyAmountDto | null;
}

export interface InventoryStockAlertRowDto {
  branchId: string;
  branchName: string;
  itemCode: string;
  itemName: string;
  unit: string;
  onHandQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  reorderPoint: number;
  status: 'stockout' | 'low_stock';
}

export interface InventoryMarginReportDto {
  period: ReportingPeriodMetaDto;
  canViewFinancials: boolean;
  valuationPolicyStatus: string;
  marginSummary: {
    status: 'complete' | 'partial_missing_costs' | 'unavailable';
    marginBasis: 'complete_period' | 'costed_subset_only' | 'unavailable';
    netVerifiedDrinkRevenue: DualCurrencyAmountDto | null;
    costedOrdersNetRevenue: DualCurrencyAmountDto | null;
    costedOrdersFifoCogs: DualCurrencyAmountDto | null;
    recordedFifoCogs: DualCurrencyAmountDto | null;
    grossMargin: DualCurrencyAmountDto | null;
    grossMarginPct: number | null;
    verifiedDrinkOrdersCount: number;
    costedVerifiedDrinkOrdersCount: number;
    uncostedVerifiedDrinkOrdersCount: number;
    costCoveragePct: number | null;
    partialCoverageBreakdown: {
      missingMovementsCount: number;
      missingAllocationsCount: number;
      partialAllocationsCount: number;
      unresolvedLayerOrdersCount: number;
      zeroCostCompleteOrdersCount: number;
    };
    unresolvedOpeningCostItemsCount: number;
    unresolvedOpeningCostLayersCount: number;
    unresolvedOpeningCostInventoryQuantity: number;
    warningMessageEn: string | null;
    warningMessageKh: string | null;
  };
  ingredientUsage: InventoryUsageRowDto[];
  wasteByReason: InventoryWasteReasonRowDto[];
  totalWasteCost: DualCurrencyAmountDto | null;
  stockAlerts: InventoryStockAlertRowDto[];
  loyaltyAndPasses: {
    pointsEarned: number;
    pointsRedeemed: number;
    pointsReversed: number;
    stampsEarned: number;
    stampsRedeemed: number;
    loyaltyDiscountGranted: DualCurrencyAmountDto | null;
    passDrinksReservedOrFinalized: number;
    passDrinksFinalized: number;
    passDrinksForfeited: number;
    passDrinksReversedOrReleased: number;
    passCoveredValue: DualCurrencyAmountDto | null;
    passUpgradeCharges: DualCurrencyAmountDto | null;
    verifiedPassPurchasesCount: number;
    verifiedPassPurchasesAmount: DualCurrencyAmountDto | null;
  };
}

export interface DemandForecastDayDto {
  localDate: string;
  weekdayLabelEn: string;
  weekdayLabelKh: string;
  comparableSampleDays: number;
  usedFallbackAllDays: boolean;
  expectedOrders: number;
  minOrders: number;
  maxOrders: number;
  expectedItems: number;
  suggestedBaristas: number;
  confidenceNoteEn: string;
  confidenceNoteKh: string;
}

export interface DemandForecastHourlyShareDto {
  hour: number;
  label: string;
  avgOrders: number;
  sharePct: number;
}

export interface DemandForecastReportDto {
  status: 'ready' | 'insufficient_history';
  isAdvisory: true;
  timezone: 'Asia/Phnom_Penh';
  branchId: string | null;
  branchName: string;
  horizonDays: number;
  lookbackDays: number;
  windowStartDate: string;
  windowEndDate: string;
  sampleDaysCount: number;
  totalSampleOrdersCount: number;
  minimumRequiredDays: number;
  methodSummaryEn: string;
  methodSummaryKh: string;
  dailyForecasts: DemandForecastDayDto[];
  hourlyDistribution: DemandForecastHourlyShareDto[];
  advisoryNotesEn: string;
  advisoryNotesKh: string;
}

export interface ReportDrilldownResponseDto {
  kind: ReportingDrilldownKind;
  period: ReportingPeriodMetaDto;
  totalCount: number;
  limit: number;
  offset: number;
  piiRedacted: boolean;
  columns: Array<{ key: string; labelEn: string; labelKh: string }>;
  rows: Array<Record<string, string | number | boolean | null>>;
}

// ---------------------------------------------------------------------------
// Delivery & Logistics (Modules 27-29) DTOs
// ---------------------------------------------------------------------------

export interface DistanceFeeTierDto {
  upToKm: number;
  feeCents: number;
}

export interface DeliveryHoursWindowDto {
  open: string;
  close: string;
  enabled: boolean;
}

export interface CustomerDeliveryAddressDto {
  id: string;
  customerId: string;
  merchantId: string;
  label: string;
  recipientName: string | null;
  contactPhone: string | null;
  addressLine: string;
  landmark: string | null;
  deliveryInstructions: string | null;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryAddressSnapshotDto {
  addressId?: string | null;
  label: string;
  recipientName: string | null;
  contactPhone: string | null;
  addressLine: string;
  landmark: string | null;
  deliveryInstructions: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceBasis: 'straight_line_haversine';
  distanceKm: number;
  feeRuleDescription: string;
}

export interface DeliveryQuoteDto {
  eligible: boolean;
  reasonCode: string | null;
  reasonMessageEn: string | null;
  reasonMessageKh: string | null;
  pinRequired: boolean;
  distanceBasis: 'straight_line_haversine';
  branchId: string | null;
  branchName: string | null;
  branchAddress: string | null;
  branchLatitude: number | null;
  branchLongitude: number | null;
  zoneId: string | null;
  zoneName: string | null;
  distanceKm: number | null;
  deliveryFeeCents: number;
  deliveryFeeWaived: boolean;
  minOrderCents: number;
  freeDeliveryThresholdCents: number | null;
  subtotalCents: number;
  totalCents: number;
  checkoutCurrency: SupportedCurrency;
  checkoutTotalMinor: number;
  exchangeRateKhrPerUsd: number;
  quoteHash: string | null;
  estimatedPrepMinutes: number | null;
  candidateCount: number;
}

export interface MerchantDeliveryDefaultsDto {
  merchantId: string;
  deliveryEnabledDefault: boolean;
  feeType: DeliveryFeeType;
  flatFeeCents: number;
  distanceTiers: DistanceFeeTierDto[];
  minOrderCents: number;
  freeDeliveryThresholdCents: number | null;
  maxActiveDeliveriesPerBranch: number;
  defaultHours: DeliveryHoursWindowDto;
  defaultRadiusKm: number;
  requireVehicle: boolean;
  requireValidDocuments: boolean;
  requirePreshiftSafetyCheck: boolean;
  pinExpiryMinutes: number;
  locationTtlMinutes: number;
  staleThresholdSeconds: number;
  updatedAt: string;
}

export interface BranchDeliveryZoneDto {
  id: string;
  merchantId: string;
  branchId: string;
  name: string;
  zoneType: DeliveryZoneType;
  radiusKm: number | null;
  polygon: Array<[number, number]> | null;
  priority: number;
  feeOverrideType: DeliveryFeeType | null;
  flatFeeCentsOverride: number | null;
  distanceTiersOverride: DistanceFeeTierDto[] | null;
  minOrderCentsOverride: number | null;
  freeDeliveryThresholdCentsOverride: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BranchDeliveryConfigDto {
  branchId: string;
  branchName: string;
  district: string;
  isOpen: boolean;
  deliveryEnabled: boolean;
  feeTypeOverride: DeliveryFeeType | null;
  flatFeeCentsOverride: number | null;
  distanceTiersOverride: DistanceFeeTierDto[] | null;
  minOrderCentsOverride: number | null;
  freeDeliveryThresholdCentsOverride: number | null;
  maxActiveDeliveriesOverride: number | null;
  hoursOverride: DeliveryHoursWindowDto | null;
  effectiveFeeType: DeliveryFeeType;
  effectiveFlatFeeCents: number;
  effectiveMinOrderCents: number;
  effectiveFreeDeliveryThresholdCents: number | null;
  effectiveMaxActiveDeliveries: number;
  effectiveHours: DeliveryHoursWindowDto;
  zones: BranchDeliveryZoneDto[];
  readinessHandoffCheckedAt: string | null;
  updatedAt: string;
}

export interface DeliveryAssignmentEventDto {
  id: string;
  assignmentId: string;
  eventType: string;
  fromStatus: DeliveryAssignmentStatus | null;
  toStatus: DeliveryAssignmentStatus;
  actorUserId: string | null;
  note: string | null;
  createdAt: string;
}

export interface DeliveryAssignmentDto {
  id: string;
  orderId: string;
  branchId: string;
  assignedMembershipId: string | null;
  driverName: string | null;
  vehicleId: string | null;
  vehicleLabel: string | null;
  status: DeliveryAssignmentStatus;
  attemptNumber: number;
  assignedAt: string | null;
  collectedAt: string | null;
  enRouteAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  returnedAt: string | null;
  failureReason: string | null;
  returnNote: string | null;
  isCod?: boolean;
  codAmountCents?: number;
  codStatus?: CodStatus;
  codCollectedAt?: string | null;
  codCollectedAmountCents?: number | null;
  codSettledAt?: string | null;
  codNotes?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  events?: DeliveryAssignmentEventDto[];
}

export interface CustomerDeliveryTrackingDto {
  orderId: string;
  orderNumber: string;
  fulfillmentMode: FulfillmentMode;
  assignmentStatus: DeliveryAssignmentStatus | null;
  trackingActive: boolean;
  freshnessState: TrackingFreshnessState;
  lastUpdatedAt: string | null;
  staleThresholdSeconds: number;
  driverFirstName: string | null;
  vehicleLabel: string | null;
  branchLocation: {
    name: string;
    latitude: number;
    longitude: number;
  } | null;
  destinationLocation: {
    addressLine: string;
    landmark: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  driverLocation: {
    latitude: number;
    longitude: number;
    accuracyM: number | null;
    velocityKmh: number | null;
    fixTimestamp: string;
  } | null;
}

export interface DriverAvailabilitySummaryDto {
  membershipId: string;
  displayName: string;
  email: string;
  availabilityStatus: DriverAvailabilityStatus;
  maxActiveJobs: number;
  activeJobsCount: number;
  eligible: boolean;
  unavailabilityReasons: string[];
  hasActiveShift: boolean;
  hasValidSafetyCheck: boolean;
  hasExpiredDocuments: boolean;
  defaultVehicleId: string | null;
  defaultVehicleLabel: string | null;
  pairedDeviceCount: number;
}

export interface DriverTrackingDeviceDto {
  id: string;
  membershipId: string;
  driverName: string;
  deviceCode: string;
  deviceLabel: string;
  platform: 'ios' | 'android' | 'other';
  isActive: boolean;
  revokedAt: string | null;
  revokedReason: string | null;
  lastSeenAt: string | null;
  lastBatteryPct: number | null;
  createdAt: string;
}

export interface DeliveryVehicleDto {
  id: string;
  branchId: string;
  branchName: string;
  plateNumber: string;
  vehicleType: VehicleType;
  makeModel: string;
  status: VehicleStatus;
  assignedMembershipId: string | null;
  assignedDriverName: string | null;
  registrationExpiresAt: string | null;
  insuranceExpiresAt: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface DriverDocumentDto {
  id: string;
  membershipId: string;
  driverName: string;
  branchId: string;
  documentType: DriverDocumentType;
  documentNumberMasked: string;
  expiresAt: string | null;
  isExpired: boolean;
  isExpiringSoon: boolean;
  verificationStatus: string;
  privateMediaId: string | null;
  createdAt: string;
}

export interface DriverSafetyCheckDto {
  id: string;
  membershipId: string;
  driverName: string;
  branchId: string;
  vehicleId: string | null;
  localShiftDate: string;
  passed: boolean;
  checklist: Record<string, boolean>;
  notes: string | null;
  checkedAt: string;
}

export interface DriverExpenseDto {
  id: string;
  membershipId: string;
  driverName: string;
  branchId: string;
  branchName: string;
  vehicleId: string | null;
  category: DriverExpenseCategory;
  amountCents: number;
  currency: SupportedCurrency;
  expenseDate: string;
  description: string;
  receiptPrivateMediaId: string | null;
  status: DriverExpenseStatus;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  externalPayoutReference: string | null;
  createdAt: string;
}

export interface BranchDeliveryReadinessRowDto {
  branchId: string;
  branchName: string;
  district: string;
  isOpen: boolean;
  deliveryEnabled: boolean;
  zonesConfigured: boolean;
  zonesCount: number;
  feesConfigured: boolean;
  hoursConfigured: boolean;
  eligibleDriversCount: number;
  pairedDevicesCount: number;
  handoffCheckCompleted: boolean;
  handoffCheckedAt: string | null;
  readyForActivation: boolean;
}

export interface DeliveryReportDto {
  period: ReportingPeriodMetaDto;
  canViewFinancials: boolean;
  summary: {
    pickupOrdersCount: number;
    deliveryOrdersCount: number;
    deliverySharePct: number;
    deliveredCount: number;
    failedAttemptsCount: number;
    returnedToBranchCount: number;
    canceledDeliveryCount: number;
    verifiedDeliveryFeeRevenue: DualCurrencyAmountDto | null;
    avgDispatchWaitMinutes: number | null;
    avgTransitMinutes: number | null;
    avgTotalDeliveryMinutes: number | null;
    p90TotalDeliveryMinutes: number | null;
    sandboxDeliveryOrdersCount: number;
  };
  channelByFulfillment: Array<{
    sourcePlatform: OrderSourcePlatform;
    pickupCount: number;
    deliveryCount: number;
  }>;
  driverWorkload: Array<{
    membershipId: string;
    driverName: string;
    assignedCount: number;
    deliveredCount: number;
    failedAttemptsCount: number;
    returnedCount: number;
    avgTransitMinutes: number | null;
  }>;
  branchBreakdown: Array<{
    branchId: string;
    branchName: string;
    pickupCount: number;
    deliveryCount: number;
    deliveredCount: number;
    failedAttemptsCount: number;
    verifiedDeliveryFees: DualCurrencyAmountDto | null;
  }>;
}

export interface AppliedMenuDiscountDto {
  discountId: string;
  code: string | null;
  name: string;
  discountType: DiscountType;
  scopeType: DiscountScopeType;
  discountCents: number;
}

export interface MenuDiscountDto {
  id: string;
  merchantId: string;
  code: string | null;
  name: string;
  description: string;
  discountType: DiscountType;
  scopeType: DiscountScopeType;
  targetCategoryIds: string[];
  targetProductIds: string[];
  branchIds: string[] | null;
  valueBps: number;
  valueCents: number;
  buyQuantity: number | null;
  getQuantity: number | null;
  getDiscountBps: number | null;
  minOrderCents: number;
  maxDiscountCents: number | null;
  priority: number;
  isStackable: boolean;
  isActive: boolean;
  isActiveNow?: boolean;
  startsAt: string | null;
  endsAt: string | null;
  daysOfWeek: number[] | null;
  dailyStartTime: string | null;
  dailyEndTime: string | null;
  maxRedemptions: number | null;
  maxPerCustomer: number | null;
  redemptionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DriverOnboardingQrDto {
  membershipId: string;
  driverName: string;
  onboardingUrl: string;
  expiresAt: string;
}

// ---------------------------------------------------------------------------
// Integrations & Configuration Vault DTOs
// ---------------------------------------------------------------------------

export type IntegrationInputType = 'text' | 'password' | 'number' | 'url' | 'email' | 'select';
export type IntegrationSourceType = 'vault' | 'env' | 'unset';
export type IntegrationStatusType = 'active' | 'standby' | 'error' | 'unconfigured';

export interface IntegrationFieldSpecDto {
  key: string;
  label: string;
  envKey: string;
  placeholder: string;
  defaultValue?: string;
  required: boolean;
  isSecret: boolean;
  inputType: IntegrationInputType;
  options?: string[];
  helpText?: string;
}

export interface MaskedSecretFieldDto {
  key: string;
  label: string;
  envKey: string;
  placeholder: string;
  required: boolean;
  maskedValue: string;
  hasValue: boolean;
  source: IntegrationSourceType;
}

export interface IntegrationProviderItemDto {
  provider: string;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  status: IntegrationStatusType;
  source: IntegrationSourceType;
  publicFields: IntegrationFieldSpecDto[];
  publicConfig: Record<string, string>;
  secretFields: MaskedSecretFieldDto[];
  lastTestedAt?: string | null;
  lastTestOk?: boolean | null;
  lastTestMessage?: string;
  updatedBy?: string;
  updatedAt?: string | null;
}

export interface IntegrationCredentialRowDto {
  envKey: string;
  provider: string;
  providerName: string;
  fieldKey: string;
  label: string;
  isSecret: boolean;
  maskedValue: string;
  hasValue: boolean;
  source: IntegrationSourceType;
}

export interface IntegrationAuditEventDto {
  id: string;
  actor: string;
  action: string;
  provider: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface IntegrationTestResultDto {
  ok: boolean;
  message: string;
  latencyMs: number;
  details?: Record<string, unknown>;
}

export interface SupabaseKeepAliveResultDto {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  jobName: string;
  database: 'active' | 'degraded';
  storage: 'active' | 'skipped' | 'degraded';
  latencyMs: number;
  recordedAt: string;
}
