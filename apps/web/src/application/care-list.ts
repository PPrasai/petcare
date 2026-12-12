import { dateFromDayNumber, dayNumber, instantToLocalDate } from '@petcare/domain';
import { buildActivity } from './activity';
import type { ActivityEntry } from './activity';
import type { RecordStore, StoredRecord } from './ports/record-store';
import { isMeal } from './ranking';
import { TodayService } from './today-service';
import type { TodayItem } from './today';

/** Rows read and shown at a time inside one open group (INC-petcare-001 Q-K). */
export const PAGE_SIZE = 20;
/** How far ahead Upcoming looks (Q-J). */
export const LIST_DAYS = 30;
/** Undo is offered for ticks and skips this young (Q-N). */
export const UNDO_WINDOW_MS = 24 * 3_600_000;

const DAY_MS = 86_400_000;

export type UpcomingId = 'overdue' | 'today' | 'tomorrow' | 'laterWeek' | 'nextWeek' | 'later';
export type DoneId =
  | 'today'
  | 'yesterday'
  | 'earlierWeek'
  | 'lastWeek'
  | 'earlierMonth'
  | 'lastMonth'
  | 'earlierYear'
  | `year:${number}`;
export type ListMode = 'upcoming' | 'done';

export interface Group<R, Id extends string = string> {
  id: Id;
  /** For a past year's group: the year (its title is the number). */
  year?: number;
  count: number;
  rows: R[];
}

export interface UpcomingRow {
  item: TodayItem;
  /** Overdue (past), today (later today) or soon (a later day): the colour of the sub line. */
  status: 'overdue' | 'today' | 'soon';
}

/** An activity entry with the pet it belongs to (the Done list can cover every pet). */
export type DoneEntry = ActivityEntry & { petId: string; petName: string };
export interface DoneRow {
  entry: DoneEntry;
  undoable: boolean;
}

/**
 * The first day of the week as a JS weekday (0 = Sunday ... 6 = Saturday): the device locale's own
 * (`Intl.Locale` week info, whose 7 means Sunday), Sunday when the browser cannot tell (Q-S).
 */
