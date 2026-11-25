import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { formatUsdCents, type OrderDto, type ReorderResponseDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { useOptionalPickupLocation } from '../map/PickupLocationContext.js';

export function ReorderActionButton({
  order,
  compact = false,
  fullWidth = false
}: {
  order: OrderDto;
  compact?: boolean;
  fullWidth?: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const branchId = useOptionalPickupLocation()?.selectedLocation?.id;
  const [reviewData, setReviewData] = useState<ReorderResponseDto | null>(null);

  const reorderMutation = useMutation({
    mutationFn: (confirmChanges: boolean) =>
      api.orders.reorder(order.id, {
        ...(branchId ? { branchId } : {}),
        confirmChanges
      }),
    onSuccess: (res) => {
      if (res.status === 'needs_review') {
        setReviewData(res);
        return;
      }
      setReviewData(null);
      qc.setQueryData(['cart', getActiveMerchantSlug(), branchId ?? null], res.cart);
      void qc.invalidateQueries({ queryKey: ['cart'] });
      showToast(`Added ${res.addedItemsCount} item(s) to your bag`);
      navigate(buildMerchantPath('/cart', getActiveMerchantSlug()));
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to reorder.', 'error');
    }
  });

  function handleClick(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    reorderMutation.mutate(false);
  }

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size={compact ? 'sm' : 'md'}
        className={fullWidth ? 'w-full' : undefined}
        loading={reorderMutation.isPending && !reviewData}
        loadingLabel="Checking…"
        onClick={handleClick}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Reorder</span>
      </Button>

      <ModalDialog
        open={Boolean(reviewData)}
        onOpenChange={(open) => {
          if (!open) setReviewData(null);
        }}
        title="Review Changes Before Reordering"
        description="Some prices, modifiers, or item availability changed since your original order."
      >
        {reviewData ? (
          <div className="space-y-4">
            <div className="space-y-2">
              {reviewData.changes.map((chg, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2.5 rounded-2xl border p-3 text-[0.8125rem]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)'
                  }}
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: 'var(--signal-preparing)' }}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="font-bold">{chg.productName}</div>
                    <p style={{ color: 'var(--text-secondary)' }}>{chg.message}</p>
                  </div>
                </div>
              ))}
            </div>

            <div
              className="space-y-1.5 rounded-2xl border p-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {reviewData.previewItems.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span>
                    {item.quantity}× {item.productName}
                    {!item.isAvailable ? ' (Unavailable)' : ''}
                  </span>
                  <span className="tabular-nums font-semibold">
                    {item.currentUnitTotalCents !== null
                      ? formatUsdCents(item.currentUnitTotalCents * item.quantity)
                      : '—'}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setReviewData(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={reviewData.previewItems.every((i) => !i.isAvailable)}
                loading={reorderMutation.isPending}
                loadingLabel="Adding…"
                onClick={() => reorderMutation.mutate(true)}
              >
                Confirm &amp; Add Available Items to Bag
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </>
  );
}
