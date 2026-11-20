import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { SlideToConfirmPickup } from '../src/features/orders/SlideToConfirmPickup.js';
import * as StaffAuthContextModule from '../src/features/staff/StaffAuthContext.js';
import { StaffSettingsPage } from '../src/features/staff/StaffSettingsPage.js';
import { api } from '../src/lib/apiClient.js';

describe('SlideToConfirmPickup', () => {
  it('calls onConfirm when activated via keyboard slider action', () => {
    const onConfirm = vi.fn();
    render(<SlideToConfirmPickup orderNumber="KC-1042" onConfirm={onConfirm} />);

    expect(screen.getByText('Slide to confirm pickup')).toBeInTheDocument();
    const slider = screen.getByRole('slider', {
      name: /Slide to confirm pickup for order #KC-1042/i
    });
    fireEvent.keyDown(slider, { key: 'Enter' });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Pickup confirmed')).toBeInTheDocument();
  });
});

describe('StaffSettingsPage branch editor', () => {
  it('allows admin to edit branch details and save via api.locations.update', async () => {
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
    });

    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty pickup',
        pickupAddress: 'Phnom Penh',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: [
        {
          id: 'loc-bkk1',
          slug: 'bkk1-flagship',
          name: 'Kampot Coffee — BKK1',
          district: 'Chamkarmon',
          address: '#28 Street 306',
          pickupInstructions: 'Collect at front bar',
          operatingHoursText: '06:30 - 20:00',
          latitude: 11.552,
          longitude: 104.925,
          isOpen: true,
          isDefault: true,
          sortOrder: 0
        }
      ]
    });

    vi.spyOn(api.staffUsers, 'list').mockResolvedValue({ users: [] });

    const updateSpy = vi.spyOn(api.locations, 'update').mockResolvedValue({
      location: {
        id: 'loc-bkk1',
        slug: 'bkk1-flagship',
        name: 'Kampot Coffee — BKK1 Flagship',
        district: 'Chamkarmon',
        address: '#28 Street 306',
        pickupInstructions: 'Collect at front bar',
        operatingHoursText: '07:00 - 21:00',
        latitude: 11.552,
        longitude: 104.925,
        isOpen: true,
        isDefault: true,
        sortOrder: 0
      }
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffSettingsPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    const editBtn = await screen.findByRole('button', { name: /Edit/i });
    await user.click(editBtn);

    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByLabelText('Branch Name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Kampot Coffee — BKK1 Flagship');

    const hoursInput = within(dialog).getByLabelText('Operating Hours');
    await user.clear(hoursInput);
    await user.type(hoursInput, '07:00 - 21:00');

    await user.click(within(dialog).getByRole('button', { name: 'Save Branch' }));

    expect(updateSpy).toHaveBeenCalledWith('loc-bkk1', {
      name: 'Kampot Coffee — BKK1 Flagship',
      district: 'Chamkarmon',
      address: '#28 Street 306',
      operatingHoursText: '07:00 - 21:00',
      pickupInstructions: 'Collect at front bar',
      isOpen: true
    });
  });

  it('requires confirmation before pausing all ordering', async () => {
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
    });

    vi.spyOn(api.store, 'get').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty pickup',
        pickupAddress: 'Phnom Penh',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: true,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      },
      locations: []
    });
    vi.spyOn(api.staffUsers, 'list').mockResolvedValue({ users: [] });

    const updateStoreSpy = vi.spyOn(api.store, 'update').mockResolvedValue({
      store: {
        storeName: 'Kampot Coffee',
        tagline: 'Specialty pickup',
        pickupAddress: 'Phnom Penh',
        pickupInstructions: 'Counter',
        operatingHoursText: '06:30 - 20:00',
        isOpen: false,
        currency: 'USD',
        updatedAt: new Date().toISOString()
      }
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <StaffSettingsPage />
        </ToastProvider>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('button', { name: 'Pause All Ordering' }));
    expect(updateStoreSpy).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Pause All Ordering?')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm Pause All' }));
    expect(updateStoreSpy).toHaveBeenCalledWith({ isOpen: false });
  });
});
