import { useState } from 'react';
import { formatMoney, fromMinor, toMinor } from '@petcare/domain';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import { formatDate } from '../../lib/format';
import { useFormStackStore } from '../../state/form-stack';
import { useSessionStore } from '../../state/session';
import { Button, Disclosure, EmptyState, Icon, Line, SheetHead } from '../../ui';
import { usePresence } from '../../ui/use-presence';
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
  { name: 'visitedOn', label: t('visit.date'), type: 'date' },
  { name: 'reason', label: t('visit.reason') },
  { name: 'findings', label: t('visit.findings') },
  { name: 'diagnosis', label: t('visit.diagnosis') },
  { name: 'treatment', label: t('visit.treatment') },
  { name: 'cost', label: t('visit.cost'), type: 'number', half: true },
  { name: 'followUpOn', label: t('visit.followUp'), type: 'date', half: true },
];

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The cost as typed (major units), for the form. */
const costText = (r: StoredRecord): string =>
  typeof r.data.costMinor === 'number'
    ? String(fromMinor(r.data.costMinor, String(r.data.currency ?? 'USD')))
    : '';

/** `args` of a `visit` entry. */
interface VisitArgs {
  petId: string;
  recordId?: string;
  /** The currency the visit was recorded in (an edit keeps it). */
  currency?: string;
}

const strings = (draft: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(draft).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );

/** What the form opens with: the record's values, or a new visit today. */
const initialValues = (today: string, record?: StoredRecord): Record<string, string> =>
  record
    ? {
        ...Object.fromEntries(
          [...FIELDS.map((f) => f.name), 'contactId'].map((k) => [k, text(record.data[k])]),
        ),
        cost: costText(record),
      }
    : { visitedOn: today };

/** The vet visit form as a form-stack body (kind `visit`): adds one, or changes `recordId`. */
export function VisitFormBody({ entry, cancel, complete }: StackBodyProps) {
  const { petId, recordId, currency: recorded } = entry.args as unknown as VisitArgs;
  const { health } = useServices();
  const householdId = useHouseholdId();
  const prefs = useSessionStore((s) => s.preferences);
  const contactOptions = useContactOptions();
  const show = useToastStore((s) => s.show);
  const today = useToday();
  const [draft, patch] = useStackDraft(entry.id);
  const values = strings(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const fields: FieldSpec[] = [
    ...FIELDS.slice(0, 2),
    contactField(entry.id, t('visit.contact'), contactOptions),
    ...FIELDS.slice(2),
  ];

  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);
  const submit = async () => {
    const { cost, ...rest } = values;
    const amount = cost ? Number(cost) : undefined;
    if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
      setErrors({ cost: t('form.invalid') });
      return;
    }
    failure.clear();
    try {
      const input = (currency: string) => ({
        ...rest,
        ...(amount === undefined ? {} : { costMinor: toMinor(amount, currency), currency }),
      });
      const name = values.reason || formatDate(values.visitedOn ?? today, prefs);
      if (edit) {
        // A visit keeps the currency it was recorded in.
        const currency = recorded || prefs.currency;
        // The cost keys are left out of `input` when empty, and clearing them must be sent.
        await health.edit('vetVisit', recordId, input(currency), ['costMinor', 'currency']);
        show(t('form.saved', { name }));
        complete({ id: recordId, label: name });
      } else {
        const saved = await health.add('vetVisit', householdId, {
          petId,
          ...input(prefs.currency),
        });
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

  const title = edit ? t('visit.edit') : t('visit.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      <RecordForm
        title={title}
        fields={fields}
        values={values}
        errors={errors}
        onChange={patch}
        onSubmit={() => void saveOnce.once(submit)}
        submitLabel={edit ? t('form.saveChanges') : t('visit.add')}
      >
        {failure.view}
      </RecordForm>
    </>
  );
}

function VisitList({ petId }: { petId: string }) {
  const prefs = useSessionStore((s) => s.preferences);
  const canCreate = useCan('create', 'vetVisit');
  const canDelete = useCanDelete('vetVisit');
  const removeRecord = useRemoval();
  const list = useHealthList('vetVisit', petId);
  const today = useToday();
  const openForm = (record?: StoredRecord) => {
    const opener = claimOpener();
    useFormStackStore.getState().open(
      'visit',
      {
        petId,
        ...(record ? { recordId: record.id, currency: text(record.data.currency) } : {}),
      },
      {
        mode: record ? 'edit' : 'add',
        draft: initialValues(today, record),
        ...(opener ? { opener } : {}),
      },
    );
  };
  const canEdit = useCan('update', 'vetVisit');
  const tap = useEditTap();
  const rows = [...(list.data ?? [])].sort((a, b) =>
    String(b.data.visitedOn).localeCompare(String(a.data.visitedOn)),
  );
  const presence = usePresence(rows, (v) => v.id);

  return (
    <>
      {canCreate ? (
        <button type="button" className="linkbtn" onClick={() => openForm()}>
          <Icon name="plus" />
          {t('visit.addLabel')}
        </button>
      ) : null}
      {presence.rows.length === 0 ? <EmptyState>{t('visit.empty')}</EmptyState> : null}
      {presence.rows.length > 0 ? (
        <ul aria-label={t('visit.title')} {...presence.listProps}>
          {presence.rows.map(({ item: v }) => {
            const date = formatDate(String(v.data.visitedOn), prefs);
            const more = [
              v.data.findings ? String(v.data.findings) : '',
              v.data.diagnosis ? t('visit.diagnosisValue', { text: String(v.data.diagnosis) }) : '',
              v.data.treatment ? t('visit.treatmentValue', { text: String(v.data.treatment) }) : '',
              v.data.followUpOn
                ? t('visit.followUpValue', { date: formatDate(String(v.data.followUpOn), prefs) })
                : '',
            ].filter(Boolean);
            const title = v.data.reason ? String(v.data.reason) : date;
            // DEF-084: on a phone the title is the edit target, so its name holds the visible title
            // (WCAG 2.5.3), with the date when the title is not the date.
            const editName = title === date ? date : `${title}, ${date}`;
            return (
              <Line
                titleProps={canEdit ? tap(editName, () => openForm(v)) : undefined}
                key={v.id}
                title={title}
                sub={
                  <>
                    {date}
                    <ContactSuffix id={v.data.contactId} />
                    {more.length > 0 ? <span className="sub2">{more.join(' · ')}</span> : null}
                  </>
                }
                aside={
                  typeof v.data.costMinor === 'number' ? (
                    <span className="amt">
                      {formatMoney(v.data.costMinor, String(v.data.currency ?? prefs.currency))}
                    </span>
                  ) : null
                }
                actions={
                  <>
                    {canEdit ? <EditButton name={date} onClick={() => openForm(v)} /> : null}
                    {canDelete(v.createdBy) ? (
                      <Button
                        variant="secondary"
                        aria-label={t('form.deleteLabel', { name: date })}
                        onClick={() => void removeRecord(v, date)}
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
    </>
  );
}

/** Vet visits of one pet: one card-form disclosure at every width, with its count (SPEC-petcare-003 5.12.1). */
export function VisitsPanel({ petId }: { petId: string }) {
  const list = useHealthList('vetVisit', petId);
  const count = list.data?.length ?? 0;
  return (
    <Disclosure card level={2} area="visits" title={t('visit.title')} count={count}>
      <VisitList petId={petId} />
    </Disclosure>
  );
}

function ContactSuffix({ id }: { id: unknown }) {
  const name = useContactName(id);
  return name ? ` · ${t('visit.contactValue', { name })}` : null;
}
