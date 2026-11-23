import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductDetailDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { CustomerAuthProvider } from '../src/features/auth/CustomerAuthContext.js';
import { DrinkDetailPage } from '../src/features/menu/DrinkDetailPage.js';
import * as StaffAuthContextModule from '../src/features/staff/StaffAuthContext.js';
import { StaffMenuPage } from '../src/features/staff/StaffMenuPage.js';
import { api, type StaffMenuResponse } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const activeSpies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (activeSpies.length > 0) {
    activeSpies.pop()?.mockRestore();
  }
});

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
          id: 'v-no-milk',
          optionGroupId: 'g-milk',
          code: 'no_milk',
          label: 'No Milk',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-whole',
          optionGroupId: 'g-milk',
          code: 'whole',
          label: 'Whole Milk',
          priceDeltaCents: 0,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 2
        },
        {
          id: 'v-oat',
          optionGroupId: 'g-milk',
          code: 'oat',
          label: 'Oat Milk',
          priceDeltaCents: 75,
          onlyWhenIced: false,
          isAvailable: true,
          sortOrder: 3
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
          id: 'v-ice-less',
          optionGroupId: 'g-ice',
          code: 'less',
          label: 'Less Ice',
          priceDeltaCents: 0,
          onlyWhenIced: true,
          isAvailable: true,
          sortOrder: 1
        },
        {
          id: 'v-ice-reg',
          optionGroupId: 'g-ice',
          code: 'regular',
          label: 'Regular Ice',
          priceDeltaCents: 0,
          onlyWhenIced: true,
          isAvailable: true,
          sortOrder: 2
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

const staffMenuFixture: StaffMenuResponse = {
  categories: [
    { id: 'cat-espresso', slug: 'espresso-classics', name: 'Espresso Classics', sortOrder: 1 },
    { id: 'cat-milk', slug: 'milk-signature', name: 'Milk & Signature', sortOrder: 2 }
  ],
  optionGroups: [
    {
      id: 'g-temp',
      code: 'temperature',
      name: 'Temperature',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 1,
      values: [
        { id: 'v-hot', optionGroupId: 'g-temp', code: 'hot', label: 'Hot', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 1 },
        { id: 'v-iced', optionGroupId: 'g-temp', code: 'iced', label: 'Iced', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 2 }
      ]
    },
    {
      id: 'g-size',
      code: 'size',
      name: 'Cup Size',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 2,
      values: [
        { id: 'v-reg', optionGroupId: 'g-size', code: 'regular', label: 'Regular 12 oz', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 1 },
        { id: 'v-large', optionGroupId: 'g-size', code: 'large', label: 'Large 16 oz', priceDeltaCents: 75, onlyWhenIced: false, isAvailable: true, sortOrder: 2 }
      ]
    },
    {
      id: 'g-milk',
      code: 'milk',
      name: 'Milk',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 3,
      values: [
        { id: 'v-no-milk', optionGroupId: 'g-milk', code: 'no_milk', label: 'No Milk', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 1 },
        { id: 'v-whole', optionGroupId: 'g-milk', code: 'whole', label: 'Whole Milk', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 2 },
        { id: 'v-oat', optionGroupId: 'g-milk', code: 'oat', label: 'Oat Milk', priceDeltaCents: 75, onlyWhenIced: false, isAvailable: true, sortOrder: 3 }
      ]
    },
    {
      id: 'g-sweet',
      code: 'sweetness',
      name: 'Sweetness',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false,
      sortOrder: 4,
      values: [
        { id: 'v-sw0', optionGroupId: 'g-sweet', code: '0', label: '0% Unsweetened', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 1 },
        { id: 'v-sw50', optionGroupId: 'g-sweet', code: '50', label: '50%', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 2 },
        { id: 'v-sw100', optionGroupId: 'g-sweet', code: '100', label: '100% Standard', priceDeltaCents: 0, onlyWhenIced: false, isAvailable: true, sortOrder: 3 }
      ]
    },
    {
      id: 'g-ice',
      code: 'ice_level',
      name: 'Ice Level',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: true,
      sortOrder: 5,
      values: [
        { id: 'v-ice-less', optionGroupId: 'g-ice', code: 'less', label: 'Less Ice', priceDeltaCents: 0, onlyWhenIced: true, isAvailable: true, sortOrder: 1 },
        { id: 'v-ice-reg', optionGroupId: 'g-ice', code: 'regular', label: 'Regular Ice', priceDeltaCents: 0, onlyWhenIced: true, isAvailable: true, sortOrder: 2 }
      ]
    },
    {
      id: 'g-addon',
      code: 'addon',
      name: 'Add-Ons',
      selectionType: 'multi',
      isRequired: false,
      onlyWhenIced: false,
      sortOrder: 6,
      values: [
        { id: 'v-shot', optionGroupId: 'g-addon', code: 'extra_shot', label: 'Extra Espresso Shot', priceDeltaCents: 100, onlyWhenIced: false, isAvailable: true, sortOrder: 1 }
      ]
    }
  ],
  products: [
    {
      ...latteFixture,
      optionGroups: latteFixture.optionGroups
    }
  ]
};

describe('DrinkDetailPage configurator', () => {
  it('toggles iced-only groups dynamically, hides No Milk on milk drinks, and shows live cup summary', async () => {
    activeSpies.push(
      vi.spyOn(api.auth, 'me').mockRejectedValue(new Error('not logged in')),
      vi.spyOn(api.menu, 'detail').mockResolvedValue({ product: latteFixture })
    );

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

    // Live cup summary strip renders real-world default build
    expect(screen.getByText('Hot · Regular 12 oz · Whole Milk')).toBeInTheDocument();

    // Milk-based drink (default Whole Milk) hides No Milk
    expect(screen.queryByRole('button', { name: /No Milk/i })).not.toBeInTheDocument();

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

  it('keeps No Milk available on black coffee drinks where default milk is no_milk', async () => {
    const americanoFixture: ProductDetailDto = {
      ...latteFixture,
      id: 'prod-americano',
      slug: 'americano',
      name: 'Americano',
      optionGroups: latteFixture.optionGroups.map((g) =>
        g.code === 'milk' ? { ...g, defaultOptionValueId: 'v-no-milk' } : g
      )
    };

    activeSpies.push(
      vi.spyOn(api.auth, 'me').mockRejectedValue(new Error('not logged in')),
      vi.spyOn(api.menu, 'detail').mockResolvedValue({ product: americanoFixture })
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <CustomerAuthProvider>
              <MemoryRouter initialEntries={['/drink/americano']}>
                <Routes>
                  <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                </Routes>
              </MemoryRouter>
            </CustomerAuthProvider>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Americano' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /No Milk/i })).toBeInTheDocument();
  });

  it('automatically creates a guest session when an anonymous visitor adds a drink to bag', async () => {
    const user = userEvent.setup();
    const guestSpy = vi.spyOn(api.auth, 'guest').mockResolvedValue({
      customer: {
        id: 'guest-cust-1',
        displayName: 'Guest',
        email: null,
        emailVerified: false,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: false,
        hasTelegramAccount: false,
        authMethods: [],
        telegramUsername: null,
        allowsWriteToPm: false,
        isGuest: true,
        preferredLocale: 'en',
        marketingConsentStatus: 'not_asked'
      }
    });
    const addItemSpy = vi.spyOn(api.cart, 'addItem').mockResolvedValue({
      cart: {
        id: 'cart-guest-1',
        currency: 'USD',
        items: [],
        subtotalCents: 475,
        totalItemsCount: 1
      }
    });

    activeSpies.push(
      vi.spyOn(api.auth, 'me').mockRejectedValue(new Error('not logged in')),
      vi.spyOn(api.menu, 'detail').mockResolvedValue({ product: latteFixture }),
      guestSpy,
      addItemSpy
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <CustomerAuthProvider>
              <MemoryRouter initialEntries={['/drink/cafe-latte']}>
                <Routes>
                  <Route path="/drink/:slug" element={<DrinkDetailPage />} />
                  <Route path="/cart" element={<div>Guest Cart Ready</div>} />
                </Routes>
              </MemoryRouter>
            </CustomerAuthProvider>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    const addBtn = await screen.findByRole('button', { name: /Add to Cart/i });
    await user.click(addBtn);

    expect(await screen.findByText('Guest Cart Ready')).toBeInTheDocument();
    expect(guestSpy).toHaveBeenCalledWith({ displayName: 'Guest' });
    expect(addItemSpy).toHaveBeenCalledTimes(1);
  });
});

describe('StaffMenuPage real-world Add & Edit Drink configurator', () => {
  function mockAdminSession() {
    activeSpies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: {
          id: 'admin-1',
          email: 'admin@coffee.local',
          displayName: 'Store Admin',
          role: 'admin',
          isActive: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
  }

  it('uses real-world recipe defaults, syncs temperature mode locks, and submits defaultOptionValueId bindings', async () => {
    mockAdminSession();
    const createSpy = vi.spyOn(api.staffMenu, 'createProduct').mockResolvedValue({
      product: latteFixture
    });
    activeSpies.push(
      vi.spyOn(api.staffMenu, 'list').mockResolvedValue(staffMenuFixture),
      createSpy
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffMenuPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('button', { name: /Add Drink/i }));

    const dialog = screen.getByRole('dialog');
    // Defaults to Classic Milk Coffee (Whole Milk, Regular 12 oz, 50%, Regular Ice) — NOT values[0] (No Milk / Less Ice)
    expect(
      within(dialog).getByText(/Untitled Drink · Hot · Regular 12 oz · Whole Milk · 50%/)
    ).toBeInTheDocument();

    // Fill identity & select Hot only on Drink & Photo tab
    await user.click(within(dialog).getByRole('button', { name: 'Hot only' }));
    await user.type(within(dialog).getByLabelText('Drink Name'), 'Cortado');
    await user.type(
      within(dialog).getByLabelText('Tasting Notes & Description'),
      'Equal parts espresso and textured warm milk.'
    );

    // Switch to Options & Choices tab to verify Temperature & Ice Level are locked off
    await user.click(within(dialog).getByRole('tab', { name: /Options & Choices/i }));
    const checkboxes = within(dialog).getAllByRole('checkbox');
    // Temperature (index 0) & Ice Level (index 4) should be disabled and unchecked
    expect(checkboxes[0]).toBeDisabled();
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[4]).toBeDisabled();
    expect(checkboxes[4]).not.toBeChecked();

    await user.click(within(dialog).getByRole('button', { name: 'Create Drink' }));

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Cortado',
        slug: 'cortado',
        temperatureMode: 'hot_only',
        isAvailable: true,
        optionGroupBindings: [
          { optionGroupId: 'g-size', isRequired: true, defaultOptionValueId: 'v-reg', sortOrder: 1 },
          { optionGroupId: 'g-milk', isRequired: true, defaultOptionValueId: 'v-whole', sortOrder: 2 },
          { optionGroupId: 'g-sweet', isRequired: true, defaultOptionValueId: 'v-sw50', sortOrder: 3 },
          { optionGroupId: 'g-addon', isRequired: false, defaultOptionValueId: null, sortOrder: 4 }
        ]
      })
    );
  });

  it('loads and updates optionGroupBindings when editing an existing drink', async () => {
    mockAdminSession();
    const updateSpy = vi.spyOn(api.staffMenu, 'updateProduct').mockResolvedValue({
      product: latteFixture
    });
    activeSpies.push(
      vi.spyOn(api.staffMenu, 'list').mockResolvedValue(staffMenuFixture),
      updateSpy
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffMenuPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('button', { name: /Edit/i }));

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: /Options & Choices/i }));

    // Switch default milk from Whole Milk to Oat Milk
    await user.click(within(dialog).getByRole('button', { name: /Oat Milk \+\$0\.75/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Drink Changes' }));

    expect(updateSpy).toHaveBeenCalledWith(
      'prod-latte',
      expect.objectContaining({
        temperatureMode: 'hot_and_iced',
        optionGroupBindings: expect.arrayContaining([
          expect.objectContaining({
            optionGroupId: 'g-milk',
            defaultOptionValueId: 'v-oat'
          })
        ])
      })
    );
  });

  it('uploads a custom image file without predefined thumbnails and submits the data URL', async () => {
    mockAdminSession();
    const createSpy = vi.spyOn(api.staffMenu, 'createProduct').mockResolvedValue({
      product: latteFixture
    });
    activeSpies.push(
      vi.spyOn(api.staffMenu, 'list').mockResolvedValue(staffMenuFixture),
      createSpy
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffMenuPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('button', { name: /Add Drink/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/Choose a photo/i)).not.toBeInTheDocument();

    const file = new File(['fake-png-bytes'], 'signature.png', { type: 'image/png' });
    await user.upload(within(dialog).getByLabelText('Upload drink photo'), file);
    expect(await within(dialog).findByText(/signature\.png/i)).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Drink Name'), 'Pandan Cloud');
    await user.type(
      within(dialog).getByLabelText('Tasting Notes & Description'),
      'Velvety pandan cream over single-origin espresso.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create Drink' }));

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Pandan Cloud',
        imagePath: expect.stringMatching(/^data:image\/png;base64,/)
      })
    );
  });

  it('supports adding, editing, and creating modular option choices and groups inline', async () => {
    mockAdminSession();
    const createValueSpy = vi.spyOn(api.staffMenu, 'createOptionValue').mockResolvedValue({
      optionValue: {
        id: 'v-coconut',
        optionGroupId: 'g-milk',
        code: 'coconut_milk',
        label: 'Coconut Milk',
        priceDeltaCents: 85,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 4
      }
    });
    const updateValueSpy = vi.spyOn(api.staffMenu, 'updateOptionValue').mockResolvedValue({
      optionValue: {
        id: 'v-whole',
        optionGroupId: 'g-milk',
        code: 'whole',
        label: 'Organic Whole Milk',
        priceDeltaCents: 25,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 2
      }
    });
    const createGroupSpy = vi.spyOn(api.staffMenu, 'createOptionGroup').mockResolvedValue({
      optionGroup: {
        id: 'g-origin',
        code: 'bean_origin',
        name: 'Bean Origin',
        selectionType: 'single',
        isRequired: true,
        onlyWhenIced: false,
        sortOrder: 7,
        values: []
      }
    });
    activeSpies.push(
      vi.spyOn(api.staffMenu, 'list').mockResolvedValue(staffMenuFixture),
      createValueSpy,
      updateValueSpy,
      createGroupSpy
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity } }
    });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffMenuPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('button', { name: /Add Drink/i }));

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: /Options & Choices/i }));

    // Add a custom choice to Milk
    await user.click(within(dialog).getByRole('button', { name: /Add Choice to Milk/i }));
    await user.type(within(dialog).getByLabelText('New Choice Name'), 'Coconut Milk');
    const newPriceInput = within(dialog).getByLabelText('Extra Price (USD)');
    await user.clear(newPriceInput);
    await user.type(newPriceInput, '0.85');
    await user.click(within(dialog).getByRole('button', { name: 'Add Choice' }));

    expect(createValueSpy).toHaveBeenCalledWith('g-milk', {
      label: 'Coconut Milk',
      priceDeltaCents: 85,
      onlyWhenIced: false
    });
    expect(
      await within(dialog).findByRole(
        'button',
        { name: /Coconut Milk \+\$0\.85/i },
        { timeout: 3000 }
      )
    ).toBeInTheDocument();

    // Edit Whole Milk label & price inline
    await user.click(within(dialog).getByRole('button', { name: 'Edit Whole Milk' }));
    const editLabelInput = within(dialog).getByLabelText('Choice Label');
    await user.clear(editLabelInput);
    await user.type(editLabelInput, 'Organic Whole Milk');
    const editPriceInput = within(dialog).getByLabelText('Extra Price (USD)');
    await user.clear(editPriceInput);
    await user.type(editPriceInput, '0.25');
    await user.click(within(dialog).getByRole('button', { name: 'Save Choice' }));

    expect(updateValueSpy).toHaveBeenCalledWith(
      'v-whole',
      expect.objectContaining({
        label: 'Organic Whole Milk',
        priceDeltaCents: 25
      })
    );

    // Create a brand new custom option group inline
    await user.click(within(dialog).getByRole('button', { name: /New Option Group/i }));
    await user.type(within(dialog).getByLabelText('Group Name'), 'Bean Origin');
    await user.click(within(dialog).getByRole('button', { name: 'Create Option Group' }));

    expect(createGroupSpy).toHaveBeenCalledWith({
      name: 'Bean Origin',
      selectionType: 'single',
      isRequired: true,
      onlyWhenIced: false
    });
  });
});
