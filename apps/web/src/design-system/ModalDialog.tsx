import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

export function ModalDialog({
  open,
  onOpenChange,
  title,
  description,
  maxWidthClass = 'max-w-lg',
  children
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="no-print modal-overlay-blur modal-overlay-animated fixed inset-0 z-40 bg-black/45" />
        <Dialog.Content
          onPointerDownOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (
              target?.closest?.('[data-animated-select-portal="true"]') ||
              target?.closest?.('[data-floating-portal="true"]')
            ) {
              e.preventDefault();
            }
          }}
          onInteractOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (
              target?.closest?.('[data-animated-select-portal="true"]') ||
              target?.closest?.('[data-floating-portal="true"]')
            ) {
              e.preventDefault();
            }
          }}
          onFocusOutside={(e) => {
            const target = e.target as HTMLElement | null;
            if (
              target?.closest?.('[data-animated-select-portal="true"]') ||
              target?.closest?.('[data-floating-portal="true"]')
            ) {
              e.preventDefault();
            }
          }}
          className={`modal-print-content modal-content-animated fixed inset-x-0 bottom-0 z-50 mx-auto w-full ${maxWidthClass} overflow-x-hidden overflow-y-auto rounded-t-2xl border p-5 shadow-xl md:inset-0 md:m-auto md:h-fit md:w-[calc(100%-2rem)] md:rounded-2xl`}
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            maxHeight: 'min(86dvh, calc(100dvh - var(--safe-top) - 1rem))',
            paddingBottom: 'calc(1.25rem + var(--safe-bottom))'
          }}
        >
          <div className="no-print mb-3 flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="font-display text-[1.25rem] font-semibold">
                {title}
              </Dialog.Title>
              {description ? (
                <Dialog.Description
                  className="mt-1 text-[0.875rem]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
