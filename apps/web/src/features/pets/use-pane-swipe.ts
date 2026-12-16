import { useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { tabId } from '../../ui';
import { durationMs } from '../../ui/duration';
import { HOLD_MS, swipeStep, targetDirection } from './pane-swipe-machine';
import type { SwipeContext, SwipeEvent, SwipeResult, SwipeState } from './pane-swipe-machine';
import { PROFILE_TABS } from './profile-tabs';
import type { ProfileTab } from './profile-tabs';

/**
 * The pet profile's swipe (SPEC-petcare-003 §5.12.3): native pointer events on the tab panel, for
 * touch and pen only. The pure machine decides; this hook moves the pane, shows the next tab's
 * skeleton beside it by DOM calls (no React render while the finger moves) and, on release, settles
 * back or hands the new tab to `onTab`. A layout effect keyed on `tab` then clears the inline
 * styles and the skeleton in the same commit, so no frame shows the old pane back in place.
 */

const NO_START =
  'dialog, [popover], input, textarea, select, [contenteditable], .copyable, [data-noswipe]';
/** Added to the pane's own settle timer: a transition that never reports still ends. */
const SETTLE_SLACK_MS = 50;
const MIN_SETTLE_MS = 120;
/** After a commit, how long the hook waits for the tab to change before it puts the pane back. */
const COMMIT_WAIT_MS = 500;

interface Options {
  paneRef: RefObject<HTMLDivElement | null>;
  tab: ProfileTab;
  onTab: (tab: ProfileTab) => void;
  labelOf: (tab: ProfileTab) => string;
  /** The pane is in the page (the profile has loaded). */
  ready: boolean;
}

interface Control {
  /** A committed swipe is running or just ran: the next tab change is the swipe's. */
  swiped: () => boolean;
  /** Under `reduce` the swipe does not follow. */
  reduced: () => boolean;
  reset: () => void;
}

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** An ancestor between the target and the pane that scrolls sideways (the measurements table). */
function scrollsSideways(target: Element, pane: Element): boolean {
  for (let el: Element | null = target; el && el !== pane; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth) {
      const overflow = getComputedStyle(el).overflowX;
      if (overflow === 'auto' || overflow === 'scroll') return true;
    }
  }
  return false;
}

/** The tab bar sits right before the pane (PetProfile.tsx, e2e/demo-scroll.spec.ts). */
const barOf = (pane: Element) =>
  pane.previousElementSibling instanceof HTMLElement ? pane.previousElementSibling : null;

function setEnter(el: HTMLElement | null, value: 'start' | 'end' | null) {
  if (!el) return;
  if (el.hasAttribute('data-enter')) {
    el.removeAttribute('data-enter');
    // Same value twice must play again: the attribute has to leave and come back across a style pass.
    if (value) void el.offsetWidth;
  }
  if (value) el.setAttribute('data-enter', value);
}

/** The pane's enter animation (`data-enter`) is still playing. */
function entering(el: HTMLElement): boolean {
  if (!el.hasAttribute('data-enter')) return false;
  if (typeof el.getAnimations !== 'function') return true;
  return el.getAnimations().some((a) => a.playState === 'running' || a.playState === 'paused');
}

