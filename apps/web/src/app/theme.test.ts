// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_BG } from '../lib/theme-schedule';
import { useThemeAttribute } from './theme';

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
afterEach(() => vi.unstubAllGlobals());

describe('useThemeAttribute', () => {
  it('system follows a live device switch', () => {
    renderHook(() => useThemeAttribute('system'));
    expect(document.documentElement.dataset.theme).toBe('light');
    flip(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    flip(false);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it.each(['light', 'dark'] as const)('an explicit %s choice ignores device changes', (choice) => {
    renderHook(() => useThemeAttribute(choice));
    expect(listeners.size).toBe(0);
    flip(true);
    expect(document.documentElement.dataset.theme).toBe(choice);
    flip(false);
    expect(document.documentElement.dataset.theme).toBe(choice);
  });

  it('unsubscribes on choice change and on unmount', () => {
    const { rerender, unmount } = renderHook(({ t }) => useThemeAttribute(t), {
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
describe('useThemeAttribute: resolved looks (T1)', () => {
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
      renderHook(() => useThemeAttribute(look));
      expect(document.documentElement.dataset.theme).toBe(look);
      expect(metas()).toEqual([THEME_BG[look], THEME_BG[look]]);
    },
  );

  it('system sets light or dark and the metas follow the device', () => {
    renderHook(() => useThemeAttribute('system'));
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
    renderHook(() => useThemeAttribute('time'));
    expect(document.documentElement.dataset.theme).toBe(look);
    expect(metas()).toEqual([THEME_BG[look], THEME_BG[look]]);
    expect(listeners.size).toBe(0);
  });
});
