import { describe, expect, it } from 'vitest';
import { neighbourShift, scrollAfterCommit } from '../neighbour-nojump';
import type { NoJumpInput } from '../neighbour-nojump';

const base: NoJumpInput = { S: 0, V: 800, H: 1600, B: 48, p: 300, h: 500, n: 500, wide: false };

describe('neighbourShift (R-SW-08)', () => {
  it('is 0 at scroll 0', () => {
    expect(neighbourShift(base)).toBe(0);
    expect(scrollAfterCommit(base)).toBe(0);
  });

  it('is 0 when scrolled without a clamp and the pane stays below the bar', () => {
    // pane top 100 px below the viewport top, bar 48 px: nothing steps
    const input = { ...base, S: 200, p: 100 };
    expect(neighbourShift(input)).toBe(0);
  });

  it('follows the clamp alone: a shorter neighbour shortens the page', () => {
    // new page height 1600 - 500 + 300 = 1400, so the largest scroll is 600
    const input = { ...base, S: 800, n: 300, p: -100 };
    expect(scrollAfterCommit(input)).toBe(600);
    expect(neighbourShift(input)).toBe(200);
  });

  it('adds the step under the bar to the clamp', () => {
    // clamp to 600; the new pane's top is p + S - S1 = -300 + 800 - 600 = -100, 148 px short of the bar
    const input = { ...base, S: 800, n: 300, p: -300 };
    expect(scrollAfterCommit(input)).toBe(452);
    expect(neighbourShift(input)).toBe(348);
  });

  it('steps under the bar without a clamp', () => {
    // page long enough; the pane's top is 60 px above the bar's bottom
    const input = { ...base, S: 400, n: 900, H: 3000, p: -12 };
    expect(scrollAfterCommit(input)).toBe(400 - 60);
    expect(neighbourShift(input)).toBe(60);
  });

  it('from 860 px only the clamp applies', () => {
    const input = { ...base, S: 800, n: 300, p: -300, wide: true };
    expect(scrollAfterCommit(input)).toBe(600);
    expect(neighbourShift(input)).toBe(200);
  });

  it('never clamps below 0', () => {
    const input = { ...base, S: 50, H: 900, V: 800, h: 500, n: 100, p: 0 };
    expect(scrollAfterCommit(input)).toBe(0);
    expect(neighbourShift({ ...input, wide: true })).toBe(50);
  });
});
