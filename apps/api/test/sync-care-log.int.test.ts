import { describe, expect, it } from 'vitest';
import { mutation, pull, pullAll, pushOne, uid } from './support/sync-helpers';
import { useSyncWorld } from './support/sync-world';

// CON-petcare-003 I-15: careLog per-kind rules and append-only; mealPreset round-trips.
const world = useSyncWorld();
const at = '2026-06-01T09:00:00Z';

describe('careLog (I-15)', () => {
  const valid = (petId: string): [string, Record<string, unknown>][] => [
    [
      'meal',
      {
        petId,
        kind: 'meal',
        occurredAt: at,
        foodName: 'Kibble',
        quantity: 1.5,
        quantityUnit: 'cup',
      },
    ],
    ['meal without quantity', { petId, kind: 'meal', occurredAt: at, foodName: 'Treat' }],
    ['walk', { petId, kind: 'walk', occurredAt: at, durationMin: 30, note: 'park' }],
    ['grooming', { petId, kind: 'grooming', occurredAt: at, groomingTasks: ['bath', 'ears'] }],
    [
      'medication',
      {
        petId,
        kind: 'medication',
        occurredAt: at,
        medicationName: 'Pill',
        route: 'oral',
        doseText: '1 tab',
      },
    ],
  ];

  it('accepts each kind, and a pull returns it exactly as written', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    for (const [label, fields] of valid(refs.petId)) {
      const result = await pushOne(owner, mutation(householdId, 'careLog', 'create', fields));
      expect(result.status, `${label}: ${JSON.stringify(result.error)}`).toBe('applied');
      expect(result.record?.data, label).toEqual(fields);
    }
    const { body } = await pull(world.people().caretaker.client);
    const logs = (body.changes as { type: string; data: Record<string, unknown> }[]).filter(
      (c) => c.type === 'careLog' && c.data.petId === refs.petId,
    );
    expect(logs).toHaveLength(5);
    // grooming_tasks is NOT NULL in the table, but a non-grooming log never shows it.
    expect(logs.filter((l) => 'groomingTasks' in l.data)).toHaveLength(1);
  });

  it('rejects data that breaks the per-kind table', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    const petId = refs.petId;
    const bad: [string, Record<string, unknown>][] = [
      [
        'meal with durationMin',
        { petId, kind: 'meal', occurredAt: at, foodName: 'x', durationMin: 5 },
      ],
      ['walk without duration', { petId, kind: 'walk', occurredAt: at }],
      [
        'quantity without unit',
        { petId, kind: 'meal', occurredAt: at, foodName: 'x', quantity: 1 },
      ],
      ['empty tasks', { petId, kind: 'grooming', occurredAt: at, groomingTasks: [] }],
      ['walk with food', { petId, kind: 'walk', occurredAt: at, durationMin: 5, foodName: 'x' }],
      [
        'unit ml',
        { petId, kind: 'meal', occurredAt: at, foodName: 'x', quantity: 1, quantityUnit: 'ml' },
      ],
    ];
    for (const [label, fields] of bad) {
      const result = await pushOne(owner, mutation(householdId, 'careLog', 'create', fields));
      expect(result.status, label).toBe('rejected');
      expect(result.error?.code, label).toBe('invalid');
    }
  });

  it('rejects an update with appendOnlyUpdate and lets a delete through (Undo)', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    const id = uid();
    const fields = { petId: refs.petId, kind: 'walk', occurredAt: at, durationMin: 20 };
    await pushOne(owner, mutation(householdId, 'careLog', 'create', fields, { id }));
    const update = await pushOne(
      owner,
      mutation(householdId, 'careLog', 'update', { durationMin: 25 }, { id, baseVersion: 1 }),
    );
    expect(update.error?.code).toBe('appendOnlyUpdate');
    const del = await pushOne(
      owner,
      mutation(householdId, 'careLog', 'delete', {}, { id, baseVersion: 1 }),
    );
    expect(del.status).toBe('applied');
    expect(del.record?.deletedAt).not.toBeNull();
  });

  it('checks the pet and the medication reference', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    const noPet = await pushOne(
      owner,
      mutation(householdId, 'careLog', 'create', {
        petId: uid(),
        kind: 'walk',
        occurredAt: at,
        durationMin: 5,
      }),
    );
    expect(noPet.error?.code).toBe('invalidReference');
    const base = { petId: refs.petId, kind: 'medication', occurredAt: at, medicationName: 'Pill' };
    const noMed = await pushOne(
      owner,
      mutation(householdId, 'careLog', 'create', { ...base, medicationId: uid() }),
    );
    expect(noMed.error?.code).toBe('invalidReference');
    const ok = await pushOne(
      owner,
      mutation(householdId, 'careLog', 'create', { ...base, medicationId: refs.medicationId }),
    );
    expect(ok.status).toBe('applied');
  });

  it('is removed with its pet (CON-003 2.3 step 4)', async () => {
    const { householdId } = await world.household();
    const owner = world.people().owner.client;
    const petId = uid();
    await pushOne(
      owner,
      mutation(householdId, 'pet', 'create', { name: 'Gone', species: 'cat' }, { id: petId }),
    );
    const log = mutation(householdId, 'careLog', 'create', {
      petId,
      kind: 'walk',
      occurredAt: at,
      durationMin: 5,
    });
    const preset = mutation(householdId, 'mealPreset', 'create', {
      petId,
      foodName: 'x',
      quantity: 1,
      quantityUnit: 'can',
    });
    await pushOne(owner, log);
    await pushOne(owner, preset);
    await pushOne(owner, mutation(householdId, 'pet', 'delete', {}, { id: petId, baseVersion: 1 }));
    const rows = await world.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM care_logs WHERE id = $1 UNION ALL SELECT deleted_at FROM meal_presets WHERE id = $2',
      [log.id, preset.id],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.deleted_at !== null)).toBe(true);
  });
});

