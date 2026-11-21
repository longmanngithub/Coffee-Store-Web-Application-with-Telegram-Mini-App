import { Check, Clock, Crosshair, MapPin } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { formatDistanceLabel, haversineKm } from './geo.js';
import { usePickupLocation } from './PickupLocationContext.js';

export function PickupLocationPickerModal({
  open,
  onOpenChange
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    locations,
    selectedLocation,
    selectLocation,
    userCoords,
    locating,
    locationError,
    selectNearestBranch
  } = usePickupLocation();

  const sortedLocations = useMemo(() => {
    if (!userCoords) {
      return locations.map((loc) => ({ loc, distanceKm: null as number | null }));
    }
    return locations
      .map((loc) => ({
        loc,
        distanceKm: haversineKm(userCoords, { lat: loc.latitude, lng: loc.longitude })
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [locations, userCoords]);

  const nearestOpenId = useMemo(() => {
    if (!userCoords) return null;
    return sortedLocations.find(({ loc }) => loc.isOpen)?.loc.id ?? null;
  }, [sortedLocations, userCoords]);

  const branchScroll = useInfiniteScroll(sortedLocations, {
    initialCount: 15,
    step: 15,
    resetKey: `${open}:${Boolean(userCoords)}`
  });

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Choose Phnom Penh Pickup Branch"
      description="Select the Kampot Coffee bar counter where you want to collect your order."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {userCoords
              ? 'Sorted nearest to farthest from your location'
              : `${locations.length} Phnom Penh branches`}
          </span>
          <button
            type="button"
            disabled={locating}
            onClick={async () => {
              const nearest = await selectNearestBranch({ selectOnSuccess: true });
              if (nearest) {
                onOpenChange(false);
              }
            }}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-tint)',
              color: 'var(--accent-primary)'
            }}
          >
            <Crosshair className={`h-3.5 w-3.5 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{locating ? 'Locating…' : 'Use Nearest Branch'}</span>
          </button>
        </div>

        {locationError ? (
          <p className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
            {locationError}
          </p>
        ) : null}

        <div className="max-h-[50dvh] space-y-2.5 overflow-y-auto pr-1">
          {branchScroll.visibleItems.map(({ loc, distanceKm }) => {
            const active = selectedLocation?.id === loc.id;
            const isNearest = nearestOpenId === loc.id;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => {
                  selectLocation(loc.id);
                  onOpenChange(false);
                }}
                className="flex w-full items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition-all duration-150 active:scale-[0.99] cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                  borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                }}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[0.9375rem] font-bold" style={{ color: 'var(--text-primary)' }}>
                      {loc.name}
                    </span>
                    {isNearest ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-bold"
                        style={{
                          backgroundColor: 'var(--accent-primary)',
                          color: 'var(--on-accent)'
                        }}
                      >
                        Nearest
                      </span>
                    ) : null}
                    <span
                      className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                      style={{
                        backgroundColor: loc.isOpen
                          ? 'var(--signal-ready-bg)'
                          : 'var(--signal-danger-bg)',
                        color: loc.isOpen ? 'var(--signal-ready)' : 'var(--signal-danger)'
                      }}
                    >
                      {loc.isOpen ? 'Open' : 'Closed'}
                    </span>
                    {distanceKm !== null ? (
                      <span
                        className="tabular-nums text-[0.75rem] font-semibold"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        {formatDistanceLabel(distanceKm)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[0.8125rem] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {loc.district} · {loc.address}
                  </p>
                  <div
                    className="inline-flex items-center gap-1 text-[0.75rem] font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{loc.operatingHoursText}</span>
                  </div>
                </div>

                <span
                  className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-transform"
                  style={{
                    backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                    borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    color: 'var(--on-accent)'
                  }}
                  aria-hidden="true"
                >
                  {active ? <Check className="h-3.5 w-3.5" strokeWidth={2.75} /> : null}
                </span>
              </button>
            );
          })}
          <InfiniteScrollSentinel
            hasMore={branchScroll.hasMore}
            remainingCount={branchScroll.remainingCount}
            sentinelRef={branchScroll.sentinelRef}
            onLoadMore={branchScroll.loadMore}
            itemLabel="branches"
          />
        </div>

        <div className="pt-1">
          <Link
            to="/map"
            onClick={() => onOpenChange(false)}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-full border text-[0.875rem] font-semibold transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent-primary)'
            }}
          >
            <MapPin className="h-4 w-4" aria-hidden="true" />
            <span>Explore All {locations.length} Branches on Map</span>
          </Link>
        </div>
      </div>
    </ModalDialog>
  );
}
