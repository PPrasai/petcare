// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { petToForm } from '../../../application/pet-form';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { EmergencyPanel } from '../EmergencyPanel';

// QA-52 (b), SPEC-petcare-003 5.7.9 (DIS-petcare-017): the S-33 microchip line.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const petWith = (extra: Record<string, unknown>): StoredRecord =>
  ({
    id: 'p1',
    type: 'pet',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    data: { name: 'Momo', species: 'dog', ...extra },
  }) as unknown as StoredRecord;

const card = {
  id: 'c1',
  type: 'emergencyCard',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  data: { petId: 'p1', isLost: false, visibleFields: ['name'] },
} as unknown as StoredRecord;

const update = vi.fn();

function Harness({ initial }: { initial: StoredRecord }) {
  const [pet, setPet] = useState(initial);
  update.mockImplementation(async (_id: string, values: { microchipId: string }) => {
    setPet(petWith({ microchipId: values.microchipId }));
  });
  return <EmergencyPanel pet={pet} snapshot={{ newSince: null, news: null }} />;
}

function mount(pet: StoredRecord, role: 'owner' | 'viewer' = 'owner') {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider
        value={
          {
            emergency: {
              get: async () => card,
              getLink: async () => null,
              listActivity: async () => ({ scanCount: 0, scans: [], replies: [], notes: [] }),
              lostPetIds: async () => [],
            },
            measurements: { list: async () => [] },
            health: { list: async () => [] },
            files: { open: async () => null },
            pets: { formValues: petToForm, update },
          } as unknown as Services
        }
      >
        <Harness initial={pet} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  update.mockReset();
  useToastStore.getState().dismiss();
});

const hero = async () =>
  (await waitFor(() => {
    const found = document.querySelector('.emhero .chip-id');
    if (!found) throw new Error('no hero yet');
    return found;
  })) as HTMLElement;

describe('S-33 microchip line', () => {
  it('shows "Microchip: {id}" when the pet has a number, with no button', async () => {
    mount(petWith({ microchipId: '9851 2000 1234' }));
    expect((await hero()).textContent).toBe('Microchip: 9851 2000 1234');
    expect(within(await hero()).queryByRole('button')).toBeNull();
  });

  it('gives an editor "Add microchip number", which opens the edit sheet on that input; saving shows the number', async () => {
    mount(petWith({}));
    const add = within(await hero()).getByRole('button', { name: 'Add microchip number' });
    expect(add.classList.contains('linkbtn')).toBe(true);
    fireEvent.click(add);
    const sheet = await screen.findByRole('dialog', { name: 'Edit Momo' });
    const input = within(sheet).getByLabelText('Microchip number') as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: '123456789012345' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () =>
      expect((await hero()).textContent).toBe('Microchip: 123456789012345'),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[1]).toMatchObject({ microchipId: '123456789012345' });
    // The button is gone, so focus goes to the hero's heading.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Momo' })),
    );
  });

  it('a viewer sees "Microchip: not added" as plain text and no button', async () => {
    mount(petWith({}), 'viewer');
    expect((await hero()).textContent).toBe('Microchip: not added');
    expect(within(await hero()).queryByRole('button')).toBeNull();
  });
});
