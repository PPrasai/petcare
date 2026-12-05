// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWideScreen } from './use-wide-screen';

// P1-1.3 (SPEC-petcare-003 5.9.1): useWideScreen keeps its value while a dialog[open] exists.
let wide = false;
const listeners = new Set<() => void>();
beforeEach(() => {
  wide = false;
  listeners.clear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return wide;
    },
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }));
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const flip = (to: boolean) =>
  act(() => {
    wide = to;
    listeners.forEach((fn) => fn());
  });

describe('useWideScreen', () => {
  it('follows a media flip with no dialog open', () => {
    const { result } = renderHook(() => useWideScreen());
    expect(result.current).toBe(false);
    flip(true);
    expect(result.current).toBe(true);
  });

  it('does not change while a dialog[open] exists, and changes after its close', async () => {
    const { result } = renderHook(() => useWideScreen());
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    await act(async () => {
      await Promise.resolve();
    });
    flip(true);
    expect(result.current).toBe(false);
    await act(async () => {
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
      await Promise.resolve();
    });
    expect(result.current).toBe(true);
  });

  it('is released by a dialog removed from the DOM while open', async () => {
    const { result } = renderHook(() => useWideScreen());
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    await act(async () => {
      await Promise.resolve();
    });
    flip(true);
    expect(result.current).toBe(false);
    await act(async () => {
      dialog.remove();
      await Promise.resolve();
    });
    expect(result.current).toBe(true);
  });
});
