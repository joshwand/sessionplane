// The agent quick-pick shown at session creation. It used to offer only
// Claude Code vs. Codex CLI; it now folds the provider-profile choice in too,
// so running one session on OpenRouter and the next on the Anthropic API does
// not require editing settings between them (TASK-31.5). Design of record:
// _memory/knowledgeBase/designs/session-profile-selection.md.

import * as vscode from "vscode";

import type { AgentProvider, ProviderProfile } from "@sessionplane/protocol";

import type { ConfigurationReader } from "./preferences.js";
import {
  mergeEnvironmentLayers,
  resolveProfileEnvironment,
  resolveSessionEnvironment,
} from "./environment-settings.js";
import {
  disabledProfileSelectionError,
  getDisabledProfileIds,
  profileEnvironmentSecretReferences,
  resolveProfilePreferences,
  type ResolvedProfilePreferences,
} from "./profile-preferences.js";
import {
  profileCredentialStatus,
  setProfileSecret,
  type ProfileSecretStore,
  profileCredentialVar,
} from "./profile-secrets.js";

const AGENT_ORDER: readonly AgentProvider[] = ["claude", "codex"];

const AGENT_LABELS: Readonly<Record<AgentProvider, string>> = {
  claude: "Claude Code",
  codex: "Codex CLI",
};

/**
 * Resolve where a profile's credential comes from, checking scoped
 * session/profile environment before the client-side stored-or-ambient
 * status. Shared with the composer's live profile-switch picker
 * (composer-profiles.ts), which needs the same missing-credential detection
 * the creation picker already does, without prompting from the composer.
 */
export async function credentialStatusForProfile(
  profile: ProviderProfile,
  deps: Pick<PickAgentAndProfileDeps, "config" | "secrets" | "ambient">,
  warnings: Set<string>,
) {
  // A stored profile key is intentional and remains the highest client-side
  // credential source. Only when it is absent can a scoped environment layer
  // satisfy the profile's credential variable before the ambient daemon env.
  // A no-auth profile never uses a credential, so no environment layer can
  // change its status, even when a leftover credentialEnvVar resolves there.
  const storedOrAmbient = await profileCredentialStatus(deps.secrets, profile, deps.ambient);
  if (storedOrAmbient.source === "secret" || storedOrAmbient.source === "none") return storedOrAmbient;
  const sessionEnvironment = await resolveSessionEnvironment(deps.config, deps.secrets);
  const environment = await resolveProfileEnvironment(
    profile,
    profileEnvironmentSecretReferences(deps.config, profile.id),
    deps.secrets,
  );
  if (!sessionEnvironment.ok) {
    warnings.add(`Session environment could not be resolved: ${sessionEnvironment.error}`);
  } else if (!environment.ok) {
    warnings.add(`Provider profile '${profile.id}' environment could not be resolved: ${environment.error}`);
  } else {
    const configuredCredential = mergeEnvironmentLayers(sessionEnvironment.env, environment.env)?.[profileCredentialVar(profile)];
    if (configuredCredential !== undefined && configuredCredential !== '') {
      return { source: "environment" as const, description: `Environment configuration ${profileCredentialVar(profile)}` };
    }
  }
  return storedOrAmbient;
}

/** One row of the combined agent-and-profile pick. Separator rows carry neither. */
export interface AgentProfilePickItem extends vscode.QuickPickItem {
  provider?: AgentProvider;
  profile?: ProviderProfile;
  model?: string;
}

export interface PickAgentAndProfileResult {
  provider: AgentProvider;
  /** Absent means run on the CLI's own authentication, same as an empty primaryProfile today. */
  profile?: ProviderProfile;
  model?: string;
}

/**
 * The host operations the picker needs, narrowed so a test can pass fakes
 * instead of the real `vscode` module. `showWarningMessage` is fire-and-forget
 * here, matching every other caller in extension.ts.
 */
export interface PickAgentAndProfileDeps {
  config: ConfigurationReader;
  secrets: ProfileSecretStore;
  showQuickPick: (
    items: AgentProfilePickItem[],
    options: vscode.QuickPickOptions,
  ) => Thenable<AgentProfilePickItem | undefined>;
  showInputBox: (options: vscode.InputBoxOptions) => Thenable<string | undefined>;
  showWarningMessage: (message: string) => void;
  /** Ambient environment for credential-status checks; defaults to process.env. */
  ambient?: Readonly<Record<string, string | undefined>>;
}

