// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// DEF-038 (AC-039, RACC-10, UQ-06): with no manual choice the theme follows the device live.
vi.mock('./router', () => ({ router: {} }));
vi.mock('@tanstack/react-router', () => ({ RouterProvider: () => null }));
vi.mock('../features/shell/CrashScreen', () => ({
  CrashBoundary: ({ children }: { children: unknown }) => children,
}));
vi.mock('../features/shared/services-context', () => ({
  ServicesProvider: ({ children }: { children: unknown }) => children,
}));

import { QueryClient } from '@tanstack/react-query';
import { useUiPreferences } from '../state/ui-preferences';
import { App } from './App';

let dark = false;
let listeners: Array<() => void> = [];
beforeEach(() => {
  dark = false;
  listeners = [];
  localStorage.clear();
  useUiPreferences.setState({ theme: 'system' });
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('dark') && dark;
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    removeEventListener: (_: string, fn: () => void) => {
      listeners = listeners.filter((l) => l !== fn);
    },
  }));
});
afterEach(() => vi.unstubAllGlobals());

const mount = () =>
  render(<App runtime={{ services: {}, queryClient: new QueryClient() } as never} />);
const device = (toDark: boolean) =>
  act(() => {
    dark = toDark;
    listeners.forEach((l) => l());
  });

describe('theme follows the device', () => {
  it('system: a device change flips data-theme while the app is open', () => {
    mount();
    expect(document.documentElement.dataset.theme).toBe('light');
    device(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    device(false);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('a manual choice ignores the device', () => {
    useUiPreferences.setState({ theme: 'light' });
    mount();
    device(true);
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
