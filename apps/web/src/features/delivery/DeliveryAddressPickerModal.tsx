import * as maplibregl from 'maplibre-gl';
import {
  Bookmark,
  Check,
  Crosshair,
  MapPin,
  Plus,
  Trash2,
  AlertTriangle
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomerDeliveryAddressDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { ensureMapLibreWorker, OPENFREEMAP_STYLE_URL } from '../map/openFreeMap.js';
import { useToast } from '../../design-system/ToastContext.js';

export interface SelectedDeliveryAddressDraft {
  savedAddressId: string | null;
  label: string;
  recipientName: string;
  contactPhone: string;
  addressLine: string;
  landmark: string;
  deliveryInstructions: string;
  latitude: number | null;
  longitude: number | null;
}

const PHNOM_PENH_DEFAULT = { lat: 11.5564, lng: 104.9282 };

function createDropoffPinElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '36px';
  el.style.height = '36px';
  el.style.borderRadius = '9999px';
  el.style.backgroundColor = '#D96B1B';
  el.style.border = '3px solid #FFFFFF';
  el.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.28)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.color = '#FFFFFF';
  el.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  return el;
}

export function DeliveryAddressPickerModal({
  open,
  onOpenChange,
  initialValue,
  defaultPhone,
  defaultRecipientName,
  onConfirm
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialValue: SelectedDeliveryAddressDraft | null;
  defaultPhone?: string;
  defaultRecipientName?: string;
  onConfirm: (draft: SelectedDeliveryAddressDraft) => void;
}) {
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [savedAddressId, setSavedAddressId] = useState<string | null>(null);
  const [label, setLabel] = useState('Home');
  const [recipientName, setRecipientName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [landmark, setLandmark] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [latitude, setLatitude] = useState<number | null>(PHNOM_PENH_DEFAULT.lat);
  const [longitude, setLongitude] = useState<number | null>(PHNOM_PENH_DEFAULT.lng);
  const [saveForFuture, setSaveForFuture] = useState(true);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

  const addressesQuery = useQuery({
    queryKey: ['customer-addresses'],
    queryFn: async () => (await api.addresses.list()).addresses,
    enabled: open
  });

  useEffect(() => {
    if (!open) return;
    if (initialValue) {
      setSavedAddressId(initialValue.savedAddressId);
      setLabel(initialValue.label || 'Home');
      setRecipientName(initialValue.recipientName || defaultRecipientName || '');
      setContactPhone(initialValue.contactPhone || defaultPhone || '');
      setAddressLine(initialValue.addressLine);
      setLandmark(initialValue.landmark);
      setDeliveryInstructions(initialValue.deliveryInstructions);
      setLatitude(initialValue.latitude);
      setLongitude(initialValue.longitude);
    } else {
      setSavedAddressId(null);
      setLabel('Home');
      setRecipientName(defaultRecipientName || '');
      setContactPhone(defaultPhone || '');
      setAddressLine('');
      setLandmark('');
      setDeliveryInstructions('');
      setLatitude(PHNOM_PENH_DEFAULT.lat);
      setLongitude(PHNOM_PENH_DEFAULT.lng);
    }
    setLocError(null);
    setFormError(null);
  }, [open, initialValue, defaultPhone, defaultRecipientName]);

  useEffect(() => {
    if (!open || !mapContainerRef.current) return;
    const container = mapContainerRef.current;

    const startLat = latitude ?? PHNOM_PENH_DEFAULT.lat;
    const startLng = longitude ?? PHNOM_PENH_DEFAULT.lng;

    let map: maplibregl.Map | null = null;
    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container,
        style: OPENFREEMAP_STYLE_URL,
        center: [startLng, startLat],
        zoom: 15,
        attributionControl: { compact: true }
      });

      const marker = new maplibregl.Marker({
        element: createDropoffPinElement(),
        anchor: 'bottom',
        draggable: true
      });

      if (latitude !== null && longitude !== null) {
        marker.setLngLat([longitude, latitude]).addTo(map);
      }

      marker.on('dragend', () => {
        const pos = marker.getLngLat();
        setLatitude(Number(pos.lat.toFixed(6)));
        setLongitude(Number(pos.lng.toFixed(6)));
        setSavedAddressId(null);
      });

      map.on('click', (e) => {
        const nextLat = Number(e.lngLat.lat.toFixed(6));
        const nextLng = Number(e.lngLat.lng.toFixed(6));
        setLatitude(nextLat);
        setLongitude(nextLng);
        setSavedAddressId(null);
        marker.setLngLat([nextLng, nextLat]).addTo(map!);
      });

      mapRef.current = map;
      markerRef.current = marker;

      const tId = window.setTimeout(() => map?.resize(), 180);
      return () => {
        window.clearTimeout(tId);
        marker.remove();
        map?.remove();
        mapRef.current = null;
        markerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, [open]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || latitude === null || longitude === null) return;
    marker.setLngLat([longitude, latitude]).addTo(map);
    map.easeTo({ center: [longitude, latitude], duration: 300 });
  }, [latitude, longitude]);

  const deleteAddressMutation = useMutation({
    mutationFn: (addressId: string) => api.addresses.remove(addressId),
    onSuccess: (_res, deletedId) => {
      void qc.invalidateQueries({ queryKey: ['customer-addresses'] });
      if (savedAddressId === deletedId) {
        setSavedAddressId(null);
      }
      showToast(locale === 'km' ? 'បានលុបអាសយដ្ឋាន' : 'Saved address removed');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete address', 'error');
    }
  });

  const saveAddressMutation = useMutation({
    mutationFn: () =>
      api.addresses.create({
        label: label.trim() || 'Home',
        recipientName: recipientName.trim() || null,
        contactPhone: contactPhone.trim() || null,
        addressLine: addressLine.trim(),
        landmark: landmark.trim() || null,
        deliveryInstructions: deliveryInstructions.trim() || null,
        latitude,
        longitude,
        isDefault: (addressesQuery.data?.length ?? 0) === 0
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['customer-addresses'] });
      onConfirm({
        savedAddressId: res.address.id,
        label: res.address.label,
        recipientName: res.address.recipientName ?? '',
        contactPhone: res.address.contactPhone ?? '',
        addressLine: res.address.addressLine,
        landmark: res.address.landmark ?? '',
        deliveryInstructions: res.address.deliveryInstructions ?? '',
        latitude: res.address.latitude,
        longitude: res.address.longitude
      });
      onOpenChange(false);
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Unable to save delivery address.');
    }
  });

  function applySavedAddress(addr: CustomerDeliveryAddressDto) {
    setSavedAddressId(addr.id);
    setLabel(addr.label);
    setRecipientName(addr.recipientName ?? defaultRecipientName ?? '');
    setContactPhone(addr.contactPhone ?? defaultPhone ?? '');
    setAddressLine(addr.addressLine);
    setLandmark(addr.landmark ?? '');
    setDeliveryInstructions(addr.deliveryInstructions ?? '');
    setLatitude(addr.latitude);
    setLongitude(addr.longitude);
    setSaveForFuture(false);
    setFormError(null);
  }

  function handleLocateMe() {
    if (!navigator.geolocation) {
      setLocError('Browser location is unavailable. Tap the map to place your pin manually.');
      return;
    }
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(Number(pos.coords.latitude.toFixed(6)));
        setLongitude(Number(pos.coords.longitude.toFixed(6)));
        setSavedAddressId(null);
        setLocating(false);
      },
      () => {
        setLocError('Unable to read GPS location. Tap anywhere on the Phnom Penh map to drop your pin.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function handleConfirmClick() {
    if (addressLine.trim().length < 3) {
      setFormError(
        locale === 'km'
          ? 'សូមបញ្ចូលអាសយដ្ឋានដឹកជញ្ជូនយ៉ាងតិច ៣ តួអក្សរ។'
          : 'Please enter a delivery street / building address (at least 3 characters).'
      );
      return;
    }
    setFormError(null);

    if (saveForFuture && !savedAddressId) {
      saveAddressMutation.mutate();
      return;
    }

    onConfirm({
      savedAddressId,
      label: label.trim() || 'Home',
      recipientName: recipientName.trim(),
      contactPhone: contactPhone.trim(),
      addressLine: addressLine.trim(),
      landmark: landmark.trim(),
      deliveryInstructions: deliveryInstructions.trim(),
      latitude,
      longitude
    });
    onOpenChange(false);
  }

  const savedList = addressesQuery.data ?? [];
  const hasPin = latitude !== null && longitude !== null;

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('delivery.select_address')}
      description={
        locale === 'km'
          ? 'ជ្រើសរើសទីតាំងលើផែនទី ឬបញ្ចូលអាសយដ្ឋានដោយផ្ទាល់សម្រាប់សេវាដឹកជញ្ជូន Kampot Coffee។'
          : 'Drop a map pin or enter a typed address. Map pins verify zone coverage and straight-line delivery fees.'
      }
    >
      <div className="space-y-4">
        {/* Saved Addresses */}
        {savedList.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('delivery.saved_addresses')}</span>
            </div>
            <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
              {savedList.map((addr) => {
                const selected = savedAddressId === addr.id;
                return (
                  <div
                    key={addr.id}
                    className="flex items-center justify-between gap-2 rounded-xl border p-2.5"
                    style={{
                      backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                      borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)'
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => applySavedAddress(addr)}
                      className="min-h-[44px] flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 text-[0.875rem] font-bold">
                        <span>{addr.label}</span>
                        {selected ? (
                          <Check className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                        ) : null}
                      </div>
                      <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {addr.addressLine}
                        {addr.landmark ? ` · ${addr.landmark}` : ''}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAddressMutation.mutate(addr.id)}
                      aria-label={`Delete ${addr.label}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:opacity-80 cursor-pointer"
                      style={{ color: 'var(--signal-danger)' }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Interactive OpenFreeMap Pin Picker */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[0.8125rem] font-semibold">
              {hasPin
                ? `Pinned: ${latitude!.toFixed(5)}, ${longitude!.toFixed(5)}`
                : 'No map pin set (typed fallback)'}
            </span>
            <div className="flex items-center gap-2">
              {hasPin ? (
                <button
                  type="button"
                  onClick={() => {
                    setLatitude(null);
                    setLongitude(null);
                    setSavedAddressId(null);
                    markerRef.current?.remove();
                  }}
                  className="min-h-[44px] rounded-full border px-3 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                >
                  Clear Pin
                </button>
              ) : null}
              <button
                type="button"
                disabled={locating}
                onClick={handleLocateMe}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-[0.75rem] font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
              >
                <Crosshair className={`h-3.5 w-3.5 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{locating ? 'Locating…' : 'Use My Location'}</span>
              </button>
            </div>
          </div>

          <div
            ref={mapContainerRef}
            className="relative h-56 w-full overflow-hidden rounded-2xl border"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            aria-label="Phnom Penh delivery dropoff pin map"
          />

          {!hasPin ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border p-2.5 text-[0.75rem]"
              style={{
                borderColor: 'var(--signal-preparing)',
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--signal-preparing)'
              }}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('delivery.pin_required_notice')}</span>
            </div>
          ) : (
            <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Tap or drag the orange pin to adjust your exact entrance.
            </p>
          )}

          {locError ? (
            <p className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
              {locError}
            </p>
          ) : null}
        </div>

        {/* Typed Address Fallback & Instructions */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[0.75rem] font-semibold">Address Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                setSavedAddressId(null);
              }}
              placeholder="Home, Office, Condo..."
              className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.75rem] font-semibold">{t('delivery.landmark')}</label>
            <input
              type="text"
              value={landmark}
              onChange={(e) => {
                setLandmark(e.target.value);
                setSavedAddressId(null);
              }}
              placeholder="Near Brown Roastery / Red Gate"
              className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[0.75rem] font-semibold">
            Street / Building / Room (Typed Address)
          </label>
          <input
            type="text"
            value={addressLine}
            onChange={(e) => {
              setAddressLine(e.target.value);
              setSavedAddressId(null);
            }}
            placeholder="No. 42, Street 288, Boeng Keng Kang 1"
            className="w-full min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          />
        </div>

        <div>
          <label className="mb-1 block text-[0.75rem] font-semibold">
            {t('delivery.instructions')}
          </label>
          <textarea
            rows={2}
            value={deliveryInstructions}
            onChange={(e) => {
              setDeliveryInstructions(e.target.value);
              setSavedAddressId(null);
            }}
            placeholder="Call on arrival, leave with security guard, gate code..."
            className="w-full rounded-xl border p-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          />
        </div>

        {!savedAddressId ? (
          <label className="flex min-h-[44px] items-center gap-2.5 text-[0.8125rem] cursor-pointer">
            <input
              type="checkbox"
              checked={saveForFuture}
              onChange={(e) => setSaveForFuture(e.target.checked)}
              className="h-4 w-4 accent-[#007A3D]"
            />
            <span>Save this delivery address to my account</span>
          </label>
        ) : null}

        {formError ? (
          <p className="text-[0.8125rem] font-medium" style={{ color: 'var(--signal-danger)' }}>
            {formError}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            loading={saveAddressMutation.isPending}
            onClick={handleConfirmClick}
          >
            <MapPin className="h-4 w-4" aria-hidden="true" />
            <span>Confirm Delivery Location</span>
          </Button>
        </div>
      </div>
    </ModalDialog>
  );
}
