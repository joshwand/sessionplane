// Regression coverage for TASK-93: sessions.interruptAndSend must resolve or
// fail within a bounded daemon-side wait, and a wait that times out must not
// leave a staged replacement that a later idle event delivers as a
// surprise duplicate. Before the fix, the daemon waited on the runner's
// interrupt-and-idle handshake with no timeout of its own, so a runner that
// never yielded (the back-to-back-turns case from the bug report) left the
// RPC hanging until the *client's* unrelated timeout gave up on it — and the
// staged send was still sitting in the daemon, ready to fire the moment the
// runner eventually did yield.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DaemonServer } from '../src/server.js';
import type {
  ModelChoice,
  PermissionDecision,
  Runner,
  RunnerContextUsage,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';
import type { UserContentBlock } from '../src/attachments.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-interrupt-timeout-'));
const SHORT_TIMEOUT_MS = 60;

/** Minimal runner whose interrupt() can be held open indefinitely, standing in for a turn that never yields. */
class HangingRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'starting';
  sent: string[] = [];
  interrupted = 0;
  private acknowledgeInterrupt: (() => void) | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(): Promise<void> {
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  async setPermissionMode(): Promise<void> {}
  async setModel(): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return [];
  }
  async getContextUsage(): Promise<RunnerContextUsage> {
    return { usedTokens: 0, maxTokens: 200_000 };
  }

  send(text: string, _attachments?: readonly UserContentBlock[]): void {
    this.sent.push(text);
    this.status = 'running';
    this.events.onStatus('running');
  }

  respondPermission(): boolean {
    return false;
  }

  /** Never resolves until the test explicitly releases it. */
  async interrupt(): Promise<void> {
    this.interrupted += 1;
    await new Promise<void>((resolve) => {
      this.acknowledgeInterrupt = resolve;
    });
    this.status = 'idle';
    this.events.onStatus('idle');
  }

  /** Lets a previously-hung interrupt() finally settle, simulating a late yield. */
  releaseHang(): void {
    const acknowledge = this.acknowledgeInterrupt;
    this.acknowledgeInterrupt = undefined;
    acknowledge?.();
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: HangingRunner | undefined;

beforeAll(async () => {
  server = new DaemonServer(
    {
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    },
    undefined,
    { interruptSendTimeoutMs: SHORT_TIMEOUT_MS },
  );
  server.runnerFactory = (events) => {
    lastRunner = new HangingRunner(events);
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

async function eventually(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(check()).toBe(true);
}

describe('sessions.interruptAndSend bounded wait', () => {
  it('rejects promptly instead of hanging when the runner never yields, and never delivers the stale replacement later', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    const runner = lastRunner!;

    const started = Date.now();
    await expect(
      client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement turn' }),
    ).rejects.toThrow(/timed out/i);
    const elapsed = Date.now() - started;
    // Bounded by the daemon's own timeout, not left to the caller's unrelated
    // RPC timeout (30s on the extension side) to eventually give up.
    expect(elapsed).toBeLessThan(2000);

    // The runner's interrupt() finally settles well after the daemon gave up
    // on it — the exact "eventually delivered" shape from the bug report.
    runner.releaseHang();
    await eventually(() => runner.status === 'idle');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runner.sent).toEqual(['old turn']);
    expect(runner.sent).not.toContain('replacement turn');

    // A fresh interrupt-and-send is accepted afterward — the timed-out entry
    // did not leave the session permanently wedged.
    runner.status = 'running';
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'another turn' });
    const retry = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'second replacement' });
    await eventually(() => runner.interrupted === 2);
    runner.releaseHang();
    await expect(retry).resolves.toEqual({ ok: true });
    expect(runner.sent).toContain('second replacement');
    client.close();
  });
});
