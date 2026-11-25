import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CartDto,
  CustomerLoyaltySummaryDto,
  CustomerPassPurchaseDto,
  LoyaltyProgramConfigDto,
  LoyaltyRedemptionPreviewDto,
  OrderDto,
  PassPlanDto,
  PickupLocationDto,
  StoreSettingsDto
} from '@coffee/shared';
import { ReceiptPrinter } from '../src/design-system/ReceiptPrinter.js';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { CheckoutPage } from '../src/features/checkout/CheckoutPage.js';
import { LoyaltyPage } from '../src/features/loyalty/LoyaltyPage.js';
import { OrderDetailPage } from '../src/features/orders/OrderDetailPage.js';
import { StaffLoyaltyPage } from '../src/features/staff/StaffLoyaltyPage.js';
import { StaffOrdersPage } from '../src/features/staff/StaffOrdersPage.js';
import { StaffPosPage } from '../src/features/staff/StaffPosPage.js';
import * as CustomerAuthContextModule from '../src/features/auth/CustomerAuthContext.js';
import * as PickupLocationContextModule from '../src/features/map/PickupLocationContext.js';
import { api } from '../src/lib/apiClient.js';
import { I18nProvider, useI18n } from '../src/lib/i18n.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const nowIso = new Date().toISOString();
const branchAId = '11111111-1111-4111-8111-111111111111';

const mockConfig: LoyaltyProgramConfigDto = {
  merchantId: 'merch-1',
  policyApprovalStatus: 'configured_staging_pending_approval',
  isEnabled: true,
  pointsPerDollar: 10,
  stampsPerEligibleDrink: 1,
  stampsForReward: 10,
  pointValueCents: 1,
  minRedeemPoints: 100,
  maxRedeemPctBps: 5000,
  pointsExpiryDays: 365,
  earnMilestone: 'verified_pickup',
  passFinalizeMilestone: 'preparing',
  noShowPolicy: 'forfeit',
  allowPassCarryover: false,
  maxCarryoverDrinks: 0,
  alreadyRedeemedPassRefundPolicy: 'block_pending_approval',
  eligibleCategorySlugs: ['espresso-classics', 'milk-signature'],
  eligibleBranchIds: [],
  stampRewardType: 'single_drink_pass',
  stampRewardLabel: 'Free Signature Drink Voucher (Staging Fixture)',
  stampRewardLabelKm: null,
  stampRewardCapCents: 450,
  stampRewardValidityDays: 30,
  stampRewardBonusPoints: 150,
  updatedByUserId: null,
  updatedAt: nowIso
};

const mockPlans: PassPlanDto[] = [
  {
    id: 'plan-10',
    merchantId: 'merch-1',
    code: 'kampot_10_drink_pass',
    name: 'Kampot 10-Drink Pass',
    nameKm: 'កញ្ចប់ Pass ភេសជ្ជៈ ១០ កែវ',
    description: '10 signature or espresso drinks within 30 days.',
    descriptionKm: 'ភេសជ្ជៈពិសេស ១០ កែវ ក្នុងរយៈពេល ៣០ ថ្ងៃ។',
    planType: 'drink_pass',
    priceCents: 1800,
    currency: 'USD',
    totalDrinks: 10,
    maxDrinksPerDay: 2,
    maxDrinksPerOrder: 2,
    validityDays: 30,
    coveredUnitCapCents: 450,
    eligibleCategorySlugs: ['milk-signature', 'espresso-classics'],
    eligibleProductIds: [],
    eligibleBranchIds: [branchAId],
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso
  }
];

