import { useState } from 'react';
import { usePlatform } from '../platform/context.js';

export function BrandMark({
  storeName = 'Kampot Coffee',
  compact = false,
  labelClassName = ''
}: {
  storeName?: string;
  compact?: boolean;
  labelClassName?: string;
}) {
  const { colorScheme } = usePlatform();
  const [imgFailed, setImgFailed] = useState(false);

  const logoSrc =
    colorScheme === 'dark' ? '/assets/brand/logo-dark.svg' : '/assets/brand/logo-light.svg';

  return (
    <span className="inline-flex items-center gap-2 select-none">
      {!imgFailed ? (
        <img
          src={logoSrc}
          alt=""
          aria-hidden="true"
          className={compact ? 'h-7 w-7 shrink-0 object-contain' : 'h-8 w-8 shrink-0 object-contain'}
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border"
          style={{
            backgroundColor: 'var(--accent-tint)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-primary)'
          }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="1.8">
            <path d="M5 10h11a0 0 0 0 1 0 0v3.5A5.5 5.5 0 0 1 10.5 19h0A5.5 5.5 0 0 1 5 13.5V10z" />
            <path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16" />
            <path d="M8.5 5.5c0 1.2 1 1.7 1 2.8M12 5.5c0 1.2 1 1.7 1 2.8" strokeLinecap="round" />
          </svg>
        </span>
      )}
      <span
        className={`font-display font-bold tracking-tight ${labelClassName}`.trim()}
        style={{
          fontSize: compact ? '1.0625rem' : '1.25rem',
          color: 'var(--text-primary)'
        }}
      >
        {storeName}
      </span>
    </span>
  );
}
