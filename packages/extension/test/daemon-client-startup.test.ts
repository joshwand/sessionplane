// Initial-connect behavior of DaemonClient when the daemon is slow to start
// or another window's daemon wins the spawn race, against a stub daemon that
// serves /healthz and accepts the WS upgrade.

import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocketServer, type WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DaemonClient, type DaemonClientOptions } from '../src/daemon-client.js';

const SLOW_START_MS = 700;
const SHORT_SPAWN_WAIT_MS = 250;
const LONG_SPAWN_CAP_MS = 8_000;
const RETRY_BASE_MS = 40;
const SPAWN_BASE_FOR_RESPAWN_MS = 600;
const WAIT_TIMEOUT_MS = 6_000;
const WAIT_STEP_MS = 25;

let root: string;
let http: Server;
let wss: WebSocketServer;
let port: number;
let clients: DaemonClient[] = [];
let accepted: WebSocket[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function publishDaemon(): void {
  writeFileSync(
    join(root, '.sessionplane', 'daemon.json'),
    JSON.stringify({ port, token: 'test-token', pid: process.pid }),
  );
}

/** Lays down a daemon.lock whose owner is this (live) test process. */
function holdLock(): void {
  const lockDir = join(root, '.sessionplane', 'daemon.lock');
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'owner-test.json'), JSON.stringify({ pid: process.pid }));
}

