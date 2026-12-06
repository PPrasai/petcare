import 'fake-indexeddb/auto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '@petcare/domain';
import type { RecordEnvelope } from '@petcare/domain';
import type { PullPage, PushMutation, RemoteApi } from '../../application/ports/remote-api';
import { LocalDb } from '../local/local-db';
import {
  CURSOR_KEY,
  UNKNOWN_TYPES_KEY,
  applyPullPage,
  reconcileUnknownTypes,
  registryTypes,
} from './apply';
import { createSyncEngine } from './engine';
import { LocalStore } from './local-store';

// QA-37 / CON-petcare-003 2.5.1 (client obligation). CON-003 is not in the code yet, so the
// page is built by hand with a record type this bundle's registry has never heard of.
let db: LocalDb;
beforeEach(async () => {
  db = new LocalDb('u1', { indexedDB: new IDBFactory(), IDBKeyRange });
  await db.open();
});
afterEach(() => db.close());

const HID = '0197c8a0-0000-7000-8000-0000000000aa';
const envelope = (type: string, n: number, data: Record<string, unknown>): RecordEnvelope =>
  ({
    id: `0197c8a0-0000-7000-8000-${String(n).padStart(12, '0')}`,
    type,
    householdId: HID,
    version: 1,
    createdAt: '2026-06-01T10:00:00Z',
    createdBy: 'u1',
    updatedAt: '2026-06-01T10:00:00Z',
    updatedBy: 'u1',
    deletedAt: null,
    data,
  }) as unknown as RecordEnvelope;

const page = (cursor: string, changes: RecordEnvelope[]): PullPage => ({
  changes,
  households: [{ id: HID, name: 'Home', role: 'owner' }],
  conflicts: [],
  cursor,
  hasMore: false,
});

const FUTURE = 'zzFutureType';
const pet = envelope('pet', 1, { name: 'Momo', species: 'dog' });
const future = envelope(FUTURE, 2, { petId: pet.id, kind: 'meal' });

describe('tolerant reader', () => {
  it('skips an unknown type, applies the rest, advances the cursor and notes the type', async () => {
    const applied = await applyPullPage(db, page('c1', [future, pet]));
    expect(await db.records('pet').get(pet.id)).toMatchObject({ data: { name: 'Momo' } });
    expect(applied.changedTypes).toEqual(new Set(['pet']));
    expect((await db.meta.get(CURSOR_KEY))?.value).toBe('c1');
    expect((await db.meta.get(UNKNOWN_TYPES_KEY))?.value).toEqual([FUTURE]);
  });

  it('keeps the list free of repeats across pages', async () => {
    await applyPullPage(db, page('c1', [future]));
    await applyPullPage(db, page('c2', [envelope(FUTURE, 3, {})]));
    expect((await db.meta.get(UNKNOWN_TYPES_KEY))?.value).toEqual([FUTURE]);
  });

  it('does not stop the sync engine, which reports no error', async () => {
    const remote: RemoteApi = {
      push: () => Promise.reject(new Error('nothing to push')),
      pull: () => Promise.resolve(page('c9', [future, pet])),
    };
    const engine = createSyncEngine({
      db,
      remote,
      clock: { now: () => new Date('2026-06-01T10:00:00Z') },
      ids: { next: () => '0197c8a0-0000-7000-8000-0000000000bb' },
    });
    const status = await engine.sync();
    expect(status.error).toBeNull();
    expect((await db.meta.get(CURSOR_KEY))?.value).toBe('c9');
    expect(await db.records('pet').count()).toBe(1);
  });

  it('goes back to the start once the registry knows the type, then clears the list', async () => {
    await applyPullPage(db, page('c1', [future, pet]));
    // Still the same bundle: nothing to do.
    expect(await reconcileUnknownTypes(db)).toBe(false);
    expect((await db.meta.get(CURSOR_KEY))?.value).toBe('c1');

    // An upgraded bundle knows the type.
    const upgraded = new Set([...registryTypes(), FUTURE]);
    expect(await reconcileUnknownTypes(db, upgraded)).toBe(true);
    expect(await db.meta.get(CURSOR_KEY)).toBeUndefined();
    expect(await db.meta.get(UNKNOWN_TYPES_KEY)).toBeUndefined();
  });

  it('keeps types that are still unknown after an upgrade', async () => {
    await applyPullPage(db, page('c1', [future, envelope('zzOther', 4, {})]));
    await reconcileUnknownTypes(db, new Set([...registryTypes(), FUTURE]));
    expect((await db.meta.get(UNKNOWN_TYPES_KEY))?.value).toEqual(['zzOther']);
  });
});

