import { useState } from 'react';
import type { ReactNode } from 'react';
import { instantToLocalDate } from '@petcare/domain';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { formatDate } from '../../lib/format';
import { useSessionStore } from '../../state/session';
import { Button, Card, Disclosure, EmptyState, Line, SectionHeader } from '../../ui';
import { EditButton, useEditTap } from '../shared/EditButton';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useRemoval } from '../shared/removal';
import { useSaveFailure } from '../shared/save-failure';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { conditionKindLabel } from './condition-kind';
import {
  groupJournal,
  isResolved,
  linkOf,
  linkOptions,
  medCountLabel,
  shownLink,
  symptomCountLabel,
} from './health-links';
import type { JournalGroup } from './health-links';
import { useResolveCondition } from './ResolveFlow';
import { errorsFor, useHealthList } from './hooks';
import { RecordForm, RecordSheet } from './RecordForm';
import type { FieldSpec } from './RecordForm';

const severity = (): { value: string; label: string }[] => [
  { value: '', label: '' },
  ...(['mild', 'moderate', 'severe'] as const).map((s) => ({
    value: s,
    label: t(`severity.${s}` as MessageKey),
  })),
];

const CONDITION_FIELDS: FieldSpec[] = [
  {
    name: 'kind',
    label: t('condition.kind'),
    type: 'select',
    options: (['issue', 'allergy', 'chronic', 'other'] as const).map((k) => ({
      value: k,
      label: t(`condition.kind.${k}` as MessageKey),
    })),
  },
  { name: 'name', label: t('condition.name') },
  { name: 'severity', label: t('condition.severity'), type: 'select', options: severity() },
  { name: 'diagnosedOn', label: t('condition.diagnosedOn'), type: 'date' },
  { name: 'note', label: t('condition.note') },
];

const SYMPTOM_FIELDS: FieldSpec[] = [
  { name: 'observedAt', label: t('symptom.when'), type: 'datetime-local' },
  { name: 'description', label: t('symptom.description') },
  { name: 'severity', label: t('symptom.severity'), type: 'select', options: severity() },
];

