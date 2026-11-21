import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { OrderDto } from '@coffee/shared';
import { ModalDialog } from '../src/design-system/ModalDialog.js';
import { ReceiptPrinter } from '../src/design-system/ReceiptPrinter.js';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { CustomerAuthProvider } from '../src/features/auth/CustomerAuthContext.js';
import { PickupLocationProvider } from '../src/features/map/PickupLocationContext.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';
import { AppRoutes } from '../src/router.js';

function ScrollNavTrigger() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/drink/espresso')}>
      Go to Espresso
    </button>
  );
}

describe('Route scroll reset & receipt print behavior', () => {
  it('scrolls window back to top (0, 0) when navigating between routes', async () => {
    const user = userEvent.setup();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <CustomerAuthProvider>
              <PickupLocationProvider>
                <MemoryRouter initialEntries={['/']}>
                  <ScrollNavTrigger />
                  <AppRoutes />
                </MemoryRouter>
              </PickupLocationProvider>
            </CustomerAuthProvider>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    scrollToSpy.mockClear();
    await user.click(screen.getByRole('button', { name: 'Go to Espresso' }));

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'auto' });
    scrollToSpy.mockRestore();
  });

  it('triggers window.print() and renders printable receipt content inside ModalDialog', async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const sampleOrder: OrderDto = {
      id: '11111111-1111-4111-8111-111111111111',
      orderNumber: 'KC-1042',
      customerId: 'cust-1',
      sourcePlatform: 'web',
      pickupName: 'Maya',
      contactPhone: '+855 12 345 678',
      pickupLocationId: null,
      pickupLocationName: 'Kampot Coffee — BKK1',
      pickupLocationAddress: 'Street 302, Phnom Penh',
      status: 'paid',
      cancelReason: null,
      subtotalCents: 450,
      totalCents: 450,
      currency: 'USD',
      paidAt: new Date().toISOString(),
      estimatedPrepMinutes: 5,
      estimatedReadyAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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
      ],
      latestPayment: null
    };

    render(
      <MemoryRouter>
        <ModalDialog open onOpenChange={() => {}} title="Receipt · #KC-1042">
          <ReceiptPrinter order={sampleOrder} />
        </ModalDialog>
      </MemoryRouter>
    );

    expect(document.querySelector('.receipt-print-area')).toBeInTheDocument();
    expect(screen.getByText('Iced Latte')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Print \/ Save/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });
});
