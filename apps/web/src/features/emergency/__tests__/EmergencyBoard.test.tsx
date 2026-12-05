// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import { EmergencyError } from '../../../application/ports/emergency-api';
import type { EmergencyActivity as Activity } from '../../../application/ports/emergency-api';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';
import { EmergencyActivity, useComposerDrafts } from '../EmergencyActivity';

// QA-50 (b), DIS-petcare-013: the composer, household notes and Hide/Show on S-33.
afterEach(cleanup);

const NOW = new Date().toISOString();
const reply = (id: string, over: Partial<Activity['replies'][number]> = {}) => ({
  id,
  at: NOW,
  message: 'Found near the park',
  contact: null,
  location: null,
  hidden: false,
  ...over,
});
const base = (over: Partial<Activity> = {}): Activity => ({
  scanCount: 3,
  scans: [],
  replies: [],
  notes: [],
  ...over,
});

const api = {
  listActivity: vi.fn(),
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  hideReply: vi.fn(),
  showReply: vi.fn(),
  markSeen: vi.fn().mockResolvedValue(undefined),
};

/** What EmergencyPanel does: the drafts live above the activity panel, which may remount. */
function Host({ wide, shown = true }: { wide: boolean; shown?: boolean }) {
  const drafts = useComposerDrafts();
  return shown ? (
    <EmergencyActivity cardId="c1" wide={wide} drafts={drafts} newSince={null} />
  ) : null;
}

function tree(
  wide: boolean,
  shown = true,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return (
    <QueryClientProvider client={client}>
      <ServicesProvider value={{ emergency: api } as unknown as Services}>
        <Host wide={wide} shown={shown} />
      </ServicesProvider>
    </QueryClientProvider>
  );
}

function mount(wide = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(tree(wide, true, client));
  return { invalidate };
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

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.markSeen.mockResolvedValue(undefined);
  api.listActivity.mockResolvedValue(base());
  useToastStore.getState().dismiss();
  signIn('owner');
});

const box = () => screen.getByLabelText('Leave a message for finders') as HTMLTextAreaElement;
const post = () => fireEvent.click(screen.getByRole('button', { name: 'Post' }));
const toast = () => useToastStore.getState().message;
const activityKey = (invalidate: ReturnType<typeof mount>['invalidate']) =>
  invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));

