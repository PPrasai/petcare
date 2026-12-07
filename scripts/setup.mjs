// node scripts/setup.mjs: one setup for Windows, macOS and Linux.
// Checks Node, pnpm and Docker, copies the example env file, installs packages and git hooks.
// Flags: --check (report only, change nothing), --help.
import { existsSync, copyFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));

if (args.has('--help') || args.has('-h')) {
  console.log(`Usage: node scripts/setup.mjs [--check] [--help]

Sets up a local PetCare checkout. Safe to run again.

  1. Checks Node, pnpm and Docker.
  2. Copies .env.example to apps/api/.env if that file is missing (no secrets are written).
  3. Runs pnpm install.
  4. Installs the git hooks (scripts/install-hooks.mjs).
  5. Prints the next commands.

  --check   Only report what is missing. Changes nothing.
  --help    Show this text.

Exit code is 1 when Node or pnpm is missing or too old. Docker is a warning only.`);
  process.exit(0);
}

const checkOnly = args.has('--check');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const needNode = Number((pkg.engines?.node ?? '>=24').match(/\d+/)?.[0] ?? 24);
const needPnpm = Number((pkg.packageManager ?? 'pnpm@9').match(/pnpm@(\d+)/)?.[1] ?? 9);

let failed = false;
const ok = (m) => console.log(`  ok    ${m}`);
const warn = (m) => console.log(`  warn  ${m}`);
const bad = (m) => {
  failed = true;
  console.log(`  FAIL  ${m}`);
};
// shell: true lets Windows find pnpm.cmd. The arguments are fixed strings, never user input.
const run = (cmd, a, opts = {}) =>
  spawnSync(cmd, a, { cwd: root, encoding: 'utf8', shell: true, ...opts });

console.log(`PetCare setup${checkOnly ? ' (check only)' : ''}\n`);

// Node
const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor >= needNode) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node} is too old. Install Node ${needNode}+: https://nodejs.org`);

// pnpm
const pnpmVersion = () => {
  const r = run('pnpm', ['--version']);
  return r.status === 0 ? r.stdout.trim() : null;
};
let pnpm = pnpmVersion();
if (!pnpm) {
  if (checkOnly) {
    bad('pnpm is not installed. Run `corepack enable` (ships with Node), then run this again.');
  } else {
    console.log('  pnpm not found; running `corepack enable` ...');
    run('corepack', ['enable'], { stdio: 'inherit' });
    pnpm = pnpmVersion();
    if (pnpm) ok(`pnpm ${pnpm} (enabled through corepack)`);
    else bad('pnpm is still missing. Try `npm install -g pnpm`, then run this again.');
  }
} else if (Number(pnpm.split('.')[0]) >= needPnpm) {
  ok(`pnpm ${pnpm}`);
} else {
  bad(`pnpm ${pnpm} is too old. Need ${needPnpm} or newer. Try \`corepack enable\`.`);
}

// Docker: pnpm dev starts Postgres, Redis and Grafana from compose.dev.yaml.
const docker = run('docker', ['compose', 'version']);
if (docker.status === 0) ok('Docker Compose (needed by `pnpm dev` and `pnpm test`)');
else warn('Docker Compose not found. `pnpm dev` and `pnpm test` need it: docker.com/get-docker');

// Env file: the API reads .env from its own folder. Never write secrets.
const envExample = join(root, '.env.example');
const envTarget = join(root, 'apps', 'api', '.env');
if (existsSync(envTarget)) ok('apps/api/.env exists');
else if (!existsSync(envExample)) warn('.env.example not found, nothing to copy');
else if (checkOnly) warn('apps/api/.env is missing (setup copies .env.example there)');
else {
  copyFileSync(envExample, envTarget);
  ok('copied .env.example to apps/api/.env');
}
console.log('        Set BETTER_AUTH_SECRET in that file to 32 or more random characters.');

if (failed) {
  console.log('\nFix the items marked FAIL, then run this again.');
  process.exit(1);
}

if (checkOnly) {
  console.log('\nCheck finished. Nothing was changed.');
  process.exit(0);
}

// Install and hooks
console.log('\nInstalling packages ...');
if (run('pnpm', ['install'], { stdio: 'inherit' }).status !== 0) {
  console.log('\nFAIL  pnpm install did not finish.');
  process.exit(1);
}
// `prepare` already runs this after install; running it again is harmless.
console.log('\nInstalling git hooks ...');
if (run('node', ['scripts/install-hooks.mjs'], { stdio: 'inherit' }).status !== 0) {
  warn('git hooks were not installed (is this a git checkout?)');
}

console.log(`
Done. Next:
  pnpm dev       start the dev stack, API (:3000) and web app (:5173)
  pnpm test      unit and integration tests
  pnpm verify    everything CI runs; do this before a commit`);
