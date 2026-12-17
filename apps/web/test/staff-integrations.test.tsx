import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveEffectivePermissions,
  type IntegrationAuditEventDto,
  type IntegrationCredentialRowDto,
  type IntegrationProviderItemDto
} from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { StaffAuditLogsPage } from '../src/features/staff/StaffAuditLogsPage.js';
import { StaffIntegrationsPage } from '../src/features/staff/StaffIntegrationsPage.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

vi.mock('../src/features/staff/StaffAuthContext.js', () => ({
  useStaffAuth: () => ({
    staff: {
      id: 'owner-user-1',
      email: 'owner@coffee.local',
      displayName: 'Dara Owner',
      role: 'admin',
      roleKey: 'merchant_owner',
      permissions: Array.from(resolveEffectivePermissions([], 'merchant_owner'))
    },
    isLoading: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn()
  })
}));

const MOCK_PROVIDERS: IntegrationProviderItemDto[] = [
  {
    provider: 'stripe',
    name: 'Stripe Sandbox',
    category: 'Payments',
    description: 'Card checkout and webhooks in sandbox test mode.',
    enabled: true,
    status: 'active',
    source: 'vault',
    publicFields: [
      {
        key: 'publishable_key',
        label: 'Publishable Key',
        envKey: 'VITE_STRIPE_PUBLISHABLE_KEY',
        placeholder: 'pk_test_...',
        required: false,
        isSecret: false,
        inputType: 'text'
      }
    ],
    publicConfig: { publishable_key: 'pk_test_vault_1234' },
    secretFields: [
      {
        key: 'secret_key',
        label: 'Secret Key',
        envKey: 'STRIPE_SECRET_KEY',
        placeholder: 'sk_test_...',
        required: true,
        maskedValue: 'sk_t••••••••••••9999',
        hasValue: true,
        source: 'vault'
      }
    ],
    lastTestedAt: '2026-12-17T08:00:00.000Z',
    lastTestOk: true,
    lastTestMessage: 'Stripe sandbox account verified.'
  },
  {
    provider: 'cutluy',
    name: 'CutLuy KHQR',
    category: 'Payments',
    description: 'Cambodia Bakong KHQR payment gateway.',
    enabled: true,
    status: 'active',
    source: 'env',
    publicFields: [],
    publicConfig: {},
    secretFields: [
      {
        key: 'api_key',
        label: 'API Key',
        envKey: 'CUTLUY_API_KEY',
        placeholder: 'cutluy_...',
        required: true,
        maskedValue: 'cutl••••••••••••1111',
        hasValue: true,
        source: 'env'
      }
    ]
  }
];

const MOCK_CREDENTIALS: IntegrationCredentialRowDto[] = [
  {
    envKey: 'STRIPE_SECRET_KEY',
    provider: 'stripe',
    providerName: 'Stripe Sandbox',
    fieldKey: 'secret_key',
    label: 'Secret Key',
    isSecret: true,
    maskedValue: 'sk_t••••••••••••9999',
    hasValue: true,
    source: 'vault'
  }
];

const MOCK_AUDIT: IntegrationAuditEventDto[] = [
  {
    id: 'audit-1',
    actor: 'owner@coffee.local',
    action: 'integration.updated',
    provider: 'stripe',
    detail: {},
    createdAt: '2026-12-17T08:00:00.000Z'
  }
];

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlatformProvider overrideAdapter={createWebAdapter()}>
        <ToastProvider>
          <MemoryRouter>
            <StaffIntegrationsPage />
          </MemoryRouter>
        </ToastProvider>
      </PlatformProvider>
    </QueryClientProvider>
  );
}

