import { useEffect, useRef, useState } from 'react';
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
  /** Called once, after the exit has ended and the children are dropped. */
  onExited?: () => void;
  children: ReactNode;
}

const blank = (node: ReactNode) => node === null || node === undefined || typeof node === 'boolean';
const reduced = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A modal sheet on the native <dialog>: a bottom sheet below 860 px, where `variant` has no effect.
 * From 860 px it is placed by `variant` (SPEC-petcare-004 5.6). The browser traps focus, closes on
 * Escape and gives focus back to the opener. On close the children stay until the exit
 * animations have settled (SPEC-petcare-003 5.12.2). A caller that empties its body or its label on
 * the same render that closes the sheet still gets the last body and label drawn for the exit; that
 * copy sits in the inert, aria-hidden dialog, and under reduced motion it is not drawn at all.
 */
export function Sheet({
  open,
  label,
  onClose,
  onCancel,
  variant = 'drawer',
  onExited,
  children,
}: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Children are rendered while open and, after a close, until the exit has ended.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  // The last non-empty body and label seen while open, for the exit (state, not a ref written in render).
  const [kept, setKept] = useState<{ body: ReactNode; label: string }>({ body: null, label: '' });
  if (open) {
    const body = blank(children) ? kept.body : children;
    const name = label === '' ? kept.label : label;
    if (body !== kept.body || name !== kept.label) setKept({ body, label: name });
  }
  const exited = useRef(onExited);
  useEffect(() => {
    exited.current = onExited;
  });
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
    if (!shown) return;
    const exit = () => {
      setShown(false);
      setKept({ body: null, label: '' });
      exited.current?.();
    };
    const running =
      typeof dialog.getAnimations === 'function'
        ? dialog
            .getAnimations({ subtree: true })
            .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
        : [];
    if (running.length === 0 || reduced()) {
      exit();
      return;
    }
    let live = true;
    const end = () => {
      if (!live) return;
      live = false;
      exit();
    };
    const token = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--dur-3'),
    );
    const timer = setTimeout(end, 10 * (Number.isFinite(token) ? token : 240));
    void Promise.allSettled(running.map((a) => a.finished)).then(end);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `shown` is read once per close; the effect runs on `open` only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A click on the backdrop lands on the <dialog> itself, not on the sheet inside it.
  const backdrop = useBackdropClose(onClose, true);

  return (
    // The backdrop click is a pointer convenience; Escape and the close button are the keyboard path.
    <dialog
      ref={ref}
      aria-label={open || label !== '' ? label : kept.label}
      className="sheetdlg"
      data-variant={variant}
      onClose={onClose}
      onCancel={onCancel}
      {...backdrop}
    >
      {open || shown ? (
        <div className="sheet">{open || reduced() || !blank(children) ? children : kept.body}</div>
      ) : null}
    </dialog>
  );
}
