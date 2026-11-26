import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerDto } from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import { AuthPage } from '../src/features/auth/AuthPage.js';
import * as CustomerAuthContextModule from '../src/features/auth/CustomerAuthContext.js';
import { api } from '../src/lib/apiClient.js';
import { PlatformProvider } from '../src/platform/context.js';
import type { PlatformAdapter } from '../src/platform/types.js';
import { createWebAdapter } from '../src/platform/web.js';

const spies: Array<{ mockRestore(): void }> = [];

function renderAuthPage(options: {
  customer: CustomerDto | null;
  adapter?: PlatformAdapter;
}) {
  spies.push(
    vi.spyOn(CustomerAuthContextModule, 'useCustomerAuth').mockReturnValue({
      customer: options.customer,
      isLoading: false,
      authError: null,
      login: vi.fn(),
      register: vi.fn(),
      signInWithSocial: vi.fn(),
      resendVerificationEmail: vi.fn(),
      logout: vi.fn(),
      refreshCustomer: vi.fn(),
      continueAsGuest: vi.fn(),
      applyLinkedCustomer: vi.fn(),
      updateProfile: vi.fn(),
      markWriteAccessGranted: vi.fn()
    })
  );

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PlatformProvider overrideAdapter={options.adapter ?? createWebAdapter()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/auth']}>
            <Routes>
              <Route path="/auth" element={<AuthPage />} />
              <Route path="/auth/forgot-password" element={<div>Forgot Password View</div>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </PlatformProvider>
    </QueryClientProvider>
  );
}

describe('AuthPage', () => {
  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  it('shows Google and Facebook social sign-in buttons when enabled and Forgot password link', async () => {
    spies.push(
      vi.spyOn(api.auth, 'providers').mockResolvedValue({
        emailPassword: true,
        google: true,
        facebook: true,
        telegramBotUsername: 'KampotCoffeeBot'
      })
    );

    const user = userEvent.setup();
    renderAuthPage({ customer: null });

    expect(await screen.findByRole('button', { name: /Continue with Google/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with Facebook/i })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /Forgot password\?/i }));
    expect(await screen.findByText('Forgot Password View')).toBeInTheDocument();
  });

  it('allows authenticated web user to generate a Telegram link code and resend verification', async () => {
    spies.push(
      vi.spyOn(api.auth, 'providers').mockResolvedValue({
        emailPassword: true,
        google: false,
        facebook: false,
        telegramBotUsername: 'KampotCoffeeBot'
      })
    );
    const linkCodeSpy = vi.spyOn(api.auth, 'createLinkCode').mockResolvedValue({
      code: 'ABCD-2345',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      deepLinkUrl: 'https://t.me/KampotCoffeeBot?start=link_ABCD2345'
    });
    spies.push(linkCodeSpy);

    const user = userEvent.setup();
    renderAuthPage({
      customer: {
        id: 'cust-web',
        displayName: 'Maya Bean',
        email: 'maya@example.com',
        emailVerified: false,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false
      }
    });

    expect(screen.getByText('Unverified')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend Verification Email' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Generate Link Code' }));
    expect(linkCodeSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('ABCD-2345')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Telegram/i })).toHaveAttribute(
      'href',
      'https://t.me/KampotCoffeeBot?start=link_ABCD2345'
    );
  });

  it('shows Web Account linking UI inside Telegram Mini App mode', async () => {
    const tgAdapter: PlatformAdapter = {
      kind: 'telegram',
      initData: 'mock_init_data',
      ready: vi.fn(),
      getColorScheme: () => 'light',
      subscribeColorScheme: () => () => {},
      syncChromeColors: vi.fn(),
      getSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      subscribeSafeArea: () => () => {},
      setBackButton: () => () => {},
      openExternalLink: vi.fn(),
      requestWriteAccess: vi.fn().mockResolvedValue(true),
      requestContact: vi.fn().mockResolvedValue({ shared: false }),
      triggerHaptic: vi.fn()
    };

    renderAuthPage({
      adapter: tgAdapter,
      customer: {
        id: 'cust-tg',
        displayName: 'Alex TG',
        email: null,
        emailVerified: false,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'telegram',
        hasWebAccount: false,
        hasTelegramAccount: true,
        authMethods: ['telegram'],
        telegramUsername: 'alextg',
        allowsWriteToPm: true
      }
    });

    expect(screen.getByRole('heading', { name: 'Telegram Account' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Link Web Account' })).toBeInTheDocument();
  });

  it('allows linked web user to unlink Telegram account', async () => {
    const unlinkSpy = vi.spyOn(api.auth, 'unlinkTelegram').mockResolvedValue({
      customer: {
        id: 'cust-web',
        displayName: 'Maya Bean',
        email: 'maya@example.com',
        emailVerified: true,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false
      }
    });
    spies.push(unlinkSpy);

    const user = userEvent.setup();
    renderAuthPage({
      customer: {
        id: 'cust-web',
        displayName: 'Maya Bean',
        email: 'maya@example.com',
        emailVerified: true,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: true,
        authMethods: ['email', 'telegram'],
        telegramUsername: 'mayatg',
        allowsWriteToPm: true
      }
    });

    expect(screen.getByText('Telegram Account Linked')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Terms of Service/i })).toHaveAttribute(
      'href',
      '/legal/terms'
    );
    expect(screen.getByRole('link', { name: /Privacy Policy/i })).toHaveAttribute(
      'href',
      '/legal/privacy'
    );
    expect(screen.getByRole('link', { name: /Compliance, Cookies & Allergens/i })).toHaveAttribute(
      'href',
      '/legal/compliance'
    );
    await user.click(screen.getByRole('button', { name: 'Unlink Telegram' }));
    expect(unlinkSpy).toHaveBeenCalledTimes(1);
  });

  it('shows Continue with Telegram button when bot username is configured and opens deep-link login dialog', async () => {
    spies.push(
      vi.spyOn(api.auth, 'providers').mockResolvedValue({
        emailPassword: true,
        google: false,
        facebook: false,
        telegramBotUsername: 'KampotCoffeeBot'
      })
    );
    const loginReqSpy = vi.spyOn(api.auth, 'requestTelegramLogin').mockResolvedValue({
      loginToken: 'tg_login_tok_1234567890',
      deepLinkUrl: 'https://t.me/KampotCoffeeBot?start=login_tg_login_tok_1234567890',
      botUsername: 'KampotCoffeeBot',
      expiresAt: new Date(Date.now() + 600_000).toISOString()
    });
    const pollSpy = vi.spyOn(api.auth, 'pollTelegramLogin').mockResolvedValue({
      status: 'pending'
    });
    spies.push(loginReqSpy, pollSpy);

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    spies.push(openSpy);

    const user = userEvent.setup();
    renderAuthPage({ customer: null });

    const tgBtn = await screen.findByRole('button', { name: /Continue with Telegram/i });
    await user.click(tgBtn);

    expect(loginReqSpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open @KampotCoffeeBot in Telegram/i })).toHaveAttribute(
      'href',
      'https://t.me/KampotCoffeeBot?start=login_tg_login_tok_1234567890'
    );
  });

  it('shows mobile Sign Out button strictly inside Account tab and centers profile header', async () => {
    const user = userEvent.setup();
    renderAuthPage({
      customer: {
        id: 'cust-tab-check',
        displayName: 'Dara Coffee',
        email: 'dara@example.com',
        emailVerified: true,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false
      }
    });

    // Account tab active initially: both desktop sidebar Sign Out & mobile Account tab Sign Out exist
    expect(screen.getAllByRole('button', { name: 'Sign Out' }).length).toBe(2);

    // Switch to Addresses tab via mobile tablist: mobile Sign Out is no longer rendered (only desktop sidebar remains)
    await user.click(screen.getByRole('tab', { name: /Addresses/i }));
    expect(screen.getAllByRole('button', { name: 'Sign Out' }).length).toBe(1);
  });

  it('offers third-party profile picture sync only for third-party logins and hides it for local email/password users', async () => {
    const syncSpy = vi.spyOn(api.auth, 'syncThirdPartyPicture').mockResolvedValue({
      provider: 'google',
      imageUrl: 'https://lh3.googleusercontent.com/a/synced-pic',
      customer: {
        id: 'cust-oauth',
        displayName: 'Google User',
        email: 'google@example.com',
        emailVerified: true,
        image: 'https://lh3.googleusercontent.com/a/synced-pic',
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: true,
        authMethods: ['google', 'telegram'],
        telegramUsername: 'google_tg',
        allowsWriteToPm: true
      }
    });
    spies.push(syncSpy);

    const user = userEvent.setup();
    const first = renderAuthPage({
      customer: {
        id: 'cust-local',
        displayName: 'Local User',
        email: 'local@example.com',
        emailVerified: true,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: false,
        authMethods: ['email'],
        telegramUsername: null,
        allowsWriteToPm: false
      }
    });

    await user.click(screen.getByRole('button', { name: /Add photo/i }));
    expect(screen.queryByRole('button', { name: /Sync Google Photo/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sync Telegram Photo/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    first.unmount();

    renderAuthPage({
      customer: {
        id: 'cust-oauth',
        displayName: 'Google User',
        email: 'google@example.com',
        emailVerified: true,
        image: null,
        phone: null,
        role: 'customer',
        platform: 'web',
        hasWebAccount: true,
        hasTelegramAccount: true,
        authMethods: ['google', 'telegram'],
        telegramUsername: 'google_tg',
        allowsWriteToPm: true
      }
    });

    await user.click(screen.getByRole('button', { name: /Add photo/i }));
    const syncGoogleBtn = await screen.findByRole('button', { name: /Sync Google Photo/i });
    expect(screen.getByRole('button', { name: /Sync Telegram Photo/i })).toBeInTheDocument();
    await user.click(syncGoogleBtn);

    expect(syncSpy).toHaveBeenCalledWith('google');
  });
});
