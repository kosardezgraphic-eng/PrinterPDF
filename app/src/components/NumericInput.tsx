import React, { useEffect, useState } from 'react';

interface NumericInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: number;
  decimals?: number;
  min?: number;
  max?: number;
  onCommit: (value: number) => void;
}

function formatNumericValue(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '0';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/**
 * Controlled number input that does not fight the user while typing "-", ".", empty string,
 * or intermediate digits below `min`, while still committing immediately on valid input events.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  decimals = 2,
  min,
  max,
  onCommit,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const formatted = formatNumericValue(value, decimals);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(formatted);

  useEffect(() => {
    if (!focused) {
      setDraft(formatted);
    }
  }, [formatted, focused]);

  const clampValue = (num: number): number => {
    let next = num;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    return next;
  };

  const commitText = (raw: string, enforceBounds: boolean) => {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      return false;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return false;

    if (!enforceBounds) {
      if (min !== undefined && parsed < min) return false;
      if (max !== undefined && parsed > max) return false;
      onCommit(parsed);
      return true;
    }

    const clamped = clampValue(parsed);
    onCommit(clamped);
    setDraft(formatNumericValue(clamped, decimals));
    return true;
  };

  return (
    <input
      {...rest}
      type="number"
      dir={rest.dir ?? 'ltr'}
      min={min}
      max={max}
      value={focused ? draft : formatted}
      onFocus={(e) => {
        setFocused(true);
        setDraft(formatted);
        onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        // When invoked programmatically in tests without focus, commit immediately (with clamping if needed).
        commitText(raw, !focused);
      }}
      onBlur={(e) => {
        setFocused(false);
        if (!commitText(draft, true)) {
          setDraft(formatted);
        }
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commitText(draft, true);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatted);
          setFocused(false);
          e.currentTarget.blur();
        }
        onKeyDown?.(e);
      }}
    />
  );
};
