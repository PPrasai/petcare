// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { EmergencyError } from '../../../application/ports/emergency-api';
import type { EmergencySummary } from '../../../application/ports/emergency-api';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { FinderPreview } from '../../emergency/FinderPreview';
import { PetRow } from '../../home/PetRow';
import { LostPill, NewsLine, PassedLabel, StripNews } from '../PetFlags';
import { PetAvatar } from '../PetAvatar';
import { useEmergencySummaryPoll, usePetFlags } from '../pet-flags';
import { ServicesProvider } from '../services-context';

// QA-52 (b), SPEC-petcare-003 5.7.1 (lost part).
afterEach(cleanup);

const pet = (id: string): StoredRecord =>
  ({ id, data: { name: `Pet ${id}`, species: 'dog' } }) as unknown as StoredRecord;

const lostPetIds = vi.fn<(householdId: string) => Promise<string[]>>();
const petList = vi.fn<(householdId: string) => Promise<StoredRecord[]>>();
const summary = vi.fn<(householdId: string) => Promise<EmergencySummary>>();
const entry = (petId: string, newScans: number, newMessages: number, newLocations: number) => ({
  cardId: `c-${petId}`,
  petId,
  seenAt: null,
  newScans,
  newMessages,
  newLocations,
});

beforeEach(() => {
  lostPetIds.mockReset();
  lostPetIds.mockResolvedValue(['p1']);
  summary.mockReset();
  petList.mockReset();
  petList.mockResolvedValue([]);
  summary.mockResolvedValue({ cards: [] });
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
});

let client: QueryClient;

async function mount(ui: ReactNode, defaults: Record<string, unknown> = {}) {
  const root = createRootRoute({ component: () => <>{ui}</> });
  const emergency = createRoute({ getParentRoute: () => root, path: '/emergency' });
  const profile = createRoute({ getParentRoute: () => root, path: '/pets/$petId' });
  const router = createRouter({
    routeTree: root.addChildren([emergency, profile]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, ...defaults } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={
          {
            emergency: { lostPetIds, summary },
            pets: { list: petList },
            files: { open: async () => null },
          } as unknown as Services
        }
      >
        <RouterProvider router={router} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  await screen.findAllByTestId('probe');
}

function Probe({ id }: { id: string }) {
  const flags = usePetFlags(id);
  return (
    <p
      data-testid="probe"
      data-lost={String(flags.lost)}
      data-news={flags.news ? JSON.stringify(flags.news) : 'null'}
      data-passed={String(flags.passed)}
    >
      {id}
    </p>
  );
}

/** The p1 probe has read the cards, so the shared query has its answer. */
const settled = () =>
  vi.waitFor(() =>
    expect(screen.getAllByTestId('probe').some((p) => p.dataset.lost === 'true')).toBe(true),
  );

describe('usePetFlags', () => {
  it('is lost from the synced cards on this device, and not for another pet', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
      </>,
    );
    await vi.waitFor(() => {
      const [first, second] = screen.getAllByTestId('probe');
      expect(first?.getAttribute('data-lost')).toBe('true');
      expect(second?.getAttribute('data-lost')).toBe('false');
    });
    expect(screen.getAllByTestId('probe')[0]?.getAttribute('data-news')).toBe('null');
  });

  it('reads the cards once for every caller', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
        <Probe id="p3" />
      </>,
    );
    await vi.waitFor(() => expect(lostPetIds).toHaveBeenCalled());
    expect(lostPetIds).toHaveBeenCalledTimes(1);
    expect(lostPetIds).toHaveBeenCalledWith('h1');
  });

  it('is not lost while the cards are loading or unreadable', async () => {
    lostPetIds.mockRejectedValue(new Error('no store'));
    await mount(<Probe id="p1" />);
    // Loading: not lost yet. Then wait for the read to be made and its rejection to settle.
    expect(screen.getByTestId('probe').getAttribute('data-lost')).toBe('false');
    await vi.waitFor(() => expect(lostPetIds).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(client.getQueryState(['emergencyCard', 'h1', 'lost'])?.status).toBe('error'),
    );
    expect(screen.getByTestId('probe').getAttribute('data-lost')).toBe('false');
  });

  it('refreshes when the emergency cards are invalidated (marked lost, or found again)', async () => {
    await mount(<Probe id="p1" />);
    await settled();
    lostPetIds.mockResolvedValue([]);
    await client.invalidateQueries({ queryKey: ['emergencyCard'] });
    await vi.waitFor(() =>
      expect(screen.getByTestId('probe').getAttribute('data-lost')).toBe('false'),
    );
    lostPetIds.mockResolvedValue(['p1']);
    await client.invalidateQueries({ queryKey: ['emergencyCard'] });
    await settled();
  });
});

