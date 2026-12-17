import { Check, ChevronDown, Search } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';

export interface AnimatedSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  description?: string;
}

export interface AnimatedSelectProps {
  id?: string;
  value: string;
  options: AnimatedSelectOption[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  variant?: 'default' | 'ghost';
  searchable?: boolean;
  searchPlaceholder?: string;
  leadingIcon?: ReactNode;
  menuWidthClass?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  openUpward: boolean;
  maxHeight: number;
}

/**
 * Custom cross-browser select dropdown rendered via portal to avoid clipping inside
 * overflow-hidden cards and modals, with keyboard navigation and optional search.
 */
export function AnimatedSelect({
  id,
  value,
  options,
  onChange,
  placeholder = 'Select an option…',
  disabled = false,
  className = '',
  size = 'md',
  variant = 'default',
  searchable,
  searchPlaceholder = 'Filter options…',
  leadingIcon,
  menuWidthClass,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: AnimatedSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const shouldShowSearch = searchable ?? options.length > 10;

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q) ||
        (o.description?.toLowerCase().includes(q) ?? false)
    );
  }, [options, query]);

  const [highlightedIndex, setHighlightedIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value)
    )
  );

  const selected = options.find((o) => o.value === value) ?? null;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportHeight = window.innerHeight || 800;
    const viewportWidth = window.innerWidth || 1200;
    const edgeMargin = 16;
    const gap = 6;
    const chromeHeight = (shouldShowSearch ? 55 : 0) + 14;
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - gap - edgeMargin);
    const spaceAbove = Math.max(0, rect.top - gap - edgeMargin);
    const desiredListHeight = Math.min(280, Math.max(120, filteredOptions.length * 40));
    const openUpward =
      spaceBelow < Math.min(240, desiredListHeight + chromeHeight) && spaceAbove > spaceBelow;
    const availSpace = openUpward ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(110, Math.min(280, availSpace - chromeHeight));
    const width = rect.width > 0 ? rect.width : 220;
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));

    setCoords({
      top: openUpward ? undefined : rect.bottom + gap,
      bottom: openUpward ? viewportHeight - rect.top + gap : undefined,
      left: clampedLeft,
      width,
      openUpward,
      maxHeight
    });
  }, [shouldShowSearch, filteredOptions.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onResize = () => updatePosition();
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) {
        return;
      }
      updatePosition();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, updatePosition]);

  // Isolate native wheel, touchmove, and focusin on the portaled menu so Radix
  // Dialog's document-level RemoveScroll and FocusScope never block scrolling or search input focus.
  useEffect(() => {
    if (!open) return;
    const menuEl = menuRef.current;
    if (!menuEl) return;
    const stopPropagation = (event: Event) => {
      event.stopPropagation();
    };
    menuEl.addEventListener('wheel', stopPropagation, { passive: true });
    menuEl.addEventListener('touchmove', stopPropagation, { passive: true });
    menuEl.addEventListener('focusin', stopPropagation);
    return () => {
      menuEl.removeEventListener('wheel', stopPropagation);
      menuEl.removeEventListener('touchmove', stopPropagation);
      menuEl.removeEventListener('focusin', stopPropagation);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const highlighted = listRef.current?.querySelector(
      `[data-option-index="${highlightedIndex}"]`
    ) as HTMLElement | null;
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [open, highlightedIndex]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (shouldShowSearch) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => window.clearTimeout(timer);
    }
  }, [open, shouldShowSearch]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    function handleKeyEscape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyEscape);
    };
  }, [open]);

  function openMenu() {
    if (disabled) return;
    const idx = filteredOptions.findIndex((o) => o.value === value);
    setHighlightedIndex(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function selectOption(option: AnimatedSelectOption) {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (disabled) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % filteredOptions.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
      }
      return;
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault();
      const target = filteredOptions[highlightedIndex];
      if (target && !target.disabled) {
        selectOption(target);
      }
      return;
    }
    if (event.key === ' ' && !shouldShowSearch && open) {
      event.preventDefault();
      const target = filteredOptions[highlightedIndex];
      if (target && !target.disabled) {
        selectOption(target);
      }
    }
  }

  const heightClasses =
    variant === 'ghost'
      ? 'h-9 px-1.5 text-[0.8125rem]'
      : size === 'sm'
        ? 'min-h-[38px] px-3.5 text-[0.8125rem]'
        : 'min-h-[44px] sm:min-h-[42px] px-4 text-[0.9375rem]';

  const menuContent = open ? (
    <div
      ref={menuRef}
      data-animated-select-portal="true"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      className={`${
        coords?.openUpward ? 'animate-dropdown-open-up' : 'animate-dropdown-open'
      } pointer-events-auto fixed z-[80] flex flex-col overflow-hidden rounded-2xl border shadow-xl ${menuWidthClass ?? ''}`}
      style={{
        top: coords?.top !== undefined ? `${coords.top}px` : undefined,
        bottom: coords?.bottom !== undefined ? `${coords.bottom}px` : undefined,
        left: coords ? `${coords.left}px` : 0,
        width: menuWidthClass ? undefined : coords ? `${coords.width}px` : '220px',
        minWidth: coords ? `${Math.max(180, coords.width)}px` : '220px',
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        pointerEvents: 'auto'
      }}
    >
      {shouldShowSearch ? (
        <div
          className="border-b p-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightedIndex(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-9 w-full rounded-full border pl-8 pr-3 text-[0.8125rem] outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>
        </div>
      ) : null}

      <ul
        ref={listRef}
        id={listboxId}
        role="listbox"
        aria-label={ariaLabel}
        className="overscroll-contain overflow-y-auto p-1.5"
        style={{ maxHeight: coords ? `${coords.maxHeight}px` : '240px' }}
      >
        {filteredOptions.length === 0 ? (
          <li
            className="px-3 py-2 text-[0.875rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            No matching options
          </li>
        ) : (
          filteredOptions.map((option, idx) => {
            const isSelected = option.value === value;
            const isHighlighted = idx === highlightedIndex;
            return (
              <li
                key={option.value}
                data-option-index={idx}
                role="option"
                aria-selected={isSelected}
                aria-disabled={option.disabled}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => selectOption(option)}
                className={`flex min-h-[38px] items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-[0.875rem] transition-colors duration-100 ${
                  option.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                }`}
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
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{option.label}</span>
                  {option.description ? (
                    <span
                      className="block truncate text-[0.75rem] font-normal"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {option.description}
                    </span>
                  ) : null}
                </span>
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
    </div>
  ) : null;

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={`flex w-full items-center justify-between gap-1.5 rounded-full text-left transition-all duration-150 active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          variant === 'ghost' ? 'border-0' : 'border'
        } ${heightClasses}`}
        style={
          variant === 'ghost'
            ? {
                backgroundColor: 'transparent',
                color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
              }
            : {
                backgroundColor: 'var(--bg-canvas)',
                borderColor: open ? 'var(--accent-primary)' : 'var(--border-subtle)',
                color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: open ? '0 0 0 3px var(--accent-tint)' : 'none'
              }
        }
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {leadingIcon ? <span className="shrink-0">{leadingIcon}</span> : null}
          <span className="truncate font-medium">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ease-out ${
            open ? 'rotate-180' : ''
          }`}
          style={{ color: open ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
          aria-hidden="true"
        />
      </button>

      {open && typeof document !== 'undefined' ? createPortal(menuContent, document.body) : null}
    </div>
  );
}
