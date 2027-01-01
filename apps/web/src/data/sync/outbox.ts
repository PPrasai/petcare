import { entities, getEntity } from '@petcare/domain';
import type { RecordType } from '@petcare/domain';
import type { LocalDb, OutboxEntry } from '../local/local-db';

export type EnqueueOutcome = 'added' | 'coalesced' | 'eliminated';

/** Outbox entries of one record, oldest first. */
export function entriesFor(db: LocalDb, type: RecordType, id: string): Promise<OutboxEntry[]> {
  return db.outbox.where('[type+id]').equals([type, id]).sortBy('seq');
}

/** The ids a reference field names: one id, or each element of a list-valued field (CON-003 2.5.2). */
function idsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return [];
}

/**
 * Whether an update carries a reference (for example a symptom's `conditionId`) to a record whose
 * create is still queued after `last`. Merging the update into `last` would put the reference
 * before that create, and the server would reject it as an invalid reference.
 */
async function namesLaterCreate(
  db: LocalDb,
  mutation: OutboxEntry,
  last: OutboxEntry,
): Promise<boolean> {
  const refs = getEntity(mutation.type).refs;
  for (const [field, target] of Object.entries(refs)) {
    for (const id of idsOf(mutation.fields[field])) {
      const queued = await entriesFor(db, target, id);
      if (queued.some((e) => e.op === 'create' && (e.seq ?? 0) > (last.seq ?? 0))) return true;
    }
  }
  return false;
}

/**
 * Whether a queued entry (of another record) names this record in a reference field. Such an
 * unsent create must not be eliminated: the entry would reach the server before the create
 * comes back from an Undo (AS-petcare-002 4.3).
 */
async function isReferencedByQueued(db: LocalDb, type: RecordType, id: string): Promise<boolean> {
  const fieldsByType = new Map<RecordType, string[]>();
  for (const e of entities) {
    const fields = Object.entries(e.refs)
      .filter(([, target]) => target === type)
      .map(([field]) => field);
    if (fields.length > 0) fieldsByType.set(e.type, fields);
  }
  if (fieldsByType.size === 0) return false;
  const hit = await db.outbox
    .filter((e) => (fieldsByType.get(e.type) ?? []).some((f) => idsOf(e.fields[f]).includes(id)))
    .first();
  return hit !== undefined;
}

/**
 * Adds a mutation to the outbox (CON-petcare-002 2.5.1). Call inside a Dexie transaction that
 * also covers the local record write.
 *
 *  - An update right after an unsent update or create is merged into it: fields are combined,
 *    the earliest baseVersion and the latest clientTime are kept.
 *  - A delete of a record whose create was never sent removes every entry for the record
 *    ("eliminated"): the server never needs to hear about it.
 *    Not while another queued entry names the record: then the delete is queued, so an Undo can
 *    withdraw it and the original order stays.
 *  - An entry that may have reached the server (in flight, or its answer was lost) is never changed.
 *
 * With `append` an update is never merged: it becomes its own entry after the others. A
 * `writeMany` needs that, because merging would move the update before a create made in the
 * same call, and the server would reject the reference (CON-petcare-003 2.5.2). The same holds
 * for any update that names a record whose create is queued after the entry it would merge into:
 * it is appended too (`namesLaterCreate`).
 */
export async function enqueue(
  db: LocalDb,
  mutation: OutboxEntry,
  options: { append?: boolean } = {},
): Promise<EnqueueOutcome> {
  const existing = await entriesFor(db, mutation.type, mutation.id);
  const last = existing.at(-1);

  if (
    mutation.op === 'update' &&
    options.append !== true &&
    last &&
    !last.sending &&
    last.op !== 'delete' &&
    !(await namesLaterCreate(db, mutation, last))
  ) {
    await db.outbox.put({
      ...last,
      fields: { ...last.fields, ...mutation.fields },
      clientTime: mutation.clientTime,
    });
    return 'coalesced';
  }

  const first = existing[0];
  if (
    mutation.op === 'delete' &&
    first?.op === 'create' &&
    existing.every((entry) => !entry.sending) &&
    !(await isReferencedByQueued(db, mutation.type, mutation.id))
  ) {
    await db.outbox.bulkDelete(
      existing.flatMap((entry) => (entry.seq === undefined ? [] : [entry.seq])),
    );
    return 'eliminated';
  }

  await db.outbox.add({ ...mutation });
  return 'added';
}

/**
 * The next batch to send, FIFO. The batch stops before a second entry for a record already in
 * it: that entry goes out in the next push, once the result of the first has given it the real
 * baseVersion. Otherwise the server would see it as an edit on top of the create.
 *
 * It also stops before an entry that names a file still waiting to upload (DEF-054): that record
 * was written after this run's upload step, and its placeholder file id would be rejected. The
 * next run uploads the file, swaps the id, then sends it.
 */
export async function nextBatch(db: LocalDb, size: number): Promise<OutboxEntry[]> {
  const rows = await db.outbox.orderBy('seq').limit(size).toArray();
  const waiting = (await db.pendingFiles.toCollection().primaryKeys()).map(String);
  const seen = new Set<string>();
  const batch: OutboxEntry[] = [];
  for (const row of rows) {
    const key = `${row.type}:${row.id}`;
    if (seen.has(key)) break;
    if (waiting.length > 0) {
      const fields = JSON.stringify(row.fields);
      if (waiting.some((id) => fields.includes(id))) break;
    }
    seen.add(key);
    batch.push(row);
  }
  return batch;
}

export function pendingCount(db: LocalDb): Promise<number> {
  return db.outbox.count();
}
