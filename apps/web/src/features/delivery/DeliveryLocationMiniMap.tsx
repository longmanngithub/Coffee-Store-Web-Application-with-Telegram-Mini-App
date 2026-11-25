import * as maplibregl from 'maplibre-gl';
import { useEffect, useState } from 'react';
import { ensureMapLibreWorker, OPENFREEMAP_STYLE_URL } from '../map/openFreeMap.js';

export function DeliveryLocationMiniMap({
  lat,
  lng,
  label
}: {
  lat: number;
  lng: number;
  label?: string;
}) {
  const [mapContainer, setMapContainer] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mapContainer) return;
    let map: maplibregl.Map | null = null;
    let marker: maplibregl.Marker | null = null;
    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: mapContainer,
        style: OPENFREEMAP_STYLE_URL,
        center: [lng, lat],
        zoom: 15.2,
        interactive: false,
        attributionControl: false
      });
      map.on('load', () => {
        map?.resize();
      });
      const pinEl = document.createElement('div');
      pinEl.style.width = '24px';
      pinEl.style.height = '24px';
      pinEl.style.borderRadius = '9999px';
      pinEl.style.backgroundColor = '#D96B1B';
      pinEl.style.border = '3px solid #FFFFFF';
      pinEl.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.32)';
      marker = new maplibregl.Marker({ element: pinEl }).setLngLat([lng, lat]).addTo(map);
    } catch {
      return;
    }

    return () => {
      marker?.remove();
      map?.remove();
    };
  }, [mapContainer, lat, lng]);

  return (
    <div
      className="relative overflow-hidden rounded-xl border"
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-subtle)'
      }}
    >
      <div
        ref={setMapContainer}
        className="h-36 w-full"
        aria-label={label ? `Map pin for ${label}` : 'Delivery location map preview'}
      />
      <div
        className="pointer-events-none absolute bottom-2 right-2 rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold backdrop-blur-md"
        style={{
          backgroundColor: 'rgba(17, 24, 39, 0.72)',
          color: '#FFFFFF'
        }}
      >
        {lat.toFixed(5)}, {lng.toFixed(5)}
      </div>
    </div>
  );
}
