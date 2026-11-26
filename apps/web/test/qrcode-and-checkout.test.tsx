import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { OrderDto } from '@coffee/shared';
import { CheckoutPage } from '../src/features/checkout/CheckoutPage.js';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { api, ApiClientError } from '../src/lib/apiClient.js';
import { encodeQrMatrix } from '../src/lib/qrcode.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

vi.mock('../src/features/auth/CustomerAuthContext.js', () => ({
  useCustomerAuth: () => ({
    customer: {
      id: 'cust-1',
      displayName: 'Dara Sok',
      email: 'dara@example.com',
      emailVerified: true,
      image: null,
      phone: '+855 12 345 678',
      role: 'customer',
      platform: 'web',
      hasWebAccount: true,
      hasTelegramAccount: false,
      authMethods: ['email'],
      telegramUsername: null,
      allowsWriteToPm: false
    },
    isLoading: false,
    authError: null,
    refreshCustomer: vi.fn(),
    logout: vi.fn(),
    markWriteAccessGranted: vi.fn()
  })
}));

vi.mock('../src/features/map/PickupLocationContext.js', () => ({
  usePickupLocation: () => ({
    locations: [],
    selectedLocation: null,
    setSelectedLocationId: vi.fn()
  })
}));

function buildOrder(status: OrderDto['status'] = 'pending_payment', paymentStatus: 'created' | 'scanned' = 'created'): OrderDto {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    orderNumber: 'KC-1024',
    customerId: 'cust-1',
    sourcePlatform: 'web',
    pickupName: 'Dara Sok',
    contactPhone: '+855 12 345 678',
    pickupLocationId: null,
    pickupLocationName: 'Kampot Coffee — BKK1',
    pickupLocationAddress: 'Street 302, Phnom Penh',
    status,
    cancelReason: null,
    subtotalCents: 150,
    totalCents: 150,
    currency: 'USD',
    paidAt: null,
    estimatedPrepMinutes: 5,
    estimatedReadyAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    items: [
      {
        id: 'item-1',
        productId: 'prod-1',
        productName: 'Espresso',
        basePriceCents: 150,
        quantity: 1,
        unitTotalCents: 150,
        lineTotalCents: 150,
        specialInstructions: null,
        options: []
      }
    ],
    latestPayment: {
      id: 'pay-local-1',
      provider: 'cutluy',
      stripePaymentIntentId: null,
      cutluyPaymentId: 'PUETcMUOKStjZsCb123',
      checkoutUrl: 'https://cutluy.com/pay/PUETcMUOKStjZsCb123',
      qrString: '00020101021229370016abaakhppxxx@abaa010900123456752045812530384054041.505802KH5913Kampot Coffee6010Phnom Penh6304AB12',
      amountCents: 150,
      currency: 'USD',
      status: paymentStatus,
      lastErrorCode: null,
      lastErrorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  };
}

