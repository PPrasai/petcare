import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/** One row of a keyed list: the item, and whether it is leaving (kept for its exit). */
export interface PresenceRow<T> {
  key: string;
  item: T;
  leaving: boolean;
}

const LEAVE_CLASS = 'leaving';
const LEAVE_ANIMATION = 'row-leave';

/** Reduced motion, or no way to ask (no `matchMedia`, as in a test DOM): nothing is held, nothing moves. */
const reduces = (): boolean =>
  typeof window === 'undefined' ||
  typeof window.matchMedia !== 'function' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A token of the page (`--dur-2`, `--ease-out`), or `fallback` where there is no style. */
function token(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === '' ? fallback : value;
}

/** How long to wait for the exit's own end: `--dur-2` plus 50 ms, for when no animation event comes. */
function leaveMs(): number {
  const dur = parseFloat(token('--dur-2', '160'));
  return (Number.isFinite(dur) ? dur : 160) + 50;
}

/**
 * Merges the rows still on the page with the list as it is now: every current item, in order, and
 * each key that went kept as leaving, after the key that was before it (SPEC-petcare-003 5.12.4).
 */
export function mergeRows<T>(
  before: readonly PresenceRow<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
  hold: boolean,
  all?: readonly T[],
): PresenceRow<T>[] {
  const next: PresenceRow<T>[] = items.map((item) => ({ key: keyOf(item), item, leaving: false }));
  if (!hold) return next;
  const present = new Set(next.map((r) => r.key));
  // A key that is only filtered out of `items` still exists in `all`: it is hidden, not removed.
  const exists = all ? new Set(all.map(keyOf)) : present;
  before.forEach((row, at) => {
    if (present.has(row.key) || exists.has(row.key)) return;
    let index = 0;
    for (let i = at - 1; i >= 0; i--) {
      const previous = before[i];
      const found = previous ? next.findIndex((r) => r.key === previous.key) : -1;
      if (found >= 0) {
        index = found + 1;
        break;
      }
    }
    next.splice(index, 0, { ...row, leaving: true });
    present.add(row.key);
  });
  return next;
}

const sameKeys = <T>(a: readonly PresenceRow<T>[], b: readonly PresenceRow<T>[]): boolean =>
  a.length === b.length && a.every((r, i) => r.key === b[i]?.key && r.leaving === b[i]?.leaving);

/** The row elements of a list, in the order of its rows: its element children, or those the selector finds. */
const elementsOf = (list: HTMLElement, selector: string | undefined): HTMLElement[] =>
  selector
    ? Array.from(list.querySelectorAll<HTMLElement>(selector))
    : (Array.from(list.children) as HTMLElement[]);

function markLeaving(el: HTMLElement): void {
  // Focus never waits on the exit: a focused element inside lets go now, as it does when a row is removed.
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && el.contains(focused)) focused.blur();
  el.classList.add(LEAVE_CLASS);
  el.setAttribute('inert', '');
  el.setAttribute('aria-hidden', 'true');
}

/** A key that came back: the exit is cancelled and the same node is live again. */
function unmarkLeaving(el: HTMLElement): void {
  if (!el.classList.contains(LEAVE_CLASS)) return;
  el.getAnimations?.().forEach((a) => {
    if ((a as Animation & { animationName?: string }).animationName === LEAVE_ANIMATION) a.cancel();
  });
  el.classList.remove(LEAVE_CLASS);
  el.removeAttribute('inert');
  el.removeAttribute('aria-hidden');
}

export interface PresenceOptions<T> {
  /** The list before a filter: a key the filter hides is not removed. */
  all?: readonly T[];
  /** The row elements inside the list element, one per row in order (default: its element children). */
  selector?: string;
  /** The list element's ref, when the page needs it too. */
  ref?: RefObject<HTMLElement | null>;
}

/**
 * A keyed list that lets a removed row leave (SPEC-petcare-003 5.12.4, M4). Render `rows` (every
 * current item plus each one that is leaving, its last item) inside the element that gets `ref`;
 * each row renders exactly one element child of it, in order. A key that goes keeps its node for one
 * exit as `.leaving`, `inert` and `aria-hidden="true"`; the row ends on its animation (a timer is the
 * fallback, and waits while the animation is paused). A key that comes back during the exit cancels
 * it and keeps the same node. The rows below a gone row move to their places by FLIP: one measure,
 * then `translateY` to 0 with `element.animate`. Under reduce nothing is held and nothing moves.
 */
