import { describe, expect, it, vi } from 'vitest';
import type { MessageKey } from './en';
import { t } from './t';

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