const mockSummary: CustomerLoyaltySummaryDto = {
  customerId: 'cust-1',
  merchantId: 'merch-1',
  config: mockConfig,
  pointsBalance: 350,
  reservedPoints: 0,
  availablePoints: 350,
  lifetimePointsEarned: 600,
  stampsBalance: 4,
  lifetimeStampsEarned: 4,
  stampsUntilReward: 6,
  currentTier: {
    id: 'tier-roast',
    merchantId: 'merch-1',
    code: 'roast_member',
    name: 'Roast Member',
    nameKm: 'សមាជិក Roast',
    minLifetimePoints: 500,
    earnMultiplierBps: 12000,
    perksSummary: '1.2x points earn rate',
    perksSummaryKm: 'ទទួលពិន្ទុ ១.២ ដង',
    sortOrder: 1,
    isActive: true
  },
  nextTier: {
    id: 'tier-gold',
    merchantId: 'merch-1',
    code: 'kampot_gold',
    name: 'Kampot Gold',
    nameKm: 'សមាជិកមាស កំពត',
    minLifetimePoints: 2000,
    earnMultiplierBps: 15000,
    perksSummary: '1.5x points earn rate',
    perksSummaryKm: 'ទទួលពិន្ទុ ១.៥ ដង',
    sortOrder: 2,
    isActive: true
  },
  pointsToNextTier: 1400,
  pointsExpiresAt: new Date(Date.now() + 86400_000 * 300).toISOString(),
  tiers: [],
  passes: [
    {
      id: 'pass-1',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      planId: 'plan-10',
      purchaseId: 'pur-1',
      planName: 'Kampot 10-Drink Pass',
      status: 'active',
      totalDrinks: 10,
      reservedDrinks: 0,
      redeemedDrinks: 1,
      availableDrinks: 9,
      carryoverDrinks: 0,
      termsSnapshot: {
        planId: 'plan-10',
        code: 'kampot_10_drink_pass',
        name: 'Kampot 10-Drink Pass',
        nameKm: 'កញ្ចប់ Pass ភេសជ្ជៈ ១០ កែវ',
        planType: 'drink_pass',
        totalDrinks: 10,
        maxDrinksPerDay: 2,
        maxDrinksPerOrder: 2,
        validityDays: 30,
        coveredUnitCapCents: 450,
        eligibleCategorySlugs: ['milk-signature', 'espresso-classics'],
        eligibleProductIds: [],
        eligibleBranchIds: [branchAId],
        carryoverAppliedDrinks: 0
      },
      issuedAt: nowIso,
      expiresAt: new Date(Date.now() + 86400_000 * 29).toISOString(),
      updatedAt: nowIso
    }
  ],
  pendingPurchases: [],
  ledgerEntries: [
    {
      id: 'led-1',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      orderId: 'ord-1',
      paymentId: null,
      refundId: null,
      branchId: branchAId,
      actorUserId: null,
      entryType: 'earn_order',
      pointsDelta: 50,
      stampsDelta: 1,
      balanceAfterPoints: 350,
      balanceAfterStamps: 4,
      reason: 'Verified pickup earn for KC-1001',
      createdAt: nowIso
    }
  ],
  redemptions: []
};

function LocaleToggleHarness({ children }: { children: React.ReactNode }) {
  const { locale, toggleLocale } = useI18n();
  return (
    <div>
      <button type="button" onClick={toggleLocale}>
        Switch Locale ({locale})
      </button>
      {children}
    </div>
  );
}

