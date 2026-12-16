import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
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
function markScrollable(root: HTMLElement, selector = ':scope > .col > [data-area]') {
  for (const panel of root.querySelectorAll<HTMLElement>(selector)) {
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

/** A flat group: a panel key, or the keys of a `div.stack` (SPEC-petcare-003 5.12.1). */
export type FlowGroup = string | string[];

interface FlowProps {
  layout: string | undefined;
  panels: Record<string, ReactNode>;
  plan: FlowPlan;
  /**
   * The phone's order, in groups. With it each panel is rendered once, through a portal into its own
   * host, and `Flow` moves the hosts between the containers it builds for the tier, so a tier change
   * moves panels and remounts none. Without it the `children` are rendered as they are.
   */
  flat?: FlowGroup[];
  children?: ReactNode;
}

function useTier(): Tier {
  return useSyncExternalStore(subscribe, tierNow, () => 'flat' as Tier);
}

/**
 * A panel grid whose columns stack their panels on their own (SPEC-petcare-004 5.5, amended): a
 * short panel is never held apart from the one under it by a taller neighbour. From 860 px the
 * panels go into the columns of the plan for the width, in reading order (column by column, so
 * the keyboard follows the eye); under 600 px of content, and on a phone, the `children` are
 * rendered as they are, which keeps the phone's structure as it was.
 */
export function Flow(props: FlowProps) {
  return props.flat ? (
    <FlatFlow layout={props.layout} panels={props.panels} plan={props.plan} flat={props.flat} />
  ) : (
    <ChildrenFlow {...props} />
  );
}

function ChildrenFlow({ layout, panels, plan, children }: FlowProps) {
  const tier = useTier();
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

const HAS_AREA = (host: Element) => host.firstElementChild?.hasAttribute('data-area') === true;

/** Sets `data-last` on the last panel host of each column whose panel has a `data-area`. */
function markLast(root: HTMLElement) {
  const flowing = root.hasAttribute('data-flow');
  for (const host of root.querySelectorAll(':scope .fh[data-last]'))
    host.removeAttribute('data-last');
  if (!flowing) return;
  for (const col of root.querySelectorAll(':scope > .col')) {
    const withArea = Array.from(col.children).filter(HAS_AREA);
    withArea[withArea.length - 1]?.setAttribute('data-last', '');
  }
}

/** `moveBefore` keeps a moved panel's focus and scroll where the browser has it; else `insertBefore`. */
function place(parent: Element, node: Node, before: Node | null) {
  const move = (parent as Element & { moveBefore?: (n: Node, c: Node | null) => void }).moveBefore;
  if (typeof move === 'function' && node.isConnected && parent.isConnected) {
    try {
      move.call(parent, node, before);
      return;
    } catch {
      // A move the browser refuses falls back to the plain insert below.
    }
  }
  parent.insertBefore(node, before);
}

/** Puts `nodes` first among the children of `parent`, in order; strays are left after them. */
function arrange(parent: Element, nodes: Node[]) {
  nodes.forEach((node, i) => {
    const at = parent.childNodes[i] ?? null;
    if (at !== node) place(parent, node, at);
  });
}

interface Container {
  id: string;
  className: 'col' | 'stack';
  keys: string[];
}

function FlatFlow({
  layout,
  panels,
  plan,
  flat,
}: {
  layout: string | undefined;
  panels: Record<string, ReactNode>;
  plan: FlowPlan;
  flat: FlowGroup[];
}) {
  const tier = useTier();
  const root = useRef<HTMLDivElement>(null);
  const [hosts] = useState(() => new Map<string, HTMLDivElement>());
  const [containers] = useState(() => new Map<string, HTMLDivElement>());
  const grid = tier !== 'flat' && Boolean(layout);
  const present = Object.keys(panels).filter((key) => panels[key] != null);
  const columns = grid
    ? plan[tier as 'mid' | 'wide']
        .map(([share, ...keys]) => ({
          share,
          keys,
          nodes: keys.filter((key) => panels[key] != null),
        }))
        .filter((column) => column.nodes.length > 0)
    : [];
  const hostOf = (key: string) => {
    let host = hosts.get(key);
    if (!host) {
      host = document.createElement('div');
      host.className = 'fh';
      hosts.set(key, host);
    }
    return host;
  };

  // The move (SPEC-petcare-003 5.12.1, in that order): record, place, data-last, scroll, focus. It runs
  // on every commit; a commit that finds every host in place only re-marks the last hosts, with no
  // scroll or focus read, so a plain re-render costs no layout.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const top: Array<string | Container> = [];
    if (grid) {
      for (const c of columns) {
        top.push({ id: `col:${c.keys.join('+')}`, className: 'col', keys: c.nodes });
      }
    } else {
      flat.forEach((group, index) => {
        if (typeof group === 'string') {
          if (present.includes(group)) top.push(group);
          return;
        }
        const keys = group.filter((key) => present.includes(key));
        if (keys.length > 0) top.push({ id: `stack:${index}`, className: 'stack', keys });
      });
    }
    const made = new Set<string>();
    const topNodes = top.map((item) => {
      if (typeof item === 'string') return hostOf(item);
      made.add(item.id);
      let node = containers.get(item.id);
      if (!node) {
        node = document.createElement('div');
        node.className = item.className;
        containers.set(item.id, node);
      }
      // Attached before its hosts move in: `moveBefore` needs both ends in the document.
      if (!node.isConnected) el.insertBefore(node, null);
      return node;
    });
    for (const id of containers.keys()) if (!made.has(id)) containers.delete(id);
    for (const key of hosts.keys()) if (!present.includes(key)) hosts.delete(key);

    const wanted = new Map<Element, Node[]>([[el, topNodes]]);
    for (const item of top) {
      if (typeof item === 'string') continue;
      const node = containers.get(item.id) as HTMLDivElement;
      wanted.set(
        node,
        item.keys.map((key) => hostOf(key)),
      );
    }
    // Already in place (a plain re-render): no scroll or focus is read, nothing is moved.
    const inPlace = Array.from(wanted).every(
      ([parent, nodes]) =>
        parent.childNodes.length === nodes.length &&
        nodes.every((node, i) => parent.childNodes[i] === node),
    );
    if (inPlace) {
      markLast(el);
      return;
    }
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && el.contains(active) ? active : null;
    const scrolls: Array<[HTMLElement, number]> = [];
    for (const node of el.querySelectorAll<HTMLElement>('[data-area], [data-scroll]')) {
      if (node.scrollTop > 0) scrolls.push([node, node.scrollTop]);
    }
    for (const [parent, nodes] of wanted) arrange(parent, nodes);
    for (const [parent, nodes] of wanted) {
      while (parent.childNodes.length > nodes.length) parent.lastChild?.remove();
    }

    markLast(el);
    for (const [node, at] of scrolls)
      if (node.isConnected && node.scrollTop !== at) node.scrollTop = at;
    if (focused?.isConnected && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
  });

  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const SELECTOR = ':scope > .col > .fh > [data-area]';
    markScrollable(el, SELECTOR);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      markLast(el);
      markScrollable(el, SELECTOR);
    });
    observer.observe(el);
    for (const panel of el.querySelectorAll('[data-area]')) observer.observe(panel);
    return () => observer.disconnect();
  });

  return (
    <div
      className="two"
      data-layout={layout}
      ref={root}
      {...(grid
        ? {
            'data-flow': '',
            style: { gridTemplateColumns: columns.map((c) => `minmax(0, ${c.share}fr)`).join(' ') },
          }
        : {})}
    >
      {present.map((key) => createPortal(panels[key], hostOf(key), key))}
    </div>
  );
}
