import { useState } from 'react';
import { VACCINE_SUGGESTION_LABEL, vaccineSuggestions } from '@petcare/domain';
import { addDays, vaccinationBadge } from '../../application/health-logic';
import type { StoredRecord } from '../../application/ports/record-store';
import { InvalidInput } from '../../application/pet-service';
import { t } from '../../i18n/t';
import { formatDate } from '../../lib/format';
import { useFormStackStore } from '../../state/form-stack';
import { useSessionStore } from '../../state/session';
import { Button, Card, Chip, EmptyState, Line, Pill, SectionHeader, SheetHead } from '../../ui';
import { usePresence } from '../../ui/use-presence';
import type { Tone } from '../../ui';
import { useContactName, useContactOptions } from '../contacts/hooks';
import { EditButton, useEditTap } from '../shared/EditButton';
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
import { contactField } from './contact-field';
import { RecordForm } from './RecordForm';
import type { FieldSpec } from './RecordForm';

const FIELDS: FieldSpec[] = [
  { name: 'vaccineName', label: t('vaccine.name') },
  { name: 'givenOn', label: t('vaccine.givenOn'), type: 'date', half: true },
  { name: 'nextDueOn', label: t('vaccine.nextDueOn'), type: 'date', half: true },
  { name: 'batchNumber', label: t('vaccine.batch') },
  { name: 'note', label: t('vaccine.note') },
];

const BADGE_TONE: Record<'overdue' | 'dueSoon' | 'upcoming', Tone> = {
  overdue: 'overdue',
  dueSoon: 'today',
  upcoming: 'ok',
};

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** `args` of a `vaccination` entry. */
interface VaccinationArgs {
  petId: string;
  species: string;
  recordId?: string;
}

const strings = (draft: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(draft).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );

/** What the form opens with: the record's values, or a new vaccination given today. */
const initialValues = (today: string, record?: StoredRecord): Record<string, string> =>
  record
    ? Object.fromEntries(
        [...FIELDS.map((f) => f.name), 'contactId'].map((k) => [k, text(record.data[k])]),
      )
    : { givenOn: today };

/** The vaccination form as a form-stack body (kind `vaccination`): adds one, or changes `recordId`. */
export function VaccinationFormBody({ entry, cancel, complete }: StackBodyProps) {
  const { petId, species, recordId } = entry.args as unknown as VaccinationArgs;
  const { health } = useServices();
  const householdId = useHouseholdId();
  const contactOptions = useContactOptions();
  const show = useToastStore((s) => s.show);
  const today = useToday();
  const [draft, patch] = useStackDraft(entry.id);
  const values = strings(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const suggestions = vaccineSuggestions(species);
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const fields: FieldSpec[] = [
    ...FIELDS,
    contactField(entry.id, t('vaccine.contact'), contactOptions),
  ];

  const suggest = (name: string, intervalDays: number) =>
    patch({ vaccineName: name, nextDueOn: addDays(values.givenOn || today, intervalDays) });

  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);
  const submit = async () => {
    failure.clear();
    try {
      const name = values.vaccineName ?? '';
      if (edit) {
        await health.edit('vaccination', recordId, values);
        show(t('form.saved', { name }));
        complete({ id: recordId, label: name });
      } else {
        const saved = await health.add('vaccination', householdId, { petId, ...values });
        show(t('form.added', { name }));
        complete({ id: saved.id, label: name });
      }
    } catch (e) {
      if (!(e instanceof InvalidInput)) {
        failure.fail(e);
        return;
      }
      setErrors(errorsFor(e.path, t('form.invalid')));
    }
  };

  const title = edit ? t('vaccine.edit') : t('vaccine.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      {suggestions.length > 0 ? (
        <div className="fld">
          <p className="label">{VACCINE_SUGGESTION_LABEL}</p>
          <div className="tags">
            {suggestions.map((s) => (
              <Chip
                key={s.name}
                pressed={values.vaccineName === s.name}
                onClick={() => suggest(s.name, s.intervalDays)}
              >
                {s.name}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
      <RecordForm
        title={title}
        fields={fields}
        values={values}
        errors={errors}
        onChange={patch}
        onSubmit={() => void saveOnce.once(submit)}
        submitLabel={edit ? t('form.saveChanges') : t('vaccine.add')}
      >
        {failure.view}
      </RecordForm>
    </>
  );
}

/** Vaccinations of one pet: a status pill per record, and an add sheet with species suggestions. */
export function VaccinationsPanel({
  petId,
  species,
  archived = false,
}: {
  petId: string;
  species: string;
  /** An archived pet has no due state: no Overdue or Due-soon pills (SPEC-petcare-003 5.8.5). */
  archived?: boolean;
}) {
  const prefs = useSessionStore((s) => s.preferences);
  const canCreate = useCan('create', 'vaccination');
  const canDelete = useCanDelete('vaccination');
  const removeRecord = useRemoval();
  const today = useToday();
  const list = useHealthList('vaccination', petId);
  const openForm = (record?: StoredRecord) => {
    const opener = claimOpener();
    useFormStackStore.getState().open(
      'vaccination',
      { petId, species, ...(record ? { recordId: record.id } : {}) },
      {
        mode: record ? 'edit' : 'add',
        draft: initialValues(today, record),
        ...(opener ? { opener } : {}),
      },
    );
  };
  const canEdit = useCan('update', 'vaccination');
  const tap = useEditTap();
  const rows = list.data ?? [];
  const presence = usePresence(rows, (v) => v.id);

  return (
    <Card data-area="vax">
      <SectionHeader
        title={t('vaccine.title')}
        {...(canCreate
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('vaccine.addLabel'),
                onClick: () => openForm(),
              },
            }
          : {})}
      />
      {presence.rows.length === 0 ? <EmptyState>{t('empty.vaccines')}</EmptyState> : null}
      {presence.rows.length > 0 ? (
        <ul aria-label={t('vaccine.title')} {...presence.listProps}>
          {presence.rows.map(({ item: v }) => {
            const badge = archived ? 'none' : vaccinationBadge(v, rows, today);
            const name = String(v.data.vaccineName);
            return (
              <Line
                titleProps={canEdit ? tap(name, () => openForm(v)) : undefined}
                key={v.id}
                title={name}
                sub={
                  <>
                    {t('vaccine.given', { date: formatDate(String(v.data.givenOn), prefs) })}
                    {v.data.batchNumber
                      ? ` · ${t('vaccine.batchValue', { batch: String(v.data.batchNumber) })}`
                      : ''}
                    <ContactSuffix id={v.data.contactId} />
                  </>
                }
                aside={
                  badge !== 'none' ? (
                    <Pill tone={BADGE_TONE[badge]}>
                      {t(`vaccine.badge.${badge}`, {
                        date: v.data.nextDueOn
                          ? new Date(`${String(v.data.nextDueOn)}T12:00:00`).toLocaleDateString(
                              undefined,
                              { month: 'short', year: 'numeric' },
                            )
                          : '',
                      })}
                    </Pill>
                  ) : null
                }
                actions={
                  <>
                    {canEdit ? <EditButton name={name} onClick={() => openForm(v)} /> : null}
                    {canDelete(v.createdBy) ? (
                      <Button
                        variant="secondary"
                        aria-label={t('form.deleteLabel', { name })}
                        onClick={() => void removeRecord(v, name)}
                      >
                        {t('form.delete')}
                      </Button>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </ul>
      ) : null}
    </Card>
  );
}

function ContactSuffix({ id }: { id: unknown }) {
  const name = useContactName(id);
  return name ? ` · ${t('vaccine.contactValue', { name })}` : null;
}
