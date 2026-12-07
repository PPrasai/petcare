import { THEME_MODES, type Preferences } from '@petcare/domain';
import { create } from 'zustand';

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

interface UiPreferencesState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

export const useUiPreferences = create<UiPreferencesState>()((set) => ({
  theme: stored(),
  setTheme(theme) {
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
    set({ theme });
  },
}));
