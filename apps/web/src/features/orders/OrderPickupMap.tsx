import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import {
  createOrderPinElement,
  ensureMapLibreWorker,
  OPENFREEMAP_STYLE_URL
} from '../map/openFreeMap.js';

export function OrderPickupMap({
  latitude,
  longitude,
  branchName,
  centerOffsetLat = 0,
  zoom = 16,
  recenterSignal = 0,
  className = 'h-full w-full'
}: {
  latitude: number;
  longitude: number;
  branchName: string;
  centerOffsetLat?: number;
  zoom?: number;
  recenterSignal?: number;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let map: maplibregl.Map | null = null;
    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: el,
        style: OPENFREEMAP_STYLE_URL,
        center: [longitude, latitude + centerOffsetLat],
        zoom,
        attributionControl: { compact: true }
      });

      const marker = new maplibregl.Marker({
        element: createOrderPinElement(branchName),
        anchor: 'bottom'
      })
        .setLngLat([longitude, latitude])
        .addTo(map);

      mapRef.current = map;

      const resizeTimer = window.setTimeout(() => {
        map?.resize();
      }, 150);

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map?.resize();
        });
        resizeObserver.observe(el);
      }

      return () => {
        window.clearTimeout(resizeTimer);
        resizeObserver?.disconnect();
        marker.remove();
        map?.remove();
        mapRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, [latitude, longitude, branchName]);

  // Smoothly pan/zoom when the sheet state changes or user taps recenter
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [longitude, latitude + centerOffsetLat],
      zoom,
      duration: 450
    });
  }, [latitude, longitude, centerOffsetLat, zoom, recenterSignal]);

  return (
    <div
      ref={containerRef}
      className={className}
      aria-label={`Interactive OpenFreeMap showing ${branchName}`}
    />
  );
}
