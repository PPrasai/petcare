import { describe, expect, it } from 'vitest';
import { en } from './en';

describe('en messages', () => {
  // A character lost to a wrong encoding is saved as U+FFFD and shows as "?" in a diamond.
  it('holds no replacement characters', () => {
    const broken = Object.entries(en)
      .filter(([, text]) => String(text).includes('�'))
      .map(([key]) => key);
    expect(broken).toEqual([]);
  });

  it('writes temperature units with a degree sign', () => {
    expect(en['unit.c']).toBe('Celsius (°C)');
    expect(en['unit.f']).toBe('Fahrenheit (°F)');
  });
});
