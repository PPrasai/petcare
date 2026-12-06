import { getEntity } from '@petcare/domain';
import type { RecordStore, StoredRecord } from './ports/record-store';
import type { RecordType } from '@petcare/domain';
import { InvalidInput } from './pet-service';

/** Drops empty values (undefined, null, empty string) so optional fields stay absent. */
export function withoutEmptyValues(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );
}

/** Validates against the shared schema; throws InvalidInput naming the first bad field. */
export function checkRecord(type: RecordType, data: Record<string, unknown>): void {
  const parsed = getEntity(type).schema.safeParse(data);
  if (!parsed.success) throw new InvalidInput(parsed.error.issues[0]?.path.join('.') ?? '');
}

/** Medication link lists: compared sorted, an absent list equal to `[]` (CON-003 2.5.6). */
const LINK_LISTS: readonly string[] = ['conditionIds', 'symptomIds'];

function comparable(key: string, value: unknown): string {
  // A medication's `conditionId` of null is the same as an absent one (no `{conditionId: null}` per save).
  if (key === 'conditionId' && value === null) return JSON.stringify(undefined);
  if (!LINK_LISTS.includes(key)) return JSON.stringify(value);
  const list = Array.isArray(value) ? [...(value as unknown[])].map(String).sort() : [];
  return JSON.stringify(list);
}

/**
 * What to send to turn `current` into `next` (the whole new record data, empty values already
 * left out): the values that differ, and `null` for a field that is no longer there.
 * With `owned` (the keys the form has), only those keys are compared and sent: a stored key the
 * form does not know (a link added by a newer device) is never nulled or overwritten (CON-003 4).
 */
export function changedFields(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
  owned?: readonly string[],
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const mine = (key: string) => owned === undefined || owned.includes(key);
  for (const [key, value] of Object.entries(next)) {
    if (!mine(key)) continue;
    if (comparable(key, current[key]) !== comparable(key, value)) fields[key] = value;
  }
  for (const key of Object.keys(current)) {
    if (!mine(key)) continue;
    // Lists (attached files) are managed outside the edit forms: absent there means unchanged.
    if (Array.isArray(current[key])) continue;
    if (!(key in next) && current[key] !== null && current[key] !== undefined) fields[key] = null;
  }
  return fields;
}

/** The keys the entity schema of this bundle declares (undefined when it is not an object schema). */
export function declaredKeys(type: RecordType): string[] | undefined {
  const shape = (getEntity(type).schema as { shape?: Record<string, unknown> }).shape;
  return shape ? Object.keys(shape) : undefined;
}

/**
 * Saves an edited record: validates the whole new data, then writes only what changed (so the
 * outbox sends a small update). Nothing is written when nothing changed. `owned` is as in
 * `changedFields`; without it only the keys this bundle's schema declares are compared, so a key
 * from a newer bundle is never nulled.
 */
export async function updateRecord(
  records: RecordStore,
  type: RecordType,
  id: string,
  next: Record<string, unknown>,
  owned?: readonly string[],
): Promise<StoredRecord> {
  const current = await records.get(type, id);
  if (!current || current.deletedAt !== null) throw new InvalidInput('id');
  checkRecord(type, next);
  const fields = changedFields(current.data, next, owned ?? declaredKeys(type));
  // A cleared field is sent as null where the schema allows it, else as an empty string (notes).
  const schema = getEntity(type).schema;
  for (const [key, value] of Object.entries(fields)) {
    if (value === null && !schema.safeParse({ ...next, [key]: null }).success) fields[key] = '';
  }
  return Object.keys(fields).length === 0 ? current : records.update(type, id, fields);
}
