import { Calendar, Clock, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIsoDate(raw: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isFinite(year) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function formatDateDisplay(value: string): string {
  const parsed = parseIsoDate(value);
  if (!parsed) return '';
  return `${MONTH_NAMES[parsed.month - 1]?.slice(0, 3)} ${parsed.day}, ${parsed.year}`;
}

function buildCalendarDays(year: number, month: number): Array<{ iso: string; day: number; currentMonth: boolean }> {
  const firstDay = new Date(year, month - 1, 1);
  const startDow = firstDay.getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const prevMonthDays = new Date(year, month - 1, 0).getDate();
  const cells: Array<{ iso: string; day: number; currentMonth: boolean }> = [];

  for (let i = startDow - 1; i >= 0; i -= 1) {
    const day = prevMonthDays - i;
    const prevDate = new Date(year, month - 2, day);
    cells.push({
      iso: `${prevDate.getFullYear()}-${pad2(prevDate.getMonth() + 1)}-${pad2(prevDate.getDate())}`,
      day,
      currentMonth: false
    });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      iso: `${year}-${pad2(month)}-${pad2(day)}`,
      day,
      currentMonth: true
    });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const offset = cells.length - (startDow + daysInMonth) + 1;
    const nextDate = new Date(year, month, offset);
    cells.push({
      iso: `${nextDate.getFullYear()}-${pad2(nextDate.getMonth() + 1)}-${pad2(nextDate.getDate())}`,
      day: nextDate.getDate(),
      currentMonth: false
    });
  }
  return cells;
}

function useFloatingPopover() {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 280
  });

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const desiredWidth = Math.max(280, Math.min(340, rect.width + 48));
      const left = Math.max(
        12,
        Math.min(window.innerWidth - desiredWidth - 12, rect.left)
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const popoverHeight = popoverRef.current?.offsetHeight || 340;
      const top =
        spaceBelow < popoverHeight + 16 && rect.top > popoverHeight + 16
          ? Math.max(12, rect.top - popoverHeight - 8)
          : Math.min(window.innerHeight - popoverHeight - 12, rect.bottom + 8);
      setCoords({ top: Math.max(12, top), left, width: desiredWidth });
    };
    updatePosition();

    // Isolate wheel, touchmove, and focusin on the portaled popover so Radix
    // Dialog's document-level RemoveScroll and FocusScope never block clicks or scroll.
    const popoverEl = popoverRef.current;
    const stopPropagation = (event: Event) => {
      event.stopPropagation();
    };
    if (popoverEl) {
      popoverEl.addEventListener('wheel', stopPropagation, { passive: true });
      popoverEl.addEventListener('touchmove', stopPropagation, { passive: true });
      popoverEl.addEventListener('focusin', stopPropagation);
    }

    const handleOutside = (e: Event) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      if (popoverEl) {
        popoverEl.removeEventListener('wheel', stopPropagation);
        popoverEl.removeEventListener('touchmove', stopPropagation);
        popoverEl.removeEventListener('focusin', stopPropagation);
      }
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open]);

  return { triggerRef, popoverRef, open, setOpen, coords };
}

export function CustomDatePicker({
  value,
  onChange,
  placeholder = 'Select date',
  min,
  max,
  disabled = false,
  required = false,
  clearable = true,
  className = '',
  id,
  'aria-label': ariaLabel
}: {
  value: string;
  onChange: (nextIsoDate: string) => void;
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
}) {
  const autoId = useId();
  const { triggerRef, popoverRef, open, setOpen, coords } = useFloatingPopover();
  const parsed = parseIsoDate(value);
  const now = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth() + 1);

  useEffect(() => {
    if (!open) return;
    const next = parseIsoDate(value);
    if (next) {
      setViewYear(next.year);
      setViewMonth(next.month);
    }
  }, [open, value]);

  const cells = useMemo(() => buildCalendarDays(viewYear, viewMonth), [viewYear, viewMonth]);
  const display = formatDateDisplay(value);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  };

  return (
    <div className={`relative inline-flex w-full ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id ?? autoId}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-full border px-3.5 py-2 text-left text-[0.875rem] transition-colors disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: open ? 'var(--accent-primary)' : 'var(--border-subtle)',
          color: display ? 'var(--text-primary)' : 'var(--text-secondary)'
        }}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <Calendar className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
          <span className="truncate">{display || placeholder}</span>
        </span>
        {clearable && value && !required && !disabled ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear date"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onChange('');
              }
            }}
            className="inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        ) : null}
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              data-floating-portal="true"
              role="dialog"
              aria-label="Choose date"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="surface-card pointer-events-auto fixed z-[120] rounded-3xl border p-4 shadow-2xl"
              style={{
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                width: `${coords.width}px`,
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                pointerEvents: 'auto'
              }}
            >
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => shiftMonth(-1)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="text-[0.875rem] font-semibold">
                  {MONTH_NAMES[viewMonth - 1]} {viewYear}
                </div>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => shiftMonth(1)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[0.6875rem] font-semibold uppercase" style={{ color: 'var(--text-secondary)' }}>
                {WEEKDAYS.map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {cells.map((cell) => {
                  const selected = cell.iso === value;
                  const outOfRange = Boolean((min && cell.iso < min) || (max && cell.iso > max));
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={outOfRange}
                      onClick={() => {
                        onChange(cell.iso);
                        setOpen(false);
                      }}
                      className="flex h-8 w-full items-center justify-center rounded-full text-[0.8125rem] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-30 cursor-pointer"
                      style={{
                        backgroundColor: selected ? 'var(--accent-primary)' : 'transparent',
                        color: selected
                          ? '#ffffff'
                          : cell.currentMonth
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)',
                        opacity: cell.currentMonth || selected ? 1 : 0.45
                      }}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex items-center justify-between border-t pt-2.5 text-[0.75rem]" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => {
                    const t = new Date();
                    const iso = `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
                    onChange(iso);
                    setOpen(false);
                  }}
                  className="rounded-full px-3 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-full px-3 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Close
                </button>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

