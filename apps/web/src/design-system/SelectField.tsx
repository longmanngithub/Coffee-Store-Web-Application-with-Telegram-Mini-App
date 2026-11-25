import {
  Children,
  isValidElement,
  useMemo,
  type ChangeEvent,
  type ReactNode,
  type SelectHTMLAttributes
} from 'react';
import { AnimatedSelect, type AnimatedSelectOption } from './AnimatedSelect.js';

function extractOptionsFromChildren(children: ReactNode): AnimatedSelectOption[] {
  const result: AnimatedSelectOption[] = [];

  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === 'option') {
      const props = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: ReactNode;
      };
      const label = Children.toArray(props.children)
        .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
        .join('')
        .trim();
      const val = props.value !== undefined ? String(props.value) : label;
      result.push({
        value: val,
        label: label || val,
        disabled: props.disabled
      });
    } else if (child.type === 'optgroup') {
      const props = child.props as { children?: ReactNode };
      result.push(...extractOptionsFromChildren(props.children));
    }
  });

  return result;
}

export interface SelectFieldProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  options?: AnimatedSelectOption[];
  size?: 'sm' | 'md';
  searchable?: boolean;
  placeholder?: string;
}

/**
 * Drop-in custom select field backed by `AnimatedSelect` so zero native `<select>`
 * elements render across browsers.
 */
export function SelectField({
  id,
  value,
  defaultValue,
  onChange,
  disabled,
  className = '',
  children,
  options: explicitOptions,
  size = 'md',
  searchable,
  placeholder,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: SelectFieldProps) {
  const options = useMemo(
    () => explicitOptions ?? extractOptionsFromChildren(children),
    [explicitOptions, children]
  );

  const currentValue =
    value !== undefined
      ? String(value)
      : defaultValue !== undefined
        ? String(defaultValue)
        : options[0]?.value ?? '';

  return (
    <AnimatedSelect
      id={id}
      value={currentValue}
      options={options}
      disabled={disabled}
      className={className}
      size={size}
      searchable={searchable}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onChange={(nextValue) => {
        if (!onChange) return;
        const syntheticEvent = {
          target: { value: nextValue },
          currentTarget: { value: nextValue }
        } as ChangeEvent<HTMLSelectElement>;
        onChange(syntheticEvent);
      }}
    />
  );
}
