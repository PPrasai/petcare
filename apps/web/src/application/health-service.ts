import { getEntity, normalizeMedicationLinks } from '@petcare/domain';
import type { RecordType } from '@petcare/domain';
import { InvalidInput } from './pet-service';
import type { RecordStore, StoredRecord } from './ports/record-store';
import type { IdGenerator } from './ports/runtime';
import { declaredKeys, updateRecord } from './record-checks';

export type HealthType =
  | 'vaccination'
  | 'medication'
  | 'medicationDose'
  | 'vetVisit'
  | 'condition'
  | 'symptomEntry'
  | 'careRoutine'
  | 'reminder';

/** The field each type is shown in order of (newest first). */
const ORDER_FIELD: Record<HealthType, string> = {
  vaccination: 'givenOn',
  medication: 'name',
  medicationDose: 'occurrenceAt',
  vetVisit: 'visitedOn',
  condition: 'name',
  symptomEntry: 'observedAt',
  careRoutine: 'title',
  reminder: 'title',
};

const LINK_LISTS = ['conditionIds', 'symptomIds'] as const;

/**
 * The medication write path (CON-003 2.5.6): when a write carries a link list, each list loses its
 * duplicates, then `normalizeMedicationLinks` sorts it and mirrors `conditionId`. A write with no
 * list (the "For" select, `conditionId` only) passes through unchanged: the server translates it.
 */
function withNormalizedLinks(
  type: HealthType,
  data: Record<string, unknown>,
): Record<string, unknown> {
  if (type !== 'medication' || !LINK_LISTS.some((k) => Array.isArray(data[k]))) return data;
  // CON-003 2.5.6 Write: both lists go together (with `conditionId`, mirrored below).
  for (const key of LINK_LISTS) {
    if (!Array.isArray(data[key])) throw new InvalidInput(key);
  }
  const deduped = { ...data };
  for (const key of LINK_LISTS) {
    const list = deduped[key];
    if (Array.isArray(list)) deduped[key] = [...new Set(list as string[])];
  }
  return normalizeMedicationLinks(deduped);
}

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Use cases for a pet's health records: vaccinations, medications and doses, visits, conditions, symptoms. */
export class HealthService {
  constructor(
    private readonly records: RecordStore,
    private readonly ids: IdGenerator,
  ) {}

  /** A pet's records of one type; dated types newest first, named types alphabetical. */
  async list(type: HealthType, householdId: string, petId: string): Promise<StoredRecord[]> {
    const rows = (await this.records.list(type, householdId)).filter(
      (r) => r.deletedAt === null && r.data.petId === petId,
    );
    const field = ORDER_FIELD[type];
    const sign = field === 'name' || field === 'title' ? 1 : -1;
    return rows.sort(
      (a, b) => sign * String(a.data[field] ?? '').localeCompare(String(b.data[field] ?? '')),
    );
  }

  /** Every live record of one type in the household (for example reminders not tied to a pet). */
  async all(type: HealthType, householdId: string): Promise<StoredRecord[]> {
    const rows = (await this.records.list(type, householdId)).filter((r) => r.deletedAt === null);
    return rows.sort((a, b) =>
      String(a.data.title ?? '').localeCompare(String(b.data.title ?? '')),
    );
  }

  /** Creates a record; empty values are left out. Throws InvalidInput naming the bad field. */
  async add(
    type: HealthType,
    householdId: string,
    input: Record<string, unknown>,
  ): Promise<StoredRecord> {
    const data = withNormalizedLinks(
      type,
      Object.fromEntries(Object.entries(input).filter(([, v]) => !isEmpty(v))),
    );
    this.check(type, data);
    return this.records.create(type, householdId, data);
  }

  /**
   * Changes fields of a record; null clears one. The merged result is validated with the keys
   * this bundle does not declare left out (a newer bundle's field must not block this write,
   * UQ-16); only `fields` is sent and every stored field is kept locally.
   */
  async update(
    type: HealthType,
    id: string,
    changes: Record<string, unknown>,
  ): Promise<StoredRecord> {
    const current = await this.records.get(type, id);
    if (!current) throw new InvalidInput('id');
    const fields = withNormalizedLinks(type, changes);
    const declared = declaredKeys(type);
    // Only stored keys this bundle does not declare are left out; the caller's own keys are checked.
    const stored = Object.entries(current.data).filter(
      ([k]) => declared === undefined || declared.includes(k),
    );
    const merged = { ...Object.fromEntries(stored), ...fields };
    this.check(
      type,
      Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null && v !== undefined)),
    );
    return this.records.update(type, id, fields);
  }

  /**
   * Saves an edited record: `input` is the whole new data of the form (empty values leave a field
   * out), `petId` and other fields the form does not show are kept. Only changes are written.
   */
  async edit(
    type: HealthType,
    id: string,
    input: Record<string, unknown>,
    /** Keys the form owns that it leaves out of `input` when empty (so clearing them is sent). */
    alsoOwned: readonly string[] = [],
  ): Promise<StoredRecord> {
    const current = await this.records.get(type, id);
    if (!current) throw new InvalidInput('id');
    const data = withNormalizedLinks(
      type,
      Object.fromEntries(Object.entries(input).filter(([, v]) => !isEmpty(v))),
    );
    // Only the keys the form has are compared: a stored key it does not know is left alone.
    const owned = ['petId', ...Object.keys(input), ...Object.keys(data), ...alsoOwned];
    return updateRecord(this.records, type, id, { petId: current.data.petId, ...data }, owned);
  }

  /**
   * Starts an issue from a symptom: creates the condition and links the symptom to it in one
   * `writeMany` (CON-003 2.5.2), so the condition's create always goes first. Empty values are
   * left out. Throws InvalidInput naming the bad field.
   */
  async startIssue(
    householdId: string,
    petId: string,
    symptomId: string,
    input: Record<string, unknown>,
  ): Promise<string> {
    const data = {
      petId,
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => !isEmpty(v))),
    };
    this.check('condition', data);
    const id = this.ids.next();
    await this.records.writeMany(householdId, [
      { op: 'create', type: 'condition', id, data },
      { op: 'update', type: 'symptomEntry', id: symptomId, fields: { conditionId: id } },
    ]);
    return id;
  }

  remove(type: HealthType, id: string): Promise<void> {
    return this.records.remove(type, id);
  }

  /** Logs one scheduled dose as given (now) or skipped. */
  logDose(
    householdId: string,
    medication: StoredRecord,
    occurrenceAt: string,
    skipped: boolean,
    now: Date,
  ): Promise<StoredRecord> {
    return this.add('medicationDose', householdId, {
      medicationId: medication.id,
      petId: medication.data.petId,
      occurrenceAt,
      givenAt: now.toISOString(),
      skipped,
    });
  }

  private check(type: RecordType, data: Record<string, unknown>): void {
    const parsed = getEntity(type).schema.safeParse(data);
    if (!parsed.success) throw new InvalidInput(parsed.error.issues[0]?.path.join('.') ?? '');
  }
}
