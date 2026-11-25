import { createContext, useContext, type HTMLAttributes, type ReactNode } from 'react';

interface SkeletonContextValue {
  loading: boolean;
}

const SkeletonContext = createContext<SkeletonContextValue>({ loading: false });

export function useSkeletonLoading(): boolean {
  return useContext(SkeletonContext).loading;
}

/**
 * Provides reactive skeleton loading state down a subtree so real view components
 * render their own shape automatically while loading — avoiding duplicated layout trees.
 */
export function SkeletonScope({
  loading,
  label = 'Loading content',
  children,
  className = ''
}: {
  loading: boolean;
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <SkeletonContext.Provider value={{ loading }}>
      <div
        role={loading ? 'status' : undefined}
        aria-busy={loading || undefined}
        aria-label={loading ? label : undefined}
        className={className}
      >
        {children}
      </div>
    </SkeletonContext.Provider>
  );
}

/**
 * Renders shimmering placeholder lines that match the typography geometry while parent
 * `<SkeletonScope loading>` is active, and renders actual text seamlessly once loaded.
 */
export function SkeletonText({
  children,
  widthClass = 'w-32',
  heightClass = 'h-4',
  lines = 1,
  className = ''
}: {
  children?: ReactNode;
  widthClass?: string;
  heightClass?: string;
  lines?: number;
  className?: string;
}) {
  const loading = useSkeletonLoading();
  if (!loading) {
    return <>{children}</>;
  }

  if (lines <= 1) {
    return (
      <span
        aria-hidden="true"
        className={`skeleton-shimmer inline-block rounded-md align-middle ${heightClass} ${widthClass} ${className}`.trim()}
      />
    );
  }

  return (
    <span aria-hidden="true" className={`flex flex-col gap-1.5 ${className}`.trim()}>
      {Array.from({ length: lines }).map((_, idx) => (
        <span
          key={idx}
          className={`skeleton-shimmer block rounded-md ${heightClass} ${
            idx === lines - 1 ? 'w-3/4' : 'w-full'
          }`}
        />
      ))}
    </span>
  );
}

/**
 * Renders a structural card/metric/media placeholder inside `<SkeletonScope loading>`,
 * inheriting exact className and layout dimensions from the real slot.
 */
export function SkeletonBlock({
  children,
  skeletonClassName = 'h-10 w-full rounded-2xl',
  className = '',
  style
}: {
  children?: ReactNode;
  skeletonClassName?: string;
  className?: string;
  style?: HTMLAttributes<HTMLDivElement>['style'];
}) {
  const loading = useSkeletonLoading();
  if (!loading) {
    return <>{children}</>;
  }
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer ${skeletonClassName} ${className}`.trim()}
      style={style}
    />
  );
}

export function SkeletonMedia({
  children,
  className = 'aspect-square w-full rounded-2xl'
}: {
  children?: ReactNode;
  className?: string;
}) {
  const loading = useSkeletonLoading();
  if (!loading) {
    return <>{children}</>;
  }
  return <div aria-hidden="true" className={`skeleton-shimmer ${className}`.trim()} />;
}

/**
 * Renders repeatable reactive skeleton placeholders whenever a list query is in initial load,
 * matching the parent view's grid/stack container className directly.
 */
export function ReactiveCollection<T>({
  loading,
  items,
  placeholderCount = 6,
  renderItem,
  renderPlaceholder,
  containerClassName = 'space-y-3',
  label = 'Loading items'
}: {
  loading: boolean;
  items: ReadonlyArray<T>;
  placeholderCount?: number;
  renderItem: (item: T, index: number) => ReactNode;
  renderPlaceholder: (index: number) => ReactNode;
  containerClassName?: string;
  label?: string;
}) {
  return (
    <SkeletonScope loading={loading} label={label} className={containerClassName}>
      {loading
        ? Array.from({ length: placeholderCount }).map((_, idx) => renderPlaceholder(idx))
        : items.map((item, idx) => renderItem(item, idx))}
    </SkeletonScope>
  );
}
