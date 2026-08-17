// The two events the daemon owes clients about things disappearing or
// changing under them: session.removed when a transcript leaves the store, and
// daemon.status when the auth flag flips. Both hang off the mechanism that
// actually observes the change — a full store scan, and the observer's watch
// of daemon-auth-status.json — rather than off a timer.

import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DaemonStatus, Session } from '@vsagent/protocol';

import { DaemonServer } from '../src/server.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-removed-'));
const claudeDir = join(fixtureRoot, '.claude');
const PROJECT_CWD = '/Users/test/removed';
const projectDir = join(claudeDir, 'projects', '-Users-test-removed');
const AUTH_FLAG_PATH = join(claudeDir, 'daemon-auth-status.json');

let server: DaemonServer;
let port: number;
let token: string;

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
    vsagentDir: join(fixtureRoot, '.vsagent'),
    codexHome: undefined,
  });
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
