import { describe, expect, it } from 'vitest';
import { deviceClass } from './device-class';

// CON-petcare-003 I-22 (unit half): the device class table of section 2.7.2, in its order.
const CASES: [string | undefined, string][] = [
  [
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    'ipad',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    'iphone',
  ],
  [
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
    'android',
  ],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
    'desktop',
  ],
  // An iPad in desktop mode reports a Macintosh: desktop, by the rule order.
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    'desktop',
  ],
  ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0', 'desktop'],
  [
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
    'desktop',
  ],
  ['curl/8.7.1', 'other'],
  ['', 'other'],
  [undefined, 'other'],
];

describe('device class (I-22)', () => {
  it.each(CASES)('%s → %s', (userAgent, expected) => {
    expect(deviceClass(userAgent)).toBe(expected);
  });
});
