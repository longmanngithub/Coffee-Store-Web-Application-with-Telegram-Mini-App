import { Check, Clock, MapPin } from 'lucide-react';
import { Link } from 'react-router';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { usePickupLocation } from './PickupLocationContext.js';

export function PickupLocationPickerModal({
  open,
  onOpenChange
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locations, selectedLocation, selectLocation } = usePickupLocation();

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Choose Phnom Penh Pickup Branch"
      description="Select the Kampot Coffee bar counter where you want to collect your order."
    >
      <div className="space-y-2.5">
        {locations.map((loc) => {
          const active = selectedLocation?.id === loc.id;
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

        <div className="pt-2">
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
            <span>Explore All 5 Branches on Map</span>
          </Link>
        </div>
      </div>
    </ModalDialog>
  );
}
