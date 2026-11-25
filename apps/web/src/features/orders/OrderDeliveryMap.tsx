import * as maplibregl from 'maplibre-gl';
import { Radio, RefreshCw, WifiOff, Clock } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { CustomerDeliveryTrackingDto, TrackingFreshnessState } from '@coffee/shared';
import { useI18n } from '../../lib/i18n.js';
import {
  createOrderPinElement,
  ensureMapLibreWorker,
  OPENFREEMAP_STYLE_URL
} from '../map/openFreeMap.js';

function createDestinationMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '34px';
  el.style.height = '34px';
  el.style.borderRadius = '9999px';
  el.style.backgroundColor = '#D96B1B';
  el.style.border = '3px solid #FFFFFF';
  el.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.25)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.color = '#FFFFFF';
  el.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  return el;
}

function createDriverMarkerElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '40px';
  el.style.height = '40px';
  el.style.borderRadius = '9999px';
  el.style.backgroundColor = '#007A3D';
  el.style.border = '3px solid #FFFFFF';
  el.style.boxShadow = '0 0 0 6px rgba(0, 122, 61, 0.2), 0 4px 14px rgba(0, 0, 0, 0.28)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.color = '#FFFFFF';
  el.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6h-5l-3 6h11l-3-6z"/></svg>';
  return el;
}

export function FreshnessBadge({
  freshnessState,
  lastUpdatedAt
}: {
  freshnessState: TrackingFreshnessState;
  lastUpdatedAt: string | null;
}) {
  const { t } = useI18n();
  const formattedTime = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })
    : null;

  const palette =
    freshnessState === 'live'
      ? {
          bg: 'var(--accent-tint)',
          fg: 'var(--accent-primary)',
          label: t('delivery.live'),
          Icon: Radio
        }
      : freshnessState === 'stale'
        ? {
            bg: 'rgba(180, 83, 9, 0.14)',
            fg: 'var(--signal-preparing)',
            label: t('delivery.stale'),
            Icon: Clock
          }
        : {
            bg: 'rgba(197, 48, 48, 0.12)',
            fg: 'var(--signal-danger)',
            label: t('delivery.offline'),
            Icon: WifiOff
          };

  const Icon = palette.Icon;

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <span
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.75rem] font-bold"
        style={{ backgroundColor: palette.bg, color: palette.fg }}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{palette.label}</span>
      </span>
      <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        {t('delivery.last_updated')}: {formattedTime ?? '—'}
      </span>
    </div>
  );
}

export function OrderDeliveryMap({
  tracking,
  onManualRefresh,
  refreshing = false,
  className = 'h-full w-full',
  overlayTopClass = 'left-3 top-3'
}: {
  tracking: CustomerDeliveryTrackingDto;
  onManualRefresh?: () => void;
  refreshing?: boolean;
  className?: string;
  overlayTopClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const driverMarkerRef = useRef<maplibregl.Marker | null>(null);

  const fallbackLat =
    tracking.destinationLocation?.latitude ??
    tracking.branchLocation?.latitude ??
    11.5564;
  const fallbackLng =
    tracking.destinationLocation?.longitude ??
    tracking.branchLocation?.longitude ??
    104.9282;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let map: maplibregl.Map | null = null;
    const markers: maplibregl.Marker[] = [];

    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: el,
        style: OPENFREEMAP_STYLE_URL,
        center: [fallbackLng, fallbackLat],
        zoom: 14,
        attributionControl: { compact: true }
      });

      const bounds = new maplibregl.LngLatBounds();
      let pointsCount = 0;

      if (tracking.branchLocation) {
        const bMarker = new maplibregl.Marker({
          element: createOrderPinElement(tracking.branchLocation.name),
          anchor: 'bottom'
        })
          .setLngLat([tracking.branchLocation.longitude, tracking.branchLocation.latitude])
          .addTo(map);
        markers.push(bMarker);
        bounds.extend([tracking.branchLocation.longitude, tracking.branchLocation.latitude]);
        pointsCount++;
      }

      if (
        tracking.destinationLocation?.latitude != null &&
        tracking.destinationLocation?.longitude != null
      ) {
        const dMarker = new maplibregl.Marker({
          element: createDestinationMarkerElement(),
          anchor: 'bottom'
        })
          .setLngLat([tracking.destinationLocation.longitude, tracking.destinationLocation.latitude])
          .addTo(map);
        markers.push(dMarker);
        bounds.extend([tracking.destinationLocation.longitude, tracking.destinationLocation.latitude]);
        pointsCount++;
      }

      const driverMarker = new maplibregl.Marker({
        element: createDriverMarkerElement(),
        anchor: 'center'
      });
      driverMarkerRef.current = driverMarker;

      if (tracking.trackingActive && tracking.driverLocation) {
        driverMarker
          .setLngLat([tracking.driverLocation.longitude, tracking.driverLocation.latitude])
          .addTo(map);
        bounds.extend([tracking.driverLocation.longitude, tracking.driverLocation.latitude]);
        pointsCount++;
      }

      if (pointsCount >= 2 && !bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 72, maxZoom: 16, duration: 0 });
      }

      mapRef.current = map;

      const tId = window.setTimeout(() => map?.resize(), 150);
      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => map?.resize());
        resizeObserver.observe(el);
      }

      return () => {
        window.clearTimeout(tId);
        resizeObserver?.disconnect();
        driverMarker.remove();
        for (const m of markers) m.remove();
        map?.remove();
        mapRef.current = null;
        driverMarkerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, [
    tracking.branchLocation?.latitude,
    tracking.branchLocation?.longitude,
    tracking.branchLocation?.name,
    tracking.destinationLocation?.latitude,
    tracking.destinationLocation?.longitude
  ]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = driverMarkerRef.current;
    if (!map || !marker) return;

    if (tracking.trackingActive && tracking.driverLocation) {
      marker
        .setLngLat([tracking.driverLocation.longitude, tracking.driverLocation.latitude])
        .addTo(map);
    } else {
      marker.remove();
    }
  }, [
    tracking.trackingActive,
    tracking.driverLocation?.latitude,
    tracking.driverLocation?.longitude
  ]);

  return (
    <div className={`relative ${className}`}>
      <div
        ref={containerRef}
        className="h-full w-full [&_.maplibregl-ctrl-bottom-right]:mb-3 [&_.maplibregl-ctrl-bottom-left]:mb-3"
        aria-label={`Live OpenFreeMap delivery tracking for order ${tracking.orderNumber}`}
      />

      <div
        className={`chrome-bar-bottom absolute ${overlayTopClass} z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 shadow-md`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <FreshnessBadge
          freshnessState={tracking.freshnessState}
          lastUpdatedAt={tracking.lastUpdatedAt}
        />
        {onManualRefresh ? (
          <button
            type="button"
            onClick={onManualRefresh}
            aria-label="Refresh driver location"
            className="flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer hover:opacity-80"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
