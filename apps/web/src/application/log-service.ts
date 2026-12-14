import { getEntity, instantToLocalDate, localToInstant, toMinor } from '@petcare/domain';
import type { Preferences, QuantityUnit } from '@petcare/domain';
import { toStored } from '../lib/format';
import { buildActivity } from './activity';
import type { ActivityEntry } from './activity';
import { buildHouseholdActivity } from './household-activity';
import type { HouseholdActivityEntry } from './household-activity';
import type { DocumentService } from './document-service';
import type { ExpenseService } from './expense-service';
import { addDays } from './health-logic';
import type { HealthService } from './health-service';
import { amountOf, liveMeals, sameCombination } from './meals';
import { matchMedicationTask } from './medication-match';
import type { MeasurementService } from './measurement-service';
import { InvalidInput } from './pet-service';
import type { FileGateway } from './ports/file-gateway';
import type { ImageReducer } from './ports/image-reducer';
import type { NewRecord, RecordStore, StoredRecord, WriteOp } from './ports/record-store';
import { changedFields, checkRecord } from './record-checks';
import type { TodayItem } from './today';
import type { TodayService } from './today-service';

/** The Log sheet's nine kinds, in the order of the mock (SPEC-petcare-002 slices P1 and P7). */
export const LOG_KINDS = [
  'meal',
  'walk',
  'medication',
  'grooming',
  'weight',
  'note',
  'expense',
  'vet',
  'photo',
] as const;
export type LogKind = (typeof LOG_KINDS)[number];

/** The walk lengths offered as one-tap chips. */
export const WALK_MINUTES = [15, 30, 45, 60] as const;
/** The grooming tasks offered; the contract also allows `other`. */
export const GROOMING_TASKS = ['bath', 'brushing', 'nailTrim', 'haircut', 'teeth', 'ears'] as const;
export type GroomingTask = (typeof GROOMING_TASKS)[number];
/** "Remind me again" choices, in days. */
export const AGAIN_DAYS = [1, 7, 14, 30, 90] as const;
/** How many presets the meal form shows first: the most recently updated ones (the rest sit behind "More presets"). */
export const PRESETS_SHOWN = 4;

/** The expense categories offered as chips on the sheet; the Expenses page has all nine. */
export const LOG_EXPENSE_CATEGORIES = ['food', 'vet', 'grooming', 'insurance'] as const;
/** The other five, behind the "More" chip, so no category is lost (PO-petcare-002 Q-12). */
export const LOG_EXPENSE_MORE = [
  'supplies',
  'medication',
  'boarding',
  'training',
  'other',
] as const;

/** An identical preset exists already (Q1 e): the field message "This preset already exists". */
export class PresetExists extends InvalidInput {
  constructor() {
    super('foodName');
    this.name = 'PresetExists';
  }
}

/** A meal's or preset's amount as typed: empty is no amount, else a number above zero. */
function parseAmount(raw: string): number | undefined {
  const text = raw.trim();
  if (text === '') return undefined;
  const quantity = Number(text.replace(',', '.'));
  if (!(Number.isFinite(quantity) && quantity > 0)) throw new InvalidInput('quantity');
  return quantity;
}

type LogPrefs = Pick<
  Preferences,
  'weightUnit' | 'lengthUnit' | 'temperatureUnit' | 'timeZone' | 'currency'
>;

const mealFields = (food: string, quantity: number | undefined, unit: QuantityUnit) => ({
  foodName: food,
  ...(quantity === undefined ? {} : { quantity, quantityUnit: unit }),
});

const presetData = (
  petId: string,
  food: string,
  quantity: number | undefined,
  unit: QuantityUnit,
) => ({
  petId,
  ...mealFields(food, quantity, unit),
});

/** One-step logging for the Log sheet. It writes the same records as the full forms do. */
export class LogService {
  constructor(
    private readonly measurements: MeasurementService,
    private readonly health: HealthService,
    private readonly expenses: ExpenseService,
    private readonly documents: DocumentService,
    private readonly files: FileGateway,
    private readonly reducer: ImageReducer,
    private readonly records: RecordStore,
    private readonly today: TodayService,
  ) {}

