import type { StoredRecord } from '../../application/ports/record-store';
import { t, tn } from '../../i18n/t';
import type { PickerOption } from '../../ui';
import { conditionKindLabel } from './condition-kind';

/** Links are optional and may dangle: an id that names no live condition reads as no link. */
export const linkOf = (record: StoredRecord): string | null =>
  typeof record.data.conditionId === 'string' && record.data.conditionId !== ''
    ? record.data.conditionId
    : null;

export const isResolved = (condition: StoredRecord): boolean =>
  typeof condition.data.resolvedOn === 'string';

const newest = (rows: StoredRecord[]): string =>
  rows.reduce(
    (best, r) => (String(r.data.observedAt) > best ? String(r.data.observedAt) : best),
    '',
  );

const byNewest = (a: StoredRecord, b: StoredRecord) =>
  String(b.data.observedAt).localeCompare(String(a.data.observedAt));

export interface JournalGroup {
  condition: StoredRecord;
  symptoms: StoredRecord[];
}

export interface Journal {
  open: JournalGroup[];
  other: StoredRecord[];
  resolved: JournalGroup[];
}

/**
 * The symptoms journal of a pet (SPEC-petcare-003 5.8.1). `null` when no symptom names a live
 * condition: the journal then stays one flat list, newest first.
 */
export function groupJournal(symptoms: StoredRecord[], conditions: StoredRecord[]): Journal | null {
  const live = new Map(conditions.map((c) => [c.id, c]));
  const sorted = [...symptoms].sort(byNewest);
  const members = new Map<string, StoredRecord[]>();
  const other: StoredRecord[] = [];
  for (const s of sorted) {
    const link = linkOf(s);
    if (link !== null && live.has(link)) members.set(link, [...(members.get(link) ?? []), s]);
    else other.push(s);
  }
  if (members.size === 0) return null;
  const groups = [...members].map(([id, rows]) => ({
    condition: live.get(id) as StoredRecord,
    symptoms: rows,
  }));
  return {
    open: groups
      .filter((g) => !isResolved(g.condition))
      .sort((a, b) => newest(b.symptoms).localeCompare(newest(a.symptoms))),
    other,
    resolved: groups
      .filter((g) => isResolved(g.condition))
      .sort((a, b) =>
        String(b.condition.data.resolvedOn).localeCompare(String(a.condition.data.resolvedOn)),
      ),
  };
}

/**
 * The options of a "Part of" picker: the pet's open conditions, plus the one the record already
 * names even when it is resolved. A dangling link is not offered.
 */
export function conditionOptions(conditions: StoredRecord[], current: string): PickerOption[] {
  return conditions
    .filter((c) => !isResolved(c) || c.id === current)
    .sort((a, b) => String(a.data.name).localeCompare(String(b.data.name)))
    .map((c) => ({
      value: c.id,
      label: String(c.data.name),
      detail: conditionKindLabel(c.data.kind),
    }));
}

/**
 * The options of the medication "For" picker (SPEC-petcare-003 5.10.4): the pet's open conditions
 * of any kind, and the symptoms that are unlinked or in an open condition; every option already
 * selected is listed too, even when resolved.
 */
export function forOptions(
  conditions: StoredRecord[],
  symptoms: StoredRecord[],
  selected: string[],
  date: (symptom: StoredRecord) => string,
): PickerOption[] {
  const picked = new Set(selected);
  const live = new Map(conditions.map((c) => [c.id, c]));
  const conditionRows = conditions
    .filter((c) => !isResolved(c) || picked.has(c.id))
    .sort((a, b) => String(a.data.name).localeCompare(String(b.data.name)))
    .map((c) => ({
      value: c.id,
      label: String(c.data.name),
      detail: conditionKindLabel(c.data.kind),
      group: 'conditions',
    }));
  const symptomRows = [...symptoms]
    .filter((s) => {
      const part = live.get(linkOf(s) ?? '');
      return picked.has(s.id) || !part || !isResolved(part);
    })
    .sort((a, b) => byNewest(a, b))
    .map((s) => {
      const part = live.get(linkOf(s) ?? '');
      return {
        value: s.id,
        label: symptomTitle(s),
        detail: part
          ? t('symptom.optionDetail', { date: date(s), issue: String(part.data.name) })
          : date(s),
        group: 'symptoms',
      };
    });
  return [...conditionRows, ...symptomRows];
}

/** The value a single link picker shows: the stored link when it is offered, else Not linked. */
export const shownLink = (options: { value: string }[], stored: string): string =>
  options.some((o) => o.value === stored) ? stored : '';

/** "1 symptom" / "3 symptoms" for the Conditions card. */
export const symptomCountLabel = (n: number): string => tn('condition.symptomCount', n);

export const medCountLabel = (n: number): string => tn('condition.medCount', n);

const isId = (v: unknown): v is string => typeof v === 'string' && v !== '';
const idList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isId) : []);

export interface LiveLinks {
  conditions: StoredRecord[];
  symptoms: StoredRecord[];
}

