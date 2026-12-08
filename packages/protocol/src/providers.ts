// Provider profiles: a named bundle of endpoint, credential reference, and the
// catalog of models that endpoint serves.
//
// A session is otherwise locked to whatever auth the local CLI already has. A
// profile is what lets a harness run against OpenRouter, the direct Anthropic
// API, or any other endpoint, and what lets a run move to a second endpoint
// when the first one is out of quota.
//
// Everything here is harness-neutral data. Turning a profile into the
// environment a runner launches with is the daemon's job (see
// `daemon/src/provider-profile.ts`), because the form each harness wants
// differs and this package must stay free of Node.

import type { AgentProvider } from './types.js';

/**
 * One model a profile can serve.
 *
 * The same underlying model carries a different id per provider, so an entry
 * records both the id the endpoint expects and a stable `canonical` name that
 * identifies the model across profiles. That canonical name is what makes a
 * fallback able to run the equivalent model on the next endpoint instead of
 * passing an id that endpoint would reject.
 */
export interface ModelCatalogEntry {
  /** The id this profile's endpoint expects, e.g. `anthropic/claude-opus-4.1`. */
  id: string;
  /** Stable cross-provider name for the same model, e.g. `claude-opus-4.1`. */
  canonical: string;
  /** Human label for a picker. Falls back to `id` when absent. */
  displayName?: string;
  /** Context window in tokens, only when the provider reports it. */
  contextLength?: number;
  /** Token prices in USD, only when the provider reports both. */
  pricing?: ModelPricing;
  /** Set when the model is listed but cannot be used; absent for a usable model. */
  unavailable?: ModelUnavailable;
}

/** Why a listed model cannot be used. */
export interface ModelUnavailable {
  /** Machine-readable reason, e.g. `policy-disabled` or `model_not_available_for_integrator`. */
  code: string;
  /** Human-readable detail, when the provider gives one. */
  message?: string;
}

/** Input and output token prices in USD per million tokens, plus credit prices where the provider bills in credits. */
export interface ModelPricing {
  inputPerMillionTokens: number;
  outputPerMillionTokens: number;
  /** The same prices in provider credits per million tokens (GitHub Copilot). */
  credits?: ModelCreditPricing;
}

/** Token prices in credits per million tokens. */
export interface ModelCreditPricing {
  inputPerMillionTokens: number;
  outputPerMillionTokens: number;
  cacheReadPerMillionTokens?: number;
}

/** Nano-AIU (GitHub's billing unit) in one credit. */
export const NANO_AIU_PER_CREDIT = 1e9;

/** US dollars per credit. */
export const USD_PER_CREDIT = 0.01;

/** Converts nano-AIU to credits. */
export function creditsFromNanoAiu(nanoAiu: number): number {
  return nanoAiu / NANO_AIU_PER_CREDIT;
}

/** Builds pricing carrying both the credit prices and their USD equivalents. */
export function pricingFromCredits(credits: ModelCreditPricing): ModelPricing {
  return {
    inputPerMillionTokens: credits.inputPerMillionTokens * USD_PER_CREDIT,
    outputPerMillionTokens: credits.outputPerMillionTokens * USD_PER_CREDIT,
    credits: { ...credits },
  };
}

/** A context length is a positive finite number of tokens. */
export function isValidContextLength(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** A price is a finite, non-negative USD amount; zero is a legitimate free price. */
export function isValidPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Returns the value as pricing when both prices are valid, otherwise undefined. */
export function parseModelPricing(value: unknown): ModelPricing | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { inputPerMillionTokens, outputPerMillionTokens } = value as Record<string, unknown>;
  if (!isValidPrice(inputPerMillionTokens) || !isValidPrice(outputPerMillionTokens)) return undefined;
  const rawCredits = (value as Record<string, unknown>).credits;
  if (rawCredits === undefined) return { inputPerMillionTokens, outputPerMillionTokens };
  const credits = parseModelCreditPricing(rawCredits);
  if (!credits) return undefined;
  return { inputPerMillionTokens, outputPerMillionTokens, credits };
}

