// node --test scripts/fingerprint-diff.test.mjs (SPEC-petcare-003 5.9.1)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./fingerprint-diff.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'fpdiff-'));
const write = (name, data) => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(data));
  return path;
};
const base = write('base.json', {
  'S-01@390x844': ['main'],
  'S-01@820x1180': ['main'],
  'S-02@390x844': ['main', '  p'],
  'S-03@390x844': ['main'],
});
const now = write('now.json', {
  'S-01@390x844': ['main'],
  'S-01@820x1180': ['main', '  div'], // changed (one cell is enough)
  'S-02@390x844': ['main', '  p'],
  'S-04@390x844': ['main'], // added; S-03 is removed
});
const run = (...args) =>
  spawnSync('node', [script, base, '--current', now, ...args], { encoding: 'utf8' });

test('prints the changed, added and removed state ids', () => {
  const r = run();
  assert.equal(r.status, 0);
  assert.match(r.stdout, /changed: S-01/);
  assert.match(r.stdout, /added: S-04/);
  assert.match(r.stdout, /removed: S-03/);
});

test('--expect passes when the union of changed, added and removed ids is the list', () => {
  assert.equal(run('--expect', 'S-01,S-03,S-04').status, 0);
});

test('--expect fails when a listed id did not change', () => {
  assert.equal(run('--expect', 'S-01,S-02,S-03,S-04').status, 1);
});

test('--expect fails on a changed id that is not listed', () => {
  assert.equal(run('--expect', 'S-03,S-04').status, 1);
});

test('--expect fails on a removed id that is not listed', () => {
  assert.equal(run('--expect', 'S-01,S-04').status, 1);
});

test("--expect '' passes only when nothing changed", () => {
  assert.equal(run('--expect', '').status, 1);
  const same = spawnSync('node', [script, base, '--current', base, '--expect', ''], {
    encoding: 'utf8',
  });
  assert.equal(same.status, 0);
});

test('a reordered but equal file reports no change', () => {
  const reordered = write('reordered.json', {
    'S-03@390x844': ['main'],
    'S-02@390x844': ['main', '  p'],
    'S-01@820x1180': ['main'],
    'S-01@390x844': ['main'],
  });
  const r = spawnSync('node', [script, base, '--current', reordered, '--expect', ''], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a git ref that matches a folder is read from git, not as a file', () => {
  const work = join(dir, 'refdir');
  mkdirSync(join(work, 'HEAD'), { recursive: true });
  // Compare HEAD with its own copy: the result does not depend on the branch, and HEAD exists in
  // CI's shallow checkout, where no local `main` does.
  const atHead = spawnSync('git', ['show', 'HEAD:e2e/support/layout-fingerprint.json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).stdout;
  assert.ok(atHead.length > 0, 'git show HEAD: returned nothing');
  const current = join(dir, 'at-head.json');
  writeFileSync(current, atHead);
  const r = spawnSync('node', [script, 'HEAD', '--current', current, '--expect', ''], {
    encoding: 'utf8',
    cwd: work,
  });
  assert.doesNotMatch(r.stderr, /EISDIR/);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
