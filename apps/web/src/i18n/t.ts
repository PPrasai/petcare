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

/** A base whose `en.ts` keys include both `.one` and `.other`, such as `time.days`. */
export type PluralBase = {
  [K in MessageKey]: K extends `${infer B}.other`
    ? `${B}.one` extends MessageKey
      ? B
      : never
    : never;
}[MessageKey];

const pluralRules = new Intl.PluralRules('en');

/**
 * A counted message: `base.one` at 1, `base.other` otherwise (`Intl.PluralRules('en')`). A missing
 * form falls back to `base.other`; a missing `base.other` returns the key. `count` is passed to the
 * message with `vars` (SPEC-petcare-003 5.9.6).
 */
export function tn(
  base: PluralBase,
  count: number,
  vars: Record<string, string | number> = {},
): string {
  const messages = en as Record<string, string | undefined>;
  const form = pluralRules.select(count);
  const key = messages[`${base}.${form}`] === undefined ? `${base}.other` : `${base}.${form}`;
  return t(key as MessageKey, { ...vars, count });
}
