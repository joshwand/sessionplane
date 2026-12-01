// End-to-end RPC coverage for the provider-fallback chain (TASK-31.4 Brief
// 2): a quota-classified runner error moves a session onto the next profile
// in `profileFallbacks`, replaying the buffered turn; a non-quota error does
// not; a profile that cannot serve an equivalent model is skipped; the chain
// exhausting ends in one terminal error; and no fallback secret is ever
// echoed back over the wire.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProviderProfile } from '@sessionplane/protocol';
import { transcriptPathFor } from '@sessionplane/transcript';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
  RunnerStatusError,
} from '../src/runners/runner.js';

const PRIMARY_SECRET = 'sk-primary-secret';
const FALLBACK_SECRET = 'sk-fallback-secret';
const SECOND_FALLBACK_SECRET = 'sk-second-fallback-secret';
const UNUSABLE_SECRET = 'sk-unusable-secret';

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
const FALLBACK = profile({ id: 'fallback' });
const SECOND_FALLBACK = profile({ id: 'second-fallback' });
// No canonical overlap with PRIMARY at all, so translateModelId always fails
// for it: nextFallbackEntry must skip straight past it.
const UNUSABLE = profile({
  id: 'unusable',
  catalog: [{ id: 'unusable/model', canonical: 'some-other-model' }],
  primaryModel: 'unusable/model',
  subagentModel: 'unusable/model',
});

/**
 * Runner that records what it started with and what it was sent, and lets a
 * test drive its status. `remapSessionId` reproduces what Codex does: start()
 * returns a different session id than it was asked to launch under, and
 * attach() must remap its own bookkeeping (and the caller's) accordingly.
 */
class CapturingRunner implements Runner {
  readonly kind = 'capturing';
  status: RunnerStatus = 'idle';
  startedWith: RunnerStartOptions | undefined;
  sent: { text: string; attachments?: readonly unknown[] }[] = [];
  stopped = false;
  /**
   * When true, stop() fires a stray running->idle transition before doing
   * anything else — simulating ClaudeSdkRunner's consume loop (claude-sdk.ts
   * :284,315,321) draining further and reporting more status while stop()'s
   * own `await this.consumeLoop` is still in flight. Regression coverage for
   * F1: the detach-window epoch-guard hole.
   */
  strayDuringStop = false;
  /**
   * When true, stop() never resolves — simulating a wedged subprocess whose
   * consume loop will not terminate. Regression coverage for F2: a hung
   * stop() must not be allowed to wedge the whole session.
   */
  hangOnStop = false;
  /**
   * When true, start() awaits `gate` (if set) and then throws instead of
   * completing — simulating a reattach that genuinely fails, after a real
   * async gap a racing RPC can land in. Regression coverage for F3/F4.
   */
  failStartAfterGate = false;
  remapSessionId: string | undefined;
  /** Awaited before start() reports 'idle', so a test can hold a switch open mid-flight. */
  gate: Promise<void> | undefined;
  /** Resolves once start() has finished (startedWith populated, status reported). */
  readonly started: Promise<void>;
  /** Resolves once stop() has finished. */
  readonly stoppedPromise: Promise<void>;
  private resolveStarted!: () => void;
  private resolveStopped!: () => void;
  private sendWaiters: { count: number; resolve: () => void }[] = [];
  constructor(readonly events: RunnerEvents) {
    this.started = new Promise((resolve) => {
      this.resolveStarted = resolve;
    });
    this.stoppedPromise = new Promise((resolve) => {
      this.resolveStopped = resolve;
    });
  }

  async start(options: RunnerStartOptions): Promise<string | void> {
    if (this.gate !== undefined) await this.gate;
    if (this.failStartAfterGate) throw new Error('reattach exploded');
    this.startedWith = options;
    this.events.onStatus('idle');
    this.resolveStarted();
    if (this.remapSessionId !== undefined) return this.remapSessionId;
  }
  send(text: string, attachments?: readonly unknown[]): void {
    this.sent.push(attachments === undefined ? { text } : { text, attachments });
    this.sendWaiters = this.sendWaiters.filter((w) => {
      if (this.sent.length < w.count) return true;
      w.resolve();
      return false;
    });
  }
  /** Resolves once send() has been called at least `count` times — the
   * direct signal for assertions on `sent`, rather than a session-update
   * notification that can arrive before the replay actually lands. */
  waitForSendCount(count: number): Promise<void> {
    if (this.sent.length >= count) return Promise.resolve();
    return new Promise((resolve) => {
      this.sendWaiters.push({ count, resolve });
    });
  }
  /** Times interrupt() was called — regression coverage for F8. */
  interruptCalls = 0;
  async interrupt(): Promise<void> {
    this.interruptCalls++;
  }
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    if (this.strayDuringStop) {
      this.events.onStatus('running');
      this.events.onStatus('idle');
    }
    if (this.hangOnStop) {
      // Deliberately never resolves and never emits 'exited'.
      return new Promise<void>(() => undefined);
    }
    this.stopped = true;
    this.events.onStatus('exited');
    this.resolveStopped();
  }

  fail(detail: string, error: RunnerStatusError): void {
    this.events.onStatus('error', detail, error);
  }
}

// Mirrors server.ts's own QUOTA_SWITCH_STOP_TIMEOUT_MS (kept private there;
// this is the value the F2 regression test advances fake time past).
const QUOTA_SWITCH_STOP_TIMEOUT_MS_FOR_TEST = 5_000;

const QUOTA_ERROR: RunnerStatusError = { httpStatus: 429 };
const AUTH_ERROR: RunnerStatusError = { httpStatus: 401 };

let fixtureRoot: string;
let server: DaemonServer;
let port: number;
let token: string;
let runners: CapturingRunner[];
let runnerCreatedResolvers: ((runner: CapturingRunner) => void)[];

/**
 * Every test's runnerFactory override must push new runners through this
 * instead of `runners.push` directly, so `nextRunnerStarted` below has
 * something to resolve off of.
 *
 * No "already created" fast path here on purpose: a fast path would need a
 * queue of not-yet-claimed runners, and the very first runner (from
 * sessions.create, before any test calls nextRunnerStarted) would sit in
 * that queue and be handed back as a false match for the *next* runner a
 * test actually waits for. Callers only await this after triggering the
 * creation of a specific new runner (e.g. right after `fail()`), so
 * registering the resolver synchronously before that creation's async chain
 * runs is always in time.
 */
