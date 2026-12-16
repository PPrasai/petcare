import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { DoneRow, ListContext, ListMode, UpcomingRow } from '../../application/care-list';
import type { StoredRecord } from '../../application/ports/record-store';
import type { MessageKey } from '../../i18n/en';
import { t } from '../../i18n/t';
import { useSessionStore } from '../../state/session';
import { Chip, Disclosure, EmptyState, Icon, Line, SegmentedControl } from '../../ui';
import { usePresence } from '../../ui/use-presence';
import { LoadError } from '../shared/LoadError';
import { PetAvatar } from '../shared/PetAvatar';
import { activityText, activityWhen } from '../shared/activity-text';
import { useCan, useCanDelete, useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { useWideScreen } from '../shared/use-wide-screen';
import { timeText, whenText } from '../shared/when';
import { usePageWindow } from './use-page-window';
import { useTickHold } from './use-tick-hold';
import type { HeldTick } from './use-tick-hold';

type GroupHead = { id: string; count: number; year?: number };

const UPCOMING_TITLES: Record<string, MessageKey> = {
  overdue: 'task.tag.overdue',
  today: 'task.tag.today',
  tomorrow: 'list.tomorrow',
  laterWeek: 'list.laterWeek',
  nextWeek: 'list.nextWeek',
  later: 'list.later',
};
const DONE_TITLES: Record<string, MessageKey> = {
  today: 'task.tag.today',
  yesterday: 'list.yesterday',
  earlierWeek: 'list.earlierWeek',
  lastWeek: 'list.lastWeek',
  earlierMonth: 'list.earlierMonth',
  lastMonth: 'list.lastMonth',
  earlierYear: 'list.earlierYear',
};
const groupTitle = (mode: ListMode, g: GroupHead): string =>
  g.year !== undefined
    ? new Intl.DateTimeFormat(undefined, { year: 'numeric', timeZone: 'UTC' }).format(
        Date.UTC(g.year, 5, 1),
      )
    : t((mode === 'upcoming' ? UPCOMING_TITLES : DONE_TITLES)[g.id] ?? 'list.later');

/** Which groups start open (INC-petcare-001 Q-S, Q-T): the ones that need action now, or the latest. */
function startsOpen(mode: ListMode, groups: GroupHead[], id: string): boolean {
  if (mode === 'done') return groups[0]?.id === id;
  const urgent = groups.filter((g) => g.id === 'overdue' || g.id === 'today');
  return urgent.length > 0 ? urgent.some((g) => g.id === id) : groups[0]?.id === id;
}

/** What Back restores, kept in the history entry's state (Q-L). */
class ListMemory {
  open: Record<string, boolean>;
  pages: Record<string, number>;
  scroll: Record<string, number>;
  constructor() {
    const saved = (window.history.state as { lp?: ListMemory } | null)?.lp;
    this.open = { ...saved?.open };
    this.pages = { ...saved?.pages };
    this.scroll = { ...saved?.scroll };
  }
  setOpen(key: string, value: boolean) {
    this.open[key] = value;
    this.save();
  }
  setPages(key: string, value: number) {
    this.pages[key] = value;
    this.save();
  }
  setScroll(key: string, value: number) {
    this.scroll[key] = value;
  }
  save() {
    const { open, pages, scroll } = this;
    window.history.replaceState(
      { ...(window.history.state as object | null), lp: { open, pages, scroll } },
      '',
    );
  }
}

/** Moves keyboard focus onto an element that is not normally in the tab order. */
const focusHeading = (el: HTMLElement | null) => {
  if (!el) return;
  el.setAttribute('tabindex', '-1');
  el.focus();
};

interface Shared {
  householdId: string;
  petId: string | null;
  tz: string;
  userId: string;
  version: unknown;
  memory: ListMemory;
  onLoaded: () => void;
  /** A group's rows are mounted (true) or gone (false): Back restores once every mounted group has its rows. */
  onMounted: (mounted: boolean) => void;
  who: (id: string) => string;
  held: ReadonlyMap<string, HeldTick>;
  onCheck: (row: UpcomingRow, pet: string) => void;
  onUndo: (row: DoneRow) => void;
  allPets: boolean;
  pets: ReadonlyMap<string, StoredRecord>;
}

function UpcomingLine({ row, s }: { row: UpcomingRow; s: Shared }) {
  const { item, status } = row;
  const canLog = useCan('create', 'careCompletion');
  const now = new Date();
  const pet = item.petId ? s.pets.get(item.petId) : undefined;
  const name = item.petName ?? '';
  const checked = s.held.has(item.key);
  const tickable =
    canLog &&
    (item.sourceType === 'medication' ||
      item.sourceType === 'careRoutine' ||
      item.sourceType === 'reminder');
  const when = item.snoozedUntil
    ? t('task.snoozedUntil', { time: timeText(item.snoozedUntil, s.tz) })
    : whenText(
        item,
        status === 'today' ? 'today' : status === 'overdue' ? 'overdue' : 'soon',
        now,
        s.tz,
      );
  return (
    <li
      className={`task ${checked ? 'checked' : ''}`}
      data-testid="list-row"
      data-hold-key={item.key}
    >
      {pet ? <PetAvatar pet={pet} size={28} /> : null}
      <span className="tt">
        <b>{item.title}</b>
        <span className={checked ? 'ok' : status}>{t('home.petWhen', { pet: name, when })}</span>
      </span>
      {tickable ? (
        <button
          type="button"
          className="chk"
          data-testid="list-check"
          aria-pressed={checked}
          aria-label={t(checked ? 'home.checkUndo' : 'home.check', {
            name: `${item.title} (${name})`,
          })}
          onClick={() => s.onCheck(row, name)}
        >
          {checked ? <Icon name="check" /> : null}
        </button>
      ) : null}
    </li>
  );
}

function DoneLineRow({ row, s }: { row: DoneRow; s: Shared }) {
  const { entry } = row;
  const canCare = useCanDelete('careCompletion');
  const canReminder = useCanDelete('reminderCompletion');
  const canDose = useCanDelete('medicationDose');
  const allowed =
    entry.kind === 'done' &&
    { careCompletion: canCare, reminderCompletion: canReminder, medicationDose: canDose }[
      entry.recordType
    ](entry.by);
  const text = activityText(entry);
  const pet = s.pets.get(entry.petId);
  const sub = t('activity.sub', {
    when: activityWhen(entry.at, s.tz, new Date()),
    who: s.who(entry.by),
  });
  return (
    <Line
      testId="list-row"
      lead={pet && s.allPets ? <PetAvatar pet={pet} size={28} /> : undefined}
      title={text}
      sub={s.allPets ? t('home.petWhen', { pet: entry.petName, when: sub }) : sub}
      actions={
        row.undoable && allowed ? (
          <button
            type="button"
            className="linkbtn"
            aria-label={t('list.undoName', { name: `${text} (${entry.petName})` })}
            onClick={() => s.onUndo(row)}
          >
            {t('toast.undo')}
          </button>
        ) : undefined
      }
    />
  );
}

/** The rows of one open group, a page of 20 at a time (Q-K). */
function GroupBody({ mode, id, s }: { mode: ListMode; id: string; s: Shared }) {
  const { careList } = useServices();
  const key = `${mode}:${id}`;
  const read = useCallback(
    async (pages: number) => {
      const ctx: ListContext = { now: new Date(), tz: s.tz, userId: s.userId, petId: s.petId };
      const r = await careList.page(s.householdId, mode, id, pages, ctx);
      return r as { rows: (UpcomingRow & DoneRow)[]; total: number; hasMore: boolean };
    },
    [careList, s.householdId, s.tz, s.userId, s.petId, mode, id],
  );
  const win = usePageWindow({
    read,
    active: true,
    pages: s.memory.pages[key] ?? 1,
    version: s.version,
    onPages: (pages) => s.memory.setPages(key, pages),
  });
  const { onMounted } = s;
  useEffect(() => {
    onMounted(true);
    return () => onMounted(false);
  }, [onMounted]);
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (win.loaded && !loadedOnce.current) {
      loadedOnce.current = true;
      s.onLoaded();
    }
  }, [win.loaded, s]);
  // A done row leaves when the hold ends (SPEC-petcare-003 5.12.4).
  const presence = usePresence(win.rows, (row) =>
    'item' in row && row.item ? row.item.key : (row as DoneRow).entry.key,
  );
  /* eslint-disable react-hooks/refs -- the page window hands back plain values and event handlers; its refs are only read inside callbacks, which the rule cannot see through the hook's return value */
  return (
    <>
      <ul
        className={mode === 'upcoming' ? 'plain' : undefined}
        onFocus={win.onFocusRows}
        {...presence.listProps}
      >
        {presence.rows.map(({ item: row }) =>
          mode === 'upcoming' ? (
            <UpcomingLine key={row.item.key} row={row} s={s} />
          ) : (
            <DoneLineRow key={row.entry.key} row={row} s={s} />
          ),
        )}
      </ul>
      <div ref={win.sentinel} aria-hidden="true" />
      {win.more !== 'hidden' ? (
        <button
          type="button"
          className="btn more"
          aria-disabled={win.more === 'loading' ? true : undefined}
          onClick={() => {
            if (win.more !== 'loading') win.loadMore();
          }}
        >
          {win.more === 'loading' ? (
            <>
              <span className="spin" aria-hidden="true" />
              {t('ui.loading')}
            </>
          ) : win.more === 'failed' ? (
            t('list.loadMoreFailed')
          ) : (
            t('activity.more')
          )}
        </button>
      ) : null}
      {win.total > 20 ? (
        <p className="status" role="status">
          {win.hasMore
            ? t('list.showing', { shown: win.rows.length, total: win.total })
            : t('list.everything')}
        </p>
      ) : null}
    </>
  );
  /* eslint-enable react-hooks/refs */
}

