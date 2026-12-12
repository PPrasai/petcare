// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { Services } from '../../../application/services';
import { useSessionStore } from '../../../state/session';
import { ServicesProvider } from '../../shared/services-context';
import { CalendarRow } from '../CalendarPanel';

// DEF-034 (SPEC-petcare-003 5.10.6 S5-6, AC-085): the calendar link sheet gives focus back.
afterEach(cleanup);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    // A browser drops focus to body when the dialog that held it closes (nothing to restore to).
    if (this.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

let exists = false;
const account = {
  calendarLink: vi.fn(() => Promise.resolve(exists ? { exists: true } : { exists: false })),
  createCalendarLink: vi.fn(() => {
    // Chromium blurs a focused button once it is disabled; the switch is disabled while busy.
    (document.activeElement as HTMLElement | null)?.blur();
    exists = true;
    return Promise.resolve({ url: 'https://example.test/cal/abc' });
  }),
  revokeCalendarLink: vi.fn(() => {
    exists = false;
    return Promise.resolve();
  }),
};

beforeEach(() => {
  exists = false;
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider value={{ account } as unknown as Services}>
        <CalendarRow demoNoteId="demo-note" />
      </ServicesProvider>
    </QueryClientProvider>,
  );

const toggle = () => screen.getByRole('switch', { name: 'Calendar feed' });

describe('CalendarRow while the feed state loads (DEF-051)', () => {
  it('keeps the switch busy and disabled until the feed state is known', async () => {
    let answer: (v: { exists: boolean }) => void = () => {};
    account.calendarLink.mockImplementationOnce(
      () => new Promise<{ exists: boolean }>((resolve) => (answer = resolve)),
    );
    mount();
    const sw = (await screen.findByRole('switch')) as HTMLButtonElement;
    // An "off" that is only the loading state must not be tappable: a tap would act on the wrong state.
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute('aria-busy')).toBe('true');
    act(() => answer({ exists: true }));
    await waitFor(() => expect(sw.disabled).toBe(false));
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.getAttribute('aria-busy')).toBeNull();
  });
});

describe('CalendarRow focus return (DEF-034)', () => {
  it('gives focus back to the switch when the link sheet closes', async () => {
    mount();
    const sw = await screen.findByRole('switch');
    // The switch waits for the feed state (DEF-051).
    await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false));
    sw.focus();
    fireEvent.click(sw);
    const dialog = await waitFor(() => {
      const d = document.querySelector('dialog[open]');
      expect(d).not.toBeNull();
      return d as HTMLDialogElement;
    });
    await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false));
    act(() => dialog.close());
    await waitFor(() => expect(document.activeElement).toBe(toggle()));
  });

  it('gives focus back to the switch when the turn-off dialog closes', async () => {
    exists = true;
    mount();
    const sw = await screen.findByRole('switch');
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'));
    sw.focus();
    fireEvent.click(sw);
    const dialog = await waitFor(() => {
      const d = document.querySelector('dialog[open]');
      expect(d).not.toBeNull();
      return d as HTMLDialogElement;
    });
    act(() => dialog.close());
    await waitFor(() => expect(document.activeElement).toBe(toggle()));
  });

  // jsdom has no inertness: model the browser, where everything outside an open modal dialog ignores focus().
  describe('with the page inert behind the open dialog', () => {
    let realFocus: typeof HTMLElement.prototype.focus;
    beforeEach(() => {
      realFocus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function focus(this: HTMLElement, ...args) {
        const open = document.querySelector('dialog[open]');
        if (open && !open.contains(this)) return;
        realFocus.apply(this, args);
      };
    });
    afterEach(() => {
      HTMLElement.prototype.focus = realFocus;
    });

    it.each([
      ['Done', () => screen.getByRole('button', { name: 'Done' })],
      ['the close button', () => screen.getByRole('button', { name: /^close$/i })],
    ])('leaves the switch focused after %s (DEF-035)', async (_name, button) => {
      mount();
      const sw = await screen.findByRole('switch');
      // The switch waits for the feed state (DEF-051).
      await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false));
      sw.focus();
      fireEvent.click(sw);
      await waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull());
      await waitFor(() => expect((sw as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(button());
      await waitFor(() => expect(document.querySelector('dialog[open]')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(toggle()));
    });
  });
});
