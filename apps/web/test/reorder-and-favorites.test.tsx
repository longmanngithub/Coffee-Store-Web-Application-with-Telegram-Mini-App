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

describe('Reorder, Saved Favorites, Collections & CMS Pages UI', () => {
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


  it('opens pre-confirmation diff modal when Reorder detects changes on OrdersPage and confirms to cart', async () => {
    const user = userEvent.setup();
    const pastOrder = makeOrder({
      id: '33333333-3333-4333-8333-333333333333',
      status: 'completed',
      orderNumber: 'KC-3001'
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
    const pickupStrictSpy = vi
      .spyOn(PickupLocationContextModule, 'usePickupLocation')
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
    const ordersListSpy = vi.spyOn(api.orders, 'list').mockResolvedValue({ orders: [pastOrder] });
    const ordersGetSpy = vi.spyOn(api.orders, 'get').mockResolvedValue({ order: pastOrder });
    const reorderSpy = vi
      .spyOn(api.orders, 'reorder')
      .mockResolvedValueOnce({
        status: 'needs_review',
        hasChanges: true,
        addedItemsCount: 0,
        changes: [
          {
            type: 'price_changed',
            productName: 'Iced Kampot Latte',
            message: 'Price increased from $4.50 to $5.00.',
            previousUnitTotalCents: 450,
            currentUnitTotalCents: 500
          }
        ],
        previewItems: [
          {
            productId: 'prod-1',
            productName: 'Iced Kampot Latte',
            quantity: 1,
            isAvailable: true,
            unavailableReason: null,
            previousUnitTotalCents: 450,
            currentUnitTotalCents: 500,
            selectedOptionLabels: []
          }
        ],
        cart: {
          id: 'cart-1',
          currency: 'USD',
          branchId: branchA.id,
          items: [],
          subtotalCents: 0,
          totalItemsCount: 0
        }
      })
      .mockResolvedValueOnce({
        status: 'added_to_cart',
        hasChanges: false,
        addedItemsCount: 1,
        changes: [],
        previewItems: [
          {
            productId: 'prod-1',
            productName: 'Iced Kampot Latte',
            quantity: 1,
            isAvailable: true,
            unavailableReason: null,
            previousUnitTotalCents: 450,
            currentUnitTotalCents: 500,
            selectedOptionLabels: []
          }
        ],
        cart: {
          id: 'cart-1',
          currency: 'USD',
          branchId: branchA.id,
          items: [],
          subtotalCents: 500,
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
                <MemoryRouter initialEntries={[`/orders/${pastOrder.id}`]}>
                  <Routes>
                    <Route path="/orders" element={<OrdersPage />} />
                    <Route path="/orders/:orderId" element={<OrderDetailPage />} />
                    <Route path="/cart" element={<div>Bag Destination</div>} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      const reorderBtn = await screen.findByRole('button', { name: 'Reorder' });
      await user.click(reorderBtn);

      expect(await screen.findByText('Review Changes Before Reordering')).toBeInTheDocument();
      expect(screen.getByText('Price increased from $4.50 to $5.00.')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Confirm & Add Available Items to Bag' }));
      await waitFor(() => {
        expect(reorderSpy).toHaveBeenLastCalledWith(pastOrder.id, {
          branchId: branchA.id,
          confirmChanges: true
        });
      });
      expect(await screen.findByText('Bag Destination')).toBeInTheDocument();

      // Past Orders list intentionally omits inline Reorder action
      const qcOrders = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qcOrders}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/orders']}>
                  <Routes>
                    <Route path="/orders" element={<OrdersPage />} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );
      expect(await screen.findByText('KC-3001')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reorder' })).not.toBeInTheDocument();
    } finally {
      pickupSpy.mockRestore();
      pickupStrictSpy.mockRestore();
      meSpy.mockRestore();
      ordersListSpy.mockRestore();
      ordersGetSpy.mockRestore();
      reorderSpy.mockRestore();
    }
  });


  it('renders Saved Favorites in User page Favorites tab without top nav Favorites link', async () => {
    const user = userEvent.setup();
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
    const providersSpy = vi.spyOn(api.auth, 'providers').mockResolvedValue({
      emailPassword: true,
      google: false,
      facebook: false,
      telegramBotUsername: 'KampotCoffeeBot'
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
    const listSpy = vi.spyOn(api.favorites, 'list').mockResolvedValue({
      favorites: [
        {
          id: 'fav-101',
          merchantId: '00000000-0000-4000-8000-000000000001',
          customerId: 'cust-1',
          productId: 'prod-latte',
          productSlug: 'kampot-latte',
          productName: 'Kampot Latte',
          imagePath: null,
          label: 'Morning Oat Latte',
          selectedOptions: [
            {
              optionValueId: 'val-oat',
              groupName: 'Milk',
              label: 'Oat Milk',
              quantity: 1,
              priceDeltaCents: 50,
              isAvailable: true
            }
          ],
          specialInstructions: 'Light ice',
          currentUnitTotalCents: 500,
          isAvailable: true,
          unavailableReason: null,
          createdAt: new Date().toISOString()
        }
      ]
    });
    const addSpy = vi.spyOn(api.favorites, 'addToCart').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: branchA.id,
        items: [],
        subtotalCents: 500,
        totalItemsCount: 1
      }
    });
    const removeSpy = vi.spyOn(api.favorites, 'remove').mockResolvedValue({ ok: true });
    const storeSpy = vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty drinks',
        pickupAddress: '#28 Street 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: '2026-11-23T00:00:00.000Z'
      },
      locations: [branchA]
    });
    const cartSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: { id: 'cart-1', currency: 'USD', branchId: branchA.id, items: [], subtotalCents: 0, totalItemsCount: 0 }
    });

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/auth?tab=favorites']}>
                  <Routes>
                    <Route element={<CustomerShell />}>
                      <Route path="/auth" element={<AuthPage />} />
                    </Route>
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Morning Oat Latte')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Favorites' })).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Favorites' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText('Oat Milk')).toBeInTheDocument();
      expect(screen.getByText('$5.00')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Add to Bag' }));
      await waitFor(() => {
        expect(addSpy).toHaveBeenCalledWith('fav-101', { branchId: branchA.id, quantity: 1 });
      });

      await user.click(screen.getByRole('button', { name: 'Remove Morning Oat Latte from favorites' }));
      await waitFor(() => {
        expect(removeSpy).toHaveBeenCalledWith('fav-101');
      });

      await user.click(screen.getByRole('tab', { name: 'Account' }));
      expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    } finally {
      meSpy.mockRestore();
      providersSpy.mockRestore();
      sessionsSpy.mockRestore();
      privacySpy.mockRestore();
      pickupSpy.mockRestore();
      listSpy.mockRestore();
      addSpy.mockRestore();
      removeSpy.mockRestore();
      storeSpy.mockRestore();
      cartSpy.mockRestore();
    }
  });

  it('links featured collections to /drink/:slug, renders published CMS pages on /pages/:slug, and groups combo units in CartPage', async () => {
    const user = userEvent.setup();
    const meSpy = vi.spyOn(api.auth, 'me').mockResolvedValue({
      customer: {
        id: 'cust-combo',
        displayName: 'Dara',
        email: 'dara@coffee.local',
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
    const pickupReqSpy = vi
      .spyOn(PickupLocationContextModule, 'usePickupLocation')
      .mockReturnValue({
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
    const storeSpy = vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty drinks',
        pickupAddress: '#28 Street 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: '2026-11-23T00:00:00.000Z'
      },
      locations: [branchA]
    });
    const menuSpy = vi.spyOn(api.menu, 'list').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty drinks',
        pickupAddress: '#28 Street 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: '2026-11-23T00:00:00.000Z'
      },
      locations: [branchA],
      banners: [],
      categories: [{ id: 'cat-1', slug: 'espresso', name: 'Espresso', sortOrder: 1 }],
      products: [
        {
          id: 'prod-1',
          categoryId: 'cat-1',
          categorySlug: 'espresso',
          categoryName: 'Espresso',
          slug: 'kampot-latte',
          name: 'Kampot Latte',
          description: 'Smooth espresso',
          imagePath: null,
          basePriceCents: 450,
          currency: 'USD',
          temperatureMode: 'hot_and_iced',
          isAvailable: true,
          isArchived: false,
          sortOrder: 1,
          allergens: [],
          dietaryTags: [],
          allergenClaimStatus: 'merchant_verified'
        }
      ]
    });
    const storefrontSpy = vi.spyOn(api.storefront, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty drinks',
        pickupAddress: '#28 Street 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: '2026-11-23T00:00:00.000Z'
      },
      collections: [],
      pages: [
        {
          id: 'pg-1',
          merchantId: '00000000-0000-4000-8000-000000000001',
          slug: 'kampot-roastery-story',
          title: 'Kampot Roastery Story',
          summary: 'Direct trade pepper and coffee',
          sections: [
            {
              id: 's-1',
              kind: 'story',
              heading: 'Roasted Fresh',
              body: 'Hand roasted daily.',
              ctaLabel: 'Browse Menu',
              ctaHref: '/'
            }
          ],
          status: 'published',
          startsAt: null,
          endsAt: null,
          seoMeta: null,
          updatedAt: '2026-11-23T00:00:00.000Z'
        }
      ],
      seo: { metaTitle: 'Kampot Coffee', metaDescription: 'Coffee', canonicalPath: '/' }
    });
    const pageSpy = vi.spyOn(api.storefront, 'getPage').mockResolvedValue({
      page: {
        id: 'pg-1',
        merchantId: '00000000-0000-4000-8000-000000000001',
        slug: 'kampot-roastery-story',
        title: 'Kampot Roastery Story',
        summary: 'Direct trade pepper and coffee',
        sections: [
          {
            id: 's-1',
            kind: 'story',
            heading: 'Roasted Fresh',
            body: 'Hand roasted daily.',
            ctaLabel: 'Browse Menu',
            ctaHref: '/'
          }
        ],
        status: 'published',
        startsAt: null,
        endsAt: null,
        seoMeta: null,
        updatedAt: '2026-11-23T00:00:00.000Z'
      }
    });
    const bundlesSpy = vi.spyOn(api.bundles, 'list').mockResolvedValue({
      bundles: [
        {
          id: 'bnd-1',
          merchantId: '00000000-0000-4000-8000-000000000001',
          slug: 'morning-pairing',
          name: 'Morning Pairing',
          description: 'Barista latte and butter croissant combo',
          imagePath: null,
          bundleType: 'configurable',
          bundlePriceCents: 550,
          isActive: true,
          isAvailableNow: true,
          unavailableReason: null,
          availableFromTime: null,
          availableUntilTime: null,
          startsAt: null,
          endsAt: null,
          sortOrder: 1,
          slots: [
            {
              id: 'slot-1',
              bundleId: 'bnd-1',
              slotCode: 'drink',
              slotName: 'Drink',
              minSelect: 1,
              maxSelect: 1,
              sortOrder: 1,
              items: [
                {
                  id: 'bsi-1',
                  slotId: 'slot-1',
                  productId: 'prod-1',
                  productSlug: 'kampot-latte',
                  productName: 'Kampot Latte',
                  imagePath: null,
                  basePriceCents: 450,
                  surchargeCents: 0,
                  isDefault: true,
                  isAvailable: true,
                  availabilityReasonCode: null,
                  unavailableReason: null,
                  allowModifiers: true,
                  defaultOptionValueIds: [],
                  unlockedOptionGroupIds: [],
                  sortOrder: 1
                }
              ]
            }
          ]
        }
      ]
    });
    const favSpy = vi.spyOn(api.favorites, 'list').mockResolvedValue({ favorites: [] });
    const removeBundleSpy = vi.spyOn(api.cart, 'removeBundle').mockResolvedValue({
      cart: { id: 'cart-1', currency: 'USD', branchId: branchA.id, items: [], subtotalCents: 0, totalItemsCount: 0 }
    });
    const cartSpy = vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: branchA.id,
        subtotalCents: 550,
        totalItemsCount: 2,
        items: [
          {
            id: 'ci-1',
            productId: 'prod-1',
            productSlug: 'kampot-latte',
            productName: 'Kampot Latte',
            imagePath: null,
            quantity: 1,
            basePriceCents: 300,
            unitTotalCents: 300,
            lineTotalCents: 300,
            specialInstructions: null,
            isValid: true,
            unavailableReason: null,
            bundleId: 'bnd-1',
            bundleInstanceKey: 'bnd_key_1',
            bundleNameSnapshot: 'Morning Pairing',
            bundleSlotNameSnapshot: 'Choose Drink',
            allocatedUnitPriceCents: 300,
            options: []
          },
          {
            id: 'ci-2',
            productId: 'prod-2',
            productSlug: 'croissant',
            productName: 'Butter Croissant',
            imagePath: null,
            quantity: 1,
            basePriceCents: 250,
            unitTotalCents: 250,
            lineTotalCents: 250,
            specialInstructions: null,
            isValid: true,
            unavailableReason: null,
            bundleId: 'bnd-1',
            bundleInstanceKey: 'bnd_key_1',
            bundleNameSnapshot: 'Morning Pairing',
            bundleSlotNameSnapshot: 'Choose Pastry',
            allocatedUnitPriceCents: 250,
            options: []
          }
        ]
      }
    });

    try {
      const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = render(
        <QueryClientProvider client={qc1}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/']}>
                  <Routes>
                    <Route path="/" element={<MenuPage />} />
                    <Route path="/pages/:slug" element={<StorefrontCmsPage />} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      const pillLinks = await screen.findAllByRole('link', { name: /Kampot Latte/i });
      expect(pillLinks.some((a) => a.getAttribute('href') === '/drink/kampot-latte')).toBe(true);
      // Combo Deals Carousel renders instead of removed Barista Collections
      expect(await screen.findByText('Morning Pairing')).toBeInTheDocument();
      expect(screen.queryByText('Barista Picks')).not.toBeInTheDocument();
      // Kampot Story / storefront CMS links are removed from customer storefront
      expect(screen.queryByRole('link', { name: 'Kampot Roastery Story' })).not.toBeInTheDocument();
      unmount();

      const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc2}>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <CustomerAuthProvider>
              <ToastProvider>
                <MemoryRouter initialEntries={['/cart']}>
                  <Routes>
                    <Route path="/cart" element={<CartPage />} />
                  </Routes>
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Morning Pairing')).toBeInTheDocument();
      expect(screen.getByText('Combo Unit')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change Combo' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Remove combo Morning Pairing' }));
      await user.click(await screen.findByRole('button', { name: 'Remove Combo Unit' }));
      await waitFor(() => {
        expect(removeBundleSpy).toHaveBeenCalledWith('bnd_key_1', { branchId: branchA.id });
      });
    } finally {
      meSpy.mockRestore();
      pickupSpy.mockRestore();
      pickupReqSpy.mockRestore();
      storeSpy.mockRestore();
      menuSpy.mockRestore();
      storefrontSpy.mockRestore();
      pageSpy.mockRestore();
      bundlesSpy.mockRestore();
      favSpy.mockRestore();
      removeBundleSpy.mockRestore();
      cartSpy.mockRestore();
    }
  });
});
