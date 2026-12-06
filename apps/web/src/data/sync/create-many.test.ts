import 'fake-indexeddb/auto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalDb } from '../local/local-db';
import { applyPushResults } from './apply';
import { LocalStore } from './local-store';
import { nextBatch } from './outbox';

// RecordStore.createMany (CON-003 2.5.2, QA-29 atomicity part).
let db: LocalDb;
let store: LocalStore;
let n = 0;
beforeEach(async () => {
  db = new LocalDb('u1', { indexedDB: new IDBFactory(), IDBKeyRange });
  await db.open();
  n = 0;
  store = new LocalStore({
    db,
    clock: { now: () => new Date('2026-06-01T10:00:00Z') },
    ids: { next: () => `id-${++n}` },
    actorId: 'u1',
  });
});

describe('createMany', () => {
  it('writes every record and one outbox entry each, in order, in one transaction', async () => {
    const written = await store.createMany('h1', [
      { type: 'careLog', data: { petId: 'p', kind: 'walk', durationMin: 5 } },
      { type: 'reminderCompletion', data: { reminderId: 'r' } },
    ]);
    expect(written.map((r) => r.type)).toEqual(['careLog', 'reminderCompletion']);
    expect(await db.records('careLog').count()).toBe(1);
    expect(await db.records('reminderCompletion').count()).toBe(1);
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.type, o.op])).toEqual([
      ['careLog', 'create'],
      ['reminderCompletion', 'create'],
    ]);
    expect(new Set(outbox.map((o) => o.mutationId)).size).toBe(2);
    expect(outbox.map((o) => o.id)).toEqual(written.map((r) => r.id));
  });

  it('writes nothing when one of the writes fails', async () => {
    await expect(
      store.createMany('h1', [
        { type: 'careLog', data: { petId: 'p', kind: 'walk', durationMin: 5 } },
        // A function cannot be stored by IndexedDB: this write throws inside the transaction.
        { type: 'reminderCompletion', data: { bad: () => 1 } },
      ]),
    ).rejects.toBeDefined();
    expect(await db.records('careLog').count()).toBe(0);
    expect(await db.records('reminderCompletion').count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('calls onWrite once with the types it touched', async () => {
    const seen: string[][] = [];
    const s = new LocalStore({
      db,
      clock: { now: () => new Date() },
      ids: { next: () => `x-${++n}` },
      actorId: 'u1',
      onWrite: (types) => seen.push(types),
    });
    await s.createMany('h1', [
      { type: 'careLog', data: {} },
      { type: 'careLog', data: {} },
    ]);
    expect(seen).toEqual([['careLog']]);
  });
});

// RecordStore.writeMany (CON-003 2.5.2).
describe('writeMany', () => {
  it('writes all or nothing: a failing op leaves no record and no outbox entry', async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await db.outbox.clear();
    await expect(
      store.writeMany('h1', [
        { op: 'create', type: 'condition', id: 'c1', data: { name: 'Itchy skin' } },
        { op: 'update', type: 'symptomEntry', id: symptom.id, fields: { conditionId: 'c1' } },
        // This record does not exist: the whole call fails.
        { op: 'update', type: 'symptomEntry', id: 'missing', fields: { conditionId: 'c1' } },
      ]),
    ).rejects.toBeDefined();
    expect(await db.records('condition').count()).toBe(0);
    expect((await db.records('symptomEntry').get(symptom.id))?.data).toEqual({
      description: 'Itch',
    });
    expect(await db.outbox.count()).toBe(0);
  });

  it("Start an issue: with the symptom's create still unsent, the condition's create goes first", async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    const ids = await store.writeMany('h1', [
      { op: 'create', type: 'condition', id: 'c1', data: { name: 'Itchy skin', kind: 'issue' } },
      { op: 'update', type: 'symptomEntry', id: symptom.id, fields: { conditionId: 'c1' } },
    ]);
    expect(ids).toEqual(['c1']);
    const outbox = await db.outbox.orderBy('seq').toArray();
    // The update is its own entry after the condition's create, not folded into the symptom's create.
    expect(outbox.map((o) => [o.type, o.op, o.id])).toEqual([
      ['symptomEntry', 'create', symptom.id],
      ['condition', 'create', 'c1'],
      ['symptomEntry', 'update', symptom.id],
    ]);
    expect(outbox[0]?.fields).toEqual({ description: 'Itch' });
    expect(outbox[2]?.fields).toEqual({ conditionId: 'c1' });
    expect((await db.records('symptomEntry').get(symptom.id))?.data).toEqual({
      description: 'Itch',
      conditionId: 'c1',
    });
  });

  it('appends an update op even after an unsent update of the same record', async () => {
    const rec = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await store.update('symptomEntry', rec.id, { severity: 'mild' });
    await store.writeMany('h1', [
      { op: 'update', type: 'symptomEntry', id: rec.id, fields: { conditionId: 'c1' } },
    ]);
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.op, o.fields])).toEqual([
      ['create', { description: 'Itch', severity: 'mild' }],
      ['update', { conditionId: 'c1' }],
    ]);
  });

  it('a delete op of an unsent create eliminates it', async () => {
    const rec = await store.create('condition', 'h1', { name: 'Asthma' });
    await store.writeMany('h1', [{ op: 'delete', type: 'condition', id: rec.id }]);
    expect(await db.records('condition').count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('a delete op of a sent record queues a delete and marks it deleted', async () => {
    const rec = await store.create('condition', 'h1', { name: 'Asthma' });
    await db.outbox.clear();
    await db.records('condition').update(rec.id, { version: 3, _pending: false });
    await store.writeMany('h1', [{ op: 'delete', type: 'condition', id: rec.id }]);
    expect((await db.records('condition').get(rec.id))?.deletedAt).not.toBeNull();
    expect((await db.outbox.toArray()).map((o) => o.op)).toEqual(['delete']);
  });

  it('calls onWrite once with every type it touched', async () => {
    const seen: string[][] = [];
    const s = new LocalStore({
      db,
      clock: { now: () => new Date() },
      ids: { next: () => `x-${++n}` },
      actorId: 'u1',
      onWrite: (types) => seen.push(types),
    });
    const rec = await db.records('careLog').put({
      id: 'r1',
      type: 'careLog',
      householdId: 'h1',
      version: 1,
      createdAt: '',
      createdBy: 'u1',
      updatedAt: '',
      updatedBy: 'u1',
      deletedAt: null,
      data: {},
    });
    expect(rec).toBe('r1');
    await s.writeMany('h1', [
      { op: 'create', type: 'condition', data: {} },
      { op: 'update', type: 'careLog', id: 'r1', fields: { a: 1 } },
    ]);
    expect(seen).toEqual([['condition', 'careLog']]);
  });
});

// An update that names a record created later in the outbox must not merge into an earlier entry.
describe('update after a queued create it refers to', () => {
  it('is appended, not merged into the symptom create that comes before the condition create', async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Shaking head' });
    await store.create('condition', 'h1', { name: 'Ear itch' }, 'c1');
    await store.update('symptomEntry', symptom.id, { conditionId: 'c1' });
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.type, o.op])).toEqual([
      ['symptomEntry', 'create'],
      ['condition', 'create'],
      ['symptomEntry', 'update'],
    ]);
    expect(outbox[0]?.fields).toEqual({ description: 'Shaking head' });
  });

  it('still merges an update that names nothing queued', async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Shaking head' });
    await store.create('condition', 'h1', { name: 'Ear itch' }, 'c1');
    await store.update('symptomEntry', symptom.id, { severity: 'mild' });
    expect(await db.outbox.count()).toBe(2);
    expect((await db.outbox.orderBy('seq').first())?.fields).toEqual({
      description: 'Shaking head',
      severity: 'mild',
    });
  });
});

