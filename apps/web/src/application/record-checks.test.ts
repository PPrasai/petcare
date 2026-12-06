import { describe, expect, it } from 'vitest';
import type { RecordStore, StoredRecord } from './ports/record-store';
import { HealthService } from './health-service';
import { changedFields, updateRecord } from './record-checks';

describe('changedFields with the keys a form owns (CON-003 4)', () => {
  const stored = { petId: 'p', description: 'Itch', conditionId: 'c1', note: 'x' };

  it('keeps a stored key the form does not own, never nulls it', () => {
    const next = { petId: 'p', description: 'Itchy' };
    expect(changedFields(stored, next, ['petId', 'description'])).toEqual({
      description: 'Itchy',
    });
  });

  it('still nulls a key the form owns and left empty', () => {
    const next = { petId: 'p', description: 'Itch' };
    expect(changedFields(stored, next, ['petId', 'description', 'note'])).toEqual({ note: null });
  });

  it('ignores a key the form does not own even when it differs', () => {
    const next = { petId: 'p', description: 'Itch', conditionId: 'other' };
    expect(changedFields(stored, next, ['petId', 'description'])).toEqual({});
  });

  it('without a list of owned keys behaves as before', () => {
    expect(changedFields(stored, { petId: 'p', description: 'Itch' })).toEqual({
      conditionId: null,
      note: null,
    });
  });
});

describe('editing a linked symptom from a form without "Part of"', () => {
  const PET = '0197c8a0-0000-7000-8000-0000000000bb';
  const COND = '0197c8a0-0000-7000-8000-0000000000cc';
  const symptom: StoredRecord = {
    id: '0197c8a0-0000-7000-8000-0000000000dd',
    type: 'symptomEntry',
    householdId: 'h',
    version: 2,
    createdBy: 'u',
    updatedAt: '2026-06-01T00:00:00Z',
    deletedAt: null,
    pending: false,
    data: {
      petId: PET,
      observedAt: '2026-06-01T08:00:00.000Z',
      description: 'Itch',
      conditionId: COND,
    },
  };

  it('keeps conditionId: it is neither nulled nor sent', async () => {
    const updates: Record<string, unknown>[] = [];
    const records = {
      get: () => Promise.resolve(symptom),
      update: (_t: string, _i: string, fields: Record<string, unknown>) => {
        updates.push(fields);
        return Promise.resolve(symptom);
      },
    } as unknown as RecordStore;
    await new HealthService(records, { next: () => 'id' }).edit('symptomEntry', symptom.id, {
      observedAt: '2026-06-01T08:00:00.000Z',
      description: 'Itch, left ear',
      severity: '',
    });
    expect(updates).toEqual([{ description: 'Itch, left ear' }]);
  });

  it('sends null when the form owns conditionId and it was cleared', async () => {
    const updates: Record<string, unknown>[] = [];
    const records = {
      get: () => Promise.resolve(symptom),
      update: (_t: string, _i: string, fields: Record<string, unknown>) => {
        updates.push(fields);
        return Promise.resolve(symptom);
      },
    } as unknown as RecordStore;
    await new HealthService(records, { next: () => 'id' }).edit('symptomEntry', symptom.id, {
      observedAt: '2026-06-01T08:00:00.000Z',
      description: 'Itch',
      conditionId: '',
    });
    expect(updates).toEqual([{ conditionId: null }]);
  });
});

describe('updateRecord without owned keys (G2-04)', () => {
  it('never nulls a stored key this bundle does not declare, but still nulls a declared one', async () => {
    const stored = {
      id: 'c1',
      type: 'contact',
      householdId: 'h',
      version: 2,
      createdBy: 'u',
      updatedAt: '2026-06-01T00:00:00Z',
      deletedAt: null,
      pending: false,
      data: { name: 'Dr Vet', role: 'vet', phone: '123', fromNewerBundle: 'keep' },
    } as unknown as StoredRecord;
    const updates: Record<string, unknown>[] = [];
    const records = {
      get: () => Promise.resolve(stored),
      update: (_t: string, _i: string, fields: Record<string, unknown>) => {
        updates.push(fields);
        return Promise.resolve(stored);
      },
    } as unknown as RecordStore;
    await updateRecord(records, 'contact', 'c1', { name: 'Dr Vet', role: 'vet' });
    expect(updates).toEqual([{ phone: null }]);
  });
});

describe('a medication conditionId of null equals an absent one', () => {
  it('changedFields sends nothing either way round', () => {
    expect(changedFields({ name: 'x' }, { name: 'x', conditionId: null })).toEqual({});
    expect(changedFields({ name: 'x', conditionId: null }, { name: 'x' })).toEqual({});
  });
});

// CON-003 2.5.6: conditionIds and symptomIds compare as sorted lists, an absent list equals [].
describe.each(['conditionIds', 'symptomIds'])('changedFields with %s (S1-7)', (key) => {
  it('treats equal lists in another order as no change', () => {
    expect(changedFields({ [key]: ['b', 'a'] }, { [key]: ['a', 'b'] })).toEqual({});
  });

  it('treats an absent list as empty', () => {
    expect(changedFields({ name: 'x' }, { name: 'x', [key]: [] })).toEqual({});
    expect(changedFields({ name: 'x', [key]: [] }, { name: 'x' })).toEqual({});
  });

  it('reports a list that really differs, and sends it as it came', () => {
    expect(changedFields({ [key]: ['a'] }, { [key]: ['a', 'b'] })).toEqual({ [key]: ['a', 'b'] });
    expect(changedFields({ name: 'x' }, { name: 'x', [key]: ['a'] })).toEqual({ [key]: ['a'] });
  });

  it('is not fooled by lists of different content that sort alike in length', () => {
    expect(changedFields({ [key]: ['a', 'b'] }, { [key]: ['a', 'c'] })).toEqual({
      [key]: ['a', 'c'],
    });
  });
});
