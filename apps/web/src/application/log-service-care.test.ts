import { describe, expect, it } from 'vitest';
import { DocumentService } from './document-service';
import { ExpenseService } from './expense-service';
import { HealthService } from './health-service';
import { LogService, PresetExists } from './log-service';
import { MeasurementService } from './measurement-service';
import type { FileGateway } from './ports/file-gateway';
import type { RecordStore, StoredRecord, WriteOp } from './ports/record-store';
import { TodayService } from './today-service';

const PET = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const CARPROFEN = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a31';
const HOUSEHOLD = 'h1';
const NOW = new Date('2026-11-09T14:30:00Z');
const prefs = {
  weightUnit: 'kg',
  lengthUnit: 'cm',
  temperatureUnit: 'c',
  timeZone: 'UTC',
  currency: 'USD',
} as const;
const ctx = { userId: 'me', prefs };

/** One outbox entry as the local store queues it (CON-petcare-003 2.5.2). */
interface Queued {
  op: 'create' | 'update' | 'delete';
  type: string;
  id: string;
  fields?: Record<string, unknown>;
}

function setup() {
  const rows: StoredRecord[] = [];
  const outbox: Queued[] = [];
  const state = { failWrite: false };
  const store: RecordStore = {
    list: (type) => Promise.resolve(rows.filter((r) => r.type === type && r.deletedAt === null)),
    get: (type, id) => Promise.resolve(rows.find((r) => r.type === type && r.id === id)),
    create: (type, householdId, data) => {
      const row: StoredRecord = {
        id: `id-${String(rows.length).padStart(3, '0')}`,
        type,
        householdId,
        version: 1,
        createdBy: 'me',
        updatedAt: NOW.toISOString(),
        deletedAt: null,
        pending: true,
        data,
      };
      rows.push(row);
      return Promise.resolve(row);
    },
    // The documented semantics of the local store: all or none, one outbox entry per op, an
    // update is appended, a delete of an unsent create leaves no entry.
    writeMany: (householdId, ops: WriteOp[]) => {
      if (state.failWrite) return Promise.reject(new Error('disk full'));
      const created: string[] = [];
      for (const op of ops) {
        if (op.op === 'create') {
          const id = op.id ?? `id-${String(rows.length).padStart(3, '0')}`;
          rows.push({
            id,
            type: op.type,
            householdId,
            version: 1,
            createdBy: 'me',
            updatedAt: NOW.toISOString(),
            deletedAt: null,
            pending: true,
            data: op.data,
          });
          outbox.push({ op: 'create', type: op.type, id });
          created.push(id);
        } else if (op.op === 'update') {
          const row = rows.find((r) => r.id === op.id);
          if (row) row.data = { ...row.data, ...op.fields };
          outbox.push({ op: 'update', type: op.type, id: op.id, fields: op.fields });
        } else {
          const row = rows.find((r) => r.id === op.id);
          if (row) row.deletedAt = NOW.toISOString();
          const unsent = outbox.findIndex((q) => q.op === 'create' && q.id === op.id);
          if (unsent >= 0) outbox.splice(unsent, 1);
          else outbox.push({ op: 'delete', type: op.type, id: op.id });
        }
      }
      return Promise.resolve(created);
    },
    createMany: async (householdId, items) => {
      const out: StoredRecord[] = [];
      for (const i of items) out.push(await store.create(i.type, householdId, i.data));
      return out;
    },
    update: (type, id, fields) => {
      const row = rows.find((r) => r.type === type && r.id === id);
      if (!row) return Promise.reject(new Error('missing'));
      row.data = { ...row.data, ...fields };
      outbox.push({ op: 'update', type, id, fields });
      return Promise.resolve(row);
    },
    restore: () => Promise.reject(new Error('unused')),
    remove: (type, id) => {
      const row = rows.find((r) => r.type === type && r.id === id);
      if (row) row.deletedAt = NOW.toISOString();
      return Promise.resolve();
    },
  };
  const files: FileGateway = {
    attach: () => Promise.resolve({ fileId: '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c' }),
    open: () => Promise.resolve(null),
    release: () => undefined,
    discard: () => Promise.resolve(),
  };
  const service = new LogService(
    new MeasurementService(store),
    new HealthService(store, { next: () => 'id' }),
    new ExpenseService(store),
    new DocumentService(store),
    files,
    { reduce: () => Promise.resolve(new Blob(['x'])) },
    store,
    new TodayService(store),
  );
  return { rows, outbox, state, service };
}

