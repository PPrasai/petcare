// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '@petcare/domain';
import type { StoredRecord } from '../../../application/ports/record-store';
import type { Services } from '../../../application/services';
import type { MessageKey } from '../../../i18n/en';
import { t } from '../../../i18n/t';
import { useSessionStore } from '../../../state/session';
import { EmergencyPanel } from '../../emergency/EmergencyPanel';
import { ServicesProvider } from '../services-context';
import { useToastStore } from '../toast';

// QA-63 (SPEC-petcare-003 5.9.5 and 5.9.6, P1-5.5 and P1-6.5): a write that rejects is never silent.
// The file is table-driven: each row is one local write call site with a service whose write
// rejects, and says what the user then sees. P1-5 made the table and its two lost-mode rows; P1-6
// adds a row per remaining call site to ROWS (R-PR1-29): each row names the message key it
// expects, and may add `nothingWritten` to assert that its store holds no new or changed record.
//
// A row runs after the shared setup below. It mounts what it tests, performs the action, and checks
// its message with `inlineFailure` (a form that stays open with its values) or `toastFailure`. The
// shared afterEach then checks that nothing was left as an unhandled rejection.

interface Row {
  /** The call site, as the spec names it. */
  site: string;
  /** The message key the row expects to see (`form.saveFailed`, `wizard.saveFailed`, ...). */
  message: MessageKey;
  /** Mounts, acts, and checks the message with `inlineFailure(scope, message)` or `toastFailure(message)`. */
  run: (message: MessageKey) => Promise<void>;
  /** Asserts the store holds no new or changed record; runs after `run`. Omit when the service is a rejecting mock. */
  nothingWritten?: () => Promise<void> | void;
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
beforeEach(() => {
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  useToastStore.getState().dismiss();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(async () => {
  cleanup();
  // An unhandled rejection is reported after the microtasks that follow it have run.
  await new Promise((done) => setTimeout(done, 25));
  process.off('unhandledRejection', onUnhandled);
  expect(unhandled, 'a rejected write was left unhandled').toEqual([]);
});

/** The inline message of a form that stays open: the row's message as an alert inside `scope`. */
async function inlineFailure(scope: HTMLElement, key: MessageKey) {
  const alert = await within(scope).findByRole('alert');
  expect(alert.textContent).toBe(t(key));
}

/** The row's message as the toast. */
async function toastFailure(key: MessageKey) {
  await waitFor(() => expect(useToastStore.getState().message).toBe(t(key)));
}

// ---- The two lost-mode writes of S-33 (P1-5.5) -----------------------------------------------

const pet = {
  id: 'p1',
  type: 'pet',
  householdId: 'h1',
  version: 1,
  createdBy: 'u1',
  data: { name: 'Momo', species: 'dog' },
} as unknown as StoredRecord;

function mountEmergency(lost: boolean, emergency: Record<string, unknown>) {
  useSessionStore
    .getState()
    .setSignedIn(
      { id: 'u1', name: 'Alex', email: 'a@example.test' },
      [{ id: 'h1', name: 'Home', role: 'owner' }],
      DEFAULT_PREFERENCES,
    );
  useSessionStore.getState().setActiveHousehold('h1');
  const card = {
    id: 'c1',
    type: 'emergencyCard',
    householdId: 'h1',
    version: 1,
    createdBy: 'u1',
    data: { petId: 'p1', isLost: lost, lostSince: '2026-12-01T10:00:00Z', visibleFields: ['name'] },
  } as unknown as StoredRecord;
  const api = {
    get: async () => card,
    getLink: async () => ({ url: 'https://app.test/e/tag', createdAt: '2026-12-01T10:00:00Z' }),
    listActivity: async () => ({ scanCount: 0, scans: [], replies: [], notes: [] }),
    ...emergency,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

const ROWS: Row[] = [
  {
    site: 'EmergencyPanel: LostSheet markLost',
    message: 'form.saveFailed',
    run: async (message) => {
      const markLost = vi.fn().mockRejectedValue(new Error('store'));
      mountEmergency(false, { markLost });
      fireEvent.click(await screen.findByRole('button', { name: 'Mark Momo as lost' }));
      const sheet = await screen.findByRole('dialog', { name: 'Mark Momo as lost' });
      fireEvent.change(within(sheet).getByLabelText('Message for a finder'), {
        target: { value: 'Please call me' },
      });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Mark as lost' }));
      await inlineFailure(sheet, message);
      expect(markLost).toHaveBeenCalledWith('h1', 'p1', 'Please call me');
      // The sheet stays open and keeps the typed message; no success toast.
      expect(sheet.hasAttribute('open')).toBe(true);
      expect((within(sheet).getByLabelText('Message for a finder') as HTMLInputElement).value).toBe(
        'Please call me',
      );
      expect(useToastStore.getState().message).toBeNull();
    },
  },
  {
    site: 'EmergencyPanel: Turn off lost mode markFound',
    message: 'form.saveFailed',
    run: async (message) => {
      const markFound = vi.fn().mockRejectedValue(new Error('store'));
      mountEmergency(true, { markFound });
      await screen.findByTestId('emergency-link'); // a link exists, so a success would open the dialog
      fireEvent.click(screen.getByRole('button', { name: 'Turn off lost mode' }));
      await toastFailure(message);
      expect(markFound).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Turn off lost mode' })).toBeTruthy();
      expect(screen.queryByRole('dialog', { name: 'Momo is home!' })).toBeNull();
    },
  },
];

describe('a failed local write speaks (QA-63)', () => {
  it.each(ROWS)('$site', async ({ message, run, nothingWritten }) => {
    await run(message);
    await nothingWritten?.();
  });
});
