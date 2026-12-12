import 'fake-indexeddb/auto';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { Preferences } from '@petcare/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountService } from '../application/account-service';
import { AuthError } from '../application/ports/auth-api';
import type { AuthApi, MeSnapshot } from '../application/ports/auth-api';
import { NetworkError } from '../application/ports/remote-api';
import type { RemoteApi } from '../application/ports/remote-api';
import { useConnectivityStore } from '../state/connectivity';
import { STORAGE_PREFIX as FORM_STACK_PREFIX } from '../state/form-stack';
import { useSessionStore } from '../state/session';
import { useUiPreferences } from '../state/ui-preferences';
import { createFilesRemote } from '../data/remote/files-remote';
import { openUserData } from '../data/local/user-data';
import { DEMO_USER_ID } from '../data/local/demo-data';
import { createRuntime } from './runtime';

// The demo database cannot be opened in this test (a broken or blocked browser store), except in
// the tests that set `realDemo`.
const demoSwitch = vi.hoisted(() => ({ real: false }));
// Counts the asks for an instant theme change (SPEC-petcare-003 5.11.3 "Fade"); the real function still runs.
const skipSpy = vi.hoisted(() => vi.fn());
vi.mock('./theme-runtime', async (original) => {
  const actual = await original<typeof import('./theme-runtime')>();
  return {
    ...actual,
    skipNextThemeFade: () => {
      skipSpy();
      actual.skipNextThemeFade();
    },
  };
});
vi.mock('../data/local/demo-data', async (original) => {
  const actual = await original<typeof import('../data/local/demo-data')>();
  return {
    ...actual,
    seedDemo: () =>
      demoSwitch.real ? actual.seedDemo() : Promise.reject(new Error('storage broken')),
  };
});

const ME: MeSnapshot = {
  user: { id: 'u-runtime', name: 'Pat', email: 'pat@example.com' },
  households: [{ id: 'h1', name: 'Pat pets', role: 'owner' }],
  preferences: DEFAULT_PREFERENCES,
  preferencesUnread: [],
};

const memoryStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    // So sign-out's loop over the stored form stacks really runs.
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
  };
};

const offlineRemote = {
  pull: () => Promise.reject(new NetworkError()),
  push: () => Promise.reject(new NetworkError()),
} as unknown as RemoteApi;

function auth(me: AuthApi['me']): AuthApi {
  return {
    config: () => Promise.reject(new NetworkError()),
    me,
    signInEmail: () => Promise.resolve(),
    signUpEmail: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    socialSignInUrl: () => Promise.resolve(''),
  };
}

let storage: ReturnType<typeof memoryStorage>;
let online: boolean;
let puts: Preferences[];
beforeEach(async () => {
  // A clean device for every test: no database is left over from the one before.
  for (const db of await indexedDB.databases()) if (db.name) indexedDB.deleteDatabase(db.name);
  storage = memoryStorage();
  online = false;
  puts = [];
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  vi.stubGlobal('document', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    visibilityState: 'visible',
  });
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: { method?: string; body?: string }) => {
      if (!online) return Promise.reject(new TypeError('offline'));
      if (url === '/api/me/preferences' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Preferences;
        puts.push(body);
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }),
  );
  demoSwitch.real = false;
  skipSpy.mockClear();
  useUiPreferences.getState().setTheme('time');
  useSessionStore.getState().setSignedOut();
  useConnectivityStore.getState().reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * The runtime's own end point for a start: `resumePreferences` ends with `flush()` on every branch,
 * and a save it makes flushes first. Wait until every flush call since `spy` was last cleared has
 * finished and no new one has begun, so an absence assertion cannot pass before a late write.
 */
