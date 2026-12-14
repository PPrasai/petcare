import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecordEnvelope } from '@petcare/domain';
import type { FileApi } from '../../application/ports/file-api';
import type { PullPage, RemoteApi } from '../../application/ports/remote-api';
import { openUserData } from './user-data';
import type { UserData } from './user-data';

// SPEC-petcare-001 (client sync triggers): a sync is asked for 2 s after a *local* write. The server's
// changes that a sync applies are not writes to send, so they ask for none (DEF-076: that second,
// empty sync landed near the end of every Undo hold and in the Home re-sort's frames).

const HID = '0197c8a0-0000-7000-8000-0000000000aa';
const pet = {
  id: '0197c8a0-0000-7000-8000-000000000001',
  type: 'pet',
  householdId: HID,
  version: 1,
  createdAt: '2026-06-01T10:00:00Z',
  createdBy: 'u2',
  updatedAt: '2026-06-01T10:00:00Z',
  updatedBy: 'u2',
  deletedAt: null,
  data: { name: 'Momo', species: 'dog' },
} as unknown as RecordEnvelope;

const page: PullPage = {
  changes: [pet],
  households: [{ id: HID, name: 'Home', role: 'owner' }],
  conflicts: [],
  cursor: 'c1',
  hasMore: false,
};

let data: UserData | null = null;
afterEach(async () => {
  await data?.wipe();
  data = null;
});

function open(userId: string, pages: PullPage[]) {
  const changed: string[][] = [];
  let asked = 0;
  const remote = {
    pull: () => Promise.resolve(pages.shift() ?? { ...page, changes: [], cursor: 'c2' }),
    push: () => Promise.reject(new Error('nothing to push')),
  } as unknown as RemoteApi;
  data = openUserData(userId, remote, {} as FileApi, {
    onChanged: (types) => changed.push(types),
    onStatus: () => undefined,
    onLocalWrite: () => (asked += 1),
  });
  return { data, changed, asked: () => asked };
}

describe('user data hooks', () => {
  it("applies the server's changes and refreshes them, but asks for no new sync", async () => {
    const { data, changed, asked } = open('u-pull', [page]);
    const status = await data.engine.sync();
    expect(status.error).toBeNull();
    expect(changed).toContainEqual(['pet']);
    expect(asked()).toBe(0);
  });

  it('asks for a sync after a local write', async () => {
    const { data, changed, asked } = open('u-write', []);
    await data.records.create('pet', HID, { name: 'Biralo', species: 'cat' });
    expect(changed).toContainEqual(['pet']);
    expect(asked()).toBe(1);
  });
});
