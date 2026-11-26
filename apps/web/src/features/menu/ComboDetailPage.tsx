import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Layers, Lock, ShoppingBag, Sparkles, Unlock } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router';
import { formatUsdCents, type ProductBundleDto, type ProductDetailDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ComboDetailSkeleton } from '../../design-system/PageSkeletons.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePlatformBackButton } from '../../platform/context.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';
import {
  computeVisibleGroups,
  getInitialSelections,
  nextSelectionsOnOptionClick
} from './DrinkConfiguratorPanel.js';

function buildInitialComboOptionMap(
  product: ProductDetailDto,
  defaultOptionValueIds?: string[]
): Map<string, string[]> {
  const base = getInitialSelections(product);
  const tempGroup = product.optionGroups.find((g) => g.code === 'temperature');
  if (tempGroup && !base.has(tempGroup.id)) {
    const preferredTempCode = product.temperatureMode === 'hot_only' ? 'hot' : 'iced';
    const pickedTemp =
      tempGroup.values.find((v) => v.code === preferredTempCode && v.isAvailable) ??
      tempGroup.values.find((v) => v.isAvailable) ??
      tempGroup.values[0];
    if (pickedTemp && (tempGroup.isRequired || product.temperatureMode === 'hot_and_iced')) {
      base.set(tempGroup.id, [pickedTemp.id]);
    }
  }
  if (!defaultOptionValueIds?.length) return base;
  const presetSet = new Set(defaultOptionValueIds);
  for (const group of product.optionGroups) {
    const matched = group.values.filter((v) => presetSet.has(v.id)).map((v) => v.id);
    if (matched.length > 0) {
      base.set(group.id, group.selectionType === 'single' ? [matched[0]!] : matched);
    }
  }
  return base;
}