// QA-37 re-run with the real CON-003 types: a client built from CON-002's registry.
describe('a CON-002 client against real careLog and mealPreset changes', () => {
  const oldRegistry = new Set(
    [...registryTypes()].filter((t) => t !== 'careLog' && t !== 'mealPreset'),
  );
  const log = envelope('careLog', 5, {
    petId: pet.id,
    kind: 'walk',
    occurredAt: '2026-06-01T09:00:00Z',
    durationMin: 30,
  });
  const preset = envelope('mealPreset', 6, {
    petId: pet.id,
    foodName: 'Kibble',
    quantity: 1,
    quantityUnit: 'cup',
  });

  it('skips them without error, advances the cursor, and re-pulls after the upgrade', async () => {
    const applied = await applyPullPage(db, page('c1', [pet, log, preset]), oldRegistry);
    expect(applied.changedTypes).toEqual(new Set(['pet']));
    expect((await db.meta.get(CURSOR_KEY))?.value).toBe('c1');
    expect((await db.meta.get(UNKNOWN_TYPES_KEY))?.value).toEqual(['careLog', 'mealPreset']);

    expect(await reconcileUnknownTypes(db, oldRegistry)).toBe(false);
    expect(await reconcileUnknownTypes(db)).toBe(true);
    expect(await db.meta.get(CURSOR_KEY)).toBeUndefined();

    // The re-pull from cursor 0 now stores them.
    await applyPullPage(db, page('c2', [pet, log, preset]));
    expect(await db.records('careLog').get(log.id)).toMatchObject({ data: { durationMin: 30 } });
    expect(await db.records('mealPreset').get(preset.id)).toMatchObject({
      data: { quantityUnit: 'cup' },
    });
  });
});

// QA-37 / CON-003 2.5.6 (v0.7.0), S1-5: a client built with the v0.6.1 medication shape (no link
// lists) meets medications that carry them, and medications that do not (every one until S3).
describe('a v0.6.1 medication client against the link lists', () => {
  const COND = '0197c8a0-0000-7000-8000-0000000000d1';
  const SYM = '0197c8a0-0000-7000-8000-0000000000d2';
  const schedule = { tz: 'UTC', kind: 'daily', times: ['08:00'], startOn: '2026-06-01' };
  // The v0.6.1 shape: the same strict object without the two lists.
  const v061 = (
    getEntity('medication').schema as unknown as {
      omit: (m: Record<string, true>) => { safeParse: (d: unknown) => { success: boolean } };
    }
  ).omit({ conditionIds: true, symptomIds: true });
  const plain = envelope('medication', 51, { petId: pet.id, name: 'Drops', schedule });
  const listed = envelope('medication', 52, {
    petId: pet.id,
    name: 'Ointment',
    schedule,
    conditionId: COND,
    conditionIds: [COND],
    symptomIds: [SYM],
  });

  const MED = plain.id;
  const LISTED = listed.id;

  it('the premise holds: the v0.6.1 shape rejects a medication with the lists', () => {
    expect(v061.safeParse(listed.data).success).toBe(false);
    expect(v061.safeParse(plain.data).success).toBe(true);
  });

  it('applies a page whose medications carry the lists: no error, cursor advances, stored as it came', async () => {
    const remote: RemoteApi = {
      push: () => Promise.reject(new Error('nothing to push')),
      pull: () => Promise.resolve(page('c5', [pet, plain, listed])),
    };
    const engine = createSyncEngine({
      db,
      remote,
      clock: { now: () => new Date('2026-06-01T10:00:00Z') },
      ids: { next: () => '0197c8a0-0000-7000-8000-0000000000bb' },
    });
    const status = await engine.sync();
    expect(status.error).toBeNull();
    expect((await db.meta.get(CURSOR_KEY))?.value).toBe('c5');
    expect((await db.records('medication').get(LISTED))?.data).toEqual(listed.data);
    expect((await db.records('medication').get(MED))?.data).toEqual(plain.data);
  });

  it('a per-field update on a medication pulled without lists is pushed and applied', async () => {
    await applyPullPage(db, page('c1', [pet, plain]));
    let n = 0;
    const store = new LocalStore({
      db,
      clock: { now: () => new Date('2026-06-02T10:00:00Z') },
      ids: { next: () => `0197c8a0-0000-7000-8000-0000000001${String(++n).padStart(2, '0')}` },
      actorId: 'u1',
    });
    const ended = { ...schedule, endOn: '2026-06-02' };
    // The per-field write HealthService.update makes (application/health-service.test.ts, S1-8).
    await store.update('medication', MED, { schedule: ended });

    const pushed: Record<string, unknown>[] = [];
    const remote: RemoteApi = {
      push: (request: Parameters<RemoteApi['push']>[0]) => {
        pushed.push(...request.mutations.map((m: PushMutation) => m.fields));
        return Promise.resolve({
          results: request.mutations.map((m: PushMutation) => ({
            mutationId: m.mutationId,
            status: 'applied' as const,
            record: {
              ...plain,
              version: 2,
              data: { ...plain.data, ...m.fields },
            } as RecordEnvelope,
          })),
        });
      },
      pull: () => Promise.resolve(page('c2', [])),
    } as unknown as RemoteApi;
    const engine = createSyncEngine({
      db,
      remote,
      clock: { now: () => new Date('2026-06-02T10:00:00Z') },
      ids: { next: () => '0197c8a0-0000-7000-8000-0000000000bb' },
    });
    const status = await engine.sync();
    expect(status.error).toBeNull();
    expect(pushed).toEqual([{ schedule: ended }]);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.records('medication').get(MED))?.data).toMatchObject({ schedule: ended });
  });
});
