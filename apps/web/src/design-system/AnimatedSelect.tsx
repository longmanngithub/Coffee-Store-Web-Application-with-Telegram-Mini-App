import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export interface AnimatedSelectOption {
  value: string;
  label: string;
}

export function AnimatedSelect({
  id,
  value,
  options,
  onChange,
  placeholder = 'Select an option…',
  disabled = false,
  className = ''
}: {
  id?: string;
  value: string;
  options: AnimatedSelectOption[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value)
    )
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selected = options.find((o) => o.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  function openMenu() {
    if (disabled) return;
    const idx = options.findIndex((o) => o.value === value);
    setHighlightedIndex(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setHighlightedIndex((prev) => (prev + 1) % Math.max(1, options.length));
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setHighlightedIndex((prev) => (prev - 1 + options.length) % Math.max(1, options.length));
      }
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault();
      const target = options[highlightedIndex];
      if (target) {
        onChange(target.value);
      }
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-left text-[0.9375rem] transition-all duration-150 active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed sm:min-h-[42px]"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: open ? 'var(--accent-primary)' : 'var(--border-subtle)',
          color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
          boxShadow: open ? '0 0 0 3px var(--accent-tint)' : 'none'
        }}
      >
        <span className="truncate font-medium">{selected ? selected.label : placeholder}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-out ${
            open ? 'rotate-180' : ''
          }`}
          style={{ color: open ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          className="animate-dropdown-open absolute left-0 right-0 z-50 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border p-1.5 shadow-xl"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          {options.length === 0 ? (
            <li
              className="px-3 py-2 text-[0.875rem]"
              style={{ color: 'var(--text-secondary)' }}
            >
              No options available
            </li>
          ) : (
            options.map((option, idx) => {
              const isSelected = option.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <li
                  key={option.value}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="flex min-h-[40px] items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-[0.875rem] transition-colors duration-100 cursor-pointer"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--accent-tint)'
                      : isHighlighted
                        ? 'var(--bg-subtle)'
                        : 'transparent',
                    color: isSelected ? 'var(--accent-primary)' : 'var(--text-primary)',
                    fontWeight: isSelected ? 600 : 500
                  }}
                >
                  <span className="truncate">{option.label}</span>
                  {isSelected ? (
                    <Check
                      className="animate-pop h-4 w-4 shrink-0"
                      style={{ color: 'var(--accent-primary)' }}
                      aria-hidden="true"
                    />
                  ) : null}
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