export function usePaneSwipe({ paneRef, tab, onTab, labelOf, ready }: Options): void {
  const tabRef = useRef(tab);
  const onTabRef = useRef(onTab);
  const labelRef = useRef(labelOf);
  useLayoutEffect(() => {
    tabRef.current = tab;
    onTabRef.current = onTab;
    labelRef.current = labelOf;
  });
  const control = useRef<Control | null>(null);
  const shown = useRef(tab);

  useEffect(() => {
    const pane = paneRef.current;
    if (!ready || !pane) return;

    const pointers = new Set<number>();
    let state: SwipeState = { phase: 'idle' };
    let ctx: SwipeContext = { width: 0, screenWidth: 0, index: 0, count: PROFILE_TABS.length };
    let reduced = false;
    let offset = 0;
    let downAt = 0;
    let startTab: ProfileTab = tabRef.current;
    let pointerId = -1;
    let raf = 0;
    let holdTimer = 0;
    let settleTimer = 0;
    let waitTimer = 0;
    let busy = false;
    let committed = false;
    let ghost: HTMLElement | null = null;
    let ghostDir: 1 | -1 | 0 = 0;
    /** Read once at pointerdown, while the tree is clean: the move and the settle read no layout. */
    let geom = { left: 0, top: 0, width: 0, height: 0, settleMs: 240 };
    let observer: MutationObserver | null = null;

    const labelFor = (dir: 1 | -1) => {
      const next = PROFILE_TABS[ctx.index + dir];
      return next ? labelRef.current(next) : '';
    };

    const buildGhost = (dir: 1 | -1) => {
      const el = document.createElement('div');
      el.className = 'tabpane ghost';
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('inert', '');
      const label = document.createElement('div');
      label.className = 'ghostlabel';
      label.textContent = labelFor(dir);
      el.append(label);
      for (let i = 0; i < 3; i += 1) {
        const card = document.createElement('div');
        card.className = 'ghostcard';
        el.append(card);
      }
      // The skeleton lies over the pane's box: the pane's siblings share its containing block.
      el.style.left = `${geom.left}px`;
      el.style.top = `${geom.top}px`;
      el.style.width = `${geom.width}px`;
      el.style.height = `${geom.height}px`;
      el.style.willChange = 'transform';
      pane.after(el);
      return el;
    };

    /** The skeleton shows the tab the drag leads to; it is built at lock and re-labelled on a flip. */
    const syncGhost = (dir: 1 | -1 | 0) => {
      if (reduced) return;
      if (dir === 0) {
        if (ghost) ghost.style.visibility = 'hidden';
        ghostDir = 0;
        return;
      }
      if (!ghost) ghost = buildGhost(dir);
      else if (dir !== ghostDir) {
        const label = ghost.firstElementChild;
        if (label) label.textContent = labelFor(dir);
        ghost.style.visibility = '';
      }
      ghostDir = dir;
    };

    const write = (paneX: number, ghostX: number | null) => {
      pane.style.transform = `translate3d(${paneX}px, 0, 0)`;
      if (ghost && ghostX !== null) ghost.style.transform = `translate3d(${ghostX}px, 0, 0)`;
    };

    /**
     * The lock's styles: `user-select: none` for the gesture, the pane on its own layer, and an enter
     * still playing stopped. With motion they are written in the first follow frame, with the skeleton
     * and the first transform, so the gesture has one style pass and one layout (QA-80, M3-6: written
     * in the move handler, each forced a layout of its own before the frame).
     */
    let primed = false;
    const prime = () => {
      if (primed) return;
      primed = true;
      // An enter still playing would hold the pane's transform against the finger: it stops. A
      // finished one is left alone: taking the attribute off restyles the pane and the tab bar.
      if (entering(pane)) {
        setEnter(pane, null);
        setEnter(barOf(pane), null);
      }
      pane.style.userSelect = 'none';
      if (!reduced) pane.style.willChange = 'transform';
    };

    const frame = () => {
      raf = 0;
      prime();
      syncGhost(targetDirection(offset, ctx));
      write(offset, ghostDir * ctx.width + offset);
    };
    const schedule = () => {
      if (reduced || raf) return;
      raf = requestAnimationFrame(frame);
    };

    const stopWatching = () => {
      window.clearTimeout(holdTimer);
      holdTimer = 0;
      observer?.disconnect();
      observer = null;
      document.removeEventListener('visibilitychange', abort);
      window.removeEventListener('popstate', abort);
    };

    /** Clears every trace of the gesture: inline styles, skeleton, timers. Safe to call twice. */
    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.clearTimeout(settleTimer);
      window.clearTimeout(waitTimer);
      settleTimer = 0;
      waitTimer = 0;
      stopWatching();
      pane.style.transform = '';
      pane.style.transition = '';
      pane.style.willChange = '';
      pane.style.userSelect = '';
      ghost?.remove();
      ghost = null;
      ghostDir = 0;
      offset = 0;
      busy = false;
      committed = false;
      primed = false;
      if (state.phase !== 'off') state = { phase: 'idle' };
    };

    const releaseCapture = () => {
      try {
        pane.releasePointerCapture(pointerId);
      } catch {
        // A synthetic pointer holds no capture.
      }
    };

    /** Moves the pane (and the skeleton) to rest at `paneX`, then runs `done` once. */
    const settleTo = (paneX: number, ghostX: number, done: () => void) => {
      const left = Math.abs(paneX - offset);
      // `geom.settleMs` was read at pointerdown: no style recalculation before the transition starts.
      const ms = Math.max(
        MIN_SETTLE_MS,
        ctx.width > 0 ? (geom.settleMs * left) / ctx.width : geom.settleMs,
      );
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        pane.removeEventListener('transitionend', onEnd);
        pane.removeEventListener('transitionrun', onRun);
        window.clearTimeout(settleTimer);
        settleTimer = 0;
        done();
      };
      const onEnd = (event: TransitionEvent) => {
        if (event.target === pane && event.propertyName === 'transform') finish();
      };
      // The fallback counts from the transition's start (`transitionrun`), not from the release: on a
      // slow phone the first frame comes late, and a timer counted from the release ended the settle
      // before its own `transitionend` and cut the slide short (QA-80, M3-6).
      const arm = () => {
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(finish, ms + SETTLE_SLACK_MS);
      };
      const onRun = (event: TransitionEvent) => {
        if (event.target === pane && event.propertyName === 'transform') arm();
      };
      pane.addEventListener('transitionend', onEnd);
      pane.addEventListener('transitionrun', onRun);
      arm();
      const transition = `transform ${ms}ms var(--ease-out)`;
      pane.style.transition = transition;
      if (ghost) ghost.style.transition = transition;
      write(paneX, ghost ? ghostX : null);
    };

    const release = (decision: SwipeResult['decision']) => {
      stopWatching();
      releaseCapture();
      if (reduced) {
        // Same thresholds, no follow: past the threshold the tab changes, under it nothing happens.
        pane.style.userSelect = '';
        if (decision.kind === 'commit') {
          const next = PROFILE_TABS[ctx.index + decision.dir];
          if (next) {
            committed = true;
            onTabRef.current(next);
            waitTimer = window.setTimeout(cleanup, COMMIT_WAIT_MS);
            return;
          }
        }
        cleanup();
        return;
      }
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      // Released before the first follow frame: the lock's styles go on with the settle.
      prime();
      busy = true;
      if (decision.kind === 'commit') {
        syncGhost(decision.dir);
        write(offset, ghost ? ghostDir * ctx.width + offset : null);
        committed = true;
        const next = PROFILE_TABS[ctx.index + decision.dir];
        settleTo(-decision.dir * ctx.width, 0, () => {
          if (!next) return cleanup();
          onTabRef.current(next);
          // The layout effect on `tab` clears the pane. If the tab did not change, put it back.
          waitTimer = window.setTimeout(() => {
            if (tabRef.current === startTab) cleanup();
          }, COMMIT_WAIT_MS);
        });
      } else {
        write(offset, ghost ? ghostDir * ctx.width + offset : null);
        settleTo(0, ghostDir * ctx.width, cleanup);
      }
    };

    const apply = (event: SwipeEvent) => {
      const result = swipeStep(state, event, ctx);
      state = result.state;
      offset = result.offset;
      const { decision } = result;
      if (decision.kind === 'lock') {
        window.clearTimeout(holdTimer);
        try {
          pane.setPointerCapture(pointerId);
        } catch {
          // It throws for a synthetic pointer (the WebKit test).
        }
        // The lock's styles, the skeleton and the first follow write go through the rAF writer like
        // every later move; under reduce nothing follows, so they are written now.
        if (reduced) prime();
        else schedule();
      } else if (decision.kind === 'off') {
        stopWatching();
      } else if (decision.kind === 'commit' || decision.kind === 'settle') {
        release(decision);
      } else if (state.phase === 'locked') {
        schedule();
      }
    };

    function abort() {
      if (state.phase === 'locked' || state.phase === 'pending') apply({ type: 'cancel' });
    }

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        apply({ type: 'pointer2' });
        return;
      }
      if (busy || state.phase !== 'idle') return;
      const target = event.target instanceof Element ? event.target : null;
      // Dialogs render inside the panel, so their touches bubble here (kept from the touch handler).
      if (!target || target.closest(NO_START) || document.querySelector('dialog[open]')) return;
      if (scrollsSideways(target, pane)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
      startTab = tabRef.current;
      reduced = reducedMotion();
      pointerId = event.pointerId;
      downAt = event.timeStamp;
      geom = {
        left: pane.offsetLeft,
        top: pane.offsetTop,
        width: pane.offsetWidth,
        height: pane.offsetHeight,
        settleMs: durationMs('--dur-3', 240, pane),
      };
      ctx = {
        width: geom.width,
        screenWidth: window.innerWidth,
        index: PROFILE_TABS.indexOf(startTab),
        count: PROFILE_TABS.length,
      };
      offset = 0;
      apply({
        type: 'down',
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timeStamp: event.timeStamp,
      });
      if ((state as SwipeState).phase !== 'pending') return;
      holdTimer = window.setTimeout(
        () => apply({ type: 'tick', timeStamp: downAt + HOLD_MS }),
        HOLD_MS,
      );
      document.addEventListener('visibilitychange', abort);
      window.addEventListener('popstate', abort);
      // A dialog that opens mid-gesture settles the pane back first.
      observer = new MutationObserver(() => {
        if (document.querySelector('dialog[open]')) abort();
      });
      observer.observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['open'],
      });
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId || state.phase === 'idle') return;
      apply({
        type: 'move',
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timeStamp: event.timeStamp,
      });
    };
    const onUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (event.pointerId !== pointerId || state.phase === 'idle') return;
      apply({
        type: 'up',
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timeStamp: event.timeStamp,
      });
    };
    const onCancel = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (event.pointerId !== pointerId || state.phase === 'idle') return;
      apply({ type: 'cancel' });
      if (state.phase === 'off') state = { phase: 'idle' };
    };

    pane.addEventListener('pointerdown', onDown);
    pane.addEventListener('pointermove', onMove);
    pane.addEventListener('pointerup', onUp);
    pane.addEventListener('pointercancel', onCancel);
    control.current = {
      swiped: () => committed,
      reduced: () => reduced,
      reset: cleanup,
    };
    return () => {
      pane.removeEventListener('pointerdown', onDown);
      pane.removeEventListener('pointermove', onMove);
      pane.removeEventListener('pointerup', onUp);
      pane.removeEventListener('pointercancel', onCancel);
      cleanup();
      control.current = null;
    };
  }, [ready, paneRef]);

  // One commit: the new tab is in, so the inline transform, transition and skeleton go, the new
  // pane enters (a tap or an arrow key slides it in; a committed swipe already moved), and focus
  // lands on the selected tab when it was in the old pane or on the body.
  useLayoutEffect(() => {
    const previous = shown.current;
    if (previous === tab) return;
    shown.current = tab;
    const pane = paneRef.current;
    if (!pane) return;
    const swiped = control.current?.swiped() ?? false;
    const reduced = control.current?.reduced() ?? false;
    control.current?.reset();
    const bar = barOf(pane);
    if (swiped && !reduced) {
      setEnter(pane, null);
      setEnter(bar, null);
    } else {
      // Forward (a later tab) enters from `start`, the side of the old tab (SPEC-003 5.12.3, SPEC-004
      // 5.7.6; IF-114). A swipe moves the content the other way; the frozen text decides, not that.
      const from = PROFILE_TABS.indexOf(tab) > PROFILE_TABS.indexOf(previous) ? 'start' : 'end';
      setEnter(pane, from);
      setEnter(bar, from);
    }
    if (swiped) {
      const active = document.activeElement;
      if (!active || active === document.body || pane.contains(active)) {
        document.getElementById(tabId(tab))?.focus({ preventScroll: true });
      }
    }
  }, [tab, paneRef]);
}
