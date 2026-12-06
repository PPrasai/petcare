import { z } from 'zod';
import { defineEntity } from '../define-entity';
import { note, nullableUuid, scheduleSchema, shortText, uuid } from '../schemas';

const linkIds = z
  .array(uuid)
  .max(50)
  .refine((a) => new Set(a).size === a.length);

export const medicationData = z.strictObject({
  petId: uuid,
  name: shortText,
  dose: z.number().gt(0).nullable().optional(),
  doseUnit: z
    .enum(['mg', 'ml', 'tablet', 'capsule', 'drop', 'puff', 'application', 'other'])
    .nullable()
    .optional(),
  /** The course start and end are schedule.startOn and schedule.endOn. */
  schedule: scheduleSchema,
  prescribedByContactId: nullableUuid.optional(),
  note: note.optional(),
  conditionId: nullableUuid.optional(),
  /** The conditions and symptoms this medication is for (CON-003 v0.7.0). Absent reads as empty. */
  conditionIds: linkIds.optional(),
  symptomIds: linkIds.optional(),
});

export const medication = defineEntity({
  type: 'medication',
  kind: 'mergeable',
  schema: medicationData,
  refs: {
    petId: 'pet',
    prescribedByContactId: 'contact',
    conditionId: 'condition',
    conditionIds: 'condition',
    symptomIds: 'symptomEntry',
  },
  fileRefs: [],
  parent: 'petId',
  dueSource: { kind: 'schedule' },
  indexes: ['petId'],
});

/**
 * CON-003 v0.7.0 section 2.3 step 1b, the one place that sorts and mirrors the medication links.
 * A `conditionId`-only write becomes `conditionIds: [id]` (`[]` for null); each list present is
 * sorted ascending; `conditionId` mirrors the first of `conditionIds`. It never removes a
 * duplicate: the server rejects one as invalid, and the client removes duplicates before the call.
 */
export function normalizeMedicationLinks(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fields };
  if ('conditionId' in out && !('conditionIds' in out)) {
    out.conditionIds = typeof out.conditionId === 'string' ? [out.conditionId] : [];
  }
  for (const key of ['conditionIds', 'symptomIds']) {
    const list = out[key];
    if (Array.isArray(list)) out[key] = [...(list as string[])].sort();
  }
  if (Array.isArray(out.conditionIds)) {
    out.conditionId = (out.conditionIds[0] as string | undefined) ?? null;
  }
  return out;
}
