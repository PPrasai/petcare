import { describe, expect, it } from 'vitest';
import { isApple, isPhoneOrTablet, isStandalone, type PlatformEnv } from './platform';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36';

/** A `matchMedia` that matches only the queries listed. */
const media =
  (...on: string[]) =>
  (query: string) => ({ matches: on.includes(query) });

const env = (partial: Partial<PlatformEnv>): PlatformEnv => ({
  userAgent: '',
  maxTouchPoints: 0,
  matchMedia: media(),
  standalone: undefined,
  ...partial,
});

describe('platform helpers (AC-265)', () => {
  it('an iPad with a desktop user agent and 5 touch points is Apple and a tablet', () => {
    const e = env({ userAgent: MAC_UA, maxTouchPoints: 5 });
    expect(isApple(e)).toBe(true);
    expect(isPhoneOrTablet(e)).toBe(true);
  });

  it('a Mac with 0 touch points is a desktop', () => {
    const e = env({ userAgent: MAC_UA, maxTouchPoints: 0 });
    expect(isApple(e)).toBe(false);
    expect(isPhoneOrTablet(e)).toBe(false);
  });

  it('an iPhone, iPad or iPod user agent is Apple', () => {
    for (const ua of ['iPhone', 'iPad', 'iPod']) {
      expect(isApple(env({ userAgent: `Mozilla/5.0 (${ua}; CPU OS 17_0)` }))).toBe(true);
    }
    expect(isApple(env({ userAgent: IPHONE_UA }))).toBe(true);
  });

  it('an iPhone with touch is a phone; a coarse pointer is a phone or tablet', () => {
    expect(isPhoneOrTablet(env({ userAgent: IPHONE_UA, maxTouchPoints: 5 }))).toBe(true);
    expect(
      isPhoneOrTablet(env({ userAgent: ANDROID_UA, matchMedia: media('(pointer: coarse)') })),
    ).toBe(true);
  });

  it('a Windows desktop with a fine pointer is not a phone or tablet', () => {
    expect(isApple(env({ userAgent: WINDOWS_UA }))).toBe(false);
    expect(isPhoneOrTablet(env({ userAgent: WINDOWS_UA }))).toBe(false);
  });

  it('without matchMedia (Node) nothing throws and a desktop stays a desktop', () => {
    const e = env({ userAgent: WINDOWS_UA, matchMedia: undefined });
    expect(isPhoneOrTablet(e)).toBe(false);
    expect(isStandalone(e)).toBe(false);
  });

  it('display-mode standalone is installed', () => {
    expect(isStandalone(env({ matchMedia: media('(display-mode: standalone)') }))).toBe(true);
    expect(isStandalone(env({ matchMedia: media('(display-mode: browser)') }))).toBe(false);
  });

  it('navigator.standalone is installed, and false or missing is not', () => {
    expect(isStandalone(env({ standalone: true }))).toBe(true);
    expect(isStandalone(env({ standalone: false }))).toBe(false);
    expect(isStandalone(env({ standalone: undefined }))).toBe(false);
  });

  it('a matchMedia that throws is read as not matching', () => {
    const throwing = () => {
      throw new Error('no');
    };
    expect(isStandalone(env({ matchMedia: throwing }))).toBe(false);
    expect(isPhoneOrTablet(env({ matchMedia: throwing }))).toBe(false);
  });
});