const liveIds = (rows: StoredRecord[], petId: unknown): Set<string> =>
  new Set(rows.filter((r) => r.deletedAt === null && r.data.petId === petId).map((r) => r.id));

/**
 * What a medication is for (CON-003 2.5.6 Read): its conditions are `conditionIds` when that is
 * non-empty, else `[conditionId]` when that is an id, else none; its symptoms are `symptomIds`.
 * One rule for a record from before v0.7.0, a row with no lists and a legacy write. With `live`
 * (the pet's condition and symptom records) an id that names no live record of the pet reads as
 * no link.
 */
export function forLinks(
  med: StoredRecord,
  live?: LiveLinks,
): { conditionIds: string[]; symptomIds: string[] } {
  const listed = idList(med.data.conditionIds);
  let conditionIds =
    listed.length > 0 ? listed : isId(med.data.conditionId) ? [med.data.conditionId] : [];
  let symptomIds = idList(med.data.symptomIds);
  if (live) {
    const conditions = liveIds(live.conditions, med.data.petId);
    const symptoms = liveIds(live.symptoms, med.data.petId);
    conditionIds = conditionIds.filter((id) => conditions.has(id));
    symptomIds = symptomIds.filter((id) => symptoms.has(id));
  }
  return { conditionIds, symptomIds };
}

/**
 * A medication's effective conditions: its conditions plus the live condition of each live symptom
 * it is for. Derived, never stored; each id once, sorted. `symptoms` and `conditions` are the
 * pet's records.
 */
export function effectiveConditions(
  med: StoredRecord,
  symptoms: StoredRecord[],
  conditions: StoredRecord[],
): string[] {
  const live = { conditions, symptoms };
  const links = forLinks(med, live);
  const liveConditions = liveIds(conditions, med.data.petId);
  const bySymptom = new Map(symptoms.map((s) => [s.id, s]));
  const out = new Set(links.conditionIds);
  for (const id of links.symptomIds) {
    const link = linkOf(bySymptom.get(id) as StoredRecord);
    if (link !== null && liveConditions.has(link)) out.add(link);
  }
  return [...out].sort();
}

/** The first line of a symptom's description: its label wherever it is named. */
export const symptomTitle = (symptom: StoredRecord): string =>
  String(symptom.data.description ?? '').split(/\r?\n/)[0] ?? '';

/**
 * What the "For" picker saves (SPEC-petcare-003 5.10.4): the picked ids split by what they name,
 * each list sorted and without duplicates, and the mirror `conditionId` = the first live condition
 * or null. An id that names no live record is dropped; while a list has not loaded, the ids the
 * medication already stores in it stay (loading must not wipe a link).
 */
export function splitForIds(
  ids: string[],
  conditions: StoredRecord[],
  symptoms: StoredRecord[],
  stored: { conditionIds: string[]; symptomIds: string[] },
  loaded: { conditions: boolean; symptoms: boolean },
): { conditionIds: string[]; symptomIds: string[]; conditionId: string | null } {
  const liveConditions = new Set(conditions.map((c) => c.id));
  const liveSymptoms = new Set(symptoms.map((s) => s.id));
  const conditionIds = new Set<string>();
  const symptomIds = new Set<string>();
  for (const id of ids) {
    if (liveConditions.has(id)) conditionIds.add(id);
    else if (liveSymptoms.has(id)) symptomIds.add(id);
    else if (!loaded.conditions && stored.conditionIds.includes(id)) conditionIds.add(id);
    else if (!loaded.symptoms && stored.symptomIds.includes(id)) symptomIds.add(id);
  }
  const sorted = (set: Set<string>) => [...set].sort();
  const [first] = sorted(conditionIds);
  return {
    conditionIds: sorted(conditionIds),
    symptomIds: sorted(symptomIds),
    conditionId: first ?? null,
  };
}

/**
 * The names a medication is for: its live conditions, then its live symptoms (each by the first
 * line of its description). Read through `forLinks`, never `conditionId` alone (S3-9).
 */
export function forNames(
  med: StoredRecord,
  conditions: StoredRecord[],
  symptoms: StoredRecord[],
): string[] {
  const links = forLinks(med, { conditions, symptoms });
  const byId = new Map([...conditions, ...symptoms].map((r) => [r.id, r]));
  return [
    ...links.conditionIds.map((id) => String(byId.get(id)?.data.name ?? '')),
    ...links.symptomIds.map((id) => symptomTitle(byId.get(id) as StoredRecord)),
  ];
}

/** The live medications that have the condition among their effective conditions. */
export const medsForCondition = (
  conditionId: string,
  medications: StoredRecord[],
  symptoms: StoredRecord[],
  conditions: StoredRecord[],
): StoredRecord[] =>
  medications.filter((m) => effectiveConditions(m, symptoms, conditions).includes(conditionId));

/** The names shown on a line: the first two, then "+{count} more" (SPEC-petcare-003 5.10.4). */
export function namesLine(names: string[]): string {
  const shown =
    names.length > 2
      ? [...names.slice(0, 2), t('picker.more', { count: names.length - 2 })]
      : names;
  return shown.join(', ');
}
