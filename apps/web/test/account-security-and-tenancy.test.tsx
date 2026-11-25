import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveEffectivePermissions,
  type CartDto,
  type MerchantRoleDto,
  type OrderDto,
  type PickupLocationDto
} from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { ReceiptPrinter } from '../src/design-system/ReceiptPrinter.js';
import { AuthPage } from '../src/features/auth/AuthPage.js';
import { CustomerAuthProvider } from '../src/features/auth/CustomerAuthContext.js';
import { AccountSecurityAndPrivacyPanels } from '../src/features/auth/AccountSecurityAndPrivacyPanels.js';
import { CartPage } from '../src/features/cart/CartPage.js';
import * as PickupLocationContextModule from '../src/features/map/PickupLocationContext.js';
import { DrinkDetailPage } from '../src/features/menu/DrinkDetailPage.js';
import { MenuPage } from '../src/features/menu/MenuPage.js';
import { PromoBanner } from '../src/features/menu/PromoBanner.js';
import { StorefrontCmsPage } from '../src/features/menu/StorefrontCmsPage.js';
import { OrderDetailPage } from '../src/features/orders/OrderDetailPage.js';
import { OrdersPage } from '../src/features/orders/OrdersPage.js';
import { CustomerShell } from '../src/layouts/CustomerShell.js';
import { AppRoutes } from '../src/router.js';
import { StaffAvailabilityPage } from '../src/features/staff/StaffAvailabilityPage.js';
import {
  parseCatalogCsvText,
  serializeCatalogCsvRows
} from '../src/features/staff/StaffCatalogTools.js';
import { StaffRolesPage } from '../src/features/staff/StaffRolesPage.js';
import { StaffShell } from '../src/layouts/StaffShell.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';
import { api } from '../src/lib/apiClient.js';
import { buildMerchantPath, getMerchantSlugFromPathname } from '../src/lib/tenantPath.js';

vi.mock('../src/features/staff/StaffAuthContext.js', () => ({
  useStaffAuth: () => ({
    staff: {
      id: 'owner-user-1',
      email: 'owner@coffee.local',
      displayName: 'Dara Owner',
      role: 'admin',
      roleKey: 'merchant_owner',
      permissions: Array.from(resolveEffectivePermissions([], 'merchant_owner'))
    },
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn()
  })
}));

