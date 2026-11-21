import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DaemonServer } from '../src/server.js';
import { ModelDiscoveryService } from '../src/model-discovery.js';
import { openAiCompatibleDiscoveryAdapter } from '../src/discovery/openai-compatible.js';

const roots: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })); });
function server(options: ConstructorParameters<typeof DaemonServer>[2] = {}) {
  const root = mkdtempSync(join(tmpdir(), 'settings-catalog-'));
  roots.push(root);
  const instance = new DaemonServer({ claudeDir: join(root, 'claude'), claudeStateFile: join(root, 'claude.json'), vsagentDir: root }, undefined, options);
  const internal = instance as unknown as { dispatch(connection: unknown, method: string, params: unknown): Promise<unknown>; modelListWrites: Promise<void> };
  return { call: (method: string, params: unknown) => internal.dispatch({}, method, params), settle: () => internal.modelListWrites };
}
const profile = { id: 'test', displayName: 'Test', baseUrl: 'https://test.example', harnesses: ['codex'], credentialEnvVar: 'TEST_DISCOVERY_KEY', catalog: [{ id: 'manual', canonical: 'manual' }], primaryModel: 'manual', subagentModel: 'manual', modelDiscovery: { kind: 'openai-compatible' } };

it('selects provider without sessions, preserves legacy shape and reports failed refresh', async () => {
  const claude = vi.fn(async () => [{ value: 'claude', displayName: 'Claude' }]);
  const codex = vi.fn(async () => [{ value: 'codex', displayName: 'Codex' }]);
  const s = server({ modelListFetchers: { claude, codex } });
  expect(await s.call('models.list', {})).toEqual({ models: [] });
  expect(await s.call('models.list', { provider: 'codex' })).toMatchObject({ models: [{ value: 'codex' }], source: 'live' });
  expect(claude).not.toHaveBeenCalled();
  expect(await s.call('models.list', { provider: 'codex' })).toMatchObject({ source: 'cached' });
  codex.mockRejectedValueOnce(new Error('private secret'));
  expect(await s.call('models.list', { provider: 'codex', refresh: true })).toMatchObject({ models: [{ value: 'codex' }], source: 'stale', error: 'unavailable' });
  await expect(s.call('models.list', { sessionId: 'x', provider: 'codex' })).rejects.toThrow('Invalid model list request');
  await expect(s.call('models.list', { provider: 'invalid' })).rejects.toThrow('Invalid model list request');
  await s.settle();
});

it('validates discovery, resolves ambient credentials, honors noAuth and returns safe statuses', async () => {
  vi.stubEnv('TEST_DISCOVERY_KEY', 'private-key');
  const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'remote' }] }) }));
  const discovery = new ModelDiscoveryService({ fetchImpl: fetch });
  discovery.registerAdapter(openAiCompatibleDiscoveryAdapter);
  const s = server({ modelDiscoveryService: discovery, modelListFetchers: {} });
  const result = await s.call('models.discover', { profile });
  expect(result).toMatchObject({ source: 'live', catalog: [{ id: 'manual' }, { id: 'remote' }] });
  expect(JSON.stringify(result)).not.toContain('private-key');
  expect(fetch.mock.calls[0]).toMatchObject(['https://test.example/v1/models', { headers: { Authorization: 'Bearer private-key' }, redirect: 'error' }]);
  await s.call('models.discover', { profile: { ...profile, noAuth: true }, credential: 'ignored-key' });
  expect(fetch.mock.calls[1]).toMatchObject(['https://test.example/v1/models', { headers: {} }]);
  fetch.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ data: [] }) });
  expect(await s.call('models.discover', { profile, refresh: true })).toMatchObject({ source: 'stale', error: 'auth' });
  for (const invalid of [null, {}, { profile: { ...profile, catalog: null } }, { profile, credential: 1 }]) {
    await expect(s.call('models.discover', invalid)).rejects.toThrow('Invalid model discovery request');
  }
});

it('validates catalog metadata at the models.discover boundary', async () => {
  const discovery = new ModelDiscoveryService({ fetchImpl: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })) });
  discovery.registerAdapter(openAiCompatibleDiscoveryAdapter);
  const s = server({ modelDiscoveryService: discovery, modelListFetchers: {} });
  const withEntry = (extra: object) => ({ profile: { ...profile, catalog: [{ id: 'manual', canonical: 'manual', ...extra }] } });
  const pricing = { inputPerMillionTokens: 1, outputPerMillionTokens: 2 };
  expect(await s.call('models.discover', withEntry({ contextLength: 8192, pricing }))).toMatchObject({ catalog: [{ id: 'manual', contextLength: 8192, pricing }] });
  for (const bad of [{ contextLength: -1 }, { contextLength: 'big' }, { pricing: { inputPerMillionTokens: -1, outputPerMillionTokens: 2 } }, { pricing: { inputPerMillionTokens: 1 } }]) {
    await expect(s.call('models.discover', withEntry(bad))).rejects.toThrow('Invalid model discovery request');
  }
});

it('bounds a stuck CLI refresh', async () => {
  vi.useFakeTimers();
  const s = server({ modelListFetchers: { codex: () => new Promise(() => {}) } });
  const pending = s.call('models.list', { provider: 'codex', refresh: true });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await pending).toEqual({ models: [], source: 'fallback', error: 'timeout' });
});
