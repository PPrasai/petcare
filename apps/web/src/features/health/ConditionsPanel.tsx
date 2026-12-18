import { useState } from 'react';
import type { ReactNode } from 'react';
import { instantToLocalDate } from '@petcare/domain';
import { InvalidInput } from '../../application/pet-service';
import type { StoredRecord } from '../../application/ports/record-store';
import { t, tn } from '../../i18n/t';
import type { MessageKey } from '../../i18n/en';
import { formatDate } from '../../lib/format';
import { useFormStackStore } from '../../state/form-stack';
import { useSessionStore } from '../../state/session';
import { Button, Card, Disclosure, EmptyState, Line, SectionHeader, SheetHead } from '../../ui';
import { usePresence } from '../../ui/use-presence';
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
import { conditionKindLabel } from './condition-kind';
import { symptomDraft } from './drafts';
import {
  conditionOptions,
  groupJournal,
  isResolved,
  linkOf,
  medCountLabel,
  medsForCondition,
  shownLink,
  symptomCountLabel,
} from './health-links';
import type { JournalGroup } from './health-links';
import { useResolveCondition } from './ResolveFlow';
import { errorsFor, useHealthList } from './hooks';
import { RecordForm } from './RecordForm';
import type { FieldSpec } from './RecordForm';

const severity = (): { value: string; label: string }[] => [
  { value: '', label: t('petForm.unspecified') },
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

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const strings = (draft: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(draft).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );

/** `args` of a `condition` entry. */
interface ConditionArgs {
  petId: string;
  recordId?: string;
  /** Start an issue: the symptom to turn into an issue and link (SPEC-petcare-003 5.8.1). */
  fromSymptomId?: string;
  /** An edit leaves the day it was resolved as it is. */
  resolvedOn?: string;
}

/** What the condition form opens with: a record's values, a symptom's, or a new allergy. */
const conditionDraft = (
  tz: string,
  record?: StoredRecord,
  fromSymptom?: StoredRecord,
): Record<string, string> =>
  record
    ? Object.fromEntries(CONDITION_FIELDS.map((f) => [f.name, text(record.data[f.name])]))
    : fromSymptom
      ? {
          kind: 'issue',
          name: text(fromSymptom.data.description).split(/\r?\n/)[0]?.slice(0, 200) ?? '',
          diagnosedOn: instantToLocalDate(Date.parse(text(fromSymptom.data.observedAt)), tz),
        }
      : { kind: 'allergy' };

/** The condition form as a form-stack body (kind `condition`): adds, starts an issue, or changes one. */
export function ConditionFormBody({ entry, cancel, complete }: StackBodyProps) {
  const { petId, recordId, fromSymptomId, resolvedOn } = entry.args as unknown as ConditionArgs;
  const { health } = useServices();
  const householdId = useHouseholdId();
  const show = useToastStore((s) => s.show);
  const [draft, patch] = useStackDraft(entry.id);
  const values = strings(draft);
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);
  const submit = async () => {
    failure.clear();
    const name = values.name ?? '';
    try {
      let id: string;
      if (edit) {
        await health.edit('condition', recordId, {
          ...values,
          // Resolving is a separate action; an edit leaves it as it is.
          resolvedOn,
        });
        show(t('form.saved', { name }));
        id = recordId;
      } else if (fromSymptomId) {
        id = await health.startIssue(householdId, petId, fromSymptomId, values);
        show(t('form.added', { name }));
      } else {
        id = (await health.add('condition', householdId, { petId, ...values })).id;
        show(t('form.added', { name }));
      }
      complete({ id, label: name });
    } catch (e) {
      if (!(e instanceof InvalidInput)) {
        failure.fail(e);
        return;
      }
      setErrors(errorsFor(e.path, t('form.invalid')));
    }
  };
  const title = edit ? t('condition.edit') : t('condition.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      <RecordForm
        title={title}
        fields={CONDITION_FIELDS}
        values={values}
        errors={errors}
        onChange={patch}
        onSubmit={() => void saveOnce.once(submit)}
        submitLabel={edit ? t('form.saveChanges') : t('condition.add')}
        {...(entry.returnTo ? { onCancel: cancel } : {})}
      >
        {failure.view}
      </RecordForm>
    </>
  );
}

/** `args` of a `symptom` entry. */
interface SymptomArgs {
  petId: string;
  recordId?: string;
}

