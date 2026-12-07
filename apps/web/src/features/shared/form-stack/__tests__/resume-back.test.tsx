// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The router's real browser history (it batches pushes made in one tick), not a stub: DEF-042.
const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: null as unknown as {
    push: (path: string, state?: unknown) => void;
    back: () => void;
    flush: () => void;
  },
  state: { location: { pathname: '/pets/p9', searchStr: '', href: '/pets/p9' } },
}));
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>();
  router.history = actual.createBrowserHistory();
  return {
    useRouter: () => router,
    useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
  };
});

import { useFormStackStore } from '../../../../state/form-stack';
import type { StackEntry } from '../../../../state/form-stack';
import { useSessionStore } from '../../../../state/session';
import { FormStackHost } from '../FormStackHost';
import { registerKind, resetKinds } from '../kinds';
import { ResumeNotice } from '../ResumeNotice';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

function Body({ entry }: { entry: StackEntry }): ReactNode {
  return <div>{`body ${entry.id}`}</div>;
}

const store = () => useFormStackStore.getState();
const entry = (id: string, kind: string, dirty: boolean, returnTo?: object) => ({
  id,
  kind,
  mode: 'add',
  args: {},
  draft: {},
  dirty,
  savedAt: Date.now(),
  ...(returnTo ? { returnTo } : {}),
});
const topId = () => (window.history.state as { formStack?: string } | null)?.formStack;

beforeEach(() => {
  localStorage.clear();
  registerKind('vaccination', Body);
  registerKind('contact', Body);
  useSessionStore.setState({
    status: 'signedIn',
    demo: false,
    user: { id: 'u1', name: 'A', email: 'a@x.test' },
    households: [{ id: 'h1', name: 'H', role: 'owner' }],
    activeHouseholdId: 'h1',
  });
});
afterEach(() => {
  cleanup();
  store().setScope(null);
  resetKinds();
});

describe('DEF-042: Resume then one Back', () => {
  it('closes only the top form and opens no discard prompt over the parent', async () => {
    localStorage.setItem(
      'petcare-form-stack:v1:u1:h1',
      JSON.stringify({
        path: '/pets/p9',
        savedAt: Date.now(),
        entries: [
          entry('fs-parent', 'vaccination', true),
          entry('fs-child', 'contact', false, {
            entryId: 'fs-parent',
            field: 'givenBy',
            multiple: false,
          }),
        ],
      }),
    );
    render(
      <>
        <FormStackHost />
        <ResumeNotice />
      </>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    });
    expect(store().entries.map((e) => e.id)).toEqual(['fs-parent', 'fs-child']);
    // Settled: the child's own entry is the current one, as it is for a stack opened by hand.
    await waitFor(() => expect(topId()).toBe('fs-child'));

    act(() => window.history.back());
    await waitFor(() => expect(store().entries.map((e) => e.id)).toEqual(['fs-parent']));
    expect(store().discarding).toBeNull();
    expect(screen.queryByRole('dialog', { name: /Discard/ })).toBeNull();
    expect(topId()).toBe('fs-parent');
  });
});
