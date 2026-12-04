import { useState } from 'react';
import { VACCINE_SUGGESTION_LABEL, vaccineSuggestions } from '@petcare/domain';
import { addDays, vaccinationBadge } from '../../application/health-logic';
import type { StoredRecord } from '../../application/ports/record-store';
import { InvalidInput } from '../../application/pet-service';
import { t } from '../../i18n/t';
import { formatDate } from '../../lib/format';
import { useSessionStore } from '../../state/session';
import { Button, Card, Chip, EmptyState, Line, Pill, SectionHeader } from '../../ui';
import type { Tone } from '../../ui';
import { useContactName, useContactOptions } from '../contacts/hooks';
import { EditButton, useEditTap } from '../shared/EditButton';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useRemoval } from '../shared/removal';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { errorsFor, useHealthList, useToday } from './hooks';
import { RecordForm, RecordSheet } from './RecordForm';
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

/** The vaccination form: adds one, or with `record` changes that one. */
function VaccinationForm({
  petId,
  species,
  record,
  onClose,
}: {
  petId: string;
  species: string;
  record?: StoredRecord;
  onClose: () => void;
}) {
  const { health } = useServices();
  const householdId = useHouseholdId();
  const contactOptions = useContactOptions();
  const show = useToastStore((s) => s.show);
  const today = useToday();
  const [values, setValues] = useState<Record<string, string>>(
    record
      ? Object.fromEntries(
          [...FIELDS.map((f) => f.name), 'contactId'].map((k) => [k, text(record.data[k])]),
        )
      : { givenOn: today },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const suggestions = vaccineSuggestions(species);
  const fields: FieldSpec[] = [
    ...FIELDS,
    { name: 'contactId', label: t('vaccine.contact'), type: 'select', options: contactOptions },
  ];

  const suggest = (name: string, intervalDays: number) =>
    setValues((v) => ({
      ...v,
      vaccineName: name,
      nextDueOn: addDays(v.givenOn || today, intervalDays),
    }));

  const failure = useSaveFailure();
  const submit = async () => {
    failure.clear();
    try {
      if (record) {
        await health.edit('vaccination', record.id, values);
        show(t('form.saved', { name: values.vaccineName ?? '' }));
      } else {
        await health.add('vaccination', householdId, { petId, ...values });
        show(t('form.added', { name: values.vaccineName ?? '' }));
      }
      onClose();
    } catch (e) {
      if (!(e instanceof InvalidInput)) {
        failure.fail(e);
        return;
      }
      setErrors(errorsFor(e.path, t('form.invalid')));
    }
  };

  return (
    <>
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
        title={record ? t('vaccine.edit') : t('vaccine.add')}
        fields={fields}
        values={values}
        errors={errors}
        onChange={setValues}
        onSubmit={() => void submit()}
        submitLabel={record ? t('form.saveChanges') : t('vaccine.add')}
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
  const [sheet, setSheet] = useState<{ record?: StoredRecord } | null>(null);
  const canEdit = useCan('update', 'vaccination');
  const tap = useEditTap();
  const rows = list.data ?? [];

  return (
    <Card data-area="vax">
      <SectionHeader
        title={t('vaccine.title')}
        {...(canCreate
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('vaccine.addLabel'),
                onClick: () => setSheet({}),
              },
            }
          : {})}
      />
      {rows.length === 0 ? <EmptyState>{t('empty.vaccines')}</EmptyState> : null}
      {rows.length > 0 ? (
        <ul aria-label={t('vaccine.title')}>
          {rows.map((v) => {
            const badge = archived ? 'none' : vaccinationBadge(v, rows, today);
            const name = String(v.data.vaccineName);
            return (
              <Line
                titleProps={canEdit ? tap(name, () => setSheet({ record: v })) : undefined}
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
                    {canEdit ? (
                      <EditButton name={name} onClick={() => setSheet({ record: v })} />
                    ) : null}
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
      <RecordSheet
        open={sheet !== null}
        title={sheet?.record ? t('vaccine.edit') : t('vaccine.add')}
        onClose={() => setSheet(null)}
      >
        <VaccinationForm
          petId={petId}
          species={species}
          {...(sheet?.record ? { record: sheet.record } : {})}
          onClose={() => setSheet(null)}
        />
      </RecordSheet>
    </Card>
  );
}

function ContactSuffix({ id }: { id: unknown }) {
  const name = useContactName(id);
  return name ? ` · ${t('vaccine.contactValue', { name })}` : null;
}