describe('mealPreset', () => {
  it('stores the quantity in the unit chosen and merges field edits', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    const id = uid();
    const created = await pushOne(
      owner,
      mutation(
        householdId,
        'mealPreset',
        'create',
        { petId: refs.petId, foodName: 'Pouch', quantity: 1, quantityUnit: 'pouch' },
        { id },
      ),
    );
    expect(created.record?.data.quantityUnit).toBe('pouch');
    const updated = await pushOne(
      owner,
      mutation(householdId, 'mealPreset', 'update', { quantity: 2.5 }, { id, baseVersion: 1 }),
    );
    expect(updated.status).toBe('applied');
    expect(updated.record?.data).toMatchObject({ quantity: 2.5, quantityUnit: 'pouch' });
  });
  it('a food-only meal preset round-trips, an amount clears, and half an amount is refused', async () => {
    const { householdId, refs } = await world.household();
    const owner = world.people().owner.client;
    const petId = refs.petId;
    const create = (fields: Record<string, unknown>, id = uid()) =>
      pushOne(owner, mutation(householdId, 'mealPreset', 'create', { petId, ...fields }, { id }));
    // The envelope leaves the keys out (CON-petcare-003 2.2): a missing row or a null both fail.
    const noAmount = (data: Record<string, unknown> | undefined) => {
      expect(data).toBeDefined();
      expect(data).not.toHaveProperty('quantity');
      expect(data).not.toHaveProperty('quantityUnit');
    };
    const pulled = async () => {
      const { changes } = await pullAll(world.people().caretaker.client);
      return new Map(
        (changes as unknown as { id: string; type: string; data: Record<string, unknown> }[])
          .filter((c) => c.type === 'mealPreset')
          .map((c) => [c.id, c.data]),
      );
    };

    const foodOnly = await create({ foodName: 'Treat' });
    expect(foodOnly.status).toBe('applied');
    noAmount(foodOnly.record?.data);
    const foodOnlyId = foodOnly.record?.id ?? '';
    expect(foodOnlyId).not.toBe('');
    for (const half of [{ quantity: 1 }, { quantityUnit: 'cup' }]) {
      const result = await create({ foodName: 'Half', ...half });
      expect(result.status, JSON.stringify(half)).toBe('rejected');
      expect(result.error?.code, JSON.stringify(half)).toBe('invalid');
    }

    const kibble = uid();
    const other = uid();
    await create({ foodName: 'Kibble', quantity: 120, quantityUnit: 'g' }, kibble);
    await create({ foodName: 'Wet', quantity: 120, quantityUnit: 'g' }, other);

    const cleared = await pushOne(
      owner,
      mutation(
        householdId,
        'mealPreset',
        'update',
        { quantity: null, quantityUnit: null },
        { id: kibble, baseVersion: 1 },
      ),
    );
    expect(cleared.status).toBe('applied');
    // The cleared preset is read through a pull, not the push response.
    const afterClear = await pulled();
    expect(afterClear.has(kibble)).toBe(true);
    noAmount(afterClear.get(kibble));

    const halfClear = await pushOne(
      owner,
      mutation(
        householdId,
        'mealPreset',
        'update',
        { quantity: null },
        { id: other, baseVersion: 1 },
      ),
    );
    expect(halfClear.status).toBe('rejected');
    expect(halfClear.error?.code).toBe('invalid');

    const refilled = await pushOne(
      owner,
      mutation(
        householdId,
        'mealPreset',
        'update',
        { quantity: 150, quantityUnit: 'g' },
        { id: kibble, baseVersion: 2 },
      ),
    );
    expect(refilled.status).toBe('applied');

    const presets = await pulled();
    expect(presets.has(foodOnlyId)).toBe(true);
    expect(presets.get(kibble)).toMatchObject({ quantity: 150, quantityUnit: 'g' });
    expect(presets.get(other)).toMatchObject({ quantity: 120, quantityUnit: 'g' });
    noAmount(presets.get(foodOnlyId));
  });

  describe('a concurrent edit of a meal preset amount (I-32)', () => {
    type Conflict = {
      field: string;
      kept_value: unknown;
      replaced_value: unknown;
      replaced_by: string;
      winning_by: string;
      created_at: Date;
      reason: string;
    };
    const conflictsOf = (id: string) =>
      world.query<Conflict>('SELECT * FROM conflicts WHERE record_id = $1 ORDER BY field', [id]);

    async function storedAt120g() {
      const { householdId, refs } = await world.household();
      const { owner, caretaker } = world.people();
      const id = uid();
      await pushOne(
        owner.client,
        mutation(
          householdId,
          'mealPreset',
          'create',
          { petId: refs.petId, foodName: 'Kibble', quantity: 120, quantityUnit: 'g' },
          { id },
        ),
      );
      return { householdId, owner, caretaker, id };
    }

    it('I-32: a concurrent edit of a meal preset amount writes a conflict for both halves when the update changed both', async () => {
      const { householdId, owner, caretaker, id } = await storedAt120g();
      // B pushes (2, g) from the current base: only the quantity changes.
      const b = await pushOne(
        caretaker.client,
        mutation(
          householdId,
          'mealPreset',
          'update',
          { quantity: 2, quantityUnit: 'g' },
          { id, baseVersion: 1 },
        ),
      );
      expect(b.status).toBe('applied');
      // A pushes (150, cup) from the older base: both halves change.
      const a = await pushOne(
        owner.client,
        mutation(
          householdId,
          'mealPreset',
          'update',
          { quantity: 150, quantityUnit: 'cup' },
          { id, baseVersion: 1 },
        ),
      );
      expect(a.status).toBe('merged');
      expect(a.conflictIds).toHaveLength(2);
      const rows = await conflictsOf(id);
      expect(rows.map((r) => r.field)).toEqual(['quantity', 'quantityUnit']);
      const [quantity, unit] = rows as [Conflict, Conflict];
      expect(quantity).toMatchObject({
        kept_value: 150,
        replaced_value: 2,
        replaced_by: caretaker.userId,
        winning_by: owner.userId,
        reason: 'concurrentFieldEdit',
      });
      expect(unit).toMatchObject({
        kept_value: 'cup',
        replaced_value: 'g',
        replaced_by: quantity.replaced_by,
        winning_by: quantity.winning_by,
        reason: 'concurrentFieldEdit',
      });
      expect(unit.created_at.getTime()).toBe(quantity.created_at.getTime());
    });

    it('control: one half changed by both writers gives one conflict only', async () => {
      const { householdId, owner, caretaker, id } = await storedAt120g();
      await pushOne(
        caretaker.client,
        mutation(householdId, 'mealPreset', 'update', { quantity: 2 }, { id, baseVersion: 1 }),
      );
      const a = await pushOne(
        owner.client,
        mutation(householdId, 'mealPreset', 'update', { quantity: 150 }, { id, baseVersion: 1 }),
      );
      expect(a.conflictIds).toHaveLength(1);
      const rows = await conflictsOf(id);
      expect(rows.map((r) => r.field)).toEqual(['quantity']);
    });
  });
});
