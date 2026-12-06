// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: { push: vi.fn(), back: vi.fn() },
  state: { location: { pathname: '/pets/p1', searchStr: '', href: '/pets/p1' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
}));
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { InvalidInput } from '../../../application/pet-service';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useFormStackStore } from '../../../state/form-stack';
import { useSessionStore } from '../../../state/session';
import { FormStackHost } from '../../shared/form-stack/FormStackHost';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { VaccinationsPanel } from '../VaccinationsPanel';
import { VisitsPanel } from '../VisitsPanel';

// jsdom has no <dialog> modal API; this stands in for it.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  // jsdom has no popover API either; the picker's panel stands in as a block shown on demand.
  HTMLElement.prototype.showPopover = function showPopover() {
    this.style.display = 'block';
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    this.style.display = '';
  };
});
afterEach(() => {
  cleanup();
  useFormStackStore.getState().clear();
});

const rabies: StoredRecord = {
  id: 'v1',
  type: 'vaccination',
  householdId: 'h1',
  version: 2,
  createdBy: 'u1',
  updatedAt: '2026-05-01T00:00:00Z',
  deletedAt: null,
  pending: false,
  data: {
    petId: 'p1',
    vaccineName: 'Rabies',
    givenOn: '2026-05-01',
    batchNumber: 'B-1',
    note: 'left leg',
  },
};

const visit: StoredRecord = {
  id: 'vi1',
  type: 'vetVisit',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  updatedAt: '2026-05-02T00:00:00Z',
  deletedAt: null,
  pending: false,
  data: { petId: 'p1', visitedOn: '2026-05-02', reason: 'Checkup', contactId: 'c2' },
};
const shah: StoredRecord = {
  id: 'c2',
  type: 'contact',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  updatedAt: '2026-05-01T00:00:00Z',
  deletedAt: null,
  pending: false,
  data: { name: 'Dr Shah', role: 'vet' },
};
const edit = vi.fn();
const add = vi.fn();
let contactRows: StoredRecord[] = [];
const services = {
  health: {
    list: (type: string) => Promise.resolve(type === 'vetVisit' ? [visit] : [rabies]),
    edit,
    add,
  },
  contacts: { list: () => Promise.resolve(contactRows) },
  removal: {},
} as unknown as Services;

function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider value={services}>
        <VaccinationsPanel petId="p1" species="dog" />
        <VisitsPanel petId="p1" />
        <FormStackHost />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // A wide screen: the rows have an Edit button (a phone has none, the title is the target).
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  edit.mockReset();
  add.mockReset();
  contactRows = [];
  useToastStore.getState().dismiss();
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
});

const openEdit = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Rabies' }));
  return screen.getByRole('dialog', { name: 'Edit vaccination' });
};

describe('editing a vaccination', () => {
  it('opens a labelled sheet filled with the record, and saves the form values', async () => {
    edit.mockResolvedValue(rabies);
    mount();
    const dialog = await openEdit();
    expect(await within(dialog).findByLabelText('Vaccine')).toHaveProperty('value', 'Rabies');
    expect(within(dialog).getByLabelText('Batch number')).toHaveProperty('value', 'B-1');

    fireEvent.change(within(dialog).getByLabelText('Vaccine'), {
      target: { value: 'Rabies booster' },
    });
    fireEvent.change(within(dialog).getByLabelText('Batch number'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit).toHaveBeenCalledWith(
      'vaccination',
      'v1',
      expect.objectContaining({ vaccineName: 'Rabies booster', batchNumber: '', note: 'left leg' }),
    );
    await waitFor(() => expect(useToastStore.getState().message).toBe('Saved Rabies booster'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit vaccination' })).toBeNull(),
    );
  });

  it('says "Couldn\'t save" and stays open when saving fails for a reason the user cannot fix', async () => {
    edit.mockRejectedValue(new Error('disk full'));
    mount();
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      "Couldn't save. Try again.",
    );
    expect(screen.getByRole('dialog', { name: 'Edit vaccination' })).toBeTruthy();
    expect(useToastStore.getState().message).toBeNull();
  });

  it('flags the field the check names and keeps the sheet open', async () => {
    edit.mockRejectedValue(new InvalidInput('vaccineName'));
    mount();
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByText('Check this value.')).toBeTruthy();
  });

  it('offers no Edit to a viewer', async () => {
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'u2', name: 'Riya', email: 'r@example.test' },
        [{ id: 'h1', name: 'Home', role: 'viewer' }],
        DEFAULT_PREFERENCES,
      );
    useSessionStore.getState().setActiveHousehold('h1');
    mount();
    await screen.findByText('Rabies');
    expect(screen.queryByRole('button', { name: 'Edit Rabies' })).toBeNull();
  });
});

describe('Given by and Vet or clinic are pickers over the household contacts', () => {
  it('shows the empty text and "+ Add new vet" for a typed name', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Rabies' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit vaccination' });
    const trigger = await within(dialog).findByRole('button', { name: /^Given by/ });
    expect(trigger.hasAttribute('data-picker-trigger')).toBe(true);
    fireEvent.click(trigger);
    expect(await within(dialog).findByText('No contacts yet.')).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'Dr Rai' } });
    expect(within(dialog).getByRole('option', { name: /\+ Add new vet.*Dr Rai/ })).toBeTruthy();
  });

  it('shows the stored contact on an edit and saves the same contactId', async () => {
    contactRows = [shah];
    edit.mockResolvedValue(visit);
    mount();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(2));
    const edits = screen.getAllByRole('button', { name: /^Edit / });
    const visitEdit = edits.find((b) => !/Rabies/.test(b.getAttribute('aria-label') ?? ''));
    fireEvent.click(visitEdit as HTMLElement);
    const dialog = screen.getByRole('dialog', { name: 'Edit visit' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /^Vet or clinic.*Dr Shah/ })).toBeTruthy(),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]?.[2]).toEqual(expect.objectContaining({ contactId: 'c2' }));
  });

  it('writes the picked contact on a new vaccination', async () => {
    contactRows = [shah];
    add.mockResolvedValue({ ...rabies, id: 'v2' });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a vaccination' }));
    const dialog = screen.getByRole('dialog', { name: 'Add vaccination' });
    fireEvent.change(await within(dialog).findByLabelText('Vaccine'), {
      target: { value: 'Distemper' },
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Given by/ }));
    fireEvent.click(await within(dialog).findByRole('option', { name: /Dr Shah/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add vaccination' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ petId: 'p1', vaccineName: 'Distemper', contactId: 'c2' }),
    );
  });
});
