import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WebSocket } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CopilotInferenceService, COPILOT_INFERENCE_ENV, copilotInferenceEnabled } from '../src/copilot-inference.js';
import { GH_AUTH_TOKEN_ARGS, GH_COMMAND, type ExecFileFn } from '../src/copilot-credential.js';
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
    expect((await service.status()).state).toBe('signed-out');
  });

  it('sets and clears the holder, and status never carries the token', async () => {
    const { service, onStatusChanged } = make(fetchReturning(200));
    const status = await service.setCredential({ source: 'vscode', token: SECRET, login: 'octo' });
    expect(service.holder.get()).toBe(SECRET);
    expect(status).toEqual({ state: 'available', source: 'vscode', login: 'octo' });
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
    const status = await service.setCredential({ source: 'vscode', token: SECRET });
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
    expect((await service.setCredential({ source: 'vscode', token: SECRET })).state).toBe('unavailable');
    const first = calls;
    await service.status();
    expect(calls).toBe(first);
    now += 60_000;
    await service.status();
    expect(calls).toBeGreaterThan(first);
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

  it('clears the holder and throws when gh fails', async () => {
    const exec: ExecFileFn = async () => {
      throw Object.assign(new Error('x'), { code: 'ENOENT' });
    };
    const { service } = make(fetchReturning(200), { exec });
    await service.setCredential({ source: 'vscode', token: SECRET });
    await expect(service.setCredential({ source: 'gh' })).rejects.toThrow(/gh CLI was not found/);
    expect(service.holder.get()).toBeUndefined();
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
    const pending = new Map<number, (v: { result?: unknown; error?: { code: number; message: string } }) => void>();
    const notifications: Array<{ method: string; params: any }> = [];
    socket.on('message', (data) => {
      const m = JSON.parse(String(data));
      if (m.id !== undefined) pending.get(m.id)?.(m);
      else notifications.push(m);
    });
    const call = async (method: string, params: unknown = {}): Promise<any> => {
      const id = nextId++;
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      const r = await new Promise<{ result?: unknown; error?: { code: number; message: string } }>((resolve) => pending.set(id, resolve));
      if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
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
    expect(result.status).toEqual({ state: 'available', source: 'vscode', login: 'octo' });
    expect(server.copilotInference?.holder.get()).toBe(SECRET);
    const status = await call('daemon.status');
    expect(status.copilotInference.state).toBe('available');
    await call('copilotInference.setCredential', { source: 'vscode', clear: true });
    expect(server.copilotInference?.holder.get()).toBeUndefined();
    expect((await call('daemon.status')).copilotInference.state).toBe('signed-out');
    await new Promise((r) => setTimeout(r, 50));
    const everything = JSON.stringify([result, status, notifications]) + readFileSync(logPath, 'utf8');
    expect(everything).not.toContain(SECRET);
    expect(notifications.some((n) => n.method === 'daemon.status')).toBe(true);
  });

  it('validates params', async () => {
    const { call } = await start(true);
    await expect(call('copilotInference.setCredential', { source: 'vscode' })).rejects.toThrow(/needs a token or clear/);
    await expect(call('copilotInference.setCredential', { source: 'gh', token: SECRET })).rejects.toThrow(/omit token/);
    await expect(call('copilotInference.setCredential', { source: 'other' })).rejects.toThrow(/Invalid/);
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
