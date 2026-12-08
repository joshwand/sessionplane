// Turning a provider profile into the launch settings a runner needs.
//
// The profile itself is harness-neutral data in @sessionplane/protocol. This module
// is where it becomes concrete, because the two harnesses take the same three
// facts — endpoint, credential, model — through different doors:
//
//   Claude  reads ANTHROPIC_BASE_URL and one of ANTHROPIC_API_KEY /
//           ANTHROPIC_AUTH_TOKEN from the environment the `claude` binary runs
//           in. The Agent SDK exposes that as `Options.env`, which *replaces*
//           the child environment rather than merging into it, which is why
//           `launchEnv()` below exists.
//   Codex   is configured through `~/.codex/config.toml`, whose keys can be
//           overridden per invocation with `-c key=value`. A custom endpoint is
//           a `model_providers.<id>` table plus a top-level `model_provider`
//           naming it; the table's `env_key` names the variable holding the
//           credential, which we set in the child's environment.
//
// The subagent designation renders differently per harness. For Claude,
// CLAUDE_CODE_SUBAGENT_MODEL in the child environment was verified live
// (TASK-31.2 probe): a real delegated run's sidechain transcript recorded
// exactly the model the variable named, for a built-in agent type with no
// Options.agents definition. For Codex, `default_subagent_model` exists in
// the binary but its config table path is unconfirmed (binary strings suggest
// multi_agent_v2, which is inference, not evidence), so the designation stays
// data-only there rather than a guessed `-c` key that would silently run
// delegated work on the wrong model.

import {
  baseUrlFor,
  COPILOT_PROXY_TRANSPORT,
  DEFAULT_NO_AUTH_CREDENTIAL_ENV_VAR,
  effectiveCredentialEnvVar,
  NO_AUTH_CREDENTIAL_PLACEHOLDER,
  type AgentProvider,
  type ProviderProfile,
} from '@sessionplane/protocol';

import type { CapiModel, RefusedModel } from './copilot-capi.js';
import { copilotModelEnv } from './copilot-transport.js';

/**
 * Where a profile's credential came from, for display and for diagnosis.
 * `none` is distinct from `missing`: it means the profile's endpoint needs
 * no credential at all, so nothing is absent.
 */
export type CredentialSource = 'secret' | 'environment' | 'missing' | 'none';

/** Codex's wire format. Chat Completions support was removed, so this is it. */
const CODEX_WIRE_API = 'responses';

/** What the copilot-proxy transport needs at launch, prepared by the daemon. */
export interface CopilotProxyLaunch {
  proxyUrl: string;
  /** Per-session credential from the proxy. */
  credential: string;
  catalog: readonly CapiModel[];
  /** Models the Copilot API has refused this session; slot overrides naming them fall back. */
  refused?: readonly RefusedModel[];
}

export interface ResolveProfileInput {
  /** Required for a profile with the copilot-proxy transport. */
  copilot?: CopilotProxyLaunch;
  harness: AgentProvider;
  /** Absent means "run as today", on whatever auth the local CLI already has. */
  profile?: ProviderProfile;
  /** The key read out of SecretStorage, if one is stored for this profile. */
  secret?: string;
  /** Ambient environment, for the fall back to the profile's named variable. */
  ambient?: NodeJS.ProcessEnv;
  /** Overrides the profile's own primary designation, if the session picked one. */
  primaryModel?: string;
  /** Overrides the profile's own subagent designation. */
  subagentModel?: string;
  /** Session-level variables, already resolved by the client. */
  env?: Record<string, string>;
}

export interface ResolvedProfile {
  /**
   * Environment to overlay on the child's inherited environment. Empty when
   * there is no profile, which is what keeps an unconfigured session on its
   * current behaviour.
   */
  env: Record<string, string>;
  /**
   * `key=value` pairs for Codex's `-c` flag. Always empty for the Claude
   * harness, which has no equivalent.
   */
  configOverrides: string[];
  /** The model the primary agent should run on, if the profile designates one. */
  primaryModel: string | undefined;
  /**
   * The model delegated subagents should run on. Carried as data: see the file
   * comment for why it is not an environment variable.
   */
  subagentModel: string | undefined;
  /** True when the run goes through the Copilot proxy, so its spend comes from Copilot credits. */
  copilotProxy?: true;
  credentialSource: CredentialSource;
}

/** A resolution that changes nothing, for a session with no profile. */
const UNCONFIGURED: ResolvedProfile = {
  env: {},
  configOverrides: [],
  primaryModel: undefined,
  subagentModel: undefined,
  credentialSource: 'missing',
};

/**
 * The credential for a profile, preferring a stored secret and falling back to
 * the ambient variable the profile names, so an already-configured shell keeps
 * working with nothing entered.
 */
export function resolveCredential(
  profile: ProviderProfile,
  secret: string | undefined,
  ambient: NodeJS.ProcessEnv = process.env,
  harness: AgentProvider = profile.harnesses[0] ?? 'claude',
): { value: string | undefined; source: CredentialSource } {
  if (profile.noAuth) return { value: NO_AUTH_CREDENTIAL_PLACEHOLDER, source: 'none' };
  if (secret !== undefined && secret !== '') return { value: secret, source: 'secret' };
  const fromEnv = ambient[effectiveCredentialEnvVar(profile, harness)];
  if (fromEnv !== undefined && fromEnv !== '') return { value: fromEnv, source: 'environment' };
  return { value: undefined, source: 'missing' };
}