function wrapUi(ui: React.ReactNode) {
  window.localStorage.setItem('kampot_saas_locale', 'en');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <I18nProvider>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter>{ui}</MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('Domain 5 Loyalty, Drink Passes & Memberships UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false
      })
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });


  it('renders LoyaltyPage in EN and KM, displays active passes & staging policy badge, and submits manual pass request', async () => {
    vi.spyOn(CustomerAuthContextModule, 'useCustomerAuth').mockReturnValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha Chan',
        email: 'sokha@example.com',
        emailVerified: true,
        image: null,
        phone: '+855 12 345 678',
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: true,
        authMethods: ['email', 'telegram'],
        telegramUsername: 'sokha',
        allowsWriteToPm: true
      },
      isLoading: false,
      authError: null,
      refreshCustomer: vi.fn(),
      continueAsGuest: vi.fn(),
      logout: vi.fn(),
      markWriteAccessGranted: vi.fn()
    } as unknown as ReturnType<typeof CustomerAuthContextModule.useCustomerAuth>);
    vi.spyOn(PickupLocationContextModule, 'useOptionalPickupLocation').mockReturnValue({
      locations: [],
      selectedLocation: {
        id: branchAId,
        merchantId: 'merch-1',
        slug: 'bkk1-flagship',
        name: 'BKK1 Flagship',
        district: 'Chamkar Mon',
        address: '#28 St 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30-20:00',
        latitude: 11.55,
        longitude: 104.92,
        isOpen: true,
        isDefault: true,
        sortOrder: 1
      } as PickupLocationDto,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn(),
      getDistanceKm: () => null,
      isLoading: false
    });
    vi.spyOn(api.loyalty, 'plans').mockResolvedValue({ config: mockConfig, plans: mockPlans });
    vi.spyOn(api.loyalty, 'me').mockResolvedValue(mockSummary);
    const reqSpy = vi.spyOn(api.loyalty, 'createPassPurchase').mockResolvedValue({
      purchase: {
        id: 'pur-2',
        merchantId: 'merch-1',
        customerId: 'cust-1',
        planId: 'plan-10',
        planName: 'Kampot 10-Drink Pass',
        branchId: branchAId,
        renewedFromPassId: null,
        paymentMethod: 'cutluy_khqr',
        paymentClassification: 'real_external',
        verificationStatus: 'unverified',
        providerEvidenceStatus: 'none',
        amountCents: 1800,
        currency: 'USD',
        externalReference: 'ABA-999',
        verifiedByUserId: null,
        verifiedAt: null,
        refundedByUserId: null,
        refundedAt: null,
        refundReason: null,
        grantedPassId: null,
        createdAt: nowIso,
        updatedAt: nowIso
      }
    });

    const user = userEvent.setup();
    render(
      wrapUi(
        <LocaleToggleHarness>
          <LoyaltyPage />
        </LocaleToggleHarness>
      )
    );

    expect(await screen.findByText(/350 pts/i)).toBeInTheDocument();
    expect(screen.getByText(/Sample staging loyalty rules/i)).toBeInTheDocument();
    expect(screen.getByText(/drinks available/i).textContent).toContain('9 / 10 drinks available');

    await user.click(screen.getByRole('button', { name: 'CutLuy KHQR' }));
    await user.type(screen.getByPlaceholderText(/Receipt \/ KHQR reference/i), 'ABA-999');
    await user.click(screen.getByRole('button', { name: /Request Pass Purchase/i }));
    await waitFor(() => expect(reqSpy).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: /Switch Locale/i }));
    expect(await screen.findByText(/ពិន្ទុរង្វាន់ កម្រិតសមាជិក/i)).toBeInTheDocument();
    expect(screen.getByText(/កញ្ចប់ Pass ភេសជ្ជៈ ១០ កែវ/i)).toBeInTheDocument();
  });

  it('shows pass coverage & modifier upgrade charge preview on CheckoutPage and confirms $0 pass-only order', async () => {
    vi.spyOn(CustomerAuthContextModule, 'useCustomerAuth').mockReturnValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sokha Chan',
        email: 'sokha@example.com',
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
      continueAsGuest: vi.fn(),
      logout: vi.fn(),
      markWriteAccessGranted: vi.fn()
    } as unknown as ReturnType<typeof CustomerAuthContextModule.useCustomerAuth>);
    vi.spyOn(PickupLocationContextModule, 'usePickupLocation').mockReturnValue({
      locations: [],
      selectedLocation: {
        id: branchAId,
        merchantId: 'merch-1',
        slug: 'bkk1-flagship',
        name: 'BKK1 Flagship',
        district: 'Chamkar Mon',
        address: '#28 St 306',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30-20:00',
        latitude: 11.55,
        longitude: 104.92,
        isOpen: true,
        isDefault: true,
        sortOrder: 1
      } as PickupLocationDto,
      selectLocation: vi.fn(),
      userCoords: null,
      setUserCoords: vi.fn(),
      locating: false,
      locationError: null,
      selectNearestBranch: vi.fn(),
      getDistanceKm: () => null,
      isLoading: false
    });

    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Coffee',
        pickupAddress: 'BKK1',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30-20:00',
        isOpen: true,
        currency: 'USD',
        checkoutCurrencies: ['USD', 'KHR'],
        exchangeRateKhrPerUsd: 4100,
        khrRoundingStep: 100
      } as StoreSettingsDto,
      locations: []
    });
    vi.spyOn(api.payments, 'providers').mockResolvedValue({
      stripeSandbox: true,
      cutluy: true
    });
    const cartData: CartDto = {
      id: 'cart-1',
      currency: 'USD',
      totalItemsCount: 1,
      subtotalCents: 450,
      items: [
        {
          id: 'ci-1',
          productId: 'prod-latte',
          productSlug: 'caffe-latte',
          productName: 'Caffe Latte',
          imagePath: null,
          basePriceCents: 350,
          unitTotalCents: 450,
          lineTotalCents: 450,
          quantity: 1,
          specialInstructions: null,
          isValid: true,
          unavailableReason: null,
          options: []
        }
      ],
      pricingBreakdown: {
        currency: 'USD',
        checkoutCurrency: 'USD',
        itemsSubtotalCents: 450,
        bundleSavingsCents: 0,
        manualDiscountCents: 0,
        adjustmentCode: null,
        serviceChargeCents: 0,
        serviceChargeLabel: 'Service Charge',
        exclusiveTaxCents: 0,
        inclusiveTaxCents: 0,
        tipCents: 0,
        totalCents: 450,
        checkoutTotalMinor: 450,
        exchangeRateKhrPerUsd: 4100,
        khrRoundingStep: 100
      } as CartDto['pricingBreakdown']
    };
    vi.spyOn(api.cart, 'get').mockResolvedValue({ cart: cartData });
    vi.spyOn(api.loyalty, 'me').mockResolvedValue(mockSummary);

    const previewResponse: LoyaltyRedemptionPreviewDto = {
      passId: 'pass-1',
      passName: 'Kampot 10-Drink Pass',
      passDrinksRequested: 1,
      passDrinksCovered: 1,
      eligibleItemCount: 1,
      passCoveredCents: 450,
      modifierAndSizeUpgradeCents: 0,
      redeemedPoints: 0,
      loyaltyDiscountCents: 0,
      originalTotalCents: 450,
      netTotalCents: 0,
      requiresRealPaymentVerification: false,
      passOnlyZeroSale: true,
      warnings: [],
      lineBreakdowns: []
    };
    vi.spyOn(api.loyalty, 'redemptionPreview').mockResolvedValue({ preview: previewResponse });
    const createOrderSpy = vi.spyOn(api.orders, 'create').mockResolvedValue({
      order: {
        id: 'ord-pass-zero',
        orderNumber: 'KC-8888',
        status: 'paid',
        totalCents: 0,
        passCoveredCents: 450,
        loyaltyDiscountCents: 0
      } as OrderDto
    });

    const user = userEvent.setup();
    render(wrapUi(<CheckoutPage />));

    const selectEl = await screen.findByLabelText(/Apply Drink Pass/i);
    await user.click(selectEl);
    await user.click(await screen.findByRole('option', { name: /Kampot 10-Drink Pass/i }));

    expect(await screen.findByText(/Pass coverage \(1 drink\(s\)\)/i)).toBeInTheDocument();
    expect(screen.getByText(/\$0\.00 pass-covered order/i)).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: /Confirm Pass Order/i });
    await user.click(confirmBtn);
    await waitFor(() =>
      expect(createOrderSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          passId: 'pass-1',
          expectedTotalCents: 0
        })
      )
    );
  });
});
