/** The coarse device of a scan: the only thing kept from a User-Agent (CON-petcare-003 2.7.2). */
export type DeviceClass = 'android' | 'iphone' | 'ipad' | 'desktop' | 'other';

/**
 * The rules apply in this order. An iPad that reports itself as a Macintosh counts as desktop;
 * the User-Agent alone cannot tell them apart, and nothing else of the visitor is read.
 */
const RULES: [RegExp, DeviceClass][] = [
  [/iPad/, 'ipad'],
  [/iPhone/, 'iphone'],
  [/Android/, 'android'],
  [/Windows|Macintosh|X11|Linux|CrOS/, 'desktop'],
];

export function deviceClass(userAgent: string | undefined | null): DeviceClass {
  if (!userAgent) return 'other';
  return RULES.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'other';
}
