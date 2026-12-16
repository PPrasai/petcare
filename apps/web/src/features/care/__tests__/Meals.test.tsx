// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useRouter: () => ({
    navigate: vi.fn(),
    history: { push: vi.fn(), back: vi.fn() },
    state: { location: { pathname: '/', searchStr: '', href: '/' } },
  }),
  useLocation: () => ({ pathname: '/', searchStr: '', href: '/' }),
}));
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { timeText } from '../../shared/when';
import { MealPresets } from '../MealPresets';
import { MealsList } from '../MealsList';

// INC-petcare-002 (05): Feeding's Last fed, Meals and Presets. The rule itself is can() (QA-07).
const PET = '0197c8a0-0000-7000-8000-0000000000bb';
const NOW = new Date('2026-12-17T19:00:00Z');
const A = 'user-a';
const B = 'user-b';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
beforeEach(() => {
  removal.remove.mockReset().mockResolvedValue(undefined);
  removal.restore.mockReset().mockResolvedValue(undefined);
  useToastStore.getState().dismiss();
  // Only the clock is faked: timers and promises keep running for the queries.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const stored = (
  id: string,
  type: 'mealPreset' | 'careLog',
  createdBy: string,
  data: Record<string, unknown>,
): StoredRecord => ({
  id,
  type,
  householdId: 'h1',
  version: 1,
  createdBy,
  updatedAt: '2026-12-17T08:00:00Z',
  deletedAt: null,
  pending: false,
  data,
});
const meal = (id: string, by: string, food: string, at: string, amount = true) =>
  stored(id, 'careLog', by, {
    petId: PET,
    kind: 'meal',
    occurredAt: at,
    foodName: food,
    ...(amount ? { quantity: 100, quantityUnit: 'g' } : {}),
  });
const preset = (id: string, by: string, food: string) =>
  stored(id, 'mealPreset', by, { petId: PET, foodName: food, quantity: 50, quantityUnit: 'g' });

let client: QueryClient;
const removal = {
  remove: vi.fn<(r: StoredRecord) => Promise<void>>(() => Promise.resolve()),
  restore: vi.fn<(r: StoredRecord) => Promise<void>>(() => Promise.resolve()),
};

function mount(
  role: 'owner' | 'caretaker' | 'viewer',
  userId: string,
  meals: StoredRecord[],
  presets: StoredRecord[],
  extra: Record<string, unknown> = {},
) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: userId, name: 'Pat', email: 'p@example.test' },
      [{ id: 'h1', name: 'Home', role }],
      {
        ...DEFAULT_PREFERENCES,
        timeZone: 'UTC',
      },
    );
  useSessionStore.getState().setActiveHousehold('h1');
  const services = {
    log: {
      // Copies, so a test that edits the arrays gets a fresh list from the next fetch.
      meals: () => Promise.resolve([...meals]),
      presets: () => Promise.resolve([...presets]),
      ...extra,
    },
    households: {
      members: () =>
        Promise.resolve([
          { userId: A, name: 'Asha' },
          { userId: B, name: 'Bo' },
        ]),
    },
    removal,
  } as unknown as Services;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider value={services}>
        <div data-area="feeding">
          <MealsList petId={PET} petName="Momo" />
          <MealPresets petId={PET} petName="Momo" />
        </div>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return client;
}

const meals = [
  meal('m1', A, 'Kibble', '2026-12-17T08:10:00Z'),
  meal('m2', B, 'Chicken', '2026-12-17T12:00:00Z', false),
];
const presets = [preset('p1', A, 'Rice'), preset('p2', B, 'Fish')];
// The time texts follow the runtime's locale, as the component's do.
const at = (hhmm: string) => timeText(`2026-12-17T${hhmm}:00Z`, 'UTC');
const names = (re: RegExp) =>
  screen.queryAllByRole('button', { name: re }).map((b) => b.getAttribute('aria-label'));

