import { DEFAULT_PREFERENCES, isKnownTimeZone } from '@petcare/domain';
import type { Preferences } from '@petcare/domain';

/** This device's IANA time zone, or null when the browser reports none (or one it cannot use). */
export function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' && isKnownTimeZone(zone) ? zone : null;
  } catch {
    return null;
  }
}

/** True while every preference is still what a new account gets (including the UTC zone). */
export function isUntouchedDefault(preferences: Preferences): boolean {
  // `system` and `time` are the two defaults the theme has had: neither is a choice.
  const theme = preferences.theme === 'system' ? DEFAULT_PREFERENCES.theme : preferences.theme;
  return JSON.stringify({ ...preferences, theme }) === JSON.stringify(DEFAULT_PREFERENCES);
}

/**
 * The preferences to save so a new account uses this device's time zone: only when nothing was
 * ever changed, and only when the device zone is a different valid one. Otherwise null. While a
 * field is unread, the save would send a default for it: nothing is adopted.
 */
export function adoptDeviceTimeZone(
  preferences: Preferences,
  unread: readonly string[],
  zone: string | null = deviceTimeZone(),
): Preferences | null {
  if (
    unread.length > 0 ||
    !zone ||
    !isKnownTimeZone(zone) ||
    zone === preferences.timeZone ||
    !isUntouchedDefault(preferences)
  )
    return null;
  return { ...preferences, timeZone: zone };
}