function renderCheckout(orderId: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={qc}>
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/checkout?orderId=${orderId}`]}>
            <Routes>
              <Route path="/checkout" element={<CheckoutPage />} />
              <Route path="/orders/:orderId" element={<div>Order Paid Route</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </PlatformProvider>
    </QueryClientProvider>
  );
}

describe('QR matrix encoder & CutLuy KHQR Checkout UI', () => {
  it('encodes Bakong KHQR payload into a valid ISO 18004 QR matrix with finder and timing patterns', () => {
    const khqr =
      '00020101021229370016abaakhppxxx@abaa010900123456752045812530384054041.505802KH5913Kampot Coffee6010Phnom Penh6304AB12';
    const matrix = encodeQrMatrix(khqr);
    const size = matrix.length;
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    expect(matrix.every((row) => row.length === size)).toBe(true);

    // Verify top-left 7x7 finder pattern outer border & 3x3 inner core
    expect(matrix[0]![0]).toBe(true);
    expect(matrix[0]![6]).toBe(true);
    expect(matrix[6]![0]).toBe(true);
    expect(matrix[1]![1]).toBe(false);
    expect(matrix[3]![3]).toBe(true);

    // Verify top-right & bottom-left finder centers
    expect(matrix[3]![size - 4]).toBe(true);
    expect(matrix[size - 4]![3]).toBe(true);

    // Verify alternating timing pattern at row 6
    expect(matrix[6]![8]).toBe(true);
    expect(matrix[6]![9]).toBe(false);
    expect(matrix[6]![10]).toBe(true);
  });

  it('renders CutLuy inline KHQR SVG, scanned indicator, and Open CutLuy Checkout Page button', async () => {
    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Freshly brewed',
        pickupAddress: 'Street 302, Phnom Penh',
        pickupInstructions: 'Counter pickup',
        operatingHoursText: '7am - 7pm',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: []
    });
    vi.spyOn(api.payments, 'providers').mockResolvedValue({
      stripeSandbox: true,
      cutluy: true
    });
    vi.spyOn(api.orders, 'get').mockResolvedValue({
      order: buildOrder('pending_payment', 'scanned')
    });
    vi.spyOn(api.orders, 'createCutluyPayment').mockResolvedValue({
      paymentId: 'pay-local-1',
      cutluyPaymentId: 'PUETcMUOKStjZsCb123',
      status: 'scanned',
      amountCents: 150,
      currency: 'USD',
      checkoutUrl: 'https://cutluy.com/pay/PUETcMUOKStjZsCb123',
      qrString: '00020101021229370016abaakhppxxx@abaa010900123456752045812530384054041.505802KH5913Kampot Coffee6010Phnom Penh6304AB12'
    });

    renderCheckout('11111111-1111-4111-8111-111111111111');

    expect(
      await screen.findByRole('img', { name: 'CutLuy Bakong KHQR payment QR code' })
    ).toBeInTheDocument();
    expect(screen.getByText('QR Scanned — Confirm in Bank App')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open CutLuy Checkout Page/i })).toBeInTheDocument();

    const orderCardHeading = screen.getByText('KC-1024');
    const paymentHeading = screen.getByText('Scan KHQR to Pay');
    expect(
      orderCardHeading.compareDocumentPosition(paymentHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('falls back gracefully to Stripe Sandbox when CutLuy hits 402 quota_exceeded', async () => {
    const user = userEvent.setup();
    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Freshly brewed',
        pickupAddress: 'Street 302, Phnom Penh',
        pickupInstructions: 'Counter pickup',
        operatingHoursText: '7am - 7pm',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: []
    });
    vi.spyOn(api.payments, 'providers').mockResolvedValue({
      stripeSandbox: true,
      cutluy: true
    });
    vi.spyOn(api.orders, 'get').mockResolvedValue({
      order: buildOrder('pending_payment', 'created')
    });
    vi.spyOn(api.orders, 'createCutluyPayment').mockRejectedValue(
      new ApiClientError(402, 'CUTLUY_QUOTA_EXCEEDED', 'Free tier quota exceeded')
    );

    renderCheckout('11111111-1111-4111-8111-111111111111');

    expect(await screen.findByText('CutLuy Free-Tier Quota Reached')).toBeInTheDocument();
    const switchBtn = screen.getByRole('button', { name: 'Switch to Stripe Sandbox' });
    await user.click(switchBtn);

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /Stripe Sandbox/i })).toHaveAttribute(
        'aria-checked',
        'true'
      );
    });
  });

  it('does not create any order before payment completes in cart checkout flow', async () => {
    const user = userEvent.setup();
    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Freshly brewed',
        pickupAddress: 'Riverfront, Kampot',
        pickupInstructions: 'Counter pickup',
        operatingHoursText: '7am - 7pm',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: [
        {
          id: 'loc-1',
          merchantId: 'merchant-1',
          slug: 'kampot-main',
          name: 'Kampot Roastery',
          district: 'Kampot',
          address: 'Riverfront, Kampot',
          pickupInstructions: 'Counter pickup',
          operatingHoursText: '7am - 7pm',
          latitude: 10.61,
          longitude: 104.18,
          sortOrder: 0,
          isDefault: true,
          isOpen: true
        }
      ]
    });
    vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-1',
        branchId: 'loc-1',
        subtotalCents: 450,
        totalItemsCount: 1,
        items: [
          {
            id: 'ci-1',
            productId: 'prod-1',
            productName: 'Iced Latte',
            basePriceCents: 450,
            quantity: 1,
            unitTotalCents: 450,
            lineTotalCents: 450,
            isValid: true,
            invalidReason: null,
            specialInstructions: null,
            options: []
          }
        ],
        pricingBreakdown: {
          itemsSubtotalCents: 450,
          menuDiscountCents: 0,
          manualDiscountCents: 0,
          serviceChargeCents: 0,
          exclusiveTaxCents: 0,
          inclusiveTaxCents: 0,
          tipCents: 0,
          totalCents: 450,
          appliedMenuDiscounts: []
        }
      }
    } as never);
    vi.spyOn(api.payments, 'providers').mockResolvedValue({
      stripeSandbox: true,
      cutluy: true,
      cod: false
    });
    const createOrderSpy = vi.spyOn(api.orders, 'create');
    const createCutluySessionSpy = vi
      .spyOn(api.checkout, 'createCutluySession')
      .mockResolvedValue({
        checkoutSessionId: '22222222-2222-4222-8222-222222222222',
        paymentId: '22222222-2222-4222-8222-222222222222',
        cutluyPaymentId: 'PUET_SESSION_1',
        status: 'created',
        amountCents: 450,
        currency: 'USD',
        checkoutUrl: 'https://cutluy.com/pay/PUET_SESSION_1',
        qrString:
          '00020101021229370016abaakhppxxx@abaa010900123456752045812530384054044.505802KH5913Kampot Coffee6010Phnom Penh6304AB12'
      });
    vi.spyOn(api.checkout, 'getSession').mockResolvedValue({
      session: {
        id: '22222222-2222-4222-8222-222222222222',
        provider: 'cutluy',
        status: 'created',
        amountCents: 450,
        currency: 'USD',
        checkoutUrl: 'https://cutluy.com/pay/PUET_SESSION_1',
        qrString:
          '00020101021229370016abaakhppxxx@abaa010900123456752045812530384054044.505802KH5913Kampot Coffee6010Phnom Penh6304AB12',
        lastErrorCode: null,
        lastErrorMessage: null,
        orderId: null
      },
      order: null
    });
    const cancelSessionSpy = vi
      .spyOn(api.checkout, 'cancelSession')
      .mockResolvedValue({ ok: true });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/checkout']}>
              <Routes>
                <Route path="/checkout" element={<CheckoutPage />} />
                <Route path="/cart" element={<div>Cart Route</div>} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    await expect(screen.findByLabelText(/Name for Pickup Counter/i)).resolves.toHaveValue('Dara Sok');
    const continueBtn = screen.getByRole('button', { name: /Continue to Payment/i });
    await waitFor(() => expect(continueBtn).toBeEnabled());
    await user.click(continueBtn);

    expect(await screen.findByText('Scan KHQR to Pay')).toBeInTheDocument();
    expect(createCutluySessionSpy).toHaveBeenCalledTimes(1);
    expect(createOrderSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel Payment' }));
    await waitFor(() => {
      expect(cancelSessionSpy).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222');
      expect(screen.getByText('Cart Route')).toBeInTheDocument();
    });
    expect(createOrderSpy).not.toHaveBeenCalled();
  });
});
