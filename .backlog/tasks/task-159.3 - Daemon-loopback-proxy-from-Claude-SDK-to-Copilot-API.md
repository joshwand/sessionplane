---
id: TASK-159.3
title: Daemon loopback proxy from Claude SDK to Copilot API
status: Done
assignee:
  - '@claude'
created_date: '2026-12-01T20:35:25Z'
updated_date: '2026-12-04T01:15:11Z'
labels:
  - copilot
  - daemon
dependencies:
  - TASK-159.1
  - TASK-159.2
references:
  - _memory/knowledgeBase/reference/github-copilot.md
parent_task_id: TASK-159
ordinal: 297152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Claude Code sends Anthropic-format requests to ANTHROPIC_BASE_URL; CAPI needs dotted model IDs, a filtered beta header set and the GitHub token, which must not reach the SDK process. A daemon-owned loopback proxy does that translation, following the approved design.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The proxy listens on 127.0.0.1 only, rejects a wrong Host or any Origin header, and rejects requests without a valid per-session credential; credentials are revoked when the runner stops or is replaced
- [x] #2 POST /v1/messages and /v1/messages/count_tokens forward to the configured upstream with model IDs and anthropic-beta values unchanged, through an outbound header allowlist that sends X-GitHub-Api-Version and the SessionPlane User-Agent and never a first-party client identity
- [x] #3 SSE is relayed frame by frame, the trailing data: [DONE] line is dropped, a stream ending without message_stop gets one event: error frame, and usage and copilot_usage are captured per session from the final message_delta
- [x] #4 CAPI-style and plain-text upstream error bodies are converted to Anthropic error envelopes that keep CAPI's message and code
- [x] #5 Unit tests against a fake upstream cover credential rejection, Host/Origin checks, header policy, SSE passthrough including [DONE], error conversion and usage capture
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Scope narrowed per approved design copilot-claude-transport.md section 9: model ID rewriting and beta filtering dropped (CAPI accepts both as sent); CAPI client, discovery, credentials and /v1/models catalog moved to TASK-159.6.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (agent: Sonnet implementation subagent) Commit 184b414 on task-159.3-copilot-proxy: packages/daemon/src/copilot-proxy.ts + test/copilot-proxy.test.ts (17 tests pass). Daemon tsc -b clean. Full daemon suite has unrelated flaky timeouts (26-39 failures varying per run, in job-supervisor/profile-set-rpc/etc.; none touch the proxy). Not wired into session launch; 401 refresh, discovery, /v1/models left to 159.6.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (Sonnet subagent) Review fixes committed on task-159.3-copilot-proxy: error-frame rules, drain-safe write, body read settling, redirect refusal, query forwarding, response id headers, per-response usage, debug/beta logging, error scrubbing, CR/CRLF SSE framing, shared start(). 31 proxy tests pass; tsc -b clean. Full daemon suite not rerun.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Verification evidence (orchestrator-run)

Intent: a loopback proxy core that forwards Claude SDK Messages traffic to an injected Copilot upstream without exposing the GitHub token. Verdict: all 5 acceptance criteria met by unit tests against a fake upstream; not yet exercised against real CAPI (that is TASK-159.6 / 159.4).

Commits on task-159.3-copilot-proxy: 184b414 (core), 5deaca2 (fixes from an adversarial Sonnet review: no spurious error frame after message_stop or an upstream error frame, no hang on client disconnect, early-close and 413 handling, redirects refused, query string forwarded, retry-after and request ids passed back, usage from message_start plus last message_delta, request-id and beta logging, error-body scrubbing and truncation, bare-CR SSE framing, shared concurrent start).

Tests:
- pnpm exec vitest run test/copilot-proxy.test.ts: 31 passed, 0 failed.
- Full daemon suite on the branch after building dependency packages: Test Files 128 passed, 2 skipped; Tests 1385 passed, 5 skipped, 0 failed.
- Baseline on feature/task-159-copilot-inference: Tests 1354 passed, 5 skipped. 1385 = 1354 + 31 new; no test removed.
- An earlier branch run showed 26 failures (job-supervisor, built-job-lifecycle, daemon-singleton, jobs/managed-jobs RPC); they came from the worktree's dependency packages not being built and disappeared after pnpm -r --filter @sessionplane/daemon... build.
- pnpm exec tsc -b in packages/daemon: clean (agent-reported).

