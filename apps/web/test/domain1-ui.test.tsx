import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { Domain1AccountPanels } from '../src/features/auth/Domain1AccountPanels.js';
import { CartPage } from '../src/features/cart/CartPage.js';
import * as PickupLocationContextModule from '../src/features/map/PickupLocationContext.js';
import { DrinkDetailPage } from '../src/features/menu/DrinkDetailPage.js';
import { MenuPage } from '../src/features/menu/MenuPage.js';
import { PromoBanner } from '../src/features/menu/PromoBanner.js';
import { StorefrontCmsPage } from '../src/features/menu/StorefrontCmsPage.js';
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

describe('Domain 1 tenant routing & receipt classification UI', () => {
  it('parses and builds tenant-prefixed and legacy unprefixed paths cleanly', () => {
    expect(getMerchantSlugFromPathname('/')).toBeNull();
    expect(getMerchantSlugFromPathname('/menu')).toBeNull();
    expect(getMerchantSlugFromPathname('/m/phnom-penh-roasters/cart')).toBe(
      'phnom-penh-roasters'
    );
    expect(getMerchantSlugFromPathname('/m/Kampot-Coffee')).toBe('kampot-coffee');

    expect(buildMerchantPath('/', null)).toBe('/');
    expect(buildMerchantPath('/checkout', null)).toBe('/checkout');
    expect(buildMerchantPath('/', 'kampot-coffee')).toBe('/m/kampot-coffee');
    expect(buildMerchantPath('/checkout', 'kampot-coffee')).toBe('/m/kampot-coffee/checkout');
    expect(buildMerchantPath('/checkout', 'phnom-penh-roasters')).toBe('/checkout');
    expect(buildMerchantPath('/platform', 'phnom-penh-roasters')).toBe('/platform');
  });

  it('renders Stripe Sandbox vs KHQR awaiting verify vs Staff Verified labels and dual USD/KHR totals on receipts', () => {
    const { rerender } = render(
      <MemoryRouter>
        <ReceiptPrinter
          order={makeOrder({
            paymentClassification: 'simulated_sandbox',
            verificationStatus: 'simulated_not_real'
          })}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('Stripe Sandbox · Test Only')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ReceiptPrinter
          order={makeOrder({
            paymentClassification: 'real_external',
            verificationStatus: 'provider_evidence_received'
          })}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('CutLuy KHQR · Evidence Received')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ReceiptPrinter
          order={makeOrder({
            paymentClassification: 'real_external',
            verificationStatus: 'staff_verified',
            checkoutCurrency: 'KHR',
            checkoutTotalMinor: 18500,
            latestPayment: {
              id: 'pay-1',
              provider: 'cash',
              stripePaymentIntentId: null,
              cutluyPaymentId: null,
              checkoutUrl: null,
              qrString: null,
              status: 'succeeded',
              amountCents: 450,
              currency: 'USD',
              lastErrorCode: null,
              lastErrorMessage: null,
              createdAt: '2026-11-23T10:00:00.000Z',
              updatedAt: '2026-11-23T10:00:00.000Z'
            }
          })}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('Cash · Staff Verified')).toBeInTheDocument();
    expect(screen.getAllByText(/\$4\.50/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/18,500 ៛/)).toBeInTheDocument();
  });

  it('renders RBAC console tabs (Permissions, Display, Members), enforces system role lock, and saves custom role changes', async () => {
    const ownerRole: MerchantRoleDto = {
      id: 'role-owner-1',
      merchantId: '00000000-0000-4000-8000-000000000001',
      roleKey: 'merchant_owner',
      name: 'Merchant Owner',
      description: 'Full store authority',
      color: '#EA580C',
      isSystem: true,
      permissions: Array.from(resolveEffectivePermissions([], 'merchant_owner')),
      memberCount: 1,
      members: [
        {
          membershipId: 'mem-1',
          userId: 'owner-user-1',
          displayName: 'Dara Owner',
          email: 'owner@coffee.local',
          branchScopeMode: 'all_branches',
          branchIds: [],
          isActive: true,
          createdAt: '2026-11-23T08:00:00.000Z'
        }
      ],
      createdAt: '2026-11-23T08:00:00.000Z'
    };

    const customRole: MerchantRoleDto = {
      id: 'role-shift-2',
      merchantId: '00000000-0000-4000-8000-000000000001',
      roleKey: 'shift_lead',
      name: 'Shift Lead',
      description: 'Queue floor supervision',
      color: '#EC4899',
      isSystem: false,
      permissions: ['orders.read', 'orders.fulfill'],
      memberCount: 2,
      members: [
        {
          membershipId: 'mem-2',
          userId: 'staff-user-2',
          displayName: 'Sokha Barista',
          email: 'sokha@coffee.local',
          branchScopeMode: 'all_branches',
          branchIds: [],
          isActive: true,
          createdAt: '2026-11-23T08:00:00.000Z'
        },
        {
          membershipId: 'mem-3',
          userId: 'staff-user-3',
          displayName: 'Vannak Cashier',
          email: 'vannak@coffee.local',
          branchScopeMode: 'all_branches',
          branchIds: [],
          isActive: true,
          createdAt: '2026-11-23T08:00:00.000Z'
        }
      ],
      createdAt: '2026-11-23T08:00:00.000Z'
    };

    const rolesSpy = vi.spyOn(api.staffUsers, 'roles').mockResolvedValue({
      roles: [ownerRole, customRole]
    });
    const listSpy = vi.spyOn(api.staffUsers, 'list').mockResolvedValue({ users: [] });
    const storeSpy = vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee'
      },
      locations: []
    } as unknown as Awaited<ReturnType<typeof api.store.get>>);
    const updateRoleSpy = vi.spyOn(api.staffUsers, 'updateRole').mockResolvedValue({
      role: customRole
    });
    const deleteRoleSpy = vi.spyOn(api.staffUsers, 'deleteRole').mockResolvedValue({
      ok: true,
      deletedId: 'role-shift-2'
    } as Awaited<ReturnType<typeof api.staffUsers.deleteRole>>);
    const removeMemberSpy = vi.spyOn(api.staffUsers, 'removeRoleMember').mockResolvedValue({
      role: {
        ...customRole,
        memberCount: 1,
        members: customRole.members ? [customRole.members[0]!] : []
      }
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    const { container } = render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter>
            <StaffRolesPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    );

    await screen.findByRole('heading', { name: 'Roles & Permissions' });
    expect(screen.getAllByText('Merchant Owner').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Shift Lead').length).toBeGreaterThanOrEqual(1);
    // OPA Policy UI tab and header indicator are removed while OPA remains the backend engine
    expect(screen.queryByRole('tab', { name: 'OPA Policy' })).toBeNull();
    expect(screen.queryByText(/Open Policy Agent/i)).toBeNull();
    expect(
      screen.getByText(
        /This is a system role — its permissions are fixed\. You can still change its display color and members\./i
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Duplicate as custom role/i })).toBeInTheDocument();

    // Grouped permissions indent sub-permissions at depth 1 and 2
    expect(container.querySelectorAll('[data-perm-depth="1"]').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('[data-perm-depth="2"]').length).toBeGreaterThan(0);

    // Switch to custom role "Shift Lead", verify parent->child implication hint, toggle a permission, and save
    fireEvent.click(screen.getByRole('button', { name: /Shift Lead/i }));
    await waitFor(() => {
      expect(screen.queryByText(/This is a system role — its permissions are fixed/i)).toBeNull();
    });
    expect(screen.getAllByText(/Included via /i).length).toBeGreaterThan(0);

    const uncheckedSwitch = screen
      .getAllByRole('switch')
      .find((el) => el.getAttribute('aria-checked') === 'false');
    expect(uncheckedSwitch).toBeDefined();
    fireEvent.click(uncheckedSwitch!);

    const saveBtn = screen.getByRole('button', { name: /Save changes/i });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(updateRoleSpy).toHaveBeenCalledWith(
        'role-shift-2',
        expect.objectContaining({
          name: 'Shift Lead',
          color: '#EC4899'
        })
      );
    });

    // Members tab filters members and requires confirmation before removing a member
    fireEvent.click(screen.getByRole('tab', { name: 'Members' }));
    expect(screen.getByText('Sokha Barista')).toBeInTheDocument();
    expect(screen.getByText('Vannak Cashier')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search by name or email...'), {
      target: { value: 'vannak' }
    });
    expect(screen.queryByText('Sokha Barista')).toBeNull();
    expect(screen.getByText('Vannak Cashier')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(removeMemberSpy).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'Remove member' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove member' }));
    await waitFor(() => {
      expect(removeMemberSpy).toHaveBeenCalledWith('role-shift-2', 'mem-3');
    });

    // Display tab renders 17 colors, Preview card, and requires confirmation before deleting custom role
    fireEvent.click(screen.getByRole('tab', { name: 'Display' }));
    expect(screen.getByText('ROLE COLOR')).toBeInTheDocument();
    expect(screen.getByText('PREVIEW')).toBeInTheDocument();
    expect(screen.getAllByLabelText(/^Select color #/)).toHaveLength(17);

    fireEvent.click(screen.getByRole('button', { name: /Delete custom role/i }));
    expect(deleteRoleSpy).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { name: 'Delete custom role' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete role' }));
    await waitFor(() => {
      expect(deleteRoleSpy).toHaveBeenCalledWith('role-shift-2');
    });

    rolesSpy.mockRestore();
    listSpy.mockRestore();
    storeSpy.mockRestore();
    updateRoleSpy.mockRestore();
    deleteRoleSpy.mockRestore();
    removeMemberSpy.mockRestore();
  });

  it('displays concise role label ("Owner") beside the staff portal logo', async () => {
    const storeSpy = vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee'
      },
      locations: []
    } as unknown as Awaited<ReturnType<typeof api.store.get>>);
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/staff/roles']}>
              <Routes>
                <Route path="/staff/*" element={<StaffShell />}>
                  <Route path="roles" element={<div>Roles Content</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Roles Content')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.queryByText('MERCHANT_OWNER')).toBeNull();
    storeSpy.mockRestore();
  });

  it('round-trips bilingual Khmer CSV catalog rows and sanitizes promo banner text with DOMPurify', () => {
    const csv = serializeCatalogCsvRows([
      {
        slug: 'kampot-latte',
        name: 'Kampot Latte',
        description: 'Signature palm sugar iced latte',
        categorySlug: 'signature-coffee',
        categoryName: 'Signature Coffee',
        basePriceCents: 450,
        temperatureMode: 'iced_only',
        isAvailable: true,
        nameKm: 'ឡាតេកំពត',
        descriptionKm: 'ឡាតេស្ករត្នោតទឹកកក'
      }
    ]);
    const parsed = parseCatalogCsvText(csv);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.nameKm).toBe('ឡាតេកំពត');
    expect(parsed.rows[0]?.basePriceCents).toBe(450);

    const { container } = render(
      <MemoryRouter>
        <PromoBanner
          banners={[
            {
              id: 'ban-xss-1',
              merchantId: '00000000-0000-4000-8000-000000000001',
              slug: 'matcha-season',
              imagePath: null,
              alt: '<img src=x onerror=alert(1)>Matcha Promo',
              subtitle: '<script>alert(1)</script>Limited Harvest',
              ctaLabel: '<b>Order Matcha</b>',
              ctaAriaLabel: 'Order Matcha',
              theme: 'espresso',
              actionType: 'category',
              actionTarget: 'matcha',
              sortOrder: 10,
              isActive: true,
              startsAt: null,
              endsAt: null,
              translationsJson: null
            }
          ]}
          categories={[]}
          products={[]}
          onSelectCategory={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('Limited Harvest')).toBeInTheDocument();
    expect(screen.getByText('Order Matcha')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[src="x"]')).toBeNull();
  });
});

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
      await user.selectOptions(branchSelect, branchB.id);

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
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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

  it('opens pre-confirmation diff modal when Reorder detects changes on OrdersPage and confirms to cart', async () => {
    const user = userEvent.setup();
    const pastOrder = makeOrder({
      id: '33333333-3333-4333-8333-333333333333',
      status: 'completed',
      orderNumber: 'KC-3001'
    });
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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
                <MemoryRouter initialEntries={['/orders']}>
                  <Routes>
                    <Route path="/orders" element={<OrdersPage />} />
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
    } finally {
      pickupSpy.mockRestore();
      meSpy.mockRestore();
      ordersListSpy.mockRestore();
      reorderSpy.mockRestore();
    }
  });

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
                  <Domain1AccountPanels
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
                </MemoryRouter>
              </ToastProvider>
            </CustomerAuthProvider>
          </PlatformProvider>
        </QueryClientProvider>
      );

      expect(await screen.findByText('Kampot Coffee Staff Access')).toBeInTheDocument();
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
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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
    const pickupSpy = vi
      .spyOn(PickupLocationContextModule, 'useOptionalPickupLocation')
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
      collections: [
        {
          id: 'col-1',
          merchantId: '00000000-0000-4000-8000-000000000001',
          slug: 'barista-picks',
          title: 'Barista Picks',
          subtitle: 'Handpicked favorites',
          description: null,
          heroMediaAssetId: null,
          heroImagePath: null,
          productIds: ['prod-1'],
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
              sortOrder: 1
            }
          ],
          status: 'published',
          startsAt: null,
          endsAt: null,
          seoMeta: null,
          sortOrder: 1,
          updatedAt: '2026-11-23T00:00:00.000Z'
        }
      ],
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
    const bundlesSpy = vi.spyOn(api.bundles, 'list').mockResolvedValue({ bundles: [] });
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
      const storyLink = screen.getByRole('link', { name: 'Kampot Roastery Story' });
      expect(storyLink).toHaveAttribute('href', '/pages/kampot-roastery-story');

      await user.click(storyLink);
      expect(await screen.findByText('Roasted Fresh')).toBeInTheDocument();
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
