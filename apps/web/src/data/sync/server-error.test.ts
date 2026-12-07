import 'fake-indexeddb/auto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteApi } from '../../application/ports/remote-api';
import { NetworkError } from '../../application/ports/remote-api';
import { LocalDb } from '../local/local-db';
import { createSyncRemote } from '../remote/sync-remote';
import { createSyncEngine } from './engine';
import { ServerError } from './server-error';

// DEF-041 (UQ-21, UQ-19): a 5xx from the sync endpoints while online is a sync problem, not offline.
let db: LocalDb;
beforeEach(async () => {
  db = new LocalDb('u1', { indexedDB: new IDBFactory(), IDBKeyRange });
  await db.open();
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});

const engineWith = (remote: Partial<RemoteApi>) =>
  createSyncEngine({
    db,
    remote: { push: () => Promise.reject(new Error('unused')), ...remote } as RemoteApi,
    clock: { now: () => new Date('2026-06-01T10:00:00Z') },
    ids: { next: () => '0197c8a0-0000-7000-8000-0000000000bb' },
  });

describe('sync server errors', () => {
  it('a server error keeps the device online and reports the problem', async () => {
    const status = await engineWith({ pull: () => Promise.reject(new ServerError(500)) }).sync();
    expect(status.online).toBe(true);
    expect(status.error).toBe('HTTP 500');
  });

  it('a lost connection still reads as offline', async () => {
    const status = await engineWith({ pull: () => Promise.reject(new NetworkError()) }).sync();
    expect(status.online).toBe(false);
  });

  it('the sync remote turns a 500 on push into a ServerError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    await expect(createSyncRemote().push({ mutations: [] } as never)).rejects.toBeInstanceOf(
      ServerError,
    );
  });
});
