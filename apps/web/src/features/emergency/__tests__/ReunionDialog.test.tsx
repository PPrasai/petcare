// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { EmergencyError } from '../../../application/ports/emergency-api';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { EmergencyPanel } from '../EmergencyPanel';
import { ReunionDialog } from '../ReunionDialog';

// QA-50 (b), DIS-petcare-013: the reunion dialog after "Turn off lost mode".
// jsdom has no <dialog> modal API; this stands in for it.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const pet = {
  id: 'p1',
  type: 'pet',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  data: { name: 'Momo', species: 'dog' },
} as unknown as StoredRecord;

let lost = true;
const cardRecord = () =>
  ({
    id: 'c1',
    type: 'emergencyCard',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    data: { petId: 'p1', isLost: lost, lostSince: '2026-12-01T10:00:00Z', visibleFields: ['name'] },
  }) as unknown as StoredRecord;

const api = {
  get: vi.fn(),
  getLink: vi.fn(),
  createLink: vi.fn(),
  markFound: vi.fn(),
  listActivity: vi.fn(),
};
let client: QueryClient;

function mount(role: 'owner' | 'caretaker' | 'viewer' = 'owner', demo = false) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role }],
      DEFAULT_PREFERENCES,
      demo,
    );
  useSessionStore.getState().setActiveHousehold('h1');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ServicesProvider
        value={
          {
            emergency: api,
            measurements: { list: async () => [] },
            health: { list: async () => [] },
            files: { open: async () => null },
            pets: { formValues: () => ({}) },
          } as unknown as Services
        }
      >
        <EmergencyPanel pet={pet} snapshot={{ newSince: null, news: null }} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  lost = true;
  for (const fn of Object.values(api)) fn.mockReset();
  api.get.mockImplementation(async () => cardRecord());
  api.getLink.mockResolvedValue({
    url: 'https://app.test/e/old',
    createdAt: '2026-12-01T10:00:00Z',
  });
  api.listActivity.mockResolvedValue({ scanCount: 0, scans: [], replies: [], notes: [] });
  api.markFound.mockImplementation(async () => {
    lost = false;
    void client.invalidateQueries({ queryKey: ['emergencyCard'] });
    return cardRecord();
  });
  useToastStore.getState().dismiss();
});

const toasts: string[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  toasts.length = 0;
  unsubscribe();
  unsubscribe = useToastStore.subscribe((s, prev) => {
    if (s.serial !== prev.serial && s.message) toasts.push(s.message);
  });
});

const turnOff = async () => {
  // The link query must have settled, so the panel knows there is a link.
  await screen.findByTestId('emergency-link').catch(() => undefined);
  fireEvent.click(await screen.findByRole('button', { name: 'Turn off lost mode' }));
};
const dialog = () => screen.findByRole('dialog', { name: 'Momo is home!' });

