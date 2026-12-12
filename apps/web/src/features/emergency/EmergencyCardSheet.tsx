import { EMERGENCY_FIELDS } from '@petcare/domain';
import { useRef, useState } from 'react';
import { DEFAULT_VISIBLE } from '../../application/emergency-service';
import type { EmergencyField } from '../../application/emergency-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { InvalidInput } from '../../application/pet-service';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { Banner, Button, SheetHead, TextField } from '../../ui';
import { useHouseholdId } from '../shared/permissions';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useFocusInvalid } from '../shared/use-focus-invalid';
import { useToastStore } from '../shared/toast';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** These three are listed under "Finders will see:" only when they also have a value. */
const TEXT_FIELDS = ['ownerDisplayName', 'ownerPhone', 'notes'] as const;

const OWNER_MAX = 100;
const PHONE_MAX = 40;
const NOTES_MAX = 1000;

const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/**
 * What the public page will show, in form order (SPEC-petcare-003 5.6.2): the ticked fields,
 * the name, phone and notes only when they are filled.
 */
export function finderSees(
  fields: readonly EmergencyField[],
  values: Record<(typeof TEXT_FIELDS)[number], string>,
): EmergencyField[] {
  return EMERGENCY_FIELDS.filter(
    (field) =>
      fields.includes(field) &&
      (!(TEXT_FIELDS as readonly string[]).includes(field) ||
        values[field as (typeof TEXT_FIELDS)[number]].trim() !== ''),
  );
}

/** Edit card (S-34): what a finder sees, with the contact made obvious (DIS-petcare-010 C). */
export function EmergencyCardSheet({
  card,
  petId,
  onClose,
}: {
  card: StoredRecord | null;
  petId: string;
  onClose: () => void;
}) {
  const { emergency } = useServices();
  const householdId = useHouseholdId();
  const showToast = useToastStore((s) => s.show);
  const [fields, setFields] = useState<EmergencyField[]>(
    (card?.data.visibleFields as EmergencyField[] | undefined) ?? DEFAULT_VISIBLE,
  );
  const [owner, setOwner] = useState(text(card?.data.ownerDisplayName));
  const [phone, setPhone] = useState(text(card?.data.ownerPhone));
  const [notes, setNotes] = useState(text(card?.data.notes));
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<Partial<Record<(typeof TEXT_FIELDS)[number], true>>>({});
  const formEl = useRef<HTMLFormElement>(null);
  useFocusInvalid(formEl, invalid);
  const failure = useSaveFailure();
  // Once per opening: the first phone typed into an empty field ticks the phone and the name.
  const ticksPending = useRef(text(card?.data.ownerPhone) === '');

  const toggle = (field: EmergencyField, on: boolean) =>
    setFields((current) => (on ? [...current, field] : current.filter((f) => f !== field)));

  function changePhone(value: string) {
    setPhone(value);
    if (ticksPending.current && value !== '') {
      ticksPending.current = false;
      setFields((current) => [
        ...current,
        ...(['ownerPhone', 'ownerDisplayName'] as const).filter((f) => !current.includes(f)),
      ]);
    }
  }

  const seen = finderSees(fields, { ownerDisplayName: owner, ownerPhone: phone, notes });
  const phonePublic = fields.includes('ownerPhone') && phone.trim() !== '';

  return (
    <>
      <SheetHead title={t('emergency.editTitle')} onClose={onClose} />
      <form
        ref={formEl}
        aria-label={t('emergency.editTitle')}
        onSubmit={(e) => {
          e.preventDefault();
          failure.clear();
          setError('');
          // The card's own limits (SPEC-petcare-003 5.10.6, UQ-17): the error stands beside the field.
          const tooLong = {
            ...(owner.length > OWNER_MAX ? { ownerDisplayName: true as const } : {}),
            ...(phone.length > PHONE_MAX ? { ownerPhone: true as const } : {}),
            ...(notes.length > NOTES_MAX ? { notes: true as const } : {}),
          };
          setInvalid(tooLong);
          if (Object.keys(tooLong).length > 0) return;
          void emergency
            .save(householdId, petId, {
              visibleFields: fields,
              ownerDisplayName: owner,
              ownerPhone: phone,
              notes,
            })
            .then(() => {
              showToast(t('emergency.saved'));
              onClose();
            })
            .catch((err: unknown) => {
              if (!(err instanceof InvalidInput)) {
                failure.fail(err);
                return;
              }
              setError(t('form.invalid'));
            });
        }}
      >
        <fieldset className="checks two-col">
          <legend>{t('emergency.shows')}</legend>
          {EMERGENCY_FIELDS.map((field) => (
            <label key={field}>
              <input
                type="checkbox"
                checked={fields.includes(field)}
                onChange={(e) => toggle(field, e.target.checked)}
              />
              {t(`emergency.field.${field}` as MessageKey)}
            </label>
          ))}
        </fieldset>
        <TextField
          label={t('emergency.ownerName')}
          value={owner}
          maxLength={OWNER_MAX}
          error={invalid.ownerDisplayName ? t('form.invalid') : undefined}
          onChange={(e) => setOwner(e.target.value)}
        />
        <TextField
          label={t('emergency.ownerPhone')}
          type="tel"
          autoComplete="tel"
          value={phone}
          maxLength={PHONE_MAX}
          error={invalid.ownerPhone ? t('form.invalid') : undefined}
          onChange={(e) => changePhone(e.target.value)}
        />
        <TextField
          label={t('emergency.notes')}
          value={notes}
          maxLength={NOTES_MAX}
          error={invalid.notes ? t('form.invalid') : undefined}
          onChange={(e) => setNotes(e.target.value)}
        />
        <p aria-live="polite" data-testid="finder-sees">
          {seen.length > 0
            ? `${t('emergency.finderSees')} ${list.format(
                seen.map((field) => t(`emergency.field.${field}` as MessageKey)),
              )}`
            : t('emergency.finderSeesNothing')}
        </p>
        {phonePublic ? null : <Banner tone="warn">{t('emergency.noPhoneWarn')}</Banner>}
        {error ? <Banner tone="warn">{error}</Banner> : null}
        {failure.view}
        <Button type="submit">{t('emergency.save')}</Button>
      </form>
    </>
  );
}
