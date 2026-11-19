import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { formatUsdCents } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { usePlatform } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

export function CartPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { isTelegram } = usePlatform();
  const { customer, isLoading: authLoading } = useCustomerAuth();
  const { showToast } = useToast();

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: async () => (await api.store.get()).store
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
      showToast('Removed drink from cart');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to remove item.',
        'error'
      );
    }
  });

  if (authLoading) {
    return (
      <div
        className="h-48 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in to view your cart"
        message="Create an account or sign in to save customized drinks and place pickup orders."
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={() => navigate('/auth?redirect=/cart')}>Sign In</Button>
            <Button variant="secondary" onClick={() => navigate('/')}>
              Browse Menu
            </Button>
          </div>
        }
      />
    );
  }

  if (cartQuery.isLoading) {
    return (
      <div
        className="h-64 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (cartQuery.isError || !cartQuery.data) {
    return (
      <ErrorBanner
        title="Unable to load cart"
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
        title="Your cart is empty"
        message="Choose an espresso classic or cold craft drink to begin your pickup order."
        action={<Button onClick={() => navigate('/')}>Browse Menu</Button>}
      />
    );
  }

  const hasInvalidItems = cart.items.some((i) => !i.isValid);
  const storeClosed = store ? !store.isOpen : false;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-baseline justify-between">
        <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">Your Cart</h1>
        <Link
          to="/"
          className="text-[0.875rem] font-semibold underline-offset-4 hover:underline"
          style={{ color: 'var(--accent-primary)' }}
        >
          Add more drinks
        </Link>
      </div>

      {storeClosed ? (
        <ErrorBanner
          title="Store is currently closed"
          message="Checkout is paused while the espresso bar is closed. Your items remain saved here."
        />
      ) : null}

      <div className="space-y-4">
        {cart.items.map((item) => (
          <div key={item.id} className="surface-card space-y-3 rounded-2xl p-4">
            <div className="flex gap-3.5">
              <DrinkImage
                src={item.imagePath}
                alt={item.productName}
                className="aspect-[4/5] w-20 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <CupTicket
                  compact
                  lines={[
                    {
                      id: item.id,
                      name: item.productName,
                      quantity: item.quantity,
                      unitTotalCents: item.unitTotalCents,
                      lineTotalCents: item.lineTotalCents,
                      modifiers: item.options.map((o) =>
                        o.groupCode === 'addon' ? `+${o.label}` : o.label
                      ),
                      specialInstructions: item.specialInstructions
                    }
                  ]}
                />
              </div>
            </div>

            {!item.isValid && item.unavailableReason ? (
              <ErrorBanner title="Item unavailable" message={item.unavailableReason} />
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-1">
              <QuantityStepper
                value={item.quantity}
                disabled={updateQtyMutation.isPending}
                onChange={(next) =>
                  updateQtyMutation.mutate({ itemId: item.id, quantity: next })
                }
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => removeMutation.mutate(item.id)}
                disabled={removeMutation.isPending}
                aria-label={`Remove ${item.productName}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Remove</span>
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Subtotal & Checkout CTA */}
      <div className="surface-card space-y-4 rounded-2xl p-5">
        <div className="flex items-center justify-between text-[1.0625rem]">
          <span style={{ color: 'var(--text-secondary)' }}>Pickup Subtotal</span>
          <span className="tabular-nums text-[1.25rem] font-semibold">
            {formatUsdCents(cart.subtotalCents)}
          </span>
        </div>
        <Button
          className="w-full"
          disabled={hasInvalidItems || storeClosed}
          onClick={() => navigate('/checkout')}
        >
          {hasInvalidItems
            ? 'Remove Unavailable Items to Continue'
            : storeClosed
              ? 'Store Currently Closed'
              : 'Continue to Checkout'}
        </Button>
      </div>
    </div>
  );
}
