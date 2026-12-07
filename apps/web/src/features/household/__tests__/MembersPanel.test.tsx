// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { MembersPanel } from '../MembersPanel';

// S5-2 / review S5 F2: the member role control writes only on a change, and shows when it is busy.
afterEach(cleanup);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

function mount(changeRole: () => Promise<void>) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  const members = {
    isError: false,
    isPending: false,
    fetchStatus: 'idle',
    data: [
      { userId: 'u1', name: 'Alex', role: 'owner' },
      { userId: 'u2', name: 'Sam', role: 'caretaker' },
    ],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider value={{ households: { changeRole } } as unknown as Services}>
        <MembersPanel
          householdId="h1"
          isOwner
          members={members as never}
          onInvite={() => undefined}
        />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const open = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Sam' }));
  return screen.findByRole('group', { name: /role/i });
};

describe('MembersPanel role control', () => {
  it('does nothing when the role the member already has is pressed', async () => {
    const changeRole = vi.fn(() => Promise.resolve());
    mount(changeRole);
    const group = await open();
    const caretaker = [...group.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-pressed') === 'true',
    ) as HTMLButtonElement;
    fireEvent.click(caretaker);
    await new Promise((r) => setTimeout(r, 20));
    expect(changeRole).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('disables the buttons while the change runs', async () => {
    let finish: () => void = () => undefined;
    const changeRole = vi.fn(() => new Promise<void>((r) => (finish = r)));
    mount(changeRole);
    const group = await open();
    const viewer = [...group.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-pressed') === 'false',
    ) as HTMLButtonElement;
    fireEvent.click(viewer);
    await waitFor(() => expect(changeRole).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect([...group.querySelectorAll('button')].every((b) => b.matches(':disabled'))).toBe(true),
    );
    finish();
    await waitFor(() =>
      expect([...group.querySelectorAll('button')].some((b) => b.matches(':disabled'))).toBe(false),
    );
  });
});
