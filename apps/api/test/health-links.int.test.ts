import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmergencyWorld } from './support/emergency-world';
import type { EmergencyWorld } from './support/emergency-world';
import { mutation, pushOne, uid } from './support/sync-helpers';

// CON-petcare-003 I-26 (QA-55 health part): the same-pet condition link, tolerant deletes,
// the new shapes, owner-only passedOn and the finder's health tags.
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

async function create(type: string, fields: Record<string, unknown>, id = uid()) {
  const result = await pushOne(owner(), mutation(w.householdId, type, 'create', fields, { id }));
  return { id, result };
}
async function must(type: string, fields: Record<string, unknown>): Promise<string> {
  const { id, result } = await create(type, fields);
  expect(result.status, JSON.stringify(result.error)).toBe('applied');
  return id;
}
const newPet = (name = 'Momo') => must('pet', { name, species: 'dog' });
const newCondition = (petId: string, extra: Record<string, unknown> = {}) =>
  must('condition', { petId, kind: 'chronic', name: 'Arthritis', ...extra });
const symptom = (petId: string, conditionId?: unknown) => ({
  petId,
  observedAt: at,
  description: 'limping',
  ...(conditionId === undefined ? {} : { conditionId }),
});
const medication = (petId: string, conditionId?: unknown) => ({
  petId,
  name: 'Pill',
  schedule,
  ...(conditionId === undefined ? {} : { conditionId }),
});
const builders = { symptomEntry: symptom, medication } as const;
type Linked = keyof typeof builders;

describe.each(['symptomEntry', 'medication'] as Linked[])('%s conditionId (I-26)', (type) => {
  const fields = (petId: string, conditionId?: unknown) => builders[type](petId, conditionId);

  it('accepts a condition of the same pet, and null and absent, on create', async () => {
    const petId = await newPet();
    const conditionId = await newCondition(petId);
    for (const link of [conditionId, null, undefined]) {
      const { result } = await create(type, fields(petId, link));
      expect(result.status, JSON.stringify(result.error)).toBe('applied');
    }
  });

  it('rejects a condition of another pet of the same household', async () => {
    const petId = await newPet();
    const otherCondition = await newCondition(await newPet('Rex'));
    const { result } = await create(type, fields(petId, otherCondition));
    expect(result.status).toBe('rejected');
    expect(result.error).toMatchObject({ code: 'invalidReference', path: '/conditionId' });
  });

  it('rejects a condition of another household', async () => {
    const petId = await newPet();
    const outsider = w.people.outsider;
    const hid = uid();
    // The outsider has no household here; use the owner's second household via the API.
    const res = await outsider.client.post('/api/households', { name: 'Elsewhere' });
    const otherHouseholdId = (res.json().id ?? res.json().householdId ?? hid) as string;
    const otherPet = mutation(otherHouseholdId, 'pet', 'create', { name: 'Z', species: 'cat' });
    expect((await pushOne(outsider.client, otherPet)).status).toBe('applied');
    const cond = mutation(otherHouseholdId, 'condition', 'create', {
      petId: otherPet.id,
      kind: 'chronic',
      name: 'X',
    });
    expect((await pushOne(outsider.client, cond)).status).toBe('applied');
    const { result } = await create(type, fields(petId, cond.id));
    expect(result.error?.code).toBe('invalidReference');
  });

  it('rejects a deleted condition and a record that is not a condition', async () => {
    const petId = await newPet();
    const conditionId = await newCondition(petId);
    const del = await pushOne(
      owner(),
      mutation(w.householdId, 'condition', 'delete', {}, { id: conditionId, baseVersion: 1 }),
    );
    expect(del.status).toBe('applied');
    expect((await create(type, fields(petId, conditionId))).result.error?.code).toBe(
      'invalidReference',
    );
    // A pet id and an unknown id are not conditions.
    expect((await create(type, fields(petId, petId))).result.error?.code).toBe('invalidReference');
    expect((await create(type, fields(petId, uid()))).result.error?.code).toBe('invalidReference');
  });

  it('checks on update only when the mutation carries the field; null and absent are fine', async () => {
    const petId = await newPet();
    const conditionId = await newCondition(petId);
    const otherCondition = await newCondition(await newPet('Rex'));
    const { id, result } = await create(type, fields(petId, conditionId));
    expect(result.status).toBe('applied');
    const note = type === 'symptomEntry' ? { severity: 'mild' } : { note: 'with food' };
    const update = (changes: Record<string, unknown>, baseVersion: number) =>
      pushOne(owner(), mutation(w.householdId, type, 'update', changes, { id, baseVersion }));

    // Delete the linked condition: an update that does not carry the field is not checked.
    await pushOne(
      owner(),
      mutation(w.householdId, 'condition', 'delete', {}, { id: conditionId, baseVersion: 1 }),
    );
    const plain = await update(note, 1);
    expect(plain.status, JSON.stringify(plain.error)).toBe('applied');
    expect(plain.record?.data.conditionId).toBe(conditionId);

    const wrong = await update({ conditionId: otherCondition }, 2);
    expect(wrong.error?.code).toBe('invalidReference');
    const cleared = await update({ conditionId: null }, 2);
    expect(cleared.status, JSON.stringify(cleared.error)).toBe('applied');
    const relinked = await update({ conditionId: await newCondition(petId) }, 3);
    expect(relinked.status, JSON.stringify(relinked.error)).toBe('applied');
  });
});

