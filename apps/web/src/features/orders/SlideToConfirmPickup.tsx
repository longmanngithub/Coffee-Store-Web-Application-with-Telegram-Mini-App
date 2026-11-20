import { Check, ChevronsRight, Loader2 } from 'lucide-react';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

const THUMB_SIZE = 48;
const TRACK_PADDING = 4;
const CONFIRM_THRESHOLD = 0.8;

export function SlideToConfirmPickup({
  orderNumber,
  loading = false,
  compact = false,
  onConfirm
}: {
  orderNumber: string;
  loading?: boolean;
  compact?: boolean;
  onConfirm: () => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const maxTravelRef = useRef(0);
  const dragPxRef = useRef(0);

  const [dragPx, setDragPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const locked = loading || confirmed;

  function getMaxTravel(): number {
    const width = trackRef.current?.clientWidth ?? 0;
    return Math.max(0, width - THUMB_SIZE - TRACK_PADDING * 2);
  }

  function updateDrag(nextPx: number) {
    dragPxRef.current = nextPx;
    setDragPx(nextPx);
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (locked) return;
    const maxTravel = getMaxTravel();
    if (maxTravel <= 0) return;

    draggingRef.current = true;
    startXRef.current = e.clientX - dragPxRef.current;
    maxTravelRef.current = maxTravel;
    setIsDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!draggingRef.current || locked) return;
    const next = Math.max(0, Math.min(maxTravelRef.current, e.clientX - startXRef.current));
    updateDrag(next);
  }

  function finishDrag(cancelled = false) {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);

    const maxTravel = maxTravelRef.current || getMaxTravel();
    const progress = maxTravel > 0 ? dragPxRef.current / maxTravel : 0;

    if (!cancelled && progress >= CONFIRM_THRESHOLD) {
      updateDrag(maxTravel);
      setConfirmed(true);
      onConfirm();
    } else {
      updateDrag(0);
    }
  }

  const maxTravel = maxTravelRef.current || getMaxTravel();
  const progress = maxTravel > 0 ? Math.min(1, dragPx / maxTravel) : 0;

  const trackNode = (
    <div
      ref={trackRef}
      className="relative h-14 w-full select-none overflow-hidden rounded-full border"
      style={{
        backgroundColor: 'var(--bg-subtle)',
        borderColor: 'var(--border-subtle)',
        touchAction: 'pan-y'
      }}
    >
      {/* Left-to-right progressive fill */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-y-0 left-0 rounded-full ${
          isDragging ? '' : 'transition-[width] duration-200 ease-out'
        }`}
        style={{
          width: locked ? '100%' : `${dragPx + THUMB_SIZE + TRACK_PADDING * 2}px`,
          backgroundColor: 'var(--accent-primary)',
          opacity: locked ? 0.2 : 0.12 + progress * 0.18
        }}
      />

      {/* Centered prompt label */}
      <div
        className="pointer-events-none absolute inset-0 flex items-center justify-center px-16 text-center text-[0.875rem] font-semibold transition-opacity duration-150"
        style={{
          color: locked ? 'var(--accent-primary)' : 'var(--text-primary)',
          opacity: locked ? 1 : Math.max(0.15, 1 - progress * 1.25)
        }}
      >
        {loading
          ? 'Confirming pickup…'
          : confirmed
            ? 'Pickup confirmed'
            : 'Slide to confirm pickup'}
      </div>

      {/* Left-pinned draggable thumb sliding left -> right */}
      <button
        type="button"
        role="slider"
        aria-label={`Slide to confirm pickup for order #${orderNumber}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={locked ? 100 : Math.round(progress * 100)}
        disabled={locked}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => finishDrag(false)}
        onPointerCancel={() => finishDrag(true)}
        onKeyDown={(e) => {
          if (locked) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const max = getMaxTravel();
            updateDrag(max);
            setConfirmed(true);
            onConfirm();
          }
        }}
        className={`absolute left-1 top-1 z-10 flex h-12 w-12 items-center justify-center rounded-full shadow-md cursor-grab active:cursor-grabbing ${
          isDragging ? '' : 'transition-transform duration-200 ease-out'
        }`}
        style={{
          backgroundColor: 'var(--accent-primary)',
          color: 'var(--on-accent)',
          transform: `translate3d(${dragPx}px, 0, 0)`
        }}
      >
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        ) : confirmed ? (
          <Check className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
        ) : (
          <ChevronsRight className="h-5 w-5" strokeWidth={2.25} aria-hidden="true" />
        )}
      </button>
    </div>
  );

  if (compact) {
    return trackNode;
  }

  return (
    <div className="surface-card rounded-[20px] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[0.9375rem] font-bold" style={{ color: 'var(--text-primary)' }}>
            Ready at the counter
          </div>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Slide once you have collected your order.
          </p>
        </div>
        <span
          className="font-mono-ticket shrink-0 rounded-full px-2.5 py-1 text-[0.75rem] font-bold"
          style={{
            backgroundColor: 'var(--accent-tint)',
            color: 'var(--accent-primary)'
          }}
        >
          #{orderNumber}
        </span>
      </div>
      {trackNode}
    </div>
  );
}