describe('LostPill', () => {
  it('shows nothing for a pet that is not lost', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <LostPill petId="p2" />
      </>,
    );
    await settled();
    expect(document.querySelector('.pill.lost')).toBeNull();
  });

  it('is a plain span.pill.lost with the text Lost', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <LostPill petId="p1" />
      </>,
    );
    const pill = await vi.waitFor(() => {
      const found = document.querySelector('span.pill.lost');
      if (!found) throw new Error('no pill yet');
      return found;
    });
    expect(pill.textContent).toBe('Lost');
    expect(pill.getAttribute('aria-hidden')).toBeNull();
  });

  it('as a link goes to the emergency card of the pet, named for what it does', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <LostPill petId="p1" mode="link" />
      </>,
    );
    const link = await screen.findByRole('link', { name: 'Lost: open the emergency card' });
    expect(link.classList.contains('pill')).toBe(true);
    expect(link.classList.contains('lost')).toBe(true);
    expect(link.getAttribute('href')).toBe('/emergency?pet=p1');
  });

  it('can be hidden from readers where the avatar in the same link already says Lost', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <LostPill petId="p1" mode="hidden" />
      </>,
    );
    const pill = await vi.waitFor(() => {
      const found = document.querySelector('span.pill.lost');
      if (!found) throw new Error('no pill yet');
      return found;
    });
    expect(pill.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('pill placement', () => {
  it('on a Home row the link pill follows a.rowmain as its sibling and nothing nests a link', async () => {
    const record = pet('p1');
    await mount(
      <>
        <Probe id="p1" />
        <ul>
          <PetRow
            ranked={
              {
                pet: { id: 'p1', record },
                top: null,
                more: 0,
                status: 'clear',
                label: 'allCaughtUp',
              } as never
            }
            selected={false}
            now={new Date('2026-12-05T10:00:00Z')}
            tz="UTC"
            checked={false}
            onCheck={() => undefined}
          />
        </ul>
      </>,
    );
    const pill = await vi.waitFor(() => {
      const found = document.querySelector('a.pill.lost');
      if (!found) throw new Error('no pill yet');
      return found;
    });
    const main = document.querySelector('a.rowmain');
    expect(pill.previousElementSibling).toBe(main);
    expect(pill.parentElement?.classList.contains('prow')).toBe(true);
    expect(document.querySelector('a a')).toBeNull();
  });
});

describe('link pill hit area', () => {
  it('reaches 44 px (32 px for a fine pointer on desktop) through ::after, so the pill looks the same', () => {
    const css = readFileSync(resolve(process.cwd(), 'apps/web/src/ui/pebble.css'), 'utf8');
    // 12 px text + 2 x 3 px padding is about 24 px; 24 + 2 x 11 = 46 px, and 24 + 2 x 5 = 34 px.
    expect(css).toMatch(/a\.pill\.lost::after\s*\{[^}]*inset:\s*-11px/);
    expect(css).toMatch(/pointer: fine[\s\S]*a\.pill\.lost::after\s*\{[^}]*inset:\s*-5px/);
  });
});

describe('PetAvatar flags', () => {
  it('draws the lost ring and the hidden text for a lost pet', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <PetAvatar pet={pet('p1')} size={56} />
      </>,
    );
    await vi.waitFor(() => expect(document.querySelector('.avwrap.lost')).not.toBeNull());
    expect(document.querySelector('.avtag')?.textContent).toBe('LOST');
  });

  it('draws nothing with flags={false}', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <PetAvatar pet={pet('p1')} size={56} flags={false} />
      </>,
    );
    await settled();
    expect(document.querySelector('.avwrap.lost')).toBeNull();
  });

  it('the finder preview renders no flag, because the public page has its own banner', async () => {
    await mount(
      <>
        <Probe id="p1" />
        <FinderPreview pet={pet('p1')} card={{ isLost: true, visibleFields: ['name'] }} />
      </>,
    );
    await settled();
    expect(document.querySelector('.avwrap.lost')).toBeNull();
    expect(document.querySelector('.avtag')).toBeNull();
  });
});

