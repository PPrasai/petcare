import type { getEntity, RecordType } from '@petcare/domain';
import { toEnvelope } from '../repositories';
import type { Repositories } from '../repositories';
import type { Mutation } from './sync-types';

/** Checks every reference in `values` (same household, not deleted). Returns the first problem. */
export async function checkReferences(
  tx: Repositories,
  m: Mutation,
  entity: ReturnType<typeof getEntity>,
  values: Record<string, unknown>,
  keys: string[],
): Promise<{ message: string; path: string } | null> {
  for (const [field, refType] of Object.entries(entity.refs)) {
    const value = values[field];
    if (!keys.includes(field) || typeof value !== 'string') continue;
    if (!(await tx.records.existsLive(refType, value, m.householdId))) {
      return { message: `${field} not found in household`, path: `/${field}` };
    }
  }
  // CON-003 2.3 step 3 (v0.5.0): a health link names a condition of the same pet.
  if (
    (m.type === 'symptomEntry' || m.type === 'medication') &&
    keys.includes('conditionId') &&
    typeof values.conditionId === 'string'
  ) {
    const found = await tx.records.find('condition', values.conditionId);
    const petId = found ? toEnvelope('condition', found).data.petId : null;
    if (petId !== values.petId) {
      return { message: 'conditionId belongs to another pet', path: '/conditionId' };
    }
  }
  for (const field of entity.fileRefs) {
    const value = values[field];
    if (!keys.includes(field) || value === null || value === undefined) continue;
    for (const fileId of Array.isArray(value) ? value : [value]) {
      if (typeof fileId === 'string' && !(await tx.sync.liveFile(fileId, m.householdId))) {
        return { message: `${field} file not found in household`, path: `/${field}` };
      }
    }
  }
  if (m.type === 'reminderSnooze' && keys.some((k) => k === 'sourceId' || k === 'sourceType')) {
    const ok = await tx.records.existsLive(
      values.sourceType as RecordType,
      String(values.sourceId),
      m.householdId,
    );
    if (!ok) return { message: 'sourceId not found in household', path: '/sourceId' };
  }
  if (m.type === 'document' && values.linkedRecordType && values.linkedRecordId) {
    const ok = await tx.records.existsLive(
      values.linkedRecordType as RecordType,
      String(values.linkedRecordId),
      m.householdId,
    );
    if (!ok) return { message: 'linkedRecordId not found in household', path: '/linkedRecordId' };
  }
  return null;
}
