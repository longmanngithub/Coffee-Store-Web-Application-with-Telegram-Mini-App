import { useEffect, useState } from 'react';
import { EntityPlaceholderIcon, type PlaceholderEntityKind } from './MediaPlaceholders.js';

export function DrinkImage({
  src,
  alt,
  className = '',
  compact = false,
  kind
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  compact?: boolean;
  kind?: PlaceholderEntityKind;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl ${className}`}
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span
          className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-black/5 dark:ring-white/5"
          aria-hidden="true"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center justify-center overflow-hidden rounded-xl border ${className}`}
      style={{
        backgroundColor: 'var(--bg-subtle)',
        borderColor: 'var(--border-subtle)',
        color: 'var(--text-secondary)'
      }}
      role="img"
      aria-label={alt}
    >
      <EntityPlaceholderIcon
        kind={kind}
        hint={alt}
        iconSizeClass={compact ? 'h-5 w-5' : 'h-9 w-9'}
        label={alt}
      />
      {!compact ? (
        <span className="pointer-events-none absolute bottom-2 left-2 right-2 truncate text-center text-[0.6875rem] font-medium opacity-75">
          {alt}
        </span>
      ) : null}
    </div>
  );
}
