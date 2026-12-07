import type { RecordType } from '@petcare/domain';
import type { RecordStore, StoredRecord, WriteOp } from '../../../application/ports/record-store';

/** One write the code under test asked the store for. */
export type Write =
  | { call: 'create'; type: RecordType; data: Record<string, unknown> }
  | { call: 'update'; type: RecordType; id: string; fields: Record<string, unknown> }
  | { call: 'writeMany'; ops: WriteOp[] }
  | { call: 'remove'; type: RecordType; id: string };

/**
 * An in-memory record store for panel tests: it keeps the rows and logs every write the way the
 * panels make it. How a write reaches the outbox is tested in `data/sync/create-many.test.ts`.
 */
export function memoryStore(onWrite: () => void) {
  const rows = new Map<string, StoredRecord>();
  const writes: Write[] = [];
  let n = 1000;
  const id = () => `0197c8a0-0000-7000-8000-${String(++n).padStart(12, '0')}`;
  const make = (
    type: RecordType,
    householdId: string,
    data: Record<string, unknown>,
    own: string = id(),
  ): StoredRecord => {
    const row: StoredRecord = {
      id: own,
      type,
      householdId,
      version: 1,
      createdBy: 'u1',
      updatedAt: '2026-06-01T00:00:00Z',
      deletedAt: null,
      pending: true,
      data,
    };
    rows.set(own, row);
    return row;
  };
  const patch = (type: RecordType, own: string, fields: Record<string, unknown>) => {
    const row = rows.get(own);
    if (!row || row.type !== type) throw new Error(`${type} ${own} not found`);
    const next = { ...row, data: { ...row.data, ...fields } };
    rows.set(own, next);
    return next;
  };
  const store: RecordStore = {
    list: (type, householdId) =>
      Promise.resolve(
        [...rows.values()].filter((r) => r.type === type && r.householdId === householdId),
      ),
    get: (type, own) => {
      const row = rows.get(own);
      return Promise.resolve(row && row.type === type ? row : undefined);
    },
    create: (type, householdId, data) => {
      writes.push({ call: 'create', type, data });
      const row = make(type, householdId, data);
      onWrite();
      return Promise.resolve(row);
    },
    createMany: (householdId, items) => {
      const out = items.map((i) => make(i.type, householdId, i.data, i.id));
      onWrite();
      return Promise.resolve(out);
    },
    writeMany: (householdId, ops) => {
      writes.push({ call: 'writeMany', ops });
      const created: string[] = [];
      for (const op of ops) {
        if (op.op === 'create') created.push(make(op.type, householdId, op.data, op.id).id);
        else if (op.op === 'update') patch(op.type, op.id, op.fields);
        else rows.set(op.id, { ...(rows.get(op.id) as StoredRecord), deletedAt: 'now' });
      }
      onWrite();
      return Promise.resolve(created);
    },
    update: (type, own, fields) => {
      writes.push({ call: 'update', type, id: own, fields });
      const row = patch(type, own, fields);
      onWrite();
      return Promise.resolve(row);
    },
    remove: (type, own) => {
      writes.push({ call: 'remove', type, id: own });
      rows.set(own, { ...(rows.get(own) as StoredRecord), deletedAt: 'now' });
      onWrite();
      return Promise.resolve();
    },
    restore: (record) => {
      const row = { ...(rows.get(record.id) as StoredRecord), deletedAt: null };
      rows.set(record.id, row);
      onWrite();
      return Promise.resolve(row);
    },
  };
  return {
    store,
    writes,
    /** Puts a record in without logging a write. */
    seed: (type: RecordType, householdId: string, data: Record<string, unknown>) =>
      make(type, householdId, data).id,
    data: (own: string) => rows.get(own)?.data,
    /** The data of every record of a type. */
    idsOf: (type: RecordType) => [...rows.values()].filter((r) => r.type === type).map((r) => r.id),
    rowsOf: (type: RecordType) =>
      [...rows.values()].filter((r) => r.type === type).map((r) => r.data),
  };
}
