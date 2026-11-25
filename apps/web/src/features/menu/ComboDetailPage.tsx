import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Layers, ShoppingBag, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatUsdCents, type ProductBundleDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { DrinkDetailSkeleton } from '../../design-system/PageSkeletons.js';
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

  const addBundleMutation = useMutation({
    mutationFn: () => {
      if (!bundle) throw new Error('Combo not found');
      return api.cart.addBundle({
        bundleId: bundle.id,
        ...(branchId ? { branchId } : {}),
        quantity,
        selections: bundle.slots.map((slot) => ({
          slotId: slot.id,
          productId:
            selections[slot.id] ??
            slot.items.find((i) => i.isDefault && i.isAvailable)?.productId ??
            slot.items[0]?.productId ??
            ''
        }))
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
    return <DrinkDetailSkeleton />;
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
              </section>
            ))}
          </div>

          {/* Quantity & Sticky Add to Bag Bar */}
          <div
            className="surface-card flex flex-col gap-4 rounded-3xl border p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-4 sm:justify-start">
              <QuantityStepper value={quantity} onChange={setQuantity} min={1} max={12} />
              <div>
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

            <Button
              type="button"
              className="w-full rounded-full sm:w-auto sm:min-w-[220px]"
              disabled={!bundle.isAvailableNow}
              loading={addBundleMutation.isPending}
              loadingLabel="Adding Combo…"
              onClick={() => addBundleMutation.mutate()}
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              <span>Add Combo to Bag · {formatUsdCents(totalPriceCents)}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
