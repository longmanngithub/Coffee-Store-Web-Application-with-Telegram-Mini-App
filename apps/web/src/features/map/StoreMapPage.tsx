import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import {
  Clock,
  Coffee,
  Crosshair,
  ExternalLink,
  Navigation,
  Search,
  X
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';

interface LatLngPoint {
  lat: number;
  lng: number;
  label?: string;
}

const DEFAULT_STORE_COORDS: LatLngPoint = {
  lat: 11.5761,
  lng: 104.9001
};

function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function createCoffeeMarkerIcon(): L.DivIcon {
  return L.divIcon({
    className: 'coffee-osm-pin',
    iconSize: [44, 52],
    iconAnchor: [22, 50],
    popupAnchor: [0, -48],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div style="
          width:40px;height:40px;border-radius:9999px;
          background:#007A3D;border:3px solid #FFFFFF;
          box-shadow:0 6px 16px rgba(0,122,61,0.42);
          display:flex;align-items:center;justify-content:center;color:#FFFFFF;
        ">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17 8h1a4 4 0 1 1 0 8h-1"/>
            <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/>
            <line x1="6" x2="6" y1="2" y2="4"/>
            <line x1="10" x2="10" y1="2" y2="4"/>
            <line x1="14" x2="14" y1="2" y2="4"/>
          </svg>
        </div>
        <div style="
          width:0;height:0;margin-top:-2px;
          border-left:7px solid transparent;
          border-right:7px solid transparent;
          border-top:10px solid #007A3D;
        "></div>
      </div>
    `
  });
}

function createUserMarkerIcon(): L.DivIcon {
  return L.divIcon({
    className: 'user-osm-pin',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `
      <div style="
        width:20px;height:20px;border-radius:9999px;
        background:#D96B1B;border:3px solid #FFFFFF;
        box-shadow:0 0 0 6px rgba(217,107,27,0.22);
      "></div>
    `
  });
}

async function geocodeAddress(query: string): Promise<LatLngPoint | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(5000)
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{
      lat: string;
      lon: string;
      display_name?: string;
    }>;
    const first = rows[0];
    if (!first) return null;
    const lat = Number.parseFloat(first.lat);
    const lng = Number.parseFloat(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, label: first.display_name };
  } catch {
    return null;
  }
}

export function StoreMapPage() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const storeMarkerRef = useRef<L.Marker | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);

  const [storeCoords, setStoreCoords] = useState<LatLngPoint>(DEFAULT_STORE_COORDS);
  const [userCoords, setUserCoords] = useState<LatLngPoint | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: async () => (await api.store.get()).store,
    staleTime: 30_000
  });

  const store = storeQuery.data;

  useEffect(() => {
    if (!store?.pickupAddress) return;
    let cancelled = false;
    void geocodeAddress(store.pickupAddress).then((found) => {
      if (!cancelled && found) {
        setStoreCoords(found);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [store?.pickupAddress]);

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapInstanceRef.current) return;

    const map = L.map(el, {
      center: [storeCoords.lat, storeCoords.lng],
      zoom: 16,
      zoomControl: false
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19
    }).addTo(map);

    if (window.innerWidth >= 768) {
      L.control.zoom({ position: 'bottomright' }).addTo(map);
    }

    const marker = L.marker([storeCoords.lat, storeCoords.lng], {
      icon: createCoffeeMarkerIcon()
    }).addTo(map);

    mapInstanceRef.current = map;
    storeMarkerRef.current = marker;

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapInstanceRef.current = null;
      storeMarkerRef.current = null;
      userMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const marker = storeMarkerRef.current;
    if (!map || !marker) return;

    marker.setLatLng([storeCoords.lat, storeCoords.lng]);
    if (store) {
      marker.bindPopup(
        `<div style="font-family:var(--font-sans);min-width:160px;">
          <strong style="color:#007A3D;font-size:14px;">${store.storeName}</strong>
          <div style="font-size:12px;color:#4B5563;margin-top:2px;">${store.pickupAddress}</div>
        </div>`
      );
    }
    map.setView([storeCoords.lat, storeCoords.lng], 16, { animate: true });
  }, [storeCoords, store]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!userCoords) {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      return;
    }

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker([userCoords.lat, userCoords.lng], {
        icon: createUserMarkerIcon()
      }).addTo(map);
    } else {
      userMarkerRef.current.setLatLng([userCoords.lat, userCoords.lng]);
    }

    if (userCoords.label) {
      userMarkerRef.current.bindPopup(
        `<div style="font-size:12px;max-width:200px;"><strong>Selected location</strong><br/>${userCoords.label}</div>`
      );
    }

    const bounds = L.latLngBounds(
      [storeCoords.lat, storeCoords.lng],
      [userCoords.lat, userCoords.lng]
    );
    map.fitBounds(bounds, { padding: [72, 72], maxZoom: 16 });
  }, [userCoords, storeCoords]);

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;

    setSearching(true);
    setSearchFeedback(null);
    const result = await geocodeAddress(q);
    setSearching(false);

    if (!result) {
      setSearchFeedback('Address not found on OpenStreetMap. Try a city, street, or landmark.');
      return;
    }
    setUserCoords(result);
  }

  function handleLocateMe() {
    if (!('geolocation' in navigator)) {
      setSearchFeedback('Geolocation is not supported in this browser.');
      return;
    }
    setLocating(true);
    setSearchFeedback(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setUserCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'Your current location'
        });
      },
      () => {
        setLocating(false);
        setSearchFeedback('Unable to access your location. You can search an address above instead.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function handleRecenterStore() {
    mapInstanceRef.current?.setView([storeCoords.lat, storeCoords.lng], 16, { animate: true });
    storeMarkerRef.current?.openPopup();
  }

  const distanceKm = userCoords ? haversineKm(userCoords, storeCoords) : null;
  const walkMinutes = distanceKm !== null ? Math.max(1, Math.round((distanceKm / 4.8) * 60)) : null;

  const osmDirectionsUrl = userCoords
    ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=${userCoords.lat}%2C${userCoords.lng}%3B${storeCoords.lat}%2C${storeCoords.lng}`
    : `https://www.openstreetmap.org/?mlat=${storeCoords.lat}&mlon=${storeCoords.lng}#map=17/${storeCoords.lat}/${storeCoords.lng}`;

  return (
    <div className="relative h-[calc(100dvh-3.5rem)] w-full overflow-hidden">
      {/* Full-Screen Interactive OpenStreetMap */}
      <div
        ref={mapContainerRef}
        className="h-full w-full"
        aria-label="Full-screen OpenStreetMap showing coffee pickup location"
      />

      {/* Floating Search Bar (Top Left) */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-col gap-2 sm:left-5 sm:right-auto sm:top-5 sm:w-[380px]">
        <form
          onSubmit={(e) => void handleSearchSubmit(e)}
          className="chrome-bar-bottom pointer-events-auto flex items-center gap-2 rounded-full border px-4 py-1.5 shadow-lg"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search address or landmark…"
            aria-label="Search address on map"
            className="min-h-[38px] w-full bg-transparent text-[0.875rem] outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchFeedback(null);
              }}
              aria-label="Clear address search"
              className="flex h-7 w-7 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="rounded-full px-3.5 py-1.5 text-[0.75rem] font-semibold cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent)'
            }}
          >
            {searching ? '…' : 'Find'}
          </button>
        </form>

        {searchFeedback ? (
          <div
            role="status"
            className="chrome-bar-bottom pointer-events-auto rounded-2xl border px-3.5 py-2 text-[0.75rem] font-medium shadow-md"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            {searchFeedback}
          </div>
        ) : null}
      </div>

      {/* Floating Map Controls (Cleanly positioned below search bar on mobile, top-right on desktop) */}
      <div className="absolute right-3 top-[4.75rem] z-20 flex flex-col gap-2.5 sm:right-5 sm:top-5">
        <button
          type="button"
          onClick={handleLocateMe}
          disabled={locating}
          aria-label="Use my current location"
          title="My location"
          className="chrome-bar-bottom flex h-11 w-11 items-center justify-center rounded-full border shadow-lg transition-transform active:scale-95 cursor-pointer"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-primary)'
          }}
        >
          <Crosshair className={`h-5 w-5 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleRecenterStore}
          aria-label="Center on coffee shop"
          title="Center on coffee shop"
          className="flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 cursor-pointer"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--on-accent)',
            boxShadow: 'var(--shadow-fab)'
          }}
        >
          <Coffee className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Floating Store Detail Sheet (Bottom above tab bar on Mobile, Docked Bottom-Left on Desktop) */}
      <div className="pointer-events-none absolute inset-x-3 bottom-[calc(5.25rem+var(--safe-bottom))] z-20 md:bottom-6 md:left-5 md:right-auto md:w-[380px]">
        <div
          className="pointer-events-auto rounded-3xl p-4 shadow-2xl backdrop-blur-xl sm:p-5"
          style={{
            backgroundColor: 'rgba(18, 25, 21, 0.92)',
            color: '#FFFFFF',
            border: '1px solid rgba(255, 255, 255, 0.1)'
          }}
        >
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{ backgroundColor: '#007A3D' }}
            >
              <Coffee className="h-6 w-6 text-white" aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h1 className="truncate text-[1rem] font-bold tracking-tight">
                  {store?.storeName ?? 'Coffee'}
                </h1>
                {store ? <StoreOpenBadge isOpen={store.isOpen} /> : null}
              </div>

              <p className="mt-1 text-[0.8125rem] leading-snug text-white/80">
                {store?.pickupAddress ?? 'Counter Pickup'}
              </p>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-white/65">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{store?.operatingHoursText ?? 'Daily 07:00 – 19:00'}</span>
                </span>
                {distanceKm !== null ? (
                  <span className="tabular-nums rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white">
                    {distanceKm < 1
                      ? `${Math.round(distanceKm * 1000)} m`
                      : `${distanceKm.toFixed(1)} km`}{' '}
                    · ~{walkMinutes} min
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-3.5 flex items-center gap-2.5">
            <a
              href={osmDirectionsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#007A3D] px-4 text-[0.875rem] font-semibold text-white transition-opacity hover:opacity-95"
            >
              <Navigation className="h-4 w-4" aria-hidden="true" />
              <span>Directions</span>
              <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
            </a>
            <Link
              to="/"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white/12 px-4 text-[0.875rem] font-semibold text-white transition-colors hover:bg-white/20"
            >
              <span>Order Pickup</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
