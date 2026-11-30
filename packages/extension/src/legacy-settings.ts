// One-time import of the settings written by the extension's former name
// (`vsagent.*`) into the current `sessionplane.*` keys.
//
// The old keys are no longer declared by any installed extension, but
// `WorkspaceConfiguration.inspect` still reports the values stored for them in
// user, workspace and workspace-folder settings. A value is copied at a scope
// only when the old key has one there and the new key has none, so a value the
// user already set under the new name is never overwritten, and the old
// entries are left in place.
//
// Completion is recorded per scope so each pass runs once:
//   - user (Global) settings: a flag in globalState;
//   - workspace settings: a flag in workspaceState (one per workspace);
//   - workspace-folder settings (multi-root workspaces only): the URIs of the
//     folders already imported, as a list in workspaceState, so a folder added
//     to the workspace later is still imported once.
// A flag is written only after its pass has finished without a real failure
// (such as a read-only settings file); copied keys stay copied and a retry is
// safe because a key that now has a new value is skipped. Keys whose declared
// scope cannot hold a value at a given level are skipped without being a failure.
// Extension-scoped globalState and secrets are deliberately not migrated.

export type LegacyScope = 'user' | 'workspace' | 'folder';

export const LEGACY_SECTION = 'vsagent';
export const CURRENT_SECTION = 'sessionplane';

/** Setting suffixes (the part after the section name) that are carried over. */
export const LEGACY_SETTING_SUFFIXES: readonly string[] = [
  'claude.defaultModel',
  'claude.fallbackProfiles',
  'claude.primaryProfile',
  'codex.defaultModel',
  'codex.fallbackProfiles',
  'codex.primaryProfile',
  'defaultPermissionMode',
  'disabledProviderProfiles',
  'env',
  'envSecrets',
  'providerProfiles',
  'remoteImageHosts',
];

/**
 * Where each new key may be written, matching the `scope` declared for it in
 * package.json: machine keys are user-only, window keys are user or workspace,
 * and resource keys are valid at every level.
 */
const MACHINE_SCOPES: readonly LegacyScope[] = ['user'];
const WINDOW_SCOPES: readonly LegacyScope[] = ['user', 'workspace'];
const RESOURCE_SCOPES: readonly LegacyScope[] = ['user', 'workspace', 'folder'];

export const LEGACY_SETTING_SCOPES: Readonly<Record<string, readonly LegacyScope[]>> = {
  'claude.defaultModel': RESOURCE_SCOPES,
  'claude.fallbackProfiles': WINDOW_SCOPES,
  'claude.primaryProfile': WINDOW_SCOPES,
  'codex.defaultModel': RESOURCE_SCOPES,
  'codex.fallbackProfiles': WINDOW_SCOPES,
  'codex.primaryProfile': WINDOW_SCOPES,
  defaultPermissionMode: RESOURCE_SCOPES,
  disabledProviderProfiles: MACHINE_SCOPES,
  env: RESOURCE_SCOPES,
  envSecrets: RESOURCE_SCOPES,
  providerProfiles: WINDOW_SCOPES,
  remoteImageHosts: MACHINE_SCOPES,
};

export const GLOBAL_IMPORT_FLAG = 'sessionplane.legacySettingsImported.user';
export const WORKSPACE_IMPORT_FLAG = 'sessionplane.legacySettingsImported.workspace';
export const FOLDER_IMPORT_LIST = 'sessionplane.legacySettingsImported.folders';

export const IMPORT_NOTICE =
  'SessionPlane imported your settings from vsagent. Saved secrets and pinned or archived sessions must be re-entered.';

/** Values stored for one setting at each scope; undefined means not set there. */
export interface ScopedValues {
  readonly global?: unknown;
  readonly workspace?: unknown;
  readonly folder?: unknown;
}

/** Configuration surface; `folderUri` selects a workspace folder for folder-scope calls. */
export interface LegacyConfiguration {
  inspect(section: string, suffix: string, folderUri?: string): ScopedValues;
  update(section: string, suffix: string, value: unknown, scope: LegacyScope, folderUri?: string): PromiseLike<void>;
}

