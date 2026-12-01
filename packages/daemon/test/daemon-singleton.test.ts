// Process-level regression for concurrent VS Code window launches. The lock
// must cover the real built daemon from before listen() through registration,
// not merely an in-process helper.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const bundle = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'daemon.js');
const children: { child: ChildProcess; stderr: () => string }[] = [];
const roots: string[] = [];
const MAX_STDERR = 16_384;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await pause(50);
  }
  throw new Error(message);
}

// TASK-110: this spawns the actual built dist/daemon.js as a separate process, so
// the in-process vitest mocks/guard in test/setup/no-real-provider-cli.ts cannot
// reach it -- computeDefaultModelListFetchers runs for real inside that child on
// listen(). Pointing both provider executables at /usr/bin/false (a real,
// already-executable no-op that exits immediately) keeps the daemon from ever
// spawning the developer's actual claude/codex; the startup fetch's own try/catch
// (fetchMissingModelListsAtStartup) treats the resulting failure like any other
// unreachable provider and just leaves that provider's cache empty.
const FAKE_PROVIDER_EXECUTABLE = '/usr/bin/false';

function launch(home: string): { child: ChildProcess; stderr: () => string } {
  const child = spawn(process.execPath, [bundle], {
    env: {
      PATH: process.env.PATH ?? '',
      SESSIONPLANE_HOME: home,
      SESSIONPLANE_CLAUDE_DIR: join(home, 'claude'),
      SESSIONPLANE_CLAUDE_STATE_FILE: join(home, 'claude.json'),
      SESSIONPLANE_CODEX_HOME: join(home, 'codex'),
      CODEX_HOME: join(home, 'codex'),
      SESSIONPLANE_CLAUDE_EXECUTABLE: FAKE_PROVIDER_EXECUTABLE,
      SESSIONPLANE_CODEX_EXECUTABLE: FAKE_PROVIDER_EXECUTABLE,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-MAX_STDERR); });
  const launched = { child, stderr: () => stderr };
  children.push(launched);
  return launched;
}

function registration(home: string): { pid: number; port: number } | undefined {
  try {
    const value = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { pid?: number; port?: number };
    return typeof value.pid === 'number' && typeof value.port === 'number' ? { pid: value.pid, port: value.port } : undefined;
  } catch {
    return undefined;
  }
}

async function waitForExit(child: ChildProcess, timeoutMs = 3_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`fixture daemon ${child.pid} did not exit`)), timeoutMs);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

afterEach(async () => {
  const owned = children.splice(0);
  for (const { child } of owned) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
  try {
    await Promise.all(owned.map(({ child }) => waitForExit(child)));
  } catch (error) {
    // Keep the fixture directory for diagnosis if a child could still own it.
    roots.splice(0);
    throw error;
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

describe('built daemon startup ownership', () => {
  it('keeps one live registered winner across four simultaneous launches and recovers after its crash', async () => {
    expect(existsSync(bundle)).toBe(true);
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-daemon-singleton-'));
    roots.push(root);
    const home = join(root, 'sessionplane');
    const contenders = Array.from({ length: 4 }, () => launch(home));

    let winner: { pid: number; port: number } | undefined;
    await until(() => {
      winner = registration(home);
      return winner !== undefined && contenders.some(({ child }) => child.pid === winner!.pid && child.exitCode === null);
    }, 'no contender published daemon.json');
    await until(
      () => contenders.filter(({ child }) => child.pid !== winner!.pid).every(({ child }) => child.exitCode !== null || child.signalCode !== null),
      'startup losers did not exit',
    );
    expect(contenders.filter(({ child }) => child.exitCode === null && child.signalCode === null).map(({ child }) => child.pid)).toEqual([winner!.pid]);
    expect(await fetch(`http://127.0.0.1:${winner!.port}/healthz`).then((response) => response.ok)).toBe(true);
    expect(contenders.filter(({ child }) => child.pid !== winner!.pid).every(({ stderr }) => !stderr().includes('SessionPlane daemon listening'))).toBe(true);

    const winnerChild = contenders.find(({ child }) => child.pid === winner!.pid)!.child;
    winnerChild.kill('SIGKILL');
    await waitForExit(winnerChild);
    const recovering = Array.from({ length: 4 }, () => launch(home));
    let replacement: { pid: number; port: number } | undefined;
    await until(() => {
      replacement = registration(home);
      return replacement !== undefined && recovering.some(({ child }) => replacement!.pid === child.pid && child.exitCode === null);
    }, 'daemon did not reclaim the crashed owner lock');
    await until(
      () => recovering.filter(({ child }) => child.pid !== replacement!.pid).every(({ child }) => child.exitCode !== null || child.signalCode !== null),
      'recovery losers did not exit',
    );
    expect(recovering.filter(({ child }) => child.exitCode === null && child.signalCode === null).map(({ child }) => child.pid)).toEqual([replacement!.pid]);
    expect(recovering.filter(({ child }) => child.pid !== replacement!.pid).every(({ stderr }) => !stderr().includes('SessionPlane daemon listening'))).toBe(true);
    expect(replacement!.pid).not.toBe(winner!.pid);
  }, 30_000);

  it('releases startup ownership after publication fails and ignores a recycled unrelated registration pid', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-daemon-startup-failure-'));
    roots.push(root);
    const home = join(root, 'sessionplane');
    mkdirSync(home, { recursive: true });
    // A directory cannot be atomically replaced by daemon.json publication.
    // The daemon must close and release daemon.lock after this failure.
    mkdirSync(join(home, 'daemon.json'));
    const first = launch(home).child;
    await until(() => first.exitCode !== null || first.signalCode !== null, 'publication failure daemon did not exit');
    expect(first.exitCode).toBe(1);
    expect(existsSync(join(home, 'daemon.lock'))).toBe(false);

    rmSync(join(home, 'daemon.json'), { recursive: true, force: true });
    // This live test-process PID cannot answer the closed port, so it is a
    // stale registration rather than a daemon that should block startup.
    writeFileSync(join(home, 'daemon.json'), JSON.stringify({ pid: process.pid, port: 1 }));
    const recovered = launch(home).child;
    await until(() => registration(home)?.pid === recovered.pid, 'daemon did not recover after failed publication');
  }, 30_000);
});
