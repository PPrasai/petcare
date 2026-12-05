// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { EmergencyActivity as Activity } from '../../../application/ports/emergency-api';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useEmergencySummaryPoll } from '../../shared/pet-flags';
import { EmergencyActivity, useComposerDrafts } from '../EmergencyActivity';

// QA-52 (b), SPEC-petcare-003 5.7.2 and 5.7.5: marking seen, and Reply.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const api = { listActivity: vi.fn(), markSeen: vi.fn() };

const T1 = '2026-12-05T10:00:00.000Z';
const T2 = '2026-12-05T10:05:00.000Z';
const T3 = '2026-12-05T10:09:00.000Z';
const reply = (id: string, at: string, message: string | null = 'Found it') => ({
  id,
  at,
  message,
  contact: null,
  location: null,
  hidden: false,
});
const activity = (over: Partial<Activity> = {}): Activity => ({
  scanCount: 1,
  scans: [],
  replies: [],
  notes: [],
  ...over,
});

let client: QueryClient;
let invalidate: MockInstance<QueryClient['invalidateQueries']>;

// `null`: no news snapshot to show (marking seen runs); `undefined`: not taken yet.
let since: string | null | undefined = null;

function Host({ id }: { id: string }) {
  return (
    <EmergencyActivity cardId={id} wide={false} drafts={useComposerDrafts()} newSince={since} />
  );
}

function mount(cardId = 'c1') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  invalidate = vi.spyOn(client, 'invalidateQueries');
  const ui = (id: string) => (
    <QueryClientProvider client={client}>
      <ServicesProvider value={{ emergency: api } as unknown as Services}>
        <Host id={id} />
      </ServicesProvider>
    </QueryClientProvider>
  );
  const view = render(ui(cardId));
  return {
    rerenderFor: (id: string) => view.rerender(ui(id)),
    unmount: () => view.unmount(),
    remount: () => render(ui(cardId)),
  };
}

function signIn(role: 'owner' | 'caretaker' | 'viewer', demo = false) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role }],
      DEFAULT_PREFERENCES,
      demo,
    );
  useSessionStore.getState().setActiveHousehold('h1');
}

function visibility(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
}

beforeEach(() => {
  since = null;
  api.listActivity.mockReset();
  api.markSeen.mockReset();
  api.markSeen.mockResolvedValue(undefined);
  api.listActivity.mockResolvedValue(activity());
  visibility('visible');
  signIn('owner');
});

