// Extension and workspace preferences that seed a *new* session: which model
// it starts on and how it handles permission prompts. Both are creation-time
// only. Once a session exists, its own model and permission-mode pickers own
// those values, so nothing here reaches back into a running session.
//
// The settings live in `contributes.configuration` rather than globalState
// (which is where worktree-picker.ts keeps its per-repo choice), because these
// are things a user expects to find in the Settings UI and to be able to pin
// per workspace.

import { PERMISSION_MODES, type AgentProvider, type PermissionMode } from '@sessionplane/protocol';

/** Configuration section these settings sit under. */
export const CONFIG_SECTION = 'sessionplane';

/** Setting key holding the permission mode a new session starts in. */
export const PERMISSION_MODE_KEY = 'defaultPermissionMode';

/** Per-provider setting keys holding the model a new session starts on. */
export const DEFAULT_MODEL_KEYS: Readonly<Record<AgentProvider, string>> = {
  claude: 'claude.defaultModel',
  codex: 'codex.defaultModel',
};

/**
 * The mode assumed when nothing is configured. Matches the setting's declared
 * default in package.json, and reproduces the pre-settings behavior: the
 * daemon left `permissionMode` unset and the agent prompted for everything.
 */
export const FALLBACK_PERMISSION_MODE: PermissionMode = 'default';

/**
 * How much a mode lets an agent do *without asking*. A workspace may lower a
 * session's rank but never raise it, so a `.vscode/settings.json` carried in
 * with a cloned repo cannot quietly widen what the agent may do on its own.
 *
 * The axis is autonomous capability, not interactive strictness, which is why
 * `dontAsk` sits below `default`: it never prompts and denies anything not
 * already approved, so it grants strictly less than a mode that can escalate
 * by asking.
 */
export const PERMISSIVENESS_RANK: Readonly<Record<PermissionMode, number>> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  acceptEdits: 3,
  auto: 4,
  bypassPermissions: 5,
};

/**
 * The slice of `vscode.WorkspaceConfiguration` this module needs. Declared
 * structurally so tests can pass a plain object, the way worktree-picker.ts
 * takes a `PreferenceStore` instead of a real `vscode.Memento`.
 */
export interface ConfigurationReader {
  get<T>(section: string): T | undefined;
  inspect<T>(section: string):
    | {
        defaultValue?: T;
        globalValue?: T;
        workspaceValue?: T;
        workspaceFolderValue?: T;
      }
    | undefined;
}

/** Why a configured permission mode was not used as written. */
export interface PermissionModeClamp {
  /** The mode workspace or folder settings asked for. */
  requested: PermissionMode;
  /** The mode actually applied, taken from the user-level setting. */
  applied: PermissionMode;
}

/** Session-creation defaults, shaped to merge into `sessions.create` params. */
export interface SessionDefaults {
  /** Omitted when unset, so the daemon keeps deferring to the provider. */
  model?: string;
  /** Omitted when it resolves to the fallback, for the same reason. */
  permissionMode?: PermissionMode;
  /** Set only when a workspace-level escalation was refused. */
  clamp?: PermissionModeClamp;
}

/** Narrows an unknown setting value to a mode this build knows how to set. */
function asPermissionMode(value: unknown): PermissionMode | undefined {
  if (typeof value !== 'string') return undefined;
  return (PERMISSION_MODES as readonly string[]).includes(value)
    ? (value as PermissionMode)
    : undefined;
}

/**
 * Resolves the permission mode a new session should start in.
 *
 * User-level settings are trusted as written. Workspace and workspace-folder
 * settings are trusted only to de-escalate, because both can arrive inside a
 * repo the user merely cloned. An unrecognized value at any level is ignored
 * rather than passed through, so a typo cannot land a session somewhere
 * unintended; the next level down applies instead.
 */
export function resolvePermissionMode(config: ConfigurationReader): {
  mode: PermissionMode;
  clamp?: PermissionModeClamp;
} {
  const inspected = config.inspect<string>(PERMISSION_MODE_KEY);
  if (inspected === undefined) return { mode: FALLBACK_PERMISSION_MODE };

  const userMode =
    asPermissionMode(inspected.globalValue) ??
    asPermissionMode(inspected.defaultValue) ??
    FALLBACK_PERMISSION_MODE;

  // Folder settings sit closer to the session than workspace settings, and
  // both are repo-committable, so the nearer one stands in for "the workspace".
  const workspaceMode =
    asPermissionMode(inspected.workspaceFolderValue) ?? asPermissionMode(inspected.workspaceValue);
  if (workspaceMode === undefined) return { mode: userMode };

  if (PERMISSIVENESS_RANK[workspaceMode] > PERMISSIVENESS_RANK[userMode]) {
    return { mode: userMode, clamp: { requested: workspaceMode, applied: userMode } };
  }
  return { mode: workspaceMode };
}

/**
 * Resolves the model a new session should start on for the chosen provider.
 *
 * Claude and Codex name models in disjoint namespaces, so each provider has
 * its own setting; one shared value would be wrong for whichever provider it
 * was not written for. An empty or whitespace-only value means "defer to that
 * provider's own default" and resolves to undefined.
 */
export function resolveDefaultModel(
  config: ConfigurationReader,
  provider: AgentProvider,
): string | undefined {
  const raw = config.get<string>(DEFAULT_MODEL_KEYS[provider]);
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Both creation-time defaults together, with anything left at its default
 * omitted entirely. The daemon only applies `model` and `permissionMode` when
 * they are defined, so omitting them preserves the behavior users had before
 * these settings existed.
 */
export function resolveSessionDefaults(
  config: ConfigurationReader,
  provider: AgentProvider,
): SessionDefaults {
  const defaults: SessionDefaults = {};

  const model = resolveDefaultModel(config, provider);
  if (model !== undefined) defaults.model = model;

  const { mode, clamp } = resolvePermissionMode(config);
  if (mode !== FALLBACK_PERMISSION_MODE) defaults.permissionMode = mode;
  if (clamp !== undefined) defaults.clamp = clamp;

  return defaults;
}
