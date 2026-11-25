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

describe('Domain 2 Slice 1 branch menus, storefront filtering, and cart revalidation UI', () => {
  const branchA: PickupLocationDto = {
    id: '00000000-0000-4000-8000-000000000101',
    merchantId: '00000000-0000-4000-8000-000000000001',
    slug: 'bkk1-flagship',
    name: 'Kampot Coffee — BKK1',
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

  const branchB: PickupLocationDto = {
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

  const storeFixture = {
    storeName: 'Kampot Coffee',
    tagline: 'Specialty Kampot drinks',
    pickupAddress: '#28 Street 306, Phnom Penh',
    pickupInstructions: 'Pickup at counter',
    operatingHoursText: '06:30 - 20:00',
    isOpen: true,
    currency: 'USD',
    updatedAt: '2026-11-23T00:00:00.000Z'
  };

  const drinkSummary = {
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

  it('lets staff scope StaffAvailabilityPage to Branch B and hide a single drink without duplicating products', async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(api.staffMenu, 'list').mockResolvedValue({
      locations: [branchA, branchB],
      branchOverrides: [],
      categories: [
        {
          id: 'cat-1',
          slug: 'signature-coffee',
          name: 'Signature Coffee',
          sortOrder: 1
        }
      ],
      products: [drinkSummary],
      optionGroups: []
    });
    const overrideSpy = vi
      .spyOn(api.staffMenu, 'setBranchProductOverride')
      .mockResolvedValue({
        override: {
          id: 'ov-1',
          merchantId: '00000000-0000-4000-8000-000000000001',
          branchId: branchB.id,
          productId: drinkSummary.id,
          isAvailable: false,
          priceOverrideCents: null,
          updatedAt: '2026-11-23T00:00:00.000Z'
        }
      });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <ToastProvider>
            <StaffAvailabilityPage />
          </ToastProvider>
        </QueryClientProvider>
      );

      const branchSelect = await screen.findByLabelText('Branch scope');
      await user.click(branchSelect);
      await user.click(await screen.findByRole('option', { name: new RegExp(branchB.name) }));

      const branchSwitch = await screen.findByRole('switch', {
        name: `Toggle ${drinkSummary.name} availability at ${branchB.name}`
      });
      await user.click(branchSwitch);

      expect(overrideSpy).toHaveBeenCalledWith(branchB.id, drinkSummary.id, {
        isAvailable: false
      });
      expect(screen.getAllByRole('switch')).toHaveLength(1);
    } finally {
      listSpy.mockRestore();
      overrideSpy.mockRestore();
    }
  });

  it('passes selected branchId from PickupLocationContext to api.menu.list in MenuPage', async () => {
    const pickupSpy = vi.spyOn(PickupLocationContextModule, 'usePickupLocation').mockReturnValue({
      locations: [branchA, branchB],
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
    const menuSpy = vi.spyOn(api.menu, 'list').mockResolvedValue({
      store: storeFixture,
      locations: [branchA, branchB],
      categories: [
        {
          id: 'cat-1',
          slug: 'signature-coffee',
          name: 'Signature Coffee',
          sortOrder: 1
        }
      ],
      products: [drinkSummary],
      banners: []
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <ToastProvider>
              <MemoryRouter initialEntries={['/menu']}>
                <Routes>
                  <Route path="/menu" element={<MenuPage />} />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect((await screen.findAllByText(drinkSummary.name)).length).toBeGreaterThanOrEqual(1);
      expect(menuSpy).toHaveBeenCalledWith({ branchId: branchA.id });
    } finally {
      pickupSpy.mockRestore();
      menuSpy.mockRestore();
    }
  });

  it('revalidates CartPage against selectedLocation, shows Switch Branch recovery, and blocks checkout for hidden branch items', async () => {
    const pickupSpy = vi.spyOn(PickupLocationContextModule, 'usePickupLocation').mockReturnValue({
      locations: [branchA, branchB],
      selectedLocation: branchB,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn().mockResolvedValue(branchB),
      getDistanceKm: () => null,
      isLoading: false
    });
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha',
        email: 'sokha@coffee.local',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: false,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked'
      }
    });
    const storeSpy = vi.spyOn(api.store, 'get').mockResolvedValue({
      store: storeFixture,
      locations: [branchA, branchB]
    });
    const invalidCart: CartDto = {
      id: 'cart-1',
      currency: 'USD',
      branchId: branchB.id,
      items: [
        {
          id: 'ci-1',
          productId: drinkSummary.id,
          productSlug: drinkSummary.slug,
          productName: drinkSummary.name,
          imagePath: null,
          quantity: 1,
          basePriceCents: 450,
          unitTotalCents: 450,
          lineTotalCents: 450,
          specialInstructions: null,
          isValid: false,
          unavailableReason: 'Not offered at this branch. Switch branch or remove item.',
          options: []
        }
      ],
      subtotalCents: 450,
      totalItemsCount: 1
    };
    const cartSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({ cart: invalidCart });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <ToastProvider>
              <CustomerAuthProvider>
                <MemoryRouter initialEntries={['/cart']}>
                  <Routes>
                    <Route path="/cart" element={<CartPage />} />
                  </Routes>
                </MemoryRouter>
              </CustomerAuthProvider>
            </ToastProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(
        await screen.findByText(/Not offered at this branch/i)
      ).toBeInTheDocument();
      expect(cartSpy).toHaveBeenCalledWith({ branchId: branchB.id });
      expect(screen.getByRole('button', { name: 'Switch Branch' })).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Remove Unavailable Items to Continue/i })
      ).toBeDisabled();
    } finally {
      pickupSpy.mockRestore();
      meSpy.mockRestore();
      storeSpy.mockRestore();
      cartSpy.mockRestore();
    }
  });
});

