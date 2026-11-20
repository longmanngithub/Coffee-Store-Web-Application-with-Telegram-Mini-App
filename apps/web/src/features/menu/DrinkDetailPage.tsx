import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  formatUsdCents,
  formatUsdDelta,
  type OptionGroupDto,
  type ProductDetailDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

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
  active
}: {
  code: string;
  active: boolean;
}) {
  const isLarge = code.toLowerCase().includes('large') || code.toLowerCase().includes('16');
  const cupHeight = isLarge ? 42 : 34;
  const cupWidth = isLarge ? 32 : 27;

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
  const { customer } = useCustomerAuth();
  const { showToast } = useToast();

  usePlatformBackButton(true, () => navigate(editItemId ? '/cart' : '/'));

  const detailQuery = useQuery({
    queryKey: ['product', slug],
    queryFn: async () => (await api.menu.detail(slug)).product,
    enabled: Boolean(slug)
  });

  const cartQuery = useQuery({
    queryKey: ['cart'],
    queryFn: async () => (await api.cart.get()).cart,
    enabled: Boolean(editItemId && customer)
  });

  const product = detailQuery.data;
  const editingCartItem = useMemo(
    () => (editItemId ? cartQuery.data?.items.find((i) => i.id === editItemId) ?? null : null),
    [editItemId, cartQuery.data?.items]
  );

  const [selections, setSelections] = useState<Map<string, string[]>>(() => new Map());
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;
    if (editingCartItem && editingCartItem.productId === product.id) {
      const next = new Map<string, string[]>();
      const selectedIdSet = new Set(editingCartItem.options.map((o) => o.optionValueId));
      for (const grp of product.optionGroups) {
        const picked = grp.values.filter((v) => selectedIdSet.has(v.id)).map((v) => v.id);
        if (picked.length > 0 || grp.selectionType === 'multi') {
          next.set(grp.id, picked);
        }
      }
      setSelections(next);
      setQuantity(editingCartItem.quantity);
      setNote(editingCartItem.specialInstructions ?? '');
      setSubmitError(null);
      return;
    }

    setSelections(getInitialSelections(product));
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
      .map((g) => ({
        ...g,
        values: g.values.filter((v) => !v.onlyWhenIced || isIced)
      }));
  }, [product, isIced]);

  const { selectedOptionIds, unitTotalCents, lineTotalCents } = useMemo(() => {
    if (!product) {
      return {
        selectedOptionIds: [] as string[],
        unitTotalCents: 0,
        lineTotalCents: 0
      };
    }

    const ids: string[] = [];
    let delta = 0;

    for (const grp of visibleGroups) {
      const pickedIds = selections.get(grp.id) ?? [];
      for (const val of grp.values) {
        if (pickedIds.includes(val.id)) {
          ids.push(val.id);
          delta += val.priceDeltaCents;
        }
      }
    }

    const unit = product.basePriceCents + delta;
    return {
      selectedOptionIds: ids,
      unitTotalCents: unit,
      lineTotalCents: unit * quantity
    };
  }, [product, visibleGroups, selections, quantity]);

  const addMutation = useMutation({
    mutationFn: () =>
      editItemId
        ? api.cart.updateItem(editItemId, {
            quantity,
            optionValueIds: selectedOptionIds,
            specialInstructions: note.trim() ? note.trim() : null
          })
        : api.cart.addItem({
            productId: product!.id,
            quantity,
            optionValueIds: selectedOptionIds,
            specialInstructions: note.trim() ? note.trim() : null
          }),
    onSuccess: (res) => {
      qc.setQueryData(['cart'], res.cart);
      adapter.triggerHaptic('success');
      showToast(
        editItemId
          ? `Updated ${product!.name} in bag`
          : `Added ${quantity}× ${product!.name} to bag`
      );
      navigate('/cart');
    },
    onError: (err) => {
      adapter.triggerHaptic('error');
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to save drink to cart.'
      );
    }
  });

  function handleOptionClick(group: OptionGroupDto, valueId: string) {
    setSubmitError(null);
    adapter.triggerHaptic('light');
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

  function handleAddToCart() {
    if (!product || !product.isAvailable) return;
    if (!customer && !isTelegram) {
      showToast('Sign in to add drinks to your bag');
      navigate(`/auth?redirect=${encodeURIComponent(`/drink/${product.slug}`)}`);
      return;
    }
    addMutation.mutate();
  }

  if (detailQuery.isLoading) {
    return (
      <div
        className="h-96 animate-pulse rounded-3xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (detailQuery.isError || !product) {
    return (
      <ErrorBanner
        title="Drink not found"
        message="This beverage may have been removed or renamed."
        action={
          <Link to="/" className="text-[0.875rem] font-semibold underline">
            Back to Menu
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5 pb-20 md:pb-6">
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
          <div className="md:sticky md:top-20">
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
            <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight sm:text-[1.875rem]">
              {product.name}
            </h1>
            <p className="text-[0.9375rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {product.description}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span
                key={unitTotalCents}
                className="animate-pop tabular-nums inline-block text-[1.375rem] font-extrabold"
                style={{ color: 'var(--price-accent)' }}
              >
                {formatUsdCents(unitTotalCents)}
              </span>
              <QuantityStepper value={quantity} onChange={setQuantity} />
            </div>
            {!product.isAvailable ? (
              <div className="pt-1">
                <SoldOutBadge />
              </div>
            ) : null}
          </div>

          {submitError ? <ErrorBanner message={submitError} /> : null}

          {/* Option Groups */}
          <div className="space-y-7">
            {visibleGroups.map((group) => {
              const chosenIds = selections.get(group.id) ?? [];

              // Starbucks-style visual cup size selector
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

                    <div className="flex flex-wrap items-start gap-5 pt-1">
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
                            className="group flex min-w-[84px] flex-col items-center gap-2 rounded-2xl px-2 py-2 text-center transition-transform duration-150 active:scale-95 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <CupSizeGraphic code={val.code} active={active} />
                            <div className="space-y-0.5">
                              <div
                                className="text-[0.8125rem] font-semibold leading-tight"
                                style={{
                                  color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                                }}
                              >
                                {val.label}
                              </div>
                              {val.priceDeltaCents > 0 ? (
                                <div
                                  className="tabular-nums text-[0.75rem] font-medium"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {formatUsdDelta(val.priceDeltaCents)}
                                </div>
                              ) : null}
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

              // Clean list rows for all other option groups
              return (
                <fieldset key={group.id} className="animate-section-reveal space-y-1.5">
                  <legend className="flex items-baseline gap-2 pb-1">
                    <span className="text-[1rem] font-bold tracking-tight">{group.name}</span>
                    <span
                      className="text-[0.8125rem] font-normal"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {group.selectionType === 'multi'
                        ? 'Optional · Select any'
                        : group.isRequired
                          ? 'Choose max 1'
                          : 'Optional'}
                    </span>
                  </legend>

                  <div className="space-y-0.5">
                    {group.values.map((val) => {
                      const active = chosenIds.includes(val.id);
                      const disabled = !val.isAvailable;
                      const isMulti = group.selectionType === 'multi';
                      return (
                        <button
                          key={val.id}
                          type="button"
                          disabled={disabled}
                          aria-pressed={active}
                          onClick={() => handleOptionClick(group, val.id)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-1 py-2 text-left transition-all duration-150 active:scale-[0.99] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <span className="flex items-center gap-3">
                            {/* Radio circle or Checkbox */}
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

                            <span
                              className="text-[0.9375rem]"
                              style={{
                                fontWeight: active ? 600 : 400,
                                color: 'var(--text-primary)'
                              }}
                            >
                              {val.label}
                              {disabled ? (
                                <span
                                  className="ml-2 text-[0.75rem]"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  (Sold out)
                                </span>
                              ) : null}
                            </span>
                          </span>

                          {val.priceDeltaCents > 0 ? (
                            <span
                              className="tabular-nums shrink-0 text-[0.875rem] font-medium"
                              style={{
                                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                              }}
                            >
                              {formatUsdDelta(val.priceDeltaCents)}
                            </span>
                          ) : null}
                        </button>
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
          <div className="pointer-events-none fixed bottom-[calc(5.25rem+var(--safe-bottom))] right-4 z-30 md:sticky md:bottom-6 md:right-auto md:flex md:justify-end">
            <Button
              className="pointer-events-auto rounded-full px-6 py-3 text-[0.9375rem] shadow-md"
              disabled={!product.isAvailable}
              loading={addMutation.isPending}
              loadingLabel={editItemId ? 'Updating…' : 'Adding…'}
              onClick={handleAddToCart}
            >
              {product.isAvailable
                ? editItemId
                  ? `Update Bag · ${formatUsdCents(lineTotalCents)}`
                  : `Add to Cart · ${formatUsdCents(lineTotalCents)}`
                : 'Currently Sold Out'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