/** The symptom form as a form-stack body (kind `symptom`): adds one, or changes `recordId`. */
export function SymptomFormBody({ entry, cancel, complete }: StackBodyProps) {
  const { petId, recordId } = entry.args as unknown as SymptomArgs;
  const { health } = useServices();
  const householdId = useHouseholdId();
  const show = useToastStore((s) => s.show);
  const conditions = useHealthList('condition', petId);
  const [draft, patch] = useStackDraft(entry.id);
  const values = strings(draft);
  const edit = entry.mode === 'edit' && recordId !== undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const failure = useSaveFailure();
  const saveOnce = useSaveOnce(entry.id);
  // "Part of" is optional: Not linked is the default, and a link to a condition that is gone
  // shows (and saves) as Not linked.
  const options = conditionOptions(conditions.data ?? [], values.conditionId ?? '');
  // Until the conditions are loaded (and while a new one is being fetched) the stored link stands:
  // "no match" must not wipe it.
  const settled = conditions.isSuccess && !conditions.isFetching;
  const link = settled ? shownLink(options, values.conditionId ?? '') : (values.conditionId ?? '');
  const fields: FieldSpec[] = [
    ...SYMPTOM_FIELDS,
    {
      name: 'conditionId',
      label: t('symptom.condition'),
      type: 'picker',
      picker: {
        options,
        noneLabel: t('symptom.conditionNone'),
        emptyText: t('condition.pickEmpty'),
        focusKey: `${entry.id}:conditionId`,
        loading: !settled,
        addNew: [
          {
            thing: t('picker.thing.issue'),
            onAdd: (query) => {
              useFormStackStore.getState().open(
                'condition',
                { petId },
                {
                  draft: { kind: 'issue', ...(query.trim() ? { name: query.trim() } : {}) },
                  returnTo: { entryId: entry.id, field: 'conditionId', multiple: false },
                },
              );
            },
          },
        ],
      },
    },
  ];
  const submit = async () => {
    failure.clear();
    try {
      const input = {
        ...values,
        conditionId: link,
        observedAt: values.observedAt ? new Date(values.observedAt).toISOString() : '',
      };
      const name = values.description ?? '';
      if (edit) {
        await health.edit('symptomEntry', recordId, input);
        show(t('form.saved', { name }));
        complete({ id: recordId, label: name });
      } else {
        const saved = await health.add('symptomEntry', householdId, { petId, ...input });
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
  const title = edit ? t('symptom.edit') : t('symptom.add');
  return (
    <>
      <SheetHead title={title} onClose={cancel} />
      <RecordForm
        title={title}
        fields={fields}
        values={{ ...values, conditionId: link }}
        errors={errors}
        onChange={patch}
        onSubmit={() => void saveOnce.once(submit)}
        submitLabel={edit ? t('form.saveChanges') : t('symptom.add')}
        {...(entry.returnTo ? { onCancel: cancel } : {})}
      >
        {failure.view}
      </RecordForm>
    </>
  );
}

function openConditionForm(
  petId: string,
  tz: string,
  record?: StoredRecord,
  fromSymptom?: StoredRecord,
) {
  const opener = claimOpener();
  useFormStackStore.getState().open(
    'condition',
    {
      petId,
      ...(record ? { recordId: record.id } : {}),
      ...(record && typeof record.data.resolvedOn === 'string'
        ? { resolvedOn: record.data.resolvedOn }
        : {}),
      ...(fromSymptom ? { fromSymptomId: fromSymptom.id } : {}),
    },
    {
      mode: record ? 'edit' : 'add',
      draft: conditionDraft(tz, record, fromSymptom),
      ...(opener ? { opener } : {}),
    },
  );
}

function openSymptomForm(petId: string, record?: StoredRecord) {
  const opener = claimOpener();
  useFormStackStore.getState().open(
    'symptom',
    { petId, ...(record ? { recordId: record.id } : {}) },
    {
      mode: record ? 'edit' : 'add',
      draft: symptomDraft(record),
      ...(opener ? { opener } : {}),
    },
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
  const tz = useSessionStore((s) => s.preferences.timeZone);
  const all = conditions.data ?? [];
  const rows = [...all.filter((c) => !isResolved(c)), ...all.filter(isResolved)];
  const presence = usePresence(rows, (c) => c.id);
  // A medication counts once for each of its effective conditions (SPEC-petcare-003 5.10.4, S3-9).
  const medCountOf = (id: string) =>
    medsForCondition(id, medications.data ?? [], symptoms.data ?? [], all).length;
  const symptomCountOf = (id: string) =>
    (symptoms.data ?? []).filter((r) => linkOf(r) === id).length;

  return (
    <Card data-area="cond">
      <SectionHeader
        title={t('condition.title')}
        {...(canCreate
          ? {
              action: {
                label: t('ui.add'),
                ariaLabel: t('condition.addLabel'),
                onClick: () => openConditionForm(petId, tz),
              },
            }
          : {})}
      />
      {presence.rows.length === 0 ? <EmptyState>{t('condition.empty')}</EmptyState> : null}
      {presence.rows.length > 0 ? (
        <ul aria-label={t('condition.title')} {...presence.listProps}>
          {presence.rows.map(({ item: c }) => {
            const name = String(c.data.name);
            const resolved = typeof c.data.resolvedOn === 'string' ? c.data.resolvedOn : null;
            const symptomCount = symptomCountOf(c.id);
            const medCount = medCountOf(c.id);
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
                  const edit = canEdit
                    ? tap(name, () => openConditionForm(petId, tz, c))
                    : undefined;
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
                      <EditButton name={name} onClick={() => openConditionForm(petId, tz, c)} />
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

/** A symptom list whose removed rows leave (SPEC-petcare-003 5.12.4). */
function SymptomList({
  label,
  rows,
  line,
}: {
  label: string;
  rows: StoredRecord[];
  line: (s: StoredRecord) => ReactNode;
}) {
  const presence = usePresence(rows, (s) => s.id);
  return (
    <ul aria-label={label} {...presence.listProps}>
      {presence.rows.map(({ item }) => line(item))}
    </ul>
  );
}

/**
 * The journal's open issues: a resolved one leaves this group. The wrapper adds no box of its own,
 * so the groups lay out as before.
 */
function OpenGroups({
  groups,
  render,
}: {
  groups: JournalGroup[];
  render: (group: JournalGroup) => ReactNode;
}) {
  const presence = usePresence(groups, (g) => g.condition.id);
  return (
    <div style={{ display: 'contents' }} {...presence.listProps}>
      {presence.rows.map(({ item }) => render(item))}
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
  const medications = useHealthList('medication', petId);
  const tz = useSessionStore((s) => s.preferences.timeZone);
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
        // DEF-084: the name holds the visible title (the description), WCAG 2.5.3.
        titleProps={
          canEdit ? tap(`${description}, ${date}`, () => openSymptomForm(petId, s)) : undefined
        }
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
                onClick={() => openConditionForm(petId, tz, undefined, s)}
              >
                {t('symptom.startIssue')}
              </button>
            ) : null}
            {canEdit ? <EditButton name={date} onClick={() => openSymptomForm(petId, s)} /> : null}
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

  // Under each group's heading: the medications that have it as an effective condition (Q3).
  const groupMeds = (conditionId: string) => {
    const meds = medsForCondition(
      conditionId,
      medications.data ?? [],
      symptoms.data ?? [],
      conditions.data ?? [],
    );
    return meds.length > 0 ? (
      <p className="muted">
        {t('med.groupLine', { names: meds.map((m) => String(m.data.name)).join(', ') })}
      </p>
    ) : null;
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
        {groupMeds(g.condition.id)}
        <SymptomList label={name} rows={g.symptoms} line={line} />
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
                onClick: () => openSymptomForm(petId),
              },
            }
          : {})}
      />
      {rows.length === 0 ? <EmptyState>{t('symptom.empty')}</EmptyState> : null}
      {rows.length > 0 && journal === null ? (
        <SymptomList label={t('symptom.title')} rows={rows} line={line} />
      ) : null}
      {journal !== null ? (
        <>
          <OpenGroups groups={journal.open} render={(g) => group(g, true)} />
          {journal.other.length > 0 ? (
            <div>
              <GroupHeading>{t('symptom.otherGroup')}</GroupHeading>
              <SymptomList label={t('symptom.otherGroup')} rows={journal.other} line={line} />
            </div>
          ) : null}
          {journal.resolved.length > 0 ? (
            <Disclosure
              title={t('symptom.resolvedGroup')}
              hint={tn('symptom.resolvedHint', resolvedCount)}
              defaultOpen={false}
            >
              {journal.resolved.map((g) => group(g, false))}
            </Disclosure>
          ) : null}
        </>
      ) : null}
      {dialog}
    </Card>
  );
}
