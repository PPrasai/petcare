// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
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

import type { Services } from '../../../../application/services';
import { useFormStackStore } from '../../../../state/form-stack';
import type { StackEntry } from '../../../../state/form-stack';
import { useSessionStore } from '../../../../state/session';
import { Picker } from '../../../../ui';
import { ServicesProvider } from '../../services-context';
import { useToastStore } from '../../toast';
import { FormStackHost } from '../FormStackHost';
import { registerKind, resetKinds } from '../kinds';
import { claimOpener } from '../opener';
import { ResumeNotice } from '../ResumeNotice';
import { useSaveOnce } from '../useSaveOnce';
import { useStackDraft } from '../useStackDraft';

// The S2 review (REVIEW_PR2B_S2.md) F8, F9, F11, F12 and F13 (SPEC-petcare-004 5.7.5).
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  HTMLElement.prototype.showPopover = function showPopover() {
    this.style.display = 'block';
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    this.style.display = '';
  };
});

const store = () => useFormStackStore.getState();

function Body({ entry, cancel }: { entry: StackEntry; cancel: () => void }): ReactNode {
  const [draft, set] = useStackDraft(entry.id);
  return (
    <div>
      <Picker
        label="Vet"
        options={[{ value: 'c1', label: 'Dr Shah' }]}
        value={typeof draft.vet === 'string' && draft.vet ? draft.vet : null}
        onChange={(next) => set({ vet: typeof next === 'string' ? next : '' })}
        noneLabel="Not set"
        emptyText="None"
        focusKey={`${entry.id}:vet`}
      />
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

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  registerKind('contact', Body);
  useToastStore.getState().dismiss();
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

describe('F8: focus never falls to body when the opener is swapped or was never focused', () => {
  it('claimOpener takes the last clicked button when nothing has focus (iOS)', () => {
    document.body.innerHTML =
      '<main id="content"><button id="add" aria-label="Add a thing">+</button></main>';
    const button = document.getElementById('add') as HTMLElement;
    fireEvent.click(button);
    expect(document.activeElement).toBe(document.body);
    const value = claimOpener();
    expect(value).toBeTruthy();
    expect(button.dataset.focus).toBe(value);
  });

  it('a root close focuses the swapped opener by its data-focus, and a missing one falls to the heading', () => {
    render(
      <>
        <main id="content">
          <h1>Pets</h1>
          <button id="old" aria-label="Add a thing">
            +
          </button>
        </main>
        <FormStackHost />
      </>,
    );
    (document.getElementById('old') as HTMLElement).focus();
    const opener = claimOpener() as string;
    const id = store().open('contact', {}, opener ? { opener } : {});
    // The opener is swapped for a new element with the same name, which has no data-focus.
    document.getElementById('old')?.remove();
    const fresh = document.createElement('button');
    fresh.id = 'fresh';
    fresh.setAttribute('aria-label', 'Add a thing');
    fresh.dataset.focus = opener;
    document.getElementById('content')?.append(fresh);
    act(() => store().complete(id, { id: 'x', label: 'x' }));
    expect(document.activeElement).toBe(fresh);

    // No opener at all: focus goes to the screen heading, never body.
    act(() => void store().open('contact', {}));
    fresh.remove();
    act(() => {
      const top = store().entries[0] as StackEntry;
      store().complete(top.id, { id: 'y', label: 'y' });
    });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('H1');
  });
});

describe('F12: the first empty field counts pickers too', () => {
  it('focuses an empty picker that comes first, and the input once the picker has a value', async () => {
    render(<FormStackHost />);
    let id = '';
    act(() => {
      id = store().open('contact', {});
    });
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-picker-trigger')).toBe(`${id}:vet`),
    );
    act(() => void store().close(id, 'ui'));
    act(() => {
      id = store().open('contact', {}, { draft: { vet: 'c1' } });
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
  });
});

describe('F11: a double tap saves once', () => {
  it('runs the save once while it is under way, and again after a failure that left the form open', async () => {
    const id = store().open('contact', {});
    const save = vi.fn(() => new Promise<void>((r) => setTimeout(r, 0)));
    const { result } = renderHook(() => useSaveOnce(id));
    await act(async () => {
      const first = result.current.once(save);
      void result.current.once(save);
      await first;
    });
    expect(save).toHaveBeenCalledTimes(1);
    // The form is still open, so a later tap may save again.
    await act(async () => {
      await result.current.once(save);
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('stays locked once the save closed its level, until the sheet is gone', async () => {
    const id = store().open('contact', {});
    const { result } = renderHook(() => useSaveOnce(id));
    const save = vi.fn(async () => {
      store().complete(id, { id: 'x', label: 'x' });
    });
    await act(async () => {
      await result.current.once(save);
      await result.current.once(save);
    });
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('F9 and F13: the resume notice', () => {
  const entry = (id: string, args: Record<string, unknown>, mode: 'add' | 'edit') => ({
    id,
    kind: 'contact',
    mode,
    args,
    draft: { name: 'x' },
    dirty: true,
    savedAt: Date.now(),
  });
  const stash = (entries: unknown[]) =>
    localStorage.setItem(
      'petcare-form-stack:v1:u1:h1',
      JSON.stringify({ path: '/pets/p1', savedAt: Date.now(), entries }),
    );
  const services = (alive: { pet: boolean; record: boolean }) =>
    ({
      pets: { get: async () => (alive.pet ? { id: 'p1' } : undefined) },
      health: { all: async () => (alive.record ? [{ id: 'r1' }] : []) },
      contacts: { list: async () => (alive.record ? [{ id: 'r1' }] : []) },
    }) as unknown as Services;
  const mount = (s: Services) =>
    render(
      <ServicesProvider value={s}>
        <main id="content">
          <p>no heading here</p>
        </main>
        <FormStackHost />
        <ResumeNotice />
      </ServicesProvider>,
    );

  it('F9: Resume drops an edit whose record is gone and says so once', async () => {
    stash([
      entry('e1', { petId: 'p1', recordId: 'r2' }, 'edit'),
      entry('e2', { petId: 'p1' }, 'add'),
    ]);
    mount(services({ pet: true, record: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    });
    expect(store().entries.map((e) => e.id)).toEqual(['e2']);
    expect(useToastStore.getState().message).toBe('A saved form was dropped: its record is gone.');
  });

  it('F9: Resume drops an entry for a pet that is gone, and opens nothing when none is left', async () => {
    stash([entry('e1', { petId: 'p1' }, 'add')]);
    mount(services({ pet: false, record: true }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    });
    expect(store().entries).toHaveLength(0);
    expect(screen.queryByText('You have an unsaved form.')).toBeNull();
    expect(useToastStore.getState().message).toBe('A saved form was dropped: its record is gone.');
  });

  it('F13: Discard focuses the screen even when it has no heading', () => {
    stash([entry('e1', {}, 'add')]);
    mount(services({ pet: true, record: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.id).toBe('content');
  });
});
