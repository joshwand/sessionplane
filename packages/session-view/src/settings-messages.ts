// Settings-panel wire contract. Values submitted as secrets exist only on a
// single save request; host snapshots and results deliberately carry status,
// never a stored secret or reference-backed value.

import type { AgentProvider, ModelCatalogEntry } from '@vsagent/protocol';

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
  fields: {
    displayName?: string;
    baseUrl?: string;
    harnesses?: AgentProvider[];
    credentialEnvVar?: string;
    noAuth?: boolean;
    primaryModel?: string;
    subagentModel?: string;
    catalog?: ModelCatalogEntry[];
  };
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
  catalog?: ModelCatalogEntry[];
}

export type SettingsViewMessage =
  | { type: 'ready'; requestId: string; scope: SettingsScope }
  | { type: 'loadSettings'; requestId: string; scope: SettingsScope }
  | { type: 'saveProfile'; requestId: string; scope: SettingsScope; profileId: string; fields: SettingsProfileFields; baseline: string; create?: boolean }
  | { type: 'resetProfile'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'deleteProfile'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'setProviderKey'; requestId: string; scope: SettingsScope; profileId: string; value: string; baseline: string }
  | { type: 'removeProviderKey'; requestId: string; scope: SettingsScope; profileId: string; baseline: string }
  | { type: 'saveEnvironment'; requestId: string; scope: SettingsScope; profileId?: string; name: string; kind: 'plain' | 'secret'; value: string; baseline: string }
  | { type: 'removeEnvironment'; requestId: string; scope: SettingsScope; profileId?: string; name: string; baseline: string }
  | { type: 'setPrimaryProfile'; requestId: string; scope: SettingsScope; provider: AgentProvider; profileId?: string; baseline: string };

export type SettingsHostMessage =
  | { type: 'settingsSnapshot'; requestId: string; snapshot: SettingsSnapshot; baseline: string }
  | { type: 'settingsResult'; requestId: string; ok: true; snapshot: SettingsSnapshot; baseline: string }
  | { type: 'settingsResult'; requestId: string; ok: false; error: string; code: 'validation' | 'conflict' | 'storage' | 'notFound'; snapshot?: SettingsSnapshot; baseline?: string };
