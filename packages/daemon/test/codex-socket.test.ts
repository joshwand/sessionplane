import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CodexAppServerTransport } from '../src/runners/codex-app-server.js';
import { CodexConnectionPool } from '../src/runners/codex-pool.js';
import { appServerSocketArgs } from '../src/runners/codex-socket.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-codex-app-server.mjs');
const roots: string[] = [];
const closers: Array<() => void> = [];
function root(): string { const value = mkdtempSync(join(tmpdir(), 'vsagent-socket-test-')); roots.push(value); return value; }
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
      env: { VSAGENT_FAKE_CODEX_ROOT: storage },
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
    // Without VSAGENT_FAKE_CODEX_ROOT the fixture exits immediately.
    const transport = new CodexAppServerTransport({ executable: fixture, socketPath: join(storage, 's.sock'), env: { VSAGENT_FAKE_CODEX_ROOT: '' }, onExit: (error) => exits.push(error.message) });
    await expect(transport.connect()).rejects.toThrow(/exited/);
    transport.close();
  });

  it('pool leases connect over a socket by default and remove socket directories on close', async () => {
    const storage = root();
    const notices: string[] = [];
    const pool = new CodexConnectionPool({ executable: fixture, env: { VSAGENT_FAKE_CODEX_ROOT: storage } });
    const lease = pool.lease({ onNotification: ({ method }) => notices.push(method) });
    await lease.connect();
    const started = await lease.request('thread/start', { cwd: storage }) as { thread: { id: string } };
    await lease.request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'hi' }] });
    await vi.waitFor(() => expect(notices).toContain('turn/started'));
    pool.close();
    const leftovers = (await import('node:fs')).readdirSync(tmpdir()).filter((name) => name.startsWith('vsagent-codex-'));
    expect(leftovers.every((name) => !existsSync(join(tmpdir(), name, 'app-server.sock')))).toBe(true);
  });
});