describe('Domain 2 Slice 2 — Windows, Multi-Quantity Modifiers & Allergens UI', () => {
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

  it('combines allergens dynamically, filters dietary tags, and submits multi-quantity optionQuantities', async () => {
    const user = userEvent.setup();
    const product = makeProductDetail();
    const pickupContextMock = {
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
    };
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
      .mockReturnValue(pickupContextMock);
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha',
        email: 'sokha@coffee.local',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: false,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked'
      }
    });
    const detailSpy = vi.spyOn(api.menu, 'detail').mockResolvedValue({ product });
    const cartGetSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: branchA.id,
        items: [],
        subtotalCents: 0,
        totalItemsCount: 0
      }
    });
    const addSpy = vi.spyOn(api.cart, 'addItem').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: branchA.id,
        items: [],
        subtotalCents: 650,
        totalItemsCount: 1
      }
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/drink/morning-kampot-latte']}>
                  <Routes>
                    <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                    <Route path="/cart" element={<div>Cart View</div>} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      // Default Whole Milk selection adds Dairy allergen and suppresses contradictory Dairy-Free pill
      expect(await screen.findByText(/Contains:.*Gluten, Dairy/i)).toBeInTheDocument();
      expect(screen.getByText('Vegetarian')).toBeInTheDocument();
      expect(screen.queryByText('Dairy-Free')).not.toBeInTheDocument();
      expect(screen.getByText('06:30–11:00')).toBeInTheDocument();

      // Switch to Oat Milk -> removes Dairy allergen and exposes Dairy-Free
      await user.click(screen.getByRole('button', { name: /Oat Milk/i }));
      expect(screen.queryByText(/Contains:.*Dairy/i)).not.toBeInTheDocument();
      expect(screen.getByText('Dairy-Free')).toBeInTheDocument();

      // Toggle Extra Espresso Shot then increment to 2x ($4.50 base + $0.50 Oat + 2*$1.00 = $7.00)
      await user.click(screen.getByRole('button', { name: /Extra Espresso Shot/i }));
      await user.click(screen.getByRole('button', { name: 'More extra_shot' }));

      expect(screen.getByText(/\+2× Extra Espresso Shot/i)).toBeInTheDocument();
      const addBtn = screen.getByRole('button', { name: /Add to Cart · \$7\.00/i });
      await user.click(addBtn);

      await waitFor(() => {
        expect(addSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            productId: product.id,
            branchId: branchA.id,
            optionQuantities: { 'val-shot': 2 }
          })
        );
      });
    } finally {
      pickupSpy.mockRestore();
      meSpy.mockRestore();
      detailSpy.mockRestore();
      cartGetSpy.mockRestore();
      addSpy.mockRestore();
    }
  });

  it('shows outside serving window banner and disables Add to Cart outside daypart hours', async () => {
    const product = makeProductDetail({
      isAvailable: false,
      outsideAvailabilityWindow: true,
      availabilityWindowLabel: '06:30–11:00'
    });
    const pickupContextMock = {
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
    };
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
      .mockReturnValue(pickupContextMock);
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha',
        email: 'sokha@coffee.local',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: false,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked'
      }
    });
    const detailSpy = vi.spyOn(api.menu, 'detail').mockResolvedValue({ product });
    const cartGetSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: null,
        items: [],
        subtotalCents: 0,
        totalItemsCount: 0
      }
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/drink/morning-kampot-latte']}>
                  <Routes>
                    <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Outside serving window')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Available 06:30–11:00' })
      ).toBeDisabled();
    } finally {
      pickupSpy.mockRestore();
      meSpy.mockRestore();
      detailSpy.mockRestore();
      cartGetSpy.mockRestore();
    }
  });

  it('displays allergen claim provenance pills, scheduled price badge, and Save Favorite on DrinkDetailPage', async () => {
    const user = userEvent.setup();
    const product = makeProductDetail({
      allergenClaimStatus: 'unreviewed',
      scheduledPriceCents: 375,
      activePriceLabel: 'Morning Promo'
    });
    const pickupContextMock = {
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
    };
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
      .mockReturnValue(pickupContextMock);
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha',
        email: 'sokha@coffee.local',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: false,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked'
      }
    });
    const detailSpy = vi.spyOn(api.menu, 'detail').mockResolvedValue({ product });
    const cartGetSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: branchA.id,
        items: [],
        subtotalCents: 0,
        totalItemsCount: 0
      }
    });
    const favSpy = vi.spyOn(api.favorites, 'create').mockResolvedValue({
      favorite: {
        id: 'fav-1',
        merchantId: '00000000-0000-4000-8000-000000000001',
        customerId: 'cust-1',
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        imagePath: null,
        label: product.name,
        selectedOptions: [],
        specialInstructions: null,
        isAvailable: true,
        unavailableReason: null,
        currentUnitTotalCents: 375,
        createdAt: new Date().toISOString()
      }
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/drink/morning-kampot-latte']}>
                  <Routes>
                    <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Morning Promo')).toBeInTheDocument();
      const provenanceLabel = screen.getByText('Unreviewed metadata — confirm with barista');
      expect(provenanceLabel).toBeInTheDocument();
      const alertWrapper = provenanceLabel.closest('div');
      expect(alertWrapper).not.toHaveClass('border');
      expect(alertWrapper?.getAttribute('style') ?? '').not.toContain('--bg-surface');

      await user.click(screen.getByRole('button', { name: 'Save favorite configuration' }));
      await waitFor(() => {
        expect(favSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            productId: product.id,
            optionValueIds: ['val-whole']
          })
        );
      });
    } finally {
      pickupSpy.mockRestore();
      meSpy.mockRestore();
      detailSpy.mockRestore();
      cartGetSpy.mockRestore();
      favSpy.mockRestore();
    }
  });
});
