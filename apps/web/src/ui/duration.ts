/**
 * A duration token of the page (`--dur-2`, `--dur-3`) in milliseconds, or `fallback` where there is
 * no style or no value. The built stylesheet is minified, and the minifier writes `160ms` as `.16s`:
 * a plain `parseFloat` read 0.16 and cut every timer counted from a token to almost nothing (QA-80).
 */
export function durationMs(name: string, fallback: number, el?: Element): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const raw = getComputedStyle(el ?? document.documentElement)
    .getPropertyValue(name)
    .trim();
  return parseDuration(raw) ?? fallback;
}

/** `160ms`, `.16s` or a bare number (ms) in milliseconds; anything else is `undefined`. */
export function parseDuration(raw: string): number | undefined {
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return undefined;
  const unit = raw.trim().toLowerCase();
  if (unit.endsWith('ms')) return n;
  if (unit.endsWith('s')) return n * 1000;
  return n;
}
