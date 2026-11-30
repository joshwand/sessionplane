// Registration integrity: the conditional unlink an exiting daemon performs,
// and the watchdog that reclaims a lost daemon.json or yields to the daemon
// that owns it. Regression for the 2026-08-28 two-daemon split, where an
// orphan's shutdown unlinked the live daemon's registration.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { DaemonRegistration } from '../src/registration.js';
import { acquireDaemonStartupLock, DAEMON_LOCK_DIRECTORY, RegistrationWatchdog, removeRegistrationIfOwned } from '../src/registration.js';

let dir: string;
let infoPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sessionplane-registration-'));
  infoPath = join(dir, 'daemon.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function registration(pid: number, port = 50000 + pid): DaemonRegistration {
  return { port, token: 'tok', pid };
}

async function writeInfo(info: DaemonRegistration): Promise<void> {
  await writeFile(infoPath, JSON.stringify(info));
}

async function fileExists(): Promise<boolean> {
  try {
    await readFile(infoPath, 'utf8');
    return true;
  } catch {
    return false;
  }
}

describe('removeRegistrationIfOwned', () => {
  it('unlinks a registration recording the caller pid', async () => {
    await writeInfo(registration(41));
    expect(await removeRegistrationIfOwned(infoPath, 41)).toBe(true);
    expect(await fileExists()).toBe(false);
  });

  it('leaves a foreign registration untouched', async () => {
    await writeInfo(registration(42));
    expect(await removeRegistrationIfOwned(infoPath, 41)).toBe(false);
    expect(await fileExists()).toBe(true);
  });

  it('removes a corrupt file rather than stranding the next writer', async () => {
    await writeFile(infoPath, 'not json');
    expect(await removeRegistrationIfOwned(infoPath, 41)).toBe(true);
    expect(await fileExists()).toBe(false);
  });

  it('tolerates a missing file', async () => {
    expect(await removeRegistrationIfOwned(infoPath, 41)).toBe(false);
  });
});

describe('daemon startup lock', () => {
  it('elects one owner from simultaneous acquisition attempts', async () => {
    const [first, second] = await Promise.all([
      acquireDaemonStartupLock(infoPath),
      acquireDaemonStartupLock(infoPath),
    ]);
    const winner = first ?? second;
    expect(winner).toBeDefined();
    expect([first, second].filter(Boolean)).toHaveLength(1);
    expect(await winner!.isHeld()).toBe(true);
    expect(await winner!.release()).toBe(true);
  });

  it('lets one contender recover a stale owner while preserving the other contender as loser', async () => {
    const lock = join(dir, DAEMON_LOCK_DIRECTORY);
    await mkdir(lock);
    await writeFile(join(lock, 'owner-stale.json'), JSON.stringify({ pid: 2_147_483_647, procStart: 'stale' }));
    const contenders = await Promise.all([
      acquireDaemonStartupLock(infoPath),
      acquireDaemonStartupLock(infoPath),
    ]);
    const winner = contenders.find(Boolean);
    expect(contenders.filter(Boolean)).toHaveLength(1);
    expect(winner).toBeDefined();
    expect(await winner!.isHeld()).toBe(true);
    await winner!.release();
  });

  it('fails closed when a live pid owns a lock without a start-time stamp', async () => {
    const lock = join(dir, DAEMON_LOCK_DIRECTORY);
    await mkdir(lock);
    await writeFile(join(lock, 'owner-live.json'), JSON.stringify({ pid: process.pid }));
    expect(await acquireDaemonStartupLock(infoPath)).toBeUndefined();
  });
});

interface WatchdogHarness {
  watchdog: RegistrationWatchdog;
  yields: string[];
  setRunningWork: (value: boolean) => void;
  setForeignLive: (value: boolean) => void;
}

