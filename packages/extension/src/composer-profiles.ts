// Builds the composer's live provider-profile picker rows (chat-panel.ts's
// `SessionProfileAccess.options`), from the same cwd-scoped resolved profile
// preferences the creation picker (agent-profile-picker.ts) already uses.
// Design of record: _memory/knowledgeBase/designs/session-profile-selection.md
// (Live switch section).

import {
  entryForId,
  translateLiveModel,
  type AgentProvider,
  type ProviderProfile,
} from "@sessionplane/protocol";

import { credentialStatusForProfile } from "./agent-profile-picker.js";
import type { ConfigurationReader } from "./preferences.js";
import { disabledProfileSelectionError, resolveProfilePreferences } from "./profile-preferences.js";
import type { ProfileSecretStore } from "./profile-secrets.js";

/** One row of the composer's provider-profile picker. */
export interface ComposerProfileOption {
  /** `null` marks the CLI-auth row: no profile, no stored credential. */
  id: string | null;
  label: string;
  /** The model the switch would run on, when known. */
  detail?: string;
  /** Set when the row cannot be chosen right now (e.g. missing credential). */
  unavailableReason?: string;
}

/** The session facts the picker needs; a subset of the wire `Session` record. */
export interface ComposerProfileSession {
  provider?: AgentProvider;
  model?: string;
  activeProfileId?: string;
}

export interface BuildComposerProfilesDeps {
  config: ConfigurationReader;
  secrets: ProfileSecretStore;
  /** Ambient environment for credential-status checks; defaults to process.env. */
  ambient?: Readonly<Record<string, string | undefined>>;
}

/** Shown for the CLI-auth row, matching the creation picker's own label. */
const CLI_AUTH_LABEL = "CLI's own auth";

/**
 * The provider-specific model id a switch to `target` would run on, given
 * the model currently running (in `currentProfile`'s catalog terms, or bare
 * if the session is unprofiled). Shares `translateLiveModel` with the
 * daemon's actual switch (`setProfile` in packages/daemon/src/server.ts) so
 * this preview always names the model the switch will really land on.
 */
function modelDetailFor(
  target: ProviderProfile,
  currentProfile: ProviderProfile | undefined,
  currentModel: string | undefined,
): string {
  const { model } = translateLiveModel(currentProfile, target, currentModel, target.primaryModel);
  const entry = entryForId(target, model);
  return entry?.displayName ?? model;
}

/**
 * Build the composer's profile rows for one session: the profiles serving
 * its agent (creation-picker order — configured primary first, then the
 * rest), plus a leading unprofiled row, each annotated with the model the
 * switch would produce and whether its credential can currently be
 * resolved. Never prompts for a credential; a missing one just disables
 * the row.
 */
export async function buildComposerProfileOptions(
  session: ComposerProfileSession,
  deps: BuildComposerProfilesDeps,
): Promise<{ profiles: ComposerProfileOption[]; currentProfileId: string | null }> {
  const provider: AgentProvider = session.provider ?? "claude";
  const prefs = resolveProfilePreferences(deps.config, provider);
  const eligible = prefs.profiles.filter((profile) => profile.harnesses.includes(provider) && !prefs.disabledProfileIds.includes(profile.id));
  const ordered = [
    ...(prefs.primaryProfile !== undefined && !prefs.disabledProfileIds.includes(prefs.primaryProfile.id) ? [prefs.primaryProfile] : []),
    ...eligible.filter((profile) => profile.id !== prefs.primaryProfile?.id),
  ];
  const currentProfile =
    session.activeProfileId === undefined
      ? undefined
      : prefs.profiles.find((profile) => profile.id === session.activeProfileId);

  const options: ComposerProfileOption[] = [{ id: null, label: CLI_AUTH_LABEL }];
  // Keep the current label available even though this row cannot be selected.
  if (currentProfile !== undefined && prefs.disabledProfileIds.includes(currentProfile.id)) {
    options.push({
      id: currentProfile.id,
      label: currentProfile.displayName,
      unavailableReason: disabledProfileSelectionError(currentProfile.id),
    });
  }
  // Discarded here: these are definition-level warnings the settings-load
  // path already surfaces via showWarningMessage; the composer picker only
  // needs the per-profile credential verdict.
  const warnings = new Set<string>();
  for (const profile of ordered) {
    const status = await credentialStatusForProfile(profile, deps, warnings);
    options.push({
      id: profile.id,
      label: profile.displayName,
      detail: modelDetailFor(profile, currentProfile, session.model),
      ...(status.source === "missing"
        ? { unavailableReason: `No credential configured for ${profile.displayName}.` }
        : {}),
    });
  }
  return { profiles: options, currentProfileId: session.activeProfileId ?? null };
}
