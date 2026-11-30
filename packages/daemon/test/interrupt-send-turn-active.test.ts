// Regression coverage for TASK-93's remaining half of 5.2(b): even with the
// bounded wait from interrupt-send-timeout.test.ts, sessions.interruptAndSend
// still could not deliver while a session's `status` looked busy only
// because a background task was running (turn already idle), and for Claude
// specifically it waited for an idle event that back-to-back turns driven by
// task notifications never produce. This file exercises the fix: a runner
// reports `turnActive` separate from `status`, and a runner may declare
// `sendsAfterInterruptAck` to skip the idle wait entirely (design decisions
// 6.2 increment C and 6.3.A/6.3.B in agent-lifecycle.md).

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

const SHORT_TIMEOUT_MS = 60;

/**
 * Stand-in for ClaudeSdkRunner: declares sendsAfterInterruptAck, and its
 * `turnActive` can be false while `status` still reports 'running' -- the
 * exact idle-with-background-tasks shape from claude-sdk.ts's status getter.
 */
class ClaudeLikeRunner implements Runner {
  readonly kind = 'fake-claude';
  readonly sendsAfterInterruptAck = true;
  status: RunnerStatus = 'starting';
  turnActive = false;
  sent: string[] = [];
  interrupted = 0;
  statusEvents: RunnerStatus[] = [];
  private acknowledgeInterrupt: (() => void) | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(): Promise<void> {
    this.status = 'idle';
    this.turnActive = false;
    this.statusEvents.push('idle');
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
    this.turnActive = true;
    this.statusEvents.push('running');
    this.events.onStatus('running');
  }

  respondPermission(): boolean {
    return false;
  }

  /** Turn ends (turnActive false) but never emits an idle status event, standing in for a background task keeping `status` elevated. */
  goIdleWithBackgroundTask(): void {
    this.turnActive = false;
    this.status = 'running';
  }

  /** Resolves once the test calls acknowledge(); on resolution the turn ends but, like the SDK's own queue, no idle event fires. */
  async interrupt(): Promise<void> {
    this.interrupted += 1;
    await new Promise<void>((resolve) => {
      this.acknowledgeInterrupt = resolve;
    });
    this.turnActive = false;
  }

  acknowledge(): void {
    const acknowledge = this.acknowledgeInterrupt;
    this.acknowledgeInterrupt = undefined;
    acknowledge?.();
  }

  async stop(): Promise<void> {
    this.status = 'exited';
    this.statusEvents.push('exited');
    this.events.onStatus('exited');
  }
}

/** Stand-in for CodexRunner: no sendsAfterInterruptAck, so interruptAndSend must wait for an idle event. */
class CodexLikeRunner implements Runner {
  readonly kind = 'fake-codex';
  status: RunnerStatus = 'starting';
  turnActive = false;
  sent: string[] = [];
  interrupted = 0;
  private acknowledgeInterrupt: (() => void) | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(): Promise<void> {
    this.status = 'idle';
    this.turnActive = false;
    this.events.onStatus('idle');
  }

  async setPermissionMode(): Promise<void> {}
  async listModels(): Promise<ModelChoice[]> {
    return [];
  }
  async getContextUsage(): Promise<RunnerContextUsage> {
    return { usedTokens: 0, maxTokens: 200_000 };
  }

  send(text: string, _attachments?: readonly UserContentBlock[]): void {
    this.sent.push(text);
    this.status = 'running';
    this.turnActive = true;
    this.events.onStatus('running');
  }

  respondPermission(): boolean {
    return false;
  }

  /** Acknowledges promptly, like turn/interrupt's own RPC ack, but the turn itself stays live until turn/completed -- which this fake never sends. */
  async interrupt(): Promise<void> {
    this.interrupted += 1;
    await new Promise<void>((resolve) => {
      this.acknowledgeInterrupt = resolve;
    });
  }

  acknowledge(): void {
    const acknowledge = this.acknowledgeInterrupt;
    this.acknowledgeInterrupt = undefined;
    acknowledge?.();
  }

