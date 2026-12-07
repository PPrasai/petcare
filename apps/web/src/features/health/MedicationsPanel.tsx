import { useState } from 'react';
import { scheduleSchema } from '@petcare/domain';
import { courseEnded, doseSlots } from '../../application/health-logic';
import type { DoseSlot } from '../../application/health-logic';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import {
  emptyScheduleForm,
  scheduleFromForm,
  scheduleToForm,
} from '../../application/schedule-form';
import type { ScheduleFormValues } from '../../application/schedule-form';
import { t } from '../../i18n/t';
import { formatDate } from '../../lib/format';
import { contactDraft } from '../contacts/ContactForm';
import { useFormStackStore } from '../../state/form-stack';
import type { Json } from '../../state/form-stack';
import { useSessionStore } from '../../state/session';
import {
  Button,
  Card,
  EmptyState,
  Icon,
  Line,
  Picker,
  Pill,
  SectionHeader,
  SheetHead,
} from '../../ui';
import { EditButton, useEditTap } from '../shared/EditButton';
import { useContactOptions, useContacts } from '../contacts/hooks';
import { claimOpener } from '../shared/form-stack/opener';
import type { StackBodyProps } from '../shared/form-stack/kinds';
import { useSaveOnce } from '../shared/form-stack/useSaveOnce';
import { useStackDraft } from '../shared/form-stack/useStackDraft';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useRemoval } from '../shared/removal';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { errorsFor, useHealthList, useToday } from './hooks';
import { symptomDraft } from './ConditionsPanel';
import { RecordForm } from './RecordForm';
import type { FieldSpec } from './RecordForm';
import { ScheduleFields } from './ScheduleFields';
import { forLinks, forNames, forOptions, namesLine, splitForIds } from './health-links';

const UNITS = ['mg', 'ml', 'tablet', 'capsule', 'drop', 'puff', 'application', 'other'] as const;

const FIELDS: FieldSpec[] = [
  { name: 'name', label: t('med.name') },
  { name: 'dose', label: t('med.dose'), type: 'number', half: true },
  {
    name: 'doseUnit',
    label: t('med.doseUnit'),
    type: 'select',
    half: true,
    options: [{ value: '', label: '' }, ...UNITS.map((u) => ({ value: u, label: u }))],
  },
  { name: 'note', label: t('med.note') },
];

const text = (v: unknown): string =>
  typeof v === 'number' || typeof v === 'string' ? String(v) : '';

const strings = (draft: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(draft).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );

/** `args` of a `medication` entry. */
interface MedicationArgs {
  petId: string;
  recordId?: string;
  /** The zone the schedule was stored in (an edit keeps it). */
  tz?: string;
  /** What the record stored when the form opened: kept while a list has not loaded. */
  conditionIds?: string[];
  symptomIds?: string[];
}

/** CON-003 `LinkIds`: at most 50 of each list. */
const LINK_CAP = 50;

/** The ids a medication is for, as the one list the "For" picker holds. */
const forIdsOf = (record: StoredRecord): string[] => {
  const links = forLinks(record);
  return [...links.conditionIds, ...links.symptomIds];
};

