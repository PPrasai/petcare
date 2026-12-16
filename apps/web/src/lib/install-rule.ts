/**
 * The install invitation's rule (INC-petcare-003 Q-A, Q-B, Q-C, Q-I): pure, no browser API.
 * It decides from the stored opening count, the "Not now" day and the device. The store reads and
 * writes the key; this file only knows the shape.
 */

export interface InstallState {
  /** Openings of the app, counted up to MAX_OPENS (Q-A). */
  opens: number;
  /** The local day (`YYYY-MM-DD`) of the last "Not now", or null. */
  notNow: string | null;
  never: boolean;
  /** This browser saw `appinstalled`. */
  installed: boolean;
}

export type InstallEvent = 'open' | 'notNow' | 'dismissed' | 'never' | 'installed' | 'offered';

export interface Device {
  phoneOrTablet: boolean;
  /** The app runs standalone right now. */
  installed: boolean;
  /** No-account mode (W-15). */
  noAccount: boolean;
}

export const MAX_OPENS = 999;
export const INVITE_FROM_OPEN = 3;
export const WAIT_DAYS = 14;

export const FRESH_STATE: InstallState = { opens: 0, notNow: null, never: false, installed: false };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function utcMidnight(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`), counted between UTC midnights so DST never shifts it. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcMidnight(to) - utcMidnight(from)) / DAY_MS);
}

/** A local calendar date as `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function nextState(current: InstallState, event: InstallEvent, today: string): InstallState {
  switch (event) {
    case 'open':
      return { ...current, opens: Math.min(MAX_OPENS, current.opens + 1) };
    case 'notNow':
    case 'dismissed':
      return { ...current, notNow: today };
    case 'never':
      return { ...current, never: true };
    case 'installed':
      return { ...current, installed: true };
    case 'offered':
      return { ...current, installed: false };
  }
}

export function isDue(current: InstallState, device: Device, today: string): boolean {
  if (!device.phoneOrTablet || device.installed || current.installed || current.never) return false;
  if (current.opens < (device.noAccount ? 1 : INVITE_FROM_OPEN)) return false;
  // A clock set back gives a negative difference, which keeps the wait.
  if (current.notNow !== null && daysBetween(current.notNow, today) < WAIT_DAYS) return false;
  return true;
}

/** The stored string as a state. Anything unreadable or unknown (a `v` other than 1 included) is a fresh state. */
export function parseStored(raw: string | null): InstallState {
  if (!raw) return { ...FRESH_STATE };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ...FRESH_STATE };
    const o = v as Record<string, unknown>;
    const { opens, notNow, never, installed } = o;
    if (
      o.v !== 1 ||
      typeof opens !== 'number' ||
      !Number.isInteger(opens) ||
      opens < 0 ||
      opens > MAX_OPENS ||
      !(notNow === null || (typeof notNow === 'string' && DAY.test(notNow))) ||
      typeof never !== 'boolean' ||
      typeof installed !== 'boolean'
    ) {
      return { ...FRESH_STATE };
    }
    return { opens, notNow, never, installed };
  } catch {
    return { ...FRESH_STATE };
  }
}

/** The string the store writes. */
export function serialize(current: InstallState): string {
  return JSON.stringify({ v: 1, ...current });
}
