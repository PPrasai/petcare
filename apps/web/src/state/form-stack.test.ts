import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_AGE_MS,
  STORAGE_PREFIX,
  WRITE_DELAY_MS,
  focusSelectorAfterClose,
  takeLastClosed,
  type StackEntry,
  useFormStackStore,
} from './form-stack';

const scope = { userId: 'u1', householdId: 'h1', demo: false };
const KEY = `${STORAGE_PREFIX}v1:u1:h1`;

function memoryStorage() {
  const data = new Map<string, string>();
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

/** A fake history: every push adds an id; back() removes one and, like the browser, reports a pop later. */
function fakeHistory() {
  const log: string[] = [];
  return {
    log,
    push: (id: string) => void log.push(id),
    back: vi.fn(() => void log.pop()),
  };
}

const store = () => useFormStackStore.getState();
let storage: ReturnType<typeof memoryStorage>;
let history: ReturnType<typeof fakeHistory>;
let path = '/pets/p1';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
  storage = memoryStorage();
  history = fakeHistory();
  path = '/pets/p1';
  store().configure({
    push: history.push,
    back: history.back,
    getPath: () => path,
    now: () => Date.now(),
    storage: () => storage,
  });
  store().setScope(scope);
  takeLastClosed();
});

afterEach(() => {
  store().setScope(null);
  vi.useRealTimers();
});