AC mapping: #1 Host/Origin/credential/revocation tests; #2 forwarding, header allowlist, unchanged model and beta tests; #3 SSE [DONE], missing message_stop, CRLF/CR framing, usage tests; #4 error conversion tests; #5 the test file itself.

Not tested: the 413 path (needs a 64MB body). Deviations: listener start/linger lifecycle left to the caller (159.6); error envelopes add an error.code field.

Docs: systemArchitecture.md gains a Copilot inference proxy paragraph marked feature-branch only; copilot-claude-transport.md status and a section 2 Implementation subsection updated.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Verification evidence (supersedes the shorter evidence note above)

**Intent:** a daemon-owned loopback proxy that lets a Claude SDK session send Anthropic Messages requests to GitHub Copilot's API with a GitHub token the SDK never sees.

**Verdict:** all 5 acceptance criteria met, against a fake upstream. Not yet run against the real Copilot API (that needs TASK-159.6 discovery and credentials, and the TASK-159.4 live test).

Code: branch `task-159.3-copilot-proxy`, commits 184b414 and 5deaca2; files `packages/daemon/src/copilot-proxy.ts`, `packages/daemon/test/copilot-proxy.test.ts`.

Evidence sources:
- Unit tests: `pnpm exec vitest run test/copilot-proxy.test.ts --reporter=verbose` in `packages/daemon`, exit 0, 31 passed, 0 failed.
- Live demonstration: a throwaway script (`/tmp/proxy-evidence/demo.mts`, not committed) started the proxy and a fake upstream on loopback and sent real HTTP requests through it with `node`, exit 0. Its output is quoted below. The fake token is a dummy string.
- Full daemon suite on the branch (after building dependency packages): `Test Files 128 passed | 2 skipped (130)`, `Tests 1385 passed | 5 skipped (1390)`. Baseline on `feature/task-159-copilot-inference`: `Tests 1354 passed | 5 skipped (1359)`. 1385 = 1354 + 31 new tests; none removed.
- Typecheck: `pnpm exec tsc -b` in `packages/daemon`, exit 0.

## AC1: loopback only; rejects wrong Host, any Origin, missing or wrong credential; credentials revoked

| Scenario | What happened | Result |
| --- | --- | --- |
| Listen address | `proxy.baseUrl() = http://127.0.0.1:59414` | Pass |
| No credential | `401 {"type":"error","error":{"type":"authentication_error","message":"Invalid or missing credential"}}` | Pass |
| Wrong credential | same 401 | Pass |
| `Host: evil.example:<port>` | `403 {"type":"error","error":{"type":"permission_error","message":"Forbidden"}}` | Pass |
| `Origin: https://evil.example` | same 403 | Pass |
| Upstream contacted by those 4 rejected calls | `upstream requests made by the 4 rejected calls: 0` | Pass |
| Valid credential | `200`, upstream body returned | Pass |
| Same credential after `revokeSession("session-A")` | `401 ... Invalid or missing credential` | Pass |

Unit tests: `binds to loopback on an assigned port`; `rejects a missing, wrong or revoked credential and never contacts upstream`; `revokes every credential for a session and keeps sessions separate`; `rejects a wrong Host and any Origin with 403 before authentication`. All passed.

Revocation on runner stop or replacement is the caller's job (TASK-159.6 wires `revokeSession` into runner stop); this task provides and tests the revoke API.

## AC2: forwards messages and count_tokens unchanged, with the outbound header allowlist

Request sent to the proxy: `POST /v1/messages?beta=true` with `anthropic-beta: context-management-2025-06-27,interleaved-thinking-2025-05-14`, plus headers that must not be forwarded: `x-api-key: sk-ant-should-not-forward`, `user-agent: claude-cli/9.9 (sdk)`, `copilot-integration-id: vscode-chat`, `editor-version: vscode/1.0`.

What the fake upstream received:

```
upstream saw: POST /v1/messages?beta=true
body unchanged: true
"anthropic-version": "2023-06-01",
"anthropic-beta": "context-management-2025-06-27,interleaved-thinking-2025-05-14",
"content-type": "application/json",
"authorization": "Bearer <the GitHub token from getToken()>",
"x-github-api-version": "2026-01-09",
"x-request-id": "69a25f67-cdde-484b-a4aa-65d4a0fe2fd8",
"user-agent": "SessionPlane/0.0.0-evidence (claude-agent-sdk/0.3.283)",
"accept": "*/*", "accept-language": "*", "sec-fetch-mode": "cors", "accept-encoding": "gzip, deflate"
```

