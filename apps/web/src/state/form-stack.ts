import { create } from 'zustand';

/**
 * The form stack (SPEC-petcare-004 5.7.5): forms opened from a picker's "+ Add new" stack over the
 * form below. This is a leaf (`client-state-limits`): history is injected by the host (`configure`),
 * never imported, so the store has no idea what a router is.
 */

export type FormKind = 'contact' | 'vaccination' | 'visit' | 'medication' | 'symptom' | 'condition';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Draft = Record<string, Json>;

export interface StackEntry {
  id: string;
  kind: FormKind;
  mode: 'add' | 'edit';
  args: Json;
  draft: Draft;
  dirty: boolean;
  savedAt: number;
  /** `entryId` may name a parent that is not in the stack, such as 'log'. */
  returnTo?: { entryId: string; field: string; multiple: boolean };
  /** The opener's `data-focus` value. */
  opener?: string;
}

export interface StackResult {
  to: string;
  field: string;
  id: string;
  label: string;
}

export interface StackScope {
  userId: string;
  householdId: string;
  demo: boolean;
}

export interface OpenOptions {
  returnTo?: StackEntry['returnTo'];
  opener?: string;
  mode?: 'add' | 'edit';
  draft?: Draft;
}

export const STORAGE_PREFIX = 'petcare-form-stack:';
const STORAGE_VERSION = 'v1';
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const WRITE_DELAY_MS = 300;

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

interface Env {
  /** Pushes one same-URL history entry carrying `{ formStack: id }`. */
  push: (id: string) => void;
  /** Consumes one history entry. */
  back: () => void;
  /** The route path a root entry is opened on. */
  getPath: () => string;
  now: () => number;
  storage: () => KeyValueStore | null;
}

const env: Env = {
  push: () => undefined,
  back: () => undefined,
  getPath: () => '/',
  now: () => Date.now(),
  storage: () => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  },
};

interface Stored {
  path: string;
  savedAt: number;
  entries: StackEntry[];
}

interface FormStackState {
  entries: StackEntry[];
  /** The route path the root entry was opened on. */
  path: string | null;
  /** A stored stack the resume notice offers. */
  pending: { path: string; entries: StackEntry[] } | null;
  results: StackResult | null;
  /** The entry whose discard dialog is showing. */
  discarding: string | null;
  /** How many of the stack's own `history.back()` calls have not reported their popstate yet. */
  expectPop: number;
  scope: StackScope | null;
  configure: (partial: Partial<Env>) => void;
  setScope: (scope: StackScope | null) => void;
  open: (kind: FormKind, args: Json, opts?: OpenOptions) => string;
  setDraft: (id: string, draft: Draft) => void;
  /** The one idempotent close: pops the entry, and for 'ui' consumes its history entry. */
  close: (id: string, via: 'pop' | 'ui') => void;
  /** A close path that asks first when the entry is dirty (Cancel, x, Escape, the backdrop, Back). */
  requestClose: (id: string, via: 'pop' | 'ui') => void;
  keepEditing: () => void;
  /** The router reported a popstate whose history state names `stateId` (or none). */
  onPop: (stateId: string | null) => void;
  complete: (id: string, result: { id: string; label: string }) => void;
  clear: () => void;
  /** Reopens the stored stack; `keep` refuses entries that can no longer be saved. Returns how many were dropped. */
  resume: (keep?: (entry: StackEntry) => boolean) => number;
  discardPending: () => void;
  takeResult: (to: string) => StackResult | null;
  /** Writes (or removes) the stored stack now. */
  flush: () => void;
}

let counter = 0;
/** The draft at open, to tell the first real change from a re-render. */
const baselines = new Map<string, string>();
/** What the last close left behind, for the host's focus step. */
let lastClosed: StackEntry | null = null;
export const takeLastClosed = (): StackEntry | null => {
  const entry = lastClosed;
  lastClosed = null;
  return entry;
};
let timer: ReturnType<typeof setTimeout> | null = null;

const keyFor = (scope: StackScope) =>
  `${STORAGE_PREFIX}${STORAGE_VERSION}:${scope.userId}:${scope.householdId}`;

