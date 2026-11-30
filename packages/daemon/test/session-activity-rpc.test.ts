// Activity subtitles reaching clients over session.updated: the wording is
// rebuilt against the status the client is about to see, for both a running
// turn and a session parked on a permission request.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-activity-'));
const SESSION = 'dddddddd-1111-2222-3333-444444444444';
const PROJECT_CWD = '/Users/test/beta';

/** Stays running until a permission request is resolved. */
class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  constructor(readonly events: RunnerEvents) {}

  async start(_options: RunnerStartOptions): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  send(_text: string): void {
    this.status = 'running';
    this.events.onStatus('running');
  }

  /** Test hook: make the already-observed running turn request permission. */
  requestPermission(): void {
    this.events.onPermissionRequest({
      requestId: 'req-1',
      toolName: 'Bash',
      input: { command: 'rm -rf build' },
    });
    this.status = 'needs-input';
    this.events.onStatus('needs-input');
  }

  respondPermission(requestId: string, _decision: PermissionDecision): boolean {
    this.events.onPermissionResolved(requestId);
    this.status = 'idle';
    this.events.onStatus('idle');
    return true;
  }

  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: FakeRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-beta');
  mkdirSync(projectDir, { recursive: true });
  const lines = [
    {
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'clean the build' },
    },
    {
      type: 'assistant',
      uuid: 'a1',
      parentUuid: 'u1',
      sessionId: SESSION,
      cwd: PROJECT_CWD,
      timestamp: '2026-08-01T00:00:01.000Z',
      message: {
        role: 'assistant',
        model: 'claude-x',
        content: [
          {
            type: 'tool_use',
            id: 't1',
            name: 'Edit',
            input: { file_path: `${PROJECT_CWD}/src/foo.ts` },
          },
        ],
      },
    },
  ];
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new FakeRunner(events);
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
  const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string } }) => void>();
  const updates: Session[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (m.method === 'session.updated') updates.push(m.params.session as Session);
  });
  return {
    updates,
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: { code: number; message: string } }>(
        (resolve) => pending.set(id, resolve),
      );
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

describe('activity on session records', () => {
  it('a listed cold session carries its turn count', async () => {
    const client = await connect();
    const sessions = await client.call<Session[]>('sessions.list', {});
    const session = sessions.find((s) => s.sessionId === SESSION);
    expect(session?.turnCount).toBe(1);
    client.close();
  });

  it('status broadcasts carry the running and blocked subtitles', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    await client.call('sessions.send', { sessionId: SESSION, text: 'go' });

    await eventually(() => client.updates.some((s) => s.status === 'running'));
    const running = client.updates.find((s) => s.status === 'running');
    expect(running?.activity).toEqual({ summary: 'editing src/foo.ts', kind: 'running' });

    lastRunner?.requestPermission();
    await eventually(() => client.updates.some((s) => s.status === 'needs-input'));
    const blocked = client.updates.find((s) => s.status === 'needs-input');
    expect(blocked?.activity?.kind).toBe('needs-input');
    expect(blocked?.activity?.summary).toMatch(/^approve 1 command/);

    await client.call('permissions.respond', {
      sessionId: SESSION,
      requestId: 'req-1',
      decision: 'allow',
    });
    await eventually(() => client.updates.some((s) => s.status === 'idle'));
    client.close();
  });
});
