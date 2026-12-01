// Every path that publishes a session goes through one decorator, and a dead
// runner's undecided permission requests do not outlive it.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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
import type { Session } from '@sessionplane/protocol';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-publish-'));
const PROJECT_CWD = join(fixtureRoot, 'repo');

/** A runner the test drives by hand through its recorded events. */
class ScriptedRunner implements Runner {
  static last: ScriptedRunner | undefined;
  readonly kind = 'scripted';
  status: RunnerStatus = 'starting';

  constructor(readonly events: RunnerEvents) {
    ScriptedRunner.last = this;
  }

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(_text: string): void {
    this.to('running');
  }

  /** Move the runner to a status and announce it, as the SDK loop would. */
  to(status: RunnerStatus): void {
    this.status = status;
    this.events.onStatus(status);
  }

  requestPermission(requestId: string, toolName: string): void {
    this.events.onPermissionRequest({ requestId, toolName, input: {} });
  }

  respondPermission(requestId: string, _decision: PermissionDecision): boolean {
    this.events.onPermissionResolved(requestId);
    return true;
  }

  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  async stop(): Promise<void> {
    this.to('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;

beforeAll(async () => {
  mkdirSync(PROJECT_CWD, { recursive: true });
  mkdirSync(join(fixtureRoot, '.claude', 'projects'), { recursive: true });
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => new ScriptedRunner(events);
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterAll(async () => {
  await server.close();
  rmSync(fixtureRoot, { recursive: true, force: true });
});

interface Notification {
  method: string;
  params: Record<string, unknown>;
}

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
  const updates: Session[] = [];
  const events: Notification[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) {
      pending.get(m.id)?.(m);
      return;
    }
    events.push({ method: m.method, params: m.params });
    if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
    events,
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

describe('publish paths agree with each other', () => {
  it('a created session is published decorated, not hand-built', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    // The hand-built record said status 'idle' with no runner overlay; what
    // the client gets now is what the next sessions.list will also say.
    expect(session.liveness).toBe('attached');
    expect(session.origin).toBe('sessionplane');
    expect(session.activity).toBeUndefined();
    client.close();
  });

  it('a session with no transcript yet still gets status broadcasts', async () => {
    // Broadcasts sourced from the store alone, which does not know a session
    // that has not written its first line, so a brand new row froze at its
    // create-time text until the transcript appeared.
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    expect(runner).toBeDefined();
    runner?.to('running');

    await eventually(() =>
      client.updates.some((s) => s.sessionId === session.sessionId && s.status === 'running'),
    );
    const running = client.updates.find(
      (s) => s.sessionId === session.sessionId && s.status === 'running',
    );
    expect(running?.activity).toEqual({ summary: 'working', kind: 'running' });
    client.close();
  });
});

describe('pending permissions do not outlive their runner', () => {
  it('a runner that exits with a dialog open drops the request and says so', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    expect(runner).toBeDefined();

    runner?.requestPermission('req-leak', 'Edit');
    await eventually(() => client.events.some((e) => e.method === 'permission.request'));
    runner?.to('needs-input');
    await eventually(() =>
      client.updates.some(
        (s) => s.sessionId === session.sessionId && s.activity?.summary.startsWith('approve 1'),
      ),
    );

    runner?.to('exited');
    await eventually(() => client.events.some((e) => e.method === 'permission.resolved'));
    const resolved = client.events.filter((e) => e.method === 'permission.resolved');
    expect(resolved.some((e) => e.params.requestId === 'req-leak')).toBe(true);

    // Resuming the same session must not count the phantom: with the entry
    // still in the map, a later needs-input read "approve 2 file edits".
    const before = client.updates.length;
    await client.call('sessions.resume', { sessionId: session.sessionId });
    const resumed = ScriptedRunner.last;
    resumed?.requestPermission('req-real', 'Edit');
    resumed?.to('needs-input');
    await eventually(() =>
      client.updates
        .slice(before)
        .some((s) => s.sessionId === session.sessionId && s.status === 'needs-input'),
    );
    const blocked = client.updates
      .slice(before)
      .filter((s) => s.sessionId === session.sessionId && s.status === 'needs-input')
      .pop();
    expect(blocked?.activity?.summary).toMatch(/^approve 1 file edit/);
    client.close();
  });

  it('resolves each request once, even when a dying runner answers it late', async () => {
    // A runner can decide a request on its way out and report it after the
    // exit callback has already dropped and announced the same one. Clients
    // are idempotent, so this was never visible, but a request that is no
    // longer on the books has nothing left to announce.
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    expect(runner).toBeDefined();

    runner?.requestPermission('req-late', 'Edit');
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'permission.request' && e.params.request !== undefined,
      ),
    );
    const before = client.events.filter(
      (e) => e.method === 'permission.resolved' && e.params.requestId === 'req-late',
    ).length;
    expect(before).toBe(0);

    runner?.to('exited');
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'permission.resolved' && e.params.requestId === 'req-late',
      ),
    );
    // The runner's own resolution lands after the drop.
    runner?.events.onPermissionResolved('req-late');
    await new Promise((r) => setTimeout(r, 100));
    const resolved = client.events.filter(
      (e) => e.method === 'permission.resolved' && e.params.requestId === 'req-late',
    );
    expect(resolved.length).toBe(1);
    expect(resolved[0]?.params.sessionId).toBe(session.sessionId);
    client.close();
  });
});
