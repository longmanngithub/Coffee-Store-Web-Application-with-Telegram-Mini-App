import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { estimateOrderPrepMinutes, formatEtaMinutesRange, formatUsdCents, type CartItemDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { CartPageSkeleton } from '../../design-system/PageSkeletons.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { usePlatform } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';

export function CartPage() {
  const navigate = useNavigate();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const qc = useQueryClient();
  const { isTelegram } = usePlatform();
  const { customer, isLoading: authLoading, continueAsGuest } = useCustomerAuth();
  const { selectedLocation } = usePickupLocation();
  const { showToast } = useToast();
  const [guestStarting, setGuestStarting] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<CartItemDto | null>(null);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const cartQuery = useQuery({
    queryKey: ['cart'],
    queryFn: async () => (await api.cart.get()).cart,
    enabled: Boolean(customer)
  });

  const updateQtyMutation = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: string; quantity: number }) =>
      api.cart.updateItem(itemId, { quantity }),
    onSuccess: (res) => {
      qc.setQueryData(['cart'], res.cart);
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update quantity.',
        'error'
      );
    }
  });

  const removeMutation = useMutation({
    mutationFn: (itemId: string) => api.cart.removeItem(itemId),
    onSuccess: (res) => {
      qc.setQueryData(['cart'], res.cart);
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
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">Your Bag</h1>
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
          <span>Add More</span>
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
            {cart.items.map((item) => {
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
                          <h2 className="text-[1rem] font-bold leading-snug">
                            {item.productName}
                          </h2>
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
                    <ErrorBanner title="Item unavailable" message={item.unavailableReason} />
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
                {formatUsdCents(cart.subtotalCents)}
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
    </div>
  );
}
