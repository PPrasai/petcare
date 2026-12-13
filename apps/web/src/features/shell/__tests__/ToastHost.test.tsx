// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '../../shared/toast';
import { ToastHost } from '../ToastHost';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useToastStore.getState().dismiss();
});

describe('ToastHost', () => {
  it('draws an action as a button named by its text, runs it and closes the toast', () => {
    const run = vi.fn();
    render(<ToastHost />);
    act(() =>
      useToastStore
        .getState()
        .show("Couldn't save a change.", { action: { label: 'See Sync', run } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'See Sync' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().message).toBeNull();
  });

  it('draws no action button for a plain toast', () => {
    render(<ToastHost />);
    act(() => useToastStore.getState().show('Saved'));
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('M2-3: a replaced toast leaves outside the status region, and not at all under reduce', () => {
    vi.useFakeTimers();
    const { container } = render(<ToastHost />);
    const status = () => container.querySelector('[role="status"]') as HTMLElement;
    act(() => useToastStore.getState().show('First', { undo: () => {} }));
    expect(container.querySelector('.toast.leaving')).toBeNull();
    act(() => useToastStore.getState().show('Second'));
    const leaving = container.querySelector('.toast.leaving') as HTMLElement;
    expect(leaving).not.toBeNull();
    expect(leaving.textContent).toContain('First');
    expect(leaving.hasAttribute('inert')).toBe(true);
    expect(leaving.getAttribute('aria-hidden')).toBe('true');
    expect(status().contains(leaving)).toBe(false);
    expect(status().textContent).toBe('Second');
    // Undo dismisses too: the dismissed toast leaves as well.
    act(() => useToastStore.getState().dismiss());
    expect(container.querySelectorAll('.toast.leaving').length).toBe(2);
    act(() => {
      vi.advanceTimersByTime(210);
    });
    expect(container.querySelector('.toast.leaving')).toBeNull();
    // Under reduce there is no leaving copy at all.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    act(() => useToastStore.getState().show('Third'));
    act(() => useToastStore.getState().show('Fourth'));
    act(() => useToastStore.getState().dismiss());
    expect(container.querySelector('.toast.leaving')).toBeNull();
  });
});
