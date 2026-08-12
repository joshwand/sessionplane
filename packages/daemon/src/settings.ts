// Read-only view of Claude Code's settings chain for a working directory.
//
// The SDK's resolveSettings runs the same merge engine as the CLI without
// spawning it, and reports which tier supplied each top-level key. Both it and
// filterEscalatingDefaultMode are @alpha, so every use of them lives here.

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { filterEscalatingDefaultMode, resolveSettings } from '@anthropic-ai/claude-agent-sdk';

/** Tiers resolveSettings reads from disk; the managed policy tier is always consulted. */
const SETTING_SOURCES = ['user', 'project', 'local'] as const;

/** Environment variable names whose values are withheld from the inspector. */
const SENSITIVE_ENV_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;

/** Stands in for a withheld environment variable value. */
const REDACTED = '<redacted>';

/** Permission keys whose lists concatenate across tiers rather than override. */
const CONCATENATED_PERMISSION_KEYS = ['allow', 'deny', 'ask', 'additionalDirectories'] as const;

/**
 * defaultMode values filterEscalatingDefaultMode strips when a repo-committed
 * tier set them; mirrors the SDK's own list so this module can tell an
 * escalating value apart from a safe one when picking a fallback tier.
 */
const ESCALATING_DEFAULT_MODES = ['bypassPermissions', 'auto', 'acceptEdits'] as const;

export type SettingsSource = 'user' | 'project' | 'local' | 'managed' | 'flag';

export interface SettingsEntry {
  key: string;
  value: unknown;
  source: SettingsSource;
  path?: string;
}

type ResolvedSettings = Awaited<ReturnType<typeof resolveSettings>>;
type SettingsShape = ResolvedSettings['effective'];
type TierEntry = ResolvedSettings['sources'][number];

/** Where a value came from, once a tier has been picked. */
interface Origin {
  source: SettingsSource;
  path?: string;
}

/**
 * Resolve the settings chain for `cwd` and curate it into flat, JSON-safe,
 * redacted rows. `claudeDir` is the daemon's Claude Code home; the SDK reads
 * the user tier from CLAUDE_CONFIG_DIR (falling back to ~/.claude), so the env
 * var is set for the duration of the call when the two differ, exactly as the
 * fork seam does. Node is single-threaded, but unrelated async work reading
 * CLAUDE_CONFIG_DIR while this call is awaited would observe the override.
 */
export async function readEffectiveSettings(
  cwd: string,
  claudeDir: string,
): Promise<{ entries: SettingsEntry[] }> {
  const resolved = await withClaudeConfigDir(claudeDir, () =>
    resolveSettings({ cwd, settingSources: [...SETTING_SOURCES] }),
  );
  return { entries: curate(resolved) };
}

/**
 * Serializes every CLAUDE_CONFIG_DIR mutation across the daemon (settings
 * reads and session forks alike). Requests dispatch without awaiting
 * (`onMessage` fires and forgets per WebSocket message), so two calls that
 * both need the env var overridden can otherwise interleave: the second
 * observes the first's override and skips saving it, then the first's
 * `finally` deletes the var out from under the second while it still awaits
 * the SDK. Chaining every caller onto one promise makes them run one at a
 * time regardless of how they overlap.
 */
let claudeConfigDirLock: Promise<void> = Promise.resolve();

/**
 * Run `run` with CLAUDE_CONFIG_DIR set to `claudeDir` for its duration,
 * serialized against every other caller of this function. A no-op env
 * mutation (claudeDir already matches where the SDK would look) still
 * serializes through the same lock, which is simpler than special-casing it
 * and costs nothing since the lock never blocks on real work in that case.
 */
export async function withClaudeConfigDir<T>(claudeDir: string, run: () => Promise<T>): Promise<T> {
  const release = await acquireClaudeConfigDirLock();
  try {
    const sdkRoot = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
    if (resolve(claudeDir) === resolve(sdkRoot)) return await run();
    const saved = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = claudeDir;
    try {
      return await run();
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = saved;
    }
  } finally {
    release();
  }
}

/** Wait for the current holder, then become the new holder until `release` is called. */
async function acquireClaudeConfigDirLock(): Promise<() => void> {
  let release: () => void = () => {};
  const previous = claudeConfigDirLock;
  claudeConfigDirLock = new Promise<void>((resolvePromise) => {
    release = resolvePromise;
  });
  // Never let a failed holder poison the chain for later callers.
  await previous.catch(() => undefined);
  return release;
}

