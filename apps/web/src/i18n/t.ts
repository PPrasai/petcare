import { en } from './en';
import type { MessageKey } from './en';

/**
 * Looks up a message and fills `{name}` placeholders. A key the bundle does not know (a value
 * that came from a newer device) returns the key itself instead of throwing (CON-003 4).
 */
export function t(key: MessageKey, vars: Record<string, string | number> = {}): string {
  const message = (en as Record<string, string | undefined>)[key];
  if (message === undefined) {
    if (import.meta.env.DEV) console.warn(`Missing message: ${key}`);
    return key;
  }
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}
