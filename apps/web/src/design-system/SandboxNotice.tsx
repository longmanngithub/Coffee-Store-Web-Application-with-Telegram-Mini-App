import { ChevronDown, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

export function SandboxNotice() {
  const [showCards, setShowCards] = useState(false);

  return (
    <div
      className="rounded-2xl border p-3.5 text-[0.875rem]"
      style={{
        backgroundColor: 'var(--signal-preparing-bg)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: 'var(--signal-preparing)' }}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <div className="font-semibold" style={{ color: 'var(--signal-preparing)' }}>
            Simulated Payment — Stripe Sandbox Only
          </div>
          <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
            No real money is charged. Use Stripe Sandbox test cards only.
          </p>
          <button
            type="button"
            onClick={() => setShowCards((v) => !v)}
            className="mt-2 inline-flex min-h-[36px] items-center gap-1 text-[0.8125rem] font-semibold underline-offset-2 hover:underline cursor-pointer"
            style={{ color: 'var(--accent-primary)' }}
            aria-expanded={showCards}
          >
            <span>{showCards ? 'Hide test card numbers' : 'Show Stripe Sandbox test cards'}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${showCards ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showCards ? (
            <div
              className="mt-2 space-y-1.5 rounded-xl border p-2.5 text-[0.8125rem]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              <div>
                <span className="font-semibold">Success:</span>{' '}
                <code className="font-mono-ticket">4242 4242 4242 4242</code> · any future date · any 3 digits
              </div>
              <div>
                <span className="font-semibold">Declined (retry test):</span>{' '}
                <code className="font-mono-ticket">4000 0000 0000 0002</code> · any future date · any 3 digits
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