/** Returns the value as credit pricing when its prices are valid, otherwise undefined. */
export function parseModelCreditPricing(value: unknown): ModelCreditPricing | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { inputPerMillionTokens, outputPerMillionTokens, cacheReadPerMillionTokens } = value as Record<string, unknown>;
  if (!isValidPrice(inputPerMillionTokens) || !isValidPrice(outputPerMillionTokens)) return undefined;
  if (cacheReadPerMillionTokens === undefined) return { inputPerMillionTokens, outputPerMillionTokens };
  if (!isValidPrice(cacheReadPerMillionTokens)) return undefined;
  return { inputPerMillionTokens, outputPerMillionTokens, cacheReadPerMillionTokens };
}

/** Returns the value as an unavailable marker when it has a non-empty string code, otherwise undefined. */
export function parseModelUnavailable(value: unknown): ModelUnavailable | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { code, message } = value as Record<string, unknown>;
  if (typeof code !== 'string' || code === '') return undefined;
  return typeof message === 'string' ? { code, message } : { code };
}

/**
 * An endpoint, the credential to reach it with, and the models it serves.
 *
 * Presets are ordinary profile records, so a user-defined endpoint and a
 * shipped one are indistinguishable at the type level.
 */
export interface ProviderProfile {
  /** Stable key. Also the SecretStorage key under which the API key is kept. */
  id: string;
  displayName: string;
  /** Endpoint used by every harness in `harnesses` unless overridden below. */
  baseUrl: string;
  /**
   * Per-harness endpoint override, for a provider that speaks the Anthropic
   * and OpenAI wire formats at different URLs.
   */
  harnessBaseUrl?: Partial<Record<AgentProvider, string>>;
  /** Harnesses this profile can drive. A profile may serve one or both. */
  harnesses: readonly AgentProvider[];
  /**
   * Name of the environment variable holding the credential. Used when no
   * secret is stored for this profile, so an already-configured shell keeps
   * working. Optional: blank or absent selects the per-harness default, see
   * `effectiveCredentialEnvVar`.
   */
  credentialEnvVar?: string;
  /** Extra child-process variables required by this endpoint. */
  env?: Record<string, string>;
  /**
   * Which variable the Claude harness should receive the credential in.
   * Anthropic's own API takes ANTHROPIC_API_KEY, which it sends as the
   * X-Api-Key header; third-party endpoints that front the Messages API take
   * ANTHROPIC_AUTH_TOKEN, which is sent as an Authorization bearer. Defaults
   * to ANTHROPIC_AUTH_TOKEN, since a third-party endpoint is the case a
   * profile exists for.
   */
  anthropicCredentialVar?: 'ANTHROPIC_API_KEY' | 'ANTHROPIC_AUTH_TOKEN';
  /**
   * This profile's endpoint needs no credential at all — a local proxy with
   * no `master_key`, for example. The daemon sends `NO_AUTH_CREDENTIAL_PLACEHOLDER` instead of a real
   * key, so a harness that insists on some non-empty credential still gets
   * one. Never persisted to or read from SecretStorage, and never reported
   * to the user as a missing credential.
   */
  noAuth?: boolean;
  /** Every model this profile can serve. */
  catalog: readonly ModelCatalogEntry[];
  /** Provider-specific id, drawn from `catalog`, the primary agent runs on. */
  primaryModel: string;
  /**
   * Provider-specific id, drawn from `catalog`, handed to delegated subagents.
   * Independent of `primaryModel` and may name the same model: delegation is
   * where token spend concentrates, so a cheap endpoint is often worth using
   * for fan-out even when the main loop stays on the expensive one.
   */
  subagentModel: string;
  /**
   * Opt-in live model-catalog discovery for this profile. Absent means no
   * discovery adapter is ever consulted for it: compatibility with a
   * provider-specific endpoint is never inferred from `baseUrl`, the harness
   * list, or the preset id, since guessing wrong means sending a request to
   * an endpoint that did not ask for it.
   */
  modelDiscovery?: ModelDiscoveryConfig;
  /**
   * How the daemon reaches the endpoint. Absent means `baseUrl` is used as
   * written. `copilot-proxy` has the daemon resolve the endpoint and a
   * per-session credential at launch from its own loopback Copilot proxy, so
   * `baseUrl` and any stored secret are not used. Serves the Claude harness only.
   */
  transport?: ProfileTransport;
  /**
   * Provider-specific model ids for the Claude Code model slots, used by the
   * `copilot-proxy` transport. A slot left unset takes the first enabled
   * catalog model of its family.
   */
  slotModels?: ProfileSlotModels;
}

