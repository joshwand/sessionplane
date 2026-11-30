// B25: a runner status flap used to re-enumerate the whole transcript store
// on every broadcast (via findSessionAnywhere), even though nothing about a
// status change requires re-reading the session's cold, disk-derived fields.
// Once a session has been published once, a later status broadcast for it
// should answer from the remembered record instead of touching the store.

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { Session } from '@sessionplane/protocol';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-status-cache-'));
const PROJECT_CWD = join(fixtureRoot, 'repo');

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
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) {
      pending.get(m.id)?.(m);
      return;
    }
    if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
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

describe('status broadcasts reuse the published record', () => {
  it('does not re-enumerate the store for a session it has already published', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', {
      cwd: PROJECT_CWD,
    });
    const runner = ScriptedRunner.last;
    expect(runner).toBeDefined();

    // sessions.create plus the runner's own 'idle' announcement have already
    // published the session at least once; whatever store reads that cost is
    // not what this test is about, so the spy starts counting fresh here.
    const findSession = vi.spyOn(server.sessions, 'findSession');

    runner?.to('running');
    await eventually(() =>
      client.updates.some((s) => s.sessionId === session.sessionId && s.status === 'running'),
    );
    runner?.to('needs-input');
    await eventually(() =>
      client.updates.some((s) => s.sessionId === session.sessionId && s.status === 'needs-input'),
    );
    runner?.to('idle');
    await eventually(() =>
      client.updates.some(
        (s, i) =>
          s.sessionId === session.sessionId &&
          s.status === 'idle' &&
          i === client.updates.length - 1,
      ),
    );

    expect(findSession).not.toHaveBeenCalled();
    findSession.mockRestore();
    client.close();
  });
});