function seedMedication(rows: StoredRecord[], name: string) {
  const base = {
    householdId: HOUSEHOLD,
    version: 1,
    createdBy: 'me',
    updatedAt: NOW.toISOString(),
    deletedAt: null,
    pending: false,
  };
  rows.push({ ...base, id: PET, type: 'pet', data: { name: 'Momo', species: 'dog' } });
  rows.push({
    ...base,
    id: CARPROFEN,
    type: 'medication',
    data: {
      petId: PET,
      name,
      schedule: { tz: 'UTC', kind: 'daily', startOn: '2026-11-08', times: ['08:00'] },
    },
  });
}

// QA-28 (service part): meals, presets, walks and grooming write the careLog shapes of CON-003.
describe('LogService care logs', () => {
  const meal = {
    petId: PET,
    food: 'Salmon kibble',
    quantity: '300',
    unit: 'g',
    time: '',
    savePreset: true,
  } as const;

  it('logs a meal and saves it as a preset in one write, once', async () => {
    const { rows, service } = setup();
    await service.meal(HOUSEHOLD, meal, prefs, NOW);
    await service.meal(HOUSEHOLD, meal, prefs, NOW);
    expect(rows.filter((r) => r.type === 'careLog')).toHaveLength(2);
    expect(rows.filter((r) => r.type === 'mealPreset')).toHaveLength(1);
    expect(rows[0]?.data).toMatchObject({
      kind: 'meal',
      foodName: 'Salmon kibble',
      quantity: 300,
      quantityUnit: 'g',
    });
  });

  it('does not save a preset when asked not to', async () => {
    const { rows, service } = setup();
    const out = await service.meal(HOUSEHOLD, { ...meal, savePreset: false }, prefs, NOW);
    expect(rows.some((r) => r.type === 'mealPreset')).toBe(false);
    expect(out.presetSaved).toBe(false);
  });

  // INC-petcare-002 Q1 (a), (e): a preset with no amount is food only; an identical one is never saved twice.
  it('saves a food-only preset when the meal has no amount, once, and says whether it wrote one', async () => {
    const { rows, service } = setup();
    const first = await service.meal(HOUSEHOLD, { ...meal, quantity: '' }, prefs, NOW);
    const second = await service.meal(
      HOUSEHOLD,
      { ...meal, food: '  SALMON kibble ', quantity: '' },
      prefs,
      NOW,
    );
    expect(rows[0]?.data.quantity).toBeUndefined();
    expect(rows[0]?.data.quantityUnit).toBeUndefined();
    const presets = rows.filter((r) => r.type === 'mealPreset');
    expect(presets).toHaveLength(1);
    expect(presets[0]?.data).toEqual({ petId: PET, foodName: 'Salmon kibble' });
    expect(first.presetSaved).toBe(true);
    expect(second.presetSaved).toBe(false);
    // The same food with an amount is another preset.
    const third = await service.meal(HOUSEHOLD, meal, prefs, NOW);
    expect(third.presetSaved).toBe(true);
    expect(rows.filter((r) => r.type === 'mealPreset')).toHaveLength(2);
  });

  it('adds a preset on its own, refuses an identical one, and takes no amount', async () => {
    const { rows, service } = setup();
    await service.addPreset(HOUSEHOLD, {
      petId: PET,
      food: ' Kibble ',
      quantity: '120',
      unit: 'g',
    });
    await service.addPreset(HOUSEHOLD, { petId: PET, food: 'Chicken', quantity: '', unit: 'g' });
    const presets = rows.filter((r) => r.type === 'mealPreset');
    expect(presets.map((p) => p.data)).toEqual([
      { petId: PET, foodName: 'Kibble', quantity: 120, quantityUnit: 'g' },
      { petId: PET, foodName: 'Chicken' },
    ]);
    await expect(
      service.addPreset(HOUSEHOLD, { petId: PET, food: 'kibble', quantity: '120', unit: 'g' }),
    ).rejects.toBeInstanceOf(PresetExists);
    await expect(
      service.addPreset(HOUSEHOLD, { petId: PET, food: 'CHICKEN ', quantity: '', unit: 'cup' }),
    ).rejects.toBeInstanceOf(PresetExists);
    await expect(
      service.addPreset(HOUSEHOLD, { petId: PET, food: '', quantity: '1', unit: 'g' }),
    ).rejects.toMatchObject({ path: 'foodName' });
    await expect(
      service.addPreset(HOUSEHOLD, { petId: PET, food: 'X', quantity: '0', unit: 'g' }),
    ).rejects.toMatchObject({ path: 'quantity' });
    expect(rows.filter((r) => r.type === 'mealPreset')).toHaveLength(2);
  });

  // IF-108: the pet's live meals, newest first, for Last fed and the Feeding list.
  it('lists a pet’s live meals newest first, and no other pet’s, preset or deleted one', async () => {
    const { rows, service } = setup();
    const other = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a99';
    await service.meal(HOUSEHOLD, { ...meal, food: 'Early', time: '07:00' }, prefs, NOW);
    await service.meal(HOUSEHOLD, { ...meal, food: 'Late', time: '09:00' }, prefs, NOW);
    await service.meal(HOUSEHOLD, { ...meal, petId: other, food: 'Theirs' }, prefs, NOW);
    await service.meal(HOUSEHOLD, { ...meal, food: 'Gone', time: '08:00' }, prefs, NOW);
    const gone = rows.find((r) => r.data.foodName === 'Gone');
    if (gone) gone.deletedAt = NOW.toISOString();
    const meals = await service.meals(HOUSEHOLD, PET);
    expect(meals.map((m) => m.data.foodName)).toEqual(['Late', 'Early']);
    expect(meals.every((m) => m.type === 'careLog')).toBe(true);
  });

  it('logs a food-only preset as a meal with no amount', async () => {
    const { rows, service } = setup();
    await service.addPreset(HOUSEHOLD, { petId: PET, food: 'Chicken', quantity: '', unit: 'g' });
    const [preset] = await service.presets(HOUSEHOLD, PET);
    await service.mealFromPreset(HOUSEHOLD, preset as StoredRecord, NOW);
    expect(rows.at(-1)?.data).toEqual({
      kind: 'meal',
      petId: PET,
      occurredAt: NOW.toISOString(),
      foodName: 'Chicken',
    });
  });

  // DIS-petcare-009 (A-4): a preset's food, quantity and unit can be changed.
  it('edits a preset, and refuses an empty food or a bad quantity', async () => {
    const { rows, service } = setup();
    await service.meal(HOUSEHOLD, meal, prefs, NOW);
    const preset = rows.find((r) => r.type === 'mealPreset');
    if (!preset) throw new Error('no preset');
    await service.updatePreset(preset.id, { food: ' Wet food ', quantity: '1,5', unit: 'pouch' });
    expect(preset.data).toMatchObject({
      foodName: 'Wet food',
      quantity: 1.5,
      quantityUnit: 'pouch',
    });
    await expect(
      service.updatePreset(preset.id, { food: '', quantity: '2', unit: 'g' }),
    ).rejects.toMatchObject({ path: 'foodName' });
    for (const quantity of ['0', 'x']) {
      await expect(
        service.updatePreset(preset.id, { food: 'A', quantity, unit: 'g' }),
      ).rejects.toMatchObject({ path: 'quantity' });
    }
    expect(preset.data.foodName).toBe('Wet food');
  });

  it('refuses a meal with no food or a bad quantity and writes nothing', async () => {
    const { rows, service } = setup();
    await expect(service.meal(HOUSEHOLD, { ...meal, food: ' ' }, prefs, NOW)).rejects.toThrow();
    await expect(service.meal(HOUSEHOLD, { ...meal, quantity: '0' }, prefs, NOW)).rejects.toThrow();
    expect(rows).toHaveLength(0);
  });

  it('lists the newest presets first and logs one from a preset', async () => {
    const { rows, service } = setup();
    await service.meal(HOUSEHOLD, meal, prefs, NOW);
    await service.meal(HOUSEHOLD, { ...meal, food: 'Chicken', quantity: '55' }, prefs, NOW);
    const presets = await service.presets(HOUSEHOLD, PET);
    expect(presets.map((p) => p.data.foodName)).toEqual(['Chicken', 'Salmon kibble']);
    await service.mealFromPreset(HOUSEHOLD, presets[0] as StoredRecord, NOW);
    expect(rows.at(-1)?.data).toMatchObject({ kind: 'meal', foodName: 'Chicken', quantity: 55 });
  });

  it('logs a walk and grooming, with a once reminder when asked', async () => {
    const { rows, service } = setup();
    await service.walk(HOUSEHOLD, PET, 30, NOW);
    await service.grooming(
      HOUSEHOLD,
      {
        petId: PET,
        tasks: ['bath', 'ears'],
        note: ' oatmeal ',
        againDays: 14,
        reminderTitle: 'Bath, Ears',
      },
      prefs,
      NOW,
    );
    expect(rows[0]?.data).toMatchObject({ kind: 'walk', durationMin: 30 });
    expect(rows[1]?.data).toMatchObject({
      kind: 'grooming',
      groomingTasks: ['bath', 'ears'],
      note: 'oatmeal',
    });
    expect(rows[2]).toMatchObject({
      type: 'reminder',
      data: {
        category: 'grooming',
        title: 'Bath, Ears',
        schedule: {
          kind: 'once',
          startOn: '2026-11-23',
          times: ['09:00'],
          notBefore: NOW.toISOString(),
        },
      },
    });
    const none = { petId: PET, tasks: [], note: '', againDays: null, reminderTitle: '' };
    await expect(service.grooming(HOUSEHOLD, none, prefs, NOW)).rejects.toThrow();
  });
  // AC-263: the amount is one merge unit (CON-petcare-003 2.2, I-32).
  it('a preset edit sends the quantity and the unit together', async () => {
    const { rows, outbox, service } = setup();
    await service.addPreset(HOUSEHOLD, { petId: PET, food: 'Kibble', quantity: '120', unit: 'g' });
    const preset = rows.find((r) => r.type === 'mealPreset');
    if (!preset) throw new Error('no preset');
    outbox.length = 0;

    await service.updatePreset(preset.id, { food: 'Kibble', quantity: '120', unit: 'cup' });
    await service.updatePreset(preset.id, { food: 'Kibble', quantity: '2', unit: 'cup' });
    await service.updatePreset(preset.id, { food: 'Kibble', quantity: '', unit: 'cup' });
    await service.updatePreset(preset.id, { food: 'Kibble', quantity: '150', unit: 'g' });
    await service.updatePreset(preset.id, { food: 'Biscuit', quantity: '150', unit: 'g' });

    expect(outbox.map((q) => q.fields)).toEqual([
      { quantity: 120, quantityUnit: 'cup' },
      { quantity: 2, quantityUnit: 'cup' },
      { quantity: null, quantityUnit: null },
      { quantity: 150, quantityUnit: 'g' },
      { foodName: 'Biscuit' },
    ]);
    for (const q of outbox) {
      const f = q.fields ?? {};
      expect('quantity' in f).toBe('quantityUnit' in f);
    }
    expect(preset.data).toMatchObject({ foodName: 'Biscuit', quantity: 150, quantityUnit: 'g' });
  });

  it('a preset edit with nothing changed, or an amount already cleared, queues nothing', async () => {
    const { rows, outbox, service } = setup();
    await service.addPreset(HOUSEHOLD, { petId: PET, food: 'Chicken', quantity: '', unit: 'g' });
    const preset = rows.find((r) => r.type === 'mealPreset');
    if (!preset) throw new Error('no preset');
    outbox.length = 0;
    await service.updatePreset(preset.id, { food: 'Chicken', quantity: '', unit: 'cup' });
    expect(outbox).toEqual([]);
  });

  // AC-261: a careLog is never updated (CON-petcare-003 2.2, I-15); an edit is a replacement.
  describe('editMeal', () => {
    const synced = (rows: StoredRecord[]): StoredRecord => {
      const row: StoredRecord = {
        id: 'old-meal',
        type: 'careLog',
        householdId: HOUSEHOLD,
        version: 3,
        createdBy: 'sita',
        updatedAt: NOW.toISOString(),
        deletedAt: null,
        pending: false,
        data: {
          kind: 'meal',
          petId: PET,
          occurredAt: '2026-11-09T08:10:00.000Z',
          foodName: 'Kibble',
          quantity: 120,
          quantityUnit: 'g',
        },
      };
      rows.push(row);
      return row;
    };
    const edit = { food: ' Kibble ', quantity: '100', unit: 'g', time: '09:30' } as const;

    it('an edit replaces the meal in one transaction, create first, and never updates a careLog', async () => {
      const { rows, outbox, state, service } = setup();

      // A synced meal: the create, then the delete of the old id. The date stays the meal's own.
      const old = synced(rows);
      const id = await service.editMeal(HOUSEHOLD, old, edit, prefs);
      expect(outbox).toEqual([
        { op: 'create', type: 'careLog', id },
        { op: 'delete', type: 'careLog', id: 'old-meal' },
      ]);
      const created = rows.find((r) => r.id === id);
      expect(created?.data).toEqual({
        kind: 'meal',
        petId: PET,
        occurredAt: '2026-11-09T09:30:00.000Z',
        foodName: 'Kibble',
        quantity: 100,
        quantityUnit: 'g',
      });
      expect(old.deletedAt).not.toBeNull();

      // A meal whose create is still unsent: only the new create is left.
      outbox.length = 0;
      const first = await service.meal(HOUSEHOLD, { ...meal, savePreset: false }, prefs, NOW);
      const unsent = first.records[0] as StoredRecord;
      outbox.length = 0;
      outbox.push({ op: 'create', type: 'careLog', id: unsent.id });
      const id2 = await service.editMeal(HOUSEHOLD, unsent, edit, prefs);
      expect(outbox).toEqual([{ op: 'create', type: 'careLog', id: id2 }]);

      // The date is the old meal's local date, in the account's zone.
      const late = {
        ...synced([]),
        id: 'late',
        data: { ...old.data, occurredAt: '2026-11-09T23:30:00.000Z' },
      };
      rows.push(late);
      const east = { ...prefs, timeZone: 'Asia/Kathmandu' };
      const id3 = await service.editMeal(HOUSEHOLD, late, { ...edit, time: '07:00' }, east);
      expect(rows.find((r) => r.id === id3)?.data.occurredAt).toBe('2026-11-10T01:15:00.000Z');

      // A failed write leaves the records and the outbox unchanged.
      const sync2 = synced([]);
      const before = JSON.stringify(rows);
      const queued = outbox.length;
      state.failWrite = true;
      await expect(service.editMeal(HOUSEHOLD, { ...sync2, id: 'x' }, edit, prefs)).rejects.toThrow(
        'disk full',
      );
      expect(JSON.stringify(rows)).toBe(before);
      expect(outbox).toHaveLength(queued);

      // Never an update of a careLog.
      expect(outbox.some((q) => q.op === 'update' && q.type === 'careLog')).toBe(false);
    });

    it('refuses an empty food or a bad quantity, and a record that is not a live meal', async () => {
      const { rows, outbox, service } = setup();
      const old = synced(rows);
      await expect(
        service.editMeal(HOUSEHOLD, old, { ...edit, food: ' ' }, prefs),
      ).rejects.toMatchObject({ path: 'foodName' });
      await expect(
        service.editMeal(HOUSEHOLD, old, { ...edit, quantity: '0' }, prefs),
      ).rejects.toMatchObject({ path: 'quantity' });
      await expect(
        service.editMeal(HOUSEHOLD, { ...old, data: { ...old.data, kind: 'walk' } }, edit, prefs),
      ).rejects.toMatchObject({ path: 'id' });
      expect(outbox).toEqual([]);
    });

    it('F-07: saving with nothing changed writes nothing and returns the same id', async () => {
      const { rows, outbox, service } = setup();
      const old = synced(rows);
      const before = rows.length;
      // The time field still holds the meal's own HH:MM (08:10 UTC), the food has spaces around it.
      const same = { food: ' Kibble ', quantity: '120', unit: 'g', time: '08:10' } as const;
      const id = await service.editMeal(HOUSEHOLD, old, same, prefs);
      expect(id).toBe('old-meal');
      expect(rows).toHaveLength(before);
      expect(outbox).toEqual([]);
      expect(old.deletedAt).toBeNull();
      // An empty time field also keeps the time.
      expect(await service.editMeal(HOUSEHOLD, old, { ...same, time: '' }, prefs)).toBe('old-meal');
      // A real change still replaces the meal.
      const changed = await service.editMeal(HOUSEHOLD, old, { ...same, quantity: '130' }, prefs);
      expect(changed).not.toBe('old-meal');
    });

    it('an edit may empty the amount', async () => {
      const { rows, service } = setup();
      const old = synced(rows);
      const id = await service.editMeal(HOUSEHOLD, old, { ...edit, quantity: '' }, prefs);
      expect(rows.find((r) => r.id === id)?.data.quantity).toBeUndefined();
      expect(rows.find((r) => r.id === id)?.data.quantityUnit).toBeUndefined();
    });
  });
});

