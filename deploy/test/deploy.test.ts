// The deploy script runs docker compose as root, so a compose.yaml that comes with an image is untrusted until the owner approved it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../deploy.sh');
// On Windows `bash` on PATH may be WSL's launcher, so Git's own is preferred.
const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.platform === 'win32' && fs.existsSync(GIT_BASH) ? GIT_BASH : 'bash';
const SHA = 'abcdef0123456789abcdef0123456789abcdef01';
const APPROVED = 'services: { app: { image: app } }\n';
const posix = (file: string) => file.replaceAll('\\', '/');

// Read by bash before the script starts (BASH_ENV). Functions win over any real program, whatever the PATH.
const FAKES = [
  'docker() { echo "$*" >>docker.log; if [ "$1" = run ]; then cat shipped.yaml; fi; }',
  'flock() { :; }',
  'curl() { :; }',
].join('\n');

/** Deploys an image that carries `shipped` onto a fake server; docker only writes down what it was asked to do. */
function deploy(shipped: string, approved: string | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-deploy-'));
  try {
    const inDir = (name: string) => path.join(dir, name);
    const readBack = (name: string) =>
      fs.existsSync(inDir(name)) ? fs.readFileSync(inDir(name), 'utf8') : null;
    fs.writeFileSync(inDir('.env'), '');
    fs.writeFileSync(inDir('compose.yaml'), 'running: before\n');
    fs.writeFileSync(inDir('shipped.yaml'), shipped);
    if (approved !== null) fs.writeFileSync(inDir('compose.approved.yaml'), approved);
    fs.writeFileSync(inDir('fakes.sh'), FAKES);
    const r = spawnSync(BASH, [posix(SCRIPT), SHA], {
      encoding: 'utf8',
      env: { ...process.env, BASH_ENV: posix(inDir('fakes.sh')), PETCARE_DEPLOY_DIR: posix(dir) },
    });
    return {
      code: r.status,
      out: `${r.stdout}${r.stderr}`,
      started: (readBack('docker.log') ?? '').includes('compose up'),
      running: readBack('compose.yaml'),
      previous: readBack('compose.prev.yaml'),
      leftover: readBack('compose.yaml.new'),
      deployed: readBack('.deployed-tag')?.trim() ?? null,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('petcare-deploy uses only a compose.yaml the owner approved', () => {
  it('starts the stack when the file is exactly the approved one, and keeps the previous file for a rollback', () => {
    const r = deploy(APPROVED, APPROVED);
    expect(r.code, r.out).toBe(0);
    expect(r).toMatchObject({
      started: true,
      running: APPROVED,
      previous: 'running: before\n',
      deployed: SHA,
    });
  });

  it.each([
    [
      'a mount of the host disk',
      `${APPROVED}volumes: { v: { driver_opts: { type: none, o: bind, device: / } } }\n`,
    ],
    ['a quoted privileged key', 'services: { app: { image: app, "privileged": true } }\n'],
    ['only a comment', `${APPROVED}# harmless\n`],
    ['being empty', ''],
  ])('refuses a file that differs by %s, before anything changes', (_what, shipped) => {
    const r = deploy(shipped, APPROVED);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('is not the approved one. Nothing was changed.');
    expect(r).toMatchObject({
      started: false,
      running: 'running: before\n',
      previous: null,
      leftover: null,
      deployed: null,
    });
  });

  it('refuses when the owner has not approved any file yet', () => {
    const r = deploy(APPROVED, null);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain('compose.approved.yaml is missing. Nothing was changed.');
    expect(r).toMatchObject({ started: false, running: 'running: before\n' });
  });
});
