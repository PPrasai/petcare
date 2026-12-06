import { describe, expect, it } from 'vitest';
import { entities, normalizeMedicationLinks } from '../src';

// S1-3 / CON-003 section 2.3 step 1b: the one place that sorts and mirrors the medication links.
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const S1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function medicationEntity() {
  const found = entities.find((e) => e.type === 'medication');
  if (!found) throw new Error('no medication entity');
  return found;
}

describe('normalizeMedicationLinks', () => {
  it('sorts each list ascending and mirrors conditionId as the first condition', () => {
    const out = normalizeMedicationLinks({ conditionIds: [C, A, B], symptomIds: [S2, S1] });
    expect(out.conditionIds).toEqual([A, B, C]);
    expect(out.symptomIds).toEqual([S1, S2]);
    expect(out.conditionId).toBe(A);
  });

  it('sets conditionId to null for an empty condition list and leaves an empty symptom list', () => {
    const out = normalizeMedicationLinks({ conditionIds: [], symptomIds: [] });
    expect(out).toEqual({ conditionIds: [], symptomIds: [], conditionId: null });
  });

  it('translates a conditionId-only write to conditionIds, leaving symptomIds alone', () => {
    const one = normalizeMedicationLinks({ conditionId: B });
    expect(one).toEqual({ conditionId: B, conditionIds: [B] });
    expect('symptomIds' in one).toBe(false);
    const none = normalizeMedicationLinks({ conditionId: null });
    expect(none).toEqual({ conditionId: null, conditionIds: [] });
  });

  it('keeps a malformed conditionId invalid instead of turning it into a clear', () => {
    const out = normalizeMedicationLinks({ conditionId: 123 });
    expect(out.conditionIds).toEqual([123]);
    const base = {
      petId: A,
      name: 'Pill',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-01-01' },
    };
    expect(medicationEntity().schema.safeParse({ ...base, ...out }).success).toBe(false);
  });

  it('lets the list win over a conditionId written beside it', () => {
    const out = normalizeMedicationLinks({ conditionId: C, conditionIds: [B, A] });
    expect(out.conditionIds).toEqual([A, B]);
    expect(out.conditionId).toBe(A);
  });

  it('never removes a duplicate, so the schema rejects it', () => {
    const out = normalizeMedicationLinks({ conditionIds: [B, A, B], symptomIds: [S1, S1] });
    expect(out.conditionIds).toEqual([A, B, B]);
    expect(out.symptomIds).toEqual([S1, S1]);
    const base = {
      petId: C,
      name: 'Drops',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-01-01' },
    };
    const medicationSchema = medicationEntity().schema;
    expect(medicationSchema.safeParse({ ...base, ...out }).success).toBe(false);
    expect(
      medicationSchema.safeParse({ ...base, conditionIds: [A, B], symptomIds: [S1] }).success,
    ).toBe(true);
  });

  it('leaves a write with no link field untouched and does not mutate its input', () => {
    const input = { name: 'x', conditionIds: [B, A] };
    const out = normalizeMedicationLinks({ name: 'x' });
    expect(out).toEqual({ name: 'x' });
    normalizeMedicationLinks(input);
    expect(input.conditionIds).toEqual([B, A]);
  });

  it('declares the list refs', () => {
    const refs = medicationEntity().refs;
    expect(refs).toMatchObject({ conditionIds: 'condition', symptomIds: 'symptomEntry' });
  });

  it('caps a list at 50 ids', () => {
    const ids = Array.from(
      { length: 51 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const base = {
      petId: C,
      name: 'D',
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-01-01' },
    };
    const schema = medicationEntity().schema;
    expect(schema.safeParse({ ...base, symptomIds: ids.slice(0, 50) }).success).toBe(true);
    expect(schema.safeParse({ ...base, symptomIds: ids }).success).toBe(false);
  });
});
