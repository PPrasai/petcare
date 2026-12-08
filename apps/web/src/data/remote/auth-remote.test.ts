import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthRemote } from './auth-remote';

afterEach(() => vi.unstubAllGlobals());

const meBody = (preferences: unknown) => ({
  user: { id: 'u1', name: 'Pat', email: 'pat@example.com' },
  households: [],
  ...(preferences === undefined ? {} : { preferences }),
});

function answer(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))),
  );
}

describe('auth remote me()', () => {
  it('T1-4: me() keeps every readable field, defaults the rest and lists them as unread', async () => {
    answer(
      meBody({
        ...DEFAULT_PREFERENCES,
        weightUnit: 'lb',
        dateFormat: 'ymd',
        theme: 'sepia',
        pushTypes: ['vaccination', 'groomingNew'],
      }),
    );
    const me = await createAuthRemote().me();
    expect(me?.preferences).toEqual({
      ...DEFAULT_PREFERENCES,
      weightUnit: 'lb',
      dateFormat: 'iso',
      theme: 'time',
      pushTypes: ['vaccination'],
    });
    expect([...(me?.preferencesUnread ?? [])].sort()).toEqual(['dateFormat', 'pushTypes', 'theme']);
  });

  it('reads a complete answer with nothing unread, and an absent object as the defaults, all unread', async () => {
    answer(meBody({ ...DEFAULT_PREFERENCES, theme: 'dusk' }));
    const read = await createAuthRemote().me();
    expect(read?.preferences.theme).toBe('dusk');
    expect(read?.preferencesUnread).toEqual([]);

    answer(meBody(undefined));
    const absent = await createAuthRemote().me();
    expect(absent?.preferences).toEqual(DEFAULT_PREFERENCES);
    expect(absent?.preferencesUnread).toHaveLength(Object.keys(DEFAULT_PREFERENCES).length);
  });
});