export function ComboDetailPage() {
  const { slug = '', merchantSlug = null } = useParams<{ slug: string; merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const selectedLocation = useOptionalPickupLocation()?.selectedLocation;
  const branchId = selectedLocation?.id;

  useInventoryLiveSync(true, branchId);
  usePlatformBackButton(true, () => navigate(toTenant('/')));

  const bundlesQuery = useQuery({
    queryKey: ['bundles', merchantSlug ?? 'kampot-coffee', branchId ?? null],
    queryFn: () => api.bundles.list(branchId ? { branchId } : undefined)
  });

  const menuQuery = useQuery({
    queryKey: ['menu', merchantSlug ?? 'kampot-coffee', 'detail', branchId ?? null],
    queryFn: () => api.menu.list(branchId ? { branchId } : undefined)
  });

  const bundle: ProductBundleDto | null = useMemo(
    () => (bundlesQuery.data?.bundles ?? []).find((b) => b.slug === slug || b.id === slug) ?? null,
    [bundlesQuery.data?.bundles, slug]
  );

  const productById = useMemo(
    () => new Map((menuQuery.data?.products ?? []).map((p) => [p.id, p])),
    [menuQuery.data?.products]
  );

  const [selections, setSelections] = useState<Record<string, string>>({});
  const [slotOptionMaps, setSlotOptionMaps] = useState<Record<string, Map<string, string[]>>>({});
  const [quantity, setQuantity] = useState(1);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!bundle) return;
    setSelections((prev) => {
      const next: Record<string, string> = {};
      for (const slot of bundle.slots) {
        const current = prev[slot.id];
        if (current && slot.items.some((i) => i.productId === current && i.isAvailable)) {
          next[slot.id] = current;
          continue;
        }
        const preferred =
          slot.items.find((i) => i.isDefault && i.isAvailable) ??
          slot.items.find((i) => i.isAvailable) ??
          slot.items[0];
        if (preferred) next[slot.id] = preferred.productId;
      }
      return next;
    });
  }, [bundle]);

  const selectedSlotItems = useMemo(() => {
    if (!bundle) return [];
    return bundle.slots.map((slot) => {
      const chosenId = selections[slot.id];
      const item =
        slot.items.find((i) => i.productId === chosenId) ??
        slot.items.find((i) => i.isDefault && i.isAvailable) ??
        slot.items[0];
      return { slot, item };
    });
  }, [bundle, selections]);

  const slotDetailQueries = useQueries({
    queries: selectedSlotItems.map(({ item }) => ({
      queryKey: ['product', merchantSlug ?? 'kampot-coffee', item?.productSlug ?? '', branchId ?? null],
      queryFn: async () =>
        (await api.menu.detail(item!.productSlug, branchId ? { branchId } : undefined)).product,
      enabled: Boolean(item?.productSlug)
    }))
  });

  const detailByProductId = useMemo(() => {
    const map = new Map<string, ProductDetailDto>();
    for (const q of slotDetailQueries) {
      if (q.data) map.set(q.data.id, q.data);
    }
    return map;
  }, [slotDetailQueries]);

  useEffect(() => {
    if (!bundle) return;
    setSlotOptionMaps((prev) => {
      const next: Record<string, Map<string, string[]>> = { ...prev };
      let changed = false;
      for (const { slot, item } of selectedSlotItems) {
        if (!item) continue;
        const detail = detailByProductId.get(item.productId);
        if (!detail) continue;
        const stateKey = `${slot.id}:${item.productId}`;
        if (!next[stateKey]) {
          next[stateKey] = buildInitialComboOptionMap(detail, item.defaultOptionValueIds);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [bundle, selectedSlotItems, detailByProductId]);

  const addBundleMutation = useMutation({
    mutationFn: () => {
      if (!bundle) throw new Error('Combo not found');
      return api.cart.addBundle({
        bundleId: bundle.id,
        ...(branchId ? { branchId } : {}),
        quantity,
        selections: bundle.slots.map((slot) => {
          const item =
            slot.items.find((i) => i.productId === selections[slot.id]) ??
            slot.items.find((i) => i.isDefault && i.isAvailable) ??
            slot.items[0];
          const hasUnlockedModifiers = Boolean(
            item && item.allowModifiers !== false && (item.unlockedOptionGroupIds?.length ?? 0) > 0
          );
          const detail = item ? detailByProductId.get(item.productId) : undefined;
          const stateKey = item ? `${slot.id}:${item.productId}` : '';
          const map =
            stateKey && slotOptionMaps[stateKey]
              ? slotOptionMaps[stateKey]
              : detail
                ? buildInitialComboOptionMap(detail, item?.defaultOptionValueIds)
                : undefined;
          const optionValueIds = hasUnlockedModifiers
            ? detail && map
              ? computeVisibleGroups(detail, map).visibleGroups.flatMap(
                  (g) => map.get(g.id) ?? []
                )
              : item?.defaultOptionValueIds
            : undefined;
          return {
            slotId: slot.id,
            productId: item?.productId ?? '',
            ...(optionValueIds && optionValueIds.length > 0 ? { optionValueIds } : {})
          };
        })
      });
    },
    onSuccess: (res) => {
      setFormError(null);
      qc.setQueryData(['cart', getActiveMerchantSlug(), branchId ?? null], res.cart);
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('cart_add_bundle');
      showToast(`${bundle?.name ?? 'Combo'} added to your bag`);
      navigate(toTenant('/cart'));
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Unable to add combo right now.');
    }
  });

  if (bundlesQuery.isLoading) {
    return <ComboDetailSkeleton />;
  }

  if (bundlesQuery.isError || !bundle) {
    return (
      <div className="space-y-4">
        <Link
          to={toTenant('/')}
          className="inline-flex items-center gap-1.5 text-[0.875rem] font-semibold"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Menu</span>
        </Link>
        <ErrorBanner
          title="Combo deal not found"
          message="This combo pairing may have expired or been deactivated."
        />
      </div>
    );
  }

  const surchargeTotalCents = bundle.slots.reduce((sum, slot) => {
    const pickedId = selections[slot.id];
    const item = slot.items.find((i) => i.productId === pickedId);
    return sum + (item?.surchargeCents ?? 0);
  }, 0);
  const unitPriceCents = bundle.bundlePriceCents + surchargeTotalCents;
  const totalPriceCents = unitPriceCents * quantity;
  const aLaCarteCents = bundle.slots.reduce((sum, slot) => {
    const pickedId = selections[slot.id] ?? slot.items[0]?.productId;
    const prod = pickedId ? productById.get(pickedId) : undefined;
    return sum + (prod?.scheduledPriceCents ?? prod?.basePriceCents ?? 0);
  }, 0);
  const savingsCents = Math.max(0, aLaCarteCents - unitPriceCents);

  const heroFallbackProduct =
    bundle.slots[0]?.items[0]?.productId ? productById.get(bundle.slots[0].items[0].productId) : undefined;
  const coverImage = bundle.imagePath ?? heroFallbackProduct?.imagePath ?? null;

  return (
    <div className="space-y-6 pb-8">
      <div className="flex items-center justify-between gap-3">
        <Link
          to={toTenant('/')}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Menu</span>
        </Link>
        {selectedLocation ? (
          <span
            className="rounded-full px-3 py-1 text-[0.75rem] font-semibold"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            {selectedLocation.name}
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Visual Banner & Combo Overview */}
        <div className="space-y-4 lg:col-span-5 lg:sticky lg:top-20">
          <div
            className="relative overflow-hidden rounded-3xl border shadow-sm"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: '#251710' }}
          >
            {coverImage ? (
              <img
                src={coverImage}
                alt={bundle.name}
                loading="lazy"
                decoding="async"
                className="h-64 w-full object-cover sm:h-80"
              />
            ) : (
              <div
                className="flex h-64 w-full items-center justify-center sm:h-80"
                style={{
                  background: 'linear-gradient(135deg, #2B180D 0%, #4A2A17 55%, #8A4A1C 100%)'
                }}
              >
                <Layers className="h-14 w-14 text-white/40" aria-hidden="true" />
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(22, 13, 8, 0.15) 0%, rgba(22, 13, 8, 0.85) 100%)'
              }}
            />
            <div className="absolute inset-x-0 bottom-0 space-y-2 p-5 text-white">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[0.6875rem] font-bold uppercase tracking-wider backdrop-blur-sm">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  <span>Combo Deal · {bundle.slots.length} Picks</span>
                </span>
                {savingsCents > 0 ? (
                  <span className="rounded-full bg-[#1FA362] px-2.5 py-0.5 text-[0.6875rem] font-bold">
                    Save {formatUsdCents(savingsCents)}
                  </span>
                ) : null}
              </div>
              <h1 className="font-display text-[1.5rem] font-extrabold leading-tight sm:text-[1.75rem]">
                {bundle.name}
              </h1>
              {bundle.description ? (
                <p className="text-[0.875rem] text-white/85">{bundle.description}</p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Right: Slot Builder & Add CTA */}
        <div className="space-y-5 lg:col-span-7">
          {formError ? (
            <ErrorBanner title="Cannot add combo" message={formError} />
          ) : null}

          {!bundle.isAvailableNow && bundle.unavailableReason ? (
            <ErrorBanner
              title="Combo currently unavailable"
              message={bundle.unavailableReason}
            />
          ) : null}

          <div className="space-y-4">
            {bundle.slots.map((slot, slotIdx) => (
              <section
                key={slot.id}
                className="surface-card rounded-3xl border p-4 sm:p-5 space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div
                      className="text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Step {slotIdx + 1} of {bundle.slots.length}
                    </div>
                    <h2 className="text-[1.0625rem] font-bold">{slot.slotName}</h2>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    Required
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {slot.items.map((item) => {
                    const selected = selections[slot.id] === item.productId;
                    const linkedProduct = productById.get(item.productId);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={!item.isAvailable}
                        onClick={() =>
                          setSelections((prev) => ({
                            ...prev,
                            [slot.id]: item.productId
                          }))
                        }
                        className="flex items-center justify-between gap-3 rounded-2xl border p-3 text-left transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        style={{
                          borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-canvas)'
                        }}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <DrinkImage
                            src={linkedProduct?.imagePath ?? null}
                            alt={item.productName}
                            className="h-12 w-12 shrink-0 rounded-xl"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {selected ? (
                                <Check
                                  className="h-4 w-4 shrink-0"
                                  style={{ color: 'var(--accent-primary)' }}
                                  aria-hidden="true"
                                />
                              ) : null}
                              <span className="truncate text-[0.875rem] font-bold">
                                {item.productName}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 text-[0.75rem] tabular-nums"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {item.surchargeCents > 0
                                ? `+${formatUsdCents(item.surchargeCents)}`
                                : 'Included in combo'}
                            </div>
                            {!item.isAvailable && item.unavailableReason ? (
                              <div
                                className="mt-0.5 text-[0.6875rem] font-semibold"
                                style={{ color: 'var(--signal-sold-out)' }}
                              >
                                {item.unavailableReason}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Barista Predefined Options & Unlocked Customization Controls */}
                {(() => {
                  const activeSlotItem =
                    slot.items.find((i) => i.productId === selections[slot.id]) ??
                    slot.items.find((i) => i.isDefault && i.isAvailable) ??
                    slot.items[0];
                  const detail = activeSlotItem
                    ? detailByProductId.get(activeSlotItem.productId)
                    : undefined;
                  if (!activeSlotItem || !detail || detail.optionGroups.length === 0) return null;

                  const stateKey = `${slot.id}:${activeSlotItem.productId}`;
                  const currentMap =
                    slotOptionMaps[stateKey] ??
                    buildInitialComboOptionMap(detail, activeSlotItem.defaultOptionValueIds);
                  const { visibleGroups } = computeVisibleGroups(detail, currentMap);
                  const unlockedSet = new Set(activeSlotItem.unlockedOptionGroupIds ?? []);
                  const allowMod = activeSlotItem.allowModifiers !== false;

                  return (
                    <div
                      className="mt-2 space-y-3 rounded-2xl border p-3.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)'
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className="text-[0.75rem] font-bold uppercase tracking-wider"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Barista Recipe &amp; Options · {activeSlotItem.productName}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor:
                              allowMod && unlockedSet.size > 0
                                ? 'var(--accent-tint)'
                                : 'var(--bg-subtle)',
                            color:
                              allowMod && unlockedSet.size > 0
                                ? 'var(--accent-primary)'
                                : 'var(--text-secondary)'
                          }}
                        >
                          {allowMod && unlockedSet.size > 0 ? (
                            <>
                              <Unlock className="h-3 w-3" aria-hidden="true" />
                              <span>{unlockedSet.size} unlocked to customize</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              <span>Fixed Barista Recipe</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {visibleGroups.map((group) => {
                          const isUnlocked = allowMod && unlockedSet.has(group.id);
                          const pickedIds = currentMap.get(group.id) ?? [];
                          const pickedLabels = group.values
                            .filter((v) => pickedIds.includes(v.id))
                            .map((v) => v.label);

                          if (!isUnlocked) {
                            return (
                              <div
                                key={group.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[0.8125rem]"
                                style={{ backgroundColor: 'var(--bg-subtle)' }}
                              >
                                <span
                                  className="inline-flex items-center gap-1.5 font-medium"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>{group.name}</span>
                                </span>
                                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                                  {pickedLabels.length > 0 ? pickedLabels.join(', ') : 'Barista Default'}
                                </span>
                              </div>
                            );
                          }

                          return (
                            <div key={group.id} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-[0.8125rem]">
                                <span className="inline-flex items-center gap-1.5 font-semibold">
                                  <Unlock
                                    className="h-3 w-3"
                                    style={{ color: 'var(--accent-primary)' }}
                                    aria-hidden="true"
                                  />
                                  <span>{group.name}</span>
                                </span>
                                <span className="text-[0.6875rem] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                  Unlocked
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {group.values
                                  .filter((val) => val.isAvailable)
                                  .map((val) => {
                                    const active = pickedIds.includes(val.id);
                                    return (
                                      <button
                                        key={val.id}
                                        type="button"
                                        onClick={() => {
                                          const nextMap = nextSelectionsOnOptionClick(
                                            currentMap,
                                            detail,
                                            group,
                                            val.id
                                          );
                                          setSlotOptionMaps((prev) => ({
                                            ...prev,
                                            [stateKey]: nextMap
                                          }));
                                        }}
                                        className="min-h-[34px] rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-all cursor-pointer active:scale-95"
                                        style={{
                                          borderColor: active
                                            ? 'var(--accent-primary)'
                                            : 'var(--border-subtle)',
                                          backgroundColor: active
                                            ? 'var(--accent-primary)'
                                            : 'var(--bg-surface)',
                                          color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                                        }}
                                      >
                                        {val.label}
                                      </button>
                                    );
                                  })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </section>
            ))}
          </div>

          {/* Quantity Summary Card + Viewport-Fixed Floating Add Combo Pill */}
          <div
            className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-4 sm:p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <QuantityStepper value={quantity} onChange={setQuantity} min={1} max={12} />
            <div className="text-right">
              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Combo Total
              </div>
              <div
                className="font-display text-[1.25rem] font-extrabold tabular-nums"
                style={{ color: 'var(--price-accent)' }}
              >
                {formatUsdCents(totalPriceCents)}
              </div>
            </div>
          </div>

          {(() => {
            const floatingPill = (
              <div className="pointer-events-none fixed bottom-[calc(5.25rem+var(--safe-bottom))] right-4 z-40 md:bottom-6 md:right-8">
                <Button
                  type="button"
                  className="pointer-events-auto rounded-full px-6 py-3 text-[0.9375rem] shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
                  disabled={!bundle.isAvailableNow}
                  loading={addBundleMutation.isPending}
                  loadingLabel="Adding Combo…"
                  onClick={() => addBundleMutation.mutate()}
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>Add Combo to Bag · {formatUsdCents(totalPriceCents)}</span>
                </Button>
              </div>
            );
            return typeof document !== 'undefined'
              ? createPortal(floatingPill, document.body)
              : floatingPill;
          })()}
        </div>
      </div>
    </div>
  );
}
