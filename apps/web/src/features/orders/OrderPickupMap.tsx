import L from 'leaflet';
import { useEffect, useRef } from 'react';

function createPinIcon(branchName: string): L.DivIcon {
  const safeName = branchName.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return L.divIcon({
    className: 'order-detail-branch-pin',
    iconSize: [180, 64],
    iconAnchor: [90, 46],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;">
        <div style="
          margin-bottom:5px;padding:3px 10px;border-radius:9999px;
          background:#FFFFFF;color:#161E19;
          font-size:11px;font-weight:700;white-space:nowrap;
          box-shadow:0 3px 10px rgba(0,0,0,0.16);
          border:1px solid rgba(24,32,27,0.08);
        ">${safeName}</div>
        <div style="
          position:relative;width:36px;height:36px;
          display:flex;align-items:center;justify-content:center;
        ">
          <div class="fp-map-pulse" style="
            position:absolute;inset:0;border-radius:9999px;
            background:rgba(0, 122, 61, 0.35);
          "></div>
          <div style="
            position:absolute;inset:2px;border-radius:9999px;
            background:rgba(0, 122, 61, 0.16);
          "></div>
          <div style="
            position:relative;
            width:22px;height:22px;border-radius:9999px;
            background:#FFFFFF;border:4px solid #007A3D;
            box-shadow:0 3px 10px rgba(0,0,0,0.24);
            display:flex;align-items:center;justify-content:center;
          ">
            <div style="width:6px;height:6px;border-radius:9999px;background:#007A3D;"></div>
          </div>
        </div>
      </div>
    `
  });
}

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
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let map: L.Map | null = null;
    try {
      map = L.map(el, {
        center: [latitude + centerOffsetLat, longitude],
        zoom,
        zoomControl: false,
        attributionControl: false
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19
      }).addTo(map);

      L.marker([latitude, longitude], { icon: createPinIcon(branchName) }).addTo(map);
      mapRef.current = map;

      const resizeTimer = window.setTimeout(() => {
        map?.invalidateSize();
      }, 150);

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          map?.invalidateSize();
        });
        resizeObserver.observe(el);
      }

      return () => {
        window.clearTimeout(resizeTimer);
        resizeObserver?.disconnect();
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
    map.flyTo([latitude + centerOffsetLat, longitude], zoom, { duration: 0.45 });
  }, [latitude, longitude, centerOffsetLat, zoom, recenterSignal]);

  return (
    <div
      ref={containerRef}
      className={className}
      aria-label={`Interactive map showing ${branchName}`}
    />
  );
}
