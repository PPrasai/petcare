// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredRecord } from '../../../application/ports/record-store';
import { OverviewPane } from '../ProfilePanes';

// The profile's Details card carries its own data-area, so the structural fingerprint (QA-45)
// does not collapse it into the Up next card above it (INC-petcare-001, ESC-011).
vi.mock('../../shared/services-context', () => ({
  useServices: () => ({ today: { view: () => Promise.resolve(undefined), snooze: vi.fn() } }),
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
});
