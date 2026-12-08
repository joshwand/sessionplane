import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CopilotInferenceService, COPILOT_CREDENTIAL_MAX_LENGTH, COPILOT_INFERENCE_ENV, copilotInferenceEnabled, normalizeCredentialText } from '../src/copilot-inference.js';
import { GH_AUTH_TOKEN_ARGS, GH_COMMAND, GhTokenError, type ExecFileFn } from '../src/copilot-credential.js';
import { RpcErrorCodes } from '@sessionplane/protocol';
import { DaemonServer } from '../src/server.js';

const SECRET = 'ghu_SECRET_TOKEN_VALUE_123';
const GH_SECRET = 'gho_GH_CLI_TOKEN_456';
const CAPI_BASE = 'https://capi.example.test';

function fetchReturning(status: number): typeof fetch {
  return (async () =>
    status === 200
      ? new Response(JSON.stringify({ endpoints: { api: CAPI_BASE } }), { status })
      : new Response('{}', { status })) as unknown as typeof fetch;
}

async function settled(service: CopilotInferenceService) {
  await vi.waitFor(() => expect(service.status().state).not.toBe('checking'));
  return service.status();
}

const okExec: ExecFileFn = async () => ({ stdout: `${GH_SECRET}\n` });

describe('copilotInferenceEnabled', () => {
  it('is on only for the documented value', () => {
    expect(copilotInferenceEnabled({ [COPILOT_INFERENCE_ENV]: '1' })).toBe(true);
    expect(copilotInferenceEnabled({ [COPILOT_INFERENCE_ENV]: 'true' })).toBe(false);
    expect(copilotInferenceEnabled({})).toBe(false);
  });
});

