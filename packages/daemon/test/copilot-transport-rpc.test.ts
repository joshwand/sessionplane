// Copilot transport through the daemon RPC surface: launch refusals, credential
// issue and revocation across stop and replacement, proxy linger, and exclusion
// from quota fallback chains. The Copilot API is faked at the fetch seam and the
// proxy is replaced by a recording double.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RpcErrorCodes, type ProviderProfile } from '@sessionplane/protocol';

import { DaemonServer } from '../src/server.js';
import type { CopilotProxy, CopilotProxyOptions } from '../src/copilot-proxy.js';
import type { Runner, RunnerEvents, RunnerStartOptions, RunnerStatus, PermissionDecision } from '../src/runners/runner.js';

const TOKEN = 'ghu_TEST_TOKEN';
const CAPI_BASE = 'https://capi.example.test';
const LINGER_MS = 30;

const COPILOT: ProviderProfile = {
  id: 'github-copilot',
  displayName: 'GitHub Copilot',
  baseUrl: '',
  harnesses: ['claude'],
  transport: 'copilot-proxy',
  catalog: [{ id: 'claude-sonnet-5.5', canonical: 'claude-sonnet-5.5' }],
  primaryModel: 'claude-sonnet-5.5',
  subagentModel: 'claude-sonnet-5.5',
};
function plain(id: string): ProviderProfile {
  return {
    id,
    displayName: id,
    baseUrl: `https://${id}.example`,
    harnesses: ['claude'],
    credentialEnvVar: `${id.toUpperCase()}_API_KEY`,
    catalog: [{ id: `${id}/opus`, canonical: 'claude-opus-4.1' }],
    primaryModel: `${id}/opus`,
    subagentModel: `${id}/opus`,
  };
}
const PRIMARY = plain('primary');
const SECONDARY = plain('secondary');

const CATALOG_BODY = {
  data: [
    { id: 'claude-haiku-4.5', name: 'H', supported_endpoints: ['/v1/messages'], policy: { state: 'enabled' } },
    { id: 'claude-sonnet-5.5', name: 'S', supported_endpoints: ['/v1/messages'], policy: { state: 'enabled' } },
  ],
};

let userStatus = 200;
const fakeFetch = (async (input: unknown) => {
  const url = String(input);
  if (url.endsWith('/copilot_internal/user')) {
    return userStatus === 200
      ? new Response(JSON.stringify({ endpoints: { api: CAPI_BASE } }), { status: 200 })
      : new Response('{}', { status: userStatus });
  }
  return new Response(JSON.stringify(CATALOG_BODY), { status: 200 });
}) as unknown as typeof fetch;

interface RecordingProxy extends CopilotProxy {
  live: Map<string, string>;
  started: number;
  stopped: number;
}

class FakeRunner implements Runner {
  readonly kind = 'fake';
  status: RunnerStatus = 'idle';
  startedWith: RunnerStartOptions | undefined;
  constructor(readonly events: RunnerEvents) {}
  async start(options: RunnerStartOptions): Promise<string | void> {
    this.startedWith = options;
    this.events.onStatus('idle');
  }
  send(): void {}
  async interrupt(): Promise<void> {}
  async setPermissionMode(): Promise<void> {}
  respondPermission(_id: string, _d: PermissionDecision): boolean {
    return false;
  }
  async stop(): Promise<void> {
    this.events.onStatus('exited');
  }
}

let root: string;
let server: DaemonServer;
let proxy: RecordingProxy | undefined;
let runners: FakeRunner[];
let call: (method: string, params?: unknown) => Promise<any>;
let socket: WebSocket;

let proxyOptions: CopilotProxyOptions | undefined;

