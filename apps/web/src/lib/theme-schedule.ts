import type { Preferences } from '@petcare/domain';

/** What the account or device stores: Time of day, Match my device, or one look (SPEC-petcare-003 5.11.2). */
export type ThemeMode = Preferences['theme'];
/** A look the page can show: one `data-theme` value. */
export type Look = 'light' | 'dawn' | 'dusk' | 'dark';

/** Local hour at which each look starts under Time of day. */
export const THEME_WINDOWS: Record<Look, number> = { dawn: 5, light: 8, dusk: 17, dark: 20 };

/** Each look's `--bg`, for the theme-color metas (a test fences it against ui/tokens.css). */
export const THEME_BG: Record<Look, string> = {
  light: '#f2f1ef',
  dawn: '#f7e6cc',
  dusk: '#152039',
  dark: '#14161c',
};

/** The windows in the order they start through the day. */
const ORDER: Look[] = ['dawn', 'light', 'dusk', 'dark'];

function timeLook(hour: number): Look {
  let look: Look = 'dark'; // before dawn: still last night's dark
  for (const candidate of ORDER) if (hour >= THEME_WINDOWS[candidate]) look = candidate;
  return look;
}

export function resolveTheme(mode: ThemeMode, now: Date, deviceDark: boolean): Look {
  if (mode === 'time') return timeLook(now.getHours());
  if (mode === 'system') return deviceDark ? 'dark' : 'light';
  return mode;
}

/** The look Time of day shows next, and the local hour it starts. */
export function nextChange(now: Date): { look: Look; hour: number } {
  const hour = now.getHours();
  const next = ORDER.find((look) => THEME_WINDOWS[look] > hour) ?? 'dawn';
  return { look: next, hour: THEME_WINDOWS[next] };
}
