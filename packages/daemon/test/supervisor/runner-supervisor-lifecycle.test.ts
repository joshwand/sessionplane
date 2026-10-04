import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient } from '../../src/supervisor/client.js';
import type { ExitReason } from '../../src/supervisor/protocol.js';
import { EXIT_FILE } from '../../src/supervisor/runner-supervisor.js';

const KILL_GRACE_MS = 300;
const IDLE_MS = 400;
const TIMING_SLACK_MS = 50;

// Echoes stdin; with the argument "stubborn" it also ignores SIGTERM.
const CHILD_SOURCE = `
if (process.argv[2] === 'stubborn') process.on('SIGTERM', () => {});
process.stdin.on('data', (d) => process.stdout.write('echo:' + d));
process.stdout.write('ready\\n');
setInterval(() => {}, 1000);
`;

let workDir: string;
let supervisorScript: string;
const pids: number[] = [];

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'rsup-life-'));
  supervisorScript = join(workDir, 'runner-supervisor.mjs');
  await build({ entryPoints: [resolve(process.cwd(), 'src/supervisor/runner-supervisor-main.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node20', outfile: supervisorScript, logLevel: 'silent' });
  writeFileSync(join(workDir, 'child.js'), CHILD_SOURCE);
}, 30_000);

afterAll(() => {
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  rmSync(workDir, { recursive: true, force: true });
});

async function start(name: string, options: { idleTimeoutMs?: number; stubborn?: boolean } = {}) {
  const directory = join(workDir, name);
  mkdirSync(directory, { recursive: true });
  const ready = await launchRunnerSupervisor({
    supervisorScript,
    config: {
      directory, executable: process.execPath, cwd: workDir, exitLingerMs: 5_000, killGraceMs: KILL_GRACE_MS,
      args: [join(workDir, 'child.js'), ...(options.stubborn ? ['stubborn'] : [])],
      ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
    },
  });
  pids.push(ready.pid);
  if (ready.childPid) pids.push(ready.childPid);
  return { directory, ready };
}

function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch { return false; } }

async function until(predicate: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await delay(10);
  }
}

function exitRecord(directory: string): { code: number | null; signal: string | null; reason: ExitReason } {
  return JSON.parse(readFileSync(join(directory, EXIT_FILE), 'utf8'));
}

describe('runner supervisor stop and idle timeout', () => {
  it('stop terminates the child, records the reason and exits the supervisor', async () => {
    const { directory, ready } = await start('stop');
    const seen: { reason?: ExitReason } = {};
    const client = await RunnerSupervisorClient.connect({
      socketPath: ready.socketPath,
      handlers: { output: () => {}, exit: (e) => { seen.reason = e.reason; } },
    });
    client.stop();
    await until(() => !alive(ready.pid));
    expect(alive(ready.childPid!)).toBe(false);
    expect(seen.reason).toBe('stop');
    expect(exitRecord(directory)).toMatchObject({ reason: 'stop', signal: 'SIGTERM' });
  });

  it('escalates to SIGKILL when the child ignores SIGTERM', async () => {
    const { directory, ready } = await start('stubborn', { stubborn: true });
    let output = '';
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: { output: (c) => { output += c.data.toString(); } } });
    await until(() => output.includes('ready'));
    const started = Date.now();
    client.stop();
    await until(() => !alive(ready.pid));
    expect(Date.now() - started).toBeGreaterThanOrEqual(KILL_GRACE_MS - TIMING_SLACK_MS);
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory)).toMatchObject({ reason: 'stop', signal: 'SIGKILL' });
  });

  it('idle timeout fires with no client and kills the child', async () => {
    const { directory, ready } = await start('idle', { idleTimeoutMs: IDLE_MS });
    await until(() => !alive(ready.pid));
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory).reason).toBe('idle-timeout');
  });

  it('an attached client prevents the idle timeout and detaching restarts the clock', async () => {
    const { directory, ready } = await start('idle-attached', { idleTimeoutMs: IDLE_MS });
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, handlers: { output: () => {} } });
    await delay(IDLE_MS * 2);
    expect(alive(ready.pid)).toBe(true);
    expect(existsSync(join(directory, EXIT_FILE))).toBe(false);
    const detached = Date.now();
    client.close();
    await until(() => !alive(ready.pid));
    expect(Date.now() - detached).toBeGreaterThanOrEqual(IDLE_MS - TIMING_SLACK_MS);
    expect(exitRecord(directory).reason).toBe('idle-timeout');
  });

  it('idleTimeoutMs 0 disables the idle timeout', async () => {
    const { ready } = await start('idle-off', { idleTimeoutMs: 0 });
    await delay(IDLE_MS * 2);
    expect(alive(ready.pid)).toBe(true);
    expect(alive(ready.childPid!)).toBe(true);
  });

  it('records child-exit when the child exits by itself', async () => {
    const directory = join(workDir, 'child-exit');
    mkdirSync(directory);
    writeFileSync(join(workDir, 'quick.js'), 'process.exit(7);');
    const ready = await launchRunnerSupervisor({ supervisorScript, config: { directory, executable: process.execPath, args: [join(workDir, 'quick.js')], cwd: workDir, exitLingerMs: 100 } });
    pids.push(ready.pid);
    await until(() => existsSync(join(directory, EXIT_FILE)));
    expect(exitRecord(directory)).toMatchObject({ code: 7, reason: 'child-exit' });
  });
});
