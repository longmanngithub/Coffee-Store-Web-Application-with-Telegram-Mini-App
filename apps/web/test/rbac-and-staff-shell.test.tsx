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
    expect(screen.getAllByText('Owner').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('MERCHANT_OWNER')).toBeNull();

    // Desktop sidebar follows Stockly's hover-to-expand rail: collapsed (72px) by default,
    // expands to 276px floating overlay on hover, and collapses back on mouse leave.
    expect(screen.queryByRole('button', { name: 'Hide sidebar' })).toBeNull();
    const sidebar = screen.getByLabelText('Workspace sidebar');
    expect(sidebar).toHaveAttribute('data-expanded', 'false');
    expect(sidebar.className).toContain('w-[72px]');

    fireEvent.mouseEnter(sidebar);
    expect(sidebar).toHaveAttribute('data-expanded', 'true');
    expect(sidebar.className).toContain('w-[276px]');
    expect(within(sidebar).getByRole('link', { name: 'Audit Logs' })).toHaveAttribute(
      'href',
      '/staff/audit'
    );
    expect(within(sidebar).getByRole('link', { name: 'Integrations' })).toHaveAttribute(
      'href',
      '/staff/integrations'
    );

    fireEvent.mouseLeave(sidebar.parentElement!);
    expect(sidebar).toHaveAttribute('data-expanded', 'false');
    expect(sidebar.className).toContain('w-[72px]');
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
        nameKh: 'ឡាតេកំពត',
        descriptionKh: 'ឡាតេស្ករត្នោតទឹកកក'
      }
    ]);
    const parsed = parseCatalogCsvText(csv);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.nameKh).toBe('ឡាតេកំពត');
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
