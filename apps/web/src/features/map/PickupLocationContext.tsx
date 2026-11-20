import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import type { PickupLocationDto } from '@coffee/shared';
import { api } from '../../lib/apiClient.js';

const STORAGE_KEY = 'kampot_pickup_location_id';

interface PickupLocationContextValue {
  locations: PickupLocationDto[];
  selectedLocation: PickupLocationDto | null;
  selectLocation: (locationId: string) => void;
  isLoading: boolean;
}

const PickupLocationContext = createContext<PickupLocationContextValue | null>(null);

function readStoredLocationId(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function writeStoredLocationId(id: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, id);
    }
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

export function PickupLocationProvider({ children }: { children: ReactNode }) {
  const [selectedId, setSelectedId] = useState<string | null>(() => readStoredLocationId());

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    staleTime: 30_000
  });

  const locations = useMemo(
    () => storeQuery.data?.locations ?? [],
    [storeQuery.data?.locations]
  );

  const selectedLocation = useMemo(() => {
    if (locations.length === 0) return null;
    if (selectedId) {
      const matched = locations.find((loc) => loc.id === selectedId);
      if (matched) return matched;
    }
    return (
      locations.find((loc) => loc.isDefault && loc.isOpen) ??
      locations.find((loc) => loc.isOpen) ??
      locations.find((loc) => loc.isDefault) ??
      locations[0] ??
      null
    );
  }, [locations, selectedId]);

  useEffect(() => {
    if (selectedLocation && selectedLocation.id !== selectedId) {
      setSelectedId(selectedLocation.id);
      writeStoredLocationId(selectedLocation.id);
    }
  }, [selectedLocation, selectedId]);

  const selectLocation = useCallback((locationId: string) => {
    setSelectedId(locationId);
    writeStoredLocationId(locationId);
  }, []);

  const value = useMemo(
    () => ({
      locations,
      selectedLocation,
      selectLocation,
      isLoading: storeQuery.isLoading
    }),
    [locations, selectedLocation, selectLocation, storeQuery.isLoading]
  );

  return (
    <PickupLocationContext.Provider value={value}>
      {children}
    </PickupLocationContext.Provider>
  );
}

export function usePickupLocation(): PickupLocationContextValue {
  const ctx = useContext(PickupLocationContext);
  if (!ctx) {
    throw new Error('usePickupLocation must be used inside PickupLocationProvider');
  }
  return ctx;
}
