import { describe, expect, it } from 'vitest';
import type { SettingsScope } from '@vsagent/session-view';
import { SettingsService, type SettingsStorage } from '../src/settings-service.js';

const user: SettingsScope = { kind: 'user' };

function fake() {
  const values: Record<string, unknown> = { providerProfiles: { custom: { displayName: 'Custom', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model', unknownFutureField: { keep: true } } } };
  const secretValues = new Map<string, string>();
  const storage: SettingsStorage = {
    effective: key => values[key], local: key => values[key], availableScopes: () => [user], update: async (key, value) => { values[key] = value; },
  };
  const secrets = { get: async (key: string) => secretValues.get(key), store: async (key: string, value: string) => { secretValues.set(key, value); }, delete: async (key: string) => { secretValues.delete(key); } };
  return { values, secretValues, service: new SettingsService(storage, secrets, {}) };
}

describe('SettingsService', () => {
  it('refuses an unopened folder scope before reading settings', async () => {
    const { service } = fake();
    const result = await service.load({ kind: 'folder', uri: 'file:///unopened' });
    expect(result).toMatchObject({ type: 'settingsResult', ok: false, code: 'validation' });
  });

  it('does not include a saved environment secret in a snapshot', async () => {
    const { service } = fake();
    const loaded = await service.load(user, 'load');
    expect(loaded.type).toBe('settingsSnapshot');
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveEnvironment', requestId: 'save', scope: user, name: 'TOKEN', kind: 'secret', value: 'actual-secret', baseline: loaded.baseline });
    expect(JSON.stringify(result)).not.toContain('actual-secret');
    expect(result).toMatchObject({ ok: true, snapshot: { environment: [expect.objectContaining({ name: 'TOKEN', kind: 'secret', secretStatus: 'saved' })] } });
  });

  it('uses the normalized key for a legacy whitespace-padded secret reference', async () => {
    const { service, values, secretValues } = fake();
    values.envSecrets = { TOKEN: ' legacy-reference ' };
    secretValues.set('vsagent.environment.legacy-reference', 'stored-secret');
    const loaded = await service.load(user);
    expect(loaded).toMatchObject({ type: 'settingsSnapshot', snapshot: { environment: [expect.objectContaining({ name: 'TOKEN', kind: 'secret', secretStatus: 'saved' })] } });
    expect(JSON.stringify(loaded)).not.toContain('stored-secret');
  });

  it('preserves unknown profile fields when a form saves known fields', async () => {
    const { service, values } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveProfile', requestId: 'save', scope: user, profileId: 'custom', fields: { displayName: 'Renamed', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model' }, baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: true });
    expect((values.providerProfiles as Record<string, { unknownFutureField: unknown }>).custom!.unknownFutureField).toEqual({ keep: true });
  });

  it('saves a noAuth profile with an empty credentialEnvVar and reports credential source none', async () => {
    const { service } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveProfile', requestId: 'save', scope: user, profileId: 'custom', fields: { displayName: 'Local Proxy', baseUrl: 'http://localhost:4000', harnesses: ['codex'], credentialEnvVar: '', noAuth: true, catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model' }, baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: true });
    const reloaded = await service.load(user);
    if (reloaded.type !== 'settingsSnapshot') throw new Error('expected a snapshot');
    const custom = reloaded.snapshot.profiles.find(profile => profile.id === 'custom');
    expect(custom).toMatchObject({ fields: { noAuth: true }, credential: { source: 'none', description: 'No authentication required' } });
  });

  it('saves a profile with a blank credentialEnvVar and no noAuth, reporting the harness default variable', async () => {
    const { service } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveProfile', requestId: 'save', scope: user, profileId: 'custom', fields: { displayName: 'Local Proxy', baseUrl: 'http://localhost:4000', harnesses: ['codex'], credentialEnvVar: '', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model' }, baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: true });
    const reloaded = await service.load(user);
    if (reloaded.type !== 'settingsSnapshot') throw new Error('expected a snapshot');
    const custom = reloaded.snapshot.profiles.find(profile => profile.id === 'custom');
    expect(custom?.credential.description).toBe('Missing (store a key or set OPENAI_API_KEY)');
  });

  it('detects an externally replaced provider credential without exposing it', async () => {
    const { service, secretValues } = fake();
    secretValues.set('custom', 'before');
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    secretValues.set('custom', 'replaced elsewhere');
    const result = await service.handle({ type: 'setProviderKey', requestId: 'key', scope: user, profileId: 'custom', value: 'submitted-key', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(JSON.stringify(result)).not.toContain('replaced elsewhere');
  });

  it('allows an unrelated settings edit while retaining a profile form baseline', async () => {
    const { service, values } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    values.env = { UNRELATED: 'change' };
    const result = await service.handle({ type: 'saveProfile', requestId: 'save', scope: user, profileId: 'custom', fields: { displayName: 'Changed', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model' }, baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: true });
  });

  it('serializes simultaneous row saves so the stale request conflicts', async () => {
    const { service } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const request = (value: string) => service.handle({ type: 'saveEnvironment' as const, requestId: value, scope: user, name: 'RACE', kind: 'plain' as const, value, baseline: loaded.baseline });
    const [first, second] = await Promise.all([request('one'), request('two')]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('rejects malformed local environment maps without replacing them', async () => {
    const { service, values } = fake();
    values.env = { GOOD: 'ok', BAD: 3 };
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveEnvironment', requestId: 'save', scope: user, name: 'NEW', kind: 'plain', value: 'value', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'validation' });
    expect(values.env).toEqual({ GOOD: 'ok', BAD: 3 });
  });

  it('refuses deletion while an affected scope still names the profile as default', async () => {
    const { service, values } = fake();
    values['codex.primaryProfile'] = 'custom';
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'deleteProfile', requestId: 'delete', scope: user, profileId: 'custom', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'validation' });
    expect((values.providerProfiles as Record<string, unknown>).custom).toBeDefined();
  });

  it('refuses deletion while an affected scope names the profile as a fallback', async () => {
    const { service, values } = fake();
    values['codex.fallbackProfiles'] = ['custom'];
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'deleteProfile', requestId: 'delete', scope: user, profileId: 'custom', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'validation' });
  });

  it('writes an inherited custom profile edit sparsely and retains advanced source fields', async () => {
    const workspace: SettingsScope = { kind: 'workspace' };
    const userProfiles = { custom: { displayName: 'Custom', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model', harnessBaseUrl: { codex: 'https://advanced.example.test' } } };
    const local: Record<string, unknown> = { providerProfiles: {} };
    const storage: SettingsStorage = {
      effective: key => key === 'providerProfiles' ? userProfiles : undefined,
      local: key => local[key], inheritedScope: scope => scope.kind === 'workspace' ? user : undefined,
      availableScopes: () => [user, workspace], update: async (key, value) => { local[key] = value; },
    };
    const secrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined };
    const service = new SettingsService(storage, secrets, {});
    const loaded = await service.load(workspace);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveProfile', requestId: 'save', scope: workspace, profileId: 'custom', fields: { displayName: 'Renamed', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'model', canonical: 'model' }], primaryModel: 'model', subagentModel: 'model' }, baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: true });
    expect(local.providerProfiles).toEqual({ custom: { displayName: 'Renamed' } });
    expect(userProfiles.custom.harnessBaseUrl).toEqual({ codex: 'https://advanced.example.test' });
  });

  it('restores the first environment setting when writing its secret map fails', async () => {
    const values: Record<string, unknown> = { env: { OLD: 'plain' }, envSecrets: { TOKEN: 'old-reference' } };
    let writes = 0;
    const storage: SettingsStorage = {
      effective: key => values[key], local: key => values[key], availableScopes: () => [user],
      update: async (key, value) => { writes++; if (writes === 2) throw new Error('second write failed'); values[key] = value; },
    };
    const secrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined };
    const service = new SettingsService(storage, secrets, {});
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveEnvironment', requestId: 'save', scope: user, name: 'TOKEN', kind: 'plain', value: 'replacement', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'storage' });
    expect(values).toEqual({ env: { OLD: 'plain' }, envSecrets: { TOKEN: 'old-reference' } });
  });

  it('reports partial state when environment compensation itself fails', async () => {
    const values: Record<string, unknown> = { env: { OLD: 'plain' }, envSecrets: { TOKEN: 'old-reference' } };
    let writes = 0;
    const storage: SettingsStorage = {
      effective: key => values[key], local: key => values[key], availableScopes: () => [user],
      update: async (key, value) => { writes++; if (writes === 2 || writes === 3) throw new Error('write failed'); values[key] = value; },
    };
    const secrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined };
    const service = new SettingsService(storage, secrets, {});
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') return;
    const result = await service.handle({ type: 'saveEnvironment', requestId: 'save', scope: user, name: 'TOKEN', kind: 'plain', value: 'replacement', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'storage', error: expect.stringContaining('partially') });
    expect(values.env).toEqual({ OLD: 'plain', TOKEN: 'replacement' });
  });
});
