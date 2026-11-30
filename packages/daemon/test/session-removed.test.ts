// The two events the daemon owes clients about things disappearing or
// changing under them: session.removed when a transcript leaves the store, and
// daemon.status when the auth flag flips. Both hang off the mechanism that
// actually observes the change — a full store scan, and the observer's watch
// of daemon-auth-status.json — rather than off a timer.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DaemonStatus, Session } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-removed-'));
const claudeDir = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/removed';
const projectDir = join(claudeDir, 'projects', '-Users-test-removed');
const AUTH_FLAG_PATH = join(claudeDir, 'daemon-auth-status.json');
const projectsDir = join(claudeDir, 'projects');
const READABLE_MODE = 0o755;
const UNREADABLE_MODE = 0o000;

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: IdleRunner | undefined;

/**
 * A runner that attaches and then does nothing until the test ends it. The
 * tests here care only about whether a session has a runner attached, so the
 * turn-taking half of the interface is inert.
 */
class IdleRunner implements Runner {
  readonly kind = 'idle';
  status: RunnerStatus = 'starting';
  constructor(readonly events: RunnerEvents) {}

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(_text: string): void {}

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

function writeSession(sessionId: string): string {
  const path = join(projectDir, `${sessionId}.jsonl`);
  writeFileSync(
    path,
    JSON.stringify({
      type: 'user',
      uuid: `u-${sessionId}`,
      parentUuid: null,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  return path;
}

beforeAll(async () => {
  mkdirSync(projectDir, { recursive: true });
  server = new DaemonServer({
    claudeDir,
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
    codexHome: undefined,
  });
  server.runnerFactory = (events) => {
    lastRunner = new IdleRunner(events);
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
  const events: Notification[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) {
      pending.get(m.id)?.(m);
      return;
    }
    events.push({ method: m.method, params: m.params });
  });
  return {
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

describe('session.removed', () => {
  it('announces a session whose transcript left the store', async () => {
    const sessionId = '11111111-1111-1111-1111-111111111111';
    const path = writeSession(sessionId);
    const client = await connect();
    const listed = await client.call<Session[]>('sessions.list');
    expect(listed.some((s) => s.sessionId === sessionId)).toBe(true);

    // Another client deletes the transcript. Nothing watches every transcript
    // file, so the next full scan is where the daemon learns of it.
    unlinkSync(path);
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');

    await eventually(() =>
      client.events.some(
        (e) => e.method === 'session.removed' && e.params['sessionId'] === sessionId,
      ),
    );
    client.close();
  });

  it('says nothing about sessions that are still there', async () => {
    const sessionId = '22222222-2222-2222-2222-222222222222';
    writeSession(sessionId);
    const client = await connect();
    await client.call<Session[]>('sessions.list');
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');

    expect(client.events.filter((e) => e.method === 'session.removed')).toEqual([]);
    client.close();
  });

  it('holds a removal back while a runner is attached and offers it again after', async () => {
    const sessionId = '33333333-3333-3333-3333-333333333333';
    const path = writeSession(sessionId);
    const client = await connect();
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');
    await client.call('sessions.resume', { sessionId });

    // The transcript goes while the runner still holds the session. Announcing
    // it removed now would strike a row the runner is still driving.
    unlinkSync(path);
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');
    expect(
      client.events.some(
        (e) => e.method === 'session.removed' && e.params['sessionId'] === sessionId,
      ),
    ).toBe(false);

    // The runner ends. The held-back id was kept, so the next scan can still
    // name it; forgetting it would leave a dead row on every idle client.
    await lastRunner?.stop();
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'session.removed' && e.params['sessionId'] === sessionId,
      ),
    );
    client.close();
  });

  it('announces a created session whose scanned transcript is deleted', async () => {
    const client = await connect();
    const cwd = join(fixtureRoot, 'created-project');
    mkdirSync(cwd, { recursive: true });
    const { session } = await client.call<{ session: Session }>('sessions.create', { cwd });
    // The runner goes first, so what remains is only the `created` placeholder
    // the daemon keeps until the transcript shows up.
    await lastRunner?.stop();

    // The transcript appears and a scan sees it, which is the moment the
    // placeholder stops standing for anything.
    mkdirSync(dirname(session.transcriptPath), { recursive: true });
    writeFileSync(
      session.transcriptPath,
      JSON.stringify({
        type: 'user',
        uuid: `u-${session.sessionId}`,
        parentUuid: null,
        cwd,
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) + '\n',
    );
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');

    // The state the guard used to trip on: the placeholder still sitting in
    // `created` when the scan reports the transcript gone. Whether the daemon
    // has evicted it by then depends on which lookup happened to run first, so
    // this seeds the placeholder rather than racing for it.
    const created = (server as unknown as { created: Map<string, Session> }).created;
    created.set(session.sessionId, session);

    unlinkSync(session.transcriptPath);
    server.sessions.invalidate();
    const remaining = await client.call<Session[]>('sessions.list');
    await eventually(() =>
      client.events.some(
        (e) => e.method === 'session.removed' && e.params['sessionId'] === session.sessionId,
      ),
    );
    // And the stale placeholder is gone with it, rather than re-listing a
    // session that has no transcript.
    expect(remaining.some((s) => s.sessionId === session.sessionId)).toBe(false);
    client.close();
  });

  it('says nothing, and keeps listing what it knew, when the store cannot be read', async () => {
    const sessionId = '44444444-4444-4444-4444-444444444444';
    writeSession(sessionId);
    const client = await connect();
    server.sessions.invalidate();
    const before = await client.call<Session[]>('sessions.list');
    expect(before.some((s) => s.sessionId === sessionId)).toBe(true);

    // A transient IO failure over the whole store. Every session is absent
    // from this scan, and none of them is gone: reading the shortfall as
    // deletion would tell clients to drop every row and every pin on them.
    chmodSync(projectsDir, UNREADABLE_MODE);
    try {
      server.sessions.invalidate();
      const during = await client.call<Session[]>('sessions.list');
      expect(during.some((s) => s.sessionId === sessionId)).toBe(true);
    } finally {
      chmodSync(projectsDir, READABLE_MODE);
    }
    expect(client.events.filter((e) => e.method === 'session.removed')).toEqual([]);

    // And the store coming back is not a resurrection event either.
    server.sessions.invalidate();
    await client.call<Session[]>('sessions.list');
    expect(client.events.filter((e) => e.method === 'session.removed')).toEqual([]);
    client.close();
  });
});

describe('daemon.status', () => {
  it('pushes the auth flag when it flips, in both directions', async () => {
    const client = await connect();
    // The observer's watch of daemon-auth-status.json is the mechanism; the
    // refresh it would run on a file event is driven by hand here.
    writeFileSync(AUTH_FLAG_PATH, JSON.stringify({ status: 'auth_required' }));
    await server.observer.refresh();
    await eventually(() => client.events.some((e) => e.method === 'daemon.status'));
    const raised = client.events.filter((e) => e.method === 'daemon.status').at(-1);
    const raisedStatus = raised?.params['status'] as DaemonStatus;
    expect(raisedStatus.authRequired).toBe(true);
    // The rest of the payload is the same one the RPC serves.
    expect(raisedStatus.pid).toBe(process.pid);
    expect(raisedStatus.startedAt).toBe(server.startedAt);

    unlinkSync(AUTH_FLAG_PATH);
    await server.observer.refresh();
    await eventually(
      () => client.events.filter((e) => e.method === 'daemon.status').length === 2,
    );
    const cleared = client.events.filter((e) => e.method === 'daemon.status').at(-1);
    expect((cleared?.params['status'] as DaemonStatus).authRequired).toBeUndefined();
    client.close();
  });

  it('stays quiet while the flag is unchanged', async () => {
    const client = await connect();
    await server.observer.refresh();
    await server.observer.refresh();
    expect(client.events.filter((e) => e.method === 'daemon.status')).toEqual([]);
    client.close();
  });
});
