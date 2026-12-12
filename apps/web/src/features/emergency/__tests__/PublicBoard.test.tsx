// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { EmergencyError } from '../../../application/ports/emergency-api';
import type { PublicEmergencyCard } from '../../../application/ports/emergency-api';
import type { Services } from '../../../application/services';
import { ServicesProvider } from '../../shared/services-context';
import { PublicEmergencyPage } from '../PublicEmergencyPage';

// QA-50 (b), DIS-petcare-013: the public Messages card (S-04).
afterEach(cleanup);

const api = { publicCard: vi.fn(), publicBoard: vi.fn(), sendReply: vi.fn() };
const AT = new Date().toISOString();

beforeEach(() => {
  api.publicCard.mockReset();
  api.sendReply.mockReset();
  api.publicBoard.mockReset();
  api.publicBoard.mockResolvedValue({ isLost: false, board: [] });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

const card = (over: Partial<PublicEmergencyCard> = {}): PublicEmergencyCard => ({
  isLost: false,
  name: 'Momo',
  species: 'dog',
  ...over,
});

function mount() {
  // The app's own defaults (app/runtime.ts): a missing `staleTime: 0` on the board would show.
  const client = new QueryClient({
    defaultOptions: { queries: { networkMode: 'always', staleTime: Infinity, retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ServicesProvider value={{ emergency: api } as unknown as Services}>
        <PublicEmergencyPage token="tok" />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

describe('the Messages card', () => {
  it('is not rendered when the board is empty, or missing (an older server)', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    const { container } = mount();
    await screen.findByRole('heading', { name: 'Momo' });
    expect(screen.queryByRole('heading', { name: 'Messages' })).toBeNull();
    expect(container.querySelector('[data-area="board"]')).toBeNull();
    cleanup();
    api.publicCard.mockResolvedValue(card());
    const second = mount();
    await screen.findByRole('heading', { name: 'Momo' });
    expect(second.container.querySelector('[data-area="board"]')).toBeNull();
  });

  it('lists the entries in the server order, with the labels, between If found and Help', async () => {
    api.publicCard.mockResolvedValue(
      card({
        ownerDisplayName: 'Sam',
        board: [
          { kind: 'household', at: AT, message: 'Call us' },
          { kind: 'finder', at: AT, message: 'Found in the park' },
        ],
      }),
    );
    const { container } = mount();
    await screen.findByRole('heading', { name: 'Messages' });
    const labels = [...container.querySelectorAll('ul.msgs li b')].map((b) => b.textContent);
    expect(labels).toEqual(["From Momo's family", 'A finder']);
    expect(container.querySelectorAll('ul.msgs li .muted')[0]?.textContent).toBe('Just now');
    const areas = [...container.querySelectorAll('[data-area]')].map((e) =>
      e.getAttribute('data-area'),
    );
    expect(areas.indexOf('found')).toBeLessThan(areas.indexOf('board'));
    expect(areas.indexOf('board')).toBeLessThan(areas.indexOf('help'));
  });

  it('uses the no-name label when the name is not public', async () => {
    api.publicCard.mockResolvedValue({
      isLost: false,
      board: [{ kind: 'household', at: AT, message: 'Hi' }],
    });
    mount();
    expect(await screen.findByText('From the family')).toBeTruthy();
  });

  it('on the desktop tier is a named, focusable region; on the phone it adds no tab stop', async () => {
    // The panel scrolls from 860 px and holds nothing focusable (axe scrollable-region-focusable).
    const board = [{ kind: 'household' as const, at: AT, message: 'Call us' }];
    api.publicCard.mockResolvedValue(card({ board }));
    const phone = mount();
    await screen.findByText('Call us');
    const narrow = phone.container.querySelector('[data-area="board"]') as HTMLElement;
    expect(narrow.hasAttribute('tabindex')).toBe(false);
    expect(screen.queryByRole('region', { name: 'Messages' })).toBeNull();
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 860px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    mount();
    const region = await screen.findByRole('region', { name: 'Messages' });
    expect(region.getAttribute('data-area')).toBe('board');
    expect(region.tabIndex).toBe(0);
  });

  it('shows a message literally: no HTML, no links, no images', async () => {
    const message = '<a href="https://x.test">x</a> https://x.test +1 900 555 0100';
    api.publicCard.mockResolvedValue(card({ board: [{ kind: 'finder', at: AT, message }] }));
    const { container } = mount();
    await screen.findByRole('heading', { name: 'Messages' });
    const list = container.querySelector('ul.msgs') as HTMLElement;
    expect(list.querySelector('p')?.textContent).toBe(message);
    expect(list.querySelectorAll('a, img')).toHaveLength(0);
    // The only `b` is the label.
    expect(list.querySelectorAll('b')).toHaveLength(1);
  });

  it('shows 4 line breaks in a row as 2, and keeps single and double breaks', async () => {
    api.publicCard.mockResolvedValue(
      card({
        board: [
          { kind: 'finder', at: AT, message: 'one\n\n\n\ntwo' },
          { kind: 'finder', at: AT, message: 'a\nb\n\nc' },
        ],
      }),
    );
    const { container } = mount();
    await screen.findByRole('heading', { name: 'Messages' });
    const paragraphs = [...container.querySelectorAll('ul.msgs p')].map((p) => p.textContent);
    expect(paragraphs).toEqual(['one\n\ntwo', 'a\nb\n\nc']);
  });
});

describe('after a finder sends', () => {
  const send = async () => {
    fireEvent.change(await screen.findByLabelText('Message (anyone with this tag can read it)'), {
      target: { value: 'I have your dog' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send to the owner' }));
  };

  it('reads the board again, not the card, so the message appears and no scan is recorded', async () => {
    api.publicCard.mockResolvedValueOnce(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [{ kind: 'finder', at: AT, message: 'I have your dog' }],
    });
    await send();
    expect(await screen.findByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(await screen.findByText('A finder')).toBeTruthy();
    expect(screen.getByText('I have your dog')).toBeTruthy();
    expect(screen.getByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(api.publicBoard).toHaveBeenCalledTimes(1);
    expect(api.publicCard).toHaveBeenCalledTimes(1);
  });

  it('a failed fetch keeps the page and "Sent" as they were, with no error', async () => {
    api.publicCard.mockResolvedValueOnce(
      card({ board: [{ kind: 'household', at: AT, message: 'Call us' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    mount();
    api.publicBoard.mockRejectedValue(new EmergencyError('offline'));
    await send();
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalledTimes(1));
    expect(api.publicCard).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(screen.queryByText('This could not be loaded.')).toBeNull();
    expect(screen.getByText('Call us')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Momo' })).toBeTruthy();
  });

  it('on the desktop tier the board panel scrolls to its end after the refetch (F13-36)', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 860px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(777);
    api.publicCard.mockResolvedValueOnce(
      card({ board: [{ kind: 'household', at: AT, message: 'Call us' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    const { container } = mount();
    await screen.findByText('Call us');
    const panel = container.querySelector('[data-area="board"]') as HTMLElement;
    expect(panel.scrollTop).toBe(0);
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: AT, message: 'Call us' },
        { kind: 'finder', at: AT, message: 'I have your dog' },
      ],
    });
    await send();
    await screen.findByText('I have your dog');
    await waitFor(() => expect(panel.scrollTop).toBe(777));
    vi.restoreAllMocks();
  });

  it('shows the load-failed banner only when there is no data at all', async () => {
    api.publicCard.mockRejectedValue(new EmergencyError('offline'));
    mount();
    expect(await screen.findByText('This could not be loaded.')).toBeTruthy();
  });
});

describe('after sending, the finder can send again', () => {
  const type = (text: string) =>
    fireEvent.change(screen.getByLabelText('Message (anyone with this tag can read it)'), {
      target: { value: text },
    });

  it('shows the check-back line and Send another message; Send another clears the form and focuses the message', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    type('I have your dog');
    fireEvent.change(screen.getByLabelText('Your phone or email (optional)'), {
      target: { value: '+1 555 0100' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send to the owner' }));
    expect(await screen.findByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(
      screen.getByText(
        'The owner may answer on this page. Keep it open, or scan the tag again later.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send to the owner' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send another message' }));
    const box = (await screen.findByLabelText(
      'Message (anyone with this tag can read it)',
    )) as HTMLTextAreaElement;
    expect(box.value).toBe('');
    expect(
      (screen.getByLabelText('Your phone or email (optional)') as HTMLInputElement).value,
    ).toBe('');
    expect(screen.queryByText('Sent. Thank you for helping.')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(box));
    api.sendReply.mockRejectedValue(new EmergencyError('rateLimited'));
    type('Second');
    fireEvent.click(screen.getByRole('button', { name: 'Send to the owner' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('moves focus to the Sent line after a send', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    type('I have your dog');
    fireEvent.click(screen.getByRole('button', { name: 'Send to the owner' }));
    const line = await screen.findByText('Sent. Thank you for helping.');
    await waitFor(() => expect(document.activeElement).toBe(line));
  });

  it("does not announce 'new message' for the finder's own message", async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [{ kind: 'finder', at: new Date().toISOString(), message: 'I have your dog' }],
    });
    type('I have your dog');
    fireEvent.click(screen.getByRole('button', { name: 'Send to the owner' }));
    expect((await screen.findAllByText('I have your dog')).length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 400));
    expect(
      screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board'),
    ).toBe(false);
  });
});

describe('the board refreshes while the page is open (QA-53 b)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const visibility = (state: 'visible' | 'hidden') =>
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);

  it('reads the board 30 s after the card (seeded, not at once), then every 30 s, never the card', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    await advance(20_000);
    expect(api.publicBoard).not.toHaveBeenCalled();
    await advance(11_000);
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalledTimes(1));
    await advance(30_000);
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalledTimes(2));
    expect(api.publicCard).toHaveBeenCalledTimes(1);
    expect(api.publicBoard).toHaveBeenCalledWith('tok');
  });

  it('does not read while the page is hidden', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    visibility('hidden');
    await advance(95_000);
    expect(api.publicBoard).not.toHaveBeenCalled();
  });

  it('shows a new entry and announces it; the announcement clears after 5 s', async () => {
    // DEF-028: this clock moves only when the test moves it (the describe's clock also follows the
    // wall clock), so "still announced" and "cleared after 5 s" hold however slow the machine is.
    vi.useRealTimers();
    vi.useFakeTimers();
    // One act per timer slice, as the browser runs each timer as its own task.
    const slices = async (steps: number[]) => {
      for (const ms of steps) await advance(ms);
    };
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: '2026-12-05T10:00:00.000Z', message: 'Call us' }] }),
    );
    mount();
    await slices([0, 0, 0]);
    expect(screen.getByText('Call us')).toBeTruthy();
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: '2026-12-05T10:00:00.000Z', message: 'Call us' },
        { kind: 'household', at: '2026-12-05T10:01:00.000Z', message: 'We are on our way' },
      ],
    });
    await advance(31_000);
    await slices([0, 0, 50, 50, 50]);
    expect(screen.getByText('We are on our way')).toBeTruthy();
    expect(
      screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board'),
    ).toBe(true);
    await advance(5_100);
    expect(
      screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board'),
    ).toBe(false);
  });

  it('announces a newer entry at the 50-entry cap, where the count does not change', async () => {
    const at = (i: number) => new Date(Date.UTC(2026, 11, 5, 10, i)).toISOString();
    const fifty = (from: number) =>
      Array.from({ length: 50 }, (_, i) => ({
        kind: 'finder' as const,
        at: at(from + i),
        message: `m${from + i}`,
      }));
    api.publicCard.mockResolvedValue(card({ board: fifty(0) }));
    mount();
    await screen.findByText('m49');
    api.publicBoard.mockResolvedValue({ isLost: false, board: fifty(1) });
    await advance(31_000);
    expect(await screen.findByText('m50')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board'),
      ).toBe(true),
    );
  });

  it('announces the first message of an empty board, where the Messages card appears with it', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [{ kind: 'household', at: AT, message: 'Call us' }],
    });
    await advance(31_000);
    expect(await screen.findByText('Call us')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board'),
      ).toBe(true),
    );
  });

  it('does not announce when the board did not change', async () => {
    const board = [{ kind: 'household' as const, at: AT, message: 'Call us' }];
    api.publicCard.mockResolvedValue(card({ board }));
    mount();
    await screen.findByText('Call us');
    api.publicBoard.mockResolvedValue({ isLost: false, board });
    await advance(31_000);
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalled());
    expect(screen.getAllByRole('status').some((e) => e.textContent !== '')).toBe(false);
  });

  it('a refresh that turns isLost off removes the lost banner; one that turns it on shows it', async () => {
    api.publicCard.mockResolvedValue(
      card({ isLost: true, lostSince: '2026-12-01T00:00:00.000Z', lostMessage: 'Please call' }),
    );
    mount();
    expect(await screen.findByText('Please call')).toBeTruthy();
    api.publicBoard.mockResolvedValue({ isLost: false, board: [] });
    await advance(31_000);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.queryByText('Please call')).toBeNull();
    api.publicBoard.mockResolvedValue({
      isLost: true,
      board: [],
      lostSince: '2026-12-05T00:00:00.000Z',
      lostMessage: 'Lost again',
    });
    await advance(31_000);
    expect(await screen.findByText('Lost again')).toBeTruthy();
  });

  it('a 404 shows the Gone state', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    api.publicBoard.mockResolvedValue(null);
    await advance(31_000);
    expect(await screen.findByText('This link is no longer active.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Momo' })).toBeNull();
  });

  it('a 404 while the form holds text keeps the form and the text, says so and disables Send', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    const box = (await screen.findByLabelText(
      'Message (anyone with this tag can read it)',
    )) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'I found your dog near the park' } });
    api.publicBoard.mockResolvedValue(null);
    await advance(31_000);
    expect(await screen.findByText('This link is no longer active.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Momo' })).toBeTruthy();
    expect(box.value).toBe('I found your dog near the park');
    expect(
      (screen.getByRole('button', { name: 'Send to the owner' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(api.sendReply).not.toHaveBeenCalled();
  });

  it('another error changes nothing and shows nothing', async () => {
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: AT, message: 'Call us' }] }),
    );
    mount();
    await screen.findByText('Call us');
    api.publicBoard.mockRejectedValue(new EmergencyError('rateLimited'));
    await advance(31_000);
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalled());
    expect(screen.getByText('Call us')).toBeTruthy();
    expect(screen.queryByText('This could not be loaded.')).toBeNull();
    expect(screen.queryByText('This link is no longer active.')).toBeNull();
  });

  describe('on the desktop tier', () => {
    const scroller = (panel: HTMLElement, top: number) => {
      Object.defineProperty(panel, 'scrollHeight', { configurable: true, get: () => 1000 });
      Object.defineProperty(panel, 'clientHeight', { configurable: true, get: () => 400 });
      panel.scrollTop = top;
      fireEvent.scroll(panel);
    };
    const two = {
      isLost: false,
      board: [
        { kind: 'household' as const, at: '2026-12-05T10:00:00.000Z', message: 'Call us' },
        { kind: 'finder' as const, at: '2026-12-05T10:02:00.000Z', message: 'On my way' },
      ],
    };
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('min-width: 860px'),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    });

    it('follows a new entry when the panel was within 24 px of its end', async () => {
      api.publicCard.mockResolvedValue(
        card({
          board: [{ kind: 'household', at: '2026-12-05T10:00:00.000Z', message: 'Call us' }],
        }),
      );
      const { container } = mount();
      await screen.findByText('Call us');
      const panel = container.querySelector('[data-area="board"]') as HTMLElement;
      scroller(panel, 580);
      api.publicBoard.mockResolvedValue(two);
      await advance(31_000);
      await screen.findByText('On my way');
      await waitFor(() => expect(panel.scrollTop).toBe(1000));
    });

    it('keeps its position when the finder had scrolled up', async () => {
      api.publicCard.mockResolvedValue(
        card({
          board: [{ kind: 'household', at: '2026-12-05T10:00:00.000Z', message: 'Call us' }],
        }),
      );
      const { container } = mount();
      await screen.findByText('Call us');
      const panel = container.querySelector('[data-area="board"]') as HTMLElement;
      scroller(panel, 100);
      api.publicBoard.mockResolvedValue(two);
      await advance(31_000);
      await screen.findByText('On my way');
      expect(panel.scrollTop).toBe(100);
    });
  });
});

