// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '../../shared/toast';
import { ToastHost } from '../ToastHost';

afterEach(() => {
  cleanup();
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
});
