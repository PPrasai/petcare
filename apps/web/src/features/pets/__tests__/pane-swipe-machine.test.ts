import { describe, expect, it } from 'vitest';
import { swipeStep } from '../pane-swipe-machine';
import type { SwipeContext, SwipeEvent, SwipeResult, SwipeState } from '../pane-swipe-machine';

const ctx: SwipeContext = { width: 390, screenWidth: 390, index: 1, count: 4 };
const idle: SwipeState = { phase: 'idle' };

/** Runs events in order and returns every result; the last one is the verdict. */
function run(events: SwipeEvent[], context: SwipeContext = ctx): SwipeResult[] {
  let state = idle;
  const out: SwipeResult[] = [];
  for (const event of events) {
    const result = swipeStep(state, event, context);
    state = result.state;
    out.push(result);
  }
  return out;
}
const down = (x: number, y = 300, timeStamp = 0): SwipeEvent => ({
  type: 'down',
  id: 1,
  x,
  y,
  timeStamp,
});
const move = (x: number, y: number, timeStamp: number): SwipeEvent => ({
  type: 'move',
  id: 1,
  x,
  y,
  timeStamp,
});
const up = (x: number, y: number, timeStamp: number): SwipeEvent => ({
  type: 'up',
  id: 1,
  x,
  y,
  timeStamp,
});
const last = (results: SwipeResult[]) => results[results.length - 1] as SwipeResult;

describe('pane swipe machine', () => {
  it('M3-1: the machine locks, commits and cancels at the planned thresholds', () => {
    // Nothing happens before 10 px of travel.
    expect(last(run([down(200), move(195, 300, 16)])).decision.kind).toBe('none');
    expect(last(run([down(200), move(195, 300, 16)])).state.phase).toBe('pending');
    // At 10 px, horizontal when abs(dx) >= 1.5 x abs(dy): 12 vs 8 locks, 12 vs 9 does not.
    expect(last(run([down(200), move(188, 308, 16)])).decision.kind).toBe('lock');
    expect(last(run([down(200), move(188, 309, 16)])).decision.kind).toBe('off');
    // The single big move locks and follows in the same step.
    const single = last(run([down(200), move(65, 300, 16)]));
    expect(single.decision.kind).toBe('lock');
    expect(single.offset).toBe(-135);

    // Commit at 33 % of the width (128.7 px of 390), none just under it.
    const dragTo = (dx: number) =>
      last(
        run([
          down(200),
          move(200 + dx / 2, 300, 100),
          move(200 + dx, 300, 200),
          up(200 + dx, 300, 400),
        ]),
      ).decision;
    expect(dragTo(-129)).toEqual({ kind: 'commit', dir: 1 });
    expect(dragTo(129)).toEqual({ kind: 'commit', dir: -1 });
    expect(dragTo(-128).kind).toBe('settle');
    expect(dragTo(-156)).toEqual({ kind: 'commit', dir: 1 });

    // Fling: 0.45 px/ms over the last 100 ms with 24 px commits; 0.44 px/ms or 23 px does not.
    const fling = (dx: number, perMs: number) => {
      const dir = Math.sign(dx);
      const xUp = 200 + dx;
      return last(
        run([
          down(200, 300, 0),
          move(200 + dir * 30, 300, 100),
          move(xUp - dir * perMs * 100, 300, 900),
          up(xUp, 300, 1000),
        ]),
      ).decision;
    };
    expect(fling(-40, 0.5)).toEqual({ kind: 'commit', dir: 1 });
    expect(fling(40, 0.5)).toEqual({ kind: 'commit', dir: -1 });
    expect(fling(-24, 0.5)).toEqual({ kind: 'commit', dir: 1 });
    expect(fling(-23, 0.5).kind).toBe('settle');
    expect(fling(-40, 0.44).kind).toBe('settle');
    // A release that moves against the drag does not commit.
    expect(
      last(run([down(200), move(120, 300, 50), move(60, 300, 100), up(110, 300, 200)])).decision
        .kind,
    ).toBe('settle');

    // A drag to 40 % and back to 10 % does not commit.
    expect(
      last(
        run([
          down(300),
          move(144, 300, 300),
          move(144, 300, 400),
          move(261, 300, 1000),
          up(261, 300, 1100),
        ]),
      ).decision.kind,
    ).toBe('settle');

    // The first tab pulls right and the last tab pulls left at 0.3x, and neither commits.
    const first: SwipeContext = { ...ctx, index: 0 };
    expect(
      last(run([down(100), move(150, 300, 100), move(250, 300, 200)], first)).offset,
    ).toBeCloseTo(45);
    expect(
      last(run([down(100), move(150, 300, 100), move(350, 300, 200), up(350, 300, 210)], first))
        .decision.kind,
    ).toBe('settle');
    const end: SwipeContext = { ...ctx, index: 3 };
    expect(last(run([down(300), move(250, 300, 100), move(0, 300, 110)], end)).offset).toBeCloseTo(
      -90,
    );
    expect(
      last(run([down(300), move(250, 300, 100), move(40, 300, 110), up(40, 300, 120)], end))
        .decision.kind,
    ).toBe('settle');

    // Off after 450 ms still: by the timer's tick and by a late move.
    expect(last(run([down(200), { type: 'tick', timeStamp: 450 }])).decision.kind).toBe('off');
    expect(last(run([down(200), { type: 'tick', timeStamp: 449 }])).decision.kind).toBe('none');
    const held = run([down(200), move(205, 300, 460), move(100, 300, 480), up(100, 300, 490)]);
    expect(held[1]?.decision.kind).toBe('off');
    expect(last(held).decision.kind).toBe('none');

    // Cancelled by a second pointer, before and after the lock.
    expect(last(run([down(200), { type: 'pointer2' }])).decision.kind).toBe('off');
    expect(last(run([down(200), move(100, 300, 50), { type: 'pointer2' }])).decision.kind).toBe(
      'settle',
    );
    expect(last(run([down(200), move(100, 300, 50), { type: 'cancel' }])).decision.kind).toBe(
      'settle',
    );

    // Two moves with the same time stamp give no velocity and no division by zero.
    const same = last(
      run([down(200), move(190, 300, 100), move(170, 300, 100), up(170, 300, 100)]),
    );
    expect(same.decision.kind).toBe('settle');
    expect(Number.isFinite(same.offset)).toBe(true);
  });

  it('ignores a start within 24 px of either screen edge', () => {
    expect(last(run([down(23)])).decision.kind).toBe('off');
    expect(last(run([down(367)])).decision.kind).toBe('off');
    expect(last(run([down(24)])).decision.kind).toBe('none');
  });
});

