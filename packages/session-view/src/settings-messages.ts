// Settings-panel wire contract. Values submitted as secrets exist only on a
// single save request; host snapshots and results deliberately carry status,
// never a stored secret or reference-backed value.

import type { AgentProvider, ModelCatalogEntry, ModelDiscoveryConfig, ModelShortlist, PermissionMode } from '@sessionplane/protocol';

export type SettingsScope =
  | { kind: 'user' }
  | { kind: 'workspace' }
  | { kind: 'folder'; uri: string };

export interface SettingsCredentialStatus {
  source: 'secret' | 'environment' | 'missing' | 'none';
  description: string;
}

export interface SettingsEnvironmentRow {
  name: string;
  kind: 'plain' | 'secret';
  /** Plain values only. Secret rows never expose their stored value. */
  value?: string;
  secretStatus?: 'saved' | 'missing';
  source: 'local' | 'inherited';
  sourceScope?: SettingsScope;
  /** A local secret mapping wins over a same-named plain entry. */
  shadowedPlain?: boolean;
}

export interface SettingsProfile {
  id: string;
  preset: boolean;
  source: 'local' | 'inherited';
  sourceScope?: SettingsScope;
  fields: SettingsProfileFields;
  /** Set for the GitHub Copilot profile, which has no endpoint or credential of its own. */
  transport?: 'copilot-proxy';
  /** Values owned by the selected scope; omitted fields inherit unchanged. */
  localFields?: SettingsProfileFields;
  credential: SettingsCredentialStatus;
  environment: SettingsEnvironmentRow[];
}

export interface SettingsSnapshot {
  scope: SettingsScope;
  availableScopes: SettingsScope[];
  profiles: SettingsProfile[];
  environment: SettingsEnvironmentRow[];
  defaults?: SettingsDefaults;
  disabledProfileIds?: string[];
  primaryProfiles: Partial<Record<AgentProvider, string>>;
  /** `vscode.env.remoteName` (e.g. 'wsl', 'ssh-remote'), when the window is a remote window. */
  remoteName?: string;
}

export interface SettingsProfileFields {
  displayName?: string;
  baseUrl?: string;
  harnesses?: AgentProvider[];
  credentialEnvVar?: string;
  /** No credential is needed for this profile's endpoint. See `ProviderProfile.noAuth`. */
  noAuth?: boolean;
  primaryModel?: string;
  subagentModel?: string;
  /** Default model per Claude slot; only meaningful for `transport: 'copilot-proxy'` profiles. */
  slotModels?: { opus?: string; sonnet?: string; haiku?: string; smallFast?: string };
  catalog?: ModelCatalogEntry[];
  harnessBaseUrl?: Partial<Record<AgentProvider, string>>;
  anthropicCredentialVar?: 'ANTHROPIC_API_KEY' | 'ANTHROPIC_AUTH_TOKEN';
  modelDiscovery?: ModelDiscoveryConfig;
}

export type SettingsDefaultKey = `${AgentProvider}.${'defaultModel' | 'primaryProfile' | 'fallbackProfiles'}` | 'defaultPermissionMode';
export interface SettingsScopedValue<T> {
  value: T;
  localValue?: T;
  inheritedValue: T;
  sourceScope?: SettingsScope;
  supported: boolean;
  error?: string;
}
export interface SettingsAgentDefaults {
  defaultModel: SettingsScopedValue<string>;
  primaryProfile: SettingsScopedValue<string>;
  fallbackProfiles: SettingsScopedValue<string[]>;
}
export interface SettingsDefaults {
  claude: SettingsAgentDefaults;
  codex: SettingsAgentDefaults;
  permissionMode: SettingsScopedValue<PermissionMode> & {
    effectiveValue: PermissionMode;
    clamp?: { requested: PermissionMode; applied: PermissionMode };
  };
}

export type SettingsViewMessage =
  | { type: 'loadModels'; requestId: string; scope: SettingsScope; provider?: AgentProvider; profileId?: string; refresh?: boolean }
  | { type: 'toggleModelStar'; requestId: string; scope: SettingsScope; provider?: AgentProvider; profileId?: string; modelId: string; starred: boolean }
  | { type: 'setProfileEnabled'; requestId: string; scope: SettingsScope; profileId: string; enabled: boolean; baseline: string }
  | { type: 'saveDefault'; requestId: string; scope: SettingsScope; key: SettingsDefaultKey; value: string | string[]; baseline: string }
  | { type: 'resetDefault'; requestId: string; scope: SettingsScope; key: SettingsDefaultKey; baseline: string }
  | { type: 'ready'; requestId: string; scope: SettingsScope }
  | { type: 'loadSettings'; requestId: string; scope: SettingsScope }
  | { type: 'saveProfile'; requestId: string; scope: SettingsScope; profileId: string; fields: SettingsProfileFields; baseline: string; create?: boolean; resetFields?: (keyof SettingsProfileFields)[] }
  | { type: 'resetProfile'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'deleteProfile'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'setProviderKey'; requestId: string; scope: SettingsScope; profileId: string; value: string; baseline: string }
  | { type: 'removeProviderKey'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'saveEnvironment'; requestId: string; scope: SettingsScope; profileId?: string; name: string; kind: 'plain' | 'secret'; value: string; baseline: string }
  | { type: 'removeEnvironment'; requestId: string; scope: SettingsScope; profileId?: string; name: string; baseline: string }
  | { type: 'setPrimaryProfile'; requestId: string; scope: SettingsScope; provider: AgentProvider; profileId?: string; baseline: string };

export type SettingsHostMessage =
  | { type: 'settingsModels'; requestId: string; catalog: ModelCatalogEntry[]; source: 'live' | 'cached' | 'stale' | 'fallback'; error?: 'auth' | 'timeout' | 'unsupported' | 'unavailable'; shortlist?: ModelShortlist }
  | { type: 'settingsModelShortlist'; provider?: AgentProvider; profileId?: string; shortlist: ModelShortlist }
  | { type: 'settingsSnapshot'; requestId: string; snapshot: SettingsSnapshot; baseline: string }
  | { type: 'settingsResult'; requestId: string; ok: true; snapshot: SettingsSnapshot; baseline: string }
  | { type: 'settingsResult'; requestId: string; ok: false; error: string; code: 'validation' | 'conflict' | 'storage' | 'notFound'; snapshot?: SettingsSnapshot; baseline?: string };
