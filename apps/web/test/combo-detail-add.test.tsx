import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductBundleDto, ProductDetailDto, ProductSummaryDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { ComboDetailPage } from '../src/features/menu/ComboDetailPage.js';
import { api } from '../src/lib/apiClient.js';
import { I18nProvider } from '../src/lib/i18n.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const matchaProduct: ProductSummaryDto = {
  id: 'prod-matcha',
  merchantId: 'merch-1',
  categoryId: 'cat-matcha',
  categorySlug: 'matcha',
  categoryName: 'Matcha & Tea',
  slug: 'uji-ceremonial-matcha-latte',
  name: 'Uji Ceremonial Matcha Latte',
  description: 'Whisked Uji matcha',
  imagePath: null,
  basePriceCents: 535,
  currency: 'USD',
  temperatureMode: 'iced_only',
  isAvailable: true,
  isArchived: false,
  sortOrder: 0
};

const pastryProduct: ProductSummaryDto = {
  id: 'prod-danish',
  merchantId: 'merch-1',
  categoryId: 'cat-pastry',
  categorySlug: 'bakery',
  categoryName: 'Bakery & Pastries',
  slug: 'whipped-sweet-cheese-danish',
  name: 'Whipped Sweet Cheese & Vanilla Danish',
  description: 'Flaky pastry',
  imagePath: null,
  basePriceCents: 395,
  currency: 'USD',
  temperatureMode: 'hot_only',
  isAvailable: true,
  isArchived: false,
  sortOrder: 1
};

const matchaDetail: ProductDetailDto = {
  ...matchaProduct,
  optionGroups: [
    {
      id: 'grp-size',
      code: 'size',
      name: 'Size',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      defaultOptionValueId: 'val-reg',
      sortOrder: 0,
      values: [
        {
          id: 'val-reg',
          optionGroupId: 'grp-size',
          code: 'regular',
          label: 'Regular',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 0,
          maxQuantity: 1
        },
        {
          id: 'val-lg',
          optionGroupId: 'grp-size',
          code: 'large',
          label: 'Large',
          priceDeltaCents: 50,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1,
          maxQuantity: 1
        }
      ]
    }
  ],
  recipeItems: []
};

const pastryDetail: ProductDetailDto = {
  ...pastryProduct,
  optionGroups: [],
  recipeItems: []
};

const fixedComboBundle: ProductBundleDto = {
  id: 'bundle-matcha',
  merchantId: 'merch-1',
  slug: 'matcha-bakehouse-break',
  name: 'Matcha & Bakehouse Break',
  description: 'Ceremonial matcha paired with an artisan pastry.',
  imagePath: null,
  bundleType: 'configurable',
  bundlePriceCents: 680,
  isActive: true,
  isAvailableNow: true,
  unavailableReason: null,
  availableFromTime: null,
  availableUntilTime: null,
  startsAt: null,
  endsAt: null,
  sortOrder: 0,
  slots: [
    {
      id: 'slot-drink',
      bundleId: 'bundle-matcha',
      slotCode: 'drink',
      slotName: 'Choose Matcha or Tea',
      minSelect: 1,
      maxSelect: 1,
      sortOrder: 0,
      items: [
        {
          id: 'slot-item-1',
          slotId: 'slot-drink',
          productId: matchaProduct.id,
          productSlug: matchaProduct.slug,
          productName: matchaProduct.name,
          imagePath: null,
          basePriceCents: matchaProduct.basePriceCents,
          isDefault: true,
          surchargeCents: 0,
          allowModifiers: false,
          defaultOptionValueIds: ['val-reg'],
          unlockedOptionGroupIds: [],
          isAvailable: true,
          availabilityReasonCode: null,
          unavailableReason: null,
          sortOrder: 0
        }
      ]
    },
    {
      id: 'slot-food',
      bundleId: 'bundle-matcha',
      slotCode: 'food',
      slotName: 'Choose Treat',
      minSelect: 1,
      maxSelect: 1,
      sortOrder: 1,
      items: [
        {
          id: 'slot-item-2',
          slotId: 'slot-food',
          productId: pastryProduct.id,
          productSlug: pastryProduct.slug,
          productName: pastryProduct.name,
          imagePath: null,
          basePriceCents: pastryProduct.basePriceCents,
          isDefault: true,
          surchargeCents: 0,
          allowModifiers: false,
          defaultOptionValueIds: [],
          unlockedOptionGroupIds: [],
          isAvailable: true,
          availabilityReasonCode: null,
          unavailableReason: null,
          sortOrder: 0
        }
      ]
    }
  ]
};

describe('ComboDetailPage add-to-bag', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it('omits optionValueIds for Fixed Barista Recipe slot items so allowModifiers=false combos add cleanly', async () => {
    const user = userEvent.setup();
    spies.push(
      vi.spyOn(api.bundles, 'list').mockResolvedValue({ bundles: [fixedComboBundle] }),
      vi.spyOn(api.menu, 'list').mockResolvedValue({
        store: {
          storeName: 'Kampot Coffee',
          tagline: 'Specialty',
          pickupAddress: 'Phnom Penh',
          pickupInstructions: 'Counter',
          operatingHoursText: '06:30-20:00',
          isOpen: true,
          currency: 'USD',
          updatedAt: new Date().toISOString()
        },
        categories: [],
        products: [matchaProduct, pastryProduct],
        banners: [],
        locations: []
      }),
      vi.spyOn(api.menu, 'detail').mockImplementation(async (slug) => ({
        product: slug === matchaProduct.slug ? matchaDetail : pastryDetail
      }))
    );

    const addBundleSpy = vi.spyOn(api.cart, 'addBundle').mockResolvedValue({
      bundleInstanceKey: 'bnd_1',
      cart: {
        id: 'cart-1',
        currency: 'USD',
        branchId: null,
        items: [],
        subtotalCents: 680,
        totalItemsCount: 2
      }
    });
    spies.push(addBundleSpy);

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });

    render(
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <QueryClientProvider client={qc}>
          <I18nProvider>
            <ToastProvider>
              <MemoryRouter initialEntries={['/combo/matcha-bakehouse-break']}>
                <Routes>
                  <Route path="/combo/:slug" element={<ComboDetailPage />} />
                  <Route path="/cart" element={<div>Cart View</div>} />
                </Routes>
              </MemoryRouter>
            </ToastProvider>
          </I18nProvider>
        </QueryClientProvider>
      </PlatformProvider>
    );

    expect(await screen.findByText('Fixed Barista Recipe')).toBeInTheDocument();

    const addBtn = screen.getByRole('button', { name: /Add Combo to Bag/i });
    await user.click(addBtn);

    await waitFor(() => expect(addBundleSpy).toHaveBeenCalledTimes(1));
    expect(addBundleSpy).toHaveBeenCalledWith({
      bundleId: 'bundle-matcha',
      quantity: 1,
      selections: [
        { slotId: 'slot-drink', productId: 'prod-matcha' },
        { slotId: 'slot-food', productId: 'prod-danish' }
      ]
    });
    expect(await screen.findByText('Cart View')).toBeInTheDocument();
  });
});