describe('pane swipe machine: the frozen edges (AC-233, F-02, F-25)', () => {
  it('locks at 10 px of travel and not at 9', () => {
    const at = (x: number) => last(run([down(200), move(x, 300, 16)]));
    expect(at(191).decision.kind).toBe('none');
    expect(at(191).state.phase).toBe('pending');
    expect(at(190).decision.kind).toBe('lock');
    expect(at(210).decision.kind).toBe('lock');
    expect(at(209).decision.kind).toBe('none');
  });

  it('flings at 0.45 px/ms and not at 0.44, on one side of the start', () => {
    // The release is 60 px left of the start; the last 100 ms cover 45 px (0.45) or 44 px (0.44).
    const fling = (covered: number) =>
      last(
        run([
          down(200, 300, 0),
          move(185, 300, 100),
          move(140 + covered, 300, 900),
          up(140, 300, 1000),
        ]),
      ).decision;
    expect(fling(45)).toEqual({ kind: 'commit', dir: 1 });
    expect(fling(44).kind).toBe('settle');
    const mirror = (covered: number) =>
      last(
        run([
          down(200, 300, 0),
          move(215, 300, 100),
          move(260 - covered, 300, 900),
          up(260, 300, 1000),
        ]),
      ).decision;
    expect(mirror(45)).toEqual({ kind: 'commit', dir: -1 });
    expect(mirror(44).kind).toBe('settle');
  });

  it('a sample span under 1 ms is no velocity', () => {
    const release = (spanMs: number) =>
      last(
        run([
          down(200, 300, 0),
          move(185, 300, 100),
          move(200, 300, 1000 - spanMs),
          up(140, 300, 1000),
        ]),
      ).decision;
    // 60 px over 0.5 ms would be 120 px/ms if it counted.
    expect(release(0.5).kind).toBe('settle');
    expect(release(1)).toEqual({ kind: 'commit', dir: 1 });
  });

  it('a drag back past the start settles back, whatever the distance or the speed', () => {
    // Lock to the left, then release on the right at 40 % of the width (156 px).
    const crossed = run([
      down(200),
      move(180, 300, 100),
      move(250, 300, 200),
      move(356, 300, 300),
      up(356, 300, 400),
    ]);
    expect(last(crossed).decision.kind).toBe('settle');
    // The same by speed: a fast fling across the start.
    expect(
      last(run([down(200), move(180, 300, 100), move(215, 300, 960), up(260, 300, 1000)])).decision
        .kind,
    ).toBe('settle');
    // Lock to the right, release on the left.
    expect(
      last(run([down(200), move(220, 300, 100), move(100, 300, 200), up(40, 300, 300)])).decision
        .kind,
    ).toBe('settle');
    // Back exactly on the start.
    expect(last(run([down(200), move(150, 300, 100), up(200, 300, 200)])).decision.kind).toBe(
      'settle',
    );
    // The direction is the one the drag locked in: a drag that stays on its side still commits.
    expect(
      last(run([down(200), move(180, 300, 100), move(40, 300, 200), up(40, 300, 300)])).decision,
    ).toEqual({ kind: 'commit', dir: 1 });
  });
});
