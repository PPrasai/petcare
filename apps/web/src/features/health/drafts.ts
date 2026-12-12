import { scheduleSchema } from '@petcare/domain';
import type { StoredRecord } from '../../application/ports/record-store';
import { emptyScheduleForm, scheduleToForm } from '../../application/schedule-form';
import type { Json } from '../../state/form-stack';
import { forLinks } from './health-links';

// The drafts the health forms open with. They live apart from the panels so a screen that only
// opens a form (the Log sheet) does not pull the lazy Health panels into its own bundle.

const text = (v: unknown): string =>
  typeof v === 'number' || typeof v === 'string' ? String(v) : '';

/** The medication form's plain text fields. */
export const MEDICATION_FIELD_NAMES = ['name', 'dose', 'doseUnit', 'note'] as const;

/** The ids a medication is for, as the one list the "For" picker holds. */
const forIdsOf = (record: StoredRecord): string[] => {
  const links = forLinks(record);
  return [...links.conditionIds, ...links.symptomIds];
};

/** What the medication form opens with: a record's values, or a new medication. */
export const initialValues = (today: string, record?: StoredRecord): Record<string, Json> => {
  if (!record) return { forIds: [], schedule: emptyScheduleForm(today) as unknown as Json };
  const stored = scheduleSchema.safeParse(record.data.schedule);
  return {
    ...Object.fromEntries(MEDICATION_FIELD_NAMES.map((f) => [f, text(record.data[f])])),
    prescribedByContactId: text(record.data.prescribedByContactId),
    forIds: forIdsOf(record),
    schedule: (stored.success
      ? scheduleToForm(stored.data)
      : emptyScheduleForm(today)) as unknown as Json,
  };
};

/** A new medication's draft, with the name typed in a picker's query (the Log sheet's "+ Add new medication"). */
export const newMedicationDraft = (today: string, name = ''): Record<string, Json> => ({
  ...initialValues(today),
  ...(name.trim() ? { name: name.trim() } : {}),
});

const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** An instant as the value of a datetime-local field (the device's own time). */
const localInstant = (iso: unknown): string => {
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return '';
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What the symptom form opens with: a record's values, or a new entry (with a prefill). */
export const symptomDraft = (
  record?: StoredRecord,
  prefill: Record<string, string> = {},
): Record<string, string> =>
  record
    ? {
        observedAt: localInstant(record.data.observedAt),
        description: str(record.data.description),
        severity: str(record.data.severity),
        conditionId: str(record.data.conditionId),
      }
    : { observedAt: nowLocal(), ...prefill };
