import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { connect } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchRunnerSupervisor, RunnerSupervisorClient } from '../../src/supervisor/client.js';
import { FrameDecoder, encodeFrame, type ExitReason, type Frame } from '../../src/supervisor/protocol.js';
import { EXIT_FILE } from '../../src/supervisor/runner-supervisor.js';

const KILL_GRACE_MS = 300;
/** Idle timeout for tests that only wait for it to fire. */
const SHORT_IDLE_MS = 400;
/** Idle timeout for tests that must attach before it fires; wide enough for a slow cold start. */
const IDLE_MS = 2_000;
/** How long a negative assertion observes that nothing happened. */
const QUIET_WAIT_MS = 2_500;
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

async function start(name: string, options: { idleTimeoutMs?: number; stubborn?: boolean; command?: { executable: string; args: string[] } } = {}) {
  const directory = join(workDir, name);
  mkdirSync(directory, { recursive: true });
  const ready = await launchRunnerSupervisor({
    supervisorScript,
    config: {
      directory, cwd: workDir, exitLingerMs: 5_000, killGraceMs: KILL_GRACE_MS,
      executable: options.command?.executable ?? process.execPath,
      args: options.command?.args ?? [join(workDir, 'child.js'), ...(options.stubborn ? ['stubborn'] : [])],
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

/**
 * A shell whose foreground child is not the shell itself: the inner shell records its
 * own pid then execs sleep, so the recorded pid is the grandchild's.
 */
function grandchildCommand(pidFile: string): { executable: string; args: string[] } {
  return { executable: '/bin/sh', args: ['-c', `/bin/sh -c 'echo $$ > ${pidFile}; exec sleep 300'; true`] };
}

async function readGrandchildPid(pidFile: string): Promise<number> {
  await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'));
  const pid = Number.parseInt(readFileSync(pidFile, 'utf8'), 10);
  pids.push(pid);
  return pid;
}

/** Sends raw frames on a fresh socket and collects what the supervisor sends back. */
function rawClient(socketPath: string): { send: (frame: Frame) => void; frames: Frame[]; closed: Promise<void> } {
  const socket = connect(socketPath);
  const decoder = new FrameDecoder();
  const frames: Frame[] = [];
  socket.on('data', (chunk) => frames.push(...decoder.push(chunk)));
  const closed = new Promise<void>((resolve) => { socket.on('close', () => resolve()); socket.on('error', () => {}); });
  return { send: (frame) => { socket.write(encodeFrame(frame)); }, frames, closed };
}

function exitRecord(directory: string): { code: number | null; signal: string | null; reason: ExitReason } {
  return JSON.parse(readFileSync(join(directory, EXIT_FILE), 'utf8'));
}

describe('runner supervisor stop and idle timeout', () => {
  it('stop terminates the child, records the reason and exits the supervisor', async () => {
    const { directory, ready } = await start('stop');
    const seen: { reason?: ExitReason } = {};
    const client = await RunnerSupervisorClient.connect({
      socketPath: ready.socketPath, token: ready.token,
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
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: (c) => { output += c.data.toString(); } } });
    await until(() => output.includes('ready'));
    const started = Date.now();
    client.stop();
    await until(() => !alive(ready.pid));
    expect(Date.now() - started).toBeGreaterThanOrEqual(KILL_GRACE_MS - TIMING_SLACK_MS);
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory)).toMatchObject({ reason: 'stop', signal: 'SIGKILL' });
  });

  it('idle timeout fires with no client and kills the child', async () => {
    const { directory, ready } = await start('idle', { idleTimeoutMs: SHORT_IDLE_MS });
    await until(() => !alive(ready.pid));
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory).reason).toBe('idle-timeout');
  });

  it('an attached client prevents the idle timeout and detaching restarts the clock', async () => {
    const { directory, ready } = await start('idle-attached', { idleTimeoutMs: IDLE_MS });
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    await delay(IDLE_MS + 500);
    expect(alive(ready.pid)).toBe(true);
    expect(existsSync(join(directory, EXIT_FILE))).toBe(false);
    const detached = Date.now();
    client.close();
    await until(() => !alive(ready.pid), 10_000);
    expect(Date.now() - detached).toBeGreaterThanOrEqual(IDLE_MS - TIMING_SLACK_MS);
    expect(exitRecord(directory).reason).toBe('idle-timeout');
  });

  it('idleTimeoutMs 0 disables the idle timeout', async () => {
    const { ready } = await start('idle-off', { idleTimeoutMs: 0 });
    await delay(QUIET_WAIT_MS);
    expect(alive(ready.pid)).toBe(true);
    expect(alive(ready.childPid!)).toBe(true);
  });

  it('records child-exit when the child exits by itself', async () => {
    const directory = join(workDir, 'child-exit');
    mkdirSync(directory);
    writeFileSync(join(workDir, 'quick.js'), 'process.exit(7);');
    const ready = await launchRunnerSupervisor({ supervisorScript, config: { directory, executable: process.execPath, args: [join(workDir, 'quick.js')], cwd: workDir, exitLingerMs: 100 } });
    pids.push(ready.pid);
    // exit.json is written atomically, so it is complete as soon as it exists.
    await until(() => existsSync(join(directory, EXIT_FILE)));
    expect(exitRecord(directory)).toMatchObject({ code: 7, reason: 'child-exit' });
  });

  it('stop kills a grandchild that holds the stdio open and still exits the supervisor', async () => {
    const pidFile = join(workDir, 'gc-stop.pid');
    const { directory, ready } = await start('gc-stop', { command: grandchildCommand(pidFile) });
    const grandchild = await readGrandchildPid(pidFile);
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    client.stop();
    await until(() => !alive(ready.pid), 10_000);
    expect(alive(grandchild)).toBe(false);
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory).reason).toBe('stop');
  });

  it('idle timeout kills a grandchild that holds the stdio open and still exits the supervisor', async () => {
    const pidFile = join(workDir, 'gc-idle.pid');
    const { directory, ready } = await start('gc-idle', { command: grandchildCommand(pidFile), idleTimeoutMs: SHORT_IDLE_MS });
    const grandchild = await readGrandchildPid(pidFile);
    await until(() => !alive(ready.pid), 10_000);
    expect(alive(grandchild)).toBe(false);
    expect(exitRecord(directory).reason).toBe('idle-timeout');
  });

  it('a second stop frame is ignored and the supervisor still exits once', async () => {
    const { directory, ready } = await start('double-stop');
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    client.stop();
    client.stop();
    await until(() => !alive(ready.pid), 10_000);
    expect(alive(ready.childPid!)).toBe(false);
    expect(exitRecord(directory)).toMatchObject({ reason: 'stop' });
  });

  it('stop during the exit linger shuts the supervisor down without waiting for the linger', async () => {
    const directory = join(workDir, 'linger-stop');
    mkdirSync(directory);
    writeFileSync(join(workDir, 'quick2.js'), 'process.exit(0);');
    const ready = await launchRunnerSupervisor({ supervisorScript, config: { directory, executable: process.execPath, args: [join(workDir, 'quick2.js')], cwd: workDir, exitLingerMs: 60_000 } });
    pids.push(ready.pid);
    await until(() => existsSync(join(directory, EXIT_FILE)));
    const client = await RunnerSupervisorClient.connect({ socketPath: ready.socketPath, token: ready.token, handlers: { output: () => {} } });
    expect(alive(ready.pid)).toBe(true);
    client.stop();
    client.stop();
    await until(() => !alive(ready.pid), 10_000);
    expect(exitRecord(directory).reason).toBe('child-exit');
  });

  it('rejects a stop frame sent before attach and leaves the child running', async () => {
    const { ready } = await start('stop-first');
    const raw = rawClient(ready.socketPath);
    raw.send({ type: 'stop' });
    await raw.closed;
    expect(raw.frames).toEqual([{ type: 'error', message: 'Attach must be the first frame.' }]);
    expect(alive(ready.pid)).toBe(true);
    expect(alive(ready.childPid!)).toBe(true);
  });

  it('rejects out-of-range timer configuration', async () => {
    const directory = join(workDir, 'bad-config');
    mkdirSync(directory);
    await expect(launchRunnerSupervisor({ supervisorScript, config: { directory, executable: process.execPath, args: [], cwd: workDir, idleTimeoutMs: 2 ** 31 } })).rejects.toThrow();
  });
});
