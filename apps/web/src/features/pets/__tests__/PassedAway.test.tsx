// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, instantToLocalDate } from '@petcare/domain';
import { EmergencyService } from '../../../application/emergency-service';
import { HealthService } from '../../../application/health-service';
import { PetService } from '../../../application/pet-service';
import type { EmergencyApi } from '../../../application/ports/emergency-api';
import type { Services } from '../../../application/services';
import { formatDate } from '../../../lib/format';
import { useConnectivityStore } from '../../../state/connectivity';
import { useSessionStore } from '../../../state/session';
import { EmergencyPage } from '../../emergency/EmergencyPage';
import { MedicationsPanel } from '../../health/MedicationsPanel';
import { VaccinationsPanel } from '../../health/VaccinationsPanel';
import { memoryStore } from '../../health/__tests__/memory-store';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { HealthPane } from '../HealthPane';
import { PetOverview } from '../PetOverview';

// Passing away (SPEC-petcare-003 5.8.3, 5.8.5; QA-57 b). The pages run over an in-memory store
// that logs each write; how a write reaches the outbox is data/sync/create-many.test.ts.
vi.mock('../../emergency/EmergencyPanel', () => ({
  EmergencyPanel: ({ pet }: { pet: { id: string; data: Record<string, unknown> } }) => (
    <p data-testid="panel">{String(pet.data.name)}</p>
  ),
}));

beforeAll(() => {
  // Like a browser: a modal remembers the opener, and close() (not removal) gives focus back to it.
  const openers = new WeakMap<HTMLDialogElement, Element | null>();
  HTMLDialogElement.prototype.showModal = function showModal() {
    openers.set(this, document.activeElement);
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    (openers.get(this) as HTMLElement | null | undefined)?.focus();
  };
});
afterEach(cleanup);

const HOUSEHOLD = 'h1';
const TODAY = instantToLocalDate(Date.now(), DEFAULT_PREFERENCES.timeZone);
const TOMORROW = instantToLocalDate(Date.now() + 86_400_000, DEFAULT_PREFERENCES.timeZone);

let mem: ReturnType<typeof memoryStore>;
let client: QueryClient;
let api: { getLink: ReturnType<typeof vi.fn>; revokeLink: ReturnType<typeof vi.fn> };
let services: Services;
let idn = 0;
const uid = (n: number) => `0197c8a0-0000-7000-8000-${String(n).padStart(12, '0')}`;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mem = memoryStore(() => void client.invalidateQueries());
  api = {
    getLink: vi.fn().mockResolvedValue(null),
    revokeLink: vi.fn().mockResolvedValue(undefined),
  };
  services = {
    pets: new PetService(mem.store),
    emergency: new EmergencyService(mem.store, api as unknown as EmergencyApi),
    health: new HealthService(mem.store, { next: () => uid(++idn) }),
    contacts: { list: () => Promise.resolve([]) },
    removal: {},
    files: { open: () => Promise.resolve(null) },
  } as unknown as Services;
  useToastStore.getState().dismiss();
  useConnectivityStore.getState().reset();
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: HOUSEHOLD, name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold(HOUSEHOLD);
});

/** Puts a pet in the store and returns its id. */
const newPet = (extra: Record<string, unknown> = {}) =>
  mem.seed('pet', HOUSEHOLD, { name: 'Momo', species: 'dog', ...extra });

const card = (petId: string, extra: Record<string, unknown> = {}) =>
  mem.seed('emergencyCard', HOUSEHOLD, { petId, visibleFields: ['name'], isLost: false, ...extra });

