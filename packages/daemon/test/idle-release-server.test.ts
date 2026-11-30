// Server-level idle release: an attached runner nobody references is stopped
// after the grace period, the session reads as not attached afterwards, and a
// resume starts a new runner with the permission mode and model it had.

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

const GRACE_MS = 40;
const SETTLE_MS = GRACE_MS * 6;
const SESSION = '5a1d0c3e-1111-4222-8333-944455556666';
const MODE = 'acceptEdits';
const MODEL = 'claude-sonnet-4-5';
const PROJECT_DIR = '-Users-test-idle';

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  stopped = false;
  startOptions: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}
  async start(options: RunnerStartOptions): Promise<void> {
    this.startOptions = options;
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  send(): void {
    this.status = 'running';
    this.events.onStatus('running');
  }
  finishTurn(): void {
    this.status = 'idle';
    this.events.onStatus('idle');
  }
  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

async function connect(port: number, token: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  let nextId = 1;
  const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string } }) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  return {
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

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('idle runner release', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-idle-release-'));
  const claudeDir = join(fixtureRoot, '.claude');
  let server: DaemonServer;
  let port: number;
  let token: string;
  const runners: FakeRunner[] = [];

  beforeAll(async () => {
    const projectDir = join(claudeDir, 'projects', PROJECT_DIR);
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, `${SESSION}.jsonl`),
      [
        { type: 'permission-mode', permissionMode: MODE, sessionId: SESSION },
        {
          type: 'user',
          uuid: 'u1',
          parentUuid: null,
          sessionId: SESSION,
          cwd: fixtureRoot,
          timestamp: '2026-08-01T00:00:00.000Z',
          message: { role: 'user', content: 'hello' },
        },
      ].map((line) => JSON.stringify(line)).join('\n') + '\n',
    );
    server = new DaemonServer(
      { claudeDir, claudeStateFile: join(fixtureRoot, '.claude.json'), stateDir: join(fixtureRoot, '.sessionplane') },
      undefined,
      { idleReleaseGraceMs: GRACE_MS },
    );
    server.runnerFactory = (events) => {
      const runner = new FakeRunner(events);
      runners.push(runner);
      return runner;
    };
    const info = await server.listen();
    port = info.port;
    token = info.token;
  });

  afterAll(async () => {
    await server.close();
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  const sessionRow = async (client: Awaited<ReturnType<typeof connect>>) => {
    const sessions = await client.call<Array<{ sessionId: string; status: string; liveness?: string }>>('sessions.list', {});
    return sessions.find((s) => s.sessionId === SESSION);
  };

  it('stops an unreferenced idle runner, reports not attached, and resumes it with the same mode and model', async () => {
    const client = await connect(port, token);
    await client.call('sessions.resume', { sessionId: SESSION, model: MODEL });
    const first = runners[runners.length - 1]!;
    expect(first.startOptions?.permissionMode).toBe(MODE);
    expect(first.startOptions?.model).toBe(MODEL);

    await sleep(SETTLE_MS);

    expect(first.stopped).toBe(true);
    const row = await sessionRow(client);
    expect(row?.liveness).not.toBe('attached');
    expect(row?.status).not.toBe('error');
    await expect(client.call('sessions.send', { sessionId: SESSION, text: 'hi' })).rejects.toThrow(/has no runner/);

    await client.call('sessions.resume', { sessionId: SESSION, model: MODEL });
    const second = runners[runners.length - 1]!;
    expect(second).not.toBe(first);
    expect(second.startOptions?.permissionMode).toBe(MODE);
    expect(second.startOptions?.model).toBe(MODEL);
    client.close();
  });

  it('keeps a subscribed session, and releases it after the last subscriber leaves', async () => {
    const client = await connect(port, token);
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = runners[runners.length - 1]!;
    await client.call('sessions.subscribe', { sessionId: SESSION });
    await sleep(SETTLE_MS);
    expect(runner.stopped).toBe(false);

    await client.call('sessions.unsubscribe', { sessionId: SESSION });
    await sleep(SETTLE_MS);
    expect(runner.stopped).toBe(true);
    client.close();
  });

  it('does not release while a turn is running, and releases after it finishes', async () => {
    const client = await connect(port, token);
    await client.call('sessions.resume', { sessionId: SESSION });
    const runner = runners[runners.length - 1]!;
    await client.call('sessions.send', { sessionId: SESSION, text: 'work' });
    await sleep(SETTLE_MS);
    expect(runner.stopped).toBe(false);

    runner.finishTurn();
    await sleep(SETTLE_MS);
    expect(runner.stopped).toBe(true);
    client.close();
  });
});
