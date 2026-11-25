import type { OrderDto, PickupLocationDto } from '@coffee/shared';

export const storeFixture = {
  storeName: 'Kampot Coffee',
  tagline: 'Specialty Kampot drinks',
  pickupAddress: '#28 Street 306, Phnom Penh',
  pickupInstructions: 'Pickup at counter',
  operatingHoursText: '06:30 - 20:00',
  isOpen: true,
  currency: 'USD',
  updatedAt: '2026-11-23T00:00:00.000Z'
};

export const branchA: PickupLocationDto = {
  id: '00000000-0000-4000-8000-000000000101',
  merchantId: '00000000-0000-4000-8000-000000000001',
  slug: 'bkk1-flagship',
  name: 'Kampot Coffee — BKK1 Flagship',
  district: 'Chamkarmon',
  address: '#28 Street 306',
  pickupInstructions: 'Front espresso bar',
  operatingHoursText: '06:30 - 20:00',
  latitude: 11.552,
  longitude: 104.925,
  isOpen: true,
  isDefault: true,
  sortOrder: 0
};

export const branchB: PickupLocationDto = {
  id: '00000000-0000-4000-8000-000000000102',
  merchantId: '00000000-0000-4000-8000-000000000001',
  slug: 'toul-kork-tk',
  name: 'Kampot Coffee — Toul Kork',
  district: 'Toul Kork',
  address: 'Street 315',
  pickupInstructions: 'Counter TK',
  operatingHoursText: '07:00 - 21:00',
  latitude: 11.582,
  longitude: 104.899,
  isOpen: true,
  isDefault: false,
  sortOrder: 1
};

export function makeOrder(overrides: Partial<OrderDto> = {}): OrderDto {
  const base: OrderDto = {
    id: '22222222-2222-4222-8222-222222222222',
    orderNumber: 'KC-2042',
    customerId: 'cust-1',
    sourcePlatform: 'web',
    pickupName: 'Dara',
    contactPhone: '+855 12 345 678',
    pickupLocationId: null,
    pickupLocationName: 'Kampot Coffee — BKK1',
    pickupLocationAddress: 'Street 302, Phnom Penh',
    status: 'paid',
    paymentClassification: 'real_external',
    verificationStatus: 'staff_verified',
    cancelReason: null,
    subtotalCents: 450,
    totalCents: 450,
    currency: 'USD',
    checkoutCurrency: 'USD',
    checkoutTotalMinor: 450,
    exchangeRateKhrPerUsd: 4100,
    paidAt: '2026-11-23T10:00:00.000Z',
    estimatedPrepMinutes: 5,
    estimatedReadyAt: '2026-11-23T10:05:00.000Z',
    createdAt: '2026-11-23T10:00:00.000Z',
    updatedAt: '2026-11-23T10:00:00.000Z',
    latestPayment: null,
    items: [
      {
        id: 'item-1',
        productId: 'prod-1',
        productName: 'Iced Latte',
        basePriceCents: 450,
        quantity: 1,
        unitTotalCents: 450,
        lineTotalCents: 450,
        specialInstructions: null,
        options: []
      }
    ]
  };
  return { ...base, ...overrides };
}
