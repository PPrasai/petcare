// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { petToForm } from '../../../application/pet-form';
import type {
  EmergencyActivity as Activity,
  EmergencySummary,
} from '../../../application/ports/emergency-api';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { EmergencyPage } from '../EmergencyPage';

// QA-52 (b), SPEC-petcare-003 5.9.2 (P1-2.1, P1-2.2): which pet S-33 opens, and the news snapshot.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const T1 = '2026-12-05T10:00:00.000Z';
const pet = (id: string, name: string): StoredRecord =>
  ({
    id,
    type: 'pet',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    deletedAt: null,
    data: { name, species: 'dog' },
  }) as unknown as StoredRecord;
const card = (petId: string): StoredRecord =>
  ({
    id: `c-${petId}`,
    type: 'emergencyCard',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    data: { petId, isLost: false, visibleFields: ['name'] },
  }) as unknown as StoredRecord;
const news = (petId: string, messages = 1, seenAt: string | null = null) => ({
  cardId: `c-${petId}`,
  petId,
  seenAt,
  newScans: 0,
  newMessages: messages,
  newLocations: 0,
});
const NONE: EmergencySummary = { cards: [] };

const pets = [pet('p1', 'Abe'), pet('p2', 'Zed')];
const summary = vi.fn<(householdId: string) => Promise<EmergencySummary>>();
const lostPetIds = vi.fn<(householdId: string) => Promise<string[]>>();
const markSeen = vi.fn<(cardId: string, upTo: string) => Promise<void>>();
const activity: Activity = {
  scanCount: 0,
  scans: [],
  replies: [
    { id: 'r1', at: T1, message: 'Found him', contact: null, location: null, hidden: false },
  ],
  notes: [],
};

let client: QueryClient;
let navigate: ReturnType<typeof vi.fn>;
let href: () => string;

function mount({
  petId,
  demo = false,
  seed,
}: { petId?: string; demo?: boolean; seed?: EmergencySummary } = {}) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
      demo,
    );
  useSessionStore.getState().setActiveHousehold('h1');
  // The app's own stale time: without `refetchOnMount: 'always'` a seeded summary is never read.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  if (seed) client.setQueryData(['emergency-summary', 'h1'], seed);
  const root = createRootRoute({
    validateSearch: (search: Record<string, unknown>) =>
      typeof search.pet === 'string' ? { pet: search.pet } : {},
    component: function Page() {
      const chosen = root.useSearch().pet ?? petId;
      return <EmergencyPage {...(chosen ? { petId: chosen } : {})} />;
    },
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/emergency'] }),
  });
  navigate = vi.spyOn(router, 'navigate') as unknown as ReturnType<typeof vi.fn>;
  href = () => router.state.location.href;
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={
          {
            pets: { list: async () => pets, formValues: petToForm },
            emergency: {
              summary,
              lostPetIds,
              markSeen,
              get: async (_h: string, id: string) => card(id),
              getLink: async () => ({ url: 'https://x.test/t', createdAt: T1 }),
              listActivity: async () => activity,
            },
            measurements: { list: async () => [] },
            health: { list: async () => [] },
            files: { open: async () => null },
          } as unknown as Services
        }
      >
        <RouterProvider router={router} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

const shown = async () =>
  (await screen.findByRole('heading', { level: 2, name: /^(Abe|Zed)$/ })).textContent;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  summary.mockReset();
  summary.mockResolvedValue(NONE);
  lostPetIds.mockReset();
  lostPetIds.mockResolvedValue([]);
  markSeen.mockReset();
  markSeen.mockResolvedValue(undefined);
});

