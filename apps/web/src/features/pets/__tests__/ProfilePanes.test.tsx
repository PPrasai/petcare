// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredRecord } from '../../../application/ports/record-store';
import { OverviewPane } from '../ProfilePanes';

// The profile's Details card carries its own data-area, so the structural fingerprint (QA-45)
// does not collapse it into the Up next card above it (INC-petcare-001, ESC-011).
const ranked = vi.hoisted(() => ({ keys: [] as string[], wide: false }));
vi.mock('../../shared/services-context', () => ({
  useServices: () => ({
    today: { view: () => Promise.resolve({ snoozed: [] }), snooze: vi.fn() },
  }),
}));
vi.mock('../../../application/ranking', () => ({
  isMeal: () => false,
  rankPets: () => [{ open: ranked.keys.map((key) => ({ key, status: 'due' })) }],
}));
vi.mock('../../shared/use-wide-screen', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/use-wide-screen')>()),
  useWideScreen: () => ranked.wide,
}));
vi.mock('../../lists/ShortList', () => ({
  HoldableTask: ({ item }: { item: { key: string } }) => (
    <div className="holdrow" data-key={item.key} />
  ),
  MoreLink: () => null,
  DoneLine: () => null,
}));
vi.mock('../../lists/use-tick-hold', () => ({
  useTickHold: (live: unknown) => ({ shown: live, ticks: new Map(), tick: vi.fn() }),
}));
vi.mock('../../shared/permissions', () => ({ useHouseholdId: () => 'h1' }));
vi.mock('../PetOverview', () => ({ PetOverview: () => <div className="facts" /> }));
vi.mock('../WeightCard', () => ({ WeightCard: () => <div data-area="weight" /> }));

afterEach(cleanup);
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

describe('OverviewPane areas', () => {
  it('marks the Details card data-area="details", distinct from Up next', () => {
    const pet = { id: 'p1', data: { name: 'Mo' } } as unknown as StoredRecord;
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <OverviewPane pet={pet} onEdit={() => undefined} />
      </QueryClientProvider>,
    );
    const areas = [...container.querySelectorAll('.card.pad[data-area]')].map((e) =>
      e.getAttribute('data-area'),
    );
    expect(areas).toContain('details');
    expect(areas.filter((a) => a === 'details')).toHaveLength(1);
    expect(container.querySelector('[data-area="details"] .facts')).not.toBeNull();
  });

  it('does not play an exit on Up next rows that the width cap only cuts (F-16)', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    ranked.keys = ['a', 'b', 'c', 'd', 'e'];
    ranked.wide = true;
    const pet = { id: 'p1', data: { name: 'Mo' } } as unknown as StoredRecord;
    const client = new QueryClient();
    const ui = () => (
      <QueryClientProvider client={client}>
        <OverviewPane pet={pet} onEdit={() => undefined} />
      </QueryClientProvider>
    );
    const { container, rerender } = render(ui());
    await waitFor(() => expect(container.querySelectorAll('.holdrow')).toHaveLength(5));
    ranked.wide = false;
    rerender(ui());
    expect(container.querySelectorAll('.holdrow')).toHaveLength(3);
    expect(container.querySelector('.holdrow.leaving')).toBeNull();
    ranked.wide = true;
    rerender(ui());
    expect(container.querySelectorAll('.holdrow')).toHaveLength(5);
    expect(container.querySelector('.holdrow.leaving')).toBeNull();
  });
});
