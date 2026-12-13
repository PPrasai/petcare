// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  history: { push: vi.fn(), back: vi.fn() },
  state: { location: { pathname: '/', searchStr: '', href: '/' } },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useLocation: ({ select }: { select: (l: unknown) => unknown }) => select(router.state.location),
}));
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { InvalidInput } from '../../../application/pet-service';
import { HealthService } from '../../../application/health-service';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useFormStackStore } from '../../../state/form-stack';
import { useSessionStore } from '../../../state/session';
import { memoryStore } from '../../health/__tests__/memory-store';
import { FormStackHost } from '../../shared/form-stack/FormStackHost';
import { ServicesProvider } from '../../shared/services-context';
import { MealForm, MedicationForm } from '../CareForms';

// SPEC-petcare-003 5.10.5 S4-2 and S4-4: the Log medication picker. The Log sheet is not a stack entry:
// the medication form opens over it and the new medication reaches the field through the results channel.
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
afterEach(() => {
  cleanup();
  useFormStackStore.getState().clear();
});

const PET = '0197c8a0-0000-7000-8000-0000000000bb';
let mem: ReturnType<typeof memoryStore>;
let client: QueryClient;
let n = 100;
const logMedication = vi.fn();
const done = vi.fn();

beforeEach(() => {
  n = 100;
  logMedication.mockReset();
  logMedication.mockImplementation((_household: string, input: { name: string }) =>
    input.name.trim() === ''
      ? Promise.reject(new InvalidInput('medicationName'))
      : Promise.resolve({ records: [], matched: null }),
  );
  done.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mem = memoryStore(() => void client.invalidateQueries());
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

const daily = { tz: 'UTC', kind: 'daily', startOn: '2026-05-01', times: ['08:00'] };

function mount(host = true) {
  const services = {
    health: new HealthService(mem.store, {
      next: () => `0197c8a0-0000-7000-8000-${String(++n).padStart(12, '0')}`,
    }),
    log: { medication: logMedication, undo: vi.fn() },
    contacts: { list: () => Promise.resolve([]) },
  } as unknown as Services;
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider value={services}>
        <MedicationForm petId={PET} petName="Momo" done={done} />
        {host ? <FormStackHost /> : null}
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const trigger = () => screen.getByRole('button', { name: /^Medication/ });
// The trigger shows no text while the list loads, so the proof is the panel's own "Loading…" row gone.
const loaded = async () => {
  fireEvent.click(trigger());
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  fireEvent.click(trigger());
};
const listbox = () => within(screen.getByRole('listbox'));
const search = () => screen.getByRole('combobox', { name: 'Search Medication' });
const panelOptions = () =>
  listbox()
    .getAllByRole('option')
    .map((o) => o.textContent);
const seedMed = (name: string, extra: Record<string, unknown> = {}) =>
  mem.seed('medication', 'h1', { petId: PET, name, schedule: daily, ...extra });

describe('S4-2 the Log medication picker', () => {
  // DEF-047: the form stack opens MedicationFormBody through a lazy wrapper. Load that chunk once here,
  // so no test races vitest transforming it on first use; each test still waits for the body itself.
  beforeAll(async () => {
    await import('../../health/MedicationsPanel');
  });

  it('lists the pet’s current medications and saves a pick with its id', async () => {
    const carprofen = seedMed('Carprofen');
    seedMed('Old course', { schedule: { ...daily, endOn: '2026-05-02' } });
    mount();
    await loaded();
    fireEvent.click(trigger());
    expect(panelOptions().filter((o) => !o?.startsWith('+ Add'))).toEqual(['Carprofen']);
    fireEvent.click(listbox().getByRole('option', { name: 'Carprofen' }));
    await waitFor(() => expect(trigger().textContent).toContain('Carprofen'));
    fireEvent.click(screen.getByRole('button', { name: 'Save medication' }));
    await waitFor(() => expect(logMedication).toHaveBeenCalledTimes(1));
    expect(logMedication.mock.calls[0]?.[1]).toMatchObject({
      name: 'Carprofen',
      medicationId: carprofen,
    });
  });

  it('"Use “{query}”" saves the typed name only, and is not offered for an empty query', async () => {
    seedMed('Carprofen');
    mount();
    await loaded();
    fireEvent.click(trigger());
    expect(screen.queryByText(/^Use “/)).toBeNull();
    fireEvent.change(search(), { target: { value: 'Fish oil' } });
    fireEvent.click(listbox().getByRole('option', { name: 'Use “Fish oil”' }));
    await waitFor(() => expect(trigger().textContent).toContain('Fish oil'));
    fireEvent.click(screen.getByRole('button', { name: 'Save medication' }));
    await waitFor(() => expect(logMedication).toHaveBeenCalledTimes(1));
    const input = logMedication.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(input.name).toBe('Fish oil');
    expect(input).not.toHaveProperty('medicationId');
  });

  it('keeps "Use" for a partial match, but not for the exact name of an option', async () => {
    seedMed('Carprofen');
    mount();
    await loaded();
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: 'Ca' } });
    expect(listbox().getByRole('option', { name: 'Use “Ca”' })).toBeTruthy();
    fireEvent.change(search(), { target: { value: 'carprofen' } });
    expect(listbox().queryByRole('option', { name: /^Use “/ })).toBeNull();
  });

  it('shows the empty text when the pet has no current medication', async () => {
    mount();
    await loaded();
    fireEvent.click(trigger());
    expect(screen.getByText('No current medications.')).toBeTruthy();
  });

  it('saving with no name shows the error beside the picker and writes nothing', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Save medication' }));
    expect(await screen.findByText('Add the medication name')).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
  });

  it('S4-4: "+ Add new medication" opens the form over the sheet; its Save fills the field once', async () => {
    mount();
    await loaded();
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: 'Fish oil' } });
    fireEvent.click(listbox().getByRole('option', { name: /\+ Add new medication/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    expect(((await within(dialog).findByLabelText('Medication')) as HTMLInputElement).value).toBe(
      'Fish oil',
    );
    expect(useFormStackStore.getState().entries[0]?.returnTo).toEqual({
      entryId: 'log',
      field: 'medication',
      multiple: false,
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    await waitFor(() => expect(mem.rowsOf('medication')).toHaveLength(1));
    await waitFor(() => expect(trigger().textContent).toContain('Fish oil'));
    expect(useFormStackStore.getState().results).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save medication' }));
    await waitFor(() => expect(logMedication).toHaveBeenCalledTimes(1));
    const input = logMedication.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(input.name).toBe('Fish oil');
    expect(typeof input.medicationId).toBe('string');
  });

  it('S4-2: Cancel creates nothing and keeps the form’s other values', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Dose (optional)'), { target: { value: '2 tablets' } });
    fireEvent.click(screen.getByRole('button', { name: 'Topical' }));
    fireEvent.click(trigger());
    fireEvent.change(search(), { target: { value: 'Fish oil' } });
    fireEvent.click(listbox().getByRole('option', { name: /\+ Add new medication/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add medication' })).toBeNull(),
    );
    expect(mem.rowsOf('medication')).toHaveLength(0);
    expect((screen.getByLabelText('Dose (optional)') as HTMLInputElement).value).toBe('2 tablets');
    expect(screen.getByRole('button', { name: 'Topical' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(trigger().textContent).not.toContain('Fish oil');
    expect(useFormStackStore.getState().results).toBeNull();
  });

  it('F6: takes a result already waiting when the form mounts, and ignores one for another field', async () => {
    useFormStackStore.setState({
      results: { to: 'log', field: 'medication', id: 'm-wait', label: 'Waiting med' },
    });
    mount(false);
    await waitFor(() => expect(trigger().textContent).toContain('Waiting med'));
    expect(useFormStackStore.getState().results).toBeNull();
    cleanup();
    useFormStackStore.setState({
      results: { to: 'log', field: 'other', id: 'x', label: 'Not mine' },
    });
    mount(false);
    expect(trigger().textContent).not.toContain('Not mine');
    useFormStackStore.setState({ results: null });
  });
});

// INC-petcare-002 Q1 (c, f), Q1-t, Q2 (a-c): the meal form (04). The unit-level half of AC-247, AC-249, AC-251, AC-252.
describe('INC-002 the meal form', () => {
  const stored = (
    id: string,
    type: 'mealPreset' | 'careLog',
    data: Record<string, unknown>,
    extra: Partial<StoredRecord> = {},
  ): StoredRecord => ({
    id,
    type,
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    updatedAt: '2026-12-17T08:00:00Z',
    deletedAt: null,
    pending: false,
    data,
    ...extra,
  });
  const preset = (n: number, food: string, amount = true) =>
    stored(
      `p${n}`,
      'mealPreset',
      { petId: PET, foodName: food, ...(amount ? { quantity: 100, quantityUnit: 'g' } : {}) },
      { updatedAt: `2026-12-17T08:0${n}:00Z` },
    );
  const recent = (food: string, minutesAgo: number) =>
    stored('m1', 'careLog', {
      petId: PET,
      kind: 'meal',
      foodName: food,
      occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    });

  const meal = vi.fn();
  const mealFromPreset = vi.fn();
  function mountMeal(
    presets: StoredRecord[],
    meals: StoredRecord[] = [],
    loadMeals: () => Promise<StoredRecord[]> = () => Promise.resolve(meals),
  ) {
    meal.mockReset();
    meal.mockResolvedValue({ records: [], presetSaved: false });
    mealFromPreset.mockReset();
    mealFromPreset.mockResolvedValue([]);
    const sorted = [...presets].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const services = {
      log: {
        presets: () => Promise.resolve(sorted),
        meals: loadMeals,
        meal,
        mealFromPreset,
        undo: vi.fn(),
      },
      households: { members: () => Promise.resolve([{ userId: 'u2', name: 'Sita' }]) },
    } as unknown as Services;
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <MealForm petId={PET} petName="Momo" done={done} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
  }
  const presetButtons = () => screen.queryAllByTestId('meal-preset');

  it('More presets moves focus to the 5th preset', async () => {
    mountMeal([1, 2, 3, 4, 5, 6].map((n) => preset(n, `Food ${n}`)));
    await waitFor(() => expect(presetButtons()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: 'More presets (2)' }));
    await waitFor(() => expect(presetButtons()).toHaveLength(6));
    expect(document.activeElement).toBe(presetButtons()[4]);
    expect(screen.queryByRole('button', { name: /^More presets/ })).toBeNull();
  });

  it('four presets or fewer have no More presets button', async () => {
    mountMeal([1, 2, 3, 4].map((n) => preset(n, `Food ${n}`)));
    await waitFor(() => expect(presetButtons()).toHaveLength(4));
    expect(screen.queryByRole('button', { name: /^More presets/ })).toBeNull();
  });

  it('A food-only preset button has no amount text and no empty element', async () => {
    mountMeal([preset(1, 'Chicken', false)]);
    await waitFor(() => expect(presetButtons()).toHaveLength(1));
    const button = presetButtons()[0] as HTMLElement;
    expect(button.textContent).toBe('Chicken');
    expect(button.querySelectorAll('span')).toHaveLength(0);
    expect(button.textContent).not.toMatch(/NaN|undefined/);
    fireEvent.click(button);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(done.mock.calls[0]?.[0]).toBe('Logged Chicken for Momo');
  });

  it('a preset with an amount keeps its one-tap toast', async () => {
    mountMeal([preset(1, 'Kibble')]);
    await waitFor(() => expect(presetButtons()).toHaveLength(1));
    fireEvent.click(presetButtons()[0] as HTMLElement);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(done.mock.calls[0]?.[0]).toBe('Logged Kibble, 100 g for Momo');
  });

  it('the toast says so when the meal was also saved as a preset', async () => {
    meal.mockReset();
    mountMeal([]);
    meal.mockResolvedValue({ records: [], presetSaved: true });
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Chicken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(done.mock.calls[0]?.[0]).toBe('Logged a meal for Momo and saved it as a preset');
  });

  it('shows Last fed and ticks the preset that matches the newest meal of today', async () => {
    mountMeal([preset(1, 'Kibble', false), preset(2, 'Chicken')], [recent('Kibble', 0)]);
    expect(await screen.findByText(/^Last fed: Today, .* · Kibble · You$/)).toBeTruthy();
    const ticked = await screen.findByRole('button', { name: /last meal today$/ });
    expect(ticked.textContent).toContain('Kibble');
  });

  it("The repeat ask's Cancel writes nothing and keeps the fields", async () => {
    mountMeal([], [recent('Kibble', 5)]);
    await screen.findByText(/^Last fed:/);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: ' kibble ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    const question = await screen.findByText(/^You logged Kibble for Momo at .* Log another\?$/);
    expect(meal).not.toHaveBeenCalled();
    const box = question.parentElement as HTMLElement;
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Log another\?$/)).toBeNull();
    expect(meal).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Food') as HTMLInputElement).value).toBe(' kibble ');
    expect(done).not.toHaveBeenCalled();
  });

  it('Log another writes the meal', async () => {
    mountMeal([], [recent('Kibble', 5)]);
    await screen.findByText(/^Last fed:/);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Log another' }));
    await waitFor(() => expect(meal).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  });

  it('F-02: a change to the unit, the time or the preset chip while the ask shows closes it', async () => {
    mountMeal([], [recent('Kibble', 5)]);
    await screen.findByText(/^Last fed:/);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    const ask = () => screen.queryByRole('button', { name: 'Log another' });
    const save = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
      await screen.findByRole('button', { name: 'Log another' });
    };

    await save();
    fireEvent.click(screen.getByRole('button', { name: /^Unit/ }));
    fireEvent.click(await screen.findByRole('option', { name: /cup/i }));
    await waitFor(() => expect(ask()).toBeNull());

    // The next Save asks again, and the chip closes it too.
    await save();
    fireEvent.click(screen.getByRole('button', { name: 'Remember as a preset' }));
    expect(ask()).toBeNull();

    await save();
    fireEvent.change(screen.getByLabelText('Time (optional)'), { target: { value: '08:00' } });
    expect(ask()).toBeNull();
    expect(meal).not.toHaveBeenCalled();
  });

  it('F-06: the ask is a group named by its question', async () => {
    mountMeal([], [recent('Kibble', 5)]);
    await screen.findByText(/^Last fed:/);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    const group = await screen.findByRole('group', {
      name: /^You logged Kibble for Momo at .* Log another\?$/,
    });
    expect(within(group).getByRole('button', { name: 'Log another' })).toBeTruthy();
  });

  it('F-03: a Save before the meals have loaded waits for them and still asks', async () => {
    let release: (m: StoredRecord[]) => void = () => undefined;
    const pending = new Promise<StoredRecord[]>((resolve) => {
      release = resolve;
    });
    mountMeal([], [], () => pending);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    expect(meal).not.toHaveBeenCalled();
    release([recent('Kibble', 5)]);
    expect(await screen.findByRole('button', { name: 'Log another' })).toBeTruthy();
    expect(meal).not.toHaveBeenCalled();
  });

  it('DEF-072: a cached list from before the last meal still asks, because the check reads fresh', async () => {
    let reads = 0;
    mountMeal([], [], () => {
      reads += 1;
      return Promise.resolve(reads === 1 ? [] : [recent('Kibble', 5)]);
    });
    await waitFor(() => expect(reads).toBe(1));
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    expect(await screen.findByRole('button', { name: 'Log another' })).toBeTruthy();
    expect(meal).not.toHaveBeenCalled();
  });

  it('a meal of another food, or more than 30 minutes ago, logs at once', async () => {
    mountMeal([], [recent('Kibble', 31)]);
    await screen.findByText(/^Last fed:/);
    fireEvent.change(screen.getByLabelText('Food'), { target: { value: 'Kibble' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));
    await waitFor(() => expect(meal).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Log another' })).toBeNull();
  });
});
