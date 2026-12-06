import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { StoredRecord } from '../../application/ports/record-store';
import type { TodayItem } from '../../application/today';
import { t } from '../../i18n/t';
import { useHouseholdId } from '../shared/permissions';
import { useServices } from '../shared/services-context';
import { useToastStore } from '../shared/toast';
import { undoAction } from '../shared/undo-action';

/** One tick made inside the hold: the completion it wrote, for Undo. */
export interface HeldTick {
  completion: StoredRecord;
  skipped: boolean;
  title: string;
  pet: string;
}

interface Hold<S> {
  /** The card as it was before the first tick, so rows do not move under the finger. */
  snapshot: S;
  ticks: Map<string, HeldTick>;
  /** The toast that holds the card; the hold ends when it closes or another toast replaces it. */
  toast: number;
}

const ROW = '[data-hold-key]';
const CARD = 'details.dcard, [data-area]';

/** The control to put focus on in a row: its check, else its menu button. */
const controlOf = (row: Element): HTMLElement | null =>
  row.querySelector<HTMLElement>('.chk, summary, a, button') ?? (row as HTMLElement);

interface FocusMemory {
  key: string;
  card: Element;
  after: string[];
  before: string[];
}

/**
 * The tick hold of PO-petcare-002 Q-01, for one card (INC-petcare-001 Q-E): the first tick freezes
 * the card as it was; each further tick extends the hold and replaces the toast; every row shows its
 * live state in place; pressing a held row's check again takes that tick back. When the toast that
 * holds the card closes or is replaced, the card re-sorts once and the held rows leave together.
 * No motion of its own (SPEC-petcare-003 5.12.4 owns it). `root` holds the card's rows, each marked
 * `data-hold-key`, so focus can move on when they leave (Q-P).
 */
export function useTickHold<S>(live: S, root: RefObject<HTMLElement | null>) {
  const { today } = useServices();
  const householdId = useHouseholdId();
  const showToast = useToastStore((s) => s.show);
  const dismissToast = useToastStore((s) => s.dismiss);
  const toastOpen = useToastStore((s) => s.message !== null);
  const toastSerial = useToastStore((s) => s.serial);
  const [hold, setHold] = useState<Hold<S> | null>(null);

  const holding = hold !== null && toastOpen && toastSerial === hold.toast;
  const active = holding ? hold : null;
  const shown = active ? active.snapshot : live;
  const ticks: ReadonlyMap<string, HeldTick> = active?.ticks ?? EMPTY;

  const latest = useRef({ live, active });
  latest.current = { live, active };

  const toastFor = useCallback(
    (key: string, tick: HeldTick, others: Map<string, HeldTick>, snapshot: S) => {
      showToast(
        t(tick.skipped ? 'list.skipDone' : 'home.checkDone', { task: tick.title, pet: tick.pet }),
        {
          undo: undoAction(async () => {
            await today.undo(tick.completion);
            setHold((h) => {
              if (!h) return h;
              const rest = new Map(h.ticks);
              rest.delete(key);
              return { ...h, ticks: rest };
            });
          }),
        },
      );
      setHold({ snapshot, ticks: others, toast: useToastStore.getState().serial });
    },
    [showToast, today],
  );

  /** Marks one task done or skipped; the card holds its order while the toast shows. */
  const tick = useCallback(
    async (item: TodayItem, skipped: boolean, pet: string) => {
      try {
        const completion = await today.complete(householdId, item, skipped, new Date());
        const { live: now, active: on } = latest.current;
        const next = new Map(on?.ticks).set(item.key, {
          completion,
          skipped,
          title: item.title,
          pet,
        });
        toastFor(item.key, next.get(item.key) as HeldTick, next, on ? on.snapshot : now);
      } catch {
        showToast(t('home.checkFailed'));
      }
    },
    [today, householdId, toastFor, showToast],
  );

  /** Pressing a held row's check again takes that tick back. */
  const untick = useCallback(
    async (key: string) => {
      const on = latest.current.active;
      const earlier = on?.ticks.get(key);
      if (!on || !earlier) return;
      try {
        await today.undo(earlier.completion);
      } catch {
        showToast(t('form.undoActionFailed'));
        return;
      }
      const rest = new Map(on.ticks);
      rest.delete(key);
      const last = [...rest.entries()].pop();
      if (!last) dismissToast();
      // The toast offers Undo for the latest tick that is still held.
      else toastFor(last[0], last[1], rest, on.snapshot);
    },
    [today, showToast, dismissToast, toastFor],
  );

  // A hold whose toast is gone is over: forget it, so the next tick freezes the card afresh.
  useEffect(() => {
    if (hold && !holding) setHold(null);
  }, [hold, holding]);

  // Focus (Q-P): remember where it was inside the card's rows; when rows leave and it is lost,
  // move to the next remaining row's control, else the previous, else the card's heading.
  const memory = useRef<FocusMemory | null>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onFocus = (event: FocusEvent) => {
      const row = (event.target as Element).closest(ROW);
      const card = row?.closest(CARD);
      if (!row || !card) {
        memory.current = null;
        return;
      }
      const keys = [...card.querySelectorAll(ROW)].map(
        (r) => r.getAttribute('data-hold-key') ?? '',
      );
      const at = keys.indexOf(row.getAttribute('data-hold-key') ?? '');
      memory.current = {
        key: row.getAttribute('data-hold-key') ?? '',
        card,
        after: keys.slice(at + 1),
        before: keys.slice(0, at).reverse(),
      };
    };
    el.addEventListener('focusin', onFocus);
    return () => el.removeEventListener('focusin', onFocus);
  }, [root]);

  const was = useRef(false);
  useLayoutEffect(() => {
    const el = root.current;
    const m = memory.current;
    const ended = was.current && !holding;
    was.current = holding;
    const lost =
      document.activeElement === null ||
      document.activeElement === document.body ||
      !document.activeElement.isConnected;
    if (!el || !m || !lost || (!holding && !ended)) return;
    const find = (k: string) => el.querySelector(`[data-hold-key="${CSS.escape(k)}"]`);
    const focusOn = (target: HTMLElement) => {
      if (!/^(A|BUTTON|SUMMARY)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
      target.focus();
    };
    if (holding) {
      // A ticked row has lost its menu: keep focus on the row until it leaves.
      const row = find(m.key);
      if (row && ticks.has(m.key)) focusOn(row as HTMLElement);
      return;
    }
    const next = [...m.after, ...m.before].map(find).find((r) => r !== null);
    const card = m.card.isConnected ? m.card : el;
    const target = next ? controlOf(next) : card.querySelector<HTMLElement>('h2, h3');
    if (target) focusOn(target);
  }, [holding, root, ticks]);

  return { shown, holding, ticks, tick, untick };
}

const EMPTY: ReadonlyMap<string, HeldTick> = new Map();
