import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function PageTransition({
  children,
  className = ''
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`animate-section-reveal ${className}`}>{children}</div>;
}

export function StaggerList({
  children,
  className = ''
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}

export function StaggerItem({
  children,
  index = 0,
  className = ''
}: {
  children: ReactNode;
  index?: number;
  className?: string;
}) {
  const cappedDelayMs = Math.min(index, 8) * 35;
  return (
    <div
      className={`animate-card-reveal ${className}`}
      style={{ animationDelay: `${cappedDelayMs}ms`, animationFillMode: 'both' }}
    >
      {children}
    </div>
  );
}

export function AnimatedCounter({
  value,
  format = (n) => n.toLocaleString(),
  durationMs = 420
}: {
  value: number;
  format?: (n: number) => string;
  durationMs?: number;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || durationMs <= 0) {
      setDisplay(value);
      return;
    }

    const start = display;
    const diff = value - start;
    if (Math.abs(diff) < 0.01) {
      setDisplay(value);
      return;
    }

    let rafId = 0;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startedAt;
      const t = Math.min(1, elapsed / durationMs);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(start + diff * eased));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplay(value);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  return <span className="tabular-nums">{format(display)}</span>;
}

export function AnimatedProgressBar({
  percent,
  color = 'var(--accent-primary)',
  trackColor = 'var(--bg-subtle)',
  heightClass = 'h-2'
}: {
  percent: number;
  color?: string;
  trackColor?: string;
  heightClass?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div
      className={`w-full overflow-hidden rounded-full ${heightClass}`}
      style={{ backgroundColor: trackColor }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function DrawerSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  widthClass = 'max-w-xl'
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const drawerContent = (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="fixed inset-0 bg-black/40 backdrop-blur-[2px] animate-backdrop-in cursor-pointer"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-10 flex h-full w-full ${widthClass} flex-col border-l shadow-2xl animate-drawer-in-right`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        <div
          className="flex items-start justify-between gap-4 border-b px-6 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <h2 className="font-display text-[1.125rem] font-semibold tracking-tight">{title}</h2>
            {subtitle ? (
              <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-[0.875rem] font-semibold transition-colors hover:opacity-80 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer ? (
          <div
            className="border-t px-6 py-4"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            {footer}
          </div>
        ) : null}
      </aside>
    </div>
  );

  if (typeof document === 'undefined') {
    return drawerContent;
  }

  return createPortal(drawerContent, document.body);
}
