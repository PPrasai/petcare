import { useEffect, useRef } from 'react';
import { nextChange, resolveTheme, THEME_BG, type Look } from '../lib/theme-schedule';
import { useUiPreferences, type Theme } from '../state/ui-preferences';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const MOTION_QUERY = '(prefers-reduced-motion: no-preference)';
const FADE_MS = 450;
const SLACK_MS = 1000;
const MAX_WAIT_MS = 60 * 60 * 1000;

let skipFade = false;
/** The next change of look is instant: call it just before applying a mode at sign-in or start. */
export function skipNextThemeFade(): void {
  skipFade = true;
}

/** Milliseconds until one second after Time of day's next boundary, at most 60 minutes. */
function waitFor(now: Date): number {
  const boundary = new Date(now);
  boundary.setHours(nextChange(now).hour, 0, 0, 0);
  if (boundary <= now) boundary.setDate(boundary.getDate() + 1);
  return Math.min(boundary.getTime() - now.getTime() + SLACK_MS, MAX_WAIT_MS);
}

/**
 * Keeps <html data-theme>, both theme-color metas and `useUiPreferences.resolved` on the look now showing
 * (SPEC-petcare-003 5.11.3). "Time of day" re-resolves on a timer set for the next boundary and when the page
 * wakes; "Match my device" follows the live light/dark switch. The DOM is written only when the look changes;
 * a change after the first resolve fades (html.theme-fade, 450 ms) unless the user prefers reduced motion.
 */
export function useThemeRuntime(theme: Theme): void {
  const shown = useRef<Look | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const dark = theme === 'system' ? window.matchMedia(DARK_QUERY) : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;

    const fade = () => {
      if (!window.matchMedia(MOTION_QUERY).matches) return;
      root.classList.add('theme-fade');
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(() => root.classList.remove('theme-fade'), FADE_MS);
    };

    const resolve = () => {
      const now = new Date();
      const look = resolveTheme(theme, now, dark?.matches ?? false);
      if (look !== shown.current || root.dataset.theme !== look) {
        const first = shown.current === null;
        const instant = first || skipFade;
        skipFade = false;
        if (!instant) fade();
        // The boot script may have set this look already: write only what differs (T2-4).
        if (root.dataset.theme !== look) root.dataset.theme = look;
        document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((bar) => {
          if (bar.content !== THEME_BG[look]) bar.content = THEME_BG[look];
        });
        shown.current = look;
      }
      if (useUiPreferences.getState().resolved !== look)
        useUiPreferences.setState({ resolved: look });
      if (theme === 'time') {
        clearTimeout(timer);
        timer = setTimeout(resolve, waitFor(now));
      }
    };

    const wake = () => resolve();
    const onVisible = () => {
      if (document.visibilityState === 'visible') resolve();
    };

    resolve();
    // A skip is for this mode change only, also when it showed no new look (IF-081).
    skipFade = false;
    dark?.addEventListener('change', resolve);
    if (theme === 'time') {
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pageshow', wake);
      window.addEventListener('focus', wake);
    }
    return () => {
      clearTimeout(timer);
      clearTimeout(fadeTimer);
      root.classList.remove('theme-fade');
      dark?.removeEventListener('change', resolve);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('focus', wake);
    };
  }, [theme]);
}