/** A picked file is not JSON: it is dropped from what is stored. */
function jsonOnly(value: unknown): Json | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) return value.map((v) => jsonOnly(v) ?? null);
  if (typeof value === 'object') {
    if (typeof Blob !== 'undefined' && value instanceof Blob) return undefined;
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) {
      const clean = jsonOnly(v);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

/** Where focus goes when `entry` has closed (UQ-10): the parent's trigger, else the root's opener. */
export function focusSelectorAfterClose(entry: StackEntry): string | null {
  if (entry.returnTo) {
    return `[data-picker-trigger="${entry.returnTo.entryId}:${entry.returnTo.field}"]`;
  }
  return entry.opener ? `[data-focus="${entry.opener}"]` : null;
}

export const useFormStackStore = create<FormStackState>()((set, get) => {
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      get().flush();
    }, WRITE_DELAY_MS);
  };

  const topEntry = () => get().entries[get().entries.length - 1];

  const popTop = (via: 'pop' | 'ui') => {
    const top = topEntry();
    if (!top) return;
    const rest = get().entries.slice(0, -1);
    set({
      entries: rest,
      path: rest.length > 0 ? get().path : null,
      discarding: get().discarding === top.id ? null : get().discarding,
    });
    // Page close: the entry is gone first, then its own history entry is consumed (R-PR2-03).
    if (via === 'ui') {
      set({ expectPop: get().expectPop + 1 });
      env.back();
    }
    lastClosed = top;
    schedule();
  };

  return {
    entries: [],
    path: null,
    pending: null,
    results: null,
    discarding: null,
    expectPop: 0,
    scope: null,
    configure: (partial) => {
      Object.assign(env, partial);
    },
    setScope: (scope) => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      set({ entries: [], path: null, pending: null, discarding: null, expectPop: 0, scope });
      const store = env.storage();
      if (!store || !scope || scope.demo) return;
      // Launch: only this user and household's stack, less than 24 h old, may be offered.
      const mine = keyFor(scope);
      const keys: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k?.startsWith(STORAGE_PREFIX)) keys.push(k);
      }
      for (const k of keys) if (k !== mine) store.removeItem(k);
      const raw = store.getItem(mine);
      if (raw === null) return;
      const parsed = ((): Stored | null => {
        try {
          return JSON.parse(raw) as Stored;
        } catch {
          return null;
        }
      })();
      const fresh =
        parsed !== null &&
        typeof parsed.path === 'string' &&
        Array.isArray(parsed.entries) &&
        parsed.entries.length > 0 &&
        typeof parsed.savedAt === 'number' &&
        env.now() - parsed.savedAt < MAX_AGE_MS;
      if (!parsed || !fresh) {
        store.removeItem(mine);
        return;
      }
      const ids = new Set(parsed.entries.map((e) => e.id));
      const entries = parsed.entries.map((e) => {
        if (e.returnTo && !ids.has(e.returnTo.entryId)) {
          const rest: Partial<StackEntry> = { ...e };
          delete rest.returnTo;
          return rest as StackEntry;
        }
        return e;
      });
      set({ pending: { path: parsed.path, entries } });
    },
    open: (kind, args, opts = {}) => {
      counter += 1;
      const id = `fs-${env.now().toString(36)}-${counter}`;
      const entry: StackEntry = {
        id,
        kind,
        mode: opts.mode ?? 'add',
        args,
        draft: opts.draft ?? {},
        dirty: false,
        savedAt: env.now(),
        ...(opts.returnTo ? { returnTo: opts.returnTo } : {}),
        ...(opts.opener ? { opener: opts.opener } : {}),
      };
      const root = get().entries.length === 0;
      set({
        entries: [...get().entries, entry],
        path: root ? env.getPath() : get().path,
        results: null,
      });
      baselines.set(id, JSON.stringify(jsonOnly(entry.draft)));
      env.push(id);
      schedule();
      return id;
    },
    setDraft: (id, draft) => {
      const entry = get().entries.find((e) => e.id === id);
      if (!entry) return;
      const changed = JSON.stringify(jsonOnly(draft)) !== JSON.stringify(jsonOnly(entry.draft));
      if (!changed) return;
      const dirty = entry.dirty || JSON.stringify(jsonOnly(draft)) !== baselines.get(id);
      set({
        entries: get().entries.map((e) =>
          e.id === id ? { ...e, draft, dirty, savedAt: env.now() } : e,
        ),
      });
      schedule();
    },
    close: (id, via) => {
      // Only the top entry closes; a second call for the same id, or for a parent, does nothing.
      if (topEntry()?.id !== id) return;
      popTop(via);
    },
    requestClose: (id, via) => {
      const top = topEntry();
      if (top?.id !== id) return;
      if (!top.dirty) {
        get().close(id, via);
        return;
      }
      // A dirty entry stays; after a Back its history entry is put back first (R-PR2-27).
      if (via === 'pop') env.push(id);
      set({ discarding: id });
    },
    keepEditing: () => set({ discarding: null }),
    onPop: (stateId) => {
      if (get().expectPop > 0) {
        set({ expectPop: get().expectPop - 1 });
        return;
      }
      // Close the entries above the one the history state names (all when it names none).
      const entries = get().entries;
      const keep = entries.findIndex((e) => e.id === stateId) + 1;
      for (let n = entries.length; n > keep; n -= 1) {
        const top = topEntry();
        if (!top) return;
        if (top.dirty) {
          get().requestClose(top.id, 'pop');
          return;
        }
        popTop('pop');
      }
    },
    complete: (id, result) => {
      const entry = get().entries.find((e) => e.id === id);
      if (!entry || topEntry()?.id !== id) return;
      const to = entry.returnTo;
      if (to) {
        const parent = get().entries.find((e) => e.id === to.entryId);
        if (parent) {
          const current = parent.draft[to.field];
          const list = Array.isArray(current) ? current : [];
          const value: Json = to.multiple
            ? list.includes(result.id)
              ? list
              : [...list, result.id]
            : result.id;
          set({
            entries: get().entries.map((e) =>
              e.id === parent.id
                ? {
                    ...e,
                    draft: { ...e.draft, [to.field]: value },
                    dirty: true,
                    savedAt: env.now(),
                  }
                : e,
            ),
          });
        } else {
          set({ results: { to: to.entryId, field: to.field, ...result } });
        }
      }
      get().close(id, 'ui');
    },
    clear: () => {
      set({ entries: [], path: null, discarding: null, expectPop: 0 });
      schedule();
    },
    resume: (keep) => {
      const pending = get().pending;
      if (!pending || get().entries.length > 0) return 0;
      const kept = keep ? pending.entries.filter(keep) : pending.entries;
      const dropped = pending.entries.length - kept.length;
      if (kept.length === 0) {
        // Nothing left to reopen: the offer goes, and so does what was stored.
        get().discardPending();
        return dropped;
      }
      const ids = new Set(kept.map((e) => e.id));
      const entries = kept.map((e) => {
        if (!e.returnTo || ids.has(e.returnTo.entryId)) return e;
        const rest: Partial<StackEntry> = { ...e };
        delete rest.returnTo;
        return rest as StackEntry;
      });
      set({ entries, path: pending.path, pending: null });
      // One history entry per level, no more.
      for (const entry of entries) env.push(entry.id);
      schedule();
      return dropped;
    },
    discardPending: () => {
      set({ pending: null });
      const scope = get().scope;
      const store = env.storage();
      if (scope && store) store.removeItem(keyFor(scope));
    },
    takeResult: (to) => {
      const results = get().results;
      if (!results || results.to !== to) return null;
      set({ results: null });
      return results;
    },
    flush: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const { scope, entries, path, pending } = get();
      const store = env.storage();
      // Demo writes nothing; while a stored stack is offered, the live one must not overwrite it.
      if (!scope || scope.demo || !store || pending) return;
      const key = keyFor(scope);
      if (!entries.some((e) => e.dirty) || path === null) {
        store.removeItem(key);
        return;
      }
      const clean = entries.map((e) => ({
        ...e,
        args: jsonOnly(e.args) ?? null,
        draft: (jsonOnly(e.draft) ?? {}) as Draft,
      }));
      const value: Stored = { path, savedAt: env.now(), entries: clean };
      try {
        store.setItem(key, JSON.stringify(value));
      } catch {
        // Storage full or blocked: the form works, it is just not kept.
      }
    },
  };
});
