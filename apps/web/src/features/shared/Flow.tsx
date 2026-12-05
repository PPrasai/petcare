import { Fragment, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { beginTierChange, freezable, onTierRelease } from './tier-freeze';
import { WIDE_QUERY } from './use-wide-screen';

/** The widths of the content column where the panel grid changes its number of columns. */
const MID_FROM = 600;
const WIDE_FROM = 960;

type Tier = 'flat' | 'mid' | 'wide';

/** The width of the content column (`main#content`, present at every width), 0 when unknown. */
function contentWidth(): number {
  const main = document.getElementById('content');
  if (!(main instanceof HTMLElement)) return 0;
  const style = getComputedStyle(main);
  return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

/** Frozen while a dialog is open (`tier-freeze.ts`). */
const tierNow = freezable((): Tier => {
  if (typeof window.matchMedia !== 'function' || !window.matchMedia(WIDE_QUERY).matches) {
    return 'flat';
  }
  const w = contentWidth();
  return w >= WIDE_FROM ? 'wide' : w >= MID_FROM ? 'mid' : 'flat';
});

function subscribe(notify: () => void) {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  // The focus rule starts only when the tier really changes, not on every resize or on the first
  // observer callback after mount.
  let last = tierNow();
  const changed = () => {
    const next = tierNow();
    if (next !== last) {
      last = next;
      beginTierChange();
    }
    notify();
  };
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', changed);
  // The content column is present at every width, so it is observed whether or not `data-sidebar`
  // is set; a sidebar collapse or expand changes its width, and the attribute itself is watched.
  const main = document.getElementById('content');
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed);
  if (main && observer) observer.observe(main);
  const app = document.querySelector('.app');
  const attribute =
    app && typeof MutationObserver !== 'undefined' ? new MutationObserver(changed) : null;
  if (app) attribute?.observe(app, { attributes: true, attributeFilter: ['data-sidebar'] });
  const release = onTierRelease(notify);
  return () => {
    query.removeEventListener('change', changed);
    observer?.disconnect();
    attribute?.disconnect();
    release();
  };
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

/**
 * A panel that shrinks and scrolls inside its column must be reachable from the keyboard. One that
 * holds a link or a button already is; a text-only one (the week ahead, say) gets a focus stop while it
 * overflows, named by its heading, and loses it again when it fits.
 */
function markScrollable(root: HTMLElement) {
  for (const panel of root.querySelectorAll<HTMLElement>(':scope > .col > [data-area]')) {
    const overflows = panel.scrollHeight > panel.clientHeight + 1;
    const needsStop = overflows && panel.querySelector(FOCUSABLE) === null;
    if (needsStop) {
      panel.tabIndex = 0;
      panel.setAttribute('role', 'region');
      const heading = panel.querySelector('h1, h2, h3')?.textContent;
      if (heading) panel.setAttribute('aria-label', heading);
      panel.dataset.scrollStop = '';
    } else if (panel.dataset.scrollStop !== undefined) {
      panel.removeAttribute('tabindex');
      panel.removeAttribute('role');
      panel.removeAttribute('aria-label');
      delete panel.dataset.scrollStop;
    }
  }
}

/** A column of the plan: its share of the width, then the panels in it from top to bottom. */
export type FlowColumn = [number, ...string[]];

export interface FlowPlan {
  /** From 960 px of content. */
  wide: FlowColumn[];
  /** From 600 to 959 px of content. */
  mid: FlowColumn[];
}

/**
 * A panel grid whose columns stack their panels on their own (SPEC-petcare-004 5.5, amended): a
 * short panel is never held apart from the one under it by a taller neighbour. From 860 px the
 * panels go into the columns of the plan for the width, in reading order (column by column, so
 * the keyboard follows the eye); under 600 px of content, and on a phone, the `children` are
 * rendered as they are, which keeps the phone's structure as it was.
 */
export function Flow({
  layout,
  panels,
  plan,
  children,
}: {
  layout: string | undefined;
  panels: Record<string, ReactNode>;
  plan: FlowPlan;
  children: ReactNode;
}) {
  const tier = useSyncExternalStore(subscribe, tierNow, () => 'flat' as Tier);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    markScrollable(el);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => markScrollable(el));
    observer.observe(el);
    for (const panel of el.querySelectorAll('[data-area]')) observer.observe(panel);
    return () => observer.disconnect();
  });
  if (tier === 'flat' || !layout) {
    return (
      <div className="two" data-layout={layout}>
        {children}
      </div>
    );
  }
  const columns = plan[tier]
    .map(([share, ...keys]) => ({
      share,
      nodes: keys.filter((key) => panels[key] != null),
      keys,
    }))
    .filter((column) => column.nodes.length > 0);
  return (
    <div
      className="two"
      data-layout={layout}
      data-flow=""
      ref={root}
      style={{ gridTemplateColumns: columns.map((c) => `minmax(0, ${c.share}fr)`).join(' ') }}
    >
      {columns.map((column) => (
        <div className="col" key={column.keys.join('+')}>
          {column.nodes.map((key) => (
            <Fragment key={key}>{panels[key]}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
