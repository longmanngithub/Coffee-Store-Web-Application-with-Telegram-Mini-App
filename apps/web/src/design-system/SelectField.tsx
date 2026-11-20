import { ChevronDown } from 'lucide-react';
import type { SelectHTMLAttributes } from 'react';

export function SelectField({
  className = '',
  style,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative w-full">
      <select
        className={`h-[42px] w-full appearance-none rounded-xl border pl-3.5 pr-9 text-[0.9375rem] font-normal transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
        style={{
          WebkitAppearance: 'none',
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
          ...style
        }}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2"
        style={{ color: 'var(--text-secondary)' }}
        aria-hidden="true"
      />
    </div>
  );
}
