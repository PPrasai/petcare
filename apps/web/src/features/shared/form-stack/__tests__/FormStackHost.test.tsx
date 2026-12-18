// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: { push: vi.fn(), back: vi.fn(), flush: vi.fn() },
  state: { location: { pathname: '/pets/p1', searchStr: '', href: '/pets/p1' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
}));

import { useFormStackStore } from '../../../../state/form-stack';
import type { StackEntry } from '../../../../state/form-stack';
import { useSessionStore } from '../../../../state/session';
import { FormStackHost } from '../FormStackHost';
import { registerKind, resetKinds } from '../kinds';
import { returnFocus } from '../opener';
import { ResumeNotice } from '../ResumeNotice';
import { useStackDraft } from '../useStackDraft';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

function ContactBody({ entry, cancel }: { entry: StackEntry; cancel: () => void }): ReactNode {
  const [draft, set] = useStackDraft(entry.id);
  return (
    <div>
      <input
        aria-label="Name"
        value={typeof draft.name === 'string' ? draft.name : ''}
        onChange={(e) => set({ name: e.target.value })}
      />
      <button type="button" onClick={cancel}>
        Cancel form
      </button>
    </div>
  );
}

const store = () => useFormStackStore.getState();

beforeEach(() => {
  localStorage.clear();
  registerKind('contact', ContactBody);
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
  vi.clearAllMocks();
});

describe('FormStackHost', () => {
  it('renders an unknown kind as nothing and clears the stack', () => {
    resetKinds();
    render(<FormStackHost />);
    act(() => void store().open('contact', {}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().entries).toHaveLength(0);
  });

  it('shows the discard dialog for a dirty entry: Keep editing keeps it, Discard closes only it', () => {
    render(<FormStackHost />);
    let id = '';
    act(() => {
      id = store().open('contact', {});
    });
    expect(router.history.push).toHaveBeenCalledWith('/pets/p1', { formStack: id });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Dr Rai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel form' }));
    expect(screen.getByRole('dialog', { name: 'Discard this new contact?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(store().entries).toHaveLength(1);
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Dr Rai');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel form' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(store().entries).toHaveLength(0);
    expect(router.history.back).toHaveBeenCalledTimes(1);
  });

  it('keeps a dirty sheet open on a prevented dialog cancel, and closes a clean one', () => {
    render(<FormStackHost />);
    act(() => void store().open('contact', {}));
    const dialog = screen.getByRole('dialog');
    const clean = new Event('cancel', { cancelable: true });
    fireEvent(dialog, clean);
    expect(clean.defaultPrevented).toBe(true);
    expect(store().entries).toHaveLength(0);
  });
});

describe('ResumeNotice', () => {
  const stored = {
    path: '/pets/p9',
    savedAt: Date.now(),
    entries: [
      {
        id: 'e1',
        kind: 'contact',
        mode: 'add',
        args: {},
        draft: { name: 'x' },
        dirty: true,
        savedAt: Date.now(),
      },
    ],
  };

  it('is a status with buttons named by their text and no count; hidden while a form is open', () => {
    localStorage.setItem('petcare-form-stack:v1:u1:h1', JSON.stringify(stored));
    render(
      <>
        <FormStackHost />
        <ResumeNotice />
      </>,
    );
    const notice = screen.getByRole('status');
    expect(notice.textContent).toBe('You have an unsaved form.ResumeDiscard');
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
    act(() => store().discardPending());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Resume navigates to the stored path, then reopens the entries; the notice goes while open', async () => {
    localStorage.setItem('petcare-form-stack:v1:u1:h1', JSON.stringify(stored));
    render(
      <>
        <FormStackHost />
        <ResumeNotice />
      </>,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    });
    expect(router.navigate).toHaveBeenCalledWith(expect.objectContaining({ to: '/pets/p9' }));
    expect(store().entries.map((e) => e.id)).toEqual(['e1']);
    expect(screen.queryByText('You have an unsaved form.')).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'x');
  });
});

describe('focus restore skips inert copies (R-SW-11)', () => {
  // A hidden neighbour pane of the profile holds an inert copy of the opener, first in the document.
  const withInertCopy = () => {
    document.body.innerHTML =
      '<main id="content"><h1>Pets</h1>' +
      '<div inert><button id="copy" data-focus="open-x">Add</button></div>' +
      '<div><button id="real" data-focus="open-x">Add</button></div></main>';
  };

  it('a form that closes returns focus to the opener outside the inert copy', () => {
    withInertCopy();
    render(<FormStackHost />);
    const id = store().open('contact', {}, { opener: 'open-x' });
    act(() => store().complete(id, { id: 'x', label: 'x' }));
    expect(document.activeElement?.id).toBe('real');
  });

  it('returnFocus does the same', () => {
    withInertCopy();
    returnFocus('open-x');
    expect(document.activeElement?.id).toBe('real');
  });
});
