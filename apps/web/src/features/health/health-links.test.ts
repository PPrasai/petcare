import { describe, expect, it } from 'vitest';
import type { StoredRecord } from '../../application/ports/record-store';
import { effectiveConditions, forLinks } from './health-links';

// CON-003 2.5.6 Read rule (S1-7).
const PET = 'pet-1';
const rec = (
  type: StoredRecord['type'],
  id: string,
  data: Record<string, unknown>,
  deletedAt: string | null = null,
): StoredRecord => ({
  id,
  type,
  householdId: 'h',
  version: 1,
  createdBy: 'u',
  updatedAt: '2026-06-01T00:00:00Z',
  deletedAt,
  pending: false,
  data: { petId: PET, ...data },
});
const med = (data: Record<string, unknown>) => rec('medication', 'm1', data);
const cond = (id: string, deletedAt: string | null = null, petId = PET) =>
  rec('condition', id, { petId }, deletedAt);
const sym = (id: string, data: Record<string, unknown> = {}, deletedAt: string | null = null) =>
  rec('symptomEntry', id, data, deletedAt);

describe('forLinks', () => {
  it('reads a non-empty conditionIds, ignoring conditionId', () => {
    expect(forLinks(med({ conditionIds: ['a', 'b'], conditionId: 'a' })).conditionIds).toEqual([
      'a',
      'b',
    ]);
  });

  it('falls back to [conditionId] when the list is absent or empty', () => {
    expect(forLinks(med({ conditionId: 'c' })).conditionIds).toEqual(['c']);
    expect(forLinks(med({ conditionIds: [], conditionId: 'c' })).conditionIds).toEqual(['c']);
  });

  it('reads none when there is no list and no uuid conditionId', () => {
    expect(forLinks(med({})).conditionIds).toEqual([]);
    expect(forLinks(med({ conditionId: null })).conditionIds).toEqual([]);
    expect(forLinks(med({ conditionId: '' })).conditionIds).toEqual([]);
  });

  it('reads symptomIds, or none when absent', () => {
    expect(forLinks(med({ symptomIds: ['s1'] })).symptomIds).toEqual(['s1']);
    expect(forLinks(med({})).symptomIds).toEqual([]);
  });

  it('reads a dangling id as none when the live records are given', () => {
    const live = {
      conditions: [cond('a'), cond('gone', '2026-06-02T00:00:00Z'), cond('other', null, 'pet-2')],
      symptoms: [sym('s1'), sym('s2', {}, '2026-06-02T00:00:00Z')],
    };
    const links = forLinks(
      med({ conditionIds: ['a', 'gone', 'other', 'missing'], symptomIds: ['s1', 's2', 'nope'] }),
      live,
    );
    expect(links).toEqual({ conditionIds: ['a'], symptomIds: ['s1'] });
  });
});

describe('effectiveConditions', () => {
  const conditions = [cond('a'), cond('b'), cond('dead', '2026-06-02T00:00:00Z')];

  it('adds the live condition of each live symptom the medication is for', () => {
    const symptoms = [
      sym('s1', { conditionId: 'b' }),
      sym('s2', { conditionId: 'dead' }),
      sym('s3', { conditionId: 'a' }, '2026-06-02T00:00:00Z'),
      sym('s4'),
    ];
    const m = med({ conditionIds: ['a'], symptomIds: ['s1', 's2', 's3', 's4'] });
    expect(effectiveConditions(m, symptoms, conditions)).toEqual(['a', 'b']);
  });

  it('counts a condition once and reads a legacy medication by its conditionId', () => {
    const symptoms = [sym('s1', { conditionId: 'a' })];
    const m = med({ conditionId: 'a', symptomIds: ['s1'] });
    expect(effectiveConditions(m, symptoms, conditions)).toEqual(['a']);
  });

  it('is empty for a medication with no links', () => {
    expect(effectiveConditions(med({}), [], conditions)).toEqual([]);
  });
});
