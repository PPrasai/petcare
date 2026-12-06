// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
