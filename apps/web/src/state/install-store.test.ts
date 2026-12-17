import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'petcare-install';
const DAY = '2027-03-27';

function memoryStorage(initial?: Record<string, string>) {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const stored = (opens: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, opens, notNow: null, never: false, installed: false, ...extra });

type Storage = ReturnType<typeof memoryStorage>;

/** A fresh module each time: the once-per-load flag and the kept event live in module scope. */
async function load(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> | null,
  opts: { noAccount?: boolean; phone?: boolean; standalone?: boolean; today?: string } = {},
) {
  vi.resetModules();
  const mod = await import('./install-store');
  mod.useInstallStore.getState().configure({
    storage: () => storage,
    today: () => opts.today ?? DAY,
    device: () => ({
      phoneOrTablet: opts.phone ?? true,
      installed: opts.standalone ?? false,
    }),
    noAccount: () => opts.noAccount ?? false,
  });
  return mod.useInstallStore;
}

const readOpens = (s: Storage) => JSON.parse(s.data.get(KEY) ?? '{}').opens as number | undefined;

describe('install store (AC-265 store rows)', () => {
  beforeEach(() => vi.resetModules());

  it('storage whose read throws gives no invitation, in no-account mode too', async () => {
    for (const noAccount of [false, true]) {
      const broken = {
        ...memoryStorage(),
        getItem: () => {
          throw new Error('blocked');
        },
      };
      const store = await load(broken, { noAccount });
      store.getState().recordOpen();
      expect(store.getState().due).toBe(false);
    }
  });

  it('storage whose write throws gives no invitation, in no-account mode too', async () => {
    for (const noAccount of [false, true]) {
      const backing = memoryStorage({ [KEY]: stored(5) });
      const broken = {
        ...backing,
        getItem: backing.getItem,
        setItem: () => {
          throw new Error('quota');
        },
      };
      const store = await load(broken, { noAccount });
      store.getState().recordOpen();
      expect(store.getState().due).toBe(false);
    }
  });

  it('an accepted install is kept for this page even when storage throws (F-04)', async () => {
    const backing = memoryStorage({ [KEY]: stored(5) });
    const broken = {
      ...backing,
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const store = await load(broken);
    store.getState().recordOpen();
    store.getState().answer('installed');
    expect(store.getState().installed).toBe(true);
    expect(store.getState().due).toBe(false);
  });

  it('no storage at all gives no invitation', async () => {
    const store = await load(null, { noAccount: true });
    store.getState().recordOpen();
    expect(store.getState().due).toBe(false);
  });

  it('a second recordOpen in one load adds nothing', async () => {
    const storage = memoryStorage();
    const store = await load(storage);
    store.getState().recordOpen();
    store.getState().recordOpen();
    store.getState().recordOpen();
    expect(readOpens(storage)).toBe(1);
    expect(store.getState().due).toBe(false);
  });

  it('the count read back equals the store: the 3rd opening (a new load each) is due', async () => {
    const storage = memoryStorage();
    for (let load_ = 1; load_ <= 3; load_ += 1) {
      const store = await load(storage);
      store.getState().recordOpen();
      expect(readOpens(storage)).toBe(load_);
      expect(store.getState().due).toBe(load_ === 3);
    }
  });

  it('the store is set in the same call that writes the count', async () => {
    const storage = memoryStorage({ [KEY]: stored(2) });
    const store = await load(storage);
    store.getState().recordOpen();
    expect(readOpens(storage)).toBe(3);
    expect(store.getState().due).toBe(true);
  });

  it('in no-account mode the 1st opening is due', async () => {
    const store = await load(memoryStorage(), { noAccount: true });
    store.getState().recordOpen();
    expect(store.getState().due).toBe(true);
  });

  it('counts openings on a desktop but is never due there', async () => {
    const storage = memoryStorage({ [KEY]: stored(7) });
    const store = await load(storage, { phone: false });
    store.getState().recordOpen();
    expect(readOpens(storage)).toBe(8);
    expect(store.getState().due).toBe(false);
  });

  it('an unreadable stored value is a fresh state', async () => {
    const storage = memoryStorage({ [KEY]: '{oops' });
    const store = await load(storage);
    store.getState().recordOpen();
    expect(readOpens(storage)).toBe(1);
  });

  it('is not due when the app runs standalone, and reports installed', async () => {
    const store = await load(memoryStorage({ [KEY]: stored(9) }), { standalone: true });
    store.getState().recordOpen();
    expect(store.getState().due).toBe(false);
    expect(store.getState().installed).toBe(true);
  });

  it('a "never" written by another tab survives a later "Not now" here', async () => {
    const storage = memoryStorage({ [KEY]: stored(3) });
    const store = await load(storage);
    store.getState().recordOpen();
    expect(store.getState().due).toBe(true);
    // Another tab answers "Don't ask again" after this one loaded.
    storage.data.set(KEY, stored(4, { never: true }));
    store.getState().answer('notNow');
    const now = JSON.parse(storage.data.get(KEY) as string);
    expect(now.never).toBe(true);
    expect(now.opens).toBe(4);
    expect(now.notNow).toBe(DAY);
    expect(store.getState().due).toBe(false);
  });

  it('an answer writes the day and removes the invitation', async () => {
    const storage = memoryStorage({ [KEY]: stored(2) });
    const store = await load(storage);
    store.getState().recordOpen();
    expect(store.getState().due).toBe(true);
    store.getState().answer('notNow');
    expect(store.getState().due).toBe(false);
    expect(JSON.parse(storage.data.get(KEY) as string).notNow).toBe(DAY);
  });

  it('answer("never") and answer("installed") are stored', async () => {
    const storage = memoryStorage({ [KEY]: stored(2) });
    const store = await load(storage);
    store.getState().recordOpen();
    store.getState().answer('installed');
    expect(store.getState().installed).toBe(true);
    expect(JSON.parse(storage.data.get(KEY) as string).installed).toBe(true);
    store.getState().answer('never');
    expect(JSON.parse(storage.data.get(KEY) as string).never).toBe(true);
  });

  it('an answer whose write throws does not throw', async () => {
    const backing = memoryStorage({ [KEY]: stored(2) });
    const store = await load({
      ...backing,
      getItem: backing.getItem,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(() => store.getState().answer('never')).not.toThrow();
    expect(store.getState().due).toBe(false);
  });

  it('offer keeps the event, clears installed and allows a prompt', async () => {
    const storage = memoryStorage({ [KEY]: stored(3, { installed: true }) });
    const store = await load(storage);
    const event = {
      prompt: vi.fn(async () => undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    };
    store.getState().offer(event);
    expect(store.getState().canPrompt).toBe(true);
    expect(JSON.parse(storage.data.get(KEY) as string).installed).toBe(false);
  });

  it('promptInstall with no event answers "none" and does nothing else', async () => {
    const storage = memoryStorage({ [KEY]: stored(3) });
    const store = await load(storage);
    expect(await store.getState().promptInstall()).toBe('none');
    expect(JSON.parse(storage.data.get(KEY) as string).notNow).toBeNull();
  });

  it('promptInstall: accepted installs, and the event is dropped', async () => {
    const storage = memoryStorage({ [KEY]: stored(3) });
    const store = await load(storage);
    const prompt = vi.fn(async () => undefined);
    store
      .getState()
      .offer({ prompt, userChoice: Promise.resolve({ outcome: 'accepted' as const }) });
    expect(await store.getState().promptInstall()).toBe('accepted');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(store.getState().canPrompt).toBe(false);
    expect(store.getState().installed).toBe(true);
    expect(await store.getState().promptInstall()).toBe('none');
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('promptInstall: dismissed counts as "Not now"', async () => {
    const storage = memoryStorage({ [KEY]: stored(3) });
    const store = await load(storage);
    store.getState().offer({
      prompt: async () => undefined,
      userChoice: Promise.resolve({ outcome: 'dismissed' as const }),
    });
    expect(await store.getState().promptInstall()).toBe('dismissed');
    expect(JSON.parse(storage.data.get(KEY) as string).notNow).toBe(DAY);
    expect(store.getState().canPrompt).toBe(false);
  });

  it('promptInstall: a prompt() that throws resolves to "none" and drops the event', async () => {
    const storage = memoryStorage({ [KEY]: stored(3) });
    const store = await load(storage);
    store.getState().offer({
      prompt: () => {
        throw new Error('used');
      },
      userChoice: new Promise<{ outcome: 'dismissed' }>(() => undefined),
    });
    expect(await store.getState().promptInstall()).toBe('none');
    expect(store.getState().canPrompt).toBe(false);
    expect(JSON.parse(storage.data.get(KEY) as string).notNow).toBeNull();
  });
});
