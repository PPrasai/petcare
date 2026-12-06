import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { TodayItem } from '../../application/today';
import { t, tn } from '../../i18n/t';
import { Icon } from '../../ui';
import { TaskRow } from '../pets/TaskRow';
import type { TaskAction } from '../pets/TaskRow';
import type { ItemStatus } from '../../application/ranking';
import type { HeldTick } from './use-tick-hold';

/** The list page's address: which list, and optionally one pet's. */
export const listSearch = (mode: 'upcoming' | 'done', petId?: string | null) =>
  petId ? { mode, pet: petId } : { mode };

/** "+4 more · See all": one link, the whole line is the target (INC-petcare-001 §2.3). */
export function MoreLink({
  count,
  mode = 'upcoming',
  petId,
}: {
  count: number;
  mode?: 'upcoming' | 'done';
  petId?: string | null;
}) {
  if (count <= 0) return null;
  return (
    <Link to="/list" search={listSearch(mode, petId)} className="morelink">
      <span>{t('home.more', { count })}</span> · {t('home.seeAll')}
    </Link>
  );
}

/** "3 done today · See all": the day's done and skipped tasks folded into one line. */
export function DoneLine({ count, petId }: { count: number; petId?: string | null }) {
  if (count <= 0) return null;
  return (
    <Link to="/list" search={listSearch('done', petId)} className="doneline">
      <Icon name="check" />
      <span>
        <span className="n">{tn('list.doneToday', count)}</span> · {t('home.seeAll')}
      </span>
    </Link>
  );
}

/**
 * A row of a held card: marked, so focus can move on when it leaves. A ticked row loses its menu, so it
 * keeps the height it had while open: nothing below it moves (INC-petcare-001 Q-E).
 */
export function HoldRow({
  id,
  held = false,
  children,
}: {
  id: string;
  held?: boolean;
  children: ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [openHeight, setOpenHeight] = useState(0);
  // While open, keep the row's height (the observer reports it once on start, too).
  useEffect(() => {
    const node = el.current;
    if (held || !node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOpenHeight(node.getBoundingClientRect().height));
    observer.observe(node);
    return () => observer.disconnect();
  }, [held]);
  return (
    <div
      ref={el}
      className="holdrow"
      data-hold-key={id}
      {...(held && openHeight > 0
        ? { 'data-held': '', style: { '--hold-h': `${openHeight}px` } as CSSProperties }
        : {})}
    >
      {children}
    </div>
  );
}

/**
 * One task of a card that holds its order: a ticked row shows struck in place, a snoozed one shows
 * its snooze (the live state), the rest are as they were with their menu.
 */
export function HoldableTask({
  item,
  status,
  held,
  snoozed,
  now,
  tz,
  onAction,
}: {
  item: TodayItem;
  status?: ItemStatus;
  held: HeldTick | undefined;
  /** The same task as the live view now has it, when it was snoozed during the hold. */
  snoozed?: TodayItem | undefined;
  now: Date;
  tz: string;
  onAction?: (action: TaskAction) => void;
}) {
  const shown: TodayItem = held
    ? { ...item, doneBy: 'me', skipped: held.skipped }
    : (snoozed ?? item);
  return (
    <HoldRow id={item.key} held={held !== undefined}>
      <TaskRow
        item={shown}
        {...(status && !held && !snoozed ? { status } : {})}
        now={now}
        tz={tz}
        {...(onAction ? { onAction } : {})}
      />
    </HoldRow>
  );
}
