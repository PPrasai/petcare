// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_BG } from '../lib/theme-schedule';
import { useUiPreferences } from '../state/ui-preferences';
import { skipNextThemeFade, useThemeRuntime } from './theme-runtime';

// Ported from app/theme.test.ts (PF-5, DIS-petcare-024 section 4): every case, unchanged but for the hook name.

// DEF-023: "Match my device" follows a live light/dark switch; an explicit choice ignores the device.
let dark: boolean;
let listeners: Set<() => void>;
const flip = (to: boolean) => {
  dark = to;
  listeners.forEach((l) => l());
};

beforeEach(() => {
  dark = false;
  listeners = new Set();
  document.documentElement.removeAttribute('data-theme');
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return dark;
    },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useThemeRuntime (ported from useThemeAttribute)', () => {
  it('system follows a live device switch', () => {
    renderHook(() => useThemeRuntime('system'));
    expect(document.documentElement.dataset.theme).toBe('light');
    flip(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    flip(false);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it.each(['light', 'dark'] as const)('an explicit %s choice ignores device changes', (choice) => {
    renderHook(() => useThemeRuntime(choice));
    expect(listeners.size).toBe(0);
    flip(true);
    expect(document.documentElement.dataset.theme).toBe(choice);
    flip(false);
    expect(document.documentElement.dataset.theme).toBe(choice);
  });

  it('unsubscribes on choice change and on unmount', () => {
    const { rerender, unmount } = renderHook(({ t }) => useThemeRuntime(t), {
      initialProps: { t: 'system' as 'system' | 'dark' },
    });
    expect(listeners.size).toBe(1);
    rerender({ t: 'dark' });
    expect(listeners.size).toBe(0);
    rerender({ t: 'system' });
    expect(listeners.size).toBe(1);
    unmount();
    expect(listeners.size).toBe(0);
  });
});

// PR 3 T1 (SPEC-petcare-003 5.11.2): the effect sets the resolved look and both theme-color metas from THEME_BG.
describe('useThemeRuntime: resolved looks (T1, ported)', () => {
  const metas = () =>
    Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')).map(
      (m) => m.content,
    );

  beforeEach(() => {
    document.head.innerHTML =
      '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">' +
      '<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">';
  });
  afterEach(() => {
    vi.useRealTimers();
    document.head.innerHTML = '';
  });

  it.each(['light', 'dawn', 'dusk', 'dark'] as const)(
    'an explicit %s choice sets its look and both metas',
    (look) => {
      renderHook(() => useThemeRuntime(look));
      expect(document.documentElement.dataset.theme).toBe(look);
      expect(metas()).toEqual([THEME_BG[look], THEME_BG[look]]);
    },
  );

  it('system sets light or dark and the metas follow the device', () => {
    renderHook(() => useThemeRuntime('system'));
    expect(metas()).toEqual([THEME_BG.light, THEME_BG.light]);
    flip(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(metas()).toEqual([THEME_BG.dark, THEME_BG.dark]);
  });

  it.each([
    [6, 'dawn'],
    [12, 'light'],
    [18, 'dusk'],
    [23, 'dark'],
  ] as const)('time at %i:00 resolves to %s, whatever the device', (hour, look) => {
    vi.useFakeTimers({ now: new Date(2026, 5, 15, hour, 0, 0), toFake: ['Date'] });
    dark = true;
    renderHook(() => useThemeRuntime('time'));
    expect(document.documentElement.dataset.theme).toBe(look);
    expect(metas()).toEqual([THEME_BG[look], THEME_BG[look]]);
    expect(listeners.size).toBe(0);
  });
});

// New for T2 (SPEC-petcare-003 5.11.3), fake timers.
describe('useThemeRuntime: the clock, wake events and the fade (T2)', () => {
  let motion: boolean;
  const root = document.documentElement;
  const metas = () =>
    Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')).map(
      (m) => m.content,
    );
  const at = (h: number, m = 0, s = 0, ms = 0) => new Date(2026, 5, 15, h, m, s, ms);
  /** Every setTimeout the runtime made (the 450 ms fade timer excluded), as [delay, callback]. */
  let timers: Array<[number, () => void]>;
  const lastTimer = () => {
    const t = timers.at(-1);
    if (!t) throw new Error('no timer was set');
    return t;
  };
  /** Fires the newest clock timer by hand, the way a browser would at a time we choose. */
  const fire = () => act(() => lastTimer()[1]());

  beforeEach(() => {
    motion = true;
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query.includes('no-preference') ? motion : query.includes('dark') && dark;
      },
      media: query,
      addEventListener: (_: string, l: () => void) => {
        if (query.includes('dark')) listeners.add(l);
      },
      removeEventListener: (_: string, l: () => void) => {
        if (query.includes('dark')) listeners.delete(l);
      },
    }));
    document.head.innerHTML =
      '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">' +
      '<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">';
    root.classList.remove('theme-fade');
    useUiPreferences.setState({ resolved: 'light' });
    vi.useFakeTimers({ now: at(16, 59, 30), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    timers = [];
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((cb: () => void, delay?: number) => {
      if (delay !== 450) timers.push([delay ?? 0, cb]);
      return real(cb, delay);
    }) as typeof setTimeout);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.head.innerHTML = '';
    // Drop a visibilityState a case defined, so it cannot leak into the next one.
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('T2-5: the timer fires 1 s after the boundary, is capped at 60 min, and a fire 5 ms early keeps the old look and reschedules', () => {
    const { unmount } = renderHook(() => useThemeRuntime('time'));
    expect(root.dataset.theme).toBe('light');
    expect(lastTimer()[0]).toBe(30_000 + 1000);
    // The clock reads 5 ms before 17:00 when the timer fires: keep light, schedule again.
    const before = timers.length;
    vi.setSystemTime(at(16, 59, 59, 995));
    fire();
    expect(root.dataset.theme).toBe('light');
    expect(timers.length).toBe(before + 1);
    expect(lastTimer()[0]).toBe(5 + 1000);
    vi.setSystemTime(at(17, 0, 1));
    fire();
    expect(root.dataset.theme).toBe('dusk');
    expect(metas()).toEqual([THEME_BG.dusk, THEME_BG.dusk]);
    unmount();
    // A boundary more than an hour away is capped at 60 minutes.
    timers.length = 0;
    vi.setSystemTime(at(12, 0, 0));
    renderHook(() => useThemeRuntime('time'));
    expect(lastTimer()[0]).toBe(60 * 60 * 1000);
    // After dark, the next boundary is dawn tomorrow: still capped, never negative.
    timers.length = 0;
    cleanup();
    vi.setSystemTime(at(23, 59, 59, 500));
    renderHook(() => useThemeRuntime('time'));
    expect(lastTimer()[0]).toBe(60 * 60 * 1000);
  });

  it.each([
    ['visibilitychange', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['pageshow', () => window.dispatchEvent(new Event('pageshow'))],
    ['focus', () => window.dispatchEvent(new Event('focus'))],
  ] as const)('%s re-resolves; the clock moving alone does not', (_name, dispatch) => {
    vi.setSystemTime(at(19, 59, 0));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    renderHook(() => useThemeRuntime('time'));
    expect(root.dataset.theme).toBe('dusk');
    vi.setSystemTime(at(20, 0, 30));
    expect(root.dataset.theme).toBe('dusk');
    act(() => dispatch());
    expect(root.dataset.theme).toBe('dark');
  });

  it('a hidden page does not re-resolve on visibilitychange', () => {
    vi.setSystemTime(at(19, 59, 0));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    renderHook(() => useThemeRuntime('time'));
    vi.setSystemTime(at(20, 0, 30));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(root.dataset.theme).toBe('dusk');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('the DOM is written only when the look changes', () => {
    renderHook(() => useThemeRuntime('time'));
    const watch = new MutationObserver(() => undefined);
    watch.observe(document, { attributes: true, subtree: true });
    act(() => window.dispatchEvent(new Event('focus')));
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(watch.takeRecords()).toHaveLength(0);
    vi.setSystemTime(at(17, 0, 1));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(watch.takeRecords().length).toBeGreaterThan(0);
    watch.disconnect();
  });

  it('T2-4: the first resolve writes nothing when the boot script already set the look and both metas', () => {
    root.dataset.theme = 'light';
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      m.content = THEME_BG.light;
    });
    const watch = new MutationObserver(() => undefined);
    watch.observe(document, { attributes: true, subtree: true });
    renderHook(() => useThemeRuntime('time'));
    expect(watch.takeRecords()).toHaveLength(0);
    expect(useUiPreferences.getState().resolved).toBe('light');
    watch.disconnect();
  });

  it('useUiPreferences.resolved follows the look now showing', () => {
    const { rerender } = renderHook(({ t }) => useThemeRuntime(t), {
      initialProps: { t: 'time' as 'time' | 'dawn' },
    });
    expect(useUiPreferences.getState().resolved).toBe('light');
    vi.setSystemTime(at(17, 0, 1));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(useUiPreferences.getState().resolved).toBe('dusk');
    rerender({ t: 'dawn' });
    expect(useUiPreferences.getState().resolved).toBe('dawn');
  });

  describe('release', () => {
    /** Every wake event, with the page visible, after the clock has passed 20:00. */
    const wakeAll = () => {
      vi.setSystemTime(at(20, 0, 30));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pageshow'));
        window.dispatchEvent(new Event('focus'));
      });
    };

    it('a change from time to a look releases the timer and the wake listeners', () => {
      vi.setSystemTime(at(12, 0, 0));
      const { rerender } = renderHook(({ t }) => useThemeRuntime(t), {
        initialProps: { t: 'time' as 'time' | 'light' },
      });
      expect(vi.getTimerCount()).toBe(1);
      rerender({ t: 'light' }); // the same look: nothing fades, so no fade timer stands in for the clock's
      expect(vi.getTimerCount()).toBe(0);
      wakeAll();
      expect(root.dataset.theme).toBe('light');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('unmounting releases the timer and the wake listeners', () => {
      vi.setSystemTime(at(12, 0, 0));
      const { unmount } = renderHook(() => useThemeRuntime('time'));
      expect(vi.getTimerCount()).toBe(1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
      wakeAll();
      expect(root.dataset.theme).toBe('light');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('a pending fade is released with the hook too', () => {
      const { rerender, unmount } = renderHook(({ t }) => useThemeRuntime(t), {
        initialProps: { t: 'light' as 'light' | 'dusk' },
      });
      rerender({ t: 'dusk' });
      expect(root.classList.contains('theme-fade')).toBe(true);
      unmount();
      expect(root.classList.contains('theme-fade')).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the fade', () => {
    it('is absent on the first resolve; a boundary adds .theme-fade for 450 ms', () => {
      renderHook(() => useThemeRuntime('time'));
      expect(root.classList.contains('theme-fade')).toBe(false);
      vi.setSystemTime(at(17, 0, 1));
      fire();
      expect(root.classList.contains('theme-fade')).toBe(true);
      vi.advanceTimersByTime(449);
      expect(root.classList.contains('theme-fade')).toBe(true);
      vi.advanceTimersByTime(2);
      expect(root.classList.contains('theme-fade')).toBe(false);
    });

    it('a device switch and a tap fade; reduced motion never does', () => {
      const { rerender } = renderHook(({ t }) => useThemeRuntime(t), {
        initialProps: { t: 'system' as 'system' | 'dusk' },
      });
      flip(true);
      expect(root.classList.contains('theme-fade')).toBe(true);
      vi.advanceTimersByTime(451);
      rerender({ t: 'dusk' });
      expect(root.classList.contains('theme-fade')).toBe(true);
      vi.advanceTimersByTime(451);
      motion = false;
      flip(false);
      rerender({ t: 'system' });
      expect(root.dataset.theme).toBe('light');
      expect(root.classList.contains('theme-fade')).toBe(false);
    });

    it('a change applied at sign-in or start is instant', () => {
      const { rerender } = renderHook(({ t }) => useThemeRuntime(t), {
        initialProps: { t: 'light' as 'light' | 'dusk' },
      });
      skipNextThemeFade();
      rerender({ t: 'dusk' });
      expect(root.dataset.theme).toBe('dusk');
      expect(root.classList.contains('theme-fade')).toBe(false);
    });

    it('a skip whose mode change shows no new look is not kept for a later tap (IF-081)', () => {
      flip(false);
      const { rerender } = renderHook(({ t }) => useThemeRuntime(t), {
        initialProps: { t: 'light' as 'light' | 'system' | 'dusk' },
      });
      skipNextThemeFade();
      rerender({ t: 'system' }); // the device is light: same look, nothing to skip
      expect(root.dataset.theme).toBe('light');
      rerender({ t: 'dusk' }); // the user's own change fades
      expect(root.classList.contains('theme-fade')).toBe(true);
    });
  });
});
