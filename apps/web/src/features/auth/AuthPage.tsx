import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Heart,
  Loader2,
  LogOut,
  Mail,
  MailCheck,
  MapPin,
  Pencil,
  Phone,
  Send,
  ShieldAlert,
  User
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordStrength,
  type AccountLinkCodeDto,
  type AuthMethodType,
  type CustomerDto,
  type TelegramLoginRequestDto,
  type ThirdPartyAuthProvider
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { UserAvatar } from '../../design-system/MediaPlaceholders.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { AuthPageSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { ImageUploadField } from '../staff/ImageUploadField.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePlatform } from '../../platform/context.js';
import { CustomerAddressesPanel } from './CustomerAddressesPanel.js';
import { useCustomerAuth } from './CustomerAuthContext.js';
import { AccountSecurityAndPrivacyPanels } from './AccountSecurityAndPrivacyPanels.js';
import { PasswordStrengthMeter } from './PasswordStrengthMeter.js';
import { SavedFavoritesSection } from '../favorites/SavedFavoritesSection.js';
import { LoyaltyPage } from '../loyalty/LoyaltyPage.js';

const PHONE_REGEX = /^[+\d][\d\s()-]{5,31}$/;

function getSafeRedirect(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

const AUTH_METHOD_LABELS: Record<AuthMethodType, string> = {
  email: 'Email & Password',
  google: 'Google',
  facebook: 'Facebook',
  telegram: 'Telegram'
};

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.5 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
      />
      <path
        fill="#34A853"
        d="M3.6 7.4l3.2 2.4C7.7 7.8 9.7 6.5 12 6.5c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.8 14.5 2.9 12 2.9 8.2 2.9 5 5 3.6 7.4z"
      />
      <path
        fill="#FBBC05"
        d="M12 21.6c2.5 0 4.6-.8 6.1-2.3l-2.8-2.3c-.8.5-1.9.9-3.3.9-3.8 0-5.1-2.5-5.4-3.7l-3.2 2.5C4.8 19.4 8.1 21.6 12 21.6z"
      />
      <path
        fill="#4285F4"
        d="M21.2 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.4-1.1 2.4-2.1 3.1l2.8 2.3c1.7-1.6 3.1-4 3.1-7.7z"
      />
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"
      />
    </svg>
  );
}

function AuthMethodIcon({ method }: { method: AuthMethodType }) {
  if (method === 'google') return <GoogleIcon />;
  if (method === 'facebook') return <FacebookIcon />;
  if (method === 'telegram') {
    return <Send className="h-3.5 w-3.5 shrink-0" style={{ color: '#229ED9' }} aria-hidden="true" />;
  }
  return (
    <Mail
      className="h-3.5 w-3.5 shrink-0"
      style={{ color: 'var(--text-secondary)' }}
      aria-hidden="true"
    />
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2
      className="px-4 text-[0.75rem] font-semibold uppercase tracking-[0.06em]"
      style={{ color: 'var(--text-secondary)' }}
    >
      {children}
    </h2>
  );
}

function InfoRow({
  label,
  value
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-4 px-4 py-3">
      <span className="shrink-0 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </span>
      <div
        className="min-w-0 text-right text-[0.9375rem] font-medium"
        style={{ color: 'var(--text-primary)' }}
      >
        {value}
      </div>
    </div>
  );
}

function DisclosureRowLink({
  to,
  label,
  value
}: {
  to: string;
  label: string;
  value?: string;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-[48px] items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
    >
      <span className="text-[0.9375rem] font-medium" style={{ color: 'var(--text-primary)' }}>
        {label}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {value ? (
          <span className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {value}
          </span>
        ) : null}
        <ChevronRight
          className="h-4 w-4 shrink-0 opacity-60"
          style={{ color: 'var(--text-secondary)' }}
          aria-hidden="true"
        />
      </span>
    </Link>
  );
}

function LegalSection() {
  return (
    <section aria-label="Legal and compliance" className="space-y-2">
      <SectionLabel>Legal &amp; Compliance</SectionLabel>
      <div
        className="surface-card overflow-hidden rounded-2xl divide-y"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div style={{ borderColor: 'var(--border-subtle)' }}>
          <DisclosureRowLink to={buildMerchantPath('/legal/terms', getActiveMerchantSlug())} label="Terms of Service" />
        </div>
        <div style={{ borderColor: 'var(--border-subtle)' }}>
          <DisclosureRowLink to={buildMerchantPath('/legal/privacy', getActiveMerchantSlug())} label="Privacy Policy" />
        </div>
        <div style={{ borderColor: 'var(--border-subtle)' }}>
          <DisclosureRowLink to={buildMerchantPath('/legal/compliance', getActiveMerchantSlug())} label="Compliance, Cookies & Allergens" />
        </div>
      </div>
    </section>
  );
}