describe('unsent create that a queued entry references', () => {
  it('delete then Undo keeps the condition create before the symptom update (no invalidReference)', async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await store.writeMany('h1', [
      { op: 'create', type: 'condition', id: 'c1', data: { name: 'Itchy skin', kind: 'issue' } },
      { op: 'update', type: 'symptomEntry', id: symptom.id, fields: { conditionId: 'c1' } },
    ]);
    await store.writeMany('h1', [{ op: 'delete', type: 'condition', id: 'c1' }]);
    // Not eliminated: the delete is queued behind the symptom update.
    expect((await db.outbox.orderBy('seq').toArray()).map((o) => [o.type, o.op])).toEqual([
      ['symptomEntry', 'create'],
      ['condition', 'create'],
      ['symptomEntry', 'update'],
      ['condition', 'delete'],
    ]);
    const restored = await store.restore('condition', 'c1', 'h1', {
      name: 'Itchy skin',
      kind: 'issue',
    });
    expect(restored.id).toBe('c1');
    expect((await db.outbox.orderBy('seq').toArray()).map((o) => [o.type, o.op])).toEqual([
      ['symptomEntry', 'create'],
      ['condition', 'create'],
      ['symptomEntry', 'update'],
    ]);
  });

  it('still eliminates an unsent create nothing references', async () => {
    await store.create('condition', 'h1', { name: 'Asthma' }, 'c2');
    await store.writeMany('h1', [{ op: 'delete', type: 'condition', id: 'c2' }]);
    expect(await db.outbox.count()).toBe(0);
  });
});

