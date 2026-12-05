// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUpdateStore } from '../../../state/update-store';
import { UpdateBanner } from '../UpdateBanner';

// QA-54 (b), SPEC-petcare-003 5.7.6. The store's `apply` is what app/pwa.ts sets to applyUpdate.
const applyUpdate = vi.fn();

beforeEach(() => {
  applyUpdate.mockReset();
  useUpdateStore.setState({ updateReady: false, apply: applyUpdate });
});
afterEach(cleanup);

describe('UpdateBanner', () => {
  it('shows nothing by default', () => {
    const { container } = render(<UpdateBanner />);
    expect(container.innerHTML).toBe('');
  });

  it('with an update ready shows the status text and a Reload button that applies it', () => {
    useUpdateStore.setState({ updateReady: true, apply: applyUpdate });
    render(<UpdateBanner />);
    const status = screen.getByRole('status');
    expect(status.classList.contains('banner')).toBe(true);
    expect(status.textContent).toContain('A new version is ready.');
    expect(screen.queryByRole('button', { name: /close|dismiss/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });
});
