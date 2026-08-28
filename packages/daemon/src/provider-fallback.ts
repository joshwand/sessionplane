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

import type { RunnerStatusError } from './runners/runner.js';

/** HTTP status codes that, on their own, indicate a quota/rate exhaustion. */
const QUOTA_HTTP_STATUSES: ReadonlySet<number> = new Set([
  429, // Too Many Requests
]);

/**
 * Anthropic SDK error codes (RunnerStatusError.errorCode, sourced from the
 * Claude Agent SDK's `SDKAssistantMessageError` union — see claude-sdk.ts)
 * that indicate quota/rate exhaustion rather than any other failure.
 */
const QUOTA_ERROR_CODES: ReadonlySet<string> = new Set(['rate_limit', 'billing_error']);

/**
 * Substrate-defined error type strings (RunnerStatusError.errorType) that
 * indicate quota/rate exhaustion. Populated as evidence accumulates; kept
 * separate from QUOTA_ERROR_CODES because a runner may only be able to
 * populate one of the two fields for a given failure.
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