/** The profile transports the daemon knows. */
export const COPILOT_PROXY_TRANSPORT = 'copilot-proxy';
export type ProfileTransport = typeof COPILOT_PROXY_TRANSPORT;

/** Claude Code model slots, each mapped to an environment variable by the daemon. */
export interface ProfileSlotModels {
  opus?: string;
  sonnet?: string;
  haiku?: string;
  /** Background requests such as titles and summaries. */
  smallFast?: string;
}

/**
 * How a profile's live model catalog should be discovered. `kind` selects
 * the adapter; each adapter defines its own optional fields beyond that.
 *
 * `openai-compatible` targets a model-list endpoint that speaks the OpenAI
 * `GET /v1/models` shape, covering both remote OpenAI-compatible services
 * and local servers such as LM Studio, llama.cpp server, and vLLM. `url`
 * overrides the endpoint; when absent, the adapter derives one from the
 * profile's `baseUrl`.
 */
export type ModelDiscoveryConfig = {
  kind: 'openai-compatible';
  url?: string;
};

/**
 * Placeholder credential value sent for a `noAuth` profile, in place of a
 * real key. It is a fixed, non-secret constant: it must never be stored in
 * SecretStorage, treated as a secret in logs, or offered for the user to
 * edit like a real credential.
 */
export const NO_AUTH_CREDENTIAL_PLACEHOLDER = 'sessionplane-no-auth';

/**
 * Credential environment variable name used for a `noAuth` profile that
 * leaves `credentialEnvVar` empty. Only meaningful for the Codex harness,
 * whose `env_key` config must name some variable; the Claude harness instead
 * always uses `anthropicCredentialVar` (defaulting to `ANTHROPIC_AUTH_TOKEN`).
 */
export const DEFAULT_NO_AUTH_CREDENTIAL_ENV_VAR = 'SESSIONPLANE_NO_AUTH_TOKEN';

/** Credential variable the Claude harness reads when a profile names none and sets no `anthropicCredentialVar`. */
export const DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR = 'ANTHROPIC_AUTH_TOKEN';

/** Credential variable the Codex harness reads when a profile names none. */
export const DEFAULT_CODEX_CREDENTIAL_ENV_VAR = 'OPENAI_API_KEY';

/**
 * The environment variable that carries `profile`'s credential for `harness`:
 * the profile's own `credentialEnvVar` when non-blank, otherwise the harness
 * default (Claude: `anthropicCredentialVar`, else ANTHROPIC_AUTH_TOKEN;
 * Codex: OPENAI_API_KEY).
 */
export function effectiveCredentialEnvVar(
  profile: Pick<ProviderProfile, 'credentialEnvVar' | 'anthropicCredentialVar'>,
  harness: AgentProvider,
): string {
  const named = profile.credentialEnvVar?.trim();
  if (named) return named;
  return harness === 'claude'
    ? (profile.anthropicCredentialVar ?? DEFAULT_CLAUDE_CREDENTIAL_ENV_VAR)
    : DEFAULT_CODEX_CREDENTIAL_ENV_VAR;
}

