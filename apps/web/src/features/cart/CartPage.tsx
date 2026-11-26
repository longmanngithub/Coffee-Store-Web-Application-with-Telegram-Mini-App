import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Layers, Lock, MapPin, Pencil, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  estimateOrderPrepMinutes,
  formatEtaMinutesRange,
  formatUsdCents,
  type CartItemDto,
  type ProductBundleDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { CartPageSkeleton } from '../../design-system/PageSkeletons.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { usePlatform } from '../../platform/context.js';
import { useI18n } from '../../lib/i18n.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';

export function CartPage() {
  const navigate = useNavigate();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const { locale, t } = useI18n();
  const qc = useQueryClient();
  const { isTelegram } = usePlatform();
  const { customer, isLoading: authLoading, continueAsGuest } = useCustomerAuth();
  const { selectedLocation } = usePickupLocation();
  const branchId = selectedLocation?.id;
  const activeSlug = merchantSlug ?? 'kampot-coffee';
  const { showToast } = useToast();
  useInventoryLiveSync(true, branchId);
  const [guestStarting, setGuestStarting] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<CartItemDto | null>(null);
  const [removeBundleTarget, setRemoveBundleTarget] = useState<{
    bundleInstanceKey: string;
    bundleName: string;
  } | null>(null);
  const [editingCombo, setEditingCombo] = useState<{
    bundleInstanceKey: string;
    bundle: ProductBundleDto;
    quantity: number;
    selections: Record<string, string>;
  } | null>(null);
  const [comboEditError, setComboEditError] = useState<string | null>(null);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  const bundlesQuery = useQuery({
    queryKey: ['bundles', activeSlug, branchId ?? null],
    queryFn: () => api.bundles.list(branchId ? { branchId } : undefined).catch(() => null),
    enabled: Boolean(customer),
    retry: false
  });

  const storeQuery = useQuery({
    queryKey: ['store', activeSlug, locale],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const cartQuery = useQuery({
    queryKey: ['cart', activeSlug, branchId ?? null],
    queryFn: async () => (await api.cart.get(branchId ? { branchId } : undefined)).cart,
    enabled: Boolean(customer)
  });

  const groupedEntries = useMemo(() => {
    const entries: Array<
      | { kind: 'single'; item: CartItemDto }
      | {
          kind: 'combo';
          bundleInstanceKey: string;
          bundleId: string | null;
          bundleName: string;
          items: CartItemDto[];
          quantity: number;
          totalCents: number;
          hasInvalid: boolean;
          invalidReason: string | null;
        }
    > = [];
    const seenCombo = new Map<string, number>();
    for (const item of cartQuery.data?.items ?? []) {
      if (item.bundleInstanceKey) {
        const existingIdx = seenCombo.get(item.bundleInstanceKey);
        if (existingIdx !== undefined) {
          const entry = entries[existingIdx];
          if (entry && entry.kind === 'combo') {
            entry.items.push(item);
            entry.totalCents += item.lineTotalCents;
            if (!item.isValid) {
              entry.hasInvalid = true;
              if (!entry.invalidReason && item.unavailableReason) {
                entry.invalidReason = item.unavailableReason;
              }
            }
          }
        } else {
          seenCombo.set(item.bundleInstanceKey, entries.length);
          entries.push({
            kind: 'combo',
            bundleInstanceKey: item.bundleInstanceKey,
            bundleId: item.bundleId ?? null,
            bundleName: item.bundleNameSnapshot ?? 'Combo Deal',
            items: [item],
            quantity: item.quantity,
            totalCents: item.lineTotalCents,
            hasInvalid: !item.isValid,
            invalidReason: item.unavailableReason
          });
        }
      } else {
        entries.push({ kind: 'single', item });
      }
    }
    return entries;
  }, [cartQuery.data?.items]);

  const updateQtyMutation = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      api.cart.updateItem(itemId, { quantity, ...(branchId ? { branchId } : {}) }),
    onSuccess: (res) => {
      qc.setQueryData(['cart', activeSlug, branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'], refetchType: 'inactive' });
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update quantity.',
        'error'
      );
    }
  });

  const removeMutation = useMutation({
    mutationFn: (itemId: string) => api.cart.removeItem(itemId, branchId ? { branchId } : undefined),
    onSuccess: (res) => {
      qc.setQueryData(['cart', activeSlug, branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'], refetchType: 'inactive' });
      setRemoveTarget(null);
      showToast('Removed drink from bag');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to remove item.',
        'error'
      );
    }
  });

  const removeBundleMutation = useMutation({
    mutationFn: (bundleInstanceKey: string) =>
      api.cart.removeBundle(bundleInstanceKey, branchId ? { branchId } : undefined),
    onSuccess: (res) => {
      qc.setQueryData(['cart', activeSlug, branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'], refetchType: 'inactive' });
      setRemoveBundleTarget(null);
      showToast('Removed combo from bag');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to remove combo.',
        'error'
      );
    }
  });

  const updateBundleMutation = useMutation({
    mutationFn: (payload: {
      bundleInstanceKey: string;
      bundle: ProductBundleDto;
      quantity: number;
      selections: Record<string, string>;
    }) =>
      api.cart.updateBundle(payload.bundleInstanceKey, {
        bundleId: payload.bundle.id,
        ...(branchId ? { branchId } : {}),
        quantity: payload.quantity,
        selections: payload.bundle.slots.map((slot) => ({
          slotId: slot.id,
          productId:
            payload.selections[slot.id] ??
            slot.items.find((i) => i.isDefault && i.isAvailable)?.productId ??
            slot.items[0]?.productId ??
            ''
        }))
      }),
    onSuccess: (res) => {
      qc.setQueryData(['cart', activeSlug, branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'], refetchType: 'inactive' });
      setEditingCombo(null);
      setComboEditError(null);
      showToast('Combo updated');
    },
    onError: (err) => {
      setComboEditError(
        err instanceof ApiClientError ? err.message : 'Unable to update combo.'
      );
    }
  });

  if (authLoading) {
    return <CartPageSkeleton />;
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in or continue as guest"
        message="Sign in to earn order history, or continue as a guest to customize drinks and check out."
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <Button className="rounded-full" onClick={() => navigate(toTenant('/auth?redirect=/cart'))}>
              Sign In
            </Button>
            <Button
              variant="secondary"
              className="rounded-full"
              loading={guestStarting}
              onClick={async () => {
                setGuestStarting(true);
                try {
                  await continueAsGuest({ displayName: 'Guest' });
                  showToast('Continuing as guest');
                } catch (err) {
                  showToast(
                    err instanceof ApiClientError ? err.message : 'Unable to start guest session.',
                    'error'
                  );
                } finally {
                  setGuestStarting(false);
                }
              }}
            >
              Continue as Guest
            </Button>
            <Button variant="secondary" className="rounded-full" onClick={() => navigate(toTenant('/'))}>
              Browse Menu
            </Button>
          </div>
        }
      />
    );
  }

  if (cartQuery.isLoading) {
    return <CartPageSkeleton />;
  }

  if (cartQuery.isError || !cartQuery.data) {
    return (
      <ErrorBanner
        title="Unable to load bag"
        message={
          cartQuery.error instanceof Error ? cartQuery.error.message : 'Please try again.'
        }
      />
    );
  }

  const cart = cartQuery.data;
  const store = storeQuery.data;
  const bundles = bundlesQuery.data?.bundles ?? [];

  function openEditComboModal(combo: {
    bundleInstanceKey: string;
    bundleId: string | null;
    bundleName: string;
    items: CartItemDto[];
    quantity: number;
  }) {
    const matched = bundles.find((b) => b.id === combo.bundleId);
    if (!matched) {
      showToast(`${combo.bundleName} is no longer active. Remove it to continue.`, 'error');
      return;
    }
    const nextSelections: Record<string, string> = {};
    for (const slot of matched.slots) {
      const existingComp = combo.items.find((ci) => ci.bundleSlotNameSnapshot === slot.slotName);
      const validExisting = existingComp
        ? slot.items.find((si) => si.productId === existingComp.productId && si.isAvailable)
        : undefined;
      const fallback =
        slot.items.find((si) => si.isDefault && si.isAvailable) ??
        slot.items.find((si) => si.isAvailable) ??
        slot.items[0];
      if (validExisting) {
        nextSelections[slot.id] = validExisting.productId;
      } else if (fallback) {
        nextSelections[slot.id] = fallback.productId;
      }
    }
    setComboEditError(null);
    setEditingCombo({
      bundleInstanceKey: combo.bundleInstanceKey,
      bundle: matched,
      quantity: combo.quantity,
      selections: nextSelections
    });
  }

  if (cart.items.length === 0) {
    return (
      <EmptyState
        title="Your bag is empty"
        message="Choose an espresso classic or cold craft drink to begin your pickup order."
        action={
          <Button className="rounded-full" onClick={() => navigate(toTenant('/'))}>
            Browse Menu
          </Button>
        }
      />
    );
  }

  const hasInvalidItems = cart.items.some((i) => !i.isValid);
  const storeClosed = store ? !store.isOpen : false;
  const branchClosed = selectedLocation ? !selectedLocation.isOpen : false;

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">{t('cart.title')}</h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {cart.totalItemsCount} {cart.totalItemsCount === 1 ? 'drink' : 'drinks'} ready for
            pickup
          </p>
        </div>

        <Link
          to={toTenant('/')}
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[0.8125rem] font-semibold transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--accent-tint)',
            color: 'var(--accent-primary)'
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('cart.add_more')}</span>
        </Link>
      </div>

      {storeClosed ? (
        <ErrorBanner
          title="Store is currently closed"
          message="Checkout is paused while the espresso bar is closed. Your items remain saved here."
        />
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Items List */}
        <div className="space-y-4 lg:col-span-7">
          {store || selectedLocation ? (
            <div
              className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <MapPin
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--accent-primary)' }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    Pickup Counter {selectedLocation ? `· ${selectedLocation.district}` : ''}
                  </div>
                  <div className="truncate text-[0.875rem] font-semibold">
                    {selectedLocation?.name ?? store?.pickupAddress}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setLocationPickerOpen(true)}
                  className="text-[0.8125rem] font-semibold hover:underline cursor-pointer"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Change
                </button>
                <Link
                  to={toTenant('/map')}
                  className="text-[0.8125rem] font-semibold hover:underline"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Map
                </Link>
              </div>
            </div>
          ) : null}

          <div
            className="surface-card divide-y overflow-hidden rounded-3xl"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {groupedEntries.map((entry) => {
              if (entry.kind === 'combo') {
                const leadItem = entry.items[0]!;
                return (
                  <div
                    key={entry.bundleInstanceKey}
                    className="space-y-3 p-4 sm:p-5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--accent-tint)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Combo Unit</span>
                        </span>
                        <h2 className="text-[1.0625rem] font-bold leading-snug">
                          {entry.bundleName}
                        </h2>
                      </div>
                      <span
                        className="tabular-nums shrink-0 text-[1rem] font-extrabold"
                        style={{ color: 'var(--price-accent)' }}
                      >
                        {formatUsdCents(entry.totalCents)}
                      </span>
                    </div>

                    <div
                      className="space-y-2 rounded-2xl border p-3"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    >
                      {entry.items.map((comp) => {
                        const compModifiers = comp.options.map((o) =>
                          o.groupCode === 'addon' ? `+${o.label}` : o.label
                        );
                        const matchedBundle = entry.bundleId
                          ? bundles.find((b) => b.id === entry.bundleId)
                          : undefined;
                        const matchedSlot =
                          matchedBundle?.slots.find(
                            (s) => s.slotName === comp.bundleSlotNameSnapshot
                          ) ??
                          matchedBundle?.slots.find((s) =>
                            s.items.some((si) => si.productId === comp.productId)
                          );
                        const matchedSlotItem = matchedSlot?.items.find(
                          (si) => si.productId === comp.productId
                        );
                        const canEditCompModifiers = Boolean(
                          matchedSlotItem &&
                            matchedSlotItem.allowModifiers !== false &&
                            (matchedSlotItem.unlockedOptionGroupIds?.length ?? 0) > 0
                        );
                        return (
                          <div key={comp.id} className="flex items-start justify-between gap-2.5">
                            <div className="flex min-w-0 items-start gap-2.5">
                              <DrinkImage
                                src={comp.imagePath}
                                alt={comp.productName}
                                className="h-12 w-12 shrink-0 rounded-xl"
                              />
                              <div className="min-w-0">
                                <p className="text-[0.75rem] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                                  {comp.bundleSlotNameSnapshot ?? 'Component'}
                                </p>
                                <p className="truncate text-[0.875rem] font-bold">
                                  {comp.productName}
                                </p>
                                {compModifiers.length > 0 ? (
                                  <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                    {compModifiers.join(' · ')}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                            {canEditCompModifiers ? (
                              <Link
                                to={toTenant(`/drink/${comp.productSlug}?editItem=${comp.id}`)}
                                aria-label={`Edit modifiers for ${comp.productName}`}
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[0.75rem] font-semibold transition-colors"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--text-primary)'
                                }}
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                <span>Edit</span>
                              </Link>
                            ) : matchedSlotItem ? (
                              <span
                                aria-label={`Recipe locked for ${comp.productName}`}
                                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[0.6875rem] font-semibold"
                                style={{
                                  backgroundColor: 'var(--bg-subtle)',
                                  color: 'var(--text-secondary)'
                                }}
                              >
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                <span>Locked</span>
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <QuantityStepper
                        value={entry.quantity}
                        max={Math.max(1, Math.min(...entry.items.map((it) => it.maxOrderableQuantity ?? 20)))}
                        disabled={updateQtyMutation.isPending}
                        onChange={(next) =>
                          updateQtyMutation.mutate({ itemId: leadItem.id, quantity: next })
                        }
                      />
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => openEditComboModal(entry)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Change Combo</span>
                        </Button>
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveBundleTarget({
                              bundleInstanceKey: entry.bundleInstanceKey,
                              bundleName: entry.bundleName
                            })
                          }
                          disabled={removeBundleMutation.isPending}
                          aria-label={`Remove combo ${entry.bundleName}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span>Remove Combo</span>
                        </button>
                      </div>
                    </div>

                    {entry.hasInvalid && entry.invalidReason ? (
                      <ErrorBanner
                        title="Combo needs attention"
                        message={entry.invalidReason}
                        action={
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditComboModal(entry)}
                            >
                              Change Combo
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => setLocationPickerOpen(true)}
                            >
                              Switch Branch
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              onClick={() =>
                                setRemoveBundleTarget({
                                  bundleInstanceKey: entry.bundleInstanceKey,
                                  bundleName: entry.bundleName
                                })
                              }
                            >
                              Remove Combo
                            </Button>
                          </div>
                        }
                      />
                    ) : null}
                  </div>
                );
              }

              const item = entry.item;
              const modifiers = item.options.map((o) =>
                o.groupCode === 'addon' ? `+${o.label}` : o.label
              );
              return (
                <div
                  key={item.id}
                  className="space-y-3 p-4 sm:p-5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex gap-3.5">
                    <DrinkImage
                      src={item.imagePath}
                      alt={item.productName}
                      className="h-20 w-20 shrink-0 rounded-2xl sm:h-24 sm:w-24"
                    />

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h2 className="text-[1rem] font-bold leading-snug">
                              {item.productName}
                            </h2>
                          </div>
                          <span
                            className="tabular-nums shrink-0 text-[1rem] font-extrabold"
                            style={{ color: 'var(--price-accent)' }}
                          >
                            {formatUsdCents(item.lineTotalCents)}
                          </span>
                        </div>

                        {modifiers.length > 0 ? (
                          <p
                            className="mt-1 text-[0.8125rem] leading-relaxed"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {modifiers.join(' · ')}
                          </p>
                        ) : null}

                        {item.specialInstructions ? (
                          <p
                            className="mt-1.5 inline-block rounded-lg px-2.5 py-0.5 text-[0.75rem] font-medium"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            Note: {item.specialInstructions}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <QuantityStepper
                          value={item.quantity}
                          max={Math.max(1, item.maxOrderableQuantity ?? 20)}
                          disabled={updateQtyMutation.isPending}
                          onChange={(next) =>
                            updateQtyMutation.mutate({ itemId: item.id, quantity: next })
                          }
                        />
                        <div className="flex items-center gap-1.5">
                          <Link
                            to={toTenant(`/drink/${item.productSlug}?editItem=${item.id}`)}
                            aria-label={`Edit ${item.productName}`}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-colors"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => setRemoveTarget(item)}
                            disabled={removeMutation.isPending}
                            aria-label={`Remove ${item.productName}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {!item.isValid && item.unavailableReason ? (
                    <ErrorBanner
                      title="Item unavailable"
                      message={item.unavailableReason}
                      action={
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setLocationPickerOpen(true)}
                          >
                            Switch Branch
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            onClick={() => setRemoveTarget(item)}
                          >
                            Remove Item
                          </Button>
                        </div>
                      }
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Order Summary */}
        <div className="lg:col-span-5">
          <div className="surface-card space-y-4 rounded-3xl p-5 lg:sticky lg:top-20">
            <div className="flex items-center gap-2">
              <ShoppingBag
                className="h-4 w-4"
                style={{ color: 'var(--accent-primary)' }}
                aria-hidden="true"
              />
              <h2 className="text-[1rem] font-bold tracking-tight">Order Summary</h2>
            </div>

            <div className="space-y-2.5 text-[0.9375rem]">
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>
                  Subtotal ({cart.totalItemsCount}{' '}
                  {cart.totalItemsCount === 1 ? 'item' : 'items'})
                </span>
                <span className="tabular-nums font-semibold">
                  {formatUsdCents(cart.subtotalCents)}
                </span>
              </div>
              {(cart.pricingBreakdown?.bundleSavingsCents ?? 0) > 0 ? (
                <div className="flex items-center justify-between text-[0.8125rem]">
                  <span style={{ color: 'var(--accent-primary)' }}>Combo Bundle Savings</span>
                  <span className="tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    -{formatUsdCents(cart.pricingBreakdown!.bundleSavingsCents)}
                  </span>
                </div>
              ) : null}
              {(cart.pricingBreakdown?.menuDiscountCents ?? 0) > 0 ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[0.8125rem]">
                    <span style={{ color: 'var(--signal-ready)' }}>
                      Menu Discount
                      {cart.pricingBreakdown?.appliedMenuDiscounts?.length
                        ? ` (${cart.pricingBreakdown.appliedMenuDiscounts.map((d) => d.name).join(', ')})`
                        : ''}
                    </span>
                    <span className="tabular-nums font-semibold" style={{ color: 'var(--signal-ready)' }}>
                      -{formatUsdCents(cart.pricingBreakdown!.menuDiscountCents!)}
                    </span>
                  </div>
                </div>
              ) : null}
              {(cart.pricingBreakdown?.serviceChargeCents ?? 0) > 0 ? (
                <div className="flex items-center justify-between text-[0.875rem]">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {cart.pricingBreakdown!.serviceChargeLabel}
                  </span>
                  <span className="tabular-nums font-semibold">
                    +{formatUsdCents(cart.pricingBreakdown!.serviceChargeCents)}
                  </span>
                </div>
              ) : null}
              {(cart.pricingBreakdown?.exclusiveTaxCents ?? 0) > 0 ? (
                <div className="flex items-center justify-between text-[0.875rem]">
                  <span style={{ color: 'var(--text-secondary)' }}>Tax (Exclusive)</span>
                  <span className="tabular-nums font-semibold">
                    +{formatUsdCents(cart.pricingBreakdown!.exclusiveTaxCents)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>Counter Pickup</span>
                <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  Free
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>Est. Prep Time</span>
                <span className="tabular-nums font-semibold">
                  ~{formatEtaMinutesRange(estimateOrderPrepMinutes(cart.totalItemsCount))}
                </span>
              </div>
            </div>

            <div
              className="flex items-center justify-between border-t pt-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="text-[1rem] font-bold">Total</span>
              <span
                className="tabular-nums text-[1.375rem] font-extrabold"
                style={{ color: 'var(--price-accent)' }}
              >
                {formatUsdCents(cart.pricingBreakdown?.totalCents ?? cart.subtotalCents)}
              </span>
            </div>

            <Button
              className="w-full rounded-full py-3 text-[0.9375rem]"
              disabled={hasInvalidItems || storeClosed || branchClosed}
              onClick={() => navigate(toTenant('/checkout'))}
            >
              {hasInvalidItems
                ? 'Remove Unavailable Items to Continue'
                : storeClosed
                  ? 'Store Currently Closed'
                  : branchClosed
                    ? 'Selected Branch Closed'
                    : 'Continue to Checkout'}
            </Button>
          </div>
        </div>
      </div>

      <PickupLocationPickerModal
        open={locationPickerOpen}
        onOpenChange={setLocationPickerOpen}
      />

      {/* Confirm Remove Drink Modal */}
      <ModalDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={removeTarget ? `Remove ${removeTarget.productName}?` : 'Remove Drink'}
        description="This item and its custom options will be removed from your bag."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setRemoveTarget(null)}>
            Keep Drink
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={removeMutation.isPending}
            loadingLabel="Removing…"
            onClick={() => {
              if (removeTarget) removeMutation.mutate(removeTarget.id);
            }}
          >
            Confirm Remove
          </Button>
        </div>
      </ModalDialog>

      {/* Confirm Remove Combo Unit Modal */}
      <ModalDialog
        open={Boolean(removeBundleTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveBundleTarget(null);
        }}
        title={removeBundleTarget ? `Remove ${removeBundleTarget.bundleName}?` : 'Remove Combo'}
        description="All items in this combo unit will be removed from your bag together."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setRemoveBundleTarget(null)}>
            Keep Combo
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={removeBundleMutation.isPending}
            loadingLabel="Removing…"
            onClick={() => {
              if (removeBundleTarget) {
                removeBundleMutation.mutate(removeBundleTarget.bundleInstanceKey);
              }
            }}
          >
            Remove Combo Unit
          </Button>
        </div>
      </ModalDialog>

      {/* Change Combo Selections Modal */}
      <ModalDialog
        open={Boolean(editingCombo)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingCombo(null);
            setComboEditError(null);
          }
        }}
        title={editingCombo ? `Update ${editingCombo.bundle.name}` : 'Update Combo'}
        description="Choose valid items for every slot in this combo unit."
      >
        {editingCombo ? (
          <div className="space-y-4">
            {comboEditError ? <ErrorBanner message={comboEditError} /> : null}
            {editingCombo.bundle.slots.map((slot) => (
              <div key={slot.id} className="space-y-1.5">
                <p className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {slot.slotName}
                </p>
                <div className="space-y-1.5">
                  {slot.items.map((slotItem) => {
                    const selected = editingCombo.selections[slot.id] === slotItem.productId;
                    return (
                      <button
                        key={slotItem.id}
                        type="button"
                        disabled={!slotItem.isAvailable}
                        onClick={() =>
                          setEditingCombo((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  selections: {
                                    ...prev.selections,
                                    [slot.id]: slotItem.productId
                                  }
                                }
                              : null
                          )
                        }
                        className="flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-[0.8125rem] transition-colors disabled:opacity-50"
                        style={{
                          borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-surface)'
                        }}
                      >
                        <span className="flex items-center gap-2 font-medium">
                          {selected ? (
                            <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                          ) : null}
                          <span>{slotItem.productName}</span>
                          {!slotItem.isAvailable && slotItem.unavailableReason ? (
                            <span className="text-[0.6875rem]" style={{ color: 'var(--signal-sold-out)' }}>
                              ({slotItem.unavailableReason})
                            </span>
                          ) : null}
                        </span>
                        <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {slotItem.surchargeCents > 0
                            ? `+${formatUsdCents(slotItem.surchargeCents)}`
                            : 'Included'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingCombo(null);
                  setComboEditError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                loading={updateBundleMutation.isPending}
                onClick={() => updateBundleMutation.mutate(editingCombo)}
              >
                Save Combo Changes
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
