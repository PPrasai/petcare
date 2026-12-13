/**
 * The pet profile's swipe, as a pure state machine (SPEC-petcare-003 §5.12.3, M3-1).
 * Input is plain pointer objects with a `timeStamp` (ms); output is the pane's offset and a decision.
 * The hook (`use-pane-swipe.ts`) owns every DOM and timer detail.
 */

/** Travel before anything happens, and the ratio that makes a drag horizontal. */
export const LOCK_PX = 10;
export const LOCK_RATIO = 1.5;
/** A finger that has not moved for this long is a press, not a swipe (a long press selects text). */
export const HOLD_MS = 450;
/** Commit by distance (share of the pane's width) or by speed (px/ms over the last 100 ms, at least 24 px). */
export const COMMIT_FRACTION = 0.33;
export const FLING_PX_PER_MS = 0.45;
export const FLING_MIN_PX = 24;
export const VELOCITY_WINDOW_MS = 100;
/** The Android back gesture's inset varies, so a touch this close to a screen edge never swipes. */
export const EDGE_PX = 24;
/** At the first and last tab the pane pulls at this factor and never commits. */
export const EDGE_PULL = 0.3;

export interface SwipeContext {
  /** The pane's width. */
  width: number;
  /** The screen's width, for the edge inset. */
  screenWidth: number;
  /** The selected tab's index and the number of tabs. */
  index: number;
  count: number;
}

interface Sample {
  x: number;
  t: number;
}

export type SwipeState =
  | { phase: 'idle' }
  | { phase: 'off' }
  | { phase: 'pending'; id: number; x: number; y: number; t: number }
  | {
      phase: 'locked';
      id: number;
      x: number;
      y: number;
      t: number;
      dx: number;
      lockDir: 1 | -1;
      samples: Sample[];
    };

export type SwipeEvent =
  | { type: 'down'; id: number; x: number; y: number; timeStamp: number }
  | { type: 'move'; id: number; x: number; y: number; timeStamp: number }
  | { type: 'up'; id: number; x: number; y: number; timeStamp: number }
  | { type: 'tick'; timeStamp: number }
  | { type: 'pointer2' }
  | { type: 'cancel' };

export type SwipeDecision =
  | { kind: 'none' }
  /** The drag became horizontal: the hook captures the pointer and shows the skeleton. */
  | { kind: 'lock' }
  /** The gesture is not a swipe: the browser takes it from here. */
  | { kind: 'off' }
  /** Release past a threshold: dir 1 is the next tab, -1 the previous one. */
  | { kind: 'commit'; dir: 1 | -1 }
  /** The pane goes back where it was. */
  | { kind: 'settle' };

export interface SwipeResult {
  state: SwipeState;
  /** Where the pane sits now (px, after the edge pull); 0 until the drag is locked. */
  offset: number;
  decision: SwipeDecision;
}

/** The tab a drag of this sign leads to: dx < 0 pulls the next one in, dx > 0 the previous one. */
export function targetDirection(dx: number, ctx: SwipeContext): 1 | -1 | 0 {
  if (dx < 0) return ctx.index + 1 < ctx.count ? 1 : 0;
  if (dx > 0) return ctx.index > 0 ? -1 : 0;
  return 0;
}

const result = (next: SwipeState, decision: SwipeDecision, offset = 0): SwipeResult => ({
  state: next,
  offset,
  decision,
});
const OFF: SwipeState = { phase: 'off' };
const IDLE: SwipeState = { phase: 'idle' };

function offsetOf(dx: number, ctx: SwipeContext): number {
  return targetDirection(dx, ctx) === 0 ? dx * EDGE_PULL : dx;
}

/** Speed over the last 100 ms before the release; a span under 1 ms is no velocity. */
function velocity(samples: Sample[], x: number, t: number): number {
  const from = samples.find((s) => s.t >= t - VELOCITY_WINDOW_MS);
  if (!from) return 0;
  const span = t - from.t;
  return span < 1 ? 0 : (x - from.x) / span;
}

export function swipeStep(current: SwipeState, event: SwipeEvent, ctx: SwipeContext): SwipeResult {
  if (event.type === 'down') {
    if (current.phase !== 'idle') return result(current, { kind: 'none' });
    const nearEdge = event.x < EDGE_PX || event.x > ctx.screenWidth - EDGE_PX;
    if (nearEdge) return result(OFF, { kind: 'off' });
    return result(
      { phase: 'pending', id: event.id, x: event.x, y: event.y, t: event.timeStamp },
      { kind: 'none' },
    );
  }

  if (event.type === 'pointer2' || event.type === 'cancel') {
    if (current.phase === 'locked') return result(IDLE, { kind: 'settle' });
    if (current.phase === 'pending') return result(OFF, { kind: 'off' });
    return result(current, { kind: 'none' });
  }

  if (event.type === 'tick') {
    if (current.phase === 'pending' && event.timeStamp - current.t >= HOLD_MS) {
      return result(OFF, { kind: 'off' });
    }
    return result(current, { kind: 'none' });
  }

  if (current.phase === 'idle') return result(current, { kind: 'none' });
  if (current.phase === 'off') {
    return result(event.type === 'up' ? IDLE : current, { kind: 'none' });
  }
  if (event.id !== current.id) return result(current, { kind: 'none' });

  if (current.phase === 'pending') {
    if (event.type === 'up') return result(IDLE, { kind: 'none' });
    // A press held still, then dragged, is a long press (it selects text as today).
    if (event.timeStamp - current.t >= HOLD_MS) return result(OFF, { kind: 'off' });
    const dx = event.x - current.x;
    const dy = event.y - current.y;
    if (Math.hypot(dx, dy) < LOCK_PX) return result(current, { kind: 'none' });
    if (Math.abs(dx) < LOCK_RATIO * Math.abs(dy)) return result(OFF, { kind: 'off' });
    const locked: SwipeState = {
      phase: 'locked',
      id: current.id,
      x: current.x,
      y: current.y,
      t: current.t,
      dx,
      lockDir: dx < 0 ? -1 : 1,
      samples: [{ x: event.x, t: event.timeStamp }],
    };
    return result(locked, { kind: 'lock' }, offsetOf(dx, ctx));
  }

  // locked
  const dx = event.x - current.x;
  if (event.type === 'move') {
    const samples = [...current.samples, { x: event.x, t: event.timeStamp }].filter(
      (s) => s.t >= event.timeStamp - VELOCITY_WINDOW_MS,
    );
    return result({ ...current, dx, samples }, { kind: 'none' }, offsetOf(dx, ctx));
  }
  // up
  const dir = targetDirection(dx, ctx);
  // A drag back past the start (the release is on the other side of it) settles back (§5.12.3).
  const crossed = Math.sign(dx) !== current.lockDir;
  if (dir !== 0 && !crossed) {
    const v = velocity(current.samples, event.x, event.timeStamp);
    const byDistance = Math.abs(dx) >= COMMIT_FRACTION * ctx.width;
    const byFling = Math.abs(v) >= FLING_PX_PER_MS && Math.abs(dx) >= FLING_MIN_PX && v * dx > 0;
    if (byDistance || byFling) return result(IDLE, { kind: 'commit', dir }, offsetOf(dx, ctx));
  }
  return result(IDLE, { kind: 'settle' }, offsetOf(dx, ctx));
}
