// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children?: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { CareLists } from '../CareLists';

// F-31 (REVIEW_PR74_PR4): the reminders empty state waits for the last row to finish leaving.
const PET = '0197c8a0-0000-7000-8000-0000000000bb';
const record = (id: string, type: string, data: Record<string, unknown>) =>
  ({
    id,
    type,
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    updatedAt: '2026-12-17T08:00:00Z',
    deletedAt: null,
    pending: false,
    data,
  }) as StoredRecord;
const pet = record(PET, 'pet', { name: 'Momo' });
const walk = record('r1', 'reminder', { petId: PET, title: 'Walk', active: true });
const EMPTY = /^No reminders yet/;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Care tab reminders, motion on', () => {
  it('shows the empty state only once the last reminder has left, not beside it', async () => {
    // Motion on: a gone row is kept for its exit (SPEC-petcare-003 5.12.4).
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    useSessionStore
      .getState()
      .setSignedIn(
        { id: 'u1', name: 'Pat', email: 'p@example.test' },
        [{ id: 'h1', name: 'H', role: 'owner' }],
        { ...DEFAULT_PREFERENCES, timeZone: 'UTC' },
      );
    useSessionStore.getState().setActiveHousehold('h1');
    let reminders = [walk];
    const services = {
      health: { all: () => Promise.resolve(reminders), list: () => Promise.resolve([]) },
      log: { meals: () => Promise.resolve([]), presets: () => Promise.resolve([]) },
      households: { members: () => Promise.resolve([]) },
      removal: {},
    } as unknown as Services;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider value={services}>
          <CareLists pet={pet} today={null} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    const row = await screen.findByTestId('reminder-row');
    expect(screen.queryByText(EMPTY)).toBeNull();

    reminders = [];
    await client.invalidateQueries();
    await waitFor(() => expect(row.classList.contains('leaving')).toBe(true));
    expect(screen.queryByText(EMPTY)).toBeNull();

    // The exit ends (the fallback timer, as no animation runs here): then, and only then, the empty state.
    expect(await screen.findByText(EMPTY, undefined, { timeout: 3000 })).toBeTruthy();
    expect(row.isConnected).toBe(false);
  });
});
