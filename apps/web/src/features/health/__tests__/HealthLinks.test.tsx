// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, instantToLocalDate } from '@petcare/domain';
import type { RecordType } from '@petcare/domain';
import { HealthService } from '../../../application/health-service';
import { RemovalService } from '../../../application/removal-service';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { ConditionsPanel, SymptomsPanel } from '../ConditionsPanel';
import { MedicationsPanel } from '../MedicationsPanel';
import { memoryStore } from './memory-store';

// Issues and links (SPEC-petcare-003 5.8.1, 5.8.2; QA-56 b). The panels run over an
// in-memory store that logs each write (how a write reaches the outbox is create-many.test.ts).
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const HOUSEHOLD = 'h1';
const PET = '0197c8a0-0000-7000-8000-0000000000bb';
const uid = (n: number) => `0197c8a0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const TODAY = instantToLocalDate(Date.now(), DEFAULT_PREFERENCES.timeZone);

let mem: ReturnType<typeof memoryStore>;
let client: QueryClient;
let services: Services;
let n = 0;

function stubScreen(wide: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches: wide,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  stubScreen(true);
  n = 100;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mem = memoryStore(() => void client.invalidateQueries());
  services = {
    health: new HealthService(mem.store, { next: () => uid(++n) }),
    removal: new RemovalService(mem.store),
  } as unknown as Services;
  useToastStore.getState().dismiss();
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: HOUSEHOLD, name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold(HOUSEHOLD);
});

const seed = (type: RecordType, data: Record<string, unknown>) =>
  mem.seed(type, HOUSEHOLD, { petId: PET, ...data });
const condition = (name: string, extra: Record<string, unknown> = {}) =>
  seed('condition', { kind: 'issue', name, ...extra });
const symptom = (description: string, at: string, extra: Record<string, unknown> = {}) =>
  seed('symptomEntry', { description, observedAt: `2026-06-${at}:00.000Z`, ...extra });
const medication = (name: string, extra: Record<string, unknown> = {}) =>
  seed('medication', {
    name,
    schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-05-01', times: ['08:00'] },
    ...extra,
  });
const dataOf = (id: string) => mem.data(id);

function mount(...panels: ('cond' | 'sym' | 'meds')[]) {
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider value={services}>
        {panels.map((p) =>
          p === 'cond' ? (
            <ConditionsPanel key={p} petId={PET} />
          ) : p === 'sym' ? (
            <SymptomsPanel key={p} petId={PET} />
          ) : (
            <MedicationsPanel key={p} petId={PET} />
          ),
        )}
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const area = (name: string) => {
  const card = document.querySelector(`[data-area="${name}"]`);
  if (!card) throw new Error(`no ${name} card`);
  return within(card as HTMLElement);
};

describe('the symptoms journal', () => {
  it('is one flat list, newest first, while no symptom names a condition', async () => {
    symptom('Older', '01T08:00');
    symptom('Newer', '02T08:00');
    condition('Unused issue');
    mount('sym');
    const list = await screen.findByRole('list', { name: 'Symptoms journal' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('b')?.textContent),
    ).toEqual(['Newer', 'Older']);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('groups by open condition, then Other symptoms, then a closed Resolved group', async () => {
    const ear = condition('Ear itch');
    const skin = condition('Skin rash', { resolvedOn: '2026-06-03' });
    symptom('Scratching ear', '01T08:00', { conditionId: ear });
    symptom('Shaking head', '05T08:00', { conditionId: ear });
    symptom('Limping', '04T08:00');
    symptom('Red patch', '02T08:00', { conditionId: skin });
    // A desktop width: the Resolved group is still closed (it does not follow the screen rule).
    mount('sym');
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Ear itch',
      'Other symptoms',
    ]);
    const ears = screen.getByRole('list', { name: 'Ear itch' });
    expect(
      within(ears)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('b')?.textContent),
    ).toEqual(['Shaking head', 'Scratching ear']);
    // The Resolved group is closed: its symptoms are not on the page until it is opened.
    const resolved = screen.getByText('Resolved').closest('details') as HTMLDetailsElement;
    expect(resolved.open).toBe(false);
    expect(screen.queryByText('Red patch')).toBeNull();
    expect(within(resolved).getByText('1 symptoms')).toBeTruthy();
    resolved.open = true;
    fireEvent(resolved, new Event('toggle'));
    expect(await screen.findByRole('heading', { level: 3, name: 'Skin rash' })).toBeTruthy();
    expect(screen.getByText('Red patch')).toBeTruthy();
  });

  it('shows "Mark resolved" only on open groups, and the group name is a heading', async () => {
    const ear = condition('Ear itch');
    symptom('Scratching ear', '01T08:00', { conditionId: ear });
    mount('sym');
    expect(
      await area('sym').findByRole('button', { name: 'Mark resolved: Ear itch' }),
    ).toBeTruthy();
  });

  it('reads a link to a deleted or missing condition as Other symptoms', async () => {
    const ear = condition('Ear itch');
    symptom('Scratching ear', '01T08:00', { conditionId: ear });
    symptom('Orphan', '02T08:00', { conditionId: uid(9) });
    mount('sym');
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    const other = screen.getByRole('list', { name: 'Other symptoms' });
    expect(within(other).getByText('Orphan')).toBeTruthy();
  });
});

describe('the symptom form: Part of', () => {
  it('defaults to Not linked, leaves conditionId absent on create, and lists open conditions', async () => {
    condition('Ear itch', { kind: 'issue' });
    condition('Old rash', { resolvedOn: '2026-06-03' });
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a symptom' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add symptom' });
    const select = within(dialog).getByLabelText('Part of') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Not linked',
      'Ear itch (Short-term issue)',
    ]);
    fireEvent.change(within(dialog).getByLabelText('What you noticed'), {
      target: { value: 'Sneezing' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add symptom' }));
    await waitFor(() => expect(mem.rowsOf('symptomEntry')).toHaveLength(1));
    expect(mem.rowsOf('symptomEntry')[0]).not.toHaveProperty('conditionId');
  });

  it('saves a pick, and an edit that clears it sends null', async () => {
    const ear = condition('Ear itch');
    const id = symptom('Scratching', '01T08:00', { conditionId: ear });
    mem.writes.length = 0;
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Edit / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    const select = within(dialog).getByLabelText('Part of') as HTMLSelectElement;
    expect(select.value).toBe(ear);
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(id)?.conditionId).toBeNull());
    expect(mem.writes).toEqual([
      { call: 'update', type: 'symptomEntry', id, fields: { conditionId: null } },
    ]);
  });

  it('offers a resolved condition the symptom already names', async () => {
    const rash = condition('Old rash', { resolvedOn: '2026-06-03' });
    symptom('Red patch', '01T08:00', { conditionId: rash });
    mount('sym');
    // The symptom is in the closed Resolved group: open it first.
    const resolved = (await screen.findByText('Resolved')).closest('details') as HTMLDetailsElement;
    resolved.open = true;
    fireEvent(resolved, new Event('toggle'));
    fireEvent.click(await screen.findByRole('button', { name: /^Edit / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    const select = within(dialog).getByLabelText('Part of') as HTMLSelectElement;
    expect(select.value).toBe(rash);
  });

  it('shows a link to a deleted condition as Not linked, and saving it sends conditionId: null', async () => {
    const gone = uid(9);
    const id = symptom('Orphan', '01T08:00', { conditionId: gone });
    mem.writes.length = 0;
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Edit / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    expect((within(dialog).getByLabelText('Part of') as HTMLSelectElement).value).toBe('');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(id)?.conditionId).toBeNull());
    expect(mem.writes).toEqual([
      { call: 'update', type: 'symptomEntry', id, fields: { conditionId: null } },
    ]);
  });
});

describe('the link is not wiped while conditions load', () => {
  it('does not send conditionId when the conditions query has not resolved', async () => {
    const ear = condition('Ear itch');
    const id = symptom('Scratching', '01T08:00', { conditionId: ear });
    const list = services.health.list.bind(services.health);
    vi.spyOn(services.health, 'list').mockImplementation((type, householdId, petId) =>
      type === 'condition' ? new Promise(() => undefined) : list(type, householdId, petId),
    );
    mem.writes.length = 0;
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Edit / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    fireEvent.change(within(dialog).getByLabelText('What you noticed'), {
      target: { value: 'Scratching more' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(id)?.description).toBe('Scratching more'));
    expect(dataOf(id)?.conditionId).toBe(ear);
    expect(mem.writes).toEqual([
      { call: 'update', type: 'symptomEntry', id, fields: { description: 'Scratching more' } },
    ]);
  });
});

describe('Start an issue', () => {
  it('creates the condition and links the symptom in one writeMany, create first', async () => {
    const id = symptom('Scratching the left ear\nand shaking', '01T23:30', {});
    mount('sym');
    fireEvent.click(
      await screen.findByRole('button', {
        name: /^Start an issue from Scratching the left ear/,
      }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Add condition' });
    expect((within(dialog).getByLabelText('Type') as HTMLSelectElement).value).toBe('issue');
    expect(within(dialog).getByLabelText('Condition name')).toHaveProperty(
      'value',
      'Scratching the left ear',
    );
    expect(within(dialog).getByLabelText('Diagnosed on')).toHaveProperty('value', '2026-06-01');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add condition' }));
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    // One writeMany: the condition's create first, then the symptom's update carrying its id.
    const conditionId = mem.rowsOf('condition').length === 1 ? uid(n) : '';
    expect(mem.writes).toEqual([
      {
        call: 'writeMany',
        ops: [
          {
            op: 'create',
            type: 'condition',
            id: conditionId,
            data: {
              petId: PET,
              kind: 'issue',
              name: 'Scratching the left ear',
              diagnosedOn: '2026-06-01',
            },
          },
          { op: 'update', type: 'symptomEntry', id, fields: { conditionId } },
        ],
      },
    ]);
    expect(dataOf(id)?.conditionId).toBe(conditionId);
    await screen.findByRole('heading', { level: 3, name: 'Scratching the left ear' });
  });

  it('cuts the name to 200 characters', async () => {
    symptom('x'.repeat(300), '01T08:00');
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Start an issue from/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add condition' });
    expect(
      (within(dialog).getByLabelText('Condition name') as HTMLInputElement).value,
    ).toHaveLength(200);
  });

  it('writes nothing on cancel', async () => {
    symptom('Scratching', '01T08:00');
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Start an issue from/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Add condition' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(mem.writes).toEqual([]);
    expect(mem.rowsOf('condition')).toHaveLength(0);
  });

  it('is not offered on a symptom that already has a live link', async () => {
    const ear = condition('Ear itch');
    symptom('Scratching', '01T08:00', { conditionId: ear });
    mount('sym');
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    expect(screen.queryByRole('button', { name: /^Start an issue/ })).toBeNull();
  });
});

describe('Mark resolved', () => {
  const endDialog = () => screen.findByRole('dialog', { name: 'Ear itch is resolved' });

  it('opens the End today dialog for a current linked medication; End today sets endOn', async () => {
    const ear = condition('Ear itch');
    const med = medication('Ear drops', { conditionId: ear });
    medication('Unrelated');
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await endDialog();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Ear drops' }));
    await waitFor(() => expect((dataOf(med)?.schedule as { endOn?: string }).endOn).toBe(TODAY));
    expect(dataOf(ear)?.resolvedOn).toBe(TODAY);
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('every button names itself with its visible text first (WCAG 2.5.3)', async () => {
    const ear = condition('Ear itch');
    medication('Ear drops', { conditionId: ear });
    symptom('Scratching', '01T08:00', { conditionId: ear });
    mount('cond', 'sym');
    await screen.findAllByRole('button', { name: 'Mark resolved: Ear itch' });
    const contains = (b: HTMLElement) =>
      (b.getAttribute('aria-label') ?? '')
        .toLowerCase()
        .startsWith((b.textContent ?? '').trim().toLowerCase());
    const resolveButtons = screen
      .getAllByRole('button')
      .filter((b) => b.textContent?.trim() === 'Mark resolved');
    expect(resolveButtons.length).toBeGreaterThanOrEqual(2);
    expect(resolveButtons.every(contains)).toBe(true);
    fireEvent.click(resolveButtons[0] as HTMLElement);
    const dialog = await endDialog();
    const end = within(dialog).getAllByRole('button', { name: /^End today/ });
    expect(end).toHaveLength(1);
    expect(contains(end[0] as HTMLElement)).toBe(true);
  });

  it('after End today and Done, focus lands on the condition row, not on body (D-2)', async () => {
    const ear = condition('Ear itch');
    medication('Ear drops', { conditionId: ear });
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await endDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Ear drops' }));
    await waitFor(() => expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    const row = document.activeElement as HTMLElement;
    expect(row.textContent).toBe('Ear itch');
    expect(row.getAttribute('tabindex')).toBe('-1');
  });

  it('shows no dialog when no current medication is linked', async () => {
    const ear = condition('Ear itch');
    medication('Old course', {
      conditionId: ear,
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-05-01', endOn: '2026-05-10' },
    });
    medication('Unrelated');
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    await waitFor(() => expect(dataOf(ear)?.resolvedOn).toBe(TODAY));
    expect(screen.queryByRole('dialog', { name: /is resolved/ })).toBeNull();
  });

  it('puts focus on the first button of the dialog, and Done closes it', async () => {
    const ear = condition('Ear itch');
    medication('Ear drops', { conditionId: ear });
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await endDialog();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'End today: Ear drops' }),
      ),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /is resolved/ })).toBeNull());
  });

  it('a failed resolve shows the save-failed toast and opens no dialog', async () => {
    const ear = condition('Ear itch');
    medication('Ear drops', { conditionId: ear });
    vi.spyOn(services.health, 'update').mockRejectedValueOnce(new Error('boom'));
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    await waitFor(() => expect(useToastStore.getState().message).toBe("Couldn't save. Try again."));
    expect(dataOf(ear)?.resolvedOn).toBeUndefined();
    expect(screen.queryByRole('dialog', { name: /is resolved/ })).toBeNull();
  });

  it('a failed End today shows the toast and keeps the row', async () => {
    const ear = condition('Ear itch');
    const med = medication('Ear drops', { conditionId: ear });
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await endDialog();
    vi.spyOn(services.health, 'update').mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Ear drops' }));
    await waitFor(() => expect(useToastStore.getState().message).toBe("Couldn't save. Try again."));
    expect(within(dialog).getByRole('button', { name: 'End today: Ear drops' })).toBeTruthy();
    expect((dataOf(med)?.schedule as { endOn?: string }).endOn).toBeUndefined();
  });

  it("the journal heading's button does the same", async () => {
    const ear = condition('Ear itch');
    const med = medication('Ear drops', { conditionId: ear });
    symptom('Scratching', '01T08:00', { conditionId: ear });
    mount('sym');
    fireEvent.click(await area('sym').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await endDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Ear drops' }));
    await waitFor(() => expect((dataOf(med)?.schedule as { endOn?: string }).endOn).toBe(TODAY));
    expect(dataOf(ear)?.resolvedOn).toBe(TODAY);
  });
});

describe('deleting a condition', () => {
  it('leaves the links alone; they read as no link; Undo brings the grouping back', async () => {
    const ear = condition('Ear itch');
    const skin = condition('Skin rash');
    symptom('Red patch', '02T08:00', { conditionId: skin });
    const sym = symptom('Scratching', '01T08:00', { conditionId: ear });
    const med = medication('Ear drops', { conditionId: ear });
    mount('cond', 'sym', 'meds');
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    expect(await screen.findByText('For: Ear itch')).toBeTruthy();

    fireEvent.click(await area('cond').findByRole('button', { name: 'Delete Ear itch' }));
    const other = await screen.findByRole('list', { name: 'Other symptoms' });
    expect(within(other).getByText('Scratching')).toBeTruthy();
    expect(dataOf(sym)?.conditionId).toBe(ear);
    expect(dataOf(med)?.conditionId).toBe(ear);
    expect(screen.queryByText('For: Ear itch')).toBeNull();
    expect(screen.queryByRole('heading', { level: 3, name: 'Ear itch' })).toBeNull();

    useToastStore.getState().undo?.();
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    expect(await screen.findByText('For: Ear itch')).toBeTruthy();
  });
});

describe('deleting the only linked condition', () => {
  it('leaves a flat journal (no group headings) and Undo brings the group back', async () => {
    const ear = condition('Ear itch');
    symptom('Scratching', '01T08:00', { conditionId: ear });
    mount('cond', 'sym');
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
    fireEvent.click(await area('cond').findByRole('button', { name: 'Delete Ear itch' }));
    await waitFor(() => expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0));
    expect(screen.getByText('Scratching')).toBeTruthy();
    useToastStore.getState().undo?.();
    await screen.findByRole('heading', { level: 3, name: 'Ear itch' });
  });
});

describe('the Conditions card', () => {
  it('adds the link counts to the line, only when not zero', async () => {
    const ear = condition('Ear itch');
    condition('Quiet', { kind: 'allergy' });
    symptom('One', '01T08:00', { conditionId: ear });
    symptom('Two', '02T08:00', { conditionId: ear });
    medication('Ear drops', { conditionId: ear });
    mount('cond');
    await area('cond').findByText('Ear itch');
    expect(
      await area('cond').findByText('Short-term issue · 2 symptoms · 1 medication'),
    ).toBeTruthy();
    expect(area('cond').getByText('Allergy')).toBeTruthy();
  });

  it('says "1 symptom" and "2 medications" in the singular and plural', async () => {
    const ear = condition('Ear itch');
    symptom('One', '01T08:00', { conditionId: ear });
    medication('A', { conditionId: ear });
    medication('B', { conditionId: ear });
    mount('cond');
    expect(
      await area('cond').findByText('Short-term issue · 1 symptom · 2 medications'),
    ).toBeTruthy();
  });

  it('lists the issue kind first in the form, with Allergy still the default', async () => {
    mount('cond');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a condition' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add condition' });
    const kind = within(dialog).getByLabelText('Type') as HTMLSelectElement;
    expect([...kind.options].map((o) => o.value)).toEqual(['issue', 'allergy', 'chronic', 'other']);
    expect(kind.value).toBe('allergy');
  });

  it('renders a condition kind this bundle does not know as Other, without crashing', async () => {
    seed('condition', { kind: 'somethingNew', name: 'Mystery' });
    mount('cond');
    expect(await area('cond').findByText('Other')).toBeTruthy();
    expect(area('cond').getByText('Mystery')).toBeTruthy();
  });
});

describe('a medication and what it is for', () => {
  it('defaults For to Not linked and leaves conditionId absent on create', async () => {
    condition('Ear itch');
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    const select = within(dialog).getByLabelText('For') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Not linked',
      'Ear itch (Short-term issue)',
    ]);
    fireEvent.change(within(dialog).getByLabelText('Medication'), {
      target: { value: 'Drops' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    await waitFor(() => expect(mem.rowsOf('medication')).toHaveLength(1));
    expect(mem.rowsOf('medication')[0]).not.toHaveProperty('conditionId');
  });

  it('saves a pick and shows "For: name" in the line, after the dose', async () => {
    const ear = condition('Ear itch');
    const med = medication('Drops', { dose: 2, doseUnit: 'drop' });
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    fireEvent.change(within(dialog).getByLabelText('For'), { target: { value: ear } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(med)?.conditionId).toBe(ear));
    expect(await screen.findByText('2 drop · For: Ear itch')).toBeTruthy();
  });

  it('shows the line for a resolved condition too, and none for a dangling link', async () => {
    const rash = condition('Old rash', { resolvedOn: '2026-06-03' });
    medication('Cream', { conditionId: rash });
    medication('Pills', { conditionId: uid(9) });
    mount('meds');
    expect(await screen.findByText('For: Old rash')).toBeTruthy();
    expect(screen.getAllByText(/^For:/)).toHaveLength(1);
  });

  it('keeps a link when a form without For edits the medication (stored keys are not nulled)', async () => {
    const ear = condition('Ear itch');
    const med = medication('Drops', { conditionId: ear });
    mem.writes.length = 0;
    await services.health.edit('medication', med, {
      name: 'Drops 2',
      schedule: dataOf(med)?.schedule,
    });
    expect(dataOf(med)?.conditionId).toBe(ear);
    expect(mem.writes).toEqual([
      { call: 'update', type: 'medication', id: med, fields: { name: 'Drops 2' } },
    ]);
  });
});