/** The endpoint `harness` should use for `profile`. */
export function baseUrlFor(profile: ProviderProfile, harness: AgentProvider): string {
  return profile.harnessBaseUrl?.[harness] ?? profile.baseUrl;
}

/** The catalog entry for a provider-specific id, or undefined if not served. */
export function entryForId(
  profile: ProviderProfile,
  modelId: string,
): ModelCatalogEntry | undefined {
  return profile.catalog.find((entry) => entry.id === modelId);
}

/** The canonical name a provider-specific id maps to, if this profile serves it. */
export function canonicalFor(profile: ProviderProfile, modelId: string): string | undefined {
  return entryForId(profile, modelId)?.canonical;
}

/**
 * The provider-specific id this profile uses for a canonical model name.
 * Undefined when the profile does not serve that model — which is how a
 * fallback learns to skip a profile rather than send it an id it will reject.
 */
export function modelIdFor(profile: ProviderProfile, canonical: string): string | undefined {
  return profile.catalog.find((entry) => entry.canonical === canonical)?.id;
}

/**
 * Translate a provider-specific id from one profile to the equivalent id in
 * another, by way of the canonical name both catalogs share. Undefined when
 * either end cannot name the model.
 */
export function translateModelId(
  from: ProviderProfile,
  to: ProviderProfile,
  modelId: string,
): string | undefined {
  const canonical = canonicalFor(from, modelId);
  if (canonical === undefined) return undefined;
  return modelIdFor(to, canonical);
}

/** The provider-specific id a switch to `to` would run on, and whether that came from `liveModel` rather than a fallback default. */
export interface LiveModelTranslation {
  model: string;
  usedLive: boolean;
}

/**
 * The model id a live switch to `to` should land on, given the model
 * currently running (`liveModel`) and the profile it is currently running
 * under (`from`, when known).
 *
 * With a `from` profile, translate by canonical name first (see
 * `translateModelId`) — this is the only path that gets a coincidental id
 * match right: two profiles can each have a catalog entry with the same
 * `id` string for unrelated models, and only the canonical name tells them
 * apart. When there is no `from` (a session created unprofiled, or with a
 * profile that never got a chain entry) or the canonical translation comes
 * up empty, fall back to matching `liveModel` against `to`'s own catalog
 * directly: first by id, then by treating the live id itself as a canonical
 * name (`modelIdFor`). Only once all of that comes up empty does this fall
 * back to `fallback` — typically `to`'s own primary or subagent designation.
 * `usedLive` says whether either match happened, so a caller can name it in
 * a status message or preview.
 */
export function translateLiveModel(
  from: ProviderProfile | undefined,
  to: ProviderProfile,
  liveModel: string | undefined,
  fallback: string,
): LiveModelTranslation {
  if (from !== undefined && liveModel !== undefined) {
    const translated = translateModelId(from, to, liveModel);
    if (translated !== undefined) return { model: translated, usedLive: true };
  }
  if (liveModel !== undefined) {
    if (entryForId(to, liveModel) !== undefined) return { model: liveModel, usedLive: true };
    const byCanonical = modelIdFor(to, liveModel);
    if (byCanonical !== undefined) return { model: byCanonical, usedLive: true };
  }
  return { model: fallback, usedLive: false };
}

/**
 * Everything wrong with a profile, as user-facing sentences. Empty means the
 * profile is usable. Both designations must name models the catalog actually
 * carries, or a run would start with an id the endpoint rejects.
 */