// QA-52 (b), SPEC-petcare-003 5.7.1 (news part).
describe('usePetFlags news', () => {
  const news = () => screen.getAllByTestId('probe').map((p) => p.dataset.news);

  it('comes from the summary of the household, per pet', async () => {
    summary.mockResolvedValue({ cards: [entry('p1', 2, 1, 1), entry('p2', 0, 0, 0)] });
    await mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
        <Probe id="p3" />
      </>,
    );
    await vi.waitFor(() => expect(news()[0]).toBe('{"scans":2,"messages":1,"locations":1}'));
    expect(news()).toEqual(['{"scans":2,"messages":1,"locations":1}', 'null', 'null']);
    expect(summary).toHaveBeenCalledTimes(1);
    expect(summary).toHaveBeenCalledWith('h1');
  });

  it('is null while loading, after an error, and for a 404 (no dot)', async () => {
    summary.mockRejectedValue(new EmergencyError('offline'));
    await mount(<Probe id="p1" />);
    expect(news()).toEqual(['null']);
    await vi.waitFor(() =>
      expect(client.getQueryState(['emergency-summary', 'h1'])?.status).toBe('error'),
    );
    expect(news()).toEqual(['null']);
    cleanup();
    summary.mockRejectedValue(new EmergencyError('notFound'));
    await mount(<Probe id="p1" />);
    await vi.waitFor(() =>
      expect(client.getQueryState(['emergency-summary', 'h1'])?.status).toBe('success'),
    );
    expect(news()).toEqual(['null']);
  });

  it('keeps the last data when a refetch fails (no flicker offline)', async () => {
    summary.mockResolvedValue({ cards: [entry('p1', 1, 0, 0)] });
    await mount(<Probe id="p1" />);
    await vi.waitFor(() => expect(news()).toEqual(['{"scans":1,"messages":0,"locations":0}']));
    summary.mockRejectedValue(new EmergencyError('offline'));
    await client.invalidateQueries({ queryKey: ['emergency-summary'] });
    expect(news()).toEqual(['{"scans":1,"messages":0,"locations":0}']);
  });

  it('is not read in demo mode', async () => {
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'u1', name: 'Alex', email: 'a@example.test' },
        [{ id: 'h1', name: 'Home', role: 'owner' }],
        DEFAULT_PREFERENCES,
        true,
      );
    useSessionStore.getState().setActiveHousehold('h1');
    await mount(<Probe id="p1" />);
    await vi.waitFor(() => expect(lostPetIds).toHaveBeenCalled());
    expect(summary).not.toHaveBeenCalled();
    expect(news()).toEqual(['null']);
  });

  it('is configured to refetch on focus, stale after 30 s, with no retry and no timer of its own', async () => {
    summary.mockResolvedValue({ cards: [] });
    await mount(<Probe id="p1" />);
    await vi.waitFor(() => expect(summary).toHaveBeenCalled());
    const options = client.getQueryCache().find({ queryKey: ['emergency-summary', 'h1'] })
      ?.observers[0]?.options;
    expect(options?.refetchOnWindowFocus).toBe(true);
    expect(options?.refetchInterval).toBe(false);
    expect(options?.staleTime).toBe(30_000);
    expect(options?.retry).toBe(false);
  });

  it('one poll observer reads every 60 s, however many pets are drawn', async () => {
    summary.mockResolvedValue({ cards: [] });
    function Poll() {
      useEmergencySummaryPoll();
      return null;
    }
    await mount(
      <>
        <Poll />
        <Probe id="p1" />
        <Probe id="p2" />
        <Probe id="p3" />
      </>,
    );
    await vi.waitFor(() => expect(summary).toHaveBeenCalled());
    const intervals = client
      .getQueryCache()
      .find({ queryKey: ['emergency-summary', 'h1'] })
      ?.observers.map((o) => o.options.refetchInterval);
    expect(intervals?.filter((i) => i === 60_000)).toHaveLength(1);
    expect(intervals?.filter((i) => i === false)).toHaveLength(3);
    expect(summary).toHaveBeenCalledTimes(1);
  });
});

