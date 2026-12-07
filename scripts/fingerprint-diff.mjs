#!/usr/bin/env node
// QA-45 (SPEC-petcare-003 5.9.1): compares e2e/support/layout-fingerprint.json with the file at
// <base-ref> (a git ref, or a path to a fingerprint file) and prints the state ids changed, added
// and removed. With --expect it exits 1 when the union of those ids differs from the list.
//   node scripts/fingerprint-diff.mjs <base-ref> [--expect id,id,...] [--current <file>]
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const REL = 'e2e/support/layout-fingerprint.json';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  const [value] = args.splice(at, 2).slice(1);
  return value ?? '';
};
const expectArg = option('--expect');
const currentFile = option('--current') ?? join(root, REL);
const [ref] = args;
if (!ref) {
  console.error('usage: node scripts/fingerprint-diff.mjs <base-ref> [--expect id,id,...]');
  process.exit(2);
}

const load = (text) => JSON.parse(text);
// A git ref that happens to match a folder (a folder named "main") is not a file.
const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
const before = load(
  isFile(ref)
    ? readFileSync(ref, 'utf8')
    : execFileSync('git', ['show', `${ref}:${REL}`], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
      }),
);
const after = load(readFileSync(currentFile, 'utf8'));

/** The state id of a "S-01 x@390x844" cell key. */
const idOf = (key) => key.slice(0, key.lastIndexOf('@'));
const cells = (map) => {
  const out = new Map();
  for (const [key, lines] of Object.entries(map)) {
    const id = idOf(key);
    out.set(id, { ...(out.get(id) ?? {}), [key]: JSON.stringify(lines) });
  }
  return out;
};
/** Same set of cell keys and an equal value in each, whatever the key order. */
const sameCells = (a, b) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && a[k] === b[k]);
};
const was = cells(before);
const now = cells(after);

const added = [];
const removed = [];
const changed = [];
for (const [id, cellsNow] of now) {
  const cellsWas = was.get(id);
  if (!cellsWas) added.push(id);
  else if (!sameCells(cellsWas, cellsNow)) changed.push(id);
}
for (const id of was.keys()) if (!now.has(id)) removed.push(id);

console.log(`changed: ${changed.join(', ') || '(none)'}`);
console.log(`added: ${added.join(', ') || '(none)'}`);
console.log(`removed: ${removed.join(', ') || '(none)'}`);

if (expectArg !== undefined) {
  const wanted = new Set(
    expectArg
      .split(/,(?! )/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const got = new Set([...changed, ...added, ...removed]);
  const unexpected = [...got].filter((id) => !wanted.has(id));
  const missing = [...wanted].filter((id) => !got.has(id));
  if (unexpected.length || missing.length) {
    if (unexpected.length) console.error(`not in --expect: ${unexpected.join(', ')}`);
    if (missing.length) console.error(`in --expect but unchanged: ${missing.join(', ')}`);
    process.exit(1);
  }
}
