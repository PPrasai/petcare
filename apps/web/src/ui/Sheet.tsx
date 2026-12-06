import { useEffect, useRef } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { useBackdropClose } from './backdrop';

interface SheetProps {
  open: boolean;
  /** The accessible name of the dialog. */
  label: string;
  onClose: () => void;
  /** The dialog's `cancel` event (Escape, Android Back): call `preventDefault()` to keep it open. */
  onCancel?: (event: SyntheticEvent<HTMLDialogElement>) => void;
  /** From 860 px: a right drawer (forms, the default), a centred dialog or the wide Log dialog. */
  variant?: 'drawer' | 'dialog' | 'wide';
  children: ReactNode;
}

/**
 * A modal sheet on the native <dialog>: a bottom sheet below 860 px, where `variant` has no effect.
 * From 860 px it is placed by `variant` (SPEC-petcare-004 5.6). The browser traps focus, closes on
 * Escape and gives focus back to the opener.
 */
export function Sheet({
  open,
  label,
  onClose,
  onCancel,
  variant = 'drawer',
  children,
}: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // A click on the backdrop lands on the <dialog> itself, not on the sheet inside it.
  const backdrop = useBackdropClose(onClose, true);

  return (
    // The backdrop click is a pointer convenience; Escape and the close button are the keyboard path.
    <dialog
      ref={ref}
      aria-label={label}
      className="sheetdlg"
      data-variant={variant}
      onClose={onClose}
      onCancel={onCancel}
      {...backdrop}
    >
      {open ? <div className="sheet">{children}</div> : null}
    </dialog>
  );
}
