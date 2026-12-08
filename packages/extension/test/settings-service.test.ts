import { setWorkspaceTrustReader } from '../src/copilot-inference.js';
import { describe, expect, it } from 'vitest';
import type { SettingsScope } from '@sessionplane/session-view';
import { SettingsService, type SettingsStorage } from '../src/settings-service.js';

const user: SettingsScope = { kind: 'user' };
const SHORTLIST_METHODS = ['daemon.status', 'models.shortlist.get', 'models.shortlist.star'];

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
    secretValues.set('sessionplane.environment.legacy-reference', 'stored-secret');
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

  it('refuses a submitted key for a saved noAuth profile and preserves its existing key', async () => {
    const { service, values, secretValues } = fake();
    (values.providerProfiles as Record<string, Record<string, unknown>>).custom!.noAuth = true;
    secretValues.set('custom', 'retained-key');
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') throw new Error('expected snapshot');
    const result = await service.handle({ type: 'setProviderKey', requestId: 'key', scope: user, profileId: 'custom', value: 'hidden-draft-key', baseline: loaded.baseline });
    expect(result).toMatchObject({ ok: false, code: 'validation', error: expect.stringContaining('requires no authentication') });
    expect(secretValues.get('custom')).toBe('retained-key');
    expect(JSON.stringify(result)).not.toContain('hidden-draft-key');
    expect(JSON.stringify(result)).not.toContain('retained-key');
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

describe('settings defaults and advanced fields', () => {
  const workspace: SettingsScope = { kind: 'workspace' };
  const folder: SettingsScope = { kind: 'folder', uri: 'file:///project' };
  function scoped() {
    const layers: Record<string, Record<string, unknown>> = { user: {}, workspace: {}, folder: {} };
    const merge = (a: unknown, b: unknown): unknown => {
      if (b === undefined) return a;
      if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
        const result = { ...a } as Record<string, unknown>;
        for (const [key, value] of Object.entries(b)) result[key] = merge(result[key], value);
        return result;
      }
      return b;
    };
    const storage: SettingsStorage = {
      local: (key, scope) => layers[scope.kind]![key],
      effective: (key, scope) => ['user', ...(scope.kind !== 'user' ? ['workspace'] : []), ...(scope.kind === 'folder' ? ['folder'] : [])].reduce((value, layer) => merge(value, layers[layer]![key]), undefined as unknown),
      inheritedScope: scope => scope.kind === 'folder' ? workspace : scope.kind === 'workspace' ? user : undefined,
      availableScopes: () => [user, workspace, folder],
      update: async (key, value, scope) => { if (value === undefined) delete layers[scope.kind]![key]; else layers[scope.kind]![key] = value; },
    };
    return { layers, service: new SettingsService(storage, { get: async () => undefined, store: async () => undefined, delete: async () => undefined }, {}) };
  }
  async function baseline(service: SettingsService, scope = user) {
    const loaded = await service.load(scope);
    if (loaded.type !== 'settingsSnapshot') throw new Error('Expected snapshot');
    return loaded;
  }
  it('saves each scoped default separately and resets to inheritance', async () => {
    const { service, layers } = scoped();
    layers.user!['claude.defaultModel'] = 'inherited';
    const loaded = await baseline(service, folder);
    expect(loaded.snapshot.defaults?.claude.defaultModel).toMatchObject({ value: 'inherited', inheritedValue: 'inherited', sourceScope: user, supported: true });
    expect(loaded.snapshot.defaults?.claude.primaryProfile.supported).toBe(false);
    const saved = await service.handle({ type: 'saveDefault', requestId: 'save', scope: folder, key: 'claude.defaultModel', value: ' manual-model ', baseline: loaded.baseline });
    expect(saved).toMatchObject({ ok: true });
    expect(layers.folder).toEqual({ 'claude.defaultModel': 'manual-model' });
    const current = await baseline(service, folder);
    const reset = await service.handle({ type: 'resetDefault', requestId: 'reset', scope: folder, key: 'claude.defaultModel', baseline: current.baseline });
    expect(reset).toMatchObject({ ok: true, snapshot: { defaults: { claude: { defaultModel: { value: 'inherited' } } } } });
    expect(layers.folder).toEqual({});
  });
  it('shows requested permissions and the runtime user ceiling; changing the ceiling invalidates a draft', async () => {
    const { service, layers } = scoped();
    layers.user!.defaultPermissionMode = 'default';
    layers.folder!.defaultPermissionMode = 'bypassPermissions';
    const loaded = await baseline(service, folder);
    expect(loaded.snapshot.defaults?.permissionMode).toMatchObject({ value: 'bypassPermissions', effectiveValue: 'default', clamp: { requested: 'bypassPermissions', applied: 'default' } });
    layers.user!.defaultPermissionMode = 'plan';
    expect(await service.handle({ type: 'saveDefault', requestId: 'save', scope: folder, key: 'defaultPermissionMode', value: 'acceptEdits', baseline: loaded.baseline })).toMatchObject({ ok: false, code: 'conflict' });
  });
  it('validates defaults and forbids window defaults at folder scope', async () => {
    const { service } = scoped();
    const loaded = await baseline(service, folder);
    for (const key of ['claude.primaryProfile', 'codex.fallbackProfiles'] as const) {
      expect(await service.handle({ type: 'resetDefault', requestId: key, scope: folder, key, baseline: loaded.baseline })).toMatchObject({ ok: false, code: 'validation' });
    }
    const userLoaded = await baseline(service);
    for (const [key, value] of [['defaultPermissionMode', 'bad'], ['claude.primaryProfile', 'missing'], ['codex.fallbackProfiles', ['missing']]] as const) {
      expect(await service.handle({ type: 'saveDefault', requestId: key, scope: user, key, value: value as string | string[], baseline: userLoaded.baseline })).toMatchObject({ ok: false, code: 'validation' });
    }
  });
  it('keeps ordered fallbacks and allows unrelated default changes but rejects stale target edits', async () => {
    const { service, layers } = scoped();
    const loaded = await baseline(service);
    const ids = loaded.snapshot.profiles.filter(p => p.fields.harnesses?.includes('codex')).slice(0, 2).map(p => p.id);
    expect(ids.length).toBe(2);
    expect(await service.handle({ type: 'saveDefault', requestId: 'fallback', scope: user, key: 'codex.fallbackProfiles', value: ids, baseline: loaded.baseline })).toMatchObject({ ok: true });
    expect(layers.user!['codex.fallbackProfiles']).toEqual(ids);
    expect(await service.handle({ type: 'saveDefault', requestId: 'model', scope: user, key: 'codex.defaultModel', value: '', baseline: loaded.baseline })).toMatchObject({ ok: true });
    expect(await service.handle({ type: 'saveDefault', requestId: 'stale', scope: user, key: 'codex.fallbackProfiles', value: [], baseline: loaded.baseline })).toMatchObject({ ok: false, code: 'conflict' });
  });
  it('returns safe typed defaults and actionable diagnostics for malformed external settings', async () => {
    const { service, layers } = scoped();
    layers.user!['claude.fallbackProfiles'] = 'oops';
    layers.user!['codex.defaultModel'] = {};
    layers.user!.defaultPermissionMode = false;
    const loaded = await baseline(service);
    expect(loaded.snapshot.defaults?.claude.fallbackProfiles).toMatchObject({ value: [], error: expect.any(String) });
    expect(loaded.snapshot.defaults?.codex.defaultModel.value).toBe('');
    expect(loaded.snapshot.defaults?.permissionMode.effectiveValue).toBe('default');
  });
  it('reports transport and saves, validates and resets slotModels on the Copilot profile only', async () => {
    const COPILOT = 'github-copilot';
    const { service, layers } = scoped();
    setWorkspaceTrustReader(() => true);
    layers.user!['copilotInference.enabled'] = true;
    let loaded = await baseline(service, workspace);
    const copilot = () => loaded.snapshot.profiles.find(p => p.id === COPILOT);
    const save = (profileId: string, fields: unknown, resetFields?: string[]) => service.handle({ type: 'saveProfile', requestId: 'r', scope: workspace, profileId, fields, ...(resetFields ? { resetFields } : {}), baseline: loaded.baseline } as never);
    expect(copilot()?.transport).toBe('copilot-proxy');
    expect(loaded.snapshot.profiles.find(p => p.id === 'openrouter')?.transport).toBeUndefined();
    expect(await save(COPILOT, { slotModels: { opus: ' claude-opus-4 ', sonnet: '' } })).toMatchObject({ ok: true });
    expect((layers.workspace!.providerProfiles as Record<string, unknown>)[COPILOT]).toEqual({ slotModels: { opus: 'claude-opus-4' } });
    loaded = await baseline(service, workspace);
    expect(copilot()?.fields.slotModels).toMatchObject({ opus: 'claude-opus-4' });
    for (const slotModels of ['opus', { opus: 1 }, { turbo: 'x' }]) expect(await save(COPILOT, { slotModels })).toMatchObject({ ok: false, code: 'validation' });
    expect(await save('openrouter', { slotModels: { opus: 'x' } })).toMatchObject({ ok: false, code: 'validation' });
    expect(await save(COPILOT, {}, ['slotModels'])).toMatchObject({ ok: true });
    expect(JSON.stringify(layers.workspace!.providerProfiles ?? {})).not.toContain('claude-opus-4');
  });
  it('edits advanced fields sparsely, validates discovery, and resets a nested override to inherited endpoints', async () => {
    const { service, layers } = scoped();
    layers.user!.providerProfiles = { custom: { displayName: 'Custom', baseUrl: 'https://example.test', harnesses: ['claude', 'codex'], catalog: [{ id: 'm', canonical: 'mapped' }], primaryModel: 'm', subagentModel: 'm', harnessBaseUrl: { claude: 'https://claude.test', codex: 'https://codex.test' }, unknown: true } };
    layers.workspace!.providerProfiles = { custom: { harnessBaseUrl: { codex: 'https://override.test' } } };
    let loaded = await baseline(service, workspace);
    expect(await service.handle({ type: 'saveProfile', requestId: 'advanced', scope: workspace, profileId: 'custom', fields: { anthropicCredentialVar: 'ANTHROPIC_API_KEY', modelDiscovery: { kind: 'openai-compatible', url: 'https://models.test/v1/models' } }, baseline: loaded.baseline })).toMatchObject({ ok: true });
    expect(layers.workspace!.providerProfiles).toEqual({ custom: { harnessBaseUrl: { codex: 'https://override.test' }, anthropicCredentialVar: 'ANTHROPIC_API_KEY', modelDiscovery: { kind: 'openai-compatible', url: 'https://models.test/v1/models' } } });
    loaded = await baseline(service, workspace);
    expect(await service.handle({ type: 'saveProfile', requestId: 'invalid', scope: workspace, profileId: 'custom', fields: { modelDiscovery: { kind: 'openai-compatible', url: 'file:///secret' } }, baseline: loaded.baseline })).toMatchObject({ ok: false, code: 'validation' });
    const reset = await service.handle({ type: 'saveProfile', requestId: 'reset', scope: workspace, profileId: 'custom', fields: {}, resetFields: ['harnessBaseUrl'], baseline: loaded.baseline });
    expect(reset).toMatchObject({ ok: true });
    const profile = (await baseline(service, workspace)).snapshot.profiles.find(p => p.id === 'custom');
    expect(profile?.fields.harnessBaseUrl).toEqual({ claude: 'https://claude.test', codex: 'https://codex.test' });
    expect(profile?.localFields?.harnessBaseUrl).toBeUndefined();
  });
});

describe('preset advanced editing', () => {
  it('does not copy resolved preset fields into a sparse override', async () => {
    const { service, values } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') throw new Error('Expected snapshot');
    const preset = loaded.snapshot.profiles.find(profile => profile.preset)!;
    expect(await service.handle({ type: 'saveProfile', requestId: 'preset', scope: user, profileId: preset.id, fields: { ...preset.fields, displayName: 'Renamed preset' }, baseline: loaded.baseline })).toMatchObject({ ok: true });
    expect((values.providerProfiles as Record<string, unknown>)[preset.id]).toEqual({ displayName: 'Renamed preset' });
  });
  it('rejects duplicate catalog mappings even before preset overlay merges entries', async () => {
    const { service } = fake();
    const loaded = await service.load(user);
    if (loaded.type !== 'settingsSnapshot') throw new Error('Expected snapshot');
    const preset = loaded.snapshot.profiles.find(profile => profile.preset)!;
    const model = preset.fields.catalog![0]!;
    expect(await service.handle({ type: 'saveProfile', requestId: 'duplicate', scope: user, profileId: preset.id, fields: { catalog: [model, model] }, baseline: loaded.baseline })).toMatchObject({ ok: false, code: 'validation' });
  });
});

describe('visibility and catalog host bridge', () => {
  function bridge(trusted = true) {
    const workspace: SettingsScope = { kind: 'workspace' };
    const layers: Record<string, Record<string, unknown>> = { user: {}, workspace: {} };
    let reads = 0;
    const writes: unknown[] = [], requests: { method: string; params: unknown }[] = [];
    let fail = false;
    const storage: SettingsStorage = {
      local: (key, scope) => layers[scope.kind]![key],
      effective: (key, scope) => layers[scope.kind]![key] ?? layers.user![key],
      availableScopes: () => [user, workspace], isTrusted: () => trusted,
      update: async (key, value, scope) => { writes.push({ key, value, scope }); layers[scope.kind]![key] = value; },
    };
    const secrets = { get: async () => { reads++; return 'private-key'; }, store: async () => {}, delete: async () => {} };
    const client = { request: async (method: string, params: unknown) => {
      requests.push({ method, params });
      if (fail) throw Error('private-key');
      return method === 'models.list' ? { models: [{ value: 'cli', displayName: 'CLI model' }], source: 'cached' } : { catalog: [{ id: 'remote', canonical: 'remote' }], source: 'stale', error: 'timeout' };
    } };
    return { service: new SettingsService(storage, secrets, {}, client as never), layers, writes, requests, workspace, reads: () => reads, fail: () => { fail = true; } };
  }
  it('writes visibility only to user settings and retains definitions and credentials', async () => {
    const b = bridge(); const loaded = await b.service.load(b.workspace);
    if (loaded.type !== 'settingsSnapshot') throw Error('snapshot');
    expect(await b.service.handle({ type: 'setProfileEnabled', requestId: 'hide', scope: b.workspace, profileId: 'openrouter', enabled: false, baseline: loaded.baseline })).toMatchObject({ ok: true, snapshot: { disabledProfileIds: ['openrouter'] } });
    expect(b.writes).toEqual([{ key: 'disabledProviderProfiles', value: ['openrouter'], scope: user }]);
  });
  it.each(['claude.primaryProfile', 'codex.fallbackProfiles'])('checks shadowed, trimmed raw references: %s', async key => {
    const b = bridge(); b.layers.user![key] = key.includes('fallback') ? [' openrouter '] : ' openrouter ';
    b.layers.workspace![key] = key.includes('fallback') ? [] : '';
    const loaded = await b.service.load(b.workspace); if (loaded.type !== 'settingsSnapshot') throw Error('snapshot');
    expect(await b.service.handle({ type: 'setProfileEnabled', requestId: 'hide', scope: b.workspace, profileId: 'openrouter', enabled: false, baseline: loaded.baseline })).toMatchObject({ code: 'validation', error: expect.stringContaining('user scope') });
    expect(b.writes).toEqual([]);
  });
  it('rejects stale machine visibility baseline even in workspace view', async () => {
    const b = bridge(); const loaded = await b.service.load(b.workspace); if (loaded.type !== 'settingsSnapshot') throw Error('snapshot');
    b.layers.user!.disabledProviderProfiles = ['openrouter'];
    expect(await b.service.handle({ type: 'setProfileEnabled', requestId: 'hide', scope: b.workspace, profileId: 'zai', enabled: false, baseline: loaded.baseline })).toMatchObject({ code: 'conflict' });
  });
  it('rejects newly disabled default/fallback references and permits incremental repair', async () => {
    const b = bridge(); b.layers.user!.disabledProviderProfiles = ['openrouter', 'zai']; b.layers.user!['claude.fallbackProfiles'] = ['openrouter', 'zai'];
    const loaded = await b.service.load(user); if (loaded.type !== 'settingsSnapshot') throw Error('snapshot');
    expect(await b.service.handle({ type: 'saveDefault', requestId: 'bad', scope: user, key: 'claude.primaryProfile', value: 'openrouter', baseline: loaded.baseline })).toMatchObject({ code: 'validation' });
    expect(await b.service.handle({ type: 'setProfileEnabled', requestId: 'bad', scope: user, profileId: 'zai', enabled: 'yes', baseline: loaded.baseline } as never)).toMatchObject({ code: 'validation' });
    expect(await b.service.handle({ type: 'saveDefault', requestId: 'repair', scope: user, key: 'claude.fallbackProfiles', value: ['zai'], baseline: loaded.baseline })).toMatchObject({ ok: true });
  });
  it('discovers the Copilot profile with no credential lookup and passes unavailable entries through', async () => {
    const b = bridge(); setWorkspaceTrustReader(() => true); b.layers.user!['copilotInference.enabled'] = true;
    const response = await b.service.loadModels({ type: 'loadModels', requestId: 'copilot', scope: user, profileId: 'github-copilot' });
    expect(b.reads()).toBe(0);
    const discover = b.requests.filter(r => r.method === 'models.discover');
    expect(discover).toHaveLength(1);
    expect(discover[0]!.params).toEqual({ profile: expect.objectContaining({ id: 'github-copilot', transport: 'copilot-proxy' }) });
    expect(response).toMatchObject({ type: 'settingsModels', requestId: 'copilot', catalog: [{ id: 'remote' }], source: 'stale' });
  });
  it('uses only saved profile and host key; returns model state without settings or secrets', async () => {
    const b = bridge();
    const response = await b.service.loadModels({ type: 'loadModels', requestId: 'models', scope: user, profileId: 'openrouter', refresh: true, profile: { baseUrl: 'https://attacker.test' } } as never);
    expect(b.requests[0]).toMatchObject({ method: 'models.discover', params: { credential: 'private-key', refresh: true, profile: { id: 'openrouter' } } });
    expect(JSON.stringify(b.requests)).not.toContain('attacker.test');
    expect(response).toEqual({ type: 'settingsModels', requestId: 'models', catalog: [{ id: 'remote', canonical: 'remote' }], source: 'stale', error: 'timeout' });
    expect(b.writes).toEqual([]); b.fail();
    const failed = await b.service.loadModels({ type: 'loadModels', requestId: 'offline', scope: user, profileId: 'openrouter' });
    expect(failed).toMatchObject({ source: 'fallback', error: 'unavailable' }); expect(failed.catalog.length).toBeGreaterThan(0); expect(JSON.stringify(failed)).not.toContain('private-key');
  });
  it('blocks untrusted workspace discovery before keys or RPC while allowing CLI lists', async () => {
    const b = bridge(false);
    expect(await b.service.loadModels({ type: 'loadModels', requestId: 'models', scope: b.workspace, profileId: 'openrouter' })).toMatchObject({ source: 'fallback', error: 'unavailable' });
    expect(b.reads()).toBe(0); expect(b.requests.filter(r => !SHORTLIST_METHODS.includes(r.method))).toEqual([]);
    expect(await b.service.loadModels({ type: 'loadModels', requestId: 'cli', scope: b.workspace, provider: 'codex' })).toMatchObject({ source: 'cached', catalog: [{ id: 'cli', canonical: 'cli', displayName: 'CLI model' }] }); expect(b.reads()).toBe(0);
  });
  it('skips noAuth keys and rejects malformed or unknown selectors before RPC', async () => {
    const b = bridge(); b.layers.user!.providerProfiles = { openrouter: { noAuth: true } };
    await b.service.loadModels({ type: 'loadModels', requestId: 'models', scope: user, profileId: 'openrouter' });
    expect(b.reads()).toBe(0); expect(b.requests[0]!.params).not.toHaveProperty('credential');
    for (const target of [{ provider: 'codex', profileId: 'openrouter' }, { profileId: 'unknown' }, { provider: 'unknown' }, { profileId: 'openrouter', refresh: 'yes' }]) {
      expect(await b.service.loadModels({ type: 'loadModels', requestId: 'bad', scope: user, ...target } as never)).toMatchObject({ source: 'fallback', error: 'unavailable' });
    } expect(b.requests.filter(r => !SHORTLIST_METHODS.includes(r.method))).toHaveLength(1);
  });
});

describe('catalog model metadata', () => {
  it('drops a malformed contextLength from a stored catalog entry and keeps the entry', async () => {
    const { values, service } = fake();
    values.providerProfiles = { custom: { displayName: 'Custom', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [{ id: 'a', canonical: 'a', contextLength: -1 }], primaryModel: 'a', subagentModel: 'a' } };
    const loaded = await service.load(user, 'load');
    if (loaded.type !== 'settingsSnapshot') throw new Error('Expected snapshot');
    expect(loaded.snapshot.profiles.find(p => p.id === 'custom')?.fields.catalog).toEqual([{ id: 'a', canonical: 'a' }]);
  });

  it('keeps valid contextLength and pricing on a stored catalog entry', async () => {
    const { values, service } = fake();
    const entry = { id: 'b', canonical: 'b', contextLength: 8192, pricing: { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } };
    values.providerProfiles = { custom: { displayName: 'Custom', baseUrl: 'https://example.test', harnesses: ['codex'], credentialEnvVar: 'CUSTOM_KEY', catalog: [entry], primaryModel: 'b', subagentModel: 'b' } };
    const loaded = await service.load(user, 'load');
    if (loaded.type !== 'settingsSnapshot') throw new Error('Expected snapshot');
    expect(loaded.snapshot.profiles.find(p => p.id === 'custom')?.fields.catalog).toEqual([entry]);
  });
});

describe('SettingsService model shortlist', () => {
  const SHORTLIST = { starred: ['a'], recents: ['b'] };
  function withClient(options: { capable?: boolean; shortlistFails?: boolean } = {}) {
    const calls: { method: string; params: unknown }[] = [];
    const storage: SettingsStorage = { effective: () => undefined, local: () => undefined, availableScopes: () => [user], update: async () => undefined };
    const secrets = { get: async () => undefined, store: async () => undefined, delete: async () => undefined };
    const modelClient = {
      request: async (method: string, params: unknown) => {
        calls.push({ method, params });
        if (method === 'daemon.status') return { capabilities: options.capable === false ? {} : { modelShortlist: { rpcVersion: 1 } } };
        if (method === 'models.list') return { models: [{ value: 'opus', displayName: 'Opus' }], source: 'live' };
        if (options.shortlistFails) throw new Error('shortlist down');
        return SHORTLIST;
      },
    };
    return { calls, service: new SettingsService(storage, secrets, {}, modelClient as never) };
  }

  it('includes the provider shortlist in the catalog reply', async () => {
    const { calls, service } = withClient();
    const reply = await service.loadModels({ type: 'loadModels', requestId: 'r', scope: user, provider: 'claude' });
    expect(reply).toMatchObject({ source: 'live', shortlist: SHORTLIST });
    expect(calls.find((c) => c.method === 'models.shortlist.get')!.params).toEqual({ key: { provider: 'claude' } });
  });

  it('omits the shortlist without the capability', async () => {
    const { service } = withClient({ capable: false });
    const reply = await service.loadModels({ type: 'loadModels', requestId: 'r', scope: user, provider: 'claude' });
    expect(reply.shortlist).toBeUndefined();
  });

  it('keeps the catalog when the shortlist fails', async () => {
    const { service } = withClient({ shortlistFails: true });
    const reply = await service.loadModels({ type: 'loadModels', requestId: 'r', scope: user, provider: 'claude' });
    expect(reply.catalog).toEqual([{ id: 'opus', canonical: 'opus', displayName: 'Opus' }]);
    expect(reply.shortlist).toBeUndefined();
  });

  it('stars a provider model and replies with the changed shortlist', async () => {
    const { calls, service } = withClient();
    const reply = await service.toggleModelStar({ type: 'toggleModelStar', requestId: 'r', scope: user, provider: 'codex', modelId: 'm', starred: true });
    expect(reply).toEqual({ type: 'settingsModelShortlist', provider: 'codex', shortlist: SHORTLIST });
    expect(calls.find((c) => c.method === 'models.shortlist.star')!.params).toEqual({ key: { provider: 'codex' }, modelId: 'm', starred: true });
  });

  it('rejects a toggle with both or neither target, or a bad profile id', async () => {
    const { calls, service } = withClient();
    for (const target of [{}, { provider: 'claude' as const, profileId: 'p' }, { profileId: '../x' }]) {
      expect(await service.toggleModelStar({ type: 'toggleModelStar', requestId: 'r', scope: user, modelId: 'm', starred: true, ...target })).toBeUndefined();
    }
    expect(calls).toHaveLength(0);
  });
});
