import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import type { PickupLocationDto } from '@coffee/shared';
import { useLocation } from 'react-router';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { getMerchantSlugFromPathname } from '../../lib/tenantPath.js';
import { findNearestBranch, haversineKm, type LatLngPoint } from './geo.js';

const STORAGE_KEY_PREFIX = 'kampot_pickup_location_id';

function storageKeyForSlug(slug: string): string {
  return `${STORAGE_KEY_PREFIX}:${slug}`;
}

interface PickupLocationContextValue {
  locations: PickupLocationDto[];
  selectedLocation: PickupLocationDto | null;
  selectLocation: (locationId: string) => void;
  userCoords: LatLngPoint | null;
  setUserCoords: (coords: LatLngPoint | null) => void;
  locating: boolean;
  locationError: string | null;
  selectNearestBranch: (options?: { selectOnSuccess?: boolean }) => Promise<PickupLocationDto | null>;
  getDistanceKm: (loc: PickupLocationDto) => number | null;
  isLoading: boolean;
}

const PickupLocationContext = createContext<PickupLocationContextValue | null>(null);

function readStoredLocationId(slug: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(storageKeyForSlug(slug)) : null;
  } catch {
    return null;
  }
}

function writeStoredLocationId(slug: string, id: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(storageKeyForSlug(slug), id);
    }
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function PickupLocationProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { locale } = useI18n();
  const activeSlug = getMerchantSlugFromPathname(pathname) ?? 'kampot-coffee';
  const initialStoredId = useRef<string | null>(readStoredLocationId(activeSlug));
  const [selectedId, setSelectedId] = useState<string | null>(() => initialStoredId.current);
  const [userCoords, setUserCoords] = useState<LatLngPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const hasManualChoiceRef = useRef(Boolean(initialStoredId.current));

  useEffect(() => {
    const nextStored = readStoredLocationId(activeSlug);
    hasManualChoiceRef.current = Boolean(nextStored);
    setSelectedId(nextStored);
  }, [activeSlug]);

  const storeQuery = useQuery({
    queryKey: ['store', activeSlug, locale],
    queryFn: () => api.store.get(),
    staleTime: 30_000
  });

  const locations = useMemo(
    () => storeQuery.data?.locations ?? [],
    [storeQuery.data?.locations]
  );

  // If geolocation permission is already granted, silently resolve coordinates on startup
  // and auto-pick the nearest open branch when the user has not manually chosen one yet.
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('geolocation' in navigator) ||
      !('permissions' in navigator) ||
      typeof navigator.permissions.query !== 'function'
    ) {
      return;
    }

    let cancelled = false;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((status) => {
        if (cancelled || status.state !== 'granted') return;
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            setUserCoords({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              label: 'Your current location'
            });
          },
          () => {
            // Best-effort silent check; ignore transient errors.
          },
          { enableHighAccuracy: false, maximumAge: 120_000, timeout: 6000 }
        );
      })
      .catch(() => {
        // Permissions API unsupported or blocked.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-select nearest open branch when userCoords resolves and no manual choice was made
  useEffect(() => {
    if (!userCoords || locations.length === 0 || hasManualChoiceRef.current) return;
    const nearest = findNearestBranch(locations, userCoords);
    if (nearest) {
      setSelectedId(nearest.branch.id);
      writeStoredLocationId(activeSlug, nearest.branch.id);
    }
  }, [userCoords, locations, activeSlug]);

  const selectedLocation = useMemo(() => {
    if (locations.length === 0) return null;
    if (selectedId) {
      const matched = locations.find((loc) => loc.id === selectedId);
      if (matched) return matched;
    }
    if (userCoords) {
      const nearest = findNearestBranch(locations, userCoords);
      if (nearest) return nearest.branch;
    }
    return (
      locations.find((loc) => loc.isDefault && loc.isOpen) ??
      locations.find((loc) => loc.isOpen) ??
      locations.find((loc) => loc.isDefault) ??
      locations[0] ??
      null
    );
  }, [locations, selectedId, userCoords]);

  useEffect(() => {
    if (selectedLocation && selectedLocation.id !== selectedId) {
      setSelectedId(selectedLocation.id);
      writeStoredLocationId(activeSlug, selectedLocation.id);
    }
  }, [selectedLocation, selectedId, activeSlug]);

  const selectLocation = useCallback(
    (locationId: string) => {
      hasManualChoiceRef.current = true;
      setSelectedId(locationId);
      writeStoredLocationId(activeSlug, locationId);
    },
    [activeSlug]
  );

  const selectNearestBranch = useCallback(
    async (options?: { selectOnSuccess?: boolean }): Promise<PickupLocationDto | null> => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setLocationError('Geolocation is not supported in this browser.');
        return null;
      }

      setLocating(true);
      setLocationError(null);

      return new Promise<PickupLocationDto | null>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setLocating(false);
            const coords: LatLngPoint = {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              label: 'Your current location'
            };
            setUserCoords(coords);
            const nearest = findNearestBranch(locations, coords);
            if (nearest && options?.selectOnSuccess !== false) {
              hasManualChoiceRef.current = true;
              setSelectedId(nearest.branch.id);
              writeStoredLocationId(activeSlug, nearest.branch.id);
            }
            resolve(nearest?.branch ?? null);
          },
          () => {
            setLocating(false);
            setLocationError(
              'Unable to access your location. Allow location permission or choose a branch below.'
            );
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: 8000 }
        );
      });
    },
    [locations]
  );

  const getDistanceKm = useCallback(
    (loc: PickupLocationDto): number | null => {
      if (!userCoords) return null;
      return haversineKm(userCoords, { lat: loc.latitude, lng: loc.longitude });
    },
    [userCoords]
  );

  const value = useMemo(
    () => ({
      locations,
      selectedLocation,
      selectLocation,
      userCoords,
      setUserCoords,
      locating,
      locationError,
      selectNearestBranch,
      getDistanceKm,
      isLoading: storeQuery.isLoading
    }),
    [
      locations,
      selectedLocation,
      selectLocation,
      userCoords,
      locating,
      locationError,
      selectNearestBranch,
      getDistanceKm,
      storeQuery.isLoading
    ]
  );

  return (
    <PickupLocationContext.Provider value={value}>
      {children}
    </PickupLocationContext.Provider>
  );
}

export function useOptionalPickupLocation(): PickupLocationContextValue | null {
  return useContext(PickupLocationContext);
}

export function usePickupLocation(): PickupLocationContextValue {
  const ctx = useContext(PickupLocationContext);
  if (!ctx) {
    throw new Error('usePickupLocation must be used inside PickupLocationProvider');
  }
  return ctx;
}
