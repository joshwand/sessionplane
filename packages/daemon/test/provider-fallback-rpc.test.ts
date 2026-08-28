// End-to-end RPC coverage for the provider-fallback chain (TASK-31.4 Brief
// 2): a quota-classified runner error moves a session onto the next profile
// in `profileFallbacks`, replaying the buffered turn; a non-quota error does
// not; a profile that cannot serve an equivalent model is skipped; the chain
// exhausting ends in one terminal error; and no fallback secret is ever
// echoed back over the wire.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ProviderProfile } from '@vsagent/protocol';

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
  remapSessionId: string | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<string | void> {
    this.startedWith = options;
    this.events.onStatus('idle');
    if (this.remapSessionId !== undefined) return this.remapSessionId;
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
    this.stopped = true;
    this.events.onStatus('exited');
  }

  fail(detail: string, error: RunnerStatusError): void {
    this.events.onStatus('error', detail, error);
  }
}

const QUOTA_ERROR: RunnerStatusError = { httpStatus: 429 };
const AUTH_ERROR: RunnerStatusError = { httpStatus: 401 };

let fixtureRoot: string;
let server: DaemonServer;
let port: number;
let token: string;
let runners: CapturingRunner[];

beforeEach(async () => {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'vsagent-fallback-rpc-'));
  runners = [];
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    vsagentDir: join(fixtureRoot, '.vsagent'),
  });
  server.runnerFactory = (events) => {
    const runner = new CapturingRunner(events);
    runners.push(runner);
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
    async waitForSessionUpdate(
      predicate: (session: Record<string, unknown>) => boolean,
      timeoutMs = 2000,
    ): Promise<Record<string, unknown>> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const hit = notifications.find(
          (n) => n.method === 'session.updated' && predicate(n.params['session'] as Record<string, unknown>),
        );
        if (hit !== undefined) return hit.params['session'] as Record<string, unknown>;
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for session.updated matching predicate`);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

describe('provider fallback chain over RPC', () => {
  it('replays the buffered turn on the next profile after quota exhaustion', async () => {
    const client = await connect();
    const { session } = await client.call<{ session: { sessionId: string } }>('sessions.create', {
      cwd: fixtureRoot,
      profile: PRIMARY,
      profileSecret: PRIMARY_SECRET,
      profileFallbacks: [{ profile: FALLBACK, profileSecret: FALLBACK_SECRET }],
    });
    expect(runners).toHaveLength(1);
    expect(runners[0]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(PRIMARY_SECRET);

    await client.call('sessions.send', { sessionId: session.sessionId, text: 'hello there' });
    expect(runners[0]?.sent).toEqual([{ text: 'hello there' }]);

    runners[0]?.fail('rate limited', QUOTA_ERROR);

    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    expect(runners).toHaveLength(2);
    expect(runners[1]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(FALLBACK_SECRET);
    expect(runners[1]?.startedWith?.model).toBe('fallback/opus');
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }]);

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
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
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
    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    expect(runners).toHaveLength(2); // unusable was skipped, not attempted as a runner
    expect(runners[1]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(FALLBACK_SECRET);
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
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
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
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');

    expect(runners).toHaveLength(2);
    expect(runners[1]?.startedWith?.fresh).toBe(true);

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

    const updated = await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');
    expect(runners).toHaveLength(2); // exactly one switch, not two

    const history = updated['profileHistory'] as { profileId: string }[];
    expect(history).toHaveLength(1);
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }]); // replayed exactly once

    client.close();
  });

  it('a switch across an id remap still delivers the buffered turn', async () => {
    server.runnerFactory = (events) => {
      const runner = new CapturingRunner(events);
      // The runner created for the fallback attach (the second one) mints
      // its own session id on start, the way Codex does.
      if (runners.length === 1) runner.remapSessionId = 'fallback-thread-9';
      runners.push(runner);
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
    await client.waitForSessionUpdate((s) => s['activeProfileId'] === 'fallback');

    expect(runners).toHaveLength(2);
    expect(runners[1]?.sent).toEqual([{ text: 'hello there' }]);

    client.close();
  });
});