describe('NewsLine', () => {
  const line = async (cards: EmergencySummary['cards'], mode?: 'link') => {
    summary.mockResolvedValue({ cards });
    await mount(
      <>
        <Probe id="p9" />
        <NewsLine petId="p1" {...(mode ? { mode } : {})} />
      </>,
    );
    await vi.waitFor(() => expect(summary).toHaveBeenCalled());
  };

  it('joins the non-zero parts: singular forms', async () => {
    await line([entry('p1', 1, 1, 1)]);
    const el = await vi.waitFor(() => {
      const found = document.querySelector('span.news');
      if (!found) throw new Error('no line yet');
      return found;
    });
    expect(el.textContent).toBe('Tag opened · 1 new message · Location shared');
  });

  it('uses the plural forms and leaves out zero parts', async () => {
    await line([entry('p1', 3, 2, 0)]);
    await screen.findByText('Tag opened 3 times · 2 new messages');
    cleanup();
    await line([entry('p1', 0, 4, 2)]);
    await screen.findByText('4 new messages · Location shared');
  });

  it('is a link to the emergency card in the profile header', async () => {
    await line([entry('p1', 1, 0, 0)], 'link');
    const link = await screen.findByRole('link', { name: 'Tag opened' });
    expect(link.classList.contains('news')).toBe(true);
    expect(link.getAttribute('href')).toBe('/emergency?pet=p1');
  });

  it('shows nothing when nothing is new', async () => {
    await line([entry('p1', 0, 0, 0)]);
    // The result has been stored and rendered before the absence means anything.
    await vi.waitFor(() =>
      expect(client.getQueryState(['emergency-summary', 'h1'])?.status).toBe('success'),
    );
    await act(async () => undefined);
    expect(document.querySelector('.news')).toBeNull();
  });
});

describe('PetAvatar news', () => {
  it('draws the dot and its hidden text when something is new, and not with flags={false}', async () => {
    summary.mockResolvedValue({ cards: [entry('p1', 1, 0, 0)] });
    await mount(
      <>
        <Probe id="p9" />
        <PetAvatar pet={pet('p1')} size={56} />
        <PetAvatar pet={pet('p1')} size={56} flags={false} />
      </>,
    );
    await vi.waitFor(() => expect(document.querySelectorAll('.ndot')).toHaveLength(1));
    expect(screen.getByText('New tag activity')).toBeTruthy();
  });
});

// QA-57 (b), SPEC-petcare-003 5.8.4: a pet that passed away.
const passedPet = (id: string, reason = 'deceased'): StoredRecord =>
  ({
    id,
    data: {
      name: `Pet ${id}`,
      species: 'dog',
      archivedAt: '2026-06-01T00:00:00Z',
      archivedReason: reason,
    },
  }) as unknown as StoredRecord;