function AccountLinkingSection({
  platform,
  customer,
  onLinked
}: {
  platform: 'web' | 'telegram';
  customer: CustomerDto;
  onLinked: (next: CustomerDto) => Promise<void>;
}) {
  const { showToast } = useToast();
  const [generated, setGenerated] = useState<AccountLinkCodeDto | null>(null);
  const [redeemInput, setRedeemInput] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const isAlreadyLinked = customer.hasWebAccount && customer.hasTelegramAccount;
  const isWebEmailSide = customer.hasWebAccount;

  const generateMutation = useMutation({
    mutationFn: () => api.auth.createLinkCode(),
    onSuccess: (data) => {
      setLinkError(null);
      setGenerated(data);
    },
    onError: (err) => {
      setLinkError(err instanceof ApiClientError ? err.message : 'Unable to generate link code.');
    }
  });

  const redeemMutation = useMutation({
    mutationFn: (code: string) => api.auth.redeemLinkCode(code),
    onSuccess: async (res) => {
      setLinkError(null);
      setRedeemInput('');
      setGenerated(null);
      await onLinked(res.customer);
      showToast('Web and Telegram accounts linked');
    },
    onError: (err) => {
      setLinkError(err instanceof ApiClientError ? err.message : 'Unable to link accounts.');
    }
  });

  const unlinkMutation = useMutation({
    mutationFn: () => api.auth.unlinkTelegram(),
    onSuccess: async (res) => {
      setLinkError(null);
      setGenerated(null);
      await onLinked(res.customer);
      showToast('Telegram account unlinked');
    },
    onError: (err) => {
      setLinkError(err instanceof ApiClientError ? err.message : 'Unable to unlink Telegram.');
    }
  });

  if (isAlreadyLinked) {
    return (
      <section className="space-y-2">
        <SectionLabel>Connected Platforms</SectionLabel>
        <div className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[0.9375rem] font-semibold">
                <CheckCircle2
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--signal-ready)' }}
                  aria-hidden="true"
                />
                <span>{platform === 'web' ? 'Telegram Account Linked' : 'Web Account Linked'}</span>
              </div>
              <p className="text-[0.8125rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {platform === 'web'
                  ? customer.telegramUsername
                    ? `Connected to @${customer.telegramUsername}. Orders and bag stay synced across Web and Telegram.`
                    : 'Connected to your Telegram profile. Orders and bag stay synced across Web and Telegram.'
                  : customer.email
                    ? `Connected to ${customer.email}. Orders and bag stay synced across Telegram and Web.`
                    : 'Connected to your Web account.'}
              </p>
            </div>
          </div>

          {linkError ? <ErrorBanner message={linkError} /> : null}

          {platform === 'web' ? (
            <div className="pt-0.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={unlinkMutation.isPending}
                loadingLabel="Unlinking…"
                onClick={() => unlinkMutation.mutate()}
              >
                Unlink Telegram
              </Button>
            </div>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <SectionLabel>Connected Platforms</SectionLabel>
      <div className="surface-card rounded-2xl p-4 space-y-4">
        <div className="space-y-1">
          <h3 className="text-[0.9375rem] font-semibold">
            {isWebEmailSide ? 'Link Telegram Mini App' : 'Link Web Account'}
          </h3>
          <p className="text-[0.8125rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {isWebEmailSide
              ? 'Sync your bag and order history with the Kampot Coffee Telegram Mini App.'
              : 'Sync your bag and order history with your Kampot Coffee Web email account.'}
          </p>
        </div>

        {linkError ? <ErrorBanner message={linkError} /> : null}

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={generateMutation.isPending}
              loadingLabel="Generating…"
              onClick={() => generateMutation.mutate()}
            >
              Generate Link Code
            </Button>
            {generated?.deepLinkUrl ? (
              <a
                href={generated.deepLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent)'
                }}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open in Telegram</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : null}
          </div>

          {generated ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div>
                <div className="font-mono-ticket text-[1.0625rem] font-bold tracking-wider">
                  {generated.code}
                </div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Valid for 10 minutes. Enter on your{' '}
                  {isWebEmailSide ? 'Telegram Mini App' : 'Web email account'} page.
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard?.writeText(generated.code);
                    showToast('Link code copied');
                  } catch {
                    showToast('Copy the code shown above');
                  }
                }}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy</span>
              </Button>
            </div>
          ) : null}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!redeemInput.trim()) return;
            redeemMutation.mutate(redeemInput.trim());
          }}
          className="space-y-2 border-t pt-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <label htmlFor="redeem-link-code" className="block text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
            {isWebEmailSide
              ? 'Or enter a code from Telegram Mini App'
              : 'Enter a code from Web Account'}
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <input
              id="redeem-link-code"
              type="text"
              value={redeemInput}
              onChange={(e) => setRedeemInput(e.target.value)}
              placeholder="XXXX-XXXX"
              className="min-h-[44px] w-full min-w-0 flex-1 rounded-xl border px-3.5 font-mono-ticket text-[0.875rem] uppercase sm:min-h-[40px]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
            <Button
              type="submit"
              size="sm"
              className="w-full shrink-0 sm:w-auto"
              loading={redeemMutation.isPending}
              loadingLabel="Linking…"
              disabled={redeemInput.trim().length < 6}
            >
              Link Account
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}

