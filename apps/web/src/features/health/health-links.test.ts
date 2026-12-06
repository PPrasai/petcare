import { describe, expect, it } from 'vitest';
import type { StoredRecord } from '../../application/ports/record-store';
import {
  effectiveConditions,
  forLinks,
  forNames,
  medsForCondition,
  splitForIds,
} from './health-links';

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

const LOADED = { conditions: true, symptoms: true };
const NONE = { conditionIds: [], symptomIds: [] };

describe('splitForIds: what the "For" picker saves', () => {
  const conditions = [cond('c-b'), cond('c-a')];
  const symptoms = [sym('s-2'), sym('s-1')];

  it('sorts each list, removes duplicates and mirrors conditionId from the first live id', () => {
    const out = splitForIds(
      ['s-2', 'c-b', 'c-a', 'c-b', 's-1'],
      conditions,
      symptoms,
      NONE,
      LOADED,
    );
    expect(out).toEqual({
      conditionIds: ['c-a', 'c-b'],
      symptomIds: ['s-1', 's-2'],
      conditionId: 'c-a',
    });
  });

  it('writes [], [] and null for an empty selection', () => {
    expect(splitForIds([], conditions, symptoms, NONE, LOADED)).toEqual({
      conditionIds: [],
      symptomIds: [],
      conditionId: null,
    });
  });

  it('drops an id that names no live record', () => {
    const out = splitForIds(['gone', 's-1'], conditions, symptoms, NONE, LOADED);
    expect(out).toEqual({ conditionIds: [], symptomIds: ['s-1'], conditionId: null });
  });

  it('keeps the stored ids while their list has not loaded', () => {
    const stored = { conditionIds: ['c-z'], symptomIds: ['s-z'] };
    const out = splitForIds(['c-z', 's-z'], [], [], stored, { conditions: false, symptoms: false });
    expect(out).toEqual({ conditionIds: ['c-z'], symptomIds: ['s-z'], conditionId: 'c-z' });
  });
});

describe('forNames and medsForCondition', () => {
  const conditions = [cond('c1'), cond('c2')].map((c, i) => ({
    ...c,
    data: { ...c.data, name: i === 0 ? 'Skin' : 'Ears' },
  }));
  const symptoms = [sym('s1', { description: 'Scabs\nbehind the ear', conditionId: 'c1' })];

  it('names the live conditions, then the live symptoms by their first line', () => {
    const m = med({ conditionIds: ['c2'], symptomIds: ['s1', 'gone'] });
    expect(forNames(m, conditions, symptoms)).toEqual(['Ears', 'Scabs']);
  });

  it('a medication for a symptom of an issue is a medication of that issue, once', () => {
    const both = med({ conditionIds: ['c1'], symptomIds: ['s1'] });
    const viaSymptom = { ...med({ conditionIds: [], symptomIds: ['s1'] }), id: 'm2' };
    const other = { ...med({ conditionIds: ['c2'], symptomIds: [] }), id: 'm3' };
    const found = medsForCondition('c1', [both, viaSymptom, other], symptoms, conditions);
    expect(found.map((m) => m.id)).toEqual(['m1', 'm2']);
  });
});
