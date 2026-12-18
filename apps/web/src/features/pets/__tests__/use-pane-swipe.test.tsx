// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_TABS } from '../profile-tabs';
import type { ProfileTab } from '../profile-tabs';
import { usePaneSwipe } from '../use-pane-swipe';

const onTab = vi.fn<(tab: ProfileTab) => void>();
const onRest = vi.fn<() => void>();

/**
 * The profile's shape: `.detail` holds the tab bar, then the selected pane (the only tabpanel), then
 * the neighbours, keyed by tab so a commit moves only attributes (SPEC-petcare-003 5.12.3).
 */
function Harness({ tab, order = [tab] }: { tab: ProfileTab; order?: ProfileTab[] }) {
  const pane = useRef<HTMLDivElement>(null);
  const log = useRef<string[]>([]);
  usePaneSwipe({ paneRef: pane, tab, onTab, labelOf: (t) => t, ready: true, onRest });
  useLayoutEffect(() => {
    // declared after the hook: the commit has already cleared the promoted pane (R2 N-1)
    log.current.push(pane.current?.style.transform ?? 'none');
    (window as unknown as { __log: string[] }).__log = log.current;
  });
  const panes = [tab, ...order.filter((t) => t !== tab)];
  return (
    <div className="detail">
      <div role="tablist">
        {PROFILE_TABS.map((id) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`}>
            {id}
          </button>
        ))}
      </div>
      {panes.map((id) =>
        id === tab ? (
          <div
            className="tabpane"
            data-testid="pane"
            data-tab={id}
            key={id}
            role="tabpanel"
            ref={pane}
          >
            <p>body {id}</p>
            <button type="button" data-testid={`inner-${id}`}>
              inner
            </button>
          </div>
        ) : (
          <div
            className="tabpane neighbour"
            data-testid={`nb-${id}`}
            data-tab={id}
            key={id}
            aria-hidden="true"
            inert
          >
            <p>body {id}</p>
          </div>
        ),
      )}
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
    onRest.mockReset();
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
    Reflect.deleteProperty(window, 'matchMedia');
  });

  const setup = (order: ProfileTab[] = ['health']) => {
    const view = render(<Harness tab={PROFILE_TABS[1] as ProfileTab} order={order} />);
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

  describe('neighbours (SPEC-petcare-003 5.12.3)', () => {
    const NB = ['overview', 'health', 'care'] as ProfileTab[];
    const drag = (pane: Element, from: number, to: number) => {
      touch(pane, 'pointerdown', from, 0);
      touch(pane, 'pointermove', from + (to - from) / 4, 16);
      act(() => flushFrames());
      touch(pane, 'pointermove', to, 32);
      act(() => flushFrames());
    };

    it('shows the leading neighbour at lock, by inline styles, and builds no skeleton', () => {
      const pane = setup(NB);
      const care = document.querySelector<HTMLElement>('.neighbour[data-tab="care"]');
      const overview = document.querySelector<HTMLElement>('.neighbour[data-tab="overview"]');
      drag(pane, 300, 200);
      expect(care?.style.visibility).toBe('visible');
      expect(care?.style.transform).toBe('translate3d(290px, 0, 0)');
      expect(care?.style.clipPath).toMatch(/^inset\(/);
      expect(care?.style.willChange).toBe('transform');
      expect(overview?.style.visibility).toBe('');
      expect(document.querySelector('.ghost')).toBeNull();
    });

    it('writes no box property on the neighbour', () => {
      const pane = setup(NB);
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      drag(pane, 300, 200);
      for (const prop of ['left', 'right', 'width', 'height', 'bottom']) {
        expect(care.style.getPropertyValue(prop)).toBe('');
      }
    });

    it('a flip swaps the shown neighbour', () => {
      const pane = setup(NB);
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      const overview = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="overview"]',
      ) as HTMLElement;
      drag(pane, 300, 200);
      expect(care.style.visibility).toBe('visible');
      touch(pane, 'pointermove', 360, 48);
      act(() => flushFrames());
      expect(care.style.visibility).toBe('');
      expect(care.style.transform).toBe('');
      expect(care.style.clipPath).toBe('');
      expect(overview.style.visibility).toBe('visible');
      expect(document.querySelector('.ghost')).toBeNull();
    });

    it('falls back to the skeleton on a side with no neighbour', () => {
      const pane = setup(['health', 'overview']);
      drag(pane, 300, 200);
      expect(document.querySelector('.ghost')).not.toBeNull();
    });

    it('settle-back returns the shown neighbour to rest', () => {
      const pane = setup(NB);
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      drag(pane, 300, 280);
      touch(pane, 'pointerup', 280, 48);
      expect(care.style.transition).toMatch(/^transform /);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(care.style.visibility).toBe('');
      expect(care.style.transform).toBe('');
      expect(care.style.transition).toBe('');
      expect(care.style.clipPath).toBe('');
      expect(care.style.willChange).toBe('');
      expect(onTab).not.toHaveBeenCalled();
      expect(onRest).toHaveBeenCalled();
    });

    it('a mid-gesture start on an inert neighbour or the tab bar does nothing', () => {
      setup(NB);
      const care = document.querySelector('.neighbour[data-tab="care"]') as Element;
      touch(care, 'pointerdown', 300, 0);
      touch(care, 'pointermove', 200, 16);
      act(() => flushFrames());
      expect(document.querySelector<HTMLElement>('[role="tabpanel"]')?.style.transform).toBe('');
      const bar = document.querySelector('[role="tablist"]') as Element;
      touch(bar, 'pointerdown', 300, 0);
      touch(bar, 'pointermove', 200, 16);
      act(() => flushFrames());
      expect(document.querySelector<HTMLElement>('[role="tabpanel"]')?.style.transform).toBe('');
    });

    it('the second swipe after a commit still works: the listeners sit on .detail', () => {
      const view = render(<Harness tab="health" order={NB} />);
      const first = view.getByTestId('pane');
      drag(first, 300, 100);
      touch(first, 'pointerup', 100, 48);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(onTab).toHaveBeenCalledWith('care');
      onTab.mockReset();
      // the commit: care is promoted in place, health is demoted
      view.rerender(<Harness tab="care" order={NB} />);
      const second = view.getByTestId('pane');
      expect(second.getAttribute('data-tab')).toBe('care');
      drag(second, 300, 280);
      expect(second.style.transform).toBe('translate3d(-20px, 0, 0)');
    });

    it('the commit clears the inline styles of the promoted and the demoted element, before later layout effects', () => {
      const view = render(<Harness tab="health" order={NB} />);
      const first = view.getByTestId('pane');
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      drag(first, 300, 100);
      touch(first, 'pointerup', 100, 48);
      act(() => {
        vi.advanceTimersByTime(300); // the settle ends, the tab has not changed yet
      });
      expect(first.style.transform).not.toBe('');
      view.rerender(<Harness tab="care" order={NB} />);
      expect(first.style.transform).toBe('');
      expect(first.style.transition).toBe('');
      expect(care.style.transform).toBe('');
      expect(care.style.visibility).toBe('');
      expect(care.style.clipPath).toBe('');
      expect(care.style.willChange).toBe('');
      const log = (window as unknown as { __log: string[] }).__log;
      expect(log.at(-1)).toBe('');
    });

    it('focus on the demoted element moves to the selected tab after a committed swipe', () => {
      const view = render(<Harness tab="health" order={NB} />);
      const first = view.getByTestId('pane');
      (view.getByTestId('inner-health') as HTMLElement).focus();
      drag(first, 300, 100);
      touch(first, 'pointerup', 100, 48);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      view.rerender(<Harness tab="care" order={NB} />);
      expect(document.activeElement?.id).toBe('tab-care');
    });

    it('cleanup of a cancelled gesture clears the neighbour styles', () => {
      const pane = setup(NB);
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      drag(pane, 300, 200);
      touch(pane, 'pointercancel', 200, 48);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(care.style.visibility).toBe('');
      expect(care.style.transform).toBe('');
    });

    it('under reduced motion no neighbour shows', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (query: string) => ({ matches: query.includes('reduce') }),
      });
      const pane = setup(NB);
      drag(pane, 300, 200);
      const care = document.querySelector<HTMLElement>(
        '.neighbour[data-tab="care"]',
      ) as HTMLElement;
      expect(care.style.visibility).toBe('');
      expect(care.style.transform).toBe('');
      expect(pane.style.transform).toBe('');
    });

    it('calls onRest when a gesture that never locked ends', () => {
      const pane = setup(NB);
      touch(pane, 'pointerdown', 300, 0);
      touch(pane, 'pointerup', 300, 16);
      expect(onRest).toHaveBeenCalled();
    });
  });
});

describe('PetProfile (R2 N-1)', () => {
  it('calls usePaneSwipe above the scroll-under-the-bar layout effect', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('apps/web/src/features/pets/PetProfile.tsx', 'utf8');
    const hook = src.indexOf('usePaneSwipe({');
    const scroll = src.indexOf('window.scrollBy(');
    expect(hook).toBeGreaterThan(0);
    expect(scroll).toBeGreaterThan(hook);
  });
});
