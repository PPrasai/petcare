import { useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';

/** One page read: the first `pages` x 20 rows of a group. */
export interface PageRead<R> {
  rows: R[];
  total: number;
  hasMore: boolean;
}

/** A page load that has run this long shows the disabled "Loading…" button (INC-petcare-001 Q-K). */
export const SLOW_MS = 150;

/** What the "Show more" button is doing: hidden unless one of the three cases of Q-K applies. */
export type MoreState = 'hidden' | 'loading' | 'failed' | 'manual';

/** True when the browser can tell that a sentinel scrolled near (no IntersectionObserver: no auto paging). */
const canObserve = (): boolean => typeof window !== 'undefined' && 'IntersectionObserver' in window;

/**
 * The rows of one open group, a page of 20 at a time (Q-K). The next page loads when the group's
 * end comes near (an observer on `sentinel`), or when keyboard focus reaches its last row
 * (`onFocusRows`). `pages` is where Back left it; `onPages` reports each change. A change of
 * `version` (the data moved) reads the same pages again, keeping the rows on screen meanwhile.
 */
export function usePageWindow<R>({
  read,
  active,
  pages: initialPages,
  onPages,
  version,
}: {
  read: (pages: number) => Promise<PageRead<R>>;
  active: boolean;
  pages: number;
  onPages: (pages: number) => void;
  version: unknown;
}) {
  const [data, setData] = useState<PageRead<R> | null>(null);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [slow, setSlow] = useState(false);
  const wanted = useRef(Math.max(initialPages, 1));
  const shown = useRef(0);
  const seq = useRef(0);
  const readRef = useRef(read);
  const onPagesRef = useRef(onPages);
  useEffect(() => {
    readRef.current = read;
    onPagesRef.current = onPages;
  });
  const [auto] = useState(canObserve);

  const load = useCallback(async (pages: number) => {
    const mine = ++seq.current;
    wanted.current = pages;
    setPhase('loading');
    const timer = window.setTimeout(() => {
      if (seq.current === mine) setSlow(true);
    }, SLOW_MS);
    try {
      const result = await readRef.current(pages);
      if (seq.current !== mine) return;
      shown.current = pages;
      setData(result);
      setPhase('idle');
      onPagesRef.current(pages);
    } catch {
      if (seq.current === mine) setPhase('failed');
    } finally {
      window.clearTimeout(timer);
      if (seq.current === mine) setSlow(false);
    }
  }, []);

  useEffect(() => {
    if (active) void load(Math.max(wanted.current, 1));
  }, [active, version, load]);

  const hasMore = data?.hasMore ?? false;
  const loadMore = useCallback(() => {
    if (phase === 'loading') return;
    if (phase === 'failed') void load(wanted.current);
    else if (hasMore) void load(shown.current + 1);
  }, [phase, hasMore, load]);

  // The sentinel after the last row: when it comes near, the next page loads. Observed again after
  // each page, so a tall window keeps loading until the end is out of reach.
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
  const rows = data?.rows.length ?? 0;
  useEffect(() => {
    if (!sentinel || !auto || !hasMore || phase !== 'idle') return;
    const root = sentinel.closest<HTMLElement>('[data-scroll-root]');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { root, rootMargin: '0px 0px 200px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, auto, hasMore, phase, rows, loadMore]);

  /** Focus reaching the last loaded row pages in the next 20 (the rows go in `onFocus` of their list). */
  const onFocusRows = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      // A row that is leaving (SPEC-petcare-003 5.12.4) is not the end of the list.
      let last = event.currentTarget.lastElementChild;
      while (last?.classList.contains('leaving')) last = last.previousElementSibling;
      if (last && last.contains(event.target)) loadMore();
    },
    [loadMore],
  );

  const more: MoreState =
    phase === 'failed'
      ? 'failed'
      : phase === 'loading' && slow
        ? 'loading'
        : !auto && hasMore && phase === 'idle'
          ? 'manual'
          : 'hidden';

  return {
    rows: data?.rows ?? [],
    total: data?.total ?? 0,
    hasMore,
    loaded: data !== null,
    more,
    loadMore,
    sentinel: setSentinel,
    onFocusRows,
  };
}
