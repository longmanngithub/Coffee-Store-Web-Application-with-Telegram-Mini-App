import { Check, Minus } from 'lucide-react';
import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes
} from 'react';

export interface CheckboxProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  indeterminate?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * Custom cross-browser accessible checkbox replacing native `<input type="checkbox">`.
 */
export function Checkbox({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
  indeterminate = false,
  className = '',
  'aria-label': ariaLabel
}: CheckboxProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onChange(!checked);
    }
  }

  return (
    <div className={`flex items-start gap-2.5 ${className}`}>
      <button
        id={controlId}
        type="button"
        role="checkbox"
        aria-checked={indeterminate ? 'mixed' : checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        onKeyDown={handleKeyDown}
        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        style={{
          backgroundColor:
            checked || indeterminate ? 'var(--accent-primary)' : 'var(--bg-canvas)',
          borderColor:
            checked || indeterminate ? 'var(--accent-primary)' : 'var(--border-subtle)',
          color: 'var(--on-accent)'
        }}
      >
        {indeterminate ? (
          <Minus className="h-3.5 w-3.5" strokeWidth={2.75} aria-hidden="true" />
        ) : checked ? (
          <Check className="animate-pop h-3.5 w-3.5" strokeWidth={2.75} aria-hidden="true" />
        ) : null}
      </button>
      {label || description ? (
        <label
          htmlFor={controlId}
          onClick={(e) => {
            if (disabled) e.preventDefault();
          }}
          className={`min-w-0 flex-1 select-none ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          {label ? (
            <span className="block text-[0.875rem] font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
              {label}
            </span>
          ) : null}
          {description ? (
            <span className="mt-0.5 block text-[0.75rem] leading-snug" style={{ color: 'var(--text-secondary)' }}>
              {description}
            </span>
          ) : null}
        </label>
      ) : null}
    </div>
  );
}

export interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  'aria-label'?: string;
}

/**
 * Apple HIG-style pill toggle switch (`role="switch"`) replacing boolean checkboxes.
 */
export function ToggleSwitch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
  size = 'md',
  className = '',
  'aria-label': ariaLabel
}: ToggleSwitchProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const trackClasses = size === 'sm' ? 'h-6 w-10' : 'h-7 w-12';
  const thumbSize = size === 'sm' ? 'h-4.5 w-4.5' : 'h-5 w-5';
  const thumbTranslate =
    size === 'sm'
      ? checked
        ? 'translate-x-[17px]'
        : 'translate-x-[3px]'
      : checked
        ? 'translate-x-[23px]'
        : 'translate-x-[3px]';

  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex shrink-0 items-center rounded-full transition-colors duration-200 motion-reduce:transition-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${trackClasses}`}
        style={{
          backgroundColor: checked ? 'var(--accent-primary)' : 'var(--bg-subtle)',
          border: '1px solid var(--border-subtle)'
        }}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none inline-block rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${thumbSize} ${thumbTranslate}`}
        />
      </button>
      {label || description ? (
        <label
          htmlFor={controlId}
          className={`min-w-0 flex-1 select-none ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          {label ? (
            <span className="block text-[0.875rem] font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
              {label}
            </span>
          ) : null}
          {description ? (
            <span className="mt-0.5 block text-[0.75rem] leading-snug" style={{ color: 'var(--text-secondary)' }}>
              {description}
            </span>
          ) : null}
        </label>
      ) : null}
    </div>
  );
}

export interface RadioGroupOption<T extends string = string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<RadioGroupOption<T>>;
  name?: string;
  orientation?: 'vertical' | 'horizontal';
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * Custom cross-browser accessible radio group replacing native `<input type="radio">`.
 */
export function RadioGroup<T extends string = string>({
  value,
  onChange,
  options,
  orientation = 'vertical',
  disabled = false,
  className = '',
  'aria-label': ariaLabel
}: RadioGroupProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`${
        orientation === 'horizontal' ? 'flex flex-wrap gap-2' : 'space-y-2'
      } ${className}`}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        const isDisabled = disabled || opt.disabled;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={isDisabled}
            onClick={() => !isDisabled && onChange(opt.value)}
            className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
              orientation === 'horizontal' ? 'flex-1 min-w-[140px]' : 'w-full'
            }`}
            style={{
              backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)',
              borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border transition-colors"
              style={{
                borderColor: selected ? 'var(--accent-primary)' : 'var(--text-secondary)',
                backgroundColor: 'var(--bg-surface)'
              }}
            >
              {selected ? (
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                />
              ) : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.875rem] font-semibold leading-snug">
                {opt.label}
              </span>
              {opt.description ? (
                <span
                  className="mt-0.5 block text-[0.75rem] leading-snug"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {opt.description}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function TextInput({ className = '', style, ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={`min-h-[42px] w-full rounded-xl border px-3.5 text-[0.9375rem] transition-colors outline-none disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
          ...style
        }}
        {...rest}
      />
    );
  }
);

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function TextArea({ className = '', style, ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={`w-full rounded-xl border px-3.5 py-2.5 text-[0.9375rem] transition-colors outline-none disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
          ...style
        }}
        {...rest}
      />
    );
  }
);
