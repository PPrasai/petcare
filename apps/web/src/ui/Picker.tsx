import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { t, tn } from '../i18n/t';
import { Button } from './Button';
import { outside } from './backdrop';
import { Icon } from './icons';

// The searchable picker (SPEC-petcare-004 5.7.4, SPEC-petcare-003 5.10). `ui` imports nothing from
// the layers above it: data comes in by props, copy from i18n/t.

export interface PickerOption {
  value: string;
  label: string;
  detail?: string;
  group?: string;
  keywords?: string;
}
export interface AddAction {
  thing: string;
  onAdd(query: string): void;
  /** With groups: the group whose cap disables this row (a full list disables its own "+ Add new"). */
  group?: string;
}
export interface ExtraAction {
  label(query: string): string;
  run(query: string): void;
  /** Absent = always offered; false hides the row for this query (a "Use “query”" row needs one). */
  when?(query: string): boolean;
}
export interface PickerProps {
  /** The visible field label; first word of the trigger's name (UQ-09). */
  label: string;
  options: PickerOption[];
  groups?: { id: string; label: string }[];
  multiple?: boolean;
  value: string | null | string[];
  onChange(next: string | null | string[]): void;
  /** Single only; absent = no none option. */
  noneLabel?: string;
  addNew?: AddAction[];
  extraActions?: ExtraAction[];
  /** A value that is not an option (a typed medication name). */
  displayValue?: string;
  emptyText: string;
  /** The stored value stays shown and is never wiped. */
  loading?: boolean;
  /** Shown beside the trigger (UQ-17). */
  error?: string;
  /** `data-picker-trigger`, the named focus target (UQ-10). */
  focusKey?: string;
  /** Multi only: per group (or per list without groups); at max, the rest is disabled. */
  max?: number;
}

type Row =
  | { kind: 'none'; key: string }
  | { kind: 'opt'; key: string; opt: PickerOption }
  | { kind: 'act'; key: string; label: string; disabled: boolean; run(query: string): void };

const reducedMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const WIDE = '(min-width: 860px)';
const ANNOUNCE_MS = 400;
const REPEAT_GAP_MS = 60;
const GAP = 4;
const EDGE = 8;
const PANEL_MAX = 320;
const MIN_BELOW = 200;

/**
 * Where the wide-screen panel goes (SPEC-petcare-004 5.7.4): under the trigger, or above it when
 * there is less than 200 px below. It is never taller than the room on its side, so it lies
 * inside the viewport (S2-3).
 */
export function panelSpot(
  triggerTop: number,
  triggerBottom: number,
  viewportHeight: number,
): { side: 'below' | 'above'; maxHeight: number } {
  const below = viewportHeight - triggerBottom - GAP - EDGE;
  const above = triggerTop - GAP - EDGE;
  const side = below >= MIN_BELOW ? 'below' : 'above';
  const room = side === 'below' ? below : above;
  return { side, maxHeight: Math.max(120, Math.min(PANEL_MAX, room)) };
}

