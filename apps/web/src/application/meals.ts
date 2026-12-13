import { instantToLocalDate } from '@petcare/domain';
import { addDays } from './health-logic';
import type { StoredRecord } from './ports/record-store';

/** A meal this close in time (or closer) to a new one of the same food asks first (Q2 c). */
export const REPEAT_WINDOW_MIN = 30;

/**
 * The amount of a meal or a preset, only when `quantity` is a number (absent and `null` are the
 * same: no amount). The one place that decides it (INC-petcare-002 Q1 f); never `Number()` of a
 * quantity that may be missing. The unit falls back to `g` as the preset editor does.
 */
export function amountOf(
  data: Record<string, unknown>,
): { quantity: number; unit: string } | undefined {
  const { quantity, quantityUnit } = data;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return undefined;
  return {
    quantity,
    unit: typeof quantityUnit === 'string' && quantityUnit !== '' ? quantityUnit : 'g',
  };
}

const foodOf = (data: Record<string, unknown>): string =>
  String(data.foodName ?? '')
    .trim()
    .toLowerCase();

/**
 * Whether a meal or a preset is the same combination as another one: the same food (ignoring
 * case and the spaces at the ends) and the same amount and unit, or both without an amount
 * (Q1 e, Q2 b). `a` and `b` are careLog or mealPreset data.
 */
export function sameCombination(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (foodOf(a) !== foodOf(b)) return false;
  const x = amountOf(a);
  const y = amountOf(b);
  if (x === undefined || y === undefined) return x === y;
  return x.quantity === y.quantity && x.unit === y.unit;
}

const ms = (r: StoredRecord): number => Date.parse(String(r.data.occurredAt));

/** The live meals (careLog kind meal) of everyone, newest first; of one pet when `petId` is given. */
export function liveMeals(all: readonly StoredRecord[], petId?: string): StoredRecord[] {
  return all
    .filter(
      (r) =>
        r.type === 'careLog' &&
        r.deletedAt === null &&
        r.data.kind === 'meal' &&
        (petId === undefined || r.data.petId === petId),
    )
    .sort((a, b) => ms(b) - ms(a) || b.id.localeCompare(a.id));
}

/**
 * Last fed (Q2 a): the newest live meal of the pet whose time is not later than `now`, whoever
 * logged it and whether sent or not. A meal saved for later counts once `now` reaches it.
 */
export function lastFed(
  all: readonly StoredRecord[],
  petId: string,
  now: Date,
): StoredRecord | undefined {
  return liveMeals(all, petId).find((m) => ms(m) <= now.getTime());
}

/**
 * The preset to tick in the meal form (Q2 b): the one that is the same combination as the pet's
 * newest meal of today (as Last fed reads it, not later than `now`), or `undefined`. `presets`
 * are the pet's mealPreset records.
 */
export function tickedPreset(
  presets: readonly StoredRecord[],
  all: readonly StoredRecord[],
  petId: string,
  now: Date,
  tz: string,
): StoredRecord | undefined {
  const today = instantToLocalDate(now.getTime(), tz);
  const newest = lastFed(all, petId, now);
  if (!newest || instantToLocalDate(ms(newest), tz) !== today) return undefined;
  return presets.find(
    (p) =>
      p.type === 'mealPreset' &&
      p.deletedAt === null &&
      p.data.petId === petId &&
      sameCombination(p.data, newest.data),
  );
}

/**
 * The repeat rule (Q2 c): a live meal of the same pet with the same food (trimmed, any case)
 * 30 minutes or less from the new meal's time. Returns the nearest such meal, or `undefined`
 * when the meal logs at once.
 */
export function findRepeat(
  all: readonly StoredRecord[],
  petId: string,
  food: string,
  at: Date,
): StoredRecord | undefined {
  const key = food.trim().toLowerCase();
  const near = liveMeals(all, petId)
    .filter((m) => foodOf(m.data) === key)
    .map((m) => ({ m, gap: Math.abs(ms(m) - at.getTime()) }))
    .filter((x) => x.gap <= REPEAT_WINDOW_MIN * 60_000)
    .sort((a, b) => a.gap - b.gap);
  return near[0]?.m;
}

export type MealDay = 'today' | 'yesterday';

/**
 * Feeding's day groups (Q3-w): Today then Yesterday in the account's time zone, each with every
 * member's meals of the pet, newest first. A day with no meal has no group.
 */
export function dayGroups(
  all: readonly StoredRecord[],
  petId: string,
  now: Date,
  tz: string,
): { day: MealDay; meals: StoredRecord[] }[] {
  const today = instantToLocalDate(now.getTime(), tz);
  const yesterday = addDays(today, -1);
  const meals = liveMeals(all, petId);
  const groups: { day: MealDay; meals: StoredRecord[] }[] = [
    { day: 'today', meals: meals.filter((m) => instantToLocalDate(ms(m), tz) === today) },
    { day: 'yesterday', meals: meals.filter((m) => instantToLocalDate(ms(m), tz) === yesterday) },
  ];
  return groups.filter((g) => g.meals.length > 0);
}
