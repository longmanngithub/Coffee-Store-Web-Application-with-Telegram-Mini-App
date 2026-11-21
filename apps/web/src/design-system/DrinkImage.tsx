import { useEffect, useState } from 'react';

export function DrinkImage({
  src,
  alt,
  className = ''
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl ${className}`}
        style={{ backgroundColor: 'var(--bg-product-tile)' }}
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          onError={() => setFailed(true)}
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
      <svg
        viewBox="0 0 48 48"
        className="h-10 w-10 fill-none stroke-current opacity-70"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M13 20h18v8a9 9 0 0 1-18 0v-8Z" />
        <path d="M31 21h3.5a3.5 3.5 0 0 1 0 7H31" />
        <path d="M11 37h22" strokeLinecap="round" />
        <path
          d="M19 12c0 2 1.8 2.5 1.8 4.2M25 11.5c0 2 1.8 2.5 1.8 4.2"
          strokeLinecap="round"
        />
      </svg>
      <span className="mt-2 px-3 text-center text-[0.75rem] font-medium opacity-75">
        {alt}
      </span>
    </div>
  );
}
