import {
  PROVIDER_PRESETS,
  PERMISSION_MODES,
  type PermissionMode,
  type RpcRequestMap,
  validateProfile,
  withCatalogOverrides,
  type AgentProvider,
  type ModelCatalogEntry,
  type ModelShortlist,
  type ModelShortlistKey,
  type ProviderProfile,
} from '@sessionplane/protocol';
import { createHash } from 'node:crypto';
import type {
  SettingsDefaultKey,
  SettingsScopedValue,
  SettingsEnvironmentRow,
  SettingsHostMessage,
  SettingsProfile,
  SettingsProfileFields,
  SettingsScope,
  SettingsSnapshot,
  SettingsViewMessage,
} from '@sessionplane/session-view';

import { resolvePermissionMode, PERMISSION_MODE_KEY } from './preferences.js';
import { ENVIRONMENT_SECRET_PREFIX, environmentSecretKey, parsePlainEnvironmentMap, setEnvironmentSecret } from './environment-settings.js';
import { DISABLED_PROFILE_IDS_KEY, parseDisabledProfileIds, FALLBACK_PROFILE_KEYS, PRIMARY_PROFILE_KEYS, PROFILE_DEFINITIONS_KEY, catalogMetadata, resolveProfileDefinitions } from './profile-preferences.js';
import { clearProfileSecret, profileCredentialStatus, resolveProfileCredential, setProfileSecret, type ProfileSecretStore } from './profile-secrets.js';

/** Narrow, VS Code-independent persistence boundary for the settings panel. */
export interface SettingsStorage {
  effective(key: string, scope: SettingsScope): unknown;
  local(key: string, scope: SettingsScope): unknown;
  inheritedScope?(scope: SettingsScope): SettingsScope | undefined;
  availableScopes(scope: SettingsScope): SettingsScope[];
  update(key: string, value: unknown, scope: SettingsScope): Promise<void>;
  /** `vscode.env.remoteName`, when the window is a remote window (WSL, SSH, dev container, Codespaces). */
  remoteName?(): string | undefined;
  isTrusted?(): boolean;
}

export interface SettingsModelClient {
  request<M extends 'models.list' | 'models.discover' | 'daemon.status' | 'models.shortlist.get' | 'models.shortlist.star'>(method: M, params: RpcRequestMap[M]['params']): Promise<RpcRequestMap[M]['result']>;
}

type RecordValue = Record<string, unknown>;
const DEFAULT_KEYS: readonly SettingsDefaultKey[] = ['claude.defaultModel', 'codex.defaultModel', 'claude.primaryProfile', 'codex.primaryProfile', 'claude.fallbackProfiles', 'codex.fallbackProfiles', 'defaultPermissionMode'];
const SLOT_MODEL_KEYS: readonly string[] = ['opus', 'sonnet', 'haiku', 'smallFast'];
const PROFILE_FIELDS = ['displayName', 'baseUrl', 'harnesses', 'credentialEnvVar', 'noAuth', 'primaryModel', 'subagentModel', 'catalog', 'harnessBaseUrl', 'anthropicCredentialVar', 'modelDiscovery', 'slotModels'] as const;
/** Longest model ID accepted from a webview star toggle. */
const MODEL_ID_MAX_LENGTH = 512;
const ENV = 'env';
const ENV_SECRETS = 'envSecrets';
const variableName = /^[A-Za-z_][A-Za-z0-9_]*$/;

