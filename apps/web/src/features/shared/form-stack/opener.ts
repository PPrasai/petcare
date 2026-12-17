let counter = 0;

/** The last button or link that was pressed: iOS gives a tapped button no focus (review S2 F8). */
let lastPressed: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      lastPressed =
        target instanceof Element
          ? (target.closest('button, a[href], [role="button"]') as HTMLElement | null)
          : null;
    },
    true,
  );
}

/**
 * The `data-focus` value of the control that opens a form (SPEC-petcare-004 5.7.5 Focus). The
 * control that has focus at open time is the opener; when nothing has focus (iOS does not focus a
 * tapped button), the control just pressed. It gets a stable value when it has none, so the stack
 * can find it again after a re-render swapped the element. Undefined when there is neither.
 */
export function claimOpener(): string | undefined {
  const active = document.activeElement;
  const el =
    active instanceof HTMLElement && active !== document.body
      ? active
      : lastPressed?.isConnected
        ? lastPressed
        : null;
  if (!el) return undefined;
  if (!el.dataset.focus) {
    counter += 1;
    el.dataset.focus = `opener-${counter}`;
  }
  return el.dataset.focus;
}

/** Focus the screen when a control that held it is gone: its heading, else the page itself; never body. */
export function focusScreen(): void {
  const content = document.getElementById('content');
  const heading = document.querySelector<HTMLElement>('#content h1');
  const target = heading ?? content;
  if (!target) return;
  target.tabIndex = -1;
  target.focus();
}

/**
 * True when no control holds focus: nothing, body, or a control inside a closed dialog. A closed dialog stays
 * drawn for its exit, and when the browser closed it (Escape) with no opener to restore, focus stays on its
 * control until the browser drops it to body later (DEF-075).
 */
export function focusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.closest('dialog:not([open])') !== null;
}

/**
 * Give focus back to the opener `key` after its overlay closed: the opener when focus was lost, else the
 * screen (its heading), never body. Call it once the dialog is closed; a modal dialog makes the page inert.
 */
export function returnFocus(key: string): void {
  // A hidden neighbour pane of the profile may hold an inert copy: skip it (R-SW-11).
  const target =
    Array.from(document.querySelectorAll<HTMLElement>(`[data-focus="${key}"]`)).find(
      (el) => el.closest('[inert]') === null,
    ) ?? null;
  const lost = focusLost();
  if (target && lost) target.focus();
  else if (!target && lost) focusScreen();
}