/**
 * A profile plus its secret, as the launch settings a runner should start with.
 * With no profile the result changes nothing at all.
 */
export function resolveProfile(input: ResolveProfileInput): ResolvedProfile {
  const { harness, profile } = input;
  const userEnv = { ...(input.env ?? {}), ...(profile?.env ?? {}) };
  if (profile === undefined) {
    if (Object.keys(userEnv).length === 0) return UNCONFIGURED;
    return { ...UNCONFIGURED, env: userEnv };
  }

  const credential = resolveCredential(profile, input.secret, { ...(input.ambient ?? process.env), ...userEnv }, harness);
  const primaryModel = input.primaryModel ?? profile.primaryModel;
  const subagentModel = input.subagentModel ?? profile.subagentModel;
  const baseUrl = baseUrlFor(profile, harness);

  const env: Record<string, string> = { ...userEnv };
  const configOverrides: string[] = [];

  if (profile.transport === COPILOT_PROXY_TRANSPORT) {
    if (harness !== 'claude') {
      throw new Error(`Profile '${profile.id}' uses the ${COPILOT_PROXY_TRANSPORT} transport, which serves only the claude harness`);
    }
    if (input.copilot === undefined) {
      throw new Error(`Profile '${profile.id}' needs a prepared Copilot proxy launch`);
    }
    // The proxy credential replaces whatever the shell exports: an Anthropic
    // key must not travel to the proxy, and the empty API key stops the CLI
    // from preferring it over the bearer token.
    env['ANTHROPIC_BASE_URL'] = input.copilot.proxyUrl;
    env['ANTHROPIC_AUTH_TOKEN'] = input.copilot.credential;
    env['ANTHROPIC_API_KEY'] = '';
    Object.assign(env, copilotModelEnv(input.copilot.catalog, profile.slotModels, primaryModel, undefined, input.copilot.refused));
    if (subagentModel !== undefined) env['CLAUDE_CODE_SUBAGENT_MODEL'] = subagentModel;
    return { env, configOverrides, primaryModel, subagentModel, credentialSource: 'none', copilotProxy: true };
  }

  if (harness === 'claude') {
    env['ANTHROPIC_BASE_URL'] = baseUrl;
    const credentialVar = profile.anthropicCredentialVar ?? 'ANTHROPIC_AUTH_TOKEN';
    if (credential.value !== undefined) {
      env[credentialVar] = credential.value;
      // A bearer-token endpoint is reached past any ANTHROPIC_API_KEY the shell
      // already exports; leaving that key set would send a credential for a
      // different endpoint along with the request. Only clear it when we have a
      // token to put in its place: blanking it with no replacement would strip
      // the working auth the shell already had and leave the session with none.
      if (credentialVar === 'ANTHROPIC_AUTH_TOKEN') env['ANTHROPIC_API_KEY'] = '';
    }
    // A noAuth profile always has credential.value set (the placeholder), so
    // the branch above already clears ANTHROPIC_API_KEY for the default
    // credentialVar; this only covers a noAuth profile that overrides
    // anthropicCredentialVar to ANTHROPIC_API_KEY itself, where there is no
    // separate variable to clear it from.
    if (profile.noAuth && env['ANTHROPIC_API_KEY'] === undefined) env['ANTHROPIC_API_KEY'] = '';
    // Verified mechanism for delegated work: the CLI reads this variable for
    // every subagent, built-in agent types included, which Options.agents
    // (per-defined-agent only) cannot cover.
    if (subagentModel !== undefined) env['CLAUDE_CODE_SUBAGENT_MODEL'] = subagentModel;
  } else {
    // Codex's env_key config needs some variable name to point at. A noAuth
    // profile with no name keeps the dedicated no-auth variable; any other
    // profile with no name uses the harness default.
    const credentialEnvVar =
      profile.noAuth && !profile.credentialEnvVar?.trim()
        ? DEFAULT_NO_AUTH_CREDENTIAL_ENV_VAR
        : effectiveCredentialEnvVar(profile, harness);
    if (credential.value !== undefined) env[credentialEnvVar] = credential.value;
    const table = `model_providers.${profile.id}`;
    configOverrides.push(
      `${table}.name=${profile.displayName}`,
      `${table}.base_url=${baseUrl}`,
      `${table}.env_key=${credentialEnvVar}`,
      `${table}.wire_api=${CODEX_WIRE_API}`,
      `model_provider=${profile.id}`,
    );
  }

  return { env, configOverrides, primaryModel, subagentModel, credentialSource: credential.source };
}

/**
 * The full environment a child should launch with, or undefined when the
 * resolution changes nothing.
 *
 * Undefined is the meaningful case for the Claude harness: the Agent SDK's
 * `Options.env` replaces the child environment wholesale, so leaving the option
 * unset is the only way to inherit PATH, HOME, and the rest. Returning
 * undefined rather than a copy of `base` keeps an unprofiled session on the
 * exact code path it takes today.
 */
export function launchEnv(
  resolved: ResolvedProfile,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv | undefined {
  if (Object.keys(resolved.env).length === 0) return undefined;
  return { ...base, ...resolved.env };
}

/** Names of the variables a resolution sets, for logging without their values. */
export function credentialSafeSummary(resolved: ResolvedProfile): string {
  const names = Object.keys(resolved.env).sort();
  if (names.length === 0) return 'no profile';
  return `sets ${names.join(', ')} (credential from ${resolved.credentialSource})`;
}
