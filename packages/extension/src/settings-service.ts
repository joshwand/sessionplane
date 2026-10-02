import {
  PROVIDER_PRESETS,
  validateProfile,
  withCatalogOverrides,
  type ModelCatalogEntry,
  type ProviderProfile,
} from '@vsagent/protocol';
import { createHash } from 'node:crypto';
import type {
  SettingsEnvironmentRow,
  SettingsHostMessage,
  SettingsProfile,
  SettingsProfileFields,
  SettingsScope,
  SettingsSnapshot,
  SettingsViewMessage,
} from '@vsagent/session-view';

import { ENVIRONMENT_SECRET_PREFIX, environmentSecretKey, parsePlainEnvironmentMap, setEnvironmentSecret } from './environment-settings.js';
import { FALLBACK_PROFILE_KEYS, PRIMARY_PROFILE_KEYS, PROFILE_DEFINITIONS_KEY, resolveProfileDefinitions } from './profile-preferences.js';
import { clearProfileSecret, profileCredentialStatus, setProfileSecret, type ProfileSecretStore } from './profile-secrets.js';

/** Narrow, VS Code-independent persistence boundary for the settings panel. */
export interface SettingsStorage {
  effective(key: string, scope: SettingsScope): unknown;
  local(key: string, scope: SettingsScope): unknown;
  inheritedScope?(scope: SettingsScope): SettingsScope | undefined;
  availableScopes(scope: SettingsScope): SettingsScope[];
  update(key: string, value: unknown, scope: SettingsScope): Promise<void>;
  /** `vscode.env.remoteName`, when the window is a remote window (WSL, SSH, dev container, Codespaces). */
  remoteName?(): string | undefined;
}

type RecordValue = Record<string, unknown>;
const ENV = 'env';
const ENV_SECRETS = 'envSecrets';
const variableName = /^[A-Za-z_][A-Za-z0-9_]*$/;

