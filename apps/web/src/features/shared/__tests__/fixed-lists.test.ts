import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// QA-67 (SPEC-petcare-003 5.10.6 S5-4, 5.11.4 T3-1): a fixed list is a SegmentedControl or a Picker, never a
// native select. No exception is left.

const FEATURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sources(path);
    return e.name.endsWith('.tsx') ? [path] : [];
  });
}

describe('fixed lists', () => {
  it('T3-1: no native select is left in features', () => {
    const left = sources(FEATURES)
      .filter((file) => /<SelectField|<select/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(FEATURES, file).split(sep).join('/'))
      .sort();
    // On failure the message lists every file that still holds one.
    expect(left, `still holding a native select: ${left.join(', ')}`).toEqual([]);
  });
});
