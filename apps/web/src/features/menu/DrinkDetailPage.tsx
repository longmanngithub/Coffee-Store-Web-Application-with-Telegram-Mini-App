import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Coffee,
  Flame,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  Snowflake
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ALLERGEN_TAG_LABELS,
  DIETARY_TAG_LABELS,
  formatUsdCents,
  formatUsdDelta,
  type AllergenTag,
  type OptionGroupDto,
  type ProductDetailDto,
  type TemperatureMode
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

function isFoodProduct(product: ProductDetailDto): boolean {
  return product.optionGroups.some((g) => g.code === 'warming');
}

function getServingBadgeLabel(mode: TemperatureMode): string {
  switch (mode) {
    case 'hot_only':
      return 'Hot Only';
    case 'iced_only':
      return 'Iced Only';
    case 'hot_and_iced':
      return 'Hot & Iced';
  }
}

function getMilkTypeTag(code: string): string {
  if (code === 'no_milk') return 'Black';
  if (code === 'whole' || code === 'skim') return 'Dairy';
  return 'Plant-based';
}

function getSweetnessDots(code: string, label = ''): number {
  const match = `${code} ${label}`.match(/(\d+)/);
  if (match) {
    const pct = Number.parseInt(match[1]!, 10);
    if (pct <= 0) return 0;
    if (pct <= 30) return 1;
    if (pct <= 60) return 2;
    if (pct <= 85) return 3;
    return 4;
  }
  return 2;
}

function getIceCubesCount(code: string, label = ''): number {
  const combined = `${code} ${label}`.toLowerCase();
  if (combined.includes('no') || combined.includes('zero')) return 0;
  if (combined.includes('less') || combined.includes('light')) return 1;
  if (combined.includes('extra') || combined.includes('more') || combined.includes('heavy')) return 3;
  return 2;
}

function getInitialSelections(product: ProductDetailDto): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const tempGroup = product.optionGroups.find((g) => g.code === 'temperature');
  let isIced = product.temperatureMode === 'iced_only';

  if (product.temperatureMode === 'hot_and_iced' && tempGroup) {
    const defaultId =
      tempGroup.defaultOptionValueId ??
      tempGroup.values.find((v) => v.isAvailable)?.id ??
      tempGroup.values[0]?.id;
    if (defaultId) {
      map.set(tempGroup.id, [defaultId]);
      const chosen = tempGroup.values.find((v) => v.id === defaultId);
      isIced = chosen?.code === 'iced';
    }
  }

  for (const grp of product.optionGroups) {
    if (grp.code === 'temperature') continue;
    if (grp.onlyWhenIced && !isIced) continue;
    if (grp.selectionType === 'single' && grp.isRequired) {
      const preferred = grp.values.find(
        (v) => v.id === grp.defaultOptionValueId && v.isAvailable && (!v.onlyWhenIced || isIced)
      );
      const fallback = grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIced));
      const picked = preferred ?? fallback;
      if (picked) {
        map.set(grp.id, [picked.id]);
      }
    } else if (grp.selectionType === 'multi') {
      map.set(grp.id, []);
    }
  }

  return map;
}

