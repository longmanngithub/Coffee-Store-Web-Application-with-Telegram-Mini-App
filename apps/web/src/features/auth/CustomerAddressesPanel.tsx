import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { CustomerDeliveryAddressDto, CustomerDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  DeliveryAddressPickerModal,
  type SelectedDeliveryAddressDraft
} from '../delivery/DeliveryAddressPickerModal.js';

function addressToDraft(addr: CustomerDeliveryAddressDto): SelectedDeliveryAddressDraft {
  return {
    savedAddressId: addr.id,
    label: addr.label,
    recipientName: addr.recipientName ?? '',
    contactPhone: addr.contactPhone ?? '',
    addressLine: addr.addressLine,
    landmark: addr.landmark ?? '',
    deliveryInstructions: addr.deliveryInstructions ?? '',
    latitude: addr.latitude,
    longitude: addr.longitude
  };
}

export function CustomerAddressesPanel({ customer }: { customer: CustomerDto }) {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAddress, setEditingAddress] = useState<CustomerDeliveryAddressDto | null>(null);

  const addressesQuery = useQuery({
    queryKey: ['customer-addresses'],
    queryFn: async () => (await api.addresses.list()).addresses
  });

  const updateMutation = useMutation({
    mutationFn: ({
      addressId,
      payload
    }: {
      addressId: string;
      payload: Parameters<typeof api.addresses.update>[1];
    }) => api.addresses.update(addressId, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customer-addresses'] });
      showToast('Delivery address updated');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update address.', 'error');
    }
  });

  const removeMutation = useMutation({
    mutationFn: (addressId: string) => api.addresses.remove(addressId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customer-addresses'] });
      showToast('Address deleted', 'neutral');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete address.', 'error');
    }
  });

  const addresses = addressesQuery.data ?? [];

  return (
    <section aria-label="Delivery addresses" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-[1.25rem] font-semibold tracking-tight">
            Delivery Addresses
          </h2>
          <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Save pinned Phnom Penh drop-off locations for faster delivery checkout.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setEditingAddress(null);
            setModalOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Address</span>
        </Button>
      </div>

      {addressesQuery.isLoading ? (
        <div
          className="surface-card rounded-2xl p-5 text-[0.875rem]"
          style={{ color: 'var(--text-secondary)' }}
        >
          Loading saved addresses…
        </div>
      ) : addresses.length === 0 ? (
        <div className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
          <div className="flex items-start gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="space-y-0.5">
              <div className="text-[0.9375rem] font-semibold">No delivery addresses saved</div>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Pin your home or office on the map so delivery checkout quotes fees automatically.
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditingAddress(null);
              setModalOpen(true);
            }}
          >
            Pin First Address
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {addresses.map((addr) => {
            const hasPin = addr.latitude !== null && addr.longitude !== null;
            return (
              <div
                key={addr.id}
                className="surface-card flex flex-col justify-between gap-3 rounded-2xl border p-4"
                style={{
                  borderColor: addr.isDefault ? 'var(--accent-primary)' : 'var(--border-subtle)'
                }}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MapPin
                        className="h-4 w-4 shrink-0"
                        style={{ color: 'var(--accent-primary)' }}
                        aria-hidden="true"
                      />
                      <span className="text-[0.9375rem] font-bold">{addr.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {addr.isDefault ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--accent-tint)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          Default
                        </span>
                      ) : null}
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                        style={{
                          backgroundColor: hasPin ? 'var(--signal-ready-bg)' : 'var(--signal-preparing-bg)',
                          color: hasPin ? 'var(--signal-ready)' : 'var(--signal-preparing)'
                        }}
                      >
                        {hasPin ? 'Pinned' : 'Needs Pin'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[0.875rem] font-medium">{addr.addressLine}</p>
                  {addr.landmark ? (
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Landmark: {addr.landmark}
                    </p>
                  ) : null}
                  {addr.deliveryInstructions ? (
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Instructions: {addr.deliveryInstructions}
                    </p>
                  ) : null}
                  {(addr.recipientName || addr.contactPhone) ? (
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {[addr.recipientName, addr.contactPhone].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                </div>

                <div
                  className="flex flex-wrap items-center gap-2 border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {!addr.isDefault ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={
                        updateMutation.isPending && updateMutation.variables?.addressId === addr.id
                      }
                      onClick={() =>
                        updateMutation.mutate({
                          addressId: addr.id,
                          payload: { isDefault: true }
                        })
                      }
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Set Default</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditingAddress(addr);
                      setModalOpen(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={removeMutation.isPending && removeMutation.variables === addr.id}
                    onClick={() => removeMutation.mutate(addr.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <DeliveryAddressPickerModal
        open={modalOpen}
        onOpenChange={(open) => {
          setModalOpen(open);
          if (!open) setEditingAddress(null);
        }}
        initialValue={editingAddress ? addressToDraft(editingAddress) : null}
        defaultRecipientName={customer.displayName}
        defaultPhone={customer.phone ?? ''}
        onConfirm={(draft) => {
          if (editingAddress) {
            updateMutation.mutate({
              addressId: editingAddress.id,
              payload: {
                label: draft.label || 'Home',
                recipientName: draft.recipientName.trim() || null,
                contactPhone: draft.contactPhone.trim() || null,
                addressLine: draft.addressLine.trim(),
                landmark: draft.landmark.trim() || null,
                deliveryInstructions: draft.deliveryInstructions.trim() || null,
                latitude: draft.latitude,
                longitude: draft.longitude
              }
            });
          } else {
            void qc.invalidateQueries({ queryKey: ['customer-addresses'] });
            showToast('Delivery address saved');
          }
          setModalOpen(false);
          setEditingAddress(null);
        }}
      />
    </section>
  );
}