async function boot(flag: boolean, existingRoot?: string): Promise<void> {
  root = existingRoot ?? mkdtempSync(join(tmpdir(), 'sessionplane-copilot-transport-'));
  runners = [];
  proxy = undefined;
  userStatus = 200;
  server = new DaemonServer(
    { claudeDir: join(root, '.claude'), claudeStateFile: join(root, '.claude.json'), stateDir: join(root, '.sessionplane') },
    undefined,
    {
      copilotInferenceEnabled: flag,
      copilotInferenceOptions: { clientOptions: { fetchFn: fakeFetch } },
      copilotProxyLingerMs: LINGER_MS,
      createCopilotProxy: (options: CopilotProxyOptions) => {
        proxyOptions = options;
        let n = 0;
        const p: RecordingProxy = {
          live: new Map(),
          started: 0,
          stopped: 0,
          async start() { p.started += 1; return 1; },
          async stop() { p.stopped += 1; p.live.clear(); },
          baseUrl: () => 'http://127.0.0.1:1',
          issueCredential(sessionId) { const c = `cred-${++n}`; p.live.set(c, sessionId); return c; },
          revokeCredential: (c) => void p.live.delete(c),
          revokeSession(sessionId) { for (const [c, id] of p.live) if (id === sessionId) p.live.delete(c); },
          getUsage: () => ({ requests: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, totalNanoAiu: 0 }),
        };
        proxy = p;
        return p;
      },
    },
  );
  server.runnerFactory = (events) => {
    const r = new FakeRunner(events);
    runners.push(r);
    return r;
  };
  const info = await server.listen();
  socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  let nextId = 1;
  const pending = new Map<number, (v: any) => void>();
  socket.on('message', (data) => {
    const m = JSON.parse(String(data));
    if (m.id !== undefined) pending.get(m.id)?.(m);
  });
  call = async (method, params = {}) => {
    const id = nextId++;
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    const r = await new Promise<any>((resolve) => pending.set(id, resolve));
    if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    return r.result;
  };
}

async function signIn(): Promise<void> {
  await call('copilotInference.setCredential', { source: 'vscode', token: TOKEN });
}