/** Lower case, NFKD, diacritics removed (SPEC-004 5.7.4 Search). */
export const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function Picker({
  label,
  options,
  groups,
  multiple = false,
  value,
  onChange,
  noneLabel,
  addNew = [],
  extraActions = [],
  displayValue,
  emptyText,
  loading = false,
  error,
  focusKey,
  max,
}: PickerProps) {
  const uid = useId();
  const labelId = `${uid}-label`;
  const valueId = `${uid}-value`;
  const errorId = `${uid}-error`;
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  // After a close the panel keeps its content while the popover's exit runs (SPEC-petcare-003 5.12.2).
  const [leaving, setLeaving] = useState(false);
  const [query, setQuery] = useState('');
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const chipButtons = useRef(new Map<string, HTMLButtonElement>());
  const limitAnnounced = useRef(false);
  const stopSwallow = useRef<(() => void) | null>(null);
  useEffect(() => () => stopSwallow.current?.(), []);

  const selected = useMemo(
    () => new Set(Array.isArray(value) ? value : value ? [value] : []),
    [value],
  );
  const optionByValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);

  // The cap: how many of each list are selected (per group, or the one list).
  const full = useMemo(() => {
    const out = new Set<string>();
    if (!multiple || max === undefined) return out;
    const counts = new Map<string, number>();
    for (const o of options) {
      if (selected.has(o.value)) counts.set(o.group ?? '', (counts.get(o.group ?? '') ?? 0) + 1);
    }
    for (const [group, n] of counts) if (n >= max) out.add(group);
    return out;
  }, [multiple, max, options, selected]);
  const optionDisabled = (o: PickerOption) => full.has(o.group ?? '') && !selected.has(o.value);
  const actionDisabled = (group: string | undefined) =>
    groups ? (group !== undefined ? full.has(group) : false) : full.has('');
  const anyFull = full.size > 0;

  // The rows in DOM order: none, ungrouped options, groups in order, then the actions.
  const q = fold(query.trim());
  const visible = useMemo(() => {
    const matches = options.filter((o) =>
      q === '' ? true : fold(`${o.label} ${o.detail ?? ''} ${o.keywords ?? ''}`).includes(q),
    );
    if (q === '') return matches;
    const prefix = (o: PickerOption) => (fold(o.label).startsWith(q) ? 0 : 1);
    // Array.prototype.sort is stable: the order within each rank is kept.
    return [...matches].sort((a, b) => prefix(a) - prefix(b));
  }, [options, q]);
  const groupIds = useMemo(() => new Set((groups ?? []).map((g) => g.id)), [groups]);
  const loose = groups ? visible.filter((o) => !o.group || !groupIds.has(o.group)) : visible;

  const actions: Extract<Row, { kind: 'act' }>[] = [
    ...addNew.map((a, i) => ({
      kind: 'act' as const,
      key: `add-${i}`,
      label: query.trim()
        ? t('picker.addNewQuery', { thing: a.thing, query: query.trim() })
        : t('picker.addNew', { thing: a.thing }),
      disabled: actionDisabled(a.group),
      run: a.onAdd,
    })),
    // The key is the action's own index, taken before the filter: a row keeps its id as the query changes.
    ...extraActions
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a.when?.(query.trim()) ?? true)
      .map(({ a, i }) => ({
        kind: 'act' as const,
        key: `extra-${i}`,
        label: a.label(query.trim()),
        disabled: false,
        run: a.run,
      })),
  ];
  const rows: Row[] = [
    // While a query is typed "Not set" is not a match, so the first match (or the first action) is active.
    ...(!multiple && noneLabel !== undefined && q === ''
      ? [{ kind: 'none' as const, key: 'none' }]
      : []),
    ...loose.map((opt) => ({ kind: 'opt' as const, key: `o-${opt.value}`, opt })),
    ...(groups ?? []).flatMap((g) =>
      visible
        .filter((o) => o.group === g.id)
        .map((opt) => ({ kind: 'opt' as const, key: `o-${opt.value}`, opt })),
    ),
    ...actions,
  ];
  const optionCount = visible.length;
  const active = rows.find((r) => r.key === activeKey) ?? rows[0];
  const idOf = (key: string) => `${uid}-r-${key}`;

  const announced = useRef('');
  const announce = useCallback((text: string) => {
    announced.current = text;
    setAnnouncement(text);
  }, []);

  // ----- opening, closing, focus
  const close = useCallback(
    (focusTrigger = true) => {
      try {
        panelRef.current?.hidePopover();
      } catch {
        /* already hidden */
      }
      setOpen(false);
      setLeaving(true); // the query and the active row are reset when the exit has ended
      announce('');
      if (focusTrigger) triggerRef.current?.focus();
    },
    [announce],
  );

  const openPanel = () => {
    limitAnnounced.current = false;
    const first = multiple ? undefined : [...selected][0];
    setActiveKey(first !== undefined && optionByValue.has(first) ? `o-${first}` : null);
    setLeaving(false);
    setQuery('');
    setOpen(true);
  };

  // The exit: wait for the panel's finite animations (or a cap of 10 x --dur-3), then drop the content.
  useEffect(() => {
    if (open) return;
    const reset = () => {
      setLeaving(false);
      setQuery('');
      setActiveKey(null);
    };
    const panel = panelRef.current;
    const running =
      panel && typeof panel.getAnimations === 'function' && !reducedMotion()
        ? panel
            .getAnimations({ subtree: true })
            .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
        : [];
    if (running.length === 0) {
      reset();
      return;
    }
    let live = true;
    const end = () => {
      if (!live) return;
      live = false;
      reset();
    };
    const token = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--dur-3'),
    );
    const timer = window.setTimeout(end, 10 * (Number.isFinite(token) ? token : 240));
    void Promise.allSettled(running.map((a) => a.finished)).then(end);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;
    try {
      panel.showPopover();
    } catch {
      /* already showing, or no popover support: the panel is simply shown */
    }
    searchRef.current?.focus();
  }, [open]);

  // Placement from 860 px, before the first paint (a passive effect would let one frame show the CSS default).
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (!panel || !trigger) return;
    const place = () => {
      if (!window.matchMedia?.(WIDE).matches) {
        for (const p of ['top', 'left', 'bottom', 'width', 'max-height'])
          panel.style.removeProperty(p);
        return;
      }
      const r = trigger.getBoundingClientRect();
      const spot = panelSpot(r.top, r.bottom, window.innerHeight);
      panel.style.left = `${Math.max(8, r.left)}px`;
      panel.style.width = `${Math.max(280, r.width)}px`;
      panel.style.maxHeight = `${spot.maxHeight}px`;
      if (spot.side === 'above') {
        panel.style.removeProperty('top');
        panel.style.bottom = `${window.innerHeight - r.top + GAP}px`;
      } else {
        panel.style.removeProperty('bottom');
        panel.style.top = `${r.bottom + GAP}px`;
      }
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // --vvh follows the visual viewport (the on-screen keyboard) while open, and is removed on close.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    const set = () => {
      if (vv) root.style.setProperty('--vvh', `${vv.height}px`);
    };
    set();
    vv?.addEventListener('resize', set);
    return () => {
      vv?.removeEventListener('resize', set);
      root.style.removeProperty('--vvh');
    };
  }, [open]);

  // A manual popover does not light-dismiss: a pointerdown outside the panel and its trigger closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node | null;
      const panel = panelRef.current;
      // On the phone the scrim is the panel's ::backdrop: a press there targets the panel itself.
      const onScrim =
        (n === panel && panel !== null && outside(panel, e.clientX, e.clientY)) ||
        // The sheet's own <dialog> may receive the press instead (its backdrop sits behind the scrim).
        (n instanceof HTMLDialogElement && n.contains(panel));
      if (!onScrim && n && (panel?.contains(n) || triggerRef.current?.contains(n))) return;
      if (onScrim) {
        // The press closes the panel only: it must not reach the sheet's backdrop handler, nor may the
        // click that follows it, which lands on the sheet's own <dialog> once the panel is gone.
        e.stopPropagation();
        const swallow = (ev: Event) => {
          ev.stopPropagation();
          ev.preventDefault();
          document.removeEventListener(ev.type, swallow, true); // once per kind
          if (ev.type === 'click') triggerRef.current?.focus();
        };
        const kinds = ['mousedown', 'click'] as const;
        for (const kind of kinds) document.addEventListener(kind, swallow, true);
        const timer = window.setTimeout(() => stopSwallow.current?.(), 700);
        stopSwallow.current = () => {
          window.clearTimeout(timer);
          for (const kind of kinds) document.removeEventListener(kind, swallow, true);
          stopSwallow.current = null;
        };
      }
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open, close]);

  // The result count goes to the polite region 400 ms after the query settles (UQ-11).
  // A repeated count is emptied first, so the region changes and is announced again (UQ-11); close clears it.
  useEffect(() => {
    if (!open || query === '') return;
    const text = tn('picker.results', optionCount);
    let again = 0;
    const id = window.setTimeout(() => {
      if (announced.current !== text) {
        announce(text);
        return;
      }
      announce('');
      again = window.setTimeout(() => announce(text), REPEAT_GAP_MS);
    }, ANNOUNCE_MS);
    return () => {
      window.clearTimeout(id);
      window.clearTimeout(again);
    };
  }, [open, query, optionCount, announce]);

  // The limit text is announced once per time the list becomes full.
  const limitText = max !== undefined ? tn('picker.limit', max) : '';
  const announceLimitOnce = useCallback(() => {
    if (limitAnnounced.current) return;
    limitAnnounced.current = true;
    announce(limitText);
  }, [announce, limitText]);
  useEffect(() => {
    if (!open) return;
    if (anyFull) announceLimitOnce();
    else limitAnnounced.current = false;
  }, [open, anyFull, announceLimitOnce]);

  // ----- choosing
  const toggle = (opt: PickerOption) => {
    if (optionDisabled(opt)) {
      announceLimitOnce();
      return;
    }
    if (multiple) {
      const list = Array.isArray(value) ? value : [];
      onChange(
        list.includes(opt.value) ? list.filter((v) => v !== opt.value) : [...list, opt.value],
      );
    } else {
      onChange(opt.value);
      close();
    }
  };
  const choose = (row: Row) => {
    if (row.kind === 'none') {
      onChange(null);
      close();
    } else if (row.kind === 'opt') {
      toggle(row.opt);
    } else if (row.disabled) {
      announceLimitOnce();
    } else {
      const text = query.trim();
      close();
      row.run(text);
    }
  };

  const move = (to: number) => {
    const row = rows[Math.min(rows.length - 1, Math.max(0, to))];
    if (row) setActiveKey(row.key);
  };
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const at = active ? rows.indexOf(active) : -1;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        move(at + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        move(at - 1);
        break;
      case 'Home':
        e.preventDefault();
        move(0);
        break;
      case 'End':
        e.preventDefault();
        move(rows.length - 1);
        break;
      case 'Enter':
        e.preventDefault();
        if (active) choose(active);
        break;
      case 'Escape':
        // The form's <dialog> must not cancel (SPEC-004 5.7.4; S2.0 b).
        e.preventDefault();
        e.stopPropagation();
        close();
        break;
      case 'Tab':
        close();
        break;
      default:
    }
  };

  // Keep the active option in view.
  useEffect(() => {
    if (!open || !active) return;
    const el = document.getElementById(idOf(active.key));
    el?.scrollIntoView?.({ block: 'nearest' });
    // The action rows stick to the list's bottom, and scrollIntoView ignores them: scroll on until
    // an option clears the sticky band (measured, so any number of rows and any density works).
    const list = el?.closest<HTMLElement>('.picklist');
    if (!el || !list || el.classList.contains('pickadd')) return;
    const box = list.getBoundingClientRect();
    let band = 0;
    for (const row of list.querySelectorAll<HTMLElement>('.pickadd')) {
      band = Math.max(band, box.bottom - row.getBoundingClientRect().top);
    }
    const over = el.getBoundingClientRect().bottom - (box.bottom - Math.min(band, box.height));
    if (over > 0) list.scrollTop += over;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active?.key]);

  // ----- the trigger's value
  const known = !Array.isArray(value) && value ? optionByValue.get(value) : undefined;
  let valueText: string;
  if (multiple) {
    valueText = selected.size === 0 ? t('picker.choose') : t('picker.change');
  } else if (value === null || value === '') {
    valueText = noneLabel ?? '';
  } else if (known) {
    valueText = known.label;
  } else if (displayValue !== undefined) {
    valueText = displayValue;
  } else if (loading) {
    valueText = t('ui.loading');
  } else {
    valueText = t('ui.otherValue'); // a value this bundle does not know: shown, never sent back (UQ-16)
  }

  // ----- chips
  const chipOptions = multiple ? options.filter((o) => selected.has(o.value)) : [];
  const removeChip = (opt: PickerOption) => {
    const at = chipOptions.findIndex((o) => o.value === opt.value);
    const neighbour = chipOptions[at + 1] ?? chipOptions[at - 1];
    const list = Array.isArray(value) ? value : [];
    if (neighbour) chipButtons.current.get(neighbour.value)?.focus();
    else triggerRef.current?.focus();
    onChange(list.filter((v) => v !== opt.value));
  };

  const renderRow = (row: Row, children?: ReactNode) => {
    const isActive = row === active;
    const common = {
      id: idOf(row.key),
      role: 'option' as const,
      tabIndex: -1,
      // Keys are handled by the search box (aria-activedescendant); an option is never focused,
      // so a mouse press must not move focus onto the row (S3: Escape would reach the form).
      onMouseDown: (e: MouseEvent) => e.preventDefault(),
      onClick: () => choose(row),
      onMouseMove: () => {
        if (!isActive) setActiveKey(row.key);
      },
    };
    if (row.kind === 'none') {
      const on = value === null || value === '';
      return (
        <div
          key={row.key}
          {...common}
          className={`pickopt${isActive ? ' active' : ''}`}
          aria-selected={on}
          data-active={isActive || undefined}
        >
          {noneLabel}
          {on ? <Icon name="check" aria-hidden="true" /> : null}
        </div>
      );
    }
    if (row.kind === 'act') {
      return (
        <div
          key={row.key}
          {...common}
          className={`pickadd${isActive ? ' active' : ''}`}
          data-action="add"
          data-active={isActive || undefined}
          aria-disabled={row.disabled || undefined}
        >
          {row.label}
        </div>
      );
    }
    const on = selected.has(row.opt.value);
    const content = (
      <>
        {row.opt.label}
        {row.opt.detail ? <span className="muted">{row.opt.detail}</span> : null}
        {on ? <Icon name="check" aria-hidden="true" /> : null}
        {children}
      </>
    );
    const props = {
      ...common,
      className: `pickopt${isActive ? ' active' : ''}`,
      'aria-selected': on,
      'aria-disabled': optionDisabled(row.opt) || undefined,
      'data-active': isActive || undefined,
    };
    return groups && row.opt.group && groupIds.has(row.opt.group) ? (
      <li key={row.key} {...props}>
        {content}
      </li>
    ) : (
      <div key={row.key} {...props}>
        {content}
      </div>
    );
  };

  const rowOf = (key: string) => rows.find((r) => r.key === key) as Row;
  const message = loading
    ? t('ui.loading')
    : options.length === 0
      ? emptyText
      : visible.length === 0
        ? t('picker.noMatch', { query: query.trim() })
        : anyFull
          ? limitText
          : null;

  return (
    <div className="pickfld" data-multiple={multiple || undefined}>
      <span id={labelId} className="label">
        {label}
      </span>
      {/* aria-invalid sits on the trigger so use-focus-invalid finds it (SPEC-004 5.7.4, UQ-17). */}
      {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props */}
      <button
        ref={triggerRef}
        type="button"
        className="pick"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${valueId}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        data-picker-trigger={focusKey}
        onClick={() => (open ? close() : openPanel())}
      >
        <span id={valueId}>{valueText}</span>
        <Icon className="pickchev" name="next" aria-hidden="true" />
      </button>
      {multiple && chipOptions.length > 0 ? (
        <ul className="pickchips" aria-labelledby={labelId}>
          {chipOptions.map((o) => (
            <li key={o.value} className="pickchip">
              {o.label}
              <button
                type="button"
                className="pickx"
                aria-label={t('picker.remove', { name: o.label })}
                ref={(el) => {
                  if (el) chipButtons.current.set(o.value, el);
                  else chipButtons.current.delete(o.value);
                }}
                onClick={() => removeChip(o)}
              >
                <Icon name="x" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="err">
          {error}
        </p>
      ) : null}
      <div
        ref={panelRef}
        className="pickpanel"
        popover="manual"
        role="dialog"
        aria-labelledby={labelId}
        data-multiple={multiple || undefined}
        // The kept copy of a closing panel is out of reach and out of the accessibility tree.
        inert={open ? undefined : true}
        aria-hidden={open ? undefined : true}
      >
        {open || leaving ? (
          <>
            <div className="pickhead">
              <b>{label}</b>
              <Button variant="secondary" onClick={() => close()}>
                {t('ui.done')}
              </Button>
            </div>
            <input
              ref={searchRef}
              type="search"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={active ? idOf(active.key) : undefined}
              aria-label={t('picker.searchLabel', { label })}
              placeholder={t('picker.search')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveKey(null);
              }}
              onKeyDown={onSearchKeyDown}
            />
            <div
              id={listId}
              role="listbox"
              aria-multiselectable={multiple || undefined}
              aria-labelledby={labelId}
              className="picklist"
            >
              {rows.filter((r) => r.kind === 'none').map((r) => renderRow(r))}
              {loose.map((o) => renderRow(rowOf(`o-${o.value}`)))}
              {(groups ?? []).map((g) => {
                const inGroup = visible.filter((o) => o.group === g.id);
                if (inGroup.length === 0) return null;
                const headingId = `${uid}-g-${g.id}`;
                return (
                  <ul key={g.id} role="group" aria-labelledby={headingId}>
                    <li role="presentation" id={headingId} className="pickgrp">
                      {g.label}
                    </li>
                    {inGroup.map((o) => renderRow(rowOf(`o-${o.value}`)))}
                  </ul>
                );
              })}
              {actions.map((r) => renderRow(r))}
            </div>
            {message ? <p className="pickmsg">{message}</p> : null}
          </>
        ) : null}
      </div>
      <div role="status" aria-live="polite" className="pickpolite">
        {announcement}
      </div>
    </div>
  );
}
