import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t';
import { TOAST_MS, useToastStore } from '../shared/toast';

/** One toast. While the pointer or keyboard focus is on it the timer waits (WCAG 2.2.1). */
function Toast({
  message,
  undo,
  action,
}: {
  message: string;
  undo: (() => void) | null;
  action: { label: string; run: () => void } | null;
}) {
  const dismiss = useToastStore((s) => s.dismiss);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const paused = hover || focus;

  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(dismiss, TOAST_MS);
    return () => window.clearTimeout(id);
  }, [paused, dismiss]);

  return (
    <div
      className="toast"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      <span>{message}</span>
      {undo ? (
        <button
          type="button"
          onClick={() => {
            undo();
            dismiss();
          }}
        >
          {t('toast.undo')}
        </button>
      ) : null}
      {action ? (
        <button
          type="button"
          onClick={() => {
            action.run();
            dismiss();
          }}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

interface Shown {
  serial: number;
  message: string;
  undo: (() => void) | null;
  action: { label: string; run: () => void } | null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** How long a leaving copy stays: `--dur-2` plus 50 ms, for when no animation event comes. */
function leaveMs(): number {
  const dur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-2'));
  return (Number.isFinite(dur) ? dur : 160) + 50;
}

/**
 * The old toast, drawn for the exit. Inert and hidden from assistive tech, and outside the live
 * region, so it neither takes focus nor is announced (WAVES 1.5). Gone on its own animation or transition end (a child's does not count) or on the timer.
 */
function LeavingToast({ toast, onDone }: { toast: Shown; onDone: (serial: number) => void }) {
  const { serial } = toast;
  useEffect(() => {
    const id = window.setTimeout(() => onDone(serial), leaveMs());
    return () => window.clearTimeout(id);
  }, [onDone, serial]);
  return (
    <div
      className="toast leaving"
      inert
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onDone(serial);
      }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget) onDone(serial);
      }}
    >
      <span>{toast.message}</span>
      {toast.undo ? <button type="button">{t('toast.undo')}</button> : null}
      {toast.action ? <button type="button">{toast.action.label}</button> : null}
    </div>
  );
}

/** One toast at a time, announced politely and gone after a few seconds. */
export function ToastHost() {
  const message = useToastStore((s) => s.message);
  const undo = useToastStore((s) => s.undo);
  const action = useToastStore((s) => s.action);
  const serial = useToastStore((s) => s.serial);
  const shown = useRef<Shown | null>(null);
  const [leaving, setLeaving] = useState<Shown[]>([]);
  const remove = useCallback(
    (done: number) => setLeaving((cur) => cur.filter((x) => x.serial !== done)),
    [],
  );

  // A toast that was replaced or dismissed gets a leaving copy (none under reduce).
  useEffect(() => {
    const prev = shown.current;
    if (prev && (message === null || prev.serial !== serial) && !prefersReducedMotion()) {
      setLeaving((l) => [...l, prev]);
    }
    shown.current = message === null ? null : { serial, message, undo, action };
  }, [message, undo, action, serial]);

  return (
    <>
      <div role="status" aria-live="polite">
        {/* Keyed by serial: each toast, even the same text again, gets a fresh timer. */}
        {message ? <Toast key={serial} message={message} undo={undo} action={action} /> : null}
      </div>
      {leaving.map((l) => (
        <LeavingToast key={l.serial} toast={l} onDone={remove} />
      ))}
    </>
  );
}
