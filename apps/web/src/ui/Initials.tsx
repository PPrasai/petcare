import type { CSSProperties } from 'react';
import { SWATCHES, hashOf } from './avatar/illustrations';

/**
 * A round monogram: the first letters of the first two words, in a colour taken from `seed`. A part in
 * brackets ("Alex (demo)") is left out, and so are marks: each word gives its first letter or digit,
 * and a word with none gives nothing (DEF-016).
 */
export function Initials({ name, seed }: { name: string; seed: string }) {
  const letters = name
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('');
  const swatch = SWATCHES[hashOf(seed) % SWATCHES.length];
  return (
    <span className="ini" aria-hidden="true" style={{ '--c': swatch?.fill } as CSSProperties}>
      {letters}
    </span>
  );
}
