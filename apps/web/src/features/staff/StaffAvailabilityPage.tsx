import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatUsdCents } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

export function StaffAvailabilityPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu'],
    queryFn: () => api.staffMenu.list()
  });

  const toggleProductMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      api.staffMenu.toggleProduct(id, isAvailable),
    onSuccess: (res) => {
      showToast(
        `${res.product.name} marked ${res.product.isAvailable ? 'Available' : 'Sold Out'}`
      );
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const toggleOptionMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      api.staffMenu.toggleOptionValue(id, isAvailable),
    onSuccess: (res) => {
      showToast(
        `${res.optionValue.label} marked ${res.optionValue.isAvailable ? 'Available' : 'Sold Out'}`
      );
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  if (staffMenuQuery.isLoading) {
    return (
      <div
        className="h-64 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (staffMenuQuery.isError || !staffMenuQuery.data) {
    return <ErrorBanner message="Unable to load menu availability." />;
  }

  const activeProducts = staffMenuQuery.data.products.filter((p) => !p.isArchived);
  const modifierGroups = staffMenuQuery.data.optionGroups.filter(
    (g) => g.code === 'milk' || g.code === 'addon'
  );

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
          Quick Sold-Out Toggles
        </h1>
        <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
          Immediately hide sold-out drinks, milks, or toppings from customer ordering.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-[1.0625rem] font-semibold">Coffee Drinks</h2>
        <div className="space-y-2.5">
          {activeProducts.map((product) => (
            <div
              key={product.id}
              className="surface-card flex items-center justify-between gap-4 rounded-2xl p-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{product.name}</span>
                  {!product.isAvailable ? <SoldOutBadge /> : null}
                </div>
                <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {product.categoryName} · {formatUsdCents(product.basePriceCents)}
                </div>
              </div>

              <Button
                size="sm"
                variant={product.isAvailable ? 'secondary' : 'primary'}
                onClick={() =>
                  toggleProductMutation.mutate({
                    id: product.id,
                    isAvailable: !product.isAvailable
                  })
                }
              >
                {product.isAvailable ? 'Mark Sold Out' : 'Restock'}
              </Button>
            </div>
          ))}
        </div>
      </section>

      {modifierGroups.map((group) => (
        <section key={group.id} className="space-y-3">
          <h2 className="text-[1.0625rem] font-semibold">{group.name} Options</h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {group.values.map((val) => (
              <div
                key={val.id}
                className="surface-card flex items-center justify-between gap-3 rounded-2xl p-3.5"
              >
                <div>
                  <div className="font-medium">{val.label}</div>
                  {!val.isAvailable ? (
                    <div className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                      Sold Out
                    </div>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant={val.isAvailable ? 'secondary' : 'primary'}
                  onClick={() =>
                    toggleOptionMutation.mutate({
                      id: val.id,
                      isAvailable: !val.isAvailable
                    })
                  }
                >
                  {val.isAvailable ? 'Sold Out' : 'Available'}
                </Button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
