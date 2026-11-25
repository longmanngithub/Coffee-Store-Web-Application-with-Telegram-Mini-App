import { useQuery } from '@tanstack/react-query';
import {
  Clock,
  Coffee,
  Crosshair,
  ExternalLink,
  MapPin,
  Navigation,
  Search,
  X
} from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { formatDistanceLabel, haversineKm, type LatLngPoint } from './geo.js';
import {
  createBranchPopupHtml,
  createCoffeeMarkerElement,
  createUserMarkerElement,
  createUserPopupHtml,
  ensureMapLibreWorker,
  OPENFREEMAP_STYLE_URL
} from './openFreeMap.js';
import { usePickupLocation } from './PickupLocationContext.js';

const PHNOM_PENH_CENTER: LatLngPoint = {
  lat: 11.558,
  lng: 104.92
};

async function geocodeAddress(query: string): Promise<LatLngPoint | null> {
  try {
    const q = query.toLowerCase().includes('phnom penh') ? query : `${query}, Phnom Penh, Cambodia`;
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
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
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const branchMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  const {
    locations,
    selectedLocation,
    selectLocation,
    userCoords,
    setUserCoords,
    locating,
    locationError,
    selectNearestBranch
  } = usePickupLocation();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);

  const { locale } = useI18n();
  const storeQuery = useQuery({
    queryKey: ['store', getActiveMerchantSlug() ?? 'kampot-coffee', locale],
    queryFn: () => api.store.get(),
    staleTime: 30_000
  });

  const store = storeQuery.data?.store;
  const activeBranch = selectedLocation ?? locations[0] ?? null;
  const activeCoords: LatLngPoint = activeBranch
    ? { lat: activeBranch.latitude, lng: activeBranch.longitude }
    : PHNOM_PENH_CENTER;

  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapInstanceRef.current) return;

    let map: maplibregl.Map | null = null;
    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: el,
        style: OPENFREEMAP_STYLE_URL,
        center: [PHNOM_PENH_CENTER.lng, PHNOM_PENH_CENTER.lat],
        zoom: 13,
        attributionControl: { compact: true }
      });

      if (window.innerWidth >= 768) {
        map.addControl(
          new maplibregl.NavigationControl({ showCompass: false }),
          'bottom-right'
        );
      }

      mapInstanceRef.current = map;
      const resizeTimer = window.setTimeout(() => map?.resize(), 150);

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
        for (const marker of branchMarkersRef.current.values()) {
          marker.remove();
        }
        branchMarkersRef.current.clear();
        userMarkerRef.current?.remove();
        userMarkerRef.current = null;
        map?.remove();
        mapInstanceRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  // Close search branch list on outside pointer press or Escape
  useEffect(() => {
    if (!searchOpen) return;
    function handlePointerDown(e: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [searchOpen]);

  // Render & sync all Phnom Penh branch pins on OpenFreeMap
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentMarkers = branchMarkersRef.current;
    for (const marker of currentMarkers.values()) {
      marker.remove();
    }
    currentMarkers.clear();

    for (const loc of locations) {
      const isSelected = activeBranch?.id === loc.id;
      const pinEl = createCoffeeMarkerElement(isSelected, loc.name);
      pinEl.style.zIndex = isSelected ? '20' : '10';

      const popup = new maplibregl.Popup({
        offset: isSelected ? 48 : 40,
        closeButton: false,
        maxWidth: '240px'
      }).setHTML(createBranchPopupHtml(loc.name, loc.district, loc.address));

      const marker = new maplibregl.Marker({
        element: pinEl,
        anchor: 'bottom'
      })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(popup)
        .addTo(map);

      pinEl.addEventListener('click', () => {
        selectLocation(loc.id);
        setSearchOpen(false);
        map.flyTo({
          center: [loc.longitude, loc.latitude],
          zoom: 15,
          duration: 650
        });
      });

      currentMarkers.set(loc.id, marker);
    }
  }, [locations, activeBranch?.id, selectLocation]);

  // Smoothly pan to selected Phnom Penh branch
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !activeBranch || userCoords) return;
    map.flyTo({
      center: [activeBranch.longitude, activeBranch.latitude],
      zoom: 14,
      duration: 650
    });
  }, [activeBranch, userCoords]);

  // Render user location pin & fit bounds between user and active branch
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

    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }

    const marker = new maplibregl.Marker({
      element: createUserMarkerElement(),
      anchor: 'center'
    })
      .setLngLat([userCoords.lng, userCoords.lat])
      .addTo(map);

    if (userCoords.label) {
      const popup = new maplibregl.Popup({
        offset: 16,
        closeButton: false,
        maxWidth: '220px'
      }).setHTML(createUserPopupHtml(userCoords.label));
      marker.setPopup(popup);
    }

    userMarkerRef.current = marker;

    const bounds = new maplibregl.LngLatBounds();
    bounds.extend([activeCoords.lng, activeCoords.lat]);
    bounds.extend([userCoords.lng, userCoords.lat]);
    map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 650 });
  }, [userCoords, activeCoords.lat, activeCoords.lng]);

  async function runGeocodeSearch() {
    const q = searchQuery.trim();
    if (!q) return;

    setSearching(true);
    setSearchFeedback(null);
    const result = await geocodeAddress(q);
    setSearching(false);

    if (!result) {
      setSearchFeedback('Address not found in Phnom Penh. Try a street or landmark (e.g. TK Avenue, BKK1).');
      return;
    }
    setUserCoords(result);
    setSearchOpen(true);
  }

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    await runGeocodeSearch();
  }

  async function handleLocateMe() {
    setSearchFeedback(null);
    const nearest = await selectNearestBranch({ selectOnSuccess: true });
    if (!nearest && locationError) {
      setSearchFeedback(locationError);
    }
  }

  function openMarkerPopup(markerId: string) {
    const marker = branchMarkersRef.current.get(markerId);
    const popup = marker?.getPopup();
    if (marker && popup && !popup.isOpen()) {
      marker.togglePopup();
    }
  }

  function handleRecenterStore() {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.flyTo({
      center: [activeCoords.lng, activeCoords.lat],
      zoom: 15,
      duration: 650
    });
    if (activeBranch) {
      openMarkerPopup(activeBranch.id);
    }
  }

  function handleSelectBranch(locId: string, lat: number, lng: number) {
    selectLocation(locId);
    setSearchQuery('');
    setSearchOpen(false);
    setSearchFeedback(null);
    mapInstanceRef.current?.flyTo({
      center: [lng, lat],
      zoom: 15,
      duration: 650
    });
    openMarkerPopup(locId);
  }

  const referencePoint = userCoords ?? PHNOM_PENH_CENTER;

  const sortedLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return locations
      .map((loc) => ({
        loc,
        distanceKm: haversineKm(referencePoint, { lat: loc.latitude, lng: loc.longitude })
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .filter(({ loc }) => {
        if (!q) return true;
        return (
          loc.name.toLowerCase().includes(q) ||
          loc.district.toLowerCase().includes(q) ||
          loc.address.toLowerCase().includes(q)
        );
      });
  }, [locations, referencePoint, searchQuery]);

  const distanceKm =
    userCoords && activeBranch
      ? haversineKm(userCoords, { lat: activeBranch.latitude, lng: activeBranch.longitude })
      : null;
  const walkMinutes = distanceKm !== null ? Math.max(1, Math.round((distanceKm / 4.8) * 60)) : null;

  const directionsUrl = userCoords
    ? `https://www.google.com/maps/dir/?api=1&origin=${userCoords.lat},${userCoords.lng}&destination=${activeCoords.lat},${activeCoords.lng}&travelmode=walking`
    : `https://www.google.com/maps/search/?api=1&query=${activeCoords.lat},${activeCoords.lng}`;

  return (
    <div
      className="relative h-[calc(100dvh-3.5rem-var(--safe-top))] w-full overflow-hidden"
      style={{ height: 'var(--viewport-content-height, calc(100dvh - 3.5rem - var(--safe-top)))' }}
    >
      {/* Full-Screen Interactive OpenFreeMap (MapLibre GL JS) */}
      <div
        ref={mapContainerRef}
        className="h-full w-full"
        aria-label="Full-screen OpenFreeMap showing Kampot Coffee pickup locations in Phnom Penh"
      />

      {/* Floating Search Bar + Nearest-to-Farthest Branch List */}
      <div
        ref={searchContainerRef}
        className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-col gap-2 sm:left-5 sm:right-auto sm:top-5 sm:w-[400px]"
      >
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
            onFocus={() => setSearchOpen(true)}
            onClick={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            placeholder="Search branches or Phnom Penh landmark…"
            aria-label="Search Kampot Coffee branches or Phnom Penh address"
            aria-expanded={searchOpen}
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

        {/* Nearest-to-Farthest Dropdown List when search bar is tapped */}
        {searchOpen && locations.length > 0 ? (
          <div
            className="animate-section-reveal chrome-bar-bottom pointer-events-auto max-h-[min(44dvh,320px)] overflow-y-auto rounded-3xl border p-2.5 shadow-xl"
            style={{ borderColor: 'var(--border-subtle)' }}
            role="region"
            aria-label="Phnom Penh pickup locations sorted nearest to farthest"
          >
            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
              <div>
                <div className="text-[0.8125rem] font-bold" style={{ color: 'var(--text-primary)' }}>
                  Kampot Coffee Branches
                </div>
                <div className="text-[0.6875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {userCoords
                    ? 'Sorted nearest to farthest from your location'
                    : 'Sorted nearest to Phnom Penh center'}
                </div>
              </div>
              {!userCoords ? (
                <button
                  type="button"
                  onClick={handleLocateMe}
                  disabled={locating}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-85 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  <Crosshair className={`h-3 w-3 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Use GPS</span>
                </button>
              ) : null}
            </div>

            {sortedLocations.length > 0 ? (
              <div className="space-y-1">
                {sortedLocations.map(({ loc, distanceKm: km }, idx) => {
                  const isSelected = activeBranch?.id === loc.id;
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => handleSelectBranch(loc.id, loc.latitude, loc.longitude)}
                      className="flex w-full items-start justify-between gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: isSelected ? 'var(--accent-tint)' : 'transparent'
                      }}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="truncate text-[0.875rem] font-bold"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {loc.name}
                          </span>
                          {idx === 0 && userCoords ? (
                            <span
                              className="rounded-full px-2 py-0.5 text-[0.625rem] font-bold uppercase"
                              style={{
                                backgroundColor: 'var(--accent-primary)',
                                color: 'var(--on-accent)'
                              }}
                            >
                              Nearest
                            </span>
                          ) : null}
                          {!loc.isOpen ? (
                            <span
                              className="rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold"
                              style={{
                                backgroundColor: 'var(--signal-danger-bg)',
                                color: 'var(--signal-danger)'
                              }}
                            >
                              Closed
                            </span>
                          ) : null}
                        </div>
                        <p className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {loc.district} · {loc.address}
                        </p>
                      </div>

                      <div className="shrink-0 text-right">
                        <div
                          className="tabular-nums text-[0.75rem] font-bold"
                          style={{
                            color: isSelected ? 'var(--accent-primary)' : 'var(--text-primary)'
                          }}
                        >
                          {formatDistanceLabel(km)}
                        </div>
                        {isSelected ? (
                          <div
                            className="text-[0.6875rem] font-semibold"
                            style={{ color: 'var(--accent-primary)' }}
                          >
                            Selected
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-3 py-2 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                No branch name matched "{searchQuery.trim()}".
              </div>
            )}

            {searchQuery.trim() ? (
              <button
                type="button"
                onClick={() => void runGeocodeSearch()}
                disabled={searching}
                className="mt-1.5 flex w-full items-center gap-2 rounded-2xl border-t px-3 py-2.5 text-left text-[0.8125rem] font-semibold transition-opacity hover:opacity-85 cursor-pointer"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent-primary)'
                }}
              >
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {searching
                    ? 'Searching Phnom Penh map…'
                    : `Find address "${searchQuery.trim()}" on map`}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}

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

      {/* Floating Map Controls */}
      <div className="absolute right-3 top-[4.75rem] z-10 flex flex-col gap-2.5 sm:right-5 sm:top-5">
        <button
          type="button"
          onClick={handleLocateMe}
          disabled={locating}
          aria-label="Use my current location"
          title="My location"
          className="chrome-bar-bottom flex h-11 w-11 items-center justify-center rounded-full border shadow-md transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer"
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
          aria-label="Center on selected Kampot Coffee branch"
          title="Center on branch"
          className="flex h-11 w-11 items-center justify-center rounded-full shadow-md transition-transform duration-150 hover:scale-105 active:scale-95 cursor-pointer"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--on-accent)'
          }}
        >
          <Coffee className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Floating Store Detail Sheet */}
      <div className="pointer-events-none absolute inset-x-3 bottom-[calc(5.75rem+var(--safe-bottom))] z-10 md:bottom-6 md:left-5 md:right-auto md:w-[400px]">
        <div
          className="animate-section-reveal pointer-events-auto space-y-3.5 rounded-3xl p-4 shadow-2xl backdrop-blur-xl sm:p-5"
          style={{
            backgroundColor: 'rgba(18, 25, 21, 0.94)',
            color: '#FFFFFF',
            border: '1px solid rgba(255, 255, 255, 0.12)'
          }}
        >
          <div className="flex items-start gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.12)'
              }}
            >
              <img
                src="/assets/brand/logo-dark.svg"
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="h-9 w-9 object-contain"
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h1 className="truncate text-[1rem] font-bold tracking-tight">
                  {activeBranch?.name ?? store?.storeName ?? 'Kampot Coffee'}
                </h1>
                {activeBranch ? (
                  <StoreOpenBadge isOpen={activeBranch.isOpen && (store?.isOpen ?? true)} />
                ) : store ? (
                  <StoreOpenBadge isOpen={store.isOpen} />
                ) : null}
              </div>

              <p className="mt-1 text-[0.8125rem] leading-snug text-white/80">
                {activeBranch?.address ?? store?.pickupAddress ?? 'Phnom Penh Counter Pickup'}
              </p>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-white/65">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{activeBranch?.operatingHoursText ?? store?.operatingHoursText ?? 'Daily 06:30 – 20:00'}</span>
                </span>
                {distanceKm !== null ? (
                  <span className="tabular-nums rounded-full bg-white/15 px-2 py-0.5 font-semibold text-white">
                    {formatDistanceLabel(distanceKm)} · ~{walkMinutes} min
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <a
              href={directionsUrl}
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
              onClick={() => {
                if (activeBranch) {
                  selectLocation(activeBranch.id);
                }
              }}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white/12 px-4 text-[0.875rem] font-semibold text-white transition-colors hover:bg-white/20"
            >
              <span>Order Here</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
