import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { FormEvent } from 'react';
import { EmergencyError } from '../../application/ports/emergency-api';
import type {
  EmergencyActivity as Activity,
  EmergencySummary,
} from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { activeHousehold, useSessionStore } from '../../state/session';
import { Banner, Button, Card, Disclosure, EmptyState, Line, SectionHeader } from '../../ui';
import { useServices } from '../shared/services-context';
import { useNow } from '../shared/use-now';
import { useToastStore } from '../shared/toast';
import { relativeTime } from '../shared/when';

/** On a phone the list shows this many, then "Show all" for the rest (SPEC-petcare-003 5.6.4). */
const FIRST = 10;

const NOTE_MAX = 500;
/** The counter shows from this many characters, as on the finder form. */
const COUNTER_FROM = 400;

type Entry =
  | { kind: 'note'; at: string; key: string; note: NonNullable<Activity['notes']>[number] }
  | { kind: 'scan'; at: string; key: string; scan: Activity['scans'][number] }
  | { kind: 'reply'; at: string; key: string; reply: Activity['replies'][number] };

const PHONE = /^\+?[\d\s().-]{5,}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Contact({ value }: { value: string }) {
  if (EMAIL.test(value))
    return (
      <a href={`mailto:${value}`} data-copyable>
        {value}
      </a>
    );
  if (PHONE.test(value))
    return (
      <a href={`tel:${value.replace(/[^+\d]/g, '')}`} data-copyable>
        {value}
      </a>
    );
  return <span data-copyable>{value}</span>;
}

/** The finder's location on OpenStreetMap; nothing loads until it is tapped. */
const mapUrl = ({ lat, lng }: { lat: number; lng: number }) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

interface Actions {
  /** Owners and caretakers in an account session (SPEC-petcare-003 5.6.7). */
  canAct: boolean;
  /** Ids of the notes and replies whose request is running. */
  busy: ReadonlySet<string>;
  deleteNote: (id: string) => void;
  toggleReply: (id: string, hidden: boolean) => void;
  /** Focuses the composer and scrolls it into view; fills nothing (SPEC-petcare-003 5.7.5). */
  reply: () => void;
}

/** The "New" label after a title (SPEC-petcare-003 5.9.2). */
function NewPill() {
  return (
    <>
      {' '}
      <span className="pill new">{t('emergency.newPill')}</span>
    </>
  );
}

function EntryLine({
  entry,
  now,
  actions,
  fresh,
}: {
  entry: Entry;
  now: Date;
  actions: Actions;
  /** A scan or reply after the news snapshot's time; notes never are. */
  fresh: (entry: Entry) => boolean;
}) {
  const when = <span className="muted">{relativeTime(entry.at, now)}</span>;
  if (entry.kind === 'scan') {
    return (
      <Line
        title={
          <>
            {t('emergency.scanTitle', {
              device: t(`emergency.device.${entry.scan.device}`),
            })}
            {fresh(entry) ? <NewPill /> : null}
          </>
        }
        aside={when}
      />
    );
  }
  if (entry.kind === 'note') {
    const { id, message } = entry.note;
    return (
      <Line
        title={t('emergency.noteTitle')}
        sub={
          <span className="reply">
            <span className="msg" data-copyable>
              {message}
            </span>
          </span>
        }
        aside={when}
        actions={
          actions.canAct ? (
            <button
              type="button"
              className="linkbtn"
              aria-label={t('emergency.noteDeleteLabel', { time: relativeTime(entry.at, now) })}
              disabled={actions.busy.has(id)}
              onClick={() => actions.deleteNote(id)}
            >
              {t('form.delete')}
            </button>
          ) : undefined
        }
      />
    );
  }
  const { id, message, contact, location, hidden } = entry.reply;
  // A reply without a message is not on the board whatever `hidden` says: no pill, no button.
  const onBoard = Boolean(message);
  return (
    <Line
      title={
        <>
          {t('emergency.replyTitle')}
          {fresh(entry) ? <NewPill /> : null}
          {onBoard && hidden ? (
            <>
              {' '}
              <span className="pill">{t('emergency.hiddenPill')}</span>
            </>
          ) : null}
        </>
      }
      sub={
        <span className="reply">
          {message ? (
            <span className="msg" data-copyable>
              {message}
            </span>
          ) : null}
          {contact ? <Contact value={contact} /> : null}
          {location ? (
            <a href={mapUrl(location)} target="_blank" rel="noopener noreferrer">
              {t('emergency.openMap')}
            </a>
          ) : null}
        </span>
      }
      aside={when}
      actions={
        actions.canAct ? (
          <>
            <button
              type="button"
              className="linkbtn"
              aria-label={t('emergency.replyLabel')}
              onClick={actions.reply}
            >
              {t('emergency.reply')}
            </button>
            {onBoard ? (
              <button
                type="button"
                className="linkbtn"
                disabled={actions.busy.has(id)}
                onClick={() => actions.toggleReply(id, hidden === true)}
              >
                {hidden ? t('emergency.show') : t('emergency.hide')}
              </button>
            ) : null}
          </>
        ) : undefined
      }
    />
  );
}

