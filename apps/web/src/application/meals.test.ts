import { describe, expect, it } from 'vitest';
import { dayGroups, findRepeat, lastFed, tickedPreset } from './meals';
import type { StoredRecord } from './ports/record-store';

const MOMO = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const REX = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';

let n = 0;
const base = {
  householdId: 'h1',
  version: 1,
  updatedAt: '2026-12-17T00:00:00.000Z',
  deletedAt: null,
};

function meal(
  petId: string,
  occurredAt: string,
  extra: Record<string, unknown> = {},
  row: Partial<StoredRecord> = {},
): StoredRecord {
  n += 1;
  return {
    ...base,
    id: `meal-${String(n).padStart(3, '0')}`,
    type: 'careLog',
    createdBy: 'me',
    pending: false,
    data: {
      kind: 'meal',
      petId,
      occurredAt,
      foodName: 'Kibble',
      quantity: 120,
      quantityUnit: 'g',
      ...extra,
    },
    ...row,
  };
}

function preset(petId: string, data: Record<string, unknown>, id: string): StoredRecord {
  return {
    ...base,
    id,
    type: 'mealPreset',
    createdBy: 'me',
    pending: false,
    data: { petId, foodName: 'Kibble', quantity: 120, quantityUnit: 'g', ...data },
  };
}

const deleted = (r: StoredRecord): StoredRecord => ({
  ...r,
  deletedAt: '2026-12-17T01:00:00.000Z',
});
const withoutAmount = (r: StoredRecord): StoredRecord => ({
  ...r,
  data: Object.fromEntries(
    Object.entries(r.data).filter(([k]) => k !== 'quantity' && k !== 'quantityUnit'),
  ),
});