export function weekStartDay(): number {
  try {
    const tag = typeof navigator !== 'undefined' ? navigator.language : 'en-US';
    const locale = new Intl.Locale(tag) as unknown as {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    return info ? info.firstDay % 7 : 0;
  } catch {
    return 0;
  }
}

/** Whether a Done entry can be taken back: a tick or skip, made in the last 24 hours (Q-N). */
export function isUndoable(entry: ActivityEntry, now: Date): boolean {
  if (entry.kind !== 'done') return false;
  const age = now.getTime() - Date.parse(entry.at);
  return age < UNDO_WINDOW_MS;
}

/** The first `pages` x 20 rows of a group, and whether there are more. */
export function pageOf<R>(
  group: { rows: readonly R[] },
  pages: number,
): { rows: R[]; hasMore: boolean } {
  const shown = Math.max(pages, 1) * PAGE_SIZE;
  return { rows: group.rows.slice(0, shown), hasMore: group.rows.length > shown };
}

const dowOf = (day: string): number => (dayNumber(day) + 4) % 7;
const shift = (day: string, by: number): string => dateFromDayNumber(dayNumber(day) + by);

/** The local date, as the user's week sees it. */
function calendar(now: Date, tz: string, weekStart: number) {
  const today = instantToLocalDate(now.getTime(), tz);
  const startOfWeek = shift(today, -((dowOf(today) - weekStart + 7) % 7));
  return {
    today,
    yesterday: shift(today, -1),
    tomorrow: shift(today, 1),
    startOfWeek,
    startOfLastWeek: shift(startOfWeek, -7),
    endOfWeek: shift(startOfWeek, 6),
    endOfNextWeek: shift(startOfWeek, 13),
    month: today.slice(0, 7),
    lastMonth: instantToLocalDate(
      Date.parse(`${today.slice(0, 7)}-01T12:00:00Z`) - 20 * DAY_MS,
      'UTC',
    ).slice(0, 7),
    year: today.slice(0, 4),
  };
}

const UPCOMING_ORDER: UpcomingId[] = [
  'overdue',
  'today',
  'tomorrow',
  'laterWeek',
  'nextWeek',
  'later',
];

/**
 * Upcoming: overdue, today and the next 30 days, in groups by local day, soonest first. A pet's own
 * items only (no meals, no reminder without a pet); empty groups are left out (Q-J, Q-T).
 */
export function groupUpcoming(
  items: readonly TodayItem[],
  now: Date,
  tz: string,
  weekStart: number = weekStartDay(),
): Group<UpcomingRow, UpcomingId>[] {
  const cal = calendar(now, tz, weekStart);
  const until = now.getTime() + LIST_DAYS * DAY_MS;
  const buckets = new Map<UpcomingId, UpcomingRow[]>();
  for (const item of items) {
    if (item.petId === null || isMeal(item)) continue;
    const at = Date.parse(item.occurrenceAt);
    if (at > until) continue;
    const day = instantToLocalDate(at, tz);
    let id: UpcomingId;
    let status: UpcomingRow['status'] = 'soon';
    if (day < cal.today) {
      id = 'overdue';
      status = 'overdue';
    } else if (day === cal.today) {
      id = 'today';
      status = at < now.getTime() ? 'overdue' : 'today';
    } else if (day === cal.tomorrow) id = 'tomorrow';
    else if (day <= cal.endOfWeek) id = 'laterWeek';
    else if (day <= cal.endOfNextWeek) id = 'nextWeek';
    else id = 'later';
    const list = buckets.get(id) ?? [];
    list.push({ item, status });
    buckets.set(id, list);
  }
  const byTime = (a: UpcomingRow, b: UpcomingRow) =>
    a.item.occurrenceAt.localeCompare(b.item.occurrenceAt) || a.item.key.localeCompare(b.item.key);
  return UPCOMING_ORDER.flatMap((id) => {
    const rows = (buckets.get(id) ?? []).sort(byTime);
    return rows.length === 0 ? [] : [{ id, count: rows.length, rows }];
  });
}

const DONE_ORDER = [
  'today',
  'yesterday',
  'earlierWeek',
  'lastWeek',
  'earlierMonth',
  'lastMonth',
  'earlierYear',
] as const;

/**
 * Done: the activity entries in groups by local day, newest first: Today, Yesterday, Earlier this
 * week, Last week, Earlier this month, Last month, Earlier this year, then one per past year. An
 * entry goes to the first group that matches; empty groups are left out (Q-S).
 */
export function groupDone(
  entries: readonly DoneEntry[],
  now: Date,
  tz: string,
  weekStart: number = weekStartDay(),
): Group<DoneRow, DoneId>[] {
  const cal = calendar(now, tz, weekStart);
  const buckets = new Map<string, DoneRow[]>();
  for (const entry of entries) {
    const day = instantToLocalDate(Date.parse(entry.at), tz);
    let id: DoneId;
    if (day === cal.today) id = 'today';
    else if (day === cal.yesterday) id = 'yesterday';
    else if (day >= cal.startOfWeek) id = 'earlierWeek';
    else if (day >= cal.startOfLastWeek) id = 'lastWeek';
    else if (day.slice(0, 7) === cal.month) id = 'earlierMonth';
    else if (day.slice(0, 7) === cal.lastMonth) id = 'lastMonth';
    else if (day.slice(0, 4) === cal.year) id = 'earlierYear';
    else id = `year:${Number(day.slice(0, 4))}`;
    const list = buckets.get(id) ?? [];
    list.push({ entry, undoable: isUndoable(entry, now) });
    buckets.set(id, list);
  }
  const years = [...buckets.keys()]
    .filter((id): id is `year:${number}` => id.startsWith('year:'))
    .sort((a, b) => Number(b.slice(5)) - Number(a.slice(5)));
  const newest = (a: DoneRow, b: DoneRow) =>
    b.entry.at.localeCompare(a.entry.at) || b.entry.key.localeCompare(a.entry.key);
  return [...DONE_ORDER, ...years].flatMap((id) => {
    const rows = (buckets.get(id) ?? []).sort(newest);
    if (rows.length === 0) return [];
    const group: Group<DoneRow, DoneId> = { id, count: rows.length, rows };
    if (id.startsWith('year:')) group.year = Number(id.slice(5));
    return [group];
  });
}

/** Where a list is read from and for whom. */
export interface ListContext {
  now: Date;
  tz: string;
  userId: string;
  /** One pet, or every active pet. */
  petId: string | null;
}

const ACTIVITY_TYPES = [
  'pet',
  'careLog',
  'symptomEntry',
  'careCompletion',
  'careRoutine',
  'reminderCompletion',
  'reminder',
  'medicationDose',
  'medication',
] as const;

/** The care list page's reads and its Undo. Rows are read a page at a time from the local store. */
export class CareListService {
  private readonly today: TodayService;
  constructor(private readonly records: RecordStore) {
    this.today = new TodayService(records);
  }

  private async upcoming(householdId: string, ctx: ListContext) {
    const view = await this.today.view(householdId, {
      now: ctx.now,
      tz: ctx.tz,
      userId: ctx.userId,
      petId: ctx.petId,
      horizonDays: LIST_DAYS,
    });
    return groupUpcoming(
      [...view.overdue, ...view.today, ...view.snoozed, ...view.upcoming],
      ctx.now,
      ctx.tz,
    );
  }

  private async done(householdId: string, ctx: ListContext) {
    const all: StoredRecord[] = (
      await Promise.all(ACTIVITY_TYPES.map((type) => this.records.list(type, householdId)))
    ).flat();
    const pets = all.filter(
      (r) =>
        r.type === 'pet' &&
        r.deletedAt === null &&
        !r.data.archivedAt &&
        (ctx.petId === null || r.id === ctx.petId),
    );
    const entries: DoneEntry[] = pets.flatMap((pet) =>
      buildActivity(all, pet.id).map((e) => ({
        ...e,
        petId: pet.id,
        petName: String(pet.data.name ?? ''),
      })),
    );
    return groupDone(entries, ctx.now, ctx.tz);
  }

  /** Every group of a list with its count (no rows). */
  async groups(householdId: string, mode: ListMode, ctx: ListContext) {
    const groups =
      mode === 'upcoming'
        ? await this.upcoming(householdId, ctx)
        : await this.done(householdId, ctx);
    return groups.map(({ id, year, count }) => ({ id, count, ...(year ? { year } : {}) }));
  }

  /** The first `pages` x 20 rows of one group, read from the store. */
  async page(
    householdId: string,
    mode: ListMode,
    groupId: string,
    pages: number,
    ctx: ListContext,
  ): Promise<{ rows: unknown[]; total: number; hasMore: boolean }> {
    const groups: Group<unknown>[] =
      mode === 'upcoming'
        ? await this.upcoming(householdId, ctx)
        : await this.done(householdId, ctx);
    const group = groups.find((g) => g.id === groupId);
    if (!group) return { rows: [], total: 0, hasMore: false };
    return { ...pageOf(group, pages), total: group.count };
  }

  /** Takes a tick back (Undo): deletes the completion the Done row is made from. */
  undo(entry: { recordType: string; key: string }): Promise<void> {
    return this.records.remove(entry.recordType as 'careCompletion', entry.key);
  }
}
