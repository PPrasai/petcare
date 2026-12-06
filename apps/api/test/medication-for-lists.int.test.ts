import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmergencyWorld } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pullAll, pushOne, uid } from './support/sync-helpers';

// CON-petcare-003 I-29 (S1-4, QA-66): the medication "For" lists, server side.
let w: EmergencyWorld;
beforeAll(async () => {
  w = await createEmergencyWorld();
});
afterAll(async () => {
  await w.close();
});

const owner = () => w.people.owner.client;
const schedule = { tz: 'UTC', kind: 'daily', startOn: '2026-01-01' };
const at = '2026-06-01T09:00:00Z';

async function push(
  type: string,
  op: 'create' | 'update' | 'delete',
  fields: Record<string, unknown>,
  options: { id?: string; baseVersion?: number; householdId?: string; client?: typeof owner } = {},
) {
  const m = mutation(options.householdId ?? w.householdId, type, op, fields, options);
  const result = await pushOne((options.client ?? owner)(), m);
  return { id: m.id, result };
}
async function must(type: string, fields: Record<string, unknown>): Promise<string> {
  const { id, result } = await push(type, 'create', fields);
  expect(result.status, JSON.stringify(result.error)).toBe('applied');
  return id;
}
const newPet = (name = 'Momo') => must('pet', { name, species: 'dog' });
const newCondition = (petId: string) =>
  must('condition', { petId, kind: 'chronic', name: 'Arthritis' });
const newSymptom = (petId: string) =>
  must('symptomEntry', { petId, observedAt: at, description: 'limping' });
const newMedication = (petId: string, extra: Record<string, unknown> = {}) =>
  push('medication', 'create', { petId, name: 'Pill', schedule, ...extra });

const lists = [
  { field: 'conditionIds', make: newCondition },
  { field: 'symptomIds', make: newSymptom },
] as const;

describe.each(lists)('medication $field (I-29)', ({ field, make }) => {
  it('stores a list of live records of the same pet, sorted', async () => {
    const petId = await newPet();
    const ids = [await make(petId), await make(petId), await make(petId)];
    const { result } = await newMedication(petId, { [field]: [...ids].reverse() });
    expect(result.status, JSON.stringify(result.error)).toBe('applied');
    expect(result.record?.data[field]).toEqual([...ids].sort());
    // The state differs from the other order: what is stored is not what was sent.
    expect([...ids].reverse()).not.toEqual([...ids].sort());
  });

  it.each([
    { label: 'another pet of the household', pick: async () => make(await newPet('Rex')) },
    {
      label: 'a deleted record',
      pick: async (petId: string) => {
        const id = await make(petId);
        const type = field === 'conditionIds' ? 'condition' : 'symptomEntry';
        const del = await push(type, 'delete', {}, { id, baseVersion: 1 });
        expect(del.result.status).toBe('applied');
        return id;
      },
    },
    { label: 'a record of the wrong type', pick: async (petId: string) => petId },
    { label: 'an unknown id', pick: async () => uid() },
  ])('rejects $label at the failing index', async ({ pick }) => {
    const petId = await newPet();
    const good = await make(petId);
    const bad = await pick(petId);
    const sent = [good, bad].sort();
    const { result } = await newMedication(petId, { [field]: sent });
    expect(result.status).toBe('rejected');
    expect(result.error?.code).toBe('invalidReference');
    expect(result.error?.path).toBe(`/${field}/${sent.indexOf(bad)}`);
  });

  it('with two different bad elements, the path is the first failing index', async () => {
    const petId = await newPet();
    // The other-pet record sorts first, the unknown id second: an existence pass over the whole
    // list would name index 1, the per-element check names index 0.
    const otherPet = await make(await newPet('Rex'));
    let unknown = uid();
    while (unknown <= otherPet) unknown = uid();
    const { result } = await newMedication(petId, { [field]: [unknown, otherPet] });
    expect(result.error).toMatchObject({ code: 'invalidReference', path: `/${field}/0` });
    expect(result.error?.message).toContain('another pet');
  });

  it("rejects another household's record", async () => {
    const petId = await newPet();
    const outsider = w.people.outsider;
    const res = await outsider.client.post('/api/households', { name: 'Elsewhere' });
    const otherHousehold = (res.json().id ?? res.json().householdId) as string;
    const common = { householdId: otherHousehold, client: () => outsider.client };
    const otherPet = await push('pet', 'create', { name: 'Z', species: 'cat' }, common);
    expect(otherPet.result.status).toBe('applied');
    const type = field === 'conditionIds' ? 'condition' : 'symptomEntry';
    const foreign = await push(
      type,
      'create',
      field === 'conditionIds'
        ? { petId: otherPet.id, kind: 'chronic', name: 'X' }
        : { petId: otherPet.id, observedAt: at, description: 'y' },
      common,
    );
    expect(foreign.result.status).toBe('applied');
    const { result } = await newMedication(petId, { [field]: [foreign.id] });
    expect(result.error).toMatchObject({ code: 'invalidReference', path: `/${field}/0` });
  });

  it('rejects a duplicate and a 51st id as invalid', async () => {
    const petId = await newPet();
    const id = await make(petId);
    const dup = await newMedication(petId, { [field]: [id, id] });
    expect(dup.result.error?.code).toBe('invalid');
    const many = Array.from({ length: 51 }, () => uid());
    const tooMany = await newMedication(petId, { [field]: many });
    expect(tooMany.result.error?.code).toBe('invalid');
  });

  it('accepts an empty list, and a push without the field never checks it', async () => {
    const petId = await newPet();
    const id = await make(petId);
    const created = await newMedication(petId, { [field]: [id] });
    expect(created.result.status, JSON.stringify(created.result.error)).toBe('applied');
    const type = field === 'conditionIds' ? 'condition' : 'symptomEntry';
    await push(type, 'delete', {}, { id, baseVersion: 1 });
    const plain = await push(
      'medication',
      'update',
      { note: 'x' },
      { id: created.id, baseVersion: 1 },
    );
    expect(plain.result.status, JSON.stringify(plain.result.error)).toBe('applied');
    // Deleting the named record left the medication live, list included.
    expect(plain.result.record?.data[field]).toEqual([id]);
    const cleared = await push(
      'medication',
      'update',
      { [field]: [] },
      { id: created.id, baseVersion: 2 },
    );
    expect(cleared.result.status, JSON.stringify(cleared.result.error)).toBe('applied');
    expect(cleared.result.record?.data).not.toHaveProperty(field);
  });
});