// CON-003 I-30 / 2.5.2 "List references (v0.7.0)": a ref field may hold a list.
describe.each([
  ['symptomIds', 'symptomEntry'],
  ['conditionIds', 'condition'],
] as const)('list reference %s (S1-6)', (field, target) => {
  it('an update that adds a later-queued id is appended, not merged', async () => {
    const med = await store.create('medication', 'h1', { name: 'Drops' });
    await store.create(target, 'h1', { name: 'x' }, 'n1');
    await store.update('medication', med.id, { [field]: ['n1'] });
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.type, o.op])).toEqual([
      ['medication', 'create'],
      [target, 'create'],
      ['medication', 'update'],
    ]);
    expect(outbox[0]?.fields).toEqual({ name: 'Drops' });
    expect(outbox[2]?.fields).toEqual({ [field]: ['n1'] });
  });

  it('merges an update whose list names nothing queued', async () => {
    const med = await store.create('medication', 'h1', { name: 'Drops' });
    await store.create(target, 'h1', { name: 'x' }, 'n1');
    await store.update('medication', med.id, { [field]: ['sent-id'] });
    expect(await db.outbox.count()).toBe(2);
    expect((await db.outbox.orderBy('seq').first())?.fields).toEqual({
      name: 'Drops',
      [field]: ['sent-id'],
    });
  });

  it('a delete of an unsent create named inside a queued list is queued, not eliminated', async () => {
    await store.create(target, 'h1', { name: 'x' }, 'n1');
    await store.create('medication', 'h1', { name: 'Drops', [field]: ['n0', 'n1'] });
    await store.writeMany('h1', [{ op: 'delete', type: target, id: 'n1' }]);
    expect((await db.outbox.orderBy('seq').toArray()).map((o) => [o.type, o.op])).toEqual([
      [target, 'create'],
      ['medication', 'create'],
      [target, 'delete'],
    ]);
  });
});

describe('a delete after an appended update', () => {
  it('eliminates the whole chain of an unsent create', async () => {
    const rec = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await store.writeMany('h1', [
      { op: 'update', type: 'symptomEntry', id: rec.id, fields: { severity: 'mild' } },
    ]);
    await store.writeMany('h1', [{ op: 'delete', type: 'symptomEntry', id: rec.id }]);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.records('symptomEntry').count()).toBe(0);
  });

  it('merges a later plain update into the appended entry', async () => {
    const rec = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await store.writeMany('h1', [
      { op: 'update', type: 'symptomEntry', id: rec.id, fields: { conditionId: 'c1' } },
    ]);
    await store.update('symptomEntry', rec.id, { severity: 'mild' });
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.op, o.fields])).toEqual([
      ['create', { description: 'Itch' }],
      ['update', { conditionId: 'c1', severity: 'mild' }],
    ]);
  });

  it('appends an update naming a later create after an unsent update of a sent record', async () => {
    await db.records('symptomEntry').put({
      id: 's9',
      type: 'symptomEntry',
      householdId: 'h1',
      version: 3,
      createdAt: 'x',
      createdBy: 'u1',
      updatedAt: 'x',
      updatedBy: 'u1',
      deletedAt: null,
      data: { description: 'Itch' },
      _pending: false,
    });
    await store.update('symptomEntry', 's9', { severity: 'mild' });
    await store.create('condition', 'h1', { name: 'Ear' }, 'c3');
    await store.update('symptomEntry', 's9', { conditionId: 'c3' });
    const outbox = await db.outbox.orderBy('seq').toArray();
    expect(outbox.map((o) => [o.type, o.op])).toEqual([
      ['symptomEntry', 'update'],
      ['condition', 'create'],
      ['symptomEntry', 'update'],
    ]);
  });
});

describe('push boundary (G2-01)', () => {
  it('[s create, c create, s update] goes out as two batches; the update gets baseVersion 1', async () => {
    const symptom = await store.create('symptomEntry', 'h1', { description: 'Itch' });
    await store.writeMany('h1', [
      { op: 'create', type: 'condition', id: 'c1', data: { name: 'Itchy skin', kind: 'issue' } },
      { op: 'update', type: 'symptomEntry', id: symptom.id, fields: { conditionId: 'c1' } },
    ]);
    const first = await nextBatch(db, 100);
    expect(first.map((e) => [e.type, e.op])).toEqual([
      ['symptomEntry', 'create'],
      ['condition', 'create'],
    ]);
    await db.outbox.bulkUpdate(
      first.flatMap((e) =>
        e.seq === undefined ? [] : [{ key: e.seq, changes: { sending: true } }],
      ),
    );
    const sRow = await db.records('symptomEntry').get(symptom.id);
    const results = first.map((e) => ({
      mutationId: e.mutationId,
      status: 'applied' as const,
      record: {
        id: e.id,
        type: e.type,
        householdId: 'h1',
        version: 1,
        createdAt: 'x',
        createdBy: 'u1',
        updatedAt: 'x',
        updatedBy: 'u1',
        deletedAt: null,
        data: e.type === 'symptomEntry' ? (sRow?.data ?? {}) : e.fields,
      },
    }));
    await applyPushResults(db, first, results, '2026-06-01T10:00:00Z');
    const second = await nextBatch(db, 100);
    expect(second.map((e) => [e.type, e.op, e.baseVersion])).toEqual([
      ['symptomEntry', 'update', 1],
    ]);
  });
});
