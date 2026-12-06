import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivityEntry } from './activity';
import { groupDone, groupUpcoming, isUndoable, pageOf } from './care-list';
import type { DoneEntry } from './care-list';
import type { TodayItem } from './today';

const TZ = 'America/New_York';
// Thursday 17 December 2026 12:00 in New York (UTC-5).
const NOW = new Date('2026-12-17T17:00:00Z');
const SUNDAY = 0;

let n = 0;
const item = (at: string, over: Partial<TodayItem> = {}): TodayItem => ({
  key: `k${n++}`,
  sourceType: 'careRoutine',
  sourceId: 's',
  petId: 'p1',
  petName: 'Momo',
  title: 'Walk',
  occurrenceAt: at,
  skipped: false,
  doneBy: null,
  snoozedUntil: null,
  ...over,
});
const done = (
  at: string,
  over: Partial<Extract<ActivityEntry, { kind: 'done' }>> = {},
  by = 'me',
): DoneEntry => ({
  key: `d${n++}`,
  at,
  by,
  kind: 'done',
  title: 'Walk',
  skipped: false,
  recordType: 'careCompletion',
  petId: 'p1',
  petName: 'Momo',
  ...over,
});
const ids = (groups: { id: string; count: number }[]) => groups.map((g) => `${g.id}:${g.count}`);

afterEach(() => vi.unstubAllGlobals());

