import { describe, expect, it } from 'vitest';
import { conditionKindLabel } from './condition-kind';

describe('conditionKindLabel', () => {
  it('names the known kinds', () => {
    expect(conditionKindLabel('allergy')).toBe('Allergy');
    expect(conditionKindLabel('chronic')).toBe('Chronic condition');
  });

  it('reads a kind the bundle does not know as Other', () => {
    expect(conditionKindLabel('somethingNew')).toBe('Other');
    expect(conditionKindLabel(undefined)).toBe('Other');
  });
});
