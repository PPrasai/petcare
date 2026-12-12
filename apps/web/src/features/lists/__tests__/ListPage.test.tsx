// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRoute,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CareListService } from '../../../application/care-list';
import type { ListContext, ListMode } from '../../../application/care-list';
import type { RecordStore, StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { TodayService } from '../../../application/today-service';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { ListPage } from '../ListPage';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
let n = 0;
const rec = (
  type: StoredRecord['type'],
  data: Record<string, unknown>,
  over: Partial<StoredRecord> = {},
): StoredRecord => ({
  id: over.id ?? `r${n++}`,
  type,
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  updatedAt: '2026-01-01T00:00:00Z',
  deletedAt: null,
  pending: false,
  data,
  ...over,
});

const momo = rec('pet', { name: 'Momo', species: 'dog' }, { id: 'p1' });
const routine = rec(
  'careRoutine',
  { petId: 'p1', title: 'Evening walk', kind: 'walk' },
  { id: 'r1' },
);

/** An in-memory store whose reads and deletes the test can break. */
function fakeStore(rows: StoredRecord[]) {
  const control = { failList: false, failRemove: false };
  const store = {
    list: (type: StoredRecord['type'], householdId: string) =>
      control.failList
        ? Promise.reject(new Error('read failed'))
        : Promise.resolve(rows.filter((r) => r.type === type && r.householdId === householdId)),
    remove: () => (control.failRemove ? Promise.reject(new Error('no')) : Promise.resolve()),
  } as unknown as RecordStore;
  return { store, control };
}

type PageFn = CareListService['page'];

/** Each mount is a new history entry, as in the app: nothing remembered from an earlier page. */
const freshEntry = () => window.history.replaceState(null, '');

function mount(opts: {
  rows: StoredRecord[];
  url: string;
  store?: ReturnType<typeof fakeStore>;
  page?: (real: PageFn) => PageFn;
  /** What an earlier visit left in the history entry (Q-L). */
  lp?: {
    open: Record<string, boolean>;
    pages: Record<string, number>;
    scroll: Record<string, number>;
  };
}) {
  freshEntry();
  if (opts.lp) window.history.replaceState({ lp: opts.lp }, '');
  const fake = opts.store ?? fakeStore(opts.rows);
  const real = new CareListService(fake.store);
  const careList = {
    groups: (h: string, m: ListMode, c: ListContext) => real.groups(h, m, c),
    page: opts.page ? opts.page(real.page.bind(real)) : real.page.bind(real),
    undo: (e: { recordType: string; key: string }) => real.undo(e),
  };
  const services = {
    files: { open: async () => null },
    households: { members: async () => [] },
    pets: { list: async () => opts.rows.filter((r) => r.type === 'pet') },
    today: new TodayService(fake.store),
    careList,
  } as unknown as Services;
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: '/list',
    validateSearch: (s: Record<string, unknown>) => ({
      mode: s.mode === 'done' ? ('done' as const) : ('upcoming' as const),
      pet: typeof s.pet === 'string' && s.pet !== '' ? s.pet : undefined,
    }),
    component: ListPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([list]),
    history: createMemoryHistory({ initialEntries: [opts.url] }),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider value={services}>
        <RouterProvider router={router} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return { router, control: fake.control };
}

beforeEach(() => {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex Rivera', email: 'a@example.test' },
      [{ id: 'h1', name: 'Rivera home', role: 'owner' }],
      useSessionStore.getState().preferences,
    );
  useToastStore.getState().dismiss();
  // A phone: the wide query does not match.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 45 walks logged in 2025: one old group of 45 rows, open because it is the latest. */
const walks = Array.from({ length: 45 }, (_, i) =>
  rec('careLog', {
    petId: 'p1',
    kind: 'walk',
    occurredAt: new Date(Date.UTC(2025, 5, 1, 8, i)).toISOString(),
    durationMin: 10 + i,
  }),
);

describe('ListPage', () => {
  it('a failed read shows the load error and a failed Undo says so', async () => {
    const tick = rec('careCompletion', {
      routineId: 'r1',
      petId: 'p1',
      occurrenceAt: minutesAgo(10),
      completedAt: minutesAgo(2),
      skipped: false,
    });
    const store = fakeStore([momo, routine, tick]);
    store.control.failList = true;
    const { control } = mount({ rows: [momo, routine, tick], url: '/list?mode=done', store });
    expect(await screen.findByText('This could not be loaded.')).toBeTruthy();
    // Not the loading and not the empty state.
    expect(screen.queryByText('Nothing done yet. Ticked tasks and logs show up here.')).toBeNull();
    control.failList = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const today = await screen.findByRole('heading', { level: 3, name: 'Today' });
    expect(today).toBeTruthy();
    expect(screen.queryByText('This could not be loaded.')).toBeNull();

    // A failed Undo: the toast says so and the row stays.
    control.failRemove = true;
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Done: Evening walk (Momo)' }));
    await waitFor(() =>
      expect(useToastStore.getState().message).toBe("Couldn't undo that. Try again."),
    );
    expect(screen.getByText('Done: Evening walk')).toBeTruthy();
  });

  it('an unknown pet in the address shows all pets', async () => {
    const { router } = mount({ rows: [momo], url: '/list?mode=done&pet=not-a-pet' });
    expect(await screen.findByRole('heading', { level: 1, name: 'All pets' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All pets', pressed: true })).toBeTruthy();
    await waitFor(() =>
      expect((router.state.location.search as { pet?: string }).pet).toBeUndefined(),
    );
    expect(screen.queryByText('This could not be loaded.')).toBeNull();
  });

  it('Back puts the scroll position back once the rows are drawn, not before and not over by the browser', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    let release: (() => void) | undefined;
    const late =
      (real: PageFn): PageFn =>
      (...args) =>
        new Promise((resolve) => {
          release = () => resolve(real(...args));
        });
    mount({
      rows: [momo, ...walks],
      url: '/list?mode=done',
      page: late,
      lp: { open: {}, pages: {}, scroll: { window: 500 } },
    });
    // A scroll event the browser fires while the group has no rows must not replace the saved place.
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(scrollTo).not.toHaveBeenCalledWith(0, 500);
    // The group asks for its rows once it is drawn: release only after that read has begun.
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => release?.());
    await screen.findByText('Showing 20 of 45');
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 500));
    vi.unstubAllGlobals();
  });

  it('DEF-026: Back waits for a saved group whose rows come late, even beside groups that open by default', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    // Today opens by default (not in the saved memory); the old year was left open before.
    const recent = rec('careLog', {
      petId: 'p1',
      kind: 'walk',
      occurredAt: minutesAgo(5),
      durationMin: 10,
    });
    const old = walks.map((w) => ({
      ...w,
      data: { ...w.data, occurredAt: (w.data.occurredAt as string).replace('2025', '2020') },
    }));
    let releaseOld: (() => void) | undefined;
    const lateOld =
      (real: PageFn): PageFn =>
      (...args) =>
        args[2] === 'year:2020'
          ? new Promise((resolve) => {
              releaseOld = () => resolve(real(...args));
            })
          : real(...args);
    mount({
      rows: [momo, recent, ...old],
      url: '/list?mode=done',
      page: lateOld,
      lp: {
        open: { 'done:year:2020': true },
        pages: { 'done:year:2020': 3 },
        scroll: { window: 500 },
      },
    });
    // Today's row is drawn; the old year's rows are not yet.
    await waitFor(() => expect(screen.getAllByTestId('list-row')).toHaveLength(1));
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(scrollTo).not.toHaveBeenCalledWith(0, 500);
    await waitFor(() => expect(releaseOld).toBeDefined());
    await act(async () => releaseOld?.());
    await waitFor(() => expect(screen.getAllByTestId('list-row')).toHaveLength(46));
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 500));
  });

  it('DEF-029: a scroll event the router causes before the restore is applied does not replace the saved place', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    // The router's own restore had clamped the window to 5 px while the page had no height yet.
    Object.defineProperty(window, 'scrollY', { value: 5, configurable: true });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    let release: (() => void) | undefined;
    const late =
      (real: PageFn): PageFn =>
      (...args) =>
        new Promise((resolve) => {
          release = () => resolve(real(...args));
        });
    mount({
      rows: [momo, ...walks],
      url: '/list?mode=done',
      page: late,
      lp: { open: {}, pages: {}, scroll: { window: 3530 } },
    });
    // The clamped scroll event comes first and its save waits for the next frame ...
    await waitFor(() => expect(release).toBeDefined());
    window.dispatchEvent(new Event('scroll'));
    await act(async () => release?.());
    await screen.findByText('Showing 20 of 45');
    // ... the page then decides to restore; both frames run in the order they were asked for.
    await act(async () => {
      for (const cb of frames.splice(0)) cb(0);
    });
    expect(scrollTo).toHaveBeenCalledWith(0, 3530);
    Reflect.deleteProperty(window, 'scrollY');
  });

  it('Show more appears only while loading, after a failed load or without auto paging', async () => {
    const url = '/list?mode=done';
    const showMore = () =>
      screen.queryAllByRole('button', {
        name: /^(Show more|Loading…|Couldn’t load more · Try again)$/,
      });

    // 1. Paging works and each read resolves at once: no button, however many rows.
    mount({ rows: [momo, ...walks], url });
    expect(await screen.findByText('Showing 20 of 45')).toBeTruthy();
    expect(showMore()).toHaveLength(0);
    cleanup();

    // 2. The page read stays pending: after 150 ms the button is disabled with a spinner.
    let release: (() => void) | undefined;
    let calls = 0;
    const slow =
      (real: PageFn): PageFn =>
      (...args) => {
        calls += 1;
        if (calls === 1) return real(...args);
        return new Promise((resolve) => {
          release = () => resolve(real(...args));
        });
      };
    mount({ rows: [momo, ...walks], url, page: slow });
    await screen.findByText('Showing 20 of 45');
    // Focus on the last loaded row asks for the next page.
    const rows = screen.getAllByTestId('list-row');
    expect(rows).toHaveLength(20);
    fireEvent.focus(within(rows[19] as HTMLElement).getByText(/Walk, /), {});
    const loading = await screen.findByRole('button', { name: 'Loading…' });
    expect(loading.getAttribute('aria-disabled')).toBe('true');
    expect(loading.querySelector('.spin')).not.toBeNull();
    const before = calls;
    fireEvent.click(loading);
    expect(calls).toBe(before);
    release?.();
    await waitFor(() => expect(screen.getAllByTestId('list-row')).toHaveLength(40));
    expect(showMore()).toHaveLength(0);
    cleanup();

    // 3. The page read rejects: "Couldn’t load more · Try again", enabled; a press reads again.
    let fail = false;
    const flaky =
      (real: PageFn): PageFn =>
      (...args) =>
        fail && args[3] > 1 ? Promise.reject(new Error('read')) : real(...args);
    mount({ rows: [momo, ...walks], url, page: flaky });
    await screen.findByText('Showing 20 of 45');
    fail = true;
    const last = screen.getAllByTestId('list-row')[19] as HTMLElement;
    fireEvent.focus(within(last).getByText(/Walk, /));
    const retry = await screen.findByRole('button', { name: 'Couldn’t load more · Try again' });
    expect(retry.getAttribute('aria-disabled')).toBeNull();
    fail = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getAllByTestId('list-row')).toHaveLength(40));
    expect(showMore()).toHaveLength(0);
    cleanup();

    // 4. No IntersectionObserver: "Show more", enabled, adds 20 rows.
    vi.stubGlobal('IntersectionObserver', undefined);
    delete (window as unknown as Record<string, unknown>).IntersectionObserver;
    mount({ rows: [momo, ...walks], url });
    const more = await screen.findByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(more);
    await waitFor(() => expect(screen.getAllByTestId('list-row')).toHaveLength(40));
  }, 20_000);
});
