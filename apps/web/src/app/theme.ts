import { useEffect } from 'react';
import type { Theme } from '../state/ui-preferences';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Sets the theme attribute on <html>; with "system" it follows a live device light/dark switch. */
export function useThemeAttribute(theme: Theme): void {
  useEffect(() => {
    const root = document.documentElement;
    const query = theme === 'system' ? window.matchMedia(DARK_QUERY) : null;
    const apply = () => {
      const dark = theme === 'dark' || (query?.matches ?? false);
      root.dataset.theme = dark ? 'dark' : 'light';
      // The browser bar follows the theme: the page's own choice, or the system's when there is none.
      const bars = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
      bars.forEach((bar) => {
        bar.dataset.original ??= bar.content;
        bar.content = theme === 'system' ? bar.dataset.original : dark ? '#14161c' : '#f2f1ef';
      });
    };
    apply();
    query?.addEventListener('change', apply);
    return () => query?.removeEventListener('change', apply);
  }, [theme]);
}
