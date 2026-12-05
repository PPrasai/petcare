const STANDALONE = '(display-mode: standalone)';
/** Where the browser's own menu stays: text fields and values the user may copy (QA-62). */
const KEEPS_MENU = 'input, textarea, [contenteditable], code, [data-copyable]';

/**
 * No long-press browser menu in the installed app (SPEC-petcare-003 5.9.5): one capture
 * `contextmenu` listener on `document` that prevents the default unless the target is a field or a
 * copyable value. It asks the media query on every event, so it is right when the media changes,
 * and the browser tab is left alone. Installed once at start-up; returns its own uninstall.
 */
export function installStandaloneMenu(): () => void {
  const listener = (event: Event) => {
    if (!window.matchMedia(STANDALONE).matches) return;
    const target = event.target;
    // A Text node (or another non-Element target) is judged by its parent element.
    const el =
      target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    if (el?.closest(KEEPS_MENU)) return;
    event.preventDefault();
  };
  document.addEventListener('contextmenu', listener, { capture: true });
  return () => document.removeEventListener('contextmenu', listener, { capture: true });
}