describe('conditionId mirror and translation (I-29)', () => {
  it('stores conditionId = the first sorted condition', async () => {
    const petId = await newPet();
    const ids = [await newCondition(petId), await newCondition(petId)];
    const { result } = await newMedication(petId, { conditionIds: [...ids].reverse() });
    const sorted = [...ids].sort();
    expect(result.record?.data.conditionIds).toEqual(sorted);
    expect(result.record?.data.conditionId).toBe(sorted[0]);
  });

  it('stores a conditionId-only create and update as a list of one, [] for null, symptoms unchanged', async () => {
    const petId = await newPet();
    const c1 = await newCondition(petId);
    const sym = await newSymptom(petId);
    const { id, result } = await newMedication(petId, { conditionId: c1, symptomIds: [sym] });
    expect(result.status, JSON.stringify(result.error)).toBe('applied');
    expect(result.record?.data).toMatchObject({
      conditionId: c1,
      conditionIds: [c1],
      symptomIds: [sym],
    });

    const c2 = await newCondition(petId);
    const moved = await push('medication', 'update', { conditionId: c2 }, { id, baseVersion: 1 });
    expect(moved.result.status, JSON.stringify(moved.result.error)).toBe('applied');
    expect(moved.result.record?.data).toMatchObject({
      conditionId: c2,
      conditionIds: [c2],
      symptomIds: [sym],
    });

    const none = await push('medication', 'update', { conditionId: null }, { id, baseVersion: 2 });
    expect(none.result.status, JSON.stringify(none.result.error)).toBe('applied');
    expect(none.result.record?.data.conditionId).toBeUndefined();
    expect(none.result.record?.data).not.toHaveProperty('conditionIds');
    expect(none.result.record?.data.symptomIds).toEqual([sym]);
  });

  it('rejects a conditionId-only write naming another pet condition at /conditionId', async () => {
    const petId = await newPet();
    const other = await newCondition(await newPet('Rex'));
    const { result } = await newMedication(petId, { conditionId: other });
    expect(result.error).toMatchObject({
      code: 'invalidReference',
      path: '/conditionId',
      message: 'conditionId belongs to another pet',
    });
  });
});

describe('envelopes leave empty lists out (I-29, R-PR2-01)', () => {
  it('a row from before 0007 and an empty-list medication pull and return without the lists', async () => {
    const petId = await newPet();
    const cond = await newCondition(petId);
    const plain = await newMedication(petId);
    expect(plain.result.record?.data).not.toHaveProperty('conditionIds');
    expect(plain.result.record?.data).not.toHaveProperty('symptomIds');

    // A pre-0007 row: conditionId set, both list columns at their defaults.
    const legacyId = (await newMedication(petId, { conditionId: cond })).id;
    await w.query(`UPDATE medications SET condition_ids = '{}', symptom_ids = '{}' WHERE id = $1`, [
      legacyId,
    ]);
    const { changes } = await pullAll(owner());
    const legacy = changes.find((c) => c?.id === legacyId);
    expect(legacy, 'the legacy row is in the pull').toBeDefined();
    expect(legacy?.data.conditionId).toBe(cond);
    expect(legacy?.data).not.toHaveProperty('conditionIds');
    expect(legacy?.data).not.toHaveProperty('symptomIds');

    // A push on the legacy row returns it without the lists too.
    const pushed = await push(
      'medication',
      'update',
      { note: 'x' },
      { id: legacyId, baseVersion: legacy?.version ?? 1 },
    );
    expect(pushed.result.status, JSON.stringify(pushed.result.error)).toBe('applied');
    expect(pushed.result.record?.data.conditionId).toBe(cond);
    expect(pushed.result.record?.data).not.toHaveProperty('conditionIds');
    expect(pushed.result.record?.data).not.toHaveProperty('symptomIds');

    // A non-empty list does show.
    const withList = await newMedication(petId, { conditionIds: [cond] });
    const pulled = (await pullAll(owner())).changes.find((c) => c?.id === withList.id);
    expect(pulled?.data.conditionIds).toEqual([cond]);
    expect(pulled?.data).not.toHaveProperty('symptomIds');
  });

  it('a same-order list update is a no-op: the list is compared sorted, no conflict', async () => {
    const petId = await newPet();
    const ids = [await newCondition(petId), await newCondition(petId)];
    const { id, result } = await newMedication(petId, { conditionIds: ids });
    const again = await push(
      'medication',
      'update',
      { conditionIds: [...ids].reverse() },
      { id, baseVersion: result.record?.version ?? 1 },
    );
    expect(again.result.status).toBe('applied');
    expect(again.result.record?.version).toBe(result.record?.version);
  });
});