const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The condition form: adds one, or with `record` changes that one. */
function ConditionForm({
  petId,
  record,
  fromSymptom,
  onClose,
}: {
  petId: string;
  record?: StoredRecord;
  /** Start an issue: the symptom to turn into an issue and link (SPEC-petcare-003 5.8.1). */
  fromSymptom?: StoredRecord;
  onClose: () => void;
}) {
  const { health } = useServices();
  const householdId = useHouseholdId();
  const tz = useSessionStore((s) => s.preferences.timeZone);
  const show = useToastStore((s) => s.show);
  const [values, setValues] = useState<Record<string, string>>(
    record
      ? Object.fromEntries(CONDITION_FIELDS.map((f) => [f.name, text(record.data[f.name])]))
      : fromSymptom
        ? {
            kind: 'issue',
            name: text(fromSymptom.data.description).split(/\r?\n/)[0]?.slice(0, 200) ?? '',
            diagnosedOn: instantToLocalDate(Date.parse(text(fromSymptom.data.observedAt)), tz),
          }
        : { kind: 'allergy' },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const failure = useSaveFailure();
  const submit = async () => {
    failure.clear();
    try {
      if (record) {
        await health.edit('condition', record.id, {
          ...values,
          // Resolving is a separate action; an edit leaves it as it is.
          resolvedOn: record.data.resolvedOn,
        });
        show(t('form.saved', { name: values.name ?? '' }));
      } else if (fromSymptom) {
        await health.startIssue(householdId, petId, fromSymptom.id, values);
        show(t('form.added', { name: values.name ?? '' }));
      } else {
        await health.add('condition', householdId, { petId, ...values });
        show(t('form.added', { name: values.name ?? '' }));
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
    <RecordForm
      title={record ? t('condition.edit') : t('condition.add')}
      fields={CONDITION_FIELDS}
      values={values}
      errors={errors}
      onChange={setValues}
      onSubmit={() => void submit()}
      submitLabel={record ? t('form.saveChanges') : t('condition.add')}
    >
      {failure.view}
    </RecordForm>
  );
}

/** An instant as the value of a datetime-local field (the device's own time). */
const localInstant = (iso: unknown): string => {
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return '';
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** The symptom form: adds one, or with `record` changes that one. */
function SymptomForm({
  petId,
  record,
  onClose,
}: {
  petId: string;
  record?: StoredRecord;
  onClose: () => void;
}) {
  const { health } = useServices();
  const householdId = useHouseholdId();
  const show = useToastStore((s) => s.show);
  const conditions = useHealthList('condition', petId);
  const [values, setValues] = useState<Record<string, string>>(
    record
      ? {
          observedAt: localInstant(record.data.observedAt),
          description: text(record.data.description),
          severity: text(record.data.severity),
          conditionId: text(record.data.conditionId),
        }
      : { observedAt: nowLocal() },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const failure = useSaveFailure();
  // "Part of" is optional: Not linked is the default, and a link to a condition that is gone
  // shows (and saves) as Not linked.
  const options = linkOptions(
    conditions.data ?? [],
    text(record?.data.conditionId),
    t('symptom.conditionNone'),
  );
  // Until the conditions are loaded the stored link stands: "no match" must not wipe it.
  const link = conditions.isSuccess
    ? shownLink(options, values.conditionId ?? '')
    : (values.conditionId ?? '');
  const fields: FieldSpec[] = [
    ...SYMPTOM_FIELDS,
    { name: 'conditionId', label: t('symptom.condition'), type: 'select', options },
  ];
  const submit = async () => {
    failure.clear();
    try {
      const input = {
        ...values,
        conditionId: link,
        observedAt: values.observedAt ? new Date(values.observedAt).toISOString() : '',
      };
      if (record) {
        await health.edit('symptomEntry', record.id, input);
        show(t('form.saved', { name: values.description ?? '' }));
      } else {
        await health.add('symptomEntry', householdId, { petId, ...input });
        show(t('form.added', { name: values.description ?? '' }));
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
    <RecordForm
      title={record ? t('symptom.edit') : t('symptom.add')}
      fields={fields}
      values={{ ...values, conditionId: link }}
      errors={errors}
      onChange={setValues}
      onSubmit={() => void submit()}
      submitLabel={record ? t('form.saveChanges') : t('symptom.add')}
    >
      {failure.view}
    </RecordForm>
  );
}

/** Conditions and allergies of one pet: active first, then resolved ones. */
export function ConditionsPanel({ petId }: { petId: string }) {
  const prefs = useSessionStore((s) => s.preferences);
  const canCreate = useCan('create', 'condition');
  const canResolve = useCan('update', 'condition');
  const canEdit = canResolve;
  const tap = useEditTap();
  const canDelete = useCanDelete('condition');
  const removeRecord = useRemoval();
  const conditions = useHealthList('condition', petId);
  const symptoms = useHealthList('symptomEntry', petId);
  const medications = useHealthList('medication', petId);
  const { resolve, dialog } = useResolveCondition(petId);
  const [sheet, setSheet] = useState<{ record?: StoredRecord } | null>(null);
  const all = conditions.data ?? [];
  const rows = [...all.filter((c) => !isResolved(c)), ...all.filter(isResolved)];
  const countFor = (list: StoredRecord[] | undefined, id: string) =>
    (list ?? []).filter((r) => linkOf(r) === id).length;

  return (
    <Card data-area="cond">
      <SectionHeader
        title={t('condition.title')}
        {...(canCreate
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('condition.addLabel'),
                onClick: () => setSheet({}),
              },
            }
          : {})}
      />
      {rows.length === 0 ? <EmptyState>{t('condition.empty')}</EmptyState> : null}
      {rows.length > 0 ? (
        <ul aria-label={t('condition.title')}>
          {rows.map((c) => {
            const name = String(c.data.name);
            const resolved = typeof c.data.resolvedOn === 'string' ? c.data.resolvedOn : null;
            const symptomCount = countFor(symptoms.data, c.id);
            const medCount = countFor(medications.data, c.id);
            const sub = [
              conditionKindLabel(c.data.kind) +
                (c.data.severity
                  ? ` · ${t(`severity.${String(c.data.severity)}` as MessageKey)}`
                  : ''),
              resolved ? t('condition.resolvedOn', { date: formatDate(resolved, prefs) }) : '',
              symptomCount > 0 ? symptomCountLabel(symptomCount) : '',
              medCount > 0 ? medCountLabel(medCount) : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <Line
                titleProps={(() => {
                  const edit = canEdit ? tap(name, () => setSheet({ record: c })) : undefined;
                  return { tabIndex: -1, ...edit, 'data-condition-focus': c.id };
                })()}
                key={c.id}
                title={name}
                sub={sub}
                actions={
                  <>
                    {!resolved && canResolve ? (
                      <button
                        type="button"
                        className="linkbtn"
                        aria-label={t('condition.resolveLabel', { name })}
                        onClick={() => void resolve(c)}
                      >
                        {t('condition.resolve')}
                      </button>
                    ) : null}
                    {canEdit ? (
                      <EditButton name={name} onClick={() => setSheet({ record: c })} />
                    ) : null}
                    {canDelete(c.createdBy) ? (
                      <Button
                        variant="secondary"
                        aria-label={t('form.deleteLabel', { name })}
                        onClick={() => void removeRecord(c, name)}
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
      {dialog}
      <RecordSheet
        open={sheet !== null}
        title={sheet?.record ? t('condition.edit') : t('condition.add')}
        onClose={() => setSheet(null)}
      >
        <ConditionForm
          petId={petId}
          {...(sheet?.record ? { record: sheet.record } : {})}
          onClose={() => setSheet(null)}
        />
      </RecordSheet>
    </Card>
  );
}

/** A journal group heading: the name and, for an open issue, "Mark resolved" at the end. */
function GroupHeading({
  children,
  action,
  id,
}: {
  children: string;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="jh">
      <h3 tabIndex={-1} data-condition-focus={id}>
        {children}
      </h3>
      {action}
    </div>
  );
}

/** The symptoms journal of one pet: newest first, grouped by condition once a link exists. */
export function SymptomsPanel({ petId }: { petId: string }) {
  const prefs = useSessionStore((s) => s.preferences);
  const canLog = useCan('create', 'symptomEntry');
  const canEdit = useCan('update', 'symptomEntry');
  const canStart = useCan('create', 'condition') && canEdit;
  const canResolve = useCan('update', 'condition');
  const tap = useEditTap();
  const canDelete = useCanDelete('symptomEntry');
  const removeRecord = useRemoval();
  const symptoms = useHealthList('symptomEntry', petId);
  const conditions = useHealthList('condition', petId);
  const { resolve, dialog } = useResolveCondition(petId);
  const [sheet, setSheet] = useState<{ record?: StoredRecord } | null>(null);
  const [issueFrom, setIssueFrom] = useState<StoredRecord | null>(null);
  const rows = [...(symptoms.data ?? [])].sort((a, b) =>
    String(b.data.observedAt).localeCompare(String(a.data.observedAt)),
  );
  const journal = groupJournal(rows, conditions.data ?? []);
  const liveIds = new Set((conditions.data ?? []).map((c) => c.id));

  const line = (s: StoredRecord) => {
    const date = formatDate(String(s.data.observedAt), prefs);
    const link = linkOf(s);
    const description = String(s.data.description);
    return (
      <Line
        titleProps={canEdit ? tap(date, () => setSheet({ record: s })) : undefined}
        key={s.id}
        title={description}
        sub={
          date +
          (s.data.severity ? ` · ${t(`severity.${String(s.data.severity)}` as MessageKey)}` : '')
        }
        actions={
          <>
            {canStart && (link === null || !liveIds.has(link)) ? (
              <button
                type="button"
                className="linkbtn"
                aria-label={t('symptom.startIssueLabel', { description })}
                onClick={() => setIssueFrom(s)}
              >
                {t('symptom.startIssue')}
              </button>
            ) : null}
            {canEdit ? <EditButton name={date} onClick={() => setSheet({ record: s })} /> : null}
            {canDelete(s.createdBy) ? (
              <Button
                variant="secondary"
                aria-label={t('form.deleteLabel', { name: date })}
                onClick={() => void removeRecord(s, date)}
              >
                {t('form.delete')}
              </Button>
            ) : null}
          </>
        }
      />
    );
  };

  const group = (g: JournalGroup, open: boolean) => {
    const name = String(g.condition.data.name);
    return (
      <div key={g.condition.id}>
        <GroupHeading
          id={g.condition.id}
          action={
            open && canResolve ? (
              <button
                type="button"
                className="linkbtn"
                aria-label={t('condition.resolveLabel', { name })}
                onClick={() => void resolve(g.condition)}
              >
                {t('condition.resolve')}
              </button>
            ) : undefined
          }
        >
          {name}
        </GroupHeading>
        <ul aria-label={name}>{g.symptoms.map(line)}</ul>
      </div>
    );
  };

  const resolvedCount = journal?.resolved.reduce((n, g) => n + g.symptoms.length, 0) ?? 0;

  return (
    <Card data-area="sym">
      <SectionHeader
        title={t('symptom.title')}
        {...(canLog
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('symptom.addLabel'),
                onClick: () => setSheet({}),
              },
            }
          : {})}
      />
      {rows.length === 0 ? <EmptyState>{t('symptom.empty')}</EmptyState> : null}
      {rows.length > 0 && journal === null ? (
        <ul aria-label={t('symptom.title')}>{rows.map(line)}</ul>
      ) : null}
      {journal !== null ? (
        <>
          {journal.open.map((g) => group(g, true))}
          {journal.other.length > 0 ? (
            <div>
              <GroupHeading>{t('symptom.otherGroup')}</GroupHeading>
              <ul aria-label={t('symptom.otherGroup')}>{journal.other.map(line)}</ul>
            </div>
          ) : null}
          {journal.resolved.length > 0 ? (
            <Disclosure
              title={t('symptom.resolvedGroup')}
              hint={t('symptom.resolvedHint', { count: resolvedCount })}
              defaultOpen={false}
            >
              {journal.resolved.map((g) => group(g, false))}
            </Disclosure>
          ) : null}
        </>
      ) : null}
      {dialog}
      <RecordSheet
        open={sheet !== null}
        title={sheet?.record ? t('symptom.edit') : t('symptom.add')}
        onClose={() => setSheet(null)}
      >
        <SymptomForm
          petId={petId}
          {...(sheet?.record ? { record: sheet.record } : {})}
          onClose={() => setSheet(null)}
        />
      </RecordSheet>
      <RecordSheet
        open={issueFrom !== null}
        title={t('condition.add')}
        onClose={() => setIssueFrom(null)}
      >
        {issueFrom ? (
          <ConditionForm petId={petId} fromSymptom={issueFrom} onClose={() => setIssueFrom(null)} />
        ) : null}
      </RecordSheet>
    </Card>
  );
}
