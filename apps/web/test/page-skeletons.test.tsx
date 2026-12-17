import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthCenteredCardSkeleton,
  AuthPageSkeleton,
  BranchKioskSkeleton,
  CartPageSkeleton,
  CheckoutPageSkeleton,
  ComboDetailSkeleton,
  DrinkDetailSkeleton,
  LegalPageSkeleton,
  LoyaltyPageSkeleton,
  MenuPageSkeleton,
  OrderDetailSkeleton,
  OrdersPageSkeleton,
  StaffAuditLogsSkeleton,
  StaffAvailabilitySkeleton,
  StaffDashboardSkeleton,
  StaffDeliverySkeleton,
  StaffDriverOnboardSkeleton,
  StaffDriverWorkspaceSkeleton,
  StaffIntegrationsSkeleton,
  StaffInventorySkeleton,
  StaffKdsSkeleton,
  StaffLoginSkeleton,
  StaffLoyaltySkeleton,
  StaffMenuSkeleton,
  StaffOperationsSkeleton,
  StaffOrdersSkeleton,
  StaffPosSkeleton,
  StaffReportsSkeleton,
  StaffRolesSkeleton,
  StaffSettingsSkeleton,
  StaffShellSkeleton,
  StaffTeamSkeleton,
  StaffUsersSkeleton,
  StorefrontCmsSkeleton,
  StoreMapSkeleton
} from '../src/design-system/PageSkeletons.js';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { ComboDetailPage } from '../src/features/menu/ComboDetailPage.js';
import { StorefrontCmsPage } from '../src/features/menu/StorefrontCmsPage.js';
import { api } from '../src/lib/apiClient.js';
import { I18nProvider } from '../src/lib/i18n.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