describe('meals model', () => {
  // AC-253
  it("reads last fed, the ticked preset and the repeat rule from every member's live meals", () => {
    // Thursday 17 December 2026, 19:00 in Kathmandu (UTC+5:45) is 13:15 UTC.
    const now = new Date('2026-12-17T13:15:00Z');
    const tz = 'Asia/Kathmandu';

    const mine = meal(MOMO, '2026-12-17T02:25:00Z'); // 08:10 local, today
    const sitas = meal(
      MOMO,
      '2026-12-17T12:05:00Z',
      { foodName: 'Chicken', quantity: 55 },
      { createdBy: 'sita', pending: true },
    ); // 17:50
    const gone = deleted(meal(MOMO, '2026-12-17T12:50:00Z', { foodName: 'Salmon' })); // newer, deleted
    const later = meal(MOMO, '2026-12-17T14:00:00Z', { foodName: 'Treat' }); // 19:45 local, later than now
    const rexMeal = meal(REX, '2026-12-17T13:00:00Z', { foodName: 'Biscuit' }); // another pet, newest
    const all = [mine, sitas, gone, later, rexMeal];

    // Last fed: newest live meal of that pet not later than now, whoever logged it, sent or not.
    expect(lastFed(all, MOMO, now)?.id).toBe(sitas.id);
    expect(lastFed(all, REX, now)?.id).toBe(rexMeal.id);
    expect(lastFed(all, 'nobody', now)).toBeUndefined();
    expect(lastFed([gone], MOMO, now)).toBeUndefined();
    // A meal later than now counts once now reaches it.
    expect(lastFed(all, MOMO, new Date('2026-12-17T14:00:00Z'))?.id).toBe(later.id);
    expect(lastFed(all, MOMO, new Date('2026-12-17T13:59:59Z'))?.id).toBe(sitas.id);

    // The ticked preset: food (trimmed, any case), amount and unit equal the newest meal of today.
    const chicken = preset(MOMO, { foodName: ' chicken ', quantity: 55 }, 'p-chicken');
    const kibble = preset(MOMO, {}, 'p-kibble');
    const kibble100 = preset(MOMO, { quantity: 100 }, 'p-kibble-100');
    const kibbleCup = preset(MOMO, { quantityUnit: 'cup' }, 'p-kibble-cup');
    const otherPet = preset(REX, { foodName: 'Chicken', quantity: 55 }, 'p-rex');
    const presets = [kibble, kibble100, kibbleCup, chicken, otherPet];
    expect(tickedPreset(presets, all, MOMO, now, tz)?.id).toBe('p-chicken');
    // The newest of today is the one that counts: with Sita's meal gone, it is Kibble 120 g.
    expect(tickedPreset(presets, [mine, deleted(sitas)], MOMO, now, tz)?.id).toBe('p-kibble');
    // No meal today, or no matching preset: none.
    expect(
      tickedPreset(presets, [meal(MOMO, '2026-12-16T12:00:00Z')], MOMO, now, tz),
    ).toBeUndefined();
    expect(tickedPreset([kibble100], [mine], MOMO, now, tz)).toBeUndefined();
    // Both without an amount match each other, and only each other.
    const plain = withoutAmount(meal(MOMO, '2026-12-17T12:30:00Z', { foodName: 'Rice' }));
    const rice = withoutAmount(preset(MOMO, { foodName: 'RICE' }, 'p-rice'));
    const rice50 = preset(MOMO, { foodName: 'Rice', quantity: 50 }, 'p-rice-50');
    expect(tickedPreset([rice50, rice], [plain], MOMO, now, tz)?.id).toBe('p-rice');
    expect(tickedPreset([rice50], [plain], MOMO, now, tz)).toBeUndefined();
    // A preset that was removed is never ticked.
    expect(tickedPreset([deleted(kibble)], [mine], MOMO, now, tz)).toBeUndefined();

    // The repeat rule: the same food within 30 minutes of the new time asks; 31 does not.
    const at = (iso: string) => new Date(iso);
    expect(findRepeat(all, MOMO, ' kibble ', at('2026-12-17T02:55:00Z'))?.id).toBe(mine.id); // +30
    expect(findRepeat(all, MOMO, 'Kibble', at('2026-12-17T01:55:00Z'))?.id).toBe(mine.id); // -30
    expect(findRepeat(all, MOMO, 'Kibble', at('2026-12-17T02:56:00Z'))).toBeUndefined(); // +31
    expect(findRepeat(all, MOMO, 'Kibble', at('2026-12-17T01:54:00Z'))).toBeUndefined(); // -31
    expect(findRepeat(all, MOMO, 'Salmon', at('2026-12-17T12:50:00Z'))).toBeUndefined(); // deleted
    expect(findRepeat(all, REX, 'Kibble', at('2026-12-17T02:25:00Z'))).toBeUndefined(); // other pet
    expect(findRepeat(all, MOMO, 'Dinner', at('2026-12-17T02:25:00Z'))).toBeUndefined(); // other food
    // Another member's unsent meal is read like any other.
    expect(findRepeat(all, MOMO, 'chicken', at('2026-12-17T12:30:00Z'))?.id).toBe(sitas.id);

    // Today and Yesterday follow the account's time zone, newest first, every member's meals.
    // 18:15 UTC on the 16th is 00:00 on the 17th in Kathmandu: Today. 18:14 is Yesterday.
    const midnight = meal(MOMO, '2026-12-16T18:15:00Z', { foodName: 'Midnight' });
    const beforeMidnight = meal(MOMO, '2026-12-16T18:14:00Z', { foodName: 'Late' });
    const older = meal(MOMO, '2026-12-16T05:00:00Z', { foodName: 'Old' }); // 16th 10:45 local: Yesterday
    const tooOld = meal(MOMO, '2026-12-14T05:00:00Z');
    const tomorrow = meal(MOMO, '2026-12-17T18:30:00Z'); // 18th 00:15 local
    const groups = dayGroups(
      [...all, midnight, beforeMidnight, older, tooOld, tomorrow],
      MOMO,
      now,
      tz,
    );
    expect(groups.map((g) => g.day)).toEqual(['today', 'yesterday']);
    expect(groups[0]?.meals.map((m) => m.id)).toEqual([later.id, sitas.id, mine.id, midnight.id]);
    expect(groups[1]?.meals.map((m) => m.id)).toEqual([beforeMidnight.id, older.id]);
    // A day with no meal shows no group.
    expect(dayGroups([mine], MOMO, now, tz).map((g) => g.day)).toEqual(['today']);
    expect(dayGroups([], MOMO, now, tz)).toEqual([]);

    // America/New_York, in winter UTC-5: 02:25 UTC on the 17th is 21:25 on the 16th.
    const ny = 'America/New_York';
    const nyNow = new Date('2026-12-17T03:00:00Z'); // 22:00 on the 16th
    const nyGroups = dayGroups([mine, sitas], MOMO, nyNow, ny);
    expect(nyGroups.map((g) => [g.day, g.meals.map((m) => m.id)])).toEqual([['today', [mine.id]]]);
    expect(lastFed([mine, sitas], MOMO, nyNow)?.id).toBe(mine.id);
    // 12:05 UTC is 07:05 on the 17th in New York: Today once the day is there, and 02:25 UTC is Yesterday.
    const nyNoon = dayGroups([mine, sitas], MOMO, new Date('2026-12-17T20:00:00Z'), ny);
    expect(nyNoon.map((g) => [g.day, g.meals.map((m) => m.id)])).toEqual([
      ['today', [sitas.id]],
      ['yesterday', [mine.id]],
    ]);
  });
});
