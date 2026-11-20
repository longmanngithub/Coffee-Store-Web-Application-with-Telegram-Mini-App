import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Coffee,
  PackageCheck,
  XCircle
} from 'lucide-react';
import type { OrderStatus } from '@coffee/shared';

type BadgeTone = 'ready' | 'preparing' | 'danger' | 'neutral';

function toneStyle(tone: BadgeTone): React.CSSProperties {
  switch (tone) {
    case 'ready':
      return {
        color: 'var(--signal-ready)',
        backgroundColor: 'var(--signal-ready-bg)'
      };
    case 'preparing':
      return {
        color: 'var(--signal-preparing)',
        backgroundColor: 'var(--signal-preparing-bg)'
      };
    case 'danger':
      return {
        color: 'var(--signal-danger)',
        backgroundColor: 'var(--signal-danger-bg)'
      };
    default:
      return {
        color: 'var(--text-secondary)',
        backgroundColor: 'var(--bg-subtle)'
      };
  }
}

export function StoreOpenBadge({ isOpen }: { isOpen: boolean }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.8125rem] font-medium"
      style={toneStyle(isOpen ? 'ready' : 'danger')}
    >
      {isOpen ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{isOpen ? 'Open for Pickup' : 'Closed'}</span>
    </span>
  );
}

export function SoldOutBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium"
      style={toneStyle('danger')}
    >
      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Sold Out</span>
    </span>
  );
}

const ORDER_STATUS_CONFIG: Record<
  OrderStatus,
  { label: string; tone: BadgeTone; Icon: typeof Clock }
> = {
  pending_payment: { label: 'Awaiting Payment', tone: 'preparing', Icon: Clock },
  paid: { label: 'Confirmed', tone: 'ready', Icon: CheckCircle2 },
  preparing: { label: 'Preparing', tone: 'preparing', Icon: Coffee },
  ready_for_pickup: { label: 'Ready for Pickup', tone: 'ready', Icon: PackageCheck },
  completed: { label: 'Completed', tone: 'neutral', Icon: CheckCircle2 },
  canceled: { label: 'Canceled', tone: 'danger', Icon: XCircle }
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const cfg = ORDER_STATUS_CONFIG[status];
  const Icon = cfg.Icon;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.8125rem] font-semibold"
      style={toneStyle(cfg.tone)}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
}