// QA-29 (service part): the medication check-off.
describe('LogService medication', () => {
  const input = {
    petId: PET,
    name: 'Carprofen 25mg',
    route: 'oral',
    dose: '1 tablet',
    time: '',
    againDays: null,
    reminderTitle: '',
  } as const;

  it('writes the log and the dose together on a match, and Undo deletes both', async () => {
    const { rows, service } = setup();
    seedMedication(rows, 'Carprofen');
    const { records, matched } = await service.medication(HOUSEHOLD, input, ctx, NOW);
    expect(matched?.title).toBe('Carprofen');
    expect(records.map((r) => r.type)).toEqual(['careLog', 'medicationDose']);
    expect(records[0]?.data).toMatchObject({
      kind: 'medication',
      medicationName: 'Carprofen 25mg',
      medicationId: CARPROFEN,
      route: 'oral',
      doseText: '1 tablet',
    });
    expect(records[1]?.data).toMatchObject({
      medicationId: CARPROFEN,
      occurrenceAt: '2026-11-09T08:00:00Z',
      skipped: false,
    });
    await service.undo(records);
    expect(rows.filter((r) => r.type === 'careLog' || r.type === 'medicationDose')).toSatisfy(
      (all: StoredRecord[]) => all.every((r) => r.deletedAt !== null),
    );
  });

  it('writes only the log when nothing matches, or the name is under 3 characters', async () => {
    const { rows, service } = setup();
    seedMedication(rows, 'Rx');
    const none = await service.medication(HOUSEHOLD, { ...input, name: 'Rx 5mg' }, ctx, NOW);
    expect(none.matched).toBeNull();
    expect(none.records.map((r) => r.type)).toEqual(['careLog']);
    const short = await service.medication(HOUSEHOLD, { ...input, name: 'Rx' }, ctx, NOW);
    expect(short.records.map((r) => r.type)).toEqual(['careLog']);
  });

  it('adds a once reminder with the medication category', async () => {
    const { service } = setup();
    const { records } = await service.medication(
      HOUSEHOLD,
      { ...input, name: 'Apoquel', time: '20:00', againDays: 7, reminderTitle: 'Apoquel' },
      ctx,
      NOW,
    );
    expect(records.map((r) => r.type)).toEqual(['careLog', 'reminder']);
    expect(records[1]?.data).toMatchObject({
      category: 'medication',
      schedule: { startOn: '2026-11-16', times: ['20:00'] },
    });
  });
});