function watchFlush() {
  return vi.spyOn(AccountService.prototype, 'flush');
}
async function settled(spy: ReturnType<typeof watchFlush>) {
  await vi.waitFor(() => expect(spy).toHaveBeenCalled());
  let seen = -1;
  while (seen !== spy.mock.results.length) {
    seen = spy.mock.results.length;
    await Promise.all(spy.mock.results.map((r) => r.value as Promise<boolean>));
    // Let the code that was awaiting the flush run on to its next step (a later flush call).
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function signedIn(me: AuthApi['me'] = () => Promise.resolve(ME)) {
  const runtime = createRuntime({ auth: auth(me), remote: offlineRemote });
  await runtime.bootstrap();
  return runtime;
}

describe('start-up robustness', () => {
  it('shows sign-in with a message, never a throw, when /me answers with something unusable', async () => {
    const runtime = createRuntime({
      auth: auth(() => Promise.reject(new AuthError('other'))),
      remote: offlineRemote,
    });
    await expect(runtime.bootstrap()).resolves.toBeUndefined();
    const state = useSessionStore.getState();
    expect(state.status).toBe('signedOut');
    expect(state.startupProblem).toBe(true);
  });

  it('plain offline with nothing stored shows sign-in without the problem message', async () => {
    await signedIn(() => Promise.reject(new NetworkError()));
    const state = useSessionStore.getState();
    expect(state.status).toBe('signedOut');
    expect(state.startupProblem).toBe(false);
  });

  it('uses the remembered session when /me answers with an unexpected status', async () => {
    storage.setItem('petcare-last-session', JSON.stringify(ME));
    const runtime = await signedIn(() => Promise.reject(new AuthError('other')));
    expect(useSessionStore.getState().status).toBe('signedIn');
    await vi.waitFor(() => expect(useConnectivityStore.getState().online).toBe(false));
    await runtime.services.session.signOut();
  });

  it('still opens when something unexpected throws while starting', async () => {
    storage.setItem('petcare-demo', '1');
    const runtime = createRuntime({ auth: auth(() => Promise.resolve(ME)), remote: offlineRemote });
    await expect(runtime.bootstrap()).resolves.toBeUndefined();
    expect(useSessionStore.getState().status).toBe('signedOut');
  });
});

describe('preferences, offline first', () => {
  it('applies a change at once while offline, remembers it, and sends it when back online', async () => {
    const runtime = await signedIn();
    // The first sign-in offers the device zone; settle that before the test's own change.
    await vi.waitFor(() => expect(storage.getItem('petcare-zone-adopted:u-runtime')).toBe('1'));
    const next = { ...DEFAULT_PREFERENCES, weightUnit: 'lb' as const, theme: 'dark' as const };
    const saved = await runtime.services.account.savePreferences(next);

    expect(saved.pending).toBe(true);
    const state = useSessionStore.getState();
    expect(state.preferences.weightUnit).toBe('lb');
    expect(state.preferencesPending).toBe(true);
    const remembered = JSON.parse(storage.getItem('petcare-last-session') ?? '{}') as MeSnapshot;
    expect(remembered.preferences.weightUnit).toBe('lb');
    expect(puts).toHaveLength(0);

    online = true;
    expect(await runtime.services.account.flush()).toBe(true);
    expect(puts.at(-1)).toEqual(next);
    expect(useSessionStore.getState().preferencesPending).toBe(false);
    await runtime.services.session.signOut();
  });

  it('keeps a waiting change across a restart and sends it on the next start', async () => {
    const first = await signedIn();
    await vi.waitFor(() => expect(storage.getItem('petcare-zone-adopted:u-runtime')).toBe('1'));
    await first.services.account.savePreferences({ ...DEFAULT_PREFERENCES, currency: 'EUR' });
    expect(useSessionStore.getState().preferencesPending).toBe(true);

    online = true;
    // A new start: the server still has the old preferences, the device has the newer ones.
    const second = createRuntime({ auth: auth(() => Promise.resolve(ME)), remote: offlineRemote });
    await second.bootstrap();
    await vi.waitFor(() => expect(puts.at(-1)?.currency).toBe('EUR'));
    expect(useSessionStore.getState().preferences.currency).toBe('EUR');
    await vi.waitFor(() => expect(useSessionStore.getState().preferencesPending).toBe(false));
    await second.services.session.signOut();
  });
});

describe('time zone of a new account', () => {
  const pretendZone = (zone: string) => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: zone };
    });
  };

  it('sets the device zone once while the stored zone is still the untouched default', async () => {
    const flush = watchFlush();
    pretendZone('Europe/Paris');
    online = true;
    const runtime = await signedIn();
    await vi.waitFor(() =>
      expect(useSessionStore.getState().preferences.timeZone).toBe('Europe/Paris'),
    );
    await vi.waitFor(() => expect(puts.at(-1)?.timeZone).toBe('Europe/Paris'));

    // The user changes it back; the next start must not override that choice.
    await runtime.services.account.savePreferences({
      ...useSessionStore.getState().preferences,
      timeZone: 'UTC',
    });
    puts.length = 0;
    flush.mockClear();
    const again = createRuntime({ auth: auth(() => Promise.resolve(ME)), remote: offlineRemote });
    await again.bootstrap();
    await settled(flush);
    expect(puts).toHaveLength(0);
    await again.services.session.signOut();
  });

  it('leaves an account that already changed something alone', async () => {
    const flush = watchFlush();
    pretendZone('Europe/Paris');
    online = true;
    const changed = { ...ME, preferences: { ...DEFAULT_PREFERENCES, weightUnit: 'lb' as const } };
    const runtime = await signedIn(() => Promise.resolve(changed));
    await settled(flush);
    expect(useSessionStore.getState().preferences.timeZone).toBe('UTC');
    expect(puts).toHaveLength(0);
    await runtime.services.session.signOut();
  });
});

