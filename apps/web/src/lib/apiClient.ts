import type {
  ApiErrorEnvelope,
  CartDto,
  CategoryDto,
  CustomerDto,
  MenuResponseDto,
  OptionGroupDto,
  OptionValueDto,
  OrderDto,
  OrderStatus,
  PaymentIntentResponseDto,
  PickupLocationDto,
  ProductDetailDto,
  ProductSummaryDto,
  StaffRole,
  StaffUserDto,
  StoreSettingsDto,
  TemperatureMode
} from '@coffee/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

// Telegram Bearer token stays strictly in memory (never localStorage).
let telegramSessionToken: string | null = null;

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
  products: ProductSummaryDto[];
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
    webRegister: (payload: {
      email: string;
      password: string;
      displayName: string;
      phone?: string;
    }) =>
      request<{ customer: CustomerDto }>('/api/auth/web/register', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    webLogin: (payload: { email: string; password: string }) =>
      request<{ customer: CustomerDto }>('/api/auth/web/login', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    webLogout: () =>
      request<{ ok: boolean }>('/api/auth/web/logout', {
        method: 'POST'
      }),
    telegramVerify: (initData: string) =>
      request<{ sessionToken: string; customer: CustomerDto }>('/api/auth/telegram/verify', {
        method: 'POST',
        body: JSON.stringify({ initData })
      }),
    telegramWriteAccess: () =>
      request<{ allowsWriteToPm: boolean }>('/api/auth/telegram/write-access', {
        method: 'POST'
      }),
    me: () => request<{ customer: CustomerDto }>('/api/auth/me')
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
    create: (payload: { pickupName: string; pickupLocationId?: string }) =>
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
    cancelUnpaid: (orderId: string) =>
      request<{ ok: boolean }>(`/api/orders/${orderId}/cancel-unpaid`, {
        method: 'POST'
      })
  },

  staffAuth: {
    login: (payload: { email: string; password: string }) =>
      request<{ staff: StaffUserDto }>('/api/auth/staff/login', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    logout: () =>
      request<{ ok: boolean }>('/api/auth/staff/logout', {
        method: 'POST'
      }),
    me: () => request<{ staff: StaffUserDto }>('/api/auth/staff/me')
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
      })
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
      })
  },

  staffUsers: {
    list: () => request<{ users: StaffUserDto[] }>('/api/staff/users'),
    create: (payload: {
      email: string;
      displayName: string;
      role: StaffRole;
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
        password: string;
        isActive: boolean;
      }>
    ) =>
      request<{ user: StaffUserDto }>(`/api/staff/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      })
  }
};
