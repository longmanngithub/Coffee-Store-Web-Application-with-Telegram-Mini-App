import type {
  AccountLinkCodeDto,
  AdminCustomerDetailResponseDto,
  AdminCustomerPlatformFilter,
  AdminCustomersListResponseDto,
  AllergenClaimStatus,
  AllergenTag,
  ApiErrorEnvelope,
  AuditLogEntryDto,
  AuthProvidersDto,
  StaffAuditLogsResponseDto,
  BranchCapacityStatusDto,
  BranchDeliveryConfigDto,
  BranchDeliveryReadinessRowDto,
  BranchDeliveryZoneDto,
  BranchDisruptionMode,
  BranchEquipmentStatusDto,
  BranchIngredientStockDto,
  BranchInventoryLedgerResponseDto,
  BranchOperationsReportDto,
  BranchProductOverrideDto,
  CartDto,
  CategoryDto,
  ChecklistRecurrenceRule,
  ChecklistRunDto,
  ChecklistRunStatus,
  ChecklistTemplateDto,
  ChecklistTemplateItemDef,
  ChecklistType,
  CheckoutCutluySessionResponseDto,
  CheckoutSessionStatusDto,
  CheckoutStripeSessionResponseDto,
  CustomerDeliveryAddressDto,
  CustomerDeliveryTrackingDto,
  CustomerDto,
  CustomerFavoriteDto,
  CustomerLoyaltySummaryDto,
  CustomerPassDto,
  CustomerPassPurchaseDto,
  CutluyPaymentResponseDto,
  CutluyUsageDto,
  DeliveryAssignmentDto,
  DeliveryAssignmentEventDto,
  DeliveryFeeType,
  DeliveryHoursWindowDto,
  DeliveryQuoteDto,
  DeliveryReportDto,
  DeliveryVehicleDto,
  DeliveryZoneType,
  DemandForecastReportDto,
  DietaryTag,
  DiscountScopeType,
  DiscountType,
  DiscoveryMerchantDto,
  DiscoveryProductDto,
  DistanceFeeTierDto,
  DriverAvailabilityStatus,
  DriverAvailabilitySummaryDto,
  DriverDocumentDto,
  DriverDocumentType,
  DriverExpenseCategory,
  DriverExpenseDto,
  DriverOnboardingQrDto,
  DriverSafetyCheckDto,
  DriverTrackingDeviceDto,
  FulfillmentMode,
  OpsSignoffDto,
  OpsSignoffStatus,
  MerchantDeliveryDefaultsDto,
  TrackingFreshnessState,
  VehicleStatus,
  VehicleType,
  EquipmentBranchOverviewDto,
  EquipmentInspectionLogDto,
  EquipmentMaintenanceScheduleDto,
  EquipmentOperationalStatus,
  EquipmentRepairTicketDto,
  EquipmentSimulationScenario,
  EvidenceMigrationAssetStatusDto,
  EvidenceMigrationExecutionResultDto,
  EvidenceMigrationStatusResponseDto,
  InspectionOutcome,
  IntegrationAuditEventDto,
  IntegrationCredentialRowDto,
  IntegrationProviderItemDto,
  IntegrationTestResultDto,
  InventoryCostAdjustmentDto,
  InventoryCountSessionDto,
  InventoryItemDto,
  InventoryItemType,
  InventoryLocationDto,
  InventoryLotDto,
  InventoryLotStatus,
  InventoryPolicyDto,
  InventoryMarginReportDto,
  InventoryReconciliationReportDto,
  InventoryValuationMethod,
  InventoryWasteReason,
  InventoryWasteRecordDto,
  KdsStationCode,
  KdsStationTicketDto,
  KdsTicketStatus,
  LeaveRequestStatus,
  LeaveType,
  LoyaltyLedgerEntryDto,
  LoyaltyProgramConfigDto,
  LoyaltyRedemptionPreviewDto,
  LoyaltyTierDto,
  MaintenanceTaskType,
  ManualPaymentMethod,
  MarketingConsentStatus,
  MediaAssetDto,
  MediaFolder,
  MenuDiscountDto,
  MenuResponseDto,
  MerchantApplicationDto,
  MerchantCustomDomainDto,
  MerchantExchangeRateDto,
  MerchantMembershipSummaryDto,
  MerchantPricingPolicyDto,
  MerchantRoleDto,
  MerchantSubscriptionDto,
  MetricDefinitionDto,
  MfaSetupDto,
  NotificationDeliveryDto,
  OptionGroupDto,
  OptionSelectionType,
  OptionValueDto,
  OpaEvaluateDecisionDto,
  OpaPolicyMetadataDto,
  OrderDto,
  OrderPackagingItemDto,
  OrderPriorityLevel,
  OrderReceiptInvoiceDto,
  OrderRefundDto,
  OrderRefundMethod,
  OrderStatus,
  PackagingItemStatus,
  PayrollOverlapDisputesResponseDto,
  PassFinalizeMilestone,
  PassNoShowPolicy,
  PassPlanDto,
  PassPlanType,
  AlreadyRedeemedPassRefundPolicy,
  LoyaltyEarnMilestone,
  PaymentIntentResponseDto,
  PaymentProvidersConfigDto,
  PaymentReconciliationSummaryDto,
  PaymentStatus,
  PaymentVerificationRecordDto,
  PerformanceReviewType,
  PerformanceReviewVisibility,
  PickupLocationDto,
  PilotAvailabilityOverviewDto,
  PlatformRole,
  PosRegisterSessionDto,
  PreparedBatchDto,
  PricingAdjustmentApprovalDto,
  PrivacyExportDto,
  PrivacyOverviewDto,
  ProductAvailabilityRestrictionDto,
  ProductBundleDto,
  ProductDetailDto,
  ProductDirectCostBreakdownDto,
  ProductRecipeItemDto,
  RepairTicketPriority,
  ReportDrilldownResponseDto,
  ReportingCsvType,
  ReportingDrilldownKind,
  ReportingOverviewDto,
  SalesAndPaymentsReportDto,
  RepairTicketStatus,
  ShiftStatus,
  ShiftSwapStatus,
  SkillProficiencyLevel,
  StaffGoalDto,
  StaffGoalStatus,
  StaffKioskTerminalDto,
  StaffKioskTerminalRosterDto,
  StaffLeaveRequestDto,
  StaffOperationalAlertDto,
  StaffOperationalContextDto,
  StaffOpsPolicyConfigDto,
  StaffOpsRosterMemberDto,
  StaffPerformanceReviewDto,
  StaffShiftDto,
  StaffShiftSwapRequestDto,
  StaffSkillDto,
  StaffTimeEntryDto,
  StaffTimesheetDto,
  StripeCheckoutSessionResponseDto,
  StaffTimesheetExportBatchDto,
  StaffTimesheetExportRowDto,
  StaffTrainingAssignmentDto,
  TipAllocationMethod,
  TipPoolDto,
  TipReconciliationPreviewDto,
  TimePunchSource,
  TimePunchType,
  TimesheetExportBatchComposition,
  TrainingAssignmentStatus,
  TrainingCategory,
  TrainingModuleDto,
  ProductSummaryDto,
  PromoBannerDto,
  PurchaseOrderDto,
  PurchaseOrderStatus,
  PurchaseReceiptQualityStatus,
  RecipeRuleType,
  RecipeUnit,
  ReorderResponseDto,
  ReplenishmentSuggestionDto,
  SaasPlanDto,
  ScheduledPriceChangeDto,
  StaffRole,
  StaffUserDto,
  StampRewardType,
  StockTransferDto,
  StockTransferStatus,
  StoreSettingsDto,
  StorefrontCollectionDto,
  StorefrontPageDto,
  StorefrontRedirectDto,
  StorefrontResponseDto,
  SupplierDto,
  SupplierPriceHistoryDto,
  SupportedCurrency,
  SupportedLocale,
  TaxCategoryDto,
  TelegramLoginPollResponseDto,
  TelegramLoginRequestDto,
  TelegramWidgetAuthPayload,
  TemperatureMode,
  ThirdPartyAuthProvider,
  ThirdPartyProfilePictureDto,
  UsageAndYieldReportDto,
  UserSessionDto
} from '@coffee/shared';
import { ACTIVE_MERCHANT_SLUG } from './tenantPath.js';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

// Telegram Bearer token stays strictly in memory (never localStorage).
let telegramSessionToken: string | null = null;
let clientLocale: SupportedLocale = 'en';

export function setClientLocale(locale: SupportedLocale): void {
  clientLocale = locale;
}

export function getClientLocale(): SupportedLocale {
  return clientLocale;
}

export function setExplicitMerchantSlug(_slug: string | null): void {
  // Single-business Kampot Coffee release: client requests stay anchored to Kampot Coffee.
}

export function resolveClientMerchantSlug(): string {
  return ACTIVE_MERCHANT_SLUG;
}

export function setTelegramSessionToken(token: string | null): void {
  telegramSessionToken = token;
}

export function getTelegramSessionToken(): string | null {
  return telegramSessionToken;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (telegramSessionToken && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${telegramSessionToken}`);
  }
  if (!headers.has('x-merchant-slug')) {
    headers.set('x-merchant-slug', resolveClientMerchantSlug());
  }
  if (!headers.has('x-locale')) {
    headers.set('x-locale', clientLocale);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include'
  });

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const envelope = json as ApiErrorEnvelope | null;
    throw new ApiClientError(
      res.status,
      envelope?.error?.code ?? `HTTP_${res.status}`,
      envelope?.error?.message ?? 'Request failed. Please try again.',
      envelope?.error?.details
    );
  }

  return json as T;
}

async function requestText(path: string, init: RequestInit = {}): Promise<string> {
  const headers = new Headers(init.headers);
  if (telegramSessionToken && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${telegramSessionToken}`);
  }
  if (!headers.has('x-merchant-slug')) {
    headers.set('x-merchant-slug', resolveClientMerchantSlug());
  }
  if (!headers.has('x-locale')) {
    headers.set('x-locale', clientLocale);
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include'
  });
  const text = await res.text();
  if (!res.ok) {
    let envelope: ApiErrorEnvelope | null = null;
    try {
      envelope = JSON.parse(text) as ApiErrorEnvelope;
    } catch {
      envelope = null;
    }
    throw new ApiClientError(
      res.status,
      envelope?.error?.code ?? `HTTP_${res.status}`,
      envelope?.error?.message ?? 'Request failed. Please try again.',
      envelope?.error?.details
    );
  }
  return text;
}

export interface StaffMenuResponse {
  locations?: PickupLocationDto[];
  branchOverrides?: BranchProductOverrideDto[];
  categories: CategoryDto[];
  products: Array<
    ProductSummaryDto & {
      optionGroups?: OptionGroupDto[];
      recipeItems?: ProductRecipeItemDto[];
    }
  >;
  optionGroups: Array<Omit<OptionGroupDto, 'defaultOptionValueId'>>;
}

export interface CreateCheckoutOrderPayload {
  pickupName: string;
  contactPhone: string;
  pickupLocationId?: string;
  fulfillmentMode?: FulfillmentMode;
  savedAddressId?: string;
  deliveryAddress?: {
    label?: string;
    recipientName?: string | null;
    contactPhone?: string | null;
    addressLine: string;
    landmark?: string | null;
    deliveryInstructions?: string | null;
    latitude: number;
    longitude: number;
    saveToProfile?: boolean;
  };
  expectedQuote?: {
    branchId: string;
    deliveryFeeCents: number;
    totalCents: number;
    quoteHash: string;
  };
  checkoutCurrency?: SupportedCurrency;
  tipCents?: number;
  adjustmentCode?: string;
  promoCode?: string;
  expectedTotalCents?: number;
  passId?: string;
  passDrinksToRedeem?: number;
  redeemPoints?: number;
}

