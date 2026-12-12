import { THEME_MODES, type Preferences } from '@petcare/domain';
import { create } from 'zustand';
import { THEME_BG, type Look } from '../lib/theme-schedule';

export type Theme = Preferences['theme'];

const KEY = 'petcare-theme';

function stored(): Theme {
  try {
    const value = localStorage.getItem(KEY);
    return THEME_MODES.find((mode) => mode === value) ?? 'time';
  } catch {
    return 'time';
  }
}

/** The look the boot script already put on <html>, else light: children render before the runtime's first resolve. */
function booted(): Look {
  if (typeof document === 'undefined') return 'light';
  const shown = document.documentElement.dataset.theme;
  return (Object.keys(THEME_BG) as Look[]).find((look) => look === shown) ?? 'light';
}

interface UiPreferencesState {
  theme: Theme;
  /** The look now showing, written by app/theme-runtime.ts (the mode may be time or system). */
  resolved: Look;
  setTheme: (theme: Theme) => void;
}

export const useUiPreferences = create<UiPreferencesState>()((set) => ({
  theme: stored(),
  resolved: booted(),
  setTheme(theme) {
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
    set({ theme });
  },
}));