function CupSizeGraphic({
  code,
  label = '',
  active
}: {
  code: string;
  label?: string;
  active: boolean;
}) {
  const ozMatch = `${label} ${code}`.match(/(\d+)\s*oz/i);
  let cupHeight = 34;
  let cupWidth = 27;
  if (ozMatch) {
    const oz = Number.parseInt(ozMatch[1]!, 10);
    if (oz <= 9) {
      cupHeight = 29;
      cupWidth = 23;
    } else if (oz <= 13) {
      cupHeight = 34;
      cupWidth = 27;
    } else if (oz <= 17) {
      cupHeight = 40;
      cupWidth = 31;
    } else {
      cupHeight = 45;
      cupWidth = 34;
    }
  } else if (code.toLowerCase().includes('large') || code.toLowerCase().includes('xl')) {
    cupHeight = 42;
    cupWidth = 32;
  } else if (code.toLowerCase().includes('small') || code.toLowerCase().includes('short')) {
    cupHeight = 29;
    cupWidth = 23;
  }

  return (
    <span
      className="flex h-14 w-14 items-center justify-center rounded-full transition-all"
      style={{
        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-subtle)',
        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
        boxShadow: active ? 'inset 0 0 0 2px var(--accent-primary)' : 'none'
      }}
      aria-hidden="true"
    >
      <svg
        width={cupWidth}
        height={cupHeight}
        viewBox="0 0 36 46"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Lid */}
        <path
          d="M5 10.5C5 9.12 6.12 8 7.5 8H28.5C29.88 8 31 9.12 31 10.5V12.5H5V10.5Z"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M9 8L10.5 4.5H25.5L27 8"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Cup tapered body */}
        <path
          d="M8 12.5L10.8 40.5C10.95 41.9 12.1 43 13.5 43H22.5C23.9 43 25.05 41.9 25.2 40.5L28 12.5H8Z"
          fill={active ? 'currentColor' : 'none'}
          fillOpacity={active ? 0.14 : 0}
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Sleeve band */}
        <path
          d="M9.4 22H26.6M10.1 31H25.9"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <circle cx="18" cy="26.5" r="2.2" fill="currentColor" />
      </svg>
    </span>
  );
}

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

  const isIced = useMemo(() => {
    if (!product) return false;
    if (product.temperatureMode === 'iced_only') return true;
    if (product.temperatureMode === 'hot_only') return false;
    const tempGrp = product.optionGroups.find((g) => g.code === 'temperature');
    if (!tempGrp) return false;
    const selectedId = (selections.get(tempGrp.id) ?? [])[0];
    return tempGrp.values.find((v) => v.id === selectedId)?.code === 'iced';
  }, [product, selections]);

  const visibleGroups = useMemo(() => {
    if (!product) return [];
    return product.optionGroups
      .filter((g) => !g.onlyWhenIced || isIced)
      .map((g) => {
        const tempFiltered = g.values.filter((v) => !v.onlyWhenIced || isIced);
        if (g.code !== 'milk') {
          return { ...g, values: tempFiltered };
        }
        const defaultVal = g.values.find((v) => v.id === g.defaultOptionValueId);
        const hideNoMilk = Boolean(defaultVal && defaultVal.code !== 'no_milk');
        if (!hideNoMilk) {
          return { ...g, values: tempFiltered };
        }
        const selectedMilkIds = new Set(selections.get(g.id) ?? []);
        return {
          ...g,
          values: tempFiltered.filter((v) => v.code !== 'no_milk' || selectedMilkIds.has(v.id))
        };
      });
  }, [product, isIced, selections]);

  const {
    selectedOptionIds,
    selectedOptionQuantities,
    unitTotalCents,
    lineTotalCents,
    summaryLabels,
    effectiveAllergens,
    effectiveDietaryTags,
    allClaimsVerified
  } = useMemo(() => {
    if (!product) {
      return {
        selectedOptionIds: [] as string[],
        selectedOptionQuantities: {} as Record<string, number>,
        unitTotalCents: 0,
        lineTotalCents: 0,
        summaryLabels: [] as string[],
        effectiveAllergens: [] as AllergenTag[],
        effectiveDietaryTags: [] as NonNullable<ProductDetailDto['dietaryTags']>,
        allClaimsVerified: false
      };
    }

    const foodItem = isFoodProduct(product);
    const ids: string[] = [];
    const qtyRecord: Record<string, number> = {};
    const labels: string[] = [];
    const allergenSet = new Set<AllergenTag>(product.allergens ?? []);
    let claimsVerified = product.allergenClaimStatus === 'merchant_verified';
    if (!foodItem) {
      if (product.temperatureMode === 'hot_only') {
        labels.push('Hot');
      } else if (product.temperatureMode === 'iced_only') {
        labels.push('Iced');
      }
    }
    let delta = 0;

    for (const grp of visibleGroups) {
      const pickedIds = selections.get(grp.id) ?? [];
      for (const val of grp.values) {
        if (pickedIds.includes(val.id)) {
          const maxQty = grp.selectionType === 'multi' ? Math.max(1, val.maxQuantity ?? 1) : 1;
          const optQty =
            grp.selectionType === 'multi'
              ? Math.max(1, Math.min(maxQty, optionQuantities.get(val.id) ?? 1))
              : 1;
          ids.push(val.id);
          if (optQty > 1) {
            qtyRecord[val.id] = optQty;
          }
          const isAddon = grp.code === 'addon' || grp.code === 'food_addons';
          labels.push(
            isAddon
              ? optQty > 1
                ? `+${optQty}× ${val.label}`
                : `+${val.label}`
              : optQty > 1
                ? `${optQty}× ${val.label}`
                : val.label
          );
          delta += val.priceDeltaCents * optQty;
          for (const alg of val.allergens ?? []) {
            allergenSet.add(alg);
          }
          if ((val.allergens?.length ?? 0) > 0 && val.allergenClaimStatus !== 'merchant_verified') {
            claimsVerified = false;
          }
        }
      }
    }

    const filteredDietary = (product.dietaryTags ?? []).filter((tag) => {
      if ((tag === 'dairy_free' || tag === 'vegan') && allergenSet.has('dairy')) return false;
      if (tag === 'nut_free' && (allergenSet.has('nuts') || allergenSet.has('peanuts'))) return false;
      if (tag === 'gluten_free' && allergenSet.has('gluten')) return false;
      return true;
    });

    const unit = product.basePriceCents + delta;
    return {
      selectedOptionIds: ids,
      selectedOptionQuantities: qtyRecord,
      unitTotalCents: unit,
      lineTotalCents: unit * quantity,
      summaryLabels: labels,
      effectiveAllergens: Array.from(allergenSet),
      effectiveDietaryTags: filteredDietary,
      allClaimsVerified: claimsVerified
    };
  }, [product, visibleGroups, selections, optionQuantities, quantity]);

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
            quantity,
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
    setSelections((prev) => {
      const next = new Map(prev);
      if (group.selectionType === 'single') {
        next.set(group.id, [valueId]);

        if (group.code === 'temperature' && product) {
          const pickedCode = group.values.find((v) => v.id === valueId)?.code;
          const nextIsIced = pickedCode === 'iced';

          for (const g of product.optionGroups) {
            if (g.onlyWhenIced) {
              if (!nextIsIced) {
                next.delete(g.id);
              } else if (!next.get(g.id)?.length) {
                const def =
                  g.values.find((v) => v.id === g.defaultOptionValueId && v.isAvailable) ??
                  g.values.find((v) => v.isAvailable);
                if (def) next.set(g.id, [def.id]);
              }
            } else if (!nextIsIced) {
              const icedOnlyIds = new Set(
                g.values.filter((v) => v.onlyWhenIced).map((v) => v.id)
              );
              if (icedOnlyIds.size > 0) {
                next.set(
                  g.id,
                  (next.get(g.id) ?? []).filter((id) => !icedOnlyIds.has(id))
                );
              }
            }
          }
        }
      } else {
        const current = next.get(group.id) ?? [];
        if (current.includes(valueId)) {
          next.set(
            group.id,
            current.filter((id) => id !== valueId)
          );
        } else {
          next.set(group.id, [...current, valueId]);
        }
      }
      return next;
    });
  }

  async function handleAddToCart() {
    if (
      !product ||
      !effectiveAvailable ||
      effectiveMaxOrderable === 0 ||
      startingGuest ||
      addMutation.isPending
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
    <div className="space-y-5 pb-28 md:pb-6">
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
              {product.activePriceLabel ? (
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
                <span
                  key={unitTotalCents}
                  className="animate-pop tabular-nums inline-block text-[1.375rem] font-extrabold"
                  style={{ color: 'var(--price-accent)' }}
                >
                  {formatUsdCents(unitTotalCents)}
                </span>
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
                disabled={!effectiveAvailable || effectiveMaxOrderable === 0}
                onChange={setQuantity}
              />
            </div>
          </div>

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
          <div className="space-y-6">
            {visibleGroups.map((group) => {
              const chosenIds = selections.get(group.id) ?? [];

              // 1. Temperature Segmented Cards
              if (group.code === 'temperature') {
                return (
                  <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
                    <legend className="flex items-baseline gap-2">
                      <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                      <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        Choose 1
                      </span>
                    </legend>
                    <div className="grid grid-cols-2 gap-3">
                      {group.values.map((val) => {
                        const active = chosenIds.includes(val.id);
                        const disabled = !val.isAvailable;
                        const isIcedVal = val.code === 'iced';
                        return (
                          <button
                            key={val.id}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => handleOptionClick(group, val.id)}
                            className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-[0.9375rem] font-bold transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                            }}
                          >
                            {isIcedVal ? (
                              <Snowflake className="h-4 w-4 shrink-0" aria-hidden="true" />
                            ) : (
                              <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>{val.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              }

              // 2. Tactile Cup Size Cards
              if (group.code === 'size') {
                return (
                  <fieldset key={group.id} className="animate-section-reveal space-y-3">
                    <legend className="flex items-baseline gap-2">
                      <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                      <span
                        className="text-[0.8125rem] font-normal"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Choose 1
                      </span>
                    </legend>

                    <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-stretch">
                      {group.values.map((val) => {
                        const active = chosenIds.includes(val.id);
                        const disabled = !val.isAvailable;
                        return (
                          <button
                            key={val.id}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => handleOptionClick(group, val.id)}
                            className="group flex min-w-[120px] flex-col items-center gap-2 rounded-2xl border px-3 py-3 text-center transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                            }}
                          >
                            <CupSizeGraphic code={val.code} label={val.label} active={active} />
                            <div className="space-y-0.5">
                              <div
                                className="text-[0.8125rem] font-bold leading-tight"
                                style={{
                                  color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                                }}
                              >
                                {val.label}
                              </div>
                              <div
                                className="tabular-nums text-[0.75rem] font-medium"
                                style={{
                                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                                }}
                              >
                                {val.priceDeltaCents > 0 ? formatUsdDelta(val.priceDeltaCents) : 'Included'}
                              </div>
                              {disabled ? (
                                <div
                                  className="text-[0.6875rem] font-medium"
                                  style={{ color: 'var(--signal-danger)' }}
                                >
                                  Sold out
                                </div>
                              ) : null}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              }

              // 3. Ice Level 3-Column Tactile Cards
              if (group.code === 'ice_level') {
                return (
                  <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
                    <legend className="flex items-baseline gap-2">
                      <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                      <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        Choose 1
                      </span>
                    </legend>
                    <div className="grid grid-cols-3 gap-2.5">
                      {group.values.map((val) => {
                        const active = chosenIds.includes(val.id);
                        const disabled = !val.isAvailable;
                        const cubes = getIceCubesCount(val.code, val.label);
                        return (
                          <button
                            key={val.id}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => handleOptionClick(group, val.id)}
                            className="flex min-h-[60px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-2.5 text-center transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                            }}
                          >
                            <span className="flex items-center gap-1" aria-hidden="true">
                              {[1, 2, 3].map((idx) => (
                                <span
                                  key={idx}
                                  className="h-2.5 w-2.5 rounded-[3px] border"
                                  style={{
                                    borderColor:
                                      idx <= cubes ? 'currentColor' : 'var(--border-subtle)',
                                    backgroundColor:
                                      idx <= cubes
                                        ? active
                                          ? 'var(--accent-primary)'
                                          : 'var(--text-secondary)'
                                        : 'transparent',
                                    opacity: idx <= cubes ? 1 : 0.35
                                  }}
                                />
                              ))}
                            </span>
                            <span className="text-[0.8125rem] font-semibold leading-tight">
                              {val.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              }

              // 4. Sweetness Pill Grid
              if (group.code === 'sweetness') {
                return (
                  <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
                    <legend className="flex items-baseline gap-2">
                      <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                      <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {group.isRequired ? 'Choose 1' : 'Optional'}
                      </span>
                    </legend>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {group.values.map((val) => {
                        const active = chosenIds.includes(val.id);
                        const disabled = !val.isAvailable;
                        const dots = getSweetnessDots(val.code, val.label);
                        return (
                          <button
                            key={val.id}
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => handleOptionClick(group, val.id)}
                            className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-left transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                            }}
                          >
                            <span className="text-[0.875rem] font-semibold leading-tight">
                              {val.label}
                            </span>
                            <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                              {[1, 2, 3, 4].map((idx) => (
                                <span
                                  key={idx}
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{
                                    backgroundColor:
                                      idx <= dots
                                        ? active
                                          ? 'var(--accent-primary)'
                                          : 'var(--text-secondary)'
                                        : 'var(--border-subtle)'
                                  }}
                                />
                              ))}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              }

              // 5. Milk & Add-Ons (plus any custom groups): Clean 2-Column Cards
              const isMulti = group.selectionType === 'multi';
              return (
                <fieldset key={group.id} className="animate-section-reveal space-y-2.5">
                  <legend className="flex items-baseline gap-2">
                    <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                    <span
                      className="text-[0.8125rem] font-normal"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {isMulti
                        ? 'Optional · Select any'
                        : group.isRequired
                          ? 'Choose 1'
                          : 'Optional'}
                    </span>
                  </legend>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {group.values.map((val) => {
                      const active = chosenIds.includes(val.id);
                      const optionServerMax = optionLimitsByValueId.get(val.id);
                      const maxQty = isMulti
                        ? Math.max(
                            1,
                            optionServerMax !== undefined
                              ? Math.min(val.maxQuantity ?? 1, optionServerMax)
                              : (val.maxQuantity ?? 1)
                          )
                        : 1;
                      const disabled = !val.isAvailable || optionServerMax === 0;
                      const milkTag = group.code === 'milk' ? getMilkTypeTag(val.code) : null;
                      const optionQty = active
                        ? Math.max(1, Math.min(maxQty, optionQuantities.get(val.id) ?? 1))
                        : 1;
                      const showMultiQtyStepper = isMulti && active && maxQty > 1;

                      return (
                        <div key={val.id} className="flex items-stretch gap-2">
                          <button
                            type="button"
                            disabled={disabled}
                            aria-pressed={active}
                            onClick={() => handleOptionClick(group, val.id)}
                            className="flex min-h-[52px] min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                            }}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center border-2 transition-colors ${
                                  isMulti ? 'rounded-md' : 'rounded-full'
                                }`}
                                style={{
                                  borderColor: active
                                    ? 'var(--accent-primary)'
                                    : 'var(--text-secondary)',
                                  backgroundColor:
                                    active && isMulti ? 'var(--accent-primary)' : 'transparent'
                                }}
                                aria-hidden="true"
                              >
                                {active ? (
                                  isMulti ? (
                                    <Check
                                      className="h-3.5 w-3.5"
                                      strokeWidth={3}
                                      style={{ color: 'var(--on-accent)' }}
                                    />
                                  ) : (
                                    <span
                                      className="h-2.5 w-2.5 rounded-full"
                                      style={{ backgroundColor: 'var(--accent-primary)' }}
                                    />
                                  )
                                ) : null}
                              </span>

                              <span className="min-w-0">
                                <span
                                  className="block truncate text-[0.9375rem]"
                                  style={{
                                    fontWeight: active ? 600 : 500,
                                    color: 'var(--text-primary)'
                                  }}
                                >
                                  {val.label}
                                  {disabled ? (
                                    <span
                                      className="ml-1.5 text-[0.75rem]"
                                      style={{ color: 'var(--signal-danger)' }}
                                    >
                                      (Sold out)
                                    </span>
                                  ) : null}
                                </span>
                                {milkTag ? (
                                  <span
                                    aria-hidden="true"
                                    className="block text-[0.6875rem] font-medium"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {milkTag}
                                  </span>
                                ) : null}
                              </span>
                            </span>

                            {val.priceDeltaCents > 0 ? (
                              <span
                                className="tabular-nums shrink-0 rounded-full px-2 py-0.5 text-[0.75rem] font-bold"
                                style={{
                                  backgroundColor: active ? 'var(--bg-surface)' : 'var(--bg-subtle)',
                                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                                }}
                              >
                                {formatUsdDelta(val.priceDeltaCents * optionQty)}
                              </span>
                            ) : group.code === 'milk' ? (
                              <span
                                aria-hidden="true"
                                className="shrink-0 text-[0.75rem] font-medium"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                Included
                              </span>
                            ) : isMulti && !active ? (
                              <Plus
                                className="h-4 w-4 shrink-0"
                                style={{ color: 'var(--text-secondary)' }}
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>

                          {showMultiQtyStepper ? (
                            <div
                              role="group"
                              aria-label={`${val.label} quantity`}
                              className="flex min-h-[52px] shrink-0 items-center gap-1 rounded-2xl border px-1.5"
                              style={{
                                backgroundColor: 'var(--accent-tint)',
                                borderColor: 'var(--accent-primary)'
                              }}
                            >
                              <button
                                type="button"
                                aria-label={`Less ${val.code}`}
                                disabled={optionQty <= 1}
                                onClick={() => handleOptionQuantityChange(val.id, -1, maxQty)}
                                className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-black/5 disabled:opacity-40 cursor-pointer"
                                style={{ color: 'var(--accent-primary)' }}
                              >
                                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <span
                                className="tabular-nums min-w-[1.75rem] text-center text-[0.875rem] font-bold"
                                style={{ color: 'var(--accent-primary)' }}
                              >
                                {optionQty}×
                              </span>
                              <button
                                type="button"
                                aria-label={`More ${val.code}`}
                                disabled={optionQty >= maxQty}
                                onClick={() => handleOptionQuantityChange(val.id, 1, maxQty)}
                                className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-black/5 disabled:opacity-40 cursor-pointer"
                                style={{ color: 'var(--accent-primary)' }}
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}

            {/* Special Instructions */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[0.9375rem]">
                <label htmlFor="barista-note" className="font-bold tracking-tight">
                  Special Instructions
                </label>
                <span
                  className="tabular-nums text-[0.8125rem]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {note.length}/200
                </span>
              </div>
              <textarea
                id="barista-note"
                rows={2}
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note for the barista (e.g. extra hot, light foam)…"
                className="w-full rounded-2xl p-3.5 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          {/* Floating Right-Aligned Add to Cart Pill */}
          <div className="pointer-events-none fixed bottom-[calc(5.75rem+var(--safe-bottom))] right-4 z-30 md:sticky md:bottom-6 md:right-auto md:flex md:justify-end">
            <Button
              className="pointer-events-auto rounded-full px-6 py-3 text-[0.9375rem] shadow-md"
              disabled={!effectiveAvailable || effectiveMaxOrderable === 0}
              loading={startingGuest || addMutation.isPending}
              loadingLabel={editItemId ? 'Updating…' : 'Adding…'}
              onClick={() => void handleAddToCart()}
            >
              {effectiveAvailable && effectiveMaxOrderable > 0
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
        </div>
      </div>
    </div>
  );
}
