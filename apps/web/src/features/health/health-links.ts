import type { StoredRecord } from '../../application/ports/record-store';
import { t } from '../../i18n/t';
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
export const symptomCountLabel = (n: number): string =>
  n === 1 ? t('condition.symptomCount') : t('condition.symptomCounts', { count: n });

export const medCountLabel = (n: number): string =>
  n === 1 ? t('condition.medCount') : t('condition.medCounts', { count: n });
