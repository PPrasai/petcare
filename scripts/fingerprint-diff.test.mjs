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

// --allow / --require (IF-026, IF-030; SPEC-petcare-003 5.9.1 v0.10.0)
test('--allow passes when every changed, added and removed id is listed, and notes a listed unchanged one', () => {
  const r = run('--allow', 'S-01,S-03,S-04,S-02');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /S-02: unchanged \(allowed\)|unchanged \(allowed\).*S-02/);
});

test('--allow fails on a changed, added or removed id that is not listed', () => {
  const r = run('--allow', 'S-01,S-04');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /S-03/);
  assert.equal(run('--allow', 'S-03,S-04').status, 1);
});

test('--require fails when a required id is not added or changed, and passes when it is', () => {
  const r = run('--require', 'S-01,S-02');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /S-02/);
  assert.equal(run('--require', 'S-01,S-04').status, 0);
});

test('--expect cannot be combined with --allow or --require (exit 2)', () => {
  for (const flag of ['--allow', '--require']) {
    const r = run('--expect', 'S-01', flag, 'S-01');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--expect/);
  }
});

test('a name holding ", " passes through --require and --allow as one id', () => {
  const b = write('b2.json', {
    'S-44 condition@390x844': ['a'],
    'S-44 symptom@390x844': ['a'],
    'S-09, x@390x844': ['a'],
  });
  const n = write('n2.json', {
    'S-44 condition@390x844': ['a'],
    'S-44 symptom@390x844': ['a'],
    'S-09, x@390x844': ['b'],
    'S-50@390x844': ['a'],
  });
  const r = spawnSync(
    'node',
    [
      script,
      b,
      '--current',
      n,
      '--require',
      'S-09, x,S-50',
      '--allow',
      'S-09, x,S-50,S-44 condition',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(
    r.stdout,
    /S-44 condition.*unchanged \(allowed\)|unchanged \(allowed\).*S-44 condition/,
  );
  const bad = spawnSync('node', [script, b, '--current', n, '--allow', 'S-09,x,S-50'], {
    encoding: 'utf8',
  });
  assert.equal(bad.status, 1);
});