describe('System-wide PageSkeletons accuracy & accessibility', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it('every customer and staff skeleton exposes accessible status/busy attributes and accurate view structure', () => {
    const cases: Array<{
      name: string;
      element: ReactElement;
      expectedLabel: string;
      assertContainer?: (el: HTMLElement) => void;
    }> = [
      {
        name: 'MenuPageSkeleton',
        element: <MenuPageSkeleton />,
        expectedLabel: 'Loading menu',
        assertContainer: (el) => {
          expect(el.className).toContain('overflow-x-clip');
          expect(el.querySelector('.lg\\:grid-cols-5')).not.toBeNull();
        }
      },
      {
        name: 'DrinkDetailSkeleton',
        element: <DrinkDetailSkeleton />,
        expectedLabel: 'Loading drink details',
        assertContainer: (el) => {
          expect(el.querySelector('.md\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'ComboDetailSkeleton',
        element: <ComboDetailSkeleton />,
        expectedLabel: 'Loading combo deal',
        assertContainer: (el) => {
          expect(el.querySelector('.lg\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'CartPageSkeleton',
        element: <CartPageSkeleton />,
        expectedLabel: 'Loading bag',
        assertContainer: (el) => {
          expect(el.querySelector('.surface-card.divide-y')).not.toBeNull();
          expect(el.querySelector('.lg\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'CheckoutPageSkeleton',
        element: <CheckoutPageSkeleton />,
        expectedLabel: 'Loading checkout',
        assertContainer: (el) => {
          expect(el.querySelector('.grid.grid-cols-2.gap-2.rounded-full')).not.toBeNull();
          expect(el.querySelector('.lg\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'OrdersPageSkeleton',
        element: <OrdersPageSkeleton />,
        expectedLabel: 'Loading orders',
        assertContainer: (el) => {
          expect(el.querySelector('.lg\\:grid-cols-2')).not.toBeNull();
          expect(el.querySelector('.surface-card.divide-y')).not.toBeNull();
        }
      },
      {
        name: 'OrderDetailSkeleton',
        element: <OrderDetailSkeleton />,
        expectedLabel: 'Loading order tracker',
        assertContainer: (el) => {
          expect(el.querySelector('.md\\:hidden')).not.toBeNull();
          expect(el.querySelector('.md\\:grid-cols-\\[440px_1fr\\]')).not.toBeNull();
        }
      },
      {
        name: 'StoreMapSkeleton',
        element: <StoreMapSkeleton />,
        expectedLabel: 'Loading store map',
        assertContainer: (el) => {
          expect(el.className).toContain('h-[calc(100dvh-3.5rem-var(--safe-top))]');
          expect(el.className).not.toContain('rounded-3xl');
        }
      },
      {
        name: 'AuthPageSkeleton',
        element: <AuthPageSkeleton />,
        expectedLabel: 'Loading authentication',
        assertContainer: (el) => {
          expect(el.className).toContain('max-w-[400px]');
        }
      },
      {
        name: 'AuthCenteredCardSkeleton',
        element: <AuthCenteredCardSkeleton />,
        expectedLabel: 'Loading account recovery',
        assertContainer: (el) => {
          expect(el.className).toContain('max-w-md');
        }
      },
      {
        name: 'LegalPageSkeleton',
        element: <LegalPageSkeleton />,
        expectedLabel: 'Loading legal information',
        assertContainer: (el) => {
          expect(el.className).toContain('max-w-3xl');
        }
      },
      {
        name: 'StorefrontCmsSkeleton',
        element: <StorefrontCmsSkeleton />,
        expectedLabel: 'Loading storefront page',
        assertContainer: (el) => {
          expect(el.className).toContain('max-w-3xl');
        }
      },
      {
        name: 'LoyaltyPageSkeleton',
        element: <LoyaltyPageSkeleton />,
        expectedLabel: 'Loading rewards'
      },
      {
        name: 'StaffShellSkeleton',
        element: <StaffShellSkeleton />,
        expectedLabel: 'Loading staff portal'
      },
      {
        name: 'StaffLoginSkeleton',
        element: <StaffLoginSkeleton />,
        expectedLabel: 'Loading staff sign in'
      },
      {
        name: 'StaffDriverOnboardSkeleton',
        element: <StaffDriverOnboardSkeleton />,
        expectedLabel: 'Loading driver onboarding'
      },
      {
        name: 'BranchKioskSkeleton',
        element: <BranchKioskSkeleton />,
        expectedLabel: 'Loading branch kiosk'
      },
      {
        name: 'StaffDashboardSkeleton',
        element: <StaffDashboardSkeleton />,
        expectedLabel: 'Loading dashboard',
        assertContainer: (el) => {
          expect(el.className).toContain('w-full');
          expect(el.className).not.toContain('max-w-6xl');
        }
      },
      {
        name: 'StaffOrdersSkeleton',
        element: <StaffOrdersSkeleton />,
        expectedLabel: 'Loading staff order queue',
        assertContainer: (el) => {
          expect(el.className).toContain('w-full');
          expect(el.className).not.toContain('max-w-6xl');
        }
      },
      {
        name: 'StaffKdsSkeleton',
        element: <StaffKdsSkeleton />,
        expectedLabel: 'Loading kitchen display'
      },
      {
        name: 'StaffPosSkeleton',
        element: <StaffPosSkeleton />,
        expectedLabel: 'Loading counter POS',
        assertContainer: (el) => {
          expect(el.querySelector('.xl\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'StaffAvailabilitySkeleton',
        element: <StaffAvailabilitySkeleton />,
        expectedLabel: 'Loading availability'
      },
      {
        name: 'StaffInventorySkeleton',
        element: <StaffInventorySkeleton />,
        expectedLabel: 'Loading inventory operations'
      },
      {
        name: 'StaffLoyaltySkeleton',
        element: <StaffLoyaltySkeleton />,
        expectedLabel: 'Loading loyalty management'
      },
      {
        name: 'StaffOperationsSkeleton',
        element: <StaffOperationsSkeleton />,
        expectedLabel: 'Loading staff operations'
      },
      {
        name: 'StaffDeliverySkeleton',
        element: <StaffDeliverySkeleton showHeader={false} />,
        expectedLabel: 'Loading delivery dispatch'
      },
      {
        name: 'StaffDriverWorkspaceSkeleton',
        element: <StaffDriverWorkspaceSkeleton />,
        expectedLabel: 'Loading driver workspace',
        assertContainer: (el) => {
          expect(el.querySelector('.lg\\:grid-cols-12')).not.toBeNull();
        }
      },
      {
        name: 'StaffReportsSkeleton',
        element: <StaffReportsSkeleton showHeader={false} />,
        expectedLabel: 'Loading reports'
      },
      {
        name: 'StaffMenuSkeleton (grid)',
        element: <StaffMenuSkeleton showHeader={false} layout="grid" />,
        expectedLabel: 'Loading menu editor',
        assertContainer: (el) => {
          expect(el.querySelector('.lg\\:grid-cols-3')).not.toBeNull();
        }
      },
      {
        name: 'StaffUsersSkeleton',
        element: <StaffUsersSkeleton />,
        expectedLabel: 'Loading users directory'
      },
      {
        name: 'StaffTeamSkeleton',
        element: <StaffTeamSkeleton />,
        expectedLabel: 'Loading staff team accounts',
        assertContainer: (el) => {
          expect(el.querySelector('.sm\\:grid-cols-3')).not.toBeNull();
        }
      },
      {
        name: 'StaffRolesSkeleton',
        element: <StaffRolesSkeleton />,
        expectedLabel: 'Loading roles and permissions'
      },
      {
        name: 'StaffSettingsSkeleton',
        element: <StaffSettingsSkeleton />,
        expectedLabel: 'Loading store settings'
      },
      {
        name: 'StaffIntegrationsSkeleton',
        element: <StaffIntegrationsSkeleton />,
        expectedLabel: 'Loading integrations vault'
      },
      {
        name: 'StaffAuditLogsSkeleton',
        element: <StaffAuditLogsSkeleton />,
        expectedLabel: 'Loading audit logs'
      }
    ];

    for (const item of cases) {
      const { unmount } = render(item.element);
      const status = screen.getByRole('status', { name: item.expectedLabel });
      expect(status, item.name).toHaveAttribute('aria-busy', 'true');
      item.assertContainer?.(status);
      unmount();
    }
  });

  it('ComboDetailPage renders ComboDetailSkeleton while bundles are loading', () => {
    spies.push(
      vi.spyOn(api.bundles, 'list').mockImplementation(() => new Promise(() => {})),
      vi.spyOn(api.menu, 'list').mockImplementation(() => new Promise(() => {}))
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <QueryClientProvider client={qc}>
          <I18nProvider>
            <ToastProvider>
              <MemoryRouter initialEntries={['/combo/matcha-break']}>
                <Routes>
                  <Route path="/combo/:slug" element={<ComboDetailPage />} />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </I18nProvider>
        </QueryClientProvider>
      </PlatformProvider>
    );
    expect(screen.getByRole('status', { name: 'Loading combo deal' })).toBeInTheDocument();
  });

  it('StorefrontCmsPage renders StorefrontCmsSkeleton while CMS page is loading', () => {
    spies.push(
      vi.spyOn(api.storefront, 'getPage').mockImplementation(() => new Promise(() => {}))
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/pages/our-story']}>
          <Routes>
            <Route path="/pages/:slug" element={<StorefrontCmsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole('status', { name: 'Loading storefront page' })).toBeInTheDocument();
  });
});
