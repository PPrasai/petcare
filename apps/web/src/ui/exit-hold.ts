import { durationMs } from './duration';

/**
 * Call when a dialog closes: before `dialog.close()` if it is still open, and also when the browser closed it
 * (Escape). Close gives focus back to the control that had it at open when it still can. When it cannot (that
 * control was disabled or swapped while the dialog was open), focus would stay on the control inside the dialog,
 * since a closed dialog stays drawn for its exit (`overlay` allow-discrete). That is not body, so the code that
 * returns focus would think nothing was lost, and the browser drops it to body later. Blurring it makes the loss
 * visible at once to the opener's owner (returnFocus, the form stack), whose effects run after this one (UQ-10).
 */
export function releaseFocus(root: Element): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && root.contains(active)) active.blur();
}

/** True when the user asks for reduced motion. */
export const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Calls `done` once, when the exit of `root` has ended (SPEC-petcare-003 5.12.2): every finite animation on
 * `root` and below has settled. Returns a function that drops the wait without calling `done`.
 *
 * - Under reduced motion, or with no `getAnimations` (jsdom), `done` runs at once.
 * - The animations are read again each time the ones waited on settle. A transition that is cancelled and
 *   started again (retargeted) rejects its `finished` while its replacement still runs: that is not the end.
 * - With nothing running when this is called, the list is read once more on the next frame, so an exit
 *   whose transitions start a moment after the close is still waited on.
 * - A cap of 10 x the computed `--dur-3` ends an exit that never settles.
 */
export function holdExit(root: Element, done: () => void): () => void {
  if (reducedMotion() || typeof root.getAnimations !== 'function') {
    done();
    return () => undefined;
  }
  let live = true;
  const settled = new WeakSet<Animation>();
  const pending = () =>
    root
      .getAnimations({ subtree: true })
      .filter(
        (a) =>
          !settled.has(a) &&
          a.playState !== 'finished' &&
          a.playState !== 'idle' &&
          Number.isFinite(a.effect?.getComputedTiming().endTime),
      );
  const raf =
    typeof window.requestAnimationFrame === 'function'
      ? (fn: () => void) => window.requestAnimationFrame(fn)
      : (fn: () => void) => window.setTimeout(fn, 16);
  const unraf =
    typeof window.cancelAnimationFrame === 'function'
      ? (id: number) => window.cancelAnimationFrame(id)
      : (id: number) => window.clearTimeout(id);
  let frame = 0;
  let timer = 0;
  const finish = () => {
    if (!live) return;
    live = false;
    window.clearTimeout(timer);
    unraf(frame);
    done();
  };
  const wait = (list: Animation[]) => {
    void Promise.allSettled(
      list.map((a) =>
        a.finished.finally(() => {
          settled.add(a);
        }),
      ),
    ).then(() => {
      if (!live) return;
      const next = pending();
      if (next.length === 0) finish();
      else wait(next);
    });
  };
  // In ms whether the built CSS says `240ms` or `.24s` (duration.ts).
  timer = window.setTimeout(finish, 10 * durationMs('--dur-3', 240));
  const first = pending();
  if (first.length > 0) wait(first);
  else
    frame = raf(() => {
      if (!live) return;
      const later = pending();
      if (later.length === 0) finish();
      else wait(later);
    });
  return () => {
    live = false;
    window.clearTimeout(timer);
    unraf(frame);
  };
}