function makeOrder(overrides: Partial<OrderDto> = {}): OrderDto {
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

describe('Account Security Panels & Tenant Scoping UI', () => {
  const branchA: PickupLocationDto = {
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

  type ProductDetailFixture = Awaited<ReturnType<typeof api.menu.detail>>['product'];

  function makeProductDetail(
    overrides: Partial<ProductDetailFixture> = {}
  ): ProductDetailFixture {
    const base: ProductDetailFixture = {
      id: 'prod-slice2-1',
      categoryId: 'cat-1',
      categorySlug: 'signature-coffee',
      categoryName: 'Signature Coffee',
      slug: 'morning-kampot-latte',
      name: 'Morning Kampot Latte',
      description: 'Seasonal morning blend with house syrup.',
      imagePath: null,
      basePriceCents: 450,
      currency: 'USD',
      temperatureMode: 'iced_only',
      isAvailable: true,
      isArchived: false,
      sortOrder: 1,
      allergens: ['gluten'],
      dietaryTags: ['vegetarian', 'dairy_free'],
      availableFromTime: '06:30',
      availableUntilTime: '11:00',
      availabilityWindowLabel: '06:30–11:00',
      outsideAvailabilityWindow: false,
      optionGroups: [
        {
          id: 'grp-milk',
          code: 'milk',
          name: 'Milk',
          selectionType: 'single',
          isRequired: true,
          onlyWhenIced: false,
          defaultOptionValueId: 'val-whole',
          sortOrder: 1,
          values: [
            {
              id: 'val-whole',
              optionGroupId: 'grp-milk',
              code: 'whole_milk',
              label: 'Whole Milk',
              priceDeltaCents: 0,
              maxQuantity: 1,
              allergens: ['dairy'],
              dietaryTags: [],
              isAvailable: true,
              onlyWhenIced: false,
              sortOrder: 1
            },
            {
              id: 'val-oat',
              optionGroupId: 'grp-milk',
              code: 'oat_milk',
              label: 'Oat Milk',
              priceDeltaCents: 50,
              maxQuantity: 1,
              allergens: [],
              dietaryTags: ['dairy_free', 'vegan'],
              isAvailable: true,
              onlyWhenIced: false,
              sortOrder: 2
            }
          ]
        },
        {
          id: 'grp-addon',
          code: 'addon',
          name: 'Add-ons',
          selectionType: 'multi',
          isRequired: false,
          onlyWhenIced: false,
          defaultOptionValueId: null,
          sortOrder: 2,
          values: [
            {
              id: 'val-shot',
              optionGroupId: 'grp-addon',
              code: 'extra_shot',
              label: 'Extra Espresso Shot',
              priceDeltaCents: 100,
              maxQuantity: 4,
              allergens: [],
              dietaryTags: [],
              isAvailable: true,
              onlyWhenIced: false,
              sortOrder: 1
            }
          ]
        }
      ],
      recipeItems: []
    };
    return { ...base, ...overrides };
  }


  it('hides Discover and Platform links, scopes account memberships to Kampot Coffee, and redirects /discover, /platform, and foreign merchant URLs to Kampot menu', async () => {
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-1',
        displayName: 'Dara Owner',
        email: 'owner@coffee.local',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'admin',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: false,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked',
        platformRole: null,
        merchantMemberships: [
          {
            membershipId: 'mem-1',
            merchantId: '00000000-0000-4000-8000-000000000001',
            merchantSlug: 'kampot-coffee',
            merchantName: 'Kampot Coffee',
            merchantStatus: 'active',
            roleKey: 'merchant_owner',
            roleName: 'Merchant Owner',
            branchScopeMode: 'all_branches',
            branchIds: [],
            permissions: [],
            isActive: true,
            subscriptionStatus: 'active'
          },
          {
            membershipId: 'mem-2',
            merchantId: 'be9aced3-e1a1-477c-9e5f-79755f4b14ec',
            merchantSlug: 'teststore',
            merchantName: 'Test',
            merchantStatus: 'active',
            roleKey: 'merchant_owner',
            roleName: 'Merchant Owner',
            branchScopeMode: 'all_branches',
            branchIds: [],
            permissions: [],
            isActive: true,
            subscriptionStatus: 'active'
          }
        ]
      }
    });
    const localStoreFixture = {
      storeName: 'Kampot Coffee',
      tagline: 'Specialty Kampot drinks',
      pickupAddress: '#28 Street 306, Phnom Penh',
      pickupInstructions: 'Pickup at counter',
      operatingHoursText: '06:30 - 20:00',
      isOpen: true,
      currency: 'USD',
      updatedAt: '2026-11-23T00:00:00.000Z'
    };
    const localDrinkSummary = {
      id: 'prod-slice1-1',
      categoryId: 'cat-1',
      categorySlug: 'signature-coffee',
      categoryName: 'Signature Coffee',
      slug: 'kampot-pepper-latte',
      name: 'Kampot Pepper Latte',
      description: 'Signature Kampot espresso blend.',
      imagePath: null,
      basePriceCents: 450,
      currency: 'USD',
      temperatureMode: 'hot_and_iced' as const,
      isAvailable: true,
      isArchived: false,
      sortOrder: 1
    };
    const storeSpy = vi
      .spyOn(api.store, 'get')
      .mockResolvedValue({ store: localStoreFixture, locations: [branchA] });
    const menuSpy = vi.spyOn(api.menu, 'list').mockResolvedValue({
      store: localStoreFixture,
      locations: [branchA],
      categories: [],
      products: [localDrinkSummary],
      banners: []
    });
    const locationsSpy = vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: [branchA] });
    const pickupSpy = vi.spyOn(PickupLocationContextModule, 'usePickupLocation').mockReturnValue({
      locations: [branchA],
      selectedLocation: branchA,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn().mockResolvedValue(branchA),
      getDistanceKm: () => null,
      isLoading: false
    });
    const cartSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: { id: 'cart-1', currency: 'USD', branchId: branchA.id, items: [], subtotalCents: 0, totalItemsCount: 0 }
    });
    const sessionsSpy = vi.spyOn(api.auth, 'listSessions').mockResolvedValue({ sessions: [] });
    const privacySpy = vi.spyOn(api.privacy, 'overview').mockResolvedValue({
      merchantId: '00000000-0000-4000-8000-000000000001',
      customerId: 'cust-1',
      marketingConsentStatus: 'not_asked',
      marketingConsentedAt: null,
      preferredLocale: 'en',
      isGuest: false,
      requests: []
    });

    try {
      for (const badPath of ['/discover', '/m/kampot-coffee/discover', '/platform', '/m/teststore']) {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { unmount } = render(
          <QueryClientProvider client={qc}>
            <PlatformProvider overrideAdapter={createWebAdapter()}>
              <CustomerAuthProvider>
                <ToastProvider>
                  <MemoryRouter initialEntries={[badPath]}>
                    <AppRoutes />
                  </MemoryRouter>
                </ToastProvider>
              </CustomerAuthProvider>
            </PlatformProvider>
          </QueryClientProvider>
        );
        expect((await screen.findAllByText(localDrinkSummary.name)).length).toBeGreaterThanOrEqual(1);
        expect(screen.queryByRole('link', { name: /Discover/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Platform/i })).not.toBeInTheDocument();
        unmount();
      }

      const qcPanel = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qcPanel}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter>
                  <CustomerShell />
                  <div data-testid="domain1-account-panels">
                    <AccountSecurityAndPrivacyPanels
                      customer={{
                        id: 'cust-1',
                        displayName: 'Dara Owner',
                        email: 'owner@coffee.local',
                        emailVerified: true,
                        image: null,
                        phone: '+855 12 345 678',
                        role: 'admin',
                        platform: 'web',
                        hasWebAccount: true,
                        hasTelegramAccount: false,
                        authMethods: ['email'],
                        telegramUsername: null,
                        allowsWriteToPm: false,
                        isGuest: false,
                        preferredLocale: 'en',
                        platformRole: 'platform_super_admin',
                        merchantMemberships: [
                          {
                            membershipId: 'mem-1',
                            merchantId: '00000000-0000-4000-8000-000000000001',
                            merchantSlug: 'kampot-coffee',
                            merchantName: 'Kampot Coffee',
                            merchantStatus: 'active',
                            roleKey: 'merchant_owner',
                            roleName: 'Merchant Owner',
                            branchScopeMode: 'all_branches',
                            branchIds: [],
                            permissions: [],
                            isActive: true,
                            subscriptionStatus: 'active'
                          },
                          {
                            membershipId: 'mem-2',
                            merchantId: 'be9aced3-e1a1-477c-9e5f-79755f4b14ec',
                            merchantSlug: 'teststore',
                            merchantName: 'Test',
                            merchantStatus: 'active',
                            roleKey: 'merchant_owner',
                            roleName: 'Merchant Owner',
                            branchScopeMode: 'all_branches',
                            branchIds: [],
                            permissions: [],
                            isActive: true,
                            subscriptionStatus: 'active'
                          }
                        ]
                      }}
                      onRefreshCustomer={vi.fn()}
                    />
                  </div>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      const panels = within(screen.getByTestId('domain1-account-panels'));
      expect(await panels.findByText('Active Sessions & Devices')).toBeInTheDocument();
      expect(panels.queryByText('Kampot Coffee Staff Access')).not.toBeInTheDocument();
      expect(panels.queryByRole('link', { name: /Staff Portal/i })).not.toBeInTheDocument();
      expect(screen.queryByText('Open Platform Console')).not.toBeInTheDocument();
      expect(screen.queryByText('Test')).not.toBeInTheDocument();
    } finally {
      meSpy.mockRestore();
      storeSpy.mockRestore();
      menuSpy.mockRestore();
      locationsSpy.mockRestore();
      pickupSpy.mockRestore();
      cartSpy.mockRestore();
      sessionsSpy.mockRestore();
      privacySpy.mockRestore();
    }
  });
});
