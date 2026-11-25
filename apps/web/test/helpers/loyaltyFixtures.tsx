import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import type {
  CustomerLoyaltySummaryDto,
  LoyaltyProgramConfigDto,
  PassPlanDto
} from '@coffee/shared';
import { ToastProvider } from '../../src/design-system/ToastContext.js';
import { I18nProvider, useI18n } from '../../src/lib/i18n.js';
import { PlatformProvider } from '../../src/platform/context.js';
import { createWebAdapter } from '../../src/platform/web.js';

export const loyaltyNowIso = new Date().toISOString();
export const loyaltyBranchAId = '11111111-1111-4111-8111-111111111111';

export const mockLoyaltyConfig: LoyaltyProgramConfigDto = {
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
  stampRewardLabelKh: null,
  stampRewardCapCents: 450,
  stampRewardValidityDays: 30,
  stampRewardBonusPoints: 150,
  updatedByUserId: null,
  updatedAt: loyaltyNowIso
};

export const mockPassPlans: PassPlanDto[] = [
  {
    id: 'plan-10',
    merchantId: 'merch-1',
    code: 'kampot_10_drink_pass',
    name: 'Kampot 10-Drink Pass',
    nameKh: 'កញ្ចប់ Pass ភេសជ្ជៈ ១០ កែវ',
    description: '10 signature or espresso drinks within 30 days.',
    descriptionKh: 'ភេសជ្ជៈពិសេស ១០ កែវ ក្នុងរយៈពេល ៣០ ថ្ងៃ។',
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
    eligibleBranchIds: [loyaltyBranchAId],
    isActive: true,
    createdAt: loyaltyNowIso,
    updatedAt: loyaltyNowIso
  }
];

export const mockLoyaltySummary: CustomerLoyaltySummaryDto = {
  customerId: 'cust-1',
  merchantId: 'merch-1',
  config: mockLoyaltyConfig,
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
    nameKh: 'សមាជិក Roast',
    minLifetimePoints: 500,
    earnMultiplierBps: 12000,
    perksSummary: '1.2x points earn rate',
    perksSummaryKh: 'ទទួលពិន្ទុ ១.២ ដង',
    sortOrder: 1,
    isActive: true
  },
  nextTier: {
    id: 'tier-gold',
    merchantId: 'merch-1',
    code: 'kampot_gold',
    name: 'Kampot Gold',
    nameKh: 'សមាជិកមាស កំពត',
    minLifetimePoints: 2000,
    earnMultiplierBps: 15000,
    perksSummary: '1.5x points earn rate',
    perksSummaryKh: 'ទទួលពិន្ទុ ១.៥ ដង',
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
        nameKh: 'កញ្ចប់ Pass ភេសជ្ជៈ ១០ កែវ',
        planType: 'drink_pass',
        totalDrinks: 10,
        maxDrinksPerDay: 2,
        maxDrinksPerOrder: 2,
        validityDays: 30,
        coveredUnitCapCents: 450,
        eligibleCategorySlugs: ['milk-signature', 'espresso-classics'],
        eligibleProductIds: [],
        eligibleBranchIds: [loyaltyBranchAId],
        carryoverAppliedDrinks: 0
      },
      issuedAt: loyaltyNowIso,
      expiresAt: new Date(Date.now() + 86400_000 * 29).toISOString(),
      updatedAt: loyaltyNowIso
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
      branchId: loyaltyBranchAId,
      actorUserId: null,
      entryType: 'earn_order',
      pointsDelta: 50,
      stampsDelta: 1,
      balanceAfterPoints: 350,
      balanceAfterStamps: 4,
      reason: 'Verified pickup earn for KC-1001',
      createdAt: loyaltyNowIso
    }
  ],
  redemptions: []
};

export function LocaleToggleHarness({ children }: { children: React.ReactNode }) {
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

export function wrapLoyaltyUi(ui: React.ReactNode) {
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

export function installMatchMediaMock() {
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
}

export function setupLoyaltyAfterEach() {
  vi.restoreAllMocks();
}
