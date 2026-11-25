import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function StaffPageHeader({
  title,
  subtitle,
  actions
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <h1
          className="font-display text-[1.5rem] font-bold tracking-tight sm:text-[1.625rem]"
          style={{ color: 'var(--text-primary)' }}
        >
          {title}
        </h1>
        {subtitle ? (
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}

export interface StaffSubTabItem<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  badge?: string | number;
}

export function StaffSubTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  ariaLabel
}: {
  tabs: Array<StaffSubTabItem<T>>;
  activeTab: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="no-scrollbar flex items-center gap-1.5 overflow-x-auto rounded-full border p-1.5"
      style={{
        backgroundColor: 'var(--bg-subtle)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-full px-4 py-1.5 text-[0.8125rem] font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer"
            style={{
              backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
              color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              boxShadow: active ? 'var(--shadow-card)' : 'none'
            }}
          >
            {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            <span className="whitespace-nowrap">{tab.label}</span>
            {tab.badge !== undefined ? (
              <span
                className="tabular-nums rounded-full px-1.5 py-0.5 text-[0.6875rem] font-bold"
                style={{
                  backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                }}
              >
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function StaffMetricCard({
  label,
  value,
  hint,
  accentColor
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accentColor?: string;
}) {
  return (
    <div className="surface-card rounded-2xl p-4">
      <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </div>
      <div
        className="mt-1 tabular-nums text-[1.375rem] font-extrabold tracking-tight"
        style={{ color: accentColor ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
      {hint ? (
        <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
          {hint}
        </div>
      ) : null}
    </div>
  );
}
