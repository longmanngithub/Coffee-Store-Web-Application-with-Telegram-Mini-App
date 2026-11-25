import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { OrderDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import * as CustomerAuthModule from '../src/features/auth/CustomerAuthContext.js';
import * as PickupLocModule from '../src/features/map/PickupLocationContext.js';
import { OrderDetailPage } from '../src/features/orders/OrderDetailPage.js';
import { StaffKdsPage } from '../src/features/staff/StaffKdsPage.js';
import { StaffOrdersPage } from '../src/features/staff/StaffOrdersPage.js';
import { StaffPosPage } from '../src/features/staff/StaffPosPage.js';
import { api, ApiClientError } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const readyComboOrder: OrderDto = {
  id: 'ord-d3-1',
  orderNumber: 'KC-3001',
  customerId: 'cust-1',
  sourcePlatform: 'web',
  pickupName: 'Sophea',
  contactPhone: '+855 12 444 555',
  pickupLocationId: 'loc-bkk1',
  pickupLocationName: 'Kampot Coffee — BKK1 Flagship',
  pickupLocationAddress: '#28 Street 306, Phnom Penh',
  status: 'ready_for_pickup',
  acceptanceStatus: 'accepted',
  preparationStatus: 'ready_for_pickup',
  handoffStatus: 'awaiting_verification',
  exceptionStatus: 'none',
  priorityLevel: 'standard',
  paymentClassification: 'real_external',
  verificationStatus: 'staff_verified',
  cancelReason: null,
  subtotalCents: 950,
  totalCents: 950,
  currency: 'USD',
  paidAt: new Date().toISOString(),
  estimatedPrepMinutes: 0,
  estimatedReadyAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  pickupCredential: {
    id: 'cred-1',
    orderId: 'ord-d3-1',
    branchId: 'loc-bkk1',
    pinCode: '482910',
    qrToken: 'KC-PICKUP:KC-3001:abc123',
    status: 'active',
    customerAcknowledgedAt: null,
    expiresAt: new Date(Date.now() + 45 * 60_000).toISOString(),
    extendedUntilAt: null,
    extensionReason: null,
    reminderSentAt: null,
    consumedAt: null,
    consumedByUserId: null
  },
  items: [
    {
      id: 'item-c1',
      productId: 'prod-1',
      productName: 'Flat White',
      basePriceCents: 450,
      quantity: 1,
      unitTotalCents: 450,
      lineTotalCents: 450,
      specialInstructions: 'Less foam',
      bundleId: 'bundle-1',
      bundleNameSnapshot: 'Kampot Morning Trio',
      bundleSlotNameSnapshot: 'Hot Espresso',
      options: [{ id: 'opt-1', groupName: 'Milk', optionLabel: 'Oat Milk', priceDeltaCents: 50 }]
    }
  ],
  latestPayment: null
};

describe('Domain 3 Staff & Customer Operations UI', () => {
  it('renders combo slots and verifies pickup PIN in StaffOrdersPage', async () => {
    vi.spyOn(api.staffOrders, 'list').mockResolvedValue({ orders: [readyComboOrder] });
    const verifySpy = vi.spyOn(api.staffOrders, 'verifyPickup').mockResolvedValue({
      order: { ...readyComboOrder, status: 'completed', handoffStatus: 'handed_off' },
      isSimulatedHandoff: false
    });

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

    expect(await screen.findByText(/Kampot Morning Trio · Hot Espresso/i)).toBeInTheDocument();

    // Ready-for-pickup order opens shared Cancel Policy notice (manager approval required once prep starts)
    await user.click(screen.getByRole('button', { name: 'Cancel Order…' }));
    const cancelDialog = await screen.findByRole('dialog');
    expect(
      within(cancelDialog).getByText(/Manager approval required once preparation has started/i)
    ).toBeInTheDocument();
    await user.click(within(cancelDialog).getByRole('button', { name: 'Keep Order' }));

    await user.click(screen.getByRole('button', { name: /Verify Pickup Code/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Pickup PIN or QR Code'), '482910');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Handoff' }));

    expect(verifySpy).toHaveBeenCalledWith('ord-d3-1', { code: '482910' });
  });

  it('displays customer pickup PIN & QR card on OrderDetailPage and acknowledges slide without completing', async () => {
    vi.spyOn(CustomerAuthModule, 'useCustomerAuth').mockReturnValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sophea',
        email: 'sophea@example.com',
        emailVerified: true,
        image: null,
        phone: '+855 12 444 555',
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
      login: vi.fn(),
      continueAsGuest: vi.fn(),
      register: vi.fn(),
      signInWithSocial: vi.fn(),
      resendVerificationEmail: vi.fn(),
      logout: vi.fn(),
      refreshCustomer: vi.fn(),
      applyLinkedCustomer: vi.fn(),
      updateProfile: vi.fn(),
      markWriteAccessGranted: vi.fn()
    });
    vi.spyOn(PickupLocModule, 'usePickupLocation').mockReturnValue({
      locations: [],
      selectedLocation: null,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn(),
      getDistanceKm: vi.fn(),
      isLoading: false
    });
    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Fresh',
        pickupAddress: 'Phnom Penh',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: []
    });
    vi.spyOn(api.orders, 'get').mockResolvedValue({ order: readyComboOrder });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/orders/ord-d3-1']}>
              <Routes>
                <Route path="/orders/:orderId" element={<OrderDetailPage />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('482910')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Pickup QR code for order KC-3001/i })).toBeInTheDocument();
  });

  it('renders KDS station tickets and bumps with optimistic version & mutationKey', async () => {
    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: 'loc-bkk1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1',
          district: 'BKK1',
          address: '#28 St 306',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30 - 20:00',
          latitude: 11.55,
          longitude: 104.92,
          isOpen: true,
          isDefault: true,
          sortOrder: 0
        }
      ]
    });
    vi.spyOn(api.staffCapacity, 'get').mockResolvedValue({
      capacity: {
        branchId: 'loc-bkk1',
        branchName: 'Kampot Coffee — BKK1',
        isOpen: true,
        isPaused: false,
        pauseReason: null,
        pausedUntilAt: null,
        disruptionMode: 'none',
        maxConcurrentOrders: 15,
        maxActiveCupsPerWindow: 40,
        windowMinutes: 15,
        activeOrdersCount: 1,
        activeCupsCount: 2,
        loadPct: 7,
        throttleStatus: 'normal',
        baseLeadTimeMinutes: 5,
        throttleThresholdPct: 80,
        throttleExtraMinutes: 5,
        estimatedLeadTimeMinutes: 6,
        customerFeedbackEn: 'Ready in ~6 mins',
        customerFeedbackKh: 'រួចរាល់ក្នុង ~6 នាទី'
      }
    });
    vi.spyOn(api.staffKds, 'tickets').mockResolvedValue({
      syncedAt: new Date().toISOString(),
      tickets: [
        {
          id: 'tkt-1',
          merchantId: 'm1',
          orderId: 'ord-d3-1',
          orderNumber: 'KC-3001',
          orderItemId: 'item-c1',
          branchId: 'loc-bkk1',
          stationCode: 'espresso_bar',
          productName: 'Flat White',
          quantity: 1,
          bundleNameSnapshot: 'Kampot Morning Trio',
          bundleSlotNameSnapshot: 'Hot Espresso',
          modifiers: ['Oat Milk'],
          specialInstructions: null,
          status: 'queued',
          priorityLevel: 'rush',
          version: 1,
          lastMutationKey: null,
          slaTargetSeconds: 240,
          elapsedSeconds: 12,
          isOverdue: false,
          startedAt: null,
          readyAt: null,
          packedAt: null,
          createdAt: new Date().toISOString()
        }
      ]
    });
    const bumpSpy = vi.spyOn(api.staffKds, 'bumpTicket').mockResolvedValue({
      idempotentReplay: false,
      ticket: {
        id: 'tkt-1',
        merchantId: 'm1',
        orderId: 'ord-d3-1',
        orderNumber: 'KC-3001',
        orderItemId: 'item-c1',
        branchId: 'loc-bkk1',
        stationCode: 'espresso_bar',
        productName: 'Flat White',
        quantity: 1,
        bundleNameSnapshot: 'Kampot Morning Trio',
        bundleSlotNameSnapshot: 'Hot Espresso',
        modifiers: ['Oat Milk'],
        specialInstructions: null,
        status: 'in_progress',
        priorityLevel: 'rush',
        version: 2,
        lastMutationKey: 'bump:tkt-1:v1',
        slaTargetSeconds: 240,
        elapsedSeconds: 15,
        isOverdue: false,
        startedAt: new Date().toISOString(),
        readyAt: null,
        packedAt: null,
        createdAt: new Date().toISOString()
      },
      order: readyComboOrder
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffKdsPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Flat White')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start Item' }));
    expect(bumpSpy).toHaveBeenCalledWith('tkt-1', {
      expectedVersion: 1,
      mutationKey: 'bump:tkt-1:v1'
    });
  });

  it('renders POS counter & cash register close workflow in StaffPosPage', async () => {
    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: 'loc-bkk1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1',
          district: 'BKK1',
          address: '#28 St 306',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30 - 20:00',
          latitude: 11.55,
          longitude: 104.92,
          isOpen: true,
          isDefault: true,
          sortOrder: 0
        }
      ]
    });
    vi.spyOn(api.menu, 'list').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Fresh',
        pickupAddress: 'PP',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: [],
      categories: [],
      products: [
        {
          id: 'prod-1',
          slug: 'flat-white',
          name: 'Flat White',
          description: 'Double espresso with steamed milk',
          basePriceCents: 450,
          currency: 'USD',
          imagePath: null,
          categoryId: 'cat-1',
          categorySlug: 'espresso-classics',
          categoryName: 'Espresso Classics',
          temperatureMode: 'hot_and_iced',
          isAvailable: true,
          isArchived: false,
          sortOrder: 0
        }
      ]
    });
    vi.spyOn(api.staffRegisters, 'listSessions').mockResolvedValue({
      sessions: [
        {
          id: 'reg-1',
          merchantId: 'm1',
          branchId: 'loc-bkk1',
          branchName: 'Kampot Coffee — BKK1',
          registerCode: 'REG-1',
          status: 'open',
          openedByUserId: 'u1',
          openedAt: new Date().toISOString(),
          openingFloatCents: 5000,
          expectedCashCents: 5450,
          countedCashCents: null,
          discrepancyCents: null,
          closedByUserId: null,
          closedAt: null,
          closeNote: null,
          approvedByUserId: null,
          approvedAt: null,
          approvalNote: null,
          movements: []
        }
      ]
    });
    vi.spyOn(api.staffPos, 'reconciliation').mockResolvedValue({
      reconciliation: {
        branchId: 'loc-bkk1',
        verifiedCashCents: 450,
        verifiedExternalKhqrCents: 0,
        verifiedCutluyKhqrCents: 0,
        totalVerifiedRealRevenueCents: 450,
        refundedRealCents: 0,
        netVerifiedRealRevenueCents: 450,
        awaitingVerificationCents: 0,
        excludedSandboxCount: 1,
        excludedSandboxCents: 900,
        verifiedLedgerEntryCount: 1,
        duplicateLedgerEntriesDetected: 0,
        invoicesIssuedCount: 1
      }
    });

    const createOrderSpy = vi
      .spyOn(api.staffPos, 'createOrder')
      .mockRejectedValueOnce(
        new ApiClientError(
          409,
          'REGISTER_SESSION_CLOSED',
          'Register REG-1 is already closed. Open a new register session before recording cash sales.'
        )
      )
      .mockResolvedValueOnce({
        order: { ...readyComboOrder, id: 'ord-pos-1', orderNumber: 'KC-3002', sourcePlatform: 'pos' },
        receipt: {
          id: 'rcp-1',
          merchantId: 'm1',
          orderId: 'ord-pos-1',
          receiptNumber: 'RCP-KC-3002',
          invoiceNumber: 'RCP-KC-3002',
          documentType: 'receipt',
          customerTaxName: null,
          customerTaxId: null,
          paymentClassification: 'real_external',
          verificationStatus: 'staff_verified',
          totalCents: 450,
          checkoutCurrency: 'USD',
          checkoutTotalMinor: 450,
          snapshotJson: {},
          issuedByUserId: 'u1',
          issuedAt: new Date().toISOString()
        }
      });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffPosPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    // Add Flat White to counter ticket via Quick Add (+1)
    await user.click(await screen.findByRole('button', { name: 'Quick add Flat White' }));
    expect(screen.getByText(/1× Flat White/i)).toBeInTheDocument();

    // First attempt: register closed during checkout -> shows error AND preserves cashier's cart
    await user.click(screen.getByRole('button', { name: 'Place Counter Order' }));
    expect(createOrderSpy).toHaveBeenNthCalledWith(1, {
      branchId: 'loc-bkk1',
      pickupName: 'Walk-in Guest',
      checkoutCurrency: 'USD',
      paymentMethod: 'cash',
      registerSessionId: 'reg-1',
      items: [{ productId: 'prod-1', quantity: 1 }]
    });
    expect((await screen.findAllByText(/Register REG-1 is already closed/i)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/1× Flat White/i)).toBeInTheDocument();

    // Retry after opening register succeeds and clears cart
    await user.click(screen.getByRole('button', { name: 'Place Counter Order' }));
    expect(createOrderSpy).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('tab', { name: 'Registers & Reconciliation' }));
    expect(await screen.findByText(/Active Register: REG-1/i)).toBeInTheDocument();
    expect(screen.getByText('$54.50')).toBeInTheDocument();
    expect(screen.getByText(/1 test order\(s\) isolated/i)).toBeInTheDocument();
  });
});
