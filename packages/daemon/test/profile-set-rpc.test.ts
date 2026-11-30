// End-to-end RPC coverage for TASK-31.7's profiles.set: a user-initiated
// live switch of a session's provider profile, reusing switchProfile (see
// provider-fallback-rpc.test.ts for the automatic quota-fallback path that
// shares the same method).

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { transcriptPathFor } from '@sessionplane/transcript';
import type { Session, ProviderProfile } from '@sessionplane/protocol';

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

describe('profiles.set', () => {
  it('switches a session whose runner is attached in a recoverable error state', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    const runner = runners[0];
    if (runner === undefined) throw new Error('expected a runner');
    runner.status = 'error';
    runner.events.onStatus('error', 'billing failed', undefined, true);

    const switchPromise = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });
    await nextRunnerStarted();
    const { session: updated } = await switchPromise;
    expect(updated['activeProfileId']).toBe('secondary');
    client.close();
  });

  it('switches an idle session from one Claude profile to another, keeping the session id and recording a user-initiated history entry', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    expect(runners).toHaveLength(1);

    const switchPromise = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });
    const secondRunner = await nextRunnerStarted();
    const { session: updated } = await switchPromise;

    expect(updated['sessionId']).toBe(session.sessionId);
    expect(updated['activeProfileId']).toBe('secondary');
    expect(secondRunner.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(SECONDARY_SECRET);
    const history = updated['profileHistory'] as { profileId: string; kind?: string }[];
    const last = history[history.length - 1];
    expect(last?.profileId).toBe('secondary');
    expect(last?.kind).toBe('manual');

    client.close();
  });

  it('refuses a switch while the runner is not idle', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    expect(runners).toHaveLength(1);
    const runner = runners[0];
    if (runner === undefined) throw new Error('expected a runner');
    runner.status = 'running';

    await expect(
      client.call('profiles.set', { sessionId: session.sessionId, profile: SECONDARY, profileSecret: SECONDARY_SECRET }),
    ).rejects.toThrow(/not idle/);
    expect(runners).toHaveLength(1); // no second runner attempted

    client.close();
  });

  it('refuses a switch while a quota fallback switch is already in flight for the session', async () => {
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
      profileFallbacks: [{ profile: SECONDARY, profileSecret: SECONDARY_SECRET }],
    });

    // Starts handleQuotaFailure; quotaFailureInFlight is set synchronously
    // before this call returns control here.
    runners[0]?.fail('rate limited', QUOTA_ERROR);
    await secondRunnerReady;

    try {
      await expect(
        client.call('profiles.set', { sessionId: session.sessionId, profile: THIRD, profileSecret: THIRD_SECRET }),
      ).rejects.toThrow(/quota fallback switch is in flight/);
    } finally {
      releaseSecondStart?.();
      await waitForSwitchToSettle(server, session.sessionId);
    }

    client.close();
  });

  it('keeps the running model when the target catalog has a canonical equivalent, and starts on the target primary model otherwise', async () => {
    const client = await connect();
    const { session: sessionA } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      model: PRIMARY.primaryModel,
      // A chain is what lets the daemon recover PRIMARY's own catalog as the
      // "from" side of the translation below; a session created with just a
      // primary and no fallbacks has no chain entry to read it back from.
      profileFallbacks: [{ profile: THIRD, profileSecret: THIRD_SECRET }],
    });
    const translated = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: sessionA.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });
    const secondRunner = await nextRunnerStarted();
    const { session: translatedSession } = await translated;
    // Both PRIMARY and SECONDARY map their one model to the same canonical
    // name, so the live model translates rather than falling back.
    expect(secondRunner.startedWith?.model).toBe(SECONDARY.primaryModel);
    const kept = (translatedSession['profileHistory'] as { statusDetail: string }[]).slice(-1)[0];
    expect(kept?.statusDetail).toMatch(/kept model/);

    const { session: sessionB } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      model: PRIMARY.primaryModel,
      profileFallbacks: [{ profile: THIRD, profileSecret: THIRD_SECRET }],
    });
    const fellBack = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: sessionB.sessionId,
      profile: UNUSABLE,
      profileSecret: 'sk-unusable-secret',
    });
    const thirdRunner = await nextRunnerStarted();
    const { session: fellBackSession } = await fellBack;
    expect(thirdRunner.startedWith?.model).toBe(UNUSABLE.primaryModel);
    const fallbackRecord = (fellBackSession['profileHistory'] as { statusDetail: string }[]).slice(-1)[0];
    expect(fallbackRecord?.statusDetail).toMatch(/no catalog equivalent/);

    client.close();
  });

  it('installs the chosen profile followed by the configured fallbacks minus that profile, in configured order', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    await client.call('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
      profileFallbacks: [
        { profile: THIRD, profileSecret: THIRD_SECRET },
        { profile: SECONDARY, profileSecret: SECONDARY_SECRET },
        { profile: PRIMARY, profileSecret: PRIMARY_SECRET },
      ],
    });

    const internals = server as unknown as {
      profileChains: Map<string, { profile: ProviderProfile }[]>;
    };
    const chain = internals.profileChains.get(session.sessionId);
    expect(chain?.map((entry) => entry.profile.id)).toEqual(['secondary', 'third', 'primary']);

    client.close();
  });

  it('clears the fallback chain and reattaches on the CLI auth when switching to no profile', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: SECONDARY, profileSecret: SECONDARY_SECRET }],
    });

    const switching = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
    });
    const secondRunner = await nextRunnerStarted();
    const { session: updated } = await switching;

    expect(updated['activeProfileId']).toBeUndefined();
    expect(secondRunner.startedWith?.profile?.env ?? {}).toEqual({});
    const internals = server as unknown as { profileChains: Map<string, unknown> };
    expect(internals.profileChains.has(session.sessionId)).toBe(false);

    client.close();
  });

  it('never writes a profile secret to the on-disk fallback store', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    await client.call('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });

    const storePath = join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json');
    const onDisk = readFileSync(storePath, 'utf8');
    expect(onDisk).not.toContain(PRIMARY_SECRET);
    expect(onDisk).not.toContain(SECONDARY_SECRET);
    const parsed = JSON.parse(onDisk) as Record<string, { activeProfileId: string }>;
    expect(parsed[session.sessionId]?.activeProfileId).toBe('secondary');

    client.close();
  });

  it('keeps the live model for an unprofiled-origin session when the target catalog already lists it', async () => {
    const client = await connect();
    // No `profile` param at all: created unprofiled (CLI auth), so there is
    // no `from` profile and no chain to translate through.
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      model: SECONDARY2_ALT_MODEL,
    });
    const runner = runners[0];
    if (runner === undefined) throw new Error('expected a runner');
    // Simulate the provider confirming the live model, the same event a real
    // runner fires; sessions.create alone never populates runnerState.model.
    runner.events.onModelChanged?.(SECONDARY2_ALT_MODEL);

    const switching = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY_WITH_ALT_MODEL,
      profileSecret: SECONDARY_SECRET,
    });
    const secondRunner = await nextRunnerStarted();
    const { session: updated } = await switching;

    // SECONDARY2_ALT_MODEL is not SECONDARY_WITH_ALT_MODEL's primaryModel, so
    // this only passes if the live model was matched against the target
    // catalog directly rather than falling back to primaryModel.
    expect(secondRunner.startedWith?.model).toBe(SECONDARY2_ALT_MODEL);
    const last = (updated['profileHistory'] as { statusDetail: string }[]).slice(-1)[0];
    expect(last?.statusDetail).toMatch(/kept model/);

    client.close();
  });

  it('lets exactly one of two concurrent profiles.set calls switch, refusing the other, with one history record', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });

    const first = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });
    const second = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: THIRD,
      profileSecret: THIRD_SECRET,
    });

    const [firstResult, secondResult] = await Promise.allSettled([first, second]);
    const settled = [firstResult, secondResult];
    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(/not idle|in flight/);

    const winner = (fulfilled[0] as PromiseFulfilledResult<{ session: Record<string, unknown> }>).value.session;
    const history = winner['profileHistory'] as { profileId: string }[];
    expect(history).toHaveLength(1);

    client.close();
  });

  it('delivers a send issued during a manual switch to no profile to the new runner instead of losing it', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });
    const firstRunner = runners[0];
    if (firstRunner === undefined) throw new Error('expected a runner');
    let releaseOldStop: (() => void) | undefined;
    // Holds the switch open in the specific window where the old runner has
    // already left `this.runners` (deleted before stop() is awaited) but the
    // replacement has not yet been registered (attach() only registers it
    // once oldRunner.stop() resolves) — the one window a plain runner===
    // undefined send/interrupt/stopTask can actually land in.
    firstRunner.stopGate = new Promise<void>((resolve) => {
      releaseOldStop = resolve;
    });

    const switching = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
    });
    // Give the switch a tick to reach the gated stop() call — it removes the
    // old runner from `this.runners` synchronously before awaiting stop().
    await new Promise((resolve) => setTimeout(resolve, 20));
    const sendResult = await client.call<{ ok: boolean }>('sessions.send', {
      sessionId: session.sessionId,
      text: 'hello during switch',
    });
    expect(sendResult).toEqual({ ok: true });

    releaseOldStop?.();
    const secondRunner = await nextRunnerStarted();
    await switching;

    expect(secondRunner.sent.map((s) => s.text)).toContain('hello during switch');

    client.close();
  });

  it('does not leave the switch-in-flight guard set when attach fails during a manual switch to no profile', async () => {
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
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
    });

    await expect(client.call('profiles.set', { sessionId: session.sessionId })).rejects.toThrow();

    // A later call must fail for a reason that reflects the failed switch
    // (no runner left to switch) rather than the guard from the failed
    // switch still reading as "in flight".
    await expect(
      client.call('profiles.set', {
        sessionId: session.sessionId,
        profile: SECONDARY,
        profileSecret: SECONDARY_SECRET,
      }),
    ).rejects.toThrow(/has no runner/);

    client.close();
  });

  it('switches a solo-profile session and reports the prior profile correctly', async () => {
    const client = await connect();
    const ENV_VAR = 'CUSTOM_VAR';
    const ENV_VALUE = 'custom-value-123';
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      env: { [ENV_VAR]: ENV_VALUE },
      // No profileFallbacks: this is a solo-profile session
    });
    expect(runners).toHaveLength(1);

    const switchPromise = client.call<{ session: Record<string, unknown> }>('profiles.set', {
      sessionId: session.sessionId,
      profile: SECONDARY,
      profileSecret: SECONDARY_SECRET,
    });
    const secondRunner = await nextRunnerStarted();
    const { session: updated } = await switchPromise;

    expect(updated['sessionId']).toBe(session.sessionId);
    expect(updated['activeProfileId']).toBe('secondary');
    expect(secondRunner.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(SECONDARY_SECRET);
    expect(secondRunner.startedWith?.profile?.env[ENV_VAR]).toBe(ENV_VALUE);

    // Verify that the session switched to the secondary profile
    const history = updated['profileHistory'] as { profileId?: string; kind?: string; statusDetail?: string }[];
    const last = history[history.length - 1];
    expect(last?.profileId).toBe('secondary');
    expect(last?.statusDetail).toContain(`from provider profile '${PRIMARY.id}'`);
    expect(last?.kind).toBe('manual');

    client.close();
  });
});