type AccountTab = 'account' | 'rewards' | 'addresses' | 'favorites';

function AuthenticatedAccountView({
  platform,
  customer,
  activeTab = 'account',
  onTabChange,
  onLinked,
  onResendVerification,
  onUpdateProfile,
  onRefreshCustomer,
  onLogout
}: {
  platform: 'web' | 'telegram';
  customer: CustomerDto;
  activeTab?: AccountTab;
  onTabChange?: (tab: AccountTab) => void;
  onLinked: (next: CustomerDto) => Promise<void>;
  onResendVerification: () => Promise<void>;
  onUpdateProfile: (payload: { displayName?: string; phone?: string | null; image?: string | null }) => Promise<CustomerDto>;
  onRefreshCustomer: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const navigate = useNavigate();
  const { adapter } = usePlatform();
  const { showToast } = useToast();
  const [resendingVerify, setResendingVerify] = useState(false);
  const [verifySent, setVerifySent] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneInput, setPhoneInput] = useState(customer.phone ?? '');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);
  const [requestingContact, setRequestingContact] = useState(false);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState(customer.image ?? '');
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [syncingProvider, setSyncingProvider] = useState<ThirdPartyAuthProvider | null>(null);

  useEffect(() => {
    setPhoneInput(customer.phone ?? '');
  }, [customer.phone]);

  const hasEmailAuth = customer.authMethods.includes('email');
  const thirdPartyProviders = customer.authMethods.filter(
    (m): m is ThirdPartyAuthProvider => m === 'google' || m === 'facebook' || m === 'telegram'
  );

  const accountTabs: Array<{ id: AccountTab; label: string; icon: typeof User }> = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'rewards', label: 'Rewards & Passes', icon: Award },
    { id: 'addresses', label: 'Addresses', icon: MapPin },
    { id: 'favorites', label: 'Favorites', icon: Heart }
  ];

  async function handleSavePhone(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = phoneInput.trim();
    if (!PHONE_REGEX.test(trimmed)) {
      setPhoneError('Enter a valid phone number (e.g. +855 12 345 678).');
      return;
    }
    setPhoneError(null);
    setSavingPhone(true);
    try {
      await onUpdateProfile({ phone: trimmed });
      setEditingPhone(false);
      showToast('Contact phone number saved');
    } catch (err) {
      setPhoneError(err instanceof ApiClientError ? err.message : 'Unable to save phone number.');
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleShareTelegramPhone() {
    setRequestingContact(true);
    setPhoneError(null);
    try {
      const res = await adapter.requestContact();
      if (res.phoneNumber) {
        await onUpdateProfile({ phone: res.phoneNumber });
        setPhoneInput(res.phoneNumber);
        setEditingPhone(false);
        adapter.triggerHaptic('success');
        showToast('Phone number synced from Telegram');
      } else if (res.shared) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        await onRefreshCustomer();
        setEditingPhone(false);
        adapter.triggerHaptic('success');
        showToast('Phone number synced from Telegram');
      } else {
        showToast('Contact sharing was canceled', 'error');
      }
    } catch (err) {
      setPhoneError(err instanceof ApiClientError ? err.message : 'Unable to import Telegram phone.');
    } finally {
      setRequestingContact(false);
    }
  }

  const signOutAction =
    platform === 'web' ? (
      <button
        type="button"
        onClick={async () => {
          await onLogout();
          showToast('Signed out');
          navigate(buildMerchantPath('/', getActiveMerchantSlug()));
        }}
        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-[0.9375rem] font-semibold transition-colors hover:opacity-90 active:scale-[0.99] cursor-pointer"
        style={{
          backgroundColor: 'var(--signal-danger-bg)',
          color: 'var(--signal-danger)'
        }}
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        <span>Sign Out</span>
      </button>
    ) : (
      <Button
        variant="secondary"
        className="w-full"
        onClick={() => navigate(buildMerchantPath('/', getActiveMerchantSlug()))}
      >
        Back to Menu
      </Button>
    );

  return (
    <div className="w-full py-2">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
        {/* Left Identity & Desktop Navigation Column (Borderless Profile Header) */}
        <div className="space-y-5 lg:col-span-4 lg:sticky lg:top-20">
          <header className="flex flex-col items-center px-2 pt-2 text-center">
            <UserAvatar
              name={customer.displayName}
              src={customer.image}
              fallbackSrc={
                customer.platform === 'web' && customer.image?.startsWith('https://')
                  ? '/api/auth/profile/avatar'
                  : undefined
              }
              className="!h-20 !w-20 !text-[1.625rem]"
            />

            <button
              type="button"
              onClick={() => {
                setAvatarDraft(customer.image ?? '');
                setPhotoModalOpen(true);
              }}
              className="mt-2 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold transition-colors hover:opacity-80 cursor-pointer"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-secondary)'
              }}
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>{customer.image ? 'Change photo' : 'Add photo'}</span>
            </button>

            <div className="mt-3 w-full min-w-0">
              <h1 className="truncate font-display text-[1.375rem] font-bold tracking-tight lg:text-[1.5rem]">
                {platform === 'telegram' ? 'Telegram Account' : customer.displayName}
              </h1>

              <p className="mt-0.5 truncate text-[0.875rem] lg:text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
                {platform === 'telegram'
                  ? customer.telegramUsername
                    ? `${customer.displayName} · @${customer.telegramUsername}`
                    : customer.displayName
                  : customer.email ??
                    (customer.telegramUsername ? `@${customer.telegramUsername}` : 'Kampot Coffee Account')}
              </p>

              {customer.email ? (
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 lg:hidden">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: customer.emailVerified
                        ? 'var(--signal-ready-bg)'
                        : 'var(--signal-preparing-bg)',
                      color: customer.emailVerified
                        ? 'var(--signal-ready)'
                        : 'var(--signal-preparing)'
                    }}
                  >
                    {customer.emailVerified ? (
                      <>
                        <MailCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Verified</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Unverified</span>
                      </>
                    )}
                  </span>
                </div>
              ) : null}
            </div>
          </header>

          {/* Desktop Sidebar Vertical Section Nav */}
          <nav
            aria-label="Account sections desktop"
            className="hidden lg:block surface-card space-y-1 rounded-2xl p-2"
          >
            {accountTabs.map((item) => {
              const Icon = item.icon;
              const selected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange?.(item.id)}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-[0.875rem] font-semibold transition-all cursor-pointer"
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--accent-tint)',
                          color: 'var(--accent-primary)'
                        }
                      : { color: 'var(--text-secondary)' }
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Desktop Sign Out Button */}
          <div className="hidden lg:block">{signOutAction}</div>
        </div>

        {/* Right Details, Rewards, Addresses, Favorites & Legal Column */}
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {/* Mobile Horizontal Tab Switcher */}
          <div
            role="tablist"
            aria-label="Account sections"
            className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto rounded-full border p-1 lg:hidden"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            {accountTabs.map((item) => {
              const Icon = item.icon;
              const selected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onTabChange?.(item.id)}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-all cursor-pointer"
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--bg-surface)',
                          color: 'var(--text-primary)',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
                        }
                      : { color: 'var(--text-secondary)' }
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === 'favorites' ? (
            <div role="tabpanel" aria-label="Saved Favorites">
              <SavedFavoritesSection
                customer={customer}
                compact={false}
                hideWhenEmpty={false}
                title="Saved Favorites"
              />
            </div>
          ) : activeTab === 'rewards' ? (
            <div role="tabpanel" aria-label="Rewards and Passes">
              <LoyaltyPage embedded />
            </div>
          ) : activeTab === 'addresses' ? (
            <div role="tabpanel" aria-label="Delivery Addresses">
              <CustomerAddressesPanel customer={customer} />
            </div>
          ) : (
            <div role="tabpanel" aria-label="Account" className="space-y-6">
              {/* Unverified Email Action Banner */}
          {customer.email && !customer.emailVerified ? (
            <div
              className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
            >
              <p className="min-w-0 flex-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                Verify your email address to secure account recovery.
              </p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={resendingVerify}
                loadingLabel="Sending…"
                onClick={async () => {
                  setResendingVerify(true);
                  try {
                    await onResendVerification();
                    setVerifySent(true);
                    showToast('Verification email sent');
                  } catch (err) {
                    showToast(
                      err instanceof ApiClientError
                        ? err.message
                        : 'Unable to send verification email.',
                      'error'
                    );
                  } finally {
                    setResendingVerify(false);
                  }
                }}
              >
                {verifySent ? 'Verification Email Sent' : 'Resend Verification Email'}
              </Button>
            </div>
          ) : null}

          {/* Account Information Grouped List */}
          <section aria-label="Account information" className="space-y-2">
            <SectionLabel>Account</SectionLabel>
            <div
              className="surface-card overflow-hidden rounded-2xl divide-y"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div style={{ borderColor: 'var(--border-subtle)' }}>
                <InfoRow label="Name" value={customer.displayName} />
              </div>
              {customer.email ? (
                <div style={{ borderColor: 'var(--border-subtle)' }}>
                  <InfoRow
                    label="Email"
                    value={<span className="break-all">{customer.email}</span>}
                  />
                </div>
              ) : null}
              {customer.telegramUsername ? (
                <div style={{ borderColor: 'var(--border-subtle)' }}>
                  <InfoRow label="Telegram" value={`@${customer.telegramUsername}`} />
                </div>
              ) : null}
              <div style={{ borderColor: 'var(--border-subtle)' }}>
                {editingPhone ? (
                  <form onSubmit={(e) => void handleSavePhone(e)} className="space-y-2.5 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="account-phone-input"
                        className="text-[0.875rem] font-medium"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Phone for Barista Calls
                      </label>
                      {platform === 'telegram' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={requestingContact}
                          loadingLabel="Sharing…"
                          onClick={() => void handleShareTelegramPhone()}
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Use Telegram Phone</span>
                        </Button>
                      ) : null}
                    </div>
                    <input
                      id="account-phone-input"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phoneInput}
                      onChange={(e) => {
                        setPhoneInput(e.target.value);
                        if (phoneError) setPhoneError(null);
                      }}
                      placeholder="+855 12 345 678"
                      className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: phoneError ? 'var(--signal-danger)' : 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                    {phoneError ? (
                      <p className="text-[0.8125rem]" style={{ color: 'var(--signal-danger)' }}>
                        {phoneError}
                      </p>
                    ) : (
                      <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Used only if a barista needs to call about your pickup order.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingPhone(false);
                          setPhoneInput(customer.phone ?? '');
                          setPhoneError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        loading={savingPhone}
                        loadingLabel="Saving…"
                      >
                        Save Phone
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex min-h-[48px] items-center justify-between gap-3 px-4 py-3">
                    <span className="shrink-0 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
                      Phone
                    </span>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span
                        className="text-[0.9375rem] font-medium"
                        style={{ color: customer.phone ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                      >
                        {customer.phone ?? 'Not added'}
                      </span>
                      {platform === 'telegram' && !customer.phone ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={requestingContact}
                          loadingLabel="Sharing…"
                          onClick={() => void handleShareTelegramPhone()}
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Use Telegram Phone</span>
                        </Button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setEditingPhone(true)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:min-h-[36px] sm:px-3"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{customer.phone ? 'Edit' : 'Add'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {customer.authMethods.length > 0 ? (
                <div style={{ borderColor: 'var(--border-subtle)' }}>
                  <InfoRow
                    label="Sign-In"
                    value={
                      <span className="inline-flex flex-wrap justify-end gap-2">
                        {customer.authMethods.map((method) => (
                          <span
                            key={method}
                            className="inline-flex items-center gap-1.5 text-[0.875rem]"
                          >
                            <AuthMethodIcon method={method} />
                            <span>{AUTH_METHOD_LABELS[method]}</span>
                          </span>
                        ))}
                      </span>
                    }
                  />
                </div>
              ) : null}
              {platform === 'web' && hasEmailAuth ? (
                <div style={{ borderColor: 'var(--border-subtle)' }}>
                  <DisclosureRowLink to={buildMerchantPath('/auth/forgot-password', getActiveMerchantSlug())} label="Password" value="Reset" />
                </div>
              ) : null}
            </div>
          </section>

          {/* Cross-Platform Account Linking */}
          <AccountLinkingSection
            platform={platform}
            customer={customer}
            onLinked={onLinked}
          />

          {/* Domain 1: Multi-business memberships, TOTP MFA, Active Sessions & Privacy Controls */}
          <AccountSecurityAndPrivacyPanels
            customer={customer}
            onRefreshCustomer={onRefreshCustomer}
          />

          {/* Legal & Compliance */}
          <LegalSection />
            </div>
          )}

          {/* Mobile Sign Out Footer (strictly in Account tab on mobile) */}
          {activeTab === 'account' ? (
            <div className="pt-2 lg:hidden">{signOutAction}</div>
          ) : null}
        </div>
      </div>

      <ModalDialog
        open={photoModalOpen}
        onOpenChange={setPhotoModalOpen}
        title="Profile Picture"
        description="Upload a photo to personalize your Kampot Coffee account."
      >
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingPhoto(true);
            try {
              await onUpdateProfile({ image: avatarDraft.trim() || '' });
              setPhotoModalOpen(false);
              showToast('Profile picture updated');
            } catch (err) {
              showToast(
                err instanceof ApiClientError ? err.message : 'Unable to save profile picture.',
                'error'
              );
            } finally {
              setSavingPhoto(false);
            }
          }}
        >
          <ImageUploadField
            label="Profile Picture"
            value={avatarDraft}
            onChange={setAvatarDraft}
          />
          {thirdPartyProviders.length > 0 ? (
            <div
              className="space-y-2 rounded-xl border p-3"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-subtle)'
              }}
            >
              <div
                className="text-[0.75rem] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                Import from connected third-party account
              </div>
              <div className="flex flex-wrap gap-2">
                {thirdPartyProviders.map((provider) => (
                  <Button
                    key={provider}
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={syncingProvider === provider}
                    loadingLabel={`Querying ${AUTH_METHOD_LABELS[provider]}…`}
                    disabled={syncingProvider !== null || savingPhoto}
                    onClick={async () => {
                      setSyncingProvider(provider);
                      try {
                        const res = await api.auth.syncThirdPartyPicture(provider);
                        if (!res.imageUrl) {
                          showToast(
                            `No profile picture is available from your ${AUTH_METHOD_LABELS[provider]} account.`,
                            'error'
                          );
                          return;
                        }
                        setAvatarDraft(res.imageUrl);
                        await onLinked(res.customer);
                        setPhotoModalOpen(false);
                        showToast(`Profile picture synced from ${AUTH_METHOD_LABELS[provider]}`);
                      } catch (err) {
                        showToast(
                          err instanceof ApiClientError
                            ? err.message
                            : `Unable to query ${AUTH_METHOD_LABELS[provider]} profile picture.`,
                          'error'
                        );
                      } finally {
                        setSyncingProvider(null);
                      }
                    }}
                  >
                    <AuthMethodIcon method={provider} />
                    <span>Sync {AUTH_METHOD_LABELS[provider]} Photo</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPhotoModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingPhoto} disabled={syncingProvider !== null}>
              Save Photo
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function AuthPage() {
  const navigate = useNavigate();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const [searchParams, setSearchParams] = useSearchParams();
  const { isTelegram } = usePlatform();
  const {
    customer,
    isLoading: authLoading,
    login,
    register,
    signInWithSocial,
    resendVerificationEmail,
    logout,
    refreshCustomer,
    continueAsGuest,
    applyLinkedCustomer,
    updateProfile
  } = useCustomerAuth();
  const { showToast } = useToast();

  const rawRedirect = searchParams.get('redirect');
  const rawTab = searchParams.get('tab');
  const activeTab: AccountTab =
    rawTab === 'favorites' || rawTab === 'rewards' || rawTab === 'addresses'
      ? rawTab
      : 'account';
  const redirectTo = toTenant(
    rawRedirect
      ? getSafeRedirect(rawRedirect)
      : activeTab !== 'account'
        ? `/auth?tab=${activeTab}`
        : '/'
  );
  const verifiedParam = searchParams.get('verified') === '1';

  function handleTabChange(nextTab: AccountTab) {
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'account') {
      next.delete('tab');
    } else {
      next.set('tab', nextTab);
    }
    setSearchParams(next, { replace: true });
  }

  const providersQuery = useQuery({
    queryKey: ['auth-providers'],
    queryFn: () => api.auth.providers(),
    staleTime: 60_000,
    enabled: !isTelegram
  });

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [otpStep, setOtpStep] = useState<'idle' | 'sent'>('idle');
  const [otpEmail, setOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpPending, setOtpPending] = useState(false);
  const [guestPending, setGuestPending] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [socialPending, setSocialPending] = useState<'google' | 'facebook' | 'telegram' | null>(null);
  const [tgLoginSession, setTgLoginSession] = useState<TelegramLoginRequestDto | null>(null);

  useEffect(() => {
    if (verifiedParam) {
      showToast('Email address verified');
      void refreshCustomer();
      const next = new URLSearchParams(searchParams);
      next.delete('verified');
      setSearchParams(next, { replace: true });
    }
  }, [verifiedParam, refreshCustomer, searchParams, setSearchParams, showToast]);

  useEffect(() => {
    if (!tgLoginSession) return;

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.auth.pollTelegramLogin(tgLoginSession.loginToken);
        if (cancelled) return;
        if (res.status === 'authenticated' && res.customer) {
          setTgLoginSession(null);
          await applyLinkedCustomer(res.customer);
          showToast('Signed in with Telegram');
          navigate(redirectTo, { replace: true });
        }
      } catch (err) {
        if (cancelled) return;
        setTgLoginSession(null);
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Telegram sign-in request expired. Please try again.'
        );
      }
    };

    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [tgLoginSession, applyLinkedCustomer, navigate, redirectTo, showToast]);

  if (authLoading && !customer) {
    return <AuthPageSkeleton />;
  }

  if (isTelegram) {
    if (customer) {
      return (
        <AuthenticatedAccountView
          platform="telegram"
          customer={customer}
          activeTab={activeTab}
          onTabChange={handleTabChange}
          onLinked={applyLinkedCustomer}
          onResendVerification={resendVerificationEmail}
          onUpdateProfile={updateProfile}
          onRefreshCustomer={refreshCustomer}
          onLogout={logout}
        />
      );
    }

    return (
      <div className="mx-auto max-w-lg space-y-6 py-2">
        <div className="surface-card rounded-2xl p-5 space-y-4">
          <div className="space-y-1">
            <h1 className="font-display text-[1.25rem] font-semibold">Telegram Account</h1>
            <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              Signed in automatically via Telegram as Guest.
            </p>
          </div>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => navigate(buildMerchantPath('/', getActiveMerchantSlug()))}
          >
            Back to Menu
          </Button>
        </div>
        <section aria-label="Rewards and loyalty" className="space-y-2">
          <SectionLabel>Rewards &amp; Passes</SectionLabel>
          <div className="surface-card overflow-hidden rounded-2xl">
            <DisclosureRowLink to={toTenant('/rewards')} label="Kampot Rewards & Drink Passes" value="View" />
          </div>
        </section>
        <LegalSection />
      </div>
    );
  }

  if (customer) {
    return (
      <AuthenticatedAccountView
        platform="web"
        customer={customer}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onLinked={applyLinkedCustomer}
        onResendVerification={resendVerificationEmail}
        onUpdateProfile={updateProfile}
        onRefreshCustomer={refreshCustomer}
        onLogout={logout}
      />
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'register') {
      const strength = validatePasswordStrength(password, { email });
      if (!strength.ok) {
        setError(strength.message);
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }
    const trimmedPhone = phone.trim();
    if (mode === 'register' && trimmedPhone.length > 0 && !PHONE_REGEX.test(trimmedPhone)) {
      setError('Enter a valid phone number (e.g. +855 12 345 678).');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login({ email: email.trim(), password });
      } else {
        await register({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
          ...(trimmedPhone ? { phone: trimmedPhone } : {})
        });
      }
      showToast(mode === 'login' ? 'Signed in' : 'Account created');
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSocial(provider: 'google' | 'facebook') {
    setError(null);
    setSocialPending(provider);
    try {
      await signInWithSocial(provider, redirectTo);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to start social sign-in.');
      setSocialPending(null);
    }
  }

  async function handleTelegramWebSignIn() {
    setError(null);
    setSocialPending('telegram');
    try {
      const session = await api.auth.requestTelegramLogin();
      setTgLoginSession(session);
      if (typeof window !== 'undefined') {
        window.open(session.deepLinkUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to start Telegram sign-in.');
    } finally {
      setSocialPending(null);
    }
  }

  const hasGoogle = Boolean(providersQuery.data?.google);
  const hasFacebook = Boolean(providersQuery.data?.facebook);
  const hasTelegramBot = Boolean(providersQuery.data?.telegramBotUsername);
  const hasSocialProviders = hasTelegramBot || hasGoogle || hasFacebook;

  return (
    <div className="mx-auto max-w-[400px] space-y-6 py-4">
      <div className="space-y-1.5 text-center">
        <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
          {mode === 'login' ? 'Sign In' : 'Create Account'}
        </h1>
        <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          Save your bag and track pickup orders across devices.
        </p>
      </div>

      <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div
          className="grid grid-cols-2 rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setPassword('');
              setConfirmPassword('');
              setError(null);
            }}
            className="min-h-[38px] rounded-full text-[0.875rem] font-semibold transition-colors cursor-pointer"
            style={{
              backgroundColor: mode === 'login' ? 'var(--bg-surface)' : 'transparent',
              color: mode === 'login' ? 'var(--text-primary)' : 'var(--text-secondary)'
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setPassword('');
              setConfirmPassword('');
              setError(null);
            }}
            className="min-h-[38px] rounded-full text-[0.875rem] font-semibold transition-colors cursor-pointer"
            style={{
              backgroundColor: mode === 'register' ? 'var(--bg-surface)' : 'transparent',
              color: mode === 'register' ? 'var(--text-primary)' : 'var(--text-secondary)'
            }}
          >
            Create Account
          </button>
        </div>

        {error ? <ErrorBanner message={error} /> : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {mode === 'register' ? (
            <>
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="block text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Display Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  maxLength={80}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auth-phone" className="block text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Phone Number <span className="font-normal">(for barista order calls)</span>
                </label>
                <input
                  id="auth-phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={32}
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+855 12 345 678"
                  className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
            </>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="auth-password" className="block text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                Password
              </label>
              {mode === 'login' ? (
                <Link
                  to={buildMerchantPath('/auth/forgot-password', getActiveMerchantSlug())}
                  className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Forgot password?
                </Link>
              ) : null}
            </div>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? PASSWORD_MIN_LENGTH : undefined}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === 'register' ? `At least ${PASSWORD_MIN_LENGTH} characters` : 'Your password'
                }
                className="min-h-[44px] w-full rounded-xl border pl-3.5 pr-11 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {mode === 'register' ? <PasswordStrengthMeter password={password} email={email} /> : null}
          </div>

          {mode === 'register' ? (
            <div className="space-y-1.5">
              <label
                htmlFor="auth-confirm-password"
                className="block text-[0.8125rem] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Confirm Password
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={PASSWORD_MIN_LENGTH}
                maxLength={PASSWORD_MAX_LENGTH}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          ) : null}

          <Button
            type="submit"
            className="w-full"
            loading={submitting}
            loadingLabel={mode === 'login' ? 'Signing In…' : 'Creating Account…'}
          >
            {mode === 'login' ? 'Sign In' : 'Create Account'}
          </Button>
        </form>

        {hasSocialProviders ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              <div className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
              <span>or</span>
              <div className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
            </div>

            <div className="space-y-2.5">
              {hasTelegramBot ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  loading={socialPending === 'telegram'}
                  loadingLabel="Opening Telegram…"
                  disabled={socialPending !== null}
                  onClick={() => void handleTelegramWebSignIn()}
                >
                  <Send className="h-4 w-4" style={{ color: '#229ED9' }} aria-hidden="true" />
                  <span>Continue with Telegram</span>
                </Button>
              ) : null}

              {hasGoogle ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  loading={socialPending === 'google'}
                  loadingLabel="Redirecting to Google…"
                  disabled={socialPending !== null}
                  onClick={() => void handleSocial('google')}
                >
                  <GoogleIcon />
                  <span>Continue with Google</span>
                </Button>
              ) : null}

              {hasFacebook ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  loading={socialPending === 'facebook'}
                  loadingLabel="Redirecting to Facebook…"
                  disabled={socialPending !== null}
                  onClick={() => void handleSocial('facebook')}
                >
                  <FacebookIcon />
                  <span>Continue with Facebook</span>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Email OTP & Guest Checkout (No Apple Sign-In) */}
        <div
          className="space-y-3 border-t pt-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[0.8125rem] font-semibold">
            Sign in with 6-Digit Email OTP
          </div>
          {otpStep === 'idle' ? (
            <div className="flex gap-2">
              <input
                type="email"
                placeholder="Email for 6-digit OTP"
                value={otpEmail}
                onChange={(e) => setOtpEmail(e.target.value)}
                className="min-h-[40px] flex-1 rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={otpPending}
                disabled={!otpEmail.trim()}
                onClick={async () => {
                  setOtpPending(true);
                  try {
                    await api.auth.sendOtp({ email: otpEmail.trim(), purpose: 'login' });
                    setOtpStep('sent');
                    showToast('Verification code sent to your email.');
                  } catch (err) {
                    showToast(err instanceof ApiClientError ? err.message : 'Unable to send OTP.', 'error');
                  } finally {
                    setOtpPending(false);
                  }
                }}
              >
                Send OTP
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={6}
                placeholder="6-digit OTP code"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className="min-h-[40px] flex-1 rounded-xl border px-3 font-mono text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <Button
                type="button"
                size="sm"
                loading={otpPending}
                onClick={async () => {
                  setOtpPending(true);
                  try {
                    await api.auth.verifyOtp({ email: otpEmail.trim(), code: otpCode.trim() });
                    await refreshCustomer();
                    showToast('Signed in via Email OTP');
                    navigate(redirectTo, { replace: true });
                  } catch (err) {
                    showToast(err instanceof ApiClientError ? err.message : 'Invalid OTP code.', 'error');
                  } finally {
                    setOtpPending(false);
                  }
                }}
              >
                Verify OTP
              </Button>
            </div>
          )}

          <Button
            type="button"
            variant="secondary"
            className="w-full"
            loading={guestPending}
            onClick={async () => {
              setGuestPending(true);
              try {
                await continueAsGuest({ displayName: 'Guest' });
                showToast('Continuing as guest');
                navigate(redirectTo, { replace: true });
              } catch (err) {
                showToast(err instanceof ApiClientError ? err.message : 'Unable to start guest session.', 'error');
              } finally {
                setGuestPending(false);
              }
            }}
          >
            Continue as Guest
          </Button>
        </div>
      </div>

      <p
        className="px-4 text-center text-[0.75rem] leading-relaxed"
        style={{ color: 'var(--text-secondary)' }}
      >
        By continuing, you agree to Kampot Coffee&rsquo;s{' '}
        <Link
          to={toTenant('/legal/terms')}
          className="underline underline-offset-4"
        >
          Terms of Service
        </Link>
        ,{' '}
        <Link
          to={toTenant('/legal/privacy')}
          className="underline underline-offset-4"
        >
          Privacy Policy
        </Link>
        , and{' '}
        <Link
          to={toTenant('/legal/compliance')}
          className="underline underline-offset-4"
        >
          Compliance &amp; Allergens
        </Link>
        .
      </p>

      <ModalDialog
        open={Boolean(tgLoginSession)}
        onOpenChange={(open) => {
          if (!open) setTgLoginSession(null);
        }}
        title="Sign In with Telegram"
        description="Tap Start and then Approve Sign-In in Telegram to verify your login and enable live order alerts."
        maxWidthClass="max-w-md"
      >
        {tgLoginSession ? (
          <div className="space-y-4">
            <div
              className="flex items-center gap-3 rounded-2xl border p-4"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              <Loader2
                className="h-5 w-5 shrink-0 animate-spin"
                style={{ color: 'var(--accent-primary)' }}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <div className="text-[0.9375rem] font-semibold">
                  Waiting for Telegram confirmation…
                </div>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Approve in @{tgLoginSession.botUsername} and return here — this page signs in automatically.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <a
                href={tgLoginSession.deepLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[0.9375rem] font-semibold transition-opacity hover:opacity-95"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent)'
                }}
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>Open @{tgLoginSession.botUsername} in Telegram</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
              </a>
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setTgLoginSession(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