export interface ComposerDraft {
  text: string;
  error: string | null;
}

export interface ComposerDrafts {
  get: (cardId: string) => ComposerDraft;
  set: (cardId: string, patch: Partial<ComposerDraft>) => void;
}

const EMPTY_DRAFT: ComposerDraft = { text: '', error: null };

/**
 * The composer's text and error, per card, held above `Flow` by `EmergencyPanel`: a tier change
 * that remounts the panel keeps what was typed (SPEC-petcare-003 5.9.1).
 */
export function useComposerDrafts(): ComposerDrafts {
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  return {
    get: (cardId) => drafts[cardId] ?? EMPTY_DRAFT,
    set: (cardId, patch) =>
      setDrafts((all) => ({ ...all, [cardId]: { ...(all[cardId] ?? EMPTY_DRAFT), ...patch } })),
  };
}

/** The composer: a household note for the public board (SPEC-petcare-003 5.6.7). */
function NoteComposer({
  cardId,
  inputRef,
  drafts,
}: {
  cardId: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  drafts: ComposerDrafts;
}) {
  const { emergency } = useServices();
  const queries = useQueryClient();
  const showToast = useToastStore((s) => s.show);
  const id = useId();
  const { text, error } = drafts.get(cardId);
  const setText = (value: string) => drafts.set(cardId, { text: value });
  const setError = (value: string | null) => drafts.set(cardId, { error: value });
  const [posting, setPosting] = useState(false);
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const countId = `${id}-count`;

  async function post(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message) {
      setError(t('emergency.noteEmpty'));
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setPosting(true);
    try {
      await emergency.createNote(cardId, message);
      setText('');
      void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
      showToast(t('emergency.notePosted'));
    } catch (failure) {
      const kind = failure instanceof EmergencyError ? failure.kind : 'other';
      if (kind === 'notFound') {
        // The link was revoked meanwhile: the card goes with it.
        void queries.invalidateQueries({ queryKey: ['emergency-link', cardId] });
        void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
      } else {
        setError(t(kind === 'boardFull' ? 'emergency.boardFull' : 'emergency.noteError'));
        // The error is about the text: focus goes back to it (the Post button is disabled while posting).
        inputRef.current?.focus();
      }
    } finally {
      setPosting(false);
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void post(e)} noValidate>
      <div className="fld">
        <label className="label" htmlFor={`${id}-note`}>
          {t('emergency.noteLabel')}
        </label>
        <textarea
          id={`${id}-note`}
          ref={inputRef}
          data-focus="composer"
          rows={3}
          maxLength={NOTE_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={[
            hintId,
            error ? errorId : '',
            text.length >= COUNTER_FROM ? countId : '',
          ]
            .filter(Boolean)
            .join(' ')}
        />
        <span id={hintId} className="muted">
          {t('emergency.noteHint')}
        </span>
        {text.length >= COUNTER_FROM ? (
          <span id={countId} className="muted count">
            {text.length}/{NOTE_MAX}
          </span>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} className="err" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={posting} aria-busy={posting || undefined}>
        {t('emergency.notePost')}
      </Button>
    </form>
  );
}

/**
 * "Scans and messages" of the active link (S-33, SPEC-petcare-003 5.6.4), for every member who
 * can read the card. Refetched on focus and every minute while the screen is open.
 */
export function EmergencyActivity({
  cardId,
  wide,
  drafts,
  newSince,
}: {
  cardId: string;
  wide: boolean;
  drafts: ComposerDrafts;
  /**
   * The news snapshot of S-33 (SPEC-petcare-003 5.9.2): a time marks the scans and replies after it
   * "New"; `null` means nothing is new; `undefined` means it is not taken yet, so marking seen waits.
   */
  newSince: string | null | undefined;
}) {
  const { emergency } = useServices();
  const now = useNow();
  const queries = useQueryClient();
  const showToast = useToastStore((s) => s.show);
  // Not `useCan`: it is false for caretakers on emergencyCard (SPEC-petcare-003 5.6.7).
  const role = useSessionStore((s) => activeHousehold(s)?.role);
  const demo = useSessionStore((s) => s.demo);
  const canAct = !demo && (role === 'owner' || role === 'caretaker');
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const activity = useQuery({
    queryKey: ['emergency-activity', cardId],
    queryFn: () => emergency.listActivity(cardId),
    // The app's staleTime is Infinity: without this, opening S-33 would show (and mark seen) the
    // list as it was when it was last open, not what a finder did since.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  });
  const composer = useRef<HTMLTextAreaElement>(null);
  // The newest scan or reply time already sent as seen, per card (switching pets without a
  // remount still marks the new card), and the sends in flight.
  const seenSent = useRef(new Map<string, number>());
  const seenBusy = useRef(new Set<string>());
  // The newest scan or reply, as the server wrote it (notes do not count): sent back unchanged,
  // so a sub-millisecond part cannot leave the newest entry "after" the stored time.
  const newest = [...(activity.data?.scans ?? []), ...(activity.data?.replies ?? [])]
    .map((entry) => ({ at: entry.at, time: Date.parse(entry.at) }))
    .filter((entry) => !Number.isNaN(entry.time))
    .reduce<{ at: string; time: number } | null>(
      (best, entry) => (best === null || entry.time > best.time ? entry : best),
      null,
    );
  const upTo = newest?.time ?? null;
  const upToAt = newest?.at ?? null;
  // Marks seen while the page is visible (SPEC-petcare-003 5.7.2): on new data, and when a tab
  // left in the background is looked at. Errors are silent; the next refetch tries again.
  const snapshotTaken = newSince !== undefined;
  useEffect(() => {
    if (demo || !snapshotTaken) return;
    const mark = () => {
      if (document.visibilityState !== 'visible' || upTo === null || upToAt === null) return;
      const key = `${cardId}|${upTo}`;
      if ((seenSent.current.get(cardId) ?? -Infinity) >= upTo || seenBusy.current.has(key)) return;
      // The summary already says it was seen up to here (a reopened S-33 shows its cached list
      // first): no PUT, and no summary read, for a time that is stored.
      const stored = queries
        .getQueriesData<EmergencySummary>({ queryKey: ['emergency-summary'] })
        .flatMap(([, data]) => data?.cards ?? [])
        .find((card) => card.cardId === cardId)?.seenAt;
      if (stored && Date.parse(stored) >= upTo) {
        seenSent.current.set(cardId, upTo);
        return;
      }
      seenBusy.current.add(key);
      emergency
        .markSeen(cardId, upToAt)
        .then(() => {
          seenSent.current.set(cardId, Math.max(seenSent.current.get(cardId) ?? 0, upTo));
          void queries.invalidateQueries({ queryKey: ['emergency-summary'] });
        })
        .catch(() => undefined)
        .finally(() => seenBusy.current.delete(key));
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [cardId, upTo, upToAt, activity.dataUpdatedAt, demo, snapshotTaken, emergency, queries]);
  const reply = () => {
    const box = composer.current;
    if (!box) return;
    box.focus({ preventScroll: true });
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    box.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  };
  const refresh = () =>
    void queries.invalidateQueries({ queryKey: ['emergency-activity', cardId] });
  /** Runs one button's request: disabled while it runs, then `done` or an error toast. */
  const work = async (id: string, request: () => Promise<void>, done: string, gone = false) => {
    setBusy((set) => new Set(set).add(id));
    try {
      await request();
      refresh();
      showToast(done);
    } catch (failure) {
      // A note that is already gone (404) only needs the list read again.
      if (gone && failure instanceof EmergencyError && failure.kind === 'notFound') refresh();
      else showToast(t('emergency.noteError'));
    } finally {
      setBusy((set) => {
        const next = new Set(set);
        next.delete(id);
        return next;
      });
    }
  };
  const actions: Actions = {
    canAct,
    busy,
    reply,
    deleteNote: (id) =>
      void work(id, () => emergency.deleteNote(cardId, id), t('emergency.noteDeleted'), true),
    toggleReply: (id, hidden) =>
      void work(
        id,
        () => (hidden ? emergency.showReply(cardId, id) : emergency.hideReply(cardId, id)),
        t(hidden ? 'emergency.shownToast' : 'emergency.hiddenToast'),
      ),
  };
  const entries: Entry[] = activity.data
    ? [
        ...(activity.data.notes ?? []).map((note) => ({
          kind: 'note' as const,
          at: note.at,
          key: note.id,
          note,
        })),
        ...activity.data.scans.map((scan, i) => ({
          kind: 'scan' as const,
          at: scan.at,
          key: `s${i}-${scan.at}`,
          scan,
        })),
        ...activity.data.replies.map((reply) => ({
          kind: 'reply' as const,
          at: reply.at,
          key: reply.id,
          reply,
        })),
      ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    : [];
  const since = newSince ? Date.parse(newSince) : Number.NaN;
  const fresh = (entry: Entry) =>
    entry.kind !== 'note' && !Number.isNaN(since) && Date.parse(entry.at) > since;
  const count = activity.data?.scanCount ?? 0;
  // From 860 px the panel scrolls, so everything is listed; on a phone, 10 and then "Show all".
  const shown = wide ? entries : entries.slice(0, FIRST);
  const rest = wide ? [] : entries.slice(FIRST);
  return (
    <Card data-area="activity">
      <SectionHeader title={t('emergency.activityTitle')} />
      {canAct ? <NoteComposer cardId={cardId} inputRef={composer} drafts={drafts} /> : null}
      {activity.isPending ? (
        <EmptyState busy>{t('ui.loading')}</EmptyState>
      ) : activity.isError ? (
        <Banner tone="warn">{t('ui.loadFailed')}</Banner>
      ) : entries.length === 0 ? (
        <EmptyState>{t('emergency.noActivity')}</EmptyState>
      ) : (
        <>
          <p className="muted">
            {count === 1
              ? t('emergency.scanCountOne')
              : t('emergency.scanCount', { count: String(count) })}
          </p>
          <ul data-testid="emergency-activity">
            {shown.map((entry) => (
              <EntryLine key={entry.key} entry={entry} now={now} actions={actions} fresh={fresh} />
            ))}
          </ul>
          {rest.length > 0 ? (
            <Disclosure title={t('emergency.showAll')}>
              <ul>
                {rest.map((entry) => (
                  <EntryLine
                    key={entry.key}
                    entry={entry}
                    now={now}
                    actions={actions}
                    fresh={fresh}
                  />
                ))}
              </ul>
            </Disclosure>
          ) : null}
        </>
      )}
    </Card>
  );
}