describe('selected provider identity through session lifecycle', () => {
  it.each([false, true])('reports selected profile through create, updates, list, subscribe, cold restart and resume (fallbacks=%s)', async (fallbacks) => {
    const client = await connect();
    const profileParams = { profile: PRIMARY, profileSecret: PRIMARY_SECRET, ...(fallbacks ? { profileFallbacks: [{ profile: SECONDARY, profileSecret: SECONDARY_SECRET }] } : {}) };
    const { session } = await client.call<{ session: Session }>('sessions.create', { cwd: fixtureRoot, ...profileParams });
    expect(runners[0]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);
    expect(session.activeProfileId).toBe(PRIMARY.id);
    runners[0]!.status = 'running';
    runners[0]!.events.onStatus('running');
    const updated = await client.waitForSessionUpdate(s => s['sessionId'] === session.sessionId && s['status'] === 'running');
    expect(updated['activeProfileId']).toBe(PRIMARY.id);
    const listed = await client.call<Session[]>('sessions.list');
    expect(listed.find(s => s.sessionId === session.sessionId)?.activeProfileId).toBe(PRIMARY.id);
    const subscribed = await client.call<{ session: Session }>('sessions.subscribe', { sessionId: session.sessionId });
    expect(subscribed.session.activeProfileId).toBe(PRIMARY.id);
    expect(JSON.stringify({ session, updated, listed, subscribed })).not.toContain(PRIMARY_SECRET);
    await client.call('sessions.unsubscribe', { sessionId: session.sessionId });
    client.close();
    const transcript = transcriptPathFor(join(fixtureRoot, '.claude'), fixtureRoot, session.sessionId);
    mkdirSync(dirname(transcript), { recursive: true });
    writeFileSync(transcript, JSON.stringify({ type: 'user', uuid: 'u1', parentUuid: null, sessionId: session.sessionId, cwd: fixtureRoot, timestamp: '2026-08-01T00:00:00.000Z', message: { role: 'user', content: 'hello' } }) + '\n');
    await server.close();
    const persisted = readFileSync(join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json'), 'utf8');
    expect(JSON.parse(persisted)[session.sessionId]).toEqual({ activeProfileId: PRIMARY.id, profileHistory: [] });
    expect(persisted).not.toContain(PRIMARY_SECRET); expect(persisted).not.toContain(SECONDARY_SECRET);
    server = new DaemonServer({ claudeDir: join(fixtureRoot, '.claude'), claudeStateFile: join(fixtureRoot, '.claude.json'), stateDir: join(fixtureRoot, '.sessionplane') });
    server.runnerFactory = events => { const runner = new CapturingRunner(events); pushRunner(runner); return runner; };
    const info = await server.listen(); port = info.port; token = info.token;
    const cold = await connect();
    expect((await cold.call<Session[]>('sessions.list')).find(s => s.sessionId === session.sessionId)?.activeProfileId).toBe(PRIMARY.id);
    expect((await cold.call<{ session: Session }>('sessions.subscribe', { sessionId: session.sessionId })).session.activeProfileId).toBe(PRIMARY.id);
    await cold.call('sessions.resume', { sessionId: session.sessionId, ...profileParams });
    expect(runners.at(-1)?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);
    expect((await cold.call<Session[]>('sessions.list')).find(s => s.sessionId === session.sessionId)?.activeProfileId).toBe(PRIMARY.id);
    await runners.at(-1)!.stop();
    await cold.call('sessions.resume', { sessionId: session.sessionId });
    expect(runners.at(-1)?.startedWith).not.toHaveProperty('profile');
    expect((await cold.call<Session[]>('sessions.list')).find(s => s.sessionId === session.sessionId)?.activeProfileId).toBeUndefined();
    cold.close();
  });

  it.each([false, true])('moves selected profile identity to the Codex assigned thread ID (fallbacks=%s)', async (fallbacks) => {
    let temporaryId: string | undefined;
    server.codexRunnerFactory = events => {
      const runner = new CapturingRunner(events);
      const start = runner.start.bind(runner);
      runner.start = async options => { temporaryId = options.sessionId; await start(options); return 'codex-assigned-id'; };
      pushRunner(runner); return runner;
    };
    const primary = { ...PRIMARY, harnesses: ['codex'] };
    const secondary = { ...SECONDARY, harnesses: ['codex'] };
    const client = await connect();
    const { session } = await client.call<{ session: Session }>('sessions.create', { cwd: fixtureRoot, provider: 'codex', profile: primary, profileSecret: PRIMARY_SECRET, ...(fallbacks ? { profileFallbacks: [{ profile: secondary, profileSecret: SECONDARY_SECRET }] } : {}) });
    expect(session.sessionId).toBe('codex-assigned-id');
    expect(session.activeProfileId).toBe(PRIMARY.id);
    expect(runners[0]?.startedWith?.profile?.env['PRIMARY_API_KEY']).toBe(PRIMARY_SECRET);
    expect((await client.call<Session[]>('sessions.list')).find(s => s.sessionId === session.sessionId)?.activeProfileId).toBe(PRIMARY.id);
    client.close(); await server.close();
    const persisted = readFileSync(join(fixtureRoot, '.sessionplane', 'profile-fallback-history.json'), 'utf8');
    const entries = JSON.parse(persisted);
    expect(entries[session.sessionId]).toEqual({ activeProfileId: PRIMARY.id, profileHistory: [] });
    expect(entries[temporaryId!]).toBeUndefined(); expect(persisted).not.toContain(PRIMARY_SECRET);
  });
});
