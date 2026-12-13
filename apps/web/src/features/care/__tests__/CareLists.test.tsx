// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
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

// DEF-069 (AC-259): one can() rule, so a Viewer sees no Log a meal in Feeding.
const pet = {
  id: '0197c8a0-0000-7000-8000-0000000000bb',
  type: 'pet',
  householdId: 'h1',
  version: 1,
  createdBy: 'u',
  updatedAt: '2026-12-17T08:00:00Z',
  deletedAt: null,
  pending: false,
  data: { name: 'Momo' },
} as StoredRecord;

function mount(role: 'owner' | 'caretaker' | 'viewer') {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Pat', email: 'p@example.test' },
      [{ id: 'h1', name: 'H', role }],
      {
        ...DEFAULT_PREFERENCES,
        timeZone: 'UTC',
      },
    );
  useSessionStore.getState().setActiveHousehold('h1');
  const services = {
    health: { all: () => Promise.resolve([]), list: () => Promise.resolve([]) },
    log: { meals: () => Promise.resolve([]), presets: () => Promise.resolve([]) },
    households: { members: () => Promise.resolve([]) },
    removal: {},
  } as unknown as Services;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider value={services}>
        <CareLists pet={pet} today={null} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe('Care tab Feeding card change controls', () => {
  it.each(['owner', 'caretaker'] as const)(
    'shows Log a meal and Add a preset to a %s',
    async (role) => {
      mount(role);
      expect(await screen.findByRole('button', { name: 'Log a meal for Momo' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add a preset for Momo' })).toBeTruthy();
    },
  );

  it('shows a Viewer neither Log a meal nor Add a preset', async () => {
    mount('viewer');
    await screen.findByRole('heading', { name: 'Feeding' });
    expect(screen.queryByRole('button', { name: /^Log a meal/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add a preset/ })).toBeNull();
  });
});
