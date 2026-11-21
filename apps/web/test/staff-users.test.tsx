import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminCustomersListResponseDto, StaffUserDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import * as StaffAuthContextModule from '../src/features/staff/StaffAuthContext.js';
import { StaffUsersPage } from '../src/features/staff/StaffUsersPage.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const adminUser: StaffUserDto = {
  id: 'admin-1',
  email: 'admin@coffee.local',
  displayName: 'Store Owner',
  role: 'admin',
  isActive: true,
  createdAt: '2026-11-19T00:00:00.000Z',
  updatedAt: '2026-11-19T00:00:00.000Z'
};

const baristaUser: StaffUserDto = {
  ...adminUser,
  id: 'staff-1',
  email: 'barista@coffee.local',
  displayName: 'Lead Barista',
  role: 'staff'
};

const sampleListResponse: AdminCustomersListResponseDto = {
  summary: {
    totalCustomers: 3,
    webCount: 2,
    telegramCount: 2,
    linkedCount: 1
  },
  users: [
    {
      id: 'cust-1',
      displayName: 'Maya Bean',
      email: 'maya@example.com',
      emailVerified: true,
      image: null,
      phone: null,
      hasWebAccount: true,
      hasTelegramAccount: true,
      authMethods: ['email', 'google', 'telegram'],
      telegramUserId: '555001',
      telegramUsername: 'mayabean',
      allowsWriteToPm: true,
      ordersCount: 2,
      paidOrdersCount: 2,
      totalSpentCents: 1275,
      lastOrderAt: '2026-11-20T09:00:00.000Z',
      createdAt: '2026-11-18T10:00:00.000Z'
    },
    {
      id: 'cust-2',
      displayName: 'Alex TG',
      email: null,
      emailVerified: false,
      image: null,
      phone: null,
      hasWebAccount: false,
      hasTelegramAccount: true,
      authMethods: ['telegram'],
      telegramUserId: '999002',
      telegramUsername: 'alextg',
      allowsWriteToPm: false,
      ordersCount: 1,
      paidOrdersCount: 1,
      totalSpentCents: 450,
      lastOrderAt: '2026-11-20T08:00:00.000Z',
      createdAt: '2026-11-19T10:00:00.000Z'
    }
  ],
  total: 2,
  limit: 25,
  offset: 0
};

function renderUsersPage(staff: StaffUserDto) {
  vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
    staff,
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn()
  });

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <ToastProvider>
          <MemoryRouter>
            <StaffUsersPage />
          </MemoryRouter>
        </ToastProvider>
      </PlatformProvider>
    </QueryClientProvider>
  );
}

describe('StaffUsersPage', () => {
  const spies: Array<{ mockRestore(): void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  it('blocks non-admin staff accounts with an administrator banner', () => {
    const listSpy = vi.spyOn(api.staffCustomers, 'list');
    spies.push(listSpy);
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: baristaUser,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter>
              <StaffUsersPage />
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(screen.getByText('Administrator access required')).toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('renders customer KPI cards, filters by platform/search, and opens read-only detail modal', async () => {
    const listSpy = vi
      .spyOn(api.staffCustomers, 'list')
      .mockResolvedValue(sampleListResponse);
    const detailSpy = vi.spyOn(api.staffCustomers, 'get').mockResolvedValue({
      user: sampleListResponse.users[0]!,
      orders: [
        {
          id: 'ord-1',
          orderNumber: 'KC-1001',
          customerId: 'cust-1',
          sourcePlatform: 'web',
          pickupName: 'Maya Bean',
          contactPhone: '+855 12 345 678',
          pickupLocationId: null,
          pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
          pickupLocationAddress: '#28 Street 306',
          status: 'completed',
          cancelReason: null,
          subtotalCents: 800,
          totalCents: 800,
          currency: 'USD',
          paidAt: '2026-11-20T09:00:00.000Z',
          estimatedPrepMinutes: null,
          estimatedReadyAt: null,
          createdAt: '2026-11-20T09:00:00.000Z',
          updatedAt: '2026-11-20T09:10:00.000Z',
          items: [
            {
              id: 'oi-1',
              productId: 'p-1',
              productName: 'Caffe Latte',
              basePriceCents: 475,
              quantity: 1,
              unitTotalCents: 800,
              lineTotalCents: 800,
              specialInstructions: null,
              options: []
            }
          ],
          latestPayment: null
        }
      ]
    });
    spies.push(listSpy, detailSpy);

    const user = userEvent.setup();
    renderUsersPage(adminUser);

    expect(await screen.findByText('Registered Users')).toBeInTheDocument();
    expect(await screen.findAllByText('Maya Bean')).not.toHaveLength(0);
    expect(screen.getAllByText('$12.75').length).toBeGreaterThan(0);

    // Filter by Linked
    await user.click(screen.getByRole('button', { name: 'Linked' }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ platform: 'linked', offset: 0 })
      );
    });

    // Open user detail modal
    const viewButtons = screen.getAllByRole('button', { name: 'View' });
    await user.click(viewButtons[0]!);

    await waitFor(() => {
      expect(detailSpy).toHaveBeenCalledWith('cust-1');
    });
    expect(await screen.findByText('KC-1001')).toBeInTheDocument();
    expect(screen.getByText('Order History')).toBeInTheDocument();
  });
});
