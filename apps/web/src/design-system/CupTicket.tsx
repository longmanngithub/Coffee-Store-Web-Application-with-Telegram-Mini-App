import { formatUsdCents } from '@coffee/shared';

export interface CupTicketLine {
  id: string;
  name: string;
  quantity: number;
  unitTotalCents: number;
  lineTotalCents?: number;
  bundleNameSnapshot?: string | null;
  bundleSlotNameSnapshot?: string | null;
  modifiers: string[];
  specialInstructions?: string | null;
}

export function CupTicket({
  orderNumber,
  subtitle,
  lines,
  totalCents,
  compact = false
}: {
  orderNumber?: string;
  subtitle?: string;
  lines: CupTicketLine[];
  totalCents?: number;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border ${compact ? 'p-3.5' : 'p-4'}`}
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      {(orderNumber || subtitle || totalCents !== undefined) && (
        <div
          className="mb-3 flex items-center justify-between gap-3 border-b pb-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            {orderNumber ? (
              <div className="font-mono-ticket text-[1.125rem] font-semibold tracking-tight">
                {orderNumber}
              </div>
            ) : null}
            {subtitle ? (
              <div className="text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </div>
            ) : null}
          </div>
          {totalCents !== undefined ? (
            <div className="tabular-nums text-[1rem] font-semibold">
              {formatUsdCents(totalCents)}
            </div>
          ) : null}
        </div>
      )}

      <div className="space-y-2.5">
        {lines.map((line) => (
          <div key={line.id} className="space-y-1">
            {line.bundleNameSnapshot ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="inline-flex items-center rounded-md px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {line.bundleNameSnapshot}
                  {line.bundleSlotNameSnapshot ? ` · ${line.bundleSlotNameSnapshot}` : ''}
                </span>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-[0.9375rem] font-semibold">
                <span className="tabular-nums">{line.quantity}×</span> {line.name}
              </div>
              {line.lineTotalCents !== undefined ? (
                <div
                  className="tabular-nums text-[0.875rem] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {formatUsdCents(line.lineTotalCents)}
                </div>
              ) : null}
            </div>

            {line.modifiers.length > 0 ? (
              <p
                className="text-[0.8125rem] leading-snug"
                style={{ color: 'var(--text-secondary)' }}
              >
                {line.modifiers.join(' · ')}
              </p>
            ) : null}

            {line.specialInstructions ? (
              <p
                className="rounded-lg px-2.5 py-1 text-[0.8125rem] font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                Note: {line.specialInstructions}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