describe('care-list', () => {
  it('undo is offered only for ticks and skips of the last 24 hours', () => {
    const t0 = NOW.getTime();
    const ago = (ms: number) => new Date(t0 - ms).toISOString();
    const H = 3_600_000;
    const M = 60_000;
    expect(isUndoable(done(ago(23 * H + 59 * M)), NOW)).toBe(true);
    expect(isUndoable(done(ago(24 * H + M)), NOW)).toBe(false);
    expect(isUndoable(done(ago(H), { skipped: true }), NOW)).toBe(true);
    expect(isUndoable(done(ago(H), { recordType: 'medicationDose' }), NOW)).toBe(true);
    const log = (entry: Partial<ActivityEntry>) =>
      ({ key: 'l', at: ago(H), by: 'me', ...entry }) as ActivityEntry;
    expect(isUndoable(log({ kind: 'walk', minutes: 45 }), NOW)).toBe(false);
    // A medication log that ticked a dose is one line: the log, not a tick.
    expect(isUndoable(log({ kind: 'medication', name: 'Carprofen' }), NOW)).toBe(false);
    expect(isUndoable(log({ kind: 'note', text: 'Itching' }), NOW)).toBe(false);
    // So nothing outside Today and Yesterday is undoable.
    const groups = groupDone(
      [done(ago(H)), done(ago(30 * H)), done(ago(5 * 24 * H)), done(ago(40 * 24 * H))],
      NOW,
      TZ,
      SUNDAY,
    );
    for (const g of groups) {
      for (const r of g.rows) {
        if (r.undoable) expect(['today', 'yesterday']).toContain(g.id);
      }
    }
  });

  it('groups by period, keeps the 30-day range and pages each group by twenty', () => {
    // Upcoming, Thursday 17 December in New York.
    const at = (day: string, time = '15:00') => `${day}T${time}:00Z`;
    const up = groupUpcoming(
      [
        item(at('2026-12-15', '14:00')), // overdue (10:00 local on the 15th)
        item(at('2026-12-17', '13:00')), // today 08:00 local, already past
        item(at('2026-12-17', '23:00')), // today
        item(at('2026-12-18')), // tomorrow
        item(at('2026-12-19')), // Saturday: later this week
        item(at('2026-12-20')), // Sunday: next week
        item(at('2026-12-26')), // Saturday: next week
        item(at('2026-12-27')), // later
        item(at('2027-01-16', '16:00')), // 11:00 local, inside 30 days
        item(at('2027-01-16', '18:00')), // 13:00 local, past 30 days: out
        item(at('2026-12-18'), { routineKind: 'feeding' }), // a meal: out
        item(at('2026-12-18'), { petId: null, petName: null }), // not a pet's: out
      ],
      NOW,
      TZ,
      SUNDAY,
    );
    expect(ids(up)).toEqual([
      'overdue:1',
      'today:2',
      'tomorrow:1',
      'laterWeek:1',
      'nextWeek:2',
      'later:2',
    ]);
    expect(up[0]?.rows[0]?.status).toBe('overdue');
    expect(up[1]?.rows.map((r) => r.status)).toEqual(['overdue', 'today']);

    // On a Saturday, tomorrow is next week and Later this week is empty (and left out).
    const sat = new Date('2026-12-19T17:00:00Z');
    const onSat = groupUpcoming(
      [item(at('2026-12-20')), item(at('2026-12-22')), item(at('2026-12-27'))],
      sat,
      TZ,
      SUNDAY,
    );
    expect(ids(onSat)).toEqual(['tomorrow:1', 'nextWeek:1', 'later:1']);

    // Done, first matching group, by local day across midnight and a DST change.
    const hist = groupDone(
      [
        done('2026-12-17T05:00:00Z'), // 00:00 on the 17th: today
        done('2026-12-17T04:59:00Z'), // 23:59 on the 16th: yesterday
        done('2026-12-14T15:00:00Z'), // Monday: earlier this week
        done('2026-12-10T15:00:00Z'), // last week
        done('2026-12-03T15:00:00Z'), // earlier this month
        done('2026-11-20T15:00:00Z'), // last month
        done('2026-03-08T06:59:00Z'), // 01:59 EST, before the DST jump: earlier this year
        done('2025-06-01T15:00:00Z'),
        done('2024-06-01T15:00:00Z'),
      ],
      NOW,
      TZ,
      SUNDAY,
    );
    expect(ids(hist)).toEqual([
      'today:1',
      'yesterday:1',
      'earlierWeek:1',
      'lastWeek:1',
      'earlierMonth:1',
      'lastMonth:1',
      'earlierYear:1',
      'year:2025:1',
      'year:2024:1',
    ]);
    expect(hist[7]?.year).toBe(2025);
    // Newest first inside a group.
    const two = groupDone(
      [done('2026-12-17T14:00:00Z'), done('2026-12-17T16:00:00Z')],
      NOW,
      TZ,
      SUNDAY,
    );
    expect(two[0]?.rows.map((r) => r.entry.at)).toEqual([
      '2026-12-17T16:00:00Z',
      '2026-12-17T14:00:00Z',
    ]);

    // Pages of 20.
    const rows = (count: number) => ({
      id: 'later',
      count,
      rows: Array.from({ length: count }, (_, i) => i),
    });
    const shape = (count: number, pages: number) => {
      const p = pageOf(rows(count), pages);
      return [p.rows.length, p.hasMore];
    };
    expect(shape(19, 1)).toEqual([19, false]);
    expect(shape(20, 1)).toEqual([20, false]);
    expect(shape(21, 1)).toEqual([20, true]);
    expect(shape(21, 2)).toEqual([21, false]);
    expect(shape(40, 1)).toEqual([20, true]);
    expect(shape(40, 2)).toEqual([40, false]);
  });

  it("the week starts on the locale's first day and on Sunday when unknown", async () => {
    const { weekStartDay } = await import('./care-list');
    // Sunday 20 December 2026 12:00 in New York; Monday 14 December is a day of last week or this week.
    const now = new Date('2026-12-20T17:00:00Z');
    const monday = [done('2026-12-14T17:00:00Z')];
    const fake = (info: unknown) =>
      vi.stubGlobal('Intl', {
        ...Intl,
        Locale: class {
          getWeekInfo = info === undefined ? undefined : () => info;
          weekInfo = undefined;
        },
      });
    fake({ firstDay: 7 });
    expect(weekStartDay()).toBe(0);
    expect(groupDone(monday, now, TZ)[0]?.id).toBe('lastWeek');
    fake({ firstDay: 1 });
    expect(weekStartDay()).toBe(1);
    expect(groupDone(monday, now, TZ)[0]?.id).toBe('earlierWeek');
    fake(undefined);
    expect(weekStartDay()).toBe(0);
    vi.stubGlobal('Intl', {
      ...Intl,
      Locale: class {
        getWeekInfo = undefined;
        weekInfo = { firstDay: 1 };
      },
    });
    expect(weekStartDay()).toBe(1);
  });
});
