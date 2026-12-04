import { getEntity } from '@petcare/domain';
import type { RecordType } from '@petcare/domain';
import { InvalidInput } from './pet-service';
import type { RecordStore, StoredRecord } from './ports/record-store';
import type { IdGenerator } from './ports/runtime';
import { updateRecord } from './record-checks';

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

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Use cases for a pet's health records: vaccinations, medications and doses, visits, conditions, symptoms. */
export class HealthService {
  constructor(
    private readonly records: RecordStore,
    private readonly ids: IdGenerator = { next: () => crypto.randomUUID() },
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
    const data = Object.fromEntries(Object.entries(input).filter(([, v]) => !isEmpty(v)));
    this.check(type, data);
    return this.records.create(type, householdId, data);
  }

  /** Changes fields of a record; null clears one. The result is validated whole. */
  async update(
    type: HealthType,
    id: string,
    fields: Record<string, unknown>,
  ): Promise<StoredRecord> {
    const current = await this.records.get(type, id);
    if (!current) throw new InvalidInput('id');
    const merged = { ...current.data, ...fields };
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
    const data = Object.fromEntries(Object.entries(input).filter(([, v]) => !isEmpty(v)));
    // Only the keys the form has are compared: a stored key it does not know is left alone.
    const owned = ['petId', ...Object.keys(input), ...alsoOwned];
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
