// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmergencyError } from '../../../application/ports/emergency-api';
import type { PublicEmergencyCard } from '../../../application/ports/emergency-api';
import type { Services } from '../../../application/services';
import { ServicesProvider } from '../../shared/services-context';
import { PublicEmergencyPage } from '../PublicEmergencyPage';

// QA-50 (b), DIS-petcare-013: the public Messages card (S-04).
afterEach(cleanup);

const api = { publicCard: vi.fn(), sendReply: vi.fn() };
const AT = new Date().toISOString();

beforeEach(() => {
  api.publicCard.mockReset();
  api.sendReply.mockReset();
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
  const client = new QueryClient();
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

  it('fetches the card again, so the message appears (and the card, if it was absent)', async () => {
    api.publicCard.mockResolvedValueOnce(card({ board: [] }));
    api.sendReply.mockResolvedValue(undefined);
    mount();
    api.publicCard.mockResolvedValue(
      card({ board: [{ kind: 'finder', at: AT, message: 'I have your dog' }] }),
    );
    await send();
    expect(await screen.findByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(await screen.findByText('A finder')).toBeTruthy();
    expect(screen.getByText('I have your dog')).toBeTruthy();
    expect(screen.getByText('Sent. Thank you for helping.')).toBeTruthy();
    expect(api.publicCard).toHaveBeenCalledTimes(2);
  });

  it('a failed fetch keeps the page and "Sent" as they were, with no error', async () => {
    api.publicCard.mockResolvedValueOnce(
      card({ board: [{ kind: 'household', at: AT, message: 'Call us' }] }),
    );
    api.sendReply.mockResolvedValue(undefined);
    mount();
    api.publicCard.mockRejectedValue(new EmergencyError('offline'));
    await send();
    await waitFor(() => expect(api.publicCard).toHaveBeenCalledTimes(2));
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
    api.publicCard.mockResolvedValue(
      card({
        board: [
          { kind: 'household', at: AT, message: 'Call us' },
          { kind: 'finder', at: AT, message: 'I have your dog' },
        ],
      }),
    );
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
