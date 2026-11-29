// Pure classification of a runner's structured error into 'quota' (the
// provider is refusing further requests on cost/rate grounds, so a fallback
// profile should take over) or 'other' (anything else — auth, malformed
// request, transport failure — where switching providers would not help).
//
// Classifies on HTTP status codes and structured error codes/types ONLY,
// never on error message text: message prose varies by provider and by
// wording change, while a status code or a substrate-defined error code is
// the substrate's own committed contract. See runner.ts's RunnerStatusError
// for the payload shape and where each runner sources it.

import { translateModelId, type ProviderProfile } from '@sessionplane/protocol';

import type { RunnerStatusError } from './runners/runner.js';

/**
 * HTTP status codes that, on their own, indicate a quota/rate/credit
 * exhaustion — as opposed to auth (401), permission (403), or malformed
 * requests, where switching provider profiles would not help.
 *
 * The Codex runner (see codex.ts) is what carries this field for
 * OpenRouter- and Z.ai-backed profiles: it sources httpStatus off the raw
 * HTTP response and does not populate errorCode for those substrates, so
 * this set is where their quota/credit failures get recognized.
 */
const QUOTA_HTTP_STATUSES: ReadonlySet<number> = new Set([
  429, // Too Many Requests. Anthropic: rate_limit_error, also covers a
  // usage-tier monthly spend cap or Claude Code workspace spend limit —
  // https://platform.claude.com/docs/en/api/errors
  // OpenRouter: "You are being rate limited" —
  // https://openrouter.ai/docs/api-reference/errors
  // Z.ai: balance/quota/usage-limit codes (1113, 1308-1321) are all also
  // reported at HTTP 429 — https://docs.z.ai/api-reference/api-code
  402, // Payment Required. OpenRouter: "Your account or API key has
  // insufficient credits. Add more credits and retry" —
  // https://openrouter.ai/docs/api-reference/errors
  // Anthropic: billing_error, "issue with your billing or payment
  // information" — https://platform.claude.com/docs/en/api/errors
  // (also covered redundantly by QUOTA_ERROR_CODES below, since the Claude
  // SDK runner surfaces this as errorCode rather than httpStatus)
]);

/**
 * Anthropic SDK error codes (RunnerStatusError.errorCode, sourced from the
 * Claude Agent SDK's `SDKAssistantMessageError` union — see claude-sdk.ts)
 * that indicate quota/rate exhaustion rather than any other failure.
 * 'rate_limit' and 'billing_error' both documented at
 * https://platform.claude.com/docs/en/api/errors (429 rate_limit_error, 402
 * billing_error respectively).
 */
const QUOTA_ERROR_CODES: ReadonlySet<string> = new Set(['rate_limit', 'billing_error']);

/**
 * Substrate-defined error type strings (RunnerStatusError.errorType) that
 * indicate quota/rate exhaustion. Left empty: the only errorType value
 * observed live for a Codex-backed profile (OpenRouter/Z.ai, via
 * codexErrorInfo) is "other", captured off a deliberately bad OpenRouter key
 * — i.e. an auth failure, not a quota one (see provider-fallback.test.ts).
 * No provider's documentation defines the codexErrorInfo string contract
 * (it is Codex's own internal categorization, not a substrate error field),
 * so nothing here can be sourced from docs. Populating this set needs a
 * live capture of codexErrorInfo off a real 402/429 quota-exhaustion
 * failure through the Codex runner, the same way the "other" auth shape was
 * captured (see the TASK-31.4 probe referenced in the test file).
 */
const QUOTA_ERROR_TYPES: ReadonlySet<string> = new Set([]);

export type ProviderFallbackClassification = 'quota' | 'other';

/**
 * Classify a runner's structured error as 'quota' or 'other'. Absent or
 * empty input classifies as 'other': the absence of any recognized signal is
 * not evidence of a quota condition, and defaulting to 'other' means an
 * unclassifiable failure does not trigger a fallback switch it was never
 * shown to warrant.
 */
export function classifyProviderError(
  error: RunnerStatusError | undefined,
): ProviderFallbackClassification {
  if (error === undefined) return 'other';
  if (error.httpStatus !== undefined && QUOTA_HTTP_STATUSES.has(error.httpStatus)) return 'quota';
  if (error.errorCode !== undefined && QUOTA_ERROR_CODES.has(error.errorCode)) return 'quota';
  if (error.errorType !== undefined && QUOTA_ERROR_TYPES.has(error.errorType)) return 'quota';
  return 'other';
}

/** One profile in an ordered fallback chain, with the secret to launch it under. */
export interface ProfileFallbackEntry {
  profile: ProviderProfile;
  secret?: string;
  /** Session-level map retained only while this runner/fallback chain lives. */
  env?: Record<string, string>;
}

/** The chain entry a quota failure should move to, and the models it runs. */
export interface FallbackSelection {
  /** Position of the selected entry within the chain passed to nextFallbackEntry. */
  index: number;
  entry: ProfileFallbackEntry;
  /** `primaryModel` translated into the selected entry's catalog. */
  primaryModel: string;
  /** `subagentModel` translated into the selected entry's catalog. */
  subagentModel: string;
}

/**
 * The next usable entry in `chain` after `fromIndex`, translating both model
 * designations from `chain[fromIndex].profile`'s catalog into each
 * candidate's by canonical name (see translateModelId). An entry whose
 * catalog cannot name an equivalent for EITHER designation is skipped rather
 * than sent an id it would reject — a free-text override with no canonical
 * mapping is exactly this case, and there is no id to guess for it.
 *
 * Undefined when nothing after `fromIndex` can serve both models: the chain
 * is exhausted, and the caller should stop rather than retry.
 */
export function nextFallbackEntry(
  chain: readonly ProfileFallbackEntry[],
  fromIndex: number,
  primaryModel: string,
  subagentModel: string,
): FallbackSelection | undefined {
  const from = chain[fromIndex];
  if (from === undefined) return undefined;
  for (let index = fromIndex + 1; index < chain.length; index++) {
    const entry = chain[index];
    if (entry === undefined) continue;
    const translatedPrimary = translateModelId(from.profile, entry.profile, primaryModel);
    const translatedSubagent = translateModelId(from.profile, entry.profile, subagentModel);
    if (translatedPrimary === undefined || translatedSubagent === undefined) continue;
    return { index, entry, primaryModel: translatedPrimary, subagentModel: translatedSubagent };
  }
  return undefined;
}
