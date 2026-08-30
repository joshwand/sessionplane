---
id: TASK-32
title: better quota timeout handling
status: To Do
assignee: []
created_date: '2026-08-26 05:14'
updated_date: '2026-08-30 01:13'
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Own the retry, timeout and backoff policy that TASK-31.4's provider fallback deliberately left out, and close the quota-classification gap that TASK-31.4's live probe exposed.

TASK-31.4 ships one attempt per profile in order, with no backoff: on a quota-classified error the daemon switches to the next profile in the chain immediately, and stops when the chain is exhausted. That is enough to avoid a dead session but it is not a policy. There is no delay before a retry, no distinction between a transient rate limit and a durable spend exhaustion, and nothing that revisits a profile once its window has passed.

The classification gap, proven live on 2026-08-29 against a real OpenRouter key with its credit limit set to 0 (full evidence in TASK-31.4's implementation notes): OpenRouter answers a spent key with HTTP 403 and the body 'Key limit exceeded (total limit)', carrying type 'permission_error' and error_type 'permission_denied'. Through the Claude harness this reaches the daemon as {errorType:'success', httpStatus:403, errorCode:'authentication_failed'}, which classifyProviderError maps to 'other'. A genuinely exhausted key therefore does NOT trigger fallback today.

It cannot simply be added to the quota set. OpenRouter overloads 403: a per-key spend cap and a revoked or wrong key are indistinguishable by status and by every structured field, collapsing to the same 'authentication_failed' code through the SDK. Only the literal string 'Key limit exceeded' separates them, and TASK-31.4's AC1 forbids classifying on message text. Adding 403 would send every bad-credential failure walking the whole fallback chain, breaking TASK-31.4's AC5.

The one structured route identified: OpenRouter's GET /api/v1/key returns 'limit' and 'limit_remaining' fields, so on a 403 the daemon could consult those and classify from a real field rather than from prose. That costs a provider-specific probe and a network round trip on the error path, and needs a decision.

Two smaller items inherited from TASK-31.4:
- QUOTA_ERROR_TYPES in packages/daemon/src/provider-fallback.ts is an empty set, so the errorType branch executes but can never classify anything as quota. Populating it needs a live capture of codexErrorInfo from a real quota failure through the Codex runner; the zero-limit key could not produce one, since it fails at 403 first.
- OpenRouter's 429 is currently treated as quota although the provider documents it as transient rate limiting. Under a real backoff policy it likely warrants a retry-then-switch rather than an immediate switch.

Also unverified: a genuine HTTP 402 (an account with no credits, as opposed to a key with a zero limit) has never been observed end to end, though it is the status the classifier already treats as quota.
<!-- SECTION:DESCRIPTION:END -->