describe('deleting a condition (I-26)', () => {
  it('leaves its symptoms and medications live, links included', async () => {
    const petId = await newPet();
    const conditionId = await newCondition(petId);
    const sym = await must('symptomEntry', symptom(petId, conditionId));
    const med = await must('medication', medication(petId, conditionId));
    const del = await pushOne(
      owner(),
      mutation(w.householdId, 'condition', 'delete', {}, { id: conditionId, baseVersion: 1 }),
    );
    expect(del.status).toBe('applied');
    const rows = await w.query(
      `SELECT 'symptom' AS t, deleted_at, condition_id FROM symptom_entries WHERE id = $1
       UNION ALL SELECT 'medication', deleted_at, condition_id FROM medications WHERE id = $2`,
      [sym, med],
    );
    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows) {
      expect(row.deleted_at).toBeNull();
      expect(row.condition_id).toBe(conditionId);
    }
  });
});

describe('new shapes round-trip (I-26)', () => {
  it('stores a condition of kind issue, a linked symptom and a pet with passedOn', async () => {
    const petId = await newPet();
    const issue = await newCondition(petId, { kind: 'issue', name: 'Upset stomach' });
    const sym = await must('symptomEntry', symptom(petId, issue));
    const pass = await pushOne(
      owner(),
      mutation(
        w.householdId,
        'pet',
        'update',
        { archivedAt: '2026-12-01T00:00:00Z', archivedReason: 'deceased', passedOn: '2026-11-30' },
        { id: petId, baseVersion: 1 },
      ),
    );
    expect(pass.status, JSON.stringify(pass.error)).toBe('applied');
    const pull = await owner().get('/api/sync/pull?since=0&limit=500');
    expect(pull.statusCode).toBe(200);
    const records = (pull.json().records ?? pull.json().changes ?? []) as {
      id: string;
      data?: Record<string, unknown>;
    }[];
    const byId = new Map(records.map((r) => [r.id, r.data]));
    expect(byId.get(issue)).toMatchObject({ kind: 'issue' });
    expect(byId.get(sym)).toMatchObject({ conditionId: issue });
    expect(byId.get(petId)).toMatchObject({ passedOn: '2026-11-30' });
  });
});

describe('passedOn is owner-only (I-26, QA-07)', () => {
  it('rejects a caretaker setting passedOn, like archivedAt; the owner may', async () => {
    const petId = await newPet();
    const caretaker = w.people.caretaker.client;
    for (const fields of [{ passedOn: '2026-11-30' }, { archivedAt: '2026-12-01T00:00:00Z' }]) {
      const result = await pushOne(
        caretaker,
        mutation(w.householdId, 'pet', 'update', fields, { id: petId, baseVersion: 1 }),
      );
      expect(result.error?.code).toBe('forbidden');
    }
    const ok = await pushOne(
      caretaker,
      mutation(w.householdId, 'pet', 'update', { diet: 'wet' }, { id: petId, baseVersion: 1 }),
    );
    expect(ok.status).toBe('applied');
    const owned = await pushOne(
      owner(),
      mutation(
        w.householdId,
        'pet',
        'update',
        { passedOn: '2026-11-30' },
        { id: petId, baseVersion: 2 },
      ),
    );
    expect(owned.status).toBe('applied');
  });
});

describe('finder health tags (I-26, CON-003 2.7.8)', () => {
  it('shows open allergies and open chronic or other conditions only', async () => {
    const petId = await newPet();
    await newCondition(petId, { kind: 'allergy', name: 'Chicken' });
    await newCondition(petId, { kind: 'allergy', name: 'Old allergy', resolvedOn: '2026-01-01' });
    await newCondition(petId, { kind: 'chronic', name: 'Arthritis' });
    await newCondition(petId, { kind: 'other', name: 'Heart murmur' });
    await newCondition(petId, { kind: 'issue', name: 'Upset stomach' });
    await newCondition(petId, { kind: 'chronic', name: 'Cured', resolvedOn: '2026-02-02' });
    await newCondition(petId, { kind: 'issue', name: 'Healed issue', resolvedOn: '2026-02-02' });
    const cardId = await must('emergencyCard', {
      petId,
      visibleFields: ['name', 'allergies', 'conditions'],
      isLost: false,
    });
    const token = await w.link(cardId);
    const res = await w.api.app.inject({ method: 'GET', url: `/api/public/emergency/${token}` });
    expect(res.statusCode).toBe(200);
    const card = res.json();
    expect([...card.allergies].sort()).toEqual(['Chicken']);
    expect([...card.conditions].sort()).toEqual(['Arthritis', 'Heart murmur']);
  });
});
