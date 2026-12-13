// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Services } from '../../../application/services';
import type { ConflictItem } from '../../../application/ports/remote-api';
import { ServicesProvider } from '../../shared/services-context';
import { ConflictLine } from '../SyncPage';

afterEach(cleanup);

const item = (patch: Partial<ConflictItem> = {}): ConflictItem => ({
  id: 'c1',
  householdId: 'h1',
  recordType: 'pet',
  recordId: 'p1',
  field: 'breed',
  keptValue: 'Pug',
  replacedValue: 'Beagle',
  replacedBy: 'u1',
  winningBy: 'u2',
  reason: 'concurrentFieldEdit',
  createdAt: '2026-06-01T10:00:00Z',
  resolvedAt: null,
  ...patch,
});

function mount(conflict: ConflictItem, restorable: () => Promise<boolean>) {
  const conflicts = {
    canRestore: (c: ConflictItem) => c.field !== null && c.reason === 'concurrentFieldEdit',
    restorable: vi.fn(restorable),
    restoreValue: vi.fn(),
    dismiss: vi.fn(),
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider value={{ conflicts } as unknown as Services}>
        <ul>
          <ConflictLine conflict={conflict} onDone={vi.fn()} />
        </ul>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return conflicts;
}

const amountHalf = item({ recordType: 'mealPreset', field: 'quantity', replacedValue: 2 });

describe('F-04 the Restore button of a conflict line', () => {
  it('is there on the first render for a plain field, decided without a query', () => {
    const conflicts = mount(item(), () => Promise.resolve(true));
    expect(screen.getByRole('button', { name: /^Restore the replaced/ })).toBeTruthy();
    expect(conflicts.restorable).not.toHaveBeenCalled();
  });

  it('holds its place for an amount half, disabled until the pair check answers yes', async () => {
    let answer: (v: boolean) => void = () => undefined;
    mount(amountHalf, () => new Promise<boolean>((r) => (answer = r)));
    const button = screen.getByRole('button', {
      name: /^Restore the replaced/,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    answer(true);
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('goes away for an amount half whose pair would be half set', async () => {
    mount(amountHalf, () => Promise.resolve(false));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Restore the replaced/ })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: /^Keep / })).toBeTruthy();
  });
});