async function mountOverview(id: string) {
  const record = await services.pets.get(id);
  if (!record) throw new Error('no pet');
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <Wrapped id={id} />
        </ServicesProvider>
      </QueryClientProvider>
    ),
  });
  const emergency = createRoute({ getParentRoute: () => root, path: '/emergency' });
  const router = createRouter({
    routeTree: root.addChildren([emergency]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findAllByRole('button', { name: /Edit details/ });
}

/** Re-reads the pet after each write, as the profile's query does. */
function Wrapped({ id }: { id: string }) {
  const pet = useQuery({
    queryKey: ['pet', HOUSEHOLD, { id }],
    queryFn: () => services.pets.get(id),
  });
  return pet.data ? <PetOverview pet={pet.data} onEdit={() => undefined} /> : null;
}

const openDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Archive pet' }));
  return screen.findByRole('dialog', { hidden: true });
};
const dialog = () => document.querySelector('dialog') as HTMLDialogElement;
// The reason is a segmented control now: the same stored values, picked by the button's name (S3-8).
const REASON_NAME: Record<string, string> = {
  deceased: 'Passed away',
  rehomed: 'Rehomed',
  lost: 'Lost',
  other: 'Other',
};
const choose = (reason: string) =>
  fireEvent.click(
    within(within(dialog()).getByRole('group', { name: 'Reason', hidden: true })).getByRole(
      'button',
      { name: REASON_NAME[reason] ?? reason, hidden: true },
    ),
  );
const confirm = () =>
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Archive', hidden: true }));
const dateField = () => within(dialog()).getByLabelText('Date') as HTMLInputElement;

describe('the archive dialog', () => {
  it('has no date field for the other reasons, and the old body text', async () => {
    const id = newPet();
    await mountOverview(id);
    await openDialog();
    expect(within(dialog()).queryByLabelText('Date')).toBeNull();
    expect(within(dialog()).getByText(/Their reminders stop\. Their history is kept/)).toBeTruthy();
    expect(within(dialog()).queryByText(/Remembered/)).toBeNull();
  });

  it('for Passed away shows the Remembered text and a date: default today, max today', async () => {
    const id = newPet();
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    expect(within(dialog()).getByText(/will move to “Remembered”/)).toBeTruthy();
    expect(dateField().value).toBe(TODAY);
    expect(dateField().max).toBe(TODAY);
  });

  it('an empty or a future date shows the error and writes nothing', async () => {
    const id = newPet();
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    fireEvent.change(dateField(), { target: { value: '' } });
    confirm();
    expect(await within(dialog()).findByText('Pick a date on or before today.')).toBeTruthy();
    expect(mem.writes).toEqual([]);
    fireEvent.change(dateField(), { target: { value: TOMORROW } });
    expect(within(dialog()).queryByText('Pick a date on or before today.')).toBeNull();
    confirm();
    expect(await within(dialog()).findByText('Pick a date on or before today.')).toBeTruthy();
    expect(mem.writes).toEqual([]);
    expect(dialog().hasAttribute('open')).toBe(true);
  });

  it('says that lost mode goes off only when the card is lost', async () => {
    const id = newPet();
    card(id, { isLost: true, lostSince: '2026-05-01T00:00:00.000Z', lostMessage: 'Call me' });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    expect(await within(dialog()).findByText('Lost mode will be turned off.')).toBeTruthy();
  });

  it('does not mention lost mode for a card that is not lost, or for no card', async () => {
    const id = newPet();
    card(id);
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    await waitFor(() => expect(api.getLink).toHaveBeenCalled());
    expect(within(dialog()).queryByText('Lost mode will be turned off.')).toBeNull();
  });

  it('offers the revoke checkbox, checked, only when an active link is known', async () => {
    const id = newPet();
    card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    const box = (await within(dialog()).findByLabelText(
      'Also turn off the tag link. Its messages are deleted.',
    )) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(within(dialog()).queryByText(/You can turn off the tag link later/)).toBeNull();
  });

  it('shows no checkbox when there is no link, and no card means no revoke text at all', async () => {
    const id = newPet();
    card(id);
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    await waitFor(() => expect(api.getLink).toHaveBeenCalled());
    expect(within(dialog()).queryByRole('checkbox', { hidden: true })).toBeNull();
    expect(within(dialog()).queryByText(/You can turn off the tag link later/)).toBeNull();
    cleanup();
    const lone = newPet({ name: 'Rex' });
    api.getLink.mockClear();
    await mountOverview(lone);
    await openDialog();
    choose('deceased');
    expect(api.getLink).not.toHaveBeenCalled();
    expect(within(dialog()).queryByText(/You can turn off the tag link later/)).toBeNull();
  });

  it('says where to turn the link off later when the link cannot be read (offline)', async () => {
    const id = newPet();
    card(id);
    api.getLink.mockRejectedValue(new Error('offline'));
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    expect(
      await within(dialog()).findByText(
        "You can turn off the tag link later from Momo's emergency card.",
      ),
    ).toBeTruthy();
    expect(within(dialog()).queryByRole('checkbox', { hidden: true })).toBeNull();
  });

  it('offline: no checkbox even with a cached link, the note shows, and confirm never revokes', async () => {
    const id = newPet();
    const cardId = card(id);
    client.setQueryData(['emergency-link', cardId], {
      url: 'https://x.test/e/t',
      createdAt: '2026-05-01',
    });
    useConnectivityStore.getState().update({ online: false });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    expect(
      within(dialog()).getByText("You can turn off the tag link later from Momo's emergency card."),
    ).toBeTruthy();
    expect(within(dialog()).queryByRole('checkbox', { hidden: true })).toBeNull();
    confirm();
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(api.revokeLink).not.toHaveBeenCalled();
    expect(api.getLink).not.toHaveBeenCalled();
  });

  it('Cancel gives focus back to Archive pet (the dialog closes, it is not removed)', async () => {
    const id = newPet();
    await mountOverview(id);
    const opener = screen.getByRole('button', { name: 'Archive pet' });
    opener.focus();
    await openDialog();
    const cancel = within(dialog()).getByRole('button', { name: 'Cancel', hidden: true });
    cancel.focus(); // a real click focuses the button inside the modal
    fireEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('never shows the checkbox in the demo', async () => {
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'u1', name: 'Alex', email: 'a@example.test' },
        [{ id: HOUSEHOLD, name: 'Home', role: 'owner' }],
        DEFAULT_PREFERENCES,
        true,
      );
    useSessionStore.getState().setActiveHousehold(HOUSEHOLD);
    const id = newPet();
    card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    expect(api.getLink).not.toHaveBeenCalled();
    expect(within(dialog()).queryByRole('checkbox', { hidden: true })).toBeNull();
    expect(within(dialog()).queryByText(/tag link/)).toBeNull();
  });
});

describe('confirming', () => {
  it('writes the pet and the lost card, three lost fields cleared, in one writeMany', async () => {
    const id = newPet();
    const cardId = card(id, {
      isLost: true,
      lostSince: '2026-05-01T00:00:00.000Z',
      lostMessage: 'Call me',
    });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    fireEvent.change(dateField(), { target: { value: '2026-05-30' } });
    confirm();
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    const write = mem.writes[0];
    expect(write?.call).toBe('writeMany');
    if (write?.call !== 'writeMany') return;
    expect(write.ops).toHaveLength(2);
    expect(write.ops[0]).toMatchObject({
      op: 'update',
      type: 'pet',
      id,
      fields: { archivedReason: 'deceased', passedOn: '2026-05-30' },
    });
    expect(write.ops[0]).toMatchObject({ fields: { archivedAt: expect.any(String) } });
    expect(write.ops[1]).toEqual({
      op: 'update',
      type: 'emergencyCard',
      id: cardId,
      fields: { isLost: false, lostSince: null, lostMessage: null },
    });
  });

  it('writes only the pet when the card is not lost', async () => {
    const id = newPet();
    card(id);
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    confirm();
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    const write = mem.writes[0];
    if (write?.call !== 'writeMany') throw new Error('expected writeMany');
    expect(write.ops).toHaveLength(1);
    expect(write.ops[0]).toMatchObject({ fields: { passedOn: TODAY } });
  });

  it('revokes the link only when it is checked, then refreshes the link and the activity', async () => {
    const id = newPet();
    const cardId = card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    await mountOverview(id);
    const spy = vi.spyOn(client, 'invalidateQueries');
    await openDialog();
    choose('deceased');
    await within(dialog()).findByLabelText('Also turn off the tag link. Its messages are deleted.');
    confirm();
    await waitFor(() => expect(api.revokeLink).toHaveBeenCalledWith(cardId));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['emergency-link', cardId] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['emergency-activity', cardId] });
    expect(useToastStore.getState().message).toBeNull();
  });

  it('does not revoke when the box is unchecked', async () => {
    const id = newPet();
    card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    fireEvent.click(
      await within(dialog()).findByLabelText(
        'Also turn off the tag link. Its messages are deleted.',
      ),
    );
    confirm();
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(api.revokeLink).not.toHaveBeenCalled();
  });

  it('does not revoke for another reason, and clears passedOn', async () => {
    const id = newPet();
    card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    await mountOverview(id);
    await openDialog();
    choose('rehomed');
    confirm();
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(api.revokeLink).not.toHaveBeenCalled();
    expect(mem.writes[0]).toMatchObject({
      call: 'update',
      type: 'pet',
      fields: { archivedReason: 'rehomed', passedOn: null },
    });
  });

  it('a failed revoke leaves the archive done and shows the toast', async () => {
    const id = newPet();
    card(id);
    api.getLink.mockResolvedValue({ url: 'https://x.test/e/t', createdAt: '2026-05-01' });
    api.revokeLink.mockRejectedValue(new Error('network'));
    await mountOverview(id);
    await openDialog();
    choose('deceased');
    await within(dialog()).findByLabelText('Also turn off the tag link. Its messages are deleted.');
    confirm();
    await waitFor(() =>
      expect(useToastStore.getState().message).toBe(
        "The tag link is still on. You can turn it off from Momo's emergency card.",
      ),
    );
    expect(mem.writes).toHaveLength(1);
  });
});

