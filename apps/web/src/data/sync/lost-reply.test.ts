import 'fake-indexeddb/auto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PushMutation, PushResult, RemoteApi } from '../../application/ports/remote-api';
import { NetworkError, RemoteError } from '../../application/ports/remote-api';
import { LocalDb } from '../local/local-db';
import { createSyncEngine } from './engine';
import { LocalStore } from './local-store';

// The server saves a change, but its answer never arrives. The server answers a repeated
// mutationId with its first result, so whatever is merged into that entry later would be lost.
type Reply = 'ok' | 'lost' | 'offline' | 'refused';
let db: LocalDb;
let store: LocalStore;
let reply: Reply;
/** What the server holds: the record, and the first result of every mutationId. */
let saved: { version: number; data: Record<string, unknown>; deleted: boolean } | null;
let results: Map<string, PushResult>;
const now = '2026-06-01T10:00:00Z';
const clock = { now: () => new Date(now) };
let n = 0;
const ids = { next: () => `0197c8a0-0000-7000-8000-${String(++n).padStart(12, '0')}` };

function apply(m: PushMutation): PushResult {
  const first = results.get(m.mutationId);
  if (first) return first;
  saved = {
    version: (saved?.version ?? 0) + 1,
    data: { ...saved?.data, ...m.fields },
    deleted: m.op === 'delete',
  };
  const record = {
    id: m.id,
    type: m.type,
    householdId: m.householdId,
    version: saved.version,
    createdAt: now,
    createdBy: 'u1',
    updatedAt: now,
    updatedBy: 'u1',
    deletedAt: saved.deleted ? now : null,
    data: saved.data,
  };
  const result = { mutationId: m.mutationId, status: 'applied', record } as unknown as PushResult;
  results.set(m.mutationId, result);
  return result;
}

const remote = {
  push: async ({ mutations }: { mutations: PushMutation[] }) => {
    if (reply === 'offline') throw new NetworkError('offline', { neverSent: true });
    if (reply === 'refused') throw new RemoteError(401, 'unauthenticated');
    const answer = mutations.map(apply);
    if (reply === 'lost') throw new NetworkError();
    return { results: answer, serverTime: now };
  },
  pull: async () => ({ households: [], changes: [], conflicts: [], cursor: 'c', hasMore: false }),
} as unknown as RemoteApi;

beforeEach(async () => {
  db = new LocalDb('u1', { indexedDB: new IDBFactory(), IDBKeyRange });
  await db.open();
  saved = null;
  results = new Map();
  store = new LocalStore({ db, clock, ids, actorId: 'u1' });
});
afterEach(() => db.close());

const sync = (as: Reply) => {
  reply = as;
  return createSyncEngine({ db, remote, clock, ids }).sync();
};
const ops = async () => (await db.outbox.orderBy('seq').toArray()).map((e) => e.op);

describe('a change whose answer was lost', () => {
  it('keeps an edit made before the retry', async () => {
    const pet = await store.create('contact', 'h1', { name: 'Dr A', role: 'vet' });
    await sync('lost');
    await store.update('contact', pet.id, { name: 'Dr B' });
    await sync('ok');
    expect(saved?.data).toEqual({ name: 'Dr B', role: 'vet' });
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps the edit when the retry itself never left the device', async () => {
    const pet = await store.create('contact', 'h1', { name: 'Dr A', role: 'vet' });
    await sync('lost');
    await sync('offline');
    await store.update('contact', pet.id, { name: 'Dr B' });
    await sync('ok');
    expect(saved?.data['name']).toBe('Dr B');
  });

  it('tells the server about a delete made before the retry', async () => {
    const pet = await store.create('contact', 'h1', { name: 'Dr A', role: 'vet' });
    await sync('lost');
    await store.remove('contact', pet.id);
    await sync('ok');
    expect(saved?.deleted).toBe(true);
  });

  it('brings a deleted record back as a new one, because the server may have the delete', async () => {
    const data = { name: 'Dr A', role: 'vet' };
    const pet = await store.create('contact', 'h1', data);
    reply = 'ok';
    apply((await db.outbox.toArray())[0] as PushMutation);
    await db.outbox.clear();
    await store.remove('contact', pet.id);
    await sync('lost');
    const back = await store.restore('contact', pet.id, 'h1', data);
    expect(back.id).not.toBe(pet.id);
    expect(await ops()).toEqual(['delete', 'create']);
  });
});

describe('a change that certainly never reached the server', () => {
  it.each(['offline', 'refused'] as const)('still merges later edits (%s)', async (as) => {
    const pet = await store.create('contact', 'h1', { name: 'Dr A', role: 'vet' });
    await sync(as);
    await store.update('contact', pet.id, { name: 'Dr B' });
    expect(await ops()).toEqual(['create']);
    await store.remove('contact', pet.id);
    expect(await ops()).toEqual([]);
  });
});
