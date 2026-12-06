// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Services } from '../../../application/services';
import type { SyncProblemItem } from '../../../application/ports/sync-control';
import { t } from '../../../i18n/t';
import { useConnectivityStore } from '../../../state/connectivity';
import { ServicesProvider } from '../../shared/services-context';
import { useToastStore } from '../../shared/toast';

// QA-63 / P1-6.7 (SPEC-petcare-003 5.9.6): a sync run that adds rows to db.problems gives one toast
// with "See Sync"; rows that existed at mount give none; the start-up race (review R-PR1-28).
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

import { useRejectedToast } from '../use-rejected-toast';

const row = (id: number): SyncProblemItem => ({
  id,
  at: '2026-12-06T10:00:00Z',
  code: 'rejected',
  recordType: 'pet',
  recordId: `p${id}`,
  message: 'no',
});

let rows: SyncProblemItem[] = [];
const problems = vi.fn(async () => rows);

function mount() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ServicesProvider value={{ sync: { problems } } as unknown as Services}>
      {children}
    </ServicesProvider>
  );
  return renderHook(() => useRejectedToast(), { wrapper });
}

/** One sync run: `syncing` goes true, then false, and the pending reads settle. */
async function run() {
  act(() => useConnectivityStore.getState().update({ syncing: true }));
  await act(async () => useConnectivityStore.getState().update({ syncing: false }));
}
const flush = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

beforeEach(() => {
  rows = [];
  navigate.mockReset();
  problems.mockClear();
  useConnectivityStore.getState().reset();
  useToastStore.getState().dismiss();
});
afterEach(cleanup);

describe('use-rejected-toast', () => {
  it('gives no toast for rows present at mount', async () => {
    rows = [row(1), row(2)];
    mount();
    await flush();
    await run();
    expect(useToastStore.getState().message).toBeNull();
  });

  it('gives one toast with See Sync for a run that adds one row, and See Sync goes to /sync', async () => {
    rows = [row(1)];
    mount();
    await flush();
    rows = [row(1), row(2)];
    await run();
    const toast = useToastStore.getState();
    expect(toast.message).toBe(t('sync.rejected'));
    expect(toast.action?.label).toBe('See Sync');
    toast.action?.run();
    expect(navigate).toHaveBeenCalledWith({ to: '/sync' });
  });

  it('gives one toast for a run that adds two rows, and none for the next run that adds none', async () => {
    mount();
    await flush();
    rows = [row(1), row(2)];
    await run();
    const serial = useToastStore.getState().serial;
    expect(useToastStore.getState().message).toBe(t('sync.rejected'));
    await run();
    expect(useToastStore.getState().serial).toBe(serial);
  });

  it('gives none for a run that adds no rows', async () => {
    rows = [row(1)];
    mount();
    await flush();
    await run();
    expect(useToastStore.getState().message).toBeNull();
  });

  it('toasts once for a run that ends before the mount-time read resolves (R-PR1-28)', async () => {
    const pending: Array<(v: SyncProblemItem[]) => void> = [];
    const deferred = () => new Promise<SyncProblemItem[]>((done) => pending.push(done));
    problems.mockImplementationOnce(deferred).mockImplementationOnce(deferred);
    mount();
    // A run ends and adds a row while the mount-time read is still pending.
    await run();
    // The mount-time read resolves first, already holding the new row: its mark must be discarded,
    // or the run's own read would see nothing new.
    await act(async () => pending[0]?.([row(1)]));
    await act(async () => pending[1]?.([row(1)]));
    await flush();
    expect(useToastStore.getState().message).toBe(t('sync.rejected'));
    const serial = useToastStore.getState().serial;
    await run();
    expect(useToastStore.getState().serial).toBe(serial);
  });

  it('waits for a showing Undo toast instead of replacing it (P16-06)', async () => {
    mount();
    await flush();
    const undo = vi.fn();
    act(() => useToastStore.getState().show('Deleted Rabies', { undo }));
    rows = [row(1)];
    await run();
    await flush();
    // The Undo toast is still the one on screen, with its Undo.
    expect(useToastStore.getState().message).toBe('Deleted Rabies');
    expect(useToastStore.getState().undo).toBe(undo);
    // It closes (Undo, or the timer), and the rejected toast follows.
    act(() => useToastStore.getState().dismiss());
    await flush();
    expect(useToastStore.getState().message).toBe(t('sync.rejected'));
    expect(useToastStore.getState().action?.label).toBe('See Sync');
  });

  it('shows nothing late when it unmounts while waiting', async () => {
    const view = mount();
    await flush();
    act(() => useToastStore.getState().show('Deleted Rabies', { undo: vi.fn() }));
    rows = [row(1)];
    await run();
    await flush();
    view.unmount();
    act(() => useToastStore.getState().dismiss());
    await flush();
    expect(useToastStore.getState().message).toBeNull();
  });
});
