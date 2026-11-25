import { useEffect, useState } from 'react';
import type { OrderStatus } from '@coffee/shared';

const RING_CONFIG: Record<
  OrderStatus,
  { progress: number; stroke: string; trackTint: string }
> = {
  pending_payment: {
    progress: 0.22,
    stroke: '#F5B731',
    trackTint: 'var(--bg-subtle)'
  },
  paid: {
    progress: 0.32,
    stroke: 'var(--accent-primary)',
    trackTint: 'var(--bg-subtle)'
  },
  preparing: {
    progress: 0.64,
    stroke: '#F5B731',
    trackTint: 'var(--bg-subtle)'
  },
  ready_for_pickup: {
    progress: 0.88,
    stroke: 'var(--accent-primary)',
    trackTint: 'var(--bg-subtle)'
  },
  completed: {
    progress: 1,
    stroke: 'var(--accent-primary)',
    trackTint: 'var(--bg-subtle)'
  },
  canceled: {
    progress: 1,
    stroke: 'var(--signal-danger)',
    trackTint: 'var(--signal-danger-bg)'
  }
};

function getDeliveryRingConfig(
  orderStatus: OrderStatus,
  deliveryStatus?: string | null
): { progress: number; stroke: string; trackTint: string; isLive: boolean } {
  if (orderStatus === 'pending_payment' || orderStatus === 'canceled') {
    const cfg = RING_CONFIG[orderStatus];
    return { ...cfg, isLive: false };
  }

  switch (deliveryStatus) {
    case 'delivered':
      return {
        progress: 1,
        stroke: 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: false
      };
    case 'arrived':
      return {
        progress: 0.94,
        stroke: 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: true
      };
    case 'en_route':
      return {
        progress: 0.82,
        stroke: 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: true
      };
    case 'collected':
      return {
        progress: 0.66,
        stroke: 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: true
      };
    case 'assigned':
      return {
        progress: 0.5,
        stroke: 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: true
      };
    case 'failed_attempt':
    case 'redelivery_scheduled':
    case 'returning_to_branch':
    case 'returned_to_branch':
      return {
        progress: 0.72,
        stroke: '#F5B731',
        trackTint: 'var(--bg-subtle)',
        isLive: false
      };
    case 'pending_dispatch':
    default: {
      const isPreparing = orderStatus === 'preparing';
      return {
        progress: isPreparing ? 0.38 : 0.25,
        stroke: isPreparing ? '#F5B731' : 'var(--accent-primary)',
        trackTint: 'var(--bg-subtle)',
        isLive: true
      };
    }
  }
}

