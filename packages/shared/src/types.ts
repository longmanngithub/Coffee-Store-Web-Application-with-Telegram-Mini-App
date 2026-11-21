import type {
  AuthMethodType,
  OptionSelectionType,
  OrderActorType,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  Platform,
  StaffRole,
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
}

export interface CategoryDto {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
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
}

export interface ProductDetailDto extends ProductSummaryDto {
  optionGroups: OptionGroupDto[];
}

export interface PromoBannerDto {
  id: string;
  slug: string;
  imagePath: string | null;
  alt: string;
  ctaLabel: string;
  ctaAriaLabel: string;
  theme: 'espresso' | 'cream';
  actionType: 'category' | 'link';
  actionTarget: string;
  sortOrder: number;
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
}

export interface AuthProvidersDto {
  emailPassword: boolean;
  google: boolean;
  facebook: boolean;
  telegramBotUsername: string | null;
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
}