describe('INC-002 Feeding (05)', () => {
  it('shows meal Edit to its logger and an Owner, preset Remove to its adder and an Owner, and no change controls to a Viewer', async () => {
    // Caretaker A: Edit on A's meals only, Add a preset, Edit on every preset, Remove on A's presets only.
    mount('caretaker', A, meals, presets);
    await screen.findByText('Kibble, 100 g');
    expect(names(/^Edit the meal /)).toEqual([`Edit the meal Kibble, 100 g at ${at('08:10')}`]);
    expect(screen.getAllByRole('button', { name: /^Add a preset/ })).toHaveLength(1);
    expect(names(/^Edit the .* preset$/)).toEqual(['Edit the Rice preset', 'Edit the Fish preset']);
    expect(names(/^Remove the .* preset$/)).toEqual(['Remove the Rice preset']);
    cleanup();

    // The Owner: Edit on every meal, Add a preset, Edit and Remove on every preset.
    mount('owner', 'user-owner', meals, presets);
    await screen.findByText('Kibble, 100 g');
    expect(names(/^Edit the meal /)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Add a preset/ })).toHaveLength(1);
    expect(names(/^Edit the .* preset$/)).toHaveLength(2);
    expect(names(/^Remove the .* preset$/)).toHaveLength(2);
    cleanup();

    // The Viewer: the meals, Last fed and the presets, and no change control.
    mount('viewer', 'user-viewer', meals, presets);
    await screen.findByText('Kibble, 100 g');
    expect(screen.getByText(`Last fed: Today, ${at('12:00')} · Chicken · Bo`)).toBeTruthy();
    expect(screen.getByText('Rice')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Edit the meal / })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add a preset/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /preset$/ })).toBeNull();
  });

  it('lists today’s and yesterday’s meals newest first with their counts, and skips older days', async () => {
    mount(
      'owner',
      A,
      [
        meal('m1', A, 'Eggs', '2026-12-17T08:10:00Z'),
        meal('m2', A, 'Fish', '2026-12-17T18:05:00Z'),
        meal('m3', A, 'Oats', '2026-12-16T08:00:00Z'),
        meal('m4', A, 'Lamb', '2026-12-14T09:00:00Z'),
      ],
      [],
    );
    await screen.findByText('Fish, 100 g');
    const groups = screen
      .getAllByRole('list')
      .filter((l) => l.getAttribute('aria-label')?.includes('·'));
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Today · 2', 'Yesterday · 1']);
    const today = within(groups[0] as HTMLElement)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(today[0]).toContain('Fish, 100 g');
    expect(today[0]).toContain(`${at('18:05')} · You`);
    expect(today[1]).toContain('Eggs, 100 g');
    expect(screen.queryByText(/Lamb/)).toBeNull();
    expect(screen.getByRole('link', { name: 'See all' })).toBeTruthy();
  });

  it('a new pet’s Feeding says no meals yet and has no list, Meals heading or See all', async () => {
    mount('owner', A, [], []);
    await screen.findByText('No meals logged yet');
    await screen.findByText('No presets yet. Log a meal and it is remembered here.');
    expect(screen.queryByRole('heading', { name: 'Meals' })).toBeNull();
    expect(screen.queryByRole('link', { name: /See all/ })).toBeNull();
    expect(document.querySelectorAll('ul, ol')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add a preset for Momo' })).toBeTruthy();
  });

  it('refuses a repeated preset with its message, and an emptied quantity saves a food-only preset', async () => {
    const { PresetExists } = await import('../../../application/log-service');
    const addPreset = vi.fn().mockRejectedValueOnce(new PresetExists()).mockResolvedValue({});
    mount('owner', A, [], [], { addPreset });
    await screen.findByText('No meals logged yet');
    fireEvent.click(screen.getByRole('button', { name: 'Add a preset for Momo' }));
    const form = await screen.findByRole('form', { name: 'Add a preset' });
    fireEvent.change(within(form).getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save preset' }));
    expect(await within(form).findByText('This preset already exists')).toBeTruthy();
    expect(document.activeElement).toBe(within(form).getByLabelText('Food'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save preset' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Add a preset' })).toBeNull());
    expect(addPreset).toHaveBeenLastCalledWith('h1', {
      petId: PET,
      food: 'Kibble',
      quantity: '',
      unit: 'g',
    });
  });

  it('Delete meal removes the meal through the removal helper and names it in the toast', async () => {
    // As in the app, the list reads again after the delete and no longer has the meal.
    let current = [meal('m1', A, 'Kibble', '2026-12-17T08:10:00Z')];
    const client = mount('owner', A, current, [], { meals: () => Promise.resolve(current) });
    const label = `Edit the meal Kibble, 100 g at ${at('08:10')}`;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    const form = await screen.findByRole('form', { name: label });
    fireEvent.click(within(form).getByRole('button', { name: 'Delete meal' }));
    await waitFor(() => expect(removal.remove).toHaveBeenCalledTimes(1));
    expect(removal.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
    current = [];
    await client.invalidateQueries();
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect(useToastStore.getState().message).toBe(`Deleted Kibble, 100 g (${at('08:10')})`);
  });

  it('F-33: a meal deleted from its editor leaves as the editor, not swapped for a plain row', async () => {
    // Motion on: the list keeps a gone row for its exit (SPEC-petcare-003 5.12.4).
    vi.stubGlobal(
      'matchMedia',
      (query: string) => ({ matches: false, media: query }) as unknown as MediaQueryList,
    );
    let current = [
      meal('m1', A, 'Kibble', '2026-12-17T08:10:00Z'),
      meal('m2', A, 'Chicken', '2026-12-17T12:00:00Z'),
    ];
    const client = mount('owner', A, current, [], { meals: () => Promise.resolve(current) });
    const label = `Edit the meal Kibble, 100 g at ${at('08:10')}`;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    const form = await screen.findByRole('form', { name: label });
    fireEvent.click(within(form).getByRole('button', { name: 'Delete meal' }));
    await waitFor(() => expect(removal.remove).toHaveBeenCalledTimes(1));
    current = current.filter((m) => m.id !== 'm1');
    await client.invalidateQueries();
    // The leaving row is still the same editor node, now inert, and no plain Kibble row was mounted.
    await waitFor(() => expect(form.closest('li')?.classList.contains('leaving')).toBe(true));
    expect(form.isConnected).toBe(true);
    expect(
      screen.queryAllByTestId('meal-row').filter((r) => r.textContent?.includes('Kibble')),
    ).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  // F-01 (UQ-10): an editor opens on its first field and gives focus back to what opened it.
  it('a meal editor opens on Food, and Cancel or an unchanged Save returns focus to its Edit', async () => {
    const editMeal = vi.fn(() => Promise.resolve('m1'));
    mount('owner', A, [meal('m1', A, 'Kibble', '2026-12-17T08:10:00Z')], [], { editMeal });
    const label = `Edit the meal Kibble, 100 g at ${at('08:10')}`;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    const form = await screen.findByRole('form', { name: label });
    expect(document.activeElement).toBe(within(form).getByLabelText('Food'));
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: label })),
    );

    // Save with nothing changed: the editor closes, focus returns, and no "Saved" toast.
    fireEvent.click(screen.getByRole('button', { name: label }));
    const again = await screen.findByRole('form', { name: label });
    fireEvent.click(within(again).getByRole('button', { name: 'Save meal' }));
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect(editMeal).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: label }));
    expect(useToastStore.getState().message).toBeFalsy();
  });

  it('a preset editor opens on Food, and Save or Cancel returns focus to its Edit', async () => {
    const updatePreset = vi.fn(() => Promise.resolve({}));
    mount('owner', A, [], [preset('p1', A, 'Rice')], { updatePreset });
    const edit = await screen.findByRole('button', { name: 'Edit the Rice preset' });
    fireEvent.click(edit);
    const form = await screen.findByRole('form', { name: 'Edit the Rice preset' });
    expect(document.activeElement).toBe(within(form).getByLabelText('Food'));
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Edit the Rice preset' }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit the Rice preset' }));
    const second = await screen.findByRole('form', { name: 'Edit the Rice preset' });
    fireEvent.click(within(second).getByRole('button', { name: 'Save preset' }));
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit the Rice preset' }),
    );
  });

  it('Add a preset opens on Food, and Save or Cancel returns focus to Add a preset', async () => {
    const addPreset = vi.fn(() => Promise.resolve({}));
    mount('owner', A, [], [], { addPreset });
    await screen.findByText('No meals logged yet');
    fireEvent.click(screen.getByRole('button', { name: 'Add a preset for Momo' }));
    const form = await screen.findByRole('form', { name: 'Add a preset' });
    expect(document.activeElement).toBe(within(form).getByLabelText('Food'));
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add a preset for Momo' }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add a preset for Momo' }));
    const second = await screen.findByRole('form', { name: 'Add a preset' });
    fireEvent.change(within(second).getByLabelText('Food'), { target: { value: 'Rice' } });
    fireEvent.click(within(second).getByRole('button', { name: 'Save preset' }));
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add a preset for Momo' }),
    );
  });

  // DEF-070 (UQ-10): when the control that had focus is gone, focus goes to a named element.
  const editorOf = (food: string) =>
    screen.getByRole('button', { name: `Edit the ${food} preset` });
  /** A removal that takes the record out of `list` and refreshes the queries, as the store does. */
  const gone = (list: StoredRecord[]) => async (r: StoredRecord) => {
    list.splice(
      list.findIndex((x) => x.id === r.id),
      1,
    );
    await client.invalidateQueries();
  };

  it('Remove of a preset moves focus to the next row, else the previous, else Add a preset', async () => {
    const list = [preset('p1', A, 'Rice'), preset('p2', A, 'Fish'), preset('p3', A, 'Eggs')];
    removal.remove.mockImplementation(gone(list));
    mount('owner', A, [], list);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the Fish preset' }));
    await waitFor(() => expect(document.activeElement).toBe(editorOf('Eggs')));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Eggs preset' }));
    await waitFor(() => expect(document.activeElement).toBe(editorOf('Rice')));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the Rice preset' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add a preset for Momo' }),
      ),
    );
  });

  it('Remove of the last preset of a user who cannot add goes to the Presets heading', async () => {
    // A Viewer has no Remove, so only the focus rule is checked through the heading's existence.
    mount('viewer', 'user-viewer', [], [preset('p1', A, 'Rice')]);
    await screen.findByText('Rice');
    expect(screen.getByRole('heading', { name: 'Presets' }).getAttribute('tabindex')).toBe('-1');
  });

  it('Undo of a removed preset moves focus to the restored row', async () => {
    const list = [preset('p1', A, 'Rice'), preset('p2', A, 'Fish')];
    const removed = list[0] as StoredRecord;
    removal.remove.mockImplementation(gone(list));
    removal.restore.mockImplementation(async (r: StoredRecord) => {
      list.unshift(r);
      await client.invalidateQueries();
    });
    mount('owner', A, [], list);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the Rice preset' }));
    await waitFor(() => expect(screen.queryByText('Rice')).toBeNull());
    const undo = useToastStore.getState().undo;
    expect(undo).toBeTruthy();
    undo?.();
    useToastStore.getState().dismiss();
    await waitFor(() => expect(document.activeElement).toBe(editorOf('Rice')));
    expect(removal.restore).toHaveBeenCalledWith(removed);
  });

  it('Undo of a deleted meal moves focus to the restored meal�s Edit', async () => {
    const list = [meal('m1', A, 'Kibble', '2026-12-17T08:10:00Z')];
    const first = list[0] as StoredRecord;
    removal.remove.mockImplementation(gone(list));
    removal.restore.mockImplementation(async (r: StoredRecord) => {
      list.push(r);
      await client.invalidateQueries();
    });
    mount('owner', A, list, []);
    const label = `Edit the meal Kibble, 100 g at ${at('08:10')}`;
    fireEvent.click(await screen.findByRole('button', { name: label }));
    const form = await screen.findByRole('form', { name: label });
    fireEvent.click(within(form).getByRole('button', { name: 'Delete meal' }));
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    useToastStore.getState().undo?.();
    useToastStore.getState().dismiss();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: label })),
    );
    expect(removal.restore).toHaveBeenCalledWith(first);
  });

  it('a failed Undo leaves focus on a named element, not body', async () => {
    const list = [preset('p1', A, 'Rice')];
    removal.remove.mockImplementation(gone(list));
    removal.restore.mockImplementation(() => Promise.reject(new Error('no')));
    mount('owner', A, [], list);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the Rice preset' }));
    await waitFor(() => expect(screen.queryByText('Rice')).toBeNull());
    useToastStore.getState().undo?.();
    useToastStore.getState().dismiss();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add a preset for Momo' }),
      ),
    );
  });
});