export function usePresence<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  { all, selector, ref: own }: PresenceOptions<T> = {},
): {
  rows: PresenceRow<T>[];
  /** Spread on the list element: its ref. A row's exit ends on the list's own `animationend` listener. */
  listProps: { ref: RefObject<never> };
} {
  const mine = useRef<HTMLElement | null>(null);
  const ref = own ?? mine;
  const latest = useRef<PresenceRow<T>[]>([]);
  // Where the live rows stood before the last change of keys (F-14): the FLIP's "first".
  const tops = useRef(new Map<string, number>());
  const prevKeys = useRef('');
  const timers = useRef(new Map<string, number>());
  // Each key's item as of the last commit, so a leaving row shows its last state, not an older one.
  const seen = useRef(new Map<string, T>());
  // What the page shows, with the rows that are leaving: it changes only when a key comes or goes.
  const [shown, setShown] = useState<PresenceRow<T>[]>(() => mergeRows([], items, keyOf, false));
  const rows = mergeRows(shown, items, keyOf, !reduces(), all);

  const drop = useCallback((key: string) => {
    window.clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    setShown((cur) =>
      cur.some((r) => r.key === key && r.leaving) ? cur.filter((r) => r.key !== key) : cur,
    );
  }, []);

  // A native listener, not React's onAnimationEnd: React picks that event's name once, at load, from
  // what the DOM offers, and a DOM without AnimationEvent (jsdom) gets `webkitAnimationEnd`, which a
  // plain `animationend` never reaches. The list can mount after the hook, so it is (re)bound per commit.
  const onEnd = useRef<(event: Event) => void>(() => undefined);
  const listener = useRef((event: Event) => onEnd.current(event));
  const bound = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    onEnd.current = (event: Event) => {
      const list = ref.current;
      const el = event.target;
      if (!list || !(el instanceof HTMLElement) || !el.classList.contains(LEAVE_CLASS)) return;
      const row = latest.current[elementsOf(list, selector).indexOf(el)];
      if (row?.leaving) drop(row.key);
    };
    const list = ref.current;
    if (bound.current === list) return;
    bound.current?.removeEventListener('animationend', listener.current);
    list?.addEventListener('animationend', listener.current);
    bound.current = list;
  });

  // After every commit, on purpose: it marks the rows, measures them and keeps the last item of each
  // key. Its one state update only happens when a leaving row's item is older than the last seen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    latest.current = rows;
    const before = seen.current;
    const fresh = rows.map((r) => {
      const last = before.get(r.key);
      return r.leaving && last !== undefined && last !== r.item ? { ...r, item: last } : r;
    });
    seen.current = new Map(fresh.map((r) => [r.key, r.item]));
    if (fresh.some((r, i) => r !== rows[i])) setShown(fresh);
    const list = ref.current;
    if (!list) return;
    const els = elementsOf(list, selector);
    const keysNow = rows.map((r) => r.key).join('|');
    const changed = keysNow !== prevKeys.current;
    prevKeys.current = keysNow;
    const first = tops.current;
    const here = new Map<string, number>();
    const move: [HTMLElement, number][] = [];
    rows.forEach((row, i) => {
      const el = els[i];
      if (!el) return;
      if (row.leaving) {
        if (!el.classList.contains(LEAVE_CLASS)) markLeaving(el);
        if (!timers.current.has(row.key)) {
          timers.current.set(
            row.key,
            window.setTimeout(() => {
              timers.current.delete(row.key);
              const anims = el.getAnimations?.() ?? [];
              // A held (paused) exit is not over: its animation event ends the row.
              if (anims.some((a) => a.playState === 'paused')) return;
              // A running exit (slowed, or started late) is waited on, up to 10 x `--dur-3`.
              const running = anims.filter((a) => a.playState === 'running' && a.finished);
              if (running.length === 0) {
                drop(row.key);
                return;
              }
              const cap = (parseFloat(token('--dur-3', '240')) || 240) * 10;
              const capped = new Promise<void>((resolve) => window.setTimeout(resolve, cap));
              const done = Promise.allSettled(running.map((a) => a.finished)).then(() => undefined);
              void Promise.race([done, capped]).then(() => drop(row.key));
            }, leaveMs()),
          );
        }
        return;
      }
      if (el.classList.contains(LEAVE_CLASS)) unmarkLeaving(el);
      window.clearTimeout(timers.current.get(row.key));
      timers.current.delete(row.key);
      // Only a commit that changed the keys measures: a resize or a banner moves nothing by FLIP.
      if (!changed) return;
      const at = el.offsetTop;
      here.set(row.key, at);
      const was = first.get(row.key);
      if (was !== undefined && Math.abs(was - at) > 1) move.push([el, was - at]);
    });
    if (changed) tops.current = here;
    if (reduces() || typeof Element.prototype.animate !== 'function') return;
    const ease = token('--ease-out', 'ease-out');
    const duration = parseFloat(token('--dur-2', '160')) || 160;
    for (const [el, delta] of move) {
      el.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
        duration,
        easing: ease,
      });
    }
  });

  useLayoutEffect(() => {
    const pending = timers.current;
    const handle = listener.current;
    return () => {
      pending.forEach((id) => window.clearTimeout(id));
      pending.clear();
      bound.current?.removeEventListener('animationend', handle);
      bound.current = null;
    };
  }, []);

  /* eslint-disable react-hooks/refs -- the "first" positions can only be read from the page before React applies the change, which is this render (the stand-in for getSnapshotBeforeUpdate); the read is idempotent */
  if (!sameKeys(shown, rows)) {
    // A key comes, goes, or the order changes: React has not applied it yet, so the page still shows
    // the rows as they stand now. This is the only moment the "first" positions are read (F-14).
    const list = ref.current;
    if (list) {
      const els = elementsOf(list, selector);
      const now = new Map<string, number>();
      latest.current.forEach((row, i) => {
        const el = els[i];
        if (el && !row.leaving) now.set(row.key, el.offsetTop);
      });
      tops.current = now;
    }
    setShown(rows);
  }
  return { rows, listProps: { ref: ref as RefObject<never> } };
  /* eslint-enable react-hooks/refs */
}
