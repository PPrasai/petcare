// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { durationMs, parseDuration } from './duration';

describe('parseDuration', () => {
  it('reads milliseconds and the minified seconds form alike', () => {
    expect(parseDuration('160ms')).toBe(160);
    expect(parseDuration('.16s')).toBe(160);
    expect(parseDuration('0.24s')).toBe(240);
    expect(parseDuration('0s')).toBe(0);
    expect(parseDuration('90')).toBe(90);
  });

  it('gives nothing for an empty or unknown value', () => {
    expect(parseDuration('')).toBeUndefined();
    expect(parseDuration('fast')).toBeUndefined();
  });
});

describe('durationMs', () => {
  it('reads a token of the page in milliseconds, or the fallback', () => {
    document.documentElement.style.setProperty('--dur-test', '.28s');
    expect(durationMs('--dur-test', 1)).toBe(280);
    expect(durationMs('--dur-missing', 240)).toBe(240);
    document.documentElement.style.removeProperty('--dur-test');
  });
});
