import { z } from 'zod';

/** Per-user display and notification preferences (CON-petcare-001 `Preferences`). */
const lead = (max: number) => z.number().int().min(0).max(max);

export const PUSH_TYPES = [
  'vaccination',
  'medication',
  'careRoutine',
  'reminder',
  'vetVisit',
] as const;

/** The device's or account's theme mode (CON-petcare-001 v0.5.0 I-13). `time` is the default. */
export const THEME_MODES = ['time', 'system', 'light', 'dawn', 'dusk', 'dark'] as const;

export const preferencesSchema = z.strictObject({
  weightUnit: z.enum(['kg', 'lb']),
  lengthUnit: z.enum(['cm', 'in']),
  temperatureUnit: z.enum(['c', 'f']),
  timeZone: z.string().min(1).max(64),
  dateFormat: z.enum(['iso', 'dmy', 'mdy']),
  currency: z.string().regex(/^[A-Z]{3}$/),
  theme: z.enum(THEME_MODES),
  leadMinutes: z.strictObject({
    vaccination: lead(43200),
    medication: lead(1440),
    careRoutine: lead(1440),
    reminder: lead(43200),
    vetVisit: lead(43200),
  }),
  pushEnabled: z.boolean(),
  pushTypes: z
    .array(z.enum(PUSH_TYPES))
    .refine((a) => new Set(a).size === a.length, 'must be unique'),
});
export type Preferences = z.infer<typeof preferencesSchema>;

/** What a new user gets (matches the DDL defaults in CON-petcare-002). */
export const DEFAULT_PREFERENCES: Preferences = {
  weightUnit: 'kg',
  lengthUnit: 'cm',
  temperatureUnit: 'c',
  timeZone: 'UTC',
  dateFormat: 'iso',
  currency: 'USD',
  theme: 'time',
  leadMinutes: { vaccination: 10080, medication: 0, careRoutine: 0, reminder: 0, vetVisit: 1440 },
  pushEnabled: true,
  pushTypes: [...PUSH_TYPES],
};

const clone = (p: Preferences): Preferences => ({
  ...p,
  leadMinutes: { ...p.leadMinutes },
  pushTypes: [...p.pushTypes],
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Tolerant read (SPEC-petcare-003 5.11.2): each field is read on its own and never returns null.
 * A valid field is kept; an invalid or missing one takes its default and is named in `unread`;
 * `pushTypes` keeps its known members in order; each `leadMinutes` key is read on its own;
 * an unknown top-level key is dropped (and named). A non-object gives the defaults, all unread.
 * The server's write path stays strict (`preferencesSchema`).
 */
export function readPreferences(raw: unknown): { preferences: Preferences; unread: string[] } {
  const preferences = clone(DEFAULT_PREFERENCES);
  const keys = Object.keys(DEFAULT_PREFERENCES);
  if (!isRecord(raw)) return { preferences, unread: [...keys] };
  const unread: string[] = [];
  const shape = preferencesSchema.shape;
  const target = preferences as Record<string, unknown>;
  for (const key of keys as (keyof Preferences)[]) {
    if (key === 'leadMinutes' || key === 'pushTypes') continue;
    const parsed = shape[key].safeParse(raw[key]);
    if (parsed.success) target[key] = parsed.data;
    else unread.push(key);
  }
  const lead = raw.leadMinutes;
  if (isRecord(lead)) {
    let clean = Object.keys(lead).length === Object.keys(preferences.leadMinutes).length;
    for (const k of Object.keys(preferences.leadMinutes) as (keyof Preferences['leadMinutes'])[]) {
      const parsed = shape.leadMinutes.shape[k].safeParse(lead[k]);
      if (parsed.success) preferences.leadMinutes[k] = parsed.data;
      else clean = false;
    }
    if (!clean || Object.keys(lead).some((k) => !(k in preferences.leadMinutes)))
      unread.push('leadMinutes');
  } else unread.push('leadMinutes');
  if (Array.isArray(raw.pushTypes)) {
    const known = raw.pushTypes.filter(
      (t, i, all): t is (typeof PUSH_TYPES)[number] =>
        (PUSH_TYPES as readonly unknown[]).includes(t) && all.indexOf(t) === i,
    );
    preferences.pushTypes = known;
    if (known.length !== raw.pushTypes.length) unread.push('pushTypes');
  } else unread.push('pushTypes');
  for (const k of Object.keys(raw)) if (!keys.includes(k)) unread.push(k);
  return { preferences, unread };
}

/** True when `tz` is an IANA zone this runtime knows. */
export function isKnownTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
