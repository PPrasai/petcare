import { useId } from 'react';
import type { KeyboardEvent } from 'react';
import { t } from '../i18n/t';

interface SegmentedControlProps {
  /** The group's accessible name, for example "Period". Use `labelledBy` for a field with a visible label. */
  label?: string;
  /** The id of the field's visible label: names the group through `aria-labelledby` (SPEC-petcare-003 5.10.6). */
  labelledBy?: string;
  /** The id of a hint that describes the group without being part of its name (SPEC-petcare-003 5.11.4). */
  describedBy?: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  /** An error beside the control; marks the group `aria-invalid` so use-focus-invalid finds it (UQ-17). */
  error?: string;
  /** Disables every button, for example while a change is being saved. */
  disabled?: boolean;
}

/**
 * A row of mutually exclusive buttons. Arrow keys move focus within the group; Space and Enter select the
 * focused button. A stored value that is not among the options shows as a disabled "Other" and is kept until
 * another option is picked (SPEC-petcare-003 5.10.6, UQ-16).
 */
export function SegmentedControl({
  label,
  labelledBy,
  describedBy,
  options,
  value,
  onChange,
  error,
  disabled,
}: SegmentedControlProps) {
  const errorId = useId();
  const unknown = value !== '' && !options.some((o) => o.value === value);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'Enter' || event.key === ' ') {
      const picked = options[at];
      event.preventDefault();
      if (picked) onChange(picked.value);
      return;
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
    event.preventDefault();
  };
  const group = (
    // The group handles the arrow keys for the buttons inside it; it is not itself interactive.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className="seg"
      role="group"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onKeyDown={onKeyDown}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          data-value={o.value}
          disabled={disabled}
          aria-pressed={o.value === value}
          // use-focus-invalid looks for `[aria-invalid="true"]` and focuses it; a group is not focusable,
          // so the first button carries the mark and the error (UQ-17).
          aria-invalid={error && i === 0 ? true : undefined}
          aria-describedby={error && i === 0 ? errorId : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
      {unknown && (
        <button
          type="button"
          aria-pressed="true"
          aria-disabled="true"
          disabled={disabled}
          data-other=""
        >
          {t('ui.otherValue')}
        </button>
      )}
    </div>
  );
  if (!error) return group;
  return (
    <>
      {group}
      <p id={errorId} role="alert" className="err">
        {error}
      </p>
    </>
  );
}