describe('usePetFlags passed', () => {
  it('is passed for a pet archived as deceased, and wins over lost and news', async () => {
    petList.mockResolvedValue([passedPet('p1'), passedPet('p2', 'rehomed')]);
    summary.mockResolvedValue({ cards: [entry('p1', 2, 1, 1), entry('p2', 1, 0, 0)] });
    lostPetIds.mockResolvedValue(['p1', 'p2']);
    await mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
      </>,
    );
    await vi.waitFor(() => {
      const [first, second] = screen.getAllByTestId('probe');
      expect(first?.dataset.passed).toBe('true');
      expect(second?.dataset.passed).toBe('false');
      // The rehomed pet keeps its lost flag and news; the one that passed away has neither.
      expect(second?.dataset.lost).toBe('true');
      expect(second?.dataset.news).not.toBe('null');
    });
    const first = screen.getAllByTestId('probe')[0];
    expect(first?.dataset.lost).toBe('false');
    expect(first?.dataset.news).toBe('null');
  });

  it('PassedAvatar: the care dot and the lost ring are not drawn', async () => {
    petList.mockResolvedValue([passedPet('p1')]);
    lostPetIds.mockResolvedValue(['p1']);
    await mount(
      <>
        <Probe id="p1" />
        <PetAvatar pet={passedPet('p1')} size={44} dot="overdue" />
      </>,
    );
    await vi.waitFor(() => expect(document.querySelector('.avwrap.passed')).not.toBeNull());
    expect(document.querySelector('.avwrap.lost')).toBeNull();
    expect(document.querySelector('.sdot')).toBeNull();
    expect(document.querySelector('.ndot')).toBeNull();
    expect(document.querySelector('.halo')).not.toBeNull();
  });
});

describe('PassedLabel', () => {
  it('shows "Passed away" for a pet that passed away and nothing for another', async () => {
    petList.mockResolvedValue([passedPet('p1'), pet('p2')]);
    await mount(
      <>
        <Probe id="p1" />
        <PassedLabel petId="p1" />
        <PassedLabel petId="p2" />
      </>,
    );
    await vi.waitFor(() => expect(document.querySelector('.passed-label')).not.toBeNull());
    expect(document.querySelectorAll('.passed-label')).toHaveLength(1);
    expect(document.querySelector('.passed-label')?.textContent).toBe('Passed away');
    expect(document.querySelector('.passed-label')?.getAttribute('aria-hidden')).toBeNull();
  });

  it('is aria-hidden where the avatar in the same link already says it', async () => {
    petList.mockResolvedValue([passedPet('p1')]);
    await mount(
      <>
        <Probe id="p1" />
        <PassedLabel petId="p1" hidden />
      </>,
    );
    await vi.waitFor(() =>
      expect(document.querySelector('.passed-label')?.getAttribute('aria-hidden')).toBe('true'),
    );
  });
});

// SPEC-petcare-003 5.9.2, P1-2.3: the profile's strip lists the news of the other pets.
describe('StripNews', () => {
  const others = [
    { id: 'p1', name: 'Momo' },
    { id: 'p2', name: 'Bean' },
    { id: 'p3', name: 'Zuzu' },
  ];
  const strip = async (cards: EmergencySummary['cards'], wide = false) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: wide && query.includes('860'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    summary.mockResolvedValue({ cards });
    await mount(
      <>
        <Probe id="p9" />
        <StripNews petId="p2" pets={others} />
      </>,
    );
    await vi.waitFor(() => expect(summary).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(client.getQueryState(['emergency-summary', 'h1'])?.status).toBe('success'),
    );
    await act(async () => undefined);
  };
  afterEach(() => vi.unstubAllGlobals());

  it('links each other pet with news to its S-33 and leaves out the current pet', async () => {
    await strip([entry('p1', 0, 1, 0), entry('p2', 1, 0, 0), entry('p3', 2, 0, 1)]);
    const first = await screen.findByRole('link', { name: 'Momo: 1 new message' });
    expect(first.classList.contains('news')).toBe(true);
    expect(first.getAttribute('href')).toBe('/emergency?pet=p1');
    const second = screen.getByRole('link', { name: 'Zuzu: Tag opened 2 times · Location shared' });
    expect(second.getAttribute('href')).toBe('/emergency?pet=p3');
    expect(screen.queryByRole('link', { name: /^Bean/ })).toBeNull();
    expect(first.parentElement?.className).toBe('stack');
  });

  it('renders nothing when no other pet has news', async () => {
    await strip([entry('p1', 0, 0, 0), entry('p2', 3, 0, 0)]);
    expect(document.querySelector('.stack')).toBeNull();
    expect(document.querySelector('a.news')).toBeNull();
  });

  it('renders nothing from 860 px, where the sidebar shows the dots', async () => {
    await strip([entry('p1', 0, 1, 0)], true);
    expect(document.querySelector('.stack')).toBeNull();
  });
});