  /** A pet's meal presets, most recently updated first (all of them; the form shows four). */
  async presets(householdId: string, petId: string): Promise<StoredRecord[]> {
    const rows = await this.records.list('mealPreset', householdId);
    return rows
      .filter((r) => r.deletedAt === null && r.data.petId === petId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  }

  /** A pet's live meals (careLog kind meal) of every member, newest first (Last fed, Feeding's list). */
  async meals(householdId: string, petId: string): Promise<StoredRecord[]> {
    return liveMeals(await this.records.list('careLog', householdId), petId);
  }

  /** The live records that make up activity: logs, completions, notes and what they refer to. */
  private async activityRecords(householdId: string): Promise<StoredRecord[]> {
    const types = [
      'careLog',
      'symptomEntry',
      'careCompletion',
      'careRoutine',
      'reminderCompletion',
      'reminder',
      'medicationDose',
      'medication',
    ] as const;
    return (await Promise.all(types.map((type) => this.records.list(type, householdId)))).flat();
  }

  /** Recent activity (care logs, completions, notes) of one pet, newest first. */
  async activity(householdId: string, petId: string): Promise<ActivityEntry[]> {
    return buildActivity(await this.activityRecords(householdId), petId);
  }

  /** What everyone did for the given pets, newest first and bounded (Home "Recent care"). */
  async householdActivity(
    householdId: string,
    petIds: readonly string[],
  ): Promise<HouseholdActivityEntry[]> {
    return buildHouseholdActivity(await this.activityRecords(householdId), petIds);
  }

  removePreset(id: string): Promise<void> {
    return this.records.remove('mealPreset', id);
  }

  /**
   * Changes a preset's food, quantity and unit (DIS-petcare-009). An empty quantity clears the
   * amount: both it and the unit go (sent as `null`). The pair is one merge unit (CON-003 2.2,
   * I-32): whenever one of the two changes, the update holds both.
   */
  async updatePreset(
    id: string,
    input: { food: string; quantity: string; unit: QuantityUnit },
  ): Promise<StoredRecord> {
    const food = input.food.trim();
    if (food === '') throw new InvalidInput('foodName');
    const quantity = parseAmount(input.quantity);
    const current = await this.records.get('mealPreset', id);
    if (!current || current.deletedAt !== null) throw new InvalidInput('id');
    const next: Record<string, unknown> = {
      foodName: food,
      ...(quantity === undefined ? {} : { quantity, quantityUnit: input.unit }),
    };
    checkRecord('mealPreset', { ...current.data, ...next });
    const fields = changedFields(current.data, next, ['foodName', 'quantity', 'quantityUnit']);
    if ('quantity' in fields || 'quantityUnit' in fields) {
      fields.quantity = next.quantity ?? null;
      fields.quantityUnit = next.quantityUnit ?? null;
    }
    if (Object.keys(fields).length === 0) return current;
    return this.records.update('mealPreset', id, fields);
  }

  /**
   * Adds a preset on its own (Q1 b). The quantity may be empty: a food-only preset. Throws
   * `PresetExists` when an identical one exists (Q1 e), `InvalidInput` for a bad field.
   */
  async addPreset(
    householdId: string,
    input: { petId: string; food: string; quantity: string; unit: QuantityUnit },
  ): Promise<StoredRecord> {
    const food = input.food.trim();
    if (food === '') throw new InvalidInput('foodName');
    const quantity = parseAmount(input.quantity);
    const data = presetData(input.petId, food, quantity, input.unit);
    if ((await this.presets(householdId, input.petId)).some((p) => sameCombination(p.data, data))) {
      throw new PresetExists();
    }
    const [saved] = await this.write(householdId, [{ type: 'mealPreset', data }]);
    if (!saved) throw new Error('preset was not written');
    return saved;
  }

  /**
   * A meal with an optional quantity and time. With `savePreset` and no identical preset yet, the
   * meal is also remembered as a preset, with its amount or food only (both written together).
   * `presetSaved` says whether a preset was written (the toast, Q1-t).
   */
  async meal(
    householdId: string,
    input: {
      petId: string;
      food: string;
      quantity: string;
      unit: QuantityUnit;
      /** HH:MM, or empty for now. */
      time: string;
      savePreset: boolean;
    },
    prefs: Pick<Preferences, 'timeZone'>,
    now: Date,
  ): Promise<{ records: StoredRecord[]; presetSaved: boolean }> {
    const food = input.food.trim();
    if (food === '') throw new InvalidInput('foodName');
    const quantity = parseAmount(input.quantity);
    const items: NewRecord[] = [
      {
        type: 'careLog',
        data: {
          kind: 'meal',
          petId: input.petId,
          occurredAt: this.occurredAt(input.time, prefs.timeZone, now),
          ...mealFields(food, quantity, input.unit),
        },
      },
    ];
    if (input.savePreset) {
      const data = presetData(input.petId, food, quantity, input.unit);
      const same = (await this.presets(householdId, input.petId)).some((p) =>
        sameCombination(p.data, data),
      );
      if (!same) items.push({ type: 'mealPreset', data });
    }
    return {
      records: await this.write(householdId, items),
      presetSaved: items.length > 1,
    };
  }

  /** One tap on a preset logs that meal now. */
  mealFromPreset(householdId: string, preset: StoredRecord, now: Date): Promise<StoredRecord[]> {
    const d = preset.data;
    const amount = amountOf(d);
    return this.write(householdId, [
      {
        type: 'careLog',
        data: {
          kind: 'meal',
          petId: d.petId,
          occurredAt: now.toISOString(),
          foodName: d.foodName,
          ...(amount ? { quantity: amount.quantity, quantityUnit: amount.unit } : {}),
        },
      },
    ]);
  }

  /**
   * Edits a meal (Q4). A careLog cannot be updated (CON-003 2.2, I-15), so the edit is a
   * replacement in one local transaction: the new meal is created first, then the old one is
   * deleted. The new meal keeps the old one's local date; `time` (HH:MM) changes the time of day
   * (empty keeps it). Returns the new meal's id.
   */
  async editMeal(
    householdId: string,
    old: StoredRecord,
    input: { food: string; quantity: string; unit: QuantityUnit; time: string },
    prefs: Pick<Preferences, 'timeZone'>,
  ): Promise<string> {
    if (old.type !== 'careLog' || old.deletedAt !== null || old.data.kind !== 'meal') {
      throw new InvalidInput('id');
    }
    const food = input.food.trim();
    if (food === '') throw new InvalidInput('foodName');
    const quantity = parseAmount(input.quantity);
    const tz = prefs.timeZone;
    const was = String(old.data.occurredAt);
    const moved =
      input.time === ''
        ? undefined
        : localToInstant(instantToLocalDate(Date.parse(was), tz), input.time, tz);
    // The time field still holding the meal's own HH:MM keeps its instant, seconds included.
    const sameTime =
      moved === undefined ||
      Math.floor(moved.getTime() / 60_000) === Math.floor(Date.parse(was) / 60_000);
    const occurredAt = sameTime ? was : (moved as Date).toISOString();
    const data = {
      kind: 'meal',
      petId: old.data.petId,
      occurredAt,
      ...mealFields(food, quantity, input.unit),
    };
    checkRecord('careLog', data);
    // Nothing changed is not an edit: no replacement, so "logged by" stays with the first person (F-07).
    // The food is compared as written: a change of case is an edit.
    if (sameTime && old.data.foodName === food && sameCombination(old.data, data)) return old.id;
    const ops: WriteOp[] = [
      { op: 'create', type: 'careLog', data },
      { op: 'delete', type: 'careLog', id: old.id },
    ];
    const [id] = await this.records.writeMany(householdId, ops);
    if (!id) throw new Error('meal was not written');
    return id;
  }

  walk(householdId: string, petId: string, minutes: number, now: Date): Promise<StoredRecord[]> {
    return this.write(householdId, [
      {
        type: 'careLog',
        data: { kind: 'walk', petId, occurredAt: now.toISOString(), durationMin: minutes },
      },
    ]);
  }

  /** Grooming with one or more tasks, a note and an optional "remind me again". */
  async grooming(
    householdId: string,
    input: {
      petId: string;
      tasks: GroomingTask[];
      note: string;
      againDays: number | null;
      /** The reminder's title (the app's language is the UI's business). */
      reminderTitle: string;
    },
    prefs: Pick<Preferences, 'timeZone'>,
    now: Date,
  ): Promise<StoredRecord[]> {
    if (input.tasks.length === 0) throw new InvalidInput('groomingTasks');
    const note = input.note.trim();
    return this.write(householdId, [
      {
        type: 'careLog',
        data: {
          kind: 'grooming',
          petId: input.petId,
          occurredAt: now.toISOString(),
          groomingTasks: input.tasks,
          ...(note ? { note } : {}),
        },
      },
      ...this.again(input.petId, input.reminderTitle, 'grooming', input.againDays, '', prefs, now),
    ]);
  }

  /**
   * A medication given. If it matches an open dose of the pet's medication (ADR-14), the dose is
   * checked off in the same transaction; `matched` is that task, for the toast. Undo is `undo()`
   * on the returned records.
   */
  async medication(
    householdId: string,
    input: {
      petId: string;
      name: string;
      /** The current medication picked by its chip. */
      medicationId?: string;
      route: 'oral' | 'topical';
      dose: string;
      /** HH:MM, or empty for now. */
      time: string;
      againDays: number | null;
      reminderTitle: string;
    },
    ctx: { userId: string; prefs: Pick<Preferences, 'timeZone'> },
    now: Date,
  ): Promise<{ records: StoredRecord[]; matched: TodayItem | null }> {
    const name = input.name.trim();
    if (name === '') throw new InvalidInput('medicationName');
    const tz = ctx.prefs.timeZone;
    const view = await this.today.view(householdId, {
      now,
      tz,
      userId: ctx.userId,
      petId: input.petId,
    });
    const matched = matchMedicationTask(
      name,
      input.petId,
      [...view.overdue, ...view.today],
      input.medicationId,
    );
    const medicationId = matched?.sourceId ?? input.medicationId;
    const dose = input.dose.trim();
    const items: NewRecord[] = [
      {
        type: 'careLog',
        data: {
          kind: 'medication',
          petId: input.petId,
          occurredAt: this.occurredAt(input.time, tz, now),
          medicationName: name,
          ...(medicationId ? { medicationId } : {}),
          route: input.route,
          ...(dose ? { doseText: dose } : {}),
        },
      },
    ];
    if (matched) {
      items.push({
        type: 'medicationDose',
        data: {
          medicationId: matched.sourceId,
          petId: input.petId,
          occurrenceAt: matched.occurrenceAt,
          givenAt: now.toISOString(),
          skipped: false,
        },
      });
    }
    items.push(
      ...this.again(
        input.petId,
        input.reminderTitle,
        'medication',
        input.againDays,
        input.time,
        ctx.prefs,
        now,
      ),
    );
    return { records: await this.write(householdId, items), matched };
  }

  /** Takes back what a log wrote (the Undo toast): every record is deleted. */
  async undo(records: StoredRecord[]): Promise<void> {
    for (const r of records) {
      await this.records.remove(r.type, r.id);
      // A photo's file goes with its document, unless a queued change still needs it.
      if (r.type === 'document' && typeof r.data.fileId === 'string') {
        await this.files.discard(r.data.fileId);
      }
    }
  }

  /** A `once` reminder N days on, at the logged time or 09:00, born at `now` (AS-002 4.2). */
  private again(
    petId: string,
    title: string,
    category: 'grooming' | 'medication',
    days: number | null,
    time: string,
    prefs: Pick<Preferences, 'timeZone'>,
    now: Date,
  ): NewRecord[] {
    if (days === null) return [];
    return [
      {
        type: 'reminder',
        data: {
          petId,
          title,
          active: true,
          category,
          schedule: {
            tz: prefs.timeZone,
            kind: 'once',
            startOn: addDays(instantToLocalDate(now.getTime(), prefs.timeZone), days),
            times: [time || '09:00'],
            notBefore: now.toISOString(),
          },
        },
      },
    ];
  }

  private occurredAt(time: string, tz: string, now: Date): string {
    if (!time) return now.toISOString();
    return localToInstant(instantToLocalDate(now.getTime(), tz), time, tz).toISOString();
  }

  /** Validates every record with its entity schema, then writes them all or none. */
  private write(householdId: string, items: NewRecord[]): Promise<StoredRecord[]> {
    for (const item of items) {
      const parsed = getEntity(item.type).schema.safeParse(item.data);
      if (!parsed.success) throw new InvalidInput(parsed.error.issues[0]?.path.join('.') ?? '');
    }
    return this.records.createMany(householdId, items);
  }

  /** A weight as the user's unit shows it ("12.5" in kg or lb). Stored in kg. */
  async weight(
    householdId: string,
    petId: string,
    shown: number,
    prefs: LogPrefs,
    now: Date,
  ): Promise<StoredRecord[]> {
    if (!Number.isFinite(shown) || shown <= 0) throw new InvalidInput('value');
    const saved = await this.measurements.add(householdId, {
      petId,
      kind: 'weight',
      value: toStored('weight', shown, prefs),
      measuredAt: now.toISOString(),
    });
    return [saved];
  }

  async note(
    householdId: string,
    petId: string,
    description: string,
    now: Date,
  ): Promise<StoredRecord[]> {
    const text = description.trim();
    if (text === '') throw new InvalidInput('description');
    const saved = await this.health.add('symptomEntry', householdId, {
      petId,
      observedAt: now.toISOString(),
      description: text,
    });
    return [saved];
  }

  async expense(
    householdId: string,
    petId: string,
    amount: string,
    category: string,
    prefs: LogPrefs,
    now: Date,
  ): Promise<StoredRecord[]> {
    const saved = await this.expenses.add(householdId, {
      petId,
      spentOn: instantToLocalDate(now.getTime(), prefs.timeZone),
      category,
      amount,
      currency: prefs.currency,
      note: '',
      fileId: '',
    });
    return [saved];
  }

  async vetVisit(
    householdId: string,
    petId: string,
    reason: string,
    cost: string,
    prefs: LogPrefs,
    now: Date,
  ): Promise<StoredRecord[]> {
    const text = reason.trim();
    if (text === '') throw new InvalidInput('reason');
    const amount = cost.trim() === '' ? undefined : Number(cost.replace(',', '.'));
    if (amount !== undefined && (!Number.isFinite(amount) || amount < 0)) {
      throw new InvalidInput('cost');
    }
    const saved = await this.health.add('vetVisit', householdId, {
      petId,
      visitedOn: instantToLocalDate(now.getTime(), prefs.timeZone),
      reason: text,
      ...(amount === undefined
        ? {}
        : { costMinor: toMinor(amount, prefs.currency), currency: prefs.currency }),
    });
    return [saved];
  }

  /**
   * Reduces the photo like a pet photo (QA-35: long edge 768 px, no EXIF), keeps it on the device
   * (uploaded by the next sync) and files it under the pet. Throws `PhotoUnusable` for a file
   * that cannot be decoded; nothing is written then.
   */
  async photo(householdId: string, petId: string, file: File): Promise<StoredRecord[]> {
    const reduced = await this.reducer.reduce(file);
    const { fileId } = await this.files.attach(
      householdId,
      new File([reduced], 'photo.jpg', { type: reduced.type || 'image/jpeg' }),
    );
    const saved = await this.documents.add(householdId, {
      petId,
      title: file.name || 'photo',
      category: 'photo',
      fileId,
    });
    return [saved];
  }
}
