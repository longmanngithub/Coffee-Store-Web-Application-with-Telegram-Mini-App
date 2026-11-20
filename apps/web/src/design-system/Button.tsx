import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
  children: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingLabel,
  disabled,
  className = '',
  type = 'button',
  children,
  style,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  const sizeClass =
    size === 'sm'
      ? 'min-h-[40px] sm:min-h-[36px] px-3.5 py-2 text-[0.875rem]'
      : 'min-h-[44px] px-5 py-2.5 text-[0.9375rem]';

  let variantStyle: React.CSSProperties = {};
  let variantClass = '';

  switch (variant) {
    case 'primary':
      variantStyle = {
        backgroundColor: 'var(--accent-primary)',
        color: 'var(--on-accent)'
      };
      variantClass = 'hover:opacity-95 active:scale-[0.97]';
      break;
    case 'secondary':
      variantStyle = {
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-subtle)'
      };
      variantClass = 'hover:opacity-90 active:scale-[0.97]';
      break;
    case 'ghost':
      variantStyle = {
        backgroundColor: 'transparent',
        color: 'var(--text-primary)'
      };
      variantClass = 'hover:bg-black/5 dark:hover:bg-white/5 active:scale-[0.98]';
      break;
    case 'destructive':
      variantStyle = {
        backgroundColor: 'var(--signal-danger-bg)',
        color: 'var(--signal-danger)',
        border: '1px solid var(--signal-danger)'
      };
      variantClass = 'hover:opacity-90 active:scale-[0.97]';
      break;
  }

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-[transform,opacity,background-color] duration-150 ease-out cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:shrink-0 ${sizeClass} ${variantClass} ${className}`}
      style={{ ...variantStyle, ...style }}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {loading && loadingLabel ? <span>{loadingLabel}</span> : children}
    </button>
  );
}