export function OrderStatusRing({
  status,
  isDelivery = false,
  deliveryStatus = null
}: {
  status: OrderStatus;
  isDelivery?: boolean;
  deliveryStatus?: string | null;
}) {
  const cfg = isDelivery
    ? getDeliveryRingConfig(status, deliveryStatus)
    : {
        ...RING_CONFIG[status],
        isLive: status === 'paid' || status === 'preparing' || status === 'ready_for_pickup'
      };
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const size = 84;
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference * (1 - cfg.progress);
  const dashOffset = mounted ? targetOffset : circumference;
  const glyphKey = isDelivery ? `${status}:${deliveryStatus ?? 'pending_dispatch'}` : status;

  return (
    <div
      className="relative flex h-[84px] w-[84px] shrink-0 items-center justify-center sm:h-[90px] sm:w-[90px]"
      aria-hidden="true"
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-full w-full -rotate-90"
        fill="none"
      >
        {/* Background track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={cfg.trackTint}
          strokeWidth={strokeWidth}
        />
        {/* Active progress arc — sweeps smoothly in on mount & status changes */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={cfg.stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={`transition-[stroke-dashoffset,stroke] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            cfg.isLive ? 'animate-gentle-pulse origin-center' : ''
          }`}
        />
      </svg>

      {/* Center Status Artwork */}
      <div key={glyphKey} className="animate-pop absolute inset-0 flex items-center justify-center">
        <CenterGlyph status={status} isDelivery={isDelivery} deliveryStatus={deliveryStatus} />
      </div>
    </div>
  );
}

function CenterGlyph({
  status,
  isDelivery = false,
  deliveryStatus = null
}: {
  status: OrderStatus;
  isDelivery?: boolean;
  deliveryStatus?: string | null;
}) {
  if (status === 'canceled') {
    return (
      <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none">
        <path
          d="M12 12L24 24M24 12L12 24"
          stroke="var(--signal-danger)"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === 'pending_payment') {
    return (
      <svg viewBox="0 0 36 36" className="fp-float-soft h-8 w-8" fill="none">
        <rect
          x="6"
          y="10"
          width="24"
          height="16"
          rx="3.5"
          fill="var(--bg-surface)"
          stroke="#D97706"
          strokeWidth="2.2"
        />
        <path d="M6 15.5H30" stroke="#D97706" strokeWidth="2.2" />
        <rect x="10" y="20" width="7" height="2.5" rx="1.25" fill="#F5B731" />
      </svg>
    );
  }

  if (isDelivery && deliveryStatus === 'delivered') {
    return (
      <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none">
        <path
          d="M10.5 18.5L15.5 23.5L25.5 13"
          stroke="var(--accent-primary)"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="fp-check-draw"
        />
      </svg>
    );
  }

  if (
    isDelivery &&
    deliveryStatus &&
    ['assigned', 'collected', 'en_route', 'arrived'].includes(deliveryStatus)
  ) {
    return (
      <svg viewBox="0 0 36 36" className="fp-float-soft h-9 w-9" fill="none">
        <circle
          cx="11.5"
          cy="24.5"
          r="3.8"
          fill="var(--accent-tint)"
          stroke="var(--accent-primary)"
          strokeWidth="2.1"
        />
        <circle
          cx="25"
          cy="24.5"
          r="3.8"
          fill="var(--accent-tint)"
          stroke="var(--accent-primary)"
          strokeWidth="2.1"
        />
        <path
          d="M11.5 24.5L16.5 14H22.2L25 24.5M14.5 18.5H23"
          stroke="var(--accent-primary)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M21 11.5H24.5"
          stroke="var(--accent-primary)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === 'ready_for_pickup') {
    return (
      <svg viewBox="0 0 36 36" className="fp-float-soft h-9 w-9" fill="none">
        <path
          d="M10 14.5H26L24.5 28C24.3 29.2 23.3 30 22 30H14C12.7 30 11.7 29.2 11.5 28L10 14.5Z"
          fill="var(--accent-tint)"
          stroke="var(--accent-primary)"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path
          d="M14 14.5V11.5C14 9.3 15.8 7.5 18 7.5C20.2 7.5 22 9.3 22 11.5V14.5"
          stroke="var(--accent-primary)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M14.8 22.3L17.1 24.5L21.5 19.8"
          stroke="var(--accent-primary)"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="fp-check-draw"
        />
      </svg>
    );
  }

  if (status === 'completed') {
    return (
      <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none">
        <path
          d="M10.5 18.5L15.5 23.5L25.5 13"
          stroke="var(--accent-primary)"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="fp-check-draw"
        />
      </svg>
    );
  }

  // 'paid' or 'preparing' — warm steaming coffee cup
  const isPreparing = status === 'preparing';

  return (
    <svg viewBox="0 0 36 36" className="fp-float-soft h-9 w-9" fill="none">
      <path
        d="M13.5 11.5C13.5 9.8 14.7 9.2 14.7 7.5"
        stroke={isPreparing ? '#D97706' : 'var(--accent-primary)'}
        strokeWidth="2"
        strokeLinecap="round"
        className="fp-steam-1"
      />
      <path
        d="M18 10.8C18 9 19.2 8.4 19.2 6.5"
        stroke={isPreparing ? '#D97706' : 'var(--accent-primary)'}
        strokeWidth="2"
        strokeLinecap="round"
        className="fp-steam-2"
      />
      <path
        d="M22.5 11.5C22.5 9.8 23.7 9.2 23.7 7.5"
        stroke={isPreparing ? '#D97706' : 'var(--accent-primary)'}
        strokeWidth="2"
        strokeLinecap="round"
        className="fp-steam-3"
      />
      <path
        d="M9.5 15H24.5V22.5C24.5 26.6 21.1 30 17 30C12.9 30 9.5 26.6 9.5 22.5V15Z"
        fill={isPreparing ? '#FFF3D6' : 'var(--accent-tint)'}
        stroke={isPreparing ? '#D97706' : 'var(--accent-primary)'}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <path
        d="M24.5 17H26.7C28.4 17 29.7 18.3 29.7 20C29.7 21.7 28.4 23 26.7 23H24.5"
        stroke={isPreparing ? '#D97706' : 'var(--accent-primary)'}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M12 20.5H22"
        stroke={isPreparing ? '#F5B731' : 'var(--accent-primary)'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity="0.6"
      />
    </svg>
  );
}
