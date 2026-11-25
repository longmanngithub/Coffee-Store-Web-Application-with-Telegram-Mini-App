import * as Dialog from '@radix-ui/react-dialog';
import * as maplibregl from 'maplibre-gl';
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  MapPin,
  Trash2,
  X
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomerDeliveryAddressDto } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { Checkbox } from '../../design-system/FormControls.js';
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

  const [mapContainer, setMapContainer] = useState<HTMLDivElement | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [sheetDragOffsetY, setSheetDragOffsetY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const didSwipeRef = useRef(false);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

  const addressesQuery = useQuery({
    queryKey: ['customer-addresses'],
    queryFn: async () => (await api.addresses.list()).addresses,
    enabled: open
  });

  useEffect(() => {
    if (!open) return;
    setDetailsExpanded(false);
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
    if (!open || !mapContainer) return;
    const container = mapContainer;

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

      map.on('load', () => {
        map?.resize();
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
  }, [open, mapContainer]);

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
      setDetailsExpanded(true);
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

  useEffect(() => {
    if (!open || !mapRef.current) return;
    const tId = window.setTimeout(() => mapRef.current?.resize(), 220);
    return () => window.clearTimeout(tId);
  }, [open]);

  function beginSheetDrag(clientY: number) {
    dragStartYRef.current = clientY;
    didSwipeRef.current = false;
    setIsDraggingSheet(true);
  }

  function updateSheetDrag(clientY: number) {
    if (dragStartYRef.current === null) return;
    const deltaY = clientY - dragStartYRef.current;
    if (Math.abs(deltaY) > 6) {
      didSwipeRef.current = true;
    }
    const clamped = detailsExpanded
      ? Math.max(-20, Math.min(200, deltaY))
      : Math.max(-160, Math.min(24, deltaY));
    setSheetDragOffsetY(clamped);
  }

  function finishSheetDrag(clientY?: number) {
    if (dragStartYRef.current === null) return;
    const deltaY = clientY !== undefined ? clientY - dragStartYRef.current : sheetDragOffsetY;
    dragStartYRef.current = null;
    setIsDraggingSheet(false);
    setSheetDragOffsetY(0);
    if (deltaY <= -36) {
      setDetailsExpanded(true);
    } else if (deltaY >= 36) {
      setDetailsExpanded(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay-blur fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          className="fixed inset-0 z-50 h-dvh w-screen overflow-hidden outline-none md:inset-auto md:left-1/2 md:top-1/2 md:h-[min(88dvh,780px)] md:w-[min(96vw,960px)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-3xl md:border md:shadow-2xl"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <Dialog.Description className="sr-only">
            {locale === 'km'
              ? 'ជ្រើសរើសទីតាំងលើផែនទី ឬបញ្ចូលអាសយដ្ឋានដោយផ្ទាល់សម្រាប់សេវាដឹកជញ្ជូន Kampot Coffee។'
              : 'Drop a map pin or enter a typed address. Map pins verify zone coverage and straight-line delivery fees.'}
          </Dialog.Description>

          {/* Static Full-Bleed Map Canvas (stays fixed in size behind overlay sheet) */}
          <div className="absolute inset-0 h-full w-full">
            <div
              ref={setMapContainer}
              className="h-full w-full"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
              aria-label="Phnom Penh delivery dropoff pin map"
            />
          </div>

          {/* Floating Top Apple Maps-style HUD Bar */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 z-20 p-3 sm:p-4"
            style={{ paddingTop: 'calc(0.75rem + var(--safe-top))' }}
          >
            <div
              className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 backdrop-blur-xl shadow-lg"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-surface) 88%, transparent)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close delivery map"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </Dialog.Close>
                <div className="min-w-0">
                  <Dialog.Title className="truncate font-display text-[0.9375rem] font-bold">
                    {t('delivery.select_address')}
                  </Dialog.Title>
                  <div className="truncate text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {hasPin
                      ? `Pin: ${latitude!.toFixed(5)}, ${longitude!.toFixed(5)} · Drag or tap map`
                      : 'Tap anywhere on the map to drop your pin'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {hasPin ? (
                  <button
                    type="button"
                    onClick={() => {
                      setLatitude(null);
                      setLongitude(null);
                      setSavedAddressId(null);
                      markerRef.current?.remove();
                    }}
                    className="min-h-[38px] rounded-full border px-3 text-[0.75rem] font-semibold cursor-pointer"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-canvas)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    Clear Pin
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={locating}
                  onClick={handleLocateMe}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                >
                  <Crosshair className={`h-3.5 w-3.5 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{locating ? 'Locating…' : 'Use My Location'}</span>
                </button>
              </div>
            </div>

            {/* Saved Addresses Quick Chips Bar */}
            {savedList.length > 0 ? (
              <div className="pointer-events-auto no-scrollbar mt-2.5 flex items-center gap-2 overflow-x-auto pb-1">
                <span
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[0.6875rem] font-bold uppercase tracking-wider backdrop-blur-xl"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--bg-surface) 88%, transparent)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <Bookmark className="h-3 w-3" aria-hidden="true" />
                  <span>{t('delivery.saved_addresses')}</span>
                </span>
                {savedList.map((addr) => {
                  const selected = savedAddressId === addr.id;
                  return (
                    <div
                      key={addr.id}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-full border pl-3 pr-1.5 backdrop-blur-xl shadow-sm"
                      style={{
                        backgroundColor: selected
                          ? 'var(--accent-primary)'
                          : 'color-mix(in srgb, var(--bg-surface) 90%, transparent)',
                        borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: selected ? 'var(--on-accent)' : 'var(--text-primary)'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => applySavedAddress(addr)}
                        className="flex items-center gap-1.5 py-1 text-[0.75rem] font-bold cursor-pointer"
                      >
                        {selected ? <Check className="h-3 w-3 shrink-0" aria-hidden="true" /> : null}
                        <span className="max-w-[160px] truncate">{addr.label}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAddressMutation.mutate(addr.id)}
                        aria-label={`Delete ${addr.label}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full opacity-75 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {!hasPin || locError ? (
              <div className="pointer-events-auto mt-2 space-y-1.5">
                {!hasPin ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[0.75rem] backdrop-blur-xl shadow-sm"
                    style={{
                      borderColor: 'var(--signal-preparing)',
                      backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
                      color: 'var(--signal-preparing)'
                    }}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('delivery.pin_required_notice')}</span>
                  </div>
                ) : null}
                {locError ? (
                  <div
                    className="rounded-xl border px-3 py-2 text-[0.75rem] backdrop-blur-xl shadow-sm"
                    style={{
                      borderColor: 'var(--signal-danger)',
                      backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
                      color: 'var(--signal-danger)'
                    }}
                  >
                    {locError}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Floating Swipeable Apple Bottom Sheet (overlays fixed map without resizing it) */}
          <div
            className="absolute inset-x-0 bottom-0 z-20 flex max-h-[82%] flex-col rounded-t-3xl border-t px-4 pt-2 shadow-2xl backdrop-blur-xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
              borderColor: 'var(--border-subtle)',
              paddingBottom: 'calc(0.95rem + var(--safe-bottom))',
              transform: sheetDragOffsetY !== 0 ? `translateY(${sheetDragOffsetY}px)` : undefined,
              transition: isDraggingSheet ? 'none' : undefined
            }}
          >
            <button
              type="button"
              onTouchStart={(e) => {
                if (e.touches[0]) beginSheetDrag(e.touches[0].clientY);
              }}
              onTouchMove={(e) => {
                if (e.touches[0]) updateSheetDrag(e.touches[0].clientY);
              }}
              onTouchEnd={(e) => {
                finishSheetDrag(e.changedTouches[0]?.clientY);
              }}
              onTouchCancel={() => finishSheetDrag()}
              onPointerDown={(e) => {
                if (e.pointerType === 'touch' || e.button !== 0) return;
                beginSheetDrag(e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                updateSheetDrag(e.clientY);
              }}
              onPointerUp={(e) => {
                if (e.pointerType === 'touch') return;
                finishSheetDrag(e.clientY);
              }}
              onPointerCancel={(e) => {
                if (e.pointerType === 'touch') return;
                finishSheetDrag();
              }}
              onClick={() => {
                if (didSwipeRef.current) {
                  didSwipeRef.current = false;
                  return;
                }
                setDetailsExpanded((v) => !v);
              }}
              aria-expanded={detailsExpanded}
              className="flex w-full touch-none select-none flex-col items-center gap-1.5 pb-2.5 cursor-grab active:cursor-grabbing"
            >
              <span
                className="h-1.5 w-11 rounded-full transition-colors"
                style={{ backgroundColor: 'var(--border-subtle)' }}
                aria-hidden="true"
              />
              <div className="flex w-full items-center justify-between gap-2 text-left">
                <div className="min-w-0">
                  <div className="truncate text-[0.9375rem] font-bold">
                    {addressLine.trim()
                      ? `${label || 'Home'} · ${addressLine}`
                      : 'Enter street, landmark & instructions'}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {detailsExpanded
                      ? 'Swipe down or tap to minimize'
                      : 'Swipe up or tap to edit address & delivery notes'}
                  </div>
                </div>
                <span
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  {detailsExpanded ? (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
              </div>
            </button>

            <div
              aria-hidden={!detailsExpanded}
              className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                detailsExpanded
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'pointer-events-none grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div
                  className="max-h-[48dvh] space-y-3 overflow-y-auto border-t pb-3 pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[0.75rem] font-semibold">Address Label</label>
                      <input
                        type="text"
                        tabIndex={detailsExpanded ? 0 : -1}
                        value={label}
                        onChange={(e) => {
                          setLabel(e.target.value);
                          setSavedAddressId(null);
                        }}
                        placeholder="Home, Office, Condo..."
                        className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[0.75rem] font-semibold">{t('delivery.landmark')}</label>
                      <input
                        type="text"
                        tabIndex={detailsExpanded ? 0 : -1}
                        value={landmark}
                        onChange={(e) => {
                          setLandmark(e.target.value);
                          setSavedAddressId(null);
                        }}
                        placeholder="Near Brown Roastery / Red Gate"
                        className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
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
                      tabIndex={detailsExpanded ? 0 : -1}
                      value={addressLine}
                      onChange={(e) => {
                        setAddressLine(e.target.value);
                        setSavedAddressId(null);
                      }}
                      placeholder="No. 42, Street 288, Boeng Keng Kang 1"
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[0.75rem] font-semibold">
                      {t('delivery.instructions')}
                    </label>
                    <textarea
                      rows={2}
                      tabIndex={detailsExpanded ? 0 : -1}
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
                    <Checkbox
                      checked={saveForFuture}
                      onChange={setSaveForFuture}
                      label="Save this delivery address to my account"
                      className="min-h-[40px] items-center"
                    />
                  ) : null}
                </div>
              </div>
            </div>

            {formError ? (
              <p className="mb-2 text-[0.8125rem] font-medium" style={{ color: 'var(--signal-danger)' }}>
                {formError}
              </p>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button variant="secondary" className="min-h-[46px]" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                className="min-h-[46px] flex-1 sm:flex-initial"
                loading={saveAddressMutation.isPending}
                onClick={handleConfirmClick}
              >
                <MapPin className="h-4 w-4" aria-hidden="true" />
                <span>Confirm Delivery Location</span>
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
