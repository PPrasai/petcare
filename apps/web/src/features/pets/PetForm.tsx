import { useForm } from '@tanstack/react-form';
import { useEffect, useId, useRef, useState } from 'react';
import { z } from 'zod';
import { SEXES, SIZES, SPECIES } from '../../application/pet-form';
import type { PetFormValues } from '../../application/pet-form';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { Button, Picker, SegmentedControl, TextField } from '../../ui';
import { useFocusInvalid } from '../shared/use-focus-invalid';
import { useSaveFailure } from '../shared/save-failure';
import { zodField } from '../shared/validators';

const nameRule = z.string().trim().min(1, t('petForm.nameRequired')).max(200);

interface PetFormProps {
  initial: PetFormValues;
  submitLabel: string;
  onSubmit: (values: PetFormValues) => Promise<void>;
  onCancel?: () => void;
  /** Move focus to this input once the form is on screen (S-33's "Add microchip number"). */
  focusField?: 'microchipId';
}

type TextName = {
  [K in keyof PetFormValues]: PetFormValues[K] extends string ? K : never;
}[keyof PetFormValues];

/** A segmented field: the visible label names the group (SPEC-petcare-003 5.10.6). */
function SegmentedField({
  label,
  children,
}: {
  label: string;
  children: (labelledBy: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="fld">
      <span id={id} className="label">
        {label}
      </span>
      {children(id)}
    </div>
  );
}

/** The pet profile form, used to add a pet and to edit one. */
export function PetForm({ initial, submitLabel, onSubmit, onCancel, focusField }: PetFormProps) {
  const failure = useSaveFailure();
  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      failure.clear();
      try {
        await onSubmit(value);
      } catch (e) {
        // The form stays open with what was typed, and says so (P16-02).
        failure.fail(e);
      }
    },
  });

  const focusRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // A failed submit (not a blur) moves focus to the first invalid field (UQ-17).
  const [failedSubmit, setFailedSubmit] = useState<{ name?: true }>({});
  useFocusInvalid(formRef, failedSubmit);
  // After the effects of the sheet around the form, which opens its dialog (and picks its own
  // first control) in the same commit.
  useEffect(() => {
    if (focusField) queueMicrotask(() => focusRef.current?.focus());
  }, [focusField]);

  const text = (name: TextName, label: MessageKey, type: 'text' | 'date' = 'text') => (
    <form.Field name={name}>
      {(field) => (
        <TextField
          label={t(label)}
          type={type}
          {...(name === focusField ? { ref: focusRef } : {})}
          value={field.state.value}
          onChange={(e) => field.handleChange(e.target.value as never)}
          onBlur={field.handleBlur}
        />
      )}
    </form.Field>
  );

  const choice = (
    name: 'sex' | 'neutered',
    label: MessageKey,
    options: { value: string; label: MessageKey }[],
  ) => (
    <form.Field name={name}>
      {(field) => (
        <SegmentedField label={t(label)}>
          {(labelledBy) => (
            <SegmentedControl
              labelledBy={labelledBy}
              options={[
                { value: '', label: t('petForm.unspecified') },
                ...options.map((o) => ({ value: o.value, label: t(o.label) })),
              ]}
              value={field.state.value}
              onChange={(v) => field.handleChange(v as never)}
            />
          )}
        </SegmentedField>
      )}
    </form.Field>
  );

  const flag = (name: 'isMixedBreed' | 'birthDateEstimated', label: MessageKey) => (
    <form.Field name={name}>
      {(field) => (
        <label className="check">
          <input
            type="checkbox"
            checked={field.state.value}
            onChange={(e) => field.handleChange(e.target.checked)}
          />
          {t(label)}
        </label>
      )}
    </form.Field>
  );

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit().then(() => {
          setFailedSubmit(form.getFieldMeta('name')?.errors.length ? { name: true } : {});
        });
      }}
    >
      <form.Field
        name="name"
        validators={{ onBlur: zodField(nameRule), onSubmit: zodField(nameRule) }}
      >
        {(field) => (
          <TextField
            label={t('petForm.name')}
            value={field.state.value}
            onChange={(e) => field.handleChange(e.target.value)}
            onBlur={field.handleBlur}
            error={field.state.meta.errors[0]}
          />
        )}
      </form.Field>
      <form.Field name="species">
        {(field) => (
          <Picker
            label={t('petForm.species')}
            focusKey="pet-species"
            value={field.state.value}
            onChange={(v) => field.handleChange(v as PetFormValues['species'])}
            emptyText=""
            options={SPECIES.map((s) => ({
              value: s,
              label: t(`pets.species.${s}` as MessageKey),
            }))}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(s) => s.values.species}>
        {(species) => (species === 'other' ? text('speciesOther', 'petForm.speciesOther') : null)}
      </form.Subscribe>
      {text('breed', 'petForm.breed')}
      {flag('isMixedBreed', 'petForm.mixed')}
      <div className="row2">
        {choice(
          'sex',
          'petForm.sex',
          SEXES.map((s) => ({ value: s, label: `petForm.sex.${s}` as MessageKey })),
        )}
        {choice('neutered', 'petForm.neutered', [
          { value: 'yes', label: 'petForm.neutered.yes' },
          { value: 'no', label: 'petForm.neutered.no' },
        ])}
      </div>
      {text('birthDate', 'petForm.birthDate', 'date')}
      {flag('birthDateEstimated', 'petForm.birthEstimated')}
      {text('adoptedOn', 'petForm.adoptedOn', 'date')}
      <div className="row2">
        {text('colour', 'petForm.colour')}
        {text('markings', 'petForm.markings')}
      </div>
      <div className="row2">
        {text('microchipId', 'petForm.microchip')}
        {text('insuranceProvider', 'petForm.insuranceProvider')}
      </div>
      {text('insurancePolicy', 'petForm.insurancePolicy')}
      {text('insuranceRenewsOn', 'petForm.insuranceRenews', 'date')}
      <div className="row2">
        {text('diet', 'petForm.diet')}
        {text('bloodType', 'petForm.bloodType')}
      </div>
      <form.Field name="sizeCategory">
        {(field) => (
          <Picker
            label={t('petForm.size')}
            focusKey="pet-size"
            value={field.state.value}
            onChange={(v) => field.handleChange((v ?? '') as PetFormValues['sizeCategory'])}
            noneLabel={t('petForm.unspecified')}
            emptyText=""
            options={SIZES.map((s) => ({
              value: s,
              label: t(`petForm.size.${s}` as MessageKey),
            }))}
          />
        )}
      </form.Field>
      {failure.view}
      <div className="acts">
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" disabled={submitting}>
              {submitLabel}
            </Button>
          )}
        </form.Subscribe>
        {onCancel ? (
          <Button variant="secondary" onClick={onCancel}>
            {t('ui.cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