function pushRunner(runner: CapturingRunner): void {
  runners.push(runner);
  runnerCreatedResolvers.shift()?.(runner);
}

function nextRunnerCreated(): Promise<CapturingRunner> {
  return new Promise((resolve) => runnerCreatedResolvers.push(resolve));
}

/**
 * The direct signal for "a replacement runner exists and has finished
 * start()" — used in place of awaiting a session.updated notification
 * before asserting on `runners`. The daemon publishes activeProfileId
 * before the replacement runner is guaranteed to have finished starting, so
 * that notification is not proof the runner is there yet.
 */
async function nextRunnerStarted(): Promise<CapturingRunner> {
  const runner = await nextRunnerCreated();
  await runner.started;
  return runner;
}

// Headroom for the fake-timer tests below, which interleave faked setTimeout
// advances with real, unfaked fs and socket work. The deadline is a backstop
// only: advanceUntilSettled() drives those tests off the awaited result
// itself, not off a timer, so a healthy run finishes in well under a second.
vi.setConfig({ testTimeout: 20_000 });

/**
 * Advance the faked stop-timeout until `pending` actually resolves.
 *
 * The bounded wait's setTimeout is not scheduled until a real (unfaked)
 * findSessionAnywhere await inside handleQuotaFailure resolves, so there is no
 * fixed number of advances guaranteed to be enough: a fixed loop that ran out
 * before that fs work landed left the switch un-advanced and the caller
 * awaiting a runner that would never appear, hanging until the test deadline.
 * That is what made these tests flake under the concurrent load of a
 * full-package run, and only there. Drive off the real signal instead, and let
 * vitest's own deadline be the only bound.
 */
async function advanceUntilSettled<T>(pending: Promise<T>): Promise<T> {
  const stillPending = Symbol('pending');
  for (;;) {
    const raced = await Promise.race([
      pending,
      new Promise<typeof stillPending>((resolve) => setImmediate(() => resolve(stillPending))),
    ]);
    if (raced !== stillPending) return raced as T;
    await vi.advanceTimersByTimeAsync(QUOTA_SWITCH_STOP_TIMEOUT_MS_FOR_TEST);
  }
}