describe('CopilotInferenceService', () => {
  function make(fetchFn: typeof fetch, extra: Partial<ConstructorParameters<typeof CopilotInferenceService>[0]> = {}) {
    const onCredentialNeeded = vi.fn();
    const onStatusChanged = vi.fn();
    const service = new CopilotInferenceService({
      userAgent: 'test',
      onCredentialNeeded,
      onStatusChanged,
      clientOptions: { fetchFn },
      ...extra,
    });
    return { service, onCredentialNeeded, onStatusChanged };
  }

  it('is signed-out with no token', async () => {
    const { service } = make(fetchReturning(200));
    expect(service.status().state).toBe('signed-out');
  });

  it('sets and clears the holder, and status never carries the token', async () => {
    const { service, onStatusChanged } = make(fetchReturning(200));
    const status = await service.setCredential({ source: 'vscode', token: SECRET, login: 'octo' });
    expect(service.holder.get()).toBe(SECRET);
    expect(status).toMatchObject({ state: 'checking', source: 'vscode', login: 'octo' });
    expect(await settled(service)).toEqual({ state: 'available', source: 'vscode', login: 'octo' });
    expect(JSON.stringify(status)).not.toContain(SECRET);
    expect(onStatusChanged).toHaveBeenCalled();
    const cleared = await service.setCredential({ source: 'vscode', clear: true });
    expect(service.holder.get()).toBeUndefined();
    expect(cleared.state).toBe('signed-out');
  });

  it.each([
    [401, 'signed-out'],
    [403, 'no-copilot'],
    [404, 'no-copilot'],
    [500, 'unavailable'],
  ])('maps a discovery %i to %s', async (httpStatus, state) => {
    const { service } = make(fetchReturning(httpStatus));
    await service.setCredential({ source: 'vscode', token: SECRET });
    const status = await settled(service);
    expect(status.state).toBe(state);
    expect(JSON.stringify(status)).not.toContain(SECRET);
  });

  it('maps a network failure to unavailable and reuses it briefly', async () => {
    let calls = 0;
    let now = 0;
    const failing = (async () => {
      calls += 1;
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const { service } = make(failing, { now: () => now });
    await service.setCredential({ source: 'vscode', token: SECRET });
    expect((await settled(service)).state).toBe('unavailable');
    const first = calls;
    service.status();
    expect(calls).toBe(first);
    now += 60_000;
    expect(service.status().state).toBe('unavailable');
    await vi.waitFor(() => expect(calls).toBeGreaterThan(first));
    await settled(service);
  });

  it('broadcasts credentialNeeded when the vscode source needs a fresh token', async () => {
    const { service, onCredentialNeeded } = make(fetchReturning(200));
    await service.setCredential({ source: 'vscode', token: SECRET });
    const pending = service.holder.requestFresh(1000);
    expect(onCredentialNeeded).toHaveBeenCalledTimes(1);
    service.holder.set('ghu_NEW');
    await expect(pending).resolves.toBe('ghu_NEW');
  });

  it('re-runs gh through the injected exec for the gh source', async () => {
    const calls: Array<{ file: string; args: readonly string[] }> = [];
    let output = GH_SECRET;
    const exec: ExecFileFn = async (file, args) => {
      calls.push({ file, args });
      return { stdout: `${output}\n` };
    };
    const { service, onCredentialNeeded } = make(fetchReturning(200), { exec });
    await service.setCredential({ source: 'gh' });
    expect(service.holder.get()).toBe(GH_SECRET);
    expect(calls).toEqual([{ file: GH_COMMAND, args: GH_AUTH_TOKEN_ARGS }]);
    output = 'gho_ROTATED';
    await expect(service.holder.requestFresh(1000)).resolves.toBe('gho_ROTATED');
    expect(calls).toHaveLength(2);
    expect(onCredentialNeeded).not.toHaveBeenCalled();
  });

  it('clears the holder and throws when gh is missing', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('x'), { code: 'ENOENT' });
    };
    const { service } = make(fetchReturning(200), { exec });
    await service.setCredential({ source: 'vscode', token: SECRET });
    await expect(service.setCredential({ source: 'gh' })).rejects.toThrow(/gh CLI was not found/);
    expect(service.holder.get()).toBeUndefined();
  });

  it('clears the holder when gh is not logged in', async () => {
    const exec: ExecFileFn = async () => ({ stdout: '\n' });
    const { service } = make(fetchReturning(200), { exec });
    await service.setCredential({ source: 'vscode', token: SECRET });
    await expect(service.setCredential({ source: 'gh' })).rejects.toBeInstanceOf(GhTokenError);
    expect(service.holder.get()).toBeUndefined();
  });

  it.each(['ETIMEDOUT', 'EOTHER'])('keeps the current token on a transient gh failure (%s)', async (code) => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('x'), { code, killed: code === 'ETIMEDOUT' });
    };
    const { service } = make(fetchReturning(200), { exec });
    await service.setCredential({ source: 'vscode', token: SECRET });
    await expect(service.setCredential({ source: 'gh' })).rejects.toBeInstanceOf(GhTokenError);
    expect(service.holder.get()).toBe(SECRET);
  });

  it('broadcasts the status once per setCredential', async () => {
    const { service, onStatusChanged } = make(fetchReturning(200), { exec: okExec });
    await service.setCredential({ source: 'vscode', token: SECRET });
    expect(onStatusChanged).toHaveBeenCalledTimes(1);
    await service.setCredential({ source: 'gh' });
    expect(onStatusChanged).toHaveBeenCalledTimes(2);
    await service.setCredential({ source: 'gh', clear: true });
    expect(onStatusChanged).toHaveBeenCalledTimes(3);
  });

  describe('overlapping requests', () => {
    function deferredExec() {
      let release: (token: string) => void = () => undefined;
      const exec: ExecFileFn = () => new Promise((resolve) => { release = (token) => resolve({ stdout: `${token}\n` }); });
      return { exec, release: (token: string) => release(token) };
    }

    it('a vscode set while gh is pending keeps the vscode token and source', async () => {
      const { exec, release } = deferredExec();
      const { service } = make(fetchReturning(200), { exec });
      const ghCall = service.setCredential({ source: 'gh' });
      await service.setCredential({ source: 'vscode', token: SECRET });
      release(GH_SECRET);
      await ghCall;
      expect(service.holder.get()).toBe(SECRET);
      expect(service.getSource()).toBe('vscode');
    });

    it('a clear while gh is pending leaves the holder empty', async () => {
      const { exec, release } = deferredExec();
      const { service } = make(fetchReturning(200), { exec });
      const ghCall = service.setCredential({ source: 'gh' });
      await service.setCredential({ source: 'gh', clear: true });
      release(GH_SECRET);
      await ghCall;
      expect(service.holder.get()).toBeUndefined();
    });

    it('a gh refresh started before switching to vscode does not set the gh token', async () => {
      const { exec, release } = deferredExec();
      const { service } = make(fetchReturning(200), { exec });
      service.holder.set('ghu_OLD');
      service.holder.setFreshTokenRequester(undefined);
      // Register the gh requester through a gh setCredential that finishes first.
      const first = service.setCredential({ source: 'gh' });
      release('gho_FIRST');
      await first;
      const refresh = service.holder.requestFresh(200);
      refresh.catch(() => undefined);
      await service.setCredential({ source: 'vscode', token: SECRET });
      release(GH_SECRET);
      await new Promise((r) => setTimeout(r, 20));
      expect(service.holder.get()).toBe(SECRET);
      await expect(refresh).resolves.toBe(SECRET);
    });

    it('a failed gh read from an older generation neither clears nor throws over a newer token', async () => {
      const exec: ExecFileFn = () => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('x'), { code: 'ENOENT' })), 10));
      const { service } = make(fetchReturning(200), { exec });
      const ghCall = service.setCredential({ source: 'gh' });
      await service.setCredential({ source: 'vscode', token: SECRET });
      await ghCall;
      expect(service.holder.get()).toBe(SECRET);
    });
  });

  it('does not record a probe result for a token that changed during the probe', async () => {
    let release: () => void = () => undefined;
    const slow = (async () => {
      await new Promise<void>((r) => { release = r; });
      return new Response('{}', { status: 401 });
    }) as unknown as typeof fetch;
    const { service } = make(slow);
    await service.setCredential({ source: 'vscode', token: SECRET });
    expect(service.status().state).toBe('checking');
    service.holder.set('ghu_OTHER');
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(service.status().state).toBe('checking');
  });

  it('status returns immediately without waiting for the probe and broadcasts when it finishes', async () => {
    let release: () => void = () => undefined;
    const slow = (async () => {
      await new Promise<void>((r) => { release = r; });
      return new Response(JSON.stringify({ endpoints: { api: CAPI_BASE } }), { status: 200 });
    }) as unknown as typeof fetch;
    const { service, onStatusChanged } = make(slow);
    await service.setCredential({ source: 'vscode', token: SECRET });
    const calls = onStatusChanged.mock.calls.length;
    expect(service.status().state).toBe('checking');
    release();
    await vi.waitFor(() => expect(service.status().state).toBe('available'));
    expect(onStatusChanged.mock.calls.length).toBe(calls + 1);
  });

  it('does not ask clients for a token after a clear', async () => {
    const { service, onCredentialNeeded } = make(fetchReturning(200));
    await service.setCredential({ source: 'vscode', token: SECRET });
    await service.setCredential({ source: 'vscode', clear: true });
    const pending = service.holder.requestFresh(20);
    await expect(pending).rejects.toThrow();
    expect(onCredentialNeeded).not.toHaveBeenCalled();
  });

  it('dispose unsubscribes the holder listener', async () => {
    const { service, onStatusChanged } = make(fetchReturning(200));
    service.dispose();
    onStatusChanged.mockClear();
    service.holder.set('ghu_AFTER_DISPOSE');
    expect(onStatusChanged).not.toHaveBeenCalled();
  });
});

