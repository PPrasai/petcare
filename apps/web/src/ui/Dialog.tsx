import { useEffect, useId, useRef } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { useBackdropClose } from './backdrop';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Escape: call `preventDefault()` to keep the dialog open. */
  onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void;
  /** From 860 px a dialog is 460 px wide; `mid` is 620 px (the image viewer). */
  size?: 'mid';
  children: ReactNode;
}

/** A modal built on the native <dialog>: focus trap, Escape and backdrop come from the browser. */
export function Dialog({ open, title, onClose, onCancel, size, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      // An inert dialog could not take focus: clear both first, then show.
      dialog.removeAttribute('inert');
      dialog.removeAttribute('aria-hidden');
      if (!dialog.open) dialog.showModal();
      return;
    }
    // close() first, so focus is back on the opener at once; then the dialog is out of reach.
    if (dialog.open) dialog.close();
    dialog.setAttribute('inert', '');
    dialog.setAttribute('aria-hidden', 'true');
  }, [open]);
  const backdrop = useBackdropClose(onClose);
  return (
    // The backdrop tap is a pointer convenience; Escape is the keyboard path.
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={onCancel}
      {...backdrop}
      className="modal"
      data-size={size}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