/**
 * Build each agent group with its enabled configured primary first, followed
 * by explicit CLI authentication and the other eligible profiles. If the
 * configured primary is unavailable, CLI authentication leads the group.
 * Collect warnings separately so they can be deduplicated across agents.
 */
async function buildAgentSection(
  provider: AgentProvider,
  deps: Pick<PickAgentAndProfileDeps, "config" | "secrets" | "ambient">,
  warnings: Set<string>,
): Promise<AgentProfilePickItem[]> {
  const prefs = resolveProfilePreferences(deps.config, provider);
  for (const warning of prefs.warnings) warnings.add(warning);

  const eligible = prefs.profiles.filter((profile) => profile.harnesses.includes(provider) && !prefs.disabledProfileIds.includes(profile.id));
  const primary = eligible.find((profile) => profile.id === prefs.primaryProfile?.id);
  const ordered = [
    ...(primary !== undefined ? [primary] : []),
    ...eligible.filter((profile) => profile.id !== primary?.id),
  ];

  const items: AgentProfilePickItem[] = [
    { label: AGENT_LABELS[provider], kind: vscode.QuickPickItemKind.Separator },
  ];
  for (const profile of ordered) {
    const isDefault = profile.id === prefs.primaryProfile?.id;
    const status = await credentialStatusForProfile(profile, deps, warnings);
    const model = isDefault ? prefs.model : profile.primaryModel;
    const parts: string[] = [];
    if (isDefault) parts.push("default");
    if (model !== undefined) parts.push(model);
    if (status.source === "missing") parts.push("no key stored");
    items.push({
      label: profile.displayName,
      description: parts.join(" · "),
      provider,
      profile,
      ...(model !== undefined ? { model } : {}),
    });
  }
  items.splice(primary === undefined ? 1 : 2, 0, {
    label: "CLI's own auth",
    description: `whatever \`${provider}\` is logged in as`,
    provider,
  });
  return items;
}

export type ResolvePickedProfileResult =
  | { ok: true; profile?: ProviderProfile; model?: string }
  | { ok: false; error: string };

/**
 * Re-resolve a picked row against cwd-scoped profile preferences.
 *
 * `pickAgentAndProfile` runs before the session's cwd is known, so its rows
 * are built from settings read without a resource scope; folder-level
 * overrides to a profile's base URL, credential env var, or model catalog
 * are invisible to it. The default row is exempt because the caller already
 * re-resolves it through `resolveProfilePreferences` at the cwd-scoped
 * config, reproducing prior behaviour exactly. Any other picked profile must
 * go through the same re-resolution here: trusting the picker's stale
 * object would create the session against the wrong definition while still
 * recording the (correct) profile id, so the mismatch stays invisible until
 * someone compares creation-time behaviour against the folder's settings.
 *
 * When the picked id no longer exists in the cwd-scoped profile list (for
 * example a folder scope that removes it, or a race with a settings edit
 * between the pick and session creation), this returns `ok: false` rather
 * than silently falling back to the wrong profile or starting a session
 * certain to authenticate incorrectly.
 */
export function resolvePickedProfile(
  picked: PickAgentAndProfileResult,
  profilePreferences: Pick<ResolvedProfilePreferences, "primaryProfile" | "profiles" | "model"> & Partial<Pick<ResolvedProfilePreferences, "disabledProfileIds">>,
): ResolvePickedProfileResult {
  if (picked.profile !== undefined && profilePreferences.disabledProfileIds?.includes(picked.profile.id)) {
    return { ok: false, error: disabledProfileSelectionError(picked.profile.id) };
  }
  const pickedDefault =
    (picked.profile?.id ?? undefined) === (profilePreferences.primaryProfile?.id ?? undefined);
  if (pickedDefault) {
    return {
      ok: true,
      ...(profilePreferences.primaryProfile !== undefined ? { profile: profilePreferences.primaryProfile } : {}),
      ...(profilePreferences.model !== undefined ? { model: profilePreferences.model } : {}),
    };
  }
  if (picked.profile === undefined) {
    return { ok: true };
  }
  const pickedProfileId = picked.profile.id;
  const rescoped = profilePreferences.profiles.find((profile) => profile.id === pickedProfileId);
  if (rescoped === undefined) {
    return {
      ok: false,
      error: `provider profile '${pickedProfileId}' is not available in this project's settings`,
    };
  }
  return { ok: true, profile: rescoped, model: rescoped.primaryModel };
}