function record(value: unknown): RecordValue | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : undefined;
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
  constructor(private readonly storage: SettingsStorage, private readonly secrets: ProfileSecretStore, private readonly ambient: Readonly<Record<string, string | undefined>> = process.env) {}

  async load(scope: SettingsScope, requestId = 'load'): Promise<SettingsHostMessage> {
    if (!this.validScope(scope)) {
      return { type: 'settingsResult', requestId, ok: false, code: 'validation', error: 'That settings scope is not available.' };
    }
    const snapshot = await this.snapshot(scope);
    return { type: 'settingsSnapshot', requestId, snapshot, baseline: await this.baseline(scope) };
  }

  async handle(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' }>): Promise<SettingsHostMessage> {
    let release!: () => void;
    const next = new Promise<void>(resolve => { release = resolve; });
    const previous = this.mutationQueue;
    this.mutationQueue = next;
    await previous;
    try { return await this.handleSerialized(message); } finally { release(); }
  }

  private async handleSerialized(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' }>): Promise<SettingsHostMessage> {
    try {
      const profileTarget = 'profileId' in message ? message.profileId : undefined;
      if (!this.validScope(message.scope, profileTarget)) throw new SettingsFailure('That settings scope is not available for this operation.');
      if ('profileId' in message && message.type !== 'saveProfile' && profileTarget !== undefined && (!safeProfileId(profileTarget) || !this.knownProfile(message.scope, profileTarget))) throw new SettingsFailure('Unknown profile id.');
      if ('baseline' in message && !(await this.matches(message.scope, message.baseline, message))) return this.conflict(message.requestId, message.scope);
      switch (message.type) {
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
    const token = crypto.randomUUID();
    this.baselines.set(token, { scope: this.scopeKey(scope), targets });
    if (this.baselines.size > 200) this.baselines.delete(this.baselines.keys().next().value!);
    return token;
  }
  private target(message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' }>): string {
    if (message.type === 'saveProfile' || message.type === 'resetProfile' || message.type === 'deleteProfile' || message.type === 'setProviderKey' || message.type === 'removeProviderKey') return `profile:${message.profileId}`;
    if (message.type === 'saveEnvironment' || message.type === 'removeEnvironment') return `env:${message.profileId ?? 'general'}:${message.name}`;
    return `primary:${message.provider}`;
  }
  private async matches(scope: SettingsScope, baseline: string, message: Exclude<SettingsViewMessage, { type: 'ready' | 'loadSettings' }>): Promise<boolean> {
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
    return { scope, availableScopes: this.storage.availableScopes(scope), profiles, environment: await this.environmentRows(scope), primaryProfiles: { ...(claude ? { claude } : {}), ...(codex ? { codex } : {}) }, ...(remoteName !== undefined ? { remoteName } : {}) };
  }
  private stringValue(value: unknown): string | undefined { return typeof value === 'string' && value.trim() ? value.trim() : undefined; }
  private async profileSnapshot(profile: ProviderProfile, source: 'local' | 'inherited', sourceScope: SettingsScope | undefined, scope: SettingsScope): Promise<SettingsProfile> {
    const raw = record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profile.id]);
    const local = record((record(this.storage.local(PROFILE_DEFINITIONS_KEY, scope)) ?? {})[profile.id]);
    const localFields = local === undefined ? undefined : this.visibleFields(local);
    const fields = this.visibleFields(raw ?? {});
    return { id: profile.id, preset: PROVIDER_PRESETS.some(preset => preset.id === profile.id), source, ...(sourceScope ? { sourceScope } : {}), fields: { displayName: fields.displayName ?? profile.displayName, baseUrl: fields.baseUrl ?? profile.baseUrl, harnesses: fields.harnesses ?? [...profile.harnesses], credentialEnvVar: fields.credentialEnvVar ?? profile.credentialEnvVar ?? '', noAuth: fields.noAuth ?? profile.noAuth ?? false, primaryModel: fields.primaryModel ?? profile.primaryModel, subagentModel: fields.subagentModel ?? profile.subagentModel, catalog: fields.catalog ?? [...profile.catalog] }, ...(localFields ? { localFields } : {}), credential: await profileCredentialStatus(this.secrets, profile, this.ambient), environment: await this.environmentRows(scope, profile.id) };
  }
  private visibleFields(fields: RecordValue): SettingsProfileFields {
    return { ...(typeof fields.displayName === 'string' ? { displayName: fields.displayName } : {}), ...(typeof fields.baseUrl === 'string' ? { baseUrl: fields.baseUrl } : {}), ...(Array.isArray(fields.harnesses) ? { harnesses: fields.harnesses.filter(item => item === 'claude' || item === 'codex') as ('claude' | 'codex')[] } : {}), ...(typeof fields.credentialEnvVar === 'string' ? { credentialEnvVar: fields.credentialEnvVar } : {}), ...(typeof fields.noAuth === 'boolean' ? { noAuth: fields.noAuth } : {}), ...(typeof fields.primaryModel === 'string' ? { primaryModel: fields.primaryModel } : {}), ...(typeof fields.subagentModel === 'string' ? { subagentModel: fields.subagentModel } : {}), ...(Array.isArray(fields.catalog) ? { catalog: fields.catalog.filter(item => record(item) && typeof item.id === 'string' && typeof item.canonical === 'string') as ModelCatalogEntry[] } : {}) };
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
    const inheritedRaw = record((record(this.storage.effective(PROFILE_DEFINITIONS_KEY, message.scope)) ?? {})[message.profileId]) ?? {};
    // A workspace override is stored sparsely. Comparing against its resolved
    // source avoids copying inherited fields (including advanced fields this
    // form deliberately does not own) into a new local definition.
    const submitted = this.validFields(message.fields);
    const changed = message.create ? submitted : Object.fromEntries(Object.entries(submitted).filter(([key, value]) => stable(value) !== stable(inheritedRaw[key])));
    const candidate = { ...inheritedRaw, ...existing, ...changed };
    this.validateRawProfile(message.profileId, candidate);
    definitions[message.profileId] = { ...existing, ...changed };
    await this.storage.update(PROFILE_DEFINITIONS_KEY, definitions, message.scope);
  }
  private validFields(value: unknown): SettingsProfileFields {
    const fields = record(value);
    if (fields === undefined) throw new SettingsFailure('Profile fields are invalid.');
    const allowed = new Set(['displayName', 'baseUrl', 'harnesses', 'credentialEnvVar', 'noAuth', 'primaryModel', 'subagentModel', 'catalog']);
    if (Object.keys(fields).some(key => !allowed.has(key))) throw new SettingsFailure('Profile fields contain an unsupported value.');
    for (const key of ['displayName', 'baseUrl', 'credentialEnvVar', 'primaryModel', 'subagentModel']) if (fields[key] !== undefined && typeof fields[key] !== 'string') throw new SettingsFailure(`Profile ${key} must be a string.`);
    if (fields.noAuth !== undefined && typeof fields.noAuth !== 'boolean') throw new SettingsFailure('Profile noAuth must be a boolean.');
    if (fields.harnesses !== undefined && (!Array.isArray(fields.harnesses) || !fields.harnesses.every(item => item === 'claude' || item === 'codex'))) throw new SettingsFailure('Profile harnesses are invalid.');
    if (fields.catalog !== undefined && (!Array.isArray(fields.catalog) || !fields.catalog.every(item => record(item) && typeof item.id === 'string' && typeof item.canonical === 'string' && (item.displayName === undefined || typeof item.displayName === 'string')))) throw new SettingsFailure('Profile catalog is invalid.');
    return this.visibleFields(fields);
  }
  private validateRawProfile(id: string, raw: RecordValue): void {
    const preset = PROVIDER_PRESETS.find(item => item.id === id);
    const candidate: ProviderProfile | undefined = preset ? {
      ...withCatalogOverrides(preset, Array.isArray(raw.catalog) ? raw.catalog as ProviderProfile['catalog'] : []),
      ...(typeof raw.displayName === 'string' ? { displayName: raw.displayName.trim() } : {}), ...(typeof raw.baseUrl === 'string' ? { baseUrl: raw.baseUrl.trim() } : {}), ...(Array.isArray(raw.harnesses) ? { harnesses: raw.harnesses as ProviderProfile['harnesses'] } : {}), ...(typeof raw.credentialEnvVar === 'string' ? { credentialEnvVar: raw.credentialEnvVar.trim() } : {}), ...(typeof raw.noAuth === 'boolean' ? { noAuth: raw.noAuth } : {}), ...(typeof raw.primaryModel === 'string' ? { primaryModel: raw.primaryModel.trim() } : {}), ...(typeof raw.subagentModel === 'string' ? { subagentModel: raw.subagentModel.trim() } : {})
    } : this.customCandidate(id, raw);
    const problems = candidate ? validateProfile(candidate) : ['Profile fields are incomplete or have an invalid shape.'];
    if (problems.length) throw new SettingsFailure(problems.join(' '));
  }
  private customCandidate(id: string, raw: RecordValue): ProviderProfile | undefined {
    if (typeof raw.displayName !== 'string' || typeof raw.baseUrl !== 'string' || !Array.isArray(raw.harnesses) || (raw.credentialEnvVar !== undefined && typeof raw.credentialEnvVar !== 'string') || !Array.isArray(raw.catalog) || typeof raw.primaryModel !== 'string' || typeof raw.subagentModel !== 'string') return undefined;
    return { id, displayName: raw.displayName.trim(), baseUrl: raw.baseUrl.trim(), harnesses: raw.harnesses as ProviderProfile['harnesses'], ...(typeof raw.credentialEnvVar === 'string' && raw.credentialEnvVar.trim() !== '' ? { credentialEnvVar: raw.credentialEnvVar.trim() } : {}), ...(typeof raw.noAuth === 'boolean' ? { noAuth: raw.noAuth } : {}), catalog: raw.catalog as ProviderProfile['catalog'], primaryModel: raw.primaryModel.trim(), subagentModel: raw.subagentModel.trim(), ...(record(raw.env) ? { env: raw.env as Record<string, string> } : {}) };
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
  private async setKey(scope: SettingsScope, id: string, value: string): Promise<void> { if (!safeProfileId(id) || !this.knownProfile(scope, id)) throw new SettingsFailure('Unknown profile id.'); if (value.trim() === '') throw new SettingsFailure('API key cannot be empty.'); await setProfileSecret(this.secrets, { id }, value); }
  private async removeKey(scope: SettingsScope, id: string): Promise<void> { if (!safeProfileId(id) || !this.knownProfile(scope, id)) throw new SettingsFailure('Unknown profile id.'); await clearProfileSecret(this.secrets, { id }); }
  private knownProfile(scope: SettingsScope, id: string): boolean { return resolveProfileDefinitions(this.config(scope)).profiles.some(profile => profile.id === id); }
  private async setPrimary(scope: SettingsScope, provider: 'claude' | 'codex', profileId: string | undefined): Promise<void> { if (provider !== 'claude' && provider !== 'codex') throw new SettingsFailure('Unknown provider.'); if (profileId !== undefined && !resolveProfileDefinitions(this.config(scope)).profiles.some(profile => profile.id === profileId && profile.harnesses.includes(provider))) throw new SettingsFailure(`Profile '${profileId}' is unavailable for ${provider}.`); await this.storage.update(PRIMARY_PROFILE_KEYS[provider], profileId ?? '', scope); }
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
