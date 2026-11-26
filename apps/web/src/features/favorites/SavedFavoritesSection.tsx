import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, ShoppingBag, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { formatUsdCents, type CustomerDto, type CustomerFavoriteDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState } from '../../design-system/Feedback.js';
import { Skeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { useOptionalCustomerAuth } from '../auth/CustomerAuthContext.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';

export function SavedFavoritesSection({
  customer,
  compact = false,
  hideWhenEmpty = false,
  title = 'Saved Favorites'
}: {
  customer?: CustomerDto | null;
  compact?: boolean;
  hideWhenEmpty?: boolean;
  title?: string;
}) {
  const auth = useOptionalCustomerAuth();
  const activeCustomer = customer ?? auth?.customer ?? null;
  const branchId = useOptionalPickupLocation()?.selectedLocation?.id;
  const qc = useQueryClient();
  const { showToast } = useToast();
  const merchantSlug = getActiveMerchantSlug();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);

  const favoritesQuery = useQuery({
    queryKey: ['favorites', merchantSlug ?? 'kampot-coffee', branchId ?? null, activeCustomer?.id ?? null],
    queryFn: async () => {
      try {
        return await api.favorites.list(branchId ? { branchId } : undefined);
      } catch {
        return { favorites: [] as CustomerFavoriteDto[] };
      }
    },
    enabled: Boolean(activeCustomer),
    retry: false
  });

  const addMutation = useMutation({
    mutationFn: (favorite: CustomerFavoriteDto) =>
      api.favorites.addToCart(favorite.id, {
        ...(branchId ? { branchId } : {}),
        quantity: 1
      }),
    onSuccess: (res, favorite) => {
      qc.setQueryData(['cart', merchantSlug ?? 'kampot-coffee', branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'] });
      showToast(`Added "${favorite.label}" to bag`);
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to add favorite to bag.',
        'error'
      );
    }
  });

  const removeMutation = useMutation({
    mutationFn: (favoriteId: string) => api.favorites.remove(favoriteId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['favorites'] });
      showToast('Removed from Favorites', 'neutral');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to remove favorite.',
        'error'
      );
    }
  });

  if (!activeCustomer) {
    return null;
  }

  const favorites = favoritesQuery.data?.favorites ?? [];

  if (hideWhenEmpty && favorites.length === 0) {
    return null;
  }

  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <Heart
            className="h-4 w-4"
            style={{ color: 'var(--accent-primary)' }}
            aria-hidden="true"
          />
          <h2 className="text-[1rem] font-bold tracking-tight">
            {title} {favorites.length > 0 ? `(${favorites.length})` : ''}
          </h2>
        </div>
        {compact && favorites.length > 0 ? (
          <Link
            to={toTenant('/auth?tab=favorites')}
            className="text-[0.8125rem] font-semibold underline-offset-4 hover:underline"
            style={{ color: 'var(--accent-primary)' }}
          >
            View all
          </Link>
        ) : null}
      </div>

      {favoritesQuery.isLoading ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading saved favorites"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          {[0, 1].map((idx) => (
            <div key={idx} className="surface-card flex items-center gap-3 rounded-2xl p-3.5">
              <Skeleton className="h-14 w-14 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-36 rounded-md" />
                <Skeleton className="h-3.5 w-24 rounded-md" />
              </div>
              <Skeleton className="h-8 w-16 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      ) : favorites.length === 0 ? (
        <EmptyState
          title="No saved drinks yet"
          message="Tap Save Favorite on any drink page to keep custom options ready for 1-tap ordering."
          action={
            <Link to={toTenant('/')}>
              <Button type="button" size="sm" variant="secondary">
                Browse Menu
              </Button>
            </Link>
          }
        />
      ) : (
        <div className={compact ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid grid-cols-1 gap-3 md:grid-cols-2'}>
          {(compact ? favorites.slice(0, 4) : favorites).map((fav) => (
            <div
              key={fav.id}
              className="surface-card flex items-start justify-between gap-3 rounded-2xl p-3.5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Link to={toTenant(`/drink/${fav.productSlug}`)} className="shrink-0">
                  <DrinkImage
                    src={fav.imagePath}
                    alt={fav.productName}
                    className="h-14 w-14 rounded-xl"
                  />
                </Link>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      to={toTenant(`/drink/${fav.productSlug}`)}
                      className="truncate text-[0.9375rem] font-bold hover:underline"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {fav.label}
                    </Link>
                    <span
                      className="shrink-0 text-[0.875rem] font-bold tabular-nums"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(fav.currentUnitTotalCents)}
                    </span>
                  </div>
                  {fav.label !== fav.productName ? (
                    <p className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {fav.productName}
                    </p>
                  ) : null}
                  {fav.selectedOptions.length > 0 ? (
                    <p className="truncate text-[0.75rem]" style={{ color: 'var(--text-muted)' }}>
                      {fav.selectedOptions.map((o) => o.label).join(' · ')}
                    </p>
                  ) : null}
                  {fav.specialInstructions ? (
                    <p className="truncate text-[0.75rem] italic" style={{ color: 'var(--text-secondary)' }}>
                      Note: &ldquo;{fav.specialInstructions}&rdquo;
                    </p>
                  ) : null}
                  {!fav.isAvailable && fav.unavailableReason ? (
                    <p className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-sold-out)' }}>
                      {fav.unavailableReason}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!fav.isAvailable}
                      loading={addMutation.isPending && addMutation.variables?.id === fav.id}
                      onClick={() => addMutation.mutate(fav)}
                    >
                      <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{fav.isAvailable ? 'Add to Bag' : 'Unavailable'}</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={`Remove ${fav.label} from favorites`}
                      disabled={removeMutation.isPending && removeMutation.variables === fav.id}
                      onClick={() => removeMutation.mutate(fav.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

