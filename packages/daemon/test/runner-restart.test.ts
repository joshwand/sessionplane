// Daemon-side runner restart (TASK-46): stop the runner and reattach to the
// same session id through the shared process-control seam.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ProviderProfile } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import { stopRunnerWithDeadline } from '../src/runner-process-control.js';
import { ClaudeSdkRunner } from '../src/runners/claude-sdk.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
  RunnerStatusError,
} from '../src/runners/runner.js';

const PRIMARY_SECRET = 'sk-primary-secret';
const SECONDARY_SECRET = 'sk-secondary-secret';
const THIRD_SECRET = 'sk-third-secret';

function profile(overrides: Partial<ProviderProfile> & { id: string }): ProviderProfile {
  return {
    displayName: overrides.id,
    baseUrl: `https://${overrides.id}.example`,
    harnesses: ['claude'],
    credentialEnvVar: `${overrides.id.toUpperCase()}_API_KEY`,
    catalog: [{ id: `${overrides.id}/opus`, canonical: 'claude-opus-4.1' }],
    primaryModel: `${overrides.id}/opus`,
    subagentModel: `${overrides.id}/opus`,
    ...overrides,
  };
}

const PRIMARY = profile({ id: 'primary' });
const SECONDARY = profile({ id: 'secondary' });
const THIRD = profile({ id: 'third' });
// No canonical overlap with PRIMARY at all, so translateModelId always fails
// for it: profiles.set must fall back to its own primaryModel.
const UNUSABLE = profile({
  id: 'unusable',
  catalog: [{ id: 'unusable/model', canonical: 'some-other-model' }],
  primaryModel: 'unusable/model',
  subagentModel: 'unusable/model',
});
const SECONDARY2_ALT_MODEL = 'secondary2/haiku';
// A second catalog entry, distinct from primaryModel, so a live model equal
// to it is only kept if the target catalog is consulted directly (AC5) —
// matching it would be indistinguishable from the ordinary fallback-to-
// primaryModel path if it were the same id as primaryModel.
const SECONDARY_WITH_ALT_MODEL = profile({
  id: 'secondary2',
  catalog: [
    { id: 'secondary2/opus', canonical: 'claude-opus-4.1' },
    { id: SECONDARY2_ALT_MODEL, canonical: 'claude-haiku-test' },
  ],
  primaryModel: 'secondary2/opus',
  subagentModel: 'secondary2/opus',
});

const QUOTA_ERROR: RunnerStatusError = { httpStatus: 429 };

/** Minimal runner double, trimmed to what profiles.set's tests exercise. */
class CapturingRunner implements Runner {
  readonly kind = 'capturing';
  status: RunnerStatus = 'idle';
  startedWith: RunnerStartOptions | undefined;
  sent: { text: string; attachments?: readonly unknown[] }[] = [];
  stopped = false;
  /** Awaited before start() reports 'idle', so a test can hold a switch open mid-flight. */
  gate: Promise<void> | undefined;
  /**
   * Awaited before stop() resolves, so a test can hold open the specific
   * window between the old runner leaving `this.runners` and the
   * replacement being registered — the gap `gate` above cannot reach, since
   * the replacement is already registered (if not yet started) by the time
   * a factory even constructs it.
   */
  stopGate: Promise<void> | undefined;
  readonly started: Promise<void>;
  private resolveStarted!: () => void;
  constructor(readonly events: RunnerEvents) {
    this.started = new Promise((resolve) => {
      this.resolveStarted = resolve;
    });
  }
  async start(options: RunnerStartOptions): Promise<string | void> {
    if (this.gate !== undefined) await this.gate;
    this.startedWith = options;
    this.events.onStatus('idle');
    this.resolveStarted();
  }
  send(text: string, attachments?: readonly unknown[]): void {
    this.sent.push(attachments === undefined ? { text } : { text, attachments });
  }
  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    if (this.stopGate !== undefined) await this.stopGate;
    this.stopped = true;
    this.events.onStatus('exited');
  }
  fail(detail: string, error: RunnerStatusError): void {
    this.events.onStatus('error', detail, error);
  }
}

let fixtureRoot: string;
let server: DaemonServer;
let port: number;
let token: string;
let runners: CapturingRunner[];
let runnerCreatedResolvers: ((runner: CapturingRunner) => void)[];

function pushRunner(runner: CapturingRunner): void {
  runners.push(runner);
  runnerCreatedResolvers.shift()?.(runner);
}

function nextRunnerCreated(): Promise<CapturingRunner> {
  return new Promise((resolve) => runnerCreatedResolvers.push(resolve));
}

