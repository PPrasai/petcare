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
/** An entry this soon after a send's refresh is the finder's own message. */
const OWN_MS = 2000;

/** The newest entry's time: the board is oldest first, and its count stays at 50 at the cap. */
const newestAt = (board: BoardEntry[]) =>
  board.reduce((best, entry) => Math.max(best, Date.parse(entry.at) || 0), 0);

/**
 * The public message board of an emergency link (S-04, SPEC-petcare-003 5.6.6): the owner's
 * household notes and finders' messages, oldest first. Plain text only: no HTML, no links.
 */
export function PublicBoard({
  board,
  name,
  scrollTick,
  wide,
}: {
  board: BoardEntry[];
  name: string | undefined;
  /** Bumped after a finder's message is sent and the card is fetched again. */
  scrollTick: number;
  wide: boolean;
}) {
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [announce, setAnnounce] = useState('');
  const newest = newestAt(board);
  const lastNewest = useRef(newest);
  // Whether the panel was at its end before the last change; read when a newer entry arrives.
  const nearEnd = useRef(true);
  // When the last send's refresh came back: a newer entry within OWN_MS of it is the finder's own.
  const sentAt = useRef(-Infinity);
  const showTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const measure = () => {
    const panel = ref.current;
    if (panel)
      nearEnd.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight <= NEAR_END;
  };
  // From 860 px the panel scrolls: after a send, bring the newest message (the last) into view.
  useEffect(() => {
    if (scrollTick === 0) return;
    // The refresh after the finder's own send brings their own message: the Sent line says it, so
    // the "new message" text, still waiting its 100 ms, is dropped.
    sentAt.current = Date.now();
    clearTimeout(showTimer.current);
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
    lastNewest.current = newest;
    // The Sent line already says the finder's own message is there: no "new message" for it.
    const own = Date.now() - sentAt.current < OWN_MS;
    const panel = ref.current;
    if (wide && panel && nearEnd.current) {
      panel.scrollTop = panel.scrollHeight;
      measure();
    }
    // The text goes in a moment after the render, so a live region that has just appeared (the
    // first message of an empty board) already exists when its text changes and is read out.
    if (own) return;
    const show = (showTimer.current = setTimeout(
      () => setAnnounce(t('public.boardNew')),
      ANNOUNCE_DELAY_MS,
    ));
    const clear = setTimeout(() => setAnnounce(''), ANNOUNCE_DELAY_MS + ANNOUNCE_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(clear);
    };
  }, [newest, wide]);
  // After every render (and after the effects above have read the old value): where the panel is.
  useEffect(measure);
  if (board.length === 0) return null;
  return (
    // From 860 px the panel scrolls and holds nothing focusable, so it is a named, focusable
    // region: keyboard users can reach and scroll it (axe scrollable-region-focusable).
    <div
      className="card pad"
      data-area="board"
      ref={ref}
      onScroll={wide ? measure : undefined}
      {...(wide ? { role: 'region', 'aria-labelledby': titleId, tabIndex: 0 } : {})}
    >
      <p className="vh" role="status">
        {announce}
      </p>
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
  );
}
