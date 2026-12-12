import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, preferencesSchema, readPreferences } from '../src';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const MODES = ['time', 'system', 'light', 'dawn', 'dusk', 'dark'] as const;

describe('preferences (CON-petcare-001 v0.5.0 I-13, SPEC-petcare-003 5.11.2)', () => {
  it('T1-2: the six modes are accepted, sepia and Dusk are rejected, the default is time, and readPreferences never returns null', () => {
    for (const theme of MODES) {
      expect(preferencesSchema.safeParse({ ...DEFAULT_PREFERENCES, theme }).success, theme).toBe(
        true,
      );
    }
    for (const theme of ['sepia', 'Dusk', '']) {
      expect(preferencesSchema.safeParse({ ...DEFAULT_PREFERENCES, theme }).success, theme).toBe(
        false,
      );
    }
    expect(DEFAULT_PREFERENCES.theme).toBe('time');
    for (const raw of [null, undefined, 3, 'x', [], {}]) {
      const r = readPreferences(raw);
      expect(r).not.toBeNull();
      expect(preferencesSchema.safeParse(r.preferences).success).toBe(true);
    }
  });

  it('readPreferences keeps a fully valid object and reports nothing unread', () => {
    const raw = { ...clone(DEFAULT_PREFERENCES), theme: 'dusk', weightUnit: 'lb' };
    const r = readPreferences(raw);
    expect(r.preferences).toEqual(raw);
    expect(r.unread).toEqual([]);
  });

  it('defaults each invalid field on its own and names it in unread', () => {
    const raw = {
      ...clone(DEFAULT_PREFERENCES),
      theme: 'sepia',
      dateFormat: 'ymd',
      currency: 'lb',
    };
    raw.weightUnit = 'lb';
    const r = readPreferences(raw);
    expect(r.preferences.theme).toBe('time');
    expect(r.preferences.dateFormat).toBe('iso');
    expect(r.preferences.currency).toBe('USD');
    expect(r.preferences.weightUnit).toBe('lb');
    expect([...r.unread].sort()).toEqual(['currency', 'dateFormat', 'theme']);
  });

  it('a missing field takes its default and is unread', () => {
    const raw: Record<string, unknown> = clone(DEFAULT_PREFERENCES);
    delete raw.lengthUnit;
    const r = readPreferences(raw);
    expect(r.preferences.lengthUnit).toBe('cm');
    expect(r.unread).toEqual(['lengthUnit']);
  });

  it('pushTypes keeps its known members in order and drops the others', () => {
    const r = readPreferences({
      ...clone(DEFAULT_PREFERENCES),
      pushTypes: ['vetVisit', 'sepia', 'vaccination', 42],
    });
    expect(r.preferences.pushTypes).toEqual(['vetVisit', 'vaccination']);
    expect(r.unread).toEqual(['pushTypes']);
  });

  it('an unknown leadMinutes key defaults on its own and the valid keys are kept', () => {
    const r = readPreferences({
      ...clone(DEFAULT_PREFERENCES),
      leadMinutes: { vaccination: 60, medication: -1, careRoutine: 5, reminder: 'x', walk: 3 },
    });
    expect(r.preferences.leadMinutes).toEqual({
      vaccination: 60,
      medication: 0,
      careRoutine: 5,
      reminder: 0,
      vetVisit: 1440,
    });
    expect(r.unread).toEqual(['leadMinutes']);
  });

  it('an extra top-level key is dropped and named', () => {
    const r = readPreferences({ ...clone(DEFAULT_PREFERENCES), accent: 'red' });
    expect(r.preferences).toEqual(DEFAULT_PREFERENCES);
    expect(Object.keys(r.preferences)).not.toContain('accent');
    expect(r.unread).toEqual(['accent']);
  });

  it('a non-object gives the defaults with every field unread', () => {
    for (const raw of [null, undefined, 7, 'x', ['theme']]) {
      const r = readPreferences(raw);
      expect(r.preferences).toEqual(DEFAULT_PREFERENCES);
      expect([...r.unread].sort()).toEqual(Object.keys(DEFAULT_PREFERENCES).sort());
    }
  });

  it('the returned defaults are not shared with DEFAULT_PREFERENCES', () => {
    const r = readPreferences(null);
    r.preferences.pushTypes.push('reminder');
    r.preferences.leadMinutes.reminder = 9;
    expect(DEFAULT_PREFERENCES.leadMinutes.reminder).toBe(0);
    expect(DEFAULT_PREFERENCES.pushTypes).toHaveLength(5);
  });
});