function makeClient(extra: Partial<DaemonClientOptions> = {}): DaemonClient {
  const client = new DaemonClient({
    daemonScriptPath: join(root, 'bundle', 'daemon.mjs'),
    stateDir: join(root, '.sessionplane'),
    reconnectBaseMs: RETRY_BASE_MS,
    ...extra,
  });
  clients.push(client);
  return client;
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await sleep(WAIT_STEP_MS);
  }
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'sessionplane-startup-'));
  mkdirSync(join(root, '.sessionplane'), { recursive: true });
  mkdirSync(join(root, 'bundle'), { recursive: true });
  // The stand-in daemon bundle records that it was spawned.
  writeFileSync(
    join(root, 'bundle', 'daemon.mjs'),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(join(root, 'spawned'))}, '1');`,
  );
  http = createServer((req, res) => {
    res.writeHead(req.url === '/healthz' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => accepted.push(ws));
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  port = address.port;
});

afterEach(async () => {
  for (const client of clients) client.dispose();
  clients = [];
  for (const ws of accepted) ws.terminate();
  accepted = [];
  wss.close();
  await new Promise<void>((resolve) => http.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

describe('DaemonClient initial connect', () => {
  it('waits out a daemon that takes longer than the base spawn wait when it holds daemon.lock', async () => {
    holdLock();
    setTimeout(publishDaemon, SLOW_START_MS);
    const client = makeClient({ spawnWaitMs: SHORT_SPAWN_WAIT_MS, spawnWaitMaxMs: LONG_SPAWN_CAP_MS });
    await client.connect();
    expect(client.connected).toBe(true);
  });

  it('does not spawn when another window already holds daemon.lock (lost race)', async () => {
    holdLock();
    setTimeout(publishDaemon, SLOW_START_MS);
    const client = makeClient({ spawnWaitMs: SHORT_SPAWN_WAIT_MS, spawnWaitMaxMs: LONG_SPAWN_CAP_MS });
    await client.connect();
    expect(existsSync(join(root, 'spawned'))).toBe(false);
  });

  it('gives up a wait with no lock owner after the base spawn wait', async () => {
    const client = makeClient({ spawnWaitMs: SHORT_SPAWN_WAIT_MS });
    await expect(client.connect()).rejects.toThrow('vsagent daemon did not start');
  });

  it('keeps retrying after a failed first connect and recovers without a restart', async () => {
    const states: string[] = [];
    const client = makeClient({
      spawnWaitMs: SHORT_SPAWN_WAIT_MS,
      onStateChange: (s) => states.push(s),
    });
    await client.connectWithRetry();
    expect(client.connected).toBe(false);
    publishDaemon();
    await waitUntil(() => client.connected);
    expect(states).toContain('connecting');
    expect(states.at(-1)).toBe('connected');
  });

  it('reports a stall once after sustained failure and keeps retrying', async () => {
    let stalls = 0;
    const client = makeClient({
      spawnWaitMs: 50,
      connectStallMs: 100,
      onConnectStalled: () => { stalls++; },
    });
    await client.connectWithRetry();
    await waitUntil(() => stalls > 0);
    await sleep(300);
    expect(stalls).toBe(1);
    publishDaemon();
    await waitUntil(() => client.connected);
  });

  it('stops retrying once disposed', async () => {
    const client = makeClient({ spawnWaitMs: 50 });
    await client.connectWithRetry();
    client.dispose();
    publishDaemon();
    await sleep(600);
    expect(client.connected).toBe(false);
  });

  it('spawns once the lock-extended wait expires on a stale lock owner', async () => {
    // The owner pid is a live, unrelated process and no daemon ever publishes.
    holdLock();
    const client = makeClient({ spawnWaitMs: 50, spawnWaitMaxMs: 120 });
    await expect(client.connect()).rejects.toThrow('vsagent daemon did not start');
    expect(existsSync(join(root, 'spawned'))).toBe(false);
    await expect(client.connect()).rejects.toThrow('vsagent daemon did not start');
    await waitUntil(() => existsSync(join(root, 'spawned')));
  });

  it('does not respawn while its own spawn is still within the base wait', async () => {
    const client = makeClient({ spawnWaitMs: SPAWN_BASE_FOR_RESPAWN_MS });
    // Own spawn, then a slow daemon: the wait ends but a retry must not spawn again.
    const first = client.connect();
    await waitUntil(() => existsSync(join(root, 'spawned')));
    rmSync(join(root, 'spawned'));
    await expect(first).rejects.toThrow('vsagent daemon did not start');
    await expect(client.connect()).rejects.toThrow('vsagent daemon did not start');
    expect(existsSync(join(root, 'spawned'))).toBe(false);
  });

  it('opens no socket and spawns nothing when disposed during an in-flight connect', async () => {
    holdLock();
    const client = makeClient({ spawnWaitMs: SHORT_SPAWN_WAIT_MS, spawnWaitMaxMs: LONG_SPAWN_CAP_MS });
    const attempt = client.connect();
    await sleep(100);
    client.dispose();
    publishDaemon();
    await expect(attempt).rejects.toThrow();
    await sleep(200);
    expect(accepted.length).toBe(0);
    expect(existsSync(join(root, 'spawned'))).toBe(false);
  });

  it('shares one in-flight attempt between concurrent connect calls', async () => {
    publishDaemon();
    const client = makeClient();
    await Promise.all([client.connect(), client.connect()]);
    expect(accepted.length).toBe(1);
  });

  it('surfaces a daemon start refusal from stderr once, and fails fast with its message', async () => {
    const refusal = 'SessionPlane cannot migrate ~/.vsagent: old daemon pid 4242 still running. Stop it.';
    writeFileSync(
      join(root, 'bundle', 'daemon.mjs'),
      `console.error(${JSON.stringify('SESSIONPLANE_STATE_MIGRATION_REFUSED: ' + refusal)}); process.exit(1);`,
    );
    const refused: string[] = [];
    const client = makeClient({ spawnWaitMs: LONG_SPAWN_CAP_MS, onStartRefused: (m) => refused.push(m) });
    const started = Date.now();
    await expect(client.connect()).rejects.toThrow(refusal);
    expect(Date.now() - started).toBeLessThan(LONG_SPAWN_CAP_MS / 2);
    expect(refused).toEqual([refusal]);
    await expect(client.connect()).rejects.toThrow(refusal);
    expect(refused).toEqual([refusal]);
  });
});