async function nextRunnerStarted(): Promise<CapturingRunner> {
  const runner = await nextRunnerCreated();
  await runner.started;
  return runner;
}

async function waitForSwitchToSettle(daemon: DaemonServer, sessionId: string): Promise<void> {
  type QuotaSwitchWaiter = { waitForQuotaSwitch(sessionId: string): Promise<void> };
  return (daemon as unknown as QuotaSwitchWaiter).waitForQuotaSwitch(sessionId);
}

beforeEach(async () => {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-profile-set-rpc-'));
  runners = [];
  runnerCreatedResolvers = [];
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    const runner = new CapturingRunner(events);
    pushRunner(runner);
    return runner;
  };
  const info = await server.listen();
  port = info.port;
  token = info.token;
});

afterEach(async () => {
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
  const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  const notifications: { method: string; params: Record<string, unknown> }[] = [];
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (typeof m.method === 'string') notifications.push({ method: m.method, params: m.params });
  });
  return {
    close: () => socket.close(),
    async call<T>(method: string, params: unknown = {}): Promise<T> {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const response = await new Promise<{ result?: unknown; error?: { message: string } }>(
        (resolve) => pending.set(id, resolve),
      );
      if (response.error) throw new Error(response.error.message);
      return response.result as T;
    },
    async waitForSessionUpdate(
      predicate: (session: Record<string, unknown>) => boolean,
      timeoutMs = 10000,
    ): Promise<Record<string, unknown>> {
      const already = notifications.find(
        (n) => n.method === 'session.updated' && predicate(n.params['session'] as Record<string, unknown>),
      );
      if (already !== undefined) return already.params['session'] as Record<string, unknown>;
      return new Promise<Record<string, unknown>>((resolvePromise, reject) => {
        const onMessage = (data: unknown): void => {
          const m = JSON.parse(String(data));
          if (m.id !== undefined || m.method !== 'session.updated') return;
          const candidate = m.params['session'] as Record<string, unknown>;
          if (!predicate(candidate)) return;
          clearTimeout(timer);
          socket.off('message', onMessage);
          resolvePromise(candidate);
        };
        const timer = setTimeout(() => {
          socket.off('message', onMessage);
          reject(new Error('timed out waiting for session.updated matching predicate'));
        }, timeoutMs);
        socket.on('message', onMessage);
      });
    },
  };
}

