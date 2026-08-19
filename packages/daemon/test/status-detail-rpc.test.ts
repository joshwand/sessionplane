// B13: a runner error has to reach the user as text, not only as a colour.
// The runner reports its reason as the detail on setStatus; this exercises the
// two places that reason has to land — the session record clients receive, and
// the daemon's log file.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-status-detail-'));
const vsagentDir = join(fixtureRoot, '.vsagent');
const logPath = join(vsagentDir, 'daemon.log');
const SESSION = 'dddddddd-1111-2222-3333-444444444444';
const FAILURE = 'Error: SDK transport closed unexpectedly (code 1)';

/** A runner that does nothing until the test tells it to fail. */
class FailingRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  constructor(readonly events: RunnerEvents) {}

  async start(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  fail(detail: string): void {
    this.status = 'error';
    this.events.onStatus('error', detail);
  }

  recover(): void {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: FailingRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-beta');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/beta',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    vsagentDir,
  });
  server.runnerFactory = (events) => {
    lastRunner = new FailingRunner(events);
    return lastRunner;
  };
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<
    number,
    (v: { result?: unknown; error?: { code: number; message: string } }) => void
  >();
  const notifications: { method: string; params: Record<string, unknown> }[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else notifications.push({ method: m.method, params: m.params });
  });
  return {
    notifications,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{
        result?: unknown;
        error?: { code: number; message: string };
      }>((resolve) => pending.set(id, resolve));
      if (response.error) throw new Error(`${response.error.code}: ${response.error.message}`);
      return response.result as T;
    },
  };
}

async function eventually(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(check()).toBe(true);
}

/** Every session record this client has been handed, oldest first. */
function sessions(client: {
  notifications: { method: string; params: Record<string, unknown> }[];
}): { status: string; statusDetail?: string }[] {
  return client.notifications
    .filter((n) => n.method === 'session.updated')
    .map((n) => (n.params as { session: { status: string; statusDetail?: string } }).session);
}

describe('runner error detail', () => {
  it('reaches the session broadcast, the list reply, and the log file', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    expect(lastRunner).toBeDefined();

    lastRunner!.fail(FAILURE);

    await eventually(() => sessions(client).some((s) => s.status === 'error'));
    const errored = sessions(client).find((s) => s.status === 'error');
    expect(errored?.statusDetail).toBe(FAILURE);

    // A client that arrives after the fact reads the same reason, even though
    // the error detached the runner and left the derived status cold.
    const listed = await client.call<{ sessionId: string; statusDetail?: string }[]>(
      'sessions.list',
      {},
    );
    expect(listed.find((s) => s.sessionId === SESSION)?.statusDetail).toBe(FAILURE);

    const logged = readFileSync(logPath, 'utf8');
    expect(logged).toContain(FAILURE);
    expect(logged).toContain(SESSION);
    // Timestamped, one line per entry.
    const line = logged.split('\n').find((l) => l.includes(FAILURE))!;
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ERROR /);
    client.close();
  });

  it('drops the detail once the session leaves error', async () => {
    const client = await connect();
    // Resuming attaches a fresh runner, which is itself a new run.
    await client.call('sessions.resume', { sessionId: SESSION });
    lastRunner!.fail(FAILURE);
    await eventually(() => sessions(client).some((s) => s.status === 'error'));

    lastRunner!.recover();
    await eventually(() => {
      const last = sessions(client).at(-1);
      return last !== undefined && last.status !== 'error';
    });
    expect(sessions(client).at(-1)?.statusDetail).toBeUndefined();

    const listed = await client.call<{ sessionId: string; statusDetail?: string }[]>(
      'sessions.list',
      {},
    );
    expect(listed.find((s) => s.sessionId === SESSION)?.statusDetail).toBeUndefined();
    client.close();
  });
});
