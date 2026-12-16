// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_TABS } from '../profile-tabs';
import type { ProfileTab } from '../profile-tabs';
import { usePaneSwipe } from '../use-pane-swipe';

const onTab = vi.fn<(tab: ProfileTab) => void>();

function Harness({ tab }: { tab: ProfileTab }) {
  const pane = useRef<HTMLDivElement>(null);
  usePaneSwipe({ paneRef: pane, tab, onTab, labelOf: (t) => t, ready: true });
  return (
    <div>
      <div role="tablist" />
      <div className="tabpane" data-testid="pane" ref={pane}>
        <p>body</p>
      </div>
    </div>
  );
}

let frames: FrameRequestCallback[] = [];
const flushFrames = () => {
  const run = frames;
  frames = [];
  for (const cb of run) cb(0);
};

function touch(pane: Element, type: string, x: number, timeStamp: number) {
  const event = new Event(type, { bubbles: true });
  const props = { pointerId: 1, pointerType: 'touch', clientX: x, clientY: 300, timeStamp };
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value });
  }
  act(() => {
    pane.dispatchEvent(event);
  });
}

describe('usePaneSwipe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    onTab.mockReset();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      frames = [];
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(390);
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const setup = () => {
    const view = render(<Harness tab={PROFILE_TABS[1] as ProfileTab} />);
    return view.getByTestId('pane');
  };

  it('F-29: the lock writes nothing in the input handler; the first follow goes through rAF', () => {
    const pane = setup();
    touch(pane, 'pointerdown', 200, 0);
    touch(pane, 'pointermove', 150, 16);
    expect(pane.style.transform).toBe('');
    expect(document.querySelector('.ghost')).toBeNull();
    act(() => flushFrames());
    expect(pane.style.transform).toBe('translate3d(-50px, 0, 0)');
    expect(document.querySelector('.ghost')).not.toBeNull();
  });

  it('F-07: from the lock to the settle no style is read, and the settle is a transform transition', () => {
    const pane = setup();
    touch(pane, 'pointerdown', 200, 0);
    const spy = vi.spyOn(window, 'getComputedStyle');
    touch(pane, 'pointermove', 150, 16);
    act(() => flushFrames());
    touch(pane, 'pointermove', 100, 32);
    act(() => flushFrames());
    touch(pane, 'pointerup', 100, 48);
    expect(spy).not.toHaveBeenCalled();
    expect(pane.style.transition).toMatch(/^transform \d+(\.\d+)?ms/);
    expect(pane.style.willChange).toBe('transform');
    // the settle ends on its timer: the pane is clean again and the tab did not change
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(pane.style.transform).toBe('');
    expect(pane.style.willChange).toBe('');
    expect(document.querySelector('.ghost')).toBeNull();
  });

  it('F-02: a drag back past the start settles back and changes no tab', () => {
    const pane = setup();
    touch(pane, 'pointerdown', 200, 0);
    touch(pane, 'pointermove', 170, 16);
    act(() => flushFrames());
    touch(pane, 'pointermove', 360, 100);
    act(() => flushFrames());
    touch(pane, 'pointerup', 360, 120);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onTab).not.toHaveBeenCalled();
    expect(pane.style.transform).toBe('');
  });

  it('a drag past a third of the width commits the next tab after the settle', () => {
    const pane = setup();
    touch(pane, 'pointerdown', 300, 0);
    touch(pane, 'pointermove', 280, 16);
    act(() => flushFrames());
    touch(pane, 'pointermove', 100, 100);
    act(() => flushFrames());
    touch(pane, 'pointerup', 100, 120);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onTab).toHaveBeenCalledWith(PROFILE_TABS[2]);
  });
});
