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
import { DEFAULT_PREFERENCES, instantToLocalDate } from '@petcare/domain';
import type { RecordType } from '@petcare/domain';
import { ContactService } from '../../../application/contact-service';
import { HealthService } from '../../../application/health-service';
import { RemovalService } from '../../../application/removal-service';
import type { Services } from '../../../application/services';
import { useFormStackStore } from '../../../state/form-stack';
import { useSessionStore } from '../../../state/session';
import { FormStackHost } from '../../shared/form-stack/FormStackHost';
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
    contacts: new ContactService(mem.store),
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
const optionTexts = (root: HTMLElement) =>
  within(within(root).getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => o.textContent);

/** The Type field of the condition form: a segmented group named by its visible label. */
const typeGroup = (scope: HTMLElement) => within(scope).getByRole('group', { name: 'Type' });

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
        <FormStackHost />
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
    expect(within(resolved).getByText('1 symptom')).toBeTruthy();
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
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Part of.*Not linked/ }));
    expect(optionTexts(dialog)).toEqual([
      'Not linked',
      'Ear itchShort-term issue',
      '+ Add new issue',
    ]);
    fireEvent.click(within(dialog).getByRole('option', { name: 'Not linked' }));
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
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Part of.*Ear itch/ }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'Not linked' }));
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
    expect(await within(dialog).findByRole('button', { name: /^Part of.*Old rash/ })).toBeTruthy();
  });

  it('shows a link to a deleted condition as Not linked, and saving it sends conditionId: null', async () => {
    const gone = uid(9);
    const id = symptom('Orphan', '01T08:00', { conditionId: gone });
    mem.writes.length = 0;
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: /^Edit / }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    expect(
      await within(dialog).findByRole('button', { name: /^Part of.*Not linked/ }),
    ).toBeTruthy();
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
    expect(
      (
        await within(await within(dialog).findByRole('group', { name: 'Type' })).findByRole(
          'button',
          { name: 'Short-term issue' },
        )
      ).getAttribute('aria-pressed'),
    ).toBe('true');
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
    const kind = within(typeGroup(dialog));
    expect(kind.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Short-term issue',
      'Allergy',
      'Chronic condition',
      'Other',
    ]);
    expect(kind.getByRole('button', { name: 'Allergy' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('renders a condition kind this bundle does not know as Other, without crashing', async () => {
    seed('condition', { kind: 'somethingNew', name: 'Mystery' });
    mount('cond');
    expect(await area('cond').findByText('Other')).toBeTruthy();
    expect(area('cond').getByText('Mystery')).toBeTruthy();
  });
});

describe('a medication and what it is for', () => {
  it('defaults For to nothing picked and an empty selection writes [], [] and null', async () => {
    condition('Ear itch');
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    expect(await within(dialog).findByRole('button', { name: /^For.*Choose/ })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Medication'), {
      target: { value: 'Drops' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    await waitFor(() => expect(mem.rowsOf('medication')).toHaveLength(1));
    expect(mem.rowsOf('medication')[0]).toMatchObject({
      conditionIds: [],
      symptomIds: [],
      conditionId: null,
    });
  });

  it('saves a pick and shows "For: name" in the line, after the dose', async () => {
    const ear = condition('Ear itch');
    const med = medication('Drops', { dose: 2, doseUnit: 'drop' });
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^For/ }));
    fireEvent.click(await within(dialog).findByRole('option', { name: /^Ear itch/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(med)?.conditionId).toBe(ear));
    expect(dataOf(med)?.conditionIds).toEqual([ear]);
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

// ---- S3: the "For" picker, "Part of" and the effective conditions (SPEC-petcare-003 5.10.4) ----

const openFor = async (dialog: HTMLElement) => {
  fireEvent.click(await within(dialog).findByRole('button', { name: /^For/ }));
  return within(dialog).findByRole('listbox');
};

describe('S3 Health links', () => {
  it('S3-1: For lists both groups with their details and saves sorted lists with the mirror', async () => {
    const ear = condition('Ear itch');
    const skin = condition('Skin rash', { kind: 'allergy' });
    condition('Old rash', { resolvedOn: '2026-06-03' });
    const scabs = symptom('Scabs', '01T08:00');
    const red = symptom('Red patch', '02T08:00', { conditionId: ear });
    const oldMark = symptom('Old mark', '03T08:00', { conditionId: uid(0) });
    symptom('Closed one', '04T08:00', {
      conditionId: seed('condition', { kind: 'issue', name: 'Shut', resolvedOn: '2026-06-03' }),
    });
    expect(oldMark).toBeTruthy();
    const med = medication('Drops');
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    const list = await openFor(dialog);
    // Two groups, each with its heading; a symptom of a resolved issue is not offered.
    const groups = within(list).getAllByRole('group');
    expect(groups.map((g) => g.querySelector('.pickgrp')?.textContent)).toEqual([
      'Issues and conditions',
      'Symptoms',
    ]);
    expect(optionTexts(dialog)).toEqual([
      'Ear itchShort-term issue',
      'Skin rashAllergy',
      // Newest first; the detail is the date and the issue, or the date alone.
      'Old mark2026-06-03',
      'Red patch2026-06-02 · Ear itch',
      'Scabs2026-06-01',
      '+ Add new issue',
      '+ Add new symptom',
    ]);
    // Pick the later ids first: the saved lists are sorted anyway.
    fireEvent.click(within(list).getByRole('option', { name: /^Skin rash/ }));
    fireEvent.click(within(list).getByRole('option', { name: /^Ear itch/ }));
    fireEvent.click(within(list).getByRole('option', { name: /^Scabs/ }));
    fireEvent.click(within(list).getByRole('option', { name: /^Red patch/ }));
    mem.writes.length = 0;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(med)?.conditionIds).toEqual([ear, skin]));
    expect(dataOf(med)?.symptomIds).toEqual([scabs, red]);
    expect(dataOf(med)?.conditionId).toBe(ear);
    expect(mem.writes).toHaveLength(1);
    expect(await screen.findByText(/For: Ear itch, Skin rash, \+2 more/)).toBeTruthy();
  });

  it('S3-1: a resolved condition the medication already names is listed, selected, while other resolved ones are not', async () => {
    condition('Ear itch');
    const old = condition('Old rash', { resolvedOn: '2026-06-03' });
    condition('Gone rash', { resolvedOn: '2026-06-04' });
    medication('Drops', { conditionIds: [old], symptomIds: [], conditionId: old });
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    const list = await openFor(dialog);
    expect(optionTexts(dialog).filter((o) => !o?.startsWith('+ Add'))).toEqual([
      'Ear itchShort-term issue',
      'Old rashShort-term issue',
    ]);
    expect(
      within(list)
        .getByRole('option', { name: /^Old rash/ })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('S3-1: with 50 picked, the 51st symptom and its + Add new symptom are disabled until one is unpicked', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => symptom(`Sym ${i + 1}`, '01T08:00'));
    const picked = ids.slice(0, 50);
    medication('Drops', { conditionIds: [], symptomIds: picked, conditionId: null });
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    const list = await openFor(dialog);
    const last = within(list).getByRole('option', { name: /^Sym 51/ });
    expect(last.getAttribute('aria-disabled')).toBe('true');
    expect(
      within(list)
        .getByRole('option', { name: /\+ Add new symptom/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
    expect(within(dialog).getAllByText('You can pick up to 50.').length).toBeGreaterThan(0);
    fireEvent.click(last);
    expect(last.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(within(list).getByRole('option', { name: /^Sym 12026/ }));
    expect(last.getAttribute('aria-disabled')).toBeNull();
  });

  it('S3-2: a medication for only a symptom counts once in its issue, named in the group line, open and resolved', async () => {
    const ear = condition('Ear itch');
    const s = symptom('Scratching', '01T08:00', { conditionId: ear });
    medication('Drops', { conditionIds: [], symptomIds: [s], conditionId: null });
    medication('Cream', { conditionIds: [ear], symptomIds: [s], conditionId: ear });
    mount('cond', 'sym');
    expect(
      await area('cond').findByText('Short-term issue · 1 symptom · 2 medications'),
    ).toBeTruthy();
    expect(await area('sym').findByText('Medications: Cream, Drops')).toBeTruthy();
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    await screen.findByRole('dialog', { name: 'Ear itch is resolved' });
    await waitFor(() => expect(dataOf(ear)?.resolvedOn).toBe(TODAY));
    expect(await area('cond').findByText(/Resolved .* · 1 symptom · 2 medications/)).toBeTruthy();
    // The group moved to the closed Resolved disclosure: open it.
    const resolved = (await screen.findByText('Resolved')).closest('details') as HTMLDetailsElement;
    resolved.open = true;
    fireEvent(resolved, new Event('toggle'));
    expect(await area('sym').findByText('Medications: Cream, Drops')).toBeTruthy();
  });

  it('S3-3: End today offers medications linked to the issue or its symptoms, with Also for, and Done returns focus', async () => {
    const ear = condition('Ear itch');
    const skin = condition('Skin rash');
    const other = condition('Teeth');
    const s = symptom('Scratching', '01T08:00', { conditionId: ear });
    medication('Alpha', { conditionIds: [ear], symptomIds: [], conditionId: ear });
    medication('Bravo', { conditionIds: [skin], symptomIds: [s], conditionId: skin });
    medication('Charlie', { conditionIds: [other], symptomIds: [], conditionId: other });
    mount('cond');
    fireEvent.click(await area('cond').findByRole('button', { name: 'Mark resolved: Ear itch' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ear itch is resolved' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: 'End today: Alpha' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'End today: Bravo' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'End today: Charlie' })).toBeNull();
    // Only the row that is also for another open issue says so.
    expect(
      within(dialog)
        .getAllByText(/^Also for:/)
        .map((p) => p.textContent),
    ).toEqual(['Also for: Skin rash']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Alpha' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'End today: Bravo' }));
    await waitFor(() => expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect((document.activeElement as HTMLElement).textContent).toBe('Ear itch');
  });

  it('S3-5: stored links survive loading, dangling ids drop on save, Undo restores a deleted symptom, and legacy shapes show one link', async () => {
    const ear = condition('Ear itch');
    const s = symptom('Scabs', '01T08:00');
    // A record from before 0007: only conditionId; and one whose list is empty beside a conditionId.
    medication('Legacy', { conditionId: ear });
    medication('Mirror', { conditionIds: [], conditionId: ear });
    const gone = uid(9);
    const med = medication('Drops', {
      conditionIds: [ear, gone],
      symptomIds: [s],
      conditionId: ear,
    });
    mount('meds');
    expect(await screen.findAllByText('For: Ear itch')).toHaveLength(2);
    // The dangling id shows nothing, and is dropped when the form saves.
    expect(await screen.findByText('For: Ear itch, Scabs')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    let dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    await within(dialog).findByRole('button', { name: /^For/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(med)?.conditionIds).toEqual([ear]));
    expect(dataOf(med)?.symptomIds).toEqual([s]);
    cleanup();

    // While the conditions load, the stored link stays: saving another field leaves it alone.
    const list = services.health.list.bind(services.health);
    vi.spyOn(services.health, 'list').mockImplementation((type, householdId, petId) =>
      type === 'condition' ? new Promise(() => undefined) : list(type, householdId, petId),
    );
    mem.writes.length = 0;
    // A cold cache: the conditions have not loaded (a cached list would read as loaded).
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    fireEvent.change(await within(dialog).findByLabelText('Medication note'), {
      target: { value: 'twice' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(dataOf(med)?.note).toBe('twice'));
    expect(dataOf(med)?.conditionIds).toEqual([ear]);
    expect(mem.writes).toEqual([
      { call: 'update', type: 'medication', id: med, fields: { note: 'twice' } },
    ]);
    vi.restoreAllMocks();
    cleanup();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // Deleting a symptom drops it from the line; Undo brings it back.
    mount('meds', 'sym');
    expect(await screen.findByText('For: Ear itch, Scabs')).toBeTruthy();
    fireEvent.click(await area('sym').findByRole('button', { name: /^Delete / }));
    await waitFor(() => expect(screen.queryByText('For: Ear itch, Scabs')).toBeNull());
    expect(await screen.findAllByText('For: Ear itch')).toHaveLength(3);
    useToastStore.getState().undo?.();
    expect(await screen.findByText('For: Ear itch, Scabs')).toBeTruthy();
  });

  it('S3-7: Part of defaults to Not linked, Add new issue prefills the issue, and an edit to Not linked sends null', async () => {
    mount('sym');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a symptom' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add symptom' });
    fireEvent.change(await within(dialog).findByLabelText('What you noticed'), {
      target: { value: 'Scabs' },
    });
    const trigger = await within(dialog).findByRole('button', { name: /^Part of.*Not linked/ });
    fireEvent.click(trigger);
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search Part of' }), {
      target: { value: 'Skin disease' },
    });
    fireEvent.click(
      within(dialog).getByRole('option', { name: /\+ Add new issue .*Skin disease/ }),
    );
    // The condition form stacks over this one: name prefilled, Type issue.
    const child = await screen.findByRole('dialog', { name: 'Add condition' });
    expect(await within(child).findByLabelText('Condition name')).toHaveProperty(
      'value',
      'Skin disease',
    );
    expect(
      within(typeGroup(child))
        .getByRole('button', { name: 'Short-term issue' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(child).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    fireEvent.click(within(child).getByRole('button', { name: 'Add condition' }));
    await waitFor(() => expect(mem.rowsOf('condition')).toHaveLength(1));
    const issue = mem.rowsOf('condition')[0];
    expect(issue).toMatchObject({ kind: 'issue', name: 'Skin disease' });
    // The symptom form shows the new issue in Part of, and saving links it.
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /^Part of.*Skin disease/ })).toBeTruthy(),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add symptom' }));
    await waitFor(() => expect(mem.rowsOf('symptomEntry')).toHaveLength(1));
    const created = mem.rowsOf('symptomEntry')[0];
    const symptomId = mem.writes.flatMap((w) =>
      w.call === 'create' && w.type === 'symptomEntry' ? [1] : [],
    ).length;
    expect(symptomId).toBe(1);
    expect(created).toHaveProperty('conditionId');

    // An edit to Not linked sends null.
    const rows = await screen.findAllByRole('button', { name: /^Edit / });
    fireEvent.click(rows[0] as HTMLElement);
    dialog = await screen.findByRole('dialog', { name: 'Edit symptom' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Part of.*Skin disease/ }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'Not linked' }));
    mem.writes.length = 0;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(mem.writes[0]).toMatchObject({ call: 'update', fields: { conditionId: null } });
  });

  it('S3-9: a medication whose first condition was deleted still shows its other links on every view', async () => {
    const first = condition('Aaa first');
    const second = condition('Zzz second');
    const s = symptom('Scratching', '01T08:00', { conditionId: second });
    medication('Drops', {
      conditionIds: [first, second].sort(),
      symptomIds: [],
      conditionId: [first, second].sort()[0],
    });
    const gone = [first, second].sort()[0] as string;
    await services.health.remove('condition', gone);
    const remaining = gone === first ? second : first;
    const name = remaining === first ? 'Aaa first' : 'Zzz second';
    expect(s).toBeTruthy();
    mount('cond', 'sym', 'meds');
    // S-41 line.
    expect(await screen.findByText(`For: ${name}`)).toBeTruthy();
    // S-44a count (the symptom is linked to the second condition, so it has a group when it is that one).
    expect(await area('cond').findByText(/1 medication/)).toBeTruthy();
    // End today.
    fireEvent.click(await area('cond').findByRole('button', { name: `Mark resolved: ${name}` }));
    const dialog = await screen.findByRole('dialog', { name: `${name} is resolved` });
    expect(within(dialog).getByRole('button', { name: 'End today: Drops' })).toBeTruthy();
  });
});

describe('F1 Save while a list reloads', () => {
  it('keeps a For link to a just-created symptom when Save comes before the list refetch lands', async () => {
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    fireEvent.change(await within(dialog).findByLabelText('Medication'), {
      target: { value: 'Drops' },
    });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^For/ }));
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search For' }), {
      target: { value: 'Scabs' },
    });
    fireEvent.click(within(dialog).getByRole('option', { name: /\+ Add new symptom/ }));
    const child = await screen.findByRole('dialog', { name: 'Add symptom' });
    // The refetch the child's write starts never lands: the query still holds the old list.
    const realList = services.health.list.bind(services.health);
    let held = false;
    (services.health as { list: typeof realList }).list = ((type, ...rest) => {
      if (type === 'symptomEntry' && !held) {
        held = true;
        return new Promise(() => undefined);
      }
      return realList(type, ...rest);
    }) as typeof realList;
    fireEvent.click(await within(child).findByRole('button', { name: 'Add symptom' }));
    await waitFor(() => expect(mem.rowsOf('symptomEntry')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add symptom' })).toBeNull());
    const [symId] = mem.idsOf('symptomEntry');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    await waitFor(() => expect(mem.rowsOf('medication')).toHaveLength(1));
    expect(held).toBe(true);
    expect(mem.rowsOf('medication')[0]).toMatchObject({ symptomIds: [symId] });
  });
});

describe('S4 Prescribed by', () => {
  const contact = (name: string, role = 'vet') => mem.seed('contact', HOUSEHOLD, { name, role });

  it('S4-3: Prescribed by writes the picked contact, and Add new vet fills it', async () => {
    const shah = contact('Dr Shah');
    contact('Paws Clinic', 'other');
    mount('meds');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a medication' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add medication' });
    fireEvent.change(within(dialog).getByLabelText('Medication'), { target: { value: 'Drops' } });
    // None option, then a pick.
    const trigger = await within(dialog).findByRole('button', { name: /^Prescribed by.*Not set/ });
    fireEvent.click(trigger);
    expect(optionTexts(dialog).filter((o) => !o?.startsWith('+ Add'))).toEqual([
      'Not set',
      'Dr ShahVet',
      'Paws ClinicOther',
    ]);
    fireEvent.click(within(dialog).getByRole('option', { name: /^Dr Shah/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add medication' }));
    await waitFor(() => expect(mem.rowsOf('medication')).toHaveLength(1));
    expect(mem.rowsOf('medication')[0]).toMatchObject({
      name: 'Drops',
      prescribedByContactId: shah,
    });

    // Edit: the stored contact shows, and "Not set" clears it.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Prescribed by.*Dr Shah/ }));
    fireEvent.click(within(dialog).getByRole('option', { name: 'Not set' }));
    mem.writes.length = 0;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(mem.writes[0]).toMatchObject({
      call: 'update',
      fields: { prescribedByContactId: null },
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit medication' })).toBeNull(),
    );

    // Add new vet: the contact form stacks over the medication form, Name = the query, Role = Vet.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Drops' }));
    dialog = await screen.findByRole('dialog', { name: 'Edit medication' });
    fireEvent.click(await within(dialog).findByRole('button', { name: /^Prescribed by.*Not set/ }));
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search Prescribed by' }), {
      target: { value: 'Dr Rai' },
    });
    fireEvent.click(within(dialog).getByRole('option', { name: /\+ Add new vet .*Dr Rai/ }));
    const child = await screen.findByRole('dialog', { name: 'Add contact' });
    expect(((await within(child).findByLabelText('Name')) as HTMLInputElement).value).toBe(
      'Dr Rai',
    );
    fireEvent.click(within(child).getByRole('button', { name: 'Add contact' }));
    await waitFor(() => expect(mem.rowsOf('contact')).toHaveLength(3));
    const rai = mem.rowsOf('contact').find((c) => c.name === 'Dr Rai');
    expect(rai).toMatchObject({ role: 'vet' });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /^Prescribed by.*Dr Rai/ })).toBeTruthy(),
    );
    mem.writes.length = 0;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mem.writes.length).toBeGreaterThan(0));
    const update = mem.writes.find((w) => w.call === 'update');
    const fields = update && update.call === 'update' ? update.fields : {};
    expect(typeof fields.prescribedByContactId).toBe('string');
    expect(fields.prescribedByContactId).not.toBe(shah);
  });
});