describe("the live region and the finder's own message (DIS-petcare-018)", () => {
  const type = (label: string, text: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  const MESSAGE = 'Message (anyone with this tag can read it)';
  const CONTACT = 'Your phone or email (optional)';
  const sendButton = () => screen.getByRole('button', { name: 'Send to the owner' });
  const announced = () =>
    screen.getAllByRole('status').some((e) => e.textContent === 'New message on the board');
  const refocus = async () => {
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
  };
  const T0 = '2026-12-05T10:00:00.000Z';
  const T1 = '2026-12-05T10:01:00.000Z';
  const T2 = '2026-12-05T10:02:00.000Z';

  it('renders the live region while the board is empty, and keeps the same element when the first entry comes', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    const { container } = mount();
    await screen.findByRole('heading', { name: 'Momo' });
    const region = container.querySelector('p.vh[role="status"]');
    expect(region).not.toBeNull();
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [{ kind: 'household', at: T1, message: 'Call us' }],
    });
    await refocus();
    await screen.findByText('Call us');
    expect(container.querySelector('p.vh[role="status"]')).toBe(region);
    await waitFor(() => expect(region?.textContent).toBe('New message on the board'));
  });

  it("is silent for the finder's own message alone", async () => {
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: T0, message: 'Hi' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByText('Hi');
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: T0, message: 'Hi' },
        { kind: 'finder', at: T1, message: 'I have your dog' },
      ],
    });
    type(MESSAGE, 'I have your dog\n');
    fireEvent.click(sendButton());
    await screen.findByText('A finder');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(announced()).toBe(false);
  });

  it("announces a household note that arrives in the same refresh as the finder's message", async () => {
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: T0, message: 'Hi' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByText('Hi');
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: T0, message: 'Hi' },
        { kind: 'finder', at: T1, message: 'I have your dog' },
        { kind: 'household', at: T2, message: 'We are coming' },
      ],
    });
    type(MESSAGE, 'I have your dog');
    fireEvent.click(sendButton());
    await screen.findByText('We are coming');
    await waitFor(() => expect(announced()).toBe(true));
  });

  it('a contact-only send does not silence a later entry from someone else', async () => {
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: T0, message: 'Hi' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByText('Hi');
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: T0, message: 'Hi' },
        { kind: 'household', at: T1, message: 'We are coming' },
      ],
    });
    type(CONTACT, '+1 555 0100');
    fireEvent.click(sendButton());
    await screen.findByText('We are coming');
    await waitFor(() => expect(announced()).toBe(true));
  });

  it('a second new entry within the 5 s resets the region first, so it is read again', async () => {
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'household', at: T0, message: 'Hi' }] }),
    );
    const { container } = mount();
    await screen.findByText('Hi');
    // DEF-049: the clock is frozen from here, so "within the 5 s" holds however slow the machine is;
    // each step moves it on by hand, well inside the window.
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // One act per timer slice, as the browser runs each timer as its own task: one act around the
    // whole step would batch "empty the region" and "fill it" into one render.
    const step = async () => {
      for (const ms of [0, 0, 50, 50, 50, 50]) await act(() => vi.advanceTimersByTimeAsync(ms));
    };
    const region = container.querySelector('p.vh[role="status"]') as HTMLElement;
    const seen: string[] = [];
    new MutationObserver(() => seen.push(region.textContent ?? '')).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: T0, message: 'Hi' },
        { kind: 'household', at: T1, message: 'One' },
      ],
    });
    await refocus();
    await step();
    expect(region.textContent).toBe('New message on the board');
    api.publicBoard.mockResolvedValue({
      isLost: false,
      board: [
        { kind: 'household', at: T0, message: 'Hi' },
        { kind: 'household', at: T1, message: 'One' },
        { kind: 'household', at: T2, message: 'Two' },
      ],
    });
    await refocus();
    await step();
    expect(screen.getByText('Two')).toBeTruthy();
    expect(seen.filter((x) => x !== '')).toHaveLength(2);
    expect(seen.slice(0, seen.indexOf('', 1) + 1)).toContain('');
    expect(region.textContent).toBe('New message on the board');
  });

  it('reads the board on window focus, and still reads the card once', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    expect(api.publicBoard).not.toHaveBeenCalled();
    await refocus();
    await waitFor(() => expect(api.publicBoard).toHaveBeenCalledTimes(1));
    expect(api.publicCard).toHaveBeenCalledTimes(1);
  });

  it('a 404 with only contact typed keeps the form, and Send points at the notice', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    type(CONTACT, '+1 555 0100');
    api.publicBoard.mockResolvedValue(null);
    await refocus();
    const notice = await screen.findByText('This link is no longer active.');
    expect(screen.getByRole('heading', { name: 'Momo' })).toBeTruthy();
    const button = sendButton() as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(notice.closest('[role="status"]')?.id).toBe(button.getAttribute('aria-describedby'));
  });

  it('a 429 and then a 404 clears the stale error and disables Share my location (D-4)', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    api.sendReply.mockRejectedValue(new EmergencyError('rateLimited'));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    type(MESSAGE, 'I have your dog');
    fireEvent.click(sendButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many messages/);
    api.publicBoard.mockResolvedValue(null);
    await refocus();
    await screen.findByText('This link is no longer active.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Too many messages/)).toBeNull();
    expect(
      (screen.getByRole('button', { name: 'Share my location' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((sendButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('a 404 with only a location shared goes to the Gone page (a location is not typed text)', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 1, longitude: 2, accuracy: 10 } }),
      },
    });
    api.publicCard.mockResolvedValue(card({ board: [] }));
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    fireEvent.click(screen.getByRole('button', { name: /Share my location/ }));
    await screen.findByText(/Location added/);
    api.publicBoard.mockResolvedValue(null);
    await refocus();
    expect(await screen.findByText('This link is no longer active.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Momo' })).toBeNull();
  });

  it('a 404 right after a send goes to the Gone page: sent text is not unsent text', async () => {
    api.publicCard.mockResolvedValue(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    await screen.findByRole('heading', { name: 'Momo' });
    api.publicBoard.mockResolvedValue(null);
    type(MESSAGE, 'I have your dog');
    fireEvent.click(sendButton());
    expect(await screen.findByText('This link is no longer active.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Momo' })).toBeNull();
  });
});
