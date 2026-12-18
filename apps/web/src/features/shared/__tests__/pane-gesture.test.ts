import { afterEach, describe, expect, it, vi } from 'vitest';
import { paneGestureLive, setPaneGesture, whenPaneRests } from '../pane-gesture';

afterEach(() => setPaneGesture(false));

describe('pane gesture signal', () => {
  it('runs at once when no gesture is live', () => {
    const fn = vi.fn();
    whenPaneRests(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for the rest signal while a gesture is live, and runs once', () => {
    const fn = vi.fn();
    setPaneGesture(true);
    expect(paneGestureLive()).toBe(true);
    whenPaneRests(fn);
    expect(fn).not.toHaveBeenCalled();
    setPaneGesture(false);
    setPaneGesture(true);
    setPaneGesture(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a cancelled wait never runs', () => {
    const fn = vi.fn();
    setPaneGesture(true);
    whenPaneRests(fn)();
    setPaneGesture(false);
    expect(fn).not.toHaveBeenCalled();
  });
});