| Scenario | What happened | Result |
| --- | --- | --- |
| Body and model ID | `body unchanged: true` | Pass |
| anthropic-beta | forwarded verbatim | Pass |
| Query string | `/v1/messages?beta=true` reached upstream | Pass |
| GitHub token as bearer | upstream got the `getToken()` value; the SDK's credential was not forwarded | Pass |
| `X-GitHub-Api-Version` | `2026-01-09` | Pass |
| SessionPlane User-Agent | SDK's `claude-cli/9.9` replaced | Pass |
| `x-api-key`, `copilot-integration-id`, `editor-version` | absent upstream | Pass |
| count_tokens | proxy returned `200 {"input_tokens":10}`; upstream saw `POST /v1/messages/count_tokens` | Pass |

Unit tests: `forwards messages and count_tokens with body, model and beta unchanged`; `sends only allowlisted headers plus GitHub auth, API version and SessionPlane identity`; `forwards the query string unchanged`; `refuses redirects instead of following them with the token`. All passed.

## AC3: SSE relayed frame by frame, [DONE] dropped, error frame when message_stop is missing, usage captured

Fake upstream stream: `message_start`, `content_block_delta`, `message_delta` (usage and `copilot_usage`), `message_stop`, then `data: [DONE]`. What the client received:

```
event: message_start
data: {"type":"message_start","message":{"id":"m1","model":"stream-ok","usage":{"input_tokens":12,"cache_read_input_tokens":3,"cache_creation_input_tokens":0}}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5},"copilot_usage":{"total_nano_aiu":380000}}

event: message_stop
data: {"type":"message_stop"}
```

Same stream without `message_stop`; the client received the first 3 frames and then:

```
event: error
data: {"type":"error","error":{"type":"api_error","message":"Copilot connection lost"}}
```

Usage after 4 successful requests on session-A (two non-streaming at 7 in / 2 out / 1000 nano-AIU, two streams at 12 in / 3 cache read / 5 out / 380000 nano-AIU):

```
"requests": 4, "inputTokens": 38, "outputTokens": 14,
"cacheReadInputTokens": 6, "cacheCreationInputTokens": 0,
"totalNanoAiu": 762000, "lastCopilotUsage": {"total_nano_aiu": 380000}
```

The sums match the inputs. Usage also survived the `revokeSession` call made earlier.

| Scenario | What happened | Result |
| --- | --- | --- |
| Frames relayed unchanged, `[DONE]` dropped | output above has no `[DONE]` line | Pass |
| Stream ends without `message_stop` | one `event: error` frame appended | Pass |
| Usage from `message_start` and last `message_delta` | totals above | Pass |

Unit tests: `relays frames unchanged and drops the trailing [DONE]`; `reassembles frames split across chunks`; `emits one error frame when the stream ends without message_stop`; `emits an error frame when the upstream connection drops mid-stream`; `adds no error frame when the connection drops after message_stop`; `relays an upstream error frame without adding its own`; `frames CRLF and bare-CR streams and joins multi-line data fields`; `sums usage and copilot_usage from the final message_delta of streams`; `counts message_start input once and only the last message_delta output`; `captures usage from non-streaming bodies and passes the body through`; `counts requests only for 2xx responses`; `aborts the upstream request when the client disconnects`. All passed.

## AC4: Copilot error bodies converted to Anthropic envelopes keeping message and code

| Upstream response | Proxy response | Result |
| --- | --- | --- |
| `400 {"error":{"message":"The requested model is not supported.","code":"model_not_supported","param":"model","type":"invalid_request_error"}}` | `400 {"type":"error","error":{"type":"invalid_request_error","message":"The requested model is not supported. (model_not_supported)","code":"model_not_supported"}}` | Pass |
| `400 text/plain: bad request: error: invalid apiVersion` | `400 {"type":"error","error":{"type":"invalid_request_error","message":"bad request: error: invalid apiVersion"}}` | Pass |

Unit tests: `converts a CAPI error to an Anthropic envelope keeping message and code`; `wraps plain-text bodies as api_error or the status-specific type`; `passes an Anthropic envelope through unchanged`; `truncates and scrubs plain-text and HTML error bodies`; `handles {"error":"string"} and numeric codes`; `returns 502 when the upstream is unreachable`; `answers 502 when the upstream does not send headers within headerTimeoutMs`. All passed.

## AC5: unit tests against a fake upstream