/** Puts a copy straight into this user's device database, as an earlier session would have left it. */
async function seedSetting(userId: string, key: string, value: unknown) {
  const seed = openUserData(userId, offlineRemote, createFilesRemote(), {
    onChanged: () => undefined,
    onStatus: () => undefined,
  });
  await seed.writeSetting(key, JSON.stringify(value));
  seed.close();
}

describe('tolerant reads of the account preferences', () => {
  const pretendZone = (zone: string) => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: zone };
    });
  };

  it("T1-4: a signed-in start with unread fields sends no PUT and leaves the device's theme mode alone", async () => {
    const flush = watchFlush();
    pretendZone('Asia/Kathmandu');
    online = true;
    useUiPreferences.getState().setTheme('light');
    const unread = ['dateFormat', 'pushTypes', 'theme'];
    const partial = {
      ...ME,
      preferences: { ...DEFAULT_PREFERENCES, weightUnit: 'lb' as const },
      preferencesUnread: unread,
    };
    const runtime = await signedIn(() => Promise.resolve(partial));
    await settled(flush);
    expect(puts).toHaveLength(0);
    expect(useUiPreferences.getState().theme).toBe('light');
    expect(storage.getItem('petcare-theme')).toBe('light');
    expect(useSessionStore.getState().preferencesUnread).toEqual(unread);
    expect(useSessionStore.getState().preferences.timeZone).toBe('UTC');
    // The offer of the device zone is not spent: an updated app can still make it.
    expect(storage.getItem('petcare-zone-adopted:u-runtime')).toBeNull();
    await runtime.services.session.signOut();
  });

  it('T1-4: readJson reads a device or waiting copy with an unread field as null, and the demo keeps what it can read', async () => {
    // The waiting copy and the device copy go through readJson: with an unread field they read as null.
    const flush = watchFlush();
    pretendZone('UTC');
    online = true;
    await seedSetting('u-runtime', 'preferencesPending', {
      ...DEFAULT_PREFERENCES,
      weightUnit: 'lb',
      dateFormat: 'ymd',
    });
    const runtime = await signedIn();
    await settled(flush);
    expect(puts).toHaveLength(0);
    expect(useSessionStore.getState().preferences.weightUnit).toBe('kg');
    expect(useSessionStore.getState().preferencesPending).toBe(false);
    await runtime.services.session.signOut();

    // The demo's own copy: every readable field is kept, and the mode moves only when it was read.
    demoSwitch.real = true;
    storage.setItem('petcare-demo', '1');
    useUiPreferences.getState().setTheme('light');
    await seedSetting(DEMO_USER_ID, 'demoPreferences', {
      ...DEFAULT_PREFERENCES,
      weightUnit: 'lb',
      theme: 'sepia',
    });
    const demo = createRuntime({ auth: auth(() => Promise.resolve(ME)), remote: offlineRemote });
    await demo.bootstrap();
    expect(useSessionStore.getState().demo).toBe(true);
    expect(useSessionStore.getState().preferences.weightUnit).toBe('lb');
    expect(useUiPreferences.getState().theme).toBe('light');
    await demo.services.session.exitDemo();

    storage.setItem('petcare-demo', '1');
    await seedSetting(DEMO_USER_ID, 'demoPreferences', { ...DEFAULT_PREFERENCES, theme: 'dusk' });
    const again = createRuntime({ auth: auth(() => Promise.resolve(ME)), remote: offlineRemote });
    await again.bootstrap();
    expect(useUiPreferences.getState().theme).toBe('dusk');
    await again.services.session.exitDemo();
  });

  it('F5: a restored waiting save empties the unread list in the offline copy of the session', async () => {
    const flush = watchFlush();
    await seedSetting('u-runtime', 'preferencesPending', {
      ...DEFAULT_PREFERENCES,
      currency: 'EUR',
    });
    const stale = { ...ME, preferences: DEFAULT_PREFERENCES, preferencesUnread: ['theme'] };
    const runtime = await signedIn(() => Promise.resolve(stale));
    await settled(flush);
    expect(useSessionStore.getState().preferencesUnread).toEqual([]);
    const remembered = JSON.parse(storage.getItem('petcare-last-session') ?? '{}') as MeSnapshot;
    expect(remembered.preferences.currency).toBe('EUR');
    expect(remembered.preferencesUnread).toEqual([]);
    await runtime.services.session.signOut();
  });

  it("T1-5: at sign-in and start the account's theme becomes the device's, unless a save is waiting", async () => {
    const dusk = { ...ME, preferences: { ...DEFAULT_PREFERENCES, theme: 'dusk' as const } };

    // At sign-in.
    useUiPreferences.getState().setTheme('light');
    const first = createRuntime({ auth: auth(() => Promise.resolve(dusk)), remote: offlineRemote });
    await first.services.session.signInEmail('pat@example.com', 'password-1');
    await vi.waitFor(() => expect(useUiPreferences.getState().theme).toBe('dusk'));
    expect(storage.getItem('petcare-theme')).toBe('dusk');
    await first.services.session.signOut();

    // At start, offline, from the recalled session.
    useUiPreferences.getState().setTheme('light');
    storage.setItem('petcare-last-session', JSON.stringify(dusk));
    const second = createRuntime({
      auth: auth(() => Promise.reject(new NetworkError())),
      remote: offlineRemote,
    });
    await second.bootstrap();
    await vi.waitFor(() => expect(useUiPreferences.getState().theme).toBe('dusk'));
    await second.services.session.signOut();

    // With a save waiting, the waiting theme wins.
    const flush = watchFlush();
    useUiPreferences.getState().setTheme('light');
    await seedSetting('u-runtime', 'preferencesPending', {
      ...DEFAULT_PREFERENCES,
      theme: 'dark',
    });
    const third = createRuntime({ auth: auth(() => Promise.resolve(dusk)), remote: offlineRemote });
    await third.bootstrap();
    await settled(flush);
    expect(useUiPreferences.getState().theme).toBe('dark');
    await third.services.session.signOut();
  });
});