describe('after confirming', () => {
  it('a failed archive write shows the save-failed toast', async () => {
    const id = newPet();
    await mountOverview(id);
    vi.spyOn(services.pets, 'archive').mockRejectedValue(new Error('store'));
    await openDialog();
    confirm();
    await waitFor(() => expect(useToastStore.getState().message).toBe("Couldn't save. Try again."));
  });

  it('focus lands on the archived banner', async () => {
    const id = newPet();
    await mountOverview(id);
    await openDialog();
    confirm();
    const banner = await screen.findByText('This pet is archived.', { exact: false });
    await waitFor(() => expect(document.activeElement).toBe(banner.closest('[role="status"]')));
  });
});

describe('restore and the banners', () => {
  it('restore clears archivedAt, archivedReason and passedOn', async () => {
    const id = newPet({
      archivedAt: '2026-06-01T00:00:00.000Z',
      archivedReason: 'deceased',
      passedOn: '2026-05-30',
    });
    await mountOverview(id);
    fireEvent.click(screen.getByRole('button', { name: 'Restore pet' }));
    await waitFor(() => expect(mem.writes).toHaveLength(1));
    expect(mem.writes[0]).toEqual({
      call: 'update',
      type: 'pet',
      id,
      fields: { archivedAt: null, archivedReason: null, passedOn: null },
    });
  });

  it('the banner of a pet that passed away names the date, or none for an older archive', async () => {
    const id = newPet({
      archivedAt: '2026-06-01T00:00:00.000Z',
      archivedReason: 'deceased',
      passedOn: '2026-05-30',
    });
    await mountOverview(id);
    const date = formatDate('2026-05-30', DEFAULT_PREFERENCES);
    expect(
      await screen.findByText(`Momo passed away on ${date}. Every record is kept.`, {
        exact: false,
      }),
    ).toBeTruthy();
    cleanup();
    const old = newPet({
      name: 'Rex',
      archivedAt: '2026-06-01T00:00:00.000Z',
      archivedReason: 'deceased',
    });
    await mountOverview(old);
    expect(
      await screen.findByText('Rex passed away. Every record is kept.', { exact: false }),
    ).toBeTruthy();
  });

  it('a pet archived for another reason keeps the usual banner, whatever passedOn says', async () => {
    const id = newPet({
      archivedAt: '2026-06-01T00:00:00.000Z',
      archivedReason: 'rehomed',
      passedOn: '2026-05-30',
    });
    await mountOverview(id);
    expect(
      await screen.findByText('This pet is archived. Its history is kept.', { exact: false }),
    ).toBeTruthy();
    expect(screen.queryByText(/passed away/)).toBeNull();
  });

  it('every archived banner links to the emergency card when the pet has one', async () => {
    const id = newPet({ archivedAt: '2026-06-01T00:00:00.000Z', archivedReason: 'rehomed' });
    card(id);
    await mountOverview(id);
    const link = await screen.findByRole('link', { name: 'Emergency card' });
    expect(link.getAttribute('href')).toBe(`/emergency?pet=${id}`);
    expect(link.classList.contains('linkbtn')).toBe(true);
  });

  it('has no Emergency card link when the pet has no card', async () => {
    const id = newPet({ archivedAt: '2026-06-01T00:00:00.000Z', archivedReason: 'deceased' });
    await mountOverview(id);
    await screen.findByText(/passed away/);
    expect(screen.queryByRole('link', { name: 'Emergency card' })).toBeNull();
  });
});

