let counter = 0;

/**
 * The `data-focus` value of the control that opens a form (SPEC-petcare-004 5.7.5 Focus). The
 * control that has focus at open time is the opener: it gets a stable value when it has none, so
 * the stack can find it again after a re-render swapped the element. Undefined when nothing has focus.
 */
export function claimOpener(): string | undefined {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return undefined;
  if (!el.dataset.focus) {
    counter += 1;
    el.dataset.focus = `opener-${counter}`;
  }
  return el.dataset.focus;
}