afterEach(async () => {
  socket?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

describe('launch refusal', () => {
  it('flag off: names the variable, starts no runner or proxy', async () => {
    await boot(false);
    await expect(call('sessions.create', { cwd: root, profile: COPILOT })).rejects.toMatchObject({
      code: RpcErrorCodes.InvalidParams,
      message: expect.stringContaining('SESSIONPLANE_COPILOT_INFERENCE=1'),
    });
    expect(runners).toHaveLength(0);
    expect(proxy).toBeUndefined();
  });

  it('no token: names the sign-in step', async () => {
    await boot(true);
    await expect(call('sessions.create', { cwd: root, profile: COPILOT })).rejects.toMatchObject({
      code: RpcErrorCodes.AuthRequired,
      message: expect.stringContaining('sign in to GitHub'),
    });
    expect(runners).toHaveLength(0);
    expect(proxy).toBeUndefined();
  });

  it.each([
    [401, /rejected the token/],
    [403, /no Copilot plan/],
  ])('availability %i refuses before any runner starts', async (status, message) => {
    await boot(true);
    userStatus = status;
    await signIn();
    await expect(call('sessions.create', { cwd: root, profile: COPILOT })).rejects.toMatchObject({
      code: RpcErrorCodes.AuthRequired,
      message: expect.stringMatching(message),
    });
    expect(runners).toHaveLength(0);
    expect(proxy).toBeUndefined();
  });

  it('network failure maps to InternalError, not AuthRequired, and starts nothing', async () => {
    await boot(true);
    userStatus = 500;
    await signIn();
    await expect(call('sessions.create', { cwd: root, profile: COPILOT })).rejects.toMatchObject({
      code: RpcErrorCodes.InternalError,
      message: expect.stringMatching(/could not be reached/),
    });
    expect(runners).toHaveLength(0);
    expect(proxy).toBeUndefined();
  });

  it('switching to the transport via profiles.set is refused and leaves the current runner', async () => {
    await boot(true);
    const { session } = await call('sessions.create', { cwd: root, profile: PRIMARY });
    await expect(call('profiles.set', { sessionId: session.sessionId, profile: COPILOT })).rejects.toMatchObject({
      code: RpcErrorCodes.AuthRequired,
      message: expect.stringContaining('sign in to GitHub'),
    });
    expect(runners).toHaveLength(1);
  });
});

describe('credential lifecycle', () => {
  beforeEach(async () => {
    await boot(true);
    await signIn();
  });

  it('launches with the proxy env and revokes the credential and closes the proxy after the runner stops', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    const env = runners[0]?.startedWith?.profile?.env ?? {};
    expect(env['ANTHROPIC_BASE_URL']).toBe('http://127.0.0.1:1');
    expect(env['ANTHROPIC_AUTH_TOKEN']).toBe('cred-1');
    expect(env['ANTHROPIC_API_KEY']).toBe('');
    expect(env['ANTHROPIC_DEFAULT_SONNET_MODEL']).toBe('claude-sonnet-5-5');
    expect(env['ANTHROPIC_DEFAULT_HAIKU_MODEL']).toBe('claude-haiku-4-5');
    expect(env).not.toHaveProperty('ANTHROPIC_DEFAULT_OPUS_MODEL');
    expect(proxy?.live.get('cred-1')).toBe(session.sessionId);

    await runners[0]?.stop();
    expect(proxy?.live.size).toBe(0);
    expect(proxy?.stopped).toBe(0);
    await vi.waitFor(() => expect(proxy?.stopped).toBe(1));
  });

  it('revokes the credential and starts the linger when the runner dies with an unrecoverable error', async () => {
    await call('sessions.create', { cwd: root, profile: COPILOT });
    expect(proxy?.live.size).toBe(1);
    runners[0]?.events.onStatus('error', 'transport died', undefined, false);
    expect(proxy?.live.size).toBe(0);
    await vi.waitFor(() => expect(proxy?.stopped).toBe(1));
  });

  it('a recoverable error keeps the runner attached and its credential live', async () => {
    await call('sessions.create', { cwd: root, profile: COPILOT });
    runners[0]?.events.onStatus('error', 'turn failed', undefined, true);
    expect(proxy?.live.size).toBe(1);
  });

  it('resume that throws before the runner attaches revokes the credential it issued', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    await runners[0]?.stop();
    vi.spyOn(server as never as { applyProfileChain: () => void }, 'applyProfileChain').mockImplementationOnce(() => {
      throw new Error('chain install failed');
    });
    await expect(call('sessions.resume', { sessionId: session.sessionId, profile: COPILOT })).rejects.toThrow(/chain install failed/);
    expect(runners).toHaveLength(1);
    expect(proxy?.live.size).toBe(0);
  });

  it('concurrent resumes of one session attach one runner and keep its credential', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    await runners[0]?.stop();
    await Promise.all([
      call('sessions.resume', { sessionId: session.sessionId, profile: COPILOT }),
      call('sessions.resume', { sessionId: session.sessionId, profile: COPILOT }),
    ]);
    expect(runners).toHaveLength(2);
    const token = runners[1]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN'];
    expect([...(proxy?.live.entries() ?? [])]).toEqual([[token, session.sessionId]]);
  });

  it('keeps the proxy through the linger when another launch arrives', async () => {
    await call('sessions.create', { cwd: root, profile: COPILOT });
    const first = proxy;
    await runners[0]?.stop();
    await call('sessions.create', { cwd: root, profile: COPILOT });
    await new Promise((r) => setTimeout(r, LINGER_MS * 3));
    expect(proxy).toBe(first);
    expect(first?.started).toBe(1);
    expect(first?.stopped).toBe(0);
    expect(first?.live.size).toBe(1);
  });

  it('revokes the credential when profiles.set replaces the runner, and issues a new one when switching back', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    await call('profiles.set', { sessionId: session.sessionId, profile: PRIMARY });
    expect(proxy?.live.size).toBe(0);
    await call('profiles.set', { sessionId: session.sessionId, profile: COPILOT });
    expect(runners).toHaveLength(3);
    expect(runners[2]?.startedWith?.profile?.env['ANTHROPIC_AUTH_TOKEN']).toBe('cred-2');
    expect([...(proxy?.live.values() ?? [])]).toEqual([session.sessionId]);
  });

  it('revokes every credential on daemon close', async () => {
    await call('sessions.create', { cwd: root, profile: COPILOT });
    const p = proxy!;
    await server.close();
    expect(p.stopped).toBe(1);
    expect(p.live.size).toBe(0);
  });
});