describe('the reunion dialog', () => {
  it('opens instead of the toast for the owner of a link, with its title and buttons', async () => {
    mount();
    await turnOff();
    const box = await dialog();
    expect(box.textContent).toContain('Make a new link so the old tag stops working');
    expect(screen.getByRole('button', { name: 'Keep this link' })).toBeTruthy();
    expect(toasts).toEqual([]);
  });

  it('opens for a link whose address cannot be shown again (url null)', async () => {
    api.getLink.mockResolvedValue({ url: null, createdAt: '2026-12-01T10:00:00Z' });
    mount();
    await screen.findByText(/Active since/);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off lost mode' }));
    expect(await dialog()).toBeTruthy();
    expect(toasts).toEqual([]);
  });

  it('gives only the toast when there is no link', async () => {
    api.getLink.mockResolvedValue(null);
    mount();
    await screen.findByRole('button', { name: 'Create link' });
    fireEvent.click(screen.getByRole('button', { name: 'Turn off lost mode' }));
    await waitFor(() => expect(toasts).toEqual(['Lost mode is off for Momo']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives only the toast while the link is still loading', async () => {
    api.getLink.mockReturnValue(new Promise(() => undefined));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off lost mode' }));
    await waitFor(() => expect(toasts).toEqual(['Lost mode is off for Momo']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives only the toast when the link failed to load', async () => {
    api.getLink.mockRejectedValue(new EmergencyError('other'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off lost mode' }));
    await waitFor(() => expect(toasts).toEqual(['Lost mode is off for Momo']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives only the toast in the demo', async () => {
    mount('owner', true);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off lost mode' }));
    await waitFor(() => expect(toasts).toEqual(['Lost mode is off for Momo']));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.getLink).not.toHaveBeenCalled();
  });

  it('is not offered to a caretaker: there is no Turn off lost mode button', async () => {
    mount('caretaker');
    await screen.findByText('Lost mode is on.');
    expect(screen.queryByRole('button', { name: 'Turn off lost mode' })).toBeNull();
  });

  it('"Make a new link" calls createLink once, asks no second confirmation, toasts once, focuses Print card', async () => {
    api.createLink.mockResolvedValue({
      url: 'https://app.test/e/new',
      createdAt: '2026-12-04T10:00:00Z',
    });
    mount();
    await turnOff();
    await dialog();
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Momo is home!' })).getByRole('button', {
        name: 'Make a new link',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.createLink).toHaveBeenCalledTimes(1);
    expect(api.createLink).toHaveBeenCalledWith('c1');
    expect(toasts).toEqual(['New link ready']);
    // The new address is in the cache: the link query was not refetched over it.
    expect((await screen.findByTestId('emergency-link')).textContent).toBe(
      'https://app.test/e/new',
    );
    expect(api.getLink).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Print card' })),
    );
    expect(screen.queryByText('Lost mode is off for Momo')).toBeNull();
  });

  it('while the new link is being made, Keep, Escape and a native close do nothing; then one toast and focus', async () => {
    let finish: (link: { url: string; createdAt: string }) => void = () => undefined;
    api.createLink.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mount();
    await turnOff();
    const box = await dialog();
    const inDialog = within(box);
    fireEvent.click(inDialog.getByRole('button', { name: 'Make a new link' }));
    await waitFor(() =>
      expect(
        (inDialog.getByRole('button', { name: 'Keep this link' }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    fireEvent.click(inDialog.getByRole('button', { name: 'Keep this link' }));
    // Escape: the native `cancel` event must be refused; a stray `close` must not count as Keep.
    const cancel = new Event('cancel', { cancelable: true });
    act(() => {
      box.dispatchEvent(cancel);
    });
    expect(cancel.defaultPrevented).toBe(true);
    act(() => {
      box.dispatchEvent(new Event('close'));
    });
    expect(screen.getByRole('dialog', { name: 'Momo is home!' })).toBeTruthy();
    expect(toasts).toEqual([]);

    await act(async () => {
      finish({ url: 'https://app.test/e/new', createdAt: '2026-12-04T10:00:00Z' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts).toEqual(['New link ready']);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Print card' })),
    );
  });

  it('an error keeps the dialog open with an inline alert; both buttons still work', async () => {
    api.createLink.mockRejectedValue(new EmergencyError('offline'));
    mount();
    await turnOff();
    await dialog();
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Momo is home!' })).getByRole('button', {
        name: 'Make a new link',
      }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Couldn't make a new link. Try again, or keep this link.");
    expect(screen.getByRole('dialog', { name: 'Momo is home!' })).toBeTruthy();
    expect(
      (
        within(screen.getByRole('dialog', { name: 'Momo is home!' })).getByRole('button', {
          name: 'Make a new link',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (screen.getByRole('button', { name: 'Keep this link' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('"Keep this link" shows the found toast and focuses "Mark Momo as lost"', async () => {
    mount();
    await turnOff();
    await dialog();
    fireEvent.click(screen.getByRole('button', { name: 'Keep this link' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts).toEqual(['Lost mode is off for Momo']);
    expect(api.createLink).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Mark Momo as lost' }),
      ),
    );
  });

  it('Escape or the backdrop (a native close) does the same as Keep, once', async () => {
    mount();
    await turnOff();
    const box = await dialog();
    act(() => {
      box.dispatchEvent(new Event('close'));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toasts).toEqual(['Lost mode is off for Momo']);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Mark Momo as lost' }),
      ),
    );
  });
});

describe('the reunion dialog opens fresh (SPEC-petcare-003 5.12.2)', () => {
  it('M2-5: opened after a failed attempt it shows no error and its button is enabled', async () => {
    api.createLink.mockRejectedValue(new EmergencyError('offline'));
    const view = (open: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider value={{ emergency: api } as unknown as Services}>
          <ReunionDialog
            open={open}
            cardId="c1"
            petName="Momo"
            onKeep={() => undefined}
            onMade={() => undefined}
          />
        </ServicesProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(view(true));
    fireEvent.click(screen.getByRole('button', { name: 'Make a new link' }));
    await screen.findByRole('alert');
    rerender(view(false));
    rerender(view(true));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Couldn't make a new link/)).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Make a new link' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});
