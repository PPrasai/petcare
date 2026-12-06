import { describe, expect, it, vi } from 'vitest';
import type { MessageKey } from './en';
import { en } from './en';
import type { PluralBase } from './t';
import { t, tn } from './t';

describe('t', () => {
  it('fills placeholders', () => {
    expect(t('condition.resolveLabel', { name: 'Asthma' })).toBe('Mark resolved: Asthma');
  });

  it('returns the key for a key the bundle does not have, and does not throw', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(t('condition.kind.nonsense' as MessageKey)).toBe('condition.kind.nonsense');
    warn.mockRestore();
  });
});

describe('tn', () => {
  it('picks the singular at 1 and the other form at 0 and 2', () => {
    expect(tn('condition.symptomCount', 1)).toBe('1 symptom');
    expect(tn('condition.symptomCount', 0)).toBe('0 symptoms');
    expect(tn('condition.symptomCount', 2)).toBe('2 symptoms');
  });

  it('passes count and the other vars to the message', () => {
    expect(tn('reminder.when.everyN', 3, { time: '9:00' })).toBe('Every 3 days at 9:00');
    expect(tn('reminder.when.everyN', 1, { time: '9:00' })).toBe('Every day at 9:00');
  });

  it('falls back to the other form when the one form is missing', () => {
    const messages = en as Record<string, string>;
    messages['test.onlyOther.other'] = '{count} things';
    try {
      expect(tn('test.onlyOther' as PluralBase, 1)).toBe('1 things');
    } finally {
      delete messages['test.onlyOther.other'];
    }
  });

  it('returns the other-form key when the bundle has no form of it, and does not throw', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(tn('test.nothing' as PluralBase, 2)).toBe('test.nothing.other');
    warn.mockRestore();
  });
});
