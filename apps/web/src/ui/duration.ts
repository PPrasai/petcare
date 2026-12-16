/** The page's own token values, read once each: only reduced motion changes them (tokens.css). */
const kept = new Map<string, string>();
let watching = false;

/** Reduced motion turned on or off: every duration token changes, so each is read again. */
function watchMotion(): void {
  if (watching) return;
  watching = true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  window
    .matchMedia('(prefers-reduced-motion: reduce)')
    ?.addEventListener?.('change', () => kept.clear());
}

/**
 * A custom property of the page's root (`--dur-2`, `--ease-out`), trimmed, or `''` where there is
 * none. A value set on the root element itself is read from it; a stylesheet value is read once and
 * kept, because `getComputedStyle` right after a commit forces a style recalculation in the middle of
 * the frame, and exits read these tokens in exactly that moment (DEF-076, QA-80).
 */
export function rootToken(name: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return '';
  const root = document.documentElement;
  const own = root.style.getPropertyValue(name).trim();
  if (own !== '') return own;
  const known = kept.get(name);
  if (known !== undefined) return known;
  const value = getComputedStyle(root).getPropertyValue(name).trim();
  // Nothing is kept before the stylesheet has it, so a read that came too early is not final.
  if (value !== '') {
    kept.set(name, value);
    watchMotion();
  }
  return value;
}

/**
 * A duration token of the page (`--dur-2`, `--dur-3`) in milliseconds, or `fallback` where there is
 * no style or no value. The built stylesheet is minified, and the minifier writes `160ms` as `.16s`:
 * a plain `parseFloat` read 0.16 and cut every timer counted from a token to almost nothing (QA-80).
 * With `el`, the token as that element sees it (read each time); without, the root's (`rootToken`).
 */
export function durationMs(name: string, fallback: number, el?: Element): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const raw = el ? getComputedStyle(el).getPropertyValue(name).trim() : rootToken(name);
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
