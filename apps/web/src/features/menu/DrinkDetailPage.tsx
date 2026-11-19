import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  formatUsdCents,
  formatUsdDelta,
  type OptionGroupDto,
  type ProductDetailDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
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

export function DrinkDetailPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { adapter, isTelegram } = usePlatform();
  const { customer } = useCustomerAuth();
  const { showToast } = useToast();

  usePlatformBackButton(true, () => navigate('/'));

  const detailQuery = useQuery({
    queryKey: ['product', slug],
    queryFn: async () => (await api.menu.detail(slug)).product,
    enabled: Boolean(slug)
  });

  const product = detailQuery.data;

  const [selections, setSelections] = useState<Map<string, string[]>>(() => new Map());
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (product) {
      setSelections(getInitialSelections(product));
      setQuantity(1);
      setNote('');
      setSubmitError(null);
    }
  }, [product]);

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

  const { selectedOptionIds, modifierLabels, unitTotalCents, lineTotalCents } = useMemo(() => {
    if (!product) {
      return {
        selectedOptionIds: [] as string[],
        modifierLabels: [] as string[],
        unitTotalCents: 0,
        lineTotalCents: 0
      };
    }

    const ids: string[] = [];
    const labels: string[] = [];
    let delta = 0;

    for (const grp of visibleGroups) {
      const pickedIds = selections.get(grp.id) ?? [];
      for (const val of grp.values) {
        if (pickedIds.includes(val.id)) {
          ids.push(val.id);
          labels.push(grp.code === 'addon' ? `+${val.label}` : val.label);
          delta += val.priceDeltaCents;
        }
      }
    }

    const unit = product.basePriceCents + delta;
    return {
      selectedOptionIds: ids,
      modifierLabels: labels,
      unitTotalCents: unit,
      lineTotalCents: unit * quantity
    };
  }, [product, visibleGroups, selections, quantity]);

  const addMutation = useMutation({
    mutationFn: () =>
      api.cart.addItem({
        productId: product!.id,
        quantity,
        optionValueIds: selectedOptionIds,
        specialInstructions: note.trim() ? note.trim() : null
      }),
    onSuccess: (res) => {
      qc.setQueryData(['cart'], res.cart);
      adapter.triggerHaptic('success');
      showToast(`Added ${quantity}× ${product!.name} to cart`);
      navigate('/cart');
    },
    onError: (err) => {
      adapter.triggerHaptic('error');
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Unable to add drink to cart.'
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
              } else if (!(next.get(g.id)?.length)) {
                const def =
                  g.values.find((v) => v.id === g.defaultOptionValueId && v.isAvailable) ??
                  g.values.find((v) => v.isAvailable);
                if (def) next.set(g.id, [def.id]);
              }
            } else if (!nextIsIced) {
              const icedOnlyIds = new Set(g.values.filter((v) => v.onlyWhenIced).map((v) => v.id));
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
      showToast('Sign in to add drinks to your cart');
      navigate(`/auth?redirect=${encodeURIComponent(`/drink/${product.slug}`)}`);
      return;
    }
    addMutation.mutate();
  }

  if (detailQuery.isLoading) {
    return (
      <div
        className="h-96 animate-pulse rounded-2xl"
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
    <div className="space-y-5">
      {!isTelegram ? (
        <div>
          <Link
            to="/"
            className="inline-flex min-h-[36px] items-center gap-1.5 text-[0.9375rem] font-medium hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Menu</span>
          </Link>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
        {/* Image Column */}
        <div className="md:col-span-5">
          <div className="md:sticky md:top-20">
            <DrinkImage
              src={product.imagePath}
              alt={product.name}
              className="aspect-[4/5] w-full"
            />
          </div>
        </div>

        {/* Configuration Column */}
        <div className="space-y-6 md:col-span-7">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h1 className="font-display text-[1.75rem] font-semibold tracking-tight">
                {product.name}
              </h1>
              <span className="tabular-nums text-[1.25rem] font-semibold">
                {formatUsdCents(product.basePriceCents)}
              </span>
            </div>
            <p className="mt-2 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              {product.description}
            </p>
            {!product.isAvailable ? (
              <div className="mt-3">
                <SoldOutBadge />
              </div>
            ) : null}
          </div>

          {submitError ? <ErrorBanner message={submitError} /> : null}

          {/* Option Groups */}
          <div className="space-y-5">
            {visibleGroups.map((group) => {
              const chosenIds = selections.get(group.id) ?? [];
              return (
                <fieldset key={group.id} className="space-y-2.5">
                  <legend className="flex items-center gap-2 text-[0.9375rem] font-semibold">
                    <span>{group.name}</span>
                    <span
                      className="text-[0.8125rem] font-normal"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {group.selectionType === 'multi'
                        ? 'Optional · Select any'
                        : group.isRequired
                          ? 'Required'
                          : 'Optional'}
                    </span>
                  </legend>

                  <div className="flex flex-wrap gap-2.5">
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
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-[0.875rem] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          style={{
                            backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                          }}
                        >
                          {group.selectionType === 'multi' && active ? (
                            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : null}
                          <span>{val.label}</span>
                          {val.priceDeltaCents > 0 ? (
                            <span className="tabular-nums opacity-85">
                              {formatUsdDelta(val.priceDeltaCents)}
                            </span>
                          ) : null}
                          {disabled ? <span className="text-[0.75rem]">(Sold out)</span> : null}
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
                <label htmlFor="barista-note" className="font-semibold">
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
                className="w-full rounded-xl border p-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          {/* Signature Live Barista Cup Ticket */}
          <div aria-live="polite">
            <CupTicket
              subtitle="Live Barista Cup Ticket"
              compact
              lines={[
                {
                  id: 'preview',
                  name: product.name,
                  quantity,
                  unitTotalCents,
                  lineTotalCents,
                  modifiers: modifierLabels,
                  specialInstructions: note.trim() || null
                }
              ]}
            />
          </div>

          {/* Action Bar */}
          <div
            className="sticky bottom-[calc(3.5rem+var(--safe-bottom))] z-20 -mx-4 border-t px-4 py-3 md:static md:mx-0 md:border-0 md:bg-transparent md:p-0"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="flex items-center gap-3">
              <QuantityStepper value={quantity} onChange={setQuantity} />
              <Button
                className="flex-1"
                disabled={!product.isAvailable}
                loading={addMutation.isPending}
                loadingLabel="Adding…"
                onClick={handleAddToCart}
              >
                {product.isAvailable
                  ? `Add to Cart · ${formatUsdCents(lineTotalCents)}`
                  : 'Currently Sold Out'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