describe('normalizeCredentialText', () => {
  it('trims and rejects empty, whitespace, control characters and over-long values', () => {
    expect(normalizeCredentialText('  abc  ')).toBe('abc');
    expect(normalizeCredentialText('   ')).toBeUndefined();
    expect(normalizeCredentialText('')).toBeUndefined();
    expect(normalizeCredentialText('a b')).toBeUndefined();
    expect(normalizeCredentialText('a\u0000b')).toBeUndefined();
    expect(normalizeCredentialText('a\nb')).toBeUndefined();
    expect(normalizeCredentialText('x'.repeat(COPILOT_CREDENTIAL_MAX_LENGTH))).toBeDefined();
    expect(normalizeCredentialText('x'.repeat(COPILOT_CREDENTIAL_MAX_LENGTH + 1))).toBeUndefined();
  });
});

describe('copilotInference.setCredential over the WebSocket', () => {
  const dirs: string[] = [];
  const servers: DaemonServer[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) await s.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function start(enabled: boolean, extra: ConstructorParameters<typeof DaemonServer>[2] = {}) {
    const root = mkdtempSync(join(tmpdir(), 'sessionplane-copilot-inference-'));
    dirs.push(root);
    const server = new DaemonServer(
      {
        claudeDir: join(root, '.claude'),
        claudeStateFile: join(root, '.claude.json'),
        stateDir: join(root, '.sessionplane'),
      },
      undefined,
      {
        copilotInferenceEnabled: enabled,
        copilotInferenceOptions: { exec: okExec, clientOptions: { fetchFn: fetchReturning(200) } },
        ...extra,
      },
    );
    servers.push(server);
    const info = await server.listen();
    const socket = new WebSocket(`ws://127.0.0.1:${info.port}/rpc?token=${info.token}`);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    let nextId = 1;
    const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string; data?: unknown } }) => void>();
    const notifications: Array<{ method: string; params: any }> = [];
    socket.on('message', (data) => {
      const m = JSON.parse(String(data));
      if (m.id !== undefined) pending.get(m.id)?.(m);
      else notifications.push(m);
    });
    const call = async (method: string, params: unknown = {}): Promise<any> => {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const r = await new Promise<{ result?: unknown; error?: { code: number; message: string; data?: unknown } }>((resolve) => pending.set(id, resolve));
      if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code, data: r.error.data });
      return r.result;
    };
    return { server, call, notifications, socket, logPath: join(root, '.sessionplane', 'daemon.log') };
  }

  it('refuses setCredential with the flag off and reports the feature disabled', async () => {
    const { call } = await start(false);
    await expect(call('copilotInference.setCredential', { source: 'vscode', token: SECRET })).rejects.toThrow(/SESSIONPLANE_COPILOT_INFERENCE/);
    const status = await call('daemon.status');
    expect(status.copilotInference.state).toBe('disabled');
    expect(status.capabilities.copilotInference).toBeUndefined();
  });

  it('sets and clears the credential, never echoing or logging the token', async () => {
    const { call, notifications, logPath, server } = await start(true);
    const before = await call('daemon.status');
    expect(before.capabilities.copilotInference).toEqual({ rpcVersion: 1 });
    expect(before.copilotInference.state).toBe('signed-out');
    const result = await call('copilotInference.setCredential', { source: 'vscode', token: SECRET, login: 'octo' });
    expect(result.status).toMatchObject({ state: 'checking', source: 'vscode', login: 'octo' });
    expect(server.copilotInference?.holder.get()).toBe(SECRET);
    await vi.waitFor(async () => expect((await call('daemon.status')).copilotInference.state).toBe('available'));
    const status = await call('daemon.status');
    await call('copilotInference.setCredential', { source: 'vscode', clear: true });
    expect(server.copilotInference?.holder.get()).toBeUndefined();
    expect((await call('daemon.status')).copilotInference.state).toBe('signed-out');
    await new Promise((r) => setTimeout(r, 50));
    const logText = readFileSync(logPath, 'utf8');
    expect(logText.length).toBeGreaterThan(0);
    const everything = JSON.stringify([result, status, notifications]) + logText;
    expect(everything).not.toContain(SECRET);
    expect(notifications.some((n) => n.method === 'daemon.status')).toBe(true);
  });

  it('validates params', async () => {
    const { call } = await start(true);
    await expect(call('copilotInference.setCredential', { source: 'vscode' })).rejects.toThrow(/needs a token or clear/);
    await expect(call('copilotInference.setCredential', { source: 'gh', token: SECRET })).rejects.toThrow(/omit token/);
    await expect(call('copilotInference.setCredential', { source: 'other' })).rejects.toThrow(/Invalid/);
    for (const token of ['   ', 'a b', 'a\u0000b', 'x'.repeat(COPILOT_CREDENTIAL_MAX_LENGTH + 1)]) {
      await expect(call('copilotInference.setCredential', { source: 'vscode', token })).rejects.toThrow(/empty, too long/);
    }
    await expect(call('copilotInference.setCredential', { source: 'vscode', token: SECRET, login: 'a b' })).rejects.toThrow(/empty, too long/);
  });

  it('answers a failed gh read with AuthRequired and a fixed message', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('boom'), { code: 'ENOENT' });
    };
    const { call } = await start(true, { copilotInferenceOptions: { exec, clientOptions: { fetchFn: fetchReturning(200) } } });
    await expect(call('copilotInference.setCredential', { source: 'gh' })).rejects.toMatchObject({
      code: RpcErrorCodes.AuthRequired,
      message: expect.stringContaining('could not read the gh token'),
    });
  });

  it('passes the gh failure code back as error data', async () => {
    const cases: Array<[Error, string]> = [
      [Object.assign(new Error('boom'), { code: 'ENOENT' }), 'gh-missing'],
      [Object.assign(new Error('timed out'), { code: 'ETIMEDOUT', killed: true }), 'gh-timeout'],
      [Object.assign(new Error('not logged in'), { code: 1, stderr: 'You are not logged into any GitHub hosts' }), 'gh-not-logged-in'],
    ];
    for (const [failure, ghFailure] of cases) {
      const exec: ExecFileFn = async () => {
        throw failure;
      };
      const { call } = await start(true, { copilotInferenceOptions: { exec, clientOptions: { fetchFn: fetchReturning(200) } } });
      await expect(call('copilotInference.setCredential', { source: 'gh' })).rejects.toMatchObject({
        code: RpcErrorCodes.AuthRequired,
        data: { ghFailure },
      });
    }
  });

  it('reads the gh token itself for the gh source and keeps it out of responses', async () => {
    const { call, server } = await start(true);
    const result = await call('copilotInference.setCredential', { source: 'gh' });
    expect(server.copilotInference?.holder.get()).toBe(GH_SECRET);
    expect(result.status.source).toBe('gh');
    expect(JSON.stringify(result)).not.toContain(GH_SECRET);
  });

  it('sends credentialNeeded to connected clients when the vscode source needs a fresh token', async () => {
    const { call, notifications, server } = await start(true);
    await call('copilotInference.setCredential', { source: 'vscode', token: SECRET });
    const pending = server.copilotInference!.holder.requestFresh(2000);
    await vi.waitFor(() => expect(notifications.some((n) => n.method === 'copilotInference.credentialNeeded')).toBe(true));
    await call('copilotInference.setCredential', { source: 'vscode', token: 'ghu_NEW' });
    await expect(pending).resolves.toBe('ghu_NEW');
  });
});

