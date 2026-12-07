import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// QA-67 (SPEC-petcare-003 5.10.6 S5-4): a fixed list is a SegmentedControl or a Picker, never a native
// select. The theme select in PreferencesPanel.tsx is the one exception until PR 3 slice T3 removes it.

const FEATURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWED = ['settings/PreferencesPanel.tsx'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sources(path);
    return e.name.endsWith('.tsx') ? [path] : [];
  });
}

describe('S5-4 fixed lists', () => {
  it('S5-4: no native select is left in features except the theme select', () => {
    const left = sources(FEATURES)
      .filter((file) => /<SelectField|<select/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(FEATURES, file).split(sep).join('/'))
      .filter((file) => !ALLOWED.includes(file))
      .sort();
    // On failure the message lists every file that still holds one.
    expect(left, `still holding a native select: ${left.join(', ')}`).toEqual([]);
  });
});