describe('StaffIntegrationsPage console', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    vi.useRealTimers();
  });

  it('renders provider cards, edits and saves credentials, reveals with 15s auto-mask, and resets vault overrides', async () => {
    spies.push(
      vi.spyOn(api.staffIntegrations, 'list').mockResolvedValue({ data: MOCK_PROVIDERS }),
      vi.spyOn(api.staffIntegrations, 'credentials').mockResolvedValue({ data: MOCK_CREDENTIALS }),
      vi.spyOn(api.staffIntegrations, 'audit').mockResolvedValue({ data: MOCK_AUDIT })
    );
    const updateSpy = vi
      .spyOn(api.staffIntegrations, 'update')
      .mockResolvedValue({ saved: true, provider: 'stripe', webhookNote: '' });
    const revealSpy = vi
      .spyOn(api.staffIntegrations, 'reveal')
      .mockResolvedValue({ value: 'sk_test_revealed_9999' });
    const resetSpy = vi
      .spyOn(api.staffIntegrations, 'reset')
      .mockResolvedValue({ deleted: true, provider: 'stripe' });
    spies.push(updateSpy, revealSpy, resetSpy);

    renderPage();

    expect(await screen.findByText('Integrations & Secrets Vault')).toBeInTheDocument();
    expect(screen.getByText('2/2 ACTIVE')).toBeInTheDocument();

    const stripeCard = screen.getByTestId('integration-card-stripe');
    expect(stripeCard.querySelector('[data-brand-logo="stripe"]')).not.toBeNull();
    expect(within(stripeCard).getByText('SOURCE: VAULT')).toBeInTheDocument();
    expect(within(stripeCard).getByText('Active')).toBeInTheDocument();

    const cutluyCard = screen.getByTestId('integration-card-cutluy');
    expect(cutluyCard.querySelector('[data-brand-logo="cutluy"]')).not.toBeNull();
    expect(within(cutluyCard).getByText('SOURCE: ENV')).toBeInTheDocument();
    expect(within(cutluyCard).queryByRole('button', { name: 'Reset CutLuy KHQR' })).toBeNull();

    // Edit Stripe modal & save
    fireEvent.click(screen.getByRole('button', { name: 'Edit Stripe Sandbox' }));
    const pubInput = await screen.findByLabelText(/Publishable Key/i);
    fireEvent.change(pubInput, { target: { value: 'pk_test_updated_5555' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Apply Live/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        'stripe',
        expect.objectContaining({
          enabled: true,
          publicConfig: { publishable_key: 'pk_test_updated_5555' }
        })
      );
    });

    // Reveal credential and verify 15s auto-remasking
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reveal STRIPE_SECRET_KEY' }));
      await Promise.resolve();
    });
    expect(revealSpy).toHaveBeenCalledWith('stripe', 'secret_key');
    expect(screen.getAllByText('sk_test_revealed_9999').length).toBeGreaterThanOrEqual(1);

    await act(async () => {
      vi.advanceTimersByTime(15_100);
    });
    expect(screen.queryByText('sk_test_revealed_9999')).toBeNull();
    expect(screen.getAllByText('sk_t••••••••••••9999').length).toBeGreaterThanOrEqual(1);
    vi.useRealTimers();

    // Reset confirmation modal
    fireEvent.click(screen.getByRole('button', { name: 'Reset Stripe Sandbox' }));
    expect(
      await screen.findByRole('heading', { name: /Reset Stripe Sandbox to \.env defaults\?/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));

    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledWith('stripe');
    });
  });

  it('renders StaffAuditLogsPage with actor details, infinite scroll lazy loading, and metadata JSON modal', async () => {
    const auditSpy = vi.spyOn(api.staffUsers, 'auditLogs').mockImplementation(async (params) => {
      if ((params?.page ?? 1) === 1) {
        return {
          logs: [
            {
              id: 'aud-1',
              merchantId: '00000000-0000-4000-8000-000000000001',
              branchId: null,
              branchName: null,
              actorUserId: 'owner-user-1',
              actorEmail: 'owner@coffee.local',
              actorName: 'Dara Owner',
              actorType: 'merchant_staff',
              action: 'integration.secret.revealed',
              targetType: 'integration_provider',
              targetId: 'stripe',
              metadata: { provider: 'stripe', fieldKey: 'secret_key' },
              createdAt: '2026-12-17T08:15:00.000Z'
            }
          ],
          total: 2,
          page: 1,
          limit: 25,
          hasMore: true,
          availableActions: ['integration.secret.revealed', 'integration.updated'],
          availableTargetTypes: ['integration_provider']
        };
      }
      return {
        logs: [
          {
            id: 'aud-2',
            merchantId: '00000000-0000-4000-8000-000000000001',
            branchId: null,
            branchName: null,
            actorUserId: 'owner-user-1',
            actorEmail: 'owner@coffee.local',
            actorName: 'Dara Owner',
            actorType: 'merchant_staff',
            action: 'integration.updated',
            targetType: 'integration_provider',
            targetId: 'cutluy',
            metadata: { provider: 'cutluy', enabled: true },
            createdAt: '2026-12-17T08:10:00.000Z'
          }
        ],
        total: 2,
        page: 2,
        limit: 25,
        hasMore: false,
        availableActions: ['integration.secret.revealed', 'integration.updated'],
        availableTargetTypes: ['integration_provider']
      };
    });
    spies.push(auditSpy);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PlatformProvider overrideAdapter={createWebAdapter()}>
          <ToastProvider>
            <MemoryRouter>
              <StaffAuditLogsPage />
            </MemoryRouter>
          </ToastProvider>
        </PlatformProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('System Audit Logs')).toBeInTheDocument();
    expect(screen.getAllByText('integration.secret.revealed').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Dara Owner').length).toBeGreaterThanOrEqual(1);

    // Lazy-load page 2 via InfiniteScrollSentinel
    fireEvent.click(await screen.findByRole('button', { name: /Load more \(1 event left\)/i }));
    expect((await screen.findAllByText('integration.updated')).length).toBeGreaterThanOrEqual(1);
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));

    // Open JSON inspector modal
    fireEvent.click(screen.getAllByRole('button', { name: 'JSON (2)' })[0]!);
    expect(await screen.findByText('Metadata Payload')).toBeInTheDocument();
    expect(screen.getByText(/"fieldKey": "secret_key"/)).toBeInTheDocument();
  });
});
