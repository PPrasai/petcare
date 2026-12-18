import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { loadPane, paneReady } from './lazy-panes';
import { PROFILE_TABS } from './profile-tabs';
import type { ProfileTab } from './profile-tabs';

/**
 * Which tabs of the pet profile are rendered besides the selected one (SPEC-petcare-003 5.12.3,
 * "Neighbour panes"). On a touch device the tabs on either side are rendered at idle, one per
 * callback, so a swipe shows the next tab as it is. Never in the first render; after a tab change
 * only once the animations have ended; nothing while a gesture is live.
 */

declare global {
  interface Window {
    /** Test path (`PETCARE_NEIGHBOURS_NOW=1`): the whole adjacent set at once, no idle, no chunk gate. */
    __petcareNeighboursNow?: boolean;
  }
}

const IDLE_TIMEOUT_MS = 500;
/** Where there is no `requestIdleCallback` (WebKit). */
const TIMER_MS = 200;

/** The tab and the ones on each side, in tab order. */
export function adjacentTabs(tab: ProfileTab): ProfileTab[] {
  const at = PROFILE_TABS.indexOf(tab);
  return PROFILE_TABS.filter((_, i) => Math.abs(i - at) <= 1);
}

const inTabOrder = (tabs: Iterable<ProfileTab>) => {
  const set = new Set(tabs);
  return PROFILE_TABS.filter((t) => set.has(t));
};

/** Selected first, then the others in tab order. */
const selectedFirst = (tab: ProfileTab, tabs: readonly ProfileTab[]) => [
  tab,
  ...inTabOrder(tabs).filter((t) => t !== tab),
];

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, TIMER_MS);
  return () => window.clearTimeout(id);
}

/** Every finite animation on the elements has ended (the end `settleAnimations` waits for). */
async function animationsEnded(els: Element[]): Promise<void> {
  const running = els.flatMap((el) =>
    typeof el.getAnimations === 'function'
      ? el.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      : [],
  );
  await Promise.allSettled(running.map((a) => a.finished));
}

interface Options {
  tab: ProfileTab;
  /** The profile is in the page. */
  loaded: boolean;
  /** A swipe is under way: render nothing now. */
  live: () => boolean;
  /** The elements whose animations must end first: the selected pane and the tab bar. */
  animating: () => Array<Element | null | undefined>;
}

interface Result {
  /** The panes to render: the selected tab first, then the others in tab order. */
  order: ProfileTab[];
  /** The swipe is over: ask again if a callback found it live. */
  onRest: () => void;
}

export function useNeighbourTabs({ tab, loaded, live, animating }: Options): Result {
  // Read once, at the profile's mount (R-SW-06): a screen whose primary pointer is not coarse never has neighbours.
  const [mode] = useState(() => ({
    coarse:
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    now: window.__petcareNeighboursNow === true,
  }));
  const [rendered, setRendered] = useState<readonly ProfileTab[]>([tab]);
  const liveRef = useRef(live);
  const animatingRef = useRef(animating);
  const askRef = useRef<(() => void) | null>(null);
  /** The neighbour whose render is under way: from the callback's start to the layout effect after its commit. */
  const measuring = useRef<{ tab: ProfileTab; start: number } | null>(null);
  /** The set the scheduler last decided, written where it is decided (not after a commit), so a tab is never added twice. */
  const renderedRef = useRef(rendered);
  useEffect(() => {
    liveRef.current = live;
    animatingRef.current = animating;
  });

  // The commit render keeps every pane already rendered and adds the selected one (the keyed pane
  // is then promoted without a remount). Under the test flag it is the adjacent set.
  const set: readonly ProfileTab[] = !mode.coarse
    ? [tab]
    : mode.now
      ? adjacentTabs(tab)
      : rendered.includes(tab)
        ? rendered
        : [...rendered, tab];
  const order = selectedFirst(tab, set);

  useEffect(() => {
    if (!mode.coarse || mode.now || !loaded) return;
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    let waitingForRest = false;
    /** Tabs whose chunk failed to load: not asked for again until a tab change or the browser is back online. */
    const failed = new Set<ProfileTab>();

    const callback = () => {
      cancelIdle = null;
      if (cancelled) return;
      if (liveRef.current()) {
        // A gesture is under way: render nothing, and ask again once it is over.
        waitingForRest = true;
        return;
      }
      const adjacent = adjacentTabs(tab);
      const current = new Set<ProfileTab>([...renderedRef.current, tab]);
      const kept = inTabOrder([...current].filter((t) => adjacent.includes(t)));
      const missing = adjacent.filter((t) => !kept.includes(t));
      const next = missing.find((t) => paneReady(t));
      const after = next ? inTabOrder([...kept, next]) : kept;
      if (after.length !== current.size || after.some((t) => !current.has(t))) {
        if (next) measuring.current = { tab: next, start: performance.now() };
        const before = renderedRef.current;
        renderedRef.current = after;
        startTransition(() =>
          setRendered((prev) => {
            // The render may run after a gesture began: commit nothing then, and ask again at rest.
            if (!liveRef.current()) return after;
            renderedRef.current = before;
            if (measuring.current?.tab === next) measuring.current = null;
            waitingForRest = true;
            return prev;
          }),
        );
      }
      if (next) {
        if (missing.length > 1) ask();
      } else {
        const waitFor = missing.find((t) => !failed.has(t));
        if (waitFor) {
          // Every missing neighbour waits for a chunk: ask again once the first has arrived. A failed
          // load is not retried here (the browser caches it): the tab waits for a tab change or `online`.
          void loadPane(waitFor).then(
            () => {
              if (!cancelled) ask();
            },
            () => {
              if (cancelled) return;
              failed.add(waitFor);
              if (missing.some((t) => !failed.has(t))) ask();
            },
          );
        }
      }
    };
    const ask = () => {
      cancelIdle?.();
      cancelIdle = whenIdle(callback);
    };
    askRef.current = () => {
      if (!waitingForRest || cancelled) return;
      waitingForRest = false;
      ask();
    };

    const onOnline = () => {
      if (cancelled || failed.size === 0) return;
      failed.clear();
      ask();
    };
    window.addEventListener('online', onOnline);

    void animationsEnded(animatingRef.current().filter((el): el is Element => !!el)).then(() => {
      if (!cancelled) ask();
    });
    return () => {
      cancelled = true;
      cancelIdle?.();
      window.removeEventListener('online', onOnline);
      if (askRef.current) askRef.current = null;
    };
  }, [mode, loaded, tab]);

  // `neighbour:<tab>` (read by M3-6): the callback's start to the layout effect after its commit.
  useLayoutEffect(() => {
    const m = measuring.current;
    if (!m || !rendered.includes(m.tab)) return;
    measuring.current = null;
    try {
      performance.measure(`neighbour:${m.tab}`, { start: m.start });
    } catch {
      // A browser without the options form of `measure` has no reading to give.
    }
  }, [rendered]);

  const onRest = useCallback(() => askRef.current?.(), []);
  return { order, onRest };
}
