import { Minus, Plus } from 'lucide-react';

export function QuantityStepper({
  value,
  min = 1,
  max = 20,
  onChange,
  disabled = false,
  label = 'Quantity'
}: {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div
      className="inline-flex items-center rounded-full border"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)'
      }}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`Decrease ${label.toLowerCase()}`}
        className="flex h-10 w-10 items-center justify-center rounded-l-full transition-transform duration-150 active:scale-90 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <span
        key={value}
        className="animate-pop tabular-nums min-w-[2rem] text-center text-[0.9375rem] font-semibold"
        aria-live="polite"
      >
        {value}
      </span>
      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`Increase ${label.toLowerCase()}`}
        className="flex h-10 w-10 items-center justify-center rounded-r-full transition-transform duration-150 active:scale-90 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