const TIME_SLOTS_15M: string[] = Array.from({ length: 96 }).map((_, idx) => {
  const hh = Math.floor(idx / 4);
  const mm = (idx % 4) * 15;
  return `${pad2(hh)}:${pad2(mm)}`;
});

export function CustomTimePicker({
  value,
  onChange,
  placeholder = 'Select time',
  disabled = false,
  className = '',
  id,
  'aria-label': ariaLabel
}: {
  value: string;
  onChange: (nextTime: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
}) {
  const autoId = useId();
  const { triggerRef, popoverRef, open, setOpen, coords } = useFloatingPopover();
  const [hourDraft, setHourDraft] = useState('09');
  const [minDraft, setMinDraft] = useState('00');

  useEffect(() => {
    const m = /^(\d{2}):(\d{2})/.exec((value ?? '').trim());
    if (m) {
      setHourDraft(m[1]!);
      setMinDraft(m[2]!);
    }
  }, [value]);

  return (
    <div className={`relative inline-flex w-full ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id ?? autoId}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-full border px-3.5 py-2 text-left text-[0.875rem] transition-colors disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: open ? 'var(--accent-primary)' : 'var(--border-subtle)',
          color: value ? 'var(--text-primary)' : 'var(--text-secondary)'
        }}
      >
        <span className="flex items-center gap-2 truncate">
          <Clock className="h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
          <span>{value || placeholder}</span>
        </span>
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              data-floating-portal="true"
              role="dialog"
              aria-label="Choose time"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="surface-card pointer-events-auto fixed z-[120] rounded-3xl border p-4 shadow-2xl"
              style={{
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                width: `${coords.width}px`,
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                pointerEvents: 'auto'
              }}
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="tabular-nums text-[0.9375rem] font-bold">
                  {hourDraft}:{minDraft}
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-full px-3 py-1 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-primary)', color: '#ffffff' }}
                >
                  Done
                </button>
              </div>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-1 text-[0.6875rem] font-semibold uppercase" style={{ color: 'var(--text-secondary)' }}>
                    Hour
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-2xl border p-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    {Array.from({ length: 24 }).map((_, h) => {
                      const hh = pad2(h);
                      const active = hh === hourDraft;
                      return (
                        <button
                          key={hh}
                          type="button"
                          onClick={() => {
                            setHourDraft(hh);
                            onChange(`${hh}:${minDraft}`);
                          }}
                          className="block w-full rounded-full py-1 text-center text-[0.75rem] font-semibold transition-colors cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                            color: active ? '#ffffff' : 'var(--text-primary)'
                          }}
                        >
                          {hh}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[0.6875rem] font-semibold uppercase" style={{ color: 'var(--text-secondary)' }}>
                    Minute
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-2xl border p-1" style={{ borderColor: 'var(--border-subtle)' }}>
                    {Array.from({ length: 60 }).map((_, m) => {
                      const mm = pad2(m);
                      const active = mm === minDraft;
                      return (
                        <button
                          key={mm}
                          type="button"
                          onClick={() => {
                            setMinDraft(mm);
                            onChange(`${hourDraft}:${mm}`);
                          }}
                          className="block w-full rounded-full py-1 text-center text-[0.75rem] font-semibold transition-colors cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                            color: active ? '#ffffff' : 'var(--text-primary)'
                          }}
                        >
                          {mm}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="max-h-36 grid grid-cols-4 gap-1.5 overflow-y-auto border-t pt-2.5 pr-1" style={{ borderColor: 'var(--border-subtle)' }}>
                {TIME_SLOTS_15M.map((slot) => {
                  const selected = slot === value;
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => {
                        onChange(slot);
                        setOpen(false);
                      }}
                      className="rounded-full py-1.5 text-center text-[0.75rem] font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor: selected ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                        color: selected ? '#ffffff' : 'var(--text-primary)'
                      }}
                    >
                      {slot}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

export function CustomDateTimePicker({
  value,
  onChange,
  disabled = false,
  className = '',
  id,
  'aria-label': ariaLabel
}: {
  value: string;
  onChange: (nextLocalDateTime: string) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
}) {
  const [datePart, rawTimePart] = (value ?? '').split('T');
  const timePart = (rawTimePart ?? '').slice(0, 5);

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) {
      onChange('');
      return;
    }
    onChange(`${nextDate}T${timePart || '09:00'}`);
  };

  const handleTimeChange = (nextTime: string) => {
    const baseDate =
      datePart && parseIsoDate(datePart)
        ? datePart
        : new Date().toISOString().slice(0, 10);
    onChange(`${baseDate}T${nextTime || '09:00'}`);
  };

  return (
    <div
      id={id}
      aria-label={ariaLabel}
      className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${className}`.trim()}
    >
      <CustomDatePicker
        value={datePart ?? ''}
        onChange={handleDateChange}
        disabled={disabled}
        placeholder="Date"
        aria-label={ariaLabel ? `${ariaLabel} date` : 'Date'}
      />
      <CustomTimePicker
        value={timePart}
        onChange={handleTimeChange}
        disabled={disabled}
        placeholder="Time"
        aria-label={ariaLabel ? `${ariaLabel} time` : 'Time'}
      />
    </div>
  );
}
