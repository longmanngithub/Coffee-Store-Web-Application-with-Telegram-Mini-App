import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { OrderDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { StaffOrdersPage } from '../src/features/staff/StaffOrdersPage.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const samplePaidOrder: OrderDto = {
  id: 'order-1',
  orderNumber: 'KC-1001',
  customerId: 'cust-1',
  sourcePlatform: 'telegram',
  pickupName: 'Alex',
  pickupLocationId: 'loc-bkk1',
  pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
  pickupLocationAddress: '#28 Street 306, Sangkat Boeung Keng Kang 1, Phnom Penh',
  status: 'paid',
  cancelReason: null,
  subtotalCents: 800,
  totalCents: 800,
  currency: 'USD',
  paidAt: new Date().toISOString(),
  estimatedPrepMinutes: 5,
  estimatedReadyAt: new Date(Date.now() + 300_000).toISOString(),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  items: [
    {
      id: 'item-1',
      productId: 'prod-latte',
      productName: 'Caffe Latte',
      basePriceCents: 475,
      quantity: 1,
      unitTotalCents: 800,
      lineTotalCents: 800,
      specialInstructions: 'Light ice',
      options: [
        { id: 'o1', groupName: 'Temperature', optionLabel: 'Iced', priceDeltaCents: 0 },
        { id: 'o2', groupName: 'Milk', optionLabel: 'Oat Milk', priceDeltaCents: 75 }
      ]
    }
  ],
  latestPayment: null
};

describe('StaffOrdersPage queue actions', () => {
  it('advances paid order to preparing and requires cancelReason inside confirmation modal', async () => {
    vi.spyOn(api.staffOrders, 'list').mockResolvedValue({ orders: [samplePaidOrder] });
    const updateSpy = vi
      .spyOn(api.staffOrders, 'updateStatus')
      .mockResolvedValue({ order: { ...samplePaidOrder, status: 'preparing' } });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter>
              <StaffOrdersPage />
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('KC-1001')).toBeInTheDocument();

    // Advance status: Start Preparing
    await user.click(screen.getByRole('button', { name: 'Start Preparing' }));
    expect(updateSpy).toHaveBeenCalledWith('order-1', { status: 'preparing' });

    // Cancel flow opens confirmation dialog requiring a reason
    await user.click(screen.getByRole('button', { name: 'Cancel Order…' }));
    const confirmCancelBtn = await screen.findByRole('button', {
      name: 'Confirm Cancel Order'
    });
    expect(confirmCancelBtn).toBeDisabled();

    await user.type(screen.getByLabelText('Reason for Cancellation'), 'Out of oat milk');
    expect(confirmCancelBtn).toBeEnabled();
    await user.click(confirmCancelBtn);

    expect(updateSpy).toHaveBeenCalledWith('order-1', {
      status: 'canceled',
      cancelReason: 'Out of oat milk'
    });
  });
});
