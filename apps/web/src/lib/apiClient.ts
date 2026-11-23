import type {
  AccountLinkCodeDto,
  AdminCustomerDetailResponseDto,
  AdminCustomerPlatformFilter,
  AdminCustomersListResponseDto,
  ApiErrorEnvelope,
  AuditLogEntryDto,
  AuthProvidersDto,
  CartDto,
  CategoryDto,
  CustomerDto,
  CutluyPaymentResponseDto,
  CutluyUsageDto,
  ManualPaymentMethod,
  MarketingConsentStatus,
  MenuResponseDto,
  MerchantApplicationDto,
  MerchantExchangeRateDto,
  MerchantMembershipSummaryDto,
  MerchantRoleDto,
  MerchantSubscriptionDto,
  MfaSetupDto,
  NotificationDeliveryDto,
  OptionGroupDto,
  OptionSelectionType,
  OptionValueDto,
  OpaEvaluateDecisionDto,
  OpaPolicyMetadataDto,
  OrderDto,
  OrderStatus,
  PaymentIntentResponseDto,
  PaymentProvidersConfigDto,
  PaymentVerificationRecordDto,
  PickupLocationDto,
  PlatformRole,
  PrivacyExportDto,
  PrivacyOverviewDto,
  ProductDetailDto,
  ProductSummaryDto,
  PromoBannerDto,
  SaasPlanDto,
  StaffRole,
  StaffUserDto,
  StoreSettingsDto,
  SupportedCurrency,
  SupportedLocale,
  TelegramLoginPollResponseDto,
  TelegramLoginRequestDto,
  TelegramWidgetAuthPayload,
  TemperatureMode,
  UserSessionDto
} from '@coffee/shared';
import { getActiveMerchantSlug } from './tenantPath.js';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

// Telegram Bearer token stays strictly in memory (never localStorage).
let telegramSessionToken: string | null = null;
let clientLocale: SupportedLocale = 'en';
let explicitMerchantSlug: string | null = null;

export function setClientLocale(locale: SupportedLocale): void {
  clientLocale = locale;
}

export function getClientLocale(): SupportedLocale {
  return clientLocale;
}

export function setExplicitMerchantSlug(slug: string | null): void {
  explicitMerchantSlug = slug;
}

export function resolveClientMerchantSlug(): string {
  return explicitMerchantSlug ?? getActiveMerchantSlug() ?? 'kampot-coffee';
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

export interface StaffMenuResponse {
  categories: CategoryDto[];
  products: Array<ProductSummaryDto & { optionGroups?: OptionGroupDto[] }>;
  optionGroups: Array<Omit<OptionGroupDto, 'defaultOptionValueId'>>;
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
    list: () => request<MenuResponseDto>('/api/menu'),
    detail: (slug: string) =>
      request<{ product: ProductDetailDto }>(`/api/menu/${encodeURIComponent(slug)}`)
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
    }) =>
      request<{ customer: CustomerDto }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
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
    get: () => request<{ cart: CartDto }>('/api/cart'),
    addItem: (payload: {
      productId: string;
      quantity: number;
      optionValueIds: string[];
      specialInstructions?: string | null;
    }) =>
      request<{ cart: CartDto }>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateItem: (
      itemId: string,
      payload: {
        quantity?: number;
        optionValueIds?: string[];
        specialInstructions?: string | null;
      }
    ) =>
      request<{ cart: CartDto }>(`/api/cart/items/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    removeItem: (itemId: string) =>
      request<{ cart: CartDto }>(`/api/cart/items/${itemId}`, {
        method: 'DELETE'
      })
  },

  orders: {
    create: (payload: {
      pickupName: string;
      contactPhone: string;
      pickupLocationId?: string;
      checkoutCurrency?: SupportedCurrency;
    }) =>
      request<{ order: OrderDto }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    list: () => request<{ orders: OrderDto[] }>('/api/orders'),
    get: (orderId: string) => request<{ order: OrderDto }>(`/api/orders/${orderId}`),
    createPaymentIntent: (orderId: string) =>
      request<PaymentIntentResponseDto>(`/api/orders/${orderId}/payment-intent`, {
        method: 'POST'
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
      request<{ order: OrderDto }>(`/api/orders/${orderId}/confirm-pickup`, {
        method: 'POST'
      })
  },

  payments: {
    providers: () => request<PaymentProvidersConfigDto>('/api/payments/providers'),
    cutluyUsage: () => request<CutluyUsageDto>('/api/staff/payments/cutluy-usage')
  },

  staffAuth: {
    me: () => request<{ staff: StaffUserDto }>('/api/auth/staff/me')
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
      )
  },

  staffMenu: {
    list: () => request<StaffMenuResponse>('/api/staff/menu'),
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
          nameKm: string;
          descriptionKm: string;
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
        nameKm?: string;
        descriptionKm?: string;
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
    auditLogs: () => request<{ logs: AuditLogEntryDto[] }>('/api/staff/audit-logs'),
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
  }
};
