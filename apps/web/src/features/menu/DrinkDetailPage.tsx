import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Coffee,
  Flame,
  Heart,
  Lock,
  ShieldCheck,
  Snowflake
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ALLERGEN_TAG_LABELS,
  DIETARY_TAG_LABELS,
  formatUsdCents,
  type OptionGroupDto,
  type ProductDetailDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { DrinkDetailSkeleton } from '../../design-system/PageSkeletons.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';
import {
  DrinkConfiguratorPanel,
  computeDrinkConfiguration,
  computeVisibleGroups,
  getInitialSelections,
  getServingBadgeLabel,
  isFoodProduct,
  nextSelectionsOnOptionClick
} from './DrinkConfiguratorPanel.js';

export function DrinkDetailPage() {
  const { slug = '' } = useParams();
  const [searchParams] = useSearchParams();
  const editItemId = searchParams.get('editItem');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { adapter, isTelegram } = usePlatform();
  const { customer, continueAsGuest } = useCustomerAuth();
  const pickupLocation = useOptionalPickupLocation();
  const branchId = pickupLocation?.selectedLocation?.id;
  const branchName = pickupLocation?.selectedLocation?.name;
  const activeMerchantSlug = getActiveMerchantSlug() ?? 'kampot-coffee';
  const { locale } = useI18n();
  const { showToast } = useToast();
  const [startingGuest, setStartingGuest] = useState(false);
  const initializedKeyRef = useRef<string | null>(null);
  useInventoryLiveSync(true, branchId);

  usePlatformBackButton(true, () => navigate(editItemId ? '/cart' : '/'));

  const detailQuery = useQuery({
    queryKey: ['product', activeMerchantSlug, slug, branchId ?? null],
    queryFn: async () =>
      (await api.menu.detail(slug, branchId ? { branchId } : undefined)).product,
    enabled: Boolean(slug)
  });

  const cartQuery = useQuery({
    queryKey: ['cart', activeMerchantSlug, branchId ?? null],
    queryFn: async () => (await api.cart.get(branchId ? { branchId } : undefined)).cart,
    enabled: Boolean(editItemId && customer)
  });

  const product = detailQuery.data;
  const editingCartItem = useMemo(
    () => (editItemId ? cartQuery.data?.items.find((i) => i.id === editItemId) ?? null : null),
    [editItemId, cartQuery.data?.items]
  );

  const isEditingBundleItem = Boolean(editItemId && editingCartItem?.bundleId);
  const bundlesQuery = useQuery({
    queryKey: ['bundles', activeMerchantSlug, branchId ?? null],
    queryFn: () => api.bundles.list(branchId ? { branchId } : undefined).catch(() => null),
    enabled: isEditingBundleItem,
    retry: false
  });

  const comboEditLock = useMemo(() => {
    if (!isEditingBundleItem || !editingCartItem) {
      return {
        isBundleItem: false,
        isResolved: true,
        bundleName: null as string | null,
        canCustomize: true,
        lockedGroupIds: undefined as Set<string> | undefined
      };
    }
    const bundles = bundlesQuery.data?.bundles ?? [];
    const matchedBundle = bundles.find((b) => b.id === editingCartItem.bundleId);
    const matchedSlot =
      matchedBundle?.slots.find((s) => s.slotName === editingCartItem.bundleSlotNameSnapshot) ??
      matchedBundle?.slots.find((s) =>
        s.items.some((si) => si.productId === editingCartItem.productId)
      );
    const matchedSlotItem = matchedSlot?.items.find(
      (si) => si.productId === editingCartItem.productId
    );
    const isResolved = !bundlesQuery.isLoading;
    const canCustomize = Boolean(
      isResolved &&
        matchedSlotItem &&
        matchedSlotItem.allowModifiers !== false &&
        (matchedSlotItem.unlockedOptionGroupIds?.length ?? 0) > 0
    );
    const unlockedIds = new Set(
      canCustomize ? (matchedSlotItem?.unlockedOptionGroupIds ?? []) : []
    );
    const lockedGroupIds = new Set(
      (product?.optionGroups ?? []).filter((g) => !unlockedIds.has(g.id)).map((g) => g.id)
    );
    return {
      isBundleItem: true,
      isResolved,
      bundleName: matchedBundle?.name ?? editingCartItem.bundleNameSnapshot ?? 'Combo Deal',
      canCustomize,
      lockedGroupIds
    };
  }, [
    isEditingBundleItem,
    editingCartItem,
    bundlesQuery.data?.bundles,
    bundlesQuery.isLoading,
    product
  ]);

  const [selections, setSelections] = useState<Map<string, string[]>>(() => new Map());
  const [optionQuantities, setOptionQuantities] = useState<Map<string, number>>(() => new Map());
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;
    const initKey = `${product.id}:${editingCartItem?.id ?? 'new'}`;
    if (initializedKeyRef.current === initKey) {
      return;
    }
    initializedKeyRef.current = initKey;

    if (editingCartItem && editingCartItem.productId === product.id) {
      const next = new Map<string, string[]>();
      const qtyMap = new Map<string, number>();
      const selectedIdSet = new Set(editingCartItem.options.map((o) => o.optionValueId));
      for (const opt of editingCartItem.options) {
        if ((opt.quantity ?? 1) > 1) {
          qtyMap.set(opt.optionValueId, opt.quantity!);
        }
      }
      for (const grp of product.optionGroups) {
        const picked = grp.values.filter((v) => selectedIdSet.has(v.id)).map((v) => v.id);
        if (picked.length > 0 || grp.selectionType === 'multi') {
          next.set(grp.id, picked);
        }
      }
      setSelections(next);
      setOptionQuantities(qtyMap);
      setQuantity(editingCartItem.quantity);
      setNote(editingCartItem.specialInstructions ?? '');
      setSubmitError(null);
      return;
    }

    setSelections(getInitialSelections(product));
    setOptionQuantities(new Map());
    setQuantity(1);
    setNote('');
    setSubmitError(null);
  }, [product, editingCartItem]);

  const { visibleGroups } = useMemo(
    () => computeVisibleGroups(product, selections),
    [product, selections]
  );

  const {
    selectedOptionIds,
    selectedOptionQuantities,
    unitTotalCents,
    lineTotalCents,
    summaryLabels,
    effectiveAllergens,
    effectiveDietaryTags,
    allClaimsVerified
  } = useMemo(
    () =>
      computeDrinkConfiguration({
        product,
        visibleGroups,
        selections,
        optionQuantities,
        quantity,
        basePriceOverrideCents:
          comboEditLock.isBundleItem && editingCartItem?.allocatedUnitPriceCents != null
            ? editingCartItem.allocatedUnitPriceCents
            : undefined
      }),
    [
      product,
      visibleGroups,
      selections,
      optionQuantities,
      quantity,
      comboEditLock.isBundleItem,
      editingCartItem?.allocatedUnitPriceCents
    ]
  );

  const modifierPreviewQuery = useQuery({
    queryKey: [
      'product-serving-preview',
      activeMerchantSlug,
      slug,
      branchId ?? null,
      selectedOptionIds.join(','),
      JSON.stringify(selectedOptionQuantities)
    ],
    queryFn: async () =>
      (
        await api.menu.detail(slug, {
          branchId,
          optionValueIds: selectedOptionIds,
          optionQuantities: selectedOptionQuantities
        })
      ).product,
    enabled: Boolean(branchId && slug && product && selectedOptionIds.length > 0),
    placeholderData: (prev) => prev
  });

  const effectiveProduct = modifierPreviewQuery.data ?? product;
  const effectiveAvailable = effectiveProduct?.isAvailable ?? true;
  const effectiveMaxOrderable = effectiveProduct
    ? effectiveAvailable
      ? Math.max(0, effectiveProduct.maxOrderableQuantity ?? 20)
      : 0
    : 20;
  const stepperMaxQuantity = Math.max(1, effectiveMaxOrderable || 20);
  const optionLimitsByValueId = useMemo(() => {
    const map = new Map<string, number>();
    for (const grp of effectiveProduct?.optionGroups ?? []) {
      for (const v of grp.values) {
        if (v.maxAvailableQuantity !== undefined) {
          map.set(v.id, v.maxAvailableQuantity);
        }
      }
    }
    return map;
  }, [effectiveProduct]);

  useEffect(() => {
    if (effectiveMaxOrderable > 0 && quantity > effectiveMaxOrderable) {
      setQuantity(effectiveMaxOrderable);
    }
  }, [effectiveMaxOrderable, quantity]);

  const favoriteMutation = useMutation({
    mutationFn: async () => {
      if (!customer && !isTelegram) {
        await continueAsGuest({ displayName: 'Guest' });
      }
      return api.favorites.create({
        productId: product!.id,
        optionValueIds: selectedOptionIds,
        ...(Object.keys(selectedOptionQuantities).length > 0
          ? { optionQuantities: selectedOptionQuantities }
          : {}),
        specialInstructions: note.trim() ? note.trim() : null
      });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['favorites'] });
      adapter.triggerHaptic('success');
      showToast(`Saved "${res.favorite.label}" to Favorites`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save favorite.', 'error');
    }
  });

  const addMutation = useMutation({
    mutationFn: () =>
      editItemId
        ? api.cart.updateItem(editItemId, {
            quantity: comboEditLock.isBundleItem
              ? (editingCartItem?.quantity ?? quantity)
              : quantity,
            optionValueIds: selectedOptionIds,
            ...(Object.keys(selectedOptionQuantities).length > 0
              ? { optionQuantities: selectedOptionQuantities }
              : {}),
            ...(branchId ? { branchId } : {}),
            specialInstructions: note.trim() ? note.trim() : null
          })
        : api.cart.addItem({
            productId: product!.id,
            quantity,
            optionValueIds: selectedOptionIds,
            ...(Object.keys(selectedOptionQuantities).length > 0
              ? { optionQuantities: selectedOptionQuantities }
              : {}),
            ...(branchId ? { branchId } : {}),
            specialInstructions: note.trim() ? note.trim() : null
          }),
    onSuccess: (res) => {
      qc.setQueryData(['cart', activeMerchantSlug, branchId ?? null], res.cart);
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('cart_save');
      adapter.triggerHaptic('success');
      showToast(
        editItemId
          ? `Updated ${product!.name} in bag`
          : `Added ${quantity}× ${product!.name} to bag`
      );
      navigate(buildMerchantPath('/cart', getActiveMerchantSlug()));
    },
    onError: (err) => {
      adapter.triggerHaptic('error');
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to save drink to cart.'
      );
    }
  });

  function handleOptionQuantityChange(optionValueId: string, delta: number, maxQty: number) {
    if (
      comboEditLock.isBundleItem &&
      (!comboEditLock.canCustomize ||
        product?.optionGroups.some(
          (g) => comboEditLock.lockedGroupIds?.has(g.id) && g.values.some((v) => v.id === optionValueId)
        ))
    ) {
      return;
    }
    setSubmitError(null);
    adapter.triggerHaptic('light');
    setOptionQuantities((prev) => {
      const next = new Map(prev);
      const current = next.get(optionValueId) ?? 1;
      const updated = Math.max(1, Math.min(maxQty, current + delta));
      if (updated <= 1) {
        next.delete(optionValueId);
      } else {
        next.set(optionValueId, updated);
      }
      return next;
    });
  }

  function handleOptionClick(group: OptionGroupDto, valueId: string) {
    if (
      comboEditLock.isBundleItem &&
      (!comboEditLock.canCustomize || comboEditLock.lockedGroupIds?.has(group.id))
    ) {
      return;
    }
    setSubmitError(null);
    adapter.triggerHaptic('light');
    if (group.selectionType === 'multi') {
      const currentlySelected = (selections.get(group.id) ?? []).includes(valueId);
      if (currentlySelected) {
        setOptionQuantities((prev) => {
          const next = new Map(prev);
          next.delete(valueId);
          return next;
        });
      }
    }
    setSelections((prev) => nextSelectionsOnOptionClick(prev, product, group, valueId));
  }

  async function handleAddToCart() {
    if (
      !product ||
      !effectiveAvailable ||
      effectiveMaxOrderable === 0 ||
      startingGuest ||
      addMutation.isPending ||
      (comboEditLock.isBundleItem && (!comboEditLock.isResolved || !comboEditLock.canCustomize))
    ) {
      return;
    }
    if (!customer && !isTelegram) {
      setStartingGuest(true);
      try {
        await continueAsGuest({ displayName: 'Guest' });
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Could not start guest session',
          'error'
        );
        return;
      } finally {
        setStartingGuest(false);
      }
    }
    addMutation.mutate();
  }

  if (detailQuery.isLoading) {
    return <DrinkDetailSkeleton />;
  }

  if (detailQuery.isError || !product) {
    return (
      <ErrorBanner
        title="Drink not found"
        message="This beverage may have been removed or renamed."
        action={
          <Link
            to={buildMerchantPath('/', getActiveMerchantSlug())}
            className="text-[0.875rem] font-semibold underline"
          >
            Back to Menu
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5 pb-28">
      {!isTelegram ? (
        <div>
          <Link
            to={editItemId ? '/cart' : '/'}
            className="inline-flex min-h-[36px] items-center gap-1.5 text-[0.9375rem] font-medium hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{editItemId ? 'Back to Bag' : 'Back to Menu'}</span>
          </Link>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
        {/* Image Column */}
        <div className="md:col-span-5">
          <div className="md:sticky md:top-[calc(var(--header-height)+1.5rem)]">
            <DrinkImage
              src={product.imagePath}
              alt={product.name}
              className="aspect-square w-full rounded-3xl sm:aspect-[4/4.4]"
            />
          </div>
        </div>

        {/* Configuration Column */}
        <div className="space-y-7 md:col-span-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)'
                }}
              >
                {product.categoryName}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                {product.temperatureMode === 'iced_only' ? (
                  <Snowflake className="h-3 w-3" aria-hidden="true" />
                ) : product.temperatureMode === 'hot_only' ? (
                  <Flame className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Coffee className="h-3 w-3" aria-hidden="true" />
                )}
                <span>
                  {isFoodProduct(product)
                    ? product.temperatureMode === 'iced_only'
                      ? 'Chilled & Fresh'
                      : 'Served Warm'
                    : getServingBadgeLabel(product.temperatureMode)}
                </span>
              </span>
              {product.availabilityWindowLabel ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  <span>{product.availabilityWindowLabel}</span>
                </span>
              ) : null}
              {product.activeDiscount ? (
                <span
                  className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-bold"
                  style={{
                    backgroundColor: 'var(--signal-ready-bg)',
                    color: 'var(--signal-ready)'
                  }}
                >
                  {product.activeDiscount.badgeLabel}
                </span>
              ) : product.activePriceLabel ? (
                <span
                  className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {product.activePriceLabel}
                </span>
              ) : null}
              {!product.isAvailable ? <SoldOutBadge /> : null}
            </div>

            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight sm:text-[1.875rem]">
                {product.name}
              </h1>
              <button
                type="button"
                aria-label="Save favorite configuration"
                disabled={favoriteMutation.isPending}
                onClick={() => favoriteMutation.mutate()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <Heart className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <span>{favoriteMutation.isPending ? 'Saving…' : 'Save Favorite'}</span>
              </button>
            </div>
            <p className="text-[0.9375rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {product.description}
            </p>

            {effectiveAllergens.length > 0 || effectiveDietaryTags.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {effectiveAllergens.length > 0 ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: 'var(--signal-danger-bg)',
                      color: 'var(--signal-danger)'
                    }}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Contains:{' '}
                      {effectiveAllergens
                        .map((tag) => ALLERGEN_TAG_LABELS[tag][locale])
                        .join(', ')}
                    </span>
                  </span>
                ) : null}
                {effectiveDietaryTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: 'var(--accent-tint)',
                      color: 'var(--accent-primary)'
                    }}
                  >
                    {DIETARY_TAG_LABELS[tag][locale]}
                  </span>
                ))}
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.75rem] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: allClaimsVerified ? 'var(--accent-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {allClaimsVerified ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Merchant-verified claim</span>
                    </>
                  ) : (
                    <span>Unreviewed metadata — confirm with barista</span>
                  )}
                </span>
              </div>
            ) : null}

            {/* Live Barista Cup Summary Strip */}
            {summaryLabels.length > 0 ? (
              <div
                className="rounded-2xl border px-3.5 py-2.5"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)'
                }}
              >
                <div
                  className="text-[0.6875rem] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {isFoodProduct(product) ? 'Your Order Configuration' : 'Your Cup Configuration'}
                </div>
                <p className="mt-0.5 text-[0.8125rem] font-semibold leading-snug">
                  {summaryLabels.join(' · ')}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="space-y-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span
                    key={unitTotalCents}
                    className="animate-pop tabular-nums inline-block text-[1.375rem] font-extrabold"
                    style={{ color: 'var(--price-accent)' }}
                  >
                    {formatUsdCents(
                      !comboEditLock.isBundleItem &&
                        product.activeDiscount &&
                        product.discountedPriceCents != null
                        ? Math.max(0, unitTotalCents - (product.basePriceCents - product.discountedPriceCents))
                        : unitTotalCents
                    )}
                  </span>
                  {!comboEditLock.isBundleItem &&
                  product.activeDiscount &&
                  product.discountedPriceCents != null &&
                  product.discountedPriceCents < product.basePriceCents ? (
                    <span
                      className="tabular-nums text-[0.9375rem] line-through"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {formatUsdCents(unitTotalCents)}
                    </span>
                  ) : null}
                </div>
                {branchId &&
                effectiveAvailable &&
                effectiveProduct?.servingsRemaining !== null &&
                effectiveProduct?.servingsRemaining !== undefined &&
                effectiveProduct.servingsRemaining > 0 ? (
                  <p className="text-[0.75rem] font-medium tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    Up to {effectiveProduct.servingsRemaining} available at this branch · Reserved at checkout
                  </p>
                ) : null}
              </div>
              <QuantityStepper
                value={quantity}
                max={stepperMaxQuantity}
                disabled={comboEditLock.isBundleItem || !effectiveAvailable || effectiveMaxOrderable === 0}
                onChange={setQuantity}
              />
            </div>
          </div>

          {comboEditLock.isBundleItem && comboEditLock.isResolved && !comboEditLock.canCustomize ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                <div>
                  <p className="text-[0.875rem] font-bold">Fixed Barista Recipe</p>
                  <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {comboEditLock.bundleName} locks all modifiers for {product.name}. Manage or remove the combo from your bag.
                  </p>
                </div>
              </div>
              <Link
                to={buildMerchantPath('/cart', activeMerchantSlug)}
                className="inline-flex min-h-[36px] items-center rounded-full border px-3.5 text-[0.8125rem] font-semibold"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                Back to Bag
              </Link>
            </div>
          ) : comboEditLock.isBundleItem && comboEditLock.isResolved && comboEditLock.canCustomize ? (
            <div
              className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-[0.8125rem]"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <span>
                Part of <strong>{comboEditLock.bundleName}</strong> · Locked options follow the barista recipe; unlocked options can be updated here.
              </span>
            </div>
          ) : null}

          {product.hiddenAtBranch ? (
            <ErrorBanner
              title="Not offered at this branch"
              message={`${product.name} is currently hidden at ${branchName ?? 'the selected pickup branch'}. Switch to another branch on the menu to order it.`}
            />
          ) : null}

          {!product.hiddenAtBranch && product.outsideAvailabilityWindow ? (
            <ErrorBanner
              title="Outside serving window"
              message={`${product.name} is currently unavailable (${product.availabilityWindowLabel ? `Available ${product.availabilityWindowLabel}` : 'outside active window'}).`}
            />
          ) : null}

          {submitError ? <ErrorBanner message={submitError} /> : null}

          {/* Real-World Option Groups */}
          <DrinkConfiguratorPanel
            visibleGroups={visibleGroups}
            selections={selections}
            optionQuantities={optionQuantities}
            optionLimitsByValueId={optionLimitsByValueId}
            lockedGroupIds={comboEditLock.lockedGroupIds}
            disableNote={comboEditLock.isBundleItem && !comboEditLock.canCustomize}
            note={note}
            onOptionClick={handleOptionClick}
            onOptionQuantityChange={handleOptionQuantityChange}
            onNoteChange={setNote}
          />

          {/* Viewport-Fixed Floating Add to Cart Pill (portaled to body so transforms never trap it) */}
          {(() => {
            const comboSubmitLocked =
              comboEditLock.isBundleItem && (!comboEditLock.isResolved || !comboEditLock.canCustomize);
            const floatingPill = (
              <div className="pointer-events-none fixed bottom-[calc(5.25rem+var(--safe-bottom))] right-4 z-40 md:bottom-6 md:right-8">
                <Button
                  className="pointer-events-auto rounded-full px-6 py-3 text-[0.9375rem] shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
                  disabled={!effectiveAvailable || effectiveMaxOrderable === 0 || comboSubmitLocked}
                  loading={startingGuest || addMutation.isPending}
                  loadingLabel={editItemId ? 'Updating…' : 'Adding…'}
                  onClick={() => void handleAddToCart()}
                >
                  {comboSubmitLocked
                    ? comboEditLock.isResolved
                      ? 'Recipe Locked in Combo'
                      : 'Checking Combo Recipe…'
                    : effectiveAvailable && effectiveMaxOrderable > 0
                      ? editItemId
                        ? `Update Bag · ${formatUsdCents(lineTotalCents)}`
                        : `Add to Cart · ${formatUsdCents(lineTotalCents)}`
                      : product.hiddenAtBranch
                        ? 'Not Offered at Branch'
                        : product.outsideAvailabilityWindow && product.availabilityWindowLabel
                          ? `Available ${product.availabilityWindowLabel}`
                          : 'Currently Sold Out'}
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