/** One column: Upcoming or Done, as group cards (or its loading, empty or error view). */
function ListColumn({
  mode,
  groups,
  view,
  s,
  heading,
  scrolls,
}: {
  mode: ListMode;
  groups: GroupHead[];
  view: ReactNode;
  s: Shared;
  heading: RefObject<HTMLHeadingElement | null>;
  scrolls: boolean;
}) {
  const [, rerender] = useState(0);
  return (
    <div className="stack groups" data-area={mode} data-scroll-root={scrolls ? '' : undefined}>
      <div className="sech">
        <h2 ref={heading}>{t(mode === 'upcoming' ? 'list.upcoming' : 'list.done')}</h2>
      </div>
      {view ??
        groups.map((g) => {
          const key = `${mode}:${g.id}`;
          const open = s.memory.open[key] ?? startsOpen(mode, groups, g.id);
          return (
            <Disclosure
              key={g.id}
              card
              level={3}
              title={groupTitle(mode, g)}
              count={g.count}
              {...(g.id === 'overdue' && mode === 'upcoming' ? { tone: 'overdue' } : {})}
              open={open}
              onOpenChange={(next) => {
                s.memory.setOpen(key, next);
                rerender((n) => n + 1);
              }}
            >
              <GroupBody mode={mode} id={g.id} s={s} />
            </Disclosure>
          );
        })}
    </div>
  );
}