The 31 tests listed above under AC1 to AC4, plus `answers unknown routes with an Anthropic not_found_error`, `passes retry-after and request ids back on errors and successes`, `logs the outbound request id and the beta names a 400 mentions, never the token` and `shares one listener between concurrent start() calls`, all start a real HTTP fake upstream. Run: exit 0, `Tests 31 passed (31)`. The demonstration also checked the log: `log lines: 8; contain GitHub token: false; contain session credential: false`.

## Deviations from the design

- The caller owns the listener lifecycle (start on first Copilot launch, close after a linger). The proxy exposes `start()` and `stop()`; TASK-159.6 adds the lifecycle.
- Error envelopes carry CAPI's `code` as an `error.code` field as well as in the message. The design asked only for the message.
- The credential is read only from `Authorization: Bearer`.

## Found during verification, not yet acted on

- Node's `fetch` adds its own default headers to the upstream request: `accept: */*`, `accept-language: *`, `sec-fetch-mode: cors` and `accept-encoding: gzip, deflate`. They reveal nothing about SessionPlane or the user and none impersonates a client, but they fall outside the design's outbound allowlist. Open decision: accept them, or have the proxy set or strip them explicitly.
- A stream that ends without `message_stop` still adds its usage to the session totals. That matches what Copilot bills for, but the design does not say either way.

## Unverified or checked only by reading code

- The 413 response for a body over 64MB has no test, because the test would need a 64MB body.
- No request went to the real Copilot API.
- `tsc -b` passing comes from my own run; I did not inspect the build output.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] (Sonnet subagent) Upstream request now uses node:http(s) instead of fetch so only allowlisted headers plus proxy-added ones are sent; accept-encoding: identity explicit. 33 proxy tests pass, tsc -b clean.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Evidence addendum: outbound header set (user decision 2026-12-03: send exactly the allowlist; count usage of streams that end without message_stop)

Commits 8ae159f and 07501f4 replace fetch with node:http/node:https for the upstream call.

| Check | What happened | Result |
| --- | --- | --- |
| Proxy tests | `Tests 33 passed (33)`, exit 0 (2 new: exact upstream header-name set; no accept sent when the SDK sends none) | Pass |
| Typecheck | `pnpm exec tsc -b`, exit 0 | Pass |
| Full daemon suite | `Test Files 128 passed | 2 skipped (130)`, `Tests 1387 passed | 5 skipped (1392)`, exit 0 (baseline 1354 + 33) | Pass |
| Demonstration rerun | exit 0; all other output identical to the first run apart from ports and request ids | Pass |

Headers the fake upstream received for the AC2 request (same SDK input as before, including x-api-key, a claude-cli user-agent, copilot-integration-id and editor-version):

```
"anthropic-version": "2023-06-01",
"anthropic-beta": "context-management-2025-06-27,interleaved-thinking-2025-05-14",
"content-type": "application/json",
"authorization": "Bearer <the GitHub token from getToken()>",
"x-github-api-version": "2026-01-09",
"x-request-id": "6a58b685-562e-48b9-8f70-6d42990326dd",
"user-agent": "SessionPlane/0.0.0-evidence (claude-agent-sdk/0.3.283)",
"accept-encoding": "identity",
"host": "127.0.0.1:52579", "connection": "keep-alive", "content-length": "87"
```

accept, accept-language and sec-fetch-mode no longer appear. Both items under 'Found during verification, not yet acted on' are resolved: the header set is now exact, and truncated streams counting toward usage is recorded in the design.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-03T16:26:19Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: delegating proxy core to a Sonnet agent in worktree .claude/worktrees/task-159-3 (branch task-159.3-copilot-proxy off the feature branch)

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Loopback proxy core in packages/daemon/src/copilot-proxy.ts with 33 tests against a fake upstream (commits 184b414, 5deaca2, 8ae159f, 07501f4; merged into feature/task-159-copilot-inference as df9ad02). Loopback listener with Host/Origin checks and per-session credentials; messages and count_tokens forwarded unchanged with an exact outbound header set over node:http(s); SSE relay with [DONE] dropped and a synthetic error frame on truncation; Copilot error bodies converted to Anthropic envelopes; per-session usage and credits. Daemon suite 1387 passed, 0 failed. Not wired into launch and not run against real CAPI: TASK-159.6 and TASK-159.4. systemArchitecture.md and copilot-claude-transport.md updated.
<!-- SECTION:FINAL_SUMMARY:END -->
