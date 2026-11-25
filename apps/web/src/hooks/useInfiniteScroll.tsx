import { useCallback, useEffect, useMemo, useState } from 'react';

export interface UseInfiniteScrollOptions {
  initialCount?: number;
  step?: number;
  resetKey?: string;
  rootMargin?: string;
  scrollRootRef?: React.RefObject<HTMLElement | null>;
}

export function useInfiniteScroll<T>(
  items: readonly T[],
  options: UseInfiniteScrollOptions = {}
) {
  const {
    initialCount = 24,
    step = 24,
    resetKey = '',
    rootMargin = '280px 0px',
    scrollRootRef
  } = options;

  const [visibleCount, setVisibleCount] = useState(initialCount);
  const [sentinelNode, setSentinelNode] = useState<HTMLDivElement | null>(null);

  const sentinelRef = useCallback((node: HTMLDivElement | null) => {
    setSentinelNode(node);
  }, []);

  useEffect(() => {
    setVisibleCount(initialCount);
  }, [resetKey, initialCount]);

  const hasMore = visibleCount < items.length;
  const remainingCount = Math.max(0, items.length - visibleCount);

  const loadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(items.length, prev + step));
  }, [items.length, step]);

  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === 'undefined' || !sentinelNode) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(items.length, prev + step));
        }
      },
      {
        root: scrollRootRef?.current ?? null,
        rootMargin
      }
    );

    observer.observe(sentinelNode);
    return () => observer.disconnect();
  }, [hasMore, items.length, step, rootMargin, scrollRootRef, visibleCount, sentinelNode]);

  const visibleItems = useMemo(
    () => items.slice(0, visibleCount),
    [items, visibleCount]
  );

  return {
    visibleItems,
    hasMore,
    remainingCount,
    sentinelRef,
    loadMore
  };
}

export function InfiniteScrollSentinel({
  hasMore,
  remainingCount,
  sentinelRef,
  onLoadMore,
  itemLabel = 'items'
}: {
  hasMore: boolean;
  remainingCount: number;
  sentinelRef: React.Ref<HTMLDivElement>;
  onLoadMore: () => void;
  itemLabel?: string;
}) {
  if (!hasMore) {
    return null;
  }

  return (
    <div ref={sentinelRef} className="flex flex-col items-center justify-center py-4">
      <button
        type="button"
        onClick={onLoadMore}
        className="inline-flex min-h-[38px] items-center gap-2 rounded-full border px-4 py-1.5 text-[0.8125rem] font-semibold transition-all duration-150 hover:opacity-90 active:scale-95 cursor-pointer"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)'
        }}
      >
        <span>
          Load more ({remainingCount} {remainingCount === 1 ? itemLabel.replace(/s$/, '') : itemLabel} left)
        </span>
      </button>
    </div>
  );
}