describe('the composer', () => {
  it('refuses an empty or blank message and sends nothing', async () => {
    mount();
    await screen.findByText('No one has opened the tag yet.');
    post();
    expect(screen.getByRole('alert').textContent).toBe('Write a message first.');
    fireEvent.change(box(), { target: { value: '   \n ' } });
    post();
    expect(screen.getByRole('alert').textContent).toBe('Write a message first.');
    expect(api.createNote).not.toHaveBeenCalled();
    expect(box().getAttribute('aria-describedby')).toContain(
      screen.getByText('Anyone with the tag can read this.').id,
    );
  });

  it('posts the trimmed text, clears the box, reloads the list and toasts', async () => {
    api.createNote.mockResolvedValue({ id: 'n1', at: NOW });
    const { invalidate } = mount();
    await screen.findByText('No one has opened the tag yet.');
    fireEvent.change(box(), { target: { value: '  Please call us  ' } });
    post();
    await waitFor(() => expect(box().value).toBe(''));
    expect(api.createNote).toHaveBeenCalledWith('c1', 'Please call us');
    expect(activityKey(invalidate)).toContain('["emergency-activity","c1"]');
    expect(toast()).toBe('Posted on the tag page');
  });

  it('shows the board-full message on a 409 and keeps the text', async () => {
    api.createNote.mockRejectedValue(new EmergencyError('boardFull'));
    mount();
    await screen.findByText('No one has opened the tag yet.');
    fireEvent.change(box(), { target: { value: 'Hello' } });
    post();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The tag page already has 50 messages from your household. Delete one to post another.',
    );
    expect(box().value).toBe('Hello');
  });

  it('keeps the text and shows a plain error on any other failure, offline included', async () => {
    api.createNote.mockRejectedValue(new EmergencyError('offline'));
    mount();
    await screen.findByText('No one has opened the tag yet.');
    fireEvent.change(box(), { target: { value: 'Hello' } });
    post();
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save. Try again.");
    expect(box().value).toBe('Hello');
  });

  it('returns focus to the box when Post fails and its error shows (P1-1.5)', async () => {
    api.createNote.mockRejectedValue(new EmergencyError('offline'));
    mount();
    await screen.findByText('No one has opened the tag yet.');
    fireEvent.change(box(), { target: { value: 'Hello' } });
    screen.getByRole('button', { name: 'Post' }).focus();
    post();
    await screen.findByRole('alert');
    await waitFor(() => expect(document.activeElement).toBe(box()));
  });

  it('returns focus to the box when the message is empty', async () => {
    mount();
    await screen.findByText('No one has opened the tag yet.');
    screen.getByRole('button', { name: 'Post' }).focus();
    post();
    expect(screen.getByRole('alert').textContent).toBe('Write a message first.');
    expect(document.activeElement).toBe(box());
  });

  it('on a 404 reloads the link and the activity, so the card goes with the link', async () => {
    api.createNote.mockRejectedValue(new EmergencyError('notFound'));
    const { invalidate } = mount();
    await screen.findByText('No one has opened the tag yet.');
    fireEvent.change(box(), { target: { value: 'Hello' } });
    post();
    await waitFor(() => expect(activityKey(invalidate)).toContain('["emergency-link","c1"]'));
    expect(activityKey(invalidate)).toContain('["emergency-activity","c1"]');
  });

  it('counts characters from 400', async () => {
    mount();
    await screen.findByText('No one has opened the tag yet.');
    expect(screen.queryByText(/\/500$/)).toBeNull();
    fireEvent.change(box(), { target: { value: 'x'.repeat(400) } });
    expect(screen.getByText('400/500')).toBeTruthy();
  });

  it('keeps the typed text and the error when the activity panel remounts (P1-1.5)', async () => {
    api.createNote.mockRejectedValue(new EmergencyError('boardFull'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(tree(false, true, client));
    await screen.findByLabelText('Leave a message for finders');
    fireEvent.change(box(), { target: { value: 'Typed before resize' } });
    expect((box() as HTMLElement).dataset.focus).toBe('composer');
    post();
    await screen.findByRole('alert');
    view.rerender(tree(false, false, client));
    expect(screen.queryByLabelText('Leave a message for finders')).toBeNull();
    view.rerender(tree(false, true, client));
    expect(
      ((await screen.findByLabelText('Leave a message for finders')) as HTMLTextAreaElement).value,
    ).toBe('Typed before resize');
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('is there for a caretaker', async () => {
    signIn('caretaker');
    mount();
    expect(await screen.findByLabelText('Leave a message for finders')).toBeTruthy();
  });

  it('is there while loading, after a failed load and when empty', async () => {
    api.listActivity.mockReturnValue(new Promise(() => undefined));
    mount();
    expect(box()).toBeTruthy();
    expect(screen.getByText('Loading…')).toBeTruthy();
    cleanup();
    api.listActivity.mockRejectedValue(new EmergencyError('other'));
    mount();
    await screen.findByText('This could not be loaded.');
    expect(box()).toBeTruthy();
    cleanup();
    api.listActivity.mockResolvedValue(base());
    mount();
    await screen.findByText('No one has opened the tag yet.');
    expect(box()).toBeTruthy();
  });

  it('is not there for a viewer or in the demo', async () => {
    signIn('viewer');
    mount();
    await screen.findByText('No one has opened the tag yet.');
    expect(screen.queryByLabelText('Leave a message for finders')).toBeNull();
    cleanup();
    signIn('owner', true);
    mount();
    await screen.findByText('No one has opened the tag yet.');
    expect(screen.queryByLabelText('Leave a message for finders')).toBeNull();
  });
});

describe('household notes', () => {
  const note = { id: 'n1', at: NOW, message: 'Call us any time' };
  beforeEach(() => api.listActivity.mockResolvedValue(base({ notes: [note] })));

  it('lists a note with its Delete button, named for screen readers', async () => {
    mount();
    expect(await screen.findByText("Your household's message")).toBeTruthy();
    expect(screen.getByText('Call us any time')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: "Delete your household's message from Just now" }),
    ).toBeTruthy();
  });

  it('Delete calls the server at once, reloads and toasts', async () => {
    api.deleteNote.mockResolvedValue(undefined);
    const { invalidate } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /Delete your household/ }));
    await waitFor(() => expect(toast()).toBe('Message deleted'));
    expect(api.deleteNote).toHaveBeenCalledWith('c1', 'n1');
    expect(activityKey(invalidate)).toContain('["emergency-activity","c1"]');
  });

  it('is disabled while the request runs', async () => {
    let finish: () => void = () => undefined;
    api.deleteNote.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    mount();
    const button = await screen.findByRole('button', { name: /Delete your household/ });
    fireEvent.click(button);
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    finish();
    await waitFor(() => expect(toast()).toBe('Message deleted'));
  });

  it('a 404 only reloads: no toast', async () => {
    api.deleteNote.mockRejectedValue(new EmergencyError('notFound'));
    const { invalidate } = mount();
    fireEvent.click(await screen.findByRole('button', { name: /Delete your household/ }));
    await waitFor(() => expect(activityKey(invalidate)).toContain('["emergency-activity","c1"]'));
    expect(toast()).toBeNull();
  });

  it('another error, offline included, toasts and the note stays', async () => {
    api.deleteNote.mockRejectedValue(new EmergencyError('offline'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Delete your household/ }));
    await waitFor(() => expect(toast()).toBe("Couldn't save. Try again."));
    expect(screen.getByText('Call us any time')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: /Delete your household/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('a viewer sees the note but no button, and no Hide or Show either', async () => {
    signIn('viewer');
    api.listActivity.mockResolvedValue(
      base({ notes: [note], replies: [reply('r1'), reply('r2', { hidden: true })] }),
    );
    mount();
    await screen.findByText('Call us any time');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Hidden')).toBeTruthy();
  });

  it('a caretaker can delete', async () => {
    signIn('caretaker');
    mount();
    expect(await screen.findByRole('button', { name: /Delete your household/ })).toBeTruthy();
  });
});

