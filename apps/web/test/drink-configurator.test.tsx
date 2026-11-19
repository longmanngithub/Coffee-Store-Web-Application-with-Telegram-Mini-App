import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { ProductDetailDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { CustomerAuthProvider } from '../src/features/auth/CustomerAuthContext.js';
import { DrinkDetailPage } from '../src/features/menu/DrinkDetailPage.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const latteFixture: ProductDetailDto = {
  id: 'prod-latte',
  categoryId: 'cat-milk',
  categorySlug: 'milk-signature',
  categoryName: 'Milk & Signature',
  slug: 'caffe-latte',
  name: 'Caffe Latte',
  description: 'Balanced double espresso paired with silky steamed milk or over cold ice.',
  imagePath: null,
  basePriceCents: 475,
  currency: 'USD',
  temperatureMode: 'hot_and_iced',
  isAvailable: true,
  isArchived: false,
  sortOrder: 5,
  optionGroups: [
    {
      id: 'g-temp',
      code: 'temperature',
      name: 'Temperature',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      defaultOptionValueId: 'v-hot',
      sortOrder: 1,
      values: [
        {
          id: 'v-hot',
          optionGroupId: 'g-temp',
          code: 'hot',
          label: 'Hot',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-iced',
          optionGroupId: 'g-temp',
          code: 'iced',
          label: 'Iced',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 2
        }
      ]
    },
    {
      id: 'g-size',
      code: 'size',
      name: 'Cup Size',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      defaultOptionValueId: 'v-reg',
      sortOrder: 2,
      values: [
        {
          id: 'v-reg',
          optionGroupId: 'g-size',
          code: 'regular',
          label: 'Regular 12 oz',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-large',
          optionGroupId: 'g-size',
          code: 'large',
          label: 'Large 16 oz',
          priceDeltaCents: 75,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 2
        }
      ]
    },
    {
      id: 'g-milk',
      code: 'milk',
      name: 'Milk',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      defaultOptionValueId: 'v-whole',
      sortOrder: 3,
      values: [
        {
          id: 'v-whole',
          optionGroupId: 'g-milk',
          code: 'whole',
          label: 'Whole Milk',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-oat',
          optionGroupId: 'g-milk',
          code: 'oat',
          label: 'Oat Milk',
          priceDeltaCents: 75,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 2
        }
      ]
    },
    {
      id: 'g-ice',
      code: 'ice_level',
      name: 'Ice Level',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: true,
      defaultOptionValueId: 'v-ice-reg',
      sortOrder: 4,
      values: [
        {
          id: 'v-ice-reg',
          optionGroupId: 'g-ice',
          code: 'regular',
          label: 'Regular Ice',
          priceDeltaCents: 0,
          onlyWhenIced: true,
          isAvailable: true,
          sortOrder: 1
        }
      ]
    },
    {
      id: 'g-addon',
      code: 'addon',
      name: 'Add-Ons',
      selectionType: 'multi',
      isRequired: false,
      onlyWhenIced: false,
      defaultOptionValueId: null,
      sortOrder: 5,
      values: [
        {
          id: 'v-shot',
          optionGroupId: 'g-addon',
          code: 'extra_shot',
          label: 'Extra Espresso Shot',
          priceDeltaCents: 100,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-foam',
          optionGroupId: 'g-addon',
          code: 'salted_cold_foam',
          label: 'Salted Cold Foam',
          priceDeltaCents: 75,
          onlyWhenIced: true,
          isAvailable: true,
          sortOrder: 2
        }
      ]
    }
  ]
};

describe('DrinkDetailPage configurator', () => {
  it('toggles iced-only groups dynamically and computes live price & cup ticket', async () => {
    vi.spyOn(api.auth, 'me').mockRejectedValue(new Error('not logged in'));
    vi.spyOn(api.menu, 'detail').mockResolvedValue({ product: latteFixture });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <CustomerAuthProvider>
              <MemoryRouter initialEntries={['/drink/caffe-latte']}>
                <Routes>
                  <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                </Routes>
              </MemoryRouter>
            </CustomerAuthProvider>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Caffe Latte' })).toBeInTheDocument();

    // Hot by default: Ice Level and Salted Cold Foam must not render
    expect(screen.queryByText('Ice Level')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Salted Cold Foam/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add to Cart · \$4\.75/i })).toBeInTheDocument();

    // Switch to Iced: reveals Ice Level & Salted Cold Foam
    await user.click(screen.getByRole('button', { name: 'Iced' }));
    expect(screen.getByText('Ice Level')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Salted Cold Foam/i })).toBeInTheDocument();

    // Select Large (+0.75), Oat Milk (+0.75), Extra Espresso Shot (+1.00), Salted Cold Foam (+0.75) = $8.00
    await user.click(screen.getByRole('button', { name: /Large 16 oz/i }));
    await user.click(screen.getByRole('button', { name: /Oat Milk/i }));
    await user.click(screen.getByRole('button', { name: /Extra Espresso Shot/i }));
    await user.click(screen.getByRole('button', { name: /Salted Cold Foam/i }));

    expect(screen.getByRole('button', { name: /Add to Cart · \$8\.00/i })).toBeInTheDocument();

    // Increase quantity to 2 -> $16.00
    await user.click(screen.getByRole('button', { name: /Increase quantity/i }));
    expect(screen.getByRole('button', { name: /Add to Cart · \$16\.00/i })).toBeInTheDocument();

    // Switch back to Hot: clears Salted Cold Foam (+0.75) -> unit $7.25 * 2 = $14.50
    await user.click(screen.getByRole('button', { name: 'Hot' }));
    expect(screen.queryByText('Ice Level')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add to Cart · \$14\.50/i })).toBeInTheDocument();
  });
});
