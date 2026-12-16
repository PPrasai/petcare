// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { durationMs, parseDuration, rootToken } from './duration';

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

describe('rootToken (DEF-076)', () => {
  it('reads a stylesheet token from the computed style once, not in every exit', () => {
    const real = window.getComputedStyle.bind(window);
    const reads = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return {
        getPropertyValue: (name: string) =>
          name === '--dur-kept' ? ' .2s ' : style.getPropertyValue(name),
      } as CSSStyleDeclaration;
    });
    try {
      expect(rootToken('--dur-kept')).toBe('.2s');
      expect(durationMs('--dur-kept', 1)).toBe(200);
      expect(durationMs('--dur-kept', 1)).toBe(200);
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
    }
  });

  it('keeps nothing read before the stylesheet has the token', () => {
    const reads = vi.spyOn(window, 'getComputedStyle');
    try {
      expect(rootToken('--dur-not-yet')).toBe('');
      expect(rootToken('--dur-not-yet')).toBe('');
      expect(reads).toHaveBeenCalledTimes(2);
    } finally {
      reads.mockRestore();
    }
  });

  it('reads a value set on the root element itself, which wins over a kept one', () => {
    const real = window.getComputedStyle.bind(window);
    const reads = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return {
        getPropertyValue: (name: string) =>
          name === '--dur-own' ? '160ms' : style.getPropertyValue(name),
      } as CSSStyleDeclaration;
    });
    try {
      expect(durationMs('--dur-own', 1)).toBe(160);
      document.documentElement.style.setProperty('--dur-own', '.3s');
      expect(durationMs('--dur-own', 1)).toBe(300);
      document.documentElement.style.removeProperty('--dur-own');
      expect(durationMs('--dur-own', 1)).toBe(160);
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
    }
  });

  it('reads every token again when reduced motion changes', async () => {
    vi.resetModules();
    const listeners: (() => void)[] = [];
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
    }));
    let value = '240ms';
    const real = window.getComputedStyle.bind(window);
    const reads = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      return {
        getPropertyValue: (name: string) =>
          name === '--dur-motion' ? value : style.getPropertyValue(name),
      } as CSSStyleDeclaration;
    });
    try {
      const fresh = await import('./duration');
      expect(fresh.durationMs('--dur-motion', 1)).toBe(240);
      value = '0ms';
      expect(fresh.durationMs('--dur-motion', 1)).toBe(240);
      listeners.forEach((fn) => fn());
      expect(fresh.durationMs('--dur-motion', 1)).toBe(0);
      expect(reads).toHaveBeenCalledTimes(2);
    } finally {
      reads.mockRestore();
      vi.unstubAllGlobals();
    }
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
