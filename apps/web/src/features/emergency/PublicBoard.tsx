import { useEffect, useId, useRef, useState } from 'react';
import type { BoardEntry } from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { useNow } from '../shared/use-now';
import { relativeTime } from '../shared/when';

/** Three or more line breaks in a row read as two (SPEC-petcare-003 5.6.6). */
const tidy = (message: string) => message.replace(/(?:\r?\n){3,}/g, '\n\n');

/** The panel counts as "at the end" within this many px (SPEC-petcare-003 5.7.3). */
const NEAR_END = 24;
/** How long the "new message" announcement stays in the live region. */
const ANNOUNCE_MS = 5000;
const ANNOUNCE_DELAY_MS = 100;

/** The newest entry's time: the board is oldest first, and its count stays at 50 at the cap. */
const newestAt = (board: BoardEntry[]) =>
  board.reduce((best, entry) => Math.max(best, Date.parse(entry.at) || 0), 0);

const sameText = (a: string, b: string) =>
  a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/**
 * The public message board of an emergency link (S-04, SPEC-petcare-003 5.6.6): the owner's
 * household notes and finders' messages, oldest first. Plain text only: no HTML, no links.
 */
export function PublicBoard({
  board,
  name,
  scrollTick,
  wide,
  sentRef,
}: {
  board: BoardEntry[];
  name: string | undefined;
  /** Bumped after a finder's message is sent and the board is fetched again. */
  scrollTick: number;
  wide: boolean;
  /**
   * The text the finder just sent (null when nothing, or a send without a message). A refresh whose
   * every new entry is a finder entry with exactly this text is the finder's own message: the Sent
   * line says it is there, so it is not announced (DIS-petcare-018). Cleared once it is used.
   */
  sentRef?: { current: string | null };
}) {
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [announce, setAnnounce] = useState('');
  const newest = newestAt(board);
  const lastNewest = useRef(newest);
  // Whether the panel was at its end before the last change; read when a newer entry arrives.
  const nearEnd = useRef(true);
  // The announcement timers outlive the effect that sets them, so a later render cannot leave the
  // text stuck in the region; each new announcement resets the region first, so a repeat is read.
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );
  const measure = () => {
    const panel = ref.current;
    if (panel)
      nearEnd.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight <= NEAR_END;
  };
  // From 860 px the panel scrolls: after a send, bring the newest message (the last) into view.
  useEffect(() => {
    if (scrollTick === 0) return;
    const panel = ref.current;
    if (wide && panel) {
      panel.scrollTop = panel.scrollHeight;
      measure();
    }
  }, [scrollTick, wide]);
  // A refresh that brings a newer entry is announced, and on the desktop tier the panel follows
  // it only when the finder was already reading the end (SPEC-petcare-003 5.7.3).
  useEffect(() => {
    if (newest <= lastNewest.current) return;
    const fresh = board.filter((entry) => Date.parse(entry.at) > lastNewest.current);
    lastNewest.current = newest;
    const sent = sentRef?.current ?? null;
    if (sentRef) sentRef.current = null;
    // The Sent line already says the finder's own message is there: no "new message" for it. Any
    // other new entry (a household note in the same refresh) still is announced.
    const own =
      sent !== null &&
      fresh.length > 0 &&
      fresh.every((entry) => entry.kind === 'finder' && sameText(entry.message, sent));
    const panel = ref.current;
    if (wide && panel && nearEnd.current) {
      panel.scrollTop = panel.scrollHeight;
      measure();
    }
    if (own) return;
    // The text goes in a moment after the render, so a live region that has just been filled is
    // read out; the region is emptied first so the same text twice is read twice.
    timers.current.forEach(clearTimeout);
    timers.current = [
      setTimeout(() => setAnnounce(''), 0),
      setTimeout(() => setAnnounce(t('public.boardNew')), ANNOUNCE_DELAY_MS),
      setTimeout(() => setAnnounce(''), ANNOUNCE_DELAY_MS + ANNOUNCE_MS),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `board` only supplies the new entries
  }, [newest, wide]);
  // After every render (and after the effects above have read the old value): where the panel is.
  useEffect(measure);
  // The live region is always rendered, also while the board is empty, outside the card: a region
  // that exists before its text changes is read out (the first message of an empty board).
  return (
    <>
      <p className="vh" role="status">
        {announce}
      </p>
      {board.length === 0 ? null : (
        // From 860 px the panel scrolls and holds nothing focusable, so it is a named, focusable
        // region: keyboard users can reach and scroll it (axe scrollable-region-focusable).
        <div
          className="card pad"
          data-area="board"
          ref={ref}
          onScroll={wide ? measure : undefined}
          {...(wide ? { role: 'region', 'aria-labelledby': titleId, tabIndex: 0 } : {})}
        >
          <div className="sech">
            <h2 id={titleId}>{t('public.boardTitle')}</h2>
          </div>
          <ul className="msgs">
            {board.map((entry, i) => (
              <li key={`${i}-${entry.at}`}>
                <b>
                  {entry.kind === 'household'
                    ? name
                      ? t('public.boardHousehold', { name })
                      : t('public.boardHouseholdNoName')
                    : t('public.boardFinder')}
                </b>{' '}
                <span className="muted">{relativeTime(entry.at, now)}</span>
                <p>{tidy(entry.message)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