function record(value: unknown): RecordValue | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : undefined;
}
function mergeFields(lower: RecordValue, higher: RecordValue): RecordValue {
  const result = { ...lower };
  for (const [key, value] of Object.entries(higher)) result[key] = record(result[key]) && record(value) ? mergeFields(record(result[key])!, record(value)!) : value;
  return result;
}
/** Drops contextLength, pricing and unavailable from each record when they are malformed, keeping the entry itself. */
function withValidCatalogMetadata(items: readonly unknown[]): unknown[] {
  return items.map(item => {
    const entry = record(item);
    if (!entry) return item;
    const rest: RecordValue = { ...entry };
    delete rest.contextLength;
    delete rest.pricing;
    delete rest.unavailable;
    return { ...rest, ...catalogMetadata(entry) };
  });
}
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const object = record(value);
  if (object) return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${stable(object[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function localMap(value: unknown): Record<string, string> { const parsed = parsePlainEnvironmentMap(value, 'environment'); return parsed.ok ? parsed.values : {}; }
function refs(value: unknown): Record<string, string> { return localMap(value); }
function safeProfileId(id: string): boolean { return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.startsWith(ENVIRONMENT_SECRET_PREFIX); }
class SettingsFailure extends Error {}
class PartialSettingsFailure extends Error {}

export class SettingsService {
  private readonly baselines = new Map<string, { scope: string; targets: Map<string, string> }>();
  private mutationQueue: Promise<void> = Promise.resolve();
  constructor(private readonly storage: SettingsStorage, private readonly secrets: ProfileSecretStore, private readonly ambient: Readonly<Record<string, string | undefined>> = process.env, private readonly modelClient?: SettingsModelClient) {}

  async load(scope: SettingsScope, requestId = 'load'): Promise<SettingsHostMessage> {
    if (!this.validScope(scope)) {
      return { type: 'settingsResult', requestId, ok: false, code: 'validation', error: 'That settings scope is not available.' };
    }
    const snapshot = await this.snapshot(scope);
    return { type: 'settingsSnapshot', requestId, snapshot, baseline: await this.baseline(scope) };
  }

  /** The daemon's shortlist for a loadModels request; a missing capability or any failure yields no shortlist. */
  private async loadShortlist(message: { scope: SettingsScope; provider?: AgentProvider; profileId?: string }): Promise<ModelShortlist | undefined> {
    const key = this.shortlistKey(message);
    if (key === undefined || !this.modelClient) return undefined;
    try {
      const status = await this.modelClient.request('daemon.status', {});
      if (status.capabilities?.modelShortlist === undefined) return undefined;
      return await this.modelClient.request('models.shortlist.get', { key });
    } catch { return undefined; }
  }

  /** The daemon's current shortlist as a webview message, used to correct an optimistic star after a failed toggle. */
  async currentShortlist(message: { scope: SettingsScope; provider?: AgentProvider; profileId?: string }): Promise<Extract<SettingsHostMessage, { type: 'settingsModelShortlist' }> | undefined> {
    const key = this.shortlistKey(message);
    const shortlist = await this.loadShortlist(message);
    if (key === undefined || shortlist === undefined) return undefined;
    return { type: 'settingsModelShortlist', ...('provider' in key ? { provider: key.provider } : { profileId: key.profileId }), shortlist };
  }

  /** Validates a scope plus provider-or-profile target and returns the daemon shortlist key; only the profile ID is ever sent. */
  private shortlistKey(message: { scope: SettingsScope; provider?: AgentProvider; profileId?: string }): ModelShortlistKey | undefined {
    if (!this.validScope(message.scope) || (message.provider === undefined) === (message.profileId === undefined)) return undefined;
    if (message.provider !== undefined) return message.provider === 'claude' || message.provider === 'codex' ? { provider: message.provider } : undefined;
    if (typeof message.profileId !== 'string' || !safeProfileId(message.profileId) || !this.validScope(message.scope, message.profileId)) return undefined;
    if (!resolveProfileDefinitions(this.config(message.scope)).profiles.some(profile => profile.id === message.profileId)) return undefined;
    return { profileId: message.profileId };
  }

  /** Stars or unstars a model; not a settings write, so it bypasses the mutation queue. Returns undefined when rejected or unsupported. */
  async toggleModelStar(message: Extract<SettingsViewMessage, { type: 'toggleModelStar' }>): Promise<Extract<SettingsHostMessage, { type: 'settingsModelShortlist' }> | undefined> {
    const key = this.shortlistKey(message);
    if (key === undefined || !this.modelClient || typeof message.modelId !== 'string' || message.modelId === '' || message.modelId.length > MODEL_ID_MAX_LENGTH || typeof message.starred !== 'boolean') return undefined;
    const status = await this.modelClient.request('daemon.status', {});
    if (status.capabilities?.modelShortlist === undefined) return undefined;
    const shortlist = await this.modelClient.request('models.shortlist.star', { key, modelId: message.modelId, starred: message.starred });
    return { type: 'settingsModelShortlist', ...('provider' in key ? { provider: key.provider } : { profileId: key.profileId }), shortlist };
  }

  async loadModels(message: Extract<SettingsViewMessage, { type: 'loadModels' }>): Promise<Extract<SettingsHostMessage, { type: 'settingsModels' }>> {
    const response = await this.loadCatalog(message);
    const shortlist = await this.loadShortlist(message);
    return shortlist === undefined ? response : { ...response, shortlist };
  }

  private async loadCatalog(message: Extract<SettingsViewMessage, { type: 'loadModels' }>): Promise<Extract<SettingsHostMessage, { type: 'settingsModels' }>> {
    const fallback = (catalog: readonly ModelCatalogEntry[] = []): Extract<SettingsHostMessage, { type: 'settingsModels' }> => ({ type: 'settingsModels', requestId: message.requestId, catalog: [...catalog], source: 'fallback', error: 'unavailable' });
    if (!this.validScope(message.scope) || (message.refresh !== undefined && typeof message.refresh !== 'boolean') || (message.provider === undefined) === (message.profileId === undefined)) return fallback();
    if (message.provider !== undefined) {
      if (message.provider !== 'claude' && message.provider !== 'codex') return fallback();
      try {
        if (!this.modelClient) return fallback();
        const result = await this.modelClient.request('models.list', { provider: message.provider, ...(message.refresh !== undefined ? { refresh: message.refresh } : {}) });
        return { type: 'settingsModels', requestId: message.requestId, catalog: result.models.map(model => ({ id: model.value, canonical: model.value, displayName: model.displayName })), source: result.source ?? 'fallback', ...(result.error ? { error: result.error } : {}) };
      } catch { return fallback(); }
    }
    if (typeof message.profileId !== 'string' || !safeProfileId(message.profileId) || !this.validScope(message.scope, message.profileId)) return fallback();
    const profile = resolveProfileDefinitions(this.config(message.scope)).profiles.find(profile => profile.id === message.profileId);
    if (!profile || validateProfile(profile).length) return fallback();
    // Workspace endpoints must never receive a shared credential before trust.
    if (message.scope.kind !== 'user' && this.storage.isTrusted?.() === false) return fallback(profile.catalog);
    try {
      if (!this.modelClient) return fallback(profile.catalog);
      const { secret } = await resolveProfileCredential(this.secrets, profile, this.ambient);
      const result = await this.modelClient.request('models.discover', { profile, ...(secret !== undefined ? { credential: secret } : {}), ...(message.refresh !== undefined ? { refresh: message.refresh } : {}) });
      return { type: 'settingsModels', requestId: message.requestId, catalog: [...result.catalog], source: result.source, ...(result.error ? { error: result.error } : {}) };
    } catch { return fallback(profile.catalog); }
  }

  async handle(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' | 'loadModels' | 'toggleModelStar' }>): Promise<SettingsHostMessage> {
    let release!: () => void;
    const next = new Promise<void>(resolve => { release = resolve; });
    const previous = this.mutationQueue;
    this.mutationQueue = next;
    await previous;
    try { return await this.handleSerialized(message); } finally { release(); }
  }

  private async handleSerialized(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' | 'loadModels' | 'toggleModelStar' }>): Promise<SettingsHostMessage> {
    try {
      const profileTarget = 'profileId' in message ? message.profileId : undefined;
      if (!this.validScope(message.scope, profileTarget)) throw new SettingsFailure('That settings scope is not available for this operation.');
      if ('profileId' in message && message.type !== 'saveProfile' && profileTarget !== undefined && (!safeProfileId(profileTarget) || !this.knownProfile(message.scope, profileTarget))) throw new SettingsFailure('Unknown profile id.');
      if (typeof message.baseline !== 'string' || !(await this.matches(message.scope, message.baseline, message))) return this.conflict(message.requestId, message.scope);
      switch (message.type) {
        case 'setProfileEnabled': await this.setProfileEnabled(message.scope, message.profileId, message.enabled); break;
        case 'saveDefault': await this.saveDefault(message.scope, message.key, message.value); break;
        case 'resetDefault': await this.resetDefault(message.scope, message.key); break;
        case 'saveProfile': await this.saveProfile(message); break;
        case 'resetProfile': await this.resetProfile(message.scope, message.profileId); break;
        case 'deleteProfile': await this.deleteProfile(message.scope, message.profileId); break;
        case 'setProviderKey': await this.setKey(message.scope, message.profileId, message.value); break;
        case 'removeProviderKey': await this.removeKey(message.scope, message.profileId); break;
        case 'saveEnvironment': await this.saveEnvironment(message); break;
        case 'removeEnvironment': await this.removeEnvironment(message); break;
        case 'setPrimaryProfile': await this.setPrimary(message.scope, message.provider, message.profileId); break;
      }
      const snapshot = await this.snapshot(message.scope);
      return { type: 'settingsResult', requestId: message.requestId, ok: true, snapshot, baseline: await this.baseline(message.scope) };
    } catch (error) {
      // SecretStorage implementations may include their input in an Error. Do
      // not relay storage errors across the bridge; validation errors below
      // are produced only from identifiers and field names.
      if (error instanceof PartialSettingsFailure) {
        const snapshot = await this.snapshot(message.scope);
        return { type: 'settingsResult', requestId: message.requestId, ok: false, code: 'storage', error: 'Settings were partially saved. Reload before retrying.', snapshot, baseline: await this.baseline(message.scope) };
      }
      const validation = error instanceof SettingsFailure;
      return { type: 'settingsResult', requestId: message.requestId, ok: false, code: validation ? 'validation' : 'storage', error: validation ? error.message : 'Settings could not be saved. Try again.' };
    }
  }

  private scopeKey(scope: SettingsScope): string { return stable(scope); }
  private validScope(scope: SettingsScope, profileId?: string): boolean {
    if (!this.storage.availableScopes(scope).some(candidate => this.scopeKey(candidate) === this.scopeKey(scope))) return false;
    return profileId === undefined || scope.kind === 'user' || scope.kind === 'workspace';
  }
  private async digestSecret(key: string): Promise<string> { const value = await this.secrets.get(key); return createHash('sha256').update(value ?? '').digest('hex'); }
  private async baseline(scope: SettingsScope): Promise<string> {
    const targets = new Map<string, string>();
    const localProfiles = record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {};
    const effectiveProfiles = record(this.storage.effective(PROFILE_DEFINITIONS_KEY, scope)) ?? {};
    const profileIds = new Set([...PROVIDER_PRESETS.map(profile => profile.id), ...Object.keys(localProfiles), ...Object.keys(effectiveProfiles)]);
    for (const id of profileIds) {
      targets.set(`profile:${id}`, stable({ local: localProfiles[id], effective: effectiveProfiles[id], credential: await this.digestSecret(id) }));
      const local = record(localProfiles[id]) ?? {}; const effective = record(effectiveProfiles[id]) ?? {};
      for (const name of new Set([...Object.keys(localMap(local.env)), ...Object.keys(refs(local.envSecrets)), ...Object.keys(localMap(effective.env)), ...Object.keys(refs(effective.envSecrets))])) {
        const rawReference = refs(effective.envSecrets)[name];
        const reference = rawReference?.trim();
        targets.set(`env:${id}:${name}`, stable({ localPlain: localMap(local.env)[name], localSecret: refs(local.envSecrets)[name], effectivePlain: localMap(effective.env)[name], effectiveSecret: reference, secret: reference === undefined ? undefined : await this.digestSecret(environmentSecretKey(reference)) }));
      }
    }
    const localPlain = localMap(this.storage.local(ENV, scope)); const localSecrets = refs(this.storage.local(ENV_SECRETS, scope));
    const effectivePlain = localMap(this.storage.effective(ENV, scope)); const effectiveSecrets = refs(this.storage.effective(ENV_SECRETS, scope));
    for (const name of new Set([...Object.keys(localPlain), ...Object.keys(localSecrets), ...Object.keys(effectivePlain), ...Object.keys(effectiveSecrets)])) {
      const rawReference = effectiveSecrets[name];
      const reference = rawReference?.trim();
      targets.set(`env:general:${name}`, stable({ localPlain: localPlain[name], localSecret: localSecrets[name], effectivePlain: effectivePlain[name], effectiveSecret: reference, secret: reference === undefined ? undefined : await this.digestSecret(environmentSecretKey(reference)) }));
    }
    for (const provider of ['claude', 'codex'] as const) targets.set(`primary:${provider}`, stable({ local: this.storage.local(PRIMARY_PROFILE_KEYS[provider], scope), effective: this.storage.effective(PRIMARY_PROFILE_KEYS[provider], scope) }));
    for (const key of DEFAULT_KEYS) targets.set(`default:${key}`, stable({ local: this.storage.local(key, scope), effective: this.storage.effective(key, scope), ...(key === PERMISSION_MODE_KEY ? { user: this.storage.effective(key, { kind: 'user' }) } : {}) }));
    targets.set('visibility', stable(this.storage.local(DISABLED_PROFILE_IDS_KEY, { kind: 'user' })));
    const token = crypto.randomUUID();
    this.baselines.set(token, { scope: this.scopeKey(scope), targets });
    if (this.baselines.size > 200) this.baselines.delete(this.baselines.keys().next().value!);
    return token;
  }
  private target(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' | 'loadModels' | 'toggleModelStar' }>): string {
    if (message.type === 'setProfileEnabled') return 'visibility';
    if (message.type === 'saveProfile' || message.type === 'resetProfile' || message.type === 'deleteProfile' || message.type === 'setProviderKey' || message.type === 'removeProviderKey') return `profile:${message.profileId}`;
    if (message.type === 'saveEnvironment' || message.type === 'removeEnvironment') return `env:${message.profileId ?? 'general'}:${message.name}`;
    if (message.type === 'saveDefault' || message.type === 'resetDefault') return `default:${message.key}`;
    return `primary:${message.provider}`;
  }
  private async matches(scope: SettingsScope, baseline: string, message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' | 'loadModels' | 'toggleModelStar' }>): Promise<boolean> {
    const recorded = this.baselines.get(baseline);
    if (recorded === undefined || recorded.scope !== this.scopeKey(scope)) return false;
    const currentToken = await this.baseline(scope);
    return recorded.targets.get(this.target(message)) === this.baselines.get(currentToken)?.targets.get(this.target(message));
  }
  private async conflict(requestId: string, scope: SettingsScope): Promise<SettingsHostMessage> {
    const snapshot = await this.snapshot(scope);
    return { type: 'settingsResult', requestId, ok: false, code: 'conflict', error: 'Settings changed outside this form. Reload before saving.', snapshot, baseline: await this.baseline(scope) };
  }

  private config(scope: SettingsScope): { get<T>(key: string): T | undefined; inspect<T>(): undefined } {
    return { get: <T>(key: string) => this.storage.effective(key, scope) as T | undefined, inspect: () => undefined };
  }
  private async snapshot(scope: SettingsScope): Promise<SettingsSnapshot> {
    const resolved = resolveProfileDefinitions(this.config(scope)).profiles;
    const localProfiles = record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {};
    const inherited = this.storage.inheritedScope?.(scope);
    const profiles = await Promise.all(resolved.map(async profile => {
      const own = record(localProfiles[profile.id]);
      return this.profileSnapshot(profile, own !== undefined ? 'local' : 'inherited', own === undefined ? inherited : undefined, scope);
    }));
    for (const [id, value] of Object.entries(localProfiles)) {
      if (!profiles.some(profile => profile.id === id)) profiles.push(await this.invalidProfileSnapshot(id, value, scope));
    }
    const claude = this.stringValue(this.storage.effective(PRIMARY_PROFILE_KEYS.claude, scope));
    const codex = this.stringValue(this.storage.effective(PRIMARY_PROFILE_KEYS.codex, scope));
    const remoteName = this.storage.remoteName?.();
    return { scope, disabledProfileIds: this.disabledIds(), defaults: this.defaultsSnapshot(scope), availableScopes: this.storage.availableScopes(scope), profiles, environment: await this.environmentRows(scope), primaryProfiles: { ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) }, ...(remoteName !== undefined ? { remoteName } : {}) };
  }
  private scopedValue<T>(key: SettingsDefaultKey, scope: SettingsScope, fallback: T): SettingsScopedValue<T> {
    const valid = (value: unknown): boolean => key === PERMISSION_MODE_KEY ? (PERMISSION_MODES as readonly unknown[]).includes(value) : key.endsWith('.fallbackProfiles') ? Array.isArray(value) && value.every(id => typeof id === 'string') : typeof value === 'string';
    const rawLocal = this.storage.local(key, scope);
    const rawEffective = this.storage.effective(key, scope);
    const local = valid(rawLocal) ? rawLocal as T : undefined;
    const inherited = this.storage.inheritedScope?.(scope);
    const rawInherited = inherited ? this.storage.effective(key, inherited) : undefined;
    const inheritedValue = valid(rawInherited) ? rawInherited as T : fallback;
    const error = [rawLocal, rawEffective, rawInherited].some(value => value !== undefined && !valid(value)) ? 'Invalid configured value. Save a valid value or reset this override.' : undefined;
    let sourceScope: SettingsScope | undefined = local !== undefined ? scope : inherited;
    while (sourceScope && this.storage.local(key, sourceScope) === undefined) sourceScope = this.storage.inheritedScope?.(sourceScope);
    return { value: valid(rawEffective) ? rawEffective as T : inheritedValue, ...(error ? { error } : {}), ...(local !== undefined ? { localValue: local } : {}), inheritedValue, ...(sourceScope ? { sourceScope } : {}), supported: scope.kind !== 'folder' || key.endsWith('.defaultModel') || key === PERMISSION_MODE_KEY };
  }
  private defaultsSnapshot(scope: SettingsScope): NonNullable<SettingsSnapshot['defaults']> {
    const agent = (provider: 'claude' | 'codex') => ({
      defaultModel: this.scopedValue(`${provider}.defaultModel`, scope, ''),
      primaryProfile: this.scopedValue(`${provider}.primaryProfile`, scope, ''),
      fallbackProfiles: this.scopedValue<string[]>(`${provider}.fallbackProfiles`, scope, []),
    });
    const permission = resolvePermissionMode({ get: () => undefined, inspect: <T>() => ({
      globalValue: this.storage.effective(PERMISSION_MODE_KEY, { kind: 'user' }) as T,
      ...(scope.kind !== 'user' ? { workspaceValue: this.storage.local(PERMISSION_MODE_KEY, { kind: 'workspace' }) as T } : {}),
      ...(scope.kind === 'folder' ? { workspaceFolderValue: this.storage.local(PERMISSION_MODE_KEY, scope) as T } : {}),
    }) });
    return { claude: agent('claude'), codex: agent('codex'), permissionMode: { ...this.scopedValue<PermissionMode>(PERMISSION_MODE_KEY, scope, 'default'), effectiveValue: permission.mode, ...(permission.clamp ? { clamp: permission.clamp } : {}) } };
  }
  private checkDefaultScope(scope: SettingsScope, key: SettingsDefaultKey): void {
    if (!DEFAULT_KEYS.includes(key) || (scope.kind === 'folder' && key !== PERMISSION_MODE_KEY && !key.endsWith('.defaultModel'))) throw new SettingsFailure('That default is not available in this settings scope.');
  }
  private async resetDefault(scope: SettingsScope, key: SettingsDefaultKey): Promise<void> {
    this.checkDefaultScope(scope, key);
    await this.storage.update(key, undefined, scope);
  }
  private async saveDefault(scope: SettingsScope, key: SettingsDefaultKey, value: unknown): Promise<void> {
    this.checkDefaultScope(scope, key);
    if (key === PERMISSION_MODE_KEY) {
      if (!(PERMISSION_MODES as readonly unknown[]).includes(value)) throw new SettingsFailure('Choose a valid permission mode.');
    } else if (key.endsWith('.fallbackProfiles')) {
      const provider = key.startsWith('claude.') ? 'claude' : 'codex';
      const previous = this.storage.effective(key, scope);
      const existing = Array.isArray(previous) ? previous.filter((id): id is string => typeof id === 'string').map(id => id.trim()) : [];
      if (!Array.isArray(value) || !value.every(id => typeof id === 'string' && (this.compatibleProfile(scope, provider, id) || (this.disabledIds().includes(id) && existing.includes(id)))) || new Set(value).size !== value.length) throw new SettingsFailure('Fallbacks must be distinct compatible profile IDs in the desired order.');
    } else {
      if (typeof value !== 'string' || value.includes('\0')) throw new SettingsFailure('Provide a valid text value.');
      value = value.trim();
      if (key.endsWith('.primaryProfile') && value !== '' && !this.compatibleProfile(scope, key.startsWith('claude.') ? 'claude' : 'codex', value as string)) throw new SettingsFailure('Choose a compatible profile or CLI authentication.');
    }
    if (stable(this.storage.local(key, scope)) !== stable(value)) await this.storage.update(key, value, scope);
  }
  private compatibleProfile(scope: SettingsScope, provider: 'claude' | 'codex', id: string): boolean {
    return !this.disabledIds().includes(id) && resolveProfileDefinitions(this.config(scope)).profiles.some(profile => profile.id === id && profile.harnesses.includes(provider));
  }
  private disabledIds(): string[] { return parseDisabledProfileIds(this.storage.local(DISABLED_PROFILE_IDS_KEY, { kind: 'user' })); }
  private async setProfileEnabled(scope: SettingsScope, id: string, enabled: boolean): Promise<void> {
    if (typeof id !== 'string' || !safeProfileId(id) || !this.knownProfile(scope, id)) throw new SettingsFailure('Unknown profile id.');
    if (typeof enabled !== 'boolean') throw new SettingsFailure('Choose whether this profile is enabled.');
    if (!enabled) {
      for (const candidate of this.storage.availableScopes(scope)) for (const provider of ['claude', 'codex'] as const) {
        for (const read of [this.storage.local.bind(this.storage), this.storage.effective.bind(this.storage)]) {
          const primary = read(PRIMARY_PROFILE_KEYS[provider], candidate);
          const fallback = read(FALLBACK_PROFILE_KEYS[provider], candidate);
          if (this.stringValue(primary) === id || (Array.isArray(fallback) && fallback.some(value => this.stringValue(value) === id))) {
            throw new SettingsFailure(`Remove '${id}' from ${provider} primary/fallback settings in ${candidate.kind} scope before disabling it.`);
          }
        }
      }
    }
    const ids = this.disabledIds().filter(value => value !== id);
    if (!enabled) ids.push(id);
    await this.storage.update(DISABLED_PROFILE_IDS_KEY, ids, { kind: 'user' });
  }
  private stringValue(value: unknown): string | undefined { return typeof value === 'string' && value.trim() ? value.trim() : undefined; }
  private async profileSnapshot(profile: ProviderProfile, source: 'local' | 'inherited', sourceScope: SettingsScope | undefined, scope: SettingsScope): Promise<SettingsProfile> {
    const raw = record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profile.id]);
    const local = record((record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profile.id]);
    const localFields = local === undefined ? undefined : this.visibleFields(local);
    const fields = this.visibleFields(raw ?? {});
    return { id: profile.id, preset: PROVIDER_PRESETS.some(preset => preset.id === profile.id), source, ...(sourceScope ? { sourceScope } : {}), ...(profile.transport === 'copilot-proxy' ? { transport: profile.transport } : {}), fields: { ...this.visibleFields(profile as unknown as RecordValue), displayName: fields.displayName ?? profile.displayName, baseUrl: fields.baseUrl ?? profile.baseUrl, harnesses: fields.harnesses ?? [...profile.harnesses], credentialEnvVar: fields.credentialEnvVar ?? profile.credentialEnvVar ?? '', noAuth: fields.noAuth ?? profile.noAuth ?? false, primaryModel: fields.primaryModel ?? profile.primaryModel, subagentModel: fields.subagentModel ?? profile.subagentModel, catalog: fields.catalog ?? [...profile.catalog] }, ...(localFields ? { localFields } : {}), credential: await profileCredentialStatus(this.secrets, profile, this.ambient), environment: await this.environmentRows(scope, profile.id) };
  }
  private visibleFields(fields: RecordValue): SettingsProfileFields {
    return { ...this.advancedFields(fields), ...(typeof fields.displayName === 'string' ? { displayName: fields.displayName } : {}), ...(typeof fields.baseUrl === 'string' ? { baseUrl: fields.baseUrl } : {}), ...(Array.isArray(fields.harnesses) ? { harnesses: fields.harnesses.filter(item => item === 'claude' || item === 'codex') as ('claude' | 'codex')[] } : {}), ...(typeof fields.credentialEnvVar === 'string' ? { credentialEnvVar: fields.credentialEnvVar } : {}), ...(typeof fields.noAuth === 'boolean' ? { noAuth: fields.noAuth } : {}), ...(typeof fields.primaryModel === 'string' ? { primaryModel: fields.primaryModel } : {}), ...(typeof fields.subagentModel === 'string' ? { subagentModel: fields.subagentModel } : {}), ...(Array.isArray(fields.catalog) ? { catalog: withValidCatalogMetadata(fields.catalog.filter(item => record(item) && typeof item.id === 'string' && typeof item.canonical === 'string')) as ModelCatalogEntry[] } : {}) };
  }
  private async invalidProfileSnapshot(id: string, value: unknown, scope: SettingsScope): Promise<SettingsProfile> {
    const fields = record(value) ?? {};
    const allowed = this.visibleFields(fields);
    return { id, preset: false, source: 'local', fields: allowed, credential: { source: 'missing', description: 'Profile definition is invalid; correct the fields before storing a key.' }, environment: await this.environmentRows(scope, id) };
  }
  private async environmentRows(scope: SettingsScope, profileId?: string): Promise<SettingsEnvironmentRow[]> {
    const localContainer = profileId ? record((record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profileId]) : undefined;
    const effectiveContainer = profileId ? record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profileId]) : undefined;
    const localPlain = localMap(profileId ? localContainer?.env : this.storage.local(ENV, scope));
    const localSecret = refs(profileId ? localContainer?.envSecrets : this.storage.local(ENV_SECRETS, scope));
    const effectivePlain = localMap(profileId ? effectiveContainer?.env : this.storage.effective(ENV, scope));
    const effectiveSecret = refs(profileId ? effectiveContainer?.envSecrets : this.storage.effective(ENV_SECRETS, scope));
    const names = new Set([...Object.keys(effectivePlain), ...Object.keys(effectiveSecret)]);
    const inherited = this.storage.inheritedScope?.(scope);
    return Promise.all([...names].sort().map(async name => {
      const secret = effectiveSecret[name]?.trim(); const local = Object.hasOwn(localPlain, name) || Object.hasOwn(localSecret, name);
      if (secret !== undefined) return { name, kind: 'secret', secretStatus: (await this.secrets.get(environmentSecretKey(secret))) ? 'saved' : 'missing', source: local ? 'local' : 'inherited', ...(!local && inherited ? { sourceScope: inherited } : {}), ...(Object.hasOwn(effectivePlain, name) ? { shadowedPlain: true } : {}) };
      return { name, kind: 'plain', value: effectivePlain[name]!, source: local ? 'local' : 'inherited', ...(!local && inherited ? { sourceScope: inherited } : {}) };
    }));
  }

  private async saveProfile(message: Extract<SettingsViewMessage, { type: 'saveProfile' }>): Promise<void> {
    if (!safeProfileId(message.profileId)) throw new SettingsFailure('Choose a stable profile id using letters, numbers, dots, dashes, or underscores.');
    const definitions = clone(record(this.storage.local(PROFILE_DEFINITIONS_KEY, message.scope)) ?? {});
    if (message.create && record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, message.scope)) ?? {})[message.profileId]) !== undefined) throw new SettingsFailure('That profile id already exists.');
    const existing = record(definitions[message.profileId]) ?? {};
    let inheritedRaw = record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, message.scope)) ?? {})[message.profileId]) ?? {};
    if (message.resetFields !== undefined) {
      if (!Array.isArray(message.resetFields) || message.resetFields.some(key => !PROFILE_FIELDS.includes(key))) throw new SettingsFailure('Unsupported profile reset field.');
      for (const key of message.resetFields) delete existing[key];
      const inheritedScope = this.storage.inheritedScope?.(message.scope);
      const inheritedDefinitions = inheritedScope ? record(this.storage.effective(PROFILE_DEFINITIONS_KEY, inheritedScope)) : undefined;
      inheritedRaw = mergeFields(record(inheritedDefinitions?.[message.profileId]) ?? {}, existing);
    }
    // A workspace override is stored sparsely. Comparing against its resolved
    // source avoids copying inherited fields (including unknown fields) into a new local definition.
    const submitted = this.validFields(message.fields);
    if (submitted.slotModels !== undefined && PROVIDER_PRESETS.find(item => item.id === message.profileId)?.transport !== 'copilot-proxy') throw new SettingsFailure('Slot models apply only to the GitHub Copilot profile.');
    for (const key of message.resetFields ?? []) delete submitted[key];
    const resolvedSource = resolveProfileDefinitions({ get: <T>() => ({ [message.profileId]: inheritedRaw }) as T, inspect: () => undefined }).profiles.find(profile => profile.id === message.profileId);
    const sourceFields: RecordValue = { noAuth: false, credentialEnvVar: '', ...(resolvedSource ? this.visibleFields(resolvedSource as unknown as RecordValue) : {}), ...inheritedRaw };
    const changed = message.create ? submitted : Object.fromEntries(Object.entries(submitted).filter(([key, value]) => stable(value) !== stable(sourceFields[key])));
    const candidate = mergeFields(inheritedRaw, { ...existing, ...changed });
    this.validateRawProfile(message.profileId, candidate);
    definitions[message.profileId] = { ...existing, ...changed };
    await this.storage.update(PROFILE_DEFINITIONS_KEY, definitions, message.scope);
  }
  private validFields(value: unknown): SettingsProfileFields {
    const fields = record(value);
    if (fields === undefined) throw new SettingsFailure('Profile fields are invalid.');
    const allowed = new Set<string>(PROFILE_FIELDS);
    if (Object.keys(fields).some(key => !allowed.has(key))) throw new SettingsFailure('Profile fields contain an unsupported value.');
    for (const key of ['displayName', 'baseUrl', 'credentialEnvVar', 'primaryModel', 'subagentModel']) if (fields[key] !== undefined && typeof fields[key] !== 'string') throw new SettingsFailure(`Profile ${key} must be a string.`);
    if (fields.noAuth !== undefined && typeof fields.noAuth !== 'boolean') throw new SettingsFailure('Profile noAuth must be a boolean.');
    if (fields.harnesses !== undefined && (!Array.isArray(fields.harnesses) || !fields.harnesses.every(item => item === 'claude' || item === 'codex'))) throw new SettingsFailure('Profile harnesses are invalid.');
    if (fields.catalog !== undefined && (!Array.isArray(fields.catalog) || !fields.catalog.every(item => record(item) && typeof item.id === 'string' && typeof item.canonical === 'string' && (item.displayName === undefined || typeof item.displayName === 'string')))) throw new SettingsFailure('Profile catalog is invalid.');
    if (Array.isArray(fields.catalog) && (new Set(fields.catalog.map(item => item.id)).size !== fields.catalog.length || new Set(fields.catalog.map(item => item.canonical)).size !== fields.catalog.length)) throw new SettingsFailure('Catalog IDs and canonical mappings must each be unique.');
    this.advancedFields(fields, true);
    if (Array.isArray(fields.catalog) && fields.catalog.some(item => !item.id.trim() || !item.canonical.trim())) throw new SettingsFailure('Catalog IDs and canonical mappings cannot be empty.');
    return this.visibleFields(fields);
  }
  private advancedFields(raw: RecordValue, validate = false): SettingsProfileFields {
    const result: SettingsProfileFields = {};
    if (raw.harnessBaseUrl !== undefined) {
      const urls = record(raw.harnessBaseUrl);
      if (!urls || Object.entries(urls).some(([key, value]) => !['claude', 'codex'].includes(key) || typeof value !== 'string')) {
        if (validate) throw new SettingsFailure('Per-agent endpoints must be strings keyed by claude or codex.');
      } else result.harnessBaseUrl = urls as NonNullable<SettingsProfileFields['harnessBaseUrl']>;
    }
    if (raw.anthropicCredentialVar !== undefined) {
      if (raw.anthropicCredentialVar === 'ANTHROPIC_API_KEY' || raw.anthropicCredentialVar === 'ANTHROPIC_AUTH_TOKEN') result.anthropicCredentialVar = raw.anthropicCredentialVar;
      else if (validate) throw new SettingsFailure('Choose a supported Anthropic credential variable.');
    }
    if (raw.modelDiscovery !== undefined) {
      const discovery = record(raw.modelDiscovery);
      if (discovery?.kind === 'openai-compatible' && (discovery.url === undefined || typeof discovery.url === 'string')) result.modelDiscovery = discovery as unknown as NonNullable<SettingsProfileFields['modelDiscovery']>;
      else if (validate) throw new SettingsFailure('Model discovery configuration is invalid.');
    }
    if (raw.slotModels !== undefined) {
      const slots = record(raw.slotModels);
      if (!slots || Object.entries(slots).some(([key, value]) => !SLOT_MODEL_KEYS.includes(key) || typeof value !== 'string')) {
        if (validate) throw new SettingsFailure('Slot models must be strings keyed by opus, sonnet, haiku, or smallFast.');
      } else result.slotModels = Object.fromEntries(Object.entries(slots).map(([key, value]) => [key, (value as string).trim()]).filter(([, value]) => value !== '')) as NonNullable<SettingsProfileFields['slotModels']>;
    }
    return result;
  }
  private validateRawProfile(id: string, raw: RecordValue): void {
    const preset = PROVIDER_PRESETS.find(item => item.id === id);
    const candidate: ProviderProfile | undefined = preset ? {
      ...withCatalogOverrides(preset, Array.isArray(raw.catalog) ? withValidCatalogMetadata(raw.catalog) as ProviderProfile['catalog'] : []),
      ...(typeof raw.displayName === 'string' ? { displayName: raw.displayName.trim() } : {}), ...(typeof raw.baseUrl === 'string' ? { baseUrl: raw.baseUrl.trim() } : {}), ...(Array.isArray(raw.harnesses) ? { harnesses: raw.harnesses as ProviderProfile['harnesses'] } : {}), ...(typeof raw.credentialEnvVar === 'string' ? { credentialEnvVar: raw.credentialEnvVar.trim() } : {}), ...(typeof raw.noAuth === 'boolean' ? { noAuth: raw.noAuth } : {}), ...(typeof raw.primaryModel === 'string' ? { primaryModel: raw.primaryModel.trim() } : {}), ...(typeof raw.subagentModel === 'string' ? { subagentModel: raw.subagentModel.trim() } : {})
    } : this.customCandidate(id, raw);
    if (candidate) Object.assign(candidate, this.advancedFields(raw, true));
    const problems = candidate ? validateProfile(candidate) : ['Profile fields are incomplete or have an invalid shape.'];
    if (problems.length) throw new SettingsFailure(problems.join(' '));
  }
  private customCandidate(id: string, raw: RecordValue): ProviderProfile | undefined {
    if (typeof raw.displayName !== 'string' || typeof raw.baseUrl !== 'string' || !Array.isArray(raw.harnesses) || (raw.credentialEnvVar !== undefined && typeof raw.credentialEnvVar !== 'string') || !Array.isArray(raw.catalog) || typeof raw.primaryModel !== 'string' || typeof raw.subagentModel !== 'string') return undefined;
    return { id, displayName: raw.displayName.trim(), baseUrl: raw.baseUrl.trim(), harnesses: raw.harnesses as ProviderProfile['harnesses'], ...(typeof raw.credentialEnvVar === 'string' && raw.credentialEnvVar.trim() !== '' ? { credentialEnvVar: raw.credentialEnvVar.trim() } : {}), ...(typeof raw.noAuth === 'boolean' ? { noAuth: raw.noAuth } : {}), catalog: withValidCatalogMetadata(raw.catalog) as ProviderProfile['catalog'], primaryModel: raw.primaryModel.trim(), subagentModel: raw.subagentModel.trim(), ...(record(raw.env) ? { env: raw.env as Record<string, string> } : {}) };
  }
  private async resetProfile(scope: SettingsScope, id: string): Promise<void> { const all = clone(record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {}); if (!PROVIDER_PRESETS.some(profile => profile.id === id)) throw new SettingsFailure('Only built-in profiles can be reset.'); delete all[id]; await this.storage.update(PROFILE_DEFINITIONS_KEY, all, scope); }
  private async deleteProfile(scope: SettingsScope, id: string): Promise<void> {
    if (!safeProfileId(id)) throw new SettingsFailure('Unknown profile id.');
    if (PROVIDER_PRESETS.some(profile => profile.id === id)) throw new SettingsFailure('Built-in profiles must be reset, not deleted.');
    const inherited = this.storage.inheritedScope?.(scope);
    const survives = inherited !== undefined && record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, inherited)) ?? {})[id]) !== undefined;
    if (!survives) for (const candidate of this.storage.availableScopes(scope)) for (const provider of ['claude', 'codex'] as const) {
      if (this.stringValue(this.storage.effective(PRIMARY_PROFILE_KEYS[provider], candidate)) === id || (Array.isArray(this.storage.effective(FALLBACK_PROFILE_KEYS[provider], candidate)) && (this.storage.effective(FALLBACK_PROFILE_KEYS[provider], candidate) as unknown[]).includes(id))) throw new SettingsFailure(`Remove '${id}' from ${provider} primary or fallback settings before deleting it.`);
    }
    const all = clone(record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {}); delete all[id]; await this.storage.update(PROFILE_DEFINITIONS_KEY, all, scope);
  }
  private async setKey(scope: SettingsScope, id: string, value: string): Promise<void> {
    const profile = resolveProfileDefinitions(this.config(scope)).profiles.find(profile => profile.id === id);
    if (!safeProfileId(id) || profile === undefined) throw new SettingsFailure('Unknown profile id.');
    if (profile.noAuth) throw new SettingsFailure('This profile requires no authentication. Disable that option before storing an API key.');
    if (typeof value !== 'string' || value.trim() === '') throw new SettingsFailure('API key cannot be empty.');
    await setProfileSecret(this.secrets, profile, value);
  }
  private async removeKey(scope: SettingsScope, id: string): Promise<void> { if (!safeProfileId(id) || !this.knownProfile(scope, id)) throw new SettingsFailure('Unknown profile id.'); await clearProfileSecret(this.secrets, { id }); }
  private knownProfile(scope: SettingsScope, id: string): boolean { return resolveProfileDefinitions(this.config(scope)).profiles.some(profile => profile.id === id); }
  private async setPrimary(scope: SettingsScope, provider: 'claude' | 'codex', profileId: string | undefined): Promise<void> { if (scope.kind === 'folder') throw new SettingsFailure('Primary profiles are not available in folder scope.'); if (provider !== 'claude' && provider !== 'codex') throw new SettingsFailure('Unknown provider.'); if (profileId !== undefined && !this.compatibleProfile(scope, provider, profileId)) throw new SettingsFailure(`Profile '${profileId}' is unavailable for ${provider}.`); await this.storage.update(PRIMARY_PROFILE_KEYS[provider], profileId ?? '', scope); }
  private async saveEnvironment(message: Extract<SettingsViewMessage, { type: 'saveEnvironment' }>): Promise<void> {
    if ((message.kind !== 'plain' && message.kind !== 'secret') || typeof message.value !== 'string' || !variableName.test(message.name) || message.value.includes('\0') || (message.kind === 'secret' && message.value === '')) throw new SettingsFailure('Provide a valid variable name and value. Secret values cannot be empty or contain NUL characters.');
    const env = this.localEnvironment(message.scope, message.profileId);
    const { plain, secrets } = env;
    let createdReference: string | undefined;
    if (message.kind === 'secret') { const reference = `managed-${crypto.randomUUID()}`; await setEnvironmentSecret(this.secrets, reference, message.value); createdReference = reference; delete plain[message.name]; secrets[message.name] = reference; } else { plain[message.name] = message.value; delete secrets[message.name]; }
    try {
      await this.writeEnvironment(message.scope, message.profileId, plain, secrets, env);
    } catch (error) {
      // A reference was never published if the mapping write failed. Best
      // effort cleanup avoids accumulating a key which no configuration owns.
      if (createdReference !== undefined) await Promise.resolve(this.secrets.delete(environmentSecretKey(createdReference))).catch(() => undefined);
      throw error;
    }
  }
  private async removeEnvironment(message: Extract<SettingsViewMessage, { type: 'removeEnvironment' }>): Promise<void> { const env = this.localEnvironment(message.scope, message.profileId); const { plain, secrets } = env; delete plain[message.name]; delete secrets[message.name]; await this.writeEnvironment(message.scope, message.profileId, plain, secrets, env); }
  private checkedEnvironment(value: unknown, label: string, secret = false): Record<string, string> {
    const parsed = parsePlainEnvironmentMap(value, label);
    if (!parsed.ok || (secret && Object.values(parsed.values).some(reference => reference.trim() === ''))) throw new SettingsFailure(`${label} is invalid. Correct it in Settings JSON before editing this row.`);
    return parsed.values;
  }
  private localEnvironment(scope: SettingsScope, profileId?: string): { plain: Record<string, string>; secrets: Record<string, string>; rawPlain: unknown; rawSecrets: unknown } {
    const profile = profileId ? record((record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profileId]) : undefined;
    const rawPlain = profileId ? profile?.env : this.storage.local(ENV, scope); const rawSecrets = profileId ? profile?.envSecrets : this.storage.local(ENV_SECRETS, scope);
    return { plain: clone(this.checkedEnvironment(rawPlain, 'Environment values')), secrets: clone(this.checkedEnvironment(rawSecrets, 'Environment secret references', true)), rawPlain, rawSecrets };
  }
  private async writeEnvironment(scope: SettingsScope, profileId: string | undefined, plain: Record<string, string>, secrets: Record<string, string>, previous?: { rawPlain: unknown; rawSecrets: unknown }): Promise<void> {
    if (!profileId) {
      try { await this.storage.update(ENV, plain, scope); await this.storage.update(ENV_SECRETS, secrets, scope); }
      catch (error) {
        if (previous !== undefined) {
          try { await this.storage.update(ENV, previous.rawPlain, scope); }
          catch { throw new PartialSettingsFailure(); }
        }
        throw error;
      }
      return;
    }
    const all = clone(record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {}); const profile = record(all[profileId]) ?? {}; all[profileId] = { ...profile, env: plain, envSecrets: secrets }; await this.storage.update(PROFILE_DEFINITIONS_KEY, all, scope);
  }
}
