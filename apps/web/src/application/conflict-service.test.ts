import { describe, expect, it, vi } from 'vitest';
import { ConflictService } from './conflict-service';
import { HouseholdError } from './ports/household-api';
import type { HouseholdApi } from './ports/household-api';
import type { RecordStore } from './ports/record-store';
import type { ConflictItem } from './ports/remote-api';

const conflict = (patch: Partial<ConflictItem> = {}): ConflictItem => ({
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

function setup(
  resolve: () => Promise<void> = async () => undefined,
  all: ConflictItem[] = [],
  local: Record<string, unknown> = {},
) {
  const update = vi.fn(async () => ({}) as never);
  const markResolved = vi.fn<(id: string, at: string) => Promise<void>>(async () => undefined);
  const get = vi.fn(async () => ({ id: 'm1', data: local }) as never);
  const service = new ConflictService(
    { list: async () => all, markResolved },
    { update, get } as unknown as RecordStore,
    { resolveConflict: resolve } as unknown as HouseholdApi,
    () => new Date('2026-06-02T00:00:00Z'),
  );
  return { service, update, markResolved };
}

describe('ConflictService', () => {
  it('restores the replaced value as a normal update, then marks the conflict seen', async () => {
    const { service, update, markResolved } = setup();
    await service.restore(conflict());
    expect(update).toHaveBeenCalledWith('pet', 'p1', { breed: 'Beagle' });
    expect(markResolved).toHaveBeenCalledWith('c1', '2026-06-02T00:00:00.000Z');
  });

  it('only offers restore for a field that two edits changed at once', () => {
    const { service } = setup();
    expect(service.canRestore(conflict())).toBe(true);
    expect(service.canRestore(conflict({ reason: 'updateAfterDelete', field: null }))).toBe(false);
  });

  it('keeps the local mark when the server cannot be reached', async () => {
    const { service, markResolved } = setup(async () => {
      throw new HouseholdError('offline');
    });
    await service.dismiss(conflict());
    expect(markResolved).toHaveBeenCalledOnce();
  });
  it('restoring one half of a meal preset amount conflict sends both halves in one update and marks both conflicts seen', async () => {
    const amount = (patch: Partial<ConflictItem>) =>
      conflict({
        recordType: 'mealPreset',
        recordId: 'm1',
        winningBy: 'u2',
        createdAt: '2026-06-01T10:00:00Z',
        ...patch,
      });
    // Both conflicts exist: 2 cup replaced by 150 g.
    const q = amount({ id: 'cq', field: 'quantity', keptValue: 150, replacedValue: 2 });
    const u = amount({ id: 'cu', field: 'quantityUnit', keptValue: 'g', replacedValue: 'cup' });
    const both = setup(undefined, [q, u]);
    await both.service.restore(q);
    expect(both.update).toHaveBeenCalledOnce();
    expect(both.update).toHaveBeenCalledWith('mealPreset', 'm1', {
      quantity: 2,
      quantityUnit: 'cup',
    });
    expect(both.markResolved).toHaveBeenCalledTimes(2);
    expect(both.markResolved.mock.calls.map((c) => c[0]).sort()).toEqual(['cq', 'cu']);

    // The other half has no conflict (a different createdAt is not its pair): it comes from the local record.
    const other = amount({
      id: 'cx',
      field: 'quantityUnit',
      replacedValue: 'cup',
      createdAt: '2026-06-01T11:00:00Z',
    });
    const half = setup(undefined, [q, other], { quantity: 150, quantityUnit: 'g' });
    await half.service.restore(q);
    expect(half.update).toHaveBeenCalledWith('mealPreset', 'm1', {
      quantity: 2,
      quantityUnit: 'g',
    });
    expect(half.markResolved).toHaveBeenCalledTimes(1);

    // After a clear: (null, null) replaced (2, cup), so the restore sends (2, cup), never (2, null).
    const cq = amount({ id: 'cq', field: 'quantity', keptValue: null, replacedValue: 2 });
    const cu = amount({ id: 'cu', field: 'quantityUnit', keptValue: null, replacedValue: 'cup' });
    const cleared = setup(undefined, [cq, cu]);
    await cleared.service.restoreValue(cq);
    expect(cleared.update).toHaveBeenCalledWith('mealPreset', 'm1', {
      quantity: 2,
      quantityUnit: 'cup',
    });
  });

  it('a meal preset amount conflict whose pair would be half set can only be dismissed', async () => {
    const q = conflict({
      id: 'cq',
      recordType: 'mealPreset',
      recordId: 'm1',
      field: 'quantity',
      keptValue: 150,
      replacedValue: 2,
    });
    // The record changed again: the unit is now cleared locally, so (2, null) would be half set.
    const { service } = setup(undefined, [q], { quantity: null, quantityUnit: null });
    expect(await service.restorable(q)).toBe(false);
    const whole = setup(undefined, [q], { quantity: 150, quantityUnit: 'g' });
    expect(await whole.service.restorable(q)).toBe(true);
  });

  it('F-04: restoreValue re-checks the pair and never sends half an amount', async () => {
    const q = conflict({
      id: 'cq',
      recordType: 'mealPreset',
      recordId: 'm1',
      field: 'quantity',
      keptValue: 150,
      replacedValue: 2,
    });
    // The record was cleared after the check said yes: (2, null) would be half set.
    const { service, update, markResolved } = setup(undefined, [q], {
      quantity: null,
      quantityUnit: null,
    });
    await expect(service.restoreValue(q)).rejects.toThrow();
    await expect(service.restore(q)).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
    expect(markResolved).not.toHaveBeenCalled();
  });

  it('other record types and fields restore one field as before', async () => {
    const { service, update } = setup();
    await service.restoreValue(
      conflict({
        recordType: 'mealPreset',
        recordId: 'm1',
        field: 'foodName',
        replacedValue: 'Kibble',
      }),
    );
    expect(update).toHaveBeenCalledWith('mealPreset', 'm1', { foodName: 'Kibble' });
    expect(await service.restorable(conflict())).toBe(true);
  });
});
