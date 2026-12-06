import type { StoredRecord } from '../../application/ports/record-store';
import { tn } from '../../i18n/t';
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
 * The choices of a "Part of" or "For" select: Not linked, then the pet's open conditions, plus
 * the one the record already names even when it is resolved. A dangling link is not offered.
 */
export function linkOptions(
  conditions: StoredRecord[],
  current: string,
  noneLabel: string,
): { value: string; label: string }[] {
  const shown = conditions
    .filter((c) => !isResolved(c) || c.id === current)
    .sort((a, b) => String(a.data.name).localeCompare(String(b.data.name)));
  return [
    { value: '', label: noneLabel },
    ...shown.map((c) => ({
      value: c.id,
      label: `${String(c.data.name)} (${conditionKindLabel(c.data.kind)})`,
    })),
  ];
}

/** The value a link select shows: the stored link when it is offered, else Not linked. */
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
