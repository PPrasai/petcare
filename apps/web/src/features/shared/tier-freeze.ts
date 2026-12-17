/**
 * The tier of the page (phone, or desktop and its `Flow` columns) is frozen while a dialog is open
 * (SPEC-petcare-003 5.9.1, UQ-04): `useWideScreen()` and `Flow`'s `tierNow()` return their last
 * value while any `dialog[open]` exists, so no page-level swap can unmount an open sheet. The freeze
 * is released when no `dialog[open]` is left, whatever the cause (a `close` event, or a dialog that
 * React removes while it is open). While frozen, the page behind the dialog may show the other
 * tier's media styles; it settles when the freeze releases.
 */

const OPEN = 'dialog[open]';

const openCount = (): number => document.querySelectorAll(OPEN).length;

/** True while any `dialog[open]` exists in the document. */
export const isFrozen = (): boolean => document.querySelector(OPEN) !== null;

/** Wraps a reader of the tier: it returns its previous result while the tier is frozen. */
export function freezable<T>(read: () => T): () => T {
  let last: { value: T } | null = null;
  return () => {
    if (last !== null && isFrozen()) return last.value;
    last = { value: read() };
    return last.value;
  };
}

// --- focus after a tier change (UQ-10) -------------------------------------------------------

let pending: Element | null | undefined;
/** A release joined the check that is pending (it may have been started by a plain tier change). */
let pendingReleased = false;
/** The last element that took focus: a tier change can swap a page more than once, a frame apart. */
let lastFocus: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Element) lastFocus = event.target;
  });
}

function restoreFocus(before: Element | null, released: boolean): void {
  const now = document.activeElement;
  // Focus still has a home: nothing to do.
  if (now !== null && now !== document.body) return;
  // Focus was on `before` and is gone (swapped out, or hidden by the new tier). With none recorded,
  // only a dialog release looks at the last element that had focus: a dialog that closed or was
  // removed leaves focus on body whatever it was on before. A plain tier change leaves body alone.
  const from = before !== null && before !== document.body ? before : released ? lastFocus : null;
  if (from !== null && from === lastFocus) lastFocus = null; // do not hold a detached subtree
  const lost = from !== null && (!from.isConnected || from === before);
  if (!lost && !released) return;
  const name = from instanceof HTMLElement ? from.dataset.focus : undefined;
  const same =
    name === undefined
      ? null
      : Array.from(document.querySelectorAll<HTMLElement>('[data-focus]')).find(
          (el) => el.dataset.focus === name && el.isConnected && el.closest('[inert]') === null,
        );
  if (same) {
    same.focus();
    return;
  }
  // The first heading that is shown: the other tier's heading may be in the page, hidden by CSS.
  const heading = Array.from(
    document.querySelectorAll<HTMLElement>('#content h1, #content h2'),
  ).find((el) => el.closest('[inert]') === null && (el.checkVisibility?.() ?? true));
  if (!heading) return;
  if (heading.tabIndex < 0 && !heading.hasAttribute('tabindex')) heading.tabIndex = -1;
  heading.focus();
}

/**
 * Called before a tier change is notified (a release, a media change or a `Flow` tier change). It
 * records the focused element; after the next frame, a target that was swapped out is replaced by
 * the element with the same `data-focus`, else by the screen heading. Calls before that frame share
 * the first record.
 */
export function beginTierChange(released = false): void {
  if (pending !== undefined) {
    pendingReleased ||= released;
    return;
  }
  pending = document.activeElement;
  pendingReleased = released;
  const before = pending;
  const run = () => {
    const carried = pendingReleased;
    pending = undefined;
    pendingReleased = false;
    restoreFocus(before, carried);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}

// --- release -----------------------------------------------------------------------------------

const subscribers = new Set<() => void>();
let observer: MutationObserver | null = null;
let count = 0;

function check(): void {
  const now = openCount();
  const was = count;
  count = now;
  if (was > 0 && now === 0) {
    beginTierChange(true);
    for (const notify of [...subscribers]) notify();
  }
}

/** Calls `notify` when the last `dialog[open]` is gone. Returns the unsubscribe function. */
export function onTierRelease(notify: () => void): () => void {
  subscribers.add(notify);
  if (observer === null && typeof MutationObserver !== 'undefined') {
    count = openCount();
    observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
  }
  return () => {
    subscribers.delete(notify);
    if (subscribers.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}
