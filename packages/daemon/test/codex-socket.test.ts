import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { PassThrough } from 'node:stream';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CodexAppServerTransport, type CodexProcess } from '../src/runners/codex-app-server.js';
import { CodexConnectionPool } from '../src/runners/codex-pool.js';
import { SOCKET_DIR_PREFIX, processIdentity, sweepOrphanedCodexServers } from '../src/runners/codex-orphans.js';
import { appServerSocketArgs } from '../src/runners/codex-socket.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
const roots: string[] = [];
const closers: Array<() => void> = [];
function root(): string { const value = mkdtempSync(join(tmpdir(), 'sessionplane-socket-test-')); roots.push(value); return value; }
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const value of roots.splice(0)) rmSync(value, { recursive: true, force: true });
});

describe('Codex socket transport', () => {
  it('builds the listen argument before config overrides', () => {
    expect(appServerSocketArgs('/tmp/x.sock', ['model="o3"'])).toEqual(['app-server', '--listen', 'unix:///tmp/x.sock', '-c', 'model="o3"']);
  });

  it('launches the server on a unix socket, exchanges JSON-RPC over it, and stops the server on close', async () => {
    const storage = root();
    const exits: string[] = [];
    const transport = new CodexAppServerTransport({
      executable: fixture,
      socketPath: join(storage, 's.sock'),
      env: { SESSIONPLANE_FAKE_CODEX_ROOT: storage },
      onExit: (error) => exits.push(error.message),
    });
    closers.push(() => transport.close());
    await transport.connect();
    expect(await transport.request('account/read', { refreshToken: false })).toMatchObject({ requiresOpenaiAuth: false });
    expect(existsSync(join(storage, 's.sock'))).toBe(true);
    transport.close();
    expect(exits).toEqual([]);
  });

  it('reports a server exit as a transport failure', async () => {
    const storage = root();
    const exits: string[] = [];
    // Without SESSIONPLANE_FAKE_CODEX_ROOT the fixture exits immediately.
    const transport = new CodexAppServerTransport({ executable: fixture, socketPath: join(storage, 's.sock'), env: { SESSIONPLANE_FAKE_CODEX_ROOT: '' }, onExit: (error) => exits.push(error.message) });
    await expect(transport.connect()).rejects.toThrow(/exited/);
    transport.close();
  });

  it('pool leases connect over a socket by default', async () => {
    const storage = root();
    const notices: string[] = [];
    const { pool, dirs } = trackedPool(storage);
    const lease = pool.lease({ onNotification: ({ method }) => notices.push(method) });
    await lease.connect();
    const started = await lease.request('thread/start', { cwd: storage }) as { thread: { id: string } };
    await lease.request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'hi' }] });
    await vi.waitFor(() => expect(notices).toContain('turn/started'));
    expect(dirs).toHaveLength(1);
    expect(existsSync(dirs[0]!)).toBe(true);
    pool.close();
    expect(existsSync(dirs[0]!)).toBe(false);
  });

  it('does not deliver a late exit after close', async () => {
    const storage = root();
    const exits: string[] = [];
    const transport = new CodexAppServerTransport({ executable: fixture, socketPath: join(storage, 's.sock'), env: { SESSIONPLANE_FAKE_CODEX_ROOT: storage }, onExit: (error) => exits.push(error.message) });
    await transport.connect();
    transport.close();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(exits).toEqual([]);
  });

  it('routes a server crash to onExit once, removes its socket dir, and does not accumulate dirs across reconnects', async () => {
    const storage = root();
    const exits: string[] = [];
    const { pool, dirs } = trackedPool(storage);
    const lease = pool.lease({ onRequest: () => undefined, onExit: (error) => exits.push(error.message) });
    await lease.connect();
    for (let crash = 1; crash <= 2; crash++) {
      const dir = dirs[dirs.length - 1]!;
      const { server } = JSON.parse(readFileSync(join(dir, 'server.json'), 'utf8')) as { server: { pid: number } };
      process.kill(server.pid, 'SIGKILL');
      await vi.waitFor(() => expect(exits).toHaveLength(crash));
      expect(existsSync(dir)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(exits).toHaveLength(crash);
      const next = pool.lease({ onRequest: () => undefined, onExit: (error) => exits.push(error.message) });
      await next.connect();
      expect(dirs).toHaveLength(crash + 1);
      expect(dirs.filter((candidate) => existsSync(candidate))).toEqual([dirs[dirs.length - 1]]);
    }
    pool.close();
    expect(dirs.filter((candidate) => existsSync(candidate))).toEqual([]);
  });

  it('times out against a socket that accepts but never upgrades', async () => {
    const storage = root();
    const socketPath = join(storage, 'mute.sock');
    const mute = createServer();
    await new Promise<void>((resolve) => mute.listen(socketPath, resolve));
    closers.push(() => mute.close());
    const transport = new CodexAppServerTransport({ socketPath, connectTimeoutMs: 400, spawnProcess: () => fakeChild() });
    const started = Date.now();
    await expect(transport.connect()).rejects.toThrow(/Could not connect|handshake/i);
    expect(Date.now() - started).toBeLessThan(3000);
    transport.close();
  });

  it('includes the stderr tail and a version hint when the server exits before its socket appears', async () => {
    const storage = root();
    const transport = new CodexAppServerTransport({ socketPath: join(storage, 'never.sock'), connectTimeoutMs: 2000, spawnProcess: () => fakeChild({ stderr: 'error: unexpected argument --listen', exitAfterMs: 20 }) });
    await expect(transport.connect()).rejects.toThrow(/unexpected argument --listen.*--listen unix:\/\/PATH/s);
    transport.close();
  });

  it('rejects an over-long socket path up front without launching', async () => {
    let launched = false;
    const transport = new CodexAppServerTransport({ socketPath: `/tmp/${'x'.repeat(200)}.sock`, spawnProcess: () => { launched = true; return fakeChild(); } });
    await expect(transport.connect()).rejects.toThrow(/byte limit/);
    expect(launched).toBe(false);
  });

  it('sweeps an abandoned app-server and its directory but spares a live owner', async () => {
    const base = root();
    const abandoned = join(base, `${SOCKET_DIR_PREFIX}dead`);
    const owned = join(base, `${SOCKET_DIR_PREFIX}live`);
    mkdirSync(abandoned); mkdirSync(owned);
    const spawnIdle = (dir: string) => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', '--', '--listen', `unix://${dir}/app-server.sock`], { stdio: 'ignore' });
    const orphan = spawnIdle(abandoned);
    const kept = spawnIdle(owned);
    closers.push(() => { orphan.kill('SIGKILL'); kept.kill('SIGKILL'); });
    writeFileSync(join(abandoned, 'server.json'), JSON.stringify({ server: processIdentity(orphan.pid!), owner: { pid: 999_999, start: 'gone' } }));
    writeFileSync(join(owned, 'server.json'), JSON.stringify({ server: processIdentity(kept.pid!), owner: processIdentity(process.pid) }));
    const result = sweepOrphanedCodexServers(base);
    expect(result.killed).toEqual([orphan.pid]);
    expect(existsSync(abandoned)).toBe(false);
    expect(existsSync(owned)).toBe(true);
    await vi.waitFor(() => expect(orphan.exitCode !== null || orphan.signalCode !== null).toBe(true));
    expect(kept.exitCode).toBeNull();
  });
});

function fakeChild(options: { stderr?: string; exitAfterMs?: number } = {}): CodexProcess {
  const child = new EventEmitter() as unknown as CodexProcess & EventEmitter;
  const stderr = new PassThrough();
  (child as { stderr: unknown }).stderr = stderr;
  (child as { kill: () => boolean }).kill = () => true;
  if (options.stderr !== undefined) setTimeout(() => stderr.write(options.stderr), 5);
  if (options.exitAfterMs !== undefined) setTimeout(() => child.emit('exit', 2, null), options.exitAfterMs);
  return child;
}

/** A pool over the real transport that records each launch's socket directory. */
function trackedPool(storage: string): { pool: CodexConnectionPool; dirs: string[] } {
  const dirs: string[] = [];
  const pool = new CodexConnectionPool({ executable: fixture, env: { SESSIONPLANE_FAKE_CODEX_ROOT: storage } }, (options) => {
    dirs.push(dirname(options.socketPath!));
    return new CodexAppServerTransport(options);
  });
  closers.push(() => pool.close());
  return { pool, dirs };
}
