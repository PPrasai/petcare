import { useRef, useState } from 'react';
import type { ContactForm } from '../../application/contact-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { InvalidInput } from '../../application/pet-service';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { Button, Picker, SheetHead, TextField } from '../../ui';
import type { StackBodyProps } from '../shared/form-stack/kinds';
import { useSaveOnce } from '../shared/form-stack/useSaveOnce';
import { useStackDraft } from '../shared/form-stack/useStackDraft';
import { useHouseholdId } from '../shared/permissions';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { useFocusInvalid } from '../shared/use-focus-invalid';

export const CONTACT_ROLES = [
  'vet',
  'clinic',
  'emergencyClinic',
  'groomer',
  'sitter',
  'trainer',
  'boarding',
  'other',
] as const;

export const blankContact = (): ContactForm => ({
  name: '',
  role: 'vet',
  phone: '',
  email: '',
  address: '',
  website: '',
  note: '',
});

/** The form's values for a stored contact (the draft a stack entry opens with). */
export const contactValues = (record: StoredRecord): ContactForm =>
  Object.fromEntries(
    Object.keys(blankContact()).map((k) => [k, String(record.data[k] ?? '')]),
  ) as unknown as ContactForm;

/** What the contact form opens with: the blank form, plus a prefill from a picker's "+ Add new". */
export const contactDraft = (prefill: Partial<ContactForm> = {}): ContactForm => ({
  ...blankContact(),
  ...prefill,
});

/** `args` of a `contact` entry: `recordId` when it changes that contact. */
interface ContactArgs {
  recordId?: string;
}

/**
 * The contact form as a form-stack body (kind `contact`): adds one, or changes `args.recordId`.
 * Save hands the contact's id back to the field it was opened from (SPEC-petcare-003 5.10.3).
 */
export function ContactFormBody({ entry, cancel, complete }: StackBodyProps) {
  const { contacts } = useServices();
  const householdId = useHouseholdId();
  const showToast = useToastStore((s) => s.show);
  const form = useRef<HTMLFormElement>(null);
  const [draft, patch] = useStackDraft(entry.id);
  const recordId = (entry.args as ContactArgs | null)?.recordId;
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const values = Object.fromEntries(
    Object.entries(blankContact()).map(([k, v]) => {
      const d = draft[k];
      return [k, typeof d === 'string' ? d : v];
    }),
  ) as unknown as ContactForm;
  const [errors, setErrors] = useState<Record<string, string>>({});
  useFocusInvalid(form, errors);
  const set = (name: keyof ContactForm) => (e: { target: { value: string } }) =>
    patch({ [name]: e.target.value });

  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);
  const submit = async () => {
    failure.clear();
    try {
      const name = values.name.trim();
      if (edit) {
        await contacts.update(recordId, values);
        showToast(t('form.saved', { name }));
        complete({ id: recordId, label: name });
      } else {
        const saved = await contacts.add(householdId, values);
        showToast(t('contacts.added', { name }));
        complete({ id: saved.id, label: name });
      }
    } catch (e) {
      if (!(e instanceof InvalidInput)) {
        failure.fail(e);
        return;
      }
      setErrors({ [e.path]: t('form.invalid') });
    }
  };

  const title = edit ? t('contacts.edit') : t('contacts.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      <form
        ref={form}
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          void saveOnce.once(submit);
        }}
      >
        <TextField
          label={t('contacts.name')}
          value={values.name}
          error={errors.name}
          onChange={set('name')}
        />
        <Picker
          label={t('contacts.role')}
          options={CONTACT_ROLES.map((r) => ({
            value: r,
            label: t(`contacts.role.${r}` as MessageKey),
          }))}
          value={values.role || null}
          onChange={(next) => patch({ role: typeof next === 'string' ? next : '' })}
          emptyText=""
          focusKey={`${entry.id}:role`}
        />
        <TextField
          label={t('contacts.phone')}
          type="tel"
          value={values.phone}
          error={errors.phone}
          onChange={set('phone')}
        />
        <TextField
          label={t('contacts.email')}
          type="email"
          value={values.email}
          error={errors.email}
          onChange={set('email')}
        />
        <TextField label={t('contacts.address')} value={values.address} onChange={set('address')} />
        <TextField
          label={t('contacts.website')}
          value={values.website}
          error={errors.website}
          onChange={set('website')}
        />
        <TextField label={t('contacts.note')} value={values.note} onChange={set('note')} />
        {failure.view}
        <Button type="submit">{edit ? t('form.saveChanges') : t('contacts.add')}</Button>
        {entry.returnTo ? (
          <Button variant="secondary" onClick={cancel}>
            {t('ui.cancel')}
          </Button>
        ) : null}
      </form>
    </>
  );
}
