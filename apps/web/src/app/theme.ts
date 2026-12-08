import { useEffect } from 'react';
import { resolveTheme, THEME_BG } from '../lib/theme-schedule';
import type { Theme } from '../state/ui-preferences';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Sets the resolved look on <html> and the browser bar to its background. With "system" it follows a live
 * device light/dark switch (DEF-023). It re-runs only when the mode changes; the clock boundary is T2.
 */
export function useThemeAttribute(theme: Theme): void {
  useEffect(() => {
    const root = document.documentElement;
    const query = theme === 'system' ? window.matchMedia(DARK_QUERY) : null;
    const apply = () => {
      const look = resolveTheme(theme, new Date(), query?.matches ?? false);
      root.dataset.theme = look;
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((bar) => {
        bar.content = THEME_BG[look];
      });
    };
    apply();
    query?.addEventListener('change', apply);
    return () => query?.removeEventListener('change', apply);
  }, [theme]);
}
