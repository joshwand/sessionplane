// The profile params on sessions.resume, over the real WS path.
//
// The daemon never persists a credential, so a session that ran under a
// profile comes back under one only when the client sends it again. Without
// that, a resumed session silently reverts to ambient auth — the regression
// these tests pin down.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OPENROUTER_PRESET, ZAI_PRESET } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type {
  PermissionDecision,
  Runner,
  RunnerEvents,
  RunnerStartOptions,
  RunnerStatus,
} from '../src/runners/runner.js';

const fixtureRoot = mkdtempSync(join(tmpdir(), 'sessionplane-profile-rpc-'));
const SESSION = 'eeeeeeee-1111-2222-3333-666666666666';
const SECRET = 'sk-profile-rpc-secret';

/** Runner that records the start options it was handed. */
class CapturingRunner implements Runner {
  readonly kind = 'capturing';
  status: RunnerStatus = 'idle';
  startedWith: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}

  async start(options: RunnerStartOptions): Promise<void> {
    this.startedWith = options;
    this.events.onStatus('idle');
  }
  send(_text: string): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(_mode: string): Promise<void> {}
  respondPermission(_requestId: string, _decision: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.events.onStatus('exited');
  }
}

let server: DaemonServer;
let port: number;
let token: string;
let lastRunner: CapturingRunner | undefined;

beforeAll(async () => {
  const projectDir = join(fixtureRoot, '.claude', 'projects', '-Users-test-profile');
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(
    join(projectDir, `${SESSION}.jsonl`),
    JSON.stringify({
      type: 'user',
      uuid: 'u1',
      parentUuid: null,
      sessionId: SESSION,
      cwd: '/Users/test/profile',
      timestamp: '2026-08-01T00:00:00.000Z',
      message: { role: 'user', content: 'hello' },
    }) + '\n',
  );
  server = new DaemonServer({
    claudeDir: join(fixtureRoot, '.claude'),
    claudeStateFile: join(fixtureRoot, '.claude.json'),
    stateDir: join(fixtureRoot, '.sessionplane'),
  });
  server.runnerFactory = (events) => {
    lastRunner = new CapturingRunner(events);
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
  const pending = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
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
  };
}

describe('sessions.resume with a profile', () => {
  it('passes session env through an unprofiled resume and rejects malformed env before launch', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION, env: { SESSIONPLANE_TEST_ENV: 'claude' } });
    expect(lastRunner?.startedWith?.profile?.env).toMatchObject({ SESSIONPLANE_TEST_ENV: 'claude' });
    await lastRunner?.stop();
    lastRunner = undefined;
    const bad = client.call('sessions.resume', { sessionId: SESSION, env: { 'bad-name': 'secret-sentinel' } });
    await expect(bad).rejects.toThrow(/invalid variable name/);
    await bad.catch((error: Error) => expect(error.message).not.toContain('secret-sentinel'));
    expect(lastRunner).toBeUndefined();
    client.close();
  });

  it('merges session and profile env with derived Claude variables winning', async () => {
    const client = await connect();
    await client.call('sessions.resume', {
      sessionId: SESSION,
      profile: { ...OPENROUTER_PRESET, env: { ROUTE: 'profile', ANTHROPIC_BASE_URL: 'bad' } },
      profileSecret: SECRET,
      env: { ROUTE: 'session', SESSION_ONLY: 'yes', ANTHROPIC_BASE_URL: 'also-bad' },
    });
    expect(lastRunner?.startedWith?.profile?.env).toMatchObject({
      ROUTE: 'profile', SESSION_ONLY: 'yes', ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
    });
    await lastRunner?.stop();
    client.close();
  });
  it('resumes under the profile the client supplies again', async () => {
    const client = await connect();
    await client.call('sessions.resume', {
      sessionId: SESSION,
      profile: OPENROUTER_PRESET,
      profileSecret: SECRET,
    });
    const profile = lastRunner?.startedWith?.profile;
    expect(profile?.env['ANTHROPIC_BASE_URL']).toBe('https://openrouter.ai/api');
    expect(profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe(SECRET);
    expect(profile?.credentialSource).toBe('secret');
    // The session keeps its recorded model; resume does not re-default it.
    expect(lastRunner?.startedWith?.model).toBeUndefined();
    await lastRunner?.stop();
    client.close();
  });

  it('resumes exactly as before when no profile is sent', async () => {
    const client = await connect();
    await client.call('sessions.resume', { sessionId: SESSION });
    expect(lastRunner?.startedWith).not.toHaveProperty('profile');
    await lastRunner?.stop();
    client.close();
  });

  it('rejects a profile that does not serve the session harness, without echoing the secret', async () => {
    const client = await connect();
    // The fixture session is a Claude session; hand it a profile whose
    // harnesses list is Claude-free to force the mismatch complaint.
    const codexOnly = { ...ZAI_PRESET, harnesses: ['codex' as const] };
    const failure = client.call('sessions.resume', {
      sessionId: SESSION,
      profile: codexOnly,
      profileSecret: SECRET,
    });
    await expect(failure).rejects.toThrow(/does not serve the 'claude' harness/);
    await failure.catch((error: Error) => {
      expect(error.message).not.toContain(SECRET);
    });
    client.close();
  });
});