function curate(resolved: ResolvedSettings): SettingsEntry[] {
  // filterEscalatingDefaultMode drops a defaultMode that a repo-committed file
  // is not trusted to set; everything else it returns matches `effective`.
  const trusted = filterEscalatingDefaultMode(resolved) as SettingsShape;
  const entries: SettingsEntry[] = [];

  push(entries, 'model', trusted.model, originOf(resolved, 'model', (s) => s.model));

  const defaultModeEntry = resolveDefaultMode(resolved, trusted);
  if (defaultModeEntry !== undefined) entries.push(defaultModeEntry);

  for (const key of CONCATENATED_PERMISSION_KEYS) {
    // Each contributing tier gets its own row: the merged list is a
    // concatenation, so a single tier badge would misattribute most of it.
    for (const tier of resolved.sources) {
      const list = tier.settings.permissions?.[key];
      if (list === undefined || list.length === 0) continue;
      entries.push(entry(`permissions.${key}`, [...list], tierOrigin(tier)));
    }
  }

  const hooks = trusted.hooks;
  if (hooks !== undefined) {
    push(
      entries,
      'hooks',
      summarizeHooks(hooks),
      originOf(resolved, 'hooks', (s) => s.hooks),
    );
  }
  push(
    entries,
    'disableAllHooks',
    trusted.disableAllHooks,
    originOf(resolved, 'disableAllHooks', (s) => s.disableAllHooks),
  );

  for (const [name, value] of Object.entries(trusted.env ?? {})) {
    push(
      entries,
      `env.${name}`,
      SENSITIVE_ENV_NAME.test(name) ? REDACTED : value,
      originOf(resolved, 'env', (s) => s.env?.[name]),
    );
  }

  push(
    entries,
    'availableModels',
    trusted.availableModels,
    originOf(resolved, 'availableModels', (s) => s.availableModels),
  );
  push(
    entries,
    'enforceAvailableModels',
    trusted.enforceAvailableModels,
    originOf(resolved, 'enforceAvailableModels', (s) => s.enforceAvailableModels),
  );
  push(
    entries,
    'includeCoAuthoredBy',
    trusted.includeCoAuthoredBy,
    originOf(resolved, 'includeCoAuthoredBy', (s) => s.includeCoAuthoredBy),
  );

  return entries;
}

function push(
  entries: SettingsEntry[],
  key: string,
  value: unknown,
  origin: Origin | undefined,
): void {
  if (value === undefined || origin === undefined) return;
  entries.push(entry(key, value, origin));
}

function entry(key: string, value: unknown, origin: Origin): SettingsEntry {
  const row: SettingsEntry = { key, value, source: origin.source };
  if (origin.path !== undefined) row.path = origin.path;
  return row;
}

/**
 * Curate the permissions.defaultMode row. filterEscalatingDefaultMode drops
 * the key from `trusted` entirely when the winning tier is a repo-committed
 * file declaring an escalating mode, rather than falling back to a lower
 * tier's safer value, so a user-tier 'plan', for example, would otherwise
 * vanish from the panel along with the project tier's rejected
 * 'bypassPermissions'. When that happens, walk the tier chain from highest
 * to lowest precedence and surface the highest declared value that
 * filterEscalatingDefaultMode would not have rejected (i.e. skip only an
 * escalating project-tier value).
 */
function resolveDefaultMode(
  resolved: ResolvedSettings,
  trusted: SettingsShape,
): SettingsEntry | undefined {
  const trustedMode = trusted.permissions?.defaultMode;
  if (trustedMode !== undefined) {
    const origin = originOf(resolved, 'permissions', (s) => s.permissions?.defaultMode);
    return origin === undefined ? undefined : entry('permissions.defaultMode', trustedMode, origin);
  }
  // Nothing survived the filter; only worth a fallback search if some tier
  // declared a defaultMode at all (filterEscalatingDefaultMode leaves
  // `effective` alone otherwise).
  if (resolved.effective.permissions?.defaultMode === undefined) return undefined;

  for (let i = resolved.sources.length - 1; i >= 0; i -= 1) {
    const tier = resolved.sources[i];
    const mode = tier?.settings.permissions?.defaultMode;
    if (mode === undefined || tier === undefined) continue;
    const rejected =
      tier.source === 'project' && (ESCALATING_DEFAULT_MODES as readonly string[]).includes(mode);
    if (rejected) continue;
    return entry('permissions.defaultMode', mode, tierOrigin(tier));
  }
  return undefined;
}

/**
 * Attribute one curated key. `resolved.sources` includes every tier that
 * contributed to the merge, managed and flag included, ordered lowest to
 * highest precedence, so a nested key like permissions.defaultMode is
 * attributed by finding the highest tier that actually declares it. The
 * top-level provenance fallback only matters for the edge case where a tier
 * set the key but, for whatever reason, does not appear in `sources`.
 */
function originOf(
  resolved: ResolvedSettings,
  topLevelKey: keyof SettingsShape,
  pick: (settings: SettingsShape) => unknown,
): Origin | undefined {
  for (let i = resolved.sources.length - 1; i >= 0; i -= 1) {
    const tier = resolved.sources[i];
    if (tier !== undefined && pick(tier.settings) !== undefined) return tierOrigin(tier);
  }
  const provenance = resolved.provenance[topLevelKey];
  if (provenance === undefined) return undefined;
  const origin: Origin = { source: provenance.source };
  if (provenance.path !== undefined) origin.path = provenance.path;
  return origin;
}

function tierOrigin(tier: TierEntry): Origin {
  const origin: Origin = { source: tier.source };
  if (tier.path !== undefined) origin.path = tier.path;
  return origin;
}

/** Hook configs can carry arbitrary shell commands; report only their shape. */
function summarizeHooks(hooks: NonNullable<SettingsShape['hooks']>): Record<string, number> {
  const summary: Record<string, number> = {};
  for (const [event, matchers] of Object.entries(hooks)) {
    summary[event] = Array.isArray(matchers) ? matchers.length : 0;
  }
  return summary;
}
