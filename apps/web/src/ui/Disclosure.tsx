import { useState } from 'react';
import type { ReactNode } from 'react';
import { t } from '../i18n/t';
import { Icon } from './icons';

/** Where the desktop layout starts (the same breakpoint as the app's `useWideScreen`). */
const WIDE = '(min-width: 860px)';

interface DisclosureProps {
  title: string;
  hint?: string;
  /** Overrides the screen-width rule for the first render (for example a section that stays closed). */
  defaultOpen?: boolean;
  /** The card form (INC-petcare-001 Q-R): a card whose title is the card title; the other props below need it. */
  card?: boolean;
  /** The card form's title is this heading level, inside the summary. */
  level?: 2 | 3;
  /** Shown as "· 23" right after the card form's title, closed and open. */
  count?: number;
  /** The card form's `data-area`: the card is a panel of the page grid (SPEC-petcare-004 5.7.6). */
  area?: string;
  /** Extra class on the card form (for example the overdue tone). */
  tone?: string;
  /** Controlled open state (so Back can restore it); with `onOpenChange`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}

/**
 * A native <details> with a title, a one-line hint and a turning chevron. The content is only
 * rendered while it is open, so closed sections cost nothing and never duplicate a form. It starts
 * open from 860 px (the user may close it); on a phone it starts closed, as the list there is short.
 * With `card` it is the one collapsible-card look: the card frame, the card title (a heading inside
 * the summary), an optional count and the chevron. Opening never changes the title's size or place.
 */
export function Disclosure({
  title,
  hint,
  defaultOpen,
  card,
  level = 3,
  count,
  area,
  tone,
  open: controlled,
  onOpenChange,
  children,
}: DisclosureProps) {
  const [own, setOwn] = useState(
    () =>
      defaultOpen ?? (typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches),
  );
  const open = controlled ?? own;
  const onToggle = (event: { currentTarget: HTMLDetailsElement }) => {
    const next = event.currentTarget.open;
    if (next === open) return;
    if (controlled === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  if (card) {
    const Heading = `h${level}` as const;
    return (
      <details
        className={`disc dcard${tone ? ` ${tone}` : ''}`}
        data-area={area}
        open={open}
        onToggle={onToggle}
      >
        <summary>
          <Heading className="ttl">{title}</Heading>
          {count !== undefined ? (
            <span className="cnt">{t('list.groupCount', { total: count })}</span>
          ) : null}
          <Icon name="next" />
        </summary>
        <div className="in">{open ? children : null}</div>
      </details>
    );
  }
  return (
    <details className="disc" open={open} onToggle={onToggle}>
      <summary>
        {title}
        <span>{hint}</span>
        <Icon name="next" />
      </summary>
      <div className="in">{open ? children : null}</div>
    </details>
  );
}
