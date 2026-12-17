import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  Bot,
  Coins,
  Flame,
  LayoutGrid,
  MapPin,
  Pencil,
  Plug,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  Store,
  Truck,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router';
import type { PickupLocationDto, SupportedCurrency, SupportedLocale } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ToggleSwitch } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { Skeleton, StaffSettingsSkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import {
  StaffMetricCard,
  StaffPageHeader,
  StaffSubTabs
} from '../../design-system/StaffLayoutPrimitives.js';
import { StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { hasAnyStaffPermission, hasStaffPermission } from './reportingUiHelpers.js';

type SettingsPane = 'all' | 'brand' | 'payments' | 'operations' | 'integrations' | 'branches';

function SettingsRouterLink({
  to,
  className,
  style,
  children
}: {
  to: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className} style={style}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className} style={style}>
      {children}
    </a>
  );
}

export function StaffSettingsPage() {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const merchantSlug = getActiveMerchantSlug();

  const canReadSettings = hasAnyStaffPermission(staff, [
    'merchant.settings.read',
    'merchant.branches.manage',
    'merchant.exchange_rates.manage'
  ]);
  const canWriteSettings = hasStaffPermission(staff, 'merchant.settings.write');
  const canManageBranches = hasStaffPermission(staff, 'merchant.branches.manage');
  const canManageRates = hasAnyStaffPermission(staff, [
    'merchant.exchange_rates.manage',
    'merchant.settings.write'
  ]);
  const canReadIntegrations = hasAnyStaffPermission(staff, [
    'merchant.integrations.read',
    'merchant.settings.read'
  ]);

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    enabled: canReadSettings
  });

  const cutluyUsageQuery = useQuery({
    queryKey: ['cutluy-usage'],
    queryFn: () => api.payments.cutluyUsage(),
    enabled: canReadSettings && canReadIntegrations,
    staleTime: 30_000
  });

  const exchangeRatesQuery = useQuery({
    queryKey: ['staff-exchange-rates'],
    queryFn: () => api.staffUsers.exchangeRates(),
    enabled: canReadSettings && canManageRates,
    staleTime: 30_000
  });

  const loyaltyConfigQuery = useQuery({
    queryKey: ['staff-loyalty-config'],
    queryFn: () => api.staffLoyalty.getConfig(),
    enabled:
      canReadSettings &&
      hasAnyStaffPermission(staff, ['merchant.settings.read', 'catalog.promotions.manage']),
    staleTime: 30_000
  });

  const deliveryConfigQuery = useQuery({
    queryKey: ['staff-delivery-config'],
    queryFn: () => api.staffDelivery.getConfig(),
    enabled:
      canReadSettings &&
      hasAnyStaffPermission(staff, ['delivery.config.read', 'delivery.config.manage']),
    staleTime: 30_000
  });

  const opsSignoffQuery = useQuery({
    queryKey: ['staff-ops-signoff'],
    queryFn: () => api.staffOps.getSignoff(),
    enabled:
      canReadSettings &&
      hasAnyStaffPermission(staff, ['ops.payroll.manage', 'ops.schedules.manage']),
    staleTime: 30_000
  });

  const [activePane, setActivePane] = useState<SettingsPane>('all');
  const [branchSearch, setBranchSearch] = useState('');
  const [branchDistrictFilter, setBranchDistrictFilter] = useState('all');
  const [branchStatusFilter, setBranchStatusFilter] = useState<'all' | 'open' | 'closed'>('all');
  const branchesScrollRootRef = useRef<HTMLDivElement | null>(null);

  // Store & Brand fields
  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupInstructions, setPickupInstructions] = useState('');
  const [operatingHoursText, setOperatingHoursText] = useState('');
  const [defaultLocale, setDefaultLocale] = useState<SupportedLocale>('en');
  const [checkoutCurrencies, setCheckoutCurrencies] = useState<SupportedCurrency[]>(['USD', 'KHR']);
  const [isOpen, setIsOpen] = useState(true);
  const [confirmPauseOpen, setConfirmPauseOpen] = useState(false);

  // Exchange Rate draft
  const [khrRateDraft, setKhrRateDraft] = useState('4100');
  const [khrRoundingDraft, setKhrRoundingDraft] = useState('100');

  // Branch Capacity quick control
  const [capacityBranchId, setCapacityBranchId] = useState<string>('');
  const [maxConcurrentOrdersDraft, setMaxConcurrentOrdersDraft] = useState('15');
  const [baseLeadTimeDraft, setBaseLeadTimeDraft] = useState('8');

  // Edit / Create Branch modals
  const [editingLocation, setEditingLocation] = useState<PickupLocationDto | null>(null);
  const [branchName, setBranchName] = useState('');
  const [branchDistrict, setBranchDistrict] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchHours, setBranchHours] = useState('');
  const [branchInstructions, setBranchInstructions] = useState('');
  const [branchIsOpen, setBranchIsOpen] = useState(true);
  const [branchError, setBranchError] = useState<string | null>(null);

  const [createBranchOpen, setCreateBranchOpen] = useState(false);
  const [newBranchSlug, setNewBranchSlug] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchDistrict, setNewBranchDistrict] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchHours, setNewBranchHours] = useState('Mon-Sun: 6:30 AM - 8:30 PM');
  const [newBranchInstructions, setNewBranchInstructions] = useState('Collect at the main counter.');

  useEffect(() => {
    const s = storeQuery.data?.store;
    if (s) {
      setStoreName(s.storeName);
      setTagline(s.tagline);
      setPickupAddress(s.pickupAddress ?? '');
      setPickupInstructions(s.pickupInstructions ?? '');
      setOperatingHoursText(s.operatingHoursText ?? '');
      setDefaultLocale(s.defaultLocale === 'kh' ? 'kh' : 'en');
      setCheckoutCurrencies(
        s.checkoutCurrencies && s.checkoutCurrencies.length > 0
          ? s.checkoutCurrencies
          : ['USD', 'KHR']
      );
      setIsOpen(s.isOpen);
      if (s.exchangeRateKhrPerUsd) {
        setKhrRateDraft(String(s.exchangeRateKhrPerUsd));
      }
      if (s.khrRoundingStep) {
        setKhrRoundingDraft(String(s.khrRoundingStep));
      }
    }
  }, [storeQuery.data?.store]);

  const locations = storeQuery.data?.locations ?? [];
  useEffect(() => {
    if (!capacityBranchId && locations.length > 0) {
      setCapacityBranchId(locations[0]!.id);
    }
  }, [capacityBranchId, locations]);

  const branchCapacityQuery = useQuery({
    queryKey: ['staff-capacity', capacityBranchId || 'none'],
    queryFn: () => api.staffCapacity.get(capacityBranchId),
    enabled: Boolean(capacityBranchId) && canReadSettings,
    staleTime: 15_000
  });

  useEffect(() => {
    const cap = branchCapacityQuery.data?.capacity;
    if (cap) {
      setMaxConcurrentOrdersDraft(String(cap.maxConcurrentOrders));
      setBaseLeadTimeDraft(String(cap.baseLeadTimeMinutes));
    }
  }, [branchCapacityQuery.data?.capacity]);

  const districts = useMemo(() => {
    const set = new Set<string>();
    for (const loc of locations) {
      if (loc.district) set.add(loc.district);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [locations]);

  const filteredLocations = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    return locations.filter((loc) => {
      if (branchDistrictFilter !== 'all' && loc.district !== branchDistrictFilter) return false;
      if (branchStatusFilter === 'open' && !loc.isOpen) return false;
      if (branchStatusFilter === 'closed' && loc.isOpen) return false;
      if (!q) return true;
      return (
        loc.name.toLowerCase().includes(q) ||
        loc.district.toLowerCase().includes(q) ||
        loc.address.toLowerCase().includes(q)
      );
    });
  }, [locations, branchSearch, branchDistrictFilter, branchStatusFilter]);

  const openBranchCount = useMemo(() => locations.filter((l) => l.isOpen).length, [locations]);

  const branchesScroll = useInfiniteScroll(filteredLocations, {
    initialCount: 10,
    step: 10,
    scrollRootRef: activePane === 'all' ? branchesScrollRootRef : undefined,
    resetKey: `${activePane}:${branchDistrictFilter}:${branchStatusFilter}:${branchSearch.trim().toLowerCase()}`
  });

  const updateStoreMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.store.update>[0]) => api.store.update(payload),
    onSuccess: (res) => {
      qc.setQueryData(
        ['store'],
        (prev: { store: typeof res.store; locations: PickupLocationDto[] } | undefined) => ({
          store: res.store,
          locations: prev?.locations ?? []
        })
      );
      showToast('Store settings saved');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Save failed.', 'error');
    }
  });

  const updateExchangeRateMutation = useMutation({
    mutationFn: () => {
      const rate = Number.parseInt(khrRateDraft, 10);
      const roundingStep = Number.parseInt(khrRoundingDraft, 10);
      if (!Number.isFinite(rate) || rate < 1000 || rate > 10000) {
        throw new Error('Exchange rate must be between 1,000 and 10,000 KHR per USD.');
      }
      return api.staffUsers.setExchangeRate({
        fromCurrency: 'USD',
        toCurrency: 'KHR',
        rate,
        roundingStep: Number.isFinite(roundingStep) && roundingStep > 0 ? roundingStep : 100
      });
    },
    onSuccess: async () => {
      showToast('USD → KHR exchange rate updated');
      await qc.invalidateQueries({ queryKey: ['staff-exchange-rates'] });
      await qc.invalidateQueries({ queryKey: ['store'] });
    },
    onError: (err) => {
      showToast(
        err instanceof Error ? err.message : 'Unable to update exchange rate.',
        'error'
      );
    }
  });

  const updateBranchCapacityMutation = useMutation({
    mutationFn: () =>
      api.staffCapacity.update(capacityBranchId, {
        maxConcurrentOrders: Math.max(1, Number.parseInt(maxConcurrentOrdersDraft, 10) || 15),
        baseLeadTimeMinutes: Math.max(1, Number.parseInt(baseLeadTimeDraft, 10) || 8)
      }),
    onSuccess: async () => {
      showToast('Branch KDS capacity limits updated');
      await qc.invalidateQueries({ queryKey: ['staff-capacity', capacityBranchId] });
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update capacity settings.',
        'error'
      );
    }
  });

  const toggleLocationMutation = useMutation({
    mutationFn: ({ id, isOpen: nextOpen }: { id: string; isOpen: boolean }) =>
      api.locations.update(id, { isOpen: nextOpen }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['store'] });
      showToast(`${res.location.name} is now ${res.location.isOpen ? 'Open' : 'Closed'}`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update location.', 'error');
    }
  });

  const updateLocationMutation = useMutation({
    mutationFn: ({
      id,
      payload
    }: {
      id: string;
      payload: Parameters<typeof api.locations.update>[1];
    }) => api.locations.update(id, payload),
    onSuccess: (res) => {
      setEditingLocation(null);
      setBranchError(null);
      void qc.invalidateQueries({ queryKey: ['store'] });
      showToast(`Saved ${res.location.name}`);
    },
    onError: (err) => {
      setBranchError(err instanceof ApiClientError ? err.message : 'Unable to save branch.');
    }
  });

  const createLocationMutation = useMutation({
    mutationFn: () =>
      api.locations.create({
        slug: newBranchSlug.trim().toLowerCase(),
        name: newBranchName.trim(),
        district: newBranchDistrict.trim(),
        address: newBranchAddress.trim(),
        pickupInstructions: newBranchInstructions.trim(),
        operatingHoursText: newBranchHours.trim(),
        isOpen: true
      }),
    onSuccess: (res) => {
      setCreateBranchOpen(false);
      setNewBranchSlug('');
      setNewBranchName('');
      setNewBranchDistrict('');
      setNewBranchAddress('');
      void qc.invalidateQueries({ queryKey: ['store'] });
      showToast(`Created branch ${res.location.name}`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to create branch.', 'error');
    }
  });

  function openEditBranch(loc: PickupLocationDto) {
    setEditingLocation(loc);
    setBranchName(loc.name);
    setBranchDistrict(loc.district);
    setBranchAddress(loc.address);
    setBranchHours(loc.operatingHoursText);
    setBranchInstructions(loc.pickupInstructions);
    setBranchIsOpen(loc.isOpen);
    setBranchError(null);
  }

  const syncTelegramCommandsMutation = useMutation({
    mutationFn: () => api.staffTelegram.syncCommands(),
    onSuccess: (res) => {
      showToast(`Synced ${res.commands.length} Telegram Bot commands`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Telegram sync failed.', 'error');
    }
  });

  if (!canReadSettings) {
    return (
      <ErrorBanner
        title="Settings access required"
        message="You need merchant.settings.read or merchant.branches.manage permission to view store configuration."
      />
    );
  }

  if (storeQuery.isLoading) {
    return <StaffSettingsSkeleton />;
  }

  const panes = [
    { id: 'all' as const, label: 'All Settings', icon: LayoutGrid },
    { id: 'brand' as const, label: 'Brand & Storefront', icon: Store },
    { id: 'payments' as const, label: 'Currency & Payments', icon: Coins },
    { id: 'operations' as const, label: 'Operations & Loyalty', icon: ShieldCheck },
    { id: 'integrations' as const, label: 'CutLuy & Bot', icon: QrCode },
    { id: 'branches' as const, label: `Branches (${locations.length})`, icon: MapPin }
  ];

  const brandSection = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        updateStoreMutation.mutate({
          storeName: storeName.trim(),
          tagline: tagline.trim(),
          pickupAddress: pickupAddress.trim(),
          pickupInstructions: pickupInstructions.trim(),
          operatingHoursText: operatingHoursText.trim(),
          defaultLocale,
          isOpen
        });
      }}
      className="surface-card space-y-5 rounded-3xl p-5"
    >
      <div
        className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <div className="font-semibold">Storewide Ordering</div>
          <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {isOpen
              ? 'Active. Individual branch Open/Closed status controls checkout availability.'
              : 'Paused. Checkout is temporarily disabled across every branch on Web and Telegram.'}
          </div>
        </div>
        <Button
          type="button"
          variant={isOpen ? 'destructive' : 'primary'}
          size="sm"
          disabled={!canWriteSettings}
          onClick={() => {
            if (isOpen) {
              setConfirmPauseOpen(true);
            } else {
              setIsOpen(true);
              updateStoreMutation.mutate({ isOpen: true });
            }
          }}
        >
          {isOpen ? 'Pause All Ordering' : 'Resume Ordering'}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="store-name" className="block text-[0.8125rem] font-semibold">
            Brand Name
          </label>
          <input
            id="store-name"
            type="text"
            required
            disabled={!canWriteSettings}
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="store-tagline" className="block text-[0.8125rem] font-semibold">
            Storefront Tagline
          </label>
          <input
            id="store-tagline"
            type="text"
            required
            disabled={!canWriteSettings}
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="store-pickup-address" className="block text-[0.8125rem] font-semibold">
            Flagship Pickup Address
          </label>
          <input
            id="store-pickup-address"
            type="text"
            disabled={!canWriteSettings}
            value={pickupAddress}
            onChange={(e) => setPickupAddress(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="store-hours" className="block text-[0.8125rem] font-semibold">
            Default Operating Hours
          </label>
          <input
            id="store-hours"
            type="text"
            disabled={!canWriteSettings}
            value={operatingHoursText}
            onChange={(e) => setOperatingHoursText(e.target.value)}
            placeholder="Mon–Sun: 6:30 AM – 8:30 PM"
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="store-pickup-instructions" className="block text-[0.8125rem] font-semibold">
            Default Pickup Counter Instructions
          </label>
          <input
            id="store-pickup-instructions"
            type="text"
            disabled={!canWriteSettings}
            value={pickupInstructions}
            onChange={(e) => setPickupInstructions(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <div className="text-[0.8125rem] font-semibold">Default Storefront Language</div>
          <div
            className="inline-flex rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="group"
            aria-label="Default storefront locale"
          >
            {(
              [
                { id: 'en', label: 'English (EN)' },
                { id: 'kh', label: 'ភាសាខ្មែរ (KH)' }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!canWriteSettings}
                aria-pressed={defaultLocale === opt.id}
                onClick={() => setDefaultLocale(opt.id)}
                className="min-h-[32px] cursor-pointer rounded-full px-3.5 text-[0.75rem] font-semibold transition-all"
                style={{
                  backgroundColor: defaultLocale === opt.id ? 'var(--bg-surface)' : 'transparent',
                  color: defaultLocale === opt.id ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {canWriteSettings ? (
        <div className="flex justify-end">
          <Button
            type="submit"
            loading={updateStoreMutation.isPending}
            loadingLabel="Saving…"
          >
            Save Brand Settings
          </Button>
        </div>
      ) : null}
    </form>
  );

  const paymentsSection = (
    <section className="surface-card space-y-5 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
          >
            <Coins className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-[1rem] font-semibold">Currency &amp; Dual-Display Pricing</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Control checkout currencies (USD / KHR) and live Bakong exchange rate conversion.
            </p>
          </div>
        </div>
        <span
          className="tabular-nums rounded-full px-3 py-1 text-[0.75rem] font-semibold"
          style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
        >
          $1 USD = {khrRateDraft || '4100'} ៛
        </span>
      </div>

      {/* Accepted Checkout Currencies */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
      >
        <div>
          <div className="text-[0.875rem] font-semibold">Checkout Currencies</div>
          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            Enable Khmer Riel (KHR) dual totals alongside US Dollar (USD).
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(['USD', 'KHR'] as const).map((curr) => {
            const active = checkoutCurrencies.includes(curr);
            const isLockedUsd = curr === 'USD';
            return (
              <button
                key={curr}
                type="button"
                disabled={!canWriteSettings || isLockedUsd}
                onClick={() => {
                  const next = active
                    ? checkoutCurrencies.filter((c) => c !== curr)
                    : [...checkoutCurrencies, curr];
                  const normalized: SupportedCurrency[] = next.length > 0 ? next : ['USD'];
                  setCheckoutCurrencies(normalized);
                  updateStoreMutation.mutate({ checkoutCurrencies: normalized });
                }}
                className="min-h-[34px] rounded-full border px-3.5 text-[0.75rem] font-bold transition-all cursor-pointer disabled:cursor-default"
                style={{
                  backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                }}
              >
                {curr} {active ? '✓' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Exchange Rate Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          updateExchangeRateMutation.mutate();
        }}
        className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end"
      >
        <div className="space-y-1">
          <label htmlFor="khr-rate" className="block text-[0.8125rem] font-semibold">
            KHR per $1 USD
          </label>
          <input
            id="khr-rate"
            type="number"
            min={1000}
            max={10000}
            step={1}
            disabled={!canManageRates}
            value={khrRateDraft}
            onChange={(e) => setKhrRateDraft(e.target.value)}
            className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="khr-rounding" className="block text-[0.8125rem] font-semibold">
            Riel Rounding Step
          </label>
          <input
            id="khr-rounding"
            type="number"
            min={1}
            max={1000}
            step={10}
            disabled={!canManageRates}
            value={khrRoundingDraft}
            onChange={(e) => setKhrRoundingDraft(e.target.value)}
            className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>
        {canManageRates ? (
          <Button
            type="submit"
            variant="secondary"
            loading={updateExchangeRateMutation.isPending}
          >
            Update Rate
          </Button>
        ) : null}
      </form>

      {(exchangeRatesQuery.data?.rates?.length ?? 0) > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Recent Exchange Rate History
          </div>
          <div className="flex flex-wrap gap-2">
            {exchangeRatesQuery.data!.rates.slice(0, 4).map((r) => (
              <span
                key={r.id}
                className="tabular-nums rounded-full border px-3 py-1 text-[0.75rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {r.rate} ៛ (step {r.roundingStep}) · {new Date(r.effectiveAt).toLocaleDateString()}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );

  const operationsSection = (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Branch KDS Capacity & Throttle */}
      <section className="surface-card space-y-4 rounded-3xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
            >
              <Flame className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[1rem] font-semibold">Barista KDS Capacity &amp; Prep Lead Time</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Adjust per-branch concurrent ticket limits and base preparation ETA.
              </p>
            </div>
          </div>
        </div>

        {locations.length > 0 ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!capacityBranchId) return;
              updateBranchCapacityMutation.mutate();
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <label htmlFor="cap-branch-select" className="block text-[0.75rem] font-semibold">
                Target Branch
              </label>
              <SelectField
                id="cap-branch-select"
                aria-label="Target Branch"
                value={capacityBranchId}
                onChange={(e) => setCapacityBranchId(e.target.value)}
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="cap-max-orders" className="block text-[0.75rem] font-semibold">
                  Max Concurrent Orders
                </label>
                <input
                  id="cap-max-orders"
                  type="number"
                  min={1}
                  max={100}
                  value={maxConcurrentOrdersDraft}
                  onChange={(e) => setMaxConcurrentOrdersDraft(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="cap-lead-min" className="block text-[0.75rem] font-semibold">
                  Base Prep ETA (min)
                </label>
                <input
                  id="cap-lead-min"
                  type="number"
                  min={1}
                  max={60}
                  value={baseLeadTimeDraft}
                  onChange={(e) => setBaseLeadTimeDraft(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                loading={updateBranchCapacityMutation.isPending}
              >
                Save Capacity Rules
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Add a branch to configure KDS ticket throttling.
          </p>
        )}
      </section>

      {/* Platform Subsystem Shortcuts: Loyalty, Delivery, HR/Ops Sign-Off */}
      <section className="surface-card space-y-3 rounded-3xl p-5">
        <div>
          <h2 className="text-[1rem] font-semibold">System Policy &amp; Program Status</h2>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Live governance across Loyalty &amp; Passes, Delivery Fleet, and HR/Finance Operations.
          </p>
        </div>

        <div className="space-y-2.5">
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            <div className="flex items-center gap-3">
              <Award className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <div className="text-[0.875rem] font-semibold">Loyalty &amp; Prepaid Passes</div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {loyaltyConfigQuery.data?.config
                    ? `${loyaltyConfigQuery.data.config.pointsPerDollar} pts/$1 · ${loyaltyConfigQuery.data.config.policyApprovalStatus === 'approved_live' ? 'Approved Live' : 'Staging Rules'}`
                    : 'Manage tiers, stamps & pass plans'}
                </div>
              </div>
            </div>
            <SettingsRouterLink
              to={buildMerchantPath('/staff/loyalty', merchantSlug)}
              className="inline-flex min-h-[32px] items-center rounded-full border px-3 text-[0.75rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
            >
              Configure
            </SettingsRouterLink>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            <div className="flex items-center gap-3">
              <Truck className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <div className="text-[0.875rem] font-semibold">Delivery &amp; Rider Fleet</div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {deliveryConfigQuery.data?.defaults
                    ? `${deliveryConfigQuery.data.defaults.deliveryEnabledDefault ? 'Enabled' : 'Disabled'} · ${deliveryConfigQuery.data.defaults.defaultRadiusKm} km radius`
                    : 'Zones, fees & OwnTracks riders'}
                </div>
              </div>
            </div>
            <SettingsRouterLink
              to={buildMerchantPath('/staff/delivery', merchantSlug)}
              className="inline-flex min-h-[32px] items-center rounded-full border px-3 text-[0.75rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
            >
              Configure
            </SettingsRouterLink>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          >
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <div className="text-[0.875rem] font-semibold">HR &amp; Finance Operations Sign-Off</div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {opsSignoffQuery.data?.signoff
                    ? opsSignoffQuery.data.signoff.status === 'approved'
                      ? 'Approved Live for production payroll & tip pools'
                      : 'Staging review active — confirm HR/finance sign-off'
                    : 'Shifts, kiosks, payroll & SOP checklists'}
                </div>
              </div>
            </div>
            <SettingsRouterLink
              to={buildMerchantPath('/staff/operations', merchantSlug)}
              className="inline-flex min-h-[32px] items-center rounded-full border px-3 text-[0.75rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)' }}
            >
              Open Ops
            </SettingsRouterLink>
          </div>
        </div>
      </section>
    </div>
  );

  const integrationsSection = (
    <div className="space-y-4">
      <section
        className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--accent-tint)',
              color: 'var(--accent-primary)'
            }}
          >
            <Plug className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-[1rem] font-semibold">Integrations &amp; Secrets Vault</h2>
            <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Configure Stripe, CutLuy, Telegram Bot, Gmail SMTP, Supabase Storage, OAuth, and keep-alive automation on the fly without redeploying <code>.env</code>.
            </p>
          </div>
        </div>
        <SettingsRouterLink
          to={buildMerchantPath('/staff/integrations', merchantSlug)}
          className="inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 text-[0.8125rem] font-semibold transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
        >
          Open Integrations Vault
        </SettingsRouterLink>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
      {/* CutLuy KHQR 30-Day Quota */}
      <section className="surface-card flex flex-col justify-between space-y-3 rounded-3xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              <QrCode className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[1rem] font-semibold">CutLuy KHQR Payment Quota</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Real Bakong KHQR (USD) transactions alongside Stripe Sandbox.
              </p>
            </div>
          </div>
          {cutluyUsageQuery.data?.configured ? (
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              {cutluyUsageQuery.data.plan ?? 'free'} plan
            </span>
          ) : (
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              Not configured
            </span>
          )}
        </div>

        {cutluyUsageQuery.isLoading ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-36 rounded-md" />
              <Skeleton className="h-3.5 w-24 rounded-md" />
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ) : cutluyUsageQuery.isError ? (
          <p className="text-[0.8125rem]" style={{ color: 'var(--signal-danger)' }}>
            Unable to read CutLuy /v1/usage quota right now.
          </p>
        ) : cutluyUsageQuery.data?.configured ? (
          (() => {
            const limit = Math.max(1, cutluyUsageQuery.data.limit ?? 50);
            const used = Math.max(0, cutluyUsageQuery.data.used ?? 0);
            const remaining = Math.max(0, cutluyUsageQuery.data.remaining ?? limit - used);
            const pct = Math.min(100, Math.round((used / limit) * 100));
            const startLabel = cutluyUsageQuery.data.periodStart
              ? new Date(cutluyUsageQuery.data.periodStart).toLocaleDateString()
              : null;
            const endLabel = cutluyUsageQuery.data.periodEnd
              ? new Date(cutluyUsageQuery.data.periodEnd).toLocaleDateString()
              : null;

            return (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem]">
                  <span className="tabular-nums font-semibold">
                    {used} / {limit} used ({remaining} remaining)
                  </span>
                  {startLabel && endLabel ? (
                    <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {startLabel} – {endLabel}
                    </span>
                  ) : null}
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${pct}%`,
                      backgroundColor:
                        remaining <= 5 ? 'var(--signal-danger)' : 'var(--accent-primary)'
                    }}
                  />
                </div>
                {remaining === 0 ? (
                  <p className="text-[0.8125rem]" style={{ color: 'var(--signal-preparing)' }}>
                    Free-tier quota reached — customers are guided to Stripe Sandbox automatically.
                  </p>
                ) : null}
              </div>
            );
          })()
        ) : (
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Set <code>CUTLUY_API_KEY</code> and <code>CUTLUY_WEBHOOK_SECRET</code> in environment variables to enable live CutLuy KHQR payments.
          </p>
        )}
      </section>

      {/* Telegram Bot Commands Sync */}
      <section className="surface-card flex flex-col justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-start gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--accent-tint)',
              color: 'var(--accent-primary)'
            }}
          >
            <Bot className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-[1rem] font-semibold">Kampot Coffee Telegram Bot Commands</h2>
            <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Register /start, /menu, /orders, /status, /locations, /hours, and /help with Telegram Bot API.
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            disabled={!canWriteSettings}
            loading={syncTelegramCommandsMutation.isPending}
            loadingLabel="Syncing…"
            onClick={() => syncTelegramCommandsMutation.mutate()}
          >
            Sync Bot Commands
          </Button>
        </div>
      </section>
      </div>
    </div>
  );

  const branchesSection = (
    <section className="surface-card space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <MapPin className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <h2 className="text-[1.125rem] font-semibold">Branches &amp; Pickup Counters</h2>
          <span
            className="tabular-nums rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {openBranchCount} / {locations.length} open
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Loaded {branchesScroll.visibleItems.length} of {filteredLocations.length} branches
            {filteredLocations.length !== locations.length ? ` (${locations.length} total)` : ''}
          </span>
          {canManageBranches ? (
            <Button size="sm" variant="primary" onClick={() => setCreateBranchOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Branch</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Instant Branch Search & Filters */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={branchSearch}
            onChange={(e) => setBranchSearch(e.target.value)}
            placeholder="Search branches by name, district, or street…"
            aria-label="Search branches"
            className="min-h-[40px] w-full rounded-full pl-10 pr-9 text-[0.875rem]"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          {branchSearch ? (
            <button
              type="button"
              onClick={() => setBranchSearch('')}
              aria-label="Clear branch search"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="group"
            aria-label="Branch status filter"
          >
            {(['all', 'open', 'closed'] as const).map((statusKey) => {
              const selected = branchStatusFilter === statusKey;
              return (
                <button
                  key={statusKey}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setBranchStatusFilter(statusKey)}
                  className="min-h-[32px] rounded-full px-3 text-[0.75rem] font-semibold capitalize transition-colors cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--bg-surface)' : 'transparent',
                    color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {statusKey}
                </button>
              );
            })}
          </div>

          <div className="w-44">
            <SelectField
              aria-label="Filter by district"
              value={branchDistrictFilter}
              onChange={(e) => setBranchDistrictFilter(e.target.value)}
            >
              <option value="all">All Districts ({districts.length})</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </SelectField>
          </div>
        </div>
      </div>

      {!isOpen ? (
        <div
          className="rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{
            backgroundColor: 'var(--signal-danger-bg)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--signal-danger)'
          }}
        >
          Storewide ordering is paused — all branches are temporarily unavailable at checkout until resumed above.
        </div>
      ) : null}

      <div
        ref={branchesScrollRootRef}
        className={
          activePane === 'all'
            ? 'max-h-[460px] overflow-y-auto pr-1'
            : undefined
        }
      >
        {filteredLocations.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed p-6 text-center text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            No branches match your search or filter.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {branchesScroll.visibleItems.map((loc, idx) => (
                <div
                  key={loc.id}
                  className="animate-card-reveal flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                  style={{
                    animationDelay: `${Math.min(idx, 10) * 25}ms`,
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold">{loc.name}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
                        style={{
                          backgroundColor: loc.isOpen
                            ? 'var(--signal-ready-bg)'
                            : 'var(--signal-danger-bg)',
                          color: loc.isOpen ? 'var(--signal-ready)' : 'var(--signal-danger)'
                        }}
                      >
                        {loc.isOpen ? 'Open' : 'Closed'}
                      </span>
                    </div>
                    <div className="line-clamp-2 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {loc.district} · {loc.address} · {loc.operatingHoursText}
                    </div>
                  </div>

                  {canManageBranches ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openEditBranch(loc)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        size="sm"
                        variant={loc.isOpen ? 'secondary' : 'primary'}
                        loading={
                          toggleLocationMutation.isPending &&
                          toggleLocationMutation.variables?.id === loc.id
                        }
                        onClick={() =>
                          toggleLocationMutation.mutate({ id: loc.id, isOpen: !loc.isOpen })
                        }
                      >
                        {loc.isOpen ? 'Close Branch' : 'Open Branch'}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
            <InfiniteScrollSentinel
              hasMore={branchesScroll.hasMore}
              remainingCount={branchesScroll.remainingCount}
              sentinelRef={branchesScroll.sentinelRef}
              onLoadMore={branchesScroll.loadMore}
              itemLabel="branches"
            />
          </>
        )}
      </div>
    </section>
  );

  return (
    <div className="w-full space-y-6">
      <StaffPageHeader
        title="Store Settings"
        subtitle="Configure brand identity, currency & exchange rates, KDS capacity, CutLuy KHQR, and pickup branches."
        actions={<StoreOpenBadge isOpen={isOpen} />}
      />

      {/* Quick System Overview Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StaffMetricCard
          label="Storefront Status"
          value={isOpen ? 'Open' : 'Paused'}
          hint={defaultLocale === 'kh' ? 'Khmer default locale' : 'English default locale'}
          accentColor={isOpen ? 'var(--signal-ready)' : 'var(--signal-danger)'}
        />
        <StaffMetricCard
          label="Active Branches"
          value={`${openBranchCount} / ${locations.length}`}
          hint={`${districts.length} district(s)`}
        />
        <StaffMetricCard
          label="Exchange Rate"
          value={`${khrRateDraft || 4100} ៛`}
          hint={`Rounding ${khrRoundingDraft || 100} ៛ · ${checkoutCurrencies.join(' / ')}`}
        />
        <StaffMetricCard
          label="Ops Governance"
          value={
            opsSignoffQuery.data?.signoff?.status === 'approved' ? 'Live' : 'Staging'
          }
          hint={
            loyaltyConfigQuery.data?.config?.isEnabled !== false
              ? 'Loyalty program active'
              : 'Loyalty paused'
          }
        />
      </div>

      {/* Pill-Shaped SubTab Switcher */}
      <StaffSubTabs
        ariaLabel="Settings sections"
        activeTab={activePane}
        onChange={setActivePane}
        tabs={panes}
      />

      {/* Active Pane Content */}
      {activePane === 'all' ? (
        <div key="all" className="animate-tab-panel space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
            <div className="xl:col-span-6">{brandSection}</div>
            <div className="space-y-6 xl:col-span-6">
              {paymentsSection}
              {integrationsSection}
            </div>
          </div>
          {operationsSection}
          {branchesSection}
        </div>
      ) : activePane === 'brand' ? (
        <div key="brand" className="animate-tab-panel">
          {brandSection}
        </div>
      ) : activePane === 'payments' ? (
        <div key="payments" className="animate-tab-panel">
          {paymentsSection}
        </div>
      ) : activePane === 'operations' ? (
        <div key="operations" className="animate-tab-panel">
          {operationsSection}
        </div>
      ) : activePane === 'integrations' ? (
        <div key="integrations" className="animate-tab-panel">
          {integrationsSection}
        </div>
      ) : (
        <div key="branches" className="animate-tab-panel">
          {branchesSection}
        </div>
      )}

      <ModalDialog
        open={confirmPauseOpen}
        onOpenChange={setConfirmPauseOpen}
        title="Pause All Ordering?"
        description="This immediately pauses checkout across every Kampot Coffee branch on both Web and Telegram. Customers will not be able to place new pickup orders until you resume ordering."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setConfirmPauseOpen(false)}>
            Keep Ordering Open
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={updateStoreMutation.isPending}
            loadingLabel="Pausing…"
            onClick={() => {
              setIsOpen(false);
              setConfirmPauseOpen(false);
              updateStoreMutation.mutate({ isOpen: false });
            }}
          >
            Confirm Pause All
          </Button>
        </div>
      </ModalDialog>

      {/* Edit Branch Modal */}
      <ModalDialog
        open={Boolean(editingLocation)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingLocation(null);
            setBranchError(null);
          }
        }}
        title={editingLocation ? `Edit ${editingLocation.name}` : 'Edit Branch'}
        description="Update branch details, operating hours, and counter pickup instructions."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingLocation) return;
            updateLocationMutation.mutate({
              id: editingLocation.id,
              payload: {
                name: branchName.trim(),
                district: branchDistrict.trim(),
                address: branchAddress.trim(),
                operatingHoursText: branchHours.trim(),
                pickupInstructions: branchInstructions.trim(),
                isOpen: branchIsOpen
              }
            });
          }}
          className="space-y-4"
        >
          {branchError ? <ErrorBanner message={branchError} /> : null}

          <div className="space-y-1">
            <label htmlFor="branch-name" className="block text-[0.8125rem] font-semibold">
              Branch Name
            </label>
            <input
              id="branch-name"
              type="text"
              required
              maxLength={120}
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="branch-district" className="block text-[0.8125rem] font-semibold">
                District
              </label>
              <input
                id="branch-district"
                type="text"
                required
                maxLength={80}
                value={branchDistrict}
                onChange={(e) => setBranchDistrict(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="branch-hours" className="block text-[0.8125rem] font-semibold">
                Operating Hours
              </label>
              <input
                id="branch-hours"
                type="text"
                required
                maxLength={120}
                value={branchHours}
                onChange={(e) => setBranchHours(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="branch-address" className="block text-[0.8125rem] font-semibold">
              Address
            </label>
            <input
              id="branch-address"
              type="text"
              required
              maxLength={250}
              value={branchAddress}
              onChange={(e) => setBranchAddress(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="branch-instructions" className="block text-[0.8125rem] font-semibold">
              Pickup Instructions
            </label>
            <textarea
              id="branch-instructions"
              rows={2}
              required
              maxLength={400}
              value={branchInstructions}
              onChange={(e) => setBranchInstructions(e.target.value)}
              className="w-full rounded-xl border p-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <ToggleSwitch
            checked={branchIsOpen}
            onChange={setBranchIsOpen}
            label="Branch is open for pickup orders"
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditingLocation(null);
                setBranchError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={updateLocationMutation.isPending}
              loadingLabel="Saving…"
            >
              Save Branch
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Create New Branch Modal */}
      <ModalDialog
        open={createBranchOpen}
        onOpenChange={setCreateBranchOpen}
        title="Add New Pickup Branch"
        description="Register a new pickup location and counter within your merchant branch limit."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createLocationMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="new-branch-name" className="block text-[0.8125rem] font-semibold">
                Branch Name
              </label>
              <input
                id="new-branch-name"
                type="text"
                required
                value={newBranchName}
                onChange={(e) => {
                  setNewBranchName(e.target.value);
                  if (!newBranchSlug) {
                    setNewBranchSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-+|-+$/g, '')
                    );
                  }
                }}
                placeholder="Kampot Coffee — Chroy Changvar"
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="new-branch-slug" className="block text-[0.8125rem] font-semibold">
                URL Slug
              </label>
              <input
                id="new-branch-slug"
                type="text"
                required
                pattern="[a-z0-9-]+"
                value={newBranchSlug}
                onChange={(e) => setNewBranchSlug(e.target.value)}
                placeholder="chroy-changvar"
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem] font-mono"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="new-branch-district" className="block text-[0.8125rem] font-semibold">
                District
              </label>
              <input
                id="new-branch-district"
                type="text"
                required
                value={newBranchDistrict}
                onChange={(e) => setNewBranchDistrict(e.target.value)}
                placeholder="Chroy Changvar"
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="new-branch-hours" className="block text-[0.8125rem] font-semibold">
                Operating Hours
              </label>
              <input
                id="new-branch-hours"
                type="text"
                required
                value={newBranchHours}
                onChange={(e) => setNewBranchHours(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="new-branch-address" className="block text-[0.8125rem] font-semibold">
              Street Address
            </label>
            <input
              id="new-branch-address"
              type="text"
              required
              value={newBranchAddress}
              onChange={(e) => setNewBranchAddress(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="new-branch-instructions" className="block text-[0.8125rem] font-semibold">
              Counter Pickup Instructions
            </label>
            <input
              id="new-branch-instructions"
              type="text"
              required
              value={newBranchInstructions}
              onChange={(e) => setNewBranchInstructions(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setCreateBranchOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createLocationMutation.isPending}>
              Create Branch
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