async function mountEmergency(search: string) {
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <EmergencyHost />
        </ServicesProvider>
      </QueryClientProvider>
    ),
  });
  const emergency = createRoute({
    getParentRoute: () => root,
    path: '/emergency',
    validateSearch: (s: Record<string, unknown>) => ({ pet: s.pet as string | undefined }),
  });
  const router = createRouter({
    routeTree: root.addChildren([emergency]),
    history: createMemoryHistory({ initialEntries: [`/emergency${search}`] }),
  });
  render(<RouterProvider router={router} />);
}

function EmergencyHost(): ReactNode {
  const search = new URLSearchParams(window.location.search);
  return <EmergencyPage petId={search.get('pet') ?? undefined} />;
}

describe('the emergency card of an archived pet (S-33 by ?pet=)', () => {
  it('shows the archived pet that ?pet= names, while the chips list active pets only', async () => {
    const gone = newPet({
      name: 'Momo',
      archivedAt: '2026-06-01T00:00:00.000Z',
      archivedReason: 'deceased',
    });
    newPet({ name: 'Rex' });
    newPet({ name: 'Luna' });
    window.history.replaceState({}, '', `/emergency?pet=${gone}`);
    await mountEmergency(`?pet=${gone}`);
    expect((await screen.findByTestId('panel')).textContent).toBe('Momo');
    const chips = screen.getByRole('group', { name: 'Pet' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(expect.arrayContaining(['Luna', 'Rex']));
    expect(within(chips).queryByText('Momo')).toBeNull();
  });

  it('with no ?pet= shows the first active pet', async () => {
    newPet({ name: 'Momo', archivedAt: '2026-06-01T00:00:00.000Z', archivedReason: 'deceased' });
    newPet({ name: 'Rex' });
    window.history.replaceState({}, '', '/emergency');
    await mountEmergency('');
    expect((await screen.findByTestId('panel')).textContent).toBe('Rex');
  });
});

describe('HealthPane wiring', () => {
  it('an archived pet record gives its panels no dose slots and no pills', async () => {
    const id = newPet({ archivedAt: '2026-06-01T00:00:00.000Z', archivedReason: 'deceased' });
    mem.seed('medication', HOUSEHOLD, {
      petId: id,
      name: 'Pill',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2020-01-01', times: ['00:00', '12:00'] },
    });
    mem.seed('vaccination', HOUSEHOLD, {
      petId: id,
      vaccineName: 'Rabies',
      givenOn: '2019-01-01',
      nextDueOn: '2020-01-01',
    });
    const record = await services.pets.get(id);
    if (!record) throw new Error('no pet');
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <HealthPane pet={record} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await screen.findAllByText('Pill');
    await screen.findAllByText('Rabies');
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('list', { name: 'Doses of Pill' })).toBeNull();
    expect(screen.queryByText('Overdue')).toBeNull();
  });
});

describe('no due items for an archived pet', () => {
  const seedMed = (archived: boolean) => {
    const id = newPet(
      archived ? { archivedAt: '2026-06-01T00:00:00.000Z', archivedReason: 'deceased' } : {},
    );
    mem.seed('medication', HOUSEHOLD, {
      petId: id,
      name: 'Pill',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2020-01-01', times: ['00:00', '12:00'] },
    });
    mem.seed('vaccination', HOUSEHOLD, {
      petId: id,
      vaccineName: 'Rabies',
      givenOn: '2019-01-01',
      nextDueOn: '2020-01-01',
    });
    return id;
  };
  const panels = (id: string, archived: boolean) =>
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <MedicationsPanel petId={id} archived={archived} />
          <VaccinationsPanel petId={id} species="dog" archived={archived} />
        </ServicesProvider>
      </QueryClientProvider>,
    );

  it('an active pet has dose slots and an Overdue pill', async () => {
    const id = seedMed(false);
    panels(id, false);
    expect(await screen.findByRole('list', { name: 'Doses of Pill' })).toBeTruthy();
    expect(screen.getByText('Overdue')).toBeTruthy();
  });

  it('an archived pet has neither, but its rows stay', async () => {
    const id = seedMed(true);
    panels(id, true);
    await screen.findByText('Pill');
    await screen.findByText('Rabies');
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('list', { name: 'Doses of Pill' })).toBeNull();
    expect(screen.queryByText('Overdue')).toBeNull();
    expect(screen.queryByText('Due soon')).toBeNull();
  });
});