export const api = {
  store: {
    get: () => request<{ store: StoreSettingsDto; locations: PickupLocationDto[] }>('/api/store'),
    update: (payload: Partial<Omit<StoreSettingsDto, 'currency' | 'updatedAt'>>) =>
      request<{ store: StoreSettingsDto }>('/api/staff/store', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      })
  },

  locations: {
    list: () => request<{ locations: PickupLocationDto[] }>('/api/locations'),
    capacity: (locationId: string) =>
      request<{ capacity: BranchCapacityStatusDto }>(`/api/locations/${locationId}/capacity`),
    create: (payload: {
      slug: string;
      name: string;
      district: string;
      address: string;
      pickupInstructions: string;
      operatingHoursText?: string;
      isOpen?: boolean;
    }) =>
      request<{ location: PickupLocationDto }>('/api/staff/locations', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (
      locationId: string,
      payload: Partial<
        Pick<
          PickupLocationDto,
          'name' | 'district' | 'address' | 'pickupInstructions' | 'operatingHoursText' | 'isOpen'
        >
      >
    ) =>
      request<{ location: PickupLocationDto }>(`/api/staff/locations/${locationId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      })
  },

  staffTelegram: {
    syncCommands: () =>
      request<{ ok: boolean; commands: Array<{ command: string; description: string }> }>(
        '/api/staff/telegram/sync-commands',
        { method: 'POST' }
      )
  },

  menu: {
    list: (params?: { branchId?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.search) qs.set('search', params.search);
      const query = qs.toString();
      return request<MenuResponseDto>(query ? `/api/menu?${query}` : '/api/menu');
    },
    detail: (
      slug: string,
      params?: {
        branchId?: string;
        optionValueIds?: string[];
        optionQuantities?: Record<string, number>;
      }
    ) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.optionValueIds && params.optionValueIds.length > 0) {
        qs.set('optionValueIds', params.optionValueIds.join(','));
      }
      if (params?.optionQuantities && Object.keys(params.optionQuantities).length > 0) {
        qs.set('optionQuantities', JSON.stringify(params.optionQuantities));
      }
      const query = qs.toString();
      return request<{ product: ProductDetailDto }>(
        `/api/menu/${encodeURIComponent(slug)}${query ? `?${query}` : ''}`
      );
    }
  },

  auth: {
    providers: () => request<AuthProvidersDto>('/api/auth/providers'),
    telegramVerify: (initData: string) =>
      request<{ sessionToken: string; customer: CustomerDto }>('/api/auth/telegram/verify', {
        method: 'POST',
        body: JSON.stringify({ initData })
      }),
    telegramWriteAccess: () =>
      request<{ allowsWriteToPm: boolean }>('/api/auth/telegram/write-access', {
        method: 'POST'
      }),
    requestTelegramLogin: () =>
      request<TelegramLoginRequestDto>('/api/auth/telegram/login-request', {
        method: 'POST'
      }),
    pollTelegramLogin: (loginToken: string) =>
      request<TelegramLoginPollResponseDto>('/api/auth/telegram/login-poll', {
        method: 'POST',
        body: JSON.stringify({ loginToken })
      }),
    telegramWidgetLogin: (payload: TelegramWidgetAuthPayload) =>
      request<{ customer: CustomerDto }>('/api/auth/telegram/widget', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    telegramWebLogout: () =>
      request<{ ok: boolean }>('/api/auth/telegram/logout', {
        method: 'POST'
      }),
    updateProfile: (payload: {
      displayName?: string;
      phone?: string | null;
      preferredLocale?: SupportedLocale;
      image?: string | null;
    }) =>
      request<{ customer: CustomerDto }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    getThirdPartyPicture: (provider?: ThirdPartyAuthProvider) => {
      const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
      return request<ThirdPartyProfilePictureDto>(
        `/api/auth/profile/third-party-picture${qs}`
      );
    },
    syncThirdPartyPicture: (provider?: ThirdPartyAuthProvider) =>
      request<ThirdPartyProfilePictureDto & { customer: CustomerDto }>(
        '/api/auth/profile/third-party-picture',
        {
          method: 'POST',
          body: JSON.stringify(provider ? { provider } : {})
        }
      ),
    createLinkCode: () =>
      request<AccountLinkCodeDto>('/api/auth/link/code', {
        method: 'POST'
      }),
    redeemLinkCode: (code: string) =>
      request<{ customer: CustomerDto; merged: boolean }>('/api/auth/link/redeem', {
        method: 'POST',
        body: JSON.stringify({ code })
      }),
    unlinkTelegram: () =>
      request<{ customer: CustomerDto }>('/api/auth/unlink/telegram', {
        method: 'POST'
      }),
    me: () => request<{ customer: CustomerDto }>('/api/auth/me'),
    guest: (payload: {
      displayName?: string;
      phone?: string;
      preferredLocale?: SupportedLocale;
    }) =>
      request<{ customer: CustomerDto }>('/api/auth/guest', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    sendOtp: (payload: { email: string; purpose?: 'login' | 'recovery' }) =>
      request<{ ok: boolean; expiresAt: string }>('/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    verifyOtp: (payload: { email: string; code: string }) =>
      request<{ ok: boolean; customer: { id: string; displayName: string; email: string } }>(
        '/api/auth/otp/verify',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    mfaSetup: () => request<MfaSetupDto>('/api/auth/mfa/setup', { method: 'POST' }),
    mfaConfirm: (code: string) =>
      request<{ ok: boolean; enabled: boolean }>('/api/auth/mfa/confirm', {
        method: 'POST',
        body: JSON.stringify({ code })
      }),
    mfaVerify: (code: string) =>
      request<{ verified: boolean; method: string; remainingRecoveryCodes?: number }>(
        '/api/auth/mfa/verify',
        { method: 'POST', body: JSON.stringify({ code }) }
      ),
    listSessions: () => request<{ sessions: UserSessionDto[] }>('/api/auth/sessions'),
    revokeSession: (sessionId: string) =>
      request<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE'
      }),
    businesses: () =>
      request<{
        memberships: MerchantMembershipSummaryDto[];
        platformRole: PlatformRole | null;
      }>('/api/auth/businesses')
  },

  privacy: {
    overview: () => request<PrivacyOverviewDto>('/api/privacy/overview'),
    updateConsent: (payload: {
      marketingConsentStatus: MarketingConsentStatus;
      preferredLocale?: SupportedLocale;
      channel?: 'web' | 'telegram' | 'email' | 'all';
    }) =>
      request<{
        marketingConsentStatus: MarketingConsentStatus;
        marketingConsentedAt: string | null;
        preferredLocale: SupportedLocale;
      }>('/api/privacy/consent', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    exportData: () =>
      request<{ request: unknown; export: PrivacyExportDto }>('/api/privacy/export', {
        method: 'POST'
      }),
    deleteAccount: (payload: { reason?: string; confirmPhrase: 'ANONYMIZE' }) =>
      request<{ ok: boolean }>('/api/privacy/delete', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  cart: {
    get: (params?: {
      branchId?: string;
      tipCents?: number;
      adjustmentCode?: string;
      promoCode?: string;
      checkoutCurrency?: SupportedCurrency;
    }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.tipCents !== undefined && params.tipCents > 0) {
        qs.set('tipCents', String(params.tipCents));
      }
      if (params?.adjustmentCode) qs.set('adjustmentCode', params.adjustmentCode);
      if (params?.promoCode) qs.set('promoCode', params.promoCode);
      if (params?.checkoutCurrency) qs.set('checkoutCurrency', params.checkoutCurrency);
      const q = qs.toString();
      return request<{ cart: CartDto; promoCodeError?: { code: string; message: string } }>(
        q ? `/api/cart?${q}` : '/api/cart'
      );
    },
    applyPromoCode: (payload: {
      code: string;
      branchId?: string;
      tipCents?: number;
      checkoutCurrency?: SupportedCurrency;
    }) =>
      request<{ ok: boolean; code: string; cart: CartDto }>('/api/cart/promo-code', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    addItem: (payload: {
      productId: string;
      quantity: number;
      optionValueIds: string[];
      optionQuantities?: Record<string, number>;
      branchId?: string;
      specialInstructions?: string | null;
    }) =>
      request<{ cart: CartDto }>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    addBundle: (payload: {
      bundleId: string;
      branchId?: string;
      quantity?: number;
      selections: Array<{
        slotId: string;
        productId: string;
        optionValueIds?: string[];
        optionQuantities?: Record<string, number>;
        specialInstructions?: string | null;
      }>;
    }) =>
      request<{ cart: CartDto; bundleInstanceKey: string }>('/api/cart/bundles', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    merge: (payload: { guestCustomerId: string; branchId?: string }) =>
      request<{ mergedCount: number; cart: CartDto }>('/api/cart/merge', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateItem: (
      itemId: string,
      payload: {
        quantity?: number;
        optionValueIds?: string[];
        optionQuantities?: Record<string, number>;
        branchId?: string;
        specialInstructions?: string | null;
      }
    ) =>
      request<{ cart: CartDto }>(`/api/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    removeItem: (itemId: string, params?: { branchId?: string }) => {
      const qs = params?.branchId ? `?branchId=${encodeURIComponent(params.branchId)}` : '';
      return request<{ cart: CartDto }>(`/api/cart/items/${itemId}${qs}`, {
        method: 'DELETE'
      });
    },
    updateBundle: (
      bundleInstanceKey: string,
      payload: {
        bundleId: string;
        branchId?: string;
        quantity?: number;
        selections: Array<{
          slotId: string;
          productId: string;
          optionValueIds?: string[];
          optionQuantities?: Record<string, number>;
          specialInstructions?: string | null;
        }>;
      }
    ) =>
      request<{ cart: CartDto; bundleInstanceKey: string }>(
        `/api/cart/bundles/${encodeURIComponent(bundleInstanceKey)}`,
        { method: 'PUT', body: JSON.stringify(payload) }
      ),
    removeBundle: (bundleInstanceKey: string, params?: { branchId?: string }) => {
      const qs = params?.branchId ? `?branchId=${encodeURIComponent(params.branchId)}` : '';
      return request<{ cart: CartDto }>(
        `/api/cart/bundles/${encodeURIComponent(bundleInstanceKey)}${qs}`,
        { method: 'DELETE' }
      );
    }
  },

  orders: {
    create: (payload: CreateCheckoutOrderPayload) =>
      request<{ order: OrderDto }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    list: () => request<{ orders: OrderDto[] }>('/api/orders'),
    get: (orderId: string) => request<{ order: OrderDto }>(`/api/orders/${orderId}`),
    reorder: (
      orderId: string,
      payload: { branchId?: string; confirmChanges?: boolean; previewOnly?: boolean } = {}
    ) =>
      request<ReorderResponseDto>(`/api/orders/${orderId}/reorder`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    createPaymentIntent: (orderId: string) =>
      request<PaymentIntentResponseDto>(`/api/orders/${orderId}/payment-intent`, {
        method: 'POST'
      }),
    createStripeCheckoutSession: (orderId: string) =>
      request<StripeCheckoutSessionResponseDto>(`/api/orders/${orderId}/stripe-checkout-session`, {
        method: 'POST',
        body: JSON.stringify({})
      }),
    confirmStripe: (orderId: string) =>
      request<{ confirmed: boolean; order: OrderDto }>(`/api/orders/${orderId}/stripe-confirm`, {
        method: 'POST',
        body: JSON.stringify({})
      }),
    createCutluyPayment: (orderId: string) =>
      request<CutluyPaymentResponseDto>(`/api/orders/${orderId}/cutluy-payment`, {
        method: 'POST'
      }),
    cancelUnpaid: (orderId: string) =>
      request<{ ok: boolean }>(`/api/orders/${orderId}/cancel-unpaid`, {
        method: 'POST'
      }),
    confirmPickup: (orderId: string) =>
      request<{ order: OrderDto; pickupAcknowledged?: boolean }>(
        `/api/orders/${orderId}/confirm-pickup`,
        {
          method: 'POST'
        }
      ),
    getReceipt: (orderId: string) =>
      request<{ receipt: OrderReceiptInvoiceDto; order: OrderDto }>(
        `/api/orders/${orderId}/receipt`
      )
  },

  checkout: {
    createStripeSession: (payload: CreateCheckoutOrderPayload) =>
      request<CheckoutStripeSessionResponseDto>('/api/checkout/stripe-session', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    confirmStripeSession: (sessionId: string) =>
      request<{ confirmed: boolean; order: OrderDto | null }>(
        `/api/checkout/sessions/${sessionId}/stripe-confirm`,
        {
          method: 'POST',
          body: JSON.stringify({})
        }
      ),
    createCutluySession: (payload: CreateCheckoutOrderPayload) =>
      request<CheckoutCutluySessionResponseDto>('/api/checkout/cutluy-session', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getSession: (sessionId: string) =>
      request<CheckoutSessionStatusDto>(`/api/checkout/sessions/${sessionId}`),
    cancelSession: (sessionId: string) =>
      request<{ ok: boolean }>(`/api/checkout/sessions/${sessionId}/cancel`, {
        method: 'POST'
      }),
    confirmCod: (
      payload: CreateCheckoutOrderPayload & {
        note?: string;
      }
    ) =>
      request<{ order: OrderDto }>('/api/checkout/cod', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  bundles: {
    list: (params?: { branchId?: string }) => {
      const qs = params?.branchId ? `?branchId=${encodeURIComponent(params.branchId)}` : '';
      return request<{ bundles: ProductBundleDto[] }>(`/api/bundles${qs}`);
    }
  },

  storefront: {
    get: (params?: { branchId?: string }) => {
      const qs = params?.branchId ? `?branchId=${encodeURIComponent(params.branchId)}` : '';
      return request<StorefrontResponseDto>(`/api/storefront${qs}`);
    },
    getPage: (slug: string) =>
      request<{ page: StorefrontPageDto }>(`/api/storefront/pages/${encodeURIComponent(slug)}`)
  },

  discovery: {
    merchants: (params?: {
      q?: string;
      lat?: number;
      lng?: number;
      maxDistanceKm?: number;
      openNow?: boolean;
      serviceMode?: 'pickup' | 'delivery';
    }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set('q', params.q);
      if (params?.lat !== undefined) qs.set('lat', String(params.lat));
      if (params?.lng !== undefined) qs.set('lng', String(params.lng));
      if (params?.maxDistanceKm !== undefined) qs.set('maxDistanceKm', String(params.maxDistanceKm));
      if (params?.openNow) qs.set('openNow', 'true');
      if (params?.serviceMode) qs.set('serviceMode', params.serviceMode);
      const q = qs.toString();
      return request<{
        merchants: DiscoveryMerchantDto[];
        filters: { serviceMode: string; supportedServiceModes: string[] };
        notice?: string;
      }>(q ? `/api/discovery/merchants?${q}` : '/api/discovery/merchants');
    },
    products: (params?: {
      q?: string;
      dietaryTag?: string;
      allergenExclude?: string;
      maxPriceCents?: number;
      lat?: number;
      lng?: number;
      maxDistanceKm?: number;
      merchantSlug?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.q) qs.set('q', params.q);
      if (params?.dietaryTag) qs.set('dietaryTag', params.dietaryTag);
      if (params?.allergenExclude) qs.set('allergenExclude', params.allergenExclude);
      if (params?.maxPriceCents !== undefined) qs.set('maxPriceCents', String(params.maxPriceCents));
      if (params?.lat !== undefined) qs.set('lat', String(params.lat));
      if (params?.lng !== undefined) qs.set('lng', String(params.lng));
      if (params?.maxDistanceKm !== undefined) qs.set('maxDistanceKm', String(params.maxDistanceKm));
      if (params?.merchantSlug) qs.set('merchantSlug', params.merchantSlug);
      const q = qs.toString();
      return request<{ products: DiscoveryProductDto[] }>(
        q ? `/api/discovery/products?${q}` : '/api/discovery/products'
      );
    }
  },

  favorites: {
    list: (params?: { branchId?: string }) => {
      const qs = params?.branchId ? `?branchId=${encodeURIComponent(params.branchId)}` : '';
      return request<{ favorites: CustomerFavoriteDto[] }>(`/api/favorites${qs}`);
    },
    create: (payload: {
      productId: string;
      label?: string;
      optionValueIds?: string[];
      optionQuantities?: Record<string, number>;
      specialInstructions?: string | null;
    }) =>
      request<{ favorite: CustomerFavoriteDto }>('/api/favorites', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    remove: (favoriteId: string) =>
      request<{ ok: boolean }>(`/api/favorites/${favoriteId}`, { method: 'DELETE' }),
    addToCart: (favoriteId: string, payload?: { branchId?: string; quantity?: number }) =>
      request<{ cart: CartDto }>(`/api/favorites/${favoriteId}/add-to-cart`, {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      })
  },

  payments: {
    providers: () => request<PaymentProvidersConfigDto>('/api/payments/providers'),
    cutluyUsage: () => request<CutluyUsageDto>('/api/staff/payments/cutluy-usage'),
    confirmCod: (payload: { orderId: string; note?: string }) =>
      request<{ order: OrderDto }>('/api/payments/cod/confirm', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  staffAuth: {
    me: () => request<{ staff: StaffUserDto }>('/api/auth/staff/me'),
    updateMe: (payload: { displayName?: string; avatarUrl?: string | null }) =>
      request<{ staff: StaffUserDto }>('/api/auth/staff/me', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      })
  },

  staffCustomers: {
    list: (params: {
      search?: string;
      platform?: AdminCustomerPlatformFilter;
      limit?: number;
      offset?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params.search && params.search.trim().length > 0) {
        qs.set('search', params.search.trim());
      }
      if (params.platform && params.platform !== 'all') {
        qs.set('platform', params.platform);
      }
      if (params.limit !== undefined) {
        qs.set('limit', String(params.limit));
      }
      if (params.offset !== undefined) {
        qs.set('offset', String(params.offset));
      }
      const query = qs.toString();
      return request<AdminCustomersListResponseDto>(
        query ? `/api/staff/customers?${query}` : '/api/staff/customers'
      );
    },
    get: (customerId: string) =>
      request<AdminCustomerDetailResponseDto>(`/api/staff/customers/${customerId}`)
  },

  staffOrders: {
    list: (status?: string) =>
      request<{ orders: OrderDto[] }>(
        status ? `/api/staff/orders?status=${encodeURIComponent(status)}` : '/api/staff/orders'
      ),
    updateStatus: (
      orderId: string,
      payload: {
        status: Extract<OrderStatus, 'preparing' | 'ready_for_pickup' | 'completed' | 'canceled'>;
        cancelReason?: string;
      }
    ) =>
      request<{ order: OrderDto }>(`/api/staff/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    sendAlert: (orderId: string, payload: { message: string }) =>
      request<{
        ok: boolean;
        channels: { telegramSent: boolean; emailSent: boolean };
        order: OrderDto;
      }>(`/api/staff/orders/${orderId}/alert`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    paymentVerifications: (orderId: string) =>
      request<{ verifications: PaymentVerificationRecordDto[] }>(
        `/api/staff/orders/${orderId}/payment-verifications`
      ),
    verifyPayment: (
      orderId: string,
      payload: { externalReference?: string; note?: string }
    ) =>
      request<{ verification: PaymentVerificationRecordDto; order: OrderDto }>(
        `/api/staff/orders/${orderId}/verify-payment`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    recordManualPayment: (
      orderId: string,
      payload: {
        method: ManualPaymentMethod;
        amountCents?: number;
        externalReference?: string;
        note?: string;
      }
    ) =>
      request<{ verification: PaymentVerificationRecordDto; order: OrderDto }>(
        `/api/staff/orders/${orderId}/record-manual-payment`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    correctPayment: (
      orderId: string,
      payload: { action: 'reject' | 'reverse'; note: string }
    ) =>
      request<{ verification: PaymentVerificationRecordDto; order: OrderDto }>(
        `/api/staff/orders/${orderId}/correct-payment`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    accept: (orderId: string) =>
      request<{ order: OrderDto; alreadyAccepted: boolean }>(
        `/api/staff/orders/${orderId}/accept`,
        { method: 'POST' }
      ),
    verifyPickup: (
      orderId: string,
      payload: { code: string; branchId?: string; note?: string }
    ) =>
      request<{ order: OrderDto; isSimulatedHandoff: boolean }>(
        `/api/staff/orders/${orderId}/verify-pickup`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    verifyPickupByCode: (payload: { code: string; branchId?: string; note?: string }) =>
      request<{ order: OrderDto; isSimulatedHandoff: boolean }>('/api/staff/pickup/verify-code', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    sendPickupReminder: (orderId: string) =>
      request<{ ok: boolean; channels: { telegramSent: boolean; emailSent: boolean }; order: OrderDto }>(
        `/api/staff/orders/${orderId}/pickup-reminder`,
        { method: 'POST' }
      ),
    extendPickup: (
      orderId: string,
      payload: { additionalMinutes?: number; reason: string; reissueCode?: boolean }
    ) =>
      request<{ order: OrderDto }>(`/api/staff/orders/${orderId}/extend-pickup`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    markNoShow: (orderId: string, payload?: { note?: string }) =>
      request<{ order: OrderDto }>(`/api/staff/orders/${orderId}/no-show`, {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    updatePriority: (
      orderId: string,
      payload: { priorityLevel: OrderPriorityLevel; note?: string }
    ) =>
      request<{ order: OrderDto }>(`/api/staff/orders/${orderId}/priority`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getPackaging: (orderId: string) =>
      request<{ packagingItems: OrderPackagingItemDto[]; packagingReady: boolean }>(
        `/api/staff/orders/${orderId}/packaging`
      ),
    updatePackaging: (
      orderId: string,
      payload: {
        items: Array<{
          packagingCode: string;
          status: PackagingItemStatus;
          packedQty: number;
          substitutePackagingCode?: string | null;
          substitutePackagingName?: string | null;
          note?: string | null;
        }>;
      }
    ) =>
      request<{ packagingItems: OrderPackagingItemDto[]; order: OrderDto }>(
        `/api/staff/orders/${orderId}/packaging`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    modify: (
      orderId: string,
      payload: {
        pickupName?: string;
        contactPhone?: string;
        itemUpdates?: Array<{ orderItemId: string; specialInstructions?: string | null }>;
        reason: string;
      }
    ) =>
      request<{ order: OrderDto }>(`/api/staff/orders/${orderId}/modify`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    cancelWithStage: (
      orderId: string,
      payload: { reason: string; requestApprovalOnly?: boolean }
    ) =>
      request<{ order: OrderDto; approvalPending: boolean; needsRefund?: boolean }>(
        `/api/staff/orders/${orderId}/cancel`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    createRefund: (
      orderId: string,
      payload: {
        amountCents: number;
        refundMethod: OrderRefundMethod;
        externalReference?: string;
        idempotencyKey?: string;
        reason: string;
        verifyImmediately?: boolean;
      }
    ) =>
      request<{ refund: OrderRefundDto; order: OrderDto }>(
        `/api/staff/orders/${orderId}/refunds`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    verifyRefund: (
      orderId: string,
      refundId: string,
      payload?: { externalReference?: string; note?: string }
    ) =>
      request<{ refund: OrderRefundDto; order: OrderDto }>(
        `/api/staff/orders/${orderId}/refunds/${refundId}/verify`,
        { method: 'POST', body: JSON.stringify(payload ?? {}) }
      ),
    resolveException: (
      orderId: string,
      exceptionId: string,
      payload: { resolutionNote: string }
    ) =>
      request<{ order: OrderDto }>(
        `/api/staff/orders/${orderId}/exceptions/${exceptionId}/resolve`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    generateInvoice: (
      orderId: string,
      payload: {
        documentType?: 'receipt' | 'tax_invoice';
        customerTaxName?: string | null;
        customerTaxId?: string | null;
      }
    ) =>
      request<{ invoice: OrderReceiptInvoiceDto }>(`/api/staff/orders/${orderId}/invoice`, {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  staffKds: {
    tickets: (params?: { branchId?: string; station?: KdsStationCode; includeCompleted?: boolean }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.station) qs.set('station', params.station);
      if (params?.includeCompleted) qs.set('includeCompleted', 'true');
      const q = qs.toString();
      return request<{
        tickets: KdsStationTicketDto[];
        stationCounts?: Record<KdsStationCode, number>;
        totalActiveCount?: number;
        syncedAt: string;
      }>(
        q ? `/api/staff/kds/tickets?${q}` : '/api/staff/kds/tickets'
      );
    },
    bumpTicket: (
      ticketId: string,
      payload?: {
        targetStatus?: KdsTicketStatus;
        expectedVersion?: number;
        mutationKey?: string;
      }
    ) =>
      request<{ ticket: KdsStationTicketDto; order: OrderDto; idempotentReplay: boolean }>(
        `/api/staff/kds/tickets/${ticketId}/bump`,
        { method: 'POST', body: JSON.stringify(payload ?? {}) }
      )
  },

  staffCapacity: {
    get: (branchId: string) =>
      request<{ capacity: BranchCapacityStatusDto }>(
        `/api/staff/capacity?branchId=${encodeURIComponent(branchId)}`
      ),
    update: (
      branchId: string,
      payload: Partial<{
        maxConcurrentOrders: number;
        maxActiveCupsPerWindow: number;
        windowMinutes: number;
        baseLeadTimeMinutes: number;
        throttleThresholdPct: number;
        throttleExtraMinutes: number;
        isPaused: boolean;
        pauseReason: string | null;
        pausedUntilAt: string | null;
        disruptionMode: BranchDisruptionMode;
      }>
    ) =>
      request<{ capacity: BranchCapacityStatusDto }>(`/api/staff/capacity/${branchId}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    triggerDisruption: (
      branchId: string,
      payload: {
        disruptionMode: BranchDisruptionMode;
        pauseOrdering: boolean;
        reason: string;
        notifyActiveCustomers?: boolean;
      }
    ) =>
      request<{ ok: boolean; affectedOrdersCount: number }>(
        `/api/staff/branches/${branchId}/disruption`,
        { method: 'POST', body: JSON.stringify(payload) }
      )
  },

  staffPos: {
    createOrder: (payload: {
      branchId: string;
      pickupName?: string;
      contactPhone?: string;
      checkoutCurrency?: SupportedCurrency;
      paymentMethod?:
        | 'cash'
        | 'external_khqr'
        | 'cutluy_khqr'
        | 'demo_payment'
        | 'unpaid_hold'
        | 'sandbox_test';
      cashReceivedCents?: number;
      cashReceivedMinor?: number;
      externalReference?: string;
      registerSessionId?: string;
      tipCents?: number;
      adjustmentCode?: string;
      items?: Array<{
        productId: string;
        quantity: number;
        optionValueIds?: string[];
        optionQuantities?: Record<string, number>;
        specialInstructions?: string | null;
      }>;
      bundles?: Array<{
        bundleId: string;
        quantity?: number;
        selections: Array<{
          slotId: string;
          productId: string;
          optionValueIds?: string[];
          optionQuantities?: Record<string, number>;
          specialInstructions?: string | null;
        }>;
      }>;
    }) =>
      request<{
        order: OrderDto;
        receipt: OrderReceiptInvoiceDto;
        cutluyPayment?: CutluyPaymentResponseDto | null;
        cashTender?: {
          receivedCents: number;
          changeDueCents: number;
          receivedMinor: number;
          changeDueMinor: number;
          currency: SupportedCurrency;
        } | null;
      }>('/api/staff/pos/orders', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getCutluyStatus: (orderId: string) =>
      request<{ order: OrderDto; paymentStatus: PaymentStatus }>(
        `/api/staff/pos/orders/${orderId}/cutluy-status`
      ),
    completeDemoPayment: (orderId: string) =>
      request<{ order: OrderDto; receipt: OrderReceiptInvoiceDto }>(
        `/api/staff/pos/orders/${orderId}/complete-demo-payment`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    reconciliation: (branchId?: string) =>
      request<{ reconciliation: PaymentReconciliationSummaryDto }>(
        branchId
          ? `/api/staff/payments/reconciliation?branchId=${encodeURIComponent(branchId)}`
          : '/api/staff/payments/reconciliation'
      )
  },

  staffRegisters: {
    listSessions: (branchId?: string) =>
      request<{ sessions: PosRegisterSessionDto[] }>(
        branchId
          ? `/api/staff/registers/sessions?branchId=${encodeURIComponent(branchId)}`
          : '/api/staff/registers/sessions'
      ),
    openSession: (payload: {
      branchId: string;
      registerCode?: string;
      openingFloatCents: number;
      note?: string;
    }) =>
      request<{ session: PosRegisterSessionDto }>('/api/staff/registers/sessions', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    addMovement: (
      sessionId: string,
      payload: {
        movementType: 'paid_in' | 'paid_out' | 'drop_to_safe';
        amountCents: number;
        reason: string;
      }
    ) =>
      request<{ session: PosRegisterSessionDto }>(
        `/api/staff/registers/sessions/${sessionId}/movements`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    closeSession: (
      sessionId: string,
      payload: { countedCashCents: number; closeNote?: string }
    ) =>
      request<{ session: PosRegisterSessionDto }>(
        `/api/staff/registers/sessions/${sessionId}/close`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    approveDiscrepancy: (sessionId: string, payload: { approvalNote: string }) =>
      request<{ session: PosRegisterSessionDto }>(
        `/api/staff/registers/sessions/${sessionId}/approve-discrepancy`,
        { method: 'POST', body: JSON.stringify(payload) }
      )
  },

  staffMenu: {
    list: (branchId?: string) =>
      request<StaffMenuResponse>(
        branchId
          ? `/api/staff/menu?branchId=${encodeURIComponent(branchId)}`
          : '/api/staff/menu'
      ),
    setBranchProductOverride: (
      locationId: string,
      productId: string,
      payload: { isAvailable?: boolean | null; priceOverrideCents?: number | null }
    ) =>
      request<{ override: BranchProductOverrideDto }>(
        `/api/staff/locations/${locationId}/products/${productId}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload)
        }
      ),
    toggleProduct: (productId: string, isAvailable: boolean) =>
      request<{ product: ProductDetailDto }>(
        `/api/staff/products/${productId}/availability`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isAvailable })
        }
      ),
    toggleOptionValue: (optionValueId: string, isAvailable: boolean) =>
      request<{ optionValue: OptionValueDto }>(
        `/api/staff/option-values/${optionValueId}/availability`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isAvailable })
        }
      ),
    createProduct: (payload: {
      categoryId: string;
      slug: string;
      name: string;
      description: string;
      imagePath?: string | null;
      basePriceCents: number;
      temperatureMode: TemperatureMode;
      isAvailable?: boolean;
      sortOrder?: number;
      optionGroupBindings?: Array<{
        optionGroupId: string;
        isRequired?: boolean;
        defaultOptionValueId?: string | null;
        sortOrder?: number;
      }>;
      allergens?: AllergenTag[];
      dietaryTags?: DietaryTag[];
      allergenClaimStatus?: AllergenClaimStatus;
      requiredEquipmentCodes?: string[];
      taxCategoryCode?: string | null;
      availableFromTime?: string | null;
      availableUntilTime?: string | null;
      startsAt?: string | null;
      endsAt?: string | null;
      recipeItems?: Array<{
        ingredientCode: string;
        ingredientName: string;
        unit: RecipeUnit;
        quantityPerUnit: number;
        optionValueId?: string | null;
        sortOrder?: number;
      }>;
    }) =>
      request<{ product: ProductDetailDto }>('/api/staff/products', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateProduct: (
      productId: string,
      payload: Partial<{
        categoryId: string;
        slug: string;
        name: string;
        description: string;
        imagePath: string | null;
        basePriceCents: number;
        temperatureMode: TemperatureMode;
        isAvailable: boolean;
        isArchived: boolean;
        sortOrder: number;
        optionGroupBindings: Array<{
          optionGroupId: string;
          isRequired?: boolean;
          defaultOptionValueId?: string | null;
          sortOrder?: number;
        }>;
        allergens: AllergenTag[];
        dietaryTags: DietaryTag[];
        allergenClaimStatus: AllergenClaimStatus;
        requiredEquipmentCodes: string[];
        taxCategoryCode: string | null;
        availableFromTime: string | null;
        availableUntilTime: string | null;
        startsAt: string | null;
        endsAt: string | null;
        recipeItems: Array<{
          ingredientCode: string;
          ingredientName: string;
          unit: RecipeUnit;
          quantityPerUnit: number;
          optionValueId?: string | null;
          ruleType?: RecipeRuleType;
          ingredientSlot?: string | null;
          scaleFactor?: number | null;
          sortOrder?: number;
        }>;
      }>
    ) =>
      request<{ product: ProductDetailDto }>(`/api/staff/products/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    archiveProduct: (productId: string) =>
      request<{ ok: boolean }>(`/api/staff/products/${productId}`, {
        method: 'DELETE'
      }),
    createCategory: (payload: { name: string; slug?: string; sortOrder?: number }) =>
      request<{ category: CategoryDto }>('/api/staff/categories', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateCategory: (
      categoryId: string,
      payload: Partial<{ name: string; slug: string; sortOrder: number }>
    ) =>
      request<{ category: CategoryDto }>(`/api/staff/categories/${categoryId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    deleteCategory: (categoryId: string) =>
      request<{ ok: boolean }>(`/api/staff/categories/${categoryId}`, {
        method: 'DELETE'
      }),
    createOptionGroup: (payload: {
      name: string;
      code?: string;
      selectionType: OptionSelectionType;
      isRequired?: boolean;
      onlyWhenIced?: boolean;
      sortOrder?: number;
    }) =>
      request<{ optionGroup: Omit<OptionGroupDto, 'defaultOptionValueId'> }>(
        '/api/staff/option-groups',
        {
          method: 'POST',
          body: JSON.stringify(payload)
        }
      ),
    updateOptionGroup: (
      groupId: string,
      payload: Partial<{
        name: string;
        selectionType: OptionSelectionType;
        isRequired: boolean;
        onlyWhenIced: boolean;
        sortOrder: number;
      }>
    ) =>
      request<{ optionGroup: Omit<OptionGroupDto, 'defaultOptionValueId'> }>(
        `/api/staff/option-groups/${groupId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload)
        }
      ),
    deleteOptionGroup: (groupId: string) =>
      request<{ ok: boolean }>(`/api/staff/option-groups/${groupId}`, {
        method: 'DELETE'
      }),
    createOptionValue: (
      groupId: string,
      payload: {
        label: string;
        code?: string;
        priceDeltaCents: number;
        onlyWhenIced?: boolean;
        isAvailable?: boolean;
        sortOrder?: number;
        maxQuantity?: number;
        allergens?: AllergenTag[];
        dietaryTags?: DietaryTag[];
      }
    ) =>
      request<{ optionValue: OptionValueDto }>(`/api/staff/option-groups/${groupId}/values`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateOptionValue: (
      optionValueId: string,
      payload: Partial<{
        label: string;
        priceDeltaCents: number;
        onlyWhenIced: boolean;
        isAvailable: boolean;
        sortOrder: number;
        maxQuantity: number;
        allergens: AllergenTag[];
        dietaryTags: DietaryTag[];
      }>
    ) =>
      request<{ optionValue: OptionValueDto }>(`/api/staff/option-values/${optionValueId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    deleteOptionValue: (optionValueId: string) =>
      request<{ ok: boolean }>(`/api/staff/option-values/${optionValueId}`, {
        method: 'DELETE'
      }),
    reorder: (payload: { kind: 'categories' | 'products' | 'banners'; orderedIds: string[] }) =>
      request<{ ok: boolean; count: number }>('/api/staff/catalog/reorder', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    exportCatalog: () =>
      request<{
        rows: Array<{
          slug: string;
          name: string;
          description: string;
          categorySlug: string;
          categoryName: string;
          basePriceCents: number;
          temperatureMode: TemperatureMode;
          isAvailable: boolean;
          nameKh: string;
          descriptionKh: string;
        }>;
      }>('/api/staff/catalog/export'),
    importCatalog: (
      rows: Array<{
        slug: string;
        name: string;
        description: string;
        categorySlug: string;
        categoryName?: string;
        basePriceCents: number;
        temperatureMode?: TemperatureMode;
        isAvailable?: boolean;
        nameKh?: string;
        descriptionKh?: string;
      }>
    ) =>
      request<{ createdCount: number; updatedCount: number; total: number }>(
        '/api/staff/catalog/import',
        {
          method: 'POST',
          body: JSON.stringify({ rows })
        }
      ),
    listBanners: () => request<{ banners: PromoBannerDto[] }>('/api/staff/banners'),
    createBanner: (payload: {
      slug: string;
      imagePath?: string | null;
      alt: string;
      subtitle?: string | null;
      ctaLabel: string;
      ctaAriaLabel: string;
      theme?: 'espresso' | 'cream';
      actionType?: 'category' | 'link';
      actionTarget?: string;
      isActive?: boolean;
      sortOrder?: number;
      startsAt?: string | null;
      endsAt?: string | null;
      translationsJson?: Record<string, unknown> | null;
    }) =>
      request<{ banner: PromoBannerDto }>('/api/staff/banners', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateBanner: (
      bannerId: string,
      payload: Partial<{
        slug: string;
        imagePath: string | null;
        alt: string;
        subtitle: string | null;
        ctaLabel: string;
        ctaAriaLabel: string;
        theme: 'espresso' | 'cream';
        actionType: 'category' | 'link';
        actionTarget: string;
        isActive: boolean;
        sortOrder: number;
        startsAt: string | null;
        endsAt: string | null;
        translationsJson: Record<string, unknown> | null;
      }>
    ) =>
      request<{ banner: PromoBannerDto }>(`/api/staff/banners/${bannerId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    deleteBanner: (bannerId: string) =>
      request<{ ok: boolean }>(`/api/staff/banners/${bannerId}`, {
        method: 'DELETE'
      })
  },

  staffUsers: {
    list: () => request<{ users: StaffUserDto[] }>('/api/staff/users'),
    create: (payload: {
      email: string;
      displayName: string;
      role: StaffRole;
      roleKey?: string;
      branchScopeMode?: 'all_branches' | 'selected_branches';
      branchIds?: string[];
      avatarUrl?: string | null;
      password: string;
      isActive?: boolean;
    }) =>
      request<{ user: StaffUserDto }>('/api/staff/users', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (
      userId: string,
      payload: Partial<{
        displayName: string;
        role: StaffRole;
        roleKey: string;
        branchScopeMode: 'all_branches' | 'selected_branches';
        branchIds: string[];
        avatarUrl: string | null;
        password: string;
        isActive: boolean;
      }>
    ) =>
      request<{ user: StaffUserDto }>(`/api/staff/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    roles: () => request<{ roles: MerchantRoleDto[] }>('/api/staff/roles'),
    createRole: (payload: {
      name: string;
      roleKey?: string;
      description?: string;
      color?: string;
      permissions: string[];
    }) =>
      request<{ role: MerchantRoleDto }>('/api/staff/roles', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateRole: (
      roleId: string,
      payload: {
        name?: string;
        description?: string;
        color?: string;
        permissions?: string[];
      }
    ) =>
      request<{ role: MerchantRoleDto }>(`/api/staff/roles/${roleId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    deleteRole: (roleId: string) =>
      request<{ ok: boolean }>(`/api/staff/roles/${roleId}`, {
        method: 'DELETE'
      }),
    assignRoleMember: (
      roleId: string,
      payload: {
        membershipId?: string;
        userId?: string;
        email?: string;
        displayName?: string;
        password?: string;
        branchScopeMode?: 'all_branches' | 'selected_branches';
        branchIds?: string[];
      }
    ) =>
      request<{ role: MerchantRoleDto; membershipId: string }>(
        `/api/staff/roles/${roleId}/members`,
        {
          method: 'POST',
          body: JSON.stringify(payload)
        }
      ),
    removeRoleMember: (roleId: string, membershipId: string) =>
      request<{ role: MerchantRoleDto }>(`/api/staff/roles/${roleId}/members/${membershipId}`, {
        method: 'DELETE'
      }),
    opaPolicy: () => request<OpaPolicyMetadataDto>('/api/staff/roles/opa-policy'),
    opaEvaluate: (payload: {
      roleId: string;
      permission: string;
      branchScopeMode?: 'all_branches' | 'selected_branches';
      allowedBranchIds?: string[];
      branchId?: string | null;
    }) =>
      request<OpaEvaluateDecisionDto>('/api/staff/roles/opa-evaluate', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    exchangeRates: () => request<{ rates: MerchantExchangeRateDto[] }>('/api/staff/exchange-rates'),
    setExchangeRate: (payload: {
      fromCurrency: 'USD';
      toCurrency: 'KHR';
      rate: number;
      roundingStep: number;
    }) =>
      request<{ rate: MerchantExchangeRateDto }>('/api/staff/exchange-rates', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    auditLogs: (params?: {
      page?: number;
      limit?: number;
      action?: string;
      targetType?: string;
      actorType?: string;
      search?: string;
    }) => {
      const sp = new URLSearchParams();
      if (params?.page) sp.set('page', String(params.page));
      if (params?.limit) sp.set('limit', String(params.limit));
      if (params?.action) sp.set('action', params.action);
      if (params?.targetType) sp.set('targetType', params.targetType);
      if (params?.actorType) sp.set('actorType', params.actorType);
      if (params?.search) sp.set('search', params.search);
      const qs = sp.toString();
      return request<StaffAuditLogsResponseDto>(`/api/staff/audit-logs${qs ? `?${qs}` : ''}`);
    },
    notifications: () =>
      request<{ deliveries: NotificationDeliveryDto[] }>('/api/staff/notifications')
  },

  platform: {
    submitApplication: (payload: {
      businessName: string;
      requestedSlug: string;
      ownerEmail: string;
      ownerName: string;
      contactPhone?: string;
      countryCode?: string;
      baseCurrency?: SupportedCurrency;
      notes?: string;
    }) =>
      request<{ application: MerchantApplicationDto }>('/api/platform/applications', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listPlans: () => request<{ plans: SaasPlanDto[] }>('/api/platform/plans'),
    listApplications: () =>
      request<{ applications: MerchantApplicationDto[] }>('/api/platform/applications'),
    reviewApplication: (
      applicationId: string,
      payload: {
        decision: 'approve' | 'reject';
        decisionNote?: string;
        planCode?: string;
        activateImmediately?: boolean;
      }
    ) =>
      request<{
        application: MerchantApplicationDto;
        merchant: unknown;
        ownerTemporaryPassword?: string;
      }>(`/api/platform/applications/${applicationId}/review`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listMerchants: () =>
      request<{
        merchants: Array<{
          id: string;
          slug: string;
          name: string;
          status: string;
          baseCurrency: string;
          defaultLocale: string;
          branchCount: number;
          subscription: MerchantSubscriptionDto | null;
          createdAt: string;
        }>;
      }>('/api/platform/merchants'),
    updateMerchantStatus: (
      merchantId: string,
      payload: { status: string; reason?: string }
    ) =>
      request<{ merchant: unknown }>(`/api/platform/merchants/${merchantId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    assignSubscription: (
      merchantId: string,
      payload: {
        planId: string;
        status: string;
        expiresAt?: string | null;
        graceUntil?: string | null;
        note?: string;
      }
    ) =>
      request<{ subscription: MerchantSubscriptionDto }>(
        `/api/platform/merchants/${merchantId}/subscription`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    auditLogs: () => request<{ logs: AuditLogEntryDto[] }>('/api/platform/audit-logs')
  },

  staffPricing: {
    get: () =>
      request<{
        policy: MerchantPricingPolicyDto;
        taxCategories: TaxCategoryDto[];
        scheduledPrices: ScheduledPriceChangeDto[];
        approvals: PricingAdjustmentApprovalDto[];
      }>('/api/staff/pricing'),
    updatePolicy: (payload: {
      defaultTaxCategoryCode?: string | null;
      serviceChargeBps?: number;
      serviceChargeLabel?: string;
      allowTips?: boolean;
      maxDiscountBpsWithoutApproval?: number;
      taxCategories?: Array<{
        code: string;
        name: string;
        rateBps: number;
        treatment: 'inclusive' | 'exclusive';
        isSyntheticStaging?: boolean;
        isActive?: boolean;
      }>;
    }) =>
      request<{ policy: MerchantPricingPolicyDto; taxCategories: TaxCategoryDto[] }>(
        '/api/staff/pricing/policy',
        { method: 'PUT', body: JSON.stringify(payload) }
      ),
    createScheduledPrice: (payload: {
      productId: string;
      branchId?: string | null;
      priceCents: number;
      label: string;
      startsAt: string;
      endsAt: string;
      isActive?: boolean;
    }) =>
      request<{ scheduledPrice: ScheduledPriceChangeDto }>('/api/staff/pricing/scheduled', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    deleteScheduledPrice: (scheduleId: string) =>
      request<{ ok: boolean }>(`/api/staff/pricing/scheduled/${scheduleId}`, {
        method: 'DELETE'
      }),
    approveAdjustment: (payload: {
      code: string;
      discountCents: number;
      reason: string;
      expiresInHours?: number;
    }) =>
      request<{ approval: PricingAdjustmentApprovalDto }>(
        '/api/staff/pricing/adjustments/approve',
        { method: 'POST', body: JSON.stringify(payload) }
      )
  },

  staffBundles: {
    list: () => request<{ bundles: ProductBundleDto[] }>('/api/staff/bundles'),
    create: (payload: Record<string, unknown>) =>
      request<{ bundle: ProductBundleDto }>('/api/staff/bundles', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (bundleId: string, payload: Record<string, unknown>) =>
      request<{ bundle: ProductBundleDto }>(`/api/staff/bundles/${bundleId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    remove: (bundleId: string) =>
      request<{ ok: boolean }>(`/api/staff/bundles/${bundleId}`, {
        method: 'DELETE'
      })
  },

  staffDiscounts: {
    list: () => request<{ discounts: MenuDiscountDto[] }>('/api/staff/discounts'),
    create: (payload: Record<string, unknown>) =>
      request<{ discount: MenuDiscountDto }>('/api/staff/discounts', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (discountId: string, payload: Record<string, unknown>) =>
      request<{ discount: MenuDiscountDto }>(`/api/staff/discounts/${discountId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    remove: (discountId: string) =>
      request<{ ok: boolean }>(`/api/staff/discounts/${discountId}`, {
        method: 'DELETE'
      })
  },

  staffAvailability: {
    pilotOverview: (branchId?: string) =>
      request<{ overview: PilotAvailabilityOverviewDto }>(
        branchId
          ? `/api/staff/availability/pilot?branchId=${encodeURIComponent(branchId)}`
          : '/api/staff/availability/pilot'
      ),
    setRestriction: (payload: {
      productId: string;
      branchId?: string | null;
      isActive: boolean;
      reasonCode?: string;
      note?: string | null;
      untilAt?: string | null;
    }) =>
      request<{ restriction: ProductAvailabilityRestrictionDto | null }>(
        '/api/staff/availability/restrictions',
        { method: 'PUT', body: JSON.stringify(payload) }
      ),
    setEquipment: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName: string;
      isOperational: boolean;
      note?: string | null;
    }) =>
      request<{ equipment: BranchEquipmentStatusDto }>('/api/staff/availability/equipment', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    setIngredientStock: (payload: {
      branchId: string;
      ingredientCode: string;
      ingredientName: string;
      unit?: RecipeUnit;
      onHandQuantity: number;
      reservedQuantity?: number;
      isTrackingEnabled?: boolean;
    }) =>
      request<{ ingredient: BranchIngredientStockDto }>('/api/staff/availability/ingredients', {
        method: 'PUT',
        body: JSON.stringify(payload)
      })
  },

  staffMedia: {
    list: (params?: { folder?: MediaFolder; tag?: string; includeArchived?: boolean }) => {
      const qs = new URLSearchParams();
      if (params?.folder) qs.set('folder', params.folder);
      if (params?.tag) qs.set('tag', params.tag);
      if (params?.includeArchived) qs.set('includeArchived', 'true');
      const q = qs.toString();
      return request<{ assets: MediaAssetDto[] }>(q ? `/api/staff/media?${q}` : '/api/staff/media');
    },
    upload: (payload: {
      folder?: MediaFolder;
      title: string;
      altText: string;
      altTextKh?: string | null;
      tags?: string[];
      imagePath: string;
    }) =>
      request<{ asset: MediaAssetDto }>('/api/staff/media', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    replace: (
      assetId: string,
      payload: { imagePath: string; altText?: string; altTextKh?: string | null }
    ) =>
      request<{ asset: MediaAssetDto }>(`/api/staff/media/${assetId}/replace`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    remove: (assetId: string, force = false) =>
      request<{ ok: boolean }>(`/api/staff/media/${assetId}${force ? '?force=true' : ''}`, {
        method: 'DELETE'
      })
  },

  staffStorefront: {
    listPages: () => request<{ pages: StorefrontPageDto[] }>('/api/staff/storefront/pages'),
    createPage: (payload: Record<string, unknown>) =>
      request<{ page: StorefrontPageDto }>('/api/staff/storefront/pages', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updatePage: (pageId: string, payload: Record<string, unknown>) =>
      request<{ page: StorefrontPageDto }>(`/api/staff/storefront/pages/${pageId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    listRedirects: () =>
      request<{ redirects: StorefrontRedirectDto[] }>('/api/staff/storefront/redirects'),
    createRedirect: (payload: {
      fromPath: string;
      toPath: string;
      statusCode?: 301 | 302;
      isActive?: boolean;
    }) =>
      request<{ redirect: StorefrontRedirectDto }>('/api/staff/storefront/redirects', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listDomains: () =>
      request<{ domains: MerchantCustomDomainDto[] }>('/api/staff/storefront/domains'),
    createDomain: (payload: { hostname: string; isPrimary?: boolean }) =>
      request<{ domain: MerchantCustomDomainDto }>('/api/staff/storefront/domains', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    verifyDomain: (domainId: string, verificationToken: string) =>
      request<{ domain: MerchantCustomDomainDto }>(
        `/api/staff/storefront/domains/${domainId}/verify`,
        { method: 'POST', body: JSON.stringify({ verificationToken }) }
      )
  },

  staffInventory: {
    getBranchLedger: (branchId: string) =>
      request<BranchInventoryLedgerResponseDto>(
        `/api/staff/inventory/branches/${encodeURIComponent(branchId)}/ledger`
      ),
    getPolicy: () => request<{ policy: InventoryPolicyDto }>('/api/staff/inventory/policy'),
    updatePolicy: (payload: {
      valuationMethod?: InventoryValuationMethod;
      valuationPolicyStatus?: string;
      unpaidOrderExpiryMinutes?: number | null;
      defaultTelemetryStaleSeconds?: number;
      failClosedOnStaleTelemetry?: boolean;
    }) =>
      request<{ policy: InventoryPolicyDto }>('/api/staff/inventory/policy', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    listLocations: () =>
      request<{ locations: InventoryLocationDto[] }>('/api/staff/inventory/locations'),
    listLocationLots: (locationId: string) =>
      request<{ location: InventoryLocationDto; lots: InventoryLotDto[] }>(
        `/api/staff/inventory/locations/${encodeURIComponent(locationId)}/lots`
      ),
    listItems: () => request<{ items: InventoryItemDto[] }>('/api/staff/inventory/items'),
    upsertItem: (payload: {
      itemCode: string;
      name: string;
      nameKh?: string | null;
      itemType?: InventoryItemType;
      baseUnit?: RecipeUnit;
      reorderPoint?: number;
      parLevel?: number;
      defaultUnitCostMicroCents?: number;
      imagePath?: string | null;
      notes?: string;
      allergenTags?: string[];
      isLotTracked?: boolean;
      isActive?: boolean;
    }) =>
      request<{ item: InventoryItemDto }>('/api/staff/inventory/items', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    receiveManualLot: (payload: {
      branchId?: string;
      locationId?: string;
      itemCode: string;
      itemName?: string;
      itemType?: InventoryItemType;
      unit?: RecipeUnit;
      lotNumber: string;
      quantity: number;
      unitCostMicroCents?: number;
      expiresAt?: string | null;
      manufacturedAt?: string | null;
      status?: 'available' | 'quarantined';
      notes?: string | null;
      idempotencyKey?: string;
    }) =>
      request<{ lot: InventoryLotDto }>('/api/staff/inventory/lots/receive', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateLotStatus: (
      lotId: string,
      payload: { status: InventoryLotStatus; reason: string; quantityAdjustment?: number }
    ) =>
      request<{ lot: InventoryLotDto }>(`/api/staff/inventory/lots/${encodeURIComponent(lotId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    expireAbandonedUnpaid: (branchId?: string) =>
      request<{ expiredCount: number; expiredOrderIds: string[]; expiredOrderNumbers: string[] }>(
        '/api/staff/orders/expire-abandoned-unpaid',
        { method: 'POST', body: JSON.stringify(branchId ? { branchId } : {}) }
      ),
    reconciliationReport: (params?: { branchId?: string; locationId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.locationId) qs.set('locationId', params.locationId);
      const q = qs.toString();
      return request<{ reconciliation: InventoryReconciliationReportDto }>(
        `/api/staff/inventory/reports/reconciliation${q ? `?${q}` : ''}`
      );
    },
    listSuppliers: () => request<{ suppliers: SupplierDto[] }>('/api/staff/inventory/suppliers'),
    createSupplier: (payload: {
      code: string;
      name: string;
      contactName?: string | null;
      email?: string | null;
      phone?: string | null;
      address?: string | null;
      leadTimeDays?: number;
      isActive?: boolean;
    }) =>
      request<{ supplier: SupplierDto }>('/api/staff/inventory/suppliers', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getSupplierPrices: (supplierId: string) =>
      request<{ supplier: SupplierDto; prices: SupplierPriceHistoryDto[] }>(
        `/api/staff/inventory/suppliers/${encodeURIComponent(supplierId)}/prices`
      ),
    recordSupplierPrice: (
      supplierId: string,
      payload: {
        itemCode: string;
        unit?: RecipeUnit;
        unitCostMicroCents: number;
        currency?: SupportedCurrency;
        minOrderQty?: number;
      }
    ) =>
      request<{ price: SupplierPriceHistoryDto }>(
        `/api/staff/inventory/suppliers/${encodeURIComponent(supplierId)}/prices`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    replenishmentSuggestions: (params?: { branchId?: string; locationId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.locationId) qs.set('locationId', params.locationId);
      const q = qs.toString();
      return request<{ suggestions: ReplenishmentSuggestionDto[] }>(
        `/api/staff/inventory/replenishment-suggestions${q ? `?${q}` : ''}`
      );
    },
    listPurchaseOrders: (params?: { branchId?: string; status?: PurchaseOrderStatus }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.status) qs.set('status', params.status);
      const q = qs.toString();
      return request<{ purchaseOrders: PurchaseOrderDto[] }>(
        `/api/staff/inventory/purchase-orders${q ? `?${q}` : ''}`
      );
    },
    createPurchaseOrder: (payload: {
      supplierId: string;
      destinationLocationId?: string;
      branchId?: string;
      currency?: SupportedCurrency;
      notes?: string | null;
      lines: Array<{
        itemCode: string;
        itemName?: string;
        itemType?: InventoryItemType;
        unit?: RecipeUnit;
        orderedQuantity: number;
        unitCostMicroCents: number;
      }>;
    }) =>
      request<{ purchaseOrder: PurchaseOrderDto }>('/api/staff/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    submitPurchaseOrder: (poId: string) =>
      request<{ purchaseOrder: PurchaseOrderDto }>(
        `/api/staff/inventory/purchase-orders/${encodeURIComponent(poId)}/submit`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    approvePurchaseOrder: (poId: string) =>
      request<{ purchaseOrder: PurchaseOrderDto }>(
        `/api/staff/inventory/purchase-orders/${encodeURIComponent(poId)}/approve`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    receivePurchaseOrder: (
      poId: string,
      payload: {
        idempotencyKey: string;
        supplierInvoiceRef?: string | null;
        notes?: string | null;
        lines: Array<{
          poLineId: string;
          receivedQuantity: number;
          rejectedQuantity?: number;
          qualityStatus?: PurchaseReceiptQualityStatus;
          discrepancyReason?: string | null;
          lotNumber: string;
          expiresAt?: string | null;
          unitCostMicroCents?: number;
        }>;
      }
    ) =>
      request<{ purchaseOrder: PurchaseOrderDto; idempotentReplay: boolean }>(
        `/api/staff/inventory/purchase-orders/${encodeURIComponent(poId)}/receive`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listTransfers: (params?: { branchId?: string; status?: StockTransferStatus }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.status) qs.set('status', params.status);
      const q = qs.toString();
      return request<{ transfers: StockTransferDto[] }>(
        `/api/staff/inventory/transfers${q ? `?${q}` : ''}`
      );
    },
    createTransfer: (payload: {
      sourceLocationId: string;
      destinationLocationId: string;
      notes?: string | null;
      lines: Array<{ itemCode: string; sourceLotId: string; requestedQuantity: number }>;
    }) =>
      request<{ transfer: StockTransferDto }>('/api/staff/inventory/transfers', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    approveTransfer: (transferId: string) =>
      request<{ transfer: StockTransferDto }>(
        `/api/staff/inventory/transfers/${encodeURIComponent(transferId)}/approve`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    dispatchTransfer: (transferId: string) =>
      request<{ transfer: StockTransferDto }>(
        `/api/staff/inventory/transfers/${encodeURIComponent(transferId)}/dispatch`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    receiveTransfer: (
      transferId: string,
      payload: {
        idempotencyKey: string;
        notes?: string | null;
        lines: Array<{
          transferLineId: string;
          receivedQuantity: number;
          discrepancyQuantity?: number;
          discrepancyReason?: string | null;
        }>;
      }
    ) =>
      request<{ transfer: StockTransferDto; idempotentReplay: boolean }>(
        `/api/staff/inventory/transfers/${encodeURIComponent(transferId)}/receive`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listBatches: (params?: { branchId?: string; locationId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.locationId) qs.set('locationId', params.locationId);
      const q = qs.toString();
      return request<{ batches: PreparedBatchDto[] }>(
        `/api/staff/inventory/batches${q ? `?${q}` : ''}`
      );
    },
    createBatch: (payload: {
      branchId?: string;
      locationId?: string;
      outputItemCode: string;
      outputItemName: string;
      outputUnit?: RecipeUnit;
      outputLotNumber: string;
      expectedOutputQuantity: number;
      actualOutputQuantity: number;
      expiresAt?: string | null;
      notes?: string | null;
      inputs: Array<{ itemCode: string; lotId?: string; quantityUsed: number }>;
    }) =>
      request<{ batch: PreparedBatchDto }>('/api/staff/inventory/batches', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listWaste: (params?: { branchId?: string; locationId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.locationId) qs.set('locationId', params.locationId);
      const q = qs.toString();
      return request<{ wasteRecords: InventoryWasteRecordDto[] }>(
        `/api/staff/inventory/waste${q ? `?${q}` : ''}`
      );
    },
    recordWaste: (payload: {
      branchId?: string;
      locationId?: string;
      itemCode: string;
      lotId?: string;
      orderId?: string;
      batchId?: string;
      reason: InventoryWasteReason;
      quantity: number;
      alreadyDeductedFromStock?: boolean;
      notes?: string | null;
    }) =>
      request<{ wasteRecord: InventoryWasteRecordDto }>('/api/staff/inventory/waste', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listCounts: (params?: { branchId?: string; locationId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.locationId) qs.set('locationId', params.locationId);
      const q = qs.toString();
      return request<{ counts: InventoryCountSessionDto[] }>(
        `/api/staff/inventory/counts${q ? `?${q}` : ''}`
      );
    },
    createCount: (payload: {
      branchId?: string;
      locationId?: string;
      notes?: string | null;
      lines: Array<{ itemCode: string; lotId?: string; countedQuantity: number; note?: string | null }>;
    }) =>
      request<{ count: InventoryCountSessionDto }>('/api/staff/inventory/counts', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    approveCount: (countId: string, payload: { decision: 'approve' | 'reject'; note?: string }) =>
      request<{ count: InventoryCountSessionDto }>(
        `/api/staff/inventory/counts/${encodeURIComponent(countId)}/approve`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listCostAdjustments: () =>
      request<{ adjustments: InventoryCostAdjustmentDto[] }>('/api/staff/inventory/cost-adjustments'),
    createCostAdjustment: (payload: {
      itemCode: string;
      locationId?: string;
      lotId?: string;
      newUnitCostMicroCents: number;
      reason: string;
    }) =>
      request<{ adjustment: InventoryCostAdjustmentDto }>('/api/staff/inventory/cost-adjustments', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getProductDirectCost: (productId: string, params?: { branchId?: string; optionValueIds?: string[] }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.optionValueIds?.length) qs.set('optionValueIds', params.optionValueIds.join(','));
      const q = qs.toString();
      return request<{ costBreakdown: ProductDirectCostBreakdownDto }>(
        `/api/staff/inventory/products/${encodeURIComponent(productId)}/cost${q ? `?${q}` : ''}`
      );
    },
    usageAndYieldReport: (branchId?: string) =>
      request<{ report: UsageAndYieldReportDto }>(
        `/api/staff/inventory/reports/usage-and-yield${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      )
  },

  staffEquipment: {
    getOverview: (branchId?: string) =>
      request<{ overview: EquipmentBranchOverviewDto }>(
        `/api/staff/equipment/overview${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    sendTelemetry: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName?: string;
      eventId: string;
      operationalStatus: Exclude<EquipmentOperationalStatus, 'maintenance_override'>;
      sequenceNum?: number;
      observedAt?: string;
      staleAfterSeconds?: number;
      note?: string | null;
    }) =>
      request<{ ok: boolean; idempotentReplay: boolean; processingOutcome: string }>(
        '/api/staff/equipment/telemetry',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    simulate: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName?: string;
      scenario: EquipmentSimulationScenario;
      note?: string | null;
    }) =>
      request<{
        scenario: EquipmentSimulationScenario;
        processingOutcome: string;
        idempotentReplay: boolean;
        overview: EquipmentBranchOverviewDto;
      }>('/api/staff/equipment/simulate', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    setManualOverride: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName?: string;
      manualOverrideActive: boolean;
      isOperational?: boolean;
      reason?: string | null;
    }) =>
      request<{ overview: EquipmentBranchOverviewDto }>('/api/staff/equipment/manual-override', {
        method: 'PUT',
        body: JSON.stringify(payload)
      })
  },

  availability: {
    version: (branchId: string) =>
      request<{ branchId: string; version: number; serverTime: string }>(
        `/api/branches/${encodeURIComponent(branchId)}/availability-version`
      )
  },

  loyalty: {
    me: () => request<CustomerLoyaltySummaryDto>('/api/loyalty/me'),
    plans: () =>
      request<{ config: LoyaltyProgramConfigDto; plans: PassPlanDto[]; liveGateBlocked?: boolean }>(
        '/api/loyalty/plans'
      ),
    claimStampReward: (payload?: { branchId?: string; idempotencyKey?: string }) =>
      request<{
        entry: LoyaltyLedgerEntryDto;
        grantedPass?: CustomerPassDto | null;
        pointsAwarded: number;
        idempotentReplay: boolean;
      }>('/api/loyalty/stamps/claim', {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    createPassPurchase: (payload: {
      planId: string;
      branchId?: string;
      renewedFromPassId?: string;
      paymentMethod: 'cash' | 'external_khqr' | 'cutluy_khqr';
      externalReference?: string;
    }) =>
      request<{ purchase: CustomerPassPurchaseDto }>('/api/loyalty/pass-purchases', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    redemptionPreview: (payload: {
      branchId?: string;
      passId?: string;
      passDrinksToRedeem?: number;
      redeemPoints?: number;
    }) =>
      request<{ preview: LoyaltyRedemptionPreviewDto }>('/api/loyalty/redemption-preview', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  staffLoyalty: {
    getConfig: () => request<{ config: LoyaltyProgramConfigDto }>('/api/staff/loyalty/config'),
    updateConfig: (payload: {
      isEnabled?: boolean;
      policyApprovalStatus?: 'configured_staging_pending_approval' | 'approved_live';
      pointsPerDollar?: number;
      stampsPerEligibleDrink?: number;
      stampsForReward?: number;
      stampRewardType?: StampRewardType;
      stampRewardLabel?: string;
      stampRewardLabelKh?: string | null;
      stampRewardBonusPoints?: number;
      stampRewardValidityDays?: number;
      stampRewardCapCents?: number;
      pointValueCents?: number;
      minRedeemPoints?: number;
      maxRedeemPctBps?: number;
      pointsExpiryDays?: number | null;
      earnMilestone?: LoyaltyEarnMilestone;
      passFinalizeMilestone?: PassFinalizeMilestone;
      noShowPolicy?: PassNoShowPolicy;
      allowPassCarryover?: boolean;
      maxCarryoverDrinks?: number;
      alreadyRedeemedPassRefundPolicy?: AlreadyRedeemedPassRefundPolicy;
      eligibleCategorySlugs?: string[];
      eligibleBranchIds?: string[];
    }) =>
      request<{ config: LoyaltyProgramConfigDto }>('/api/staff/loyalty/config', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    listTiers: () => request<{ tiers: LoyaltyTierDto[] }>('/api/staff/loyalty/tiers'),
    upsertTier: (payload: {
      code: string;
      name: string;
      nameKh?: string | null;
      minLifetimePoints: number;
      earnMultiplierBps?: number;
      perksSummary?: string | null;
      perksSummaryKh?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    }) =>
      request<{ tier: LoyaltyTierDto }>('/api/staff/loyalty/tiers', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listPlans: () => request<{ plans: PassPlanDto[] }>('/api/staff/loyalty/plans'),
    createPlan: (payload: {
      code: string;
      name: string;
      nameKh?: string | null;
      description?: string | null;
      descriptionKh?: string | null;
      planType?: PassPlanType;
      priceCents: number;
      totalDrinks: number;
      maxDrinksPerDay?: number | null;
      maxDrinksPerOrder?: number | null;
      validityDays?: number;
      coveredUnitCapCents?: number;
      eligibleCategorySlugs?: string[];
      eligibleProductIds?: string[];
      eligibleBranchIds?: string[];
      isActive?: boolean;
    }) =>
      request<{ plan: PassPlanDto }>('/api/staff/loyalty/plans', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updatePlan: (
      planId: string,
      payload: Partial<{
        code: string;
        name: string;
        nameKh?: string | null;
        description?: string | null;
        descriptionKh?: string | null;
        planType?: PassPlanType;
        priceCents: number;
        totalDrinks: number;
        maxDrinksPerDay?: number | null;
        maxDrinksPerOrder?: number | null;
        validityDays?: number;
        coveredUnitCapCents?: number;
        eligibleCategorySlugs?: string[];
        eligibleProductIds?: string[];
        eligibleBranchIds?: string[];
        isActive?: boolean;
      }>
    ) =>
      request<{ plan: PassPlanDto }>(`/api/staff/loyalty/plans/${encodeURIComponent(planId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    listPassPurchases: (params?: { status?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ purchases: CustomerPassPurchaseDto[] }>(
        `/api/staff/loyalty/pass-purchases${q ? `?${q}` : ''}`
      );
    },
    assignPassPurchaseBranch: (
      purchaseId: string,
      payload: { branchId: string; note?: string }
    ) =>
      request<{ purchase: CustomerPassPurchaseDto }>(
        `/api/staff/loyalty/pass-purchases/${encodeURIComponent(purchaseId)}/assign-branch`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    verifyPassPurchase: (
      purchaseId: string,
      payload?: {
        externalReference?: string;
        settlementId?: string;
        registerSessionId?: string;
        branchId?: string;
        note?: string;
        confirmLegacyPlanTerms?: boolean;
      }
    ) =>
      request<{
        purchase: CustomerPassPurchaseDto;
        pass: CustomerPassDto;
        idempotentReplay: boolean;
      }>(`/api/staff/loyalty/pass-purchases/${encodeURIComponent(purchaseId)}/verify`, {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    refundPassPurchase: (
      purchaseId: string,
      payload: {
        reason: string;
        refundMethod?: 'cash' | 'external_khqr' | 'cutluy_khqr';
        externalReference?: string;
        confirmExternalRefundCompleted?: boolean;
        registerSessionId?: string;
        idempotencyKey?: string;
      }
    ) =>
      request<{
        purchase: CustomerPassPurchaseDto;
        pass: CustomerPassDto | null;
        idempotentReplay?: boolean;
      }>(
        `/api/staff/loyalty/pass-purchases/${encodeURIComponent(purchaseId)}/refund`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    getCustomer: (customerId: string) =>
      request<CustomerLoyaltySummaryDto>(
        `/api/staff/loyalty/customers/${encodeURIComponent(customerId)}`
      ),
    adjustCustomer: (payload: {
      customerId: string;
      branchId?: string;
      pointsDelta: number;
      stampsDelta: number;
      reason: string;
    }) =>
      request<{ entry: LoyaltyLedgerEntryDto }>('/api/staff/loyalty/adjustments', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    history: (branchId?: string) =>
      request<{
        ledgerEntries: LoyaltyLedgerEntryDto[];
        redemptions: Array<{
          id: string;
          merchantId: string;
          passId: string;
          orderId: string;
          orderNumber: string | null;
          customerId: string;
          branchId: string | null;
          drinksCount: number;
          coveredAmountCents: number;
          upgradeChargeCents: number;
          status: string;
          reservedAt: string;
          finalizedAt: string | null;
          releasedAt: string | null;
          forfeitedAt: string | null;
          reversedAt: string | null;
          notes: string | null;
        }>;
      }>(
        `/api/staff/loyalty/history${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      )
  },

  staffOps: {
    getSignoff: () => request<{ signoff: OpsSignoffDto }>('/api/staff/ops/signoff'),
    updateSignoff: (payload: { status: OpsSignoffStatus }) =>
      request<{ signoff: OpsSignoffDto }>('/api/staff/ops/signoff', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    getPolicy: () => request<{ policy: StaffOpsPolicyConfigDto }>('/api/staff/ops/policy'),
    updatePolicy: (
      payload: Partial<
        Pick<
          StaffOpsPolicyConfigDto,
          | 'policyApprovalStatus'
          | 'branchTimezone'
          | 'lateGraceMinutes'
          | 'paidBreakThresholdMinutes'
          | 'deductUnpaidBreakMinutes'
          | 'expectedBreakMinutesPerShift'
          | 'dailyOvertimeThresholdMinutes'
          | 'weeklyOvertimeThresholdMinutes'
          | 'missedPunchAlertAfterMinutes'
          | 'duplicatePunchWindowSeconds'
          | 'defaultTipAllocationMethod'
          | 'tipEligibleRoleKeys'
          | 'certExpiryWarningDays'
          | 'mandatoryTrainingGraceDays'
        >
      >
    ) =>
      request<{ policy: StaffOpsPolicyConfigDto }>('/api/staff/ops/policy', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    listRoster: (branchId?: string) =>
      request<{ roster: StaffOpsRosterMemberDto[] }>(
        `/api/staff/ops/roster${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    listShifts: (params?: {
      branchId?: string;
      fromDate?: string;
      toDate?: string;
      status?: ShiftStatus;
      membershipId?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.status) qs.set('status', params.status);
      if (params?.membershipId) qs.set('membershipId', params.membershipId);
      const q = qs.toString();
      return request<{ shifts: StaffShiftDto[] }>(`/api/staff/ops/shifts${q ? `?${q}` : ''}`);
    },
    getMySchedule: () =>
      request<{
        shifts: StaffShiftDto[];
        leaveRequests: StaffLeaveRequestDto[];
        swaps: StaffShiftSwapRequestDto[];
      }>('/api/staff/ops/my/schedule'),
    createShift: (payload: {
      branchId: string;
      membershipId: string;
      stationCode?: KdsStationCode | null;
      title: string;
      startsAt: string;
      endsAt: string;
      expectedBreakMinutes?: number;
      notes?: string | null;
      publishImmediately?: boolean;
    }) =>
      request<{ shift: StaffShiftDto }>('/api/staff/ops/shifts', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateShift: (
      shiftId: string,
      payload: Partial<{
        membershipId: string;
        stationCode: KdsStationCode | null;
        title: string;
        startsAt: string;
        endsAt: string;
        expectedBreakMinutes: number;
        status: ShiftStatus;
        notes: string | null;
      }>
    ) =>
      request<{ shift: StaffShiftDto }>(`/api/staff/ops/shifts/${encodeURIComponent(shiftId)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    publishShifts: (payload: { branchId: string; shiftIds?: string[]; fromDate?: string; toDate?: string }) =>
      request<{ publishedCount: number; shifts: StaffShiftDto[] }>('/api/staff/ops/shifts/publish', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listLeaveRequests: (branchId?: string) =>
      request<{ leaveRequests: StaffLeaveRequestDto[] }>(
        `/api/staff/ops/leave-requests${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    createLeaveRequest: (payload: {
      branchId: string;
      leaveType: LeaveType;
      startDate: string;
      endDate: string;
      reason: string;
    }) =>
      request<{ leaveRequest: StaffLeaveRequestDto }>('/api/staff/ops/leave-requests', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    decideLeaveRequest: (
      requestId: string,
      payload: { decision: 'approve' | 'reject'; reviewNote?: string }
    ) =>
      request<{ leaveRequest: StaffLeaveRequestDto }>(
        `/api/staff/ops/leave-requests/${encodeURIComponent(requestId)}/decide`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listShiftSwaps: (branchId?: string) =>
      request<{ shiftSwaps: StaffShiftSwapRequestDto[] }>(
        `/api/staff/ops/shift-swaps${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    createShiftSwap: (payload: { shiftId: string; targetMembershipId?: string | null; reason: string }) =>
      request<{ shiftSwap: StaffShiftSwapRequestDto }>('/api/staff/ops/shift-swaps', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    decideShiftSwap: (
      swapId: string,
      payload: { decision: 'approve' | 'reject'; targetMembershipId?: string; reviewNote?: string }
    ) =>
      request<{ shiftSwap: StaffShiftSwapRequestDto }>(
        `/api/staff/ops/shift-swaps/${encodeURIComponent(swapId)}/decide`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listKioskTerminals: (branchId?: string) =>
      request<{ terminals: StaffKioskTerminalDto[] }>(
        `/api/staff/ops/kiosk/terminals${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    createKioskTerminal: (payload: { branchId: string; terminalCode: string; name: string }) =>
      request<{ terminal: StaffKioskTerminalDto; terminalToken: string }>(
        '/api/staff/ops/kiosk/terminals',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    rotateKioskTerminal: (terminalId: string) =>
      request<{ terminalId: string; terminalToken: string }>(
        `/api/staff/ops/kiosk/terminals/${encodeURIComponent(terminalId)}/rotate`,
        { method: 'POST', body: '{}' }
      ),
    revokeKioskTerminal: (terminalId: string) =>
      request<{ ok: boolean; terminalId: string; isActive: boolean }>(
        `/api/staff/ops/kiosk/terminals/${encodeURIComponent(terminalId)}/revoke`,
        { method: 'POST', body: '{}' }
      ),
    getKioskTerminalRoster: (terminalToken: string) =>
      request<StaffKioskTerminalRosterDto>('/api/staff/ops/kiosk/terminal-roster', {
        headers: { 'x-kiosk-token': terminalToken }
      }),
    setKioskCredentials: (
      membershipId: string,
      payload: {
        pin?: string;
        staffShortCode?: string | null;
        rotateQrBadge?: boolean;
        revokeQrBadge?: boolean;
        isActive?: boolean;
      }
    ) =>
      request<{
        ok: boolean;
        membershipId: string;
        staffShortCode: string | null;
        hasPin: boolean;
        hasQrBadge: boolean;
        qrBadgeToken?: string;
      }>(`/api/staff/ops/kiosk/credentials/${encodeURIComponent(membershipId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    punchAttendance: (payload: {
      branchId: string;
      shiftId?: string | null;
      punchType: TimePunchType;
      punchSource?: TimePunchSource;
      linkedRegisterSessionId?: string | null;
      idempotencyKey?: string;
      note?: string | null;
    }) =>
      request<{ entry: StaffTimeEntryDto; idempotentReplay?: boolean }>('/api/staff/ops/attendance/punch', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    kioskPunch: (
      terminalToken: string,
      payload: {
        membershipId?: string;
        staffShortCode?: string;
        pin?: string;
        qrToken?: string;
        shiftId?: string | null;
        punchType: TimePunchType;
        idempotencyKey?: string;
        note?: string | null;
      }
    ) =>
      request<{ entry: StaffTimeEntryDto; idempotentReplay?: boolean }>('/api/staff/ops/kiosk/punch', {
        method: 'POST',
        headers: { 'x-kiosk-token': terminalToken },
        body: JSON.stringify(payload)
      }),
    listAttendanceEntries: (params?: { branchId?: string; periodStart?: string; periodEnd?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.periodStart) qs.set('periodStart', params.periodStart);
      if (params?.periodEnd) qs.set('periodEnd', params.periodEnd);
      const q = qs.toString();
      return request<{ entries: StaffTimeEntryDto[] }>(
        `/api/staff/ops/attendance/entries${q ? `?${q}` : ''}`
      );
    },
    getMyAttendance: () =>
      request<{ entries: StaffTimeEntryDto[] }>('/api/staff/ops/my/attendance'),
    detectMissedClockOuts: (payload?: { branchId?: string; asOf?: string }) =>
      request<{ flaggedCount: number; entryIds: string[] }>('/api/staff/ops/attendance/detect-missed', {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    correctTimeEntry: (
      entryId: string,
      payload: {
        clockInAt?: string;
        clockOutAt?: string | null;
        breakMinutes?: number;
        linkedRegisterSessionId?: string | null;
        clearMissedFlag?: boolean;
        reason: string;
      }
    ) =>
      request<{ entry: StaffTimeEntryDto }>(
        `/api/staff/ops/attendance/entries/${encodeURIComponent(entryId)}/correct`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    generateTimesheets: (payload: { branchId: string; periodStart: string; periodEnd: string }) =>
      request<{ timesheets: StaffTimesheetDto[]; disclaimer: string }>(
        '/api/staff/ops/timesheets/generate',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listTimesheets: (params?: { branchId?: string; periodStart?: string; periodEnd?: string }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.periodStart) qs.set('periodStart', params.periodStart);
      if (params?.periodEnd) qs.set('periodEnd', params.periodEnd);
      const q = qs.toString();
      return request<{ timesheets: StaffTimesheetDto[] }>(
        `/api/staff/ops/timesheets${q ? `?${q}` : ''}`
      );
    },
    getMyTimesheets: () =>
      request<{ timesheets: StaffTimesheetDto[] }>('/api/staff/ops/my/timesheets'),
    approveTimesheet: (timesheetId: string, payload?: { note?: string }) =>
      request<{ timesheet: StaffTimesheetDto }>(
        `/api/staff/ops/timesheets/${encodeURIComponent(timesheetId)}/approve`,
        { method: 'POST', body: JSON.stringify(payload ?? {}) }
      ),
    resolveTimesheetOverlap: (
      timesheetId: string,
      payload: {
        note: string;
        attendanceDecisions?: Array<{
          timeEntryId: string;
          targetTimesheetId: string | null;
          reason: string;
        }>;
        tipAllocationDecisions?: Array<{
          allocationId: string;
          targetTimesheetId: string | null;
          reason: string;
        }>;
      }
    ) =>
      request<{ timesheet: StaffTimesheetDto; affectedTimesheets?: StaffTimesheetDto[] }>(
        `/api/staff/ops/timesheets/${encodeURIComponent(timesheetId)}/resolve-overlap`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listPayrollOverlapDisputes: (params: { branchId: string; timesheetId?: string }) => {
      const qs = new URLSearchParams({ branchId: params.branchId });
      if (params.timesheetId) qs.set('timesheetId', params.timesheetId);
      return request<PayrollOverlapDisputesResponseDto>(
        `/api/staff/ops/timesheets/overlaps?${qs.toString()}`
      );
    },
    listTimesheetExports: (branchId?: string) =>
      request<{ exports: StaffTimesheetExportBatchDto[] }>(
        `/api/staff/ops/timesheets/exports${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    exportTimesheetsJson: (params?: {
      branchId?: string;
      periodStart?: string;
      periodEnd?: string;
      includeUnapproved?: boolean;
      preview?: boolean;
      periodMatch?: 'exact' | 'include_overlaps';
    }) => {
      const qs = new URLSearchParams({ format: 'json' });
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.periodStart) qs.set('periodStart', params.periodStart);
      if (params?.periodEnd) qs.set('periodEnd', params.periodEnd);
      if (params?.includeUnapproved) qs.set('includeUnapproved', 'true');
      if (params?.preview) qs.set('preview', 'true');
      if (params?.periodMatch) qs.set('periodMatch', params.periodMatch);
      return request<{
        exportBatch: StaffTimesheetExportBatchDto | null;
        batchComposition?: TimesheetExportBatchComposition;
        initialExportCount?: number;
        repeatExportCount?: number;
        previewCount?: number;
        isRepeatExport: boolean;
        priorExportId: string | null;
        exportedAt: string;
        payrollDisclaimer: string;
        rows: StaffTimesheetExportRowDto[];
      }>(`/api/staff/ops/timesheets/export?${qs.toString()}`);
    },
    exportTimesheetsCsv: (params?: {
      branchId?: string;
      periodStart?: string;
      periodEnd?: string;
      includeUnapproved?: boolean;
      preview?: boolean;
      periodMatch?: 'exact' | 'include_overlaps';
    }) => {
      const qs = new URLSearchParams({ format: 'csv' });
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.periodStart) qs.set('periodStart', params.periodStart);
      if (params?.periodEnd) qs.set('periodEnd', params.periodEnd);
      if (params?.includeUnapproved) qs.set('includeUnapproved', 'true');
      if (params?.preview) qs.set('preview', 'true');
      if (params?.periodMatch) qs.set('periodMatch', params.periodMatch);
      return requestText(`/api/staff/ops/timesheets/export?${qs.toString()}`);
    },
    reconcileTips: (params: { branchId: string; periodStart: string; periodEnd: string }) => {
      const qs = new URLSearchParams({
        branchId: params.branchId,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd
      });
      return request<{ preview: TipReconciliationPreviewDto }>(
        `/api/staff/ops/tips/reconciliation?${qs.toString()}`
      );
    },
    listTipPools: (branchId?: string) =>
      request<{ tipPools: TipPoolDto[] }>(
        `/api/staff/ops/tips/pools${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    getTipPool: (poolId: string) =>
      request<{ tipPool: TipPoolDto }>(`/api/staff/ops/tips/pools/${encodeURIComponent(poolId)}`),
    createTipPool: (payload: {
      branchId: string;
      periodStart: string;
      periodEnd: string;
      allocationMethod?: TipAllocationMethod;
      recipientMembershipId?: string;
      eligibleRoleKeys?: string[];
      note?: string;
    }) =>
      request<{ tipPool: TipPoolDto }>('/api/staff/ops/tips/pools', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getMyTips: () => request<{ tipPools: TipPoolDto[] }>('/api/staff/ops/my/tips'),
    adjustTipPool: (poolId: string, payload: { membershipId: string; deltaCents: number; reason: string }) =>
      request<{ tipPool: TipPoolDto }>(
        `/api/staff/ops/tips/pools/${encodeURIComponent(poolId)}/adjustments`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    approveTipPool: (poolId: string) =>
      request<{ tipPool: TipPoolDto }>(
        `/api/staff/ops/tips/pools/${encodeURIComponent(poolId)}/approve`,
        { method: 'POST', body: '{}' }
      ),
    listTrainingModules: () =>
      request<{ modules: TrainingModuleDto[] }>('/api/staff/ops/training/modules'),
    upsertTrainingModule: (payload: {
      code: string;
      title: string;
      titleKh?: string | null;
      category: TrainingCategory;
      description?: string;
      descriptionKh?: string | null;
      isMandatory?: boolean;
      validityDays?: number | null;
      isActive?: boolean;
    }) =>
      request<{ module: TrainingModuleDto }>('/api/staff/ops/training/modules', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listTrainingAssignments: (params?: { membershipId?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.membershipId) qs.set('membershipId', params.membershipId);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ assignments: StaffTrainingAssignmentDto[] }>(
        `/api/staff/ops/training/assignments${q ? `?${q}` : ''}`
      );
    },
    assignTraining: (payload: {
      membershipId: string;
      moduleId: string;
      dueAt?: string | null;
      expiresAt?: string | null;
      note?: string | null;
    }) =>
      request<{ assignment: StaffTrainingAssignmentDto }>('/api/staff/ops/training/assignments', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateTrainingAssignment: (
      assignmentId: string,
      payload: {
        status?: TrainingAssignmentStatus;
        completedAt?: string | null;
        certifiedAt?: string | null;
        expiresAt?: string | null;
        note?: string | null;
      }
    ) =>
      request<{ assignment: StaffTrainingAssignmentDto }>(
        `/api/staff/ops/training/assignments/${encodeURIComponent(assignmentId)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      ),
    listSkills: (membershipId?: string) =>
      request<{ skills: StaffSkillDto[] }>(
        `/api/staff/ops/skills${membershipId ? `?membershipId=${encodeURIComponent(membershipId)}` : ''}`
      ),
    upsertSkill: (payload: {
      membershipId: string;
      skillCode: string;
      skillName: string;
      proficiency: SkillProficiencyLevel;
      certifiedAt?: string | null;
      expiresAt?: string | null;
      note?: string | null;
    }) =>
      request<{ skill: StaffSkillDto }>('/api/staff/ops/skills', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listGoals: (membershipId?: string) =>
      request<{ goals: StaffGoalDto[] }>(
        `/api/staff/ops/goals${membershipId ? `?membershipId=${encodeURIComponent(membershipId)}` : ''}`
      ),
    upsertGoal: (payload: {
      membershipId: string;
      title: string;
      description?: string | null;
      targetDate?: string | null;
      status?: StaffGoalStatus;
      progressNotes?: string | null;
    }) =>
      request<{ goal: StaffGoalDto }>('/api/staff/ops/goals', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listPerformanceReviews: (membershipId?: string) =>
      request<{ reviews: StaffPerformanceReviewDto[] }>(
        `/api/staff/ops/reviews${membershipId ? `?membershipId=${encodeURIComponent(membershipId)}` : ''}`
      ),
    createPerformanceReview: (payload: {
      membershipId: string;
      branchId?: string;
      reviewType: PerformanceReviewType;
      visibility?: PerformanceReviewVisibility;
      periodStart?: string | null;
      periodEnd?: string | null;
      summary: string;
      strengths?: string | null;
      coachingNotes?: string | null;
      includeOperationalContext?: boolean;
    }) =>
      request<{ review: StaffPerformanceReviewDto }>('/api/staff/ops/reviews', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getStaffOperationalContext: (
      membershipId: string,
      params?: { periodStart?: string; periodEnd?: string }
    ) => {
      const qs = new URLSearchParams();
      if (params?.periodStart) qs.set('periodStart', params.periodStart);
      if (params?.periodEnd) qs.set('periodEnd', params.periodEnd);
      const q = qs.toString();
      return request<{ context: StaffOperationalContextDto }>(
        `/api/staff/ops/training/staff/${encodeURIComponent(membershipId)}/context${q ? `?${q}` : ''}`
      );
    },
    getMyTrainingPerformance: () =>
      request<{
        assignments: StaffTrainingAssignmentDto[];
        skills: StaffSkillDto[];
        goals: StaffGoalDto[];
        sharedReviews: StaffPerformanceReviewDto[];
      }>('/api/staff/ops/my/training-performance'),
    acknowledgeSharedReview: (reviewId: string) =>
      request<{ acknowledgedAt: string }>(
        `/api/staff/ops/my/reviews/${encodeURIComponent(reviewId)}/acknowledge`,
        { method: 'POST', body: '{}' }
      ),
    listChecklistTemplates: (branchId?: string) =>
      request<{ templates: ChecklistTemplateDto[] }>(
        `/api/staff/ops/checklists/templates${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    createChecklistTemplate: (payload: {
      branchId?: string | null;
      code: string;
      title: string;
      titleKh?: string | null;
      checklistType: ChecklistType;
      recurrenceRule?: ChecklistRecurrenceRule;
      dueTimeLocal?: string;
      requiresAcknowledgment?: boolean;
      requiresManagerReview?: boolean;
      sopBodyEn: string;
      sopBodyKh?: string | null;
      items: ChecklistTemplateItemDef[];
    }) =>
      request<{ template: ChecklistTemplateDto }>('/api/staff/ops/checklists/templates', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateChecklistTemplate: (
      templateId: string,
      payload: Partial<{
        branchId: string | null;
        title: string;
        titleKh: string | null;
        checklistType: ChecklistType;
        recurrenceRule: ChecklistRecurrenceRule;
        dueTimeLocal: string;
        requiresAcknowledgment: boolean;
        requiresManagerReview: boolean;
        isActive: boolean;
      }>
    ) =>
      request<{ template: ChecklistTemplateDto }>(
        `/api/staff/ops/checklists/templates/${encodeURIComponent(templateId)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      ),
    publishChecklistVersion: (
      templateId: string,
      payload: { sopBodyEn: string; sopBodyKh?: string | null; items: ChecklistTemplateItemDef[] }
    ) =>
      request<{ template: ChecklistTemplateDto }>(
        `/api/staff/ops/checklists/templates/${encodeURIComponent(templateId)}/versions`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    generateDueChecklists: (payload?: {
      branchId?: string;
      localRunDate?: string;
      asOf?: string;
    }) =>
      request<{
        localRunDate: string;
        createdCount: number;
        existingSkippedCount: number;
        createdRunIds: string[];
        runs: ChecklistRunDto[];
      }>('/api/staff/ops/checklists/generate-due', {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    listChecklistRuns: (params?: { branchId?: string; status?: ChecklistRunStatus }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.status) qs.set('status', params.status);
      const q = qs.toString();
      return request<{ runs: ChecklistRunDto[] }>(
        `/api/staff/ops/checklists/runs${q ? `?${q}` : ''}`
      );
    },
    createChecklistRun: (payload: {
      branchId: string;
      templateId: string;
      shiftId?: string | null;
      assignedMembershipId?: string | null;
      localRunDate?: string;
      dueAt?: string;
    }) =>
      request<{ run: ChecklistRunDto }>('/api/staff/ops/checklists/runs', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    acknowledgeChecklistRun: (runId: string) =>
      request<{ run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/acknowledge`,
        { method: 'POST', body: '{}' }
      ),
    updateChecklistRunItem: (
      runId: string,
      itemKey: string,
      payload: { isCompleted: boolean; note?: string | null; evidenceMediaAssetId?: string | null }
    ) =>
      request<{ run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/items/${encodeURIComponent(itemKey)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      ),
    uploadChecklistEvidence: (
      runId: string,
      payload: { itemKey?: string; title?: string; altText?: string; imagePath: string }
    ) =>
      request<{ mediaAssetId: string; run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/evidence`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    completeChecklistRun: (runId: string) =>
      request<{ run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/complete`,
        { method: 'POST', body: '{}' }
      ),
    reviewChecklistRun: (
      runId: string,
      payload: { decision: 'approve' | 'flag'; reviewNote?: string }
    ) =>
      request<{ run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/review`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    reopenChecklistRun: (runId: string, payload: { reason: string }) =>
      request<{ run: ChecklistRunDto }>(
        `/api/staff/ops/checklists/runs/${encodeURIComponent(runId)}/reopen`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    checkMissedChecklists: (payload?: { branchId?: string; asOf?: string }) =>
      request<{
        flaggedCount: number;
        runIds: string[];
        alertsCreatedCount?: number;
        alertsDeduplicatedCount?: number;
      }>('/api/staff/ops/checklists/check-missed', {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    listOperationalAlerts: (params?: { branchId?: string; unreadOnly?: boolean }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.unreadOnly) qs.set('unreadOnly', 'true');
      const q = qs.toString();
      return request<{ unreadCount: number; alerts: StaffOperationalAlertDto[] }>(
        `/api/staff/ops/alerts${q ? `?${q}` : ''}`
      );
    },
    markOperationalAlertRead: (alertId: string) =>
      request<{ ok: boolean; alertId: string; readAt: string | null }>(
        `/api/staff/ops/alerts/${encodeURIComponent(alertId)}/read`,
        { method: 'POST', body: '{}' }
      ),
    getEvidenceMigrationStatus: (branchId?: string) =>
      request<EvidenceMigrationStatusResponseDto>(
        `/api/staff/ops/checklists/evidence-migration-status${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    assignChecklistEvidenceBranch: (
      assetId: string,
      payload: { branchId: string; note?: string }
    ) =>
      request<{ asset: EvidenceMigrationAssetStatusDto }>(
        `/api/staff/ops/checklists/evidence/${encodeURIComponent(assetId)}/assign-branch`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    migrateLegacyChecklistEvidence: (payload?: {
      branchId?: string;
      assetIds?: string[];
      dryRun?: boolean;
    }) =>
      request<EvidenceMigrationExecutionResultDto>(
        '/api/staff/ops/checklists/evidence/migrate-legacy',
        { method: 'POST', body: JSON.stringify(payload ?? {}) }
      ),
    fetchChecklistEvidenceObjectUrl: async (evidenceUrl: string): Promise<string> => {
      const headers = new Headers();
      if (telegramSessionToken) {
        headers.set('authorization', `Bearer ${telegramSessionToken}`);
      }
      headers.set('x-merchant-slug', resolveClientMerchantSlug());
      headers.set('x-locale', clientLocale);
      const res = await fetch(`${API_BASE}${evidenceUrl}`, {
        headers,
        credentials: 'include'
      });
      if (!res.ok) {
        throw new ApiClientError(res.status, `HTTP_${res.status}`, 'Unable to load private evidence.');
      }
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    },
    listMaintenanceSchedules: (branchId?: string) =>
      request<{ schedules: EquipmentMaintenanceScheduleDto[] }>(
        `/api/staff/ops/maintenance/schedules${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    upsertMaintenanceSchedule: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName: string;
      taskType: MaintenanceTaskType;
      title: string;
      intervalDays: number;
      nextDueAt: string;
      instructions?: string | null;
      isActive?: boolean;
    }) =>
      request<{ schedule: EquipmentMaintenanceScheduleDto }>(
        '/api/staff/ops/maintenance/schedules',
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listRepairTickets: (params?: { branchId?: string; status?: RepairTicketStatus }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.status) qs.set('status', params.status);
      const q = qs.toString();
      return request<{ tickets: EquipmentRepairTicketDto[] }>(
        `/api/staff/ops/maintenance/tickets${q ? `?${q}` : ''}`
      );
    },
    createRepairTicket: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName: string;
      assetTag?: string | null;
      serialNumber?: string | null;
      modelName?: string | null;
      priority?: RepairTicketPriority;
      takesEquipmentOutOfService?: boolean;
      issueSummary: string;
      technicianName?: string | null;
      technicianNotes?: string | null;
      partsCostCents?: number;
      laborCostCents?: number;
      currency?: SupportedCurrency;
    }) =>
      request<{ ticket: EquipmentRepairTicketDto }>('/api/staff/ops/maintenance/tickets', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateRepairTicket: (
      ticketId: string,
      payload: Partial<{
        status: Exclude<RepairTicketStatus, 'closed'>;
        priority: RepairTicketPriority;
        takesEquipmentOutOfService: boolean;
        technicianName: string | null;
        technicianNotes: string | null;
        partsCostCents: number;
        laborCostCents: number;
      }>
    ) =>
      request<{ ticket: EquipmentRepairTicketDto }>(
        `/api/staff/ops/maintenance/tickets/${encodeURIComponent(ticketId)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      ),
    closeRepairTicket: (
      ticketId: string,
      payload: {
        resolutionSummary: string;
        technicianNotes?: string | null;
        partsCostCents?: number;
        laborCostCents?: number;
      }
    ) =>
      request<{ ticket: EquipmentRepairTicketDto }>(
        `/api/staff/ops/maintenance/tickets/${encodeURIComponent(ticketId)}/close`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    listInspections: (branchId?: string) =>
      request<{ inspections: EquipmentInspectionLogDto[] }>(
        `/api/staff/ops/maintenance/inspections${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`
      ),
    createInspection: (payload: {
      branchId: string;
      equipmentCode: string;
      equipmentName: string;
      scheduleId?: string | null;
      ticketId?: string | null;
      outcome: InspectionOutcome;
      checklistSummary: string;
      technicianNotes?: string | null;
      serviceCostCents?: number;
    }) =>
      request<{ inspection: EquipmentInspectionLogDto }>(
        '/api/staff/ops/maintenance/inspections',
        { method: 'POST', body: JSON.stringify(payload) }
      )
  },

  staffReports: {
    definitions: () =>
      request<{ timezone: 'Asia/Phnom_Penh'; definitions: MetricDefinitionDto[] }>(
        '/api/staff/reports/definitions'
      ),
    overview: (params?: { fromDate?: string; toDate?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ overview: ReportingOverviewDto }>(
        `/api/staff/reports/overview${q ? `?${q}` : ''}`
      );
    },
    sales: (params?: { fromDate?: string; toDate?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ report: SalesAndPaymentsReportDto }>(
        `/api/staff/reports/sales${q ? `?${q}` : ''}`
      );
    },
    operations: (params?: { fromDate?: string; toDate?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ report: BranchOperationsReportDto }>(
        `/api/staff/reports/operations${q ? `?${q}` : ''}`
      );
    },
    inventoryMargin: (params?: { fromDate?: string; toDate?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ report: InventoryMarginReportDto }>(
        `/api/staff/reports/inventory-margin${q ? `?${q}` : ''}`
      );
    },
    forecast: (params?: {
      branchId?: string;
      horizonDays?: number;
      lookbackDays?: number;
      targetStartDate?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.branchId) qs.set('branchId', params.branchId);
      if (params?.horizonDays) qs.set('horizonDays', String(params.horizonDays));
      if (params?.lookbackDays) qs.set('lookbackDays', String(params.lookbackDays));
      if (params?.targetStartDate) qs.set('targetStartDate', params.targetStartDate);
      const q = qs.toString();
      return request<{ forecast: DemandForecastReportDto }>(
        `/api/staff/reports/forecast${q ? `?${q}` : ''}`
      );
    },
    delivery: (params?: { fromDate?: string; toDate?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ report: DeliveryReportDto }>(
        `/api/staff/reports/delivery${q ? `?${q}` : ''}`
      );
    },
    drilldown: (params: {
      kind: ReportingDrilldownKind;
      fromDate?: string;
      toDate?: string;
      branchId?: string;
      limit?: number;
      offset?: number;
    }) => {
      const qs = new URLSearchParams();
      qs.set('kind', params.kind);
      if (params.fromDate) qs.set('fromDate', params.fromDate);
      if (params.toDate) qs.set('toDate', params.toDate);
      if (params.branchId) qs.set('branchId', params.branchId);
      if (params.limit !== undefined) qs.set('limit', String(params.limit));
      if (params.offset !== undefined) qs.set('offset', String(params.offset));
      return request<{ drilldown: ReportDrilldownResponseDto }>(
        `/api/staff/reports/drilldown?${qs.toString()}`
      );
    },
    downloadCsv: async (params: {
      reportType: ReportingCsvType;
      fromDate?: string;
      toDate?: string;
      branchId?: string;
      horizonDays?: number;
      lookbackDays?: number;
    }): Promise<{ blobUrl: string; filename: string }> => {
      const qs = new URLSearchParams();
      qs.set('reportType', params.reportType);
      if (params.fromDate) qs.set('fromDate', params.fromDate);
      if (params.toDate) qs.set('toDate', params.toDate);
      if (params.branchId) qs.set('branchId', params.branchId);
      if (params.horizonDays) qs.set('horizonDays', String(params.horizonDays));
      if (params.lookbackDays) qs.set('lookbackDays', String(params.lookbackDays));
      const headers = new Headers();
      if (telegramSessionToken) {
        headers.set('authorization', `Bearer ${telegramSessionToken}`);
      }
      headers.set('x-merchant-slug', resolveClientMerchantSlug());
      headers.set('x-locale', clientLocale);
      const res = await fetch(`${API_BASE}/api/staff/reports/export.csv?${qs.toString()}`, {
        headers,
        credentials: 'include'
      });
      if (!res.ok) {
        throw new ApiClientError(res.status, `HTTP_${res.status}`, 'Unable to export report CSV.');
      }
      const disp = res.headers.get('content-disposition') ?? '';
      const fnMatch = /filename="([^"]+)"/.exec(disp);
      const filename =
        fnMatch?.[1] ?? `kampot-report-${params.reportType}.csv`;
      const blob = await res.blob();
      return { blobUrl: URL.createObjectURL(blob), filename };
    }
  },

  addresses: {
    list: () => request<{ addresses: CustomerDeliveryAddressDto[] }>('/api/customer/addresses'),
    create: (payload: {
      label: string;
      recipientName?: string | null;
      contactPhone?: string | null;
      addressLine: string;
      landmark?: string | null;
      deliveryInstructions?: string | null;
      latitude?: number | null;
      longitude?: number | null;
      isDefault?: boolean;
    }) =>
      request<{ address: CustomerDeliveryAddressDto }>('/api/customer/addresses', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (
      addressId: string,
      payload: Partial<{
        label: string;
        recipientName: string | null;
        contactPhone: string | null;
        addressLine: string;
        landmark: string | null;
        deliveryInstructions: string | null;
        latitude: number | null;
        longitude: number | null;
        isDefault: boolean;
      }>
    ) =>
      request<{ address: CustomerDeliveryAddressDto }>(`/api/customer/addresses/${addressId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    remove: (addressId: string) =>
      request<{ deleted: boolean }>(`/api/customer/addresses/${addressId}`, {
        method: 'DELETE'
      })
  },

  delivery: {
    quote: (payload: {
      addressId?: string;
      latitude?: number | null;
      longitude?: number | null;
      addressLine?: string;
      preferredBranchId?: string;
      checkoutCurrency?: SupportedCurrency;
      tipCents?: number;
      adjustmentCode?: string;
      passId?: string;
      passDrinksToRedeem?: number;
      redeemPoints?: number;
    }) =>
      request<DeliveryQuoteDto>('/api/delivery/quote', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    orderTracking: (orderId: string) =>
      request<CustomerDeliveryTrackingDto>(`/api/orders/${orderId}/delivery-tracking`)
  },

  staffDelivery: {
    getConfig: () =>
      request<{
        defaults: MerchantDeliveryDefaultsDto;
        branches: BranchDeliveryConfigDto[];
      }>('/api/staff/delivery/config'),
    updateDefaults: (payload: {
      deliveryEnabledDefault?: boolean;
      feeType?: DeliveryFeeType;
      flatFeeCents?: number;
      distanceTiers?: DistanceFeeTierDto[];
      minOrderCents?: number;
      freeDeliveryThresholdCents?: number | null;
      maxActiveDeliveriesPerBranch?: number;
      defaultHours?: DeliveryHoursWindowDto;
      defaultRadiusKm?: number;
      requireVehicle?: boolean;
      requireValidDocuments?: boolean;
      requirePreshiftSafetyCheck?: boolean;
      pinExpiryMinutes?: number;
      locationTtlMinutes?: number;
      staleThresholdSeconds?: number;
    }) =>
      request<{ defaults: MerchantDeliveryDefaultsDto }>('/api/staff/delivery/defaults', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    updateBranch: (
      branchId: string,
      payload: {
        deliveryEnabled?: boolean;
        feeTypeOverride?: DeliveryFeeType | null;
        flatFeeCentsOverride?: number | null;
        distanceTiersOverride?: DistanceFeeTierDto[] | null;
        minOrderCentsOverride?: number | null;
        freeDeliveryThresholdCentsOverride?: number | null;
        maxActiveDeliveriesOverride?: number | null;
        hoursOverride?: DeliveryHoursWindowDto | null;
        markHandoffChecked?: boolean;
      }
    ) =>
      request<{ branch: BranchDeliveryConfigDto | null }>(
        `/api/staff/delivery/branches/${branchId}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload)
        }
      ),
    bulkSetup: (payload: {
      branchIds: string[];
      deliveryEnabled?: boolean;
      feeTypeOverride?: DeliveryFeeType | null;
      flatFeeCentsOverride?: number | null;
      distanceTiersOverride?: DistanceFeeTierDto[] | null;
      minOrderCentsOverride?: number | null;
      freeDeliveryThresholdCentsOverride?: number | null;
      maxActiveDeliveriesOverride?: number | null;
      hoursOverride?: DeliveryHoursWindowDto | null;
      createDefaultRadiusZoneKm?: number;
    }) =>
      request<{ updatedCount: number; branches: BranchDeliveryConfigDto[] }>(
        '/api/staff/delivery/branches/bulk-setup',
        {
          method: 'POST',
          body: JSON.stringify(payload)
        }
      ),
    createZone: (
      branchId: string,
      payload: {
        name: string;
        zoneType: DeliveryZoneType;
        radiusKm?: number | null;
        polygon?: Array<[number, number]> | null;
        priority?: number;
        feeOverrideType?: DeliveryFeeType | null;
        flatFeeCentsOverride?: number | null;
        distanceTiersOverride?: DistanceFeeTierDto[] | null;
        minOrderCentsOverride?: number | null;
        freeDeliveryThresholdCentsOverride?: number | null;
        isActive?: boolean;
      }
    ) =>
      request<{ zone: BranchDeliveryZoneDto }>(`/api/staff/delivery/branches/${branchId}/zones`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateZone: (
      zoneId: string,
      payload: Partial<{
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
      }>
    ) =>
      request<{ zone: BranchDeliveryZoneDto }>(`/api/staff/delivery/zones/${zoneId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    deleteZone: (zoneId: string) =>
      request<{ deleted: boolean }>(`/api/staff/delivery/zones/${zoneId}`, {
        method: 'DELETE'
      }),
    readiness: () =>
      request<{ branches: BranchDeliveryReadinessRowDto[] }>('/api/staff/delivery/readiness'),
    dispatchQueue: (branchId?: string) => {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      const q = qs.toString();
      return request<{
        orders: OrderDto[];
        activeFleet: Array<{
          assignmentId: string;
          orderId: string;
          orderNumber: string;
          orderStatus: string;
          branchId: string;
          branchName: string;
          branchLatitude: number;
          branchLongitude: number;
          assignmentStatus: string;
          assignedMembershipId: string | null;
          driverName: string | null;
          destination: {
            addressLine: string;
            latitude: number | null;
            longitude: number | null;
          } | null;
          freshnessState: TrackingFreshnessState;
          lastUpdatedAt: string | null;
          driverLocation: {
            latitude: number;
            longitude: number;
            velocityKmh: number | null;
            batteryPct: number | null;
          } | null;
        }>;
      }>(`/api/staff/delivery/dispatch${q ? `?${q}` : ''}`);
    },
    branchDrivers: (branchId: string) =>
      request<{ drivers: DriverAvailabilitySummaryDto[] }>(
        `/api/staff/delivery/branches/${branchId}/drivers`
      ),
    assignDriver: (
      orderId: string,
      payload: {
        membershipId: string;
        vehicleId?: string | null;
        note?: string;
        expectedVersion?: number;
      }
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(`/api/staff/delivery/orders/${orderId}/assign`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    failedAttempt: (
      assignmentId: string,
      payload: { reason: string; scheduleRedelivery?: boolean; note?: string }
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/delivery/assignments/${assignmentId}/failed-attempt`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    returnToBranch: (
      assignmentId: string,
      payload: {
        action: 'returning_to_branch' | 'returned_to_branch';
        reason: string;
        createRefundRequest?: boolean;
      }
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/delivery/assignments/${assignmentId}/return`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    assignmentEvents: (assignmentId: string) =>
      request<{ events: DeliveryAssignmentEventDto[] }>(
        `/api/staff/delivery/assignments/${assignmentId}/events`
      ),
    reissuePin: (orderId: string, payload?: { reason?: string; ttlMinutes?: number }) =>
      request<{
        orderId: string;
        orderNumber: string;
        credentialId: string;
        status: string;
        expiresAt: string;
      }>(`/api/staff/delivery/orders/${orderId}/reissue-pin`, {
        method: 'POST',
        body: JSON.stringify(payload ?? {})
      }),
    upsertDriverProfile: (payload: {
      membershipId: string;
      availabilityStatus?: DriverAvailabilityStatus;
      maxActiveJobs?: number;
      defaultVehicleId?: string | null;
      isDeliveryEligible?: boolean;
      notes?: string | null;
    }) =>
      request<{ profile: unknown }>('/api/staff/delivery/driver-profiles', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    listDevices: (membershipId?: string) => {
      const qs = new URLSearchParams();
      if (membershipId) qs.set('membershipId', membershipId);
      const q = qs.toString();
      return request<{ devices: DriverTrackingDeviceDto[] }>(
        `/api/staff/delivery/devices${q ? `?${q}` : ''}`
      );
    },
    pairDevice: (payload: {
      membershipId: string;
      deviceLabel: string;
      platform: 'ios' | 'android' | 'other';
    }) =>
      request<{
        device: DriverTrackingDeviceDto;
        deviceSecret: string;
        owntracksConfig: {
          mode: 'http';
          username: string;
          deviceId: string;
          endpointPath: string;
        };
      }>('/api/staff/delivery/devices/pair', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    revokeDevice: (deviceId: string, reason?: string) =>
      request<{ device: DriverTrackingDeviceDto }>(
        `/api/staff/delivery/devices/${deviceId}/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ reason })
        }
      ),
    listVehicles: (branchId?: string) => {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      const q = qs.toString();
      return request<{ vehicles: DeliveryVehicleDto[] }>(
        `/api/staff/delivery/vehicles${q ? `?${q}` : ''}`
      );
    },
    createVehicle: (payload: {
      branchId: string;
      plateNumber: string;
      vehicleType: VehicleType;
      makeModel: string;
      status?: VehicleStatus;
      assignedMembershipId?: string | null;
      registrationExpiresAt?: string | null;
      insuranceExpiresAt?: string | null;
      notes?: string | null;
    }) =>
      request<{ vehicle: DeliveryVehicleDto }>('/api/staff/delivery/vehicles', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateVehicle: (
      vehicleId: string,
      payload: Partial<{
        branchId: string;
        plateNumber: string;
        vehicleType: VehicleType;
        makeModel: string;
        status: VehicleStatus;
        assignedMembershipId: string | null;
        registrationExpiresAt: string | null;
        insuranceExpiresAt: string | null;
        notes: string | null;
      }>
    ) =>
      request<{ vehicle: DeliveryVehicleDto }>(`/api/staff/delivery/vehicles/${vehicleId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    listDocuments: (membershipId?: string) => {
      const qs = new URLSearchParams();
      if (membershipId) qs.set('membershipId', membershipId);
      const q = qs.toString();
      return request<{ documents: DriverDocumentDto[] }>(
        `/api/staff/delivery/documents${q ? `?${q}` : ''}`
      );
    },
    createDocument: (payload: {
      membershipId: string;
      branchId: string;
      documentType: DriverDocumentType;
      documentNumberMasked: string;
      expiresAt?: string | null;
      imageDataUrl: string;
      verifyImmediately?: boolean;
    }) =>
      request<{ document: DriverDocumentDto }>('/api/staff/delivery/documents', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    listExpenses: (params?: { status?: string; branchId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.branchId) qs.set('branchId', params.branchId);
      const q = qs.toString();
      return request<{ expenses: DriverExpenseDto[] }>(
        `/api/staff/delivery/expenses${q ? `?${q}` : ''}`
      );
    },
    createExpense: (payload: {
      branchId: string;
      vehicleId?: string | null;
      category: DriverExpenseCategory;
      amountCents: number;
      currency?: SupportedCurrency;
      expenseDate: string;
      description: string;
      receiptImageDataUrl?: string | null;
    }) =>
      request<{ expense: DriverExpenseDto }>('/api/staff/delivery/expenses', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    reviewExpense: (
      expenseId: string,
      payload: {
        decision: 'approved' | 'rejected';
        reviewNote?: string;
        externalPayoutReference?: string;
      }
    ) =>
      request<{ expense: DriverExpenseDto }>(`/api/staff/delivery/expenses/${expenseId}/review`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    privateMediaUrl: (privateMediaId: string) =>
      `${API_BASE}/api/staff/delivery/private-media/${privateMediaId}`,
    generateDriverOnboardingQr: (membershipId: string) =>
      request<{ qr: DriverOnboardingQrDto }>(
        `/api/staff/delivery/drivers/${membershipId}/onboarding-qr`,
        { method: 'POST', body: JSON.stringify({}) }
      ),
    verifyCodHandover: (
      orderId: string,
      payload: {
        receivedAmountCents: number;
        registerSessionId?: string;
        markDiscrepancy?: boolean;
        note?: string;
      }
    ) =>
      request<{ order: OrderDto; idempotentReplay: boolean }>(
        `/api/staff/delivery/cod/${orderId}/verify-handover`,
        { method: 'POST', body: JSON.stringify(payload) }
      )
  },

  staffDriver: {
    me: () =>
      request<{
        membershipId: string;
        displayName: string;
        availabilityStatus: DriverAvailabilityStatus;
        maxActiveJobs: number;
        pairedDeviceCount: number;
        latestSafetyCheck: {
          id: string;
          passed: boolean;
          localShiftDate: string;
          checkedAt: string;
        } | null;
        vehicles: DeliveryVehicleDto[];
        documents: Array<{
          id: string;
          documentType: DriverDocumentType;
          documentNumberMasked: string;
          expiresAt: string | null;
        }>;
        jobs: Array<{
          assignment: DeliveryAssignmentDto | null;
          order: OrderDto | null;
        }>;
      }>('/api/staff/driver/me'),
    setAvailability: (availabilityStatus: DriverAvailabilityStatus) =>
      request<{ availabilityStatus: DriverAvailabilityStatus }>('/api/staff/driver/availability', {
        method: 'PATCH',
        body: JSON.stringify({ availabilityStatus })
      }),
    updateJobStatus: (assignmentId: string, status: 'collected' | 'en_route' | 'arrived', note?: string) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/driver/jobs/${assignmentId}/status`,
        {
          method: 'POST',
          body: JSON.stringify({ status, ...(note ? { note } : {}) })
        }
      ),
    verifyPin: (
      assignmentId: string,
      pinCode: string,
      note?: string,
      codCollectedConfirmed?: boolean,
      codCollectedAmountCents?: number
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/driver/jobs/${assignmentId}/verify-pin`,
        {
          method: 'POST',
          body: JSON.stringify({
            pinCode,
            ...(note ? { note } : {}),
            ...(codCollectedConfirmed !== undefined ? { codCollectedConfirmed } : {}),
            ...(codCollectedAmountCents !== undefined ? { codCollectedAmountCents } : {})
          })
        }
      ),
    redeemOnboardingToken: (token: string) =>
      request<{ ok: boolean; redirectPath: string; displayName: string; membershipId: string }>(
        '/api/staff/auth/driver-onboard/redeem',
        {
          method: 'POST',
          body: JSON.stringify({ token })
        }
      ),
    failedAttempt: (
      assignmentId: string,
      payload: { reason: string; scheduleRedelivery?: boolean; note?: string }
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/driver/jobs/${assignmentId}/failed-attempt`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    returnToBranch: (
      assignmentId: string,
      payload: {
        action: 'returning_to_branch' | 'returned_to_branch';
        reason: string;
        createRefundRequest?: boolean;
      }
    ) =>
      request<{ assignment: DeliveryAssignmentDto }>(
        `/api/staff/driver/jobs/${assignmentId}/return`,
        { method: 'POST', body: JSON.stringify(payload) }
      ),
    submitSafetyCheck: (payload: {
      branchId: string;
      vehicleId?: string | null;
      passed: boolean;
      checklist: Record<string, boolean>;
      notes?: string | null;
    }) =>
      request<{ safetyCheck: DriverSafetyCheckDto }>('/api/staff/driver/safety-checks', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    submitExpense: (payload: {
      branchId: string;
      vehicleId?: string | null;
      category: DriverExpenseCategory;
      amountCents: number;
      currency?: SupportedCurrency;
      expenseDate: string;
      description: string;
      receiptImageDataUrl?: string | null;
    }) =>
      request<{ expense: DriverExpenseDto }>('/api/staff/driver/expenses', {
        method: 'POST',
        body: JSON.stringify(payload)
      })
  },

  staffIntegrations: {
    list: () => request<{ data: IntegrationProviderItemDto[] }>('/api/staff/integrations'),
    credentials: () =>
      request<{ data: IntegrationCredentialRowDto[] }>('/api/staff/integrations/credentials'),
    audit: () => request<{ data: IntegrationAuditEventDto[] }>('/api/staff/integrations/audit'),
    update: (
      provider: string,
      payload: {
        enabled: boolean;
        publicConfig: Record<string, string>;
        secrets?: Record<string, string>;
        clearSecrets?: string[];
      }
    ) =>
      request<{ saved: boolean; provider: string; webhookNote?: string }>(
        `/api/staff/integrations/${encodeURIComponent(provider)}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload)
        }
      ),
    reset: (provider: string) =>
      request<{ deleted: boolean; provider: string }>(
        `/api/staff/integrations/${encodeURIComponent(provider)}`,
        {
          method: 'DELETE'
        }
      ),
    test: (provider: string) =>
      request<IntegrationTestResultDto>(
        `/api/staff/integrations/${encodeURIComponent(provider)}/test`,
        {
          method: 'POST',
          body: JSON.stringify({})
        }
      ),
    reveal: (provider: string, key: string) =>
      request<{ value: string }>('/api/staff/integrations/reveal', {
        method: 'POST',
        body: JSON.stringify({ provider, key })
      }),
    sendTestEmail: (to: string) =>
      request<{ ok: boolean; message: string }>('/api/staff/integrations/gmail_smtp/send-test', {
        method: 'POST',
        body: JSON.stringify({ to })
      })
  }
};
