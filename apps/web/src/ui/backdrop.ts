import { useRef } from 'react';
import type { MouseEvent, PointerEvent } from 'react';

/** True when the point lies outside the element's box: on a modal <dialog>, that is its backdrop. */
export function outside(element: Element, x: number, y: number): boolean {
  const box = element.getBoundingClientRect();
  return x < box.left || x > box.right || y < box.top || y > box.bottom;
}

/**
 * Close a modal <dialog> on a tap on its backdrop. The tap must start there too, so a text
 * selection dragged out of a field, or a swipe, never closes it with what was typed.
 * `whole` treats any press on the <dialog> element itself as backdrop (a sheet whose visible
 * panel is a child); otherwise only presses outside the element's box count.
 */
export function useBackdropClose(onClose: () => void, whole = false) {
  const pressed = useRef(false);
  const onBackdrop = (event: MouseEvent | PointerEvent, dialog: Element) =>
    event.target === dialog && (whole || outside(dialog, event.clientX, event.clientY));
  return {
    onPointerDown: (event: PointerEvent<HTMLDialogElement>) => {
      pressed.current = onBackdrop(event, event.currentTarget);
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      const close = pressed.current && onBackdrop(event, event.currentTarget);
      pressed.current = false;
      if (close) onClose();
    },
  };
}
