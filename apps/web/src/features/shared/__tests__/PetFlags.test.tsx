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
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { FinderPreview } from '../../emergency/FinderPreview';
import { PetRow } from '../../home/PetRow';
import { LostPill } from '../PetFlags';
import { PetAvatar } from '../PetAvatar';
import { usePetFlags } from '../pet-flags';
import { ServicesProvider } from '../services-context';

// QA-52 (b), SPEC-petcare-003 5.7.1 (lost part).
afterEach(cleanup);

const pet = (id: string): StoredRecord =>
  ({ id, data: { name: `Pet ${id}`, species: 'dog' } }) as unknown as StoredRecord;

const lostPetIds = vi.fn<(householdId: string) => Promise<string[]>>();

beforeEach(() => {
  lostPetIds.mockReset();
  lostPetIds.mockResolvedValue(['p1']);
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

async function mount(ui: ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}</> });
  const emergency = createRoute({ getParentRoute: () => root, path: '/emergency' });
  const profile = createRoute({ getParentRoute: () => root, path: '/pets/$petId' });
  const router = createRouter({
    routeTree: root.addChildren([emergency, profile]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={
          { emergency: { lostPetIds }, files: { open: async () => null } } as unknown as Services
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
    <p data-testid="probe" data-lost={String(flags.lost)} data-news={String(flags.news)}>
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