function harness(self: DaemonRegistration, foreignLiveAtStart = true): WatchdogHarness {
  let running = false;
  let foreignLive = foreignLiveAtStart;
  const yields: string[] = [];
  const watchdog = new RegistrationWatchdog({
    infoPath,
    registration: self,
    hasRunningWork: () => running,
    onYield: (reason) => yields.push(reason),
    isAlive: () => foreignLive,
    probe: () => Promise.resolve(foreignLive),
  });
  return {
    watchdog,
    yields,
    setRunningWork: (value) => {
      running = value;
    },
    setForeignLive: (value) => {
      foreignLive = value;
    },
  };
}

describe('RegistrationWatchdog', () => {
  it('does nothing while the registration names this daemon', async () => {
    const self = registration(41);
    await writeInfo(self);
    const h = harness(self);
    await h.watchdog.tick();
    expect(h.yields).toEqual([]);
    expect(JSON.parse(await readFile(infoPath, 'utf8'))).toMatchObject({ pid: 41 });
  });

  it('rewrites a missing registration', async () => {
    const self = registration(41);
    const h = harness(self);
    await h.watchdog.tick();
    expect(h.yields).toEqual([]);
    expect(JSON.parse(await readFile(infoPath, 'utf8'))).toEqual(self);
  });

  it('reclaims a registration whose daemon is dead', async () => {
    const self = registration(41);
    await writeInfo(registration(42));
    const h = harness(self, false);
    await h.watchdog.tick();
    expect(h.yields).toEqual([]);
    expect(JSON.parse(await readFile(infoPath, 'utf8'))).toEqual(self);
  });

  it('yields to a live foreign daemon once no work is running', async () => {
    const self = registration(41);
    await writeInfo(registration(42));
    const h = harness(self);
    await h.watchdog.tick();
    expect(h.yields).toEqual(['registration owned by daemon pid 42']);
    // The foreign registration is left in place for the migrating clients.
    expect(JSON.parse(await readFile(infoPath, 'utf8'))).toMatchObject({ pid: 42 });
  });

  it('waits for running work to drain before yielding, then yields once', async () => {
    const self = registration(41);
    await writeInfo(registration(42));
    const h = harness(self);
    h.setRunningWork(true);
    await h.watchdog.tick();
    expect(h.yields).toEqual([]);
    await h.watchdog.tick();
    expect(h.yields).toEqual([]);
    h.setRunningWork(false);
    await h.watchdog.tick();
    await h.watchdog.tick();
    expect(h.yields).toEqual(['registration owned by daemon pid 42']);
  });

  it('waits for pending permission input before yielding', async () => {
    const self = registration(41);
    await writeInfo(registration(42));
    let needsInput = true;
    const yields: string[] = [];
    const watchdog = new RegistrationWatchdog({
      infoPath, registration: self, hasRunningWork: () => false,
      hasNeedsInput: () => needsInput, onYield: (reason) => yields.push(reason),
      isAlive: () => true, probe: () => Promise.resolve(true),
    });
    await watchdog.tick();
    expect(yields).toEqual([]);
    needsInput = false;
    await watchdog.tick();
    expect(yields).toEqual(['registration owned by daemon pid 42']);
  });

  it('does not rewrite a stale registration without startup ownership', async () => {
    const self = registration(41);
    const watchdog = new RegistrationWatchdog({
      infoPath, registration: self, hasRunningWork: () => false,
      canPublish: async () => false, onYield: () => {}, isAlive: () => false,
    });
    await watchdog.tick();
    expect(await fileExists()).toBe(false);
  });

  it('reclaims rather than yields when the foreign pid is alive but not answering', async () => {
    // A recycled pid: something owns the number, but it is not a daemon.
    const self = registration(41);
    await writeInfo(registration(42));
    let alive = true;
    const yields: string[] = [];
    const watchdog = new RegistrationWatchdog({
      infoPath,
      registration: self,
      hasRunningWork: () => false,
      onYield: (reason) => yields.push(reason),
      isAlive: () => alive,
      probe: () => Promise.resolve(false),
    });
    await watchdog.tick();
    expect(yields).toEqual([]);
    expect(JSON.parse(await readFile(infoPath, 'utf8'))).toEqual(self);
    expect(alive).toBe(true);
  });
});