// P1-5.1: S-33 for a pet that passed away (SPEC-petcare-003 5.9.5). The file mocks the panel above,
// so these tests render the real one.
describe('the emergency card of a pet that passed away (P1-5.1)', { timeout: 20_000 }, () => {
  const PASSED = {
    archivedAt: '2026-06-01T00:00:00.000Z',
    archivedReason: 'deceased',
    passedOn: '2026-05-30',
  };
  const LINKS = {
    none: null,
    url: { url: 'https://app.test/e/tag', createdAt: '2026-05-01T00:00:00.000Z' },
    hidden: { url: null, createdAt: '2026-05-01T00:00:00.000Z' },
  } as const;
  const button = (name: string | RegExp) => screen.queryByRole('button', { name });

  async function mountPanel(
    id: string,
    link: (typeof LINKS)[keyof typeof LINKS],
    wide: boolean,
  ): Promise<void> {
    vi.stubGlobal('matchMedia', () => ({
      matches: wide,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    api.getLink.mockResolvedValue(link);
    (services as unknown as Record<string, unknown>).measurements = { list: async () => [] };
    const actual = await vi.importActual<typeof import('../../emergency/EmergencyPanel')>(
      '../../emergency/EmergencyPanel',
    );
    const record = await services.pets.get(id);
    if (!record) throw new Error('no pet');
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <actual.EmergencyPanel pet={record} snapshot={{ newSince: null, news: null }} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole('heading', { name: 'Momo' }, { timeout: 5000 });
    if (link) await screen.findByText(/Active since/, {}, { timeout: 5000 });
    else await screen.findByText(/no tag link|Create a link/, {}, { timeout: 5000 });
  }

  for (const wide of [false, true]) {
    describe(wide ? 'wide' : 'phone', () => {
      it('none: no way to mark lost or make a link, and the placeholder says so', async () => {
        const id = newPet(PASSED);
        card(id);
        await mountPanel(id, LINKS.none, wide);
        expect(button('Mark Momo as lost')).toBeNull();
        expect(button('Create link')).toBeNull();
        expect(button('Make a new link')).toBeNull();
        expect(button('Turn off lost mode')).toBeNull();
        expect(button('Revoke link')).toBeNull();
        expect(screen.queryByText('Lost mode')).toBeNull();
        expect(screen.getByText('Momo has no tag link.')).toBeTruthy();
      });

      it('a URL: Copy, Print card and Revoke link stay; Make a new link is gone', async () => {
        const id = newPet(PASSED);
        card(id);
        await mountPanel(id, LINKS.url, wide);
        expect(await screen.findByTestId('emergency-link')).toBeTruthy();
        expect(button('Copy public link')).toBeTruthy();
        expect(button('Print card')).toBeTruthy();
        expect(button('Revoke link')).toBeTruthy();
        expect(button('Make a new link')).toBeNull();
        expect(button('Create link')).toBeNull();
        expect(button('Mark Momo as lost')).toBeNull();
        expect(screen.queryByText('Lost mode')).toBeNull();
      });

      it('url null: the hidden-link text, Revoke link stays, no new link', async () => {
        const id = newPet(PASSED);
        card(id);
        await mountPanel(id, LINKS.hidden, wide);
        expect(
          screen.getByText(
            "This link still works, but its code can't be shown again. Revoke it if the tag is no longer needed.",
          ),
        ).toBeTruthy();
        expect(button('Revoke link')).toBeTruthy();
        expect(button('Make a new link')).toBeNull();
        expect(button('Create link')).toBeNull();
        expect(button('Mark Momo as lost')).toBeNull();
      });

      it('still lost: Turn off lost mode stays, and it shows the toast with no dialog and focuses the heading', async () => {
        const id = newPet(PASSED);
        card(id, { isLost: true, lostSince: '2026-05-01T00:00:00.000Z' });
        await mountPanel(id, LINKS.url, wide);
        await screen.findByTestId('emergency-link');
        expect(button('Mark Momo as lost')).toBeNull();
        expect(button('Make a new link')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Turn off lost mode' }));
        await waitFor(() =>
          expect(useToastStore.getState().message).toBe('Lost mode is off for Momo'),
        );
        expect(screen.queryByRole('dialog', { name: 'Momo is home!' })).toBeNull();
        await waitFor(() =>
          expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Momo' })),
        );
      });

      it('a pet archived for another reason keeps every control', async () => {
        const id = newPet({
          archivedAt: '2026-06-01T00:00:00.000Z',
          archivedReason: 'rehomed',
        });
        card(id);
        await mountPanel(id, LINKS.url, wide);
        expect(button('Mark Momo as lost')).toBeTruthy();
        expect(button('Make a new link')).toBeTruthy();
        expect(button('Revoke link')).toBeTruthy();
      });
    });
  }

  it('restoring the pet brings the controls back; with no link, Create link', async () => {
    const id = newPet(PASSED);
    card(id);
    await mountPanel(id, LINKS.none, true);
    expect(button('Create link')).toBeNull();
    cleanup();
    await mem.store.update('pet', id, { archivedAt: null, archivedReason: null, passedOn: null });
    await mountPanel(id, LINKS.none, true);
    expect(button('Create link')).toBeTruthy();
    expect(button('Mark Momo as lost')).toBeTruthy();
  });
});