/**
 * The care list (`/list`): every task and activity in group cards, paged as you scroll, with an
 * Upcoming and a Done mode (a switch on a phone, two columns from 860 px). INC-petcare-001 §2.2.
 */
export function ListPage() {
  const { pets, careList, households } = useServices();
  const householdId = useHouseholdId();
  const tz = useSessionStore((st) => st.preferences.timeZone);
  const userId = useSessionStore((st) => st.user?.id ?? '');
  const wide = useWideScreen();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const show = useToastStore((st) => st.show);
  const search = useSearch({ strict: false }) as { mode?: string; pet?: string };
  const mode: ListMode = search.mode === 'done' ? 'done' : 'upcoming';

  const petList = useQuery({
    queryKey: ['pet', householdId],
    queryFn: () => pets.list(householdId),
    enabled: householdId !== '',
  });
  const active = useMemo(
    () => (petList.data ?? []).filter((p) => !p.data.archivedAt),
    [petList.data],
  );
  const petMap = useMemo(() => new Map(active.map((p) => [p.id, p])), [active]);
  const petId = search.pet && petMap.has(search.pet) ? search.pet : null;
  const unknownPet = petList.isSuccess && search.pet !== undefined && petId === null;
  const go = useCallback(
    (next: { mode?: ListMode; pet?: string | null }) =>
      void navigate({
        to: '/list',
        search: {
          mode: next.mode ?? mode,
          ...((next.pet === undefined ? petId : next.pet)
            ? { pet: (next.pet ?? petId) as string }
            : {}),
        },
        replace: true,
        resetScroll: false,
      }),
    [navigate, mode, petId],
  );
  useEffect(() => {
    if (unknownPet) go({ pet: null });
  }, [unknownPet, go]);

  const members = useQuery({
    queryKey: ['members', householdId],
    queryFn: () => households.members(householdId),
    enabled: householdId !== '',
    retry: false,
  });
  const who = (id: string) =>
    id === userId
      ? t('activity.you')
      : (members.data?.find((m) => m.userId === id)?.name ?? t('activity.someone'));

  // The two lists' group headers: a phone shows the chosen mode, from 860 px both columns.
  const wants = (m: ListMode) => wide || mode === m;
  const useHeads = (m: ListMode) =>
    useQuery({
      queryKey: ['today', 'list', householdId, m, petId ?? 'all'],
      queryFn: () =>
        careList.groups(householdId, m, { now: new Date(), tz, userId, petId }) as Promise<
          GroupHead[]
        >,
      enabled: householdId !== '' && petList.isSuccess && !unknownPet && wants(m),
    });
  const upcoming = useHeads('upcoming');
  const done = useHeads('done');

  // Ticks hold the order like Home does (Q-E); the page's groups stay as they were meanwhile.
  const root = useRef<HTMLDivElement>(null);
  const live = useMemo(
    () => ({
      upcoming: upcoming.data,
      done: done.data,
      stamp: upcoming.dataUpdatedAt + done.dataUpdatedAt,
    }),
    [upcoming.data, done.data, upcoming.dataUpdatedAt, done.dataUpdatedAt],
  );
  const hold = useTickHold(live, root);

  const [memory] = useState(() => new ListMemory());
  const headings = {
    upcoming: useRef<HTMLHeadingElement>(null),
    done: useRef<HTMLHeadingElement>(null),
  };
  useEffect(() => {
    if (wide && mode === 'done') focusHeading(headings.done.current);
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll: remembered per column (the window on a phone), put back once the open groups have rows.
  const loaded = useRef(0);
  const restored = useRef(false);
  /** True once the saved place has been put back: only then are scroll events the reader's own. */
  const applied = useRef(false);
  const scrollers = useCallback((): { key: string; el: HTMLElement | null }[] => {
    const col = (m: ListMode) =>
      root.current?.querySelector<HTMLElement>(`[data-area="${m}"]`) ?? null;
    return wide
      ? [
          { key: 'upcoming', el: col('upcoming') },
          { key: 'done', el: col('done') },
        ]
      : [{ key: 'window', el: null }];
  }, [wide]);
  useEffect(() => {
    let frame = 0;
    const remember = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Until Back has put the position back, the scroll events are the router's and the browser's
        // (clamped to a page with no height yet), not the reader's.
        if (!applied.current) return;
        for (const { key, el } of scrollers()) {
          memory.setScroll(key, el ? el.scrollTop : window.scrollY);
        }
        memory.save();
      });
    };
    window.addEventListener('scroll', remember);
    const el = root.current;
    el?.addEventListener('scroll', remember, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', remember);
      el?.removeEventListener('scroll', remember, true);
    };
  }, [scrollers, memory]);
  const mounted = useRef(0);
  const onMounted = useCallback((on: boolean) => {
    mounted.current += on ? 1 : -1;
  }, []);
  const onLoaded = useCallback(() => {
    loaded.current += 1;
    if (restored.current) return;
    // Every open group has mounted before the first one has its rows, so this waits for all of them.
    if (loaded.current < Math.max(mounted.current, 1)) return;
    restored.current = true;
    requestAnimationFrame(() => {
      for (const { key, el } of scrollers()) {
        const y = memory.scroll[key];
        if (y === undefined) continue;
        if (el) el.scrollTop = y;
        else window.scrollTo(0, y);
      }
      applied.current = true;
    });
  }, [scrollers, memory]);

  const onCheck = useCallback(
    (row: UpcomingRow, pet: string) => {
      if (hold.ticks.has(row.item.key)) void hold.untick(row.item.key);
      else void hold.tick(row.item, false, pet);
    },
    [hold],
  );
  const onUndo = useCallback(
    async (row: DoneRow) => {
      try {
        await careList.undo(row.entry as { recordType: string; key: string });
        await queryClient.invalidateQueries({ queryKey: ['today'] });
        show(t('list.undone', { task: activityTitle(row), pet: row.entry.petName }));
      } catch {
        show(t('form.undoActionFailed'));
      }
    },
    [careList, queryClient, show],
  );

  const shared: Shared = {
    householdId,
    petId,
    tz,
    userId,
    version: hold.shown,
    memory,
    onLoaded,
    onMounted,
    who,
    held: hold.ticks,
    onCheck,
    onUndo: (row) => void onUndo(row),
    allPets: petId === null,
    pets: petMap,
  };

  const renderColumn = (m: ListMode) => {
    const q = m === 'upcoming' ? upcoming : done;
    const frozen = m === 'upcoming' ? hold.shown.upcoming : hold.shown.done;
    const groups = hold.holding ? frozen : q.data;
    let view: ReactNode = null;
    if (q.isError && !groups) view = <LoadError onRetry={() => void q.refetch()} />;
    else if (!groups) view = <EmptyState busy>{t('ui.loading')}</EmptyState>;
    else if (groups.length === 0) {
      view = (
        <div className="card pad">
          <EmptyState>{t(m === 'upcoming' ? 'list.upcomingEmpty' : 'list.doneEmpty')}</EmptyState>
        </div>
      );
    }
    return (
      <ListColumn
        key={m}
        mode={m}
        groups={groups ?? []}
        view={view}
        s={shared}
        heading={headings[m]}
        scrolls={wide}
      />
    );
  };

  const name = petId ? String(petMap.get(petId)?.data.name ?? '') : t('list.allPets');
  return (
    <div className="stack lp" ref={root}>
      <div className="lp-head">
        {wide ? null : (
          <Link
            to="/"
            className="back"
            onClick={(event) => {
              if (window.history.length > 1) {
                event.preventDefault();
                window.history.back();
              }
            }}
          >
            <Icon name="back" /> {t('log.back')}
          </Link>
        )}
        <div className="greet">
          <span className="label">{t('list.label')}</span>
          <h1>{name}</h1>
        </div>
        <div className="lp-chips" role="group" aria-label={t('nav.pets')}>
          <Chip pressed={petId === null} onClick={() => go({ pet: null })}>
            {t('list.allPets')}
          </Chip>
          {active.map((p) => (
            <Chip key={p.id} pressed={petId === p.id} onClick={() => go({ pet: p.id })}>
              {String(p.data.name)}
            </Chip>
          ))}
        </div>
        {wide ? null : (
          <SegmentedControl
            label={t('list.show')}
            options={[
              { value: 'upcoming', label: t('list.upcoming') },
              { value: 'done', label: t('list.done') },
            ]}
            value={mode}
            onChange={(value) => go({ mode: value === 'done' ? 'done' : 'upcoming' })}
          />
        )}
      </div>
      <div className="two" data-layout="lists">
        {wide ? (
          <>
            {renderColumn('upcoming')}
            {renderColumn('done')}
          </>
        ) : (
          renderColumn(mode)
        )}
      </div>
    </div>
  );
}

const activityTitle = (row: DoneRow): string =>
  row.entry.kind === 'done' ? row.entry.title : activityText(row.entry);
