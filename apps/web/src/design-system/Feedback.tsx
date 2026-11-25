import { AlertCircle } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({
  title,
  message,
  action,
  icon
}: {
  title: string;
  message: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div
      className="mx-auto flex min-h-[clamp(280px,56vh,640px)] w-full max-w-md flex-col items-center justify-center px-4 py-12 text-center"
      role="status"
    >
      {icon ? (
        <div
          className="mb-3.5 inline-flex h-12 w-12 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-secondary)'
          }}
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}
      <h2 className="font-display text-[1.1875rem] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
        {title}
      </h2>
      <p className="mt-1.5 max-w-sm text-[0.9375rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
        {message}
      </p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorBanner({
  title = 'Unable to complete action',
  message,
  action
}: {
  title?: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div
      role="alert"
      className="rounded-2xl border p-4"
      style={{
        backgroundColor: 'var(--signal-danger-bg)',
        borderColor: 'var(--signal-danger)'
      }}
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: 'var(--signal-danger)' }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <div className="text-[0.9375rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
            {title}
          </div>
          <p className="mt-0.5 text-[0.875rem]" style={{ color: 'var(--text-primary)' }}>
            {message}
          </p>
          {action ? <div className="mt-3">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}

export function SectionCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="surface-card rounded-3xl p-5 space-y-4">
      <h2 className="text-[1.0625rem] font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}
