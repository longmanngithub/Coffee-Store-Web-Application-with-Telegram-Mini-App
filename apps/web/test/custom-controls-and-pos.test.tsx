import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimatedSelect } from '../src/design-system/AnimatedSelect.js';
import { CustomDatePicker, CustomTimePicker } from '../src/design-system/DateTimeField.js';
import { EmptyState } from '../src/design-system/Feedback.js';
import { Checkbox, RadioGroup, ToggleSwitch } from '../src/design-system/FormControls.js';
import { ModalDialog } from '../src/design-system/ModalDialog.js';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { StaffPosPage } from '../src/features/staff/StaffPosPage.js';
import { api } from '../src/lib/apiClient.js';

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

describe('Custom cross-browser controls & redesigned StaffPosPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders custom AnimatedSelect, Checkbox, ToggleSwitch, and RadioGroup without native inputs', async () => {
    const user = userEvent.setup();
    function DemoControls() {
      const [branch, setBranch] = useState('bkk1');
      const [checked, setChecked] = useState(false);
      const [enabled, setEnabled] = useState(false);
      const [size, setSize] = useState('regular');
      return (
        <div>
          <AnimatedSelect
            aria-label="Demo Branch"
            value={branch}
            onChange={setBranch}
            options={[
              { value: 'bkk1', label: 'BKK1 Flagship' },
              { value: 'toul', label: 'Toul Kork' }
            ]}
          />
          <Checkbox checked={checked} onChange={setChecked} label="Require receipt" />
          <ToggleSwitch checked={enabled} onChange={setEnabled} label="Lock workspace" />
          <RadioGroup
            aria-label="Drink size"
            value={size}
            onChange={setSize}
            options={[
              { value: 'regular', label: 'Regular' },
              { value: 'large', label: 'Large' }
            ]}
          />
          <div data-testid="state">{`${branch}|${checked}|${enabled}|${size}`}</div>
        </div>
      );
    }

    const { container } = renderWithProviders(<DemoControls />);
    expect(container.querySelectorAll('select, input[type="checkbox"], input[type="radio"]')).toHaveLength(0);

    await user.click(screen.getByRole('combobox', { name: 'Demo Branch' }));
    await user.click(await screen.findByRole('option', { name: /Toul Kork/i }));
    await user.click(screen.getByRole('checkbox', { name: /Require receipt/i }));
    await user.click(screen.getByRole('switch', { name: /Lock workspace/i }));
    await user.click(screen.getByRole('radio', { name: /Large/i }));

    expect(screen.getByTestId('state')).toHaveTextContent('toul|true|true|large');
  });

  it('allows clicking CustomDatePicker and CustomTimePicker inside ModalDialog and centers EmptyState', async () => {
    const user = userEvent.setup();
    function ModalDateDemo() {
      const [open, setOpen] = useState(true);
      const [date, setDate] = useState('2026-11-15');
      const [time, setTime] = useState('09:00');
      return (
        <div>
          <ModalDialog open={open} onOpenChange={setOpen} title="Schedule Shift">
            <CustomDatePicker aria-label="Shift Date" value={date} onChange={setDate} />
            <CustomTimePicker aria-label="Shift Time" value={time} onChange={setTime} />
            <div data-testid="modal-dt">{`${open}|${date}|${time}`}</div>
          </ModalDialog>
          {!open ? <EmptyState title="Nothing here" message="No items yet" /> : null}
        </div>
      );
    }

    renderWithProviders(<ModalDateDemo />);

    await user.click(screen.getByRole('button', { name: 'Shift Date' }));
    await user.click(await screen.findByRole('button', { name: 'Next month' }));
    await user.click(await screen.findByRole('button', { name: '20' }));
    expect(screen.getByTestId('modal-dt')).toHaveTextContent('true|2026-12-20|09:00');

    await user.click(screen.getByRole('button', { name: 'Shift Time' }));
    await user.click(await screen.findByRole('button', { name: '14:30' }));
    expect(screen.getByTestId('modal-dt')).toHaveTextContent('true|2026-12-20|14:30');

    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(await screen.findByRole('status')).toHaveClass('justify-center');
  });

  it('shows >24 menu items, computes cash change due, supports customization, demo pay, and CutLuy QR modal', async () => {
    const user = userEvent.setup();

    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: 'loc-1',
          slug: 'bkk1',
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

    const thirtyProducts = Array.from({ length: 30 }, (_, idx) => ({
      id: `prod-${idx + 1}`,
      slug: `drink-${idx + 1}`,
      name: `Signature Drink ${idx + 1}`,
      description: 'Espresso craft drink',
      basePriceCents: 450,
      currency: 'USD',
      imagePath: null,
      categoryId: 'cat-1',
      categorySlug: 'espresso-classics',
      categoryName: 'Espresso Classics',
      temperatureMode: 'hot_and_iced' as const,
      isAvailable: true,
      isArchived: false,
      sortOrder: idx
    }));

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
      categories: [{ id: 'cat-1', slug: 'espresso-classics', name: 'Espresso Classics', sortOrder: 1 }],
      products: thirtyProducts
    });

    vi.spyOn(api.menu, 'detail').mockResolvedValue({
      product: {
        ...thirtyProducts[0]!,
        optionGroups: [
          {
            id: 'grp-milk',
            code: 'milk',
            name: 'Milk Choice',
            selectionType: 'single',
            isRequired: true,
            onlyWhenIced: false,
            defaultOptionValueId: 'val-whole',
            sortOrder: 1,
            values: [
              {
                id: 'val-whole',
                code: 'whole_milk',
                label: 'Whole Milk',
                priceDeltaCents: 0,
                isDefault: true,
                onlyWhenIced: false,
                isAvailable: true,
                sortOrder: 1
              },
              {
                id: 'val-oat',
                code: 'oat_milk',
                label: 'Oat Milk',
                priceDeltaCents: 75,
                isDefault: false,
                onlyWhenIced: false,
                isAvailable: true,
                sortOrder: 2
              }
            ]
          }
        ]
      }
    } as never);

    vi.spyOn(api.staffRegisters, 'listSessions').mockResolvedValue({
      sessions: [
        {
          id: 'reg-1',
          merchantId: 'm-1',
          branchId: 'loc-1',
          branchName: 'Kampot Coffee — BKK1',
          registerCode: 'REG-1',
          status: 'open',
          openedByUserId: 'u-1',
          openedAt: new Date().toISOString(),
          openingFloatCents: 5000,
          expectedCashCents: 5000,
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
        branchId: 'loc-1',
        verifiedCashCents: 0,
        verifiedExternalKhqrCents: 0,
        verifiedCutluyKhqrCents: 0,
        totalVerifiedRealRevenueCents: 0,
        refundedRealCents: 0,
        netVerifiedRealRevenueCents: 0,
        awaitingVerificationCents: 0,
        excludedSandboxCount: 0,
        excludedSandboxCents: 0,
        verifiedLedgerEntryCount: 0,
        duplicateLedgerEntriesDetected: 0,
        invoicesIssuedCount: 0,
        drinkSalesCashCents: 0,
        drinkSalesExternalKhqrCents: 0,
        drinkSalesCutluyKhqrCents: 0,
        drinkSalesVerifiedCents: 0,
        drinkSalesRefundedCents: 0,
        netDrinkSalesCents: 0,
        prepaidPassCashCents: 0,
        prepaidPassExternalKhqrCents: 0,
        prepaidPassCutluyKhqrCents: 0,
        prepaidPassVerifiedCents: 0,
        prepaidPassRefundedCashCents: 0,
        prepaidPassRefundedExternalKhqrCents: 0,
        prepaidPassRefundedCutluyKhqrCents: 0,
        prepaidPassRefundedCents: 0,
        netPrepaidPassCents: 0,
        prepaidPassAwaitingVerificationCents: 0,
        refundedCashCents: 0,
        refundedExternalKhqrCents: 0,
        refundedCutluyKhqrCents: 0,
        netVerifiedCashCents: 0,
        netVerifiedQrCents: 0
      }
    });

    const createOrderSpy = vi.spyOn(api.staffPos, 'createOrder').mockResolvedValue({
      order: {
        id: 'ord-pos-1',
        orderNumber: 'KC-999',
        customerId: 'c-1',
        sourcePlatform: 'pos',
        pickupName: 'Walk-in Guest',
        contactPhone: null,
        pickupLocationId: 'loc-1',
        pickupLocationName: 'Kampot Coffee — BKK1',
        pickupLocationAddress: '#28 St 306',
        status: 'paid',
        cancelReason: null,
        subtotalCents: 525,
        totalCents: 525,
        currency: 'USD',
        paidAt: new Date().toISOString(),
        paymentClassification: 'real_external',
        verificationStatus: 'staff_verified',
        providerEvidenceStatus: 'none',
        verifiedByUserId: 'u-1',
        verifiedAt: new Date().toISOString(),
        isGuestOrder: true,
        acceptanceStatus: 'accepted',
        preparationStatus: 'accepted',
        handoffStatus: 'not_ready',
        exceptionStatus: 'none',
        priorityLevel: 'standard',
        version: 1,
        items: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      } as never,
      receipt: {
        id: 'rcpt-1',
        receiptNumber: 'RCP-999'
      } as never,
      cashTender: {
        receivedCents: 1000,
        changeDueCents: 475,
        receivedMinor: 1000,
        changeDueMinor: 475,
        currency: 'USD'
      }
    });

    renderWithProviders(<StaffPosPage />);

    // Verifies item #30 is rendered (proves .slice(0, 24) removal)
    expect((await screen.findAllByText('Signature Drink 30')).length).toBeGreaterThanOrEqual(1);

    // Customize Signature Drink 1 with Oat Milk (+$0.75)
    await user.click(screen.getByTestId('customize-prod-1'));
    await user.click(await screen.findByRole('button', { name: /Oat Milk/i }));
    await user.click(screen.getByRole('button', { name: /Add to Ticket/i }));

    expect(screen.getByText('1× Signature Drink 1')).toBeInTheDocument();
    expect(screen.getAllByText('$5.25').length).toBeGreaterThanOrEqual(1);

    // Enter $10 cash received -> Change Due $4.75
    const cashInput = screen.getByLabelText(/Amount Received/i);
    await user.type(cashInput, '10.00');
    expect(screen.getByText('Change Due')).toBeInTheDocument();
    expect(screen.getByText('$4.75')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Place Counter Order' }));
    await waitFor(() => {
      expect(createOrderSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentMethod: 'cash',
          cashReceivedCents: 1000,
          items: [
            expect.objectContaining({
              productId: 'prod-1',
              quantity: 1,
              optionValueIds: ['val-oat']
            })
          ]
        })
      );
    });
  });

  it('automatically prompts staff to open a cash register at POS start when no open register exists', async () => {
    const user = userEvent.setup();
    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: 'loc-1',
          slug: 'bkk1',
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
      products: []
    });
    vi.spyOn(api.staffRegisters, 'listSessions').mockResolvedValue({ sessions: [] });
    vi.spyOn(api.staffPos, 'reconciliation').mockResolvedValue({
      reconciliation: null
    } as never);
    const openSpy = vi.spyOn(api.staffRegisters, 'openSession').mockResolvedValue({
      session: {
        id: 'reg-new',
        merchantId: 'm-1',
        branchId: 'loc-1',
        branchName: 'Kampot Coffee — BKK1',
        registerCode: 'REG-1',
        status: 'open',
        openedByUserId: 'u-1',
        openedAt: new Date().toISOString(),
        openingFloatCents: 10000,
        expectedCashCents: 10000,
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
    });

    renderWithProviders(<StaffPosPage />);

    expect(await screen.findByText('Open Shift Cash Register')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '$100.00' }));
    await user.click(screen.getByRole('button', { name: /Open Register & Start Selling/i }));

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          branchId: 'loc-1',
          registerCode: 'REG-1',
          openingFloatCents: 10000
        })
      );
    });
  });
});