describe('quota fallback exclusion', () => {
  beforeEach(async () => {
    await boot(true);
    await signIn();
  });

  it('a Copilot primary runs without a chain, so a 429 does not switch it', async () => {
    await call('sessions.create', { cwd: root, profile: COPILOT, profileFallbacks: [{ profile: SECONDARY }] });
    runners[0]?.events.onStatus('error', 'rate limited', { httpStatus: 429 });
    await new Promise((r) => setTimeout(r, 50));
    expect(runners).toHaveLength(1);
  });

  it('a Copilot entry in the fallback list is skipped', async () => {
    await call('sessions.create', { cwd: root, profile: PRIMARY, profileFallbacks: [{ profile: COPILOT }, { profile: SECONDARY }] });
    runners[0]?.events.onStatus('error', 'rate limited', { httpStatus: 429 });
    await vi.waitFor(() => expect(runners).toHaveLength(2));
    expect(runners[1]?.startedWith?.profile?.env['ANTHROPIC_BASE_URL']).toBe('https://secondary.example');
    expect(proxy).toBeUndefined();
  });
});

describe('catalog discovery and credit usage', () => {
  const DELTA = { credits: 12, requests: 1, inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0 };

  async function listed(sessionId: string): Promise<any> {
    const sessions = await call('sessions.list', {});
    return sessions.find((s: any) => s.sessionId === sessionId);
  }

  beforeEach(async () => {
    await boot(true);
    await signIn();
  });

  it('models.discover returns the Copilot catalog without a credential', async () => {
    const result = await call('models.discover', { profile: COPILOT });
    expect(result.error).toBeUndefined();
    expect(result.catalog.map((m: any) => m.id)).toEqual(expect.arrayContaining(['claude-sonnet-5-5', 'claude-haiku-4-5']));
  });

  it('shows credit usage and a USD cost of credits x $0.01, ignoring the SDK estimate', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    runners[0]?.events.onCostUsd?.(9.99);
    proxyOptions?.onUsage?.(session.sessionId, DELTA);
    await vi.waitFor(async () => expect((await listed(session.sessionId))?.copilotUsage?.credits).toBe(12));
    const summary = await listed(session.sessionId);
    expect(summary.copilotUsage).toEqual(DELTA);
    expect(summary.costUsd).toBeCloseTo(0.12, 6);
  });

  it('keeps usage across a daemon restart on the same state dir', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    proxyOptions?.onUsage?.(session.sessionId, DELTA);
    const kept = root;
    socket.close();
    await server.close();
    await boot(true, kept);
    // A session created without a transcript is not listed after a restart, so read the reloaded state directly.
    const internals = server as unknown as { copilotUsage: { get(id: string): { credits: number } | undefined }; costFor(id: string): number | undefined };
    expect(internals.copilotUsage.get(session.sessionId)?.credits).toBe(12);
    expect(internals.costFor(session.sessionId)).toBeCloseTo(0.12, 6);
  });

  it('deletes usage when the session is removed', async () => {
    const { session } = await call('sessions.create', { cwd: root, profile: COPILOT });
    proxyOptions?.onUsage?.(session.sessionId, DELTA);
    await runners[0]?.stop();
    await vi.waitFor(() => expect((server as unknown as { runners: Map<string, unknown> }).runners.has(session.sessionId)).toBe(false));
    (server as unknown as { publishRemoved(ids: string[]): string[] }).publishRemoved([session.sessionId]);
    expect((server as unknown as { copilotUsage: { get(id: string): unknown } }).copilotUsage.get(session.sessionId)).toBeUndefined();
  });
});