export interface LegacyMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface LegacySettingsEnvironment {
  readonly configuration: LegacyConfiguration;
  readonly globalState: LegacyMemento;
  readonly workspaceState: LegacyMemento;
  /** URIs of the open workspace folders; empty when no folder is open. */
  readonly workspaceFolders: readonly string[];
  log(line: string): void;
  notify(message: string): void;
}

export interface LegacyImportResult {
  readonly copied: readonly string[];
  readonly skipped: readonly string[];
  readonly failed: readonly string[];
}

interface ScopePass {
  readonly label: string;
  readonly scope: LegacyScope;
  readonly folderUri?: string;
  readonly pick: (values: ScopedValues) => unknown;
  readonly markDone: () => PromiseLike<void>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildPasses(env: LegacySettingsEnvironment): ScopePass[] {
  const passes: ScopePass[] = [];
  if (env.globalState.get<boolean>(GLOBAL_IMPORT_FLAG) !== true) {
    passes.push({
      label: 'user',
      scope: 'user',
      pick: (values) => values.global,
      markDone: () => env.globalState.update(GLOBAL_IMPORT_FLAG, true),
    });
  }
  if (env.workspaceFolders.length > 0 && env.workspaceState.get<boolean>(WORKSPACE_IMPORT_FLAG) !== true) {
    passes.push({
      label: 'workspace',
      scope: 'workspace',
      pick: (values) => values.workspace,
      markDone: () => env.workspaceState.update(WORKSPACE_IMPORT_FLAG, true),
    });
  }
  if (env.workspaceFolders.length > 1) {
    const done = new Set(env.workspaceState.get<string[]>(FOLDER_IMPORT_LIST) ?? []);
    for (const folderUri of env.workspaceFolders) {
      if (done.has(folderUri)) continue;
      passes.push({
        label: `folder ${folderUri}`,
        scope: 'folder',
        folderUri,
        pick: (values) => values.folder,
        markDone: () => {
          const current = new Set(env.workspaceState.get<string[]>(FOLDER_IMPORT_LIST) ?? []);
          current.add(folderUri);
          return env.workspaceState.update(FOLDER_IMPORT_LIST, [...current]);
        },
      });
    }
  }
  return passes;
}

/**
 * Copies legacy settings at every scope whose pass has not run yet. Never
 * throws: a failure is logged and reported in the summary.
 */
export async function importLegacySettings(env: LegacySettingsEnvironment): Promise<LegacyImportResult> {
  const copied: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  try {
    for (const pass of buildPasses(env)) {
      const failuresBefore = failed.length;
      for (const suffix of LEGACY_SETTING_SUFFIXES) {
        const name = `${suffix} [${pass.label}]`;
        try {
          const legacy = pass.pick(env.configuration.inspect(LEGACY_SECTION, suffix, pass.folderUri));
          if (legacy === undefined) continue;
          if (!LEGACY_SETTING_SCOPES[suffix]?.includes(pass.scope)) {
            skipped.push(`${name} (scope does not allow ${pass.scope} values)`);
            continue;
          }
          if (pass.pick(env.configuration.inspect(CURRENT_SECTION, suffix, pass.folderUri)) !== undefined) continue;
          await env.configuration.update(CURRENT_SECTION, suffix, legacy, pass.scope, pass.folderUri);
          copied.push(name);
        } catch (error) {
          failed.push(`${name}: ${describeError(error)}`);
        }
      }
      if (failed.length > failuresBefore) continue;
      try {
        await pass.markDone();
      } catch (error) {
        failed.push(`record ${pass.label} import: ${describeError(error)}`);
      }
    }
  } catch (error) {
    failed.push(describeError(error));
  }
  if (copied.length > 0 || skipped.length > 0 || failed.length > 0) {
    const parts = [`legacy settings import: copied ${copied.length === 0 ? 'none' : copied.join(', ')}`];
    if (skipped.length > 0) parts.push(`skipped ${skipped.join(', ')}`);
    if (failed.length > 0) parts.push(`failed ${failed.join('; ')}`);
    env.log(parts.join('; '));
  }
  if (copied.length > 0) env.notify(IMPORT_NOTICE);
  return { copied, skipped, failed };
}