describe('Hide and Show', () => {
  it('Hide calls PUT, toasts and reloads; the pill follows the data', async () => {
    api.listActivity.mockResolvedValueOnce(base({ replies: [reply('r1')] }));
    api.hideReply.mockResolvedValue(undefined);
    mount();
    expect(screen.queryByText('Hidden')).toBeNull();
    api.listActivity.mockResolvedValue(base({ replies: [reply('r1', { hidden: true })] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Hide from the tag page' }));
    await waitFor(() => expect(toast()).toBe('Hidden from the tag page'));
    expect(api.hideReply).toHaveBeenCalledWith('c1', 'r1');
    expect(await screen.findByText('Hidden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show on the tag page' })).toBeTruthy();
  });

  it('Show calls DELETE, toasts and the pill goes', async () => {
    api.listActivity.mockResolvedValueOnce(base({ replies: [reply('r1', { hidden: true })] }));
    api.showReply.mockResolvedValue(undefined);
    mount();
    api.listActivity.mockResolvedValue(base({ replies: [reply('r1')] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show on the tag page' }));
    await waitFor(() => expect(toast()).toBe('Shown on the tag page again'));
    expect(api.showReply).toHaveBeenCalledWith('c1', 'r1');
    await waitFor(() => expect(screen.queryByText('Hidden')).toBeNull());
  });

  it('an error toasts and changes nothing', async () => {
    api.listActivity.mockResolvedValue(base({ replies: [reply('r1')] }));
    api.hideReply.mockRejectedValue(new EmergencyError('notFound'));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide from the tag page' }));
    await waitFor(() => expect(toast()).toBe("Couldn't save. Try again."));
    expect(screen.queryByText('Hidden')).toBeNull();
  });

  it('a reply without a message has no Hide or Show and no pill, hidden or not (Reply stays)', async () => {
    api.listActivity.mockResolvedValue(
      base({
        replies: [
          reply('r1', { message: null, contact: '+1 555 0100', hidden: true }),
          reply('r2', { message: null, contact: 'a@b.test' }),
        ],
      }),
    );
    mount();
    await screen.findByText('+1 555 0100');
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(screen.queryByRole('button', { name: /(Hide from|Show on) the tag page/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Reply on the tag page' })).toHaveLength(2);
  });
});

describe('Show all', () => {
  it('counts notes, scans and replies together: 10 first, the rest behind it', async () => {
    const at = (i: number) => new Date(Date.now() - i * 60_000).toISOString();
    api.listActivity.mockResolvedValue(
      base({
        notes: [0, 1, 2, 3].map((i) => ({ id: `n${i}`, at: at(i), message: `Note ${i}` })),
        scans: [4, 5, 6, 7].map((i) => ({ at: at(i), device: 'iphone' as const })),
        replies: [8, 9, 10, 11].map((i) => reply(`r${i}`, { at: at(i) })),
      }),
    );
    mount();
    const shown = await screen.findByTestId('emergency-activity');
    expect(within(shown).getAllByRole('listitem')).toHaveLength(10);
    const rest = screen.getByText('Show all').closest('details') as HTMLDetailsElement;
    rest.open = true;
    fireEvent(rest, new Event('toggle'));
    expect(rest).toBeTruthy();
    expect(within(rest as HTMLElement).getAllByRole('listitem')).toHaveLength(2);
  });
});