// SPEC-petcare-003 5.11.3 "Fade" (IF-081): a mode applied at sign-in or start is instant. The hook's skip is
// unit-tested in theme-runtime.test.ts; these cases prove the runtime asks for it where the spec says.
describe('T2-7: the runtime asks for an instant change at sign-in and start', () => {
  const dusk = { ...ME, preferences: { ...DEFAULT_PREFERENCES, theme: 'dusk' as const } };

  it('sign-in asks once when the account mode differs from the device, never when it is equal', async () => {
    const flush = watchFlush();
    useUiPreferences.getState().setTheme('light');
    const differ = createRuntime({
      auth: auth(() => Promise.resolve(dusk)),
      remote: offlineRemote,
    });
    await differ.services.session.signInEmail('pat@example.com', 'password-1');
    await vi.waitFor(() => expect(useUiPreferences.getState().theme).toBe('dusk'));
    await settled(flush);
    expect(skipSpy).toHaveBeenCalledTimes(1);
    await differ.services.session.signOut();

    skipSpy.mockClear();
    flush.mockClear();
    useUiPreferences.getState().setTheme('dusk');
    const equal = createRuntime({ auth: auth(() => Promise.resolve(dusk)), remote: offlineRemote });
    await equal.services.session.signInEmail('pat@example.com', 'password-1');
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('signedIn'));
    await settled(flush);
    expect(skipSpy).not.toHaveBeenCalled();
    await equal.services.session.signOut();
  });

  it('a start from the recalled session asks once when the mode differs, never when it is equal', async () => {
    const flush = watchFlush();
    storage.setItem('petcare-last-session', JSON.stringify(dusk));
    useUiPreferences.getState().setTheme('light');
    const differ = createRuntime({
      auth: auth(() => Promise.reject(new NetworkError())),
      remote: offlineRemote,
    });
    await differ.bootstrap();
    await vi.waitFor(() => expect(useUiPreferences.getState().theme).toBe('dusk'));
    await settled(flush);
    expect(skipSpy).toHaveBeenCalledTimes(1);
    await differ.services.session.signOut();

    skipSpy.mockClear();
    flush.mockClear();
    storage.setItem('petcare-last-session', JSON.stringify(dusk));
    useUiPreferences.getState().setTheme('dusk');
    const equal = createRuntime({
      auth: auth(() => Promise.reject(new NetworkError())),
      remote: offlineRemote,
    });
    await equal.bootstrap();
    await vi.waitFor(() => expect(useSessionStore.getState().status).toBe('signedIn'));
    await settled(flush);
    expect(skipSpy).not.toHaveBeenCalled();
    await equal.services.session.signOut();
  });

  it('the waiting-save branch asks once when the waiting theme differs, never when it is equal', async () => {
    const flush = watchFlush();
    useUiPreferences.getState().setTheme('light');
    await seedSetting('u-runtime', 'preferencesPending', { ...DEFAULT_PREFERENCES, theme: 'dark' });
    const differ = createRuntime({
      auth: auth(() => Promise.resolve(dusk)),
      remote: offlineRemote,
    });
    await differ.bootstrap();
    await settled(flush);
    expect(useUiPreferences.getState().theme).toBe('dark');
    expect(skipSpy).toHaveBeenCalledTimes(1);
    await differ.services.session.signOut();

    skipSpy.mockClear();
    flush.mockClear();
    await seedSetting('u-runtime', 'preferencesPending', { ...DEFAULT_PREFERENCES, theme: 'dark' });
    useUiPreferences.getState().setTheme('dark');
    const equal = createRuntime({ auth: auth(() => Promise.resolve(dusk)), remote: offlineRemote });
    await equal.bootstrap();
    await settled(flush);
    expect(skipSpy).not.toHaveBeenCalled();
    await equal.services.session.signOut();
  });
});

describe('T2: sign-out keeps the device theme', () => {
  it('petcare-theme is still stored after signing out, and the mode is unchanged', async () => {
    const flush = watchFlush();
    const dusk = { ...ME, preferences: { ...DEFAULT_PREFERENCES, theme: 'dusk' as const } };
    useUiPreferences.getState().setTheme('light');
    const runtime = createRuntime({
      auth: auth(() => Promise.resolve(dusk)),
      remote: offlineRemote,
    });
    await runtime.services.session.signInEmail('pat@example.com', 'password-1');
    await vi.waitFor(() => expect(useUiPreferences.getState().theme).toBe('dusk'));
    await settled(flush);
    storage.setItem(`${FORM_STACK_PREFIX}probe`, 'x');
    await runtime.services.session.signOut();
    expect(storage.getItem(`${FORM_STACK_PREFIX}probe`)).toBeNull();
    expect(useSessionStore.getState().status).toBe('signedOut');
    expect(storage.getItem('petcare-theme')).toBe('dusk');
    expect(useUiPreferences.getState().theme).toBe('dusk');
  });
});