describe('S2-9: stored stack', () => {
  it('S2-9: only a dirty stack is stored, and a stale or foreign stack is removed at launch', () => {
    // A clean stack is not stored.
    const a = store().open('contact', {});
    vi.advanceTimersByTime(WRITE_DELAY_MS);
    expect(storage.getItem(KEY)).toBeNull();

    // A dirty one is, with its route path, 300 ms after the draft changed (not before).
    store().setDraft(a, { name: 'Dr Rai' });
    vi.advanceTimersByTime(WRITE_DELAY_MS - 1);
    expect(storage.getItem(KEY)).toBeNull();
    vi.advanceTimersByTime(1);
    const stored = JSON.parse(storage.getItem(KEY) ?? 'null') as {
      path: string;
      entries: { id: string; draft: { name: string } }[];
    };
    expect(stored.path).toBe('/pets/p1');
    expect(stored.entries.map((e) => e.draft.name)).toEqual(['Dr Rai']);

    // A picked file is dropped, JSON stays.
    store().setDraft(a, { name: 'Dr Rai', file: new Blob(['x']) as unknown as string });
    store().flush();
    expect(JSON.parse(storage.getItem(KEY) ?? '{}').entries[0].draft).toEqual({ name: 'Dr Rai' });

    // The key goes when the stack empties.
    store().close(a, 'ui');
    store().flush();
    expect(storage.getItem(KEY)).toBeNull();

    // Launch: a fresh stack of this user is offered; the key stays until Resume or Discard.
    const entry = (id: string, returnTo?: unknown) => ({
      id,
      kind: 'contact',
      mode: 'add',
      args: {},
      draft: { name: 'x' },
      dirty: true,
      savedAt: Date.now(),
      ...(returnTo ? { returnTo } : {}),
    });
    const write = (key: string, savedAt: number, entries: unknown[]) =>
      storage.setItem(key, JSON.stringify({ path: '/pets/p1', savedAt, entries }));

    write(KEY, Date.now() - (MAX_AGE_MS - 1000), [
      entry('e1', { entryId: 'log', field: 'vet', multiple: false }),
      entry('e2', { entryId: 'e1', field: 'vet', multiple: false }),
    ]);
    store().setScope(scope);
    const pending = store().pending;
    expect(pending?.path).toBe('/pets/p1');
    expect(pending?.entries.map((e) => e.id)).toEqual(['e1', 'e2']);
    // returnTo outside the stack (log) is dropped; one inside stays.
    expect(pending?.entries[0]?.returnTo).toBeUndefined();
    expect(pending?.entries[1]?.returnTo?.entryId).toBe('e1');
    expect(storage.getItem(KEY)).not.toBeNull();

    // Older than 24 h: removed, never offered.
    write(KEY, Date.now() - MAX_AGE_MS - 1, [entry('e1')]);
    store().setScope(scope);
    expect(store().pending).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();

    // Another user or household: removed, never offered.
    const other = `${STORAGE_PREFIX}v1:u2:h1`;
    const otherHousehold = `${STORAGE_PREFIX}v1:u1:h2`;
    write(other, Date.now(), [entry('e1')]);
    write(otherHousehold, Date.now(), [entry('e1')]);
    store().setScope(scope);
    expect(store().pending).toBeNull();
    expect(storage.getItem(other)).toBeNull();
    expect(storage.getItem(otherHousehold)).toBeNull();

    // Demo mode writes nothing (and reads nothing).
    store().setScope({ ...scope, demo: true });
    const d = store().open('contact', {});
    store().setDraft(d, { name: 'x' });
    vi.advanceTimersByTime(WRITE_DELAY_MS * 2);
    store().flush();
    expect(storage.data.size).toBe(0);
  });

  it('does not overwrite a stored stack while it is offered, and Discard removes it', () => {
    storage.setItem(
      KEY,
      JSON.stringify({
        path: '/',
        savedAt: Date.now(),
        entries: [
          {
            id: 'e1',
            kind: 'contact',
            mode: 'add',
            args: {},
            draft: { n: 1 },
            dirty: true,
            savedAt: Date.now(),
          },
        ],
      }),
    );
    const before = storage.getItem(KEY);
    store().setScope(scope);
    const id = store().open('visit', {});
    store().setDraft(id, { a: 1 });
    store().flush();
    expect(storage.getItem(KEY)).toBe(before);
    store().discardPending();
    expect(store().pending).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it('resume restores the entries in order with one history entry per level', () => {
    storage.setItem(
      KEY,
      JSON.stringify({
        path: '/pets/p9',
        savedAt: Date.now(),
        entries: ['e1', 'e2'].map((id) => ({
          id,
          kind: 'visit',
          mode: 'add',
          args: {},
          draft: { id },
          dirty: true,
          savedAt: Date.now(),
        })),
      }),
    );
    store().setScope(scope);
    store().resume();
    expect(store().entries.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(store().path).toBe('/pets/p9');
    expect(history.log).toEqual(['e1', 'e2']);
    expect(store().pending).toBeNull();
  });
});

describe('one idempotent close per level', () => {
  it('close pops the top once whatever the path, and consumes one history entry for a page close', () => {
    const parent = store().open('visit', {});
    const child = store().open(
      'contact',
      {},
      { returnTo: { entryId: parent, field: 'vet', multiple: false } },
    );
    expect(history.log).toEqual([parent, child]);
    store().close(parent, 'ui'); // not the top: nothing
    expect(store().entries).toHaveLength(2);
    store().close(child, 'ui');
    store().close(child, 'ui'); // a second call cannot close the parent
    store().close(child, 'pop');
    expect(store().entries.map((e) => e.id)).toEqual([parent]);
    expect(history.back).toHaveBeenCalledTimes(1);
    // The popstate the stack's own back() causes closes nothing.
    store().onPop(parent);
    expect(store().entries.map((e) => e.id)).toEqual([parent]);
    expect(store().expectPop).toBe(0);
    // The user's Back (state names the parent): closes only the entries above it, never calls back().
    const child2 = store().open('contact', {});
    history.back.mockClear();
    store().onPop(parent);
    expect(store().entries.map((e) => e.id)).toEqual([parent]);
    expect(history.back).not.toHaveBeenCalled();
    expect(child2).not.toBe(child);
    // A popstate naming nothing, or an id no longer in the stack, closes the lot.
    store().open('contact', {});
    store().onPop(null);
    expect(store().entries).toHaveLength(0);
    store().onPop('gone');
    expect(store().entries).toHaveLength(0);
  });

  it('a dialog cancel on a two-level stack closes only the top, and its own popstate closes nothing', () => {
    const a = store().open('visit', {});
    const b = store().open('contact', {});
    store().requestClose(b, 'ui');
    expect(store().entries.map((e) => e.id)).toEqual([a]);
    store().onPop(a);
    expect(store().entries.map((e) => e.id)).toEqual([a]);
  });

  it('a dirty entry asks first; Back puts its history entry back, Keep editing keeps it, Discard closes only it', () => {
    const a = store().open('visit', {});
    const b = store().open('contact', {});
    store().setDraft(b, { name: 'x' });
    history.log.length = 0;
    // The user's Back: history has already moved to the parent.
    store().onPop(a);
    expect(store().entries).toHaveLength(2);
    expect(store().discarding).toBe(b);
    expect(history.log).toEqual([b]);
    store().keepEditing();
    expect(store().discarding).toBeNull();
    expect(store().entries).toHaveLength(2);
    // Discard is then a page close.
    store().onPop(a);
    store().close(b, 'ui');
    expect(store().entries.map((e) => e.id)).toEqual([a]);
    expect(store().discarding).toBeNull();
    expect(history.back).toHaveBeenCalledTimes(1);
  });

  it('dirty is set by the first draft that differs, not by an identical one', () => {
    const id = store().open('contact', {}, { draft: { name: '' } });
    store().setDraft(id, { name: '' });
    expect(store().entries[0]?.dirty).toBe(false);
    store().setDraft(id, { name: 'a' });
    expect(store().entries[0]?.dirty).toBe(true);
    store().setDraft(id, { name: '' });
    expect(store().entries[0]?.dirty).toBe(true);
  });

  it('clear empties the stack without touching history', () => {
    store().open('visit', {});
    history.back.mockClear();
    store().clear();
    expect(store().entries).toHaveLength(0);
    expect(history.back).not.toHaveBeenCalled();
    store().onPop('anything');
    expect(store().entries).toHaveLength(0);
  });
});

describe('complete and the results channel', () => {
  it('complete writes the result into the parent field (single replaces, multi appends once) and marks it dirty', () => {
    const parent = store().open('visit', {});
    const c1 = store().open(
      'contact',
      {},
      { returnTo: { entryId: parent, field: 'vet', multiple: false } },
    );
    store().complete(c1, { id: 'k1', label: 'Dr Rai' });
    expect(store().entries.map((e) => e.id)).toEqual([parent]);
    expect(store().entries[0]?.draft.vet).toBe('k1');
    expect(store().entries[0]?.dirty).toBe(true);
    const c2 = store().open(
      'contact',
      {},
      { returnTo: { entryId: parent, field: 'vet', multiple: false } },
    );
    store().complete(c2, { id: 'k2', label: 'Dr B' });
    expect(store().entries[0]?.draft.vet).toBe('k2');
    for (const id of ['m1', 'm2', 'm2']) {
      const c = store().open(
        'medication',
        {},
        { returnTo: { entryId: parent, field: 'meds', multiple: true } },
      );
      store().complete(c, { id, label: id });
    }
    expect(store().entries[0]?.draft.meds).toEqual(['m1', 'm2']);
  });

  it('S4-4: results reach a non-stack parent once; Cancel delivers nothing', () => {
    const c = store().open(
      'contact',
      {},
      { returnTo: { entryId: 'log', field: 'vet', multiple: false } },
    );
    store().close(c, 'ui'); // Cancel
    expect(store().results).toBeNull();
    const c2 = store().open(
      'contact',
      {},
      { returnTo: { entryId: 'log', field: 'vet', multiple: false } },
    );
    store().complete(c2, { id: 'k9', label: 'Dr Nine' });
    expect(store().entries).toHaveLength(0);
    expect(store().takeResult('other')).toBeNull();
    expect(store().takeResult('log')).toEqual({
      to: 'log',
      field: 'vet',
      id: 'k9',
      label: 'Dr Nine',
    });
    expect(store().takeResult('log')).toBeNull();
  });
});

describe('S2-11 unit: the focus target after a close', () => {
  it('a child returns to the parent trigger, a root to its opener data-focus', () => {
    const parent = store().open('visit', {}, { opener: 'visit-add' });
    const link = { entryId: parent, field: 'vet', multiple: false };
    const child = store().open('contact', {}, { returnTo: link });
    const [root, level] = store().entries;
    if (!root || !level) throw new Error('two levels expected');
    expect(focusSelectorAfterClose(level)).toBe(`[data-picker-trigger="${parent}:vet"]`);
    expect(focusSelectorAfterClose(root)).toBe('[data-focus="visit-add"]');
    store().close(child, 'ui');
    expect(takeLastClosed()?.id).toBe(child);
    expect(takeLastClosed()).toBeNull();
    const swapped: StackEntry = { ...root };
    delete swapped.opener;
    expect(focusSelectorAfterClose(swapped)).toBeNull();
  });
});

describe('review S2 F10: expectPop is a count', () => {
  it('two page closes before the first popstate swallow two pops, and the next is a user Back', () => {
    const a = store().open('visit', {});
    const b = store().open('contact', {});
    const c = store().open('contact', {});
    store().close(c, 'ui');
    store().close(b, 'ui');
    expect(store().expectPop).toBe(2);
    // A level opens before the first popstate lands.
    store().onPop(a);
    expect(store().expectPop).toBe(1);
    const d = store().open('contact', {});
    store().onPop(a);
    expect(store().expectPop).toBe(0);
    expect(store().entries.map((e) => e.id)).toEqual([a, d]);
    // Now a pop is the user's Back: it closes d.
    store().onPop(a);
    expect(store().entries.map((e) => e.id)).toEqual([a]);
  });
});

describe('review S2 F9: resume keeps only the entries that can still be saved', () => {
  const seed = () =>
    storage.setItem(
      KEY,
      JSON.stringify({
        path: '/pets/p9',
        savedAt: Date.now(),
        entries: [
          {
            id: 'e1',
            kind: 'visit',
            mode: 'edit',
            args: { recordId: 'gone' },
            draft: {},
            dirty: true,
            savedAt: Date.now(),
          },
          {
            id: 'e2',
            kind: 'contact',
            mode: 'add',
            args: {},
            draft: {},
            dirty: true,
            savedAt: Date.now(),
            returnTo: { entryId: 'e1', field: 'contactId', multiple: false },
          },
        ],
      }),
    );

  it('drops the entries keep() refuses, frees a child of a dropped parent, and says how many went', () => {
    seed();
    store().setScope(scope);
    const dropped = store().resume((e) => e.id !== 'e1');
    expect(dropped).toBe(1);
    expect(store().entries.map((e) => e.id)).toEqual(['e2']);
    expect(store().entries[0]?.returnTo).toBeUndefined();
    expect(history.log).toEqual(['e2']);
  });

  it('opens nothing and clears the offer when every entry is refused', () => {
    seed();
    store().setScope(scope);
    expect(store().resume(() => false)).toBe(2);
    expect(store().entries).toHaveLength(0);
    expect(store().pending).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
    expect(history.log).toEqual([]);
  });
});
