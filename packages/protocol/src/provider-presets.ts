// Shipped provider profiles, so the common endpoints are one click rather than
// a base URL the user has to look up.
//
// A preset is an ordinary ProviderProfile record with nothing special about it
// at the type level: a user-defined endpoint and a shipped one are the same
// kind of thing, and `withCatalogOverrides` lets a user extend or correct a
// shipped catalog without editing this file.
//
// Base URLs and credential variable names here are taken from each provider's
// own documentation. Model ids are not: providers add and rename models faster
// than this repo ships releases, so the catalogs below are a working starting
// set rather than an authoritative list, and the override path is the supported
// way to reach a model that is newer than the installed build.

import { COPILOT_PROXY_TRANSPORT, type ModelCatalogEntry, type ProviderProfile } from './providers.js';

/**
 * Canonical model names. A canonical name is our own identifier for "the same
 * underlying model", independent of how any one provider spells its id, and it
 * is what lets a fallback run the equivalent model on the next endpoint.
 */
export const CANONICAL_MODELS = {
  claudeOpus5: 'claude-opus-5',
  claudeSonnet5: 'claude-sonnet-5',
  claudeHaiku45: 'claude-haiku-4.5',
  glm46: 'glm-4.6',
  glm45Air: 'glm-4.5-air',
} as const;

/**
 * The direct Anthropic API. Claude Code reads the key from ANTHROPIC_API_KEY
 * and sends it as the X-Api-Key header; setting it overrides subscription auth.
 * Anthropic speaks only the Messages API, so this profile drives the Claude
 * harness alone.
 */
export const ANTHROPIC_PRESET: ProviderProfile = {
  id: 'anthropic',
  displayName: 'Anthropic API',
  baseUrl: 'https://api.anthropic.com',
  harnesses: ['claude'],
  credentialEnvVar: 'ANTHROPIC_API_KEY',
  anthropicCredentialVar: 'ANTHROPIC_API_KEY',
  catalog: [
    { id: 'claude-opus-5', canonical: CANONICAL_MODELS.claudeOpus5, displayName: 'Claude Opus 5' },
    {
      id: 'claude-sonnet-5',
      canonical: CANONICAL_MODELS.claudeSonnet5,
      displayName: 'Claude Sonnet 5',
    },
    {
      id: 'claude-haiku-4-5',
      canonical: CANONICAL_MODELS.claudeHaiku45,
      displayName: 'Claude Haiku 4.5',
    },
  ],
  primaryModel: 'claude-opus-5',
  subagentModel: 'claude-haiku-4-5',
};

/**
 * OpenRouter, which fronts many vendors behind two wire formats: an Anthropic
 * Messages endpoint at `/api` (Claude Code appends `/v1/messages` itself) and
 * an OpenAI-compatible one at `/api/v1`. That split is why the profile carries
 * a per-harness endpoint override.
 */
export const OPENROUTER_PRESET: ProviderProfile = {
  id: 'openrouter',
  displayName: 'OpenRouter',
  baseUrl: 'https://openrouter.ai/api',
  harnessBaseUrl: { codex: 'https://openrouter.ai/api/v1' },
  harnesses: ['claude', 'codex'],
  credentialEnvVar: 'OPENROUTER_API_KEY',
  anthropicCredentialVar: 'ANTHROPIC_AUTH_TOKEN',
  catalog: [
    {
      id: 'anthropic/claude-opus-5',
      canonical: CANONICAL_MODELS.claudeOpus5,
      displayName: 'Claude Opus 5',
    },
    {
      id: 'anthropic/claude-sonnet-5',
      canonical: CANONICAL_MODELS.claudeSonnet5,
      displayName: 'Claude Sonnet 5',
    },
    {
      id: 'anthropic/claude-haiku-4.5',
      canonical: CANONICAL_MODELS.claudeHaiku45,
      displayName: 'Claude Haiku 4.5',
    },
    { id: 'z-ai/glm-4.6', canonical: CANONICAL_MODELS.glm46, displayName: 'GLM-4.6' },
  ],
  primaryModel: 'anthropic/claude-opus-5',
  subagentModel: 'anthropic/claude-haiku-4.5',
};

/**
 * Z.ai's GLM models. Z.ai documents an Anthropic-compatible endpoint for use
 * with Claude Code and a separate OpenAI-compatible one, and its Claude Code
 * instructions pass the key as ANTHROPIC_AUTH_TOKEN rather than as an API key
 * header.
 *
 * Z.ai serves no Claude model, so a fallback from an Anthropic-model session
 * onto this profile finds no equivalent canonical name and skips it. That is
 * the intended outcome: running GLM in place of Opus without saying so would
 * be a silent substitution, not a fallback.
 *
 * ZAI_API_KEY is our own convention for the ambient variable, not a name Z.ai
 * documents; a user who keeps the key elsewhere can point the profile at that
 * variable instead.
 */
export const ZAI_PRESET: ProviderProfile = {
  id: 'zai',
  displayName: 'Z.ai',
  baseUrl: 'https://api.z.ai/api/anthropic',
  harnessBaseUrl: { codex: 'https://api.z.ai/api/paas/v4' },
  harnesses: ['claude', 'codex'],
  credentialEnvVar: 'ZAI_API_KEY',
  anthropicCredentialVar: 'ANTHROPIC_AUTH_TOKEN',
  catalog: [
    { id: 'glm-4.6', canonical: CANONICAL_MODELS.glm46, displayName: 'GLM-4.6' },
    { id: 'glm-4.5-air', canonical: CANONICAL_MODELS.glm45Air, displayName: 'GLM-4.5-Air' },
  ],
  primaryModel: 'glm-4.6',
  subagentModel: 'glm-4.5-air',
};

/** Id of the GitHub Copilot inference preset. */
export const COPILOT_INFERENCE_PRESET_ID = 'github-copilot';

/** Display-name suffix that marks the Copilot preset as using an undocumented endpoint. */
export const COPILOT_UNOFFICIAL_LABEL = '(unofficial)';

/**
 * Claude sessions whose inference is served by GitHub Copilot's API through
 * the daemon's loopback proxy. The endpoint is undocumented for third-party
 * tools, so the display name carries the unofficial label wherever a profile
 * name appears. The profile has no base URL or stored credential: the daemon
 * resolves both at launch. The catalog is a starting set; the daemon picks
 * each Claude Code model slot from the live Copilot catalog unless
 * `slotModels` names one.
 */
export const COPILOT_INFERENCE_PRESET: ProviderProfile = {
  id: COPILOT_INFERENCE_PRESET_ID,
  displayName: `GitHub Copilot ${COPILOT_UNOFFICIAL_LABEL}`,
  baseUrl: '',
  harnesses: ['claude'],
  transport: COPILOT_PROXY_TRANSPORT,
  catalog: [
    {
      id: 'claude-haiku-4-5',
      canonical: CANONICAL_MODELS.claudeHaiku45,
      displayName: 'Claude Haiku 4.5',
    },
  ],
  primaryModel: 'claude-haiku-4-5',
  subagentModel: 'claude-haiku-4-5',
};

/** Every shipped preset, in the order a picker should offer them. */
export const PROVIDER_PRESETS: readonly ProviderProfile[] = [
  ANTHROPIC_PRESET,
  OPENROUTER_PRESET,
  ZAI_PRESET,
  COPILOT_INFERENCE_PRESET,
];

/** The shipped preset with this id, if there is one. */
export function presetById(id: string): ProviderProfile | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

/** Convenience re-export so a caller can type a user's catalog additions. */
export type { ModelCatalogEntry };