export function validateProfile(profile: ProviderProfile): string[] {
  const problems: string[] = [];
  if (profile.id.trim() === '') problems.push('Profile id is empty.');
  if (profile.transport !== undefined && profile.transport !== COPILOT_PROXY_TRANSPORT) {
    problems.push(`Profile '${profile.id}' has an unknown transport '${String(profile.transport)}'.`);
  }
  if (profile.transport === COPILOT_PROXY_TRANSPORT) {
    if (profile.harnesses.some((harness) => harness !== 'claude')) {
      problems.push(`Profile '${profile.id}' uses the ${COPILOT_PROXY_TRANSPORT} transport, which serves only the claude harness.`);
    }
  } else if (profile.baseUrl.trim() === '') {
    problems.push(`Profile '${profile.id}' has no base URL.`);
  }
  if (profile.harnesses.length === 0) {
    problems.push(`Profile '${profile.id}' names no harness.`);
  }
  problems.push(...validateEnvironment(profile.env, `Profile '${profile.id}' environment`));
  if (profile.catalog.length === 0) {
    problems.push(`Profile '${profile.id}' has an empty model catalog.`);
  }
  const duplicateIds = duplicates(profile.catalog.map((entry) => entry.id));
  for (const id of duplicateIds) {
    problems.push(`Profile '${profile.id}' lists model id '${id}' more than once.`);
  }
  const duplicateCanonicals = duplicates(profile.catalog.map((entry) => entry.canonical));
  for (const canonical of duplicateCanonicals) {
    problems.push(
      `Profile '${profile.id}' maps more than one model id to canonical name '${canonical}'.`,
    );
  }
  if (entryForId(profile, profile.primaryModel) === undefined) {
    problems.push(
      `Profile '${profile.id}' designates primary model '${profile.primaryModel}', which is not in its catalog.`,
    );
  }
  if (entryForId(profile, profile.subagentModel) === undefined) {
    problems.push(
      `Profile '${profile.id}' designates subagent model '${profile.subagentModel}', which is not in its catalog.`,
    );
  }
  problems.push(...validateModelDiscovery(profile.modelDiscovery, profile.id));
  return problems;
}

/** Whether `value` parses as an absolute http or https URL. */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Validate a profile's optional modelDiscovery configuration. */
export function validateModelDiscovery(
  modelDiscovery: ModelDiscoveryConfig | undefined,
  profileId: string,
): string[] {
  if (modelDiscovery === undefined) return [];
  const problems: string[] = [];
  if (modelDiscovery.kind !== 'openai-compatible') {
    problems.push(
      `Profile '${profileId}' has an unknown modelDiscovery kind '${String((modelDiscovery as { kind: unknown }).kind)}'.`,
    );
  }
  if (modelDiscovery.url !== undefined && !isHttpUrl(modelDiscovery.url)) {
    problems.push(`Profile '${profileId}' has an invalid modelDiscovery url.`);
  }
  return problems;
}

/** Validate a wire environment map without ever including a value in an error. */
export function validateEnvironment(env: unknown, label = 'Environment'): string[] {
  if (env === undefined) return [];
  if (env === null || Array.isArray(env) || typeof env !== 'object') return [`${label} must be an object.`];
  const problems: string[] = [];
  for (const [name, value] of Object.entries(env as Record<string, unknown>)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) problems.push(`${label} has invalid variable name '${name}'.`);
    if (typeof value !== 'string') problems.push(`${label} variable '${name}' must have a string value.`);
    else if (value.includes('\0')) problems.push(`${label} variable '${name}' contains a NUL character.`);
  }
  return problems;
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    else seen.add(value);
  }
  return [...repeated];
}

/**
 * Overlay user-supplied catalog entries onto a profile's own. An entry whose
 * id matches an existing one replaces it; anything else is appended. Providers
 * add models faster than this repo ships releases, so a user must be able to
 * extend a shipped catalog without editing shipped code.
 */
export function withCatalogOverrides(
  profile: ProviderProfile,
  overrides: readonly ModelCatalogEntry[],
): ProviderProfile {
  if (overrides.length === 0) return profile;
  const merged = [...profile.catalog];
  for (const override of overrides) {
    const at = merged.findIndex((entry) => entry.id === override.id);
    if (at === -1) merged.push(override);
    else merged[at] = override;
  }
  return { ...profile, catalog: merged };
}
