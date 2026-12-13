// node --test scripts/check-motion-css.test.mjs (SPEC-petcare-003 5.12.1 M1-4, SPEC-petcare-004 5.7.6, QA-81)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-motion-css.mjs', import.meta.url));
const fixtures = fileURLToPath(new URL('./fixtures/motion-css/', import.meta.url));

/** Runs the lint on the given files (or on apps/web/src with no argument). */
const run = (...files) =>
  spawnSync(process.execPath, [script, ...files.map((f) => fixtures + f)], { encoding: 'utf8' });

test('M1-4: the lint passes the source and fails each bad fixture', () => {
  const source = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(source.status, 0, source.stdout + source.stderr);

  // The four fixtures of M1-4: height 1s, all, a layout keyframe property, a literal duration.
  for (const file of [
    'bad-height.css',
    'bad-all.css',
    'bad-keyframe.css',
    'bad-literal-duration.css',
  ]) {
    const r = run(file);
    assert.notEqual(r.status, 0, `${file} should fail`);
    assert.match(r.stdout + r.stderr, new RegExp(file.replace('.', String.raw`\.`)));
  }

  // none, allow-discrete, @starting-style, tokens, and each named exception pass.
  for (const file of [
    'ok-none.css',
    'ok-discrete.css',
    'ok-starting-style.css',
    'ok-tokens.css',
    'exception-sidebar.css',
    'exception-spin.css',
  ]) {
    const r = run(file);
    assert.equal(r.status, 0, `${file} should pass: ${r.stdout}${r.stderr}`);
  }
});

test('an exception matches by selector and value, so a near miss still fails', () => {
  for (const file of [
    'bad-sidebar-other-selector.css',
    'bad-spin-other-value.css',
    'bad-easing-keyword.css',
    'bad-animation-duration.css',
    'bad-transition-property.css',
  ]) {
    assert.notEqual(run(file).status, 0, `${file} should fail`);
  }
});

test('every fixture is named for its verdict', () => {
  for (const name of readdirSync(fixtures)) {
    assert.match(name, /^(bad|ok|exception)-.+\.css$/, name);
    const r = run(name);
    assert.equal(r.status === 0, !name.startsWith('bad-'), `${name}: ${r.stdout}`);
  }
});