/** What the form opens with: a record's values, or a new medication. */
const initialValues = (today: string, record?: StoredRecord): Record<string, Json> => {
  if (!record) return { forIds: [], schedule: emptyScheduleForm(today) as unknown as Json };
  const stored = scheduleSchema.safeParse(record.data.schedule);
  return {
    ...Object.fromEntries(FIELDS.map((f) => [f.name, text(record.data[f.name])])),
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

/** The medication form as a form-stack body (kind `medication`): adds one, or changes `recordId`. */
export function MedicationFormBody({ entry, cancel, complete }: StackBodyProps) {
  const args = entry.args as unknown as MedicationArgs;
  const { petId, recordId, tz: storedTz } = args;
  const { health } = useServices();
  const householdId = useHouseholdId();
  const prefs = useSessionStore((s) => s.preferences);
  const show = useToastStore((s) => s.show);
  const today = useToday();
  const conditions = useHealthList('condition', petId);
  const symptoms = useHealthList('symptomEntry', petId);
  const contactOptions = useContactOptions();
  const contacts = useContacts();
  const [draft, patch] = useStackDraft(entry.id);
  const values = strings(draft);
  const forIds = Array.isArray(draft.forIds)
    ? draft.forIds.filter((v): v is string => typeof v === 'string')
    : [];
  const schedule = (draft.schedule ?? emptyScheduleForm(today)) as unknown as ScheduleFormValues;
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [scheduleError, setScheduleError] = useState<string | undefined>();
  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);

  const loaded = { conditions: conditions.isSuccess, symptoms: symptoms.isSuccess };
  const options = forOptions(conditions.data ?? [], symptoms.data ?? [], forIds, (s) =>
    formatDate(String(s.data.observedAt), prefs),
  );
  const addNew = (kind: 'condition' | 'symptom') => (query: string) => {
    const text = query.trim();
    useFormStackStore.getState().open(
      kind,
      { petId },
      {
        draft:
          kind === 'condition'
            ? { kind: 'issue', ...(text ? { name: text } : {}) }
            : symptomDraft(undefined, text ? { description: text } : {}),
        returnTo: { entryId: entry.id, field: 'forIds', multiple: true },
      },
    );
  };

  const submit = async () => {
    const dose = values.dose ? Number(values.dose) : undefined;
    failure.clear();
    try {
      // Ids that name no live record are dropped; while a list loads, the stored ids stay.
      const stored = { conditionIds: args.conditionIds ?? [], symptomIds: args.symptomIds ?? [] };
      const links = splitForIds(forIds, conditions.data ?? [], symptoms.data ?? [], stored, loaded);
      const input = {
        name: values.name?.trim(),
        dose,
        doseUnit: values.doseUnit,
        note: values.note,
        ...(values.prescribedByContactId
          ? { prescribedByContactId: values.prescribedByContactId }
          : {}),
        ...links,
        schedule: scheduleFromForm(schedule, storedTz ?? prefs.timeZone),
      };
      const name = values.name?.trim() ?? '';
      if (edit) {
        // Not set clears a stored contact: the key is the form's own even when it is left out.
        await health.edit('medication', recordId, input, ['prescribedByContactId']);
        show(t('form.saved', { name }));
        complete({ id: recordId, label: name });
      } else {
        const saved = await health.add('medication', householdId, { petId, ...input });
        show(t('form.added', { name }));
        complete({ id: saved.id, label: name });
      }
    } catch (e) {
      if (!(e instanceof InvalidInput)) {
        failure.fail(e);
        return;
      }
      const field = e.path.split('.')[0] ?? '';
      setScheduleError(field === 'schedule' ? t('form.invalid') : undefined);
      setErrors(field === 'schedule' ? {} : errorsFor(e.path, t('form.invalid')));
    }
  };

  const title = edit ? t('med.edit') : t('med.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      <RecordForm
        title={title}
        fields={FIELDS}
        values={values}
        errors={errors}
        onChange={patch}
        onSubmit={() => void saveOnce.once(submit)}
        submitLabel={edit ? t('form.saveChanges') : t('med.add')}
        {...(entry.returnTo ? { onCancel: cancel } : {})}
      >
        <Picker
          label={t('med.prescribedBy')}
          noneLabel={t('petForm.unspecified')}
          options={contactOptions}
          value={values.prescribedByContactId || null}
          onChange={(next) =>
            patch({ prescribedByContactId: typeof next === 'string' ? next : '' })
          }
          emptyText={t('contacts.pickEmpty')}
          loading={contacts.isPending}
          focusKey={`${entry.id}:prescribedByContactId`}
          addNew={[
            {
              thing: t('picker.thing.vet'),
              onAdd: (query) =>
                useFormStackStore.getState().open(
                  'contact',
                  {},
                  {
                    draft: { ...contactDraft({ name: query.trim(), role: 'vet' }) },
                    returnTo: {
                      entryId: entry.id,
                      field: 'prescribedByContactId',
                      multiple: false,
                    },
                  },
                ),
            },
          ]}
        />
        <Picker
          label={t('med.for')}
          multiple
          options={options}
          groups={[
            { id: 'conditions', label: t('med.forConditions') },
            { id: 'symptoms', label: t('med.forSymptoms') },
          ]}
          value={forIds}
          onChange={(next) => patch({ forIds: Array.isArray(next) ? next : [] })}
          emptyText={t('med.forEmpty')}
          loading={!loaded.conditions || !loaded.symptoms}
          max={LINK_CAP}
          focusKey={`${entry.id}:forIds`}
          addNew={[
            { thing: t('picker.thing.issue'), group: 'conditions', onAdd: addNew('condition') },
            { thing: t('picker.thing.symptom'), group: 'symptoms', onAdd: addNew('symptom') },
          ]}
        />
        <ScheduleFields
          values={schedule}
          onChange={(next) => patch({ schedule: next as unknown as Json })}
          error={scheduleError}
        />
        {failure.view}
      </RecordForm>
    </>
  );
}

/** Medications of one pet: courses, a dose list to tick off, and an add sheet. */
export function MedicationsPanel({
  petId,
  archived = false,
}: {
  petId: string;
  /** An archived pet has no dose slots to tick off (SPEC-petcare-003 5.8.5). */
  archived?: boolean;
}) {
  const { health } = useServices();
  const householdId = useHouseholdId();
  const tz = useSessionStore((s) => s.preferences.timeZone);
  const canCreate = useCan('create', 'medication');
  const canLog = useCan('create', 'medicationDose');
  const canDelete = useCanDelete('medication');
  const removeRecord = useRemoval();
  const today = useToday();
  const meds = useHealthList('medication', petId);
  const conditions = useHealthList('condition', petId);
  const doses = useHealthList('medicationDose', petId);
  const symptoms = useHealthList('symptomEntry', petId);
  const canEdit = useCan('update', 'medication');
  const tap = useEditTap();

  const show = useToastStore((s) => s.show);
  const log = (med: StoredRecord, slot: DoseSlot, skipped: boolean) =>
    void health
      .logDose(householdId, med, slot.occurrenceAt, skipped, new Date())
      .catch(() => show(t('form.saveFailed')));

  const openForm = (record?: StoredRecord) => {
    const opener = claimOpener();
    const stored = scheduleSchema.safeParse(record?.data.schedule);
    const links = record ? forLinks(record) : null;
    useFormStackStore.getState().open(
      'medication',
      {
        petId,
        ...(record ? { recordId: record.id } : {}),
        ...(stored.success ? { tz: stored.data.tz } : {}),
        ...(links ? { conditionIds: links.conditionIds, symptomIds: links.symptomIds } : {}),
      },
      {
        mode: record ? 'edit' : 'add',
        draft: initialValues(today, record),
        ...(opener ? { opener } : {}),
      },
    );
  };

  const rows = meds.data ?? [];
  return (
    <Card data-area="meds">
      <SectionHeader
        title={t('med.title')}
        {...(canCreate
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('med.addLabel'),
                onClick: () => openForm(),
              },
            }
          : {})}
      />
      {rows.length === 0 ? <EmptyState>{t('empty.medications')}</EmptyState> : null}
      {rows.length > 0 ? (
        <ul className="rows" aria-label={t('med.title')}>
          {rows.map((m) => {
            const name = String(m.data.name);
            const ended = courseEnded(m, today);
            const slots = ended || archived ? [] : doseSlots(m, doses.data ?? [], new Date());
            const dose = m.data.dose
              ? `${String(m.data.dose)} ${String(m.data.doseUnit ?? '')}`.trim()
              : '';
            // Read through forLinks, never conditionId alone (S3-9).
            const names = forNames(m, conditions.data ?? [], symptoms.data ?? []);
            const sub = [
              dose,
              names.length > 0 ? t('med.forLine', { names: namesLine(names) }) : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={m.id}>
                <Line
                  titleProps={canEdit ? tap(name, () => openForm(m)) : undefined}
                  as="div"
                  title={name}
                  {...(sub ? { sub } : {})}
                  aside={ended ? <Pill tone="ok">{t('med.finished')}</Pill> : null}
                  actions={
                    <>
                      {canEdit ? <EditButton name={name} onClick={() => openForm(m)} /> : null}
                      {canDelete(m.createdBy) ? (
                        <Button
                          variant="secondary"
                          aria-label={t('form.deleteLabel', { name })}
                          onClick={() => void removeRecord(m, name)}
                        >
                          {t('form.delete')}
                        </Button>
                      ) : null}
                    </>
                  }
                />
                {slots.length > 0 ? (
                  <ul aria-label={t('med.doses', { name })}>
                    {slots.map((slot) => {
                      const when = new Date(slot.occurrenceAt).toLocaleString(undefined, {
                        timeZone: tz,
                        dateStyle: 'short',
                        timeStyle: 'short',
                      });
                      return (
                        <li key={slot.occurrenceAt} className={`task ${slot.dose ? 'done' : ''}`}>
                          {!slot.dose && canLog ? (
                            <button
                              type="button"
                              className="chk"
                              aria-label={t('med.giveLabel', { name, when })}
                              onClick={() => log(m, slot, false)}
                            >
                              <Icon name="check" />
                            </button>
                          ) : null}
                          <div className="tt">
                            <b>{when}</b>
                            {slot.dose ? (
                              <span>
                                {slot.dose.data.skipped ? t('med.skipped') : t('med.given')}
                              </span>
                            ) : null}
                          </div>
                          {!slot.dose && canLog ? (
                            <button
                              type="button"
                              className="linkbtn"
                              aria-label={t('med.skipLabel', { name, when })}
                              onClick={() => log(m, slot, true)}
                            >
                              {t('med.skip')}
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </Card>
  );
}
