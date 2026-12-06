// AEOM build binding (build.json#init): starts the evaluator's stack in the background and returns once the
// app answers. It builds the web app into .data/ (not apps/web/dist, which the e2e run and the bundle budget
// own), starts e2e/support/stack.aeom.ts (Postgres and Redis in throwaway containers, the real API) and a
// `vite preview` of that build. Ports: AEOM_WEB_PORT (default 4373) and AEOM_API_PORT (default 3300), so a
// worktree slot runs its own copy and the e2e run (4273/3200 local, 4173/3100 CI) is never in the way.
// A second run stops the first copy on the same port and starts afresh. `--down` only stops it.
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

const web = Number(process.env.AEOM_WEB_PORT ?? 4373);
const api = Number(process.env.AEOM_API_PORT ?? 3300);
const dir = resolve(`.data/aeom-${web}`);
const state = `${dir}/pids.json`;
const out = `${dir}/web`;

function stop() {
  if (!existsSync(state)) return;
  for (const pid of JSON.parse(readFileSync(state, 'utf8')).pids) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
  }
  rmSync(state);
}

/** Starts a long-running command in its own process group, with its output in a log file. */
function background(command, env, log) {
  const fd = openSync(`${dir}/${log}`, 'w');
  const child = spawn(command, {
    detached: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, ...env },
    shell: true,
    windowsHide: true,
  });
  closeSync(fd);
  child.unref();
  return child.pid;
}

async function waitFor(url, seconds, log) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error(`${url} did not answer within ${seconds} s. Last lines of ${log}:`);
  console.error(readFileSync(`${dir}/${log}`, 'utf8').split('\n').slice(-25).join('\n'));
  stop();
  process.exit(1);
}

stop();
if (process.argv.includes('--down')) {
  console.log(`stopped the stack on ${web}`);
  process.exit(0);
}
mkdirSync(dir, { recursive: true });

const build = spawnSync(
  `pnpm --filter @petcare/web exec vite build --outDir "${out}" --emptyOutDir`,
  { stdio: 'inherit', shell: true },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const pids = [];
const save = () => writeFileSync(state, JSON.stringify({ web, api, pids }));
pids.push(
  background(
    'npx tsx e2e/support/stack.aeom.ts',
    { AEOM_WEB_PORT: String(web), AEOM_API_PORT: String(api) },
    'api.log',
  ),
);
save();
await waitFor(`http://127.0.0.1:${api}/api/health`, 180, 'api.log');
pids.push(
  background(
    `pnpm --filter @petcare/web exec vite preview --outDir "${out}" --port ${web} --strictPort`,
    { API_TARGET: `http://127.0.0.1:${api}` },
    'web.log',
  ),
);
save();
await waitFor(`http://localhost:${web}/`, 60, 'web.log');
console.log(`PetCare is up at http://localhost:${web} (API ${api}); logs in ${dir}`);
