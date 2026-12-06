// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { Services } from '../../../application/services';
import { useFormStackStore } from '../../../state/form-stack';
import { useSessionStore } from '../../../state/session';
import { FormStackHost } from '../../shared/form-stack/FormStackHost';
import { ServicesProvider } from '../../shared/services-context';
import { contactDraft } from '../ContactForm';

const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: { push: vi.fn(), back: vi.fn() },
  state: { location: { pathname: '/contacts', searchStr: '', href: '/contacts' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

const add = vi.fn();
const services = { contacts: { add, update: vi.fn(), list: () => Promise.resolve([]) } };

beforeEach(() => {
  add.mockReset();
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
});
afterEach(() => {
  cleanup();
  useFormStackStore.getState().clear();
});

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider value={services as unknown as Services}>
        <FormStackHost />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const openChild = (parent: string, name: string) =>
  useFormStackStore.getState().open(
    'contact',
    {},
    {
      draft: { ...contactDraft({ name, role: 'vet' }) },
      returnTo: { entryId: parent, field: 'contactId', multiple: false },
    },
  );

describe('the contact form as a stack kind', () => {
  it('opens with Name and Role prefilled and focus in the first empty field, Phone', async () => {
    mount();
    act(() => {
      openChild('parent', 'Dr Shah');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add contact' });
    expect(await within(dialog).findByLabelText('Name')).toHaveProperty('value', 'Dr Shah');
    expect(within(dialog).getByRole('button', { name: /^Role.*Vet/ })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByLabelText('Phone')),
    );
  });

  it('Save returns the new id to the parent field and closes the level', async () => {
    add.mockResolvedValue({ id: 'c-new' });
    mount();
    act(() => {
      const parent = useFormStackStore.getState().open('vaccination', {}, {});
      openChild(parent, 'Dr Shah');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add contact' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Add contact' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(useFormStackStore.getState().entries).toHaveLength(1));
    expect(useFormStackStore.getState().entries[0]?.draft.contactId).toBe('c-new');
  });

  it('Cancel on a clean child closes it and writes nothing', async () => {
    mount();
    act(() => {
      const parent = useFormStackStore.getState().open('vaccination', {}, {});
      openChild(parent, 'Dr Shah');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add contact' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Cancel' }));
    expect(useFormStackStore.getState().entries).toHaveLength(1);
    expect(add).not.toHaveBeenCalled();
  });
});