describe('DaemonServer.restartRunner', () => {
  it('replaces the runner under the same session id, keeping model, permission mode and profile', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: SECONDARY, profileSecret: SECONDARY_SECRET }],
    });
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    first.events.onModelChanged?.('primary/opus');
    first.events.onPermissionModeChanged?.('plan');

    const restart = server.restartRunner(session.sessionId);
    const second = await nextRunnerStarted();
    const result = await restart;

    expect(result).toEqual({ ok: true, attachedSessionId: session.sessionId });
    expect(first.stopped).toBe(true);
    expect(second.startedWith?.sessionId).toBe(session.sessionId);
    expect(second.startedWith?.permissionMode).toBe('plan');
    expect(second.startedWith?.model).toBe('primary/opus');
    expect(second.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);
    expect(runners).toHaveLength(2);
    client.close();
  });

  it('keeps the profile of a session created with a profile and no fallbacks', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');

    const restart = server.restartRunner(session.sessionId);
    const second = await nextRunnerStarted();
    const result = await restart;

    expect(result).toEqual({ ok: true, attachedSessionId: session.sessionId });
    expect(second.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);
    client.close();
  });

  it('refuses while a turn is running and leaves the runner alone', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    first.status = 'running';
    await expect(server.restartRunner(session.sessionId)).rejects.toThrow(/in flight/);
    expect(first.stopped).toBe(false);
    expect(runners).toHaveLength(1);
    client.close();
  });

  it('rejects a session with no runner', async () => {
    await expect(server.restartRunner('missing')).rejects.toThrow(/no runner/);
  });

  /** Reaches into the daemon's private bookkeeping, which these tests assert on directly. */
  type Internals = {
    runners: Map<string, unknown>;
    quotaFailureInFlight: Set<string>;
    pendingPermissions: Map<string, Map<string, unknown>>;
    pendingSendsDuringSwitch: Map<string, unknown[]>;
    statusDetail: Map<string, string>;
    liveSubagentModel: Map<string, string>;
  };
  const internals = (): Internals => server as unknown as Internals;

  async function createPlainSession(client: Awaited<ReturnType<typeof connect>>): Promise<string> {
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
    });
    return session.sessionId;
  }

  it('refuses a second restart while one is in flight and releases the claim exactly once', async () => {
    const client = await connect();
    const sessionId = await createPlainSession(client);
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    let releaseStop: (() => void) | undefined;
    first.stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const releases: string[] = [];
    const guarded = server as unknown as { releaseSwitchGuard(id: string): void };
    const originalRelease = guarded.releaseSwitchGuard.bind(server);
    guarded.releaseSwitchGuard = (id) => {
      releases.push(id);
      originalRelease(id);
    };

    const restart = server.restartRunner(sessionId);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(server.restartRunner(sessionId)).rejects.toThrow();
    expect(internals().quotaFailureInFlight.has(sessionId)).toBe(true);

    releaseStop?.();
    const result = await restart;
    expect(result.ok).toBe(true);
    expect(internals().quotaFailureInFlight.has(sessionId)).toBe(false);
    expect(releases).toHaveLength(1);
    client.close();
  });

  it('reports queued sends and the failure reason when the reattach fails', async () => {
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) {
        runner.start = async () => {
          throw new Error('boom');
        };
      }
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const sessionId = await createPlainSession(client);
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    let releaseStop: (() => void) | undefined;
    first.stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });

    const restart = server.restartRunner(sessionId);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await client.call('sessions.send', { sessionId, text: 'queued during restart' });
    releaseStop?.();
    const result = await restart;

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.reason).toMatch(/reattach failed:[\s\S]*boom/);
    expect(result.reason).toMatch(/1 queued turn not delivered/);
    expect(internals().statusDetail.get(sessionId)).toBe(result.reason);
    expect(internals().pendingSendsDuringSwitch.has(sessionId)).toBe(false);
    expect(internals().quotaFailureInFlight.has(sessionId)).toBe(false);
    expect(internals().runners.has(sessionId)).toBe(false);
    client.close();
  });

  it('starts the replacement with the live subagent model', async () => {
    const withSub = profile({
      id: 'sub',
      catalog: [
        { id: 'sub/opus', canonical: 'claude-opus-4.1' },
        { id: 'sub/live', canonical: 'claude-haiku-test' },
      ],
      primaryModel: 'sub/opus',
      subagentModel: 'sub/opus',
    });
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: withSub,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: SECONDARY, profileSecret: SECONDARY_SECRET }],
    });
    internals().liveSubagentModel.set(session.sessionId, 'sub/live');

    const restart = server.restartRunner(session.sessionId);
    const second = await nextRunnerStarted();
    await restart;

    expect(second.startedWith?.profile?.env['CLAUDE_CODE_SUBAGENT_MODEL']).toBe('sub/live');
    client.close();
  });

  it('refuses while permission requests are pending, without stopping the runner', async () => {
    const client = await connect();
    const sessionId = await createPlainSession(client);
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    internals().pendingPermissions.set(sessionId, new Map([['req-1', {}]]));

    await expect(server.restartRunner(sessionId)).rejects.toThrow(/permission requests are pending/);
    expect(first.stopped).toBe(false);
    expect(internals().pendingPermissions.get(sessionId)?.size).toBe(1);
    expect(internals().quotaFailureInFlight.has(sessionId)).toBe(false);
    client.close();
  });

  it('refuses while a background task runs, because the real runner status elevates idle to running', async () => {
    const client = await connect();
    const sessionId = await createPlainSession(client);
    const first = runners[0];
    if (first === undefined) throw new Error('expected a runner');
    const real = new ClaudeSdkRunner(first.events);
    const inner = real as unknown as {
      statusValue: RunnerStatus;
      taskTracker: { apply(event: unknown): boolean };
    };
    inner.statusValue = 'idle';
    inner.taskTracker.apply({
      type: 'system',
      subtype: 'task_started',
      task_id: 'bg-1',
      description: 'long task',
      subagent_type: 'general-purpose',
      is_backgrounded: true,
    });
    expect(real.status).toBe('running');
    internals().runners.set(sessionId, real);

    await expect(server.restartRunner(sessionId)).rejects.toThrow(/background task/);
    expect(runners).toHaveLength(1);
    client.close();
  });
});

describe('stopRunnerWithDeadline', () => {
  it('gives up waiting on a wedged stop() after the deadline', async () => {
    const started = Date.now();
    await stopRunnerWithDeadline({ stop: () => new Promise<void>(() => {}) }, 30);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
  });

  it('swallows a rejecting stop() and returns promptly', async () => {
    const started = Date.now();
    await stopRunnerWithDeadline({ stop: () => Promise.reject(new Error('stop failed')) }, 5000);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
