import {
  Coffee,
  CupSoda,
  Croissant,
  Layers,
  MapPin,
  Package,
  Sparkles,
  Store,
  User,
  UtensilsCrossed,
  type LucideIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';

export function getNameFirstLetter(name: string | null | undefined, fallback = '?'): string {
  const cleaned = (name ?? '').trim();
  if (!cleaned) return fallback;
  return Array.from(cleaned)[0]!.toUpperCase();
}

function resolveAvatarTone(seed: string): { bg: string; fg: string } {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const palette = [
    { bg: 'color-mix(in srgb, var(--accent-primary) 16%, transparent)', fg: 'var(--accent-primary)' },
    { bg: 'color-mix(in srgb, #2563eb 15%, transparent)', fg: '#3b82f6' },
    { bg: 'color-mix(in srgb, #9333ea 15%, transparent)', fg: '#a855f7' },
    { bg: 'color-mix(in srgb, #d97706 16%, transparent)', fg: '#f59e0b' },
    { bg: 'color-mix(in srgb, #0d9488 16%, transparent)', fg: '#14b8a6' }
  ];
  return palette[hash % palette.length]!;
}

const AVATAR_SIZE_CLASS = {
  xs: 'h-7 w-7 text-[0.75rem]',
  sm: 'h-9 w-9 text-[0.875rem]',
  md: 'h-11 w-11 text-[1rem]',
  lg: 'h-14 w-14 text-[1.25rem]'
} as const;

export function UserAvatar({
  name,
  src,
  fallbackSrc,
  size = 'md',
  color,
  className = ''
}: {
  name: string;
  src?: string | null;
  fallbackSrc?: string | null;
  size?: keyof typeof AVATAR_SIZE_CLASS;
  color?: string | null;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    setUsingFallback(false);
  }, [src, fallbackSrc]);

  const firstLetter = getNameFirstLetter(name, 'U');
  const tone = resolveAvatarTone(name || 'User');
  const sizeClass = AVATAR_SIZE_CLASS[size];
  const activeSrc = usingFallback ? fallbackSrc : src;

  if (activeSrc && !imgFailed) {
    return (
      <img
        src={activeSrc}
        alt={name}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          if (!usingFallback && fallbackSrc && fallbackSrc !== src) {
            setUsingFallback(true);
          } else {
            setImgFailed(true);
          }
        }}
        className={`shrink-0 rounded-full object-cover ${sizeClass} ${className}`.trim()}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={name ? `${name} avatar` : 'User avatar'}
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-display font-bold ${sizeClass} ${className}`.trim()}
      style={{
        backgroundColor: color
          ? `color-mix(in srgb, ${color} 18%, transparent)`
          : tone.bg,
        color: color || tone.fg,
        border: color ? `1px solid color-mix(in srgb, ${color} 32%, transparent)` : undefined
      }}
    >
      {firstLetter}
    </span>
  );
}

export type PlaceholderEntityKind =
  | 'drink'
  | 'food'
  | 'combo'
  | 'banner'
  | 'branch'
  | 'ingredient'
  | 'store'
  | 'user'
  | 'generic';

const ENTITY_ICON_MAP: Record<PlaceholderEntityKind, LucideIcon> = {
  drink: Coffee,
  food: Croissant,
  combo: Layers,
  banner: Sparkles,
  branch: MapPin,
  ingredient: Package,
  store: Store,
  user: User,
  generic: CupSoda
};

export function inferEntityPlaceholderKind(hint?: string | null): PlaceholderEntityKind {
  const normalized = (hint ?? '').toLowerCase();
  if (normalized.includes('combo') || normalized.includes('bundle') || normalized.includes('duo')) {
    return 'combo';
  }
  if (
    normalized.includes('croissant') ||
    normalized.includes('pastry') ||
    normalized.includes('loaf') ||
    normalized.includes('food') ||
    normalized.includes('bakery') ||
    normalized.includes('breakfast') ||
    normalized.includes('danish') ||
    normalized.includes('toast') ||
    normalized.includes('sandwich')
  ) {
    return 'food';
  }
  if (normalized.includes('banner') || normalized.includes('promo')) return 'banner';
  if (normalized.includes('branch') || normalized.includes('location')) return 'branch';
  if (normalized.includes('ingredient') || normalized.includes('bean') || normalized.includes('milk')) {
    return 'ingredient';
  }
  if (normalized.includes('store') || normalized.includes('merchant')) return 'store';
  if (normalized.includes('meal') || normalized.includes('kitchen')) return 'food';
  if (normalized.includes('utensil')) return 'generic';
  return 'drink';
}

export function EntityPlaceholderIcon({
  kind,
  hint,
  iconSizeClass = 'h-6 w-6',
  containerClassName = '',
  label
}: {
  kind?: PlaceholderEntityKind;
  hint?: string | null;
  iconSizeClass?: string;
  containerClassName?: string;
  label?: string;
}) {
  const resolvedKind = kind ?? inferEntityPlaceholderKind(hint);
  const Icon =
    resolvedKind === 'food' && (hint ?? '').toLowerCase().includes('breakfast')
      ? UtensilsCrossed
      : ENTITY_ICON_MAP[resolvedKind];

  return (
    <div
      role="img"
      aria-label={label ?? `${resolvedKind} placeholder`}
      className={`flex h-full w-full items-center justify-center ${containerClassName}`.trim()}
      style={{
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-secondary)'
      }}
    >
      <Icon className={`${iconSizeClass} opacity-75`} strokeWidth={1.75} aria-hidden="true" />
    </div>
  );
}