describe('marking seen', () => {
  it('sends the newest scan or reply time, and a note never counts', async () => {
    api.listActivity.mockResolvedValue(
      activity({
        scans: [{ at: T1, device: 'iphone' }],
        replies: [reply('r1', T2)],
        notes: [{ id: 'n1', at: T3, message: 'We are coming' }],
      }),
    );
    mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(1));
    expect(api.markSeen).toHaveBeenCalledWith('c1', T2);
  });

  it('is not called without scans or replies (notes only)', async () => {
    api.listActivity.mockResolvedValue(
      activity({ scanCount: 0, notes: [{ id: 'n1', at: T3, message: 'Hi' }] }),
    );
    mount();
    await screen.findByText('Hi');
    await waitFor(() => expect(api.listActivity).toHaveBeenCalled());
    await act(async () => undefined);
    expect(api.markSeen).not.toHaveBeenCalled();
  });

  it('is not called while the page is hidden, and runs when it becomes visible', async () => {
    visibility('hidden');
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    mount();
    await screen.findByTestId('emergency-activity');
    expect(api.markSeen).not.toHaveBeenCalled();
    visibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T1));
  });

  it('is not called again for the same time, but is for a newer one', async () => {
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(1));
    await client.invalidateQueries({ queryKey: ['emergency-activity', 'c1'] });
    await act(async () => undefined);
    expect(api.markSeen).toHaveBeenCalledTimes(1);
    api.listActivity.mockResolvedValue(
      activity({ scans: [{ at: T1, device: 'iphone' }], replies: [reply('r1', T2)] }),
    );
    await client.invalidateQueries({ queryKey: ['emergency-activity', 'c1'] });
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(2));
    expect(api.markSeen).toHaveBeenLastCalledWith('c1', T2);
  });

  it('keeps the last value per card: switching cards without a remount marks the new card', async () => {
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    const { rerenderFor } = mount('c1');
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T1));
    rerenderFor('c2');
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c2', T1));
    expect(api.markSeen).toHaveBeenCalledTimes(2);
  });

  it('reads the list again when S-33 is opened again, so a scan since then is marked', async () => {
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    const first = mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T1));
    first.unmount();
    api.listActivity.mockResolvedValue(
      activity({
        scans: [
          { at: T2, device: 'iphone' },
          { at: T1, device: 'iphone' },
        ],
      }),
    );
    // Same client: the cached list is there, and still gets read again on mount.
    first.remount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T2));
    expect(api.listActivity).toHaveBeenCalledTimes(2);
  });

  it('sends no PUT for a time the cached summary already shows as seen', async () => {
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    const first = mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(1));
    first.unmount();
    client.setQueryData(['emergency-summary', 'h1'], {
      cards: [
        { cardId: 'c1', petId: 'p1', seenAt: T1, newScans: 0, newMessages: 0, newLocations: 0 },
      ],
    });
    first.remount();
    await waitFor(() => expect(api.listActivity).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(api.markSeen).toHaveBeenCalledTimes(1);
  });

  it('invalidates the summary on 204', async () => {
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    mount();
    await waitFor(() =>
      expect(invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey))).toContain(
        JSON.stringify(['emergency-summary']),
      ),
    );
  });

  it('is silent on an error, and tries again with the next read', async () => {
    api.markSeen.mockRejectedValueOnce(new Error('offline'));
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey))).not.toContain(
      JSON.stringify(['emergency-summary']),
    );
    await client.invalidateQueries({ queryKey: ['emergency-activity', 'c1'] });
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledTimes(2));
  });

  it('a viewer marks too, but demo mode never does', async () => {
    signIn('viewer');
    api.listActivity.mockResolvedValue(activity({ scans: [{ at: T1, device: 'iphone' }] }));
    mount();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T1));
    cleanup();
    api.markSeen.mockClear();
    signIn('owner', true);
    mount();
    await screen.findByTestId('emergency-activity');
    expect(api.markSeen).not.toHaveBeenCalled();
  });
});

// SPEC-petcare-003 5.9.2, P1-2.5: the "New" labels and the wait for the news snapshot.
describe('news snapshot', () => {
  const pills = () =>
    [...document.querySelectorAll('ul[data-testid] li')].map((li) => ({
      text: li.textContent ?? '',
      pill: li.querySelector('span.pill.new')?.textContent ?? null,
    }));
  const mixed = () =>
    api.listActivity.mockResolvedValue(
      activity({
        scans: [
          { at: T1, device: 'iphone' },
          { at: T3, device: 'android' },
        ],
        replies: [reply('r1', T2, 'Old reply'), reply('r2', T3, 'Newer reply')],
        notes: [{ id: 'n1', at: T3, message: 'A household note' }],
      }),
    );

  it('labels the scans and replies after the time, and never a note', async () => {
    since = T2;
    mixed();
    mount();
    await screen.findByText('Newer reply');
    const rows = pills();
    expect(rows).toHaveLength(5);
    const labelled = rows.filter((r) => r.pill === 'New').map((r) => r.text);
    expect(labelled).toHaveLength(2);
    expect(labelled.some((text) => text.includes('Newer reply'))).toBe(true);
    expect(labelled.some((text) => text.includes('Tag opened'))).toBe(true);
    expect(rows.find((r) => r.text.includes('A household note'))?.pill).toBeNull();
    expect(rows.find((r) => r.text.includes('Old reply'))?.pill).toBeNull();
  });

  it('labels every scan and reply, and no note, for the epoch', async () => {
    since = '1970-01-01T00:00:00.000Z';
    mixed();
    mount();
    await screen.findByText('Newer reply');
    const rows = pills();
    expect(rows.filter((r) => r.pill === 'New')).toHaveLength(4);
    expect(rows.find((r) => r.text.includes('A household note'))?.pill).toBeNull();
  });

  it('labels nothing and marks seen when the snapshot is null', async () => {
    since = null;
    mixed();
    mount();
    await screen.findByText('Newer reply');
    expect(document.querySelector('.pill.new')).toBeNull();
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T3));
  });

  it('labels nothing and does not mark seen while the snapshot is undefined', async () => {
    since = undefined;
    mixed();
    mount();
    await screen.findByText('Newer reply');
    await act(async () => undefined);
    expect(document.querySelector('.pill.new')).toBeNull();
    expect(api.markSeen).not.toHaveBeenCalled();
  });

  it('marks seen when the snapshot arrives, and keeps the labels after it', async () => {
    since = undefined;
    mixed();
    const view = mount();
    await screen.findByText('Newer reply');
    expect(api.markSeen).not.toHaveBeenCalled();
    since = T2;
    view.rerenderFor('c1');
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('c1', T3));
    expect(document.querySelectorAll('.pill.new')).toHaveLength(2);
  });
});

