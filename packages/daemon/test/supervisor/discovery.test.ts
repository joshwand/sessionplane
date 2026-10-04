import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient } from '../../src/supervisor/client.js';
import { discoverSupervisors } from '../../src/supervisor/discovery.js';
import { processStartTime } from '../../src/supervisor/process-identity.js';
import { EXIT_FILE, LOCK_FILE, STATUS_FILE, type SupervisorStatus } from '../../src/supervisor/runner-supervisor.js';

const CHILD_SOURCE = `
process.stdin.on('data', (d) => process.stdout.write('echo:' + d));
process.stdout.write('ready\\n');
setInterval(() => {}, 1000);
`;
const EXIT_LINGER_MS = 10_000;
const KILL_GRACE_MS = 300;

let workDir: string;
let root: string;
let supervisorScript: string;
const pids: number[] = [];

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'rsup-disc-'));
  root = join(workDir, 'root');
  mkdirSync(root);
  supervisorScript = join(workDir, 'runner-supervisor.mjs');
  await build({ entryPoints: [resolve(process.cwd(), 'src/supervisor/runner-supervisor-main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20', outfile: supervisorScript, logLevel: 'silent' });
  writeFileSync(join(workDir, 'child.js'), CHILD_SOURCE);
}, 30_000);

afterAll(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(workDir, { recursive: true, force: true });
});

async function start(name: string, label: string, args = [join(workDir, 'child.js')]) {
  const directory = join(root, name);
  mkdirSync(directory, { recursive: true });
  const ready = await launchRunnerSupervisor({
    supervisorScript,
    config: { directory, label, executable: process.execPath, args, cwd: workDir, exitLingerMs: EXIT_LINGER_MS, killGraceMs: KILL_GRACE_MS },
  });
  pids.push(ready.pid);
  if (ready.childPid) pids.push(ready.childPid);
  return { directory, ready };
}

async function find(name: string) {
  const found = (await discoverSupervisors(root)).find((s) => s.directory === join(root, name));
  if (!found) throw new Error(`${name} not discovered`);
  return found;
}

async function until(predicate: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await delay(10);
  }
}

describe('supervisor discovery', () => {
  it('records identity in status.json', async () => {
    const { directory, ready } = await start('identity', 'session-a');
    const status = JSON.parse(readFileSync(join(directory, STATUS_FILE), 'utf8')) as SupervisorStatus;
    expect(status).toMatchObject({ supervisorPid: ready.pid, childPid: ready.childPid, socketPath: ready.socketPath, token: ready.token, label: 'session-a', executable: process.execPath });
    expect(status.supervisorStartTime).toBe(await processStartTime(ready.pid));
    expect(status.childStartTime).toBe(await processStartTime(ready.childPid!));
    expect(status.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('finds a live supervisor, verifies identity, and attaches with the recorded token', async () => {
    const { ready } = await start('live', 'session-live');
    const found = await find('live');
    expect(found.state).toBe('live');
    if (found.state !== 'live') return;
    expect(found.status.label).toBe('session-live');
    expect(found.status.supervisorPid).toBe(ready.pid);
    let output = '';
    const client = await RunnerSupervisorClient.connect({ socketPath: found.status.socketPath, token: found.status.token, handlers: { output: (c) => { output += c.data.toString(); } } });
    await until(() => output.includes('ready'));
    client.close();
  });

  it('rejects a wrong or missing token', async () => {
    const { ready } = await start('token', 'session-token');
    await expect(RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: 'wrong', handlers: { output: () => {} } })).rejects.toThrow(/Invalid attach token/);
    await expect(RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: { output: () => {} } })).rejects.toThrow(/Invalid attach token/);
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    client.close();
  });

  it('reports a supervisor whose child exited as exited, with the exit record', async () => {
    const { ready } = await start('exited', 'session-exited', ['-e', 'process.exit(3)']);
    await until(() => existsSync(join(root, 'exited', EXIT_FILE)));
    const found = await find('exited');
    expect(found.state).toBe('exited');
    if (found.state !== 'exited') return;
    expect(found.exit).toMatchObject({ code: 3, reason: 'child-exit' });
    expect(found.supervisorAlive).toBe(true);
    expect(found.status.supervisorPid).toBe(ready.pid);
  });

  it('reports a stopped, fully shut-down supervisor as exited with no live supervisor', async () => {
    const { ready } = await start('stopped', 'session-stopped');
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    client.stop();
    await until(() => { try { process.kill(ready.pid, 0); return false; } catch { return true; } });
    const found = await find('stopped');
    expect(found).toMatchObject({ state: 'exited', supervisorAlive: false });
  });

  it('reports a live pid with a different start time as a mismatch and leaves it alone', async () => {
    const directory = join(root, 'reused');
    mkdirSync(directory);
    const real = await processStartTime(process.pid);
    const status: SupervisorStatus = { supervisorPid: process.pid, supervisorStartTime: 'Thu Jan  1 00:00:00 1970', socketPath: join(directory, 'supervisor.sock'), token: 't', executable: 'x', args: [], cwd: '/' };
    writeFileSync(join(directory, STATUS_FILE), JSON.stringify(status));
    const found = await find('reused');
    expect(found).toMatchObject({ state: 'mismatch', actualStartTime: real });
    expect(() => process.kill(process.pid, 0)).not.toThrow();
  });

  it('reports a dead pid without exit.json as stale, and removes its lock and socket only when asked', async () => {
    const directory = join(root, 'dead');
    mkdirSync(directory);
    const socketPath = join(directory, 'supervisor.sock');
    const status: SupervisorStatus = { supervisorPid: 2 ** 22 + 12345, supervisorStartTime: 'Thu Jan  1 00:00:00 1970', socketPath, token: 't', executable: 'x', args: [], cwd: '/' };
    writeFileSync(join(directory, STATUS_FILE), JSON.stringify(status));
    writeFileSync(join(directory, LOCK_FILE), String(status.supervisorPid));
    writeFileSync(socketPath, '');
    expect((await find('dead')).state).toBe('stale');
    expect(existsSync(join(directory, LOCK_FILE))).toBe(true);
    const cleaned = (await discoverSupervisors(root, { removeStaleState: true })).find((s) => s.directory === directory);
    expect(cleaned?.state).toBe('stale');
    expect(existsSync(join(directory, LOCK_FILE))).toBe(false);
    expect(existsSync(socketPath)).toBe(false);
    expect(existsSync(join(directory, STATUS_FILE))).toBe(true);
  });

  it('reports a directory without a readable status.json as unreadable, and a missing root as empty', async () => {
    mkdirSync(join(root, 'empty'), { recursive: true });
    expect((await find('empty')).state).toBe('unreadable');
    expect(await discoverSupervisors(join(workDir, 'nonexistent'))).toEqual([]);
  });
});
