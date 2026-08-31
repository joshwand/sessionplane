// The agent quick-pick shown at session creation. It used to offer only
// Claude Code vs. Codex CLI; it now folds the provider-profile choice in too,
// so running one session on OpenRouter and the next on the Anthropic API does
// not require editing settings between them (TASK-31.5). Design of record:
// _memory/knowledgeBase/designs/session-profile-selection.md.

import * as vscode from "vscode";

import type { AgentProvider, ProviderProfile } from "@vsagent/protocol";

import type { ConfigurationReader } from "./preferences.js";
import { resolveProfilePreferences } from "./profile-preferences.js";
import {
  profileCredentialStatus,
  setProfileSecret,
  type ProfileSecretStore,
} from "./profile-secrets.js";

const AGENT_ORDER: readonly AgentProvider[] = ["claude", "codex"];

const AGENT_LABELS: Readonly<Record<AgentProvider, string>> = {
  claude: "Claude Code",
  codex: "Codex CLI",
};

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
 * Build the rows for one agent: the settings-configured primary first and
 * marked `default`, then the agent's other eligible profiles in
 * `resolveProfilePreferences` order, then a trailing row for the CLI's own
 * authentication. Collected separately from the pick loop so warnings from
 * every agent can be deduplicated before any are shown.
 */
async function buildAgentSection(
  provider: AgentProvider,
  deps: Pick<PickAgentAndProfileDeps, "config" | "secrets" | "ambient">,
  warnings: Set<string>,
): Promise<AgentProfilePickItem[]> {
  const prefs = resolveProfilePreferences(deps.config, provider);
  for (const warning of prefs.warnings) warnings.add(warning);

  const eligible = prefs.profiles.filter((profile) => profile.harnesses.includes(provider));
  const ordered = [
    ...(prefs.primaryProfile !== undefined ? [prefs.primaryProfile] : []),
    ...eligible.filter((profile) => profile.id !== prefs.primaryProfile?.id),
  ];

  const items: AgentProfilePickItem[] = [
    { label: AGENT_LABELS[provider], kind: vscode.QuickPickItemKind.Separator },
  ];
  for (const profile of ordered) {
    const isDefault = profile.id === prefs.primaryProfile?.id;
    const status = await profileCredentialStatus(deps.secrets, profile, deps.ambient);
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
  items.push({
    label: "CLI's own auth",
    description: `whatever \`${provider}\` is logged in as`,
    provider,
  });
  return items;
}

/**
 * The combined agent-and-provider-profile pick. Selecting a profile with no
 * stored credential and no ambient environment variable prompts for a key and
 * stores it in SecretStorage before returning; cancelling that prompt returns
 * to the pick rather than resolving to a session certain to fail on its first
 * turn.
 */
export async function pickAgentAndProfile(
  deps: PickAgentAndProfileDeps,
): Promise<PickAgentAndProfileResult | undefined> {
  for (;;) {
    const warnings = new Set<string>();
    const items: AgentProfilePickItem[] = [];
    for (const provider of AGENT_ORDER) {
      items.push(...(await buildAgentSection(provider, deps, warnings)));
    }
    for (const warning of warnings) deps.showWarningMessage(`vsagent: ${warning}`);

    const picked = await deps.showQuickPick(items, {
      placeHolder: "Agent and provider for the new session",
    });
    if (picked === undefined || picked.provider === undefined) return undefined;

    if (picked.profile !== undefined) {
      const status = await profileCredentialStatus(deps.secrets, picked.profile, deps.ambient);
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
      provider: picked.provider,
      ...(picked.profile !== undefined ? { profile: picked.profile } : {}),
      ...(picked.model !== undefined ? { model: picked.model } : {}),
    };
  }
}