describe('default pet (P1-2.1)', () => {
  it('shows the second pet when only it has news', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount();
    expect(await shown()).toBe('Zed');
  });

  it('shows the second pet when only it is lost', async () => {
    lostPetIds.mockResolvedValue(['p2']);
    mount();
    expect(await shown()).toBe('Zed');
  });

  it('prefers news over lost, and the first pet when neither', async () => {
    lostPetIds.mockResolvedValue(['p1']);
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount();
    expect(await shown()).toBe('Zed');
    cleanup();
    summary.mockResolvedValue(NONE);
    lostPetIds.mockResolvedValue([]);
    mount();
    expect(await shown()).toBe('Abe');
  });

  it('lets ?pet= win', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount({ petId: 'p1' });
    expect(await shown()).toBe('Abe');
  });

  it('waits for the mount fetch: a cache with no news and a fetch that returns news', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount({ seed: NONE });
    expect(await shown()).toBe('Zed');
    expect(summary).toHaveBeenCalledTimes(1);
  });

  it('chooses from the cache at 3 s when the fetch never settles', async () => {
    vi.useFakeTimers();
    summary.mockReturnValue(new Promise(() => undefined));
    mount({ seed: { cards: [news('p2')] } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(screen.queryByRole('heading', { level: 2, name: /^(Abe|Zed)$/ })).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    // The panel's own reads settle after the pick; give them a few turns.
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
    // Fake timers: the polling `findBy` would never fire, so the heading is read directly.
    expect(screen.getByRole('heading', { level: 2, name: /^(Abe|Zed)$/ }).textContent).toBe('Zed');
  });

  it('keeps the pet when the summary later refetches with no news, and never navigates', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount();
    expect(await shown()).toBe('Zed');
    summary.mockResolvedValue(NONE);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['emergency-summary'] });
    });
    expect(await shown()).toBe('Zed');
    expect(navigate).not.toHaveBeenCalled();
    expect(href()).toBe('/emergency');
  });
});

describe('news snapshot (P1-2.2)', () => {
  const heroLine = () => document.querySelector('.emhero p.news');

  it('shows the hero line from the snapshot, and keeps it after the seen request and a refetch', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount();
    await shown();
    await waitFor(() => expect(heroLine()?.textContent).toBe('1 new message'));
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    summary.mockResolvedValue(NONE);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['emergency-summary'] });
    });
    expect(heroLine()?.textContent).toBe('1 new message');
  });

  it('does not mark seen before the snapshot, and does once it is taken', async () => {
    let settle: (value: EmergencySummary) => void = () => undefined;
    summary.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    mount({ petId: 'p2' });
    await screen.findByText('Found him');
    await act(async () => undefined);
    expect(markSeen).not.toHaveBeenCalled();
    await act(async () => settle({ cards: [news('p2')] }));
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    expect(heroLine()?.textContent).toBe('1 new message');
  });

  it('has no hero line and marks seen as today with no entry for the card', async () => {
    summary.mockResolvedValue({ cards: [news('p1')] });
    mount({ petId: 'p2' });
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    expect(heroLine()).toBeNull();
  });

  it('has no hero line and marks seen as today when the summary failed', async () => {
    summary.mockRejectedValue(new Error('offline'));
    mount({ petId: 'p2' });
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    expect(heroLine()).toBeNull();
  });

  it('uses no news when the mount read fails, even with news in the cache (IF-010)', async () => {
    summary.mockRejectedValue(new Error('offline'));
    mount({ petId: 'p2', seed: { cards: [news('p2')] } });
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    expect(heroLine()).toBeNull();
    expect(document.querySelector('.pill.new')).toBeNull();
  });

  it('has no hero line in demo mode, and picks the first pet without waiting', async () => {
    mount({ demo: true });
    expect(await shown()).toBe('Abe');
    await act(async () => undefined);
    expect(summary).not.toHaveBeenCalled();
    expect(markSeen).not.toHaveBeenCalled();
    expect(heroLine()).toBeNull();
  });

  it('retakes the snapshot when another pet is chosen, and again when switching back', async () => {
    summary.mockResolvedValue({ cards: [news('p2')] });
    mount();
    expect(await shown()).toBe('Zed');
    await waitFor(() => expect(heroLine()?.textContent).toBe('1 new message'));
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p2', T1));
    summary.mockResolvedValue(NONE);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['emergency-summary'] });
    });
    markSeen.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Abe' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Abe' })).toBeTruthy();
    expect(heroLine()).toBeNull();
    await waitFor(() => expect(markSeen).toHaveBeenCalledWith('c-p1', T1));
    fireEvent.click(screen.getByRole('button', { name: 'Zed' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Zed' })).toBeTruthy();
    expect(heroLine()).toBeNull();
  });
});
