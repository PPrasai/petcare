// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { AddExpenseSheet } from '../AddExpenseSheet';

// SPEC-petcare-003 5.10.5 S4-1: the expense Pet is a single picker with "No pet" as its none option,
// no "+ Add new" (Q8), and the saved expense is what it was before the picker.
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
afterEach(cleanup);

const pet = (id: string, name: string): StoredRecord =>
  ({
    id,
    type: 'pet',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    updatedAt: '2026-12-01T10:00:00Z',
    deletedAt: null,
    pending: false,
    data: { name, species: 'dog' },
  }) as unknown as StoredRecord;

const add = vi.fn();
const services = {
  expenses: {
    add: (...args: unknown[]) => {
      add(...args);
      return Promise.resolve({ data: { amountMinor: 1250, currency: 'USD' } });
    },
  },
  files: {},
} as unknown as Services;

beforeEach(() => {
  add.mockClear();
  useToastStore.getState().dismiss();
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

function mount(pets: StoredRecord[] = [pet('p1', 'Momo'), pet('p2', 'Rex')]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider value={services}>
        <AddExpenseSheet open pets={pets} today="2026-12-06" onClose={() => undefined} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return screen.getByRole('dialog', { name: 'Add expense' });
}

describe('S4-1 the expense Pet picker', () => {
  it('S4-1: offers No pet and the pets, no Add new, and saving is unchanged', async () => {
    const dialog = mount();
    const trigger = within(dialog).getByRole('button', { name: /^Pet/ });
    expect(trigger.hasAttribute('data-picker-trigger') || trigger.className.includes('pick')).toBe(
      true,
    );
    expect(trigger.textContent).toContain('No pet');
    fireEvent.click(trigger);
    const names = within(within(dialog).getByRole('listbox'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toEqual(['No pet', 'Momo', 'Rex']);
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search Pet' }), {
      target: { value: 'zzz' },
    });
    expect(dialog.querySelector('[data-action="add"]')).toBeNull();
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search Pet' }), {
      target: { value: '' },
    });

    fireEvent.click(
      within(within(dialog).getByRole('listbox')).getByRole('option', { name: 'Rex' }),
    );
    expect(within(dialog).getByRole('button', { name: /^Pet.*Rex/ })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '12.50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add expense' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]?.[1]).toMatchObject({ petId: 'p2', amount: '12.50', category: 'vet' });
    await waitFor(() => expect(useToastStore.getState().message).toContain('Rex'));
  });

  it('S4-1: no pet saves an empty petId and the toast says No pet', async () => {
    const dialog = mount();
    fireEvent.change(within(dialog).getByLabelText('Amount'), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add expense' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]?.[1]).toMatchObject({ petId: '' });
    await waitFor(() => expect(useToastStore.getState().message).toContain('No pet'));
  });

  it('S4-1: an archived pet is not offered, and the others still are', () => {
    const archived = pet('p3', 'Old Gus');
    archived.data = { ...archived.data, archivedAt: '2026-11-01T00:00:00Z' };
    const dialog = mount([pet('p1', 'Momo'), archived, pet('p2', 'Rex')]);
    fireEvent.click(within(dialog).getByRole('button', { name: /^Pet/ }));
    const names = within(within(dialog).getByRole('listbox'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toEqual(['No pet', 'Momo', 'Rex']);
  });
});
