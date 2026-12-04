import { useEffect, useRef, useState } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';

interface MoreMenuProps {
  /** The accessible name of the button that opens it. */
  label: string;
  /** The button's content, usually an icon. */
  trigger: ReactNode;
  triggerClassName?: string;
  onToggle?: (event: SyntheticEvent<HTMLDetailsElement>) => void;
  /** The menu's buttons. Each closes the menu with `closeMenu(event.currentTarget)`. */
  children: ReactNode;
}

/** Close the menu a button sits in. */
export function closeMenu(from: Element) {
  const menu = from.closest('details');
  if (menu) menu.open = false;
}

/**
 * A small action menu on a native <details>. While it is open, a tap anywhere outside it only
 * closes it: the control under the finger does not also act. Escape closes it too.
 */
export function MoreMenu({ label, trigger, triggerClassName, onToggle, children }: MoreMenuProps) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const menu = ref.current;
    if (!open || !menu) return;

    // The click that ends an outside tap is swallowed; the next press, or a tap that never became
    // a click (a scroll), lets clicks through again.
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      release();
    };
    const release = () => {
      document.removeEventListener('click', swallow, true);
      document.removeEventListener('pointerdown', release, true);
    };
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      menu.open = false;
      document.addEventListener('click', swallow, true);
      document.addEventListener('pointerdown', release, true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      menu.open = false;
      menu.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <details
      ref={ref}
      className="moremenu"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        onToggle?.(event);
      }}
    >
      <summary className={triggerClassName} aria-label={label}>
        {trigger}
      </summary>
      <div className="menu">{children}</div>
    </details>
  );
}