/** Resolve an ordinary New Session default without falling back to another authentication source. */
export function resolveConfiguredSessionProfile(
  config: ConfigurationReader,
  provider: AgentProvider,
): ResolvePickedProfileResult {
  const requested = config.get<unknown>(`${provider}.primaryProfile`);
  const id = typeof requested === "string" ? requested.trim() : "";
  const preferences = resolveProfilePreferences(config, provider);
  if (id !== "") {
    if (preferences.disabledProfileIds.includes(id)) return { ok: false, error: disabledProfileSelectionError(id) };
    if (preferences.primaryProfile?.id !== id) return { ok: false, error: `Configured ${provider} default profile '${id}' is unavailable. Fix the default in SessionPlane Settings or use New Session with Provider.` };
  } else if (requested !== undefined && typeof requested !== "string") {
    return { ok: false, error: `Configured ${provider} default profile is invalid. Fix it in SessionPlane Settings.` };
  }
  return { ok: true, ...(preferences.primaryProfile ? { profile: preferences.primaryProfile } : {}), ...(preferences.model !== undefined ? { model: preferences.model } : {}) };
}

/** Reject a changed default instead of silently launching a different authentication choice. */
export function resolveConfiguredSessionPick(picked: PickAgentAndProfileResult, config: ConfigurationReader): ResolvePickedProfileResult {
  const current = resolveConfiguredSessionProfile(config, picked.provider);
  if (current.ok && current.profile?.id !== picked.profile?.id) return { ok: false, error: "The configured default provider changed while choosing the session. Start New Session again." };
  return current;
}

/**
 * Ordinary creation offers agents and applies their configured defaults;
 * explicit creation offers the combined agent/provider picker. A profile with no
 * stored credential and no ambient environment variable prompts for a key and
 * stores it in SecretStorage before returning; cancelling that prompt returns
 * to the pick rather than resolving to a session certain to fail on its first
 * turn.
 */
export async function pickAgentAndProfile(
  deps: PickAgentAndProfileDeps,
  mode: "default" | "explicit" = "explicit",
): Promise<PickAgentAndProfileResult | undefined> {
  for (;;) {
    const warnings = new Set<string>();
    const items: AgentProfilePickItem[] = [];
    for (const provider of AGENT_ORDER) {
      if (mode === "default") items.push({ label: AGENT_LABELS[provider], provider });
      else items.push(...(await buildAgentSection(provider, deps, warnings)));
    }
    for (const warning of warnings) deps.showWarningMessage(`SessionPlane: ${warning}`);

    let picked = await deps.showQuickPick(items, {
      ignoreFocusOut: true,
      placeHolder: mode === "default" ? "Agent for the new session (uses your configured default provider)" : "Agent and provider for the new session",
    });
    if (picked === undefined || picked.provider === undefined) return undefined;
    const provider = picked.provider;
    if (mode === "default") {
      const resolved = resolveConfiguredSessionProfile(deps.config, picked.provider);
      if (!resolved.ok) { deps.showWarningMessage(`SessionPlane: ${resolved.error}`); return undefined; }
      picked = { label: picked.label, provider: picked.provider, ...(resolved.profile ? { profile: resolved.profile } : {}), ...(resolved.model !== undefined ? { model: resolved.model } : {}) };
    }

    if (picked.profile !== undefined) {
      if (getDisabledProfileIds(deps.config).includes(picked.profile.id)) {
        deps.showWarningMessage(`SessionPlane: ${disabledProfileSelectionError(picked.profile.id)}`);
        continue;
      }
      const status = await credentialStatusForProfile(picked.profile, deps, warnings);
      if (status.source === "missing") {
        const value = await deps.showInputBox({
          password: true,
          ignoreFocusOut: true,
          prompt: `API key for ${picked.profile.displayName}`,
          validateInput: (candidate) => (candidate.trim() === "" ? "API key cannot be empty" : undefined),
        });
        if (value === undefined) continue;
        await setProfileSecret(deps.secrets, picked.profile, value);
      }
    }

    return {
      provider,
      ...(picked.profile !== undefined ? { profile: picked.profile } : {}),
      ...(picked.model !== undefined ? { model: picked.model } : {}),
    };
  }
}
