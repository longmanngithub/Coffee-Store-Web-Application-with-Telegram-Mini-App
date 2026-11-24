import { AlertTriangle, CheckCircle2, Clock, Info, XCircle } from 'lucide-react';
import { formatUsdCents } from '@coffee/shared';
import { ApiClientError } from '../../../lib/apiClient.js';

export type BadgeTone = 'ready' | 'preparing' | 'danger' | 'neutral' | 'accent';

export function OpsStatusBadge({
  tone = 'neutral',
  label
}: {
  tone?: BadgeTone;
  label: string;
}) {
  const palette =
    tone === 'ready'
      ? { bg: 'var(--signal-ready-bg)', fg: 'var(--signal-ready)', Icon: CheckCircle2 }
      : tone === 'preparing'
        ? { bg: 'var(--signal-preparing-bg)', fg: 'var(--signal-preparing)', Icon: Clock }
        : tone === 'danger'
          ? { bg: 'var(--signal-danger-bg)', fg: 'var(--signal-danger)', Icon: AlertTriangle }
          : tone === 'accent'
            ? { bg: 'var(--accent-tint)', fg: 'var(--accent-primary)', Icon: Info }
            : { bg: 'var(--bg-subtle)', fg: 'var(--text-secondary)', Icon: XCircle };

  const Icon = palette.Icon;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
      style={{ backgroundColor: palette.bg, color: palette.fg }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function formatOpsError(err: unknown): string {
  if (err instanceof ApiClientError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Request failed. Please try again.';
}

export function formatDurationMinutes(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatBranchIctTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Phnom_Penh',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(d);
}

export function getTodayIctDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

export function ictLocalInputToIso(dateTimeLocal: string): string {
  // Interprets YYYY-MM-DDTHH:mm as Kampot branch Asia/Phnom_Penh (+07:00)
  const normalized = dateTimeLocal.length === 16 ? `${dateTimeLocal}:00` : dateTimeLocal;
  return new Date(`${normalized}+07:00`).toISOString();
}

export function formatMoney(cents: number): string {
  return formatUsdCents(cents);
}
