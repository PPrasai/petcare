import { describe, expect, it } from 'vitest';
import type { RecordStore, StoredRecord } from './ports/record-store';
import { HealthService } from './health-service';

const PET = '0197c8a0-0000-7000-8000-0000000000bb';
const C1 = '0197c8a0-0000-7000-8000-0000000000c1';
const C2 = '0197c8a0-0000-7000-8000-0000000000c2';
const S1 = '0197c8a0-0000-7000-8000-0000000000d1';
const schedule = { tz: 'UTC', kind: 'daily', times: ['08:00'], startOn: '2026-06-01' };

function store(data: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  let row: StoredRecord = {
    id: 'm1',
    type: 'medication',
    householdId: 'h',
    version: 1,
    createdBy: 'u',
    updatedAt: '2026-06-01T00:00:00Z',
    deletedAt: null,
    pending: false,
    data,
  };
  const created: Record<string, unknown>[] = [];
  const records = {
    get: () => Promise.resolve(row),
    update: (_t: string, _i: string, fields: Record<string, unknown>) => {
      sent.push(fields);
      row = { ...row, data: { ...row.data, ...fields } };
      return Promise.resolve(row);
    },
    create: (_t: string, _h: string, d: Record<string, unknown>) => {
      created.push(d);
      return Promise.resolve(row);
    },
  } as unknown as RecordStore;
  return { records, sent, created, row: () => row };
}

describe('HealthService.update tolerates keys this bundle does not declare (S1-8, UQ-16)', () => {
  it('End today succeeds on a medication with lists and an unknown field, sends only schedule, keeps the rest', async () => {
    const s = store({
      petId: PET,
      name: 'Drops',
      schedule,
      conditionIds: [C1],
      symptomIds: [S1],
      futureField: { a: 1 },
    });
    const health = new HealthService(s.records, { next: () => 'id' });
    const ended = { ...schedule, endOn: '2026-06-10' };
    await health.update('medication', 'm1', { schedule: ended });
    expect(s.sent).toEqual([{ schedule: ended }]);
    expect(s.row().data).toMatchObject({
      conditionIds: [C1],
      symptomIds: [S1],
      futureField: { a: 1 },
      schedule: ended,
    });
  });

  it('still rejects a declared field that is invalid', async () => {
    const s = store({ petId: PET, name: 'Drops', schedule, futureField: 1 });
    const health = new HealthService(s.records, { next: () => 'id' });
    await expect(health.update('medication', 'm1', { name: '' })).rejects.toThrow();
    expect(s.sent).toEqual([]);
  });

  it('does not let an unknown field hide an invalid declared one in the update itself', async () => {
    const s = store({ petId: PET, name: 'Drops', schedule });
    const health = new HealthService(s.records, { next: () => 'id' });
    await expect(
      health.update('medication', 'm1', { schedule: { ...schedule, kind: 'bogus' } }),
    ).rejects.toThrow();
  });
});

describe('the medication write path (S1-3, client half)', () => {
  it('update: dedupes each list, sorts it and mirrors conditionId', async () => {
    const s = store({ petId: PET, name: 'Drops', schedule });
    const health = new HealthService(s.records, { next: () => 'id' });
    await health.update('medication', 'm1', { conditionIds: [C2, C1, C2], symptomIds: [S1, S1] });
    expect(s.sent).toEqual([{ conditionIds: [C1, C2], symptomIds: [S1], conditionId: C1 }]);
  });

  it('add: dedupes then normalises a medication that carries a list', async () => {
    const s = store({});
    const health = new HealthService(s.records, { next: () => 'id' });
    await health.add('medication', 'h', {
      petId: PET,
      name: 'Drops',
      schedule,
      conditionIds: [C2, C1, C1],
    });
    expect(s.created).toEqual([
      { petId: PET, name: 'Drops', schedule, conditionIds: [C1, C2], conditionId: C1 },
    ]);
  });

  it('leaves a conditionId-only write alone: the lists are not written before S3', async () => {
    const s = store({ petId: PET, name: 'Drops', schedule });
    const health = new HealthService(s.records, { next: () => 'id' });
    await health.update('medication', 'm1', { conditionId: C1 });
    expect(s.sent).toEqual([{ conditionId: C1 }]);
  });

  it('edit: a list the form owns is sent sorted and deduped; an equal list in another order is no change', async () => {
    const s = store({
      petId: PET,
      name: 'Drops',
      schedule,
      conditionIds: [C1, C2],
      conditionId: C1,
    });
    const health = new HealthService(s.records, { next: () => 'id' });
    await health.edit('medication', 'm1', {
      name: 'Drops',
      schedule,
      conditionIds: [C2, C1, C1],
    });
    expect(s.sent).toEqual([]);
  });
});
