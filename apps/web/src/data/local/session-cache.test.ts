import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeSnapshot } from '../../application/ports/auth-api';
import { recalledSession, rememberSession } from './session-cache';

const map = new Map<string, string>();
beforeEach(() => {
  map.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  });
});

const ME: MeSnapshot = {
  user: { id: 'u1', name: 'Pat', email: 'pat@example.com' },
  households: [],
  preferences: DEFAULT_PREFERENCES,
  preferencesUnread: [],
};

describe('session cache', () => {
  it('T1-4: recalledSession reads the stored preferences field by field and keeps the unread list', () => {
    rememberSession({ ...ME, preferencesUnread: ['dateFormat'] });
    expect(recalledSession()?.preferencesUnread).toEqual(['dateFormat']);

    // A stored copy with a value this bundle cannot read: that field defaults and joins the list.
    map.set(
      'petcare-last-session',
      JSON.stringify({
        ...ME,
        preferences: { ...DEFAULT_PREFERENCES, weightUnit: 'lb', currency: 'euro' },
        preferencesUnread: ['theme'],
      }),
    );
    const me = recalledSession();
    expect(me?.preferences).toEqual({ ...DEFAULT_PREFERENCES, weightUnit: 'lb' });
    expect([...(me?.preferencesUnread ?? [])].sort()).toEqual(['currency', 'theme']);
  });

  it('keeps an empty list empty, and reads a copy stored before the list existed', () => {
    rememberSession(ME);
    expect(recalledSession()?.preferencesUnread).toEqual([]);
    const older: Partial<MeSnapshot> = { ...ME };
    delete older.preferencesUnread;
    map.set('petcare-last-session', JSON.stringify(older));
    expect(recalledSession()?.preferencesUnread).toEqual([]);
  });
});
