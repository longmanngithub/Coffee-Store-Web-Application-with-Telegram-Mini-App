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
        paymentMethod: 'external_khqr',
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

    await user.click(screen.getByRole('button', { name: 'External KHQR' }));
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
    await user.selectOptions(selectEl, 'pass-1');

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

  it('lets staff review rules, plans, and verify unverified pass purchases on StaffLoyaltyPage', async () => {
    const pendingPurchase: CustomerPassPurchaseDto = {
      id: 'pur-pending-1',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      customerName: 'Sokha Chan',
      planId: 'plan-10',
      planName: 'Kampot 10-Drink Pass',
      branchId: branchAId,
      branchName: 'BKK1 Flagship',
      renewedFromPassId: null,
      paymentMethod: 'cash',
      paymentClassification: 'real_external',
      verificationStatus: 'unverified',
      providerEvidenceStatus: 'none',
      amountCents: 1800,
      currency: 'USD',
      externalReference: null,
      verifiedByUserId: null,
      verifiedAt: null,
      refundedByUserId: null,
      refundedAt: null,
      refundReason: null,
      grantedPassId: null,
      settlementKey: 'cash:verify:pur-pending-1',
      termsSnapshot: {
        planId: 'plan-10',
        code: 'kampot_10_drink_pass',
        name: 'Kampot 10-Drink Pass',
        nameKm: null,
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
        capturedAt: nowIso
      },
      createdAt: nowIso,
      updatedAt: nowIso
    };
    vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: [] });
    vi.spyOn(api.staffLoyalty, 'getConfig').mockResolvedValue({ config: mockConfig });
    vi.spyOn(api.staffLoyalty, 'listTiers').mockResolvedValue({ tiers: [] });
    vi.spyOn(api.staffLoyalty, 'listPlans').mockResolvedValue({ plans: mockPlans });
    vi.spyOn(api.staffLoyalty, 'listPassPurchases').mockResolvedValue({ purchases: [pendingPurchase] });
    vi.spyOn(api.staffLoyalty, 'history').mockResolvedValue({ ledgerEntries: [], redemptions: [] });
    const verifySpy = vi.spyOn(api.staffLoyalty, 'verifyPassPurchase').mockResolvedValue({
      purchase: { ...pendingPurchase, verificationStatus: 'staff_verified', grantedPassId: 'pass-new' },
      pass: mockSummary.passes[0]!,
      idempotentReplay: false
    });

    const user = userEvent.setup();
    render(wrapUi(<StaffLoyaltyPage />));

    expect(await screen.findByText(/configured_staging_pending_approval/i)).toBeInTheDocument();
    expect(screen.getByText(/Kampot 10-Drink Pass · Sokha Chan/i)).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/Counter cash receipt/i), 'CASH-UI-1');
    await user.click(screen.getByRole('button', { name: /Verify Payment & Grant Pass/i }));
    await waitFor(() =>
      expect(verifySpy).toHaveBeenCalledWith(
        'pur-pending-1',
        expect.objectContaining({ externalReference: 'CASH-UI-1' })
      )
    );

    await user.click(screen.getByRole('button', { name: 'Pass Plans' }));
    expect(await screen.findByText('kampot_10_drink_pass · $18.00 · 10 drinks · 30d · cap $4.50')).toBeInTheDocument();
  });

  it('supports stamp reward claiming, liveGateBlocked banner on LoyaltyPage, and legacy terms reconfirmation on StaffLoyaltyPage', async () => {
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

    vi.spyOn(api.loyalty, 'plans').mockResolvedValue({
      config: mockConfig,
      plans: [],
      liveGateBlocked: false
    });
    vi.spyOn(api.loyalty, 'me').mockResolvedValue({
      ...mockSummary,
      stampsBalance: 10,
      stampsUntilReward: 0,
      stampRewardOffer: {
        isAvailable: true,
        stampsRequired: 10,
        rewardType: 'single_drink_pass',
        label: 'Free Signature Drink Voucher (Staging Fixture)',
        labelKm: null,
        capCents: 450,
        validityDays: 30,
        bonusPoints: 150,
        isStagingFixture: true
      }
    });
    const claimSpy = vi.spyOn(api.loyalty, 'claimStampReward').mockResolvedValue({
      entry: mockSummary.ledgerEntries[0]!,
      grantedPass: mockSummary.passes[0]!,
      pointsAwarded: 0,
      idempotentReplay: false
    });

    const user = userEvent.setup();
    render(wrapUi(<LoyaltyPage />));

    const claimBtn = await screen.findByRole('button', { name: /Claim Stamp Reward/i });
    await user.click(claimBtn);
    await waitFor(() => expect(claimSpy).toHaveBeenCalledTimes(1));

    // Legacy null-snapshot verification requires confirmLegacyPlanTerms
    const legacyPurchase: CustomerPassPurchaseDto = {
      id: 'pur-legacy-1',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      customerName: 'Legacy User',
      planId: 'plan-10',
      planName: 'Kampot 10-Drink Pass',
      branchId: branchAId,
      branchName: 'BKK1 Flagship',
      renewedFromPassId: null,
      paymentMethod: 'cash',
      paymentClassification: 'real_external',
      verificationStatus: 'unverified',
      providerEvidenceStatus: 'none',
      amountCents: 1800,
      currency: 'USD',
      externalReference: null,
      settlementKey: null,
      termsSnapshot: null,
      verifiedByUserId: null,
      verifiedAt: null,
      refundedByUserId: null,
      refundedAt: null,
      refundReason: null,
      grantedPassId: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: [] });
    vi.spyOn(api.staffLoyalty, 'getConfig').mockResolvedValue({ config: mockConfig });
    vi.spyOn(api.staffLoyalty, 'listTiers').mockResolvedValue({ tiers: [] });
    vi.spyOn(api.staffLoyalty, 'listPlans').mockResolvedValue({ plans: mockPlans });
    vi.spyOn(api.staffLoyalty, 'listPassPurchases').mockResolvedValue({ purchases: [legacyPurchase] });
    vi.spyOn(api.staffLoyalty, 'history').mockResolvedValue({ ledgerEntries: [], redemptions: [] });
    const legacyVerifySpy = vi.spyOn(api.staffLoyalty, 'verifyPassPurchase').mockResolvedValue({
      purchase: { ...legacyPurchase, verificationStatus: 'staff_verified', grantedPassId: 'pass-new' },
      pass: mockSummary.passes[0]!,
      idempotentReplay: false
    });

    render(wrapUi(<StaffLoyaltyPage />));
    const receiptInput = await screen.findByPlaceholderText(/Counter cash receipt/i);
    await user.type(receiptInput, 'CASH-LEGACY-1');
    const confirmLegacyBtn = await screen.findByRole('button', {
      name: /Confirm Legacy Terms & Grant Pass/i
    });
    await user.click(confirmLegacyBtn);
    await waitFor(() =>
      expect(legacyVerifySpy).toHaveBeenCalledWith(
        'pur-legacy-1',
        expect.objectContaining({ externalReference: 'CASH-LEGACY-1', confirmLegacyPlanTerms: true })
      )
    );
  });

  it('supports branchless pass assignment and flags ambiguous legacy settlement records in StaffLoyaltyPage', async () => {
    const branchA = {
      id: branchAId,
      slug: 'bkk1-flagship',
      name: 'BKK1 Flagship',
      district: 'BKK1',
      address: '#28 St 306',
      pickupInstructions: 'Counter',
      operatingHoursText: '06:30 - 20:00',
      latitude: 11.55,
      longitude: 104.92,
      isOpen: true,
      isDefault: true,
      sortOrder: 0
    };
    const branchB = {
      ...branchA,
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'toul-kork-tk',
      name: 'Toul Kork TK',
      isDefault: false,
      sortOrder: 1
    };

    const branchlessPurchase: CustomerPassPurchaseDto = {
      id: 'pur-branchless-1',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      customerName: 'Dara Unassigned',
      planId: 'plan-10',
      planName: 'Kampot 10-Drink Pass',
      branchId: null,
      branchName: null,
      renewedFromPassId: null,
      paymentMethod: 'external_khqr',
      paymentClassification: 'real_external',
      verificationStatus: 'unverified',
      providerEvidenceStatus: 'none',
      amountCents: 1800,
      currency: 'USD',
      externalReference: 'KHQR-BL-1',
      settlementKey: null,
      settlementReviewStatus: 'ok',
      settlementReviewReason: null,
      termsSnapshot: mockPlans[0]
        ? {
            planId: 'plan-10',
            code: 'kampot_10_drink_pass',
            name: 'Kampot 10-Drink Pass',
            nameKm: null,
            planType: 'drink_pass',
            priceCents: 1800,
            currency: 'USD',
            totalDrinks: 10,
            maxDrinksPerDay: 2,
            maxDrinksPerOrder: 2,
            validityDays: 30,
            coveredUnitCapCents: 450,
            eligibleCategorySlugs: ['milk-signature'],
            eligibleProductIds: [],
            eligibleBranchIds: [branchAId],
            capturedAt: nowIso
          }
        : null,
      verifiedByUserId: null,
      verifiedAt: null,
      refundedByUserId: null,
      refundedAt: null,
      refundReason: null,
      grantedPassId: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const ambiguousLegacy: CustomerPassPurchaseDto = {
      ...branchlessPurchase,
      id: 'pur-ambig-1',
      customerName: 'Legacy Cash Customer',
      branchId: branchAId,
      branchName: 'BKK1 Flagship',
      paymentMethod: 'cash',
      verificationStatus: 'staff_verified',
      externalReference: null,
      settlementKey: 'cash:verify:pur-ambig-1',
      settlementReviewStatus: 'ambiguous_legacy_review_required',
      settlementReviewReason: 'Legacy cash pass purchase used synthetic key without receipt; manual finance review required.',
      refundReviewStatus: 'ambiguous_legacy_review_required',
      refundReviewReason: 'Duplicate historical external refund transaction reference across multiple pass purchases.',
      grantedPassId: 'pass-legacy-1',
      verifiedAt: nowIso
    };

    vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: [branchA, branchB] });
    vi.spyOn(api.staffLoyalty, 'getConfig').mockResolvedValue({ config: mockConfig });
    vi.spyOn(api.staffLoyalty, 'listTiers').mockResolvedValue({ tiers: [] });
    vi.spyOn(api.staffLoyalty, 'listPlans').mockResolvedValue({ plans: mockPlans });
    vi.spyOn(api.staffLoyalty, 'listPassPurchases').mockResolvedValue({
      purchases: [branchlessPurchase, ambiguousLegacy]
    });
    vi.spyOn(api.staffLoyalty, 'history').mockResolvedValue({ ledgerEntries: [], redemptions: [] });
    const assignSpy = vi.spyOn(api.staffLoyalty, 'assignPassPurchaseBranch').mockResolvedValue({
      purchase: { ...branchlessPurchase, branchId: branchB.id, branchName: branchB.name }
    });

    const user = userEvent.setup();
    render(wrapUi(<StaffLoyaltyPage />));

    expect(
      await screen.findByText(/Legacy settlement review required: Legacy cash pass purchase used synthetic key/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Legacy refund review required: Duplicate historical external refund transaction reference/i)
    ).toBeInTheDocument();

    const selectEl = screen.getByLabelText(`Assign branch for ${branchlessPurchase.id}`);
    await user.selectOptions(selectEl, branchB.id);
    await user.click(screen.getByRole('button', { name: 'Assign Branch' }));
    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith('pur-branchless-1', { branchId: branchB.id })
    );
  });

  it('displays coherent $0.00 / 0 ៛ zero-balance labels, net math, KHR checkout estimates, and separated pass vs drink reconciliation across receipt & ops views', async () => {
    const baseItem = {
      id: 'oi-1',
      productId: 'prod-latte',
      productSlug: 'caffe-latte',
      productName: 'Caffe Latte',
      unitPriceCents: 450,
      quantity: 1,
      lineTotalCents: 450,
      specialInstructions: null,
      options: []
    };

    const zeroPassKhrOrder = {
      id: 'ord-zero-khr',
      orderNumber: 'KC-9001',
      customerId: 'cust-1',
      pickupLocationId: branchAId,
      pickupName: 'Sophea',
      contactPhone: '+855 12 345 678',
      pickupLocationName: 'BKK1 Flagship',
      pickupLocationAddress: '#28 St 306',
      status: 'paid',
      sourcePlatform: 'web',
      subtotalCents: 450,
      discountCents: 0,
      serviceChargeCents: 0,
      exclusiveTaxCents: 0,
      inclusiveTaxCents: 0,
      tipCents: 0,
      passCoveredCents: 450,
      loyaltyDiscountCents: 0,
      totalCents: 0,
      currency: 'USD',
      checkoutCurrency: 'KHR',
      checkoutTotalMinor: 0,
      exchangeRateKhrPerUsd: 4100,
      paymentClassification: 'real_external',
      verificationStatus: 'staff_verified',
      providerEvidenceStatus: 'none',
      latestPayment: null,
      pricingBreakdown: {
        currency: 'USD',
        checkoutCurrency: 'KHR',
        itemsSubtotalCents: 450,
        bundleSavingsCents: 0,
        manualDiscountCents: 0,
        adjustmentCode: null,
        netItemsCents: 450,
        serviceChargeBps: 0,
        serviceChargeLabel: 'Service',
        serviceChargeCents: 0,
        exclusiveTaxCents: 0,
        inclusiveTaxCents: 0,
        taxLines: [],
        tipCents: 0,
        grossTotalCents: 450,
        passCoveredCents: 450,
        passDrinksCovered: 1,
        passName: 'Kampot 10-Drink Pass',
        upgradeChargeCents: 0,
        loyaltyDiscountCents: 0,
        redeemedPoints: 0,
        totalCents: 0,
        exchangeRateKhrPerUsd: 4100,
        khrRoundingStep: 100,
        checkoutTotalMinor: 0
      },
      items: [baseItem],
      statusHistory: [],
      createdAt: nowIso,
      updatedAt: nowIso
    } as unknown as OrderDto;

    const zeroPointsKhrOrder = {
      ...zeroPassKhrOrder,
      id: 'ord-zero-pts',
      orderNumber: 'KC-9002',
      passCoveredCents: 0,
      loyaltyDiscountCents: 450,
      pricingBreakdown: {
        ...zeroPassKhrOrder.pricingBreakdown!,
        passCoveredCents: 0,
        passDrinksCovered: 0,
        passName: null,
        loyaltyDiscountCents: 450,
        redeemedPoints: 450
      }
    } as unknown as OrderDto;

    const paidUpgradeKhrOrder = {
      ...zeroPassKhrOrder,
      id: 'ord-upg-khr',
      orderNumber: 'KC-9003',
      subtotalCents: 650,
      passCoveredCents: 450,
      totalCents: 200,
      checkoutTotalMinor: 8200,
      latestPayment: {
        id: 'pay-upg',
        provider: 'cash',
        stripePaymentIntentId: null,
        cutluyPaymentId: null,
        checkoutUrl: null,
        qrString: null,
        status: 'succeeded',
        amountCents: 200,
        currency: 'USD',
        lastErrorCode: null,
        lastErrorMessage: null,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      pricingBreakdown: {
        ...zeroPassKhrOrder.pricingBreakdown!,
        itemsSubtotalCents: 650,
        netItemsCents: 650,
        grossTotalCents: 650,
        passCoveredCents: 450,
        upgradeChargeCents: 200,
        totalCents: 200,
        checkoutTotalMinor: 8200
      }
    } as unknown as OrderDto;

    const legacyPre0016Order = {
      id: 'ord-legacy-fallback',
      orderNumber: 'KC-7001',
      customerId: 'cust-1',
      pickupName: 'Legacy User',
      status: 'completed',
      sourcePlatform: 'web',
      subtotalCents: 450,
      discountCents: 0,
      passCoveredCents: 0,
      loyaltyDiscountCents: 0,
      totalCents: 300,
      currency: 'USD',
      checkoutCurrency: 'USD',
      checkoutTotalMinor: 300,
      paymentClassification: 'real_external',
      verificationStatus: 'staff_verified',
      latestPayment: {
        id: 'pay-leg',
        provider: 'cash',
        stripePaymentIntentId: null,
        cutluyPaymentId: null,
        checkoutUrl: null,
        qrString: null,
        status: 'succeeded',
        amountCents: 300,
        currency: 'USD',
        lastErrorCode: null,
        lastErrorMessage: null,
        createdAt: nowIso,
        updatedAt: nowIso
      },
      items: [baseItem],
      statusHistory: [],
      createdAt: nowIso,
      updatedAt: nowIso
    } as unknown as OrderDto;

    // 1) ReceiptPrinter across zero-balance pass, zero-balance points, paid upgrade KHR, and legacy fallback
    const { rerender, unmount } = render(
      <MemoryRouter>
        <ReceiptPrinter order={zeroPassKhrOrder} />
      </MemoryRouter>
    );
    expect(screen.getByText('Prepaid Drink Pass · $0.00 Due')).toBeInTheDocument();
    expect(screen.getAllByText(/\$0\.00/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/0 ៛/).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Cash · Staff Verified/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/KHQR · Staff Verified/i)).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ReceiptPrinter order={zeroPointsKhrOrder} />
      </MemoryRouter>
    );
    expect(screen.getByText('Loyalty Points · $0.00 Due')).toBeInTheDocument();
    expect(screen.getAllByText(/0 ៛/).length).toBeGreaterThanOrEqual(1);

    rerender(
      <MemoryRouter>
        <ReceiptPrinter order={paidUpgradeKhrOrder} />
      </MemoryRouter>
    );
    expect(screen.getByText('Cash · Staff Verified')).toBeInTheDocument();
    expect(screen.getByText(/8,200 ៛/)).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ReceiptPrinter order={legacyPre0016Order} />
      </MemoryRouter>
    );
    expect(screen.getByText('$3.00')).toBeInTheDocument();
    unmount();

    // 2) OrderDetailPage for $0.00 pass order in KHR
    vi.spyOn(CustomerAuthContextModule, 'useCustomerAuth').mockReturnValue({
      customer: {
        id: 'cust-1',
        displayName: 'Sophea',
        email: 'sophea@example.com',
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
    vi.spyOn(PickupLocationContextModule, 'usePickupLocation').mockReturnValue({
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
    vi.spyOn(api.orders, 'get').mockResolvedValue({ order: zeroPassKhrOrder });

    const qcDetail = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const detailRender = render(
      <QueryClientProvider client={qcDetail}>
        <I18nProvider>
          <PlatformProvider overrideAdapter={createWebAdapter()}>
            <ToastProvider>
              <MemoryRouter initialEntries={['/orders/ord-zero-khr']}>
                <Routes>
                  <Route path="/orders/:orderId" element={<OrderDetailPage />} />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </PlatformProvider>
        </I18nProvider>
      </QueryClientProvider>
    );
    expect(await screen.findByText('Covered by Prepaid Drink Pass · $0.00 Due')).toBeInTheDocument();
    expect(screen.getAllByText(/0 ៛/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('-$4.50')).toBeInTheDocument();
    detailRender.unmount();

    // 3) StaffOrdersPage badge & Receipt modal for zero-balance pass order
    vi.spyOn(api.staffOrders, 'list').mockResolvedValue({ orders: [zeroPassKhrOrder] });
    const user = userEvent.setup();
    const staffOrdRender = render(wrapUi(<StaffOrdersPage />));
    expect(await screen.findByText('Prepaid Pass · $0.00 Due')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Receipt/i }));
    expect(await screen.findByText('Prepaid Drink Pass · $0.00 Due')).toBeInTheDocument();
    staffOrdRender.unmount();

    // 4) CheckoutPage in KHR updates estimated KHR total to 0 ៛ when pass covers 100%
    vi.spyOn(api.payments, 'providers').mockResolvedValue({ stripeSandbox: true, cutluy: true });
    vi.spyOn(api.cart, 'get').mockResolvedValue({
      cart: {
        id: 'cart-khr',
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
            basePriceCents: 450,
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
          netItemsCents: 450,
          serviceChargeBps: 0,
          serviceChargeLabel: 'Service',
          serviceChargeCents: 0,
          exclusiveTaxCents: 0,
          inclusiveTaxCents: 0,
          taxLines: [],
          tipCents: 0,
          totalCents: 450,
          checkoutTotalMinor: 450,
          exchangeRateKhrPerUsd: 4100,
          khrRoundingStep: 100
        }
      } as CartDto
    });
    vi.spyOn(api.loyalty, 'me').mockResolvedValue(mockSummary);
    vi.spyOn(api.loyalty, 'redemptionPreview').mockResolvedValue({
      preview: {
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
      }
    });
    const chkRender = render(wrapUi(<CheckoutPage />));
    await user.click(await screen.findByRole('button', { name: /KHR \(៛\)/i }));
    expect(await screen.findByText(/18,500 ៛/)).toBeInTheDocument();
    await user.selectOptions(await screen.findByLabelText(/Apply Drink Pass/i), 'pass-1');
    expect((await screen.findAllByText(/0 ៛/)).length).toBeGreaterThanOrEqual(1);
    chkRender.unmount();

    // 5) StaffPosPage separated Drink Sales vs Prepaid Pass Collections & Refunds
    vi.spyOn(api.locations, 'list').mockResolvedValue({
      locations: [
        {
          id: branchAId,
          slug: 'bkk1-flagship',
          name: 'BKK1 Flagship',
          district: 'BKK1',
          address: '#28 St 306',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30-20:00',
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
        tagline: 'Coffee',
        pickupAddress: 'BKK1',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30',
        isOpen: true,
        currency: 'USD',
        updatedAt: nowIso
      },
      locations: [],
      categories: [],
      products: []
    });
    vi.spyOn(api.staffRegisters, 'listSessions').mockResolvedValue({ sessions: [] });
    vi.spyOn(api.staffPos, 'reconciliation').mockResolvedValue({
      reconciliation: {
        branchId: branchAId,
        verifiedCashCents: 2600,
        verifiedExternalKhqrCents: 1800,
        verifiedCutluyKhqrCents: 0,
        totalVerifiedRealRevenueCents: 4400,
        refundedRealCents: 1800,
        netVerifiedRealRevenueCents: 2600,
        awaitingVerificationCents: 0,
        excludedSandboxCount: 1,
        excludedSandboxCents: 450,
        verifiedLedgerEntryCount: 3,
        duplicateLedgerEntriesDetected: 0,
        invoicesIssuedCount: 1,
        drinkSalesCashCents: 800,
        drinkSalesExternalKhqrCents: 0,
        drinkSalesCutluyKhqrCents: 0,
        drinkSalesVerifiedCents: 800,
        drinkSalesRefundedCents: 0,
        netDrinkSalesCents: 800,
        prepaidPassCashCents: 1800,
        prepaidPassExternalKhqrCents: 1800,
        prepaidPassCutluyKhqrCents: 0,
        prepaidPassVerifiedCents: 3600,
        prepaidPassRefundedCashCents: 1800,
        prepaidPassRefundedExternalKhqrCents: 0,
        prepaidPassRefundedCutluyKhqrCents: 0,
        prepaidPassRefundedCents: 1800,
        netPrepaidPassCents: 1800,
        prepaidPassAwaitingVerificationCents: 0,
        refundedCashCents: 1800,
        refundedExternalKhqrCents: 0,
        refundedCutluyKhqrCents: 0
      }
    });

    const posRender = render(wrapUi(<StaffPosPage />));
    await user.click(await screen.findByRole('tab', { name: /Registers & Reconciliation/i }));
    expect(await screen.findByText(/Prepaid Pass Collections & Refunds/i)).toBeInTheDocument();
    expect(screen.getByText(/Gross \$36\.00 · Refunded \$18\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/Drinks \$8\.00 · Passes \$18\.00/i)).toBeInTheDocument();
    posRender.unmount();
  });

  it('requires external refund confirmation & transaction ref in StaffLoyaltyPage before revoking verified external KHQR pass purchases', async () => {
    const verifiedExtPurchase: CustomerPassPurchaseDto = {
      id: 'pur-ext-ref-ui',
      merchantId: 'merch-1',
      customerId: 'cust-1',
      customerName: 'Nadia Lim',
      planId: 'plan-10',
      planName: 'Kampot 10-Drink Pass',
      branchId: branchAId,
      branchName: 'BKK1 Flagship',
      renewedFromPassId: null,
      paymentMethod: 'external_khqr',
      paymentClassification: 'real_external',
      verificationStatus: 'staff_verified',
      providerEvidenceStatus: 'none',
      amountCents: 1800,
      currency: 'USD',
      externalReference: 'KHQR-VER-101',
      settlementKey: 'settlement:external_khqr:KHQR-VER-101',
      settlementReviewStatus: 'ok',
      settlementReviewReason: null,
      termsSnapshot: null,
      verifiedByUserId: 'staff-1',
      verifiedAt: nowIso,
      refundedByUserId: null,
      refundedAt: null,
      refundReason: null,
      grantedPassId: 'pass-ext-1',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: [] });
    vi.spyOn(api.staffLoyalty, 'getConfig').mockResolvedValue({ config: mockConfig });
    vi.spyOn(api.staffLoyalty, 'listTiers').mockResolvedValue({ tiers: [] });
    vi.spyOn(api.staffLoyalty, 'listPlans').mockResolvedValue({ plans: mockPlans });
    vi.spyOn(api.staffLoyalty, 'listPassPurchases').mockResolvedValue({ purchases: [verifiedExtPurchase] });
    vi.spyOn(api.staffLoyalty, 'history').mockResolvedValue({ ledgerEntries: [], redemptions: [] });
    const refundSpy = vi.spyOn(api.staffLoyalty, 'refundPassPurchase').mockResolvedValue({
      purchase: {
        ...verifiedExtPurchase,
        verificationStatus: 'refunded',
        refundMethod: 'external_khqr',
        refundExternalReference: 'KHQR-REF-UI-1'
      },
      pass: { ...mockSummary.passes[0]!, id: 'pass-ext-1', status: 'revoked_refunded' },
      idempotentReplay: false
    });

    const user = userEvent.setup();
    render(wrapUi(<StaffLoyaltyPage />));

    const refundBtn = await screen.findByRole('button', { name: /Refund Pass Purchase/i });
    expect(refundBtn).toBeDisabled();

    // Entering reference alone still keeps button disabled until external completion is confirmed
    const refInput = screen.getByLabelText(`External refund reference for ${verifiedExtPurchase.id}`);
    await user.type(refInput, 'KHQR-REF-UI-1');
    expect(refundBtn).toBeDisabled();

    // Confirming external refund completion enables submission with transaction ref + confirmation flag + idempotencyKey
    const confirmCheckbox = screen.getByRole('checkbox', {
      name: /I confirm the external KHQR refund transfer is completed/i
    });
    await user.click(confirmCheckbox);
    expect(refundBtn).toBeEnabled();

    await user.click(refundBtn);
    await waitFor(() =>
      expect(refundSpy).toHaveBeenCalledWith(
        verifiedExtPurchase.id,
        expect.objectContaining({
          refundMethod: 'external_khqr',
          externalReference: 'KHQR-REF-UI-1',
          confirmExternalRefundCompleted: true,
          idempotencyKey: expect.any(String)
        })
      )
    );
  });
});