describe('availability probe failure logging', () => {
  function makeLogged(fetchFn: typeof fetch, now: () => number = Date.now) {
    const lines: string[] = [];
    const service = new CopilotInferenceService({
      userAgent: 'test',
      onCredentialNeeded: () => undefined,
      clientOptions: { fetchFn },
      log: (m) => lines.push(m),
      now,
    });
    return { service, lines };
  }

  const probeLines = (lines: string[]): string[] => lines.filter((l) => l.includes('availability probe failed'));

  it('logs the cause code and message of a network error', async () => {
    const root = Object.assign(new Error('unable to get local issuer certificate'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' });
    const { service, lines } = makeLogged((async () => { throw new TypeError('fetch failed', { cause: root }); }) as unknown as typeof fetch);
    await service.setCredential({ source: 'vscode', token: SECRET });
    expect((await settled(service)).state).toBe('unavailable');
    expect(probeLines(lines)).toHaveLength(1);
    expect(probeLines(lines)[0]).toContain('kind=unavailable');
    expect(probeLines(lines)[0]).toContain('cause=UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate');
    expect(lines.join('\n')).not.toContain(SECRET);
    service.dispose();
  });

  it('logs a timeout', async () => {
    const { service, lines } = makeLogged((async () => { throw new DOMException('The operation timed out.', 'TimeoutError'); }) as unknown as typeof fetch);
    await service.setCredential({ source: 'vscode', token: SECRET });
    await settled(service);
    expect(probeLines(lines)[0]).toContain('TimeoutError');
    service.dispose();
  });

  it('logs a non-OK HTTP status', async () => {
    const { service, lines } = makeLogged(fetchReturning(503));
    await service.setCredential({ source: 'vscode', token: SECRET });
    await settled(service);
    expect(probeLines(lines)[0]).toContain('kind=unavailable status=503');
    service.dispose();
  });

  it('logs a discovery response without endpoints.api', async () => {
    const { service, lines } = makeLogged((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch);
    await service.setCredential({ source: 'vscode', token: SECRET });
    await settled(service);
    expect(probeLines(lines)[0]).toContain('no endpoints.api');
    expect(lines.join('\n')).not.toContain(SECRET);
    service.dispose();
  });

  it('does not repeat an identical failure inside the failure cache window', async () => {
    let clock = 1_000;
    const { service, lines } = makeLogged(fetchReturning(503), () => clock);
    await service.setCredential({ source: 'vscode', token: SECRET });
    await settled(service);
    for (let i = 0; i < 5; i++) service.status();
    expect(probeLines(lines)).toHaveLength(1);
    clock += 31_000;
    service.status();
    await vi.waitFor(() => expect(probeLines(lines)).toHaveLength(2));
    service.dispose();
  });
});
