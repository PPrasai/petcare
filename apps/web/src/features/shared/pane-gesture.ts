/**
 * Whether a profile swipe is under way (SPEC-petcare-003 5.12.3, R2 N-3). The swipe hook sets it;
 * work that would render in React under the finger (a Files tile that comes into view, a neighbour
 * scheduled at idle) waits for the rest signal.
 */
let live = false;
const listeners = new Set<() => void>();

export const paneGestureLive = (): boolean => live;

/** Called by the swipe hook when a gesture starts and when it is over. */
export function setPaneGesture(next: boolean): void {
  if (live === next) return;
  live = next;
  if (next) return;
  for (const listener of [...listeners]) listener();
}

/** Runs `fn` now when no gesture is live, else once it is over. Returns a cancel function. */
export function whenPaneRests(fn: () => void): () => void {
  if (!live) {
    fn();
    return () => undefined;
  }
  const run = () => {
    listeners.delete(run);
    fn();
  };
  listeners.add(run);
  return () => listeners.delete(run);
}
