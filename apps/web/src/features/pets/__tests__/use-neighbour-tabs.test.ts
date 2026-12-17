// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileTab } from '../profile-tabs';

const chunks = vi.hoisted(() => ({
  ready: new Set<string>(),
  loads: [] as Array<{ tab: string; resolve: () => void }>,
}));
vi.mock('../lazy-panes', () => ({
  paneReady: (tab: string) => chunks.ready.has(tab),
  loadPane: (tab: string) =>
    new Promise<void>((resolve) => {
      chunks.loads.push({
        tab,
        resolve: () => {
          chunks.ready.add(tab);
          resolve();
        },
      });
    }),
}));

import { adjacentTabs, useNeighbourTabs } from '../use-neighbour-tabs';

let coarse = true;
let live = false;

const setup = (tab: ProfileTab) =>
  renderHook(
    (props: { tab: ProfileTab }) =>
      useNeighbourTabs({
        tab: props.tab,
        loaded: true,
        live: () => live,
        animating: () => [],
      }),
    { initialProps: { tab } },
  );

/** Runs the scheduler's timer (jsdom has no requestIdleCallback: the 200 ms timer). */
const idle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(200);
  });
};

describe('adjacentTabs', () => {
  it('is the tab and the ones on each side, in tab order', () => {
    expect(adjacentTabs('overview')).toEqual(['overview', 'health']);
    expect(adjacentTabs('health')).toEqual(['overview', 'health', 'care']);
    expect(adjacentTabs('files')).toEqual(['care', 'files']);
  });
});

describe('useNeighbourTabs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    coarse = true;
    live = false;
    chunks.ready = new Set(['overview', 'health', 'care', 'files']);
    chunks.loads = [];
    delete (window as { __petcareNeighboursNow?: boolean }).__petcareNeighboursNow;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: query === '(pointer: coarse)' ? coarse : false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders only the selected tab in the first render', () => {
    const { result } = setup('health');
    expect(result.current.order).toEqual(['health']);
  });

  it('adds one neighbour per callback', async () => {
    const { result } = setup('health');
    await idle();
    expect(result.current.order).toEqual(['health', 'overview']);
    await idle();
    expect(result.current.order).toEqual(['health', 'overview', 'care']);
    await idle();
    expect(result.current.order).toEqual(['health', 'overview', 'care']);
  });

  it('puts the selected tab first and the rest in tab order', async () => {
    const { result } = setup('care');
    await idle();
    await idle();
    expect(result.current.order).toEqual(['care', 'health', 'files']);
  });

  it('adds no neighbour when the pointer is not coarse', async () => {
    coarse = false;
    const { result } = setup('health');
    await idle();
    await idle();
    await idle();
    expect(result.current.order).toEqual(['health']);
  });

  it('renders nothing while a gesture is live and retries on rest', async () => {
    live = true;
    const { result } = setup('health');
    await idle();
    expect(result.current.order).toEqual(['health']);
    live = false;
    act(() => result.current.onRest());
    await idle();
    expect(result.current.order).toEqual(['health', 'overview']);
  });

  it('waits for the chunk of a neighbour, then asks for another callback', async () => {
    chunks.ready.delete('overview');
    chunks.ready.delete('care');
    const { result } = setup('health');
    await idle();
    expect(result.current.order).toEqual(['health']);
    expect(chunks.loads.map((l) => l.tab)).toEqual(['overview']);
    await act(async () => {
      chunks.loads[0]?.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    await idle();
    expect(result.current.order).toEqual(['health', 'overview']);
  });

  it('skips a neighbour whose chunk is missing while another one is ready', async () => {
    chunks.ready.delete('overview');
    const { result } = setup('health');
    await idle();
    expect(result.current.order).toEqual(['health', 'care']);
  });

  it('keeps every rendered pane at a commit and drops the far ones on the first callback', async () => {
    const { result, rerender } = setup('health');
    await idle();
    await idle();
    expect(result.current.order).toEqual(['health', 'overview', 'care']);
    rerender({ tab: 'care' });
    // the commit render: the old selected and its neighbour stay, nothing is dropped yet
    expect(result.current.order).toEqual(['care', 'overview', 'health']);
    await idle();
    // first callback: overview is no longer adjacent, files is added
    expect(result.current.order).toEqual(['care', 'health', 'files']);
  });

  it('adds the selected tab at a commit when it was not rendered (a tap two tabs away)', () => {
    const { result, rerender } = setup('overview');
    rerender({ tab: 'files' });
    expect(result.current.order).toEqual(['overview', 'files'].reverse());
  });

  it('marks each neighbour render with performance.measure(neighbour:<tab>)', async () => {
    const measure = vi
      .spyOn(performance, 'measure')
      .mockImplementation(() => ({}) as PerformanceMeasure);
    setup('health');
    await idle();
    expect(measure).toHaveBeenCalledTimes(1);
    expect(measure).toHaveBeenCalledWith('neighbour:overview', { start: expect.any(Number) });
    await idle();
    expect(measure).toHaveBeenCalledWith('neighbour:care', { start: expect.any(Number) });
    measure.mockRestore();
  });

  describe('the forced-run flag', () => {
    it('renders the whole adjacent set in the first render and at each commit', () => {
      (window as { __petcareNeighboursNow?: boolean }).__petcareNeighboursNow = true;
      const { result, rerender } = setup('health');
      expect(result.current.order).toEqual(['health', 'overview', 'care']);
      rerender({ tab: 'care' });
      expect(result.current.order).toEqual(['care', 'health', 'files']);
    });

    it('does not add neighbours without a coarse pointer', () => {
      (window as { __petcareNeighboursNow?: boolean }).__petcareNeighboursNow = true;
      coarse = false;
      const { result } = setup('health');
      expect(result.current.order).toEqual(['health']);
    });

    it('does not gate on chunks', () => {
      (window as { __petcareNeighboursNow?: boolean }).__petcareNeighboursNow = true;
      chunks.ready.clear();
      const { result } = setup('health');
      expect(result.current.order).toEqual(['health', 'overview', 'care']);
    });
  });
});
