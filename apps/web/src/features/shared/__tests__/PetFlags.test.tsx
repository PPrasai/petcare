// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { FinderPreview } from '../../emergency/FinderPreview';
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

async function mount(ui: ReactNode) {
  const root = createRootRoute({ component: () => <>{ui}</> });
  const emergency = createRoute({ getParentRoute: () => root, path: '/emergency' });
  const router = createRouter({
    routeTree: root.addChildren([emergency]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
    expect(screen.getByTestId('probe').getAttribute('data-lost')).toBe('false');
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
