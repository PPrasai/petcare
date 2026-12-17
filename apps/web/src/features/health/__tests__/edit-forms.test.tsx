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
import { ConditionsPanel, SymptomsPanel } from '../ConditionsPanel';
import { MedicationsPanel } from '../MedicationsPanel';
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
const row = (
  type: StoredRecord['type'],
  id: string,
  data: Record<string, unknown>,
): StoredRecord => ({
  id,
  type,
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  updatedAt: '2026-05-01T00:00:00Z',
  deletedAt: null,
  pending: false,
  data: { petId: 'p1', ...data },
});
const earItch = row('condition', 'k1', { kind: 'issue', name: 'Ear itch' });
const scabs = row('symptomEntry', 'y1', {
  description: 'Scabs',
  observedAt: '2026-05-03T08:00:00.000Z',
  severity: 'mild',
  conditionId: 'k1',
});
const drops = row('medication', 'm1', {
  name: 'Drops',
  conditionIds: ['k1'],
  symptomIds: ['y1'],
  conditionId: 'k1',
  schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-05-01', times: ['08:00'] },
});
const edit = vi.fn();
const add = vi.fn();
let contactRows: StoredRecord[] = [];
const services = {
  health: {
    list: (type: string) =>
      Promise.resolve(
        type === 'vetVisit'
          ? [visit]
          : type === 'medication'
            ? [drops]
            : type === 'condition'
              ? [earItch]
              : type === 'symptomEntry'
                ? [scabs]
                : [rabies],
      ),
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

describe('medication, symptom and condition forms are stack kinds that keep their save payloads', () => {
  function mountHealth() {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider value={services}>
          <MedicationsPanel petId="p1" />
          <ConditionsPanel petId="p1" />
          <SymptomsPanel petId="p1" />
          <FormStackHost />
        </ServicesProvider>
      </QueryClientProvider>,
    );
  }

  it('the medication form opens as a stack entry and saves its links as sorted lists with the mirror', async () => {
    edit.mockResolvedValue(drops);
    mountHealth();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    expect(useFormStackStore.getState().entries.map((e) => e.kind)).toEqual(['medication']);
    const dialog = screen.getByRole('dialog', { name: 'Edit medication' });
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Medication')).toHaveProperty('value', 'Drops'),
    );
    fireEvent.change(within(dialog).getByLabelText('Medication note'), {
      target: { value: 'with food' },
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^For/ }));
    expect(await within(dialog).findByRole('option', { name: /^Scabs/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]?.[0]).toBe('medication');
    expect(edit.mock.calls[0]?.[1]).toBe('m1');
    expect(edit.mock.calls[0]?.[2]).toEqual({
      name: 'Drops',
      dose: undefined,
      doseUnit: '',
      note: 'with food',
      conditionIds: ['k1'],
      symptomIds: ['y1'],
      conditionId: 'k1',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-05-01', times: ['08:00'] },
    });
    await waitFor(() => expect(useFormStackStore.getState().entries).toHaveLength(0));
  });

  it('the symptom form is a stack entry that saves the same payload as the sheet did', async () => {
    edit.mockResolvedValue(scabs);
    mountHealth();
    fireEvent.click(await screen.findByRole('button', { name: /^Edit 2026-05-03/ }));
    expect(useFormStackStore.getState().entries.map((e) => e.kind)).toEqual(['symptom']);
    const dialog = screen.getByRole('dialog', { name: 'Edit symptom' });
    await waitFor(() =>
      expect(within(dialog).getByLabelText('What you noticed')).toHaveProperty('value', 'Scabs'),
    );
    await within(dialog).findByRole('button', { name: /^Part of.*Ear itch/ });
    fireEvent.change(within(dialog).getByLabelText('What you noticed'), {
      target: { value: 'More scabs' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]?.[0]).toBe('symptomEntry');
    expect(edit.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({
        description: 'More scabs',
        severity: 'mild',
        conditionId: 'k1',
        observedAt: expect.stringMatching(/^2026-05-03T/),
      }),
    );
  });

  it('the condition form is a stack entry that keeps resolvedOn out of an edit', async () => {
    edit.mockResolvedValue(earItch);
    mountHealth();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Ear itch' }));
    expect(useFormStackStore.getState().entries.map((e) => e.kind)).toEqual(['condition']);
    const dialog = screen.getByRole('dialog', { name: 'Edit condition' });
    await waitFor(() =>
      expect(within(dialog).getByLabelText('Condition name')).toHaveProperty('value', 'Ear itch'),
    );
    fireEvent.change(within(dialog).getByLabelText('Condition note'), {
      target: { value: 'left ear' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]?.[0]).toBe('condition');
    expect(edit.mock.calls[0]?.[2]).toEqual({
      kind: 'issue',
      name: 'Ear itch',
      severity: '',
      diagnosedOn: '',
      note: 'left ear',
      resolvedOn: undefined,
    });
  });
});

describe('on a phone the row title is the edit target, and its name holds the visible title (DEF-084, WCAG 2.5.3)', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });

  it('a visit with a reason is named by the reason, then the date', async () => {
    mount();
    // On a phone the Vet visits card starts closed; open it as the browser would.
    const details = (await screen.findByText('Vet visits')).closest(
      'details',
    ) as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    const target = await screen.findByRole('button', { name: /^Edit Checkup, / });
    expect(target.textContent).toBe('Checkup');
  });

  it('a symptom is named by its description, then the date', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider value={services}>
          <SymptomsPanel petId="p1" />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    const target = await screen.findByRole('button', { name: /^Edit Scabs, / });
    expect(target.textContent).toBe('Scabs');
  });
});
