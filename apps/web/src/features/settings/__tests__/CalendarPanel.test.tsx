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

describe('CalendarRow focus return (DEF-034)', () => {
  it('gives focus back to the switch when the link sheet closes', async () => {
    mount();
    const sw = await screen.findByRole('switch');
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
});
