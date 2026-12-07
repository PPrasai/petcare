import { useId, useRef } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { t } from '../../i18n/t';
import { Button, Picker, SegmentedControl, TextField } from '../../ui';
import type { AddAction, PickerOption } from '../../ui';
import { useFocusInvalid } from '../shared/use-focus-invalid';

export interface FieldSpec {
  name: string;
  label: string;
  type?: 'text' | 'date' | 'datetime-local' | 'number' | 'select' | 'picker';
  /**
   * A `select` field is a fixed list: four options or fewer (a blank value counts, shown as "Not set") are
   * segmented buttons, more are a picker without "+ Add new" (SPEC-petcare-003 5.10.1, S5).
   */
  options?: { value: string; label: string }[];
  /** A `select` field shown as a picker: `data-picker-trigger` (UQ-10); defaults to the field name. */
  focusKey?: string;
  /** A `picker` field: the single picker of SPEC-petcare-004 5.7.4 (the `select` stays until S5). */
  picker?: {
    options: PickerOption[];
    noneLabel: string;
    emptyText: string;
    addNew?: AddAction[];
    /** `data-picker-trigger`: the named focus target of the form stack (UQ-10). */
    focusKey?: string;
    /** The options are still loading: the stored value stays shown and is never wiped. */
    loading?: boolean;
  };
  /** Sits beside the next half-width field in a two-column row. */
  half?: boolean;
}

const SEGMENTED_MAX = 4;

/** A segmented field: the visible label names the group (SPEC-petcare-003 5.10.6). */
function SegmentedField({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="fld">
      <span id={id} className="label">
        {label}
      </span>
      <SegmentedControl labelledBy={id} options={options} value={value} onChange={onChange} />
    </div>
  );
}

interface Props {
  title: string;
  fields: FieldSpec[];
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  onSubmit: () => void;
  submitLabel: string;
  /** Names of fields to flag, with the message to show. */
  errors?: Record<string, string>;
  /** Extra controls placed before the submit button (for example schedule fields). */
  children?: ReactNode;
  /** A child form of the stack shows Cancel after the submit button (IF-039). */
  onCancel?: () => void;
}

/** A labelled form over plain string values. The caller converts and validates on submit. */
export function RecordForm({
  title,
  fields,
  values,
  onChange,
  onSubmit,
  submitLabel,
  errors = {},
  children,
  onCancel,
}: Props) {
  const form = useRef<HTMLFormElement>(null);
  useFocusInvalid(form, errors);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  const fixedList = (f: FieldSpec) => {
    const options = f.options ?? [];
    const set = (value: string) => onChange({ ...values, [f.name]: value });
    // A blank value is the "Not set" option.
    const blank = options.find((o) => o.value === '');
    const notSet = blank?.label || t('petForm.unspecified');
    if (options.length <= SEGMENTED_MAX)
      return (
        <SegmentedField
          key={f.name}
          label={f.label}
          options={options.map((o) => (o.value === '' ? { value: '', label: notSet } : o))}
          value={values[f.name] ?? ''}
          onChange={set}
        />
      );
    return (
      <Picker
        key={f.name}
        label={f.label}
        focusKey={f.focusKey ?? f.name}
        options={options.filter((o) => o.value !== '')}
        value={values[f.name] || null}
        onChange={(next) => set(typeof next === 'string' ? next : '')}
        emptyText=""
        {...(blank ? { noneLabel: notSet } : {})}
      />
    );
  };
  const control = (f: FieldSpec) =>
    f.type === 'picker' && f.picker ? (
      <Picker
        key={f.name}
        label={f.label}
        options={f.picker.options}
        value={values[f.name] || null}
        onChange={(next) => onChange({ ...values, [f.name]: typeof next === 'string' ? next : '' })}
        noneLabel={f.picker.noneLabel}
        emptyText={f.picker.emptyText}
        {...(errors[f.name] ? { error: errors[f.name] as string } : {})}
        {...(f.picker.addNew ? { addNew: f.picker.addNew } : {})}
        {...(f.picker.focusKey ? { focusKey: f.picker.focusKey } : {})}
        {...(f.picker.loading ? { loading: true } : {})}
      />
    ) : f.type === 'select' ? (
      fixedList(f)
    ) : (
      <TextField
        key={f.name}
        label={f.label}
        type={f.type ?? 'text'}
        {...(f.type === 'number' ? { inputMode: 'decimal' as const } : {})}
        value={values[f.name] ?? ''}
        error={errors[f.name]}
        onChange={(e) => onChange({ ...values, [f.name]: e.target.value })}
      />
    );

  // A half-width field pairs with the next one when that is half-width too.
  const rows: ReactNode[] = [];
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i] as FieldSpec;
    const next = fields[i + 1];
    if (f.half && next?.half) {
      rows.push(
        <div className="row2" key={f.name}>
          {control(f)}
          {control(next)}
        </div>,
      );
      i++;
    } else rows.push(control(f));
  }

  return (
    <form ref={form} aria-label={title} onSubmit={submit}>
      {rows}
      {children}
      <Button type="submit">{submitLabel}</Button>
      {onCancel ? (
        <Button variant="secondary" onClick={onCancel}>
          {t('ui.cancel')}
        </Button>
      ) : null}
    </form>
  );
}