  async stop(): Promise<void> {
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

describe('sessions.interruptAndSend: turnActive and sendsAfterInterruptAck', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-interrupt-turnactive-'));
  let server: DaemonServer;
  let port: number;
  let token: string;
  let lastRunner: ClaudeLikeRunner | undefined;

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
      lastRunner = new ClaudeLikeRunner(events);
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

  it('sends promptly without interrupting when no turn is active, even if the session looks busy', async () => {
    const client = await connect(port, token);
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    // Turn already ended, but a background task keeps `status` elevated --
    // the exact shape claude-sdk.ts's status getter produces.
    runner.goIdleWithBackgroundTask();
    expect(runner.status).toBe('running');

    const started = Date.now();
    const result = await client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'direct send' });
    const elapsed = Date.now() - started;

    expect(result).toEqual({ ok: true });
    expect(runner.interrupted).toBe(0);
    expect(runner.sent).toContain('direct send');
    // Well under even the shortened timeout -- this must not wait at all.
    expect(elapsed).toBeLessThan(SHORT_TIMEOUT_MS);
    client.close();
  });

  it('queues behind an in-flight quota/profile switch instead of sending straight to the runner, like sessions.send', async () => {
    const client = await connect(port, token);
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    // No turn active (background task only) -- the state that makes this
    // branch reachable at all -- but a quota/manual switch is in flight, the
    // same window sessions.send's own queueing guards (the superseded
    // runner can still be registered here while its replacement is not yet
    // ready to receive input).
    runner.goIdleWithBackgroundTask();
    const internals = server as unknown as {
      quotaFailureInFlight: Set<string>;
      pendingSendsDuringSwitch: Map<string, { text: string; attachments?: unknown }[]>;
    };
    internals.quotaFailureInFlight.add(session.sessionId);

    const result = await client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'queued during switch' });

    expect(result).toEqual({ ok: true });
    // Queued exactly like sessions.send would, not delivered straight to the
    // superseded runner.
    expect(runner.sent).not.toContain('queued during switch');
    expect(runner.interrupted).toBe(0);
    expect(internals.pendingSendsDuringSwitch.get(session.sessionId)).toEqual([{ text: 'queued during switch' }]);

    internals.quotaFailureInFlight.delete(session.sessionId);
    internals.pendingSendsDuringSwitch.delete(session.sessionId);
    client.close();
  });

  it('sends right after interrupt() resolves when a turn is active, without waiting for an idle event', async () => {
    const client = await connect(port, token);
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'old turn' });
    expect(runner.turnActive).toBe(true);

    const statusEventsBeforeInterrupt = runner.statusEvents.length;
    const started = Date.now();
    const pending = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement' });
    // Let the RPC reach runner.interrupt() before acknowledging it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runner.interrupted).toBe(1);
    runner.acknowledge();
    const result = await pending;
    const elapsed = Date.now() - started;

    expect(result).toEqual({ ok: true });
    expect(runner.sent).toContain('replacement');
    expect(elapsed).toBeLessThan(SHORT_TIMEOUT_MS);
    // No idle event was ever emitted between the interrupt and the send --
    // the send-after-ack path does not wait for one.
    const eventsDuring = runner.statusEvents.slice(statusEventsBeforeInterrupt);
    expect(eventsDuring).not.toContain('idle');
    client.close();
  });

  it('still times out a hung interrupt and never delivers the stale replacement later', async () => {
    const client = await connect(port, token);
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'first turn' });

    const started = Date.now();
    await expect(
      client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'never delivered' }),
    ).rejects.toThrow(/timed out/i);
    expect(Date.now() - started).toBeLessThan(2000);

    // The interrupt finally resolves well after the daemon gave up on it.
    runner.acknowledge();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runner.sent).not.toContain('never delivered');
    client.close();
  });
});

describe('sessions.interruptAndSend: Codex-like runner without sendsAfterInterruptAck', () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-interrupt-codexlike-'));
  let server: DaemonServer;
  let port: number;
  let token: string;
  let lastRunner: CodexLikeRunner | undefined;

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
      lastRunner = new CodexLikeRunner(events);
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

  it('waits for idle, and on timeout rejects with a message describing the turn instead of a bare timeout', async () => {
    const client = await connect(port, token);
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', { cwd: fixtureRoot });
    const runner = lastRunner!;
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'codex turn' });

    const pending = client.call('sessions.interruptAndSend', { sessionId: session.sessionId, text: 'replacement' });
    // The interrupt RPC itself acknowledges promptly -- Codex's turn/interrupt
    // does too -- but the turn stays live until turn/completed, which this
    // fake never sends, so the wait-for-idle path still has to time out.
    await new Promise((resolve) => setTimeout(resolve, 10));
    runner.acknowledge();

    await expect(pending).rejects.toThrow(/timed out/i);
    await expect(pending).rejects.toThrow(/has not finished after interrupt/i);
    expect(runner.sent).not.toContain('replacement');
    client.close();
  });
});