describe('Reply', () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
    api.listActivity.mockResolvedValue(
      activity({ replies: [reply('r1', T1), reply('r2', T2, null)] }),
    );
  });

  it('focuses the composer, scrolls it to the centre and fills nothing', async () => {
    mount();
    const buttons = await screen.findAllByRole('button', { name: 'Reply on the tag page' });
    // A reply without a message gets Reply too, but no Hide.
    expect(buttons).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Hide from the tag page' })).toHaveLength(1);
    fireEvent.click(buttons[0] as HTMLElement);
    const box = screen.getByLabelText('Leave a message for finders') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('scrolls without animation under prefers-reduced-motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    mount();
    const [first] = await screen.findAllByRole('button', { name: 'Reply on the tag page' });
    fireEvent.click(first as HTMLElement);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
    vi.unstubAllGlobals();
  });

  it('a viewer has no Reply', async () => {
    signIn('viewer');
    mount();
    await screen.findByTestId('emergency-activity');
    expect(screen.queryByRole('button', { name: 'Reply on the tag page' })).toBeNull();
  });
});

// QA-61 (b), SPEC-petcare-003 5.9.3 P1-3.3: a push refreshes at once, so the timers only need to
// run while the page is looked at, and a reopened S-33 never shows the list it last had.
describe('query options for live push', () => {
  it('the activity query refetches on every mount and window focus', async () => {
    mount();
    await waitFor(() => expect(api.listActivity).toHaveBeenCalled());
    const options = client.getQueryCache().find({ queryKey: ['emergency-activity', 'c1'] })
      ?.observers[0]?.options;
    expect(options?.refetchOnMount).toBe('always');
    expect(options?.refetchOnWindowFocus).toBe('always');
  });

  it('the activity list is read again when S-33 is reopened, whatever the stale time', async () => {
    const view = mount();
    await waitFor(() => expect(api.listActivity).toHaveBeenCalledTimes(1));
    view.unmount();
    view.remount();
    await waitFor(() => expect(api.listActivity).toHaveBeenCalledTimes(2));
  });

  it('the summary polls only while the page is visible', async () => {
    const summary = vi.fn().mockResolvedValue({ cards: [] });
    function Poll() {
      useEmergencySummaryPoll();
      return null;
    }
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ServicesProvider value={{ emergency: { summary } } as unknown as Services}>
          <Poll />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(summary).toHaveBeenCalled());
    const options = queries.getQueryCache().find({ queryKey: ['emergency-summary', 'h1'] })
      ?.observers[0]?.options;
    expect(options?.refetchInterval).toBe(60_000);
    expect(options?.refetchIntervalInBackground).toBe(false);
  });
});