beforeEach(async () => {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-fallback-rpc-'));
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
  const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  const notifications: Notification[] = [];
  const rawMessages: string[] = [];
  socket.on('message', (data) => {
    const raw = String(data);
    rawMessages.push(raw);
    const m = JSON.parse(raw);
    if (m.id !== undefined) pending.get(m.id)?.(m);
    else if (typeof m.method === 'string') notifications.push({ method: m.method, params: m.params });
  });
  return {
    notifications,
    rawMessages,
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
    // Event-driven rather than poll-and-timeout: a fixed poll interval racing
    // a fixed deadline is fine on an idle machine, but under the load of the
    // full workspace suite running concurrently (six packages at once) the
    // deadline can elapse before the event loop gets back around to a check,
    // even though the matching notification arrived well within it. Resolving
    // directly off the socket's own 'message' event removes that race; the
    // timeout below is a safety net for a genuine hang, not part of the
    // normal detection path.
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

/**
 * Whitebox the daemon's own completion waiter rather than inferring completion
 * from `session.updated`: that notification can observe profileChainIndex
 * before the replacement runner, replay, and queued mid-switch sends finish.
 * The waiter resolves from handleQuotaFailure's finally after all of them.
 */
async function waitForSwitchToSettle(server: DaemonServer, sessionId: string): Promise<void> {
  type QuotaSwitchWaiter = { waitForQuotaSwitch(sessionId: string): Promise<void> };
  return (server as unknown as QuotaSwitchWaiter).waitForQuotaSwitch(sessionId);
}

describe('provider fallback chain over RPC', () => {
  it('replays the buffered turn on the next profile after quota exhaustion', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
      env: { SESSIONPLANE_FALLBACK_ENV: 'session-sentinel' },
    });
    expect(runners).toHaveLength(1);
    expect(runners[0]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    expect(runners[0]?.sent).toEqual([{ text: 'hello there' }]);

    runners[0]?.fail('rate limited', QUOTA_ERROR);

    const fallbackRunner = await nextRunnerStarted();
    await fallbackRunner.waitForSendCount(1);
    expect(runners).toHaveLength(2);
    expect(fallbackRunner.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(FALLBACK_SECRET);
    expect(fallbackRunner.startedWith?.profile?.env['SESSIONPLANE_FALLBACK_ENV']).toBe('session-sentinel');
    expect(fallbackRunner.startedWith?.model).toBe('fallback/opus');
    expect(fallbackRunner.sent).toEqual([{ text: 'hello there' }]);

    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    const history = updated['profileHistory'] as { profileId: string; statusDetail: string }[];
    expect(history).toHaveLength(1);
    expect(history[0]?.profileId).toBe('fallback');
    expect(history[0]?.statusDetail).toMatch(/primary/);
    expect(history[0]?.statusDetail).toMatch(/fallback/);

    client.close();
  });

  it('terminates with one clear error and no further retry once every profile is exhausted', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await nextRunnerStarted();
    expect(runners).toHaveLength(2);

    runners[1]?.fail('rate limited again', QUOTA_ERROR);
    const failed = await client.waitForSessionUpdate((s) => s['status'] === 'error');
    expect(runners).toHaveLength(2); // no third attempt: the chain is exhausted, not retried
    expect(failed['statusDetail']).toMatch(/exhausted/);
    expect(failed['sessionId']).toBe(session.sessionId);

    client.close();
  });

  it('does not fall back on a non-quota error, and surfaces it as today', async () => {
    const client = await connect();
    await client.call('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('bad credentials', AUTH_ERROR);
    const failed = await client.waitForSessionUpdate((s) => s['status'] === 'error');
    expect(runners).toHaveLength(1); // no fallback attempt at all
    expect(failed['statusDetail']).toBe('bad credentials');
    expect(failed['activeProfileId']).toBe('primary');

    client.close();
  });

  it('skips a profile in the chain that cannot serve an equivalent model', async () => {
    const client = await connect();
    await client.call('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [
        { profile: UNUSABLE, profileSecret: UNUSABLE_SECRET },
        { profile: FALLBACK, profileSecret: FALLBACK_SECRET },
      ],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    const fallbackRunner = await nextRunnerStarted();
    expect(runners).toHaveLength(2); // unusable was skipped, not attempted as a runner
    expect(fallbackRunner.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(FALLBACK_SECRET);
    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    expect(updated['activeProfileId']).toBe('fallback');

    client.close();
  });

  it('never echoes a fallback secret in any RPC response or notification', async () => {
    const client = await connect();
    await client.call('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');

    for (const raw of client.rawMessages) {
      expect(raw).not.toContain(PRIMARY_SECRET);
      expect(raw).not.toContain(FALLBACK_SECRET);
    }

    client.close();
  });

  it('stops the exhausted runner on switch, and a late exited from it does not detach the session', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await nextRunnerStarted();
    await runners[0]?.stoppedPromise;
    expect(runners).toHaveLength(2);
    expect(runners[0]?.stopped).toBe(true);

    // Simulate the exhausted runner's own consume loop finishing on its own
    // schedule, after the switch has already moved the session onto the
    // fallback runner. A late event from a superseded runner must not be
    // able to detach the session that has moved on.
    runners[0]?.events.onStatus('exited');

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'still there?' });
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }, { text: 'still there?' }]);

    client.close();
  });

  it("a fresh session's first-turn quota error re-attaches with fresh preserved, not as a resume", async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    expect(runners[0]?.startedWith?.fresh).toBe(true);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    const fallbackRunner = await nextRunnerStarted();

    expect(runners).toHaveLength(2);
    expect(fallbackRunner.startedWith?.fresh).toBe(true);

    client.close();
  });

  it('two near-simultaneous quota errors produce exactly one switch and one replay', async () => {
    // A three-entry chain: with only one fallback available, the second of
    // two racing quota errors would see profileChainIndex already advanced
    // past the last entry and take the (equally wrong, but differently
    // shaped) exhausted path instead of a second attach — that would hide
    // the missing guard rather than exercise it. A second fallback entry
    // gives the unguarded race somewhere real to advance to.
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [
        { profile: FALLBACK, profileSecret: FALLBACK_SECRET },
        { profile: SECOND_FALLBACK, profileSecret: SECOND_FALLBACK_SECRET },
      ],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    // Both fire from the same runner's status callback before either of the
    // resulting handleQuotaFailure calls has a chance to progress past its
    // in-flight guard.
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    runners[0]?.fail('rate limited', QUOTA_ERROR);

    const fallbackRunner = await nextRunnerStarted();
    await fallbackRunner.waitForSendCount(1);
    expect(runners).toHaveLength(2); // exactly one switch, not two
    expect(fallbackRunner.sent).toEqual([{ text: 'hello there' }]); // replayed exactly once

    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    const history = updated['profileHistory'] as { profileId: string }[];
    expect(history).toHaveLength(1);

    client.close();
  });

  it('a switch across an id remap still delivers the buffered turn', async () => {
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      // The runner created for the fallback attach (the second one) mints
      // its own session id on start, the way Codex does.
      if (runners.length === 1) runner.remapSessionId = 'fallback-thread-9';
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    const fallbackRunner = await nextRunnerStarted();
    await fallbackRunner.waitForSendCount(1);

    expect(runners).toHaveLength(2);
    expect(fallbackRunner.sent).toEqual([{ text: 'hello there' }]);

    client.close();
  });

  it('does not replay an already-completed turn on a later, unrelated quota error', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'delete the temp branch' });
    expect(runners[0]?.sent).toEqual([{ text: 'delete the temp branch' }]);
    // The turn runs and finishes normally — no quota error yet.
    runners[0]?.events.onStatus('running');
    runners[0]?.events.onStatus('idle');

    // A later quota-classified error with no fresh sessions.send behind it —
    // e.g. a reconnect that fails 429 — must not replay the turn that
    // already completed.
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await waitForSwitchToSettle(server, session.sessionId);

    expect(runners).toHaveLength(2);
    expect(runners[1]?.sent).toEqual([]);

    client.close();
  });

  it('clears fallback-chain state, including the secret, once a session is torn down under stopRunnersUnder', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.profileChains.has(session.sessionId)).toBe(true);
    expect(internals.bufferedTurns.has(session.sessionId)).toBe(true);

    // Whitebox: exercises the same private teardown path worktrees.remove
    // drives (stopRunnersUnder), without needing a real git worktree.
    await internals.stopRunnersUnder(fixtureRoot);

    expect(internals.profileChains.has(session.sessionId)).toBe(false);
    expect(internals.profileChainIndex.has(session.sessionId)).toBe(false);
    expect(internals.profileHistoryEntries.has(session.sessionId)).toBe(false);
    expect(internals.bufferedTurns.has(session.sessionId)).toBe(false);
    expect(internals.runnerFresh.has(session.sessionId)).toBe(false);
    expect(internals.runnerEpoch.has(session.sessionId)).toBe(false);
    expect(internals.liveSubagentModel.has(session.sessionId)).toBe(false);

    client.close();
  });

  it('buffers a sessions.send that arrives mid-switch and delivers it strictly after the replay', async () => {
    let releaseSecondStart: (() => void) | undefined;
    let secondRunnerCreated: (() => void) | undefined;
    const secondRunnerReady = new Promise<void>((resolve) => {
      secondRunnerCreated = resolve;
    });
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) {
        runner.gate = new Promise<void>((resolve) => {
          releaseSecondStart = resolve;
        });
        secondRunnerCreated?.();
      }
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    // Starts handleQuotaFailure; quotaFailureInFlight is set synchronously
    // before this call returns control here.
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    let switchSettled = false;
    let switchWaitError: unknown;
    // Start waiting before observing the held replacement start. The old
    // 1,000-setImmediate helper rejected here even though the switch was
    // correctly waiting on this test-controlled gate.
    const switchComplete = waitForSwitchToSettle(server, session.sessionId).then(
      () => {
        switchSettled = true;
      },
      (error: unknown) => {
        switchWaitError = error;
      },
    );

    // Arrives while the switch is gated open on the second runner's start().
    const sendDuringSwitch = client.call('sessions.send', {
      sessionId: session.sessionId,
      text: 'still there?',
    });
    await secondRunnerReady;
    await sendDuringSwitch; // must resolve (not throw NotAttached), even though nothing is attached yet
    expect(runners[1]?.sent).toEqual([]); // not delivered yet — still gated behind the switch

    try {
      for (let i = 0; i <= 1000; i++) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      expect(switchSettled).toBe(false);
      expect(switchWaitError).toBeUndefined();
    } finally {
      // Always release the replacement start so teardown cannot wait on this
      // test's gate if an assertion above fails.
      releaseSecondStart?.();
    }
    await switchComplete;
    expect(switchWaitError).toBeUndefined();
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }, { text: 'still there?' }]);

    client.close();
  });

  it("translates a second hop's subagent model from what is actually running, not the entry's declared default (AC7)", async () => {
    const PRIMARY_D = profile({
      id: 'primary-d',
      catalog: [
        { id: 'primary-d/opus', canonical: 'claude-opus-4.1' },
        { id: 'primary-d/haiku', canonical: 'claude-haiku-4.5' },
      ],
      primaryModel: 'primary-d/opus',
      subagentModel: 'primary-d/haiku',
    });
    const FALLBACK_D = profile({
      id: 'fallback-d',
      catalog: [
        { id: 'fallback-d/opus', canonical: 'claude-opus-4.1' },
        { id: 'fallback-d/haiku', canonical: 'claude-haiku-4.5' },
        { id: 'fallback-d/mini', canonical: 'fallback-d-only-mini' },
      ],
      primaryModel: 'fallback-d/opus',
      // Deliberately NOT 'fallback-d/haiku' — the designation nextFallbackEntry
      // actually selects for this hop, translated from PRIMARY_D's own
      // subagent model. A second hop that reads this declared default instead
      // of what is genuinely running translates from the wrong model.
      subagentModel: 'fallback-d/mini',
    });
    const SECOND_D = profile({
      id: 'second-d',
      catalog: [
        { id: 'second-d/opus', canonical: 'claude-opus-4.1' },
        { id: 'second-d/haiku', canonical: 'claude-haiku-4.5' },
      ],
      primaryModel: 'second-d/opus',
      subagentModel: 'second-d/haiku',
    });

    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY_D,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [
        { profile: FALLBACK_D, profileSecret: FALLBACK_SECRET },
        { profile: SECOND_D, profileSecret: SECOND_FALLBACK_SECRET },
      ],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await waitForSwitchToSettle(server, session.sessionId);
    expect(runners).toHaveLength(2);

    runners[1]?.fail('rate limited', QUOTA_ERROR);
    // 'fallback-d/mini' (the buggy source) has no counterpart in SECOND_D's
    // catalog, so the pre-fix code exhausts the chain here (failFallback)
    // instead of switching to it; waitForSwitchToSettle covers both outcomes
    // since it only tracks the in-flight guard, not which way the switch
    // resolved.
    await waitForSwitchToSettle(server, session.sessionId);
    const updated = await client.waitForSessionUpdate(
      (s) => s['activeProfileId'] === 'second-d' || s['status'] === 'error',
    );

    expect(updated['activeProfileId']).toBe('second-d');
    expect(runners).toHaveLength(3);
    expect(runners[2]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(SECOND_FALLBACK_SECRET);

    client.close();
  });

  it('publishes profileHistory as a copy, not the live array a later switch mutates in place', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await waitForSwitchToSettle(server, session.sessionId);
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');

    // Whitebox: decorate() merges profileHistoryEntries (the array
    // history.push mutates on the next switch) onto the record remember()
    // then caches as lastPublished. If decorate() assigned it by reference
    // instead of copying, these two would be the same array object, and a
    // later push would silently rewrite a record already handed to a client.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    const live = internals.profileHistoryEntries.get(session.sessionId);
    const published = internals.lastPublished.get(session.sessionId).profileHistory;
    expect(published).not.toBe(live);
    expect(published).toEqual(live);

    client.close();
  });

  it('F1: a stray running->idle from the old runner during the detach window does not lose the buffered turn', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    expect(runners[0]?.sent).toEqual([{ text: 'hello there' }]);

    // The old runner's own consume loop drains further (a further
    // running->idle) while handleQuotaFailure awaits its stop(). Pre-fix,
    // the epoch guard for this runner is not bumped until attach() runs
    // further down, so this stray idle-after-running still passes isLive()
    // and deletes bufferedTurns before the replay gets to use it.
    runners[0]!.strayDuringStop = true;
    runners[0]?.fail('rate limited', QUOTA_ERROR);

    const fallbackRunner = await nextRunnerStarted();
    await waitForSwitchToSettle(server, session.sessionId);
    expect(runners).toHaveLength(2);
    // Pre-fix this is [] — the buffered turn was wiped by the stray idle
    // event before the replay reached it, and the switch completes with no
    // error and the user's turn silently gone.
    expect(fallbackRunner.sent).toEqual([{ text: 'hello there' }]);

    client.close();
  });

  it('F2: a stop() that never resolves still completes the switch and does not wedge later sends', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    // The old runner's process is wedged: stop() never resolves and never
    // emits 'exited'. Pre-fix, `await oldRunner.stop().catch(...)` has
    // nothing covering non-resolution, so handleQuotaFailure never reaches
    // attach() and quotaFailureInFlight is never cleared.
    runners[0]!.hangOnStop = true;

    // Only setTimeout/clearTimeout are faked: leaving setImmediate and
    // process.nextTick real keeps fs promises, the ws socket, and the
    // daemon's own event-loop-driven bookkeeping running normally, so this
    // only reaches into the one timer under test — the bounded stop() wait.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const runnerPromise = nextRunnerStarted();
      runners[0]?.fail('rate limited', QUOTA_ERROR);
      const fallbackRunner = await advanceUntilSettled(runnerPromise);
      await fallbackRunner.waitForSendCount(1);
      await waitForSwitchToSettle(server, session.sessionId);
      expect(runners).toHaveLength(2);
      expect(fallbackRunner.sent).toEqual([{ text: 'hello there' }]);
    } finally {
      vi.useRealTimers();
    }

    // The session must accept and deliver further input, not queue it
    // forever behind a quotaFailureInFlight flag that never cleared.
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'still there?' });
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }, { text: 'still there?' }]);

    client.close();
  });

  it('F3: a send queued mid-switch, followed by the switch itself failing outright, is surfaced not silently dropped', async () => {
    let releaseSecondStart: (() => void) | undefined;
    let secondRunnerCreated: (() => void) | undefined;
    const secondRunnerReady = new Promise<void>((resolve) => {
      secondRunnerCreated = resolve;
    });
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) {
        // The fallback attempt's own start() hangs open (a real await, so a
        // real RPC can race it), then throws once released — the switch
        // itself fails after a send was genuinely queued mid-flight.
        runner.failStartAfterGate = true;
        runner.gate = new Promise<void>((resolve) => {
          releaseSecondStart = resolve;
        });
        secondRunnerCreated?.();
      }
      pushRunner(runner);
      return runner;
    };

    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    // quotaFailureInFlight is set synchronously before this call returns.
    runners[0]?.fail('rate limited', QUOTA_ERROR);

    // Arrives while the switch is gated open on the fallback runner's
    // start() — genuinely queued, not delivered yet.
    const sendDuringSwitch = client.call('sessions.send', {
      sessionId: session.sessionId,
      text: 'still there?',
    });
    await secondRunnerReady;
    await sendDuringSwitch; // must resolve {ok:true}, not throw NotAttached
    expect(runners[1]?.sent).toEqual([]);

    releaseSecondStart?.();
    const failed = await client.waitForSessionUpdate((s) => s['status'] === 'error');

    // Surfaced: the statusDetail must unambiguously say the queued turn was
    // not delivered, not just that reattach failed.
    expect(failed['statusDetail']).toMatch(/reattach failed/);
    expect(failed['statusDetail']).toMatch(/1 queued turn.*not delivered/);

    // Not leaked: nothing is left in pendingSendsDuringSwitch to re-fire on
    // a later switch.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.pendingSendsDuringSwitch.has(session.sessionId)).toBe(false);

    client.close();
  });

  it('F4: a leaked pendingSendsDuringSwitch queue does not survive into a later session run', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    // End the run cleanly, then plant a leaked queue under the same session
    // id — standing in for one an earlier failed switch left behind (F3),
    // independent of how it got there.
    runners[0]?.events.onStatus('exited');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.runners.has(session.sessionId)).toBe(false);
    internals.pendingSendsDuringSwitch.set(session.sessionId, [{ text: 'ghost turn' }]);

    // A later run resumes the same session id.
    await client.call('sessions.resume', {
      sessionId: session.sessionId,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    // Pre-fix, applyProfileChain (called from resume()) leaves
    // pendingSendsDuringSwitch alone.
    expect(internals.pendingSendsDuringSwitch.has(session.sessionId)).toBe(false);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'turn B' });
    runners[1]?.fail('rate limited', QUOTA_ERROR);
    const fallbackRunner = await nextRunnerStarted();
    await fallbackRunner.waitForSendCount(1);

    // Only the real turn is replayed — the ghost never re-fires.
    expect(fallbackRunner.sent).toEqual([{ text: 'turn B' }]);

    client.close();
  });

  it('F5: chain state, including the secret, is gone after an ordinary runner exit', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.profileChains.has(session.sessionId)).toBe(true);
    const chain = internals.profileChains.get(session.sessionId);
    expect(JSON.stringify(chain)).toContain(PRIMARY_SECRET);

    // The runner simply ends — no quota error, no worktree teardown, just a
    // clean exit. The transcript stays on disk; only the daemon-memory chain
    // (secrets included) is at stake here.
    runners[0]?.events.onStatus('exited');

    expect(internals.profileChains.has(session.sessionId)).toBe(false);
    expect(internals.profileChainIndex.has(session.sessionId)).toBe(false);
    expect(internals.profileHistoryEntries.has(session.sessionId)).toBe(false);
    expect(internals.bufferedTurns.has(session.sessionId)).toBe(false);

    for (const raw of client.rawMessages) {
      expect(raw).not.toContain(PRIMARY_SECRET);
      expect(raw).not.toContain(FALLBACK_SECRET);
    }

    client.close();
  });

  it('F6: an epoch value is never reused for a session id after chain state is cleared (ABA)', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    await runners[0]!.started;

    // A non-quota error leaves the runner errored, not exited: per the
    // doc comment on attach()'s epoch guard, such a runner may legitimately
    // self-recover and report further status without ever going through
    // attach() again — so 'error' deliberately does not clear runnerEpoch.
    runners[0]!.fail('boom', AUTH_ERROR);
    await client.waitForSessionUpdate((s) => s['status'] === 'error');

    // Something else makes the session go away from the daemon's
    // perspective (worktree teardown, publishRemoved) and clears its chain
    // bookkeeping, runnerEpoch included — exactly what clearFallbackChainState
    // does at those call sites.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.runnerEpoch.has(session.sessionId)).toBe(true);
    internals.clearFallbackChainState(session.sessionId);
    expect(internals.runnerEpoch.has(session.sessionId)).toBe(false);

    // The session is resumed under the same id, starting a genuinely new
    // runner and (must be) a genuinely new epoch.
    const runnerPromise = nextRunnerStarted();
    await client.call('sessions.resume', {
      sessionId: session.sessionId,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    const freshRunner = await runnerPromise;
    expect(freshRunner).not.toBe(runners[0]);

    // The stale, still-alive runner from before the clear self-recovers and
    // reports further status, exactly as the doc comment says it may.
    // Pre-fix, clearFallbackChainState deleted the map entry, so this
    // resume's attach() recomputed epoch as 0 + 1 = 1 — the same value the
    // stale runner's closure captured before the clear — and isLive()
    // wrongly says yes, applying this stale event to the new attach's state.
    runners[0]!.events.onModelChanged('stale-model-from-old-runner');

    expect(internals.runnerState.get(session.sessionId)?.model).not.toBe(
      'stale-model-from-old-runner',
    );

    client.close();
  });

  it('F7: worktree teardown waits out an in-flight quota switch before deciding what to stop', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });

    // The old runner's stop() never resolves, holding handleQuotaFailure in
    // the window between `this.runners.delete(sessionId)` (old runner gone)
    // and the fallback's own `attach()` re-adding an entry — the exact gap
    // stopRunnersUnder's plain `[...this.runners]` snapshot cannot see a
    // session in. Fake timers advance past QUOTA_SWITCH_STOP_TIMEOUT_MS so
    // the test does not really wait 5 seconds for the switch to proceed.
    const oldRunner = runners[0]!;
    oldRunner.hangOnStop = true;
    let signalStopEntered!: () => void;
    const stopEntered = new Promise<void>((resolve) => { signalStopEntered = resolve; });
    const originalStop = oldRunner.stop.bind(oldRunner);
    vi.spyOn(oldRunner, 'stop').mockImplementation(() => {
      signalStopEntered();
      return originalStop();
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const runnerPromise = nextRunnerStarted();
      oldRunner.fail('rate limited', QUOTA_ERROR);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const internals = server as any;
      // stop() is entered immediately after removing the old runner. Await
      // that boundary instead of counting event-loop turns: persistence and
      // session lookup use real filesystem I/O that may finish much later
      // under full-suite load. The hung stop keeps the gap open afterward.
      await stopEntered;
      expect(internals.runners.has(session.sessionId)).toBe(false);

      // Whitebox: exercises the same private teardown path worktrees.remove
      // drives, without needing a real git worktree (see the existing
      // stopRunnersUnder test above for the same pattern). Started while the
      // session is still in the gap.
      const teardown = internals.stopRunnersUnder(fixtureRoot);

      // Advance the bounded stop() wait so the switch proceeds and produces
      // a replacement runner for teardown to find.
      await advanceUntilSettled(teardown);

      // Pre-fix, stopRunnersUnder's single pass over `this.runners` ran and
      // returned while the session was still in the gap, leaving the
      // fallback runner it produced live afterwards, cwd pointing into a
      // directory the caller (worktrees.remove) is about to delete. Post-fix,
      // teardown waits the switch out and then stops what it produced.
      const fallbackRunner = await runnerPromise;
      await fallbackRunner.stoppedPromise;
      expect(fallbackRunner.stopped).toBe(true);
      expect(internals.runners.has(session.sessionId)).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    client.close();
  });

  it('F8: sessions.interrupt mid-switch abandons the switch instead of throwing NotAttached', async () => {
    let releaseSecondStart: (() => void) | undefined;
    let secondRunnerCreated: (() => void) | undefined;
    const secondRunnerReady = new Promise<void>((resolve) => {
      secondRunnerCreated = resolve;
    });
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) {
        runner.gate = new Promise<void>((resolve) => {
          releaseSecondStart = resolve;
        });
        secondRunnerCreated?.();
      }
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await secondRunnerReady;

    // Nothing is attached yet (the fallback's start() is gated open). Must
    // resolve {ok:true}, not throw NotAttached — cancelling is at least as
    // available as sending, which already queues in this same window.
    await expect(
      client.call('sessions.interrupt', { sessionId: session.sessionId }),
    ).resolves.toEqual({ ok: true });

    releaseSecondStart?.();
    // Not nextRunnerStarted(): the runner was already pushed before the
    // interrupt call above (see pushRunner's own doc comment on why a
    // resolver registered after the fact never fires), so read it directly.
    const fallbackRunner = runners[1]!;
    await fallbackRunner.started;
    await waitForSwitchToSettle(server, session.sessionId);

    // The abandoned turn is never replayed, but the runner itself stays
    // attached and ready, same as interrupting any other session.
    expect(fallbackRunner.sent).toEqual([]);
    expect(fallbackRunner.interruptCalls).toBe(1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    expect(internals.runners.has(session.sessionId)).toBe(true);
    expect(internals.pendingSendsDuringSwitch.has(session.sessionId)).toBe(false);

    client.close();
  });

  it('F8: sessions.stopTask mid-switch reports the task as not running rather than NotAttached', async () => {
    let releaseSecondStart: (() => void) | undefined;
    let secondRunnerCreated: (() => void) | undefined;
    const secondRunnerReady = new Promise<void>((resolve) => {
      secondRunnerCreated = resolve;
    });
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) {
        runner.gate = new Promise<void>((resolve) => {
          releaseSecondStart = resolve;
        });
        secondRunnerCreated?.();
      }
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await secondRunnerReady;

    // Task ids belong to the runner that minted them and never carry across
    // a switch (RunnerState.tasks); mid-switch there is genuinely no such
    // task, so the accurate answer is TaskNotFound, not NotAttached.
    await expect(
      client.call('sessions.stopTask', { sessionId: session.sessionId, taskId: 'task-1' }),
    ).rejects.toThrow(/has no running task task-1/);

    releaseSecondStart?.();
    await waitForSwitchToSettle(server, session.sessionId);
    client.close();
  });

  it('F9: no terminal status flap reaches the client during a quota switch', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internals = server as any;
    // broadcastSessionStatus reads the session back off disk before
    // publishing (a real fs operation), and two calls in flight at once —
    // the old runner's stray 'exited' and the new runner's own 'idle' — race
    // each other and are not guaranteed to publish in call order. Wrapping
    // it captures every invocation's own promise, so the test can await the
    // server side of everything the switch triggers (flap included, were the
    // bug present) without depending on which of the two wins that race.
    const broadcasts: Promise<void>[] = [];
    const originalBroadcast = internals.broadcastSessionStatus.bind(internals);
    internals.broadcastSessionStatus = (sessionId: string, status: string): Promise<void> => {
      const result = originalBroadcast(sessionId, status);
      broadcasts.push(result);
      return result;
    };

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    const broadcastsBeforeSwitch = broadcasts.length;
    const notificationsBeforeSwitch = client.notifications.filter(
      (n) => n.method === 'session.updated',
    ).length;

    // The old runner's own stop() (called from handleQuotaFailure) emits its
    // usual 'exited', which — absent the epoch bump at the top of
    // handleQuotaFailure — would broadcast a terminal 'done' status for the
    // session mid-switch, immediately followed by the new runner's
    // 'starting'. The epoch bump makes isLive() false for that closure by
    // the time stop() resolves, so onStatus's own `if (!isLive()) return;`
    // guard should suppress it before it ever reaches broadcastSessionStatus.
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    const fallbackRunner = await nextRunnerStarted();
    await waitForSwitchToSettle(server, session.sessionId);
    await fallbackRunner.waitForSendCount(1);
    // Every broadcastSessionStatus call the switch triggered has now fully
    // run server-side, flap included if the bug were present.
    const switchBroadcasts = broadcasts.slice(broadcastsBeforeSwitch);
    await Promise.all(switchBroadcasts);
    const expectedNotifications = notificationsBeforeSwitch + switchBroadcasts.length;

    // The server is done publishing; wait for the client's socket to have
    // actually delivered all of it. This is a real signal — the message
    // count a moment ago proven to be the target — polled with real timer
    // ticks (not microtasks) since delivery goes through the underlying
    // socket, not just a promise chain; bounded so a genuine regression
    // fails instead of hanging.
    for (
      let i = 0;
      i < 40 &&
      client.notifications.filter((n) => n.method === 'session.updated').length <
        expectedNotifications;
      i++
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }

    const statuses = client.notifications
      .filter((n) => n.method === 'session.updated')
      .map((n) => (n.params['session'] as Record<string, unknown>)['status']);
    expect(statuses).not.toContain('done');

    client.close();
  });

  it('persists activeProfileId/profileHistory to disk with no secret, and restores them after a restart', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    await waitForSwitchToSettle(server, session.sessionId);
    client.close();

    // The artifact itself, not a description of it: read the file the switch
    // above wrote and check both what it has and what it must never have.
    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    const onDisk = readFileSync(storePath, 'utf8');
    expect(onDisk).not.toContain(PRIMARY_SECRET);
    expect(onDisk).not.toContain(FALLBACK_SECRET);
    const parsed = JSON.parse(onDisk) as Record<
      string,
      { activeProfileId: string; profileHistory: { profileId: string }[] }
    >;
    expect(parsed[session.sessionId]?.activeProfileId).toBe('fallback');
    expect(parsed[session.sessionId]?.profileHistory).toHaveLength(1);
    expect(parsed[session.sessionId]?.profileHistory[0]?.profileId).toBe('fallback');

    // Stand a second daemon up against the same state dir, the way a restart
    // does. The original `server` is left running and is closed by afterEach;
    // the sibling test below covers the clean-shutdown case explicitly.
    const restarted = new DaemonServer({
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    });
    await restarted.listen();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fallbackStore = (restarted as any).profileFallbackStore as Map<
        string,
        { activeProfileId: string; profileHistory: { profileId: string }[] }
      >;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const historyEntries = (restarted as any).profileHistoryEntries as Map<
        string,
        { profileId: string }[]
      >;
      expect(fallbackStore.get(session.sessionId)?.activeProfileId).toBe('fallback');
      expect(historyEntries.get(session.sessionId)).toHaveLength(1);
      expect(historyEntries.get(session.sessionId)?.[0]?.profileId).toBe('fallback');
    } finally {
      await restarted.close();
    }
  });

  it('persists activeProfileId for a session that never fell back, and restores it after a restart', async () => {
    // TASK-31.4: a chain was configured (profile + profileFallbacks), but the
    // primary never failed, so no quota switch ever ran. Before the fix,
    // activeProfileId lived only in the in-memory profileChains/
    // profileChainIndex maps and profileFallbackStore was never written for
    // this session, so overlay() reported activeProfileId: undefined once a
    // restart wiped those maps — the webview then hid the profile chip even
    // though a chain was configured.
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'primary');
    client.close();

    // The chain-install write (applyProfileChain) is fire-and-forget by
    // design, the same as forgetPersistedProfileFallback's: a failed write
    // must not fail the RPC that triggered it. Poll for the real signal —
    // the session's own id landing, parseably, in the file on disk — with
    // real timer ticks, bounded so a genuine regression fails instead of
    // hanging. existsSync alone is not enough: writeFile is not atomic, and
    // under a full-suite run this test can otherwise observe the file mid-write.
    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    let onDisk = '';
    for (let i = 0; i < 40; i++) {
      if (existsSync(storePath)) {
        try {
          const candidate = readFileSync(storePath, 'utf8');
          if ((JSON.parse(candidate) as Record<string, unknown>)[session.sessionId] !== undefined) {
            onDisk = candidate;
            break;
          }
        } catch {
          // still mid-write; keep polling
        }
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    expect(onDisk).not.toBe('');
    expect(onDisk).not.toContain(PRIMARY_SECRET);
    expect(onDisk).not.toContain(FALLBACK_SECRET);
    const parsed = JSON.parse(onDisk) as Record<
      string,
      { activeProfileId: string; profileHistory: unknown[] }
    >;
    expect(parsed[session.sessionId]?.activeProfileId).toBe('primary');
    expect(parsed[session.sessionId]?.profileHistory).toHaveLength(0);

    const restarted = new DaemonServer({
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    });
    await restarted.listen();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fallbackStore = (restarted as any).profileFallbackStore as Map<
        string,
        { activeProfileId: string; profileHistory: unknown[] }
      >;
      expect(fallbackStore.get(session.sessionId)?.activeProfileId).toBe('primary');
    } finally {
      await restarted.close();
    }
  });

  it('republishes activeProfileId over sessions.list after a restart, for a session that never fell back (TASK-31.6 AC4)', async () => {
    // dafddee's own restart tests (immediately above) prove the persisted
    // record by reaching into the restarted server's private
    // profileFallbackStore map. session-header.test.tsx separately proves
    // SessionHeader renders the chip given a Session record that already
    // carries activeProfileId. Neither test proves the two halves actually
    // meet: that the RPC surface the webview really calls — sessions.list —
    // republishes activeProfileId on the session record it hands back after
    // a restart. That gap is what left AC4 unchecked; this test closes it by
    // going through that RPC instead of the private map.
    //
    // What this does NOT prove: this is a second DaemonServer instance
    // constructed in the same Node process and same test, not a new OS
    // process. A genuine subprocess restart of the built dist/daemon.js (the
    // pattern live.test.ts uses) only runs against real Claude Code
    // credentials and a live subscription — it has no way to inject the fake
    // CapturingRunner or the fake profile secrets this suite depends on to
    // stay offline and secretless. Whether the daemon's real bootstrap path
    // (CLI argv/env parsing, daemon.json advertisement, a real OS-level
    // process boundary) preserves the same behavior remains unproven here.
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    // Primary never fails: no quota error is ever injected into runners[0],
    // so this session runs its whole (short) life on its primary profile —
    // the exact case dafddee fixed and the one AC4's note calls out.
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'primary');
    client.close();

    // sessions.list on a restarted daemon discovers a session by scanning
    // real Claude Code transcript files (@sessionplane/transcript's ClaudeStore),
    // not through any in-memory record — the CapturingRunner in this suite
    // never writes one, since it stands in for a real SDK/CLI runner. Write
    // the minimal transcript CC itself would have produced, at the exact
    // path transcriptPathFor computes, so the restarted daemon's disk scan
    // finds this session the way it would find a real one. This mirrors the
    // fixture pattern server.test.ts already uses for the same reason.
    const transcriptPath = transcriptPathFor(join(fixtureRoot, '.claude'), fixtureRoot, session.sessionId);
    mkdirSync(dirname(transcriptPath), { recursive: true });
    const line = (obj: object): string => JSON.stringify(obj) + '\n';
    writeFileSync(
      transcriptPath,
      line({
        type: 'user',
        uuid: 'u1',
        parentUuid: null,
        sessionId: session.sessionId,
        cwd: fixtureRoot,
        gitBranch: 'main',
        timestamp: '2026-08-01T00:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      }) +
        line({
          type: 'assistant',
          uuid: 'a1',
          parentUuid: 'u1',
          sessionId: session.sessionId,
          cwd: fixtureRoot,
          timestamp: '2026-08-01T00:00:05.000Z',
          message: {
            role: 'assistant',
            model: 'claude-opus-4.1',
            content: [{ type: 'text', text: 'hi' }],
            usage: { input_tokens: 5, cache_read_input_tokens: 0, output_tokens: 2 },
          },
        }),
    );

    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    let onDisk = '';
    for (let i = 0; i < 40; i++) {
      if (existsSync(storePath)) {
        try {
          const candidate = readFileSync(storePath, 'utf8');
          if ((JSON.parse(candidate) as Record<string, unknown>)[session.sessionId] !== undefined) {
            onDisk = candidate;
            break;
          }
        } catch {
          // still mid-write; keep polling
        }
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    expect(onDisk).not.toBe('');

    // Shut the original daemon down cleanly, then stand up a brand-new
    // DaemonServer against the same on-disk state, the way a real restart
    // would: profileChains/profileChainIndex start empty, so overlay() has
    // nothing in memory to answer from and must fall back to the persisted
    // store this test is proving actually reaches the wire.
    await server.close();
    const restarted = new DaemonServer({
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    });
    const restartedInfo = await restarted.listen();
    try {
      const restartedSocket = new WebSocket(
        `ws://127.0.0.1:${restartedInfo.port}/rpc?token=${restartedInfo.token}`,
      );
      await new Promise<void>((resolve, reject) => {
        restartedSocket.once('open', resolve);
        restartedSocket.once('error', reject);
      });
      let nextId = 1;
      const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
      restartedSocket.on('message', (data) => {
        const m = JSON.parse(String(data));
        if (m.id !== undefined) pending.get(m.id)?.(m);
      });
      const call = async <T>(method: string, params: unknown): Promise<T> => {
        const id = nextId++;
        restartedSocket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
        const response = await new Promise<{ result?: unknown; error?: { message: string } }>(
          (resolve) => pending.set(id, resolve),
        );
        if (response.error) throw new Error(response.error.message);
        return response.result as T;
      };

      // The exact call the webview's session list makes on reconnect. No
      // projectPath filter, so this also exercises the this.created-fallback
      // branch of the sessions.list handler rather than assuming the session
      // is already indexed on disk.
      const sessions = await call<{ sessionId: string; activeProfileId?: string }[]>(
        'sessions.list',
        {},
      );
      const republished = sessions.find((s) => s.sessionId === session.sessionId);
      expect(republished).toBeDefined();
      expect(republished?.activeProfileId).toBe('primary');

      restartedSocket.close();
    } finally {
      await restarted.close();
    }

    // No credential or secret value anywhere in the persisted state on disk
    // for this session, not just in the one file the switch path is known to
    // write: walk every file SessionPlane left behind under the fixture and
    // confirm neither secret appears in any of them.
    const filesToScan: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) filesToScan.push(full);
      }
    };
    walk(join(fixtureRoot, '.sessionplane'));
    expect(filesToScan.length).toBeGreaterThan(0);
    for (const file of filesToScan) {
      const contents = readFileSync(file, 'utf8');
      expect(contents).not.toContain(PRIMARY_SECRET);
      expect(contents).not.toContain(FALLBACK_SECRET);
    }
  });

  it('keeps the persisted record after an ordinary runner exit and a clean daemon shutdown', async () => {
    // A session's transcript is normally read after the session has ended, so
    // the record of which profile served it has to outlive both the runner and
    // the daemon. Runner lifecycle events must therefore not drop it; only
    // removing the session itself does.
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    await waitForSwitchToSettle(server, session.sessionId);

    // The session now ends the ordinary way: its runner exits cleanly. This is
    // the path that also clears the in-memory chain and its secrets.
    runners[1]?.events.onStatus('exited');
    await client.waitForSessionUpdate((s) => s['status'] === 'idle' || s['status'] === 'exited');
    client.close();
    await server.close();

    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as Record<
      string,
      { activeProfileId: string; profileHistory: { profileId: string }[] }
    >;
    expect(parsed[session.sessionId]?.activeProfileId).toBe('fallback');
    expect(parsed[session.sessionId]?.profileHistory).toHaveLength(1);

    const restarted = new DaemonServer({
      claudeDir: join(fixtureRoot, '.claude'),
      claudeStateFile: join(fixtureRoot, '.claude.json'),
      stateDir: join(fixtureRoot, '.sessionplane'),
    });
    await restarted.listen();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const historyEntries = (restarted as any).profileHistoryEntries as Map<
        string,
        { profileId: string }[]
      >;
      expect(historyEntries.get(session.sessionId)?.[0]?.profileId).toBe('fallback');
    } finally {
      await restarted.close();
    }
  });

  it('follows a session-id remap: the persisted record moves with the id, not left orphaned', async () => {
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      if (runners.length === 1) runner.remapSessionId = 'fallback-thread-9';
      pushRunner(runner);
      return runner;
    };
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });

    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await nextRunnerStarted();
    await waitForSwitchToSettle(server, session.sessionId);
    client.close();

    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as Record<string, unknown>;
    expect(parsed[session.sessionId]).toBeUndefined();
    expect(parsed['fallback-thread-9']).toBeDefined();
  });
});
