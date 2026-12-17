/**
 * The neighbour's vertical shift (SPEC-petcare-003 5.12.3 "No jump", R-SW-08): so that in the last
 * frame before a commit the neighbour stands where the new pane stands in the first frame after it.
 * All values are read at `pointerdown`, on a clean tree.
 */
export interface NoJumpInput {
  /** `scrollY` */
  S: number;
  /** `innerHeight` */
  V: number;
  /** `document.documentElement.scrollHeight` */
  H: number;
  /** the tab bar's `offsetHeight` */
  B: number;
  /** the selected pane's `getBoundingClientRect().top` */
  p: number;
  /** the selected pane's `offsetHeight` */
  h: number;
  /** the neighbour's height: the bottom of its last child minus its own top */
  n: number;
  /** from 860 px the tabs do not stick, so nothing scrolls under the bar */
  wide: boolean;
}

/** The scroll position after the commit: the browser clamps it, then the profile steps under the bar. */
export function scrollAfterCommit({ S, V, H, B, p, h, n, wide }: NoJumpInput): number {
  const clamped = Math.min(S, Math.max(0, H - h + n - V));
  return wide ? clamped : clamped + Math.min(0, p + S - clamped - B);
}

/** The neighbour's `y`: the scroll it loses at the commit. */
export const neighbourShift = (input: NoJumpInput): number => input.S - scrollAfterCommit(input);
