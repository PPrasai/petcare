import { useEffect, useId, useRef } from 'react';
import type { BoardEntry } from '../../application/ports/emergency-api';
import { t } from '../../i18n/t';
import { useNow } from '../shared/use-now';
import { relativeTime } from '../shared/when';

/** Three or more line breaks in a row read as two (SPEC-petcare-003 5.6.6). */
const tidy = (message: string) => message.replace(/(?:\r?\n){3,}/g, '\n\n');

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
  // From 860 px the panel scrolls: after a send, bring the newest message (the last) into view.
  useEffect(() => {
    const panel = ref.current;
    if (wide && scrollTick > 0 && panel) panel.scrollTop = panel.scrollHeight;
  }, [scrollTick, wide]);
  if (board.length === 0) return null;
  return (
    // From 860 px the panel scrolls and holds nothing focusable, so it is a named, focusable
    // region: keyboard users can reach and scroll it (axe scrollable-region-focusable).
    <div
      className="card pad"
      data-area="board"
      ref={ref}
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
  );
}
